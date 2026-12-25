'use client';

/**
 * 等級規格視覺預覽面板（對齊 Sight Reading Factory Level 頁右側預覽）
 * 使用 VexFlow 4 SVG 真實繪製：
 * 1. 音域（Range）：依當前樂器譜號繪製最低音與最高音於五線譜上
 * 2. 節奏音符（Rhythms）：依等級繪製該級別涵蓋的真實印刷音符時值
 * 3. 休止符（Rests）：依等級繪製允許的休止符符號
 * 4. 最大跳進（Largest Leap）與技巧特色清單
 */

import React, { useEffect, useRef } from 'react';
import {
  Accidental,
  Barline,
  Dot,
  Formatter,
  Renderer,
  Stave,
  StaveNote,
  Stem,
  Voice,
} from 'vexflow';
import { Check } from 'lucide-react';
import {
  DIFFICULTY_SPECS,
  getMelodyClef,
  getMelodyMidiRange,
  getPianoBassMidiRange,
} from '@/engine/musicTheory';
import type {
  DifficultyLevel,
  DurationCode,
  InstrumentId,
  TenorClefChoice,
  VocalPartId,
} from '@/engine/types';

interface LevelPreviewPanelProps {
  instrument: InstrumentId;
  vocalPart: VocalPartId;
  tenorClef?: TenorClefChoice;
  level: DifficultyLevel;
}

const MIDI_NOTE_MAP: readonly { step: string; acc: '#' | 'b' | null; display: string }[] = [
  { step: 'c', acc: null, display: 'C' },
  { step: 'c', acc: '#', display: 'C♯' },
  { step: 'd', acc: null, display: 'D' },
  { step: 'e', acc: 'b', display: 'E♭' },
  { step: 'e', acc: null, display: 'E' },
  { step: 'f', acc: null, display: 'F' },
  { step: 'f', acc: '#', display: 'F♯' },
  { step: 'g', acc: null, display: 'G' },
  { step: 'a', acc: 'b', display: 'A♭' },
  { step: 'a', acc: null, display: 'A' },
  { step: 'b', acc: 'b', display: 'B♭' },
  { step: 'b', acc: null, display: 'B' },
];

function midiToVexInfo(midi: number) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const def = MIDI_NOTE_MAP[pc];
  return {
    vexKey: `${def.step}${def.acc ?? ''}/${octave}`,
    acc: def.acc,
    label: `${def.display}${octave}`,
  };
}

function getRhythmCodesForLevel(level: DifficultyLevel): DurationCode[] {
  if (level <= 2) return ['w', 'h', 'hd', 'q', 'qd'];
  if (level <= 5) return ['w', 'h', 'hd', 'q', 'qd', '8'];
  return ['w', 'h', 'hd', 'q', 'qd', '8', '8d', '16'];
}

function getRestCodesForLevel(
  level: DifficultyLevel
): Array<'h' | 'hd' | 'q' | 'qd' | '8'> {
  if (level === 1) return ['qd'];
  if (level <= 4) return ['h', 'hd', 'q', 'qd'];
  return ['h', 'hd', 'q', 'qd', '8'];
}

const LEAP_LABELS: Record<number, string> = {
  1: '2 度',
  2: '3 度',
  3: '4 度',
  4: '5 度',
  5: '6 度',
  6: '7 度',
  7: '8 度',
};

const PIANO_LH_LABELS: Record<string, string> = {
  'whole-root': '全音符根音長音',
  'half-root-fifth': '根音與五音交替',
  'open-fifth': '開放五度雙音',
  'block-chords': '柱式三和弦',
  'broken-triad': '分解三和弦',
  'alberti-arpeggio': '阿爾貝提低音',
  'mixed-accompaniment': '混合柱式與分解',
  'virtuoso-accompaniment': '演奏級華麗伴奏',
};

function toVexDuration(code: DurationCode, isRest = false): { dur: string; dotted: boolean } {
  const dotted = code.endsWith('d');
  const base = dotted ? code.slice(0, -1) : code;
  const dur = `${base}${isRest ? 'r' : ''}`;
  return { dur, dotted };
}

export function LevelPreviewPanel({
  instrument,
  vocalPart,
  tenorClef = 'bass',
  level,
}: LevelPreviewPanelProps) {
  const rangeContainerRef = useRef<HTMLDivElement | null>(null);
  const rhythmsContainerRef = useRef<HTMLDivElement | null>(null);
  const restsContainerRef = useRef<HTMLDivElement | null>(null);

  const spec = DIFFICULTY_SPECS[level];
  const clef = getMelodyClef(instrument, vocalPart, tenorClef);
  const melodyRange = getMelodyMidiRange(instrument, level, vocalPart);
  const pianoBassRange = instrument === 'piano' ? getPianoBassMidiRange(level) : null;
  const lowInfo = midiToVexInfo(melodyRange.min);
  const highInfo = midiToVexInfo(melodyRange.max);

  // 1. 渲染 Range 迷你音域五線譜
  useEffect(() => {
    const container = rangeContainerRef.current;
    if (!container) return;
    container.innerHTML = '';

    try {
      const width = 220;
      const height = 108;
      const renderer = new Renderer(container, Renderer.Backends.SVG);
      renderer.resize(width, height);
      const context = renderer.getContext();

      const stave = new Stave(8, 16, 200);
      const vexClef = clef === 'treble_8vb' ? 'treble' : clef;
      const octaveShift = clef === 'treble_8vb' ? -1 : 0;
      if (clef === 'treble_8vb') {
        stave.addClef('treble', 'default', '8vb');
      } else {
        stave.addClef(vexClef);
      }
      stave.setContext(context).draw();

      const lowNote = new StaveNote({
        clef: vexClef,
        keys: [lowInfo.vexKey],
        duration: 'w',
        octave_shift: octaveShift,
      });
      if (lowInfo.acc) {
        lowNote.addModifier(new Accidental(lowInfo.acc), 0);
      }

      const highNote = new StaveNote({
        clef: vexClef,
        keys: [highInfo.vexKey],
        duration: 'w',
        octave_shift: octaveShift,
      });
      if (highInfo.acc) {
        highNote.addModifier(new Accidental(highInfo.acc), 0);
      }

      const voice = new Voice({ num_beats: 8, beat_value: 4 })
        .setStrict(false)
        .addTickables([lowNote, highNote]);

      new Formatter().joinVoices([voice]).format([voice], 120);
      voice.draw(context, stave);
    } catch {
      // 忽略瀏覽器異常渲染
    }
  }, [clef, lowInfo.vexKey, lowInfo.acc, highInfo.vexKey, highInfo.acc]);

  // 2. 渲染 Rhythms 真實音符一列（隱藏五線譜線與左右小節線，僅保留乾淨印刷音符）
  useEffect(() => {
    const container = rhythmsContainerRef.current;
    if (!container) return;
    container.innerHTML = '';

    try {
      const codes = getRhythmCodesForLevel(level);
      const width = Math.max(220, codes.length * 38 + 20);
      const height = 56;
      const renderer = new Renderer(container, Renderer.Backends.SVG);
      renderer.resize(width, height);
      const context = renderer.getContext();

      // 透明五線譜僅作座標基準，不畫任何橫線與小節線（b/4 對應 y = -18 + 60 = 42px，完整顯示音符頭與上符桿）
      const invisibleStave = new Stave(4, -18, width - 8);
      invisibleStave.setBegBarType(Barline.type.NONE);
      invisibleStave.setEndBarType(Barline.type.NONE);
      for (let line = 0; line < 5; line += 1) {
        invisibleStave.setConfigForLine(line, { visible: false });
      }
      invisibleStave.setContext(context).draw();

      const notes = codes.map((code) => {
        const { dur, dotted } = toVexDuration(code, false);
        const sn = new StaveNote({
          clef: 'treble',
          keys: ['b/4'],
          duration: dur,
          stem_direction: Stem.UP,
        });
        if (dotted) {
          Dot.buildAndAttach([sn], { all: true });
        }
        return sn;
      });

      const voice = new Voice({ num_beats: 16, beat_value: 4 })
        .setStrict(false)
        .addTickables(notes);

      new Formatter().joinVoices([voice]).format([voice], width - 28);
      voice.draw(context, invisibleStave);
    } catch {
      // 忽略異常
    }
  }, [level]);

  // 3. 渲染 Rests 休止符一列
  useEffect(() => {
    const container = restsContainerRef.current;
    if (!container) return;
    container.innerHTML = '';

    const restCodes = getRestCodesForLevel(level);
    if (restCodes.length === 0) return;

    try {
      const width = Math.max(120, restCodes.length * 38 + 20);
      const height = 46;
      const renderer = new Renderer(container, Renderer.Backends.SVG);
      renderer.resize(width, height);
      const context = renderer.getContext();

      const invisibleStave = new Stave(4, -36, width - 8);
      invisibleStave.setBegBarType(Barline.type.NONE);
      invisibleStave.setEndBarType(Barline.type.NONE);
      for (let line = 0; line < 5; line += 1) {
        invisibleStave.setConfigForLine(line, { visible: false });
      }
      invisibleStave.setContext(context).draw();

      const notes = restCodes.map((code) => {
        const { dur, dotted } = toVexDuration(code, true);
        const sn = new StaveNote({
          clef: 'treble',
          keys: ['b/4'],
          duration: dur,
        });
        if (dotted) {
          Dot.buildAndAttach([sn], { all: true });
        }
        return sn;
      });

      const voice = new Voice({ num_beats: 16, beat_value: 4 })
        .setStrict(false)
        .addTickables(notes);

      new Formatter().joinVoices([voice]).format([voice], width - 28);
      voice.draw(context, invisibleStave);
    } catch {
      // 忽略異常
    }
  }, [level]);

  const restCodes = getRestCodesForLevel(level);
  const featureFlags = [
    { label: '主音開場', enabled: level <= 4 },
    { label: '八分音符', enabled: level >= 3 },
    { label: '八分休止符', enabled: level >= 5 },
    { label: '十六分音符', enabled: level >= 6 },
  ];

  return (
    <div className="flex flex-col gap-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6">
      <div className="border-b border-slate-100 pb-3">
        <div className="text-sm font-bold text-slate-900">{spec.label}</div>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">{spec.summary}</p>
      </div>

      {/* 1. Range 音域五線譜 */}
      <div className="grid grid-cols-[88px_1fr] items-center gap-3">
        <div>
          <div className="text-xs font-semibold text-slate-500">音域</div>
          <div className="mt-0.5 font-mono text-xs font-bold text-slate-700">
            {lowInfo.label} – {highInfo.label}
          </div>
          {pianoBassRange && (
            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
              左手 {midiToVexInfo(pianoBassRange.min).label}–
              {midiToVexInfo(pianoBassRange.max).label}
            </div>
          )}
        </div>
        <div
          ref={rangeContainerRef}
          className="overflow-x-auto"
          aria-label={`音域預覽 ${lowInfo.label} 到 ${highInfo.label}`}
        />
      </div>

      {/* 2. Rhythms 節奏音符 */}
      <div className="grid grid-cols-[88px_1fr] items-center gap-3 border-t border-slate-100 pt-3">
        <div className="text-xs font-semibold text-slate-500">節奏時值</div>
        <div
          ref={rhythmsContainerRef}
          className="overflow-x-auto"
          aria-label="允許節奏時值預覽"
        />
      </div>

      {/* 3. Rests 休止符 */}
      <div className="grid grid-cols-[88px_1fr] items-center gap-3 border-t border-slate-100 pt-3">
        <div className="text-xs font-semibold text-slate-500">休止符</div>
        {restCodes.length === 0 ? (
          <span className="text-xs font-medium text-slate-400">
            無休止符（專注連續讀譜）
          </span>
        ) : (
          <div
            ref={restsContainerRef}
            className="overflow-x-auto"
            aria-label="允許休止符預覽"
          />
        )}
      </div>

      {/* 4. Largest Leap 最大跳進與特性清單 */}
      <div className="grid grid-cols-[88px_1fr] items-start gap-3 border-t border-slate-100 pt-4">
        <div>
          <div className="text-xs font-semibold text-slate-500">最大跳進</div>
          <div className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">
            {LEAP_LABELS[spec.maxLeapSteps] ?? `${spec.maxLeapSteps + 1} 度`}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
            {featureFlags.map((item) => (
              <div
                key={item.label}
                className={`flex items-center gap-1.5 font-medium ${
                  item.enabled ? 'text-slate-800' : 'text-slate-400 line-through'
                }`}
              >
                <Check
                  className={`h-3.5 w-3.5 shrink-0 ${
                    item.enabled ? 'text-indigo-600' : 'opacity-0'
                  }`}
                />
                <span>{item.label}</span>
              </div>
            ))}
          </div>

          {instrument === 'piano' && (
            <div className="text-[11px] font-medium text-slate-500">
              左手伴奏：{PIANO_LH_LABELS[spec.pianoLeftHandStyle]}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
