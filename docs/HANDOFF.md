# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據專案硬碟上實際存在的程式碼與開發紀錄整理（最新 Commit：`15608fe`，分支 `dev`），協助下一位接手的開發者或 AI 快速掌握系統現況、架構邊界、防雷機制、已知技術債與驗證指令。

---

## 1. 目前進度與已完成功能

核心演算法引擎、VexFlow 4 五線譜渲染、Tone.js 音訊與節拍同步、五步驟設定精靈、RWD 練習工作台、**Sprint 1 視唱同步錄音管線＋Web Worker 離線音高萃取**、**Sprint 2 全域延遲校正＋五維度視唱評分引擎**，以及 **Sprint 3 Auto-Assessment 自動視唱評分完整 UX 閉環（狀態機、進度彈窗、五線譜著色與診斷 Tooltip、結果總覽面板、錄音回放、單行五線譜＋逐小節對齊 Piano Roll 雙視圖切換）** 皆已實作完成，並通過 `npx tsc --noEmit`、**53 項 Vitest 單元／窮舉測試（10 測試檔，含 50,400 份樂譜壓力測試）**、所有新增／修改檔 0 ESLint errors 與 `npm run build` 正式建置驗證。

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
- **步驟 1～5**：支援男高音 `bass` / `treble_8vb` 切換、步驟 2 即時 VexFlow 音域／節奏預覽（手機橫放響應式單排 8 顆等級鈕）、步驟 3～4 單選與 Multi-Select 抽題池、步驟 5 選擇自由練習／視奏挑戰、小節數與自訂 Seed。

### 1.3 練習介面、RWD 工具列、渲染與音訊同步
- **全寬響應式工作列（零水平捲軸）**：
  - **寬螢幕（`xl+`）**：左段返回設定＋可點擊題目麵包屑｜中段播放／停止＋視唱評分開關（錄音中自動切換為即時錄音監控條與 RMS VU Meter）＋播放選項｜右段下一題 → 給起音 → 節拍器／BPM → 顯示設定 → Seed。
  - **中螢幕（`sm～xl`）**：左段改為漢堡選單收納題目資訊與返回入口；**手機（`< sm`）**：自動拆為整齊兩列，所有下拉彈窗以 `inset-x-3` 貼齊視口防溢；SATB 模式自動附帶第二層四聲部聚焦／靜音混音列。
- **一般播放與快捷鍵零破壞**：保留 `Space`（播放／停止；錄音中按下視同提前停止錄音並分析）、`T`（給起音）、`N`（下一題）、點擊五線譜非休止音符試聽音高、固定高度狀態橫幅預留區（`h-[48px]`，0px 垂直跳動）、2 小節預備拍、複拍子與 5/8・7/8 細分節拍器開關、60fps 平順游標、五線譜無捲軸縮放（`50%～200%`）、第 2 小節起小節號、消失小節與和聲級數。

### 1.4 視唱同步錄音管線與 Web Worker 離線音高萃取（Sprint 1）
- **同步錄音管線（`src/engine/recorder.ts`）**：`getUserMedia` 強制關閉 `echoCancellation / autoGainControl / noiseSuppression`，以 Blob URL `AudioWorkletNode`（含 `ScriptProcessorNode` 備援）收集單聲道 `Float32Array` PCM、即時 RMS 音量與精確時間戳；於預備拍結束進入第 1 拍瞬間透過 `onScoreStartAudioTime` 記錄基準時間戳並於結尾精準裁切對齊 `t = 0.000s`。
- **離線音高萃取 Web Worker（`src/engine/pitchDetection.ts` ＋ `src/workers/pitchWorker.ts`）**：以 Transferable 零拷貝傳輸 PCM，即時回報 `0% ~ 100%` 進度；採 `pitchy`（MPM、`20ms` hop、`2048` 視窗、RMS `0.015`、Clarity `0.82`、`65Hz ~ 1400Hz` ＋ 5 幀中位數濾波與孤立單點清除）輸出 `PitchFrame[]`。
- **樂譜時間軸轉換器（`src/engine/scoreTimeline.ts`）**：共用 `getTransportQuarterBpm` 將 `GeneratedScore` 與當前 BPM 轉為 `ExpectedNote[]` 與小節線秒數，支援單聲部、鋼琴右手主旋律與 SATB 聚焦聲部。

### 1.5 全域延遲校正與五維度視唱評分引擎（Sprint 2）
- **三組嚴格度預設（`src/engine/assessmentTypes.ts`）**：`lenient`（≤45¢ / 45~70¢ / >70¢、`max(180ms, 1/6 拍)` 上限 320ms）、`moderate`（≤35¢ / 35~60¢ / >60¢、`max(120ms, 1/8 拍)` 上限 240ms）、`strict`（≤25¢ / 25~50¢ / >50¢、`max(80ms, 1/12 拍)` 上限 160ms）；預設 `minVoicedRatio = 0.25`、`minVoicedSegmentSec = 0.06`、`octaveTolerance = true`。
- **全域延遲校正（`src/engine/latencyAlignment.ts`）**：純函式 `estimateGlobalLatency` 於 `[-0.10s, +0.35s]` 進行 20ms 粗搜 ＋ ±25ms 內 5ms 細搜；含 `filterShortVoicedGlitches`（清除 `< 60ms` 節拍器漏音毛刺）與 `computeSignedPitchErrorCents`。
- **核心評分引擎（`src/engine/assessmentEngine.ts`）**：純函式 `assessPerformance`（零 DOM／React／Web Audio 依賴）— 抗毛刺過濾 → 全域延遲對齊 → 穩定段取樣（捨棄前 15% 與後 10% 取中位數）→ 獨立起音與連唱（legato）轉折偵測 → 嚴格依序判定 `missing → wrong → intonation_error → early_or_late → correct`，輸出 `scorePercent`（0~100）與五維度統計。

### 1.6 Auto-Assessment 自動視唱評分完整 UX 閉環（Sprint 3）
- **完整評分流程狀態機（`PracticeStudio.tsx` + `PracticeToolbar.tsx`）**：
  - 狀態流轉：`idle → ready → count_in → recording → analyzing → results`。
  - **錄音前／中防呆**：首次進入 `ready` 顯示輕量耳機建議提示（記於 `localStorage`）；提供「錄音時關閉節拍器聲音（僅保留視覺閃爍與游標）」（連預備拍一併靜音但保留拍點燈與游標）及「錄音時靜音示範音高」開關；錄音期間工具列顯示閃爍紅點、8 格即時 **RMS VU Meter**、提前停止評分／取消鈕，並鎖定 BPM 輸入防跑拍。
- **三階段分析進度彈窗（`src/components/AssessmentProgressModal.tsx`）**：
  - 依序呈現 `Converting Audio` → `Analyzing Sound`（直連 Worker 0%~100% 進度）→ `Preparing Results`，支援按鈕與 `Esc` 取消分析（終止 Worker、忽略過期訊息、釋放暫存並退回 `idle`）。
- **VexFlow 五線譜著色與單音診斷（`src/components/ScoreRenderer.tsx` + `src/app/globals.css`）**：
  - 依 `noteId` 為音符套用五維度著色（`correct` 綠、`wrong` 紅、`intonation_error`／`early_or_late` 橘／琥珀、`missing` 灰並於正上方繪製 SVG 紅色叉號 ✕）；切換嚴格度由獨立輕量 `Effect E` 毫秒級更新、不重建五線譜。
  - 滑鼠移過或點擊已評分音符顯示單音診斷 Tooltip（如 `目標 G4｜實際 +54¢（偏高）｜節奏準時`、`目標 E4｜音準正確（-8¢）｜拖拍 +210ms`）。
- **評分總覽面板與錄音回放（`src/components/AssessmentSummaryPanel.tsx` + `src/engine/recordingPlayback.ts`）**：
  - 顯示總分百分比、總題數、五維度彩色圖例標籤；提供 `Lenient / Moderate / Strict`、`允許八度等效`、可折疊「延遲校正資訊（顯示自動偵測毫秒與手動微調滑桿）」即時純函式重算（不重跑 Worker）。
  - 提供「重播我的錄音」（可選 `僅人聲` / `人聲＋標準音高對照`，自動套用 `-estimatedLatencySec` 時間校正同步游標）、「重試同一題（保留同 Seed）」與「下一題」。
- **雙視圖切換與逐小節對齊 Piano Roll（`src/components/AssessmentPianoRollView.tsx` + `src/engine/pianoRollAlignment.ts` + `src/components/PitchPianoRoll.tsx`）**：
  - 結果頁可自由切換「五線譜視圖」⇄「音高曲線視圖（Piano Roll）」。
  - `ScoreRenderer (layoutMode="singleline")` 依每小節音符密度渲染單行五線譜並輸出 `MeasureBound[]`；`PitchPianoRoll (embedded)` 透過分段線性映射逐小節對齊上方小節線（並正確處理第 0 小節譜號／調號／拍號偏移）；上下兩層共用單一 `overflow-x-auto` 容器、左側常駐 Sticky Y 軸音名欄，重播錄音時以統一紅色垂直游標線貫穿雙層並自動平滑捲動跟隨。
- **完整資源清理**：切題、重試、退出評分模式、返回精靈與元件卸載時，統一透過 `releaseAssessmentAudioResources()` 與 `RecordingPlaybackController.dispose()` 釋放 `Float32Array`、`AudioBuffer`、`AudioContext`、進行中錄音／回放與背景 Worker。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`pitchy 4.1.0`、`Zustand 5.1.1`、`Vitest 5.1.2`。

### 2.1 檔案架構與職責邊界

| 層級 | 檔案路徑 | 核心職責與邊界 |
| :--- | :--- | :--- |
| **型別契約** | `src/engine/types.ts` (287 行) | 樂譜與播放純 TypeScript 型別與時值常數，**禁止引入任何 UI / VexFlow / Tone.js 依賴**。 |
| | `src/engine/assessmentTypes.ts` (270 行) | 視唱評分型別契約、`STRICTNESS_PRESETS`、`computeOnsetToleranceSec`、`resolveAssessmentConfig`（純 TS，無 DOM／React 依賴）。 |
| **樂理與對齊引擎** | `src/engine/prng.ts` (106 行) | Mulberry32 PRNG、`normalizeSeed`。 |
| | `src/engine/musicTheory.ts` (1,601 行) | 15 調號（30 大小調）與重升導音、14 拍號規格（`tempoBeatUnits` / `isCompound` / `isIrregularEighth`）、`getMainBeatUnitsInMeasure`、`getMetronomePattern`、`getCountInMeasures`、`supportsMetronomeSubdivision`、`DIFFICULTY_SPECS`、`buildTunerHintPlan`、`getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` (700 行) | Level 1～8 × 14 種拍號合法節奏積木庫（支援 5/4、5/8、7/8 依 `beatGrouping` 動態拼裝）。 |
| | `src/engine/generator.ts` (1,488 行) | 演算法生成器 `generateScore(config)`：旋律級進／跳進解決、隱含和聲進行、8 級鋼琴左手、SATB 無交叉對位、男高音雙譜號與嚴格拍數校驗。 |
| | `src/engine/smoothTrack.ts` (142 行) | 單行平順游標軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`（PCHIP 單調三次 Hermite 樣條）。 |
| | `src/engine/scoreTimeline.ts` (160 行) | 樂譜線性時間軸轉換：`unitsToSeconds`、`resolveTargetVoiceId`、`buildScoreTimeline`、`scoreToExpectedNotes`。 |
| | `src/engine/pianoRollAlignment.ts` (266 行) | 純函式逐小節分段線性對齊映射：`buildAlignedMeasureSegments`、`alignedTimeToX`、`alignedXToTime` 與單音診斷格式化 `formatNoteAssessmentTooltip`（零 DOM 依賴）。 |
| **音訊與錄音引擎** | `src/engine/audioPlayer.ts` (1,098 行) | `ScoreAudioPlayer` 單例（`getScoreAudioPlayer()`）：Web Audio 解鎖、主 `Tone.Transport` 排程與 `getTransportQuarterBpm`、`getContinuousGlobalUnit`、`Tone.Draw` 游標回呼、`setRecordingMode`、`setMuteCountInMetronome`、`onScoreStartAudioTime` / `onScoreEndAudioTime`、獨立 `Tone.Clock` 節拍器、`previewSynth` 與 SATB 混音。 |
| | `src/engine/recorder.ts` (621 行) | `SightSingingRecorder`、`sliceCapturedPcmChunks`、`classifyMicrophoneError`、`RAW_VOCAL_AUDIO_CONSTRAINTS`：原生 `AudioContext` 麥克風擷取、雙時鐘偏移量測、即時 RMS 計算（`getLatestRms`）、基準時間戳裁切與資源釋放。 |
| | `src/engine/recordingPlayback.ts` (290 行) | `RecordingPlaybackController`：獨立原生 `AudioContext` 錄音回放管線，套用 `-estimatedLatencySec` 時間校正，支援「僅人聲」與「人聲＋標準音高對照」，提供 60fps `getCurrentPlayheadSec()` 與 `clearBuffer()` / `dispose()`。 |
| | `src/engine/pitchDetection.ts` (253 行) | 純函式離線音高偵測核心：`analyzePitchFrames`、`applyMedianPitchFilter`、`hzToMidi`、`midiToNoteName`、`selectPitchWindowSize`。 |
| **視唱評分引擎** | `src/engine/latencyAlignment.ts` (372 行) | 純函式延遲校正與抗毛刺工具：`estimateGlobalLatency`、`filterShortVoicedGlitches`、`computeSignedPitchErrorCents`、`estimateHopSec`。 |
| | `src/engine/assessmentEngine.ts` (330 行) | 純函式五維度評分核心：`assessPerformance`（抗毛刺、全域延遲對齊、穩定段中位數、獨立／連唱起音偵測、優先序判定與計分彙總）。 |
| **背景執行緒** | `src/workers/pitchWorker.ts` (77 行) | Web Worker 封裝：接收 `{ type: 'analyze', jobId, pcm, sampleRate, options }`，回報 `progress` / `result` / `error`。 |
| **狀態管理** | `src/store/usePracticeStore.ts` (699 行) | Zustand 全域 Store：精靈步驟、多選拍號／調號抽題池與 Seed 解析、BPM 持久化（`DEFAULT_BPM = 60`、`40..300`）、播放與顯示設定。 |
| **渲染與 UI** | `src/components/ScoreRenderer.tsx` (1,978 行) | **唯一負責 VexFlow 主譜面渲染的元件**：支援 `multiline`（無捲軸縮放重排）與 `singleline`（輸出 `MeasureBound[]`）雙模式、五維度評分著色、漏唱紅叉 SVG、單音診斷 Tooltip、多模式游標（60fps rAF ＋ `externalPlayheadSec` 錄音回放游標）、消失小節與試聽。 |
| | `src/components/PitchPianoRoll.tsx` (851 行) | HTML `<canvas>` 音高與評分對齊檢視器：支援獨立模式與 `embedded + alignedMeasureBounds` 逐小節對齊模式，套用 `-estimatedLatencySec` 校正位移與 Hover 反推。 |
| | `src/components/AssessmentPianoRollView.tsx` (362 行) | 「單行五線譜＋逐小節對齊 Piano Roll」同步視圖：共用單一 `overflow-x-auto` 容器、左側 Sticky Y 軸音名欄、貫穿雙層統一紅色播放游標與自動捲動跟隨。 |
| | `src/components/AssessmentProgressModal.tsx` (238 行) | 三階段離線分析進度置中 Modal（`Converting Audio` / `Analyzing Sound` / `Preparing Results` ＋ 取消分析）。 |
| | `src/components/AssessmentSummaryPanel.tsx` (455 行) | 結果頁總覽面板：總分、五維度彩色圖例、雙視圖切換、即時純函式重算（嚴格度／八度等效／可折疊延遲校正與手動微調）、錄音回放、重試同一題與下一題。 |
| | `src/components/PracticeStudio.tsx` (1,461 行) | 練習主容器：整合一般播放、挑戰倒數、Auto-Assessment 完整狀態機、收音防呆、PCM 副本管理、純函式即時重算、錄音回放動畫與資源清理。 |
| | `src/components/PracticeToolbar.tsx` (1,622 行) | 三斷點 RWD 工具列、視唱評分開關、錄音監控條（閃爍紅點＋8 格即時 RMS VU Meter＋提前停止／取消）、錄音中 BPM 鎖定、互斥下拉清單與 SATB 混音列。 |
| | `src/components/ChallengeBanner.tsx` (266 行) | 挑戰倒數、1～2 小節預備拍視覺拍點燈與演奏小節進度列。 |
| | `src/components/ConfigWizard.tsx` (1,216 行)、`LevelPreviewPanel.tsx` (380 行)、`TunerIcons.tsx` (312 行) | 五步驟設定精靈、步驟 2 VexFlow 預覽與客製向量圖示。 |
| **App 入口** | `src/app/page.tsx`、`layout.tsx`、`globals.css` | 視圖切換（`wizard` / `studio`）、Client 端 `hydrateSavedBpm()`、VexFlow 評分著色／高亮／淡出 CSS。 |
| **測試套件** | `src/engine/__tests__/{musicTheory,generator,smoothTrack,audioPlayer,scoreTimeline,pitchDetection,recorder,assessmentEngine,pianoRollAlignment}.test.ts`、`src/store/__tests__/usePracticeStore.test.ts` | **10 檔共 53 項測試**（含 50,400 份樂譜窮舉壓力測試、合成音高評分測試與逐小節對齊雙向可逆測試）。 |

### 2.2 核心 TypeScript 型別一覽
- **`src/engine/types.ts`**：`UNITS_PER_QUARTER = 12`、`DURATION_UNITS`、`InstrumentId`、`VocalPartId`、`DifficultyLevel`、`TimeSignatureId`、`KeySignatureId`、`ModeId`、`MeasureCount`、`ClefType`（`'treble' | 'bass' | 'treble_8vb'`）、`TenorClefChoice`、`AccidentalType`、`HarmonyDegree`、`VoiceId`、`DurationCode`、`Pitch`、`ScoreEvent`、`MeasureVoice`、`ScoreMeasure`、`ScoreConfig`、`GeneratedScore`、`DifficultySpec`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **`src/engine/audioPlayer.ts` / `smoothTrack.ts` / `scoreTimeline.ts`**：`PlaybackStatus`、`PlaybackCursor`、`AudioPlaybackOptions`、`AudioPlaybackCallbacks`、`RowSmoothTrack`、`ExpectedNote`、`ScoreTimeline`、`BuildScoreTimelineOptions`。
- **`src/engine/recorder.ts` / `recordingPlayback.ts` / `pitchDetection.ts` / `pitchWorker.ts`**：`CapturedPcmChunk`、`RecordedAudioResult`、`RecorderErrorCode`、`RecorderError`、`RecordingPlaybackMode`、`StartRecordingPlaybackParams`、`PitchFrame`、`PitchAnalysisOptions`、`PitchWorkerRequest`、`PitchWorkerResponse`。
- **`src/engine/assessmentTypes.ts` / `latencyAlignment.ts` / `pianoRollAlignment.ts`**：`PitchPoint`（`= PitchFrame`）、`AssessmentStrictness`、`AssessmentVerdict`、`TimingStatus`、`PitchStatus`、`StrictnessPresetSpec`、`LatencyAlignmentOptions`、`AssessmentOptions`、`ResolvedAssessmentConfig`、`NoteAssessment`、`AssessmentCounts`、`AssessmentResult`、`VoicedSegment`、`CleanedPitchTrack`、`MeasureBound`、`AlignedMeasureSegment`、`NoteDiagnosticSummary`。
- **UI 元件介面**：`AssessmentFlowState`（`PracticeToolbar.tsx`）、`AssessmentAnalysisStage`（`AssessmentProgressModal.tsx`）、`AssessmentResultViewMode`（`AssessmentSummaryPanel.tsx`）、`ScoreLayoutMode`（`ScoreRenderer.tsx`）、`PitchRollStatus` / `PianoRollHoverInfo`（`PitchPianoRoll.tsx`）。

---

## 3. 關鍵技術決策與防雷紀錄（請務必詳閱）

> ⚠️ 以下機制皆為實戰踩坑後定案的核心保護，**標記「不可隨意重構」的段落切勿在未完整重測下簡化或改寫**。

### 3.1 Tone.js 15 `standardized-audio-context` 封裝與原生錄音管線衝突（`src/engine/recorder.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 底層 `Tone.getContext().rawContext` 實際為 `standardized-audio-context` 封裝物件，**不是瀏覽器原生 `window.AudioContext` 實例**；直接傳給原生 `new AudioWorkletNode` 會拋 `TypeError`，且未實作 `createScriptProcessor`。
- **防線設計**：
  1. `attachMediaStreamSource()` 先檢查 `sharedCtx instanceof window.AudioContext`；不符時自動建立獨立原生 `window.AudioContext` 載入 Blob URL `AudioWorkletNode`（避免 Turbopack 靜態路徑相依），並保留 `referenceClock = sharedAudioContext`。
  2. **暖機後即時量測雙時鐘偏移**：於 `markScoreStart()`（預備拍結束進入第 1 拍、雙時鐘已穩定運轉）呼叫 `measureCurrentClockOffset() = audioContext.currentTime - referenceClock.currentTime` 再換算基準時間戳。
  3. **資源釋放邊界**：僅當 `ownsAudioContext === true` 時才呼叫 `audioContext.close()`，絕不誤關 Tone.js 共用 Context。
  4. **錄音結束時序與 `lookAhead` 防切尾**：`onScoreEndAudioTime(time)` 會提前約 100ms 觸發，故 `PracticeStudio.tsx` 僅記錄 `naturalEndAudioTimeRef`，**必須等到 `onComplete()`（`Tone.Draw` 抵達真實結尾）才呼叫 `recorder.stop(naturalEndAudioTimeRef)`**。

### 3.2 Tone.js 預備拍第 1 拍雙響防雷（`src/engine/audioPlayer.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 `TickSource.stop(futureTime)` 於已停止狀態再次傳入未來時間，會刪除前次 `stopped` 事件導致 `0i` 預備拍第 1 拍偷跑連響兩聲。
- **三重防線**：
  1. `resetTransportAndDraw()` 僅在 `transport.state !== 'stopped' || transportActiveOrPending` 時以當下 `Tone.now()` 立即 `transport.stop(now)`，絕不對已停止 Transport 重複 `stop()`、不傳未來時間、不手動覆寫 `transport.ticks = 0`。
  2. 先重置並取得嚴格遞增 `startTime = nextSafeAudioTime(0.06)`，再傳入 `buildSchedule(mySession, startTime)`。
  3. 全部排程統一經 `scheduleGuarded` 包裝：**`sessionId` 世代鎖 ＋ `time >= startTime - 0.005` 下限鎖（不消耗鎖）＋ `fired` 單次觸發鎖**。不可改回裸 `transport.scheduleOnce`。

### 3.3 速度換算基準與大拍拍點分離 ＋ 不等長節拍器設計（`musicTheory.ts`、`audioPlayer.ts`、`scoreTimeline.ts`）
- `5/8`（30 units）與 `7/8`（42 units）無法被 12 整除，因此將 `TimeSignatureSpec.tempoBeatUnits`（速度基準：`5/8, 7/8` 為 `12` 即 `♩=`）與 `getMainBeatUnitsInMeasure()`（依 `beatGrouping` 產出不等長大拍起點）徹底解耦；`scoreTimeline.ts` 共用 `getTransportQuarterBpm` 確保全 14 拍號 100% 同步。
- 獨立 `Tone.Clock` 節拍器不碰 `Transport`（開播或錄音自動停止）；一般模式下關閉「節拍器聲音」僅靜音正式演奏期、預備拍常駐有聲；唯有評分錄音防呆開啟「錄音時關閉節拍器聲音」時才透過 `setMuteCountInMetronome(true)` 一併靜音預備拍（仍保留視覺拍點燈與游標）。

### 3.4 跨小節 60fps 平順游標（`ScoreRenderer.tsx` + `smoothTrack.ts` + `audioPlayer.ts`）— ⚠️ 不可隨意重構
1. `buildRowSmoothTrack` 將整行所有小節音符 X 座標串聯為單條 **PCHIP 單調三次 Hermite 樣條**（跨小節線直接流向下一小節首音），確保 $C^1$ 連續且無倒退。
2. `getContinuousGlobalUnit()` 以 `transport.getTicksAtTime(Tone.immediate())` 對齊真實聽覺時間消除 `lookAhead` 超前，並依 `getCountInMeasures()` 扣除 1 或 2 小節預備拍偏移。
3. `ScoreRenderer.tsx` 的 `Effect C` 以 60fps `rAF` 直接更新 SVG `transform`（零 React 重繪），並以 `smoothXRef` 防止 `Effect A` 把游標拉回前拍點。

### 3.5 VexFlow 4 進階記譜與跨平台防雷（`ScoreRenderer.tsx`、`LevelPreviewPanel.tsx`、`TunerIcons.tsx`）
- **男高音高音譜記號（`treble_8vb`）**：`stave.addClef('treble', 'default', '8vb')` ＋ `StaveNote({ clef: 'treble', octave_shift: -1 })`；**唯休止符 `octave_shift` 必須為 `0`**，否則會上飄一八度。
- **15 調號與重升記號（`##`）**：5～7 升降記號時以 `keySigExtra` 自動補償首小節寬度；Windows 禁用高位 Unicode 音樂字型（改用 `<HalfNoteIcon />` SVG、SVG 紅叉 ✕ 與 `formatAccidentalGlyph` 顯示 `×`）。
- **評分著色零重建原則**：五維度著色與漏唱紅叉 ✕ 由獨立 `Effect E` 直接操作 SVG class 與頂層 `<g data-assessment-marks="true">`，不可納入主 VexFlow 繪製 Effect 依賴陣列，否則切換嚴格度會觸發全譜面閃爍重建。

### 3.6 RWD 工具列與零跳動排版防雷（`PracticeToolbar.tsx`、`PracticeStudio.tsx`）
- **Flexbox `order` 防雷**：`< sm` 時左／中／右段透過 `order-1..4` 與 `contents sm:flex` 拆成兩列，**左段與中段必須保留 `sm:order-none`**，否則平板漢堡選單會右溢。
- **固定高度橫幅預留區**：`PracticeStudio.tsx` 的 `data-testid="status-banner-slot"`（`h-[48px]`）不可改回 `empty:hidden`，否則預備拍或進度列會上下擠動五線譜。

### 3.7 評分引擎延遲符號約定、連唱起音與純函式契約（`latencyAlignment.ts`、`assessmentEngine.ts`）— ⚠️ 不可隨意重構
1. **全域延遲符號約定**：`estimatedLatencySec > 0` 代表**錄音時間戳晚於樂譜理論時間**；對齊座標一律為 `alignedTime = rawTime - estimatedLatencySec`。`PitchPianoRoll` 繪製黑線與 Hover 同步套用 `effectiveOffsetSec = -(assessmentResult?.estimatedLatencySec ?? 0)`，**切勿正負號反寫**。
2. **抗毛刺浮點邊界**：`filterShortVoicedGlitches` 以 `durationSec + 1e-6 < minVoicedSegmentSec` 避免浮點誤差誤濾恰好 60ms 的短音，同時清除 40ms 節拍器漏音脈衝。
3. **獨立起音 vs. 連唱（Legato）**：`detectNoteOnsetSec` 搜尋左界永不跨過前音中點；連唱延續段改偵測音高轉折偏向本音（連續 2 幀成立）作為起音。
4. **純函式即時重算契約**：`assessmentTypes.ts`、`latencyAlignment.ts`、`assessmentEngine.ts`、`pianoRollAlignment.ts` 嚴禁引入 DOM / React / Web Audio / Zustand；`PracticeStudio.tsx` 透過 `useMemo` 即時重算，切換嚴格度／八度等效／手動延遲微調絕不重跑 `pitchWorker`。

### 3.8 單行五線譜與 Piano Roll 逐小節對齊、PCM 副本與錄音回放防雷（Sprint 3）— ⚠️ 不可隨意重構
1. **非等寬小節分段線性映射（`pianoRollAlignment.ts`）**：
   - 第 0 小節映射 `[noteStartX, x + width]`（`t = 0` 避開行首譜號／調號／拍號、尾端精準貼齊第 1 條小節線）；中間小節映射 `[x, x + width]`；末小節映射 `[x, noteEndX]`（止於雙終止線內側）。
   - `alignedTimeToX` 與 `alignedXToTime` 嚴格單調遞增且互為反函式（含左右越界斜率外推）。
   - `ScoreRenderer (layoutMode="singleline")` 固定 `scale = 1` 不套用視口縮放，`AssessmentPianoRollView` 將 Y 軸音名抽至左側 `sticky left-0` 欄（與 `PIANO_ROLL_PADDING` / `computePianoRollRowMetrics` 共用像素行高），右側上下兩層與統一紅色游標線共用完全相同的 `x = 0` 原點與 `singleLineSize.width`。
2. **Transferable PCM 傳給 Worker 前必須保留回放副本**：
   - `worker.postMessage(request, [recorded.pcm.buffer])` 會 detach 底層 `ArrayBuffer`；`PracticeStudio.tsx` 在 `Converting Audio` 階段必須先建立獨立 `Float32Array` 副本存於 `recordedAudioRef` 供結果頁重播，並於切題／重試／退出／卸載時由 `releaseAssessmentAudioResources()` 徹底清除。
3. **錄音回放獨立於 Tone.Transport（`recordingPlayback.ts`）**：
   - `RecordingPlaybackController` 使用獨立原生 `AudioContext` 排程 `AudioBufferSourceNode` 與參考音，不干擾受保護的 `Tone.Transport`。
   - 延遲對齊方向：`estimatedLatencySec >= 0` 時從錄音檔 `offset = estimatedLatencySec` 秒處起播；`< 0` 時人聲延後 `|estimatedLatencySec|` 秒起播，確保人聲、標準音高對照與 60fps 游標精準對齊樂譜 `t = 0`。
4. **執行期錄音靜音不污染 Store**：錄音防呆覆寫的靜音設定（`setMuteCountInMetronome` / `setMetronomeEnabled` / `setPitchSoundEnabled`）僅作用於執行期播放器，錄音結束／取消／卸載一律由 `restoreAudioPlayerSettingsFromStore()` 還原。

### 3.9 React 19、BPM 持久化、Next.js 16 與 PowerShell 規範
- **React 19 `react-hooks/set-state-in-effect`**：避免在 `useEffect` 同步呼叫 `setState` 讀取 `localStorage`（例如首次耳機提示 `showHeadphoneTip` 係於使用者點擊開啟評分模式時讀取 `localStorage`）。
- **Hydration 安全**：Store 初始 `bpm` 固定為 `60`，待 Client 掛載於 `page.tsx` 呼叫 `hydrateSavedBpm()`（key: `sightread-studio:last-bpm`）；切換等級不覆寫使用者 BPM。
- **Next.js 16.5.3（見 `AGENTS.md`）**：已啟用 `cacheComponents` 與 `partialPrefetching`，使用 Next.js API 前先查 `node_modules/next/dist/docs/`，**勿刪除 `AGENTS.md` 自動區塊**。
- **Windows PowerShell 5.1**：不可用 `&&` 或 `||`，須改用 `;` 並檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **評分偏好與裝置硬體延遲尚未跨次持久化**：
   - `assessmentStrictness`、`octaveTolerance`、`muteMetronomeDuringRecord`、`muteGuidePitchDuringRecord` 與自動偵測出的裝置硬體延遲基準目前皆存於 `PracticeStudio` 元件狀態，重新整理或重開分頁後會回到預設值；後續可視需求抽入 `usePracticeStore` 或 `localStorage`（「記住本裝置延遲基準」）。
2. **ESLint 既有規則衝突（僅限舊有 `ScoreRenderer.tsx`）**：
   - Sprint 1～3 所有新增與修改檔案（含 `PracticeStudio.tsx`、`PracticeToolbar.tsx`、`PitchPianoRoll.tsx`、`AssessmentProgressModal.tsx`、`AssessmentSummaryPanel.tsx`、`AssessmentPianoRollView.tsx`、`pianoRollAlignment.ts`、`recordingPlayback.ts`、`assessmentEngine.ts` 等）皆為 **0 ESLint errors, 0 warnings**。
   - 既有 `src/components/ScoreRenderer.tsx` 仍保留 8 個 React Compiler lint error（源自受保護的 60fps 平順游標 `smoothXRef` 與 `Effect A`）以及 1 個未用常數 `UNITS_PER_QUARTER` warning。
3. **核心 UI 元件單檔體積偏大**：
   - `ScoreRenderer.tsx`（1,978 行）、`PracticeToolbar.tsx`（1,622 行）、`PracticeStudio.tsx`（1,461 行）與 `ConfigWizard.tsx`（1,216 行）體積偏大，後續迭代建議將 VexFlow 繪製／著色／Tooltip 與錄音評分狀態機抽分為獨立 custom hooks（如 `useAutoAssessment`）。
4. **缺乏瀏覽器端 E2E 自動化測試**：
   - 目前 53 項 Vitest 測試涵蓋全部純函式引擎與 Store 邏輯，但尚未建立 Playwright E2E 測試驗證真實瀏覽器內 VexFlow SVG 著色、單行與 Piano Roll 對齊像素位置、麥克風 mock 錄音與結果頁互動流程。
5. **其他待增強體驗**：
   - 挑戰模式讀譜倒數目前採用 Store 預設 `15` 秒（精靈步驟 5 已精簡移除輸入欄）。
   - 全部樂器使用輕量 `Tone.PolySynth` 合成音色，尚未整合真實樂器取樣器（SoundFont / Sampler）。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉壓力測試（10 檔案、53 項測試，含 50,400 份樂譜窮舉）
npm test

# 4. 單獨執行視唱評分與逐小節對齊相關單元測試
npx vitest run src/engine/__tests__/assessmentEngine.test.ts src/engine/__tests__/pianoRollAlignment.test.ts

# 5. 開發中持續監聽測試
npm run test:watch

# 6. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 7. ESLint 檢查與正式環境建置驗證（build 需網路下載 Google Fonts）
npm run lint
npm run build
```
