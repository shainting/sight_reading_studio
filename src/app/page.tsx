'use client';

/**
 * 主頁面入口
 * 依據 Zustand 狀態於「設定精靈（ConfigWizard）」與「練習介面（PracticeStudio）」之間切換。
 */

import React, { useEffect } from 'react';
import { usePracticeStore } from '@/store/usePracticeStore';
import { ConfigWizard } from '@/components/ConfigWizard';
import { PracticeStudio } from '@/components/PracticeStudio';

export default function HomePage() {
  const view = usePracticeStore((s) => s.view);
  const currentScore = usePracticeStore((s) => s.currentScore);
  const hydrateSavedBpm = usePracticeStore((s) => s.hydrateSavedBpm);

  // 於瀏覽器掛載後還原使用者上次輸入之速度設定（無儲存紀錄時維持預設 60 BPM）
  useEffect(() => {
    hydrateSavedBpm();
  }, [hydrateSavedBpm]);

  return (
    <main className="relative flex-1 bg-slate-50">
      {view === 'studio' && currentScore ? <PracticeStudio /> : <ConfigWizard />}
    </main>
  );
}
