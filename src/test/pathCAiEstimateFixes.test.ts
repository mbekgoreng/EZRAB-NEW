/**
 * JALUR C — SUITE REGRESI PERBAIKAN AUDIT 2026-11-30
 * ==================================================
 * Dijalankan via: npx --yes tsx src/test/pathCAiEstimateFixes.test.ts
 * (gaya suite aiEstimateQuantitySanity.test.ts — skrip asersi tsx polos.)
 *
 * C-01 (aiEstimateCalculator): item SUSPICIOUS katastropik yang gate-nya
 * tolak (acceptedQuantity null — "tidak otomatis masuk total tanpa
 * tinjauan") tidak boleh masuk grand total lewat fallback
 * `acceptedQuantity ?? quantity`. Terbukti probe C3: dinding 2000 m²
 * × Rp135.000 = Rp270.000.000 lolos ke total sebelum perbaikan.
 *
 * C-03 (aiEstimateSanityCheck): satuan superscript ('m²'/'m³', bawaan
 * inventory engine + jawaban LLM) harus dinormalisasi sebelum
 * dibandingkan dengan EXPECTED_UNIT_MAP / priceRanges (ASCII). Sebelum
 * perbaikan: (a) semua item m²/m³ sah kena UNIT_MISMATCH palsu, dan
 * (b) checkExtremePrices / checkExtremeQuantities TIDAK PERNAH berjalan
 * untuk m²/m³ — penjaga harga-karangan LLM buta untuk satuan tersering.
 *
 * C-05 (pagesProcessed, aiEstimatePipeline + DedAnalysisDashboard):
 * TIDAK diuji di suite ini (butuh PDF + stub LLM) — diverifikasi via
 * probe C2 (/tmp/ded-audit-pathc/probe-c2.ts): FAST Ibu Dida menghasilkan
 * pagesProcessed=14 dengan totalPagesRead=54.
 */

import { strict as assert } from 'node:assert';
import {
  AiEstimateWorkItem,
  QuantitySanityGate,
  AiEstimateCalculator,
  AiEstimateSanityCheck,
} from '../ai-estimate';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, fn: () => void) {
  try {
    fn();
    console.log(`  [PASS] ${label}`);
    passed++;
  } catch (err: any) {
    console.error(`  [FAIL] ${label}`);
    console.error(`         ${err.message || err}`);
    failures.push(label);
    failed++;
  }
}

function createItem(overrides: Partial<AiEstimateWorkItem> = {}): AiEstimateWorkItem {
  return {
    id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    category: 'Struktur',
    workName: 'Pasangan Dinding Bata',
    description: 'Dinding bata',
    rawQuantity: null,
    acceptedQuantity: null,
    quantity: null,
    unit: 'm²',
    quantityStatus: 'UNRESOLVED',
    priceStatus: 'PRICE_ESTIMATED',
    estimatedUnitPrice: 135_000,
    estimatedSubtotal: null,
    quantitySource: 'DED_GEOMETRIC',
    priceSource: 'AI_ESTIMATE',
    confidence: 'MEDIUM',
    detectionType: 'DRAWING_CONFIRMED',
    detectionStatus: 'DETECTED',
    assumptions: [],
    sourcePages: [2],
    provenance: {
      quantitySource: 'DED_GEOMETRIC',
      priceSource: 'AI_ESTIMATE',
      subtotalSource: 'UNRESOLVED',
      totalSource: 'UNRESOLVED',
    },
    warnings: [],
    ...overrides,
  } as AiEstimateWorkItem;
}

console.log('\n=== JALUR C — REGRESI C-01 (SUSPICIOUS katastropik di luar total) ===\n');

check('C-01: dinding 2000 m² SUSPICIOUS (acceptedQuantity null) -> subtotal null', () => {
  const item = createItem({
    workName: 'Pasangan Dinding Bata',
    quantity: 2000,
    unit: 'm²',
    estimatedUnitPrice: 135_000,
  });
  QuantitySanityGate.evaluateItem(item);
  assert.equal(item.quantityStatus, 'SUSPICIOUS');
  assert.equal(item.acceptedQuantity, null, 'Gate menolak kuantitas ini');
  assert.equal(item.quantity, 2000, 'Kuantitas mentah tetap terlihat untuk tinjauan');
  AiEstimateCalculator.calculateAllSubtotals([item]);
  assert.equal(item.subtotal, null, 'Subtotal harus null — tidak masuk total');
  assert.equal(AiEstimateCalculator.calculateGrandTotal([item]), 0);
});

check('C-01: grand total hanya menjumlah item valid bila ada SUSPICIOUS katastropik', () => {
  const sus = createItem({ workName: 'Pasangan Dinding Bata', quantity: 2000, unit: 'm²', estimatedUnitPrice: 135_000 });
  const valid = createItem({ workName: 'Pondasi Batu Kali', quantity: 24.8, unit: 'm³', estimatedUnitPrice: 950_000 });
  QuantitySanityGate.evaluateAll([sus, valid]);
  AiEstimateCalculator.calculateAllSubtotals([sus, valid]);
  // Hanya pondasi: 24.8 × 950.000 = 23.560.000 (dinding 270 jt TIDAK ikut)
  assert.equal(AiEstimateCalculator.calculateGrandTotal([sus, valid]), 23_560_000);
});

check('C-01: SUSPICIOUS ringan (di atas normalMax, di bawah catastrophic) TETAP masuk total', () => {
  const item = createItem({
    workName: 'Pasangan Dinding Bata',
    quantity: 700, // normalMax dinding 600, catastrophicLimit 1500
    unit: 'm²',
    estimatedUnitPrice: 135_000,
  });
  QuantitySanityGate.evaluateItem(item);
  assert.equal(item.quantityStatus, 'SUSPICIOUS');
  assert.equal(item.acceptedQuantity, 700);
  AiEstimateCalculator.calculateAllSubtotals([item]);
  assert.equal(item.subtotal, 700 * 135_000);
});

check('C-01: item yang tidak pernah melewati gate (acceptedQuantity undefined) tetap memakai fallback quantity', () => {
  const item = createItem({
    workName: 'Pekerjaan Pembersihan Lahan',
    quantity: 120,
    unit: 'm²',
    estimatedUnitPrice: 15_000,
  });
  delete (item as any).acceptedQuantity;
  delete (item as any).quantityStatus;
  AiEstimateCalculator.calculateAllSubtotals([item]);
  assert.equal(item.subtotal, 120 * 15_000);
});

check('C-01: BLOCKED_FROM_TOTAL tetap null (tidak ada regresi)', () => {
  const item = createItem({
    workName: 'Pekerjaan Ring Balk Beton Bertulang',
    quantity: 60_000_000,
    unit: 'm³',
    estimatedUnitPrice: 4_500_000,
  });
  QuantitySanityGate.evaluateItem(item);
  assert.equal(item.quantityStatus, 'BLOCKED_FROM_TOTAL');
  AiEstimateCalculator.calculateAllSubtotals([item]);
  assert.equal(item.subtotal, null);
});

console.log('\n=== JALUR C — REGRESI C-03 (normalisasi satuan sanity check) ===\n');

check('C-03: normalizeUnitForCheck memetakan superscript/alias', () => {
  const n = AiEstimateSanityCheck.normalizeUnitForCheck;
  assert.equal(n('m²'), 'm2');
  assert.equal(n('m³'), 'm3');
  assert.equal(n(' m³ '), 'm3');
  assert.equal(n('M²'), 'm2');
  assert.equal(n('buah'), 'bh');
  assert.equal(n('Buah'), 'bh');
  assert.equal(n('m’'), "m'");
  assert.equal(n('kg'), 'kg');
  assert.equal(n('titik'), 'titik');
});

check('C-03: tidak ada lagi UNIT_MISMATCH palsu untuk satuan superscript yang sah', () => {
  const items = [
    createItem({ workName: 'Beton Sloof 15x20', unit: 'm³' }),
    createItem({ workName: 'Pasangan Dinding Bata', unit: 'm²' }),
    createItem({ workName: 'Pekerjaan Pembesian Kolom', unit: 'kg' }),
    createItem({ workName: 'Pekerjaan Plesteran Dinding', unit: 'm²' }),
  ];
  const warnings = AiEstimateSanityCheck.checkUnitMismatches(items);
  assert.equal(warnings.length, 0, `Harus 0, dapat: ${warnings.map((w) => w.message).join(' | ')}`);
});

check('C-03: UNIT_MISMATCH asli tetap terdeteksi (beton dalam kg)', () => {
  const items = [createItem({ workName: 'Cor Beton Pondasi Plat', unit: 'kg' })];
  const warnings = AiEstimateSanityCheck.checkUnitMismatches(items);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].type, 'UNIT_MISMATCH');
});

check('C-03: EXTREME_PRICE kini menangkap harga ekstrem untuk m² (dulu buta)', () => {
  // Sebelum perbaikan: priceRanges['m²'] undefined -> tanpa peringatan
  // apa pun. Batas kode m² maks Rp2.000.000 — pakai Rp2.500.000 agar
  // melewatinya. CATATAN JUJUR: harga karangan probe C3 (Rp1.900.000/m²)
  // MASIH lolos batas kode yang lebar ini — normalisasi menghidupkan
  // kembali lookup-nya, tapi ambang batasnya sendiri soal keputusan
  // produk (C-08, terbuka), bukan bagian perbaikan ini.
  const items = [createItem({ workName: 'Pasangan Dinding Bata Merah', unit: 'm²', estimatedUnitPrice: 2_500_000 })];
  const warnings = AiEstimateSanityCheck.checkExtremePrices(items);
  assert.ok(warnings.length > 0, 'Harga ekstrem m² harus diperingatkan');
  assert.equal(warnings[0].type, 'EXTREME_PRICE');
  assert.equal(warnings[0].level, 'CRITICAL');
});

check('C-03: EXTREME_PRICE kini menangkap harga ekstrem untuk m³ (dulu buta)', () => {
  // Batas kode m³ maks Rp20.000.000 — pakai Rp25.000.000. Harga karangan
  // probe C3 (Rp5.000.000/m³) masih lolos batas lebar ini (lihat C-08).
  const items = [createItem({ workName: 'Galian Tanah Biasa', unit: 'm³', estimatedUnitPrice: 25_000_000 })];
  const warnings = AiEstimateSanityCheck.checkExtremePrices(items);
  assert.ok(warnings.length > 0, 'Harga ekstrem m³ harus diperingatkan');
  assert.equal(warnings[0].type, 'EXTREME_PRICE');
});

check('C-03: harga wajar m²/m³ tidak diperingatkan', () => {
  const items = [
    createItem({ workName: 'Pasangan Dinding Bata Merah', unit: 'm²', estimatedUnitPrice: 135_000 }),
    createItem({ workName: 'Beton Sloof 15x20', unit: 'm³', estimatedUnitPrice: 4_200_000 }),
  ];
  const warnings = AiEstimateSanityCheck.checkExtremePrices(items);
  assert.equal(warnings.length, 0);
});

check('C-03: EXTREME_QUANTITY kini menangkap volume m³ superscript yang besar', () => {
  // Sebelum perbaikan: unitLower 'm³' !== 'm3' -> tanpa peringatan.
  const items = [createItem({ workName: 'Beton Sloof', unit: 'm³', quantity: 600 })];
  const warnings = AiEstimateSanityCheck.checkExtremeQuantities(items);
  assert.ok(warnings.some((w) => w.type === 'EXTREME_QUANTITY'), 'Volume 600 m³ harus diperingatkan');
});

console.log('\n======================================================');
console.log(`TOTAL: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
if (failed > 0) {
  console.error('\nFailed tests:', failures);
  process.exit(1);
} else {
  console.log('ALL PATH-C FIX REGRESSION TESTS PASSED!');
  console.log('======================================================\n');
}
