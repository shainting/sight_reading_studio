'use client';

/**
 * 頂部導覽列右上角帳號狀態區元件（固定顯示於首頁、設定精靈、練習工具列與歷程頁面）
 * - 已登入：固定顯示使用者名稱 ＋ 圓形頭貼（無頭貼時顯示首字母圓形頭像）
 * - 未登入：固定顯示「訪客」＋ 空的圓形預設頭像，點擊展開登入選單
 */

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  LogIn,
  LogOut,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from './AuthProvider';

export interface AccountMenuProps {
  /** 練習工具列等窄空間可使用緊湊模式 */
  compact?: boolean;
}

export function AccountMenu({ compact = false }: AccountMenuProps) {
  const { user, isLoading, openAuthModal, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  if (isLoading) {
    return (
      <div
        aria-hidden="true"
        className="flex shrink-0 items-center gap-2"
      >
        <span className="h-4 w-12 animate-pulse rounded bg-slate-100" />
        <span className="h-8 w-8 animate-pulse rounded-full bg-slate-100" />
      </div>
    );
  }

  // 未登入狀態：固定顯示「訪客」＋ 空的圓形頭像
  if (!user) {
    return (
      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          data-testid="account-login-button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((prev) => !prev)}
          title="訪客模式（點擊登入以同步練習紀錄）"
          className="inline-flex items-center gap-2 rounded-full py-0.5 pr-0.5 pl-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
        >
          <span
            data-testid="account-display-name"
            className={compact ? 'hidden sm:inline' : 'inline'}
          >
            訪客
          </span>
          <span
            data-testid="account-empty-avatar"
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-slate-100 text-slate-400"
          >
            <UserIcon className="h-4 w-4" />
          </span>
        </button>

        {menuOpen && (
          <div
            role="menu"
            data-testid="account-guest-dropdown"
            className="absolute right-0 top-full z-50 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
          >
            <div className="border-b border-slate-100 px-2.5 py-2">
              <div className="text-xs font-bold text-slate-900">訪客模式</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                登入後可雲端同步練習紀錄與已儲存設定
              </div>
            </div>

            <div className="mt-1 flex flex-col gap-0.5">
              <button
                type="button"
                role="menuitem"
                data-testid="account-menu-signin-btn"
                onClick={() => {
                  setMenuOpen(false);
                  openAuthModal();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-bold text-indigo-700 transition-colors hover:bg-indigo-50"
              >
                <LogIn className="h-4 w-4 text-indigo-600" />
                <span>登入以同步紀錄</span>
              </button>

              <Link
                href="/history"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <BarChart3 className="h-4 w-4 text-slate-400" />
                <span>練習歷程與弱項診斷</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 已登入狀態：固定顯示使用者名稱 ＋ 圓形頭貼
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const displayName =
    (typeof metadata.full_name === 'string' && metadata.full_name.trim()) ||
    (typeof metadata.name === 'string' && metadata.name.trim()) ||
    user.email?.split('@')[0] ||
    '使用者';
  const avatarUrl =
    typeof metadata.avatar_url === 'string' &&
    metadata.avatar_url.startsWith('http')
      ? metadata.avatar_url
      : null;
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="account-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 rounded-full py-0.5 pr-0.5 pl-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
      >
        <span
          data-testid="account-display-name"
          className={`max-w-[120px] truncate ${
            compact ? 'hidden sm:inline' : 'inline'
          }`}
        >
          {displayName}
        </span>
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={displayName}
            referrerPolicy="no-referrer"
            className="h-8 w-8 shrink-0 rounded-full border border-slate-200 object-cover"
          />
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-extrabold text-white shadow-2xs">
            {initial || <UserIcon className="h-4 w-4" />}
          </span>
        )}
      </button>

      {menuOpen && (
        <div
          role="menu"
          data-testid="account-menu-dropdown"
          className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5"
        >
          <div className="border-b border-slate-100 px-2.5 py-2">
            <div className="truncate text-xs font-bold text-slate-900">
              {displayName}
            </div>
            {user.email && (
              <div className="truncate text-[11px] text-slate-500">
                {user.email}
              </div>
            )}
          </div>

          <div className="mt-1 flex flex-col gap-0.5">
            <Link
              href="/history"
              role="menuitem"
              data-testid="account-menu-history-link"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-indigo-50 hover:text-indigo-700"
            >
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              <span>練習歷程與弱項診斷</span>
            </Link>

            <button
              type="button"
              role="menuitem"
              data-testid="account-menu-signout-btn"
              onClick={() => {
                setMenuOpen(false);
                void signOut();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50"
            >
              <LogOut className="h-4 w-4" />
              <span>登出</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
