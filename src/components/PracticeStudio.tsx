'use client';

/**
 * 練習主介面容器（Practice Studio）
 * 負責：
 * 1. 橋接 ScoreAudioPlayer 與 Zustand Store 的即時播放回呼
 * 2. 管理視奏挑戰模式的倒數讀譜計時器與倒數歸零自動開彈
 * 3. 管理 Auto-Assessment 自動視唱評分完整狀態機：
 *    idle → ready → count_in → recording → analyzing → results
 * 4. 整合收音防呆（首次耳機提示、錄音靜音節拍器、即時 RMS VU Meter）、三階段分析進度彈窗、
 *    結果總覽面板（即時純函式重算與延遲校正微調）、錄音回放（套用 -estimatedLatencySec 對齊）
 *    與「標準五線譜 ⇄ 單行五線譜＋逐小節對齊 Piano Roll」雙視圖切換
 * 5. 嚴格執行音訊緩衝（Float32Array / AudioBuffer）與 Worker 資源清理
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Headphones,
  Keyboard,
  Link2,
  Mic,
  Music2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ScoreEvent, VocalPartId, VoiceId } from '@/engine/types';
import { formatAccidentalGlyph, VOCAL_PARTS } from '@/engine/musicTheory';
import { getScoreAudioPlayer } from '@/engine/audioPlayer';
import { assessPerformance } from '@/engine/assessmentEngine';
import { estimateGlobalLatency } from '@/engine/latencyAlignment';
import type { PitchFrame } from '@/engine/pitchDetection';
import {
  buildShareParamsFromScore,
  buildShareUrl,
  EXERCISE_CONFIG_SCHEMA_VERSION,
  type ExerciseConfigSnapshot,
} from '@/engine/shareCodec';
import { summarizeAssessmentMetrics } from '@/engine/statsCalculator';
import { upsertPracticeSession } from '@/lib/supabase/practiceRepo';
import { useAuth } from './AuthProvider';
import {
  detectInAppBrowser,
  isSecureMicrophoneContext,
  RecorderError,
  SightSingingRecorder,
  type RecordedAudioResult,
} from '@/engine/recorder';
import { useWakeLock } from '@/hooks/useWakeLock';
import {
  RecordingPlaybackController,
  type RecordingPlaybackMode,
} from '@/engine/recordingPlayback';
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
import {
  PracticeToolbar,
  type AssessmentFlowState,
} from './PracticeToolbar';
import { ChallengeBanner } from './ChallengeBanner';
import { ScoreRenderer } from './ScoreRenderer';
import {
  AssessmentProgressModal,
  type AssessmentAnalysisStage,
} from './AssessmentProgressModal';
import {
  AssessmentSummaryPanel,
  type AssessmentResultViewMode,
  type CloudSyncState,
} from './AssessmentSummaryPanel';
import { AssessmentPianoRollView } from './AssessmentPianoRollView';

const HEADPHONE_TIP_STORAGE_KEY = 'sightread-studio:headphone-tip-dismissed';

function createAttemptUuid(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  // 備援 UUID v4 生成（相容極少數不支援 randomUUID 的舊環境）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function clearShareQueryFromBrowserUrl(): void {
  if (typeof window === 'undefined') return;
  if (window.location.search.includes('s=')) {
    window.history.replaceState(null, '', window.location.pathname);
  }
}

interface RecordedAudioBufferSnapshot {
  pcm: Float32Array;
  sampleRate: number;
  durationSec: number;
}

export function PracticeStudio() {
  const { user } = useAuth();
  const {
    currentScore,
    bpm,
    cursorMode,
    scoreZoom,
    noteAnnotation,
    showMeasureNumbers,
    showHarmonyHints,
    disappearingMeasures,
    satbMixer,
    assessmentStrictness,
    octaveTolerance,
    sharedScoreBanner,
    challengeMode,
    challengePhase,
    studyDurationSec,
    studyRemainingSec,
    playbackStatus,
    cursor,
    generateNextScore,
    dismissSharedScoreBanner,
    backToWizard,
    setBpm,
    setAssessmentStrictness,
    setOctaveTolerance,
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
  const recordingPlaybackRef = useRef<RecordingPlaybackController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerJobIdRef = useRef<number>(0);

  const recordingSessionActiveRef = useRef<boolean>(false);
  const naturalEndAudioTimeRef = useRef<number | null>(null);
  const recordingTimelineRef = useRef<ScoreTimeline | null>(null);
  const recordedAudioRef = useRef<RecordedAudioBufferSnapshot | null>(null);

  const rmsRafRef = useRef<number | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const preparingTimerRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const tunerTimerRef = useRef<number | null>(null);
  const seedAlertTimerRef = useRef<number | null>(null);
  const shareToastTimerRef = useRef<number | null>(null);

  // 防重複自動存檔 refs：每次完成新錄音分析才核發唯一 attemptId（切換嚴格度時重用同一 id 執行 UPDATE）
  const activeAttemptIdRef = useRef<string | null>(null);
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const cloudSaveTimerRef = useRef<number | null>(null);
  const cloudSaveSeqRef = useRef<number>(0);

  const [previewedEventId, setPreviewedEventId] = useState<string | null>(null);
  const [pitchToast, setPitchToast] = useState<string | null>(null);
  const [seedAlert, setSeedAlert] = useState<{ seed: number } | null>(null);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [recorderAlert, setRecorderAlert] = useState<string | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('idle');
  const [isTunerPlaying, setIsTunerPlaying] = useState<boolean>(false);
  const [isStandaloneMetronomePlaying, setIsStandaloneMetronomePlaying] =
    useState<boolean>(false);

  // Auto-Assessment 評分流程狀態機：idle → ready → count_in → recording → analyzing → results
  const [assessmentState, setAssessmentState] =
    useState<AssessmentFlowState>('idle');
  const [analysisStage, setAnalysisStage] =
    useState<AssessmentAnalysisStage>('converting');
  const [analysisProgress, setAnalysisProgress] = useState<number>(0);
  const [micLevelRms, setMicLevelRms] = useState<number>(0);

  // 錄音前防呆設定：耳機提示（首次進入評分模式時讀取 localStorage）、錄音時靜音節拍器（保留視覺閃爍與游標）、錄音時關閉示範音高
  const [showHeadphoneTip, setShowHeadphoneTip] = useState<boolean>(false);
  const [inAppBrowserName, setInAppBrowserName] = useState<string | null>(null);
  const [isInsecureHttpEnv, setIsInsecureHttpEnv] = useState<boolean>(false);
  const [muteMetronomeDuringRecord, setMuteMetronomeDuringRecord] =
    useState<boolean>(false);
  const [muteGuidePitchDuringRecord, setMuteGuidePitchDuringRecord] =
    useState<boolean>(true);

  // 分析結果與快照資料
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
  const [hasRecordedAudio, setHasRecordedAudio] = useState<boolean>(false);

  // 結果頁延遲微調參數（嚴格度與八度等效已抽入 usePracticeStore 供跨題目與預設組共用）
  const [autoCalibrateLatency, setAutoCalibrateLatency] =
    useState<boolean>(true);
  const [manualLatencyMs, setManualLatencyMs] = useState<number>(0);

  // 結果頁視圖切換與錄音回放狀態
  const [resultViewMode, setResultViewMode] =
    useState<AssessmentResultViewMode>('score');
  const [recordingPlaybackMode, setRecordingPlaybackMode] =
    useState<RecordingPlaybackMode>('vocal');
  const [isPlayingRecording, setIsPlayingRecording] = useState<boolean>(false);
  const [playbackPlayheadSec, setPlaybackPlayheadSec] = useState<number | null>(
    null
  );

  // 螢幕常亮保護：播放預備拍、一般練習播放、獨立節拍器、視奏倒數、視唱錄音與重播錄音期間防止手機休眠
  const shouldKeepScreenAwake =
    playbackStatus === 'count-in' ||
    playbackStatus === 'playing' ||
    isStandaloneMetronomePlaying ||
    assessmentState === 'count_in' ||
    assessmentState === 'recording' ||
    isPlayingRecording ||
    (challengeMode && challengePhase === 'studying');
  useWakeLock(shouldKeepScreenAwake);

  const handleDismissHeadphoneTip = useCallback(() => {
    setShowHeadphoneTip(false);
    try {
      window.localStorage.setItem(HEADPHONE_TIP_STORAGE_KEY, '1');
    } catch {
      // 忽略無 localStorage 權限環境
    }
  }, []);

  // 自動偵測延遲（純函式計算，供折疊面板顯示與一鍵恢復自動）
  const autoDetectedLatencyMs = useMemo(() => {
    if (assessmentState !== 'results' || !activeTimeline || pitchFrames.length === 0) {
      return 0;
    }
    const sec = estimateGlobalLatency(activeTimeline.notes, pitchFrames, {
      autoCalibrateLatency: true,
      octaveTolerance,
    });
    return Math.round(sec * 1000);
  }, [assessmentState, activeTimeline, pitchFrames, octaveTolerance]);

  // 核心五維度即時評分（嚴格度／八度等效／延遲微調切換時毫秒級純函式重算，不重跑 Worker）
  const assessmentResult = useMemo(() => {
    if (assessmentState !== 'results' || !activeTimeline) {
      return null;
    }
    return assessPerformance(activeTimeline.notes, pitchFrames, {
      bpm: activeTimeline.bpm,
      strictness: assessmentStrictness,
      octaveTolerance,
      autoCalibrateLatency,
      manualLatencySec: manualLatencyMs / 1000,
    });
  }, [
    assessmentState,
    activeTimeline,
    pitchFrames,
    assessmentStrictness,
    octaveTolerance,
    autoCalibrateLatency,
    manualLatencyMs,
  ]);

  // 還原 ScoreAudioPlayer 執行期靜音覆寫回 Store 原始設定
  const restoreAudioPlayerSettingsFromStore = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    const st = usePracticeStore.getState();
    player.setRecordingMode(false);
    player.setMuteCountInMetronome(false);
    player.setMetronomeEnabled(st.metronomeEnabled);
    player.setPitchSoundEnabled(st.pitchSoundEnabled);
  }, []);

  // 停止錄音期間即時 RMS 監測迴圈
  const stopRmsPolling = useCallback(() => {
    if (rmsRafRef.current !== null) {
      window.cancelAnimationFrame(rmsRafRef.current);
      rmsRafRef.current = null;
    }
    setMicLevelRms(0);
  }, []);

  // 啟動錄音期間即時 RMS 監測迴圈（約 24fps 節流更新工具列 VU Meter）
  const startRmsPolling = useCallback(() => {
    stopRmsPolling();
    let lastEmitTs = 0;
    const loop = (now: number) => {
      if (!recordingSessionActiveRef.current) {
        rmsRafRef.current = null;
        setMicLevelRms(0);
        return;
      }
      if (now - lastEmitTs >= 42) {
        lastEmitTs = now;
        const rms = recorderRef.current?.getLatestRms() ?? 0;
        setMicLevelRms(rms);
      }
      rmsRafRef.current = window.requestAnimationFrame(loop);
    };
    rmsRafRef.current = window.requestAnimationFrame(loop);
  }, [stopRmsPolling]);

  // 停止結果頁錄音回放與游標動畫
  const stopRecordingPlayback = useCallback(() => {
    if (playbackRafRef.current !== null) {
      window.cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    recordingPlaybackRef.current?.stop();
    setIsPlayingRecording(false);
    setPlaybackPlayheadSec(null);
  }, []);

  // 安全終止背景音高分析 Worker（並遞增 jobId 忽略任何過期訊息）
  const terminatePitchWorker = useCallback(() => {
    workerJobIdRef.current += 1;
    if (preparingTimerRef.current !== null) {
      window.clearTimeout(preparingTimerRef.current);
      preparingTimerRef.current = null;
    }
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
  }, []);

  // 完整釋放錄音 PCM、AudioBuffer、進行中回放／錄音與 Worker（防止記憶體洩漏）
  const releaseAssessmentAudioResources = useCallback(() => {
    recordingSessionActiveRef.current = false;
    naturalEndAudioTimeRef.current = null;
    recordingTimelineRef.current = null;
    activeAttemptIdRef.current = null;
    lastSyncedSignatureRef.current = null;
    cloudSaveSeqRef.current += 1;
    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }

    stopRmsPolling();
    stopRecordingPlayback();
    terminatePitchWorker();

    recorderRef.current?.abort();
    recordingPlaybackRef.current?.clearBuffer();
    recordedAudioRef.current = null;
    restoreAudioPlayerSettingsFromStore();

    setHasRecordedAudio(false);
    setPitchFrames([]);
    setActiveTimeline(null);
    setRecordedDurationSec(undefined);
    setRecordedSampleRate(null);
    setAnalysisProgress(0);
    setAnalysisStage('converting');
    setCloudSyncState('idle');
  }, [
    stopRmsPolling,
    stopRecordingPlayback,
    terminatePitchWorker,
    restoreAudioPlayerSettingsFromStore,
  ]);

  // 三階段離線分析流程：Converting Audio → Analyzing Sound (Worker 0~100%) → Preparing Results
  const runPitchAnalysisInWorker = useCallback(
    (recorded: RecordedAudioResult, timeline: ScoreTimeline) => {
      terminatePitchWorker();
      stopRecordingPlayback();

      if (recorded.pcm.length === 0) {
        recordedAudioRef.current = null;
        setHasRecordedAudio(false);
        setAssessmentState('ready');
        setRecorderAlert('未擷取到有效音訊資料，請確認麥克風收音音量後重試。');
        return;
      }

      const jobId = workerJobIdRef.current;

      // 階段 1：Converting Audio（保留獨立副本供結果頁重播，另建一份 Transferable 傳給 Worker）
      setAssessmentState('analyzing');
      setAnalysisStage('converting');
      setAnalysisProgress(0);
      setActiveTimeline(timeline);
      setRecordedDurationSec(recorded.durationSec);
      setRecordedSampleRate(recorded.sampleRate);
      setPitchFrames([]);

      const playbackCopy = new Float32Array(recorded.pcm.length);
      playbackCopy.set(recorded.pcm);
      recordedAudioRef.current = {
        pcm: playbackCopy,
        sampleRate: recorded.sampleRate,
        durationSec: recorded.durationSec,
      };
      setHasRecordedAudio(true);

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
        releaseAssessmentAudioResources();
        setAssessmentState('idle');
        setRecorderAlert(msg);
        return;
      }

      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<PitchWorkerResponse>) => {
        const data = event.data;
        if (!data || data.jobId !== workerJobIdRef.current) return;

        if (data.type === 'progress') {
          setAnalysisStage('analyzing');
          setAnalysisProgress(data.percent);
        } else if (data.type === 'result') {
          worker.terminate();
          if (workerRef.current === worker) {
            workerRef.current = null;
          }

          // 階段 3：Preparing Results（預估全域延遲並同步初始手動校正值，接著進入 results）
          setAnalysisProgress(100);
          setAnalysisStage('preparing');

          const detectedSec = estimateGlobalLatency(timeline.notes, data.frames, {
            autoCalibrateLatency: true,
            octaveTolerance: usePracticeStore.getState().octaveTolerance,
          });
          const detectedMs = Math.round(detectedSec * 1000);

          // 為本次完成的錄音分析核發唯一 attemptId（於結果頁切換嚴格度時重用此 id 執行 UPDATE）
          activeAttemptIdRef.current = createAttemptUuid();
          lastSyncedSignatureRef.current = null;

          setPitchFrames(data.frames);
          setAutoCalibrateLatency(true);
          setManualLatencyMs(detectedMs);
          setCloudSyncState('idle');

          preparingTimerRef.current = window.setTimeout(() => {
            preparingTimerRef.current = null;
            if (jobId !== workerJobIdRef.current) return;
            setAssessmentState('results');
          }, 160);
        } else if (data.type === 'error') {
          worker.terminate();
          if (workerRef.current === worker) {
            workerRef.current = null;
          }
          releaseAssessmentAudioResources();
          setAssessmentState('idle');
          setRecorderAlert(data.message || '離線音高分析失敗，請再試一次。');
        }
      };

      worker.onerror = (event) => {
        if (jobId !== workerJobIdRef.current) return;
        worker.terminate();
        if (workerRef.current === worker) {
          workerRef.current = null;
        }
        releaseAssessmentAudioResources();
        setAssessmentState('idle');
        setRecorderAlert(
          event.message || '離線音高分析 Worker 執行時發生錯誤。'
        );
      };

      // 階段 2：Analyzing Sound（零拷貝轉移 recorded.pcm.buffer 予背景 Worker）
      setAnalysisStage('analyzing');
      const request: PitchWorkerRequest = {
        type: 'analyze',
        jobId,
        pcm: recorded.pcm,
        sampleRate: recorded.sampleRate,
      };
      worker.postMessage(request, [recorded.pcm.buffer]);
    },
    [
      terminatePitchWorker,
      stopRecordingPlayback,
      releaseAssessmentAudioResources,
    ]
  );

  // 結束目前錄音（曲目自然結束或使用者提前停止）並觸發三階段分析
  const finalizeRecordingSession = useCallback(
    (endAudioTimeSec?: number | null) => {
      if (!recordingSessionActiveRef.current) return;
      recordingSessionActiveRef.current = false;
      stopRmsPolling();
      restoreAudioPlayerSettingsFromStore();

      const recorder = recorderRef.current;
      const timeline = recordingTimelineRef.current;
      naturalEndAudioTimeRef.current = null;

      if (!recorder) return;

      if (!recorder.hasReachedScoreStart()) {
        recorder.abort();
        setAssessmentState('ready');
        setRecorderAlert('已於預備拍期間停止錄音，可重新點擊開始錄音評分。');
        return;
      }

      const recorded = recorder.stop(endAudioTimeSec);
      if (timeline) {
        runPitchAnalysisInWorker(recorded, timeline);
      } else {
        setAssessmentState('ready');
      }
    },
    [
      stopRmsPolling,
      restoreAudioPlayerSettingsFromStore,
      runPitchAnalysisInWorker,
    ]
  );

  // 1. 掛載與綁定 ScoreAudioPlayer 回呼及控制器初始化
  useEffect(() => {
    const player = getScoreAudioPlayer();
    playerRef.current = player;
    if (!recorderRef.current) {
      recorderRef.current = new SightSingingRecorder();
    }
    if (!recordingPlaybackRef.current) {
      recordingPlaybackRef.current = new RecordingPlaybackController();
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
        setAssessmentState('recording');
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
      stopRmsPolling();
      stopRecordingPlayback();
      terminatePitchWorker();
      player.setRecordingMode(false);
      player.setMuteCountInMetronome(false);
      player.stop();
      recorderRef.current?.abort();
      recordingPlaybackRef.current?.dispose();
      recordedAudioRef.current = null;
    };
  }, [
    setPlaybackStatus,
    setCountInBeat,
    setCursor,
    finalizeRecordingSession,
    stopRmsPolling,
    stopRecordingPlayback,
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

  // 2b. 同步 BPM 變更至音訊引擎
  useEffect(() => {
    playerRef.current?.setBpm(bpm);
  }, [bpm]);

  // 2c. 已登入使用者視唱評分自動同步（防重複寫入：同一次錄音使用唯一 attemptId 進行 UPSERT／UPDATE）
  useEffect(() => {
    if (
      !user ||
      assessmentState !== 'results' ||
      !assessmentResult ||
      !currentScore ||
      !activeTimeline ||
      !activeAttemptIdRef.current
    ) {
      return;
    }

    const attemptId = activeAttemptIdRef.current;
    const metrics = summarizeAssessmentMetrics(assessmentResult);
    const syncSignature = [
      attemptId,
      assessmentResult.strictness,
      octaveTolerance ? '1' : '0',
      metrics.estimatedLatencyMs,
      assessmentResult.scorePercent,
    ].join('|');

    if (syncSignature === lastSyncedSignatureRef.current) {
      return;
    }

    const isFirstWriteForAttempt = lastSyncedSignatureRef.current === null;
    const delayMs = isFirstWriteForAttempt ? 0 : 350;

    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }

    const st = usePracticeStore.getState();
    const exerciseConfig: ExerciseConfigSnapshot = {
      schemaVersion: EXERCISE_CONFIG_SCHEMA_VERSION,
      instrument: currentScore.config.instrument,
      vocalPart: currentScore.config.vocalPart ?? 'soprano',
      tenorClef: currentScore.config.tenorClef ?? 'bass',
      level: currentScore.config.level,
      timeSignature: currentScore.config.timeSignature,
      keySignature: currentScore.resolvedKey,
      mode: currentScore.resolvedMode,
      measureCount: currentScore.config.measureCount,
      bpm: activeTimeline.bpm,
      noteAnnotation: st.noteAnnotation,
      pitchSoundEnabled: st.pitchSoundEnabled,
      metronomeEnabled: st.metronomeEnabled,
      subdivideMetronomeBeat: st.subdivideMetronomeBeat,
      countInEnabled: st.countInEnabled,
      cursorMode: st.cursorMode,
      tunerHintType: st.tunerHintType,
      octaveTolerance,
      strictness: assessmentResult.strictness,
      satbFocusedPart: currentScore.isSatb ? st.satbMixer.focusedPart : null,
      challengeMode: st.challengeMode,
    };

    const seq = (cloudSaveSeqRef.current += 1);
    const userId = user.id;

    cloudSaveTimerRef.current = window.setTimeout(() => {
      cloudSaveTimerRef.current = null;
      if (seq !== cloudSaveSeqRef.current) return;
      setCloudSyncState('saving');

      void upsertPracticeSession({
        id: attemptId,
        userId,
        mode: 'assessment',
        seed: String(currentScore.seed),
        exerciseConfig,
        scorePercent: assessmentResult.scorePercent,
        strictness: assessmentResult.strictness,
        counts: assessmentResult.counts,
        avgPitchErrorCents: metrics.avgPitchErrorCents,
        avgOnsetDeltaMs: metrics.avgOnsetDeltaMs,
        estimatedLatencyMs: metrics.estimatedLatencyMs,
      }).then((res) => {
        if (seq !== cloudSaveSeqRef.current) return;
        if (res.error) {
          setCloudSyncState('error');
        } else {
          lastSyncedSignatureRef.current = syncSignature;
          setCloudSyncState('saved');
        }
      });
    }, delayMs);

    return () => {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }
    };
  }, [
    user,
    assessmentState,
    assessmentResult,
    currentScore,
    activeTimeline,
    octaveTolerance,
  ]);

  // 3. 視奏挑戰模式倒數讀譜計時器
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

  // 動作：切換「視唱評分模式（Auto-Assessment）」
  const handleToggleAssessmentMode = useCallback(() => {
    if (assessmentState === 'analyzing') return;

    if (assessmentState === 'idle') {
      // 同步喚醒行動端 AudioContext（使用者點擊手勢內）
      void playerRef.current?.unlockAudioSync();
      stopRecordingPlayback();
      setRecorderAlert(null);
      setResultViewMode('score');
      setInAppBrowserName(detectInAppBrowser());
      setIsInsecureHttpEnv(!isSecureMicrophoneContext());
      try {
        setShowHeadphoneTip(
          window.localStorage.getItem(HEADPHONE_TIP_STORAGE_KEY) !== '1'
        );
      } catch {
        setShowHeadphoneTip(true);
      }
      setAssessmentState('ready');
      return;
    }

    // 退出評分模式並釋放所有音訊／評分資源
    playerRef.current?.stop();
    releaseAssessmentAudioResources();
    setRecorderAlert(null);
    setAssessmentState('idle');
  }, [assessmentState, stopRecordingPlayback, releaseAssessmentAudioResources]);

  // 動作：開始錄音評分（ready → count_in / recording）
  const handleStartAssessmentRecording = useCallback(async () => {
    const player = playerRef.current;
    const st = usePracticeStore.getState();
    if (!player || !st.currentScore) return;
    if (recordingSessionActiveRef.current) return;

    // 行動端 Autoplay 防呆：在點擊事件的同步呼叫堆疊最前端立即呼叫 Tone.start()
    const unlockPromise = player.unlockAudioSync();

    if (!recorderRef.current) {
      recorderRef.current = new SightSingingRecorder();
    }

    setRecorderAlert(null);
    stopRecordingPlayback();
    terminatePitchWorker();
    recordingPlaybackRef.current?.clearBuffer();
    recordedAudioRef.current = null;
    setHasRecordedAudio(false);

    player.stop();

    try {
      await unlockPromise;
      await player.ensureAudioUnlocked();
      await recorderRef.current.prepareAndStart(player.getRawAudioContext());
    } catch (error) {
      const message =
        error instanceof RecorderError
          ? error.message
          : '無法存取麥克風，請確認瀏覽器權限與裝置設定。';
      setRecorderAlert(message);
      setAssessmentState('ready');
      return;
    }

    const preferredVoiceId: VoiceId | null = st.currentScore.isSatb
      ? st.satbMixer.focusedPart
      : null;
    const timeline = buildScoreTimeline(st.currentScore, st.bpm, {
      targetVoiceId: preferredVoiceId,
    });

    recordingTimelineRef.current = timeline;
    naturalEndAudioTimeRef.current = null;
    recordingSessionActiveRef.current = true;

    // 套用錄音防呆設定（僅覆寫執行期播放器，錄音結束後自動還原 Store 原始值）
    player.setRecordingMode(true);
    if (muteMetronomeDuringRecord) {
      player.setMuteCountInMetronome(true);
      player.setMetronomeEnabled(false);
    } else {
      player.setMuteCountInMetronome(false);
      player.setMetronomeEnabled(st.metronomeEnabled);
    }
    if (muteGuidePitchDuringRecord) {
      player.setPitchSoundEnabled(false);
    } else {
      player.setPitchSoundEnabled(st.pitchSoundEnabled);
    }

    setActiveTimeline(timeline);
    setPitchFrames([]);
    setRecordedDurationSec(undefined);
    setAnalysisProgress(0);
    setAssessmentState(st.countInEnabled ? 'count_in' : 'recording');
    startRmsPolling();

    if (st.challengeMode && st.challengePhase === 'studying') {
      st.setChallengePhase('playing');
      st.setStudyRemainingSec(0);
    }

    try {
      await player.play();
    } catch (error) {
      releaseAssessmentAudioResources();
      setAssessmentState('ready');
      const message =
        error instanceof Error
          ? `啟動錄音播放失敗：${error.message}`
          : '啟動錄音播放失敗，請再試一次。';
      setRecorderAlert(message);
    }
  }, [
    muteMetronomeDuringRecord,
    muteGuidePitchDuringRecord,
    stopRecordingPlayback,
    terminatePitchWorker,
    startRmsPolling,
    releaseAssessmentAudioResources,
  ]);

  // 動作：錄音中提前停止並評分
  const handleStopAssessmentRecording = useCallback(() => {
    if (!recordingSessionActiveRef.current) return;
    playerRef.current?.stop();
    finalizeRecordingSession(null);
    const st = usePracticeStore.getState();
    if (st.challengeMode) {
      st.setChallengePhase('idle');
    }
  }, [finalizeRecordingSession]);

  // 動作：錄音中取消本次錄音（不進入分析，退回 ready）
  const handleCancelAssessmentRecording = useCallback(() => {
    playerRef.current?.stop();
    releaseAssessmentAudioResources();
    setAssessmentState('ready');
    setRecorderAlert(null);
  }, [releaseAssessmentAudioResources]);

  // 動作：分析彈窗取消分析（終止 Worker、忽略過期結果、釋放緩衝並退回 idle）
  const handleCancelAnalysis = useCallback(() => {
    releaseAssessmentAudioResources();
    setAssessmentState('idle');
  }, [releaseAssessmentAudioResources]);

  // 動作：結果頁「重播我的錄音」（自動套用 -estimatedLatencySec 對齊）
  const handleTogglePlayRecording = useCallback(async () => {
    if (isPlayingRecording) {
      stopRecordingPlayback();
      return;
    }

    const audioSnapshot = recordedAudioRef.current;
    if (!audioSnapshot || !activeTimeline || !assessmentResult) return;

    // 若一般播放器正在播放，先停止以免疊音
    playerRef.current?.stop();

    if (!recordingPlaybackRef.current) {
      recordingPlaybackRef.current = new RecordingPlaybackController();
    }
    // 行動端防呆：於點擊事件同步堆疊內立即喚醒 Tone 與獨立回放 AudioContext
    void playerRef.current?.unlockAudioSync();
    recordingPlaybackRef.current.unlockSync();

    try {
      setIsPlayingRecording(true);
      setPlaybackPlayheadSec(0);

      await recordingPlaybackRef.current.play({
        pcm: audioSnapshot.pcm,
        sampleRate: audioSnapshot.sampleRate,
        estimatedLatencySec: assessmentResult.estimatedLatencySec,
        expectedNotes: activeTimeline.notes,
        totalDurationSec: activeTimeline.totalDurationSec,
        mode: recordingPlaybackMode,
        onEnded: () => {
          stopRecordingPlayback();
        },
      });

      const tick = () => {
        const controller = recordingPlaybackRef.current;
        if (!controller || !controller.isPlaying()) {
          playbackRafRef.current = null;
          setPlaybackPlayheadSec(null);
          return;
        }
        const sec = controller.getCurrentPlayheadSec();
        setPlaybackPlayheadSec(sec);
        playbackRafRef.current = window.requestAnimationFrame(tick);
      };
      playbackRafRef.current = window.requestAnimationFrame(tick);
    } catch (err) {
      stopRecordingPlayback();
      const msg =
        err instanceof Error ? err.message : '無法重播錄音，請檢查瀏覽器音訊設定。';
      setRecorderAlert(msg);
    }
  }, [
    isPlayingRecording,
    activeTimeline,
    assessmentResult,
    recordingPlaybackMode,
    stopRecordingPlayback,
  ]);

  // 調整延遲校正或回放模式時若正在重播錄音，自動停止以免套用舊延遲
  const handlePlaybackModeChange = useCallback(
    (mode: RecordingPlaybackMode) => {
      if (isPlayingRecording) {
        stopRecordingPlayback();
      }
      setRecordingPlaybackMode(mode);
    },
    [isPlayingRecording, stopRecordingPlayback]
  );

  const handleAutoCalibrateLatencyChange = useCallback(
    (enabled: boolean) => {
      if (isPlayingRecording) {
        stopRecordingPlayback();
      }
      if (enabled) {
        setManualLatencyMs(autoDetectedLatencyMs);
      }
      setAutoCalibrateLatency(enabled);
    },
    [isPlayingRecording, stopRecordingPlayback, autoDetectedLatencyMs]
  );

  const handleManualLatencyMsChange = useCallback(
    (ms: number) => {
      if (isPlayingRecording) {
        stopRecordingPlayback();
      }
      setManualLatencyMs(ms);
    },
    [isPlayingRecording, stopRecordingPlayback]
  );

  // 結果頁動作：重試同一題（保留相同 seed 與樂譜，清空錄音與評分並回到 ready）
  const handleTryAgainSameScore = useCallback(() => {
    playerRef.current?.stop();
    releaseAssessmentAudioResources();
    setRecorderAlert(null);
    setResultViewMode('score');
    setAssessmentState('ready');
  }, [releaseAssessmentAudioResources]);

  // 動作：一般播放／停止切換（不破壞原一般模式與 Space 快捷鍵）
  const handleTogglePlay = useCallback(async () => {
    const st = usePracticeStore.getState();

    // 若錄音中按下停止／Space，視同提前停止錄音並觸發分析
    if (recordingSessionActiveRef.current) {
      handleStopAssessmentRecording();
      return;
    }

    // 若分析彈窗開啟中忽略 Space 播放
    if (assessmentState === 'analyzing') return;

    // 若正在重播使用者錄音，先停止錄音回放
    if (isPlayingRecording) {
      stopRecordingPlayback();
    }

    if (st.playbackStatus === 'playing' || st.playbackStatus === 'count-in') {
      playerRef.current?.stop();
      if (st.challengeMode) {
        st.setChallengePhase('idle');
      }
      return;
    }

    // 行動端防呆：確保首次點擊播放即在同步堆疊內喚醒 Tone.start()
    void playerRef.current?.unlockAudioSync();

    if (st.challengeMode && st.challengePhase === 'studying') {
      st.setChallengePhase('playing');
      st.setStudyRemainingSec(0);
      await playerRef.current?.play();
      return;
    }
    if (st.playbackStatus === 'paused') {
      await playerRef.current?.replay();
      return;
    }
    await playerRef.current?.play();
  }, [
    assessmentState,
    isPlayingRecording,
    handleStopAssessmentRecording,
    stopRecordingPlayback,
  ]);

  // 動作：下一題（清空評分狀態與音訊緩衝並生成新樂譜；評分模式下停留在 ready 方便連續練習）
  const handleNextScore = useCallback(async () => {
    const stayInAssessmentReady = assessmentState !== 'idle';
    clearShareQueryFromBrowserUrl();
    releaseAssessmentAudioResources();
    setRecorderAlert(null);
    setResultViewMode('score');
    setAssessmentState(stayInAssessmentReady ? 'ready' : 'idle');
    playerRef.current?.stop();
    try {
      await playerRef.current?.ensureAudioUnlocked();
    } catch {
      // 忽略瀏覽器政策限制
    }
    generateNextScore();
  }, [assessmentState, generateNextScore, releaseAssessmentAudioResources]);

  const handleBackToWizard = useCallback(
    (step?: WizardStep) => {
      clearShareQueryFromBrowserUrl();
      releaseAssessmentAudioResources();
      setAssessmentState('idle');
      setRecorderAlert(null);
      playerRef.current?.stop();
      backToWizard(step);
    },
    [backToWizard, releaseAssessmentAudioResources]
  );

  const handleBpmChange = useCallback(
    (nextBpm: number) => {
      if (recordingSessionActiveRef.current) return;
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
    void playerRef.current?.unlockAudioSync();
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

  // 給起音按鈕（快捷鍵 T）
  const handlePlayTunerHint = useCallback(async () => {
    const st = usePracticeStore.getState();
    if (!st.currentScore || !playerRef.current) return;

    void playerRef.current.unlockAudioSync();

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

      void playerRef.current.unlockAudioSync();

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

  // 複製本題 Seed 至剪貼簿
  const handleCopySeed = useCallback(async (seed: number) => {
    const seedText = String(seed);
    try {
      await navigator.clipboard.writeText(seedText);
    } catch {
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
        // ignore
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

  // 分享本題（行動端優先呼叫 navigator.share，桌機端複製分享網址並顯示 Toast）
  const handleShareScore = useCallback(async () => {
    const st = usePracticeStore.getState();
    if (!st.currentScore || typeof window === 'undefined') return;

    const shareUrl = buildShareUrl(
      `${window.location.origin}/`,
      buildShareParamsFromScore(st.currentScore, {
        bpm: st.bpm,
        noteAnnotation: st.noteAnnotation,
        octaveTolerance: st.octaveTolerance,
        satbFocusedPart: st.satbMixer.focusedPart,
      })
    );

    const isCoarseMobile =
      navigator.maxTouchPoints > 0 &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    if (isCoarseMobile && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `SightRead Studio 視奏題目（Level ${st.currentScore.config.level} · ${st.currentScore.displayTonalityLabel}）`,
          text: `來挑戰這首 ${st.currentScore.config.timeSignature}、${st.currentScore.displayTonalityLabel} 的視奏練習題（Seed: ${st.currentScore.seed}）！`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // 其他錯誤則安全降級為複製剪貼簿
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = shareUrl;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        // ignore
      }
    }

    setShareToast('已複製題目分享連結，傳給朋友即可練同一首樂譜！');
    if (shareToastTimerRef.current !== null) {
      window.clearTimeout(shareToastTimerRef.current);
    }
    shareToastTimerRef.current = window.setTimeout(() => {
      setShareToast(null);
    }, 3200);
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
      if (shareToastTimerRef.current !== null) {
        window.clearTimeout(shareToastTimerRef.current);
      }
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
      }
    };
  }, []);

  // 挑戰模式修改讀譜秒數時同步套用
  useEffect(() => {
    if (challengeMode && challengePhase === 'studying') {
      setStudyRemainingSec(studyDurationSec);
    }
  }, [studyDurationSec]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4. 全域鍵盤快捷鍵：Space 播放/停止、T 給起音、N 下一題（分析彈窗開啟時暫停觸發）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (assessmentState === 'analyzing') return;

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
  }, [
    assessmentState,
    handleTogglePlay,
    handleNextScore,
    handlePlayTunerHint,
  ]);

  if (!currentScore) {
    return null;
  }

  const isResultsReady =
    assessmentState === 'results' &&
    assessmentResult !== null &&
    activeTimeline !== null;

  return (
    <div className="flex min-h-screen w-full flex-col bg-white">
      {/* 全寬貼頂單層練習工具列 */}
      <PracticeToolbar
        onTogglePlay={() => void handleTogglePlay()}
        onToggleAssessmentMode={handleToggleAssessmentMode}
        onStopAssessmentRecording={handleStopAssessmentRecording}
        onCancelAssessmentRecording={handleCancelAssessmentRecording}
        onPlayTunerHint={() => void handlePlayTunerHint()}
        onNextScore={() => void handleNextScore()}
        onCopySeed={(seed) => void handleCopySeed(seed)}
        onShareScore={() => void handleShareScore()}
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
        assessmentState={assessmentState}
        micLevelRms={micLevelRms}
      />

      {/* 全寬無框五線譜主畫布 */}
      <div className="relative flex w-full flex-1 flex-col">
        {/* 右上角浮動 Alert／提示區 */}
        {(seedAlert || shareToast || pitchToast || recorderAlert) && (
          <div className="pointer-events-none absolute top-1.5 right-3 z-40 flex max-w-[calc(100vw-24px)] flex-col items-end gap-1.5 sm:right-5">
            {shareToast && (
              <div
                role="status"
                data-testid="share-copy-toast"
                className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/95 px-4 py-2.5 text-xs font-semibold text-indigo-950 shadow-md backdrop-blur-xs"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-indigo-600" />
                <span>{shareToast}</span>
                <button
                  type="button"
                  aria-label="關閉分享提示"
                  onClick={() => {
                    if (shareToastTimerRef.current !== null) {
                      window.clearTimeout(shareToastTimerRef.current);
                    }
                    setShareToast(null);
                  }}
                  className="ml-1 rounded-md p-0.5 text-indigo-700/70 transition-colors hover:bg-indigo-100 hover:text-indigo-950"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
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

        {/* 固定高度狀態橫幅預留區（顯示與切換狀態時絕不擠動五線譜位置） */}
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

        {/* 主內容區 */}
        <div className="w-full flex-1 px-2 pt-0 pb-6 sm:px-6 sm:pb-10">
          {/* 0. 已載入分享／歷史重練題目輕量橫幅 */}
          {sharedScoreBanner.active && (
            <div
              role="status"
              data-testid="shared-score-banner"
              className="mx-auto mb-3 flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2 text-xs text-indigo-950 shadow-2xs"
            >
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 shrink-0 text-indigo-600" />
                <span className="font-semibold">
                  {sharedScoreBanner.source === 'history'
                    ? '已載入歷史練習題目'
                    : '已載入分享題目'}
                </span>
                <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                  Seed {currentScore.seed}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="shared-banner-new-score-btn"
                  onClick={() => void handleNextScore()}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-indigo-700"
                >
                  <span>開始新題目</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="關閉分享題目橫幅"
                  onClick={() => {
                    clearShareQueryFromBrowserUrl();
                    dismissSharedScoreBanner();
                  }}
                  className="rounded-md p-1 text-indigo-600/80 transition-colors hover:bg-indigo-100 hover:text-indigo-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 1. 評分準備面板（ready 狀態：首次耳機提示、收音防呆開關與「開始錄音評分」按鈕） */}
          {assessmentState === 'ready' && (
            <section
              data-testid="assessment-ready-panel"
              aria-label="視唱評分準備區"
              className="mx-auto mb-3 w-full max-w-5xl rounded-2xl border border-indigo-200/90 bg-indigo-50/45 px-4 py-3 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    data-testid="start-assessment-recording-button"
                    onClick={() => void handleStartAssessmentRecording()}
                    className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition-all hover:bg-rose-700 active:scale-[0.98]"
                  >
                    <Mic className="h-4 w-4" />
                    <span>開始錄音評分</span>
                  </button>

                  {/* 錄音時關閉節拍器聲音（僅保留視覺閃爍與游標） */}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 select-none hover:bg-slate-50">
                    <input
                      type="checkbox"
                      data-testid="mute-metronome-during-record-toggle"
                      checked={muteMetronomeDuringRecord}
                      onChange={(e) =>
                        setMuteMetronomeDuringRecord(e.target.checked)
                      }
                      className="h-3.5 w-3.5 rounded accent-indigo-600"
                    />
                    <VolumeX className="h-3.5 w-3.5 text-slate-500" />
                    <span>錄音時關閉節拍器聲音（僅保留視覺閃爍與游標）</span>
                  </label>

                  {/* 錄音時關閉示範音高，防止外放干擾音高分析 */}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 select-none hover:bg-slate-50">
                    <input
                      type="checkbox"
                      data-testid="mute-guide-pitch-during-record-toggle"
                      checked={muteGuidePitchDuringRecord}
                      onChange={(e) =>
                        setMuteGuidePitchDuringRecord(e.target.checked)
                      }
                      className="h-3.5 w-3.5 rounded accent-indigo-600"
                    />
                    <span>錄音時靜音示範音高</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleToggleAssessmentMode}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 transition-colors hover:bg-white hover:text-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>退出評分模式</span>
                </button>
              </div>

              {/* 內建 WebView / 非 HTTPS 環境提前警示 */}
              {inAppBrowserName && (
                <div
                  role="alert"
                  data-testid="in-app-browser-warning"
                  className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/95 px-3 py-2 text-xs text-rose-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>
                    <strong>偵測到 {inAppBrowserName} 內建瀏覽器：</strong>
                    App 內建瀏覽器通常無法穩定開啟麥克風錄音。請點擊右上角或右下角選單，改用{' '}
                    <strong>Chrome（Android）</strong> 或 <strong>Safari（iOS）</strong>{' '}
                    開啟本頁。
                  </span>
                </div>
              )}

              {!inAppBrowserName && isInsecureHttpEnv && (
                <div
                  role="alert"
                  data-testid="insecure-http-warning"
                  className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/95 px-3 py-2 text-xs text-rose-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>
                    <strong>非 HTTPS 連線環境：</strong>
                    行動與桌面瀏覽器僅允許在 HTTPS（或本機 localhost）開啟麥克風，請改以 HTTPS 網址開啟本站。
                  </span>
                </div>
              )}

              {/* 首次啟用輕量耳機提示 */}
              {showHeadphoneTip && (
                <div
                  data-testid="headphone-tip-banner"
                  className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/90 px-3 py-1.5 text-xs text-amber-900"
                >
                  <div className="flex items-center gap-2">
                    <Headphones className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      <strong>小提示：</strong>
                      建議配戴耳機進行錄音評分，以避免節拍器或伴奏漏音進入麥克風影響音準判定；未戴耳機時可勾選上方「錄音時關閉節拍器聲音」。
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="知道了，不再顯示耳機提示"
                    onClick={handleDismissHeadphoneTip}
                    className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold text-amber-800 transition-colors hover:bg-amber-200/60"
                  >
                    知道了
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 2. 評分總覽面板（results 狀態顯示於譜面上方） */}
          {isResultsReady && (
            <AssessmentSummaryPanel
              result={assessmentResult}
              totalNotes={activeTimeline.notes.length}
              autoDetectedLatencyMs={autoDetectedLatencyMs}
              strictness={assessmentStrictness}
              onStrictnessChange={setAssessmentStrictness}
              octaveTolerance={octaveTolerance}
              onOctaveToleranceChange={setOctaveTolerance}
              autoCalibrateLatency={autoCalibrateLatency}
              onAutoCalibrateLatencyChange={handleAutoCalibrateLatencyChange}
              manualLatencyMs={manualLatencyMs}
              onManualLatencyMsChange={handleManualLatencyMsChange}
              viewMode={resultViewMode}
              onViewModeChange={setResultViewMode}
              hasRecordedAudio={hasRecordedAudio}
              isPlayingRecording={isPlayingRecording}
              playbackMode={recordingPlaybackMode}
              onPlaybackModeChange={handlePlaybackModeChange}
              onTogglePlayRecording={() => void handleTogglePlayRecording()}
              onTryAgain={handleTryAgainSameScore}
              onNextScore={() => void handleNextScore()}
              onShareScore={() => void handleShareScore()}
              onExitAssessment={handleToggleAssessmentMode}
              cloudSyncState={cloudSyncState}
              isLoggedIn={Boolean(user)}
            />
          )}

          {/* 3. 主譜面／雙視圖區：結果頁切至 Piano Roll 時呈現「單行五線譜＋逐小節對齊 Piano Roll」，否則呈現標準多行五線譜 */}
          {isResultsReady && resultViewMode === 'piano_roll' ? (
            <AssessmentPianoRollView
              score={currentScore}
              timeline={activeTimeline}
              pitchFrames={pitchFrames}
              recordedDurationSec={recordedDurationSec}
              sampleRate={recordedSampleRate}
              assessmentResult={assessmentResult}
              noteAnnotation={noteAnnotation}
              showMeasureNumbers={showMeasureNumbers}
              showHarmonyHints={showHarmonyHints}
              satbMixer={satbMixer}
              onNoteClick={(ev, vId) => void handleNoteClick(ev, vId)}
              previewedEventId={previewedEventId}
              playheadSec={playbackPlayheadSec}
            />
          ) : (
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
              assessmentResult={isResultsReady ? assessmentResult : null}
              layoutMode="multiline"
              externalPlayheadSec={isResultsReady ? playbackPlayheadSec : null}
              externalMeasureDurationSec={
                isResultsReady ? activeTimeline.measureDurationSec : null
              }
            />
          )}
        </div>
      </div>

      {/* 三階段離線分析進度彈窗（analyzing 狀態） */}
      <AssessmentProgressModal
        isOpen={assessmentState === 'analyzing'}
        stage={analysisStage}
        analyzePercent={analysisProgress}
        onCancel={handleCancelAnalysis}
      />

      {/* 極簡底部鍵盤快捷鍵速查列 */}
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
              <span className="hidden md:inline">· </span>
              {isResultsReady
                ? '點擊或懸停已評分音符可查看音準與節奏診斷'
                : '點擊五線譜音符可試聽音高'}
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
