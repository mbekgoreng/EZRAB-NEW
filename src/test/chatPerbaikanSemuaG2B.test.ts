/**
 * EZRAB — GELOMBANG 2 BLOK B (§17.3 + §17.4 + §17.11) — TEST SUITE
 *
 * Menguji:
 * - G2B-1 (§17.3): penekanan atap tanpa-spek MULTI-GEDUNG (level-aware;
 *   tiap gedung memakai spek atapnya sendiri) + single-building tidak
 *   berubah + total kanonis tidak berubah.
 * - C1 (Gelombang 2): LUBANG single-building Gate 5 DITUTUP — jalur
 *   single-building kini level-aware seperti multi-gedung: template yang
 *   hanya mendeklarasikan atap lewat komponen COMPREHENSIVE-opsional
 *   (mis. BLD-OFFICE-MULTI) TIDAK LAGI menekan part atap mandiri.
 *   Kandang/gudang (cakupan PROFESSIONAL nyata) tetap ditekan.
 * - G2B-2 (§17.4): derivasi spek atap jalur TERPANDU dari teks bebas
 *   (eksplisit → CONFIRMED; tanpa sebutan → default spandek berlabel
 *   asumsi; pelewatan eksplisit dihormati).
 * - G2B-3 (§17.11): tipe rumah 54/60/90 di master registry (dapat
 *   dipilih; profil harga diwarisi daftar kerja bersama; hitungan
 *   katalog gabungan 183 TIDAK berubah).
 *
 * Jalankan: npx --yes tsx src/test/chatPerbaikanSemuaG2B.test.ts
 * (HANYA berkas tes ini yang dijalankan pekerja Blok B.)
 */

import { strict as assert } from 'assert';
import * as rab from '../ai-tools/ezrab-ai/universalRab';
import {
  aggregateMultiBuildingRoofSuppression,
  type BuildingRoofCoverage,
} from '../ai-tools/ezrab-ai/multiBuildingRab';
import {
  deriveRoofSpecFromText,
  extractRoofMaterialToken,
} from '../ai-tools/ezrab-ai/specChain';
import type { BuildingModel } from '../ai-tools/ezrab-ai/multiBuilding';
import type { StructuredSpec } from '../ai-tools/ezrab-ai/structuredSpec';
import { findDirectTemplate, buildDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { parseFreeSpec, buildSpecRab } from '../ai-tools/ezrab-ai/specRab';
import { masterBuildingTemplateRegistry } from '../data/buildingTemplates/masterTemplateRegistry';
import { RabTemplateService } from '../services/rabTemplateService';
import { resolveTemplatePickerPricing } from '../components/estimator/templatePickerPricing';

let passed = 0;
let failed = 0;
const failures: string[] = [];
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e) {
    failed += 1;
    failures.push(name);
    console.log(`  FAIL ${name}: ${(e as Error).message}`);
  }
}
function eq<T>(actual: T, expected: T, msg: string): void {
  assert.deepEqual(actual, expected, `${msg} (dapat ${JSON.stringify(actual)}, harap ${JSON.stringify(expected)})`);
}
/** Samakan angka dengan toleransi setengah sen (batas ulp float rekonsiliasi). */
function eqRp(actual: number, expected: number, msg: string): void {
  assert.ok(
    Math.abs(actual - expected) < 0.01,
    `${msg} (dapat Rp${actual}, harap Rp${expected})`,
  );
}

function draftOf(text: string, forcedTemplateId?: string, opts?: Parameters<typeof rab.buildUniversalDraft>[2]): rab.UniversalDraft {
  const res = rab.buildUniversalDraft(text, forcedTemplateId, opts);
  assert.equal(res.kind, 'draft', `diharapkan draft, dapat ${res.kind} untuk "${text}"`);
  if (res.kind !== 'draft') throw new Error('unreachable');
  return res.draft;
}

/** Model gedung eksplisit (spanText membawa sebutan material atap gedung itu). */
function mkBuilding(
  id: string, label: string,
  floors: number | null, lengthM: number | null, widthM: number | null,
  span: string,
): BuildingModel {
  return {
    id, label, categoryId: null, floors, floorFunctions: [],
    lengthM, widthM,
    buildingAreaM2: lengthM != null && widthM != null ? lengthM * widthM : null,
    sourceText: span, spanText: span,
  };
}

const NOW = '2026-11-13T00:00:00.000Z';
function S(
  key: string, kind: StructuredSpec['kind'], label: string,
  value: StructuredSpec['value'],
  status: StructuredSpec['status'] = 'CONFIRMED',
  source: StructuredSpec['source'] = 'kuesioner',
): StructuredSpec {
  return { key, kind, label, value, status, source, updatedAt: NOW, supersedes: null };
}

/** Subtotal satu part (item tanpa harga = 0 — sama dengan computeTotals). */
function partSubtotal(part: rab.DraftPart): number {
  return part.generation.items.reduce((s, it) => s + it.volume * (it.unitPrice ?? 0), 0);
}

async function main(): Promise<void> {
  console.log('== G2B-1 (§17.3) — penekanan atap tanpa-spek multi-gedung ==');

  const WAREHOUSE_TEXT =
    'buatkan RAB Gedung A gudang 10 x 20 m atap galvalum + Gedung B gudang 8 x 15 m atap spandek';
  const warehouseBuildings = [
    mkBuilding('gedung-a', 'Gedung A', 1, 20, 10, 'Gedung A gudang 10 x 20 m, atap galvalum'),
    mkBuilding('gedung-b', 'Gedung B', 1, 15, 8, 'Gedung B gudang 8 x 15 m, atap spandek'),
  ];

  // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30, program template
  // RAB): G7 melengkapi BLD-IND-WAREHOUSE 4 → 43 komponen — total dua
  // gudang 430.480.000 → 708.212.828 (A 200 m² Rp428.663.967, B 120 m²
  // Rp279.548.860). Penekanan atap + peringatan TIDAK berubah.
  await check('G2B-1.01 dua gudang: part atap DITEKAN (total Rp708.212.828, seimbang)', () => {
    const d = draftOf(WAREHOUSE_TEXT, undefined, { buildings: warehouseBuildings });
    eq(d.parts.filter((p) => p.scope.id === 'atap').length, 0, 'tidak ada part atap terpisah');
    eq(d.parts.length, 2, 'tepat 2 part gedung');
    const rec = rab.reconcileMultiBuildingTotals(d);
    eqRp(rec.projectTotal.estimatedTotal, 708212827.85, 'total proyek dua gudang');
    assert(rec.balanced, 'rekonsiliasi seimbang');
    // Atribusi per gedung (subtotal seksi).
    const secs = rec.sections.filter((s) => s.kind === 'building');
    eq(secs.length, 2, '2 seksi gedung');
    eqRp(secs.find((s) => s.key === 'gedung-a')!.totals.estimatedTotal, 428663967.48, 'Gedung A Rp428.663.967');
    eqRp(secs.find((s) => s.key === 'gedung-b')!.totals.estimatedTotal, 279548860.37, 'Gedung B Rp279.548.860');
    // Peringatan penekanan menyebut komponen penutup tiap gedung.
    // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): G7 menulis
    // spandek 0,35 mm → 0,40 mm agar cocok kode kanonis 3.1.3.8.
    assert(
      d.warnings.some((w) => w.includes('tidak dibangun terpisah') && w.includes('Gedung A: "Penutup Atap & Dinding Cladding Spandek Zincalume 0,40 mm"')),
      'peringatan penekanan menyebut komponen Gedung A',
    );
    // Galvalum disebut untuk A tetapi tidak ditawarkan template gudang
    // (cladding spandek tetap) → dinyatakan terbuka per gedung; B
    // menyebut spandek (sesuai komponen) → tanpa peringatan itu.
    assert(
      d.warnings.some((w) => w.includes('Gedung A') && w.includes('galvalum') && w.includes('tidak ditawarkan')),
      'peringatan material-tidak-ditawarkan untuk Gedung A',
    );
    assert(
      !d.warnings.some((w) => w.includes('Gedung B') && w.includes('tidak ditawarkan')),
      'tanpa peringatan material untuk Gedung B (spandek sesuai)',
    );
  });

  await check('G2B-1.02 delta penekanan: −Rp137.684.470 (part atap proyek ganda yang dihapus)', () => {
    // Kontrafaktual: teks yang SAMA dengan gedung kantor (tanpa cakupan
    // atap PROFESSIONAL) membangun part atap proyek yang dulu juga
    // dibangun untuk teks gudang — nilainya adalah delta penekanan.
    const counter = draftOf(WAREHOUSE_TEXT, undefined, {
      buildings: [
        mkBuilding('gedung-a', 'Gedung A', 1, 20, 10, 'Gedung A kantor 10 x 20 m'),
        mkBuilding('gedung-b', 'Gedung B', 1, 15, 8, 'Gedung B kantor 8 x 15 m'),
      ],
    });
    const roofPart = counter.parts.find((p) => p.scope.id === 'atap');
    assert(roofPart, 'kontrafaktual harus punya part atap');
    eq(roofPart!.template.id, 'ROOF-METAL-STANDING', 'part atap kontrafaktual');
    // RE-PIN nightly 2026-12-02: part atap 114.314.410 → 137.684.470.
    // Selisih persis Rp23.370.060 = item Nok/Bubungan Zincalume yang
    // kini berharga resmi DHSP 3.1.2.15 (Rp389.501/m' × 60 m1; kode
    // nyata di ckDhspChunks, satuan m' = m1) — sebelumnya item itu
    // berkontribusi 0. Empat item lain tidak berubah (probe nightly
    // probe-g2b.log: 61.334.400 + 21.628.530 + 12.601.320 +
    // 18.750.160 + 23.370.060 = 137.684.470). Mekanisme penekanan
    // tidak berubah; yang bergerak hanya kelengkapan harga part.
    eqRp(partSubtotal(roofPart!), 137684470, 'nilai part atap yang dihapus penekanan');
    // Total lama = total baru (dihitung ulang di sini) + part yang
    // dihapus; pekerjaan atap gedung sendiri (cladding spandek) sudah
    // ada di kedua total sehingga bukan bagian delta.
    // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): total baru naik
    // (G7 gudang lengkap) — total lama 544.794.410 → 822.527.238;
    // nilai part atap yang dihapus TETAP Rp114.314.410.
    // RE-PIN nightly 2026-12-02: total lama 822.527.238 → 845.897.298
    // (total baru tak berubah 708.212.827,85 + part baru 137.684.470).
    const newDraft = draftOf(WAREHOUSE_TEXT, undefined, { buildings: warehouseBuildings });
    const newTotal = rab.reconcileMultiBuildingTotals(newDraft).projectTotal.estimatedTotal;
    eqRp(newTotal + partSubtotal(roofPart!), 845897297.85, 'total lama kontrafaktual Rp845.897.298');
  });

  await check('G2B-1.03 campuran gudang + kantor: part atap DIPERTAHANKAN + peringatan atribusi', () => {
    const d = draftOf(
      'buatkan RAB Gedung A gudang 10 x 20 m + Gedung B 2 lantai 12 x 8 m, atap genteng',
      undefined,
      {
        buildings: [
          mkBuilding('gedung-a', 'Gedung A', 1, 20, 10, 'Gedung A gudang 10 x 20 m'),
          mkBuilding('gedung-b', 'Gedung B', 2, 12, 8, 'Gedung B 2 lantai 12 x 8 m'),
        ],
      },
    );
    const atapParts = d.parts.filter((p) => p.scope.id === 'atap');
    eq(atapParts.length, 1, 'part atap proyek tetap dibangun (kasus campuran)');
    eq(atapParts[0].sectionKind, 'project', 'part atap di tingkat proyek');
    // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): total campuran
    // 756.423.078 → 1.006.086.867 (G7: gudang + kantor lengkap).
    const rec = rab.reconcileMultiBuildingTotals(d);
    eqRp(rec.projectTotal.estimatedTotal, 1006086867.3040001, 'total campuran');
    assert(rec.balanced, 'rekonsiliasi seimbang');
    assert(
      d.warnings.some((w) => w.includes('tetap dibangun di tingkat proyek') && w.includes('Gedung A sudah tercakup') && w.includes('Gedung B belum')),
      'peringatan campuran menyebut gedung tercakup vs belum',
    );
  });

  await check('G2B-1.04 tiap gedung memakai spek atapnya sendiri (override per gedung)', () => {
    // forcedTemplateId MULTITENANT (SELECT roof_material) agar override
    // teramati: penskoran teks mentah memilih WAREHOUSE (atap tetap)
    // untuk 'gudang' — override SELECT tidak teramati lewat teks itu.
    const d = draftOf(WAREHOUSE_TEXT, 'BLD-IND-MULTITENANT', { buildings: warehouseBuildings });
    eq(d.parts.filter((p) => p.scope.id === 'atap').length, 0, 'part atap ditekan');
    const partA = d.parts.find((p) => p.buildingId === 'gedung-a')!;
    const partB = d.parts.find((p) => p.buildingId === 'gedung-b')!;
    eq(partA.evaluatedParams.roof_material, 'galvalum', 'Gedung A memakai galvalum dari span teksnya');
    eq(partB.evaluatedParams.roof_material, 'spandek', 'Gedung B memakai spandek dari span teksnya');
    assert(
      partA.generation.items.some((it) => it.description === 'Penutup Atap Galvalum Gudang'),
      'Gedung A memakai varian Galvalum',
    );
    assert(
      partB.generation.items.some((it) => it.description === 'Penutup Atap Spandek Gudang'),
      'Gedung B memakai varian Spandek',
    );
    assert(
      d.warnings.some((w) => w.includes('Gedung A: "Penutup Atap Galvalum Gudang"') && w.includes('Gedung B: "Penutup Atap Spandek Gudang"')),
      'peringatan penekanan menyebut varian per gedung',
    );
  });

  await check('G2B-1.05 dua gedung kantor + atap genteng: TIDAK ditekan (total Rp1.126.437.616,06)', () => {
    // BLD-OFFICE-MULTI hanya mendeklarasikan atap lewat komponen
    // COMPREHENSIVE-opsional yang tidak pernah ter-generate di
    // PROFESSIONAL — level-aware: TIDAK tercakup, part atap tetap ada.
    // (G7 2026-11-30 menegaskan: tidak ada kata "atap" di komponen
    // STANDARD/PROFESSIONAL kantor.)
    const d = draftOf('buatkan RAB Gedung A 3 lantai 15 x 10 m + Gedung B 2 lantai 12 x 8 m, atap genteng');
    eq(d.parts.filter((p) => p.scope.id === 'atap').length, 1, 'part atap tetap dibangun');
    const rec = rab.reconcileMultiBuildingTotals(d);
    // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): total kantor +
    // atap 902.860.002 → 1.126.437.616 (G7 kantor lengkap).
    eqRp(rec.projectTotal.estimatedTotal, 1126437616.0640001, 'total kantor + atap');
    assert(rec.balanced, 'rekonsiliasi seimbang');
    assert(
      d.warnings.some((w) => w.includes('dihitung sekali di tingkat proyek')),
      'peringatan tingkat proyek hadir',
    );
  });

  // RE-BASELINE 2026-11-30 (keputusan owner 17:33 "Terima golden baru
  // Rp1.266.143.781,90"): total kanonis 924.102.500 → 1.266.143.781,90.
  // Pergerakan ini konsekuensi langsung dari G7 (OFFICE PRO 1.653.820.000
  // → 2.224.232.631 + WAREHOUSE lengkap) — golden lama mengkode template
  // yang belum lengkap.
  await check('G2B-1.06 contoh kanonis Gate 2 TIDAK BERUBAH: Rp1.266.143.781,90', () => {
    // Teks kanonis tidak memuat cakupan atap — §17.3 tidak mengubahnya.
    const d = draftOf('Buatkan RAB Gedung A 3 lantai 15 x 10 m + Gedung B 2 lantai 12 x 8 m, plus jalan akses sepanjang 50 m');
    eq(d.parts.filter((p) => p.scope.id === 'atap').length, 0, 'kanonis tanpa part atap');
    const rec = rab.reconcileMultiBuildingTotals(d);
    eqRp(rec.projectTotal.estimatedTotal, 1266143781.90, 'total kanonis');
    assert(rec.balanced, 'rekonsiliasi seimbang');
  });

  await check('G2B-1.07 single-building TIDAK BERUBAH (jalur Gate 5 utuh)', () => {
    const d = draftOf('buatkan RAB kandang sapi terbuka 17 x 9 m kapasitas 30 ekor penutup atap Galvalum lantai beton miring');
    eq(d.parts.length, 1, 'tepat 1 part (kandang saja)');
    eq(d.parts[0].template.id, 'AGR-LIVESTOCK-BARN', 'template kandang');
    eq(d.parts[0].evaluatedParams.roof_material, 'galvalum', 'override Galvalum jalur Gate 5');
    assert(
      d.warnings.some((w) => w.includes('tidak dibangun terpisah') && w.includes('Penutup Atap Galvalum Kandang')),
      'peringatan penekanan Gate 5 hadir',
    );
  });

  await check('G2B-1.08 unit agregasi: tekan hanya bila SEMUA tercakup', () => {
    const cov = (id: string, covered: boolean): BuildingRoofCoverage => ({
      buildingId: id, label: id, templateId: 'T', templateName: 'T',
      covered, coveringComponent: covered ? 'Atap' : null,
      mentionedMaterial: null, materialOverride: null, materialNotOffered: false,
    });
    eq(aggregateMultiBuildingRoofSuppression([cov('a', true), cov('b', true)]).suppress, true, 'semua tercakup → tekan');
    const mixed = aggregateMultiBuildingRoofSuppression([cov('a', true), cov('b', false)]);
    eq(mixed.suppress, false, 'campuran → dipertahankan');
    eq(mixed.mixed, true, 'campuran ditandai');
    eq(aggregateMultiBuildingRoofSuppression([cov('a', false), cov('b', false)]).suppress, false, 'tak satu pun tercakup → dipertahankan');
    eq(aggregateMultiBuildingRoofSuppression([]).suppress, false, 'tanpa gedung ber-part → tidak ditekan');
  });

  await check('G2B-1.09 unit templateDeclaresRoof level-aware', () => {
    const svc = RabTemplateService.getInstance();
    const office = svc.getTemplateById('BLD-OFFICE-MULTI')!;
    const warehouse = svc.getTemplateById('BLD-IND-WAREHOUSE')!;
    // Kantor: "tercakup" bila semua level dihitung (mode diagnostik
    // default), TIDAK tercakup bila hanya komponen yang ter-generate di
    // PROFESSIONAL — inilah yang membuat 5E-25 tetap membangun part atap,
    // dan sejak C1 juga part atap single-building (C1-1..C1-3).
    eq(rab.templateDeclaresRoof(office).covered, true, 'kantor tercakup (semua level)');
    eq(rab.templateDeclaresRoof(office, true).covered, false, 'kantor TIDAK tercakup (PROFESSIONAL saja)');
    eq(rab.templateDeclaresRoof(warehouse).covered, true, 'gudang tercakup (semua level)');
    eq(rab.templateDeclaresRoof(warehouse, true).covered, true, 'gudang tercakup (PROFESSIONAL saja)');
  });

  console.log('== C1 (Gelombang 2) — lubang single-building Gate 5: penekanan level-aware ==');

  await check('C1-1 unit computeNoSpecRoofSuppression: kantor TIDAK ditekan, kandang ditekan + override Galvalum', () => {
    const office = rab.computeNoSpecRoofSuppression(
      rab.extractUniversalSpec('buatkan RAB gedung kantor 3 lantai 15 x 10 m, atap genteng'),
    );
    eq(office.suppress, false, 'kantor tidak ditekan (cakupan atapnya hanya COMPREHENSIVE-opsional)');
    eq(office.coveringTemplateId, null, 'kantor tanpa template penutup');
    const barn = rab.computeNoSpecRoofSuppression(
      rab.extractUniversalSpec('buatkan RAB kandang sapi terbuka 17 x 9 m kapasitas 30 ekor penutup atap Galvalum lantai beton miring'),
    );
    eq(barn.suppress, true, 'kandang ditekan (cakupan PROFESSIONAL nyata)');
    eq(barn.materialOverride, { paramKey: 'roof_material', value: 'galvalum' }, 'override Galvalum');
    eq(barn.coveringComponent, 'Penutup Atap Galvalum Kandang', 'varian Galvalum');
  });

  await check('C1-2 kantor single-building + atap genteng: part atap DIBANGUN (bukan ditekan)', () => {
    // SEBELUM C1: part atap ditekan dengan peringatan yang mengklaim
    // cakupan "Waterproofing Coating Membran Bakar Dak Beton Atap" —
    // komponen COMPREHENSIVE-opsional yang TIDAK PERNAH muncul di draft
    // PROFESSIONAL; pengguna kehilangan SELURUH pekerjaan atap yang
    // dimintanya plus peringatan kedua yang salah ("genteng tidak
    // ditawarkan"). Sesudah C1: part atap dibangun, tanpa klaim hantu.
    const d = draftOf('buatkan RAB gedung kantor 3 lantai 15 x 10 m, atap genteng');
    const atapParts = d.parts.filter((p) => p.scope.id === 'atap');
    eq(atapParts.length, 1, 'part atap dibangun');
    eq(atapParts[0].template.id, 'ROOF-TILE-PREMIUM', 'template atap genteng');
    eq(d.parts.filter((p) => p.scope.id === 'gedung').length, 1, 'part gedung tetap ada');
    const descs = rab.effectiveItems(d).map((i) => i.description);
    assert(descs.some((x) => x === 'Penutup Atap Genteng Keramik Glazur'), 'item penutup genteng hadir di draft');
    assert(!d.warnings.some((w) => w.includes('tidak dibangun terpisah')), 'tanpa peringatan penekanan');
    assert(!d.warnings.some((w) => w.includes('Waterproofing')), 'tanpa klaim cakupan waterproofing hantu');
    assert(!d.warnings.some((w) => w.includes('tidak ditawarkan')), 'tanpa klaim material tidak ditawarkan');
  });

  await check('C1-3 kantor single-building + atap genteng: total Rp747.867.794', () => {
    const d = draftOf('buatkan RAB gedung kantor 3 lantai 15 x 10 m, atap genteng');
    // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): total kantor +
    // atap 614.340.002 → 747.867.794 (G7 kantor lengkap).
    eqRp(rab.computeTotals(d).estimatedTotal, 747867794, 'total kantor + atap (biaya langsung)');
  });

  await check('C1-4 gudang single-building + atap spandek: TETAP ditekan (cakupan PROFESSIONAL nyata)', () => {
    const d = draftOf('buatkan RAB gudang 10 x 20 m atap spandek');
    eq(d.parts.length, 1, 'tepat 1 part (gudang saja)');
    eq(d.parts[0].template.id, 'BLD-IND-WAREHOUSE', 'template gudang');
    assert(
      d.warnings.some((w) => w.includes('tidak dibangun terpisah') && w.includes('Penutup Atap & Dinding Cladding Spandek Zincalume')),
      'peringatan penekanan Gate 5 hadir',
    );
    assert(!d.warnings.some((w) => w.includes('tidak ditawarkan')), 'spandek ditawarkan komponen penutup — tanpa peringatan material');
  });

  console.log('== G2B-2 (§17.4) — derivasi spek atap jalur terpandu ==');

  const KANDANG_GALV = 'buatkan RAB kandang sapi terbuka 17 x 9 m kapasitas 30 ekor penutup atap Galvalum lantai beton miring';
  const KANDANG_POLOS = 'buatkan RAB kandang sapi terbuka 17 x 9 m kapasitas 30 ekor lantai beton miring';

  await check('G2B-2.01 teks eksplisit → spek CONFIRMED + draft memakai material itu', () => {
    const d = draftOf(KANDANG_GALV, undefined, {
      structuredSpecs: [S('kandang-capacity', 'count', 'Kapasitas kandang', 30)],
    });
    const roof = (d.structuredSpecs ?? []).find((s) => s.key === 'kandang-roof-material');
    assert(roof, 'spek atap terderivasi');
    eq(roof!.value, 'Galvalum', 'nilai spek terderivasi');
    eq(roof!.status, 'CONFIRMED', 'status CONFIRMED (bukan default)');
    eq(roof!.source, 'percakapan', 'sumber percakapan');
    eq(d.parts[0].evaluatedParams.roof_material, 'galvalum', 'draft memakai galvalum');
    assert(
      d.parts[0].generation.items.some((it) => it.description === 'Penutup Atap Galvalum Kandang'),
      'item varian Galvalum hadir',
    );
    assert(
      !d.assumptions.some((a) => a.includes('memakai default template (spandek)')),
      'tanpa asumsi default spandek',
    );
    const cov = d.chainValidation?.specCoverage?.find((c) => c.key === 'kandang-roof-material');
    eq(cov?.status, 'USED', 'spek terderivasi USED di validasi rantai');
  });

  await check('G2B-2.02 tanpa sebutan → default spandek BERLABEL asumsi (perilaku lama)', () => {
    const d = draftOf(KANDANG_POLOS, undefined, {
      structuredSpecs: [S('kandang-capacity', 'count', 'Kapasitas kandang', 30)],
    });
    eq((d.structuredSpecs ?? []).some((s) => s.key === 'kandang-roof-material'), false, 'tanpa spek atap terderivasi');
    eq(d.parts[0].evaluatedParams.roof_material, 'spandek', 'default spandek');
    assert(
      d.assumptions.some((a) => a.includes('Material Penutup Atap memakai default template (spandek)') && a.includes('asumsi')),
      'asumsi default spandek berlabel',
    );
  });

  await check('G2B-2.03 spek atap DILEWATI (UNRESOLVED) dihormati — tidak diisi derivasi', () => {
    const d = draftOf(KANDANG_GALV, undefined, {
      structuredSpecs: [
        S('kandang-capacity', 'count', 'Kapasitas kandang', 30),
        S('kandang-roof-material', 'material', 'Material penutup atap kandang', 'Belum ditentukan', 'UNRESOLVED'),
      ],
    });
    const roof = (d.structuredSpecs ?? []).find((s) => s.key === 'kandang-roof-material');
    eq(roof!.status, 'UNRESOLVED', 'status UNRESOLVED dipertahankan');
    eq(roof!.value, 'Belum ditentukan', 'nilai pelewatan dipertahankan');
    eq(d.parts[0].evaluatedParams.roof_material, 'spandek', 'default spandek (tanpa override)');
  });

  await check('G2B-2.04 gudang-industri: warehouse-roof terderivasi CONFIRMED', () => {
    const d = draftOf('buatkan RAB gudang 10 x 20 m atap galvalum lantai beton', undefined, {
      structuredSpecs: [S('warehouse-floor', 'material', 'Lantai gudang', 'Beton')],
    });
    const roof = (d.structuredSpecs ?? []).find((s) => s.key === 'warehouse-roof');
    assert(roof, 'spek warehouse-roof terderivasi');
    eq(roof!.value, 'Galvalum', 'nilai Galvalum');
    eq(roof!.status, 'CONFIRMED', 'status CONFIRMED');
    eq(roof!.source, 'percakapan', 'sumber percakapan');
  });

  await check('G2B-2.05 gedung: building-roof-type terderivasi → pick deterministik ROOF-TILE-PREMIUM', () => {
    const d = draftOf('buatkan RAB gedung kantor 3 lantai 15 x 10 m atap genteng', undefined, {
      structuredSpecs: [S('building-foundation', 'scope', 'Pondasi', 'Footplat')],
    });
    const roof = (d.structuredSpecs ?? []).find((s) => s.key === 'building-roof-type');
    assert(roof, 'spek building-roof-type terderivasi');
    eq(roof!.value, 'Genteng', 'nilai Genteng');
    const atapPart = d.parts.find((p) => p.scope.id === 'atap');
    assert(atapPart, 'part atap dibangun');
    eq(atapPart!.template.id, 'ROOF-TILE-PREMIUM', 'pick deterministik dari spek terderivasi');
    const cov = d.chainValidation?.specCoverage?.find((c) => c.key === 'building-roof-type');
    eq(cov?.status, 'USED', 'spek terderivasi USED di validasi rantai');
  });

  await check('G2B-2.06 unit deriveRoofSpecFromText: batas-batas', () => {
    eq(deriveRoofSpecFromText('kandang sapi', 'kandang', []), null, 'tanpa sebutan → null');
    eq(deriveRoofSpecFromText('atap galvalum', 'jalan', []), null, 'keluarga tanpa kunci atap → null');
    eq(deriveRoofSpecFromText('atap galvalum', null, []), null, 'tanpa keluarga → null');
    eq(
      deriveRoofSpecFromText('atap galvalum', 'kandang', [S('kandang-roof-material', 'material', 'Atap', 'Spandek')]),
      null,
      'spek atap sudah ada → null',
    );
    // Token mengikuti prioritas extractMaterialToken (satu sumber urutan).
    eq(extractRoofMaterialToken('atap spandek-galvalum'), 'galvalum', 'prioritas galvalum > spandek');
    eq(deriveRoofSpecFromText('atap spandek', 'gudang-industri', [])?.value, 'Spandek', 'label tampilan Spandek');
  });

  console.log('== G2B-3 (§17.11) — tipe rumah 54/60/90 di master registry ==');

  await check('G2B-3.01 registry kini 10 template; T54/T60/T90 terdaftar (status draft, belum direview)', () => {
    const all = masterBuildingTemplateRegistry.getAllTemplates();
    eq(all.length, 10, 'dropdown berisi 10 template');
    for (const [id, code] of [
      ['template-house-type-54-single-floor', 'HOUSE-T54-1FL'],
      ['template-house-type-60-single-floor', 'HOUSE-T60-1FL'],
      ['template-house-type-90-two-floor', 'HOUSE-T90-2FL'],
    ] as const) {
      const byId = masterBuildingTemplateRegistry.getTemplateById(id);
      const byCode = masterBuildingTemplateRegistry.getTemplateById(code);
      assert(byId, `${id} terdaftar`);
      eq(byCode?.id, id, `${code} terdaftar dengan kode yang sama`);
      eq(byId!.status, 'draft', `${id} berstatus draft (baru, belum direview QS)`);
      eq(byId!.reviewStatus.isReviewed, false, `${id} belum direview`);
    }
  });

  await check('G2B-3.02 ketiga tipe dapat dipilih jalur direct (54/60/90 + 54 2 lantai)', () => {
    const cases: Array<[string, number]> = [
      ['buatkan rab rumah type 54', 54],
      ['buatkan rab rumah type 60', 60],
      ['buatkan rab rumah type 90 2 lantai', 180],
      ['buatkan rab rumah type 54 2 lantai', 108],
    ];
    for (const [text, totalArea] of cases) {
      assert(findDirectTemplate(text), `findDirectTemplate cocok: ${text}`);
      const r = buildDirectRab(text);
      assert(r, `buildDirectRab tersusun: ${text}`);
      eq(r!.totalArea, totalArea, `${text}: luas total`);
      // MP-B1 (2026-12-01): 31 -> 38 item (7 perintilan baru).
      eq(r!.calc.items.length, 38, `${text}: 38 item`);
    }
  });

  await check('G2B-3.03 profil harga = T45 (38 ber-harga: 33 benchmark + 5 official; 0 jujur kosong)', () => {
    for (const id of [
      'template-house-type-54-single-floor',
      'template-house-type-60-single-floor',
      'template-house-type-90-two-floor',
    ]) {
      const tpl = masterBuildingTemplateRegistry.getTemplateById(id)!;
      const map = resolveTemplatePickerPricing(tpl);
      eq(map.size, 38, `${id}: 38 item`);
      for (const p of map.values()) eq(p.engineOk, true, `${id}: engineOk`);
      const priced = [...map.values()].filter((p) => p.unitPrice != null);
      eq(priced.length, 38, `${id}: 38 ber-harga`);
      eq(priced.filter((p) => p.priceKind === 'BENCHMARK').length, 33, `${id}: 33 benchmark`);
      eq(priced.filter((p) => p.priceKind === 'OFFICIAL').length, 5, `${id}: 5 official`);
      // G2 (2026-12-01): 3 struktur lantai 2 kini berharga pasar
      // BENCHMARK — bukan OFFICIAL; hanya kloset yang jujur kosong.
      // MP-B1 (2026-12-01): kloset jongkok + 7 perintilan baru juga
      // BENCHMARK — tidak ada lagi item jujur kosong.
      const byCode = new Map(
        tpl.workItems.map((w) => [w.defaultAhspCode, map.get(w.stableId)]),
      );
      for (const code of ['A.4.1.1.6', 'A.4.1.1.7', 'A.4.1.1.8']) {
        eq(byCode.get(code)?.priceKind, 'BENCHMARK', `${id}: ${code} BENCHMARK (bukan OFFICIAL)`);
        eq(byCode.get(code)?.priceStatus, 'PRICE_ESTIMATED', `${id}: ${code} PRICE_ESTIMATED`);
      }
      const unpriced = tpl.workItems
        .filter((w) => map.get(w.stableId)?.unitPrice == null)
        .map((w) => w.defaultAhspCode)
        .sort();
      eq(unpriced, [], `${id}: tidak ada lagi item jujur kosong (MP-B1)`);
    }
  });

  await check('G2B-3.04 hitungan katalog gabungan 183 TIDAK BERUBAH (registry berbeda)', () => {
    // Master registry (dropdown picker) ≠ katalog RabTemplateService
    // (183 template resmi). Penambahan 3 template master tidak mengubah 183.
    const officials = RabTemplateService.getInstance()
      .getAllTemplates()
      .filter((t) => t.metadata.source === 'EZRAB_OFFICIAL');
    eq(officials.length, 183, 'katalog gabungan tetap 183 template resmi');
  });

  await check('G2B-3.05 parser bebas menolak 54/60/90; type 100 2 lantai tetap konvensi tipe', () => {
    eq(parseFreeSpec('buatkan rab rumah type 54'), null, 'type 54 milik jalur direct');
    eq(parseFreeSpec('buatkan rab rumah type 60'), null, 'type 60 milik jalur direct');
    eq(parseFreeSpec('buatkan rab rumah type 90 2 lantai'), null, 'type 90 milik jalur direct');
    eq(buildSpecRab('buatkan rab rumah type 54'), null, 'buildSpecRab type 54 null');
    const s = parseFreeSpec('buatkan rab rumah type 100 2 lantai')!;
    eq(s.areaSource, 'type', 'type 100: basis konvensi tipe');
    eq(s.typeNumber, 100, 'type 100: nomor tipe');
    eq(s.footprintArea, 100, 'type 100: tapak 100');
    eq(s.totalArea, 200, 'type 100 2 lantai: total 200');
  });

  await check('G2B-3.06 ruang & parameter sesuai katalog (jumlah ruang = luas tipe; KT/KM katalog)', () => {
    const cases: Array<[string, number, number, number, number]> = [
      // [id, jumlah luas ruang, luas bangunan default, KT, KM]
      ['template-house-type-54-single-floor', 54, 54, 3, 1],
      ['template-house-type-60-single-floor', 60, 60, 3, 2],
      ['template-house-type-90-two-floor', 180, 180, 4, 2],
    ];
    for (const [id, spacesSum, area, kt, km] of cases) {
      const tpl = masterBuildingTemplateRegistry.getTemplateById(id)!;
      const sum = tpl.spaces.reduce((s, sp) => s + (sp.defaultArea ?? 0), 0);
      eqRp(sum, spacesSum, `${id}: jumlah luas ruang`);
      eq(tpl.parameters.buildingArea.defaultValue, area, `${id}: luas default`);
      eq(tpl.parameters.bedroomCount.defaultValue, kt, `${id}: ${kt} KT`);
      eq(tpl.parameters.bathroomCount.defaultValue, km, `${id}: ${km} KM`);
    }
  });

  console.log(`\nchatPerbaikanSemuaG2B.test: ${passed} PASS, ${failed} FAIL`);
  if (failures.length) {
    console.log(`Gagal: ${failures.join(' | ')}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
