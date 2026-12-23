'use client';

/**
 * 給起音專用音樂向量圖示集
 * - TuningForkIcon：45° 斜向震動中的音叉（含柄端圓球、雙叉臂與兩側同心震動聲波）
 * - TunerModeIcon：5 種給起音模式的直覺樂理向量圖示（開場首音／主音／主和弦分解／主和弦柱式／分解＋柱式）
 */

import React from 'react';
import type { TunerHintType } from '@/engine/types';

export interface IconProps {
  className?: string;
}

/**
 * 震動中的音叉（45° 斜向右上，左下圓形柄尾＋雙叉臂＋兩側雙道震動聲波弧線）
 */
export function TuningForkIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <g transform="rotate(45 12 12)">
        {/* 音叉 U 形雙臂 */}
        <path d="M9.4 4.2v6.9c0 1.85 1.15 3.1 2.6 3.1s2.6-1.25 2.6-3.1V4.2" />
        {/* 音叉柄身與圓形柄尾 */}
        <path d="M12 14.2v4.3" />
        <circle cx="12" cy="19.8" r="1.25" fill="currentColor" />
        {/* 左側雙道同心震動波紋 */}
        <path d="M6.3 6.2c-.85 1.25-.85 3.25 0 4.5" strokeWidth={1.7} />
        <path d="M3.9 4.7c-1.3 2.05-1.3 5.45 0 7.5" strokeWidth={1.6} />
        {/* 右側雙道同心震動波紋 */}
        <path d="M17.7 6.2c.85 1.25.85 3.25 0 4.5" strokeWidth={1.7} />
        <path d="M20.1 4.7c1.3 2.05 1.3 5.45 0 7.5" strokeWidth={1.6} />
      </g>
    </svg>
  );
}

/**
 * 經典機械節拍器圖示（平頂梯形外框＋底部水平基線＋向左上方伸出的擺桿）
 */
export function MetronomeIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {/* 梯形機身外框 */}
      <path d="M9.2 4h5.6l4.4 16H4.8L9.2 4z" />
      {/* 內部底座水平分隔線 */}
      <path d="M6.1 15.2h11.8" />
      {/* 由底座中央向左上方斜伸出機身外的節拍擺桿 */}
      <path d="M12 15.2L5.2 8.2" strokeWidth={2.1} />
    </svg>
  );
}

/**
 * 二分音符向量圖示（供 2/2, 3/2, 4/2 速度標記使用，避免 Windows 字型缺字方框）
 */
export function HalfNoteIcon({ className = 'h-3.5 w-2.5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 12 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <ellipse
        cx="4.8"
        cy="15.2"
        rx="3.3"
        ry="2.3"
        transform="rotate(-20 4.8 15.2)"
      />
      <path d="M7.8 14.5V2.2" />
    </svg>
  );
}

/**
 * 依據給起音模式渲染對應的專屬樂理圖示
 */
export function TunerModeIcon({
  mode,
  className = 'h-4 w-4',
}: {
  mode: TunerHintType;
  className?: string;
}) {
  switch (mode) {
    case 'opening_pitch':
      // 開場首音：左側起始小節線 + 緊鄰首顆四分音符
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={className}
        >
          {/* 開場起始雙線感豎線 */}
          <path d="M5 4.5v15" strokeWidth={2.2} />
          {/* 第一顆音符：實心橢圓符頭 + 符桿 + 起音小符旗 */}
          <ellipse
            cx="12.6"
            cy="16.4"
            rx="3.1"
            ry="2.3"
            transform="rotate(-18 12.6 16.4)"
            fill="currentColor"
            stroke="none"
          />
          <path d="M15.2 15.8V5.5l3.6 1.8" />
        </svg>
      );

    case 'tonic':
      // 主音：居中飽滿單音符 + 底部主音根基線
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={className}
        >
          <ellipse
            cx="10.8"
            cy="15.3"
            rx="3.3"
            ry="2.4"
            transform="rotate(-18 10.8 15.3)"
            fill="currentColor"
            stroke="none"
          />
          <path d="M13.6 14.7V4.5" />
          {/* 底部根音基準錨線 */}
          <path d="M5.5 20h13" strokeWidth={1.8} />
        </svg>
      );

    case 'tonic_broken':
      // 主和弦分解：左下 → 中 → 右上 階梯上行三音分解（附連音梁）
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={className}
        >
          {/* 三顆上行階梯符頭 */}
          <ellipse
            cx="5.4"
            cy="18.2"
            rx="2.3"
            ry="1.75"
            transform="rotate(-18 5.4 18.2)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="11.2"
            cy="14.6"
            rx="2.3"
            ry="1.75"
            transform="rotate(-18 11.2 14.6)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="17.0"
            cy="11.0"
            rx="2.3"
            ry="1.75"
            transform="rotate(-18 17.0 11.0)"
            fill="currentColor"
            stroke="none"
          />
          {/* 三根符桿與向上傾斜的連音符梁 */}
          <path d="M7.4 17.7V9.8" />
          <path d="M13.2 14.1V6.8" />
          <path d="M19.0 10.5V3.8" />
          <path d="M7.4 9.8L19.0 3.8" strokeWidth={2.3} />
        </svg>
      );

    case 'tonic_block':
      // 主和弦柱式：三顆同縱軸垂直堆疊符頭 + 共用直符桿
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={className}
        >
          <ellipse
            cx="10.2"
            cy="18.6"
            rx="2.9"
            ry="2.0"
            transform="rotate(-15 10.2 18.6)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="10.2"
            cy="13.8"
            rx="2.9"
            ry="2.0"
            transform="rotate(-15 10.2 13.8)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="10.2"
            cy="9.0"
            rx="2.9"
            ry="2.0"
            transform="rotate(-15 10.2 9.0)"
            fill="currentColor"
            stroke="none"
          />
          <path d="M12.9 18.4V4.2" />
        </svg>
      );

    case 'tonic_arpeggio_block':
    default:
      // 分解＋柱式：左半斜向上行三音（分解）＋ 右半垂直三疊柱式和弦（柱式）
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={className}
        >
          {/* 左側：三顆上行分解音符 + 斜梁 */}
          <circle cx="4.2" cy="18.4" r="1.65" fill="currentColor" stroke="none" />
          <circle cx="7.4" cy="14.6" r="1.65" fill="currentColor" stroke="none" />
          <circle cx="10.6" cy="10.8" r="1.65" fill="currentColor" stroke="none" />
          <path d="M5.6 17.8V11.2L12.0 5.4v5.2" strokeWidth={1.55} />
          {/* 右側：三顆垂直堆疊柱式和弦 + 直符桿 */}
          <ellipse
            cx="17.3"
            cy="18.4"
            rx="2.2"
            ry="1.6"
            transform="rotate(-15 17.3 18.4)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="17.3"
            cy="14.4"
            rx="2.2"
            ry="1.6"
            transform="rotate(-15 17.3 14.4)"
            fill="currentColor"
            stroke="none"
          />
          <ellipse
            cx="17.3"
            cy="10.4"
            rx="2.2"
            ry="1.6"
            transform="rotate(-15 17.3 10.4)"
            fill="currentColor"
            stroke="none"
          />
          <path d="M19.3 18.2V5.0" strokeWidth={1.8} />
        </svg>
      );
  }
}
