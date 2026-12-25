# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據專案硬碟上實際存在的程式碼與近期開發紀錄整理（最新 Commit：`d7db902`），協助下一位接手的開發者或 AI 快速掌握系統現況、架構邊界、防雷機制、已知技術債與驗證指令。

---

## 1. 目前進度與已完成功能

核心演算法引擎、VexFlow 4 五線譜渲染、Tone.js 音訊與節拍同步、五步驟設定精靈、RWD 練習工作台、**Sprint 1 視唱同步錄音管線＋Web Worker 離線音高萃取＋Piano Roll**，以及 **Sprint 2 全域延遲校正＋五維度視唱評分引擎＋Piano Roll 評分視覺整合**皆已實作完成，並通過 `npx tsc --noEmit`、**50 項 Vitest 單元／窮舉測試（9 測試檔，含 50,400 份樂譜壓力測試）** 與新增／修改檔 0 ESLint errors 驗證。

### 1.1 樂理與演算法出題引擎
- **5 種樂器／人聲編制**：鋼琴大譜表（`piano`）、小提琴（`violin`）、大提琴（`cello`）、人聲單聲部視唱（`vocal_solo`，支援 S / A / T / B 音域，**男高音支援低音譜記號 `bass` 與高音譜記號 `treble_8vb` 切換**）、人聲四部視唱（`vocal_satb` 合唱縮譜，內建無聲部交叉檢查）。
- **8 級難度分級（`Level 1` ～ `Level 8`）**：涵蓋音域寬度、時值積木（全／二分／四分／八分／十六分／附點與切分）、休止符機率、最大跳進度數、大跳反向級進解決，以及 8 種漸進式鋼琴左手伴奏織體。
- **全 14 種拍號與不規則拍群分組**：
  - 完整支援：`2/4, 3/4, 4/4, 5/4, 6/4, 2/2, 3/2, 4/2, 3/8, 5/8, 6/8, 7/8, 9/8, 12/8`（100% 嚴格拍數校驗）。
  - **5 拍與 7 拍不規則拍群**：`5/4, 5/8`（`2+3` / `3+2`）與 `7/8`（`2+2+3` / `2+3+2` / `3+2+2`）依 `seed` 確定性抽出，於五線譜第 1 小節拍號正上方顯示 `(2+3)` / `(3+2+2)` 等標記，並同步驅動旋律節奏、鋼琴左手伴奏、VexFlow 連音線分組、節拍器重音、每拍定格游標與工具列麵包屑。
- **全 15 調號基底（30 個大小調）× 三種調式**：
  - 完整五度圈 0～7 升降記號（`C, G, F, D, Bb, A, Eb, E, Ab, B, Db, F#, Gb, C#, Cb`）× 大調／自然小調／和聲小調（支援 G♯ / D♯ / A♯ 和聲小調重升導音 `F## / C## / G##`）。
  - 小節數支援 `4`、`8`、`16`；Mulberry32 PRNG 保證相同設定與 `seed` 100% 重現樂譜。

### 1.2 設定精靈（四步橫向導覽 ＋ 練習模式步）
- **步驟流**：`樂器 → 等級 → 拍號 → 調號 → 選擇練習模式`；**每一步驟點選選項皆只更新選取狀態，不會自動跳步**，必須明確點擊「下一步」／「開始練習」按鈕前進。
- **步驟 1（樂器）**：鍵盤／弦樂／人聲分類切換；人聲子清單中的「男高音 Tenor」卡片內建「低音譜記號」／「高音譜記號」分段切換，並即時連動步驟 2 的 VexFlow 音域預覽五線譜。
- **步驟 2（等級）**：Level 1～8 數字按鈕具響應式尺寸限制（手機橫放 `sm～lg` 為單排 8 顆 `58×58px` 避免過大，手機直放與桌機維持 `4×2` 兩排）；右側即時渲染 VexFlow 音域、節奏時值、休止符與最大跳進預覽。
- **步驟 3～4（拍號／調號）**：支援單選與 Multi-Select 多選抽題池（全 14 拍號；全 30 大小調含「建議／全部／大調／小調」頁籤與小調音階偏好）。
- **步驟 5（選擇練習模式）**：精簡僅保留「選擇練習模式（自由練習／視奏挑戰）」、「小節數（4 / 8 / 16）」與「Seed」輸入欄位，以及底部「開始練習」按鈕。

### 1.3 練習介面、RWD 工具列、渲染與音訊同步
- **全寬響應式工作列（零水平捲軸）**：
  - **寬螢幕（`xl+`，`>= 1280px`）**：單行三段——左段「返回設定純圖示鈕 ＋ 可點擊題目麵包屑」｜中段「播放／停止單一鈕 ＋ 視唱錄音鈕 ＋ 播放選項」｜右段「下一題（向右箭頭） → 給起音 → 節拍器（無 BPM 字樣） → 顯示設定 → Seed（純複製圖示 ＋ Seed）」。
  - **平板／中螢幕（`sm～xl`）**：隱藏橫向麵包屑，左上角改為**漢堡選單**收納題號、樂器／聲部、難度、調號／調式、拍號、小節數與返回設定入口。
  - **手機（`< sm`，`< 640px`）**：自動拆為整齊兩列（第 1 列：漢堡、播放／錄音／選項、下一題；第 2 列：給起音、節拍器、顯示設定、Seed）；所有下拉彈窗改採 `inset-x-3` 貼齊視口防溢。
  - **SATB 聲部混音列**：僅 SATB 顯示，提供四聲部即時聚焦／靜音。
- **播放與操作簡化**：
  - 單一播放／停止按鈕（播放或預備拍中切換為紅色停止鈕，按下即 `stop()` 並重置游標；錄音中按停止鈕或 `Space` 視同結束錄音並觸發分析）；全域快捷鍵保留 `Space`（播放／停止）、`T`（給起音）、`N`（下一題）。
  - 點擊 `Seed` 複製至剪貼簿（含 textarea fallback）並於畫布右上角顯示浮動 Alert（3 秒自動關閉或手動關閉）；麥克風權限／錄音錯誤亦統一顯示於右上角浮動 Alert。
  - **固定高度狀態橫幅預留區（`h-[48px]`）**：預備拍、演奏進度與挑戰倒數顯示／切換時**絕不擠動下方五線譜位置**（0px 垂直位移）。
- **速度基準、節拍器細分與 2 小節預備拍**：
  - **速度基準符號**：`2/2, 3/2, 4/2` 以 `<HalfNoteIcon />=`、`6/8, 9/8, 12/8` 以 `♩.=`、`3/8` 以 `♪=`、四分基底與 **`5/8, 7/8` 以 `♩=`** 顯示與換算（`7/8` 在 `80 BPM` 下每八分音符 `0.375s`、每小節 `2.625s`）。
  - **「細分節拍器拍點」開關（預設關閉）**：於複拍子（`6/8, 9/8, 12/8`）及不規則八分拍號（`5/8, 7/8`）的「播放選項」顯示；主播放與獨立 `Tone.Clock` 節拍器皆支援即時切換。
  - **2 小節預備拍**：兩大拍拍號（`2/4, 2/2, 6/8`）與不規則八分拍號（`5/8, 7/8`）自動給予 2 小節預備拍。
- **顯示設定**：游標模式（`定格` / `平順` / `音符` / `關`）、音符底下標註（`首調` / `固定調`[`唱名`・`音名`] / `簡譜` / `節拍` / `關`）、五線譜無捲軸縮放（`50%～200%`）、**顯示小節數**（預設開啟，第 2 小節起顯示）、消失小節、和聲級數；點擊五線譜非休止音符可即時試聽音高。

### 1.4 視唱同步錄音管線與 Web Worker 離線音高萃取（Sprint 1 完成）
- **同步錄音管線（`src/engine/recorder.ts`）**：
  - 呼叫 `getUserMedia` 強制關閉 `echoCancellation`、`autoGainControl`、`noiseSuppression`，以 Blob URL `AudioWorkletNode`（含 `ScriptProcessorNode` 備援）收集單聲道 `Float32Array` PCM 與精確時間戳。
  - 先完成麥克風啟動待命緩衝再啟動 `Tone.Transport` 預備拍；於預備拍結束進入第 1 小節第 1 拍瞬間透過 `onScoreStartAudioTime` 記錄基準時間戳，於曲目自然結束或手動停止時精準裁切出對齊 `t = 0.000s` 的 PCM 與實際錄音時長，並釋放所有 `MediaStreamTrack` 與音訊節點。
- **離線音高萃取 Web Worker（`src/engine/pitchDetection.ts` ＋ `src/workers/pitchWorker.ts`）**：
  - 獨立運行於 Web Worker（Transferable 零拷貝傳輸 PCM），即時回報 `0% ~ 100%` 進度。
  - 採用 `pitchy`（McLeod Pitch Method, MPM）以 `20ms` hop size（`2048` samples @ 44.1/48kHz）掃描，整合 RMS 門檻（`0.015`）、Clarity 門檻（`0.82`）、人聲頻率範圍（`65Hz ~ 1400Hz`）與 5 幀中位數濾波（含孤立單點毛刺清除），輸出 `PitchFrame[]`。
- **樂譜時間軸轉換器（`src/engine/scoreTimeline.ts`）**：
  - 共用 `getTransportQuarterBpm` 將 `GeneratedScore` 與當前 BPM 轉為 `ExpectedNote[]`（含 `noteId`, `midi`, `startSec`, `endSec`）及小節線秒數，支援單聲部、鋼琴右手主旋律與 SATB 聚焦聲部。

### 1.5 全域延遲校正、五維度視唱評分引擎與 Piano Roll 評分視覺驗證（Sprint 2 完成，尚未實作 Sprint 3 之 VexFlow 著色與結算彈窗）
- **型別與寬鬆度預設（`src/engine/assessmentTypes.ts`）**：
  - 提供 `lenient`（≤45¢ / 45~70¢ / >70¢、`max(180ms, 1/6 拍)` 上限 320ms）、`moderate`（≤35¢ / 35~60¢ / >60¢、`max(120ms, 1/8 拍)` 上限 240ms）、`strict`（≤25¢ / 25~50¢ / >50¢、`max(80ms, 1/12 拍)` 上限 160ms）三組預設，所有門檻與參數皆可覆寫；預設 `minVoicedRatio = 0.25`、`minVoicedSegmentSec = 0.06`、`octaveTolerance = true`。
  - 匯出 `PitchPoint = PitchFrame` 別名無縫相容 Sprint 1，以及保留細項數據與最終判定的 `NoteAssessment`、`AssessmentCounts`、`AssessmentResult`。
- **全域延遲校正（`src/engine/latencyAlignment.ts`）**：
  - 純函式 `estimateGlobalLatency(expectedNotes, pitchPoints, options)` 於 `[-0.10s, +0.35s]` 區間進行 20ms 粗搜 ＋ ±25ms 內 5ms 細搜，綜合音符內音高吻合度（高斯核＋換音錯位懲罰）、有聲覆蓋率（含休止區溢出懲罰）與起音邊界對齊度；整首低有聲覆蓋率時自動回傳 `0`，並支援 `autoCalibrateLatency` 與 `manualLatencySec`。
  - 提供共用工具 `filterShortVoicedGlitches`（忽略 `< 60ms` 孤立有聲段）與 `computeSignedPitchErrorCents`（八度等效並保留正負號）。
- **核心五維度評分引擎（`src/engine/assessmentEngine.ts`）**：
  - 純函式 `assessPerformance(expectedNotes, pitchPoints, options)`（零 DOM／React／Web Audio 依賴）：抗毛刺過濾 → 全域延遲對齊 → 穩定段取樣（捨棄前 15% 與後 10% 取 MIDI 中位數，自然容忍抖音與滑音）→ 獨立起音與連唱（legato）轉折偵測（不跨過前一音中點）→ 嚴格依序判定 `missing` → `wrong` → `intonation_error` → `early_or_late` → `correct`，輸出 `scorePercent`（0~100）與五項計數。
- **Piano Roll 輕量評分整合（`src/components/PitchPianoRoll.tsx` ＋ `src/components/PracticeStudio.tsx`）**：
  - 接收可選 `assessmentResult?: AssessmentResult`：目標方塊依 `verdict` 上色（綠＝正確、橘＝音準／拍子偏差、紅＝唱錯、灰虛線框＝漏唱）；黑色唱出音高曲線與 Hover 游標自動套用 `-estimatedLatencySec` 校正位移（仍可疊加手動延遲量測滑桿）；`ready` 狀態提供臨時除錯列（`Lenient / Moderate / Strict`、`自動校正延遲`、`八度等效` 開關與五維度文字統計），於 `PracticeStudio` 以 `useMemo` 即時重算、不重跑 Worker。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`pitchy 4.1.0`、`Zustand 5.1.1`、`Vitest 5.1.2`。

### 2.1 檔案架構與職責邊界

| 層級 | 檔案路徑 | 核心職責與邊界 |
| :--- | :--- | :--- |
| **型別契約** | `src/engine/types.ts` | 樂譜與播放純 TypeScript 型別與時值常數，**禁止引入任何 UI / VexFlow / Tone.js 依賴**。 |
| | `src/engine/assessmentTypes.ts` | 視唱評分型別契約、三組嚴格度預設檔 `STRICTNESS_PRESETS`、`computeOnsetToleranceSec`、`resolveAssessmentConfig`（純 TypeScript，無 DOM／React 依賴）。 |
| **樂理引擎** | `src/engine/prng.ts` | Mulberry32 PRNG、`normalizeSeed`。 |
| | `src/engine/musicTheory.ts` | 15 調號（30 大小調）音階與重升導音推導、14 拍號規格（`tempoBeatUnits` / `isCompound` / `isIrregularEighth`）、`getMainBeatUnitsInMeasure`、`getMetronomePattern`、`getCountInMeasures`、`supportsMetronomeSubdivision`、`getMelodyClef`、8 級 `DIFFICULTY_SPECS`、給起音計畫 `buildTunerHintPlan`、音符標註 `getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` | Level 1～8 × 14 種拍號合法節奏積木庫（支援 5/4、5/8、7/8 依 `beatGrouping` 動態拼裝）。 |
| | `src/engine/generator.ts` | 演算法生成器 `generateScore(config)`：旋律級進／跳進解決、隱含和聲進行、8 級鋼琴左手、SATB 無交叉對位、男高音雙譜號指定與嚴格拍數校驗。 |
| | `src/engine/smoothTrack.ts` | 單行平順游標軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`（PCHIP 單調三次 Hermite 樣條）。 |
| | `src/engine/scoreTimeline.ts` | 樂譜線性時間軸轉換：`unitsToSeconds`、`resolveTargetVoiceId`、`buildScoreTimeline`、`scoreToExpectedNotes`。 |
| **音訊與錄音引擎** | `src/engine/audioPlayer.ts` | `ScoreAudioPlayer` 單例（`getScoreAudioPlayer()`）：Web Audio 解鎖、主 `Tone.Transport` 排程與 `getTransportQuarterBpm`、`getContinuousGlobalUnit`、`Tone.Draw` 游標回呼、錄音模式旗標 `setRecordingMode`、第 1 拍與結尾音訊時間戳回呼（`onScoreStartAudioTime` / `onScoreEndAudioTime`）、獨立 `Tone.Clock` 節拍器、`previewSynth` 試聽／給起音與 SATB 混音。 |
| | `src/engine/recorder.ts` | `SightSingingRecorder`、`sliceCapturedPcmChunks`、`classifyMicrophoneError`、`RAW_VOCAL_AUDIO_CONSTRAINTS`：原生 `AudioContext` 麥克風擷取、雙時鐘偏移量測、基準時間戳裁切與資源釋放。 |
| | `src/engine/pitchDetection.ts` | 純函式離線音高偵測核心（無 DOM 依賴）：`analyzePitchFrames`、`applyMedianPitchFilter`、`hzToMidi`、`midiToNoteName`、`selectPitchWindowSize`。 |
| **視唱評分引擎** | `src/engine/latencyAlignment.ts` | 純函式延遲校正與抗毛刺工具：`estimateGlobalLatency`、`filterShortVoicedGlitches`、`computeSignedPitchErrorCents`、`estimateHopSec`。 |
| | `src/engine/assessmentEngine.ts` | 純函式五維度評分核心：`assessPerformance`（抗毛刺、全域延遲對齊、穩定段中位數、起音偵測、優先序判定與計分彙總）。 |
| **背景執行緒** | `src/workers/pitchWorker.ts` | Web Worker 封裝：接收 `{ type: 'analyze', jobId, pcm, sampleRate, options }`，呼叫 `analyzePitchFrames` 並回報 `progress` / `result` / `error`。 |
| **狀態管理** | `src/store/usePracticeStore.ts` | Zustand 全域 Store：精靈步驟、多選拍號／調號抽題池與 Seed 解析、BPM 持久化（`DEFAULT_BPM = 60`、`40..300`）、播放與顯示設定（含 `subdivideMetronomeBeat` 預設 `false`、`showMeasureNumbers` 預設 `true`、`tenorClef` 預設 `'bass'`）。 |
| **渲染與 UI** | `src/components/ScoreRenderer.tsx` | **唯一負責 VexFlow 主譜面渲染的元件**（1,597 行）：消費 `GeneratedScore`，處理無捲軸自動重排縮放、5/7 拍 `(2+3)` 標示、第 2 小節起小節號、男高音 `treble_8vb`（`octave_shift: -1`）、標註防碰撞、多模式游標（含 60fps rAF）、消失小節與事件委派試聽。（**尚未接入評分音符著色，留待 Sprint 3**） |
| | `src/components/PitchPianoRoll.tsx` | HTML `<canvas>` 音高與評分對齊檢視器（952 行）：繪製依 `verdict` 上色的目標音符方塊、套用 `-estimatedLatencySec` 校正位移的唱出音高黑線、小節線、進度條、臨時除錯切換列（嚴格度／自動校正／八度等效與文字統計）、Hover 判定讀數與延遲量測滑桿。 |
| | `src/components/LevelPreviewPanel.tsx` | 設定精靈步驟 2 右側 VexFlow 4 音域（支援 `treble_8vb`）、節奏、休止符與最大跳進預覽。 |
| | `src/components/ConfigWizard.tsx` | 五步驟設定精靈、男高音譜記號切換、等級按鈕 RWD 與 Multi-Select 介面。 |
| | `src/components/PracticeStudio.tsx` | 練習主容器（942 行）：橋接 `ScoreAudioPlayer`、`SightSingingRecorder`、`pitchWorker`、`assessPerformance`（`useMemo` 即時重算）與 Store、固定高度 `status-banner-slot`、右上角 Alert / Toast、挑戰倒數與鍵盤快捷鍵（`Space / T / N`）。 |
| | `src/components/PracticeToolbar.tsx` | 三斷點 RWD 貼頂工具列（1,518 行，含 `< xl` 漢堡選單）、單一播放／停止鈕、視唱錄音鈕、BPM 浮動滑桿、互斥下拉清單（`info / playback / display / tuner`）與 SATB 混音列。 |
| | `src/components/ChallengeBanner.tsx` | 挑戰倒數、1～2 小節預備拍視覺拍點燈（含小節分隔線與多拍徽章）與演奏小節進度列。 |
| | `src/components/TunerIcons.tsx` | 客製向量圖示：`TuningForkIcon`、`MetronomeIcon`、`HalfNoteIcon`、`TunerModeIcon`。 |
| **App 入口** | `src/app/page.tsx`、`layout.tsx`、`globals.css` | 視圖切換（`wizard` / `studio`）、Client 端 `hydrateSavedBpm()`、SVG 高亮與淡出樣式。 |
| **測試套件** | `src/engine/__tests__/{musicTheory,generator,smoothTrack,audioPlayer,scoreTimeline,pitchDetection,recorder,assessmentEngine}.test.ts`、`src/store/__tests__/usePracticeStore.test.ts` | 9 檔共 50 項測試（含 50,400 份樂譜窮舉壓力測試與 `generateSyntheticPitchTrack` 評分合成測試）。 |

### 2.2 核心 TypeScript 型別一覽
- **`src/engine/types.ts`**：`UNITS_PER_QUARTER = 12`、`DURATION_UNITS`、`InstrumentId`、`VocalPartId`、`DifficultyLevel`、`TimeSignatureId`（14 種）、`KeySignatureId`（15 基底）、`ModeId`、`MeasureCount`、`ClefType`（`'treble' | 'bass' | 'treble_8vb'`）、`TenorClefChoice`（`'bass' | 'treble'`）、`AccidentalType`（`'#' | 'b' | '##' | null`）、`HarmonyDegree`、`VoiceId`、`DurationCode`、`Pitch`、`ScoreEvent`、`MeasureVoice`、`ScoreMeasure`、`ScoreConfig`、`GeneratedScore`（含 `beatGrouping`）、`DifficultySpec`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **`src/engine/musicTheory.ts`**：`KeySignatureSpec`、`TimeSignatureSpec`、`EffectiveMetronomePattern`、`TunerHintPlan`。
- **`src/engine/audioPlayer.ts` / `smoothTrack.ts`**：`PlaybackStatus`、`PlaybackCursor`、`AudioPlaybackOptions`、`AudioPlaybackCallbacks`、`RowSmoothTrack`。
- **`src/engine/scoreTimeline.ts`**：`ExpectedNote`、`ScoreTimeline`、`BuildScoreTimelineOptions`。
- **`src/engine/recorder.ts`**：`CapturedPcmChunk`、`RecordedAudioResult`、`RecorderErrorCode`、`RecorderError`。
- **`src/engine/pitchDetection.ts` / `src/workers/pitchWorker.ts`**：`PitchFrame`、`PitchAnalysisOptions`、`PitchWorkerRequest`、`PitchWorkerResponse`。
- **`src/engine/assessmentTypes.ts` / `latencyAlignment.ts`**：`PitchPoint`（`= PitchFrame`）、`AssessmentStrictness`、`AssessmentVerdict`、`TimingStatus`、`PitchStatus`、`StrictnessPresetSpec`、`LatencyAlignmentOptions`、`AssessmentOptions`、`ResolvedAssessmentConfig`、`NoteAssessment`、`AssessmentCounts`、`AssessmentResult`、`VoicedSegment`、`CleanedPitchTrack`。
- **`src/components/PitchPianoRoll.tsx`**：`PitchRollStatus`、`PitchPianoRollProps`。

---

## 3. 關鍵技術決策與防雷紀錄（請務必詳閱）

> ⚠️ 以下機制皆為實戰踩坑後定案的核心保護，**標記「不可隨意重構」的段落切勿在未完整重測下簡化或改寫**。

### 3.1 Tone.js 15 `standardized-audio-context` 封裝與原生錄音管線衝突（`src/engine/recorder.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 底層 `Tone.getContext().rawContext` 實際為 `standardized-audio-context` 封裝物件，**不是瀏覽器原生 `window.AudioContext` 實例**；若直接傳入原生 `new AudioWorkletNode(ctx, ...)` 會拋 `TypeError`，且該封裝未實作 `createScriptProcessor`，會導致錄音管線建立失敗。
- **防線設計**：
  1. `attachMediaStreamSource()` 必須先檢查 `sharedCtx instanceof window.AudioContext`；不符時自動建立獨立的原生 `window.AudioContext` 供 `AudioWorkletNode`（透過 Blob URL 動態載入，避免 Turbopack 靜態路徑相依）使用，並保留 `referenceClock = sharedAudioContext`。
  2. **暖機後即時量測雙時鐘偏移**：不可只依賴 `new AudioContext()` 剛建立瞬間的 `currentTime`（尚未暖機可能短暫停滯於 `0`）；必須在 `markScoreStart()`（預備拍結束進入第 1 拍、雙時鐘均已穩定運轉）呼叫 `measureCurrentClockOffset() = audioContext.currentTime - referenceClock.currentTime` 再換算基準時間戳。
  3. **資源釋放邊界**：停止或中止時必須停止所有 `MediaStreamTrack` 並斷開全部節點，且**僅當 `ownsAudioContext === true` 時才呼叫 `audioContext.close()`**（避免誤關 Tone.js 共用 Context）。
  4. **錄音結束時序與 `lookAhead` 防切尾**：`onScoreEndAudioTime(time)` 會在 `Tone.Transport` `lookAhead`（約 100ms）提前觸發，因此 [PracticeStudio.tsx](file:///d:/sight_reading_factory/src/components/PracticeStudio.tsx) 僅記錄 `naturalEndAudioTimeRef`，**必須等到 `onComplete()`（`Tone.Draw` 抵達真實結尾時刻）才呼叫 `recorder.stop(naturalEndAudioTimeRef)`**，確保最後 100ms 聲音已完整收錄且裁切終點分毫不差。

### 3.2 Tone.js 預備拍第 1 拍雙響防雷（`src/engine/audioPlayer.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 內部 `TickSource.stop(futureTime)` 若在 `Transport` 已是 `stopped` 時傳入未來時間，會覆寫舊 `stopped` 事件使 `[now, futureTime]` 回溯為 `started`，導致 `0i` 預備拍第 1 拍偷跑連響兩聲。
- **三重防線**：
  1. `resetTransportAndDraw()` 透過 `transportActiveOrPending` 判斷，**僅在運作中或已排定啟動時，以當下 `Tone.now()` 立即 `transport.stop(now)`**；絕不對已停止 Transport 重複 `stop()`、不傳未來時間、不手動覆寫 `transport.ticks = 0`。
  2. 先重置並取得嚴格遞增的 `startTime = nextSafeAudioTime(0.06)`，再傳入 `buildSchedule(mySession, startTime)`。
  3. 全部排程（含 `onScoreStartAudioTime` / `onScoreEndAudioTime`）統一經 `scheduleGuarded` 包裝：**`sessionId` 世代鎖 ＋ `time >= startTime - 0.005` 下限鎖（攔截殘留 tick 且不消耗鎖）＋ `fired` 單次觸發鎖**。不可改回裸 `transport.scheduleOnce`。

### 3.3 速度換算基準與大拍拍點分離 ＋ 不等長節拍器設計（`musicTheory.ts`、`audioPlayer.ts`、`scoreTimeline.ts`、`ScoreRenderer.tsx`）
- **核心分離**：`5/8`（30 units）與 `7/8`（42 units）無法被 12 整除，因此將 `TimeSignatureSpec.tempoBeatUnits`（速度基準：`5/8, 7/8` 為 `12` 即 `♩=`）與大拍拍點位置 `getMainBeatUnitsInMeasure()`（依 `beatGrouping` 產出 `[0, 18, 30]` 等不等長起點）徹底解耦。`scoreTimeline.ts` 亦共用 `getTransportQuarterBpm` 確保全 14 拍號時間軸 100% 同步。
- **獨立節拍器（`Tone.Clock`）**：不碰 `Transport`（開播或錄音時自動停止）；`5/8` 與 `7/8` 恆以八分音符頻率驅動，未細分時只於 `activeGridSteps` 拍群起點發聲。
- **預備拍與節拍器分離語意**：關閉「節拍器聲音」僅靜音正式演奏期，**預備拍常駐有聲**；且 `getCountInMeasures()` 統一控管 `buildSchedule()`、`getContinuousGlobalUnit()` 與 `ChallengeBanner`。

### 3.4 跨小節 60fps 平順游標（`ScoreRenderer.tsx` + `smoothTrack.ts` + `audioPlayer.ts`）— ⚠️ 不可隨意重構
1. `buildRowSmoothTrack` 將整行所有小節音符 X 座標串聯為單條 **PCHIP 單調三次 Hermite 樣條**（跨小節線直接流向下一小節首音），確保 $C^1$ 連續且無倒退。
2. `getContinuousGlobalUnit()` 以 `transport.getTicksAtTime(Tone.immediate())` 對齊真實聽覺時間，消除 Tone.js `lookAhead` 視覺超前，並依 `getCountInMeasures()` 扣除 1 或 2 小節預備拍偏移。
3. `ScoreRenderer.tsx` 的 `Effect C` 以 60fps `rAF` 直接更新 SVG `transform`（零 React 重繪），並以 `smoothXRef` 防止 `Effect A` 重繪時把游標拉回前拍點。

### 3.5 VexFlow 4 進階記譜與跨平台防雷（`ScoreRenderer.tsx`、`LevelPreviewPanel.tsx`、`TunerIcons.tsx`）
- **男高音高音譜記號（`treble_8vb`）**：VexFlow 4 原生支援 `stave.addClef('treble', 'default', '8vb')` 與 `StaveNote({ clef: 'treble', octave_shift: -1 })`；**唯休止符不可套用 `octave_shift`（必須設 `0`）**，否則休止符會上飄一八度。
- **15 調號與重升記號（`##`）**：VexFlow 4 原生支援全部 15 調號與 `f##/4`；5～7 升降記號時 `ScoreRenderer` 以 `keySigExtra` 自動補償首小節寬度，且長小節（`unitsPerMeasure > 48`）自動縮減為每行最多 2 小節。
- **Windows 高位 Unicode 音樂字型缺字**：禁止在 UI 文字使用易變方框的高位 Unicode 符號（如二分音符 `𝅗𝅥`、重升記號 `𝄪`、四分音符 `𝅘𝅥`）；現行改用 `<HalfNoteIcon />` SVG 與 `formatAccidentalGlyph`（重升以 `×` 顯示）。
- **無捲軸自動重排縮放與標註防碰撞**：`BASE_SCORE_WIDTH = 920`，超出容器寬度時自動縮減 `logicalWidth` 並重排每行小節數；音符標註讀取 `svgEl.getBBox()` 避開向下符桿與連音線，並掛載於小節群組內參與「消失小節」淡出。

### 3.6 RWD 工具列與零跳動排版防雷（`PracticeToolbar.tsx`、`PracticeStudio.tsx`）
- **Flexbox `order` 防雷**：`< sm` 時左／中／右段透過 `order-1..4` 與 `contents sm:flex` 拆成兩列，**左段與中段必須保留 `sm:order-none`**，否則 `sm+` 寬度下會錯位導致平板漢堡選單右溢。
- **固定高度橫幅預留區**：`PracticeStudio.tsx` 的 `data-testid="status-banner-slot"`（`h-[48px]`）不可改回 `empty:hidden`，否則啟動預備拍或演奏進度時會將五線譜向下擠動。

### 3.7 評分引擎延遲符號約定、連唱起音與純函式契約（`latencyAlignment.ts`、`assessmentEngine.ts`、`PitchPianoRoll.tsx`）— ⚠️ 不可隨意重構
1. **全域延遲符號約定**：`estimatedLatencySec > 0` 代表**錄音時間戳晚於樂譜理論時間**（例如硬體慢 `+180ms` → `+0.18`）；對齊座標一律為 `alignedTime = rawTime - estimatedLatencySec`。`PitchPianoRoll` 繪製黑線與 Hover 同步套用 `effectiveOffsetSec = -(assessmentResult?.estimatedLatencySec ?? 0) + previewOffsetMs / 1000`，**切勿正負號反寫**。
2. **抗毛刺浮點邊界**：`filterShortVoicedGlitches` 計算 `durationSec = (endTime - startTime) + hopSec` 並以 `durationSec + 1e-6 < minVoicedSegmentSec` 判斷，避免浮點誤差將恰好 60ms（3 幀 × 20ms）的短音誤濾，同時確保 40ms 節拍器漏音脈衝（2 幀）被徹底清除。
3. **獨立起音 vs. 連唱（Legato）分流**：`detectNoteOnsetSec` 搜尋左界永不跨過前一顆音符中點；若穩定有聲段自前音無縫延續，改以「音高轉折偏向本音（且連續 2 幀成立）」作為起音，防止連唱旋律整首誤判搶拍（`early`）。
4. **純函式即時重算契約**：`assessmentTypes.ts`、`latencyAlignment.ts`、`assessmentEngine.ts` 嚴禁引入 DOM / React / Web Audio / Zustand；`PracticeStudio.tsx` 以 `useMemo` 直接對既有 `pitchFrames` 重算，切換嚴格度／八度等效／自動校正時不得重新觸發 `pitchWorker`。

### 3.8 BPM 持久化、Next.js 16 與 PowerShell 規範
- **Hydration 安全**：Store 初始 `bpm` 固定為 `60`，待 Client 掛載於 `page.tsx` 呼叫 `hydrateSavedBpm()` 讀取 `localStorage`（key: `sightread-studio:last-bpm`）；切換等級不覆寫使用者 BPM。
- **Next.js 16.5.3（見 `AGENTS.md`）**：已啟用 `cacheComponents` 與 `partialPrefetching`（Turbopack 支援 `new Worker(new URL('../workers/pitchWorker.ts', import.meta.url), { type: 'module' })`），使用 Next.js API 前先查 `node_modules/next/dist/docs/`，**勿刪除 `AGENTS.md` 自動區塊**。
- **Windows PowerShell 5.1**：不可用 `&&` 或 `||`，須改用 `;` 並檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **Sprint 3 待實作之使用者面回饋介面（本輪刻意保留邊界）**：
   - **VexFlow 五線譜逐音符著色**：`ScoreRenderer.tsx` 尚未接入 `AssessmentResult.noteResults`（綠／橘／紅／灰著色與點擊檢視單音評分詳情）；實作時可直接以 `ScoreEvent.id === NoteAssessment.noteId` 對應 SVG 節點。
   - **分析進度彈窗與最終結算報告介面**：目前僅於 `PitchPianoRoll.tsx` 內嵌進度條與**臨時除錯控制列**（`Lenient / Moderate / Strict`、`自動校正延遲`、`八度等效` 及文字統計列）；Sprint 3 需設計正式的分析進度 Modal、最終分數結算報告卡片，並決定 Piano Roll 的展開／收合位置與嚴格度設定是否持久存於 `usePracticeStore`。
2. **裝置硬體延遲尚未持久化校準**：
   - 目前每次評分皆透過 `estimateGlobalLatency` 自動尋優（`[-0.10s, +0.35s]`，精準度 ±5ms），但尚未提供「記住本裝置硬體延遲基準」寫入 `localStorage` 的功能。
3. **錄音途中變速與外放回音防呆**：
   - 錄音啟動當下 `recordingTimelineRef` 會鎖定該次錄音快照的 `bpm`，但工具列 BPM 滑桿在錄音中尚未鎖定（若中途手動拉動 BPM 會使播放速度偏離快照時間軸）。
   - 若使用者未戴耳機且開啟「音高聲音」，麥克風可能收入喇叭合成音影響 `pitchy` 判定；未來可於錄音前提示建議配戴耳機或提供「錄音時自動靜音示範音高」選項。
4. **ESLint 既有警告與 React Compiler 規則衝突**：
   - Sprint 1 與 Sprint 2 所有新增與修改檔案（含 `assessmentTypes.ts`、`latencyAlignment.ts`、`assessmentEngine.ts`、`PitchPianoRoll.tsx`）皆為 **0 ESLint errors**；但既有 `src/components/ScoreRenderer.tsx` 仍有 8 個 React Compiler lint error（源自受保護的 60fps 平順游標 `smoothXRef` 與 `Effect A`），以及 3 處未用變數 warning（`PracticeStudio.tsx` 的 `metronomeEnabled`、`countInEnabled` 與 `ScoreRenderer.tsx` 的 `UNITS_PER_QUARTER`）。
5. **挑戰模式讀譜秒數 UI 與單檔體積**：
   - 挑戰模式讀譜倒數目前採用 Store 預設 `15` 秒（`studyDurationSec` 邏輯保留但精靈步驟 5 已移除輸入欄位）。
   - `ScoreRenderer.tsx`（1,597 行）與 `PracticeToolbar.tsx`（1,518 行）體積偏大，Sprint 3 新增五線譜音符著色時建議將 VexFlow 繪製與游標／著色邏輯拆分為獨立 hooks。
   - 全部樂器目前使用輕量 `Tone.PolySynth` 合成音色，尚未整合真實樂器取樣器。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉壓力測試（9 檔案、50 項測試，含 50,400 份樂譜窮舉）
npm test

# 4. 僅執行視唱評分引擎單元測試（8 項）
npx vitest run src/engine/__tests__/assessmentEngine.test.ts

# 5. 開發中持續監聽測試
npm run test:watch

# 6. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 7. ESLint 與正式環境建置驗證（build 需網路下載 Google Fonts）
npm run lint
npm run build
```
