/**
 * 視唱同步錄音模組
 * 負責：
 * 1. 使用 getUserMedia（關閉 echoCancellation / autoGainControl / noiseSuppression）取得原始單聲道麥克風串流
 * 2. 透過 AudioWorkletNode（含 ScriptProcessorNode 降級備援）收集單聲道 Float32 PCM 與精確 AudioContext 時間戳
 * 3. 與 Tone.Transport 預備拍（Count-in）精準銜接：於第 1 小節第 1 拍記錄基準時間戳，停止時精確裁切回傳 PCM 與錄音時長
 * 4. 妥善分類麥克風權限／裝置錯誤，並確保所有 MediaStreamTrack 與音訊節點完整釋放
 */

/** 單一 PCM 緩衝區塊及其第 0 個 sample 對應之 AudioContext 時間戳 */
export interface CapturedPcmChunk {
  data: Float32Array;
  audioTimeSec: number;
}

/** 錄音完成後的標準回傳結果（第 0 個 sample 對齊第 1 小節第 1 拍 t = 0） */
export interface RecordedAudioResult {
  pcm: Float32Array;
  sampleRate: number;
  /** 實際有效錄音時長（秒，自第 1 小節第 1 拍起算） */
  durationSec: number;
  /** 第 1 小節第 1 拍對應之 AudioContext 基準時間戳（秒） */
  scoreStartAudioTimeSec: number;
  /** 是否在停止前成功進入第 1 小節第 1 拍（若在預備拍中途即停止則為 false） */
  reachedScoreStart: boolean;
}

export type RecorderErrorCode =
  | 'IN_APP_BROWSER'
  | 'INSECURE_CONTEXT'
  | 'NOT_SUPPORTED'
  | 'PERMISSION_DENIED'
  | 'NO_MICROPHONE'
  | 'DEVICE_IN_USE'
  | 'AUDIO_PIPELINE_ERROR'
  | 'UNKNOWN';

export class RecorderError extends Error {
  public readonly code: RecorderErrorCode;

  constructor(code: RecorderErrorCode, message: string) {
    super(message);
    this.name = 'RecorderError';
    this.code = code;
  }
}

/** getUserMedia 強制關閉瀏覽器語音 DSP 以保留人聲原始基頻與音量動態 */
export const RAW_VOCAL_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: false,
  autoGainControl: false,
  noiseSuppression: false,
};

/** 內嵌 AudioWorkletProcessor 程式碼（透過 Blob URL 載入，避免 Next.js / Turbopack 靜態路徑相依） */
const PCM_WORKLET_PROCESSOR_NAME = 'sightread-pcm-capture-processor';
const PCM_WORKLET_PROCESSOR_CODE = `
class SightReadPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const copy = new Float32Array(input[0].length);
      copy.set(input[0]);
      this.port.postMessage(
        { audioTimeSec: currentTime, samples: copy },
        [copy.buffer]
      );
    }
    return true;
  }
}
registerProcessor('${PCM_WORKLET_PROCESSOR_NAME}', SightReadPcmCaptureProcessor);
`;

/** 記錄每個 AudioContext 是否已完成 Worklet 模組註冊，避免重複 addModule */
const registeredWorkletContexts = new WeakSet<BaseAudioContext>();

const IN_APP_BROWSER_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  label: string;
}> = [
  { pattern: /\bLine\//i, label: 'LINE' },
  { pattern: /\bInstagram\b/i, label: 'Instagram' },
  { pattern: /\b(FBAN|FBAV|FB_IAB)\b/i, label: 'Facebook' },
  { pattern: /\bBarcelona\b|\bThreads\b/i, label: 'Threads' },
  { pattern: /\bMicroMessenger\b/i, label: 'WeChat' },
  { pattern: /\b(TikTok|musical_ly|BytedanceWebview)\b/i, label: 'TikTok' },
];

/**
 * 偵測目前是否運行於 LINE / Instagram / Facebook 等行動 App 內建 WebView 瀏覽器
 * 回傳偵測到的 App 名稱；一般獨立瀏覽器（Chrome / Safari / Edge / Firefox）回傳 null
 */
export function detectInAppBrowser(userAgent?: string): string | null {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
        ? navigator.userAgent
        : '';
  if (!ua) return null;

  for (const item of IN_APP_BROWSER_PATTERNS) {
    if (item.pattern.test(ua)) {
      return item.label;
    }
  }
  return null;
}

export interface SecureContextEnvLike {
  isSecureContext?: boolean;
  protocol?: string;
  hostname?: string;
}

/**
 * 判斷目前執行環境是否符合瀏覽器 getUserMedia 所需的安全連線條件（HTTPS 或 localhost）
 */
export function isSecureMicrophoneContext(env?: SecureContextEnvLike): boolean {
  if (env) {
    if (env.isSecureContext === false) return false;
    if (env.isSecureContext === true) return true;
    const protocol = env.protocol ?? '';
    const hostname = (env.hostname ?? '').toLowerCase();
    if (!protocol) return true;
    if (protocol === 'https:') return true;
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]' ||
      hostname.endsWith('.localhost')
    );
  }

  if (typeof window === 'undefined') {
    return true;
  }

  if (typeof window.isSecureContext === 'boolean') {
    return window.isSecureContext;
  }

  const loc = window.location;
  if (!loc || !loc.protocol) {
    return true;
  }
  if (loc.protocol === 'https:') {
    return true;
  }
  const host = (loc.hostname ?? '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost')
  );
}

/**
 * 將原始 getUserMedia 例外轉換為語意明確、行動端友善的 RecorderError
 */
export function classifyMicrophoneError(
  error: unknown,
  env?: { userAgent?: string; secureEnv?: SecureContextEnvLike }
): RecorderError {
  if (error instanceof RecorderError) return error;

  const inAppBrowser = detectInAppBrowser(env?.userAgent);
  const domName =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';

  if (
    domName === 'SecurityError' ||
    !isSecureMicrophoneContext(env?.secureEnv)
  ) {
    return new RecorderError(
      'INSECURE_CONTEXT',
      '非 HTTPS 安全連線環境不支援存取麥克風。請改用 HTTPS 網址開啟本站（本機測試請使用 localhost）。'
    );
  }

  if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
    if (inAppBrowser) {
      return new RecorderError(
        'IN_APP_BROWSER',
        `偵測到您正在使用 ${inAppBrowser} 內建瀏覽器，無法穩定授權或開啟麥克風。請點選右上角／右下角選單，改用 Chrome 或 Safari 開啟本頁。`
      );
    }
    return new RecorderError(
      'PERMISSION_DENIED',
      '麥克風權限被拒絕。請點擊瀏覽器網址列左側的「鎖頭／設定圖示」重新允許麥克風權限，再重新整理頁面後試一次。'
    );
  }
  if (domName === 'NotFoundError' || domName === 'DevicesNotFoundError') {
    return new RecorderError(
      'NO_MICROPHONE',
      '找不到可用的麥克風裝置。請確認手機或電腦麥克風已正確連接且未被系統停用。'
    );
  }
  if (
    domName === 'NotReadableError' ||
    domName === 'TrackStartError' ||
    domName === 'AbortError'
  ) {
    return new RecorderError(
      'DEVICE_IN_USE',
      '無法開啟麥克風，可能正被其他應用程式（如通話或錄音軟體）佔用中，請先關閉後再試。'
    );
  }
  if (domName === 'OverconstrainedError' || domName === 'TypeError') {
    if (inAppBrowser) {
      return new RecorderError(
        'IN_APP_BROWSER',
        `偵測到您正在使用 ${inAppBrowser} 內建瀏覽器，內建瀏覽器不支援完整音訊錄音功能。請改用 Chrome 或 Safari 開啟本頁。`
      );
    }
    return new RecorderError(
      'NOT_SUPPORTED',
      '目前瀏覽器或裝置不支援此麥克風錄音設定，建議更新或改用最新版 Chrome／Safari。'
    );
  }

  if (inAppBrowser) {
    return new RecorderError(
      'IN_APP_BROWSER',
      `偵測到您正在使用 ${inAppBrowser} 內建瀏覽器，可能限制麥克風錄音功能。請改用 Chrome 或 Safari 開啟本頁。`
    );
  }

  const msg =
    error instanceof Error && error.message
      ? `無法啟動麥克風錄音：${error.message}`
      : '無法啟動麥克風錄音，請檢查裝置權限與瀏覽器設定。';
  return new RecorderError('UNKNOWN', msg);
}

/**
 * 依據第 1 小節第 1 拍基準時間戳（scoreStartAudioTimeSec）與可選結束時間戳，
 * 將收集到的連續 PCM chunks 精確合併並裁切為自 t = 0.000s 起算的單聲道 Float32Array。
 */
export function sliceCapturedPcmChunks(
  chunks: readonly CapturedPcmChunk[],
  sampleRate: number,
  scoreStartAudioTimeSec: number,
  scoreEndAudioTimeSec?: number | null
): { pcm: Float32Array; durationSec: number } {
  if (chunks.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { pcm: new Float32Array(0), durationSec: 0 };
  }

  // 先將所有已擷取區塊合併為連續線性緩衝，基準時間為第一塊的 audioTimeSec
  let totalSamples = 0;
  for (const c of chunks) {
    totalSamples += c.data.length;
  }
  if (totalSamples === 0) {
    return { pcm: new Float32Array(0), durationSec: 0 };
  }

  const merged = new Float32Array(totalSamples);
  let writeOffset = 0;
  for (const c of chunks) {
    merged.set(c.data, writeOffset);
    writeOffset += c.data.length;
  }

  const firstChunkTime = chunks[0].audioTimeSec;
  const startOffsetSamples = Math.round(
    (scoreStartAudioTimeSec - firstChunkTime) * sampleRate
  );

  // 若有明確結束時間戳（例如曲目自然結束），以兩者取較小值避免超出已收錄樣本
  const maxEndOffset =
    typeof scoreEndAudioTimeSec === 'number' &&
    Number.isFinite(scoreEndAudioTimeSec) &&
    scoreEndAudioTimeSec > scoreStartAudioTimeSec
      ? Math.min(
          totalSamples,
          Math.round((scoreEndAudioTimeSec - firstChunkTime) * sampleRate)
        )
      : totalSamples;

  if (maxEndOffset <= startOffsetSamples) {
    return { pcm: new Float32Array(0), durationSec: 0 };
  }

  // 一般情況（預備拍期間已啟動收音）：startOffsetSamples >= 0，直接精準裁切
  if (startOffsetSamples >= 0) {
    if (startOffsetSamples >= totalSamples) {
      return { pcm: new Float32Array(0), durationSec: 0 };
    }
    const clampedEnd = Math.max(startOffsetSamples, Math.min(totalSamples, maxEndOffset));
    const sliced = merged.slice(startOffsetSamples, clampedEnd);
    return {
      pcm: sliced,
      durationSec: sliced.length / sampleRate,
    };
  }

  // 極端邊界情況（無預備拍且首筆 PCM 晚幾毫秒到達）：於開頭補齊靜音樣本以嚴格對齊 t = 0
  const leadingSilence = Math.abs(startOffsetSamples);
  const usableSamples = Math.max(0, Math.min(totalSamples, maxEndOffset));
  const padded = new Float32Array(leadingSilence + usableSamples);
  if (usableSamples > 0) {
    padded.set(merged.subarray(0, usableSamples), leadingSilence);
  }
  return {
    pcm: padded,
    durationSec: padded.length / sampleRate,
  };
}

export class SightSingingRecorder {
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private ownsAudioContext = false;
  /** 與 Tone.Transport 共用時間座標的參考時鐘（即使為 standardized-audio-context 封裝亦具備 .currentTime） */
  private referenceClock: { readonly currentTime: number; readonly state?: string } | null = null;
  /** 若採獨立原生 AudioContext，記錄 recorderCtx.currentTime - referenceClock.currentTime 換算偏移 */
  private clockOffsetSec = 0;

  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;

  private chunks: CapturedPcmChunk[] = [];
  private isCapturing = false;
  private scoreStartAudioTimeSec: number | null = null;
  private preRollSampleCount = 0;
  private latestRms = 0;
  private onLevelChange: ((rms: number) => void) | null = null;

  /** 是否正處於錄音（含預備拍待命緩衝）狀態 */
  public isRecording(): boolean {
    return this.isCapturing;
  }

  /** 取得最近一幀麥克風音訊區塊之 RMS 音量（0 ~ 1，供即時 VU Meter 顯示） */
  public getLatestRms(): number {
    return this.isCapturing ? this.latestRms : 0;
  }

  /** 是否已進入第 1 小節第 1 拍並記錄基準時間戳 */
  public hasReachedScoreStart(): boolean {
    return this.scoreStartAudioTimeSec !== null;
  }

  /**
   * 請求麥克風權限並開始收集單聲道 PCM（於啟動 Tone.Transport 預備拍之前呼叫，
   * 確保預備拍期間穩定進樣且不受權限彈窗阻塞）。
   */
  public async prepareAndStart(
    sharedAudioContext?: AudioContext | null,
    options?: { onLevelChange?: (rms: number) => void }
  ): Promise<{ sampleRate: number }> {
    // 若先前有殘留資源先徹底釋放
    this.releaseResources();

    // 1. 優先偵測 LINE / Instagram 等 App 內建 WebView，提前給予清楚的外部瀏覽器切換指引
    const inAppBrowser = detectInAppBrowser();
    if (inAppBrowser) {
      throw new RecorderError(
        'IN_APP_BROWSER',
        `偵測到您正在使用 ${inAppBrowser} 內建瀏覽器，內建瀏覽器通常無法穩定開啟麥克風與進行音高分析。請點選選單「以預設瀏覽器開啟」，改用 Chrome 或 Safari 使用本服務。`
      );
    }

    // 2. 檢查是否位於 HTTPS 或 localhost 安全連線環境
    if (!isSecureMicrophoneContext()) {
      throw new RecorderError(
        'INSECURE_CONTEXT',
        '非 HTTPS 環境不支援瀏覽器麥克風錄音。請改用 HTTPS 安全網址開啟本站（本機測試請使用 localhost）。'
      );
    }

    // 3. 檢查瀏覽器是否實作 MediaDevices.getUserMedia
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      throw new RecorderError(
        'NOT_SUPPORTED',
        '目前瀏覽器不支援麥克風錄音功能，建議改用最新版 Chrome 或 Safari 開啟。'
      );
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...RAW_VOCAL_AUDIO_CONSTRAINTS },
        video: false,
      });
    } catch (error) {
      throw classifyMicrophoneError(error);
    }

    this.stream = stream;

    try {
      const { ctx, source, ownsContext, clockOffset } =
        await this.attachMediaStreamSource(stream, sharedAudioContext ?? null);

      this.audioContext = ctx;
      this.ownsAudioContext = ownsContext;
      this.referenceClock = sharedAudioContext ?? null;
      this.clockOffsetSec = clockOffset;
      this.sourceNode = source;
      this.chunks = [];
      this.scoreStartAudioTimeSec = null;
      this.preRollSampleCount = 0;
      this.latestRms = 0;
      this.onLevelChange = options?.onLevelChange ?? null;
      this.isCapturing = true;

      // 靜音 GainNode 連接至 destination 驅動處理圖，同時避免麥克風聲音從喇叭回送產生嘯叫
      this.silentGainNode = ctx.createGain();
      this.silentGainNode.gain.value = 0;
      this.silentGainNode.connect(ctx.destination);

      const attachedWorklet = await this.tryAttachWorklet(
        ctx,
        source,
        this.silentGainNode
      );
      if (!attachedWorklet) {
        this.attachScriptProcessorFallback(ctx, source, this.silentGainNode);
      }

      return { sampleRate: ctx.sampleRate };
    } catch (error) {
      this.releaseResources();
      if (error instanceof RecorderError) {
        throw error;
      }
      const detail =
        error instanceof Error && error.message ? `：${error.message}` : '';
      throw new RecorderError(
        'AUDIO_PIPELINE_ERROR',
        `建立麥克風錄音管線失敗${detail}`
      );
    }
  }

  /**
   * 讀取目前錄音 AudioContext 與 Tone 參考時鐘的即時偏移（秒）。
   * 於預備拍結束進入第 1 拍時再即時取樣，可避開剛 new AudioContext() 尚未暖機時的初始 currentTime 停滯誤差。
   */
  private measureCurrentClockOffset(): number {
    if (
      !this.ownsAudioContext ||
      !this.audioContext ||
      !this.referenceClock ||
      this.referenceClock.state === 'closed'
    ) {
      return 0;
    }
    const diff = this.audioContext.currentTime - this.referenceClock.currentTime;
    return Number.isFinite(diff) ? diff : this.clockOffsetSec;
  }

  /**
   * 由 Tone.Transport 在預備拍結束、進入第 1 小節第 1 拍的瞬間呼叫，記錄精準基準時間戳。
   * @param sharedAudioTimeSec Tone.Transport 排程回呼傳入的 Web Audio 時間戳（秒）
   */
  public markScoreStart(sharedAudioTimeSec: number): void {
    if (!this.isCapturing) return;
    if (this.scoreStartAudioTimeSec !== null) return;
    this.clockOffsetSec = this.measureCurrentClockOffset();
    this.scoreStartAudioTimeSec = sharedAudioTimeSec + this.clockOffsetSec;
  }

  /**
   * 停止錄音、釋放所有麥克風 MediaStreamTrack 與音訊節點，並回傳對齊第 1 小節第 1 拍的 PCM 與錄音時長。
   * @param sharedEndAudioTimeSec 可選之曲目自然結束音訊時間戳（未傳時以收錄尾端為準）
   */
  public stop(sharedEndAudioTimeSec?: number | null): RecordedAudioResult {
    const sampleRate = this.audioContext?.sampleRate ?? 48000;
    const chunksSnapshot = this.chunks;
    const startTime = this.scoreStartAudioTimeSec;
    const activeOffset =
      startTime !== null ? this.clockOffsetSec : this.measureCurrentClockOffset();
    const endTime =
      typeof sharedEndAudioTimeSec === 'number' &&
      Number.isFinite(sharedEndAudioTimeSec)
        ? sharedEndAudioTimeSec + activeOffset
        : null;

    this.releaseResources();

    if (startTime === null) {
      return {
        pcm: new Float32Array(0),
        sampleRate,
        durationSec: 0,
        scoreStartAudioTimeSec: 0,
        reachedScoreStart: false,
      };
    }

    const { pcm, durationSec } = sliceCapturedPcmChunks(
      chunksSnapshot,
      sampleRate,
      startTime,
      endTime
    );

    return {
      pcm,
      sampleRate,
      durationSec,
      scoreStartAudioTimeSec: startTime,
      reachedScoreStart: true,
    };
  }

  /** 中止錄音並立即釋放麥克風與所有 Web Audio 資源 */
  public abort(): void {
    this.releaseResources();
  }

  private pushChunk(samples: Float32Array, audioTimeSec: number): void {
    if (!this.isCapturing) return;
    this.chunks.push({ data: samples, audioTimeSec });

    // 計算即時 RMS 供錄音工具列 VU Meter 顯示
    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      sumSq += s * s;
    }
    const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;
    this.latestRms = rms;
    this.onLevelChange?.(rms);

    // 預備拍等待期間僅滾動保留最近 20 秒緩衝，防止異常長時間待機耗用記憶體
    if (this.scoreStartAudioTimeSec === null && this.audioContext) {
      this.preRollSampleCount += samples.length;
      const maxPreRollSamples = this.audioContext.sampleRate * 20;
      while (this.preRollSampleCount > maxPreRollSamples && this.chunks.length > 1) {
        const dropped = this.chunks.shift();
        if (dropped) {
          this.preRollSampleCount -= dropped.data.length;
        }
      }
    }
  }

  private async attachMediaStreamSource(
    stream: MediaStream,
    sharedCtx: AudioContext | null
  ): Promise<{
    ctx: AudioContext;
    source: MediaStreamAudioSourceNode;
    ownsContext: boolean;
    clockOffset: number;
  }> {
    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        : globalThis.AudioContext;

    // 重要：Tone.js 15 底層使用 standardized-audio-context 封裝（非原生 window.AudioContext），
    // 直接傳給原生 AudioWorkletNode 會拋 TypeError，且 standardized-audio-context 未實作 createScriptProcessor。
    // 因此僅當 sharedCtx 確為原生 AudioContext 實例（或非瀏覽器測試 mock 環境）時才直接共用。
    const canDirectlyShare =
      Boolean(sharedCtx) &&
      sharedCtx!.state !== 'closed' &&
      (typeof AudioCtxCtor !== 'function' || sharedCtx instanceof AudioCtxCtor);

    if (canDirectlyShare && sharedCtx) {
      try {
        if (sharedCtx.state === 'suspended') {
          await sharedCtx.resume();
        }
        const source = sharedCtx.createMediaStreamSource(stream);
        return {
          ctx: sharedCtx,
          source,
          ownsContext: false,
          clockOffset: 0,
        };
      } catch {
        // 部分瀏覽器在麥克風取樣率與共用 Context 不一致時會拋錯，優雅降級至獨立 AudioContext
      }
    }

    if (!AudioCtxCtor) {
      throw new RecorderError(
        'NOT_SUPPORTED',
        '目前瀏覽器不支援 Web Audio API。'
      );
    }

    const ownedCtx = new AudioCtxCtor();
    if (ownedCtx.state === 'suspended') {
      await ownedCtx.resume();
    }
    const source = ownedCtx.createMediaStreamSource(stream);
    const clockOffset =
      sharedCtx && sharedCtx.state !== 'closed'
        ? ownedCtx.currentTime - sharedCtx.currentTime
        : 0;

    return {
      ctx: ownedCtx,
      source,
      ownsContext: true,
      clockOffset,
    };
  }

  private async tryAttachWorklet(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    sink: GainNode
  ): Promise<boolean> {
    if (
      typeof AudioWorkletNode === 'undefined' ||
      !ctx.audioWorklet ||
      typeof ctx.audioWorklet.addModule !== 'function' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }

    try {
      if (!registeredWorkletContexts.has(ctx)) {
        const blob = new Blob([PCM_WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        const blobUrl = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(blobUrl);
          registeredWorkletContexts.add(ctx);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      }

      const workletNode = new AudioWorkletNode(ctx, PCM_WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
      });

      workletNode.port.onmessage = (
        event: MessageEvent<{ audioTimeSec: number; samples: Float32Array }>
      ) => {
        const msg = event.data;
        if (msg && msg.samples instanceof Float32Array) {
          this.pushChunk(msg.samples, msg.audioTimeSec);
        }
      };

      source.connect(workletNode);
      workletNode.connect(sink);
      this.workletNode = workletNode;
      return true;
    } catch {
      return false;
    }
  }

  private attachScriptProcessorFallback(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    sink: GainNode
  ): void {
    if (typeof ctx.createScriptProcessor !== 'function') {
      throw new RecorderError(
        'AUDIO_PIPELINE_ERROR',
        '目前瀏覽器無法初始化 AudioWorklet 或 ScriptProcessor 錄音節點。'
      );
    }
    const bufferSize = 1024;
    const processor = ctx.createScriptProcessor(bufferSize, 1, 1);
    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!this.isCapturing) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      // playbackTime 對應此區塊播放／擷取起始時間，若不可用則由 currentTime 減去區塊長度估算
      const blockTime =
        typeof event.playbackTime === 'number' &&
        Number.isFinite(event.playbackTime) &&
        event.playbackTime > 0
          ? event.playbackTime - input.length / ctx.sampleRate
          : Math.max(0, ctx.currentTime - input.length / ctx.sampleRate);
      this.pushChunk(copy, blockTime);
    };

    source.connect(processor);
    processor.connect(sink);
    this.scriptProcessorNode = processor;
  }

  private releaseResources(): void {
    this.isCapturing = false;
    this.scoreStartAudioTimeSec = null;
    this.preRollSampleCount = 0;
    this.latestRms = 0;
    this.onLevelChange = null;
    this.chunks = [];

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // 忽略已斷開節點之例外
      }
      this.workletNode = null;
    }

    if (this.scriptProcessorNode) {
      try {
        this.scriptProcessorNode.onaudioprocess = null;
        this.scriptProcessorNode.disconnect();
      } catch {
        // 忽略已斷開節點之例外
      }
      this.scriptProcessorNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // 忽略已斷開節點之例外
      }
      this.sourceNode = null;
    }

    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // 忽略已斷開節點之例外
      }
      this.silentGainNode = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // 忽略已停止軌道之例外
        }
      }
      this.stream = null;
    }

    // 僅關閉由本模組自行建立的 AudioContext；與 Tone.js 共用時絕不可 close
    if (this.audioContext && this.ownsAudioContext) {
      try {
        void this.audioContext.close();
      } catch {
        // 忽略已關閉之 AudioContext
      }
    }
    this.audioContext = null;
    this.ownsAudioContext = false;
    this.referenceClock = null;
    this.clockOffsetSec = 0;
  }
}
