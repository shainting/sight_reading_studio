'use client';

/**
 * 練習狀態、視奏挑戰倒數與預備拍視覺指示橫幅
 */

import React from 'react';
import { CheckCircle2, Play, SkipForward, Timer, X } from 'lucide-react';
import { TIME_SIGNATURES } from '@/engine/musicTheory';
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
    disappearingMeasures,
  } = usePracticeStore();

  if (!currentScore) return null;

  const tsSpec = TIME_SIGNATURES[currentScore.config.timeSignature];
  const accentSet = new Set(tsSpec.accentClickIndices);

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
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-lg font-extrabold text-white shadow-sm">
              {studyRemainingSec}
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
                <Timer className="h-4 w-4 text-amber-600" />
                視奏挑戰 · 讀譜倒數 {studyRemainingSec} 秒
              </div>
              <p className="text-xs text-amber-800">
                請先瀏覽調號、拍號與音型，倒數歸零將自動進入預備拍開彈
                {disappearingMeasures ? '（已開啟消失小節）' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSkipCountdownAndPlay}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
            >
              <Play className="h-3.5 w-3.5" />
              立即開彈
            </button>
            <button
              type="button"
              onClick={onCancelChallenge}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
              取消挑戰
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
    const totalBeats = countInBeat?.total ?? tsSpec.metronomeClicksPerMeasure;
    const activeBeat = countInBeat?.beat ?? 0;

    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-5 py-3 shadow-sm"
      >
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-2.5 w-2.5 animate-ping rounded-full bg-blue-600" />
          <span className="text-sm font-bold text-blue-950">
            預備拍 Count-in（準備進拍）
          </span>
        </div>

        <div className="flex items-center gap-2">
          {Array.from({ length: totalBeats }).map((_, idx) => {
            const beatNum = idx + 1;
            const isCurrent = beatNum === activeBeat;
            const isPassed = beatNum < activeBeat;
            const isAccent = accentSet.has(idx);

            return (
              <div
                key={beatNum}
                className={`flex h-9 w-9 items-center justify-center rounded-full font-mono text-sm font-extrabold transition-all ${
                  isCurrent
                    ? isAccent
                      ? 'scale-110 bg-blue-600 text-white shadow-md ring-4 ring-blue-200'
                      : 'scale-105 bg-blue-500 text-white shadow-sm ring-2 ring-blue-200'
                    : isPassed
                      ? 'bg-blue-200 text-blue-800'
                      : 'bg-white text-slate-400 ring-1 ring-blue-200'
                }`}
              >
                {beatNum}
              </div>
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
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 shadow-sm"
      >
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          <div>
            <div className="text-sm font-bold text-emerald-950">
              本題視奏挑戰完成！
            </div>
            <p className="text-xs text-emerald-800">
              可按 <kbd className="rounded bg-emerald-200/70 px-1 font-mono">N</kbd>{' '}
              立即挑戰下一題，或按{' '}
              <kbd className="rounded bg-emerald-200/70 px-1 font-mono">R</kbd>{' '}
              再聽一次本題檢核。
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onNextScore}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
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
      <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 shadow-xs">
        <div className="flex items-center gap-2 font-semibold text-blue-700">
          <span className="h-2 w-2 rounded-full bg-blue-600" />
          正在演奏：第 {cursor.measureIndex + 1} / {totalMeasures} 小節
          {disappearingMeasures && (
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-700">
              消失小節啟用中
            </span>
          )}
        </div>
        <div className="h-1.5 w-36 overflow-hidden rounded-full bg-slate-100 sm:w-48">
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
