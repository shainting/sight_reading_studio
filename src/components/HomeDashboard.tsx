'use client';

/**
 * 視奏練習首頁主控台（HomeDashboard）
 * 介面結構對標 Sight Reading Factory：
 * 1. 頂部固定全寬導覽列：左品牌識別標誌｜右上角固定顯示帳號名稱＋頭貼（未登入顯示「訪客」＋空頭像）
 * 2. 左側邊欄選單：目前實作「視奏練習（Sight Reading）」
 * 3. 右側主內容區：標題「視奏練習」＋「開始練習」按鈕（點擊進入設定精靈）＋「最近練習 / 已儲存」分頁清單
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpDown,
  BarChart3,
  Clock,
  LayoutGrid,
  List,
  Loader2,
  Music,
  Play,
  Star,
  Trash2,
} from 'lucide-react';
import {
  INSTRUMENTS,
  KEY_SIGNATURES,
  VOCAL_PARTS,
} from '@/engine/musicTheory';
import {
  buildShareParamsFromRecord,
  decodeShareParams,
  encodeShareParams,
  sanitizeExerciseConfig,
  type ExerciseConfigSnapshot,
} from '@/engine/shareCodec';
import type {
  PracticeSessionRecord,
  SavedPresetRecord,
} from '@/engine/statsCalculator';
import {
  createSavedPreset,
  deleteSavedPreset,
  listPracticeSessions,
  listSavedPresets,
} from '@/lib/supabase/practiceRepo';
import { usePracticeStore } from '@/store/usePracticeStore';
import { useAuth } from './AuthProvider';
import { AccountMenu } from './AccountMenu';

type HomeTab = 'recent' | 'saved';
type LayoutMode = 'list' | 'grid';
type SortField = 'createdAt' | 'instrument' | 'level' | 'key' | 'time' | 'bars';
type SortDirection = 'asc' | 'desc';

interface UnifiedRecentRow {
  id: string;
  createdAt: string;
  seed: string;
  config: ExerciseConfigSnapshot;
  instrumentLabel: string;
  keyBadge: string;
  timeBadge: string;
  scorePercent: number | null;
  source: 'cloud' | 'local';
}

function getInstrumentLabel(cfg: ExerciseConfigSnapshot): string {
  if (cfg.instrument === 'vocal_solo') {
    if (cfg.vocalPart === 'tenor') {
      return `${VOCAL_PARTS.tenor.name.split(' ')[0]}（${cfg.tenorClef === 'treble' ? '高音譜表' : '低音譜表'}）`;
    }
    return VOCAL_PARTS[cfg.vocalPart].name.split(' ')[0];
  }
  return INSTRUMENTS[cfg.instrument].name;
}

function getKeyBadgeLabel(
  cfg: ExerciseConfigSnapshot,
  isRandomKey = false
): string {
  if (isRandomKey) return '隨機調號';
  const spec = KEY_SIGNATURES[cfg.keySignature];
  if (!spec) return cfg.keySignature;
  if (cfg.mode === 'major') {
    return `${cfg.keySignature.replace('#', '♯').replace('b', '♭')} 大調`;
  }
  const suffix = cfg.mode === 'natural_minor' ? '自然小調' : '和聲小調';
  return `${spec.minorTonicLabel} ${suffix}`;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-TW', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function HomeDashboard() {
  const { user, openAuthModal } = useAuth();
  const {
    localRecentExercises,
    openWizard,
    loadExerciseFromParams,
    applySavedPreset,
    startPractice,
  } = usePracticeStore();

  const [activeTab, setActiveTab] = useState<HomeTab>('recent');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('list');
  const [sortField, setSortField] = useState<SortField>('createdAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const [cloudSessions, setCloudSessions] = useState<PracticeSessionRecord[]>(
    []
  );
  const [savedPresets, setSavedPresets] = useState<SavedPresetRecord[]>([]);
  const [isLoadingCloud, setIsLoadingCloud] = useState<boolean>(false);
  const [busyStarId, setBusyStarId] = useState<string | null>(null);
  const [deletingPresetId, setDeletingPresetId] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const fetchUserData = useCallback(async () => {
    if (!user) return;
    setIsLoadingCloud(true);
    const [sessionsRes, presetsRes] = await Promise.all([
      listPracticeSessions(50),
      listSavedPresets(),
    ]);
    setIsLoadingCloud(false);
    if (!sessionsRes.error && sessionsRes.data) {
      setCloudSessions(sessionsRes.data);
    }
    if (!presetsRes.error && presetsRes.data) {
      setSavedPresets(presetsRes.data);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void fetchUserData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [user, fetchUserData]);

  const showToast = useCallback((message: string) => {
    setStatusToast(message);
    window.setTimeout(() => {
      setStatusToast((curr) => (curr === message ? null : curr));
    }, 2600);
  }, []);

  // 合併雲端評分紀錄與本機最近練習（已登入時優先顯示雲端並補充尚未評分的本機紀錄）
  const mergedRecentRows = useMemo<UnifiedRecentRow[]>(() => {
    const seenSeeds = new Set<string>();
    const rows: UnifiedRecentRow[] = [];

    if (user) {
      for (const rec of cloudSessions) {
        const cfg = sanitizeExerciseConfig(rec.exercise_config);
        seenSeeds.add(rec.seed);
        rows.push({
          id: rec.id,
          createdAt: rec.created_at,
          seed: rec.seed,
          config: cfg,
          instrumentLabel: getInstrumentLabel(cfg),
          keyBadge: getKeyBadgeLabel(cfg, false),
          timeBadge: cfg.timeSignature,
          scorePercent: Number.isFinite(Number(rec.score_percent))
            ? Number(rec.score_percent)
            : null,
          source: 'cloud',
        });
      }
    }

    for (const local of localRecentExercises) {
      if (seenSeeds.has(local.seed)) continue;
      seenSeeds.add(local.seed);
      const cfg = sanitizeExerciseConfig(local.exerciseConfig);
      rows.push({
        id: local.id,
        createdAt: local.createdAt,
        seed: local.seed,
        config: cfg,
        instrumentLabel: getInstrumentLabel(cfg),
        keyBadge: getKeyBadgeLabel(cfg, local.isRandomKey),
        timeBadge: local.isRandomTime ? '隨機' : cfg.timeSignature,
        scorePercent: null,
        source: 'local',
      });
    }

    return rows;
  }, [user, cloudSessions, localRecentExercises]);

  // 排序最近練習列表
  const sortedRecentRows = useMemo(() => {
    const list = [...mergedRecentRows];
    const dir = sortDir === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      switch (sortField) {
        case 'instrument':
          return a.instrumentLabel.localeCompare(b.instrumentLabel, 'zh-Hant') * dir;
        case 'level':
          return (a.config.level - b.config.level) * dir;
        case 'key':
          return a.keyBadge.localeCompare(b.keyBadge, 'zh-Hant') * dir;
        case 'time':
          return a.timeBadge.localeCompare(b.timeBadge) * dir;
        case 'bars':
          return (a.config.measureCount - b.config.measureCount) * dir;
        case 'createdAt':
        default:
          return (
            (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) *
            dir
          );
      }
    });

    return list;
  }, [mergedRecentRows, sortField, sortDir]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'createdAt' ? 'desc' : 'asc');
    }
  };

  // 點擊任一最近練習列：立即以相同 seed 與設定進入練習介面重練
  const handleReplayRecent = (row: UnifiedRecentRow) => {
    const shareParams = buildShareParamsFromRecord(
      row.seed,
      row.config,
      'history'
    );
    const decoded = decodeShareParams(encodeShareParams(shareParams));
    if (decoded) {
      loadExerciseFromParams(decoded);
    }
  };

  // 將最近練習設定收藏至「已儲存」常用設定組
  const handleStarRecent = async (row: UnifiedRecentRow) => {
    if (!user) {
      openAuthModal('登入後即可將常用練習組合加入「已儲存」並跨裝置同步');
      return;
    }

    setBusyStarId(row.id);
    const presetName = `${row.instrumentLabel} · Lv.${row.config.level} · ${row.keyBadge}`;
    const res = await createSavedPreset({
      userId: user.id,
      name: presetName,
      exerciseConfig: row.config,
    });
    setBusyStarId(null);

    if (res.error || !res.data) {
      showToast(res.error || '加入已儲存失敗，請稍後再試');
      return;
    }

    setSavedPresets((prev) => [res.data!, ...prev]);
    showToast(`已加入「已儲存」：${res.data.name}`);
  };

  // 套用已儲存設定並直接開始練習
  const handleStartFromPreset = (preset: SavedPresetRecord) => {
    applySavedPreset(preset.exercise_config);
    startPractice();
  };

  // 套用已儲存設定並進精靈微調
  const handleEditPresetInWizard = (preset: SavedPresetRecord) => {
    applySavedPreset(preset.exercise_config);
    openWizard('mode');
  };

  const handleDeletePreset = async (preset: SavedPresetRecord) => {
    setDeletingPresetId(preset.id);
    const res = await deleteSavedPreset(preset.id);
    setDeletingPresetId(null);
    if (!res.error) {
      setSavedPresets((prev) => prev.filter((item) => item.id !== preset.id));
      showToast(`已移除「${preset.name}」`);
    }
  };

  const activeSavedPresets = user ? savedPresets : [];

  return (
    <div className="flex min-h-screen flex-col bg-slate-50/70">
      {/* 1. 最上方固定頂部導覽列：左品牌標誌｜右上角固定顯示帳號名稱＋頭貼（未登入顯示訪客＋空頭像） */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex h-14 w-full items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="rounded-md bg-indigo-600 px-2.5 py-1 font-mono text-xs font-black tracking-wider text-white shadow-2xs">
              SRS
            </span>
            <span className="text-sm font-extrabold tracking-tight text-slate-900">
              SightRead Studio
            </span>
          </div>

          <AccountMenu />
        </div>
      </header>

      {/* 2. 主體雙欄佈局：左側邊欄選單 ＋ 右側視奏練習主畫面 */}
      <div className="flex w-full flex-1 flex-col md:flex-row">
        {/* 左側邊欄選單（目前實作「視奏練習」） */}
        <aside
          aria-label="主功能選單"
          className="w-full shrink-0 border-b border-slate-200 bg-white px-3 py-3 md:w-56 md:border-r md:border-b-0 md:px-3.5 md:py-5"
        >
          <nav className="flex flex-row gap-1.5 md:flex-col">
            <button
              type="button"
              data-testid="sidebar-nav-sight-reading"
              aria-current="page"
              className="flex items-center gap-3 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left text-sm font-bold text-slate-900 shadow-xs transition-colors"
            >
              <Music className="h-4 w-4 shrink-0 text-indigo-600" />
              <span>視奏練習</span>
            </button>
          </nav>
        </aside>

        {/* 右側主內容區 */}
        <div className="flex-1 bg-slate-50/60 px-4 py-6 sm:px-8 sm:py-8 lg:px-12">
          <div className="mx-auto w-full max-w-5xl">
            {/* 浮動操作提示 */}
            {statusToast && (
              <div
                role="status"
                className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 shadow-2xs"
              >
                {statusToast}
              </div>
            )}

            {/* 標題列：左「視奏練習」｜右「開始練習」主按鈕（點擊進入設定精靈） */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
                  視奏練習
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {user && (
                  <Link
                    href="/history"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
                  >
                    <BarChart3 className="h-4 w-4 text-indigo-600" />
                    <span>統計與弱項診斷</span>
                  </Link>
                )}

                <button
                  type="button"
                  data-testid="home-start-practicing-btn"
                  onClick={() => openWizard('instrument')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-indigo-700 active:scale-[0.98]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>開始練習</span>
                </button>
              </div>
            </div>

            {/* 分頁列：最近練習（Recent Exercises）｜ 已儲存（Saved） */}
            <div
              role="tablist"
              aria-label="練習紀錄分頁"
              className="mt-6 grid grid-cols-2 border-b border-slate-200"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'recent'}
                data-testid="home-tab-recent"
                onClick={() => setActiveTab('recent')}
                className={`relative flex flex-col items-center justify-center gap-1 py-3 text-xs font-bold transition-colors sm:text-sm ${
                  activeTab === 'recent'
                    ? 'text-indigo-600'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Clock className="h-4 w-4" />
                <span>最近練習</span>
                {activeTab === 'recent' && (
                  <span className="absolute inset-x-0 bottom-0 h-[2.5px] bg-indigo-600" />
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'saved'}
                data-testid="home-tab-saved"
                onClick={() => setActiveTab('saved')}
                className={`relative flex flex-col items-center justify-center gap-1 py-3 text-xs font-bold transition-colors sm:text-sm ${
                  activeTab === 'saved'
                    ? 'text-indigo-600'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Star className="h-4 w-4" />
                <span>
                  已儲存
                  {activeSavedPresets.length > 0 && (
                    <span className="ml-1 font-mono text-[11px] opacity-75">
                      ({activeSavedPresets.length})
                    </span>
                  )}
                </span>
                {activeTab === 'saved' && (
                  <span className="absolute inset-x-0 bottom-0 h-[2.5px] bg-indigo-600" />
                )}
              </button>
            </div>

            {/* 分頁內容區 */}
            <div className="mt-4">
              {activeTab === 'recent' ? (
                /* ==================== 分頁 1：最近練習 ==================== */
                <div>
                  {/* 檢視模式切換（列表 / 格線） */}
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs text-slate-500">
                      {isLoadingCloud
                        ? '正在同步雲端練習紀錄…'
                        : sortedRecentRows.length > 0
                          ? `共 ${sortedRecentRows.length} 筆最近練習（點擊樂器名稱即可直接重練同一題）`
                          : '尚無練習紀錄'}
                    </span>

                    <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        aria-label="列表檢視"
                        title="列表檢視"
                        onClick={() => setLayoutMode('list')}
                        className={`rounded-md p-1.5 transition-colors ${
                          layoutMode === 'list'
                            ? 'bg-slate-200/80 text-indigo-700'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                      >
                        <List className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="卡片檢視"
                        title="卡片檢視"
                        onClick={() => setLayoutMode('grid')}
                        className={`rounded-md p-1.5 transition-colors ${
                          layoutMode === 'grid'
                            ? 'bg-slate-200/80 text-indigo-700'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                      >
                        <LayoutGrid className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {isLoadingCloud && sortedRecentRows.length === 0 ? (
                    <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-xs text-slate-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
                      <span>載入練習紀錄中…</span>
                    </div>
                  ) : sortedRecentRows.length === 0 ? (
                    <div
                      data-testid="home-recent-empty"
                      className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center"
                    >
                      <Music className="mx-auto h-9 w-9 text-indigo-400" />
                      <h2 className="mt-3 text-base font-extrabold text-slate-900">
                        還沒有任何視奏練習紀錄
                      </h2>
                      <p className="mt-1.5 text-xs text-slate-500">
                        點擊下方「開始練習」選擇樂器、難度、拍號與調號，練習過的題目將會自動顯示在這裡。
                      </p>
                      <button
                        type="button"
                        onClick={() => openWizard('instrument')}
                        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-700"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>開始練習</span>
                      </button>
                    </div>
                  ) : layoutMode === 'list' ? (
                    /* 列表表格檢視（對標截圖樣式，支援行動端捲動） */
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
                      <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => handleSort('instrument')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <ArrowUpDown className="h-3 w-3 opacity-60" />
                                <span>樂器</span>
                              </button>
                            </th>
                            <th className="px-3 py-3">
                              <button
                                type="button"
                                onClick={() => handleSort('level')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <ArrowUpDown className="h-3 w-3 opacity-60" />
                                <span>等級</span>
                              </button>
                            </th>
                            <th className="px-3 py-3">
                              <button
                                type="button"
                                onClick={() => handleSort('key')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <ArrowUpDown className="h-3 w-3 opacity-60" />
                                <span>調號</span>
                              </button>
                            </th>
                            <th className="px-3 py-3">
                              <button
                                type="button"
                                onClick={() => handleSort('time')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <ArrowUpDown className="h-3 w-3 opacity-60" />
                                <span>拍號</span>
                              </button>
                            </th>
                            <th className="px-3 py-3">
                              <button
                                type="button"
                                onClick={() => handleSort('bars')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                <ArrowUpDown className="h-3 w-3 opacity-60" />
                                <span>小節數</span>
                              </button>
                            </th>
                            <th className="px-3 py-3">分數 / 時間</th>
                            <th className="px-4 py-3 text-right">收藏</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                          {sortedRecentRows.map((row) => (
                            <tr
                              key={row.id}
                              data-testid={`home-recent-row-${row.id}`}
                              className="transition-colors hover:bg-slate-50/80"
                            >
                              <td className="px-4 py-3.5">
                                <button
                                  type="button"
                                  onClick={() => handleReplayRecent(row)}
                                  title="點擊帶著相同 Seed 與設定重練同一題"
                                  className="font-bold text-indigo-600 transition-colors hover:text-indigo-800 hover:underline"
                                >
                                  {row.instrumentLabel}
                                </button>
                              </td>
                              <td className="px-3 py-3.5 font-mono font-semibold text-slate-700">
                                {row.config.level}
                              </td>
                              <td className="px-3 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                                  {row.keyBadge}
                                </span>
                              </td>
                              <td className="px-3 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-indigo-700">
                                  {row.timeBadge}
                                </span>
                              </td>
                              <td className="px-3 py-3.5 font-mono text-slate-700">
                                {row.config.measureCount}
                              </td>
                              <td className="px-3 py-3.5">
                                <div className="flex items-center gap-2">
                                  {row.scorePercent !== null ? (
                                    <span
                                      className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
                                        row.scorePercent >= 85
                                          ? 'bg-emerald-50 text-emerald-700'
                                          : row.scorePercent >= 65
                                            ? 'bg-amber-50 text-amber-700'
                                            : 'bg-rose-50 text-rose-700'
                                      }`}
                                    >
                                      {row.scorePercent
                                        .toFixed(1)
                                        .replace(/\.0$/, '')}
                                      %
                                    </span>
                                  ) : (
                                    <span className="text-xs text-slate-400">
                                      自由練習
                                    </span>
                                  )}
                                  <span className="text-[11px] text-slate-400">
                                    {formatShortDate(row.createdAt)}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <button
                                  type="button"
                                  disabled={busyStarId === row.id}
                                  onClick={() => void handleStarRecent(row)}
                                  title="將此組設定加入「已儲存」"
                                  aria-label={`收藏 ${row.instrumentLabel} 等級 ${row.config.level}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-amber-50 hover:text-amber-500 disabled:opacity-40"
                                >
                                  {busyStarId === row.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Star className="h-4 w-4" />
                                  )}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    /* 卡片格線檢視 */
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {sortedRecentRows.map((row) => (
                        <div
                          key={row.id}
                          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition-all hover:border-indigo-300"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleReplayRecent(row)}
                                className="text-left text-sm font-extrabold text-indigo-600 hover:underline"
                              >
                                {row.instrumentLabel}
                              </button>
                              <button
                                type="button"
                                disabled={busyStarId === row.id}
                                onClick={() => void handleStarRecent(row)}
                                aria-label="加入已儲存"
                                className="rounded-md p-1 text-slate-400 hover:bg-amber-50 hover:text-amber-500"
                              >
                                <Star className="h-4 w-4" />
                              </button>
                            </div>

                            <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-bold text-slate-700">
                                Level {row.config.level}
                              </span>
                              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700">
                                {row.keyBadge}
                              </span>
                              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono font-semibold text-indigo-700">
                                {row.timeBadge}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-slate-600">
                                {row.config.measureCount} 小節
                              </span>
                            </div>
                          </div>

                          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                            <span>{formatShortDate(row.createdAt)}</span>
                            {row.scorePercent !== null ? (
                              <span className="font-mono text-xs font-extrabold text-emerald-600">
                                {row.scorePercent.toFixed(1).replace(/\.0$/, '')}%
                              </span>
                            ) : (
                              <span>自由練習</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* ==================== 分頁 2：已儲存（Saved Presets） ==================== */
                <div>
                  {!user ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                      <Star className="mx-auto h-9 w-9 text-amber-400" />
                      <h2 className="mt-3 text-base font-extrabold text-slate-900">
                        登入後即可跨裝置管理「已儲存」常用設定
                      </h2>
                      <p className="mt-1.5 text-xs text-slate-500">
                        您可以收藏常用的樂器、調號、拍號與難度組合，隨時一鍵直接開始練習。
                      </p>
                      <button
                        type="button"
                        onClick={() => openAuthModal('登入後即可使用「已儲存」常用設定組')}
                        className="mt-5 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-700"
                      >
                        登入以同步設定
                      </button>
                    </div>
                  ) : activeSavedPresets.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                      <Star className="mx-auto h-9 w-9 text-slate-300" />
                      <h2 className="mt-3 text-base font-extrabold text-slate-900">
                        尚未儲存任何常用設定組
                      </h2>
                      <p className="mt-1.5 text-xs text-slate-500">
                        在「最近練習」點擊右側星號 ☆，或於設定精靈點擊「儲存目前設定」即可加入收藏。
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
                      <table className="w-full min-w-[580px] border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                            <th className="px-4 py-3">設定名稱</th>
                            <th className="px-3 py-3">樂器</th>
                            <th className="px-3 py-3">等級</th>
                            <th className="px-3 py-3">調號</th>
                            <th className="px-3 py-3">拍號</th>
                            <th className="px-3 py-3">小節數</th>
                            <th className="px-4 py-3 text-right">操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                          {activeSavedPresets.map((preset) => {
                            const cfg = sanitizeExerciseConfig(
                              preset.exercise_config
                            );
                            const isRandTime = Boolean(
                              cfg.wizardPool?.timeSigRandom
                            );
                            const isRandKey = Boolean(
                              cfg.wizardPool?.keyRandomScope
                            );
                            return (
                              <tr
                                key={preset.id}
                                className="transition-colors hover:bg-slate-50/80"
                              >
                                <td className="px-4 py-3.5">
                                  <button
                                    type="button"
                                    onClick={() => handleStartFromPreset(preset)}
                                    className="font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                                  >
                                    {preset.name}
                                  </button>
                                </td>
                                <td className="px-3 py-3.5 text-slate-700">
                                  {getInstrumentLabel(cfg)}
                                </td>
                                <td className="px-3 py-3.5 font-mono font-semibold text-slate-700">
                                  {cfg.level}
                                </td>
                                <td className="px-3 py-3.5">
                                  <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                                    {getKeyBadgeLabel(cfg, isRandKey)}
                                  </span>
                                </td>
                                <td className="px-3 py-3.5">
                                  <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-indigo-700">
                                    {isRandTime ? '隨機' : cfg.timeSignature}
                                  </span>
                                </td>
                                <td className="px-3 py-3.5 font-mono text-slate-700">
                                  {cfg.measureCount}
                                </td>
                                <td className="px-4 py-3.5 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleEditPresetInWizard(preset)
                                      }
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                                    >
                                      調整
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleStartFromPreset(preset)
                                      }
                                      className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700"
                                    >
                                      練習
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingPresetId === preset.id}
                                      onClick={() =>
                                        void handleDeletePreset(preset)
                                      }
                                      aria-label={`刪除 ${preset.name}`}
                                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                    >
                                      {deletingPresetId === preset.id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
