-- ==============================================================================
-- SightRead Studio - Sprint 5 初始化資料庫結構（Supabase / PostgreSQL）
-- 核心設計原則：
-- 1. 只存「配方」與評分摘要（單筆 < 1 KB），嚴禁儲存錄音音檔或樂譜圖片。
-- 2. 所有使用者資料表皆強制啟用 Row Level Security (RLS)，嚴格限定 auth.uid() = user_id。
-- 3. 題目生成參數統一收納於具擴充性之 exercise_config (jsonb) 欄位。
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 練習與視唱評分紀錄表（practice_sessions）
-- ------------------------------------------------------------------------------
create table if not exists public.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  mode text not null check (mode in ('practice', 'assessment')),
  seed text not null check (char_length(trim(seed)) > 0 and char_length(seed) <= 64),
  exercise_config jsonb not null,
  score_percent numeric(5, 2) not null check (score_percent >= 0 and score_percent <= 100),
  strictness text not null check (strictness in ('lenient', 'moderate', 'strict')),
  counts jsonb not null,
  -- 帶正負號平均音分誤差（正＝習慣偏高 Sharp、負＝習慣偏低 Flat；全漏唱時可為 NULL）
  avg_pitch_error_cents numeric(6, 2),
  -- 帶正負號平均起音誤差毫秒（負＝習慣搶拍 Early、正＝習慣拖拍 Late；全漏唱時可為 NULL）
  avg_onset_delta_ms numeric(7, 2),
  -- 本次套用之全域延遲校正（毫秒整數）
  estimated_latency_ms integer not null default 0
);

create index if not exists idx_practice_sessions_user_created
  on public.practice_sessions (user_id, created_at desc);

-- 強制啟用 RLS
alter table public.practice_sessions enable row level security;

drop policy if exists "Users can view their own practice sessions" on public.practice_sessions;
create policy "Users can view their own practice sessions"
  on public.practice_sessions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own practice sessions" on public.practice_sessions;
create policy "Users can insert their own practice sessions"
  on public.practice_sessions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own practice sessions" on public.practice_sessions;
create policy "Users can update their own practice sessions"
  on public.practice_sessions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own practice sessions" on public.practice_sessions;
create policy "Users can delete their own practice sessions"
  on public.practice_sessions
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 2. 常用設定組表（saved_presets）
-- ------------------------------------------------------------------------------
create table if not exists public.saved_presets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  exercise_config jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_saved_presets_user_created
  on public.saved_presets (user_id, created_at desc);

-- 強制啟用 RLS
alter table public.saved_presets enable row level security;

drop policy if exists "Users can view their own saved presets" on public.saved_presets;
create policy "Users can view their own saved presets"
  on public.saved_presets
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own saved presets" on public.saved_presets;
create policy "Users can insert their own saved presets"
  on public.saved_presets
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own saved presets" on public.saved_presets;
create policy "Users can update their own saved presets"
  on public.saved_presets
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own saved presets" on public.saved_presets;
create policy "Users can delete their own saved presets"
  on public.saved_presets
  for delete
  to authenticated
  using (auth.uid() = user_id);
