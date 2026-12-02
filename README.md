# 派車機器人

台崧物流的 LINE 派車助手：行政在 LINE 群組貼叫車訊息，機器人自動建單；老闆在大／小車群 @司機 派車，機器人自動把司機對到訂單，並在該派沒派的時候提醒。訂單內容只在公司自己的電腦上用本地 AI 讀，不送到外部 AI 公司。

> 這份文件是給**維護和修改程式的人**看的。給台崧安裝 AI 電腦的說明在 `installer/說明.txt`。

---

## 目錄

1. [第一天：5 步上手](#第一天5-步上手)
2. [整體架構](#整體架構)
3. [資料夾](#資料夾)
4. [需要的帳號與權限](#需要的帳號與權限)
5. [安裝開發環境](#安裝開發環境)
6. [日常修改流程](#日常修改流程)
7. [測試](#測試)
8. [功能一覽](#功能一覽)
9. [試算表結構](#試算表結構)
10. [金鑰與安全](#金鑰與安全)
11. [AI 電腦（worker）的安裝、更新、健康檢查](#ai-電腦worker的安裝更新健康檢查)
12. [踩過的坑](#踩過的坑)
13. [重要的 ID 和網址](#重要的-id-和網址)
14. [搬到台崧正式環境](#搬到台崧正式環境)

---

## 第一天：5 步上手

1. 跟專案負責人要權限（見[需要的帳號與權限](#需要的帳號與權限)）：程式碼、Apps Script、試算表、Cloudflare、LINE Developers、4 個測試群組。
2. 照[安裝開發環境](#安裝開發環境)裝好 Git、Node.js、Python、clasp、wrangler。
3. 跑一次測試，全部通過就代表環境好了：
   ```powershell
   node tests/apps_script_test.js
   ```
   ```powershell
   node tests/relay_test.mjs
   ```
   ```powershell
   py tests\worker_update_test.py
   ```
4. 打開試算表「派車機器人資料」，看看「訂單」「AI佇列」「設定」三個分頁長什麼樣子。
5. 在 LINE 的「測試-專車」群貼一則叫車訊息，1 分鐘後看「訂單」分頁多一列；再到「測試-大車」貼 `@某司機 客戶名`，看那一列變成「已派」。

---

## 整體架構

```mermaid
flowchart LR
  L[LINE 群組／私訊] -->|webhook| R[中繼站<br/>Cloudflare Workers]
  R -->|轉送，失敗會重試| G[Apps Script<br/>Google]
  G <--> S[(Google 試算表<br/>派車機器人資料)]
  W[AI 電腦上的 worker<br/>Python + Ollama] -->|每 20 秒拿工作、送回結果| G
  G -->|回覆、推播| L
```

| 元件 | 放在哪 | 做什麼 |
| --- | --- | --- |
| **中繼站** `relay/` | Cloudflare Workers（免費方案） | 收 LINE webhook、驗簽章、馬上回 200，再轉給 Apps Script。Google 偶爾會擋掉請求，中繼站會重試到成功（最多約 16 小時）。 |
| **Apps Script** `apps-script/` | Google（綁在試算表上） | 主程式：判斷訊息類型、建單、記錄、回覆、定時提醒。需要 AI 的工作（讀叫車訊息、派車配對）放進「AI佇列」分頁。 |
| **試算表** | Google 雲端硬碟 | 資料庫：訂單、司機、群組、設定、訊息紀錄、AI佇列。老闆也直接看這張表。 |
| **worker** `worker.py` | 台崧的一台 Windows 電腦 | 每 20 秒向 Apps Script 拿 AI 佇列的工作，交給本機 Ollama（模型 gemma3:4b）讀，再把結果送回。 |

為什麼 AI 不放雲端：客戶要求訂單內容不外流，所以 AI 在公司自己的電腦跑；電腦關機時訊息會在佇列排隊，開機後自動補做。

---

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `apps-script/程式碼.js` | Apps Script 主程式（用 clasp 和線上同步） |
| `apps-script/worker_code.js` | **自動產生，不要手改**：發布給 worker 自動更新用的 worker.py（base64） |
| `apps-script/appsscript.json` | Apps Script 設定（時區、Drive 進階服務、web app 權限） |
| `worker.py` | worker 主程式：讀單（`ORDER_PROMPT`、`clean_orders`）、派車配對（`split_blocks`、`candidates`、`BLOCK_PROMPT`）、自動更新 |
| `launcher.py` | 排程工作執行的啟動器：worker 當掉重開、更新後重開、壞版本自動退回 |
| `relay/` | 中繼站（Cloudflare Workers），`src/index.js` 是全部程式 |
| `installer/` | 給台崧的安裝程式（`安裝.bat`、`install.ps1`、`說明.txt`…） |
| `tools/publish_worker.ps1` | 發布新版 worker（各台 AI 電腦一小時內自動更新） |
| `tools/make_package.ps1` | 打包安裝包 → `dist/派車worker安裝包.zip` |
| `tools/check_worker.ps1` | 查這台電腦上 worker 的狀態 |
| `tools/rotate_keys.ps1` | 換金鑰（WEBHOOK_KEY、WORKER_KEY、LINE Channel secret） |
| `tests/` | 不需要真的 Google／LINE 就能跑的測試 |

**不進版本庫**（`.gitignore`）：`worker_key.txt`、`*.log`、`對話紀錄/`（有客戶資料）、`dist/`、`node_modules/`、`.dev.vars`。

---

## 需要的帳號與權限

請專案負責人幫你開：

| 項目 | 怎麼給 | 用途 |
| --- | --- | --- |
| 程式碼 | 私人 Git 版本庫的存取權 | 拿程式、提交修改 |
| Google 試算表「派車機器人資料」 | 共用 → 編輯者 | 看資料、手動改單 |
| Apps Script 專案「派車機器人」 | 共用 → 編輯者 | 用 clasp 上傳、部署 |
| Cloudflare 帳號 | Manage Account → Members 邀請 | 部署中繼站、看紀錄 |
| LINE Developers 的機器人 channel | Roles 加為 Admin | 看 webhook 設定、Channel secret |
| 4 個 LINE 測試群組 | 邀請你的 LINE 進群 | 測試-華碩、測試-專車、測試-大車、測試-小車 |

要在測試群組裡用「老闆／調度」的身分派車，請負責人把你的 LINE 使用者 ID 加進試算表「設定」分頁的「派車人ID」（逗號分隔）。你的 ID 怎麼找：在測試群組隨便說一句話，「訊息紀錄」分頁的「使用者ID」欄就是。

---

## 安裝開發環境

以 Windows 為例（專案的工具腳本都是 PowerShell）。

**1. 基本工具**

```powershell
winget install --id Git.Git -e
```
```powershell
winget install --id OpenJS.NodeJS.LTS -e
```
```powershell
winget install --id Python.Python.3.14 -e
```
沒有系統管理員權限、Git 裝不起來時，可以用免安裝的 MinGit（git-for-windows 官方 GitHub 的 `MinGit-*-64-bit.zip`），解壓縮後把 `cmd` 資料夾加進使用者 PATH。

**2. 拿程式碼**

```powershell
git clone <版本庫網址> line_bot
```

**3. clasp（Apps Script 的指令工具）**

```powershell
npm install -g @google/clasp
```
到 https://script.google.com/home/usersettings 把「Google Apps Script API」打開（沒開的話 clasp 可以讀、不能上傳）。然後：

```powershell
clasp.cmd login
```
瀏覽器會跳出 Google 登入，用**有 Apps Script 編輯權限的帳號**登入、按允許。`apps-script/.clasp.json` 已經寫好專案 ID，不用再 clone。

**4. wrangler（Cloudflare 的指令工具）**

```powershell
cd relay
```
```powershell
npm install
```
```powershell
npx.cmd wrangler login
```

**5.（選擇性）本機 AI，用來測 worker 讀單／配對**

```powershell
winget install --id Ollama.Ollama -e
```
```powershell
ollama pull gemma3:4b
```
模型約 3.3 GB。建議 16 GB 記憶體以上、有 NVIDIA 顯示卡。

> **PowerShell 小提醒**：很多公司電腦會擋 `.ps1` 指令檔，所以指令一律打 `clasp.cmd`、`npx.cmd`，不要打 `clasp`、`npx`；專案的腳本用 `powershell -ExecutionPolicy Bypass -File .\tools\xxx.ps1` 執行（只對這一次有效，不會改系統設定）。

---

## 日常修改流程

開始改之前先 `git pull`，改完、測完再 `git commit`。一次只改一件事，提交訊息用中文寫清楚改了什麼。

### 改 Apps Script

```powershell
cd apps-script
```
```powershell
clasp.cmd pull
```
先拉線上版本（以防有人在網頁編輯器改過）。改 `程式碼.js`，然後：

```powershell
node ..\tests\apps_script_test.js
```
```powershell
clasp.cmd push
```
```powershell
clasp.cmd deploy -i AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ -d "這次改了什麼"
```
- **只 push 不 deploy，LINE 和 worker 用的還是舊版**。`-i` 一定要帶這個部署 ID，網址才不會變。
- 定時觸發（提醒、每日總表…）跑的是 push 上去的最新程式，不用 deploy 也會生效。
- 改了 `setupTriggers()` 裡的時間，要到 Apps Script 網頁編輯器選 `setupTriggers` 按「執行」一次。**只能用專案擁有者的帳號跑**（觸發條件是跟著帳號的，別人跑會多出一套）。
- 改完到測試群組實際試一次。

### 改 worker（讀單、配對）

先用 `--test` 只測 AI，不碰試算表：

```powershell
py worker.py --test "客戶：測試公司`n取貨：12/10 09:00 桃園市蘆竹區南工路1號`n交貨：台北市內湖區瑞光路2號`n件數：2板" 專車
```
最後一個參數是群組角色（專車、華碩、大車、小車）。確認沒問題後發布：

```powershell
py tests\worker_update_test.py
```
```powershell
powershell -ExecutionPolicy Bypass -File .\tools\publish_worker.ps1 -Note "這次改了什麼"
```
各台 AI 電腦一小時內會自動更新。私訊機器人「狀態」可以看目前跑的版本。

> 不要在自己電腦上跑正式的 `py worker.py`（不加 `--test`）：它會跟台崧那台搶工作，而且用的是你還沒發布的程式。

### 改中繼站

```powershell
node tests/relay_test.mjs
```
```powershell
cd relay
```
```powershell
npx.cmd wrangler deploy
```
部署後開即時紀錄，再到 LINE 測試群組貼一則訊息確認：

```powershell
npx.cmd wrangler tail
```

### 改安裝程式或 launcher.py

`launcher.py` 和 `installer/` **不會自動更新**。改完要重新打包，請台崧那台再雙擊一次「安裝.bat」：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\make_package.ps1
```

---

## 測試

| 指令 | 測什麼 | 需要 |
| --- | --- | --- |
| `node tests/apps_script_test.js` | 私訊查詢、健康檢查、自動更新（Apps Script 端），用假資料模擬 | Node |
| `node tests/relay_test.mjs` | 中繼站簽章驗證、直接重試、重試佇列，用會故意斷線的假 Apps Script | Node |
| `py tests\worker_update_test.py` | worker 自動更新各種情況、launcher 壞版本自動退回 | Python |
| `py worker.py --test "訊息" 角色` | AI 讀單結果（印出 JSON） | Ollama＋模型 |
| `powershell -ExecutionPolicy Bypass -File .\tools\check_worker.ps1` | 這台電腦的 worker 狀態 | 裝過 worker |

**LINE 實測**（測試群組都只有測試人員和機器人）：

| 在哪 | 貼什麼 | 應該看到 |
| --- | --- | --- |
| 測試-專車 | 叫車訊息（有「客戶」「取貨」「件數」等字） | 不回覆（專車群設計上不回話）；約 1 分鐘後「訂單」多一列，狀態「待轉發」 |
| 測試-大車／小車（你是派車人） | `@司機 客戶名` | 回「✅ 收到派車訊息（N 位司機），配對中」；約 1 分鐘後那張單變「已派」 |
| 測試-專車 | 長按原訊息 → 回覆 →`【取消】` | 那張單變「取消」 |
| 私訊機器人 | `未派`、`明天未派`、`12/9 未派`、`狀態` | 回覆清單或 worker 狀態 |

測完記得把測試建的單從「訂單」分頁刪掉（對列號按右鍵 → 刪除列）。

---

## 功能一覽

程式裡用 F 編號標註，可以直接搜尋。

| 編號 | 功能 | 主要函式 |
| --- | --- | --- |
| F1 | 華碩群、專車群的叫車訊息 → AI 讀 → 建單（華碩可用 Excel 或文字，看「設定」的「華碩建單來源」） | `handleMessage_`、`handleAsusExcel_`、`applyOrders_` |
| F2 | 大／小車群裡非派車人貼的叫車 → 建單，狀態「已轉發」 | `handleMessage_` |
| F3 | 派車人在大／小車群貼的訊息 → AI 配對：有 @司機 → 「已派」；只是轉貼 → 「已轉發」 | `applyDispatch_`、worker 的 `run_dispatch` |
| F4 | 平日 16:45 私訊：明天幾趟、華碩還有哪些沒轉 | `checkAsus` |
| F5 | 07:30 今天沒派的、17:30 未來 3 天沒派的提醒 | `remindToday`、`remindUpcoming` |
| F6 | 司機在群組說「空車／完成」→ 記空車時間，回覆今天還沒派的 | `handleDriverDone_` |
| F7 | 回覆原訊息寫【異動】／【取消】→ 改單或取消 | `handleChange_`、`applyChange_` |
| F8 | 專車群的單缺資料 → 私訊貼單的人請他補 | `applyOrders_` |
| F9 | 22:00 寫每日總表 | `dailySummary` |
| F10 | AI 電腦離線通知 | `checkWorker` |
| F11 | 私訊查詢未派（`未派`、`明天未派`…） | `handleDirect_`、`unassignedReport_` |
| F12 | worker 心跳、私訊`狀態`、自動更新 | `workerSeen_`、`statusReport_`、`workerUpdate_` |

**AI 的部分（worker.py）**
- **讀單**：`ORDER_PROMPT` 叫 AI 回固定格式的 JSON，之後 `clean_orders` 用程式修正 AI 常犯的錯（例如亂補時間、把範例字抄進去、「貨已在碼頭」取交貨顛倒、急單判斷）。
- **派車配對**：不是整則丟給 AI。程式先依「@司機」把訊息切段（`split_blocks`），用客戶名、地點挑候選單（`candidates`；三個字以上、只有一張單有的名稱直接算配到），AI 只從候選單裡挑（`BLOCK_PROMPT`）。司機名一律從原文取，不讓 AI 編。

---

## 試算表結構

試算表「派車機器人資料」。所有分頁都是**純文字格式**（日期寫成 `2026/12/02`，不要讓試算表轉成日期）。

| 分頁 | 內容 | 重要欄位 |
| --- | --- | --- |
| 訂單 | 一列一趟 | 單號（`yyMMdd-NN`）、客戶、取貨／交貨日期時間地點、貨量、急單、缺資料、車型、司機、**狀態**（待轉發 → 已轉發 → 已派；或取消）、原訊息ID |
| 司機 | 司機名單 | 姓名、別名（逗號分隔，配對時用）、LINE使用者ID、最後空車時間 |
| 群組 | 機器人加入的群組 | 群組ID、**角色**（華碩／專車／大車／小車，要手動填，機器人才知道怎麼處理） |
| 訊息紀錄 | 每則收到的訊息和處理結果，LINE API 錯誤也記在這 | 處理結果 |
| AI佇列 | 給 worker 的工作 | 類型（order／dispatch／change）、狀態（待處理 → 處理中 → 完成／錯誤）、結果 |
| 設定 | 系統設定 | 見下表 |
| 每日總表 | 22:00 自動寫 | |
| 測試 | 舊的 AI 正確率測試用 | |

**「設定」分頁**

| 項目 | 說明 |
| --- | --- |
| 派車人ID | 老闆、調度的 LINE 使用者ID（逗號分隔）。他們在大／小車群說的話會被當成派車 |
| 提醒對象ID | 收私訊提醒的人。**每多一個人，每則推播就多算一則**（LINE 免費方案每月 200 則） |
| 華碩建單來源 | `Excel` 或 `文字` |
| 華碩客戶欄／日期欄／地點欄／材積欄 | 華碩 Excel 表頭的欄位名稱 |
| 華碩日期順延 | 預設 `否`：華碩彙總上的日期就是出車日（實際對話：11/19 16:37 貼「11/20 材積／簽單張數」）。只有日期是結單日時才填 `是`，出車日順延到下一個工作日 |
| 離線通知時段 | 例如 `8-20`：這段時間 worker 超過 30 分鐘沒上線就通知 |
| 離線通知日、worker最後上線、worker版本 | 程式自動填 |

---

## 金鑰與安全

| 金鑰 | 存在哪 | 用途 |
| --- | --- | --- |
| `WEBHOOK_KEY` | Apps Script 指令碼屬性；中繼站祕密 `GAS_URL` 的 `?key=` | 中繼站 → Apps Script |
| `WORKER_KEY` | Apps Script 指令碼屬性；AI 電腦的 `worker_key.txt` | worker → Apps Script |
| `LINE_TOKEN` | Apps Script 指令碼屬性 | Apps Script 回覆、推播 |
| `CHANNEL_SECRET` | 中繼站祕密 | 驗證 LINE 簽章 |

- 指令碼屬性在 Apps Script 網頁 →「專案設定」（齒輪）→「指令碼屬性」。中繼站祕密用 `npx.cmd wrangler secret put 名稱` 設定（會叫你貼上值）。
- **金鑰絕對不要寫進程式、提交到 git、貼到 LINE／Email／聊天室**。不小心外流就換掉：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\tools\rotate_keys.ps1
  ```
  它會產生新金鑰放進剪貼簿，請你貼到指令碼屬性，驗證通過才更新中繼站和 worker_key.txt。
- `LINE_TOKEN` 要換的話，到 LINE Developers 重發 long-lived token，貼進指令碼屬性。
- 版本庫請維持**私人**：程式裡有試算表 ID、部署網址（沒有金鑰，但沒必要公開）。

---

## AI 電腦（worker）的安裝、更新、健康檢查

**安裝**：`tools/make_package.ps1` 打包後，把 `dist/派車worker安裝包.zip` 給台崧，解壓縮後雙擊「安裝.bat」。安裝程式會：
1. 檢查記憶體、顯示卡、硬碟空間。
2. 程式放到 `%LOCALAPPDATA%\DispatchWorker`，Apps Script 網址和模型寫在 `worker_config.json`。
3. 下載 Python 3.14.10 免安裝版（比對 python.org 公布的 SHA-256），只給 worker 用。
4. 沒有 Ollama 就裝（winget；失敗改從官方 GitHub 下載並比對校驗碼）。
5. 下載 AI 模型。
6. 請對方貼 WORKER_KEY（畫面不顯示），並向 Apps Script 驗證。
7. 建 Windows 排程工作 `DispatchWorker`：登入 Windows 後執行 `launcher.py`。

不需要系統管理員權限；重複執行會跳過已裝好的部分，等於更新。

**自動更新**：`publish_worker.ps1` 把 worker.py 寫進 `apps-script/worker_code.js` 再部署。worker 每小時問 Apps Script 有沒有新版，有就：核對 SHA-256 → 檢查語法 → 留 `worker.py.bak` → 換掉自己 → `launcher.py` 重開。新版一啟動就連續當掉 3 次，launcher 換回 `.bak`，並把壞版本記在 `skip_update.txt`，之後不會再更新到它。`worker_config.json` 寫 `"auto_update": false` 可以關掉。

**健康檢查**：worker 拿工作時帶版本和電腦名稱，Apps Script 每 5 分鐘寫進「設定」的「worker最後上線」「worker版本」。`checkWorker` 每 30 分鐘看：佇列有工作等超過 20 分鐘，或「離線通知時段」內超過 30 分鐘沒上線，就私訊提醒對象（一天最多一次）。

---

## 踩過的坑

| 狀況 | 原因／做法 |
| --- | --- |
| LINE 訊息偶爾沒反應、Apps Script 沒任何紀錄 | Google 會在門口直接擋掉部分請求（0 秒失敗）。所以才有中繼站重試。`npx.cmd wrangler tail` 看得到重試 |
| 專車群貼單，機器人沒回覆 | 正常。專車群設計上不回話，只有大／小車群會回「✅ 收到」 |
| 大／小車群沒出現 ✅，但「訊息紀錄」有「收到」 | Google 太慢，LINE 的回覆憑證過期了，但訊息有在處理。**不要重貼**，會變兩張單 |
| clasp push 說「User has not enabled the Apps Script API」 | 到 https://script.google.com/home/usersettings 打開 |
| 打 `npx`／`clasp` 出現「已停用指令碼執行」 | 改打 `npx.cmd`、`clasp.cmd` |
| 試算表的時間被轉成日期（例如「上午 5:31:00」） | 寫入前要 `setNumberFormat('@')`；字串比對日期才不會錯。`setCfg_` 已經處理 |
| `wrangler dev` 一啟動就當掉（access violation） | 那台電腦缺 Visual C++ 執行元件。改用 `node tests/relay_test.mjs` 測 |
| 叫車訊息沒被建單 | Apps Script 要看到「客戶、取貨、交貨、件數、材積、車種…」這類字（`ORDER_WORDS`）才會交給 AI |
| 【異動】沒反應 | 一定要「回覆」原訊息，而且要寫【異動】或【取消】（含全形括號） |
| 推播額度用完 | 回覆（reply）不算錢，推播（push）才算。少加提醒對象、少排定時提醒 |
| Windows 排程「當掉自動重開」沒用 | 排程的重開只管「啟動失敗」，所以重開交給 `launcher.py` |

---

## 重要的 ID 和網址

目前是**測試環境**（專案負責人的個人帳號）。

| 項目 | 值 |
| --- | --- |
| 試算表 ID | `1NraP1AeuTSqkWl3OZVnMpqnLviqp_lUBd7Uk9TrP4v4` |
| Apps Script 專案 ID | `1rfyEozX4IpgrolG4nN7wvcukjGjBo-DdA4y0WeX9dxT9xGoF-axv3Wf_` |
| Apps Script 部署 ID（LINE 和 worker 用） | `AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ` |
| 中繼站 | `https://line-dispatch-relay.line-dispatch-relay.workers.dev`（LINE Webhook URL 填 `/line`） |
| Cloudflare Worker／Queue | `line-dispatch-relay`／`line-events-retry` |
| AI 模型 | `gemma3:4b`（試過 qwen2.5:7b，讀單比較差，沒採用） |

---

## 搬到台崧正式環境

全部在測試環境做好、測好之後，約台崧一次現場搬遷：

1. 台崧開一個**公司名義的專用 Google 帳號**（密碼、手機驗證由台崧保管），把試算表和 Apps Script 複製過去，我們加為編輯者。
2. 改 `apps-script/.clasp.json` 的 `scriptId`、`tools/publish_worker.ps1` 和本文件裡的部署 ID。
3. 在新的 Apps Script 跑 `setupSheets`（新試算表才需要）、`setupTriggers`（用台崧帳號），設好三個指令碼屬性。
4. 台崧開 LINE 官方帳號（Messaging API），把我們加為管理員；後台「回應設定」關掉自動回應訊息。
5. 中繼站祕密 `CHANNEL_SECRET`、`GAS_URL` 換成新的，LINE Webhook URL 指向中繼站。
6. 機器人加進 4 個正式群組，在「群組」分頁填角色；「設定」填派車人ID（老闆、調度）、提醒對象ID。
7. AI 電腦跑安裝包，Apps Script 網址填新的。
8. 老闆加機器人好友，私訊「狀態」確認 worker 上線。
