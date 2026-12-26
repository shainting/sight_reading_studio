import { describe, expect, it, vi, beforeEach } from 'vitest';
import { generateScore } from '../generator';

/**
 * 模擬 Tone.js 模組以精準驗證 ScoreAudioPlayer 的 Transport 停止／重啟時序與防重複觸發邏輯：
 * - 完整演奏一輪結束後再次呼叫 play()，不可對已停止的 Transport 重複呼叫 stop()
 * - 若有早於本輪 startTime 的殘留 tick 掃到 0i，必須被攔截且不得影響正式 startTime 的首次觸發
 * - 同一輪同一預備拍點若因任何邊界條件被回呼兩次，必須只發出一次節拍音
 */
const mockState = {
  now: 1.0,
  transportTicks: 0,
  transportState: 'stopped' as 'stopped' | 'started' | 'paused',
  scheduled: [] as Array<{ tickStr: string; cb: (time: number) => void }>,
  stopCalls: [] as Array<{ arg: unknown; stateBeforeStop: string }>,
  startCalls: [] as Array<{ time: number; offset: unknown }>,
  metronomeTriggers: [] as Array<{ note: string; time: number; velocity: number }>,
  samplerInstances: [] as Array<{
    baseUrl: string;
    urls: Record<string, string>;
    triggerCalls: number;
    disposed: boolean;
    triggerLoad: () => void;
  }>,
  standaloneClockInstances: [] as Array<{
    callback: (time: number) => void;
    frequency: { value: number };
    started: boolean;
    stopCount: number;
  }>,
};

vi.mock('tone', () => {
  class MockGain {
    toDestination() {
      return this;
    }
    dispose() {}
  }

  class MockFilter {
    connect() {
      return this;
    }
    dispose() {}
  }

  class MockSynth {}

  class MockPolySynth {
    public maxPolyphony = 4;
    private isMetronome = false;
    constructor(_voice?: unknown, opts?: { volume?: number }) {
      if (opts?.volume === -8) {
        this.isMetronome = true;
      }
    }
    connect() {
      return this;
    }
    releaseAll() {}
    dispose() {}
    triggerAttackRelease(
      note: string | string[],
      _dur: unknown,
      time: number,
      velocity: number
    ) {
      if (this.isMetronome && typeof note === 'string') {
        mockState.metronomeTriggers.push({ note, time, velocity });
      }
    }
  }

  const transport = {
    PPQ: 192,
    get ticks() {
      return mockState.transportTicks;
    },
    bpm: { value: 60 },
    get state() {
      return mockState.transportState;
    },
    cancel: vi.fn(() => {
      mockState.scheduled = [];
    }),
    schedule: vi.fn((cb: (time: number) => void, tickStr: string) => {
      mockState.scheduled.push({ tickStr, cb });
      return mockState.scheduled.length;
    }),
    scheduleOnce: vi.fn((cb: (time: number) => void, tickStr: string) => {
      mockState.scheduled.push({ tickStr, cb });
      return mockState.scheduled.length;
    }),
    start: vi.fn((time: number, offset?: unknown) => {
      mockState.startCalls.push({ time, offset });
      mockState.transportState = 'started';
    }),
    stop: vi.fn((arg?: unknown) => {
      mockState.stopCalls.push({
        arg,
        stateBeforeStop: mockState.transportState,
      });
      mockState.transportState = 'stopped';
    }),
    pause: vi.fn(() => {
      mockState.transportState = 'paused';
    }),
    getTicksAtTime: vi.fn(() => mockState.transportTicks),
  };

  const draw = {
    cancel: vi.fn(),
    schedule: vi.fn((cb: () => void) => {
      cb();
    }),
  };

  class MockClock {
    public frequency: { value: number };
    public started = false;
    public stopCount = 0;
    public callback: (time: number) => void;

    constructor(callback: (time: number) => void, frequency: number) {
      this.callback = callback;
      this.frequency = { value: frequency };
      mockState.standaloneClockInstances.push(this);
    }

    start() {
      this.started = true;
    }

    stop() {
      this.started = false;
      this.stopCount += 1;
    }

    dispose() {
      this.started = false;
    }
  }

  class MockSampler {
    public readonly baseUrl: string;
    public readonly urls: Record<string, string>;
    public triggerCalls = 0;
    public disposed = false;
    private onload?: () => void;

    constructor(opts?: {
      baseUrl?: string;
      urls?: Record<string, string>;
      onload?: () => void;
    }) {
      this.baseUrl = opts?.baseUrl ?? '';
      this.urls = opts?.urls ?? {};
      this.onload = opts?.onload;
      mockState.samplerInstances.push(this);
    }

    public triggerLoad = () => {
      this.onload?.();
    };

    connect() {
      return this;
    }

    releaseAll() {}

    dispose() {
      this.disposed = true;
    }

    triggerAttackRelease() {
      this.triggerCalls += 1;
    }
  }

  return {
    Gain: MockGain,
    Filter: MockFilter,
    Synth: MockSynth,
    PolySynth: MockPolySynth,
    Sampler: MockSampler,
    Clock: MockClock,
    start: vi.fn(async () => {}),
    getContext: () => ({ state: 'running', resume: vi.fn(async () => {}) }),
    getTransport: () => transport,
    getDraw: () => draw,
    now: () => mockState.now,
    immediate: () => mockState.now,
  };
});

import { getTransportQuarterBpm, ScoreAudioPlayer } from '../audioPlayer';

describe('ScoreAudioPlayer 預備拍與重啟時序防護', () => {
  beforeEach(() => {
    mockState.now = 1.0;
    mockState.transportTicks = 0;
    mockState.transportState = 'stopped';
    mockState.scheduled = [];
    mockState.stopCalls = [];
    mockState.startCalls = [];
    mockState.metronomeTriggers = [];
    mockState.samplerInstances = [];
    mockState.standaloneClockInstances = [];
  });

  it('4/4 拍完整演奏一輪結束後再次按播放，不會重複 stop 已停止的 Transport 且預備拍第 1 拍只響一聲', async () => {
    const score = generateScore({
      instrument: 'piano',
      level: 1,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 12345,
    });

    const player = new ScoreAudioPlayer();
    const countInBeats: number[] = [];
    player.setCallbacks({
      onCountInBeat: (beat) => {
        if (beat !== null) countInBeats.push(beat);
      },
    });
    player.loadScore(score, {
      bpm: 120,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      countInEnabled: true,
      loopEnabled: false,
    });

    // 第一輪播放
    await player.play();
    expect(mockState.stopCalls.length).toBe(0);
    expect(mockState.startCalls.length).toBe(1);
    const round1Start = mockState.startCalls[0].time;

    // 觸發第 1 輪預備拍第 1 拍與結尾事件（完整演奏結束）
    const round1Beat1 = mockState.scheduled.find((s) => s.tickStr === '0i');
    expect(round1Beat1).toBeDefined();
    round1Beat1!.cb(round1Start);

    const endTick = `${Math.round(((score.unitsPerMeasure + score.totalUnits) / 12) * 192)}i`;
    const round1End = mockState.scheduled.find((s) => s.tickStr === endTick);
    expect(round1End).toBeDefined();

    mockState.now = 10.0;
    round1End!.cb(10.0);

    // 第一輪自然結束：應剛好停止一次（當時為 started）且狀態進入 ended
    expect(player.getStatus()).toBe('ended');
    expect(mockState.stopCalls.length).toBe(1);
    expect(mockState.stopCalls[0].stateBeforeStop).toBe('started');

    // 模擬使用者 2 秒後再次按「播放」
    mockState.now = 12.0;
    mockState.metronomeTriggers = [];
    countInBeats.length = 0;

    await player.play();

    // 關鍵驗證 1：Transport 已是 stopped，不可再次呼叫 transport.stop() 避免觸發 Tone.js TickSource 刪除舊 stopped 漏洞
    expect(mockState.stopCalls.length).toBe(1);
    expect(mockState.startCalls.length).toBe(2);

    const round2Start = mockState.startCalls[1].time;
    const round2Beat1 = mockState.scheduled.find((s) => s.tickStr === '0i');
    expect(round2Beat1).toBeDefined();

    // 關鍵驗證 2：即使有殘留 tick 在 startTime 之前偷跑（例如 now = 12.0 < round2Start），必須完全攔截且不消耗鎖
    round2Beat1!.cb(12.0);
    expect(mockState.metronomeTriggers.length).toBe(0);

    // 關鍵驗證 3：到了正式 startTime 應精確發聲 1 次；即使同事件再被異常呼叫第二次也不可連響兩聲
    round2Beat1!.cb(round2Start);
    round2Beat1!.cb(round2Start + 0.01);
    expect(mockState.metronomeTriggers.length).toBe(1);
    expect(mockState.metronomeTriggers[0].note).toBe('C6');
    expect(countInBeats).toEqual([1]);
  });

  it('演奏途中按重播（replay）時，只會立即停止一次並於新 startTime 精確觸發預備拍第 1 拍一次', async () => {
    const score = generateScore({
      instrument: 'piano',
      level: 1,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 54321,
    });

    const player = new ScoreAudioPlayer();
    player.loadScore(score, {
      bpm: 120,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      countInEnabled: true,
      loopEnabled: false,
    });

    await player.play();
    expect(mockState.stopCalls.length).toBe(0);

    // 播放中途按下重播
    mockState.now = 2.5;
    mockState.metronomeTriggers = [];
    await player.replay();

    // replay() 內 stop() 停止一次（當下為 started），隨後的 play() 不應再重複呼叫 stop()
    expect(mockState.stopCalls.length).toBe(1);
    expect(mockState.stopCalls[0].stateBeforeStop).toBe('started');
    expect(mockState.stopCalls[0].arg).toBe(2.5);

    const replayStart = mockState.startCalls[1].time;
    expect(replayStart).toBeGreaterThan(2.5);

    const beat1 = mockState.scheduled.find((s) => s.tickStr === '0i');
    expect(beat1).toBeDefined();

    // 早於 replayStart 的殘留 tick 不發聲，正式 replayStart 恰好發聲 1 次
    beat1!.cb(2.5);
    expect(mockState.metronomeTriggers.length).toBe(0);
    beat1!.cb(replayStart);
    expect(mockState.metronomeTriggers.length).toBe(1);
  });

  it('獨立節拍器按鈕可啟動打拍並支援最高 300 BPM 變速，按下開始播放（play）時會立即自動停止', async () => {
    const score = generateScore({
      instrument: 'piano',
      level: 1,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 99999,
    });

    const player = new ScoreAudioPlayer();
    const activeHistory: boolean[] = [];
    player.setCallbacks({
      onStandaloneMetronomeChange: (active) => activeHistory.push(active),
    });
    player.loadScore(score, {
      bpm: 120,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      countInEnabled: true,
      loopEnabled: false,
    });

    // 1. 按下節拍器按鈕啟動獨立打拍
    const started = await player.toggleStandaloneMetronome();
    expect(started).toBe(true);
    expect(player.isStandaloneMetronomeRunning()).toBe(true);
    expect(activeHistory).toEqual([true]);
    expect(mockState.standaloneClockInstances.length).toBe(1);

    const clock = mockState.standaloneClockInstances[0];
    expect(clock.started).toBe(true);
    expect(clock.frequency.value).toBeCloseTo(2, 5); // 120 BPM = 2 Hz

    // 模擬敲出前兩拍（強拍 C6、弱拍 G5）
    clock.callback(1.02);
    clock.callback(1.52);
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual(['C6', 'G5']);

    // 2. 調高至 300 BPM，獨立節拍器頻率應即時跟隨為 5 Hz
    player.setBpm(300);
    expect(clock.frequency.value).toBeCloseTo(5, 5);

    // 3. 按下開始鍵（play）時，必須立即自動停止獨立節拍器聲音
    await player.play();
    expect(player.isStandaloneMetronomeRunning()).toBe(false);
    expect(clock.started).toBe(false);
    expect(activeHistory).toEqual([true, false]);

    // 即使殘留 callback 觸發也不可再出聲
    mockState.metronomeTriggers = [];
    clock.callback(2.0);
    expect(mockState.metronomeTriggers.length).toBe(0);
  });

  it('6/8 複拍子可切換「細分節拍器拍點」：影響預備拍拍數、正式演奏拍點與獨立節拍器頻率', async () => {
    const score = generateScore({
      instrument: 'piano',
      level: 2,
      timeSignature: '6/8',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 6868,
    });

    const player = new ScoreAudioPlayer();
    const countInLog: Array<{ beat: number; total: number }> = [];
    player.setCallbacks({
      onCountInBeat: (beat, total) => {
        if (beat !== null) countInLog.push({ beat, total });
      },
    });
    player.loadScore(score, {
      bpm: 60, // ♩. = 60 => 每秒 1 個附點大拍、3 個八分細分拍
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      subdivideMetronomeBeat: true,
      countInEnabled: true,
      loopEnabled: false,
    });

    // 1. 獨立節拍器：細分開啟 = 3 Hz（重音 0, 3）；關閉細分即時變為 1 Hz（重音 0）
    await player.toggleStandaloneMetronome();
    const clock = mockState.standaloneClockInstances[0];
    expect(clock.frequency.value).toBeCloseTo(3, 5);

    for (let i = 0; i < 6; i += 1) {
      clock.callback(1.0 + i * 0.33);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'G5',
      'C6',
      'G5',
      'G5',
    ]);

    mockState.metronomeTriggers = [];
    player.setSubdivideMetronomeBeat(false);
    expect(clock.frequency.value).toBeCloseTo(1, 5);
    clock.callback(3.0);
    clock.callback(4.0);
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual(['C6', 'G5']);

    // 2. 關閉細分後開播：6/8 僅有兩大拍，故給予 2 小節（共 4 大拍）預備拍（0i, 288i, 576i, 864i）
    mockState.metronomeTriggers = [];
    mockState.now = 5.0;
    await player.play();

    const startTime = mockState.startCalls[0].time;
    const countInBeat1 = mockState.scheduled.find((s) => s.tickStr === '0i');
    const countInBeat2 = mockState.scheduled.find((s) => s.tickStr === '288i');
    const countInBeat3 = mockState.scheduled.find((s) => s.tickStr === '576i');
    const countInBeat4 = mockState.scheduled.find((s) => s.tickStr === '864i');
    // 預備拍第 2 個八分音符位置（96i）不應存在預備拍事件
    const countInSub = mockState.scheduled.find((s) => s.tickStr === '96i');
    expect(countInBeat1).toBeDefined();
    expect(countInBeat2).toBeDefined();
    expect(countInBeat3).toBeDefined();
    expect(countInBeat4).toBeDefined();
    expect(countInSub).toBeUndefined();

    countInBeat1!.cb(startTime);
    countInBeat2!.cb(startTime + 1.0);
    countInBeat3!.cb(startTime + 2.0);
    countInBeat4!.cb(startTime + 3.0);
    expect(countInLog).toEqual([
      { beat: 1, total: 4 },
      { beat: 2, total: 4 },
      { beat: 3, total: 4 },
      { beat: 4, total: 4 },
    ]);
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'C6',
      'G5',
    ]);

    // 正式演奏第 1 小節從 2 小節預備拍之後（72 units = 1152i）開始，每八分音符間隔 96i；未細分時僅 1152i (C6) 與 1440i (G5) 發聲
    mockState.metronomeTriggers = [];
    const m1Ticks = ['1152i', '1248i', '1344i', '1440i', '1536i', '1632i'];
    for (let i = 0; i < m1Ticks.length; i += 1) {
      const ev = mockState.scheduled.find((s) => s.tickStr === m1Ticks[i]);
      ev?.cb(startTime + 4.0 + i * 0.33);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual(['C6', 'G5']);

    // 播放中途即時開啟細分：第 2 小節（1728i 起）立刻改為 6 響（C6, G5, G5, C6, G5, G5）
    mockState.metronomeTriggers = [];
    player.setSubdivideMetronomeBeat(true);
    const m2Ticks = ['1728i', '1824i', '1920i', '2016i', '2112i', '2208i'];
    for (let i = 0; i < m2Ticks.length; i += 1) {
      const ev = mockState.scheduled.find((s) => s.tickStr === m2Ticks[i]);
      ev?.cb(startTime + 6.0 + i * 0.33);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'G5',
      'C6',
      'G5',
      'G5',
    ]);
  });

  it('2/4 拍（兩大拍）自動給予 2 小節共 4 拍預備拍，並於 2 小節後準時進入第 1 小節', async () => {
    const score = generateScore({
      instrument: 'piano',
      level: 1,
      timeSignature: '2/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 2424,
    });

    const player = new ScoreAudioPlayer();
    const countInLog: Array<{ beat: number; total: number }> = [];
    player.setCallbacks({
      onCountInBeat: (beat, total) => {
        if (beat !== null) countInLog.push({ beat, total });
      },
    });
    player.loadScore(score, {
      bpm: 120,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      countInEnabled: true,
      loopEnabled: false,
    });

    await player.play();
    const startTime = mockState.startCalls[0].time;

    // 2/4 兩小節預備拍：4 拍分別位於 0i, 192i, 384i, 576i（每小節 2 拍：C6, G5, C6, G5）
    const beatTicks = ['0i', '192i', '384i', '576i'];
    for (let i = 0; i < beatTicks.length; i += 1) {
      const ev = mockState.scheduled.find((s) => s.tickStr === beatTicks[i]);
      expect(ev).toBeDefined();
      ev!.cb(startTime + i * 0.5);
    }

    expect(countInLog).toEqual([
      { beat: 1, total: 4 },
      { beat: 2, total: 4 },
      { beat: 3, total: 4 },
      { beat: 4, total: 4 },
    ]);
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'C6',
      'G5',
    ]);

    // 結束時間點應為 (2 小節預備拍 + 4 小節樂譜) * 24 units = 144 units = 2304i
    const endEvent = mockState.scheduled.find((s) => s.tickStr === '2304i');
    expect(endEvent).toBeDefined();
  });

  it('7/8 與 5/8 採 ♩=BPM 速度基準、2 小節預備拍，並支援不等長拍群大拍 vs 八分細分節拍器切換', async () => {
    // 1. 速度基準驗證：7/8 與 5/8 以 ♩=BPM（12 units）計算，80 BPM 下每八分 0.375s、7/8 每小節 2.625s
    expect(getTransportQuarterBpm(80, '7/8')).toBe(80);
    expect(getTransportQuarterBpm(80, '5/8')).toBe(80);
    expect((42 / 12) * (60 / getTransportQuarterBpm(80, '7/8'))).toBeCloseTo(2.625, 5);
    expect((6 / 12) * (60 / getTransportQuarterBpm(80, '7/8'))).toBeCloseTo(0.375, 5);

    const baseScore = generateScore({
      instrument: 'piano',
      level: 2,
      timeSignature: '7/8',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 7878,
    });
    // 鎖定 3+2+2 分組以精確驗證不等長大拍 [0, 18, 30] units
    const score = { ...baseScore, beatGrouping: [3, 2, 2] as const };

    const player = new ScoreAudioPlayer();
    const countInLog: Array<{ beat: number; total: number }> = [];
    const beatAnchorsInM1: number[] = [];
    player.setCallbacks({
      onCountInBeat: (beat, total) => {
        if (beat !== null) countInLog.push({ beat, total });
      },
      onCursorUpdate: (c) => {
        if (c && !c.isStandby && c.measureIndex === 0 && c.isBeatAnchor) {
          beatAnchorsInM1.push(c.unitInMeasure);
        }
      },
    });
    player.loadScore(score, {
      bpm: 80,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      subdivideMetronomeBeat: false,
      countInEnabled: true,
      loopEnabled: false,
    });

    // 2. 獨立節拍器（Tone.Clock）：恆為八分音符頻率 (80/60)*2 = 2.6667 Hz；未細分僅於 0, 3, 5 格發聲（C6, G5, G5）
    await player.toggleStandaloneMetronome();
    const clock = mockState.standaloneClockInstances[0];
    expect(clock.frequency.value).toBeCloseTo((80 / 60) * 2, 5);

    for (let i = 0; i < 7; i += 1) {
      clock.callback(1.0 + i * 0.375);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual(['C6', 'G5', 'G5']);

    // 切換為開啟細分：維持八分頻率不變，7 個八分音符皆發聲，於 0, 3, 5 格給重音 C6
    mockState.metronomeTriggers = [];
    player.setSubdivideMetronomeBeat(true);
    expect(clock.frequency.value).toBeCloseTo((80 / 60) * 2, 5);
    for (let i = 0; i < 7; i += 1) {
      clock.callback(4.0 + i * 0.375);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'G5',
      'C6',
      'G5',
      'C6',
      'G5',
    ]);

    // 3. 切回未細分後開播：2 小節預備拍共 6 響，位於 [0, 18, 30, 42, 60, 72] units -> [0i, 288i, 480i, 672i, 960i, 1152i]
    player.setSubdivideMetronomeBeat(false);
    mockState.metronomeTriggers = [];
    mockState.now = 8.0;
    await player.play();

    const startTime = mockState.startCalls[0].time;
    const expectedCountInTicks = ['0i', '288i', '480i', '672i', '960i', '1152i'];
    for (let i = 0; i < expectedCountInTicks.length; i += 1) {
      const ev = mockState.scheduled.find((s) => s.tickStr === expectedCountInTicks[i]);
      expect(ev).toBeDefined();
      ev!.cb(startTime + i * 0.75);
    }
    // 第 2 個八分音符位置（96i）不應有預備拍
    expect(mockState.scheduled.find((s) => s.tickStr === '96i')).toBeUndefined();

    expect(countInLog).toEqual([
      { beat: 1, total: 6 },
      { beat: 2, total: 6 },
      { beat: 3, total: 6 },
      { beat: 4, total: 6 },
      { beat: 5, total: 6 },
      { beat: 6, total: 6 },
    ]);
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'G5',
      'C6',
      'G5',
      'G5',
    ]);

    // 4. 驗證 getContinuousGlobalUnit() 2 小節預備拍偏移（84 units = 1344i）
    mockState.transportTicks = 0;
    expect(player.getContinuousGlobalUnit()).toBeCloseTo(-84, 5);
    mockState.transportTicks = 1344;
    expect(player.getContinuousGlobalUnit()).toBeCloseTo(0, 5);

    // 5. 正式演奏第 1 小節（84 units = 1344i 起，每八分 96i）：未細分僅 0, 3, 5 格發聲（C6, G5, G5）
    mockState.metronomeTriggers = [];
    const m1StartTick = 1344;
    for (let i = 0; i < 7; i += 1) {
      const tickStr = `${m1StartTick + i * 96}i`;
      for (const ev of mockState.scheduled.filter((s) => s.tickStr === tickStr)) {
        ev.cb(startTime + 5.25 + i * 0.375);
      }
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual(['C6', 'G5', 'G5']);
    // 驗證每拍定格大拍錨點精準對應 3+2+2（0, 18, 30 units），而非 +12 切割
    expect(beatAnchorsInM1).toEqual([0, 18, 30]);

    // 6. 播放中途開啟細分：第 2 小節（126 units = 2016i 起）立即改為 7 響且拍群起點給重音
    mockState.metronomeTriggers = [];
    player.setSubdivideMetronomeBeat(true);
    const m2StartTick = 2016;
    for (let i = 0; i < 7; i += 1) {
      const tickStr = `${m2StartTick + i * 96}i`;
      const metroEv = mockState.scheduled.find((s) => s.tickStr === tickStr);
      metroEv?.cb(startTime + 8.0 + i * 0.375);
    }
    expect(mockState.metronomeTriggers.map((t) => t.note)).toEqual([
      'C6',
      'G5',
      'G5',
      'C6',
      'G5',
      'C6',
      'G5',
    ]);
  });

  it('錄音模式下於第 1 小節第 1 拍與樂譜結尾觸發精準音訊時間戳回呼，且單輪結束不循環重播', async () => {
    const score = generateScore({
      instrument: 'vocal_solo',
      vocalPart: 'soprano',
      level: 1,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 4444,
    });

    const player = new ScoreAudioPlayer();
    const startAudioTimes: number[] = [];
    const endAudioTimes: number[] = [];
    let completedCount = 0;

    player.setCallbacks({
      onScoreStartAudioTime: (t) => startAudioTimes.push(t),
      onScoreEndAudioTime: (t) => endAudioTimes.push(t),
      onComplete: () => {
        completedCount += 1;
      },
    });

    player.loadScore(score, {
      bpm: 120,
      pitchSoundEnabled: true,
      metronomeEnabled: true,
      countInEnabled: true,
      loopEnabled: true, // 即使勾選循環播放，錄音模式也應單輪結束
    });
    player.setRecordingMode(true);

    await player.play();
    const startTime = mockState.startCalls[0].time;

    // 4/4 預備拍 1 小節 = 48 units = 768i；觸發 768i 應精準回報第 1 拍音訊時間戳
    const m1Events = mockState.scheduled.filter((s) => s.tickStr === '768i');
    expect(m1Events.length).toBeGreaterThan(0);
    for (const ev of m1Events) {
      ev.cb(startTime + 2.0);
    }
    expect(startAudioTimes).toEqual([startTime + 2.0]);

    // 樂譜結尾 = (48 + 4 * 48) = 240 units = 3840i
    const endEvents = mockState.scheduled.filter((s) => s.tickStr === '3840i');
    expect(endEvents.length).toBeGreaterThan(0);
    mockState.now = startTime + 10.0;
    for (const ev of endEvents) {
      ev.cb(startTime + 10.0);
    }

    expect(endAudioTimes).toEqual([startTime + 10.0]);
    expect(completedCount).toBe(1);
    expect(player.getStatus()).toBe('ended');
    // 不可因 loopEnabled 觸發第二次 start()
    expect(mockState.startCalls.length).toBe(1);
  });

  it('設定 NEXT_PUBLIC_SOUNDFONT_BASE_URL 時按樂器按需載入 Sampler，未設定時維持預設合成器零請求', async () => {
    const prevEnv = process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL;
    try {
      // 1. 未設定時不建立任何外部 Sampler
      delete process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL;
      const pianoScore = generateScore({
        instrument: 'piano',
        level: 1,
        timeSignature: '4/4',
        keySignature: 'C',
        mode: 'major',
        measureCount: 4,
        seed: 7001,
      });
      const playerA = new ScoreAudioPlayer();
      playerA.loadScore(pianoScore);
      await playerA.play();
      expect(mockState.samplerInstances.length).toBe(0);
      playerA.dispose();

      // 2. 設定 R2 公開網址時，僅按需載入當前樂器（piano），切換至 violin 時才載入 violin
      process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL =
        'https://assets.example.com/soundfonts/';
      const playerB = new ScoreAudioPlayer();
      playerB.loadScore(pianoScore);
      await playerB.play();
      expect(mockState.samplerInstances.length).toBe(1);
      expect(mockState.samplerInstances[0].baseUrl).toBe(
        'https://assets.example.com/soundfonts/piano/'
      );

      // 重複播放同樂器不重複建立 Sampler
      await playerB.replay();
      expect(mockState.samplerInstances.length).toBe(1);

      // 切換至小提琴才按需載入 violin Sampler
      const violinScore = generateScore({
        instrument: 'violin',
        level: 1,
        timeSignature: '4/4',
        keySignature: 'C',
        mode: 'major',
        measureCount: 4,
        seed: 7002,
      });
      playerB.loadScore(violinScore);
      await playerB.play();
      expect(mockState.samplerInstances.length).toBe(2);
      expect(mockState.samplerInstances[1].baseUrl).toBe(
        'https://assets.example.com/soundfonts/violin/'
      );

      playerB.dispose();
      expect(mockState.samplerInstances[0].disposed).toBe(true);
      expect(mockState.samplerInstances[1].disposed).toBe(true);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL;
      } else {
        process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL = prevEnv;
      }
    }
  });
});
