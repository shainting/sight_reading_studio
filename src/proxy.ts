/**
 * Next.js 16 Proxy（取代舊版 middleware.ts）
 * 負責於請求進入前自動刷新 Supabase Auth Session Cookies；
 * 若本機尚未設定 Supabase 環境變數，updateSession 會直接放行不影響訪客體驗。
 */

import type { NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * 排除靜態檔案、PWA 圖示、Service Worker、Manifest 與音檔，避免對純靜態資源執行 Session 檢查
     */
    '/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|soundfonts/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp3|ogg|wav|m4a|flac)$).*)',
  ],
};
