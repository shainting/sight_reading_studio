import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BPM_STORAGE_KEY,
  clampBpm,
  DEFAULT_BPM,
  loadSavedBpm,
  MAX_BPM,
  MIN_BPM,
  usePracticeStore,
} from '../usePracticeStore';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('usePracticeStore 速度（BPM）預設值與持久化', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const localStorage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
    usePracticeStore.setState({ bpm: DEFAULT_BPM });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error 還原測試前 node 環境無 window 之狀態
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('系統預設速度為 60 BPM，無儲存紀錄時載入亦為 60 BPM', () => {
    expect(DEFAULT_BPM).toBe(60);
    expect(usePracticeStore.getState().bpm).toBe(60);
    expect(loadSavedBpm()).toBe(60);

    usePracticeStore.getState().hydrateSavedBpm();
    expect(usePracticeStore.getState().bpm).toBe(60);
  });

  it('調整速度會正確限制於合法區間並儲存至 localStorage，重載時可還原上次數值', () => {
    usePracticeStore.getState().setBpm(93);
    expect(usePracticeStore.getState().bpm).toBe(93);
    expect(window.localStorage.getItem(BPM_STORAGE_KEY)).toBe('93');

    // 模擬重新開啟頁面：先回到預設 60，再由 hydrateSavedBpm 還原
    usePracticeStore.setState({ bpm: DEFAULT_BPM });
    usePracticeStore.getState().hydrateSavedBpm();
    expect(usePracticeStore.getState().bpm).toBe(93);

    // 邊界限制檢查（允許最高至 300 BPM）
    expect(MAX_BPM).toBe(300);
    usePracticeStore.getState().setBpm(300);
    expect(usePracticeStore.getState().bpm).toBe(300);
    usePracticeStore.getState().setBpm(10);
    expect(usePracticeStore.getState().bpm).toBe(MIN_BPM);
    usePracticeStore.getState().setBpm(999);
    expect(usePracticeStore.getState().bpm).toBe(MAX_BPM);
    expect(clampBpm(Number.NaN)).toBe(DEFAULT_BPM);
  });

  it('切換難度等級（Level 1 ～ Level 8）不會覆寫使用者設定的速度', () => {
    usePracticeStore.getState().setBpm(77);
    for (const level of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      usePracticeStore.getState().updateConfig({ level });
      expect(usePracticeStore.getState().bpm).toBe(77);
    }
  });

  it('localStorage 內容損毀或非數字時會安全退回預設 60 BPM', () => {
    window.localStorage.setItem(BPM_STORAGE_KEY, 'not-a-number');
    expect(loadSavedBpm()).toBe(60);
    usePracticeStore.getState().hydrateSavedBpm();
    expect(usePracticeStore.getState().bpm).toBe(60);
  });

  it('拍號與調號 Multi-Select 多選池會嚴格從已選項目抽題，並支援相同 Seed 重現', () => {
    const store = usePracticeStore.getState();

    // 開啟拍號多選，僅勾選 3/4 與 6/8
    store.setTimeSigMultiSelect(true);
    store.toggleTimeSig('3/4');
    store.toggleTimeSig('6/8');
    expect(usePracticeStore.getState().timeSigRandom).toBe(false);
    expect(usePracticeStore.getState().selectedTimeSigs).toEqual(['3/4', '6/8']);

    // 開啟調號多選，混選 G 大調與 C 小調（Eb 調號基底之小調），偏好和聲小調
    store.setKeyMultiSelect(true);
    store.setMinorModePreference('harmonic_minor');
    store.toggleKeyChoice('G:major');
    store.toggleKeyChoice('Eb:minor');
    expect(usePracticeStore.getState().keyRandomScope).toBeNull();
    expect(usePracticeStore.getState().selectedKeyIds).toEqual([
      'G:major',
      'Eb:minor',
    ]);

    // 連續生成 20 題，每題皆須落於多選池內
    for (let i = 0; i < 20; i += 1) {
      const score = usePracticeStore.getState().generateNextScore();
      expect(['3/4', '6/8']).toContain(score.config.timeSignature);
      const pair = `${score.resolvedKey}:${score.resolvedMode}`;
      expect(['G:major', 'Eb:harmonic_minor']).toContain(pair);
    }

    // 相同 seed 必須產出 100% 一致的拍號、調性與樂譜
    const s1 = usePracticeStore.getState().startPractice('multi-pool-seed');
    const s2 = usePracticeStore.getState().startPractice('multi-pool-seed');
    expect(s1).toEqual(s2);

    // 關閉 Multi-Select 會自動縮回單一選項
    usePracticeStore.getState().setTimeSigMultiSelect(false);
    usePracticeStore.getState().setKeyMultiSelect(false);
    expect(usePracticeStore.getState().selectedTimeSigs).toEqual(['3/4']);
    expect(usePracticeStore.getState().selectedKeyIds).toEqual(['G:major']);
  });

  it('音高聲音、節拍器聲音、細分節拍器拍點（預設關閉）與循環播放開關具備正確預設值並可獨立切換', () => {
    const store = usePracticeStore.getState();
    expect(store.pitchSoundEnabled).toBe(true);
    expect(store.metronomeEnabled).toBe(true);
    expect(store.subdivideMetronomeBeat).toBe(false);
    expect(store.loopEnabled).toBe(false);

    store.setPitchSoundEnabled(false);
    store.setMetronomeEnabled(false);
    store.setSubdivideMetronomeBeat(true);
    store.setLoopEnabled(true);
    expect(usePracticeStore.getState().pitchSoundEnabled).toBe(false);
    expect(usePracticeStore.getState().metronomeEnabled).toBe(false);
    expect(usePracticeStore.getState().subdivideMetronomeBeat).toBe(true);
    expect(usePracticeStore.getState().loopEnabled).toBe(true);

    store.setPitchSoundEnabled(true);
    store.setMetronomeEnabled(true);
    store.setSubdivideMetronomeBeat(false);
    store.setLoopEnabled(false);
  });

  it('顯示小節數開關預設為開啟並可即時切換', () => {
    const store = usePracticeStore.getState();
    expect(store.showMeasureNumbers).toBe(true);

    store.setShowMeasureNumbers(false);
    expect(usePracticeStore.getState().showMeasureNumbers).toBe(false);

    store.setShowMeasureNumbers(true);
    expect(usePracticeStore.getState().showMeasureNumbers).toBe(true);
  });
});
