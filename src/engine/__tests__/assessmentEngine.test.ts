import { describe, expect, it } from 'vitest';
import { assessPerformance } from '../assessmentEngine';
import {
  computeOnsetToleranceSec,
  type PitchPoint,
} from '../assessmentTypes';
import {
  estimateGlobalLatency,
  filterShortVoicedGlitches,
} from '../latencyAlignment';
import type { ExpectedNote } from '../scoreTimeline';

interface PerNoteSyntheticOverride {
  /** 完全漏唱 */
  missing?: boolean;
  /** 覆寫單顆音符的音分偏移（cents） */
  pitchOffsetCents?: number;
  /** 覆寫單顆音符的起音位移（秒；負＝搶拍、正＝拖拍） */
  onsetShiftSec?: number;
  /** 覆寫單顆音符的結尾位移（秒） */
  endShiftSec?: number;
  /** 僅演唱音符前段之指定比例（0..1，用來模擬覆蓋率不足） */
  voicedFraction?: number;
}

interface SyntheticGlitchPulse {
  startSec: number;
  durationSec: number;
  midi: number;
}

interface SyntheticTrackOptions {
  hopSec?: number;
  /** 全域硬體延遲（秒；正值代表整體錄音慢於樂譜） */
  globalLatencySec?: number;
  /** 整首固定音分偏移（cents） */
  pitchOffsetCents?: number;
  /** 正弦抖音振幅（cents） */
  vibratoAmpCents?: number;
  /** 正弦抖音頻率（Hz） */
  vibratoRateHz?: number;
  /** 起音滑音起始音分偏移（例如 -150 表示從低 150¢ 滑入目標音） */
  attackScoopCents?: number;
  /** 起音滑音佔該音符長度的比例（預設 0.12） */
  attackScoopRatio?: number;
  /** 尾音換氣掉落音分偏移（例如 -120） */
  releaseDropCents?: number;
  /** 尾音掉落佔該音符長度的比例（預設 0.08） */
  releaseDropRatio?: number;
  /** 單顆音符覆寫設定（鍵為 noteId） */
  perNoteOverrides?: Record<string, PerNoteSyntheticOverride>;
  /** 額外注入之孤立短脈衝（如 40ms 節拍器漏音） */
  glitchPulses?: SyntheticGlitchPulse[];
  /** 強制總時長（秒） */
  totalDurationSec?: number;
}

/**
 * 合成測試輔助函式：依 ExpectedNote[] 模擬產生帶指定延遲、偏移、抖音、滑音與雜訊脈衝的 PitchPoint[]
 */
export function generateSyntheticPitchTrack(
  expectedNotes: readonly ExpectedNote[],
  options: SyntheticTrackOptions = {}
): PitchPoint[] {
  const hopSec = options.hopSec ?? 0.02;
  const globalLatencySec = options.globalLatencySec ?? 0;
  const globalPitchOffsetCents = options.pitchOffsetCents ?? 0;
  const vibratoAmpCents = options.vibratoAmpCents ?? 0;
  const vibratoRateHz = options.vibratoRateHz ?? 5.5;
  const attackScoopCents = options.attackScoopCents ?? 0;
  const attackScoopRatio = options.attackScoopRatio ?? 0.12;
  const releaseDropCents = options.releaseDropCents ?? 0;
  const releaseDropRatio = options.releaseDropRatio ?? 0.08;
  const perNoteOverrides = options.perNoteOverrides ?? {};
  const glitchPulses = options.glitchPulses ?? [];

  const lastNoteEnd = expectedNotes.reduce(
    (max, n) => Math.max(max, n.endSec),
    0
  );
  const lastGlitchEnd = glitchPulses.reduce(
    (max, g) => Math.max(max, g.startSec + g.durationSec),
    0
  );
  const totalDurationSec =
    options.totalDurationSec ??
    Math.max(lastNoteEnd + Math.max(0, globalLatencySec) + 0.4, lastGlitchEnd + 0.2);

  // 建立每個音符實際發聲的物理時間區間（已套用全域硬體延遲與單音位移）
  const activeIntervals = expectedNotes
    .map((note) => {
      const ov = perNoteOverrides[note.noteId];
      if (ov?.missing) return null;

      const noteDur = note.endSec - note.startSec;
      const onsetShift = ov?.onsetShiftSec ?? 0;
      const endShift = ov?.endShiftSec ?? 0;
      const voicedFraction = ov?.voicedFraction ?? 1;

      const rawStart = note.startSec + onsetShift;
      const rawEnd =
        rawStart + Math.max(0, (noteDur + endShift - onsetShift) * voicedFraction);

      return {
        note,
        startSec: rawStart + globalLatencySec,
        endSec: rawEnd + globalLatencySec,
        pitchOffsetCents: ov?.pitchOffsetCents ?? globalPitchOffsetCents,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const frameCount = Math.max(1, Math.ceil(totalDurationSec / hopSec) + 1);
  const points: PitchPoint[] = new Array(frameCount);

  for (let i = 0; i < frameCount; i += 1) {
    const t = Number((i * hopSec).toFixed(6));
    let midi: number | null = null;
    let clarity = 0;
    let rms = 0.002;

    // 優先匹配實際發聲音符區間（若搶拍造成相鄰重疊，以後出現的音符為準）
    let matched: (typeof activeIntervals)[number] | null = null;
    for (let j = 0; j < activeIntervals.length; j += 1) {
      const iv = activeIntervals[j];
      if (t >= iv.startSec - 1e-6 && t <= iv.endSec - 1e-6) {
        matched = iv;
      }
    }

    if (matched) {
      const span = Math.max(1e-6, matched.endSec - matched.startSec);
      const progress = Math.max(0, Math.min(1, (t - matched.startSec) / span));

      let centsDelta = matched.pitchOffsetCents;

      // 起音滑音（線性滑入穩定音高）
      if (attackScoopCents !== 0 && attackScoopRatio > 0 && progress < attackScoopRatio) {
        const scoopFactor = 1 - progress / attackScoopRatio;
        centsDelta += attackScoopCents * scoopFactor;
      }

      // 尾音掉落
      if (
        releaseDropCents !== 0 &&
        releaseDropRatio > 0 &&
        progress > 1 - releaseDropRatio
      ) {
        const dropFactor =
          (progress - (1 - releaseDropRatio)) / releaseDropRatio;
        centsDelta += releaseDropCents * dropFactor;
      }

      // 正常正弦抖音（Vibrato）
      if (vibratoAmpCents !== 0) {
        centsDelta +=
          vibratoAmpCents * Math.sin(2 * Math.PI * vibratoRateHz * (t - matched.startSec));
      }

      midi = matched.note.midi + centsDelta / 100;
      clarity = 0.96;
      rms = 0.12;
    }

    // 疊加孤立短脈衝（例如節拍器漏音）
    if (midi === null && glitchPulses.length > 0) {
      for (let g = 0; g < glitchPulses.length; g += 1) {
        const pulse = glitchPulses[g];
        // durationSec 以含首尾幀寬度為準，確保 40ms 在 20ms hop 下剛好產生 2 幀
        const endExclusive = pulse.startSec + pulse.durationSec;
        if (t >= pulse.startSec - 1e-6 && t < endExclusive - 1e-6) {
          midi = pulse.midi;
          clarity = 0.9;
          rms = 0.08;
          break;
        }
      }
    }

    points[i] = { timeSec: t, midi, clarity, rms };
  }

  return points;
}

/** 建立標準測試旋律（8 顆四分音符，60 BPM 下每顆 1.0 秒，包含連唱與一次休止間隙） */
function createSampleMelody(): ExpectedNote[] {
  const defs: Array<{
    id: string;
    midi: number;
    startSec: number;
    endSec: number;
    label: string;
    measureIndex: number;
  }> = [
    { id: 'n1', midi: 60, startSec: 0.0, endSec: 0.9, label: 'C4', measureIndex: 0 },
    { id: 'n2', midi: 62, startSec: 1.0, endSec: 1.9, label: 'D4', measureIndex: 0 },
    { id: 'n3', midi: 64, startSec: 2.0, endSec: 3.0, label: 'E4', measureIndex: 0 },
    { id: 'n4', midi: 65, startSec: 3.0, endSec: 4.0, label: 'F4', measureIndex: 0 },
    { id: 'n5', midi: 67, startSec: 4.5, endSec: 5.5, label: 'G4', measureIndex: 1 },
    { id: 'n6', midi: 69, startSec: 5.5, endSec: 6.5, label: 'A4', measureIndex: 1 },
    { id: 'n7', midi: 67, startSec: 6.5, endSec: 7.4, label: 'G4', measureIndex: 1 },
    { id: 'n8', midi: 60, startSec: 7.5, endSec: 8.5, label: 'C4', measureIndex: 1 },
  ];

  return defs.map((d) => ({
    noteId: d.id,
    midi: d.midi,
    startSec: d.startSec,
    endSec: d.endSec,
    measureIndex: d.measureIndex,
    voiceId: 'melody',
    pitchLabel: d.label,
  }));
}

describe('assessmentEngine 與 latencyAlignment 單元測試', () => {
  it('1. 完美演唱：全數判定 correct，總分 100%', () => {
    const notes = createSampleMelody();
    const track = generateSyntheticPitchTrack(notes);

    const result = assessPerformance(notes, track, {
      bpm: 60,
      strictness: 'moderate',
    });

    expect(Math.abs(result.estimatedLatencySec)).toBeLessThanOrEqual(0.01);
    expect(result.scorePercent).toBe(100);
    expect(result.correct).toBe(notes.length);
    expect(result.wrong).toBe(0);
    expect(result.missing).toBe(0);
    expect(result.earlyOrLate).toBe(0);
    expect(result.intonationError).toBe(0);
    expect(result.counts).toEqual({
      correct: notes.length,
      wrong: 0,
      missing: 0,
      earlyOrLate: 0,
      intonationError: 0,
    });

    for (const nr of result.noteResults) {
      expect(nr.verdict).toBe('correct');
      expect(nr.pitchStatus).toBe('accurate');
      expect(nr.timingStatus).toBe('on_time');
      expect(Math.abs(nr.pitchErrorCents ?? 999)).toBeLessThan(1);
    }
  });

  it('2. 全域硬體延遲（整體慢 +180ms）：自動校正後誤差壓在 ±20ms 內，不會整首誤判 early_or_late', () => {
    const notes = createSampleMelody();
    const delayedTrack = generateSyntheticPitchTrack(notes, {
      globalLatencySec: 0.18,
    });

    // 開啟自動延遲校正
    const calibrated = assessPerformance(notes, delayedTrack, {
      bpm: 60,
      strictness: 'moderate',
      autoCalibrateLatency: true,
    });

    expect(Math.abs(calibrated.estimatedLatencySec - 0.18)).toBeLessThanOrEqual(
      0.02
    );
    expect(calibrated.correct).toBe(notes.length);
    expect(calibrated.earlyOrLate).toBe(0);
    expect(calibrated.scorePercent).toBe(100);

    // 關閉自動校正且手動延遲為 0 時，應確實偵測出遲到（early_or_late）
    const uncalibrated = assessPerformance(notes, delayedTrack, {
      bpm: 60,
      strictness: 'moderate',
      autoCalibrateLatency: false,
      manualLatencySec: 0,
    });

    expect(uncalibrated.estimatedLatencySec).toBe(0);
    expect(uncalibrated.earlyOrLate).toBeGreaterThan(0);

    // 手動指定延遲 +0.18s 時應完全對齊
    const manualCalibrated = assessPerformance(notes, delayedTrack, {
      bpm: 60,
      strictness: 'moderate',
      autoCalibrateLatency: false,
      manualLatencySec: 0.18,
    });
    expect(manualCalibrated.estimatedLatencySec).toBe(0.18);
    expect(manualCalibrated.correct).toBe(notes.length);
  });

  it('3. 正常抖音（±25 cents 正弦波動）與起音滑音／尾音掉落：仍穩定判定為 correct', () => {
    const notes = createSampleMelody();
    const expressiveTrack = generateSyntheticPitchTrack(notes, {
      vibratoAmpCents: 25,
      vibratoRateHz: 5.5,
      attackScoopCents: -160,
      attackScoopRatio: 0.12,
      releaseDropCents: -130,
      releaseDropRatio: 0.08,
    });

    const result = assessPerformance(notes, expressiveTrack, {
      bpm: 60,
      strictness: 'strict',
    });

    expect(result.scorePercent).toBe(100);
    expect(result.correct).toBe(notes.length);
    for (const nr of result.noteResults) {
      expect(nr.verdict).toBe('correct');
      expect(Math.abs(nr.pitchErrorCents ?? 999)).toBeLessThanOrEqual(15);
    }
  });

  it('4. 八度等效：整首低唱一個八度（-12 半音），開啟 octaveTolerance 全對、關閉全判 wrong', () => {
    const notes = createSampleMelody();
    const lowOctaveTrack = generateSyntheticPitchTrack(notes, {
      pitchOffsetCents: -1200,
      globalLatencySec: 0.15,
    });

    const withOctaveTolerance = assessPerformance(notes, lowOctaveTrack, {
      bpm: 60,
      strictness: 'moderate',
      octaveTolerance: true,
    });
    expect(
      Math.abs(withOctaveTolerance.estimatedLatencySec - 0.15)
    ).toBeLessThanOrEqual(0.02);
    expect(withOctaveTolerance.correct).toBe(notes.length);
    expect(withOctaveTolerance.scorePercent).toBe(100);

    const withoutOctaveTolerance = assessPerformance(notes, lowOctaveTrack, {
      bpm: 60,
      strictness: 'moderate',
      octaveTolerance: false,
    });
    expect(withoutOctaveTolerance.wrong).toBe(notes.length);
    expect(withoutOctaveTolerance.correct).toBe(0);
    expect(withoutOctaveTolerance.scorePercent).toBe(0);
    for (const nr of withoutOctaveTolerance.noteResults) {
      expect(nr.verdict).toBe('wrong');
      expect(nr.pitchStatus).toBe('wrong');
      expect(Math.abs((nr.pitchErrorCents ?? 0) + 1200)).toBeLessThan(1);
    }
  });

  it('5. 五維度邊界驗證：漏唱、唱錯音、偏高 55¢、拖拍 250ms、搶拍 250ms 與 40ms 節拍器漏音脈衝', () => {
    const notes = createSampleMelody();
    // n1: 正確
    // n2: 漏唱 + 注入一個 40ms 節拍器漏音脈衝（必須被抗毛刺濾除，維持 missing）
    // n3: 唱錯音（+200¢）
    // n4: 偏高 +55¢（moderate 區間 35~60¢ → intonation_error / sharp）
    // n5: 偏低 -55¢（intonation_error / flat）
    // n6: 拖拍 +250ms（early_or_late / late）
    // n7: 搶拍 -220ms（在獨立起音間隙內，early_or_late / early）
    // n8: 正確
    const track = generateSyntheticPitchTrack(notes, {
      perNoteOverrides: {
        n2: { missing: true },
        n3: { pitchOffsetCents: 200 },
        n4: { pitchOffsetCents: 55 },
        n5: { pitchOffsetCents: -55 },
        n6: { onsetShiftSec: 0.25 },
        n7: { onsetShiftSec: -0.22 },
      },
      glitchPulses: [
        // 落在 n2（1.0s ~ 1.9s）中的 40ms 節拍器短脈衝（2 幀 × 20ms）
        { startSec: 1.3, durationSec: 0.04, midi: 62 },
      ],
    });

    // 先驗證抗毛刺過濾器確實濾除 40ms 脈衝
    const cleaned = filterShortVoicedGlitches(track, 0.06);
    const remainingInN2 = cleaned.cleanedPoints.filter(
      (p) => p.timeSec >= 1.0 && p.timeSec <= 1.9 && p.midi !== null
    );
    expect(remainingInN2.length).toBe(0);

    const result = assessPerformance(notes, track, {
      bpm: 60,
      strictness: 'moderate',
      autoCalibrateLatency: false,
      manualLatencySec: 0,
    });

    const byId = new Map(result.noteResults.map((r) => [r.noteId, r]));

    expect(byId.get('n1')?.verdict).toBe('correct');

    const n2 = byId.get('n2')!;
    expect(n2.verdict).toBe('missing');
    expect(n2.pitchStatus).toBe('missing');
    expect(n2.timingStatus).toBe('missing');
    expect(n2.voicedRatio).toBe(0);

    const n3 = byId.get('n3')!;
    expect(n3.verdict).toBe('wrong');
    expect(n3.pitchStatus).toBe('wrong');
    expect(Math.round(n3.pitchErrorCents ?? 0)).toBe(200);

    const n4 = byId.get('n4')!;
    expect(n4.verdict).toBe('intonation_error');
    expect(n4.pitchStatus).toBe('sharp');
    expect(Math.round(n4.pitchErrorCents ?? 0)).toBe(55);

    const n5 = byId.get('n5')!;
    expect(n5.verdict).toBe('intonation_error');
    expect(n5.pitchStatus).toBe('flat');
    expect(Math.round(n5.pitchErrorCents ?? 0)).toBe(-55);

    const n6 = byId.get('n6')!;
    expect(n6.verdict).toBe('early_or_late');
    expect(n6.timingStatus).toBe('late');
    expect(n6.pitchStatus).toBe('accurate');
    expect(n6.onsetDeltaSec ?? 0).toBeGreaterThan(0.2);

    const n7 = byId.get('n7')!;
    expect(n7.verdict).toBe('early_or_late');
    expect(n7.timingStatus).toBe('early');
    expect(n7.pitchStatus).toBe('accurate');
    expect(n7.onsetDeltaSec ?? 0).toBeLessThan(-0.18);

    expect(byId.get('n8')?.verdict).toBe('correct');

    expect(result.counts).toEqual({
      correct: 2,
      wrong: 1,
      missing: 1,
      earlyOrLate: 2,
      intonationError: 2,
    });
  });

  it('5b. 判定優先序與覆蓋率邊界：同時唱錯又拖拍判 wrong；覆蓋率低於 25% 判 missing', () => {
    const notes = createSampleMelody().slice(0, 3);
    const track = generateSyntheticPitchTrack(notes, {
      perNoteOverrides: {
        // n1 同時唱錯 (+150¢) 又拖拍 (+250ms) → 必須優先判 wrong，同時保留 timingStatus = late
        n1: { pitchOffsetCents: 150, onsetShiftSec: 0.25 },
        // n2 覆蓋率僅 18% (< 25%) → 必須判 missing
        n2: { voicedFraction: 0.18 },
        // n3 同時偏高 (+45¢) 又拖拍 (+220ms) → 必須優先判 intonation_error，同時保留 timingStatus = late
        n3: { pitchOffsetCents: 45, onsetShiftSec: 0.22 },
      },
    });

    const result = assessPerformance(notes, track, {
      bpm: 60,
      strictness: 'moderate',
      autoCalibrateLatency: false,
      manualLatencySec: 0,
    });

    expect(result.noteResults[0].verdict).toBe('wrong');
    expect(result.noteResults[0].pitchStatus).toBe('wrong');
    expect(result.noteResults[0].timingStatus).toBe('late');

    expect(result.noteResults[1].verdict).toBe('missing');
    expect(result.noteResults[1].voicedRatio).toBeLessThan(0.25);

    expect(result.noteResults[2].verdict).toBe('intonation_error');
    expect(result.noteResults[2].pitchStatus).toBe('sharp');
    expect(result.noteResults[2].timingStatus).toBe('late');
  });

  it('6. 嚴格度切換：同一份帶 +40¢ 偏差錄音，lenient 判 correct、strict 判 intonation_error', () => {
    const notes = createSampleMelody();
    const slightlySharpTrack = generateSyntheticPitchTrack(notes, {
      pitchOffsetCents: 40,
    });

    const lenientRes = assessPerformance(notes, slightlySharpTrack, {
      bpm: 60,
      strictness: 'lenient',
    });
    const moderateRes = assessPerformance(notes, slightlySharpTrack, {
      bpm: 60,
      strictness: 'moderate',
    });
    const strictRes = assessPerformance(notes, slightlySharpTrack, {
      bpm: 60,
      strictness: 'strict',
    });

    expect(lenientRes.correct).toBe(notes.length);
    expect(lenientRes.intonationError).toBe(0);
    expect(lenientRes.scorePercent).toBe(100);

    expect(moderateRes.intonationError).toBe(notes.length);
    expect(moderateRes.correct).toBe(0);

    expect(strictRes.intonationError).toBe(notes.length);
    expect(strictRes.correct).toBe(0);

    // 確認門檻覆寫生效（將 strict 的 correctCents 覆寫為 45¢）
    const overridden = assessPerformance(notes, slightlySharpTrack, {
      bpm: 60,
      strictness: 'strict',
      correctCents: 45,
    });
    expect(overridden.correct).toBe(notes.length);
  });

  it('7. 靜音保護與動態 BPM 容許值：無效人聲時延遲回傳 0；BPM 變化正確套用上下限', () => {
    const notes = createSampleMelody();
    const silentTrack = generateSyntheticPitchTrack(notes, {
      perNoteOverrides: Object.fromEntries(
        notes.map((n) => [n.noteId, { missing: true }])
      ),
    });

    expect(estimateGlobalLatency(notes, silentTrack)).toBe(0);

    const silentAssessment = assessPerformance(notes, silentTrack, {
      bpm: 60,
      strictness: 'moderate',
    });
    expect(silentAssessment.estimatedLatencySec).toBe(0);
    expect(silentAssessment.missing).toBe(notes.length);
    expect(silentAssessment.scorePercent).toBe(0);

    // BPM 動態 Onset 容許值檢查
    // 60 BPM (1.0s/beat): lenient max(0.18, 1/6)=0.18, moderate max(0.12, 1/8)=0.125, strict max(0.08, 1/12)=0.0833
    expect(computeOnsetToleranceSec('lenient', 60)).toBeCloseTo(0.18, 4);
    expect(computeOnsetToleranceSec('moderate', 60)).toBeCloseTo(0.125, 4);
    expect(computeOnsetToleranceSec('strict', 60)).toBeCloseTo(1 / 12, 4);

    // 極慢速 20 BPM (3.0s/beat) 應受上限夾制
    expect(computeOnsetToleranceSec('lenient', 20)).toBe(0.32);
    expect(computeOnsetToleranceSec('moderate', 20)).toBe(0.24);
    expect(computeOnsetToleranceSec('strict', 20)).toBe(0.16);

    // 快速 180 BPM (0.333s/beat) 應受下限保護
    expect(computeOnsetToleranceSec('lenient', 180)).toBe(0.18);
    expect(computeOnsetToleranceSec('moderate', 180)).toBe(0.12);
    expect(computeOnsetToleranceSec('strict', 180)).toBe(0.08);
  });
});
