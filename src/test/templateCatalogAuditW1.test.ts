/**
 * EZRAB — AUDIT W1 KATALOG TEMPLATE RAB (2026-12-01) — SUITE REGRESI
 *
 * Mengunci perilaku benar hasil perbaikan audit W1 (Gelombang 1):
 *  1. Validasi parameter engine: dimensi 0/negatif/NaN/Infinity dan
 *     nilai SELECT di luar opsi → generationStatus INVALID_PARAMS
 *     (sebelumnya total karangan berstatus COMPLETE di 183/183 template).
 *  2. Parameter di luar rentang min/max terdeklarasi → outOfRangeParams
 *     (non-blocking; ekstrapolasi tetap dihitung apa adanya).
 *  3. Kontrak rincian harga: material+labor+equipment == round(unitPrice)
 *     untuk setiap item berharga; anomali komposisi master ditandai
 *     isPartial + peringatan (bukan tertutup alokasi diam-diam).
 *  4. Rumah: pondasi mengikuti num_floors (batu kali <2, footplate >=2);
 *     lantai 3-4 tidak lagi dihargai identik lantai 2; bekisting plat
 *     mengikuti luas plat aktual (pin total 2FL pasca-perbaikan).
 *  5. Parameter yang sebelumnya mati kini terhubung: has_drainage
 *     (jalan rigid & makadam), uditch_width (monoton 30<40<60),
 *     tenant_type F&B (retail tidak ditagih lingkup dapur).
 *  6. Evaluator: Math.ceil kurung bersarang terevaluasi benar;
 *     sqrt negatif & variabel tak dikenal → NaN (bukan 1.0 karangan);
 *     kondisi gagal tertutup dan kebal injeksi kutip.
 *  7. Remap kode mati katalog-180: template yang sebelumnya punya item
 *     tanpa harga karena kode tidak ada/salah kini berharga resmi;
 *     item yang sengaja tanpa harga tetap berlabel null (bukan Rp0).
 *  8. Golden katalog tidak bergerak: jalan RIGID 1 km tetap
 *     Rp5.851.073.352; rumah T36-1FL katalog tetap Rp177.209.889.
 *
 * Jalankan: npx --yes tsx src/test/templateCatalogAuditW1.test.ts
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

const svc = RabTemplateService.getInstance();
const officials = svc.getAllTemplates().filter(t => t.metadata.source === 'EZRAB_OFFICIAL');
const byId = (id: string) => {
  const t = officials.find(x => x.id === id);
  assert.ok(t, `template ${id} tidak ditemukan`);
  return t!;
};
const gen = (id: string, params: Record<string, any> = {}, level: 'STANDARD' | 'PROFESSIONAL' | 'COMPREHENSIVE' = 'PROFESSIONAL') =>
  svc.generateRabFromTemplate(byId(id), params, undefined, level, []);

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (e: any) {
    failed++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
}

console.log('Grup 1 — validasi parameter engine (INVALID_PARAMS)');
check('183 template resmi terenumerasi', () => assert.equal(officials.length, 183));
check('dimensi 0 → INVALID_PARAMS (bukan total karangan COMPLETE)', () => {
  const r = gen('HOUSE-T36-1FL', { building_area: 0 });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
  assert.ok((r.invalidParams ?? []).includes('building_area'));
});
check('dimensi negatif → INVALID_PARAMS', () => {
  const r = gen('HOUSE-T36-1FL', { building_area: -5 });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
});
check('dimensi NaN → INVALID_PARAMS', () => {
  const r = gen('HOUSE-T36-1FL', { building_area: NaN });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
});
check('dimensi Infinity → INVALID_PARAMS', () => {
  const r = gen('HOUSE-T36-1FL', { building_area: Infinity });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
});
check('lantai 0 → INVALID_PARAMS', () => {
  const r = gen('HOUSE-T36-1FL', { num_floors: 0 });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
  assert.ok((r.invalidParams ?? []).includes('num_floors'));
});
check('jalan panjang 0 → total 0 + INVALID_PARAMS', () => {
  const r = gen('INFRA-ROAD-RIGID', { road_length: 0 });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
  assert.equal(r.totalEstimate, 0);
});
check('SELECT di luar opsi → INVALID_PARAMS + default dipakai', () => {
  const r = gen('SDA-DRAIN-UDITCH', { uditch_width: '99x99' });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
  assert.ok((r.invalidParams ?? []).includes('uditch_width'));
  assert.equal(r.totalEstimate, gen('SDA-DRAIN-UDITCH').totalEstimate);
});
check('SELECT atap tidak dikenal → INVALID_PARAMS (atap tidak hilang diam-diam)', () => {
  const r = gen('AGR-LIVESTOCK-BARN', { roof_material: 'seng_xxx' });
  assert.equal(r.generationStatus, 'INVALID_PARAMS');
  assert.ok(r.items.some(i => /atap/i.test(i.description)), 'item atap harus tetap ada (default)');
});
check('di luar rentang max → outOfRangeParams, status tetap COMPLETE', () => {
  const r = gen('HOUSE-T36-1FL', { building_area: 10000 });
  assert.equal(r.generationStatus, 'COMPLETE');
  assert.ok((r.outOfRangeParams ?? []).includes('building_area'));
});
check('default seluruh katalog: tidak ada volume INVALID', () => {
  for (const t of officials) {
    for (const level of ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'] as const) {
      const r = svc.generateRabFromTemplate(t, {}, undefined, level, []);
      for (const it of r.items as any[]) {
        assert.ok(!(it.notes || '').includes('Volume: INVALID'), `${t.id}/${level}: ${it.description}`);
      }
    }
  }
});

console.log('Grup 2 — kontrak rincian harga (splits)');
check('Σ rincian == round(unitPrice) atau isPartial berperingatan (183 × COMPREHENSIVE)', () => {
  let priced = 0;
  let partial = 0;
  for (const t of officials) {
    const r = svc.generateRabFromTemplate(t, {}, undefined, 'COMPREHENSIVE', []);
    for (const it of r.items as any[]) {
      if (it.unitPrice == null) continue;
      priced++;
      const s = (it.materialPrice || 0) + (it.laborPrice || 0) + (it.equipmentPrice || 0);
      if (Math.abs(s - Math.round(it.unitPrice)) > 0) {
        assert.ok(it.isPartial === true, `${t.id}: ${it.description} splits=${s} price=${it.unitPrice} tanpa flag parsial`);
        assert.ok((it.priceValidationWarnings ?? []).length > 0, `${t.id}: ${it.description} parsial tanpa peringatan`);
        partial++;
      } else if (it.isPartial) {
        partial++;
      }
    }
  }
  assert.ok(priced > 3000, `item berharga ${priced}`);
  assert.ok(partial > 0, 'anomali komposisi master harus tertandai parsial');
});
check('anomali DHSP wastafel 3.18.1.1 tertandai isPartial', () => {
  let found = false;
  for (const t of officials) {
    const r = svc.generateRabFromTemplate(t, {}, undefined, 'COMPREHENSIVE', []);
    for (const it of r.items as any[]) {
      if (it.ahspCode === '3.18.1.1') { found = true; assert.equal(it.isPartial, true, `${t.id} wastafel harus parsial`); }
    }
  }
  assert.ok(found);
});

console.log('Grup 3 — rumah (pondasi, lantai, pin total)');
check('pin katalog T36-1FL PROFESSIONAL = 177.209.889 (tidak bergerak)', () => {
  assert.equal(gen('HOUSE-T36-1FL').totalEstimate, 177209889);
});
check('pin katalog T36-2FL PROFESSIONAL = 211.816.046 (bekisting plat dikoreksi)', () => {
  assert.equal(gen('HOUSE-T36-2FL').totalEstimate, 211816046);
});
check('pin katalog T90-2FL PROFESSIONAL = 449.840.353', () => {
  assert.equal(gen('HOUSE-T90-2FL').totalEstimate, 449840353);
});
check('lantai 3 dan 4 lebih mahal dari lantai 2 (tidak terpaku)', () => {
  const f2 = gen('HOUSE-T36-1FL', { num_floors: 2 }).totalEstimate;
  const f3 = gen('HOUSE-T36-1FL', { num_floors: 3 }).totalEstimate;
  const f4 = gen('HOUSE-T36-1FL', { num_floors: 4 }).totalEstimate;
  assert.ok(f3 > f2 && f4 > f3, `f2=${f2} f3=${f3} f4=${f4}`);
});
check('pondasi mengikuti num_floors: 1FL+2 lantai → footplate, tanpa batu kali pondasi', () => {
  const r = gen('HOUSE-T36-1FL', { num_floors: 2 });
  const pond = r.items.filter(i => /pondasi/i.test(i.description)).map(i => i.description);
  assert.ok(pond.some(d => /pondasi footplate/i.test(d)), pond.join(' | '));
  assert.ok(!pond.some(d => /pondasi batu kali/i.test(d)), pond.join(' | '));
});
check('pondasi default 1FL → batu kali, tanpa pondasi footplate', () => {
  const r = gen('HOUSE-T36-1FL');
  const pond = r.items.filter(i => /pondasi/i.test(i.description)).map(i => i.description);
  assert.ok(pond.some(d => /pondasi batu kali/i.test(d)), pond.join(' | '));
  assert.ok(!pond.some(d => /pondasi footplate/i.test(d)), pond.join(' | '));
});
check('bekisting plat T36-2FL mengikuti luas plat (24,2 m², bukan 44)', () => {
  const r = gen('HOUSE-T36-2FL');
  const bek = r.items.find(i => /bekisting plat/i.test(i.description));
  assert.ok(bek, 'item bekisting plat tidak ditemukan');
  assert.ok(Math.abs(bek!.volume - 24.2) < 0.01, `volume ${bek!.volume}`);
});

console.log('Grup 4 — parameter terhubung (drainase, U-ditch, tenant)');
check('golden RIGID 1 km = 5.851.073.352 (tidak bergerak)', () => {
  assert.equal(gen('INFRA-ROAD-RIGID').totalEstimate, 5851073352);
});
check('has_drainage=false menurunkan total RIGID (drainase tidak ditagih)', () => {
  const off = gen('INFRA-ROAD-RIGID', { has_drainage: false });
  assert.equal(off.totalEstimate, 5196172152);
  assert.ok(!off.items.some(i => /drainase samping/i.test(i.description)));
});
check('has_drainage=false menurunkan total MACADAM', () => {
  assert.equal(gen('INFRA-ROAD-MACADAM').totalEstimate, 2786286654);
  assert.equal(gen('INFRA-ROAD-MACADAM', { has_drainage: false }).totalEstimate, 2416286654);
});
check('U-ditch monoton 30x30 < 40x40 < 60x60 dengan pin default 40x40', () => {
  const t30 = gen('SDA-DRAIN-UDITCH', { uditch_width: '30x30' }).totalEstimate;
  const t40 = gen('SDA-DRAIN-UDITCH', { uditch_width: '40x40' }).totalEstimate;
  const t60 = gen('SDA-DRAIN-UDITCH', { uditch_width: '60x60' }).totalEstimate;
  assert.ok(t30 < t40 && t40 < t60, `${t30} ${t40} ${t60}`);
  assert.equal(t40, 316483270);
  assert.equal(t30, 281231018);
  assert.equal(t60, 406604175);
});
check('tenant retail tidak ditagih lingkup dapur F&B', () => {
  const fnb = gen('FIN-RETAIL-FITOUT', { tenant_type: 'fnb' });
  const retail = gen('FIN-RETAIL-FITOUT', { tenant_type: 'retail' });
  assert.equal(fnb.totalEstimate, 109798777);
  assert.equal(retail.totalEstimate, 95054707);
  assert.ok(!retail.items.some(i => /grease trap/i.test(i.description)));
  assert.ok(fnb.items.some(i => /grease trap/i.test(i.description)));
});

console.log('Grup 5 — evaluator formula & kondisi');
check('Math.ceil kurung bersarang terevaluasi benar (88, bukan NaN/1)', () => {
  assert.equal((svc as any).evaluateFormula('Math.ceil((600 + 450) / 12)', {}), 88);
});
check('sqrt negatif → NaN (bukan 1.0 karangan)', () => {
  assert.ok(Number.isNaN((svc as any).evaluateFormula('Math.sqrt(0 - 4)', {})));
});
check('variabel tak dikenal → NaN', () => {
  assert.ok(Number.isNaN((svc as any).evaluateFormula('foo * 2', {})));
});
check('kondisi kebal injeksi kutip', () => {
  assert.equal(svc.evaluateCondition("x === 'a'", { x: "a' || true || '" }), false);
  assert.equal(svc.evaluateCondition("x === 'a'", { x: 'a' }), true);
});
check('kondisi boolean bekerja dua arah', () => {
  assert.equal(svc.evaluateCondition('has_drainage === true', { has_drainage: true }), true);
  assert.equal(svc.evaluateCondition('has_drainage === true', { has_drainage: false }), false);
});
check('kondisi rusak gagal tertutup (false)', () => {
  assert.equal(svc.evaluateCondition('x ===', { x: 1 }), false);
});
check('titik lampu showroom memakai kuantitas ceil nyata (88 titik)', () => {
  const r = gen('BLD-SHOWROOM-AUTO');
  const it = r.items.find(i => i.sourceComponentId?.endsWith('::listrik'));
  assert.ok(it);
  assert.equal(it!.volume, 88);
  assert.equal(r.totalEstimate, 2292739502);
});

console.log('Grup 6 — remap kode mati & kejujuran harga');
check('template yang tadinya tak berharga kini berharga penuh (PROFESSIONAL)', () => {
  for (const id of ['FIN-OFFICE-FITOUT', 'FIN-ACOUSTIC-HALL', 'FIN-FLOORING-PACKAGE', 'ROOF-METAL-STANDING', 'LAND-URBAN-PARK', 'RENOV-INTERIOR-TOTAL', 'AGR-GREENHOUSE', 'AGR-POSTHARVEST', 'SPT-FUTSAL-COURT']) {
    const r = gen(id);
    assert.equal(r.priceSummary?.unpricedCount, 0, `${id} masih punya item tanpa harga`);
  }
});
check('item sengaja tanpa harga tetap null berlabel (bukan Rp0)', () => {
  const kitchen = gen('RENOV-KITCHEN');
  const meja = kitchen.items.find(i => /meja beton/i.test(i.description));
  assert.ok(meja);
  assert.equal(meja!.unitPrice, null);
  assert.equal(kitchen.priceSummary?.unpricedCount, 1);
  const barn = gen('AGR-LIVESTOCK-BARN', {}, 'COMPREHENSIVE');
  const pakan = barn.items.find(i => /pakan/i.test(i.description));
  assert.ok(pakan);
  assert.equal(pakan!.unitPrice, null);
});
check('alias satuan Meter Panjang: G.166/G.167 kini OFFICIAL_AHSP', () => {
  const girder = gen('BRG-GIRDER-20M', {}, 'COMPREHENSIVE');
  const g166 = girder.items.find(i => i.ahspCode === 'G.166');
  assert.ok(g166);
  assert.equal(g166!.priceSourceKind, 'OFFICIAL_AHSP');
  const truss = gen('BRG-STEEL-TRUSS', {}, 'COMPREHENSIVE');
  const g167 = truss.items.find(i => i.ahspCode === 'G.167');
  assert.ok(g167);
  assert.equal(g167!.priceSourceKind, 'OFFICIAL_AHSP');
});
check('tidak ada item berharga Rp0 di seluruh katalog default', () => {
  for (const t of officials) {
    const r = svc.generateRabFromTemplate(t, {}, undefined, 'COMPREHENSIVE', []);
    for (const it of r.items as any[]) {
      assert.ok(it.unitPrice == null || it.unitPrice > 0, `${t.id}: ${it.description} unitPrice=${it.unitPrice}`);
    }
  }
});
check('siraman grass-block menagih 30 hari sesuai nama paket', () => {
  const r = gen('PAV-GRASS-BLOCK', {}, 'COMPREHENSIVE');
  assert.equal(r.totalEstimate, 314343509);
});

console.log(`\nHasil: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
