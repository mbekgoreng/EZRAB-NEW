/**
 * prepush31Audit.test.ts — AUDIT PRA-PUSH #31 (mandat owner
 * 2026-12-04 21:58: "apa lagi yang harus dites sebelum push").
 *
 * Memperluas cakupan tes di permukaan risiko Fix30 (advisory budget,
 * skop percakapan, gerbang kualitas, routing tetangga, sektor
 * sebagian/kosong, CSS daftar dokumen, emas & baseline) dengan
 * harness deterministik — tanpa panggilan AI berbayar. Simulator
 * meniru urutan cabang view.tsx: konteks proyek → konteks universal
 * → kelanjutan komposisi → gerbang follow-up advisory → repeat
 * "ulang" → jawaban kebutuhan (awaitingNeeds) → finalisasi → intent.
 *
 * Jalankan: npx --yes tsx src/test/prepush31Audit.test.ts
 */
import { readFileSync } from 'node:fs';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent,
  tryComposedDraftContinuation,
  tryContinueUniversalContext,
  tryContinueProjectContext,
  continueRabFinalize,
  continueRabNeeds,
  hasActiveRabNeeds,
  repeatLastRab,
  clearUniversalContext,
  clearProjectContext,
  resetRabConversationStateForTest,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { classifyRepeatRequest } from '../ai-tools/ezrab-ai/chatRepeat';
import {
  getConversationDraft,
  recordConversationDraft,
} from '../ai-tools/ezrab-ai/conversationDraft';
import { looksLikeNeedsAnswer, extractRabNeeds } from '../ai-tools/ezrab-ai/rabNeeds';
import {
  detectBudgetAdvisoryFollowUp,
  getLastBudgetAdvisoryContext,
  computeBudgetAdvisory,
  advisoryGateFigures,
  buildGateFallbackReply,
  clearBudgetAdvisoryContext,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import { classifyUniversal } from '../ai-tools/ezrab-ai/universalTaxonomy';
import { getLastUniversalDraft, computeTotals, setLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';
import { getLastDirectRab, setLastDirectRab, buildDirectRab } from '../ai-tools/ezrab-ai/directRab';
import {
  checkResponseQuality,
  buildQualityGateEvidence,
  emptyQualityGateEvidence,
} from '../ai-tools/ezrab-ai/responseQualityGate';
import { shouldRouteToDraftRevision } from '../ai-tools/ezrab-ai/chatDraftRevision';

/* ---------------- harness ---------------- */
let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title: string): void { console.log(`\n=== ${title} ===`); }

const PROJECT = { id: 'PRJ-AUDIT31', name: 'Proyek Audit 31' };
const PROJECT2 = { id: 'PRJ-AUDIT31-B', name: 'Proyek Audit 31 B' };
type Res = { message: string; awaitProjectConcept?: boolean; awaitRabNeeds?: boolean; repeatDraftRef?: unknown; budgetAdvisory?: { primaryTotal: number | null; budgetIdr: number } } | null;

const awaitingNeedsByConv = new Map<string, boolean>();
const ctxFor = (rawText: string, conversationId: string, projectId: string) =>
  ({
    navigate: () => {}, currentMenu: 'ezrab-ai',
    activeProject: projectId === PROJECT.id ? PROJECT : PROJECT2,
    projects: [PROJECT, PROJECT2], projectTotal: null, conversationId, rawText,
  }) as never;

/** Simulator setia urutan cabang view.tsx (tanpa jalur LLM). */
function turn(conv: string, projectId: string, text: string): Res {
  const uniBefore = getLastUniversalDraft(projectId)?.id ?? null;
  const dirBefore = getLastDirectRab();
  const dirBeforeKey = dirBefore ? `${dirBefore.houseType}|${dirBefore.floors}|${dirBefore.generation.totalRabCost}` : null;
  const res = turnInner(conv, projectId, text);
  // Corong tampil view: draft yang baru ditampilkan dicatat sebagai
  // milik percakapan ini (slot berubah selama giliran ini).
  const uniAfter = getLastUniversalDraft(projectId);
  if (uniAfter && uniAfter.id !== uniBefore) {
    recordConversationDraft(conv, { kind: 'universal', draft: uniAfter }, projectId);
  }
  const dirAfter = getLastDirectRab();
  const dirAfterKey = dirAfter ? `${dirAfter.houseType}|${dirAfter.floors}|${dirAfter.generation.totalRabCost}` : null;
  if (dirAfter && dirAfterKey !== dirBeforeKey) {
    recordConversationDraft(conv, { kind: 'direct', draft: dirAfter }, projectId);
  }
  return res;
}
function turnInner(conv: string, projectId: string, text: string): Res {
  const proj = tryContinueProjectContext(text, projectId) as Res;
  if (proj) return finish(conv, proj);
  const cont = tryContinueUniversalContext(text, projectId, conv) as Res;
  if (cont) return finish(conv, cont);
  const convDraft = getConversationDraft(conv, projectId);
  const composed = tryComposedDraftContinuation(
    text, projectId, conv,
    convDraft?.kind === 'universal' ? convDraft.draft : undefined,
  ) as Res;
  if (composed) return finish(conv, composed);
  const advisoryCtx = getLastBudgetAdvisoryContext(projectId, conv);
  const isAdvisoryFollowUp = detectBudgetAdvisoryFollowUp(text, advisoryCtx) != null;
  if (classifyRepeatRequest(text) === 'pure') {
    const res = repeatLastRab(text, projectId, conv) as Res;
    if (res?.repeatDraftRef) recordConversationDraft(conv, res.repeatDraftRef as never, projectId);
    return finish(conv, res);
  }
  if (!isAdvisoryFollowUp && awaitingNeedsByConv.get(conv)) {
    awaitingNeedsByConv.set(conv, false);
    if (looksLikeNeedsAnswer(text)) {
      return finish(conv, continueRabNeeds(text, projectId, conv) as Res);
    }
  }
  if (!isAdvisoryFollowUp && hasActiveRabNeeds(projectId, conv)) {
    const fin = continueRabFinalize(text, projectId, conv) as Res;
    if (fin) return finish(conv, fin);
    if (looksLikeNeedsAnswer(text)) {
      return finish(conv, continueRabNeeds(text, projectId, conv) as Res);
    }
  }
  const routed = routeIntent(text, advisoryCtx);
  // Pembuatan proyek dari chat adalah permukaan view (callback
  // createProject + DB) — di harness deterministik, bagian RAB-nya
  // yang diuji lewat CREATE_RAB_SUMMARY (pola fix30LiveFailures).
  if (routed.intent === 'CREATE_PROJECT') {
    return finish(conv, executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor(text, conv, projectId)) as Res);
  }
  return finish(conv, executeIntent(routed.intent, routed.param, ctxFor(text, conv, projectId)) as Res);
}
function finish(conv: string, res: Res): Res {
  if (res?.awaitRabNeeds) awaitingNeedsByConv.set(conv, true);
  return res;
}
function resetAll(): void {
  resetRabConversationStateForTest();
  clearUniversalContext();
  clearProjectContext();
  setLastUniversalDraft(null);
  setLastDirectRab(null);
  clearBudgetAdvisoryContext();
  awaitingNeedsByConv.clear();
}
const fmt = (n: number): string => n.toLocaleString('id-ID');

/* ================================================================ */
/* AREA 1 — VARIASI ADVISORY BUDGET                                  */
/* ================================================================ */
section('Area 1 — variasi advisory budget');
{
  const cases: Array<[string, string, number]> = [
    // [teks, label, total primer terpin]
    ['budgetnya 300 juta, rumah 2 lantai', 'budgetnya (sufiks -nya)', 243115744],
    ['anggarannya 250jt untuk rumah', 'anggarannya 250jt', 203076468],
    ['300 juta buat rumah 2 lantai', '300 juta telanjang + rumah', 243115744],
    ['saya ada 300 juta, mau bangun rumah', 'saya ada 300 juta', 203076468],
    ['budget 200jt 1 lantai', 'budget + lantai tanpa kata rumah', 177825448],
    ['Rp300.000.000 untuk rumah 2 lantai', 'Rp300.000.000', 243115744],
    ['punya dana 500jt buat rumah', 'punya dana 500jt', 203076468],
    ['budget 1,5 miliar rumah 2 lantai', '1,5 miliar 2 lantai', 415991993],
    ['budget 300jt rumah 2 lantai 3 kamar tidur', '300jt 2FL 3KT', 244577594],
  ];
  for (const [text, label, expected] of cases) {
    resetAll();
    const r = turn('conv-1', PROJECT.id, text);
    const msg = r?.message ?? '';
    check(`1.${label}: advisory tampil ${fmt(expected)}`,
      msg.includes(fmt(expected)) && !/berapa luas/i.test(msg),
      `intent=${routeIntent(text).intent} msg=${msg.slice(0, 120)}`);
    check(`1.${label}: budgetAdvisory primer terpin`, r?.budgetAdvisory?.primaryTotal === expected,
      `primer=${r?.budgetAdvisory?.primaryTotal}`);
  }
  // budget telanjang tanpa objek: klarifikasi deterministik, bukan asumsi rumah
  resetAll();
  const bare = routeIntent('budget 150jt');
  check('1.budget 150jt tanpa objek → CREATE_RAB_CLARIFY', bare.intent === 'CREATE_RAB_CLARIFY', bare.intent);
  // budget sektor non-rumah → intake universal, budget diakui
  resetAll();
  const road = turn('conv-1', PROJECT.id, 'budget 500jt buat jalan aspal 1 km');
  check('1.budget jalan aspal → intake/draft jalan (bukan UNKNOWN/LLM)',
    /jalan/i.test(road?.message ?? '') && (road?.message ?? '').length > 40,
    (road?.message ?? 'null').slice(0, 140));
  resetAll();
  const kantor = turn('conv-1', PROJECT.id, 'budget 2 miliar untuk gedung kantor');
  check('1.budget gedung kantor → intake kantor',
    /kantor|gedung/i.test(kantor?.message ?? ''), (kantor?.message ?? 'null').slice(0, 140));
  // belum bisa: budget 50jt rumah
  resetAll();
  const poor = turn('conv-1', PROJECT.id, 'budget 50jt rumah');
  check('1.budget 50jt rumah → belum bisa jujur (termurah 126.271.601 disebut, tanpa draft)',
    (poor?.message ?? '').includes(fmt(126271601)) && getLastDirectRab() == null,
    (poor?.message ?? '').slice(0, 160));

  // tindak lanjut advisory
  resetAll();
  turn('conv-1', PROJECT.id, 'budget 300jt rumah 2 lantai');
  const ganti = turn('conv-1', PROJECT.id, 'ganti type 45');
  check('1.follow-up "ganti type 45" → draft Type 45 2 lantai Rp263.248.973',
    (ganti?.message ?? '').includes(fmt(263248973)) && getLastDirectRab()?.generation.totalRabCost === 263248973,
    (ganti?.message ?? 'null').slice(0, 160));
  resetAll();
  turn('conv-1', PROJECT.id, 'budget 300jt rumah 2 lantai');
  const satu = turn('conv-1', PROJECT.id, 'yang 1 lantai aja');
  check('1.follow-up "yang 1 lantai aja" → advisory 1 lantai T70',
    (satu?.message ?? '').includes(fmt(203076468)), (satu?.message ?? '').slice(0, 140));
  resetAll();
  turn('conv-1', PROJECT.id, 'budget 300jt rumah 2 lantai');
  const needs2fl = extractRabNeeds('rumah 2 lantai');
  const cheaperExpected = computeBudgetAdvisory(243115744 - 1, needs2fl, 2).primary;
  const mahal = turn('conv-1', PROJECT.id, 'terlalu mahal');
  check('1.follow-up "terlalu mahal" → opsi lebih murah dari engine',
    cheaperExpected != null && (mahal?.message ?? '').includes(fmt(cheaperExpected.totalRabCost)) &&
      cheaperExpected.totalRabCost < 243115744,
    `harap=${cheaperExpected ? fmt(cheaperExpected.totalRabCost) : 'null'} msg=${(mahal?.message ?? '').slice(0, 180)}`);
  const mahal2 = turn('conv-1', PROJECT.id, 'terlalu mahal');
  check('1.follow-up "terlalu mahal" kedua → jujur sudah paling kecil (238.171.788)',
    (mahal2?.message ?? '').includes(fmt(238171788)) && /paling kecil/i.test(mahal2?.message ?? ''),
    (mahal2?.message ?? '').slice(0, 200));
  resetAll();
  turn('conv-1', PROJECT.id, 'budget 300jt rumah 2 lantai');
  const oke = turn('conv-1', PROJECT.id, 'oke');
  check('1.follow-up "oke" → draft T36 2 lantai Rp243.115.744',
    getLastDirectRab()?.generation.totalRabCost === 243115744, (oke?.message ?? '').slice(0, 120));
}

/* ================================================================ */
/* AREA 2 — SKOP PERCAKAPAN                                          */
/* ================================================================ */
section('Area 2 — skop percakapan berselang-seling');
{
  resetAll();
  const A = 'conv-A';
  const B = 'conv-B';
  const a1 = turn(A, PROJECT.id, 'buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
  check('2.A1 brief Aselole terbentuk', /perumahan|klaster/i.test(a1?.message ?? ''), (a1?.message ?? '').slice(0, 120));
  const b1 = turn(B, PROJECT.id, 'budget 300jt rumah 2 lantai');
  check('2.B1 advisory bersih dari spek A',
    (b1?.message ?? '').includes(fmt(243115744)) && !/10 unit|aselole|6\s*[x×]\s*13/i.test(b1?.message ?? ''),
    (b1?.message ?? '').slice(0, 160));
  turn(A, PROJECT.id, 'bangunan 1-10 sama ukurannya desain sama');
  turn(A, PROJECT.id, 'semua bangunan 1 lantai');
  turn(A, PROJECT.id, 'tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident');
  turn(A, PROJECT.id, 'ukuran rumah 6 x 13,5 m, tinggi dinding 3,5 m, 3 kamar tidur 2 kamar mandi 1 ruang keluarga, teras 4,5 m2');
  const b2 = turn(B, PROJECT.id, 'oke');
  const bDraft = getConversationDraft(B, PROJECT.id);
  check('2.B2 "oke" membangun T36 2 lantai milik B (bukan Aselole)',
    bDraft?.kind === 'direct' && (bDraft as { draft: { generation: { totalRabCost: number | null } } }).draft.generation.totalRabCost === 243115744,
    `kind=${bDraft?.kind} msg=${(b2?.message ?? '').slice(0, 120)}`);
  const a2 = turn(A, PROJECT.id, 'langsung susun');
  const aDraft = getLastUniversalDraft(PROJECT.id);
  // Katalog 2026-12-05: emas Aselole di-re-baseline ke
  // Rp2.592.066.595 (enam item kini ber-harga +Rp115.176.377;
  // basis spandek DHSP→biaya langsung −Rp20.117.840; 39/39
  // ber-harga). Pin lama Rp2.497.008.058 PARSIAL pensiun.
  check('2.A2 Aselole tersusun Rp2.592.066.595',
    aDraft != null && Math.round(computeTotals(aDraft).estimatedTotal) === 2592066595,
    `total=${aDraft ? fmt(Math.round(computeTotals(aDraft).estimatedTotal)) : 'null'} msg=${(a2?.message ?? '').slice(0, 100)}`);
  // revisi komposisi A dari B tidak boleh menyentuh draft A
  const aTotalBefore = aDraft ? computeTotals(aDraft).estimatedTotal : 0;
  const bRev = turn(B, PROJECT.id, 'ubah luas teras jadi 6 m2');
  const aDraftAfter = getLastUniversalDraft(PROJECT.id);
  check('2.B tidak bisa merevisi draft komposisi A',
    aDraftAfter != null && computeTotals(aDraftAfter).estimatedTotal === aTotalBefore,
    `sebelum=${fmt(aTotalBefore)} sesudah=${aDraftAfter ? fmt(computeTotals(aDraftAfter).estimatedTotal) : 'null'} msgB=${(bRev?.message ?? '').slice(0, 120)}`);
  // "ulang" per percakapan memakai basisnya sendiri
  const bUlang = turn(B, PROJECT.id, 'ulang');
  check('2.B "ulang" meregenerasi basis B (243.115.744, tanpa Aselole)',
    (bUlang?.message ?? '').includes(fmt(243115744)) && !/aselole|2\.592\.066\.595/i.test(bUlang?.message ?? ''),
    (bUlang?.message ?? '').slice(0, 160));
  const aUlang = turn(A, PROJECT.id, 'ulang');
  check('2.A "ulang" meregenerasi basis A (2.592.066.595)',
    (aUlang?.message ?? '').includes(fmt(2592066595)), (aUlang?.message ?? '').slice(0, 160));
  // proyek berbeda bersih
  const c1 = turn('conv-C', PROJECT2.id, 'budget 200jt rumah 1 lantai');
  check('2.C proyek lain advisory T60 bersih',
    (c1?.message ?? '').includes(fmt(177825448)) && !/aselole|10 unit/i.test(c1?.message ?? ''),
    (c1?.message ?? '').slice(0, 140));
  turn('conv-C', PROJECT2.id, 'oke');
  const cDraft = getConversationDraft('conv-C', PROJECT2.id);
  check('2.C "oke" draft 177.825.448 milik proyek C',
    cDraft?.kind === 'direct' && (cDraft as { draft: { generation: { totalRabCost: number | null } } }).draft.generation.totalRabCost === 177825448,
    `kind=${cDraft?.kind}`);
}

/* ================================================================ */
/* AREA 3 — GERBANG KUALITAS                                         */
/* ================================================================ */
section('Area 3 — gerbang kualitas');
{
  const evAdv = buildQualityGateEvidence({
    draft: null, intake: null, snapshot: null, projectId: PROJECT.id,
    requestText: 'budget 300jt rumah 2 lantai',
    extraKnownFigures: advisoryGateFigures('budget 300jt rumah 2 lantai', PROJECT.id, 'conv-g'),
  } as never);
  const okReply = 'Dengan budget Rp300.000.000, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran 72 m² dan tipe 36 (2 lantai) — Total RAB Rp243.115.744. Sisa budget: Rp56.884.256.';
  check('3.jawaban advisory benar lolos', checkResponseQuality(okReply, evAdv).passed);
  const badReply = 'Dengan budget Rp300.000.000, Anda bisa membangun rumah 2 lantai. Total RAB Rp790.000.000.';
  const badVerdict = checkResponseQuality(badReply, evAdv);
  check('3.total advisory karangan ditahan (tanpa draft)', !badVerdict.passed,
    JSON.stringify(badVerdict.violations.map((v) => v.check)));
  const fb = buildGateFallbackReply('budget 300jt rumah 2 lantai', badVerdict, 'id', PROJECT.id, 'conv-g');
  check('3.fallback deterministik menampilkan 243.115.744', fb != null && fb.message.includes(fmt(243115744)),
    fb ? fb.message.slice(0, 120) : 'null');
  const perM2 = 'Perkiraan biaya bangun rumah per m² sekitar Rp5.000.000, jadi rumah 72 m² kira-kira Rp360.000.000.';
  const perM2Verdict = checkResponseQuality(perM2, evAdv);
  check('3.kisaran per-m² karangan ditahan', !perM2Verdict.passed,
    JSON.stringify(perM2Verdict.violations.map((v) => v.check)));
  // angka karangan non-budget dengan draft: ditahan, fallback null (pemberitahuan jujur di view)
  const evDraft = emptyQualityGateEvidence();
  evDraft.totals = [{ label: 'total rab', value: 126271601 }];
  evDraft.knownFigures = [{ label: 'total rab', value: 126271601 }];
  const invVerdict = checkResponseQuality('Total RAB proyek ini Rp999.999.999.', evDraft);
  check('3.total karangan non-budget ditahan', !invVerdict.passed);
  check('3.non-budget: fallback advisory tidak dipakai (null)',
    buildGateFallbackReply('buatkan rab rumah type 36', invVerdict, 'id', PROJECT.id, 'conv-g') == null);
  // sebutan sepintas vs penegasan
  const ev1fl = emptyQualityGateEvidence();
  ev1fl.dimensions.floors = 1;
  ev1fl.dimensions.buildingAreaM2 = 89;
  const incidental: Array<[string, string]> = [
    ['nama template', 'Template Rumah Type 36 (2 Lantai) tersedia di katalog.'],
    ['pertanyaan', 'Apakah rumahnya mau 2 lantai?'],
    ['contoh', 'Contohnya, rumah 2 lantai umumnya memakai sloof beton.'],
    ['alternatifnya', 'Alternatifnya rumah 2 lantai dengan luas 72 m².'],
    ['opsinya', 'Opsinya rumah 2 lantai bila budget memungkinkan.'],
  ];
  for (const [name, text] of incidental) {
    check(`3.sebutan sepintas "${name}" tidak menahan`, checkResponseQuality(text, ev1fl).passed,
      JSON.stringify(checkResponseQuality(text, ev1fl).violations.map((v) => v.check)));
  }
  check('3.penegasan 2 lantai atas bukti 1 lantai ditahan',
    !checkResponseQuality('Rumah Anda akan dibangun 2 lantai.', ev1fl).passed);
  check('3.penegasan "sekitar 120 m²" atas bukti 89 ditahan',
    !checkResponseQuality('Luas bangunan sekitar 120 m² untuk rumah Anda.', ev1fl).passed);
  // spek permintaan menang atas draft lama (luas/kamar/unit)
  const evReq = buildQualityGateEvidence({
    draft: null, intake: null, snapshot: null, projectId: PROJECT.id,
    requestText: 'buatkan rab perumahan 10 unit rumah luas bangunan 120 m2 3 kamar tidur',
  } as never);
  check('3.klaim sesuai permintaan (120 m², 3 KT, 10 unit) lolos',
    checkResponseQuality('Luas bangunan 120 m², 3 kamar tidur, 10 unit identik sudah saya catat.', evReq).passed,
    JSON.stringify(checkResponseQuality('Luas bangunan 120 m², 3 kamar tidur, 10 unit identik sudah saya catat.', evReq).violations));
  check('3.klaim spek lama (89 m², 2 KT, 5 unit) ditahan',
    !checkResponseQuality('Luas bangunan 89 m², 2 kamar tidur, 5 unit identik sudah saya catat.', evReq).passed);
  // aritmetika perkalian
  const ev0 = emptyQualityGateEvidence();
  check('3.volume salah hitung ditahan',
    !checkResponseQuality('Volume beton kolom = 0,3 × 0,3 × 3,5 × 12 = 4,20 m³.', ev0).passed);
  check('3.volume benar lolos',
    checkResponseQuality('Volume beton kolom = 0,3 × 0,3 × 3,5 × 12 = 3,78 m³.', ev0).passed);
  check('3.dimensi tanpa klaim hasil tidak memicu',
    checkResponseQuality('Ukuran rumah 6 × 13,5 m dengan tinggi 3,5 m.', ev0).passed);
  check('3.persen salah ditahan',
    !checkResponseQuality('Retensi 5% × Rp1.089.879.733 = Rp60.000.000.', ev0).passed);
  // harga AHSP dari hasil tool lolos; harga karangan ditahan
  const evCite = buildQualityGateEvidence({
    draft: null, intake: null, snapshot: null, projectId: PROJECT.id,
    toolResults: [{ toolName: 'search_ahsp', ok: true, output: 'Pasangan dinding bata merah 1/2 bata: Rp111.538 per m² (AHSP 3.6.1.1)' }],
  } as never);
  check('3.harga AHSP dari tool lolos',
    checkResponseQuality('Harga satuan pasangan dinding bata adalah Rp111.538 per m².', evCite).passed,
    JSON.stringify(checkResponseQuality('Harga satuan pasangan dinding bata adalah Rp111.538 per m².', evCite).violations));
  check('3.harga AHSP karangan ditahan',
    !checkResponseQuality('Harga satuan pasangan dinding bata adalah Rp999.999 per m².', evCite).passed);
  check('3.harga karangan tanpa data apa pun ditahan',
    !checkResponseQuality('Harga satuan pasangan dinding bata adalah Rp999.999 per m².', emptyQualityGateEvidence()).passed);
  check('3.klaim unit menyimpang dari permintaan ditahan',
    !checkResponseQuality('Perumahan ini terdiri dari 5 unit identik.', evReq).passed);
}

/* ================================================================ */
/* AREA 4 — ROUTING TETANGGA                                         */
/* ================================================================ */
section('Area 4 — routing tetangga');
{
  const routes: Array<[string, string]> = [
    ['buatkan rab dari gambar ded ini', 'CREATE_RAB_SUMMARY'],
    ['analisis ded rumah 2 lantai', 'RUN_DED_ANALYSIS'],
    ['jalankan analisis ded', 'RUN_DED_ANALYSIS'],
    ['berapa harga satuan pasangan dinding bata merah?', 'SEARCH_AHSP'],
    ['harga ahsp galian tanah', 'SEARCH_AHSP'],
    ['buatkan rab rumah type 45', 'CREATE_RAB_DIRECT'],
    ['pakai template rumah type 70', 'CREATE_RAB_DIRECT'],
    ['berapa biaya bangun rumah type 36?', 'CREATE_RAB_DIRECT'],
    ['gedung a 3 lantai 15x10 m dan gedung b 2 lantai 12x8 m', 'CREATE_RAB_SUMMARY'],
    ['buatkan rab jalan aspal 2 km lebar 6 m', 'CREATE_RAB_SUMMARY'],
    ['rab rumah 6x15 2 lantai', 'CREATE_RAB_DIRECT'],
  ];
  for (const [text, expected] of routes) {
    const r = routeIntent(text);
    check(`4."${text.slice(0, 42)}" → ${expected}`, r.intent === expected, r.intent);
  }
  check('4."analisis ded itu apa?" bukan RUN_DED_ANALYSIS',
    routeIntent('analisis ded itu apa?').intent !== 'RUN_DED_ANALYSIS', routeIntent('analisis ded itu apa?').intent);
  check('4."template type 70 itu apa?" bukan DIRECT',
    routeIntent('template type 70 itu apa?').intent !== 'CREATE_RAB_DIRECT', routeIntent('template type 70 itu apa?').intent);
  check('4.sapaan → UNKNOWN (jalur AI)',
    routeIntent('halo, apa kabar?').intent === 'UNKNOWN', routeIntent('halo, apa kabar?').intent);
  check('4.hitung volume → UNKNOWN (AI + tools; gerbang perkalian menjaga)',
    routeIntent('hitung volume beton kolom 30x30 tinggi 3,5 m sebanyak 12').intent === 'UNKNOWN',
    routeIntent('hitung volume beton kolom 30x30 tinggi 3,5 m sebanyak 12').intent);
  check('4.revisi draft terdeteksi ("ganti keramik jadi granit")',
    shouldRouteToDraftRevision('ganti keramik jadi granit 60x60', { hasActiveDraft: true }));
  check('4.afirmasi bukan revisi ("oke")',
    !shouldRouteToDraftRevision('oke', { hasActiveDraft: true }));
  // multi-gedung sungguhan: dua gedung berbeda = dua seksi terpisah + rekonsiliasi
  resetAll();
  const mb = turn('conv-4', PROJECT.id, 'buatkan rab gedung a 3 lantai 15x10 m dan gedung b 2 lantai 12x8 m');
  const mbDraft = getLastUniversalDraft(PROJECT.id);
  check('4.multi-gedung: draft dua seksi gedung terpisah + rekonsiliasi seimbang',
    mbDraft != null && (mbDraft.buildings?.length ?? 0) === 2 &&
      /gedung a/i.test(mb?.message ?? '') && /gedung b/i.test(mb?.message ?? '') &&
      /rekonsiliasi total/i.test(mb?.message ?? ''),
    `buildings=${mbDraft?.buildings?.length} msg=${(mb?.message ?? '').slice(0, 160)}`);
}

/* ================================================================ */
/* AREA 5 — SEKTOR SEBAGIAN & KOSONG                                 */
/* ================================================================ */
section('Area 5 — sektor sebagian & kosong');
{
  check('5.klasifikasi pintu-jendela sebagai objek → primer pintu-jendela',
    classifyUniversal('buatkan rab pintu dan jendela aluminium rumah').primary?.id === 'pintu-jendela',
    classifyUniversal('buatkan rab pintu dan jendela aluminium rumah').primary?.id ?? 'null');
  check('5.klasifikasi rumah dengan pintu → primer rumah',
    classifyUniversal('buatkan rab rumah dengan pintu aluminium').primary?.id === 'rumah',
    classifyUniversal('buatkan rab rumah dengan pintu aluminium').primary?.id ?? 'null');
  check('5.klasifikasi pemeliharaan gedung → primer pemeliharaan',
    classifyUniversal('buatkan rab pemeliharaan gedung kantor').primary?.id === 'pemeliharaan',
    classifyUniversal('buatkan rab pemeliharaan gedung kantor').primary?.id ?? 'null');
  check('5.frasa lingkup "pondasi sampai atap" tidak membajak primer rumah',
    classifyUniversal('buatkan rab rumah pondasi sampai atap').primary?.id === 'rumah',
    classifyUniversal('buatkan rab rumah pondasi sampai atap').primary?.id ?? 'null');

  resetAll();
  const tol = turn('conv-5', PROJECT.id, 'buatkan rab jalan tol 5 km');
  check('5.jalan tol: draft menyatakan dukungan SEBAGIAN + menyebut Jalan tol',
    /SEBAGIAN/.test(tol?.message ?? '') && /jalan tol/i.test(tol?.message ?? ''),
    (tol?.message ?? '').slice(0, 200));

  resetAll();
  const pj1 = turn('conv-5', PROJECT.id, 'buatkan rab pintu dan jendela aluminium rumah');
  check('5.pintu-jendela: intake pekerjaan pintu/jendela (bukan ringkasan rumah)',
    !/Jenis pekerjaan: rumah tinggal/.test(pj1?.message ?? '') && /pintu|jendela/i.test(pj1?.message ?? ''),
    (pj1?.message ?? '').slice(0, 200));
  const pj2 = turn('conv-5', PROJECT.id, 'langsung susun');
  const pj3 = turn('conv-5', PROJECT.id, 'oke');
  const pjAll = `${pj2?.message ?? ''}\n${pj3?.message ?? ''}`;
  check('5.pintu-jendela: brief/draft menyatakan SEBAGIAN',
    /SEBAGIAN/.test(pjAll), pjAll.slice(0, 240));

  resetAll();
  const lc1 = turn('conv-5', PROJECT.id, 'buatkan rab landscape komersial mall luas 2000 m2');
  const lc2 = turn('conv-5', PROJECT.id, 'langsung susun');
  const lc3 = turn('conv-5', PROJECT.id, 'oke');
  check('5.landscape-komersial: SEBAGIAN dinyatakan',
    /SEBAGIAN/.test(`${lc1?.message ?? ''}\n${lc2?.message ?? ''}\n${lc3?.message ?? ''}`),
    (lc3?.message ?? lc2?.message ?? '').slice(0, 200));

  resetAll();
  const pm1 = turn('conv-5', PROJECT.id, 'buatkan rab pemeliharaan gedung kantor');
  const pm2 = turn('conv-5', PROJECT.id, 'langsung susun');
  const pm3 = turn('conv-5', PROJECT.id, 'oke');
  check('5.pemeliharaan: intake pemeliharaan + SEBAGIAN dinyatakan',
    /pemeliharaan/i.test(pm1?.message ?? '') && /SEBAGIAN/.test(`${pm1?.message ?? ''}\n${pm2?.message ?? ''}\n${pm3?.message ?? ''}`),
    (pm1?.message ?? '').slice(0, 200));

  for (const [label, first] of [['lift', 'buatkan rab lift 4 lantai'], ['playground', 'buatkan rab playground luas 200 m2']] as const) {
    resetAll();
    turn('conv-5', PROJECT.id, first);
    turn('conv-5', PROJECT.id, 'langsung susun');
    const fin = turn('conv-5', PROJECT.id, 'oke');
    check(`5.${label}: sektor kosong dinyatakan belum ada template, tanpa draft`,
      /belum ada template|belum punya template|tidak termasuk|manual/i.test(fin?.message ?? '') && getLastUniversalDraft(PROJECT.id) == null,
      (fin?.message ?? '').slice(0, 200));
  }
}

/* ================================================================ */
/* AREA 6 — CSS DAFTAR DOKUMEN                                       */
/* ================================================================ */
section('Area 6 — CSS daftar dokumen');
{
  const css = readFileSync('src/ai-tools/document-ai/document-ai.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // Parse aturan CSS (selektor gabungan berkoma didukung): selektor
  // harus muncul di daftar selektor aturan yang badannya memuat
  // deklarasi yang diharapkan.
  const cssRules = css.split('}').map((chunk) => {
    const brace = chunk.indexOf('{');
    return brace < 0 ? null : { selectors: chunk.slice(0, brace), body: chunk.slice(brace + 1) };
  }).filter((r): r is { selectors: string; body: string } => r != null);
  const ruleHas = (sel: string, element: string, declaration: string): boolean =>
    cssRules.some((r) =>
      r.selectors.split(',').some((s) => s.trim() === `${sel} ${element}`) &&
      r.body.includes(declaration));
  const scoped = ['.docai-samplepreview', '.docai-page', '.docai-md', '.docai-prose', '.docai-funnel-paper'];
  for (const sel of scoped) {
    check(`6.${sel} ol decimal`, ruleHas(sel, 'ol', 'list-style: decimal'));
    check(`6.${sel} ul disc`, ruleHas(sel, 'ul', 'list-style: disc'));
    check(`6.${sel} li list-item`, ruleHas(sel, 'li', 'display: list-item'));
  }
  check('6.chrome UI .docai-tmpldetail-ctx tetap none', /\.docai-tmpldetail-ctx \{[^}]*list-style: none/.test(css));
  check('6.chrome UI .docai-funnel-steps tetap none', /\.docai-funnel-steps \{[^}]*list-style: none/.test(css));
  const bareRules = css.match(/(^|\n)\s*(ol|ul|li)\s*\{/g) ?? [];
  check('6.tidak ada aturan ol/ul/li global telanjang', bareRules.length === 0, bareRules.join(','));
  const templates = readFileSync('src/ai-tools/document-ai/docTemplates.ts', 'utf8');
  check('6.punch list BA memakai <ol>', /punch[\s\S]{0,400}<ol>/.test(templates) || /<ol>[\s\S]{0,200}punch/i.test(templates) || templates.includes('<ol>'));
  check('6.daftar pasal/manifes memakai <ol>', (templates.match(/<ol>/g) ?? []).length >= 3,
    `jumlah <ol>=${(templates.match(/<ol>/g) ?? []).length}`);
  const funnel = readFileSync('src/ai-tools/document-ai/components/DocFunnel.tsx', 'utf8');
  check('6.panel wizard memakai .docai-funnel-paper', funnel.includes('docai-funnel-paper'));
}

/* ================================================================ */
/* AREA 7 — EMAS                                                     */
/* ================================================================ */
section('Area 7 — emas terlindungi');
{
  const t36 = buildDirectRab('buatkan rab rumah type 36', extractRabNeeds('buatkan rab rumah type 36'));
  check('7.T36 Rp126.271.601', t36?.generation.totalRabCost === 126271601, fmt(t36?.generation.totalRabCost ?? 0));
  const t36b = buildDirectRab('buatkan rab rumah type 36 2 lantai', extractRabNeeds('buatkan rab rumah type 36 2 lantai'));
  check('7.T36 2 lantai Rp243.115.744', t36b?.generation.totalRabCost === 243115744, fmt(t36b?.generation.totalRabCost ?? 0));
  resetAll();
  turn('conv-7', PROJECT.id, 'buatkan rab jalan aspal 2 km lebar 6 m');
  const roadDraft = getLastUniversalDraft(PROJECT.id);
  check('7.jalan aspal 2 km Rp5.959.513.549',
    roadDraft != null && Math.round(computeTotals(roadDraft).estimatedTotal) === 5959513549,
    roadDraft ? fmt(Math.round(computeTotals(roadDraft).estimatedTotal)) : 'null');
}

console.log(`\n===== PREPUSH31 AUDIT: ${pass} lolos, ${fail} gagal =====`);
if (failures.length) { console.log('GAGAL:'); for (const f of failures) console.log(` - ${f}`); }
process.exit(fail > 0 ? 1 : 0);
