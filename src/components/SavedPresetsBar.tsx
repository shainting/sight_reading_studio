'use client';

/**
 * 設定精靈「常用設定組（Saved Presets）」管理列
 * - 已登入使用者可將目前設定（樂器、譜號、等級、調號／拍號抽題池、小節數、BPM、標註、八度等效等）
 *   命名儲存為預設組，支援一鍵套用與刪除。
 * - 未登入訪客顯示低調單行提示，不干擾設定流程（Guest-First）。
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  Check,
  Cloud,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import {
  INSTRUMENTS,
  KEY_SIGNATURES,
  VOCAL_PARTS,
} from '@/engine/musicTheory';
import {
  EXERCISE_CONFIG_SCHEMA_VERSION,
  sanitizeExerciseConfig,
  type ExerciseConfigSnapshot,
} from '@/engine/shareCodec';
import type { SavedPresetRecord } from '@/engine/statsCalculator';
import {
  createSavedPreset,
  deleteSavedPreset,
  listSavedPresets,
} from '@/lib/supabase/practiceRepo';
import { parseKeyChoiceId, usePracticeStore } from '@/store/usePracticeStore';
import { useAuth } from './AuthProvider';

function buildSuggestedPresetName(): string {
  const st = usePracticeStore.getState();
  const instLabel =
    st.config.instrument === 'vocal_solo'
      ? st.config.vocalPart === 'tenor'
        ? `男高音(${st.config.tenorClef === 'treble' ? '高音譜表' : '低音譜表'})`
        : VOCAL_PARTS[st.config.vocalPart ?? 'soprano'].name.split(' ')[0]
      : INSTRUMENTS[st.config.instrument].name;

  let keyLabel = '隨機調號';
  if (st.keyRandomScope === null && st.selectedKeyIds.length === 1) {
    const parsed = parseKeyChoiceId(st.selectedKeyIds[0]);
    const spec = KEY_SIGNATURES[parsed.key];
    keyLabel =
      parsed.tonality === 'major'
        ? `${parsed.key.replace('#', '♯').replace('b', '♭')} 大調`
        : `${spec.minorTonicLabel} 小調`;
  } else if (st.keyRandomScope === null && st.selectedKeyIds.length > 1) {
    keyLabel = `${st.selectedKeyIds.length}調抽題`;
  }

  return `${instLabel} ${keyLabel} Level ${st.config.level}`;
}

function buildCurrentPresetSnapshot(): ExerciseConfigSnapshot {
  const st = usePracticeStore.getState();
  const resolvedKey =
    st.config.keySignature === 'random' ? 'C' : st.config.keySignature;
  const resolvedMode =
    st.config.mode === 'natural_minor' || st.config.mode === 'harmonic_minor'
      ? st.config.mode
      : 'major';

  return {
    schemaVersion: EXERCISE_CONFIG_SCHEMA_VERSION,
    instrument: st.config.instrument,
    vocalPart: st.config.vocalPart ?? 'soprano',
    tenorClef: st.config.tenorClef ?? 'bass',
    level: st.config.level,
    timeSignature: st.config.timeSignature,
    keySignature: resolvedKey,
    mode: resolvedMode,
    measureCount: st.config.measureCount,
    bpm: st.bpm,
    noteAnnotation: st.noteAnnotation,
    pitchSoundEnabled: st.pitchSoundEnabled,
    metronomeEnabled: st.metronomeEnabled,
    subdivideMetronomeBeat: st.subdivideMetronomeBeat,
    countInEnabled: st.countInEnabled,
    cursorMode: st.cursorMode,
    tunerHintType: st.tunerHintType,
    octaveTolerance: st.octaveTolerance,
    strictness: st.assessmentStrictness,
    satbFocusedPart:
      st.config.instrument === 'vocal_satb' ? st.satbMixer.focusedPart : null,
    challengeMode: st.challengeMode,
    wizardPool: {
      timeSigRandom: st.timeSigRandom,
      timeSigMultiSelect: st.timeSigMultiSelect,
      selectedTimeSigs: st.selectedTimeSigs,
      keyRandomScope: st.keyRandomScope,
      keyMultiSelect: st.keyMultiSelect,
      keyFilterTab: st.keyFilterTab,
      selectedKeyIds: st.selectedKeyIds,
      minorModePreference: st.minorModePreference,
    },
  };
}

function formatPresetMeta(rawConfig: unknown): string {
  const clean = sanitizeExerciseConfig(rawConfig);
  const instLabel =
    clean.instrument === 'vocal_solo'
      ? VOCAL_PARTS[clean.vocalPart].name.split(' ')[0]
      : INSTRUMENTS[clean.instrument].name;
  return `${instLabel} · Lv.${clean.level} · ${clean.timeSignature} · ${clean.measureCount}小節`;
}

export function SavedPresetsBar() {
  const { user, openAuthModal } = useAuth();
  const applySavedPreset = usePracticeStore((s) => s.applySavedPreset);

  const [presets, setPresets] = useState<SavedPresetRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const fetchPresets = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    const res = await listSavedPresets();
    setIsLoading(false);
    if (!res.error && res.data) {
      setPresets(res.data);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void fetchPresets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [user, fetchPresets]);

  const handleOpenAddForm = () => {
    setPresetName(buildSuggestedPresetName());
    setFeedbackMsg(null);
    setIsAdding(true);
  };

  const handleCreatePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmed = presetName.trim();
    if (!trimmed) return;

    setIsSaving(true);
    setFeedbackMsg(null);
    const res = await createSavedPreset({
      userId: user.id,
      name: trimmed,
      exerciseConfig: buildCurrentPresetSnapshot(),
    });
    setIsSaving(false);

    if (res.error || !res.data) {
      setFeedbackMsg(res.error || '儲存設定組失敗，請稍後再試。');
      return;
    }

    setPresets((prev) => [res.data!, ...prev]);
    setIsAdding(false);
    setPresetName('');
    setFeedbackMsg(`已儲存常用設定「${res.data.name}」`);
  };

  const handleApplyPreset = (preset: SavedPresetRecord) => {
    applySavedPreset(preset.exercise_config);
    setAppliedId(preset.id);
    setFeedbackMsg(`已套用設定「${preset.name}」，可點擊右上角播放或「下一步」開始練習`);
    window.setTimeout(() => {
      setAppliedId((curr) => (curr === preset.id ? null : curr));
    }, 2000);
  };

  const handleDeletePreset = async (preset: SavedPresetRecord) => {
    setDeletingId(preset.id);
    const res = await deleteSavedPreset(preset.id);
    setDeletingId(null);
    if (!res.error) {
      setPresets((prev) => prev.filter((item) => item.id !== preset.id));
      setFeedbackMsg(`已刪除設定「${preset.name}」`);
    }
  };

  // 未登入訪客：極簡低調引導列，不干擾設定精靈
  if (!user) {
    return (
      <div
        data-testid="saved-presets-guest-bar"
        className="mx-auto mb-6 flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-4 py-2.5 text-xs text-slate-600 shadow-2xs"
      >
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 shrink-0 text-indigo-500" />
          <span>
            登入後可儲存常用設定組（如「高音譜表 F 大調 Level 3」）並自動同步練習紀錄。
          </span>
        </div>
        <button
          type="button"
          onClick={() => openAuthModal('登入後即可儲存常用設定組並跨裝置一鍵套用')}
          className="shrink-0 font-bold text-indigo-600 transition-colors hover:text-indigo-800"
        >
          立即登入 →
        </button>
      </div>
    );
  }

  return (
    <section
      data-testid="saved-presets-bar"
      aria-label="常用設定組"
      className="mx-auto mb-6 w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bookmark className="h-4 w-4 text-indigo-600" />
          <h2 className="text-xs font-extrabold tracking-wide text-slate-800">
            常用設定組
          </h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-500">
            {presets.length}
          </span>
        </div>

        {!isAdding && (
          <button
            type="button"
            data-testid="open-save-preset-btn"
            onClick={handleOpenAddForm}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-bold text-indigo-700 transition-colors hover:bg-indigo-100"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>儲存目前設定</span>
          </button>
        )}
      </div>

      {/* 新增常用設定組表單 */}
      {isAdding && (
        <form
          onSubmit={(e) => void handleCreatePreset(e)}
          data-testid="save-preset-form"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-100 bg-indigo-50/40 p-2.5"
        >
          <input
            type="text"
            maxLength={80}
            required
            autoFocus
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="輸入名稱，例如：高音譜表 F 大調 Level 3"
            className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isSaving || presetName.trim().length === 0}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>儲存</span>
          </button>
          <button
            type="button"
            aria-label="取消儲存設定組"
            onClick={() => setIsAdding(false)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {/* 狀態提示訊息 */}
      {feedbackMsg && (
        <div
          role="status"
          className="mt-2.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800"
        >
          {feedbackMsg}
        </div>
      )}

      {/* 預設組晶片清單 */}
      <div className="mt-3">
        {isLoading ? (
          <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>載入常用設定組…</span>
          </div>
        ) : presets.length === 0 ? (
          <p className="text-xs text-slate-400">
            尚未儲存常用設定。調整好下方樂器、等級、拍號與調號後，點擊「儲存目前設定」即可一鍵套用。
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => {
              const isApplied = appliedId === preset.id;
              return (
                <div
                  key={preset.id}
                  data-testid={`saved-preset-chip-${preset.id}`}
                  className={`group inline-flex max-w-full items-center overflow-hidden rounded-lg border text-xs transition-all ${
                    isApplied
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleApplyPreset(preset)}
                    title={`一鍵套用：${formatPresetMeta(preset.exercise_config)}`}
                    className="flex min-w-0 items-center gap-1.5 px-2.5 py-1.5 text-left"
                  >
                    {isApplied && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    )}
                    <span className="max-w-[200px] truncate font-bold">
                      {preset.name}
                    </span>
                    <span className="hidden text-[10px] text-slate-400 sm:inline">
                      {formatPresetMeta(preset.exercise_config)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`刪除設定組 ${preset.name}`}
                    disabled={deletingId === preset.id}
                    onClick={() => void handleDeletePreset(preset)}
                    className="border-l border-slate-200/80 px-2 py-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                  >
                    {deletingId === preset.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
