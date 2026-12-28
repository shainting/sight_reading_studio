'use client';

/**
 * 練習介面頂部控制工具列（全寬貼頂響應式工作台）
 * - 寬螢幕（xl+）：設定與題目麵包屑（左）｜播放（停止）／播放選項（中）｜下一題 ＋ 給起音 ＋ 節拍器 ＋ 顯示設定 ＋ Seed（右）
 * - 中螢幕（sm～xl）：漢堡選單收合題目與設定資訊（左）｜播放（停止）／播放選項（中）｜下一題 ＋ 給起音 ＋ 節拍器 ＋ 顯示設定 ＋ Seed（右）
 * - 窄螢幕（< sm）：第一列為漢堡選單・播放控制・下一題；第二列為給起音・節拍器・顯示設定・Seed；彈窗自動貼齊視口防溢
 * - 第二層（僅 SATB）：四聲部即時聚焦／靜音混音列
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Hash,
  Headphones,
  Layers,
  ListOrdered,
  Loader2,
  Menu,
  Mic,
  Music2,
  Play,
  Repeat,
  Share2,
  Sparkles,
  Square,
  Type,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatBeatGrouping,
  getCountInMeasures,
  INSTRUMENTS,
  supportsMetronomeSubdivision,
  TIME_SIGNATURES,
  TUNER_HINT_OPTIONS,
  VOCAL_PART_IDS,
  VOCAL_PARTS,
} from '@/engine/musicTheory';
import type {
  CursorMode,
  VocalPartId,
} from '@/engine/types';
import {
  clampBpm,
  MAX_BPM,
  MIN_BPM,
  usePracticeStore,
  type WizardStep,
} from '@/store/usePracticeStore';
import {
  HalfNoteIcon,
  MetronomeIcon,
  TunerModeIcon,
  TuningForkIcon,
} from './TunerIcons';
import { AccountMenu } from './AccountMenu';

export type AssessmentFlowState =
  | 'idle'
  | 'ready'
  | 'count_in'
  | 'recording'
  | 'analyzing'
  | 'results';

export interface PracticeToolbarProps {
  onTogglePlay: () => void;
  onStartAssessmentRecording: () => void;
  onExitAssessmentMode: () => void;
  onStopAssessmentRecording: () => void;
  onCancelAssessmentRecording: () => void;
  onOpenAssessmentOptions?: () => void;
  muteMetronomeDuringRecord: boolean;
  onToggleMuteMetronomeDuringRecord: () => void;
  muteGuidePitchDuringRecord: boolean;
  onToggleMuteGuidePitchDuringRecord: () => void;
  showHeadphoneTip?: boolean;
  onDismissHeadphoneTip?: () => void;
  inAppBrowserName?: string | null;
  isInsecureHttpEnv?: boolean;
  onPlayTunerHint: () => void;
  onNextScore: () => void;
  onCopySeed: (seed: number) => void;
  onShareScore: () => void;
  onBackToWizard: (step?: WizardStep) => void;
  onBpmChange: (bpm: number) => void;
  onTogglePitchSound: () => void;
  onToggleMetronome: () => void;
  onToggleSubdivideMetronomeBeat: () => void;
  onToggleCountIn: () => void;
  onToggleLoop: () => void;
  onToggleStandaloneMetronome: () => void;
  onToggleSatbMute: (part: VocalPartId) => void;
  onToggleSatbFocus: (part: VocalPartId) => void;
  isTunerPlaying?: boolean;
  isStandaloneMetronomePlaying?: boolean;
  assessmentState?: AssessmentFlowState;
  /** 錄音期間即時麥克風 RMS 音量（0 ~ 1，供頂部 VU Meter 顯示） */
  micLevelRms?: number;
}

export function PracticeToolbar({
  onTogglePlay,
  onStartAssessmentRecording,
  onExitAssessmentMode,
  onStopAssessmentRecording,
  onCancelAssessmentRecording,
  onOpenAssessmentOptions,
  muteMetronomeDuringRecord,
  onToggleMuteMetronomeDuringRecord,
  muteGuidePitchDuringRecord,
  onToggleMuteGuidePitchDuringRecord,
  showHeadphoneTip = false,
  onDismissHeadphoneTip,
  inAppBrowserName = null,
  isInsecureHttpEnv = false,
  onPlayTunerHint,
  onNextScore,
  onCopySeed,
  onShareScore,
  onBackToWizard,
  onBpmChange,
  onTogglePitchSound,
  onToggleMetronome,
  onToggleSubdivideMetronomeBeat,
  onToggleCountIn,
  onToggleLoop,
  onToggleStandaloneMetronome,
  onToggleSatbMute,
  onToggleSatbFocus,
  isTunerPlaying = false,
  isStandaloneMetronomePlaying = false,
  assessmentState = 'idle',
  micLevelRms = 0,
}: PracticeToolbarProps) {
  const {
    currentScore,
    questionNumber,
    bpm,
    pitchSoundEnabled,
    metronomeEnabled,
    subdivideMetronomeBeat,
    countInEnabled,
    loopEnabled,
    cursorMode,
    tunerHintType,
    scoreZoom,
    noteAnnotation,
    showMeasureNumbers,
    showHarmonyHints,
    disappearingMeasures,
    satbMixer,
    playbackStatus,
    challengePhase,
    setCursorMode,
    setTunerHintType,
    setScoreZoom,
    setNoteAnnotation,
    setShowMeasureNumbers,
    setShowHarmonyHints,
    setDisappearingMeasures,
  } = usePracticeStore();

  /** 使用者於速度輸入框打字中的暫存文字（null 代表直接反映目前 bpm） */
  const [draftBpm, setDraftBpm] = useState<string | null>(null);
  /** 目前展開的工具列下拉清單（互斥，避免重疊） */
  const [openMenu, setOpenMenu] = useState<
    'info' | 'playback' | 'assessment' | 'display' | 'tuner' | null
  >(null);
  /** 節拍器 BPM 浮動滑桿開關（僅於 focus 節拍數值欄位時以 position: absolute 顯示） */
  const [isBpmSliderOpen, setIsBpmSliderOpen] = useState(false);
  /** 記憶使用者上次選擇的「固定調」子模式（唱名 Do Re Mi 或 音名 C D E） */
  const [lastFixedSubMode, setLastFixedSubMode] = useState<
    'solfege_fixed' | 'pitch_names'
  >('solfege_fixed');
  const infoMenuRef = useRef<HTMLDivElement | null>(null);
  const playbackMenuRef = useRef<HTMLDivElement | null>(null);
  const assessmentMenuRef = useRef<HTMLDivElement | null>(null);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const tunerMenuRef = useRef<HTMLDivElement | null>(null);
  const bpmControlRef = useRef<HTMLDivElement | null>(null);

  const isInfoMenuOpen = openMenu === 'info';
  const isPlaybackMenuOpen = openMenu === 'playback';
  const isAssessmentMenuOpen = openMenu === 'assessment';
  const isDisplayMenuOpen = openMenu === 'display';
  const isTunerMenuOpen = openMenu === 'tuner';

  // 點擊清單外部或按 Escape 時自動收合展開中的下拉清單與浮動 BPM 滑桿
  useEffect(() => {
    if (!openMenu && !isBpmSliderOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inInfo = infoMenuRef.current?.contains(target) ?? false;
      const inPlayback = playbackMenuRef.current?.contains(target) ?? false;
      const inAssessment = assessmentMenuRef.current?.contains(target) ?? false;
      const inDisplay = displayMenuRef.current?.contains(target) ?? false;
      const inTuner = tunerMenuRef.current?.contains(target) ?? false;
      const inBpm = bpmControlRef.current?.contains(target) ?? false;
      if (!inInfo && !inPlayback && !inAssessment && !inDisplay && !inTuner) {
        setOpenMenu(null);
      }
      if (!inBpm) {
        setIsBpmSliderOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
        setIsBpmSliderOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu, isBpmSliderOpen]);

  if (!currentScore) return null;

  const displayedBpmInput = draftBpm ?? String(bpm);

  const commitBpmDraft = () => {
    if (draftBpm === null) return;
    const trimmed = draftBpm.trim();
    if (trimmed.length > 0) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        onBpmChange(clampBpm(parsed));
      }
    }
    setDraftBpm(null);
  };

  const handleBpmInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
    setDraftBpm(digitsOnly);
    if (digitsOnly.length > 0) {
      const parsed = Number(digitsOnly);
      if (parsed >= MIN_BPM && parsed <= MAX_BPM) {
        onBpmChange(parsed);
      }
    }
  };

  const handleBpmInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitBpmDraft();
      setIsBpmSliderOpen(false);
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraftBpm(null);
      setIsBpmSliderOpen(false);
      e.currentTarget.blur();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const base = draftBpm && draftBpm.trim() ? Number(draftBpm) : bpm;
      setDraftBpm(null);
      onBpmChange(clampBpm((Number.isFinite(base) ? base : bpm) + 1));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const base = draftBpm && draftBpm.trim() ? Number(draftBpm) : bpm;
      setDraftBpm(null);
      onBpmChange(clampBpm((Number.isFinite(base) ? base : bpm) - 1));
    }
  };

  const handleStepBpm = (delta: number) => {
    setDraftBpm(null);
    onBpmChange(clampBpm(bpm + delta));
  };

  const isPlayingOrCountIn =
    playbackStatus === 'playing' || playbackStatus === 'count-in';
  const isRecordingSession =
    assessmentState === 'count_in' || assessmentState === 'recording';
  const isAnalyzingPitch = assessmentState === 'analyzing';
  const isAssessmentModeActive = assessmentState !== 'idle';
  // 將人聲 RMS（約 0.005 ~ 0.25）透過非線性曲線壓縮至 0 ~ 100% 視覺音量格
  const vuMeterPercent = Math.min(
    100,
    Math.round(Math.pow(Math.min(1, micLevelRms * 5.2), 0.65) * 100)
  );
  const currentTimeSigSpec = TIME_SIGNATURES[currentScore.config.timeSignature];
  const supportsSubdivision = supportsMetronomeSubdivision(
    currentScore.config.timeSignature
  );
  const isIrregularEighth = currentTimeSigSpec.isIrregularEighth;
  const countInMeasures = getCountInMeasures(currentScore.config.timeSignature);

  // 「播放選項」清單內 Switch 控制項定義（複拍子與 5/8、7/8 自動顯示「細分節拍器拍點」設定）
  const playbackSwitchItems = [
    {
      id: 'pitch',
      label: '音高聲音',
      description: '演奏樂譜時播放音符音高',
      ariaLabel: '開關音高聲音',
      testId: 'switch-pitch-sound',
      checked: pitchSoundEnabled,
      onToggle: onTogglePitchSound,
      icon: <Music2 className="h-4 w-4" />,
    },
    {
      id: 'metronome',
      label: '節拍器聲音',
      description: '正式演奏時播放（預備拍常駐有聲）',
      ariaLabel: '開關節拍器聲音',
      testId: 'switch-metronome-sound',
      checked: metronomeEnabled,
      onToggle: onToggleMetronome,
      icon: metronomeEnabled ? (
        <Volume2 className="h-4 w-4" />
      ) : (
        <VolumeX className="h-4 w-4" />
      ),
    },
    ...(supportsSubdivision
      ? [
          {
            id: 'subdivideMetronome',
            label: '細分節拍器拍點',
            description: isIrregularEighth
              ? '以八分音符細分打拍（關閉則依拍群敲不等長大拍）'
              : '複拍子以八分音符細分打拍（關閉則僅打附點大拍）',
            ariaLabel: '開關細分節拍器拍點',
            testId: 'switch-subdivide-metronome',
            checked: subdivideMetronomeBeat,
            onToggle: onToggleSubdivideMetronomeBeat,
            icon: <MetronomeIcon className="h-4 w-4" />,
          },
        ]
      : []),
    {
      id: 'countIn',
      label: '預備拍',
      description:
        countInMeasures > 1
          ? `開始演奏前先敲 ${countInMeasures} 小節預備拍`
          : '開始演奏前先敲 1 小節預備拍',
      ariaLabel: '開關預備拍',
      testId: 'switch-count-in',
      checked: countInEnabled,
      onToggle: onToggleCountIn,
      icon: <Hash className="h-4 w-4" />,
    },
    {
      id: 'loop',
      label: '循環播放',
      description: '演奏至結尾時自動從頭再演奏',
      ariaLabel: '開關循環播放',
      testId: 'switch-loop',
      checked: loopEnabled,
      onToggle: onToggleLoop,
      icon: <Repeat className="h-4 w-4" />,
    },
  ];

  const playbackOptionsSummaryTitle = playbackSwitchItems
    .map((item) => `${item.label}：${item.checked ? '開' : '關'}`)
    .join('｜');

  // 「顯示設定」游標模式選項與 Switch 控制項定義
  const cursorModeOptions: Array<{ id: CursorMode; label: string; title: string }> = [
    {
      id: 'beat_step',
      label: '定格',
      title: '每拍定格：一拍一拍定格於大拍拍點，長音按拍跳進，細分音符不抖動',
    },
    {
      id: 'beat_smooth',
      label: '平順',
      title: '每拍平順：60fps 連續平順滑動，隨節拍流暢掃過每個音符與長音',
    },
    {
      id: 'note',
      label: '音符',
      title: '每音符移動：精準隨每個音符與休止符位置跳動，長音停駐於起音處',
    },
    {
      id: 'off',
      label: '關',
      title: '關閉：隱藏播放游標線',
    },
  ];

  const displaySwitchItems = [
    {
      id: 'measureNumbers',
      label: '顯示小節數',
      description: '於第 2 小節起顯示各小節編號',
      ariaLabel: '開關顯示小節數',
      testId: 'switch-measure-numbers',
      checked: showMeasureNumbers,
      onToggle: () => setShowMeasureNumbers(!showMeasureNumbers),
      icon: <ListOrdered className="h-4 w-4" />,
    },
    {
      id: 'disappearing',
      label: '消失小節',
      description: '已彈過的小節平滑淡出，訓練超前讀譜',
      ariaLabel: '開關消失小節',
      testId: 'switch-disappearing-measures',
      checked: disappearingMeasures,
      onToggle: () => setDisappearingMeasures(!disappearingMeasures),
      icon: <EyeOff className="h-4 w-4" />,
    },
    {
      id: 'harmony',
      label: '和聲級數',
      description: '於每小節下方顯示隱含和聲級數',
      ariaLabel: '開關和聲級數',
      testId: 'switch-harmony-hints',
      checked: showHarmonyHints,
      onToggle: () => setShowHarmonyHints(!showHarmonyHints),
      icon: <Layers className="h-4 w-4" />,
    },
  ] as const;

  const currentCursorDetailLabel =
    cursorMode === 'beat_step'
      ? '每拍定格'
      : cursorMode === 'beat_smooth'
        ? '每拍平順'
        : cursorMode === 'note'
          ? '每音符移動'
          : '已隱藏';

  const isFixedAnnotationActive =
    noteAnnotation === 'solfege_fixed' || noteAnnotation === 'pitch_names';

  const currentAnnotationLabel =
    noteAnnotation === 'solfege_movable'
      ? '首調唱名'
      : noteAnnotation === 'solfege_fixed'
        ? '固定調・唱名'
        : noteAnnotation === 'pitch_names'
          ? '固定調・音名'
          : noteAnnotation === 'scale_degrees'
            ? '簡譜記號'
            : noteAnnotation === 'counting'
              ? '節拍數'
              : '已關閉';

  const annotationPrimaryButtons: Array<{
    id: 'solfege_movable' | 'fixed' | 'scale_degrees' | 'counting' | 'off';
    label: string;
    title: string;
    active: boolean;
    onSelect: () => void;
  }> = [
    {
      id: 'solfege_movable',
      label: '首調',
      title: '首調唱名（依調性主音唱 Do / La，和聲小調導音標示 Si）',
      active: noteAnnotation === 'solfege_movable',
      onSelect: () => setNoteAnnotation('solfege_movable'),
    },
    {
      id: 'fixed',
      label: '固定調',
      title: '固定調標註（可切換顯示固定調唱名 Do Re Mi 或絕對音名 C D E）',
      active: isFixedAnnotationActive,
      onSelect: () => {
        if (!isFixedAnnotationActive) {
          setNoteAnnotation(lastFixedSubMode);
        }
      },
    },
    {
      id: 'scale_degrees',
      label: '簡譜',
      title: '簡譜記號（大調 1–7，小調 6 7 1 2 3 4 5）',
      active: noteAnnotation === 'scale_degrees',
      onSelect: () => setNoteAnnotation('scale_degrees'),
    },
    {
      id: 'counting',
      label: '節拍',
      title: '節拍數（單拍子 1 e & a，6/8 標示 1–6 與 &）',
      active: noteAnnotation === 'counting',
      onSelect: () => setNoteAnnotation('counting'),
    },
    {
      id: 'off',
      label: '關',
      title: '關閉音符底下標註',
      active: noteAnnotation === 'off',
      onSelect: () => setNoteAnnotation('off'),
    },
  ];

  const handleSelectFixedSubMode = (subMode: 'solfege_fixed' | 'pitch_names') => {
    setLastFixedSubMode(subMode);
    setNoteAnnotation(subMode);
  };

  const displaySettingsSummaryTitle = [
    `游標：${currentCursorDetailLabel}`,
    `標註：${currentAnnotationLabel}`,
    `縮放：${scoreZoom}%`,
    `小節數：${showMeasureNumbers ? '開' : '關'}`,
    `消失小節：${disappearingMeasures ? '開' : '關'}`,
    `和聲級數：${showHarmonyHints ? '開' : '關'}`,
  ].join('｜');

  const currentTunerOption =
    TUNER_HINT_OPTIONS.find((opt) => opt.id === tunerHintType) ??
    TUNER_HINT_OPTIONS[0];

  const timeSignatureDisplayLabel = currentScore.beatGrouping
    ? `${currentScore.config.timeSignature} (${formatBeatGrouping(currentScore.beatGrouping)})`
    : currentScore.config.timeSignature;
  const instrumentBadgeText =
    currentScore.config.instrument === 'vocal_solo' && currentScore.config.vocalPart
      ? currentScore.config.vocalPart === 'tenor'
        ? `${VOCAL_PARTS.tenor.name}（${
            currentScore.config.tenorClef === 'treble' ? '高音譜號' : '低音譜號'
          }）`
        : VOCAL_PARTS[currentScore.config.vocalPart].name
      : INSTRUMENTS[currentScore.config.instrument].name;

  const handleJumpToWizardStep = (step: WizardStep) => {
    setOpenMenu(null);
    onBackToWizard(step);
  };

  return (
    <header className="sticky top-0 z-30 w-full border-b border-slate-200 bg-white/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur-xs">
      {/* ==================== 第一層：導覽摘要／漢堡選單（左）｜播放與播放選項（中）｜下一題・給起音・節拍器・顯示設定・Seed（右） ==================== */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 px-3 py-2 sm:flex-nowrap sm:gap-x-3 sm:px-4 xl:gap-x-4 xl:px-6">
        {/* 左段：中／窄螢幕漢堡選單（< xl）｜寬螢幕返回與可點擊題目麵包屑（xl+） */}
        <div className="order-1 flex min-w-0 items-center gap-2 sm:order-none">
          {/* 漢堡選單（< 1280px 顯示：收納調號、拍號、樂器、等級、小節數與返回設定入口） */}
          <div ref={infoMenuRef} className="sm:relative xl:hidden">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={isInfoMenuOpen}
              aria-controls="mobile-info-popover"
              aria-label="題目資訊與練習設定選單"
              data-testid="mobile-menu-trigger"
              title={`題目資訊：#${questionNumber} ${instrumentBadgeText} · Level ${currentScore.config.level} · ${currentScore.displayTonalityLabel} · ${currentScore.config.timeSignature}`}
              onClick={() => {
                setIsBpmSliderOpen(false);
                setOpenMenu((prev) => (prev === 'info' ? null : 'info'));
              }}
              className={`inline-flex h-8 w-9 items-center justify-center rounded-lg border transition-colors ${
                isInfoMenuOpen
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 shadow-2xs'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
              }`}
            >
              {isInfoMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>

            {isInfoMenuOpen && (
              <div
                id="mobile-info-popover"
                role="dialog"
                aria-label="目前練習題目資訊"
                data-testid="mobile-info-menu"
                className="absolute inset-x-3 top-full z-50 mt-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:left-0 sm:w-80"
              >
                <div className="flex items-center justify-between border-b border-slate-100 px-2 pt-0.5 pb-2">
                  <span className="text-xs font-bold tracking-wide text-slate-600">
                    目前題目資訊
                  </span>
                  <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                    #{questionNumber}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-col gap-0.5 text-xs">
                  <button
                    type="button"
                    data-testid="mobile-info-instrument"
                    onClick={() => handleJumpToWizardStep('instrument')}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-indigo-50"
                  >
                    <span className="text-slate-500">樂器 / 聲部</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                      {instrumentBadgeText}
                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-info-level"
                    onClick={() => handleJumpToWizardStep('level')}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-indigo-50"
                  >
                    <span className="text-slate-500">難度等級</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                      Level {currentScore.config.level}
                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-info-key"
                    onClick={() => handleJumpToWizardStep('key')}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-indigo-50"
                  >
                    <span className="text-slate-500">調號 / 調式</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                      {currentScore.displayTonalityLabel}
                      <ChevronRight className="h-3.5 w-3.5 text-indigo-400" />
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="mobile-info-time"
                    onClick={() => handleJumpToWizardStep('time')}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-indigo-50"
                  >
                    <span className="text-slate-500">拍號</span>
                    <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-800">
                      {timeSignatureDisplayLabel}
                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    </span>
                  </button>

                  <div
                    data-testid="mobile-info-measures"
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-slate-600"
                  >
                    <span className="text-slate-500">小節數</span>
                    <span className="font-semibold text-slate-700">
                      {currentScore.config.measureCount} 小節
                    </span>
                  </div>
                </div>

                <div className="mt-2 border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    data-testid="mobile-back-to-wizard"
                    onClick={() => handleJumpToWizardStep('instrument')}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>返回調整練習設定</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 寬螢幕（>= 1280px）維持原本的返回設定純圖示按鈕 ＋ 橫向題目資訊麵包屑 */}
          <div className="hidden min-w-0 items-center gap-2 xl:flex">
            <button
              type="button"
              onClick={() => onBackToWizard('instrument')}
              aria-label="返回設定"
              title="返回調整練習設定"
              data-testid="back-to-wizard-button"
              className="inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <span className="h-4 w-px shrink-0 bg-slate-200" />

            {/* 精簡題目資訊麵包屑（點擊各項目可直接跳至該設定步驟） */}
            <div className="flex flex-nowrap items-center gap-0.5 whitespace-nowrap text-xs text-slate-600">
              <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                #{questionNumber}
              </span>
              <button
                type="button"
                onClick={() => onBackToWizard('instrument')}
                title="點擊更換樂器／聲部"
                className="rounded-md px-1.5 py-0.5 font-semibold text-slate-800 transition-colors hover:bg-indigo-50 hover:text-indigo-700"
              >
                {instrumentBadgeText}
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => onBackToWizard('level')}
                title="點擊變更難度等級"
                className="rounded-md px-1.5 py-0.5 font-semibold text-slate-700 transition-colors hover:bg-indigo-50 hover:text-indigo-700"
              >
                Level {currentScore.config.level}
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => onBackToWizard('key')}
                title="點擊變更調號／調式"
                className="rounded-md px-1.5 py-0.5 font-semibold text-indigo-700 transition-colors hover:bg-indigo-50"
              >
                {currentScore.displayTonalityLabel}
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => onBackToWizard('time')}
                title="點擊變更拍號"
                className="rounded-md px-1.5 py-0.5 font-mono font-bold text-slate-700 transition-colors hover:bg-indigo-50 hover:text-indigo-700"
              >
                {timeSignatureDisplayLabel}
              </button>
              <span className="hidden text-slate-300 2xl:inline">·</span>
              <span className="hidden font-medium text-slate-500 2xl:inline">
                {currentScore.config.measureCount} 小節
              </span>
            </div>
          </div>
        </div>

        {/* 中段：播放（停止＋播放選項下拉選單）與視唱評分模式 */}
        <div className="order-2 flex shrink-0 items-center justify-center gap-1.5 sm:order-none sm:gap-2">
          {/* 播放／停止 ＋ 播放選項複合下拉選單（Split Button） */}
          <div ref={playbackMenuRef} className="sm:relative">
            <div className="inline-flex items-stretch rounded-lg shadow-xs">
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={
                  isPlayingOrCountIn
                    ? '停止'
                    : challengePhase === 'studying'
                      ? '立即開彈'
                      : '播放'
                }
                title={
                  isPlayingOrCountIn
                    ? '停止（快捷鍵 Space）'
                    : challengePhase === 'studying'
                      ? '立即開彈（快捷鍵 Space）'
                      : '播放（快捷鍵 Space）'
                }
                data-testid="transport-play-button"
                className={`inline-flex h-8 w-10 items-center justify-center rounded-l-lg text-white transition-colors active:scale-[0.98] ${
                  isPlayingOrCountIn
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {isPlayingOrCountIn ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
              </button>

              <button
                type="button"
                aria-haspopup="true"
                aria-expanded={isPlaybackMenuOpen}
                aria-controls="playback-options-popover"
                aria-label="播放選項"
                data-testid="playback-options-trigger"
                title={`播放選項（${playbackOptionsSummaryTitle}）`}
                onClick={() => {
                  setIsBpmSliderOpen(false);
                  setOpenMenu((prev) =>
                    prev === 'playback' ? null : 'playback'
                  );
                }}
                className={`inline-flex h-8 items-center justify-center rounded-r-lg border-l border-white/25 px-1.5 text-white transition-colors ${
                  isPlayingOrCountIn
                    ? isPlaybackMenuOpen
                      ? 'bg-rose-800'
                      : 'bg-rose-600 hover:bg-rose-700'
                    : isPlaybackMenuOpen
                      ? 'bg-indigo-800'
                      : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    isPlaybackMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {isPlaybackMenuOpen && (
              <div
                id="playback-options-popover"
                role="dialog"
                aria-label="播放選項設定"
                data-testid="playback-options-menu"
                className="absolute inset-x-3 top-full z-50 mt-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:left-0 sm:w-72"
              >
                <div className="border-b border-slate-100 px-2.5 pt-1 pb-1.5">
                  <span className="text-[11px] font-bold tracking-wide text-slate-500">
                    播放選項
                  </span>
                </div>

                <div className="mt-1 flex flex-col gap-0.5">
                  {playbackSwitchItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="switch"
                      aria-checked={item.checked}
                      aria-label={item.ariaLabel}
                      data-testid={item.testId}
                      onClick={item.onToggle}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                            item.checked
                              ? 'bg-indigo-50 text-indigo-600'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold ${
                              item.checked ? 'text-slate-800' : 'text-slate-500'
                            }`}
                          >
                            {item.label}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {item.description}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          item.checked ? 'bg-indigo-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            item.checked ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 視唱評分模式開關／錄音即時狀態與 RMS VU Meter */}
          {isRecordingSession ? (
            <div
              data-testid="toolbar-recording-monitor"
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-xs shadow-2xs"
            >
              {/* 紅點錄音狀態 */}
              <span className="inline-flex items-center gap-1.5 font-bold text-rose-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                <span className="hidden sm:inline">
                  {assessmentState === 'count_in' ? '預備拍' : '錄音中'}
                </span>
              </span>

              {/* 即時麥克風 RMS 音量條（VU Meter） */}
              <div
                data-testid="toolbar-rms-vu-meter"
                aria-label={`即時麥克風音量 ${vuMeterPercent}%`}
                title={`麥克風收音音量（RMS ${micLevelRms.toFixed(3)}）`}
                className="flex items-center gap-0.5"
              >
                {Array.from({ length: 8 }).map((_, idx) => {
                  const threshold = (idx + 1) * 12.5;
                  const lit = vuMeterPercent >= threshold - 6;
                  const barColor =
                    idx >= 6
                      ? 'bg-rose-500'
                      : idx >= 4
                        ? 'bg-amber-500'
                        : 'bg-emerald-500';
                  return (
                    <span
                      key={idx}
                      className={`h-3.5 w-1 rounded-xs transition-colors duration-75 ${
                        lit ? barColor : 'bg-rose-200/70'
                      }`}
                    />
                  );
                })}
              </div>

              {/* 提前停止並評分（正式錄音中可用） */}
              {assessmentState === 'recording' && (
                <button
                  type="button"
                  data-testid="toolbar-stop-recording-button"
                  onClick={onStopAssessmentRecording}
                  title="提前停止錄音並開始分析評分"
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-rose-600 px-2 text-[11px] font-bold text-white transition-colors hover:bg-rose-700"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>停止評分</span>
                </button>
              )}

              {/* 取消本次錄音 */}
              <button
                type="button"
                data-testid="toolbar-cancel-recording-button"
                onClick={onCancelAssessmentRecording}
                title="取消本次錄音並返回準備狀態"
                className="inline-flex h-6 items-center gap-0.5 rounded-md border border-rose-200 bg-white px-1.5 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100"
              >
                <X className="h-3 w-3" />
                <span className="hidden md:inline">取消</span>
              </button>
            </div>
          ) : (
            <div ref={assessmentMenuRef} className="sm:relative">
              <div className="inline-flex items-stretch rounded-lg shadow-xs">
                {/* 左半主按鈕：點擊直接開始錄音評分 */}
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    onStartAssessmentRecording();
                  }}
                  disabled={isAnalyzingPitch}
                  aria-label={
                    isAnalyzingPitch ? '正在分析音高' : '開始視唱評分錄音'
                  }
                  title={
                    isAnalyzingPitch
                      ? '正在分析視唱表現…'
                      : '點擊立即開始錄音評分（右側箭頭可調整錄音防呆設定）'
                  }
                  data-testid="assessment-mode-toggle"
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-l-lg border px-2.5 text-xs font-semibold transition-colors active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${
                    isAssessmentModeActive
                      ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700'
                      : 'border-rose-200 bg-rose-50/80 text-rose-700 hover:border-rose-300 hover:bg-rose-100'
                  }`}
                >
                  {isAnalyzingPitch ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isAssessmentModeActive ? (
                    <Sparkles className="h-3.5 w-3.5" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                  <span className="hidden md:inline">
                    {isAnalyzingPitch
                      ? '分析中'
                      : isAssessmentModeActive
                        ? '評分模式'
                        : '視唱評分'}
                  </span>
                </button>

                {/* 右半下拉箭頭：展開視唱評分選項（開始錄音評分＋錄音防呆開關＋耳機提示） */}
                <button
                  type="button"
                  disabled={isAnalyzingPitch}
                  aria-haspopup="true"
                  aria-expanded={isAssessmentMenuOpen}
                  aria-controls="assessment-options-popover"
                  aria-label="視唱評分選項"
                  data-testid="assessment-options-trigger"
                  title="視唱評分選項與錄音防呆設定"
                  onClick={() => {
                    setIsBpmSliderOpen(false);
                    const willOpen = openMenu !== 'assessment';
                    setOpenMenu(willOpen ? 'assessment' : null);
                    if (willOpen) {
                      onOpenAssessmentOptions?.();
                    }
                  }}
                  className={`inline-flex h-8 items-center justify-center rounded-r-lg border border-l-0 px-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    isAssessmentModeActive
                      ? isAssessmentMenuOpen
                        ? 'border-indigo-800 bg-indigo-800 text-white'
                        : 'border-indigo-600 border-l border-l-white/25 bg-indigo-600 text-white hover:bg-indigo-700'
                      : isAssessmentMenuOpen
                        ? 'border-rose-300 bg-rose-100 text-rose-800'
                        : 'border-rose-200 border-l border-l-rose-200/80 bg-rose-50/80 text-rose-700 hover:border-rose-300 hover:bg-rose-100'
                  }`}
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${
                      isAssessmentMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {isAssessmentMenuOpen && (
                <div
                  id="assessment-options-popover"
                  role="dialog"
                  aria-label="視唱評分選項"
                  data-testid="assessment-options-menu"
                  className="absolute inset-x-3 top-full z-50 mt-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:left-1/2 sm:w-80 sm:-translate-x-1/2"
                >
                  <div className="border-b border-slate-100 px-2 pt-0.5 pb-1.5">
                    <span className="text-[11px] font-bold tracking-wide text-slate-500">
                      視唱評分選項
                    </span>
                  </div>

                  {/* 開始錄音評分主按鈕 */}
                  <div className="mt-2 px-1">
                    <button
                      type="button"
                      data-testid="start-assessment-recording-button"
                      onClick={() => {
                        setOpenMenu(null);
                        onStartAssessmentRecording();
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition-all hover:bg-rose-700 active:scale-[0.98]"
                    >
                      <Mic className="h-4 w-4" />
                      <span>開始錄音評分</span>
                    </button>
                  </div>

                  {/* 兩個錄音防呆 Switch 開關 */}
                  <div className="mt-2 flex flex-col gap-0.5 border-t border-slate-100 pt-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={muteMetronomeDuringRecord}
                      aria-label="錄音時關閉節拍器聲音"
                      data-testid="mute-metronome-during-record-toggle"
                      onClick={onToggleMuteMetronomeDuringRecord}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                            muteMetronomeDuringRecord
                              ? 'bg-indigo-50 text-indigo-600'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          <VolumeX className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold ${
                              muteMetronomeDuringRecord
                                ? 'text-slate-800'
                                : 'text-slate-600'
                            }`}
                          >
                            錄音時關閉節拍器聲音
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            僅保留視覺閃爍與游標
                          </div>
                        </div>
                      </div>

                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          muteMetronomeDuringRecord
                            ? 'bg-indigo-600'
                            : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            muteMetronomeDuringRecord
                              ? 'translate-x-4.5'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={muteGuidePitchDuringRecord}
                      aria-label="錄音時靜音示範音高"
                      data-testid="mute-guide-pitch-during-record-toggle"
                      onClick={onToggleMuteGuidePitchDuringRecord}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                            muteGuidePitchDuringRecord
                              ? 'bg-indigo-50 text-indigo-600'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          <Music2 className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold ${
                              muteGuidePitchDuringRecord
                                ? 'text-slate-800'
                                : 'text-slate-600'
                            }`}
                          >
                            錄音時靜音示範音高
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            防止外放音高干擾麥克風分析
                          </div>
                        </div>
                      </div>

                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          muteGuidePitchDuringRecord
                            ? 'bg-indigo-600'
                            : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            muteGuidePitchDuringRecord
                              ? 'translate-x-4.5'
                              : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {/* 內建 WebView / 非 HTTPS 環境警示 */}
                  {inAppBrowserName && (
                    <div
                      role="alert"
                      data-testid="in-app-browser-warning"
                      className="mt-2 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-relaxed text-rose-900"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>
                        偵測到 <strong>{inAppBrowserName}</strong> 內建瀏覽器，建議改用{' '}
                        <strong>Chrome</strong> 或 <strong>Safari</strong> 開啟以穩定錄音。
                      </span>
                    </div>
                  )}

                  {!inAppBrowserName && isInsecureHttpEnv && (
                    <div
                      role="alert"
                      data-testid="insecure-http-warning"
                      className="mt-2 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-relaxed text-rose-900"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>
                        非 HTTPS 環境可能無法啟用麥克風，請改以 HTTPS 或 localhost 開啟。
                      </span>
                    </div>
                  )}

                  {/* 首次耳機提示 */}
                  {showHeadphoneTip && (
                    <div
                      data-testid="headphone-tip-banner"
                      className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/90 px-2.5 py-2 text-[11px] leading-relaxed text-amber-900"
                    >
                      <div className="flex items-start gap-1.5">
                        <Headphones className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          建議配戴耳機錄音，或開啟上方「錄音時關閉節拍器聲音」避免漏音干擾。
                        </span>
                      </div>
                      {onDismissHeadphoneTip && (
                        <button
                          type="button"
                          onClick={onDismissHeadphoneTip}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-200/60"
                        >
                          知道了
                        </button>
                      )}
                    </div>
                  )}

                  {/* 若正在檢視評分結果，提供退出清除選項 */}
                  {isAssessmentModeActive && (
                    <div className="mt-2 border-t border-slate-100 pt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          onExitAssessmentMode();
                        }}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>退出評分模式並清除結果</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 右段：sm+ 維持單一靠右群組；手機（< sm）拆分為第 1 列右側「下一題」＋ 第 2 列滿寬輔助工具列 */}
        <div className="contents sm:flex sm:shrink-0 sm:items-center sm:justify-end sm:gap-2">
          {/* 下一題（向右箭頭純圖示） */}
          <div className="order-3 flex shrink-0 items-center sm:order-none">
            <button
              type="button"
              onClick={onNextScore}
              aria-label="下一題"
              title="下一題（快捷鍵 N）"
              data-testid="transport-next-button"
              className="inline-flex h-8 w-10 items-center justify-center rounded-lg bg-slate-900 text-white shadow-xs transition-all hover:bg-slate-800 active:scale-[0.96]"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <span className="hidden h-5 w-px bg-slate-200 sm:inline-block" />

          {/* 輔助工具組：給起音 ＋ 節拍器 ＋ 顯示設定 ＋ Seed */}
          <div className="order-4 flex w-full items-center justify-between gap-1.5 border-t border-slate-100 pt-2 sm:order-none sm:w-auto sm:justify-end sm:gap-2 sm:border-t-0 sm:pt-0">
            {/* 給起音（震動音叉純圖示 ＋ 圖示模式下拉清單） */}
            <div ref={tunerMenuRef} className="sm:relative">
              <div className="inline-flex items-stretch rounded-lg border border-emerald-300 bg-emerald-50">
                <button
                  type="button"
                  onClick={onPlayTunerHint}
                  aria-label="給起音"
                  title={`播放給起音：${currentTunerOption.shortLabel}（快捷鍵 T）`}
                  data-testid="tuner-play-button"
                  className={`inline-flex h-8 w-9 items-center justify-center rounded-l-[7px] transition-colors ${
                    isTunerPlaying
                      ? 'bg-emerald-600 text-white'
                      : 'text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  <TuningForkIcon className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={isTunerMenuOpen}
                  aria-controls="tuner-mode-popover"
                  aria-label={`給起音模式：${currentTunerOption.shortLabel}`}
                  title={`給起音模式：${currentTunerOption.shortLabel}（點擊切換）`}
                  data-testid="tuner-mode-trigger"
                  onClick={() => {
                    setIsBpmSliderOpen(false);
                    setOpenMenu((prev) => (prev === 'tuner' ? null : 'tuner'));
                  }}
                  className={`inline-flex h-8 items-center gap-1 rounded-r-[7px] border-l border-emerald-200 px-2 transition-colors ${
                    isTunerMenuOpen
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-white/95 text-emerald-800 hover:bg-white'
                  }`}
                >
                  <TunerModeIcon mode={tunerHintType} className="h-4 w-4" />
                  <ChevronDown
                    className={`h-3 w-3 text-emerald-600/80 transition-transform duration-150 ${
                      isTunerMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {isTunerMenuOpen && (
                <div
                  id="tuner-mode-popover"
                  role="menu"
                  aria-label="選擇給起音模式"
                  data-testid="tuner-mode-menu"
                  className="absolute inset-x-3 top-full z-50 mt-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:left-1/2 sm:w-60 sm:-translate-x-1/2"
                >
                <div className="border-b border-slate-100 px-2.5 pt-1 pb-1.5">
                  <span className="text-[11px] font-bold tracking-wide text-slate-500">
                    給起音模式
                  </span>
                </div>
                <div className="mt-1 flex flex-col gap-0.5">
                  {TUNER_HINT_OPTIONS.map((opt) => {
                    const selected = opt.id === tunerHintType;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        data-testid={`tuner-option-${opt.id}`}
                        onClick={() => {
                          setTunerHintType(opt.id);
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                          selected
                            ? 'bg-emerald-50 text-emerald-900'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                              selected
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            <TunerModeIcon mode={opt.id} className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-semibold ${
                                selected ? 'text-emerald-900' : 'text-slate-800'
                              }`}
                            >
                              {opt.shortLabel}
                            </div>
                            <div className="truncate text-[11px] text-slate-400">
                              {opt.description}
                            </div>
                          </div>
                        </div>
                        {selected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 節拍器按鈕（獨立打拍，按下開始播放自動停止）＋ 上下按鈕速度輸入框（focus 時浮動顯示 absolute Slider） */}
          <div
            ref={bpmControlRef}
            data-testid="bpm-control-stack"
            onBlur={(e) => {
              const nextFocus = e.relatedTarget as Node | null;
              if (nextFocus && !bpmControlRef.current?.contains(nextFocus)) {
                setIsBpmSliderOpen(false);
              }
            }}
            className="flex items-center gap-1 sm:relative sm:gap-1.5"
          >
            {/* 節拍器圖示按鈕：點擊切換獨立打拍 */}
            <button
              type="button"
              onClick={onToggleStandaloneMetronome}
              aria-pressed={isStandaloneMetronomePlaying}
              aria-label={
                isStandaloneMetronomePlaying ? '停止節拍器打拍' : '啟動節拍器打拍'
              }
              title={
                isStandaloneMetronomePlaying
                  ? '停止獨立節拍器打拍（開始演奏時也會自動停止）'
                  : '點擊啟動節拍器打拍確認速度（開始演奏時會自動停止）'
              }
              data-testid="standalone-metronome-button"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-all active:scale-[0.96] ${
                isStandaloneMetronomePlaying
                  ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950'
              }`}
            >
              <MetronomeIcon className="h-4.5 w-4.5" />
            </button>

            <span
              data-testid="tempo-beat-symbol"
              className="inline-flex items-center font-mono text-xs font-bold text-slate-600"
            >
              {currentTimeSigSpec.tempoBeatUnits === 24 ? (
                <>
                  <HalfNoteIcon className="h-3.5 w-2.5" />
                  <span>=</span>
                </>
              ) : currentTimeSigSpec.tempoBeatUnits === 18 ? (
                '♩.='
              ) : currentTimeSigSpec.tempoBeatUnits === 6 ? (
                '♪='
              ) : (
                '♩='
              )}
            </span>

            {/* 內嵌上下三角形微調鈕之速度數值輸入框（錄音進行中鎖定速度以確保快照時間軸一致） */}
            <div
              className={`inline-flex h-8 items-stretch overflow-hidden rounded-lg border bg-white transition-shadow focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 ${
                isRecordingSession
                  ? 'border-slate-200 bg-slate-50 opacity-65'
                  : 'border-slate-300'
              }`}
            >
              <input
                type="text"
                inputMode="numeric"
                disabled={isRecordingSession}
                aria-label="BPM 速度輸入"
                title={
                  isRecordingSession
                    ? '錄音進行中已鎖定速度'
                    : `輸入或微調速度（${MIN_BPM}～${MAX_BPM}）`
                }
                value={displayedBpmInput}
                onFocus={(e) => {
                  if (isRecordingSession) return;
                  setDraftBpm(String(bpm));
                  setOpenMenu(null);
                  setIsBpmSliderOpen(true);
                  e.currentTarget.select();
                }}
                onChange={handleBpmInputChange}
                onBlur={commitBpmDraft}
                onKeyDown={handleBpmInputKeyDown}
                className="w-11 bg-transparent px-1.5 text-center font-mono text-xs font-bold text-slate-900 focus:outline-none disabled:cursor-not-allowed"
              />
              <div className="flex w-5 flex-col border-l border-slate-200 bg-slate-50/80">
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="提高 1 BPM"
                  title="提高 1 BPM"
                  data-testid="bpm-step-up"
                  disabled={isRecordingSession || bpm >= MAX_BPM}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleStepBpm(1)}
                  className="flex flex-1 items-center justify-center border-b border-slate-200/80 text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <svg
                    viewBox="0 0 10 6"
                    className="h-1.5 w-2.5 fill-current"
                    aria-hidden="true"
                  >
                    <path d="M5 0.5L9.5 5.5H0.5L5 0.5Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="降低 1 BPM"
                  title="降低 1 BPM"
                  data-testid="bpm-step-down"
                  disabled={isRecordingSession || bpm <= MIN_BPM}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleStepBpm(-1)}
                  className="flex flex-1 items-center justify-center text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <svg
                    viewBox="0 0 10 6"
                    className="h-1.5 w-2.5 fill-current"
                    aria-hidden="true"
                  >
                    <path d="M5 5.5L0.5 0.5H9.5L5 5.5Z" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Focus 節拍欄位時浮動顯示的 absolute Slider（不影響原版面高度） */}
            {isBpmSliderOpen && !isRecordingSession && (
              <div
                data-testid="bpm-slider-popover"
                className="absolute inset-x-3 top-full z-50 mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:left-1/2 sm:w-56 sm:-translate-x-1/2"
              >
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-500">速度調整</span>
                  <span className="font-mono font-bold text-indigo-600">
                    {bpm}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="BPM 速度滑桿"
                  data-testid="bpm-slider"
                  min={MIN_BPM}
                  max={MAX_BPM}
                  value={bpm}
                  onChange={(e) => {
                    setDraftBpm(null);
                    onBpmChange(Number(e.target.value));
                  }}
                  className="h-1.5 w-full cursor-pointer accent-indigo-600"
                />
                <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>{MIN_BPM}</span>
                  <span>120</span>
                  <span>200</span>
                  <span>{MAX_BPM}</span>
                </div>
              </div>
            )}
          </div>

          {/* 「顯示設定」純圖示下拉清單（游標模式、音符標註、五線譜縮放、消失小節、和聲級數） */}
          <div ref={displayMenuRef} className="sm:relative">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={isDisplayMenuOpen}
              aria-controls="display-settings-popover"
              aria-label="顯示設定"
              data-testid="display-settings-trigger"
              title={`顯示設定（${displaySettingsSummaryTitle}）`}
              onClick={() => {
                setIsBpmSliderOpen(false);
                setOpenMenu((prev) => (prev === 'display' ? null : 'display'));
              }}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 transition-colors ${
                isDisplayMenuOpen
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 shadow-2xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Eye
                className={`h-4 w-4 ${
                  isDisplayMenuOpen ? 'text-indigo-600' : 'text-slate-600'
                }`}
              />
              <ChevronDown
                className={`h-3 w-3 text-slate-400 transition-transform duration-150 ${
                  isDisplayMenuOpen ? 'rotate-180 text-indigo-600' : ''
                }`}
              />
            </button>

            {isDisplayMenuOpen && (
              <div
                id="display-settings-popover"
                role="dialog"
                aria-label="顯示設定"
                data-testid="display-settings-menu"
                className="absolute inset-x-3 top-full z-50 mt-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-slate-900/5 sm:inset-x-auto sm:right-0 sm:w-80"
              >
                <div className="border-b border-slate-100 px-2.5 pt-1 pb-1.5">
                  <span className="text-[11px] font-bold tracking-wide text-slate-500">
                    顯示設定
                  </span>
                </div>

                {/* 1. 游標移動模式（4 段切換） */}
                <div className="px-2.5 pt-2 pb-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Eye className="h-3.5 w-3.5 text-indigo-600" />
                      游標模式
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">
                      {currentCursorDetailLabel}
                    </span>
                  </div>
                  <div
                    role="group"
                    aria-label="游標移動模式"
                    className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs"
                  >
                    {cursorModeOptions.map((opt) => {
                      const active = cursorMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.title}
                          aria-pressed={active}
                          data-testid={`cursor-mode-${opt.id}`}
                          onClick={() => setCursorMode(opt.id)}
                          className={`rounded-md py-1 text-center font-semibold transition-colors ${
                            active
                              ? opt.id === 'off'
                                ? 'bg-slate-600 text-white shadow-2xs'
                                : 'bg-rose-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-white hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. 音符底下標註（水平按鈕：首調 / 固定調[唱名・音名] / 簡譜 / 節拍 / 關） */}
                <div className="border-t border-slate-100 px-2.5 py-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Type
                        className={`h-3.5 w-3.5 ${
                          noteAnnotation !== 'off'
                            ? 'text-indigo-600'
                            : 'text-slate-400'
                        }`}
                      />
                      音符標註
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">
                      {currentAnnotationLabel}
                    </span>
                  </div>

                  <div
                    role="group"
                    aria-label="音符標註模式"
                    className="grid grid-cols-5 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs"
                  >
                    {annotationPrimaryButtons.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.title}
                        aria-pressed={opt.active}
                        data-testid={`annotation-mode-${opt.id}`}
                        onClick={opt.onSelect}
                        className={`rounded-md py-1 text-center font-semibold transition-colors ${
                          opt.active
                            ? opt.id === 'off'
                              ? 'bg-slate-600 text-white shadow-2xs'
                              : 'bg-indigo-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* 固定調子選項：唱名（Do Re Mi） vs 音名（C D E） */}
                  {isFixedAnnotationActive && (
                    <div
                      data-testid="annotation-fixed-suboptions"
                      className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/70 px-2 py-1"
                    >
                      <span className="text-[11px] font-semibold text-indigo-700">
                        固定調顯示
                      </span>
                      <div
                        role="group"
                        aria-label="固定調顯示方式"
                        className="inline-grid grid-cols-2 gap-1 rounded-md border border-indigo-200/80 bg-white p-0.5 text-[11px]"
                      >
                        <button
                          type="button"
                          aria-pressed={noteAnnotation === 'solfege_fixed'}
                          data-testid="annotation-fixed-sub-solfege_fixed"
                          title="固定調唱名（C 永遠唱 Do）"
                          onClick={() => handleSelectFixedSubMode('solfege_fixed')}
                          className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
                            noteAnnotation === 'solfege_fixed'
                              ? 'bg-indigo-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-800'
                          }`}
                        >
                          唱名
                        </button>
                        <button
                          type="button"
                          aria-pressed={noteAnnotation === 'pitch_names'}
                          data-testid="annotation-fixed-sub-pitch_names"
                          title="絕對音名（C D E F G A B）"
                          onClick={() => handleSelectFixedSubMode('pitch_names')}
                          className={`rounded px-2.5 py-0.5 font-semibold transition-colors ${
                            noteAnnotation === 'pitch_names'
                              ? 'bg-indigo-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-indigo-50 hover:text-indigo-800'
                          }`}
                        >
                          音名
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. 五線譜縮放滑桿（50%～200% 無水平捲軸） */}
                <div className="border-t border-slate-100 px-2.5 py-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <ZoomIn
                        className={`h-3.5 w-3.5 ${
                          scoreZoom !== 100 ? 'text-indigo-600' : 'text-slate-400'
                        }`}
                      />
                      五線譜縮放
                    </span>
                    <button
                      type="button"
                      data-testid="score-zoom-reset"
                      title="點擊重設縮放為 100%"
                      onClick={() => setScoreZoom(100)}
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold transition-colors ${
                        scoreZoom !== 100
                          ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                      }`}
                    >
                      {scoreZoom}%
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="縮小五線譜 10%"
                      title="縮小 10%"
                      onClick={() => setScoreZoom(scoreZoom - 10)}
                      className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="range"
                      aria-label="五線譜縮放滑桿"
                      data-testid="score-zoom-slider"
                      min={50}
                      max={200}
                      step={5}
                      value={scoreZoom}
                      onChange={(e) => setScoreZoom(Number(e.target.value))}
                      className="flex-1 accent-indigo-600"
                    />
                    <button
                      type="button"
                      aria-label="放大五線譜 10%"
                      title="放大 10%"
                      onClick={() => setScoreZoom(scoreZoom + 10)}
                      className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 4 & 5. 消失小節 Switch、和聲級數 Switch */}
                <div className="flex flex-col gap-0.5 border-t border-slate-100 pt-1">
                  {displaySwitchItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="switch"
                      aria-checked={item.checked}
                      aria-label={item.ariaLabel}
                      data-testid={item.testId}
                      onClick={item.onToggle}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                            item.checked
                              ? 'bg-indigo-50 text-indigo-600'
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold ${
                              item.checked ? 'text-slate-800' : 'text-slate-500'
                            }`}
                          >
                            {item.label}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {item.description}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          item.checked ? 'bg-indigo-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            item.checked ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <span className="hidden h-5 w-px bg-slate-200 sm:inline-block" />

          {/* Seed 一鍵複製（僅顯示複製圖示 + Seed，點擊後由畫布右上角 Alert 顯示複製訊息與數字） */}
          <button
            type="button"
            onClick={() => onCopySeed(currentScore.seed)}
            aria-label="複製 Seed"
            data-testid="copy-seed-button"
            title="點擊複製此題 Seed 供日後重現同一首樂譜"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2 font-mono text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-white hover:text-slate-900 sm:px-2.5"
          >
            <Copy className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Seed</span>
          </button>

          {/* 分享這題（行動端呼叫 navigator.share，桌機端複製網址） */}
          <button
            type="button"
            onClick={onShareScore}
            aria-label="分享這題"
            data-testid="toolbar-share-button"
            title="產生含 Seed 與設定的分享連結"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700 sm:px-2.5"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden md:inline">分享</span>
          </button>

          {/* 選配式帳號狀態選單（未登入顯示登入按鈕／已登入顯示頭像與歷程選單） */}
          <AccountMenu compact />
          </div>
        </div>
      </div>

      {/* ==================== 第二層（僅 SATB 四部視唱顯示）：四聲部即時聚焦／靜音混音列 ==================== */}
      {currentScore.isSatb && (
        <div className="flex flex-wrap items-center justify-center gap-2 border-t border-indigo-100 bg-indigo-50/40 px-3 py-1.5 sm:px-6">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <Headphones className="h-3.5 w-3.5 text-indigo-600" />
            <span>
              SATB 聲部混音
              <span className="hidden sm:inline">（點名稱聚焦、點喇叭靜音）</span>：
            </span>
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {VOCAL_PART_IDS.map((partId) => {
              const part = VOCAL_PARTS[partId];
              const isMuted = satbMixer.mutedParts[partId];
              const isFocused = satbMixer.focusedPart === partId;

              return (
                <div
                  key={partId}
                  className={`inline-flex items-center overflow-hidden rounded-lg border text-xs transition-all ${
                    isFocused
                      ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                      : isMuted
                        ? 'border-slate-200 bg-slate-100 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleSatbFocus(partId)}
                    title={`點擊聚焦強化 ${part.name}`}
                    className={`px-2.5 py-1 font-semibold transition-colors ${
                      isFocused ? 'hover:bg-indigo-700' : 'hover:bg-slate-50'
                    }`}
                  >
                    {part.shortLabel} · {part.name.split(' ')[0]}
                  </button>
                  <button
                    type="button"
                    aria-label={`${isMuted ? '取消靜音' : '靜音'} ${part.name}`}
                    aria-pressed={isMuted}
                    onClick={() => onToggleSatbMute(partId)}
                    className={`border-l px-2 py-1 transition-colors ${
                      isFocused
                        ? 'border-indigo-400/50 hover:bg-indigo-700'
                        : 'border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {isMuted ? (
                      <VolumeX className="h-3.5 w-3.5 text-rose-500" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
}
