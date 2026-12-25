/**
 * 視唱評分引擎型別契約與嚴格度預設檔
 * 本模組為純 TypeScript 型別與常數設定，禁止引入任何 DOM、React 或 Web Audio 依賴。
 */

import type { PitchFrame } from './pitchDetection';

/**
 * 單一時間幀音高取樣點（與 Sprint 1 的 PitchFrame 型別完全相容）
 */
export type PitchPoint = PitchFrame;

/** 評分嚴格度預設檔 */
export type AssessmentStrictness = 'lenient' | 'moderate' | 'strict';

/** 單顆音符五維度最終判定 */
export type AssessmentVerdict =
  | 'correct'
  | 'wrong'
  | 'missing'
  | 'early_or_late'
  | 'intonation_error';

/** 單顆音符拍子起音狀態 */
export type TimingStatus = 'on_time' | 'early' | 'late' | 'missing';

/** 單顆音符音準狀態 */
export type PitchStatus = 'accurate' | 'sharp' | 'flat' | 'wrong' | 'missing';

/** 單一嚴格度預設檔之門檻設定 */
export interface StrictnessPresetSpec {
  /** 判定為準確（Correct）之最大音分誤差（含邊界，單位：cents） */
  correctCents: number;
  /** 判定為音準偏差（Intonation Error）之最大音分誤差（超過即為 Wrong，單位：cents） */
  intonationCents: number;
  /** 起音容許值下限（秒） */
  minOnsetToleranceSec: number;
  /** 起音容許值上限（秒，防止極慢速 BPM 時容許值無限放大） */
  maxOnsetToleranceSec: number;
  /** 起音容許值佔單一拍長的比例（如 1/6、1/8、1/12 拍） */
  onsetBeatFraction: number;
}

/**
 * 三組內建嚴格度預設檔：lenient / moderate / strict
 * - lenient：Correct ≤ 45¢、Intonation 45~70¢、Wrong > 70¢、Onset max(180ms, 1/6 拍)
 * - moderate：Correct ≤ 35¢、Intonation 35~60¢、Wrong > 60¢、Onset max(120ms, 1/8 拍)
 * - strict：Correct ≤ 25¢、Intonation 25~50¢、Wrong > 50¢、Onset max(80ms, 1/12 拍)
 */
export const STRICTNESS_PRESETS: Readonly<
  Record<AssessmentStrictness, StrictnessPresetSpec>
> = {
  lenient: {
    correctCents: 45,
    intonationCents: 70,
    minOnsetToleranceSec: 0.18,
    maxOnsetToleranceSec: 0.32,
    onsetBeatFraction: 1 / 6,
  },
  moderate: {
    correctCents: 35,
    intonationCents: 60,
    minOnsetToleranceSec: 0.12,
    maxOnsetToleranceSec: 0.24,
    onsetBeatFraction: 1 / 8,
  },
  strict: {
    correctCents: 25,
    intonationCents: 50,
    minOnsetToleranceSec: 0.08,
    maxOnsetToleranceSec: 0.16,
    onsetBeatFraction: 1 / 12,
  },
};

/** 預設全域評分參數常數 */
export const DEFAULT_ASSESSMENT_PARAMS = {
  strictness: 'moderate' as AssessmentStrictness,
  bpm: 60,
  minVoicedRatio: 0.25,
  minVoicedSegmentSec: 0.06,
  steadyStateTrimStart: 0.15,
  steadyStateTrimEnd: 0.1,
  octaveTolerance: true,
  autoCalibrateLatency: true,
  manualLatencySec: 0,
} as const;

/** 全域延遲校正選項 */
export interface LatencyAlignmentOptions {
  /** 是否啟用自動全域延遲校正（預設 true） */
  autoCalibrateLatency?: boolean;
  /** 當 autoCalibrateLatency 為 false 時使用之手動延遲秒數（預設 0） */
  manualLatencySec?: number;
  /** 計算音高吻合度時是否啟用八度等效（預設 true） */
  octaveTolerance?: boolean;
  /** 抗毛刺最短有聲段持續時間（秒，預設 0.06） */
  minVoicedSegmentSec?: number;
  /** 粗搜＋細搜下界（秒，預設 -0.10） */
  minLatencySec?: number;
  /** 粗搜＋細搜上界（秒，預設 +0.35） */
  maxLatencySec?: number;
  /** 總有聲比例低於此門檻時不進行偏移並回傳 0（預設 0.08） */
  minGlobalVoicedRatio?: number;
}

/** 評分引擎選項（所有門檻皆可覆寫） */
export interface AssessmentOptions extends LatencyAlignmentOptions {
  /** 嚴格度預設檔（預設 'moderate'） */
  strictness?: AssessmentStrictness;
  /** 當前樂曲速度 BPM，用於動態換算 Onset 容許值（預設 60） */
  bpm?: number;
  /** 若需針對複拍子等情境覆寫單拍秒數，可直接傳入 */
  beatDurationSec?: number;
  /** 覆寫 Correct 音分門檻 */
  correctCents?: number;
  /** 覆寫 Intonation Error 上限音分門檻（超過即判 Wrong） */
  intonationCents?: number;
  /** 直接覆寫起音容許值（秒）；若未提供則依 BPM 與嚴格度動態計算 */
  onsetToleranceSec?: number;
  /** 覆寫起音容許值下限（秒） */
  minOnsetToleranceSec?: number;
  /** 覆寫起音容許值上限（秒） */
  maxOnsetToleranceSec?: number;
  /** 覆寫起音容許值拍長比例 */
  onsetBeatFraction?: number;
  /** 漏唱門檻：目標音符區間內有效有聲比例低於此值判為 missing（預設 0.25） */
  minVoicedRatio?: number;
  /** 穩定段前緣捨棄比例（預設 0.15） */
  steadyStateTrimStart?: number;
  /** 穩定段尾端捨棄比例（預設 0.10） */
  steadyStateTrimEnd?: number;
}

/** 經解析與補齊預設值後的完整評分組態 */
export interface ResolvedAssessmentConfig {
  strictness: AssessmentStrictness;
  bpm: number;
  correctCents: number;
  intonationCents: number;
  onsetToleranceSec: number;
  minVoicedRatio: number;
  minVoicedSegmentSec: number;
  steadyStateTrimStart: number;
  steadyStateTrimEnd: number;
  octaveTolerance: boolean;
  autoCalibrateLatency: boolean;
  manualLatencySec: number;
}

/** 單顆音符之詳細評分結果 */
export interface NoteAssessment {
  noteId: string;
  expectedMidi: number;
  actualMedianMidi: number | null;
  /** 帶正負號之音分誤差（正＝偏高 Sharp、負＝偏低 Flat；漏唱時為 null） */
  pitchErrorCents: number | null;
  /** 起音時間差（秒；負值＝搶拍 Early、正值＝拖拍 Late；漏唱時為 null） */
  onsetDeltaSec: number | null;
  /** 目標音符區間內有效有聲幀比例（0 ~ 1） */
  voicedRatio: number;
  verdict: AssessmentVerdict;
  timingStatus: TimingStatus;
  pitchStatus: PitchStatus;
}

/** 五維度統計計數 */
export interface AssessmentCounts {
  correct: number;
  wrong: number;
  missing: number;
  earlyOrLate: number;
  intonationError: number;
}

/** 整首樂曲之完整評分輸出 */
export interface AssessmentResult extends AssessmentCounts {
  /** 估計或套用之全域硬體延遲（秒；正值代表錄音相對於樂譜延遲） */
  estimatedLatencySec: number;
  /** 各顆目標音符之評分明細（順序與 expectedNotes 一致） */
  noteResults: NoteAssessment[];
  /** 五維度統計計數物件 */
  counts: AssessmentCounts;
  /** 總分百分比（0 ~ 100） */
  scorePercent: number;
  /** 本次評分所採用之嚴格度檔位 */
  strictness: AssessmentStrictness;
  /** 本次評分實際生效之起音容許值（秒） */
  onsetToleranceSec: number;
}

/**
 * 依嚴格度與 BPM 計算動態起音拍子容許值（秒），並套用上下限保護
 */
export function computeOnsetToleranceSec(
  strictness: AssessmentStrictness,
  bpm: number,
  overrides?: Pick<
    AssessmentOptions,
    | 'onsetToleranceSec'
    | 'beatDurationSec'
    | 'minOnsetToleranceSec'
    | 'maxOnsetToleranceSec'
    | 'onsetBeatFraction'
  >
): number {
  if (
    typeof overrides?.onsetToleranceSec === 'number' &&
    Number.isFinite(overrides.onsetToleranceSec) &&
    overrides.onsetToleranceSec >= 0
  ) {
    return overrides.onsetToleranceSec;
  }

  const preset = STRICTNESS_PRESETS[strictness];
  const minSec = overrides?.minOnsetToleranceSec ?? preset.minOnsetToleranceSec;
  const maxSec = overrides?.maxOnsetToleranceSec ?? preset.maxOnsetToleranceSec;
  const fraction = overrides?.onsetBeatFraction ?? preset.onsetBeatFraction;

  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : DEFAULT_ASSESSMENT_PARAMS.bpm;
  const beatDurationSec =
    typeof overrides?.beatDurationSec === 'number' &&
    Number.isFinite(overrides.beatDurationSec) &&
    overrides.beatDurationSec > 0
      ? overrides.beatDurationSec
      : 60 / safeBpm;

  const dynamicSec = Math.max(minSec, beatDurationSec * fraction);
  return Math.min(Math.max(minSec, maxSec), dynamicSec);
}

/**
 * 合併嚴格度預設檔與個別覆寫參數，產出完整評分組態
 */
export function resolveAssessmentConfig(
  options?: AssessmentOptions
): ResolvedAssessmentConfig {
  const strictness = options?.strictness ?? DEFAULT_ASSESSMENT_PARAMS.strictness;
  const preset = STRICTNESS_PRESETS[strictness];
  const bpm =
    typeof options?.bpm === 'number' && Number.isFinite(options.bpm) && options.bpm > 0
      ? options.bpm
      : DEFAULT_ASSESSMENT_PARAMS.bpm;

  const correctCents = options?.correctCents ?? preset.correctCents;
  const rawIntonationCents = options?.intonationCents ?? preset.intonationCents;
  const intonationCents = Math.max(correctCents, rawIntonationCents);

  const onsetToleranceSec = computeOnsetToleranceSec(strictness, bpm, options);

  return {
    strictness,
    bpm,
    correctCents,
    intonationCents,
    onsetToleranceSec,
    minVoicedRatio:
      options?.minVoicedRatio ?? DEFAULT_ASSESSMENT_PARAMS.minVoicedRatio,
    minVoicedSegmentSec:
      options?.minVoicedSegmentSec ??
      DEFAULT_ASSESSMENT_PARAMS.minVoicedSegmentSec,
    steadyStateTrimStart:
      options?.steadyStateTrimStart ??
      DEFAULT_ASSESSMENT_PARAMS.steadyStateTrimStart,
    steadyStateTrimEnd:
      options?.steadyStateTrimEnd ?? DEFAULT_ASSESSMENT_PARAMS.steadyStateTrimEnd,
    octaveTolerance:
      options?.octaveTolerance ?? DEFAULT_ASSESSMENT_PARAMS.octaveTolerance,
    autoCalibrateLatency:
      options?.autoCalibrateLatency ??
      DEFAULT_ASSESSMENT_PARAMS.autoCalibrateLatency,
    manualLatencySec:
      options?.manualLatencySec ?? DEFAULT_ASSESSMENT_PARAMS.manualLatencySec,
  };
}
