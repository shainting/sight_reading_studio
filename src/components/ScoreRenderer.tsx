'use client';

/**
 * VexFlow 4 五線譜 SVG 渲染元件
 * 功能特性：
 * 1. 完全依賴標準化 GeneratedScore 資料結構，與樂理生成引擎解耦
 * 2. 響應式排版：每行固定 4 小節自動換行，首小節顯示譜號／調號／拍號，換行首小節自動補譜號／調號
 * 3. 大譜表支援：
 *    - 鋼琴大譜表（Treble + Bass 2 聲部）
 *    - 人聲四部視唱 SATB 合唱縮譜（Treble 含 Soprano↑/Alto↓，Bass 含 Tenor↑/Bass↓，自動防碰撞排版）
 * 4. 正確處理調號與和聲小調臨時記號（Accidental.applyAccidentals）、附點與拍號連音線分組
 * 5. 高效能即時游標線、音符高亮、SATB 聲部視覺聚焦與「消失小節」平滑淡出
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  Accidental,
  Barline,
  Beam,
  Dot,
  Formatter,
  Fraction,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  Stem,
  Voice,
} from 'vexflow';
import {
  type ClefType,
  type CursorMode,
  type DurationCode,
  type GeneratedScore,
  type NoteAnnotationMode,
  type SatbMixerState,
  type ScoreEvent,
  type TimeSignatureId,
  type VocalPartId,
  type VoiceId,
} from '@/engine/types';
import {
  BASE_SCORE_WIDTH,
  clampSingleLineMeasureWidths,
  resolveResponsiveMultilineLayout,
} from '@/engine/mobileLayout';
import {
  formatAccidentalGlyph,
  formatBeatGrouping,
  getEventAnnotationLabel,
  getMainBeatUnitsInMeasure,
  KEY_SIGNATURES,
} from '@/engine/musicTheory';
import type {
  AssessmentResult,
  AssessmentVerdict,
  NoteAssessment,
} from '@/engine/assessmentTypes';
import {
  formatNoteAssessmentTooltip,
  type MeasureBound,
  type NoteDiagnosticSummary,
} from '@/engine/pianoRollAlignment';
import {
  buildRowSmoothTrack,
  evaluateRowSmoothX,
  type RowSmoothTrack,
} from '@/engine/smoothTrack';
import {
  getScoreAudioPlayer,
  type PlaybackCursor,
  type PlaybackStatus,
} from '@/engine/audioPlayer';

export type ScoreLayoutMode = 'multiline' | 'singleline';

export interface ScoreRendererProps {
  score: GeneratedScore;
  cursor: PlaybackCursor | null;
  /** 當前播放狀態（供 60fps 平順游標控制 rAF 迴圈啟停） */
  playbackStatus: PlaybackStatus;
  /** 游標移動模式：關閉 | 每拍定格 | 每拍平順 | 每音符移動 */
  cursorMode: CursorMode;
  /** 五線譜縮放百分比（50 ～ 200，預設 100） */
  zoom?: number;
  /** 音符底下輔助標註模式（唱名／固定調／音名／簡譜／節拍數） */
  noteAnnotation?: NoteAnnotationMode;
  /** 是否於第 2 小節起在五線譜各小節左上方顯示小節編號（預設 true） */
  showMeasureNumbers?: boolean;
  disappearingMeasures: boolean;
  /** 是否顯示每小節下方的隱含和聲級數提示 */
  showHarmonyHints?: boolean;
  /** SATB 混音與聚焦設定（用於視覺標示聚焦／靜音聲部） */
  satbMixer?: SatbMixerState;
  /** 點擊五線譜音符試聽音高之回呼 */
  onNoteClick?: (event: ScoreEvent, voiceId: VoiceId) => void;
  /** 正在試聽閃爍高亮的事件 ID */
  previewedEventId?: string | null;
  /** 可選之視唱自動評分結果（依 noteId 上色、繪製漏唱紅叉與啟用單音診斷 Tooltip） */
  assessmentResult?: AssessmentResult | null;
  /** 排版模式：'multiline'（預設多行自動換行）| 'singleline'（全部小節單行展開供 Piano Roll 對齊） */
  layoutMode?: ScoreLayoutMode;
  /** 單行模式渲染完成時回傳各小節實際 X 邊界與 SVG 總寬高，供下方 Piano Roll 逐小節對齊 */
  onMeasureBoundsChange?: (
    bounds: MeasureBound[],
    totalWidth: number,
    totalHeight: number
  ) => void;
  /** 是否隱藏內部紅色游標層（由外部雙層對齊容器統一繪製貫穿游標時設為 true） */
  hideInternalCursor?: boolean;
  /** 結果頁重播錄音時由外部傳入的對齊樂譜秒數（供多行五線譜視圖同步滑動紅色游標） */
  externalPlayheadSec?: number | null;
  /** 搭配 externalPlayheadSec 使用之單一小節秒數 */
  externalMeasureDurationSec?: number | null;
}

const VERDICT_CSS_CLASSES: Readonly<Record<AssessmentVerdict, string>> = {
  correct: 'vf-assess-correct',
  wrong: 'vf-assess-wrong',
  intonation_error: 'vf-assess-intonation',
  early_or_late: 'vf-assess-timing',
  missing: 'vf-assess-missing',
};

const ALL_ASSESSMENT_CSS_CLASSES = Object.values(VERDICT_CSS_CLASSES);

const TOOLTIP_DOT_CLASSES: Readonly<Record<AssessmentVerdict, string>> = {
  correct: 'bg-emerald-500',
  wrong: 'bg-rose-500',
  intonation_error: 'bg-orange-500',
  early_or_late: 'bg-amber-500',
  missing: 'bg-slate-400',
};

interface NoteTooltipState {
  noteId: string;
  xPx: number;
  yPx: number;
  noteBottomYPx: number;
  pinned: boolean;
  summary: NoteDiagnosticSummary;
}

interface CursorAnchor {
  x: number;
  topY: number;
  bottomY: number;
  measureIndex: number;
  isStandby?: boolean;
}

interface MeasureCursorLayout {
  measureIndex: number;
  rowIndex: number;
  staveLeftX: number;
  noteStartX: number;
  noteEndX: number;
  topY: number;
  bottomY: number;
  eventAnchors: Array<{ unitInMeasure: number; x: number }>;
}

/**
 * 將系統 DurationCode 轉換為 VexFlow 時值與附點設定
 */
function toVexDuration(
  duration: DurationCode,
  isRest: boolean
): { vexDuration: string; hasDot: boolean } {
  const hasDot = duration.endsWith('d');
  const vexDuration = isRest ? `${duration}r` : duration;
  return { vexDuration, hasDot };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 於 SVG 群組內新增置中對齊的音符標註文字元素（自動隨小節群組參與消失小節淡出）
 */
function appendAnnotationText(
  parentGroup: SVGElement | null,
  x: number,
  y: number,
  label: string,
  mode: NoteAnnotationMode,
  options?: { color?: string; fontWeight?: string }
): void {
  if (!parentGroup) return;
  const textEl = document.createElementNS(SVG_NS, 'text');
  textEl.setAttribute('x', x.toFixed(1));
  textEl.setAttribute('y', y.toFixed(1));
  textEl.setAttribute('text-anchor', 'middle');
  textEl.setAttribute('font-size', mode === 'scale_degrees' || mode === 'counting' ? '11.5' : '11');
  textEl.setAttribute('font-weight', options?.fontWeight ?? (mode === 'counting' ? '600' : '500'));
  textEl.setAttribute(
    'font-family',
    'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Arial, sans-serif'
  );
  textEl.setAttribute('fill', options?.color ?? '#1e293b');
  textEl.setAttribute('class', 'vf-note-annotation pointer-events-none select-none');
  textEl.setAttribute('data-annotation-mode', mode);
  textEl.setAttribute('data-annotation-label', label);
  textEl.textContent = label;
  parentGroup.appendChild(textEl);
}

/**
 * 依據譜號與多聲部位置取得休止符預設顯示音高（避免同譜表上下聲部休止符重疊）
 */
function getRestDisplayKey(
  clef: ClefType,
  duration: DurationCode,
  forcedStemDirection?: number
): string {
  if (forcedStemDirection === Stem.UP) {
    return clef === 'bass' ? 'g/3' : 'e/5';
  }
  if (forcedStemDirection === Stem.DOWN) {
    return clef === 'bass' ? 'a/2' : 'g/4';
  }
  if (clef === 'bass') {
    return duration === 'w' ? 'f/3' : 'd/3';
  }
  return duration === 'w' ? 'd/5' : 'b/4';
}

function getBeamGroups(
  timeSignature: TimeSignatureId,
  beatGrouping?: readonly number[]
): Fraction[] {
  if (
    timeSignature === '3/8' ||
    timeSignature === '6/8' ||
    timeSignature === '9/8' ||
    timeSignature === '12/8'
  ) {
    return [new Fraction(3, 8)];
  }
  if (timeSignature === '5/8' || timeSignature === '7/8') {
    const groups =
      beatGrouping && beatGrouping.length > 0
        ? beatGrouping
        : timeSignature === '5/8'
          ? [3, 2]
          : [2, 2, 3];
    return groups.map((g) => new Fraction(g, 8));
  }
  return [new Fraction(1, 4)];
}

/** 將系統 ClefType 轉為 VexFlow 譜號參數（treble_8vb 為高音譜號下方標 8，記譜高八度、實際音高不變） */
function toVexClefConfig(clef: ClefType): {
  vexClef: 'treble' | 'bass';
  annotation?: '8vb';
  octaveShift: number;
} {
  if (clef === 'treble_8vb') {
    return { vexClef: 'treble', annotation: '8vb', octaveShift: -1 };
  }
  return { vexClef: clef, octaveShift: 0 };
}

/**
 * 將單一聲部的 ScoreEvent[] 轉為 VexFlow StaveNote[]
 */
function buildVexNotes(
  events: ScoreEvent[],
  clef: ClefType,
  eventNoteMap: Map<string, StaveNote>,
  forcedStemDirection?: number
): StaveNote[] {
  const { vexClef, octaveShift } = toVexClefConfig(clef);
  return events.map((ev) => {
    const { vexDuration, hasDot } = toVexDuration(ev.duration, ev.isRest);
    const keys = ev.isRest
      ? [getRestDisplayKey(clef, ev.duration, forcedStemDirection)]
      : ev.pitches.map((p) => p.vexKey);

    const staveNote = new StaveNote({
      clef: vexClef,
      keys,
      duration: vexDuration,
      // 休止符不套用 octave_shift，維持於五線譜中央標準位置
      octave_shift: ev.isRest ? 0 : octaveShift,
      auto_stem: forcedStemDirection === undefined && !ev.isRest,
      stem_direction: forcedStemDirection,
    });

    if (hasDot) {
      Dot.buildAndAttach([staveNote], { all: true });
    }

    eventNoteMap.set(ev.id, staveNote);
    return staveNote;
  });
}

/**
 * 在單一小節內依據連續或離散的 unitInMeasure，於相鄰真實 VexFlow 音符座標間做精確分段線性插值
 */
function interpolateXInMeasure(
  layout: MeasureCursorLayout,
  unitInMeasure: number,
  unitsPerMeasure: number
): number {
  const clampedUnit = Math.max(0, Math.min(unitsPerMeasure, unitInMeasure));
  const anchors = layout.eventAnchors;

  if (anchors.length === 0) {
    return (
      layout.noteStartX +
      (layout.noteEndX - layout.noteStartX) * (clampedUnit / Math.max(1, unitsPerMeasure))
    );
  }

  // 若剛好等於某真實音符事件起始單位，直接回傳其精準 X
  for (const anc of anchors) {
    if (Math.abs(anc.unitInMeasure - clampedUnit) < 0.001) {
      return anc.x;
    }
  }

  let prevPoint = { unitInMeasure: 0, x: anchors[0]?.x ?? layout.noteStartX + 5 };
  let nextPoint = { unitInMeasure: unitsPerMeasure, x: layout.noteEndX };

  for (const anc of anchors) {
    if (anc.unitInMeasure < clampedUnit) {
      prevPoint = anc;
    } else if (anc.unitInMeasure > clampedUnit) {
      nextPoint = anc;
      break;
    }
  }

  const spanUnits = Math.max(0.0001, nextPoint.unitInMeasure - prevPoint.unitInMeasure);
  const ratio = (clampedUnit - prevPoint.unitInMeasure) / spanUnits;
  return prevPoint.x + (nextPoint.x - prevPoint.x) * ratio;
}

/**
 * 計算單行模式（layoutMode="singleline"）各小節之實際寬度陣列：
 * 依拍號基底寬度與每小節實際音符事件密度分配合理寬度，並對第 0 小節加上譜號／調號／拍號補償；
 * 同時針對 16 小節長曲目套用安全總寬度上限，避免超出行動瀏覽器 Canvas 像素與記憶體限制。
 */
function computeSingleLineMeasureWidths(
  score: GeneratedScore,
  marginX: number
): number[] {
  const keyAccidentalCount = Math.abs(KEY_SIGNATURES[score.resolvedKey].fifths);
  const keySigExtra = keyAccidentalCount >= 4 ? (keyAccidentalCount - 2) * 11 : 0;
  const firstMeasureExtra = 92 + keySigExtra;
  const baseWidth = Math.max(200, Math.round(score.unitsPerMeasure * 4.4));

  const rawWidths = score.measures.map((measure, idx) => {
    const maxEvents = measure.voices.reduce(
      (maxCount, v) => Math.max(maxCount, v.events.length),
      1
    );
    const densityExtra = Math.max(0, maxEvents - 4) * 16;
    const endBarExtra = idx === score.measures.length - 1 ? 14 : 0;
    return baseWidth + densityExtra + (idx === 0 ? firstMeasureExtra : 0) + endBarExtra;
  });

  return clampSingleLineMeasureWidths(rawWidths, marginX);
}

export function ScoreRenderer({
  score,
  cursor,
  playbackStatus,
  cursorMode,
  zoom = 100,
  noteAnnotation = 'off',
  showMeasureNumbers = true,
  disappearingMeasures,
  showHarmonyHints = false,
  satbMixer,
  onNoteClick,
  previewedEventId = null,
  assessmentResult = null,
  layoutMode = 'multiline',
  onMeasureBoundsChange,
  hideInternalCursor = false,
  externalPlayheadSec = null,
  externalMeasureDurationSec = null,
}: ScoreRendererProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const scoreHostRef = useRef<HTMLDivElement | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const vexSvgRef = useRef<SVGSVGElement | null>(null);
  const assessmentMarksGroupRef = useRef<SVGGElement | null>(null);
  const onMeasureBoundsChangeRef = useRef(onMeasureBoundsChange);
  onMeasureBoundsChangeRef.current = onMeasureBoundsChange;
  // 供 60fps 每拍平順模式直接操作 SVG 游標，避免高頻觸發 React 重繪
  const cursorSvgRef = useRef<SVGSVGElement | null>(null);
  const cursorGroupRef = useRef<SVGGElement | null>(null);
  const cursorLineRef = useRef<SVGLineElement | null>(null);
  const cursorDotRef = useRef<SVGCircleElement | null>(null);

  const [availableWidth, setAvailableWidth] = useState<number>(1200);
  const [noteTooltip, setNoteTooltip] = useState<NoteTooltipState | null>(null);

  const cursorMapRef = useRef<Map<number, CursorAnchor>>(new Map());
  const measureLayoutMapRef = useRef<Map<number, MeasureCursorLayout>>(new Map());
  /** 每一行之連續單調三次樣條軌跡（跨小節線零跳躍、C¹ 平滑過渡） */
  const rowTrackMapRef = useRef<Map<number, RowSmoothTrack>>(new Map());
  /** 追蹤 60fps 平順模式最新 DOM 位置，避免 React 重繪時將 transform 覆寫回舊的離散座標 */
  const smoothXRef = useRef<number | null>(null);
  const noteElementMapRef = useRef<Map<string, SVGElement>>(new Map());
  const eventDataMapRef = useRef<Map<string, { event: ScoreEvent; voiceId: VoiceId }>>(
    new Map()
  );
  const voiceElementsMapRef = useRef<Map<string, SVGElement[]>>(new Map());
  const measureGroupMapRef = useRef<Map<number, SVGElement[]>>(new Map());
  const prevHighlightedIdsRef = useRef<string[]>([]);
  const prevPreviewIdRef = useRef<string | null>(null);

  const [cursorCoords, setCursorCoords] = useState<CursorAnchor | null>(null);
  const [svgDimensions, setSvgDimensions] = useState<{ width: number; height: number }>({
    width: BASE_SCORE_WIDTH,
    height: 280,
  });

  const isSingleLine = layoutMode === 'singleline';

  // 監聽全寬畫布容器尺寸變化（僅 multiline 模式啟用，搭配 150ms 防抖處理旋轉螢幕避免無限重繪）
  useEffect(() => {
    if (isSingleLine) return;
    const el = wrapperRef.current;
    if (!el) return;

    let debounceTimer: number | null = null;

    const commitWidth = () => {
      const nextWidth = Math.max(300, Math.floor(el.clientWidth - 16));
      setAvailableWidth((prev) => (Math.abs(prev - nextWidth) > 8 ? nextWidth : prev));
    };

    const scheduleWidthUpdate = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        commitWidth();
      }, 150);
    };

    // 初次掛載立即套用實際容器寬度，避免延遲閃爍
    commitWidth();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleWidthUpdate);
      observer.observe(el);
    }
    window.addEventListener('orientationchange', scheduleWidthUpdate);

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      observer?.disconnect();
      window.removeEventListener('orientationchange', scheduleWidthUpdate);
    };
  }, [isSingleLine]);

  // 計算無水平捲軸響應式幾何（單行模式維持 scale = 1、全部小節排於同一水平行供外部捲動容器對齊）
  const singleLineMarginX = score.isSatb ? 34 : score.isGrandStaff ? 24 : 14;
  const singleLineMeasureWidths = useMemo(
    () => (isSingleLine ? computeSingleLineMeasureWidths(score, singleLineMarginX) : null),
    [isSingleLine, score, singleLineMarginX]
  );
  const singleLineTotalWidth = useMemo(() => {
    if (!singleLineMeasureWidths) return BASE_SCORE_WIDTH;
    const sum = singleLineMeasureWidths.reduce((acc, w) => acc + w, 0);
    return sum + singleLineMarginX * 2;
  }, [singleLineMeasureWidths, singleLineMarginX]);

  const multilineLayout = useMemo(
    () =>
      resolveResponsiveMultilineLayout(
        availableWidth,
        zoom,
        score.unitsPerMeasure
      ),
    [availableWidth, zoom, score.unitsPerMeasure]
  );

  const scaleFactor = isSingleLine ? 1 : multilineLayout.scaleFactor;
  const logicalWidth = isSingleLine
    ? singleLineTotalWidth
    : multilineLayout.logicalWidth;
  const measuresPerRow = isSingleLine
    ? Math.max(1, score.measures.length)
    : multilineLayout.measuresPerRow;

  const noteAssessmentMap = useMemo(() => {
    const map = new Map<string, NoteAssessment>();
    if (!assessmentResult) return map;
    for (const nr of assessmentResult.noteResults) {
      map.set(nr.noteId, nr);
    }
    return map;
  }, [assessmentResult]);

  // 主渲染 Effect：僅在 score、logicalWidth、measuresPerRow、noteAnnotation 或 showHarmonyHints 變更時重建 VexFlow SVG
  useEffect(() => {
    const container = svgContainerRef.current;
    if (!container) return;

    container.innerHTML = '';
    cursorMapRef.current.clear();
    measureLayoutMapRef.current.clear();
    rowTrackMapRef.current.clear();
    smoothXRef.current = null;
    noteElementMapRef.current.clear();
    eventDataMapRef.current.clear();
    voiceElementsMapRef.current.clear();
    measureGroupMapRef.current.clear();
    prevHighlightedIdsRef.current = [];
    prevPreviewIdRef.current = null;

    const totalMeasures = score.measures.length;
    const rowCount = Math.ceil(totalMeasures / measuresPerRow);
    const isGrand = score.isGrandStaff;
    const isSatb = score.isSatb;
    const hasAnnotation = noteAnnotation !== 'off';

    const marginX = isSatb ? 34 : isGrand ? 24 : 14;
    const topPadding = hasAnnotation && isSatb ? 22 : 2;
    const grandStaffGap = isSatb
      ? hasAnnotation
        ? 118
        : 106
      : hasAnnotation
        ? 128
        : 96;
    const annotationExtraHeight = hasAnnotation ? (isGrand ? 36 : 32) : 0;
    const rowHeight =
      (isSatb ? 242 : isGrand ? 228 : 132) + annotationExtraHeight;
    const harmonyExtraHeight = showHarmonyHints ? 18 : 0;
    const svgWidth = logicalWidth;
    const svgHeight = topPadding + rowCount * (rowHeight + harmonyExtraHeight) + 28;

    const renderer = new Renderer(container, Renderer.Backends.SVG);
    renderer.resize(svgWidth, svgHeight);
    const context = renderer.getContext();
    context.setFont('Arial', 11, 'normal');

    const renderedSvg = container.querySelector('svg');
    if (renderedSvg instanceof SVGSVGElement) {
      renderedSvg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
      renderedSvg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
      vexSvgRef.current = renderedSvg;
    } else {
      vexSvgRef.current = null;
    }
    assessmentMarksGroupRef.current = null;
    const collectedMeasureBounds: MeasureBound[] = [];

    const usableRowWidth = Math.max(180, svgWidth - marginX * 2);
    const beamGroups = getBeamGroups(
      score.config.timeSignature,
      score.beatGrouping
    );

    const recordVoiceElement = (voiceId: string, el: SVGElement) => {
      el.setAttribute('data-voice-id', voiceId);
      const list = voiceElementsMapRef.current.get(voiceId);
      if (list) {
        list.push(el);
      } else {
        voiceElementsMapRef.current.set(voiceId, [el]);
      }
    };

    for (let row = 0; row < rowCount; row += 1) {
      const startMeasureIdx = row * measuresPerRow;
      const endMeasureIdx = Math.min(startMeasureIdx + measuresPerRow, totalMeasures);
      const measuresInThisRow = endMeasureIdx - startMeasureIdx;

      // 高升降記號調號（5～7 升降）行首譜號＋調號較寬，自動增加行首小節寬度補償避免音符擁擠
      const keyAccidentalCount = Math.abs(KEY_SIGNATURES[score.resolvedKey].fifths);
      const keySigExtra = keyAccidentalCount >= 5 ? (keyAccidentalCount - 3) * 10 : 0;
      const firstMeasureExtra = (row === 0 ? 78 : 52) + keySigExtra;
      const regularMeasureWidth =
        measuresInThisRow > 1
          ? Math.floor((usableRowWidth - firstMeasureExtra) / measuresInThisRow)
          : 0;
      const firstMeasureWidth =
        measuresInThisRow > 1
          ? usableRowWidth - regularMeasureWidth * (measuresInThisRow - 1)
          : usableRowWidth;

      const trebleY = topPadding + row * (rowHeight + harmonyExtraHeight);
      const bassY = trebleY + grandStaffGap;

      let currentX = marginX;

      // 收集本行所有音符標註資料，待整行小節繪製完成後統一對齊至同一條優雅水平基線
      type PendingAnnotation = {
        group: SVGElement;
        x: number;
        label: string;
        placement: 'single' | 'piano_treble' | 'piano_bass' | 'satb_top' | 'satb_bottom';
        noteBottomY: number;
        noteTopY: number;
      };
      const rowAnnotations: PendingAnnotation[] = [];
      let rowTrebleBottomLineY = trebleY + 80;
      let rowTrebleTopLineY = trebleY + 40;
      let rowBassBottomLineY = bassY + 80;
      let rowBassTopLineY = bassY + 40;

      for (let col = 0; col < measuresInThisRow; col += 1) {
        const mIdx = startMeasureIdx + col;
        const measure = score.measures[mIdx];
        const isRowStart = col === 0;
        const isFirstOverall = mIdx === 0;
        const isLastOverall = mIdx === totalMeasures - 1;
        const mWidth =
          isSingleLine && singleLineMeasureWidths
            ? singleLineMeasureWidths[mIdx]
            : isRowStart
              ? firstMeasureWidth
              : regularMeasureWidth;

        const eventNoteMap = new Map<string, StaveNote>();
        const measureGroups: SVGElement[] = [];

        if (isSatb) {
          // === 模式 A：人聲四部視唱（SATB 合唱縮譜大譜表）===
          const trebleStave = new Stave(currentX, trebleY, mWidth);
          const bassStave = new Stave(currentX, bassY, mWidth);

          if (isRowStart) {
            trebleStave.addClef('treble').addKeySignature(score.resolvedKey);
            bassStave.addClef('bass').addKeySignature(score.resolvedKey);
            if (isFirstOverall) {
              trebleStave.addTimeSignature(score.config.timeSignature);
              bassStave.addTimeSignature(score.config.timeSignature);
            }
          }

          if (isLastOverall) {
            trebleStave.setEndBarType(Barline.type.END);
            bassStave.setEndBarType(Barline.type.END);
          }

          const syncedNoteStartX = Math.max(
            trebleStave.getNoteStartX(),
            bassStave.getNoteStartX()
          );
          trebleStave.setNoteStartX(syncedNoteStartX);
          bassStave.setNoteStartX(syncedNoteStartX);

          trebleStave.setContext(context).draw();
          bassStave.setContext(context).draw();

          if (isRowStart) {
            new StaveConnector(trebleStave, bassStave)
              .setType(StaveConnector.type.BRACKET)
              .setContext(context)
              .draw();
            new StaveConnector(trebleStave, bassStave)
              .setType(StaveConnector.type.SINGLE_LEFT)
              .setContext(context)
              .draw();

            // 行首左側標示 S/A 與 T/B
            context.save();
            context.setFont('Arial', 10, 'bold');
            context.setFillStyle('#64748b');
            context.fillText('S', currentX - 24, trebleY + 50);
            context.fillText('A', currentX - 24, trebleY + 74);
            context.fillText('T', currentX - 24, bassY + 50);
            context.fillText('B', currentX - 24, bassY + 74);
            context.restore();
          }

          new StaveConnector(trebleStave, bassStave)
            .setType(
              isLastOverall
                ? StaveConnector.type.BOLD_DOUBLE_RIGHT
                : StaveConnector.type.SINGLE_RIGHT
            )
            .setContext(context)
            .draw();

          const [sopranoData, altoData, tenorData, bassData] = measure.voices;

          const sopranoNotes = buildVexNotes(
            sopranoData.events,
            'treble',
            eventNoteMap,
            Stem.UP
          );
          const altoNotes = buildVexNotes(
            altoData.events,
            'treble',
            eventNoteMap,
            Stem.DOWN
          );
          const tenorNotes = buildVexNotes(
            tenorData.events,
            'bass',
            eventNoteMap,
            Stem.UP
          );
          const bassNotes = buildVexNotes(
            bassData.events,
            'bass',
            eventNoteMap,
            Stem.DOWN
          );

          const makeVoice = (notes: StaveNote[]) =>
            new Voice({
              num_beats: score.beatsPerMeasure,
              beat_value: score.beatValue,
            })
              .setStrict(true)
              .addTickables(notes);

          const sopranoVoice = makeVoice(sopranoNotes);
          const altoVoice = makeVoice(altoNotes);
          const tenorVoice = makeVoice(tenorNotes);
          const bassVoice = makeVoice(bassNotes);

          // 同一譜表的雙聲部共同計算臨時記號（確保和聲小調導音升／還原記號準確無遺漏）
          Accidental.applyAccidentals([sopranoVoice, altoVoice], score.resolvedKey);
          Accidental.applyAccidentals([tenorVoice, bassVoice], score.resolvedKey);

          const sopranoBeams = Beam.generateBeams(sopranoNotes, {
            groups: beamGroups,
            stem_direction: Stem.UP,
          });
          const altoBeams = Beam.generateBeams(altoNotes, {
            groups: beamGroups,
            stem_direction: Stem.DOWN,
          });
          const tenorBeams = Beam.generateBeams(tenorNotes, {
            groups: beamGroups,
            stem_direction: Stem.UP,
          });
          const bassBeams = Beam.generateBeams(bassNotes, {
            groups: beamGroups,
            stem_direction: Stem.DOWN,
          });

          const formatWidth = Math.max(
            58,
            mWidth - (syncedNoteStartX - currentX) - (isLastOverall ? 26 : 18)
          );

          // 同譜表 joinVoices 處理音符頭與臨時記號避碰，四聲部聯合排版對齊垂直拍點
          new Formatter()
            .joinVoices([sopranoVoice, altoVoice])
            .joinVoices([tenorVoice, bassVoice])
            .format([sopranoVoice, altoVoice, tenorVoice, bassVoice], formatWidth);

          const notesGroup = context.openGroup(
            'measure-content-group',
            `measure-content-${mIdx}`
          );

          // 分聲部包裹 <g> 以便對連音線與音符同步套用 SATB 視覺聚焦／靜音樣式
          const drawTaggedVoice = (
            voiceId: string,
            voice: Voice,
            stave: Stave,
            beams: Beam[]
          ) => {
            const vGroup = context.openGroup(`satb-voice-${voiceId}`);
            voice.draw(context, stave);
            beams.forEach((b) => b.setContext(context).draw());
            context.closeGroup();
            if (vGroup instanceof SVGElement) {
              recordVoiceElement(voiceId, vGroup);
            }
          };

          drawTaggedVoice('soprano', sopranoVoice, trebleStave, sopranoBeams);
          drawTaggedVoice('alto', altoVoice, trebleStave, altoBeams);
          drawTaggedVoice('tenor', tenorVoice, bassStave, tenorBeams);
          drawTaggedVoice('bass', bassVoice, bassStave, bassBeams);

          context.closeGroup();

          if (notesGroup instanceof SVGElement) {
            notesGroup.setAttribute('data-measure-index', String(mIdx));
            measureGroups.push(notesGroup);
          }

          const topCursorY = trebleStave.getYForLine(0) - 14;
          const bottomCursorY = bassStave.getYForLine(4) + 14;
          rowTrebleTopLineY = trebleStave.getYForLine(0);
          rowTrebleBottomLineY = trebleStave.getYForLine(4);
          rowBassTopLineY = bassStave.getYForLine(0);
          rowBassBottomLineY = bassStave.getYForLine(4);
          const unitXMap = new Map<number, number>();

          for (const voiceData of measure.voices) {
            for (const ev of voiceData.events) {
              const vNote = eventNoteMap.get(ev.id);
              if (!vNote) continue;
              const svgEl = vNote.getSVGElement();
              if (svgEl) {
                svgEl.setAttribute('data-event-id', ev.id);
                svgEl.setAttribute('data-voice-id', voiceData.voiceId);
                if (!ev.isRest && ev.pitches.length > 0) {
                  svgEl.classList.add('vf-clickable-note');
                  eventDataMapRef.current.set(ev.id, {
                    event: ev,
                    voiceId: voiceData.voiceId,
                  });
                }
                noteElementMapRef.current.set(ev.id, svgEl);
              }
              const absX = vNote.getAbsoluteX() + 5;
              if (!unitXMap.has(ev.startUnitInMeasure)) {
                unitXMap.set(ev.startUnitInMeasure, absX);
              }
              if (!cursorMapRef.current.has(ev.startUnitGlobal)) {
                cursorMapRef.current.set(ev.startUnitGlobal, {
                  x: absX,
                  topY: topCursorY,
                  bottomY: bottomCursorY,
                  measureIndex: mIdx,
                });
              }

              // SATB 音符標註：Soprano 標於高音譜表上方，Bass 標於低音譜表下方（節拍數僅標上方免重複）
              if (hasAnnotation && notesGroup instanceof SVGElement) {
                const isTopVoice = voiceData.voiceId === 'soprano';
                const isBottomVoice =
                  voiceData.voiceId === 'bass' && noteAnnotation !== 'counting';
                if (isTopVoice || isBottomVoice) {
                  const label = getEventAnnotationLabel(
                    ev,
                    noteAnnotation,
                    score.resolvedMode,
                    score.config.timeSignature
                  );
                  if (label) {
                    const ys = vNote.getYs();
                    const bbox = svgEl instanceof SVGGraphicsElement ? svgEl.getBBox() : null;
                    rowAnnotations.push({
                      group: notesGroup,
                      x: absX,
                      label,
                      placement: isTopVoice ? 'satb_top' : 'satb_bottom',
                      noteTopY: bbox
                        ? bbox.y
                        : ys.length > 0
                          ? Math.min(...ys)
                          : rowTrebleTopLineY,
                      noteBottomY: bbox
                        ? bbox.y + bbox.height
                        : ys.length > 0
                          ? Math.max(...ys)
                          : rowBassBottomLineY,
                    });
                  }
                }
              }
            }
          }

          measureLayoutMapRef.current.set(mIdx, {
            measureIndex: mIdx,
            rowIndex: row,
            staveLeftX: currentX,
            noteStartX: syncedNoteStartX,
            noteEndX: currentX + mWidth - (isLastOverall ? 16 : 6),
            topY: topCursorY,
            bottomY: bottomCursorY,
            eventAnchors: Array.from(unitXMap.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([unitInMeasure, x]) => ({ unitInMeasure, x })),
          });

          if (showHarmonyHints) {
            context.save();
            context.setFont('Arial', 11, 'bold');
            context.setFillStyle('#64748b');
            context.fillText(
              measure.harmonyDegree,
              syncedNoteStartX + 4,
              bassStave.getYForLine(4) + 36
            );
            context.restore();
          }
        } else if (isGrand) {
          // === 模式 B：鋼琴大譜表（Treble + Bass）===
          const trebleStave = new Stave(currentX, trebleY, mWidth);
          const bassStave = new Stave(currentX, bassY, mWidth);

          if (isRowStart) {
            trebleStave.addClef('treble').addKeySignature(score.resolvedKey);
            bassStave.addClef('bass').addKeySignature(score.resolvedKey);
            if (isFirstOverall) {
              trebleStave.addTimeSignature(score.config.timeSignature);
              bassStave.addTimeSignature(score.config.timeSignature);
            }
          }

          if (isLastOverall) {
            trebleStave.setEndBarType(Barline.type.END);
            bassStave.setEndBarType(Barline.type.END);
          }

          const syncedNoteStartX = Math.max(
            trebleStave.getNoteStartX(),
            bassStave.getNoteStartX()
          );
          trebleStave.setNoteStartX(syncedNoteStartX);
          bassStave.setNoteStartX(syncedNoteStartX);

          trebleStave.setContext(context).draw();
          bassStave.setContext(context).draw();

          if (isRowStart) {
            new StaveConnector(trebleStave, bassStave)
              .setType(StaveConnector.type.BRACE)
              .setContext(context)
              .draw();
            new StaveConnector(trebleStave, bassStave)
              .setType(StaveConnector.type.SINGLE_LEFT)
              .setContext(context)
              .draw();
          }

          new StaveConnector(trebleStave, bassStave)
            .setType(
              isLastOverall
                ? StaveConnector.type.BOLD_DOUBLE_RIGHT
                : StaveConnector.type.SINGLE_RIGHT
            )
            .setContext(context)
            .draw();

          const trebleVoiceData = measure.voices[0];
          const bassVoiceData = measure.voices[1];

          const trebleNotes = buildVexNotes(
            trebleVoiceData.events,
            'treble',
            eventNoteMap
          );
          const bassNotes = buildVexNotes(bassVoiceData.events, 'bass', eventNoteMap);

          const trebleVoice = new Voice({
            num_beats: score.beatsPerMeasure,
            beat_value: score.beatValue,
          })
            .setStrict(true)
            .addTickables(trebleNotes);

          const bassVoice = new Voice({
            num_beats: score.beatsPerMeasure,
            beat_value: score.beatValue,
          })
            .setStrict(true)
            .addTickables(bassNotes);

          Accidental.applyAccidentals([trebleVoice], score.resolvedKey);
          Accidental.applyAccidentals([bassVoice], score.resolvedKey);

          const trebleBeams = Beam.generateBeams(trebleNotes, {
            groups: beamGroups,
            maintain_stem_directions: false,
          });
          const bassBeams = Beam.generateBeams(bassNotes, {
            groups: beamGroups,
            maintain_stem_directions: false,
          });

          const formatWidth = Math.max(
            52,
            mWidth - (syncedNoteStartX - currentX) - (isLastOverall ? 24 : 16)
          );

          new Formatter()
            .joinVoices([trebleVoice])
            .joinVoices([bassVoice])
            .format([trebleVoice, bassVoice], formatWidth);

          const notesGroup = context.openGroup(
            'measure-content-group',
            `measure-content-${mIdx}`
          );
          trebleVoice.draw(context, trebleStave);
          bassVoice.draw(context, bassStave);
          trebleBeams.forEach((b) => b.setContext(context).draw());
          bassBeams.forEach((b) => b.setContext(context).draw());
          context.closeGroup();

          if (notesGroup instanceof SVGElement) {
            notesGroup.setAttribute('data-measure-index', String(mIdx));
            measureGroups.push(notesGroup);
          }

          const topCursorY = trebleStave.getYForLine(0) - 14;
          const bottomCursorY = bassStave.getYForLine(4) + 14;
          rowTrebleTopLineY = trebleStave.getYForLine(0);
          rowTrebleBottomLineY = trebleStave.getYForLine(4);
          rowBassTopLineY = bassStave.getYForLine(0);
          rowBassBottomLineY = bassStave.getYForLine(4);
          const unitXMap = new Map<number, number>();

          for (const voiceData of measure.voices) {
            for (const ev of voiceData.events) {
              const vNote = eventNoteMap.get(ev.id);
              if (!vNote) continue;
              const svgEl = vNote.getSVGElement();
              if (svgEl) {
                svgEl.setAttribute('data-event-id', ev.id);
                svgEl.setAttribute('data-voice-id', voiceData.voiceId);
                if (!ev.isRest && ev.pitches.length > 0) {
                  svgEl.classList.add('vf-clickable-note');
                  eventDataMapRef.current.set(ev.id, {
                    event: ev,
                    voiceId: voiceData.voiceId,
                  });
                }
                noteElementMapRef.current.set(ev.id, svgEl);
              }
              const absX = vNote.getAbsoluteX() + 5;
              if (!unitXMap.has(ev.startUnitInMeasure)) {
                unitXMap.set(ev.startUnitInMeasure, absX);
              }
              if (!cursorMapRef.current.has(ev.startUnitGlobal)) {
                cursorMapRef.current.set(ev.startUnitGlobal, {
                  x: absX,
                  topY: topCursorY,
                  bottomY: bottomCursorY,
                  measureIndex: mIdx,
                });
              }

              // 鋼琴大譜表標註：右手主旋律標於高音譜表下方；非節拍數模式時同步標註左手低音根音於低音譜表下方
              if (hasAnnotation && notesGroup instanceof SVGElement) {
                const isTreble = voiceData.voiceId === 'treble';
                const isBass =
                  voiceData.voiceId === 'bass' && noteAnnotation !== 'counting';
                if (isTreble || isBass) {
                  const targetEvent =
                    isBass && ev.pitches.length > 1
                      ? { ...ev, pitches: [ev.pitches[0]] }
                      : ev;
                  const label = getEventAnnotationLabel(
                    targetEvent,
                    noteAnnotation,
                    score.resolvedMode,
                    score.config.timeSignature
                  );
                  if (label) {
                    const ys = vNote.getYs();
                    const bbox = svgEl instanceof SVGGraphicsElement ? svgEl.getBBox() : null;
                    rowAnnotations.push({
                      group: notesGroup,
                      x: absX,
                      label,
                      placement: isTreble ? 'piano_treble' : 'piano_bass',
                      noteTopY: bbox
                        ? bbox.y
                        : ys.length > 0
                          ? Math.min(...ys)
                          : rowTrebleTopLineY,
                      noteBottomY: bbox
                        ? bbox.y + bbox.height
                        : ys.length > 0
                          ? Math.max(...ys)
                          : rowTrebleBottomLineY,
                    });
                  }
                }
              }
            }
          }

          measureLayoutMapRef.current.set(mIdx, {
            measureIndex: mIdx,
            rowIndex: row,
            staveLeftX: currentX,
            noteStartX: syncedNoteStartX,
            noteEndX: currentX + mWidth - (isLastOverall ? 16 : 6),
            topY: topCursorY,
            bottomY: bottomCursorY,
            eventAnchors: Array.from(unitXMap.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([unitInMeasure, x]) => ({ unitInMeasure, x })),
          });

          if (showHarmonyHints) {
            context.save();
            context.setFont('Arial', 11, 'bold');
            context.setFillStyle('#64748b');
            context.fillText(
              measure.harmonyDegree,
              syncedNoteStartX + 4,
              bassStave.getYForLine(4) + (hasAnnotation ? 48 : 34)
            );
            context.restore();
          }
        } else {
          // === 模式 C：單聲部樂器（小提琴 / 大提琴 / 人聲單聲部視唱）===
          const voiceData = measure.voices[0];
          const stave = new Stave(currentX, trebleY, mWidth);

          if (isRowStart) {
            const { vexClef, annotation } = toVexClefConfig(voiceData.clef);
            if (annotation) {
              stave.addClef(vexClef, 'default', annotation);
            } else {
              stave.addClef(vexClef);
            }
            stave.addKeySignature(score.resolvedKey);
            if (isFirstOverall) {
              stave.addTimeSignature(score.config.timeSignature);
            }
          }

          if (isLastOverall) {
            stave.setEndBarType(Barline.type.END);
          }

          stave.setContext(context).draw();

          const notes = buildVexNotes(voiceData.events, voiceData.clef, eventNoteMap);
          const voice = new Voice({
            num_beats: score.beatsPerMeasure,
            beat_value: score.beatValue,
          })
            .setStrict(true)
            .addTickables(notes);

          Accidental.applyAccidentals([voice], score.resolvedKey);

          const beams = Beam.generateBeams(notes, {
            groups: beamGroups,
            maintain_stem_directions: false,
          });

          const noteStartX = stave.getNoteStartX();
          const formatWidth = Math.max(
            52,
            mWidth - (noteStartX - currentX) - (isLastOverall ? 24 : 16)
          );

          new Formatter().joinVoices([voice]).format([voice], formatWidth);

          const notesGroup = context.openGroup(
            'measure-content-group',
            `measure-content-${mIdx}`
          );
          voice.draw(context, stave);
          beams.forEach((b) => b.setContext(context).draw());
          context.closeGroup();

          if (notesGroup instanceof SVGElement) {
            notesGroup.setAttribute('data-measure-index', String(mIdx));
            measureGroups.push(notesGroup);
          }

          const topCursorY = stave.getYForLine(0) - 16;
          const bottomCursorY = stave.getYForLine(4) + 16;
          rowTrebleTopLineY = stave.getYForLine(0);
          rowTrebleBottomLineY = stave.getYForLine(4);
          const unitXMap = new Map<number, number>();

          for (const ev of voiceData.events) {
            const vNote = eventNoteMap.get(ev.id);
            if (!vNote) continue;
            const svgEl = vNote.getSVGElement();
            if (svgEl) {
              svgEl.setAttribute('data-event-id', ev.id);
              svgEl.setAttribute('data-voice-id', voiceData.voiceId);
              if (!ev.isRest && ev.pitches.length > 0) {
                svgEl.classList.add('vf-clickable-note');
                eventDataMapRef.current.set(ev.id, {
                  event: ev,
                  voiceId: voiceData.voiceId,
                });
              }
              noteElementMapRef.current.set(ev.id, svgEl);
            }
            const absX = vNote.getAbsoluteX() + 5;
            unitXMap.set(ev.startUnitInMeasure, absX);
            cursorMapRef.current.set(ev.startUnitGlobal, {
              x: absX,
              topY: topCursorY,
              bottomY: bottomCursorY,
              measureIndex: mIdx,
            });

            if (hasAnnotation && notesGroup instanceof SVGElement) {
              const label = getEventAnnotationLabel(
                ev,
                noteAnnotation,
                score.resolvedMode,
                score.config.timeSignature
              );
              if (label) {
                const ys = vNote.getYs();
                const bbox = svgEl instanceof SVGGraphicsElement ? svgEl.getBBox() : null;
                rowAnnotations.push({
                  group: notesGroup,
                  x: absX,
                  label,
                  placement: 'single',
                  noteTopY: bbox
                    ? bbox.y
                    : ys.length > 0
                      ? Math.min(...ys)
                      : rowTrebleTopLineY,
                  noteBottomY: bbox
                    ? bbox.y + bbox.height
                    : ys.length > 0
                      ? Math.max(...ys)
                      : rowTrebleBottomLineY,
                });
              }
            }
          }

          measureLayoutMapRef.current.set(mIdx, {
            measureIndex: mIdx,
            rowIndex: row,
            staveLeftX: currentX,
            noteStartX,
            noteEndX: currentX + mWidth - (isLastOverall ? 16 : 6),
            topY: topCursorY,
            bottomY: bottomCursorY,
            eventAnchors: Array.from(unitXMap.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([unitInMeasure, x]) => ({ unitInMeasure, x })),
          });

          if (showHarmonyHints) {
            context.save();
            context.setFont('Arial', 11, 'bold');
            context.setFillStyle('#64748b');
            context.fillText(
              measure.harmonyDegree,
              noteStartX + 4,
              stave.getYForLine(4) + (hasAnnotation ? 48 : 34)
            );
            context.restore();
          }
        }

        // 不規則拍號（5 拍：2+3 / 3+2；7 拍：2+2+3 / 2+3+2 / 3+2+2）於第 1 小節拍號上方標註實際拍群
        if (isFirstOverall && score.beatGrouping && score.beatGrouping.length > 0) {
          const firstLayout = measureLayoutMapRef.current.get(0);
          const labelX = Math.max(
            currentX + 12,
            (firstLayout?.noteStartX ?? currentX + 60) - 28
          );
          const groupingText = `(${formatBeatGrouping(score.beatGrouping)})`;
          const grpEl = context.openGroup('beat-grouping-label');
          if (grpEl instanceof SVGElement) {
            grpEl.setAttribute('data-beat-grouping', formatBeatGrouping(score.beatGrouping));
          }
          context.save();
          context.setFont('Arial', 11.5, 'bold');
          context.setFillStyle('#334155');
          context.fillText(groupingText, labelX, trebleY + 26);
          context.restore();
          context.closeGroup();
        }

        // 小節編號標記（除第 1 小節外，每小節左上方皆顯示，依顯示設定開關控制）
        if (showMeasureNumbers && mIdx > 0) {
          context.openGroup('measure-number');
          context.save();
          context.setFont('Arial', 10, 'normal');
          context.setFillStyle('#94a3b8');
          context.fillText(
            String(mIdx + 1),
            currentX + (isRowStart ? 2 : 4),
            trebleY + 26
          );
          context.restore();
          context.closeGroup();
        }

        measureGroupMapRef.current.set(mIdx, measureGroups);
        const builtLayout = measureLayoutMapRef.current.get(mIdx);
        collectedMeasureBounds.push({
          measureIndex: mIdx,
          x: currentX,
          width: mWidth,
          noteStartX: builtLayout?.noteStartX ?? currentX,
          noteEndX: builtLayout?.noteEndX ?? currentX + mWidth,
        });
        currentX += mWidth;
      }

      // 整行小節繪製完成後，統一於對齊水平基線渲染音符標註（自動避開最低／最高音符頭與下加線）
      if (hasAnnotation && rowAnnotations.length > 0) {
        const singleItems = rowAnnotations.filter((a) => a.placement === 'single');
        const pianoTrebleItems = rowAnnotations.filter((a) => a.placement === 'piano_treble');
        const pianoBassItems = rowAnnotations.filter((a) => a.placement === 'piano_bass');
        const satbTopItems = rowAnnotations.filter((a) => a.placement === 'satb_top');
        const satbBottomItems = rowAnnotations.filter((a) => a.placement === 'satb_bottom');

        if (singleItems.length > 0) {
          const maxNoteY = Math.max(...singleItems.map((a) => a.noteBottomY));
          const baselineY = Math.max(rowTrebleBottomLineY + 26, maxNoteY + 14);
          for (const item of singleItems) {
            appendAnnotationText(item.group, item.x, baselineY, item.label, noteAnnotation);
          }
        }

        if (pianoTrebleItems.length > 0) {
          const maxTrebleY = Math.max(...pianoTrebleItems.map((a) => a.noteBottomY));
          const safeMidCeiling = rowBassTopLineY - 12;
          const baselineY = Math.min(
            safeMidCeiling,
            Math.max(rowTrebleBottomLineY + 24, maxTrebleY + 13)
          );
          for (const item of pianoTrebleItems) {
            appendAnnotationText(item.group, item.x, baselineY, item.label, noteAnnotation);
          }
        }

        if (pianoBassItems.length > 0) {
          const maxBassY = Math.max(...pianoBassItems.map((a) => a.noteBottomY));
          const baselineY = Math.max(rowBassBottomLineY + 24, maxBassY + 14);
          for (const item of pianoBassItems) {
            appendAnnotationText(item.group, item.x, baselineY, item.label, noteAnnotation, {
              color: '#64748b',
            });
          }
        }

        if (satbTopItems.length > 0) {
          const minTopY = Math.min(...satbTopItems.map((a) => a.noteTopY));
          const baselineY = Math.min(rowTrebleTopLineY - 16, minTopY - 8);
          for (const item of satbTopItems) {
            appendAnnotationText(item.group, item.x, baselineY, item.label, noteAnnotation);
          }
        }

        if (satbBottomItems.length > 0) {
          const maxBottomY = Math.max(...satbBottomItems.map((a) => a.noteBottomY));
          const baselineY = Math.max(rowBassBottomLineY + 24, maxBottomY + 14);
          for (const item of satbBottomItems) {
            appendAnnotationText(item.group, item.x, baselineY, item.label, noteAnnotation, {
              color: '#64748b',
            });
          }
        }
      }
      // 建立本行之跨小節連續平順軌跡（直接銜接同行每一小節音符，消除小節線前停頓與跳躍）
      const rowTrackPoints: Array<{ unit: number; x: number }> = [];
      let rowTrackTopY = trebleY;
      let rowTrackBottomY = trebleY + 80;
      for (let col = 0; col < measuresInThisRow; col += 1) {
        const mIdx = startMeasureIdx + col;
        const mLayout = measureLayoutMapRef.current.get(mIdx);
        if (!mLayout) continue;
        rowTrackTopY = mLayout.topY;
        rowTrackBottomY = mLayout.bottomY;
        const measureBaseUnit = mIdx * score.unitsPerMeasure;
        for (const anc of mLayout.eventAnchors) {
          rowTrackPoints.push({
            unit: measureBaseUnit + anc.unitInMeasure,
            x: anc.x,
          });
        }
        // 僅在該行最後一小節補上行尾小節線終點；中間小節直接平順流向下一小節第 1 顆音符！
        if (col === measuresInThisRow - 1) {
          rowTrackPoints.push({
            unit: measureBaseUnit + score.unitsPerMeasure,
            x: mLayout.noteEndX,
          });
        }
      }
      const builtTrack = buildRowSmoothTrack(
        row,
        rowTrackTopY,
        rowTrackBottomY,
        rowTrackPoints
      );
      if (builtTrack) {
        rowTrackMapRef.current.set(row, builtTrack);
      }
    }

    // 在 VexFlow SVG 頂層預留評分錯誤標記（如漏唱紅叉 ✕）專用群組
    if (vexSvgRef.current) {
      const marksGroup = document.createElementNS(SVG_NS, 'g');
      marksGroup.setAttribute('class', 'vf-assessment-marks pointer-events-none');
      marksGroup.setAttribute('data-assessment-marks', 'true');
      vexSvgRef.current.appendChild(marksGroup);
      assessmentMarksGroupRef.current = marksGroup;
    }

    setSvgDimensions({ width: svgWidth, height: svgHeight });

    if (isSingleLine) {
      onMeasureBoundsChangeRef.current?.(
        collectedMeasureBounds,
        svgWidth,
        svgHeight
      );
    }
  }, [
    score,
    logicalWidth,
    measuresPerRow,
    noteAnnotation,
    showMeasureNumbers,
    showHarmonyHints,
    isSingleLine,
    singleLineMeasureWidths,
  ]);

  // 輕量更新 Effect A：依 cursorMode（每拍移動 / 每音符移動 / 關閉）即時計算游標、音符高亮與消失小節
  useEffect(() => {
    for (const oldId of prevHighlightedIdsRef.current) {
      const oldEl = noteElementMapRef.current.get(oldId);
      oldEl?.classList.remove('vf-active-note');
    }
    prevHighlightedIdsRef.current = [];

    if (cursor) {
      // 僅在非預備拍停靠狀態且游標開啟時高亮當前音符
      if (!cursor.isStandby && cursorMode !== 'off') {
        for (const activeId of cursor.activeEventIds) {
          const el = noteElementMapRef.current.get(activeId);
          el?.classList.add('vf-active-note');
        }
        prevHighlightedIdsRef.current = [...cursor.activeEventIds];
      }

      if (cursorMode === 'off') {
        setCursorCoords(null);
      } else if (cursor.isStandby) {
        // 預備拍期間停靠於第 1 小節左緣（比照 SRF 影片效果）
        const firstLayout = measureLayoutMapRef.current.get(0);
        setCursorCoords(
          firstLayout
            ? {
                x: Math.max(4, firstLayout.staveLeftX - 8),
                topY: firstLayout.topY,
                bottomY: firstLayout.bottomY,
                measureIndex: 0,
                isStandby: true,
              }
            : null
        );
      } else if (cursorMode === 'note') {
        // 模式一：每音符移動（On Each Note）— 嚴格鎖定在當前發聲／休止事件 X 座標
        const exactAnchor = cursorMapRef.current.get(cursor.globalUnit);
        if (exactAnchor) {
          setCursorCoords(exactAnchor);
        } else {
          // 長音跨拍途中保持停駐在該長音之起始音符座標
          const layout = measureLayoutMapRef.current.get(cursor.measureIndex);
          if (layout && layout.eventAnchors.length > 0) {
            let holding = layout.eventAnchors[0];
            for (const anc of layout.eventAnchors) {
              if (anc.unitInMeasure <= cursor.unitInMeasure) {
                holding = anc;
              } else {
                break;
              }
            }
            setCursorCoords({
              x: holding.x,
              topY: layout.topY,
              bottomY: layout.bottomY,
              measureIndex: cursor.measureIndex,
            });
          }
        }
      } else if (cursorMode === 'beat_smooth') {
        // 模式二（平順）：以整行單調三次樣條計算初始／換行位置；同行播放中由 60fps rAF 獨佔推進，避免與離散事件搶寫造成回彈
        const layout = measureLayoutMapRef.current.get(cursor.measureIndex);
        if (layout) {
          const rowTrack = rowTrackMapRef.current.get(layout.rowIndex);
          const resolvedX = rowTrack
            ? evaluateRowSmoothX(rowTrack, cursor.globalUnit)
            : interpolateXInMeasure(layout, cursor.unitInMeasure, score.unitsPerMeasure);
          setCursorCoords((prev) => {
            if (
              prev &&
              !prev.isStandby &&
              prev.topY === layout.topY &&
              prev.bottomY === layout.bottomY &&
              (playbackStatus === 'playing' || playbackStatus === 'count-in')
            ) {
              return prev;
            }
            smoothXRef.current = resolvedX;
            return {
              x: resolvedX,
              topY: layout.topY,
              bottomY: layout.bottomY,
              measureIndex: cursor.measureIndex,
            };
          });
        }
      } else {
        // 模式三：每拍定格（Beat Step）— 依大拍拍點陣列定位（5/8 與 7/8 依 beatGrouping 不等長拍群起點跳動）
        const mainBeatUnits = getMainBeatUnitsInMeasure(
          score.config.timeSignature,
          score.beatGrouping
        );
        let targetUnit = mainBeatUnits[0] ?? 0;
        for (const beatUnit of mainBeatUnits) {
          if (beatUnit <= cursor.unitInMeasure) {
            targetUnit = beatUnit;
          } else {
            break;
          }
        }
        const layout = measureLayoutMapRef.current.get(cursor.measureIndex);

        if (layout) {
          const resolvedX = interpolateXInMeasure(
            layout,
            targetUnit,
            score.unitsPerMeasure
          );
          smoothXRef.current = null;
          setCursorCoords({
            x: resolvedX,
            topY: layout.topY,
            bottomY: layout.bottomY,
            measureIndex: cursor.measureIndex,
          });
        }
      }
    } else {
      smoothXRef.current = null;
      setCursorCoords(null);
    }

    measureGroupMapRef.current.forEach((groups, measureIdx) => {
      const shouldFade =
        disappearingMeasures &&
        cursor !== null &&
        !cursor.isStandby &&
        measureIdx < cursor.measureIndex;
      for (const group of groups) {
        if (shouldFade) {
          group.classList.add('vf-measure-faded');
          group.style.opacity = '0.05';
        } else {
          group.classList.remove('vf-measure-faded');
          group.style.opacity = '1';
        }
      }
    });
  }, [cursor, cursorMode, playbackStatus, disappearingMeasures, score, logicalWidth, measuresPerRow, noteAnnotation, showMeasureNumbers, showHarmonyHints]);

  // 輕量更新 Effect B：SATB 四聲部視覺聚焦與靜音淡化
  useEffect(() => {
    if (!score.isSatb || !satbMixer) return;

    const parts: VocalPartId[] = ['soprano', 'alto', 'tenor', 'bass'];
    for (const part of parts) {
      const els = voiceElementsMapRef.current.get(part) ?? [];
      const isMuted = satbMixer.mutedParts[part];
      const isFocused = satbMixer.focusedPart === part;
      const isDimmedByOtherFocus =
        satbMixer.focusedPart !== null && satbMixer.focusedPart !== part;

      for (const el of els) {
        el.classList.toggle('vf-focused-voice', isFocused);
        el.classList.toggle('vf-muted-voice', isMuted);
        el.classList.toggle('vf-dimmed-voice', !isMuted && isDimmedByOtherFocus);
      }
    }
  }, [score, satbMixer, logicalWidth, measuresPerRow, noteAnnotation, showMeasureNumbers, showHarmonyHints]);

  // 輕量更新 Effect C：每拍平順模式（beat_smooth）60fps 連續插值滑動（直接對齊 Tone.Transport.ticks，零 React 重繪）
  useEffect(() => {
    if (cursorMode !== 'beat_smooth') return;
    if (playbackStatus !== 'playing' && playbackStatus !== 'count-in') return;

    const player = getScoreAudioPlayer();
    let rafId = 0;

    const tick = () => {
      const continuousUnit = player.getContinuousGlobalUnit();
      const svgEl = cursorSvgRef.current;
      const groupEl = cursorGroupRef.current;
      const lineEl = cursorLineRef.current;
      const dotEl = cursorDotRef.current;

      if (continuousUnit !== null && groupEl && lineEl) {
        if (continuousUnit < 0) {
          // 預備拍期間停靠於第 1 小節左緣
          const firstLayout = measureLayoutMapRef.current.get(0);
          if (firstLayout) {
            const standbyX = Math.max(4, firstLayout.staveLeftX - 8);
            smoothXRef.current = standbyX;
            groupEl.setAttribute('transform', `translate(${standbyX.toFixed(2)}, 0)`);
            lineEl.setAttribute('y1', String(firstLayout.topY));
            lineEl.setAttribute('y2', String(firstLayout.bottomY));
            svgEl?.setAttribute('data-cursor-x', String(Math.round(standbyX)));
          }
        } else {
          const clampedGlobal = Math.min(continuousUnit, score.totalUnits - 0.001);
          const mIdx = Math.min(
            score.measures.length - 1,
            Math.floor(clampedGlobal / score.unitsPerMeasure)
          );
          const layout = measureLayoutMapRef.current.get(mIdx);

          if (layout) {
            const rowTrack = rowTrackMapRef.current.get(layout.rowIndex);
            const smoothX = rowTrack
              ? evaluateRowSmoothX(rowTrack, clampedGlobal)
              : interpolateXInMeasure(
                  layout,
                  clampedGlobal - mIdx * score.unitsPerMeasure,
                  score.unitsPerMeasure
                );
            smoothXRef.current = smoothX;
            groupEl.setAttribute('transform', `translate(${smoothX.toFixed(2)}, 0)`);
            lineEl.setAttribute('y1', String(layout.topY));
            lineEl.setAttribute('y2', String(layout.bottomY));
            if (dotEl) {
              dotEl.setAttribute('cy', String(layout.topY));
            }
            svgEl?.setAttribute('data-cursor-x', String(Math.round(smoothX)));
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [cursorMode, playbackStatus, score, logicalWidth, measuresPerRow, noteAnnotation]);

  // 輕量更新 Effect D：點擊音符試聽高亮回饋（翡翠綠短暫閃亮）
  useEffect(() => {
    if (prevPreviewIdRef.current) {
      noteElementMapRef.current
        .get(prevPreviewIdRef.current)
        ?.classList.remove('vf-preview-note');
    }
    if (previewedEventId) {
      noteElementMapRef.current
        .get(previewedEventId)
        ?.classList.add('vf-preview-note');
    }
    prevPreviewIdRef.current = previewedEventId;
  }, [previewedEventId, score, logicalWidth, measuresPerRow, noteAnnotation, showMeasureNumbers, showHarmonyHints]);

  // 輕量更新 Effect E：視唱自動評分音符著色與漏唱（missing）紅色叉號 ✕ 繪製（切換嚴格度零重建）
  useEffect(() => {
    // 1. 先清除所有既有評分著色 class 與紅叉標記
    noteElementMapRef.current.forEach((el) => {
      for (const cls of ALL_ASSESSMENT_CSS_CLASSES) {
        el.classList.remove(cls);
      }
      el.removeAttribute('data-assessment-verdict');
    });

    const marksGroup = assessmentMarksGroupRef.current;
    if (marksGroup) {
      marksGroup.innerHTML = '';
    }

    if (!assessmentResult) {
      setNoteTooltip(null);
      return;
    }

    for (const nr of assessmentResult.noteResults) {
      const el = noteElementMapRef.current.get(nr.noteId);
      if (!el) continue;

      const cssClass = VERDICT_CSS_CLASSES[nr.verdict];
      el.classList.add(cssClass);
      el.setAttribute('data-assessment-verdict', nr.verdict);

      // 漏唱（missing）於該音符正上方繪製醒目紅色叉號 ✕（SVG 向量繪製，跨平台無缺字）
      if (nr.verdict === 'missing' && marksGroup && el instanceof SVGGraphicsElement) {
        try {
          const bbox = el.getBBox();
          const cx = bbox.x + bbox.width / 2;
          const cy = Math.max(12, bbox.y - 11);
          const half = 4.6;

          const markG = document.createElementNS(SVG_NS, 'g');
          markG.setAttribute('data-missing-mark-for', nr.noteId);

          const bg = document.createElementNS(SVG_NS, 'circle');
          bg.setAttribute('cx', cx.toFixed(1));
          bg.setAttribute('cy', cy.toFixed(1));
          bg.setAttribute('r', '7.2');
          bg.setAttribute('fill', '#ffffff');
          bg.setAttribute('fill-opacity', '0.9');
          bg.setAttribute('stroke', '#fecdd3');
          bg.setAttribute('stroke-width', '1');
          markG.appendChild(bg);

          const line1 = document.createElementNS(SVG_NS, 'line');
          line1.setAttribute('x1', (cx - half).toFixed(1));
          line1.setAttribute('y1', (cy - half).toFixed(1));
          line1.setAttribute('x2', (cx + half).toFixed(1));
          line1.setAttribute('y2', (cy + half).toFixed(1));
          line1.setAttribute('stroke', '#dc2626');
          line1.setAttribute('stroke-width', '2.1');
          line1.setAttribute('stroke-linecap', 'round');
          markG.appendChild(line1);

          const line2 = document.createElementNS(SVG_NS, 'line');
          line2.setAttribute('x1', (cx + half).toFixed(1));
          line2.setAttribute('y1', (cy - half).toFixed(1));
          line2.setAttribute('x2', (cx - half).toFixed(1));
          line2.setAttribute('y2', (cy + half).toFixed(1));
          line2.setAttribute('stroke', '#dc2626');
          line2.setAttribute('stroke-width', '2.1');
          line2.setAttribute('stroke-linecap', 'round');
          markG.appendChild(line2);

          marksGroup.appendChild(markG);
        } catch {
          // 忽略尚未掛載完成導致 getBBox 例外
        }
      }
    }
  }, [
    assessmentResult,
    score,
    logicalWidth,
    measuresPerRow,
    noteAnnotation,
    showMeasureNumbers,
    showHarmonyHints,
    isSingleLine,
  ]);

  // 輕量更新 Effect F：結果頁重播錄音時由 externalPlayheadSec 驅動多行五線譜游標同步滑動
  useEffect(() => {
    if (hideInternalCursor) return;
    if (
      externalPlayheadSec === null ||
      externalPlayheadSec === undefined ||
      !externalMeasureDurationSec ||
      externalMeasureDurationSec <= 0
    ) {
      return;
    }

    const totalMeasures = score.measures.length;
    const continuousMeasure = Math.max(
      0,
      Math.min(totalMeasures - 0.0001, externalPlayheadSec / externalMeasureDurationSec)
    );
    const mIdx = Math.min(totalMeasures - 1, Math.floor(continuousMeasure));
    const unitInMeasure = (continuousMeasure - mIdx) * score.unitsPerMeasure;
    const globalUnit = mIdx * score.unitsPerMeasure + unitInMeasure;
    const layout = measureLayoutMapRef.current.get(mIdx);
    if (!layout) return;

    const rowTrack = rowTrackMapRef.current.get(layout.rowIndex);
    const resolvedX = rowTrack
      ? evaluateRowSmoothX(rowTrack, globalUnit)
      : interpolateXInMeasure(layout, unitInMeasure, score.unitsPerMeasure);

    setCursorCoords({
      x: resolvedX,
      topY: layout.topY,
      bottomY: layout.bottomY,
      measureIndex: mIdx,
    });
  }, [
    externalPlayheadSec,
    externalMeasureDurationSec,
    hideInternalCursor,
    score,
    logicalWidth,
    measuresPerRow,
  ]);

  // 釘選中的觸控單音診斷浮層／底部資訊條：點擊任意空白處或按 Escape 關閉
  const isTooltipPinned = noteTooltip?.pinned ?? false;
  useEffect(() => {
    if (!isTooltipPinned) return;

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (
        target.closest('[data-event-id]') ||
        target.closest('[data-testid="score-note-diagnostic-tooltip"]') ||
        target.closest('[data-testid="score-note-diagnostic-sheet"]')
      ) {
        return;
      }
      setNoteTooltip(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNoteTooltip(null);
      }
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isTooltipPinned]);

  const resolveTooltipForElement = (
    noteGroup: Element,
    pinned: boolean
  ): NoteTooltipState | null => {
    if (!assessmentResult || noteAssessmentMap.size === 0) return null;
    const eventId = noteGroup.getAttribute('data-event-id');
    if (!eventId) return null;
    const assessment = noteAssessmentMap.get(eventId);
    if (!assessment) return null;

    const hostEl = scoreHostRef.current;
    if (!hostEl) return null;
    const hostRect = hostEl.getBoundingClientRect();
    const noteRect = noteGroup.getBoundingClientRect();

    const found = eventDataMapRef.current.get(eventId);
    const targetPitch =
      found && found.event.pitches.length > 0
        ? found.event.pitches[found.event.pitches.length - 1]
        : null;
    const pitchLabel = targetPitch
      ? `${targetPitch.step}${formatAccidentalGlyph(targetPitch.accidental)}${targetPitch.octave}`
      : undefined;

    return {
      noteId: eventId,
      xPx: noteRect.left - hostRect.left + noteRect.width / 2,
      yPx: Math.max(8, noteRect.top - hostRect.top - 8),
      noteBottomYPx: noteRect.bottom - hostRect.top + 8,
      pinned,
      summary: formatNoteAssessmentTooltip(assessment, pitchLabel),
    };
  };

  // 滑鼠懸停已評分音符時顯示單音診斷 Tooltip（僅限實體滑鼠，避免干擾觸控點擊與釘選）
  const handleSvgPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !assessmentResult) return;
    const target = e.target as Element | null;
    const noteGroup = target?.closest('[data-event-id]');
    if (!noteGroup) {
      if (noteTooltip && !noteTooltip.pinned) setNoteTooltip(null);
      return;
    }
    const eventId = noteGroup.getAttribute('data-event-id');
    if (eventId && noteTooltip?.noteId === eventId) return;
    const next = resolveTooltipForElement(noteGroup, false);
    if (next) {
      setNoteTooltip(next);
    }
  };

  const handleSvgPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    setNoteTooltip((prev) => (prev?.pinned ? prev : null));
  };

  // 事件委派：點擊任意非休止音符即時試聽音高；評分模式下點擊釘選單音診斷浮層／底部條，點擊空白處關閉
  const handleSvgClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element | null;
    const noteGroup = target?.closest('[data-event-id]');
    if (!noteGroup) {
      if (noteTooltip) setNoteTooltip(null);
      return;
    }

    if (assessmentResult) {
      const nextTooltip = resolveTooltipForElement(noteGroup, true);
      setNoteTooltip(nextTooltip);
    }

    if (!onNoteClick) return;
    const eventId = noteGroup.getAttribute('data-event-id');
    if (!eventId) return;
    const found = eventDataMapRef.current.get(eventId);
    if (found && !found.event.isRest && found.event.pitches.length > 0) {
      onNoteClick(found.event, found.voiceId);
    }
  };

  const scaledWidth = isSingleLine
    ? svgDimensions.width
    : Math.min(availableWidth, Math.round(svgDimensions.width * scaleFactor));
  const scaledHeight = isSingleLine
    ? svgDimensions.height
    : Math.round(
        svgDimensions.height * (scaledWidth / Math.max(1, svgDimensions.width))
      );

  // 即時同步 VexFlow SVG 向量縮放尺寸（多行模式永遠 <= availableWidth；單行模式維持 1:1 實際像素寬度）
  useEffect(() => {
    const svg = vexSvgRef.current;
    if (!svg) return;
    svg.setAttribute('width', String(scaledWidth));
    svg.setAttribute('height', String(scaledHeight));
    svg.style.width = `${scaledWidth}px`;
    svg.style.height = `${scaledHeight}px`;
  }, [
    scaledWidth,
    scaledHeight,
    score,
    logicalWidth,
    measuresPerRow,
    noteAnnotation,
    showMeasureNumbers,
    showHarmonyHints,
    isSingleLine,
  ]);

  const hasExternalPlayhead =
    externalPlayheadSec !== null && externalPlayheadSec !== undefined;
  const showOverlayLine = useMemo(
    () =>
      !hideInternalCursor &&
      (hasExternalPlayhead || cursorMode !== 'off') &&
      cursorCoords !== null,
    [hideInternalCursor, hasExternalPlayhead, cursorMode, cursorCoords]
  );

  // 比照 SRF 參考影片採用高對比鮮紅豎線（預備拍停靠時柔和半透明提示）
  const cursorStrokeColor = cursorCoords?.isStandby ? '#ef4444' : '#dc2626';
  const renderedCursorX =
    !hasExternalPlayhead &&
    cursorMode === 'beat_smooth' &&
    (playbackStatus === 'playing' || playbackStatus === 'count-in') &&
    smoothXRef.current !== null &&
    !cursorCoords?.isStandby
      ? smoothXRef.current
      : cursorCoords?.x ?? 0;

  return (
    <div
      ref={wrapperRef}
      className={
        isSingleLine ? 'relative overflow-visible' : 'relative w-full overflow-x-hidden'
      }
    >
      <div
        ref={scoreHostRef}
        className={isSingleLine ? 'relative' : 'relative mx-auto'}
        data-score-zoom={zoom}
        data-layout-mode={layoutMode}
        data-measures-per-row={measuresPerRow}
        style={{ width: scaledWidth, height: scaledHeight }}
      >
        {/* VexFlow SVG 容器（支援點擊任意音符即時試聽音高與無損向量縮放） */}
        <div
          ref={svgContainerRef}
          onClick={handleSvgClick}
          onPointerMove={handleSvgPointerMove}
          onPointerLeave={handleSvgPointerLeave}
          className="score-svg-host select-none"
          aria-label="五線譜視奏樂譜（點擊音符可試聽音高）"
        />

        {/* 桌機／平板浮動單音診斷 Tooltip（懸停或點擊顯示；貼近頂部自動改顯示於音符下方） */}
        {noteTooltip && (
          <div
            role="tooltip"
            data-testid="score-note-diagnostic-tooltip"
            className={`absolute z-30 hidden -translate-x-1/2 rounded-xl border border-slate-700/80 bg-slate-900/95 px-3 py-1.5 text-xs text-white shadow-lg backdrop-blur-xs sm:block ${
              noteTooltip.pinned ? 'pointer-events-auto' : 'pointer-events-none'
            } ${noteTooltip.yPx < 44 ? 'translate-y-0' : '-translate-y-full'}`}
            style={{
              left: Math.max(
                130,
                Math.min(Math.max(130, scaledWidth - 130), noteTooltip.xPx)
              ),
              top: noteTooltip.yPx < 44 ? noteTooltip.noteBottomYPx : noteTooltip.yPx,
              maxWidth: Math.min(340, Math.max(220, scaledWidth - 16)),
            }}
          >
            <div className="flex items-center gap-2 font-semibold">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${TOOLTIP_DOT_CLASSES[noteTooltip.summary.verdict]}`}
              />
              <span className="leading-snug">{noteTooltip.summary.headline}</span>
              {noteTooltip.pinned && (
                <button
                  type="button"
                  aria-label="關閉單音診斷"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setNoteTooltip(null);
                  }}
                  className="ml-0.5 rounded-md p-0.5 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 行動端觸控友善底部單音診斷資訊條（不依賴 Hover、絕不被捲動容器或手指遮擋，點空白處或 ✕ 關閉） */}
        {noteTooltip && (
          <div
            role="status"
            data-testid="score-note-diagnostic-sheet"
            className="fixed inset-x-3 bottom-3 z-50 mb-[env(safe-area-inset-bottom)] rounded-2xl border border-slate-700/90 bg-slate-900/95 px-4 py-3 text-white shadow-xl backdrop-blur-md sm:hidden"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${TOOLTIP_DOT_CLASSES[noteTooltip.summary.verdict]}`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold leading-snug text-white">
                    {noteTooltip.summary.headline}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-300">
                    點擊空白處或關閉鈕即可收合
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉單音診斷"
                onClick={(ev) => {
                  ev.stopPropagation();
                  setNoteTooltip(null);
                }}
                className="shrink-0 rounded-lg bg-slate-800 p-1.5 text-slate-200 transition-colors active:bg-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* 獨立疊加的輕量 SVG 游標層（與五線譜共用 viewBox，縮放時 100% 像素對齊） */}
        {showOverlayLine && cursorCoords && (
          <svg
            ref={cursorSvgRef}
            className="pointer-events-none absolute inset-0"
            width={scaledWidth}
            height={scaledHeight}
            viewBox={`0 0 ${svgDimensions.width} ${svgDimensions.height}`}
            preserveAspectRatio="xMinYMin meet"
            data-cursor-mode={cursorMode}
            data-cursor-x={Math.round(renderedCursorX)}
            aria-hidden="true"
          >
            <g ref={cursorGroupRef} transform={`translate(${renderedCursorX}, 0)`}>
              <line
                ref={cursorLineRef}
                x1={0}
                y1={cursorCoords.topY}
                x2={0}
                y2={cursorCoords.bottomY}
                stroke={cursorStrokeColor}
                strokeWidth={cursorCoords.isStandby ? 2 : 2.5}
                strokeLinecap="round"
                opacity={cursorCoords.isStandby ? 0.55 : 0.85}
              />
              {!cursorCoords.isStandby && (
                <circle
                  ref={cursorDotRef}
                  cx={0}
                  cy={cursorCoords.topY}
                  r={3.5}
                  fill={cursorStrokeColor}
                  opacity={0.95}
                />
              )}
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}
