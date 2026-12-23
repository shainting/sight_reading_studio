/**
 * 單行平順游標軌跡演算法（Fritsch-Carlson / PCHIP 單調三次 Hermite 樣條）
 * 將同一行所有小節的真實音符座標串聯為一條 C¹ 連續、嚴格單調遞增的光滑曲線，
 * 徹底消除跨小節線時的瞬移跳躍與折線尖角加速推進感。
 */

export interface RowSmoothTrack {
  rowIndex: number;
  startUnit: number;
  endUnit: number;
  topY: number;
  bottomY: number;
  units: number[];
  xs: number[];
  tangents: number[];
}

/**
 * 依據單行內遞增的 (globalUnit, x) 節點建置單調三次 Hermite 樣條
 */
export function buildRowSmoothTrack(
  rowIndex: number,
  topY: number,
  bottomY: number,
  rawPoints: Array<{ unit: number; x: number }>
): RowSmoothTrack | null {
  if (rawPoints.length === 0) return null;

  const sorted = [...rawPoints].sort((a, b) => a.unit - b.unit);
  const units: number[] = [];
  const xs: number[] = [];

  for (const pt of sorted) {
    if (units.length === 0) {
      units.push(pt.unit);
      xs.push(pt.x);
    } else {
      const lastIdx = units.length - 1;
      if (pt.unit - units[lastIdx] < 0.001) {
        xs[lastIdx] = Math.max(xs[lastIdx], pt.x);
      } else {
        units.push(pt.unit);
        xs.push(Math.max(xs[lastIdx], pt.x));
      }
    }
  }

  const n = units.length;
  const tangents = new Array<number>(n).fill(0);

  if (n >= 2) {
    const secants = new Array<number>(n - 1);
    for (let i = 0; i < n - 1; i += 1) {
      const du = Math.max(0.0001, units[i + 1] - units[i]);
      secants[i] = Math.max(0, (xs[i + 1] - xs[i]) / du);
    }

    tangents[0] = secants[0];
    tangents[n - 1] = secants[n - 2];

    for (let i = 1; i < n - 1; i += 1) {
      const dPrev = secants[i - 1];
      const dNext = secants[i];
      if (dPrev <= 0 || dNext <= 0) {
        tangents[i] = 0;
      } else {
        // 調和平均切線：在密集音符、長音與跨小節交界處皆維持流暢的速度過渡
        tangents[i] = (2 * dPrev * dNext) / (dPrev + dNext);
      }
    }

    // Fritsch-Carlson 單調性約束，確保區間內絕無震盪超衝或倒退
    for (let i = 0; i < n - 1; i += 1) {
      const d = secants[i];
      if (d <= 0) {
        tangents[i] = 0;
        tangents[i + 1] = 0;
      } else {
        const alpha = tangents[i] / d;
        const beta = tangents[i + 1] / d;
        const magSq = alpha * alpha + beta * beta;
        if (magSq > 9) {
          const tau = 3 / Math.sqrt(magSq);
          tangents[i] = tau * alpha * d;
          tangents[i + 1] = tau * beta * d;
        }
      }
    }
  }

  return {
    rowIndex,
    startUnit: units[0],
    endUnit: units[n - 1],
    topY,
    bottomY,
    units,
    xs,
    tangents,
  };
}

/**
 * 於單行單調三次樣條上查詢任意連續 globalUnit 的精準平滑 X 座標
 */
export function evaluateRowSmoothX(track: RowSmoothTrack, globalUnit: number): number {
  const { units, xs, tangents } = track;
  const n = units.length;
  if (n === 0) return 0;
  if (n === 1 || globalUnit <= units[0]) return xs[0];
  if (globalUnit >= units[n - 1]) return xs[n - 1];

  let lo = 0;
  let hi = n - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (units[mid] <= globalUnit && globalUnit <= units[mid + 1]) {
      lo = mid;
      break;
    }
    if (globalUnit < units[mid]) {
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  const i = Math.max(0, Math.min(n - 2, lo));
  const h = Math.max(0.0001, units[i + 1] - units[i]);
  const t = Math.max(0, Math.min(1, (globalUnit - units[i]) / h));
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return (
    h00 * xs[i] +
    h10 * h * tangents[i] +
    h01 * xs[i + 1] +
    h11 * h * tangents[i + 1]
  );
}
