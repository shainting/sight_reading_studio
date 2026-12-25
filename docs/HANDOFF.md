# SightRead Studio（演算法即時視奏與視唱練習系統）開發交接文件

> 本文件依據專案硬碟上實際存在的程式碼與近期開發紀錄整理，協助下一位接手的開發者或 AI 快速掌握系統現況、架構邊界、防雷機制、已知技術債與驗證指令。

---

## 1. 目前進度與已完成功能

核心演算法引擎、VexFlow 4 五線譜渲染、Tone.js 音訊與節拍同步、五步驟設定精靈與 RWD 練習工作台皆已實作完成，並通過 `npx tsc --noEmit`、**29 項 Vitest 單元／窮舉測試（含 50,400 份樂譜壓力測試）** 與瀏覽器端對端實測。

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
  - **寬螢幕（`xl+`，`>= 1280px`）**：單行三段——左段「返回設定純圖示鈕 ＋ 可點擊題目麵包屑」｜中段「播放／停止單一鈕 ＋ 播放選項」｜右段「下一題（向右箭頭） → 給起音 → 節拍器（無 BPM 字樣） → 顯示設定 → Seed（純複製圖示 ＋ Seed）」。
  - **平板／中螢幕（`sm～xl`）**：隱藏橫向麵包屑，左上角改為**漢堡選單**收納題號、樂器／聲部、難度、調號／調式、拍號、小節數與返回設定入口。
  - **手機（`< sm`，`< 640px`）**：自動拆為整齊兩列（第 1 列：漢堡、播放／選項、下一題；第 2 列：給起音、節拍器、顯示設定、Seed）；所有下拉彈窗改採 `inset-x-3` 貼齊視口防溢。
  - **SATB 聲部混音列**：僅 SATB 顯示，提供四聲部即時聚焦／靜音（已移除「全部還原」按鈕）。
- **播放與操作簡化**：
  - 單一播放／停止按鈕（播放或預備拍中切換為紅色停止鈕，按下即 `stop()` 並重置游標）；已移除獨立停止鈕、重播鈕與 `R` 快捷鍵；全域快捷鍵保留 `Space`（播放／停止）、`T`（給起音）、`N`（下一題）。
  - 點擊 `Seed` 複製至剪貼簿（含 textarea fallback）並於畫布右上角顯示浮動 Alert（含複製訊息與數字，3 秒自動關閉或手動關閉）。
  - **固定高度狀態橫幅預留區（`h-[72px] sm:h-[88px]`）**：預備拍、演奏進度與挑戰倒數顯示／切換時**絕不擠動下方五線譜位置**（0px 垂直位移）。
- **速度基準、節拍器細分與 2 小節預備拍**：
  - **速度基準符號**：`2/2, 3/2, 4/2` 以 `<HalfNoteIcon />=`、`6/8, 9/8, 12/8` 以 `♩.=`、`3/8` 以 `♪=`、四分基底與 **`5/8, 7/8` 以 `♩=`** 顯示與換算（`7/8` 在 `80 BPM` 下每八分音符 `0.375s`、每小節 `2.625s`）。
  - **「細分節拍器拍點」開關（預設關閉）**：於複拍子（`6/8, 9/8, 12/8`）及不規則八分拍號（`5/8, 7/8`）的「播放選項」顯示；關閉時敲附點大拍或依 `beatGrouping` 敲不等長大拍（如 `3+2+2` 敲長-短-短 3 響，僅第 1 響強拍），開啟時每個八分音符皆敲並於拍群起點給重音；主播放與獨立 `Tone.Clock` 節拍器皆支援即時切換。
  - **2 小節預備拍**：兩大拍拍號（`2/4, 2/2, 6/8`）與不規則八分拍號（`5/8, 7/8`）自動給予 2 小節預備拍，`ChallengeBanner` 依拍數顯示分組拍點燈（如 `1 2 | 1 2`、`1 2 3 | 1 2 3`）或「第 1 / 2 小節」徽章。
- **顯示設定**：游標模式（`定格` / `平順` / `音符` / `關`）、音符底下標註（`首調` / `固定調`[`唱名`・`音名`] / `簡譜` / `節拍` / `關`）、五線譜無捲軸縮放（`50%～200%`）、**顯示小節數**（預設開啟，除第 1 小節外顯示 `2..N`）、消失小節、和聲級數；點擊五線譜非休止音符可即時試聽音高。

---

## 2. 實際檔案架構與核心介面

技術棧：`Next.js 16.5.3`（App Router / Turbopack）、`React 19.3.1`、`TypeScript 5`、`Tailwind CSS 4.3.3`、`VexFlow 4.2.5`、`Tone.js 15.1.22`、`Zustand 5.1.1`、`Vitest 5.1.2`。

### 2.1 檔案架構與職責邊界

| 層級 | 檔案路徑 | 核心職責與邊界 |
| :--- | :--- | :--- |
| **型別契約** | `src/engine/types.ts` | 純 TypeScript 型別與時值常數，**禁止引入任何 UI / VexFlow / Tone.js 依賴**。 |
| **樂理引擎** | `src/engine/prng.ts` | Mulberry32 PRNG、`normalizeSeed`。 |
| | `src/engine/musicTheory.ts` | 15 調號（30 大小調）音階與重升導音推導、14 拍號規格（`tempoBeatUnits` / `isCompound` / `isIrregularEighth`）、`getMainBeatUnitsInMeasure`、`getMetronomePattern`、`getCountInMeasures`、`supportsMetronomeSubdivision`、`getMelodyClef`、8 級 `DIFFICULTY_SPECS`、給起音計畫 `buildTunerHintPlan`、音符標註 `getEventAnnotationLabel`。 |
| | `src/engine/rhythmPatterns.ts` | Level 1～8 × 14 種拍號合法節奏積木庫（支援 5/4、5/8、7/8 依 `beatGrouping` 動態拼裝）。 |
| | `src/engine/generator.ts` | 演算法生成器 `generateScore(config)`：旋律級進／跳進解決、隱含和聲進行、8 級鋼琴左手、SATB 無交叉對位、男高音雙譜號指定與嚴格拍數校驗。 |
| | `src/engine/smoothTrack.ts` | 單行平順游標軌跡 `buildRowSmoothTrack` / `evaluateRowSmoothX`（Fritsch-Carlson / PCHIP 單調三次 Hermite 樣條）。 |
| **音訊引擎** | `src/engine/audioPlayer.ts` | `ScoreAudioPlayer` 單例（`getScoreAudioPlayer()`）：Web Audio 解鎖、主 `Tone.Transport` 排程與 `getTransportQuarterBpm`、`getContinuousGlobalUnit`、`Tone.Draw` 游標回呼、獨立 `Tone.Clock` 節拍器、`previewSynth` 試聽／給起音與 SATB 混音。 |
| **狀態管理** | `src/store/usePracticeStore.ts` | Zustand 全域 Store：精靈步驟、多選拍號／調號抽題池與 Seed 解析、BPM 持久化（`DEFAULT_BPM = 60`、`40..300`）、播放與顯示設定（含 `subdivideMetronomeBeat` 預設 `false`、`showMeasureNumbers` 預設 `true`、`tenorClef` 預設 `'bass'`）。 |
| **渲染與 UI** | `src/components/ScoreRenderer.tsx` | **唯一負責 VexFlow 主譜面渲染的元件**（約 1,577 行）：消費 `GeneratedScore`，處理無捲軸自動重排縮放、5/7 拍 `(2+3)` 標示、第 2 小節起小節號、男高音 `treble_8vb`（`octave_shift: -1`）、標註防碰撞、多模式游標（含 60fps rAF）、消失小節與事件委派試聽。 |
| | `src/components/LevelPreviewPanel.tsx` | 設定精靈步驟 2 右側 VexFlow 4 音域（支援 `treble_8vb`）、節奏、休止符與最大跳進預覽。 |
| | `src/components/ConfigWizard.tsx` | 五步驟設定精靈（全步需按「下一步」／「開始練習」前進）、男高音譜記號切換、等級按鈕 RWD 與 Multi-Select 介面。 |
| | `src/components/PracticeStudio.tsx` | 練習主容器：橋接 `ScoreAudioPlayer` 與 Store、固定高度 `status-banner-slot`、右上角 Seed Alert 與試聽 Toast、挑戰倒數與鍵盤快捷鍵（`Space / T / N`）。 |
| | `src/components/PracticeToolbar.tsx` | 三斷點 RWD 貼頂工具列（含 `< xl` 漢堡選單）、單一播放／停止鈕、BPM 浮動滑桿、互斥下拉清單（`info / playback / display / tuner`）與 SATB 混音列。 |
| | `src/components/ChallengeBanner.tsx` | 挑戰倒數、1～2 小節預備拍視覺拍點燈（含小節分隔線與多拍徽章）與演奏小節進度列。 |
| | `src/components/TunerIcons.tsx` | 客製向量圖示：`TuningForkIcon`、`MetronomeIcon`、`HalfNoteIcon`、`TunerModeIcon`。 |
| **App 入口** | `src/app/page.tsx`、`layout.tsx`、`globals.css` | 視圖切換（`wizard` / `studio`）、Client 端 `hydrateSavedBpm()`、SVG 高亮與淡出樣式。 |
| **測試套件** | `src/engine/__tests__/{musicTheory,generator,smoothTrack,audioPlayer}.test.ts`、`src/store/__tests__/usePracticeStore.test.ts` | 5 檔共 29 項測試（含 5 樂器 × 3 調式 × 8 難度 × 14 拍號 × 15 調號 = 25,200 組合、**50,400 份樂譜**窮舉壓力測試）。 |

### 2.2 核心 TypeScript 型別一覽
- **`src/engine/types.ts`**：`UNITS_PER_QUARTER = 12`、`DURATION_UNITS`、`InstrumentId`、`VocalPartId`、`DifficultyLevel`、`TimeSignatureId`（14 種）、`KeySignatureId`（15 基底）、`ModeId`、`MeasureCount`、`ClefType`（`'treble' | 'bass' | 'treble_8vb'`）、`TenorClefChoice`（`'bass' | 'treble'`）、`AccidentalType`（`'#' | 'b' | '##' | null`）、`HarmonyDegree`、`VoiceId`、`DurationCode`、`Pitch`、`ScoreEvent`、`MeasureVoice`、`ScoreMeasure`、`ScoreConfig`、`GeneratedScore`（含 `beatGrouping`）、`DifficultySpec`、`CursorMode`、`TunerHintType`、`NoteAnnotationMode`、`SatbMixerState`。
- **`src/engine/musicTheory.ts`**：`KeySignatureSpec`、`TimeSignatureSpec`、`EffectiveMetronomePattern`、`TunerHintPlan`。
- **`src/engine/audioPlayer.ts` / `smoothTrack.ts`**：`PlaybackStatus`、`PlaybackCursor`、`AudioPlaybackOptions`、`AudioPlaybackCallbacks`、`RowSmoothTrack`。

---

## 3. 關鍵技術決策與防雷紀錄（請務必詳閱）

> ⚠️ 以下機制皆為實戰踩坑後定案的核心保護，**標記「不可隨意重構」的段落切勿在未完整重測下簡化或改寫**。

### 3.1 Tone.js 預備拍第 1 拍雙響防雷（`src/engine/audioPlayer.ts`）— ⚠️ 不可隨意重構
- **根因**：Tone.js 15 內部 `TickSource.stop(futureTime)` 若在 `Transport` 已是 `stopped` 時傳入未來時間，會覆寫舊 `stopped` 事件使 `[now, futureTime]` 回溯為 `started`，導致 `0i` 預備拍第 1 拍偷跑連響兩聲。
- **三重防線**：
  1. `resetTransportAndDraw()` 透過 `transportActiveOrPending` 判斷，**僅在運作中或已排定啟動時，以當下 `Tone.now()` 立即 `transport.stop(now)`**；絕不對已停止 Transport 重複 `stop()`、不傳未來時間、不手動覆寫 `transport.ticks = 0`。
  2. 先重置並取得嚴格遞增的 `startTime = nextSafeAudioTime(0.06)`，再傳入 `buildSchedule(mySession, startTime)`。
  3. 全部排程統一經 `scheduleGuarded` 包裝：**`sessionId` 世代鎖 ＋ `time >= startTime - 0.005` 下限鎖（攔截殘留 tick 且不消耗鎖）＋ `fired` 單次觸發鎖**。不可改回裸 `transport.scheduleOnce`。

### 3.2 速度換算基準與大拍拍點分離 ＋ 不等長節拍器設計（`musicTheory.ts`、`audioPlayer.ts`、`ScoreRenderer.tsx`）
- **核心分離**：`5/8`（30 units）與 `7/8`（42 units）無法被 12 整除，因此將 `TimeSignatureSpec.tempoBeatUnits`（速度基準：`5/8, 7/8` 為 `12` 即 `♩=`）與大拍拍點位置 `getMainBeatUnitsInMeasure()`（依 `beatGrouping` 產出 `[0, 18, 30]` 等不等長起點）徹底解耦。`ScoreRenderer` 的「每拍定格」與 `audioPlayer` 的 `isBeatAnchor` 均使用 `getMainBeatUnitsInMeasure()`，絕不可用固定 `+12` 切割小節。
- **獨立節拍器（`Tone.Clock`）與不等長大拍**：
  - 獨立節拍器使用專屬 `Tone.Clock` 不碰 `Transport`（開播主樂譜時自動停止）。
  - `EffectiveMetronomePattern` 區分 `clickUnitsInMeasure` 與底層均勻格 `gridStepsPerMeasure` / `activeGridSteps` / `accentGridSteps`；`5/8` 與 `7/8` 的 `Tone.Clock` 恆以八分音符頻率驅動，未細分時只於 `activeGridSteps` 拍群起點發聲，自然形成「長-短-短」不等長大拍且切換細分無縫不跑拍。
- **預備拍與節拍器分離語意**：關閉「節拍器聲音」僅靜音正式演奏期，**預備拍常駐有聲**；且 `getCountInMeasures()` 同時控管 `buildSchedule()`、`getContinuousGlobalUnit()` 與 `ChallengeBanner`，修改預備拍小節數時必須三處同步（目前統一呼叫 `getCountInMeasures`）。

### 3.3 跨小節 60fps 平順游標（`ScoreRenderer.tsx` + `smoothTrack.ts` + `audioPlayer.ts`）— ⚠️ 不可隨意重構
1. `buildRowSmoothTrack` 將整行所有小節音符 X 座標串聯為單條 **PCHIP 單調三次 Hermite 樣條**（跨小節線直接流向下一小節首音），確保 $C^1$ 連續且無倒退。
2. `getContinuousGlobalUnit()` 以 `transport.getTicksAtTime(Tone.immediate())` 對齊真實聽覺時間，消除 Tone.js `lookAhead` 視覺超前，並依 `getCountInMeasures()` 扣除 1 或 2 小節預備拍偏移。
3. `ScoreRenderer.tsx` 的 `Effect C` 以 60fps `rAF` 直接更新 SVG `transform`（零 React 重繪），並以 `smoothXRef` 防止 `Effect A` 重繪時把游標拉回前拍點。

### 3.4 VexFlow 4 進階記譜與跨平台防雷（`ScoreRenderer.tsx`、`LevelPreviewPanel.tsx`、`TunerIcons.tsx`）
- **男高音高音譜記號（`treble_8vb`）**：VexFlow 4 原生支援 `stave.addClef('treble', 'default', '8vb')` 與 `StaveNote({ clef: 'treble', octave_shift: -1 })`，`Accidental.applyAccidentals` 亦會正確對應調號；**唯休止符不可套用 `octave_shift`（必須設 `0`）**，否則休止符會上飄一八度。
- **15 調號與重升記號（`##`）**：VexFlow 4 原生支援全部 15 調號與 `f##/4` 等重升音高；5～7 升降記號時行首調號較寬，`ScoreRenderer` 已以 `keySigExtra` 自動補償首小節寬度，且長小節（`unitsPerMeasure > 48`）自動縮減為每行最多 2 小節。
- **Windows 高位 Unicode 音樂字型缺字**：禁止在 UI 文字使用易變方框的高位 Unicode 符號（如二分音符 `𝅗𝅥`、重升記號 `𝄪`、四分音符 `𝅘𝅥`）；現行二分音符改用 `<HalfNoteIcon />` SVG、重升記號顯示改用 `formatAccidentalGlyph` 輸出 `×`（U+00D7）、等級預覽改以隱藏五線之 VexFlow SVG 繪製。
- **無捲軸自動重排縮放與標註防碰撞**：`BASE_SCORE_WIDTH = 920`，超出容器寬度時自動縮減 `logicalWidth` 並重排每行小節數；音符標註統一讀取 `svgEl.getBBox()` 避開向下符桿與連音線，並掛載於小節群組內同步參與「消失小節」淡出。

### 3.5 RWD 工具列與零跳動排版防雷（`PracticeToolbar.tsx`、`PracticeStudio.tsx`）
- **Flexbox `order` 防雷**：`< sm` 時左／中／右段透過 `order-1..4` 與 `contents sm:flex` 拆成兩列，**左段與中段必須加上 `sm:order-none`**，否則 `sm+` 寬度下會因右段恢復 `order: 0` 而與左／中段錯位並導致平板漢堡選單右溢。
- **固定高度橫幅預留區**：`PracticeStudio.tsx` 的 `data-testid="status-banner-slot"` 不可改回 `empty:hidden`，否則啟動預備拍或演奏進度時會將五線譜向下擠動。

### 3.6 BPM 持久化、Next.js 16 與 PowerShell 規範
- **Hydration 安全**：Store 初始 `bpm` 固定為 `60`，待 Client 掛載於 `page.tsx` 呼叫 `hydrateSavedBpm()` 讀取 `localStorage`（key: `sightread-studio:last-bpm`）；切換等級不覆寫使用者 BPM。
- **Next.js 16.5.3（見 `AGENTS.md`）**：已啟用 Cache Components，使用 Next.js API 前先查 `node_modules/next/dist/docs/`，**勿刪除 `AGENTS.md` 自動區塊**。
- **Windows PowerShell 5.1**：不可用 `&&` 或 `||`，須改用 `;` 並檢查 `$LASTEXITCODE`。

---

## 4. 已知問題與技術債

1. **ESLint 既有警告與 React Compiler 規則衝突（`npm run lint` 目前回傳 8 errors, 3 warnings）**：
   - `src/components/ScoreRenderer.tsx` 有 8 個 React Compiler lint error（`react-hooks/set-state-in-effect` 與 `react-hooks/refs`），皆源自 60fps 平順游標受保護寫法（`smoothXRef` 與 `Effect A` 同步游標）；若未來重構須完整重測平順游標無回彈與零漂移。
   - 未用變數 warning（3 處）：`PracticeStudio.tsx`（`metronomeEnabled`、`countInEnabled`）、`ScoreRenderer.tsx`（`UNITS_PER_QUARTER`），可於後續維護時安全清理。
2. **正式環境建置（`npm run build`）待驗證**：
   - 本輪所有修改均已通過 `npx tsc --noEmit`、`npm test`（29/29）與 `npm run dev` 瀏覽器端對端實測，尚未重新執行 `npm run build`；準備部署或發布前請補跑確認。
3. **視奏挑戰模式的讀譜倒數秒數調整入口**：
   - 依需求精簡設定精靈步驟 5（僅保留模式、小節數與 Seed）後，「挑戰模式讀譜倒數秒數」UI 已自精靈移除，目前採用 Store 預設值 `15` 秒（`studyDurationSec` 狀態與邏輯仍完整保留）；若後續需開放自訂秒數，可考慮於選中「視奏挑戰」卡片時動態顯示或整合至練習介面。
4. **合成音源與單檔體積**：
   - 全部樂器目前使用輕量 `Tone.PolySynth` 合成音色（零載入延遲），尚未整合真實樂器取樣器（如 Salamander Piano / SoundFont）。
   - `ScoreRenderer.tsx` 單檔達 1,577 行，後續若新增跨小節連結線、力度表情記號或 MIDI／麥克風即時評分，建議依職責拆出獨立 VexFlow 繪製與游標 hooks。

---

## 5. 開發與驗證指令

於專案根目錄 `d:\sight_reading_factory`（Windows PowerShell 5.1）執行：

```powershell
# 1. 啟動 Next.js 開發伺服器（預設 http://localhost:3000）
npm run dev

# 2. TypeScript 嚴格型別檢查（不產出檔案）
npx tsc --noEmit

# 3. 執行全部 Vitest 單元與窮舉壓力測試（5 檔案、29 項測試，含 50,400 份樂譜窮舉）
npm test

# 4. 開發中持續監聽測試
npm run test:watch

# 5. 一次性執行型別檢查 ＋ 全部測試（PowerShell 5.1 安全寫法）
npx tsc --noEmit; if ($LASTEXITCODE -eq 0) { npm test }

# 6. ESLint 與正式環境建置驗證
npm run lint
npm run build
```
