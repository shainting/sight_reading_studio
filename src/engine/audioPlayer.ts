/**
 * Tone.js 音訊播放與節拍同步引擎
 * 負責：
 * 1. 解決瀏覽器 Web Audio Autoplay 限制（所有播放入口自動呼叫 Tone.start()）
 * 2. 以 Tone.Transport ticks 精準排程音符、節拍器與 1 小節預備拍（Count-in）
 * 3. 以 Tone.Draw.schedule 搭配 sessionId 世代保護同步驅動視覺游標與音符高亮，零漂移且無殘留回呼
 * 4. 支援播放中即時調整 BPM、即時開關節拍器、暫停／續播與重頭播放
 */

import * as Tone from 'tone';
import {
  UNITS_PER_QUARTER,
  type GeneratedScore,
  type InstrumentId,
  type SatbMixerState,
  type TimeSignatureId,
  type TunerHintType,
  type VocalPartId,
} from './types';
import {
  buildTunerHintPlan,
  getCountInMeasures,
  getMainBeatUnitsInMeasure,
  getMetronomePattern,
  TIME_SIGNATURES,
  type TunerHintPlan,
} from './musicTheory';
import { resolveInstrumentSampleConfig } from './soundfontConfig';

export type PlaybackStatus = 'idle' | 'count-in' | 'playing' | 'paused' | 'ended';

export interface PlaybackCursor {
  measureIndex: number;
  globalUnit: number;
  /** 在目前小節內的時值單位（0 .. unitsPerMeasure - 1） */
  unitInMeasure: number;
  /** 是否為大拍拍點（供「每拍移動 On Each Beat」模式使用） */
  isBeatAnchor: boolean;
  /** 是否為音符／休止符事件起始點（供「每音符移動 On Each Note」模式使用） */
  isNoteAnchor: boolean;
  /** 是否處於預備拍停靠狀態（游標停靠於第 1 小節左緣等待進拍） */
  isStandby?: boolean;
  activeEventIds: string[];
}

export interface AudioPlaybackOptions {
  bpm: number;
  pitchSoundEnabled: boolean;
  metronomeEnabled: boolean;
  /** 複拍子（如 6/8）是否細分節拍器拍點（true = 每八分音符一響；false = 僅附點大拍） */
  subdivideMetronomeBeat?: boolean;
  countInEnabled: boolean;
  loopEnabled: boolean;
}

export interface AudioPlaybackCallbacks {
  onStatusChange?: (status: PlaybackStatus) => void;
  onCountInBeat?: (beat: number | null, totalBeats: number) => void;
  onCursorUpdate?: (cursor: PlaybackCursor | null) => void;
  onComplete?: () => void;
  onStandaloneMetronomeChange?: (active: boolean) => void;
  /** 預備拍結束、精準進入第 1 小節第 1 拍當下之 Web Audio 排程時間戳（秒，不經 Tone.Draw 視覺延遲） */
  onScoreStartAudioTime?: (audioTimeSec: number) => void;
  /** 樂譜自然播放至結尾當下之 Web Audio 排程時間戳（秒） */
  onScoreEndAudioTime?: (audioTimeSec: number) => void;
}

/**
 * 依據拍號計算 Tone.Transport 的等效四分音符 BPM
 * - 四分基底（2/4, 3/4, 4/4, 5/4, 6/4）與不規則八分拍（5/8, 7/8）：tempoBeatUnits = 12（♩=BPM）=> 等效四分 BPM = bpm
 * - 二分基底（2/2, 3/2, 4/2）：tempoBeatUnits = 24（𝅗𝅥=BPM）=> 等效四分 BPM = bpm * 2
 * - 八分複拍子（6/8, 9/8, 12/8）：tempoBeatUnits = 18（♩.=BPM）=> 等效四分 BPM = bpm * 1.5
 * - 八分單拍子（3/8）：tempoBeatUnits = 6（♪=BPM）=> 等效四分 BPM = bpm * 0.5
 */
export function getTransportQuarterBpm(
  bpm: number,
  timeSignature: TimeSignatureId
): number {
  const clamped = Math.max(30, Math.min(300, bpm));
  const tsSpec = TIME_SIGNATURES[timeSignature];
  return clamped * (tsSpec.tempoBeatUnits / UNITS_PER_QUARTER);
}

/**
 * 將內部整數時值單位（12 units = 1 quarter）轉換為 Tone.Transport 精確 ticks 數值
 */
function unitsToTicks(units: number): number {
  const ppq = Tone.getTransport().PPQ; // 預設 192
  return Math.round((units / UNITS_PER_QUARTER) * ppq);
}

/**
 * 計算指定時值單位在目前 BPM 下的發聲秒數（保留約 90% 音長使同音重複清晰可辨）
 */
function unitsToNoteDurationSeconds(
  units: number,
  bpm: number,
  timeSignature: TimeSignatureId
): number {
  const quarterBpm = getTransportQuarterBpm(bpm, timeSignature);
  const quarterSeconds = 60 / quarterBpm;
  const fullSeconds = (units / UNITS_PER_QUARTER) * quarterSeconds;
  return Math.max(0.04, fullSeconds * 0.9);
}

export class ScoreAudioPlayer {
  private score: GeneratedScore | null = null;
  private status: PlaybackStatus = 'idle';
  private pausedFromStatus: 'count-in' | 'playing' = 'playing';
  private bpm = 60;
  private pitchSoundEnabled = true;
  private metronomeEnabled = true;
  private subdivideMetronomeBeat = false;
  private countInEnabled = true;
  private loopEnabled = false;
  /** 視唱錄音進行中旗標：啟用時單輪結束不自動重播，確保錄音正常結尾 */
  private recordingMode = false;
  /** 是否在預備拍也靜音節拍器聲音（供「錄音時關閉節拍器聲音，僅保留視覺閃爍與游標」使用） */
  private muteCountInMetronome = false;
  private satbMixer: SatbMixerState = {
    mutedParts: { soprano: false, alto: false, tenor: false, bass: false },
    focusedPart: null,
  };
  private callbacks: AudioPlaybackCallbacks = {};

  private currentInstrument: InstrumentId | null = null;
  private synth: Tone.PolySynth<Tone.Synth> | null = null;
  private filter: Tone.Filter | null = null;
  private masterGain: Tone.Gain | null = null;
  /** 按樂器按需載入（Lazy Load）之外部 Soundfont Sampler 快取（僅在設定 NEXT_PUBLIC_SOUNDFONT_BASE_URL 時啟用） */
  private lazySamplers = new Map<
    InstrumentId,
    { sampler: Tone.Sampler; loaded: boolean; failed: boolean }
  >();
  private metronomeSynth: Tone.PolySynth<Tone.Synth> | null = null;
  /** 獨立給起音／點擊音符試聽音源（清澈鋼琴參考音色，不干擾主播放 Transport） */
  private previewSynth: Tone.PolySynth<Tone.Synth> | null = null;
  private previewFilter: Tone.Filter | null = null;
  /** 獨立打拍節拍器時鐘（不佔用主播放 Transport，按下開始播放時會自動停止） */
  private standaloneClock: Tone.Clock | null = null;
  private standaloneMetronomeActive = false;
  private standaloneClickIndex = 0;

  /** 單調遞增播放世代編號，徹底杜絕舊 Tone.Draw 回呼污染新播放階段 */
  private sessionId = 0;
  /** 追蹤上一次 Transport 狀態切換時間戳，確保嚴格遞增避免 Tone.js Clock 報錯 */
  private lastTransportActionTime = 0;
  /** 是否曾排定尚未執行或仍在進行中的 Transport start，供安全停止判斷 */
  private transportActiveOrPending = false;

  public setCallbacks(callbacks: AudioPlaybackCallbacks): void {
    this.callbacks = callbacks;
  }

  public getStatus(): PlaybackStatus {
    return this.status;
  }

  /**
   * 取得底層原生 AudioContext（供視唱錄音管線共用同一組硬體音訊時鐘以精準對齊預備拍與第 1 拍）
   */
  public getRawAudioContext(): AudioContext | null {
    try {
      const ctx = Tone.getContext();
      const raw = (ctx as unknown as { rawContext?: unknown }).rawContext;
      if (raw && typeof (raw as AudioContext).createMediaStreamSource === 'function') {
        return raw as AudioContext;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * 設定是否處於視唱錄音模式（錄音模式中曲目結尾會自然完成而非循環重播）
   */
  public setRecordingMode(enabled: boolean): void {
    this.recordingMode = enabled;
  }

  /**
   * 設定是否在預備拍亦靜音節拍器聲音（僅保留視覺節拍燈與游標，不產生喇叭漏音）
   */
  public setMuteCountInMetronome(muted: boolean): void {
    this.muteCountInMetronome = muted;
    if (muted && this.status === 'count-in') {
      this.metronomeSynth?.releaseAll();
    }
  }

  public isStandaloneMetronomeRunning(): boolean {
    return this.standaloneMetronomeActive;
  }

  /**
   * 計算獨立節拍器在目前 BPM、拍號與細分設定下的底層脈動頻率（Hz）
   * - 5/8 與 7/8 固定以八分音符頻率驅動，未細分時僅於拍群起點觸發發聲以支援不等長大拍
   */
  private getStandaloneClickFrequencyHz(): number {
    const timeSignature: TimeSignatureId =
      this.score?.config.timeSignature ?? '4/4';
    const tsSpec = TIME_SIGNATURES[timeSignature];
    const pattern = getMetronomePattern(
      timeSignature,
      this.subdivideMetronomeBeat,
      this.score?.beatGrouping
    );
    const quarterBpm = getTransportQuarterBpm(this.bpm, timeSignature);
    const quartersPerMeasure = tsSpec.unitsPerMeasure / UNITS_PER_QUARTER;
    const gridStepsPerQuarter = pattern.gridStepsPerMeasure / quartersPerMeasure;
    return (quarterBpm / 60) * gridStepsPerQuarter;
  }

  /**
   * 啟動獨立節拍器打拍（使用獨立 Tone.Clock，不干擾主播放 Transport）
   */
  public async startStandaloneMetronome(): Promise<void> {
    await this.ensureAudioUnlocked();
    this.ensureInstrumentsReady(this.score?.config.instrument ?? 'piano');

    // 若主樂譜正在播放，先暫停主播放避免兩組節拍器疊音打架
    if (this.status === 'playing' || this.status === 'count-in') {
      this.pause();
    }

    if (!this.standaloneClock) {
      this.standaloneClock = new Tone.Clock((time) => {
        if (!this.standaloneMetronomeActive) return;
        const tsId: TimeSignatureId = this.score?.config.timeSignature ?? '4/4';
        const pattern = getMetronomePattern(
          tsId,
          this.subdivideMetronomeBeat,
          this.score?.beatGrouping
        );
        const stepIdx = this.standaloneClickIndex % pattern.gridStepsPerMeasure;
        this.standaloneClickIndex += 1;
        if (!pattern.activeGridSteps.includes(stepIdx)) return;
        const isAccent = pattern.accentGridSteps.includes(stepIdx);
        try {
          this.metronomeSynth?.triggerAttackRelease(
            isAccent ? 'C6' : 'G5',
            '32n',
            time,
            isAccent ? 0.85 : 0.48
          );
        } catch {
          // 忽略極端快速切換時的排程衝突
        }
      }, this.getStandaloneClickFrequencyHz());
    } else {
      try {
        this.standaloneClock.stop();
      } catch {
        // 忽略已停止之 clock
      }
      this.standaloneClock.frequency.value = this.getStandaloneClickFrequencyHz();
    }

    this.standaloneClickIndex = 0;
    this.standaloneMetronomeActive = true;
    this.callbacks.onStandaloneMetronomeChange?.(true);
    try {
      this.standaloneClock.start(Tone.now() + 0.02);
    } catch {
      this.standaloneClock.start();
    }
  }

  /**
   * 停止獨立節拍器打拍（不影響主播放狀態）
   */
  public stopStandaloneMetronome(): void {
    const wasActive = this.standaloneMetronomeActive;
    this.standaloneMetronomeActive = false;
    this.standaloneClickIndex = 0;
    if (this.standaloneClock) {
      try {
        this.standaloneClock.stop();
      } catch {
        // 忽略已停止狀態
      }
    }
    if (wasActive) {
      if (this.status !== 'playing' && this.status !== 'count-in') {
        this.metronomeSynth?.releaseAll();
      }
      this.callbacks.onStandaloneMetronomeChange?.(false);
    }
  }

  /**
   * 切換獨立節拍器打拍開關
   */
  public async toggleStandaloneMetronome(): Promise<boolean> {
    if (this.standaloneMetronomeActive) {
      this.stopStandaloneMetronome();
      return false;
    }
    await this.startStandaloneMetronome();
    return true;
  }

  /**
   * 取得目前相對於樂譜起點的連續浮點時值單位（供 60fps「每拍平順」游標零漂移滑動使用）
   * - 回傳 null：尚未播放或已結束
   * - 回傳負數：處於預備拍（Count-in）期間
   * - 回傳 [0, score.totalUnits]：正式播放中的精準連續位置
   */
  public getContinuousGlobalUnit(): number | null {
    if (!this.score) return null;
    if (
      this.status !== 'playing' &&
      this.status !== 'count-in' &&
      this.status !== 'paused'
    ) {
      return null;
    }
    const transport = Tone.getTransport();
    const ppq = transport.PPQ || 192;
    // 使用 Tone.immediate() 對應「當下真實聽覺時間」查詢精準 ticks，消除 lookAhead 造成的視覺超前與對拍漂移
    let currentTicks = transport.ticks;
    if (this.status !== 'paused') {
      try {
        const audioNow = Tone.immediate();
        if (typeof transport.getTicksAtTime === 'function') {
          currentTicks = Math.max(0, transport.getTicksAtTime(audioNow));
        }
      } catch {
        currentTicks = transport.ticks;
      }
    }
    const totalTransportUnits = (currentTicks / ppq) * UNITS_PER_QUARTER;
    const countInMeasures = getCountInMeasures(this.score.config.timeSignature);
    const offsetUnits = this.countInEnabled
      ? this.score.unitsPerMeasure * countInMeasures
      : 0;
    return totalTransportUnits - offsetUnits;
  }

  /**
   * 載入新樂譜並同步設定（會安全停止既有播放並清除舊排程）
   */
  public loadScore(
    score: GeneratedScore,
    options?: Partial<AudioPlaybackOptions>
  ): void {
    this.stop();
    this.score = score;
    if (options?.bpm !== undefined) {
      this.bpm = options.bpm;
    }
    if (options?.pitchSoundEnabled !== undefined) {
      this.pitchSoundEnabled = options.pitchSoundEnabled;
    }
    if (options?.metronomeEnabled !== undefined) {
      this.metronomeEnabled = options.metronomeEnabled;
    }
    if (options?.subdivideMetronomeBeat !== undefined) {
      this.subdivideMetronomeBeat = options.subdivideMetronomeBeat;
    }
    if (options?.countInEnabled !== undefined) {
      this.countInEnabled = options.countInEnabled;
    }
    if (options?.loopEnabled !== undefined) {
      this.loopEnabled = options.loopEnabled;
    }
  }

  /**
   * 同步呼叫 Tone.start() 解鎖行動瀏覽器 AudioContext（必須於按鈕點擊事件之同步堆疊內呼叫）
   */
  public unlockAudioSync(): Promise<void> {
    try {
      const startPromise = Tone.start();
      const ctx = Tone.getContext();
      if (ctx.state !== 'running') {
        return Promise.all([
          startPromise,
          ctx.resume().catch(() => undefined),
        ]).then(() => undefined);
      }
      return startPromise;
    } catch {
      return Promise.resolve();
    }
  }

  /**
   * 確保 Web Audio Context 已解鎖（解決瀏覽器 Autoplay 限制）
   */
  public async ensureAudioUnlocked(): Promise<void> {
    await this.unlockAudioSync();
    const ctx = Tone.getContext();
    if (ctx.state !== 'running') {
      await ctx.resume();
    }
  }

  /**
   * 按樂器按需載入外部取樣器（Lazy Load）：
   * 僅於設定 NEXT_PUBLIC_SOUNDFONT_BASE_URL 時，針對當前使用樂器建立 Tone.Sampler 並背景載入；
   * 載入完成前或載入失敗時一律無縫回退至內建 Tone.PolySynth，不中斷練習。
   */
  private ensureLazySamplerRequested(instrument: InstrumentId): void {
    if (this.lazySamplers.has(instrument)) return;

    const sampleConfig = resolveInstrumentSampleConfig(instrument);
    if (!sampleConfig || !this.masterGain) return;

    const SamplerCtor = (
      Tone as unknown as { Sampler?: typeof Tone.Sampler }
    ).Sampler;
    if (typeof SamplerCtor !== 'function') return;

    const entry: { sampler: Tone.Sampler; loaded: boolean; failed: boolean } = {
      sampler: null as unknown as Tone.Sampler,
      loaded: false,
      failed: false,
    };

    try {
      const sampler = new SamplerCtor({
        urls: sampleConfig.urls,
        baseUrl: sampleConfig.baseUrl,
        release: sampleConfig.releaseSec,
        volume: sampleConfig.volumeDb,
        onload: () => {
          entry.loaded = true;
        },
        onerror: () => {
          entry.failed = true;
          try {
            sampler.dispose();
          } catch {
            // 忽略資源釋放例外
          }
        },
      }).connect(this.masterGain);

      entry.sampler = sampler;
      this.lazySamplers.set(instrument, entry);
    } catch {
      entry.failed = true;
    }
  }

  /** 取得已載入就緒之當前樂器外部 Sampler（若尚未載入或未設定則回傳 null，回退 PolySynth） */
  private getReadyInstrumentSampler(instrument: InstrumentId | null): Tone.Sampler | null {
    if (!instrument) return null;
    const entry = this.lazySamplers.get(instrument);
    if (!entry || !entry.loaded || entry.failed) return null;
    return entry.sampler;
  }

  /** 統一釋放當前樂器合成器與已載入外部取樣器之殘留音 */
  private releaseAllInstrumentVoices(): void {
    this.synth?.releaseAll();
    this.lazySamplers.forEach((entry) => {
      if (entry.loaded && !entry.failed) {
        try {
          entry.sampler.releaseAll();
        } catch {
          // 忽略釋放例外
        }
      }
    });
  }

  /**
   * 依樂器類型建立或切換對應的輕量 Tone.PolySynth 音色
   */
  private ensureInstrumentsReady(instrument: InstrumentId): void {
    if (!this.masterGain) {
      this.masterGain = new Tone.Gain(0.85).toDestination();
    }

    if (!this.metronomeSynth) {
      // 使用 PolySynth 作為節拍器音源，避免快速重播／切題時觸發單音 Synth 的嚴格時間遞增錯誤
      this.metronomeSynth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: {
          attack: 0.002,
          decay: 0.035,
          sustain: 0,
          release: 0.03,
        },
        volume: -8,
      }).connect(this.masterGain);
      this.metronomeSynth.maxPolyphony = 4;
    }

    if (this.synth && this.currentInstrument === instrument) {
      this.ensureLazySamplerRequested(instrument);
      return;
    }

    if (this.synth) {
      this.synth.releaseAll();
      this.synth.dispose();
      this.synth = null;
    }
    if (this.filter) {
      this.filter.dispose();
      this.filter = null;
    }

    if (instrument === 'piano') {
      this.filter = new Tone.Filter(3600, 'lowpass').connect(this.masterGain);
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle8' },
        envelope: {
          attack: 0.008,
          decay: 0.45,
          sustain: 0.28,
          release: 0.85,
        },
        volume: -6,
      }).connect(this.filter);
    } else if (instrument === 'violin') {
      this.filter = new Tone.Filter(2300, 'lowpass').connect(this.masterGain);
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'sawtooth' },
        envelope: {
          attack: 0.055,
          decay: 0.18,
          sustain: 0.72,
          release: 0.25,
        },
        volume: -10,
      }).connect(this.filter);
    } else if (instrument === 'vocal_solo' || instrument === 'vocal_satb') {
      // 人聲合唱柔和母音墊音感（溫潤不刺耳，適合視唱對音準與四部和聲共鳴）
      this.filter = new Tone.Filter(1750, 'lowpass').connect(this.masterGain);
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle8' },
        envelope: {
          attack: 0.045,
          decay: 0.15,
          sustain: 0.78,
          release: 0.28,
        },
        volume: instrument === 'vocal_satb' ? -10 : -7,
      }).connect(this.filter);
    } else {
      // cello：溫暖低頻弦樂音色
      this.filter = new Tone.Filter(1150, 'lowpass').connect(this.masterGain);
      this.synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'sawtooth' },
        envelope: {
          attack: 0.065,
          decay: 0.22,
          sustain: 0.74,
          release: 0.32,
        },
        volume: -9,
      }).connect(this.filter);
    }

    this.synth.maxPolyphony = 24;
    this.currentInstrument = instrument;
    this.ensureLazySamplerRequested(instrument);
  }

  /**
   * 確保給起音與點擊音符試聽專用之清亮鋼琴參考音源已初始化
   */
  private ensurePreviewSynthReady(): void {
    if (!this.masterGain) {
      this.masterGain = new Tone.Gain(0.85).toDestination();
    }
    if (this.previewSynth) return;

    this.previewFilter = new Tone.Filter(3800, 'lowpass').connect(this.masterGain);
    this.previewSynth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle8' },
      envelope: {
        attack: 0.008,
        decay: 0.48,
        sustain: 0.28,
        release: 0.9,
      },
      volume: -5,
    }).connect(this.previewFilter);
    this.previewSynth.maxPolyphony = 12;
  }

  /**
   * 即時試聽單一音符或和弦音高（供點擊五線譜音符使用，不影響主播放狀態）
   */
  public async previewNotes(
    toneNotes: string[],
    durationSec = 0.65,
    velocity = 0.82
  ): Promise<void> {
    if (toneNotes.length === 0) return;
    await this.ensureAudioUnlocked();
    this.ensurePreviewSynthReady();

    try {
      const now = Tone.now() + 0.015;
      this.previewSynth?.releaseAll(now);
      this.previewSynth?.triggerAttackRelease(toneNotes, durationSec, now + 0.01, velocity);
    } catch {
      // 忽略極端快速連點時的音訊時序衝突
    }
  }

  /**
   * 播放給起音提示（支援 5 種 SRF 起音模式：開場首音／主音／主和弦柱式／分解／分解＋柱式）
   */
  public async playTunerHint(
    score: GeneratedScore,
    hintType: TunerHintType
  ): Promise<TunerHintPlan> {
    const plan = buildTunerHintPlan(score, hintType);
    await this.ensureAudioUnlocked();
    this.ensurePreviewSynthReady();

    try {
      const baseTime = Tone.now() + 0.025;
      this.previewSynth?.releaseAll(baseTime - 0.005);
      for (const step of plan.steps) {
        this.previewSynth?.triggerAttackRelease(
          step.notes,
          step.durationSec,
          baseTime + step.delaySec,
          step.velocity ?? 0.8
        );
      }
    } catch {
      // 忽略極端快速連點起音按鈕時的排程重疊
    }

    return plan;
  }

  private nextSafeAudioTime(leadSeconds = 0.04): number {
    const candidate = Tone.now() + leadSeconds;
    const safe = Math.max(candidate, this.lastTransportActionTime + 0.025);
    this.lastTransportActionTime = safe;
    return safe;
  }

  private resetTransportAndDraw(): void {
    const transport = Tone.getTransport();
    transport.cancel(0);
    Tone.getDraw().cancel(0);

    // 僅在 Transport 確實運作中或曾排定啟動時，於當前時間立即停止。
    // 不可於已停止狀態再次呼叫未來時間的 transport.stop(futureTime)，
    // 否則 Tone.js TickSource.stop() 會刪除前次 stopped 事件，導致 [now, futureTime]
    // 區間回溯為 started 而在下次 play() 時偷跑重複觸發預備拍第 1 拍。
    if (transport.state !== 'stopped' || this.transportActiveOrPending) {
      const now = Tone.now();
      try {
        transport.stop(now);
      } catch {
        transport.stop();
      }
      this.lastTransportActionTime = Math.max(this.lastTransportActionTime, now);
      this.transportActiveOrPending = false;
    }
  }

  private updateStatus(nextStatus: PlaybackStatus): void {
    this.status = nextStatus;
    this.callbacks.onStatusChange?.(nextStatus);
  }

  /**
   * 建置完整 Transport 時間軸排程（預備拍 + 節拍器 + 樂譜音符 + 游標回呼）
   * 呼叫前須先執行 resetTransportAndDraw()，並傳入即將交給 transport.start() 的 startTime，
   * 讓每個事件同時具備「世代鎖 + 起始時間下限鎖 + 單次觸發鎖」三重防護。
   */
  private buildSchedule(mySession: number, scheduledStartTime: number): void {
    if (!this.score) return;

    const score = this.score;
    const tsSpec = TIME_SIGNATURES[score.config.timeSignature];
    const transport = Tone.getTransport();
    transport.bpm.value = getTransportQuarterBpm(this.bpm, score.config.timeSignature);

    const subdividedPattern = getMetronomePattern(
      score.config.timeSignature,
      true,
      score.beatGrouping
    );
    const unsubdividedPattern = getMetronomePattern(
      score.config.timeSignature,
      false,
      score.beatGrouping
    );
    const clickStepUnits =
      score.unitsPerMeasure / tsSpec.metronomeClicksPerMeasure;
    const subdividedUnitSet = new Set(subdividedPattern.clickUnitsInMeasure);
    const subdividedAccentUnitSet = new Set(
      subdividedPattern.accentClickIndices.map(
        (idx) => subdividedPattern.clickUnitsInMeasure[idx]
      )
    );
    const unsubdividedUnitSet = new Set(unsubdividedPattern.clickUnitsInMeasure);
    const unsubdividedAccentUnitSet = new Set(
      unsubdividedPattern.accentClickIndices.map(
        (idx) => unsubdividedPattern.clickUnitsInMeasure[idx]
      )
    );
    const countInMeasures = getCountInMeasures(score.config.timeSignature);
    const offsetUnits = this.countInEnabled
      ? score.unitsPerMeasure * countInMeasures
      : 0;
    const minValidTime = scheduledStartTime - 0.005;

    /**
     * 排程單次受保護的 Transport 事件：
     * 1. mySession 須為當前世代
     * 2. time 須不早於本輪 startTime（攔截舊週期殘留 tick 偷跑，且不消耗 fired 鎖）
     * 3. 同一事件在單輪播放中最多只執行一次，從根源杜絕重複觸發雙響
     */
    const scheduleGuarded = (ticks: number, handler: (time: number) => void) => {
      let fired = false;
      transport.schedule((time) => {
        if (mySession !== this.sessionId) return;
        if (time < minValidTime) return;
        if (fired) return;
        fired = true;
        handler(time);
      }, `${ticks}i`);
    };

    const safeTriggerMetronome = (
      note: string,
      time: number,
      velocity: number
    ) => {
      try {
        this.metronomeSynth?.triggerAttackRelease(note, '32n', time, velocity);
      } catch {
        // 忽略極端快速切題時的過期音訊排程點
      }
    };

    // 1. 預備拍（Count-in）：4/4・3/4 為 1 小節，2/4・2/2・6/8・5/8・7/8 為 2 小節；依 clickUnitsInMeasure 支援不等長拍群
    const countInPattern = this.subdivideMetronomeBeat
      ? subdividedPattern
      : unsubdividedPattern;
    const countInAccentSet = new Set(countInPattern.accentClickIndices);
    const totalCountInClicks = countInPattern.clicksPerMeasure * countInMeasures;

    if (this.countInEnabled) {
      for (let m = 0; m < countInMeasures; m += 1) {
        for (let i = 0; i < countInPattern.clickUnitsInMeasure.length; i += 1) {
          const unitPos =
            m * score.unitsPerMeasure + countInPattern.clickUnitsInMeasure[i];
          const isAccent = countInAccentSet.has(i);
          const clickIdx = m * countInPattern.clicksPerMeasure + i;
          const beatNum = clickIdx + 1;

          scheduleGuarded(unitsToTicks(unitPos), (time) => {
            // 預備拍預設發出節拍提示音以協助抓準進拍；若使用者於錄音防呆開啟靜音節拍器則改為僅視覺閃爍
            if (!this.muteCountInMetronome) {
              safeTriggerMetronome(
                isAccent ? 'C6' : 'G5',
                time,
                isAccent ? 0.9 : 0.55
              );
            }
            Tone.getDraw().schedule(() => {
              if (mySession !== this.sessionId || this.status !== 'count-in') return;
              this.callbacks.onCountInBeat?.(beatNum, totalCountInClicks);
              if (clickIdx === 0) {
                this.callbacks.onCursorUpdate?.({
                  measureIndex: 0,
                  globalUnit: -1,
                  unitInMeasure: 0,
                  isBeatAnchor: true,
                  isNoteAnchor: true,
                  isStandby: true,
                  activeEventIds: [],
                });
              }
            }, time);
          });
        }
      }
    }

    // 2. 節拍器（貫穿樂譜全部小節；觸發時動態讀取 metronomeEnabled 與 subdivideMetronomeBeat，支援複拍子與 5/8、7/8 中途即時切換）
    for (let m = 0; m < score.measures.length; m += 1) {
      for (let clickIdx = 0; clickIdx < tsSpec.metronomeClicksPerMeasure; clickIdx += 1) {
        const unitInMeasure = clickIdx * clickStepUnits;
        const globalUnit = m * score.unitsPerMeasure + unitInMeasure;
        const scheduledUnit = offsetUnits + globalUnit;

        scheduleGuarded(unitsToTicks(scheduledUnit), (time) => {
          if (!this.metronomeEnabled) return;
          const activeUnits = this.subdivideMetronomeBeat
            ? subdividedUnitSet
            : unsubdividedUnitSet;
          if (!activeUnits.has(unitInMeasure)) return;
          const isAccent = (
            this.subdivideMetronomeBeat
              ? subdividedAccentUnitSet
              : unsubdividedAccentUnitSet
          ).has(unitInMeasure);
          safeTriggerMetronome(
            isAccent ? 'C6' : 'G5',
            time,
            isAccent ? 0.72 : 0.42
          );
        });
      }
    }

    // 3. 依 startUnitGlobal 聚合「音符事件點」與「大拍拍點」，同時支援「每拍移動」與「每音符移動」
    const mainBeatUnits = getMainBeatUnitsInMeasure(
      score.config.timeSignature,
      score.beatGrouping
    );
    const mainBeatUnitSet = new Set(mainBeatUnits);

    const cursorPointsByGlobalUnit = new Map<
      number,
      {
        measureIndex: number;
        unitInMeasure: number;
        isBeatAnchor: boolean;
        isNoteAnchor: boolean;
        activeEventIds: string[];
      }
    >();

    // 3a. 先註冊每一小節的所有大拍拍點（確保長音跨拍時每拍仍準時觸發；5/8 與 7/8 依 beatGrouping 起點切分）
    for (const measure of score.measures) {
      for (const unitInMeasure of mainBeatUnits) {
        const globalUnit = measure.index * score.unitsPerMeasure + unitInMeasure;
        cursorPointsByGlobalUnit.set(globalUnit, {
          measureIndex: measure.index,
          unitInMeasure,
          isBeatAnchor: true,
          isNoteAnchor: false,
          activeEventIds: [],
        });
      }
    }

    // 3b. 註冊全部音符／休止符事件並排程發聲
    for (const measure of score.measures) {
      for (const voice of measure.voices) {
        const isBass = voice.voiceId === 'bass';
        for (const ev of voice.events) {
          const existing = cursorPointsByGlobalUnit.get(ev.startUnitGlobal);
          if (existing) {
            existing.isNoteAnchor = true;
            existing.activeEventIds.push(ev.id);
          } else {
            cursorPointsByGlobalUnit.set(ev.startUnitGlobal, {
              measureIndex: measure.index,
              unitInMeasure: ev.startUnitInMeasure,
              isBeatAnchor: mainBeatUnitSet.has(ev.startUnitInMeasure),
              isNoteAnchor: true,
              activeEventIds: [ev.id],
            });
          }

          if (!ev.isRest && ev.pitches.length > 0) {
            const scheduledUnit = offsetUnits + ev.startUnitGlobal;
            const toneNotes = ev.pitches.map((p) => p.toneNote);
            const voiceId = voice.voiceId;

            scheduleGuarded(unitsToTicks(scheduledUnit), (time) => {
              if (!this.pitchSoundEnabled) return;

              let velocity = isBass ? 0.52 : 0.8;
              if (score.isSatb) {
                const part = voiceId as VocalPartId;
                // 即時讀取 SATB 混音狀態（支援播放中途靜音或聚焦任意聲部）
                if (this.satbMixer.mutedParts[part]) {
                  return;
                }
                if (this.satbMixer.focusedPart !== null) {
                  velocity = this.satbMixer.focusedPart === part ? 0.96 : 0.36;
                } else {
                  velocity = part === 'soprano' ? 0.78 : part === 'bass' ? 0.72 : 0.6;
                }
              }

              const durSec = unitsToNoteDurationSeconds(
                ev.durationUnits,
                this.bpm,
                score.config.timeSignature
              );
              try {
                const activeSampler = this.getReadyInstrumentSampler(
                  score.config.instrument
                );
                if (activeSampler) {
                  activeSampler.triggerAttackRelease(toneNotes, durSec, time, velocity);
                } else {
                  this.synth?.triggerAttackRelease(toneNotes, durSec, time, velocity);
                }
              } catch {
                // 忽略極端快速切題時的過期排程點
              }
            });
          }
        }
      }
    }

    // 3c. 為僅屬大拍點（無新音符起始、處於長音延音中）的排程點補上當時仍在發聲的音符 ID
    for (const [globalUnit, point] of cursorPointsByGlobalUnit.entries()) {
      if (point.activeEventIds.length > 0) continue;
      const measure = score.measures[point.measureIndex];
      if (!measure) continue;
      for (const voice of measure.voices) {
        for (const ev of voice.events) {
          if (
            ev.startUnitGlobal <= globalUnit &&
            globalUnit < ev.startUnitGlobal + ev.durationUnits
          ) {
            point.activeEventIds.push(ev.id);
          }
        }
      }
    }

    // 4a. 精準排程第 1 小節第 1 拍的音訊時鐘回呼（供視唱錄音管線記錄 t = 0 基準時間戳）
    scheduleGuarded(unitsToTicks(offsetUnits), (time) => {
      this.callbacks.onScoreStartAudioTime?.(time);
    });

    // 4b. 排程視覺游標更新（進入第 1 個樂譜點時原子性地離開 count-in 並切換為 playing）
    const sortedGlobalUnits = Array.from(cursorPointsByGlobalUnit.keys()).sort(
      (a, b) => a - b
    );

    for (const globalUnit of sortedGlobalUnits) {
      const info = cursorPointsByGlobalUnit.get(globalUnit);
      if (!info) continue;
      const scheduledUnit = offsetUnits + globalUnit;

      scheduleGuarded(unitsToTicks(scheduledUnit), (time) => {
        Tone.getDraw().schedule(() => {
          if (mySession !== this.sessionId) return;
          if (this.status === 'paused' || this.status === 'idle' || this.status === 'ended') {
            return;
          }
          if (this.status === 'count-in') {
            this.callbacks.onCountInBeat?.(null, totalCountInClicks);
            this.updateStatus('playing');
          }
          this.callbacks.onCursorUpdate?.({
            measureIndex: info.measureIndex,
            globalUnit,
            unitInMeasure: info.unitInMeasure,
            isBeatAnchor: info.isBeatAnchor,
            isNoteAnchor: info.isNoteAnchor,
            isStandby: false,
            activeEventIds: info.activeEventIds,
          });
        }, time);
      });
    }

    // 5. 樂譜結尾排程：若開啟循環播放且非錄音模式則自動從頭重新演奏，否則停止並通知上層
    const endUnit = offsetUnits + score.totalUnits;
    scheduleGuarded(unitsToTicks(endUnit), (time) => {
      const shouldLoop = this.loopEnabled && !this.recordingMode && Boolean(this.score);
      if (!shouldLoop) {
        this.callbacks.onScoreEndAudioTime?.(time);
      }
      Tone.getDraw().schedule(() => {
        if (mySession !== this.sessionId) return;
        if (this.loopEnabled && !this.recordingMode && this.score) {
          this.restartLoopCycle();
          return;
        }
        this.sessionId += 1;
        this.resetTransportAndDraw();
        this.releaseAllInstrumentVoices();
        this.metronomeSynth?.releaseAll();
        this.callbacks.onCountInBeat?.(null, totalCountInClicks);
        this.callbacks.onCursorUpdate?.(null);
        this.updateStatus('ended');
        this.callbacks.onComplete?.();
      }, time);
    });
  }

  /**
   * 循環播放單輪結束後安全從頭重新建置排程並開播（支援播放中途動態切換循環與預備拍）
   */
  private restartLoopCycle(): void {
    if (!this.score) return;
    this.sessionId += 1;
    const nextSession = this.sessionId;
    this.releaseAllInstrumentVoices();
    this.metronomeSynth?.releaseAll();
    this.resetTransportAndDraw();
    const startTime = this.nextSafeAudioTime(0.06);
    this.buildSchedule(nextSession, startTime);
    this.callbacks.onCursorUpdate?.(null);
    this.callbacks.onCountInBeat?.(
      null,
      TIME_SIGNATURES[this.score.config.timeSignature].metronomeClicksPerMeasure
    );
    this.updateStatus(this.countInEnabled ? 'count-in' : 'playing');
    this.transportActiveOrPending = true;
    Tone.getTransport().start(startTime, 0);
  }

  /**
   * 開始播放或自暫停狀態續播
   */
  public async play(): Promise<void> {
    if (!this.score) return;

    // 按下開始播放時，必須立即停止獨立節拍器按鈕的打拍聲音
    this.stopStandaloneMetronome();

    await this.ensureAudioUnlocked();
    this.ensureInstrumentsReady(this.score.config.instrument);

    const transport = Tone.getTransport();

    if (this.status === 'paused') {
      this.updateStatus(this.pausedFromStatus);
      this.transportActiveOrPending = true;
      transport.start(this.nextSafeAudioTime(0.04));
      return;
    }

    this.sessionId += 1;
    const mySession = this.sessionId;
    this.resetTransportAndDraw();
    const startTime = this.nextSafeAudioTime(0.06);
    this.buildSchedule(mySession, startTime);
    this.callbacks.onCursorUpdate?.(null);
    this.callbacks.onCountInBeat?.(
      null,
      TIME_SIGNATURES[this.score.config.timeSignature].metronomeClicksPerMeasure
    );
    this.updateStatus(this.countInEnabled ? 'count-in' : 'playing');
    this.transportActiveOrPending = true;
    // 明確指定嚴格遞增起始時間與 offset = 0，避免 Tone.Transport 殘留前次播放位置造成跳拍或時序報錯
    transport.start(startTime, 0);
  }

  /**
   * 暫停播放（保留目前進度與預備拍／播放狀態）
   */
  public pause(): void {
    if (this.status !== 'playing' && this.status !== 'count-in') return;
    this.pausedFromStatus = this.status;
    Tone.getTransport().pause(this.nextSafeAudioTime(0.01));
    this.releaseAllInstrumentVoices();
    this.updateStatus('paused');
  }

  /**
   * 切換播放 / 暫停（供 Space 快捷鍵使用）
   */
  public async togglePlayPause(): Promise<void> {
    if (this.status === 'playing' || this.status === 'count-in') {
      this.pause();
    } else {
      await this.play();
    }
  }

  /**
   * 完全停止播放並重設至起點
   */
  public stop(): void {
    this.stopStandaloneMetronome();
    this.sessionId += 1;
    this.resetTransportAndDraw();
    this.releaseAllInstrumentVoices();
    this.metronomeSynth?.releaseAll();
    this.callbacks.onCountInBeat?.(null, 4);
    this.callbacks.onCursorUpdate?.(null);
    this.updateStatus('idle');
  }

  /**
   * 立即從頭重新播放（供 R 快捷鍵使用）
   */
  public async replay(): Promise<void> {
    if (!this.score) return;
    this.stop();
    await this.play();
  }

  /**
   * 即時調整速度（支援播放途中與獨立節拍器打拍中平滑變速無漂移）
   */
  public setBpm(nextBpm: number): void {
    this.bpm = Math.max(30, Math.min(300, nextBpm));
    if (this.score) {
      Tone.getTransport().bpm.value = getTransportQuarterBpm(
        this.bpm,
        this.score.config.timeSignature
      );
    }
    if (this.standaloneClock && this.standaloneMetronomeActive) {
      this.standaloneClock.frequency.value = this.getStandaloneClickFrequencyHz();
    }
  }

  /**
   * 即時開關樂譜播放音高聲音（播放途中即時生效，關閉時立刻消音且不影響游標與節拍器）
   */
  public setPitchSoundEnabled(enabled: boolean): void {
    this.pitchSoundEnabled = enabled;
    if (!enabled) {
      this.releaseAllInstrumentVoices();
    }
  }

  /**
   * 即時開關正式播放時的節拍器聲音（播放途中即時生效；預備拍提示音不受此開關影響）
   */
  public setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled;
    if (!enabled && this.status === 'playing') {
      this.metronomeSynth?.releaseAll();
    }
  }

  /**
   * 即時開關複拍子（6/8 等）或不規則八分拍號（5/8, 7/8）細分節拍器拍點（播放途中與獨立節拍器皆即時生效；預備拍將於下次開播套用）
   */
  public setSubdivideMetronomeBeat(enabled: boolean): void {
    this.subdivideMetronomeBeat = enabled;
    if (this.standaloneClock && this.standaloneMetronomeActive) {
      const nextFreq = this.getStandaloneClickFrequencyHz();
      if (Math.abs(this.standaloneClock.frequency.value - nextFreq) > 1e-6) {
        this.standaloneClickIndex = 0;
        this.standaloneClock.frequency.value = nextFreq;
      }
    }
  }

  /**
   * 設定是否啟用 1 小節預備拍（將於下次重頭播放時套用）
   */
  public setCountInEnabled(enabled: boolean): void {
    this.countInEnabled = enabled;
  }

  /**
   * 即時開關循環播放（播放途中即時生效，演奏結束時自動從頭再演奏）
   */
  public setLoopEnabled(enabled: boolean): void {
    this.loopEnabled = enabled;
  }

  /**
   * 即時更新 SATB 四聲部靜音／聚焦混音設定（播放途中即時生效）
   */
  public setSatbMixer(mixer: SatbMixerState): void {
    this.satbMixer = {
      mutedParts: { ...mixer.mutedParts },
      focusedPart: mixer.focusedPart,
    };
  }

  /**
   * 釋放所有音訊資源
   */
  public dispose(): void {
    this.stop();
    this.standaloneClock?.dispose();
    this.standaloneClock = null;
    this.lazySamplers.forEach((entry) => {
      if (!entry.failed) {
        try {
          entry.sampler.dispose();
        } catch {
          // 忽略釋放例外
        }
      }
    });
    this.lazySamplers.clear();
    this.synth?.dispose();
    this.filter?.dispose();
    this.metronomeSynth?.dispose();
    this.previewSynth?.dispose();
    this.previewFilter?.dispose();
    this.masterGain?.dispose();
    this.synth = null;
    this.filter = null;
    this.metronomeSynth = null;
    this.previewSynth = null;
    this.previewFilter = null;
    this.masterGain = null;
    this.currentInstrument = null;
  }
}

let sharedPlayer: ScoreAudioPlayer | null = null;

/**
 * 取得瀏覽器端單例 ScoreAudioPlayer
 */
export function getScoreAudioPlayer(): ScoreAudioPlayer {
  if (!sharedPlayer) {
    sharedPlayer = new ScoreAudioPlayer();
  }
  return sharedPlayer;
}
