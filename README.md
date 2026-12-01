# 派車機器人

LINE 群組 → Apps Script（Google 試算表當資料庫）→ 本機 worker（Ollama 本地 AI）讀單、配對。

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `apps-script/` | Apps Script 程式，用 clasp 和線上專案同步 |
| `worker.py` | 本機 worker：每 20 秒向 Apps Script 拿工作，叫 Ollama 讀單／配對 |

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

## 改 worker

改完 `worker.py` 後重開 worker（結束 `pythonw` 的 worker.py，再執行開機資料夾裡的「派車 worker」捷徑）。
