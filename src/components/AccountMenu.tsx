'use client';

/**
 * 頂部導覽列帳號狀態區元件（共用於設定精靈、練習工具列與歷程頁面）
 * - 未登入：顯示「登入以同步紀錄」按鈕（窄螢幕自動精簡為「登入」）
 * - 已登入：顯示使用者名稱／頭像選單（含「練習歷程」與「登出」）
 */

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  ChevronDown,
  LogIn,
  LogOut,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from './AuthProvider';

export interface AccountMenuProps {
  /** 是否以緊湊尺寸呈現（用於練習工具列避免佔用過多水平空間） */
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
        className="h-8 w-20 animate-pulse rounded-lg bg-slate-100"
      />
    );
  }

  if (!user) {
    return (
      <button
        type="button"
        data-testid="account-login-button"
        onClick={() => openAuthModal()}
        title="登入以同步練習紀錄與常用設定"
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 font-semibold text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100/80 ${
          compact ? 'px-2 text-xs sm:px-2.5' : 'px-3 text-xs'
        }`}
      >
        <LogIn className="h-3.5 w-3.5 shrink-0" />
        <span className={compact ? 'hidden md:inline' : 'hidden sm:inline'}>
          登入以同步紀錄
        </span>
        <span className={compact ? 'inline md:hidden' : 'inline sm:hidden'}>
          登入
        </span>
      </button>
    );
  }

  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const displayName =
    (typeof metadata.full_name === 'string' && metadata.full_name.trim()) ||
    (typeof metadata.name === 'string' && metadata.name.trim()) ||
    user.email?.split('@')[0] ||
    '使用者';
  const avatarUrl =
    typeof metadata.avatar_url === 'string' && metadata.avatar_url.startsWith('http')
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
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 sm:px-2"
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={displayName}
            referrerPolicy="no-referrer"
            className="h-5 w-5 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-extrabold text-white">
            {initial || <UserIcon className="h-3 w-3" />}
          </span>
        )}
        <span
          className={`max-w-[96px] truncate ${compact ? 'hidden lg:inline' : 'hidden sm:inline'}`}
        >
          {displayName}
        </span>
        <ChevronDown
          className={`h-3 w-3 text-slate-400 transition-transform ${
            menuOpen ? 'rotate-180 text-indigo-600' : ''
          }`}
        />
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
