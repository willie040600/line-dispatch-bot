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

## 改 worker

改完 `worker.py` 後重開 worker（結束 `pythonw` 的 worker.py，再執行開機資料夾裡的「派車 worker」捷徑）。
