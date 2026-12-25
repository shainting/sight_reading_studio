/**
 * 五維度視唱核心評分引擎（Pure Function）
 * 獨立於 DOM、React 與 Web Audio，支援即時切換嚴格度（Lenient / Moderate / Strict）
 * 與八度等效開關，在 5ms 內完成整首樂譜之重算。
 */

import {
  resolveAssessmentConfig,
  type AssessmentCounts,
  type AssessmentOptions,
  type AssessmentResult,
  type AssessmentVerdict,
  type NoteAssessment,
  type PitchPoint,
  type PitchStatus,
  type TimingStatus,
} from './assessmentTypes';
import {
  computeSignedPitchErrorCents,
  estimateGlobalLatency,
  filterShortVoicedGlitches,
  type VoicedSegment,
} from './latencyAlignment';
import type { ExpectedNote } from './scoreTimeline';

/** 各判定維度對應之總分權重 */
const VERDICT_SCORE_WEIGHTS: Readonly<Record<AssessmentVerdict, number>> = {
  correct: 1.0,
  early_or_late: 0.7,
  intonation_error: 0.6,
  wrong: 0,
  missing: 0,
};

/** 計算數值陣列之中位數（不修改原陣列） */
function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 使用二分搜尋找出第一個 timeSec >= targetSec 的索引 */
function lowerBoundTime(points: readonly PitchPoint[], targetSec: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timeSec < targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * 估計單顆目標音符之起音時間點（秒）：
 * - 在搜尋視窗 [searchStart, note.endSec] 內（不跨過前一顆音符中點）尋找第一個穩定有聲段起點。
 * - 若有聲段係自前一顆音符連唱（legato）而無中斷，則在搜尋視窗內偵測音高由前音切換至本音之轉折點，
 *   避免將連唱誤判為大幅搶拍。
 */
function detectNoteOnsetSec(
  note: ExpectedNote,
  prevNote: ExpectedNote | null,
  alignedPoints: readonly PitchPoint[],
  alignedSegments: readonly VoicedSegment[],
  onsetToleranceSec: number,
  octaveTolerance: boolean
): number | null {
  const maxEarlyLookback = Math.max(onsetToleranceSec * 2.5, 0.3);
  const rawLookback = note.startSec - maxEarlyLookback;
  const searchStart = prevNote
    ? Math.max((prevNote.startSec + prevNote.endSec) / 2, rawLookback)
    : rawLookback;

  // 尋找第一個與目標音符時間窗 [note.startSec, note.endSec] 重疊之穩定有聲段
  let primarySegment: VoicedSegment | null = null;
  for (let i = 0; i < alignedSegments.length; i += 1) {
    const seg = alignedSegments[i];
    if (seg.endTime < note.startSec - 1e-6) continue;
    if (seg.startTime > note.endSec + 1e-6) break;
    primarySegment = seg;
    break;
  }

  if (!primarySegment) {
    return null;
  }

  // 情況 1：此音符擁有獨立起音（起點落於搜尋視窗內，代表前方有明確斷音／休止／首音起唱）
  if (primarySegment.startTime >= searchStart - 1e-6) {
    return primarySegment.startTime;
  }

  // 情況 2：連唱（Legato）——有聲段從前一顆音符一路延續至此音符
  if (prevNote && prevNote.midi !== note.midi) {
    const startIdx = lowerBoundTime(alignedPoints, searchStart - 1e-6);
    const windowVoiced: PitchPoint[] = [];
    for (let i = startIdx; i < alignedPoints.length; i += 1) {
      const pt = alignedPoints[i];
      if (pt.timeSec > note.endSec + 1e-6) break;
      if (pt.midi !== null && Number.isFinite(pt.midi)) {
        windowVoiced.push(pt);
      }
    }

    const isCloserToCurrent = (midi: number): boolean => {
      const errCurr = Math.abs(
        computeSignedPitchErrorCents(midi, note.midi, octaveTolerance)
      );
      const errPrev = Math.abs(
        computeSignedPitchErrorCents(midi, prevNote.midi, octaveTolerance)
      );
      return errCurr < errPrev;
    };

    for (let i = 0; i < windowVoiced.length; i += 1) {
      const midi = windowVoiced[i].midi!;
      if (!isCloserToCurrent(midi)) continue;

      // 要求緊鄰下一幀（若有）同樣偏向本音，避免滑音瞬間單幀誤觸發
      if (i + 1 < windowVoiced.length && !isCloserToCurrent(windowVoiced[i + 1].midi!)) {
        continue;
      }
      return windowVoiced[i].timeSec;
    }
  }

  // 同音連唱或無法區分轉折時，視為準時銜接
  return note.startSec;
}

/**
 * 評估整首視唱表現並輸出完整五維度評分報告（Pure Function）
 */
export function assessPerformance(
  expectedNotes: readonly ExpectedNote[],
  pitchPoints: readonly PitchPoint[],
  options?: AssessmentOptions
): AssessmentResult {
  const config = resolveAssessmentConfig(options);

  if (expectedNotes.length === 0) {
    const emptyCounts: AssessmentCounts = {
      correct: 0,
      wrong: 0,
      missing: 0,
      earlyOrLate: 0,
      intonationError: 0,
    };
    return {
      estimatedLatencySec: 0,
      noteResults: [],
      counts: emptyCounts,
      ...emptyCounts,
      scorePercent: 0,
      strictness: config.strictness,
      onsetToleranceSec: config.onsetToleranceSec,
    };
  }

  // 1. 抗毛刺前處理：濾除持續時間 < 60ms 的孤立有聲段（如節拍器漏音脈衝）
  const { cleanedPoints, segments, hopSec } = filterShortVoicedGlitches(
    pitchPoints,
    config.minVoicedSegmentSec
  );

  // 2. 全域硬體延遲校正
  const estimatedLatencySec = estimateGlobalLatency(expectedNotes, cleanedPoints, {
    autoCalibrateLatency: config.autoCalibrateLatency,
    manualLatencySec: config.manualLatencySec,
    octaveTolerance: config.octaveTolerance,
    minVoicedSegmentSec: config.minVoicedSegmentSec,
    minLatencySec: options?.minLatencySec,
    maxLatencySec: options?.maxLatencySec,
    minGlobalVoicedRatio: options?.minGlobalVoicedRatio,
  });

  // 3. 建立時間校正後之點列與有聲段（alignedTime = rawTime - estimatedLatencySec）
  const alignedPoints: PitchPoint[] = cleanedPoints.map((pt) => ({
    ...pt,
    timeSec: pt.timeSec - estimatedLatencySec,
  }));
  const alignedSegments: VoicedSegment[] = segments.map((seg) => ({
    ...seg,
    startTime: seg.startTime - estimatedLatencySec,
    endTime: seg.endTime - estimatedLatencySec,
  }));

  // 依時間順序建立索引對應，確保搜尋前一顆音符正確，但輸出順序嚴格維持與 expectedNotes 一致
  const indexedNotes = expectedNotes
    .map((note, originalIndex) => ({ note, originalIndex }))
    .sort((a, b) => a.note.startSec - b.note.startSec);

  const noteResults: NoteAssessment[] = new Array(expectedNotes.length);
  const counts: AssessmentCounts = {
    correct: 0,
    wrong: 0,
    missing: 0,
    earlyOrLate: 0,
    intonationError: 0,
  };

  let weightedScoreSum = 0;

  for (let idx = 0; idx < indexedNotes.length; idx += 1) {
    const { note, originalIndex } = indexedNotes[idx];
    const prevNote = idx > 0 ? indexedNotes[idx - 1].note : null;

    const noteDurationSec = Math.max(1e-6, note.endSec - note.startSec);
    const expectedFramesInNote = Math.max(1, noteDurationSec / hopSec);

    // 擷取落於目標音符時間窗 [startSec, endSec] 內的所有有效有聲幀
    const startSearchIdx = lowerBoundTime(alignedPoints, note.startSec - 1e-6);
    const inNoteVoiced: PitchPoint[] = [];
    for (let i = startSearchIdx; i < alignedPoints.length; i += 1) {
      const pt = alignedPoints[i];
      if (pt.timeSec > note.endSec + 1e-6) break;
      if (pt.midi !== null && Number.isFinite(pt.midi)) {
        inNoteVoiced.push(pt);
      }
    }

    const voicedRatio = Math.min(1, inNoteVoiced.length / expectedFramesInNote);

    // 優先序 1：漏唱判定（有效有聲比例 < 25%）
    if (inNoteVoiced.length === 0 || voicedRatio < config.minVoicedRatio) {
      counts.missing += 1;
      noteResults[originalIndex] = {
        noteId: note.noteId,
        expectedMidi: note.midi,
        actualMedianMidi: null,
        pitchErrorCents: null,
        onsetDeltaSec: null,
        voicedRatio,
        verdict: 'missing',
        timingStatus: 'missing',
        pitchStatus: 'missing',
      };
      continue;
    }

    // 4. 穩定段取樣：取該音符實際有聲區間，捨棄前 15% 與後 10% 後計算音高中位數
    const voicedStart = inNoteVoiced[0].timeSec;
    const voicedEnd = inNoteVoiced[inNoteVoiced.length - 1].timeSec;
    const voicedSpan = Math.max(0, voicedEnd - voicedStart);
    const trimStartSec = voicedStart + voicedSpan * config.steadyStateTrimStart;
    const trimEndSec = voicedEnd - voicedSpan * config.steadyStateTrimEnd;

    const steadyMidis: number[] = [];
    for (let i = 0; i < inNoteVoiced.length; i += 1) {
      const pt = inNoteVoiced[i];
      if (pt.timeSec >= trimStartSec - 1e-6 && pt.timeSec <= trimEndSec + 1e-6) {
        steadyMidis.push(pt.midi!);
      }
    }
    const midiPool =
      steadyMidis.length > 0
        ? steadyMidis
        : inNoteVoiced.map((pt) => pt.midi!);

    const actualMedianMidi = computeMedian(midiPool);

    // 5. 八度等效音分誤差計算（保留正負號供判斷 Sharp / Flat）
    const pitchErrorCents = computeSignedPitchErrorCents(
      actualMedianMidi,
      note.midi,
      config.octaveTolerance
    );
    const absCents = Math.abs(pitchErrorCents);

    let pitchStatus: PitchStatus;
    if (absCents > config.intonationCents) {
      pitchStatus = 'wrong';
    } else if (absCents > config.correctCents) {
      pitchStatus = pitchErrorCents > 0 ? 'sharp' : 'flat';
    } else {
      pitchStatus = 'accurate';
    }

    // 6. 起音時間差計算（負值＝搶拍 Early、正值＝拖拍 Late）
    const onsetSec = detectNoteOnsetSec(
      note,
      prevNote,
      alignedPoints,
      alignedSegments,
      config.onsetToleranceSec,
      config.octaveTolerance
    );
    const onsetDeltaSec = onsetSec !== null ? onsetSec - note.startSec : 0;

    let timingStatus: TimingStatus;
    if (onsetDeltaSec < -config.onsetToleranceSec) {
      timingStatus = 'early';
    } else if (onsetDeltaSec > config.onsetToleranceSec) {
      timingStatus = 'late';
    } else {
      timingStatus = 'on_time';
    }

    // 7. 五維度最終判定優先序：missing → wrong → intonation_error → early_or_late → correct
    let verdict: AssessmentVerdict;
    if (pitchStatus === 'wrong') {
      verdict = 'wrong';
      counts.wrong += 1;
    } else if (pitchStatus === 'sharp' || pitchStatus === 'flat') {
      verdict = 'intonation_error';
      counts.intonationError += 1;
    } else if (timingStatus === 'early' || timingStatus === 'late') {
      verdict = 'early_or_late';
      counts.earlyOrLate += 1;
    } else {
      verdict = 'correct';
      counts.correct += 1;
    }

    weightedScoreSum += VERDICT_SCORE_WEIGHTS[verdict];

    noteResults[originalIndex] = {
      noteId: note.noteId,
      expectedMidi: note.midi,
      actualMedianMidi,
      pitchErrorCents,
      onsetDeltaSec,
      voicedRatio,
      verdict,
      timingStatus,
      pitchStatus,
    };
  }

  const rawPercent = (weightedScoreSum / expectedNotes.length) * 100;
  const scorePercent = Math.round(rawPercent * 10) / 10;

  return {
    estimatedLatencySec,
    noteResults,
    counts,
    ...counts,
    scorePercent,
    strictness: config.strictness,
    onsetToleranceSec: config.onsetToleranceSec,
  };
}
