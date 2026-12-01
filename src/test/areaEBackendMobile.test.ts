/**
 * AREA E (Backend/API + Mobile) — suite regresi audit 2026-12-02.
 *
 * Setiap blok membuktikan satu perbaikan audit Area E:
 *  E-01 accessGate.parseCookies tidak melempar untuk cookie rusak
 *       (sebelumnya URIError → /api/access/session 500 → gerbang
 *       terkunci di fase unconfigured).
 *  E-02 gateway meneruskan penanda truncated (finish_reason 'length')
 *       dari provider ke hasil executeAI + parseSseStreamContent
 *       (sebelumnya finish_reason dibuang — lubang kedua D-03).
 *  E-06 PDF ke mode vision = MEDIA_NOT_SUPPORTED_FOR_MODE (400),
 *       bukan 502 generik.
 *  E-03 kebijakan server mengikuti bahasa pengguna (keputusan owner
 *       2026-11-06), bukan memaksa Bahasa Indonesia.
 *  E-05 handler undangan menjawab 500 JSON tersanitasi saat service
 *       melempar (sebelumnya lemparan tak tertangkap).
 *  E-07 /api/market/search menerima body string JSON + menolak JSON
 *       rusak dengan 400 INVALID_BODY (sebelumnya MISSING_PARAMS
 *       menyesatkan untuk body string yang sah).
 *  E-10 estimasi kredit membawa tariffStatus DRAFT_BELUM_TERKALIBRASI.
 *  E-19 rateLimit membatasi ukuran peta bucket (evict tertua).
 *  E-24 kandidat Serper berlink rusak dilewati per kandidat
 *       (sebelumnya membunuh seluruh hasil pencarian).
 *  E-04/E-09 helper header RAB mobile + urutan proyek terbaru.
 *  E-08 input mobile v3 font 16px (anti zoom otomatis iOS).
 *
 * Jalankan: npx --yes tsx src/test/areaEBackendMobile.test.ts
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function mockRes() {
  const res: any = {
    statusCode: 0,
    body: undefined as any,
    headers: {} as Record<string, string>,
    headersSent: false,
    writableFinished: false,
    setHeader(k: string, v: string) {
      res.headers[k] = v;
    },
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    json(b: any) {
      res.body = b;
      res.headersSent = true;
      return res;
    },
    end() {
      res.headersSent = true;
      return res;
    },
    on() {},
    off() {},
  };
  return res;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../..');

// ---------------------------------------------------------------- E-01 ---
console.log('\n[E-01] accessGate — cookie rusak tidak melempar');
{
  const gate: any = await import('../../api/_lib/accessGate.js');
  let threw = false;
  let parsed: any = null;
  try {
    parsed = gate.parseCookies('ezrab_access=%; other=abc');
  } catch {
    threw = true;
  }
  check('parseCookies cookie "%" tidak melempar', !threw);
  check('cookie rusak diabaikan, cookie sah tetap terbaca', parsed && parsed.other === 'abc' && !('ezrab_access' in parsed));

  const env = { EZRAB_ACCESS_CODE: 'kode-uji', EZRAB_ACCESS_SESSION_SECRET: 'secret-uji-1234567890' };
  let threw2 = false;
  let session: any = null;
  try {
    session = gate.checkAccessSession({ headers: { cookie: 'ezrab_access=%E0%A4%A' } }, env);
  } catch {
    threw2 = true;
  }
  check('checkAccessSession cookie rusak tidak melempar', !threw2);
  check('checkAccessSession cookie rusak = sesi tidak aktif', session && session.active === false && session.configured === true);

  const token = gate.createSessionToken(env.EZRAB_ACCESS_SESSION_SECRET);
  const okSession = gate.checkAccessSession(
    { headers: { cookie: `ezrab_access=${encodeURIComponent(token)}` } },
    env,
  );
  check('sesi sah tetap aktif sesudah perbaikan', okSession.active === true);
}

// ---------------------------------------------------------------- E-02 ---
console.log('\n[E-02] gateway — penanda truncated (finish_reason)');
const gateway: any = await import('../../api/_lib/aiGateway.js');
{
  const sse = gateway.parseSseStreamContent(
    'data: {"choices":[{"delta":{"content":"halo"},"finish_reason":null}]}\n\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n' +
      'data: [DONE]\n',
  );
  check('parseSseStreamContent mempertahankan finishReason length', sse && sse.finishReason === 'length', JSON.stringify(sse));
  check('parseSseStreamContent konten tetap utuh', sse && sse.content === 'halo');

  const savedKey = process.env.CROWN_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.CROWN_API_KEY = 'kunci-uji-area-e';
  try {
    const jsonResponse = (finishReason: string) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () =>
        JSON.stringify({
          choices: [{ message: { content: '{"items":[]}' }, finish_reason: finishReason }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
    });

    globalThis.fetch = (async () => jsonResponse('length')) as any;
    const rLen = await gateway.executeAI({ message: 'uji', mode: 'chat', temperature: 0.3, maxTokens: 100, jsonMode: true });
    check('executeAI finish_reason length -> ok + truncated true', rLen.ok === true && rLen.truncated === true && rLen.finishReason === 'length', JSON.stringify({ ok: rLen.ok, truncated: rLen.truncated, finishReason: rLen.finishReason }));

    globalThis.fetch = (async () => jsonResponse('stop')) as any;
    const rStop = await gateway.executeAI({ message: 'uji', mode: 'chat', temperature: 0.3, maxTokens: 100, jsonMode: true });
    check('executeAI finish_reason stop -> truncated false', rStop.ok === true && rStop.truncated === false);

    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      text: async () =>
        'data: {"choices":[{"delta":{"content":"{\\"items\\":[]}"},"finish_reason":null}]}\n\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n' +
        'data: [DONE]\n',
    })) as any;
    const rSse = await gateway.executeAI({ message: 'uji', mode: 'chat', temperature: 0.3, maxTokens: 100, jsonMode: true });
    check('executeAI body SSE length -> truncated true', rSse.ok === true && rSse.truncated === true, JSON.stringify({ ok: rSse.ok, truncated: rSse.truncated }));

    const sanitized = gateway.sanitizeAttemptForClient({ provider: 'crown', model: 'x', ok: true, ms: 5, usage: null, truncated: true });
    check('sanitizeAttemptForClient membawa truncated tanpa identitas provider', sanitized.truncated === true && sanitized.provider === 'ezrab' && sanitized.model === null);
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.CROWN_API_KEY;
    else process.env.CROWN_API_KEY = savedKey;
  }
}

// ---------------------------------------------------------------- E-06 ---
console.log('\n[E-06] vision PDF = kesalahan pemanggil (400)');
{
  const r = await gateway.executeAI({
    message: 'baca pdf ini',
    mode: 'vision',
    pdfDataBase64: 'JVBERi0xLjQ=',
  });
  check('vision + PDF -> errorCode MEDIA_NOT_SUPPORTED_FOR_MODE', r.ok === false && r.errorCode === 'MEDIA_NOT_SUPPORTED_FOR_MODE', JSON.stringify(r));
}

// ---------------------------------------------------------------- E-03 ---
console.log('\n[E-03] kebijakan server — bahasa pengguna');
{
  const policy = gateway.composeSystemPrompt('');
  check('kebijakan memuat aturan mengikuti bahasa pengguna', policy.includes('bahasa yang dipakai pengguna'));
  check('paksaan lama Bahasa Indonesia tidak ada lagi', !policy.includes('Jawab dalam Bahasa Indonesia yang jelas dan ringkas.'));
}

// ---------------------------------------------------------------- E-05 ---
console.log('\n[E-05] undangan — 500 JSON tersanitasi saat service melempar');
{
  const inv: any = await import('../../api/_lib/invitations/handler.js');
  const throwingRepo = {
    getWorkspace: async () => {
      throw new Error('DB meledak: secret-internal-jangan-bocor');
    },
    getMembership: async () => ({ role: 'SUPER_ADMIN' }),
  };
  const handlers = inv.createHandlers({
    getRepo: () => throwingRepo,
    getEmailProvider: () => null,
    authenticate: async () => ({ ok: true, user: { id: 'u1', email: 'a@b.id' } }),
  });
  const res = mockRes();
  let threw = false;
  try {
    await handlers.create(
      { method: 'POST', headers: {}, body: { name: 'Budi Santoso', email: 'budi@contoh.id', role: 'ESTIMATOR', workspaceId: 'ws-1' } },
      res,
    );
  } catch {
    threw = true;
  }
  check('handler create tidak melempar keluar', !threw);
  check('respons 500 INVITATION_BACKEND_ERROR', res.statusCode === 500 && res.body?.error === 'INVITATION_BACKEND_ERROR', JSON.stringify(res.body));
  check('pesan error mentah tidak bocor ke klien', !JSON.stringify(res.body).includes('secret-internal'));
}

// ---------------------------------------------------------------- E-07 ---
console.log('\n[E-07] market/search — body string JSON');
{
  const savedSerper = process.env.SERPER_API_KEY;
  const savedSupaUrl = process.env.SUPABASE_URL;
  const savedSupaKey = process.env.SUPABASE_ANON_KEY;
  const savedToken = process.env.AI_GATEWAY_TOKEN;
  delete process.env.SERPER_API_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.AI_GATEWAY_TOKEN;
  try {
    const market: any = await import('../../api/market/search.js');
    const res1 = mockRes();
    await market.default(
      { method: 'POST', headers: {}, body: JSON.stringify({ materialName: 'Semen', baseUnit: 'sak', limit: -5 }) },
      res1,
    );
    check('body string JSON sah diterima (200, provider unavailable jujur)', res1.statusCode === 200 && res1.body?.provider === 'unavailable', JSON.stringify(res1.body));

    const res2 = mockRes();
    await market.default({ method: 'POST', headers: {}, body: '{bukan json' }, res2);
    check('body JSON rusak -> 400 INVALID_BODY', res2.statusCode === 400 && res2.body?.error === 'INVALID_BODY', JSON.stringify(res2.body));

    const res3 = mockRes();
    await market.default({ method: 'POST', headers: {}, body: { baseUnit: 'sak' } }, res3);
    check('materialName hilang -> 400 MISSING_PARAMS', res3.statusCode === 400 && String(res3.body?.error || '').startsWith('MISSING_PARAMS'));
  } finally {
    if (savedSerper !== undefined) process.env.SERPER_API_KEY = savedSerper;
    if (savedSupaUrl !== undefined) process.env.SUPABASE_URL = savedSupaUrl;
    if (savedSupaKey !== undefined) process.env.SUPABASE_ANON_KEY = savedSupaKey;
    if (savedToken !== undefined) process.env.AI_GATEWAY_TOKEN = savedToken;
  }
}

// ---------------------------------------------------------------- E-10 ---
console.log('\n[E-10] estimasi kredit — status tarif jujur');
{
  const pricing: any = await import('../../api/_lib/creditPricing.js');
  const est = pricing.estimateCredits('chat-ai/fast');
  check('estimateCredits membawa tariffStatus DRAFT_BELUM_TERKALIBRASI', est.ok === true && est.tariffStatus === 'DRAFT_BELUM_TERKALIBRASI', JSON.stringify(est));
}

// ---------------------------------------------------------------- E-19 ---
console.log('\n[E-19] rateLimit — cap ukuran peta bucket');
{
  const security: any = await import('../../api/_lib/security.js');
  const req: any = { headers: {} };
  security.rateLimit(req, { limit: 30, key: 'area-e-korban' });
  security.rateLimit(req, { limit: 30, key: 'area-e-korban' });
  for (let i = 0; i < 8100; i++) {
    security.rateLimit(req, { limit: 30, key: 'area-e-banjir-' + i });
  }
  const after = security.rateLimit(req, { limit: 30, key: 'area-e-korban' });
  check('bucket tertua ter-evict sesudah banjir (hitungan mulai ulang)', after.remaining === 29, 'remaining=' + after.remaining);
}

// ---------------------------------------------------------------- E-24 ---
console.log('\n[E-24] Serper — link rusak dilewati per kandidat');
{
  const serper: any = await import('../../api/_lib/marketSearch/serperProvider.js');
  const savedFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        organic: [
          { title: 'Semen rusak', link: 'tokopedia.com/%', snippet: 'Rp 60.000' },
          { title: 'Semen Portland 50kg', link: 'https://www.tokopedia.com/toko/semen', snippet: 'Harga Rp 65.000 per sak' },
        ],
      }),
    })) as any;
    const provider = new serper.SerperSearchProvider('kunci-uji');
    const result = await provider.search({ materialName: 'Semen', baseUnit: 'sak', limit: 10 });
    check('satu kandidat sah tetap kembali walau ada link rusak', result.isLive === true && result.candidates.length === 1 && result.candidates[0].sellerName === 'tokopedia.com', JSON.stringify(result));
  } finally {
    globalThis.fetch = savedFetch;
  }
}

// ------------------------------------------------------------- E-04/E-09 ---
console.log('\n[E-04/E-09] helper mobile — total header + proyek terbaru');
{
  const utils: any = await import('../components/mobile/mobileV3Utils');
  const s = utils.summarizeRabHeader([100, null, 50]);
  check('summarizeRabHeader: null tidak menyumbang & tidak terhitung', s.sum === 150 && s.pricedCount === 2 && s.totalCount === 3, JSON.stringify(s));
  check('resolveRabHeaderTotal memakai grand total proyek', utils.resolveRabHeaderTotal({ totalRab: 111000 }, 100000) === 111000);
  check('resolveRabHeaderTotal tanpa proyek memakai jumlah item', utils.resolveRabHeaderTotal(null, 100000) === 100000);
  check('resolveRabHeaderTotal grand 0 jatuh ke jumlah item', utils.resolveRabHeaderTotal({ totalRab: 0 }, 100000) === 100000);
  const sorted = utils.sortProjectsByRecent([
    { id: 'lama', updatedAt: '2026-01-01T00:00:00Z' },
    { id: 'baru', updatedAt: '2026-12-01T00:00:00Z' },
    { id: 'rusak', updatedAt: 'bukan-tanggal' },
    { id: 'tengah', createdAt: '2026-06-01T00:00:00Z' },
  ]);
  check('sortProjectsByRecent: terbaru dulu, tanggal rusak terakhir', sorted.map((p: any) => p.id).join(',') === 'baru,tengah,lama,rusak', sorted.map((p: any) => p.id).join(','));
}

// ---------------------------------------------------------------- E-08 ---
console.log('\n[E-08] CSS mobile — font input 16px anti zoom iOS');
{
  const css = readFileSync(join(repoRoot, 'src/styles/mobile-v3.css'), 'utf8');
  const aiInput = /\.mv3-ai-form input \{[^}]*font-size:\s*16px/.test(css);
  const searchInput = /\.mv3-search input \{[^}]*font-size:\s*16px/.test(css);
  check('.mv3-ai-form input font-size 16px', aiInput);
  check('.mv3-search input font-size 16px', searchInput);
}

console.log(`\n=== HASIL AREA E: ${passed} PASS, ${failed} FAIL ===`);
if (failed > 0) {
  console.log('GAGAL:', failures.join(' | '));
  process.exit(1);
}
console.log('SEMUA TES AREA E LOLOS');
