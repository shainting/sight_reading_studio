/**
 * 全域硬體延遲校正與音高軌跡前處理模組
 * 透過「粗搜（20ms）＋ 細搜（5ms）」在 [-0.10s, +0.35s] 內最佳化音高吻合度、
 * 有聲覆蓋率與起音邊界對齊度，估計瀏覽器播音至麥克風收音的整體延遲秒數。
 * 本模組皆為純函式，無任何 DOM、React 或 Web Audio 依賴。
 */

import {
  DEFAULT_ASSESSMENT_PARAMS,
  type LatencyAlignmentOptions,
  type PitchPoint,
} from './assessmentTypes';
import type { ExpectedNote } from './scoreTimeline';

/** 連續有效有聲區段描述 */
export interface VoicedSegment {
  startIdx: number;
  endIdx: number;
  startTime: number;
  endTime: number;
  /** 涵蓋首尾幀寬度之實際持續秒數（(endTime - startTime) + hopSec） */
  durationSec: number;
  frameCount: number;
}

/** 抗毛刺過濾後之前處理結果 */
export interface CleanedPitchTrack {
  cleanedPoints: PitchPoint[];
  segments: VoicedSegment[];
  hopSec: number;
}

const DEFAULT_HOP_SEC = 0.02;
const DEFAULT_MIN_LATENCY_SEC = -0.1;
const DEFAULT_MAX_LATENCY_SEC = 0.35;
const COARSE_STEP_MS = 20;
const FINE_STEP_MS = 5;
const FINE_RADIUS_MS = 25;
const DEFAULT_MIN_GLOBAL_VOICED_RATIO = 0.08;
const MIN_VOICED_FRAMES_FOR_CALIBRATION = 5;

/**
 * 計算實際音高與目標音高之帶正負號音分誤差（cents）
 * - 正值代表偏高（Sharp）、負值代表偏低（Flat）
 * - 啟用 octaveTolerance 時，於 {Δ, Δ - 1200, Δ + 1200} 中挑選絕對值最小者並保留其正負號
 */
export function computeSignedPitchErrorCents(
  actualMidi: number,
  expectedMidi: number,
  octaveTolerance: boolean
): number {
  const rawCents = (actualMidi - expectedMidi) * 100;
  if (!octaveTolerance) {
    return rawCents;
  }

  const downOctave = rawCents - 1200;
  const upOctave = rawCents + 1200;

  let best = rawCents;
  if (Math.abs(downOctave) < Math.abs(best)) {
    best = downOctave;
  }
  if (Math.abs(upOctave) < Math.abs(best)) {
    best = upOctave;
  }
  return best;
}

/**
 * 推估音高幀序列之取樣步進時間（hopSec），預設回傳 0.02s（20ms）
 */
export function estimateHopSec(points: readonly PitchPoint[]): number {
  if (points.length < 2) return DEFAULT_HOP_SEC;

  const diffs: number[] = [];
  const limit = Math.min(points.length - 1, 64);
  for (let i = 0; i < limit; i += 1) {
    const dt = points[i + 1].timeSec - points[i].timeSec;
    if (Number.isFinite(dt) && dt > 1e-4 && dt <= 0.2) {
      diffs.push(dt);
    }
  }

  if (diffs.length === 0) return DEFAULT_HOP_SEC;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/**
 * 確保點列按 timeSec 遞增排序（已排序時 O(n) 快速返回，不修改原陣列）
 */
function ensureSortedPoints(points: readonly PitchPoint[]): readonly PitchPoint[] {
  for (let i = 1; i < points.length; i += 1) {
    if (points[i].timeSec < points[i - 1].timeSec) {
      return [...points].sort((a, b) => a.timeSec - b.timeSec);
    }
  }
  return points;
}

/**
 * 確保音符按 startSec 遞增排序（已排序時 O(n) 快速返回，不修改原陣列）
 */
function ensureSortedNotes(notes: readonly ExpectedNote[]): readonly ExpectedNote[] {
  for (let i = 1; i < notes.length; i += 1) {
    if (notes[i].startSec < notes[i - 1].startSec) {
      return [...notes].sort((a, b) => a.startSec - b.startSec);
    }
  }
  return notes;
}

/**
 * 將音高軌跡中之連續有效有聲幀合併為有聲段，並過濾持續時間低於 minVoicedSegmentSec（預設 60ms）
 * 之孤立毛刺（例如節拍器漏音、子音爆音或背景短暫干擾）。
 */
export function filterShortVoicedGlitches(
  points: readonly PitchPoint[],
  minVoicedSegmentSec: number = DEFAULT_ASSESSMENT_PARAMS.minVoicedSegmentSec
): CleanedPitchTrack {
  if (points.length === 0) {
    return { cleanedPoints: [], segments: [], hopSec: DEFAULT_HOP_SEC };
  }

  const sorted = ensureSortedPoints(points);
  const hopSec = estimateHopSec(sorted);
  // 允許最多跨越極短 1 幀抖動或 2.5 倍 hop，但明確斷開休止與換氣
  const maxIntraSegmentGapSec = Math.max(hopSec * 2.5, 0.055);

  const rawSegments: VoicedSegment[] = [];
  let segStartIdx = -1;
  let segEndIdx = -1;

  const commitSegment = () => {
    if (segStartIdx < 0 || segEndIdx < segStartIdx) return;
    const startTime = sorted[segStartIdx].timeSec;
    const endTime = sorted[segEndIdx].timeSec;
    const frameCount = segEndIdx - segStartIdx + 1;
    const durationSec = Math.max(0, endTime - startTime) + hopSec;
    rawSegments.push({
      startIdx: segStartIdx,
      endIdx: segEndIdx,
      startTime,
      endTime,
      durationSec,
      frameCount,
    });
    segStartIdx = -1;
    segEndIdx = -1;
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const pt = sorted[i];
    if (pt.midi === null || !Number.isFinite(pt.midi)) {
      commitSegment();
      continue;
    }

    if (segStartIdx < 0) {
      segStartIdx = i;
      segEndIdx = i;
    } else {
      const gap = pt.timeSec - sorted[segEndIdx].timeSec;
      if (gap <= maxIntraSegmentGapSec + 1e-6) {
        segEndIdx = i;
      } else {
        commitSegment();
        segStartIdx = i;
        segEndIdx = i;
      }
    }
  }
  commitSegment();

  const cleanedPoints: PitchPoint[] = sorted.map((p) => ({ ...p }));
  const validSegments: VoicedSegment[] = [];

  for (const seg of rawSegments) {
    // 加上 1e-6 容差避免浮點誤差把剛好 60ms（如 3 幀 × 20ms）誤判成短於 60ms
    if (seg.durationSec + 1e-6 < minVoicedSegmentSec) {
      for (let i = seg.startIdx; i <= seg.endIdx; i += 1) {
        cleanedPoints[i].midi = null;
      }
    } else {
      validSegments.push(seg);
    }
  }

  return {
    cleanedPoints,
    segments: validSegments,
    hopSec,
  };
}

/**
 * 估計整首錄音相對於樂譜時間軸之全域硬體延遲（秒）
 * - 回傳值 > 0 代表錄音時間戳晚於樂譜理論時間（校正時須將錄音時間減去 estimatedLatencySec）
 * - 於 [-0.10s, +0.35s] 內以 20ms 粗搜 ＋ 5ms 細搜尋優
 * - 若整首幾乎無有效人聲，回傳 0 避免誤偏移
 */
export function estimateGlobalLatency(
  expectedNotes: readonly ExpectedNote[],
  pitchPoints: readonly PitchPoint[],
  options?: LatencyAlignmentOptions
): number {
  const autoCalibrate =
    options?.autoCalibrateLatency ??
    DEFAULT_ASSESSMENT_PARAMS.autoCalibrateLatency;
  if (!autoCalibrate) {
    const manual = options?.manualLatencySec ?? DEFAULT_ASSESSMENT_PARAMS.manualLatencySec;
    return Number.isFinite(manual) ? manual : 0;
  }

  if (expectedNotes.length === 0 || pitchPoints.length === 0) {
    return 0;
  }

  const octaveTolerance =
    options?.octaveTolerance ?? DEFAULT_ASSESSMENT_PARAMS.octaveTolerance;
  const minVoicedSegmentSec =
    options?.minVoicedSegmentSec ?? DEFAULT_ASSESSMENT_PARAMS.minVoicedSegmentSec;
  const minLatencySec = options?.minLatencySec ?? DEFAULT_MIN_LATENCY_SEC;
  const maxLatencySec = options?.maxLatencySec ?? DEFAULT_MAX_LATENCY_SEC;
  const minGlobalVoicedRatio =
    options?.minGlobalVoicedRatio ?? DEFAULT_MIN_GLOBAL_VOICED_RATIO;

  const sortedNotes = ensureSortedNotes(expectedNotes);
  const { cleanedPoints, segments, hopSec } = filterShortVoicedGlitches(
    pitchPoints,
    minVoicedSegmentSec
  );

  // 抽出所有有效有聲點以加速雙指標搜尋
  const voicedPoints: { timeSec: number; midi: number }[] = [];
  for (let i = 0; i < cleanedPoints.length; i += 1) {
    const p = cleanedPoints[i];
    if (p.midi !== null && Number.isFinite(p.midi)) {
      voicedPoints.push({ timeSec: p.timeSec, midi: p.midi });
    }
  }

  if (voicedPoints.length < MIN_VOICED_FRAMES_FOR_CALIBRATION) {
    return 0;
  }

  let totalExpectedSec = 0;
  const noteExpectedFrames: number[] = new Array(sortedNotes.length);
  // 記錄具有獨立起音邊界的錨點音符（第一顆音或前面有休止／換氣間隙）
  const onsetAnchorNoteTimes: number[] = [];

  for (let i = 0; i < sortedNotes.length; i += 1) {
    const note = sortedNotes[i];
    const dur = Math.max(0, note.endSec - note.startSec);
    totalExpectedSec += dur;
    noteExpectedFrames[i] = Math.max(1, dur / hopSec);

    if (i === 0 || note.startSec - sortedNotes[i - 1].endSec >= 0.04) {
      onsetAnchorNoteTimes.push(note.startSec);
    }
  }

  if (totalExpectedSec <= 0) {
    return 0;
  }

  const expectedTotalFrames = Math.max(1, totalExpectedSec / hopSec);
  const globalVoicedRatio = voicedPoints.length / expectedTotalFrames;
  if (globalVoicedRatio < minGlobalVoicedRatio) {
    return 0;
  }

  const segmentStarts = segments.map((s) => s.startTime);
  const noteHitCounts = new Int32Array(sortedNotes.length);

  /**
   * 評估候選延遲 deltaSec 的對齊目標分數：
   * 1. 音符內音高吻合度（高斯平滑核 ＋ 超過 100¢ 換音錯位懲罰）
   * 2. 各音符有聲覆蓋率與休止區溢出懲罰
   * 3. 獨立起音邊界對齊微調與極微小零偏正則
   */
  const evaluateOffset = (deltaSec: number): number => {
    noteHitCounts.fill(0);

    let pitchMatchSum = 0;
    let outOfNotePenalty = 0;
    let noteIdx = 0;
    const noteCount = sortedNotes.length;

    for (let i = 0; i < voicedPoints.length; i += 1) {
      const p = voicedPoints[i];
      const alignedT = p.timeSec - deltaSec;

      while (noteIdx < noteCount && sortedNotes[noteIdx].endSec < alignedT) {
        noteIdx += 1;
      }

      if (noteIdx < noteCount && alignedT >= sortedNotes[noteIdx].startSec) {
        const note = sortedNotes[noteIdx];
        noteHitCounts[noteIdx] += 1;

        const absCents = Math.abs(
          computeSignedPitchErrorCents(p.midi, note.midi, octaveTolerance)
        );
        if (absCents <= 100) {
          const ratio = absCents / 70;
          pitchMatchSum += Math.exp(-(ratio * ratio));
        } else {
          // 落於相鄰不同音高時施以懲罰，使換音邊界呈現銳利峰值
          pitchMatchSum -= 0.15;
        }
      } else {
        // 落於休止區或曲目外施以懲罰，協助單音重複與起音前緣對齊
        outOfNotePenalty += 0.35;
      }
    }

    let coverageSum = 0;
    for (let i = 0; i < noteCount; i += 1) {
      coverageSum += Math.min(1, noteHitCounts[i] / noteExpectedFrames[i]);
    }

    // 獨立起音邊界獎勵（例如第一顆音與休止後首音）
    let onsetBonusSum = 0;
    if (onsetAnchorNoteTimes.length > 0 && segmentStarts.length > 0) {
      for (let i = 0; i < onsetAnchorNoteTimes.length; i += 1) {
        const anchorSec = onsetAnchorNoteTimes[i];
        let minAbsDiff = Infinity;
        for (let j = 0; j < segmentStarts.length; j += 1) {
          const diff = Math.abs(segmentStarts[j] - deltaSec - anchorSec);
          if (diff < minAbsDiff) {
            minAbsDiff = diff;
          }
        }
        if (minAbsDiff <= 0.2) {
          const r = minAbsDiff / 0.06;
          onsetBonusSum += Math.exp(-(r * r));
        }
      }
    }

    const normPitch = (pitchMatchSum - outOfNotePenalty) / voicedPoints.length;
    const normCoverage = coverageSum / noteCount;
    const normOnset =
      onsetAnchorNoteTimes.length > 0
        ? onsetBonusSum / onsetAnchorNoteTimes.length
        : 0;

    return normPitch * 0.6 + normCoverage * 0.3 + normOnset * 0.1 - 1e-4 * Math.abs(deltaSec);
  };

  const minMs = Math.round(minLatencySec * 1000);
  const maxMs = Math.round(maxLatencySec * 1000);

  // 第一階段：粗搜（步進 20ms）
  let bestCoarseMs = 0;
  let bestCoarseScore = -Infinity;
  for (let ms = minMs; ms <= maxMs; ms += COARSE_STEP_MS) {
    const score = evaluateOffset(ms / 1000);
    if (score > bestCoarseScore) {
      bestCoarseScore = score;
      bestCoarseMs = ms;
    }
  }
  // 確保上界本身也被納入評估
  if ((maxMs - minMs) % COARSE_STEP_MS !== 0) {
    const edgeScore = evaluateOffset(maxMs / 1000);
    if (edgeScore > bestCoarseScore) {
      bestCoarseScore = edgeScore;
      bestCoarseMs = maxMs;
    }
  }

  // 第二階段：細搜（以粗搜最佳值為中心 ±25ms，步進 5ms）
  const fineStartMs = Math.max(minMs, bestCoarseMs - FINE_RADIUS_MS);
  const fineEndMs = Math.min(maxMs, bestCoarseMs + FINE_RADIUS_MS);

  let bestFineMs = bestCoarseMs;
  let bestFineScore = bestCoarseScore;
  for (let ms = fineStartMs; ms <= fineEndMs; ms += FINE_STEP_MS) {
    const score = evaluateOffset(ms / 1000);
    if (score > bestFineScore) {
      bestFineScore = score;
      bestFineMs = ms;
    }
  }

  return bestFineMs / 1000;
}
