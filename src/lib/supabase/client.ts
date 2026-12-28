'use client';

/**
 * 瀏覽器端 Supabase Client（符合 Next.js App Router + @supabase/ssr 規範）
 * 若環境變數未設定則回傳 null，確保未配置雲端環境時不報錯白屏。
 */

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnv } from './config';

let cachedBrowserClient: SupabaseClient | null | undefined;

export function createBrowserSupabaseClient(): SupabaseClient | null {
  if (typeof window === 'undefined') {
    return null;
  }

  if (cachedBrowserClient !== undefined) {
    return cachedBrowserClient;
  }

  const env = getSupabaseEnv();
  if (!env) {
    cachedBrowserClient = null;
    return null;
  }

  cachedBrowserClient = createBrowserClient(env.url, env.anonKey);
  return cachedBrowserClient;
}
