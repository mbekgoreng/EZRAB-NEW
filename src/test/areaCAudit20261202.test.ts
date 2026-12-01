/**
 * Audit Area C 2026-12-02 — regresi perbaikan Chat AI / DED / Document AI.
 *
 * C-A: gerbang jawaban tersusun tanpa figure grounding menolak angka
 *      Rp/IDR karangan (prompt tanpa uang tidak boleh melahirkan angka uang).
 * C-B: sisa budget advisory dari total PARSIAL ditandai sementara.
 * C-C: durasi reveal streaming dibatasi (tombol aksi tidak tertahan ±19 dtk).
 * C-D: finalisasi Full AI tidak bisa diulang sesudah remount (prop finalized
 *      + targetProjectId ditulis balik ke sesi).
 * C-E: peringatan cakupan Jalur C + halaman tanpa elemen terbaca masuk
 *      output.warnings (bukan hanya console).
 * C-F: ejaan satuan model ("meter", "meter kubik", "Meter Persegi") tidak
 *      membypass validasi bentuk kuantitas.
 * C-G: mapper RAB/BOQ dokumen tidak mengarang kuantitas 1 / satuan LS /
 *      harga sentinel 0; jumlah dihitung ulang deterministik.
 * C-H: kesiapan Kurva-S wizard menuntut rencana berbobot positif.
 */
import { readFileSync } from 'node:fs';
import { composedReplyPassesGate } from '../ai-tools/ezrab-ai/composedReply';
import { formatBudgetAdvisoryMessage, buildBudgetAdvisoryFullAiPrompt } from '../ai-tools/ezrab-ai/budgetAdvisory';
import { buildRevealPlan } from '../ai-tools/ezrab-ai/streamingReveal';
import { shapeForUnit, normalizeUnit } from '../ai-tools/ded-ai-estimate/quantity';
import { validateQuantity } from '../ai-tools/ded-ai-estimate/calculator';
import { mapRabRows } from '../document-engine/integrations/rabIntegration';
import { mapBoqRows } from '../document-engine/integrations/boqIntegration';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  ✗ ${name} ${detail}`);
  }
}
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

console.log('== C-A — gerbang tersusun tanpa figure menolak angka uang karangan ==');
check('C-A1 figures kosong + "biayanya Rp150.000.000" → GAGAL gate',
  composedReplyPassesGate('Siap, saya perbarui. Estimasi biayanya Rp150.000.000 ya.', []) === false);
check('C-A2 figures kosong + teks tanpa uang → LOLOS (pin lama 9.8 utuh)',
  composedReplyPassesGate('Siap, saya perbarui: 2 lantai.', []) === true);
check('C-A3 figures kosong + "IDR 200,000,000" → GAGAL gate',
  composedReplyPassesGate('Updated. It will cost about IDR 200,000,000.', []) === false);
check('C-A4 figures terisi + angka grounding cocok → LOLOS (perilaku lama utuh)',
  composedReplyPassesGate('Total RAB Rp179.419.158 untuk budget Rp200.000.000.', [200000000, 179419158]) === true);
check('C-A5 kata "rupiah" tanpa digit tidak memicu penolakan',
  composedReplyPassesGate('Siap — belum ada angka rupiah yang bisa saya sebut dari data.', []) === true);

console.log('== C-B — sisa budget advisory PARSIAL ditandai sementara ==');
const partialComp: any = {
  budgetIdr: 200_000_000,
  floors: 1,
  floorsMentioned: false,
  fitting: [],
  primary: {
    label: 'Rumah Type 60', areaM2: 60, floors: 1, basisType: 60,
    totalRabCost: 179_419_158, totalDirectCost: 179_419_158, costPerM2: 2_990_319,
    itemCount: 38, unpricedCount: 3, totalStatus: 'INCOMPLETE',
    templateName: 'Rumah Tinggal Menengah Tipe 60 (1 Lantai)', region: 'DKI Jakarta',
    regionIsDefault: true, bedrooms: 3, bathrooms: 2, viaAreaAdaptation: false,
    buildParamText: 'buatkan rab rumah type 60 budget 200000000',
  },
  cheapest: null,
  smallestLadder: null,
  candidatesComputed: 5,
};
partialComp.fitting = [partialComp.primary];
partialComp.cheapest = partialComp.primary;
const msgPartial = formatBudgetAdvisoryMessage(partialComp, 'id');
check('C-B1 pesan ID: sisa budget ditandai sementara (total PARSIAL)',
  /Sisa budget: Rp20\.580\.842 \(sementara/.test(msgPartial), msgPartial.slice(0, 400));
const msgPartialEn = formatBudgetAdvisoryMessage(partialComp, 'en');
check('C-B2 pesan EN: remaining budget ditandai provisional',
  /Remaining budget: Rp20\.580\.842 \(provisional/.test(msgPartialEn), msgPartialEn.slice(0, 400));
const promptPartial = buildBudgetAdvisoryFullAiPrompt(partialComp, 'saya ada budget 200jt ingin membuat rumah', 'id');
check('C-B3 prompt grounding ID: sisa budget ditandai sementara',
  /sisa budget[^:\n]*: Rp20\.580\.842 \(sementara/i.test(promptPartial), promptPartial.slice(0, 300));
const completeComp: any = {
  ...partialComp,
  primary: { ...partialComp.primary, unpricedCount: 0, totalStatus: 'INDICATIVE' },
};
completeComp.fitting = [completeComp.primary];
completeComp.cheapest = completeComp.primary;
const msgComplete = formatBudgetAdvisoryMessage(completeComp, 'id');
check('C-B4 total lengkap: sisa budget TANPA penanda sementara (perilaku lama utuh)',
  msgComplete.includes('Sisa budget: Rp20.580.842.') && !msgComplete.includes('sementara —'), msgComplete.slice(0, 400));

console.log('== C-C — reveal streaming dibatasi durasinya ==');
const table = (n: number) => [
  `**Kelompok ${n}**`,
  '| No | Uraian | Volume | Satuan | Harga | Jumlah |',
  '|---|---|---|---|---|---|',
  ...Array.from({ length: 6 }, (_, i) => `| ${i + 1} | Item ${n}-${i + 1} | 10 | m2 | Rp100.000 | Rp1.000.000 |`),
  '',
].join('\n');
const bigReply = ['Berikut RAB-nya:', '', ...Array.from({ length: 14 }, (_, i) => table(i + 1)), 'Total: Rp84.000.000'].join('\n');
const plan = buildRevealPlan(bigReply);
const totalMs = plan.steps.reduce((a, s) => a + s.delayMs, 0);
check('C-C1 rencana reveal 14 tabel ≤ 8.000 ms total', totalMs <= 8000, `totalMs=${totalMs} steps=${plan.totalSteps}`);
check('C-C2 langkah reveal tetap ada (kata-per-kata tidak dimatikan)', plan.totalSteps > 50, `steps=${plan.totalSteps}`);
const smallPlan = buildRevealPlan('Halo, ada yang bisa dibantu?');
const smallMs = smallPlan.steps.reduce((a, s) => a + s.delayMs, 0);
check('C-C3 jawaban pendek tidak diperlambat cap (≤ 1.000 ms)', smallMs <= 1000, `smallMs=${smallMs}`);
const viewSrc = src('../ai-tools/ezrab-ai/view.tsx');
check('C-C4 gelembung streaming bisa diklik untuk menyelesaikan reveal',
  /onClick=\{finishStreamingRevealNow\}/.test(viewSrc));

console.log('== C-D — finalisasi Full AI tidak terulang sesudah remount ==');
const fullAiViewSrc = src('../ai-tools/ded-full-ai/FullAiResultView.tsx');
const dedViewSrc = src('../ai-tools/ded-ai-estimate/view.tsx');
check('C-D1 FullAiResultView menerima prop finalized',
  /finalized\?: boolean/.test(fullAiViewSrc));
check('C-D2 confirmed diinisialisasi dari prop finalized',
  /useState\(finalized\)|useState\(finalized \?\? false\)/.test(fullAiViewSrc));
check('C-D3 view DED meneruskan finalized ke FullAiResultView',
  /<FullAiResultView[\s\S]{0,400}finalized=\{finalized\}/.test(dedViewSrc));
check('C-D4 handler finalisasi menulis balik targetProjectId ke sesi',
  (dedViewSrc.match(/targetProjectId: projectId/g) || []).length >= 2,
  `occurrences=${(dedViewSrc.match(/targetProjectId: projectId/g) || []).length}`);

console.log('== C-E — peringatan Jalur C masuk output ==');
const pipeSrc = src('../ai-estimate/aiEstimatePipeline.ts');
check('C-E1 selection.warnings digabung ke warnings keluaran',
  /selection\.warnings\.map/.test(pipeSrc) && /PAGE_COVERAGE/.test(pipeSrc));
check('C-E2 halaman tanpa elemen terbaca diperingatkan (PAGE_READ_INCOMPLETE)',
  /PAGE_READ_INCOMPLETE/.test(pipeSrc));
check('C-E3 pesan seleksi kosong akurat untuk dokumen spesifikasi-saja',
  /hanya berisi ' \+\s*\n?\s*'lembar spesifikasi\/teks/.test(pipeSrc) || /hanya berisi lembar spesifikasi\/teks/.test(pipeSrc.replace(/'\s*\+\s*'/g, '')));

console.log('== C-F — ejaan satuan tidak membypass validasi bentuk ==');
check("C-F1 shapeForUnit('meter') = LENGTH", shapeForUnit('meter') === 'LENGTH');
check("C-F2 shapeForUnit('meter kubik') = VOLUME", shapeForUnit('meter kubik') === 'VOLUME');
check("C-F3 shapeForUnit('Meter Persegi') = AREA", shapeForUnit('Meter Persegi') === 'AREA');
check("C-F4 normalizeUnit('meter') = 'm'", normalizeUnit('meter') === 'm');
check('C-F5 kolom dalam "meter" DITOLAK (elemen volume)',
  validateQuantity({ name: 'Beton kolom K1', units: 'meter', quantity: 5, quantitySource: 'AI_INFERENCE' } as any).ok === false);
check('C-F6 dinding dalam "meter kubik" DITOLAK (elemen luas)',
  validateQuantity({ name: 'Pasangan dinding bata', units: 'meter kubik', quantity: 5, quantitySource: 'AI_INFERENCE' } as any).ok === false);
check('C-F7 beton kolom m³ tetap lolos (tanpa regresi)',
  validateQuantity({ name: 'Beton kolom K1', units: 'm3', quantity: 1.2, quantitySource: 'DED_GEOMETRIC' } as any).ok === true);
check('C-F8 kunci tanam buah tetap lolos sebagai COUNT',
  validateQuantity({ name: 'Kunci tanam', units: 'buah', quantity: 4, quantitySource: 'DED_EXPLICIT' } as any).ok === true);

console.log('== C-G — mapper dokumen tidak mengarang kuantitas/satuan/harga ==');
const [r1] = mapRabRows([{ description: 'Pekerjaan tanpa volume', unitPrice: 100000 } as any]);
check('C-G1 kuantitas hilang → null (bukan 1)', r1.quantity === null, JSON.stringify(r1));
check('C-G2 jumlah hilang → null (bukan 1×harga)', r1.amount === null, JSON.stringify(r1));
check("C-G3 satuan hilang → '' (bukan 'LS')", r1.unit === '', JSON.stringify(r1));
const [r2] = mapRabRows([{ description: 'Item sentinel', volume: 10, unit: 'm2', unitPrice: 0 } as any]);
check('C-G4 harga sentinel 0 → null + PRICE_UNRESOLVED',
  r2.unitPrice === null && r2.priceStatus === 'PRICE_UNRESOLVED' && r2.amount === null, JSON.stringify(r2));
const [r3] = mapRabRows([{ description: 'Item normal', volume: 10, unit: 'm2', unitPrice: 100000, totalPrice: 999 } as any]);
check('C-G5 jumlah dihitung ulang qty×harga (total basi 999 diabaikan)',
  r3.amount === 1_000_000, JSON.stringify(r3));
const [rLs] = mapRabRows([{ description: 'Item LS', volume: 1, unit: 'LS', unitPrice: 100, totalPrice: 777000 } as any]);
check('C-G5b item lump-sum: total sumber menang (pin batch4 B4-BOQ-4 utuh)',
  rLs.amount === 777000, JSON.stringify(rLs));
const [b1] = mapBoqRows([{ description: 'BOQ sentinel', qty: 3, unit: 'm3', unitPrice: 0 } as any]);
check('C-G6 BOQ: sentinel 0 → null + PRICE_UNRESOLVED + total null',
  b1.unitPrice === null && b1.priceStatus === 'PRICE_UNRESOLVED' && b1.total === null, JSON.stringify(b1));
const [b2] = mapBoqRows([{ description: 'BOQ normal', volume: 2.5, unit: 'm3', unitPrice: 200000 } as any]);
check('C-G7 BOQ normal: total = 500.000', b2.total === 500_000, JSON.stringify(b2));
const [rFree] = mapRabRows([{ description: 'Item gratis eksplisit', volume: 1, unit: 'bh', unitPrice: 0, priceStatus: 'PRICE_RESOLVED' } as any]);
check('C-G7b nol eksplisit PRICE_RESOLVED tetap 0 (pin phase2i2/batch4 utuh)',
  rFree.unitPrice === 0 && rFree.amount === 0 && rFree.priceStatus === 'PRICE_RESOLVED', JSON.stringify(rFree));
const xlsxSrc = src('../document-engine/exporters/xlsxGenerator.ts');
check('C-G8 XLSX: sel harga unresolved dikosongkan (bukan 0)',
  /isUnresolved \? '' : Number\(x\.unitPrice\)/.test(xlsxSrc));

console.log('== C-I — konverter Jalur C tidak mengarang satuan/bukti/label ==');
check("C-I1 satuan hilang tidak menjadi 'm2'", !/quantityUnit \|\| 'm2'/.test(pipeSrc));
check("C-I2 bukti halaman tidak dikarang 'DED Blueprint'",
  !/: 'DED Blueprint'/.test(pipeSrc) && /Tidak ada bukti halaman tercatat/.test(pipeSrc));
check('C-I3 label DED_GEOMETRIC hanya untuk confidence HIGH',
  /quantityConfidence === 'HIGH'[\s\S]{0,120}DED_GEOMETRIC/.test(pipeSrc));
check('C-I4 satuan tak terbaca diperingatkan per item', /Satuan pekerjaan tidak terbaca/.test(pipeSrc));

console.log('== C-H — kesiapan Kurva-S wizard butuh rencana positif ==');
const wizardSrc = src('../components/documents/DocumentPackageWizardModal.tsx');
check('C-H1 curveS readiness memakai plannedWeeklyPercent positif',
  /plannedWeeklyPercent/.test(wizardSrc) && !/curveS: kurvaSData\.length > 0/.test(wizardSrc));

console.log(`\nHASIL: ${passed} lulus, ${failed} gagal${failures.length ? ` — GAGAL: ${failures.join('; ')}` : ''}`);
process.exit(failed > 0 ? 1 : 0);
