import { describe, expect, it } from 'vitest';
import type { AssessmentResult } from '../assessmentTypes';
import {
  calculatePracticeStats,
  diffCalendarDays,
  summarizeAssessmentMetrics,
  toLocalDateKey,
  type PracticeSessionRecord,
} from '../statsCalculator';

function makeSession(
  overrides: Partial<PracticeSessionRecord> & { id: string; created_at: string }
): PracticeSessionRecord {
  return {
    mode: 'assessment',
    seed: '100001',
    exercise_config: {
      schemaVersion: 1,
      instrument: 'vocal_solo',
      vocalPart: 'soprano',
      tenorClef: 'bass',
      level: 3,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 8,
      bpm: 72,
    },
    score_percent: 88,
    strictness: 'moderate',
    counts: {
      correct: 14,
      wrong: 1,
      missing: 0,
      earlyOrLate: 1,
      intonationError: 0,
    },
    avg_pitch_error_cents: 4,
    avg_onset_delta_ms: 10,
    estimated_latency_ms: 45,
    ...overrides,
  };
}

describe('statsCalculator 練習統計與弱項診斷引擎', () => {
  it('以使用者本地時區（Asia/Taipei）跨午夜計算連續天數，不受 UTC 同一天干擾', () => {
    // 台灣時間 2026-12-28 23:30 (+08:00) = UTC 2026-12-28T15:30:00Z
    // 台灣時間 2026-12-29 00:15 (+08:00) = UTC 2026-12-28T16:15:00Z（UTC 仍是 12/28！）
    const sessions = [
      makeSession({ id: 's1', created_at: '2026-12-28T15:30:00Z' }),
      makeSession({ id: 's2', created_at: '2026-12-28T16:15:00Z' }),
    ];

    expect(toLocalDateKey('2026-12-28T15:30:00Z', 'Asia/Taipei')).toBe(
      '2026-12-28'
    );
    expect(toLocalDateKey('2026-12-28T16:15:00Z', 'Asia/Taipei')).toBe(
      '2026-12-29'
    );
    expect(diffCalendarDays('2026-12-28', '2026-12-29')).toBe(1);

    const statsTaipei = calculatePracticeStats(sessions, {
      now: new Date('2026-12-29T02:00:00Z'), // 台灣 12/29 10:00
      timeZone: 'Asia/Taipei',
    });

    expect(statsTaipei.uniquePracticeDays).toBe(2);
    expect(statsTaipei.currentStreak).toBe(2);
    expect(statsTaipei.bestStreak).toBe(2);
    expect(statsTaipei.practicedToday).toBe(true);
  });

  it('支援跨年連續天數與昨日練習維持 Streak，但中斷超過 1 天時 Current Streak 歸零', () => {
    const sessions = [
      makeSession({ id: 'a1', created_at: '2026-12-30T12:00:00+08:00' }),
      makeSession({ id: 'a2', created_at: '2026-12-31T22:00:00+08:00' }),
      makeSession({ id: 'a3', created_at: '2027-01-01T09:00:00+08:00' }),
    ];

    // 情境 A：現在是 2027-01-02（昨日 1/1 有練，今日尚未練）→ Current Streak 維持 3 天
    const statsNextDay = calculatePracticeStats(sessions, {
      now: new Date('2027-01-02T14:00:00+08:00'),
      timeZone: 'Asia/Taipei',
    });
    expect(statsNextDay.currentStreak).toBe(3);
    expect(statsNextDay.bestStreak).toBe(3);
    expect(statsNextDay.practicedToday).toBe(false);

    // 情境 B：現在是 2027-01-03（已中斷超過 1 天）→ Current Streak 歸零，Best Streak 維持 3
    const statsBroken = calculatePracticeStats(sessions, {
      now: new Date('2027-01-03T10:00:00+08:00'),
      timeZone: 'Asia/Taipei',
    });
    expect(statsBroken.currentStreak).toBe(0);
    expect(statsBroken.bestStreak).toBe(3);
    expect(statsBroken.practicedToday).toBe(false);
  });

  it('準確診斷習慣音準偏高（Sharp）與起音拖拍（Late）', () => {
    const sessions = [
      makeSession({
        id: 'sharp-1',
        created_at: '2026-12-27T10:00:00+08:00',
        score_percent: 72,
        avg_pitch_error_cents: 26,
        avg_onset_delta_ms: 82,
      }),
      makeSession({
        id: 'sharp-2',
        created_at: '2026-12-28T10:00:00+08:00',
        score_percent: 76,
        avg_pitch_error_cents: 30,
        avg_onset_delta_ms: 94,
      }),
    ];

    const stats = calculatePracticeStats(sessions, {
      now: new Date('2026-12-28T12:00:00+08:00'),
      timeZone: 'Asia/Taipei',
    });

    expect(stats.recentAvgPitchErrorCents).toBe(28);
    expect(stats.recentAvgOnsetDeltaMs).toBe(88);
    expect(stats.diagnostics.some((d) => d.id === 'pitch_sharp')).toBe(true);
    expect(stats.diagnostics.some((d) => d.id === 'timing_late')).toBe(true);
  });

  it('準確診斷習慣音準偏低（Flat）、起音搶拍（Early）與漏唱比例偏高', () => {
    const sessions = [
      makeSession({
        id: 'flat-1',
        created_at: '2026-12-28T09:00:00+08:00',
        score_percent: 58,
        avg_pitch_error_cents: -24,
        avg_onset_delta_ms: -75,
        counts: {
          correct: 6,
          wrong: 1,
          missing: 5,
          earlyOrLate: 2,
          intonationError: 2,
        },
      }),
      makeSession({
        id: 'flat-2',
        created_at: '2026-12-28T11:00:00+08:00',
        score_percent: 62,
        avg_pitch_error_cents: -20,
        avg_onset_delta_ms: -65,
        counts: {
          correct: 7,
          wrong: 1,
          missing: 4,
          earlyOrLate: 2,
          intonationError: 2,
        },
      }),
    ];

    const stats = calculatePracticeStats(sessions, {
      now: new Date('2026-12-28T12:00:00+08:00'),
      timeZone: 'Asia/Taipei',
    });

    expect(stats.diagnostics.some((d) => d.id === 'pitch_flat')).toBe(true);
    expect(stats.diagnostics.some((d) => d.id === 'timing_early')).toBe(true);
    expect(stats.diagnostics.some((d) => d.id === 'missing_high')).toBe(true);
  });

  it('表現穩定無顯著弱項時給予正向診斷並正確計算平均分與趨勢陣列順序', () => {
    const sessions = [
      makeSession({
        id: 'late-ts',
        created_at: '2026-12-28T15:00:00+08:00',
        score_percent: 96,
      }),
      makeSession({
        id: 'early-ts',
        created_at: '2026-12-26T15:00:00+08:00',
        score_percent: 84,
      }),
    ];

    const stats = calculatePracticeStats(sessions, {
      now: new Date('2026-12-28T18:00:00+08:00'),
      timeZone: 'Asia/Taipei',
    });

    expect(stats.totalSessions).toBe(2);
    expect(stats.averageScore).toBe(90);
    expect(stats.bestScore).toBe(96);
    // 趨勢陣列必由舊到新排序
    expect(stats.recentTrend.map((p) => p.id)).toEqual(['early-ts', 'late-ts']);
    expect(stats.diagnostics).toHaveLength(1);
    expect(stats.diagnostics[0].id).toBe('positive');
  });

  it('summarizeAssessmentMetrics 計算帶正負號平均值時自動排除漏唱音符', () => {
    const mockResult: AssessmentResult = {
      estimatedLatencySec: 0.064,
      strictness: 'moderate',
      onsetToleranceSec: 0.12,
      scorePercent: 75,
      correct: 2,
      wrong: 0,
      missing: 1,
      earlyOrLate: 0,
      intonationError: 1,
      counts: {
        correct: 2,
        wrong: 0,
        missing: 1,
        earlyOrLate: 0,
        intonationError: 1,
      },
      noteResults: [
        {
          noteId: 'n1',
          expectedMidi: 60,
          actualMedianMidi: 60.2,
          pitchErrorCents: 20,
          onsetDeltaSec: 0.05,
          voicedRatio: 0.9,
          verdict: 'correct',
          timingStatus: 'on_time',
          pitchStatus: 'accurate',
        },
        {
          noteId: 'n2',
          expectedMidi: 62,
          actualMedianMidi: 62.4,
          pitchErrorCents: 40,
          onsetDeltaSec: -0.02,
          voicedRatio: 0.85,
          verdict: 'intonation_error',
          timingStatus: 'on_time',
          pitchStatus: 'sharp',
        },
        {
          noteId: 'n3',
          expectedMidi: 64,
          actualMedianMidi: null,
          pitchErrorCents: null,
          onsetDeltaSec: null,
          voicedRatio: 0,
          verdict: 'missing',
          timingStatus: 'missing',
          pitchStatus: 'missing',
        },
      ],
    };

    const summary = summarizeAssessmentMetrics(mockResult);
    expect(summary.avgPitchErrorCents).toBe(30); // (20 + 40) / 2
    expect(summary.avgOnsetDeltaMs).toBe(15); // (50 - 20) / 2
    expect(summary.estimatedLatencyMs).toBe(64);
  });
});
