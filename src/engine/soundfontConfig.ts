/**
 * 外部樂器取樣音色（Soundfont / MP3 / OGG）設定與 URL 解析模組
 * 設計目標（對應百人規模 Vercel + Cloudflare R2 架構）：
 * 1. 所有外部取樣檔基底路徑統一由環境變數 NEXT_PUBLIC_SOUNDFONT_BASE_URL 讀取
 * 2. 未設定（空值）時明確回退為 null，由 ScoreAudioPlayer 使用內建零下載 Tone.PolySynth 合成音源，不發出多餘請求
 * 3. 設定後（例如 https://assets.yourdomain.com/soundfonts 或 /soundfonts）依樂器各自維護輕量多點取樣清單，
 *    交由音訊引擎按當前練習樂器「按需載入（Lazy Load）」，未來遷移至 Cloudflare R2 無需修改程式碼
 */

import type { InstrumentId } from './types';

export interface InstrumentSampleManifest {
  /** 對應雲端／本機子目錄名稱 */
  readonly folder: string;
  /** Tone.Sampler 音高檔名對照（採用精簡多點取樣壓低流量，Tone.Sampler 自動插值鄰近半音） */
  readonly urls: Readonly<Record<string, string>>;
  /** 建議音色音量補償（dB） */
  readonly volumeDb: number;
  /** 取樣尾音釋放時間（秒） */
  readonly releaseSec: number;
}

export interface ResolvedInstrumentSampleConfig {
  readonly instrument: InstrumentId;
  readonly baseUrl: string;
  readonly urls: Record<string, string>;
  readonly volumeDb: number;
  readonly releaseSec: number;
}

/**
 * 各樂器精簡取樣對照表（與 Cloudflare R2 / public/soundfonts/<folder>/ 目錄結構對齊）
 * 檔名採用標準 MP3（行動 Safari / Chrome / Android WebView 全相容；檔名使用 s 代表升記號如 Fs4.mp3 以避免 URL # 編碼問題）
 */
export const SOUNDFONT_INSTRUMENT_MANIFESTS: Readonly<
  Record<InstrumentId, InstrumentSampleManifest>
> = {
  piano: {
    folder: 'piano',
    urls: {
      A2: 'A2.mp3',
      C3: 'C3.mp3',
      'F#3': 'Fs3.mp3',
      A3: 'A3.mp3',
      C4: 'C4.mp3',
      'F#4': 'Fs4.mp3',
      A4: 'A4.mp3',
      C5: 'C5.mp3',
      'F#5': 'Fs5.mp3',
      C6: 'C6.mp3',
    },
    volumeDb: -4,
    releaseSec: 0.9,
  },
  violin: {
    folder: 'violin',
    urls: {
      G3: 'G3.mp3',
      C4: 'C4.mp3',
      G4: 'G4.mp3',
      C5: 'C5.mp3',
      G5: 'G5.mp3',
      C6: 'C6.mp3',
    },
    volumeDb: -6,
    releaseSec: 0.35,
  },
  cello: {
    folder: 'cello',
    urls: {
      C2: 'C2.mp3',
      G2: 'G2.mp3',
      C3: 'C3.mp3',
      G3: 'G3.mp3',
      C4: 'C4.mp3',
      G4: 'G4.mp3',
    },
    volumeDb: -6,
    releaseSec: 0.4,
  },
  vocal_solo: {
    folder: 'vocal',
    urls: {
      C3: 'C3.mp3',
      G3: 'G3.mp3',
      C4: 'C4.mp3',
      G4: 'G4.mp3',
      C5: 'C5.mp3',
      G5: 'G5.mp3',
    },
    volumeDb: -5,
    releaseSec: 0.32,
  },
  vocal_satb: {
    folder: 'vocal',
    urls: {
      C2: 'C2.mp3',
      G2: 'G2.mp3',
      C3: 'C3.mp3',
      G3: 'G3.mp3',
      C4: 'C4.mp3',
      G4: 'G4.mp3',
      C5: 'C5.mp3',
      G5: 'G5.mp3',
    },
    volumeDb: -8,
    releaseSec: 0.32,
  },
};

/**
 * 正規化音色基底網址：
 * - 優先使用傳入值，否則讀取 NEXT_PUBLIC_SOUNDFONT_BASE_URL
 * - 去除前後空白與多餘尾端斜線；若為空字串則回傳 null（代表回退預設合成音源）
 */
export function resolveSoundfontBaseUrl(override?: string | null): string | null {
  const raw =
    override !== undefined
      ? override
      : typeof process !== 'undefined' && process.env
        ? process.env.NEXT_PUBLIC_SOUNDFONT_BASE_URL
        : undefined;

  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  // 允許 https:// / http:// 或站內相對根路徑（/soundfonts）
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }

  return null;
}

/**
 * 解析單一樂器之外部取樣器設定（供按需載入 Tone.Sampler 使用）
 * 若未設定 NEXT_PUBLIC_SOUNDFONT_BASE_URL，回傳 null 以回退至內建 Tone.PolySynth
 */
export function resolveInstrumentSampleConfig(
  instrument: InstrumentId,
  baseUrlOverride?: string | null
): ResolvedInstrumentSampleConfig | null {
  const rootUrl = resolveSoundfontBaseUrl(baseUrlOverride);
  if (!rootUrl) return null;

  const manifest = SOUNDFONT_INSTRUMENT_MANIFESTS[instrument];
  if (!manifest) return null;

  return {
    instrument,
    baseUrl: `${rootUrl}/${manifest.folder}/`,
    urls: { ...manifest.urls },
    volumeDb: manifest.volumeDb,
    releaseSec: manifest.releaseSec,
  };
}
