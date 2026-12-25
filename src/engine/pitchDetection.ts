/**
 * 離線音高偵測核心引擎（MPM 演算法）
 * 以 pitchy（McLeod Pitch Method）搭配約 20ms hop size 掃描單聲道 Float32 PCM，
 * 結合 RMS 音量門檻、Clarity 門檻、人聲頻率範圍限制與 3～5 幀中位數濾波去除單點毛刺。
 * 本模組為純函式／無 DOM 依賴，可同時在 Web Worker 與 Vitest Node 環境執行。
 */

import { PitchDetector } from 'pitchy';

/** 單一時間幀之音高分析輸出 */
export interface PitchFrame {
  timeSec: number;
  midi: number | null;
  clarity: number;
  rms: number;
}

export interface PitchAnalysisOptions {
  /** 掃描步進（秒），預設 0.02（20ms） */
  hopSec?: number;
  /** 分析窗長（samples），未傳時依取樣率自動選取（44.1/48kHz 使用 2048） */
  windowSize?: number;
  /** RMS 音量門檻（0..1），低於此值視為靜音或微弱換氣，預設 0.015 */
  rmsThreshold?: number;
  /** MPM clarity 門檻（0..1），低於此值視為無音高子音或雜訊，預設 0.82 */
  clarityThreshold?: number;
  /** 最低合理人聲頻率（Hz），預設 65 Hz（約 C2，可涵蓋男低音 Bass） */
  minFrequencyHz?: number;
  /** 最高合理人聲頻率（Hz），預設 1400 Hz（約 F6，涵蓋女高音與常見弦樂） */
  maxFrequencyHz?: number;
  /** 中位數濾波窗長（1 = 關閉，建議 3 或 5），預設 5 */
  medianFilterSize?: 1 | 3 | 5;
}

export const DEFAULT_PITCH_ANALYSIS_OPTIONS: Required<
  Omit<PitchAnalysisOptions, 'windowSize'>
> = {
  hopSec: 0.02,
  rmsThreshold: 0.015,
  clarityThreshold: 0.82,
  minFrequencyHz: 65,
  maxFrequencyHz: 1400,
  medianFilterSize: 5,
};

const CHROMATIC_NOTE_NAMES = [
  'C',
  'C♯',
  'D',
  'D♯',
  'E',
  'F',
  'F♯',
  'G',
  'G♯',
  'A',
  'A♯',
  'B',
] as const;

/** 將頻率（Hz）換算為連續浮點 MIDI 編號（A4 = 440Hz = 69） */
export function hzToMidi(frequencyHz: number): number {
  return 69 + 12 * Math.log2(frequencyHz / 440);
}

/** 將整數 MIDI 編號轉為人類可讀音名（例：60 → 'C4'、61 → 'C♯4'） */
export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${CHROMATIC_NOTE_NAMES[pitchClass]}${octave}`;
}

/** 依取樣率自動挑選適合人聲基頻（最低 ~65Hz 需至少 2～3 個週期）的 2 的次方分析窗長 */
export function selectPitchWindowSize(sampleRate: number): number {
  if (sampleRate >= 88200) return 4096;
  if (sampleRate >= 32000) return 2048;
  return 1024;
}

/**
 * 對原始音高軌跡執行 3～5 幀中位數濾波以去除單點毛刺與八度誤跳：
 * - 若該幀本身為 null，維持 null（不把無聲區膨脹）
 * - 若該幀為孤立單點（左右緊鄰皆為 null），視為子音爆音毛刺直接濾除為 null
 * - 否則取滑動窗內所有有效 MIDI 值的中位數，平滑去除單點離群值
 */
export function applyMedianPitchFilter(
  frames: readonly PitchFrame[],
  windowSize: 1 | 3 | 5 = 5
): PitchFrame[] {
  if (windowSize <= 1 || frames.length === 0) {
    return frames.map((f) => ({ ...f }));
  }

  const half = Math.floor(windowSize / 2);
  const result: PitchFrame[] = new Array(frames.length);

  for (let i = 0; i < frames.length; i += 1) {
    const current = frames[i];
    if (current.midi === null) {
      result[i] = { ...current };
      continue;
    }

    // 孤立單幀毛刺檢測（前後緊鄰兩幀皆無有效音高時視為短暫爆音／子音）
    const prevMidi = i > 0 ? frames[i - 1].midi : null;
    const nextMidi = i < frames.length - 1 ? frames[i + 1].midi : null;
    if (frames.length >= 3 && prevMidi === null && nextMidi === null) {
      result[i] = {
        ...current,
        midi: null,
      };
      continue;
    }

    const validMidis: number[] = [];
    const start = Math.max(0, i - half);
    const end = Math.min(frames.length - 1, i + half);
    for (let j = start; j <= end; j += 1) {
      const m = frames[j].midi;
      if (m !== null) {
        validMidis.push(m);
      }
    }

    validMidis.sort((a, b) => a - b);
    const midIdx = Math.floor(validMidis.length / 2);
    const filteredMidi =
      validMidis.length % 2 === 1
        ? validMidis[midIdx]
        : (validMidis[midIdx - 1] + validMidis[midIdx]) / 2;

    result[i] = {
      ...current,
      midi: filteredMidi,
    };
  }

  return result;
}

/**
 * 離線掃描單聲道 Float32Array PCM 並萃取音高軌跡
 * @param pcm 單聲道音訊資料（已對齊第 1 小節第 1 拍為索引 0）
 * @param sampleRate 音訊取樣率（Hz）
 * @param options 分析門檻與濾波設定
 * @param onProgress 進度回呼（0 ~ 100 整數百分比）
 */
export function analyzePitchFrames(
  pcm: Float32Array,
  sampleRate: number,
  options?: PitchAnalysisOptions,
  onProgress?: (percent: number) => void
): PitchFrame[] {
  if (pcm.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    onProgress?.(100);
    return [];
  }

  const hopSec = options?.hopSec ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.hopSec;
  const windowSize = options?.windowSize ?? selectPitchWindowSize(sampleRate);
  const rmsThreshold =
    options?.rmsThreshold ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.rmsThreshold;
  const clarityThreshold =
    options?.clarityThreshold ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.clarityThreshold;
  const minFrequencyHz =
    options?.minFrequencyHz ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.minFrequencyHz;
  const maxFrequencyHz =
    options?.maxFrequencyHz ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.maxFrequencyHz;
  const medianFilterSize =
    options?.medianFilterSize ?? DEFAULT_PITCH_ANALYSIS_OPTIONS.medianFilterSize;

  const hopSamples = Math.max(1, Math.round(sampleRate * hopSec));
  const halfWindow = Math.floor(windowSize / 2);
  const totalFrames = Math.max(1, Math.floor((pcm.length - 1) / hopSamples) + 1);

  const detector = PitchDetector.forFloat32Array(windowSize);
  // 關閉 pitchy 內部靜音門檻，由我們明確計算真實 RMS 並回傳於每幀資料中
  detector.minVolumeAbsolute = 0;

  const windowBuffer = new Float32Array(windowSize);
  const rawFrames: PitchFrame[] = new Array(totalFrames);

  let lastReportedPercent = -1;
  const reportProgress = (percent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (clamped !== lastReportedPercent) {
      lastReportedPercent = clamped;
      onProgress?.(clamped);
    }
  };

  reportProgress(0);

  // 每處理至少 ~2% 或 20 幀才通知一次進度，避免高頻回呼造成 Worker 通訊瓶頸
  const progressInterval = Math.max(1, Math.min(20, Math.floor(totalFrames / 50)));

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx += 1) {
    const centerSample = frameIdx * hopSamples;
    const startSample = centerSample - halfWindow;
    const endSample = startSample + windowSize;

    // 將分析窗對應的 PCM 區間複製至固定大小 windowBuffer（頭尾越界處補 0，避免遺失第 1 拍開頭）
    const copyStart = Math.max(0, startSample);
    const copyEnd = Math.min(pcm.length, endSample);
    const dstOffset = copyStart - startSample;
    const copyLen = Math.max(0, copyEnd - copyStart);

    if (dstOffset > 0) {
      windowBuffer.fill(0, 0, dstOffset);
    }
    if (copyLen > 0) {
      windowBuffer.set(pcm.subarray(copyStart, copyEnd), dstOffset);
    }
    if (dstOffset + copyLen < windowSize) {
      windowBuffer.fill(0, dstOffset + copyLen, windowSize);
    }

    // 僅針對有效非補零樣本計算 RMS，避免頭尾零補齊低估真實音量
    let sumSq = 0;
    for (let i = copyStart; i < copyEnd; i += 1) {
      const s = pcm[i];
      sumSq += s * s;
    }
    const rms = copyLen > 0 ? Math.sqrt(sumSq / copyLen) : 0;

    let midi: number | null = null;
    let clarity = 0;

    if (rms >= rmsThreshold && copyLen >= Math.min(256, windowSize)) {
      const [detectedHz, detectedClarity] = detector.findPitch(
        windowBuffer,
        sampleRate
      );
      clarity = Number.isFinite(detectedClarity) ? detectedClarity : 0;

      if (
        Number.isFinite(detectedHz) &&
        detectedHz >= minFrequencyHz &&
        detectedHz <= maxFrequencyHz &&
        clarity >= clarityThreshold
      ) {
        midi = hzToMidi(detectedHz);
      }
    }

    rawFrames[frameIdx] = {
      timeSec: centerSample / sampleRate,
      midi,
      clarity,
      rms,
    };

    if ((frameIdx + 1) % progressInterval === 0 || frameIdx === totalFrames - 1) {
      // 掃描階段佔 0% ~ 95%，中位數濾波完成後回報 100%
      reportProgress(((frameIdx + 1) / totalFrames) * 95);
    }
  }

  const filteredFrames = applyMedianPitchFilter(rawFrames, medianFilterSize);
  reportProgress(100);
  return filteredFrames;
}
