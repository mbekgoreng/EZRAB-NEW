/**
 * dedQuantityEvidenceD02.test — Audit DED 2026-11-30, defect D-02 (§5.2).
 *
 * Verifikasi evidensial kuantitas (verifyItemQuantityEvidence) hanya
 * memeriksa KEBERADAAN angka di teks sumber — bukan maknanya. Akibatnya
 * label DED_EXPLICIT lolos-palsu: sloof 3,5 m "terverifikasi" padahal
 * "3.50" di teks hanyalah elevasi (+3.50 / ELV +3.50), dan "15"/"20"
 * hanyalah label penampang "Sloof 15x20" (probe4, PDF 2).
 *
 * MITIGASI SEBAGIAN (bukan perbaikan penuh): pembacaan elevasi/level
 * ("+3.50", "Elv.+3.50", "ELV +3.50", "±0.00") DIHAPUS dari himpunan
 * angka bukti di sourceNumberSet — src/ai-tools/ded-ai-estimate/service.ts
 * (stripElevationReadings). Hanya kemunculan bertanda elevasi yang
 * dihapus; angka yang juga muncul di luar konteks elevasi tetap dihitung
 * sebagai bukti (cek 5). Penurunan label TIDAK mengeluarkan item dari
 * total — hanya kejujuran label yang diperbaiki.
 *
 * D-02 TETAP TERBUKA sebagai defect kelas: lolos-palsu lain dari keluarga
 * yang sama TIDAK tertutup mitigasi ini dan didokumentasikan di bawah
 * sebagai observasi KNOWN-OPEN (tanpa asersi — sengaja tidak dipin
 * sebagai perilaku yang diharapkan): bilangan kecil yang juga muncul
 * sebagai label ("4" dari "4D12", "12" dari "D12", "20" dari "15x20" /
 * skala "1:20", "5" dari fragmen digit) masih lolos. Perbaikan yang
 * benar bersifat semantik (parsing tabel dimensi / vision) — lihat
 * laporan D-02 di ~/workspace/your_files/EZRAB-DED-FIX-2026-11-30/work/d02-report.md.
 *
 * Dijalankan via: npx --yes tsx src/test/dedQuantityEvidenceD02.test.ts
 * Bukti PDF nyata: npx --yes tsx /tmp/ded-audit-1130/probe4.ts
 * (sloof 3,5 m kini AI_INFERENCE; kontrol negatif 32 m tetap AI_INFERENCE).
 */
import { verifyItemQuantityEvidence } from '../ai-tools/ded-ai-estimate/service';
import type { DedAiItem } from '../ai-tools/ded-ai-estimate/types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

// Teks sintetis yang meniru pola nyata PDF 2 (rumah 1 lantai, 32 hlm):
// denah sloof + potongan (elevasi) + denah ringbalk (elevasi).
const PAGES = [
  { page: 5, text: 'DENAH SLOOF 1:50 Sloof 15x20 Sloof 15x20 3000 3000 150' },
  { page: 7, text: 'POTONGAN A-A Ringbalk + 3.50 Plafond + 3.20 Atap + 5.90' },
  { page: 23, text: 'DENAH RINGBALK ELV +3.50 DENAH PELAT Elv.+3.50' },
];

function mk(name: string, quantity: number, dims: string, source: any = 'DED_EXPLICIT'): DedAiItem {
  return {
    name, category: 'Struktur', units: 'm3', quantity, quantitySource: source,
    dimensions: dims, rawDimensions: dims, specification: '', sourceEvidence: '',
    sourcePages: [5], unitPrice: 1000000, priceSource: 'AI_ESTIMATE',
    provenance: [], quantityNote: '', quantityFormula: '',
  } as unknown as DedAiItem;
}

// === D-02a: kasus audit — elevasi BUKAN bukti panjang ===
const sloof35 = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 0.96, '3.5m x 0.15m x 0.20m'), PAGES);
check('D-02 sloof 3,5 m (hanya elevasi +3.50) diturunkan ke AI_INFERENCE', sloof35.quantitySource === 'AI_INFERENCE', `got ${sloof35.quantitySource}`);
check('D-02 sloof 3,5 m: catatan menyebut angka 3.5 yang hilang', /3\.5/.test(sloof35.quantityNote || ''), `note=${sloof35.quantityNote || ''}`);
check('D-02 sloof 3,5 m: provenance mencatat penurunan', (sloof35.provenance || []).some((p: string) => /DED_EXPLICIT->AI_INFERENCE/.test(p)));
check('D-02 sloof 3,5 m: kuantitas dipertahankan (bukan dihapus)', sloof35.quantity === 0.96);

const balok32 = verifyItemQuantityEvidence(mk('Balok 15x20', 0.96, '3.2m x 0.15m x 0.20m'), PAGES);
check('D-02 balok 3,2 m (hanya elevasi/plafond +3.20) diturunkan', balok32.quantitySource === 'AI_INFERENCE', `got ${balok32.quantitySource}`);

// === D-02b: kontrol negatif pra-ada tetap bekerja ===
const sloof32 = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 9.6, '32m x 0.15m x 0.20m'), PAGES);
check('D-02 kontrol negatif sloof 32 m tetap AI_INFERENCE', sloof32.quantitySource === 'AI_INFERENCE');

// === D-02c: label DED_GEOMETRIC ikut diverifikasi ===
const sloof35g = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 0.96, '3.5m x 0.15m x 0.20m', 'DED_GEOMETRIC'), PAGES);
check('D-02 DED_GEOMETRIC sloof 3,5 m ikut diturunkan', sloof35g.quantitySource === 'AI_INFERENCE');

// === D-02d: positif sah — dimensi asli di teks TETAP lolos ===
// "3000" (rantai dimensi denah sloof) = bukti 3 m; "15x20" = penampang.
const sloof3 = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 0.9, '3m x 0.15m x 0.20m'), PAGES);
check('D-02 positif: sloof 3 m (rantai dimensi 3000) tetap DED_EXPLICIT', sloof3.quantitySource === 'DED_EXPLICIT', `got ${sloof3.quantitySource}`);

// === D-02e: semantik per-kemunculan — angka yang muncul SEBAGAI elevasi
// DAN sebagai dimensi asli tetap dihitung sebagai bukti ===
const PAGES_MIXED = [
  ...PAGES,
  { page: 21, text: 'DENAH SLOOF 2500 3500 150 Sloof 15x20' },
];
const sloof35mixed = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 0.96, '3.5m x 0.15m x 0.20m'), PAGES_MIXED);
check('D-02 campuran: 3,5 m juga ada sebagai dimensi 3500 → tetap DED_EXPLICIT', sloof35mixed.quantitySource === 'DED_EXPLICIT', `got ${sloof35mixed.quantitySource}`);

// === D-02f: batas pra-ada yang DIDOKUMENTASIKAN (bukan perilaku ideal) ===
// Fragmentasi digit (temuan #7): rantai "2500" terpecah "2 5 0 0" di teks
// pdfjs sehingga 2,5 m tidak terlihat — penurunan ini searah aman
// (fail-closed pada label) dan SUDAH terjadi sebelum mitigasi D-02;
// perbaikan sesungguhnya butuh perbaikan parser/fragmentasi.
const PAGES_FRAG = [
  { page: 5, text: 'DENAH SLOOF 1:50 Sloof 15x20 2 5 0 0 3 0 0 0 150' },
];
const sloof25frag = verifyItemQuantityEvidence(mk('Sloof Beton Bertulang 15x20', 0.75, '2.5m x 0.15m x 0.20m'), PAGES_FRAG);
check('D-02 fragmentasi: sloof 2,5 m (hanya "2 5 0 0" terpecah) diturunkan — batas parser, didokumentasikan', sloof25frag.quantitySource === 'AI_INFERENCE', `got ${sloof25frag.quantitySource}`);

// === D-02g: KNOWN-OPEN — lolos-palsu yang BELUM tertutup (observasi saja,
// TANPA asersi: jangan pin perilaku buruk sebagai ekspektasi) ===
console.log('  --- KNOWN-OPEN D-02 (observasi, bukan asersi) ---');
const knownOpen: Array<[string, DedAiItem]> = [
  ['ringbalk 4 m — "4" juga label tulangan "4D12"', mk('Ringbalk 15x20', 1.2, '4m x 0.15m x 0.20m')],
  ['pelat 0,05 m — "5"/"50" dari skala 1:50 + fragmen digit', mk('Pelat lantai', 0.05, '1m x 1m x 0.05m')],
  ['kolom 12 m — "12" dari label tulangan "D12"', mk('Kolom 15x15', 2.7, '12m x 0.15m x 0.15m')],
  ['sloof 20 m — "20" dari label "15x20" / skala 1:20', mk('Sloof Beton Bertulang 15x20', 6, '20m x 0.15m x 0.20m')],
];
for (const [label, item] of knownOpen) {
  const out = verifyItemQuantityEvidence(item, [
    ...PAGES,
    { page: 19, text: 'DETAIL A 1:20 4D12 4 D 12 Sloof 15x20 80x80x2000-1500 mm' },
  ]);
  console.log(`  OPEN ${label} → ${out.quantitySource} (lolos-palsu; butuh perbaikan semantik)`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
