/**
 * LLM as main AI — jawaban Chat AI disusun AI (LLM) dari DATA EZRAB
 * (perintah owner 2026-11-29 00:31 "buat total jawab pakai ai aja.
 * template ezrab buat pendukung" + penyempurnaan 00:36 "ai sebagai
 * pembaca, ezrab sebagai data untuk menjawab").
 *
 * PEMBAGIAN KERJA (dipin di sini): AI = PEMBACA (membaca + memahami
 * pesan, memutuskan data apa yang dibutuhkan) + PENYUSUN jawaban;
 * EZRAB = DATA (skill, database md, template, AHSP 2026, harga, mesin
 * hitungan) — SATU-SATUNYA sumber fakta dan angka. Model tidak pernah
 * menjawab dari pengetahuannya sendiri.
 *
 * PERILAKU BENAR (dipin di sini, tanpa live AI):
 *  - Setiap jawaban substantif registry membawa fullAiPrompt (prompt
 *    grounding: PERTANYAAN + PEMAHAMAN hasil baca + DATA EZRAB + aturan
 *    jawab) + groundingFigures (angka uang yang wajib muncul
 *    digit-per-digit) + pesan fallback deterministik LENGKAP; hasil yang
 *    membawa DATA verbatim (tabel RAB, draf Tahap 1, blok pertanyaan)
 *    membawa appendBlock.
 *  - Prompt grounding memuat PERSIS angka mesin (digit-per-digit):
 *    T36 Rp126.271.601; 100jt → 22 m² Rp98.892.934; 200jt → Type 60
 *    Rp179.419.158; 300jt 2 lantai → Type 36 (2FL) Rp199.704.911;
 *    villa 50jt → Tahap 1 Rp47.501.176 dari total Rp2.550.132.381.
 *    PEMBARUAN G2 (2026-12-01, harga pasar master): 300jt 2 lantai
 *    Type 90 Rp255.242.404 -> Type 36 (2FL) Rp187.509.637 (Type 90
 *    2FL kini Rp335.261.228, di atas Rp300jt).
 *    PEMBARUAN MP-B1 (2026-12-01, material perintilan): 31 -> 38 item;
 *    primary 100jt 26 m² -> 22 m²; primary 200jt Type 70 -> Type 60;
 *    T36 (2FL) Rp187.509.637 -> Rp199.704.911; total villa
 *    Rp2.546.244.612 -> Rp2.550.132.381 (+3.887.769 = 3 shower ×
 *    Rp1.295.923); Tahap 1 tetap Rp47.501.176.
 *    PEMBARUAN G1 (2026-11-30): 4 angka master di atas bergerak
 *    (25 -> 31 item). PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30):
 *    angka villa §6 di-re-baseline (total 1.319.572.020 →
 *    2.546.244.612; Tahap 1 5.525.000 → 47.501.176) — draf villa
 *    kini tersusun dari part katalog lengkap (G2/G5/G7), bukan lagi
 *    template lump 10 item.
 *  - Gerbang kualitas (composedReplyPassesGate, dipakai view): jawaban
 *    tersusun LOLOS hanya bila tidak kosong + SEMUA angka grounding
 *    muncul digit-per-digit + BUKAN dump katalog; gagal → fallback
 *    deterministik (tidak pernah diam, tidak pernah dump katalog).
 *  - "ulang" sesudah direct RAB tidak mengembalikan daftar katalog
 *    mentah (gejala yang sudah hilang lewat catalogDumpGuard Push #10;
 *    handler repeat deterministik sendiri tetap menunggu keputusan
 *    owner dan TIDAK dicakup di sini).
 *
 * Angka yang dipin DIHITUNG mesin (bukan sintetis) — lihat
 * budgetAdvisory.test.ts / englishChatRab.test.ts / overBudgetAskBack.test.ts.
 *
 * Jalankan: npx --yes tsx src/test/llmMainAi.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent,
  answerBudgetDecision,
  __clearPendingBudgetDecisionForTests,
} from '../ai-tools/ezrab-ai/actionRegistry';
import {
  clearBudgetAdvisoryContext,
  getLastBudgetAdvisoryContext,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import { clearLastRabIntentSpec } from '../ai-tools/ezrab-ai/rabIntentFlow';
import { clearLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';
import { getLastDirectRab } from '../ai-tools/ezrab-ai/directRab';
import {
  buildComposedReplyPrompt,
  replyContainsFigures,
  composedReplyPassesGate,
  splitMessageAtFirstTable,
} from '../ai-tools/ezrab-ai/composedReply';
import { isCatalogListText } from '../ai-tools/ezrab-ai/catalogDumpGuard';
import { detectChatLanguage } from '../ai-tools/ezrab-ai/chatLanguage';
import type { ActionResult } from '../ai-tools/ezrab-ai/actionRegistry';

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
const hasAction = (res: { actions?: Array<{ label?: string }> }, label: string) =>
  (res.actions ?? []).some((a) => a.label === label);
const figs = (res: ActionResult) => res.groundingFigures ?? [];
function reset(): void {
  __clearPendingBudgetDecisionForTests();
  clearLastUniversalDraft();
  clearLastRabIntentSpec();
  clearBudgetAdvisoryContext();
}
/** Cermin kontrak konsumsi view (view.tsx, blok composedPending): gate
 *  lolos → prosa tersusun + appendBlock; gagal → fallback deterministik.
 *  Gate-nya sendiri adalah fungsi ASLI (composedReplyPassesGate); yang
 *  dicerminkan hanya percabangan pengiriman di sekitarnya. */
function deliverComposed(res: ActionResult, reply: string | null): string {
  if (res.fullAiPrompt != null && composedReplyPassesGate(reply, figs(res))) {
    return `${reply ?? ''}${res.appendBlock ? `\n\n${res.appendBlock}` : ''}`.trimEnd();
  }
  return res.message;
}

/* ------------------------------------------------------------------ */
/* 1 — Advisory ID: 100jt → 26 m² Rp98.438.199 (prompt grounding)      */
/* ------------------------------------------------------------------ */
console.log('== 1 — Advisory ID (100jt) ==');
{
  reset();
  const q = 'saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  check('1.1 router = RAB_BUDGET_ADVISORY', routeIntent(q).intent === 'RAB_BUDGET_ADVISORY', routeIntent(q).intent);
  const res = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q));
  check('1.2 execute ok', res.ok === true);
  check('1.3 membawa fullAiPrompt (disusun AI)', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('1.4 prompt memuat PEMAHAMAN (langkah baca terlihat)', (res.fullAiPrompt ?? '').includes('PEMAHAMAN'));
  check('1.5 prompt memuat angka mesin digit-per-digit (100jt + 22 m² Rp98.892.934)',
    replyContainsFigures(res.fullAiPrompt ?? '', [100000000, 98892934]),
    (res.fullAiPrompt ?? '').slice(0, 200));
  check('1.6 groundingFigures memuat 100000000 + 98892934',
    figs(res).includes(100000000) && figs(res).includes(98892934), JSON.stringify(figs(res)));
  check('1.7 fallback deterministik memuat angka yang sama (tidak pernah diam)',
    res.message.includes('Rp98.892.934') && res.message.includes('22 m'), res.message.slice(0, 160));
  check('1.8 tombol Lanjut ada', hasAction(res, 'Lanjut: Rumah 22 m² — Rp98.892.934'), JSON.stringify((res.actions ?? []).map((a) => a.label)));
}

/* ------------------------------------------------------------------ */
/* 2 — Advisory EN: prompt Inggris, angka mesin yang sama              */
/* ------------------------------------------------------------------ */
console.log('== 2 — Advisory EN (100 million) ==');
{
  reset();
  const q = 'i have 100 million, what size and type of house can i build?';
  check('2.1 router = RAB_BUDGET_ADVISORY', routeIntent(q).intent === 'RAB_BUDGET_ADVISORY', routeIntent(q).intent);
  const res = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q));
  check('2.2 execute ok', res.ok === true);
  check('2.3 membawa fullAiPrompt', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('2.4 prompt Inggris (USER QUESTION + UNDERSTANDING)',
    (res.fullAiPrompt ?? '').includes('USER QUESTION') && (res.fullAiPrompt ?? '').includes('UNDERSTANDING'));
  check('2.5 prompt memuat angka mesin digit-per-digit (100jt + 22 m² Rp98.892.934)',
    replyContainsFigures(res.fullAiPrompt ?? '', [100000000, 98892934]));
  check('2.6 groundingFigures memuat 100000000 + 98892934',
    figs(res).includes(100000000) && figs(res).includes(98892934), JSON.stringify(figs(res)));
  check('2.7 fallback Inggris memuat angka yang sama',
    res.message.includes('98,892,934') || res.message.includes('98.892.934'), res.message.slice(0, 160));
}

/* ------------------------------------------------------------------ */
/* 3 — Direct RAB ID, tipe disebut: Type 36 Rp126.271.601 (MP-B1)       */
/* ------------------------------------------------------------------ */
console.log('== 3 — Direct RAB ID (type 36) ==');
{
  reset();
  const q = 'Buatkan RAB rumah type 36';
  check('3.1 router = CREATE_RAB_DIRECT', routeIntent(q).intent === 'CREATE_RAB_DIRECT', routeIntent(q).intent);
  const res = executeIntent('CREATE_RAB_DIRECT', q, ctxFor(q));
  check('3.2 execute ok', res.ok === true);
  check('3.3 membawa fullAiPrompt (pengantar disusun AI)', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('3.4 prompt memuat total mesin digit-per-digit Rp126.271.601',
    replyContainsFigures(res.fullAiPrompt ?? '', [126271601]));
  check('3.5 groundingFigures memuat 126271601', figs(res).includes(126271601), JSON.stringify(figs(res)));
  check('3.6 appendBlock = tabel deterministik (| No | + total)',
    (res.appendBlock ?? '').includes('| No |') && (res.appendBlock ?? '').includes('126.271.601'));
  check('3.7 fallback lengkap: message memuat tabel + total (bukan prosa saja)',
    res.message.includes('| No |') && res.message.includes('126.271.601'));
  check('3.8 BUKAN dump katalog', !isCatalogListText(res.message));
  check('3.9 draf direct tersimpan (getLastDirectRab)', getLastDirectRab() != null);
}

/* ------------------------------------------------------------------ */
/* 4 — Direct RAB EN: pesan owner 2026-11-28 21:07 (verbatim)         */
/* ------------------------------------------------------------------ */
console.log('== 4 — Direct RAB EN (owner message) ==');
{
  reset();
  const q = 'i have money rp 150 million, i want to make house type 36. so can u make the estimate';
  check('4.1 router = CREATE_RAB_DIRECT', routeIntent(q).intent === 'CREATE_RAB_DIRECT', routeIntent(q).intent);
  const res = executeIntent('CREATE_RAB_DIRECT', q, ctxFor(q));
  check('4.2 execute ok', res.ok === true);
  check('4.3 membawa fullAiPrompt', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('4.4 prompt Inggris', (res.fullAiPrompt ?? '').includes('USER QUESTION'));
  check('4.5 prompt memuat total mesin digit-per-digit Rp126.271.601',
    replyContainsFigures(res.fullAiPrompt ?? '', [126271601]));
  check('4.6 groundingFigures memuat 126271601', figs(res).includes(126271601), JSON.stringify(figs(res)));
  check('4.7 appendBlock = tabel deterministik', (res.appendBlock ?? '').includes('| No |'));
  check('4.8 BUKAN dump katalog', !isCatalogListText(res.message));
}

/* ------------------------------------------------------------------ */
/* 5 — Echo-first: spek disebut → gema fakta + SATU basis kurang       */
/* ------------------------------------------------------------------ */
console.log('== 5 — Echo-first (spek disebut) ==');
{
  reset();
  // Tanpa basis terukur (tanpa luas/dimensi) permintaan ini merute
  // SUMMARY (bukan DIRECT — DIRECT butuh basis terukur; versi dengan
  // "tanah 6x15" merute DIRECT dan sudah dicakup §3/§4).
  const q = 'buatkan rab rumah 2 lantai, 3 kamar tidur';
  check('5.1 router = CREATE_RAB_SUMMARY', routeIntent(q).intent === 'CREATE_RAB_SUMMARY', routeIntent(q).intent);
  const res = executeIntent('CREATE_RAB_SUMMARY', q, ctxFor(q));
  check('5.2 execute ok', res.ok === true);
  check('5.3 membawa fullAiPrompt (gema disusun AI)', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('5.4 prompt memuat PEMAHAMAN', (res.fullAiPrompt ?? '').includes('PEMAHAMAN'));
  check('5.5 prompt menggema fakta yang disebut (2 lantai, 3 kamar tidur)',
    (res.fullAiPrompt ?? '').includes('2 lantai') && (res.fullAiPrompt ?? '').includes('3 kamar tidur'));
  check('5.6 prompt menanyakan SATU basis yang kurang (luas bangunan)',
    (res.fullAiPrompt ?? '').toLowerCase().includes('luas bangunan'));
  check('5.7 fallback = ringkasan deterministik (gema + pertanyaan)',
    res.message.includes('2 lantai') && res.message.toLowerCase().includes('luas bangunan'), res.message.slice(0, 200));
}

/* ------------------------------------------------------------------ */
/* 6 — Budget-max: villa 50jt → Tahap 1 Rp47.501.176 (prompt + blok)   */
/* PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30, program template    */
/* RAB): draf villa 500 m² kini tersusun dari part katalog (G2/G5/G7: */
/* rumah + akustik + townhouse) — total 1.319.572.020 → 2.546.244.612; */
/* Tahap 1 5.525.000 → 47.501.176 (satu item termurah kini jauh lebih  */
/* besar karena template lengkap). Angka-angka ini PIN perilaku        */
/* budget-max, bukan golden global.                                   */
/* MP-B1 (2026-12-01): total villa 2.546.244.612 → 2.550.132.381       */
/* (+3.887.769 = 3 shower × Rp1.295.923); Tahap 1 tetap 47.501.176.   */
/* ------------------------------------------------------------------ */
console.log('== 6 — Budget-max (villa 50jt) ==');
{
  reset();
  const live = executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor('Budget saya Rp50jt, buatkan RAB villa 2 lantai 500 m² full finishing mewah'));
  check('6.1 ask-back muncul (awaitBudgetDecision)', (live as { awaitBudgetDecision?: boolean }).awaitBudgetDecision === true);
  check('6.2 membawa fullAiPrompt (prosa "tidak cukup" disusun AI)', typeof live.fullAiPrompt === 'string' && live.fullAiPrompt.length > 0);
  // RE-PIN nightly 2026-12-02 (B-01+B-02): total villa 2 lantai
  // 2.550.132.381 → 2.584.570.631 (dinding/plester/cat kini berskala
  // lantai; Δ +34.438.250). Tahap 1 TIDAK berubah (persiapan/pondasi/
  // struktur — dinding belum masuk Tahap 1). Grounding terverifikasi
  // probe nightly probe-llm6.log: figs [50jt, 2584570631.06,
  // 2534570631.06, 47501176.32, 2537069454.74].
  // RE-PIN nightly 2026-12-03 (Push #20 Sisa 4 — basis luas cakupan):
  // total 2.584.570.631 → 2.546.683.748 (Δ −37.886.883). Probe
  // worktree 72d5cac vs 2627701 (probe-villa-table-old/new.log):
  // lima item part akustik (Plafon Akustik 475→399, Partisi Gypsum
  // 90→75,6, Panggung 110→92,4, Parket 200→168, Vinyl 275→231 m²)
  // terskala 0,84× — parameter luas aula tidak lagi diisi luas
  // bangunan lintas-cakupan 500 m²; Δ per item menjumlah persis
  // −37.886.883,14. Tahap 1 TIDAK berubah (47.501.176,32). Figs:
  // [50jt, 2546683747.86, 2496683747.86, 47501176.32, 2499182571.54].
  // RE-PIN nightly 2026-12-05: total 2.546.683.748 → 2.680.953.811
  // (Δ +134.270.063). Dekomposisi terverifikasi probe-fixes.log:
  // part gedung kini BLD-VILLA-CLUSTER hospitality (ASELOLE
  // Push #29) subtotal Rp1.950.925.411 + part finishing
  // FIN-FACADE-SYSTEM Rp730.028.400. Part finishing sebelumnya
  // FIN-ACOUSTIC-HALL (panggung/backstage aula untuk villa —
  // cacat subsistem mayor, diperbaiki nightly ini: subsistem
  // aula-panggung tidak lagi ditambahkan diam-diam ke villa).
  // Tahap 1: 47.501.176 → 13.236.120 (urutan prioritas pada
  // komposisi baru: Pembersihan Rp13.236.120 muat; Galian
  // Rp70.600.200 melampaui sisa budget → berhenti, tanpa skip).
  // Figs: [50jt, 2680953811, 2630953811, 13236120, 2667717691].
  check('6.3 prompt memuat angka mesin digit-per-digit (cap 50jt, total Rp2.680.953.811, Tahap 1 Rp13.236.120)',
    replyContainsFigures(live.fullAiPrompt ?? '', [50000000, 2680953811, 13236120]),
    (live.fullAiPrompt ?? '').slice(0, 300));
  check('6.4 groundingFigures memuat cap + total + Tahap 1',
    figs(live).includes(50000000) && figs(live).includes(2680953811) && figs(live).includes(13236120),
    JSON.stringify(figs(live)));
  check('6.5 appendBlock memuat draf Tahap 1 + draf lengkap + pilihan',
    (live.appendBlock ?? '').includes('Tahap 1') && (live.appendBlock ?? '').includes('Rp2.680.953.811') &&
    (live.appendBlock ?? '').includes('perlu keputusan Anda'), (live.appendBlock ?? '').slice(0, 200));
  check('6.6 fallback lengkap: message memuat Tahap 1 + "tidak cukup" + pilihan',
    live.message.includes('Tahap 1') && live.message.includes('tidak cukup untuk membangun proyek ini sampai selesai') &&
    live.message.includes('perlu keputusan Anda'));
  check('6.7 tombol pertama = terima Tahap 1', (live.actions ?? [])[0]?.label === 'Terima draf sesuai budget (Tahap 1)');
  // Terima Tahap 1 lewat tombol → hasil penerimaan juga tersusun.
  const accepted = answerBudgetDecision('reduce-scope');
  check('6.8 terima Tahap 1: ok + membawa fullAiPrompt',
    accepted != null && accepted.ok === true && typeof accepted.fullAiPrompt === 'string' && accepted.fullAiPrompt.length > 0);
  check('6.9 prompt penerimaan memuat angka Tahap 1 digit-per-digit (cap 50jt, Tahap 1 Rp13.236.120, lengkap Rp2.680.953.811)',
    replyContainsFigures(accepted?.fullAiPrompt ?? '', [50000000, 13236120, 2680953811]));
  check('6.10 fallback penerimaan memuat Tahap 1 final + total',
    (accepted?.message ?? '').includes('draf Tahap 1 sudah final') && (accepted?.message ?? '').includes('Rp13.236.120'));
  check('6.11 appendBlock penerimaan = tabel Tahap 1', (accepted?.appendBlock ?? '').includes('Tahap 1'));
}

/* ------------------------------------------------------------------ */
/* 7 — Follow-up advisory: 200jt → Type 60; 300jt 2 lantai → Type 36 (2FL, G2)  */
/* MP-B1 (2026-12-01): primary 200jt Type 70 -> Type 60. B-01+B-02 (2026-12-02): Type 60 Rp177.825.448; T36-2FL Rp243.115.744. */
/* ------------------------------------------------------------------ */
console.log('== 7 — Follow-up advisory ==');
{
  reset();
  const q100 = 'saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q100));
  check('7.1 konteks advisory aktif', getLastBudgetAdvisoryContext(null) != null);
  const res200 = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika saya ada 200jt?'));
  check('7.2 follow-up 200jt: ok + fullAiPrompt',
    res200.ok === true && typeof res200.fullAiPrompt === 'string' && res200.fullAiPrompt.length > 0);
  check('7.3 prompt 200jt memuat Type 60 Rp177.825.448 digit-per-digit',
    replyContainsFigures(res200.fullAiPrompt ?? '', [200000000, 177825448]));
  check('7.4 groundingFigures 200jt memuat 177825448', figs(res200).includes(177825448), JSON.stringify(figs(res200)));
}
{
  reset();
  const q300 = 'saya ada budget 300jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q300));
  const res2lt = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika 2 lantai?'));
  check('7.5 follow-up 2 lantai: ok + fullAiPrompt',
    res2lt.ok === true && typeof res2lt.fullAiPrompt === 'string' && res2lt.fullAiPrompt.length > 0);
  check('7.6 prompt 2 lantai memuat Type 36 (2FL) Rp243.115.744 digit-per-digit',
    replyContainsFigures(res2lt.fullAiPrompt ?? '', [243115744]));
  check('7.7 groundingFigures 2 lantai memuat 243115744', figs(res2lt).includes(243115744), JSON.stringify(figs(res2lt)));
}

/* ------------------------------------------------------------------ */
/* 8 — RAB_FULL_AI (tombol): kontrak baru — fullAiPrompt + appendBlock */
/* ------------------------------------------------------------------ */
console.log('== 8 — RAB_FULL_AI (tombol) ==');
{
  reset();
  const res = executeIntent('RAB_FULL_AI', 'buatkan rab rumah type 36', ctxFor('buatkan rab rumah type 36'));
  check('8.1 execute ok', res.ok === true);
  check('8.2 membawa fullAiPrompt (pengantar disusun AI — kontrak baru 2026-11-29)',
    typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('8.3 prompt memuat total mesin digit-per-digit Rp126.271.601',
    replyContainsFigures(res.fullAiPrompt ?? '', [126271601]));
  check('8.4 appendBlock = tabel deterministik', (res.appendBlock ?? '').includes('| No |'));
  check('8.5 fallback lengkap (message = tabel)', res.message.includes('| No |'));
}

/* ------------------------------------------------------------------ */
/* 9 — Gerbang kualitas (composedReplyPassesGate — fungsi ASLI view)   */
/* ------------------------------------------------------------------ */
console.log('== 9 — Quality gate ==');
{
  const goodId = 'Dengan budget Rp100.000.000, menurut perhitungan saya Anda bisa membangun rumah 26 m² dengan total Rp98.438.199.';
  check('9.1 jawaban benar (semua angka grounding) → LOLOS',
    composedReplyPassesGate(goodId, [100000000, 98438199]) === true);
  const goodEn = 'With a budget of Rp150,000,000, the Type 36 house costs Rp116,737,891.';
  check('9.2 jawaban benar EN (format angka beda, digit sama) → LOLOS',
    composedReplyPassesGate(goodEn, [150000000, 116737891]) === true);
  check('9.3 jawaban dengan angka SALAH (total beda 1 digit) → GAGAL',
    composedReplyPassesGate('Totalnya Rp98.438.198.', [98438199]) === false);
  check('9.4 jawaban tanpa angka grounding → GAGAL',
    composedReplyPassesGate('Anda bisa membangun rumah yang bagus.', [98438199]) === false);
  check('9.5 jawaban kosong → GAGAL', composedReplyPassesGate('', [98438199]) === false);
  check('9.6 jawaban null → GAGAL', composedReplyPassesGate(null, [98438199]) === false);
  const dump = [
    '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan',
    '2. Rumah Tinggal Sederhana Tipe 36 (2 Lantai) [HOUSE-T36-2FL] — 25 item pekerjaan',
    '3. Rumah Tinggal Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 25 item pekerjaan',
    '4. Rumah Tinggal Tipe 54 (1 Lantai) [HOUSE-T54-1FL] — 25 item pekerjaan',
  ].join('\n');
  check('9.7 dump katalog (angka grounding pun ada di dalamnya) → GAGAL',
    composedReplyPassesGate(`${dump}\nTotal Rp116.737.891.`, [116737891]) === false);
  check('9.8 figures kosong → LOLOS bila teks tidak kosong (tidak ada yang diverifikasi)',
    composedReplyPassesGate('Siap, saya perbarui: 2 lantai.', []) === true);
  check('9.9 replyContainsFigures: format ribuan bebas (Rp98.438.199 ≡ 98438199)',
    replyContainsFigures('Rp98.438.199', [98438199]) === true &&
    replyContainsFigures('98438199', [98438199]) === true &&
    replyContainsFigures('Rp 98,438,199', [98438199]) === true);
}

/* ------------------------------------------------------------------ */
/* 10 — Fallback: LLM gagal/kosong → deterministik, tidak pernah diam  */
/* ------------------------------------------------------------------ */
console.log('== 10 — Fallback (never silence) ==');
{
  reset();
  const q = 'Buatkan RAB rumah type 36';
  const res = executeIntent('CREATE_RAB_DIRECT', q, ctxFor(q));
  check('10.1 hasil tersusun selalu membawa fallback non-kosong',
    res.message.trim().length > 0 && res.message.includes('126.271.601'));
  check('10.2 LLM gagal (null) → fallback deterministik (tabel utuh)',
    deliverComposed(res, null) === res.message && deliverComposed(res, null).includes('| No |'));
  check('10.3 LLM kosong ("") → fallback deterministik',
    deliverComposed(res, '') === res.message);
  check('10.4 LLM mengarang angka (total salah) → fallback deterministik',
    deliverComposed(res, 'Total RAB rumah type 36 adalah Rp116.737.892.') === res.message);
  check('10.5 LLM dump katalog → fallback deterministik',
    deliverComposed(res, '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan\n2. Rumah Tinggal Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 25 item pekerjaan\n3. Rumah Tinggal Tipe 54 (1 Lantai) [HOUSE-T54-1FL] — 25 item pekerjaan') === res.message);
  check('10.6 LLM benar → prosa tersusun + tabel dilampirkan (appendBlock)',
    deliverComposed(res, 'Berikut RAB rumah Type 36 dengan total Rp126.271.601.').includes('| No |') &&
    deliverComposed(res, 'Berikut RAB rumah Type 36 dengan total Rp126.271.601.').startsWith('Berikut RAB rumah Type 36'));
  // Advisory: fallback-nya juga lengkap.
  reset();
  const qA = 'saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  const resA = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(qA));
  check('10.7 advisory: LLM gagal → fallback deterministik (angka benar)',
    deliverComposed(resA, null).includes('Rp98.892.934'));
  check('10.8 advisory: LLM benar → prosa tersusun dipakai',
    deliverComposed(resA, 'Dengan budget Rp100.000.000, Anda bisa membangun rumah 22 m² dengan total Rp98.892.934.').includes('22 m²'));
}

/* ------------------------------------------------------------------ */
/* 11 — splitMessageAtFirstTable: pesan direct terbelah prosa + tabel  */
/* ------------------------------------------------------------------ */
console.log('== 11 — splitMessageAtFirstTable ==');
{
  reset();
  const q = 'Buatkan RAB rumah type 36';
  const res = executeIntent('CREATE_RAB_DIRECT', q, ctxFor(q));
  const split = splitMessageAtFirstTable(res.message);
  check('11.1 tableBlock ditemukan', split.tableBlock != null);
  check('11.2 tableBlock memuat header tabel + total',
    (split.tableBlock ?? '').includes('| No |') && (split.tableBlock ?? '').includes('126.271.601'));
  check('11.3 head tidak memuat tabel', !split.head.includes('| No |'));
  check('11.4 pesan tanpa tabel → tableBlock null',
    splitMessageAtFirstTable('Siap — tidak ada perubahan.').tableBlock === null);
}

/* ------------------------------------------------------------------ */
/* 12 — "ulang" sesudah direct RAB: tidak ada daftar katalog mentah    */
/* ------------------------------------------------------------------ */
console.log('== 12 — "ulang" sesudah direct RAB ==');
{
  reset();
  const q = 'Buatkan RAB rumah type 36';
  executeIntent('CREATE_RAB_DIRECT', q, ctxFor(q));
  check('12.1 draf direct tersimpan (basis repeat handler kelak)', getLastDirectRab() != null);
  const routed = routeIntent('ulang');
  if (routed.localOnly) {
    const resUlang = executeIntent(routed.intent, 'ulang', ctxFor('ulang'));
    check('12.2 "ulang" (jalur lokal) tidak mengembalikan daftar katalog mentah',
      !isCatalogListText(resUlang.message ?? ''), `intent=${routed.intent} msg=${(resUlang.message ?? '').slice(0, 120)}`);
  } else {
    check('12.2 "ulang" routes UNKNOWN — jatuh ke LLM (dijaga catalogDumpGuard service + composition turn, bukan daftar mentah)',
      routed.intent === 'UNKNOWN', routed.intent);
  }
}

/* ------------------------------------------------------------------ */
/* 13 — buildComposedReplyPrompt: pembagian AI-pembaca / EZRAB-data    */
/* ------------------------------------------------------------------ */
console.log('== 13 — Envelope prompt (reader / data split) ==');
{
  const id = buildComposedReplyPrompt({
    userText: 'buatkan rab rumah type 36',
    language: 'id',
    reading: 'Pengguna meminta RAB rumah type 36.',
    dataBlock: 'Total estimasi: Rp116.737.891',
    instructions: '1. Sajikan totalnya.',
  });
  check('13.1 ID: memuat PEMBACA + DATA EZRAB + larangan mengarang',
    id.includes('PEMBACA') && id.includes('DATA EZRAB') && id.includes('JANGAN mengarang angka'));
  check('13.2 ID: reading terlihat sebagai PEMAHAMAN', id.includes('PEMAHAMAN') && id.includes('Pengguna meminta RAB rumah type 36.'));
  const en = buildComposedReplyPrompt({
    userText: 'make a house type 36 estimate',
    language: 'en',
    reading: 'The user asked for a Type 36 house estimate.',
    dataBlock: 'Estimated total: Rp116.737.891',
    instructions: '1. State the total.',
  });
  check('13.3 EN: memuat READER + EZRAB DATA + larangan mengarang',
    en.includes('READER') && en.includes('EZRAB DATA') && en.includes('Do NOT invent'));
  check('13.4 bahasa mengikuti pengguna', detectChatLanguage('buatkan rab rumah type 36') === 'id' && detectChatLanguage('i want to make house type 36') === 'en');
}

console.log(`\nllmMainAi: ${passed} passed, ${failed} failed${failed ? ` — FAILURES: ${failures.join('; ')}` : ''}`);
if (failed > 0) process.exit(1);
