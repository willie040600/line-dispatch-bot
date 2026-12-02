// 在 Node 模擬 Apps Script 環境，測不需要真的 Google／LINE 的邏輯：
//   私訊查詢（F11）、健康檢查與自動更新（F12）
// 用法（在專案資料夾）：node tests/apps_script_test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'apps-script', '程式碼.js'), 'utf8');

// Utilities.formatDate 的簡化版（只支援程式裡用到的格式）
function formatDate(d, tz, p) {
  const s = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(d).map(x => [x.type, x.value]));
  const u = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[s.weekday];
  return p.replace('yyyy', s.year).replace('yy', s.year.slice(2)).replace('MM', s.month).replace('dd', s.day)
    .replace('HH', s.hour).replace('mm', s.minute).replace(/^H$/, String(Number(s.hour))).replace(/^u$/, String(u));
}

let cache = {};
const ctx = {
  SpreadsheetApp: { getActive: () => ({}) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k], put: (k, v) => { cache[k] = v; } }) },
  Utilities: { formatDate },
  console,
};
vm.createContext(ctx);
vm.runInContext(src, ctx);

// 換掉會碰到試算表、LINE 的函式
let cfg = {};
let sheets = {};
const replies = [];
const pushes = [];
const logs = [];
ctx.cfg_ = k => cfg[k] || '';
ctx.setCfg_ = (k, v) => { cfg[k] = v; };
ctx.ids_ = k => ctx.cfg_(k).split(/[,，\s]+/).filter(Boolean);
ctx.readRows_ = n => sheets[n] || [];
ctx.reply_ = (t, text) => replies.push(text);
ctx.pushNotify_ = t => pushes.push(t);
ctx.log_ = (ev, r) => logs.push(r);

let failed = 0;
const check = (name, cond) => { console.log((cond ? '✔ ' : '✘ ') + name); if (!cond) failed++; };
const day = n => ctx.addDays_(n);
const ago = m => ctx.fmt_(new Date(Date.now() - m * 60000), 'yyyy/MM/dd HH:mm');

// ---------- F11 私訊查詢 ----------
cfg = { '派車人ID': 'Uboss', '提醒對象ID': 'Uadmin' };
sheets['訂單'] = [
  { '單號': 'A1', '取貨日期': day(0), '取貨時間': '09:00', '客戶': '甲公司', '取貨地點': '桃園', '交貨地點': '台北', '狀態': '待轉發', '車型': '' },
  { '單號': 'A2', '取貨日期': day(1), '取貨時間': '10:00', '客戶': '乙公司', '取貨地點': '新竹', '交貨地點': '台中', '狀態': '已轉發', '車型': '大車', '急單': '是' },
  { '單號': 'A3', '取貨日期': day(1), '取貨時間': '', '客戶': '丙公司', '取貨地點': '', '交貨地點': '', '貨量': '2板', '狀態': '已派', '車型': '小車' },
  { '單號': 'A4', '取貨日期': '', '取貨時間': '', '客戶': '丁公司', '狀態': '待轉發', '缺資料': '取貨日期' },
  { '單號': 'A5', '取貨日期': day(10), '取貨時間': '', '客戶': '戊公司', '狀態': '待轉發' },
];
const dm = (uid, text, type = 'message') => ({ type, replyToken: 't', source: { type: 'user', userId: uid },
  message: { type: 'text', text, id: '1' } });
const ask = (uid, text, type) => { replies.length = 0; ctx.handleEvent_(dm(uid, text, type)); return replies.join('\n'); };

let r = ask('Uboss', '未派');
check('「未派」列出今天到 3 天內＋日期不明，共 3 趟', r.includes('還有 3 趟沒派') && r.includes('甲公司') && r.includes('乙公司') && r.includes('丁公司'));
check('已派的單不列出', !r.includes('丙公司'));
check('10 天後的單不列出', !r.includes('戊公司'));
check('急單標【急】', /乙公司.*【急】/.test(r));
check('明天未派只有乙公司', (r = ask('Uadmin', '明天未派')).includes('乙公司') && !r.includes('甲公司'));
const d10 = day(10).slice(5).replace(/^0/, '').replace('/0', '/');
check(`指定日期（${d10}）`, ask('Uboss', d10 + ' 未派').includes('戊公司'));
check('其他內容回用法說明', ask('Uboss', '你好').includes('可以私訊問我'));
check('AI 佇列沒有工作 → 不加提醒', !ask('Uboss', '未派').includes('正在讀'));
sheets['AI佇列'] = [{ '狀態': '待處理' }, { '狀態': '處理中' }, { '狀態': '完成' }];
check('AI 還在讀 2 則 → 回覆加提醒', ask('Uboss', '未派').includes('還有 2 則訊息 AI 正在讀'));
check('沒有未派的車也加提醒', ask('Uboss', '後天未派').includes('沒有未派的車') && ask('Uboss', '後天未派').includes('正在讀'));
sheets['AI佇列'] = [];
check('沒開通的人被擋下', ask('Ustranger', '未派').includes('需要開通') && logs.at(-1) === '私訊（未開通）');

// ---------- F12 自動更新 ----------
check('還沒發布 worker_code.js → 不給更新', JSON.stringify(ctx.workerUpdate_('abc')) === '{}');
vm.runInContext("var WORKER_PY_SHA = 'newsha1234'; var WORKER_PY_B64 = 'Y29kZQ==';", ctx);
check('版本相同 → 不給更新', JSON.stringify(ctx.workerUpdate_('newsha1234')) === '{}');
check('版本不同 → 給新版', ctx.workerUpdate_('old').sha === 'newsha1234');

// ---------- F12 心跳 ----------
cfg = {};
ctx.workerSeen_({ version: 'oldsha12', host: 'PC1' });
check('心跳寫入版本和電腦名稱', cfg['worker版本'] === 'oldsha12（PC1）' && !!cfg['worker最後上線']);
cfg['worker版本'] = 'x';
ctx.workerSeen_({ version: 'oldsha12', host: 'PC1' });
check('5 分鐘內不重寫', cfg['worker版本'] === 'x');

// ---------- F12 狀態 ----------
cfg = { 'worker最後上線': ago(3), 'worker版本': 'oldsha12（PC1）' };
sheets['AI佇列'] = [{ '狀態': '待處理', '建立時間': ago(2) }, { '狀態': '錯誤', '建立時間': ago(60) }, { '狀態': '完成', '建立時間': ago(5) }];
r = ctx.statusReport_();
check('「狀態」顯示有新版待更新、排隊 1 則、失敗 1 則', r.includes('最新是 newsha12') && r.includes('排隊中的訊息：1 則') && r.includes('處理失敗：1 則'));

// ---------- F10 離線通知 ----------
const hour = Number(ctx.fmt_(new Date(), 'H'));
const run = c => { cfg = c; pushes.length = 0; ctx.checkWorker(); return pushes.length; };
sheets['AI佇列'] = [];
check('時段內 45 分鐘沒上線 → 通知', run({ 'worker最後上線': ago(45), '離線通知時段': `${hour}-${hour + 1}` }) === 1);
cfg['離線通知日'] = ctx.today_(); pushes.length = 0; ctx.checkWorker();
check('同一天不再通知', pushes.length === 0);
check('時段外 → 不通知', run({ 'worker最後上線': ago(45), '離線通知時段': `${(hour + 2) % 24}-${(hour + 3) % 24}` }) === 0);
check('10 分鐘前還在 → 不通知', run({ 'worker最後上線': ago(10), '離線通知時段': `${hour}-${hour + 1}` }) === 0);
sheets['AI佇列'] = [{ '狀態': '待處理', '建立時間': ago(25) }];
check('有訊息等 25 分鐘 → 通知', run({ 'worker最後上線': ago(5) }) === 1);

console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
process.exit(failed ? 1 : 0);
