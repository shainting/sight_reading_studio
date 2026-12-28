/**
 * 練習歷程統計與個人弱項診斷純函式引擎（Pure Functions）
 * 獨立於 DOM、React 與網路存取，支援：
 * 1. 依使用者「本地日曆日期」計算 Current Streak / Best Streak（避免 UTC 跨日誤判）
 * 2. 彙總練習題數、平均分、近期趨勢折線資料
 * 3. 彙整近期帶正負號音分誤差、起音誤差毫秒與五維度錯誤佔比，產出具體個人弱項診斷
 */

import type {
  AssessmentCounts,
  AssessmentResult,
  AssessmentStrictness,
} from './assessmentTypes';
import type { ExerciseConfigSnapshot } from './shareCodec';

export type PracticeSessionMode = 'practice' | 'assessment';

/** 與 Supabase practice_sessions 資料表對應之精簡紀錄型別（單筆 < 1 KB） */
export interface PracticeSessionRecord {
  id: string;
  user_id?: string;
  created_at: string;
  mode: PracticeSessionMode;
  seed: string;
  exercise_config: ExerciseConfigSnapshot | Record<string, unknown>;
  score_percent: number;
  strictness: AssessmentStrictness;
  counts: AssessmentCounts;
  /** 帶正負號平均音分誤差（正＝偏高、負＝偏低；無有效有聲段為 null） */
  avg_pitch_error_cents: number | null;
  /** 帶正負號平均起音誤差毫秒（負＝搶拍、正＝拖拍；無有效有聲段為 null） */
  avg_onset_delta_ms: number | null;
  /** 套用之全域延遲校正（毫秒整數） */
  estimated_latency_ms: number;
}

/** 與 Supabase saved_presets 資料表對應之常用設定組型別 */
export interface SavedPresetRecord {
  id: string;
  user_id?: string;
  name: string;
  exercise_config: ExerciseConfigSnapshot | Record<string, unknown>;
  created_at: string;
}

/** 單次評分摘要數值（供寫入資料庫） */
export interface AssessmentMetricSummary {
  avgPitchErrorCents: number | null;
  avgOnsetDeltaMs: number | null;
  estimatedLatencyMs: number;
}

/** 趨勢折線圖單點資料 */
export interface ScoreTrendPoint {
  id: string;
  createdAt: string;
  dateKey: string;
  shortDateLabel: string;
  scorePercent: number;
  strictness: AssessmentStrictness;
}

export type DiagnosticCategory =
  | 'pitch_sharp'
  | 'pitch_flat'
  | 'timing_late'
  | 'timing_early'
  | 'missing_high'
  | 'wrong_high'
  | 'rhythm_unstable'
  | 'intonation_unstable'
  | 'positive';

export type DiagnosticSeverity = 'high' | 'medium' | 'positive';

export interface WeaknessDiagnostic {
  id: DiagnosticCategory;
  severity: DiagnosticSeverity;
  title: string;
  detail: string;
  metricBadge: string;
}

export interface PracticeStatsSummary {
  totalSessions: number;
  averageScore: number;
  bestScore: number;
  currentStreak: number;
  bestStreak: number;
  practicedToday: boolean;
  uniquePracticeDays: number;
  recentTrend: ScoreTrendPoint[];
  aggregateCounts: AssessmentCounts;
  totalEvaluatedNotes: number;
  recentAvgPitchErrorCents: number | null;
  recentAvgOnsetDeltaMs: number | null;
  diagnostics: WeaknessDiagnostic[];
}

export interface CalculateStatsOptions {
  /** 指定當前時間（測試跨午夜與斷鏈歸零時使用，預設 new Date()） */
  now?: Date;
  /** 指定 IANA 時區（例：'Asia/Taipei'）；未傳入則使用執行環境本地日曆日期 */
  timeZone?: string;
  /** 趨勢折線圖最多取幾筆近期紀錄（預設 20） */
  trendLimit?: number;
  /** 弱項診斷採樣近期幾筆紀錄（預設 12） */
  diagnosticWindow?: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 從單次 AssessmentResult 萃取出帶正負號的平均音分誤差、平均起音誤差（ms）與延遲（ms）
 */
export function summarizeAssessmentMetrics(
  result: AssessmentResult
): AssessmentMetricSummary {
  let pitchSum = 0;
  let pitchCount = 0;
  let onsetSumMs = 0;
  let onsetCount = 0;

  for (let i = 0; i < result.noteResults.length; i += 1) {
    const note = result.noteResults[i];
    if (
      typeof note.pitchErrorCents === 'number' &&
      Number.isFinite(note.pitchErrorCents)
    ) {
      pitchSum += note.pitchErrorCents;
      pitchCount += 1;
    }
    if (
      typeof note.onsetDeltaSec === 'number' &&
      Number.isFinite(note.onsetDeltaSec)
    ) {
      onsetSumMs += note.onsetDeltaSec * 1000;
      onsetCount += 1;
    }
  }

  return {
    avgPitchErrorCents: pitchCount > 0 ? round1(pitchSum / pitchCount) : null,
    avgOnsetDeltaMs: onsetCount > 0 ? round1(onsetSumMs / onsetCount) : null,
    estimatedLatencyMs: Math.round(result.estimatedLatencySec * 1000),
  };
}

/**
 * 將 ISO 字串或 Date 轉換為使用者本地日曆日期鍵值（'YYYY-MM-DD'）
 * 明確以使用者時區或本機時區分組，避免 UTC 跨日導致台灣晚間（如 23:30）算錯天數。
 */
export function toLocalDateKey(
  input: string | Date,
  timeZone?: string
): string | null {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;

  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);

      const year = parts.find((p) => p.type === 'year')?.value;
      const month = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (year && month && day) {
        return `${year}-${month}-${day}`;
      }
    } catch {
      // 若時區字串無效則安全回退至本地 Date 欄位
    }
  }

  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 計算兩個 'YYYY-MM-DD' 日曆日期鍵值相差的整數天數（laterKey - earlierKey）
 * 使用 UTC 午夜毫秒差以免疫日光節約時間（DST）造成的小時偏移。
 */
export function diffCalendarDays(earlierKey: string, laterKey: string): number {
  const [ey, em, ed] = earlierKey.split('-').map(Number);
  const [ly, lm, ld] = laterKey.split('-').map(Number);
  const earlierUtc = Date.UTC(ey, em - 1, ed);
  const laterUtc = Date.UTC(ly, lm - 1, ld);
  return Math.round((laterUtc - earlierUtc) / 86_400_000);
}

function formatShortDateLabel(dateKey: string): string {
  const [, m, d] = dateKey.split('-');
  return `${Number(m)}/${Number(d)}`;
}

function normalizeCounts(raw: unknown): AssessmentCounts {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const toNonNegInt = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  return {
    correct: toNonNegInt(obj.correct),
    wrong: toNonNegInt(obj.wrong),
    missing: toNonNegInt(obj.missing),
    earlyOrLate: toNonNegInt(obj.earlyOrLate),
    intonationError: toNonNegInt(obj.intonationError),
  };
}

/**
 * 依本地日曆日期清單計算 Current Streak 與 Best Streak
 */
export function calculateStreaks(
  uniqueSortedDateKeysAsc: readonly string[],
  todayKey: string
): { currentStreak: number; bestStreak: number; practicedToday: boolean } {
  if (uniqueSortedDateKeysAsc.length === 0) {
    return { currentStreak: 0, bestStreak: 0, practicedToday: false };
  }

  // 1. 計算歷史最長連續天數（Best Streak）
  let bestStreak = 1;
  let running = 1;
  for (let i = 1; i < uniqueSortedDateKeysAsc.length; i += 1) {
    const gap = diffCalendarDays(
      uniqueSortedDateKeysAsc[i - 1],
      uniqueSortedDateKeysAsc[i]
    );
    if (gap === 1) {
      running += 1;
      if (running > bestStreak) bestStreak = running;
    } else if (gap > 1) {
      running = 1;
    }
  }

  // 2. 計算目前連續天數（Current Streak）：只看 <= todayKey 的日期（避免未來時鐘偏移）
  const upToToday = uniqueSortedDateKeysAsc.filter(
    (key) => diffCalendarDays(key, todayKey) >= 0
  );
  if (upToToday.length === 0) {
    return { currentStreak: 0, bestStreak, practicedToday: false };
  }

  const latestKey = upToToday[upToToday.length - 1];
  const gapFromToday = diffCalendarDays(latestKey, todayKey);
  const practicedToday = gapFromToday === 0;

  // 若最新一次練習早於昨天（gap >= 2 天），代表已中斷，目前連續天數歸零
  if (gapFromToday > 1) {
    return { currentStreak: 0, bestStreak, practicedToday: false };
  }

  let currentStreak = 1;
  for (let i = upToToday.length - 1; i > 0; i -= 1) {
    const gap = diffCalendarDays(upToToday[i - 1], upToToday[i]);
    if (gap === 1) {
      currentStreak += 1;
    } else {
      break;
    }
  }

  return { currentStreak, bestStreak, practicedToday };
}

/**
 * 計算完整練習統計與個人弱項診斷報告
 */
export function calculatePracticeStats(
  sessions: readonly PracticeSessionRecord[],
  options?: CalculateStatsOptions
): PracticeStatsSummary {
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone;
  const trendLimit = options?.trendLimit ?? 20;
  const diagnosticWindow = options?.diagnosticWindow ?? 12;

  const emptyCounts: AssessmentCounts = {
    correct: 0,
    wrong: 0,
    missing: 0,
    earlyOrLate: 0,
    intonationError: 0,
  };

  if (sessions.length === 0) {
    return {
      totalSessions: 0,
      averageScore: 0,
      bestScore: 0,
      currentStreak: 0,
      bestStreak: 0,
      practicedToday: false,
      uniquePracticeDays: 0,
      recentTrend: [],
      aggregateCounts: emptyCounts,
      totalEvaluatedNotes: 0,
      recentAvgPitchErrorCents: null,
      recentAvgOnsetDeltaMs: null,
      diagnostics: [],
    };
  }

  // 依時間由舊到新排序（不修改原陣列）
  const sortedAsc = [...sessions].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  let scoreSum = 0;
  let bestScore = 0;
  const dateKeySet = new Set<string>();
  const aggregateCounts: AssessmentCounts = { ...emptyCounts };

  for (let i = 0; i < sortedAsc.length; i += 1) {
    const rec = sortedAsc[i];
    const score = Number.isFinite(Number(rec.score_percent))
      ? Math.max(0, Math.min(100, Number(rec.score_percent)))
      : 0;
    scoreSum += score;
    if (score > bestScore) bestScore = score;

    const dk = toLocalDateKey(rec.created_at, timeZone);
    if (dk) dateKeySet.add(dk);

    const c = normalizeCounts(rec.counts);
    aggregateCounts.correct += c.correct;
    aggregateCounts.wrong += c.wrong;
    aggregateCounts.missing += c.missing;
    aggregateCounts.earlyOrLate += c.earlyOrLate;
    aggregateCounts.intonationError += c.intonationError;
  }

  const uniqueDatesAsc = Array.from(dateKeySet).sort();
  const todayKey = toLocalDateKey(now, timeZone) ?? uniqueDatesAsc[uniqueDatesAsc.length - 1];
  const { currentStreak, bestStreak, practicedToday } = calculateStreaks(
    uniqueDatesAsc,
    todayKey
  );

  const totalSessions = sortedAsc.length;
  const averageScore = round1(scoreSum / totalSessions);
  const roundedBestScore = round1(bestScore);

  // 近期分數趨勢陣列（由舊到新，最多取 trendLimit 筆）
  const trendSlice = sortedAsc.slice(-trendLimit);
  const recentTrend: ScoreTrendPoint[] = trendSlice.map((rec) => {
    const dk = toLocalDateKey(rec.created_at, timeZone) ?? '';
    return {
      id: rec.id,
      createdAt: rec.created_at,
      dateKey: dk,
      shortDateLabel: dk ? formatShortDateLabel(dk) : '--',
      scorePercent: round1(Number(rec.score_percent) || 0),
      strictness: rec.strictness,
    };
  });

  // 近期弱項診斷（取最近 diagnosticWindow 筆）
  const recentSlice = sortedAsc.slice(-diagnosticWindow);
  let recentPitchSum = 0;
  let recentPitchCount = 0;
  let recentOnsetSum = 0;
  let recentOnsetCount = 0;
  const recentCounts: AssessmentCounts = { ...emptyCounts };

  for (let i = 0; i < recentSlice.length; i += 1) {
    const rec = recentSlice[i];
    if (
      rec.avg_pitch_error_cents !== null &&
      rec.avg_pitch_error_cents !== undefined &&
      Number.isFinite(Number(rec.avg_pitch_error_cents))
    ) {
      recentPitchSum += Number(rec.avg_pitch_error_cents);
      recentPitchCount += 1;
    }
    if (
      rec.avg_onset_delta_ms !== null &&
      rec.avg_onset_delta_ms !== undefined &&
      Number.isFinite(Number(rec.avg_onset_delta_ms))
    ) {
      recentOnsetSum += Number(rec.avg_onset_delta_ms);
      recentOnsetCount += 1;
    }

    const c = normalizeCounts(rec.counts);
    recentCounts.correct += c.correct;
    recentCounts.wrong += c.wrong;
    recentCounts.missing += c.missing;
    recentCounts.earlyOrLate += c.earlyOrLate;
    recentCounts.intonationError += c.intonationError;
  }

  const recentAvgPitchErrorCents =
    recentPitchCount > 0 ? round1(recentPitchSum / recentPitchCount) : null;
  const recentAvgOnsetDeltaMs =
    recentOnsetCount > 0 ? round1(recentOnsetSum / recentOnsetCount) : null;

  const recentTotalNotes =
    recentCounts.correct +
    recentCounts.wrong +
    recentCounts.missing +
    recentCounts.earlyOrLate +
    recentCounts.intonationError;

  const totalEvaluatedNotes =
    aggregateCounts.correct +
    aggregateCounts.wrong +
    aggregateCounts.missing +
    aggregateCounts.earlyOrLate +
    aggregateCounts.intonationError;

  const diagnostics: WeaknessDiagnostic[] = [];

  // 1. 音準方向性傾向（偏高 Sharp vs 偏低 Flat）
  if (recentAvgPitchErrorCents !== null) {
    if (recentAvgPitchErrorCents >= 15) {
      diagnostics.push({
        id: 'pitch_sharp',
        severity: recentAvgPitchErrorCents >= 25 ? 'high' : 'medium',
        title: `近期音準偏高居多（平均 +${recentAvgPitchErrorCents}¢）`,
        detail:
          '唱高音或上行級進時容易過度用力導致音高偏銳，建議放鬆喉頭、善用「給起音」先建立主和弦音感。',
        metricBadge: `平均 +${recentAvgPitchErrorCents}¢`,
      });
    } else if (recentAvgPitchErrorCents <= -15) {
      diagnostics.push({
        id: 'pitch_flat',
        severity: recentAvgPitchErrorCents <= -25 ? 'high' : 'medium',
        title: `近期音準偏低居多（平均 ${recentAvgPitchErrorCents}¢）`,
        detail:
          '長音尾端與上行跳進容易音高下墜，建議加強氣息支撐，特別留意小調導音與大三度音準位置。',
        metricBadge: `平均 ${recentAvgPitchErrorCents}¢`,
      });
    }
  }

  // 2. 起音節拍傾向（拖拍 Late vs 搶拍 Early）
  if (recentAvgOnsetDeltaMs !== null) {
    if (recentAvgOnsetDeltaMs >= 45) {
      diagnostics.push({
        id: 'timing_late',
        severity: recentAvgOnsetDeltaMs >= 80 ? 'high' : 'medium',
        title: `常在起音處拖拍（平均慢 +${Math.round(recentAvgOnsetDeltaMs)}ms）`,
        detail:
          '讀譜反應稍微落後於拍點，建議先調降 10 BPM 並練習視線提前看下一拍音符，同時開啟細分節拍器輔助。',
        metricBadge: `平均 +${Math.round(recentAvgOnsetDeltaMs)}ms`,
      });
    } else if (recentAvgOnsetDeltaMs <= -45) {
      diagnostics.push({
        id: 'timing_early',
        severity: recentAvgOnsetDeltaMs <= -80 ? 'high' : 'medium',
        title: `常在起音處搶拍（平均早 ${Math.round(recentAvgOnsetDeltaMs)}ms）`,
        detail:
          '容易在休止符後或切分節奏前急著進音，建議專注聆聽預備拍並穩住內心拍律再起唱。',
        metricBadge: `平均 ${Math.round(recentAvgOnsetDeltaMs)}ms`,
      });
    }
  }

  // 3. 五維度錯誤佔比診斷
  if (recentTotalNotes > 0) {
    const missingRatio = recentCounts.missing / recentTotalNotes;
    const wrongRatio = recentCounts.wrong / recentTotalNotes;
    const earlyOrLateRatio = recentCounts.earlyOrLate / recentTotalNotes;
    const intonationRatio = recentCounts.intonationError / recentTotalNotes;

    if (missingRatio >= 0.15) {
      const pct = Math.round(missingRatio * 100);
      diagnostics.push({
        id: 'missing_high',
        severity: missingRatio >= 0.25 ? 'high' : 'medium',
        title: `漏唱比例偏高（${pct}%），建議先降 BPM`,
        detail:
          '部分音符因換氣或讀譜不及而未完整發聲，建議先降低 10～15 BPM 並確認麥克風收音距離適中。',
        metricBadge: `漏唱 ${pct}%`,
      });
    }

    if (wrongRatio >= 0.15) {
      const pct = Math.round(wrongRatio * 100);
      diagnostics.push({
        id: 'wrong_high',
        severity: wrongRatio >= 0.25 ? 'high' : 'medium',
        title: `唱錯音比例偏高（${pct}%）`,
        detail:
          '跳進音程或變化音辨識仍有不確定性，建議暫時開啟工具列「首調唱名」標註輔助建立音階相對位置。',
        metricBadge: `錯音 ${pct}%`,
      });
    }

    if (
      earlyOrLateRatio >= 0.18 &&
      !diagnostics.some((d) => d.id === 'timing_late' || d.id === 'timing_early')
    ) {
      const pct = Math.round(earlyOrLateRatio * 100);
      diagnostics.push({
        id: 'rhythm_unstable',
        severity: 'medium',
        title: `節奏起音不穩比例偏高（${pct}%）`,
        detail:
          '搶拍與拖拍交替出現，建議開啟節拍器細分並先以較低速度將每拍起點唱穩。',
        metricBadge: `節拍偏差 ${pct}%`,
      });
    }

    if (
      intonationRatio >= 0.18 &&
      !diagnostics.some((d) => d.id === 'pitch_sharp' || d.id === 'pitch_flat')
    ) {
      const pct = Math.round(intonationRatio * 100);
      diagnostics.push({
        id: 'intonation_unstable',
        severity: 'medium',
        title: `音準微偏比例較高（${pct}%）`,
        detail:
          '音準偶有偏高或偏低，建議於評分結果頁切換「音高曲線視圖（Piano Roll）」觀察長音穩定度。',
        metricBadge: `音準微偏 ${pct}%`,
      });
    }
  }

  // 若近期沒有顯著弱項，給予正向鼓勵與進階建議
  if (diagnostics.length === 0) {
    diagnostics.push({
      id: 'positive',
      severity: 'positive',
      title: '近期音準與節奏表現相當穩定！',
      detail:
        '各項誤差皆維持在良好範圍內，建議嘗試調高 1 級難度、切換至 Strict 嚴格度或提高 BPM 挑戰自我。',
      metricBadge: `平均 ${averageScore}%`,
    });
  }

  return {
    totalSessions,
    averageScore,
    bestScore: roundedBestScore,
    currentStreak,
    bestStreak,
    practicedToday,
    uniquePracticeDays: uniqueDatesAsc.length,
    recentTrend,
    aggregateCounts,
    totalEvaluatedNotes,
    recentAvgPitchErrorCents,
    recentAvgOnsetDeltaMs,
    diagnostics,
  };
}
