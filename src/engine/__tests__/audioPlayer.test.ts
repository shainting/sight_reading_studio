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
  transportState: 'stopped' as 'stopped' | 'started' | 'paused',
  scheduled: [] as Array<{ tickStr: string; cb: (time: number) => void }>,
  stopCalls: [] as Array<{ arg: unknown; stateBeforeStop: string }>,
  startCalls: [] as Array<{ time: number; offset: unknown }>,
  metronomeTriggers: [] as Array<{ note: string; time: number; velocity: number }>,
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
    ticks: 0,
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
    getTicksAtTime: vi.fn(() => 0),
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

  return {
    Gain: MockGain,
    Filter: MockFilter,
    Synth: MockSynth,
    PolySynth: MockPolySynth,
    Clock: MockClock,
    start: vi.fn(async () => {}),
    getContext: () => ({ state: 'running', resume: vi.fn(async () => {}) }),
    getTransport: () => transport,
    getDraw: () => draw,
    now: () => mockState.now,
    immediate: () => mockState.now,
  };
});

import { ScoreAudioPlayer } from '../audioPlayer';

describe('ScoreAudioPlayer 預備拍與重啟時序防護', () => {
  beforeEach(() => {
    mockState.now = 1.0;
    mockState.transportState = 'stopped';
    mockState.scheduled = [];
    mockState.stopCalls = [];
    mockState.startCalls = [];
    mockState.metronomeTriggers = [];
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
});
