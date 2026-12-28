/**
 * 基於 Seed 的題目分享 URL 編解碼器與可擴充 exercise_config 規格（Pure Functions）
 * 獨立於 DOM、React 與 Web Audio，對所有輸入與網址參數實施嚴格白名單與邊界驗證，
 * 防止網址被竄改或缺漏造成崩潰。
 */

import { KEY_SIGNATURE_IDS, TIME_SIGNATURE_IDS, VOCAL_PART_IDS } from './musicTheory';
import { normalizeSeed } from './prng';
import type { AssessmentStrictness } from './assessmentTypes';
import type {
  CursorMode,
  DifficultyLevel,
  GeneratedScore,
  InstrumentId,
  KeySignatureId,
  MeasureCount,
  ModeId,
  NoteAnnotationMode,
  ScoreConfig,
  TenorClefChoice,
  TimeSignatureId,
  TunerHintType,
  VocalPartId,
} from './types';

export const EXERCISE_CONFIG_SCHEMA_VERSION = 1 as const;

const VALID_INSTRUMENTS: ReadonlySet<string> = new Set<InstrumentId>([
  'piano',
  'violin',
  'cello',
  'vocal_solo',
  'vocal_satb',
]);

const VALID_VOCAL_PARTS: ReadonlySet<string> = new Set<string>(VOCAL_PART_IDS);
const VALID_TENOR_CLEFS: ReadonlySet<string> = new Set<TenorClefChoice>([
  'bass',
  'treble',
]);
const VALID_TIME_SIGNATURES: ReadonlySet<string> = new Set<string>(
  TIME_SIGNATURE_IDS
);
const VALID_KEY_SIGNATURES: ReadonlySet<string> = new Set<string>(
  KEY_SIGNATURE_IDS
);
const VALID_MODES: ReadonlySet<string> = new Set<ModeId>([
  'major',
  'natural_minor',
  'harmonic_minor',
]);
const VALID_MEASURE_COUNTS: ReadonlySet<number> = new Set<MeasureCount>([
  4, 8, 16,
]);
const VALID_NOTE_ANNOTATIONS: ReadonlySet<string> =
  new Set<NoteAnnotationMode>([
    'off',
    'solfege_movable',
    'solfege_fixed',
    'pitch_names',
    'scale_degrees',
    'counting',
  ]);
const VALID_CURSOR_MODES: ReadonlySet<string> = new Set<CursorMode>([
  'off',
  'beat_step',
  'beat_smooth',
  'note',
]);
const VALID_TUNER_HINTS: ReadonlySet<string> = new Set<TunerHintType>([
  'opening_pitch',
  'tonic',
  'tonic_block',
  'tonic_broken',
  'tonic_arpeggio_block',
]);
const VALID_STRICTNESS: ReadonlySet<string> = new Set<AssessmentStrictness>([
  'lenient',
  'moderate',
  'strict',
]);

const DEFAULT_BPM = 60;
const MIN_BPM = 40;
const MAX_BPM = 300;
const MAX_SEED_LENGTH = 64;

/** 精靈抽題池偏好（選填，主要供 Saved Presets 保留多選抽題設定） */
export interface WizardPoolSnapshot {
  timeSigRandom?: boolean;
  timeSigMultiSelect?: boolean;
  selectedTimeSigs?: TimeSignatureId[];
  keyRandomScope?: 'suggested' | 'all' | 'major' | 'minor' | null;
  keyMultiSelect?: boolean;
  keyFilterTab?: 'suggested' | 'all' | 'major' | 'minor';
  selectedKeyIds?: string[];
  minorModePreference?: 'harmonic_minor' | 'natural_minor' | 'random';
}

/**
 * 存入資料庫 exercise_config (jsonb) 之標準可擴充設定快照
 * 只存題目生成配方與練習偏好（不含音檔或樂譜圖檔），未來新增選項可直接向後相容擴充。
 */
export interface ExerciseConfigSnapshot {
  schemaVersion: number;
  instrument: InstrumentId;
  vocalPart: VocalPartId;
  tenorClef: TenorClefChoice;
  level: DifficultyLevel;
  timeSignature: TimeSignatureId;
  keySignature: KeySignatureId;
  mode: ModeId;
  measureCount: MeasureCount;
  bpm: number;
  // 以下為可擴充練習／顯示／評分偏好
  noteAnnotation?: NoteAnnotationMode;
  pitchSoundEnabled?: boolean;
  metronomeEnabled?: boolean;
  subdivideMetronomeBeat?: boolean;
  countInEnabled?: boolean;
  cursorMode?: CursorMode;
  tunerHintType?: TunerHintType;
  octaveTolerance?: boolean;
  strictness?: AssessmentStrictness;
  satbFocusedPart?: VocalPartId | null;
  challengeMode?: boolean;
  wizardPool?: WizardPoolSnapshot;
}

/** 可序列化為分享連結 Query Parameters 之完整題目參數 */
export interface ShareableExerciseParams {
  seed: string | number;
  instrument: InstrumentId;
  vocalPart?: VocalPartId;
  tenorClef?: TenorClefChoice;
  level: DifficultyLevel;
  timeSignature: TimeSignatureId;
  keySignature: KeySignatureId;
  mode: ModeId;
  measureCount: MeasureCount;
  bpm?: number;
  noteAnnotation?: NoteAnnotationMode;
  octaveTolerance?: boolean;
  satbFocusedPart?: VocalPartId | null;
  source?: 'share' | 'history';
}

/** 解碼並經安全驗證後之結果 */
export interface DecodedShareResult {
  seed: string;
  normalizedSeed: number;
  scoreConfig: ScoreConfig;
  bpm: number;
  noteAnnotation: NoteAnnotationMode;
  octaveTolerance: boolean;
  satbFocusedPart: VocalPartId | null;
  source: 'share' | 'history';
  /** 若有非法或缺漏欄位被安全降級，記錄欄位名稱以便除錯或測試驗證 */
  warnings: string[];
}

export const DEFAULT_EXERCISE_CONFIG: Readonly<ExerciseConfigSnapshot> = {
  schemaVersion: EXERCISE_CONFIG_SCHEMA_VERSION,
  instrument: 'piano',
  vocalPart: 'soprano',
  tenorClef: 'bass',
  level: 2,
  timeSignature: '4/4',
  keySignature: 'C',
  mode: 'major',
  measureCount: 8,
  bpm: DEFAULT_BPM,
  noteAnnotation: 'off',
  octaveTolerance: true,
  strictness: 'moderate',
  satbFocusedPart: null,
};

function clampSafeBpm(value: unknown, fallback = DEFAULT_BPM): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(num)));
}

function parseInstrument(
  value: unknown,
  warnings?: string[]
): InstrumentId {
  if (typeof value === 'string' && VALID_INSTRUMENTS.has(value)) {
    return value as InstrumentId;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('instrument');
  }
  return DEFAULT_EXERCISE_CONFIG.instrument;
}

function parseVocalPart(
  value: unknown,
  warnings?: string[]
): VocalPartId {
  if (typeof value === 'string' && VALID_VOCAL_PARTS.has(value)) {
    return value as VocalPartId;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('vocalPart');
  }
  return DEFAULT_EXERCISE_CONFIG.vocalPart;
}

function parseTenorClef(
  value: unknown,
  warnings?: string[]
): TenorClefChoice {
  if (typeof value === 'string' && VALID_TENOR_CLEFS.has(value)) {
    return value as TenorClefChoice;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('tenorClef');
  }
  return DEFAULT_EXERCISE_CONFIG.tenorClef;
}

function parseLevel(value: unknown, warnings?: string[]): DifficultyLevel {
  const num = typeof value === 'number' ? value : Number(value);
  if (Number.isInteger(num) && num >= 1 && num <= 8) {
    return num as DifficultyLevel;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('level');
  }
  return DEFAULT_EXERCISE_CONFIG.level;
}

function parseTimeSignature(
  value: unknown,
  warnings?: string[]
): TimeSignatureId {
  if (typeof value === 'string' && VALID_TIME_SIGNATURES.has(value)) {
    return value as TimeSignatureId;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('timeSignature');
  }
  return DEFAULT_EXERCISE_CONFIG.timeSignature;
}

function parseKeySignature(
  value: unknown,
  warnings?: string[]
): KeySignatureId {
  if (typeof value === 'string' && VALID_KEY_SIGNATURES.has(value)) {
    return value as KeySignatureId;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('keySignature');
  }
  return DEFAULT_EXERCISE_CONFIG.keySignature;
}

function parseMode(value: unknown, warnings?: string[]): ModeId {
  if (typeof value === 'string' && VALID_MODES.has(value)) {
    return value as ModeId;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('mode');
  }
  return DEFAULT_EXERCISE_CONFIG.mode;
}

function parseMeasureCount(
  value: unknown,
  warnings?: string[]
): MeasureCount {
  const num = typeof value === 'number' ? value : Number(value);
  if (Number.isInteger(num) && VALID_MEASURE_COUNTS.has(num)) {
    return num as MeasureCount;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('measureCount');
  }
  return DEFAULT_EXERCISE_CONFIG.measureCount;
}

function parseNoteAnnotation(
  value: unknown,
  warnings?: string[]
): NoteAnnotationMode {
  if (typeof value === 'string' && VALID_NOTE_ANNOTATIONS.has(value)) {
    return value as NoteAnnotationMode;
  }
  if (value !== undefined && value !== null && value !== '') {
    warnings?.push('noteAnnotation');
  }
  return 'off';
}

function parseOctaveTolerance(
  value: unknown,
  warnings?: string[]
): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value === 'boolean') return value;
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  warnings?.push('octaveTolerance');
  return true;
}

function parseSatbFocusedPart(
  value: unknown,
  warnings?: string[]
): VocalPartId | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && VALID_VOCAL_PARTS.has(value)) {
    return value as VocalPartId;
  }
  warnings?.push('satbFocusedPart');
  return null;
}

function parseSeedString(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(Math.trunc(raw));
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  // 過長種子自動截斷避免惡意超長字串
  return trimmed.slice(0, MAX_SEED_LENGTH);
}

/**
 * 清理並標準化從資料庫或外部讀取的 exercise_config JSONB，保證所有必要欄位合法可用
 */
export function sanitizeExerciseConfig(
  raw: unknown
): ExerciseConfigSnapshot {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const instrument = parseInstrument(obj.instrument);
  const vocalPart = parseVocalPart(obj.vocalPart);
  const tenorClef = parseTenorClef(obj.tenorClef);
  const level = parseLevel(obj.level);
  const timeSignature = parseTimeSignature(obj.timeSignature);
  const keySignature = parseKeySignature(obj.keySignature);
  const mode = parseMode(obj.mode);
  const measureCount = parseMeasureCount(obj.measureCount);
  const bpm = clampSafeBpm(obj.bpm, DEFAULT_BPM);
  const noteAnnotation = parseNoteAnnotation(obj.noteAnnotation);
  const octaveTolerance = parseOctaveTolerance(obj.octaveTolerance);
  const satbFocusedPart =
    instrument === 'vocal_satb'
      ? parseSatbFocusedPart(obj.satbFocusedPart)
      : null;

  const snapshot: ExerciseConfigSnapshot = {
    schemaVersion: EXERCISE_CONFIG_SCHEMA_VERSION,
    instrument,
    vocalPart,
    tenorClef,
    level,
    timeSignature,
    keySignature,
    mode,
    measureCount,
    bpm,
    noteAnnotation,
    octaveTolerance,
    satbFocusedPart,
  };

  if (typeof obj.pitchSoundEnabled === 'boolean') {
    snapshot.pitchSoundEnabled = obj.pitchSoundEnabled;
  }
  if (typeof obj.metronomeEnabled === 'boolean') {
    snapshot.metronomeEnabled = obj.metronomeEnabled;
  }
  if (typeof obj.subdivideMetronomeBeat === 'boolean') {
    snapshot.subdivideMetronomeBeat = obj.subdivideMetronomeBeat;
  }
  if (typeof obj.countInEnabled === 'boolean') {
    snapshot.countInEnabled = obj.countInEnabled;
  }
  if (typeof obj.cursorMode === 'string' && VALID_CURSOR_MODES.has(obj.cursorMode)) {
    snapshot.cursorMode = obj.cursorMode as CursorMode;
  }
  if (
    typeof obj.tunerHintType === 'string' &&
    VALID_TUNER_HINTS.has(obj.tunerHintType)
  ) {
    snapshot.tunerHintType = obj.tunerHintType as TunerHintType;
  }
  if (
    typeof obj.strictness === 'string' &&
    VALID_STRICTNESS.has(obj.strictness)
  ) {
    snapshot.strictness = obj.strictness as AssessmentStrictness;
  }
  if (typeof obj.challengeMode === 'boolean') {
    snapshot.challengeMode = obj.challengeMode;
  }

  // 安全驗證可選的精靈抽題池設定
  if (obj.wizardPool && typeof obj.wizardPool === 'object') {
    const wp = obj.wizardPool as Record<string, unknown>;
    const cleanPool: WizardPoolSnapshot = {};
    if (typeof wp.timeSigRandom === 'boolean') {
      cleanPool.timeSigRandom = wp.timeSigRandom;
    }
    if (typeof wp.timeSigMultiSelect === 'boolean') {
      cleanPool.timeSigMultiSelect = wp.timeSigMultiSelect;
    }
    if (Array.isArray(wp.selectedTimeSigs)) {
      cleanPool.selectedTimeSigs = wp.selectedTimeSigs.filter(
        (ts): ts is TimeSignatureId =>
          typeof ts === 'string' && VALID_TIME_SIGNATURES.has(ts)
      );
    }
    if (
      wp.keyRandomScope === null ||
      wp.keyRandomScope === 'suggested' ||
      wp.keyRandomScope === 'all' ||
      wp.keyRandomScope === 'major' ||
      wp.keyRandomScope === 'minor'
    ) {
      cleanPool.keyRandomScope = wp.keyRandomScope;
    }
    if (typeof wp.keyMultiSelect === 'boolean') {
      cleanPool.keyMultiSelect = wp.keyMultiSelect;
    }
    if (
      wp.keyFilterTab === 'suggested' ||
      wp.keyFilterTab === 'all' ||
      wp.keyFilterTab === 'major' ||
      wp.keyFilterTab === 'minor'
    ) {
      cleanPool.keyFilterTab = wp.keyFilterTab;
    }
    if (Array.isArray(wp.selectedKeyIds)) {
      cleanPool.selectedKeyIds = wp.selectedKeyIds.filter(
        (id): id is string => {
          if (typeof id !== 'string') return false;
          const [k, t] = id.split(':');
          return VALID_KEY_SIGNATURES.has(k) && (t === 'major' || t === 'minor');
        }
      );
    }
    if (
      wp.minorModePreference === 'harmonic_minor' ||
      wp.minorModePreference === 'natural_minor' ||
      wp.minorModePreference === 'random'
    ) {
      cleanPool.minorModePreference = wp.minorModePreference;
    }
    snapshot.wizardPool = cleanPool;
  }

  return snapshot;
}

/**
 * 將題目參數與 seed 編碼為乾淨簡潔的 URLSearchParams
 */
export function encodeShareParams(
  input: ShareableExerciseParams
): URLSearchParams {
  const params = new URLSearchParams();
  const seedStr = parseSeedString(input.seed) ?? String(normalizeSeed(input.seed));

  const instrument = parseInstrument(input.instrument);
  const level = parseLevel(input.level);
  const timeSignature = parseTimeSignature(input.timeSignature);
  const keySignature = parseKeySignature(input.keySignature);
  const mode = parseMode(input.mode);
  const measureCount = parseMeasureCount(input.measureCount);
  const bpm = clampSafeBpm(input.bpm, DEFAULT_BPM);

  params.set('s', seedStr);
  params.set('i', instrument);
  params.set('l', String(level));
  params.set('ts', timeSignature);
  params.set('k', keySignature);
  params.set('m', mode);
  params.set('mc', String(measureCount));
  params.set('bpm', String(bpm));

  if (instrument === 'vocal_solo') {
    const vocalPart = parseVocalPart(input.vocalPart);
    params.set('vp', vocalPart);
    if (vocalPart === 'tenor') {
      params.set('tc', parseTenorClef(input.tenorClef));
    }
  }

  if (instrument === 'vocal_satb') {
    const focused = parseSatbFocusedPart(input.satbFocusedPart);
    if (focused) {
      params.set('fp', focused);
    }
  }

  const annotation = parseNoteAnnotation(input.noteAnnotation);
  if (annotation !== 'off') {
    params.set('na', annotation);
  }

  if (input.octaveTolerance === false) {
    params.set('oct', '0');
  }

  if (input.source === 'history') {
    params.set('src', 'history');
  }

  return params;
}

/**
 * 組合完整分享連結（支援傳入絕對網址 origin 或相對路徑 '/'）
 */
export function buildShareUrl(
  baseUrl: string,
  input: ShareableExerciseParams
): string {
  const query = encodeShareParams(input).toString();
  const cleanBase = baseUrl.split('?')[0].split('#')[0];
  return query ? `${cleanBase}?${query}` : cleanBase;
}

/**
 * 從 URLSearchParams、query 字串或物件安全解碼題目參數
 * - 若不存在有效 seed (`s`)，回傳 null（代表一般頁面進入，非分享連結）
 * - 其他欄位若缺漏或遭到竄改，一律安全降級為合法預設值並記錄於 warnings，絕不拋出例外
 */
export function decodeShareParams(
  rawInput:
    | URLSearchParams
    | string
    | Record<string, string | string[] | undefined>
    | null
    | undefined
): DecodedShareResult | null {
  if (!rawInput) return null;

  let sp: URLSearchParams;
  if (rawInput instanceof URLSearchParams) {
    sp = rawInput;
  } else if (typeof rawInput === 'string') {
    const queryPart = rawInput.includes('?')
      ? rawInput.slice(rawInput.indexOf('?') + 1)
      : rawInput;
    sp = new URLSearchParams(queryPart);
  } else {
    sp = new URLSearchParams();
    for (const [key, val] of Object.entries(rawInput)) {
      if (Array.isArray(val)) {
        if (val[0] !== undefined) sp.set(key, val[0]);
      } else if (typeof val === 'string') {
        sp.set(key, val);
      }
    }
  }

  const seed = parseSeedString(sp.get('s'));
  if (!seed) {
    return null;
  }

  const warnings: string[] = [];

  const instrument = parseInstrument(sp.get('i') ?? undefined, warnings);
  const vocalPart = parseVocalPart(sp.get('vp') ?? undefined, warnings);
  const tenorClef = parseTenorClef(sp.get('tc') ?? undefined, warnings);
  const level = parseLevel(sp.get('l') ?? undefined, warnings);
  const timeSignature = parseTimeSignature(sp.get('ts') ?? undefined, warnings);
  const keySignature = parseKeySignature(sp.get('k') ?? undefined, warnings);
  const mode = parseMode(sp.get('m') ?? undefined, warnings);
  const measureCount = parseMeasureCount(sp.get('mc') ?? undefined, warnings);

  const rawBpm = sp.get('bpm');
  let bpm = DEFAULT_BPM;
  if (rawBpm !== null && rawBpm !== '') {
    const parsedBpm = Number(rawBpm);
    if (!Number.isFinite(parsedBpm) || parsedBpm < MIN_BPM || parsedBpm > MAX_BPM) {
      warnings.push('bpm');
    }
    bpm = clampSafeBpm(parsedBpm, DEFAULT_BPM);
  }

  const noteAnnotation = parseNoteAnnotation(
    sp.get('na') ?? undefined,
    warnings
  );
  const octaveTolerance = parseOctaveTolerance(
    sp.get('oct') ?? undefined,
    warnings
  );
  const satbFocusedPart =
    instrument === 'vocal_satb'
      ? parseSatbFocusedPart(sp.get('fp') ?? undefined, warnings)
      : null;

  const source = sp.get('src') === 'history' ? 'history' : 'share';
  const normalizedSeed = normalizeSeed(seed);

  const scoreConfig: ScoreConfig = {
    instrument,
    vocalPart,
    tenorClef,
    level,
    timeSignature,
    keySignature,
    mode,
    measureCount,
    seed,
  };

  return {
    seed,
    normalizedSeed,
    scoreConfig,
    bpm,
    noteAnnotation,
    octaveTolerance,
    satbFocusedPart,
    source,
    warnings,
  };
}

/**
 * 從目前樂譜與練習狀態建構可分享之參數物件
 */
export function buildShareParamsFromScore(
  score: GeneratedScore,
  extras?: {
    bpm?: number;
    noteAnnotation?: NoteAnnotationMode;
    octaveTolerance?: boolean;
    satbFocusedPart?: VocalPartId | null;
    source?: 'share' | 'history';
  }
): ShareableExerciseParams {
  return {
    seed: String(score.seed),
    instrument: score.config.instrument,
    vocalPart: score.config.vocalPart ?? 'soprano',
    tenorClef: score.config.tenorClef ?? 'bass',
    level: score.config.level,
    timeSignature: score.config.timeSignature,
    keySignature: score.resolvedKey,
    mode: score.resolvedMode,
    measureCount: score.config.measureCount,
    bpm: extras?.bpm ?? score.recommendedBpm,
    noteAnnotation: extras?.noteAnnotation ?? 'off',
    octaveTolerance: extras?.octaveTolerance ?? true,
    satbFocusedPart: score.isSatb ? (extras?.satbFocusedPart ?? null) : null,
    source: extras?.source,
  };
}

/**
 * 從資料庫紀錄的 exercise_config 與 seed 轉換成分享／重練參數
 */
export function buildShareParamsFromRecord(
  seed: string,
  exerciseConfig: unknown,
  source: 'share' | 'history' = 'history'
): ShareableExerciseParams {
  const clean = sanitizeExerciseConfig(exerciseConfig);
  return {
    seed,
    instrument: clean.instrument,
    vocalPart: clean.vocalPart,
    tenorClef: clean.tenorClef,
    level: clean.level,
    timeSignature: clean.timeSignature,
    keySignature: clean.keySignature,
    mode: clean.mode,
    measureCount: clean.measureCount,
    bpm: clean.bpm,
    noteAnnotation: clean.noteAnnotation ?? 'off',
    octaveTolerance: clean.octaveTolerance ?? true,
    satbFocusedPart: clean.satbFocusedPart ?? null,
    source,
  };
}
