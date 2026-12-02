const SS = SpreadsheetApp.getActive() || SpreadsheetApp.openById('1NraP1AeuTSqkWl3OZVnMpqnLviqp_lUBd7Uk9TrP4v4');   // 試算表 ID
const PROPS = PropertiesService.getScriptProperties();

// LINE 和 Mac mini 都呼叫這個網址，用網址上的 key 分辨是誰
// （Apps Script 讀不到 LINE 的簽章標頭，所以用 key 確認來源）
function doPost(e) {
  const key = e.parameter.key;
  if (key === PROPS.getProperty('WORKER_KEY')) return workerApi_(e);   // 5-7 會寫
  if (key !== PROPS.getProperty('WEBHOOK_KEY')) return text_('NG');
  const body = JSON.parse(e.postData.contents);
  const seen = CacheService.getScriptCache();       // 中繼站重送同一則時不重複處理（記 6 小時）
  withLock_(() => {
    (body.events || []).forEach(ev => {
      const id = ev.webhookEventId && 'ev' + ev.webhookEventId;
      if (id && seen.get(id)) return;
      try { handleEvent_(ev); }
      catch (err) { log_(ev, '錯誤：' + err); }
      if (id) seen.put(id, '1', 21600);
    });
  });
  return text_('OK');
}

// 同時來很多則時一則一則處理，避免寫亂。鎖裡面不呼叫 AI，所以很快
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function handleEvent_(ev) {
  if (ev.type === 'join' && ev.source.groupId) {
    appendRow_('群組', { '群組名稱': groupName_(ev.source.groupId), '群組ID': ev.source.groupId });
    return;
  }
  if (ev.source.type === 'user') return handleDirect_(ev);                                          // F11 私訊查詢
  if (ev.type !== 'message' || !ev.source.groupId) return;
  log_(ev, '收到');
  handleMessage_(ev); // 5-9 會寫
}

// ---------- 試算表小工具 ----------
function readRows_(name) {
  const values = SS.getSheetByName(name).getDataRange().getDisplayValues();
  const head = values.shift();
  return values.map((r, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => o[h] = r[j]);
    return o;
  });
}
function appendRow_(name, obj) {
  const sh = SS.getSheetByName(name);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(head.map(h => obj[h] ?? ''));
}
function setCells_(name, row, obj) {               // 一次改同一列的好幾欄
  const sh = SS.getSheetByName(name);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  Object.keys(obj).forEach(k => {
    const c = head.indexOf(k);
    if (c < 0) throw new Error('找不到欄位：' + k);
    sh.getRange(row, c + 1).setValue(obj[k]);
  });
}
function cfg_(name) {                                // 讀「設定」分頁
  const r = readRows_('設定').find(x => x['項目'] === name);
  return r ? String(r['值']).trim() : '';
}
function setCfg_(name, value) {                     // 一律存成純文字，不然「2026/12/02 05:31」會被試算表自動轉成日期，比對就錯了
  let r = readRows_('設定').find(x => x['項目'] === name);
  if (!r) { appendRow_('設定', { '項目': name }); r = readRows_('設定').find(x => x['項目'] === name); }
  const sh = SS.getSheetByName('設定');
  const c = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].indexOf('值');
  sh.getRange(r._row, c + 1).setNumberFormat('@').setValue(String(value));
}
function ids_(name) { return cfg_(name).split(/[,，\s]+/).filter(Boolean); }
function log_(ev, result) {
  const m = ev.message || {};
  appendRow_('訊息紀錄', {
    '時間': now_(), '群組ID': ev.source.groupId, '使用者ID': ev.source.userId || '',
    '訊息類型': m.type, '內容': m.text || '', '訊息ID': m.id,
    '被回覆的訊息ID': m.quotedMessageId || '', '處理結果': result
  });
}

// ---------- 日期小工具（一律用文字存，比對才不會出錯）----------
function fmt_(d, p) { return Utilities.formatDate(d, 'Asia/Taipei', p); }
function now_() { return fmt_(new Date(), 'yyyy/MM/dd HH:mm'); }
function today_() { return fmt_(new Date(), 'yyyy/MM/dd'); }
function addDays_(n) { return fmt_(new Date(Date.now() + n * 86400000), 'yyyy/MM/dd'); }
function nextWorkday_(d) {                           // 下一個工作日（只跳過週末，不含國定假日）
  const t = new Date(d.replace(/\//g, '-') + 'T12:00:00+08:00');
  do { t.setTime(t.getTime() + 86400000); } while (Number(fmt_(t, 'u')) >= 6);
  return fmt_(t, 'yyyy/MM/dd');
}

// ---------- LINE 小工具 ----------
function lineApi_(path, method, payload) {
  const opt = { method: method, headers: { Authorization: 'Bearer ' + PROPS.getProperty('LINE_TOKEN') }, muteHttpExceptions: true };
  if (payload) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot' + path, opt);
  if (res.getResponseCode() >= 400) {                // 回覆、推播失敗要留紀錄，不然看不出來
    appendRow_('訊息紀錄', { '時間': now_(), '內容': path, '處理結果': 'LINE API 錯誤 ' + res.getResponseCode() + '：' + res.getContentText().slice(0, 200) });
  }
  return JSON.parse(res.getContentText() || '{}');
}
function groupName_(groupId) { return lineApi_('/group/' + groupId + '/summary', 'get').groupName || ''; }
function reply_(token, text) { lineApi_('/message/reply', 'post', { replyToken: token, messages: [{ type: 'text', text: text.slice(0, 4900) }] }); }
function push_(to, text) { lineApi_('/message/push', 'post', { to: to, messages: [{ type: 'text', text: text.slice(0, 4900) }] }); }
function pushNotify_(text) { ids_('提醒對象ID').forEach(id => push_(id, text)); }   // 私訊老闆、調度
function text_(s) { return ContentService.createTextOutput(s); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }


// ---------- 只要執行一次：建好所有分頁、欄位名稱、純文字格式和設定 ----------
function setupSheets() {
  SS.rename('派車機器人資料');
  const heads = {
    '訂單': ['單號', '建立時間', '來源群組', '原訊息ID', '客戶', '取貨日期', '取貨時間', '取貨地點', '交貨日期', '交貨時間',
             '交貨地點', '貨量', '注意事項', '急單', '缺資料', '車型', '司機', '狀態', '最後更新', '原文'],
    '司機': ['姓名', '別名', 'LINE使用者ID', '車型', '常跑區域', '最後空車時間'],
    '群組': ['群組名稱', '群組ID', '角色'],
    '訊息紀錄': ['時間', '群組ID', '使用者ID', '訊息類型', '內容', '訊息ID', '被回覆的訊息ID', '處理結果'],
    '設定': ['項目', '值', '說明'],
    '每日總表': ['日期', '總趟數', '大車趟數', '小車趟數', '未派趟數', '各司機趟數'],
    'AI佇列': ['工作ID', '建立時間', '類型', '群組角色', '訊息ID', '發訊人ID', '內容', '單號', '狀態', '取件時間', '次數', '結果'],
    '測試': ['原文', '正確取貨日期', '正確取貨地點', '正確交貨地點', 'AI取貨日期', 'AI取貨地點', 'AI交貨地點']
  };
  Object.keys(heads).forEach(name => {
    const sh = SS.getSheetByName(name) || SS.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@');   // 全部純文字
    sh.getRange(1, 1, 1, heads[name].length).setValues([heads[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const cfg = SS.getSheetByName('設定');
  if (cfg.getLastRow() < 2) {
    const rows = [
      ['派車人ID', '', '老闆和調度的 LINE 使用者ID，用逗號隔開'],
      ['提醒對象ID', '', '收私訊提醒的人；多一個人，每則推播就多算一則'],
      ['檔案資料夾ID', '', '雲端硬碟資料夾網址最後那一段；華碩 Excel 和圖片的原檔存這裡'],
      ['華碩建單來源', 'Excel', '填 Excel：只用華碩的 Excel 建單；華碩只貼文字時改填「文字」'],
      ['華碩客戶欄', '', 'Excel 表頭裡經銷商那一欄的名稱（必填，拿到 Excel 再填）'],
      ['華碩日期欄', '', '出車日那一欄的名稱；沒有就空著'],
      ['華碩地點欄', '', '送貨地點那一欄的名稱；沒有就空著'],
      ['華碩材積欄', '', '才數那一欄的名稱；沒有就空著'],
      ['華碩日期順延', '否', '華碩彙總上的日期就是出車日（例：11/19 貼「11/20 材積」）→ 填「否」；只有日期是結單日時才填「是」，出車日順延到下一個工作日'],
      ['離線通知日', '', '程式自動填'],
      ['離線通知時段', '8-20', 'AI 電腦在這段時間（幾點到幾點）超過 30 分鐘沒上線就通知；下班會關機就照實際上班時間填'],
      ['worker最後上線', '', '程式自動填（每 5 分鐘更新）'],
      ['worker版本', '', '程式自動填']
    ];
    cfg.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  const first = SS.getSheetByName('工作表1');
  if (first && SS.getSheets().length > 1) SS.deleteSheet(first);
}

// ==================== 5-7 AI 佇列 ====================
function enqueue_(type, ev, role, extra) {
  appendRow_('AI佇列', Object.assign({
    '工作ID': Utilities.getUuid().slice(0, 8), '建立時間': now_(), '類型': type, '群組角色': role || '',
    '訊息ID': ev ? ev.message.id : '', '發訊人ID': ev ? (ev.source.userId || '') : '', '狀態': '待處理'
  }, extra));
  if (ev) log_(ev, '排進 AI 佇列：' + type);
}

// Mac mini（或這台電腦）呼叫這裡：拿工作（jobs）、送回結果（result）
function workerApi_(e) {
  const req = JSON.parse(e.postData.contents || '{}');
  return withLock_(() => {
    if (req.action === 'jobs') { workerSeen_(req); return json_(takeJobs_()); }
    if (req.action === 'update') return json_(workerUpdate_(req.sha));                           // F12 自動更新
    if (req.action === 'result') { applyResult_(req.jobId, req.result, req.error); return json_({ ok: true }); }
    return json_({ error: '不認得的 action' });
  });
}

// 一次最多給 3 件；拿走 10 分鐘還沒回來的，當作沒做完、重新給
function takeJobs_() {
  const stale = fmt_(new Date(Date.now() - 10 * 60000), 'yyyy/MM/dd HH:mm');
  const jobs = readRows_('AI佇列').filter(j => j['狀態'] === '待處理' ||
    (j['狀態'] === '處理中' && j['取件時間'] < stale)).slice(0, 3);
  const open = jobs.some(j => j['類型'] === 'dispatch') ? openOrdersForAi_() : [];
  return jobs.map(j => {
    setCells_('AI佇列', j._row, { '狀態': '處理中', '取件時間': now_() });
    return { jobId: j['工作ID'], type: j['類型'], role: j['群組角色'], text: j['內容'], today: today_(),
             openOrders: j['類型'] === 'dispatch' ? open : [] };
  });
}

// 派車配對時給 AI 看的「未完成的單」：前天以後、還沒取消的
function openOrdersForAi_() {
  return readRows_('訂單')
    .filter(o => ['待轉發', '已轉發', '已派'].includes(o['狀態']) && (!o['取貨日期'] || o['取貨日期'] >= addDays_(-2)))
    .map(o => ({ id: o['單號'], date: o['取貨日期'], time: o['取貨時間'], customer: o['客戶'],
                 from: o['取貨地點'], to: o['交貨地點'], qty: o['貨量'], status: o['狀態'], driver: o['司機'] }));
}

function applyResult_(jobId, result, error) {
  const j = readRows_('AI佇列').find(r => r['工作ID'] === jobId);
  if (!j) return;
  if (j['狀態'] === '完成') return;                   // worker 重送同一份結果時不重複寫
  if (error) {                                       // 失敗 3 次就停，等人工看
    const n = Number(j['次數'] || 0) + 1;
    setCells_('AI佇列', j._row, { '狀態': n >= 3 ? '錯誤' : '待處理', '次數': n, '結果': String(error).slice(0, 300) });
    return;
  }
  try {
    const r = result || {};
    let note = '';
    if (j['類型'] === 'order') note = applyOrders_(j, r);          // 5-9
    else if (j['類型'] === 'dispatch') note = applyDispatch_(j, r); // 5-9
    else if (j['類型'] === 'change') note = applyChange_(j, r);     // 5-9
    else if (j['類型'] === 'test') note = applyTest_(j, r);         // 6-2
    setCells_('AI佇列', j._row, { '狀態': '完成', '結果': note });
  } catch (err) {
    setCells_('AI佇列', j._row, { '狀態': '錯誤', '結果': '寫回失敗：' + err });
  }
}

// ==================== 5-9 判斷訊息類型、寫回結果 ====================
const ORDER_WORDS = /客戶|取貨|提貨|交貨|到貨|配送|車種|車型|材積|簽單|板數|件數|KG|今日臨時趟/i;
const EXCEL = /\.xlsx?$/i;

function handleMessage_(ev) {
  const role = groupRoles_()[ev.source.groupId] || '';
  const m = ev.message;
  const text = m.type === 'text' ? m.text : '';
  const isDispatcher = ids_('派車人ID').includes(ev.source.userId);
  const isExcel = m.type === 'file' && EXCEL.test(m.fileName || '');

  if (/【異動】|【取消】/.test(text) && m.quotedMessageId) return handleChange_(ev, role, text);    // F7
  if (role === '華碩' || role === '專車') {
    if (role === '華碩' && isExcel) return handleAsusExcel_(ev);                                    // F1 華碩 Excel
    if (m.type === 'image' || m.type === 'file') return saveContent_(ev);                          // 其他圖片、檔案先存檔
    if (role === '華碩' && /材積|簽單張數/.test(text) && cfg_('華碩建單來源') !== '文字')
      return log_(ev, '華碩彙總文字，以 Excel 為準');
    if (ORDER_WORDS.test(text)) return enqueue_('order', ev, role, { '內容': text });               // F1、F8
    return;
  }
  if (role === '大車' || role === '小車') {
    if (isDispatcher && isExcel) return handleForwardedExcel_(ev, role);                           // F3 轉貼華碩 Excel
    if (!text) return;
    if (!isDispatcher && /完成|結束|空車/.test(text)) return handleDriverDone_(ev);               // F6
    const noId = !ev.source.userId && text.includes('@');                                           // 電腦版 LINE 可能沒帶使用者ID
    if (isDispatcher || noId) {                                                                     // F3
      enqueue_('dispatch', ev, role, { '內容': text });
      const n = (text.match(/^\s*@/gm) || []).length;                                            // 只算行首的 @（行中間的「盤貨給 @杰宏」不算）
      return reply_(ev.replyToken, '✅ 收到派車訊息' + (n ? '（' + n + ' 位司機）' : '') + '，配對中');   // 沒看到這句 = 訊息沒送到，請重貼
    }
    if (ORDER_WORDS.test(text)) {                                                                   // F2
      enqueue_('order', ev, role, { '內容': text });
      return reply_(ev.replyToken, '✅ 收到叫車訊息，建單中');
    }
  }
}

function groupRoles_() {
  const map = {};
  readRows_('群組').forEach(g => map[g['群組ID']] = g['角色']);
  return map;
}

// 圖片、檔案收到就下載（LINE 過一段時間會刪），存一份原檔到雲端硬碟，並把內容傳回去
function saveContent_(ev) {
  const res = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/message/' + ev.message.id + '/content',
    { headers: { Authorization: 'Bearer ' + PROPS.getProperty('LINE_TOKEN') }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) { log_(ev, '下載失敗 ' + res.getResponseCode()); return null; }
  const blob = res.getBlob().setName(ev.message.fileName || ev.message.id);
  const folderId = cfg_('檔案資料夾ID');
  if (folderId) DriveApp.getFolderById(folderId).createFile(blob.copyBlob());
  log_(ev, '已下載 ' + blob.getName());
  return blob;
}

// ---------- 華碩 Excel（不用 AI，照「設定」的欄位名稱直接讀）----------
function handleAsusExcel_(ev) {                      // F1：華碩群貼的 Excel → 建單
  const trips = readAsusExcel_(ev);
  if (!trips) return excelFail_(ev);
  log_(ev, '華碩 Excel：' + trips.map(t => upsertAsusOrder_(ev, t)).join('、'));
}
function handleForwardedExcel_(ev, role) {           // F3：老闆把華碩 Excel 轉到大、小車群 = 這幾趟轉到這一群
  const trips = readAsusExcel_(ev);
  if (!trips) return excelFail_(ev);
  const orders = readRows_('訂單');
  const done = [];
  trips.forEach(t => {
    const o = orders.find(x => x['來源群組'] === '華碩' && x['客戶'] === t.customer &&
      x['取貨日期'] === asusDate_(t) && x['狀態'] !== '取消');
    if (!o) return;
    setCells_('訂單', o._row, Object.assign({ '車型': role, '最後更新': now_() },
      o['狀態'] === '待轉發' ? { '狀態': '已轉發' } : {}));
    done.push(o['單號']);
  });
  log_(ev, done.length ? `華碩 Excel 轉到${role}：` + done.join('、') : '華碩 Excel：沒對到單');
}
function excelFail_(ev) {
  pushNotify_(`Excel「${ev.message.fileName}」讀不到「設定」分頁寫的欄位名稱，請檢查表頭`);
  log_(ev, 'Excel：找不到欄位');
}

// 下載 → 轉成暫存試算表 → 讀第一個工作表 → 刪掉暫存檔
function readAsusExcel_(ev) {
  const blob = saveContent_(ev);
  if (!blob) return null;
  const tmp = Drive.Files.create({ name: '暫存_' + blob.getName(), mimeType: MimeType.GOOGLE_SHEETS }, blob);
  try {
    return asusTrips_(SpreadsheetApp.openById(tmp.id).getSheets()[0].getDataRange().getValues());
  } finally {
    DriveApp.getFileById(tmp.id).setTrashed(true);
  }
}

// 找到表頭那一列，同一家經銷商、同一天合成一趟：材積加總、張數 = 列數
function asusTrips_(values) {
  const name = { customer: cfg_('華碩客戶欄'), date: cfg_('華碩日期欄'), place: cfg_('華碩地點欄'), volume: cfg_('華碩材積欄') };
  const h = values.findIndex(r => r.some(c => String(c).trim() === name.customer));
  if (!name.customer || h < 0) return null;
  const head = values[h].map(c => String(c).trim());
  const col = k => (name[k] ? head.indexOf(name[k]) : -1);
  const trips = {};
  values.slice(h + 1).forEach(r => {
    const customer = String(r[col('customer')]).trim();
    if (!customer || /合計|總計|小計/.test(customer)) return;   // 空白列、合計列跳過
    const date = col('date') >= 0 ? toDate_(r[col('date')]) : '';
    const key = customer + '|' + date;
    const t = trips[key] || (trips[key] = { customer: customer, date: date, places: [], volume: 0, count: 0 });
    t.count++;
    if (col('volume') >= 0) t.volume += Number(String(r[col('volume')]).replace(/[^\d.]/g, '')) || 0;
    const p = col('place') >= 0 ? String(r[col('place')]).trim() : '';
    if (p && !t.places.includes(p)) t.places.push(p);
  });
  return Object.values(trips);
}
function toDate_(v) {                                // Excel 的日期可能是日期格式或文字，統一成 YYYY/MM/DD
  if (v instanceof Date) return fmt_(v, 'yyyy/MM/dd');
  const m = String(v).match(/(?:(\d{4})[\/\-.])?(\d{1,2})[\/\-.](\d{1,2})/);
  if (!m) return '';
  return `${m[1] || today_().slice(0, 4)}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
}
function asusDate_(t) {                              // 沒有日期欄時：今天結單，順延到下一個工作日
  return t.date || (cfg_('華碩日期順延') === '是' ? nextWorkday_(today_()) : today_());
}

// 同一家、同一天已經有單就更新（華碩重貼修正版不會重複建單），沒有才新增
function upsertAsusOrder_(ev, t) {
  const date = asusDate_(t);
  const row = { '客戶': t.customer, '取貨日期': date, '交貨地點': t.places.join('、'),
    '貨量': (t.volume ? Math.round(t.volume * 100) / 100 + '才／' : '') + t.count + '張', '最後更新': now_() };
  const old = readRows_('訂單').find(o => o['來源群組'] === '華碩' && o['客戶'] === t.customer &&
    o['取貨日期'] === date && o['狀態'] !== '取消');
  if (old) { setCells_('訂單', old._row, row); return old['單號'] + '（更新）'; }
  const id = newOrderId_();
  appendRow_('訂單', Object.assign(row, { '單號': id, '建立時間': now_(), '來源群組': '華碩',
    '原訊息ID': ev.message.id, '急單': '否', '狀態': '待轉發', '原文': ev.message.fileName }));
  return id;
}

// F1、F2、F8：AI 讀完文字訂單，寫進「訂單」
function applyOrders_(j, r) {
  const inCarGroup = j['群組角色'] === '大車' || j['群組角色'] === '小車';
  const ids = [];
  (r.orders || []).forEach(x => {
    fixAsusDate_(j, x);
    const id = newOrderId_();
    const urgent = x.urgent || j['內容'].includes('今日臨時趟');
    appendRow_('訂單', Object.assign(toRow_(x), {
      '單號': id, '建立時間': now_(), '來源群組': j['群組角色'], '原訊息ID': j['訊息ID'],
      '急單': urgent ? '是' : '否', '缺資料': (x.missing || []).join('、'),
      '車型': inCarGroup ? j['群組角色'] : '', '狀態': inCarGroup ? '已轉發' : '待轉發',
      '最後更新': now_(), '原文': j['內容']
    }));
    ids.push(id);
    if (urgent) pushNotify_(`【急單】${id} ${x.customer} ${x.pickup_date} ${x.pickup_time} ${x.pickup_place} → ${x.delivery_place}`);
    if (j['群組角色'] === '專車' && x.missing && x.missing.length && j['發訊人ID'])
      push_(j['發訊人ID'], `${id} ${x.customer} 已登記，但缺：${x.missing.join('、')}。麻煩在原訊息按「回覆」，寫【異動】補上`);
  });
  return ids.length ? '建單 ' + ids.join('、') : '不是訂單';
}
function fixAsusDate_(j, x) {                        // 文字模式：華碩彙總上是結單日時，改成下一個工作日
  if (j['群組角色'] === '華碩' && x.pickup_date && cfg_('華碩日期順延') === '是') x.pickup_date = nextWorkday_(x.pickup_date);
}
function toRow_(x) {
  return {
    '客戶': x.customer || '', '取貨日期': x.pickup_date || '', '取貨時間': x.pickup_time || '', '取貨地點': x.pickup_place || '',
    '交貨日期': x.delivery_date || '', '交貨時間': x.delivery_time || '', '交貨地點': x.delivery_place || '',
    '貨量': x.quantity || '', '注意事項': x.notes || ''
  };
}
function newOrderId_() {
  const prefix = fmt_(new Date(), 'yyMMdd');
  const n = readRows_('訂單').filter(o => o['單號'].startsWith(prefix)).length + 1;
  return prefix + '-' + String(n).padStart(2, '0');
}

// F3：AI 把派車訊息對到單
function applyDispatch_(j, r) {
  const orders = readRows_('訂單');
  const done = [];
  (r.matches || []).forEach(m => {
    const o = orders.find(x => x['單號'] === m.order_id);
    if (!o) return;                                  // AI 編出不存在的單號就略過
    const driver = driverByName_(m.driver);
    const change = { '車型': j['群組角色'], '最後更新': now_() };
    if (driver) Object.assign(change, { '狀態': '已派', '司機': driver });
    else if (o['狀態'] === '待轉發') change['狀態'] = '已轉發';
    setCells_('訂單', o._row, change);
    done.push(o['單號'] + (driver ? '→' + driver : ''));
  });
  const miss = (r.unmatched || []).filter(s => s.trim());
  return (done.length ? '對到 ' + done.join('、') : '沒對到單') + (miss.length ? '；沒對到的行：' + miss.join('｜') : '');
}
function driverByName_(name) {                       // 用「司機」分頁的姓名、別名對回本名
  name = String(name || '').replace(/^@/, '').trim();
  if (!name) return '';
  const d = readRows_('司機').find(r => r['姓名'] === name ||
    String(r['別名']).split(/[,，、]/).map(s => s.trim()).includes(name));
  return d ? d['姓名'] : name;                       // 對不到就照原文記，試跑時再補別名
}

// F6：司機回報空車（這一版不自動結單，只記空車時間）
function handleDriverDone_(ev) {
  const name = driverName_(ev.source.groupId, ev.source.userId);
  const d = readRows_('司機').find(r => r['姓名'] === name);
  if (d) setCells_('司機', d._row, { '最後空車時間': now_() });
  log_(ev, name + ' 空車');
  const left = readRows_('訂單').filter(o => o['取貨日期'] === today_() && ['待轉發', '已轉發'].includes(o['狀態']));
  if (!left.length) return;
  reply_(ev.replyToken, `${name} 已空車，今天還有 ${left.length} 趟沒派：\n` +
    left.slice(0, 5).map(o => `・${o['單號']} ${o['客戶']} ${o['取貨時間']} ${o['取貨地點']}`).join('\n'));
}
function driverName_(groupId, userId) {
  if (!userId) return '司機';
  const d = readRows_('司機').find(r => r['LINE使用者ID'] === userId);
  if (d) return d['姓名'];
  const name = lineApi_('/group/' + groupId + '/member/' + userId, 'get').displayName || userId;
  appendRow_('司機', { '姓名': name, 'LINE使用者ID': userId }); // 第一次出現就自動建檔
  return name;
}

// F7：行政回覆原訊息標【異動】【取消】；一則訊息建了好幾張單就一起改
function handleChange_(ev, role, text) {
  const list = readRows_('訂單').filter(r => r['原訊息ID'] === ev.message.quotedMessageId && r['狀態'] !== '取消');
  if (!list.length) return log_(ev, '異動：找不到原單');
  const ids = list.map(o => o['單號']);
  if (text.includes('【取消】')) {
    list.forEach(o => {
      setCells_('訂單', o._row, { '狀態': '取消', '最後更新': now_() });
      if (o['司機']) pushNotify_(`${o['單號']} 已取消，原本派給 ${o['司機']}，記得通知司機`);
    });
    if (role !== '華碩') reply_(ev.replyToken, '已取消 ' + ids.join('、'));
    return;
  }
  enqueue_('change', ev, role, { '內容': list[0]['原文'] + '\n\n【異動內容，以這裡為準】\n' + text, '單號': ids.join(',') });
  if (role !== '華碩') reply_(ev.replyToken, `收到，${ids.join('、')} 更新中`);
}
function applyChange_(j, r) {
  const all = readRows_('訂單');
  const done = [];
  j['單號'].split(',').forEach((id, i) => {
    const o = all.find(x => x['單號'] === id), x = (r.orders || [])[i];
    if (!o || !x) return;
    fixAsusDate_(j, x);
    const row = toRow_(x);
    Object.keys(row).forEach(k => { if (!row[k]) delete row[k]; });   // 沒讀到的欄位不蓋掉
    setCells_('訂單', o._row, Object.assign(row, { '缺資料': (x.missing || []).join('、'), '最後更新': now_() }));
    if (o['司機']) pushNotify_(`${id} 有異動，已派給 ${o['司機']}，記得通知司機`);
    done.push(id);
  });
  return done.length ? '已更新 ' + done.join('、') : '異動：AI 沒讀出內容';
}

// ==================== 5-10 定時提醒、每日總表、離線通知 ====================
// F4：平日 16:45 核對華碩的單有沒有轉到大、小車群，順便報下個工作日趟數
function checkAsus() {
  if (Number(fmt_(new Date(), 'u')) >= 6) return;            // 週末不發
  const orders = readRows_('訂單').filter(o => o['狀態'] !== '取消');
  const notMoved = orders.filter(o => o['來源群組'] === '華碩' && o['建立時間'].startsWith(today_()) && o['狀態'] === '待轉發');
  const next = orders.filter(o => o['取貨日期'] === nextWorkday_(today_()));
  let msg = `下個工作日目前共 ${next.length} 趟（華碩 ${next.filter(o => o['來源群組'] === '華碩').length} 趟）`;
  if (notMoved.length) msg += '\n華碩今天的單還沒轉到大、小車群：\n' +
    notMoved.map(o => `・${o['單號']} ${o['客戶']} ${o['貨量']}`).join('\n');
  pushNotify_(msg);                                         // 合成一則，省則數
}

// F5：07:30 看今天和之前（隔日補位）；17:30 看未來 3 天（週五就會包含週末和週一）
//     19:30、21:00 已拿掉（省推播則數），老闆要看就私訊機器人「未派」
function remindToday()    { remind_('0000/00/00', today_(), '今天和之前'); }
function remindUpcoming() { remind_(addDays_(1), addDays_(3), '未來 3 天'); }
function remind_(from, to, label) {
  const open = readRows_('訂單').filter(o => ['待轉發', '已轉發'].includes(o['狀態']));
  const list = open.filter(o => o['取貨日期'] && o['取貨日期'] >= from && o['取貨日期'] <= to);
  const noDate = open.filter(o => !o['取貨日期']);
  if (!list.length && !noDate.length) return;                 // 沒有就不發
  const line = o => `・${o['取貨日期'] ? o['取貨日期'].slice(5) : ''} ${o['單號']} ${o['客戶']} ${o['取貨時間']} ` +
    `${o['取貨地點']} → ${o['交貨地點']}` + (o['缺資料'] ? `（缺${o['缺資料']}）` : '');
  let msg = `${label}還有 ${list.length} 趟沒派：\n` + list.map(line).join('\n');
  if (noDate.length) msg += `\n\n日期不明 ${noDate.length} 趟，請確認：\n` + noDate.map(line).join('\n');
  pushNotify_(msg);
}

// F11：老闆、調度私訊機器人查「還有哪些車沒派」。用回覆（reply），不算推播則數
function handleDirect_(ev) {
  if (ev.type !== 'message' && ev.type !== 'follow') return;
  const allowed = ids_('派車人ID').concat(ids_('提醒對象ID')).includes(ev.source.userId);
  log_(ev, ev.type === 'follow' ? '加好友' + (allowed ? '' : '（未開通）') : allowed ? '私訊查詢' : '私訊（未開通）');
  if (!allowed) return reply_(ev.replyToken, '這個帳號只提供公司內部查詢，需要開通請聯絡管理員。');
  const text = ev.type === 'message' && ev.message.type === 'text' ? ev.message.text.trim() : '';
  if (/狀態/.test(text)) return reply_(ev.replyToken, statusReport_());
  if (/未派|沒派|待派|還有|哪些/.test(text)) return reply_(ev.replyToken, unassignedReport_(text));
  reply_(ev.replyToken, '可以私訊問我：\n・未派（今天到未來 3 天，含之前漏派的）\n・今天未派\n・明天未派\n・12/9 未派\n・狀態（AI 電腦有沒有在跑）');
}

// 依問句裡的日期挑出「待轉發」「已轉發」的單，分成還沒轉、大車沒派、小車沒派
function unassignedReport_(text) {
  let from = '0000/00/00', to = addDays_(3), label = '今天到未來 3 天（含之前漏派的）';
  const md = text.match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
  if (/今天|今日/.test(text)) { to = today_(); label = '今天（含之前漏派的）'; }
  else if (/明天|明日/.test(text)) { from = to = addDays_(1); label = '明天'; }
  else if (/後天/.test(text)) { from = to = addDays_(2); label = '後天'; }
  else if (md) {
    const y = Number(today_().slice(0, 4)), mmdd = md[1].padStart(2, '0') + '/' + md[2].padStart(2, '0');
    from = to = (y + '/' + mmdd) < addDays_(-180) ? (y + 1) + '/' + mmdd : y + '/' + mmdd;   // 12 月問 1/5 = 明年
    label = mmdd + ' ';
  }
  const open = readRows_('訂單').filter(o => ['待轉發', '已轉發'].includes(o['狀態']));
  const list = open.filter(o => o['取貨日期'] && o['取貨日期'] >= from && o['取貨日期'] <= to)
    .sort((a, b) => (a['取貨日期'] + a['取貨時間']).localeCompare(b['取貨日期'] + b['取貨時間']));
  const noDate = from === '0000/00/00' ? open.filter(o => !o['取貨日期']) : [];
  // 剛貼的訊息 AI 還沒讀完，單還不在「訂單」裡；先講清楚，免得以為沒有單
  const reading = readRows_('AI佇列').filter(j => j['狀態'] === '待處理' || j['狀態'] === '處理中').length;
  const tail = reading ? `\n\n（還有 ${reading} 則訊息 AI 正在讀，1～2 分鐘後再問一次會比較準）` : '';
  if (!list.length && !noDate.length) return `${label}沒有未派的車 👍` + tail;

  const short = s => String(s || '').split(/[,，]/)[0].trim().slice(0, 14);
  const line = o => `・${o['取貨日期'] ? o['取貨日期'].slice(5) + ' ' : ''}${o['取貨時間'] ? o['取貨時間'] + ' ' : ''}${o['客戶']}` +
    (o['取貨地點'] || o['交貨地點'] ? ` ${short(o['取貨地點'])}→${short(o['交貨地點'])}` : (o['貨量'] ? ' ' + o['貨量'] : '')) +
    (o['急單'] === '是' ? ' 【急】' : '') + (o['缺資料'] ? `（缺${o['缺資料']}）` : '');
  const part = (title, xs) => xs.length ? `\n\n【${title}】${xs.length} 趟\n` + xs.map(line).join('\n') : '';
  const moved = list.filter(o => o['狀態'] === '已轉發');
  const msg = `${label}還有 ${list.length + noDate.length} 趟沒派` +
    part('還沒轉到大、小車群', list.filter(o => o['狀態'] === '待轉發')) +
    part('大車群，還沒指定司機', moved.filter(o => o['車型'] === '大車')) +
    part('小車群，還沒指定司機', moved.filter(o => o['車型'] === '小車')) +
    part('已轉發，車型不明', moved.filter(o => o['車型'] !== '大車' && o['車型'] !== '小車')) +
    part('日期不明，請確認', noDate);
  return (msg.length > 4700 ? msg.slice(0, 4700) + '\n…太長了，其餘請看試算表' : msg) + tail;
}

// F9：22:00 寫一列每日總表
function dailySummary() {
  const list = readRows_('訂單').filter(o => o['取貨日期'] === today_() && o['狀態'] !== '取消');
  const byDriver = {};
  list.forEach(o => { if (o['司機']) byDriver[o['司機']] = (byDriver[o['司機']] || 0) + 1; });
  appendRow_('每日總表', {
    '日期': today_(), '總趟數': list.length,
    '大車趟數': list.filter(o => o['車型'] === '大車').length,
    '小車趟數': list.filter(o => o['車型'] === '小車').length,
    '未派趟數': list.filter(o => ['待轉發', '已轉發'].includes(o['狀態'])).length,
    '各司機趟數': Object.entries(byDriver).map(([k, v]) => k + ' ' + v).join('、')
  });
}

// F10：每 30 分鐘看一次，一天最多通知一次：
//   ・佇列有工作等超過 20 分鐘
//   ・「離線通知時段」內（預設 8-20 點），worker 超過 30 分鐘沒上線（下班關機不會被吵）
function checkWorker() {
  if (cfg_('離線通知日') === today_()) return;
  const ago = min => fmt_(new Date(Date.now() - min * 60000), 'yyyy/MM/dd HH:mm');
  const stuck = readRows_('AI佇列').filter(j => j['狀態'] === '待處理' && j['建立時間'] < ago(20));
  const seen = cfg_('worker最後上線');
  const hours = (cfg_('離線通知時段') || '8-20').split('-').map(Number);
  const hour = Number(fmt_(new Date(), 'H'));
  const silent = seen && seen < ago(30) && hour >= hours[0] && hour < hours[1];
  if (!stuck.length && !silent) return;
  setCfg_('離線通知日', today_());
  pushNotify_(stuck.length
    ? `AI 電腦可能沒開：有 ${stuck.length} 則訊息等超過 20 分鐘還沒處理。開機後會自動補做。`
    : `AI 電腦可能沒開或 worker 停了（最後上線 ${seen.slice(5)}）。新訊息會先排隊，開機後自動補做。`);
}

// ==================== F12 健康檢查、自動更新 ====================
// worker 每 20 秒拿一次工作；每 5 分鐘記一次「最後上線」和版本到「設定」分頁（不用每次都寫）
function workerSeen_(req) {
  const cache = CacheService.getScriptCache();
  if (cache.get('workerSeen')) return;
  cache.put('workerSeen', '1', 300);
  setCfg_('worker最後上線', now_());
  if (req.version) setCfg_('worker版本', req.version + (req.host ? '（' + req.host + '）' : ''));
}

// 新版 worker.py 由 tools/publish_worker.ps1 寫進 worker_code.js（WORKER_PY_SHA、WORKER_PY_B64）
function workerUpdate_(sha) {
  if (typeof WORKER_PY_SHA === 'undefined' || sha === WORKER_PY_SHA) return {};
  return { sha: WORKER_PY_SHA, code: WORKER_PY_B64 };
}

// 私訊「狀態」：給老闆、管理員看 worker 有沒有在跑
function statusReport_() {
  const q = readRows_('AI佇列');
  const waiting = q.filter(j => j['狀態'] === '待處理' || j['狀態'] === '處理中');
  const failed = q.filter(j => j['狀態'] === '錯誤' && j['建立時間'] >= addDays_(-1));
  const latest = typeof WORKER_PY_SHA === 'undefined' ? '' : WORKER_PY_SHA.slice(0, 8);
  const ver = cfg_('worker版本');
  return `worker 最後上線：${cfg_('worker最後上線') || '沒有紀錄'}\n` +
    `worker 版本：${ver || '不明'}` + (latest && ver && !ver.startsWith(latest) ? `（最新是 ${latest}，一小時內會自動更新）` : '') + '\n' +
    `排隊中的訊息：${waiting.length} 則` + (waiting.length ? `（最早 ${waiting[0]['建立時間'].slice(5)}）` : '') + '\n' +
    `最近一天處理失敗：${failed.length} 則` + (failed.length ? '（請看「AI佇列」分頁的「結果」欄）' : '');
}

// 每週日凌晨：訊息紀錄留 90 天，AI 佇列完成的留 7 天，試算表才不會越跑越慢
function cleanup() {
  withLock_(() => {
    trimSheet_('訊息紀錄', r => r['時間'] >= addDays_(-90));
    trimSheet_('AI佇列', r => r['狀態'] !== '完成' || r['建立時間'] >= addDays_(-7));
  });
}
function trimSheet_(name, keep) {
  const sh = SS.getSheetByName(name);
  const values = sh.getDataRange().getDisplayValues();
  const head = values.shift();
  if (!values.length) return;
  const rows = values.filter(r => keep(Object.fromEntries(head.map((h, i) => [h, r[i]]))));
  sh.getRange(2, 1, values.length, head.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
}

// 只要執行一次：建立所有定時觸發
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  const at = (fn, h, m) => ScriptApp.newTrigger(fn).timeBased().atHour(h).nearMinute(m).everyDays(1).create();
  at('remindToday', 7, 30);
  at('checkAsus', 16, 45);
  at('remindUpcoming', 17, 30);
  at('dailySummary', 22, 0);
  ScriptApp.newTrigger('checkWorker').timeBased().everyMinutes(30).create();
  ScriptApp.newTrigger('cleanup').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
}

// ==================== 6-2 正確率測試 ====================
// 把「測試」分頁還沒跑過的每一列排進 AI 佇列
function testAccuracy() {
  readRows_('測試').forEach(t => {
    if (t['AI取貨日期']) return;                 // 已經跑過的跳過；要重跑就清掉 AI 開頭的欄位
    enqueue_('test', null, '專車', { '內容': t['原文'], '單號': t._row });
  });
}
// AI 讀完一則，寫回「測試」分頁那一列
function applyTest_(j, r) {
  const x = (r.orders || [])[0] || {};
  setCells_('測試', Number(j['單號']), {
    'AI取貨日期': x.pickup_date || '(空)', 'AI取貨地點': x.pickup_place || '(空)', 'AI交貨地點': x.delivery_place || '(空)'
  });
  return '測試完成';
}
