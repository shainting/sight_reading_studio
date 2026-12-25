import { describe, expect, it } from 'vitest';
import {
  analyzePitchFrames,
  applyMedianPitchFilter,
  hzToMidi,
  midiToNoteName,
  type PitchFrame,
} from '../pitchDetection';

/** 產生指定頻率與振幅的單聲道正弦波（加入輕微淡入淡出避免端點爆音） */
function synthesizeSineWave(
  frequencyHz: number,
  durationSec: number,
  sampleRate: number,
  amplitude = 0.4
): Float32Array {
  const length = Math.round(durationSec * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    out[i] = amplitude * Math.sin(2 * Math.PI * frequencyHz * t);
  }
  return out;
}

describe('pitchDetection 離線音高偵測核心（MPM + 濾波）', () => {
  const sampleRate = 48000;

  it('正確換算頻率與 MIDI 編號及音名', () => {
    expect(hzToMidi(440)).toBeCloseTo(69, 5);
    expect(hzToMidi(261.625565)).toBeCloseTo(60, 4);
    expect(midiToNoteName(60)).toBe('C4');
    expect(midiToNoteName(69)).toBe('A4');
    expect(midiToNoteName(61)).toBe('C♯4');
    expect(midiToNoteName(48)).toBe('C3');
  });

  it('能以約 20ms hop size 精準偵測標準音（A4 440Hz 與低音 C3 130.81Hz）並回報 0%～100% 進度', () => {
    // 前 0.6s 唱 A4 (MIDI 69)，後 0.6s 唱 C3 (MIDI 48)
    const partA4 = synthesizeSineWave(440, 0.6, sampleRate, 0.35);
    const partC3 = synthesizeSineWave(130.8128, 0.6, sampleRate, 0.35);
    const combined = new Float32Array(partA4.length + partC3.length);
    combined.set(partA4, 0);
    combined.set(partC3, partA4.length);

    const progressLog: number[] = [];
    const frames = analyzePitchFrames(
      combined,
      sampleRate,
      { hopSec: 0.02 },
      (p) => progressLog.push(p)
    );

    // 檢查進度單調遞增且起於 0、終於 100
    expect(progressLog[0]).toBe(0);
    expect(progressLog[progressLog.length - 1]).toBe(100);
    for (let i = 1; i < progressLog.length; i += 1) {
      expect(progressLog[i]).toBeGreaterThanOrEqual(progressLog[i - 1]);
    }

    // 1.2s / 0.02s ≈ 60 幀，相鄰幀距應為 20ms
    expect(frames.length).toBeGreaterThanOrEqual(58);
    expect(frames.length).toBeLessThanOrEqual(62);
    expect(frames[1].timeSec - frames[0].timeSec).toBeCloseTo(0.02, 4);

    // 穩定段 A4（0.1s ~ 0.5s）應精準命中 MIDI 69 ± 0.1 半音
    const a4Stable = frames.filter((f) => f.timeSec >= 0.1 && f.timeSec <= 0.5);
    expect(a4Stable.length).toBeGreaterThan(10);
    for (const f of a4Stable) {
      expect(f.midi).not.toBeNull();
      expect(f.midi!).toBeCloseTo(69, 1);
      expect(f.clarity).toBeGreaterThan(0.9);
      expect(f.rms).toBeGreaterThan(0.1);
    }

    // 穩定段 C3（0.7s ~ 1.1s）應精準命中 MIDI 48 ± 0.15 半音
    const c3Stable = frames.filter((f) => f.timeSec >= 0.7 && f.timeSec <= 1.1);
    expect(c3Stable.length).toBeGreaterThan(10);
    for (const f of c3Stable) {
      expect(f.midi).not.toBeNull();
      expect(f.midi!).toBeCloseTo(48, 1);
    }
  });

  it('透過 RMS 與 Clarity 門檻濾除靜音、微弱換氣與白雜訊子音', () => {
    // 1. 極低音量（低於 RMS 門檻 0.015）
    const quiet = synthesizeSineWave(440, 0.3, sampleRate, 0.004);
    const quietFrames = analyzePitchFrames(quiet, sampleRate);
    expect(quietFrames.every((f) => f.midi === null)).toBe(true);

    // 2. 確定性偽隨機白雜訊（大音量但無基頻週期性，模擬氣聲／子音）
    const noise = new Float32Array(Math.round(0.4 * sampleRate));
    let state = 123456789;
    for (let i = 0; i < noise.length; i += 1) {
      state = (1664525 * state + 1013904223) >>> 0;
      noise[i] = ((state / 0xffffffff) * 2 - 1) * 0.3;
    }
    const noiseFrames = analyzePitchFrames(noise, sampleRate);
    const validNoiseRatio =
      noiseFrames.filter((f) => f.midi !== null).length / noiseFrames.length;
    expect(validNoiseRatio).toBeLessThan(0.05);
  });

  it('3～5 幀中位數濾波能有效消除單點八度毛刺與孤立爆音點', () => {
    const raw: PitchFrame[] = [
      { timeSec: 0.0, midi: null, clarity: 0, rms: 0.001 },
      // 孤立單點爆音（前後皆為 null）
      { timeSec: 0.02, midi: 75, clarity: 0.85, rms: 0.05 },
      { timeSec: 0.04, midi: null, clarity: 0, rms: 0.001 },
      // 穩定段 MIDI 60 中夾雜一幀突然跳高八度至 72 的毛刺
      { timeSec: 0.06, midi: 60.0, clarity: 0.96, rms: 0.2 },
      { timeSec: 0.08, midi: 60.1, clarity: 0.96, rms: 0.2 },
      { timeSec: 0.1, midi: 72.0, clarity: 0.86, rms: 0.2 },
      { timeSec: 0.12, midi: 59.9, clarity: 0.96, rms: 0.2 },
      { timeSec: 0.14, midi: 60.0, clarity: 0.96, rms: 0.2 },
    ];

    const filtered = applyMedianPitchFilter(raw, 5);
    // 孤立單點應被移除
    expect(filtered[1].midi).toBeNull();
    // 穩定段中央的 72.0 毛刺應被平滑拉回 ~60.0
    expect(filtered[5].midi).toBeCloseTo(60.0, 2);
  });
});
