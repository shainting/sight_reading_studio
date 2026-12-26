'use client';

/**
 * 螢幕常亮 Hook（Screen Wake Lock API）
 * 職責：
 * 1. 於播放預備拍、一般練習播放、視唱錄音或錄音回放期間自動鎖定螢幕避免休眠
 * 2. 監聽 visibilitychange 事件，頁面切回前景且仍處於練習狀態時自動重新取得鎖定
 * 3. 若裝置／瀏覽器不支援 Wake Lock API 或當下拒絕請求（如低電量模式），一律靜默降級不報錯
 * 4. 結束練習、停止錄音或元件卸載時徹底釋放鎖定，避免競態殘留
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface WakeLockSentinelLike {
  readonly released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

export interface WakeLockLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

export interface WakeLockControllerDeps {
  getWakeLock: () => WakeLockLike | null;
  getVisibilityState: () => DocumentVisibilityState;
  onStateChange?: (locked: boolean) => void;
}

/**
 * 可獨立測試之 Screen Wake Lock 狀態機控制器（零 React 相依）
 */
export class ScreenWakeLockController {
  private sentinel: WakeLockSentinelLike | null = null;
  private desiredActive = false;
  private requestToken = 0;
  private disposed = false;
  private readonly deps: WakeLockControllerDeps;

  private readonly handleSentinelRelease = () => {
    this.sentinel = null;
    this.deps.onStateChange?.(false);
  };

  constructor(deps: WakeLockControllerDeps) {
    this.deps = deps;
  }

  public isSupported(): boolean {
    const wl = this.deps.getWakeLock();
    return Boolean(wl && typeof wl.request === 'function');
  }

  public isLocked(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  public async setActive(active: boolean): Promise<void> {
    if (this.disposed) return;
    this.desiredActive = active;

    if (!active) {
      this.requestToken += 1;
      await this.releaseCurrent();
      return;
    }

    if (this.isLocked()) return;
    if (this.deps.getVisibilityState() !== 'visible') return;
    await this.requestLock();
  }

  /**
   * 對應 document visibilitychange 事件：
   * 頁面重新回到前景且目前仍應維持螢幕常亮時，自動重新申請鎖定
   */
  public async handleVisibilityChange(): Promise<void> {
    if (this.disposed) return;
    if (
      this.deps.getVisibilityState() === 'visible' &&
      this.desiredActive &&
      !this.isLocked()
    ) {
      await this.requestLock();
    }
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    this.desiredActive = false;
    this.requestToken += 1;
    await this.releaseCurrent();
  }

  private async requestLock(): Promise<void> {
    const wl = this.deps.getWakeLock();
    if (!wl || typeof wl.request !== 'function') return;

    const myToken = ++this.requestToken;
    try {
      const sentinel = await wl.request('screen');

      // 若等待期間已取消鎖定、元件卸載或已被更新的請求取代，立即釋放避免殘留
      if (this.disposed || !this.desiredActive || myToken !== this.requestToken) {
        try {
          await sentinel.release();
        } catch {
          // 靜默降級
        }
        return;
      }

      if (this.sentinel && this.sentinel !== sentinel) {
        await this.releaseCurrent();
      }

      this.sentinel = sentinel;
      sentinel.addEventListener?.('release', this.handleSentinelRelease);
      this.deps.onStateChange?.(true);
    } catch {
      // 瀏覽器拒絕（例如低電量、非活躍分頁或權限限制）時靜默降級不報錯
      this.deps.onStateChange?.(false);
    }
  }

  private async releaseCurrent(): Promise<void> {
    const current = this.sentinel;
    this.sentinel = null;
    if (!current) {
      this.deps.onStateChange?.(false);
      return;
    }

    try {
      current.removeEventListener?.('release', this.handleSentinelRelease);
      if (!current.released) {
        await current.release();
      }
    } catch {
      // 忽略重複釋放或瀏覽器已自動釋放之例外
    } finally {
      this.deps.onStateChange?.(false);
    }
  }
}

function getBrowserWakeLock(): WakeLockLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { wakeLock?: WakeLockLike };
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
    return null;
  }
  return nav.wakeLock;
}

function getBrowserVisibilityState(): DocumentVisibilityState {
  if (typeof document === 'undefined') return 'visible';
  return document.visibilityState;
}

function subscribeNoop(): () => void {
  return () => undefined;
}

function getClientWakeLockSupported(): boolean {
  return getBrowserWakeLock() !== null;
}

function getServerWakeLockSupported(): boolean {
  return false;
}

export interface UseWakeLockResult {
  isLocked: boolean;
  isSupported: boolean;
}

/**
 * 練習／播放／錄音期間防止行動裝置螢幕休眠之 React Hook
 * @param active 是否應保持螢幕常亮（true 請求鎖定、false 釋放鎖定）
 */
export function useWakeLock(active: boolean): UseWakeLockResult {
  const [isLocked, setIsLocked] = useState(false);
  const isSupported = useSyncExternalStore(
    subscribeNoop,
    getClientWakeLockSupported,
    getServerWakeLockSupported
  );
  const controllerRef = useRef<ScreenWakeLockController | null>(null);

  useEffect(() => {
    const controller = new ScreenWakeLockController({
      getWakeLock: getBrowserWakeLock,
      getVisibilityState: getBrowserVisibilityState,
      onStateChange: (locked) => setIsLocked(locked),
    });
    controllerRef.current = controller;

    const onVisibilityChange = () => {
      void controller.handleVisibilityChange();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      controllerRef.current = null;
      void controller.dispose();
    };
  }, []);

  useEffect(() => {
    void controllerRef.current?.setActive(active);
  }, [active]);

  return { isLocked, isSupported };
}
