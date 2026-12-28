'use client';

/**
 * 輕量選配式登入彈窗（Google OAuth + Email Magic Link）
 * - 遵守 Guest-First 原則：未登入完全可正常練習；本機未設定 Supabase 環境變數時友善說明，絕不報錯白屏。
 */

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Loader2,
  Mail,
  Sparkles,
  X,
} from 'lucide-react';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';

export interface AuthModalProps {
  isOpen: boolean;
  reason?: string | null;
  isConfigured: boolean;
  onClose: () => void;
}

function buildCallbackRedirectUrl(): string {
  const origin = window.location.origin;
  const currentNext = `${window.location.pathname}${window.location.search}`;
  return `${origin}/auth/callback?next=${encodeURIComponent(currentNext || '/')}`;
}

export function AuthModal({
  isOpen,
  reason,
  isConfigured,
  onClose,
}: AuthModalProps) {
  const [email, setEmail] = useState('');
  const [isOAuthLoading, setIsOAuthLoading] = useState(false);
  const [isMagicLinkLoading, setIsMagicLinkLoading] = useState(false);
  const [magicLinkSentTo, setMagicLinkSentTo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      setErrorMsg('目前環境尚未設定 Supabase 雲端同步金鑰。');
      return;
    }

    setErrorMsg(null);
    setIsOAuthLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: buildCallbackRedirectUrl(),
        },
      });
      if (error) {
        setErrorMsg(error.message || '無法啟動 Google 登入，請稍後再試。');
        setIsOAuthLoading(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '無法啟動 Google 登入，請稍後再試。'
      );
      setIsOAuthLoading(false);
    }
  };

  const handleMagicLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setErrorMsg('請輸入有效的電子郵件地址。');
      return;
    }

    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      setErrorMsg('目前環境尚未設定 Supabase 雲端同步金鑰。');
      return;
    }

    setErrorMsg(null);
    setIsMagicLinkLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          emailRedirectTo: buildCallbackRedirectUrl(),
        },
      });
      if (error) {
        setErrorMsg(error.message || '寄送登入連結失敗，請確認信箱或稍後重試。');
      } else {
        setMagicLinkSentTo(trimmed);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '寄送登入連結失敗，請稍後重試。'
      );
    } finally {
      setIsMagicLinkLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      data-testid="auth-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <button
          type="button"
          aria-label="關閉登入視窗"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>

        {/* 標題與雲端同步價值說明 */}
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Cloud className="h-5 w-5" />
          </span>
          <div>
            <h2
              id="auth-modal-title"
              className="text-base font-extrabold text-slate-900"
            >
              登入以同步練習紀錄
            </h2>
            <p className="text-xs text-slate-500">
              {reason || '自動累積連續練習天數、弱項診斷與個人常用設定組'}
            </p>
          </div>
        </div>

        {/* 隱私與輕量資料承諾 */}
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5 text-[11px] leading-relaxed text-indigo-900">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
          <span>
            僅同步題目參數、Seed 與評分摘要，<strong>絕不上傳您的錄音音檔</strong>；不登入也能完整使用所有視奏與評分功能。
          </span>
        </div>

        {!isConfigured ? (
          <div
            data-testid="auth-not-configured-notice"
            className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900"
          >
            <p className="font-bold">目前為本機離線訪客模式</p>
            <p className="mt-1">
              尚未偵測到 <code className="rounded bg-amber-100 px-1 font-mono">NEXT_PUBLIC_SUPABASE_URL</code>{' '}
              與 <code className="rounded bg-amber-100 px-1 font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>
              。請於 <code className="rounded bg-amber-100 px-1 font-mono">.env.local</code>{' '}
              填入 Supabase 連線資訊後重新啟動即可啟用登入與雲端同步。
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 w-full rounded-lg bg-slate-900 py-2 text-xs font-bold text-white transition-colors hover:bg-slate-800"
            >
              繼續以訪客身分練習
            </button>
          </div>
        ) : magicLinkSentTo ? (
          <div
            data-testid="magic-link-sent-state"
            className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-center"
          >
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
            <h3 className="mt-2 text-sm font-bold text-emerald-950">
              已寄出免密碼登入連結
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-emerald-800">
              請至 <strong className="font-mono">{magicLinkSentTo}</strong>{' '}
              點擊信中登入連結，完成後將自動導回目前頁面。
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMagicLinkSentTo(null);
                  setErrorMsg(null);
                }}
                className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
              >
                改用其他信箱
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
              >
                先繼續練習
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Google OAuth 一鍵登入 */}
            <button
              type="button"
              disabled={isOAuthLoading || isMagicLinkLoading}
              data-testid="auth-google-btn"
              onClick={() => void handleGoogleSignIn()}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isOAuthLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
              )}
              <span>使用 Google 帳號繼續</span>
            </button>

            <div className="relative flex items-center py-0.5">
              <div className="flex-1 border-t border-slate-200" />
              <span className="px-3 text-[11px] font-semibold text-slate-400">
                或使用免密碼信箱連結
              </span>
              <div className="flex-1 border-t border-slate-200" />
            </div>

            {/* Email Magic Link */}
            <form onSubmit={(e) => void handleMagicLinkSubmit(e)} className="space-y-3">
              <div>
                <label
                  htmlFor="auth-magic-email"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  電子郵件（Email Magic Link）
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="auth-magic-email"
                    data-testid="auth-email-input"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isOAuthLoading || isMagicLinkLoading}
                data-testid="auth-magic-link-submit"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isMagicLinkLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="h-4 w-4" />
                )}
                <span>寄送免密碼登入連結</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
