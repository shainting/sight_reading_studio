'use client';

/**
 * 練習主介面容器（Practice Studio）
 * 負責：
 * 1. 橋接 ScoreAudioPlayer 與 Zustand Store 的即時播放回呼
 * 2. 管理視奏挑戰模式的倒數讀譜計時器與倒數歸零自動開彈
 * 3. 監聽全域鍵盤快捷鍵（Space 播放／暫停、N 下一題、R 重頭播放）
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Music2 } from 'lucide-react';
import type { ScoreEvent, VocalPartId, VoiceId } from '@/engine/types';
import { VOCAL_PARTS } from '@/engine/musicTheory';
import { getScoreAudioPlayer } from '@/engine/audioPlayer';
import {
  clampBpm,
  usePracticeStore,
  type WizardStep,
} from '@/store/usePracticeStore';
import { PracticeToolbar } from './PracticeToolbar';
import { ChallengeBanner } from './ChallengeBanner';
import { ScoreRenderer } from './ScoreRenderer';

export function PracticeStudio() {
  const {
    currentScore,
    bpm,
    metronomeEnabled,
    countInEnabled,
    cursorMode,
    scoreZoom,
    noteAnnotation,
    showHarmonyHints,
    disappearingMeasures,
    satbMixer,
    challengeMode,
    challengePhase,
    studyDurationSec,
    studyRemainingSec,
    playbackStatus,
    cursor,
    generateNextScore,
    backToWizard,
    setBpm,
    setPitchSoundEnabled,
    setMetronomeEnabled,
    setCountInEnabled,
    setLoopEnabled,
    toggleSatbMute,
    toggleSatbFocus,
    resetSatbMixer,
    setChallengeMode,
    setChallengePhase,
    setStudyRemainingSec,
    setPlaybackStatus,
    setCountInBeat,
    setCursor,
  } = usePracticeStore();

  const playerRef = useRef<ReturnType<typeof getScoreAudioPlayer> | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const tunerTimerRef = useRef<number | null>(null);

  const [previewedEventId, setPreviewedEventId] = useState<string | null>(null);
  const [pitchToast, setPitchToast] = useState<string | null>(null);
  const [isTunerPlaying, setIsTunerPlaying] = useState<boolean>(false);
  const [isStandaloneMetronomePlaying, setIsStandaloneMetronomePlaying] =
    useState<boolean>(false);

  // 1. 掛載與綁定 ScoreAudioPlayer 回呼
  useEffect(() => {
    const player = getScoreAudioPlayer();
    playerRef.current = player;

    player.setCallbacks({
      onStatusChange: (status) => {
        setPlaybackStatus(status);
        if (status === 'playing' || status === 'count-in') {
          const st = usePracticeStore.getState();
          if (st.challengeMode && st.challengePhase !== 'playing') {
            st.setChallengePhase('playing');
          }
        }
      },
      onCountInBeat: (beat, total) => {
        setCountInBeat(beat !== null ? { beat, total } : null);
      },
      onCursorUpdate: (nextCursor) => {
        setCursor(nextCursor);
      },
      onComplete: () => {
        const st = usePracticeStore.getState();
        if (st.challengeMode) {
          st.setChallengePhase('completed');
        }
      },
      onStandaloneMetronomeChange: (active) => {
        setIsStandaloneMetronomePlaying(active);
      },
    });

    return () => {
      player.stop();
    };
  }, [setPlaybackStatus, setCountInBeat, setCursor]);

  // 2. 每當切換新樂譜時載入至音訊播放器
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !currentScore) return;
    const st = usePracticeStore.getState();
    player.loadScore(currentScore, {
      bpm: st.bpm,
      pitchSoundEnabled: st.pitchSoundEnabled,
      metronomeEnabled: st.metronomeEnabled,
      countInEnabled: st.countInEnabled,
      loopEnabled: st.loopEnabled,
    });
    player.setSatbMixer(st.satbMixer);
  }, [currentScore]);

  // 2b. 同步 BPM 變更（包含初次載入 localStorage 還原後）至音訊引擎
  useEffect(() => {
    playerRef.current?.setBpm(bpm);
  }, [bpm]);

  // 3. 視奏挑戰模式倒數讀譜計時器（每秒遞減，歸零自動觸發播放）
  useEffect(() => {
    if (!challengeMode || challengePhase !== 'studying' || !currentScore) {
      return;
    }

    if (studyRemainingSec <= 0) {
      setChallengePhase('playing');
      void playerRef.current?.play();
      return;
    }

    const timerId = window.setTimeout(() => {
      const nextSec = studyRemainingSec - 1;
      setStudyRemainingSec(nextSec);
    }, 1000);

    return () => window.clearTimeout(timerId);
  }, [
    challengeMode,
    challengePhase,
    studyRemainingSec,
    currentScore,
    setChallengePhase,
    setStudyRemainingSec,
  ]);

  // 動作處理函式
  const handleTogglePlay = useCallback(async () => {
    const st = usePracticeStore.getState();
    if (st.challengeMode && st.challengePhase === 'studying') {
      st.setChallengePhase('playing');
      st.setStudyRemainingSec(0);
      await playerRef.current?.play();
      return;
    }
    await playerRef.current?.togglePlayPause();
  }, []);

  const handleReplay = useCallback(async () => {
    const st = usePracticeStore.getState();
    if (st.challengeMode) {
      st.setChallengePhase('playing');
    }
    await playerRef.current?.replay();
  }, []);

  const handleStop = useCallback(() => {
    playerRef.current?.stop();
    const st = usePracticeStore.getState();
    if (st.challengeMode) {
      st.setChallengePhase('idle');
    }
  }, []);

  const handleNextScore = useCallback(async () => {
    playerRef.current?.stop();
    // 趁點擊「下一題」手勢維持音訊解鎖狀態，使挑戰模式倒數歸零可自動開播
    try {
      await playerRef.current?.ensureAudioUnlocked();
    } catch {
      // 忽略瀏覽器政策限制
    }
    generateNextScore();
  }, [generateNextScore]);

  const handleBackToWizard = useCallback(
    (step?: WizardStep) => {
      playerRef.current?.stop();
      backToWizard(step);
    },
    [backToWizard]
  );

  const handleBpmChange = useCallback(
    (nextBpm: number) => {
      const clamped = clampBpm(nextBpm);
      setBpm(clamped);
      playerRef.current?.setBpm(clamped);
    },
    [setBpm]
  );

  const handleTogglePitchSound = useCallback(() => {
    const next = !usePracticeStore.getState().pitchSoundEnabled;
    setPitchSoundEnabled(next);
    playerRef.current?.setPitchSoundEnabled(next);
  }, [setPitchSoundEnabled]);

  const handleToggleMetronome = useCallback(() => {
    const next = !usePracticeStore.getState().metronomeEnabled;
    setMetronomeEnabled(next);
    playerRef.current?.setMetronomeEnabled(next);
  }, [setMetronomeEnabled]);

  const handleToggleCountIn = useCallback(() => {
    const next = !usePracticeStore.getState().countInEnabled;
    setCountInEnabled(next);
    playerRef.current?.setCountInEnabled(next);
  }, [setCountInEnabled]);

  const handleToggleLoop = useCallback(() => {
    const next = !usePracticeStore.getState().loopEnabled;
    setLoopEnabled(next);
    playerRef.current?.setLoopEnabled(next);
  }, [setLoopEnabled]);

  const handleToggleStandaloneMetronome = useCallback(async () => {
    await playerRef.current?.toggleStandaloneMetronome();
  }, []);

  const handleCancelChallenge = useCallback(() => {
    playerRef.current?.stop();
    setChallengeMode(false);
  }, [setChallengeMode]);

  const handleToggleSatbMute = useCallback(
    (part: VocalPartId) => {
      const next = toggleSatbMute(part);
      playerRef.current?.setSatbMixer(next);
    },
    [toggleSatbMute]
  );

  const handleToggleSatbFocus = useCallback(
    (part: VocalPartId) => {
      const next = toggleSatbFocus(part);
      playerRef.current?.setSatbMixer(next);
    },
    [toggleSatbFocus]
  );

  const handleResetSatbMixer = useCallback(() => {
    const next = resetSatbMixer();
    playerRef.current?.setSatbMixer(next);
  }, [resetSatbMixer]);

  // 給起音按鈕（快捷鍵 T）：依選擇之起音模式播放主音／主和弦／開場首音
  const handlePlayTunerHint = useCallback(async () => {
    const st = usePracticeStore.getState();
    if (!st.currentScore || !playerRef.current) return;

    const plan = await playerRef.current.playTunerHint(
      st.currentScore,
      st.tunerHintType
    );

    setIsTunerPlaying(true);
    setPitchToast(`給起音 · ${plan.description}`);

    if (tunerTimerRef.current !== null) {
      window.clearTimeout(tunerTimerRef.current);
    }
    tunerTimerRef.current = window.setTimeout(() => {
      setIsTunerPlaying(false);
    }, Math.round(plan.totalDurationSec * 1000));

    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }
    previewTimerRef.current = window.setTimeout(() => {
      setPitchToast(null);
    }, Math.max(1800, Math.round(plan.totalDurationSec * 1000) + 400));
  }, []);

  // 點擊五線譜音符試聽該音符（或和弦）音高
  const handleNoteClick = useCallback(
    async (event: ScoreEvent, voiceId: VoiceId) => {
      if (event.isRest || event.pitches.length === 0 || !playerRef.current) return;

      const toneNotes = event.pitches.map((p) => p.toneNote);
      await playerRef.current.previewNotes(toneNotes, 0.72, 0.85);

      const pitchNames = event.pitches
        .map(
          (p) =>
            `${p.step}${p.accidental === '#' ? '♯' : p.accidental === 'b' ? '♭' : ''}${p.octave}`
        )
        .join(' · ');

      const voicePrefix =
        voiceId === 'soprano' ||
        voiceId === 'alto' ||
        voiceId === 'tenor' ||
        (voiceId === 'bass' && usePracticeStore.getState().currentScore?.isSatb)
          ? `（${VOCAL_PARTS[voiceId].name.split(' ')[0]}）`
          : '';

      setPreviewedEventId(event.id);
      setPitchToast(`試聽音高${voicePrefix}：${pitchNames}`);

      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      previewTimerRef.current = window.setTimeout(() => {
        setPreviewedEventId(null);
        setPitchToast(null);
      }, 900);
    },
    []
  );

  // 卸載時清理計時器
  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      if (tunerTimerRef.current !== null) {
        window.clearTimeout(tunerTimerRef.current);
      }
    };
  }, []);

  // 當使用者在挑戰模式下拉選單修改讀譜秒數時，若正處於倒數或閒置狀態可立即套用
  useEffect(() => {
    if (challengeMode && challengePhase === 'studying') {
      setStudyRemainingSec(studyDurationSec);
    }
  }, [studyDurationSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4. 全域鍵盤快捷鍵：Space 播放/暫停、N 下一題、R 重頭播放
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName.toLowerCase();
        const inputType =
          tag === 'input' ? (target as HTMLInputElement).type.toLowerCase() : '';
        const isTextInput =
          (tag === 'input' &&
            inputType !== 'range' &&
            inputType !== 'checkbox' &&
            inputType !== 'button') ||
          tag === 'textarea' ||
          tag === 'select' ||
          target.isContentEditable;
        if (isTextInput) {
          return;
        }
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        void handleNextScore();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        void handleReplay();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        void handlePlayTunerHint();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleNextScore, handleReplay, handlePlayTunerHint]);

  if (!currentScore) {
    return null;
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-white">
      {/* 全寬貼頂雙層練習工具列 */}
      <PracticeToolbar
        onTogglePlay={() => void handleTogglePlay()}
        onReplay={() => void handleReplay()}
        onStop={handleStop}
        onPlayTunerHint={() => void handlePlayTunerHint()}
        onNextScore={() => void handleNextScore()}
        onBackToWizard={handleBackToWizard}
        onBpmChange={handleBpmChange}
        onTogglePitchSound={handleTogglePitchSound}
        onToggleMetronome={handleToggleMetronome}
        onToggleCountIn={handleToggleCountIn}
        onToggleLoop={handleToggleLoop}
        onToggleStandaloneMetronome={() => void handleToggleStandaloneMetronome()}
        onToggleSatbMute={handleToggleSatbMute}
        onToggleSatbFocus={handleToggleSatbFocus}
        onResetSatbMixer={handleResetSatbMixer}
        isTunerPlaying={isTunerPlaying}
        isStandaloneMetronomePlaying={isStandaloneMetronomePlaying}
      />

      {/* 全寬無框五線譜主畫布（含右上角不遮擋工具列之 absolute 試聽提示與狀態橫幅） */}
      <div className="relative flex w-full flex-1 flex-col">
        {/* 給起音／點擊音符即時試聽音高浮動提示（absolute 定位於畫布右上角，不擠動排版亦不遮擋頂部工具列） */}
        {pitchToast && (
          <div
            role="status"
            data-testid="pitch-toast"
            className="pointer-events-none absolute top-3 right-5 z-40 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/95 px-4 py-2 text-xs font-semibold text-emerald-900 shadow-md backdrop-blur-xs"
          >
            <Music2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>{pitchToast}</span>
          </div>
        )}

        {/* 視奏挑戰倒數 / 預備拍視覺指示 / 播放進度列（僅於需要時顯示，閒置不佔高度） */}
        <div className="mx-auto w-full max-w-5xl px-4 pt-3 empty:hidden sm:px-6">
          <ChallengeBanner
            onSkipCountdownAndPlay={() => void handleTogglePlay()}
            onCancelChallenge={handleCancelChallenge}
            onNextScore={() => void handleNextScore()}
          />
        </div>

        {/* 開闊純白五線譜主畫布 */}
        <div className="w-full flex-1 px-2 py-6 sm:px-6 sm:py-10">
          <ScoreRenderer
            score={currentScore}
            cursor={cursor}
            playbackStatus={playbackStatus}
            cursorMode={cursorMode}
            zoom={scoreZoom}
            noteAnnotation={noteAnnotation}
            disappearingMeasures={disappearingMeasures}
            showHarmonyHints={showHarmonyHints}
            satbMixer={satbMixer}
            onNoteClick={(ev, vId) => void handleNoteClick(ev, vId)}
            previewedEventId={previewedEventId}
          />
        </div>
      </div>

      {/* 極簡底部鍵盤快捷鍵速查列 */}
      <footer className="w-full border-t border-slate-100 bg-slate-50/50 px-4 py-2 text-[11px] text-slate-400 sm:px-6">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
              <Keyboard className="h-3.5 w-3.5" />
              快捷鍵：
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                Space
              </kbd>
              播放 / 暫停
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                T
              </kbd>
              給起音
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                N
              </kbd>
              下一題
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                R
              </kbd>
              重頭播放
            </span>
            <span className="text-emerald-600/90">· 點擊五線譜音符可試聽音高</span>
          </div>
          <span className="text-[11px] text-slate-400">
            SightRead Studio · VexFlow 4 SVG + Tone.js Transport
          </span>
        </div>
      </footer>
    </div>
  );
}
