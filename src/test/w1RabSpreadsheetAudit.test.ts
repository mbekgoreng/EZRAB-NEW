/**
 * w1RabSpreadsheetAudit.test.ts — Pin regresi Audit Gelombang 1
 * Proyek & RAB Spreadsheet (2026-12-01).
 *
 * Defect yang dipin (semuanya direproduksi probe W1 sebelum perbaikan):
 *  1. Edit sel harga/volume membaca format Indonesia salah:
 *     "1.250.000" → 1.25 (titik ribuan dibaca desimal) — harga
 *     Rp1.250.000 menjadi Rp1,25 senyap.
 *  2. Edit kolom "Kode AHSP" hanya menulis `code`; ahspCode lama tetap
 *     hidup (tautan AHSP & gerbang identitas tidak melihat kode baru;
 *     mengosongkan sel memunculkan lagi kode lama).
 *  3. Factory membuang flag taxIncludedPpn/Pph dari input manual
 *     SmartAdd — centang "harga sudah termasuk pajak" tidak berfungsi,
 *     item dikenai pajak lagi (pajak ganda). cloneProvenance juga
 *     membuangnya saat duplikasi.
 *  4. Jumlah baris spreadsheet menampilkan total basi item
 *     PRICE_UNRESOLVED sementara subtotal mengecualikannya.
 *  5. Rekap: Σ baris kategori ≠ Biaya Langsung (total basi UNRESOLVED
 *     ikut kategori) — diperbaiki W3 Laporan di tree yang sama, dipin
 *     di sini agar tidak regresi.
 *  6. EstimatorSettingsView mempertahankan nilai proyek sebelumnya
 *     sesudah ganti proyek (tanpa remount/sinkronisasi) dan persen
 *     ketikan negatif/999 lolos simpan.
 *
 * Jalankan: npx --yes tsx src/test/w1RabSpreadsheetAudit.test.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRabItemRecord, cloneProvenance } from '../engine/rab/rabItemFactory';
import {
  parseIndonesianNumber,
  computeManualPriceEdit,
  buildRabCellUpdates,
  validateCellEdit,
} from '../components/rab/rabCellEdit';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { computeRekapSummary } from '../components/estimator/rekapSummary';
import { exportItemAmount } from '../export/priceIntegrity';
import type { RabItem } from '../types';

const __dirname = dirname(fileURLToPath(import.meta.url));

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, actual === expected, `dapat ${String(actual)}, harap ${String(expected)}`);
}

// ---------------------------------------------------------------------------
// 1. Parser angka Indonesia
// ---------------------------------------------------------------------------
eq('parse "1.250.000" = 1250000', parseIndonesianNumber('1.250.000'), 1250000);
eq('parse "Rp 2.500.000" = 2500000', parseIndonesianNumber('Rp 2.500.000'), 2500000);
eq('parse "1.250,5" = 1250.5', parseIndonesianNumber('1.250,5'), 1250.5);
eq('parse "2,5" = 2.5', parseIndonesianNumber('2,5'), 2.5);
eq('parse "1500.50" = 1500.5 (desimal titik)', parseIndonesianNumber('1500.50'), 1500.5);
eq('parse "1250000" = 1250000', parseIndonesianNumber('1250000'), 1250000);
eq('parse "" = null', parseIndonesianNumber(''), null);
eq('parse "abc" = null', parseIndonesianNumber('abc'), null);

const priceEdit = computeManualPriceEdit({ unitPrice: 1000000 } as any, '1.250.000');
eq('edit harga "1.250.000" → 1250000', priceEdit.unitPrice, 1250000);
eq('edit harga → PRICE_MANUAL', priceEdit.priceStatus, 'PRICE_MANUAL');
const priceCleared = computeManualPriceEdit({ unitPrice: 1000000 } as any, '');
eq('edit harga dikosongkan → null', priceCleared.unitPrice, null);
eq('edit harga dikosongkan → PRICE_UNRESOLVED', priceCleared.priceStatus, 'PRICE_UNRESOLVED');

const volEdit = buildRabCellUpdates(
  { description: 'x', volume: 1, unit: 'm3', unitPrice: 1000 } as any,
  'volume',
  '1.250,5'
);
eq('edit volume "1.250,5" → 1250.5', volEdit.volume, 1250.5);
eq('edit volume amount ikut hitung ulang', volEdit.amount, Math.round(1250.5 * 1000));

// ---------------------------------------------------------------------------
// 2. Edit kolom Kode AHSP menulis ahspCode
// ---------------------------------------------------------------------------
const codeEdit: any = buildRabCellUpdates(
  { description: 'x', volume: 1, unit: 'm3', unitPrice: 1000 } as any,
  'code',
  '3.7.4'
);
eq('edit kode → code', codeEdit.code, '3.7.4');
eq('edit kode → ahspCode ikut tertulis', codeEdit.ahspCode, '3.7.4');
const codeCleared: any = buildRabCellUpdates(
  { description: 'x', volume: 1, unit: 'm3', unitPrice: 1000 } as any,
  'code',
  ''
);
eq('kosongkan kode → ahspCode "" (memicu cabang penghapusan)', codeCleared.ahspCode, '');

// ---------------------------------------------------------------------------
// 3. Factory + cloneProvenance: flag pajak-termasuk selamat
// ---------------------------------------------------------------------------
const recTax: any = createRabItemRecord(
  {
    description: 'Item manual sudah termasuk PPN',
    volume: 2,
    unit: 'ls',
    unitPrice: 500000,
    taxIncludedPpn: true,
    taxIncludedPph: true,
  } as any,
  'P1'
);
eq('factory meneruskan taxIncludedPpn', recTax.taxIncludedPpn, true);
eq('factory meneruskan taxIncludedPph', recTax.taxIncludedPph, true);
const recPlain: any = createRabItemRecord(
  { description: 'Item biasa', volume: 1, unit: 'ls', unitPrice: 1000 },
  'P1'
);
check('factory tanpa flag → field absen', recPlain.taxIncludedPpn === undefined);
const cloned: any = cloneProvenance(recTax as RabItem);
eq('cloneProvenance menyalin taxIncludedPpn', cloned.taxIncludedPpn, true);
eq('cloneProvenance menyalin taxIncludedPph', cloned.taxIncludedPph, true);

// Ujung-ke-ujung: item factory berflag tidak dikenai PPN lagi oleh mesin.
const taxSummary = UnifiedProjectEngine.recalculateCostSummary([recTax], {
  overheadPercent: 0,
  profitPercent: 0,
  taxPercent: 11,
  ppnEnabled: true,
  pphEnabled: true,
  pphPercent: 2,
});
eq('mesin: PPN 0 untuk item sudah-termasuk-PPN', taxSummary.taxAmount, 0);
eq('mesin: PPh 0 untuk item sudah-termasuk-PPh', taxSummary.pphAmount, 0);
eq('mesin: grandTotal = directCost', taxSummary.grandTotal, 1000000);

// ---------------------------------------------------------------------------
// 4. Gerbang Jumlah baris spreadsheet (exportItemAmount)
// ---------------------------------------------------------------------------
const unresolvedStale: any = {
  volume: 3, unitPrice: 50000, amount: 150000, totalPrice: 150000,
  priceStatus: 'PRICE_UNRESOLVED',
};
eq('Jumlah baris UNRESOLVED beramount basi → null (—)', exportItemAmount(unresolvedStale), null);
const unresolvedFactory: any = createRabItemRecord(
  { description: 'belum harga', volume: 1, unit: 'ls', unitPrice: null },
  'P1'
);
eq('Jumlah baris factory UNRESOLVED → null, bukan Rp0', exportItemAmount(unresolvedFactory), null);
const pricedRow: any = { volume: 2, unitPrice: 1000, amount: 2000, priceStatus: 'PRICE_RESOLVED' };
eq('Jumlah baris berharga → amount', exportItemAmount(pricedRow), 2000);

// ---------------------------------------------------------------------------
// 5. Rekap: kategori menjumlah tepat ke Biaya Langsung
// ---------------------------------------------------------------------------
const rekapItems: any[] = [
  { id: 'r1', volume: 10, unitPrice: 100000, amount: 1000000, priceStatus: 'PRICE_RESOLVED', sectionName: 'Galian', category: 'Galian' },
  { id: 'r2', volume: 5, unitPrice: 200000, amount: 1000000, priceStatus: 'PRICE_MANUAL', sectionName: 'Beton', category: 'Beton' },
  { id: 'r3', volume: 3, unitPrice: 50000, amount: 150000, priceStatus: 'PRICE_UNRESOLVED', sectionName: 'Beton', category: 'Beton' },
];
const rekap = computeRekapSummary(rekapItems as any, {
  id: 'P1', overheadPercent: 10, profitPercent: 5, ppnEnabled: true, ppnPercent: 11,
} as any);
const catSum = rekap.categoryList.reduce((s, c) => s + c.total, 0);
eq('Rekap Σ kategori == directCost', catSum, rekap.directCost);
eq('Rekap directCost mengecualikan UNRESOLVED basi', rekap.directCost, 2000000);
eq('Rekap grandTotal = tangga kanonis', rekap.grandTotal, 2553000);

// ---------------------------------------------------------------------------
// 6. CRUD ujung-ke-ujung vs hitung ulang independen
// ---------------------------------------------------------------------------
let store: any[] = [];
const add = (d: any) => {
  const r = createRabItemRecord(d, 'P1');
  store = [...store, r];
  return r;
};
const c1 = add({ description: 'Galian', volume: 10, unit: 'm3', unitPrice: 50000, sectionName: 'Galian', category: 'Galian' });
const c2 = add({ description: 'Beton', volume: 4, unit: 'm3', unitPrice: 1200000, sectionName: 'Beton', category: 'Beton' });
add({ description: 'Belum harga', volume: 1, unit: 'ls', unitPrice: null, sectionName: 'Beton', category: 'Beton' });
store = store.map((i) =>
  i.id === c1.id ? { ...i, volume: 20, amount: 20 * i.unitPrice, totalPrice: 20 * i.unitPrice } : i
);
store = store.filter((i) => i.id !== c2.id);
const crudSummary = UnifiedProjectEngine.recalculateCostSummary(store, {
  overheadPercent: 10, profitPercent: 0, taxPercent: 11, ppnEnabled: true,
});
const indepDirect = 20 * 50000;
const indepGrand = indepDirect + Math.round(indepDirect * 0.1) + Math.round((indepDirect + Math.round(indepDirect * 0.1)) * 0.11);
eq('CRUD grandTotal == hitung independen', crudSummary.grandTotal, indepGrand);
eq('CRUD item null terhitung unresolved', crudSummary.unresolvedItems, 1);

// ---------------------------------------------------------------------------
// 7. Pemeriksaan sumber: sinkronisasi + clamp Pengaturan Estimasi
// ---------------------------------------------------------------------------
const settingsSource = readFileSync(
  resolve(__dirname, '../components/estimator/EstimatorSettingsView.tsx'),
  'utf8'
);
check(
  'EstimatorSettingsView: sinkronisasi saat proyek berganti',
  settingsSource.includes('syncedProjectIdRef')
);
check(
  'EstimatorSettingsView: clamp persen saat simpan',
  settingsSource.includes('clampPct(overheadPercent, 50)')
);
const unifiedSettingsSource = readFileSync(
  resolve(__dirname, '../components/settings/UnifiedSettingsView.tsx'),
  'utf8'
);
check(
  'UnifiedSettingsView: clamp persen saat simpan',
  unifiedSettingsSource.includes('clampPct(projOverhead, 50)')
);
const tableSource = readFileSync(
  resolve(__dirname, '../components/estimator/EstimatorSpreadsheetTable.tsx'),
  'utf8'
);
check(
  'SpreadsheetTable: Jumlah baris via exportItemAmount',
  tableSource.includes('const itemTotal = exportItemAmount(item as any)')
);

// ---------------------------------------------------------------------------
// 8. Lane C (C4, bukti live 2026-12-03): edit volume tidak lagi batal senyap
// ---------------------------------------------------------------------------
const volTarget = { description: 'Galian', volume: 12, unit: 'm3', unitPrice: 82600 } as any;
const volApplied = buildRabCellUpdates(volTarget, 'volume', '15');
eq('C4 edit volume "15" diterapkan → 15', volApplied.volume, 15);
eq('C4 edit volume menghitung ulang amount 15×82600', volApplied.amount, 15 * 82600);
check('C4 volume sah lolos validasi', validateCellEdit('volume', '15').ok === true);
const volInvalid = validateCellEdit('volume', 'abc');
check('C4 volume "abc" ditolak dengan pesan terlihat', volInvalid.ok === false && volInvalid.message.includes('tidak terbaca'));
const volEmpty = validateCellEdit('volume', '  ');
check('C4 volume kosong ditolak dengan pesan terlihat', volEmpty.ok === false && volEmpty.message.includes('nilai lama dipertahankan'));
const volUnchanged = buildRabCellUpdates(volTarget, 'volume', 'abc');
eq('C4 volume tak terbaca → nilai lama utuh (12)', volUnchanged.volume, 12);
const priceInvalid = validateCellEdit('unitPrice', 'xyz');
check('C4 harga "xyz" ditolak dengan pesan terlihat', priceInvalid.ok === false);
check('C4 harga kosong tetap sah (pengosongan eksplisit)', validateCellEdit('unitPrice', '').ok === true);
check(
  'C4 sel volume: satu klik langsung masuk edit',
  tableSource.includes("onStartEditing(item.id, 'volume', item.volume)") &&
    tableSource.includes('editError')
);
const rabViewSource = readFileSync(
  resolve(__dirname, '../components/rab/RabEstimasiView.tsx'),
  'utf8'
);
check(
  'C4 commit tidak sah: editor tetap terbuka + toast pesan (bukan batal senyap)',
  rabViewSource.includes('validateCellEdit(column, editValue)') &&
    rabViewSource.includes("showToast('Edit dibatalkan — nilai tidak berubah')")
);

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
