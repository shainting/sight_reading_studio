/**
 * 單行五線譜與 Piano Roll 逐小節對齊座標映射與單音診斷格式化工具（純函式）
 * 獨立於 DOM / React / Web Audio，便於單元測試並供 ScoreRenderer、PitchPianoRoll 與統一游標共用。
 */

import type { AssessmentVerdict, NoteAssessment } from './assessmentTypes';
import { midiToNoteName } from './pitchDetection';

/** ScoreRenderer 單行模式輸出的單一小節實際 X 座標幾何邊界（CSS px） */
export interface MeasureBound {
  measureIndex: number;
  /** 小節左小節線 X 座標（相對 SVG 左緣） */
  x: number;
  /** 左小節線到右小節線之總寬度 */
  width: number;
  /** 音符有效起始 X（扣除第 0 小節譜號／調號／拍號後之 stave.getNoteStartX） */
  noteStartX: number;
  /** 音符有效結束 X（右小節線內側；末小節避開終止雙線） */
  noteEndX: number;
}

/** 單一小節之「時間區間 ↔ 像素區間」分段線性映射段 */
export interface AlignedMeasureSegment {
  measureIndex: number;
  startSec: number;
  endSec: number;
  /** 小節左小節線 X 座標（供繪製對齊小節線用） */
  barlineX: number;
  /** 該小節 t = startSec 對應的 X 座標（第 0 小節為 noteStartX，其餘小節為 barlineX） */
  startX: number;
  /** 該小節 t = endSec 對應的 X 座標（末小節為 noteEndX，其餘小節為下一小節之 barlineX） */
  endX: number;
}

/**
 * 依據 ScoreRenderer 輸出的 measureBounds 與樂譜小節時間起點，
 * 建立嚴格單調遞增且首尾連續的分段線性映射表：
 * - 第 0 小節：[noteStartX, x + width]（避開行首譜號／調號／拍號，同時尾端精準貼齊第 1 條小節線）
 * - 中間小節：[x, x + width]（左右皆嚴格對齊小節線，消除非等寬小節累積錯位）
 * - 末小節：[x, noteEndX]（止於雙終止線內側；若僅 1 小節則為 [noteStartX, noteEndX]）
 */
export function buildAlignedMeasureSegments(
  measureBounds: readonly MeasureBound[],
  measureStartSecs: readonly number[],
  measureDurationSec: number,
  totalDurationSec: number
): AlignedMeasureSegment[] {
  if (measureBounds.length === 0) return [];

  const sorted = [...measureBounds].sort(
    (a, b) => a.measureIndex - b.measureIndex
  );
  const count = sorted.length;
  const fallbackMeasureDur =
    measureDurationSec > 0
      ? measureDurationSec
      : totalDurationSec / Math.max(1, count);

  const segments: AlignedMeasureSegment[] = [];

  for (let i = 0; i < count; i += 1) {
    const b = sorted[i];
    const nextB = i + 1 < count ? sorted[i + 1] : null;
    const startSec =
      typeof measureStartSecs[b.measureIndex] === 'number'
        ? measureStartSecs[b.measureIndex]
        : b.measureIndex * fallbackMeasureDur;
    const endSec =
      i + 1 < count && typeof measureStartSecs[sorted[i + 1].measureIndex] === 'number'
        ? measureStartSecs[sorted[i + 1].measureIndex]
        : Math.max(startSec + fallbackMeasureDur, i === count - 1 ? totalDurationSec : startSec + fallbackMeasureDur);

    const isFirst = i === 0;
    const isLast = i === count - 1;

    const rawStartX = isFirst ? Math.max(b.x, b.noteStartX) : b.x;
    const rawEndX = isLast
      ? Math.max(rawStartX + 1, Math.min(b.x + b.width, b.noteEndX))
      : nextB
        ? Math.max(rawStartX + 1, nextB.x)
        : Math.max(rawStartX + 1, b.x + b.width);

    segments.push({
      measureIndex: b.measureIndex,
      startSec,
      endSec: Math.max(startSec + 1e-6, endSec),
      barlineX: b.x,
      startX: rawStartX,
      endX: rawEndX,
    });
  }

  return segments;
}

/**
 * 將相對於第 1 小節第 1 拍的時間（秒）映射為單行五線譜／Piano Roll 的精準 X 座標（CSS px）。
 * 支援越界外推（t < 0 搶拍向左外推，t > totalDurationSec 尾音向右外推）。
 */
export function alignedTimeToX(
  timeSec: number,
  segments: readonly AlignedMeasureSegment[]
): number {
  if (segments.length === 0) return 0;

  const first = segments[0];
  if (timeSec <= first.startSec) {
    const slope = (first.endX - first.startX) / Math.max(1e-6, first.endSec - first.startSec);
    return first.startX + (timeSec - first.startSec) * slope;
  }

  const last = segments[segments.length - 1];
  if (timeSec >= last.endSec) {
    const slope = (last.endX - last.startX) / Math.max(1e-6, last.endSec - last.startSec);
    return last.endX + (timeSec - last.endSec) * slope;
  }

  // 二分搜尋對應小節段
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (timeSec < seg.startSec) {
      hi = mid - 1;
    } else if (timeSec > seg.endSec) {
      lo = mid + 1;
    } else {
      const ratio = (timeSec - seg.startSec) / Math.max(1e-6, seg.endSec - seg.startSec);
      return seg.startX + ratio * (seg.endX - seg.startX);
    }
  }

  const fallback = segments[Math.max(0, Math.min(segments.length - 1, lo))];
  const ratio =
    (timeSec - fallback.startSec) /
    Math.max(1e-6, fallback.endSec - fallback.startSec);
  return fallback.startX + ratio * (fallback.endX - fallback.startX);
}

/**
 * 將畫布 X 座標（CSS px）反推回精準樂譜時間（秒），與 alignedTimeToX 嚴格互為反函式。
 */
export function alignedXToTime(
  xPx: number,
  segments: readonly AlignedMeasureSegment[]
): number {
  if (segments.length === 0) return 0;

  const first = segments[0];
  if (xPx <= first.startX) {
    const invSlope =
      (first.endSec - first.startSec) / Math.max(1e-6, first.endX - first.startX);
    return first.startSec + (xPx - first.startX) * invSlope;
  }

  const last = segments[segments.length - 1];
  if (xPx >= last.endX) {
    const invSlope =
      (last.endSec - last.startSec) / Math.max(1e-6, last.endX - last.startX);
    return last.endSec + (xPx - last.endX) * invSlope;
  }

  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (xPx < seg.startX) {
      hi = mid - 1;
    } else if (xPx > seg.endX) {
      lo = mid + 1;
    } else {
      const ratio = (xPx - seg.startX) / Math.max(1e-6, seg.endX - seg.startX);
      return seg.startSec + ratio * (seg.endSec - seg.startSec);
    }
  }

  const fallback = segments[Math.max(0, Math.min(segments.length - 1, lo))];
  const ratio =
    (xPx - fallback.startX) / Math.max(1e-6, fallback.endX - fallback.startX);
  return fallback.startSec + ratio * (fallback.endSec - fallback.startSec);
}

/** 五維度評分之繁體中文標籤 */
export const VERDICT_ZH_LABELS: Readonly<Record<AssessmentVerdict, string>> = {
  correct: '正確',
  wrong: '唱錯音',
  missing: '漏唱',
  early_or_late: '拍子偏差',
  intonation_error: '音準偏差',
};

/** 單音診斷 Tooltip 格式化結構 */
export interface NoteDiagnosticSummary {
  headline: string;
  pitchDetail: string;
  timingDetail: string;
  verdictLabel: string;
  verdict: AssessmentVerdict;
}

/**
 * 將單顆音符的 NoteAssessment 格式化為易讀之繁體中文診斷說明（供 VexFlow Tooltip 與 Piano Roll 共用）
 * 範例：
 * - 「目標 G4｜實際 +54¢（偏高）｜節奏準時」
 * - 「目標 E4｜音準正確（-8¢）｜拖拍 +210ms」
 * - 「目標 D4｜漏唱（未偵測到足夠聲音）」
 */
export function formatNoteAssessmentTooltip(
  assessment: NoteAssessment,
  targetPitchLabel?: string
): NoteDiagnosticSummary {
  const targetLabel =
    targetPitchLabel && targetPitchLabel.trim().length > 0
      ? targetPitchLabel
      : midiToNoteName(assessment.expectedMidi);

  const verdictLabel = VERDICT_ZH_LABELS[assessment.verdict];

  if (assessment.verdict === 'missing') {
    const pitchDetail = '未偵測到足夠穩定人聲';
    const timingDetail = `有聲覆蓋 ${Math.round(assessment.voicedRatio * 100)}%`;
    return {
      headline: `目標 ${targetLabel}｜漏唱（${pitchDetail}）`,
      pitchDetail,
      timingDetail,
      verdictLabel,
      verdict: assessment.verdict,
    };
  }

  const centsRounded =
    assessment.pitchErrorCents !== null
      ? Math.round(assessment.pitchErrorCents)
      : null;
  const centsText =
    centsRounded !== null
      ? `${centsRounded >= 0 ? '+' : ''}${centsRounded}¢`
      : '—';

  let pitchDetail: string;
  if (assessment.pitchStatus === 'accurate') {
    pitchDetail = `音準正確（${centsText}）`;
  } else if (assessment.pitchStatus === 'sharp') {
    pitchDetail = `實際 ${centsText}（偏高）`;
  } else if (assessment.pitchStatus === 'flat') {
    pitchDetail = `實際 ${centsText}（偏低）`;
  } else {
    const actualName =
      assessment.actualMedianMidi !== null
        ? midiToNoteName(Math.round(assessment.actualMedianMidi))
        : null;
    pitchDetail = actualName
      ? `唱錯（實唱 ${actualName}，${centsText}）`
      : `唱錯（${centsText}）`;
  }

  const onsetMs =
    assessment.onsetDeltaSec !== null
      ? Math.round(assessment.onsetDeltaSec * 1000)
      : null;
  let timingDetail: string;
  if (assessment.timingStatus === 'early' && onsetMs !== null) {
    timingDetail = `搶拍 ${onsetMs}ms`;
  } else if (assessment.timingStatus === 'late' && onsetMs !== null) {
    timingDetail = `拖拍 +${onsetMs}ms`;
  } else if (assessment.timingStatus === 'on_time') {
    timingDetail = '節奏準時';
  } else {
    timingDetail = '無起音';
  }

  return {
    headline: `目標 ${targetLabel}｜${pitchDetail}｜${timingDetail}`,
    pitchDetail,
    timingDetail,
    verdictLabel,
    verdict: assessment.verdict,
  };
}
