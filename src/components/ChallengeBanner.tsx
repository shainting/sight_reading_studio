'use client';

/**
 * 練習狀態、視奏挑戰倒數與預備拍視覺指示橫幅
 */

import React from 'react';
import { CheckCircle2, Play, SkipForward, Timer, X } from 'lucide-react';
import { getCountInMeasures, getMetronomePattern } from '@/engine/musicTheory';
import { usePracticeStore } from '@/store/usePracticeStore';

export interface ChallengeBannerProps {
  onSkipCountdownAndPlay: () => void;
  onCancelChallenge: () => void;
  onNextScore: () => void;
}

export function ChallengeBanner({
  onSkipCountdownAndPlay,
  onCancelChallenge,
  onNextScore,
}: ChallengeBannerProps) {
  const {
    currentScore,
    challengeMode,
    challengePhase,
    studyDurationSec,
    studyRemainingSec,
    playbackStatus,
    countInBeat,
    cursor,
    subdivideMetronomeBeat,
    disappearingMeasures,
  } = usePracticeStore();

  if (!currentScore) return null;

  const metronomePattern = getMetronomePattern(
    currentScore.config.timeSignature,
    subdivideMetronomeBeat,
    currentScore.beatGrouping
  );
  const countInMeasures = getCountInMeasures(currentScore.config.timeSignature);
  const accentSet = new Set(metronomePattern.accentClickIndices);

  // 1. 視奏挑戰倒數讀譜階段
  if (challengeMode && challengePhase === 'studying') {
    const progressPercent = Math.max(
      0,
      Math.min(100, (studyRemainingSec / Math.max(1, studyDurationSec)) * 100)
    );

    return (
      <div
        role="status"
        className="overflow-hidden rounded-2xl border border-amber-200 bg-amber-50 shadow-sm"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-sm font-extrabold text-white shadow-sm sm:h-10 sm:w-10 sm:text-lg">
              {studyRemainingSec}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate text-xs font-bold text-amber-950 sm:text-sm">
                <Timer className="h-3.5 w-3.5 shrink-0 text-amber-600 sm:h-4 sm:w-4" />
                <span>
                  視奏挑戰 · 倒數 {studyRemainingSec} 秒
                </span>
              </div>
              <p className="hidden truncate text-xs text-amber-800 sm:block">
                請先瀏覽調號、拍號與音型，倒數歸零將自動進入預備拍開彈
                {disappearingMeasures ? '（已開啟消失小節）' : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onSkipCountdownAndPlay}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700 sm:gap-1.5 sm:px-3.5 sm:py-2"
            >
              <Play className="h-3.5 w-3.5" />
              <span>立即開彈</span>
            </button>
            <button
              type="button"
              onClick={onCancelChallenge}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 sm:px-3 sm:py-2"
            >
              <X className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">取消挑戰</span>
            </button>
          </div>
        </div>
        <div className="h-1.5 w-full bg-amber-200/70">
          <div
            className="h-full bg-amber-500 transition-all duration-1000 ease-linear"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    );
  }

  // 2. 預備拍（Count-in）視覺節拍燈
  if (playbackStatus === 'count-in') {
    const clicksPerMeasure = metronomePattern.clicksPerMeasure;
    const totalBeats = countInBeat?.total ?? clicksPerMeasure * countInMeasures;
    const activeBeat = countInBeat?.beat ?? 0;
    const showSingleMeasureView = countInMeasures > 1 && totalBeats > 6;
    const currentCountInMeasure =
      activeBeat > 0
        ? Math.min(countInMeasures, Math.ceil(activeBeat / clicksPerMeasure))
        : 1;
    const displayedCount = showSingleMeasureView ? clicksPerMeasure : totalBeats;
    const displayedActive = showSingleMeasureView
      ? activeBeat > 0
        ? ((activeBeat - 1) % clicksPerMeasure) + 1
        : 0
      : activeBeat;
    const isDenseSingleMeasure = displayedCount > 6;

    return (
      <div
        role="status"
        data-testid="count-in-banner"
        className="flex items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-3 py-2 shadow-sm sm:gap-3 sm:px-5 sm:py-3"
      >
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <span className="inline-flex h-2.5 w-2.5 shrink-0 animate-ping rounded-full bg-blue-600" />
          <span className="truncate text-xs font-bold text-blue-950 sm:text-sm">
            預備拍
            <span className="hidden sm:inline">
              {countInMeasures > 1
                ? ' Count-in（2 小節）'
                : ' Count-in（準備進拍）'}
            </span>
          </span>
          {showSingleMeasureView && countInMeasures > 1 && (
            <span
              data-testid="count-in-measure-badge"
              className="shrink-0 rounded-md bg-blue-100 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-800"
            >
              第 {currentCountInMeasure} / {countInMeasures} 小節
            </span>
          )}
        </div>

        {/* 極多拍點（如 9/8、12/8 細分）於手機端顯示簡潔計數徽章，桌機端顯示緊湊全拍點燈 */}
        {isDenseSingleMeasure && (
          <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
            <span className="rounded-full bg-blue-600 px-3 py-1 font-mono text-xs font-extrabold text-white shadow-xs">
              {displayedActive > 0 ? displayedActive : 1} / {displayedCount}
            </span>
          </div>
        )}

        <div
          className={`shrink-0 items-center ${
            isDenseSingleMeasure
              ? 'hidden gap-1 sm:flex sm:gap-1.5'
              : 'flex gap-1.5 sm:gap-2'
          }`}
        >
          {Array.from({ length: displayedCount }).map((_, idx) => {
            const stepNum = idx + 1;
            const beatInMeasure = (idx % clicksPerMeasure) + 1;
            const isCurrent = stepNum === displayedActive;
            const isPassed = stepNum < displayedActive;
            const isAccent = accentSet.has(idx % clicksPerMeasure);
            const showBarDivider =
              !showSingleMeasureView &&
              countInMeasures > 1 &&
              idx > 0 &&
              idx % clicksPerMeasure === 0;

            return (
              <React.Fragment key={stepNum}>
                {showBarDivider && (
                  <span
                    aria-hidden="true"
                    className="mx-0.5 h-5 w-px bg-blue-300/90"
                  />
                )}
                <div
                  data-testid={`count-in-beat-${stepNum}`}
                  className={`flex items-center justify-center rounded-full font-mono font-extrabold transition-all ${
                    isDenseSingleMeasure
                      ? 'h-7 w-7 text-xs'
                      : 'h-7 w-7 text-xs sm:h-9 sm:w-9 sm:text-sm'
                  } ${
                    isCurrent
                      ? isAccent
                        ? 'scale-110 bg-blue-600 text-white shadow-md ring-4 ring-blue-200'
                        : 'scale-105 bg-blue-500 text-white shadow-sm ring-2 ring-blue-200'
                      : isPassed
                        ? 'bg-blue-200 text-blue-800'
                        : 'bg-white text-slate-400 ring-1 ring-blue-200'
                  }`}
                >
                  {beatInMeasure}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
  }

  // 3. 挑戰完成提示
  if (challengeMode && challengePhase === 'completed') {
    return (
      <div
        role="status"
        className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 shadow-sm sm:gap-3 sm:px-4 sm:py-3"
      >
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-emerald-950 sm:text-sm">
              本題視奏挑戰完成！
            </div>
            <p className="hidden text-xs text-emerald-800 sm:block">
              可按 <kbd className="rounded bg-emerald-200/70 px-1 font-mono">N</kbd>{' '}
              立即挑戰下一題，或按{' '}
              <kbd className="rounded bg-emerald-200/70 px-1 font-mono">Space</kbd>{' '}
              再聽一次本題檢核。
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onNextScore}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 sm:px-3.5 sm:py-2"
        >
          <SkipForward className="h-3.5 w-3.5" />
          挑戰下一題
        </button>
      </div>
    );
  }

  // 4. 播放中精簡小節進度提示列
  if (playbackStatus === 'playing' && cursor) {
    const totalMeasures = currentScore.measures.length;
    const progressPct = ((cursor.measureIndex + 1) / totalMeasures) * 100;

    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-xs sm:gap-4 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 font-semibold text-blue-700">
          <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
          <span className="truncate">
            正在演奏：第 {cursor.measureIndex + 1} / {totalMeasures} 小節
          </span>
          {disappearingMeasures && (
            <span className="hidden rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-700 sm:inline">
              消失小節啟用中
            </span>
          )}
        </div>
        <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-slate-100 sm:w-48">
          <div
            className="h-full rounded-full bg-blue-600 transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    );
  }

  return null;
}
