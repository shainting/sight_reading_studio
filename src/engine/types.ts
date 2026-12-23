/**
 * 演算法即時視奏系統核心資料結構定義
 * 本檔案為純 TypeScript 型別與常數，與任何 UI / VexFlow / Tone.js 實作完全解耦。
 */

/** 四分音符對應的內部整數時值單位（12 可精確整除全/二分/四分/八分/十六分、附點與三連音） */
export const UNITS_PER_QUARTER = 12;

export type InstrumentId =
  | 'piano'
  | 'violin'
  | 'cello'
  | 'vocal_solo'
  | 'vocal_satb';

export type VocalPartId = 'soprano' | 'alto' | 'tenor' | 'bass';
export type DifficultyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type TimeSignatureId =
  | '2/4'
  | '3/4'
  | '4/4'
  | '5/4'
  | '6/4'
  | '2/2'
  | '3/2'
  | '4/2'
  | '3/8'
  | '5/8'
  | '6/8'
  | '7/8'
  | '9/8'
  | '12/8';

/**
 * 調號基底（完整五度圈 0 ～ 7 個升降記號，共 15 個調號基底 × 大小調 = 30 個調性）
 * - 無升降：C (Am)
 * - 升記號：G (Em), D (Bm), A (F#m), E (C#m), B (G#m), F# (D#m), C# (A#m)
 * - 降記號：F (Dm), Bb (Gm), Eb (Cm), Ab (Fm), Db (Bbm), Gb (Ebm), Cb (Abm)
 */
export type KeySignatureId =
  | 'C'
  | 'G'
  | 'F'
  | 'D'
  | 'Bb'
  | 'A'
  | 'Eb'
  | 'E'
  | 'Ab'
  | 'B'
  | 'Db'
  | 'F#'
  | 'Gb'
  | 'C#'
  | 'Cb';
export type KeySelection = KeySignatureId | 'random';

/** 調式：大調、自然小調、和聲小調 */
export type ModeId = 'major' | 'natural_minor' | 'harmonic_minor';
export type ModeSelection = ModeId | 'random';

export type MeasureCount = 4 | 8 | 16;
/** 譜號類型（treble_8vb 為男高音八度低音高音譜號：記譜高八度、實際音高維持男高音音域） */
export type ClefType = 'treble' | 'bass' | 'treble_8vb';
/** 男高音單聲部可選譜號偏好 */
export type TenorClefChoice = 'bass' | 'treble';

/** 自然音名 */
export type NoteStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

/** 升降記號（含重升記號 '##'，用於 G♯/D♯/A♯ 和聲小調升高導音） */
export type AccidentalType = '#' | 'b' | '##' | null;

/** 隱含和聲級數（支援大調與自然／和聲小調） */
export type HarmonyDegree =
  | 'I'
  | 'ii'
  | 'IV'
  | 'V'
  | 'vi'
  | 'i'
  | 'iv'
  | 'v'
  | 'VI'
  | 'VII';

/** 聲部識別碼 */
export type VoiceId =
  | 'melody'
  | 'treble'
  | 'bass'
  | 'soprano'
  | 'alto'
  | 'tenor';

/** 音符時值代碼 */
export type DurationCode =
  | 'w'   // 全音符 (48 units)
  | 'hd'  // 附點二分音符 (36 units)
  | 'h'   // 二分音符 (24 units)
  | 'qd'  // 附點四分音符 (18 units)
  | 'q'   // 四分音符 (12 units)
  | '8d'  // 附點八分音符 (9 units)
  | '8'   // 八分音符 (6 units)
  | '16'; // 十六分音符 (3 units)

/** 各時值代碼對應之整數時值單位 */
export const DURATION_UNITS: Record<DurationCode, number> = {
  w: 48,
  hd: 36,
  h: 24,
  qd: 18,
  q: 12,
  '8d': 9,
  '8': 6,
  '16': 3,
};

/** 單一精確音高（保留正確樂理拼寫，避免等音誤拼） */
export interface Pitch {
  step: NoteStep;
  accidental: AccidentalType;
  octave: number;
  /** 標準 MIDI 音高編號（C4 = 60） */
  midi: number;
  /** VexFlow 鍵值格式，例如 'f#/4'、'bb/3'、'e#/4' */
  vexKey: string;
  /** Tone.js 安全發聲音高格式（由 MIDI 轉出標準音名，例：'F#4'、'F4'） */
  toneNote: string;
  /** 該音於當前調式音階中的級數索引（0 = 主音 Tonic .. 6 = 第七音） */
  scaleDegree: number;
  /** 在當前調性音階中的連續索引（跨八度單調遞增，便於計算級進／跳進度數） */
  diatonicIndex: number;
}

/** 小節內的單一節奏事件（單音、和弦或休止符） */
export interface ScoreEvent {
  /** 唯一識別碼（例：'m0-soprano-e2'），供游標同步與音符高亮使用 */
  id: string;
  isRest: boolean;
  /** 休止符為空陣列；單音長度為 1；和弦依音高由低至高排序 */
  pitches: Pitch[];
  duration: DurationCode;
  durationUnits: number;
  /** 在該小節中的起始時間單位（0 .. totalUnits - 1） */
  startUnitInMeasure: number;
  /** 在整首樂譜中的絕對起始時間單位 */
  startUnitGlobal: number;
}

/** 單一小節中的單一聲部 */
export interface MeasureVoice {
  voiceId: VoiceId;
  clef: ClefType;
  events: ScoreEvent[];
}

/** 單一小節資料結構 */
export interface ScoreMeasure {
  index: number;
  harmonyDegree: HarmonyDegree;
  totalUnits: number;
  /**
   * 聲部陣列：
   * - 單聲部（violin / cello / vocal_solo）：長度 1
   * - 鋼琴大譜表（piano）：長度 2（treble + bass）
   * - 人聲四部視唱（vocal_satb）：長度 4（soprano, alto, tenor, bass）
   */
  voices: MeasureVoice[];
}

/** 演算法樂譜生成器輸入設定 */
export interface ScoreConfig {
  instrument: InstrumentId;
  level: DifficultyLevel;
  timeSignature: TimeSignatureId;
  keySignature: KeySelection;
  /** 調式（大調／自然小調／和聲小調／隨機），未傳時預設 'major' */
  mode?: ModeSelection;
  /** 人聲單聲部視唱之聲部音域（未傳時預設 'soprano'） */
  vocalPart?: VocalPartId;
  /** 男高音單聲部譜號選擇（'bass' 低音譜號 | 'treble' 高音譜號 8vb；未傳時預設 'bass'） */
  tenorClef?: TenorClefChoice;
  measureCount: MeasureCount;
  /** 選填隨機種子；未傳入時會自動產生並回寫至 GeneratedScore.seed */
  seed?: number | string;
}

/** 演算法樂譜生成器標準輸出（完全獨立於渲染層） */
export interface GeneratedScore {
  /** 實際使用的 32-bit 無號整數 seed，用於精準重現樂譜 */
  seed: number;
  config: ScoreConfig;
  /** 實際採用之 VexFlow 調號基底（0～3 升降記號，如 'C', 'G', 'Bb'） */
  resolvedKey: KeySignatureId;
  /** 實際採用之調式（大調／自然小調／和聲小調） */
  resolvedMode: ModeId;
  /** 給 UI 顯示的完整調性名稱（例：'A 和聲小調 (無升降)'） */
  displayTonalityLabel: string;
  /** 是否為雙譜表大譜表（鋼琴或 SATB 四部縮譜） */
  isGrandStaff: boolean;
  /** 是否為四部混聲合唱（SATB） */
  isSatb: boolean;
  /** 拍號分子（4/4->4, 3/4->3, 2/4->2, 6/8->6 等） */
  beatsPerMeasure: number;
  /** 拍號分母（2、4 或 8） */
  beatValue: number;
  /** 不規則拍號（5/4、5/8、7/8）實際採用之拍群分組（例：[2, 3]、[3, 2]、[2, 2, 3]、[2, 3, 2]、[3, 2, 2]） */
  beatGrouping?: readonly number[];
  /** 每一小節總時值單位（4/4=48, 3/4=36, 2/4=24, 6/8=36 等） */
  unitsPerMeasure: number;
  /** 整首樂譜總時值單位 */
  totalUnits: number;
  recommendedBpm: number;
  measures: ScoreMeasure[];
}

/** 樂器音域邊界（MIDI） */
export interface MidiRange {
  min: number;
  max: number;
}

/** 單一難度等級的樂理與演奏規格 */
export interface DifficultySpec {
  level: DifficultyLevel;
  label: string;
  summary: string;
  recommendedBpm: number;
  /** 允許的最大音階跳進度數（例：2 表示最多三度，4 表示最多五度，7 表示八度） */
  maxLeapSteps: number;
  /** 級進移動目標機率（0..1） */
  stepwiseProbability: number;
  /** 大跳定義閾值（超過或等於此 diatonic steps 即視為大跳，後續需反向級進解決） */
  largeLeapThreshold: number;
  /** 是否允許休止符 */
  allowRests: boolean;
  /** 休止符出現機率上限 */
  restProbability: number;
  /** 各樂器與人聲聲部於此難度的音域限制（MIDI） */
  ranges: {
    pianoTreble: MidiRange;
    pianoBass: MidiRange;
    violin: MidiRange;
    cello: MidiRange;
    soprano: MidiRange;
    alto: MidiRange;
    tenor: MidiRange;
    bass: MidiRange;
  };
  /** 鋼琴左手伴奏型態 */
  pianoLeftHandStyle:
    | 'whole-root'
    | 'half-root-fifth'
    | 'open-fifth'
    | 'block-chords'
    | 'broken-triad'
    | 'alberti-arpeggio'
    | 'mixed-accompaniment'
    | 'virtuoso-accompaniment';
}

/** 游標移動模式：關閉 | 每拍定格 | 每拍平順（60fps 連續滑動） | 每音符移動 */
export type CursorMode = 'off' | 'beat_step' | 'beat_smooth' | 'note';

/** 給起音（Tuner Hint）模式（比照 Sight Reading Factory 五種起音類型） */
export type TunerHintType =
  | 'opening_pitch'
  | 'tonic'
  | 'tonic_block'
  | 'tonic_broken'
  | 'tonic_arpeggio_block';

/** 音符底下輔助標註模式（比照 Sight Reading Factory Annotations 並支援台灣常用簡譜與固定調） */
export type NoteAnnotationMode =
  | 'off'
  | 'solfege_movable'
  | 'solfege_fixed'
  | 'pitch_names'
  | 'scale_degrees'
  | 'counting';

/** SATB 混音狀態（控制各聲部開關與聚焦） */
export interface SatbMixerState {
  mutedParts: Record<VocalPartId, boolean>;
  focusedPart: VocalPartId | null;
}
