'use client';

/**
 * 視唱音高 Piano Roll 視覺化檢視元件
 * 使用 HTML <canvas> 繪製：
 * - Y 軸：音名刻度（依樂譜目標音域上下各擴展 3 個半音，標示黑鍵底色與 C 音基準線）
 * - X 軸：時間軸（秒數刻度與小節線參考線）
 * - 底層：ExpectedNote[] 目標音符矩形方塊
 * - 上層：使用者唱出的連續音高曲線（黑色實線），供肉眼檢驗錄音同步度與硬體延遲
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertCircle, Loader2, Mic, RotateCcw, X } from 'lucide-react';
import type {
  AssessmentResult,
  AssessmentStrictness,
  AssessmentVerdict,
  NoteAssessment,
} from '@/engine/assessmentTypes';
import { midiToNoteName, type PitchFrame } from '@/engine/pitchDetection';
import type { ExpectedNote } from '@/engine/scoreTimeline';

export type PitchRollStatus = 'recording' | 'analyzing' | 'ready' | 'error';

export interface PitchPianoRollProps {
  expectedNotes: readonly ExpectedNote[];
  pitchFrames: readonly PitchFrame[];
  totalDurationSec: number;
  recordedDurationSec?: number;
  measureStartSecs?: readonly number[];
  status: PitchRollStatus;
  progressPercent?: number;
  isWaitingCountIn?: boolean;
  errorMessage?: string | null;
  sampleRate?: number | null;
  /** 可選之視唱評分結果；傳入後自動依 verdict 上色目標方塊並套用 -estimatedLatencySec 位移 */
  assessmentResult?: AssessmentResult | null;
  /** 臨時除錯控制：嚴格度切換 */
  strictness?: AssessmentStrictness;
  onStrictnessChange?: (strictness: AssessmentStrictness) => void;
  /** 臨時除錯控制：自動延遲校正開關 */
  autoCalibrateLatency?: boolean;
  onAutoCalibrateLatencyChange?: (enabled: boolean) => void;
  /** 臨時除錯控制：八度等效開關 */
  octaveTolerance?: boolean;
  onOctaveToleranceChange?: (enabled: boolean) => void;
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
    fill: 'rgba(245, 158, 11, 0.26)',
    stroke: 'rgba(217, 119, 6, 0.92)',
    text: '#92400e',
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
    fill: 'rgba(148, 163, 184, 0.12)',
    stroke: 'rgba(100, 116, 139, 0.85)',
    text: '#475569',
    dashed: true,
  },
};

const VERDICT_LABELS: Readonly<Record<AssessmentVerdict, string>> = {
  correct: '正確',
  intonation_error: '音準偏差',
  early_or_late: '拍子偏差',
  wrong: '唱錯音',
  missing: '漏唱',
};

const STRICTNESS_BUTTONS: ReadonlyArray<{
  id: AssessmentStrictness;
  label: string;
}> = [
  { id: 'lenient', label: 'Lenient' },
  { id: 'moderate', label: 'Moderate' },
  { id: 'strict', label: 'Strict' },
];

const BLACK_KEY_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

/** 繪圖邊距（CSS 像素） */
const PADDING = {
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
  status,
  progressPercent = 0,
  isWaitingCountIn = false,
  errorMessage = null,
  sampleRate = null,
  assessmentResult = null,
  strictness = 'moderate',
  onStrictnessChange,
  autoCalibrateLatency = true,
  onAutoCalibrateLatencyChange,
  octaveTolerance = true,
  onOctaveToleranceChange,
  onClose,
}: PitchPianoRollProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasWidth, setCanvasWidth] = useState<number>(800);
  /** 僅供視覺檢驗硬體延遲用的額外手動水平偏移預覽（毫秒，疊加於自動校正之上） */
  const [previewOffsetMs, setPreviewOffsetMs] = useState<number>(0);
  const [hoverInfo, setHoverInfo] = useState<{
    xPx: number;
    timeSec: number;
    expectedNote: ExpectedNote | null;
    sungMidi: number | null;
    clarity: number;
    rms: number;
  } | null>(null);

  const noteAssessmentMap = useMemo(() => {
    const map = new Map<string, NoteAssessment>();
    if (!assessmentResult) return map;
    for (const nr of assessmentResult.noteResults) {
      map.set(nr.noteId, nr);
    }
    return map;
  }, [assessmentResult]);

  /** 繪製實際音高曲線時自動套用 -estimatedLatencySec 校正位移（並支援手動滑桿微調） */
  const effectiveOffsetSec =
    -(assessmentResult?.estimatedLatencySec ?? 0) + previewOffsetMs / 1000;

  const { minMidi, maxMidi } = useMemo(
    () => computePianoRollMidiBounds(expectedNotes),
    [expectedNotes]
  );

  const semitoneSpan = Math.max(1, maxMidi - minMidi + 1);
  const rowHeight = Math.max(13, Math.min(20, Math.floor(340 / semitoneSpan)));
  const canvasHeight = Math.max(
    240,
    PADDING.top + PADDING.bottom + semitoneSpan * rowHeight
  );

  const displayDurationSec = useMemo(
    () => Math.max(totalDurationSec, recordedDurationSec ?? 0, 1),
    [totalDurationSec, recordedDurationSec]
  );

  const validFrameCount = useMemo(() => {
    let count = 0;
    for (const f of pitchFrames) {
      if (f.midi !== null) count += 1;
    }
    return count;
  }, [pitchFrames]);

  // 追蹤容器寬度以響應式重繪高清 Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.clientWidth));
      setCanvasWidth((prev) => (prev !== next ? next : prev));
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      updateWidth();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 主 Canvas 繪製：背景格線、Y 軸音名、X 軸時間與小節線、目標音符方塊、使用者音高黑線與 Hover 準線
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr =
      typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
    canvas.width = Math.round(canvasWidth * dpr);
    canvas.height = Math.round(canvasHeight * dpr);
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${canvasHeight}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    const plotLeft = PADDING.left;
    const plotTop = PADDING.top;
    const plotWidth = Math.max(100, canvasWidth - PADDING.left - PADDING.right);
    const plotHeight = semitoneSpan * rowHeight;
    const plotRight = plotLeft + plotWidth;
    const plotBottom = plotTop + plotHeight;

    const timeToX = (sec: number) =>
      plotLeft + (sec / displayDurationSec) * plotWidth;
    // midi 中心對應到該半音列中央（上方為高音 maxMidi、下方為低音 minMidi）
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

      // 橫向分隔線（C 音下緣加粗，便於一眼辨識八度）
      ctx.beginPath();
      ctx.moveTo(plotLeft, rowTop + rowHeight);
      ctx.lineTo(plotRight, rowTop + rowHeight);
      ctx.strokeStyle = isC ? '#cbd5e1' : '#f1f5f9';
      ctx.lineWidth = isC ? 1.25 : 1;
      ctx.stroke();

      // 左側 Y 軸音名刻度
      const label = midiToNoteName(m);
      const showLabel =
        semitoneSpan <= 28 || isC || !isBlackKey;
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

    // 繪圖區頂部邊線與左側軸線
    ctx.beginPath();
    ctx.moveTo(plotLeft, plotTop);
    ctx.lineTo(plotRight, plotTop);
    ctx.moveTo(plotLeft, plotTop);
    ctx.lineTo(plotLeft, plotBottom);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 3. X 軸小節線（垂直虛線 ＋ 頂部 M1, M2... 標籤）
    ctx.save();
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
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
    ctx.restore();

    // 樂譜理論結尾垂直線
    if (totalDurationSec > 0 && totalDurationSec <= displayDurationSec + 1e-6) {
      const endX = timeToX(totalDurationSec);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(endX, plotTop);
      ctx.lineTo(endX, plotBottom);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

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
    const tickStep = pickTimeTickStepSec(displayDurationSec, plotWidth);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= displayDurationSec + 1e-6; t += tickStep) {
      const clampedT = Math.min(t, displayDurationSec);
      const x = timeToX(clampedT);
      ctx.beginPath();
      ctx.moveTo(x, plotBottom);
      ctx.lineTo(x, plotBottom + 5);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.stroke();

      const label = tickStep < 1 ? `${clampedT.toFixed(1)}s` : `${Math.round(clampedT)}s`;
      ctx.fillText(label, x, plotBottom + 8);
    }

    // 5. 底層：ExpectedNote[] 目標音符矩形方塊（若有評分結果則依 verdict 上色）
    const boxHeight = Math.max(8, rowHeight * 0.74);
    for (const note of expectedNotes) {
      const x1 = timeToX(note.startSec);
      const x2 = timeToX(note.endSec);
      const w = Math.max(2, x2 - x1 - 1.5);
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

      // 方塊足夠寬時標註目標音名
      if (w >= 26) {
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
      const maxConnectGapSec = 0.085; // 超過約 4 幀間隔即斷線，不誤連休止或換氣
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
        if (shiftedSec < 0 || shiftedSec > displayDurationSec) {
          flushSegment();
          prevValidTime = null;
          prevValidMidi = null;
          continue;
        }

        const clampedMidi = Math.max(
          minMidi - 0.45,
          Math.min(maxMidi + 0.45, frame.midi)
        );
        const x = timeToX(shiftedSec);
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
    minMidi,
    maxMidi,
    semitoneSpan,
    rowHeight,
    displayDurationSec,
    totalDurationSec,
    recordedDurationSec,
    measureStartSecs,
    expectedNotes,
    pitchFrames,
    effectiveOffsetSec,
    noteAssessmentMap,
    hoverInfo,
  ]);

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xPx = e.clientX - rect.left;
    const plotLeft = PADDING.left;
    const plotWidth = Math.max(100, canvasWidth - PADDING.left - PADDING.right);

    if (xPx < plotLeft || xPx > plotLeft + plotWidth) {
      setHoverInfo(null);
      return;
    }

    const timeSec = ((xPx - plotLeft) / plotWidth) * displayDurationSec;
    const expectedNote =
      expectedNotes.find((n) => timeSec >= n.startSec && timeSec <= n.endSec) ??
      null;
    const nearest = findNearestFrame(
      pitchFrames,
      timeSec,
      effectiveOffsetSec
    );
    const isNearEnough =
      nearest !== null &&
      Math.abs(nearest.timeSec + effectiveOffsetSec - timeSec) <= 0.06;

    setHoverInfo({
      xPx,
      timeSec,
      expectedNote,
      sungMidi: isNearEnough ? nearest.midi : null,
      clarity: isNearEnough ? nearest.clarity : 0,
      rms: isNearEnough ? nearest.rms : 0,
    });
  };

  const hoveredNoteAssessment =
    hoverInfo?.expectedNote
      ? noteAssessmentMap.get(hoverInfo.expectedNote.noteId) ?? null
      : null;

  const centsDiff =
    hoverInfo && hoverInfo.expectedNote && hoverInfo.sungMidi !== null
      ? Math.round((hoverInfo.sungMidi - hoverInfo.expectedNote.midi) * 100)
      : null;

  return (
    <section
      data-testid="pitch-piano-roll-panel"
      className="mx-auto mt-3 w-full max-w-6xl rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* 標題與狀態資訊列 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-800">
            <Activity className="h-4 w-4 text-indigo-600" />
            <span>視唱音高 Piano Roll</span>
          </span>

          {status === 'recording' && (
            <span
              data-testid="piano-roll-recording-badge"
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
              <Mic className="h-3 w-3" />
              {isWaitingCountIn
                ? '預備拍中（即將對齊第 1 小節第 1 拍開始錄音）'
                : '錄音中… 曲目結束或點擊停止後自動分析'}
            </span>
          )}

          {status === 'analyzing' && (
            <span
              data-testid="piano-roll-analyzing-badge"
              className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Web Worker 音高分析中 {progressPercent}%</span>
            </span>
          )}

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
              {typeof recordedDurationSec === 'number' && (
                <>
                  <span className="text-slate-300">·</span>
                  <span>
                    錄音時長{' '}
                    <strong className="font-mono text-slate-700">
                      {recordedDurationSec.toFixed(2)}s
                    </strong>
                  </span>
                </>
              )}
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

        <div className="flex flex-wrap items-center gap-3">
          {/* 圖例 */}
          <div className="hidden items-center gap-2.5 text-[11px] font-medium text-slate-500 md:flex">
            {assessmentResult ? (
              <>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-xs border border-emerald-600 bg-emerald-500/25" />
                  正確
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-xs border border-amber-600 bg-amber-500/25" />
                  偏差／拍子
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-xs border border-rose-600 bg-rose-500/25" />
                  唱錯
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-3.5 rounded-xs border border-dashed border-slate-500 bg-slate-200/40" />
                  漏唱
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-4 rounded-xs border border-indigo-600/80 bg-indigo-500/20" />
                目標音符
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full bg-slate-900" />
              唱出音高
            </span>
          </div>

          {/* 僅供肉眼量測硬體延遲的非破壞性水平偏移檢視滑桿 */}
          {status === 'ready' && pitchFrames.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]">
              <span className="font-semibold text-slate-500">延遲量測</span>
              <input
                type="range"
                aria-label="延遲量測時間偏移（毫秒）"
                data-testid="piano-roll-offset-slider"
                min={-300}
                max={300}
                step={5}
                value={previewOffsetMs}
                onChange={(e) => setPreviewOffsetMs(Number(e.target.value))}
                className="h-1 w-20 cursor-pointer accent-indigo-600"
              />
              <span className="w-12 text-right font-mono font-bold text-slate-700">
                {previewOffsetMs > 0 ? `+${previewOffsetMs}` : previewOffsetMs}ms
              </span>
              {previewOffsetMs !== 0 && (
                <button
                  type="button"
                  title="重設偏移為 0ms"
                  aria-label="重設偏移為 0ms"
                  onClick={() => setPreviewOffsetMs(0)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉 Piano Roll 檢視"
              title="關閉 Piano Roll 檢視"
              className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* 臨時除錯控制列與五維度評分文字統計（驗證純函式即時重算無延遲） */}
      {status === 'ready' && assessmentResult && (
        <div
          data-testid="piano-roll-assessment-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            {onStrictnessChange && (
              <div
                role="group"
                aria-label="評分嚴格度切換"
                className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5"
              >
                {STRICTNESS_BUTTONS.map((btn) => {
                  const active = strictness === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      data-testid={`strictness-btn-${btn.id}`}
                      onClick={() => onStrictnessChange(btn.id)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>
            )}

            {onAutoCalibrateLatencyChange && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 select-none">
                <input
                  type="checkbox"
                  data-testid="auto-calibrate-latency-toggle"
                  checked={autoCalibrateLatency}
                  onChange={(e) =>
                    onAutoCalibrateLatencyChange(e.target.checked)
                  }
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>自動校正延遲</span>
                <span className="font-mono font-bold text-indigo-700">
                  {Math.round(assessmentResult.estimatedLatencySec * 1000) >= 0
                    ? `+${Math.round(assessmentResult.estimatedLatencySec * 1000)}`
                    : Math.round(assessmentResult.estimatedLatencySec * 1000)}
                  ms
                </span>
              </label>
            )}

            {onOctaveToleranceChange && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 select-none">
                <input
                  type="checkbox"
                  data-testid="octave-tolerance-toggle"
                  checked={octaveTolerance}
                  onChange={(e) => onOctaveToleranceChange(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-indigo-600"
                />
                <span>八度等效</span>
              </label>
            )}
          </div>

          <div
            data-testid="piano-roll-assessment-summary"
            className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-slate-600"
          >
            <span className="rounded-md bg-slate-900 px-2 py-0.5 font-bold text-white">
              總分 {assessmentResult.scorePercent.toFixed(1).replace(/\.0$/, '')}%
            </span>
            <span className="font-semibold text-emerald-700">
              正確 {assessmentResult.correct}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-amber-700">
              音準偏 {assessmentResult.intonationError}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-amber-700">
              拍子偏 {assessmentResult.earlyOrLate}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-rose-700">
              唱錯 {assessmentResult.wrong}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-semibold text-slate-500">
              漏唱 {assessmentResult.missing}
            </span>
          </div>
        </div>
      )}

      {/* 分析進度條（Web Worker 0% ~ 100%） */}
      {status === 'analyzing' && (
        <div className="px-4 pt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              data-testid="piano-roll-progress-bar"
              className="h-full rounded-full bg-indigo-600 transition-all duration-150"
              style={{ width: `${Math.max(0, Math.min(100, progressPercent))}%` }}
            />
          </div>
        </div>
      )}

      {/* 錯誤訊息提示 */}
      {status === 'error' && errorMessage && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Canvas 主畫布區 */}
      <div ref={containerRef} className="w-full px-3 pt-2 pb-2">
        <canvas
          ref={canvasRef}
          data-testid="pitch-piano-roll-canvas"
          onMouseMove={handlePointerMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="block w-full cursor-crosshair rounded-lg"
        />
      </div>

      {/* 底部滑鼠檢視讀數列（固定高度避免跳動） */}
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
                偏差：{centsDiff > 0 ? `+${centsDiff}` : centsDiff} cents
              </span>
            )}
            {hoveredNoteAssessment && (
              <span className="font-semibold text-slate-700">
                判定：{VERDICT_LABELS[hoveredNoteAssessment.verdict]}
                {hoveredNoteAssessment.onsetDeltaSec !== null
                  ? `（起音 ${Math.round(hoveredNoteAssessment.onsetDeltaSec * 1000) >= 0 ? '+' : ''}${Math.round(hoveredNoteAssessment.onsetDeltaSec * 1000)}ms）`
                  : ''}
              </span>
            )}
            <span className="hidden text-slate-400 sm:inline">
              clarity {hoverInfo.clarity.toFixed(2)} · rms {hoverInfo.rms.toFixed(3)}
            </span>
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
