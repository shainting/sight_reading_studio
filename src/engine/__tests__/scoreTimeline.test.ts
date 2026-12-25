import { describe, expect, it } from 'vitest';
import { generateScore } from '../generator';
import {
  buildScoreTimeline,
  scoreToExpectedNotes,
  unitsToSeconds,
} from '../scoreTimeline';

describe('scoreTimeline 樂譜時間軸轉換器', () => {
  it('能依各種拍號的速度基準正確換算秒數並與 Tone.Transport 同步', () => {
    // 4/4（♩=120）：1 小節 48 units = 2.0s
    expect(unitsToSeconds(48, 120, '4/4')).toBeCloseTo(2.0, 6);
    // 2/2（𝅗𝅥=60 => ♩=120）：1 小節 48 units = 2.0s
    expect(unitsToSeconds(48, 60, '2/2')).toBeCloseTo(2.0, 6);
    // 6/8（♩.=60 => ♩=90）：1 小節 36 units = 2.0s（兩個附點四分拍各 1.0s）
    expect(unitsToSeconds(36, 60, '6/8')).toBeCloseTo(2.0, 6);
    // 3/8（♪=120 => ♩=60）：1 小節 18 units = 1.5s
    expect(unitsToSeconds(18, 120, '3/8')).toBeCloseTo(1.5, 6);
    // 7/8（♩=80）：每八分 0.375s，每小節 42 units = 2.625s
    expect(unitsToSeconds(42, 80, '7/8')).toBeCloseTo(2.625, 6);
    // 5/8（♩=80）：每小節 30 units = 1.875s
    expect(unitsToSeconds(30, 80, '5/8')).toBeCloseTo(1.875, 6);
  });

  it('將單聲部視唱樂譜正確轉換為遞增 ExpectedNote[] 並自動排除休止符', () => {
    const score = generateScore({
      instrument: 'vocal_solo',
      vocalPart: 'soprano',
      level: 3,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 202601,
    });

    const timeline = buildScoreTimeline(score, 120);
    expect(timeline.targetVoiceId).toBe('melody');
    expect(timeline.totalDurationSec).toBeCloseTo(8.0, 6);
    expect(timeline.measureDurationSec).toBeCloseTo(2.0, 6);
    expect(timeline.measureStartSecs).toEqual([0, 2, 4, 6]);
    expect(timeline.notes.length).toBeGreaterThan(0);

    // 檢查時間軸嚴格遞增且不重疊，所有欄位型別完整
    for (let i = 0; i < timeline.notes.length; i += 1) {
      const note = timeline.notes[i];
      expect(note.noteId).toBeTruthy();
      expect(Number.isInteger(note.midi)).toBe(true);
      expect(note.startSec).toBeGreaterThanOrEqual(0);
      expect(note.endSec).toBeGreaterThan(note.startSec);
      expect(note.endSec).toBeLessThanOrEqual(timeline.totalDurationSec + 1e-6);
      if (i > 0) {
        expect(note.startSec).toBeGreaterThanOrEqual(
          timeline.notes[i - 1].endSec - 1e-6
        );
      }
    }

    // 確認排除所有休止符，音符數量與樂譜非休止事件數完全相符
    const expectedNonRestCount = score.measures.reduce(
      (sum, m) =>
        sum +
        m.voices[0].events.filter((ev) => !ev.isRest && ev.pitches.length > 0)
          .length,
      0
    );
    expect(timeline.notes.length).toBe(expectedNonRestCount);
  });

  it('支援鋼琴預設取右手旋律（treble）與 SATB 指定特定目標聲部（如 bass / tenor）', () => {
    const pianoScore = generateScore({
      instrument: 'piano',
      level: 2,
      timeSignature: '3/4',
      keySignature: 'G',
      mode: 'major',
      measureCount: 4,
      seed: 3344,
    });
    const pianoTimeline = buildScoreTimeline(pianoScore, 90);
    expect(pianoTimeline.targetVoiceId).toBe('treble');
    expect(pianoTimeline.notes.every((n) => n.voiceId === 'treble')).toBe(true);

    const satbScore = generateScore({
      instrument: 'vocal_satb',
      level: 2,
      timeSignature: '4/4',
      keySignature: 'F',
      mode: 'major',
      measureCount: 4,
      seed: 5566,
    });

    const defaultSatbNotes = scoreToExpectedNotes(satbScore, 80);
    expect(defaultSatbNotes.every((n) => n.voiceId === 'soprano')).toBe(true);

    const bassSatbTimeline = buildScoreTimeline(satbScore, 80, {
      targetVoiceId: 'bass',
    });
    expect(bassSatbTimeline.targetVoiceId).toBe('bass');
    expect(bassSatbTimeline.notes.every((n) => n.voiceId === 'bass')).toBe(true);
    expect(bassSatbTimeline.maxMidi!).toBeLessThanOrEqual(64);
  });
});
