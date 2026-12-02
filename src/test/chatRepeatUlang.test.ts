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
} from '../ai-tools/ezrab-ai/actionRegistry';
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
  setLastRabNeeds(null);
  setLastDirectRab(null);
  setLastUniversalDraft(null);
  setLastRabIntentSpec(null);
  clearPendingRabChoice();
}

const ctxFor = (rawText: string, projectId: string | null = null) =>
  ({
    navigate: () => {},
    currentMenu: 'ezrab-ai',
    activeProject: projectId ? { id: projectId, name: `Proyek ${projectId}` } : null,
    projects: [],
    projectTotal: null,
    rawText,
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

console.log(`\nchatRepeatUlang: ${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
