/**
 * Supabase Session Cookie 刷新輔助函式（由 Next.js 16 src/proxy.ts 呼叫）
 * 若環境變數尚未設定則直接放行，零網路請求、零錯誤。
 */

import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseEnv } from './config';

export async function updateSession(
  request: NextRequest
): Promise<NextResponse> {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const env = getSupabaseEnv();
  if (!env) {
    return supabaseResponse;
  }

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // 重要：不可在 createServerClient 與 getUser() 之間插入額外邏輯，確保過期 Access Token 自動刷新
  try {
    await supabase.auth.getUser();
  } catch {
    // 網路暫時異常時保持訪客可用性，不阻斷頁面回應
  }

  return supabaseResponse;
}
