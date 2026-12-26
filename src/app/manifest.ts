import type { MetadataRoute } from 'next';

/**
 * Web App Manifest（Next.js App Router 自動輸出 /manifest.webmanifest）
 * 支援行動裝置加入主畫面（PWA Standalone 模式）與後續 Android TWA / Bubblewrap 封裝。
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SightRead Studio · 演算法即時視奏與視唱練習',
    short_name: 'SightRead',
    description:
      '即時生成符合樂理與可演奏性的五線譜視奏與視唱自動評分練習系統，支援鋼琴、弦樂、聲樂單聲部與 SATB 四部合唱。',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#4f46e5',
    background_color: '#f8fafc',
    lang: 'zh-Hant',
    categories: ['music', 'education'],
    icons: [
      {
        src: '/icons/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-monochrome.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'monochrome',
      },
    ],
  };
}
