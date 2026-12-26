import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyMicrophoneError,
  detectInAppBrowser,
  isSecureMicrophoneContext,
  RAW_VOCAL_AUDIO_CONSTRAINTS,
  RecorderError,
  SightSingingRecorder,
  sliceCapturedPcmChunks,
  type CapturedPcmChunk,
} from '../recorder';

describe('recorder 同步錄音模組', () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
  });

  it('sliceCapturedPcmChunks 能精準切除預備拍緩衝並對齊第 1 小節第 1 拍與結束時間戳', () => {
    const sampleRate = 1000; // 簡化為 1000Hz 方便驗證精確樣本點
    // 模擬 3 秒連續錄音（audioTime 10.0s ~ 13.0s），每秒 1000 samples，每個 sample 填入其絕對索引值
    const chunks: CapturedPcmChunk[] = [];
    for (let sec = 0; sec < 3; sec += 1) {
      const data = new Float32Array(sampleRate);
      for (let i = 0; i < sampleRate; i += 1) {
        data[i] = sec * sampleRate + i;
      }
      chunks.push({ data, audioTimeSec: 10.0 + sec });
    }

    // 預備拍於 11.25s 結束進入第 1 拍，樂譜於 12.75s 自然結束（有效長度 1.5s = 1500 samples）
    const { pcm, durationSec } = sliceCapturedPcmChunks(
      chunks,
      sampleRate,
      11.25,
      12.75
    );

    expect(pcm.length).toBe(1500);
    expect(durationSec).toBeCloseTo(1.5, 5);
    expect(pcm[0]).toBe(1250);
    expect(pcm[pcm.length - 1]).toBe(2749);
  });

  it('sliceCapturedPcmChunks 於無預備拍且首塊略晚到達時會在開頭補零維持 t=0 對齊', () => {
    const sampleRate = 1000;
    const data = new Float32Array(500).fill(0.5);
    // 基準時間為 5.0s，首塊音訊於 5.05s 才抵達（晚 50 samples）
    const { pcm, durationSec } = sliceCapturedPcmChunks(
      [{ data, audioTimeSec: 5.05 }],
      sampleRate,
      5.0,
      null
    );

    expect(pcm.length).toBe(550);
    expect(durationSec).toBeCloseTo(0.55, 5);
    expect(pcm[0]).toBe(0);
    expect(pcm[49]).toBe(0);
    expect(pcm[50]).toBeCloseTo(0.5, 5);
  });

  it('呼叫 getUserMedia 時關閉 echoCancellation / autoGainControl / noiseSuppression，並於停止時釋放所有 MediaStreamTrack', async () => {
    const stopTrackA = vi.fn();
    const stopTrackB = vi.fn();
    const mockStream = {
      getTracks: () => [{ stop: stopTrackA }, { stop: stopTrackB }],
    } as unknown as MediaStream;

    const getUserMediaMock = vi.fn(async () => mockStream);
    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getUserMedia: getUserMediaMock } },
      configurable: true,
      writable: true,
    });

    // 模擬共用 AudioContext（使用 ScriptProcessorNode 路徑，Node 環境無 AudioWorklet）
    let capturedOnAudioProcess:
      | ((ev: AudioProcessingEvent) => void)
      | null = null;
    const disconnectSource = vi.fn();
    const disconnectProcessor = vi.fn();
    const disconnectGain = vi.fn();
    const closeSharedCtx = vi.fn();

    const mockSharedCtx = {
      state: 'running',
      sampleRate: 1000,
      currentTime: 2.0,
      destination: {},
      close: closeSharedCtx,
      resume: vi.fn(async () => {}),
      createMediaStreamSource: vi.fn(() => ({
        connect: vi.fn(),
        disconnect: disconnectSource,
      })),
      createGain: vi.fn(() => ({
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: disconnectGain,
      })),
      createScriptProcessor: vi.fn(() => {
        const node = {
          connect: vi.fn(),
          disconnect: disconnectProcessor,
          set onaudioprocess(fn: ((ev: AudioProcessingEvent) => void) | null) {
            capturedOnAudioProcess = fn;
          },
          get onaudioprocess() {
            return capturedOnAudioProcess;
          },
        };
        return node;
      }),
    } as unknown as AudioContext;

    const recorder = new SightSingingRecorder();
    await recorder.prepareAndStart(mockSharedCtx);

    // 驗證 getUserMedia 明確關閉三項語音處理
    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    expect(getUserMediaMock).toHaveBeenCalledWith({
      audio: RAW_VOCAL_AUDIO_CONSTRAINTS,
      video: false,
    });
    expect(RAW_VOCAL_AUDIO_CONSTRAINTS).toMatchObject({
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: false,
    });

    // 模擬預備拍期間收音（2.0s ~ 3.0s）與第 1 小節起收音（3.0s ~ 4.0s）
    expect(capturedOnAudioProcess).not.toBeNull();
    const preRollBuf = new Float32Array(1000).fill(0.1);
    const scoreBuf = new Float32Array(1000).fill(0.8);

    capturedOnAudioProcess!({
      playbackTime: 3.0, // 對應 [2.0s, 3.0s)
      inputBuffer: { getChannelData: () => preRollBuf },
    } as unknown as AudioProcessingEvent);

    // 第 1 小節第 1 拍基準時間戳為 3.0s
    recorder.markScoreStart(3.0);
    expect(recorder.hasReachedScoreStart()).toBe(true);

    capturedOnAudioProcess!({
      playbackTime: 4.0, // 對應 [3.0s, 4.0s)
      inputBuffer: { getChannelData: () => scoreBuf },
    } as unknown as AudioProcessingEvent);

    const result = recorder.stop(4.0);
    expect(result.reachedScoreStart).toBe(true);
    expect(result.sampleRate).toBe(1000);
    expect(result.durationSec).toBeCloseTo(1.0, 5);
    expect(result.pcm.length).toBe(1000);
    expect(result.pcm[0]).toBeCloseTo(0.8, 5);

    // 必須停止所有 MediaStreamTrack 並斷開節點，但絕不關閉共用的 Tone AudioContext
    expect(stopTrackA).toHaveBeenCalledTimes(1);
    expect(stopTrackB).toHaveBeenCalledTimes(1);
    expect(disconnectSource).toHaveBeenCalledTimes(1);
    expect(disconnectProcessor).toHaveBeenCalledTimes(1);
    expect(disconnectGain).toHaveBeenCalledTimes(1);
    expect(closeSharedCtx).not.toHaveBeenCalled();
  });

  it('妥善處理麥克風權限拒絕與無可用裝置錯誤', async () => {
    const deniedErr = Object.assign(new Error('Permission denied'), {
      name: 'NotAllowedError',
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        mediaDevices: {
          getUserMedia: vi.fn(async () => {
            throw deniedErr;
          }),
        },
      },
      configurable: true,
      writable: true,
    });

    const recorder = new SightSingingRecorder();
    await expect(recorder.prepareAndStart(null)).rejects.toThrow(RecorderError);
    await expect(recorder.prepareAndStart(null)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(recorder.isRecording()).toBe(false);

    const notFound = classifyMicrophoneError(
      Object.assign(new Error('Requested device not found'), {
        name: 'NotFoundError',
      })
    );
    expect(notFound.code).toBe('NO_MICROPHONE');
  });

  it('正確分類非 HTTPS 環境、LINE/Instagram 內建 WebView 與權限拒絕提示訊息', async () => {
    // 1. 偵測 LINE / Instagram / Facebook 內建 WebView，且不誤判 Chrome / Safari
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/14.1.0'
      )
    ).toBe('LINE');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Instagram 320.0.0.0 Mobile Safari/537.36'
      )
    ).toBe('Instagram');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'
      )
    ).toBeNull();

    // 2. 非 HTTPS 檢查（排除 localhost 與 127.0.0.1）
    expect(
      isSecureMicrophoneContext({
        isSecureContext: false,
        protocol: 'http:',
        hostname: '192.168.1.50',
      })
    ).toBe(false);
    expect(
      isSecureMicrophoneContext({
        protocol: 'http:',
        hostname: '192.168.1.50',
      })
    ).toBe(false);
    expect(
      isSecureMicrophoneContext({
        protocol: 'https:',
        hostname: 'sightread.example.com',
      })
    ).toBe(true);
    expect(
      isSecureMicrophoneContext({
        protocol: 'http:',
        hostname: 'localhost',
      })
    ).toBe(true);

    // 3. classifyMicrophoneError 精確區分非 HTTPS、內建 WebView 與權限拒絕指引
    const insecureErr = classifyMicrophoneError(new Error('denied'), {
      secureEnv: { isSecureContext: false, protocol: 'http:', hostname: '192.168.1.10' },
    });
    expect(insecureErr.code).toBe('INSECURE_CONTEXT');
    expect(insecureErr.message).toContain('HTTPS');

    const lineErr = classifyMicrophoneError(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
      {
        userAgent: 'Mozilla/5.0 Mobile Line/14.2.0',
        secureEnv: { isSecureContext: true },
      }
    );
    expect(lineErr.code).toBe('IN_APP_BROWSER');
    expect(lineErr.message).toContain('LINE');
    expect(lineErr.message).toContain('Chrome');
    expect(lineErr.message).toContain('Safari');

    const deniedErr = classifyMicrophoneError(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
      {
        userAgent: 'Mozilla/5.0 Chrome/126.0.0.0 Mobile Safari/537.36',
        secureEnv: { isSecureContext: true },
      }
    );
    expect(deniedErr.code).toBe('PERMISSION_DENIED');
    expect(deniedErr.message).toContain('網址列');

    // 4. prepareAndStart 於 LINE WebView 或非 HTTPS 時即提前阻擋並回報友善錯誤
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'Mozilla/5.0 (iPhone) Mobile Line/14.0.0',
        mediaDevices: { getUserMedia: vi.fn() },
      },
      configurable: true,
      writable: true,
    });
    const recorder = new SightSingingRecorder();
    await expect(recorder.prepareAndStart(null)).rejects.toMatchObject({
      code: 'IN_APP_BROWSER',
    });

    const originalWindow = (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'Mozilla/5.0 Chrome/126.0.0.0',
        mediaDevices: { getUserMedia: vi.fn() },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        isSecureContext: false,
        location: { protocol: 'http:', hostname: '192.168.1.50' },
      },
      configurable: true,
      writable: true,
    });
    try {
      await expect(recorder.prepareAndStart(null)).rejects.toMatchObject({
        code: 'INSECURE_CONTEXT',
      });
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('當傳入非原生 AudioContext（如 Tone.js 15 standardized-audio-context 封裝）時，自動建立獨立原生 AudioContext 並精準對齊時鐘偏移', async () => {
    const stopTrack = vi.fn();
    const mockStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getUserMedia: vi.fn(async () => mockStream) } },
      configurable: true,
      writable: true,
    });

    // 模擬瀏覽器原生 window.AudioContext
    let capturedOnAudioProcess:
      | ((ev: AudioProcessingEvent) => void)
      | null = null;
    const ownedClose = vi.fn();
    let ownedCurrentTime = 0.0;
    let toneCurrentTime = 10.0;

    class MockNativeAudioContext {
      public state = 'running';
      public sampleRate = 1000;
      public destination = {};
      public get currentTime() {
        return ownedCurrentTime;
      }
      public async resume() {}
      public close = ownedClose;
      public createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      public createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      public createScriptProcessor() {
        return {
          connect: vi.fn(),
          disconnect: vi.fn(),
          set onaudioprocess(fn: ((ev: AudioProcessingEvent) => void) | null) {
            capturedOnAudioProcess = fn;
          },
          get onaudioprocess() {
            return capturedOnAudioProcess;
          },
        };
      }
    }

    const originalWindow = (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'window', {
      value: { AudioContext: MockNativeAudioContext },
      configurable: true,
      writable: true,
    });

    try {
      // 模擬 Tone.js 15 的 standardized-audio-context 封裝（非 instanceof window.AudioContext 且沒有 createScriptProcessor）
      const wrappedToneContext = {
        state: 'running',
        sampleRate: 48000,
        get currentTime() {
          return toneCurrentTime;
        },
        createMediaStreamSource: vi.fn(() => {
          throw new Error('不應直接對非原生 wrapper 呼叫 createMediaStreamSource');
        }),
      } as unknown as AudioContext;

      const recorder = new SightSingingRecorder();
      await recorder.prepareAndStart(wrappedToneContext);

      // 預備拍過了 2 秒後兩個時鐘穩定運行：owned = 2.0s, tone = 12.0s（offset = -10.0s）
      ownedCurrentTime = 2.0;
      toneCurrentTime = 12.0;

      // 預備拍收音 [1.0s, 2.0s) 與正式第 1 小節 [2.0s, 3.0s)
      capturedOnAudioProcess!({
        playbackTime: 2.0,
        inputBuffer: { getChannelData: () => new Float32Array(1000).fill(0.2) },
      } as unknown as AudioProcessingEvent);

      // Tone.Transport 告知第 1 拍發生在 tone 時鐘 12.0s（對應 owned 時鐘 2.0s）
      recorder.markScoreStart(12.0);

      capturedOnAudioProcess!({
        playbackTime: 3.0,
        inputBuffer: { getChannelData: () => new Float32Array(1000).fill(0.9) },
      } as unknown as AudioProcessingEvent);

      // Tone.Transport 告知結尾發生在 tone 時鐘 13.0s（對應 owned 時鐘 3.0s）
      const result = recorder.stop(13.0);

      expect(result.reachedScoreStart).toBe(true);
      expect(result.durationSec).toBeCloseTo(1.0, 5);
      expect(result.pcm.length).toBe(1000);
      expect(result.pcm[0]).toBeCloseTo(0.9, 5);
      expect(stopTrack).toHaveBeenCalledTimes(1);
      // 獨立建立的 AudioContext 應於停止時確實關閉釋放
      expect(ownedClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});
