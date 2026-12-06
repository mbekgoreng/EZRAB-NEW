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
  parseDraftRevisionPlanDetailed,
  applyDraftRevisionPlan,
  formatDraftRevisionMessage,
  draftRevisionNoDraftMessage,
  draftRevisionFallbackMessage,
  isRevisionStallText,
  revisionReplyPassesGate,
  extractRevisionProse,
  isUsableRevisionProse,
  buildUniversalDraftRevisionPrompt,
  applyUniversalDraftRevisionPlan,
  universalDraftRevisionFallbackMessage,
  universalRevisionNeedsPlan,
  applyDirectRevisionFromReply,
  applyUniversalRevisionFromReply,
  extractExplicitDirectRevisionPlan,
  extractExplicitUniversalRevisionPlan,
  buildExplicitClausePlan,
  revisionCallFailureMessage,
  explicitNetDisclosure,
  type DraftRevisionPlan,
} from '../ai-tools/ezrab-ai/chatDraftRevision';
import { extractRabNeeds } from '../ai-tools/ezrab-ai/rabNeeds';
import { buildDirectRab, formatDirectRabMessage, type DirectRabResult } from '../ai-tools/ezrab-ai/directRab';
import {
  buildUniversalDraft,
  computeTotals,
  effectiveItems,
  isPriceValidForTotal,
  reviseUniversalDraft,
  partAchievedAreaM2,
} from '../ai-tools/ezrab-ai/universalRab';
import { buildPlanRevisionPreview, buildRevisionPreview } from '../ai-tools/ezrab-ai/draftRevision';
import {
  captureDisplayedDraft,
  currentSlotFingerprints,
  getConversationDraft,
  recordConversationDraft,
  resetConversationDraftRegistryForTest,
  seedConversationDraftFromMessages,
} from '../ai-tools/ezrab-ai/conversationDraft';
import { countItemsAtConcreteGrade, isStructuralConcreteItem, parseConcreteGradeTarget } from '../ai-tools/ezrab-ai/concreteGradeParse';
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

/* ================================================================== */
/* CACAT A (2026-12-02) — reproduksi skenario live Preview apd46dhl2  */
/* ================================================================== */
/*
 * Live: percakapan 1 membuat draft "Rumah Type 36"; percakapan BARU
 * membuat draft villa universal (kolam 312,5 m², K-250 hanya di 2
 * item); revisi majemuk di percakapan villa DITOLAK karena handler
 * menargetkan draft T36 percakapan sebelumnya. Tes di bawah
 * mereproduksi urutan itu persis dengan builder nyata.
 */

const LIVE_VILLA_TEXT = 'Buatkan RAB villa 500 m2 dengan kolam renang, beton K-250';
const LIVE_REVISION_TEXT =
  'kolam renang jadi 40m2, beton ganti K-200, dinding pakai batako dan gypsum, keramik 60x60 yang murah';

/* ---- A3: grade K-250 saat pembuatan draft universal ---- */
const liveVillaRes = buildUniversalDraft(LIVE_VILLA_TEXT, undefined, { projectId: 'proj-1' });
check('A3: draft villa universal terbentuk', liveVillaRes.kind === 'draft');
const liveVillaDraft = liveVillaRes.kind === 'draft' ? liveVillaRes.draft : null;
const liveVillaItems = liveVillaDraft ? effectiveItems(liveVillaDraft) : [];
const structural = liveVillaItems.filter((it) => isStructuralConcreteItem(it.description));
// Nightly 2026-12-05: komposisi villa berubah oleh ASELOLE
// (Push #29) — villa telanjang kini hospitality-villa
// (BLD-VILLA-CLUSTER) dengan SATU item beton struktural agregat
// f'c 21, bukan lagi 6 item struktural komposisi hunian.
check('A3: ada item beton struktural', structural.length === 1);
check(
  'A3: SEMUA item struktural K-250 (sloof/kolom/balok tidak tertinggal K-225)',
  structural.every((it) => /K-250/.test(it.description) || /f'c 21/.test(it.description)),
);
check(
  'A3: harga struktural = seri AHSP f\'c21 (1.347.155)',
  structural.every((it) => it.unitPrice === 1347155),
);
check(
  'A3: catatan asumsi mutu K-250 dinyatakan terbuka',
  (liveVillaDraft?.assumptions ?? []).some((a) => /Mutu beton.*K-250/.test(a)),
);
check(
  'A3: validasi rantai menandai spek mutu USED',
  (liveVillaDraft?.chainValidation?.specCoverage ?? []).some(
    (c) => c.key === 'structure-concrete-grade' && c.status === 'USED',
  ),
);
const poolGalian = liveVillaItems.find((it) => /galian kolam/i.test(it.description));
check('A3: kolam default 312,5 m² saat dibuat (galian 593,75)', poolGalian?.volume === 593.75);

/* ---- A1: penargetan per percakapan (dua draft, satu proyek) ---- */
resetConversationDraftRegistryForTest();
const t36 = buildDirectRab('buatkan rab rumah type 36');
check('A1: draft T36 percakapan 1 terbentuk', t36 != null);
check('A1: emas T36-1FL tidak bergerak (Rp126.271.601)', t36?.generation.totalRabCost === 126271601);
if (t36) recordConversationDraft('conv-1', { kind: 'direct', draft: t36 }, 'proj-1');
if (liveVillaDraft) recordConversationDraft('conv-2', { kind: 'universal', draft: liveVillaDraft }, 'proj-1');

const targetConv2 = getConversationDraft('conv-2', 'proj-1');
check('A1: target revisi percakapan villa = draft universal villa', targetConv2?.kind === 'universal');
check(
  'A1: target percakapan villa BUKAN "Rumah Type 36"',
  targetConv2?.kind === 'universal' && targetConv2.draft.title !== 'Rumah Type 36',
);
const targetConv1 = getConversationDraft('conv-1', 'proj-1');
check('A1: target percakapan 1 tetap draft T36', targetConv1?.kind === 'direct' && targetConv1.draft.displayLabel === 'Rumah Type 36');
check('A1: percakapan tanpa draft → null (bukan draft percakapan lain)', getConversationDraft('conv-3', 'proj-1') === null);
check('A1: isolasi proyek — draft proj-1 tidak menjadi target proj-lain', getConversationDraft('conv-2', 'proj-lain') === null);
const noDraftMsg = draftRevisionNoDraftMessage(LIVE_REVISION_TEXT, 'id');
check('A1: tanpa draft di percakapan ini → jujur minta basis', noDraftMsg.includes('belum ada draft') && !STALL_RE.test(noDraftMsg));

/* ---- A1: tangkap kepemilikan dari tampilan + tanam dari pesan ---- */
resetConversationDraftRegistryForTest();
const fpBefore = { direct: 'none', universal: 'none' };
const captured = t36 ? captureDisplayedDraft(formatDirectRabMessage(t36), fpBefore, 'proj-1') : null;
check('A1: tampilan draft T36 tertangkap sebagai draft slot', captured?.kind === 'direct');
const capturedAgain = t36
  ? captureDisplayedDraft(formatDirectRabMessage(t36), currentSlotFingerprints('proj-1'), 'proj-1')
  : null;
check('A1: slot tidak berubah → tidak ada tangkapan baru', capturedAgain === null);
if (t36) {
  const seeded = seedConversationDraftFromMessages(
    'conv-seed',
    [{ role: 'assistant', content: formatDirectRabMessage(t36) }],
    'proj-1',
  );
  check('A1: tanam dari pesan terpulihkan cocok label draft', seeded === true && getConversationDraft('conv-seed', 'proj-1')?.kind === 'direct');
}
const seededNo = seedConversationDraftFromMessages('conv-seed-2', [{ role: 'assistant', content: 'Halo, ada yang bisa saya bantu?' }], 'proj-1');
check('A1: pesan tanpa draft → tidak ditanam', seededNo === false && getConversationDraft('conv-seed-2', 'proj-1') === null);

/* ---- A2: rencana AI memetakan revisi majemuk live ---- */
check('A2: revisi majemuk live butuh rencana AI', universalRevisionNeedsPlan(LIVE_REVISION_TEXT) === true);
check('A2: revisi ukuran tunggal tetap deterministik', universalRevisionNeedsPlan('luas kolam renang menjadi 40 m2') === false);
check('A2: mutu beton tunggal butuh rencana AI', universalRevisionNeedsPlan('beton ganti K-200') === true);
check('A2: hapus item tunggal tetap deterministik', universalRevisionNeedsPlan('hapus item keramik kolam') === false);

const liveVillaTotalBefore = liveVillaDraft ? computeTotals(liveVillaDraft).estimatedTotal : 0;
const t36TotalBefore = t36?.generation.totalRabCost ?? 0;
const t36SloofBefore = t36?.calc.items.find((it) => /sloof/i.test(it.name));
// Nightly 2026-12-05: item lantai gedung kini granit 60x60
// (template hospitality), item dinding bernama "Dinding Bata
// Ringan" (tanpa awalan "Pasangan") — finder mengikuti nama
// komposisi saat ini, target revisi (lantai 60x60 + dinding)
// tidak berubah.
const ceramicItem = liveVillaItems.find(
  (it) => /(keramik|granit)/i.test(it.description) && it.__partScope === 'Gedung & Bangunan',
);
const wallItem = liveVillaItems.find((it) => /dinding bata ringan/i.test(it.description));
check('A2: item dinding + keramik gedung ditemukan di data', wallItem != null && ceramicItem != null);

const LIVE_PLAN_TEXT = [
  'Baik, saya sesuaikan draft villa ini sesuai permintaan Anda.',
  '',
  '```json',
  JSON.stringify({
    changes: [
      { item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40, reason: 'kolam renang jadi 40m2' },
      { item: 'beton', action: 'setGrade', newGrade: 'K-200', reason: 'beton ganti K-200' },
      {
        item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm',
        action: 'setSpec',
        newSpec: 'batako',
        newName: 'Pasangan Dinding Batako t=10 cm',
        reason: 'dinding pakai batako',
      },
      {
        item: ceramicItem?.description ?? 'Lantai Ubin Granit 60x60 Ruang Utama',
        action: 'setSpec',
        newSpec: 'keramik 60x60 murah',
        newName: 'Lantai Keramik 60x60 cm Ekonomis',
        newUnitPrice: 120000,
        priceAssumption: true,
        reason: 'keramik 60x60 yang murah',
      },
      { item: 'Item Yang Tidak Ada Di Draft', action: 'setQty', newQty: 5, reason: 'uji kegagalan sebagian' },
    ],
    notes: ['Gypsum untuk partisi belum dipetakan — tidak ada item partisi gypsum di data draft'],
  }),
  '```',
].join('\n');

const livePlan = parseDraftRevisionPlan(LIVE_PLAN_TEXT);
check('A2: rencana live ter-parse (scaleScope/setGrade/newName)', livePlan != null && livePlan.changes.length === 5);
check('A2: prompt universal bebas stall', liveVillaDraft != null && !isRevisionStallText(buildUniversalDraftRevisionPrompt(liveVillaDraft, LIVE_REVISION_TEXT, 'id')));

const appliedU = liveVillaDraft && livePlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, livePlan) : null;
check('A2: ≥4 perubahan teraplikasi (bukan penolakan total)', (appliedU?.applied.length ?? 0) >= 4);
check(
  'A2: kegagalan sebagian dilaporkan per perubahan',
  (appliedU?.unapplied ?? []).some((u) => u.change.item === 'Item Yang Tidak Ada Di Draft'),
);
const candItems = appliedU ? effectiveItems(appliedU.candidate) : [];
const candGalian = candItems.find((it) => /galian kolam/i.test(it.description));
check('A2: galian kolam mengecil dari 593,75 m³', candGalian != null && candGalian.volume < 593.75);
const candWp = candItems.find((it) => /waterproofing/i.test(it.description) && it.__partScope === 'Fasilitas Olahraga');
check('A2: waterproofing kolam mengecil dari 425 m²', candWp != null && candWp.volume < 425);
const candStructural = candItems.filter((it) => isStructuralConcreteItem(it.description));
check(
  'A2: semua struktural menjadi K-200/f\'c17 @1.296.885',
  candStructural.length > 0 && candStructural.every((it) => (/K-200/.test(it.description) || /f'c 17/.test(it.description)) && it.unitPrice === 1296885),
);
const candWall = candItems.find((it) => it.description === 'Pasangan Dinding Batako t=10 cm');
check('A2: dinding diganti batako (nama pengganti utuh)', candWall != null);
check(
  'A2: harga batako resmi teresolusi ATAU null berlabel (bukan harga lama diam-diam)',
  candWall != null &&
    (candWall.unitPrice === null || (candWall.priceSourceKind === 'OFFICIAL_AHSP' && (candWall.unitPrice ?? 0) > 0)),
);
const candCeramic = candItems.find((it) => it.description === 'Lantai Keramik 60x60 cm Ekonomis');
check(
  'A2: keramik murah berlabel asumsi AI',
  candCeramic?.unitPrice === 120000 && candCeramic?.priceSourceKind === 'EZRAB_ASSUMPTION',
);
const candTotals = appliedU ? computeTotals(appliedU.candidate) : null;
check('A2: total kandidat turun konsisten', candTotals != null && candTotals.estimatedTotal < liveVillaTotalBefore);
// Konsistensi engine: total = Σ volume×harga atas item yang harganya
// sah masuk total (isPriceValidForTotal — gerbang yang sama dengan
// totalsFromItems).
const candSum = candItems
  .filter((it) => isPriceValidForTotal(it))
  .reduce((s, it) => s + it.volume * (it.unitPrice as number), 0);
check('A2: total kandidat = Σ volume×harga item berharga sah', candTotals != null && Math.abs(candTotals.estimatedTotal - candSum) < 1);
check(
  'A2: draft aktif villa TIDAK disentuh penerapan (galian tetap 593,75, versi tetap)',
  liveVillaDraft != null && effectiveItems(liveVillaDraft).find((it) => /galian kolam/i.test(it.description))?.volume === 593.75,
);
check(
  'A1: draft T36 percakapan lain TIDAK tersentuh revisi villa',
  t36 != null &&
    t36.generation.totalRabCost === t36TotalBefore &&
    t36.calc.items.find((it) => /sloof/i.test(it.name))?.volume === t36SloofBefore?.volume &&
    t36.calc.items.find((it) => /sloof/i.test(it.name))?.name === t36SloofBefore?.name,
);
const previewU =
  liveVillaDraft && appliedU ? buildPlanRevisionPreview(liveVillaDraft, appliedU.candidate, LIVE_REVISION_TEXT, 'proj-1') : null;
check(
  'A2: pratinjau Gate 3 membawa total sebelum→sesudah yang benar',
  previewU != null && previewU.before.estimatedTotal === liveVillaTotalBefore && previewU.after.estimatedTotal === candTotals?.estimatedTotal,
);
const fallbackU = liveVillaDraft
  ? universalDraftRevisionFallbackMessage(liveVillaDraft, LIVE_REVISION_TEXT, 'id', appliedU?.unapplied ?? [])
  : '';
check('A2: fallback universal menyebut draft percakapan ini + tanpa stall', fallbackU.includes(liveVillaDraft?.title ?? '∅') && !STALL_RE.test(fallbackU));

/* ---- A2: penskalaan kolam deterministik kini nyata (dulu no-op) ---- */
const liveVillaRes2 = buildUniversalDraft(LIVE_VILLA_TEXT, undefined, { projectId: 'proj-1' });
if (liveVillaRes2.kind === 'draft') {
  const d2 = liveVillaRes2.draft;
  const before2 = computeTotals(d2).estimatedTotal;
  const rev2 = reviseUniversalDraft(d2, 'luas kolam renang menjadi 40 m2', 'proj-1');
  const galian2 = effectiveItems(d2).find((it) => /galian kolam/i.test(it.description));
  check('A2: revisi ukuran kolam deterministik diterima', rev2?.ok === true);
  check('A2: volume kolam benar-benar berubah (bukan no-op)', galian2 != null && galian2.volume < 593.75);
  check('A2: total deterministik turun', computeTotals(d2).estimatedTotal < before2);
}

/* ---- A3: grade pada jalur direct/spec ---- */
const t36Grade = buildDirectRab('buatkan rab rumah type 36 beton K-250');
const t36GradeSloof = t36Grade?.calc.items.find((it) => /sloof/i.test(it.name));
check('A3: direct K-250 — sloof menjadi K-250', t36GradeSloof != null && /K-250/.test(t36GradeSloof.name));
check(
  'A3: direct K-250 — total berubah dari emas (mutu lebih tinggi)',
  t36Grade != null && t36Grade.generation.totalRabCost > 126271601,
);
check(
  'A3: direct K-250 — catatan mutu terbuka di warnings',
  (t36Grade?.warnings ?? []).some((w) => w.includes('Mutu beton K-250')),
);
const t36PlainAgain = buildDirectRab('buatkan rab rumah type 36');
check('A3: tanpa token mutu, emas T36 tetap Rp126.271.601', t36PlainAgain?.generation.totalRabCost === 126271601);

/* ---- A2: setGrade pada rencana direct ---- */
if (t36) {
  const gradePlan = parseDraftRevisionPlan(
    '```json\n' +
      JSON.stringify({
        changes: [{ item: 'beton', action: 'setGrade', newGrade: 'K-200', reason: 'beton ganti K-200' }],
        notes: [],
      }) +
      '\n```',
  );
  const gradeApplied = gradePlan ? applyDraftRevisionPlan(t36, gradePlan) : null;
  const revItems = gradeApplied?.revised.fullAiCompletion?.items ?? [];
  const revStructural = revItems.filter((it) => isStructuralConcreteItem(it.name));
  check('A2: rencana direct setGrade teraplikasi', (gradeApplied?.applied.length ?? 0) === 1);
  check(
    'A2: direct struktural menjadi K-200 (nama mutu berganti)',
    revStructural.length > 0 && revStructural.every((it) => /K-200/.test(it.name)),
  );
  // Item T36 komposit bertulang (benchmark 4.000.000) hanya
  // disesuaikan selisih mutu resmi: 4.000.000 + (1.296.885 −
  // 1.325.155) = 3.971.730 — nilai besi+bekisting tidak dihapus.
  const revSloof = revStructural.find((it) => /sloof/i.test(it.name));
  check('A2: harga komposit disesuaikan selisih mutu (3.971.730)', revSloof?.unitPrice === 3971730);
}

/* ================================================================== */
/* CACAT 1 live18 (2026-12-02) — kontrak rencana revisi model asli    */
/* ================================================================== */
/*
 * Live Push #18: revisi majemuk + tunggal villa universal ditolak
 * "tidak memuat perubahan yang bisa dipetakan" walau suite stub
 * hijau. Akar: prompt tanpa id/luas paket/contoh, parser
 * men-null-kan seluruh rencana karena satu change cacat, pemetaan
 * nama kaku, kegagalan panggilan menyamar sebagai rencana kosong,
 * dan frasa tunggal "jadi 40m2" tidak dikenali deterministik.
 */

console.log('== (f) Kontrak prompt live18: katalog id + luas paket + contoh ==');
if (liveVillaDraft) {
  const uprompt = buildUniversalDraftRevisionPrompt(liveVillaDraft, LIVE_REVISION_TEXT, 'id');
  check('L18: prompt universal memuat id paket pkg:olahraga', uprompt.includes('pkg:olahraga'));
  check('L18: prompt universal memuat luas paket saat ini (312,5)', uprompt.includes('312,5'));
  check('L18: prompt universal memuat kata kunci kolam', /kata kunci:[^\n]*kolam/.test(uprompt));
  check('L18: prompt universal memuat id item I7 dinding', uprompt.includes('id="I7"') && uprompt.includes('Dinding Bata Ringan t=10 cm'));
  check('L18: prompt universal memuat contoh scaleScope pkg', uprompt.includes('"action":"scaleScope"') || uprompt.includes('"action": "scaleScope"'));
  check('L18: prompt universal memuat contoh setGrade K-200', uprompt.includes('setGrade') && uprompt.includes('K-200'));
  check('L18: prompt universal bebas stall', isRevisionStallText(uprompt) === false);
}
check('L18: prompt direct memuat id item', promptId.includes('id="I1"'));
check('L18: prompt direct memuat contoh setGrade', promptId.includes('setGrade') && promptId.includes('K-200'));

console.log('== (g) Parser toleran: keluaran model realistis-berantakan ==');
const messyCases: Array<[string, string, number]> = [
  ['newAreaM2 string "40"', '```json\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":"40"}]}\n```', 1],
  ['newAreaM2 "40 m2"', '```json\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":"40 m2"}]}\n```', 1],
  ['field area bukan newAreaM2', '```json\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","area":40}]}\n```', 1],
  ['fence tanpa tag json', '```\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40}]}\n```', 1],
  ['prosa mengelilingi JSON', 'Baik, ini rencananya:\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40}]}\nSemoga membantu.', 1],
  ['array polos', '[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40}]', 1],
  ['reason null', '```json\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40,"reason":null}]}\n```', 1],
  ['aksi changeGrade', '```json\n{"changes":[{"item":"beton","action":"changeGrade","newGrade":"K-200"}]}\n```', 1],
  ['field name bukan item', '```json\n{"changes":[{"name":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40}]}\n```', 1],
  ['koma menggantung', '```json\n{"changes":[{"item":"Fasilitas Olahraga","action":"scaleScope","newAreaM2":40,},]}\n```', 1],
  ['harga string Rp120.000', '```json\n{"changes":[{"item":"Granit impor","action":"setPrice","newUnitPrice":"Rp120.000","priceAssumption":true}]}\n```', 1],
];
for (const [label, text, n] of messyCases) {
  check(`L18 parse: ${label}`, parseDraftRevisionPlan(text)?.changes.length === n);
}
const salvageText =
  '```json\n' +
  JSON.stringify({
    changes: [
      { item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 },
      { item: 'beton', action: 'setGrade', newGrade: 'K-200' },
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec' },
      { item: ceramicItem?.description ?? 'Lantai Ubin Granit 60x60 Ruang Utama', action: 'setSpec', newName: 'Lantai Keramik 60x60 cm Ekonomis', newUnitPrice: 120000, priceAssumption: true },
    ],
    notes: [],
  }) +
  '\n```';
const salvage = parseDraftRevisionPlanDetailed(salvageText);
check('L18 parse: satu change cacat dibuang, 3 valid selamat', salvage.plan?.changes.length === 3 && salvage.dropped.length === 1);
check('L18 parse: buangan dinyatakan di notes', (salvage.plan?.notes ?? []).some((n) => n.includes('dibuang')));
check('L18 parse: tanpa JSON = failure no-json', parseDraftRevisionPlanDetailed('maaf tidak bisa').failure === 'no-json');
check('L18 parse: changes kosong = failure empty', parseDraftRevisionPlanDetailed('{"changes":[]}').failure === 'empty');

console.log('== (h) Pemetaan toleran saat apply ==');
if (liveVillaDraft) {
  const paraPlan = parseDraftRevisionPlan(
    '```json\n' + JSON.stringify({ changes: [{ item: 'Kolam renang', action: 'scaleScope', newAreaM2: 40 }] }) + '\n```',
  );
  const paraApplied = paraPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, paraPlan) : null;
  check('L18 apply: parafrase paket "Kolam renang" teraplikasi', (paraApplied?.applied.length ?? 0) === 1);
  const qtyPoolPlan = parseDraftRevisionPlan(
    '```json\n' + JSON.stringify({ changes: [{ item: 'Kolam renang', action: 'setQty', newQty: 40 }] }) + '\n```',
  );
  const qtyPoolApplied = qtyPoolPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, qtyPoolPlan) : null;
  check('L18 apply: setQty kolam disilang menjadi skala paket', (qtyPoolApplied?.applied.length ?? 0) === 1);
  const ceramicAsciiPlan = parseDraftRevisionPlan(
    '```json\n' +
      JSON.stringify({
        changes: [{ item: 'Keramik lantai 60x60', action: 'setSpec', newName: 'Lantai Keramik 60x60 cm Ekonomis', newUnitPrice: 120000, priceAssumption: true }],
      }) +
      '\n```',
  );
  const ceramicAsciiApplied = ceramicAsciiPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, ceramicAsciiPlan) : null;
  const ceramicAsciiItems = ceramicAsciiApplied ? effectiveItems(ceramicAsciiApplied.candidate) : [];
  check(
    'L18 apply: "Keramik lantai 60x60" memetakan item lantai 60x60 (token dimensi)',
    ceramicAsciiItems.some((it) => it.description === 'Lantai Keramik 60x60 cm Ekonomis'),
  );
  const wallParaPlan = parseDraftRevisionPlan(
    '```json\n' +
      JSON.stringify({
        changes: [{ item: 'Dinding bata ringan', action: 'setSpec', newName: 'Pasangan Dinding Batako t=10 cm', newSpec: 'batako' }],
      }) +
      '\n```',
  );
  const wallParaApplied = wallParaPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, wallParaPlan) : null;
  check('L18 apply: parafrase "Dinding bata ringan" teraplikasi', (wallParaApplied?.applied.length ?? 0) === 1);
  const wallAmbPlan = parseDraftRevisionPlan(
    '```json\n' + JSON.stringify({ changes: [{ item: 'Dinding', action: 'setSpec', newName: 'Pasangan Dinding Batako t=10 cm' }] }) + '\n```',
  );
  const wallAmbApplied = wallAmbPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, wallAmbPlan) : null;
  check(
    'L18 apply: "Dinding" ambigu tetap jujur unapplied + kandidat disebut',
    (wallAmbApplied?.applied.length ?? 0) === 0 &&
      (wallAmbApplied?.unapplied[0]?.reason.includes('ambigu') ?? false),
  );
  // Nightly 2026-12-05: id dinding pada komposisi hospitality
  // adalah I7 (dulu I11 pada komposisi hunian).
  const idPlan = parseDraftRevisionPlan(
    '```json\n' + JSON.stringify({ changes: [{ itemId: 'I7', item: 'apa saja', action: 'setSpec', newName: 'Pasangan Dinding Batako t=10 cm', newSpec: 'batako' }] }) + '\n```',
  );
  const idApplied = idPlan ? applyUniversalDraftRevisionPlan(liveVillaDraft, idPlan) : null;
  check(
    'L18 apply: itemId I7 mengalahkan nama parafrase',
    (idApplied?.applied.length ?? 0) === 1 &&
      effectiveItems(idApplied!.candidate).some((it) => it.description === 'Pasangan Dinding Batako t=10 cm'),
  );
}

console.log('== (i) Orkestrasi: jaring eksplisit + pesan per penyebab ==');
if (liveVillaDraft) {
  const netPlan = extractExplicitUniversalRevisionPlan(liveVillaDraft, LIVE_REVISION_TEXT);
  check('L18 jaring: pesan majemuk villa → 5 klausa terpetakan (Sisa 2: gypsum ikut)', netPlan?.changes.length === 5);
  check(
    'L18 jaring: klausa = scaleScope+setGrade+3 setSpec (batako+gypsum+keramik)',
    netPlan != null &&
      netPlan.changes.filter((c) => c.action === 'scaleScope').length === 1 &&
      netPlan.changes.filter((c) => c.action === 'setGrade').length === 1 &&
      netPlan.changes.filter((c) => c.action === 'setSpec').length === 3,
  );
  check('L18 jaring: gypsum TIDAK lagi catatan hilang (Sisa 2)', !(netPlan?.notes ?? []).some((n) => /Gypsum/.test(n)));
  const netOutcome = applyUniversalRevisionFromReply(liveVillaDraft, 'Maaf, saya tidak bisa menyusun rencana.', LIVE_REVISION_TEXT, 'id', {});
  check('L18 orkestrasi: balasan sampah → jaring menyala', netOutcome.kind === 'applied' && netOutcome.source === 'explicit-net');
  check('L18 orkestrasi: jaring menerapkan 5 perubahan (gypsum terbelah)', (netOutcome.result?.applied.length ?? 0) === 5);
  if (netOutcome.result) {
    const netItems = effectiveItems(netOutcome.result.candidate);
    const netTotals = computeTotals(netOutcome.result.candidate);
    const netSum = netItems.filter((it) => isPriceValidForTotal(it)).reduce((s, it) => s + it.volume * (it.unitPrice as number), 0);
    check('L18 orkestrasi: total jaring konsisten Σ volume×harga', Math.abs(netTotals.estimatedTotal - netSum) < 1);
    check('L18 orkestrasi: total jaring turun dari draft awal', netTotals.estimatedTotal < liveVillaTotalBefore);
    const netPreview = buildPlanRevisionPreview(liveVillaDraft, netOutcome.result.candidate, LIVE_REVISION_TEXT, 'proj-1');
    check('L18 orkestrasi: pratinjau Gate 3 jaring membawa total benar', netPreview.after.estimatedTotal === netTotals.estimatedTotal);
  }
  const aiGoodText =
    '```json\n' + JSON.stringify({ changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 60, reason: 'x' }], notes: [] }) + '\n```';
  const aiOutcome = applyUniversalRevisionFromReply(liveVillaDraft, aiGoodText, LIVE_REVISION_TEXT, 'id', {});
  check('L18 orkestrasi: rencana AI terpetakan → jaring TIDAK menyala (60, bukan 40)', aiOutcome.source === 'ai' && (aiOutcome.result?.applied[0]?.detail.includes('60') ?? false));
  const judgeOutcome = applyUniversalRevisionFromReply(liveVillaDraft, 'tidak ada rencana', 'ganti item termahal dengan yang lebih murah', 'id', {});
  check('L18 orkestrasi: revisi penilaian tanpa rencana AI → gagal jujur, bukan karangan jaring', judgeOutcome.kind === 'failed' && extractExplicitUniversalRevisionPlan(liveVillaDraft, 'ganti item termahal dengan yang lebih murah') === null);
  check('L18 orkestrasi: gagal penilaian = pesan rencana tak terbaca', (judgeOutcome.message ?? '').includes('tidak mengembalikan rencana'));
  const providerOutcome = applyUniversalRevisionFromReply(liveVillaDraft, '', 'ganti item termahal dengan yang lebih murah', 'id', { callFailed: true });
  check('L18 orkestrasi: kegagalan panggilan = pesan panggilan gagal', (providerOutcome.message ?? '').includes('Panggilan AI'));
  const truncOutcome = applyUniversalRevisionFromReply(liveVillaDraft, aiGoodText, 'ganti item termahal dengan yang lebih murah', 'id', { truncated: true });
  check('L18 orkestrasi: balasan terpotong = pesan terpotong (rencana parsial tidak diterapkan diam-diam)', truncOutcome.kind === 'failed' && (truncOutcome.message ?? '').includes('terpotong'));
  const unmappableOutcome = applyUniversalRevisionFromReply(
    liveVillaDraft,
    '```json\n' + JSON.stringify({ changes: [{ item: 'Marmer Italia Impor', action: 'setPrice', newUnitPrice: 900000, priceAssumption: true }], notes: [] }) + '\n```',
    'ganti marmer italia',
    'id',
    {},
  );
  check('L18 orkestrasi: rencana sah tapi 0 terpetakan = fallback tak-terpetakan per item', unmappableOutcome.kind === 'failed' && (unmappableOutcome.message ?? '').includes('tidak ada di draft'));
  const cfMsg = revisionCallFailureMessage(liveVillaDraft.title, LIVE_REVISION_TEXT, 'id', 'provider');
  const fbMsg = universalDraftRevisionFallbackMessage(liveVillaDraft, LIVE_REVISION_TEXT, 'id', []);
  check('L18 pesan: kegagalan panggilan BERBEDA dari tak-terpetakan', cfMsg !== fbMsg && cfMsg.includes('Panggilan AI') && fbMsg.includes('tidak memuat perubahan'));
  check('L18 pesan: pengungkapan jaring menyebut instruksi eksplisit', explicitNetDisclosure('id').includes('instruksi eksplisit Anda'));
  check('L18 pesan: tanpa stall di pesan baru', isRevisionStallText(cfMsg) === false && isRevisionStallText(explicitNetDisclosure('id')) === false);
}
if (t36) {
  const directNetOutcome = applyDirectRevisionFromReply(t36, 'garbage', 'beton ganti K-200', 'id', {});
  check('L18 direct: balasan sampah + klausa mutu eksplisit → jaring setGrade', directNetOutcome.kind === 'applied' && directNetOutcome.source === 'explicit-net');
  check('L18 direct: jaring direct tidak mengarang revisi penilaian', extractExplicitDirectRevisionPlan(t36, 'turunkan kualitas yang mahal tapi terbaik') === null);
}

console.log('== (j) Deterministik tunggal live18 ==');
if (liveVillaDraft) {
  const singlePreview = buildRevisionPreview(liveVillaDraft, 'kolam renang jadi 40m2', 'proj-1');
  check('L18 deterministik: "kolam renang jadi 40m2" → pratinjau (dulu unrecognized)', singlePreview.kind === 'preview');
  const compoundGuard = buildRevisionPreview(liveVillaDraft, 'kolam jadi 40m2, keramik diganti', 'proj-1');
  check('L18 deterministik: majemuk tak tertelan cabang ukuran (unrecognized → rencana AI)', compoundGuard.kind === 'unrecognized');
}

console.log('== (k) MINOR live18: hitungan pengungkapan = baris tabel bermutu target ==');
if (liveVillaDraft) {
  const target250 = parseConcreteGradeTarget('K-250')!;
  const shownRows = countItemsAtConcreteGrade(liveVillaItems.map((it) => it.description), target250);
  const disclosure = (liveVillaDraft.assumptions ?? []).find((a) => /Mutu beton.*K-250/.test(a)) ?? '';
  const disclosed = Number(disclosure.match(/diterapkan ke (\d+) item/)?.[1] ?? -1);
  check('L18 minor: pengungkapan universal = baris tabel K-250', disclosed === shownRows && shownRows === 1);
}
if (t36Grade) {
  const target250 = parseConcreteGradeTarget('K-250')!;
  const shownRows = countItemsAtConcreteGrade(t36Grade.calc.items.map((it) => it.name), target250);
  const disclosure = (t36Grade.warnings ?? []).find((w) => w.includes('Mutu beton K-250')) ?? '';
  const disclosed = Number(disclosure.match(/diterapkan ke (\d+) item/)?.[1] ?? -1);
  // FIX37-8: balok lantai + tangga kini dikeluarkan dari rumah
  // 1 lantai (eksklusi kondisional engine) — baris bermutu K-250
  // tinggal 3 (sloof, kolom, ring balok). Invarian yang dijaga
  // tetap: pengungkapan == baris tabel tampil (3 == 3 terverifikasi).
  check('L18 minor: pengungkapan direct = baris tabel K-250', disclosed === shownRows && shownRows === 3);
}

/* ================================================================== */
/* SISA 2/3/4 live19 (2026-12-02) — gypsum hilang, wording mutu,      */
/* basis kolam tak konsisten pada pratinjau Push #19                  */
/* ================================================================== */

console.log('== (l) Sisa 2: dua material dinding — pemetaan/pembelahan + akuntansi klausa ==');
check('S2 routing: "dinding pakai batako dan gypsum" butuh rencana', universalRevisionNeedsPlan('dinding pakai batako dan gypsum') === true);
if (liveVillaDraft) {
  // Rencana AI hanya memuat batako (cacat live19 persis) — mesin
  // melengkapi gypsum dari instruksi eksplisit: dinding 950 m²
  // dibelah 800 (cat eksterior) + 150.
  const aiOneWall: DraftRevisionPlan = {
    changes: [
      { itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 },
      { item: 'beton', action: 'setGrade', newGrade: 'K-200' },
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'batako', newName: 'Pasangan Dinding Batako t=10 cm' },
      { item: ceramicItem?.description ?? 'Lantai Ubin Granit 60x60 Ruang Utama', action: 'setSpec', newSpec: 'keramik 60x60 murah', newName: 'Lantai Keramik 60x60 cm Ekonomis', newUnitPrice: 120000, priceAssumption: true },
    ],
    notes: [],
  };
  const s2 = applyUniversalDraftRevisionPlan(liveVillaDraft, aiOneWall, { rawText: LIVE_REVISION_TEXT });
  const s2Items = effectiveItems(s2.candidate);
  const s2Batako = s2Items.find((it) => it.description === 'Pasangan Dinding Batako t=10 cm');
  const s2Gypsum = s2Items.find((it) => it.description === 'Partisi Gypsum t=10 cm');
  check('S2: gypsum dilengkapi mesin (baris Partisi Gypsum ada)', s2Gypsum != null);
  check('S2: pembelahan 800 + 150 = 950 m² asal', s2Batako?.volume === 800 && s2Gypsum?.volume === 150);
  check('S2: harga baris belah resmi AHSP (225.677 / 471.536)', s2Batako?.unitPrice === 225677 && s2Gypsum?.unitPrice === 471536);
  check(
    'S2: pratinjau menyebut pembelahan + proporsi terlabel',
    s2.changesSummary.some((s) => s.includes('dibelah menjadi dua baris') && s.includes('proporsi dari data draft') && s.includes('asumsi terlabel')),
  );
  check('S2: gypsum tidak lagi "Tidak diterapkan"', !s2.changesSummary.some((s) => s.startsWith('Tidak diterapkan:') && /gypsum/i.test(s)));
  const s2Totals = computeTotals(s2.candidate);
  const s2Sum = s2Items.filter((it) => isPriceValidForTotal(it)).reduce((s, it) => s + it.volume * (it.unitPrice as number), 0);
  check('S2: total sesudah belah konsisten Σ volume×harga', Math.abs(s2Totals.estimatedTotal - s2Sum) < 1);
  // Rencana AI dua setSpec pada item sama → belah, bukan timpa.
  const aiTwoWall: DraftRevisionPlan = {
    changes: [
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'batako', newName: 'Pasangan Dinding Batako t=10 cm' },
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'gypsum', newName: 'Partisi Gypsum t=10 cm' },
    ],
    notes: [],
  };
  const s2b = applyUniversalDraftRevisionPlan(liveVillaDraft, aiTwoWall, { rawText: 'dinding pakai batako dan gypsum' });
  const s2bItems = effectiveItems(s2b.candidate);
  check(
    'S2: dua setSpec item sama → dua baris (bukan timpa)',
    s2bItems.some((it) => it.description === 'Pasangan Dinding Batako t=10 cm') &&
      s2bItems.some((it) => it.description === 'Partisi Gypsum t=10 cm'),
  );
  // Klausa tak terpetakan disebut eksplisit, klausa lain tetap jalan.
  const partialPlan: DraftRevisionPlan = {
    changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 }],
    notes: [],
  };
  const s2c = applyUniversalDraftRevisionPlan(liveVillaDraft, partialPlan, { rawText: 'kolam renang jadi 40m2, beton ganti K-200' });
  check('S2: klausa lain tetap diterapkan (skala kolam jalan)', s2c.applied.length === 1);
  check(
    'S2: klausa mutu disebut "Tidak diterapkan" + alasan di pratinjau',
    s2c.changesSummary.some((s) => s.startsWith('Tidak diterapkan: beton —')),
  );
  // Catatan rencana tak-terpetakan kini tampil di pratinjau.
  const notedPlan: DraftRevisionPlan = {
    changes: [{ item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'batako', newName: 'Pasangan Dinding Batako t=10 cm' }],
    notes: ['Marmer Italia: tidak ada item marmer di draft — tidak dipetakan'],
  };
  const s2d = applyUniversalDraftRevisionPlan(liveVillaDraft, notedPlan, { rawText: 'dinding pakai batako' });
  check('S2: catatan tak-terpetakan tampil sebagai Tidak diterapkan', s2d.changesSummary.some((s) => s.startsWith('Tidak diterapkan: Marmer Italia')));

  // Ratifikasi owner 2026-12-03: proporsi belah dari data di-clamp
  // kewajaran 10–90%. Data ekstrem tidak menghasilkan belahan
  // absurd; Σ volume tetap utuh; basis menyebut clamp + angka mentah.
  const cloneWithPaintVolume = (paintVolume: number) => {
    const clone = JSON.parse(JSON.stringify(liveVillaDraft));
    for (const part of clone.parts ?? []) {
      for (const it of part.generation?.items ?? []) {
        if (/pengecatan.*eksterior|cat.*eksterior/i.test(it.description ?? '')) it.volume = paintVolume;
      }
    }
    return clone;
  };
  const clampPlan: DraftRevisionPlan = {
    changes: [
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'batako', newName: 'Pasangan Dinding Batako t=10 cm' },
      { item: wallItem?.description ?? 'Dinding Bata Ringan t=10 cm', action: 'setSpec', newSpec: 'gypsum', newName: 'Partisi Gypsum t=10 cm' },
    ],
    notes: [],
  };
  // Cat eksterior 941 dari dinding 950 (99%) → clamp 90/10.
  const hiOut = applyUniversalDraftRevisionPlan(cloneWithPaintVolume(941), clampPlan, { rawText: 'dinding pakai batako dan gypsum' });
  const hiItems = effectiveItems(hiOut.candidate);
  const hiBatako = hiItems.find((it) => it.description === 'Pasangan Dinding Batako t=10 cm');
  const hiGypsum = hiItems.find((it) => it.description === 'Partisi Gypsum t=10 cm');
  check('CLAMP: data 99% dibelah 855 + 95 (90/10), bukan 99/1',
    hiBatako?.volume === 855 && hiGypsum?.volume === 95,
    `batako=${hiBatako?.volume} gypsum=${hiGypsum?.volume}`);
  check('CLAMP: Σ volume tetap 950 m²',
    (hiBatako?.volume ?? 0) + (hiGypsum?.volume ?? 0) === 950);
  check('CLAMP: basis menyebut clamp 10–90% + data mentah 99%',
    hiOut.changesSummary.some((s) => s.includes('dibatasi kewajaran 10–90%') && s.includes('99')),
    JSON.stringify(hiOut.changesSummary));
  // Cat eksterior 19 dari dinding 950 (2%) → clamp 10/90.
  const loOut = applyUniversalDraftRevisionPlan(cloneWithPaintVolume(19), clampPlan, { rawText: 'dinding pakai batako dan gypsum' });
  const loItems = effectiveItems(loOut.candidate);
  const loBatako = loItems.find((it) => it.description === 'Pasangan Dinding Batako t=10 cm');
  const loGypsum = loItems.find((it) => it.description === 'Partisi Gypsum t=10 cm');
  check('CLAMP: data 2% dibelah 95 + 855 (10/90)',
    loBatako?.volume === 95 && loGypsum?.volume === 855,
    `batako=${loBatako?.volume} gypsum=${loGypsum?.volume}`);
  check('CLAMP: Σ volume tetap 950 m² (bawah)',
    (loBatako?.volume ?? 0) + (loGypsum?.volume ?? 0) === 950);
  check('CLAMP: basis bawah menyebut clamp + data mentah 2%',
    loOut.changesSummary.some((s) => s.includes('dibatasi kewajaran 10–90%') && s.includes('2%')),
    JSON.stringify(loOut.changesSummary));
  // Data normal 84,2% TIDAK di-clamp (S2 di atas: 800 + 150).
  check('CLAMP: data normal 84,2% tanpa teks clamp',
    !s2.changesSummary.some((s) => s.includes('dibatasi kewajaran')));
}
if (t36) {
  // Jalur direct: dinding T36 114 m² dibelah 78 + 36 (cat eksterior).
  const dNet = extractExplicitDirectRevisionPlan(t36, 'dinding pakai batako dan gypsum');
  check('S2 direct: jaring direct = 2 setSpec dinding', dNet?.changes.length === 2);
  const dOut = dNet ? applyDraftRevisionPlan(t36, dNet, { rawText: 'dinding pakai batako dan gypsum' }) : null;
  const dItems = dOut?.revised.fullAiCompletion?.items ?? [];
  const dBatako = dItems.find((it) => /batako/i.test(it.name) && /dinding/i.test(it.name));
  const dGypsum = dItems.find((it) => /partisi gypsum/i.test(it.name));
  check('S2 direct: dua baris dinding 78 + 36 = 114 m²', dBatako?.volume === 78 && dGypsum?.volume === 36);
  check('S2 direct: harga gypsum resmi 471.536, batako berharga > 0', dGypsum?.unitPrice === 471536 && (dBatako?.unitPrice ?? 0) > 0);
  const dMsg = dOut ? formatDraftRevisionMessage(dOut.revised, dOut.applied, dOut.unapplied, 'id') : '';
  check('S2 direct: pesan menyebut pembelahan', dMsg.includes('dibelah menjadi dua baris'));
  const dSum = dItems.reduce((s, it) => s + (typeof it.totalPrice === 'number' ? it.totalPrice : 0), 0);
  check('S2 direct: total revisi = Σ totalPrice baris', dOut?.revised.fullAiCompletion?.summary.estimatedTotal === dSum);
}

console.log('== (m) Sisa 3: wording hitungan mutu menyebut kesetaraan f\'c ==');
if (liveVillaDraft) {
  const disclosure250 = (liveVillaDraft.assumptions ?? []).find((a) => /Mutu beton.*K-250/.test(a)) ?? '';
  check(
    'S3: asumsi villa = "1 item struktural bermutu K-250 (0 berlabel K-250 + 1 berlabel f\'c 21 MPa setara)"',
    disclosure250.includes("1 item struktural bermutu K-250 (0 berlabel K-250 + 1 berlabel f'c 21 MPa setara)"),
  );
  const s3Plan: DraftRevisionPlan = { changes: [{ item: 'beton', action: 'setGrade', newGrade: 'K-200' }], notes: [] };
  const s3 = applyUniversalDraftRevisionPlan(liveVillaDraft, s3Plan, { rawText: 'beton ganti K-200' });
  check(
    'S3: detail revisi K-200 menyebut rincian label',
    s3.changesSummary.some((s) => s.includes("1 item struktural bermutu K-200 (0 berlabel K-200 + 1 berlabel f'c 17 MPa setara)")),
  );
}
if (t36Grade) {
  const disclosureDirect = (t36Grade.warnings ?? []).find((w) => w.includes('Mutu beton K-250')) ?? '';
  check('S3: pengungkapan direct menyebut rincian label', /item struktural bermutu K-250 \(/.test(disclosureDirect));
}

console.log('== (n) Sisa 4: basis luas paket konsisten pembuatan ↔ penskalaan ==');
{
  const villa85Res = buildUniversalDraft('Buatkan RAB villa 500 m2 kolam renang 85 m2, beton K-250', undefined, { projectId: 'proj-1' });
  const villa85 = villa85Res.kind === 'draft' ? villa85Res.draft : null;
  check('S4: draft villa kolam 85 terbentuk', villa85 != null);
  if (villa85) {
    const assumptions85 = villa85.assumptions ?? [];
    check('S4: basis paket terungkap 85 m²', assumptions85.some((a) => a.includes('Basis luas paket: 85 m²')));
    check('S4: pool_area gedung = 85 (bukan 500)', assumptions85.some((a) => a.includes('Luas Kolam Renang Pribadi = 85 m² (dari pesan Anda)')));
    check('S4: tidak ada klaim kolam 500 m²', !assumptions85.some((a) => a.includes('Luas Kolam Renang Pribadi = 500')));
    check('S4: basis gedung tetap 500 m²', assumptions85.some((a) => a.includes('Basis luas paket: 500 m²')));
    const poolPart85 = villa85.parts.find((p) => p.scope.id === 'olahraga');
    check('S4: luas tercapai paket kolam = 85', poolPart85 != null && Math.abs((partAchievedAreaM2(poolPart85) ?? 0) - 85) < 0.01);
    const scalePlan: DraftRevisionPlan = {
      changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 }],
      notes: [],
    };
    const scaled = applyUniversalDraftRevisionPlan(villa85, scalePlan, { rawText: 'kolam renang jadi 40m2' });
    check(
      'S4: pratinjau skala menyebut basis yang sama 85 → 40 (×0,47)',
      scaled.changesSummary.some((s) => s.includes('85 m² → 40 m² (×0,47)')),
    );
    const scaledItems = effectiveItems(scaled.candidate);
    const scaledTotals = computeTotals(scaled.candidate);
    const scaledSum = scaledItems.filter((it) => isPriceValidForTotal(it)).reduce((s, it) => s + it.volume * (it.unitPrice as number), 0);
    check('S4: total sesudah skala konsisten Σ volume×harga', Math.abs(scaledTotals.estimatedTotal - scaledSum) < 1);
    const scaledPool = scaled.candidate.parts.find((p) => p.scope.id === 'olahraga');
    check('S4: luas tercapai sesudah skala = 40', scaledPool != null && Math.abs((partAchievedAreaM2(scaledPool) ?? 0) - 40) < 0.01);
  }
  if (liveVillaDraft) {
    check(
      'S4: villa tanpa luas kolam — basis default ±312,5 terungkap',
      (liveVillaDraft.assumptions ?? []).some((a) => a.includes('±312,5 m²')),
    );
    const scaleDefault: DraftRevisionPlan = {
      changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 }],
      notes: [],
    };
    const scaledDefault = applyUniversalDraftRevisionPlan(liveVillaDraft, scaleDefault, { rawText: 'kolam renang jadi 40m2' });
    check('S4: skala dari basis default ×0,13 (40/312,5)', scaledDefault.changesSummary.some((s) => s.includes('312,5 m² → 40 m² (×0,13)')));
  }
}

console.log('== (o) SISA 1 live20: atribusi luas kolam — luas bangunan bukan luas kolam ==');
{
  // Teks komposit intake (generateFromUniversalContext menempelkan
  // fakta "(luas bangunan 500 m2)" sesudah teks pengguna) adalah
  // jalur live yang mencuri 500 ke kolam sebelum perbaikan.
  const composedRes = buildUniversalDraft(
    'Buatkan RAB villa 500 m2 dengan kolam renang, beton K-250 (luas bangunan 500 m2)',
    undefined,
    { projectId: 'proj-1' },
  );
  const composed = composedRes.kind === 'draft' ? composedRes.draft : null;
  check('S1-live20: draft teks komposit terbentuk', composed != null);
  if (composed) {
    const a = composed.assumptions ?? [];
    check('S1-live20: tidak ada klaim kolam 500 m² dari pesan', !a.some((x) => x.includes('Luas Kolam Renang Pribadi = 500')));
    check('S1-live20: tidak ada basis kolam 499,91', !a.some((x) => x.includes('499,91')));
    check('S1-live20: tidak ada panjang kolam turunan 31,62', !a.some((x) => x.includes('31,62')));
    check(
      'S1-live20: pool_area gedung = default 24 berlabel luas kolam tidak disebutkan',
      a.some((x) => x.includes('Luas Kolam Renang Pribadi memakai default template (24 m²)') && x.includes('luas kolam tidak disebutkan')),
    );
    check('S1-live20: basis kolam = default ±312,5 berlabel asumsi', a.some((x) => x.includes('±312,5 m²')));
    check('S1-live20: basis gedung tetap 500 m²', a.some((x) => x.includes('[Gedung & Bangunan] Basis luas paket: 500 m²')));
    check('S1-live20: scopeSpecs olahraga tanpa luas 500', composed.spec.scopeSpecs?.['olahraga']?.areaM2 == null);
    check('S1-live20: scopeSpecs gedung = 500', composed.spec.scopeSpecs?.['gedung']?.areaM2 === 500);
    // Revisi kolam→40 memakai basis default yang sama (×0,13).
    const scalePlan: DraftRevisionPlan = {
      changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 }],
      notes: [],
    };
    const scaled = applyUniversalDraftRevisionPlan(composed, scalePlan, { rawText: 'kolam renang jadi 40m2' });
    check('S1-live20: skala kolam 312,5 → 40 (×0,13)', scaled.changesSummary.some((s) => s.includes('312,5 m² → 40 m² (×0,13)')));
    const scaledTotals = computeTotals(scaled.candidate);
    const beforeTotals = computeTotals(composed);
    check('S1-live20: total villa berubah konsisten sesudah skala', scaledTotals.estimatedTotal < beforeTotals.estimatedTotal);
  }
  const explicit85Res = buildUniversalDraft(
    'Buatkan RAB villa 500 m2, kolam renang 85 m2 (luas bangunan 500 m2)',
    undefined,
    { projectId: 'proj-1' },
  );
  const explicit85 = explicit85Res.kind === 'draft' ? explicit85Res.draft : null;
  check('S1-live20: draft kolam eksplisit 85 terbentuk', explicit85 != null);
  if (explicit85) {
    const a = explicit85.assumptions ?? [];
    check('S1-live20: basis kolam 85 teratribusi pengguna', a.some((x) => x.includes('Basis luas paket: 85 m²')));
    check('S1-live20: pool_area gedung = 85 dari pesan', a.some((x) => x.includes('Luas Kolam Renang Pribadi = 85 m² (dari pesan Anda)')));
    check('S1-live20: scopeSpecs olahraga = 85', explicit85.spec.scopeSpecs?.['olahraga']?.areaM2 === 85);
  }
}

console.log('== (p) SISA 2 live20: keramik jadi granit 80x80 — jaring klausa + varian katalog ==');
if (liveVillaDraft) {
  const net80 = buildExplicitClausePlan(liveVillaDraft, 'keramik jadi granit 80x80');
  check('S2-live20: jaring mengenali klausa granit 80x80', net80 != null);
  check(
    'S2-live20: varian 80x80 tidak ada → catatan tidak ditemukan di katalog',
    (net80?.notes ?? []).some((n) => n.includes('keramik jadi granit 80x80') && n.includes('tidak ditemukan di katalog')),
  );
  // Panggilan rencana disimulasikan gagal (timeout) → pratinjau
  // jaring tampil, bukan pesan kegagalan total.
  const timeoutOutcome = applyUniversalRevisionFromReply(
    liveVillaDraft,
    'Request timed out',
    'keramik jadi granit 80x80',
    'id',
    { callFailed: true },
  );
  check('S2-live20: panggilan gagal → pratinjau jaring (bukan gagal total)', timeoutOutcome.kind === 'applied' && timeoutOutcome.source === 'explicit-net');
  check(
    'S2-live20: pratinjau menyebut Tidak diterapkan + varian tidak ditemukan',
    (timeoutOutcome.result?.changesSummary ?? []).some(
      (s) => s.startsWith('Tidak diterapkan: keramik jadi granit 80x80') && s.includes('tidak ditemukan di katalog'),
    ),
  );
  if (timeoutOutcome.result) {
    const pv = buildPlanRevisionPreview(liveVillaDraft, timeoutOutcome.result.candidate, 'keramik jadi granit 80x80', 'proj-1');
    check(
      'S2-live20: pratinjau Gate 3 membawa baris tidak-diterapkan, total tetap',
      pv.changes.some((c) => c.startsWith('Tidak diterapkan: keramik jadi granit 80x80')) &&
        pv.before.estimatedTotal === pv.after.estimatedTotal,
    );
  }
  // Varian yang ADA di katalog (granit 60x60) → jaring menerapkan
  // dengan harga katalog resmi.
  const net60Outcome = applyUniversalRevisionFromReply(liveVillaDraft, '', 'keramik jadi granit 60x60', 'id', { callFailed: true });
  check('S2-live20: granit 60x60 (varian katalog) diterapkan jaring', net60Outcome.kind === 'applied' && (net60Outcome.result?.applied.length ?? 0) === 1);
  check(
    'S2-live20: granit 60x60 berharga katalog resmi 3.9.5.3',
    (net60Outcome.result?.changesSummary ?? []).some((s) => s.includes('katalog AHSP resmi 3.9.5.3')),
  );
  // Klausa lain tetap jalan sementara granit 80x80 tidak diterapkan.
  const mixedOutcome = applyUniversalRevisionFromReply(
    liveVillaDraft,
    '',
    'keramik jadi granit 80x80, kolam renang jadi 40m2',
    'id',
    { callFailed: true },
  );
  check('S2-live20: majemuk — skala kolam jalan', (mixedOutcome.result?.applied.length ?? 0) >= 1);
  check(
    'S2-live20: majemuk — granit 80x80 disebut tidak diterapkan',
    (mixedOutcome.result?.changesSummary ?? []).some((s) => s.startsWith('Tidak diterapkan: keramik jadi granit 80x80')),
  );
  // Rencana AI yang mengabaikan klausa granit → akuntansi klausa
  // menyebutnya tidak diterapkan beralasan katalog.
  const aiIgnorePlan: DraftRevisionPlan = {
    changes: [{ itemId: 'pkg:olahraga', item: 'Fasilitas Olahraga', action: 'scaleScope', newAreaM2: 40 }],
    notes: [],
  };
  const aiIgnoreApplied = applyUniversalDraftRevisionPlan(liveVillaDraft, aiIgnorePlan, {
    rawText: 'keramik jadi granit 80x80, kolam renang jadi 40m2',
  });
  check(
    'S2-live20: akuntansi klausa — granit 80x80 tidak diterapkan beralasan katalog',
    aiIgnoreApplied.unapplied.some(
      (u) => u.change.item === 'keramik jadi granit 80x80' && u.reason.includes('tidak ditemukan di katalog'),
    ),
  );
  // Pesan kegagalan per kind terpin (lima kalimat berbeda).
  const kinds = ['provider', 'timeout', 'truncated', 'held', 'unreadable'] as const;
  const heads = kinds.map((k) => revisionCallFailureMessage(liveVillaDraft.title, 'keramik jadi granit 80x80', 'id', k).split('\n')[0]);
  check('S2-live20: lima pesan kegagalan berbeda per kind', new Set(heads).size === 5);
  check('S2-live20: pesan timeout menyebut timeout', heads[1].includes('timeout'));
  const timeoutMsgOutcome = applyUniversalRevisionFromReply(liveVillaDraft, 'gateway timed out', 'ganti item termahal dengan yang lebih murah', 'id', { callFailed: true });
  check('S2-live20: teks timeout service → kind timeout', (timeoutMsgOutcome.message ?? '').includes('tidak merespons tepat waktu (timeout)'));
}

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
