'use client';

/**
 * 主頁面入口
 * 1. 依據 Zustand 狀態於「首頁主控台（HomeDashboard）」、「設定精靈（ConfigWizard）」與「練習介面（PracticeStudio）」之間切換。
 * 2. 透過 <Suspense> 包裹 ShareUrlHydrator 讀取分享／重練連結參數（符合 Next.js 16 cacheComponents 規範），
 *    無論已登入或訪客皆可直接還原完全相同的設定與樂譜。
 */

import React, { Suspense, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { decodeShareParams } from '@/engine/shareCodec';
import { usePracticeStore } from '@/store/usePracticeStore';
import { HomeDashboard } from '@/components/HomeDashboard';
import { ConfigWizard } from '@/components/ConfigWizard';
import { PracticeStudio } from '@/components/PracticeStudio';

function ShareUrlHydrator() {
  const searchParams = useSearchParams();
  const loadExerciseFromParams = usePracticeStore(
    (s) => s.loadExerciseFromParams
  );
  const lastHandledQueryRef = useRef<string | null>(null);

  useEffect(() => {
    const queryStr = searchParams.toString();
    if (!queryStr || queryStr === lastHandledQueryRef.current) return;

    const decoded = decodeShareParams(searchParams);
    if (!decoded) return;

    lastHandledQueryRef.current = queryStr;
    loadExerciseFromParams(decoded);
  }, [searchParams, loadExerciseFromParams]);

  return null;
}

export default function HomePage() {
  const view = usePracticeStore((s) => s.view);
  const currentScore = usePracticeStore((s) => s.currentScore);
  const hydrateSavedBpm = usePracticeStore((s) => s.hydrateSavedBpm);
  const hydrateLocalRecentExercises = usePracticeStore(
    (s) => s.hydrateLocalRecentExercises
  );

  // 於瀏覽器掛載後還原本機速度設定與最近練習紀錄（若為分享連結則由 ShareUrlHydrator 覆寫）
  useEffect(() => {
    hydrateLocalRecentExercises();
    const hasShareSeed =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('s');
    if (!hasShareSeed) {
      hydrateSavedBpm();
    }
  }, [hydrateSavedBpm, hydrateLocalRecentExercises]);

  return (
    <main className="relative flex-1 bg-slate-50">
      <Suspense fallback={null}>
        <ShareUrlHydrator />
      </Suspense>
      {view === 'studio' && currentScore ? (
        <PracticeStudio />
      ) : view === 'wizard' ? (
        <ConfigWizard />
      ) : (
        <HomeDashboard />
      )}
    </main>
  );
}
