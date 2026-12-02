/**
 * Audit Gateway/Credits/Copilot sesudah Push #16 (2026-12-02) — regresi:
 *
 *  1. FAILSAFE-DEMO PREVIEW: Supabase server terkonfigurasi tetapi JWT
 *     klien hilang/tidak valid (mode failsafe-demo klien tidak mengirim
 *     token) TIDAK BOLEH mematikan Chat AI di deployment Preview
 *     (VERCEL_ENV=preview/development) — gateway jatuh ke degraded
 *     (rate-limit ketat per IP), persis seperti mode tanpa Supabase.
 *     Produksi tetap fail-closed; lingkungan tanpa penanda Preview dan
 *     tanpa AI_ALLOW_ANONYMOUS tetap fail-closed (pin lama phase3/p0).
 *  2. E-02 STREAMING: validator event klien mempertahankan
 *     `truncated` pada message_complete (sebelumnya dibuang sehingga
 *     gerbang truncated Chat AI tidak pernah menyala di jalur SSE).
 *  3. E-15: fetchServerUsage tanpa token = NO_TOKEN tanpa fetch;
 *     dengan token mengirim Authorization Bearer.
 *  4. Saldo simulasi failsafe (auth mati): total berhingga > 0.
 *  5. Quick Action lokal E-12: jawab → canGoBack, Kembali → mundur,
 *     Batal → CANCELLED, sesi tak dikenal tidak melempar.
 *
 * Jalankan: npx --yes tsx src/test/gatewayPreviewFailsafeAudit.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import { authenticateRequest, evaluateCreditAccess } from '../../api/_lib/security.js';
import { handleAiRequest } from '../../api/_lib/aiGateway.js';
import { validateStreamEvent } from '../ai-tools/ezrab-ai/streamEvents';
import { fetchServerUsage } from '../ai-credits/serverBalance';
import { mockGetBalance } from '../ai-credits/mockAdapter';
import {
  buildLocalQuickActionDialogue,
  resolveLocalQuickActionAnswer,
  resolveLocalQuickActionBack,
  resolveLocalQuickActionCancel,
} from '../services/ai/quickActionToken';
import { QUICK_ACTION_CONTRACTS } from '../data/quickActionContracts';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function mkReq(headers: Record<string, string> = {}): any {
  return { headers, socket: { remoteAddress: '203.0.113.7' } };
}

const jwtOk = async (t: string) =>
  t === 'good' ? { ok: true, user: { id: 'user-1', email: 'a@b.id', isAnonymous: false } } : { ok: false, reason: 'invalid_token' };

function setSupabaseEnv(): void {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key-untuk-tes';
}
function clearAuthEnv(): void {
  for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'AI_ALLOW_ANONYMOUS', 'AI_GATEWAY_TOKEN', 'VERCEL_ENV', 'APP_ENV']) {
    delete process.env[k];
  }
}

async function main(): Promise<void> {
  console.log('§1 Failsafe-demo Preview — JWT gagal jatuh ke degraded, produksi fail-closed');
  try {
    setSupabaseEnv();
    process.env.VERCEL_ENV = 'preview';
    const rMissing = await authenticateRequest(mkReq(), { jwtVerifier: jwtOk });
    check('1.1 preview + tanpa token → degraded ok', rMissing.ok === true && rMissing.method === 'none' && rMissing.degraded === true, JSON.stringify(rMissing));

    const rInvalid = await authenticateRequest(mkReq({ authorization: 'Bearer basi' }), { jwtVerifier: jwtOk });
    check('1.2 preview + token tidak valid → degraded ok', rInvalid.ok === true && rInvalid.method === 'none' && rInvalid.degraded === true, JSON.stringify(rInvalid));

    const rValid = await authenticateRequest(mkReq({ authorization: 'Bearer good' }), { jwtVerifier: jwtOk });
    check('1.3 preview + JWT sah → method jwt + user', rValid.ok === true && rValid.method === 'jwt' && rValid.user?.id === 'user-1', JSON.stringify(rValid));

    process.env.AI_GATEWAY_TOKEN = 'svc-token-tes';
    const rSvc = await authenticateRequest(mkReq({ 'x-ezrab-api-token': 'svc-token-tes' }), { jwtVerifier: jwtOk });
    check('1.4 preview + token layanan sah → method token', rSvc.ok === true && rSvc.method === 'token', JSON.stringify(rSvc));
    delete process.env.AI_GATEWAY_TOKEN;

    process.env.VERCEL_ENV = 'production';
    const rProdMissing = await authenticateRequest(mkReq(), { jwtVerifier: jwtOk });
    check('1.5 produksi + tanpa token → fail-closed', rProdMissing.ok === false, JSON.stringify(rProdMissing));
    const rProdInvalid = await authenticateRequest(mkReq({ authorization: 'Bearer basi' }), { jwtVerifier: jwtOk });
    check('1.6 produksi + token tidak valid → fail-closed', rProdInvalid.ok === false, JSON.stringify(rProdInvalid));

    delete process.env.VERCEL_ENV;
    const rLocal = await authenticateRequest(mkReq(), { jwtVerifier: jwtOk });
    check('1.7 tanpa penanda Preview & tanpa flag → fail-closed (pin lama)', rLocal.ok === false, JSON.stringify(rLocal));

    // Degraded TIDAK membuka kredit: evaluateCreditAccess tetap menolak.
    process.env.VERCEL_ENV = 'preview';
    const rDegraded = await authenticateRequest(mkReq(), { jwtVerifier: jwtOk });
    const access = evaluateCreditAccess(rDegraded);
    check('1.8 degraded tetap ditolak akses kredit (401)', access.allow === false && access.status === 401, JSON.stringify(access));
  } finally {
    clearAuthEnv();
  }

  console.log('§2 E-02 streaming — truncated bertahan melewati validator klien');
  const complete = validateStreamEvent({
    type: 'message_complete', messageId: 'msg_1', requestId: 'req_1',
    usage: null, usageStatus: 'missing', durationMs: 10, model: 'EZRAB AI', truncated: true,
  }) as any;
  check('2.1 message_complete truncated=true dipertahankan', complete !== null && complete.truncated === true, JSON.stringify(complete));
  const completeFalse = validateStreamEvent({
    type: 'message_complete', messageId: 'msg_1', requestId: 'req_1',
    usage: null, usageStatus: 'missing', durationMs: 10, model: 'EZRAB AI',
  }) as any;
  check('2.2 tanpa field truncated → false (bukan undefined lolos)', completeFalse !== null && completeFalse.truncated === false, JSON.stringify(completeFalse));

  console.log('§3 E-15 fetchServerUsage — token wajib, tanpa token tidak fetch');
  let fetchCalls = 0;
  const fetcher = async (_input: string, _init?: any) => {
    fetchCalls++;
    return { ok: true, status: 200, json: async () => ({ success: true, usage: [{ id: 'u1' }] }) };
  };
  const noToken = await fetchServerUsage(null, fetcher as any);
  check('3.1 tanpa token → NO_TOKEN & 0 fetch', noToken.ok === false && noToken.error === 'NO_TOKEN' && fetchCalls === 0, JSON.stringify(noToken));
  let seenAuth = '';
  const fetcher2 = async (_input: string, init?: any) => {
    seenAuth = String(init?.headers?.Authorization || '');
    return { ok: true, status: 200, json: async () => ({ success: true, usage: [] }) };
  };
  const withToken = await fetchServerUsage('tok-123', fetcher2 as any);
  check('3.2 dengan token → Authorization Bearer terkirim', withToken.ok === true && seenAuth === 'Bearer tok-123', seenAuth);

  console.log('§4 Saldo simulasi failsafe — total berhingga dan positif');
  const bal = mockGetBalance();
  check('4.1 total berhingga (bukan NaN)', Number.isFinite(bal.total), String(bal.total));
  check('4.2 total > 0 (gerbang kredit tidak selalu memblokir)', bal.total > 0, String(bal.total));

  console.log('§5 Quick Action lokal E-12 — jawab/mundur/batal tanpa crash');
  const contract = Object.values(QUICK_ACTION_CONTRACTS).find(
    (c: any) => c.enabled && Array.isArray(c.parametersSchema) && c.parametersSchema.some((p: any) => p.required && p.type === 'select' && p.options?.length),
  ) as any;
  check('5.0 ada kontrak select wajib untuk diuji', Boolean(contract), contract?.actionId);
  if (contract) {
    const start = buildLocalQuickActionDialogue(contract);
    check('5.1 sesi lokal mulai ASKING + canGoBack false', start.currentState === 'ASKING_CLARIFICATION' && start.canGoBack === false, JSON.stringify(start.currentState));
    const firstChoice = (start.choices || [])[0];
    const after = resolveLocalQuickActionAnswer(start.sessionId, firstChoice?.id);
    check('5.2 sesudah jawab canGoBack true', after !== null && after.canGoBack === true, JSON.stringify(after?.canGoBack));
    const back = resolveLocalQuickActionBack(start.sessionId);
    check('5.3 Kembali → canGoBack false lagi', back !== null && back.canGoBack === false, JSON.stringify(back?.canGoBack));
    const cancelled = resolveLocalQuickActionCancel(start.sessionId);
    check('5.4 Batal → CANCELLED', cancelled !== null && cancelled.currentState === 'CANCELLED');
    check('5.5 sesi tak dikenal → null (tanpa lempar)', resolveLocalQuickActionBack('qa_local_tidak_ada') === null);
  }

  console.log('§6 Pipeline handleAiRequest — Chat AI hidup di Preview failsafe-demo');
  {
    const realFetch = globalThis.fetch;
    try {
      setSupabaseEnv();
      process.env.VERCEL_ENV = 'preview';
      process.env.CROWN_API_KEY = 'kunci-tes-bukan-nyata';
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
      const res: any = {
        headers: {}, statusCode: 200, body: null, writableFinished: false,
        setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; },
        status(c: number) { this.statusCode = c; return this; },
        json(o: any) { this.body = o; this.writableFinished = true; return this; },
        end() { this.writableFinished = true; return this; },
        on() {}, off() {},
      };
      const req: any = {
        method: 'POST',
        headers: { origin: 'https://ezrab-site-abc-yf-arch.vercel.app' },
        body: { message: 'halo', productId: 'EZRAB_AI', mode: 'fast' },
        socket: { remoteAddress: '203.0.113.9' },
      };
      await handleAiRequest(req, res, { jwtVerifier: jwtOk, productIdToMode: () => 'chat' });
      check('6.1 Preview failsafe (tanpa token) → 200 + konten', res.statusCode === 200 && res.body?.success === true && String(res.body?.content || '').includes('Halo'), `status=${res.statusCode} body=${JSON.stringify(res.body).slice(0, 200)}`);
      check('6.2 respons membawa truncated=false eksplisit', res.body?.truncated === false, JSON.stringify(res.body?.truncated));
    } finally {
      (globalThis as any).fetch = realFetch;
      delete process.env.CROWN_API_KEY;
      clearAuthEnv();
    }
  }

  console.log(`\ngatewayPreviewFailsafeAudit: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    console.log('GAGAL: ' + failures.join(' | '));
    process.exit(1);
  }
}

void main();
