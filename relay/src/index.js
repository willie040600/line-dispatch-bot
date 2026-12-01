// LINE → 中繼站（Cloudflare Workers）→ Apps Script
//
// Apps Script 偶爾會在門口就把請求擋掉（Google 端，0 秒失敗、沒有紀錄），
// LINE 送一次失敗就不會再送，訊息就掉了。中繼站先收下 LINE 的訊息、馬上回 LINE「收到」，
// 再自己轉給 Apps Script，失敗就一直重試，直到成功。
//
// 需要的祕密（用 wrangler secret put 設定，不寫在程式裡）：
//   CHANNEL_SECRET  LINE Developers 裡的 Channel secret，用來確認訊息真的是 LINE 送來的
//   GAS_URL         Apps Script 網址，含 ?key=WEBHOOK_KEY

const INLINE_BUDGET_MS = 25000;   // 免費方案回應後只能再跑 30 秒，先在這段時間內直接重試

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/') return new Response('relay ok');
    if (req.method !== 'POST' || url.pathname !== '/line') return new Response('not found', { status: 404 });

    const body = await req.text();
    if (!(await validSignature(body, req.headers.get('x-line-signature'), (env.CHANNEL_SECRET || '').trim()))) {
      return new Response('bad signature', { status: 401 });
    }
    ctx.waitUntil(deliver(body, env));
    return new Response('OK');
  },

  // 重試佇列：每則失敗的訊息一次處理一則，越等越久（30 秒、1 分、2 分…最多 10 分鐘一次）
  async queue(batch, env) {
    for (const msg of batch.messages) {
      if (await forward(msg.body, env, 60000)) {
        console.log('重試成功，第', msg.attempts, '次');
        msg.ack();
      } else {
        msg.retry({ delaySeconds: Math.min(600, 30 * 2 ** Math.min(msg.attempts - 1, 5)) });
      }
    }
  },
};

// 先直接送；25 秒內都失敗就丟進重試佇列
async function deliver(body, env) {
  const start = Date.now();
  for (let i = 0; ; i++) {
    const left = INLINE_BUDGET_MS - (Date.now() - start);
    if (left < 3000) break;
    if (await forward(body, env, left)) return;
    if (i >= 3) break;
    await sleep(1000 * 2 ** i);   // 1、2、4 秒後再試
  }
  console.log('直接轉送失敗，排進重試佇列');
  await env.RETRY.send(body);
}

// 送給 Apps Script，回應內容是 OK 才算成功
async function forward(body, env, timeoutMs) {
  try {
    const r = await fetch(env.GAS_URL.trim(), {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = (await r.text()).trim();
    if (text === 'OK') return true;
    console.log('Apps Script 回應', r.status, text.slice(0, 80));
  } catch (err) {
    console.log('連不到 Apps Script', String(err));
  }
  return false;
}

// LINE 用 Channel secret 對內容做 HMAC-SHA256，放在 x-line-signature 標頭
async function validSignature(body, signature, secret) {
  if (!signature || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  const expected = enc.encode(btoa(String.fromCharCode(...mac)));
  const given = enc.encode(signature);
  return expected.byteLength === given.byteLength && crypto.subtle.timingSafeEqual(expected, given);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
