'use client';

/**
 * 全站認證狀態 Context Provider（Guest-First 架構）
 * - 未設定 Supabase 環境變數時自動維持訪客模式，不發送任何請求、不報錯。
 * - 已設定環境變數時自動訂閱 Supabase Auth Session 變更，並統一管理 AuthModal 開關。
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { User } from '@supabase/supabase-js';
import { createBrowserSupabaseClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { AuthModal } from './AuthModal';

export interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isConfigured: boolean;
  isAuthModalOpen: boolean;
  openAuthModal: (reason?: string) => void;
  closeAuthModal: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isSupabaseConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(configured);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [modalReason, setModalReason] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) return;
    const supabase = createBrowserSupabaseClient();
    if (!supabase) return;

    let active = true;

    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!active) return;
        setUser(data.user ?? null);
        setIsLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setIsLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setIsLoading(false);
      if (session?.user) {
        setIsAuthModalOpen(false);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [configured]);

  const openAuthModal = useCallback((reason?: string) => {
    setModalReason(reason ?? null);
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
  }, []);

  const signOut = useCallback(async () => {
    const supabase = createBrowserSupabaseClient();
    if (!supabase) return;
    await supabase.auth.signOut();
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isConfigured: configured,
      isAuthModalOpen,
      openAuthModal,
      closeAuthModal,
      signOut,
    }),
    [user, isLoading, configured, isAuthModalOpen, openAuthModal, closeAuthModal, signOut]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <AuthModal
        isOpen={isAuthModalOpen}
        reason={modalReason}
        isConfigured={configured}
        onClose={closeAuthModal}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    return {
      user: null,
      isLoading: false,
      isConfigured: false,
      isAuthModalOpen: false,
      openAuthModal: () => {},
      closeAuthModal: () => {},
      signOut: async () => {},
    };
  }
  return ctx;
}
