'use client';

/**
 * 練習歷程與個人弱項診斷儀表板（/history）
 * - 統計卡片：連續練習天數（本地日曆日期）、總練習題數、平均分數、近期最高分
 * - 輕量純 SVG 近期分數趨勢折線圖（零肥大圖表套件）
 * - 個人弱項診斷（音準偏高／偏低、起音搶拍／拖拍、五維度錯誤佔比建議）
 * - 近期紀錄清單：每筆支援「重練同一題」（帶著原 seed 與設定直接跳回練習介面）與刪除
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BarChart3,
  CheckCircle2,
  Cloud,
  Flame,
  Loader2,
  Music2,
  RotateCcw,
  Share2,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  INSTRUMENTS,
  KEY_SIGNATURES,
  VOCAL_PARTS,
} from '@/engine/musicTheory';
import {
  buildShareParamsFromRecord,
  buildShareUrl,
  sanitizeExerciseConfig,
} from '@/engine/shareCodec';
import {
  calculatePracticeStats,
  type PracticeSessionRecord,
  type ScoreTrendPoint,
} from '@/engine/statsCalculator';
import {
  deletePracticeSession,
  listPracticeSessions,
} from '@/lib/supabase/practiceRepo';
import { useAuth } from './AuthProvider';
import { AccountMenu } from './AccountMenu';

function formatSessionDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-TW', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-600';
  if (score >= 65) return 'text-amber-600';
  return 'text-rose-600';
}

function formatTonalityShort(key: string, mode: string): string {
  const spec = KEY_SIGNATURES[key as keyof typeof KEY_SIGNATURES];
  if (!spec) return key;
  if (mode === 'major') {
    return `${key.replace('#', '♯').replace('b', '♭')} 大調`;
  }
  const suffix = mode === 'natural_minor' ? '自然小調' : '和聲小調';
  return `${spec.minorTonicLabel} ${suffix}`;
}

/** 輕量純 SVG 近期分數趨勢折線圖（免引入外部圖表套件） */
function ScoreTrendChart({ points }: { points: readonly ScoreTrendPoint[] }) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-xs text-slate-400">
        完成一次視唱評分後即可查看分數進步曲線
      </div>
    );
  }

  const width = 640;
  const height = 200;
  const padLeft = 38;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (points.length - 1)) * plotW;
    const clamped = Math.max(0, Math.min(100, pt.scorePercent));
    const y = padTop + ((100 - clamped) / 100) * plotH;
    return { x, y, pt };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const activeIndex =
    selectedIdx !== null && selectedIdx < coords.length
      ? selectedIdx
      : coords.length - 1;
  const activePoint = coords[activeIndex];
  const yTicks = [100, 75, 50, 25, 0];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-slate-500">
          最近 {points.length} 次評分趨勢（點擊圓點查看詳情）
        </span>
        {activePoint && (
          <span className="inline-flex items-center gap-2 rounded-lg bg-indigo-50 px-2.5 py-1 font-mono text-[11px] font-bold text-indigo-800">
            <span>{activePoint.pt.shortDateLabel}</span>
            <span>·</span>
            <span>{activePoint.pt.scorePercent}%</span>
            <span className="font-sans text-[10px] font-semibold uppercase text-indigo-600">
              ({activePoint.pt.strictness})
            </span>
          </span>
        )}
      </div>

      <div className="w-full overflow-hidden rounded-xl border border-slate-100 bg-slate-50/40 p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="近期練習分數趨勢折線圖"
          className="h-auto w-full select-none"
        >
          <defs>
            <linearGradient id="scoreTrendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* 水平參考線與 Y 軸刻度 */}
          {yTicks.map((tick) => {
            const y = padTop + ((100 - tick) / 100) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={tick === 80 ? '#a5b4fc' : '#e2e8f0'}
                  strokeWidth="1"
                  strokeDasharray={tick === 0 ? undefined : '4 4'}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fill="#94a3b8"
                  fontFamily="monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* 漸層面積 */}
          {areaPath && <path d={areaPath} fill="url(#scoreTrendFill)" />}

          {/* 主折線 */}
          {coords.length > 1 && (
            <path
              d={linePath}
              fill="none"
              stroke="#4f46e5"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* 資料圓點與 X 軸日期 */}
          {coords.map((c, idx) => {
            const isSelected = idx === activeIndex;
            const showLabel =
              coords.length <= 8 ||
              idx === 0 ||
              idx === coords.length - 1 ||
              idx % Math.ceil(coords.length / 6) === 0;
            return (
              <g key={c.pt.id}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isSelected ? 6 : 4}
                  fill={isSelected ? '#4f46e5' : '#ffffff'}
                  stroke="#4f46e5"
                  strokeWidth={isSelected ? 2.5 : 2}
                  className="cursor-pointer transition-all"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => setSelectedIdx(idx)}
                />
                {showLabel && (
                  <text
                    x={c.x}
                    y={height - 8}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#64748b"
                    fontFamily="monospace"
                  >
                    {c.pt.shortDateLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function HistoryDashboard() {
  const { user, isLoading: authLoading, isConfigured, openAuthModal } = useAuth();

  const [sessions, setSessions] = useState<PracticeSessionRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setErrorMsg(null);
    const res = await listPracticeSessions(120);
    setIsLoading(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    setSessions(res.data ?? []);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void loadSessions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [user, loadSessions]);

  const stats = useMemo(() => calculatePracticeStats(sessions), [sessions]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    const res = await deletePracticeSession(id);
    setDeletingId(null);
    if (!res.error) {
      setSessions((prev) => prev.filter((item) => item.id !== id));
    }
  };

  const handleCopyShareLink = async (rec: PracticeSessionRecord) => {
    if (typeof window === 'undefined') return;
    const shareUrl = buildShareUrl(
      `${window.location.origin}/`,
      buildShareParamsFromRecord(rec.seed, rec.exercise_config, 'share')
    );
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(rec.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === rec.id ? null : curr));
      }, 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      {/* 頂部導覽列 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回練習</span>
            </Link>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              <h1 className="text-sm font-extrabold tracking-tight text-slate-900 sm:text-base">
                練習歷程與弱項診斷
              </h1>
            </div>
          </div>

          <AccountMenu />
        </div>
      </header>

      {/* 主內容區 */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {authLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500">
            <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
            <p className="mt-3 text-xs font-semibold">正在檢查帳號狀態…</p>
          </div>
        ) : !user ? (
          /* 未登入或本機未設定 Supabase 時之友善訪客說明 */
          <div
            data-testid="history-guest-prompt"
            className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs"
          >
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <Cloud className="h-6 w-6" />
            </span>
            <h2 className="mt-4 text-lg font-extrabold text-slate-900">
              {isConfigured
                ? '登入以查看個人練習歷程與弱項診斷'
                : '本機尚未啟用雲端同步（訪客模式）'}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              {isConfigured
                ? '登入後系統會自動記錄每次視唱評分摘要（絕不上傳錄音檔），為你追蹤連續練習天數、分數進步曲線與個人音準／節拍弱項。'
                : '目前環境未設定 Supabase 連線金鑰，訪客仍可完整使用首頁所有視奏出題、錄音評分與題目分享功能。'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {isConfigured && (
                <button
                  type="button"
                  onClick={() => openAuthModal('登入以檢視您的雲端練習歷程')}
                  className="rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-700"
                >
                  登入以同步紀錄
                </button>
              )}
              <Link
                href="/"
                className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50"
              >
                回到練習首頁
              </Link>
            </div>
          </div>
        ) : isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500">
            <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
            <p className="mt-3 text-xs font-semibold">正在載入練習紀錄與診斷…</p>
          </div>
        ) : (
          <div className="space-y-6">
            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800"
              >
                讀取練習紀錄失敗：{errorMsg}
              </div>
            )}

            {/* 1. 頂部 4 張關鍵統計卡片 */}
            <section
              aria-label="練習統計摘要"
              className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
            >
              {/* 連續練習天數 */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    連續練習天數
                  </span>
                  <Flame
                    className={`h-4 w-4 ${
                      stats.currentStreak > 0
                        ? 'text-orange-500'
                        : 'text-slate-300'
                    }`}
                  />
                </div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-extrabold text-slate-900 sm:text-3xl">
                    {stats.currentStreak}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">天</span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span>歷史最佳 {stats.bestStreak} 天</span>
                  {stats.practicedToday && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                      今日已練
                    </span>
                  )}
                </div>
              </div>

              {/* 總練習題數 */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    總評分題數
                  </span>
                  <Music2 className="h-4 w-4 text-indigo-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-extrabold text-slate-900 sm:text-3xl">
                    {stats.totalSessions}
                  </span>
                  <span className="text-xs font-semibold text-slate-500">題</span>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  累計練習 {stats.uniquePracticeDays} 天
                </div>
              </div>

              {/* 平均分數 */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    平均分數
                  </span>
                  <Target className="h-4 w-4 text-emerald-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span
                    className={`font-mono text-2xl font-extrabold sm:text-3xl ${
                      stats.totalSessions > 0
                        ? formatScoreColor(stats.averageScore)
                        : 'text-slate-400'
                    }`}
                  >
                    {stats.totalSessions > 0 ? `${stats.averageScore}%` : '--'}
                  </span>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  累計評分 {stats.totalEvaluatedNotes} 音符
                </div>
              </div>

              {/* 最高分數 */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    最高分數
                  </span>
                  <Award className="h-4 w-4 text-amber-500" />
                </div>
                <div className="mt-2 flex items-baseline gap-1">
                  <span className="font-mono text-2xl font-extrabold text-slate-900 sm:text-3xl">
                    {stats.totalSessions > 0 ? `${stats.bestScore}%` : '--'}
                  </span>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  {stats.recentAvgPitchErrorCents !== null
                    ? `近期平均音偏 ${stats.recentAvgPitchErrorCents >= 0 ? '+' : ''}${stats.recentAvgPitchErrorCents}¢`
                    : '尚無音準偏差資料'}
                </div>
              </div>
            </section>

            {/* 2. 中段：分數趨勢折線圖 ＋ 個人弱項診斷 */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* 趨勢圖（左 7 欄） */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-7">
                <div className="mb-3 flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-sm font-extrabold text-slate-900">
                    近期分數趨勢
                  </h2>
                </div>
                <ScoreTrendChart points={stats.recentTrend} />
              </section>

              {/* 個人弱項診斷（右 5 欄） */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-indigo-600" />
                    <h2 className="text-sm font-extrabold text-slate-900">
                      個人弱項診斷
                    </h2>
                  </div>
                  {(stats.recentAvgPitchErrorCents !== null ||
                    stats.recentAvgOnsetDeltaMs !== null) && (
                    <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-slate-500">
                      {stats.recentAvgPitchErrorCents !== null && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5">
                          音準{' '}
                          {stats.recentAvgPitchErrorCents >= 0 ? '+' : ''}
                          {stats.recentAvgPitchErrorCents}¢
                        </span>
                      )}
                      {stats.recentAvgOnsetDeltaMs !== null && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5">
                          拍點{' '}
                          {stats.recentAvgOnsetDeltaMs >= 0 ? '+' : ''}
                          {Math.round(stats.recentAvgOnsetDeltaMs)}ms
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {stats.diagnostics.length === 0 ? (
                  <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 text-center text-xs text-slate-400">
                    完成至少一次視唱評分後，系統將自動分析您的音準偏移與節拍起音習慣。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {stats.diagnostics.map((diag) => {
                      const isPositive = diag.severity === 'positive';
                      const isHigh = diag.severity === 'high';
                      return (
                        <div
                          key={diag.id}
                          className={`rounded-xl border p-3 text-xs ${
                            isPositive
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                              : isHigh
                                ? 'border-rose-200 bg-rose-50/70 text-rose-950'
                                : 'border-amber-200 bg-amber-50/70 text-amber-950'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-1.5 font-bold">
                              {isPositive ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <AlertTriangle
                                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                    isHigh ? 'text-rose-600' : 'text-amber-600'
                                  }`}
                                />
                              )}
                              <span>{diag.title}</span>
                            </div>
                            <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                              {diag.metricBadge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed opacity-90">
                            {diag.detail}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* 3. 近期練習紀錄清單（每筆支援「重練同一題」） */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">
                  近期練習紀錄
                </h2>
                <span className="text-xs text-slate-400">
                  共 {sessions.length} 筆（僅存生成配方與評分摘要）
                </span>
              </div>

              {sessions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-12 text-center">
                  <p className="text-sm font-bold text-slate-700">
                    還沒有任何雲端練習紀錄
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    回到練習介面開啟「視唱評分」並完成一次錄音後，分數就會自動同步到這裡！
                  </p>
                  <Link
                    href="/"
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-indigo-700"
                  >
                    <span>立即開始練習</span>
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {sessions.map((rec) => {
                    const cfg = sanitizeExerciseConfig(rec.exercise_config);
                    const instName =
                      cfg.instrument === 'vocal_solo'
                        ? VOCAL_PARTS[cfg.vocalPart].name.split(' ')[0]
                        : INSTRUMENTS[cfg.instrument].name;
                    const tonality = formatTonalityShort(
                      cfg.keySignature,
                      cfg.mode
                    );
                    const retryHref = buildShareUrl(
                      '/',
                      buildShareParamsFromRecord(
                        rec.seed,
                        rec.exercise_config,
                        'history'
                      )
                    );

                    return (
                      <div
                        key={rec.id}
                        data-testid={`history-session-row-${rec.id}`}
                        className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 items-start gap-3.5">
                          {/* 分數方塊 */}
                          <div className="flex w-16 shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/70 py-1.5">
                            <span
                              className={`font-mono text-base font-extrabold ${formatScoreColor(Number(rec.score_percent))}`}
                            >
                              {Number(rec.score_percent)
                                .toFixed(1)
                                .replace(/\.0$/, '')}
                              %
                            </span>
                            <span className="text-[10px] font-bold uppercase text-slate-400">
                              {rec.strictness}
                            </span>
                          </div>

                          {/* 題目資訊與五維度摘要 */}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900">
                              <span>{instName}</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-indigo-700">
                                Level {cfg.level}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span>{tonality}</span>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono">
                                {cfg.timeSignature}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-slate-600">
                                {cfg.bpm} BPM
                              </span>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500">
                              <span>{formatSessionDateTime(rec.created_at)}</span>
                              <span className="font-mono text-slate-400">
                                Seed {rec.seed}
                              </span>
                              <span className="font-mono text-emerald-700">
                                ✓{rec.counts?.correct ?? 0}
                              </span>
                              {(rec.counts?.intonationError ?? 0) > 0 && (
                                <span className="font-mono text-orange-600">
                                  ~{rec.counts.intonationError}
                                </span>
                              )}
                              {(rec.counts?.earlyOrLate ?? 0) > 0 && (
                                <span className="font-mono text-amber-600">
                                  ⏱{rec.counts.earlyOrLate}
                                </span>
                              )}
                              {(rec.counts?.wrong ?? 0) > 0 && (
                                <span className="font-mono text-rose-600">
                                  ✕{rec.counts.wrong}
                                </span>
                              )}
                              {(rec.counts?.missing ?? 0) > 0 && (
                                <span className="font-mono text-slate-400">
                                  漏{rec.counts.missing}
                                </span>
                              )}
                              {rec.avg_pitch_error_cents !== null && (
                                <span className="font-mono text-slate-500">
                                  音偏 {Number(rec.avg_pitch_error_cents) >= 0 ? '+' : ''}
                                  {rec.avg_pitch_error_cents}¢
                                </span>
                              )}
                              {rec.avg_onset_delta_ms !== null && (
                                <span className="font-mono text-slate-500">
                                  起音 {Number(rec.avg_onset_delta_ms) >= 0 ? '+' : ''}
                                  {Math.round(Number(rec.avg_onset_delta_ms))}ms
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* 操作列：重練同一題、分享連結、刪除 */}
                        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                          <Link
                            href={retryHref}
                            data-testid={`retry-session-btn-${rec.id}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition-colors hover:bg-indigo-700"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>重練同一題</span>
                          </Link>

                          <button
                            type="button"
                            onClick={() => void handleCopyShareLink(rec)}
                            title="複製此題分享連結"
                            aria-label="複製此題分享連結"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            {copiedId === rec.id ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Share2 className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={deletingId === rec.id}
                            onClick={() => void handleDelete(rec.id)}
                            title="刪除此筆紀錄"
                            aria-label="刪除此筆紀錄"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                          >
                            {deletingId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
