# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據專案硬碟上實際存在的程式碼與開發紀錄整理（最新 Commit：`b66d2c9`，分支 `main`，與 `dev` 同步），協助下一位接手的開發者或 AI 快速掌握系統現況、架構邊界、防雷機制、已知技術債與驗證指令。

---

## 1. 目前進度與已完成功能

核心演算法引擎、VexFlow 4 五線譜渲染、Tone.js 音訊與節拍同步、五步驟設定精靈、RWD 練習工作台、**Sprint 1 視唱同步錄音管線＋Web Worker 離線音高萃取**、**Sprint 2 全域延遲校正＋五維度視唱評分引擎**、**Sprint 3 Auto-Assessment 自動視唱評分完整 UX 閉環**、**Sprint 4 行動端實機打磨、PWA 基礎建設與雲端部署準備**，以及 **Sprint 5 Supabase 選配式帳號驗證、雲端練習歷程與弱項診斷儀表板、常用設定組與基於 `seed` 之題目分享功能**皆已實作完成。付費牆與原生 Android（TWA）打包留待後續階段。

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
- **一般播放與快捷鍵零破壞**：保留 `Space`（播放／停止；錄音中按下視同提前停止錄音並分析）、`T`（給起音）、`N`（下一題）、點擊五線譜非休止音符試聽音高、固定高度狀態橫幅預留區（`h-[48px]`，0px 垂直跳動）、1～2 小節預備拍、複拍子與 5/8・7/8 細分節拍器開關、60fps 平順游標、五線譜無捲軸縮放（`50%～200%`）、第 2 小節起小節號、消失小節與和聲級數。

### 1.4 視唱同步錄音管線與 Web Worker 離線音高萃取（Sprint 1）
- **同步錄音管線（`src/engine/recorder.ts`）**：`getUserMedia` 強制關閉 `echoCancellation / autoGainControl / noiseSuppression`，以 Blob URL `AudioWorkletNode`（含 `ScriptProcessorNode` 備援）收集單聲道 `Float32Array` PCM、即時 RMS 音量與精確時間戳；於預備拍結束進入第 1 拍瞬間透過 `onScoreStartAudioTime` 記錄基準時間戳並於結尾精準裁切對齊 `t = 0.000s`。
- **離線音高萃取 Web Worker（`src/engine/pitchDetection.ts` ＋ `src/workers/pitchWorker.ts`）**：以 Transferable 零拷貝傳輸 PCM，即時回報 `0% ~ 100%` 進度；採 `pitchy`（MPM、`20ms` hop、`2048` 視窗、RMS `0.015`、Clarity `0.82`、`65Hz ~ 1400Hz` ＋ 5 幀中位數濾波與孤立單點清除）輸出 `PitchFrame[]`。
- **樂譜時間軸轉換器（`src/engine/scoreTimeline.ts`）**：共用 `getTransportQuarterBpm` 將 `GeneratedScore` 與當前 BPM 轉為 `ExpectedNote[]` 與小節線秒數，支援單聲部、鋼琴右手主旋律與 SATB 聚焦聲部。

### 1.5 全域延遲校正與五維度視唱評分引擎（Sprint 2）
- **三組嚴格度預設（`src/engine/assessmentTypes.ts`）**：`lenient`（≤45¢ / 45~70¢ / >70¢、`max(180ms, 1/6 拍)` 上限 320ms）、`moderate`（≤35¢ / 35~60¢ / >60¢、`max(120ms, 1/8 拍)` 上限 240ms）、`strict`（≤25¢ / 25~50¢ / >50¢、`max(80ms, 1/12 拍)` 上限 160ms）；預設 `minVoicedRatio = 0.25`、`minVoicedSegmentSec = 0.06`、`octaveTolerance = true`。
- **全域延遲校正（`src/engine/latencyAlignment.ts`）**：純函式 `estimateGlobalLatency` 於 `[-0.10s, +0.35s]` 進行 20ms 粗搜 ＋ ±25ms 內 5ms 細搜；含 `filterShortVoicedGlitches`（清除 `< 60ms` 節拍器漏音毛刺）與 `computeSignedPitchErrorCents`。
- **核心評分引擎（`src/engine/assessmentEngine.ts`）**：純函式 `assessPerformance`（零 DOM／React／Web Audio 依賴）— 抗毛刺過濾 → 全域延遲對齊 → 穩定段取樣（捨棄前 15% 與後 10% 取中位數）→ 獨立起音與連唱（legato）轉折偵測 → 嚴格依序判定 `missing → wrong → intonation_error → early_or_late → correct`，輸出 `scorePercent`（0~100）與五維度統計。

### 1.6 Auto-Assessment 自動視唱評分完整 UX 閉環（Sprint 3）
- **完整評分流程狀態機（`PracticeStudio.tsx` + `PracticeToolbar.tsx`）**：`idle → ready → count_in → recording → analyzing → results`，含首次耳機提示（`localStorage`）、錄音防呆（靜音節拍器／示範音高）、8 格即時 RMS VU Meter、錄音中鎖定 BPM、三階段分析進度彈窗（支援 `Esc` 取消並忽略過期 Worker 訊息）。
- **結果頁與雙視圖**：五線譜著色與 SVG 紅叉 ✕（獨立 `Effect E` 毫秒級更新零重建）、結果總覽面板（即時純函式切換嚴格度／八度等效／折疊延遲校正微調）、獨立原生 `AudioContext` 錄音回放（僅人聲／人聲＋標準音高對照，自動套用 `-estimatedLatencySec`）、以及「標準五線譜 ⇄ 單行五線譜＋逐小節對齊 Piano Roll（共用單一水平捲軸＋Sticky Y 軸＋貫穿紅游標）」切換與完整資源釋放。

### 1.7 行動端實機打磨、PWA 基礎建設與雲端部署準備（Sprint 4）
- **螢幕常亮與音訊同步解鎖**：
  - `src/hooks/useWakeLock.ts`（Screen Wake Lock API ＋ `visibilitychange` 回前景自動重鎖 ＋ 不支援靜默降級），於播放預備拍、一般練習播放、獨立節拍器、挑戰倒數、視唱錄音與錄音回放期間自動防休眠。
  - `ScoreAudioPlayer.unlockAudioSync()` 與 `RecordingPlaybackController.unlockSync()` 於所有播放／錄音／給起音／試聽／回放按鈕的點擊事件同步堆疊最前端立即呼叫 `Tone.start()` 與 `AudioContext.resume()`。
  - 強化 `src/engine/recorder.ts` 錯誤分類：明確區分 `IN_APP_BROWSER`（偵測 LINE / Instagram / Facebook / Threads / WeChat / TikTok 內建 WebView 並提示改用 Chrome 或 Safari）、`INSECURE_CONTEXT`（非 HTTPS 環境）、`PERMISSION_DENIED`（提示從網址列鎖頭重開）、`NO_MICROPHONE` 與 `DEVICE_IN_USE`，並於 `PracticeStudio.tsx` 準備區提前警示。
- **行動端響應式排版、觸控診斷與 Canvas 保護**：
  - `src/engine/mobileLayout.ts` ＋ `ScoreRenderer.tsx`：`multiline` 依容器寬度動態決定每行小節數（`< 640px` 手機直向顯示每行 2 小節、`>= 640px` 平板／桌機顯示每行 4 小節），搭配 150ms 防抖 `ResizeObserver` 與 `orientationchange` 防旋轉螢幕無限重繪。
  - 單音診斷 Tooltip 以 `pointerType === 'mouse'` 隔離滑鼠懸停與觸控點擊釘選；手機（`< sm`）點擊已評分音符於視口底部彈出防裁切診斷條（支援 `safe-area-inset-bottom`），點擊空白處或 `Esc` 關閉；`PitchPianoRoll` 亦支援點擊檢視時間點診斷。
  - `PitchPianoRoll.tsx` 以 `computeSafeCanvasBackingSize` 鎖定 `devicePixelRatio <= 2`、單邊 `<= 8192px` 與總面積 `<= 12,000,000 px²`，搭配 `clampSingleLineMeasureWidths`（單行 `<= 5600 CSS px`）保護 16 小節高解析度手機畫布不變全白；`AssessmentPianoRollView.tsx` 水平捲動區加上 `touch-pan-x`、`overscroll-x-contain` 與 `[-webkit-overflow-scrolling:touch]`。
- **音色資源外部化、PWA 與部署設定**：
  - `src/engine/soundfontConfig.ts` 統一讀取 `NEXT_PUBLIC_SOUNDFONT_BASE_URL`（未設定回退內建 `Tone.PolySynth` 零請求）；設定後 `ScoreAudioPlayer` 按當前樂器按需載入（Lazy Load）`Tone.Sampler`，載入中或失敗無縫回退合成音色。
  - `next.config.ts` 新增長效 `Cache-Control: public, max-age=31536000, immutable`（`/icons/*`、`/soundfonts/*`、`.mp3/.ogg/.wav/.m4a/.flac`）、全站安全標頭，以及 `/sw.js` 強制 `no-cache, no-store, must-revalidate`。
  - 建立 `src/app/manifest.ts`（`/manifest.webmanifest`）、`public/icons/` 全套圖示（含透明背景置中單色原檔 `icon-monochrome.svg`、`icon.svg`、`192/512` 標準與 `maskable` PNG、`apple-touch-icon.png`）、`src/app/layout.tsx` 獨立 `viewport` 與 PWA metadata、`src/components/ServiceWorkerRegistrar.tsx`、`public/sw.js`（僅快取 App Shell，嚴格跳過 Worker／音訊串流／API／`/auth/*`／`/history`）、`.env.example` 與 `docs/DEPLOY.md`。

### 1.8 Supabase 選配式帳號、雲端練習歷程、常用設定組與題目分享（Sprint 5）
- **Guest-First Supabase 基礎設施與嚴格 RLS**：
  - `supabase/migrations/001_init.sql` 定義 `practice_sessions`（僅存 `seed`、`exercise_config` JSONB 與評分摘要，單筆 < 1 KB，絕不存錄音或樂譜圖片）與 `saved_presets`，兩張表強制啟用 Row Level Security (`auth.uid() = user_id`)。
  - `src/lib/supabase/{config,client,server,middleware,practiceRepo}.ts` 與 Next.js 16 `src/proxy.ts`（取代舊版 `middleware.ts`）：環境變數未設定時安全回傳 `null`／直接放行，訪客可 100% 正常使用全部功能。
- **輕量帳號認證流程（`AuthProvider` / `AuthModal` / `AccountMenu` / `/auth/callback`）**：
  - 支援 **Google OAuth** 與 **Email Magic Link**；`/auth/callback/route.ts` 處理 PKCE `exchangeCodeForSession` 並以站內路徑白名單防護 Open Redirect 導回原頁面。
- **基於 `seed` 之題目分享功能（`src/engine/shareCodec.ts`）**：
  - 純函式 URL Query 編解碼器（嚴格白名單驗證與非法參數安全降級）；工具列與評分結果頁提供「分享這題」（行動端優先 `navigator.share`、桌機端複製網址並顯示 Toast）；首頁透過 `<Suspense>` 還原設定與樂譜並顯示「已載入分享題目（附『開始新題目』按鈕）」輕量橫幅。
- **防重複自動存檔與常用設定組**：
  - `PracticeStudio.tsx` 於每次完成新錄音分析時核發唯一 UUID `attemptId` 作為 `practice_sessions.id`，結果頁切換 `Lenient / Moderate / Strict`、`octaveTolerance` 或微調延遲時重用同一 `id` 執行 Debounced `UPSERT`（即 `UPDATE`），絕不產生重複假紀錄。
  - `SavedPresetsBar.tsx` 內嵌於設定精靈，已登入使用者可將偏好命名儲存、一鍵套用與刪除。
- **練習歷程與個人弱項診斷儀表板（`src/engine/statsCalculator.ts` + `/history`）**：
  - 依使用者本地日曆日期計算 `currentStreak` / `bestStreak`（避免 UTC 跨日誤判），提供總題數、平均分、純 SVG 近期分數趨勢折線圖、帶正負號音準（偏高／偏低）與起音（搶拍／拖拍）及五維度弱項診斷，每筆紀錄皆支援「重練同一題」。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack，`cacheComponents: true`、`partialPrefetching: true`）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`pitchy 4.1.0`、`Zustand 5.1.1`、`Vitest 5.1.2`。

### 2.1 檔案架構與職責邊界

| 層級 | 檔案路徑 | 核心職責與邊界 |
| :--- | :--- | :--- |
| **型別契約** | `src/engine/types.ts` (263 行) | 樂譜與播放純 TypeScript 型別與時值常數，**禁止引入任何 UI / VexFlow / Tone.js 依賴**。 |
| | `src/engine/assessmentTypes.ts` (252 行) | 視唱評分型別契約、`STRICTNESS_PRESETS`、`computeOnsetToleranceSec`、`resolveAssessmentConfig`（純 TS，無 DOM／React 依賴）。 |
| **樂理、對齊與排版引擎** | `src/engine/prng.ts` (95 行) | Mulberry32 PRNG、`normalizeSeed`。 |
| | `src/engine/musicTheory.ts` (1,496 行) | 15 調號（30 大小調）與重升導音、14 拍號規格（`tempoBeatUnits` / `isCompound` / `isIrregularEighth`）、`getMainBeatUnitsInMeasure`、`getMetronomePattern`、`getCountInMeasures`、`supportsMetronomeSubdivision`、`DIFFICULTY_SPECS`、`buildTunerHintPlan`、`getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` (663 行) | Level 1～8 × 14 種拍號合法節奏積木庫（支援 5/4、5/8、7/8 依 `beatGrouping` 動態拼裝）。 |
| | `src/engine/generator.ts` (1,378 行) | 演算法生成器 `generateScore(config)`：旋律級進／跳進解決、隱含和聲進行、8 級鋼琴左手、SATB 無交叉對位、男高音雙譜號與嚴格拍數校驗。 |
| | `src/engine/smoothTrack.ts` (127 行) | 單行平順游標軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`（PCHIP 單調三次 Hermite 樣條）。 |
| | `src/engine/scoreTimeline.ts` (146 行) | 樂譜線性時間軸轉換：`unitsToSeconds`、`resolveTargetVoiceId`、`buildScoreTimeline`、`scoreToExpectedNotes`。 |
| | `src/engine/pianoRollAlignment.ts` (251 行) | 純函式逐小節分段線性對齊映射：`buildAlignedMeasureSegments`、`alignedTimeToX`、`alignedXToTime` 與單音診斷格式化 `formatNoteAssessmentTooltip`（零 DOM 依賴）。 |
| | `src/engine/mobileLayout.ts` (158 行) | 純函式行動端排版與 Canvas 記憶體保護：`resolveResponsiveMultilineLayout`、`clampSingleLineMeasureWidths`、`computeSafeCanvasBackingSize`（零 DOM 依賴）。 |
| **音訊、音色與錄音引擎** | `src/engine/soundfontConfig.ts` (150 行) | 外部音色環境變數解析（`NEXT_PUBLIC_SOUNDFONT_BASE_URL`）與各樂器取樣清單 `SOUNDFONT_INSTRUMENT_MANIFESTS`、`resolveSoundfontBaseUrl`、`resolveInstrumentSampleConfig`。 |
| | `src/engine/audioPlayer.ts` (1,114 行) | `ScoreAudioPlayer` 單例（`getScoreAudioPlayer()`）：同步 `unlockAudioSync()`、按樂器按需載入 `Tone.Sampler`（回退 `PolySynth`）、主 `Tone.Transport` 排程、`getTransportQuarterBpm`、`getContinuousGlobalUnit`、`Tone.Draw` 游標、`setRecordingMode`、`setMuteCountInMetronome`、`onScoreStartAudioTime` / `onScoreEndAudioTime`、獨立 `Tone.Clock` 節拍器、`previewSynth` 與 SATB 混音。 |
| | `src/engine/recorder.ts` (700 行) | `SightSingingRecorder`、`sliceCapturedPcmChunks`、`detectInAppBrowser`、`isSecureMicrophoneContext`、`classifyMicrophoneError`、`RAW_VOCAL_AUDIO_CONSTRAINTS`：原生 `AudioContext` 麥克風擷取、雙時鐘偏移量測、即時 RMS、基準時間戳裁切與行動端錯誤分類。 |
| | `src/engine/recordingPlayback.ts` (271 行) | `RecordingPlaybackController`：獨立原生 `AudioContext` 錄音回放管線（含 `unlockSync()`）、套用 `-estimatedLatencySec` 對齊、「僅人聲／人聲＋標準音高對照」、60fps `getCurrentPlayheadSec()` 與 `clearBuffer()` / `dispose()`。 |
| | `src/engine/pitchDetection.ts` (229 行) | 純函式離線音高偵測核心：`analyzePitchFrames`、`applyMedianPitchFilter`、`hzToMidi`、`midiToNoteName`、`selectPitchWindowSize`。 |
| **視唱評分、分享與統計引擎** | `src/engine/latencyAlignment.ts`、`assessmentEngine.ts`、`shareCodec.ts`、`statsCalculator.ts` | 純函式延遲校正、五維度評分、基於 `seed` 之安全 URL 編解碼與 `ExerciseConfigSnapshot`、以及本地時區連續練習天數與弱項診斷引擎（零 DOM／React 依賴）。 |
| **Supabase 與驗證基礎設施** | `supabase/migrations/001_init.sql`、`src/proxy.ts`、`src/lib/supabase/{config,client,server,middleware,practiceRepo}.ts`、`src/app/auth/callback/route.ts` | PostgreSQL Schema 與強制 RLS、Next.js 16 Proxy Session 刷新、Guest-First 瀏覽器／伺服器端 Client、PKCE Auth Callback 與練習紀錄／常用設定組 Repository。 |
| **認證與歷程 UI** | `src/components/{AuthProvider,AuthModal,AccountMenu,SavedPresetsBar,HistoryDashboard}.tsx`、`src/app/history/page.tsx` | 全站選配式認證 Context、Google OAuth + Magic Link 登入彈窗、頂部帳號選單、精靈常用設定組列與 `/history` 純 SVG 折線圖＋弱項診斷儀表板。 |
| **背景執行緒與 Hooks** | `src/workers/pitchWorker.ts` (71 行) | Web Worker 封裝：接收 `{ type: 'analyze', jobId, pcm, sampleRate, options }`，回報 `progress` / `result` / `error`。 |
| | `src/hooks/useWakeLock.ts` (187 行) | Screen Wake Lock Hook 與可獨立測試之 `ScreenWakeLockController`（含 `visibilitychange` 自動重鎖、競態釋放與靜默降級）。 |
| **狀態管理** | `src/store/usePracticeStore.ts` (617 行) | Zustand 全域 Store：精靈步驟、多選拍號／調號抽題池與 Seed 解析、BPM 持久化（`DEFAULT_BPM = 60`、`40..300`）、播放與顯示設定。 |
| **渲染與 UI** | `src/components/ScoreRenderer.tsx` (1,907 行) | **唯一負責 VexFlow 主譜面渲染的元件**：`multiline`（響應式 2/4 小節＋150ms 防抖 `ResizeObserver`）與 `singleline`（輸出 `MeasureBound[]`）雙模式、五維度著色、漏唱紅叉 SVG、桌機浮動＋行動端底部單音診斷條、60fps rAF 游標、`externalPlayheadSec` 錄音回放游標、消失小節與試聽。 |
| | `src/components/PitchPianoRoll.tsx` (795 行) | HTML `<canvas>` 音高與評分檢視器：支援獨立與 `embedded + alignedMeasureBounds` 模式、`DPR <= 2` 與安全面積上限保護、`-estimatedLatencySec` 位移、滑鼠懸停與行動端點擊診斷。 |
| | `src/components/AssessmentPianoRollView.tsx` (346 行) | 單行五線譜＋逐小節對齊 Piano Roll 同步視圖：共用 `touch-pan-x` / `overscroll-x-contain` 單一水平捲動容器、Sticky Y 軸音名欄、統一貫穿紅游標與自動捲動跟隨。 |
| | `src/components/AssessmentProgressModal.tsx` (224 行) | 三階段離線分析進度置中 Modal（`Converting Audio` / `Analyzing Sound` / `Preparing Results` ＋ `Esc` 取消分析）。 |
| | `src/components/AssessmentSummaryPanel.tsx` (436 行) | 結果頁總覽面板：總分、五維度圖例、雙視圖切換、即時純函式重算（嚴格度／八度等效／可折疊延遲校正）、錄音回放、重試同一題與下一題。 |
| | `src/components/PracticeStudio.tsx` (1,385 行) | 練習主容器：整合一般播放、挑戰倒數、`useWakeLock`、同步音訊解鎖、Auto-Assessment 狀態機、內建 WebView／非 HTTPS 警示、PCM 副本管理、純函式即時重算、錄音回放與資源清理。 |
| | `src/components/PracticeToolbar.tsx` (1,549 行) | 三斷點 RWD 工具列、視唱評分開關、錄音監控條（閃爍紅點＋8 格即時 RMS VU Meter＋提前停止／取消）、錄音中 BPM 鎖定、互斥下拉清單與 SATB 混音列。 |
| | `src/components/ChallengeBanner.tsx` (248 行)、`ConfigWizard.tsx` (1,154 行)、`LevelPreviewPanel.tsx` (340 行)、`TunerIcons.tsx` (301 行) | 挑戰倒數與預備拍拍點燈、五步驟設定精靈、步驟 2 VexFlow 預覽與客製向量圖示。 |
| | `src/components/ServiceWorkerRegistrar.tsx` (52 行) | 輕量 SW 註冊元件：僅於正式環境註冊 `/sw.js`，開發環境自動註銷殘留 SW 防干擾 HMR。 |
| **App 入口、PWA 與部署設定** | `src/app/layout.tsx` (63 行)、`page.tsx` (20 行)、`globals.css` (102 行)、`manifest.ts` (53 行) | 獨立 `viewport` 匯出與 PWA metadata、視圖切換、Client `hydrateSavedBpm()`、VexFlow 評分著色 CSS、`/manifest.webmanifest` 動態輸出。 |
| | `public/sw.js` (145 行)、`public/icons/*` (7 檔) | 輕量 App Shell Service Worker（白名單快取、不攔截 Worker／音訊／API）與全套 SVG／PNG／Maskable／Monochrome 圖示。 |
| | `next.config.ts` (84 行)、`.env.example`、`docs/DEPLOY.md` (71 行) | `cacheComponents` / `partialPrefetching`、靜態音訊與圖示長效 `Cache-Control`、`/sw.js` `no-cache`、Vercel 與 Cloudflare R2 CORS／快取部署指南。 |
| **測試套件** | `src/engine/__tests__/{musicTheory,generator,smoothTrack,audioPlayer,scoreTimeline,pitchDetection,recorder,assessmentEngine,pianoRollAlignment,mobileReadiness}.test.ts`、`src/store/__tests__/usePracticeStore.test.ts` | **11 檔共 62 項測試**（含 50,400 份樂譜窮舉壓力測試、合成音高評分、逐小節對齊、WakeLock 狀態機、行動端排版與 16 小節 Canvas 安全上限、R2 按需載入與 WebView／HTTPS 防呆測試）。 |

### 2.2 核心 TypeScript 型別一覽
- **`src/engine/types.ts`**：`UNITS_PER_QUARTER = 12`、`DURATION_UNITS`、`InstrumentId`、`VocalPartId`、`DifficultyLevel`、`TimeSignatureId`、`KeySignatureId`、`ModeId`、`MeasureCount`、`ClefType`（`'treble' | 'bass' | 'treble_8vb'`）、`TenorClefChoice`、`AccidentalType`、`HarmonyDegree`、`VoiceId`、`DurationCode`、`Pitch`、`ScoreEvent`、`MeasureVoice`、`ScoreMeasure`、`ScoreConfig`、`GeneratedScore`、`DifficultySpec`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **`src/engine/audioPlayer.ts` / `soundfontConfig.ts` / `smoothTrack.ts` / `scoreTimeline.ts`**：`PlaybackStatus`、`PlaybackCursor`、`AudioPlaybackOptions`、`AudioPlaybackCallbacks`、`InstrumentSampleManifest`、`ResolvedInstrumentSampleConfig`、`RowSmoothTrack`、`ExpectedNote`、`ScoreTimeline`、`BuildScoreTimelineOptions`。
- **`src/engine/recorder.ts` / `recordingPlayback.ts` / `pitchDetection.ts` / `pitchWorker.ts`**：`CapturedPcmChunk`、`RecordedAudioResult`、`RecorderErrorCode`（含 `'IN_APP_BROWSER' | 'INSECURE_CONTEXT'`）、`RecorderError`、`SecureContextEnvLike`、`RecordingPlaybackMode`、`StartRecordingPlaybackParams`、`PitchFrame`、`PitchAnalysisOptions`、`PitchWorkerRequest`、`PitchWorkerResponse`。
- **`src/engine/assessmentTypes.ts` / `latencyAlignment.ts` / `pianoRollAlignment.ts` / `mobileLayout.ts`**：`PitchPoint`（`= PitchFrame`）、`AssessmentStrictness`、`AssessmentVerdict`、`TimingStatus`、`PitchStatus`、`StrictnessPresetSpec`、`LatencyAlignmentOptions`、`AssessmentOptions`、`ResolvedAssessmentConfig`、`NoteAssessment`、`AssessmentCounts`、`AssessmentResult`、`VoicedSegment`、`CleanedPitchTrack`、`MeasureBound`、`AlignedMeasureSegment`、`NoteDiagnosticSummary`、`ResponsiveMultilineLayout`、`SafeCanvasBackingSize`。
- **Hooks 與 UI 元件介面**：`WakeLockSentinelLike`、`WakeLockLike`、`WakeLockControllerDeps`、`UseWakeLockResult`（`useWakeLock.ts`）、`AssessmentFlowState`（`PracticeToolbar.tsx`）、`AssessmentAnalysisStage`（`AssessmentProgressModal.tsx`）、`AssessmentResultViewMode`（`AssessmentSummaryPanel.tsx`）、`ScoreLayoutMode`（`ScoreRenderer.tsx`）、`PitchRollStatus` / `PianoRollHoverInfo`（`PitchPianoRoll.tsx`）。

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
1. **全域延遲符號約定**：`estimatedLatencySec > 0` 代表**錄音時間戳晚於樂譜理論時間**；對齊座標一律為 `alignedTime = rawTime - estimatedLatencySec`。`PitchPianoRoll` 繪製黑線與 Hover／點擊同步套用 `effectiveOffsetSec = -(assessmentResult?.estimatedLatencySec ?? 0)`，**切勿正負號反寫**。
2. **抗毛刺浮點邊界**：`filterShortVoicedGlitches` 以 `durationSec + 1e-6 < minVoicedSegmentSec` 避免浮點誤差誤濾恰好 60ms 的短音，同時清除 40ms 節拍器漏音脈衝。
3. **獨立起音 vs. 連唱（Legato）**：`detectNoteOnsetSec` 搜尋左界永不跨過前音中點；連唱延續段改偵測音高轉折偏向本音（連續 2 幀成立）作為起音。
4. **純函式即時重算契約**：`assessmentTypes.ts`、`latencyAlignment.ts`、`assessmentEngine.ts`、`pianoRollAlignment.ts`、`mobileLayout.ts` 嚴禁引入 DOM / React / Web Audio / Zustand；`PracticeStudio.tsx` 透過 `useMemo` 即時重算，切換嚴格度／八度等效／手動延遲微調絕不重跑 `pitchWorker`。

### 3.8 單行五線譜與 Piano Roll 逐小節對齊、PCM 副本與錄音回放防雷（Sprint 3）— ⚠️ 不可隨意重構
1. **非等寬小節分段線性映射（`pianoRollAlignment.ts`）**：第 0 小節映射 `[noteStartX, x + width]`、中間小節 `[x, x + width]`、末小節 `[x, noteEndX]`；`alignedTimeToX` 與 `alignedXToTime` 互為嚴格單調反函式。`ScoreRenderer (singleline)` 固定 `scale = 1`，與 `AssessmentPianoRollView` Sticky Y 軸及統一紅色游標線共用同一 `x = 0` 原點與 `singleLineSize.width`。
2. **Transferable PCM 傳給 Worker 前必須保留回放副本**：`worker.postMessage(request, [recorded.pcm.buffer])` 會 detach 底層 `ArrayBuffer`；`PracticeStudio.tsx` 必先複製獨立 `Float32Array` 供結果頁重播，並由 `releaseAssessmentAudioResources()` 統一釋放。
3. **錄音回放獨立於 Tone.Transport（`recordingPlayback.ts`）**：以獨立原生 `AudioContext` 播放人聲與參考音，並依 `estimatedLatencySec` 正負號精準偏移起播點對齊樂譜 `t = 0`。
4. **執行期錄音靜音不污染 Store**：錄音防呆覆寫僅作用於執行期播放器，結束／取消／卸載一律由 `restoreAudioPlayerSettingsFromStore()` 還原。

### 3.9 行動端音訊解鎖、螢幕常亮、WebView 防呆與音色按需載入防雷（Sprint 4）— ⚠️ 不可隨意重構
1. **同步手勢內喚醒 `AudioContext`**：iOS Safari / Android Chrome 要求 `Tone.start()` 與 `AudioContext.resume()` 必於按鈕點擊事件的**同步堆疊**內觸發（絕不可放於其他 `await` 之後）。所有播放／錄音／給起音／試聽／回放入口皆已於第一時間同步呼叫 `unlockAudioSync()` / `unlockSync()`。
2. **Wake Lock 競態保護與 Hydration 安全（`useWakeLock.ts`）**：`ScreenWakeLockController` 以遞增 `requestToken` 攔截「申請途中使用者已停止練習或卸載」的延遲解析，若過期立即 `sentinel.release()`；`useWakeLock` 以 `useSyncExternalStore` 偵測 API 支援度，避免 React 19 `react-hooks/set-state-in-effect` 與 SSR 不一致。
3. **外部 Soundfont 檢核順序（`audioPlayer.ts`）**：`ensureLazySamplerRequested()` **必須先呼叫 `resolveInstrumentSampleConfig(instrument)`，確認有設定 `NEXT_PUBLIC_SOUNDFONT_BASE_URL` 後才存取 `Tone.Sampler`**；此順序同時避免未部署 R2 時發出 404 與相容 Vitest 的 `vi.mock('tone')`。
4. **安全環境檢查不誤傷 Node 測試（`recorder.ts`）**：`isSecureMicrophoneContext()` 在 `typeof window === 'undefined'`（Node 測試環境）時回傳 `true`，僅於真實瀏覽器且非 HTTPS／非 localhost 時回傳 `false`。

### 3.10 行動端 Canvas 記憶體保護、響應式防抖與輕量 SW 邊界（Sprint 4）— ⚠️ 不可隨意放寬
1. **Canvas 像素與總面積硬上限（`mobileLayout.ts`、`PitchPianoRoll.tsx`）**：透過 `computeSafeCanvasBackingSize` 強制鎖定 `effectiveDpr <= 2`、單邊 `<= 8192px`、總面積 `<= 12,000,000 px²`（低於 iOS Safari 16.7M 上限），並由 `clampSingleLineMeasureWidths` 限制單行 CSS 總寬度 `<= 5600px`，防止 16 小節長曲目在高解析度手機變全白，同時以 `scaleX / scaleY` 保持與上方五線譜 1:1 CSS 對齊。
2. **響應式 `ResizeObserver` 防抖與觸控診斷隔離（`ScoreRenderer.tsx`）**：`multiline` 掛載立即讀取寬度，後續 `ResizeObserver` 與 `orientationchange` 統一經 150ms 防抖且差值 `> 8px` 才重繪（`singleline` 不掛 `ResizeObserver`）；滑鼠懸停僅接受 `e.pointerType === 'mouse'`，避免觸控模擬滑鼠事件覆寫點擊釘選的底部診斷條。
3. **Service Worker 嚴格放行白名單（`public/sw.js`、`next.config.ts`）**：`sw.js` 僅於 `NODE_ENV === 'production'` 註冊，且 **嚴格放行** `worker`/`sharedworker`、`*worker*`、`blob:`（AudioWorklet）、音訊串流／Range／`.mp3/.ogg/.wav/.m4a/.flac`、非同源（R2）與 `/api/*` 請求；`next.config.ts` 對 `/sw.js` 強制 `no-cache, no-store, must-revalidate`。**切勿在開發模式註冊 SW 或改為全站 Cache-First**，否則會破壞 Turbopack HMR、Web Worker 或錄音／音檔串流。

### 3.11 React 19、BPM 持久化、Next.js 16 與 PowerShell 規範
- **React 19 `react-hooks/set-state-in-effect`**：避免在 `useEffect` 同步呼叫 `setState` 讀取 `localStorage` 或偵測裝置能力（改採使用者互動回呼讀取或 `useSyncExternalStore`）。
- **Hydration 安全**：Store 初始 `bpm` 固定為 `60`，待 Client 掛載於 `page.tsx` 呼叫 `hydrateSavedBpm()`（key: `sightread-studio:last-bpm`）；所有 `window` / `navigator` / `AudioContext` 皆受客戶端保護。
- **Next.js 16.5.3（見 `AGENTS.md`）**：已啟用 `cacheComponents` 與 `partialPrefetching`；`viewport` 獨立自 `layout.tsx` 匯出（不混入 `metadata`）；使用 Next.js API 前先查 `node_modules/next/dist/docs/`，**勿刪除 `AGENTS.md` 自動區塊**。
- **Windows PowerShell 5.1**：不可用 `&&` 或 `||`，須改用 `;` 並檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **雲端 Supabase 專案與外部音色檔待實際上線配置**：
   - 程式碼已完成完整的 Supabase Auth、RLS SQL Migration、自動同步與 `/history` 儀表板（見 `docs/DEPLOY.md`）；未填入 `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` 時自動維持完整 Guest-First 訪客體驗。
2. **裝置硬體延遲基準尚未持久化**：
   - `assessmentStrictness` 與 `octaveTolerance` 已抽入 `usePracticeStore` 並支援分享與常用設定組；自動偵測出的裝置硬體延遲基準後續可視需求存入 `localStorage`（「記住本裝置延遲基準」）。
3. **外部真實樂器取樣檔尚未實際上傳至 Cloudflare R2**：
   - 程式碼已完成 `NEXT_PUBLIC_SOUNDFONT_BASE_URL` 外部化與按需載入架構（見 `docs/DEPLOY.md`），但目前未設定該環境變數，實際播放預設走零下載的 `Tone.PolySynth` 合成音色；待準備好 MP3 取樣檔並上傳 R2 後設定環境變數即可直接啟用。
4. **ESLint 既有規則衝突（僅限舊有 `ScoreRenderer.tsx`）**：
   - Sprint 1～4 所有新增與修改檔案（含 `useWakeLock.ts`、`mobileLayout.ts`、`soundfontConfig.ts`、`recorder.ts`、`audioPlayer.ts`、`PracticeStudio.tsx`、`PitchPianoRoll.tsx`、`AssessmentPianoRollView.tsx`、`ServiceWorkerRegistrar.tsx`、`layout.tsx`、`manifest.ts` 等）皆為 **0 ESLint errors, 0 warnings**。
   - 既有 `src/components/ScoreRenderer.tsx` 仍保留 10 個 React Compiler lint error（源自受保護的 60fps 平順游標 `smoothXRef`、`onMeasureBoundsChangeRef` 與 `Effect A / E`，0 warnings）。
5. **核心 UI 元件單檔體積偏大**：
   - `ScoreRenderer.tsx`（1,907 行）、`PracticeToolbar.tsx`（1,549 行）、`PracticeStudio.tsx`（1,385 行）與 `ConfigWizard.tsx`（1,154 行）體積偏大，後續迭代建議拆分為獨立 custom hooks（如 `useAutoAssessment`）。
6. **缺乏自動化瀏覽器 E2E 測試**：
   - 目前 62 項 Vitest 測試涵蓋全部純函式引擎、WakeLock 狀態機、行動端排版／畫布上限與 Store 邏輯，但尚未建立 Playwright E2E 測試驗證真實瀏覽器與行動視口內的 VexFlow SVG、觸控診斷條、麥克風 mock 錄音與 PWA 行為。
7. **其他待增強體驗**：
   - 挑戰模式讀譜倒數目前採用 Store 預設 `15` 秒（精靈步驟 5 已精簡移除輸入欄）。
   - PWA 圖示目前為乾淨幾何向量佔位圖示（已備好 `public/icons/icon-monochrome.svg` 與 `maskable` 版本），正式上架 Android TWA / Play Store 前可視品牌設計替換。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉壓力測試（11 檔案、62 項測試，含 50,400 份樂譜窮舉）
npm test

# 4. 單獨執行行動端、錄音、音訊與視唱評分相關測試
npx vitest run src/engine/__tests__/mobileReadiness.test.ts src/engine/__tests__/recorder.test.ts src/engine/__tests__/audioPlayer.test.ts src/engine/__tests__/assessmentEngine.test.ts

# 5. 開發中持續監聽測試
npm run test:watch

# 6. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 7. ESLint 檢查與正式環境建置驗證（build 會預渲染 / 與 /manifest.webmanifest，需網路下載 Google Fonts）
npm run lint
npm run build
```
