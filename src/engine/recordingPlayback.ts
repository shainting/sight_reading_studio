/**
 * 視唱結果頁錄音回放控制器（獨立 Web Audio 管線）
 * 職責：
 * 1. 將錄音所得單聲道 Float32Array PCM 轉換為 AudioBuffer 並以 AudioBufferSourceNode 精準播放
 * 2. 自動套用 -estimatedLatencySec 時間校正，確保人聲回放與樂譜游標、標準參考音完全對齊：
 *    - estimatedLatencySec >= 0（錄音晚於樂譜）：從錄音檔 offset = estimatedLatencySec 起播，對齊樂譜 t = 0
 *    - estimatedLatencySec < 0（錄音早於樂譜）：人聲延後 |estimatedLatencySec| 起播，對齊樂譜 t = 0
 * 3. 支援「僅人聲（vocal）」與「人聲＋標準音高對照（vocal_and_reference）」兩種播放模式
 * 4. 不干擾 ScoreAudioPlayer 受保護的 Tone.Transport 排程，並提供 60fps 精確游標時間與完整資源釋放
 */

import type { ExpectedNote } from './scoreTimeline';

export type RecordingPlaybackMode = 'vocal' | 'vocal_and_reference';

export interface StartRecordingPlaybackParams {
  pcm: Float32Array;
  sampleRate: number;
  /** 估計或手動調整之全域延遲（秒；正值代表錄音晚於樂譜） */
  estimatedLatencySec: number;
  expectedNotes: readonly ExpectedNote[];
  totalDurationSec: number;
  mode: RecordingPlaybackMode;
  onEnded?: () => void;
}

function midiToFrequencyHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class RecordingPlaybackController {
  private audioCtx: AudioContext | null = null;
  private cachedPcmRef: Float32Array | null = null;
  private cachedSampleRate = 0;
  private cachedAudioBuffer: AudioBuffer | null = null;

  private vocalSource: AudioBufferSourceNode | null = null;
  private vocalGain: GainNode | null = null;
  private refMasterGain: GainNode | null = null;
  private refOscillators: OscillatorNode[] = [];
  private refGains: GainNode[] = [];

  private isPlayingState = false;
  private playbackStartCtxTime = 0;
  private playbackTotalDurationSec = 0;
  private endTimerId: number | null = null;
  private onEndedCallback: (() => void) | null = null;

  private ensureAudioContext(): AudioContext {
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      return this.audioCtx;
    }
    const Ctor =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        : globalThis.AudioContext;
    if (!Ctor) {
      throw new Error('目前瀏覽器不支援 Web Audio API，無法重播錄音。');
    }
    this.audioCtx = new Ctor();
    return this.audioCtx;
  }

  private getOrCreateAudioBuffer(
    ctx: AudioContext,
    pcm: Float32Array,
    sampleRate: number
  ): AudioBuffer {
    if (
      this.cachedAudioBuffer &&
      this.cachedPcmRef === pcm &&
      this.cachedSampleRate === sampleRate
    ) {
      return this.cachedAudioBuffer;
    }

    const safeRate =
      Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : ctx.sampleRate;
    const buffer = ctx.createBuffer(1, Math.max(1, pcm.length), safeRate);
    if (pcm.length > 0) {
      buffer.getChannelData(0).set(pcm);
    }

    this.cachedPcmRef = pcm;
    this.cachedSampleRate = sampleRate;
    this.cachedAudioBuffer = buffer;
    return buffer;
  }

  /**
   * 於使用者點擊事件同步堆疊內預先建立並喚醒獨立 AudioContext（相容 iOS Safari / Android Chrome Autoplay 限制）
   */
  public unlockSync(): void {
    try {
      const ctx = this.ensureAudioContext();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
    } catch {
      // 靜默忽略不支援 Web Audio 的環境，交由 play() 回報友善錯誤
    }
  }

  public isPlaying(): boolean {
    return this.isPlayingState;
  }

  /**
   * 取得目前相對於樂譜 t = 0 的精確播放時間（秒），供 60fps 游標同步使用
   */
  public getCurrentPlayheadSec(): number | null {
    if (!this.isPlayingState || !this.audioCtx) return null;
    const elapsed = this.audioCtx.currentTime - this.playbackStartCtxTime;
    if (elapsed < 0) return 0;
    return Math.min(this.playbackTotalDurationSec, elapsed);
  }

  public async play(params: StartRecordingPlaybackParams): Promise<void> {
    this.stop();

    const {
      pcm,
      sampleRate,
      estimatedLatencySec,
      expectedNotes,
      totalDurationSec,
      mode,
      onEnded,
    } = params;

    if (pcm.length === 0 || totalDurationSec <= 0) {
      onEnded?.();
      return;
    }

    const ctx = this.ensureAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const audioBuffer = this.getOrCreateAudioBuffer(ctx, pcm, sampleRate);
    const startAt = ctx.currentTime + 0.04;

    this.playbackStartCtxTime = startAt;
    this.playbackTotalDurationSec = totalDurationSec;
    this.isPlayingState = true;
    this.onEndedCallback = onEnded ?? null;

    // 1. 排程人聲錄音（套用 -estimatedLatencySec 時間校正）
    const vocalGain = ctx.createGain();
    vocalGain.gain.value = 1.0;
    vocalGain.connect(ctx.destination);
    this.vocalGain = vocalGain;

    const latency = Number.isFinite(estimatedLatencySec) ? estimatedLatencySec : 0;
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(vocalGain);
    this.vocalSource = source;

    if (latency >= 0) {
      // 錄音時間戳晚於樂譜 → 跳過開頭 latency 秒使樂譜 t = 0 對齊人聲真實第 1 拍
      const offset = Math.min(latency, Math.max(0, audioBuffer.duration - 0.01));
      const remainingBufferDur = Math.max(0, audioBuffer.duration - offset);
      const playDur = Math.min(remainingBufferDur, totalDurationSec + 0.15);
      if (playDur > 0.01) {
        source.start(startAt, offset, playDur);
      }
    } else {
      // 錄音早於樂譜 → 人聲延後 |latency| 秒起播
      const delay = Math.abs(latency);
      const playDur = Math.min(audioBuffer.duration, Math.max(0.01, totalDurationSec - delay + 0.15));
      if (playDur > 0.01) {
        source.start(startAt + delay, 0, playDur);
      }
    }

    // 2. 若開啟「人聲＋標準音高對照」，於同一 AudioContext 時鐘排程柔和參考音
    if (mode === 'vocal_and_reference' && expectedNotes.length > 0) {
      const refFilter = ctx.createBiquadFilter();
      refFilter.type = 'lowpass';
      refFilter.frequency.value = 1800;

      const refMaster = ctx.createGain();
      refMaster.gain.value = 0.16;
      refFilter.connect(refMaster);
      refMaster.connect(ctx.destination);
      this.refMasterGain = refMaster;

      for (const note of expectedNotes) {
        const noteStart = startAt + Math.max(0, note.startSec);
        const rawDur = Math.max(0.05, (note.endSec - note.startSec) * 0.9);
        const noteEnd = noteStart + rawDur;

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(midiToFrequencyHz(note.midi), noteStart);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, noteStart);
        env.gain.linearRampToValueAtTime(1.0, noteStart + Math.min(0.025, rawDur * 0.2));
        env.gain.setValueAtTime(0.85, Math.max(noteStart + 0.03, noteEnd - 0.035));
        env.gain.exponentialRampToValueAtTime(0.0001, noteEnd);

        osc.connect(env);
        env.connect(refFilter);

        osc.start(noteStart);
        osc.stop(noteEnd + 0.015);

        this.refOscillators.push(osc);
        this.refGains.push(env);
      }
    }

    // 3. 抵達樂譜總長度後自動停止並通知 UI
    const totalMs = Math.ceil((totalDurationSec + 0.08) * 1000);
    this.endTimerId = window.setTimeout(() => {
      const cb = this.onEndedCallback;
      this.stop();
      cb?.();
    }, totalMs);
  }

  public stop(): void {
    this.isPlayingState = false;
    this.onEndedCallback = null;

    if (this.endTimerId !== null) {
      window.clearTimeout(this.endTimerId);
      this.endTimerId = null;
    }

    if (this.vocalSource) {
      try {
        this.vocalSource.stop();
      } catch {
        // 忽略已停止的 source
      }
      try {
        this.vocalSource.disconnect();
      } catch {
        // ignore
      }
      this.vocalSource = null;
    }

    if (this.vocalGain) {
      try {
        this.vocalGain.disconnect();
      } catch {
        // ignore
      }
      this.vocalGain = null;
    }

    for (const osc of this.refOscillators) {
      try {
        osc.stop();
      } catch {
        // ignore
      }
      try {
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    this.refOscillators = [];

    for (const g of this.refGains) {
      try {
        g.disconnect();
      } catch {
        // ignore
      }
    }
    this.refGains = [];

    if (this.refMasterGain) {
      try {
        this.refMasterGain.disconnect();
      } catch {
        // ignore
      }
      this.refMasterGain = null;
    }
  }

  /** 釋放快取的 AudioBuffer 與 PCM 參考，避免切題或退出評分模式時殘留記憶體 */
  public clearBuffer(): void {
    this.stop();
    this.cachedPcmRef = null;
    this.cachedSampleRate = 0;
    this.cachedAudioBuffer = null;
  }

  /** 元件卸載時徹底關閉獨立 AudioContext 並釋放所有緩衝 */
  public dispose(): void {
    this.clearBuffer();
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
    }
    this.audioCtx = null;
  }
}
