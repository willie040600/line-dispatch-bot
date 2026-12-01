// 用 Node 直接跑中繼站程式（不用 wrangler dev），搭配一個會故意斷線的假 Apps Script。
// 測：LINE 簽章驗證、直接重試、重試佇列。
// 用法（在專案資料夾）：node tests/relay_test.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));   // Workers 才有的函式

const here = path.dirname(fileURLToPath(import.meta.url));
const relay = (await import(pathToFileURL(path.join(here, '..', 'relay', 'src', 'index.js')))).default;

// 假的 Apps Script：前 failFirst 次直接斷線（模擬 Google 0 秒失敗），之後回 OK
let failFirst = 0;
let hits = 0;
const server = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits++;
    if (hits <= failFirst) return req.socket.destroy();
    res.end('OK');
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const env = {
  CHANNEL_SECRET: 'local-test-secret',
  GAS_URL: `http://127.0.0.1:${server.address().port}/exec?key=test`,
  RETRY: { send: async b => queued.push(b) },
};
let queued = [];
let failed = 0;
const check = (name, cond) => { console.log((cond ? '✔ ' : '✘ ') + name); if (!cond) failed++; };

function lineRequest(sig) {
  const body = JSON.stringify({ events: [{ type: 'message', webhookEventId: 'T1', message: { type: 'text', text: '測試' } }] });
  const s = sig ?? createHmac('sha256', env.CHANNEL_SECRET).update(body).digest('base64');
  return new Request('https://relay.example/line', { method: 'POST', body, headers: { 'x-line-signature': s } });
}
async function send(sig) {
  const pending = [];
  const r = await relay.fetch(lineRequest(sig), env, { waitUntil: p => pending.push(p) });
  await Promise.all(pending);
  return r;
}

const quiet = console.log;
console.log = () => {};                                                    // 中繼站自己的紀錄先關掉
let r = await send('wrong');
console.log = quiet;
check('錯誤簽章 → 401', r.status === 401);

failFirst = 2; hits = 0; queued = [];
console.log = () => {};
r = await send();
console.log = quiet;
check('前 2 次斷線、第 3 次成功 → 不進重試佇列', r.status === 200 && hits === 3 && queued.length === 0);

failFirst = 99; hits = 0; queued = [];
console.log = () => {};
r = await send();
let delay;
await relay.queue({ messages: [{ body: queued[0], attempts: 1, ack() {}, retry(o) { delay = o.delaySeconds; } }] }, env);
console.log = quiet;
check('一直斷線 → 直接重試 4 次後排進重試佇列', hits === 5 && queued.length === 1);
check('佇列重試失敗 → 30 秒後再試', delay === 30);

failFirst = 0;
let acked = false;
console.log = () => {};
await relay.queue({ messages: [{ body: queued[0], attempts: 2, ack() { acked = true; }, retry() {} }] }, env);
console.log = quiet;
check('Google 恢復 → 佇列送達並 ack', acked);

server.close();
console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
process.exit(failed ? 1 : 0);
