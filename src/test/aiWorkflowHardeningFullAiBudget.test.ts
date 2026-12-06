/**
 * EZRAB AI WORKFLOW HARDENING — Worker D (2026-11-26): BUDGET PROPAGATION
 * INTO RAB_FULL_AI (§4D, P1).
 *
 * Defect: jalur RAB_FULL_AI (c) membangun ulang teks sintetis dari
 * RabNeeds — yang tidak punya field budget — sehingga anggaran pengguna
 * (yang hidup di spek intent / parseBudgetMentions) hilang dalam
 * perjalanan intake → Full AI. Jalur (d) universal dan jalur (a) kartu
 * (sesudah koreksi anggaran) punya kehilangan yang sama.
 *
 * Perbaikan (file yang sama dengan suite ini diuji):
 *  - buildDirectRab(..., budgetIdrOverride?) + buildSpecRab(..., { budgetCap })
 *    menerima anggaran TERSTRUKTUR (nilai Rp apa adanya, tanpa
 *    pembulatan/konversi); override menang atas parse teks sintetis.
 *  - RAB_FULL_AI path (c)/(d) meneruskan specBudget dari spek intent
 *    aktif; path (a) memakai spek kartu (koreksi anggaran menang atas
 *    teks asal kartu yang basi).
 *  - buildFullAiPrompt(needs, budgetIdr?) membawa anggaran ke prompt
 *    fallback LLM; tanpa budget prompt byte-identical.
 *  - Tanpa budget: tidak ada angka yang dikarang, tidak ada verdict.
 *
 * Yang SUDAH diperbaiki sprint fix-up (Worker F) dan HANYA di-pin ulang
 * di sini sebagai regresi (bukan diimplementasi ulang): jalur DIRECT
 * (D-G1) + finalisasi "itu aja" (B-gap-2) + gema anggaran di kartu.
 *
 * Jalankan: npx --yes tsx src/test/aiWorkflowHardeningFullAiBudget.test.ts
 * (skrip asersi tsx polos — BUKAN vitest.)
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import { extractRabNeeds, looksLikeNeedsAnswer } from '../ai-tools/ezrab-ai/rabNeeds';
import { extractRabIntentSpec } from '../ai-tools/ezrab-ai/rabIntentSpec';
import {
  executeIntent, continueRabNeeds, continueRabFinalize,
  getLastRabNeeds, setLastRabNeeds, hasActiveRabNeeds,
  buildFullAiPrompt, continueRabChoice, getPendingRabChoice,
  clearUniversalContext, clearProjectContext, resetRabConversationStateForTest,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { getLastDirectRab, buildDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { buildSpecRab } from '../ai-tools/ezrab-ai/specRab';
import { clearLastRabIntentSpec, getLastRabIntentSpec, setLastRabIntentSpec } from '../ai-tools/ezrab-ai/rabIntentFlow';
import { clearBudgetAdvisoryContext } from '../ai-tools/ezrab-ai/budgetAdvisory';
import { getLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;

function reset(): void {
  setLastRabNeeds(null);
  clearLastRabIntentSpec();
  // Nightly 2026-12-05: percakapan segar juga membersihkan konteks
  // intake universal — spek intent kini menjembatani budgetCap
  // universal (uni.budgetCap) sehingga reset lama membiarkan
  // budget percakapan sebelumnya (Rp300jt §7) menempel ke alur
  // tanpa budget. Produksi mengisolasi lewat conversationId
  // (penjaga konteks asing); reset tes meniru percakapan baru.
  clearUniversalContext();
  clearProjectContext();
  // Entri kebutuhan per-percakapan (bucket legacy tes ini) juga
  // dikosongkan: teks mentah sesi sebelumnya ("dengan anggaran
  // 300 juta") hidup di entri itu dan ikut terbaca ekstraksi spek
  // berikutnya — percakapan baru produksi memakai entri baru.
  resetRabConversationStateForTest();
  // Konteks advisory budget juga state per-percakapan (produksi
  // terindeks conversationId): tanpa dibersihkan, follow-up
  // advisory membaca budget percakapan sebelumnya dan menjawab
  // "Dengan budget Rp300.000.000" pada alur tanpa budget.
  clearBudgetAdvisoryContext();
}

type Awaiting = { concept: boolean; needs: boolean };

/** Tiruan setia satu submit view.tsx untuk alur rumah (needs + finalisasi). */
function submit(msg: string, awaiting: Awaiting): { res: { message: string }; awaiting: Awaiting } {
  if (awaiting.needs && looksLikeNeedsAnswer(msg)) {
    const r = continueRabNeeds(msg, null);
    return { res: r, awaiting: { concept: false, needs: r.awaitRabNeeds === true } };
  }
  if (hasActiveRabNeeds(null)) {
    const fin = continueRabFinalize(msg, null);
    if (fin) return { res: fin, awaiting: { concept: false, needs: fin.awaitRabNeeds === true } };
    if (looksLikeNeedsAnswer(msg)) {
      const r = continueRabNeeds(msg, null);
      return { res: r, awaiting: { concept: false, needs: r.awaitRabNeeds === true } };
    }
  }
  const routed = routeIntent(msg);
  const res = executeIntent(routed.intent as never, undefined, ctxFor(msg));
  return { res, awaiting: { concept: false, needs: (res as { awaitRabNeeds?: boolean }).awaitRabNeeds === true } };
}

/** Alur ringkasan rumah standar: T1 budget + lantai, T2 luas, T3 KT. */
function houseFlow(budgetPhrase: string): Awaiting {
  reset();
  let st: Awaiting = { concept: false, needs: false };
  st = submit(`Saya mau buat rumah 2 lantai dengan anggaran ${budgetPhrase}.`, st).awaiting;
  st = submit('Luas bangunan 120 m2.', st).awaiting;
  st = submit('3 kamar tidur.', st).awaiting;
  return st;
}

/** Klik "Full AI" sesudah alur ringkasan: param = prompt yang dibangun
 *  tombol jalur (pathCardResult / RAB_PATH_TEMPLATE) dari needs + spek. */
function fullAiAfterSummary(): { message: string; fullAiPrompt?: string } {
  const needs = getLastRabNeeds(null)!;
  const prompt = buildFullAiPrompt(needs, getLastRabIntentSpec()?.budgetIdr ?? null);
  return executeIntent('RAB_FULL_AI', prompt, ctxFor('') as never) as { message: string; fullAiPrompt?: string };
}

/* ------------------------------------------------------------------ */
/* 1 — Anggaran awal selamat sampai handoff Full AI (path-c rumah)     */
/* ------------------------------------------------------------------ */
console.log('== 1 — Budget awal selamat ke Full AI (path-c) ==');
{
  houseFlow('300 juta');
  check('1.1 spek intent membawa budget 300.000.000', getLastRabIntentSpec()?.budgetIdr === 300_000_000,
    `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  const needs = getLastRabNeeds(null)!;
  const prompt = buildFullAiPrompt(needs, getLastRabIntentSpec()?.budgetIdr ?? null);
  check('1.2 prompt Full AI memuat anggaran Rp 300.000.000', prompt.includes('anggaran Rp 300.000.000'), prompt);
  check('1.3 prompt tetap terdeteksi sebagai prompt built (bukan teks mentah)',
    prompt.startsWith('Buatkan RAB ') && prompt.includes('Susun daftar pekerjaan lengkap'));
  const res = fullAiAfterSummary();
  const d = getLastDirectRab();
  check('1.4 Full AI terkomposisi deterministik (tabel, bukan fallback LLM)',
    res.message.includes('| No | Uraian |') && res.fullAiPrompt == null);
  check('1.5 draft path-c budgetIdr 300.000.000 (teks sintetis tidak menelan budget)',
    d?.budgetIdr === 300_000_000, `dapat ${d?.budgetIdr}`);
  // B-01+B-02 (2026-12-02): dinding 2 lantai kini dihargai 2 lantai —
  // total SPEC 120 m² 2FL Rp267.298.502 -> Rp325.287.252; verdict vs
  // Rp300jt BERBALIK dari DI BAWAH menjadi MELEBIHI Rp25.287.252.
  check('1.6 total path-c TIDAK berubah: Rp325.287.252', d?.calc.totalDirectCost === 325287252,
    `dapat ${d?.calc.totalDirectCost}`);
  check('1.7 verdict membandingkan total vs anggaran',
    res.message.includes('total estimasi Rp325.287.252 vs anggaran Rp300.000.000'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
  check('1.8 verdict MELEBIHI + selisih Rp25.287.252',
    res.message.includes('MELEBIHI anggaran sebesar Rp25.287.252'));
}

/* ------------------------------------------------------------------ */
/* 2 — Anggaran selamat dari rekonstruksi teks sintetis (builder)      */
/* ------------------------------------------------------------------ */
console.log('== 2 — Budget selamat dari rekonstruksi sintetis (builder) ==');
{
  const synthetic = 'buatkan rab rumah luas bangunan 120 m2 2 lantai';
  const specBuilt = buildSpecRab(synthetic, { budgetCap: 300_000_000 });
  check('2.1 buildSpecRab(sintetis, budgetCap) budgetIdr 300.000.000',
    specBuilt?.budgetIdr === 300_000_000, `dapat ${specBuilt?.budgetIdr}`);
  check('2.2 buildSpecRab(sintetis, budgetCap) total tetap Rp325.287.252',
    specBuilt?.calc.totalDirectCost === 325287252, `dapat ${specBuilt?.calc.totalDirectCost}`);
  // buildDirectRab HANYA cocok untuk teks template terdaftar ("type 70");
  // teks "luas bangunan 120 m2 2 lantai" tanpa tipe TIDAK cocok dan
  // mengembalikan null (jalur spek yang mengambilnya — lihat §1/§2.1).
  const direct = 'buatkan rab rumah type 70 2 lantai';
  const over = buildDirectRab(direct, undefined, 300_000_000);
  check('2.3 buildDirectRab(teks, override 300jt) budgetIdr 300.000.000',
    over?.budgetIdr === 300_000_000, `dapat ${over?.budgetIdr}`);
  check('2.4 override TIDAK mengubah total (sama dengan tanpa override)',
    over?.calc.totalDirectCost === buildDirectRab(direct)?.calc.totalDirectCost &&
    over?.calc.totalDirectCost === 363283461, `dapat ${over?.calc.totalDirectCost}`);
  const stale = buildDirectRab(`${direct} budget 500jt`, undefined, 300_000_000);
  check('2.5 terstruktur menang atas teks basi: override 300jt > "budget 500jt" di teks',
    stale?.budgetIdr === 300_000_000, `dapat ${stale?.budgetIdr}`);
  const parsed = buildDirectRab(`${direct} budget 500jt`);
  check('2.6 tanpa override: parse teks tetap jalan (500jt)',
    parsed?.budgetIdr === 500_000_000, `dapat ${parsed?.budgetIdr}`);
  const none = buildSpecRab(synthetic);
  check('2.7 tanpa budget di mana pun: budgetIdr null (tidak dikarang)',
    none?.budgetIdr == null, `dapat ${none?.budgetIdr}`);
  const exact = buildDirectRab(direct, undefined, 123_456_789);
  check('2.8 nilai override diteruskan PERSIS tanpa pembulatan (123.456.789)',
    exact?.budgetIdr === 123_456_789, `dapat ${exact?.budgetIdr}`);
}

/* ------------------------------------------------------------------ */
/* 3 — Anggaran selamat melewati giliran klarifikasi                   */
/* ------------------------------------------------------------------ */
console.log('== 3 — Budget selamat melewati klarifikasi ==');
{
  reset();
  let st: Awaiting = { concept: false, needs: false };
  st = submit('Saya mau buat rumah 2 lantai dengan anggaran 300 juta.', st).awaiting;
  check('3.1 T1: spek budget 300.000.000', getLastRabIntentSpec()?.budgetIdr === 300_000_000);
  st = submit('Luas bangunan 120 m2.', st).awaiting;
  check('3.2 T2 (klarifikasi tanpa budget): spek budget TETAP 300.000.000',
    getLastRabIntentSpec()?.budgetIdr === 300_000_000, `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  st = submit('3 kamar tidur.', st).awaiting;
  check('3.3 T3 (klarifikasi tanpa budget): spek budget TETAP 300.000.000',
    getLastRabIntentSpec()?.budgetIdr === 300_000_000, `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  // Koreksi anggaran lewat continueRabNeeds langsung: looksLikeNeedsAnswer
  // (rabNeeds.ts, file Worker A) TIDAK mengenali frasa budget telanjang
  // ("anggaran 250 juta" → false) sehingga imitasi submit() tidak
  // merutekannya ke sini — lapisan merge-nya sendiri yang diuji di sini.
  continueRabNeeds('anggaran 250 juta', null);
  check('3.4 koreksi "anggaran 250 juta": spek budget menjadi 250.000.000',
    getLastRabIntentSpec()?.budgetIdr === 250_000_000, `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  check('3.5 koreksi budget tidak merusak needs lain (luas 120, lantai 2)',
    getLastRabNeeds(null)?.buildingArea === 120 && getLastRabNeeds(null)?.floors === 2);
  const res = fullAiAfterSummary();
  // G2 (2026-12-01): total 255.103.228 > anggaran terkoreksi 250jt —
  // verdict BERBALIK dari DI BAWAH menjadi MELEBIHI Rp5.103.228.
  // MP-B1 (2026-12-01): total 267.298.502 → MELEBIHI Rp17.298.502.
  // B-01+B-02 (2026-12-02): total 325.287.252 → MELEBIHI Rp75.287.252.
  check('3.6 Full AI sesudah koreksi: verdict vs anggaran TERKOREKSI Rp250.000.000',
    res.message.includes('total estimasi Rp325.287.252 vs anggaran Rp250.000.000'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
  check('3.7 Full AI sesudah koreksi: MELEBIHI sebesar Rp75.287.252',
    res.message.includes('MELEBIHI anggaran sebesar Rp75.287.252'));
}

/* ------------------------------------------------------------------ */
/* 4 — Anggaran selamat sampai finalisasi "itu aja" (pin regresi)      */
/* ------------------------------------------------------------------ */
console.log('== 4 — Budget selamat sampai finalisasi (pin regresi fix-up) ==');
{
  houseFlow('300 juta');
  const fin = submit('itu aja', { concept: false, needs: true });
  const d = getLastDirectRab();
  check('4.1 finalisasi: draft RAB rumah disusun', fin.res.message.includes('Draft RAB rumah tinggal'));
  check('4.2 finalisasi: draft budgetIdr 300.000.000', d?.budgetIdr === 300_000_000, `dapat ${d?.budgetIdr}`);
  // B-01+B-02 (2026-12-02): total finalisasi Rp270.944.716 ->
  // Rp326.748.777; verdict vs Rp300jt BERBALIK menjadi MELEBIHI.
  check('4.3 finalisasi: total Rp326.748.777 (3 KT eksplisit, tidak berubah)',
    d?.calc.totalDirectCost === 326748777, `dapat ${d?.calc.totalDirectCost}`);
  check('4.4 finalisasi: verdict MELEBIHI + selisih Rp26.748.777',
    fin.res.message.includes('MELEBIHI anggaran sebesar Rp26.748.777'));
}

/* ------------------------------------------------------------------ */
/* 5 — Anggaran selamat di alur kartu pilihan (path-a)                 */
/* ------------------------------------------------------------------ */
console.log('== 5 — Budget selamat di alur kartu pilihan (path-a) ==');
{
  reset();
  const card = executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah luas bangunan 86 m2 budget 300jt'));
  check('5.1 kartu pilihan tampil (awaitRabChoice)', (card as { awaitRabChoice?: boolean }).awaitRabChoice === true);
  check('5.2 kartu menggema anggaran Rp 300.000.000', card.message.includes('Anggaran: Rp 300.000.000'));
  const fullAi = (card.actions ?? []).find((a) => a.label === 'Pakai AI Full');
  check('5.3 tombol "Pakai AI Full" memakai teks asal kartu',
    (fullAi?.action as { param?: string } | undefined)?.param === 'buatkan rab rumah luas bangunan 86 m2 budget 300jt');
  const res = executeIntent('RAB_FULL_AI', (fullAi?.action as { param?: string } | undefined)?.param, ctxFor('') as never);
  const d = getLastDirectRab();
  check('5.4 Full AI dari kartu: draft budgetIdr 300.000.000', d?.budgetIdr === 300_000_000, `dapat ${d?.budgetIdr}`);
  // B-02 (2026-12-02): spek kartu 86 m² 1 lantai — deduksi bukaan
  // jadwal lebih besar dari 12 m² lama → total turun Rp1.593.711.
  check('5.5 Full AI dari kartu: total Rp227.368.683 (tidak berubah)',
    d?.calc.totalDirectCost === 227368683, `dapat ${d?.calc.totalDirectCost}`);
  check('5.6 Full AI dari kartu: verdict DI BAWAH sebesar Rp72.631.317',
    res.message.includes('DI BAWAH anggaran sebesar Rp72.631.317'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
}
console.log('== 5b — Koreksi anggaran di kartu menang atas teks asal ==');
{
  reset();
  const card = executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah luas bangunan 86 m2 budget 300jt'));
  const corr = continueRabChoice('anggaran 250 juta', null);
  check('5.7 kartu terkoreksi menggema anggaran Rp 250.000.000',
    corr.message.includes('Anggaran: Rp 250.000.000'));
  check('5.8 spek kartu terkoreksi 250.000.000', getPendingRabChoice()?.spec?.budgetIdr === 250_000_000,
    `dapat ${getPendingRabChoice()?.spec?.budgetIdr}`);
  const fullAi = (corr.actions ?? []).find((a) => a.label === 'Pakai AI Full');
  const res = executeIntent('RAB_FULL_AI', (fullAi?.action as { param?: string } | undefined)?.param, ctxFor('') as never);
  const d = getLastDirectRab();
  check('5.9 Full AI dari kartu terkoreksi: draft budgetIdr 250.000.000 (BUKAN 300jt basi dari teks asal)',
    d?.budgetIdr === 250_000_000, `dapat ${d?.budgetIdr}`);
  check('5.10 Full AI dari kartu terkoreksi: verdict vs Rp250.000.000, DI BAWAH Rp22.631.317',
    res.message.includes('total estimasi Rp227.368.683 vs anggaran Rp250.000.000') &&
    res.message.includes('DI BAWAH anggaran sebesar Rp22.631.317'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
}

/* ------------------------------------------------------------------ */
/* 6 — Verdict kelayakan Full AI benar (UNDER + OVER)                  */
/* ------------------------------------------------------------------ */
console.log('== 6 — Verdict Full AI benar (OVER) ==');
{
  houseFlow('100 juta');
  check('6.1 spek budget 100.000.000', getLastRabIntentSpec()?.budgetIdr === 100_000_000,
    `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  const res = fullAiAfterSummary();
  check('6.2 OVER: total estimasi Rp325.287.252 vs anggaran Rp100.000.000',
    res.message.includes('total estimasi Rp325.287.252 vs anggaran Rp100.000.000'));
  check('6.3 OVER: MELEBIHI anggaran sebesar Rp225.287.252',
    res.message.includes('MELEBIHI anggaran sebesar Rp225.287.252'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
  check('6.4 OVER: estimasi biaya TIDAK dipangkas ke budget (total tetap tampil)',
    res.message.includes('Rp325.287.252'));
}

/* ------------------------------------------------------------------ */
/* 7 — Harga hilang tidak melahirkan keyakinan budget palsu            */
/* ------------------------------------------------------------------ */
console.log('== 7 — Harga hilang ≠ keyakinan budget palsu ==');
{
  houseFlow('300 juta');
  const res = fullAiAfterSummary();
  // B-01+B-02 (2026-12-02): total 325.287.252 > Rp300jt — verdict
  // final kini MELEBIHI (tetap final, bukan SEMENTARA/PARSIAL).
  check('7.1 draft LENGKAP (38/38 berharga) + budget → verdict MELEBIHI final (MP-B1: dulu PARSIAL + SEMENTARA)',
    res.message.includes('total estimasi Rp325.287.252 vs anggaran Rp300.000.000') &&
    res.message.includes('MELEBIHI anggaran sebesar Rp25.287.252') &&
    !res.message.includes('SEMENTARA — total PARSIAL, ada item belum berharga'),
    res.message.split('\n').filter((l) => l.includes('Penilaian kelayakan')).join(' | '));
}
console.log('== 7b — Tanpa budget: tidak ada verdict karangan ==');
{
  reset();
  let st: Awaiting = { concept: false, needs: false };
  st = submit('Saya mau buat rumah 2 lantai.', st).awaiting;
  st = submit('Luas bangunan 120 m2.', st).awaiting;
  check('7.2 tanpa budget: spek budgetIdr null', getLastRabIntentSpec()?.budgetIdr == null,
    `dapat ${getLastRabIntentSpec()?.budgetIdr}`);
  const prompt = buildFullAiPrompt(getLastRabNeeds(null)!);
  check('7.3 tanpa budget: prompt Full AI TANPA frasa anggaran (byte-identical)',
    !prompt.includes('anggaran'));
  const res = executeIntent('RAB_FULL_AI', prompt, ctxFor('') as never);
  const d = getLastDirectRab();
  check('7.4 tanpa budget: draft tetap disusun, budgetIdr null',
    res.message.includes('| No | Uraian |') && d?.budgetIdr == null, `dapat ${d?.budgetIdr}`);
  check('7.5 tanpa budget: TIDAK ADA baris verdict / DI BAWAH / MELEBIHI',
    !res.message.includes('Penilaian kelayakan budget') &&
    !res.message.includes('DI BAWAH') && !res.message.includes('MELEBIHI'));
}
console.log('== 7c — Universal path-(d): jujur soal budget ==');
{
  reset();
  const needs = extractRabNeeds('buatkan rab gudang 10 x 20 m');
  setLastRabNeeds(needs, null);
  setLastRabIntentSpec(extractRabIntentSpec('buatkan rab gudang 10 x 20 m budget 120jt'));
  check('7.6 universal: spek budget 120.000.000', getLastRabIntentSpec()?.budgetIdr === 120_000_000);
  const res = executeIntent('RAB_FULL_AI', buildFullAiPrompt(needs, getLastRabIntentSpec()?.budgetIdr ?? null), ctxFor('') as never);
  const draft = getLastUniversalDraft();
  check('7.7 universal path-(d): draft tersusun dari teks sintetis', draft != null && res.message.includes('Gudang'));
  check('7.8 universal path-(d): draft membawa cap 120.000.000',
    (draft as unknown as { spec?: { budgetCap?: number | null } } | null)?.spec?.budgetCap === 120_000_000,
    `dapat ${(draft as unknown as { spec?: { budgetCap?: number | null } } | null)?.spec?.budgetCap}`);
  // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): G7 melengkapi
  // BLD-IND-WAREHOUSE — total gudang 200 m² 269.050.000 →
  // 428.663.967, sehingga kelebihan atas cap 120jt 149.050.000 →
  // 308.663.967.
  check('7.9 universal path-(d): Anggaran Rp 120.000.000 + MELEBIHI Rp308.663.967',
    res.message.includes('Anggaran: Rp 120.000.000') && res.message.includes('MELEBIHI anggaran sebesar Rp308.663.967'),
    res.message.split('\n').filter((l) => /Anggaran|kelayakan/.test(l)).join(' | '));
  reset();
  const needsNoBudget = extractRabNeeds('buatkan rab gudang 10 x 20 m');
  setLastRabNeeds(needsNoBudget, null);
  setLastRabIntentSpec(extractRabIntentSpec('buatkan rab gudang 10 x 20 m'));
  const resNo = executeIntent('RAB_FULL_AI', buildFullAiPrompt(needsNoBudget), ctxFor('') as never);
  check('7.10 universal tanpa budget: jujur "Budget belum disebutkan", tanpa angka karangan',
    resNo.message.includes('Budget belum disebutkan') && !resNo.message.includes('Rp120.000.000'));
}

/* ------------------------------------------------------------------ */
/* 8 — Total kanonis tidak berubah                                     */
/* ------------------------------------------------------------------ */
console.log('== 8 — Total kanonis tidak berubah ==');
{
  // G2 (2026-12-01, harga pasar master): DIRECT T70-2FL 217.382.220 ->
  // 284.771.276; SPEC 120 m² 2FL 193.894.697 -> 255.103.228; finalisasi
  // 196.768.697 -> 257.977.228. Yang dipin: total TIDAK berubah oleh
  // ada/tidaknya override budget — bukan oleh perubahan harga.
  // MP-B1 (2026-12-01, material perintilan): DIRECT T70-2FL
  // 284.771.276 -> 297.738.764; SPEC 120 m² 2FL 255.103.228 ->
  // 267.298.502; finalisasi 257.977.228 -> 270.944.716.
  // B-01+B-02 (2026-12-02, koreksi dinding 2 lantai): DIRECT T70-2FL
  // 297.738.764 -> 363.283.461; SPEC 120 m² 2FL 267.298.502 ->
  // 325.287.252; finalisasi 270.944.716 -> 326.748.777.
  check('8.1 DIRECT template total Rp363.283.461 dengan ATAU tanpa override budget',
    buildDirectRab('buatkan rab rumah type 70 2 lantai')?.calc.totalDirectCost === 363283461 &&
    buildDirectRab('buatkan rab rumah type 70 2 lantai', undefined, 300_000_000)?.calc.totalDirectCost === 363283461);
  check('8.2 SPEC total Rp325.287.252 dengan ATAU tanpa budgetCap',
    buildSpecRab('buatkan rab rumah 2 lantai luas bangunan 120 m2')?.calc.totalDirectCost === 325287252 &&
    buildSpecRab('buatkan rab rumah 2 lantai luas bangunan 120 m2', { budgetCap: 300_000_000 })?.calc.totalDirectCost === 325287252);
  houseFlow('300 juta');
  const res = fullAiAfterSummary();
  check('8.3 path-(c) total Rp325.287.252 (pin §1 — engine otoritatif)',
    getLastDirectRab()?.calc.totalDirectCost === 325287252 &&
    res.message.includes('Rp325.287.252'));
  const fin = submit('itu aja', { concept: false, needs: true });
  check('8.4 finalisasi total Rp326.748.777 (pin §4 — engine otoritatif)',
    getLastDirectRab()?.calc.totalDirectCost === 326748777 &&
    fin.res.message.includes('Rp326.748.777'));
}

console.log(`\n${failed === 0 ? 'SEMUA TES HARDENING FULL-AI BUDGET LULUS' : 'ADA TES GAGAL'} — lulus ${passed}, gagal ${failed}`);
if (failures.length) console.log('Gagal:', failures.join(' | '));
process.exit(failed === 0 ? 0 : 1);
