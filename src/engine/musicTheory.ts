/**
 * 樂理核心模組
 * 定義大調與自然／和聲小調音階拼寫、MIDI 換算、器樂與人聲（單聲部／SATB）音域、
 * Level 1～6 難度規格與大小調功能性隱含和聲進行。
 */

import type {
  AccidentalType,
  ClefType,
  DifficultyLevel,
  DifficultySpec,
  GeneratedScore,
  HarmonyDegree,
  InstrumentId,
  KeySelection,
  KeySignatureId,
  MeasureCount,
  MidiRange,
  ModeId,
  ModeSelection,
  NoteAnnotationMode,
  NoteStep,
  Pitch,
  ScoreEvent,
  TenorClefChoice,
  TimeSignatureId,
  TunerHintType,
  VocalPartId,
} from './types';
import type { Prng } from './prng';

/** 各自然音名在單一八度內相對於 C 的半音數 */
const STEP_SEMITONE: Record<NoteStep, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/** 供 Tone.js 發聲使用之標準 12 平均律音名（徹底避免 E# / Cb 等異名同音相容性問題） */
const CHROMATIC_TONE_NAMES = [
  'C',
  'C#',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;

/** 調號音階中單一音級的定義 */
export interface ScaleNoteDef {
  step: NoteStep;
  accidental: AccidentalType;
}

/** 調號規格定義（包含大調與同調號之關係自然／和聲小調） */
export interface KeySignatureSpec {
  id: KeySignatureId;
  label: string;
  minorTonicLabel: string;
  /** 升降記號數量（正為升記號，負為降記號） */
  fifths: number;
  /** 該大調 7 個音階音（度數 0..6，0 = 大調主音） */
  scale: readonly ScaleNoteDef[];
  /** 關係自然小調 7 個音階音（度數 0..6，0 = 小調主音） */
  naturalMinorScale: readonly ScaleNoteDef[];
  /** 關係和聲小調 7 個音階音（第 7 音升高半音作為導音） */
  harmonicMinorScale: readonly ScaleNoteDef[];
  /** 大調音階 pitch class 集合（0..11） */
  pitchClasses: ReadonlySet<number>;
  /** 自然小調 pitch class 集合 */
  naturalMinorPitchClasses: ReadonlySet<number>;
  /** 和聲小調 pitch class 集合 */
  harmonicMinorPitchClasses: ReadonlySet<number>;
}

function parseRawScale(rawNotes: readonly string[]): ScaleNoteDef[] {
  return rawNotes.map((raw) => {
    const step = raw[0] as NoteStep;
    const accStr = raw.slice(1);
    const acc: AccidentalType =
      accStr === '##' ? '##' : accStr === '#' ? '#' : accStr === 'b' ? 'b' : null;
    return { step, accidental: acc };
  });
}

function accidentalToSemitoneOffset(acc: AccidentalType): number {
  if (acc === '##') return 2;
  if (acc === '#') return 1;
  if (acc === 'b') return -1;
  return 0;
}

/** 跨平台安全顯示升降記號（重升記號以 × 顯示避免 Windows 字型缺字方框） */
export function formatAccidentalGlyph(acc: AccidentalType): string {
  if (acc === '##') return '×';
  if (acc === '#') return '♯';
  if (acc === 'b') return '♭';
  return '';
}

function toPitchClassSet(scale: readonly ScaleNoteDef[]): ReadonlySet<number> {
  return new Set<number>(
    scale.map((n) => {
      const offset = accidentalToSemitoneOffset(n.accidental);
      return (STEP_SEMITONE[n.step] + offset + 12) % 12;
    })
  );
}

/**
 * 將單一自然音階音升高半音（用於推導和聲小調導音：b → null，null → #，# → ##）
 */
function raiseHalfStep(def: ScaleNoteDef): ScaleNoteDef {
  if (def.accidental === 'b') {
    return { step: def.step, accidental: null };
  }
  if (def.accidental === null) {
    return { step: def.step, accidental: '#' };
  }
  return { step: def.step, accidental: '##' };
}

function buildKeySpec(
  id: KeySignatureId,
  label: string,
  minorTonicLabel: string,
  fifths: number,
  rawMajorNotes: readonly string[]
): KeySignatureSpec {
  const majorScale = parseRawScale(rawMajorNotes);
  // 關係小調從大調第 6 音（index 5）出發循環 7 音
  const naturalMinorScale: ScaleNoteDef[] = [];
  for (let i = 0; i < 7; i += 1) {
    naturalMinorScale.push(majorScale[(5 + i) % 7]);
  }
  // 和聲小調：第 7 音（index 6）升高半音
  const harmonicMinorScale: ScaleNoteDef[] = naturalMinorScale.map((n, idx) =>
    idx === 6 ? raiseHalfStep(n) : n
  );

  return {
    id,
    label,
    minorTonicLabel,
    fifths,
    scale: majorScale,
    naturalMinorScale,
    harmonicMinorScale,
    pitchClasses: toPitchClassSet(majorScale),
    naturalMinorPitchClasses: toPitchClassSet(naturalMinorScale),
    harmonicMinorPitchClasses: toPitchClassSet(harmonicMinorScale),
  };
}

/** 系統支援之完整五度圈 15 個調號基底（0 ～ 7 個升降記號，涵蓋全部 30 個大小調） */
export const KEY_SIGNATURE_IDS: readonly KeySignatureId[] = [
  'C',
  'G',
  'F',
  'D',
  'Bb',
  'A',
  'Eb',
  'E',
  'Ab',
  'B',
  'Db',
  'F#',
  'Gb',
  'C#',
  'Cb',
] as const;

export const KEY_SIGNATURES: Record<KeySignatureId, KeySignatureSpec> = {
  C: buildKeySpec('C', 'C 大調 (無升降)', 'A', 0, ['C', 'D', 'E', 'F', 'G', 'A', 'B']),
  G: buildKeySpec('G', 'G 大調 (1♯)', 'E', 1, ['G', 'A', 'B', 'C', 'D', 'E', 'F#']),
  F: buildKeySpec('F', 'F 大調 (1♭)', 'D', -1, ['F', 'G', 'A', 'Bb', 'C', 'D', 'E']),
  D: buildKeySpec('D', 'D 大調 (2♯)', 'B', 2, ['D', 'E', 'F#', 'G', 'A', 'B', 'C#']),
  Bb: buildKeySpec('Bb', 'B♭ 大調 (2♭)', 'G', -2, ['Bb', 'C', 'D', 'Eb', 'F', 'G', 'A']),
  A: buildKeySpec('A', 'A 大調 (3♯)', 'F♯', 3, ['A', 'B', 'C#', 'D', 'E', 'F#', 'G#']),
  Eb: buildKeySpec('Eb', 'E♭ 大調 (3♭)', 'C', -3, ['Eb', 'F', 'G', 'Ab', 'Bb', 'C', 'D']),
  E: buildKeySpec('E', 'E 大調 (4♯)', 'C♯', 4, ['E', 'F#', 'G#', 'A', 'B', 'C#', 'D#']),
  Ab: buildKeySpec('Ab', 'A♭ 大調 (4♭)', 'F', -4, ['Ab', 'Bb', 'C', 'Db', 'Eb', 'F', 'G']),
  B: buildKeySpec('B', 'B 大調 (5♯)', 'G♯', 5, ['B', 'C#', 'D#', 'E', 'F#', 'G#', 'A#']),
  Db: buildKeySpec('Db', 'D♭ 大調 (5♭)', 'B♭', -5, ['Db', 'Eb', 'F', 'Gb', 'Ab', 'Bb', 'C']),
  'F#': buildKeySpec('F#', 'F♯ 大調 (6♯)', 'D♯', 6, ['F#', 'G#', 'A#', 'B', 'C#', 'D#', 'E#']),
  Gb: buildKeySpec('Gb', 'G♭ 大調 (6♭)', 'E♭', -6, ['Gb', 'Ab', 'Bb', 'Cb', 'Db', 'Eb', 'F']),
  'C#': buildKeySpec('C#', 'C♯ 大調 (7♯)', 'A♯', 7, ['C#', 'D#', 'E#', 'F#', 'G#', 'A#', 'B#']),
  Cb: buildKeySpec('Cb', 'C♭ 大調 (7♭)', 'A♭', -7, ['Cb', 'Db', 'Eb', 'Fb', 'Gb', 'Ab', 'Bb']),
};

/** 調式規格定義 */
export interface ModeSpec {
  id: ModeId;
  name: string;
  shortName: string;
  description: string;
}

export const MODE_IDS: readonly ModeId[] = [
  'major',
  'natural_minor',
  'harmonic_minor',
] as const;

export const MODES: Record<ModeId, ModeSpec> = {
  major: {
    id: 'major',
    name: '大調（Major）',
    shortName: '大調',
    description: '明亮穩定的自然大調音階與功能進行（I - IV - V - I）',
  },
  natural_minor: {
    id: 'natural_minor',
    name: '自然小調（Natural Minor）',
    shortName: '自然小調',
    description: '柔和古樸的小調音階，無額外臨時導音（i - iv - v - i）',
  },
  harmonic_minor: {
    id: 'harmonic_minor',
    name: '和聲小調（Harmonic Minor）',
    shortName: '和聲小調',
    description: '第七音升高半音形成張力導音與屬大三和弦（i - iv - V - i）',
  },
};

/**
 * 取得特定調號＋調式的完整顯示名稱（例：'A 和聲小調 (無升降)'、'F♯ 自然小調 (3♯)'）
 */
export function getTonalityLabel(keyId: KeySignatureId, mode: ModeId): string {
  const spec = KEY_SIGNATURES[keyId];
  const accHint =
    spec.fifths === 0
      ? '無升降'
      : spec.fifths > 0
        ? `${spec.fifths}♯`
        : `${Math.abs(spec.fifths)}♭`;

  if (mode === 'major') {
    return spec.label;
  }
  const modeName = mode === 'natural_minor' ? '自然小調' : '和聲小調';
  return `${spec.minorTonicLabel} ${modeName} (${accHint})`;
}

/**
 * 取得調號卡片上顯示的簡短調名（大調顯示 C / B♭ / F♯，小調顯示 Am / Gm / F♯m）
 */
export function getShortKeyButtonLabel(
  keyId: KeySignatureId,
  mode: ModeSelection
): string {
  if (mode === 'major' || mode === 'random') {
    return keyId.replace('#', '♯').replace('b', '♭');
  }
  return `${KEY_SIGNATURES[keyId].minorTonicLabel}m`;
}

/**
 * 取得特定調號與調式對應的 7 個音階定義與 pitch class 集合
 */
export function getModeScaleNotes(
  keyId: KeySignatureId,
  mode: ModeId
): readonly ScaleNoteDef[] {
  const spec = KEY_SIGNATURES[keyId];
  if (mode === 'natural_minor') return spec.naturalMinorScale;
  if (mode === 'harmonic_minor') return spec.harmonicMinorScale;
  return spec.scale;
}

export function getModePitchClasses(
  keyId: KeySignatureId,
  mode: ModeId
): ReadonlySet<number> {
  const spec = KEY_SIGNATURES[keyId];
  if (mode === 'natural_minor') return spec.naturalMinorPitchClasses;
  if (mode === 'harmonic_minor') return spec.harmonicMinorPitchClasses;
  return spec.pitchClasses;
}

/** 拍號規格定義 */
export interface TimeSignatureSpec {
  id: TimeSignatureId;
  beatsPerMeasure: number;
  beatValue: number;
  unitsPerMeasure: number;
  /** 是否為八分音符基底之複拍子（6/8, 9/8, 12/8，支援細分節拍器拍點切換） */
  isCompound: boolean;
  /** 是否為八分音符基底之不規則拍號（5/8, 7/8：♩=BPM 速度基準、依 beatGrouping 敲不等長大拍、支援細分切換與 2 小節預備拍） */
  isIrregularEighth: boolean;
  /** 速度（BPM）換算基準音符所佔的內部時值單位（♩=12, 𝅗𝅥=24, ♩.=18, ♪=6）；7/8 與 5/8 比照 SRF 採 ♩=12 */
  tempoBeatUnits: number;
  /** 規律拍號單一大拍所佔的內部時值單位（不規則八分拍號請改用 getMainBeatUnitsInMeasure 取得不等長大拍起點） */
  mainBeatUnits: number;
  metronomeClicksPerMeasure: number;
  accentClickIndices: readonly number[];
}

export const TIME_SIGNATURE_IDS: readonly TimeSignatureId[] = [
  '2/4',
  '3/4',
  '4/4',
  '5/4',
  '6/4',
  '2/2',
  '3/2',
  '4/2',
  '3/8',
  '5/8',
  '6/8',
  '7/8',
  '9/8',
  '12/8',
] as const;

export const TIME_SIGNATURES: Record<TimeSignatureId, TimeSignatureSpec> = {
  '2/4': {
    id: '2/4',
    beatsPerMeasure: 2,
    beatValue: 4,
    unitsPerMeasure: 24,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 12,
    mainBeatUnits: 12,
    metronomeClicksPerMeasure: 2,
    accentClickIndices: [0],
  },
  '3/4': {
    id: '3/4',
    beatsPerMeasure: 3,
    beatValue: 4,
    unitsPerMeasure: 36,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 12,
    mainBeatUnits: 12,
    metronomeClicksPerMeasure: 3,
    accentClickIndices: [0],
  },
  '4/4': {
    id: '4/4',
    beatsPerMeasure: 4,
    beatValue: 4,
    unitsPerMeasure: 48,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 12,
    mainBeatUnits: 12,
    metronomeClicksPerMeasure: 4,
    accentClickIndices: [0],
  },
  '5/4': {
    id: '5/4',
    beatsPerMeasure: 5,
    beatValue: 4,
    unitsPerMeasure: 60,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 12,
    mainBeatUnits: 12,
    metronomeClicksPerMeasure: 5,
    accentClickIndices: [0, 3],
  },
  '6/4': {
    id: '6/4',
    beatsPerMeasure: 6,
    beatValue: 4,
    unitsPerMeasure: 72,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 12,
    mainBeatUnits: 12,
    metronomeClicksPerMeasure: 6,
    accentClickIndices: [0, 3],
  },
  '2/2': {
    id: '2/2',
    beatsPerMeasure: 2,
    beatValue: 2,
    unitsPerMeasure: 48,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 24,
    mainBeatUnits: 24,
    metronomeClicksPerMeasure: 2,
    accentClickIndices: [0],
  },
  '3/2': {
    id: '3/2',
    beatsPerMeasure: 3,
    beatValue: 2,
    unitsPerMeasure: 72,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 24,
    mainBeatUnits: 24,
    metronomeClicksPerMeasure: 3,
    accentClickIndices: [0],
  },
  '4/2': {
    id: '4/2',
    beatsPerMeasure: 4,
    beatValue: 2,
    unitsPerMeasure: 96,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 24,
    mainBeatUnits: 24,
    metronomeClicksPerMeasure: 4,
    accentClickIndices: [0, 2],
  },
  '3/8': {
    id: '3/8',
    beatsPerMeasure: 3,
    beatValue: 8,
    unitsPerMeasure: 18,
    isCompound: false,
    isIrregularEighth: false,
    tempoBeatUnits: 6,
    mainBeatUnits: 6,
    metronomeClicksPerMeasure: 3,
    accentClickIndices: [0],
  },
  '5/8': {
    id: '5/8',
    beatsPerMeasure: 5,
    beatValue: 8,
    unitsPerMeasure: 30,
    isCompound: false,
    isIrregularEighth: true,
    tempoBeatUnits: 12,
    mainBeatUnits: 6,
    metronomeClicksPerMeasure: 5,
    accentClickIndices: [0, 3],
  },
  '6/8': {
    id: '6/8',
    beatsPerMeasure: 6,
    beatValue: 8,
    unitsPerMeasure: 36,
    isCompound: true,
    isIrregularEighth: false,
    tempoBeatUnits: 18,
    mainBeatUnits: 18,
    metronomeClicksPerMeasure: 6,
    accentClickIndices: [0, 3],
  },
  '7/8': {
    id: '7/8',
    beatsPerMeasure: 7,
    beatValue: 8,
    unitsPerMeasure: 42,
    isCompound: false,
    isIrregularEighth: true,
    tempoBeatUnits: 12,
    mainBeatUnits: 6,
    metronomeClicksPerMeasure: 7,
    accentClickIndices: [0, 2, 4],
  },
  '9/8': {
    id: '9/8',
    beatsPerMeasure: 9,
    beatValue: 8,
    unitsPerMeasure: 54,
    isCompound: true,
    isIrregularEighth: false,
    tempoBeatUnits: 18,
    mainBeatUnits: 18,
    metronomeClicksPerMeasure: 9,
    accentClickIndices: [0, 3, 6],
  },
  '12/8': {
    id: '12/8',
    beatsPerMeasure: 12,
    beatValue: 8,
    unitsPerMeasure: 72,
    isCompound: true,
    isIrregularEighth: false,
    tempoBeatUnits: 18,
    mainBeatUnits: 18,
    metronomeClicksPerMeasure: 12,
    accentClickIndices: [0, 3, 6, 9],
  },
};

/** 不規則拍號（5 拍與 7 拍）支援的拍群切分選項 */
export const IRREGULAR_GROUPING_OPTIONS: Partial<
  Record<TimeSignatureId, readonly (readonly number[])[]>
> = {
  '5/4': [
    [2, 3],
    [3, 2],
  ],
  '5/8': [
    [2, 3],
    [3, 2],
  ],
  '7/8': [
    [2, 2, 3],
    [2, 3, 2],
    [3, 2, 2],
  ],
};

/** 依不規則拍群分組計算各重音拍索引（例：[2, 3] → [0, 2]；[2, 3, 2] → [0, 2, 5]） */
export function getGroupingAccentIndices(
  grouping: readonly number[]
): number[] {
  const indices: number[] = [];
  let acc = 0;
  for (const g of grouping) {
    indices.push(acc);
    acc += g;
  }
  return indices;
}

/** 格式化不規則拍群顯示文字（例：[2, 3] → '2+3'；[2, 3, 2] → '2+3+2'） */
export function formatBeatGrouping(grouping: readonly number[]): string {
  return grouping.join('+');
}

/** 實際生效之每小節節拍器敲擊次數、位置與底層脈動格資訊 */
export interface EffectiveMetronomePattern {
  /** 每小節實際發出聲響的次數（供預備拍拍點燈與進度顯示使用） */
  clicksPerMeasure: number;
  /** 每一響在小節內的起始 unit 位置（長度 === clicksPerMeasure；支援不等長大拍如 7/8 的 [0, 18, 30]） */
  clickUnitsInMeasure: readonly number[];
  /** 在 0 .. clicksPerMeasure - 1 中屬於重音（強拍）的索引 */
  accentClickIndices: readonly number[];
  /** 底層均勻脈動格數（獨立節拍器 Tone.Clock 驅動格數；5/8 恆為 5、7/8 恆為 7） */
  gridStepsPerMeasure: number;
  /** 底層脈動格中會發聲的格索引（0 .. gridStepsPerMeasure - 1） */
  activeGridSteps: readonly number[];
  /** 底層脈動格中為重音（C6）的格索引 */
  accentGridSteps: readonly number[];
}

/** 判斷拍號是否支援「細分節拍器拍點」開關（複拍子 6/8, 9/8, 12/8 與不規則八分拍號 5/8, 7/8） */
export function supportsMetronomeSubdivision(
  timeSignature: TimeSignatureId
): boolean {
  const tsSpec = TIME_SIGNATURES[timeSignature];
  return tsSpec.isCompound || tsSpec.isIrregularEighth;
}

/**
 * 取得單一小節內所有大拍拍點的起始 unit 陣列（供每拍定格游標與大拍錨點使用）
 * - 5/8 與 7/8：依 beatGrouping 拍群起點切分（例：7/8 之 3+2+2 → [0, 18, 30]；5/8 之 2+3 → [0, 12]）
 * - 其餘拍號：依 mainBeatUnits 均勻切分（例：4/4 → [0, 12, 24, 36]；6/8 → [0, 18]）
 */
export function getMainBeatUnitsInMeasure(
  timeSignature: TimeSignatureId,
  beatGrouping?: readonly number[]
): number[] {
  const tsSpec = TIME_SIGNATURES[timeSignature];
  if (tsSpec.isIrregularEighth) {
    const fallback = timeSignature === '5/8' ? [3, 2] : [2, 2, 3];
    const grouping =
      beatGrouping && beatGrouping.length > 0 ? beatGrouping : fallback;
    const eighthUnits = 6;
    return getGroupingAccentIndices(grouping).map((idx) => idx * eighthUnits);
  }
  const units: number[] = [];
  for (let u = 0; u < tsSpec.unitsPerMeasure; u += tsSpec.mainBeatUnits) {
    units.push(u);
  }
  return units;
}

/**
 * 取得指定拍號在啟用預備拍時應給予的小節數：
 * - 僅有兩大拍的拍號（2/4、2/2、6/8）與不規則八分拍號（5/8、7/8）給予 2 小節預備拍，以利建立穩定速度與不等長律動感
 * - 其餘拍號維持 1 小節預備拍
 */
export function getCountInMeasures(timeSignature: TimeSignatureId): number {
  const tsSpec = TIME_SIGNATURES[timeSignature];
  if (tsSpec.isIrregularEighth) {
    return 2;
  }
  const mainBeatsPerMeasure = Math.max(
    1,
    Math.round(tsSpec.unitsPerMeasure / tsSpec.mainBeatUnits)
  );
  return mainBeatsPerMeasure <= 2 ? 2 : 1;
}

/**
 * 依據拍號、「細分節拍器拍點」設定與不規則拍群分組，計算每小節實際敲擊位置、重音與獨立節拍器脈動格
 * - 單拍子（4/4, 3/4, 2/4, 5/4 等）：維持每拍一響（5/4 若有 beatGrouping 則依其起點標示重音）
 * - 複拍子（6/8, 9/8, 12/8）：
 *   - subdivide = true：細分至八分音符（6/8 為每小節 6 響，重音在 0, 3）
 *   - subdivide = false：僅敲附點四分大拍（6/8 為每小節 2 響，重音在 0）
 * - 不規則八分拍號（5/8, 7/8）：
 *   - subdivide = false：依 beatGrouping 敲不等長大拍（例 3+2+2 僅敲第 0, 3, 5 個八分音符，僅第 1 響為強拍），底層仍以八分脈動驅動
 *   - subdivide = true：每個八分音符皆敲擊，並於拍群起點（0, 3, 5）給重音
 */
export function getMetronomePattern(
  timeSignature: TimeSignatureId,
  subdivideMetronomeBeat: boolean,
  beatGrouping?: readonly number[]
): EffectiveMetronomePattern {
  const tsSpec = TIME_SIGNATURES[timeSignature];
  const baseStepUnits = tsSpec.unitsPerMeasure / tsSpec.metronomeClicksPerMeasure;

  // 1. 不規則八分拍號（5/8, 7/8）：支援不等長拍群大拍 vs 八分細分切換
  if (tsSpec.isIrregularEighth) {
    const fallback = timeSignature === '5/8' ? [3, 2] : [2, 2, 3];
    const grouping =
      beatGrouping && beatGrouping.length > 0 ? beatGrouping : fallback;
    const groupStartSteps = getGroupingAccentIndices(grouping);
    const totalEighths = tsSpec.metronomeClicksPerMeasure;

    if (!subdivideMetronomeBeat) {
      return {
        clicksPerMeasure: groupStartSteps.length,
        clickUnitsInMeasure: groupStartSteps.map((step) => step * baseStepUnits),
        accentClickIndices: [0],
        gridStepsPerMeasure: totalEighths,
        activeGridSteps: groupStartSteps,
        accentGridSteps: [0],
      };
    }

    const allSteps = Array.from({ length: totalEighths }, (_, i) => i);
    return {
      clicksPerMeasure: totalEighths,
      clickUnitsInMeasure: allSteps.map((step) => step * baseStepUnits),
      accentClickIndices: groupStartSteps,
      gridStepsPerMeasure: totalEighths,
      activeGridSteps: allSteps,
      accentGridSteps: groupStartSteps,
    };
  }

  // 2. 複拍子（6/8, 9/8, 12/8）
  if (tsSpec.isCompound && !subdivideMetronomeBeat) {
    const compoundMainBeats = Math.max(1, Math.round(tsSpec.beatsPerMeasure / 3));
    const allMainSteps = Array.from({ length: compoundMainBeats }, (_, i) => i);
    const mainStepUnits = tsSpec.unitsPerMeasure / compoundMainBeats;
    return {
      clicksPerMeasure: compoundMainBeats,
      clickUnitsInMeasure: allMainSteps.map((step) => step * mainStepUnits),
      accentClickIndices: [0],
      gridStepsPerMeasure: compoundMainBeats,
      activeGridSteps: allMainSteps,
      accentGridSteps: [0],
    };
  }

  // 3. 一般單拍子（含 5/4 不規則四分拍重音）與開啟細分之複拍子
  const totalClicks = tsSpec.metronomeClicksPerMeasure;
  const allSteps = Array.from({ length: totalClicks }, (_, i) => i);
  const accentIndices =
    beatGrouping && beatGrouping.length > 0
      ? getGroupingAccentIndices(beatGrouping)
      : tsSpec.accentClickIndices;

  return {
    clicksPerMeasure: totalClicks,
    clickUnitsInMeasure: allSteps.map((step) => step * baseStepUnits),
    accentClickIndices: accentIndices,
    gridStepsPerMeasure: totalClicks,
    activeGridSteps: allSteps,
    accentGridSteps: accentIndices,
  };
}

/** 人聲四部定義（供人聲單聲部音域選擇與 SATB 混音器使用） */
export interface VocalPartSpec {
  id: VocalPartId;
  name: string;
  shortLabel: string;
  clef: ClefType;
  rangeLabel: string;
  fullRange: MidiRange;
}

export const VOCAL_PART_IDS: readonly VocalPartId[] = [
  'soprano',
  'alto',
  'tenor',
  'bass',
] as const;

export const VOCAL_PARTS: Record<VocalPartId, VocalPartSpec> = {
  soprano: {
    id: 'soprano',
    name: '女高音 Soprano',
    shortLabel: 'S',
    clef: 'treble',
    rangeLabel: 'C4 – G5',
    fullRange: { min: 60, max: 79 },
  },
  alto: {
    id: 'alto',
    name: '女低音 Alto',
    shortLabel: 'A',
    clef: 'treble',
    rangeLabel: 'G3 – D5',
    fullRange: { min: 55, max: 74 },
  },
  tenor: {
    id: 'tenor',
    name: '男高音 Tenor',
    shortLabel: 'T',
    clef: 'bass',
    rangeLabel: 'C3 – G4',
    fullRange: { min: 48, max: 67 },
  },
  bass: {
    id: 'bass',
    name: '男低音 Bass',
    shortLabel: 'B',
    clef: 'bass',
    rangeLabel: 'F2 – C4',
    fullRange: { min: 41, max: 60 },
  },
};

/** 樂器基本設定 */
export interface InstrumentSpec {
  id: InstrumentId;
  name: string;
  subtitle: string;
  isGrandStaff: boolean;
  isSatb: boolean;
  isVocal: boolean;
  defaultClef: ClefType;
  fullRange: MidiRange;
}

export const INSTRUMENT_IDS: readonly InstrumentId[] = [
  'piano',
  'violin',
  'cello',
  'vocal_solo',
  'vocal_satb',
] as const;

export const INSTRUMENTS: Record<InstrumentId, InstrumentSpec> = {
  piano: {
    id: 'piano',
    name: '鋼琴（大譜表）',
    subtitle: '雙手高音＋低音譜表，右手旋律搭配左手伴奏',
    isGrandStaff: true,
    isSatb: false,
    isVocal: false,
    defaultClef: 'treble',
    fullRange: { min: 36, max: 84 },
  },
  violin: {
    id: 'violin',
    name: '小提琴 / 高音樂器',
    subtitle: '高音譜號單聲部旋律視奏（G3 ～ E6）',
    isGrandStaff: false,
    isSatb: false,
    isVocal: false,
    defaultClef: 'treble',
    fullRange: { min: 55, max: 88 },
  },
  cello: {
    id: 'cello',
    name: '大提琴 / 低音樂器',
    subtitle: '低音譜號單聲部旋律視奏（C2 ～ G4）',
    isGrandStaff: false,
    isSatb: false,
    isVocal: false,
    defaultClef: 'bass',
    fullRange: { min: 36, max: 67 },
  },
  vocal_solo: {
    id: 'vocal_solo',
    name: '人聲單聲部視唱',
    subtitle: '可選 S / A / T / B 聲部音域，專注歌唱級進與音準',
    isGrandStaff: false,
    isSatb: false,
    isVocal: true,
    defaultClef: 'treble',
    fullRange: { min: 41, max: 79 },
  },
  vocal_satb: {
    id: 'vocal_satb',
    name: '人聲四部視唱（SATB）',
    subtitle: '合唱大譜表四部和聲對位，支援各聲部獨立靜音與聚焦',
    isGrandStaff: true,
    isSatb: true,
    isVocal: true,
    defaultClef: 'treble',
    fullRange: { min: 41, max: 79 },
  },
};

/**
 * Level 1 ～ Level 8 難度分級規格表
 */
export const DIFFICULTY_LEVELS: readonly DifficultyLevel[] = [
  1, 2, 3, 4, 5, 6, 7, 8,
] as const;

export const DIFFICULTY_SPECS: Record<
  DifficultyLevel,
  DifficultySpec & { maxSpanDiatonicSteps: number }
> = {
  1: {
    level: 1,
    label: 'Level 1 · 入門啟蒙',
    summary:
      '五指位置（6 度內）、全／二分／附點二分／四分／附點四分音符與附點四分休止符、純級進（最大 2 度）、主音開場',
    recommendedBpm: 60,
    maxLeapSteps: 1,
    stepwiseProbability: 0.92,
    largeLeapThreshold: 2,
    allowRests: true,
    restProbability: 0.08,
    maxSpanDiatonicSteps: 5,
    ranges: {
      pianoTreble: { min: 57, max: 76 },
      pianoBass: { min: 43, max: 62 },
      violin: { min: 55, max: 76 },
      cello: { min: 43, max: 62 },
      // 四聲部皆保留足夠容納全 7 調號大小調完整主音音窗之舒適音域
      soprano: { min: 60, max: 79 }, // C4 ~ G5
      alto: { min: 55, max: 74 },    // G3 ~ D5
      tenor: { min: 48, max: 67 },   // C3 ~ G4
      bass: { min: 41, max: 60 },    // F2 ~ C4
    },
    pianoLeftHandStyle: 'whole-root',
  },
  2: {
    level: 2,
    label: 'Level 2 · 基礎視奏',
    summary:
      '1 個八度內、全／二分／四分與附點音符及休止符（無八分音符）、最多三度跳進、主音開場',
    recommendedBpm: 68,
    maxLeapSteps: 2,
    stepwiseProbability: 0.8,
    largeLeapThreshold: 2,
    allowRests: true,
    restProbability: 0.14,
    maxSpanDiatonicSteps: 7,
    ranges: {
      pianoTreble: { min: 57, max: 79 },
      pianoBass: { min: 41, max: 62 },
      violin: { min: 55, max: 79 },
      cello: { min: 41, max: 64 },
      soprano: { min: 60, max: 79 },
      alto: { min: 55, max: 74 },
      tenor: { min: 48, max: 67 },
      bass: { min: 41, max: 60 },
    },
    pianoLeftHandStyle: 'half-root-fifth',
  },
  3: {
    level: 3,
    label: 'Level 3 · 進階初級',
    summary:
      '9 度內、加入八分音符與附點四分＋八分、二分／四分系休止符、最多三度跳進、主音開場',
    recommendedBpm: 76,
    maxLeapSteps: 2,
    stepwiseProbability: 0.76,
    largeLeapThreshold: 2,
    allowRests: true,
    restProbability: 0.17,
    maxSpanDiatonicSteps: 8,
    ranges: {
      pianoTreble: { min: 57, max: 80 },
      pianoBass: { min: 40, max: 62 },
      violin: { min: 55, max: 80 },
      cello: { min: 40, max: 64 },
      soprano: { min: 60, max: 79 },
      alto: { min: 55, max: 74 },
      tenor: { min: 48, max: 67 },
      bass: { min: 41, max: 60 },
    },
    pianoLeftHandStyle: 'open-fifth',
  },
  4: {
    level: 4,
    label: 'Level 4 · 初中級過渡',
    summary:
      '10 度內、加入切分節奏、二分／四分系休止符（無八分休止）、最多五度跳進、主音開場',
    recommendedBpm: 84,
    maxLeapSteps: 4,
    stepwiseProbability: 0.72,
    largeLeapThreshold: 3,
    allowRests: true,
    restProbability: 0.19,
    maxSpanDiatonicSteps: 9,
    ranges: {
      pianoTreble: { min: 57, max: 81 },
      pianoBass: { min: 38, max: 62 },
      violin: { min: 55, max: 81 },
      cello: { min: 38, max: 65 },
      soprano: { min: 60, max: 79 },
      alto: { min: 55, max: 74 },
      tenor: { min: 48, max: 67 },
      bass: { min: 41, max: 60 },
    },
    pianoLeftHandStyle: 'block-chords',
  },
  5: {
    level: 5,
    label: 'Level 5 · 中級演奏',
    summary:
      '1.5 個八度、加入八分休止符、最多六度跳進、左手分解三和弦',
    recommendedBpm: 92,
    maxLeapSteps: 5,
    stepwiseProbability: 0.69,
    largeLeapThreshold: 3,
    allowRests: true,
    restProbability: 0.22,
    maxSpanDiatonicSteps: 11,
    ranges: {
      pianoTreble: { min: 55, max: 83 },
      pianoBass: { min: 36, max: 62 },
      violin: { min: 55, max: 83 },
      cello: { min: 36, max: 65 },
      soprano: { min: 60, max: 81 }, // C4 ~ A5
      alto: { min: 55, max: 74 },
      tenor: { min: 48, max: 67 },
      bass: { min: 41, max: 60 },
    },
    pianoLeftHandStyle: 'broken-triad',
  },
  6: {
    level: 6,
    label: 'Level 6 · 中高級技巧',
    summary: '近 2 個八度、加入附點八分與連串十六分音符、最多七度跳進、阿爾貝提低音',
    recommendedBpm: 100,
    maxLeapSteps: 6,
    stepwiseProbability: 0.67,
    largeLeapThreshold: 3,
    allowRests: true,
    restProbability: 0.23,
    maxSpanDiatonicSteps: 13,
    ranges: {
      pianoTreble: { min: 55, max: 84 },
      pianoBass: { min: 36, max: 62 },
      violin: { min: 55, max: 86 },
      cello: { min: 36, max: 67 },
      soprano: { min: 60, max: 81 },
      alto: { min: 55, max: 76 },
      tenor: { min: 48, max: 69 },
      bass: { min: 40, max: 60 },
    },
    pianoLeftHandStyle: 'alberti-arpeggio',
  },
  7: {
    level: 7,
    label: 'Level 7 · 高級進階',
    summary: '2 個八度、單拍切分與高密度十六分、最多八度跳進、混合伴奏織體',
    recommendedBpm: 108,
    maxLeapSteps: 7,
    stepwiseProbability: 0.66,
    largeLeapThreshold: 3,
    allowRests: true,
    restProbability: 0.24,
    maxSpanDiatonicSteps: 15,
    ranges: {
      pianoTreble: { min: 55, max: 84 },
      pianoBass: { min: 36, max: 62 },
      violin: { min: 55, max: 88 },
      cello: { min: 36, max: 67 },
      soprano: { min: 60, max: 81 },
      alto: { min: 55, max: 76 },
      tenor: { min: 48, max: 69 },
      bass: { min: 40, max: 60 },
    },
    pianoLeftHandStyle: 'mixed-accompaniment',
  },
  8: {
    level: 8,
    label: 'Level 8 · 演奏級大師',
    summary: '完整演奏音域、全方位切分與十六分跑動、自由八度跳進與華麗伴奏',
    recommendedBpm: 116,
    maxLeapSteps: 7,
    stepwiseProbability: 0.65,
    largeLeapThreshold: 3,
    allowRests: true,
    restProbability: 0.25,
    maxSpanDiatonicSteps: 17,
    ranges: {
      pianoTreble: { min: 53, max: 84 },
      pianoBass: { min: 36, max: 62 },
      violin: { min: 55, max: 88 },
      cello: { min: 36, max: 67 },
      soprano: { min: 60, max: 81 },
      alto: { min: 55, max: 76 },
      tenor: { min: 48, max: 69 },
      bass: { min: 40, max: 60 },
    },
    pianoLeftHandStyle: 'virtuoso-accompaniment',
  },
};

/**
 * 各和聲級數對應的調內三和弦音級（0-based scale degree）
 */
export const HARMONY_CHORD_DEGREES: Record<
  HarmonyDegree,
  readonly [number, number, number]
> = {
  // 大調級數
  I: [0, 2, 4],
  ii: [1, 3, 5],
  IV: [3, 5, 0],
  V: [4, 6, 1], // 在和聲小調中 index 6 即為升高之導音，自動構成屬大三和弦！
  vi: [5, 0, 2],
  // 小調級數
  i: [0, 2, 4],
  iv: [3, 5, 0],
  v: [4, 6, 1], // 自然小調中 index 6 為自然七音，構成小屬和弦
  VI: [5, 0, 2],
  VII: [6, 1, 3],
};

/** 大調 4 / 8 小節進行模板 */
const MAJOR_PROGRESSIONS_4: readonly (readonly HarmonyDegree[])[] = [
  ['I', 'IV', 'V', 'I'],
  ['I', 'ii', 'V', 'I'],
  ['I', 'vi', 'V', 'I'],
  ['I', 'V', 'V', 'I'],
];

const MAJOR_PROGRESSIONS_8: readonly (readonly HarmonyDegree[])[] = [
  ['I', 'IV', 'ii', 'V', 'I', 'IV', 'V', 'I'],
  ['I', 'vi', 'IV', 'V', 'I', 'ii', 'V', 'I'],
  ['I', 'V', 'vi', 'V', 'IV', 'I', 'V', 'I'],
  ['I', 'IV', 'I', 'V', 'vi', 'IV', 'V', 'I'],
];

/** 自然小調 4 / 8 小節進行模板 */
const NATURAL_MINOR_PROGRESSIONS_4: readonly (readonly HarmonyDegree[])[] = [
  ['i', 'iv', 'v', 'i'],
  ['i', 'VI', 'VII', 'i'],
  ['i', 'VII', 'v', 'i'],
  ['i', 'iv', 'VII', 'i'],
];

const NATURAL_MINOR_PROGRESSIONS_8: readonly (readonly HarmonyDegree[])[] = [
  ['i', 'iv', 'VI', 'v', 'i', 'iv', 'v', 'i'],
  ['i', 'VI', 'iv', 'v', 'i', 'VII', 'v', 'i'],
  ['i', 'VII', 'VI', 'v', 'iv', 'i', 'v', 'i'],
];

/** 和聲小調 4 / 8 小節進行模板（明確包含屬大三和弦 V 導音張力與正格解決） */
const HARMONIC_MINOR_PROGRESSIONS_4: readonly (readonly HarmonyDegree[])[] = [
  ['i', 'iv', 'V', 'i'],
  ['i', 'VI', 'V', 'i'],
  ['i', 'V', 'V', 'i'],
];

const HARMONIC_MINOR_PROGRESSIONS_8: readonly (readonly HarmonyDegree[])[] = [
  ['i', 'iv', 'VI', 'V', 'i', 'iv', 'V', 'i'],
  ['i', 'VI', 'iv', 'V', 'i', 'iv', 'V', 'i'],
  ['i', 'iv', 'i', 'V', 'VI', 'iv', 'V', 'i'],
];

/**
 * 依據小節數與調式抽選具調性功能的隱含和聲進行
 */
export function selectHarmonyProgression(
  measureCount: MeasureCount,
  prng: Prng,
  mode: ModeId = 'major'
): HarmonyDegree[] {
  const pool4 =
    mode === 'major'
      ? MAJOR_PROGRESSIONS_4
      : mode === 'natural_minor'
        ? NATURAL_MINOR_PROGRESSIONS_4
        : HARMONIC_MINOR_PROGRESSIONS_4;

  const pool8 =
    mode === 'major'
      ? MAJOR_PROGRESSIONS_8
      : mode === 'natural_minor'
        ? NATURAL_MINOR_PROGRESSIONS_8
        : HARMONIC_MINOR_PROGRESSIONS_8;

  if (measureCount === 4) {
    return [...prng.pick(pool4)];
  }
  if (measureCount === 8) {
    return [...prng.pick(pool8)];
  }

  const firstHalf = [...prng.pick(pool8)];
  const halfCadenceDom: HarmonyDegree = mode === 'natural_minor' ? 'v' : 'V';
  const tonicDeg: HarmonyDegree = mode === 'major' ? 'I' : 'i';
  firstHalf[7] = prng.chance(0.7) ? halfCadenceDom : tonicDeg;
  const secondHalf = [...prng.pick(pool8)];
  return [...firstHalf, ...secondHalf];
}

/**
 * 解析調號與調式設定
 */
export function resolveKeySignature(
  selection: KeySelection,
  prng: Prng
): KeySignatureId {
  if (selection === 'random') {
    return prng.pick(KEY_SIGNATURE_IDS);
  }
  return selection;
}

export function resolveMode(
  selection: ModeSelection | undefined,
  prng: Prng
): ModeId {
  if (!selection) return 'major';
  if (selection === 'random') {
    return prng.pick(MODE_IDS);
  }
  return selection;
}

/**
 * 計算精確 MIDI 編號（C4 = 60）
 */
export function toMidi(
  step: NoteStep,
  accidental: AccidentalType,
  octave: number
): number {
  const offset = accidentalToSemitoneOffset(accidental);
  return (octave + 1) * 12 + STEP_SEMITONE[step] + offset;
}

/**
 * 將 MIDI 編號轉為 Tone.js 絕對相容的標準音名（避免 E#4 等特殊拼寫問題）
 */
export function midiToToneNote(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${CHROMATIC_TONE_NAMES[pc]}${octave}`;
}

/**
 * 將音名、升降記號與八度組裝為標準 Pitch 物件
 */
export function createPitch(
  step: NoteStep,
  accidental: AccidentalType,
  octave: number,
  scaleDegree: number,
  diatonicIndex: number
): Pitch {
  const accStr = accidental ?? '';
  const midi = toMidi(step, accidental, octave);
  return {
    step,
    accidental,
    octave,
    midi,
    vexKey: `${step.toLowerCase()}${accStr}/${octave}`,
    toneNote: midiToToneNote(midi),
    scaleDegree,
    diatonicIndex,
  };
}

/**
 * 在指定 MIDI 音域內建立該調號＋調式的所有自然音階音（依音高遞增排序並賦予連續 diatonicIndex）
 */
export function buildDiatonicScaleInRange(
  keyId: KeySignatureId,
  range: MidiRange,
  mode: ModeId = 'major'
): Pitch[] {
  const scaleNotes = getModeScaleNotes(keyId, mode);
  const rawList: Array<{
    step: NoteStep;
    accidental: AccidentalType;
    octave: number;
    midi: number;
    scaleDegree: number;
  }> = [];

  for (let octave = 1; octave <= 7; octave += 1) {
    for (let degree = 0; degree < scaleNotes.length; degree += 1) {
      const def = scaleNotes[degree];
      const midi = toMidi(def.step, def.accidental, octave);
      if (midi >= range.min && midi <= range.max) {
        rawList.push({
          step: def.step,
          accidental: def.accidental,
          octave,
          midi,
          scaleDegree: degree,
        });
      }
    }
  }

  rawList.sort((a, b) => a.midi - b.midi);

  return rawList.map((item, idx) =>
    createPitch(item.step, item.accidental, item.octave, item.scaleDegree, idx)
  );
}

/**
 * 從完整音域音階中，依難度的音域寬度限制擷取「以主音為錨點的舒適演奏音窗」
 */
export function selectFocusedScaleWindow(
  fullScale: readonly Pitch[],
  maxSpanDiatonicSteps: number,
  prng: Prng
): Pitch[] {
  const windowLength = maxSpanDiatonicSteps + 1;
  if (fullScale.length <= windowLength) {
    return fullScale.map((p, idx) => ({ ...p, diatonicIndex: idx }));
  }

  const tonicIndices: number[] = [];
  for (let i = 0; i < fullScale.length; i += 1) {
    if (fullScale[i].scaleDegree === 0) {
      tonicIndices.push(i);
    }
  }

  const candidateStarts: number[] = [];
  for (const tonicIdx of tonicIndices) {
    const preferredOffsets = maxSpanDiatonicSteps <= 5 ? [0] : [0, -1, -2];
    for (const offset of preferredOffsets) {
      const start = tonicIdx + offset;
      if (start >= 0 && start + windowLength <= fullScale.length) {
        candidateStarts.push(start);
      }
    }
  }

  let chosenStart: number;
  if (candidateStarts.length > 0) {
    chosenStart = prng.pick(candidateStarts);
  } else {
    const anchorTonic = tonicIndices[Math.floor(tonicIndices.length / 2)] ?? 0;
    chosenStart = Math.max(
      0,
      Math.min(anchorTonic, fullScale.length - windowLength)
    );
  }

  return fullScale
    .slice(chosenStart, chosenStart + windowLength)
    .map((p, idx) => ({ ...p, diatonicIndex: idx }));
}

/**
 * 判斷指定音高是否為某個和聲級數的和弦音
 */
export function isChordTone(scaleDegree: number, harmony: HarmonyDegree): boolean {
  return HARMONY_CHORD_DEGREES[harmony].includes(scaleDegree);
}

/**
 * 取得某個樂器在指定難度下的旋律聲部（或鋼琴右手／SATB Soprano）合法 MIDI 音域
 */
export function getMelodyMidiRange(
  instrument: InstrumentId,
  level: DifficultyLevel,
  vocalPart: VocalPartId = 'soprano'
): MidiRange {
  const spec = DIFFICULTY_SPECS[level];
  if (instrument === 'piano') return spec.ranges.pianoTreble;
  if (instrument === 'violin') return spec.ranges.violin;
  if (instrument === 'cello') return spec.ranges.cello;
  if (instrument === 'vocal_satb') return spec.ranges.soprano;
  return spec.ranges[vocalPart];
}

/**
 * 取得鋼琴左手在指定難度下的合法 MIDI 音域
 */
export function getPianoBassMidiRange(level: DifficultyLevel): MidiRange {
  return DIFFICULTY_SPECS[level].ranges.pianoBass;
}

/**
 * 取得 SATB 各聲部於指定難度下的合法 MIDI 音域
 */
export function getVocalPartMidiRange(
  part: VocalPartId,
  level: DifficultyLevel
): MidiRange {
  return DIFFICULTY_SPECS[level].ranges[part];
}

/**
 * 取得單聲部樂器或人聲單聲部對應之譜號
 * - 男高音（tenor）可選擇低音譜號（'bass'）或八度低音高音譜號（'treble_8vb'）
 */
export function getMelodyClef(
  instrument: InstrumentId,
  vocalPart: VocalPartId = 'soprano',
  tenorClef: TenorClefChoice = 'bass'
): ClefType {
  if (instrument === 'vocal_solo') {
    if (vocalPart === 'tenor' && tenorClef === 'treble') {
      return 'treble_8vb';
    }
    return VOCAL_PARTS[vocalPart].clef;
  }
  return INSTRUMENTS[instrument].defaultClef;
}

/** 給起音選項規格（依序：開場首音 → 主音 → 主和弦分解 → 主和弦柱式 → 分解＋柱式） */
export const TUNER_HINT_OPTIONS: readonly {
  id: TunerHintType;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'opening_pitch',
    label: '開場首音（Opening Pitch）',
    shortLabel: '開場首音',
    description: '播放本題第一個進拍音高',
  },
  {
    id: 'tonic',
    label: '主音（Tonic）',
    shortLabel: '主音',
    description: '播放目前調性的主音 Do / La',
  },
  {
    id: 'tonic_broken',
    label: '主和弦分解（Broken Chord）',
    shortLabel: '主和弦分解',
    description: '依序分解彈奏主三和弦',
  },
  {
    id: 'tonic_block',
    label: '主和弦柱式（Block Chord）',
    shortLabel: '主和弦柱式',
    description: '同時彈奏主三和弦確立調性',
  },
  {
    id: 'tonic_arpeggio_block',
    label: '分解＋柱式（Arpeggio + Block）',
    shortLabel: '分解＋柱式',
    description: '先分解琶音再奏出柱式主和弦',
  },
];

export interface TunerHintStep {
  notes: string[];
  delaySec: number;
  durationSec: number;
  velocity?: number;
}

export interface TunerHintPlan {
  hintType: TunerHintType;
  description: string;
  steps: TunerHintStep[];
  totalDurationSec: number;
}

/**
 * 依據目前樂譜的調號、調式與樂器／人聲音域，產生對應的給起音發聲序列
 */
export function buildTunerHintPlan(
  score: GeneratedScore,
  hintType: TunerHintType
): TunerHintPlan {
  const firstMeasure = score.measures[0];

  // 1. 擷取本題第一個發聲拍的所有起音（SATB 會同時包含四部首音、鋼琴含雙手首音）
  const openingPitches: Pitch[] = [];
  if (firstMeasure) {
    for (const voice of firstMeasure.voices) {
      const firstSounding = voice.events.find(
        (ev) => !ev.isRest && ev.pitches.length > 0
      );
      if (firstSounding) {
        openingPitches.push(...firstSounding.pitches);
      }
    }
  }
  // 去重並由低至高排序
  const uniqueOpening = Array.from(
    new Map(openingPitches.map((p) => [p.midi, p])).values()
  ).sort((a, b) => a.midi - b.midi);

  // 2. 找出落在目前樂譜舒適音域內的主音與主三和弦（大調 0-4-7，小調 0-3-7）
  const melodyRange = getMelodyMidiRange(
    score.config.instrument,
    score.config.level,
    score.config.vocalPart ?? 'soprano'
  );
  const scale = buildDiatonicScaleInRange(
    score.resolvedKey,
    melodyRange,
    score.resolvedMode
  );
  const midTarget = (melodyRange.min + melodyRange.max) / 2 - 2;

  const tonics = scale.filter((p) => p.scaleDegree === 0);
  let tonicPitch = tonics[0] ?? scale[0];
  let bestDist = Infinity;
  for (const t of tonics) {
    const dist = Math.abs(t.midi - midTarget);
    if (dist < bestDist) {
      bestDist = dist;
      tonicPitch = t;
    }
  }

  const rootMidi = tonicPitch?.midi ?? 60;
  const thirdInterval = score.resolvedMode === 'major' ? 4 : 3;
  const fifthInterval = 7;

  const rootNote = midiToToneNote(rootMidi);
  const thirdNote = midiToToneNote(rootMidi + thirdInterval);
  const fifthNote = midiToToneNote(rootMidi + fifthInterval);
  const triadNotes = [rootNote, thirdNote, fifthNote];

  const displayPitchName = (p: Pitch) =>
    `${p.step}${formatAccidentalGlyph(p.accidental)}${p.octave}`;

  if (hintType === 'opening_pitch') {
    const notes =
      uniqueOpening.length > 0
        ? uniqueOpening.map((p) => p.toneNote)
        : [rootNote];
    const names =
      uniqueOpening.length > 0
        ? uniqueOpening.map(displayPitchName).join(' · ')
        : rootNote;
    return {
      hintType,
      description: `開場首音：${names}`,
      steps: [{ notes, delaySec: 0, durationSec: 1.15, velocity: 0.82 }],
      totalDurationSec: 1.2,
    };
  }

  if (hintType === 'tonic') {
    return {
      hintType,
      description: `主音：${tonicPitch ? displayPitchName(tonicPitch) : rootNote}`,
      steps: [{ notes: [rootNote], delaySec: 0, durationSec: 1.15, velocity: 0.82 }],
      totalDurationSec: 1.2,
    };
  }

  if (hintType === 'tonic_block') {
    return {
      hintType,
      description: `主三和弦（柱式）：${score.displayTonalityLabel}`,
      steps: [{ notes: triadNotes, delaySec: 0, durationSec: 1.25, velocity: 0.78 }],
      totalDurationSec: 1.3,
    };
  }

  if (hintType === 'tonic_broken') {
    return {
      hintType,
      description: `主三和弦（分解）：${score.displayTonalityLabel}`,
      steps: [
        { notes: [rootNote], delaySec: 0, durationSec: 0.42, velocity: 0.78 },
        { notes: [thirdNote], delaySec: 0.32, durationSec: 0.42, velocity: 0.78 },
        { notes: [fifthNote], delaySec: 0.64, durationSec: 0.52, velocity: 0.8 },
        { notes: [thirdNote], delaySec: 0.98, durationSec: 0.42, velocity: 0.76 },
        { notes: [rootNote], delaySec: 1.3, durationSec: 0.72, velocity: 0.82 },
      ],
      totalDurationSec: 2.05,
    };
  }

  // tonic_arpeggio_block（預設：先 1-3-5 分解建立音階感，再奏出飽滿柱式主三和弦）
  return {
    hintType,
    description: `主和弦分解＋柱式：${score.displayTonalityLabel}`,
    steps: [
      { notes: [rootNote], delaySec: 0, durationSec: 0.4, velocity: 0.78 },
      { notes: [thirdNote], delaySec: 0.28, durationSec: 0.4, velocity: 0.78 },
      { notes: [fifthNote], delaySec: 0.56, durationSec: 0.48, velocity: 0.8 },
      { notes: triadNotes, delaySec: 0.96, durationSec: 1.15, velocity: 0.82 },
    ],
    totalDurationSec: 2.15,
  };
}

/** 音符標註模式選項規格（供工具列選單使用） */
export const NOTE_ANNOTATION_OPTIONS: readonly {
  id: NoteAnnotationMode;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'off', label: '標註：關閉', shortLabel: '標註：關閉' },
  { id: 'solfege_movable', label: '首調唱名（Do Re Mi）', shortLabel: '首調唱名' },
  { id: 'solfege_fixed', label: '固定調唱名（Fixed Do）', shortLabel: '固定調唱名' },
  { id: 'pitch_names', label: '音名（C D E）', shortLabel: '音名' },
  { id: 'scale_degrees', label: '簡譜記號（1 2 3）', shortLabel: '簡譜記號' },
  { id: 'counting', label: '節拍數（1 e & a）', shortLabel: '節拍數' },
];

const MOVABLE_MAJOR_SOLFEGE = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Ti'] as const;
const MOVABLE_NATURAL_MINOR_SOLFEGE = ['La', 'Ti', 'Do', 'Re', 'Mi', 'Fa', 'Sol'] as const;
const MOVABLE_HARMONIC_MINOR_SOLFEGE = ['La', 'Ti', 'Do', 'Re', 'Mi', 'Fa', 'Si'] as const;

const FIXED_SOLFEGE_BY_STEP: Record<NoteStep, string> = {
  C: 'Do',
  D: 'Re',
  E: 'Mi',
  F: 'Fa',
  G: 'Sol',
  A: 'La',
  B: 'Si',
};

const JIANPU_MAJOR = ['1', '2', '3', '4', '5', '6', '7'] as const;
const JIANPU_NATURAL_MINOR = ['6', '7', '1', '2', '3', '4', '5'] as const;
const JIANPU_HARMONIC_MINOR = ['6', '7', '1', '2', '3', '4', '♯5'] as const;

/**
 * 計算單一發聲音符事件在指定標註模式下應顯示於音符底下的文字
 * - 休止符或關閉模式回傳 null
 * - 單拍子（4/4, 3/4, 2/4）節拍數採用標準 1 e & a 制；6/8 複拍子採用 1..6（細分加 &）
 */
export function getEventAnnotationLabel(
  event: ScoreEvent,
  annotationMode: NoteAnnotationMode,
  resolvedMode: ModeId,
  timeSignature: TimeSignatureId
): string | null {
  if (annotationMode === 'off' || event.isRest || event.pitches.length === 0) {
    return null;
  }

  // 和弦取最高旋律音作為代表（單音則為唯一元素）
  const pitch = event.pitches[event.pitches.length - 1];
  const deg = ((pitch.scaleDegree % 7) + 7) % 7;
  const accGlyph = formatAccidentalGlyph(pitch.accidental);

  if (annotationMode === 'solfege_movable') {
    if (resolvedMode === 'major') return MOVABLE_MAJOR_SOLFEGE[deg];
    if (resolvedMode === 'harmonic_minor') return MOVABLE_HARMONIC_MINOR_SOLFEGE[deg];
    return MOVABLE_NATURAL_MINOR_SOLFEGE[deg];
  }

  if (annotationMode === 'solfege_fixed') {
    return `${FIXED_SOLFEGE_BY_STEP[pitch.step]}${accGlyph}`;
  }

  if (annotationMode === 'pitch_names') {
    return `${pitch.step}${accGlyph}`;
  }

  if (annotationMode === 'scale_degrees') {
    if (resolvedMode === 'major') return JIANPU_MAJOR[deg];
    if (resolvedMode === 'harmonic_minor') return JIANPU_HARMONIC_MINOR[deg];
    return JIANPU_NATURAL_MINOR[deg];
  }

  // counting：節拍數（四分基底 1 e & a；二分基底以二分音符為拍 1 e & a；八分基底以八分音符計數 1..N 與 &）
  const unit = event.startUnitInMeasure;
  const tsSpec = TIME_SIGNATURES[timeSignature];
  if (tsSpec.beatValue === 8) {
    const eighthBeat = Math.floor(unit / 6) + 1;
    const rem = unit % 6;
    if (rem === 0) return String(eighthBeat);
    return '&';
  }

  if (tsSpec.beatValue === 2) {
    const halfBeat = Math.floor(unit / 24) + 1;
    const rem = unit % 24;
    if (rem === 0) return String(halfBeat);
    if (rem === 6) return 'e';
    if (rem === 12) return '&';
    if (rem === 18) return 'a';
    return '&';
  }

  const beatNum = Math.floor(unit / 12) + 1;
  const rem = unit % 12;
  if (rem === 0) return String(beatNum);
  if (rem === 3) return 'e';
  if (rem === 6) return '&';
  if (rem === 9) return 'a';
  return '&';
}
