/**
 * SightRead Studio 輕量 PWA Service Worker
 * 設計原則：
 * 1. 僅快取基本 App Shell（頁面導覽失敗回退、PWA 圖示、Manifest 與 _next/static 靜態資源）
 * 2. 嚴格不攔截、不修改、不破壞以下請求：
 *    - Web Worker / SharedWorker（如 pitchWorker）
 *    - Blob / Data URL（如 AudioWorklet 內嵌模組）
 *    - 音訊與影音串流、Range 請求、.mp3 / .ogg / .wav / .m4a / .flac 資源
 *    - 任何 /api/* 路由與非同源請求（含 Cloudflare R2 外部 Soundfonts）
 *    - Next.js RSC 請求與開發環境 HMR 連線
 */

const CACHE_VERSION = 'v1';
const APP_SHELL_CACHE = `sightread-app-shell-${CACHE_VERSION}`;

const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/icon-maskable-192x192.png',
  '/icons/icon-maskable-512x512.png',
  '/icons/icon-monochrome.svg',
  '/icons/icon.svg',
];

const AUDIO_OR_MEDIA_EXT_RE = /\.(mp3|ogg|wav|m4a|flac|aac|webm|opus)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith('sightread-app-shell-') &&
                key !== APP_SHELL_CACHE
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/**
 * 判斷此請求是否必須完全放行交由瀏覽器原生網路處理（絕不可由 SW 攔截）
 */
function shouldBypassServiceWorker(request, url) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.origin !== self.location.origin) return true;

  // 嚴禁攔截 API、Auth Callback 與個人練習歷程頁面
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/history')
  ) {
    return true;
  }

  // 嚴禁攔截 Web Worker 與 SharedWorker
  if (
    request.destination === 'worker' ||
    request.destination === 'sharedworker' ||
    /worker/i.test(url.pathname)
  ) {
    return true;
  }

  // 嚴禁攔截音訊／影音串流與 Range 請求
  if (
    request.destination === 'audio' ||
    request.destination === 'video' ||
    request.headers.has('range') ||
    url.pathname.startsWith('/soundfonts/') ||
    AUDIO_OR_MEDIA_EXT_RE.test(url.pathname)
  ) {
    return true;
  }

  // 嚴禁攔截 Next.js App Router RSC 導覽負載與 HMR
  if (
    request.headers.get('RSC') === '1' ||
    url.searchParams.has('_rsc') ||
    url.pathname.startsWith('/_next/webpack-hmr')
  ) {
    return true;
  }

  return false;
}

function isCacheableStaticAsset(url) {
  return (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icons/') ||
    (url.pathname.startsWith('/_next/static/') && !/worker/i.test(url.pathname))
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassServiceWorker(request, url)) {
    return;
  }

  // 1. 頁面導覽：採 Network-First，網路失敗時才回退快取 App Shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches
              .open(APP_SHELL_CACHE)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match('/'))
        )
    );
    return;
  }

  // 2. 明確白名單內之基本靜態 App Shell（圖示、Manifest、_next/static 非 Worker 資源）：Cache-First
  if (isCacheableStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches
              .open(APP_SHELL_CACHE)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
