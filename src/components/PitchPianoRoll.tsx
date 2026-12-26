'use client';

/**
 * 視唱音高 Piano Roll 視覺化檢視元件
 * 支援兩種排版模式：
 * 1. 嵌入式逐小節對齊模式（embedded + alignedMeasureBounds）：
 *    由 AssessmentPianoRollView 包裹，與上方單行五線譜共用單一水平捲軸與完全相同的總寬度，
 *    透過 pianoRollAlignment.ts 逐小節分段線性映射，使每個小節線、目標音符方塊與唱出曲線 100% 對齊上方五線譜。
 * 2. 獨立檢視模式（未傳 alignedMeasureBounds）：
 *    自帶 Y 軸音名刻度與線性時間軸，向下相容既有獨立檢視用途。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertCircle, X } from 'lucide-react';
import type {
  AssessmentResult,
  AssessmentVerdict,
  NoteAssessment,
} from '@/engine/assessmentTypes';
import {
  alignedTimeToX,
  alignedXToTime,
  buildAlignedMeasureSegments,
  VERDICT_ZH_LABELS,
  type MeasureBound,
} from '@/engine/pianoRollAlignment';
import { computeSafeCanvasBackingSize } from '@/engine/mobileLayout';
import { midiToNoteName, type PitchFrame } from '@/engine/pitchDetection';
import type { ExpectedNote } from '@/engine/scoreTimeline';

export type PitchRollStatus = 'recording' | 'analyzing' | 'ready' | 'error';

export interface PianoRollHoverInfo {
  xPx: number;
  timeSec: number;
  expectedNote: ExpectedNote | null;
  sungMidi: number | null;
  clarity: number;
  rms: number;
  noteAssessment: NoteAssessment | null;
}

export interface PitchPianoRollProps {
  expectedNotes: readonly ExpectedNote[];
  pitchFrames: readonly PitchFrame[];
  totalDurationSec: number;
  recordedDurationSec?: number;
  measureStartSecs?: readonly number[];
  measureDurationSec?: number;
  status: PitchRollStatus;
  errorMessage?: string | null;
  sampleRate?: number | null;
  /** 可選之視唱評分結果；傳入後自動依 verdict 上色目標方塊並套用 -estimatedLatencySec 位移 */
  assessmentResult?: AssessmentResult | null;
  /** 單行五線譜輸出之小節 X 邊界；提供時自動啟用逐小節對齊映射 */
  alignedMeasureBounds?: readonly MeasureBound[] | null;
  /** 搭配 alignedMeasureBounds 使用之單行總寬度（CSS px，與上方五線譜 SVG 1:1 相等） */
  alignedTotalWidth?: number | null;
  /** 嵌入式模式（隱藏外層卡片框、內部 Y 軸與內部底部讀數列，由 AssessmentPianoRollView 統一佈局） */
  embedded?: boolean;
  /** 嵌入式模式下將 Hover 診斷回報給父層固定顯示 */
  onHoverChange?: (info: PianoRollHoverInfo | null) => void;
  onClose?: () => void;
}

const VERDICT_BOX_STYLES: Readonly<
  Record<
    AssessmentVerdict,
    { fill: string; stroke: string; text: string; dashed?: boolean }
  >
> = {
  correct: {
    fill: 'rgba(16, 185, 129, 0.24)',
    stroke: 'rgba(5, 150, 105, 0.92)',
    text: '#065f46',
  },
  intonation_error: {
    fill: 'rgba(249, 115, 22, 0.26)',
    stroke: 'rgba(234, 88, 12, 0.92)',
    text: '#9a3412',
  },
  early_or_late: {
    fill: 'rgba(245, 158, 11, 0.26)',
    stroke: 'rgba(217, 119, 6, 0.92)',
    text: '#92400e',
  },
  wrong: {
    fill: 'rgba(244, 63, 94, 0.24)',
    stroke: 'rgba(225, 29, 72, 0.92)',
    text: '#9f1239',
  },
  missing: {
    fill: 'rgba(148, 163, 184, 0.14)',
    stroke: 'rgba(100, 116, 139, 0.85)',
    text: '#475569',
    dashed: true,
  },
};

export const BLACK_KEY_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

/** 繪圖上下邊距（CSS 像素，匯出供 AssessmentPianoRollView Sticky Y 軸像素級對齊） */
export const PIANO_ROLL_PADDING = {
  top: 24,
  right: 20,
  bottom: 30,
  left: 54,
} as const;

/** 計算 Piano Roll Y 軸上下限（依樂譜音域上下擴展 3 個半音） */
export function computePianoRollMidiBounds(
  expectedNotes: readonly ExpectedNote[]
): { minMidi: number; maxMidi: number } {
  if (expectedNotes.length === 0) {
    return { minMidi: 57, maxMidi: 75 };
  }
  let min = expectedNotes[0].midi;
  let max = expectedNotes[0].midi;
  for (let i = 1; i < expectedNotes.length; i += 1) {
    const m = expectedNotes[i].midi;
    if (m < min) min = m;
    if (m > max) max = m;
  }
  return {
    minMidi: min - 3,
    maxMidi: max + 3,
  };
}

/** 計算 Piano Roll Y 軸幾何尺寸（供 Canvas 與外部 Sticky Y 軸共用，保證半音列零誤差對齊） */
export function computePianoRollRowMetrics(
  expectedNotes: readonly ExpectedNote[]
): {
  minMidi: number;
  maxMidi: number;
  semitoneSpan: number;
  rowHeight: number;
  canvasHeight: number;
} {
  const { minMidi, maxMidi } = computePianoRollMidiBounds(expectedNotes);
  const semitoneSpan = Math.max(1, maxMidi - minMidi + 1);
  const rowHeight = Math.max(14, Math.min(20, Math.floor(340 / semitoneSpan)));
  const canvasHeight = Math.max(
    240,
    PIANO_ROLL_PADDING.top + PIANO_ROLL_PADDING.bottom + semitoneSpan * rowHeight
  );
  return { minMidi, maxMidi, semitoneSpan, rowHeight, canvasHeight };
}

/** 依總時長選擇清晰不重疊的 X 軸秒數刻度間距 */
function pickTimeTickStepSec(durationSec: number, plotWidthPx: number): number {
  const candidates = [0.25, 0.5, 1, 2, 5, 10, 15, 30];
  const minLabelSpacingPx = 56;
  for (const step of candidates) {
    const tickCount = durationSec / step;
    if (tickCount <= 0 || plotWidthPx / tickCount >= minLabelSpacingPx) {
      return step;
    }
  }
  return 30;
}

/** 在陣列中以二分搜尋找出距離目標時間最近的音高幀 */
function findNearestFrame(
  frames: readonly PitchFrame[],
  targetTimeSec: number,
  offsetSec: number
): PitchFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timeSec + offsetSec < targetTimeSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const candA = frames[lo];
  const candB = lo > 0 ? frames[lo - 1] : null;
  if (!candB) return candA;
  const distA = Math.abs(candA.timeSec + offsetSec - targetTimeSec);
  const distB = Math.abs(candB.timeSec + offsetSec - targetTimeSec);
  return distB < distA ? candB : candA;
}

export function PitchPianoRoll({
  expectedNotes,
  pitchFrames,
  totalDurationSec,
  recordedDurationSec,
  measureStartSecs = [],
  measureDurationSec = 0,
  status,
  errorMessage = null,
  sampleRate = null,
  assessmentResult = null,
  alignedMeasureBounds = null,
  alignedTotalWidth = null,
  embedded = false,
  onHoverChange,
  onClose,
}: PitchPianoRollProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [measuredWidth, setMeasuredWidth] = useState<number>(800);
  const [hoverInfo, setHoverInfo] = useState<PianoRollHoverInfo | null>(null);

  const isAlignedMode = Boolean(
    alignedMeasureBounds &&
      alignedMeasureBounds.length > 0 &&
      alignedTotalWidth &&
      alignedTotalWidth > 0
  );

  const canvasWidth = isAlignedMode
    ? Math.max(320, Math.round(alignedTotalWidth!))
    : measuredWidth;

  const noteAssessmentMap = useMemo(() => {
    const map = new Map<string, NoteAssessment>();
    if (!assessmentResult) return map;
    for (const nr of assessmentResult.noteResults) {
      map.set(nr.noteId, nr);
    }
    return map;
  }, [assessmentResult]);

  /** 繪製實際音高曲線時自動套用 -estimatedLatencySec 校正位移 */
  const effectiveOffsetSec = -(assessmentResult?.estimatedLatencySec ?? 0);

  const { minMidi, maxMidi, semitoneSpan, rowHeight, canvasHeight } = useMemo(
    () => computePianoRollRowMetrics(expectedNotes),
    [expectedNotes]
  );

  const displayDurationSec = useMemo(
    () => Math.max(totalDurationSec, recordedDurationSec ?? 0, 1),
    [totalDurationSec, recordedDurationSec]
  );

  const alignedSegments = useMemo(() => {
    if (!isAlignedMode || !alignedMeasureBounds) return [];
    return buildAlignedMeasureSegments(
      alignedMeasureBounds,
      measureStartSecs,
      measureDurationSec,
      totalDurationSec
    );
  }, [
    isAlignedMode,
    alignedMeasureBounds,
    measureStartSecs,
    measureDurationSec,
    totalDurationSec,
  ]);

  const validFrameCount = useMemo(() => {
    let count = 0;
    for (const f of pitchFrames) {
      if (f.midi !== null) count += 1;
    }
    return count;
  }, [pitchFrames]);

  // 獨立模式追蹤容器寬度
  useEffect(() => {
    if (isAlignedMode) return;
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.clientWidth));
      setMeasuredWidth((prev) => (prev !== next ? next : prev));
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isAlignedMode]);

  // 主 Canvas 繪製：背景格線、小節線、目標音符方塊、使用者音高黑線與 Hover 準線
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rawDpr =
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    // 鎖定 devicePixelRatio 上限為 2，並保護 16 小節長曲目不超過行動瀏覽器 Canvas 單邊與總面積上限（防高解析度手機全白）
    const { backingWidth, backingHeight, scaleX, scaleY } =
      computeSafeCanvasBackingSize(canvasWidth, canvasHeight, rawDpr);
    canvas.width = backingWidth;
    canvas.height = backingHeight;
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${canvasHeight}px`;

    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    const drawInternalYAxis = !embedded;
    const plotLeft = drawInternalYAxis ? PIANO_ROLL_PADDING.left : 0;
    const plotRightPad = drawInternalYAxis ? PIANO_ROLL_PADDING.right : 0;
    const plotTop = PIANO_ROLL_PADDING.top;
    const plotWidth = Math.max(100, canvasWidth - plotLeft - plotRightPad);
    const plotHeight = semitoneSpan * rowHeight;
    const plotRight = plotLeft + plotWidth;
    const plotBottom = plotTop + plotHeight;

    const timeToX = (sec: number): number => {
      if (alignedSegments.length > 0) {
        return alignedTimeToX(sec, alignedSegments);
      }
      return plotLeft + (sec / displayDurationSec) * plotWidth;
    };

    const midiToY = (midi: number) =>
      plotTop + (maxMidi - midi + 0.5) * rowHeight;

    // 1. 畫布底色
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    // 2. Y 軸半音條帶（黑鍵施以極淡灰底色）與水平網格線
    for (let m = minMidi; m <= maxMidi; m += 1) {
      const rowTop = plotTop + (maxMidi - m) * rowHeight;
      const pitchClass = ((m % 12) + 12) % 12;
      const isBlackKey = BLACK_KEY_PITCH_CLASSES.has(pitchClass);
      const isC = pitchClass === 0;

      if (isBlackKey) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(plotLeft, rowTop, plotWidth, rowHeight);
      }

      ctx.beginPath();
      ctx.moveTo(plotLeft, rowTop + rowHeight);
      ctx.lineTo(plotRight, rowTop + rowHeight);
      ctx.strokeStyle = isC ? '#cbd5e1' : '#f1f5f9';
      ctx.lineWidth = isC ? 1.25 : 1;
      ctx.stroke();

      if (drawInternalYAxis) {
        const label = midiToNoteName(m);
        const showLabel = semitoneSpan <= 28 || isC || !isBlackKey;
        if (showLabel) {
          ctx.fillStyle = isC
            ? '#0f172a'
            : isBlackKey
              ? '#94a3b8'
              : '#475569';
          ctx.font = isC
            ? '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, plotLeft - 8, rowTop + rowHeight / 2);
        }
      }
    }

    // 繪圖區頂部邊線（獨立模式補上左側軸線）
    ctx.beginPath();
    ctx.moveTo(plotLeft, plotTop);
    ctx.lineTo(plotRight, plotTop);
    if (drawInternalYAxis) {
      ctx.moveTo(plotLeft, plotTop);
      ctx.lineTo(plotLeft, plotBottom);
    }
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 3. X 軸小節線（對齊模式嚴格沿上方五線譜 barlineX 繪製，零錯位）
    ctx.save();
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';

    if (alignedSegments.length > 0) {
      // 第 0 小節譜號／調號／拍號區施以極淡灰底提示非發聲前導區
      const firstSeg = alignedSegments[0];
      if (firstSeg.startX > firstSeg.barlineX) {
        ctx.fillStyle = 'rgba(241, 245, 249, 0.55)';
        ctx.fillRect(
          firstSeg.barlineX,
          plotTop,
          firstSeg.startX - firstSeg.barlineX,
          plotHeight
        );
      }

      for (let i = 0; i < alignedSegments.length; i += 1) {
        const seg = alignedSegments[i];
        // 小節左小節線（精準對齊上方五線譜小節線）
        ctx.beginPath();
        ctx.setLineDash(i === 0 ? [] : [4, 4]);
        ctx.moveTo(seg.barlineX, plotTop);
        ctx.lineTo(seg.barlineX, plotBottom);
        ctx.strokeStyle = i === 0 ? '#cbd5e1' : '#94a3b8';
        ctx.lineWidth = 1;
        ctx.stroke();

        // 第 0 小節於第 1 拍真正起始點（noteStartX）畫柔和起跑參考線
        if (i === 0 && seg.startX > seg.barlineX + 2) {
          ctx.beginPath();
          ctx.setLineDash([2, 3]);
          ctx.moveTo(seg.startX, plotTop);
          ctx.lineTo(seg.startX, plotBottom);
          ctx.strokeStyle = '#818cf8';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }

        ctx.fillStyle = '#64748b';
        ctx.fillText(
          `M${seg.measureIndex + 1}`,
          (i === 0 ? seg.startX : seg.barlineX) + 4,
          plotTop - 6
        );
      }

      // 最末小節結尾雙線位置
      const lastSeg = alignedSegments[alignedSegments.length - 1];
      ctx.beginPath();
      ctx.setLineDash([]);
      ctx.moveTo(lastSeg.endX, plotTop);
      ctx.lineTo(lastSeg.endX, plotBottom);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      for (let i = 0; i < measureStartSecs.length; i += 1) {
        const mSec = measureStartSecs[i];
        if (mSec < 0 || mSec > displayDurationSec + 1e-6) continue;
        const x = timeToX(mSec);
        ctx.beginPath();
        ctx.setLineDash(i === 0 ? [] : [4, 4]);
        ctx.moveTo(x, plotTop);
        ctx.lineTo(x, plotBottom);
        ctx.strokeStyle = i === 0 ? '#94a3b8' : '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.fillText(`M${i + 1}`, x + 3, plotTop - 6);
      }

      if (totalDurationSec > 0 && totalDurationSec <= displayDurationSec + 1e-6) {
        const endX = timeToX(totalDurationSec);
        ctx.beginPath();
        ctx.setLineDash([]);
        ctx.moveTo(endX, plotTop);
        ctx.lineTo(endX, plotBottom);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    ctx.restore();

    // 若使用者提早手動停止，畫一條淡紅虛線標示錄音停止處
    if (
      typeof recordedDurationSec === 'number' &&
      recordedDurationSec > 0 &&
      recordedDurationSec < totalDurationSec - 0.05
    ) {
      const recEndX = timeToX(recordedDurationSec);
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.moveTo(recEndX, plotTop);
      ctx.lineTo(recEndX, plotBottom);
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // 4. X 軸底部時間刻度（秒）
    const tickDuration = alignedSegments.length > 0 ? totalDurationSec : displayDurationSec;
    const tickWidth =
      alignedSegments.length > 0
        ? alignedSegments[alignedSegments.length - 1].endX - alignedSegments[0].startX
        : plotWidth;
    const tickStep = pickTimeTickStepSec(tickDuration, Math.max(100, tickWidth));

    ctx.fillStyle = '#64748b';
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= tickDuration + 1e-6; t += tickStep) {
      const clampedT = Math.min(t, tickDuration);
      const x = timeToX(clampedT);
      if (x < plotLeft || x > plotRight) continue;
      ctx.beginPath();
      ctx.moveTo(x, plotBottom);
      ctx.lineTo(x, plotBottom + 5);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.stroke();

      const label = tickStep < 1 ? `${clampedT.toFixed(1)}s` : `${Math.round(clampedT)}s`;
      ctx.fillText(label, x, plotBottom + 8);
    }

    // 5. 底層：ExpectedNote[] 目標音符矩形方塊（依評分 verdict 上色）
    const boxHeight = Math.max(9, rowHeight * 0.74);
    for (const note of expectedNotes) {
      const x1 = timeToX(note.startSec);
      const x2 = timeToX(note.endSec);
      const w = Math.max(3, x2 - x1 - 1.5);
      const centerY = midiToY(note.midi);
      const y = centerY - boxHeight / 2;

      const assessment = noteAssessmentMap.get(note.noteId);
      const boxStyle = assessment
        ? VERDICT_BOX_STYLES[assessment.verdict]
        : {
            fill: 'rgba(79, 70, 229, 0.2)',
            stroke: 'rgba(67, 56, 202, 0.85)',
            text: '#312e81',
            dashed: false,
          };

      ctx.save();
      ctx.fillStyle = boxStyle.fill;
      ctx.strokeStyle = boxStyle.stroke;
      ctx.lineWidth = assessment ? 1.4 : 1.25;
      if (boxStyle.dashed) {
        ctx.setLineDash([4, 3]);
      }

      ctx.beginPath();
      const radius = Math.min(3.5, w / 2, boxHeight / 2);
      ctx.roundRect(x1 + 0.5, y, w, boxHeight, radius);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (w >= 24) {
        ctx.fillStyle = boxStyle.text;
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(note.pitchLabel, x1 + 4, centerY + 0.5);
      }
    }

    // 6. 上層：使用者唱出的連續音高曲線（黑線，自動套用 -estimatedLatencySec 校正位移）
    if (pitchFrames.length > 0) {
      const offsetSec = effectiveOffsetSec;
      const maxConnectGapSec = 0.085;
      const maxConnectJumpSemitones = 9;

      ctx.save();
      ctx.beginPath();
      ctx.rect(plotLeft, plotTop, plotWidth, plotHeight);
      ctx.clip();

      ctx.strokeStyle = '#0f172a';
      ctx.fillStyle = '#0f172a';
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      let prevValidTime: number | null = null;
      let prevValidMidi: number | null = null;
      let segmentPointCount = 0;
      let lastX = 0;
      let lastY = 0;

      const flushSegment = () => {
        if (segmentPointCount > 1) {
          ctx.stroke();
        } else if (segmentPointCount === 1) {
          ctx.beginPath();
          ctx.arc(lastX, lastY, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
        segmentPointCount = 0;
      };

      for (let i = 0; i < pitchFrames.length; i += 1) {
        const frame = pitchFrames[i];
        if (frame.midi === null) {
          flushSegment();
          prevValidTime = null;
          prevValidMidi = null;
          continue;
        }

        const shiftedSec = frame.timeSec + offsetSec;
        const x = timeToX(shiftedSec);
        if (x < plotLeft - 4 || x > plotRight + 4) {
          flushSegment();
          prevValidTime = null;
          prevValidMidi = null;
          continue;
        }

        const clampedMidi = Math.max(
          minMidi - 0.45,
          Math.min(maxMidi + 0.45, frame.midi)
        );
        const y = midiToY(clampedMidi);

        const shouldBreak =
          prevValidTime === null ||
          prevValidMidi === null ||
          shiftedSec - prevValidTime > maxConnectGapSec ||
          Math.abs(frame.midi - prevValidMidi) > maxConnectJumpSemitones;

        if (shouldBreak) {
          flushSegment();
          ctx.beginPath();
          ctx.moveTo(x, y);
          segmentPointCount = 1;
        } else {
          ctx.lineTo(x, y);
          segmentPointCount += 1;
        }

        prevValidTime = shiftedSec;
        prevValidMidi = frame.midi;
        lastX = x;
        lastY = y;
      }

      flushSegment();
      ctx.restore();
    }

    // 7. 滑鼠懸停垂直檢視準線
    if (hoverInfo && hoverInfo.xPx >= plotLeft && hoverInfo.xPx <= plotRight) {
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([2, 2]);
      ctx.moveTo(hoverInfo.xPx, plotTop);
      ctx.lineTo(hoverInfo.xPx, plotBottom);
      ctx.strokeStyle = 'rgba(225, 29, 72, 0.7)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }, [
    canvasWidth,
    canvasHeight,
    embedded,
    minMidi,
    maxMidi,
    semitoneSpan,
    rowHeight,
    displayDurationSec,
    totalDurationSec,
    recordedDurationSec,
    measureStartSecs,
    alignedSegments,
    expectedNotes,
    pitchFrames,
    effectiveOffsetSec,
    noteAssessmentMap,
    hoverInfo,
  ]);

  const inspectAtClientX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xPx = clientX - rect.left;
    const plotLeft = embedded ? 0 : PIANO_ROLL_PADDING.left;
    const plotRightPad = embedded ? 0 : PIANO_ROLL_PADDING.right;
    const plotWidth = Math.max(100, canvasWidth - plotLeft - plotRightPad);

    if (xPx < plotLeft || xPx > plotLeft + plotWidth) {
      setHoverInfo(null);
      onHoverChange?.(null);
      return;
    }

    const timeSec =
      alignedSegments.length > 0
        ? alignedXToTime(xPx, alignedSegments)
        : ((xPx - plotLeft) / plotWidth) * displayDurationSec;

    const expectedNote =
      expectedNotes.find((n) => timeSec >= n.startSec && timeSec <= n.endSec) ??
      null;
    const nearest = findNearestFrame(pitchFrames, timeSec, effectiveOffsetSec);
    const isNearEnough =
      nearest !== null &&
      Math.abs(nearest.timeSec + effectiveOffsetSec - timeSec) <= 0.06;

    const nextHover: PianoRollHoverInfo = {
      xPx,
      timeSec,
      expectedNote,
      sungMidi: isNearEnough ? nearest.midi : null,
      clarity: isNearEnough ? nearest.clarity : 0,
      rms: isNearEnough ? nearest.rms : 0,
      noteAssessment: expectedNote
        ? noteAssessmentMap.get(expectedNote.noteId) ?? null
        : null,
    };

    setHoverInfo(nextHover);
    onHoverChange?.(nextHover);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 僅實體滑鼠懸停時即時更新，避免行動裝置手指左右捲動時觸發高頻 Canvas 重繪
    if (e.pointerType !== 'mouse') return;
    inspectAtClientX(e.clientX);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    inspectAtClientX(e.clientX);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== 'mouse') return;
    setHoverInfo(null);
    onHoverChange?.(null);
  };

  // 嵌入式對齊模式：純淨輸出 1:1 寬度畫布，供 AssessmentPianoRollView 與單行五線譜上下精準拼接
  if (embedded) {
    return (
      <div
        ref={containerRef}
        data-testid="pitch-piano-roll-embedded"
        style={{ width: canvasWidth, height: canvasHeight }}
      >
        <canvas
          ref={canvasRef}
          data-testid="pitch-piano-roll-canvas"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleCanvasClick}
          className="block cursor-crosshair touch-pan-x select-none"
        />
      </div>
    );
  }

  const centsDiff =
    hoverInfo && hoverInfo.expectedNote && hoverInfo.sungMidi !== null
      ? Math.round((hoverInfo.sungMidi - hoverInfo.expectedNote.midi) * 100)
      : null;

  return (
    <section
      data-testid="pitch-piano-roll-panel"
      className="mx-auto mt-3 w-full max-w-6xl rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-800">
            <Activity className="h-4 w-4 text-indigo-600" />
            <span>視唱音高 Piano Roll</span>
          </span>
          {status === 'ready' && (
            <span
              data-testid="piano-roll-stats"
              className="flex flex-wrap items-center gap-2 text-xs text-slate-500"
            >
              <span>
                樂譜時長{' '}
                <strong className="font-mono text-slate-700">
                  {totalDurationSec.toFixed(2)}s
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                有效幀{' '}
                <strong className="font-mono text-slate-700">
                  {validFrameCount}
                </strong>{' '}
                / {pitchFrames.length}
              </span>
              {sampleRate && (
                <>
                  <span className="hidden text-slate-300 sm:inline">·</span>
                  <span className="hidden font-mono sm:inline">
                    {(sampleRate / 1000).toFixed(1)} kHz
                  </span>
                </>
              )}
            </span>
          )}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉 Piano Roll 檢視"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {status === 'error' && errorMessage && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div ref={containerRef} className="w-full px-3 pt-2 pb-2">
        <canvas
          ref={canvasRef}
          data-testid="pitch-piano-roll-canvas"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleCanvasClick}
          className="block w-full cursor-crosshair touch-pan-x rounded-lg select-none"
        />
      </div>

      <div className="flex min-h-[30px] flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-1.5 text-[11px] text-slate-500">
        {hoverInfo ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono">
            <span>
              t = <strong className="text-slate-800">{hoverInfo.timeSec.toFixed(2)}s</strong>
            </span>
            <span>
              目標：
              <strong className="text-indigo-700">
                {hoverInfo.expectedNote
                  ? `${hoverInfo.expectedNote.pitchLabel} (MIDI ${hoverInfo.expectedNote.midi})`
                  : '休止'}
              </strong>
            </span>
            <span>
              唱出：
              <strong className="text-slate-900">
                {hoverInfo.sungMidi !== null
                  ? `${midiToNoteName(hoverInfo.sungMidi)} (MIDI ${hoverInfo.sungMidi.toFixed(2)})`
                  : '無有效音高'}
              </strong>
            </span>
            {centsDiff !== null && (
              <span
                className={
                  Math.abs(centsDiff) <= 35
                    ? 'font-semibold text-emerald-700'
                    : 'font-semibold text-rose-600'
                }
              >
                偏差：{centsDiff > 0 ? `+${centsDiff}` : centsDiff}¢
              </span>
            )}
            {hoverInfo.noteAssessment && (
              <span className="font-semibold text-slate-700">
                判定：{VERDICT_ZH_LABELS[hoverInfo.noteAssessment.verdict]}
              </span>
            )}
          </div>
        ) : (
          <span>
            將游標移至畫布上可即時讀取時間點、目標音高與唱出音高（Y 軸範圍：{midiToNoteName(minMidi)} ～ {midiToNoteName(maxMidi)}）
          </span>
        )}
      </div>
    </section>
  );
}
