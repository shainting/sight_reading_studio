/**
 * 可重現偽隨機數產生器（Mulberry32 PRNG）
 * 確保在相同 ScoreConfig 與 seed 條件下，跨瀏覽器與 Node 皆產出 100% 一致的樂譜。
 */

export interface WeightedChoice<T> {
  value: T;
  weight: number;
}

export interface Prng {
  /** 回傳 [0, 1) 區間的均勻浮點數 */
  next: () => number;
  /** 回傳 [min, max] 閉區間的整數 */
  int: (min: number, max: number) => number;
  /** 依指定機率回傳 true / false */
  chance: (probability: number) => boolean;
  /** 從非空陣列等機率抽選一個元素 */
  pick: <T>(items: readonly T[]) => T;
  /** 依權重從非空陣列抽選一個元素 */
  weightedPick: <T>(items: readonly WeightedChoice<T>[]) => T;
}

/**
 * 將任意字串透過 FNV-1a 32-bit 雜湊轉為無號整數 seed
 */
export function hashStringToSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * 將使用者輸入的 seed（數字、純數字字串、任意文字或未定義）正規化為 32-bit 無號整數
 * 注意：純非負整數字串（如網址分享參數或複製貼上的數字 Seed）直接解析為對應整數，
 * 確保 normalizeSeed(123456789) === normalizeSeed('123456789')，跨分頁與分享連結 100% 重現相同樂譜。
 */
export function normalizeSeed(seed?: number | string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 1;
  }
  if (typeof seed === 'string') {
    const trimmed = seed.trim();
    if (trimmed.length > 0) {
      if (/^\d+$/.test(trimmed)) {
        const parsed = Number(trimmed);
        if (Number.isSafeInteger(parsed) && parsed <= 0xffffffff) {
          return (parsed >>> 0) || 1;
        }
      }
      return hashStringToSeed(trimmed) || 1;
    }
  }
  // 若未提供 seed，使用系統時間與隨機數組合成無號 32-bit 整數
  const randomPart = Math.floor(Math.random() * 0xffffffff);
  const timePart = Date.now() & 0xffffffff;
  return ((randomPart ^ timePart) >>> 0) || 1;
}

/**
 * 建立 Mulberry32 PRNG 實例
 */
export function createPrng(seed: number): Prng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (max <= min) return min;
    return Math.floor(next() * (max - min + 1)) + min;
  };

  const chance = (probability: number): boolean => {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return next() < probability;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('PRNG pick() 不可傳入空陣列');
    }
    return items[Math.floor(next() * items.length)];
  };

  const weightedPick = <T>(items: readonly WeightedChoice<T>[]): T => {
    if (items.length === 0) {
      throw new Error('PRNG weightedPick() 不可傳入空陣列');
    }
    let totalWeight = 0;
    for (const item of items) {
      if (item.weight > 0) {
        totalWeight += item.weight;
      }
    }
    if (totalWeight <= 0) {
      return items[0].value;
    }
    let threshold = next() * totalWeight;
    for (const item of items) {
      if (item.weight <= 0) continue;
      threshold -= item.weight;
      if (threshold <= 0) {
        return item.value;
      }
    }
    return items[items.length - 1].value;
  };

  return { next, int, chance, pick, weightedPick };
}
