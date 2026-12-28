# AGENTS.md

本專案的所有規則、建置與上架流程都寫在 [CLAUDE.md](CLAUDE.md)，任何 AI 助理（Claude、Codex、Gemini、Copilot 等）都請以 CLAUDE.md 為準。

重點：
- 不得自動 push 到 `main` 或 `radio-selfuse`；修改先推到工作分支，由使用者決定是否合併。
- 不得執行 `scripts/deploy.sh`（會強制推送、改全域 git 設定、刪除 `.git`）。
- 不得顯示、提交或分享任何 API Key、密碼、Secret 或簽署金鑰。
- 上傳金鑰只放在 GitHub Secrets，repo 內不放任何金鑰檔。

## 開工前

- 先把 CLAUDE.md 整份讀完。讀檔出現「存取被拒」時，申請在沙箱外執行同一個指令；還是讀不到就停下來告訴 Eden。
- 先看 `git status` 和目前分支。有別人沒提交的修改，或停在別的工作分支，就停下來問，不要在上面接著改。同一時間只讓一個 AI 改同一個資料夾。
- 沒說改上架版（`main`）還是自用版（`radio-selfuse`）就先問。兩個分支不能 merge；YouTube 模式的修改兩版都要各做一次、各自驗證，回報時寫明兩版各做到哪。

## Codex 的分工（Eden 2026-12-28）

- 直接做：有明確重現步驟的 bug、改文字或翻譯、調數值、補測試、更新套件，以及照已定案的規格加小功能。Codex 的工作分支一律用 `codex/*`（CLAUDE.md 寫的 `ccr-*` 是 Claude 用的，這一點以本檔為準）。
- 先停下來，建議 Eden 找 Claude 定方向：新功能怎麼設計、畫面怎麼排、原因不明的問題。Eden 說「直接做」就做。
- 可以改，但回報時要寫「發版前請 Claude 檢查」：後端（兩版共用）、資料儲存格式、權限、廣告、隱私聲明。
- 只在自己的 `codex/...` 分支提交和推送；其他推送、合併、發版、送審都要 Eden 同意。
- 回報用繁體中文（台灣用語）：改了什麼、測了什麼、沒測什麼、分支名稱。

## AI 協作規則

- 同一時間只允許一個 AI 修改本專案；Codex 和 Claude Code 不可同時改同一個 App。
- 開工前（Codex、Claude，電腦、雲端、手機都一樣）先 `git fetch`，再看目前分支與 `git status`。本機比 GitHub 舊就先更新（`git pull --ff-only`）；有其他人的未提交修改，停止並回報，不要覆蓋。
- 開工前一定要查「施工中」和「中途接手」的牌子（見下面兩節）。
- Codex 使用自己的 `codex/...` 分支，不直接修改 `main` 或 `radio-selfuse`。
- Codex 可以推送自己的 `codex/...` 分支，不用每次問（Eden 2026-12-28）；Claude 的工作分支見「中途接手」。除此之外，未經 Eden 明確同意，不合併、不推送、不發版、不送審。
- Claude 照 SOP-002 可以直接提交和推送；合併 Codex 的分支、發版、送審仍要 Eden 同意。
- Codex 不改 App 版本號（versionCode、versionName 等），發版時由 Claude 統一升。
- Codex 完成後回報修改內容、測試結果與分支名稱，等待 Claude 檢查。Claude 檢查後，才決定是否合併。
- 一個任務完成並確認交接前，不要讓另一個 AI 接手修改同一個 App。

### 施工中（GitHub 上的 `codex/...` 分支就是牌子）

1. **每個 AI 動手修改前先查：** `git ls-remote --heads origin "refs/heads/codex/*"`。有列出分支，就是 Codex 有還沒合併的修改：先不要改，主動告訴 Eden「Codex 有一個還沒合併的修改（分支名稱），要我先檢查嗎？」。只有接著做同一件事的 Codex，或 Eden 請來檢查它的 Claude，可以繼續。查詢失敗就說查不到，不要當成沒有。
2. **Codex 開工時掛牌：** 從最新的 `main` 或 `radio-selfuse` 開 `codex/<主題>`，先做一個空提交再推送：`git commit --allow-empty -m "[skip ci] codex: 開始 <主題>"`、`git push -u origin codex/<主題>`。推送失敗就停下來告訴 Eden，不要先改。
3. **Codex 做到一段落就推送**，每個提交訊息都用 `[skip ci]` 開頭，避免自動建置。
4. **Claude 合併前** 先 `git fetch`，比對兩邊有沒有改到同一個地方，再請 Eden 同意。用 `git merge --no-ff`，合併訊息照平常寫，不加 `[skip ci]`。
5. **摘牌：** 合併並推送後，或 Eden 決定放棄後，刪掉 GitHub 上那個 `codex/...` 分支。還沒合併的分支，沒有 Eden 同意不可以刪。

### 中途接手（Claude 額度用完、換 Codex 接著做）

1. **Claude 掛牌：** 不是一次就能改完推送的工作，一律在工作分支做，不在 `main` 或 `radio-selfuse` 做。開工先提交並推送，每做完一小段再推送一次，提交訊息寫 `[skip ci] claude: WIP <主題>｜下一步：<接著要做什麼>`。推送自己的工作分支不用每次問（Eden 2026-12-28）；推送失敗就告訴 Eden。做完或放棄時，最後一個提交寫 `[skip ci] claude: 完成 <主題>` 或 `[skip ci] claude: 放棄 <主題>` 並推送，牌子就摘下。
2. **每個 AI 動手修改前也要查 Claude 的牌子：** `git fetch --prune origin "+refs/heads/*:refs/remotes/origin/*"`，再執行 `git log --remotes=origin --no-walk --decorate --oneline --grep="claude: WIP"`。有列出來就先不要改，告訴 Eden「Claude 有一個做到一半的修改（分支、下一步），要接手嗎？」。正在做同一件事的 Claude 可以繼續。
3. **Eden 對 Codex 說「接手 Claude 的工作」時：** 先查第 2 點的牌子，再用 `git worktree list`、`git status`、`git log --branches --not --remotes --oneline` 找這台電腦上沒提交或沒推送的修改。列出找到什麼、打算接哪一個，不只一個就請 Eden 選。
4. **接手方式：** 從 Claude 的分支另開 `codex/<主題>`，照「施工中」掛牌後接著做；不改、不刪 Claude 原本的分支。
5. **有沒提交的修改：** 先列出檔案給 Eden 看，他同意後，才在原資料夾開 `codex/<主題>` 分支，把這些修改原樣存成一個提交再接著做。不覆蓋、不還原、不丟掉；金鑰、密碼和私人資料不可以提交。
6. 接手後，本檔其他限制照舊：只由 Claude 做的項目不接，不合併、不發版、不送審。回報寫明從哪個提交接手、做了什麼、還剩什麼。
7. **Claude 額度恢復後：** 先檢查 Codex 接手的部分，再繼續；不要從自己的舊分支接著改。

這個專案在 GitHub 上是公開的：所有分支、提交訊息和檔案別人都看得到，不可寫入私人資料。
