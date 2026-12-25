/**
 * 演算法節奏積木庫
 * 依據全 14 種拍號（2/4, 3/4, 4/4, 5/4, 6/4, 2/2, 3/2, 4/2, 3/8, 5/8, 6/8, 7/8, 9/8, 12/8）
 * 與難度（Level 1 ～ Level 8）提供完全符合記譜法規範的拍群模板。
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
 * 對齊 SRF 前 5 等級：
 * - L1：僅 q（無休止、無八分）
 * - L2：q + qr（無八分）
 * - L3～L4：加入 8+8（無八分休止、無十六分）
 * - L5：加入 8r 八分休止（無十六分／附點八分）
 * - L6+：加入 8d 與 16 十六分細分
 */
function getSimpleOneBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'q' }], weight: level <= 2 ? 75 : level <= 5 ? 42 : 26 },
  ];

  if (level >= 2 && allowRestHere) {
    choices.push({ value: [{ d: 'q', r: true }], weight: level === 2 ? 15 : 14 });
  }
  if (level >= 3) {
    choices.push({ value: [{ d: '8' }, { d: '8' }], weight: level === 3 ? 34 : 38 });
  }
  if (level >= 5 && allowRestHere) {
    choices.push(
      { value: [{ d: '8', r: true }, { d: '8' }], weight: 10 },
      { value: [{ d: '8' }, { d: '8', r: true }], weight: 8 }
    );
  }
  if (level >= 6) {
    choices.push(
      { value: [{ d: '8d' }, { d: '16' }], weight: level >= 7 ? 24 : 20 },
      { value: [{ d: '8' }, { d: '16' }, { d: '16' }], weight: level >= 7 ? 20 : 16 },
      { value: [{ d: '16' }, { d: '16' }, { d: '8' }], weight: level >= 7 ? 20 : 15 },
      {
        value: [{ d: '16' }, { d: '16' }, { d: '16' }, { d: '16' }],
        weight: level === 6 ? 18 : level === 7 ? 24 : 30,
      }
    );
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
    { value: [{ d: 'h' }], weight: level <= 2 ? 65 : level <= 5 ? 36 : 24 },
  ];

  if (level >= 2 && allowRestHere) {
    choices.push({ value: [{ d: 'h', r: true }], weight: 10 });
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
 * 複拍子（6/8, 9/8, 12/8, 3/8）與不規則 3 八分拍群單一大拍積木（18 units）
 * 對齊 SRF 前 5 等級：
 * - L1～L2：僅 qd 與 qdr（無八分音符）
 * - L3～L4：加入 q+8、8+8+8、8+q（無八分休止、無十六分）
 * - L5：加入 8r 八分休止（無十六分／附點八分）
 * - L6+：加入 8d 與 16 細分
 */
function getCompoundOneBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'qd' }], weight: level <= 2 ? 86 : level <= 5 ? 34 : 20 },
  ];

  if (allowRestHere) {
    choices.push({
      value: [{ d: 'qd', r: true }],
      weight: level === 1 ? 10 : 12,
    });
  }
  if (level >= 3) {
    choices.push(
      { value: [{ d: 'q' }, { d: '8' }], weight: 32 },
      { value: [{ d: '8' }, { d: '8' }, { d: '8' }], weight: 34 },
      { value: [{ d: '8' }, { d: 'q' }], weight: 14 }
    );
  }
  if (level >= 5 && allowRestHere) {
    choices.push(
      { value: [{ d: 'q' }, { d: '8', r: true }], weight: 10 },
      { value: [{ d: '8', r: true }, { d: '8' }, { d: '8' }], weight: 9 }
    );
  }
  if (level >= 6) {
    choices.push(
      { value: [{ d: '8d' }, { d: '16' }, { d: '8' }], weight: 20 },
      { value: [{ d: '8' }, { d: '16' }, { d: '16' }, { d: '8' }], weight: 18 },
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
 * 二分音符基底（2/2, 3/2, 4/2）1 大拍積木（24 units = 1 個二分音符）
 */
function getHalfBeatPatterns(
  level: DifficultyLevel,
  allowRestHere: boolean
): WeightedChoice<readonly RawToken[]>[] {
  const choices: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'h' }], weight: level <= 2 ? 56 : level <= 3 ? 38 : 26 },
    { value: [{ d: 'q' }, { d: 'q' }], weight: level <= 2 ? 44 : 36 },
  ];

  if (level >= 2 && allowRestHere) {
    choices.push(
      { value: [{ d: 'h', r: true }], weight: 8 },
      { value: [{ d: 'q', r: true }, { d: 'q' }], weight: 9 }
    );
  }
  if (level >= 3) {
    choices.push(
      { value: [{ d: 'q' }, { d: '8' }, { d: '8' }], weight: 22 },
      { value: [{ d: '8' }, { d: '8' }, { d: 'q' }], weight: 20 },
      { value: [{ d: 'qd' }, { d: '8' }], weight: 26 }
    );
  }
  if (level >= 4) {
    choices.push(
      { value: [{ d: '8' }, { d: 'q' }, { d: '8' }], weight: 16 },
      { value: [{ d: '8' }, { d: '8' }, { d: '8' }, { d: '8' }], weight: 20 }
    );
  }
  if (level >= 5 && allowRestHere) {
    choices.push(
      { value: [{ d: '8', r: true }, { d: '8' }, { d: 'q' }], weight: 8 },
      { value: [{ d: 'q' }, { d: '8', r: true }, { d: '8' }], weight: 8 }
    );
  }
  if (level >= 6) {
    choices.push({ value: [{ d: 'qd' }, { d: '16' }, { d: '16' }], weight: 16 });
  }
  return choices;
}

/**
 * 終止小節（最後一小節）專用節奏：確保最後一音為較長音符且不為休止符
 */
function generateFinalMeasureRhythm(
  timeSignature: TimeSignatureId,
  level: DifficultyLevel,
  prng: Prng,
  beatGrouping?: readonly number[]
): RhythmToken[] {
  if (timeSignature === '4/4' || timeSignature === '2/2') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'w' }], weight: level <= 2 ? 45 : 28 },
      { value: [{ d: 'h' }, { d: 'h' }], weight: 35 },
      { value: [{ d: 'q' }, { d: 'q' }, { d: 'h' }], weight: 30 },
    ];
    if (level >= 3) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'q' }, { d: 'h' }], weight: 22 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '3/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'hd' }], weight: level <= 2 ? 55 : 35 },
      { value: [{ d: 'q' }, { d: 'h' }], weight: 35 },
    ];
    if (level >= 3) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'h' }], weight: 22 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '2/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'h' }], weight: 65 },
      { value: [{ d: 'q' }, { d: 'q' }], weight: 25 },
    ];
    if (level >= 3) {
      options.push({ value: [{ d: '8' }, { d: '8' }, { d: 'q' }], weight: 20 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '5/4') {
    const is23 = beatGrouping?.[0] === 2;
    const options: WeightedChoice<readonly RawToken[]>[] = is23
      ? [
          { value: [{ d: 'h' }, { d: 'hd' }], weight: 45 },
          { value: [{ d: 'q' }, { d: 'q' }, { d: 'hd' }], weight: 35 },
          { value: [{ d: 'h' }, { d: 'q' }, { d: 'h' }], weight: 25 },
        ]
      : [
          { value: [{ d: 'hd' }, { d: 'h' }], weight: 45 },
          { value: [{ d: 'h' }, { d: 'q' }, { d: 'h' }], weight: 35 },
          { value: [{ d: 'q' }, { d: 'q' }, { d: 'q' }, { d: 'h' }], weight: 25 },
        ];
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '6/4') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'hd' }, { d: 'hd' }], weight: 45 },
      { value: [{ d: 'h' }, { d: 'q' }, { d: 'hd' }], weight: 35 },
      { value: [{ d: 'q' }, { d: 'q' }, { d: 'q' }, { d: 'hd' }], weight: 25 },
    ];
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '3/2') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'h' }, { d: 'w' }], weight: 45 },
      { value: [{ d: 'h' }, { d: 'h' }, { d: 'h' }], weight: 35 },
      { value: [{ d: 'q' }, { d: 'q' }, { d: 'w' }], weight: 25 },
    ];
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '4/2') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'w' }, { d: 'w' }], weight: 45 },
      { value: [{ d: 'h' }, { d: 'h' }, { d: 'w' }], weight: 35 },
      { value: [{ d: 'h' }, { d: 'h' }, { d: 'h' }, { d: 'h' }], weight: 25 },
    ];
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '3/8') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'qd' }], weight: 65 },
    ];
    if (level >= 3) {
      options.push({ value: [{ d: 'q' }, { d: '8' }], weight: 35 });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '5/8') {
    const is23 = beatGrouping?.[0] === 2;
    const options: WeightedChoice<readonly RawToken[]>[] = is23
      ? [{ value: [{ d: 'q' }, { d: 'qd' }], weight: 55 }]
      : [{ value: [{ d: 'qd' }, { d: 'q' }], weight: 55 }];
    if (level >= 3) {
      options.push(
        is23
          ? { value: [{ d: 'q' }, { d: 'q' }, { d: '8' }], weight: 30 }
          : { value: [{ d: 'q' }, { d: '8' }, { d: 'q' }], weight: 35 },
        is23
          ? { value: [{ d: '8' }, { d: '8' }, { d: 'qd' }], weight: 28 }
          : { value: [{ d: '8' }, { d: '8' }, { d: '8' }, { d: 'q' }], weight: 25 }
      );
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '7/8') {
    const key = beatGrouping ? beatGrouping.join('+') : '2+2+3';
    const options: WeightedChoice<readonly RawToken[]>[] =
      key === '2+3+2'
        ? [{ value: [{ d: 'q' }, { d: 'qd' }, { d: 'q' }], weight: 55 }]
        : key === '3+2+2'
          ? [
              { value: [{ d: 'qd' }, { d: 'h' }], weight: 48 },
              { value: [{ d: 'qd' }, { d: 'q' }, { d: 'q' }], weight: 38 },
            ]
          : [
              { value: [{ d: 'h' }, { d: 'qd' }], weight: 48 },
              { value: [{ d: 'q' }, { d: 'q' }, { d: 'qd' }], weight: 38 },
            ];
    if (level >= 3) {
      if (key === '2+3+2') {
        options.push(
          { value: [{ d: 'q' }, { d: 'q' }, { d: '8' }, { d: 'q' }], weight: 35 },
          { value: [{ d: '8' }, { d: '8' }, { d: 'qd' }, { d: 'q' }], weight: 26 }
        );
      } else if (key === '3+2+2') {
        options.push({
          value: [{ d: '8' }, { d: '8' }, { d: '8' }, { d: 'h' }],
          weight: 26,
        });
      } else {
        options.push({
          value: [{ d: '8' }, { d: '8' }, { d: 'q' }, { d: 'qd' }],
          weight: 26,
        });
      }
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '9/8') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'hd' }, { d: 'qd' }], weight: 42 },
      { value: [{ d: 'qd' }, { d: 'qd' }, { d: 'qd' }], weight: 34 },
    ];
    if (level >= 3) {
      options.push({
        value: [{ d: 'q' }, { d: '8' }, { d: 'qd' }, { d: 'qd' }],
        weight: 24,
      });
    }
    return expandTokens(prng.weightedPick(options));
  }

  if (timeSignature === '12/8') {
    const options: WeightedChoice<readonly RawToken[]>[] = [
      { value: [{ d: 'hd' }, { d: 'hd' }], weight: 46 },
      { value: [{ d: 'qd' }, { d: 'qd' }, { d: 'hd' }], weight: 34 },
    ];
    if (level >= 3) {
      options.push({
        value: [{ d: 'q' }, { d: '8' }, { d: 'qd' }, { d: 'hd' }],
        weight: 24,
      });
    }
    return expandTokens(prng.weightedPick(options));
  }

  // 6/8 終止小節
  const options68: WeightedChoice<readonly RawToken[]>[] = [
    { value: [{ d: 'hd' }], weight: level <= 2 ? 48 : 30 },
    { value: [{ d: 'qd' }, { d: 'qd' }], weight: 32 },
  ];
  if (level >= 3) {
    options68.push(
      { value: [{ d: 'q' }, { d: '8' }, { d: 'qd' }], weight: 28 },
      { value: [{ d: '8' }, { d: '8' }, { d: '8' }, { d: 'qd' }], weight: 26 }
    );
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
    beatGrouping?: readonly number[];
  },
  prng: Prng
): RhythmToken[] {
  const tsSpec = TIME_SIGNATURES[timeSignature];

  if (options.isFinalMeasure) {
    return generateFinalMeasureRhythm(
      timeSignature,
      level,
      prng,
      options.beatGrouping
    );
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
        // Level 2+ 允許於非首拍出現附點二分休止符（hdr）
        const useDottedHalfRest = level >= 2 && canRest && prng.chance(0.12);
        rawTokens.push(useDottedHalfRest ? { d: 'hd', r: true } : { d: 'hd' });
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
  } else if (timeSignature === '5/4') {
    // 5/4：依實際拍群（2+3 或 3+2）拼裝（總計 60 units）
    const grouping = options.beatGrouping ?? [3, 2];
    const group3Layouts: WeightedChoice<readonly ('1' | '2' | '3')[]>[] = [
      { value: ['1', '1', '1'], weight: 45 },
      { value: ['2', '1'], weight: 30 },
      { value: ['1', '2'], weight: 18 },
      { value: ['3'], weight: level <= 2 ? 12 : 6 },
    ];
    const group2Layouts: WeightedChoice<readonly ('1' | '2')[]>[] = [
      { value: ['1', '1'], weight: 62 },
      { value: ['2'], weight: options.isCadenceHalfway ? 48 : 32 },
    ];
    const slots = grouping.flatMap((g) =>
      g === 3 ? prng.weightedPick(group3Layouts) : prng.weightedPick(group2Layouts)
    );
    slots.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '3') {
        const useDottedHalfRest = level >= 2 && canRest && prng.chance(0.12);
        rawTokens.push(useDottedHalfRest ? { d: 'hd', r: true } : { d: 'hd' });
      } else if (slot === '2') {
        rawTokens.push(...prng.weightedPick(getSimpleTwoBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '6/4') {
    // 6/4：標準 3+3 拍群結構（36 + 36 = 72 units）
    const group3Layouts: WeightedChoice<readonly ('1' | '2' | '3')[]>[] = [
      { value: ['1', '1', '1'], weight: 46 },
      { value: ['2', '1'], weight: 28 },
      { value: ['1', '2'], weight: 18 },
      { value: ['3'], weight: level <= 2 ? 14 : 8 },
    ];
    const slots = [
      ...prng.weightedPick(group3Layouts),
      ...prng.weightedPick(group3Layouts),
    ];
    slots.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '3') {
        const useDottedHalfRest = level >= 2 && canRest && prng.chance(0.12);
        rawTokens.push(useDottedHalfRest ? { d: 'hd', r: true } : { d: 'hd' });
      } else if (slot === '2') {
        rawTokens.push(...prng.weightedPick(getSimpleTwoBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '2/2') {
    // 2/2：兩大二分音符拍（24 + 24 = 48 units）
    const useFullBar = level <= 2 && !options.isFirstMeasure && prng.chance(0.15);
    if (useFullBar) {
      rawTokens.push({ d: 'w' });
    } else {
      for (let beat = 0; beat < 2; beat += 1) {
        const canRest = !(options.isFirstMeasure && beat === 0);
        rawTokens.push(...prng.weightedPick(getHalfBeatPatterns(level, canRest)));
      }
    }
  } else if (timeSignature === '3/2') {
    // 3/2：三大二分音符拍（24 × 3 = 72 units）
    const layouts: WeightedChoice<readonly ('1' | '2')[]>[] = [
      { value: ['1', '1', '1'], weight: 65 },
      { value: ['2', '1'], weight: 20 },
      { value: ['1', '2'], weight: options.isCadenceHalfway ? 30 : 15 },
    ];
    const layout = prng.weightedPick(layouts);
    layout.forEach((slot, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (slot === '2') {
        rawTokens.push({ d: 'w' });
      } else {
        rawTokens.push(...prng.weightedPick(getHalfBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '4/2') {
    // 4/2：四大二分音符拍（遵守 2+2 中線，48 + 48 = 96 units）
    for (let half = 0; half < 2; half += 1) {
      const canRestFirst = !(options.isFirstMeasure && half === 0);
      if (prng.chance(level <= 2 ? 0.25 : 0.14)) {
        rawTokens.push({ d: 'w' });
      } else {
        rawTokens.push(...prng.weightedPick(getHalfBeatPatterns(level, canRestFirst)));
        rawTokens.push(...prng.weightedPick(getHalfBeatPatterns(level, true)));
      }
    }
  } else if (timeSignature === '3/8') {
    // 3/8：1 組 3 個八分音符（18 units）
    const canRest = !options.isFirstMeasure;
    rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
  } else if (timeSignature === '5/8') {
    // 5/8：依實際拍群（2+3 或 3+2）拼裝（總計 30 units）
    const grouping = options.beatGrouping ?? [3, 2];
    grouping.forEach((g, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (g === 3) {
        rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '7/8') {
    // 7/8：依實際拍群（2+2+3、2+3+2 或 3+2+2）拼裝（總計 42 units）
    const grouping = options.beatGrouping ?? [2, 2, 3];
    grouping.forEach((g, idx) => {
      const canRest = !(options.isFirstMeasure && idx === 0);
      if (g === 3) {
        rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
      } else {
        rawTokens.push(...prng.weightedPick(getSimpleOneBeatPatterns(level, canRest)));
      }
    });
  } else if (timeSignature === '9/8') {
    // 9/8：三大附點四分拍（18 × 3 = 54 units）
    for (let beat = 0; beat < 3; beat += 1) {
      const canRest = !(options.isFirstMeasure && beat === 0);
      rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
    }
  } else if (timeSignature === '12/8') {
    // 12/8：四大附點四分拍（18 × 4 = 72 units）
    for (let beat = 0; beat < 4; beat += 1) {
      const canRest = !(options.isFirstMeasure && beat === 0);
      rawTokens.push(...prng.weightedPick(getCompoundOneBeatPatterns(level, canRest)));
    }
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
 * 依據拍號與不規則拍群回傳「整小節長音」對應的時值代碼序列（用於鋼琴低難度左手長音或終止低音）
 */
export function getFullMeasureDurations(
  timeSignature: TimeSignatureId,
  beatGrouping?: readonly number[]
): readonly DurationCode[] {
  switch (timeSignature) {
    case '4/4':
    case '2/2':
      return ['w'];
    case '3/4':
    case '6/8':
      return ['hd'];
    case '2/4':
      return ['h'];
    case '5/4':
      return beatGrouping?.[0] === 2 ? ['h', 'hd'] : ['hd', 'h'];
    case '6/4':
    case '12/8':
      return ['hd', 'hd'];
    case '3/2':
      return ['w', 'h'];
    case '4/2':
      return ['w', 'w'];
    case '3/8':
      return ['qd'];
    case '5/8':
      return beatGrouping?.[0] === 2 ? ['q', 'qd'] : ['qd', 'q'];
    case '7/8': {
      const key = beatGrouping ? beatGrouping.join('+') : '2+2+3';
      if (key === '2+3+2') return ['q', 'qd', 'q'];
      if (key === '3+2+2') return ['qd', 'h'];
      return ['h', 'qd'];
    }
    case '9/8':
      return ['hd', 'qd'];
  }
}
