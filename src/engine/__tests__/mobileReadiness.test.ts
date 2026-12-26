import { describe, expect, it, vi } from 'vitest';
import {
  ScreenWakeLockController,
  type WakeLockSentinelLike,
} from '@/hooks/useWakeLock';
import {
  clampSingleLineMeasureWidths,
  computeSafeCanvasBackingSize,
  MAX_CANVAS_BACKING_AREA,
  MAX_CANVAS_BACKING_DIM,
  MAX_CANVAS_DPR,
  MAX_SINGLELINE_CSS_WIDTH,
  resolveResponsiveMultilineLayout,
} from '../mobileLayout';
import {
  resolveInstrumentSampleConfig,
  resolveSoundfontBaseUrl,
} from '../soundfontConfig';
import manifest from '@/app/manifest';

describe('ScreenWakeLockController 螢幕常亮狀態機', () => {
  it('不支援 Wake Lock API 時靜默降級且不拋錯', async () => {
    const states: boolean[] = [];
    const controller = new ScreenWakeLockController({
      getWakeLock: () => null,
      getVisibilityState: () => 'visible',
      onStateChange: (locked) => states.push(locked),
    });

    expect(controller.isSupported()).toBe(false);
    await expect(controller.setActive(true)).resolves.toBeUndefined();
    await expect(controller.handleVisibilityChange()).resolves.toBeUndefined();
    await expect(controller.setActive(false)).resolves.toBeUndefined();
    expect(controller.isLocked()).toBe(false);
    expect(states.every((s) => s === false)).toBe(true);
  });

  it('支援時於活躍期間請求鎖定、切回前景自動重鎖、結束與卸載時釋放', async () => {
    let visibility: DocumentVisibilityState = 'visible';
    const releaseHandlers: Array<() => void> = [];
    const releaseCalls: number[] = [];

    const createSentinel = (id: number): WakeLockSentinelLike => {
      let released = false;
      return {
        get released() {
          return released;
        },
        release: vi.fn(async () => {
          released = true;
          releaseCalls.push(id);
        }),
        addEventListener: (_type, listener) => {
          releaseHandlers.push(listener);
        },
        removeEventListener: (_type, listener) => {
          const idx = releaseHandlers.indexOf(listener);
          if (idx >= 0) releaseHandlers.splice(idx, 1);
        },
      };
    };

    let nextId = 1;
    const requestMock = vi.fn(async () => createSentinel(nextId++));

    const controller = new ScreenWakeLockController({
      getWakeLock: () => ({ request: requestMock }),
      getVisibilityState: () => visibility,
    });

    expect(controller.isSupported()).toBe(true);

    await controller.setActive(true);
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith('screen');
    expect(controller.isLocked()).toBe(true);

    // 模擬切到背景導致瀏覽器自動釋放 WakeLock
    visibility = 'hidden';
    const currentReleaseHandler = releaseHandlers.pop();
    currentReleaseHandler?.();
    expect(controller.isLocked()).toBe(false);

    // 切回前景且仍在練習中 → 自動重新取得鎖定
    visibility = 'visible';
    await controller.handleVisibilityChange();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(controller.isLocked()).toBe(true);

    // 停止練習 → 釋放鎖定
    await controller.setActive(false);
    expect(controller.isLocked()).toBe(false);
    expect(releaseCalls).toContain(2);
  });

  it('非同步申請鎖定中途即停止練習時，回傳之 Sentinel 會立即釋放避免殘留', async () => {
    let resolveRequest!: (s: WakeLockSentinelLike) => void;
    const releaseSpy = vi.fn(async () => {});

    const controller = new ScreenWakeLockController({
      getWakeLock: () => ({
        request: () =>
          new Promise<WakeLockSentinelLike>((resolve) => {
            resolveRequest = resolve;
          }),
      }),
      getVisibilityState: () => 'visible',
    });

    const pending = controller.setActive(true);
    await controller.setActive(false);

    resolveRequest({
      released: false,
      release: releaseSpy,
    });
    await pending;

    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(controller.isLocked()).toBe(false);
  });
});

describe('行動端響應式排版與 Canvas 記憶體保護（mobileLayout）', () => {
  it('multiline 模式下手機直向（< 640px）顯示每行 2 小節，平板／桌機顯示每行 4 小節', () => {
    // 常見手機直向寬度（360px / 390px / 430px）
    for (const phoneW of [340, 375, 430, 600]) {
      const layout = resolveResponsiveMultilineLayout(phoneW, 100, 48);
      expect(layout.measuresPerRow).toBe(2);
      expect(layout.logicalWidth).toBeGreaterThanOrEqual(480);
    }

    // 平板直向／橫向與桌機（>= 640px）
    for (const wideW of [640, 768, 1024, 1280]) {
      const layout = resolveResponsiveMultilineLayout(wideW, 100, 48);
      expect(layout.measuresPerRow).toBe(4);
      expect(layout.logicalWidth).toBeGreaterThanOrEqual(820);
    }

    // 手機直向手動放大至 160% 時平滑降為每行 1 小節，維持無水平捲軸
    const zoomedPhone = resolveResponsiveMultilineLayout(360, 160, 48);
    expect(zoomedPhone.measuresPerRow).toBe(1);
  });

  it('16 小節高密度長曲目於高解析度手機（DPR 3~4）仍嚴格受限於 DPR<=2 與安全 Canvas 上限內', () => {
    // 模擬 16 小節 4/2 或高密度音符原始寬度高達 9,600 CSS px
    const rawWidths = Array.from({ length: 16 }, (_, idx) => (idx === 0 ? 700 : 600));
    const clamped = clampSingleLineMeasureWidths(rawWidths, 24);
    const totalCssWidth = clamped.reduce((a, b) => a + b, 0) + 48;
    expect(totalCssWidth).toBeLessThanOrEqual(MAX_SINGLELINE_CSS_WIDTH);

    // 即使手機回報 devicePixelRatio = 3 或 4，輸出皆保證不超標變白
    for (const rawDpr of [1, 2, 3, 4]) {
      const safe = computeSafeCanvasBackingSize(totalCssWidth, 420, rawDpr);
      expect(safe.effectiveDpr).toBeLessThanOrEqual(MAX_CANVAS_DPR);
      expect(safe.backingWidth).toBeLessThanOrEqual(MAX_CANVAS_BACKING_DIM);
      expect(safe.backingHeight).toBeLessThanOrEqual(MAX_CANVAS_BACKING_DIM);
      expect(safe.backingWidth * safe.backingHeight).toBeLessThanOrEqual(
        MAX_CANVAS_BACKING_AREA
      );
    }

    // 一般寬度在 DPR = 3 時應恰好鎖在 2
    const normalSafe = computeSafeCanvasBackingSize(1200, 320, 3);
    expect(normalSafe.effectiveDpr).toBe(2);
    expect(normalSafe.backingWidth).toBe(2400);
    expect(normalSafe.backingHeight).toBe(640);
  });
});

describe('音色外部化設定（soundfontConfig）與 PWA Manifest', () => {
  it('未設定 NEXT_PUBLIC_SOUNDFONT_BASE_URL 時回傳 null，設定 R2 或本機路徑時正確組裝按需取樣清單', () => {
    expect(resolveSoundfontBaseUrl('')).toBeNull();
    expect(resolveSoundfontBaseUrl('   ')).toBeNull();
    expect(resolveSoundfontBaseUrl('invalid-url')).toBeNull();
    expect(resolveInstrumentSampleConfig('piano', '')).toBeNull();

    expect(
      resolveSoundfontBaseUrl('https://assets.example.com/soundfonts///')
    ).toBe('https://assets.example.com/soundfonts');
    expect(resolveSoundfontBaseUrl('/soundfonts/')).toBe('/soundfonts');

    const pianoCfg = resolveInstrumentSampleConfig(
      'piano',
      'https://assets.example.com/soundfonts/'
    );
    expect(pianoCfg).not.toBeNull();
    expect(pianoCfg!.baseUrl).toBe('https://assets.example.com/soundfonts/piano/');
    expect(pianoCfg!.urls.C4).toBe('C4.mp3');

    const violinCfg = resolveInstrumentSampleConfig('violin', '/soundfonts');
    expect(violinCfg!.baseUrl).toBe('/soundfonts/violin/');
  });

  it('PWA Manifest 包含 standalone、orientation、主題色與 192/512/maskable/monochrome 圖示', () => {
    const m = manifest();
    expect(m.display).toBe('standalone');
    expect(m.orientation).toBe('any');
    expect(m.theme_color).toBeTruthy();
    expect(m.background_color).toBeTruthy();
    expect(m.short_name).toBeTruthy();

    const icons = m.icons ?? [];
    expect(icons.some((i) => i.sizes === '192x192' && i.purpose === 'any')).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(
      icons.some((i) => i.sizes === '192x192' && i.purpose === 'maskable')
    ).toBe(true);
    expect(
      icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')
    ).toBe(true);
    expect(icons.some((i) => i.purpose === 'monochrome')).toBe(true);
  });
});
