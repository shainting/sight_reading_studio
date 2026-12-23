/**
 * 演算法節奏積木庫
 * 依據拍號（4/4, 3/4, 2/4, 6/8）與難度（Level 1 ～ Level 8）提供完全符合記譜法規範的拍群模板。
 * 每一組節奏小節皆由精確整數時值單位拼裝，保證 100% 符合拍號總拍數。
 */

import {
  DURATION_UNITS,
  type DifficultyLevel,
  type DurationCode,
  type TimeSignatureId,
} from './types';
import { TIME_SIGNATURES } from './musicTheory';
import type { Prng, WeightedChoice } from './prng';

/** 單一節奏事件骨架（不含音高） */
export interface RhythmToken {
  duration: DurationCode;
  durationUnits: number;
  isRest: boolean;
}

type RawToken = { d: DurationCode; r?: boolean };

function expandTokens(raw: readonly RawToken[]): RhythmToken[] {
  return raw.map((item) => ({
    duration: item.d,
    durationUnits: DURATION_UNITS[item.d],
    isRest: Boolean(item.r),
  }));
}

/**
 * 單拍子（4/4, 3/4, 2/4）1 拍積木（12 units）
 */
function getSimpleOneBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'q' }], weight: level <= 2 ? 60 : level <= 5 ? 38 : 26 },
  ];

  if (level >= 2) {
    choices.push({ value: [{ d: '8' }, { d: '8' }], weight: level === 2 ? 35 : 38 });
  }
  if (level >= 2 && allowRestHere) {
    choices.push({ value: [{ d: 'q', r: true }], weight: level === 2 ? 12 : 14 });
  }
  if (level >= 4 && allowRestHere) {
    choices.push(
      { value: [{ d: '8', r: true }, { d: '8' }], weight: 10 },
      { value: [{ d: '8' }, { d: '8', r: true }], weight: 8 }
    );
  }
  if (level >= 5) {
    choices.push(
      { value: [{ d: '8d' }, { d: '16' }], weight: level >= 7 ? 24 : 20 },
      { value: [{ d: '8' }, { d: '16' }, { d: '16' }], weight: level >= 7 ? 20 : 16 },
      { value: [{ d: '16' }, { d: '16' }, { d: '8' }], weight: level >= 7 ? 20 : 15 }
    );
  }
  if (level >= 6) {
    choices.push({
      value: [{ d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }],
      weight: level === 6 ? 18 : level === 7 ? 24 : 30,
    });
  }
  if (level >= 7) {
    choices.push({
      value: [{ d: '16' }, { d: '8' }, { d: '16' }],
      weight: level === 7 ? 16 : 22,
    });
    if (allowRestHere) {
      choices.push({
        value: [{ d: '8', r: true }, { d: '16' }, { d: '16' }],
        weight: 10,
      });
    }
  }
  return choices;
}

/**
 * 單拍子 2 拍積木（24 units）
 */
function getSimpleTwoBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'h' }], weight: level === 1 ? 65 : level <= 5 ? 36 : 24 },
  ];

  if (level >= 2 && allowRestHere) {
    choices.push({ value: [{ d: 'h', r: true }], weight: 9 });
  }
  if (level >= 3) {
    choices.push({ value: [{ d: 'qd' }, { d: '8' }], weight: level === 3 ? 35 : 30 });
  }
  if (level >= 4) {
    choices.push({
      value: [{ d: '8' }, { d: 'q' }, { d: '8' }],
      weight: level <= 6 ? 16 : 24,
    });
  }
  if (level >= 6) {
    choices.push({
      value: [{ d: 'qd' }, { d: '16' }, { d: '16' }],
      weight: level >= 7 ? 20 : 14,
    });
  }
  return choices;
}

/**
 * 複拍子（6/8）單一大拍積木（18 units = 3 個八分音符）
 */
function getCompoundOneBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'qd' }], weight: level === 1 ? 58 : level <= 5 ? 30 : 20 },
    { value: [{ d: 'q' }, { d: '8' }], weight: level === 1 ? 42 : 30 },
  ];

  if (level >= 2) {
    choices.push({ value: [{ d: '8' }, { d: '8' }, { d: '8' }], weight: 36 });
  }
  if (level >= 2 && allowRestHere) {
    choices.push({ value: [{ d: 'qd', r: true }], weight: 9 });
  }
  if (level >= 3) {
    choices.push({ value: [{ d: '8' }, { d: 'q' }], weight: 14 });
  }
  if (level >= 4 && allowRestHere) {
    choices.push(
      { value: [{ d: 'q' }, { d: '8', r: true }], weight: 10 },
      { value: [{ d: '8', r: true }, { d: '8' }, { d: '8' }], weight: 9 }
    );
  }
  if (level >= 5) {
    choices.push(
      { value: [{ d: '8d' }, { d: '16' }, { d: '8' }], weight: 22 },
      { value: [{ d: '8' }, { d: '16' }, { d: '16' }, { d: '8' }], weight: 18 }
    );
  }
  if (level >= 6) {
    choices.push(
      { value: [{ d: '8' }, { d: '8d' }, { d: '16' }], weight: 18 },
      { value: [{ d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }, { d: '8' }], weight: 18 }
    );
  }
  if (level >= 7) {
    choices.push(
      { value: [{ d: '8d' }, { d: '16' }, { d: '16' }, { d: '16' }], weight: 16 },
      {
        value: [{ d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }],
        weight: level === 7 ? 14 : 22,
      }
    );
  }
  return choices;
}

/**
 * 終止小節（最後一小節）專用節奏：確保最後一音為較長音符且不為休止符
 */
function generateFinalMeasureRhythm(
  timeSignature: TimeSignatureId,
  level: DifficultyLevel,
  prng: Prng
): RhythmToken[] {
  if (timeSignature === '4/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'w' }], weight: level <= 2 ? 45 : 28 },
      { value: [{ d: 'h' }, { d: 'h' }], weight: 35 },
      { value: [{ d: 'q' }, { d: 'q' }, { d: 'h' }], weight: 30 },
    ];
    if (level >= 2) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'q' }, { d: 'h' }], weight: 22 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '3/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'hd' }], weight: level <= 2 ? 55 : 35 },
      { value: [{ d: 'q' }, { d: 'h' }], weight: 35 },
    ];
    if (level >= 2) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'h' }], weight: 22 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '2/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'h' }], weight: 65 },
      { value: [{ d: 'q' }, { d: 'q' }], weight: 25 },
    ];
    if (level >= 2) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'q' }], weight: 20 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  // 6/8 終止小節
  const options68: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'hd' }], weight: level <= 2 ? 48 : 30 },
    { value: [{ d: 'qd' }, { d: 'qd' }], weight: 32 },
    { value: [{ d: 'q' }, { d: '8' }, { d: 'qd' }], weight: 28 },
  ];
  if (level >= 2) {
    options68.push({ value: [{ d: '8' }, { d: '8' }, { d: '8' }, { d: 'qd' }], weight: 26 });
  }
  return expandTokens(prng.weightedPick(options68));
}

/**
 * 依據拍號與難度生成單一小節的合法旋律節奏序列
 */
export function generateMeasureRhythm(
  timeSignature: TimeSignatureId,
  level: DifficultyLevel,
  options: {
    isFirstMeasure: boolean;
    isFinalMeasure: boolean;
    isCadenceHalfway: boolean;
  },
  prng: Prng
): RhythmToken[] {
  const tsSpec = TIME_SIGNATURES[timeSignature];

  if (options.isFinalMeasure) {
    return generateFinalMeasureRhythm(timeSignature, level, prng);
  }

  const rawTokens: RawToken[] = [];

  if (timeSignature === '4/4') {
    // 依據結構骨架切分 4/4（遵守中線原則，絕不跨過第 2-3 拍中線）
    const layouts: WeightedChoice<readonly ('1' | '2' | '3' | '4')[]>[] = [
      { value: ['1', '1', '1', '1'], weight: level === 1 ? 30 : 40 },
      { value: ['2', '1', '1'], weight: 24 },
      { value: ['1', '1', '2'], weight: options.isCadenceHalfway ? 40 : 24 },
      { value: ['2', '2'], weight: level <= 2 ? 24 : 14 },
      { value: ['3', '1'], weight: level <= 2 ? 12 : 8 },
    ];
    if (level === 1 && !options.isFirstMeasure) {
      layouts.push({ value: ['4'], weight: 10 });
    }

    const layout = prng.weightedPick(layouts);
    layout.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '4') {
        rawTokens.push({ d: 'w' });
      } else if (slot === '3') {
        rawTokens.push({ d: 'hd' });
      } else if (slot === '2') {
        rawTokens.push(...prng.weightedPick(getSimpleTwoBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '3/4') {
    const layouts: WeightedChoice<readonly ('1' | '2' | '3')[]>[] = [
      { value: ['1', '1', '1'], weight: level === 1 ? 35 : 46 },
      { value: ['2', '1'], weight: 30 },
      { value: ['1', '2'], weight: options.isCadenceHalfway ? 38 : 22 },
    ];
    if (level <= 2 && !options.isFirstMeasure) {
      layouts.push({ value: ['3'], weight: 12 });
    }

    const layout = prng.weightedPick(layouts);
    layout.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '3') {
        rawTokens.push({ d: 'hd' });
      } else if (slot === '2') {
        rawTokens.push(...prng.weightedPick(getSimpleTwoBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '2/4') {
    const layouts: WeightedChoice<readonly ('1' | '2')[]>[] = [
      { value: ['1', '1'], weight: level === 1 ? 58 : 70 },
      { value: ['2'], weight: options.isCadenceHalfway ? 42 : 28 },
    ];
    const layout = prng.weightedPick(layouts);
    layout.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '2') {
        rawTokens.push(...prng.weightedPick(getSimpleTwoBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else {
    // 6/8 複拍子：兩大拍（18 + 18）或偶爾整小節附點二分（36）
    const useFullBar = level === 1 && !options.isFirstMeasure && prng.chance(0.15);
    if (useFullBar) {
      rawTokens.push({ d: 'hd' });
    } else {
      for (let beat = 0; beat < 2; beat += 1) {
        const canRest = !(options.isFirstMeasure && beat === 0);
        rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
      }
    }
  }

  const tokens = expandTokens(rawTokens);

  // 安全防呆：不允許整個小節全為休止符；若全部休止，將第 1 個事件轉為發聲音符
  if (tokens.every((t) => t.isRest)) {
    tokens[0] = { ...tokens[0], isRest: false };
  }

  // 首小節第一個事件不可為休止符（確保主和弦明確開場）
  if (options.isFirstMeasure && tokens[0].isRest) {
    tokens[0] = { ...tokens[0], isRest: false };
  }

  // 嚴格核對總單位數
  const total = tokens.reduce((sum, t) => sum + t.durationUnits, 0);
  if (total !== tsSpec.unitsPerMeasure) {
    throw new Error(
      `節奏生成拍數異常（${timeSignature}）：預期 ${tsSpec.unitsPerMeasure}，實際 ${total}`
    );
  }

  return tokens;
}

/**
 * 依據拍號回傳「整小節長音」對應的時值代碼（用於鋼琴低難度左手長音或終止低音）
 */
export function getFullMeasureDuration(timeSignature: TimeSignatureId): DurationCode {
  switch (timeSignature) {
    case '4/4':
      return 'w';
    case '3/4':
      return 'hd';
    case '2/4':
      return 'h';
    case '6/8':
      return 'hd';
  }
}
