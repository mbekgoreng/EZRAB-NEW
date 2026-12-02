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
  buildUniversalDraftRevisionPrompt,
  applyUniversalDraftRevisionPlan,
  universalDraftRevisionFallbackMessage,
  universalRevisionNeedsPlan,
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
} from '../ai-tools/ezrab-ai/universalRab';
import { buildPlanRevisionPreview } from '../ai-tools/ezrab-ai/draftRevision';
import {
  captureDisplayedDraft,
  currentSlotFingerprints,
  getConversationDraft,
  recordConversationDraft,
  resetConversationDraftRegistryForTest,
  seedConversationDraftFromMessages,
} from '../ai-tools/ezrab-ai/conversationDraft';
import { isStructuralConcreteItem } from '../ai-tools/ezrab-ai/concreteGradeParse';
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
check('A3: ada item beton struktural', structural.length >= 5);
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
const ceramicItem = liveVillaItems.find(
  (it) => /keramik/i.test(it.description) && it.__partScope === 'Gedung & Bangunan',
);
const wallItem = liveVillaItems.find((it) => /pasangan dinding/i.test(it.description));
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
        item: wallItem?.description ?? 'Pasangan Dinding Bata Ringan t=10 cm',
        action: 'setSpec',
        newSpec: 'batako',
        newName: 'Pasangan Dinding Batako t=10 cm',
        reason: 'dinding pakai batako',
      },
      {
        item: ceramicItem?.description ?? 'Lantai Keramik',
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

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
