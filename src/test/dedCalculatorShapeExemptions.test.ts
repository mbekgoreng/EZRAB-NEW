/**
 * dedCalculatorShapeExemptions.test — Audit DED 2026-11-30, defect D-01 (fase 1)
 * dan D-04 (fase 2, "lantai N" sebagai penanda tingkat).
 *
 * Validasi bentuk satuan (validateQuantity) mencocokkan kata kunci elemen
 * pada NAMA item — tanpa kecuali untuk pekerjaan pendamping yang sah
 * diukur berbeda: bekisting (m²) atas elemen struktural, nok/bubung (m'),
 * rabat beton (m³), urugan (m³), dan "lantai N" sebagai penanda tingkat
 * ("Beton kolom lantai 1" = kolom m³, bukan luas).
 *
 * D-01: 4 item sah PDF 5 (type 36) ditolak keliru, Rp13.871.645 hilang
 * (total standar 92,6% GT); + urugan PDF 3, Rp1.219.104.
 * D-04: 3 beton kolom Ibu Dida (fase 2) ditolak keliru, Rp6.994.227
 * hilang (total standar 87,5% GT).
 * §10.4 observasi susulan: "Beton tangga lantai 2" m³ ditolak keliru
 * karena 'tangga' bukan elemen volume yang dikenal (beton tangga AHSP
 * A.4.1.1.8 memang m³; harga katalog Rp4.900.000 — AhspPriceBridge.ts:30,
 * rabTemplateService.ts:174). Item tangga Ibu Dida qty TBD + tanpa
 * harga, jadi tanpa bukti kerugian rupiah — perbaikan pencegahan.
 *
 * Perbaikan: src/ai-tools/ded-ai-estimate/calculator.ts — pengecualian
 * bekistingArea / rabatBeton / nokLinear / uruganVolume / lantaiTingkat,
 * mengikuti pola pengecualian lantaiKerja / plintLinear yang sudah ada.
 * §10.4: predikat lokal betonTanggaVolume (nama mengandung 'beton' +
 * 'tangga') — dikenali sebagai elemen volume oleh aturan volume, dan
 * pengecualian betonTangga (bentuk VOLUME) meloloskannya dari aturan
 * luas. 'tangga' SENGAJA tidak masuk VOLUME_REQUIRED_KEYWORDS agar item
 * tangga non-beton yang sah (railing m', anak tangga per buah,
 * pegangan m') tidak ikut ditolak aturan volume.
 * Catatan: pengecualian betonTangga (bukan perluasan lantaiTingkat)
 * dipilih karena nama kanonis template "Beton Tangga Bertulang K-250
 * (1 Unit Tangga Antar Lantai)" memuat 'lantai' TANPA angka — pola
 * lantaiTingkat (/lantai\s*\d/) tidak menangkapnya.
 *
 * Dijalankan via: npx --yes tsx src/test/dedCalculatorShapeExemptions.test.ts
 */
import { validateQuantity, DedAiCalculator } from '../ai-tools/ded-ai-estimate/calculator';
import type { DedAiItem } from '../ai-tools/ded-ai-estimate/types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

function v(name: string, quantity: number, units: string, quantitySource: any = 'DED_EXPLICIT') {
  return validateQuantity({ name, quantity, units, quantitySource } as any);
}

// === D-01a: bekisting (m²) atas elemen struktural — HARUS LOLOS ===
check('Bekisting sloof 18,6 m2 lolos', v('Bekisting sloof (3 kali pakai)', 18.6, 'm2').ok);
check('Bekisting kolom 31,5 m2 lolos', v('Bekisting kolom (3 kali pakai)', 31.5, 'm2').ok);
check('Bekisting ringbalk/balok 17,8 m2 lolos', v('Bekisting ringbalk/balok (3 kali pakai)', 17.8, 'm2').ok);
check('Bekisting pondasi 12,4 m2 lolos', v('Bekisting pondasi batu kali', 12.4, 'm2').ok);
check('Bekisting pelat lantai 40 m2 lolos', v('Bekisting pelat lantai', 40, 'm2').ok);

// === D-01b: nok/bubung (m') — HARUS LOLOS ===
check('Nok/bubung genteng beton 6 m\' lolos', v('Nok/bubung genteng beton', 6, "m'").ok);
check('Nok/bubung genteng metal 20,5 m lolos', v('Nok/bubung genteng metal (nok spandek)', 20.5, 'm').ok);

// === D-01c: rabat beton (m³) — HARUS LOLOS ===
check('Cor beton lantai (rabat) 1,8 m3 lolos', v('Cor beton lantai (rabat), mutu rendah f\'c 15 MPa (manual)', 1.8, 'm3').ok);
check('Rabat beton lantai kerja 1,8 m3 lolos', v('Rabat beton lantai kerja f\'c 10 MPa, t=5 cm', 1.8, 'm3').ok);

// === D-01d: urugan/timbunan (m³) — HARUS LOLOS ===
check('Urukan pasir urug bawah lantai 3,6 m3 lolos', v('Urukan pasir urug bawah lantai', 3.6, 'm3').ok);
check('Urukan tanah biasa bawah lantai 5,2 m3 lolos', v('Urukan tanah biasa bawah lantai (tanpa pemadatan, manual)', 5.2, 'm3').ok);
check('Urukan pasir padat bawah lantai 4,1 m3 lolos', v('Urukan pasir padat bawah lantai (urukan pasir uruk, volume s.d. 200 m3)', 4.1, 'm3').ok);
check('Timbunan tanah pilihan 12 m3 lolos', v('Timbunan tanah pilihan', 12, 'm3').ok);
check('Lapisan pasir bawah aanstamping 1,1 m3 lolos', v('Lapisan pasir bawah aanstamping (urukan pasir uruk, volume s.d. 200 m3)', 1.1, 'm3').ok);

// === D-04: "lantai N" sebagai penanda tingkat — HARUS LOLOS ===
check('Beton kolom lantai 1 (Ibu Dida C3) 2,5806 m3 lolos', v('Beton kolom lantai 1, K1 15x25 (16 buah) + K2 15x15 (4 buah), tinggi 3,74 m', 2.5806, 'm3').ok);
check('Beton kolom lantai 2 (Ibu Dida C4) 3,1842 m3 lolos', v('Beton kolom lantai 2, K1 15x25 (16 buah) + K2 15x15 (12 buah), tinggi 3,66 m', 3.1842, 'm3').ok);
check('Beton kolom lantai 3 (Ibu Dida C5) 1,665 m3 lolos', v('Beton kolom lantai 3, K1 15x25 (10 buah) + K2 15x15 (8 buah), tinggi 3,00 m', 1.665, 'm3').ok);
check('Beton pelat lantai 2 5,5 m3 lolos', v('Beton pelat lantai 2 (+3,74)', 5.5, 'm3').ok);
check('Beton balok lantai 3 2,1 m3 lolos', v('Beton balok lantai 3, B1 15x30 + B2 20x35', 2.1, 'm3').ok);
check('Beton sloof lantai 1 1,2 m3 lolos', v('Beton sloof lantai 1', 1.2, 'm3').ok);
check('Kolom Lt2 (ejaan singkat) 1,5 m3 lolos', v('Kolom Lt2 K1 15x25', 1.5, 'm3').ok);
check('Kolom Lt. 2 (ejaan titik) 1,5 m3 lolos', v('Kolom Lt. 2 K1 15x25', 1.5, 'm3').ok);

// === §10.4: beton tangga (m³) — HARUS LOLOS ===
check('Beton tangga lantai 2 2,5 m3 lolos', v('Beton tangga lantai 2 (1 flight + bordes, lebar 1 m)', 2.5, 'm3').ok);
check('Beton tangga 2,5 m3 lolos', v('Beton Tangga Bertulang K-250 (1 Unit Tangga Antar Lantai)', 2.5, 'm3').ok);
check('Beton tangga Lt2 (ejaan singkat) 2,5 m3 lolos', v('Beton tangga Lt2', 2.5, 'm3').ok);
check('Tangga beton lantai 3 (urutan kata terbalik) 2,5 m3 lolos', v('Tangga beton lantai 3', 2.5, 'm3').ok);
check('Bekisting tangga 18 m2 lolos (bekisting tetap luas)', v('Bekisting tangga (3 kali pakai)', 18, 'm2').ok);

// === §10.4: item tangga NON-beton tetap lolos (jebakan kata kunci umum) ===
check('Railing tangga 12 m\' tetap lolos (bukan beton)', v('Railing tangga stainless', 12, "m'").ok);
check('Anak tangga 17 buah tetap lolos (cacah diskret)', v('Anak tangga granit 30x17 cm', 17, 'buah').ok);
check('Pegangan tangga 8 m\' tetap lolos (bukan beton)', v('Pegangan tangga kayu jati', 8, "m'").ok);
check('Tangga kayu 6 m\' tetap lolos (bukan beton, panjang)', v('Tangga kayu ulin', 6, "m'").ok);

// === Pengecualian lama tetap berlaku ===
check('Lantai kerja beton 3,83 m3 lolos (lama)', v("Cor lantai kerja beton f'c 10 MPa, t=50 mm", 3.83, 'm3').ok);
check('Plint Keramik 12 m\' lolos (lama)', v('Plint Keramik', 12, "m'").ok);

// === Penjaga negatif: pelanggaran bentuk ASLI tetap ditolak ===
check('Beton sloof 1,395 m2 TETAP ditolak (volume dalam m2)',
  !v('Beton sloof 15/20, mutu sedang f\'c 20 MPa (manual)', 1.395, 'm2').ok);
check('Beton kolom 1,181 m2 TETAP ditolak',
  !v('Beton kolom 15/15, mutu sedang f\'c 20 MPa (manual)', 1.181, 'm2').ok);
check('Dinding bata merah 137,73 m3 TETAP ditolak (luas dalam m3)',
  !v('Dinding bata merah tebal 1/2 batu, mortar tipe N 1SP : 4PP', 137.73, 'm3').ok);
check('Plesteran 261,96 m\' TETAP ditolak (luas dalam m\')',
  !v('Plesteran 1SP : 4PP tebal 15 mm', 261.96, "m'").ok);
check('Dinding bata lantai 2 dalam m3 TETAP ditolak (penanda tingkat tidak menyelamatkan elemen luas)',
  !v('Dinding bata merah lantai 2, tebal 1/2 batu', 40, 'm3').ok);
check('Plesteran lantai 2 dalam m3 TETAP ditolak',
  !v('Plesteran lantai 2, 1SP : 4PP tebal 15 mm', 80, 'm3').ok);
check('Lantai keramik lantai 2 dalam m3 TETAP ditolak',
  !v('Lantai keramik lantai 2 (L1) 60x60', 25, 'm3').ok);
check('Beton kolom lantai 1 dalam m2 TETAP ditolak (elemen volume dalam m2)',
  !v('Beton kolom lantai 1, K1 15x25', 2.5806, 'm2').ok);
check('Urukan pasir urug bawah lantai 3,6 m\' TETAP ditolak (urugan dalam m\' tetap salah)',
  !v('Urukan pasir urug bawah lantai', 3.6, "m'").ok);
check('Bekisting sloof 18,6 m\' TETAP ditolak (bekisting dalam m\' tetap salah)',
  !v('Bekisting sloof (3 kali pakai)', 18.6, "m'").ok);
check('Nok/bubung 6 m3 TETAP ditolak (bubung dalam m3 tetap salah)',
  !v('Nok/bubung genteng beton', 6, 'm3').ok);
check('Atap genteng beton 42,91 m\' TETAP ditolak (atap dalam m\')',
  !v('Atap genteng beton (genteng Karang Pilang)', 42.91, "m'").ok);
check('Beton tangga lantai 2 dalam m2 TETAP ditolak (beton tangga dalam m2)',
  !v('Beton tangga lantai 2 (1 flight + bordes, lebar 1 m)', 2.5, 'm2').ok);
check('Beton tangga 6 m\' TETAP ditolak (beton tangga dalam m\')',
  !v('Beton Tangga Bertulang K-250 (1 Unit Tangga Antar Lantai)', 6, "m'").ok);

// === Sanity: item sah lain tidak berubah ===
check('Pondasi batu belah 11,7 m3 lolos', v('Pondasi batu belah mortar tipe N 1SP : 4PP (manual)', 11.7, 'm3').ok);
check('Dinding bata merah 137,73 m2 lolos', v('Dinding bata merah tebal 1/2 batu, mortar tipe N 1SP : 4PP', 137.73, 'm2').ok);
check('Kusen pintu & jendela 44,7 m\' lolos', v('Kusen pintu dan kusen jendela, kayu kelas I uk. 6x12 cm', 44.7, "m'").ok);
check('Kunci tanam 4 buah lolos (cacah diskret)', v('Kunci tanam biasa (P1)', 4, 'buah').ok);

// === End-to-end: item D-01/D-04/§10.4 kini masuk total kalkulator ===
const d01Items = [
  { name: 'Bekisting sloof (3 kali pakai)', quantity: 18.6, units: 'm2', quantitySource: 'AI_INFERENCE', unitPrice: 104901, priceSource: 'AHSP_2026' },
  { name: 'Bekisting kolom (3 kali pakai)', quantity: 31.5, units: 'm2', quantitySource: 'AI_INFERENCE', unitPrice: 224208, priceSource: 'AHSP_2026' },
  { name: 'Bekisting ringbalk/balok (3 kali pakai)', quantity: 17.8, units: 'm2', quantitySource: 'AI_INFERENCE', unitPrice: 226121, priceSource: 'AI_ESTIMATE' },
  { name: 'Nok/bubung genteng beton', quantity: 6, units: "m'", quantitySource: 'DED_EXPLICIT', unitPrice: 138830, priceSource: 'AI_ESTIMATE' },
  { name: 'Urukan pasir urug bawah lantai', quantity: 3.6, units: 'm3', quantitySource: 'AI_INFERENCE', unitPrice: 338640, priceSource: 'AHSP_2026' },
  { name: 'Beton kolom lantai 1, K1 15x25 (16 buah) + K2 15x15 (4 buah), tinggi 3,74 m', quantity: 2.5806, units: 'm3', quantitySource: 'AI_INFERENCE', unitPrice: 941375, priceSource: 'AHSP_2026' },
  { name: 'Beton kolom lantai 2, K1 15x25 (16 buah) + K2 15x15 (12 buah), tinggi 3,66 m', quantity: 3.1842, units: 'm3', quantitySource: 'AI_INFERENCE', unitPrice: 941375, priceSource: 'AHSP_2026' },
  { name: 'Beton kolom lantai 3, K1 15x25 (10 buah) + K2 15x15 (8 buah), tinggi 3,00 m', quantity: 1.665, units: 'm3', quantitySource: 'AI_INFERENCE', unitPrice: 941375, priceSource: 'AHSP_2026' },
  // §10.4: beton tangga lantai 2 — harga katalog AHSP A.4.1.1.8
  // Rp4.900.000 (AhspPriceBridge.ts:30, rabTemplateService.ts:174),
  // bukan karangan; volume tipikal 2,5 m³ per unit tangga (t36 template).
  { name: 'Beton tangga lantai 2 (1 flight + bordes, lebar 1 m)', quantity: 2.5, units: 'm3', quantitySource: 'AI_INFERENCE', unitPrice: 4900000, priceSource: 'AHSP_2026' },
] as unknown as DedAiItem[];
const out = DedAiCalculator.buildOutput({
  jobId: 'ded-shape-exemptions-d01',
  projectType: 'BANGUNAN',
  mode: 'FAST',
  policy: 'DATABASE',
  projectName: 'D-01/D-04 regression',
  pageCount: 54,
  items: d01Items,
});
const expectedTotal = 1951159 + 7062552 + 4024954 + 832980 + 1219104 + 2429312 + 2997526 + 1567389 + 12250000; // 34.334.976
check('Kesembilan item D-01/D-04/§10.4 masuk total (subtotal non-null)',
  out.items.every((it) => it.subtotal != null), `subtotals=${out.items.map((it) => it.subtotal).join(',')}`);
check('Grand total 9 item D-01/D-04/§10.4 = Rp34.334.976',
  out.grandTotal === expectedTotal, `total=${out.grandTotal}`);
check('Tidak ada item D-01/D-04/§10.4 ber-stage REJECTED',
  out.items.every((it) => (it as any).stage !== 'REJECTED'));

console.log(`\n=== HASIL: ${pass} PASS, ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
