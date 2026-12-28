import { describe, expect, it } from 'vitest';
import { generateScore } from '../generator';
import {
  buildShareParamsFromScore,
  buildShareUrl,
  decodeShareParams,
  DEFAULT_EXERCISE_CONFIG,
  encodeShareParams,
  sanitizeExerciseConfig,
  type ShareableExerciseParams,
} from '../shareCodec';

describe('shareCodec 題目分享編解碼器', () => {
  it('支援完整參數往返編解碼（Round-trip）並 100% 重現相同樂譜', () => {
    const original: ShareableExerciseParams = {
      seed: '847291035',
      instrument: 'vocal_solo',
      vocalPart: 'tenor',
      tenorClef: 'treble',
      level: 5,
      timeSignature: '7/8',
      keySignature: 'F#',
      mode: 'harmonic_minor',
      measureCount: 16,
      bpm: 84,
      noteAnnotation: 'solfege_movable',
      octaveTolerance: false,
    };

    const url = buildShareUrl('https://sightread.example.com/', original);
    const decoded = decodeShareParams(url);

    expect(decoded).not.toBeNull();
    expect(decoded!.warnings).toEqual([]);
    expect(decoded!.seed).toBe('847291035');
    expect(decoded!.scoreConfig).toEqual({
      instrument: 'vocal_solo',
      vocalPart: 'tenor',
      tenorClef: 'treble',
      level: 5,
      timeSignature: '7/8',
      keySignature: 'F#',
      mode: 'harmonic_minor',
      measureCount: 16,
      seed: '847291035',
    });
    expect(decoded!.bpm).toBe(84);
    expect(decoded!.noteAnnotation).toBe('solfege_movable');
    expect(decoded!.octaveTolerance).toBe(false);
    expect(decoded!.source).toBe('share');

    // 以相同參數與解碼結果分別生成樂譜，必須 100% 一致
    const scoreA = generateScore({
      instrument: original.instrument,
      vocalPart: original.vocalPart,
      tenorClef: original.tenorClef,
      level: original.level,
      timeSignature: original.timeSignature,
      keySignature: original.keySignature,
      mode: original.mode,
      measureCount: original.measureCount,
      seed: original.seed,
    });
    const scoreB = generateScore(decoded!.scoreConfig);
    expect(scoreB).toEqual(scoreA);
  });

  it('由數值型 seed（GeneratedScore.seed）產生分享連結後另開解碼，必須 100% 重現相同 seed 與譜面音符', () => {
    // 模擬真實流程：Store 以數值 seed 生成樂譜 -> 按「分享」轉為網址 -> 另開頁面解碼重繪
    const originalScore = generateScore({
      instrument: 'cello',
      level: 3,
      timeSignature: '4/4',
      keySignature: 'C',
      mode: 'major',
      measureCount: 4,
      seed: 1584603502,
    });

    const shareUrl = buildShareUrl(
      'http://localhost:3000/',
      buildShareParamsFromScore(originalScore, { bpm: 60 })
    );
    const decoded = decodeShareParams(shareUrl);

    expect(decoded).not.toBeNull();
    expect(decoded!.normalizedSeed).toBe(originalScore.seed);

    const reopenedScore = generateScore(decoded!.scoreConfig);
    expect(reopenedScore.seed).toBe(originalScore.seed);
    expect(reopenedScore.measures).toEqual(originalScore.measures);
  });

  it('支援 SATB 聚焦聲部與歷史重練來源標記往返編解碼', () => {
    const score = generateScore({
      instrument: 'vocal_satb',
      level: 4,
      timeSignature: '6/8',
      keySignature: 'Eb',
      mode: 'major',
      measureCount: 8,
      seed: 123456789,
    });

    const params = buildShareParamsFromScore(score, {
      bpm: 72,
      noteAnnotation: 'scale_degrees',
      octaveTolerance: true,
      satbFocusedPart: 'alto',
      source: 'history',
    });

    const sp = encodeShareParams(params);
    // 預設 octaveTolerance=true 時不寫入多餘 oct 參數，保持網址簡潔
    expect(sp.has('oct')).toBe(false);
    expect(sp.get('fp')).toBe('alto');
    expect(sp.get('src')).toBe('history');

    const decoded = decodeShareParams(sp);
    expect(decoded).not.toBeNull();
    expect(decoded!.satbFocusedPart).toBe('alto');
    expect(decoded!.octaveTolerance).toBe(true);
    expect(decoded!.source).toBe('history');
    expect(decoded!.warnings).toEqual([]);
  });

  it('缺少有效 seed 參數時回傳 null（維持進入設定精靈）', () => {
    expect(decodeShareParams('')).toBeNull();
    expect(decodeShareParams('?i=piano&l=3')).toBeNull();
    expect(decodeShareParams('?s=   &i=piano')).toBeNull();
    expect(decodeShareParams(null)).toBeNull();
    expect(decodeShareParams(undefined)).toBeNull();
  });

  it('面對缺漏與遭惡意竄改的非法參數時安全降級而不崩潰', () => {
    const tampered =
      '?s=custom-seed-42&i=trumpet_invalid&vp=baritone&tc=alto&l=99&ts=13/16&k=H#&m=dorian&mc=32&bpm=9999&na=<script>&oct=maybe&fp=lead';
    const decoded = decodeShareParams(tampered);

    expect(decoded).not.toBeNull();
    expect(decoded!.seed).toBe('custom-seed-42');
    expect(decoded!.scoreConfig.instrument).toBe(
      DEFAULT_EXERCISE_CONFIG.instrument
    );
    expect(decoded!.scoreConfig.level).toBe(DEFAULT_EXERCISE_CONFIG.level);
    expect(decoded!.scoreConfig.timeSignature).toBe(
      DEFAULT_EXERCISE_CONFIG.timeSignature
    );
    expect(decoded!.scoreConfig.keySignature).toBe(
      DEFAULT_EXERCISE_CONFIG.keySignature
    );
    expect(decoded!.scoreConfig.mode).toBe(DEFAULT_EXERCISE_CONFIG.mode);
    expect(decoded!.scoreConfig.measureCount).toBe(
      DEFAULT_EXERCISE_CONFIG.measureCount
    );
    expect(decoded!.bpm).toBe(300); // 超出上限自動 clamp 至 300
    expect(decoded!.noteAnnotation).toBe('off');
    expect(decoded!.octaveTolerance).toBe(true);
    expect(decoded!.satbFocusedPart).toBeNull();
    expect(decoded!.warnings.length).toBeGreaterThanOrEqual(8);

    // 降級後的 config 仍可直接合法生成樂譜
    const score = generateScore(decoded!.scoreConfig);
    expect(score.measures.length).toBe(DEFAULT_EXERCISE_CONFIG.measureCount);
  });

  it('超長 seed 會被截斷保護，過低 BPM 會自動 clamp 至 40', () => {
    const longSeed = 'a'.repeat(200);
    const decoded = decodeShareParams(`?s=${longSeed}&bpm=5`);
    expect(decoded).not.toBeNull();
    expect(decoded!.seed.length).toBe(64);
    expect(decoded!.bpm).toBe(40);
  });

  it('sanitizeExerciseConfig 可安全清理損毀或不完整的 JSONB 物件', () => {
    const clean = sanitizeExerciseConfig({
      instrument: 'violin',
      level: 7,
      timeSignature: '5/4',
      keySignature: 'Db',
      mode: 'natural_minor',
      measureCount: 4,
      bpm: 112,
      wizardPool: {
        selectedTimeSigs: ['5/4', 'bad_ts', '7/8'],
        selectedKeyIds: ['Db:minor', 'bad:key', 'C:major'],
      },
    });

    expect(clean.instrument).toBe('violin');
    expect(clean.level).toBe(7);
    expect(clean.timeSignature).toBe('5/4');
    expect(clean.keySignature).toBe('Db');
    expect(clean.mode).toBe('natural_minor');
    expect(clean.wizardPool?.selectedTimeSigs).toEqual(['5/4', '7/8']);
    expect(clean.wizardPool?.selectedKeyIds).toEqual(['Db:minor', 'C:major']);

    // 完全空值也能安全降級
    const fallback = sanitizeExerciseConfig(null);
    expect(fallback.instrument).toBe(DEFAULT_EXERCISE_CONFIG.instrument);
    expect(fallback.bpm).toBe(DEFAULT_EXERCISE_CONFIG.bpm);
  });
});
