/**
 * 行動端響應式五線譜排版與長樂譜 Canvas 記憶體保護純函式模組
 * （零 DOM / React 依賴，便於進行邊界窮舉與跨裝置單元測試）
 */

/** 100% 標準縮放下的基準樂譜邏輯寬度（4/4 等一般拍號為 920px） */
export const BASE_SCORE_WIDTH = 920;

/** 單行模式（singleline）總 CSS 寬度安全上限（確保 16 小節長曲目不超出行動端渲染與捲動效能上限） */
export const MAX_SINGLELINE_CSS_WIDTH = 5600;

/** 行動瀏覽器 Canvas 記憶體與像素安全上限 */
export const MAX_CANVAS_DPR = 2;
/** 單邊像素上限（相容全系列 iOS Safari / Android WebGL・2D Canvas GPU 貼圖限制，防高解析度全白） */
export const MAX_CANVAS_BACKING_DIM = 8192;
/** 總像素面積上限（保守低於 iOS Safari 16,777,216 px² 上限，保留餘裕） */
export const MAX_CANVAS_BACKING_AREA = 12_000_000;

export function resolveBaseScoreWidth(unitsPerMeasure: number): number {
  if (unitsPerMeasure > 72) return 1060;
  if (unitsPerMeasure > 60) return 1140;
  if (unitsPerMeasure > 48) return 1060;
  return BASE_SCORE_WIDTH;
}

export interface ResponsiveMultilineLayout {
  readonly measuresPerRow: number;
  readonly logicalWidth: number;
  readonly scaleFactor: number;
}

/**
 * 依據容器寬度、縮放比例與拍號單小節時值長度，動態計算 multiline 模式的每行小節數與邏輯畫布寬度：
 * - 手機直向（有效寬度 < 640px）：一般拍號固定顯示每行 2 小節，並以足夠邏輯寬度透過 SVG viewBox 等比縮放貼齊螢幕
 * - 平板／桌機（有效寬度 >= 640px）：一般拍號顯示每行 4 小節
 * - 手動放大 Zoom（> 100%）時維持無水平捲軸重排，縮小每行小節數讓音符真正放大
 */
export function resolveResponsiveMultilineLayout(
  availableWidth: number,
  zoom: number,
  unitsPerMeasure: number
): ResponsiveMultilineLayout {
  const safeAvailable = Math.max(280, Math.floor(availableWidth));
  const scaleFactor = Math.max(0.5, Math.min(2.0, zoom / 100));
  const baseScoreWidth = resolveBaseScoreWidth(unitsPerMeasure);
  const effectiveWidth = Math.floor(safeAvailable / scaleFactor);

  let measuresPerRow: number;
  if (unitsPerMeasure > 72) {
    measuresPerRow = effectiveWidth >= 640 ? 2 : 1;
  } else if (unitsPerMeasure > 60) {
    if (effectiveWidth >= 880) {
      measuresPerRow = 4;
    } else if (effectiveWidth >= 640) {
      measuresPerRow = 3;
    } else if (effectiveWidth >= 300) {
      measuresPerRow = 2;
    } else {
      measuresPerRow = 1;
    }
  } else if (effectiveWidth >= 640) {
    measuresPerRow = 4;
  } else if (effectiveWidth >= 300) {
    measuresPerRow = 2;
  } else {
    measuresPerRow = 1;
  }

  const exceedsViewport = baseScoreWidth * scaleFactor > safeAvailable;
  let logicalWidth: number;

  if (!exceedsViewport && safeAvailable >= 640) {
    logicalWidth = baseScoreWidth;
  } else if (measuresPerRow === 4) {
    const minLogical = unitsPerMeasure > 48 ? 900 : 820;
    logicalWidth = Math.min(baseScoreWidth, Math.max(effectiveWidth, minLogical));
  } else if (measuresPerRow === 3) {
    const minLogical = unitsPerMeasure > 60 ? 740 : 660;
    logicalWidth = Math.max(effectiveWidth, minLogical);
  } else if (measuresPerRow === 2) {
    const minLogical = unitsPerMeasure > 48 ? 540 : 480;
    logicalWidth = Math.max(effectiveWidth, minLogical);
  } else {
    logicalWidth = Math.max(effectiveWidth, 280);
  }

  return {
    measuresPerRow,
    logicalWidth,
    scaleFactor,
  };
}

/**
 * 保護單行模式（singleline）總寬度不超過 MAX_SINGLELINE_CSS_WIDTH：
 * 若 16 小節高密度或長拍號曲目原始總寬超過上限，等比壓縮各小節寬度並保留第 0 小節譜號區可讀性。
 */
export function clampSingleLineMeasureWidths(
  rawWidths: readonly number[],
  marginX: number,
  maxTotalCssWidth: number = MAX_SINGLELINE_CSS_WIDTH
): number[] {
  if (rawWidths.length === 0) return [];
  const rawSum = rawWidths.reduce((acc, w) => acc + w, 0);
  const maxInnerWidth = Math.max(320, maxTotalCssWidth - marginX * 2);

  if (rawSum <= maxInnerWidth) {
    return [...rawWidths];
  }

  const ratio = maxInnerWidth / rawSum;
  return rawWidths.map((w, idx) => {
    const minW = idx === 0 ? 180 : 140;
    return Math.max(minW, Math.floor(w * ratio));
  });
}

export interface SafeCanvasBackingSize {
  /** 實際套用至 Canvas Backing Store 之等效像素比（保證 <= 2） */
  readonly effectiveDpr: number;
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/**
 * 計算行動端安全之 HTML5 Canvas 內部像素尺寸：
 * 1. 先將 devicePixelRatio 鎖定於 Math.min(rawDpr || 1, 2)
 * 2. 檢查寬、高不超過 MAX_CANVAS_BACKING_DIM（8192px）
 * 3. 檢查總面積不超過 MAX_CANVAS_BACKING_AREA（12,000,000 px²），防止 iOS Safari / 高解析度手機畫布變全白
 */
export function computeSafeCanvasBackingSize(
  cssWidth: number,
  cssHeight: number,
  rawDpr: number
): SafeCanvasBackingSize {
  const safeCssW = Math.max(1, Math.round(cssWidth));
  const safeCssH = Math.max(1, Math.round(cssHeight));
  const clampedBaseDpr = Math.min(
    Math.max(1, Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1),
    MAX_CANVAS_DPR
  );

  let effectiveScale = clampedBaseDpr;

  if (safeCssW * effectiveScale > MAX_CANVAS_BACKING_DIM) {
    effectiveScale = Math.min(effectiveScale, MAX_CANVAS_BACKING_DIM / safeCssW);
  }
  if (safeCssH * effectiveScale > MAX_CANVAS_BACKING_DIM) {
    effectiveScale = Math.min(effectiveScale, MAX_CANVAS_BACKING_DIM / safeCssH);
  }

  const area = safeCssW * safeCssH * effectiveScale * effectiveScale;
  if (area > MAX_CANVAS_BACKING_AREA) {
    effectiveScale = Math.min(
      effectiveScale,
      Math.sqrt(MAX_CANVAS_BACKING_AREA / (safeCssW * safeCssH))
    );
  }

  const backingWidth = Math.max(
    1,
    Math.min(MAX_CANVAS_BACKING_DIM, Math.floor(safeCssW * effectiveScale))
  );
  const backingHeight = Math.max(
    1,
    Math.min(MAX_CANVAS_BACKING_DIM, Math.floor(safeCssH * effectiveScale))
  );

  return {
    effectiveDpr: effectiveScale,
    backingWidth,
    backingHeight,
    scaleX: backingWidth / safeCssW,
    scaleY: backingHeight / safeCssH,
  };
}
