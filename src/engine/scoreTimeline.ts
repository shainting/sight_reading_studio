/**
 * 樂譜時間軸轉換器
 * 將 GeneratedScore 與當前 BPM 轉換為與 Tone.Transport 嚴格同步的線性目標音符陣列 ExpectedNote[]。
 */

import { getTransportQuarterBpm } from './audioPlayer';
import { formatAccidentalGlyph } from './musicTheory';
import {
  UNITS_PER_QUARTER,
  type GeneratedScore,
  type TimeSignatureId,
  type VoiceId,
} from './types';

/** 單一目標音符之線性時間區間（秒數皆以第 1 小節第 1 拍為 t = 0） */
export interface ExpectedNote {
  noteId: string;
  midi: number;
  startSec: number;
  endSec: number;
  measureIndex: number;
  voiceId: VoiceId;
  pitchLabel: string;
}

/** 整首樂譜的線性時間軸結構（供 Piano Roll 視覺化與後續對齊分析使用） */
export interface ScoreTimeline {
  notes: ExpectedNote[];
  totalDurationSec: number;
  measureDurationSec: number;
  measureStartSecs: number[];
  bpm: number;
  targetVoiceId: VoiceId;
  minMidi: number | null;
  maxMidi: number | null;
}

export interface BuildScoreTimelineOptions {
  /** 指定要抽取的目標聲部（例如 SATB 指定 soprano / alto / tenor / bass；未傳則自動選擇主旋律聲部） */
  targetVoiceId?: VoiceId | null;
}

/**
 * 將內部整數時值單位（12 units = 1 quarter）依當前 BPM 與拍號換算為精確秒數。
 * 共用 getTransportQuarterBpm，確保與 Tone.Transport 在全 14 種拍號下 100% 同步。
 */
export function unitsToSeconds(
  units: number,
  bpm: number,
  timeSignature: TimeSignatureId
): number {
  const quarterBpm = getTransportQuarterBpm(bpm, timeSignature);
  const secondsPerQuarter = 60 / quarterBpm;
  return (units / UNITS_PER_QUARTER) * secondsPerQuarter;
}

/**
 * 依樂譜編制決定預設要檢驗的目標旋律聲部：
 * - 若有明確指定且存在於樂譜中，優先使用指定聲部
 * - 人聲四部（vocal_satb）：預設 soprano
 * - 鋼琴大譜表（piano）：預設 treble（右手旋律）
 * - 單聲部樂器／人聲：melody
 */
export function resolveTargetVoiceId(
  score: GeneratedScore,
  preferredVoiceId?: VoiceId | null
): VoiceId {
  const firstMeasureVoices = score.measures[0]?.voices ?? [];
  const availableVoiceIds = new Set(firstMeasureVoices.map((v) => v.voiceId));

  if (preferredVoiceId && availableVoiceIds.has(preferredVoiceId)) {
    return preferredVoiceId;
  }

  if (score.isSatb && availableVoiceIds.has('soprano')) {
    return 'soprano';
  }
  if (score.config.instrument === 'piano' && availableVoiceIds.has('treble')) {
    return 'treble';
  }
  if (availableVoiceIds.has('melody')) {
    return 'melody';
  }
  return firstMeasureVoices[0]?.voiceId ?? 'melody';
}

/**
 * 將 GeneratedScore 與當前 BPM 轉換為完整線性時間軸（含 ExpectedNote[] 與小節線秒數）
 */
export function buildScoreTimeline(
  score: GeneratedScore,
  bpm: number,
  options?: BuildScoreTimelineOptions
): ScoreTimeline {
  const timeSignature = score.config.timeSignature;
  const targetVoiceId = resolveTargetVoiceId(score, options?.targetVoiceId);
  const notes: ExpectedNote[] = [];
  const measureStartSecs: number[] = [];

  let minMidi: number | null = null;
  let maxMidi: number | null = null;

  for (const measure of score.measures) {
    const measureStartUnit = measure.index * score.unitsPerMeasure;
    measureStartSecs.push(unitsToSeconds(measureStartUnit, bpm, timeSignature));

    const voice =
      measure.voices.find((v) => v.voiceId === targetVoiceId) ??
      measure.voices[0];
    if (!voice) continue;

    for (const ev of voice.events) {
      if (ev.isRest || ev.pitches.length === 0) continue;

      // 單音取唯一音高；若遇和弦（依低至高排序）取最高音作為主旋律目標
      const targetPitch = ev.pitches[ev.pitches.length - 1];
      const startSec = unitsToSeconds(ev.startUnitGlobal, bpm, timeSignature);
      const endSec = unitsToSeconds(
        ev.startUnitGlobal + ev.durationUnits,
        bpm,
        timeSignature
      );

      if (minMidi === null || targetPitch.midi < minMidi) {
        minMidi = targetPitch.midi;
      }
      if (maxMidi === null || targetPitch.midi > maxMidi) {
        maxMidi = targetPitch.midi;
      }

      notes.push({
        noteId: ev.id,
        midi: targetPitch.midi,
        startSec,
        endSec,
        measureIndex: measure.index,
        voiceId: voice.voiceId,
        pitchLabel: `${targetPitch.step}${formatAccidentalGlyph(targetPitch.accidental)}${targetPitch.octave}`,
      });
    }
  }

  return {
    notes,
    totalDurationSec: unitsToSeconds(score.totalUnits, bpm, timeSignature),
    measureDurationSec: unitsToSeconds(score.unitsPerMeasure, bpm, timeSignature),
    measureStartSecs,
    bpm,
    targetVoiceId,
    minMidi,
    maxMidi,
  };
}

/**
 * 便捷轉換函式：直接將 GeneratedScore 與當前 BPM 轉為 ExpectedNote[]
 */
export function scoreToExpectedNotes(
  score: GeneratedScore,
  bpm: number,
  targetVoiceId?: VoiceId | null
): ExpectedNote[] {
  return buildScoreTimeline(score, bpm, { targetVoiceId }).notes;
}
