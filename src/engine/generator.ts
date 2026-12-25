/**
 * 演算法即時視奏樂譜生成器
 * 支援：
 * 1. Mulberry32 PRNG 可重現生成（相同 ScoreConfig + seed 產出 100% 一致樂譜）
 * 2. 調式：大調（Major）、自然小調（Natural Minor）、和聲小調（Harmonic Minor）
 * 3. 樂器與人聲：鋼琴大譜表、小提琴、大提琴、人聲單聲部（S/A/T/B）、人聲四部視唱（SATB 合唱對位）
 * 4. 樂理硬性保證：級進為主（約 70%）、跳進不超標、大跳反向級進解決、隱含和聲、終止主音與 100% 嚴格拍數校驗
 */

import {
  DURATION_UNITS,
  type DifficultyLevel,
  type DifficultySpec,
  type DurationCode,
  type GeneratedScore,
  type HarmonyDegree,
  type MeasureVoice,
  type ModeId,
  type Pitch,
  type ScoreConfig,
  type ScoreEvent,
  type ScoreMeasure,
  type TimeSignatureId,
  type VocalPartId,
} from './types';
import { createPrng, normalizeSeed, type Prng, type WeightedChoice } from './prng';
import {
  buildDiatonicScaleInRange,
  DIFFICULTY_SPECS,
  getMelodyClef,
  getMelodyMidiRange,
  getPianoBassMidiRange,
  getTonalityLabel,
  getVocalPartMidiRange,
  HARMONY_CHORD_DEGREES,
  INSTRUMENTS,
  IRREGULAR_GROUPING_OPTIONS,
  isChordTone,
  resolveKeySignature,
  resolveMode,
  selectFocusedScaleWindow,
  selectHarmonyProgression,
  TIME_SIGNATURES,
} from './musicTheory';
import {
  generateMeasureRhythm,
  getFullMeasureDurations,
  type RhythmToken,
} from './rhythmPatterns';

interface MelodySlot {
  measureIndex: number;
  eventIndexInMeasure: number;
  startUnitInMeasure: number;
  startUnitGlobal: number;
  token: RhythmToken;
  harmony: HarmonyDegree;
  isStrongBeat: boolean;
}

/**
 * 判斷小節內某個起始時間是否為強拍／次強拍
 */
function isStrongBeatPosition(
  timeSignature: TimeSignatureId,
  startUnitInMeasure: number,
  beatGrouping?: readonly number[]
): boolean {
  if (startUnitInMeasure === 0) return true;
  if (beatGrouping && beatGrouping.length > 0) {
    const unitPerBeat = TIME_SIGNATURES[timeSignature].mainBeatUnits;
    let acc = 0;
    for (const g of beatGrouping) {
      if (startUnitInMeasure === acc) return true;
      acc += g * unitPerBeat;
    }
    return false;
  }
  if (timeSignature === '4/4' && startUnitInMeasure === 24) return true;
  if (timeSignature === '5/4' && startUnitInMeasure === 36) return true;
  if (timeSignature === '6/4' && startUnitInMeasure === 36) return true;
  if (timeSignature === '4/2' && startUnitInMeasure === 48) return true;
  if (timeSignature === '5/8' && startUnitInMeasure === 18) return true;
  if (timeSignature === '6/8' && startUnitInMeasure === 18) return true;
  if (timeSignature === '7/8' && (startUnitInMeasure === 12 || startUnitInMeasure === 24)) {
    return true;
  }
  if (timeSignature === '9/8' && (startUnitInMeasure === 18 || startUnitInMeasure === 36)) {
    return true;
  }
  if (
    timeSignature === '12/8' &&
    (startUnitInMeasure === 18 || startUnitInMeasure === 36 || startUnitInMeasure === 54)
  ) {
    return true;
  }
  return false;
}

/**
 * 在音階陣列中找出最接近指定索引且屬於目標音級（scaleDegree）的索引
 */
function findNearestScaleIndexByDegree(
  scale: readonly Pitch[],
  targetDegree: number,
  referenceIndex: number
): number {
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < scale.length; i += 1) {
    if (scale[i].scaleDegree === targetDegree) {
      const dist = Math.abs(i - referenceIndex);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

/**
 * 挑選初始開場音：
 * - 前 4 個等級（Level 1 ～ Level 4）：強制從該調性的主音（Tonic，scaleDegree === 0）開始
 * - Level 5 以上：落於主和弦 I / i（1、3、5 級，優先主音 1）
 */
function chooseOpeningNoteIndex(
  scale: readonly Pitch[],
  prng: Prng,
  forceTonic: boolean
): number {
  const candidates: WeightedChoice<number>[] = [];
  const idealCenter = Math.floor(scale.length * 0.38);

  for (let i = 0; i < scale.length; i += 1) {
    const deg = scale[i].scaleDegree;
    if (forceTonic) {
      if (deg !== 0) continue;
    } else if (deg !== 0 && deg !== 2 && deg !== 4) {
      continue;
    }

    let weight = deg === 0 ? 60 : deg === 4 ? 24 : 16;
    const distFromIdeal = Math.abs(i - idealCenter);
    weight *= Math.max(0.35, 1.2 - distFromIdeal * 0.12);
    candidates.push({ value: i, weight });
  }

  if (candidates.length === 0) {
    return 0;
  }
  return prng.weightedPick(candidates);
}

/**
 * 決定下一個發聲音符在音階中的索引
 */
function chooseNextNoteIndex(params: {
  scale: readonly Pitch[];
  prevIdx: number;
  lastDelta: number;
  consecutiveRepeats: number;
  harmony: HarmonyDegree;
  mode: ModeId;
  isStrongBeat: boolean;
  isVocal: boolean;
  level: DifficultyLevel;
  remainingSoundingNotes: number;
  targetTonicIdx: number;
  prng: Prng;
}): number {
  const {
    scale,
    prevIdx,
    lastDelta,
    consecutiveRepeats,
    harmony,
    mode,
    isStrongBeat,
    isVocal,
    level,
    remainingSoundingNotes,
    targetTonicIdx,
    prng,
  } = params;

  const spec = DIFFICULTY_SPECS[level];
  const maxLeap = spec.maxLeapSteps;

  // 1. 最後一個發聲音符：強制落於主音 Tonic
  if (remainingSoundingNotes === 0) {
    if (Math.abs(targetTonicIdx - prevIdx) <= maxLeap) {
      return targetTonicIdx;
    }
    const reachableTonic = scale.findIndex(
      (p, i) => p.scaleDegree === 0 && Math.abs(i - prevIdx) <= maxLeap
    );
    return reachableTonic !== -1 ? reachableTonic : targetTonicIdx;
  }

  // 2. 倒數第 1 個過渡音：優先落於導音（-1）或上主音（+1）形成正格終止解決
  if (remainingSoundingNotes === 1) {
    const cadenceNeighbors: WeightedChoice<number>[] = [];
    const leadingToneIdx = targetTonicIdx - 1;
    const supertonicIdx = targetTonicIdx + 1;

    if (
      leadingToneIdx >= 0 &&
      Math.abs(leadingToneIdx - prevIdx) <= maxLeap &&
      leadingToneIdx !== prevIdx
    ) {
      // 和聲小調特別凸顯升高導音 → 主音的半音張力解決
      cadenceNeighbors.push({
        value: leadingToneIdx,
        weight: mode === 'harmonic_minor' ? 72 : 56,
      });
    }
    if (
      supertonicIdx < scale.length &&
      Math.abs(supertonicIdx - prevIdx) <= maxLeap &&
      supertonicIdx !== prevIdx
    ) {
      cadenceNeighbors.push({ value: supertonicIdx, weight: 42 });
    }
    if (cadenceNeighbors.length > 0) {
      return prng.weightedPick(cadenceNeighbors);
    }
  }

  // 3. 歸巢距離約束：保證於剩餘音符數內以合法步幅平滑抵達目標主音
  const maxReachableDistToTonic = remainingSoundingNotes * Math.min(maxLeap, 2);
  const mustMoveTowardTonic =
    remainingSoundingNotes <= 4 &&
    Math.abs(targetTonicIdx - prevIdx) >= maxReachableDistToTonic - 1;

  if (mustMoveTowardTonic) {
    const dir = targetTonicIdx > prevIdx ? 1 : -1;
    const stepSize = Math.min(
      Math.max(
        1,
        Math.ceil(Math.abs(targetTonicIdx - prevIdx) / Math.max(1, remainingSoundingNotes))
      ),
      maxLeap
    );
    return Math.max(0, Math.min(scale.length - 1, prevIdx + dir * stepSize));
  }

  // 4. 大跳後反向級進解決（Leap Recovery）
  const prevWasLargeLeap = Math.abs(lastDelta) >= spec.largeLeapThreshold;
  if (prevWasLargeLeap) {
    const contraryDir = lastDelta > 0 ? -1 : 1;
    const resolvedIdx = prevIdx + contraryDir;
    if (
      resolvedIdx >= 0 &&
      resolvedIdx < scale.length &&
      Math.abs(targetTonicIdx - resolvedIdx) <= remainingSoundingNotes * maxLeap &&
      prng.chance(0.88)
    ) {
      return resolvedIdx;
    }
  }

  // 5. 一般加權候選評估（人聲視唱略提高級進歌唱性權重）
  const prevWasLeap = Math.abs(lastDelta) >= 2;
  const centerIdx = (scale.length - 1) / 2;
  const effectiveStepwiseProb = isVocal
    ? Math.min(0.88, spec.stepwiseProbability + 0.05)
    : spec.stepwiseProbability;
  const candidates: WeightedChoice<number>[] = [];

  for (let idx = 0; idx < scale.length; idx += 1) {
    const delta = idx - prevIdx;
    const dist = Math.abs(delta);

    if (dist > maxLeap) continue;
    if (Math.abs(targetTonicIdx - idx) > remainingSoundingNotes * maxLeap) continue;
    if (dist === 0 && consecutiveRepeats >= 1) continue;
    if (prevWasLeap && dist >= 2 && level <= 5) continue;

    // 和聲小調中，升高導音（degree 6）後強烈傾向直接上行級進解決至主音（degree 0）
    let harmonicMinorBonus = 1;
    if (mode === 'harmonic_minor') {
      const prevDeg = scale[prevIdx].scaleDegree;
      const candDeg = scale[idx].scaleDegree;
      if (prevDeg === 6 && candDeg === 0 && delta === 1) {
        harmonicMinorBonus = 2.8;
      }
      // 減少非屬和弦上的連續增二度（6 ↔ #7）突兀跳動（僅做軟性抑制）
      if (
        harmony !== 'V' &&
        ((prevDeg === 5 && candDeg === 6) || (prevDeg === 6 && candDeg === 5))
      ) {
        harmonicMinorBonus = 0.4;
      }
    }

    let weight = 0;
    if (dist === 1) {
      weight = 100 * effectiveStepwiseProb;
      if (Math.abs(idx - centerIdx) < Math.abs(prevIdx - centerIdx)) {
        weight *= 1.15;
      }
    } else if (dist === 0) {
      weight = 9;
    } else if (dist === 2) {
      weight = 22 * (1 - effectiveStepwiseProb + 0.3);
      if (prevWasLeap) weight *= 0.25;
    } else {
      weight = (16 / (dist - 1)) * (1 - effectiveStepwiseProb + 0.25);
      if (prevWasLeap) weight *= 0.15;
    }

    const inChord = isChordTone(scale[idx].scaleDegree, harmony);
    if (isStrongBeat) {
      weight *= inChord ? 2.6 : 0.45;
    } else if (inChord) {
      weight *= 1.25;
    }

    weight *= harmonicMinorBonus;

    if (remainingSoundingNotes <= 3) {
      const distNow = Math.abs(targetTonicIdx - prevIdx);
      const distNext = Math.abs(targetTonicIdx - idx);
      if (distNext < distNow) {
        weight *= 1.8;
      }
    }

    if (weight > 0) {
      candidates.push({ value: idx, weight });
    }
  }

  if (candidates.length === 0) {
    const dir = targetTonicIdx >= prevIdx ? 1 : -1;
    return Math.max(0, Math.min(scale.length - 1, prevIdx + dir));
  }

  return prng.weightedPick(candidates);
}

/**
 * 檢查兩聲部從前拍到當前拍是否形成平行五度或平行八度／同度
 */
function hasParallelFifthOrOctave(
  prevHigh: number,
  prevLow: number,
  currHigh: number,
  currLow: number
): boolean {
  const dHigh = currHigh - prevHigh;
  const dLow = currLow - prevLow;
  // 必須同向移動（皆上升或皆下降）才構成平行
  if ((dHigh > 0 && dLow > 0) || (dHigh < 0 && dLow < 0)) {
    const prevInt = Math.abs(prevHigh - prevLow) % 12;
    const currInt = Math.abs(currHigh - currLow) % 12;
    if ((prevInt === 7 && currInt === 7) || (prevInt === 0 && currInt === 0)) {
      return true;
    }
  }
  return false;
}

/**
 * SATB 四部和聲對位配置（為單一發聲槽位在嚴格無聲部交叉前提下選出最佳 Alto / Tenor / Bass 組合）
 */
function solveSatbChordVoicing(params: {
  soprano: Pitch;
  harmony: HarmonyDegree;
  mode: ModeId;
  isStrongBeat: boolean;
  isOpeningOrFinal: boolean;
  altoScale: readonly Pitch[];
  tenorScale: readonly Pitch[];
  bassScale: readonly Pitch[];
  prevVoicing: { soprano: Pitch; alto: Pitch; tenor: Pitch; bass: Pitch } | null;
}): { alto: Pitch; tenor: Pitch; bass: Pitch } {
  const {
    soprano,
    harmony,
    mode,
    isStrongBeat,
    isOpeningOrFinal,
    altoScale,
    tenorScale,
    bassScale,
    prevVoicing,
  } = params;

  const [rootDeg, thirdDeg, fifthDeg] = HARMONY_CHORD_DEGREES[harmony];
  const chordDegSet = new Set<number>([rootDeg, thirdDeg, fifthDeg]);

  const altoChordCands = altoScale.filter(
    (p) => chordDegSet.has(p.scaleDegree) && p.midi <= soprano.midi
  );
  const tenorChordCands = tenorScale.filter(
    (p) => chordDegSet.has(p.scaleDegree) && p.midi <= soprano.midi
  );
  let bassChordCands = bassScale.filter(
    (p) => chordDegSet.has(p.scaleDegree) && p.midi <= soprano.midi
  );

  // 首拍與終止拍強制 Bass 落於主音（或該和弦根音）
  if (isOpeningOrFinal) {
    const rootBass = bassChordCands.filter((p) => p.scaleDegree === rootDeg);
    if (rootBass.length > 0) {
      bassChordCands = rootBass;
    }
  }

  // 安全後備：極端低音下若和弦候選為空，退回使用合法調內低音
  const altos =
    altoChordCands.length > 0
      ? altoChordCands
      : altoScale.filter((p) => p.midi <= soprano.midi);
  const tenors =
    tenorChordCands.length > 0
      ? tenorChordCands
      : tenorScale.filter((p) => p.midi <= soprano.midi);
  const basses =
    bassChordCands.length > 0
      ? bassChordCands
      : bassScale.filter((p) => p.midi <= soprano.midi);

  let bestCombo: { alto: Pitch; tenor: Pitch; bass: Pitch } | null = null;
  let bestScore = Infinity;

  const idealAltoMidi = Math.min(soprano.midi - 4, 65);
  const idealTenorMidi = Math.min(idealAltoMidi - 5, 57);
  const idealBassMidi = 48;

  for (const alto of altos) {
    if (alto.midi > soprano.midi) continue;
    for (const tenor of tenors) {
      if (tenor.midi > alto.midi) continue;
      for (const bass of basses) {
        if (bass.midi > tenor.midi) continue;

        let cost = 0;

        // 1. 聲部間距規範（S-A 與 A-T 盡量在 1 個八度內）
        const saGap = soprano.midi - alto.midi;
        const atGap = alto.midi - tenor.midi;
        const tbGap = tenor.midi - bass.midi;
        if (saGap > 12) cost += 28 + (saGap - 12) * 3;
        if (atGap > 12) cost += 28 + (atGap - 12) * 3;
        if (tbGap > 19) cost += 10;
        if (saGap === 0) cost += 6;
        if (atGap === 0) cost += 6;

        // 2. 和弦音覆蓋完整性（重視三音與根音，不重複和聲小調導音）
        const degs = [
          soprano.scaleDegree,
          alto.scaleDegree,
          tenor.scaleDegree,
          bass.scaleDegree,
        ];
        if (!degs.includes(rootDeg)) cost += 38;
        if (!degs.includes(thirdDeg)) cost += 42;
        if (!degs.includes(fifthDeg)) cost += 7;

        // 和聲小調屬和弦不重複導音（degree 6）
        if (mode === 'harmonic_minor' && harmony === 'V') {
          const leadingCount = degs.filter((d) => d === 6).length;
          if (leadingCount > 1) cost += 35;
        }

        // 3. 低音功能穩定性（強拍偏好原位根音）
        if (isStrongBeat && bass.scaleDegree !== rootDeg) {
          cost += 16;
        }
        if (bass.scaleDegree === fifthDeg) {
          // 減少不穩定的第二轉位（六四和弦）
          cost += 12;
        }

        // 4. 平穩聲部連接（Smooth Voice Leading）與平行五八度抑制
        if (prevVoicing) {
          const dA = Math.abs(alto.midi - prevVoicing.alto.midi);
          const dT = Math.abs(tenor.midi - prevVoicing.tenor.midi);
          const dB = Math.abs(bass.midi - prevVoicing.bass.midi);

          cost += dA * 2.6 + dT * 2.6 + dB * 1.4;
          if (dA > 5) cost += (dA - 5) * 6;
          if (dT > 5) cost += (dT - 5) * 6;
          if (dB > 7) cost += (dB - 7) * 4;

          // 外聲部反向進行獎勵
          const sDir = Math.sign(soprano.midi - prevVoicing.soprano.midi);
          const bDir = Math.sign(bass.midi - prevVoicing.bass.midi);
          if (sDir !== 0 && bDir !== 0 && sDir === -bDir) {
            cost -= 4;
          }

          // 檢查所有 6 對聲部是否有平行五度／八度
          const pairs: Array<[number, number, number, number]> = [
            [prevVoicing.soprano.midi, prevVoicing.alto.midi, soprano.midi, alto.midi],
            [prevVoicing.soprano.midi, prevVoicing.tenor.midi, soprano.midi, tenor.midi],
            [prevVoicing.soprano.midi, prevVoicing.bass.midi, soprano.midi, bass.midi],
            [prevVoicing.alto.midi, prevVoicing.tenor.midi, alto.midi, tenor.midi],
            [prevVoicing.alto.midi, prevVoicing.bass.midi, alto.midi, bass.midi],
            [prevVoicing.tenor.midi, prevVoicing.bass.midi, tenor.midi, bass.midi],
          ];
          for (const [ph, pl, ch, cl] of pairs) {
            if (hasParallelFifthOrOctave(ph, pl, ch, cl)) {
              cost += 48;
            }
          }
        } else {
          // 起始和弦：傾向自然居中分佈
          cost +=
            Math.abs(alto.midi - idealAltoMidi) * 0.8 +
            Math.abs(tenor.midi - idealTenorMidi) * 0.8 +
            Math.abs(bass.midi - idealBassMidi) * 0.7;
        }

        if (cost < bestScore) {
          bestScore = cost;
          bestCombo = { alto, tenor, bass };
        }
      }
    }
  }

  if (bestCombo) {
    return bestCombo;
  }

  // 極端安全保底（保證永不失敗且無聲部交叉）
  const fallbackAlto =
    altoScale.filter((p) => p.midi <= soprano.midi).pop() ?? altoScale[0];
  const fallbackTenor =
    tenorScale.filter((p) => p.midi <= fallbackAlto.midi).pop() ?? tenorScale[0];
  const fallbackBass =
    bassScale.filter((p) => p.midi <= fallbackTenor.midi).pop() ?? bassScale[0];
  return { alto: fallbackAlto, tenor: fallbackTenor, bass: fallbackBass };
}

/**
 * 依據和聲級數，在鋼琴左手合法音階中挑選具平穩聲部連接的三和弦音組 [low, mid, high] 與單音根音
 */
function buildBassChordVoicing(
  bassScale: readonly Pitch[],
  harmony: HarmonyDegree,
  anchorMidi: number
): { root: Pitch; fifth: Pitch; triad: Pitch[] } {
  const [rootDeg, thirdDeg, fifthDeg] = HARMONY_CHORD_DEGREES[harmony];

  const rootCandidates = bassScale
    .map((p, idx) => ({ pitch: p, idx }))
    .filter((item) => item.pitch.scaleDegree === rootDeg);

  let chosenRoot = rootCandidates[0] ?? { pitch: bassScale[0], idx: 0 };
  let bestScore = Infinity;

  for (const cand of rootCandidates) {
    const hasSpaceAbove = cand.idx + 4 < bassScale.length;
    const penalty = hasSpaceAbove ? 0 : 24;
    const score = Math.abs(cand.pitch.midi - anchorMidi) + penalty;
    if (score < bestScore) {
      bestScore = score;
      chosenRoot = cand;
    }
  }

  const root = chosenRoot.pitch;

  const fifthAbove = bassScale[chosenRoot.idx + 4];
  const fifthBelow = bassScale[chosenRoot.idx - 3];
  const fifth =
    fifthAbove && fifthAbove.scaleDegree === fifthDeg
      ? fifthAbove
      : fifthBelow && fifthBelow.scaleDegree === fifthDeg
        ? fifthBelow
        : root;

  const thirdAbove = bassScale[chosenRoot.idx + 2];
  let triad: Pitch[] = [];

  if (
    thirdAbove &&
    thirdAbove.scaleDegree === thirdDeg &&
    fifthAbove &&
    fifthAbove.scaleDegree === fifthDeg
  ) {
    triad = [root, thirdAbove, fifthAbove];
  } else {
    const chordPitches = bassScale.filter((p) =>
      [rootDeg, thirdDeg, fifthDeg].includes(p.scaleDegree)
    );
    if (chordPitches.length >= 3) {
      let bestStart = 0;
      let bestDist = Infinity;
      for (let i = 0; i <= chordPitches.length - 3; i += 1) {
        const midMidi = chordPitches[i + 1].midi;
        const dist = Math.abs(midMidi - anchorMidi);
        if (dist < bestDist) {
          bestDist = dist;
          bestStart = i;
        }
      }
      triad = [
        chordPitches[bestStart],
        chordPitches[bestStart + 1],
        chordPitches[bestStart + 2],
      ];
    } else if (chordPitches.length > 0) {
      triad = chordPitches;
    } else {
      triad = [root];
    }
  }

  triad = Array.from(new Map(triad.map((p) => [p.midi, p])).values()).sort(
    (a, b) => a.midi - b.midi
  );

  return { root, fifth, triad };
}

/**
 * 取得擴充拍號（5/4, 6/4, 2/2, 3/2, 4/2, 3/8, 5/8, 7/8, 9/8, 12/8）的鋼琴左手律動拍群
 * 每個拍群皆為 12、18 或 24 units，保證總和精確等於 unitsPerMeasure。
 */
function getExtendedLeftHandBeatGroups(
  timeSignature: TimeSignatureId,
  beatGrouping?: readonly number[]
): readonly (12 | 18 | 24)[] {
  switch (timeSignature) {
    case '5/4':
      return beatGrouping?.[0] === 2 ? [24, 24, 12] : [24, 12, 24];
    case '6/4':
      return [24, 12, 24, 12];
    case '2/2':
      return [24, 24];
    case '3/2':
      return [24, 24, 24];
    case '4/2':
      return [24, 24, 24, 24];
    case '3/8':
      return [18];
    case '5/8':
      return (beatGrouping ?? [3, 2]).map((g) => (g === 3 ? 18 : 12));
    case '7/8':
      return (beatGrouping ?? [2, 2, 3]).map((g) => (g === 3 ? 18 : 12));
    case '9/8':
      return [18, 18, 18];
    case '12/8':
      return [18, 18, 18, 18];
    default:
      return [24];
  }
}

/**
 * 為單一左手律動拍群（12 / 18 / 24 units）填充對應難度織體的音符事件
 */
function pushExtendedLeftHandGroupEvents(
  rawEvents: Array<{ duration: DurationCode; pitches: Pitch[] }>,
  groupUnits: 12 | 18 | 24,
  groupIndex: number,
  style: DifficultySpec['pianoLeftHandStyle'],
  voicing: {
    root: Pitch;
    fifth: Pitch;
    openFifthPitches: Pitch[];
    triad: Pitch[];
  }
): void {
  const { root, fifth, openFifthPitches, triad } = voicing;
  const low = triad[0];
  const mid = triad[1] ?? root;
  const high = triad[2] ?? fifth;
  const upperPair = triad.length >= 3 ? [mid, high] : triad;
  const groupPitch = groupIndex % 2 === 0 ? root : fifth;

  if (style === 'half-root-fifth') {
    if (groupUnits === 24) {
      rawEvents.push({ duration: 'h', pitches: [groupPitch] });
    } else if (groupUnits === 18) {
      rawEvents.push({ duration: 'qd', pitches: [groupPitch] });
    } else {
      rawEvents.push({ duration: 'q', pitches: [groupPitch] });
    }
    return;
  }

  if (style === 'open-fifth') {
    if (groupUnits === 24) {
      rawEvents.push({ duration: 'h', pitches: openFifthPitches });
    } else if (groupUnits === 18) {
      rawEvents.push({ duration: 'qd', pitches: openFifthPitches });
    } else {
      rawEvents.push({ duration: 'q', pitches: openFifthPitches });
    }
    return;
  }

  if (style === 'block-chords') {
    if (groupUnits === 24) {
      rawEvents.push(
        { duration: 'q', pitches: [low] },
        { duration: 'q', pitches: triad }
      );
    } else if (groupUnits === 18) {
      rawEvents.push({ duration: 'qd', pitches: triad });
    } else {
      rawEvents.push({ duration: 'q', pitches: triad });
    }
    return;
  }

  if (style === 'broken-triad') {
    if (groupUnits === 24) {
      rawEvents.push(
        { duration: 'q', pitches: [low] },
        { duration: 'q', pitches: [groupIndex % 2 === 0 ? mid : high] }
      );
    } else if (groupUnits === 18) {
      rawEvents.push(
        { duration: '8', pitches: [low] },
        { duration: '8', pitches: [mid] },
        { duration: '8', pitches: [high] }
      );
    } else {
      rawEvents.push(
        { duration: '8', pitches: [low] },
        { duration: '8', pitches: [high] }
      );
    }
    return;
  }

  if (style === 'virtuoso-accompaniment') {
    if (groupUnits === 24) {
      rawEvents.push(
        { duration: '8', pitches: [low] },
        { duration: '8', pitches: [mid] },
        { duration: '8', pitches: [high] },
        { duration: '8', pitches: upperPair }
      );
    } else if (groupUnits === 18) {
      rawEvents.push(
        { duration: '8', pitches: [low] },
        { duration: '8', pitches: [mid] },
        { duration: '8', pitches: upperPair }
      );
    } else {
      rawEvents.push(
        { duration: '8', pitches: [low] },
        { duration: '8', pitches: triad }
      );
    }
    return;
  }

  // alberti-arpeggio / mixed-accompaniment
  if (groupUnits === 24) {
    rawEvents.push(
      { duration: '8', pitches: [low] },
      { duration: '8', pitches: [high] },
      { duration: '8', pitches: [mid] },
      { duration: '8', pitches: [high] }
    );
  } else if (groupUnits === 18) {
    rawEvents.push(
      { duration: '8', pitches: [low] },
      { duration: '8', pitches: [mid] },
      { duration: '8', pitches: [high] }
    );
  } else {
    rawEvents.push(
      { duration: '8', pitches: [low] },
      { duration: '8', pitches: [high] }
    );
  }
}

/**
 * 產生鋼琴左手單一小節伴奏事件序列（依 Level 1 ～ Level 8 織體演進）
 */
function generatePianoLeftHandMeasure(params: {
  measureIndex: number;
  harmony: HarmonyDegree;
  isFinalMeasure: boolean;
  timeSignature: TimeSignatureId;
  beatGrouping?: readonly number[];
  level: DifficultyLevel;
  bassScale: readonly Pitch[];
  anchorMidi: number;
  measureStartGlobalUnit: number;
  prng: Prng;
}): ScoreEvent[] {
  const {
    measureIndex,
    harmony,
    isFinalMeasure,
    timeSignature,
    beatGrouping,
    level,
    bassScale,
    anchorMidi,
    measureStartGlobalUnit,
    prng,
  } = params;

  const spec = DIFFICULTY_SPECS[level];
  const fullDurs = getFullMeasureDurations(timeSignature, beatGrouping);
  const { root, fifth, triad } = buildBassChordVoicing(bassScale, harmony, anchorMidi);
  const openFifthPitches =
    fifth.midi !== root.midi ? [root, fifth].sort((a, b) => a.midi - b.midi) : [root];

  const rawEvents: Array<{ duration: DurationCode; pitches: Pitch[] }> = [];

  if (isFinalMeasure) {
    const finalPitches =
      level <= 2 ? [root] : level === 3 ? openFifthPitches : triad;
    for (const dur of fullDurs) {
      rawEvents.push({ duration: dur, pitches: finalPitches });
    }
  } else {
    const style = spec.pianoLeftHandStyle;
    const isCoreFour =
      timeSignature === '4/4' ||
      timeSignature === '3/4' ||
      timeSignature === '2/4' ||
      timeSignature === '6/8';

    if (style === 'whole-root') {
      for (const dur of fullDurs) {
        rawEvents.push({ duration: dur, pitches: [root] });
      }
    } else if (!isCoreFour) {
      const groups = getExtendedLeftHandBeatGroups(timeSignature, beatGrouping);
      groups.forEach((groupUnits, idx) => {
        pushExtendedLeftHandGroupEvents(rawEvents, groupUnits, idx, style, {
          root,
          fifth,
          openFifthPitches,
          triad,
        });
      });
    } else if (style === 'half-root-fifth') {
      if (timeSignature === '4/4') {
        if (prng.chance(0.7)) {
          rawEvents.push(
            { duration: 'h', pitches: [root] },
            { duration: 'h', pitches: [fifth] }
          );
        } else {
          rawEvents.push({ duration: 'w', pitches: [root] });
        }
      } else if (timeSignature === '3/4') {
        if (prng.chance(0.65)) {
          rawEvents.push(
            { duration: 'h', pitches: [root] },
            { duration: 'q', pitches: [fifth] }
          );
        } else {
          rawEvents.push({ duration: 'hd', pitches: [root] });
        }
      } else if (timeSignature === '2/4') {
        if (prng.chance(0.65)) {
          rawEvents.push(
            { duration: 'q', pitches: [root] },
            { duration: 'q', pitches: [fifth] }
          );
        } else {
          rawEvents.push({ duration: 'h', pitches: [root] });
        }
      } else {
        if (prng.chance(0.7)) {
          rawEvents.push(
            { duration: 'qd', pitches: [root] },
            { duration: 'qd', pitches: [fifth] }
          );
        } else {
          rawEvents.push({ duration: 'hd', pitches: [root] });
        }
      }
    } else if (style === 'open-fifth') {
      if (timeSignature === '4/4') {
        if (prng.chance(0.55)) {
          rawEvents.push(
            { duration: 'h', pitches: openFifthPitches },
            { duration: 'h', pitches: openFifthPitches }
          );
        } else {
          rawEvents.push({ duration: 'w', pitches: openFifthPitches });
        }
      } else if (timeSignature === '3/4') {
        rawEvents.push(
          { duration: 'q', pitches: [root] },
          { duration: 'h', pitches: openFifthPitches }
        );
      } else if (timeSignature === '2/4') {
        rawEvents.push({ duration: 'h', pitches: openFifthPitches });
      } else {
        rawEvents.push(
          { duration: 'qd', pitches: openFifthPitches },
          { duration: 'qd', pitches: openFifthPitches }
        );
      }
    } else if (style === 'block-chords') {
      if (timeSignature === '4/4') {
        if (prng.chance(0.6)) {
          rawEvents.push(
            { duration: 'h', pitches: triad },
            { duration: 'h', pitches: triad }
          );
        } else {
          rawEvents.push(
            { duration: 'q', pitches: [triad[0]] },
            { duration: 'q', pitches: triad },
            { duration: 'h', pitches: triad }
          );
        }
      } else if (timeSignature === '3/4') {
        const upperPair = triad.length >= 3 ? [triad[1], triad[2]] : triad;
        rawEvents.push(
          { duration: 'q', pitches: [triad[0]] },
          { duration: 'q', pitches: upperPair },
          { duration: 'q', pitches: upperPair }
        );
      } else if (timeSignature === '2/4') {
        rawEvents.push(
          { duration: 'q', pitches: [triad[0]] },
          { duration: 'q', pitches: triad }
        );
      } else {
        rawEvents.push(
          { duration: 'qd', pitches: triad },
          { duration: 'qd', pitches: triad }
        );
      }
    } else if (style === 'broken-triad') {
      const low = triad[0];
      const mid = triad[1] ?? root;
      const high = triad[2] ?? fifth;
      if (timeSignature === '4/4') {
        rawEvents.push(
          { duration: 'q', pitches: [low] },
          { duration: 'q', pitches: [mid] },
          { duration: 'q', pitches: [high] },
          { duration: 'q', pitches: [mid] }
        );
      } else if (timeSignature === '3/4') {
        rawEvents.push(
          { duration: 'q', pitches: [low] },
          { duration: 'q', pitches: [mid] },
          { duration: 'q', pitches: [high] }
        );
      } else if (timeSignature === '2/4') {
        rawEvents.push(
          { duration: '8', pitches: [low] },
          { duration: '8', pitches: [mid] },
          { duration: 'q', pitches: [high] }
        );
      } else {
        rawEvents.push(
          { duration: '8', pitches: [low] },
          { duration: '8', pitches: [mid] },
          { duration: '8', pitches: [high] },
          { duration: 'qd', pitches: [mid] }
        );
      }
    } else if (style === 'virtuoso-accompaniment') {
      const low = triad[0];
      const mid = triad[1] ?? root;
      const high = triad[2] ?? fifth;
      const upperPair = triad.length >= 3 ? [mid, high] : triad;
      const useArpBurst = prng.chance(0.5);

      if (useArpBurst) {
        if (timeSignature === '4/4') {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: [high] },
            { duration: '8', pitches: [mid] },
            { duration: 'q', pitches: triad },
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: upperPair }
          );
        } else if (timeSignature === '3/4') {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: [high] },
            { duration: '8', pitches: upperPair },
            { duration: 'q', pitches: triad }
          );
        } else if (timeSignature === '2/4') {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: [high] },
            { duration: '8', pitches: upperPair }
          );
        } else {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: [high] },
            { duration: '8', pitches: upperPair },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: triad }
          );
        }
      } else {
        if (timeSignature === '4/4') {
          rawEvents.push(
            { duration: 'q', pitches: [low] },
            { duration: '8', pitches: upperPair },
            { duration: '8', pitches: [mid] },
            { duration: 'q', pitches: triad },
            { duration: 'q', pitches: upperPair }
          );
        } else if (timeSignature === '3/4') {
          rawEvents.push(
            { duration: 'qd', pitches: [low] },
            { duration: '8', pitches: upperPair },
            { duration: 'q', pitches: triad }
          );
        } else if (timeSignature === '2/4') {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: triad },
            { duration: '8', pitches: [mid] },
            { duration: '8', pitches: upperPair }
          );
        } else {
          rawEvents.push(
            { duration: 'q', pitches: [low] },
            { duration: '8', pitches: upperPair },
            { duration: 'q', pitches: triad },
            { duration: '8', pitches: [high] }
          );
        }
      }
    } else {
      const useBlockVariant = style === 'mixed-accompaniment' && prng.chance(0.35);
      const low = triad[0];
      const mid = triad[1] ?? root;
      const high = triad[2] ?? fifth;

      if (useBlockVariant) {
        if (timeSignature === '4/4') {
          rawEvents.push(
            { duration: 'qd', pitches: [low] },
            { duration: '8', pitches: [high] },
            { duration: 'q', pitches: triad },
            { duration: 'q', pitches: triad }
          );
        } else if (timeSignature === '3/4') {
          rawEvents.push(
            { duration: 'q', pitches: [low] },
            { duration: 'q', pitches: triad },
            { duration: 'q', pitches: triad }
          );
        } else if (timeSignature === '2/4') {
          rawEvents.push(
            { duration: '8', pitches: [low] },
            { duration: '8', pitches: triad },
            { duration: 'q', pitches: triad }
          );
        } else {
          rawEvents.push(
            { duration: 'q', pitches: [low] },
            { duration: '8', pitches: triad },
            { duration: 'qd', pitches: triad }
          );
        }
      } else {
        const alberti4 = [low, high, mid, high];
        if (timeSignature === '4/4') {
          for (let rep = 0; rep < 2; rep += 1) {
            for (const p of alberti4) {
              rawEvents.push({ duration: '8', pitches: [p] });
            }
          }
        } else if (timeSignature === '3/4') {
          const pattern34 = [low, mid, high, mid, high, mid];
          for (const p of pattern34) {
            rawEvents.push({ duration: '8', pitches: [p] });
          }
        } else if (timeSignature === '2/4') {
          for (const p of alberti4) {
            rawEvents.push({ duration: '8', pitches: [p] });
          }
        } else {
          const pattern68 = [low, mid, high, mid, high, mid];
          for (const p of pattern68) {
            rawEvents.push({ duration: '8', pitches: [p] });
          }
        }
      }
    }
  }

  let cursor = 0;
  const events: ScoreEvent[] = rawEvents.map((item, idx) => {
    const durationUnits = DURATION_UNITS[item.duration];
    const event: ScoreEvent = {
      id: `m${measureIndex}-bass-e${idx}`,
      isRest: false,
      pitches: item.pitches,
      duration: item.duration,
      durationUnits,
      startUnitInMeasure: cursor,
      startUnitGlobal: measureStartGlobalUnit + cursor,
    };
    cursor += durationUnits;
    return event;
  });

  const expectedUnits = TIME_SIGNATURES[timeSignature].unitsPerMeasure;
  if (cursor !== expectedUnits) {
    throw new Error(
      `鋼琴左手拍數異常（小節 ${measureIndex}, ${timeSignature}）：預期 ${expectedUnits}，實際 ${cursor}`
    );
  }

  return events;
}

/**
 * 嚴格校驗生成樂譜的拍數完整性，避免 VexFlow 渲染時拋出 tick 不符錯誤
 */
export function validateScoreDurations(score: GeneratedScore): void {
  for (const measure of score.measures) {
    for (const voice of measure.voices) {
      let sum = 0;
      for (const ev of voice.events) {
        if (ev.startUnitInMeasure !== sum) {
          throw new Error(
            `事件起始時間錯位：小節 ${measure.index} 聲部 ${voice.voiceId} 事件 ${ev.id}`
          );
        }
        sum += ev.durationUnits;
      }
      if (sum !== measure.totalUnits) {
        throw new Error(
          `小節拍數不符：小節 ${measure.index} 聲部 ${voice.voiceId} 預期 ${measure.totalUnits}，實際 ${sum}`
        );
      }
    }
  }
}

/**
 * 主函式：依使用者設定演算法生成完整視奏樂譜
 */
export function generateScore(config: ScoreConfig): GeneratedScore {
  const seed = normalizeSeed(config.seed);
  const prng = createPrng(seed);

  const instrumentSpec = INSTRUMENTS[config.instrument];
  const diffSpec = DIFFICULTY_SPECS[config.level];
  const tsSpec = TIME_SIGNATURES[config.timeSignature];
  const resolvedKey = resolveKeySignature(config.keySignature, prng);
  const resolvedMode = resolveMode(config.mode, prng);
  const vocalPart: VocalPartId = config.vocalPart ?? 'soprano';
  const groupingChoices = IRREGULAR_GROUPING_OPTIONS[config.timeSignature];
  const beatGrouping = groupingChoices ? prng.pick(groupingChoices) : undefined;
  const harmonyProgression = selectHarmonyProgression(
    config.measureCount,
    prng,
    resolvedMode
  );

  // 1. 建立主旋律（鋼琴右手 / 單聲部器樂或人聲 / SATB Soprano）的調內音階並鎖定舒適音窗
  const melodyFullRange = getMelodyMidiRange(
    config.instrument,
    config.level,
    vocalPart
  );
  const melodyFullScale = buildDiatonicScaleInRange(
    resolvedKey,
    melodyFullRange,
    resolvedMode
  );
  const melodyScale = selectFocusedScaleWindow(
    melodyFullScale,
    diffSpec.maxSpanDiatonicSteps,
    prng
  );

  // 2. 生成每個小節的旋律節奏骨架（SATB 合唱最高採用等效 Level 4 節奏上限以保持聖詠可唱性）
  const rhythmLevel: DifficultyLevel =
    instrumentSpec.isSatb && config.level > 4 ? 4 : config.level;

  const rhythmByMeasure: RhythmToken[][] = [];
  const allSlots: MelodySlot[] = [];

  for (let m = 0; m < config.measureCount; m += 1) {
    const isFirstMeasure = m === 0;
    const isFinalMeasure = m === config.measureCount - 1;
    const isCadenceHalfway =
      (config.measureCount === 8 && m === 3) ||
      (config.measureCount === 16 && (m === 3 || m === 7 || m === 11));

    const tokens = generateMeasureRhythm(
      config.timeSignature,
      rhythmLevel,
      { isFirstMeasure, isFinalMeasure, isCadenceHalfway, beatGrouping },
      prng
    );
    rhythmByMeasure.push(tokens);

    let unitCursor = 0;
    const measureStartGlobal = m * tsSpec.unitsPerMeasure;
    tokens.forEach((token, idx) => {
      allSlots.push({
        measureIndex: m,
        eventIndexInMeasure: idx,
        startUnitInMeasure: unitCursor,
        startUnitGlobal: measureStartGlobal + unitCursor,
        token,
        harmony: harmonyProgression[m],
        isStrongBeat: isStrongBeatPosition(
          config.timeSignature,
          unitCursor,
          beatGrouping
        ),
      });
      unitCursor += token.durationUnits;
    });
  }

  // 3. 統計所有發聲音符槽位，計算主旋律音高序列
  const soundingSlotIndices = allSlots
    .map((slot, idx) => (slot.token.isRest ? -1 : idx))
    .filter((idx) => idx !== -1);

  const pitchIndexBySlot = new Map<number, number>();
  let prevIdx = chooseOpeningNoteIndex(melodyScale, prng, config.level <= 4);
  let lastDelta = 0;
  let consecutiveRepeats = 0;

  const targetTonicIdx = findNearestScaleIndexByDegree(melodyScale, 0, prevIdx);

  soundingSlotIndices.forEach((slotIdx, order) => {
    const slot = allSlots[slotIdx];
    const remainingSoundingNotes = soundingSlotIndices.length - 1 - order;

    if (order === 0) {
      pitchIndexBySlot.set(slotIdx, prevIdx);
      return;
    }

    const nextIdx = chooseNextNoteIndex({
      scale: melodyScale,
      prevIdx,
      lastDelta,
      consecutiveRepeats,
      harmony: slot.harmony,
      mode: resolvedMode,
      isStrongBeat: slot.isStrongBeat,
      isVocal: instrumentSpec.isVocal,
      level: config.level,
      remainingSoundingNotes,
      targetTonicIdx,
      prng,
    });

    const delta = nextIdx - prevIdx;
    consecutiveRepeats = delta === 0 ? consecutiveRepeats + 1 : 0;
    lastDelta = delta;
    prevIdx = nextIdx;
    pitchIndexBySlot.set(slotIdx, nextIdx);
  });

  // 4. 準備鋼琴左手音階或 SATB 內低聲部音階
  let pianoBassScale: Pitch[] = [];
  let bassAnchorMidi = 48;
  if (config.instrument === 'piano') {
    const bassRange = getPianoBassMidiRange(config.level);
    pianoBassScale = buildDiatonicScaleInRange(resolvedKey, bassRange, resolvedMode);
    let minMelodyMidi = Infinity;
    pitchIndexBySlot.forEach((scaleIdx) => {
      const midi = melodyScale[scaleIdx].midi;
      if (midi < minMelodyMidi) minMelodyMidi = midi;
    });
    const idealBassHigh = Number.isFinite(minMelodyMidi) ? minMelodyMidi - 7 : 52;
    bassAnchorMidi = Math.max(
      bassRange.min + 3,
      Math.min(bassRange.max - 7, idealBassHigh - 5)
    );
  }

  let altoScale: Pitch[] = [];
  let tenorScale: Pitch[] = [];
  let vocalBassScale: Pitch[] = [];
  if (instrumentSpec.isSatb) {
    altoScale = buildDiatonicScaleInRange(
      resolvedKey,
      getVocalPartMidiRange('alto', config.level),
      resolvedMode
    );
    tenorScale = buildDiatonicScaleInRange(
      resolvedKey,
      getVocalPartMidiRange('tenor', config.level),
      resolvedMode
    );
    vocalBassScale = buildDiatonicScaleInRange(
      resolvedKey,
      getVocalPartMidiRange('bass', config.level),
      resolvedMode
    );
  }

  // 5. 組裝每個小節的標準 ScoreMeasure 物件
  const melodyVoiceId = instrumentSpec.isSatb
    ? 'soprano'
    : config.instrument === 'piano'
      ? 'treble'
      : 'melody';
  const tenorClef = config.tenorClef ?? 'bass';
  const melodyClef = getMelodyClef(config.instrument, vocalPart, tenorClef);

  const measures: ScoreMeasure[] = [];
  let slotPointer = 0;
  let prevSatbVoicing: { soprano: Pitch; alto: Pitch; tenor: Pitch; bass: Pitch } | null =
    null;
  const lastSoundingSlotIdx = soundingSlotIndices[soundingSlotIndices.length - 1] ?? -1;

  for (let m = 0; m < config.measureCount; m += 1) {
    const tokens = rhythmByMeasure[m];
    const harmony = harmonyProgression[m];
    const measureStartGlobal = m * tsSpec.unitsPerMeasure;

    const melodyEvents: ScoreEvent[] = [];
    const altoEvents: ScoreEvent[] = [];
    const tenorEvents: ScoreEvent[] = [];
    const satbBassEvents: ScoreEvent[] = [];

    for (let e = 0; e < tokens.length; e += 1) {
      const currentSlotIdx = slotPointer;
      const slot = allSlots[currentSlotIdx];
      const assignedIdx = pitchIndexBySlot.get(currentSlotIdx);
      slotPointer += 1;

      const isRest = slot.token.isRest || assignedIdx === undefined;
      const sopranoPitch = isRest ? null : melodyScale[assignedIdx];

      melodyEvents.push({
        id: `m${m}-${melodyVoiceId}-e${e}`,
        isRest,
        pitches: sopranoPitch ? [sopranoPitch] : [],
        duration: slot.token.duration,
        durationUnits: slot.token.durationUnits,
        startUnitInMeasure: slot.startUnitInMeasure,
        startUnitGlobal: slot.startUnitGlobal,
      });

      if (instrumentSpec.isSatb) {
        if (isRest || !sopranoPitch) {
          const restBase = {
            isRest: true,
            pitches: [] as Pitch[],
            duration: slot.token.duration,
            durationUnits: slot.token.durationUnits,
            startUnitInMeasure: slot.startUnitInMeasure,
            startUnitGlobal: slot.startUnitGlobal,
          };
          altoEvents.push({ id: `m${m}-alto-e${e}`, ...restBase });
          tenorEvents.push({ id: `m${m}-tenor-e${e}`, ...restBase });
          satbBassEvents.push({ id: `m${m}-bass-e${e}`, ...restBase });
        } else {
          const isOpeningOrFinal =
            currentSlotIdx === soundingSlotIndices[0] ||
            currentSlotIdx === lastSoundingSlotIdx;

          const voicing = solveSatbChordVoicing({
            soprano: sopranoPitch,
            harmony,
            mode: resolvedMode,
            isStrongBeat: slot.isStrongBeat,
            isOpeningOrFinal,
            altoScale,
            tenorScale,
            bassScale: vocalBassScale,
            prevVoicing: prevSatbVoicing,
          });

          prevSatbVoicing = {
            soprano: sopranoPitch,
            alto: voicing.alto,
            tenor: voicing.tenor,
            bass: voicing.bass,
          };

          const timingBase = {
            isRest: false,
            duration: slot.token.duration,
            durationUnits: slot.token.durationUnits,
            startUnitInMeasure: slot.startUnitInMeasure,
            startUnitGlobal: slot.startUnitGlobal,
          };

          altoEvents.push({
            id: `m${m}-alto-e${e}`,
            pitches: [voicing.alto],
            ...timingBase,
          });
          tenorEvents.push({
            id: `m${m}-tenor-e${e}`,
            pitches: [voicing.tenor],
            ...timingBase,
          });
          satbBassEvents.push({
            id: `m${m}-bass-e${e}`,
            pitches: [voicing.bass],
            ...timingBase,
          });
        }
      }
    }

    const voices: MeasureVoice[] = [];
    if (instrumentSpec.isSatb) {
      voices.push(
        { voiceId: 'soprano', clef: 'treble', events: melodyEvents },
        { voiceId: 'alto', clef: 'treble', events: altoEvents },
        { voiceId: 'tenor', clef: 'bass', events: tenorEvents },
        { voiceId: 'bass', clef: 'bass', events: satbBassEvents }
      );
    } else if (config.instrument === 'piano') {
      const bassEvents = generatePianoLeftHandMeasure({
        measureIndex: m,
        harmony,
        isFinalMeasure: m === config.measureCount - 1,
        timeSignature: config.timeSignature,
        beatGrouping,
        level: config.level,
        bassScale: pianoBassScale,
        anchorMidi: bassAnchorMidi,
        measureStartGlobalUnit: measureStartGlobal,
        prng,
      });
      voices.push(
        { voiceId: 'treble', clef: 'treble', events: melodyEvents },
        { voiceId: 'bass', clef: 'bass', events: bassEvents }
      );
    } else {
      voices.push({
        voiceId: 'melody',
        clef: melodyClef,
        events: melodyEvents,
      });
    }

    measures.push({
      index: m,
      harmonyDegree: harmony,
      totalUnits: tsSpec.unitsPerMeasure,
      voices,
    });
  }

  const score: GeneratedScore = {
    seed,
    config: {
      ...config,
      mode: config.mode ?? 'major',
      vocalPart,
      ...(vocalPart === 'tenor' ? { tenorClef } : {}),
      seed,
    },
    resolvedKey,
    resolvedMode,
    displayTonalityLabel: getTonalityLabel(resolvedKey, resolvedMode),
    isGrandStaff: instrumentSpec.isGrandStaff,
    isSatb: instrumentSpec.isSatb,
    beatsPerMeasure: tsSpec.beatsPerMeasure,
    beatValue: tsSpec.beatValue,
    ...(beatGrouping ? { beatGrouping } : {}),
    unitsPerMeasure: tsSpec.unitsPerMeasure,
    totalUnits: config.measureCount * tsSpec.unitsPerMeasure,
    recommendedBpm: diffSpec.recommendedBpm,
    measures,
  };

  validateScoreDurations(score);
  return score;
}
