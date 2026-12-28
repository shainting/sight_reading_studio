'use client';

/**
 * 設定精靈元件（Sight Reading Factory 風格四步橫向導覽介面）
 * 頂部固定四步驟分頁條：樂器（Instrument）→ 等級（Level）→ 拍號（Time Signature）→ 調號（Key Signature）→ 開始／選擇模式
 * 每一步驟皆須明確點擊「下一步」／「開始練習」按鈕前進，支援拍號與調號 Multi-Select 多選抽題池、以及即時 VexFlow 等級音域與節奏視覺預覽。
 */

import React, { useState } from 'react';
import {
  Award,
  Check,
  ChevronLeft,
  Mic,
  Music,
  Piano,
  Play,
  SlidersHorizontal,
  Timer,
  Users,
} from 'lucide-react';
import {
  DIFFICULTY_LEVELS,
  INSTRUMENTS,
  KEY_SIGNATURES,
  TIME_SIGNATURE_IDS,
  VOCAL_PART_IDS,
  VOCAL_PARTS,
} from '@/engine/musicTheory';
import type {
  DifficultyLevel,
  InstrumentId,
  MeasureCount,
  TenorClefChoice,
  VocalPartId,
} from '@/engine/types';
import {
  ALL_KEY_CHOICES,
  ALL_MAJOR_KEY_CHOICES,
  ALL_MINOR_KEY_CHOICES,
  getSuggestedKeyChoices,
  parseKeyChoiceId,
  usePracticeStore,
  type KeyChoiceItem,
  type KeyFilterTab,
  type MinorModePreference,
} from '@/store/usePracticeStore';
import { getScoreAudioPlayer } from '@/engine/audioPlayer';
import { LevelPreviewPanel } from './LevelPreviewPanel';
import { AccountMenu } from './AccountMenu';
import { SavedPresetsBar } from './SavedPresetsBar';

type InstrumentCategory = 'keyboard' | 'strings' | 'voice';

const MEASURE_OPTIONS: readonly MeasureCount[] = [4, 8, 16];

function getCategoryOfInstrument(inst: InstrumentId): InstrumentCategory {
  if (inst === 'piano') return 'keyboard';
  if (inst === 'violin' || inst === 'cello') return 'strings';
  return 'voice';
}

function getInstrumentDisplayName(
  inst: InstrumentId,
  vocalPart: VocalPartId,
  tenorClef: TenorClefChoice = 'bass'
): string {
  if (inst === 'vocal_solo') {
    if (vocalPart === 'tenor') {
      return `${VOCAL_PARTS.tenor.name}（${tenorClef === 'treble' ? '高音譜號' : '低音譜號'}）`;
    }
    return VOCAL_PARTS[vocalPart].name;
  }
  return INSTRUMENTS[inst].name;
}

function formatKeyChoiceLabel(item: KeyChoiceItem): string {
  const spec = KEY_SIGNATURES[item.key];
  const sigHint =
    spec.fifths === 0
      ? '無升降'
      : spec.fifths > 0
        ? `${spec.fifths}♯`
        : `${Math.abs(spec.fifths)}♭`;

  if (item.tonality === 'major') {
    const majorName = item.key.replace('#', '♯').replace('b', '♭');
    return `${majorName} 大調（${sigHint}）`;
  }
  return `${spec.minorTonicLabel} 小調（${sigHint}）`;
}

function formatKeyChoiceShort(item: KeyChoiceItem): string {
  const spec = KEY_SIGNATURES[item.key];
  if (item.tonality === 'major') {
    const majorName = item.key.replace('#', '♯').replace('b', '♭');
    return `${majorName} 大調`;
  }
  return `${spec.minorTonicLabel} 小調`;
}

export function ConfigWizard() {
  const {
    wizardStep,
    config,
    timeSigMultiSelect,
    timeSigRandom,
    selectedTimeSigs,
    keyMultiSelect,
    keyFilterTab,
    keyRandomScope,
    selectedKeyIds,
    minorModePreference,
    challengeMode,
    setWizardStep,
    updateConfig,
    setTimeSigMultiSelect,
    selectRandomTimeSig,
    toggleTimeSig,
    setKeyMultiSelect,
    setKeyFilterTab,
    selectRandomKeyScope,
    toggleKeyChoice,
    setMinorModePreference,
    startPractice,
    setChallengeMode,
    openHome,
  } = usePracticeStore();

  const currentVocalPart: VocalPartId = config.vocalPart ?? 'soprano';
  const currentTenorClef: TenorClefChoice = config.tenorClef ?? 'bass';

  // 樂器步驟內的子頁狀態：null 表示「樂器分類」總覽；指定類別表示進入該分類細項清單
  const [instrumentCategoryView, setInstrumentCategoryView] =
    useState<InstrumentCategory | null>(null);
  // 等級按鈕 hover 即時預覽
  const [hoveredLevel, setHoveredLevel] = useState<DifficultyLevel | null>(null);
  const [customSeed, setCustomSeed] = useState<string>('');

  const previewLevel: DifficultyLevel = hoveredLevel ?? config.level;
  const activeInstrumentCategory = getCategoryOfInstrument(config.instrument);

  // 頂部導覽列各項目的精簡摘要文字
  const instrumentSummary = getInstrumentDisplayName(
    config.instrument,
    currentVocalPart,
    currentTenorClef
  );
  const levelSummary = `Level ${config.level}`;
  const timeSigSummary =
    timeSigRandom || selectedTimeSigs.length === 0
      ? '隨機拍號'
      : selectedTimeSigs.join(', ');

  const keySummary = (() => {
    if (keyRandomScope === 'suggested') return '隨機建議調號';
    if (keyRandomScope === 'all') return '隨機全部調號';
    if (keyRandomScope === 'major') return '隨機大調';
    if (keyRandomScope === 'minor') return '隨機小調';
    if (selectedKeyIds.length === 0) return '隨機建議調號';
    if (selectedKeyIds.length <= 2) {
      return selectedKeyIds
        .map((id) => formatKeyChoiceShort(parseKeyChoiceId(id)))
        .join(', ');
    }
    return `已選 ${selectedKeyIds.length} 個調`;
  })();

  const handleLaunchPractice = async (enableChallenge: boolean) => {
    setChallengeMode(enableChallenge);
    try {
      await getScoreAudioPlayer().ensureAudioUnlocked();
    } catch {
      // 忽略尚未授權音訊的瀏覽器環境
    }
    startPractice(customSeed);
  };

  const handleQuickStartArrow = () => {
    if (wizardStep === 'mode') {
      void handleLaunchPractice(challengeMode);
    } else {
      setWizardStep('mode');
    }
  };

  // 樂器步驟中的細項選取：僅更新選擇狀態，待使用者按下「下一步」才前進至等級步驟
  const handleSelectInstrumentItem = (
    instrument: InstrumentId,
    vocalPart?: VocalPartId
  ) => {
    updateConfig(vocalPart ? { instrument, vocalPart } : { instrument });
  };

  // 調號步驟依目前頁籤產生要呈現的調性清單
  const visibleKeyChoices: readonly KeyChoiceItem[] = (() => {
    if (keyFilterTab === 'suggested') return getSuggestedKeyChoices(config.level);
    if (keyFilterTab === 'major') return ALL_MAJOR_KEY_CHOICES;
    if (keyFilterTab === 'minor') return ALL_MINOR_KEY_CHOICES;
    return ALL_KEY_CHOICES;
  })();

  const randomKeyLabelByTab: Record<KeyFilterTab, string> = {
    suggested: `隨機建議調號（${getSuggestedKeyChoices(config.level).length} 個）`,
    all: `隨機全部調號（${ALL_KEY_CHOICES.length} 個）`,
    major: `隨機大調（${ALL_MAJOR_KEY_CHOICES.length} 個）`,
    minor: `隨機小調（${ALL_MINOR_KEY_CHOICES.length} 個）`,
  };

  const trailingEmptyKeyCells = (3 - (visibleKeyChoices.length % 3)) % 3;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50/90">
      {/* 頂部橫向四步驟導覽列（完全比照 Sight Reading Factory 風格） */}
      <nav
        aria-label="練習設定步驟導覽"
        className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-xs"
      >
        <div className="mx-auto flex w-full max-w-7xl items-stretch">
          {/* 品牌識別標誌（點擊返回視奏練習首頁主控台） */}
          <button
            type="button"
            data-testid="wizard-back-home-btn"
            onClick={() => {
              setInstrumentCategoryView(null);
              openHome();
            }}
            title="返回視奏練習首頁"
            className="flex shrink-0 items-center justify-center border-r border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50"
          >
            <span className="rounded-md bg-indigo-600 px-2 py-1 font-mono text-xs font-black tracking-wider text-white">
              SRS
            </span>
          </button>

          {/* 4 個步驟主分頁 */}
          <div className="grid flex-1 grid-cols-2 divide-x divide-slate-100 sm:grid-cols-4">
            {/* Step 1: 樂器 */}
            <button
              type="button"
              data-testid="wizard-tab-instrument"
              aria-current={wizardStep === 'instrument' ? 'step' : undefined}
              onClick={() => setWizardStep('instrument')}
              className={`relative flex items-center gap-3 px-4 py-3 text-left transition-all ${
                wizardStep === 'instrument'
                  ? 'bg-white shadow-[0_3px_10px_-4px_rgba(79,70,229,0.28)]'
                  : 'bg-white/60 hover:bg-slate-50'
              }`}
            >
              {wizardStep === 'instrument' && (
                <span className="absolute inset-x-0 bottom-0 h-[3px] bg-indigo-600" />
              )}
              <span className="shrink-0 text-slate-400">
                {config.instrument === 'piano' ? (
                  <Piano className="h-5 w-5" />
                ) : config.instrument === 'vocal_solo' ? (
                  <Mic className="h-5 w-5" />
                ) : config.instrument === 'vocal_satb' ? (
                  <Users className="h-5 w-5" />
                ) : (
                  <Music className="h-5 w-5" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-slate-500">
                  樂器
                </span>
                <span className="block truncate text-sm font-bold text-slate-900">
                  {instrumentSummary}
                </span>
              </span>
            </button>

            {/* Step 2: 等級 */}
            <button
              type="button"
              data-testid="wizard-tab-level"
              aria-current={wizardStep === 'level' ? 'step' : undefined}
              onClick={() => setWizardStep('level')}
              className={`relative flex items-center gap-3 px-4 py-3 text-left transition-all ${
                wizardStep === 'level'
                  ? 'bg-white shadow-[0_3px_10px_-4px_rgba(79,70,229,0.28)]'
                  : 'bg-white/60 hover:bg-slate-50'
              }`}
            >
              {wizardStep === 'level' && (
                <span className="absolute inset-x-0 bottom-0 h-[3px] bg-indigo-600" />
              )}
              <SlidersHorizontal className="h-5 w-5 shrink-0 text-slate-400" />
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-slate-500">
                  等級
                </span>
                <span className="block truncate text-sm font-bold text-slate-900">
                  {levelSummary}
                </span>
              </span>
            </button>

            {/* Step 3: 拍號 */}
            <button
              type="button"
              data-testid="wizard-tab-time"
              aria-current={wizardStep === 'time' ? 'step' : undefined}
              onClick={() => setWizardStep('time')}
              className={`relative flex items-center gap-3 px-4 py-3 text-left transition-all ${
                wizardStep === 'time'
                  ? 'bg-white shadow-[0_3px_10px_-4px_rgba(79,70,229,0.28)]'
                  : 'bg-white/60 hover:bg-slate-50'
              }`}
            >
              {wizardStep === 'time' && (
                <span className="absolute inset-x-0 bottom-0 h-[3px] bg-indigo-600" />
              )}
              <span className="flex shrink-0 flex-col items-center font-serif text-xs leading-none font-bold text-slate-500">
                <span>4</span>
                <span>4</span>
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-slate-500">
                  拍號
                </span>
                <span className="block truncate text-sm font-bold text-slate-900">
                  {timeSigSummary}
                </span>
              </span>
            </button>

            {/* Step 4: 調號 */}
            <button
              type="button"
              data-testid="wizard-tab-key"
              aria-current={wizardStep === 'key' ? 'step' : undefined}
              onClick={() => setWizardStep('key')}
              className={`relative flex items-center gap-3 px-4 py-3 text-left transition-all ${
                wizardStep === 'key'
                  ? 'bg-white shadow-[0_3px_10px_-4px_rgba(79,70,229,0.28)]'
                  : 'bg-white/60 hover:bg-slate-50'
              }`}
            >
              {wizardStep === 'key' && (
                <span className="absolute inset-x-0 bottom-0 h-[3px] bg-indigo-600" />
              )}
              <span className="shrink-0 font-serif text-sm font-bold tracking-tighter text-slate-400">
                ♯♭
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-slate-500">
                  調號
                </span>
                <span className="block truncate text-sm font-bold text-slate-900">
                  {keySummary}
                </span>
              </span>
            </button>
          </div>

          {/* 最右側快捷進入模式／開始按鈕與選配帳號狀態區 */}
          <button
            type="button"
            data-testid="wizard-quick-start"
            onClick={handleQuickStartArrow}
            title={wizardStep === 'mode' ? '立即開始練習' : '前往選擇練習模式'}
            aria-label={wizardStep === 'mode' ? '立即開始練習' : '前往選擇練習模式'}
            className={`relative flex shrink-0 items-center justify-center border-l border-slate-100 px-4 transition-colors sm:px-5 ${
              wizardStep === 'mode'
                ? 'bg-indigo-50 text-indigo-700'
                : 'bg-white text-indigo-900 hover:bg-indigo-50 hover:text-indigo-700'
            }`}
          >
            {wizardStep === 'mode' && (
              <span className="absolute inset-x-0 bottom-0 h-[3px] bg-indigo-600" />
            )}
            <Play className="h-4 w-4 fill-current" />
          </button>

          <div className="flex shrink-0 items-center border-l border-slate-100 px-2.5 sm:px-3.5">
            <AccountMenu />
          </div>
        </div>
      </nav>

      {/* 主內容區（專注呈現當前步驟，清爽留白） */}
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-12">
        {/* ==================== 步驟 1：樂器選擇 ==================== */}
        {wizardStep === 'instrument' && (
          <div className="mx-auto flex w-full max-w-2xl flex-col">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Music className="h-5 w-5 text-slate-500" />
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                  {instrumentCategoryView === null
                    ? '選擇樂器分類'
                    : instrumentCategoryView === 'strings'
                      ? '選擇弦樂器'
                      : '選擇人聲聲部 / 合唱'}
                </h1>
              </div>

              <div className="flex items-center gap-2">
                {instrumentCategoryView !== null && (
                  <button
                    type="button"
                    onClick={() => setInstrumentCategoryView(null)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:bg-slate-50 sm:text-sm"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    樂器分類
                  </button>
                )}
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  onClick={() => setWizardStep('level')}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
                >
                  下一步
                </button>
              </div>
            </div>

            {instrumentCategoryView === null ? (
              /* 樂器分類（鍵盤 / 弦樂 / 人聲視唱） */
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y">
                  {/* 鍵盤樂器：選取鋼琴（大譜表） */}
                  <button
                    type="button"
                    data-testid="instrument-opt-piano"
                    onClick={() => handleSelectInstrumentItem('piano')}
                    className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                      activeInstrumentCategory === 'keyboard'
                        ? 'bg-indigo-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div>
                      <div
                        className={`text-sm font-bold ${
                          activeInstrumentCategory === 'keyboard'
                            ? 'text-indigo-600'
                            : 'text-slate-800'
                        }`}
                      >
                        鍵盤樂器 · 鋼琴（大譜表）
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        高音＋低音雙手大譜表
                      </div>
                    </div>
                    {activeInstrumentCategory === 'keyboard' && (
                      <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                    )}
                  </button>

                  {/* 弦樂器：進入小提琴 / 大提琴子清單 */}
                  <button
                    type="button"
                    onClick={() => setInstrumentCategoryView('strings')}
                    className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                      activeInstrumentCategory === 'strings'
                        ? 'bg-indigo-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div>
                      <div
                        className={`text-sm font-bold ${
                          activeInstrumentCategory === 'strings'
                            ? 'text-indigo-600'
                            : 'text-slate-800'
                        }`}
                      >
                        弦樂器（小提琴 / 大提琴）
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        高音譜號或低音譜號單聲部旋律
                      </div>
                    </div>
                    {activeInstrumentCategory === 'strings' && (
                      <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                    )}
                  </button>

                  {/* 人聲視唱：進入 S/A/T/B 與 SATB 子清單 */}
                  <button
                    type="button"
                    onClick={() => setInstrumentCategoryView('voice')}
                    className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                      activeInstrumentCategory === 'voice'
                        ? 'bg-indigo-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div>
                      <div
                        className={`text-sm font-bold ${
                          activeInstrumentCategory === 'voice'
                            ? 'text-indigo-600'
                            : 'text-slate-800'
                        }`}
                      >
                        人聲視唱（S / A / T / B / SATB）
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        單聲部視唱與四部混聲合唱縮譜
                      </div>
                    </div>
                    {activeInstrumentCategory === 'voice' && (
                      <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                    )}
                  </button>

                  {/* 補齊 2 欄對稱灰格（與影片一致） */}
                  <div className="hidden bg-slate-200/70 sm:block" />
                </div>
              </div>
            ) : instrumentCategoryView === 'strings' ? (
              /* 弦樂器子清單 */
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  {(['violin', 'cello'] as const).map((instId) => {
                    const selected = config.instrument === instId;
                    return (
                      <button
                        key={instId}
                        type="button"
                        onClick={() => handleSelectInstrumentItem(instId)}
                        className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                          selected ? 'bg-indigo-50/40' : 'bg-white'
                        }`}
                      >
                        <div>
                          <div
                            className={`text-sm font-bold ${
                              selected ? 'text-indigo-600' : 'text-slate-800'
                            }`}
                          >
                            {INSTRUMENTS[instId].name}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {INSTRUMENTS[instId].subtitle}
                          </div>
                        </div>
                        {selected && (
                          <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* 人聲視唱子清單（比照影片 Soprano / Alto / Tenor / Bass / Choir） */
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y">
                  {VOCAL_PART_IDS.map((partId) => {
                    const part = VOCAL_PARTS[partId];
                    const selected =
                      config.instrument === 'vocal_solo' && currentVocalPart === partId;

                    if (partId === 'tenor') {
                      const tenorClefLabel =
                        currentTenorClef === 'treble'
                          ? '高音譜記號（8vb）'
                          : '低音譜記號';
                      return (
                        <div
                          key={partId}
                          data-testid="vocal-opt-tenor"
                          className={`flex flex-col justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                            selected ? 'bg-indigo-50/40' : 'bg-white'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectInstrumentItem('vocal_solo', 'tenor')}
                            className="flex w-full items-center justify-between text-left"
                          >
                            <div>
                              <div
                                className={`text-sm font-bold ${
                                  selected ? 'text-indigo-600' : 'text-slate-800'
                                }`}
                              >
                                {part.name}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                                {part.rangeLabel} · {tenorClefLabel}
                              </div>
                            </div>
                            {selected && (
                              <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                            )}
                          </button>

                          {/* 男高音專屬譜記號選擇：低音譜記號 vs 高音譜記號（8vb） */}
                          <div
                            role="group"
                            aria-label="男高音譜記號選擇"
                            className="mt-2.5 inline-flex w-fit overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]"
                          >
                            <button
                              type="button"
                              data-testid="tenor-clef-bass"
                              aria-pressed={currentTenorClef === 'bass'}
                              onClick={() =>
                                updateConfig({
                                  instrument: 'vocal_solo',
                                  vocalPart: 'tenor',
                                  tenorClef: 'bass',
                                })
                              }
                              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                                currentTenorClef === 'bass'
                                  ? 'bg-indigo-600 text-white shadow-2xs'
                                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
                              }`}
                            >
                              低音譜記號
                            </button>
                            <button
                              type="button"
                              data-testid="tenor-clef-treble"
                              aria-pressed={currentTenorClef === 'treble'}
                              onClick={() =>
                                updateConfig({
                                  instrument: 'vocal_solo',
                                  vocalPart: 'tenor',
                                  tenorClef: 'treble',
                                })
                              }
                              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                                currentTenorClef === 'treble'
                                  ? 'bg-indigo-600 text-white shadow-2xs'
                                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
                              }`}
                            >
                              高音譜記號
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={partId}
                        type="button"
                        onClick={() => handleSelectInstrumentItem('vocal_solo', partId)}
                        className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                          selected ? 'bg-indigo-50/40' : 'bg-white'
                        }`}
                      >
                        <div>
                          <div
                            className={`text-sm font-bold ${
                              selected ? 'text-indigo-600' : 'text-slate-800'
                            }`}
                          >
                            {part.name}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {part.rangeLabel} ·{' '}
                            {part.clef === 'treble' ? '高音譜號' : '低音譜號'}
                          </div>
                        </div>
                        {selected && (
                          <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                        )}
                      </button>
                    );
                  })}

                  {/* SATB 四部混聲合唱 */}
                  <button
                    type="button"
                    onClick={() => handleSelectInstrumentItem('vocal_satb')}
                    className={`flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-indigo-50/60 ${
                      config.instrument === 'vocal_satb'
                        ? 'bg-indigo-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div>
                      <div
                        className={`text-sm font-bold ${
                          config.instrument === 'vocal_satb'
                            ? 'text-indigo-600'
                            : 'text-slate-800'
                        }`}
                      >
                        人聲四部視唱（SATB 合唱）
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        四部和聲大譜表 · 支援聲部獨立靜音與聚焦
                      </div>
                    </div>
                    {config.instrument === 'vocal_satb' && (
                      <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                    )}
                  </button>

                  {/* 補齊奇數尾格（比照影片灰色留白格） */}
                  <div className="hidden bg-slate-200/70 sm:block" />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ==================== 步驟 2：等級選擇（1 ～ 8 方形按鈕 + 右側 VexFlow 預覽） ==================== */}
        {wizardStep === 'level' && (
          <div className="flex w-full flex-col">
            {/* 頂部跨欄標題列：左「選擇等級」｜右「下一步」按鈕（使右側等級詳情面板自然下移對齊） */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-5 w-5 text-slate-500" />
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                    選擇等級
                  </h1>
                </div>
                <p className="mt-1 text-xs font-semibold text-slate-500">
                  SightRead Studio 分級（點選或移至數字即時預覽）
                </p>
              </div>

              <button
                type="button"
                data-testid="wizard-next-btn"
                onClick={() => setWizardStep('time')}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
              >
                下一步
              </button>
            </div>

            <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,320px)_1fr]">
              {/* 左側：等級方塊選擇器 */}
              <div>
                <div className="grid max-w-[320px] grid-cols-4 gap-2.5 sm:max-w-[520px] sm:grid-cols-8 sm:gap-2 lg:max-w-[320px] lg:grid-cols-4 lg:gap-3">
                  {DIFFICULTY_LEVELS.map((lvl) => {
                    const selected = config.level === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        data-testid={`level-btn-${lvl}`}
                        aria-pressed={selected}
                        onMouseEnter={() => setHoveredLevel(lvl)}
                        onMouseLeave={() => setHoveredLevel(null)}
                        onFocus={() => setHoveredLevel(lvl)}
                        onBlur={() => setHoveredLevel(null)}
                        onClick={() => updateConfig({ level: lvl })}
                        className={`relative flex aspect-square items-center justify-center rounded-xl text-base font-extrabold transition-all lg:text-lg ${
                          selected
                            ? 'bg-indigo-600 text-white shadow-md ring-2 ring-indigo-600/30'
                            : 'border border-slate-200 bg-white text-slate-800 shadow-xs hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700'
                        }`}
                      >
                        {lvl}
                        {selected && (
                          <Check className="absolute top-1 right-1 h-3 w-3 stroke-[3] lg:top-1.5 lg:right-1.5 lg:h-3.5 lg:w-3.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 右側：VexFlow 即時音域 / 節奏 / 休止符 / 最大跳進預覽 */}
              <LevelPreviewPanel
                instrument={config.instrument}
                vocalPart={currentVocalPart}
                tenorClef={currentTenorClef}
                level={previewLevel}
              />
            </div>
          </div>
        )}

        {/* ==================== 步驟 3：拍號選擇（含 Multi-Select ON/OFF） ==================== */}
        {wizardStep === 'time' && (
          <div className="mx-auto flex w-full max-w-xl flex-col">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex flex-col items-center font-serif text-sm leading-none font-bold text-slate-600">
                  <span>4</span>
                  <span>4</span>
                </span>
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                  選擇拍號
                </h1>
              </div>

              <button
                type="button"
                data-testid="wizard-next-btn"
                onClick={() => setWizardStep('key')}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
              >
                下一步
              </button>
            </div>

            {/* Multi-Select 開關列（比照影片 ON / OFF 樣式） */}
            <div className="mb-4 flex items-center justify-between px-1">
              <span className="text-sm font-semibold text-slate-700">
                多選模式（Multi-Select）
              </span>
              <div
                role="group"
                aria-label="拍號多選模式切換"
                className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs"
              >
                <button
                  type="button"
                  data-testid="time-multiselect-on"
                  aria-pressed={timeSigMultiSelect}
                  onClick={() => setTimeSigMultiSelect(true)}
                  className={`px-4 py-1.5 text-xs font-bold transition-colors ${
                    timeSigMultiSelect
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  ON
                </button>
                <button
                  type="button"
                  data-testid="time-multiselect-off"
                  aria-pressed={!timeSigMultiSelect}
                  onClick={() => setTimeSigMultiSelect(false)}
                  className={`border-l border-slate-200 px-4 py-1.5 text-xs font-bold transition-colors ${
                    !timeSigMultiSelect
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  OFF
                </button>
              </div>
            </div>

            {/* 隨機拍號橫列 ＋ 3 欄白底格線 14 種拍號選項表 */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {/* 隨機拍號（滿寬首列） */}
              <button
                type="button"
                data-testid="time-opt-random"
                onClick={() => selectRandomTimeSig()}
                className={`flex w-full items-center justify-between border-b border-slate-200 px-5 py-3.5 text-left transition-colors hover:bg-indigo-50/60 ${
                  timeSigRandom ? 'bg-indigo-50/40' : 'bg-white'
                }`}
              >
                <span
                  className={`text-sm font-bold ${
                    timeSigRandom ? 'text-indigo-600' : 'text-slate-800'
                  }`}
                >
                  隨機拍號（全部 {TIME_SIGNATURE_IDS.length} 種）
                </span>
                {timeSigRandom ? (
                  <Check className="h-4 w-4 text-indigo-600" />
                ) : timeSigMultiSelect ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-200" />
                ) : null}
              </button>

              {/* 14 種拍號 3 欄格線（2/4, 3/4, 4/4 / 5/4, 6/4, 2/2 / 3/2, 4/2, 3/8 / 5/8, 6/8, 7/8 / 9/8, 12/8） */}
              <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 sm:grid-cols-3">
                {TIME_SIGNATURE_IDS.map((ts) => {
                  const selected = !timeSigRandom && selectedTimeSigs.includes(ts);
                  return (
                    <button
                      key={ts}
                      type="button"
                      data-testid={`time-opt-${ts}`}
                      onClick={() => toggleTimeSig(ts)}
                      className={`flex items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-indigo-50/60 ${
                        selected ? 'bg-indigo-50/40' : 'bg-white'
                      }`}
                    >
                      <span
                        className={`font-mono text-sm font-bold ${
                          selected ? 'text-indigo-600' : 'text-slate-800'
                        }`}
                      >
                        {ts}
                      </span>
                      {selected ? (
                        <Check className="h-4 w-4 text-indigo-600" />
                      ) : timeSigMultiSelect ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-slate-200" />
                      ) : null}
                    </button>
                  );
                })}

                {/* 補齊 3 欄第 15 尾格維持視覺對稱 */}
                <div className="hidden bg-slate-200/70 sm:block" />
              </div>
            </div>
          </div>
        )}

        {/* ==================== 步驟 4：調號選擇（Suggested / All / Major / Minor + Multi-Select） ==================== */}
        {wizardStep === 'key' && (
          <div className="mx-auto flex w-full max-w-2xl flex-col">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="font-serif text-base font-bold text-slate-500">♯♭</span>
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                  選擇調號
                </h1>
              </div>

              <button
                type="button"
                data-testid="wizard-next-btn"
                onClick={() => setWizardStep('mode')}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
              >
                下一步
              </button>
            </div>

            {/* Multi-Select 開關列 */}
            <div className="mb-4 flex items-center justify-between px-1">
              <span className="text-sm font-semibold text-slate-700">
                多選模式（Multi-Select）
              </span>
              <div
                role="group"
                aria-label="調號多選模式切換"
                className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs"
              >
                <button
                  type="button"
                  data-testid="key-multiselect-on"
                  aria-pressed={keyMultiSelect}
                  onClick={() => setKeyMultiSelect(true)}
                  className={`px-4 py-1.5 text-xs font-bold transition-colors ${
                    keyMultiSelect
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  ON
                </button>
                <button
                  type="button"
                  data-testid="key-multiselect-off"
                  aria-pressed={!keyMultiSelect}
                  onClick={() => setKeyMultiSelect(false)}
                  className={`border-l border-slate-200 px-4 py-1.5 text-xs font-bold transition-colors ${
                    !keyMultiSelect
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  OFF
                </button>
              </div>
            </div>

            {/* 4 個分類頁籤：建議 / 全部 / 大調 / 小調 */}
            <div className="mb-3 grid grid-cols-4 gap-2">
              {(
                [
                  { id: 'suggested', label: '建議', icon: true },
                  { id: 'all', label: '全部', icon: false },
                  { id: 'major', label: '大調', icon: false },
                  { id: 'minor', label: '小調', icon: false },
                ] as Array<{ id: KeyFilterTab; label: string; icon: boolean }>
              ).map((tab) => {
                const active = keyFilterTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`key-tab-${tab.id}`}
                    aria-pressed={active}
                    onClick={() => setKeyFilterTab(tab.id)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold shadow-xs transition-all sm:text-sm ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-indigo-50/70'
                    }`}
                  >
                    {tab.icon && <Award className="h-3.5 w-3.5" />}
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* 若檢視含小調之頁籤，提供自然小調／和聲小調／隨機小調快速偏好切換 */}
            {(keyFilterTab === 'minor' ||
              keyFilterTab === 'all' ||
              (keyFilterTab === 'suggested' && config.level >= 3)) && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs">
                <span className="font-semibold text-slate-600">小調音階類型：</span>
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                  {(
                    [
                      { id: 'harmonic_minor', label: '和聲小調（升導音）' },
                      { id: 'natural_minor', label: '自然小調' },
                      { id: 'random', label: '隨機小調' },
                    ] as Array<{ id: MinorModePreference; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMinorModePreference(opt.id)}
                      className={`rounded px-2.5 py-1 font-semibold transition-colors ${
                        minorModePreference === opt.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 隨機調號橫列 ＋ 3 欄白底格線調號清單（完整 30 個大小調） */}
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {/* 隨機調號（滿寬首列） */}
              <button
                type="button"
                data-testid={`key-opt-random-${keyFilterTab}`}
                onClick={() => selectRandomKeyScope(keyFilterTab)}
                className={`flex w-full items-center justify-between border-b border-slate-200 px-5 py-3.5 text-left transition-colors hover:bg-indigo-50/60 ${
                  keyRandomScope === keyFilterTab ? 'bg-indigo-50/40' : 'bg-white'
                }`}
              >
                <span
                  className={`text-sm font-bold ${
                    keyRandomScope === keyFilterTab ? 'text-indigo-600' : 'text-slate-800'
                  }`}
                >
                  {randomKeyLabelByTab[keyFilterTab]}
                </span>
                {keyRandomScope === keyFilterTab ? (
                  <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                ) : keyMultiSelect ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-200" />
                ) : null}
              </button>

              {/* 3 欄格線調性清單 */}
              <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 sm:grid-cols-3">
                {visibleKeyChoices.map((item) => {
                  const selected =
                    keyRandomScope === null && selectedKeyIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`key-opt-${item.id}`}
                      onClick={() => toggleKeyChoice(item.id)}
                      className={`flex items-center justify-between px-4 py-3 text-left transition-colors hover:bg-indigo-50/60 ${
                        selected ? 'bg-indigo-50/40' : 'bg-white'
                      }`}
                    >
                      <span
                        className={`text-xs font-semibold sm:text-sm ${
                          selected ? 'font-bold text-indigo-600' : 'text-slate-800'
                        }`}
                      >
                        {formatKeyChoiceLabel(item)}
                      </span>
                      {selected ? (
                        <Check className="h-4 w-4 shrink-0 text-indigo-600" />
                      ) : keyMultiSelect ? (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-200" />
                      ) : null}
                    </button>
                  );
                })}

                {Array.from({ length: trailingEmptyKeyCells }).map((_, idx) => (
                  <div
                    key={`empty-key-cell-${idx}`}
                    className="hidden bg-slate-200/70 sm:block"
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ==================== 步驟 5：選擇練習模式（Free Play / Challenge，比照影片 Select Mode） ==================== */}
        {wizardStep === 'mode' && (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
            <div>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                  選擇練習模式
                </h1>
                <button
                  type="button"
                  data-testid="wizard-start-btn"
                  onClick={() => void handleLaunchPractice(challengeMode)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:text-sm"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>開始練習</span>
                </button>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  {/* 自由練習 Free Play */}
                  <button
                    type="button"
                    data-testid="mode-free-play"
                    aria-pressed={!challengeMode}
                    onClick={() => setChallengeMode(false)}
                    className={`relative flex items-start gap-4 p-6 text-left transition-colors ${
                      !challengeMode
                        ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-500/40'
                        : 'bg-white hover:bg-blue-50/40'
                    }`}
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-xs">
                      <Music className="h-6 w-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-extrabold text-slate-900">
                          自由練習
                        </span>
                        {!challengeMode && (
                          <Check className="h-4 w-4 shrink-0 text-blue-600" />
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        依自己的速度與步調練習視奏，隨時給起音、點擊音符試聽與反覆重播。
                      </p>
                    </div>
                  </button>

                  {/* 視奏挑戰 Challenge */}
                  <button
                    type="button"
                    data-testid="mode-challenge"
                    aria-pressed={challengeMode}
                    onClick={() => setChallengeMode(true)}
                    className={`relative flex items-start gap-4 p-6 text-left transition-colors ${
                      challengeMode
                        ? 'bg-rose-50/70 ring-2 ring-inset ring-rose-500/40'
                        : 'bg-white hover:bg-rose-50/40'
                    }`}
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-rose-600 text-white shadow-xs">
                      <Timer className="h-6 w-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-extrabold text-slate-900">
                          視奏挑戰
                        </span>
                        {challengeMode && (
                          <Check className="h-4 w-4 shrink-0 text-rose-600" />
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        讀譜倒數結束後自動進預備拍開彈，模擬真實檢定臨場視奏體驗。
                      </p>
                    </div>
                  </button>
                </div>
              </div>
            </div>

            {/* 精簡練習參數（僅保留小節數與指定 Seed） */}
            <div className="flex flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-5 text-xs shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-bold text-slate-700">小節數</span>
                <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  {MEASURE_OPTIONS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      data-testid={`measure-opt-${count}`}
                      onClick={() => updateConfig({ measureCount: count })}
                      className={`rounded-md px-3 py-1 font-bold transition-colors ${
                        config.measureCount === count
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {count} 小節
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <label
                  htmlFor="wizard-seed-input"
                  className="font-bold text-slate-700"
                >
                  Seed
                </label>
                <input
                  id="wizard-seed-input"
                  data-testid="wizard-seed-input"
                  type="text"
                  value={customSeed}
                  onChange={(e) => setCustomSeed(e.target.value)}
                  placeholder="留空隨機"
                  className="w-40 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            {/* 已登入使用者可於此儲存或套用常用設定組（未登入不顯示） */}
            <SavedPresetsBar />
          </div>
        )}
      </div>
    </div>
  );
}
