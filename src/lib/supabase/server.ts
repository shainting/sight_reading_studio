/**
 * 伺服器端 Supabase Client（供 Route Handler 與 Server Component 使用）
 * 若環境變數未設定則回傳 null，維持 Guest-First 安全降級。
 */

import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { getSupabaseEnv } from './config';

export async function createServerSupabaseClient(): Promise<SupabaseClient | null> {
  const env = getSupabaseEnv();
  if (!env) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // 在唯讀 Server Component 呼叫時會由 src/proxy.ts 負責刷新 Session Cookie
        }
      },
    },
  });
}
