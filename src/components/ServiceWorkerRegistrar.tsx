'use client';

/**
 * 輕量 Service Worker 註冊元件
 * - 僅於正式環境（NODE_ENV === 'production'）且位於安全連線（HTTPS / localhost）時註冊 /sw.js
 * - 開發環境不註冊並主動清除舊 SW，避免干擾 Next.js Turbopack HMR 熱重載
 */

import { useEffect } from 'react';

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }

    if (process.env.NODE_ENV !== 'production') {
      // 開發模式若先前曾於同埠測試過正式版 SW，主動註銷以確保開發體驗乾淨
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((reg) => {
            if (reg.active?.scriptURL.endsWith('/sw.js')) {
              void reg.unregister();
            }
          });
        })
        .catch(() => undefined);
      return;
    }

    if (!window.isSecureContext) {
      return;
    }

    const register = () => {
      void navigator.serviceWorker
        .register('/sw.js', {
          scope: '/',
          updateViaCache: 'none',
        })
        .catch(() => {
          // 靜默降級：不因個別瀏覽器限制中斷正常使用
        });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
      return () => window.removeEventListener('load', register);
    }
  }, []);

  return null;
}
