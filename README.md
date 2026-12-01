# 派車機器人

LINE 群組 → Apps Script（Google 試算表當資料庫）→ 本機 worker（Ollama 本地 AI）讀單、配對。

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `apps-script/` | Apps Script 程式，用 clasp 和線上專案同步 |
| `worker.py` | 本機 worker：每 20 秒向 Apps Script 拿工作，叫 Ollama 讀單／配對 |
| `relay/` | 中繼站（Cloudflare Workers）：LINE 先送到這裡，再轉給 Apps Script，失敗會自己重試 |

不進版本庫：`worker_key.txt`（WORKER_KEY）、`worker.log`、`對話紀錄/`（有客戶資料）。
所有金鑰（WEBHOOK_KEY、WORKER_KEY、LINE_TOKEN）放在 Apps Script 的「專案設定 → 指令碼屬性」，不寫在程式裡。

## 改 Apps Script

在 `apps-script/` 資料夾裡：

```powershell
clasp.cmd pull
```
先把線上版本拉下來（避免有人在網頁編輯器改過）。改完後：

```powershell
clasp.cmd push
```

```powershell
clasp.cmd deploy -i AKfycbxvr8swlgLjkxmUJIVd6dDCzcRp0U8hMeRK-bqRPQNBXoZydhuLtHyPHI2PHOSdWZJvvQ -d "這次改了什麼"
```
`-i` 是 LINE webhook 和 worker 正在用的部署 ID，用同一個 ID 部署新版本，網址不會變。
只 push 不 deploy，線上機器人不會換新。

## 中繼站

在 `relay/` 資料夾裡（第一次先 `npm install`）：

```powershell
npx wrangler deploy
```
部署後 LINE Developers 的 Webhook URL 填 `https://line-dispatch-relay.<你的子網域>.workers.dev/line`。
目前（測試帳號）：`https://line-dispatch-relay.line-dispatch-relay.workers.dev/line`，2026/12/02 起 LINE 已改走中繼站。

在這台筆電的 PowerShell 要打 `npx.cmd`（系統擋 `.ps1`，直接打 `npx` 會失敗）。

兩個祕密只設一次（指令會叫你貼上值，不會留在程式裡）：

```powershell
npx wrangler secret put CHANNEL_SECRET
```
LINE Developers → Basic settings → Channel secret。

```powershell
npx wrangler secret put GAS_URL
```
Apps Script 網址加上 `?key=WEBHOOK_KEY`。

看即時紀錄：

```powershell
npx wrangler tail
```

運作方式：
- 驗證 LINE 簽章，馬上回 LINE 200。
- 背景直接轉給 Apps Script，25 秒內重試 4 次。
- 還是失敗就放進 Cloudflare Queue，30 秒、1 分、2 分…最多每 10 分鐘重試一次，最多 100 次。
- Apps Script 用 `webhookEventId` 記 6 小時，同一則重送不會重複處理。

注意：本機的 `wrangler dev` 在這台筆電會當掉（缺 Visual C++ 執行元件），測試改用 Node 直接跑程式。

## worker 安裝包

`installer/` 是安裝程式，`tools/make_package.ps1` 會把它和最新的 `worker.py` 打包成 `dist/派車worker安裝包.zip`（dist 不進版本庫）。

安裝程式做的事（重複執行沒關係，裝過的會跳過，等於更新）：
1. 檢查記憶體、顯示卡、硬碟空間。
2. 程式放到 `%LOCALAPPDATA%\DispatchWorker`，Apps Script 網址和模型寫在 `worker_config.json`。
3. 下載 Python 3.14.10 免安裝版（python.org，比對官方 SHA-256），只給 worker 用。
4. 沒有 Ollama 就用 winget 裝（失敗改從官方 GitHub 下載並比對校驗碼）。
5. 下載 AI 模型。
6. 請使用者貼 WORKER_KEY（畫面不顯示），並向 Apps Script 驗證。
7. 建 Windows 排程工作 `DispatchWorker`：登入後自動執行、當掉 1 分鐘後重開；順便移除舊版的開機捷徑。

這台筆電已經改用安裝版（2026/12/02），**桌面 line_bot 裡的 `worker.py` 現在只是原始碼**。

## 發布新版 worker（自動更新）

改完 `worker.py` 後執行：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\publish_worker.ps1 -Note "這次改了什麼"
```
它會把 worker.py 寫進 `apps-script/worker_code.js`，再 clasp push＋deploy。各台電腦上的 worker 每小時問一次 Apps Script，有新版就：
核對 SHA-256 → 檢查語法 → 留 `worker.py.bak` → 換掉自己 → 由 `launcher.py` 重開。
新版一啟動就連續當掉 3 次，launcher 會換回 `.bak`，並把壞版本記在 `skip_update.txt`，之後不會再更新到它。

`launcher.py` 不會自動更新；改它要重跑安裝程式（或重新打包給對方）：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\make_package.ps1
```

## 健康檢查

- worker 每次拿工作會帶版本和電腦名稱，Apps Script 每 5 分鐘把「worker最後上線」「worker版本」寫進「設定」分頁。
- 每 30 分鐘檢查：佇列有工作等超過 20 分鐘，或「離線通知時段」（預設 `8-20` 點）內超過 30 分鐘沒上線，就私訊提醒對象（一天最多一次）。
- 老闆、管理員私訊機器人「狀態」：最後上線、版本、排隊數、最近一天失敗數（回覆不算推播則數）。

查 worker 狀態（排程、行程、開機捷徑、最後幾行紀錄）：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\check_worker.ps1
```
