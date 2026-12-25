import { describe, expect, it } from 'vitest';
import type { NoteAssessment } from '../assessmentTypes';
import {
  alignedTimeToX,
  alignedXToTime,
  buildAlignedMeasureSegments,
  formatNoteAssessmentTooltip,
  type MeasureBound,
} from '../pianoRollAlignment';

describe('pianoRollAlignment 逐小節對齊映射與單音診斷', () => {
  const nonUniformBounds: MeasureBound[] = [
    // 第 0 小節：含譜號／調號／拍號，noteStartX (120) 顯著右移於 x (14)，右小節線位於 340
    {
      measureIndex: 0,
      x: 14,
      width: 326,
      noteStartX: 120,
      noteEndX: 334,
    },
    // 第 1 小節：密集 16 分音符小節，較寬 (280px)，範圍 340..620
    {
      measureIndex: 1,
      x: 340,
      width: 280,
      noteStartX: 352,
      noteEndX: 614,
    },
    // 第 2 小節：全音符稀疏小節，較窄 (200px)，範圍 620..820
    {
      measureIndex: 2,
      x: 620,
      width: 200,
      noteStartX: 632,
      noteEndX: 814,
    },
    // 第 3 小節（末小節）：雙終止線內側 noteEndX = 1044
    {
      measureIndex: 3,
      x: 820,
      width: 240,
      noteStartX: 832,
      noteEndX: 1044,
    },
  ];

  const measureStartSecs = [0, 4, 8, 12];
  const measureDurationSec = 4;
  const totalDurationSec = 16;

  it('正確對齊第 0 小節譜號偏移與各非等寬小節的小節線邊界', () => {
    const segments = buildAlignedMeasureSegments(
      nonUniformBounds,
      measureStartSecs,
      measureDurationSec,
      totalDurationSec
    );

    expect(segments).toHaveLength(4);
    // 第 0 小節 t = 0 精準對齊 noteStartX (120)，t = 4 對齊第 1 小節左小節線 (340)
    expect(alignedTimeToX(0, segments)).toBeCloseTo(120, 6);
    expect(alignedTimeToX(4, segments)).toBeCloseTo(340, 6);
    // 第 1 小節中點（t = 6s）位於 [340, 620] 正中央 480
    expect(alignedTimeToX(6, segments)).toBeCloseTo(480, 6);
    // 第 2 小節左小節線 (620) 與右小節線 (820)
    expect(alignedTimeToX(8, segments)).toBeCloseTo(620, 6);
    expect(alignedTimeToX(10, segments)).toBeCloseTo(720, 6);
    expect(alignedTimeToX(12, segments)).toBeCloseTo(820, 6);
    // 末小節結束於雙終止線內側 noteEndX (1044)
    expect(alignedTimeToX(16, segments)).toBeCloseTo(1044, 6);
  });

  it('alignedTimeToX 與 alignedXToTime 在全區間與越界外推皆嚴格互為反函式', () => {
    const segments = buildAlignedMeasureSegments(
      nonUniformBounds,
      measureStartSecs,
      measureDurationSec,
      totalDurationSec
    );

    const testTimes = [-0.5, 0, 1.25, 3.99, 4, 5.5, 8, 9.75, 12, 14.2, 16, 16.8];
    for (const t of testTimes) {
      const x = alignedTimeToX(t, segments);
      const roundTripped = alignedXToTime(x, segments);
      expect(roundTripped).toBeCloseTo(t, 6);
    }

    // 確認嚴格單調遞增（絕不因非等寬小節反轉或跳躍）
    let prevX = -Infinity;
    for (let t = -0.5; t <= 16.5; t += 0.25) {
      const x = alignedTimeToX(t, segments);
      expect(x).toBeGreaterThan(prevX);
      prevX = x;
    }
  });

  it('正確格式化各判定維度之單音診斷 Tooltip 文字', () => {
    const sharpNote: NoteAssessment = {
      noteId: 'm0-v0-e0',
      expectedMidi: 67, // G4
      actualMedianMidi: 67.54,
      pitchErrorCents: 54,
      onsetDeltaSec: 0.02,
      voicedRatio: 0.92,
      verdict: 'intonation_error',
      timingStatus: 'on_time',
      pitchStatus: 'sharp',
    };
    const sharpSummary = formatNoteAssessmentTooltip(sharpNote, 'G4');
    expect(sharpSummary.headline).toBe('目標 G4｜實際 +54¢（偏高）｜節奏準時');

    const lateNote: NoteAssessment = {
      noteId: 'm0-v0-e1',
      expectedMidi: 64, // E4
      actualMedianMidi: 63.92,
      pitchErrorCents: -8,
      onsetDeltaSec: 0.21,
      voicedRatio: 0.85,
      verdict: 'early_or_late',
      timingStatus: 'late',
      pitchStatus: 'accurate',
    };
    const lateSummary = formatNoteAssessmentTooltip(lateNote, 'E4');
    expect(lateSummary.headline).toBe('目標 E4｜音準正確（-8¢）｜拖拍 +210ms');

    const missingNote: NoteAssessment = {
      noteId: 'm0-v0-e2',
      expectedMidi: 62, // D4
      actualMedianMidi: null,
      pitchErrorCents: null,
      onsetDeltaSec: null,
      voicedRatio: 0.05,
      verdict: 'missing',
      timingStatus: 'missing',
      pitchStatus: 'missing',
    };
    const missingSummary = formatNoteAssessmentTooltip(missingNote, 'D4');
    expect(missingSummary.headline).toContain('目標 D4｜漏唱');
  });
});
