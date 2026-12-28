/**
 * Supabase Auth PKCE Callback Route Handler（/auth/callback）
 * 處理 Google OAuth 與 Email Magic Link 登入回呼：
 * 1. 使用 code 交換 Session Cookie
 * 2. 驗證 next 參數為合法站內相對路徑（防止 Open Redirect）並導回原頁面
 */

import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';

function sanitizeRedirectPath(rawNext: string | null): string {
  if (!rawNext) return '/';
  const trimmed = rawNext.trim();
  // 僅允許以單一 '/' 開頭之同源相對路徑，禁止 '//evil.com' 或外部協議
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  return trimmed;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const nextPath = sanitizeRedirectPath(searchParams.get('next'));

  const buildRedirectUrl = (path: string): string => {
    const forwardedHost = request.headers.get('x-forwarded-host');
    const isLocalEnv = process.env.NODE_ENV === 'development';
    if (!isLocalEnv && forwardedHost) {
      const forwardedProto = request.headers.get('x-forwarded-proto') ?? 'https';
      return `${forwardedProto}://${forwardedHost}${path}`;
    }
    return `${origin}${path}`;
  };

  if (code) {
    const supabase = await createServerSupabaseClient();
    if (supabase) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(buildRedirectUrl(nextPath));
      }
    }
  }

  // 若交換失敗或未設定環境變數，安全導回原頁面並附帶輕量提示旗標
  const fallbackUrl = new URL(buildRedirectUrl(nextPath));
  fallbackUrl.searchParams.set('auth_error', 'callback_failed');
  return NextResponse.redirect(fallbackUrl.toString());
}
