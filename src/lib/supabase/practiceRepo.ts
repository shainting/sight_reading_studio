'use client';

/**
 * Supabase 練習紀錄與常用設定組資料存取層（Client Repository）
 * 所有查詢均受資料庫 RLS（auth.uid() = user_id）保護，且嚴禁寫入錄音音檔或樂譜圖片。
 */

import { createBrowserSupabaseClient } from './client';
import type { AssessmentCounts, AssessmentStrictness } from '@/engine/assessmentTypes';
import type { ExerciseConfigSnapshot } from '@/engine/shareCodec';
import type {
  PracticeSessionMode,
  PracticeSessionRecord,
  SavedPresetRecord,
} from '@/engine/statsCalculator';

export interface UpsertPracticeSessionInput {
  /** 本次錄音嘗試之唯一 UUID（於結果頁切換嚴格度時重用同一個 id 進行 UPDATE，防止重複寫入） */
  id: string;
  userId: string;
  mode: PracticeSessionMode;
  seed: string;
  exerciseConfig: ExerciseConfigSnapshot;
  scorePercent: number;
  strictness: AssessmentStrictness;
  counts: AssessmentCounts;
  avgPitchErrorCents: number | null;
  avgOnsetDeltaMs: number | null;
  estimatedLatencyMs: number;
}

export interface RepoResult<T> {
  data: T | null;
  error: string | null;
}

/**
 * 新增或更新單筆練習評分紀錄（以 id 主鍵做 UPSERT，切換嚴格度時只更新同一筆）
 */
export async function upsertPracticeSession(
  input: UpsertPracticeSessionInput
): Promise<RepoResult<PracticeSessionRecord>> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: null, error: '尚未設定 Supabase 環境變數' };
  }

  const payload = {
    id: input.id,
    user_id: input.userId,
    mode: input.mode,
    seed: input.seed,
    exercise_config: input.exerciseConfig,
    score_percent: input.scorePercent,
    strictness: input.strictness,
    counts: input.counts,
    avg_pitch_error_cents: input.avgPitchErrorCents,
    avg_onset_delta_ms: input.avgOnsetDeltaMs,
    estimated_latency_ms: input.estimatedLatencyMs,
  };

  const { data, error } = await supabase
    .from('practice_sessions')
    .upsert(payload, { onConflict: 'id' })
    .select(
      'id, user_id, created_at, mode, seed, exercise_config, score_percent, strictness, counts, avg_pitch_error_cents, avg_onset_delta_ms, estimated_latency_ms'
    )
    .single();

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: data as PracticeSessionRecord, error: null };
}

/**
 * 讀取目前登入使用者之練習紀錄（依時間新至舊排序）
 */
export async function listPracticeSessions(
  limit = 100
): Promise<RepoResult<PracticeSessionRecord[]>> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: [], error: null };
  }

  const { data, error } = await supabase
    .from('practice_sessions')
    .select(
      'id, user_id, created_at, mode, seed, exercise_config, score_percent, strictness, counts, avg_pitch_error_cents, avg_onset_delta_ms, estimated_latency_ms'
    )
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: (data ?? []) as PracticeSessionRecord[], error: null };
}

/**
 * 刪除單筆練習紀錄
 */
export async function deletePracticeSession(
  sessionId: string
): Promise<RepoResult<boolean>> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: false, error: '尚未設定 Supabase 環境變數' };
  }

  const { error } = await supabase
    .from('practice_sessions')
    .delete()
    .eq('id', sessionId);

  if (error) {
    return { data: false, error: error.message };
  }

  return { data: true, error: null };
}

/**
 * 讀取目前登入使用者之常用設定組清單
 */
export async function listSavedPresets(): Promise<
  RepoResult<SavedPresetRecord[]>
> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: [], error: null };
  }

  const { data, error } = await supabase
    .from('saved_presets')
    .select('id, user_id, name, exercise_config, created_at')
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: (data ?? []) as SavedPresetRecord[], error: null };
}

/**
 * 新增常用設定組
 */
export async function createSavedPreset(input: {
  userId: string;
  name: string;
  exerciseConfig: ExerciseConfigSnapshot;
}): Promise<RepoResult<SavedPresetRecord>> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: null, error: '尚未設定 Supabase 環境變數' };
  }

  const trimmedName = input.name.trim().slice(0, 80);
  if (!trimmedName) {
    return { data: null, error: '請輸入設定組名稱' };
  }

  const { data, error } = await supabase
    .from('saved_presets')
    .insert({
      user_id: input.userId,
      name: trimmedName,
      exercise_config: input.exerciseConfig,
    })
    .select('id, user_id, name, exercise_config, created_at')
    .single();

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: data as SavedPresetRecord, error: null };
}

/**
 * 刪除常用設定組
 */
export async function deleteSavedPreset(
  presetId: string
): Promise<RepoResult<boolean>> {
  const supabase = createBrowserSupabaseClient();
  if (!supabase) {
    return { data: false, error: '尚未設定 Supabase 環境變數' };
  }

  const { error } = await supabase
    .from('saved_presets')
    .delete()
    .eq('id', presetId);

  if (error) {
    return { data: false, error: error.message };
  }

  return { data: true, error: null };
}
