import { describe, expect, it } from 'vitest';
import {
  buildDiatonicScaleInRange,
  buildTunerHintPlan,
  createPitch,
  DIFFICULTY_LEVELS,
  DIFFICULTY_SPECS,
  getCountInMeasures,
  getEventAnnotationLabel,
  getMainBeatUnitsInMeasure,
  getMelodyClef,
  getMelodyMidiRange,
  getMetronomePattern,
  getModeScaleNotes,
  getPianoBassMidiRange,
  getTonalityLabel,
  getVocalPartMidiRange,
  INSTRUMENT_IDS,
  KEY_SIGNATURE_IDS,
  KEY_SIGNATURES,
  midiToToneNote,
  MODE_IDS,
  selectFocusedScaleWindow,
  selectHarmonyProgression,
  supportsMetronomeSubdivision,
  TIME_SIGNATURE_IDS,
  TIME_SIGNATURES,
  toMidi,
  TUNER_HINT_OPTIONS,
  VOCAL_PART_IDS,
} from '../musicTheory';
import { generateScore } from '../generator';
import { createPrng } from '../prng';

describe('musicTheory 樂理核心模組（含大小調與人聲聲部）', () => {
  it('能正確計算標準 MIDI 音高編號與 Tone.js 安全音名', () => {
    expect(toMidi('C', null, 4)).toBe(60);
    expect(toMidi('A', null, 4)).toBe(69);
    expect(toMidi('F', '#', 4)).toBe(66);
    expect(toMidi('E', '#', 4)).toBe(65);
    expect(midiToToneNote(65)).toBe('F4'); // E#4 發聲安全對應至 F4
    expect(toMidi('B', 'b', 3)).toBe(58);
  });

  it('全部 15 個調號（30 個大小調）的大調、自然小調與和聲小調（含重升導音）皆具備精確樂理拼寫', () => {
    expect(KEY_SIGNATURE_IDS).toHaveLength(15);

    // A 自然小調與 A 和聲小調（調號 C / 0 升降）
    expect(
      getModeScaleNotes('C', 'natural_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(
      getModeScaleNotes('C', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G#']);

    // C 和聲小調（調號 Eb / 3♭）：第 7 音由 Bb 還原為 B
    expect(
      getModeScaleNotes('Eb', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['C', 'D', 'Eb', 'F', 'G', 'Ab', 'B']);

    // F# 和聲小調（調號 A / 3♯）：第 7 音為 E#
    expect(
      getModeScaleNotes('A', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['F#', 'G#', 'A', 'B', 'C#', 'D', 'E#']);

    // G# / D# / A# 和聲小調（5♯ / 6♯ / 7♯）：第 7 音須精確推導出重升導音 F## / C## / G##
    expect(
      getModeScaleNotes('B', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['G#', 'A#', 'B', 'C#', 'D#', 'E', 'F##']);
    expect(
      getModeScaleNotes('F#', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['D#', 'E#', 'F#', 'G#', 'A#', 'B', 'C##']);
    expect(
      getModeScaleNotes('C#', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['A#', 'B#', 'C#', 'D#', 'E#', 'F#', 'G##']);

    // Cb 大調與 Ab 和聲小調（7♭）
    expect(
      getModeScaleNotes('Cb', 'major').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['Cb', 'Db', 'Eb', 'Fb', 'Gb', 'Ab', 'Bb']);
    expect(
      getModeScaleNotes('Cb', 'harmonic_minor').map((n) => `${n.step}${n.accidental ?? ''}`)
    ).toEqual(['Ab', 'Bb', 'Cb', 'Db', 'Eb', 'Fb', 'G']);

    // 重升記號 MIDI 與 Tone.js 轉換（F##4 = G4 = 67）
    expect(toMidi('F', '##', 4)).toBe(67);
    expect(midiToToneNote(toMidi('F', '##', 4))).toBe('G4');

    expect(getTonalityLabel('C', 'harmonic_minor')).toBe('A 和聲小調 (無升降)');
    expect(getTonalityLabel('Eb', 'natural_minor')).toBe('C 自然小調 (3♭)');
    expect(getTonalityLabel('C#', 'harmonic_minor')).toBe('A♯ 和聲小調 (7♯)');
    expect(getTonalityLabel('Cb', 'major')).toBe('C♭ 大調 (7♭)');

    for (const keyId of KEY_SIGNATURE_IDS) {
      expect(KEY_SIGNATURES[keyId].scale).toHaveLength(7);
      expect(KEY_SIGNATURES[keyId].naturalMinorScale).toHaveLength(7);
      expect(KEY_SIGNATURES[keyId].harmonicMinorScale).toHaveLength(7);
      expect(KEY_SIGNATURES[keyId].pitchClasses.size).toBe(7);
      expect(KEY_SIGNATURES[keyId].harmonicMinorPitchClasses.size).toBe(7);
    }
  });

  it('所有樂器 × 調式 × 難度 × 調號的音窗皆嚴格位於合法音域且必含主音', () => {
    const prng = createPrng(42);

    for (const instrument of INSTRUMENT_IDS) {
      for (const mode of MODE_IDS) {
        for (const level of DIFFICULTY_LEVELS) {
          const range = getMelodyMidiRange(instrument, level);
          const spec = DIFFICULTY_SPECS[level];

          for (const keyId of KEY_SIGNATURE_IDS) {
            const fullScale = buildDiatonicScaleInRange(keyId, range, mode);
            expect(fullScale.length).toBeGreaterThanOrEqual(6);

            const focused = selectFocusedScaleWindow(
              fullScale,
              spec.maxSpanDiatonicSteps,
              prng
            );
            expect(focused.length).toBeLessThanOrEqual(spec.maxSpanDiatonicSteps + 1);
            expect(focused.some((p) => p.scaleDegree === 0)).toBe(true);

            for (let i = 0; i < focused.length; i += 1) {
              expect(focused[i].midi).toBeGreaterThanOrEqual(range.min);
              expect(focused[i].midi).toBeLessThanOrEqual(range.max);
              expect(focused[i].diatonicIndex).toBe(i);
            }
          }
        }
      }
    }
  });

  it('鋼琴左手與 SATB 四個人聲聲部在各調式與調號皆具備完整可用音階', () => {
    for (const mode of MODE_IDS) {
      for (const level of DIFFICULTY_LEVELS) {
        const bassRange = getPianoBassMidiRange(level);
        for (const keyId of KEY_SIGNATURE_IDS) {
          const pianoBassScale = buildDiatonicScaleInRange(keyId, bassRange, mode);
          expect(pianoBassScale.length).toBeGreaterThanOrEqual(8);
          expect(pianoBassScale.some((p) => p.scaleDegree === 0)).toBe(true);

          for (const part of VOCAL_PART_IDS) {
            const vScale = buildDiatonicScaleInRange(
              keyId,
              getVocalPartMidiRange(part, level),
              mode
            );
            expect(vScale.length).toBeGreaterThanOrEqual(9);
            expect(vScale.some((p) => p.scaleDegree === 0)).toBe(true);
          }
        }
      }
    }
  });

  it('大小調 4 / 8 / 16 小節和聲進行均以主和弦開場並以主和弦收尾', () => {
    const prng = createPrng(2026);
    for (const mode of MODE_IDS) {
      const expectedTonic = mode === 'major' ? 'I' : 'i';
      for (const count of [4, 8, 16] as const) {
        for (let i = 0; i < 15; i += 1) {
          const prog = selectHarmonyProgression(count, prng, mode);
          expect(prog).toHaveLength(count);
          expect(prog[0]).toBe(expectedTonic);
          expect(prog[count - 1]).toBe(expectedTonic);
        }
      }
    }
  });

  it('5 種給起音模式（Tuner Hint）在大小調與 SATB 皆能產出正確主音、主和弦與開場首音', () => {
    const majorScore = generateScore({
      instrument: 'vocal_solo',
      vocalPart: 'soprano',
      level: 2,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 1234,
    });
    const minorSatb = generateScore({
      instrument: 'vocal_satb',
      level: 2,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'harmonic_minor',
      measureCount: 4,
      seed: 5678,
    });

    for (const opt of TUNER_HINT_OPTIONS) {
      const pMajor = buildTunerHintPlan(majorScore, opt.id);
      const pMinor = buildTunerHintPlan(minorSatb, opt.id);
      expect(pMajor.steps.length).toBeGreaterThanOrEqual(1);
      expect(pMinor.steps.length).toBeGreaterThanOrEqual(1);
    }

    // 驗證 C 大調主三和弦柱式為 C-E-G，A 小調主三和弦柱式為 A-C-E
    const cBlock = buildTunerHintPlan(majorScore, 'tonic_block');
    expect(cBlock.steps[0].notes.map((n) => n.replace(/\d+$/, ''))).toEqual([
      'C',
      'E',
      'G',
    ]);
    const aMinorBlock = buildTunerHintPlan(minorSatb, 'tonic_block');
    expect(aMinorBlock.steps[0].notes.map((n) => n.replace(/\d+$/, ''))).toEqual([
      'A',
      'C',
      'E',
    ]);

    // 驗證 SATB 開場首音包含多個聲部音高，主和弦分解＋柱式共 4 步
    const satbOpening = buildTunerHintPlan(minorSatb, 'opening_pitch');
    expect(satbOpening.steps[0].notes.length).toBeGreaterThanOrEqual(2);
    const arpBlock = buildTunerHintPlan(minorSatb, 'tonic_arpeggio_block');
    expect(arpBlock.steps).toHaveLength(4);
    expect(arpBlock.steps[3].notes).toHaveLength(3);
  });

  it('音符標註函式能正確輸出首調唱名、固定調、音名、簡譜記號與節拍數（含單／複拍子）', () => {
    // G 大調第 5 音 D4，於 4/4 第 1 拍後半拍（startUnitInMeasure = 6）
    const dInGMajor = {
      id: 'm0-melody-e1',
      isRest: false,
      pitches: [createPitch('D', null, 4, 4, 4)],
      duration: '8' as const,
      durationUnits: 6,
      startUnitInMeasure: 6,
      startUnitGlobal: 6,
    };
    expect(getEventAnnotationLabel(dInGMajor, 'off', 'major', '4/4')).toBeNull();
    expect(getEventAnnotationLabel(dInGMajor, 'solfege_movable', 'major', '4/4')).toBe('Sol');
    expect(getEventAnnotationLabel(dInGMajor, 'solfege_fixed', 'major', '4/4')).toBe('Re');
    expect(getEventAnnotationLabel(dInGMajor, 'pitch_names', 'major', '4/4')).toBe('D');
    expect(getEventAnnotationLabel(dInGMajor, 'scale_degrees', 'major', '4/4')).toBe('5');
    expect(getEventAnnotationLabel(dInGMajor, 'counting', 'major', '4/4')).toBe('&');

    // A 和聲小調導音 G#4（scaleDegree = 6），於 4/4 第 2 拍第 2 個十六分（unit = 15）
    const leadingTone = {
      id: 'm0-melody-e2',
      isRest: false,
      pitches: [createPitch('G', '#', 4, 6, 6)],
      duration: '16' as const,
      durationUnits: 3,
      startUnitInMeasure: 15,
      startUnitGlobal: 15,
    };
    expect(
      getEventAnnotationLabel(leadingTone, 'solfege_movable', 'harmonic_minor', '4/4')
    ).toBe('Si');
    expect(
      getEventAnnotationLabel(leadingTone, 'solfege_fixed', 'harmonic_minor', '4/4')
    ).toBe('Sol♯');
    expect(
      getEventAnnotationLabel(leadingTone, 'pitch_names', 'harmonic_minor', '4/4')
    ).toBe('G♯');
    expect(
      getEventAnnotationLabel(leadingTone, 'scale_degrees', 'harmonic_minor', '4/4')
    ).toBe('♯5');
    expect(
      getEventAnnotationLabel(leadingTone, 'counting', 'harmonic_minor', '4/4')
    ).toBe('e');

    // 6/8 複拍子：第 4 個八分拍點（unit = 18）應為 '4'，第 4 拍後半十六分（unit = 21）應為 '&'
    expect(
      getEventAnnotationLabel(
        { ...dInGMajor, startUnitInMeasure: 18 },
        'counting',
        'major',
        '6/8'
      )
    ).toBe('4');
    expect(
      getEventAnnotationLabel(
        { ...dInGMajor, startUnitInMeasure: 21 },
        'counting',
        'major',
        '6/8'
      )
    ).toBe('&');

    // 休止符不顯示標註
    expect(
      getEventAnnotationLabel(
        { ...dInGMajor, isRest: true, pitches: [] },
        'solfege_movable',
        'major',
        '4/4'
      )
    ).toBeNull();
  });

  it('全部 14 種拍號的拍數單位、複拍子細分與預備拍小節數規格一致且正確', () => {
    expect(TIME_SIGNATURE_IDS).toEqual([
      '2/4',
      '3/4',
      '4/4',
      '5/4',
      '6/4',
      '2/2',
      '3/2',
      '4/2',
      '3/8',
      '5/8',
      '6/8',
      '7/8',
      '9/8',
      '12/8',
    ]);

    for (const ts of TIME_SIGNATURE_IDS) {
      const spec = TIME_SIGNATURES[ts];
      expect(spec.unitsPerMeasure).toBe((spec.beatsPerMeasure * 48) / spec.beatValue);
      expect(spec.unitsPerMeasure % spec.mainBeatUnits).toBe(0);
    }

    // 僅兩大拍之拍號（2/4, 2/2, 6/8）與不規則八分拍號（5/8, 7/8）給 2 小節預備拍，其餘維持 1 小節
    expect(getCountInMeasures('2/4')).toBe(2);
    expect(getCountInMeasures('2/2')).toBe(2);
    expect(getCountInMeasures('6/8')).toBe(2);
    expect(getCountInMeasures('5/8')).toBe(2);
    expect(getCountInMeasures('7/8')).toBe(2);
    expect(getCountInMeasures('4/4')).toBe(1);
    expect(getCountInMeasures('5/4')).toBe(1);
    expect(getCountInMeasures('9/8')).toBe(1);
    expect(getCountInMeasures('12/8')).toBe(1);

    // 5/8 與 7/8 速度基準為四分音符（tempoBeatUnits = 12），且支援細分開關
    expect(TIME_SIGNATURES['5/8'].tempoBeatUnits).toBe(12);
    expect(TIME_SIGNATURES['7/8'].tempoBeatUnits).toBe(12);
    expect(TIME_SIGNATURES['3/8'].tempoBeatUnits).toBe(6);
    expect(supportsMetronomeSubdivision('5/8')).toBe(true);
    expect(supportsMetronomeSubdivision('7/8')).toBe(true);
    expect(supportsMetronomeSubdivision('6/8')).toBe(true);
    expect(supportsMetronomeSubdivision('9/8')).toBe(true);
    expect(supportsMetronomeSubdivision('12/8')).toBe(true);
    expect(supportsMetronomeSubdivision('4/4')).toBe(false);
    expect(supportsMetronomeSubdivision('5/4')).toBe(false);

    // 不規則八分拍號大拍起點依 beatGrouping 切分（不可用固定 +12 切割）
    expect(getMainBeatUnitsInMeasure('7/8', [3, 2, 2])).toEqual([0, 18, 30]);
    expect(getMainBeatUnitsInMeasure('7/8', [2, 3, 2])).toEqual([0, 12, 30]);
    expect(getMainBeatUnitsInMeasure('7/8', [2, 2, 3])).toEqual([0, 12, 24]);
    expect(getMainBeatUnitsInMeasure('5/8', [2, 3])).toEqual([0, 12]);
    expect(getMainBeatUnitsInMeasure('5/8', [3, 2])).toEqual([0, 18]);

    // 複拍子（6/8, 9/8, 12/8）關閉細分時應回傳大拍數（2, 3, 4）
    expect(getMetronomePattern('6/8', false).clicksPerMeasure).toBe(2);
    expect(getMetronomePattern('9/8', false).clicksPerMeasure).toBe(3);
    expect(getMetronomePattern('12/8', false).clicksPerMeasure).toBe(4);

    // 7/8（3+2+2）與 5/8（2+3）支援不等長大拍 vs 八分細分切換
    const p7Unsub = getMetronomePattern('7/8', false, [3, 2, 2]);
    expect(p7Unsub.clicksPerMeasure).toBe(3);
    expect(p7Unsub.clickUnitsInMeasure).toEqual([0, 18, 30]);
    expect(p7Unsub.accentClickIndices).toEqual([0]);
    expect(p7Unsub.gridStepsPerMeasure).toBe(7);
    expect(p7Unsub.activeGridSteps).toEqual([0, 3, 5]);
    expect(p7Unsub.accentGridSteps).toEqual([0]);

    const p7Sub = getMetronomePattern('7/8', true, [3, 2, 2]);
    expect(p7Sub.clicksPerMeasure).toBe(7);
    expect(p7Sub.clickUnitsInMeasure).toEqual([0, 6, 12, 18, 24, 30, 36]);
    expect(p7Sub.accentClickIndices).toEqual([0, 3, 5]);
    expect(p7Sub.gridStepsPerMeasure).toBe(7);
    expect(p7Sub.activeGridSteps).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(p7Sub.accentGridSteps).toEqual([0, 3, 5]);

    const p5Unsub = getMetronomePattern('5/8', false, [2, 3]);
    expect(p5Unsub.clicksPerMeasure).toBe(2);
    expect(p5Unsub.clickUnitsInMeasure).toEqual([0, 12]);
    expect(p5Unsub.accentClickIndices).toEqual([0]);
    expect(p5Unsub.gridStepsPerMeasure).toBe(5);
    expect(p5Unsub.activeGridSteps).toEqual([0, 2]);
    expect(p5Unsub.accentGridSteps).toEqual([0]);

    const p5Sub = getMetronomePattern('5/8', true, [2, 3]);
    expect(p5Sub.clicksPerMeasure).toBe(5);
    expect(p5Sub.accentClickIndices).toEqual([0, 2]);
  });

  it('男高音單聲部可切換低音譜記號（bass）或高音譜記號（treble_8vb），且實際音高維持男高音音域', () => {
    expect(getMelodyClef('vocal_solo', 'tenor')).toBe('bass');
    expect(getMelodyClef('vocal_solo', 'tenor', 'bass')).toBe('bass');
    expect(getMelodyClef('vocal_solo', 'tenor', 'treble')).toBe('treble_8vb');
    expect(getMelodyClef('vocal_solo', 'soprano', 'treble')).toBe('treble');
    expect(getMelodyClef('vocal_solo', 'bass', 'treble')).toBe('bass');

    const bassScore = generateScore({
      instrument: 'vocal_solo',
      vocalPart: 'tenor',
      tenorClef: 'bass',
      level: 3,
      timeSignature: '4/4',
      keySignature: 'G',
      mode: 'major',
      measureCount: 4,
      seed: 20261224,
    });
    const trebleScore = generateScore({
      instrument: 'vocal_solo',
      vocalPart: 'tenor',
      tenorClef: 'treble',
      level: 3,
      timeSignature: '4/4',
      keySignature: 'G',
      mode: 'major',
      measureCount: 4,
      seed: 20261224,
    });

    expect(bassScore.measures[0].voices[0].clef).toBe('bass');
    expect(trebleScore.measures[0].voices[0].clef).toBe('treble_8vb');

    // 相同 seed 產出完全一致的男高音實際發聲音高（C3–G4 / MIDI 48–67），僅記譜譜號不同
    const bassPitches = bassScore.measures.flatMap((m) =>
      m.voices[0].events.flatMap((ev) => ev.pitches.map((p) => p.midi))
    );
    const treblePitches = trebleScore.measures.flatMap((m) =>
      m.voices[0].events.flatMap((ev) => ev.pitches.map((p) => p.midi))
    );
    expect(treblePitches).toEqual(bassPitches);
    for (const midi of treblePitches) {
      expect(midi).toBeGreaterThanOrEqual(48);
      expect(midi).toBeLessThanOrEqual(67);
    }
  });
});
