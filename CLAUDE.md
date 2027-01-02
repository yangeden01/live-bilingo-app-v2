# CLAUDE.md — Bilingo Video（原名 Live Bilingo，2026-12-29 改名；手機上和上架版同名，靠圖示分辨：自用版是藍紫廣播塔，上架版是藍紫 B 字）

**動手修改前，先照 `AGENTS.md`「AI 協作規則」更新，並查「施工中」和「中途接手」的牌子。**

@AGENTS.md

依 GitHub `yangeden01/live-bilingo-app-v2` 與 Play Console 驗證，日期 2026-11-02。`main` 為 `91456d4`，`radio-selfuse` 為 `e209ecc`。

未驗證：本機未實際建置；`radio-selfuse` 只比對差異，未逐檔閱讀；GitHub Secrets 內容無法查看。

## 工作規則

1. **不得影響已上架的 App 與已安裝的使用者。** 遷移一律新舊並行，舊路徑要等舊版不再依賴才移除。
2. **使用者要求修改時才改程式、CI 或 repo。** 檢查發現問題時只回報，不主動修改。
3. **YouTube 模式的優化要同時更新兩個版本**，`main` 保留廣告，`radio-selfuse` 維持無廣告。
4. 未經確認不得提交、推送、部署、刪除或覆蓋資料。
5. 不得顯示、提交或分享 API Key、密碼、Secret 與簽署金鑰。
6. 使用繁體中文。修改前先檢查現況，修改後執行必要測試。

**本檔是唯一規則來源。** `AGENTS.md` 已改為指向本檔（自用版 2026-11-22）。

## 新工作階段的分支設定

雲端工作階段預設從 `main` 開出 `ccr-*` 工作分支。

- 使用者說要改**自用版**時，先把工作分支切到 `radio-selfuse` 再動手：
  ```bash
  git fetch origin +refs/heads/radio-selfuse:refs/remotes/origin/radio-selfuse
  git checkout -B <工作分支> origin/radio-selfuse
  git branch --unset-upstream
  ```
  切換前先確認工作分支沒有未提交或未推送的修改。
- 改**上架版**時，直接在工作分支上改（基底是 `main`）。
- 沒說改哪一版時，先問使用者。
- 遠端另有同名**標籤** `radio-selfuse`（指向舊提交 `32bae92`），一律用 `refs/heads/radio-selfuse`，不要只寫 `radio-selfuse`。
- 修改先推到 `ccr-*` 工作分支，不直接推到 `main` 或 `radio-selfuse`。
- 工作告一段落前要推送；雲端環境閒置後會被回收，未推送的修改會遺失，手機接續時也拿不到。

## 兩個版本

| | 上架版 | 自用版 |
|---|---|---|
| 分支 | `main` | `radio-selfuse` |
| applicationId | `com.bilingo.radio` | `com.bilingo.radio.internal` |
| 版本 | 288 / 2.8.8 | 278 / 2.7.8 |
| YouTube 模式 | 有 | 有，應與上架版相同 |
| 廣播即時字幕與翻譯 | 無 | 有 |
| 廣告 | AdMob 插頁等 | 無 |
| 發布 | Google Play | 自行安裝 APK |

- `main` 不得加入廣播模式，`radio-selfuse` 不得加入廣告。
- 目前兩版的 YouTube 程式尚未一致（例如 `YouTubeNewsManager.kt`、`MainScreen.kt`），第一次同步時要先處理落差。
- `full-featured-radio` 是舊分支，不在維護範圍。

### 維護注意

- **兩分支沒有共同祖先，不能 merge。** 修改要分別移植並各自驗證，並排除廣告與廣播相關程式。
- **共用同一個後端**（`src/utils/apiUrl.ts` 相同）。後端變更會同時影響兩版，也要相容上架舊版。
- **CI 與簽署腳本兩邊都有**：`ensure_keystore.py` 與 `build.gradle.kts` 的簽署設定兩邊相同（自用版 2026-11-22 移植）。workflow 不同：自用版仍發布 APK 到 GitHub Releases（`latest`），沒有廣告測試 APK。
- CI 在 `main` push 時自動觸發，`radio-selfuse` 要手動 dispatch。
- 兩邊 workflow 都發布到 `latest` 與 `bilingo-radio.apk`，自用版建置可能蓋掉上架版的 Release 檔（不影響 Play）。

## 架構

Android 原生外殼以 WebView 載入 React 前端，前端呼叫遠端 Node 後端。

- 前端 `src/`：React 19、Vite 6、Tailwind 4。
- 後端 `server.ts`、`server/`：Express + ws，整合 Gemini、Groq Whisper、Deepgram、YouTube 字幕與新聞探索。
- Android `android/`：Kotlin、Compose。`MainScreen.kt` 以 `WebViewAssetLoader` 載入前端，另有原生 `youtube/`、`stt/`、`translation/`、前景服務與桌面小工具；`main` 另有 `ads/`。
- `android/app/src/main/assets/` 與 `assets/www/` 是建置產物，不要手改。
- AGP 8.5.0、Kotlin 2.0.0、Gradle 8.7、JDK 17、compileSdk/targetSdk 36、minSdk 24。
- **分享連結帶秒數**（`t=` 或 `start=`，`src/utils/youtubeUrl.ts` 的 `extractYouTubeStartSeconds`）：從那一秒開始播，沒帶就從頭。影片隨手記匯出選單的「用 Bilingo 學英文」靠這個接續播放。檢查：`npx tsx scripts/verify-start-time.ts`。
- **意見回饋**：左上角模式選單最下面，開郵件 App 並填好版本與手機型號，沒有郵件 App 就複製信箱。收件人 `harrelson.yang@gmail.com`（Eden 2026-12-29：所有 App 都用這個）寫在 `MainScreen.kt` 的 `openFeedback`，文字在 `src/App.tsx`；`public/privacy.html` 的信箱要一致。
- WebView 黑屏問題見 `docs/WEBVIEW_BLACKSCREEN_AND_API_ROOTCAUSE.md`。
- WebView 主畫面只允許 `https://appassets.android.com`（不可更改，否則已安裝使用者的 localStorage 會遺失），其他網址交給外部 App 開啟；`allowFileAccess`／`allowContentAccess` 關閉。自用版 `mixedContentMode` 維持 ALWAYS_ALLOW（有 http 電台串流），上架版為 COMPATIBILITY_MODE。

## 建置

```bash
npm install --no-package-lock
```

```bash
npm run lint
```

```bash
npm run build
```

```bash
npm run test:subtitles
```

```bash
cd android && ./gradlew assembleDebug
```

- `package-lock.json` 與 `package.json` 不同步，`npm ci` 會失敗；CI 靠 `npm ci || npm install` 退回。
- `npm run build` 含 `rm`、`cp`，Windows 要用 Git Bash。切換分支後要重跑。
- 本機需要 JDK 17 與 SDK 36；Windows clone 需要 `git config core.longpaths true`。
- release 版只能由 CI 建置（上傳金鑰只在 GitHub Secrets）。
- `scripts/deploy.sh` 已於 2026-11-22 從自用版刪除（`main` 於 2026-11-21 刪除）。

CI：`.github/workflows/build-android.yml` 建置 AAB、APK，跑模擬器測試，成功且分支是 `radio-selfuse` 時才發布 APK 到 GitHub Releases（`latest`／`bilingo-radio.apk`；工作分支跑 CI 不會發布）。它**不會**上傳 Play，也**不會**修改或推送程式（2026-11-22 刪除 `ai_self_heal.py` 與 AI Studio 拉取）。權限只有 `contents: write`（發布 Release 用）。
- 「Show Signing Certificate Fingerprint」步驟印出簽署憑證 SHA-256，應為上傳金鑰 `8C:C5:8E:38…`（自用版與上架版同一把，已安裝的自用版才能直接更新）。

## 現況

### 主要風險（依優先順序）

1. YouTube 字幕依賴非官方的 InnerTube API，變動時主功能會失效，也有服務條款風險。
2. 翻譯依賴免費的非官方端點，可能被限流或停用。
3. 公開 repo 與 APK 內有寫死的金鑰。
4. AI Studio 後端：只影響次要功能，風險較低。

### 後端

- `BACKEND_URL` 指向 AI Studio 預覽服務（`ais-pre-*.run.app`），匿名請求會被導向 AI Studio 登入，所以 APK 內對後端的呼叫通常不會成功。
- `main` 的主流程不靠後端：YouTube 字幕、翻譯、新聞探索都走 `AndroidBridge` 原生路徑；字典與發音有備援。
- 只走後端的是版本檢查、回報與除錯面板，失效不影響主流程。
- `radio-selfuse` 的電台管理 API（`/api/repair-stations`、`/api/set-active-station`、`/api/clear-subtitles-history`）在被擋時的影響未實測。
- 不要移除舊後端；現階段也不需要急著遷移。

以上依程式碼判斷，未量測實際網路請求。

### API 金鑰

- 後端以環境變數讀取 `GEMINI_API_KEY`，但 Play 版的翻譯不使用 Gemini，走 GTX、Clients5、MyMemory。不得把 Gemini Key 打包進 APK。
- 公開 repo 中有寫死的 Deepgram token、YouTube Data API Key 與 Groq key（`RadioStreamSttManager.kt`，以數字陣列隱藏，一般掃描抓不到）；`/api/deepgram-config` 也會回傳 Deepgram token。
- **不得直接撤銷舊金鑰**，已發布的 App 可能仍在使用。先建新路徑、發新版，舊版用量降低後再撤銷；若確認遭盜用，由使用者決定。
- YouTube Data API Key 影響上架版新聞探索；Groq 與 Deepgram key 主要影響自用版廣播，對上架版的影響尚未確認。

### 簽署

- Play App Signing 已啟用。應用程式簽署金鑰 SHA-256：`A8:96:2A:09…1B:24:BD`。
- Play 上傳金鑰 SHA-256：`8C:C5:8E:38…C2:E9:AF:A8`（`CN=Live Bilingo Upload, O=Eden Yang, C=TW`）。2026-11-23 之後在 Play 重設並換進 GitHub Secrets；2026-12-04 以此金鑰簽署的上架版 281 上傳 Play 成功。2026-12-13 於 Play Console 核對一致。
- 舊上傳金鑰 `95:EB:CD:8A…83:F9:F1` 已停用。自用版 2.6.4（264）起改用新金鑰，無法覆蓋安裝舊金鑰簽署的自用版，要先解除安裝（資料會清除）。
- **repo 的 `upload_certificate.pem`（`6C:E1:8C:05…`）不是現行上傳憑證，不可用來比對。**
- 上傳金鑰只放在 GitHub Secrets（`RELEASE_KEYSTORE_BASE64`、`RELEASE_STORE_PASSWORD`、`RELEASE_KEY_PASSWORD`、`RELEASE_KEY_ALIAS`）。`android/app/ensure_keystore.py` 解碼到 `$RUNNER_TEMP` 並驗證，透過 `RELEASE_KEYSTORE_PATH` 交給 `build.gradle.kts`；缺少或無效時 CI 直接失敗，**不會產生新金鑰**、沒有寫死的預設密碼。debug 版改用 Android 預設 debug 金鑰。
- 損毀的 `release.keystore`、`temp.p12` 已於 2026-11-22 從自用版刪除；`.gitignore` 排除 `*.keystore`、`*.jks`、`*.p12`。
- 舊版 `ensure_keystore.py` 曾把金鑰庫 Base64 寫進 Actions 的執行摘要（Job summary）；舊的 workflow run 若還在，摘要裡可能仍有，要清除需刪除那些 run。
- 不得升級或更換應用程式簽署金鑰。上傳金鑰遺失時，可在 Play Console 申請重設。

### 版本

- versionCode 寫死在 `android/app/build.gradle.kts`，CI 不會自動遞增。
- 上架版（`main`）：Play 已使用到 267 以上，正式版版號以 `main` 的 CLAUDE.md 為準。
- 自用版：262（2.6.2，第一組安全修正移植）。
- 自用版：275（2.7.5，2026-12-29，改名 Bilingo Video、分享連結帶秒數；圖示換成藍紫：桌面是廣播塔，App 內影片模式是 B 字）。
- 自用版：276（2.7.6，2026-12-30，加意見回饋、隱私權政策信箱改成 harrelson.yang；模式選單開著時返回鍵只關選單）。
- 自用版：277（2.7.7，2027-01-02，字幕同步與斷句、12 句合併翻譯、雙語無限輪播、全螢幕獨立字幕大小、定時關閉、影片桌面小工具）。
- 自用版：278（2.7.8，2027-01-02，輪播有效期限改為依類別設定，只在 `src/utils/rotation.ts` 的 `categories` 改，Android 端不做日期過濾；平板橫放時切到影片模式不再自動進全螢幕，要開始播放才進）。

## 上架流程

1. 通過 `npm run lint`、`npm run test:subtitles`。
2. 遞增 `versionCode`、`versionName`。
3. 推送 `main`，等 CI 成功。
4. 確認「Show Upload Key Fingerprint」的 SHA-256 為上傳金鑰 `8C:C5:8E:38…`。
5. 從 Artifacts 下載 `app-release-aab`，上傳內部測試軌。
6. 實機驗證字幕、翻譯、廣告、後端連線與舊版升級。
7. 升級到正式版，分階段發布。
8. 使用者可見變更要同步更新隱私權政策與資料安全表單。

## 自用版流程

1. 遞增版本並通過檢查。
2. 手動 dispatch `build-android.yml`，分支選 `radio-selfuse`。
3. 確認「Show Signing Certificate Fingerprint」為 `8C:C5:8E:38…`，再從 Artifacts 下載 `app-release-apk`，實機驗證（要能直接覆蓋安裝舊版）。
4. 檢查 `latest` Release 是否被覆蓋。
