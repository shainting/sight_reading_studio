# SightRead Studio 雲端部署指南（Vercel + Cloudflare R2）

本文件提供將 **SightRead Studio** 部署至正式 HTTPS 環境（Vercel）並銜接 Cloudflare R2 靜態音色儲存的精簡步驟，確保行動端（iOS Safari / Android Chrome）能穩定啟用麥克風視唱錄音、螢幕常亮與 PWA 安裝。

---

## 1. 部署至 Vercel（HTTPS 與零設定 Next.js 建置）

1. 將專案推送至 GitHub／GitLab／Bitbucket，並於 [Vercel Dashboard](https://vercel.com/) 匯入 Repository（Framework Preset 自動偵測為 **Next.js**）。
2. 設定 **Environment Variables**（詳見 `.env.example`）：

| 環境變數 | 必填 | 說明 |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SOUNDFONT_BASE_URL` | 選填 | 外部樂器取樣檔基底 URL（如 `https://assets.yourdomain.com/soundfonts`）。**留空時自動使用內建 Tone.js 合成音色，無需先準備 R2 即可直接部署上線。** |

3. 確認建置指令維持預設：
   - Build Command：`npm run build`
   - Install Command：`npm ci`（或預設 `npm install`）
4. 部署完成後，Vercel 會自動核發 HTTPS 憑證（例如 `https://<your-app>.vercel.app` 或自訂網域），瀏覽器即可正常啟用 `getUserMedia` 麥克風錄音、Screen Wake Lock 與 PWA Service Worker。

> **提醒**：開發模式（`npm run dev`）不會註冊 `/sw.js` 以避免干擾熱重載；正式部署（`NODE_ENV=production` + HTTPS）會自動註冊輕量 App Shell Service Worker（不攔截 Web Worker、音訊串流與 API）。

---

## 2. Cloudflare R2 音色資源設定（選配，對應百人規模零流量費架構）

當未來需要切換為真實樂器取樣（MP3）時，只需將檔案上傳至 R2 並填入 `NEXT_PUBLIC_SOUNDFONT_BASE_URL`，**無需修改程式碼**（系統已實作按當前樂器按需載入 `Lazy Load`，失敗自動回退合成音源）。

### 2.1 建議目錄結構
與 `src/engine/soundfontConfig.ts` 對應，將 MP3 檔上傳至 R2 Bucket 的 `soundfonts/` 路徑下（升記號採 `s` 命名避開 URL `#` 編碼）：

```text
soundfonts/
  piano/   A2.mp3, C3.mp3, Fs3.mp3, A3.mp3, C4.mp3, Fs4.mp3, A4.mp3, C5.mp3, Fs5.mp3, C6.mp3
  violin/  G3.mp3, C4.mp3, G4.mp3, C5.mp3, G5.mp3, C6.mp3
  cello/   C2.mp3, G2.mp3, C3.mp3, G3.mp3, C4.mp3, G4.mp3
  vocal/   C2.mp3, G2.mp3, C3.mp3, G3.mp3, C4.mp3, G4.mp3, C5.mp3, G5.mp3
```

### 2.2 綁定公開網域（Custom Domain）
1. 於 Cloudflare Dashboard → **R2 Object Storage** 建立 Bucket（例如 `sightread-assets`）。
2. 進入 Bucket → **Settings → Public Access → Custom Domains**，綁定子網域（例如 `assets.yourdomain.com`）。
   - 強烈建議使用 Custom Domain（而非 `r2.dev` 測試網址），以享有 Cloudflare Edge 快取與高併發速率上限。
3. 於 Vercel 環境變數設定：
   ```env
   NEXT_PUBLIC_SOUNDFONT_BASE_URL=https://assets.yourdomain.com/soundfonts
   ```

### 2.3 R2 CORS Policy 設定
進入 Bucket → **Settings → CORS Policy**，貼入以下規則（請將 `https://your-production-domain.com` 替換為實際 Vercel／正式網域）：

```json
[
  {
    "AllowedOrigins": [
      "https://your-production-domain.com",
      "https://*.vercel.app",
      "http://localhost:3000"
    ],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "Origin", "Accept"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "ETag"],
    "MaxAgeSeconds": 86400
  }
]
```

### 2.4 Cache-Control 與 Cloudflare Edge 快取設定
- **物件中繼資料（Object Metadata）**：上傳取樣檔至 R2 時設定 `Cache-Control: public, max-age=31536000, immutable`（若使用 `rclone`／Wrangler／AWS CLI 同步，加上 `--cache-control "public, max-age=31536000, immutable"`）。
- **Cloudflare Cache Rules（選配加強）**：於 Cloudflare 網域 → **Caching → Cache Rules** 新增規則：
  - 條件：`Hostname equals assets.yourdomain.com` 且 `URI Path starts with /soundfonts/`
  - 動作：**Eligible for cache**，Edge TTL 設為 `1 year`（`Respect origin` 或 `Override 31536000s`），Browser TTL 設為 `Respect origin`。
- 若改放本機 `public/soundfonts/`，`next.config.ts` 已內建 `Cache-Control: public, max-age=31536000, immutable` 標頭。

---

## 3. 行動端實機與 PWA 驗收清單

部署至 HTTPS 網址後，建議於 iOS Safari 與 Android Chrome 逐項確認：

1. **首點解鎖與播放**：首次點擊「播放」、「給起音」或五線譜音符時立即出聲，無靜音卡住。
2. **螢幕常亮（Wake Lock）**：播放、倒數或視唱錄音期間手機不自動熄屏；切到背景再切回前景仍維持常亮；停止後自動釋放。
3. **麥克風與內建 WebView 防呆**：
   - 拒絕權限時顯示網址列重新開啟麥克風之指引。
   - 在 LINE / Instagram 內建瀏覽器開啟連結時，提示改用 Chrome 或 Safari 開啟。
4. **響應式排版與觸控體驗**：
   - 手機直向（`< 640px`）五線譜維持每行 2 小節；橫放／平板自動流暢切換至每行 4 小節。
   - 評分結果頁點擊任一已評分音符彈出底部診斷資訊條，點擊空白處關閉；切換至 Piano Roll 時 16 小節長曲目正常繪製不變白，手指左右滑動順暢不誤觸縮放。
5. **PWA 安裝與 Android 封裝準備**：
   - 確認 `/manifest.webmanifest` 與 `/icons/icon-192x192.png`、`/icons/icon-512x512.png`、`/icons/icon-maskable-512x512.png`、`/icons/icon-monochrome.svg` 均可正常讀取（`200 OK`）。
   - 後續使用 Bubblewrap / TWA 封裝 Android App 時，可直接以 `/icons/icon-monochrome.svg` 產生 Android Adaptive／Themed 圖示。
