'use client';

/**
 * 練習主介面容器（Practice Studio）
 * 負責：
 * 1. 橋接 ScoreAudioPlayer 與 Zustand Store 的即時播放回呼
 * 2. 管理視奏挑戰模式的倒數讀譜計時器與倒數歸零自動開彈
 * 3. 監聽全域鍵盤快捷鍵（Space 播放／停止、T 給起音、N 下一題）
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Keyboard, Music2, X } from 'lucide-react';
import type { ScoreEvent, VocalPartId, VoiceId } from '@/engine/types';
import { formatAccidentalGlyph, VOCAL_PARTS } from '@/engine/musicTheory';
import { getScoreAudioPlayer } from '@/engine/audioPlayer';
import { assessPerformance } from '@/engine/assessmentEngine';
import type { AssessmentStrictness } from '@/engine/assessmentTypes';
import type { PitchFrame } from '@/engine/pitchDetection';
import {
  RecorderError,
  SightSingingRecorder,
  type RecordedAudioResult,
} from '@/engine/recorder';
import {
  buildScoreTimeline,
  type ScoreTimeline,
} from '@/engine/scoreTimeline';
import type {
  PitchWorkerRequest,
  PitchWorkerResponse,
} from '@/workers/pitchWorker';
import {
  clampBpm,
  usePracticeStore,
  type WizardStep,
} from '@/store/usePracticeStore';
import { PracticeToolbar } from './PracticeToolbar';
import { ChallengeBanner } from './ChallengeBanner';
import { ScoreRenderer } from './ScoreRenderer';
import { PitchPianoRoll, type PitchRollStatus } from './PitchPianoRoll';

export function PracticeStudio() {
  const {
    currentScore,
    bpm,
    metronomeEnabled,
    countInEnabled,
    cursorMode,
    scoreZoom,
    noteAnnotation,
    showMeasureNumbers,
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
    setSubdivideMetronomeBeat,
    setCountInEnabled,
    setLoopEnabled,
    toggleSatbMute,
    toggleSatbFocus,
    setChallengeMode,
    setChallengePhase,
    setStudyRemainingSec,
    setPlaybackStatus,
    setCountInBeat,
    setCursor,
  } = usePracticeStore();

  const playerRef = useRef<ReturnType<typeof getScoreAudioPlayer> | null>(null);
  const recorderRef = useRef<SightSingingRecorder | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerJobIdRef = useRef<number>(0);
  const recordingSessionActiveRef = useRef<boolean>(false);
  const naturalEndAudioTimeRef = useRef<number | null>(null);
  const recordingTimelineRef = useRef<ScoreTimeline | null>(null);

  const previewTimerRef = useRef<number | null>(null);
  const tunerTimerRef = useRef<number | null>(null);
  const seedAlertTimerRef = useRef<number | null>(null);

  const [previewedEventId, setPreviewedEventId] = useState<string | null>(null);
  const [pitchToast, setPitchToast] = useState<string | null>(null);
  const [seedAlert, setSeedAlert] = useState<{ seed: number } | null>(null);
  const [recorderAlert, setRecorderAlert] = useState<string | null>(null);
  const [isTunerPlaying, setIsTunerPlaying] = useState<boolean>(false);
  const [isStandaloneMetronomePlaying, setIsStandaloneMetronomePlaying] =
    useState<boolean>(false);

  // 視唱錄音與離線音高分析（Piano Roll）狀態
  const [pianoRollStatus, setPianoRollStatus] =
    useState<PitchRollStatus | null>(null);
  const [isWaitingCountIn, setIsWaitingCountIn] = useState<boolean>(false);
  const [analysisProgress, setAnalysisProgress] = useState<number>(0);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [activeTimeline, setActiveTimeline] = useState<ScoreTimeline | null>(
    null
  );
  const [pitchFrames, setPitchFrames] = useState<PitchFrame[]>([]);
  const [recordedDurationSec, setRecordedDurationSec] = useState<
    number | undefined
  >(undefined);
  const [recordedSampleRate, setRecordedSampleRate] = useState<number | null>(
    null
  );

  // 視唱評分除錯檢驗控制（純函式即時重算，不重新執行音高分析 Worker）
  const [assessmentStrictness, setAssessmentStrictness] =
    useState<AssessmentStrictness>('moderate');
  const [autoCalibrateLatency, setAutoCalibrateLatency] =
    useState<boolean>(true);
  const [octaveTolerance, setOctaveTolerance] = useState<boolean>(true);

  const assessmentResult = useMemo(() => {
    if (pianoRollStatus !== 'ready' || !activeTimeline) {
      return null;
    }
    return assessPerformance(activeTimeline.notes, pitchFrames, {
      bpm: activeTimeline.bpm,
      strictness: assessmentStrictness,
      autoCalibrateLatency,
      octaveTolerance,
    });
  }, [
    pianoRollStatus,
    activeTimeline,
    pitchFrames,
    assessmentStrictness,
    autoCalibrateLatency,
    octaveTolerance,
  ]);

  // 安全終止背景音高分析 Worker
  const terminatePitchWorker = useCallback(() => {
    workerJobIdRef.current += 1;
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
  }, []);

  // 將錄音完成的 PCM 交付 Web Worker 進行離線音高萃取
  const runPitchAnalysisInWorker = useCallback(
    (recorded: RecordedAudioResult, timeline: ScoreTimeline) => {
      terminatePitchWorker();

      if (recorded.pcm.length === 0) {
        setPianoRollStatus('error');
        setAnalysisError('未擷取到有效音訊資料，請確認麥克風音量後重試。');
        return;
      }

      const jobId = workerJobIdRef.current;
      setActiveTimeline(timeline);
      setRecordedDurationSec(recorded.durationSec);
      setRecordedSampleRate(recorded.sampleRate);
      setPitchFrames([]);
      setAnalysisProgress(0);
      setAnalysisError(null);
      setPianoRollStatus('analyzing');

      let worker: Worker;
      try {
        worker = new Worker(
          new URL('../workers/pitchWorker.ts', import.meta.url),
          { type: 'module' }
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? `無法建立音高分析 Worker：${err.message}`
            : '目前瀏覽器不支援 Web Worker 音高分析。';
        setPianoRollStatus('error');
        setAnalysisError(msg);
        return;
      }

      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<PitchWorkerResponse>) => {
        const data = event.data;
        if (!data || data.jobId !== workerJobIdRef.current) return;

        if (data.type === 'progress') {
          setAnalysisProgress(data.percent);
        } else if (data.type === 'result') {
          setPitchFrames(data.frames);
          setAnalysisProgress(100);
          setPianoRollStatus('ready');
          worker.terminate();
          if (workerRef.current === worker) {
            workerRef.current = null;
          }
        } else if (data.type === 'error') {
          setAnalysisError(data.message);
          setPianoRollStatus('error');
          worker.terminate();
          if (workerRef.current === worker) {
            workerRef.current = null;
          }
        }
      };

      worker.onerror = (event) => {
        if (jobId !== workerJobIdRef.current) return;
        setAnalysisError(
          event.message || '離線音高分析 Worker 執行時發生錯誤。'
        );
        setPianoRollStatus('error');
        worker.terminate();
        if (workerRef.current === worker) {
          workerRef.current = null;
        }
      };

      const request: PitchWorkerRequest = {
        type: 'analyze',
        jobId,
        pcm: recorded.pcm,
        sampleRate: recorded.sampleRate,
      };
      // 以 Transferable 零拷貝傳送 Float32Array 底層緩衝，避免卡頓主執行緒
      worker.postMessage(request, [recorded.pcm.buffer]);
    },
    [terminatePitchWorker]
  );

  // 結束目前錄音（支援曲目自然結束或使用者手動停止）並立即啟動分析
  const finalizeRecordingSession = useCallback(
    (endAudioTimeSec?: number | null) => {
      if (!recordingSessionActiveRef.current) return;
      recordingSessionActiveRef.current = false;
      playerRef.current?.setRecordingMode(false);
      setIsWaitingCountIn(false);

      const recorder = recorderRef.current;
      const timeline = recordingTimelineRef.current;
      naturalEndAudioTimeRef.current = null;

      if (!recorder) return;

      if (!recorder.hasReachedScoreStart()) {
        // 尚在預備拍就手動停止：取消錄音並釋放麥克風，不進入分析
        recorder.abort();
        setPianoRollStatus(null);
        setRecorderAlert('已於預備拍期間取消錄音。');
        return;
      }

      const recorded = recorder.stop(endAudioTimeSec);
      if (timeline) {
        runPitchAnalysisInWorker(recorded, timeline);
      }
    },
    [runPitchAnalysisInWorker]
  );

  // 中止錄音與分析（切題、返回設定或元件卸載時呼叫）
  const cancelRecordingAndAnalysis = useCallback(() => {
    recordingSessionActiveRef.current = false;
    naturalEndAudioTimeRef.current = null;
    recordingTimelineRef.current = null;
    playerRef.current?.setRecordingMode(false);
    recorderRef.current?.abort();
    terminatePitchWorker();
    setIsWaitingCountIn(false);
    setPianoRollStatus(null);
    setPitchFrames([]);
    setActiveTimeline(null);
    setRecordedDurationSec(undefined);
    setRecordedSampleRate(null);
    setAnalysisProgress(0);
    setAnalysisError(null);
  }, [terminatePitchWorker]);

  // 1. 掛載與綁定 ScoreAudioPlayer 回呼
  useEffect(() => {
    const player = getScoreAudioPlayer();
    playerRef.current = player;
    if (!recorderRef.current) {
      recorderRef.current = new SightSingingRecorder();
    }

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
      onScoreStartAudioTime: (audioTimeSec) => {
        if (!recordingSessionActiveRef.current) return;
        recorderRef.current?.markScoreStart(audioTimeSec);
        setIsWaitingCountIn(false);
      },
      onScoreEndAudioTime: (audioTimeSec) => {
        if (!recordingSessionActiveRef.current) return;
        naturalEndAudioTimeRef.current = audioTimeSec;
      },
      onComplete: () => {
        const st = usePracticeStore.getState();
        if (st.challengeMode) {
          st.setChallengePhase('completed');
        }
        if (recordingSessionActiveRef.current) {
          finalizeRecordingSession(naturalEndAudioTimeRef.current);
        }
      },
      onStandaloneMetronomeChange: (active) => {
        setIsStandaloneMetronomePlaying(active);
      },
    });

    return () => {
      recordingSessionActiveRef.current = false;
      player.setRecordingMode(false);
      player.stop();
      recorderRef.current?.abort();
      terminatePitchWorker();
    };
  }, [
    setPlaybackStatus,
    setCountInBeat,
    setCursor,
    finalizeRecordingSession,
    terminatePitchWorker,
  ]);

  // 2. 每當切換新樂譜時載入至音訊播放器
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !currentScore) return;
    const st = usePracticeStore.getState();
    player.loadScore(currentScore, {
      bpm: st.bpm,
      pitchSoundEnabled: st.pitchSoundEnabled,
      metronomeEnabled: st.metronomeEnabled,
      subdivideMetronomeBeat: st.subdivideMetronomeBeat,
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

  // 動作處理函式：播放／停止切換（播放中按下即停止並重置游標，再次按下從頭播放）
  const handleTogglePlay = useCallback(async () => {
    const st = usePracticeStore.getState();
    // 若正在錄音中按下停止鍵（或 Space），視同手動結束錄音並觸發分析
    if (recordingSessionActiveRef.current) {
      playerRef.current?.stop();
      finalizeRecordingSession(null);
      if (st.challengeMode) {
        st.setChallengePhase('idle');
      }
      return;
    }
    if (st.challengeMode && st.challengePhase === 'studying') {
      st.setChallengePhase('playing');
      st.setStudyRemainingSec(0);
      await playerRef.current?.play();
      return;
    }
    if (st.playbackStatus === 'playing' || st.playbackStatus === 'count-in') {
      playerRef.current?.stop();
      if (st.challengeMode) {
        st.setChallengePhase('idle');
      }
      return;
    }
    if (st.playbackStatus === 'paused') {
      await playerRef.current?.replay();
      return;
    }
    await playerRef.current?.play();
  }, [finalizeRecordingSession]);

  // 動作處理函式：開始／停止視唱同步錄音
  const handleToggleRecord = useCallback(async () => {
    const player = playerRef.current;
    const st = usePracticeStore.getState();
    if (!player || !st.currentScore) return;

    // 錄音進行中再次點擊 → 手動停止並進入音高分析
    if (recordingSessionActiveRef.current) {
      player.stop();
      finalizeRecordingSession(null);
      if (st.challengeMode) {
        st.setChallengePhase('idle');
      }
      return;
    }

    if (!recorderRef.current) {
      recorderRef.current = new SightSingingRecorder();
    }

    setRecorderAlert(null);
    setAnalysisError(null);
    terminatePitchWorker();

    // 先停止既有播放或獨立節拍器，並解鎖 Web Audio 以取得共用 AudioContext
    player.stop();
    try {
      await player.ensureAudioUnlocked();
      await recorderRef.current.prepareAndStart(player.getRawAudioContext());
    } catch (error) {
      const message =
        error instanceof RecorderError
          ? error.message
          : '無法存取麥克風，請確認瀏覽器權限與裝置設定。';
      setRecorderAlert(message);
      setPianoRollStatus(null);
      return;
    }

    // 鎖定本輪錄音的目標音符時間軸快照（SATB 若有聚焦聲部則追蹤該聲部）
    const preferredVoiceId: VoiceId | null = st.currentScore.isSatb
      ? st.satbMixer.focusedPart
      : null;
    const timeline = buildScoreTimeline(st.currentScore, st.bpm, {
      targetVoiceId: preferredVoiceId,
    });

    recordingTimelineRef.current = timeline;
    naturalEndAudioTimeRef.current = null;
    recordingSessionActiveRef.current = true;
    player.setRecordingMode(true);

    setActiveTimeline(timeline);
    setPitchFrames([]);
    setRecordedDurationSec(undefined);
    setAnalysisProgress(0);
    setIsWaitingCountIn(st.countInEnabled);
    setPianoRollStatus('recording');

    if (st.challengeMode && st.challengePhase === 'studying') {
      st.setChallengePhase('playing');
      st.setStudyRemainingSec(0);
    }

    try {
      await player.play();
    } catch (error) {
      cancelRecordingAndAnalysis();
      const message =
        error instanceof Error
          ? `啟動錄音播放失敗：${error.message}`
          : '啟動錄音播放失敗，請再試一次。';
      setRecorderAlert(message);
    }
  }, [
    finalizeRecordingSession,
    terminatePitchWorker,
    cancelRecordingAndAnalysis,
  ]);

  const handleNextScore = useCallback(async () => {
    cancelRecordingAndAnalysis();
    setRecorderAlert(null);
    playerRef.current?.stop();
    // 趁點擊「下一題」手勢維持音訊解鎖狀態，使挑戰模式倒數歸零可自動開播
    try {
      await playerRef.current?.ensureAudioUnlocked();
    } catch {
      // 忽略瀏覽器政策限制
    }
    generateNextScore();
  }, [generateNextScore, cancelRecordingAndAnalysis]);

  const handleBackToWizard = useCallback(
    (step?: WizardStep) => {
      cancelRecordingAndAnalysis();
      setRecorderAlert(null);
      playerRef.current?.stop();
      backToWizard(step);
    },
    [backToWizard, cancelRecordingAndAnalysis]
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

  const handleToggleSubdivideMetronomeBeat = useCallback(() => {
    const next = !usePracticeStore.getState().subdivideMetronomeBeat;
    setSubdivideMetronomeBeat(next);
    playerRef.current?.setSubdivideMetronomeBeat(next);
  }, [setSubdivideMetronomeBeat]);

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
        .map((p) => `${p.step}${formatAccidentalGlyph(p.accidental)}${p.octave}`)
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

  // 複製本題 Seed 至剪貼簿，並於右上角顯示包含複製訊息與數字的 Alert
  const handleCopySeed = useCallback(async (seed: number) => {
    const seedText = String(seed);
    try {
      await navigator.clipboard.writeText(seedText);
    } catch {
      // 若瀏覽器環境未開放 Clipboard API，改以暫存 textarea 嘗試複製
      try {
        const textarea = document.createElement('textarea');
        textarea.value = seedText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        // 忽略無法存取剪貼簿之環境，仍顯示 Seed Alert 方便檢視
      }
    }

    setSeedAlert({ seed });
    if (seedAlertTimerRef.current !== null) {
      window.clearTimeout(seedAlertTimerRef.current);
    }
    seedAlertTimerRef.current = window.setTimeout(() => {
      setSeedAlert(null);
    }, 3000);
  }, []);

  // 卸載時清理計時器
  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      if (tunerTimerRef.current !== null) {
        window.clearTimeout(tunerTimerRef.current);
      }
      if (seedAlertTimerRef.current !== null) {
        window.clearTimeout(seedAlertTimerRef.current);
      }
    };
  }, []);

  // 當使用者在挑戰模式下拉選單修改讀譜秒數時，若正處於倒數或閒置狀態可立即套用
  useEffect(() => {
    if (challengeMode && challengePhase === 'studying') {
      setStudyRemainingSec(studyDurationSec);
    }
  }, [studyDurationSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4. 全域鍵盤快捷鍵：Space 播放/停止、T 給起音、N 下一題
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
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        void handlePlayTunerHint();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleNextScore, handlePlayTunerHint]);

  if (!currentScore) {
    return null;
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-white">
      {/* 全寬貼頂單層練習工具列（SATB 模式下自動附帶第二層混音列） */}
      <PracticeToolbar
        onTogglePlay={() => void handleTogglePlay()}
        onToggleRecord={() => void handleToggleRecord()}
        onPlayTunerHint={() => void handlePlayTunerHint()}
        onNextScore={() => void handleNextScore()}
        onCopySeed={(seed) => void handleCopySeed(seed)}
        onBackToWizard={handleBackToWizard}
        onBpmChange={handleBpmChange}
        onTogglePitchSound={handleTogglePitchSound}
        onToggleMetronome={handleToggleMetronome}
        onToggleSubdivideMetronomeBeat={handleToggleSubdivideMetronomeBeat}
        onToggleCountIn={handleToggleCountIn}
        onToggleLoop={handleToggleLoop}
        onToggleStandaloneMetronome={() => void handleToggleStandaloneMetronome()}
        onToggleSatbMute={handleToggleSatbMute}
        onToggleSatbFocus={handleToggleSatbFocus}
        isTunerPlaying={isTunerPlaying}
        isStandaloneMetronomePlaying={isStandaloneMetronomePlaying}
        isRecording={pianoRollStatus === 'recording'}
        isAnalyzingPitch={pianoRollStatus === 'analyzing'}
      />

      {/* 全寬無框五線譜主畫布（含右上角不遮擋工具列之 absolute 提示與 Alert） */}
      <div className="relative flex w-full flex-1 flex-col">
        {/* 右上角浮動 Alert／提示區（不擠動排版亦不遮擋頂部工具列） */}
        {(seedAlert || pitchToast || recorderAlert) && (
          <div className="pointer-events-none absolute top-1.5 right-3 z-40 flex max-w-[calc(100vw-24px)] flex-col items-end gap-1.5 sm:right-5">
            {recorderAlert && (
              <div
                role="alert"
                data-testid="recorder-error-alert"
                className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50/95 px-4 py-2.5 text-xs font-semibold text-rose-900 shadow-md backdrop-blur-xs"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{recorderAlert}</span>
                <button
                  type="button"
                  aria-label="關閉錄音提示"
                  onClick={() => setRecorderAlert(null)}
                  className="ml-1 rounded-md p-0.5 text-rose-700/70 transition-colors hover:bg-rose-100 hover:text-rose-950"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {seedAlert && (
              <div
                role="alert"
                data-testid="seed-copy-alert"
                className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/95 px-4 py-2.5 text-xs font-semibold text-emerald-950 shadow-md backdrop-blur-xs"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  已複製 Seed 編號：
                  <span className="font-mono font-bold text-emerald-800">
                    {seedAlert.seed}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label="關閉複製 Seed 提示"
                  onClick={() => {
                    if (seedAlertTimerRef.current !== null) {
                      window.clearTimeout(seedAlertTimerRef.current);
                    }
                    setSeedAlert(null);
                  }}
                  className="ml-1 rounded-md p-0.5 text-emerald-700/70 transition-colors hover:bg-emerald-100 hover:text-emerald-950"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {pitchToast && (
              <div
                role="status"
                data-testid="pitch-toast"
                className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/95 px-4 py-2 text-xs font-semibold text-emerald-900 shadow-md backdrop-blur-xs"
              >
                <Music2 className="h-3.5 w-3.5 text-emerald-600" />
                <span>{pitchToast}</span>
              </div>
            )}
          </div>
        )}

        {/* 視奏挑戰倒數 / 預備拍視覺指示 / 播放進度列專屬預留區（緊湊固定高度，顯示與切換狀態時絕不擠動五線譜位置） */}
        <div
          data-testid="status-banner-slot"
          className="mx-auto flex h-[48px] w-full max-w-5xl shrink-0 items-center px-3 py-0.5 sm:px-6"
        >
          <div className="w-full">
            <ChallengeBanner
              onSkipCountdownAndPlay={() => void handleTogglePlay()}
              onCancelChallenge={handleCancelChallenge}
              onNextScore={() => void handleNextScore()}
            />
          </div>
        </div>

        {/* 開闊純白五線譜主畫布（緊貼固定預留區，減少多餘空白並維持零跳動視線基準） */}
        <div className="w-full flex-1 px-2 pt-0 pb-6 sm:px-6 sm:pb-10">
          <ScoreRenderer
            score={currentScore}
            cursor={cursor}
            playbackStatus={playbackStatus}
            cursorMode={cursorMode}
            zoom={scoreZoom}
            noteAnnotation={noteAnnotation}
            showMeasureNumbers={showMeasureNumbers}
            disappearingMeasures={disappearingMeasures}
            showHarmonyHints={showHarmonyHints}
            satbMixer={satbMixer}
            onNoteClick={(ev, vId) => void handleNoteClick(ev, vId)}
            previewedEventId={previewedEventId}
          />

          {/* 視唱音高 Piano Roll 檢視面板（於開始錄音、分析進度與分析完成時呈現） */}
          {pianoRollStatus !== null && activeTimeline && (
            <PitchPianoRoll
              expectedNotes={activeTimeline.notes}
              pitchFrames={pitchFrames}
              totalDurationSec={activeTimeline.totalDurationSec}
              recordedDurationSec={recordedDurationSec}
              measureStartSecs={activeTimeline.measureStartSecs}
              status={pianoRollStatus}
              progressPercent={analysisProgress}
              isWaitingCountIn={isWaitingCountIn}
              errorMessage={analysisError}
              sampleRate={recordedSampleRate}
              assessmentResult={assessmentResult}
              strictness={assessmentStrictness}
              onStrictnessChange={setAssessmentStrictness}
              autoCalibrateLatency={autoCalibrateLatency}
              onAutoCalibrateLatencyChange={setAutoCalibrateLatency}
              octaveTolerance={octaveTolerance}
              onOctaveToleranceChange={setOctaveTolerance}
              onClose={
                pianoRollStatus === 'recording'
                  ? undefined
                  : () => {
                      terminatePitchWorker();
                      setPianoRollStatus(null);
                    }
              }
            />
          )}
        </div>
      </div>

      {/* 極簡底部鍵盤快捷鍵速查列（手機端精簡為點擊試聽提示） */}
      <footer className="w-full border-t border-slate-100 bg-slate-50/50 px-3 py-2 text-[11px] text-slate-400 sm:px-6">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="hidden items-center gap-1 font-semibold text-slate-500 md:inline-flex">
              <Keyboard className="h-3.5 w-3.5" />
              快捷鍵：
            </span>
            <span className="hidden items-center gap-1 md:inline-flex">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                Space
              </kbd>
              播放 / 停止
            </span>
            <span className="hidden items-center gap-1 md:inline-flex">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                T
              </kbd>
              給起音
            </span>
            <span className="hidden items-center gap-1 md:inline-flex">
              <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                N
              </kbd>
              下一題
            </span>
            <span className="text-emerald-600/90">
              <span className="hidden md:inline">· </span>點擊五線譜音符可試聽音高
            </span>
          </div>
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            SightRead Studio · VexFlow 4 SVG + Tone.js Transport
          </span>
        </div>
      </footer>
    </div>
  );
}
