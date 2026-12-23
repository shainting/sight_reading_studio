import { describe, expect, it } from 'vitest';
import { buildRowSmoothTrack, evaluateRowSmoothX } from '../smoothTrack';

describe('smoothTrack 跨小節單調三次樣條游標軌跡', () => {
  it('能精準通過每個音符與小節起點，且跨小節線全程嚴格單調遞增、零瞬移跳躍', () => {
    // 模擬同一行 2 小節（4/4，unitsPerMeasure = 48）：
    // 第 1 小節含密集八分與四分，第 2 小節為二分長音
    const points = [
      { unit: 0, x: 120 },
      { unit: 6, x: 150 },
      { unit: 12, x: 180 },
      { unit: 24, x: 235 },
      { unit: 36, x: 290 },
      // 跨過小節線（unit = 48 為第 2 小節第 1 音，直接銜接無斷層）
      { unit: 48, x: 355 },
      { unit: 72, x: 460 },
      { unit: 96, x: 560 },
    ];

    const track = buildRowSmoothTrack(0, 20, 120, points);
    expect(track).not.toBeNull();
    if (!track) return;

    // 1. 每個錨點必須 100% 精準命中
    for (const pt of points) {
      expect(evaluateRowSmoothX(track, pt.unit)).toBeCloseTo(pt.x, 5);
    }

    // 2. 高密度取樣驗證嚴格單調不倒退，且跨小節線（unit 47.75 -> 48.0 -> 48.25）速度平滑無突刺
    const step = 0.25;
    let prevX = evaluateRowSmoothX(track, 0);
    let maxStepJump = 0;

    for (let u = step; u <= 96; u += step) {
      const currX = evaluateRowSmoothX(track, u);
      expect(currX).toBeGreaterThanOrEqual(prevX - 1e-9);
      maxStepJump = Math.max(maxStepJump, currX - prevX);
      prevX = currX;
    }

    // 每 0.25 unit 最大步進應平滑受控（不會出現過去 25px+ 的小節線瞬移）
    expect(maxStepJump).toBeLessThan(3.5);

    // 跨小節點左右微步斜率連續（C¹ 平滑）
    const beforeBar =
      evaluateRowSmoothX(track, 48) - evaluateRowSmoothX(track, 47.5);
    const afterBar =
      evaluateRowSmoothX(track, 48.5) - evaluateRowSmoothX(track, 48);
    expect(Math.abs(afterBar - beforeBar)).toBeLessThan(0.5);
  });
});
