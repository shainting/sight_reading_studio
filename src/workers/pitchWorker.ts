/**
 * 離線音高偵測 Web Worker
 * 獨立運行於背景執行緒，接收單聲道 Float32Array PCM 資料、即時回報 0% ~ 100% 分析進度，
 * 並輸出經 RMS／Clarity 門檻與中位數濾波處理之 PitchFrame[]。
 */

import {
  analyzePitchFrames,
  type PitchAnalysisOptions,
  type PitchFrame,
} from '../engine/pitchDetection';

export interface PitchWorkerRequest {
  type: 'analyze';
  jobId: number;
  pcm: Float32Array;
  sampleRate: number;
  options?: PitchAnalysisOptions;
}

export type PitchWorkerResponse =
  | {
      type: 'progress';
      jobId: number;
      percent: number;
    }
  | {
      type: 'result';
      jobId: number;
      frames: PitchFrame[];
      durationSec: number;
      sampleRate: number;
    }
  | {
      type: 'error';
      jobId: number;
      message: string;
    };

const workerScope = self as unknown as {
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<PitchWorkerRequest>) => void
  ) => void;
  postMessage: (message: PitchWorkerResponse) => void;
};

workerScope.addEventListener('message', (event) => {
  const payload = event.data;
  if (!payload || payload.type !== 'analyze') return;

  const { jobId, pcm, sampleRate, options } = payload;

  try {
    const frames = analyzePitchFrames(pcm, sampleRate, options, (percent) => {
      workerScope.postMessage({
        type: 'progress',
        jobId,
        percent,
      });
    });

    workerScope.postMessage({
      type: 'result',
      jobId,
      frames,
      durationSec: sampleRate > 0 ? pcm.length / sampleRate : 0,
      sampleRate,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : '音高分析 Worker 發生未知錯誤';
    workerScope.postMessage({
      type: 'error',
      jobId,
      message,
    });
  }
});
