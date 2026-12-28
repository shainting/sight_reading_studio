/**
 * Zustand 全域練習狀態與設定管理 Store
 * 集中管理設定精靈參數、當前樂譜、播放狀態、SATB 四部混音與視奏挑戰模式狀態。
 */

import { create } from 'zustand';
import { generateScore } from '@/engine/generator';
import { KEY_SIGNATURE_IDS, TIME_SIGNATURE_IDS } from '@/engine/musicTheory';
import { createPrng, normalizeSeed } from '@/engine/prng';
import type { AssessmentStrictness } from '@/engine/assessmentTypes';
import type { PlaybackCursor, PlaybackStatus } from '@/engine/audioPlayer';
import {
  EXERCISE_CONFIG_SCHEMA_VERSION,
  sanitizeExerciseConfig,
  type DecodedShareResult,
  type ExerciseConfigSnapshot,
} from '@/engine/shareCodec';
import type {
  CursorMode,
  DifficultyLevel,
  GeneratedScore,
  KeySignatureId,
  ModeId,
  NoteAnnotationMode,
  SatbMixerState,
  ScoreConfig,
  TimeSignatureId,
  TunerHintType,
  VocalPartId,
} from '@/engine/types';

export type AppView = 'home' | 'wizard' | 'studio';
export type ChallengePhase = 'idle' | 'studying' | 'playing' | 'completed';

/** 本機最近練習紀錄（Guest-First 離線與自由練習紀錄，僅存輕量配方 JSON） */
export interface LocalRecentExercise {
  id: string;
  createdAt: string;
  seed: string;
  exerciseConfig: ExerciseConfigSnapshot;
  isRandomTime: boolean;
  isRandomKey: boolean;
}

export const RECENT_EXERCISES_STORAGE_KEY = 'sightread-studio:recent-exercises';
const MAX_LOCAL_RECENT_EXERCISES = 20;

export function loadLocalRecentExercises(): LocalRecentExercise[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_EXERCISES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned: LocalRecentExercise[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || typeof obj.seed !== 'string') continue;
      cleaned.push({
        id: obj.id,
        createdAt:
          typeof obj.createdAt === 'string'
            ? obj.createdAt
            : new Date().toISOString(),
        seed: obj.seed,
        exerciseConfig: sanitizeExerciseConfig(obj.exerciseConfig),
        isRandomTime: Boolean(obj.isRandomTime),
        isRandomKey: Boolean(obj.isRandomKey),
      });
    }
    return cleaned.slice(0, MAX_LOCAL_RECENT_EXERCISES);
  } catch {
    return [];
  }
}

export function saveLocalRecentExercises(
  items: readonly LocalRecentExercise[]
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RECENT_EXERCISES_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_LOCAL_RECENT_EXERCISES))
    );
  } catch {
    // 忽略隱私模式或禁用儲存空間之環境
  }
}

/** 影片風格設定精靈之步驟識別碼 */
export type WizardStep = 'instrument' | 'level' | 'time' | 'key' | 'mode';

/** 調號選擇頁籤（對應影片 Suggested / All / Major / Minor） */
export type KeyFilterTab = 'suggested' | 'all' | 'major' | 'minor';

/** 調號隨機範圍（null 代表使用使用者明確選取的調號清單） */
export type KeyRandomScope = 'suggested' | 'all' | 'major' | 'minor' | null;

/** 小調預設調式偏好 */
export type MinorModePreference = 'harmonic_minor' | 'natural_minor' | 'random';

/** 單一調性選項 ID（格式：'<KeySignatureId>:major' | '<KeySignatureId>:minor'） */
export type KeyChoiceId = `${KeySignatureId}:${'major' | 'minor'}`;

export interface KeyChoiceItem {
  id: KeyChoiceId;
  key: KeySignatureId;
  tonality: 'major' | 'minor';
}

export const ALL_MAJOR_KEY_CHOICES: readonly KeyChoiceItem[] = KEY_SIGNATURE_IDS.map(
  (key) => ({
    id: `${key}:major` as KeyChoiceId,
    key,
    tonality: 'major' as const,
  })
);

export const ALL_MINOR_KEY_CHOICES: readonly KeyChoiceItem[] = KEY_SIGNATURE_IDS.map(
  (key) => ({
    id: `${key}:minor` as KeyChoiceId,
    key,
    tonality: 'minor' as const,
  })
);

export const ALL_KEY_CHOICES: readonly KeyChoiceItem[] = [
  ...ALL_MAJOR_KEY_CHOICES,
  ...ALL_MINOR_KEY_CHOICES,
];

/** 依難度等級回傳建議練習調號清單（循序漸進由 0 升降推進至全部 30 個大小調） */
export function getSuggestedKeyChoices(level: DifficultyLevel): KeyChoiceItem[] {
  const ids: KeyChoiceId[] =
    level === 1
      ? ['C:major', 'G:major', 'F:major']
      : level === 2
        ? ['C:major', 'G:major', 'F:major', 'D:major', 'Bb:major']
        : level === 3
          ? ['C:major', 'G:major', 'F:major', 'D:major', 'Bb:major', 'C:minor']
          : level === 4
            ? [
                'C:major',
                'G:major',
                'F:major',
                'D:major',
                'Bb:major',
                'C:minor',
                'G:minor',
                'F:minor',
              ]
            : level === 5
              ? [
                  'C:major',
                  'G:major',
                  'F:major',
                  'D:major',
                  'Bb:major',
                  'A:major',
                  'Eb:major',
                  'C:minor',
                  'G:minor',
                  'F:minor',
                  'D:minor',
                  'Bb:minor',
                ]
              : level === 6
                ? [
                    'C:major',
                    'G:major',
                    'F:major',
                    'D:major',
                    'Bb:major',
                    'A:major',
                    'Eb:major',
                    'E:major',
                    'Ab:major',
                    'C:minor',
                    'G:minor',
                    'F:minor',
                    'D:minor',
                    'Bb:minor',
                    'A:minor',
                    'Eb:minor',
                  ]
                : level === 7
                  ? [
                      'C:major',
                      'G:major',
                      'F:major',
                      'D:major',
                      'Bb:major',
                      'A:major',
                      'Eb:major',
                      'E:major',
                      'Ab:major',
                      'B:major',
                      'Db:major',
                      'C:minor',
                      'G:minor',
                      'F:minor',
                      'D:minor',
                      'Bb:minor',
                      'A:minor',
                      'Eb:minor',
                      'E:minor',
                      'Ab:minor',
                    ]
                  : ALL_KEY_CHOICES.map((item) => item.id);

  return ids.map((id) => {
    const [key, tonality] = id.split(':') as [KeySignatureId, 'major' | 'minor'];
    return { id, key, tonality };
  });
}

export function parseKeyChoiceId(id: KeyChoiceId): KeyChoiceItem {
  const [key, tonality] = id.split(':') as [KeySignatureId, 'major' | 'minor'];
  return { id, key, tonality };
}

/** 速度（BPM）系統預設值、合法範圍與 localStorage 儲存鍵 */
export const DEFAULT_BPM = 60;
export const MIN_BPM = 40;
export const MAX_BPM = 300;
export const BPM_STORAGE_KEY = 'sightread-studio:last-bpm';

export function clampBpm(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BPM;
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(value)));
}

export function loadSavedBpm(): number {
  if (typeof window === 'undefined') return DEFAULT_BPM;
  try {
    const raw = window.localStorage.getItem(BPM_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return DEFAULT_BPM;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_BPM;
    return clampBpm(parsed);
  } catch {
    return DEFAULT_BPM;
  }
}

export function saveBpm(bpm: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BPM_STORAGE_KEY, String(clampBpm(bpm)));
  } catch {
    // 忽略隱私模式或禁用儲存空間的瀏覽器環境
  }
}

const INITIAL_SATB_MIXER: SatbMixerState = {
  mutedParts: {
    soprano: false,
    alto: false,
    tenor: false,
    bass: false,
  },
  focusedPart: null,
};

export interface PracticeState {
  // 畫面路由狀態
  view: AppView;
  wizardStep: WizardStep;

  // 練習設定與目前樂譜
  config: ScoreConfig;
  currentScore: GeneratedScore | null;
  questionNumber: number;

  // 拍號與調號單選／多選抽題池（對應影片互動模式）
  timeSigMultiSelect: boolean;
  timeSigRandom: boolean;
  selectedTimeSigs: TimeSignatureId[];

  keyMultiSelect: boolean;
  keyFilterTab: KeyFilterTab;
  keyRandomScope: KeyRandomScope;
  selectedKeyIds: KeyChoiceId[];
  minorModePreference: MinorModePreference;

  // 播放與視覺輔助控制
  bpm: number;
  pitchSoundEnabled: boolean;
  metronomeEnabled: boolean;
  subdivideMetronomeBeat: boolean;
  countInEnabled: boolean;
  loopEnabled: boolean;
  cursorMode: CursorMode;
  tunerHintType: TunerHintType;
  scoreZoom: number;
  noteAnnotation: NoteAnnotationMode;
  showMeasureNumbers: boolean;
  showHarmonyHints: boolean;
  disappearingMeasures: boolean;

  // SATB 四部視唱混音狀態
  satbMixer: SatbMixerState;

  // 視唱評分偏好（支援跨題目保留、分享連結還原與常用設定組套用）
  assessmentStrictness: AssessmentStrictness;
  octaveTolerance: boolean;

  // 分享連結／歷史重練橫幅狀態
  sharedScoreBanner: {
    active: boolean;
    source: 'share' | 'history' | null;
  };

  // 本機最近練習紀錄（供首頁「最近練習」清單顯示，含未登入訪客）
  localRecentExercises: LocalRecentExercise[];

  // 視奏挑戰模式（倒數讀譜後自動開彈）
  challengeMode: boolean;
  studyDurationSec: number;
  challengePhase: ChallengePhase;
  studyRemainingSec: number;

  // 即時播放同步狀態
  playbackStatus: PlaybackStatus;
  countInBeat: { beat: number; total: number } | null;
  cursor: PlaybackCursor | null;

  // Actions
  setWizardStep: (step: WizardStep) => void;
  updateConfig: (partial: Partial<ScoreConfig>) => void;

  setTimeSigMultiSelect: (enabled: boolean) => void;
  selectRandomTimeSig: () => void;
  toggleTimeSig: (ts: TimeSignatureId) => void;

  setKeyMultiSelect: (enabled: boolean) => void;
  setKeyFilterTab: (tab: KeyFilterTab) => void;
  selectRandomKeyScope: (scope: Exclude<KeyRandomScope, null>) => void;
  toggleKeyChoice: (id: KeyChoiceId) => void;
  setMinorModePreference: (pref: MinorModePreference) => void;

  startPractice: (customSeed?: string) => GeneratedScore;
  generateNextScore: () => GeneratedScore;
  regenerateWithSeed: (seedInput: string) => GeneratedScore;
  loadExerciseFromParams: (decoded: DecodedShareResult) => GeneratedScore;
  applySavedPreset: (rawConfig: unknown) => ExerciseConfigSnapshot;
  dismissSharedScoreBanner: () => void;
  openHome: () => void;
  openWizard: (step?: WizardStep) => void;
  backToWizard: (step?: WizardStep) => void;
  hydrateLocalRecentExercises: () => void;

  setBpm: (bpm: number) => void;
  hydrateSavedBpm: () => void;
  setAssessmentStrictness: (strictness: AssessmentStrictness) => void;
  setOctaveTolerance: (enabled: boolean) => void;
  setPitchSoundEnabled: (enabled: boolean) => void;
  setMetronomeEnabled: (enabled: boolean) => void;
  setSubdivideMetronomeBeat: (enabled: boolean) => void;
  setCountInEnabled: (enabled: boolean) => void;
  setLoopEnabled: (enabled: boolean) => void;
  setCursorMode: (mode: CursorMode) => void;
  setTunerHintType: (type: TunerHintType) => void;
  setScoreZoom: (zoom: number) => void;
  setNoteAnnotation: (mode: NoteAnnotationMode) => void;
  setShowMeasureNumbers: (show: boolean) => void;
  setShowHarmonyHints: (show: boolean) => void;
  setDisappearingMeasures: (enabled: boolean) => void;

  toggleSatbMute: (part: VocalPartId) => SatbMixerState;
  toggleSatbFocus: (part: VocalPartId) => SatbMixerState;
  resetSatbMixer: () => SatbMixerState;

  setChallengeMode: (enabled: boolean) => void;
  setStudyDurationSec: (seconds: number) => void;
  setChallengePhase: (phase: ChallengePhase) => void;
  setStudyRemainingSec: (seconds: number) => void;

  setPlaybackStatus: (status: PlaybackStatus) => void;
  setCountInBeat: (info: { beat: number; total: number } | null) => void;
  setCursor: (cursor: PlaybackCursor | null) => void;
}

const DEFAULT_CONFIG: ScoreConfig = {
  instrument: 'piano',
  vocalPart: 'soprano',
  tenorClef: 'bass',
  level: 2,
  timeSignature: '4/4',
  keySignature: 'C',
  mode: 'major',
  measureCount: 8,
};

function createFreshSeed(): number {
  return Math.floor(Math.random() * 900_000_000) + 100_000_000;
}

/**
 * 依據目前 Store 中的單選／多選拍號池與調號池，透過 seed 確定性解析出單次生成的 ScoreConfig
 */
function buildResolvedScoreConfig(
  state: PracticeState,
  seedValue: number | string
): ScoreConfig {
  const normalized = normalizeSeed(seedValue);
  // 以獨立混合常數衍生的 PRNG 抽取拍號與調號，不干擾樂譜內部音符生成序列
  const poolPrng = createPrng((normalized ^ 0x9e3779b9) >>> 0);

  // 1. 解析拍號
  const timePool =
    state.timeSigRandom || state.selectedTimeSigs.length === 0
      ? TIME_SIGNATURE_IDS
      : state.selectedTimeSigs;
  const resolvedTimeSig =
    timePool.length === 1 ? timePool[0] : poolPrng.pick(timePool);

  // 2. 解析調號與調式
  let keyPool: readonly KeyChoiceItem[];
  if (state.keyRandomScope === 'suggested') {
    keyPool = getSuggestedKeyChoices(state.config.level);
  } else if (state.keyRandomScope === 'all') {
    keyPool = ALL_KEY_CHOICES;
  } else if (state.keyRandomScope === 'major') {
    keyPool = ALL_MAJOR_KEY_CHOICES;
  } else if (state.keyRandomScope === 'minor') {
    keyPool = ALL_MINOR_KEY_CHOICES;
  } else if (state.selectedKeyIds.length > 0) {
    keyPool = state.selectedKeyIds.map(parseKeyChoiceId);
  } else {
    keyPool = getSuggestedKeyChoices(state.config.level);
  }

  const chosenKeyItem =
    keyPool.length === 1 ? keyPool[0] : poolPrng.pick(keyPool);

  let resolvedMode: ModeId;
  if (chosenKeyItem.tonality === 'major') {
    resolvedMode = 'major';
  } else if (state.minorModePreference === 'random') {
    resolvedMode = poolPrng.pick(['natural_minor', 'harmonic_minor'] as const);
  } else {
    resolvedMode = state.minorModePreference;
  }

  return {
    ...state.config,
    timeSignature: resolvedTimeSig,
    keySignature: chosenKeyItem.key,
    mode: resolvedMode,
    seed: seedValue,
  };
}

function buildLocalRecentEntry(
  state: PracticeState,
  score: GeneratedScore
): LocalRecentExercise {
  const isRandomTime =
    state.timeSigRandom || state.selectedTimeSigs.length !== 1;
  const isRandomKey =
    state.keyRandomScope !== null || state.selectedKeyIds.length !== 1;
  const exerciseConfig: ExerciseConfigSnapshot = {
    schemaVersion: EXERCISE_CONFIG_SCHEMA_VERSION,
    instrument: score.config.instrument,
    vocalPart: score.config.vocalPart ?? 'soprano',
    tenorClef: score.config.tenorClef ?? 'bass',
    level: score.config.level,
    timeSignature: score.config.timeSignature,
    keySignature: score.resolvedKey,
    mode: score.resolvedMode,
    measureCount: score.config.measureCount,
    bpm: state.bpm,
    noteAnnotation: state.noteAnnotation,
    octaveTolerance: state.octaveTolerance,
    strictness: state.assessmentStrictness,
    satbFocusedPart: score.isSatb ? state.satbMixer.focusedPart : null,
    challengeMode: state.challengeMode,
    wizardPool: {
      timeSigRandom: state.timeSigRandom,
      timeSigMultiSelect: state.timeSigMultiSelect,
      selectedTimeSigs: state.selectedTimeSigs,
      keyRandomScope: state.keyRandomScope,
      keyMultiSelect: state.keyMultiSelect,
      keyFilterTab: state.keyFilterTab,
      selectedKeyIds: state.selectedKeyIds,
      minorModePreference: state.minorModePreference,
    },
  };

  return {
    id: `local-${Date.now()}-${score.seed}`,
    createdAt: new Date().toISOString(),
    seed: String(score.seed),
    exerciseConfig,
    isRandomTime,
    isRandomKey,
  };
}

function appendLocalRecent(
  prev: readonly LocalRecentExercise[],
  nextItem: LocalRecentExercise
): LocalRecentExercise[] {
  const deduped = prev.filter((item) => item.seed !== nextItem.seed);
  const updated = [nextItem, ...deduped].slice(0, MAX_LOCAL_RECENT_EXERCISES);
  saveLocalRecentExercises(updated);
  return updated;
}

export const usePracticeStore = create<PracticeState>((set, get) => ({
  view: 'home',
  wizardStep: 'instrument',
  config: DEFAULT_CONFIG,
  currentScore: null,
  questionNumber: 0,

  timeSigMultiSelect: false,
  timeSigRandom: true,
  selectedTimeSigs: [],

  keyMultiSelect: false,
  keyFilterTab: 'suggested',
  keyRandomScope: 'suggested',
  selectedKeyIds: [],
  minorModePreference: 'harmonic_minor',

  bpm: DEFAULT_BPM,
  pitchSoundEnabled: true,
  metronomeEnabled: true,
  subdivideMetronomeBeat: false,
  countInEnabled: true,
  loopEnabled: false,
  cursorMode: 'beat_smooth',
  tunerHintType: 'tonic_arpeggio_block',
  scoreZoom: 100,
  noteAnnotation: 'off',
  showMeasureNumbers: true,
  showHarmonyHints: false,
  disappearingMeasures: false,

  satbMixer: INITIAL_SATB_MIXER,

  assessmentStrictness: 'moderate',
  octaveTolerance: true,

  sharedScoreBanner: {
    active: false,
    source: null,
  },

  localRecentExercises: [],

  challengeMode: false,
  studyDurationSec: 15,
  challengePhase: 'idle',
  studyRemainingSec: 15,

  playbackStatus: 'idle',
  countInBeat: null,
  cursor: null,

  setWizardStep: (step) => set({ wizardStep: step }),

  updateConfig: (partial) =>
    set((state) => ({
      config: { ...state.config, ...partial },
    })),

  setTimeSigMultiSelect: (enabled) =>
    set((state) => {
      if (!enabled && state.selectedTimeSigs.length > 1) {
        return {
          timeSigMultiSelect: false,
          selectedTimeSigs: [state.selectedTimeSigs[0]],
          config: { ...state.config, timeSignature: state.selectedTimeSigs[0] },
        };
      }
      return { timeSigMultiSelect: enabled };
    }),

  selectRandomTimeSig: () =>
    set({
      timeSigRandom: true,
      selectedTimeSigs: [],
    }),

  toggleTimeSig: (ts) =>
    set((state) => {
      if (!state.timeSigMultiSelect) {
        return {
          timeSigRandom: false,
          selectedTimeSigs: [ts],
          config: { ...state.config, timeSignature: ts },
        };
      }

      const exists = state.selectedTimeSigs.includes(ts);
      const nextList = exists
        ? state.selectedTimeSigs.filter((item) => item !== ts)
        : [...state.selectedTimeSigs, ts];

      if (nextList.length === 0) {
        return {
          timeSigRandom: true,
          selectedTimeSigs: [],
        };
      }

      return {
        timeSigRandom: false,
        selectedTimeSigs: nextList,
        config: { ...state.config, timeSignature: nextList[0] },
      };
    }),

  setKeyMultiSelect: (enabled) =>
    set((state) => {
      if (!enabled && state.selectedKeyIds.length > 1) {
        const first = parseKeyChoiceId(state.selectedKeyIds[0]);
        return {
          keyMultiSelect: false,
          selectedKeyIds: [first.id],
          config: {
            ...state.config,
            keySignature: first.key,
            mode:
              first.tonality === 'major'
                ? 'major'
                : state.minorModePreference === 'random'
                  ? 'harmonic_minor'
                  : state.minorModePreference,
          },
        };
      }
      return { keyMultiSelect: enabled };
    }),

  setKeyFilterTab: (tab) => set({ keyFilterTab: tab }),

  selectRandomKeyScope: (scope) =>
    set({
      keyRandomScope: scope,
      selectedKeyIds: [],
    }),

  toggleKeyChoice: (id) =>
    set((state) => {
      const parsed = parseKeyChoiceId(id);
      const nextMode =
        parsed.tonality === 'major'
          ? 'major'
          : state.minorModePreference === 'random'
            ? 'harmonic_minor'
            : state.minorModePreference;

      if (!state.keyMultiSelect) {
        return {
          keyRandomScope: null,
          selectedKeyIds: [id],
          config: {
            ...state.config,
            keySignature: parsed.key,
            mode: nextMode,
          },
        };
      }

      const exists = state.selectedKeyIds.includes(id);
      const nextList = exists
        ? state.selectedKeyIds.filter((item) => item !== id)
        : [...state.selectedKeyIds, id];

      if (nextList.length === 0) {
        return {
          keyRandomScope: state.keyFilterTab,
          selectedKeyIds: [],
        };
      }

      const first = parseKeyChoiceId(nextList[0]);
      return {
        keyRandomScope: null,
        selectedKeyIds: nextList,
        config: {
          ...state.config,
          keySignature: first.key,
          mode:
            first.tonality === 'major'
              ? 'major'
              : state.minorModePreference === 'random'
                ? 'harmonic_minor'
                : state.minorModePreference,
        },
      };
    }),

  setMinorModePreference: (pref) => set({ minorModePreference: pref }),

  startPractice: (customSeed) => {
    const state = get();
    const seedValue =
      customSeed && customSeed.trim().length > 0
        ? customSeed.trim()
        : createFreshSeed();
    const resolvedConfig = buildResolvedScoreConfig(state, seedValue);
    const score = generateScore(resolvedConfig);
    const nextRecents = appendLocalRecent(
      state.localRecentExercises,
      buildLocalRecentEntry(state, score)
    );

    set({
      view: 'studio',
      currentScore: score,
      questionNumber: 1,
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      sharedScoreBanner: { active: false, source: null },
      localRecentExercises: nextRecents,
      challengePhase: state.challengeMode ? 'studying' : 'idle',
      studyRemainingSec: state.studyDurationSec,
    });
    return score;
  },

  generateNextScore: () => {
    const state = get();
    const resolvedConfig = buildResolvedScoreConfig(state, createFreshSeed());
    const score = generateScore(resolvedConfig);
    const nextRecents = appendLocalRecent(
      state.localRecentExercises,
      buildLocalRecentEntry(state, score)
    );

    set({
      currentScore: score,
      questionNumber: state.questionNumber + 1,
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      sharedScoreBanner: { active: false, source: null },
      localRecentExercises: nextRecents,
      challengePhase: state.challengeMode ? 'studying' : 'idle',
      studyRemainingSec: state.studyDurationSec,
    });
    return score;
  },

  regenerateWithSeed: (seedInput) => {
    const state = get();
    const resolvedConfig = buildResolvedScoreConfig(
      state,
      seedInput.trim() || createFreshSeed()
    );
    const score = generateScore(resolvedConfig);

    set({
      currentScore: score,
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      challengePhase: state.challengeMode ? 'studying' : 'idle',
      studyRemainingSec: state.studyDurationSec,
    });
    return score;
  },

  loadExerciseFromParams: (decoded) => {
    const score = generateScore(decoded.scoreConfig);
    const clampedBpm = clampBpm(decoded.bpm);
    saveBpm(clampedBpm);

    const tonality: 'major' | 'minor' =
      score.resolvedMode === 'major' ? 'major' : 'minor';
    const keyChoiceId: KeyChoiceId = `${score.resolvedKey}:${tonality}`;
    const nextSatbMixer: SatbMixerState = {
      mutedParts: { soprano: false, alto: false, tenor: false, bass: false },
      focusedPart: score.isSatb ? decoded.satbFocusedPart : null,
    };

    set({
      view: 'studio',
      config: {
        instrument: score.config.instrument,
        vocalPart: score.config.vocalPart ?? 'soprano',
        tenorClef: score.config.tenorClef ?? 'bass',
        level: score.config.level,
        timeSignature: score.config.timeSignature,
        keySignature: score.resolvedKey,
        mode: score.resolvedMode,
        measureCount: score.config.measureCount,
      },
      timeSigMultiSelect: false,
      timeSigRandom: false,
      selectedTimeSigs: [score.config.timeSignature],
      keyMultiSelect: false,
      keyRandomScope: null,
      selectedKeyIds: [keyChoiceId],
      minorModePreference:
        score.resolvedMode === 'natural_minor'
          ? 'natural_minor'
          : 'harmonic_minor',
      bpm: clampedBpm,
      noteAnnotation: decoded.noteAnnotation,
      octaveTolerance: decoded.octaveTolerance,
      satbMixer: nextSatbMixer,
      currentScore: score,
      questionNumber: 1,
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      challengeMode: false,
      challengePhase: 'idle',
      sharedScoreBanner: {
        active: true,
        source: decoded.source,
      },
    });
    return score;
  },

  applySavedPreset: (rawConfig) => {
    const clean = sanitizeExerciseConfig(rawConfig);
    const clampedBpm = clampBpm(clean.bpm);
    saveBpm(clampedBpm);

    const tonality: 'major' | 'minor' =
      clean.mode === 'major' ? 'major' : 'minor';
    const fallbackKeyId: KeyChoiceId = `${clean.keySignature}:${tonality}`;
    const pool = clean.wizardPool;

    const nextSelectedTimeSigs =
      pool?.selectedTimeSigs && pool.selectedTimeSigs.length > 0
        ? pool.selectedTimeSigs
        : pool?.timeSigRandom
          ? []
          : [clean.timeSignature];

    const nextTimeSigRandom =
      pool?.timeSigRandom !== undefined
        ? pool.timeSigRandom
        : nextSelectedTimeSigs.length === 0;

    const nextSelectedKeyIds =
      pool?.selectedKeyIds && pool.selectedKeyIds.length > 0
        ? (pool.selectedKeyIds as KeyChoiceId[])
        : pool?.keyRandomScope
          ? []
          : [fallbackKeyId];

    const nextKeyRandomScope =
      pool?.keyRandomScope !== undefined
        ? pool.keyRandomScope
        : nextSelectedKeyIds.length === 0
          ? 'suggested'
          : null;

    set((state) => ({
      config: {
        instrument: clean.instrument,
        vocalPart: clean.vocalPart,
        tenorClef: clean.tenorClef,
        level: clean.level,
        timeSignature: clean.timeSignature,
        keySignature: clean.keySignature,
        mode: clean.mode,
        measureCount: clean.measureCount,
      },
      timeSigMultiSelect: pool?.timeSigMultiSelect ?? false,
      timeSigRandom: nextTimeSigRandom,
      selectedTimeSigs: nextSelectedTimeSigs,
      keyMultiSelect: pool?.keyMultiSelect ?? false,
      keyFilterTab: pool?.keyFilterTab ?? 'suggested',
      keyRandomScope: nextKeyRandomScope,
      selectedKeyIds: nextSelectedKeyIds,
      minorModePreference:
        pool?.minorModePreference ??
        (clean.mode === 'natural_minor' ? 'natural_minor' : 'harmonic_minor'),
      bpm: clampedBpm,
      noteAnnotation: clean.noteAnnotation ?? state.noteAnnotation,
      octaveTolerance: clean.octaveTolerance ?? state.octaveTolerance,
      assessmentStrictness: clean.strictness ?? state.assessmentStrictness,
      pitchSoundEnabled: clean.pitchSoundEnabled ?? state.pitchSoundEnabled,
      metronomeEnabled: clean.metronomeEnabled ?? state.metronomeEnabled,
      subdivideMetronomeBeat:
        clean.subdivideMetronomeBeat ?? state.subdivideMetronomeBeat,
      countInEnabled: clean.countInEnabled ?? state.countInEnabled,
      cursorMode: clean.cursorMode ?? state.cursorMode,
      tunerHintType: clean.tunerHintType ?? state.tunerHintType,
      challengeMode: clean.challengeMode ?? state.challengeMode,
      satbMixer:
        clean.instrument === 'vocal_satb' && clean.satbFocusedPart
          ? {
              mutedParts: {
                soprano: false,
                alto: false,
                tenor: false,
                bass: false,
              },
              focusedPart: clean.satbFocusedPart,
            }
          : INITIAL_SATB_MIXER,
    }));

    return clean;
  },

  dismissSharedScoreBanner: () =>
    set({
      sharedScoreBanner: { active: false, source: null },
    }),

  openHome: () =>
    set({
      view: 'home',
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      challengePhase: 'idle',
      sharedScoreBanner: { active: false, source: null },
    }),

  openWizard: (step) =>
    set({
      view: 'wizard',
      wizardStep: step ?? 'instrument',
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      challengePhase: 'idle',
      sharedScoreBanner: { active: false, source: null },
    }),

  backToWizard: (step) =>
    set((state) => ({
      view: 'wizard',
      wizardStep: step ?? state.wizardStep,
      playbackStatus: 'idle',
      countInBeat: null,
      cursor: null,
      challengePhase: 'idle',
      sharedScoreBanner: { active: false, source: null },
    })),

  hydrateLocalRecentExercises: () => {
    set({ localRecentExercises: loadLocalRecentExercises() });
  },

  setBpm: (bpm) => {
    const next = clampBpm(bpm);
    saveBpm(next);
    set({ bpm: next });
  },
  hydrateSavedBpm: () => {
    set({ bpm: loadSavedBpm() });
  },
  setAssessmentStrictness: (strictness) =>
    set({ assessmentStrictness: strictness }),
  setOctaveTolerance: (enabled) => set({ octaveTolerance: enabled }),
  setPitchSoundEnabled: (enabled) => set({ pitchSoundEnabled: enabled }),
  setMetronomeEnabled: (enabled) => set({ metronomeEnabled: enabled }),
  setSubdivideMetronomeBeat: (enabled) => set({ subdivideMetronomeBeat: enabled }),
  setCountInEnabled: (enabled) => set({ countInEnabled: enabled }),
  setLoopEnabled: (enabled) => set({ loopEnabled: enabled }),
  setCursorMode: (mode) => set({ cursorMode: mode }),
  setTunerHintType: (type) => set({ tunerHintType: type }),
  setScoreZoom: (zoom) =>
    set({ scoreZoom: Math.max(50, Math.min(200, Math.round(zoom))) }),
  setNoteAnnotation: (mode) => set({ noteAnnotation: mode }),
  setShowMeasureNumbers: (show) => set({ showMeasureNumbers: show }),
  setShowHarmonyHints: (show) => set({ showHarmonyHints: show }),
  setDisappearingMeasures: (enabled) => set({ disappearingMeasures: enabled }),

  toggleSatbMute: (part) => {
    const current = get().satbMixer;
    const nextMuted = !current.mutedParts[part];
    const next: SatbMixerState = {
      mutedParts: {
        ...current.mutedParts,
        [part]: nextMuted,
      },
      focusedPart:
        nextMuted && current.focusedPart === part ? null : current.focusedPart,
    };
    set({ satbMixer: next });
    return next;
  },

  toggleSatbFocus: (part) => {
    const current = get().satbMixer;
    const nextFocused = current.focusedPart === part ? null : part;
    const next: SatbMixerState = {
      mutedParts:
        nextFocused !== null
          ? { ...current.mutedParts, [part]: false }
          : { ...current.mutedParts },
      focusedPart: nextFocused,
    };
    set({ satbMixer: next });
    return next;
  },

  resetSatbMixer: () => {
    const fresh: SatbMixerState = {
      mutedParts: { soprano: false, alto: false, tenor: false, bass: false },
      focusedPart: null,
    };
    set({ satbMixer: fresh });
    return fresh;
  },

  setChallengeMode: (enabled) =>
    set((state) => ({
      challengeMode: enabled,
      challengePhase: enabled ? 'studying' : 'idle',
      studyRemainingSec: state.studyDurationSec,
      countInEnabled: enabled ? true : state.countInEnabled,
    })),

  setStudyDurationSec: (seconds) =>
    set({
      studyDurationSec: seconds,
      studyRemainingSec: seconds,
    }),

  setChallengePhase: (phase) => set({ challengePhase: phase }),
  setStudyRemainingSec: (seconds) => set({ studyRemainingSec: seconds }),

  setPlaybackStatus: (status) => set({ playbackStatus: status }),
  setCountInBeat: (info) => set({ countInBeat: info }),
  setCursor: (cursor) => set({ cursor }),
}));
