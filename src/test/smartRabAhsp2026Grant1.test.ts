/**
 * EZRAB — SMART RAB → AHSP 2026 — GRANT 1 (PEMETAAN LANGSUNG) TEST SUITE
 *
 * Membuktikan penerapan §1 draf pemetaan (SE DJBK No. 47/SE/Dk/2026,
 * Lampiran VI AHSP Bidang Cipta Karya) ke `RabTemplateService`:
 *
 *  1. Plesteran 1:4 (komponen `c-plester`, template rumah) kini memakai kode
 *     AHSP 2026 kanonis 3.7.4 dan — lewat gerbang resmi yang sudah ada —
 *     ter-generate sebagai OFFICIAL_AHSP dengan harga DHSP persis draf
 *     Rp 56.784/m2 (resolver FULL 6/6, satuan m2 lolos unit-gate).
 *  2. Item di luar §1 TIDAK berubah: sloof `c-sloof` tetap A.4.1.1.2 /
 *     Rp 4.200.000 dan tetap REFERENCE (bukan resmi) — Grant 2/3 belum
 *     disetujui, jadi tidak boleh ikut terpetakan atau terhapus.
 *     [DIREVISI G2 2026-11-30 — lihat grup 3 baru di bawah: Grant 2/3
 *     kini dilaksanakan Kelompok G2 (audit template RAB 2026-11-30
 *     §3.2/§5.3): sloof dipetakan ke beton kanonis 2.2.1.4.5 (f'c 20)
 *     dengan tulangan/bekisting sebagai item sendiri; harga baked
 *     Rp 4.200.000 TETAP sebagai fallback referensi.]
 *  3. Kloset duduk `c-kloset` SENGAJA belum dipetakan (blocked, tercatat di
 *     laporan Grant 1): kode 3.18.3.1 di katalog kanonis bersatuan "buah"
 *     (komponen bersatuan "unit" → unit-gate gagal) dan komposisi resolver
 *     PARTIAL 4/6 — memaksakan kode hanya akan mengganti status menjadi
 *     UNIT_MISMATCH tanpa harga resmi. Tes ini mengunci keadaan itu agar
 *     tidak ada yang memetakannya diam-diam.
 *     [DIREVISI G2 2026-11-30 — lihat grup 4 baru: satuan komponen diubah
 *     ke "buah" sehingga unit-gate lolos; komposisi 3.18.3.1 terverifikasi
 *     FULL (6/6) pada probe G2, harga DHSP Rp 2.015.640. Klaim PARTIAL
 *     4/6 di laporan Grant 1 tidak terulang pada data kanonis saat ini.]
 *
 * Jalankan: npx --yes tsx src/test/smartRabAhsp2026Grant1.test.ts
 */

import { strict as assert } from 'assert';
import { RabTemplateService } from '../services/rabTemplateService';

// Mock localStorage for Node test environment
const storage: Record<string, string> = {};
(global as any).window = {
  localStorage: {
    getItem: (key: string) => storage[key] || null,
    setItem: (key: string, val: string) => { storage[key] = val; },
    removeItem: (key: string) => { delete storage[key]; },
    clear: () => { Object.keys(storage).forEach(k => delete storage[k]); }
  }
};
(global as any).localStorage = (global as any).window.localStorage;

let groups = 0;
let passed = 0;
function group(name: string, fn: () => void) {
  groups++;
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

const svc = RabTemplateService.getInstance();
const house = svc.getTemplateById('HOUSE-T36-1FL');
assert.ok(house, 'Template HOUSE-T36-1FL harus ada');
const comp = (id: string) => {
  const c = (house.components || []).find(x => x.id === id);
  assert.ok(c, `Komponen ${id} harus ada di template rumah`);
  return c;
};

const generated = svc.generateRabFromTemplate(house, {}, undefined, 'STANDARD', []);
const itemByDescription = (name: string) => {
  const it = generated.items.find(i => i.description === name);
  assert.ok(it, `Item generate "${name}" harus ada`);
  return it;
};

console.log('================================================================');
console.log('SMART RAB → AHSP 2026 — GRANT 1 (PEMETAAN LANGSUNG)');
console.log('================================================================');

group('1. c-plester terpetakan ke kode AHSP 2026 3.7.4 (draf §1)', () => {
  const p = comp('c-plester');
  assert.strictEqual(p.ahspCode, '3.7.4');
  assert.strictEqual(p.unit, 'm2');
  // Harga seed komponen diselaraskan ke harga DHSP draf agar fallback
  // referensi tidak lagi membawa harga legacy untuk kode resmi ini.
  assert.strictEqual(p.unitPrice, 56784);
});

group('2. Generate: plesteran menjadi OFFICIAL_AHSP Rp 56.784/m2 (persis draf)', () => {
  const item = itemByDescription(comp('c-plester').name);
  assert.strictEqual(item.ahspCode, '3.7.4');
  assert.strictEqual(item.priceSourceKind, 'OFFICIAL_AHSP');
  assert.strictEqual(item.ahspMappingStatus, 'VERIFIED');
  assert.strictEqual(item.unitPrice, 56784);
});

group('3. Sloof (G2 2026-11-30) dipetakan ke beton kanonis 2.2.1.4.5 f\'c 20 + tulangan/bekisting terpisah', () => {
  const s = comp('c-sloof');
  assert.strictEqual(s.ahspCode, '2.2.1.4.5');
  // Harga baked TIDAK diubah (tetap fallback referensi bila resolver gagal).
  assert.strictEqual(s.unitPrice, 4200000);
  const item = itemByDescription(s.name);
  assert.strictEqual(item.ahspCode, '2.2.1.4.5');
  assert.strictEqual(item.priceSourceKind, 'OFFICIAL_AHSP');
  assert.strictEqual(item.ahspMappingStatus, 'VERIFIED');
  assert.strictEqual(item.unitPrice, 1325155);
  // Dekomposisi G2: tulangan + bekisting kini item sendiri, bukan lagi
  // terselubung di harga all-in sloof.
  assert.ok(comp('c-tulangan-1fl') && comp('c-bek-balok'), 'tulangan & bekisting harus ada sebagai komponen sendiri');
});

group('4. Kloset duduk dipetakan (G2): 3.18.3.1, satuan buah — unit-gate lolos, komposisi FULL', () => {
  const k = comp('c-kloset');
  assert.strictEqual(k.ahspCode, '3.18.3.1');
  assert.strictEqual(k.unit, 'buah');
  assert.strictEqual(k.unitPrice, 2450000);
  const item = itemByDescription(k.name);
  assert.strictEqual(item.ahspCode, '3.18.3.1');
  assert.strictEqual(item.priceSourceKind, 'OFFICIAL_AHSP');
  assert.strictEqual(item.ahspMappingStatus, 'VERIFIED');
  assert.strictEqual(item.unitPrice, 2015640);
});

group('5. Kesiapan pemetaan G2: 49/61 komponen rumah terverifikasi (80%)', () => {
  // Audit Area B (2026-12-02): push-15 Batch 1 perintilan menambah 1
  // komponen rumah (60 -> 61, id unik semua); komponen baru ikut
  // terverifikasi (48 -> 49) sehingga persen kesiapan tetap 80%.
  const readiness = svc.getTemplateMappingReadiness(house);
  assert.strictEqual(readiness.totalComponents, 61, 'daftar rumah kini 61 komponen');
  assert.strictEqual(readiness.verifiedCodeCount, 49, '49 kode terverifikasi kanonis + satuan cocok');
  assert.strictEqual(readiness.readinessPercent, 80);
});

console.log('----------------------------------------------------------------');
if (passed === groups) {
  console.log(`🎉 ALL GRANT 1 TESTS PASSED SUCCESSFULLY (${passed}/${groups} GROUPS)`);
} else {
  console.error(`❌ GRANT 1 TESTS FAILED (${passed}/${groups} groups passed)`);
  process.exit(1);
}
console.log('================================================================');
