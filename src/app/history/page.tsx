import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { HistoryDashboard } from '@/components/HistoryDashboard';

export const metadata: Metadata = {
  title: '練習歷程與弱項診斷 · SightRead Studio',
  description:
    '檢視個人連續練習天數、視唱評分進步趨勢、音準與節拍弱項診斷，並可一鍵重練歷史題目。',
};

export default function HistoryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs font-semibold text-slate-500">
          載入練習歷程中…
        </div>
      }
    >
      <HistoryDashboard />
    </Suspense>
  );
}
