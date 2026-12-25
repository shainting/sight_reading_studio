'use client';

/**
 * 三階段離線視唱分析進度彈窗（Auto-Assessment）
 * 依序呈現：
 * 1. Converting Audio（整理單聲道 PCM 音訊緩衝）
 * 2. Analyzing Sound（直接綁定 pitchWorker.ts 回報的 0% ~ 100% 真實進度）
 * 3. Preparing Results（執行全域延遲校正與五維度視唱評分）
 */

import React, { useEffect } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';

export type AssessmentAnalysisStage =
  | 'converting'
  | 'analyzing'
  | 'preparing';

export interface AssessmentProgressModalProps {
  isOpen: boolean;
  stage: AssessmentAnalysisStage;
  /** pitchWorker 回報之 0 ~ 100 真實音高分析進度 */
  analyzePercent: number;
  onCancel: () => void;
}

interface StageItem {
  id: AssessmentAnalysisStage;
  title: string;
  subtitle: string;
}

const STAGES: readonly StageItem[] = [
  {
    id: 'converting',
    title: 'Converting Audio',
    subtitle: '整理對齊第 1 拍的單聲道音訊緩衝',
  },
  {
    id: 'analyzing',
    title: 'Analyzing Sound',
    subtitle: 'Web Worker 離線萃取音高曲線與濾波',
  },
  {
    id: 'preparing',
    title: 'Preparing Results',
    subtitle: '計算全域延遲校正與五維度視唱評分',
  },
];

function getStageIndex(stage: AssessmentAnalysisStage): number {
  if (stage === 'converting') return 0;
  if (stage === 'analyzing') return 1;
  return 2;
}

export function AssessmentProgressModal({
  isOpen,
  stage,
  analyzePercent,
  onCancel,
}: AssessmentProgressModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const activeIdx = getStageIndex(stage);
  const clampedAnalyze = Math.max(0, Math.min(100, Math.round(analyzePercent)));

  // 綜合進度條：Converting (0~12%) → Analyzing (12~92%，綁定 Worker 真實進度) → Preparing (92~100%)
  const overallPercent =
    stage === 'converting'
      ? 10
      : stage === 'analyzing'
        ? Math.round(12 + clampedAnalyze * 0.8)
        : 96;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="assessment-progress-title"
      data-testid="assessment-progress-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        {/* 標題列 */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="assessment-progress-title"
                className="text-base font-bold text-slate-900"
              >
                正在分析您的視唱表現
              </h2>
              <p className="text-xs text-slate-500">
                完全於本機瀏覽器離線計算，不回傳任何錄音檔
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="取消分析"
            title="取消分析並退出評分"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 三階段步驟清單 */}
        <ol className="mt-5 space-y-2.5">
          {STAGES.map((item, idx) => {
            const isDone = idx < activeIdx;
            const isActive = idx === activeIdx;

            return (
              <li
                key={item.id}
                data-testid={`analysis-stage-${item.id}`}
                data-stage-status={
                  isDone ? 'done' : isActive ? 'active' : 'pending'
                }
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                  isActive
                    ? 'border-indigo-200 bg-indigo-50/70'
                    : isDone
                      ? 'border-emerald-200/80 bg-emerald-50/40'
                      : 'border-slate-100 bg-slate-50/60'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isDone
                        ? 'bg-emerald-600 text-white'
                        : isActive
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : isActive ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-bold ${
                        isActive
                          ? 'text-indigo-950'
                          : isDone
                            ? 'text-emerald-900'
                            : 'text-slate-400'
                      }`}
                    >
                      {item.title}
                    </div>
                    <div
                      className={`truncate text-[11px] ${
                        isActive
                          ? 'text-indigo-700/90'
                          : isDone
                            ? 'text-emerald-700/80'
                            : 'text-slate-400'
                      }`}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                </div>

                {item.id === 'analyzing' && (isActive || isDone) && (
                  <span
                    data-testid="analysis-worker-percent"
                    className={`shrink-0 font-mono text-xs font-bold ${
                      isDone ? 'text-emerald-700' : 'text-indigo-700'
                    }`}
                  >
                    {isDone ? '100%' : `${clampedAnalyze}%`}
                  </span>
                )}
              </li>
            );
          })}
        </ol>

        {/* 整體進度條 */}
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>
              {stage === 'converting'
                ? '正在整理音訊資料…'
                : stage === 'analyzing'
                  ? `音高偵測進度 ${clampedAnalyze}%`
                  : '正在產生五線譜與評分報告…'}
            </span>
            <span className="font-mono text-slate-700">{overallPercent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              data-testid="analysis-overall-progress-bar"
              className="h-full rounded-full bg-indigo-600 transition-all duration-150 ease-out"
              style={{ width: `${overallPercent}%` }}
            />
          </div>
        </div>

        {/* 底部取消操作 */}
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            data-testid="cancel-analysis-button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
          >
            取消分析
          </button>
        </div>
      </div>
    </div>
  );
}
