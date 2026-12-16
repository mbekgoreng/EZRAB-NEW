// Suite: wiring metering Chat AI NYATA (2026-12-16) —
// api/_lib/chatMeteringWiring.js + titik sisip handleAiRequest +
// header x-workspace-id klien.
// Akar yang dibuktikan sembuh: gerbang AI_METERING_ENABLED menyala +
// JWT sah TIDAK lagi fail-closed AUTH_CONTEXT_REQUIRED; konteks +
// boundary persisten diturunkan server dari JWT + keanggotaan
// workspace, reservasi ter-flush sebelum provider, settle terpotong
// dari ledger batch yang sama dengan saldo.
// Jalankan: npx --yes tsx src/test/chatMeteringWiring.test.ts
import { readFileSync } from 'node:fs';
import { handleAiRequest } from '../../api/_lib/aiGateway.js';
import { runChatFastWithMetering } from '../../api/_lib/chatFastMetering.js';
import { resolveChatMeteringContext } from '../../api/_lib/chatMeteringWiring.js';
import { InMemoryBillingRepository, withLedger } from '../../api/_lib/billingStore.js';
import { readBatchBalance } from '../../api/_lib/billingAccountService.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}`); }
}

const ON = { AI_METERING_ENABLED: 'true' };
const authOf = (id: string, isAnonymous = false) => ({
  ok: true, method: 'jwt', user: { id, email: null, isAnonymous },
});
const GATEWAY_OK = {
  ok: true, content: 'jawaban', provider: 'crown', model: 'm-1',
  attempts: [{ provider: 'crown', model: 'm-1', ok: true, usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } }],
  usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 },
};

function seededRepo() {
  const repo = new InMemoryBillingRepository();
  repo.seedMembership('ws-1', 'user-1', 'SUPER_ADMIN');
  const account = repo.seedAccount('ws-1', 'user-1');
  return { repo, account };
}

// =======================================================================
console.log('=== Resolver: konteks server dari JWT + keanggotaan ===');
{
  const { repo, account } = seededRepo();
  const r: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  check('keanggotaan tunggal tanpa header → konteks {accountId,workspaceId,userId} server',
    r.ok === true && r.context.accountId === account.id
    && r.context.workspaceId === 'ws-1' && r.context.userId === 'user-1');
  check('Free-once terbit sekali (saldo awal 100 dari ledger batch)',
    (await readBatchBalance(repo, account.id)).total === 100);
  const r2: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  check('resolusi ulang tidak menerbitkan Free-once kedua',
    r2.ok === true && (await readBatchBalance(repo, account.id)).total === 100);

  const amb = new InMemoryBillingRepository();
  amb.seedMembership('ws-a', 'user-9', 'SUPER_ADMIN');
  amb.seedMembership('ws-b', 'user-9', 'ESTIMATOR');
  const rAmb: any = await resolveChatMeteringContext({ auth: authOf('user-9'), env: ON, repo: amb });
  check('workspace ambigu tanpa header → tolak jujur 400 WORKSPACE_AMBIGUOUS',
    rAmb.ok === false && rAmb.status === 400 && rAmb.errorCode === 'WORKSPACE_AMBIGUOUS');
  const rHdr: any = await resolveChatMeteringContext({
    auth: authOf('user-9'), workspaceIdHeader: 'ws-b', env: ON, repo: amb,
  });
  check('header x-workspace-id memilih workspace yang terverifikasi keanggotaannya',
    rHdr.ok === true && rHdr.context.workspaceId === 'ws-b');
  const rForeign: any = await resolveChatMeteringContext({
    auth: authOf('user-9'), workspaceIdHeader: 'ws-asing', env: ON, repo: amb,
  });
  check('header workspace asing → 403 NOT_A_MEMBER (anti-IDOR)',
    rForeign.ok === false && rForeign.status === 403 && rForeign.errorCode === 'NOT_A_MEMBER');
  const rDemo: any = await resolveChatMeteringContext({ auth: authOf('demo-1', true), env: ON, repo: amb });
  check('demo/anonim tidak pernah mendapat konteks billing',
    rDemo.ok === false && rDemo.errorCode === 'AUTH_CONTEXT_REQUIRED');
  const rNoRepo: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo: null });
  // repo:null jatuh ke getBillingRepository(env) — tanpa env Supabase
  // service di proses tes hasilnya BILLING_NOT_CONFIGURED; bila env
  // proses kebetulan terkonfigurasi, jangan klaim apa pun di sini.
  check('tanpa repository terkonfigurasi → 503 BILLING_NOT_CONFIGURED (atau env proses terkonfigurasi)',
    rNoRepo.ok === true || (rNoRepo.status === 503 && rNoRepo.errorCode === 'BILLING_NOT_CONFIGURED'));
}

// =======================================================================
console.log('=== Boundary persisten: reserve ter-flush → provider → settle ter-flush ===');
{
  const { repo, account } = seededRepo();
  const resolved: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  let execCalls = 0;
  let reservedPersistedDuringExec = false;
  const out: any = await runChatFastWithMetering({
    mode: 'chat', productId: 'EZRAB_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-wiring-1', message: 'halo', systemPrompt: '',
    execute: async () => {
      execCalls++;
      // Saat provider berjalan, reservasi SUDAH persisten di repository.
      reservedPersistedDuringExec = [...repo.operationRows.values()]
        .some((o: any) => o.status === 'RESERVED' && o.account_id === account.id);
      return GATEWAY_OK;
    },
  });
  check('provider jalan sekali, hasil sukses ter-settle',
    execCalls === 1 && out.ok === true && out.status === 'SETTLED' && out.result === GATEWAY_OK);
  check('reservasi persisten SEBELUM provider berjalan', reservedPersistedDuringExec);
  const bal = await readBatchBalance(repo, account.id);
  check('settle terpotong dari ledger yang sama: saldo 100 → 98 (usage 100/50 = 2 kredit), reserved 0',
    bal.total === 98 && bal.reserved === 0);
  const ops = [...repo.operationRows.values()] as any[];
  check('operasi persisten SETTLED chat-ai/fast settledCredits=2',
    ops.length === 1 && ops[0].status === 'SETTLED' && ops[0].feature === 'chat-ai/fast' && ops[0].settled_credits === 2);
  const kinds = repo.entryRows.map((e: any) => e.kind);
  check('jurnal persisten memuat RESERVE lalu CONSUME (settle)',
    kinds.includes('RESERVE') && kinds.indexOf('RESERVE') < kinds.lastIndexOf('CONSUME'));

  // Replay kunci sama lewat boundary BARU (request lain): tidak ada
  // provider kedua, tidak ada debit kedua.
  const resolved2: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  let exec2 = 0;
  const dup: any = await runChatFastWithMetering({
    mode: 'chat', productId: 'EZRAB_AI', env: ON,
    context: resolved2.context, boundary: resolved2.boundary,
    idempotencyKey: 'chatfast-req-wiring-1', requestId: 'req-lain',
    message: 'halo', systemPrompt: '',
    execute: async () => { exec2++; return GATEWAY_OK; },
  });
  check('replay idempoten lintas request: duplicate, provider tidak jalan, saldo tetap 98',
    dup.duplicate === true && exec2 === 0
    && (await readBatchBalance(repo, account.id)).total === 98);
}

// =======================================================================
console.log('=== Saldo kurang → ditolak sebelum provider ===');
{
  const { repo, account } = seededRepo();
  const resolved: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  // Tahan 99 dari 100 kredit lewat reservasi ledger lain yang persisten.
  await withLedger(repo, account.id, { ownerUserId: 'user-1', workspaceId: 'ws-1' }, (ledger: any) => {
    const op = ledger.createOperation({
      accountId: account.id, feature: 'chat-ai/fast', estimatedCredits: 99,
      idempotencyKey: 'tahan-saldo-1', actor: 'user-1', now: Date.now(),
    });
    return ledger.reserve(op.operation.id, {
      accountId: account.id, idempotencyKey: 'tahan-saldo-1:reserve', actor: 'user-1', now: Date.now(),
    });
  });
  let execCalls = 0;
  const out: any = await runChatFastWithMetering({
    mode: 'chat', productId: 'EZRAB_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-miskin', message: 'halo', systemPrompt: '',
    execute: async () => { execCalls++; return GATEWAY_OK; },
  });
  check('saldo kurang → INSUFFICIENT_BALANCE, provider TIDAK dipanggil',
    out.ok === false && out.error === 'INSUFFICIENT_BALANCE' && execCalls === 0 && out.result === null);
}

// =======================================================================
console.log('=== Kegagalan flush tidak mengarang sukses ===');
{
  // Flush reservasi gagal → provider tidak jalan.
  const { repo } = seededRepo();
  const brokenReserve: any = Object.create(repo);
  brokenReserve.insertOperationRow = async () => { throw new Error('db_down'); };
  const r1: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo: brokenReserve });
  let exec1 = 0;
  const out1: any = await runChatFastWithMetering({
    mode: 'chat', productId: 'EZRAB_AI', env: ON,
    context: r1.context, boundary: r1.boundary,
    requestId: 'req-flush-reserve', message: 'halo', systemPrompt: '',
    execute: async () => { exec1++; return GATEWAY_OK; },
  });
  check('flush reservasi gagal → METERING_FLUSH_FAILED, provider TIDAK dipanggil',
    out1.ok === false && out1.error === 'METERING_FLUSH_FAILED' && exec1 === 0 && out1.result === null);

  // Flush settle gagal → hasil provider TIDAK disajikan sebagai sukses,
  // reservasi persisten tetap tertahan untuk rekonsiliasi.
  const s2 = seededRepo();
  const brokenSettle: any = Object.create(s2.repo);
  brokenSettle.updateOperationRow = async () => { throw new Error('db_down'); };
  const r2: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo: brokenSettle });
  let exec2 = 0;
  const out2: any = await runChatFastWithMetering({
    mode: 'chat', productId: 'EZRAB_AI', env: ON,
    context: r2.context, boundary: r2.boundary,
    requestId: 'req-flush-settle', message: 'halo', systemPrompt: '',
    execute: async () => { exec2++; return GATEWAY_OK; },
  });
  const bal2 = await readBatchBalance(s2.repo, s2.account.id);
  check('flush settle gagal → METERING_FLUSH_FAILED tanpa result (bukan sukses karangan)',
    out2.ok === false && out2.error === 'METERING_FLUSH_FAILED' && out2.result === null && exec2 === 1);
  check('reservasi tetap tertahan persisten sesudah flush settle gagal (rekonsiliasi)',
    bal2.reserved > 0);
}

// =======================================================================
console.log('=== Level HTTP handleAiRequest (fetch provider stub) ===');
{
  const savedFetch = (globalThis as any).fetch;
  const envKeys = [
    'CROWN_API_KEY', 'ATMO_API_KEY', 'RIVER_API_KEY_1', 'SUPABASE_URL',
    'SUPABASE_ANON_KEY', 'AI_GATEWAY_TOKEN', 'AI_METERING_ENABLED',
    'AI_ALLOW_ANONYMOUS', 'VERCEL_ENV', 'APP_ENV',
  ];
  const savedEnv: Record<string, string | undefined> = {};
  for (const k of envKeys) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  process.env.CROWN_API_KEY = 'test-crown-key';
  process.env.AI_METERING_ENABLED = 'true';
  let fetchCalls = 0;
  (globalThis as any).fetch = async () => {
    fetchCalls++;
    const payload = {
      choices: [{ message: { content: 'HALO-WIRING' } }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    };
    return {
      ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => payload, text: async () => JSON.stringify(payload),
    };
  };
  const mockReq = (headers: any = {}) => ({
    method: 'POST', headers,
    body: { message: 'halo ezrab', productId: 'EZRAB_AI', systemPrompt: 'Jawab ringkas.' },
    socket: { remoteAddress: '127.0.0.1' },
  });
  const mockRes = () => {
    const r: any = {
      statusCode: null, body: null, headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k] = v; },
      status(c: number) { this.statusCode = c; return this; },
      json(b: any) { this.body = b; return this; },
      end() { return this; },
    };
    return r;
  };
  const chatOpts = (extra: any = {}) => ({ productIdToMode: () => 'chat', ...extra });
  try {
    // JWT sah + metering ON: jalur yang dulu mati kini jalan + terpotong.
    process.env.SUPABASE_URL = 'https://contoh.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test';
    const { repo, account } = seededRepo();
    const jwtVerifier = async (token: string) => token === 'jwt-sah'
      ? { ok: true, user: { id: 'user-1', email: null, isAnonymous: false } }
      : token === 'jwt-demo'
        ? { ok: true, user: { id: 'demo-1', email: null, isAnonymous: true } }
        : { ok: false, reason: 'invalid_token' };
    fetchCalls = 0;
    const resJwt: any = mockRes();
    await handleAiRequest(
      mockReq({ authorization: 'Bearer jwt-sah', 'x-workspace-id': 'ws-1', 'idempotency-key': 'wiring-http-1' }) as any,
      resJwt, chatOpts({ jwtVerifier, meteringRepo: repo }),
    );
    check('HTTP metering ON + JWT sah: 200 content provider (tidak lagi AUTH_CONTEXT_REQUIRED)',
      resJwt.statusCode === 200 && resJwt.body.success === true && resJwt.body.content === 'HALO-WIRING' && fetchCalls === 1);
    check('HTTP metering ON + JWT sah: saldo ledger turun 100 → 98',
      (await readBatchBalance(repo, account.id)).total === 98);

    // Replay kunci idempotensi klien yang sama: tanpa provider/debit kedua.
    const resReplay: any = mockRes();
    await handleAiRequest(
      mockReq({ authorization: 'Bearer jwt-sah', 'x-workspace-id': 'ws-1', 'idempotency-key': 'wiring-http-1' }) as any,
      resReplay, chatOpts({ jwtVerifier, meteringRepo: repo }),
    );
    check('HTTP replay Idempotency-Key sama: 200 replay, provider tetap 1×, saldo tetap 98',
      resReplay.statusCode === 200 && fetchCalls === 1
      && (await readBatchBalance(repo, account.id)).total === 98);

    // Workspace ambigu lewat HTTP → 400 berkode, provider tidak jalan.
    const amb = new InMemoryBillingRepository();
    amb.seedMembership('ws-a', 'user-1', 'SUPER_ADMIN');
    amb.seedMembership('ws-b', 'user-1', 'SUPER_ADMIN');
    const resAmb: any = mockRes();
    await handleAiRequest(
      mockReq({ authorization: 'Bearer jwt-sah' }) as any,
      resAmb, chatOpts({ jwtVerifier, meteringRepo: amb }),
    );
    check('HTTP workspace ambigu tanpa header: 400 WORKSPACE_AMBIGUOUS, provider tidak jalan',
      resAmb.statusCode === 400 && resAmb.body.errorCode === 'WORKSPACE_AMBIGUOUS' && fetchCalls === 1);

    // Demo (JWT anonim): perilaku lama — chat jalan, ledger tak disentuh.
    const demoRepo = new InMemoryBillingRepository();
    const resDemo: any = mockRes();
    await handleAiRequest(
      mockReq({ authorization: 'Bearer jwt-demo' }) as any,
      resDemo, chatOpts({ jwtVerifier, meteringRepo: demoRepo }),
    );
    check('HTTP demo metering ON: 200 seperti semula, nol baris ledger',
      resDemo.statusCode === 200 && resDemo.body.content === 'HALO-WIRING'
      && demoRepo.operationRows.size === 0 && demoRepo.entryRows.length === 0);

    // Metering OFF + JWT sah: bypass total, repository tidak disentuh.
    process.env.AI_METERING_ENABLED = 'false';
    const offRepo = new InMemoryBillingRepository();
    const resOff: any = mockRes();
    await handleAiRequest(
      mockReq({ authorization: 'Bearer jwt-sah', 'x-workspace-id': 'ws-1' }) as any,
      resOff, chatOpts({ jwtVerifier, meteringRepo: offRepo }),
    );
    check('HTTP metering OFF + JWT: 200 bypass, nol panggilan billing/ledger',
      resOff.statusCode === 200 && offRepo.operationRows.size === 0 && offRepo.accounts.size === 0);
    process.env.AI_METERING_ENABLED = 'true';

    // Tanpa JWT (degraded, Supabase tidak terkonfigurasi): perilaku lama.
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    const anonRepo = new InMemoryBillingRepository();
    const resAnon: any = mockRes();
    await handleAiRequest(mockReq() as any, resAnon, chatOpts({ meteringRepo: anonRepo }));
    check('HTTP tanpa JWT metering ON: 200 perilaku lama, tanpa ledger',
      resAnon.statusCode === 200 && resAnon.body.content === 'HALO-WIRING'
      && anonRepo.operationRows.size === 0);
  } finally {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    (globalThis as any).fetch = savedFetch;
  }
}

// =======================================================================
console.log('=== Pin klien: header x-workspace-id dari bootstrap ===');
{
  const pc = readFileSync('src/ai-tools/providerClient.ts', 'utf8');
  const auth = readFileSync('src/ai-tools/aiGatewayAuth.ts', 'utf8');
  const ctx = readFileSync('src/auth/AuthContext.tsx', 'utf8');
  check('providerClient mengirim header workspace hanya untuk EZRAB_AI (execute + stream)',
    (pc.match(/aiGatewayWorkspaceHeaders\(\)/g) || []).length === 2
    && pc.includes("request.productId === 'EZRAB_AI'"));
  check('aiGatewayAuth: setter/getter header x-workspace-id terdaftar',
    auth.includes('setAiGatewayWorkspaceId') && auth.includes("'x-workspace-id'"));
  check('AuthContext mendaftarkan serverWorkspaceId ke lapisan servis AI',
    ctx.includes('setAiGatewayWorkspaceId(serverWorkspaceId)'));
}

console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
