# SightRead Studio · 演算法即時視奏練習系統

一套類似 **Sight Reading Factory** 的網頁版即時視奏練習系統。根據使用者設定的樂器、難度、調號、拍號與小節數，透過可重現的樂理演算法即時生成具可演奏性的五線譜，並整合精準節拍器、預備拍、同步游標、音訊播放與「消失小節」視奏挑戰模式。

## 技術棧

- **前端框架**：Next.js (App Router) + TypeScript + Tailwind CSS
- **五線譜渲染**：VexFlow 4（SVG Backend）
- **音訊引擎與排程**：Tone.js（`Tone.Transport` + `Tone.Draw.schedule` + `Tone.PolySynth`）
- **狀態管理**：Zustand
- **單元測試**：Vitest

## 核心架構

專案嚴格解耦「樂理生成引擎」與「UI／渲染層」：

- `src/engine/types.ts`：與渲染／音訊函式庫無關的標準樂譜資料結構 `GeneratedScore`
- `src/engine/prng.ts`：Mulberry32 可重現偽隨機數產生器（支援數字與字串 `seed`）
- `src/engine/musicTheory.ts`：7 個調號基底（0–3 升降）對應之大調／自然小調／和聲小調音階、樂器與人聲（S/A/T/B）音域（MIDI）、Level 1 ～ Level 8 難度規格與大小調功能性和聲進行
- `src/engine/rhythmPatterns.ts`：對應 `4/4`、`3/4`、`2/4`、`6/8` 與各難度的合法拍群節奏積木庫
- `src/engine/generator.ts`：演算法旋律、鋼琴左手伴奏與 SATB 四部和聲對位生成器（約 70% 級進、大跳反向級進解決、無聲部交叉、抑制平行五八度、隱含和聲強拍引力、主音終止式與 100% 拍數嚴格校驗）
- `src/engine/audioPlayer.ts`：Tone.js 音訊排程、器樂／人聲合唱音色、1 小節預備拍、即時 BPM 調整、節拍器、SATB 四聲部靜音／聚焦混音與視覺游標同步
- `src/components/ScoreRenderer.tsx`：VexFlow 4 SVG 渲染、每行 4 小節響應式換行、鋼琴大譜表與 SATB 合唱縮譜（雙符桿方向與防碰撞排版）、游標高亮與消失小節淡出
- `src/components/ConfigWizard.tsx` / `PracticeStudio.tsx` / `PracticeToolbar.tsx` / `ChallengeBanner.tsx`：設定精靈、練習工作台、視奏挑戰模式與鍵盤快捷鍵

## 快捷鍵

進入練習介面後支援以下鍵盤快捷鍵：

- `Space`：播放 / 暫停（挑戰模式讀譜倒數中按下可立即開彈）
- `N`：一鍵生成下一題
- `R`：重頭播放本題

## 常用指令

```bash
# 安裝相依套件
npm install

# 啟動開發伺服器（http://localhost:3000）
npm run dev

# 執行 Vitest 單元測試與 33,600 份樂譜壓力測試
npm test

# 執行 Production 建置與 TypeScript 檢查
npm run build
```
