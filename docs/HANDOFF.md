# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據目前專案硬碟上的實際程式碼整理，協助下一位接手的開發者或 AI 快速理解架構邊界、防雷機制、已知技術債與驗證流程。

---

## 1. 目前進度與已完成功能

目前系統的核心演算法、五線譜渲染、音訊排程、設定精靈與練習工作台皆已完成並通過型別檢查、22 項 Vitest 單元／窮舉測試與瀏覽器端對端驗證。

### 1.1 樂理與演算法出題引擎
- **支援 5 種樂器／人聲編制**：鋼琴大譜表（`piano`）、小提琴（`violin`）、大提琴（`cello`）、人聲單聲部視唱（`vocal_solo`，支援 S / A / T / B 音域）、人聲四部視唱（`vocal_satb` 合唱縮譜，內建無聲部交叉檢查）。
- **8 級難度分級（`Level 1` ～ `Level 8`）**：明確對應各樂器音域寬度、允許音符時值（全／二分／四分／八分／十六分／附點與切分）、休止符機率、最大跳進度數、大跳反向級進解決，以及 8 種漸進式鋼琴左手伴奏織體。
- **完整拍號、調號、調式與可重現 Seed**：
  - 拍號：`4/4`、`3/4`、`2/4`、`6/8`（含嚴格拍數總和校驗）。
  - 調號與調式：0～3 升降記號基底（`C, G, F, D, Bb, A, Eb`）× 大調／自然小調／和聲小調（升導音）＋ 隨機模式。
  - 小節數：`4`、`8`、`16`；使用 Mulberry32 PRNG，相同設定與 `seed` 100% 重現相同樂譜。

### 1.2 設定精靈（SRF 風格四步橫向導覽）
- 頂部固定四步驟導覽：`樂器 → 等級 → 拍號 → 調號 → 選擇練習模式（自由練習／視奏挑戰模式）`。
- **等級預覽面板**：右側以 VexFlow 4 即時繪製該等級的音域五線譜、真實印刷音符時值列、休止符列與最大跳進特性（已移除建議速度顯示）。
- **Multi-Select 抽題池**：拍號與調號皆支援單選／多選抽題池（調號提供「建議／全部／大調／小調」四頁籤＋小調音階類型偏好）。

### 1.3 練習介面、視覺渲染與音訊同步
- **全寬單層極簡工作列（`51px`）**：
  - 左段：返回設定按鈕 ＋ 可點擊直接跳回對應設定步驟的題目麵包屑。
  - 中段：純圖示核心控制（播放／暫停、重播、停止、**震動音叉給起音鈕** ＋ 圖示化 5 模式子選單、下一題）、**獨立機械節拍器按鈕** ＋ 內嵌上下微調鈕 BPM 輸入框（`40`～`300 BPM`，預設 `60 BPM` 且持久化於 `localStorage`，僅 focus 欄位時以 `position: absolute` 浮現滑桿）、純圖示「播放選項」與「顯示設定」下拉清單。
  - 右段：Seed 一鍵複製。
  - SATB 模式下自動於下方顯示四聲部即時聚焦／靜音混音列。
- **「播放選項」下拉清單（4 個 Switch）**：音高聲音（關閉仍保留游標、給起音與點擊單音試聽）、節拍器聲音（關閉僅靜音正式演奏，**預備拍常駐有聲**）、預備拍（1 小節）、循環播放（播畢自動重頭再奏）。
- **「顯示設定」下拉清單**：
  - 游標模式（`定格` / `平順` / `音符` / `關`）。
  - 音符標註水平按鈕（`首調` / `固定調`[子選項 `唱名`・`音名`，記住偏好] / `簡譜` / `節拍` / `關`），零延遲切換且自動閃避向下符桿。
  - 五線譜縮放滑桿（`50%`～`200%`，無水平捲軸，放大超寬時自動重排每行小節數 `4 → 3 → 2 → 1`）。
  - 消失小節 Switch、和聲級數 Switch。
- **互動試聽與快捷鍵**：點擊五線譜任意非休止音符可即時試聽音高（右上角 `absolute` 浮動提示）；支援 `Space`（播放／暫停）、`T`（給起音）、`N`（下一題）、`R`（重頭播放）。
- **獨立節拍器打拍**：點擊機械節拍器圖示按鈕可獨立打拍確認速度（即時跟隨目前拍號強弱拍與 BPM 變速），按下開始播放鍵（或快捷鍵開播）時自動停止。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`Zustand 5.1.1`、`Vitest 5.1.2`。

### 2.1 分層目錄與職責邊界

| 層級 | 檔案路徑 | 核心職責與邊界 |
| :--- | :--- | :--- |
| **型別契約** | `src/engine/types.ts` | 純 TypeScript 型別與常數，**禁止引入任何 UI / VexFlow / Tone.js 依賴**。 |
| **樂理引擎** | `src/engine/prng.ts` | Mulberry32 PRNG、`normalizeSeed`。 |
| | `src/engine/musicTheory.ts` | 調號／調式音階、8 級 `DIFFICULTY_SPECS`、樂器與 SATB 音域、`TUNER_HINT_OPTIONS`、`buildTunerHintPlan`、`getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` | Level 1～8 × 4 拍號合法節奏積木庫（保證每小節單位總和精確無誤）。 |
| | `src/engine/generator.ts` | 演算法樂譜生成器 `generateScore(config)`：旋律級進／跳進解決、隱含和聲進行、8 級鋼琴左手、SATB 無交叉對位與終止式。 |
| | `src/engine/smoothTrack.ts` | 單行平順游標軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`（Fritsch-Carlson / PCHIP 單調三次 Hermite 樣條）。 |
| **音訊引擎** | `src/engine/audioPlayer.ts` | `ScoreAudioPlayer` 單例（`getScoreAudioPlayer()`）：管理 Web Audio 解鎖、主 `Tone.Transport` 排程、`Tone.Draw` 游標回呼、獨立 `Tone.Clock` 節拍器、`previewSynth` 試聽／給起音與 SATB 混音。 |
| **狀態管理** | `src/store/usePracticeStore.ts` | Zustand 全域 Store：精靈步驟、多選抽題池與 Seed 解析、BPM 持久化（`DEFAULT_BPM = 60`、`MIN_BPM = 40`、`MAX_BPM = 300`）、播放與顯示設定狀態。 |
| **渲染與 UI** | `src/components/ScoreRenderer.tsx` | **唯一接觸 VexFlow 主譜面渲染的元件**；只消費 `GeneratedScore`，負責 SVG 繪製、無捲軸自動重排縮放、標註防碰撞、游標渲染（含 60fps rAF 平順滑動）、消失小節與事件委派試聽。 |
| | `src/components/LevelPreviewPanel.tsx` | 設定精靈等級頁右側 VexFlow 4 音域／音符／休止符即時預覽。 |
| | `src/components/ConfigWizard.tsx` | 四步橫向設定精靈與 Multi-Select 介面。 |
| | `src/components/PracticeStudio.tsx` | 練習頁容器：橋接 `ScoreAudioPlayer` 與 Store、管理視奏挑戰倒數與全域鍵盤快捷鍵。 |
| | `src/components/PracticeToolbar.tsx` | 單層極簡工作列、BPM 浮動滑桿與互斥下拉清單（`playback` / `display` / `tuner`）。 |
| | `src/components/TunerIcons.tsx` | 客製音樂向量圖示：`TuningForkIcon`、`MetronomeIcon`、`TunerModeIcon`。 |
| | `src/components/ChallengeBanner.tsx` | 挑戰模式讀譜倒數、預備拍亮燈與小節進度提示條。 |
| **App 入口** | `src/app/page.tsx`、`layout.tsx`、`globals.css` | 視圖切換（`wizard` / `studio`）、Client 端 `hydrateSavedBpm()`、SVG 高亮與淡出樣式。 |
| **測試套件** | `src/engine/__tests__/{musicTheory,generator,smoothTrack,audioPlayer}.test.ts`、`src/store/__tests__/usePracticeStore.test.ts` | 5 檔共 22 項測試（含 3,360 組合 × 10 = 33,600 份樂譜窮舉壓力測試）。 |

### 2.2 核心 TypeScript 介面一覽（定義於 `src/engine/types.ts`）
- **時值基準**：`UNITS_PER_QUARTER = 12`（`DURATION_UNITS` 涵蓋 `w=48, hd=36, h=24, qd=18, q=12, 8d=9, 8=6, 16=3`）。
- **核心資料流**：`ScoreConfig` → `generateScore()` → `GeneratedScore` → `ScoreMeasure[]` → `MeasureVoice[]` → `ScoreEvent[]` → `Pitch[]`。
- **列舉與模式型別**：`InstrumentId`、`VocalPartId`、`DifficultyLevel`（`1..8`）、`TimeSignatureId`、`KeySignatureId`、`ModeId`、`HarmonyDegree`、`VoiceId`、`DurationCode`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **音訊與游標介面**：`PlaybackStatus`、`PlaybackCursor`、`AudioPlaybackOptions`、`AudioPlaybackCallbacks`（`audioPlayer.ts`）；`RowSmoothTrack`（`smoothTrack.ts`）。

---

## 3. 關鍵技術決策與防雷紀錄（請務必詳閱）

> ⚠️ 以下機制皆為實戰踩坑後定案的關鍵保護，**標記為「不可隨意重構」的段落請勿在未重測的情況下簡化或改寫**。

### 3.1 Tone.js 預備拍第 1 拍雙響防雷（`src/engine/audioPlayer.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 內部 `TickSource.stop(futureTime)` 若在 `Transport` 已是 `stopped` 狀態時被傳入未來時間，會刪除前一輪結束時寫下的 `stopped` 事件並移到未來，導致 `[now, futureTime]` 區間回溯成 `started`；搭配 `transport.ticks = 0` 會使剛排好的 `0i`（預備拍第 1 拍）先偷跑響一聲，60ms 後 `transport.start(startTime, 0)` 又響第二聲。
- **現行解法（三重防線）**：
  1. `resetTransportAndDraw()` 透過 `transportActiveOrPending` 追蹤狀態，**僅於運作中或曾排定啟動時，以當下 `Tone.now()` 立即 `transport.stop(now)`**，絕不傳未來偏移、不在已停止狀態重複 `stop()`、不額外覆寫 `transport.ticks = 0`。
  2. 先重置並計算嚴格遞增的 `startTime = nextSafeAudioTime(0.06)`，再傳入 `buildSchedule(mySession, startTime)`。
  3. 每個排程事件統一經 `scheduleGuarded` 包裝：**`sessionId` 世代鎖 ＋ `time >= startTime - 0.005` 下限鎖（攔截殘留 tick 且不消耗鎖）＋ `fired` 單次觸發鎖**。請勿改回裸 `transport.scheduleOnce`（若殘留 tick 觸發會在正式開播前把事件從 timeline 誤刪）。

### 3.2 獨立節拍器與主播放隔離（`src/engine/audioPlayer.ts`）
- 獨立節拍器使用專屬 `Tone.Clock`（`standaloneClock`），**不碰 `Tone.getTransport()`**，避免干擾主播放進度與暫停狀態。
- `play()`、`stop()`、`replay()` 開頭皆強制呼叫 `stopStandaloneMetronome()`；啟動獨立節拍器時若主樂譜正在播放，會先 `pause()` 主樂譜以防兩組節拍器疊音。
- **預備拍與節拍器分離語意**：使用者明確要求「關閉節拍器聲音後，預備拍仍須保留提示音」，因此 `metronomeEnabled` 僅控制正式演奏期，`setMetronomeEnabled(false)` 僅在 `status === 'playing'` 時呼叫 `metronomeSynth.releaseAll()`。

### 3.3 跨小節極致平順游標（`ScoreRenderer.tsx` + `smoothTrack.ts` + `audioPlayer.ts`）— ⚠️ 不可隨意重構
- 原本逐小節線性插值會在跨小節線瞬間跳躍，且折線尖角會產生不自然的加速推進感。
- **現行四大關鍵**：
  1. `buildRowSmoothTrack` 將同一行所有小節的真實音符 X 座標串聯成單條 **PCHIP 單調三次 Hermite 樣條**（跨小節直接銜接下一小節首音，不先停在 `noteEndX`），保證 $C^1$ 連續且單調無倒退。
  2. `getContinuousGlobalUnit()` 使用 `transport.getTicksAtTime(Tone.immediate())` 對齊真實聽覺時間，消除 Tone.js `lookAhead` 造成的視覺超前。
  3. `ScoreRenderer.tsx` 的 `Effect C` 採 60fps `requestAnimationFrame` 直接操作 SVG `transform`（零 React 重繪），並以 `smoothXRef` 記錄最新 X；同行播放期間 `Effect A` 不重寫 `cursorCoords`，避免 React re-render 搶寫把游標拉回前一個拍點。

### 3.4 VexFlow 4 渲染與跨平台防雷（`ScoreRenderer.tsx`、`LevelPreviewPanel.tsx`）
- **無水平捲軸自動重排縮放**：基準邏輯寬度 `BASE_SCORE_WIDTH = 920`。當 `920 * scale <= availableWidth` 時直接等比縮放 SVG 不重繪；超過時鎖定顯示寬度 `<= availableWidth`，以 `logicalWidth = availableWidth / scale` 動態重排 `measuresPerRow`（`>=800→4`, `>=620→3`, `>=420→2`, `<420→1`）。
- **音符底下標註防碰撞**：不可只靠 `vNote.getYs()`（僅音符頭高度，會撞到向下符桿）；現行以真實 SVG `svgEl.getBBox()`（含向下符桿與連音線）計算整行統一水平基線，並放大 `grandStaffGap` 至 `128`，且將標註放入小節群組以隨「消失小節」一起淡出。
- **Windows 音樂字型缺字問題**：`LevelPreviewPanel.tsx` 不可使用 Unicode 音符字元（如 `𝅘𝅥` 在 Windows 常變方框），改以 VexFlow `Stave` 隱藏 5 線＋`Barline.type.NONE`（`keys: ['b/4']`, `y = -18`, `height = 56`）繪製真實向量音符。

### 3.5 BPM 持久化與 Hydration 安全（`usePracticeStore.ts`、`page.tsx`）
- 系統預設 `DEFAULT_BPM = 60`、範圍 `40`～`300`（`localStorage` key：`sightread-studio:last-bpm`）。
- 為避免 Next.js SSR Hydration mismatch，Store 初始值固定為 `60`，待 Client 掛載後於 `page.tsx` 呼叫 `hydrateSavedBpm()` 安全還原；切換難度等級不會覆寫使用者自訂 BPM。

### 3.6 環境與框架規範
- **Next.js 16.5.3（見根目錄 `AGENTS.md`）**：本版本與舊版 Next.js 存有破壞性差異（如已啟用 Cache Components），新增路由或 Next.js API 前先查 `node_modules/next/dist/docs/`，**勿刪除 `AGENTS.md` 內的自動維護區塊**。
- **Windows PowerShell 5.1**：終端機指令不可用 `&&` 或 `||`，請改用 `;` 並檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **Production Build 尚未於最新幾輪 UI 迭代後重跑**：
   - 最後幾次工具列與節拍器改動皆已通過 `npx tsc --noEmit`、`npm test`（22/22）與 `npm run dev` 瀏覽器實測，但尚未重跑 `npm run build` 與 `npm run lint`；準備部署或釋出前建議先補跑一次。
2. **挑戰模式入口位置變動**：
   - 依需求已移除練習工作列上的「挑戰模式」快捷切換按鈕，但「視奏挑戰模式」仍完整保留於設定精靈最後一步（`ConfigWizard.tsx` 的 `mode` 步驟）及 `ChallengeBanner.tsx`；若未來需在練習中直接切換，可考慮整合進「播放選項」或獨立入口。
3. **極窄螢幕（行動裝置 `< 768px`）單層工作列換行優化空間**：
   - 目前單層工作列（`51px`）針對桌面寬度（`1280px`～`1440px+`）最佳化；在手機寬度下因 `flex-wrap` 會自動換行，三個下拉清單（`right-0` / `-translate-x-1/2`）與 BPM 浮動滑桿尚未針對 `< 480px` 行動裝置做專門的視口邊界防溢調校。
4. **合成音源與進階樂譜語法**：
   - 目前全部樂器使用輕量 `Tone.PolySynth` 合成音色（零外部音檔載入延遲），尚未引入真實採樣器（如 Salamander Grand Piano / SoundFont）。
   - `ScoreRenderer.tsx` 單檔約 1,491 行，同時涵蓋 VexFlow 繪製、標註排版、多模式游標與事件委派，後續若再擴充（如跨小節連結線、力度記號、MIDI 鍵盤／麥克風即時評分）建議依職責拆分為 hooks／helper 模組。
5. **開發環境暫存工具**：
   - 本次工作期間的影片分析工具放於 conversation artifacts 的 `scratch/`，並未污染專案 repo；專案內無未追蹤暫存碼，但建議新對話先跑 `git status` 確認工作樹狀態。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉測試（5 檔案、22 項測試，含 33,600 份樂譜壓力測試）
npm test

# 4. 開發中持續監聽測試
npm run test:watch

# 5. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 6. ESLint 與正式環境建置驗證（部署前建議執行）
npm run lint
npm run build
```
