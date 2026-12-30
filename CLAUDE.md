# CLAUDE.md — Bilingo Video（原名 Live Bilingo，2026-12-29 改名；自用版同名、圖示不換）

**動手修改前，先照 `AGENTS.md`「AI 協作規則」更新，並查「施工中」和「中途接手」的牌子。**

@AGENTS.md

> **目前現況與待做**：Notion 工程筆記 › App 現況 › [Live Bilingo 雙語影音英語學習](https://www.notion.so/42f0442df2d8815b8105ef9d36ecd779)（所有入口共用，負責顧問小架）。開工前先讀；完成會改變 App 狀態的工作（合併、發版、送審、審核結果、封測人數、AdMob 狀態）後，照「App 現況｜維護規則」更新該頁。程式與固定決定仍以本檔為準。

依 GitHub `yangeden01/live-bilingo-app-v2` 與 Play Console 驗證，日期 2026-11-02；2026-11-21 更新 CI 與簽署（第一組安全修正）。`main` 為 `91456d4`，`radio-selfuse` 為 `e209ecc`。

未驗證：本機未實際建置；`radio-selfuse` 只比對差異，未逐檔閱讀；GitHub Secrets 內容無法查看。

## 工作規則

1. **不得影響已上架的 App 與已安裝的使用者。** 遷移一律新舊並行，舊路徑要等舊版不再依賴才移除。
2. **使用者要求修改時才改程式、CI 或 repo。** 檢查發現問題時只回報，不主動修改。
3. **YouTube 模式的優化要同時更新兩個版本**，`main` 保留廣告，`radio-selfuse` 維持無廣告。
4. 未經確認不得提交、推送、部署、刪除或覆蓋資料。
5. 不得顯示、提交或分享 API Key、密碼、Secret 與簽署金鑰。
6. 使用繁體中文。修改前先檢查現況，修改後執行必要測試。

**本檔是唯一規則來源。** `AGENTS.md` 已改為指向本檔（2026-11-21）。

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
| 版本 | 291 / 2.9.1 | 275 / 2.7.5 |
| YouTube 模式 | 有 | 有，應與上架版相同 |
| 廣播即時字幕與翻譯 | 無 | 有 |
| 廣告 | AdMob 插頁等 | 無 |
| 發布 | Google Play | 自行安裝 APK |

- `main` 不得加入廣播模式，`radio-selfuse` 不得加入廣告。
- 目前兩版的 YouTube 程式尚未一致（例如 `MainScreen.kt`），第一次同步時要先處理落差。
- `YouTubeNewsManager.kt` 已於 2026-12-04 同步（工作分支 `ccr-3a97c606-x7kig5-selfuse`，自用版 264／2.6.4，含 11-23 的全螢幕字幕修正，尚未合併；263 已被 `ccr-4011045b-ofi16b-selfuse` 用掉）：自用版原本沒有檢查字幕，會列出沒有英文字幕的影片。兩版應保持完全相同，自用版建構時要傳 `context`。每日清單的產生腳本與排程只放 `main`。
- `full-featured-radio` 是舊分支，不在維護範圍。

### 維護注意

- **兩分支沒有共同祖先，不能 merge。** 修改要分別移植並各自驗證，並排除廣告與廣播相關程式。
- **共用同一個後端**（`src/utils/apiUrl.ts` 相同）。後端變更會同時影響兩版，也要相容上架舊版。
- **CI 與簽署腳本兩邊都有**，但目前內容已不同：`main` 已於 2026-11-21 移除 AI 自動修復、AI Studio 拉取與 Releases 發布，`ensure_keystore.py` 改為只從 Secrets 解碼到 repo 外；`radio-selfuse` 尚未同步。
- CI 在 `main` push 時自動觸發，`radio-selfuse` 要手動 dispatch。
- `main` 不再發布 GitHub Releases；`radio-selfuse` 的 workflow 仍會發布到 `latest`／`bilingo-radio.apk`。

## 架構

Android 原生外殼以 WebView 載入 React 前端，前端呼叫遠端 Node 後端。

- 前端 `src/`：React 19、Vite 6、Tailwind 4。
- 後端 `server.ts`、`server/`：Express + ws，整合 Gemini、Groq Whisper、Deepgram、YouTube 字幕與新聞探索。
- **名稱與圖示**（2026-12-29 Eden）：YouTube 品牌規定不准 App 名稱含「YouTube」、不准圖示像 YouTube（紅色方塊加白色播放三角形）；說明文字可以寫「適用於 YouTube」。圖示正本 `public/icon.svg`（藍紫 B 加播放鍵），手機、網頁、商店都是同一張。
- Android `android/`：Kotlin、Compose。`MainScreen.kt` 以 `WebViewAssetLoader` 載入前端（`https://appassets.android.com`，不可更改，否則已安裝使用者的 localStorage 會遺失；主畫面只允許這個網域，其他網址交給外部 App 開啟），另有原生 `youtube/`、`stt/`、`translation/`、前景服務與桌面小工具；`main` 另有 `ads/`。
- `android/app/src/main/assets/` 是建置產物，不要手改。`npm run build` 最後由 `scripts/sync-android-assets.mjs` 從 `dist/` 複製**一份**（2026-11-21 起不再複製 `assets/www/`），並排除 `server.cjs`、sourcemap、商店宣傳圖、憑證等 App 用不到的檔案；APK 內網頁約 2.6 MB（原本 13 MB）。CI 只跑 `npm run build`，不另外 cp。
- Play 商店宣傳圖與截圖放在 repo 根目錄 `store-assets/`，不放 `public/`（`public/` 的檔案會被打包進 APK）。
- AGP 8.5.0、Kotlin 2.0.0、Gradle 8.7、JDK 17、compileSdk/targetSdk 36、minSdk 24。
- WebView 黑屏問題見 `docs/WEBVIEW_BLACKSCREEN_AND_API_ROOTCAUSE.md`。
- **背景暫停（僅 `main`）**：`MainActivity.onPause` 在網頁的背景處理跑完後暫停 WebView 與計時器；但桌面小工具正在播放廣播（`isBackgroundAudioActive`）時不暫停。`radio-selfuse` 需要背景播放，**不要移植**這項。
  - 全螢幕廣告顯示中（`AdManager.isFullScreenAdShowing`）不可呼叫 `pauseTimers()`：它會停掉整個 App 的 WebView，廣告會凍結、沒有關閉鈕也不發獎勵（2.7.7～2.8.2 有此問題）。
- **廣告規則（僅 `main`）**：
  - 插頁廣告只在影片自然播完時觸發，不可放在使用者點選動作之後（例如換片）。
  - 獎勵廣告一律走 `AdManager.requestRewardedAd`，播放前由 `RewardConsentDialog` 說明獎勵並取得同意。
  - 底部橫幅（`BottomBannerAd.kt`，286 起）：固定在畫面最下方，和底部工具列隔 40dp 避免誤按（288 起；286～287 是 8dp，2026-12-21 平板／手機實測太近）；VIP 免廣告期間、影片全螢幕、手機橫放時不顯示，鍵盤打開時隱藏並暫停。`PROD_BANNER_ID` 空白時上架版不顯示橫幅，不可拿測試 ID 或其他版位頂替。
  - 測試裝置代碼跟簽署金鑰有關：Play 版的代碼要在裝 Play 版的裝置上看 logcat 的 `setTestDeviceIds` 取得，debug 版的代碼不能通用。
  - 廣告請求要等 Google 同意聲明（UMP）的 `canRequestAds()`。AdMob 後台沒有發布歐洲法規訊息時，UMP 仍會放行廣告，所以**上架前要先發布訊息**。
  - 在台灣測試同意視窗：`./gradlew assembleDebug -PumpDebugEea=true`（只在測試廣告的建置、已登記的測試裝置有效）。
- **從「日月記得」進來直接全螢幕**：ACTION_SEND 帶 `com.bilingo.radio.extra.FULLSCREEN`＝true 才生效（`src/utils/sharedVideo.ts`、`MainActivity.coverUntilFullscreen`）。只對那一支有效，等同按下全螢幕鍵（轉直不會離開），離開後照原本規則；不可存成設定。沒有標記的進入方式（直接打開、YouTube 分享、App 內點影片）不得改變。檢查：`npx tsx scripts/verify-shared-video.ts`。
- **從日月記得的商店連結新安裝**（`InstallSource.kt`，Play Install Referrer）：全新安裝、24 小時內、第一次打開時讀一次安裝來源，格式 `utm_source=solumemo&utm_medium=memo&yt=<影片 ID>` 才會全螢幕播那支；更新版本或其他來源不受影響。單元測試 `InstallSourceTest`；測試版可放 `files/test_referrer` 模擬（只在 debug 有效）。真正的安裝來源只能用從 Play 安裝的版本測。合併到 `main` 會連同 `public/privacy.html` 一起公開。
- **相關 App 連結**（2026-12-29 Eden：用 App 帶 App）：隱私權政策旁，點了才展開，不把影片往下推（`YouTubeBilingualView.tsx` 的 `OWN_APPS`、`MainScreen.kt` 的 `openOwnApp`）。只放 Google Play 已公開的自家 App，裝了直接開、沒裝開商店頁；新增一個要同時加 manifest 的 `<queries>`，並更新 Notion「App 關聯表」。不做橫幅、不自動跳窗。
- **意見回饋**（2026-12-29 Eden：所有 App 都用 harrelson.yang@gmail.com）：在「相關 App 連結」旁，打開郵件 App 並填好版本與手機型號（文字在 `YouTubeBilingualView.tsx` 的 `FEEDBACK_TEXTS`，信箱在 `MainScreen.kt` 的 `openFeedback`）。隱私權政策用同一個信箱。
- WebView 渲染程序崩潰時銷毀舊 WebView 並 `recreate()` Activity（舊做法對死掉的 WebView 再 `loadUrl` 會黑屏）。
- 應用程式內更新下載完成後詢問是否重新啟動；選「稍後」就在 App 進入背景（且沒在播放廣播）時安裝。
- 翻譯全部失敗時回傳空字串（畫面顯示未翻譯），不再回傳寫死的假中文或英文原文。
- 字幕卡片 `BilingualSubtitleCard` 用 `React.memo`；`YouTubeBilingualView` 以固定參照的回呼（`getCardCallbacks`，透過 ref 讀最新狀態）傳入，新增卡片回呼時要沿用這個模式，否則 memo 失效或讀到舊狀態。
- **分享連結帶秒數**（`t=` 或 `start=`，`src/utils/youtubeUrl.ts` 的 `extractYouTubeStartSeconds`）：從那一秒開始播，沒帶就從頭。影片隨手記匯出選單的「用 Bilingo 學英文」靠這個接續播放。檢查：`npx tsx scripts/verify-start-time.ts`。
- **返回鍵**：新增彈出視窗時，要在提前 return 之前呼叫 `useBackHandler(isOpen, onClose)`（`src/utils/backHandler.ts`），否則按返回鍵會直接離開 App。
- **字典**：例句與音標只用來源真的有的（`src/utils/dictionaryLookup.ts`），查不到就留空，不可用固定句型或拼字代替。舊版存進生字本的假例句由 `src/utils/legacyExamples.ts` 隱藏。
- **獎勵廣告**：要等廣告關閉才回報結果，等待上限不可短於廣告長度（2.8.3 用 60 秒，看完仍被判定失敗）。
- 全域例外處理：主執行緒例外一律交給系統（產生當機報告），只略過背景執行緒例外。前景服務每個 `onStartCommand` 路徑都先 `startForeground()`。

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

（需要先用 `npm run dev` 開本機後端）

```bash
npx tsx scripts/verify-user-check.ts
```

```bash
cd android && ./gradlew assembleDebug
```

- `package-lock.json` 與 `package.json` 不同步，`npm ci` 會失敗；CI 靠 `npm ci || npm install` 退回。
- `npm run build` 含 `rm`、`cp`，Windows 要用 Git Bash。切換分支後要重跑。
- 本機需要 JDK 17 與 SDK 36；Windows clone 需要 `git config core.longpaths true`。
- release 版只能由 CI 建置（上傳金鑰只在 GitHub Secrets）。
- `scripts/deploy.sh`（會 `git add -A`、`push --force`、`rm -rf .git`）已於 2026-11-21 從 `main` 刪除；`radio-selfuse` 仍有，不要使用。
- `main` 已刪除只屬於廣播功能、或完全沒被引用的前端檔案（21 個，約 9,100 行，例如 `Material3AndroidFrame.tsx`、`useRadioAudio.ts`、`SttLatencyDebugPanel.tsx`）與 Kotlin 類別（`RadioSubtitleViewModel` 等 5 個）。`radio-selfuse` 仍在使用其中部分檔案，**不要把這些刪除移植過去**。
- `bun.lock` 已刪除，只用 npm。

CI：`.github/workflows/build-android.yml` 建置 AAB、APK，跑模擬器測試，產物放在 Artifacts。它**不會**上傳 Play，也**不會**發布 GitHub Releases。
- 權限 `contents: read`；不會自動修改或推送程式（`ai_self_heal.py`、`fetch_ai_studio_code.py` 已刪除，原本可能把真正的上傳金鑰 `git add` 進公開 repo）。
- 「Show Upload Key Fingerprint」步驟印出 AAB 簽署憑證 SHA-256，上傳前核對是否為 `8C:C5:8E:38…`（2026-12-04 起；之前是 `95:EB:CD:8A…`）。

每日新聞清單：`.github/workflows/youtube-news-feed.yml` 每天 UTC 08:17（YouTube 配額重置後）執行 `scripts/generate-youtube-news-feed.mjs`，把驗證過的新聞探索影片發布到 GitHub Pages（`https://yangeden01.github.io/live-bilingo-app-v2/youtube-news-feed.json`）。
- 需要 Pages 來源設為「GitHub Actions」，以及 Secret `YOUTUBE_API_KEY`（建議用另一個 Google Cloud 專案的新 Key，配額與 APK 內寫死的舊 Key 分開）。
- 驗證通過少於 20 則（例如配額用完）時不部署，線上保留前一份。門檻原本是 30，但多數新聞與脫口秀影片只有自動字幕，API 的 `caption` 為 false，2026-12-04 實測 150 則候選只有 32 則通過，所以降到 20。App 端 `SHARED_FEED_MIN_VIDEOS` 同為 20（282／265 起）；281／264 以前是 30，收到 20～29 則的清單時會改走舊路徑。
- 頻道清單與過濾規則是從 `YouTubeNewsManager.kt` 移植的，兩邊修改要同步。例外：`EXTRA_CHANNELS`（以 handle 在執行時查頻道 ID，每個 1 單位）與候選上限 50／300（App 端是 20／150）只用於產生清單，App 的舊路徑沒有。
- 每次執行的記錄有「各頻道（通過／候選）」，長期 0 通過的頻道可以移除，通過率高的可以加進來。
- 同一個 workflow 也發布隱私權政策 `https://yangeden01.github.io/live-bilingo-app-v2/privacy.html`，來源是 `public/privacy.html`（中英雙語）。Pages 每次部署會整站取代，兩個檔案要一起放。改政策後要等下次排程，或手動執行 workflow 才會上線。App 內「隱私權政策」連結指向這個網址，**不可改路徑**。新增廣告、權限或第三方服務時要同步更新政策與 Play 資料安全表單。
- 權限只有 `contents: read`，部署工作另有 `pages: write`、`id-token: write`，不會修改或推送程式。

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
- 新聞探索（2.8.0 起）：`YouTubeNewsManager.fetchRecentNews` 先下載每日共用清單（1 小時內用本機副本，可接受 3 天內的清單），拿不到才走舊路徑（每台手機自己 RSS＋14 次 search，約 1,400 單位配額，全球每天約 7 次就用完）。後端 `server/youtubeNewsDiscoveryService.ts` 也有每日快照，但 App 連不到後端，用不上。
- 2026-11-21 起：App 內（偵測 `AndroidBridge`）不再執行每 3 秒的 `/api/version` 輪詢（AI Studio 開發用的更新提醒）。後端呼叫失敗一次後，10 分鐘內直接跳過（`src/utils/apiUrl.ts` 的 `isBackendTemporarilyDown`，`safeApiFetch`、新聞探索、字典都適用），之後自動再試；後端本身未移除。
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
- Play 上傳金鑰 SHA-256：`8C:C5:8E:38…C2:E9:AF:A8`（`CN=Live Bilingo Upload, O=Eden Yang, C=TW`）。2026-11-23 之後由使用者在 Play 重設並換進 GitHub Secrets；2026-12-04 以此金鑰簽署的 281 上傳 Play 成功，確認已生效。
- 舊上傳金鑰 `95:EB:CD:8A…83:F9:F1`（`CN=Bilingo, OU=Radio…`）已停用；11-23 以前的建置（含 280）用它簽署。
- 舊的 `upload_certificate.pem`（`6C:E1:8C:05…`，不是現行上傳憑證）已於 2026-11-21 刪除。
- 上傳金鑰只放在 GitHub Secrets（`RELEASE_KEYSTORE_BASE64`、`RELEASE_STORE_PASSWORD`、`RELEASE_KEY_PASSWORD`、`RELEASE_KEY_ALIAS`）。`android/app/ensure_keystore.py` 解碼到 `$RUNNER_TEMP` 並驗證，透過 `RELEASE_KEYSTORE_PATH` 交給 `build.gradle.kts`；缺少或無效時 CI 直接失敗，**不會產生新金鑰**、沒有寫死的預設密碼。
- 損毀的 `release.keystore`、`temp.p12` 已於 2026-11-21 刪除；`.gitignore` 排除 `*.keystore`、`*.jks`、`*.p12`。debug 版改用 Android 預設 debug 金鑰。
- 自用版也由同一組 Secrets 簽署，2.6.4（264）起改用新金鑰，無法覆蓋安裝舊金鑰簽署的自用版，要先解除安裝（資料會清除）。
- 不得升級或更換應用程式簽署金鑰。上傳金鑰遺失時，可在 Play Console 申請重設。

### 版本

- versionCode 寫死在 `android/app/build.gradle.kts`，CI 不會自動遞增。
- Play 正式版為 290（2.9.0），2026-12-30 發布（100%、所有國家）。控管型發布為開啟：之後每次審查通過，都要到 Play Console「發布總覽」按發布才會上線。
- 程式碼目前 291（2.9.1，相關 App 連結展開時，返回鍵先收起清單 BLG-26；2026-12-30 發布到內部測試軌，Note10+ 從 Play 更新驗證通過；同日送審正式版 100%，審查中，控管型發布開啟，審過要手動按發布）。290（2.9.0，分享連結帶秒數時從那一秒播、相關 App 連結、意見回饋；2026-12-29 送審，2026-12-30 發布）。289（2.8.9，改名 Bilingo Video、換藍紫圖示；2026-12-29 送審並通過審查，對應提交 4120ab8）。288（2.8.8，底部橫幅上方留白 8dp → 40dp，避免誤按「最佳閱讀畫面」「回歸即時」時點到廣告；2026-12-22 發布）。287（2.8.7，從「日月記得」進來的影片直接全螢幕、從它的商店連結新安裝時第一次打開就播那支；2026-12-20 打包，先上內部測試軌，尚未送審正式版）。286（2.8.6，底部橫幅廣告：插頁只在影片自然播完才出現，開整片循環時永遠不出現，7 天 14 次請求只曝光 1 次；正式單元 AdMob「bottom_banner」；平板 Tab S8+ 加入 `MY_TEST_DEVICE_IDS`；S25 只用 debug 測試廣告確認位置，全螢幕／橫放／VIP／鍵盤時收起只在 CI 模擬器測過）。285（2.8.5，介面整理：選簡體時整個介面一起換、「最佳閱讀畫面」浮動鍵改成底部小膠囊、上架版移除「廣播」字樣、精選頻道標題不再被截斷、測驗卡進度條、獎勵廣告說明不再寫「一則」）。284（2.8.4，麻瓜試用回報修正：獎勵廣告看完不開匯出、返回鍵直接離開 App、字典假例句與假音標、匯出全大寫；並含換片後影片總長修正）。283（2.8.3，AdMob 合規修正：移除換片插頁廣告、歐洲同意流程、獎勵廣告先說明；修正全螢幕廣告凍結；App 內加隱私權政策連結）。282（2.8.2，未上 Play，修正 5 個新聞頻道 ID：WIRED、CNET、Financial Times、Associated Press、The Economist，原本 RSS 與 API 都回 404；自用版同步為 265／2.6.5）。281（2.8.1，新聞探索改用每日共用清單，並含 11-23 分支 `ccr-4011045b-ofi16b` 的全螢幕字幕大小寫修正；尚未實機測試）。2026-12-04 由工作分支 `ccr-3a97c606-x7kig5` 的 CI 建置後直接送審正式版、全面推出（未經內部測試軌，當時控管型發布為關閉），程式尚未合併進 `main`。280（2.8.0）已被 11-23 那個分支用掉並上傳到 Play，該分支未合併進 `main`。279（2.7.9，manifest 把 `android.hardware.screen.portrait` 標為選用：2.7.8 升級正式版時 Play Console 以「硬體功能需求限制適用範圍」擋下送審）。278（2.7.8，第三組瘦身與清理）已發布到內部測試軌（2026-11-22），實機測試通過。277（2.7.7）為第二組耗電／當機／假翻譯修正。276（2.7.6）為第一組安全修正。2026-11-02 時 Play 正式版為 267（2.6.7），178 個國家全面推出。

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
3. 從 Artifacts 下載 `app-release-apk`，實機驗證。
4. 檢查 `latest` Release 是否被覆蓋。
