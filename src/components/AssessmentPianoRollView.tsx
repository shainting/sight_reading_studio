'use client';

/**
 * 單行五線譜 ＋ 逐小節對齊 Piano Roll 同步檢視元件
 * 設計重點：
 * 1. 上半部以 ScoreRenderer (layoutMode="singleline") 渲染已評分著色之單行五線譜，並輸出各小節實際 MeasureBound[]
 * 2. 下半部以 PitchPianoRoll (embedded) 依據 MeasureBound[] 逐小節對齊繪製小節線、目標音符方塊與唱出音高黑線
 * 3. 左側獨立 Sticky Y 軸音名欄（水平捲動時音名始終貼齊左側可見，不遮擋第 0 小節譜號）
 * 4. 上下兩層置於同一水平捲動容器（overflow-x-auto），共用單一捲軸
 * 5. 重播錄音時繪製統一的紅色垂直游標線貫穿五線譜與 Piano Roll，並自動平順捲動跟隨
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { AssessmentResult } from '@/engine/assessmentTypes';
import {
  alignedTimeToX,
  buildAlignedMeasureSegments,
  VERDICT_ZH_LABELS,
  type MeasureBound,
} from '@/engine/pianoRollAlignment';
import { midiToNoteName, type PitchFrame } from '@/engine/pitchDetection';
import type { ScoreTimeline } from '@/engine/scoreTimeline';
import type {
  GeneratedScore,
  NoteAnnotationMode,
  SatbMixerState,
  ScoreEvent,
  VoiceId,
} from '@/engine/types';
import { ScoreRenderer } from './ScoreRenderer';
import {
  BLACK_KEY_PITCH_CLASSES,
  computePianoRollRowMetrics,
  PIANO_ROLL_PADDING,
  PitchPianoRoll,
  type PianoRollHoverInfo,
} from './PitchPianoRoll';

export interface AssessmentPianoRollViewProps {
  score: GeneratedScore;
  timeline: ScoreTimeline;
  pitchFrames: readonly PitchFrame[];
  recordedDurationSec?: number;
  sampleRate?: number | null;
  assessmentResult: AssessmentResult;
  noteAnnotation: NoteAnnotationMode;
  showMeasureNumbers: boolean;
  showHarmonyHints: boolean;
  satbMixer?: SatbMixerState;
  onNoteClick?: (event: ScoreEvent, voiceId: VoiceId) => void;
  previewedEventId?: string | null;
  /** 重播錄音時由外部 60fps rAF 提供的對齊樂譜時間（秒）；null 表示未重播 */
  playheadSec: number | null;
}

const STICKY_AXIS_WIDTH = 54;

export function AssessmentPianoRollView({
  score,
  timeline,
  pitchFrames,
  recordedDurationSec,
  sampleRate,
  assessmentResult,
  noteAnnotation,
  showMeasureNumbers,
  showHarmonyHints,
  satbMixer,
  onNoteClick,
  previewedEventId = null,
  playheadSec,
}: AssessmentPianoRollViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [measureBounds, setMeasureBounds] = useState<MeasureBound[]>([]);
  const [singleLineSize, setSingleLineSize] = useState<{
    width: number;
    height: number;
  }>({ width: 960, height: 170 });
  const [hoverInfo, setHoverInfo] = useState<PianoRollHoverInfo | null>(null);

  const handleMeasureBoundsChange = useCallback(
    (bounds: MeasureBound[], totalWidth: number, totalHeight: number) => {
      setMeasureBounds(bounds);
      setSingleLineSize((prev) =>
        prev.width === totalWidth && prev.height === totalHeight
          ? prev
          : { width: totalWidth, height: totalHeight }
      );
    },
    []
  );

  const rowMetrics = useMemo(
    () => computePianoRollRowMetrics(timeline.notes),
    [timeline.notes]
  );

  const alignedSegments = useMemo(() => {
    if (measureBounds.length === 0) return [];
    return buildAlignedMeasureSegments(
      measureBounds,
      timeline.measureStartSecs,
      timeline.measureDurationSec,
      timeline.totalDurationSec
    );
  }, [
    measureBounds,
    timeline.measureStartSecs,
    timeline.measureDurationSec,
    timeline.totalDurationSec,
  ]);

  // 統一紅色垂直游標線 X 座標（與下方 Piano Roll 與上方五線譜 100% 同源）
  const playheadX = useMemo(() => {
    if (playheadSec === null || alignedSegments.length === 0) return null;
    return alignedTimeToX(playheadSec, alignedSegments);
  }, [playheadSec, alignedSegments]);

  // 重播錄音時自動跟隨捲動，讓貫穿雙層的紅色游標維持於視口舒適範圍內
  useEffect(() => {
    if (playheadX === null) return;
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    const visibleWidth = Math.max(120, scroller.clientWidth - STICKY_AXIS_WIDTH);
    const currentLeft = scroller.scrollLeft;
    const safeRightMargin = Math.min(180, visibleWidth * 0.25);
    const safeLeftMargin = Math.min(80, visibleWidth * 0.12);

    if (playheadX > currentLeft + visibleWidth - safeRightMargin) {
      scroller.scrollLeft = Math.max(0, playheadX - visibleWidth * 0.35);
    } else if (playheadX < currentLeft + safeLeftMargin) {
      scroller.scrollLeft = Math.max(0, playheadX - safeLeftMargin);
    }
  }, [playheadX]);

  const midiRows = useMemo(() => {
    const rows: number[] = [];
    for (let m = rowMetrics.maxMidi; m >= rowMetrics.minMidi; m -= 1) {
      rows.push(m);
    }
    return rows;
  }, [rowMetrics.maxMidi, rowMetrics.minMidi]);

  const centsDiff =
    hoverInfo && hoverInfo.expectedNote && hoverInfo.sungMidi !== null
      ? Math.round((hoverInfo.sungMidi - hoverInfo.expectedNote.midi) * 100)
      : null;

  return (
    <section
      data-testid="assessment-piano-roll-view"
      aria-label="單行五線譜與逐小節對齊 Piano Roll 視圖"
      className="mx-auto w-full max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* 頂部精簡說明與圖例列 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-slate-800">
          <Activity className="h-4 w-4 text-indigo-600" />
          <span>單行五線譜 ＋ 逐小節對齊 Piano Roll</span>
          <span className="hidden text-[11px] font-normal text-slate-400 sm:inline">
            （左右捲動同步檢視各小節音準與起音偏移）
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-xs border border-emerald-600 bg-emerald-500/25" />
            正確
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-xs border border-amber-600 bg-amber-500/25" />
            偏差／拍子
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-xs border border-rose-600 bg-rose-500/25" />
            唱錯
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-xs border border-dashed border-slate-500 bg-slate-200/40" />
            漏唱
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-slate-900" />
            唱出音高（已校正延遲）
          </span>
        </div>
      </div>

      {/* 單一水平捲動容器：左側 Sticky Y 軸 ＋ 右側雙層對齊畫布（加入 touch-pan-x 與慣性捲動防誤觸縮放） */}
      <div
        ref={scrollContainerRef}
        data-testid="synchronized-piano-roll-scroller"
        className="relative flex w-full touch-pan-x overflow-x-auto overscroll-x-contain bg-white [-webkit-overflow-scrolling:touch]"
      >
        {/* 左側常駐 Sticky Y 軸欄（水平捲動時音名始終貼齊左緣可見） */}
        <div
          aria-hidden="true"
          className="sticky left-0 z-20 shrink-0 border-r border-slate-200 bg-white select-none"
          style={{ width: STICKY_AXIS_WIDTH }}
        >
          {/* 上半部對應單行五線譜高度 */}
          <div
            className="flex items-center justify-center border-b border-slate-100 bg-slate-50/40 text-[10px] font-bold tracking-wider text-slate-400"
            style={{ height: singleLineSize.height }}
          >
            <span className="[writing-mode:vertical-rl]">五線譜</span>
          </div>

          {/* 下半部對應 Piano Roll Y 軸音名刻度（與右側 Canvas 像素級對齊） */}
          <div
            className="relative bg-white"
            style={{ height: rowMetrics.canvasHeight }}
          >
            {midiRows.map((m, idx) => {
              const pitchClass = ((m % 12) + 12) % 12;
              const isBlackKey = BLACK_KEY_PITCH_CLASSES.has(pitchClass);
              const isC = pitchClass === 0;
              const showLabel =
                rowMetrics.semitoneSpan <= 28 || isC || !isBlackKey;
              const topPx = PIANO_ROLL_PADDING.top + idx * rowMetrics.rowHeight;

              return (
                <div
                  key={m}
                  className={`absolute right-0 left-0 flex items-center justify-end pr-2 font-mono text-[10px] leading-none ${
                    isBlackKey ? 'bg-slate-50/80' : 'bg-white'
                  } ${
                    isC
                      ? 'font-bold text-slate-900'
                      : isBlackKey
                        ? 'font-medium text-slate-400'
                        : 'font-medium text-slate-600'
                  }`}
                  style={{
                    top: topPx,
                    height: rowMetrics.rowHeight,
                    borderBottom: isC
                      ? '1px solid #cbd5e1'
                      : '1px solid #f1f5f9',
                  }}
                >
                  {showLabel ? midiToNoteName(m) : ''}
                </div>
              );
            })}
          </div>
        </div>

        {/* 右側同步捲動內容區：單行五線譜 ＋ 逐小節對齊 Piano Roll ＋ 統一貫穿游標線 */}
        <div
          className="relative shrink-0"
          style={{ width: singleLineSize.width }}
        >
          {/* 上層：已著色單行五線譜（不縮放、關閉重複內部游標） */}
          <div className="border-b border-slate-100 bg-white">
            <ScoreRenderer
              score={score}
              cursor={null}
              playbackStatus="idle"
              cursorMode="off"
              zoom={100}
              noteAnnotation={noteAnnotation}
              showMeasureNumbers={showMeasureNumbers}
              disappearingMeasures={false}
              showHarmonyHints={showHarmonyHints}
              satbMixer={satbMixer}
              onNoteClick={onNoteClick}
              previewedEventId={previewedEventId}
              assessmentResult={assessmentResult}
              layoutMode="singleline"
              onMeasureBoundsChange={handleMeasureBoundsChange}
              hideInternalCursor
            />
          </div>

          {/* 下層：逐小節對齊 Piano Roll */}
          <PitchPianoRoll
            expectedNotes={timeline.notes}
            pitchFrames={pitchFrames}
            totalDurationSec={timeline.totalDurationSec}
            recordedDurationSec={recordedDurationSec}
            measureStartSecs={timeline.measureStartSecs}
            measureDurationSec={timeline.measureDurationSec}
            status="ready"
            sampleRate={sampleRate}
            assessmentResult={assessmentResult}
            alignedMeasureBounds={measureBounds}
            alignedTotalWidth={singleLineSize.width}
            embedded
            onHoverChange={setHoverInfo}
          />

          {/* 統一紅色垂直播放游標線（同時貫穿五線譜與 Piano Roll） */}
          {playheadX !== null && (
            <div
              data-testid="synchronized-playhead-cursor"
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-[2px] bg-rose-600 shadow-[0_0_6px_rgba(225,29,72,0.55)]"
              style={{
                transform: `translate3d(${playheadX.toFixed(1)}px, 0, 0)`,
              }}
            >
              <span className="absolute top-1 -left-[4px] h-2.5 w-2.5 rounded-full bg-rose-600 ring-2 ring-white" />
            </div>
          )}
        </div>
      </div>

      {/* 底部固定 Hover 診斷讀數列（不隨水平捲軸偏移，永遠清晰可讀） */}
      <div className="flex min-h-[34px] flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] text-slate-500">
        {hoverInfo ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono">
            <span>
              t ={' '}
              <strong className="text-slate-800">
                {Math.max(0, hoverInfo.timeSec).toFixed(2)}s
              </strong>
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
                {hoverInfo.noteAssessment.onsetDeltaSec !== null
                  ? `（起音 ${Math.round(hoverInfo.noteAssessment.onsetDeltaSec * 1000) >= 0 ? '+' : ''}${Math.round(hoverInfo.noteAssessment.onsetDeltaSec * 1000)}ms）`
                  : ''}
              </span>
            )}
            <span className="hidden text-slate-400 md:inline">
              clarity {hoverInfo.clarity.toFixed(2)} · rms{' '}
              {hoverInfo.rms.toFixed(3)}
            </span>
          </div>
        ) : (
          <span>
            點擊或懸停下方音高曲線與上方已評分音符，即可檢視該時間點目標音、唱出音高與單音診斷（Y 軸：{midiToNoteName(rowMetrics.minMidi)} ～ {midiToNoteName(rowMetrics.maxMidi)}）
          </span>
        )}
      </div>
    </section>
  );
}
