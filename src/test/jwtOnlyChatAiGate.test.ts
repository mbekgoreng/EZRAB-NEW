/**
 * Pengecualian JWT-only Chat AI (perintah owner 2026-12-16).
 *
 * Live Push #64: saldo 8.100 terbaca, tetapi Chat AI ditolak gerbang
 * cookie (ACCESS_REQUIRED) di host Preview baru — cookie gerbang
 * terikat host. Perbaikannya dua lapis yang WAJIB berpasangan:
 *   1. middleware.ts meloloskan path eksekusi AI persis
 *      (/api/ai/chat, /api/ai/tools/execute,
 *      /api/ai/multi-provider/execute) tanpa cookie HANYA bila
 *      permintaan membawa Authorization Bearer.
 *   2. gateway (handleAiRequest → authenticateRequest strictBearer)
 *      memverifikasi Bearer itu server-side: palsu/kedaluwarsa = 401
 *      AUTH_REQUIRED, TIDAK jatuh ke degraded Preview tanpa
 *      identitas (itu akan membuka AI gratis).
 * Tanpa Bearer + tanpa cookie = tetap ACCESS_REQUIRED di middleware.
 * Cookie gerbang sah (demo) berjalan seperti semula. Lookalike dan
 * /api/market/* tetap tergerbang.
 *
 * Jalankan: npx --yes tsx src/test/jwtOnlyChatAiGate.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import assert from 'node:assert/strict';

process.env.EZRAB_ACCESS_CODE = '7355';
process.env.EZRAB_ACCESS_SESSION_SECRET = 'test-secret-min-16-chars-long';

// @ts-ignore — plain JS server modules
const { createSessionToken } = await import('../../api/_lib/accessGate.js');
// @ts-ignore — Edge middleware (Web APIs only)
const middleware = (await import('../../middleware')).default;
// @ts-ignore — plain JS server module
const { authenticateRequest } = await import('../../api/_lib/security.js');
// @ts-ignore — plain JS server module
const { handleAiRequest } = await import('../../api/_lib/aiGateway.js');

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ok - ${name}`);
  } catch (err) {
    console.error(`  FAIL - ${name}`);
    throw err;
  }
}

const sessionCookie = `ezrab_access=${createSessionToken(process.env.EZRAB_ACCESS_SESSION_SECRET!)}`;
const AI_PATHS = ['/api/ai/chat', '/api/ai/tools/execute', '/api/ai/multi-provider/execute'];

console.log('jwtOnlyChatAiGate tests');

await check('middleware: path AI persis + Bearer (tanpa cookie) -> lolos ke handler', async () => {
  for (const p of AI_PATHS) {
    const out = await middleware(new Request(`https://ezrab.site${p}`, {
      method: 'POST',
      headers: { authorization: 'Bearer jwt-pengguna-nyata' },
    }));
    assert.equal(out, undefined, p);
  }
});

await check('middleware: path AI tanpa Bearer + tanpa cookie -> 401 ACCESS_REQUIRED', async () => {
  for (const p of AI_PATHS) {
    const out = await middleware(new Request(`https://ezrab.site${p}`, { method: 'POST' }));
    assert.ok(out instanceof Response, p);
    assert.equal(out.status, 401, p);
    assert.equal((await out.json()).error, 'ACCESS_REQUIRED', p);
  }
  // Header Authorization bukan Bearer / Bearer kosong bukan pengecualian.
  for (const h of ['Basic abc', 'Bearer', 'Bearer   ']) {
    const out = await middleware(new Request('https://ezrab.site/api/ai/chat', {
      method: 'POST',
      headers: { authorization: h },
    }));
    assert.ok(out instanceof Response, h);
    assert.equal(out.status, 401, h);
  }
});

await check('middleware: cookie gerbang sah (demo) tanpa Bearer -> lolos seperti semula', async () => {
  for (const p of AI_PATHS) {
    const out = await middleware(new Request(`https://ezrab.site${p}`, {
      method: 'POST',
      headers: { cookie: sessionCookie },
    }));
    assert.equal(out, undefined, p);
  }
});

await check('middleware: lookalike + market + providers tetap tergerbang walau ber-Bearer', async () => {
  for (const p of ['/api/ai/chat-extra', '/api/ai/tools/execute-extra', '/api/ai/multi-provider/providers', '/api/market/search']) {
    const out = await middleware(new Request(`https://ezrab.site${p}`, {
      headers: { authorization: 'Bearer jwt-pengguna-nyata' },
    }));
    assert.ok(out instanceof Response, p);
    assert.equal(out.status, 401, p);
  }
  const app = await middleware(new Request('https://ezrab.site/app/ezrab-ai', {
    headers: { authorization: 'Bearer jwt-pengguna-nyata' },
  }));
  assert.ok(app instanceof Response);
  assert.equal(app.status, 307);
});

// --- Handler: strictBearer -------------------------------------------------
const jwtOk = async (t: string) =>
  t === 'good'
    ? { ok: true, user: { id: 'user-1', email: 'a@b.id', isAnonymous: false } }
    : { ok: false, reason: 'invalid_token' };
const mkReq = (headers: Record<string, string> = {}): any => ({
  headers,
  socket: { remoteAddress: '203.0.113.11' },
});
function setPreviewEnv(): void {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key-untuk-tes';
  process.env.VERCEL_ENV = 'preview';
  delete process.env.AI_ALLOW_ANONYMOUS;
  delete process.env.AI_GATEWAY_TOKEN;
  delete process.env.APP_ENV;
}
function clearEnv(): void {
  for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'AI_ALLOW_ANONYMOUS', 'AI_GATEWAY_TOKEN', 'VERCEL_ENV', 'APP_ENV']) {
    delete process.env[k];
  }
}

await check('handler strictBearer: Bearer sah -> identitas JWT', async () => {
  setPreviewEnv();
  try {
    const r = await authenticateRequest(mkReq({ authorization: 'Bearer good' }), { jwtVerifier: jwtOk, strictBearer: true });
    assert.equal(r.ok, true);
    assert.equal(r.method, 'jwt');
    assert.equal(r.user?.id, 'user-1');
  } finally { clearEnv(); }
});

await check('handler strictBearer: Bearer palsu/kedaluwarsa di Preview -> 401, BUKAN degraded', async () => {
  setPreviewEnv();
  try {
    const r = await authenticateRequest(mkReq({ authorization: 'Bearer palsu' }), { jwtVerifier: jwtOk, strictBearer: true });
    assert.equal(r.ok, false);
    assert.equal(r.method, 'jwt');
    // Tanpa strictBearer perilaku failsafe lama utuh (pin 2026-12-02).
    const legacy = await authenticateRequest(mkReq({ authorization: 'Bearer palsu' }), { jwtVerifier: jwtOk });
    assert.equal(legacy.ok, true);
    assert.equal(legacy.degraded, true);
  } finally { clearEnv(); }
});

await check('handler strictBearer: tanpa Bearer di Preview -> degraded lama utuh (demo ber-cookie)', async () => {
  setPreviewEnv();
  try {
    const r = await authenticateRequest(mkReq(), { jwtVerifier: jwtOk, strictBearer: true });
    assert.equal(r.ok, true);
    assert.equal(r.method, 'none');
    assert.equal(r.degraded, true);
  } finally { clearEnv(); }
});

await check('handler strictBearer: produksi Bearer palsu tetap fail-closed', async () => {
  setPreviewEnv();
  process.env.VERCEL_ENV = 'production';
  try {
    const r = await authenticateRequest(mkReq({ authorization: 'Bearer palsu' }), { jwtVerifier: jwtOk, strictBearer: true });
    assert.equal(r.ok, false);
  } finally { clearEnv(); }
});

// --- Pipeline handleAiRequest ----------------------------------------------
function mockRes(): any {
  return {
    headers: {} as Record<string, string>,
    statusCode: 200,
    body: null as any,
    writableFinished: false,
    setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
    status(c: number) { this.statusCode = c; return this; },
    json(o: any) { this.body = o; this.writableFinished = true; return this; },
    end() { this.writableFinished = true; return this; },
    on() {}, off() {},
  };
}

await check('pipeline: Bearer palsu -> 401 AUTH_REQUIRED, provider TIDAK dipanggil', async () => {
  setPreviewEnv();
  const realFetch = globalThis.fetch;
  let providerCalls = 0;
  (globalThis as any).fetch = async () => { providerCalls += 1; throw new Error('provider tidak boleh dipanggil'); };
  try {
    const res = mockRes();
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://ezrab-site-abc-yf-arch.vercel.app', authorization: 'Bearer palsu' },
      body: { message: 'halo', productId: 'EZRAB_AI', mode: 'fast' },
      socket: { remoteAddress: '203.0.113.12' },
    };
    await handleAiRequest(req, res, { jwtVerifier: jwtOk, productIdToMode: () => 'chat' });
    assert.equal(res.statusCode, 401);
    assert.equal(res.body?.errorCode, 'AUTH_REQUIRED');
    assert.equal(providerCalls, 0);
  } finally {
    (globalThis as any).fetch = realFetch;
    clearEnv();
  }
});

await check('pipeline: Bearer sah tanpa cookie -> 200 (identitas dari JWT)', async () => {
  setPreviewEnv();
  process.env.CROWN_API_KEY = 'kunci-tes';
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async (url: any) => {
    if (!String(url).startsWith('https://crown.ai.id')) throw new Error('host tak dikenal: ' + url);
    const payload = { choices: [{ message: { content: 'Halo dari gateway' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } };
    return {
      ok: true, status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      body: null,
      text: async () => JSON.stringify(payload),
      json: async () => payload,
    };
  };
  try {
    const res = mockRes();
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://ezrab-site-abc-yf-arch.vercel.app', authorization: 'Bearer good' },
      body: { message: 'halo', productId: 'EZRAB_AI', mode: 'fast' },
      socket: { remoteAddress: '203.0.113.13' },
    };
    await handleAiRequest(req, res, { jwtVerifier: jwtOk, productIdToMode: () => 'chat' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 200));
    assert.equal(res.body?.success, true);
  } finally {
    (globalThis as any).fetch = realFetch;
    delete process.env.CROWN_API_KEY;
    clearEnv();
  }
});

console.log(`\n${passed} checks passed`);
