// Suite: metering DED AI NYATA (2026-12-18) — api/_lib/dedMetering.js
// + titik sisip handleAiRequest + header x-workspace-id klien DED.
// Akar yang dibuktikan sembuh: laporan owner "sesudah generate DED
// RAB AI kredit tidak terpotong" — jalur DED sebelumnya lolos ke
// provider tanpa reservasi/settle (wiring Push #66 hanya Chat FAST)
// dan debit klien pada saldo server no-op. Kini tiap panggilan
// provider DED reserve (flat per mode) → settle usage aktual di
// ledger batch yang sama dengan saldo.
// Jalankan: npx --yes tsx src/test/dedMeteringWiring.test.ts
import { readFileSync } from 'node:fs';
import { runDedWithMetering, deriveDedFeatureKey, isDedOperation } from '../../api/_lib/dedMetering.js';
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
const OFF = { AI_METERING_ENABLED: 'false' };
const authOf = (id: string) => ({
  ok: true, method: 'jwt', user: { id, email: null, isAnonymous: false },
});
// Usage pass DED realistis: 10.000 in / 4.000 out → terbobot
// 10.000 + 3×4.000 = 22.000 → 110 kredit.
const DED_OK = {
  ok: true, content: '{"items":[]}', provider: 'atmo', model: 'm-ded',
  attempts: [{ provider: 'atmo', model: 'm-ded', ok: true, usage: { inputTokens: 10000, outputTokens: 4000, cachedTokens: 0 } }],
  usage: { inputTokens: 10000, outputTokens: 4000, cachedTokens: 0 },
};

async function seededResolved(topup = 5000) {
  const repo = new InMemoryBillingRepository();
  repo.seedMembership('ws-1', 'user-1', 'SUPER_ADMIN');
  const account = repo.seedAccount('ws-1', 'user-1');
  const resolved: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  if (topup > 0) {
    await withLedger(repo, account.id, { ownerUserId: 'user-1', workspaceId: 'ws-1' }, (ledger: any) =>
      ledger.grantTopUp({
        accountId: account.id, amount: topup, paymentRef: 'tes-ded',
        idempotencyKey: 'tes-ded-topup', actor: 'user-1', now: Date.now(),
      }));
  }
  return { repo, account, resolved };
}

console.log('=== Derivasi fitur server ===');
check('DED_AI_FAST → ded-ai/simple', deriveDedFeatureKey({ productId: 'DED_AI_FAST' }) === 'ded-ai/simple');
check('DED_AI_DETAIL → ded-ai/medium', deriveDedFeatureKey({ productId: 'DED_AI_DETAIL' }) === 'ded-ai/medium');
check('EZRAB_AI/DOKUMEN_AI bukan operasi DED',
  !isDedOperation({ productId: 'EZRAB_AI' }) && !isDedOperation({ productId: 'DOKUMEN_AI' }));

console.log('=== DED sukses: reserve persisten → provider → settle aktual ===');
{
  const { repo, account, resolved } = await seededResolved();
  check('saldo awal 5.100 (Free-once 100 + top-up 5.000)',
    (await readBatchBalance(repo, account.id)).total === 5100);
  let reservedDuringExec = 0;
  const out: any = await runDedWithMetering({
    productId: 'DED_AI_DETAIL', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-1',
    execute: async () => {
      const op = [...repo.operationRows.values()].find((o: any) => o.account_id === account.id);
      reservedDuringExec = op ? op.estimated_credits : 0;
      return DED_OK;
    },
  });
  check('hasil sukses ter-settle, konten provider diteruskan',
    out.ok === true && out.status === 'SETTLED' && out.result === DED_OK);
  check('reservasi flat medium 650 persisten SEBELUM provider', reservedDuringExec === 650);
  check('settle aktual 110 kredit (bukan flat 650)', out.settledCredits === 110);
  const bal = await readBatchBalance(repo, account.id);
  check('saldo turun 5.100 → 4.990, reserved kembali 0', bal.total === 4990 && bal.reserved === 0);
  const ops = [...repo.operationRows.values()] as any[];
  check('operasi persisten SETTLED ded-ai/medium settled=110',
    ops.length === 1 && ops[0].status === 'SETTLED' && ops[0].feature === 'ded-ai/medium' && ops[0].settled_credits === 110);

  // Replay kunci sama: provider tidak jalan, tidak ada debit kedua.
  const resolved2: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  let exec2 = 0;
  const dup: any = await runDedWithMetering({
    productId: 'DED_AI_DETAIL', env: ON,
    context: resolved2.context, boundary: resolved2.boundary,
    idempotencyKey: 'ded-req-ded-1', requestId: 'req-lain',
    execute: async () => { exec2++; return DED_OK; },
  });
  check('replay idempoten: duplicate, provider diam, saldo tetap 4.990',
    dup.duplicate === true && exec2 === 0 && (await readBatchBalance(repo, account.id)).total === 4990);
}

console.log('=== DED Cepat: reservasi simple 500 ===');
{
  const { repo, account, resolved } = await seededResolved();
  let reserved = 0;
  const out: any = await runDedWithMetering({
    productId: 'DED_AI_FAST', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-fast',
    execute: async () => {
      const op = [...repo.operationRows.values()].find((o: any) => o.account_id === account.id);
      reserved = op ? op.estimated_credits : 0;
      return DED_OK;
    },
  });
  check('DED_AI_FAST reserve 500, settle 110, saldo 4.990',
    reserved === 500 && out.settledCredits === 110
    && (await readBatchBalance(repo, account.id)).total === 4990);
}

console.log('=== Provider gagal tanpa usage: release penuh, nol potong ===');
{
  const { repo, account, resolved } = await seededResolved();
  const out: any = await runDedWithMetering({
    productId: 'DED_AI_DETAIL', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-gagal',
    execute: async () => ({ ok: false, error: 'provider down', errorCode: 'MODEL_ERROR', attempts: [] }),
  });
  const bal = await readBatchBalance(repo, account.id);
  check('gagal tanpa usage → RELEASED, hasil gagal diteruskan, saldo utuh 5.100',
    out.ok === false && out.status === 'RELEASED' && out.result && out.result.ok === false
    && bal.total === 5100 && bal.reserved === 0);
}

console.log('=== Saldo kurang dari reservasi: ditolak sebelum provider ===');
{
  const { repo, account, resolved } = await seededResolved(0); // hanya Free-once 100
  let execCalls = 0;
  const out: any = await runDedWithMetering({
    productId: 'DED_AI_DETAIL', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-miskin',
    execute: async () => { execCalls++; return DED_OK; },
  });
  check('saldo 100 < reserve 650 → INSUFFICIENT_BALANCE, provider TIDAK dipanggil, saldo utuh',
    out.ok === false && out.error === 'INSUFFICIENT_BALANCE' && execCalls === 0 && out.result === null
    && (await readBatchBalance(repo, account.id)).total === 100);
}

console.log('=== Gerbang mati / di luar cakupan: bypass total ===');
{
  const { repo, account, resolved } = await seededResolved();
  const outOff: any = await runDedWithMetering({
    productId: 'DED_AI_DETAIL', env: OFF,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-off',
    execute: async () => DED_OK,
  });
  check('metering OFF → bypass, hasil apa adanya, nol operasi, saldo utuh',
    outOff.metered === false && outOff.result === DED_OK
    && repo.operationRows.size === 0
    && (await readBatchBalance(repo, account.id)).total === 5100);
  const outChat: any = await runDedWithMetering({
    productId: 'EZRAB_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-bukan-ded',
    execute: async () => DED_OK,
  });
  check('productId bukan DED → di luar cakupan adapter', outChat.metered === false && outChat.featureKey === null);
}

console.log('=== Field billing klien ditolak ===');
{
  const { resolved } = await seededResolved();
  let execCalls = 0;
  const out: any = await runDedWithMetering({
    productId: 'DED_AI_FAST', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-ded-field',
    clientPayload: { productId: 'DED_AI_FAST', credits: 1 },
    execute: async () => { execCalls++; return DED_OK; },
  });
  check('credits dari klien → CLIENT_BILLING_FIELDS_FORBIDDEN, provider diam',
    out.ok === false && out.error === 'CLIENT_BILLING_FIELDS_FORBIDDEN' && execCalls === 0);
}

console.log('=== Pin sumber: gateway + klien tersambung ===');
{
  const gw = readFileSync(new URL('../../api/_lib/aiGateway.js', import.meta.url), 'utf8');
  check('gateway: realMeteringApplies mencakup operasi DED',
    gw.includes('isDedOperation({ productId: input.productId })')
    && gw.includes('runDedWithMetering'));
  const pc = readFileSync(new URL('../ai-tools/providerClient.ts', import.meta.url), 'utf8');
  check('providerClient: x-workspace-id untuk DED_AI_FAST/DETAIL',
    pc.includes("request.productId === 'DED_AI_FAST'") && pc.includes("request.productId === 'DED_AI_DETAIL'"));
  const view = readFileSync(new URL('../ai-tools/ded-ai-estimate/view.tsx', import.meta.url), 'utf8');
  check('view DED: saldo server di-refresh sesudah run (bukan debit tampilan)',
    view.includes("creditSource === 'server'") && view.includes('refreshCreditBalance()'));
}

console.log(`\ndedMeteringWiring: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
