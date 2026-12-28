'use client';

/**
 * 視唱評分結果總覽面板（Results Dashboard）
 * 顯示於譜面上方，取代 Sprint 2 臨時除錯列，整合：
 * 1. 總分（scorePercent）與總音符題數
 * 2. 五維度彩色統計圖例（Correct / Wrong / Missing / Early or Late / Intonation error）
 * 3. 雙視圖切換（「五線譜視圖」⇄「音高曲線視圖 Piano Roll」）
 * 4. 即時純函式重算控制（Lenient / Moderate / Strict、允許八度等效、可折疊延遲校正微調）
 * 5. 結果頁操作鈕：重播我的錄音（僅人聲／人聲＋標準音高對照）、重試同一題、下一題
 */

import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Loader2,
  Music2,
  Play,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AssessmentResult,
  AssessmentStrictness,
} from '@/engine/assessmentTypes';
import type { RecordingPlaybackMode } from '@/engine/recordingPlayback';

export type AssessmentResultViewMode = 'score' | 'piano_roll';
export type CloudSyncState = 'idle' | 'saving' | 'saved' | 'error';

export interface AssessmentSummaryPanelProps {
  result: AssessmentResult;
  totalNotes: number;
  /** 自動演算法偵測到的原始硬體延遲（毫秒，供顯示參考與一鍵復原） */
  autoDetectedLatencyMs: number;
  strictness: AssessmentStrictness;
  onStrictnessChange: (next: AssessmentStrictness) => void;
  octaveTolerance: boolean;
  onOctaveToleranceChange: (enabled: boolean) => void;
  autoCalibrateLatency: boolean;
  onAutoCalibrateLatencyChange: (enabled: boolean) => void;
  manualLatencyMs: number;
  onManualLatencyMsChange: (ms: number) => void;
  /** 雙視圖切換狀態 */
  viewMode: AssessmentResultViewMode;
  onViewModeChange: (mode: AssessmentResultViewMode) => void;
  /** 錄音回放狀態與控制 */
  hasRecordedAudio: boolean;
  isPlayingRecording: boolean;
  playbackMode: RecordingPlaybackMode;
  onPlaybackModeChange: (mode: RecordingPlaybackMode) => void;
  onTogglePlayRecording: () => void;
  /** 結果頁流程操作 */
  onTryAgain: () => void;
  onNextScore: () => void;
  onShareScore?: () => void;
  onExitAssessment: () => void;
  /** 雲端自動同步狀態（僅已登入時顯示） */
  cloudSyncState?: CloudSyncState;
  isLoggedIn?: boolean;
}

const STRICTNESS_OPTIONS: ReadonlyArray<{
  id: AssessmentStrictness;
  label: string;
  hint: string;
}> = [
  { id: 'lenient', label: 'Lenient', hint: '寬鬆：±45¢ / 180ms' },
  { id: 'moderate', label: 'Moderate', hint: '標準：±35¢ / 120ms' },
  { id: 'strict', label: 'Strict', hint: '嚴格：±25¢ / 80ms' },
];

function formatScoreColor(scorePercent: number): string {
  if (scorePercent >= 85) return 'text-emerald-600';
  if (scorePercent >= 65) return 'text-amber-600';
  return 'text-rose-600';
}

function formatScoreRing(scorePercent: number): string {
  if (scorePercent >= 85) return 'border-emerald-200 bg-emerald-50/70';
  if (scorePercent >= 65) return 'border-amber-200 bg-amber-50/70';
  return 'border-rose-200 bg-rose-50/70';
}

export function AssessmentSummaryPanel({
  result,
  totalNotes,
  autoDetectedLatencyMs,
  strictness,
  onStrictnessChange,
  octaveTolerance,
  onOctaveToleranceChange,
  autoCalibrateLatency,
  onAutoCalibrateLatencyChange,
  manualLatencyMs,
  onManualLatencyMsChange,
  viewMode,
  onViewModeChange,
  hasRecordedAudio,
  isPlayingRecording,
  playbackMode,
  onPlaybackModeChange,
  onTogglePlayRecording,
  onTryAgain,
  onNextScore,
  onShareScore,
  onExitAssessment,
  cloudSyncState = 'idle',
  isLoggedIn = false,
}: AssessmentSummaryPanelProps) {
  const [isLatencyExpanded, setIsLatencyExpanded] = useState(false);

  const formattedScore = result.scorePercent.toFixed(1).replace(/\.0$/, '');
  const appliedLatencyMs = Math.round(result.estimatedLatencySec * 1000);
  const formattedAppliedLatency =
    appliedLatencyMs >= 0 ? `+${appliedLatencyMs} ms` : `${appliedLatencyMs} ms`;
  const formattedAutoLatency =
    autoDetectedLatencyMs >= 0
      ? `+${autoDetectedLatencyMs} ms`
      : `${autoDetectedLatencyMs} ms`;

  return (
    <section
      data-testid="assessment-summary-panel"
      aria-label="視唱自動評分結果總覽"
      className="mx-auto mb-3 w-full max-w-6xl rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* 上半部：總分 ＋ 五維度統計 ＋ 主要操作與雙視圖切換 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        {/* 左側：總分卡片 ＋ 五維度統計標籤 */}
        <div className="flex flex-wrap items-center gap-3.5">
          <div
            data-testid="assessment-score-badge"
            className={`flex items-baseline gap-1.5 rounded-xl border px-3.5 py-2 ${formatScoreRing(result.scorePercent)}`}
          >
            <span
              className={`font-mono text-2xl leading-none font-extrabold tracking-tight sm:text-3xl ${formatScoreColor(result.scorePercent)}`}
            >
              {formattedScore}%
            </span>
            <span className="text-xs font-semibold text-slate-500">
              / {totalNotes} 音
            </span>
          </div>

          {/* 五維度統計標籤（對應譜面與 Piano Roll 顏色圖例） */}
          <div
            data-testid="assessment-five-dimensions"
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            <span
              title="音準與節奏皆符合目前嚴格度標準"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 font-semibold text-emerald-800"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
              <span>Correct</span>
              <strong className="font-mono">{result.correct}</strong>
            </span>

            <span
              title="音高偏離超過音準偏差上限（唱錯音）"
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/80 px-2.5 py-1 font-semibold text-rose-800"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
              <span>Wrong</span>
              <strong className="font-mono">{result.wrong}</strong>
            </span>

            <span
              title="該音符區間內未偵測到足夠穩定人聲（譜面以灰音符＋紅 ✕ 標示）"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100/80 px-2.5 py-1 font-semibold text-slate-700"
            >
              <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-300/70 text-[10px] font-black text-rose-600">
                ✕
              </span>
              <span>Missing</span>
              <strong className="font-mono">{result.missing}</strong>
            </span>

            <span
              title="音準達標但起音搶拍或拖拍"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1 font-semibold text-amber-900"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              <span>Early or Late</span>
              <strong className="font-mono">{result.earlyOrLate}</strong>
            </span>

            <span
              title="音高些微偏高（Sharp）或偏低（Flat）"
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50/80 px-2.5 py-1 font-semibold text-orange-900"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-orange-500" />
              <span>Intonation error</span>
              <strong className="font-mono">{result.intonationError}</strong>
            </span>
          </div>
        </div>

        {/* 右側：結果頁操作鈕（重播錄音、重試、下一題、關閉） */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 重播我的錄音 ＋ 模式切換 */}
          <div className="inline-flex items-stretch rounded-xl border border-indigo-200 bg-indigo-50/50">
            <button
              type="button"
              disabled={!hasRecordedAudio}
              data-testid="play-recording-button"
              onClick={onTogglePlayRecording}
              title={
                !hasRecordedAudio
                  ? '無可用錄音檔'
                  : isPlayingRecording
                    ? '停止重播錄音'
                    : '重播剛才錄下的視唱（自動套用延遲校正同步游標）'
              }
              className={`inline-flex items-center gap-1.5 rounded-l-[11px] px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isPlayingRecording
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-indigo-600 text-white hover:bg-indigo-700'
              }`}
            >
              {isPlayingRecording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>停止重播</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>重播我的錄音</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!hasRecordedAudio}
              data-testid="toggle-playback-reference-button"
              onClick={() =>
                onPlaybackModeChange(
                  playbackMode === 'vocal' ? 'vocal_and_reference' : 'vocal'
                )
              }
              title="切換重播模式：僅人聲 / 人聲＋標準音高對照"
              className={`inline-flex items-center gap-1 rounded-r-[11px] border-l border-indigo-200 px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                playbackMode === 'vocal_and_reference'
                  ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200/70'
                  : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>
                {playbackMode === 'vocal_and_reference'
                  ? '人聲＋標準音高'
                  : '僅人聲'}
              </span>
            </button>
          </div>

          {/* 分享這題 */}
          {onShareScore && (
            <button
              type="button"
              data-testid="assessment-share-button"
              onClick={onShareScore}
              title="分享這題的樂譜與設定連結"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>分享這題</span>
            </button>
          )}

          {/* 重試同一題（保留相同 Seed 與樂譜） */}
          <button
            type="button"
            data-testid="assessment-try-again-button"
            onClick={onTryAgain}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重試同一題</span>
          </button>

          {/* 下一題 */}
          <button
            type="button"
            data-testid="assessment-next-score-button"
            onClick={onNextScore}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-slate-800"
          >
            <span>下一題</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onExitAssessment}
            aria-label="退出評分模式"
            title="退出視唱評分模式並清除結果"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 下半部：雙視圖切換 ＋ 即時重算控制（嚴格度／八度等效／可折疊延遲校正） */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 bg-slate-50/70 px-4 py-2 sm:px-5">
        {/* 雙視圖切換：五線譜視圖 ⇄ 音高曲線視圖 */}
        <div
          role="tablist"
          aria-label="評分檢視模式切換"
          className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'score'}
            data-testid="view-mode-score-btn"
            onClick={() => onViewModeChange('score')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
              viewMode === 'score'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Music2 className="h-3.5 w-3.5" />
            <span>五線譜視圖</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'piano_roll'}
            data-testid="view-mode-piano-roll-btn"
            onClick={() => onViewModeChange('piano_roll')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-bold transition-colors ${
              viewMode === 'piano_roll'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>音高曲線視圖（Piano Roll）</span>
          </button>
        </div>

        {/* 即時重算控制列 */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 雲端同步狀態提示（僅已登入時顯示） */}
          {isLoggedIn && cloudSyncState !== 'idle' && (
            <span
              data-testid="cloud-sync-badge"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
                cloudSyncState === 'saved'
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : cloudSyncState === 'saving'
                    ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                    : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
              }`}
            >
              {cloudSyncState === 'saving' ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>同步紀錄中…</span>
                </>
              ) : cloudSyncState === 'saved' ? (
                <>
                  <Cloud className="h-3 w-3" />
                  <Check className="h-3 w-3" />
                  <span>已同步雲端</span>
                </>
              ) : (
                <>
                  <CloudOff className="h-3 w-3" />
                  <span>雲端同步失敗</span>
                </>
              )}
            </span>
          )}

          {/* Lenient / Moderate / Strict 分段切換 */}
          <div
            role="group"
            aria-label="評分嚴格度切換"
            className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5"
          >
            {STRICTNESS_OPTIONS.map((opt) => {
              const active = strictness === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.hint}
                  data-testid={`strictness-btn-${opt.id}`}
                  onClick={() => onStrictnessChange(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    active
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* 允許八度等效開關 */}
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 select-none hover:bg-slate-50">
            <input
              type="checkbox"
              data-testid="octave-tolerance-toggle"
              checked={octaveTolerance}
              onChange={(e) => onOctaveToleranceChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-indigo-600"
            />
            <span>允許八度等效</span>
          </label>

          {/* 進階折疊選項：延遲校正資訊 */}
          <button
            type="button"
            aria-expanded={isLatencyExpanded}
            data-testid="latency-calibration-disclosure"
            onClick={() => setIsLatencyExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              isLatencyExpanded
                ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>延遲校正</span>
            <span className="font-mono font-bold text-indigo-700">
              {formattedAppliedLatency}
            </span>
            {isLatencyExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* 折疊展開區：延遲校正資訊與手動微調（同步更新純函式評分、五線譜、Piano Roll 與錄音回放） */}
      {isLatencyExpanded && (
        <div
          data-testid="latency-calibration-panel"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-indigo-50/35 px-4 py-2.5 text-xs sm:px-5"
        >
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700 select-none">
              <input
                type="checkbox"
                data-testid="auto-calibrate-latency-toggle"
                checked={autoCalibrateLatency}
                onChange={(e) => onAutoCalibrateLatencyChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-indigo-600"
              />
              <span>使用自動偵測延遲</span>
              <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                {formattedAutoLatency}
              </span>
            </label>

            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-600">手動微調：</span>
              <input
                type="range"
                aria-label="手動延遲校正（毫秒）"
                data-testid="manual-latency-slider"
                min={-150}
                max={350}
                step={5}
                value={autoCalibrateLatency ? appliedLatencyMs : manualLatencyMs}
                onChange={(e) => {
                  const nextMs = Number(e.target.value);
                  if (autoCalibrateLatency) {
                    onAutoCalibrateLatencyChange(false);
                  }
                  onManualLatencyMsChange(nextMs);
                }}
                className="h-1.5 w-36 cursor-pointer accent-indigo-600"
              />
              <span className="w-16 text-right font-mono font-bold text-slate-800">
                {formattedAppliedLatency}
              </span>
              {!autoCalibrateLatency && (
                <button
                  type="button"
                  onClick={() => {
                    onManualLatencyMsChange(autoDetectedLatencyMs);
                    onAutoCalibrateLatencyChange(true);
                  }}
                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  恢復自動
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            正值代表錄音硬體延遲（系統自動將音高與回放往左對齊，切換數值立即重算評分）
          </p>
        </div>
      )}
    </section>
  );
}
