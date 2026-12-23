import { describe, expect, it } from 'vitest';
import {
  buildDiatonicScaleInRange,
  buildTunerHintPlan,
  createPitch,
  DIFFICULTY_LEVELS,
  DIFFICULTY_SPECS,
  getEventAnnotationLabel,
  getMelodyMidiRange,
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

  it('7 個調號的大調、自然小調與和聲小調（升高導音）皆具備精確樂理拼寫', () => {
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

    expect(getTonalityLabel('C', 'harmonic_minor')).toBe('A 和聲小調 (無升降)');
    expect(getTonalityLabel('Eb', 'natural_minor')).toBe('C 自然小調 (3♭)');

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
});
