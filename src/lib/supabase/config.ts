/**
 * Supabase 環境變數讀取與 Guest-First 防呆守衛
 * 未設定環境變數時不會拋錯，所有 Supabase Client 會安全回傳 null，確保訪客模式 100% 正常運作。
 */

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
}

/**
 * 讀取 Supabase 公開環境變數（同時相容標準 ANON_KEY 與新版 PUBLISHABLE_KEY 命名）
 */
export function getSupabaseEnv(): SupabaseEnvConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  )?.trim();

  if (!url || !anonKey) {
    return null;
  }

  return { url, anonKey };
}

/**
 * 判斷目前執行環境是否已啟用 Supabase 雲端同步與驗證
 */
export function isSupabaseConfigured(): boolean {
  return getSupabaseEnv() !== null;
}
