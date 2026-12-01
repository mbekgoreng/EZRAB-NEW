/**
 * EZRAB — UNIVERSAL DIRECT RAB AI — TEST SUITE (2026-10-26)
 *
 * Menguji modul src/ai-tools/ezrab-ai/universalRab.ts (draft RAB lintas
 * cakupan dari katalog template 180 + engine generate yang sudah ada),
 * wiring registry-nya, dan perbaikan provenance di rabItemFactory.
 *
 * Cakupan:
 *  1. Intent/ekstraksi: paving 300 m2, jalan beton 1 km, jembatan 12 m,
 *     drainase U-Ditch 500 m, gedung kantor 3 lantai, renovasi beranggaran
 *     Rp150 juta, irigasi tanpa ukuran (needs-spec), permintaan ambigu,
 *     rumah typed (TETAP jalur rumah, bukan universal), multi-cakupan.
 *  2. Data/kalkulasi: harga resmi vs database vs manual vs belum
 *     tersedia; pasar TIDAK pernah diklaim tanpa bukti; unpriced tidak
 *     pernah Rp0; total PARSIAL vs ESTIMASI; unit mismatch; tanpa
 *     duplikat; revisi parameter menghitung ulang.
 *  3. Transfer: preview (dengan/tanpa proyek), payload (satuan, kode,
 *     mapping, provenance), dedup, provenance factory.
 *  4. Registry: CREATE_RAB_SUMMARY non-rumah mengembalikan tombol
 *     push-universal; rumah tetap ringkasan; revisi dikenali.
 *
 * Yang TIDAK dibuktikan suite ini (perlu browser/QA manual): rendering
 * 390 px, klik ganda tombol Push di UI, konflik spreadsheet live,
 * Supabase/RLS, dan fetch pasar live (tidak ada — lihat §7 laporan).
 *
 * Jalankan: npx --yes tsx src/test/universalRab.test.ts
 */

import { strict as assert } from 'assert';
import {
  buildUniversalDraft,
  detectScopes,
  extractUniversalSpec,
  computeTotals,
  effectiveItems,
  displayPriceStatus,
  formatUniversalDraftMessage,
  formatUncertainItemsMessage,
  looksLikeUniversalRevision,
  reviseUniversalDraft,
  buildPushPreview,
  buildPushPayload,
  formatPushPreviewMessage,
  dedupePushPayload,
  type UniversalDraft,
  type UniversalDraftItem,
} from '../ai-tools/ezrab-ai/universalRab';
import { executeIntent, tryContinueUniversalContext, clearUniversalContext, submitQuestionnaireAnswers, type ChatActionContext } from '../ai-tools/ezrab-ai/actionRegistry';
import { createRabItemRecord } from '../engine/rab/rabItemFactory';

// Mock localStorage for Node test environment (pola templateCatalog180.test.ts)
const storage: Record<string, string> = {};
(global as any).window = {
  localStorage: {
    getItem: (key: string) => storage[key] || null,
    setItem: (key: string, val: string) => { storage[key] = val; },
    removeItem: (key: string) => { delete storage[key]; },
    clear: () => { Object.keys(storage).forEach(k => delete storage[k]); },
  },
};
(global as any).localStorage = (global as any).window.localStorage;

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`  FAIL ${name}: ${(e as Error).message}`);
  }
}

function draftOf(text: string): UniversalDraft {
  const res = buildUniversalDraft(text);
  assert.equal(res.kind, 'draft', `diharapkan draft, dapat ${res.kind} untuk "${text}"`);
  if (res.kind !== 'draft') throw new Error('unreachable');
  return res.draft;
}

function ctxFor(rawText: string): ChatActionContext {
  return {
    navigate: () => undefined,
    rawText,
    currentMenu: 'chat-ai',
    activeProject: null,
    projects: [],
    projectTotal: null,
  } as unknown as ChatActionContext;
}

console.log('== 1. Intent / ekstraksi ==');

test('paving 300 m2 → draft PAV-KOMPLEK-6CM, luas 300, TANPA geometri terkaan', () => {
  const spec = extractUniversalSpec('Buatkan RAB jalan paving 300 m2');
  assert.equal(spec.areaM2, 300);
  assert.equal(spec.lengthM, null, 'panjang TIDAK boleh ditebak dari luas');
  assert.deepEqual(spec.scopes.map((s) => s.id), ['jalan']);
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  assert.equal(d.parts[0].template.id, 'PAV-KOMPLEK-6CM');
  assert.ok(effectiveItems(d).length >= 4, 'paving punya beberapa item, bukan 1');
  const msg = formatUniversalDraftMessage(d);
  assert.ok(!/panjang\s+100\s*m/i.test(msg), 'pesan tidak boleh mengklaim panjang 100 m');
  assert.ok(!/keliling\s+kanstin\s+206/i.test(msg), 'pesan tidak boleh mengklaim keliling kanstin turunan');
});

test('jalan beton 1 km → panjang 1000 m, template INFRA-ROAD-RIGID', () => {
  const spec = extractUniversalSpec('Buat RAB jalan beton sepanjang 1 km');
  assert.equal(spec.lengthM, 1000);
  const d = draftOf('Buat RAB jalan beton sepanjang 1 km');
  assert.equal(d.parts[0].template.id, 'INFRA-ROAD-RIGID');
});

test('jembatan beton bentang 12 m → span 12, template BRG-GIRDER-20M', () => {
  const spec = extractUniversalSpec('Buat RAB jembatan beton bentang 12 meter');
  assert.equal(spec.spanM, 12);
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  assert.equal(d.parts[0].template.id, 'BRG-GIRDER-20M');
});

test('jembatan beton bentang 50 m → needs-spec (bukan substitusi baja diam-diam)', () => {
  const res = buildUniversalDraft('Buat RAB jembatan beton bentang 50 meter');
  assert.equal(res.kind, 'needs-spec');
  if (res.kind === 'needs-spec') assert.ok(res.missing.join(' ').includes('DED'));
});

test('drainase U-Ditch 500 m → panjang 500, template SDA-DRAIN-UDITCH', () => {
  const spec = extractUniversalSpec('Buat RAB saluran drainase U-Ditch sepanjang 500 meter');
  assert.equal(spec.lengthM, 500);
  const d = draftOf('Buat RAB saluran drainase U-Ditch sepanjang 500 meter');
  assert.equal(d.parts[0].template.id, 'SDA-DRAIN-UDITCH');
});

test('gedung kantor 3 lantai → lantai 3, template BLD-OFFICE-MULTI', () => {
  const spec = extractUniversalSpec('Buat RAB gedung kantor 3 lantai');
  assert.equal(spec.floors, 3);
  const d = draftOf('Buat RAB gedung kantor 3 lantai');
  assert.equal(d.parts[0].template.id, 'BLD-OFFICE-MULTI');
});

test('renovasi anggaran Rp150 juta → budgetCap 150.000.000 + perbandingan DI BAWAH', () => {
  const spec = extractUniversalSpec('Buat RAB renovasi rumah dengan anggaran Rp150 juta');
  assert.equal(spec.budgetCap, 150_000_000);
  const d = draftOf('Buat RAB renovasi rumah dengan anggaran Rp150 juta');
  assert.equal(d.spec.budgetCap, 150_000_000);
  const msg = formatUniversalDraftMessage(d);
  assert.ok(msg.includes('Rp 150.000.000'), 'pesan menampilkan anggaran');
  assert.ok(msg.includes('DI BAWAH'), 'estimasi di bawah anggaran harus dinyatakan');
});

// Budget "uang …" (2026-11-22): prompt owner "saya ada uang 120jt …"
// sebelumnya TIDAK tertangkap sebagai cap anggaran. Type 36 di string
// owner hanya contoh — parsing budget generik, tanpa preset tipe.
test('budget "uang 120jt" (string persis owner, type 36) → budgetCap 120.000.000', () => {
  const spec = extractUniversalSpec('saya ada uang 120jt saya ingin kamu buatkan rab untuk rumah type 36, apa saja pekerjaan dan spek materialnya?');
  assert.equal(spec.budgetCap, 120_000_000);
});

test('budget "uang" generik — BUKAN khusus type 36 (type 45 + ukuran custom)', () => {
  assert.equal(extractUniversalSpec('saya ada uang 200jt, buatkan RAB rumah type 45').budgetCap, 200_000_000);
  assert.equal(extractUniversalSpec('saya ada uang 175jt, buatkan RAB rumah 7x12').budgetCap, 175_000_000);
  assert.equal(extractUniversalSpec('uang 120jt').budgetCap, 120_000_000);
});

test('guard budget: "uang muka/jalan/saku" BUKAN cap anggaran; "ruang 120jt" tidak tertangkap', () => {
  assert.equal(extractUniversalSpec('uang muka 50jt').budgetCap, null);
  assert.equal(extractUniversalSpec('uang jalan 500rb').budgetCap, null);
  assert.equal(extractUniversalSpec('uang saku 2jt').budgetCap, null);
  assert.equal(extractUniversalSpec('ruang 120jt').budgetCap, null);
});

test('bentuk anggaran lama tetap terbaca (anggaran/budget/dana/Rp)', () => {
  assert.equal(extractUniversalSpec('anggaran 300jt').budgetCap, 300_000_000);
  assert.equal(extractUniversalSpec('budget 250 juta').budgetCap, 250_000_000);
  assert.equal(extractUniversalSpec('dana 120jt').budgetCap, 120_000_000);
  assert.equal(extractUniversalSpec('anggaran Rp 500.000.000').budgetCap, 500_000_000);
});

test('irigasi tanpa ukuran → needs-spec dengan SATU pertanyaan ukuran utama', () => {
  const res = buildUniversalDraft('Buat RAB pekerjaan irigasi');
  assert.equal(res.kind, 'needs-spec');
  if (res.kind === 'needs-spec') {
    assert.equal(res.missing.length, 1, 'satu pertanyaan paling penting saja');
    assert.ok(res.missing[0].includes('panjang') || res.missing[0].includes('luas'));
  }
});

test('permintaan terlalu ambigu → klarifikasi objek terpandu (finalisasi §4)', () => {
  // Perilaku diubah OLEH BRIEF finalisasi §4 (owner 2026-11-08):
  // permintaan berniat RAB tanpa objek yang teridentifikasi WAJIB
  // mendapat klarifikasi terpandu (needs-spec) — kasus dataset amb-025
  // ('buatkan rab sesuatu yang besar'). Asersi lama 'unsupported'
  // adalah perilaku yang dinyatakan cacat oleh brief itu. Yang tetap
  // dijaga dari asersi lama: 'unsupported' HANYA untuk pesan tanpa
  // niat RAB sama sekali (dibuktikan di suite buildingTypology F4).
  const res = buildUniversalDraft('Buatkan RAB');
  assert.equal(res.kind, 'needs-spec');
  if (res.kind === 'needs-spec') {
    assert.ok(/objek/i.test(res.reason), 'klarifikasi menanyakan objek pekerjaan');
  }
});

test('rumah typed T70 2 lantai → lapisan universal tidak mengklaim (TETAP jalur rumah directRab/specRab)', () => {
  // Kontrak antar-lapisan yang dijaga asersi lama: buildUniversalDraft
  // TIDAK BOLEH membuat draft rumah typed — rumah adalah jalur
  // directRab/specRab di produksi (intentRouter CREATE_RAB_DIRECT).
  // Bentuk pengembalian berubah needs-spec sejak klarifikasi terpandu
  // §4 (fungsi generik 'rumah' dikenali tipologi → ditanya ukurannya),
  // tetapi TIDAK PERNAH draft dari lapisan ini; dan cakupan tetap
  // kosong persis seperti asersi lama.
  const res = buildUniversalDraft('Buatkan RAB rumah type 70 2 lantai');
  assert.notEqual(res.kind, 'draft');
  assert.deepEqual(detectScopes('Buatkan RAB rumah type 70 2 lantai').map((s) => s.id), []);
});

test('multi-cakupan pondasi+struktur+atap+finishing → 4 part, 1 draft', () => {
  const d = draftOf('Buat RAB pekerjaan pondasi, struktur beton, atap, dan finishing luas 200 m2');
  assert.equal(d.parts.length, 4);
  assert.ok(effectiveItems(d).length > 20, 'multi-cakupan menghasilkan banyak item');
});

console.log('== 2. Data / kalkulasi / provenance harga ==');

test('harga resmi tersedia: draft jembatan punya verifiedTotal > 0 dan officialCount > 0', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const t = computeTotals(d);
  assert.ok(t.officialCount > 0, 'setidaknya satu item OFFICIAL');
  assert.ok(t.verifiedTotal > 0);
});

test('harga paving campuran resmi + pasar: marketCount > 0, verifiedTotal > 0, status ESTIMASI', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const t = computeTotals(d);
  assert.ok(t.marketCount > 0, 'draft paving mengandung harga referensi pasar dari tabel tersimpan');
  // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): G7 melengkapi
  // PAV-KOMPLEK-6CM (readiness 0% → 80%) — draft paving kini MEMILIKI
  // harga resmi (verifiedTotal Rp84.253.213, bukan 0); yang tetap
  // dijaga: harga pasar TIDAK PERNAH masuk total terverifikasi.
  assert.ok(t.verifiedTotal > 0, 'draft paving kini punya harga resmi (G7)');
  assert.ok(t.estimatedTotal > 0);
  assert.equal(t.status, 'ESTIMASI', 'draft campuran resmi+pasar = ESTIMASI, bukan FINAL/RESMI');
  // Ember database murni (asumsi/legacy) kosong pada draft ini — ditegaskan,
  // bukan disembunyikan: semua harga non-resmi di sini adalah pasar.
  assert.equal(t.databaseCount, 0);
});

test('referensi pasar: item MARKET_REFERENCE dilabeli REFERENSI PASAR, masuk ember pasar, TIDAK PERNAH terverifikasi', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const market = effectiveItems(d).filter((i) => i.priceSourceKind === 'MARKET_REFERENCE');
  assert.ok(market.length >= 1, 'draft paving mengandung item referensi pasar dari tabel tersimpan');
  const t = computeTotals(d);
  assert.equal(t.marketCount, market.length);
  assert.ok(t.marketTotal > 0);
  for (const it of market) {
    assert.equal(displayPriceStatus(it).label, 'REFERENSI PASAR');
    assert.notEqual(it.priceSourceKind, 'OFFICIAL_AHSP');
  }
  // Total terverifikasi hanya menjumlah OFFICIAL — pasar tidak menggelembungkannya.
  const verifiedSum = effectiveItems(d)
    .filter((i) => i.priceSourceKind === 'OFFICIAL_AHSP' && i.unitPrice != null)
    .reduce((acc, i) => acc + i.volume * (i.unitPrice as number), 0);
  assert.ok(Math.abs(t.verifiedTotal - verifiedSum) < 1);
});

test('harga tidak ditemukan: irigasi taman punya item unpriced, status PARSIAL, "Harga belum tersedia"', () => {
  // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): fixture dialihkan
  // dari jembatan ke LAND-IRRIGATION-SYSTEM — G4 menghargai Siar Muai
  // sehingga jembatan kini 0 unpriced; sprinkler pop-up irigasi taman
  // SENGAJA tanpa harga (G5: tidak ada kode kanonis + tidak ada harga
  // arsip) dan tetap menjadi pembawa jalur kejujuran PARSIAL.
  const d = draftOf('Buatkan RAB sistem irigasi taman kawasan luas 1000 m2');
  const t = computeTotals(d);
  assert.ok(t.unpricedCount >= 1);
  assert.equal(t.status, 'PARSIAL');
  const msg = formatUniversalDraftMessage(d);
  assert.ok(msg.includes('Harga belum tersedia'));
  // P6-B merender penjelasan sumber harga apa adanya; kalimat
  // kejujuran "bukan Rp0" di penjelasan item tanpa harga BOLEH
  // muncul. Yang tetap dilarang: Rp0 sebagai HARGA tampil — setiap
  // kemunculan 'Rp0' harus berada dalam frasa 'bukan Rp0'.
  const rp0Total = msg.split('Rp0').length - 1;
  const rp0Honest = (msg.match(/bukan Rp0/g) ?? []).length;
  assert.equal(rp0Total, rp0Honest, 'tidak boleh ada Rp0 untuk item tanpa harga di luar frasa "bukan Rp0"');
  assert.ok(!/\|\s*Rp\s*0\s*\|/.test(msg), 'tidak ada sel harga Rp0 di tabel');
});

test('total hanya menjumlah item berharga: estimatedTotal = Σ volume × harga item berharga', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const t = computeTotals(d);
  const sum = effectiveItems(d).reduce(
    (acc, i) => acc + (i.unitPrice != null ? i.volume * i.unitPrice : 0), 0
  );
  assert.ok(Math.abs(t.estimatedTotal - sum) < 1, `estimatedTotal ${t.estimatedTotal} ≠ Σ ${sum}`);
});

test('label harga: RESMI / DATABASE / MANUAL / BELUM TERSEDIA terpisah dengan benar', () => {
  const base: UniversalDraftItem = {
    id: 'x', description: 'Uji', volume: 1, unit: 'm2', unitPrice: 1000,
    priceStatus: 'PRICE_RESOLVED', ahspCode: null, ahspMappingStatus: 'NEEDS_MAPPING',
  };
  assert.equal(displayPriceStatus({ ...base, priceSourceKind: 'OFFICIAL_AHSP' }).label, 'RESMI AHSP');
  assert.equal(displayPriceStatus({ ...base, priceSourceKind: 'EZRAB_ASSUMPTION' }).label, 'HARGA DATABASE');
  assert.equal(displayPriceStatus({ ...base, priceSourceKind: 'MARKET_REFERENCE' }).label, 'REFERENSI PASAR');
  assert.equal(displayPriceStatus({ ...base, unitPrice: 1000, priceStatus: 'PRICE_MANUAL' }).label, 'HARGA MANUAL');
  assert.equal(displayPriceStatus({ ...base, unitPrice: null, priceStatus: 'PRICE_UNRESOLVED' }).label, 'BELUM TERSEDIA');
});

test('unit mismatch → HARGA DATABASE, tidak pernah RESMI AHSP', () => {
  const item: UniversalDraftItem = {
    id: 'x', description: 'Uji mismatch', volume: 1, unit: 'm2', unitPrice: 1000,
    priceStatus: 'PRICE_RESOLVED', ahspCode: '3.7.4', ahspMappingStatus: 'UNIT_MISMATCH',
    priceSourceKind: 'EZRAB_ASSUMPTION',
  };
  const disp = displayPriceStatus(item);
  assert.equal(disp.label, 'HARGA DATABASE');
  assert.ok(disp.detail.includes('UNIT_MISMATCH'));
});

test('tanpa duplikat: id item unik di dalam draft (jembatan & multi-cakupan)', () => {
  for (const text of [
    'Buat RAB jembatan beton bentang 12 meter',
    'Buat RAB pekerjaan pondasi, struktur beton, atap, dan finishing luas 200 m2',
  ]) {
    const d = draftOf(text);
    const ids = effectiveItems(d).map((i) => i.id);
    assert.equal(new Set(ids).size, ids.length, `duplikat id pada "${text}"`);
  }
});

console.log('== 3. Revisi interaktif ==');

test('revisi luas 300 → 600 m2: total berubah naik, versi +1, id draft sama', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const before = computeTotals(d).estimatedTotal;
  const idBefore = d.id;
  const rev = reviseUniversalDraft(d, 'ubah luas menjadi 600 m2');
  assert.ok(rev, 'revisi dikenali');
  assert.equal(rev.ok, true);
  assert.equal(d.version, 2, 'revisi memutasi draft in-place dan menaikkan versi');
  assert.equal(d.id, idBefore);
  assert.equal(d.spec.areaM2, 600);
  assert.ok(computeTotals(d).estimatedTotal > before, 'total harus naik saat luas digandakan');
});

test('revisi hapus item 1: jumlah item berkurang 1, versi +1', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const before = effectiveItems(d).length;
  const rev = reviseUniversalDraft(d, 'hapus item 1');
  assert.ok(rev && rev.ok);
  assert.equal(effectiveItems(d).length, before - 1);
  assert.equal(d.version, 2);
});

test('revisi harga manual: item 1 menjadi PRICE_MANUAL Rp500.000, masuk manualTotal', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const rev = reviseUniversalDraft(d, 'gunakan harga manual Rp 500.000 untuk item 1');
  assert.ok(rev && rev.ok);
  const first = effectiveItems(d)[0];
  assert.equal(first.unitPrice, 500_000);
  assert.equal(first.priceStatus, 'PRICE_MANUAL');
  assert.ok(computeTotals(d).manualTotal >= 500_000);
});

test('revisi ganti varian: paving → industri mengganti template part', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const rev = reviseUniversalDraft(d, 'ganti paving menjadi industri');
  assert.ok(rev && rev.ok);
  assert.equal(d.parts[0].template.id, 'PAV-INDUSTRI-8CM');
});

test('tampilkan item belum pasti: pesan memuat daftar + kata "belum pasti"', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const rev = reviseUniversalDraft(d, 'tampilkan item yang belum pasti');
  assert.ok(rev && rev.ok);
  assert.ok(rev.message.includes('belum pasti'));
  assert.ok(rev.message.length > 50);
});

test('hitung ulang total: versi +1 dan pesan konfirmasi', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const rev = reviseUniversalDraft(d, 'hitung ulang total');
  assert.ok(rev && rev.ok);
  assert.equal(d.version, 2);
  assert.ok(rev.message.includes('dihitung ulang'));
});

test('deteksi revisi: revisi dikenali, permintaan RAB baru & navigasi tidak', () => {
  assert.equal(looksLikeUniversalRevision('ubah luas menjadi 120 m2'), true);
  assert.equal(looksLikeUniversalRevision('hapus item 3'), true);
  assert.equal(looksLikeUniversalRevision('buatkan RAB jalan baru'), false);
  assert.equal(looksLikeUniversalRevision('buka spreadsheet'), false);
});

test('formatUncertainItemsMessage memuat item tanpa harga draft jembatan', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const msg = formatUncertainItemsMessage(d);
  assert.ok(msg.includes('belum pasti') || msg.includes('Harga belum tersedia'));
});

console.log('== 4. Transfer: preview, payload, dedup, provenance factory ==');

test('preview: jumlah item & total cocok dengan draft; tanpa proyek → "belum ada proyek aktif"', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const pv = buildPushPreview(d);
  assert.equal(pv.itemCount, effectiveItems(d).length);
  assert.equal(pv.unpricedItems.length, computeTotals(d).unpricedCount);
  const msg = formatPushPreviewMessage(d, pv, null);
  assert.ok(msg.includes('belum ada proyek aktif'));
  assert.ok(msg.includes('Konfirmasi Transfer') || msg.includes('konfirmasi'));
});

test('payload mempertahankan satuan, kode, mapping, provenance; unpriced → PRICE_UNRESOLVED tanpa unitPrice', () => {
  // PEMBARUAN KOORDINATOR FINAL-PHASE (2026-11-30): fixture dialihkan
  // dari jembatan (kini 0 unpriced sesudah G4) ke LAND-IRRIGATION-
  // SYSTEM (sprinkler pop-up tanpa harga, G5) agar jalur unpriced
  // dalam payload tetap teruji.
  const d = draftOf('Buatkan RAB sistem irigasi taman kawasan luas 1000 m2');
  const payload = buildPushPayload(d);
  assert.equal(payload.length, effectiveItems(d).length);
  const unpriced = payload.filter((p) => p.priceStatus === 'PRICE_UNRESOLVED');
  assert.ok(unpriced.length >= 1);
  for (const p of unpriced) assert.equal(p.unitPrice, undefined, 'unpriced tidak boleh membawa unitPrice');
  const priced = payload.find((p) => p.priceStatus === 'PRICE_RESOLVED');
  assert.ok(priced, 'ada item berharga');
  assert.ok(priced.unit && priced.description);
  assert.ok('ahspCode' in priced || 'code' in priced, 'payload membawa kode');
  assert.ok('ahspMappingStatus' in priced, 'payload membawa status pemetaan');
  assert.ok('priceSourceName' in priced || 'priceSourceKind' in priced, 'payload membawa provenance');
});

test('payload harga manual mempertahankan PRICE_MANUAL', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const rev = reviseUniversalDraft(d, 'gunakan harga manual Rp 500.000 untuk item 1');
  assert.ok(rev && rev.ok);
  const payload = buildPushPayload(d);
  assert.equal(payload[0].priceStatus, 'PRICE_MANUAL');
  assert.equal(payload[0].unitPrice, 500_000);
});

test('dedup: item yang sudah ada di spreadsheet dilewati (kode+uraian)', () => {
  const d = draftOf('Buatkan RAB jalan paving 300 m2');
  const payload = buildPushPayload(d);
  const existing = [{ code: payload[0].code, description: payload[0].description.replace(/^\[Chat AI\] /, '') }];
  const { newItems, dupCount } = dedupePushPayload(payload, existing);
  assert.equal(dupCount, 1);
  assert.equal(newItems.length, payload.length - 1);
});

test('factory: provenance diteruskan ke record; PRICE_UNRESOLVED tetap menolkan harga', () => {
  const rec = createRabItemRecord({
    code: 'TEST-1', description: 'Uji provenance', volume: 10, unit: 'm2',
    unitPrice: 12345, priceStatus: 'PRICE_RESOLVED',
    priceSourceKind: 'OFFICIAL_AHSP', priceSourceLabel: 'RESMI AHSP',
    priceSourceName: 'AHSP 2026', ahspMappingStatus: 'VERIFIED',
  } as never);
  // Keputusan B (Sprint 3.1): record ini TANPA ahspCode — klaim OFFICIAL_AHSP
  // tanpa kode kanonis terverifikasi BUKAN provenance resmi yang sah, maka
  // factory menurunkannya ke UNRESOLVED (dulu tes ini mengharapkan pass-through).
  assert.equal((rec as { priceSourceKind?: string }).priceSourceKind, 'UNRESOLVED');
  assert.equal((rec as { priceSourceName?: string | null }).priceSourceName, 'AHSP 2026');
  assert.equal((rec as { ahspMappingStatus?: string }).ahspMappingStatus, 'VERIFIED');
  const unpriced = createRabItemRecord({
    code: 'TEST-2', description: 'Tanpa harga', volume: 5, unit: 'm2',
    unitPrice: 9999, priceStatus: 'PRICE_UNRESOLVED',
  } as never);
  assert.equal(unpriced.unitPrice, 0, 'PRICE_UNRESOLVED menolkan harga di record (sentinel lama dipertahankan)');
});

console.log('== 5. Registry wiring ==');

test('CREATE_RAB_SUMMARY jalan beton → (Universal Intake §5B: lebar ditanyakan) → brief → draft + tombol push-universal', () => {
  // Pin lama ("draft langsung") digantikan perilaku yang diperintah-
  // kan master prompt Universal Intake owner 2026-11-10 Contoh B:
  // panjang tercatat, lebar DITANYAKAN sebelum draft disusun. Wiring
  // registry yang dijaga tes ini (draft kanonis + push-universal +
  // tanpa konfirmasi langsung) diverifikasi di ujung alur barunya.
  // PIN DIPERBARUI TERBUKA (Adaptive Questionnaire, direktif owner
  // 2026-11-12 §6): jawaban lebar kini membuka langkah kuesioner
  // spesifikasi jalan sebelum brief (kelas lalu lintas/tanah dasar/
  // drainase samping belum diketahui). Wiring yang dijaga tes ini
  // tidak berubah; asersi brief dijalankan pada hasil kirim kuesioner
  // (semua dilewati = "Belum ditentukan").
  clearUniversalContext();
  const ask = executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor('Buat RAB jalan beton sepanjang 1 km'));
  assert.equal(ask.ok, true);
  assert.ok(ask.message.includes('lebar jalan'), 'lebar ditanyakan dulu (Contoh B)');
  const jawabLebar = tryContinueUniversalContext('lebarnya 5 meter');
  assert.ok(jawabLebar && jawabLebar.questionnaire, 'kuesioner jalan tampil sesudah jawaban lebar');
  const brief = submitQuestionnaireAnswers({});
  assert.ok(brief.message.includes('Brief proyek'), 'brief tampil sebelum generate');
  const res = tryContinueUniversalContext('itu aja');
  assert.equal(res.ok, true);
  assert.ok(res.message.includes('| No |'), 'pesan memuat tabel markdown');
  assert.ok(res.actions?.some((a: { action: { kind: string } }) => a.action.kind === 'push-universal'), 'tombol push-universal ada');
  assert.ok(res.actions?.some((a: { action: { kind: string } }) => a.action.kind === 'push-universal-confirm') === false, 'konfirmasi TIDAK langsung tampil (preview dulu)');
});

test('CREATE_RAB_SUMMARY rumah → ringkasan, TANPA tombol push-universal (jalur rumah utuh)', () => {
  const res = executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor('buatkan rab rumah tinggal di bogor'));
  assert.equal(res.ok, true);
  assert.ok(!res.actions?.some((a) => a.action.kind === 'push-universal'));
});

test('CREATE_RAB_DIRECT rumah typed → choice card, TANPA push-universal', () => {
  const res = executeIntent('CREATE_RAB_DIRECT', undefined, ctxFor('Buatkan RAB rumah type 70 2 lantai'));
  assert.equal(res.ok, true);
  assert.ok(!res.actions?.some((a) => a.action.kind === 'push-universal'));
});

test('pesan draft memuat header (judul, tipe proyek, status) + footer (total terverifikasi/estimasi)', () => {
  const d = draftOf('Buat RAB jembatan beton bentang 12 meter');
  const msg = formatUniversalDraftMessage(d);
  assert.ok(msg.includes(d.title));
  assert.ok(msg.includes('Total terverifikasi'));
  assert.ok(msg.includes('Total estimasi'));
  assert.ok(msg.includes('| No |'));
});

console.log(`\nUNIVERSAL RAB: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
