import { describe, expect, it } from 'vitest';
import { generateScore } from '../generator';
import {
  DIFFICULTY_LEVELS,
  DIFFICULTY_SPECS,
  getMelodyMidiRange,
  getModePitchClasses,
  getPianoBassMidiRange,
  getVocalPartMidiRange,
  INSTRUMENT_IDS,
  KEY_SIGNATURE_IDS,
  MODE_IDS,
  TIME_SIGNATURE_IDS,
  TIME_SIGNATURES,
  VOCAL_PART_IDS,
} from '../musicTheory';
import type { MeasureCount, ScoreConfig } from '../types';

describe('generator 演算法樂譜生成引擎', () => {
  it('相同設定與 seed 必須產出 100% 完全一致的樂譜（支援數字與字串 seed）', () => {
    const baseConfig: ScoreConfig = {
      instrument: 'piano',
      level: 4,
      timeSignature: '4/4',
      keySignature: 'Bb',
      mode: 'harmonic_minor',
      measureCount: 8,
      seed: 123456789,
    };

    const scoreA = generateScore(baseConfig);
    const scoreB = generateScore(baseConfig);
    expect(scoreA).toEqual(scoreB);

    const strConfig: ScoreConfig = { ...baseConfig, seed: 'chopin-etude-seed' };
    expect(generateScore(strConfig)).toEqual(generateScore(strConfig));

    const diffScore = generateScore({ ...baseConfig, seed: 987654321 });
    expect(diffScore).not.toEqual(scoreA);
  });

  it('random 調號與調式模式會正確解析並可依 seed 重現', () => {
    const cfg: ScoreConfig = {
      instrument: 'vocal_solo',
      vocalPart: 'alto',
      level: 3,
      timeSignature: '6/8',
      keySignature: 'random',
      mode: 'random',
      measureCount: 8,
      seed: 77777,
    };
    const s1 = generateScore(cfg);
    const s2 = generateScore(cfg);
    expect(KEY_SIGNATURE_IDS).toContain(s1.resolvedKey);
    expect(MODE_IDS).toContain(s1.resolvedMode);
    expect(s1).toEqual(s2);
  });

  it('鋼琴大譜表依難度正確生成右手旋律與左手伴奏織體', () => {
    const l1 = generateScore({
      instrument: 'piano',
      level: 1,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 1001,
    });
    expect(l1.isGrandStaff).toBe(true);
    expect(l1.isSatb).toBe(false);
    for (const m of l1.measures) {
      expect(m.voices).toHaveLength(2);
      const bass = m.voices[1];
      expect(bass.clef).toBe('bass');
      expect(bass.events).toHaveLength(1);
      expect(bass.events[0].duration).toBe('w');
    }

    const l4 = generateScore({
      instrument: 'piano',
      level: 4,
      timeSignature: '4/4',
      keySignature: 'G',
      mode: 'natural_minor',
      measureCount: 4,
      seed: 2002,
    });
    expect(
      l4.measures.some((m) => m.voices[1].events.some((ev) => ev.pitches.length === 3))
    ).toBe(true);

    const l5 = generateScore({
      instrument: 'piano',
      level: 5,
      timeSignature: '4/4',
      keySignature: 'F',
      mode: 'harmonic_minor',
      measureCount: 4,
      seed: 3003,
    });
    expect(
      l5.measures[0].voices[1].events.every(
        (ev) => ev.duration === 'q' && ev.pitches.length === 1
      )
    ).toBe(true);

    const l6 = generateScore({
      instrument: 'piano',
      level: 6,
      timeSignature: '4/4',
      keySignature: 'F',
      mode: 'harmonic_minor',
      measureCount: 4,
      seed: 3006,
    });
    expect(
      l6.measures[0].voices[1].events.every(
        (ev) => ev.duration === '8' && ev.pitches.length === 1
      )
    ).toBe(true);

    const l8 = generateScore({
      instrument: 'piano',
      level: 8,
      timeSignature: '4/4',
      keySignature: 'Eb',
      mode: 'harmonic_minor',
      measureCount: 8,
      seed: 8008,
    });
    expect(l8.measures).toHaveLength(8);
    expect(
      l8.measures.some((m) => m.voices[1].events.some((ev) => ev.pitches.length >= 2))
    ).toBe(true);
  });

  it('人聲單聲部（S/A/T/B）與四部視唱（SATB）皆符合音域、無聲部交叉與和聲小調導音規則', () => {
    // 驗證人聲單聲部四種聲部皆嚴格位於對應音域與譜號
    for (const part of VOCAL_PART_IDS) {
      const score = generateScore({
        instrument: 'vocal_solo',
        vocalPart: part,
        level: 3,
        timeSignature: '3/4',
        keySignature: 'C',
        mode: 'harmonic_minor',
        measureCount: 8,
        seed: 5555 + part.length,
      });
      expect(score.isGrandStaff).toBe(false);
      expect(score.isSatb).toBe(false);
      expect(score.displayTonalityLabel).toBe('A 和聲小調 (無升降)');
      const range = getVocalPartMidiRange(part, 3);
      for (const m of score.measures) {
        expect(m.voices).toHaveLength(1);
        for (const ev of m.voices[0].events) {
          for (const p of ev.pitches) {
            expect(p.midi).toBeGreaterThanOrEqual(range.min);
            expect(p.midi).toBeLessThanOrEqual(range.max);
          }
        }
      }
    }

    // 驗證 SATB 四部視唱在和聲小調中具備 4 聲部、嚴格無聲部交叉、且出現升高導音 G#
    const satbScore = generateScore({
      instrument: 'vocal_satb',
      level: 2,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'harmonic_minor',
      measureCount: 8,
      seed: 8888,
    });
    expect(satbScore.isGrandStaff).toBe(true);
    expect(satbScore.isSatb).toBe(true);

    let sawRaisedLeadingTone = false;
    for (const m of satbScore.measures) {
      expect(m.voices.map((v) => v.voiceId)).toEqual([
        'soprano',
        'alto',
        'tenor',
        'bass',
      ]);
      const [sV, aV, tV, bV] = m.voices;
      for (let i = 0; i < sV.events.length; i += 1) {
        const sEv = sV.events[i];
        const aEv = aV.events[i];
        const tEv = tV.events[i];
        const bEv = bV.events[i];
        if (sEv.isRest) {
          expect(aEv.isRest && tEv.isRest && bEv.isRest).toBe(true);
          continue;
        }
        const sMidi = sEv.pitches[0].midi;
        const aMidi = aEv.pitches[0].midi;
        const tMidi = tEv.pitches[0].midi;
        const bMidi = bEv.pitches[0].midi;
        expect(bMidi).toBeLessThanOrEqual(tMidi);
        expect(tMidi).toBeLessThanOrEqual(aMidi);
        expect(aMidi).toBeLessThanOrEqual(sMidi);

        if (
          [sEv, aEv, tEv, bEv].some(
            (ev) => ev.pitches[0].step === 'G' && ev.pitches[0].accidental === '#'
          )
        ) {
          sawRaisedLeadingTone = true;
        }
      }
    }
    expect(sawRaisedLeadingTone).toBe(true);
  });

  it('5 拍（5/4、5/8）會產出 2+3 或 3+2 拍群，7 拍（7/8）會產出 2+2+3、2+3+2 或 3+2+2 拍群且可依 seed 重現', () => {
    const seen54 = new Set<string>();
    const seen58 = new Set<string>();
    const seen78 = new Set<string>();

    for (let i = 0; i < 40; i += 1) {
      const s54 = generateScore({
        instrument: 'piano',
        level: 3,
        timeSignature: '5/4',
        keySignature: 'C',
        mode: 'major',
        measureCount: 4,
        seed: 5400 + i,
      });
      expect(s54.beatGrouping).toBeDefined();
      const g54 = s54.beatGrouping!.join('+');
      expect(['2+3', '3+2']).toContain(g54);
      seen54.add(g54);

      const s58 = generateScore({
        instrument: 'violin',
        level: 3,
        timeSignature: '5/8',
        keySignature: 'G',
        mode: 'major',
        measureCount: 4,
        seed: 5800 + i,
      });
      expect(s58.beatGrouping).toBeDefined();
      const g58 = s58.beatGrouping!.join('+');
      expect(['2+3', '3+2']).toContain(g58);
      seen58.add(g58);

      const s78 = generateScore({
        instrument: 'piano',
        level: 4,
        timeSignature: '7/8',
        keySignature: 'D',
        mode: 'harmonic_minor',
        measureCount: 4,
        seed: 7800 + i,
      });
      expect(s78.beatGrouping).toBeDefined();
      const g78 = s78.beatGrouping!.join('+');
      expect(['2+2+3', '2+3+2', '3+2+2']).toContain(g78);
      seen78.add(g78);
    }

    expect(seen54.size).toBe(2);
    expect(seen58.size).toBe(2);
    expect(seen78.size).toBe(3);

    // 規則拍號（如 4/4）不設 beatGrouping
    const s44 = generateScore({
      instrument: 'piano',
      level: 2,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 4400,
    });
    expect(s44.beatGrouping).toBeUndefined();
  });

  it(
    '【全調式與全樂器窮舉壓力測試】5 樂器 × 3 調式 × 8 難度 × 14 拍號 × 15 調號（25,200 組合，總計 50,400 份樂譜）全部通過拍數、音域、SATB 無交叉與終止式驗證',
    () => {
      // 25,200 種組合 × 每組合 2 份 = 50,400 份樂譜（涵蓋全 14 種拍號、全 15 調號／30 大小調、和聲小調重升導音與 SATB 四部對位）
      const SAMPLES_PER_COMBO = 2;
      const measureCounts: readonly MeasureCount[] = [4, 8, 16];

      let totalScores = 0;
      let totalMelodyIntervals = 0;
      let stepwiseIntervals = 0;
      let largeLeapOpportunities = 0;
      let largeLeapRecoveries = 0;

      for (const instrument of INSTRUMENT_IDS) {
        for (const mode of MODE_IDS) {
          for (const level of DIFFICULTY_LEVELS) {
            const spec = DIFFICULTY_SPECS[level];
            const pianoBassRange = getPianoBassMidiRange(level);

            for (const timeSignature of TIME_SIGNATURE_IDS) {
              const expectedUnits = TIME_SIGNATURES[timeSignature].unitsPerMeasure;

              for (const keySignature of KEY_SIGNATURE_IDS) {
                const allowedPitchClasses = getModePitchClasses(keySignature, mode);

                for (let i = 0; i < SAMPLES_PER_COMBO; i += 1) {
                  const measureCount = measureCounts[i % measureCounts.length];
                  const vocalPart = VOCAL_PART_IDS[i % VOCAL_PART_IDS.length];
                  const melodyRange = getMelodyMidiRange(instrument, level, vocalPart);
                  const seed =
                    totalScores * 2654435761 + (i + 1) * 97 + level * 13;

                  const score = generateScore({
                    instrument,
                    vocalPart,
                    level,
                    timeSignature,
                    keySignature,
                    mode,
                    measureCount,
                    seed,
                  });
                  totalScores += 1;

                  if (score.measures.length !== measureCount) {
                    throw new Error(`小節數不符：預期 ${measureCount}，實際 ${score.measures.length}`);
                  }
                  if (score.unitsPerMeasure !== expectedUnits) {
                    throw new Error(`拍號總單位不符：預期 ${expectedUnits}，實際 ${score.unitsPerMeasure}`);
                  }
                  if (score.resolvedKey !== keySignature || score.resolvedMode !== mode) {
                    throw new Error(`調性解析不符`);
                  }

                  const melodyPitches = [];
                  const expectedVoiceCount =
                    instrument === 'vocal_satb'
                      ? 4
                      : instrument === 'piano'
                        ? 2
                        : 1;

                  for (let mIdx = 0; mIdx < score.measures.length; mIdx += 1) {
                    const measure = score.measures[mIdx];
                    if (measure.voices.length !== expectedVoiceCount) {
                      throw new Error(`聲部數不符（${instrument}）：實際 ${measure.voices.length}`);
                    }

                    for (const voice of measure.voices) {
                      let runningInMeasure = 0;
                      for (const ev of voice.events) {
                        if (ev.startUnitInMeasure !== runningInMeasure) {
                          throw new Error(`小節內起始時間錯位：${ev.id}`);
                        }
                        if (ev.startUnitGlobal !== mIdx * expectedUnits + runningInMeasure) {
                          throw new Error(`全域起始時間錯位：${ev.id}`);
                        }
                        runningInMeasure += ev.durationUnits;

                        const isMelodyVoice =
                          voice.voiceId === 'melody' ||
                          voice.voiceId === 'treble' ||
                          voice.voiceId === 'soprano';

                        if (ev.isRest) {
                          if (ev.pitches.length !== 0) {
                            throw new Error(`休止符不可帶音高：${ev.id}`);
                          }
                          if (isMelodyVoice) {
                            if (level === 1 && ev.duration !== 'qd') {
                              throw new Error(
                                `Level 1 僅允許附點四分休止符（qd），實際為 ${ev.duration}：${ev.id}`
                              );
                            }
                            if (level <= 4 && ev.duration === '8') {
                              throw new Error(
                                `Level 1～4 不可出現八分休止符：${ev.id}`
                              );
                            }
                          }
                        } else {
                          if (isMelodyVoice) {
                            if (
                              level <= 2 &&
                              (ev.duration === '8' ||
                                ev.duration === '8d' ||
                                ev.duration === '16')
                            ) {
                              throw new Error(
                                `Level 1～2 不可出現八分／十六分音符（${ev.duration}）：${ev.id}`
                              );
                            }
                            if (
                              level <= 5 &&
                              (ev.duration === '8d' || ev.duration === '16')
                            ) {
                              throw new Error(
                                `Level 1～5 不可出現附點八分／十六分音符（${ev.duration}）：${ev.id}`
                              );
                            }
                          }
                          if (ev.pitches.length < 1) {
                            throw new Error(`非休止事件缺少音高：${ev.id}`);
                          }

                          let range = melodyRange;
                          if (instrument === 'piano' && voice.voiceId === 'bass') {
                            range = pianoBassRange;
                          } else if (instrument === 'vocal_satb') {
                            range = getVocalPartMidiRange(
                              voice.voiceId as 'soprano' | 'alto' | 'tenor' | 'bass',
                              level
                            );
                          }

                          for (const p of ev.pitches) {
                            if (p.midi < range.min || p.midi > range.max) {
                              throw new Error(
                                `音高超出音域（${instrument} ${mode} L${level} ${voice.voiceId}）：midi=${p.midi}, range=[${range.min},${range.max}]`
                              );
                            }
                            if (!allowedPitchClasses.has(p.midi % 12)) {
                              throw new Error(
                                `出現非調式音（${keySignature} ${mode}）：${p.vexKey} (midi=${p.midi})`
                              );
                            }
                          }

                          if (
                            voice.voiceId === 'melody' ||
                            voice.voiceId === 'treble' ||
                            voice.voiceId === 'soprano'
                          ) {
                            melodyPitches.push(ev.pitches[0]);
                          }
                        }
                      }
                      if (runningInMeasure !== expectedUnits) {
                        throw new Error(
                          `小節拍數不符（${timeSignature} m=${mIdx}）：預期 ${expectedUnits}，實際 ${runningInMeasure}`
                        );
                      }
                    }

                    // SATB 額外嚴格校驗：每一拍絕不可出現聲部交叉（Bass <= Tenor <= Alto <= Soprano）
                    if (instrument === 'vocal_satb') {
                      const [sV, aV, tV, bV] = measure.voices;
                      for (let eIdx = 0; eIdx < sV.events.length; eIdx += 1) {
                        if (sV.events[eIdx].isRest) continue;
                        const sM = sV.events[eIdx].pitches[0].midi;
                        const aM = aV.events[eIdx].pitches[0].midi;
                        const tM = tV.events[eIdx].pitches[0].midi;
                        const bM = bV.events[eIdx].pitches[0].midi;
                        if (!(bM <= tM && tM <= aM && aM <= sM)) {
                          throw new Error(
                            `SATB 聲部交叉（seed=${seed}, m=${mIdx}, e=${eIdx}）：B=${bM}, T=${tM}, A=${aM}, S=${sM}`
                          );
                        }
                      }
                    }
                  }

                  // 首音規則：Level 1～4 強制從該調性主音（Tonic, scaleDegree === 0）開始；Level 5+ 落於主和弦（1 / 3 / 5 級）
                  const firstMeasureEvents = score.measures[0].voices[0].events;
                  if (firstMeasureEvents[0].isRest) {
                    throw new Error(`首音不可為休止符（seed=${seed}）`);
                  }
                  const firstDegree = firstMeasureEvents[0].pitches[0].scaleDegree;
                  if (level <= 4) {
                    if (firstDegree !== 0) {
                      throw new Error(
                        `Level ${level} 首音必須為主音（scaleDegree=0），實際為 ${firstDegree}（seed=${seed}）`
                      );
                    }
                  } else if (![0, 2, 4].includes(firstDegree)) {
                    throw new Error(`首音未落於主和弦（seed=${seed}）`);
                  }

                  // 最後一小節最後一音必須強制落於主音（Tonic, scaleDegree === 0）
                  const lastMeasureEvents =
                    score.measures[measureCount - 1].voices[0].events;
                  const lastEvent = lastMeasureEvents[lastMeasureEvents.length - 1];
                  if (lastEvent.isRest || lastEvent.pitches[0].scaleDegree !== 0) {
                    throw new Error(`結尾音未落於主音 Tonic（seed=${seed}）`);
                  }

                  // SATB 終止低音 Bass 也必須落於主音 Tonic
                  if (instrument === 'vocal_satb') {
                    const lastBassEvents =
                      score.measures[measureCount - 1].voices[3].events;
                    const lastBass = lastBassEvents[lastBassEvents.length - 1];
                    if (lastBass.isRest || lastBass.pitches[0].scaleDegree !== 0) {
                      throw new Error(`SATB 結尾低音未落於主音（seed=${seed}）`);
                    }
                  }

                  // 旋律音程移動檢驗
                  let prevDelta = 0;
                  for (let n = 1; n < melodyPitches.length; n += 1) {
                    const delta =
                      melodyPitches[n].diatonicIndex -
                      melodyPitches[n - 1].diatonicIndex;
                    const dist = Math.abs(delta);

                    if (dist > spec.maxLeapSteps) {
                      throw new Error(
                        `跳進超標（L${level} max=${spec.maxLeapSteps}）：dist=${dist}, seed=${seed}`
                      );
                    }

                    totalMelodyIntervals += 1;
                    if (dist === 1) {
                      stepwiseIntervals += 1;
                    }

                    if (
                      n < melodyPitches.length - 1 &&
                      Math.abs(prevDelta) >= spec.largeLeapThreshold
                    ) {
                      largeLeapOpportunities += 1;
                      if (delta === (prevDelta > 0 ? -1 : 1)) {
                        largeLeapRecoveries += 1;
                      }
                    }

                    prevDelta = delta;
                  }
                }
              }
            }
          }
        }
      }

      expect(totalScores).toBe(
        5 * 3 * 8 * TIME_SIGNATURE_IDS.length * KEY_SIGNATURE_IDS.length * SAMPLES_PER_COMBO
      );

      const stepwiseRatio = stepwiseIntervals / totalMelodyIntervals;
      const recoveryRatio =
        largeLeapOpportunities > 0
          ? largeLeapRecoveries / largeLeapOpportunities
          : 1;

      expect(stepwiseRatio).toBeGreaterThanOrEqual(0.62);
      expect(stepwiseRatio).toBeLessThanOrEqual(0.88);
      expect(recoveryRatio).toBeGreaterThanOrEqual(0.75);
    },
    60000
  );
});
