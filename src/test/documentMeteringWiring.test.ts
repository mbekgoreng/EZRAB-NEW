// Suite: metering Document AI NYATA (2026-12-19) —
// api/_lib/documentMetering.js + titik sisip handleAiRequest +
// header x-workspace-id klien DOKUMEN_AI + refresh saldo server.
// Akar yang dibuktikan sembuh: Document AI permukaan AI terakhir yang
// masih gratis pada saldo server — DOKUMEN_AI lolos ke provider tanpa
// reservasi/settle (wiring Push #66 Chat FAST, Push #69 DED) dan debit
// klien 'ai-document' pada saldo server no-op tampilan. Kini tiap
// panggilan provider DOKUMEN_AI reserve (plafon complex 250) → settle
// usage aktual di ledger batch yang sama dengan saldo.
// Jalankan: npx --yes tsx src/test/documentMeteringWiring.test.ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  runDocumentWithMetering,
  deriveDocumentFeatureKey,
  isDocumentOperation,
  DOCUMENT_FEATURE_KEY,
  DOCUMENT_PRICING_FEATURE_KEY,
} from '../../api/_lib/documentMetering.js';
import { resolveChatMeteringContext } from '../../api/_lib/chatMeteringWiring.js';
import { InMemoryBillingRepository, withLedger } from '../../api/_lib/billingStore.js';
import { readBatchBalance } from '../../api/_lib/billingAccountService.js';
import { planAllowsAiFeature } from '../ai-credits/featureGate';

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
// Usage panggilan dokumen realistis: 10.000 in / 4.000 out → terbobot
// 10.000 + 3×4.000 = 22.000 → 110 kredit.
const DOC_OK = {
  ok: true, content: 'ringkasan dokumen', provider: 'crown', model: 'm-doc',
  attempts: [{ provider: 'crown', model: 'm-doc', ok: true, usage: { inputTokens: 10000, outputTokens: 4000, cachedTokens: 0 } }],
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
        accountId: account.id, amount: topup, paymentRef: 'tes-doc',
        idempotencyKey: 'tes-doc-topup', actor: 'user-1', now: Date.now(),
      }));
  }
  return { repo, account, resolved };
}

console.log('=== Derivasi fitur server + entitlement paket (tidak diubah) ===');
check('DOKUMEN_AI → ai-document/analysis (kunci kanonis matriks)',
  deriveDocumentFeatureKey({ productId: 'DOKUMEN_AI' }) === 'ai-document/analysis'
  && DOCUMENT_FEATURE_KEY === 'ai-document/analysis'
  && DOCUMENT_PRICING_FEATURE_KEY === 'ai-document/complex');
check('EZRAB_AI/DED_AI_* bukan operasi Document AI',
  !isDocumentOperation({ productId: 'EZRAB_AI' })
  && !isDocumentOperation({ productId: 'DED_AI_FAST' })
  && !isDocumentOperation({ productId: 'DED_AI_DETAIL' }));
check('entitlement existing: Free/Starter terkunci, Pro/Business boleh ai-document',
  planAllowsAiFeature('free', 'ai-document') === false
  && planAllowsAiFeature('starter', 'ai-document') === false
  && planAllowsAiFeature('pro', 'ai-document') === true
  && planAllowsAiFeature('business', 'ai-document') === true);

console.log('=== Document AI sukses: reserve persisten → provider → settle aktual ===');
{
  const { repo, account, resolved } = await seededResolved();
  check('saldo awal 5.100 (Free-once 100 + top-up 5.000)',
    (await readBatchBalance(repo, account.id)).total === 5100);
  let reservedDuringExec = 0;
  const out: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-1',
    execute: async () => {
      const op = [...repo.operationRows.values()].find((o: any) => o.account_id === account.id);
      reservedDuringExec = op ? op.estimated_credits : 0;
      return DOC_OK;
    },
  });
  check('hasil sukses ter-settle, konten provider diteruskan',
    out.ok === true && out.status === 'SETTLED' && out.result === DOC_OK);
  check('reservasi plafon complex 250 persisten SEBELUM provider', reservedDuringExec === 250);
  check('settle aktual 110 kredit (bukan flat 250)', out.settledCredits === 110);
  const bal = await readBatchBalance(repo, account.id);
  check('saldo turun 5.100 → 4.990, reserved kembali 0', bal.total === 4990 && bal.reserved === 0);
  const ops = [...repo.operationRows.values()] as any[];
  check('operasi persisten SETTLED ai-document/analysis settled=110',
    ops.length === 1 && ops[0].status === 'SETTLED' && ops[0].feature === 'ai-document/analysis' && ops[0].settled_credits === 110);

  const resolved2: any = await resolveChatMeteringContext({ auth: authOf('user-1'), env: ON, repo });
  let exec2 = 0;
  const dup: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved2.context, boundary: resolved2.boundary,
    idempotencyKey: 'doc-req-doc-1', requestId: 'req-lain',
    execute: async () => { exec2++; return DOC_OK; },
  });
  check('replay idempoten: duplicate, provider diam, saldo tetap 4.990',
    dup.duplicate === true && exec2 === 0 && (await readBatchBalance(repo, account.id)).total === 4990);
}

console.log('=== Provider gagal tanpa usage: release penuh, nol potong ===');
{
  const { repo, account, resolved } = await seededResolved();
  const out: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-gagal',
    execute: async () => ({ ok: false, error: 'provider down', errorCode: 'MODEL_ERROR', attempts: [] }),
  });
  const bal = await readBatchBalance(repo, account.id);
  check('gagal tanpa usage → RELEASED, hasil gagal diteruskan, saldo utuh 5.100',
    out.ok === false && out.status === 'RELEASED' && out.result && out.result.ok === false
    && bal.total === 5100 && bal.reserved === 0);
}

console.log('=== Provider gagal DENGAN usage terukur: settle parsial (Fix41) ===');
{
  const { repo, account, resolved } = await seededResolved();
  const out: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-parsial',
    execute: async () => ({
      ok: false, error: 'gagal sesudah attempt terukur', errorCode: 'MODEL_ERROR',
      attempts: [{ provider: 'crown', model: 'm-doc', ok: false, usage: { inputTokens: 10000, outputTokens: 4000, cachedTokens: 0 } }],
    }),
  });
  const bal = await readBatchBalance(repo, account.id);
  check('gagal ber-usage → settle parsial 110, saldo 4.990, reserved 0',
    out.ok === false && out.partial === true && out.settledCredits === 110
    && bal.total === 4990 && bal.reserved === 0);
}

console.log('=== Saldo kurang dari reservasi: ditolak sebelum provider ===');
{
  const { repo, account, resolved } = await seededResolved(0); // hanya Free-once 100
  let execCalls = 0;
  const out: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-miskin',
    execute: async () => { execCalls++; return DOC_OK; },
  });
  check('saldo 100 < reserve 250 → INSUFFICIENT_BALANCE, provider TIDAK dipanggil, saldo utuh',
    out.ok === false && out.error === 'INSUFFICIENT_BALANCE' && execCalls === 0 && out.result === null
    && (await readBatchBalance(repo, account.id)).total === 100);
}

console.log('=== Gerbang mati / di luar cakupan: bypass total ===');
{
  const { repo, account, resolved } = await seededResolved();
  const outOff: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: OFF,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-off',
    execute: async () => DOC_OK,
  });
  check('metering OFF → bypass, hasil apa adanya, nol operasi, saldo utuh',
    outOff.metered === false && outOff.result === DOC_OK
    && repo.operationRows.size === 0
    && (await readBatchBalance(repo, account.id)).total === 5100);
  const outDed: any = await runDocumentWithMetering({
    productId: 'DED_AI_DETAIL', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-bukan-doc',
    execute: async () => DOC_OK,
  });
  check('productId bukan DOKUMEN_AI → di luar cakupan adapter',
    outDed.metered === false && outDed.featureKey === null);
}

console.log('=== Field billing klien ditolak ===');
{
  const { resolved } = await seededResolved();
  let execCalls = 0;
  const out: any = await runDocumentWithMetering({
    productId: 'DOKUMEN_AI', env: ON,
    context: resolved.context, boundary: resolved.boundary,
    requestId: 'req-doc-field',
    clientPayload: { productId: 'DOKUMEN_AI', credits: 1 },
    execute: async () => { execCalls++; return DOC_OK; },
  });
  check('credits dari klien → CLIENT_BILLING_FIELDS_FORBIDDEN, provider diam',
    out.ok === false && out.error === 'CLIENT_BILLING_FIELDS_FORBIDDEN' && execCalls === 0);
}

console.log('=== Guard enumerasi: tidak ada jalur provider Document AI tanpa metering ===');
{
  const srcRoot = new URL('..', import.meta.url).pathname;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(name) || full.includes('/test/')) continue;
      const text = readFileSync(full, 'utf8');
      const count = (text.match(/productId: 'DOKUMEN_AI'/g) || []).length;
      if (count > 0) hits.push(`${full.slice(srcRoot.length)}:${count}`);
    }
  };
  walk(srcRoot);
  hits.sort();
  // Semua permukaan provider Document AI bermuara ke productId
  // DOKUMEN_AI (service: executeAi + enhance + translate; OCR nota;
  // aiModelRegistry hanya definisi target model, bukan panggilan) —
  // gateway me-metering productId itu, jadi
  // tidak ada permukaan yang lolos. File baru yang menambah
  // productId DOKUMEN_AI di luar daftar ini menggagalkan guard dan
  // wajib diaudit metering-nya.
  check('situs productId DOKUMEN_AI persis registry model(1) + service(3) + OCR nota(1)',
    JSON.stringify(hits) === JSON.stringify([
      'ai-tools/aiModelRegistry.ts:1',
      'ai-tools/document-ai/service.ts:3',
      'services/aiReceiptIntelligence.ts:1',
    ]));

  const types = readFileSync(new URL('../ai-tools/document-ai/types.ts', import.meta.url), 'utf8');
  check('9 mode Document AI terenumerasi (SUMMARY..TRANSLATE)',
    types.includes("'SUMMARY' | 'QA' | 'EXTRACT' | 'COMPARE' | 'CHAT' | 'CHECKLIST' | 'DRAFT' | 'ENHANCE' | 'TRANSLATE'"));
  const orch = readFileSync(new URL('../ai-tools/document-ai/orchestrator.ts', import.meta.url), 'utf8');
  check('orchestrator Document Studio bermuara ke DokumenAiService (bukan provider langsung)',
    orch.includes('dokumenAiService') && !orch.includes("productId: 'DOKUMEN_AI'"));

  const gw = readFileSync(new URL('../../api/_lib/aiGateway.js', import.meta.url), 'utf8');
  check('gateway: realMeteringApplies mencakup operasi Document AI + adapter terpasang',
    gw.includes('isDocumentOperation({ productId: input.productId })')
    && gw.includes('runDocumentWithMetering')
    && gw.includes('documentMeteringApplies'));
  const pc = readFileSync(new URL('../ai-tools/providerClient.ts', import.meta.url), 'utf8');
  check('providerClient: x-workspace-id untuk DOKUMEN_AI di execute + executeStream',
    (pc.match(/request\.productId === 'DOKUMEN_AI'/g) || []).length === 2);
  check('label jujur: tidak ada lagi klaim Document AI belum di-metering',
    !pc.includes('Document AI belum di-metering') && !gw.includes('Dokumen, generik) lolos tanpa metering'));

  const refreshSites: Array<[string, string]> = [
    ['../ai-tools/document-ai/components/DocAnalyzer.tsx', "creditSource === 'server'"],
    ['../ai-tools/document-ai/components/DocCreator.tsx', "creditSource === 'server'"],
    ['../ai-tools/document-ai/components/DocEnhance.tsx', "creditSource === 'server'"],
    ['../ai-tools/document-ai/components/DocStudioReview.tsx', "creditSource === 'server'"],
    ['../ai-tools/ezrab-ai/view.tsx', "source === 'server') refreshCreditBalance()"],
  ];
  check('klien: saldo server di-refresh sesudah run di 5 permukaan (bukan debit tampilan)',
    refreshSites.every(([rel, needle]) =>
      readFileSync(new URL(rel, import.meta.url), 'utf8').includes(needle)
      && readFileSync(new URL(rel, import.meta.url), 'utf8').includes('refreshCreditBalance')));
}

console.log(`\ndocumentMeteringWiring: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
