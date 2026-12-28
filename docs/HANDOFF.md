# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據專案硬碟上實際存在的程式碼與開發紀錄整理（最新 Commit：`7c3b46a`，分支 `dev`），協助下一位接手的開發者或 AI 快速掌握系統現況、架構邊界、防雷機制、已知技術債與驗證指令。

---

## 1. 目前進度與已完成功能

核心演算法引擎、VexFlow 4 五線譜渲染、Tone.js 音訊與節拍同步、三層視圖流程（首頁主控台 → 五步驟設定精靈 → 練習工作台）、**Sprint 1 視唱同步錄音管線＋Web Worker 離線音高萃取**、**Sprint 2 全域延遲校正＋五維度視唱評分引擎**、**Sprint 3 Auto-Assessment 自動視唱評分完整 UX 閉環**、**Sprint 4 行動端實機打磨、PWA 基礎建設與雲端部署準備**，以及 **Sprint 5 Supabase 選配式帳號驗證、雲端練習歷程與弱項診斷儀表板、常用設定組、基於 `seed` 之題目分享與工具列複合下拉整合**皆已實作完成，並通過 `npx tsc --noEmit`、**75 項 Vitest 單元／窮舉測試（13 測試檔，含 50,400 份樂譜壓力測試）**、所有 Sprint 1～5 新增與修改檔案 0 ESLint errors / 0 warnings，以及 `npm run build`（含 `Proxy`、`/`、`/history`、`/auth/callback`、`/manifest.webmanifest`）。付費牆與原生 Android（TWA）打包留待後續階段。

### 1.1 樂理與演算法出題引擎
- **5 種樂器／人聲編制**：鋼琴大譜表（`piano`）、小提琴（`violin`）、大提琴（`cello`）、人聲單聲部視唱（`vocal_solo`，支援 S / A / T / B 音域，**男高音支援低音譜記號 `bass` 與高音譜記號 `treble_8vb` 切換**）、人聲四部視唱（`vocal_satb` 合唱縮譜，內建無聲部交叉檢查）。
- **8 級難度分級（`Level 1` ～ `Level 8`）**：涵蓋音域寬度、時值積木（全／二分／四分／八分／十六分／附點與切分）、休止符機率、最大跳進度數、大跳反向級進解決，以及 8 種漸進式鋼琴左手伴奏織體。
- **全 14 種拍號與不規則拍群分組**：
  - 完整支援：`2/4, 3/4, 4/4, 5/4, 6/4, 2/2, 3/2, 4/2, 3/8, 5/8, 6/8, 7/8, 9/8, 12/8`（100% 嚴格拍數校驗）。
  - **5 拍與 7 拍不規則拍群**：`5/4, 5/8`（`2+3` / `3+2`）與 `7/8`（`2+2+3` / `2+3+2` / `3+2+2`）依 `seed` 確定性抽出，於五線譜第 1 小節拍號正上方顯示 `(2+3)` / `(3+2+2)` 標記，並同步驅動旋律、左手伴奏、VexFlow 連音線分組、節拍器重音、每拍定格游標與麵包屑。
- **全 15 調號基底（30 個大小調）× 三種調式**：
  - 完整五度圈 0～7 升降記號（`C, G, F, D, Bb, A, Eb, E, Ab, B, Db, F#, Gb, C#, Cb`）× 大調／自然小調／和聲小調（支援 G♯ / D♯ / A♯ 和聲小調重升導音 `F## / C## / G##`）。
  - 小節數支援 `4`、`8`、`16`；Mulberry32 PRNG 保證相同設定與 `seed`（不論數值或純數字字串）100% 重現樂譜。

### 1.2 三層視圖動線：首頁主控台 → 設定精靈 → 練習介面
- **首頁主控台（`HomeDashboard.tsx`，`view === 'home'`，預設入口）**：
  - 頂部固定導覽列：左品牌標誌 `SRS · SightRead Studio`｜右上角固定顯示帳號名稱＋圓形頭貼（未登入固定顯示「訪客」＋空圓形頭像）。
  - 左側邊欄選單：目前實作「**視奏練習**」（對應 Sight Reading）；右側主區呈現「視奏練習」標題＋「**開始練習**」按鈕（點擊進入設定精靈）＋「**最近練習 / 已儲存**」雙分頁（支援排序、列表／卡片切換、收藏星號與點擊樂器名帶著原 `seed` 直接重練；訪客亦由 `localStorage` 自動記錄最近 20 筆練習）。
- **五步驟設定精靈（`ConfigWizard.tsx`，`view === 'wizard'`）**：
  - 步驟流：`樂器 → 等級 → 拍號 → 調號 → 選擇練習模式`；點選選項不自動跳步，須明確點擊標題列最右側的「`< 樂器分類`」／「`下一步`」／「`開始練習`」按鈕前進；步驟 2（選擇等級）標題列跨欄置頂，右側 `LevelPreviewPanel` 與左側 1～8 等級方塊自然對齊；點擊左上角 `SRS` 返回首頁主控台；已登入使用者可於步驟 5 使用 `SavedPresetsBar` 儲存／套用常用設定組（未登入不顯示提示條）。
- **練習工作台與複合下拉工具列（`PracticeStudio.tsx` + `PracticeToolbar.tsx`，`view === 'studio'`）**：
  - **三斷點 RWD 零水平捲軸**：寬螢幕（`xl+`）左段返回設定＋可點擊題目麵包屑；中螢幕（`sm～xl`）左段轉漢堡選單；手機（`< sm`）自動拆為整齊兩列；SATB 自動附帶第二層四聲部混音列。
  - **中段雙複合下拉按鈕（Split Buttons）**：
    - **播放／停止 `▾`**：左半播放／停止；右半下拉展開「播放選項」（音高聲音、節拍器聲音、細分節拍器、預備拍、循環播放）。
    - **視唱評分 `▾`**：左半點擊直接開始錄音評分（錄音中切換為即時紅點＋8 格 RMS VU Meter＋停止評分／取消）；右半下拉展開「視唱評分選項」（開始錄音評分、錄音時關閉節拍器聲音、錄音時靜音示範音高、耳機／WebView／HTTP 提示與退出評分結果）。已移除五線譜上方佔位準備面板。
  - **右段工具**：下一題 → 給起音（Split Button）→ 獨立節拍器／BPM → 顯示設定 → Seed 複製 → 分享這題 → 右上角固定帳號選單。
  - 保留快捷鍵 `Space`（播放／停止；錄音中視同提前停止並評分）、`T`（給起音）、`N`（下一題）、點擊五線譜音符試聽與固定高度 `h-[48px]` 狀態橫幅預留區。

### 1.3 視唱錄音、評分引擎與行動端 PWA（Sprint 1～4）
- **同步錄音與離線音高萃取（Sprint 1）**：`recorder.ts` 關閉瀏覽器音訊濾波，以獨立原生 `AudioContext` ＋ Blob URL `AudioWorkletNode` 收集 PCM、即時 RMS 並精準裁切對齊 `t = 0.000s`；`pitchWorker.ts` ＋ `pitchDetection.ts` 以 Transferable 零拷貝傳輸 PCM（`pitchy` MPM、`20ms` hop、`2048` 視窗、5 幀中位數濾波）輸出 `PitchFrame[]`；`scoreTimeline.ts` 共用 `getTransportQuarterBpm` 轉換 `ExpectedNote[]`。
- **延遲校正與五維度評分（Sprint 2）**：`latencyAlignment.ts` 於 `[-0.10s, +0.35s]` 執行 20ms 粗搜＋5ms 細搜並濾除 `< 60ms` 毛刺；`assessmentEngine.ts`（純函式）依 `missing → wrong → intonation_error → early_or_late → correct` 輸出 `scorePercent` 與五維度統計，支援 `lenient / moderate / strict`、八度等效與手動延遲微調毫秒級重算。
- **結果頁與雙視圖（Sprint 3）**：五線譜獨立 `Effect E` 著色＋SVG 紅叉 ✕（零重建）、`AssessmentSummaryPanel`、獨立 `AudioContext` 錄音回放（自動套用 `-estimatedLatencySec` 支援僅人聲／人聲＋標準音高對照）、以及「標準五線譜 ⇄ 單行五線譜＋逐小節對齊 Piano Roll（Sticky Y 軸＋貫穿紅游標）」雙視圖。
- **行動端打磨、PWA 與外部音色（Sprint 4）**：`useWakeLock.ts`（自動防休眠與切回重鎖）、同步點擊解鎖 `AudioContext`、LINE／IG／FB 等內建 WebView 與非 HTTPS 分類警示、`mobileLayout.ts`（手機直向每行 2 小節／平板桌機 4 小節、Canvas `DPR <= 2` 與 `<= 12M px²` 防全白保護）、`soundfontConfig.ts`（`NEXT_PUBLIC_SOUNDFONT_BASE_URL` 按需載入 `Tone.Sampler` 失敗回退合成音色）、PWA Manifest／全套圖示／輕量 `public/sw.js`。

### 1.4 Supabase 選配式帳號、雲端歷程、常用設定組與題目分享（Sprint 5）
- **Guest-First 資料庫與嚴格 RLS**：`supabase/migrations/001_init.sql` 定義 `practice_sessions`（僅存 `seed`、`exercise_config` JSONB 與評分摘要，單筆 < 1 KB，嚴禁音檔或樂譜圖片）與 `saved_presets`，兩表強制啟用 RLS（`auth.uid() = user_id`）。未設定 Supabase 環境變數時所有 Client 回傳 `null`、`src/proxy.ts` 直接放行，訪客可 100% 正常練習、評分與開啟分享連結。
- **認證流程**：支援 **Google OAuth** 與 **Email Magic Link**；`/auth/callback/route.ts` 執行 PKCE `exchangeCodeForSession` 並以站內相對路徑白名單防範 Open Redirect 導回原頁。
- **基於 `seed` 之題目分享（`shareCodec.ts`）**：純函式編解碼器附嚴格白名單與邊界驗證（缺漏／惡意竄改安全降級不崩潰）；工具列與結果頁提供「分享這題」（行動端優先 `navigator.share`、桌機端複製剪貼簿 Toast）；首頁透過 `<Suspense>` 還原完全相同的樂譜與設定並顯示「已載入分享題目（附『開始新題目』按鈕）」橫幅。
- **防重複自動存檔**：`PracticeStudio.tsx` 每次完成新錄音分析核發唯一 UUID `attemptId` 作為 `practice_sessions.id`，於結果頁切換 `Lenient / Moderate / Strict`、`octaveTolerance` 或微調延遲時重用同一 `id` 進行 350ms Debounced `UPSERT`（即 `UPDATE`），絕不重複新增假紀錄。
- **練習歷程與弱項診斷（`statsCalculator.ts` + `/history`）**：依使用者本地日曆日期計算 `currentStreak / bestStreak`（避免 UTC 跨日誤判），提供總題數、平均分、最高分、純 SVG 近期分數趨勢折線圖、帶正負號音準（偏高／偏低）與起音（搶拍／拖拍）及五維度弱項診斷，每筆支援「重練同一題」。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack，`cacheComponents: true`、`partialPrefetching: true`）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`pitchy 4.1.0`、`Zustand 5.1.1`、`@supabase/supabase-js`、`@supabase/ssr`、`Vitest 5.1.2`。

### 2.1 檔案架構與職責邊界

| 層級 | 檔案路徑（實際行數） | 核心職責與邊界 |
| :--- | :--- | :--- |
| **純型別契約** | `src/engine/types.ts` (263) | 樂譜、播放與混音純 TS 型別與時值常數，**禁止引入 UI / VexFlow / Tone.js**。 |
| | `src/engine/assessmentTypes.ts` (252) | 視唱評分型別、`STRICTNESS_PRESETS`、`computeOnsetToleranceSec`、`resolveAssessmentConfig`（純 TS）。 |
| **樂理、出題與排版引擎** | `src/engine/prng.ts` (104) | Mulberry32 PRNG、`hashStringToSeed`、`normalizeSeed`（純非負整數字串直接轉無號整數）。 |
| | `src/engine/musicTheory.ts` (1,496) | 15 調號（30 大小調）與重升導音、14 拍號規格、`getMainBeatUnitsInMeasure`、`getMetronomePattern`、`getCountInMeasures`、`DIFFICULTY_SPECS`、`buildTunerHintPlan`、`getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` (663) | Level 1～8 × 14 拍號合法節奏積木庫（含 5/4、5/8、7/8 拍群動態拼裝）。 |
| | `src/engine/generator.ts` (1,378) | `generateScore(config)`：級進／大跳解決、隱含和聲、8 級鋼琴左手、SATB 無交叉對位與拍數校驗。 |
| | `src/engine/smoothTrack.ts` (127) | 單行平順游標 PCHIP 樣條軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`。 |
| | `src/engine/scoreTimeline.ts` (146) | 樂譜線性時間軸：`unitsToSeconds`、`resolveTargetVoiceId`、`buildScoreTimeline`、`scoreToExpectedNotes`。 |
| | `src/engine/pianoRollAlignment.ts` (251) | 純函式逐小節分段線性對齊：`buildAlignedMeasureSegments`、`alignedTimeToX`、`alignedXToTime`、`formatNoteAssessmentTooltip`。 |
| | `src/engine/mobileLayout.ts` (158) | 純函式行動端響應式每行小節數與 Canvas 安全上限：`resolveResponsiveMultilineLayout`、`clampSingleLineMeasureWidths`、`computeSafeCanvasBackingSize`。 |
| **評分、分享與統計引擎** | `src/engine/latencyAlignment.ts` (342) | 純函式全域延遲校正與抗毛刺：`estimateGlobalLatency`、`filterShortVoicedGlitches`、`computeSignedPitchErrorCents`。 |
| | `src/engine/assessmentEngine.ts` (309) | 純函式五維度評分核心：`assessPerformance`（零 DOM／React／Web Audio 依賴）。 |
| | `src/engine/shareCodec.ts` (628) | 純函式 `ExerciseConfigSnapshot` 清理、`encodeShareParams`、`buildShareUrl`、`decodeShareParams`、`buildShareParamsFromScore`、`buildShareParamsFromRecord`。 |
| | `src/engine/statsCalculator.ts` (491) | 純函式 `summarizeAssessmentMetrics`、`toLocalDateKey`、`diffCalendarDays`、`calculateStreaks`、`calculatePracticeStats`。 |
| **音訊、音色與錄音引擎** | `src/engine/soundfontConfig.ts` (150) | `NEXT_PUBLIC_SOUNDFONT_BASE_URL` 解析與樂器取樣清單。 |
| | `src/engine/audioPlayer.ts` (1,114) | `ScoreAudioPlayer` 單例：同步 `unlockAudioSync()`、按需載入 `Tone.Sampler`（回退 `PolySynth`）、主 `Transport` 排程、獨立 `Tone.Clock` 節拍器、錄音時序回呼與 SATB 混音。 |
| | `src/engine/recorder.ts` (700) | `SightSingingRecorder`、`sliceCapturedPcmChunks`、`detectInAppBrowser`、`isSecureMicrophoneContext`、`classifyMicrophoneError`。 |
| | `src/engine/recordingPlayback.ts` (271) | `RecordingPlaybackController`：獨立原生 `AudioContext` 錄音回放（自動套用 `-estimatedLatencySec`）。 |
| | `src/engine/pitchDetection.ts` (229) | 純函式離線音高偵測：`analyzePitchFrames`、`applyMedianPitchFilter`、`hzToMidi`、`midiToNoteName`。 |
| **Worker、Hooks 與 Store** | `src/workers/pitchWorker.ts` (71) | 離線音高萃取 Web Worker。 |
| | `src/hooks/useWakeLock.ts` (187) | Screen Wake Lock Hook 與 `ScreenWakeLockController`。 |
| | `src/store/usePracticeStore.ts` (926) | Zustand 全域 Store：`view`（`'home' \| 'wizard' \| 'studio'`）、抽題池、BPM 與 `localRecentExercises` 持久化、`assessmentStrictness`、`octaveTolerance`、`sharedScoreBanner`、`loadExerciseFromParams`、`applySavedPreset`。 |
| **Supabase 與驗證層** | `supabase/migrations/001_init.sql` (85) | `practice_sessions` 與 `saved_presets` 建表、索引與強制 RLS 策略。 |
| | `src/proxy.ts` (15) | Next.js 16 Proxy 入口（取代已棄用之 `middleware.ts`），呼叫 `updateSession`。 |
| | `src/lib/supabase/{config,client,server,middleware,practiceRepo}.ts` (25 / 22 / 29 / 40 / 169) | 環境變數守衛、瀏覽器／伺服器端 Client、Session Cookie 刷新與 DB Repository（`upsertPracticeSession`、`listPracticeSessions`、`deletePracticeSession`、`listSavedPresets`、`createSavedPreset`、`deleteSavedPreset`）。 |
| | `src/app/auth/callback/route.ts` (40) | PKCE `exchangeCodeForSession` 與站內安全重導 Route Handler。 |
| **渲染層與 UI 元件** | `src/components/ScoreRenderer.tsx` (1,907) | **唯一負責 VexFlow 主譜面渲染**：`multiline / singleline` 雙模式、`Effect E` 評分著色與紅叉 ✕、60fps rAF 游標、桌機浮動＋手機底部診斷條與試聽。 |
| | `src/components/PitchPianoRoll.tsx` (795)、`AssessmentPianoRollView.tsx` (346) | Canvas 音高曲線（含 DPR／面積硬上限）與「單行五線譜＋Piano Roll」同步捲動雙視圖。 |
| | `src/components/HomeDashboard.tsx` (791) | 首頁主控台：頂部固定導覽列、左側「視奏練習」選單、右側「最近練習 / 已儲存」雙分頁與「開始練習」按鈕。 |
| | `src/components/ConfigWizard.tsx` (1,167)、`LevelPreviewPanel.tsx` (340)、`SavedPresetsBar.tsx` (311) | 五步驟設定精靈（按鈕置於標題列右側）、步驟 2 VexFlow 預覽與步驟 5 常用設定組列。 |
| | `src/components/PracticeStudio.tsx` (1,564)、`PracticeToolbar.tsx` (1,825)、`AssessmentSummaryPanel.tsx` (493)、`AssessmentProgressModal.tsx` (224)、`ChallengeBanner.tsx` (248) | 練習主容器（含 `attemptId` 防重複自動存檔與分享橫幅）、三斷點 RWD 雙複合下拉工具列、結果總覽面板、三階段分析彈窗與挑戰倒數條。 |
| | `src/components/AuthProvider.tsx` (115)、`AuthModal.tsx` (291)、`AccountMenu.tsx` (207)、`HistoryDashboard.tsx` (705)、`TunerIcons.tsx` (301)、`ServiceWorkerRegistrar.tsx` (52) | 全站認證 Context、登入彈窗、右上角固定名稱＋頭貼／訪客空頭像、`/history` 純 SVG 折線圖與弱項診斷、客製向量圖示與 SW 註冊。 |
| **App 路由與部署** | `src/app/{layout,page,manifest}.tsx/.ts`、`src/app/history/page.tsx`、`public/sw.js`、`next.config.ts`、`.env.example`、`docs/DEPLOY.md` | PWA metadata／獨立 `viewport`、`<Suspense>` 分享參數水合、`/history` 頁面、白名單 SW、快取標頭與 Vercel＋Supabase＋R2 部署指南。 |
| **測試套件** | `src/engine/__tests__/*` (12 檔)、`src/store/__tests__/usePracticeStore.test.ts` | **13 檔共 75 項測試**（含 50,400 份樂譜窮舉、評分、逐小節對齊、行動端安全上限、`shareCodec` 含數值 Seed 重現、`statsCalculator` 跨時區連續天數與弱項診斷）。 |

### 2.2 核心 TypeScript 型別一覽
- **`src/engine/types.ts`**：`UNITS_PER_QUARTER = 12`、`DURATION_UNITS`、`InstrumentId`、`VocalPartId`、`DifficultyLevel`、`TimeSignatureId`、`KeySignatureId`、`ModeId`、`MeasureCount`、`ClefType`、`TenorClefChoice`、`AccidentalType`、`HarmonyDegree`、`VoiceId`、`DurationCode`、`Pitch`、`ScoreEvent`、`MeasureVoice`、`ScoreMeasure`、`ScoreConfig`、`GeneratedScore`、`DifficultySpec`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **`src/engine/assessmentTypes.ts` / `latencyAlignment.ts` / `scoreTimeline.ts` / `pianoRollAlignment.ts` / `mobileLayout.ts`**：`PitchPoint`、`AssessmentStrictness`、`AssessmentVerdict`、`TimingStatus`、`PitchStatus`、`StrictnessPresetSpec`、`AssessmentOptions`、`NoteAssessment`、`AssessmentCounts`、`AssessmentResult`、`VoicedSegment`、`ExpectedNote`、`ScoreTimeline`、`MeasureBound`、`AlignedMeasureSegment`、`NoteDiagnosticSummary`、`ResponsiveMultilineLayout`、`SafeCanvasBackingSize`。
- **`src/engine/shareCodec.ts` / `statsCalculator.ts`**：`ExerciseConfigSnapshot`、`WizardPoolSnapshot`、`ShareableExerciseParams`、`DecodedShareResult`、`PracticeSessionMode`、`PracticeSessionRecord`、`SavedPresetRecord`、`AssessmentMetricSummary`、`ScoreTrendPoint`、`DiagnosticCategory`、`WeaknessDiagnostic`、`PracticeStatsSummary`。
- **Store 與 UI 介面**：`AppView`（`'home' | 'wizard' | 'studio'`）、`WizardStep`、`LocalRecentExercise`、`AssessmentFlowState`、`AssessmentAnalysisStage`、`AssessmentResultViewMode`、`CloudSyncState`、`AuthContextValue`。

---

## 3. 關鍵技術決策與防雷紀錄（請務必詳閱）

> ⚠️ 以下機制皆為實戰踩坑後定案的核心保護，**標記「不可隨意重構」的段落切勿在未完整重測下簡化或改寫**。

### 3.1 `normalizeSeed` 數字與純數字字串一致化（`src/engine/prng.ts`）— ⚠️ 不可隨意重構
- **根因**：Store 生成樂譜時傳入 `number` seed（如 `1584603502`），經分享連結（`?s=1584603502`）、複製 Seed 貼入輸入框或資料庫讀取後變成 `string`。先前 `normalizeSeed` 對所有字串一律跑 FNV-1a 雜湊，導致同一組數字的 `number` 與 `string` 產出完全不同的樂譜。
- **防線設計**：`normalizeSeed` 先檢查純非負整數字串 `/^\d+$/` 且 `<= 0xffffffff`，直接轉為 `(parsed >>> 0) || 1`；僅非純數字文字（如 `"my-seed"`）才走 FNV-1a 雜湊。確保 `normalizeSeed(n) === normalizeSeed(String(n))`，分享連結、歷史重練與手動輸入 Seed 100% 重現相同譜面。

### 3.2 評分自動存檔防重複寫入（`src/components/PracticeStudio.tsx`、`practiceRepo.ts`）— ⚠️ 不可隨意重構
- **防線設計**：僅在 `pitchWorker` 回傳 `result` 完成一次新錄音分析時核發唯一 UUID v4 `activeAttemptIdRef.current`，並作為 `practice_sessions.id` 主鍵執行 `UPSERT (onConflict: 'id')`。於結果頁切換 `Lenient / Moderate / Strict`、`octaveTolerance` 或微調 `manualLatencyMs` 時重用同一個 `attemptId`，經 350ms Debounce ＋ `lastSyncedSignatureRef` 簽章去重 ＋ `cloudSaveSeqRef` 序號鎖更新同一筆紀錄，同時防範 React 19 StrictMode 雙重 Effect 與連點滑桿產生重複假紀錄。
- **資料輕量化鐵律**：只存 `seed`、`exercise_config` JSONB 與評分摘要（含帶正負號 `avg_pitch_error_cents` 與 `avg_onset_delta_ms`），單筆 < 1 KB，嚴禁寫入 PCM／音檔或逐音明細陣列。

### 3.3 Next.js 16 `proxy.ts`、`cacheComponents: true` 與 Guest-First 邊界 — ⚠️ 不可隨意重構
- **Proxy 取代 Middleware**：Next.js 16.5.3 已棄用 `middleware.ts`，改以 `src/proxy.ts`（匯出 `proxy(request)`）刷新 Supabase Session Cookie；未設定環境變數時直接回傳 `NextResponse.next()`。
- **`cacheComponents: true` 與 `<Suspense>`**：不可在 `RootLayout` 頂層 `await cookies()`（會阻斷靜態殼預渲染）；認證狀態改由 Client `AuthProvider` 訂閱，首頁讀取 `useSearchParams()` 的 `ShareUrlHydrator` 與 `/history` 均置於 `<Suspense>` 邊界內，確保零環境變數下 `npm run build` 靜態預渲染零錯誤。
- **本地日曆連續天數（`statsCalculator.ts`）**：`toLocalDateKey` 嚴格使用使用者本地時區（或指定 `timeZone`）分組，再以 `Date.UTC` 相減計算 `diffCalendarDays`，避免 UTC 跨日導致台灣晚間練習算錯天數，且免疫 DST 偏差。

### 3.4 Tone.js 15 原生錄音管線衝突與預備拍第 1 拍雙響防雷（`recorder.ts`、`audioPlayer.ts`）— ⚠️ 不可隨意重構
- **原生 `AudioContext` 隔離**：Tone.js 15 底層 `rawContext` 為 `standardized-audio-context` 封裝而非原生 `window.AudioContext`。`recorder.ts` 檢測不符時自動建立獨立原生 `AudioContext` 載入 Blob URL `AudioWorkletNode`，並於 `markScoreStart()` 暖機後即時量測雙時鐘偏移 `audioContext.currentTime - referenceClock.currentTime`；`onScoreEndAudioTime` 提前約 100ms 觸發，必待 `onComplete()` 抵達真實結尾才呼叫 `recorder.stop(naturalEndAudioTimeRef)`；僅 `ownsAudioContext === true` 時才 `close()`。
- **預備拍第 1 拍雙響三重防線**：`resetTransportAndDraw()` 絕不對已停止 `Transport` 重複 `stop()`、不傳未來時間、不覆寫 `ticks = 0`；先重置再取遞增 `startTime = nextSafeAudioTime(0.06)`；全部排程皆經 `scheduleGuarded`（`sessionId` 世代鎖 ＋ `time >= startTime - 0.005` 下限鎖 ＋ `fired` 單次鎖）。

### 3.5 跨小節 60fps 平順游標與 VexFlow 4 進階記譜防雷（`ScoreRenderer.tsx`、`smoothTrack.ts`）— ⚠️ 不可隨意重構
- `buildRowSmoothTrack` 以 PCHIP 單調三次樣條串聯整行小節音符 X 座標，`getContinuousGlobalUnit()` 以 `Tone.immediate()` 消除 `lookAhead` 超前，`Effect C` 60fps `rAF` 直接更新 SVG `transform`（零 React 重繪）並以 `smoothXRef` 防倒退。
- 男高音 `treble_8vb` 記譜須設 `octave_shift: -1`，**唯休止符 `octave_shift` 必為 `0`**；評分著色與紅叉 ✕ 由獨立 `Effect E` 直接操作 SVG，絕不併入主繪製 Effect 依賴陣列；Windows 禁用高位 Unicode 音樂字型。

### 3.6 評分延遲符號約定、連唱起音、單行 Piano Roll 對齊與 PCM 副本（Sprint 2～3）— ⚠️ 不可隨意重構
- **延遲符號約定**：`estimatedLatencySec > 0` 代表錄音晚於樂譜，對齊一律為 `alignedTime = rawTime - estimatedLatencySec`；`PitchPianoRoll` 繪製與互動同步套用 `-(estimatedLatencySec)`，切勿反號。
- **抗毛刺與連唱**：`filterShortVoicedGlitches` 以 `durationSec + 1e-6 < minVoicedSegmentSec` 保護 60ms 邊界；`detectNoteOnsetSec` 搜尋左界不跨前音中點，連唱改偵測連續 2 幀音高轉折。
- **Transferable PCM 副本**：`worker.postMessage(req, [recorded.pcm.buffer])` 會 detach buffer，必先複製獨立 `Float32Array` 供 `RecordingPlaybackController` 重播，並於退出／換題時由 `releaseAssessmentAudioResources()` 統一釋放。
- **非等寬小節分段映射（`pianoRollAlignment.ts`）**：`ScoreRenderer (singleline)` 固定 `scale = 1`，與 `AssessmentPianoRollView` 共用同一 `x = 0` 原點與水平捲動容器。

### 3.7 行動端同步解鎖、Wake Lock、Canvas 硬上限與 SW 白名單（Sprint 4）— ⚠️ 不可隨意放寬
- **同步手勢喚醒音訊**：所有播放／錄音／給起音／試聽／回放按鈕皆於點擊同步堆疊最前端呼叫 `unlockAudioSync()` / `unlockSync()`；外部 Soundfont 必先檢查 `resolveInstrumentSampleConfig(instrument)` 再觸碰 `Tone.Sampler`。
- **Canvas 防全白上限**：`computeSafeCanvasBackingSize` 鎖定 `DPR <= 2`、單邊 `<= 8192px`、總面積 `<= 12,000,000 px²`，搭配單行總寬 `<= 5600 CSS px`；`multiline` 掛載後之 `ResizeObserver` 統一 150ms 防抖且差值 `> 8px` 才重繪；滑鼠懸停僅接受 `pointerType === 'mouse'`。
- **Service Worker 嚴格放行（`public/sw.js`）**：僅於 `production` 註冊，嚴格放行 `worker`/`sharedworker`、`*worker*`、`blob:`、音訊串流／Range／音檔副檔名、非同源（R2）、`/api/*`、`/auth/*` 與 `/history`；`/sw.js` 強制 `no-cache`。
- **RWD 工具列與 React 19 / PowerShell 規範**：`PracticeToolbar.tsx` 左段與中段保留 `sm:order-none`；`PracticeStudio.tsx` 的 `status-banner-slot` 固定 `h-[48px]`；避免在 `useEffect` 同步呼叫 `setState`（防 React 19 `react-hooks/set-state-in-effect`）；Windows PowerShell 5.1 禁 `&&` / `||`，改用 `;` 檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **雲端環境待實際配置**：
   - Supabase（執行 `supabase/migrations/001_init.sql`、設定 Redirect URL 與 `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`）與 Cloudflare R2 外部取樣檔（`NEXT_PUBLIC_SOUNDFONT_BASE_URL`）程式碼皆已就緒（詳見 `docs/DEPLOY.md`），尚未填入金鑰前系統以 Guest-First 訪客模式＋內建合成音色完整運行。
2. **裝置硬體延遲基準尚未跨次持久化**：
   - `assessmentStrictness` 與 `octaveTolerance` 已抽入 `usePracticeStore` 並支援分享與常用設定組；自動偵測出的裝置硬體延遲基準後續可存入 `localStorage`（「記住本裝置延遲基準」）。
3. **ESLint 既有規則衝突（僅限舊有 `ScoreRenderer.tsx`）**：
   - Sprint 1～5 所有新增與修改檔案皆為 **0 ESLint errors, 0 warnings**。
   - 既有 `src/components/ScoreRenderer.tsx` 仍保留 10 個 React Compiler lint error（源自受保護的 60fps 平順游標 `smoothXRef`、`onMeasureBoundsChangeRef` 與 `Effect A / E`，0 warnings）。
4. **核心 UI 元件單檔體積偏大**：
   - `ScoreRenderer.tsx`（1,907 行）、`PracticeToolbar.tsx`（1,825 行）、`PracticeStudio.tsx`（1,564 行）與 `ConfigWizard.tsx`（1,167 行）體積偏大，後續迭代可逐步拆出 custom hooks（如 `useAutoAssessment`）。
5. **分支狀態與自動化 E2E 測試**：
   - 最新 Sprint 5 與 UI 改版 Commit（`ec5ee1b` ～ `7c3b46a`）目前皆提交於 `dev` 分支，尚未合併至 `main`。
   - 75 項 Vitest 測試已涵蓋全部純函式引擎、WakeLock 狀態機、行動端排版、分享編解碼、統計診斷與 Store，但尚未建立 Playwright 瀏覽器 E2E 測試。
6. **其他待規劃功能**：
   - 首頁左側邊欄目前僅實作「視奏練習」，其餘進階模組（如作業、練習日誌、任務、付費牆、Android TWA 封裝與品牌正式 PWA 圖示替換）留待後續迭代。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉壓力測試（13 檔案、75 項測試，含 50,400 份樂譜窮舉）
npm test

# 4. 單獨執行 Sprint 5 分享編解碼、統計診斷與 Store 測試
npx vitest run src/engine/__tests__/shareCodec.test.ts src/engine/__tests__/statsCalculator.test.ts src/store/__tests__/usePracticeStore.test.ts

# 5. 開發中持續監聽測試
npm run test:watch

# 6. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 7. ESLint 檢查與正式環境建置驗證（build 會預渲染 /、/history 與 /manifest.webmanifest，需網路下載 Google Fonts）
npm run lint
npm run build
```
