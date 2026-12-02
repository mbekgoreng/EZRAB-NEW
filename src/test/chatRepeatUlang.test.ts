/**
 * Test perbaikan bug "ulang" Chat AI (2026-12-02, keputusan owner).
 *
 * Bug asal (live 2026-11-27): sesudah RAB sukses, "ulang" tidak punya
 * handler deterministik dan jalur sukses CREATE_RAB_DIRECT tidak
 * menyimpan kebutuhan — "ulang" jatuh ke LLM yang mengarang menu
 * klarifikasi, dan "iya generate lagi" pun gagal. Perbaikan: jalur
 * sukses menyimpan basis repeat (kebutuhan + jalur builder), detektor
 * repeat deterministik di pre-route view, regenerasi lewat mesin yang
 * sama (total identik), tanpa basis → jujur meminta basisnya.
 *
 * Cacat 2 ronde 2 (live Push #18, 2026-12-02): basis repeat masih
 * scope-proyek — percakapan 2 (villa) menimpa basis Type 36
 * percakapan 1 dalam proyek yang sama, sehingga "ulang" di
 * percakapan 1 meregenerasi villa. Basis kini scope-percakapan
 * (bagian 10–13): dua percakapan seproyek tidak saling menimpa,
 * percakapan kosong jujur meminta basis, isolasi proyek tetap, dan
 * refinement "ulang tapi 2 lantai" menggabung ke basis percakapan
 * itu sendiri.
 *
 * Dijalankan via tsx (pola tes rumah repo) — BUKAN vitest-native.
 */
import { classifyRepeatRequest, shouldRouteRepeatWithChangeToRevision } from '../ai-tools/ezrab-ai/chatRepeat';
import {
  executeIntent,
  repeatLastRab,
  setLastRabNeeds,
  getLastRabNeeds,
  continueRabNeeds,
  continueRabFinalize,
  getPendingRabChoice,
  clearPendingRabChoice,
  resetRabConversationStateForTest,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { recordConversationDraft } from '../ai-tools/ezrab-ai/conversationDraft';
import { getLastDirectRab, setLastDirectRab, buildDirectRab, type DirectRabResult } from '../ai-tools/ezrab-ai/directRab';
import { getLastUniversalDraft, setLastUniversalDraft, computeTotals } from '../ai-tools/ezrab-ai/universalRab';
import { setLastRabIntentSpec } from '../ai-tools/ezrab-ai/rabIntentFlow';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

function resetState() {
  // Seluruh state kebutuhan + basis repeat per-percakapan (termasuk
  // bucket legacy) dikosongkan — setLastRabNeeds(null) saja hanya
  // membersihkan bucket legacy sejak scope per-percakapan.
  resetRabConversationStateForTest();
  setLastDirectRab(null);
  setLastUniversalDraft(null);
  setLastRabIntentSpec(null);
  clearPendingRabChoice();
}

const ctxFor = (rawText: string, projectId: string | null = null, conversationId?: string) =>
  ({
    navigate: () => {},
    currentMenu: 'ezrab-ai',
    activeProject: projectId ? { id: projectId, name: `Proyek ${projectId}` } : null,
    projects: [],
    projectTotal: null,
    rawText,
    conversationId,
  }) as never;

const totalOf = (r: DirectRabResult) =>
  Math.round(r.fullAiCompletion?.summary.estimatedTotal ?? r.generation.totalDirectCost);
const hasRpFigure = (s: string) => /Rp\s?\d/.test(s);

/* ------------------------------------------------------------------ */
/* 1 — Detektor repeat                                                 */
/* ------------------------------------------------------------------ */
console.log('== 1 — Detektor repeat ==');
{
  check('1.1 "ulang" pure', classifyRepeatRequest('ulang') === 'pure');
  check('1.2 "Ulang!" pure', classifyRepeatRequest('Ulang!') === 'pure');
  check('1.3 "iya generate lagi" pure', classifyRepeatRequest('iya generate lagi') === 'pure');
  check('1.4 "generate lagi dong" pure', classifyRepeatRequest('generate lagi dong') === 'pure');
  check('1.5 "repeat" pure', classifyRepeatRequest('repeat') === 'pure');
  check('1.6 "buatkan lagi" pure', classifyRepeatRequest('buatkan lagi') === 'pure');
  check('1.7 "ulang rab yang tadi" pure', classifyRepeatRequest('ulang rab yang tadi') === 'pure');
  check('1.8 "ulang tapi 2 lantai" with-change', classifyRepeatRequest('ulang tapi 2 lantai') === 'with-change');
  check('1.9 "ulangi dengan kolam 40m2" with-change', classifyRepeatRequest('ulangi dengan kolam 40m2') === 'with-change');
  check('1.10 "generate lagi rab type 36" with-change', classifyRepeatRequest('generate lagi rab type 36') === 'with-change');
  check('1.11 perintah RAB baru bukan repeat', classifyRepeatRequest('buatkan rab rumah type 36') === null);
  check('1.12 afirmasi tunggal bukan repeat', classifyRepeatRequest('iya') === null && classifyRepeatRequest('oke') === null);
  check('1.13 finalisasi bukan repeat', classifyRepeatRequest('itu aja') === null);
  check('1.14 "ulang tapi 2 lantai" bukan revisi per item (spek)', shouldRouteRepeatWithChangeToRevision('ulang tapi 2 lantai') === false);
  check('1.15 "ulangi dengan kolam 40m2" revisi per item', shouldRouteRepeatWithChangeToRevision('ulangi dengan kolam 40m2') === true);
  check('1.16 "buat lagi rab type 36" bukan revisi (RAB baru)', shouldRouteRepeatWithChangeToRevision('buat lagi rab type 36') === false);
}

/* ------------------------------------------------------------------ */
/* 2 — Type 36 sukses → "ulang" → total identik                        */
/* ------------------------------------------------------------------ */
console.log('== 2 — Type 36 → ulang → Rp126.271.601 ==');
{
  resetState();
  const res = executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36, kolomnya 15x15', 'A'));
  const draft1 = getLastDirectRab();
  check('2.1 RAB Type 36 terbangun', draft1 != null && totalOf(draft1) === 126271601, draft1 ? `${totalOf(draft1)}` : 'null');
  check('2.2 pesan memuat total', res.message.includes('126.271.601'));
  check('2.3 basis repeat tersimpan sesudah sukses (inti perbaikan)', getLastRabNeeds('A') != null);
  const items1 = draft1?.calc.items.length ?? 0;

  const rep = repeatLastRab('ulang', 'A');
  const draft2 = getLastDirectRab();
  check('2.4 ulang: total identik Rp126.271.601', draft2 != null && totalOf(draft2) === 126271601, draft2 ? `${totalOf(draft2)}` : 'null');
  check('2.5 ulang: jumlah item sama', draft2 != null && draft2.calc.items.length === items1, `${draft2?.calc.items.length} vs ${items1}`);
  check('2.6 ulang: pesan memuat total + catatan regenerasi', rep.message.includes('126.271.601') && /Digenerate ulang/.test(rep.message));
  check('2.7 ulang: presentasi disusun AI (fullAiPrompt + grounding)', Boolean(rep.fullAiPrompt) && (rep.groundingFigures ?? []).includes(126271601));
  check('2.8 ulang: tombol Push tersedia', (rep.actions ?? []).some((a) => a.action.kind === 'push-rab'));

  const rep2 = repeatLastRab('iya generate lagi', 'A');
  const draft3 = getLastDirectRab();
  check('2.9 "iya generate lagi": total tetap identik', draft3 != null && totalOf(draft3) === 126271601 && rep2.message.includes('126.271.601'));
}

/* ------------------------------------------------------------------ */
/* 3 — "Ulang" tanpa basis: jujur, tanpa angka karangan                */
/* ------------------------------------------------------------------ */
console.log('== 3 — Ulang tanpa basis ==');
{
  resetState();
  const rep = repeatLastRab('ulang', 'A');
  check('3.1 jujur belum ada basis', /belum ada/i.test(rep.message));
  check('3.2 tanpa angka karangan', !hasRpFigure(rep.message), rep.message.slice(0, 80));
  check('3.3 tidak ada draft tercipta', getLastDirectRab() == null);
  check('3.4 menunggu basis (awaitRabNeeds)', rep.awaitRabNeeds === true);
  check('3.5 lokal tanpa prompt LLM', !rep.fullAiPrompt);
}

/* ------------------------------------------------------------------ */
/* 4 — Scope proyek: basis A tidak bocor ke B                          */
/* ------------------------------------------------------------------ */
console.log('== 4 — Scope proyek ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A'));
  const repA = repeatLastRab('ulang', 'A');
  check('4.1 proyek A: ulang berhasil', repA.message.includes('126.271.601'));

  // Basis segar di A, lalu "ulang" dari proyek B: tidak boleh memakai
  // basis A (isolasi B-gap-3) — jawab jujur tanpa angka.
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A'));
  const repB = repeatLastRab('ulang', 'B');
  check('4.2 proyek B: jujur belum ada basis', /belum ada/i.test(repB.message));
  check('4.3 proyek B: tanpa angka basis A', !hasRpFigure(repB.message), repB.message.slice(0, 80));
}

/* ------------------------------------------------------------------ */
/* 5 — "Ulang tapi 2 lantai": bukan repeat murni → 2 lantai benar      */
/* ------------------------------------------------------------------ */
console.log('== 5 — Ulang tapi 2 lantai → Rp243.115.744 ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A'));
  check('5.1 bukan repeat murni', classifyRepeatRequest('ulang tapi 2 lantai') === 'with-change');
  // Jalur kebutuhan (view: with-change spek jatuh ke refinement) lalu
  // finalisasi — hasil harus RAB 2 lantai yang benar, bukan repeat 1 lantai.
  continueRabNeeds('ulang tapi 2 lantai', 'A');
  const fin = continueRabFinalize('itu aja', 'A');
  const draft = getLastDirectRab();
  check('5.2 finalisasi menghasilkan draft', fin != null && draft != null);
  check('5.3 total 2 lantai Rp243.115.744', draft != null && totalOf(draft) === 243115744, draft ? `${totalOf(draft)}` : 'null');
  check('5.4 lantai = 2', draft?.floors === 2, `${draft?.floors}`);
  // Sesudah finalisasi 2 lantai, "ulang" meregenerasi yang 2 lantai.
  const rep = repeatLastRab('ulang', 'A');
  const draft2 = getLastDirectRab();
  check('5.5 ulang sesudah finalisasi: tetap Rp243.115.744', draft2 != null && totalOf(draft2) === 243115744 && rep.message.includes('243.115.744'));
}

/* ------------------------------------------------------------------ */
/* 6 — Jalur kartu template: generate → ulang identik                  */
/* ------------------------------------------------------------------ */
console.log('== 6 — Kartu template → generate → ulang ==');
{
  resetState();
  const card = executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah luas bangunan 75m2', 'A'));
  check('6.1 kartu pilihan tampil', card.awaitRabChoice === true && getPendingRabChoice() != null);
  const gen = executeIntent('GENERATE_RAB_TEMPLATE', getPendingRabChoice()?.rawText, ctxFor('buatkan rab rumah luas bangunan 75m2', 'A'));
  const draft1 = getLastDirectRab();
  check('6.2 generate dari kartu terbangun', draft1 != null && totalOf(draft1) > 0 && gen.message.includes('Rp'));
  const rep = repeatLastRab('ulang', 'A');
  const draft2 = getLastDirectRab();
  check(
    '6.3 ulang: total + item identik dengan hasil kartu',
    draft1 != null && draft2 != null && totalOf(draft2) === totalOf(draft1) && draft2.calc.items.length === draft1.calc.items.length,
    draft1 && draft2 ? `${totalOf(draft2)} vs ${totalOf(draft1)}` : 'null',
  );
}

/* ------------------------------------------------------------------ */
/* 7 — Jalur spek bebas: generate → ulang identik                      */
/* ------------------------------------------------------------------ */
console.log('== 7 — Spek bebas → ulang ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah 6x15, 2 lantai, 3 kamar tidur, 2 kamar mandi', 'A'));
  const draft1 = getLastDirectRab();
  check('7.1 spek bebas terbangun 2 lantai', draft1 != null && draft1.floors === 2 && totalOf(draft1) > 0, draft1 ? `${totalOf(draft1)}` : 'null');
  repeatLastRab('ulang', 'A');
  const draft2 = getLastDirectRab();
  check(
    '7.2 ulang: total + item identik',
    draft1 != null && draft2 != null && totalOf(draft2) === totalOf(draft1) && draft2.calc.items.length === draft1.calc.items.length,
    draft1 && draft2 ? `${totalOf(draft2)} vs ${totalOf(draft1)}` : 'null',
  );
}

/* ------------------------------------------------------------------ */
/* 8 — Universal: draft gudang → ulang menyajikan draft yang sama      */
/* ------------------------------------------------------------------ */
console.log('== 8 — Universal → ulang ==');
{
  resetState();
  const res = executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor('buatkan rab gudang 500 m2', 'A'));
  const draft1 = getLastUniversalDraft('A');
  check('8.1 draft universal terbangun', draft1 != null && (res.actions ?? []).some((a) => a.action.kind === 'push-universal'));
  const total1 = draft1 ? computeTotals(draft1).estimatedTotal : 0;
  const rep = repeatLastRab('ulang', 'A');
  const draft2 = getLastUniversalDraft('A');
  check('8.2 ulang: draft sama disajikan kembali', rep.message.includes('Mengulang RAB terakhir') && draft2?.id === draft1?.id);
  check('8.3 ulang: total identik', draft2 != null && Math.abs(computeTotals(draft2).estimatedTotal - total1) < 1);
  check('8.4 ulang: tombol Push universal tersedia', (rep.actions ?? []).some((a) => a.action.kind === 'push-universal'));
}

/* ------------------------------------------------------------------ */
/* 9 — Ulang sesudah draft aktif berubah: catatan jujur                */
/* ------------------------------------------------------------------ */
console.log('== 9 — Ulang sesudah draft aktif berubah ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A'));
  // Simulasikan revisi yang mengubah draft aktif tanpa mengubah basis
  // tersimpan: bangun draft lain langsung lewat builder (efek samping
  // lastDirectRab) — basis repeat tetap Type 36 1 lantai.
  const revised = buildDirectRab('Buatkan RAB rumah type 36 2 lantai');
  check('9.0 draft aktif tersimulasi berbeda', revised != null && totalOf(revised) === 243115744);
  const rep = repeatLastRab('ulang', 'A');
  const draft = getLastDirectRab();
  check('9.1 ulang meregenerasi basis awal Rp126.271.601', draft != null && totalOf(draft) === 126271601);
  check('9.2 catatan jujur: revisi tidak ikut terbawa', /tidak ikut terbawa/.test(rep.message));
}

/* ------------------------------------------------------------------ */
/* 10 — Cacat 2: dua percakapan seproyek (T36 vs villa universal)      */
/* ------------------------------------------------------------------ */
console.log('== 10 — Antarpercakapan seproyek: T36 (c1) vs villa (c2) ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36, kolomnya 15x15', 'A', 'c1'));
  const t36 = getLastDirectRab();
  check('10.1 c1: RAB Type 36 terbangun', t36 != null && totalOf(t36) === 126271601, t36 ? `${totalOf(t36)}` : 'null');

  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah villa type 200 2 lantai', 'A', 'c2'));
  const villa = getLastUniversalDraft('A');
  const villaTotal = villa ? Math.round(computeTotals(villa).estimatedTotal) : 0;
  const villaTotalFmt = villaTotal.toLocaleString('id-ID');
  check('10.2 c2: draft villa universal terbangun', villa != null && villa.title === 'Villa' && villaTotal > 0, villa ? `${villa.title} ${villaTotal}` : 'null');

  // Bukti live Push #18: "ulang" di c1 meregenerasi villa. Kini c1
  // meregenerasi basisnya sendiri.
  const rep1 = repeatLastRab('ulang', 'A', 'c1');
  const draft1 = getLastDirectRab();
  check('10.3 c1 ulang: Type 36 identik Rp126.271.601', draft1 != null && totalOf(draft1) === 126271601 && rep1.message.includes('126.271.601'), draft1 ? `${totalOf(draft1)}` : 'null');
  check('10.4 c1 ulang: tanpa total villa', !rep1.message.includes(villaTotalFmt), rep1.message.slice(0, 80));
  check('10.5 c1 ulang: tanpa catatan revisi palsu', !/tidak ikut terbawa/.test(rep1.message));

  const rep2 = repeatLastRab('ulang', 'A', 'c2');
  const villa2 = getLastUniversalDraft('A');
  check('10.6 c2 ulang: draft villa yang sama disajikan', rep2.message.includes('Mengulang RAB terakhir') && villa2?.id === villa?.id);
  check('10.7 c2 ulang: total villa identik', villa2 != null && Math.round(computeTotals(villa2).estimatedTotal) === villaTotal);

  const rep1b = repeatLastRab('ulang', 'A', 'c1');
  const draft1b = getLastDirectRab();
  check('10.8 c1 ulang lagi: tetap Type 36 sesudah c2 mengulang', draft1b != null && totalOf(draft1b) === 126271601 && rep1b.message.includes('126.271.601'));

  // Penulisan kebutuhan biasa di c2 tidak membatalkan basis c1.
  continueRabNeeds('3 kamar tidur', 'A', 'c2');
  const rep1c = repeatLastRab('ulang', 'A', 'c1');
  const draft1c = getLastDirectRab();
  check('10.9 tulis needs c2 tidak membatalkan basis c1', draft1c != null && totalOf(draft1c) === 126271601 && rep1c.message.includes('126.271.601'));

  // Percakapan kosong: jujur meminta basis, tidak meminjam basis c1/c2.
  const rep3 = repeatLastRab('ulang', 'A', 'c3');
  check('10.10 c3 kosong: jujur belum ada basis', /belum ada/i.test(rep3.message));
  check('10.11 c3 kosong: tanpa angka pinjaman', !hasRpFigure(rep3.message), rep3.message.slice(0, 80));
  check('10.12 c3 kosong: menunggu basis (awaitRabNeeds)', rep3.awaitRabNeeds === true);

  // Isolasi proyek di dalam basis: basis c1 (proyek A) tidak terlihat
  // dari proyek B, dan intipan proyek B tidak menghancurkannya.
  const repB = repeatLastRab('ulang', 'B', 'c1');
  check('10.13 c1 di proyek B: jujur belum ada basis', /belum ada/i.test(repB.message));
  check('10.14 c1 di proyek B: tanpa angka basis A', !hasRpFigure(repB.message), repB.message.slice(0, 80));
  const rep1d = repeatLastRab('ulang', 'A', 'c1');
  const draft1d = getLastDirectRab();
  check('10.15 kembali ke proyek A: basis c1 utuh', draft1d != null && totalOf(draft1d) === 126271601 && rep1d.message.includes('126.271.601'));
}

/* ------------------------------------------------------------------ */
/* 11 — Antarpercakapan direct-direct + "ulang tapi 2 lantai" di c1    */
/* ------------------------------------------------------------------ */
console.log('== 11 — Direct-direct + ulang tapi 2 lantai (c1) ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A', 'c1'));
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 70', 'A', 'c2'));
  const t70 = getLastDirectRab();
  const t70Total = t70 ? totalOf(t70) : 0;
  check('11.1 c2: RAB Type 70 terbangun (beda dari Type 36)', t70 != null && t70Total > 0 && t70Total !== 126271601, `${t70Total}`);

  repeatLastRab('ulang', 'A', 'c1');
  const d1 = getLastDirectRab();
  check('11.2 c1 ulang: Type 36, bukan Type 70', d1 != null && totalOf(d1) === 126271601, d1 ? `${totalOf(d1)}` : 'null');
  repeatLastRab('ulang', 'A', 'c2');
  const d2 = getLastDirectRab();
  check('11.3 c2 ulang: Type 70 identik', d2 != null && totalOf(d2) === t70Total, d2 ? `${totalOf(d2)} vs ${t70Total}` : 'null');

  // Refinement spek di c1 menggabung ke basis c1 (Type 36 1 lantai),
  // bukan ke kebutuhan c2 (Type 70).
  continueRabNeeds('ulang tapi 2 lantai', 'A', 'c1');
  const fin = continueRabFinalize('itu aja', 'A', 'c1');
  const d3 = getLastDirectRab();
  check('11.4 c1 ulang tapi 2 lantai: finalisasi Rp243.115.744', fin != null && d3 != null && totalOf(d3) === 243115744, d3 ? `${totalOf(d3)}` : 'null');
  check('11.5 c1: lantai = 2', d3?.floors === 2, `${d3?.floors}`);
  const rep = repeatLastRab('ulang', 'A', 'c1');
  const d4 = getLastDirectRab();
  check('11.6 c1 ulang sesudah finalisasi: tetap Rp243.115.744', d4 != null && totalOf(d4) === 243115744 && rep.message.includes('243.115.744'));
  repeatLastRab('ulang', 'A', 'c2');
  const d5 = getLastDirectRab();
  check('11.7 c2 tidak tersentuh refinement c1: tetap Type 70', d5 != null && totalOf(d5) === t70Total, d5 ? `${totalOf(d5)} vs ${t70Total}` : 'null');
}

/* ------------------------------------------------------------------ */
/* 12 — Ulang sesudah revisi draft di percakapan yang sama             */
/* ------------------------------------------------------------------ */
console.log('== 12 — Ulang sesudah revisi (percakapan sama) ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A', 'c1'));
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah villa type 200 2 lantai', 'A', 'c2'));
  // Simulasikan revisi yang mengubah draft c1: builder membuat draft
  // berbeda (efek samping slot global) dan view mencatatnya sebagai
  // draft milik c1 (captureConversationDraft) — basis c1 tetap T36.
  const revised = buildDirectRab('Buatkan RAB rumah type 36 2 lantai');
  check('12.0 draft revisi tersimulasi berbeda', revised != null && totalOf(revised) === 243115744);
  if (revised) recordConversationDraft('c1', { kind: 'direct', draft: revised }, 'A');
  const rep = repeatLastRab('ulang', 'A', 'c1');
  const draft = getLastDirectRab();
  check('12.1 c1 ulang meregenerasi basis asal Rp126.271.601', draft != null && totalOf(draft) === 126271601);
  check('12.2 catatan jujur: revisi tidak ikut terbawa', /tidak ikut terbawa/.test(rep.message));
  const rep2 = repeatLastRab('ulang', 'A', 'c2');
  check('12.3 c2 tetap menyajikan villa-nya', rep2.message.includes('Mengulang RAB terakhir'));
}

/* ------------------------------------------------------------------ */
/* 13 — Reload: basis percakapan tidak dipersist → jujur, needs W11    */
/* ------------------------------------------------------------------ */
console.log('== 13 — Reload: no-basis jujur + hidrasi needs W11 ==');
{
  resetState();
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 36', 'A', 'c1'));
  const savedNeeds = getLastRabNeeds('A', 'c1');
  check('13.0 needs c1 tersimpan sebelum reload', savedNeeds != null);
  // Simulasi reload: seluruh state in-memory hilang; state rumah
  // per-proyek (W11 §11) dipulihkan view ke bucket legacy — record
  // itu tidak mengenal percakapan dan tidak membawa basis repeat.
  resetRabConversationStateForTest();
  setLastDirectRab(null);
  setLastUniversalDraft(null);
  setLastRabIntentSpec(null);
  clearPendingRabChoice();
  if (savedNeeds) setLastRabNeeds(savedNeeds, 'A');
  check('13.1 hidrasi W11: needs proyek pulih (legacy)', getLastRabNeeds('A') != null);
  check('13.2 hidrasi W11: needs terbaca untuk kelanjutan percakapan', getLastRabNeeds('A', 'c1') != null);
  const rep = repeatLastRab('ulang', 'A', 'c1');
  check('13.3 sesudah reload: ulang jujur belum ada basis percakapan', /belum ada/i.test(rep.message));
  check('13.4 sesudah reload: tanpa angka karangan', !hasRpFigure(rep.message), rep.message.slice(0, 80));
}

/* ------------------------------------------------------------------ */
/* 14 — Universal-universal: slot ditimpa percakapan lain              */
/* ------------------------------------------------------------------ */
console.log('== 14 — Universal-universal antarpercakapan ==');
{
  resetState();
  executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor('buatkan rab gudang 500 m2', 'A', 'c1'));
  const gudang = getLastUniversalDraft('A');
  check('14.1 c1: draft gudang universal terbangun', gudang != null);
  // View mencatat draft tampil sebagai milik c1; revisi teraktivasi
  // mengganti slot dengan kandidat versi 2 (id sama) dan capture
  // view memperbarui entri c1 ke kandidat itu.
  if (gudang) {
    recordConversationDraft('c1', { kind: 'universal', draft: gudang }, 'A');
    const candidate = structuredClone(gudang);
    candidate.version = 2;
    setLastUniversalDraft(candidate, 'A');
    recordConversationDraft('c1', { kind: 'universal', draft: candidate }, 'A');
  }
  executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('buatkan rab rumah villa type 200 2 lantai', 'A', 'c2'));
  const villa = getLastUniversalDraft('A');
  check('14.2 c2: slot universal kini villa', villa != null && villa.title === 'Villa');
  const rep1 = repeatLastRab('ulang', 'A', 'c1');
  check(
    '14.3 c1 ulang: gudang versi 2 miliknya, bukan villa slot',
    gudang != null && rep1.message.includes(gudang.title) && rep1.message.includes('versi 2') && !rep1.message.includes('**Villa**'),
    rep1.message.slice(0, 120),
  );
  const rep2 = repeatLastRab('ulang', 'A', 'c2');
  check('14.4 c2 ulang: villa miliknya', rep2.message.includes('**Villa**'));
}

console.log(`\nchatRepeatUlang: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
