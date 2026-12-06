/**
 * fix41MaximalPromptCredits.test.ts — paket "hasil maksimal" Fix41
 * (keputusan owner E-11, 2026-12-06: "gamasalah banyak karakter yang
 * penting output kredit yang dikeluarkan sesuai. lalu biarkan agar
 * hasilnya maksimal").
 *
 * Tiga bagian yang dibuktikan:
 *  1. Batas prompt gateway 20.000 → 32.000 konsisten di SEMUA titik
 *     penegak (security.js, prompt.ts, canonicalContext, chunking
 *     DocAI, visionClient), dengan disiplin anggaran DED 19.500 tetap
 *     utuh (subdivisi keandalan timeout, bukan cermin gateway).
 *  2. Prompt kaya v2.6.0 dipulihkan dari kompresi Fix40 (20.487
 *     karakter, contoh & penjelasan utuh) di bawah anggaran baru
 *     30.000; konteks per-request (anggaran kanonis 28.000) tidak
 *     memangkas konteks wajar (Aselole 12 giliran + riwayat panjang).
 *  3. Korespondensi kredit (metering tetap OFF — dibuktikan di jalur
 *     dorman dengan gerbang dinyalakan hanya di dalam tes):
 *     (a) nol panggilan AI → nol kredit; (b) gagal di tengah → hanya
 *     panggilan yang benar-benar terjadi yang ditagih, sisanya
 *     dilepas; (c) kredit akhir = token terbobot nyata (input ×1,
 *     cached ×1, output ×3; 1 kredit = 200 token terbobot);
 *     (d) estimasi tampil sebelum jalan dan selisih estimasi-vs-
 *     nyata dinyatakan eksplisit.
 *
 * Jalankan: npx --yes tsx src/test/fix41MaximalPromptCredits.test.ts
 */
import {
  EZRAB_AI_SYSTEM_PROMPT,
  EZRAB_AI_SYSTEM_PROMPT_COMPACT,
  EZRAB_AI_PROMPT_VERSION,
  SYSTEM_PROMPT_BUDGET,
  SYSTEM_PROMPT_GATEWAY_LIMIT,
  resolveSystemPromptWithinBudget,
} from '../ai-tools/ezrab-ai/prompt';
import {
  assembleChatPrompt,
  buildCanonicalContext,
  CANONICAL_TOTAL_PROMPT_BUDGET,
  GATEWAY_MESSAGE_LIMIT_CHARS,
} from '../ai-tools/ezrab-ai/canonicalContext';
import { getToolListText } from '../ai-tools/ezrab-ai/tools';
import { GATEWAY_MESSAGE_LIMIT, MAX_AI_REQUEST_CHARS, DOC_CHUNK_TEXT_BUDGET } from '../ai-tools/document-ai/chunking';
import { DED_PASS_REQUEST_BUDGET_CHARS } from '../ai-tools/ded-ai-estimate/service';
import { buildGatewayVisionRequestBody } from '../ai-tools/ded-vision/visionClient';
import { createAiMeteringBoundary, AI_METERING_ENV_FLAG } from '../../api/_lib/aiMetering.js';
import { createCreditLedger, createMemoryLedgerStore } from '../../api/_lib/creditLedger.js';
import { creditsForTokenUsage, weightedTokensForUsage } from '../../api/_lib/pricingPolicy.js';
import { finalizeCredits, estimateCredits } from '../../api/_lib/creditPricing.js';
import { runChatFastWithMetering, usageCallsFromGatewayResult } from '../../api/_lib/chatFastMetering.js';
import { createDedBillingAdapter } from '../../api/_lib/dedBillingAdapter.js';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return (async () => {
    try {
      await fn();
      passed += 1;
      console.log(`  PASS ${name}`);
    } catch (e) {
      failed += 1;
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(`${name}: ${msg}`);
      console.log(`  FAIL ${name}: ${msg}`);
    }
  })();
}
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg);
};
const eq = (a: unknown, b: unknown, msg: string) => {
  if (a !== b) throw new Error(`${msg} (dapat ${String(a)}, harap ${String(b)})`);
};

const T0 = 1_700_000_000_000;
const CTX = { accountId: 'acct-fix41', workspaceId: 'ws-fix41', userId: 'user-fix41' };
const ON = { [AI_METERING_ENV_FLAG]: 'true' };

function freshBoundary(env?: any) {
  const store = createMemoryLedgerStore();
  const ledger = createCreditLedger(store);
  ledger.grantSubscription({
    accountId: CTX.accountId, amount: 100000, periodStart: T0, periodEnd: T0 + 30 * 24 * 3600 * 1000,
    idempotencyKey: 'fix41-sub-1', now: T0,
  });
  const boundary = createAiMeteringBoundary({ ledger, env: env || ON, now: () => T0 });
  return { store, ledger, boundary };
}
const balance = (ledger: any) => ledger.getBalance(CTX.accountId, T0).total;

async function main(): Promise<void> {
  const security = await import('../../api/_lib/security.js');
  const validate = (body: Record<string, unknown>) => (security as any).validateAiInput(body);
  const gateway = await import('../../api/_lib/aiGateway.js');

  console.log('\n[1] Batas gateway 32.000 konsisten di semua titik penegak');
  await check('security.js: MAX_SYSTEM_PROMPT_CHARS = MAX_MESSAGE_CHARS = 32000', () => {
    eq((security as any).MAX_SYSTEM_PROMPT_CHARS, 32000, 'MAX_SYSTEM_PROMPT_CHARS');
    eq((security as any).MAX_MESSAGE_CHARS, 32000, 'MAX_MESSAGE_CHARS');
  });
  await check('validateAiInput: systemPrompt 32000 lolos, 32001 PAYLOAD_TOO_LARGE', () => {
    const ok = validate({ prompt: 'halo', systemPrompt: 'y'.repeat(32000) });
    eq(ok.errors.length, 0, '32000 harus lolos');
    const over = validate({ prompt: 'halo', systemPrompt: 'y'.repeat(32001) });
    assert(over.errors.length > 0 && over.errorCode === 'PAYLOAD_TOO_LARGE', '32001 harus ditolak PAYLOAD_TOO_LARGE');
    eq(over.input.systemPrompt, '', 'tidak ada prompt terpotong di jalur keluar');
  });
  await check('validateAiInput: message 32000 lolos, 32001 PAYLOAD_TOO_LARGE', () => {
    const ok = validate({ prompt: 'x'.repeat(32000), systemPrompt: 'ok' });
    eq(ok.errors.length, 0, 'message 32000 harus lolos');
    const over = validate({ prompt: 'x'.repeat(32001), systemPrompt: 'ok' });
    assert(over.errors.length > 0 && over.errorCode === 'PAYLOAD_TOO_LARGE', 'message 32001 harus ditolak');
  });
  await check('prompt.ts: GATEWAY_LIMIT = 32000 = security; BUDGET 30000 (headroom 2000)', () => {
    eq(SYSTEM_PROMPT_GATEWAY_LIMIT, 32_000, 'SYSTEM_PROMPT_GATEWAY_LIMIT');
    eq(SYSTEM_PROMPT_GATEWAY_LIMIT, (security as any).MAX_SYSTEM_PROMPT_CHARS, 'cermin security');
    eq(SYSTEM_PROMPT_BUDGET, 30_000, 'SYSTEM_PROMPT_BUDGET');
    assert(SYSTEM_PROMPT_GATEWAY_LIMIT - SYSTEM_PROMPT_BUDGET >= 2000, 'headroom anggaran ≥2000');
  });
  await check('canonicalContext: total 28000 < gateway 32000; cermin gateway = 32000', () => {
    eq(CANONICAL_TOTAL_PROMPT_BUDGET, 28_000, 'CANONICAL_TOTAL_PROMPT_BUDGET');
    eq(GATEWAY_MESSAGE_LIMIT_CHARS, 32_000, 'GATEWAY_MESSAGE_LIMIT_CHARS');
    eq(GATEWAY_MESSAGE_LIMIT_CHARS, (security as any).MAX_MESSAGE_CHARS, 'cermin security message');
    assert(CANONICAL_TOTAL_PROMPT_BUDGET < GATEWAY_MESSAGE_LIMIT_CHARS, 'anggaran internal di bawah gateway');
  });
  await check('chunking DocAI: cermin 32000, request maks 30000, chunk teks tetap 14000', () => {
    eq(GATEWAY_MESSAGE_LIMIT, 32_000, 'GATEWAY_MESSAGE_LIMIT');
    eq(MAX_AI_REQUEST_CHARS, 30_000, 'MAX_AI_REQUEST_CHARS');
    assert(MAX_AI_REQUEST_CHARS <= GATEWAY_MESSAGE_LIMIT, 'request DocAI di bawah gateway');
    eq(DOC_CHUNK_TEXT_BUDGET, 14_000, 'DOC_CHUNK_TEXT_BUDGET tidak berubah (disiplin pass)');
  });
  await check('DED: anggaran pass tetap 19500 (disiplin timeout, bukan cermin gateway)', () => {
    eq(DED_PASS_REQUEST_BUDGET_CHARS, 19500, 'DED_PASS_REQUEST_BUDGET_CHARS');
    assert(DED_PASS_REQUEST_BUDGET_CHARS < 32_000, 'DED tetap di bawah gateway dengan headroom besar');
  });
  await check('visionClient: prompt/systemPrompt 32000 lolos, 32001 ditolak', () => {
    const img = 'data:image/png;base64,iVBORw0KGgo=';
    const ok = buildGatewayVisionRequestBody({ imageDataUrl: img, prompt: 'x'.repeat(32000), systemPrompt: 'y'.repeat(32000) });
    eq((ok as any).message.length, 32000, 'message vision 32000');
    let threw = false;
    try {
      buildGatewayVisionRequestBody({ imageDataUrl: img, prompt: 'x'.repeat(32001) });
    } catch { threw = true; }
    assert(threw, 'prompt vision 32001 harus ditolak');
    threw = false;
    try {
      buildGatewayVisionRequestBody({ imageDataUrl: img, prompt: 'halo', systemPrompt: 'y'.repeat(32001) });
    } catch { threw = true; }
    assert(threw, 'systemPrompt vision 32001 harus ditolak');
  });

  console.log('\n[2] Prompt kaya v2.6.0 dipulihkan di bawah anggaran baru');
  await check('versi 2.6.0; panjang kaya 20487 (≥ kompresi 15700, ≤ anggaran 30000)', () => {
    eq(EZRAB_AI_PROMPT_VERSION, '2.6.0', 'versi prompt');
    eq(EZRAB_AI_SYSTEM_PROMPT.length, 20487, 'panjang prompt kaya');
    assert(EZRAB_AI_SYSTEM_PROMPT.length > 15700, 'lebih kaya dari kompresi Fix40');
    assert(EZRAB_AI_SYSTEM_PROMPT.length <= SYSTEM_PROMPT_BUDGET, 'di bawah anggaran');
    assert(SYSTEM_PROMPT_GATEWAY_LIMIT - EZRAB_AI_SYSTEM_PROMPT.length >= 2000, 'headroom gateway ≥2000');
  });
  await check('substansi kaya utuh: contoh hitungan bertahap + kelengkapan + LOKASI + aturan 27-32', () => {
    const p = EZRAB_AI_SYSTEM_PROMPT;
    assert(p.includes('= 25 m × 12 m'), 'contoh hitungan bertahap multi-baris dipulihkan');
    assert(p.includes('LENGKAP dan terstruktur'), 'aturan kelengkapan jawaban kompleks');
    assert(p.includes('LOKASI BUKAN GERBANG HARGA'), 'aturan LOKASI Fix39 utuh');
    assert(p.includes('PERUBAHAN NAMA/DATA PROYEK'), 'aturan 27');
    assert(p.includes('HITUNGAN DARI DIMENSI YANG DIBERI'), 'aturan 28');
    assert(p.includes('BILA DITANYA KELEBIHAN/FITUR/KEMAMPUAN'), 'aturan 29');
    assert(p.includes('URUTAN INTENT RAB'), 'aturan 32');
    assert(p.includes('MATEMATIKA TEKS BIASA'), 'format matematika');
    assert(p.includes('ASUMSI WAJIB DILABELI'), 'label asumsi');
  });
  await check('resolver: prompt kaya lolos utuh (compacted=false); raksasa → inti ringkas ≤ anggaran', () => {
    const r = resolveSystemPromptWithinBudget();
    eq(r.compacted, false, 'prompt kaya tidak dikompakkan');
    eq(r.text, EZRAB_AI_SYSTEM_PROMPT, 'teks utuh');
    const big = resolveSystemPromptWithinBudget('z'.repeat(SYSTEM_PROMPT_BUDGET + 1));
    eq(big.compacted, true, 'melewati anggaran → kompak');
    eq(big.text, EZRAB_AI_SYSTEM_PROMPT_COMPACT, 'prompt inti ringkas');
    assert(big.text.length <= SYSTEM_PROMPT_BUDGET, 'inti ringkas di bawah anggaran');
    const v = validate({ prompt: 'halo', systemPrompt: EZRAB_AI_SYSTEM_PROMPT });
    eq(v.errors.length, 0, 'prompt kaya lolos gateway utuh');
    eq(v.input.systemPrompt, EZRAB_AI_SYSTEM_PROMPT, 'byte-for-byte');
  });

  console.log('\n[3] Konteks wajar tidak terpangkas (anggaran kanonis 28.000)');
  const reservedChars = assembleChatPrompt('', getToolListText()).length;
  await check('Aselole 12 giliran: prompt ≤ 28000, riwayat tidak dibuang demi anggaran', () => {
    const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    const userTurns = [
      'buatkan proyek dengan nama perumahan Permata Aselole Resident, lalu buatkan RAB untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan',
      'bangunan 1-10 sama ukurannya desain sama',
      'tidak ada gedung hanya perumahan',
      'iya benar luas per unit',
      'jika tanpa memakai template',
      'no 1 aja',
      '6 x 13,5',
      'tinggi ke plafon 3,5',
      'atap spandek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga',
      'teras 4,5m2 langsung kerjakan aja',
      'langsung susun',
      'pilih yang cocok aja',
    ];
    userTurns.forEach((u, i) => {
      msgs.push({ role: 'user', content: u });
      if (i < userTurns.length - 1) {
        msgs.push({ role: 'assistant', content: `Baik, dicatat: lahan 120 m², bangunan 89 m² per unit, 10 unit identik 1 lantai, denah 6 × 13,5 m, tinggi plafon 3,5 m. (giliran ${i + 1})` });
      }
    });
    const built = buildCanonicalContext({
      userId: null, projectId: null, conversationId: 'fix41-aselole',
      messages: msgs, reservedChars,
    });
    const prompt = assembleChatPrompt(built.dataBlock, getToolListText());
    assert(prompt.length <= CANONICAL_TOTAL_PROMPT_BUDGET, `prompt ${prompt.length} > ${CANONICAL_TOTAL_PROMPT_BUDGET}`);
    eq(built.report.sections.history.dropped, 0, 'tidak ada riwayat dibuang demi anggaran');
    assert(!built.report.truncations.some((t) => t.includes('cap prompt')), 'tidak ada pelampauan cap');
    assert(prompt.includes('120') && prompt.includes('89') && prompt.includes('13,5'), 'fakta kunci Aselole hadir');
    const v = validate({ prompt, systemPrompt: EZRAB_AI_SYSTEM_PROMPT });
    eq(v.errors.length, 0, 'request penuh lolos gateway');
  });
  await check('riwayat panjang 40 pesan: memakai ruang baru (riwayat > 8000 lama), prompt ≤ 28000', () => {
    const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: `Pertanyaan ${i + 1}: jelaskan analisa harga satuan pekerjaan beton bertulang untuk kolom praktis rumah tinggal, termasuk koefisien bahan, upah, dan peralatan yang dipakai pada AHSP resmi. `.repeat(4) });
      msgs.push({ role: 'assistant', content: `Jawaban ${i + 1}: analisa harga satuan beton bertulang memakai koefisien semen, pasir, kerikil, besi, bekisting, serta upah pekerja, tukang, kepala tukang, dan mandor sesuai AHSP resmi. `.repeat(4) });
    }
    msgs.push({ role: 'user', content: 'Rangkum semua jawaban sebelumnya.' });
    const built = buildCanonicalContext({
      userId: null, projectId: null, conversationId: 'fix41-long',
      messages: msgs, reservedChars,
    });
    const prompt = assembleChatPrompt(built.dataBlock, getToolListText());
    assert(prompt.length <= CANONICAL_TOTAL_PROMPT_BUDGET, `prompt ${prompt.length} > ${CANONICAL_TOTAL_PROMPT_BUDGET}`);
    // Jendela verbatim terakhir (16 pesan ±700 karakter) saja sudah
    // melampaui cap riwayat lama 8000 — ruang baru benar-benar terpakai;
    // giliran lebih lama hidup di ringkasan bergulir (bukan hilang).
    assert(built.report.sections.history.chars > 8000, `riwayat ${built.report.sections.history.chars} harus melampaui cap lama 8000 (ruang baru terpakai)`);
    assert(built.report.sections.history.included >= 16, `pesan riwayat terkirim ${built.report.sections.history.included} ≥ 16`);
    assert(built.report.sections.summary.included > 0, 'ringkasan giliran lama hadir');
    assert(built.report.sections.summary.chars > 1500, `ringkasan ${built.report.sections.summary.chars} melampaui cap lama 1500 (anggaran baru 3000 terpakai)`);
  });

  console.log('\n[4a] Korespondensi (a): nol panggilan AI → nol kredit');
  await check('deterministik: 0 kredit, nol entri ledger, saldo utuh', () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const entriesBefore = ledger.listLedger(CTX.accountId).length;
    const r = boundary.runDeterministic(CTX, { featureKey: 'qto-calculation' }, () => 42);
    eq(r.credits, 0, 'kredit deterministik 0');
    eq(balance(ledger), before, 'saldo tidak berubah');
    eq(ledger.listLedger(CTX.accountId).length, entriesBefore, 'nol entri ledger baru');
  });
  await check('executor callsMade=0: RELEASED, settled 0, saldo utuh, delta dinyatakan', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-nocall-1', serverEstimate: { tokensIn: 1000 } },
      async () => ({ callsMade: 0, result: 'jawaban deterministik' }));
    eq(r.status, 'RELEASED', 'status RELEASED');
    eq(r.settledCredits, 0, 'settled 0');
    eq(r.noAiWork, true, 'penanda noAiWork');
    eq(balance(ledger), before, 'saldo utuh');
    assert(r.estimateVsActual && r.estimateVsActual.settledCredits === 0, 'estimateVsActual settled 0');
    eq(r.estimateVsActual.deltaCredits, -r.estimateVsActual.estimatedCredits, 'delta = -estimasi');
  });
  await check('executor gagal sebelum panggilan apa pun: RELEASED settled 0', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-nocall-2', serverEstimate: { tokensIn: 1000 } },
      async () => { const e: any = new Error('jaringan putus sebelum provider'); e.code = 'NETWORK_ERROR'; throw e; });
    eq(r.status, 'RELEASED', 'status RELEASED');
    eq(r.settledCredits, 0, 'settled 0');
    eq(balance(ledger), before, 'saldo utuh');
  });

  console.log('\n[4b] Korespondensi (b): gagal di tengah → hanya panggilan terjadi yang ditagih');
  await check('2 panggilan selesai lalu gagal: settle parsial = terbobot 2 panggilan, sisa dilepas', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const call1 = { tokensIn: 1000, tokensOut: 500, tokensCached: 200 };
    const call2 = { tokensIn: 800, tokensOut: 300, tokensCached: 0 };
    const expected = creditsForTokenUsage({ tokensIn: 1800, tokensOut: 800, tokensCached: 200 });
    assert(expected.ok, 'metering fixture sah');
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-partial-1', serverEstimate: { tokensIn: 4000 } },
      async (ctx: any) => {
        boundary.recordUsageEvidence(ctx.operationId, { provider: 'river', model: 'm1', usage: call1 });
        boundary.recordUsageEvidence(ctx.operationId, { provider: 'river', model: 'm1', usage: call2 });
        const e: any = new Error('panggilan ketiga timeout'); e.code = 'PROVIDER_TIMEOUT'; throw e;
      });
    eq(r.status, 'SETTLED', 'settle parsial berstatus SETTLED');
    eq(r.partial, true, 'penanda partial');
    eq(r.settledCredits, (expected as any).credits, 'settled = terbobot 2 panggilan selesai');
    eq(balance(ledger), before - (expected as any).credits, 'saldo turun tepat settled');
    eq(r.settledCredits + r.releasedCredits, r.estimateVsActual.estimatedCredits, 'settled + released = reservasi');
  });
  await check('error membawa usageCalls terukur: settle parsial dari bukti bawaan error', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const expected = creditsForTokenUsage({ tokensIn: 600, tokensOut: 200, tokensCached: 0 });
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-partial-2', serverEstimate: { tokensIn: 4000 } },
      async () => {
        const e: any = new Error('gateway 502 sesudah 1 attempt terukur');
        e.code = 'AI_UNAVAILABLE';
        e.usageCalls = [{ provider: 'atmo', model: 'm2', usage: { tokensIn: 600, tokensOut: 200, tokensCached: 0 } }];
        throw e;
      });
    eq(r.status, 'SETTLED', 'SETTLED parsial');
    eq(r.settledCredits, (expected as any).credits, 'settled = 1 attempt terukur');
    eq(balance(ledger), before - (expected as any).credits, 'saldo turun tepat');
  });
  await check('bukti tidak lengkap saat gagal: REQUIRES_REVIEW, nol debit (reservasi tertahan)', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-partial-3', serverEstimate: { tokensIn: 4000 } },
      async (ctx: any) => {
        boundary.recordUsageEvidence(ctx.operationId, { provider: 'river', model: 'm1', usage: { tokensIn: 500, tokensOut: 100, tokensCached: 0 } });
        boundary.recordUsageEvidence(ctx.operationId, { provider: null, model: null, usage: null });
        const e: any = new Error('gagal sesudah panggilan tak terukur'); e.code = 'PROVIDER_FAILURE'; throw e;
      });
    eq(r.status, 'REQUIRES_REVIEW', 'review, bukan tebakan');
    // Nol debit: total tersedia + tertahan = saldo awal; dana hanya
    // tertahan sebagai reservasi menunggu review, tidak ditagih.
    const bal = ledger.getBalance(CTX.accountId, T0);
    eq(bal.total + bal.reserved, before, 'tidak ada kredit hilang/ditagih');
    assert(bal.reserved > 0, 'reservasi tertahan menunggu review');
    assert(!ledger.listLedger(CTX.accountId).some((e: any) => e.type === 'SETTLE'), 'nol entri SETTLE');
  });
  await check('DED: nol berkas sukses + usage terverifikasi → settle parsial; tanpa usage → release 0', async () => {
    const { ledger, boundary } = freshBoundary();
    const adapter = createDedBillingAdapter({ boundary });
    const before = balance(ledger);
    const expected = creditsForTokenUsage({ tokensIn: 2000, tokensOut: 1000, tokensCached: 0 });
    const r1 = await adapter.runDedBatch({
      context: CTX, complexity: 'medium', idempotencyKey: 'fix41-ded-1',
      files: [{ id: 'f1' }, { id: 'f2' }],
      executor: async (file: any) => {
        if (file.id === 'f1') {
          const e: any = new Error('pass gagal sesudah konsumsi terverifikasi');
          e.code = 'MODEL_ERROR'; e.provider = 'river'; e.model = 'm1';
          e.usage = { tokensIn: 2000, tokensOut: 1000, tokensCached: 0 };
          throw e;
        }
        const e: any = new Error('gagal sebelum panggilan'); e.code = 'NETWORK_ERROR'; throw e;
      },
    });
    eq(r1.status, 'SETTLED', 'DED settle parsial');
    eq(r1.settledCredits, (expected as any).credits, 'settled = usage terverifikasi');
    eq(balance(ledger), before - (expected as any).credits, 'saldo turun tepat');
    const r2 = await adapter.runDedBatch({
      context: CTX, complexity: 'medium', idempotencyKey: 'fix41-ded-2',
      files: [{ id: 'f3' }],
      executor: async () => { const e: any = new Error('gagal sebelum panggilan'); e.code = 'NETWORK_ERROR'; throw e; },
    });
    eq(r2.status, 'RELEASED', 'tanpa usage → RELEASED');
    eq(r2.settledCredits, 0, 'settled 0');
    eq(balance(ledger), before - (expected as any).credits, 'saldo tidak turun lagi');
  });

  console.log('\n[4c] Korespondensi (c): kredit akhir = token terbobot nyata');
  await check('rumus terbobot: in×1 cached×1 out×3, 1 kredit = 200 (fixture persis)', () => {
    const w = weightedTokensForUsage({ tokensIn: 1000, tokensOut: 500, tokensCached: 200 });
    assert(w, 'terbobot terhitung');
    eq((w as any).weightedTokens, 800 * 1 + 200 * 1 + 500 * 3, 'terbobot = 2500');
    const c = creditsForTokenUsage({ tokensIn: 1000, tokensOut: 500, tokensCached: 200 });
    assert(c.ok, 'kredit terhitung');
    eq((c as any).credits, Math.ceil(2500 / 200), 'kredit = ceil(2500/200) = 13');
    eq((c as any).credits, 13, '13 kredit');
  });
  await check('settle sukses: settled = metered nyata (bukan estimasi/flat)', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-settle-1', serverEstimate: { tokensIn: 10000 } },
      async () => ({ provider: 'river', model: 'm1', usage: { tokensIn: 1000, tokensOut: 500, tokensCached: 200 }, result: 'ok' }));
    eq(r.status, 'SETTLED', 'SETTLED');
    eq(r.settledCredits, 13, 'settled 13 dari usage nyata');
    eq(balance(ledger), before - 13, 'saldo turun 13');
    assert(r.estimateVsActual.estimatedCredits > 13, 'estimasi reservasi lebih besar dari nyata');
    eq(r.estimateVsActual.deltaCredits, 13 - r.estimateVsActual.estimatedCredits, 'delta dinyatakan');
    eq(r.settledCredits + r.releasedCredits, r.estimateVsActual.estimatedCredits, 'settled+released = estimasi');
  });
  await check('finalizeCredits: metered persis, plafon disetujui dihormati, overage dinyatakan', () => {
    const usage = { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 };
    const fin = finalizeCredits('chat-ai/fast', usage, null, 1000);
    assert(fin.ok, 'finalize ok');
    eq((fin as any).meteredCredits, 13, 'metered 13');
    eq((fin as any).creditsCharged, 13, 'charged 13 di bawah plafon');
    eq((fin as any).estimateVsActual.meteredCredits, 13, 'deklarasi metered');
    const capped = finalizeCredits('chat-ai/fast', { inputTokens: 100000, outputTokens: 50000, cachedTokens: 0 }, null, 20);
    assert(capped.ok, 'capped ok');
    eq((capped as any).creditsCharged, 20, 'charged = plafon disetujui 20');
    assert((capped as any).overageCredits > 0, 'overage dinyatakan');
    eq((capped as any).requiresReview, true, 'overage ke review');
    eq((capped as any).estimateVsActual.deltaVsEstimate, 20 - (capped as any).estimateVsActual.estimatedCredits, 'delta vs estimasi');
    const noUsage = finalizeCredits('chat-ai/fast', null, null, 1000);
    eq(noUsage.ok, false, 'tanpa usage tidak ada tagihan');
    eq((noUsage as any).creditsCharged, null, 'creditsCharged null');
    const zero = finalizeCredits('chat-ai/fast', { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, null, 1000);
    eq((zero as any).creditsCharged, 1, 'panggilan terukur nol token = minimum kebijakan 1 (panggilan terjadi)');
  });
  await check('gateway sumAttemptUsageForClient: attempt gagal terukur ikut terhitung', () => {
    const sum = (gateway as any).sumAttemptUsageForClient([
      { ok: false, usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } },
      { ok: true, usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 20 } },
      { ok: false, usage: null },
    ]);
    eq(sum.attemptsMeasured, 2, '2 attempt terukur');
    eq(sum.usageTotal.inputTokens, 300, 'input total 300');
    eq(sum.usageTotal.outputTokens, 130, 'output total 130');
    eq(sum.usageTotal.cachedTokens, 20, 'cached total 20');
    const none = (gateway as any).sumAttemptUsageForClient([{ ok: false, usage: null }]);
    eq(none.usageTotal, null, 'tanpa bukti → null');
    eq(none.usageTotalStatus, 'missing', 'status missing');
  });
  await check('chatFast: usageCalls menjumlah attempt; attempt melayani tak terukur → [] (review)', () => {
    const calls = usageCallsFromGatewayResult({
      ok: true,
      usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 20 },
      attempts: [
        { ok: false, provider: 'river', model: 'm1', usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } },
        { ok: true, provider: 'atmo', model: 'm2', usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 20 } },
      ],
    });
    eq(calls.length, 2, '2 panggilan bukti');
    const unmeasuredServing = usageCallsFromGatewayResult({
      ok: true, usage: null,
      attempts: [
        { ok: false, provider: 'river', model: 'm1', usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } },
        { ok: true, provider: 'atmo', model: 'm2', usage: null },
      ],
    });
    eq(unmeasuredServing.length, 0, 'melayani tak terukur → [] agar review, bukan undercharge diam-diam');
  });
  await check('chatFast gerbang ON: settle = terbobot SEMUA attempt; gerbang OFF: bypass nol efek', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const expected = creditsForTokenUsage({ tokensIn: 300, tokensOut: 130, tokensCached: 20 });
    const r = await runChatFastWithMetering({
      mode: 'chat', productId: 'EZRAB_AI', env: ON, context: CTX, boundary,
      requestId: 'fix41-cf-1', message: 'halo', systemPrompt: 'sys',
      execute: async () => ({
        ok: true, content: 'jawaban', provider: 'atmo', model: 'm2',
        usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 20 },
        attempts: [
          { ok: false, provider: 'river', model: 'm1', usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } },
          { ok: true, provider: 'atmo', model: 'm2', usage: { inputTokens: 200, outputTokens: 80, cachedTokens: 20 } },
        ],
      }),
    });
    eq(r.metered, true, 'termeter');
    eq(r.settledCredits, (expected as any).credits, 'settled = terbobot total attempt');
    eq(balance(ledger), before - (expected as any).credits, 'saldo turun tepat');
    assert(r.estimateVsActual, 'estimateVsActual dinyatakan');
    const off = await runChatFastWithMetering({
      mode: 'chat', productId: 'EZRAB_AI', env: {}, context: CTX, boundary,
      requestId: 'fix41-cf-2', message: 'halo', systemPrompt: 'sys',
      execute: async () => ({ ok: true, content: 'jawaban', usage: { inputTokens: 999, outputTokens: 999 } }),
    });
    eq(off.metered, false, 'gerbang mati bypass');
    eq(balance(ledger), before - (expected as any).credits, 'bypass nol debit tambahan');
  });
  await check('chatFast gateway gagal sesudah attempt terukur: settle parsial + hasil gagal diteruskan', async () => {
    const { ledger, boundary } = freshBoundary();
    const before = balance(ledger);
    const expected = creditsForTokenUsage({ tokensIn: 100, tokensOut: 50, tokensCached: 0 });
    const r = await runChatFastWithMetering({
      mode: 'chat', productId: 'EZRAB_AI', env: ON, context: CTX, boundary,
      requestId: 'fix41-cf-3', message: 'halo', systemPrompt: 'sys',
      execute: async () => ({
        ok: false, error: 'AI sedang tidak tersedia.', errorCode: 'AI_UNAVAILABLE',
        attempts: [
          { ok: false, provider: 'river', model: 'm1', usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 } },
          { ok: false, provider: 'atmo', model: 'm2', usage: null },
        ],
      }),
    });
    eq(r.ok, false, 'hasil gagal diteruskan');
    eq(r.status, 'SETTLED', 'settle parsial');
    eq(r.partial, true, 'partial');
    eq(r.settledCredits, (expected as any).credits, 'settled = attempt terukur saja');
    eq(balance(ledger), before - (expected as any).credits, 'saldo turun tepat');
    assert(r.result && r.result.ok === false, 'hasil gateway gagal utuh untuk handler');
  });

  console.log('\n[4d] Korespondensi (d): estimasi sebelum jalan + selisih dinyatakan');
  await check('estimasi reservasi tersedia SEBELUM eksekusi dan tercatat di record', async () => {
    const { boundary } = freshBoundary();
    const begun = boundary.beginOperation(CTX,
      { featureKey: 'chat-ai/fast', idempotencyKey: 'fix41-est-1', serverEstimate: { tokensIn: 2000 } });
    assert(begun.ok, 'begin ok');
    assert(begun.record.estimatedCredits > 0, 'estimasi > 0 sebelum eksekusi');
    const est = estimateCredits('chat-ai/fast');
    assert(est.ok && est.label === 'Estimasi', 'estimateCredits berlabel Estimasi');
    boundary.releaseCredits(begun.record.operationId, 'TEST_CLEANUP');
  });
  await check('settle: settled + released = estimasi; delta = settled − estimasi', async () => {
    const { boundary } = freshBoundary();
    const r = await boundary.runMeteredOperation(CTX,
      { featureKey: 'ded-ai/medium', idempotencyKey: 'fix41-est-2' },
      async () => ({ provider: 'river', model: 'm1', usage: { tokensIn: 5000, tokensOut: 2000, tokensCached: 1000 }, result: 'ok' }));
    eq(r.status, 'SETTLED', 'SETTLED');
    const ev = r.estimateVsActual;
    assert(ev, 'estimateVsActual ada');
    eq(ev.estimatedCredits, 650, 'estimasi reservasi DED medium 650');
    const expected = creditsForTokenUsage({ tokensIn: 5000, tokensOut: 2000, tokensCached: 1000 });
    eq(ev.settledCredits, (expected as any).credits, 'settled = metered nyata (bukan flat 650)');
    eq(ev.settledCredits + ev.releasedCredits, ev.estimatedCredits, 'settled+released = estimasi');
    eq(ev.deltaCredits, ev.settledCredits - ev.estimatedCredits, 'delta dinyatakan');
    assert(ev.deltaCredits < 0, 'nyata di bawah estimasi → delta negatif, selisih dilepas');
  });

  console.log(`\nfix41MaximalPromptCredits: ${passed} lulus, ${failed} gagal`);
  if (failures.length > 0) {
    console.log('Kegagalan:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
