/**
 * Test revisi draft RAB chat yang dikerjakan AI (2026-11-29).
 * Kasus villa: "kolam renang jadi 40m2 aja, ganti item yang super murah
 * menurutmu, yang mahal turunkan kualitas tapi terbaik" — sebelumnya
 * macet "saya cek dulu draft" karena tidak ada jalur revisi (pesan
 * ditelan continueRabNeeds).
 * Dijalankan via tsx (pola tes rumah repo) — BUKAN vitest-native.
 */
import {
  looksLikeDraftRevisionRequest,
  shouldRouteToDraftRevision,
  buildDraftRevisionPrompt,
  parseDraftRevisionPlan,
  applyDraftRevisionPlan,
  formatDraftRevisionMessage,
  draftRevisionNoDraftMessage,
  draftRevisionFallbackMessage,
  isRevisionStallText,
  revisionReplyPassesGate,
  extractRevisionProse,
  isUsableRevisionProse,
  type DraftRevisionPlan,
} from '../ai-tools/ezrab-ai/chatDraftRevision';
import { extractRabNeeds } from '../ai-tools/ezrab-ai/rabNeeds';
import { formatDirectRabMessage, type DirectRabResult } from '../ai-tools/ezrab-ai/directRab';
import { mapDirectRabPushItems } from '../ai-tools/ezrab-ai/directRabPush';
import type {
  TemplateGenerationResult,
  GeneratedWorkItemResult,
  WorkItemCategoryGroup,
  TemplateAssumption,
} from '../data/buildingTemplates/schema/types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}`);
  }
}

const STALL_RE = /cek dulu|saya cek|akan saya cek|let me check/i;

/* ------------------------------------------------------------------ */
/* Fixture: draft RAB villa (literal — item seperti hasil engine)      */
/* ------------------------------------------------------------------ */

function wi(
  workItemId: string,
  wbsCode: string,
  name: string,
  category: WorkItemCategoryGroup,
  unit: string,
  quantity: number,
  unitPrice: number,
): GeneratedWorkItemResult {
  return {
    workItemId,
    wbsCode,
    name,
    category,
    unit,
    quantity,
    unitPrice,
    totalPrice: Math.round(quantity * unitPrice),
    formula: 'volume × harga satuan',
    formulaInputs: {},
    assumptionsUsed: [],
    status: 'calculated',
    confidence: 1,
    requiresReview: false,
    warnings: [],
    errors: [],
    calculationTrace: [],
  };
}

const calcItems = [
  { name: 'Kolam renang', volume: 500, unit: 'm2', unitPrice: 850000, totalPrice: 425000000, category: '17_PEKERJAAN_LUAR', wbsCode: '17.01' },
  { name: 'Beton K-250', volume: 120, unit: 'm3', unitPrice: 1250000, totalPrice: 150000000, category: '04_STRUKTUR_BETON', wbsCode: '04.01' },
  { name: 'Dinding bata merah', volume: 800, unit: 'm2', unitPrice: 185000, totalPrice: 148000000, category: '05_DINDING', wbsCode: '05.01' },
  { name: 'Granit impor', volume: 250, unit: 'm2', unitPrice: 950000, totalPrice: 237500000, category: '07_LANTAI', wbsCode: '07.01' },
  { name: 'Keramik lantai 60×60', volume: 300, unit: 'm2', unitPrice: 175000, totalPrice: 52500000, category: '07_LANTAI', wbsCode: '07.02' },
  { name: 'Pekerjaan atap genteng', volume: 350, unit: 'm2', unitPrice: 0, totalPrice: 0, category: '09_ATAP', wbsCode: '09.01', priceStatus: 'PRICE_UNAVAILABLE' as const },
];

const workItems: GeneratedWorkItemResult[] = [
  wi('wi-1', '17.01', 'Kolam renang', '17_PEKERJAAN_LUAR', 'm2', 500, 850000),
  wi('wi-2', '04.01', 'Beton K-250', '04_STRUKTUR_BETON', 'm3', 120, 1250000),
  wi('wi-3', '05.01', 'Dinding bata merah', '05_DINDING', 'm2', 800, 185000),
  wi('wi-4', '07.01', 'Granit impor', '07_LANTAI', 'm2', 250, 950000),
  wi('wi-5', '07.02', 'Keramik lantai 60×60', '07_LANTAI', 'm2', 300, 175000),
  wi('wi-6', '09.01', 'Pekerjaan atap genteng', '09_ATAP', 'm2', 350, 0),
];

const generation: TemplateGenerationResult = {
  templateId: 'villa-2-lantai',
  templateCode: 'VILLA-2L',
  templateName: 'Villa 2 Lantai',
  category: 'villa',
  projectType: 'villa',
  location: 'DKI Jakarta',
  parametersUsed: {},
  assumptionsUsed: {} as Record<string, TemplateAssumption>,
  workItems,
  categorySubtotals: {} as Record<WorkItemCategoryGroup, number>,
  totalDirectCost: 1013000000,
  totalStatus: 'INCOMPLETE',
  overheadPercentage: 0,
  overheadAmount: 0,
  profitPercentage: 0,
  profitAmount: 0,
  taxPercentage: 0,
  taxAmount: 0,
  totalRabCost: 1013000000,
  costPerM2: 0,
  confidenceScore: 1,
  warnings: [],
  errors: [],
  isReadyForSpreadsheet: true,
  calculationTimestamp: '',
};

function buildVillaDraft(): DirectRabResult {
  return {
    houseType: 0,
    floors: 2,
    totalArea: 500,
    budgetIdr: null,
    areaFallback: null,
    areaAdaptation: null,
    provenance: [],
    catalogLabel: 'Villa 2 Lantai',
    templateName: 'Villa 2 Lantai',
    region: 'DKI Jakarta',
    regionIsDefault: true,
    calc: {
      templateId: 'villa-2-lantai',
      templateName: 'Villa 2 Lantai',
      totalDirectCost: 1013000000,
      totalRabCost: 1013000000,
      items: calcItems.map((it) => ({ ...it })),
      categoryGroups: [],
      generationResult: generation,
    },
    generation,
    warnings: [],
    sourceKind: 'spec',
    displayLabel: 'Villa 2 Lantai',
    assumptions: [],
  };
}

/** Rencana JSON literal — simulasi output LLM untuk pesan villa. */
const VILLA_PLAN_TEXT = [
  'Baik, saya sudah menyesuaikan draft villanya sesuai permintaan.',
  '',
  '```json',
  JSON.stringify({
    changes: [
      { item: 'Kolam renang', action: 'setQty', newQty: 40, reason: 'kolam diperkecil sesuai permintaan' },
      { item: 'Beton K-250', action: 'setSpec', newSpec: 'Beton K-200', newUnitPrice: 1100000, priceAssumption: true, reason: 'turun kualitas ke K-200 yang tetap memadai untuk villa' },
      { item: 'Granit impor', action: 'setPrice', newUnitPrice: 450000, priceAssumption: true, reason: 'ganti ke granit lokal kualitas baik' },
      { item: 'Keramik lantai 60×60', action: 'setPrice', newUnitPrice: 120000, priceAssumption: true, reason: 'pilih keramik ekonomis kualitas terbaik di kelasnya' },
    ],
    notes: ["Permintaan 'yang super murah' dipetakan ke keramik ekonomis; tidak ada item bernama 'super murah' di draft."],
  }),
  '```',
].join('\n');

const VILLA_MSG =
  'kolam renang jadi 40m2 aja, ganti item yang super murah menurutmu, yang mahal turunkan kualitas tapi terbaik';

const sumPriced = (items: Array<{ unitPrice?: number | null; totalPrice?: number | null }>) =>
  items.reduce(
    (s, it) =>
      s +
      (typeof it.unitPrice === 'number' && it.unitPrice > 0 && typeof it.totalPrice === 'number'
        ? it.totalPrice
        : 0),
    0,
  );

/* ------------------------------------------------------------------ */
/* (a) Kasus villa: apply rencana → draft revisi nyata                 */
/* ------------------------------------------------------------------ */
console.log('== (a) Kasus villa: rencana LLM → draft revisi nyata ==');
const villaDraft = buildVillaDraft();
const villaPlan = parseDraftRevisionPlan(VILLA_PLAN_TEXT);
check('rencana villa ter-parse (4 changes)', villaPlan !== null && villaPlan.changes.length === 4);
const applied1 = villaPlan ? applyDraftRevisionPlan(villaDraft, villaPlan) : null;
check('semua change diterapkan', applied1 !== null && applied1.applied.length === 4 && applied1.unapplied.length === 0);
const revised1 = applied1?.revised;
const revItems1 = revised1?.fullAiCompletion?.items ?? [];
const kolam = revItems1.find((it) => it.name === 'Kolam renang');
check('kolam volume 40', kolam?.volume === 40);
check('kolam total = 40 × 850.000', kolam?.totalPrice === 40 * 850000);
const beton = revItems1.find((it) => it.name.includes('Beton K-200'));
check('beton bernama K-200 (revisi)', beton !== undefined && beton.name.includes('Beton K-250'));
check('beton harga K-200', beton?.unitPrice === 1100000);
check('beton total = 120 × 1.100.000', beton?.totalPrice === 120 * 1100000);
const granit = revItems1.find((it) => it.name === 'Granit impor');
check('granit harga turun', granit?.unitPrice === 450000);
const keramik = revItems1.find((it) => it.name === 'Keramik lantai 60×60');
check('keramik harga ekonomis', keramik?.unitPrice === 120000);
const newTotal1 = revised1 ? revised1.fullAiCompletion!.summary.estimatedTotal : -1;
check(
  'total baru === Σ qty×harga item berharga hasil revisi',
  newTotal1 === sumPriced(revItems1),
);
const atap = revItems1.find((it) => it.name === 'Pekerjaan atap genteng');
check('PARSIAL dipertahankan (atap tetap tak berharga)', atap !== undefined && !(typeof atap.unitPrice === 'number' && atap.unitPrice > 0));
check(
  'summary.unpricedCount 1 + unfilled memuat atap',
  revised1?.fullAiCompletion?.summary.unpricedCount === 1 &&
    (revised1?.fullAiCompletion?.summary.unfilled ?? []).includes('Pekerjaan atap genteng'),
);
check('summary kind revision', revised1?.fullAiCompletion?.summary.kind === 'revision');
check(
  'assumedTotal = Σ harga-asumsi revisi',
  revised1?.fullAiCompletion?.summary.assumedTotal === 120 * 1100000 + 250 * 450000 + 300 * 120000,
);
check('draft asli TIDAK berubah (kolam tetap 500)', villaDraft.calc.items[0].volume === 500);
check(
  'draft asli TIDAK berubah (beton tetap K-250, tanpa completion)',
  villaDraft.calc.items[1].name === 'Beton K-250' && villaDraft.fullAiCompletion === undefined,
);
const promptId = buildDraftRevisionPrompt(villaDraft, VILLA_MSG, 'id');
check('prompt memuat tiap item', ['Kolam renang', 'Beton K-250', 'Dinding bata merah', 'Granit impor', 'Keramik lantai 60×60'].every((n) => promptId.includes(n)));
check('prompt memuat total + permintaan user', promptId.includes('1.013.000.000') && promptId.includes(VILLA_MSG));
check('prompt memuat skema JSON rencana', promptId.includes('"changes"') && promptId.includes('setQty'));
const msg1 = revised1 ? formatDraftRevisionMessage(revised1, applied1!.applied, applied1!.unapplied, 'id') : '';
check('pesan hasil memuat perubahan + tabel + total baru', msg1.includes('Kolam renang') && msg1.includes('Beton K-200') && msg1.includes('| No |') && msg1.includes('462.500.000'));
check('pesan hasil menandai harga-asumsi (est.)', msg1.includes('(est.)'));
check('pesan hasil memuat label Revisi draft', msg1.includes('Revisi draft'));
check('formatter langsung atas revised konsisten (total recomputed)', formatDirectRabMessage(revised1!, 'id').includes('462.500.000'));
// Push: harga revisi (bukan harga engine lama) yang masuk spreadsheet.
const pushed1 = revised1 ? mapDirectRabPushItems(revised1) : [];
const pushedGranit = pushed1.find((it) => it.description.toLowerCase().includes('granit impor'));
check(
  'push memakai harga revisi granit (450rb, PRICE_ESTIMATED + EZRAB_ASSUMPTION)',
  pushedGranit?.unitPrice === 450000 &&
    pushedGranit?.priceStatus === 'PRICE_ESTIMATED' &&
    pushedGranit?.priceSourceKind === 'EZRAB_ASSUMPTION',
);
const pushedKolam = pushed1.find((it) => it.description.toLowerCase().includes('kolam renang'));
check('push memakai volume revisi kolam (40)', pushedKolam?.volume === 40);

/* ------------------------------------------------------------------ */
/* (b) TIDAK ADA teks stall di keluaran mana pun                      */
/* ------------------------------------------------------------------ */
console.log('== (b) Anti-stall: tidak ada "cek dulu"/"saya cek" ==');
const promptEn = buildDraftRevisionPrompt(villaDraft, 'make the pool 40m2, replace the most expensive items with cheaper ones', 'en');
const noDraftId = draftRevisionNoDraftMessage(VILLA_MSG, 'id');
const noDraftEn = draftRevisionNoDraftMessage('make the pool 40m2', 'en');
const fallbackEmpty = draftRevisionFallbackMessage(villaDraft, VILLA_MSG, 'id', []);
const fallbackUnapplied = draftRevisionFallbackMessage(
  villaDraft,
  VILLA_MSG,
  'id',
  [{ change: { item: 'Marmer italia', action: 'setPrice', newUnitPrice: 1 }, reason: 'item "Marmer italia" tidak ada di draft ini' }],
);
const msgEn = revised1 ? formatDraftRevisionMessage(revised1, applied1!.applied, applied1!.unapplied, 'en') : '';
for (const [label, text] of [
  ['prompt ID', promptId],
  ['prompt EN', promptEn],
  ['pesan tanpa-draft ID', noDraftId],
  ['pesan tanpa-draft EN', noDraftEn],
  ['pesan fallback (rencana kosong)', fallbackEmpty],
  ['pesan fallback (unapplied)', fallbackUnapplied],
  ['pesan hasil ID', msg1],
  ['pesan hasil EN', msgEn],
] as Array<[string, string]>) {
  check(`tanpa stall: ${label} (isRevisionStallText false)`, isRevisionStallText(text) === false);
  check(`tanpa stall: ${label} (regex langsung)`, !STALL_RE.test(text));
}
check('kontrol positif: "saya cek dulu draft" terdeteksi', isRevisionStallText('Baik, saya cek dulu draftnya ya') === true);
check('kontrol positif: "nanti saya cek" terdeteksi', isRevisionStallText('nanti saya cek ya') === true);
check('kontrol positif: "let me check the draft first" terdeteksi', isRevisionStallText('Let me check the draft first') === true);
check('kontrol positif: "akan saya cek" terdeteksi', isRevisionStallText('akan saya cek dulu') === true);

/* ------------------------------------------------------------------ */
/* (c) Parser: luas komponen BUKAN luas bangunan                       */
/* ------------------------------------------------------------------ */
console.log('== (c) Parser rabNeeds: luas komponen vs luas bangunan ==');
check(
  'kolam renang jadi 40m2 → buildingArea null (BUKAN 40)',
  extractRabNeeds(VILLA_MSG).buildingArea == null,
);
check(
  '"luas bangunan jadi 120m2" tetap 120 (pin D1, tidak regresi)',
  extractRabNeeds('luas bangunan jadi 120m2').buildingArea === 120,
);
check('"200m2" telanjang tetap 200 (perilaku lama)', extractRabNeeds('200m2').buildingArea === 200);
check('"dapur jadi 20m2" → null', extractRabNeeds('dapur jadi 20m2').buildingArea == null);
check(
  '"rumah 120m2, kolam renang 40m2" → 120 (terakhir yang lolos)',
  extractRabNeeds('rumah 120m2, kolam renang 40m2').buildingArea === 120,
);
check('"kolam renang 40m2" saja → null', extractRabNeeds('kolam renang 40m2').buildingArea == null);
check('"garasi 40m2" → null', extractRabNeeds('garasi 40m2').buildingArea == null);
check(
  '"dana 300jt buatkan rab gudang 500 m2" → 500 (gudang = jenis bangunan, pin 12.16)',
  extractRabNeeds('dana 300jt buatkan rab gudang 500 m2').buildingArea === 500,
);

/* ------------------------------------------------------------------ */
/* (d) Routing                                                        */
/* ------------------------------------------------------------------ */
console.log('== (d) Routing shouldRouteToDraftRevision ==');
check(
  'villa + draft → true',
  shouldRouteToDraftRevision(VILLA_MSG, { hasActiveDraft: true }) === true,
);
check(
  'villa tanpa draft → false',
  shouldRouteToDraftRevision(VILLA_MSG, { hasActiveDraft: false }) === false,
);
check(
  'villa + forcedAi → false',
  shouldRouteToDraftRevision(VILLA_MSG, { hasActiveDraft: true, forcedAi: true }) === false,
);
check(
  '"buatkan rab rumah type 70 2 lantai" → false (permintaan baru)',
  shouldRouteToDraftRevision('buatkan rab rumah type 70 2 lantai', { hasActiveDraft: true }) === false,
);
for (const fin of ['oke', 'itu aja', 'oke gas']) {
  check(`finalisasi "${fin}" → false`, shouldRouteToDraftRevision(fin, { hasActiveDraft: true }) === false);
}
check(
  '"berapa harga semen sekarang?" → false (pesan biasa)',
  shouldRouteToDraftRevision('berapa harga semen sekarang?', { hasActiveDraft: true }) === false,
);
check(
  '"luas bangunan jadi 120m2" → false (koreksi kebutuhan, pin D1)',
  shouldRouteToDraftRevision('luas bangunan jadi 120m2', { hasActiveDraft: true }) === false,
);
check(
  '"jadi 2 lantai" → false (koreksi kebutuhan)',
  shouldRouteToDraftRevision('jadi 2 lantai', { hasActiveDraft: true }) === false,
);
check(
  'looksLike: "kolam renang jadi 40m2 aja" → true',
  looksLikeDraftRevisionRequest('kolam renang jadi 40m2 aja') === true,
);
check(
  'looksLike: "tambah carport" → true',
  looksLikeDraftRevisionRequest('tambah carport') === true,
);
check('looksLike: "ubah dong" → false (terlalu generik)', looksLikeDraftRevisionRequest('ubah dong') === false);

/* ------------------------------------------------------------------ */
/* (e) Tanpa draft + parse/apply menolak + revisi berantai             */
/* ------------------------------------------------------------------ */
console.log('== (e) Tanpa draft + validasi + revisi berantai ==');
check(
  'no-draft: pengakuan jujur + cara membuat draft, tanpa stall/total',
  noDraftId.includes('belum ada draft RAB aktif') &&
    noDraftId.includes('buatkan rab rumah type 70 2 lantai') &&
    !noDraftId.includes('Rp'),
);
check(
  'no-draft EN: pengakuan jujur',
  noDraftEn.includes('no active RAB draft') && noDraftEn.includes('buatkan rab'),
);
check('parse menolak JSON rusak', parseDraftRevisionPlan('{bukan json') === null);
check('parse menolak changes bukan array', parseDraftRevisionPlan('{"changes": "x"}') === null);
check('parse menolak rencana kosong', parseDraftRevisionPlan('{"changes": []}') === null);
check(
  'parse menolak newQty 0',
  parseDraftRevisionPlan('{"changes": [{"item": "Kolam renang", "action": "setQty", "newQty": 0}]}') === null,
);
check(
  'parse menolak action tak dikenal',
  parseDraftRevisionPlan('{"changes": [{"item": "Kolam renang", "action": "gantiHarga"}]}') === null,
);
check(
  'parse menolak setQty tanpa newQty',
  parseDraftRevisionPlan('{"changes": [{"item": "Kolam renang", "action": "setQty"}]}') === null,
);
check(
  'parse menerima JSON polos tanpa fence',
  parseDraftRevisionPlan('{"changes": [{"item": "Kolam renang", "action": "setQty", "newQty": 40}]}')?.changes.length === 1,
);
// Apply menolak change ke item yang tidak ada + newQty ≤ 0 (plan literal).
const badPlan = {
  changes: [
    { item: 'Marmer italia', action: 'setPrice' as const, newUnitPrice: 500000, priceAssumption: true },
    { item: 'Kolam renang', action: 'setQty' as const, newQty: 0 },
    { item: 'Granit impor', action: 'setPrice' as const, newUnitPrice: -100 },
  ],
  notes: [],
} as unknown as DraftRevisionPlan;
const badApplied = applyDraftRevisionPlan(buildVillaDraft(), badPlan);
check(
  'apply: item tak ada → unapplied + alasan',
  badApplied.applied.length === 0 &&
    badApplied.unapplied.length === 3 &&
    badApplied.unapplied[0].reason.includes('tidak ada di draft'),
);
check(
  'apply: newQty 0 / harga negatif → unapplied (bukan diterapkan)',
  badApplied.unapplied.some((u) => u.change.item === 'Kolam renang') &&
    badApplied.unapplied.some((u) => u.change.item === 'Granit impor'),
);
// Drop: item keluar dari tabel + generation + push.
const dropPlan: DraftRevisionPlan = {
  changes: [{ item: 'Dinding bata merah', action: 'drop' }],
  notes: [],
};
const dropApplied = applyDraftRevisionPlan(buildVillaDraft(), dropPlan);
check(
  'drop: item hilang dari draft revisi',
  dropApplied.applied.length === 1 &&
    !dropApplied.revised.fullAiCompletion!.items.some((it) => it.name === 'Dinding bata merah') &&
    dropApplied.revised.fullAiCompletion!.items.length === 5,
);
check(
  'drop: work item ikut keluar dari generation revisi',
  dropApplied.revised.generation.workItems.length === 5 &&
    !dropApplied.revised.generation.workItems.some((w) => w.name === 'Dinding bata merah'),
);
check(
  'drop: push tidak memuat item yang di-drop',
  !mapDirectRabPushItems(dropApplied.revised).some((it) =>
    it.description.toLowerCase().includes('dinding bata merah'),
  ),
);
// Revisi berantai di atas hasil pertama (termasuk nama hasil rename).
const plan2: DraftRevisionPlan = {
  changes: [
    { item: 'Beton K-200', action: 'setPrice', newUnitPrice: 1000000, priceAssumption: true, reason: 'nego harga K-200' },
    { item: 'Kolam renang', action: 'setQty', newQty: 30, reason: 'perkecil lagi' },
  ],
  notes: [],
};
const applied2 = revised1 ? applyDraftRevisionPlan(revised1, plan2) : null;
const revItems2 = applied2?.revised.fullAiCompletion?.items ?? [];
const beton2 = revItems2.find((it) => it.name.includes('Beton K-200'));
const kolam2 = revItems2.find((it) => it.name === 'Kolam renang');
check(
  'berantai: beton K-200 ketemu lewat substring rename + harga 1jt',
  beton2?.unitPrice === 1000000,
);
check('berantai: kolam 30', kolam2?.volume === 30);
check(
  'berantai: total tetap Σ qty×harga hasil kedua',
  applied2 !== null &&
    applied2.revised.fullAiCompletion!.summary.estimatedTotal === sumPriced(revItems2),
);
check(
  'berantai: hasil pertama TIDAK berubah (kolam tetap 40)',
  revised1?.fullAiCompletion?.items.find((it) => it.name === 'Kolam renang')?.volume === 40,
);
// Gerbang jawaban tersusun.
const gatePlan = parseDraftRevisionPlan(VILLA_PLAN_TEXT);
check('gate: lolos untuk balasan + rencana valid', revisionReplyPassesGate(VILLA_PLAN_TEXT, gatePlan) === true);
check(
  'gate: gagal bila ada stall phrase',
  revisionReplyPassesGate(`Baik, saya cek dulu draftnya ya.\n\n${VILLA_PLAN_TEXT}`, gatePlan) === false,
);
check('gate: gagal bila plan null', revisionReplyPassesGate(VILLA_PLAN_TEXT, null) === false);
check('gate: gagal bila balasan kosong', revisionReplyPassesGate('', gatePlan) === false);
check(
  'gate: gagal bila dump katalog',
  revisionReplyPassesGate(
    [
      '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan',
      '2. Rumah Tinggal Sederhana Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 28 item pekerjaan',
      '3. Villa 2 Lantai [VILLA-2FL] — 40 item pekerjaan',
      VILLA_PLAN_TEXT,
    ].join('\n'),
    gatePlan,
  ) === false,
);
// Prosa pengantar.
const prose = extractRevisionProse(VILLA_PLAN_TEXT);
check('prosa: fence JSON terbuang', prose.includes('Baik, saya sudah menyesuaikan') && !prose.includes('```'));
check('prosa: layak pakai bila bersih', isUsableRevisionProse(prose) === true);
check('prosa: tidak layak bila ada angka Rp', isUsableRevisionProse('Baik, totalnya Rp462.500.000 ya') === false);
check('prosa: tidak layak bila ada stall', isUsableRevisionProse('Baik, saya cek dulu ya') === false);
check(
  'prosa: tidak layak bila JSON polos tanpa fence',
  isUsableRevisionProse('{"changes": [{"item": "Kolam renang", "action": "setQty", "newQty": 40}]}') === false,
);

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
