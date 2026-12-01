/**
 * Navigasi Cepat Kalkulator Volume (ACC owner 2026-11-30).
 * Run: npx tsx src/test/volumeFastNav.test.ts
 *
 * Aturan yang diuji:
 *  1. Panel pohon selalu terlihat (desktop kolom kiri, HP laci geser).
 *  2. Chip saudara se-kategori: pindah hitungan 1 ketuk tanpa Back.
 *  3. Sub-kategori DIHAPUS sebagai langkah (4 tingkat -> 3); sub hanya
 *     pengelompok di dalam daftar hitungan.
 *  4. Breadcrumb bisa diklik (kategori -> daftar hitungan).
 *  5. Pencarian = lompat langsung + fokus cepat Ctrl+K.
 *  6. Tombol Sebelumnya/Berikutnya mengikuti urutan kerja kategori.
 *  7. Isian tersimpan per hitungan (registry + sederhana).
 *  8. Satuan tampil per field (m/cm/mm dst) dikonversi ke satuan dasar
 *     SEBELUM hitung — hasil identik bila hanya satuan yang diganti.
 *
 * Bagian view tidak bisa dirender harness tsx ini: perilaku UI diuji
 * lewat asersi sumber (konvensi yang sama dengan d72/volcalcFormMobile)
 * + aritmetika nyata pada helper murni dan mesin hitung registry.
 */
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { getCalculatorById } from '../engine/constructionCalculators/registry';
import { VOLUME_MOCKUP_DOMAINS } from '../components/qto/volumeStepNav';
import {
  unitOptionsFor,
  toBaseValue,
  fromBaseValue,
  formatDisplayValue,
  canonicalUnit,
} from '../components/qto/paramUnitConversion';
import { flattenMockupCatItems, prevNextIndex } from '../components/qto/volumeFastNav';

let failures = 0;
let passes = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passes++; console.log(`✓ ${name}`); }
  catch (e: any) { failures++; console.error(`✗ ${name}: ${e.message}`); }
};
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c: boolean, m: string) => { if (!c) throw new Error(m); };
const approx = (a: number, b: number, m: string) => {
  if (Math.abs(a - b) > 1e-9) throw new Error(`${m}: expected ${b}, got ${a}`);
};

const viewPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'components', 'qto', 'QtoCalculatorView.tsx');
const src = fs.readFileSync(viewPath, 'utf8');

/** Body of a function/arrow starting at `anchor`, up to its closing `};`. */
function bodyFrom(anchor: string): string {
  const idx = src.indexOf(anchor);
  if (idx < 0) throw new Error(`anchor not found: ${anchor}`);
  const end = src.indexOf('\n  };', idx);
  if (end < 0) throw new Error(`body end not found after: ${anchor}`);
  return src.slice(idx, end);
}

// --- aturan 8: konversi satuan (murni) -------------------------------------

test('8: pilihan satuan panjang m -> m/cm/mm dengan faktor ke dasar', () => {
  const opts = unitOptionsFor('m');
  eq(opts.map((o) => o.unit).join(','), 'm,cm,mm', 'urutan pilihan');
  eq(opts.find((o) => o.unit === 'm')?.toBase, 1, 'm ke m');
  eq(opts.find((o) => o.unit === 'cm')?.toBase, 0.01, 'cm ke m');
  eq(opts.find((o) => o.unit === 'mm')?.toBase, 0.001, 'mm ke m');
});

test('8: satuan dasar cm/mm memakai keluarga yang sama (relatif ke dasarnya)', () => {
  eq(unitOptionsFor('cm').find((o) => o.unit === 'm')?.toBase, 100, 'm ke cm');
  eq(unitOptionsFor('cm').find((o) => o.unit === 'mm')?.toBase, 0.1, 'mm ke cm');
  eq(unitOptionsFor('mm').find((o) => o.unit === 'm')?.toBase, 1000, 'm ke mm');
  eq(unitOptionsFor('mm').find((o) => o.unit === 'cm')?.toBase, 10, 'cm ke mm');
});

test('8: keluarga luas/volume/massa', () => {
  eq(unitOptionsFor('m²').map((o) => o.unit).join(','), 'm²,cm²,mm²', 'luas');
  eq(unitOptionsFor('m²').find((o) => o.unit === 'cm²')?.toBase, 0.0001, 'cm² ke m²');
  eq(unitOptionsFor('m³').map((o) => o.unit).join(','), 'm³,liter,cm³', 'volume');
  eq(unitOptionsFor('m³').find((o) => o.unit === 'liter')?.toBase, 0.001, 'liter ke m³');
  eq(unitOptionsFor('kg').map((o) => o.unit).join(','), 'kg,g,ton', 'massa');
  eq(unitOptionsFor('kg').find((o) => o.unit === 'ton')?.toBase, 1000, 'ton ke kg');
});

test('8: satuan tak terkonversi tidak dapat pemilih (buah, sak, %, m aksen)', () => {
  eq(unitOptionsFor('buah').length, 0, 'buah');
  eq(unitOptionsFor('sak').length, 0, 'sak');
  eq(unitOptionsFor('%').length, 0, '%');
  eq(unitOptionsFor("m'").length, 0, "m' (meter lari)");
  eq(unitOptionsFor('OH').length, 0, 'OH');
  eq(unitOptionsFor('kg/m³').length, 0, 'kg/m³ (densitas)');
});

test('8: canonicalUnit menormalisasi Ton/m2/L', () => {
  eq(canonicalUnit('Ton'), 'ton', 'Ton -> ton');
  eq(canonicalUnit('m2'), 'm²', 'm2 -> m²');
  eq(canonicalUnit('L'), 'liter', 'L -> liter');
  eq(canonicalUnit('m'), 'm', 'm tetap');
});

test('8: bolak-balik tampil <-> dasar identik (tanpa debu float)', () => {
  approx(toBaseValue(fromBaseValue(3, 'm', 'cm'), 'm', 'cm'), 3, 'm->cm->m');
  approx(toBaseValue(fromBaseValue(0.4, 'm', 'mm'), 'm', 'mm'), 0.4, 'm->mm->m');
  approx(toBaseValue(fromBaseValue(2.5, 'm²', 'cm²'), 'm²', 'cm²'), 2.5, 'm²->cm²->m²');
  approx(toBaseValue(fromBaseValue(1.8, 'm³', 'liter'), 'm³', 'liter'), 1.8, 'm³->liter->m³');
  eq(fromBaseValue(3, 'm', 'cm'), 300, '3 m = 300 cm');
  eq(toBaseValue(300, 'm', 'cm'), 3, '300 cm = 3 m');
  eq(formatDisplayValue(30.000000000000004), '30', 'debu float dibuang');
  eq(formatDisplayValue(0.30000000000000004), '0.3', 'debu float dibuang (2)');
});

test('8: hasil mesin hitung IDENTIK bila hanya satuan tampil yang diganti (Sloof)', () => {
  const spec = getCalculatorById('SLOOF');
  if (!spec) throw new Error('SLOOF spec not found');
  const defaults: Record<string, number> = {};
  spec.parameters.forEach((p) => { defaults[p.id] = p.defaultValue; });
  eq(spec.calculate(defaults).primaryQuantity, 0.9, 'default P=3 m -> 0.90 m³');
  // Pengguna mengetik 300 di kotak bersatuan cm: dasar = 300 x 0.01 = 3 m.
  const asCm = { ...defaults, P: toBaseValue(300, 'm', 'cm') };
  eq(spec.calculate(asCm).primaryQuantity, 0.9, 'P=300 cm -> 0.90 m³ (sama)');
  // ... dan 3000 mm.
  const asMm = { ...defaults, P: toBaseValue(3000, 'm', 'mm') };
  eq(spec.calculate(asMm).primaryQuantity, 0.9, 'P=3000 mm -> 0.90 m³ (sama)');
  // Nilai lain tetap ikut berubah normal: P=6 m -> 1.80 m³.
  eq(spec.calculate({ ...defaults, P: 6 }).primaryQuantity, 1.8, 'P=6 m -> 1.80 m³');
});

test('8: invarians konversi untuk SEMUA hitungan sederhana mockup', () => {
  let checked = 0;
  for (const domain of VOLUME_MOCKUP_DOMAINS) {
    for (const cat of domain.cats) {
      for (const sub of cat.subs) {
        for (const it of sub.items) {
          if (!it.simple) continue;
          const defaults: Record<string, number> = {};
          it.simple.fields.forEach((fld) => { defaults[fld.key] = fld.defaultValue; });
          const base = it.simple.calc(defaults);
          // Tiap field panjang (m) ditulis ulang lewat cm lalu balik.
          const converted: Record<string, number> = { ...defaults };
          it.simple.fields.forEach((fld) => {
            if (fld.unit === 'm') converted[fld.key] = toBaseValue(fromBaseValue(defaults[fld.key], 'm', 'cm'), 'm', 'cm');
            if (fld.unit === 'm²') converted[fld.key] = toBaseValue(fromBaseValue(defaults[fld.key], 'm²', 'cm²'), 'm²', 'cm²');
            if (fld.unit === 'm³') converted[fld.key] = toBaseValue(fromBaseValue(defaults[fld.key], 'm³', 'liter'), 'm³', 'liter');
          });
          approx(it.simple.calc(converted), base, `${it.name}: hasil berubah sesudah konversi satuan`);
          checked++;
        }
      }
    }
  }
  ok(checked === 9, `harus 9 hitungan sederhana, terhitung ${checked}`);
});

// --- aturan 2 + 6: urutan saudara & Sebelumnya/Berikutnya (murni) ----------

test('2+6: urutan hitungan kategori Struktur Beton = kolom, balok, sloof, plat, tangga', () => {
  const domain = VOLUME_MOCKUP_DOMAINS.find((d) => d.id === 'bangunan');
  if (!domain) throw new Error('domain bangunan tidak ditemukan');
  const cat = domain.cats.find((c) => c.id === 'struktur');
  if (!cat) throw new Error('kategori struktur tidak ditemukan');
  const flat = flattenMockupCatItems(cat);
  eq(flat.map((f) => f.item.id).join(','), 'kolom,balok,sloof,plat,tangga', 'urutan katalog');
  eq(flat[0].sub.id, 'kolom-balok', 'kolom di sub kolom-balok');
  eq(flat[3].sub.id, 'plat-tangga', 'plat di sub plat-tangga');
});

test('2+6: urutan hitungan kategori Tanah & Pondasi', () => {
  const domain = VOLUME_MOCKUP_DOMAINS.find((d) => d.id === 'bangunan');
  const cat = domain?.cats.find((c) => c.id === 'pondasi');
  if (!cat) throw new Error('kategori pondasi tidak ditemukan');
  const flat = flattenMockupCatItems(cat);
  eq(
    flat.map((f) => f.item.id).join(','),
    'galian,urugan,pondasi-batu,footplat,cakar-ayam,bore-pile,tiang-pancang',
    'urutan katalog pondasi',
  );
});

test('6: prevNextIndex di tengah/ujung/tidak ditemukan', () => {
  const ids = ['kolom', 'balok', 'sloof', 'plat', 'tangga'];
  let r = prevNextIndex(ids, 'sloof');
  eq(r.index, 2, 'indeks sloof');
  eq(r.prevId, 'balok', 'sebelum sloof = balok');
  eq(r.nextId, 'plat', 'sesudah sloof = plat');
  eq(r.total, 5, 'total');
  r = prevNextIndex(ids, 'kolom');
  eq(r.prevId, null, 'awal tidak ada Sebelumnya');
  eq(r.nextId, 'balok', 'sesudah kolom = balok');
  r = prevNextIndex(ids, 'tangga');
  eq(r.prevId, 'plat', 'sebelum tangga = plat');
  eq(r.nextId, null, 'akhir tidak ada Berikutnya');
  r = prevNextIndex(ids, null);
  eq(r.index, -1, 'tidak aktif');
  eq(r.prevId, null, 'tanpa aktif: prev null');
  eq(r.nextId, null, 'tanpa aktif: next null');
  r = prevNextIndex(['saja'], 'saja');
  eq(r.prevId, null, 'satu hitungan: prev null');
  eq(r.nextId, null, 'satu hitungan: next null');
});

// --- sumber view: struktur navigasi baru ------------------------------------

test('3: langkah sub-kategori SUDAH tidak ada (alur 3 tingkat)', () => {
  ok(!src.includes("stepView === 'subs'"), 'tidak ada render langkah subs');
  ok(!src.includes('goSubs('), 'tidak ada goSubs');
  ok(!src.includes('openMockupSub'), 'tidak ada openMockupSub');
  ok(!src.includes('goItemsForSub'), 'tidak ada goItemsForSub');
  ok(!src.includes('Pilih Sub Kategori'), 'tidak ada judul Pilih Sub Kategori');
  ok(src.includes("type StepView = 'domains' | 'cats' | 'items' | 'calc' | 'calc-simple' | 'summary'"), 'StepView 3 tingkat');
  ok(src.includes('goItemsForCat'), 'pengganti goItemsForCat ada');
});

test('3: daftar hitungan mengelompokkan sub mockup di dalam daftar', () => {
  ok(src.includes('sub mockup tampil sebagai pengelompok'), 'komentar pengelompok ada');
  ok(src.includes('stepCat.cat.subs.map((sub)'), 'daftar merender tiap sub sebagai kelompok');
});

test('1: panel pohon selalu terlihat (desktop) + laci geser (HP)', () => {
  ok(src.includes('renderTreeContent'), 'renderTreeContent ada');
  ok(src.includes('aria-label="Navigasi kalkulator"'), 'aside pohon ada');
  ok(src.includes('treeDrawerOpen'), 'state laci ada');
  ok(src.includes('Buka navigasi kalkulator'), 'tombol buka laci ada');
  ok(src.includes('Tutup navigasi'), 'tombol tutup laci ada');
  ok(src.includes("width: 'min(320px, 85vw)'"), 'laci geser 320px/85vw');
  ok(src.includes('Jenis Konstruksi'), 'judul pohon ada');
  // Pohon teks-only (keputusan owner 2026-11-29): tanpa <img>.
  const treeBody = bodyFrom('const renderTreeContent');
  ok(!treeBody.includes('<img'), 'pohon tidak memakai gambar');
});

test('2+6: strip chip saudara + Sebelumnya/Berikutnya di atas kalkulator', () => {
  ok(src.includes('renderDetailNav'), 'renderDetailNav ada');
  ok(src.includes('detailSiblings'), 'detailSiblings ada');
  ok(src.includes('Hitungan lain'), 'label chip saudara ada');
  ok(src.includes('‹ Sebelumnya'), 'tombol Sebelumnya ada');
  ok(src.includes('Berikutnya ›'), 'tombol Berikutnya ada');
  ok(src.includes('flattenMockupCatItems(cat)'), 'saudara mockup mengikuti urutan katalog');
  ok(src.includes("aria-current={active ? 'true' : undefined}"), 'chip aktif ditandai');
  // Strip dipakai di kedua tampilan detail.
  eq((src.match(/\{renderDetailNav\(\)\}/g) || []).length, 2, 'strip dipakai di calc + calc-simple');
});

test('4: breadcrumb kategori kembali ke daftar hitungan (bukan ke langkah sub)', () => {
  ok(src.includes('onClick: stepView === \'items\' ? null : () => goItemsForCat(stepCat)'), 'crumb kategori -> daftar hitungan');
  ok(!src.includes('goItemsForSub(stepCat, stepSub)'), 'tidak ada crumb ke sub');
  ok(src.includes("label: activeSpec.title, onClick: null, current: true"), 'crumb kalkulator registry tanpa konteks tetap ada');
});

test('5: pencarian lompat langsung + Ctrl+K', () => {
  ok(src.includes("e.key.toLowerCase() === 'k'"), 'handler Ctrl+K ada');
  ok(src.includes('searchInputRef'), 'ref input cari ada');
  ok(src.includes('Ctrl K'), 'petunjuk Ctrl K di kotak cari ada');
  ok(src.includes('pendingSearchFocusRef'), 'fokus tertunda sesudah pindah langkah ada');
});

test('7: isian tersimpan per hitungan (registry + sederhana)', () => {
  ok(src.includes('persistedCalcInputsRef'), 'simpanan registry ada');
  ok(src.includes('calcOwnerRef'), 'pemilik nilai registry ada');
  ok(src.includes('persistedSimpleRef'), 'simpanan sederhana ada');
  ok(src.includes('simpleOwnerRef'), 'pemilik nilai sederhana ada');
  ok(src.includes('paramUnits'), 'satuan tampil registry ada');
  ok(src.includes('simpleUnits'), 'satuan tampil sederhana ada');
  // Pulihkan: simpanan dipakai bila ada, default bila belum.
  // (Iris tepat: akhir efek = `}, [selectedCalcId]);` sesudah jangkar.)
  const restoreStart = src.indexOf('  // Pulihkan isian saat ganti hitungan');
  if (restoreStart < 0) throw new Error('restore effect not found');
  const restoreEnd = src.indexOf('}, [selectedCalcId]);', restoreStart);
  if (restoreEnd < 0) throw new Error('restore effect end not found');
  const restore = src.slice(restoreStart, restoreEnd);
  ok(restore.includes('persistedCalcInputsRef.current[selectedCalcId]'), 'pulihkan membaca simpanan');
  ok(restore.includes('setInputs(saved.inputs)'), 'pulihkan menulis inputs');
  ok(restore.includes('setInputText(saved.inputText)'), 'pulihkan menulis teks kotak');
  ok(restore.includes('setParamUnits(saved.units)'), 'pulihkan menulis satuan tampil');
  ok(restore.includes('setInputs(defaultInputsFor(activeSpec))'), 'pulihkan default menulis inputs');
  ok(restore.includes('setInputText({})'), 'pulihkan default mengosongkan teks kotak');
});

test('7+8: D-72 tetap berlaku — tiap penggantian inputs menyinkronkan teks kotak', () => {
  // Pulihkan isian (ganti hitungan) menulis inputText bersama inputs.
  const restore = bodyFrom('  // Pulihkan isian saat ganti hitungan');
  ok(restore.includes('setInputs(') && restore.includes('setInputText('), 'pulihkan sinkron');
  // Muat edit tetap mengosongkan inputText.
  const loadedIdx = src.indexOf('setInputs(loaded);');
  ok(loadedIdx >= 0, 'muat edit ada');
  ok(src.slice(loadedIdx, loadedIdx + 120).includes('setInputText({})'), 'muat edit mengosongkan teks');
  // Tempel Excel tetap mengosongkan inputText (tampilan jatuh ke konversi dasar).
  const updatedIdx = src.indexOf('setInputs(updated);');
  ok(updatedIdx >= 0, 'tempel Excel ada');
  ok(src.slice(updatedIdx, updatedIdx + 120).includes('setInputText({})'), 'tempel Excel mengosongkan teks');
  // Stepper menyinkronkan teks kotak dalam satuan tampil.
  const stepper = bodyFrom('const handleStepParam');
  ok(stepper.includes('handleInputChange(param.id, next)'), 'stepper menulis angka');
  ok(stepper.includes('formatDisplayValue(fromBaseValue(next, param.unit, displayUnit))'), 'stepper menulis teks tampil');
  // Kotak menampilkan teks mentah bila ada, bila tidak nilai dasar terkonversi.
  ok(src.includes('inputText[param.id] ?? formatDisplayValue(fromBaseValue(currentVal, param.unit, displayUnit))'), 'tampilan registry terkonversi');
});

test('8: pemilih satuan terpasang di kedua tampilan detail', () => {
  ok(src.includes('handleParamUnitChange'), 'handler satuan registry ada');
  ok(src.includes('handleSimpleUnitChange'), 'handler satuan sederhana ada');
  eq((src.match(/onChange=\{\(e\) => handleParamUnitChange\(param\.id, e\.target\.value\)\}/g) || []).length, 1, 'select satuan registry 1x');
  eq((src.match(/onChange=\{\(e\) => handleSimpleUnitChange\(fld\.key, e\.target\.value\)\}/g) || []).length, 1, 'select satuan sederhana 1x');
  ok(src.includes('unitOptionsFor(param.unit)'), 'opsi registry dari satuan dasar');
  ok(src.includes('unitOptionsFor(fld.unit)'), 'opsi sederhana dari satuan dasar');
  // Teks kotak -> dasar sebelum masuk mesin hitung.
  const textHandler = bodyFrom('const handleParamTextChange');
  ok(textHandler.includes('toBaseValue(parsed, baseUnit, displayUnit)'), 'teks dikonversi ke dasar');
});

test('8: layout calc-simple satu kolom — ilustrasi lebar penuh di atas', () => {
  ok(!src.includes("gridTemplateColumns: isWidePc ? '1.05fr 1fr' : '1fr'"), 'grid 2 kolom calc-simple hilang');
  ok(src.includes("display: 'flex',\n                flexDirection: 'column',\n                gap: '18px',"), 'calc-simple satu kolom');
  ok(src.includes("gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))'"), 'isian sederhana auto-fit');
});

// --- summary ----------------------------------------------------------------

console.log(`\nvolumeFastNav: ${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
