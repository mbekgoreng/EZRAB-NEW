/**
 * D-05 — Finalisasi Full AI TIDAK membawa user ke spreadsheet RAB
 * (gejala user 2026-11-30 22:01: klik "Konfirmasi & Masukkan ke RAB" →
 * dialog "Ya, Masukkan ke RAB" → layar tetap di hasil DED).
 *
 * Perbaikan: FullAiResultView menerima prop opsional onOpenSpreadsheet
 * (disalurkan view.tsx dari handleOpenSpreadsheet → tab 'rab-estimasi',
 * tujuan yang sama dengan tombol "Buka RAB" jalur standar) dan sesudah
 * finalisasi sukses memanggilnya sesudah jeda 2 detik (toast sukses
 * sempat terbaca; notifikasi global notificationBus tetap tampil
 * sesudah navigasi). Tombol konfirmasi tetap terkunci menjadi chip
 * "Sudah Masuk ke RAB"; tombol "Buka RAB" manual tampil sesudah
 * finalisasi sebagai jalan cadangan.
 *
 * Guard double-insert dua lapis:
 *  1. View: `confirmed` + ref in-flight sinkron di handleFinalize —
 *     pemanggilan kedua (klik ganda / programatik) tidak menjalankan
 *     onFinalize lagi.
 *  2. Store: finalizationKey G4 deterministik — bulkAddRabItems menolak
 *     kunci yang sama sebagai no-op duplikat (0 item ditambah).
 *     Lapis 2 diuji di sini lewat helper murni yang sama dengan yang
 *     dipakai bulkAddRabItems (pola sprint3Finalization.src.ts);
 *     closure React bulkAddRabItems sendiri tidak dirender headless.
 *
 * Gaya plain-tsx (tanpa vitest — vitest tidak terinstal di sandbox):
 * jalankan dari ROOT repo: `npx tsx src/test/d05FullAiFinalizeNav.test.ts`
 */
import { strict as assert } from 'assert';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  buildFinalizationKey,
  type FinalizationKeyItem,
} from '../ai-tools/ded-ai-estimate/finalizationKey';
import {
  isFinalizationKeyApplied,
  applyFinalizationKey,
  type FinalizationKeyRegistry,
} from '../context/ProjectContext';

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e: any) {
    failed += 1;
    console.log(`  FAIL ${name}: ${e?.message ?? e}`);
  }
}
const here = dirname(fileURLToPath(import.meta.url));
const srcOf = (rel: string) => readFileSync(join(here, rel), 'utf8');

const fullAiView = srcOf('../ai-tools/ded-full-ai/FullAiResultView.tsx');
const view = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
const stdView = srcOf('../ai-tools/ded-ai-estimate/DedAiResultView.tsx');

// Segmen handleFinalize FullAiResultView (sampai penutup komponen).
const hIdx = fullAiView.indexOf('const handleFinalize = async ()');
assert.ok(hIdx >= 0, 'handleFinalize ditemukan di FullAiResultView');
const finalizeSeg = fullAiView.slice(hIdx, hIdx + 4000);

// ------------------------------------------------------- 1. navigasi
console.log('== 1. Navigasi ke RAB sesudah finalisasi sukses (D-05) ==');

check('1.1 FullAiResultView menerima prop opsional onOpenSpreadsheet', () => {
  assert.ok(
    fullAiView.includes('onOpenSpreadsheet?: () => void;'),
    'prop onOpenSpreadsheet?: () => void dideklarasikan di Props'
  );
  assert.ok(
    fullAiView.includes('onOpenSpreadsheet, onBack'),
    'prop didestruktur di signature komponen'
  );
});

check('1.2 view.tsx menyalurkan handleOpenSpreadsheet ke FullAiResultView', () => {
  const rIdx = view.indexOf('<FullAiResultView');
  assert.ok(rIdx >= 0, 'render FullAiResultView ditemukan di view.tsx');
  const seg = view.slice(rIdx, rIdx + 600);
  assert.ok(
    seg.includes('onOpenSpreadsheet={handleOpenSpreadsheet}'),
    'prop onOpenSpreadsheet={handleOpenSpreadsheet} diteruskan'
  );
});

check('1.3 handleOpenSpreadsheet menuju tab yang sama dengan jalur standar', () => {
  const oIdx = view.indexOf('const handleOpenSpreadsheet');
  assert.ok(oIdx >= 0, 'handleOpenSpreadsheet ditemukan');
  // Sisa 4a (2026-12-03): handler menyelesaikan proyek tujuan
  // finalisasi sebelum berpindah tab yang sama. Ronde 5: navigasi
  // membawa target ke route (tanpa itu route-sync membatalkan
  // target — cacat live Push #21).
  const seg = view.slice(oIdx, oIdx + 3200);
  assert.ok(seg.includes("onNavigateToTab('rab-estimasi', targetProjectId ?? undefined)"), "tujuan = tab 'rab-estimasi' + proyek tujuan");
  assert.ok(seg.includes('resolveFinalizeSpreadsheetTarget({'), 'target proyek tujuan diselesaikan eksplisit');
  // Jalur standar memakai handler yang sama (bukan tujuan berbeda).
  const stdIdx = stdView.indexOf('onOpenSpreadsheet');
  assert.ok(stdIdx >= 0, 'DedAiResultView memakai onOpenSpreadsheet');
  assert.ok(
    view.includes('onOpenSpreadsheet={handleOpenSpreadsheet}'),
    'kedua result view memakai handleOpenSpreadsheet yang sama'
  );
});

check('1.4 sukses finalisasi → navigasi terjadwal (bukan instan, toast sempat terbaca)', () => {
  // Di dalam cabang res.ok, sesudah showToast sukses.
  const okIdx = finalizeSeg.indexOf('if (res.ok) {');
  assert.ok(okIdx >= 0, 'cabang res.ok ditemukan');
  const okSeg = finalizeSeg.slice(okIdx, okIdx + 1200);
  assert.ok(okSeg.includes('showToast('), 'toast sukses tetap ditampilkan');
  assert.ok(
    okSeg.indexOf('showToast(') < okSeg.indexOf('setTimeout'),
    'toast ditampilkan SEBELUM navigasi dijadwalkan'
  );
  assert.ok(okSeg.includes('window.setTimeout(() => { onOpenSpreadsheet(); }, 2000)'),
    'navigasi dijadwalkan 2000 ms sesudah sukses');
  assert.ok(okSeg.includes('if (onOpenSpreadsheet) {'),
    'navigasi hanya bila prop tersedia (tanpa prop = perilaku lama)');
});

check('1.5 gagal finalisasi → TIDAK ada navigasi', () => {
  // setTimeout navigasi hanya ada di dalam cabang res.ok.
  const okIdx = finalizeSeg.indexOf('if (res.ok) {');
  const beforeOk = finalizeSeg.slice(0, okIdx);
  assert.ok(!beforeOk.includes('onOpenSpreadsheet()'), 'tidak ada pemanggilan navigasi di luar cabang sukses');
  assert.ok(!beforeOk.includes('navTimer.current = window.setTimeout'),
    'tidak ada penjadwalan navigasi sebelum cabang sukses');
});

check('1.6 tombol "Buka RAB" manual tampil sesudah finalisasi (paritas standar)', () => {
  assert.ok(
    fullAiView.includes('{confirmed && onOpenSpreadsheet && ('),
    'tombol Buka RAB dirender hanya bila confirmed && prop ada'
  );
  assert.ok(
    fullAiView.includes("t('ai.ded.result.act_open_rab')"),
    'label memakai kunci i18n yang sama dengan jalur standar (Buka Spreadsheet RAB)'
  );
});

// ------------------------------------------------- 2. guard double-insert
console.log('== 2. Guard double-insert (view + store) ==');

check('2.1 handleFinalize menolak pemanggilan kedua via confirmed + ref in-flight', () => {
  // Perbaikan finalisasi diam 2026-12-02: penolakan klik kedua
  // tetap berlaku, tetapi dengan umpan balik terlihat (toast) —
  // pin return-diam lama diganti pin perilaku baru.
  assert.ok(
    finalizeSeg.includes('if (confirmed)') && finalizeSeg.includes("t('ai.ded.result.finalize_already')"),
    'klik sesudah terkonfirmasi diberi tahu sudah tersimpan'
  );
  assert.ok(
    finalizeSeg.includes('if (finalizeInFlight.current)') && finalizeSeg.includes("t('ai.ded.result.finalize_inflight')"),
    'klik saat in-flight ditolak dengan toast (bukan diam)'
  );
  assert.ok(
    finalizeSeg.includes('finalizeInFlight.current = true;'),
    'ref ditandai sebelum await onFinalize'
  );
  assert.ok(
    finalizeSeg.includes('finally {'),
    'reset ref di finally (gagal tetap bisa retry)'
  );
  const finIdx = finalizeSeg.indexOf('finally {');
  const finSeg = finalizeSeg.slice(finIdx, finIdx + 200);
  assert.ok(finSeg.includes('finalizeInFlight.current = false;'), 'ref direset di finally');
});

check('2.2 tombol konfirmasi terkunci sesudah sukses + dialog tak bisa dibuka ulang', () => {
  // Perbaikan finalisasi diam 2026-12-02: tombol tidak lagi
  // disabled oleh gerbang (disabled menelan klik tanpa umpan
  // balik); klik saat terkunci menjelaskan + menggeser ke gerbang.
  // Disabled tetap saat berjalan/terkonfirmasi.
  assert.ok(
    fullAiView.includes('disabled={finalizing || confirmed}'),
    'tombol konfirmasi disabled saat berjalan/confirmed'
  );
  assert.ok(
    fullAiView.includes('aria-disabled={!gateComplete}'),
    'keadaan terkunci gerbang dinyatakan aksesibel'
  );
  assert.ok(
    fullAiView.includes('if (!gateComplete) { explainFinalizeLocked(); return; }'),
    'klik saat gerbang belum lengkap menjelaskan alasannya (bukan diam)'
  );
  assert.ok(
    fullAiView.includes('setConfirmOpen(true);'),
    'dialog hanya dibuka sesudah gerbang lengkap'
  );
  assert.ok(
    fullAiView.includes("confirmed ? 'Sudah Masuk ke RAB'"),
    'tombol menjadi chip "Sudah Masuk ke RAB" sesudah sukses'
  );
});

check('2.3 [BEHAVIOURAL] kunci finalisasi deterministik: item sama (urutan beda) → kunci sama', () => {
  const a: FinalizationKeyItem[] = [
    { description: 'Pekerjaan A', unit: 'm3', volume: 10, unitPrice: 100000, priceSourceKind: 'AI_ESTIMATE' },
    { description: 'Pekerjaan B', unit: 'm2', volume: 5, unitPrice: 50000, priceSourceKind: 'AHSP_2026' },
  ];
  const b: FinalizationKeyItem[] = [...a].reverse();
  assert.equal(buildFinalizationKey('prj-1', a), buildFinalizationKey('prj-1', b),
    'urutan item tidak mengubah kunci');
  const changed: FinalizationKeyItem[] = [
    { ...a[0], volume: 11 },
    a[1],
  ];
  assert.notEqual(buildFinalizationKey('prj-1', a), buildFinalizationKey('prj-1', changed),
    'item berubah → kunci berubah (finalisasi baru yang sah)');
  assert.notEqual(buildFinalizationKey('prj-1', a), buildFinalizationKey('prj-2', a),
    'proyek beda → kunci beda');
});

check('2.4 [BEHAVIOURAL] finalize dua kali → insert sekali (simulasi alur bulkAdd)', () => {
  // Simulasi keputusan bulkAddRabItems dengan helper murni ASLI, dalam
  // urutan yang sama: cek duplikat → insert → catat kunci.
  const items: FinalizationKeyItem[] = [
    { description: 'Pekerjaan A', unit: 'm3', volume: 10, unitPrice: 100000, priceSourceKind: 'AI_ESTIMATE' },
  ];
  const key = buildFinalizationKey('prj-1', items);
  let registry: FinalizationKeyRegistry = {};
  let inserted = 0;
  const bulkAddOnce = (): { duplicate: boolean; insertedCount: number } => {
    if (isFinalizationKeyApplied(registry, 'prj-1', key)) {
      return { duplicate: true, insertedCount: 0 };
    }
    inserted += items.length;
    registry = applyFinalizationKey(registry, 'prj-1', key);
    return { duplicate: false, insertedCount: items.length };
  };
  const first = bulkAddOnce();
  assert.equal(first.duplicate, false, 'finalisasi pertama bukan duplikat');
  assert.equal(first.insertedCount, 1, 'finalisasi pertama menyisip 1 item');
  const second = bulkAddOnce();
  assert.equal(second.duplicate, true, 'finalisasi kedua dikenali sebagai duplikat');
  assert.equal(second.insertedCount, 0, 'finalisasi kedua menyisip 0 item');
  assert.equal(inserted, 1, 'total insert tetap 1 walau onFinalize dipanggil dua kali');
  // applyFinalizationKey idempotent: registry tak berubah pada pencatatan ulang.
  const before = registry;
  registry = applyFinalizationKey(registry, 'prj-1', key);
  assert.equal(registry, before, 'pencatatan kunci yang sama mengembalikan registry yang sama');
});

// ------------------------------------------- 3. jalur standar tak berubah
console.log('== 3. Jalur standar tidak berubah perilaku ==');

check('3.1 DedAiResultView: tombol Buka RAB tetap di footer aksi (kini membawa proyek tujuan)', () => {
  // Sisa 4a (2026-12-03): tombol meneruskan proyek tujuan finalisasi.
  assert.ok(stdView.includes('onClick={() => onOpenSpreadsheet(finalizedProjectId ?? undefined)}'), 'tombol Buka RAB standar memanggil onOpenSpreadsheet dengan proyek tujuan');
  assert.ok(stdView.includes("t('ai.ded.result.act_open_rab')"), 'label standar tetap');
});

check('3.2 view.tsx: handler handleOpenSpreadsheet tetap menuju tab rab-estimasi', () => {
  const oIdx = view.indexOf('const handleOpenSpreadsheet = (projectId?: string) => {');
  assert.ok(oIdx >= 0, 'handler ditemukan');
  const seg = view.slice(oIdx, oIdx + 3200);
  assert.ok(seg.includes("if (onNavigateToTab) onNavigateToTab('rab-estimasi', targetProjectId ?? undefined);"),
    'isi handler tetap: navigasi tab rab-estimasi membawa proyek tujuan (ronde 5)');
});

console.log(`\nd05FullAiFinalizeNav: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
