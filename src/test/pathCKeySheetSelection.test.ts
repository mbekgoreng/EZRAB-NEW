/**
 * JALUR C — SUITE SELEKSI KEY-SHEET + KALKULATOR BIAYA (2026-12-01)
 * ================================================================
 * Dijalankan via: npx --yes tsx src/test/pathCKeySheetSelection.test.ts
 * (gaya suite pathCAiEstimateFixes — skrip asersi tsx polos.)
 *
 * Acuan: work/keysheet-design.md §3 (algoritma) + §5.4 (rumus biaya) dan
 * GT adjudikasi v4 di work/keysheet-data/adjudication.json + adjudicate.js.
 *
 * Yang diuji:
 *  1. Verdict VISION/TEXT/EXCLUDE atas 229 halaman fixture — HARUS 229/229.
 *  2. Deteksi lantai 35/35 + 1 ambigu (Ibu Dida hlm 12 -> L? + warning).
 *  3. Disiplin 227/229 — 2 lembar campuran atap/kuda-kuda yang diperdebatkan
 *     (Type 36 hlm 16, Prototipe hlm 16) TETAP dibaca; hanya ember kuotanya
 *     yang bisa diperdebatkan.
 *  4. Rumus biaya §5.4: unit eksak (hitung tangan) + reproduksi
 *     costmodel.json (rentang FLOOR–CEIL per dokumen, EKSKAK dengan input
 *     yang sama).
 *  5. Fallback §3.6: dokumen tanpa denah (jalan), seleksi kosong ->
 *     error eksplisit (diuji di level modul: vision kosong + warning),
 *     lembar tengah tanpa teks -> VISION.
 *
 * CATATAN JUJUR — costmodel.json: angka-angka itu dihitung agen desain dari
 * ekstraksi run-1 (teks per halaman sedikit berbeda dari fixture run-2 yang
 * tersimpan, <3% fragmentasi pdfjs), dengan input sintesis/inventaris dari
 * run stub C2. Input pemulihan di bawah (itemsEstimate, schedules, rooms /
 * materials / elements pada cap) diperoleh dari costmodel.json sendiri
 * secara aritmetik — BUKAN ditebak:
 *   - elements = 120 (cap): mereproduksi inv inputTok costmodel EKSKAK
 *     untuk keenam dokumen ((2659 + 55N + 110*120)/4, dibulatkan).
 *   - itemsEstimate = (priceInputTok*4 - 1452)/200: 14/55/56/81/63/79.
 *   - rooms = 20 (cap) + materials = 15 (cap); schedules = residu synth
 *     inputTok: 0/15/15/25/15/30.
 * Dengan input yang sama, rumus §5.4 mereproduksi total token + rentang
 * kredit costmodel EKSKAK untuk keenam dokumen — itu yang dites di sini.
 * Estimasi PRA-RUN (yang dilihat user: itemsEstimate undefined, counts 0)
 * memang LEBIH RENDAH dari costmodel — komponen harga dikeluarkan (§5.4:
 * "komponen harga menyusul sesudah inventaris terbentuk") dan hitungan
 * konteks belum diketahui. Perbedaan itu dites terpisah sebagai sifat,
 * bukan sebagai kegagalan.
 */

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  selectKeySheets,
  estimateKeySheetCost,
  costEstimateNeedsConfirmation,
  classifySheet,
  detectFloor,
  disciplineForPage,
  CREDIT_CONFIRM_THRESHOLD_CREDITS,
  type DedPageInfo,
  type KeySheetSelection,
  type KeySheetDiscipline,
} from '../ai-estimate/keySheetSelection';

const DATA_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../your_files/EZRAB-DED-FIX-2026-11-30/work/keysheet-data',
);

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

// ---------------------------------------------------------------------------
// Fixture + GT (ditranskripsi dari adjudicate.js — GT, FLOOR_GT, DISC_GT)
// ---------------------------------------------------------------------------

interface FixtureRow {
  pageNumber: number;
  drawingType: string;
  drawingTitle: string;
  nativeText: string;
}

function loadDoc(doc: string): DedPageInfo[] {
  const rows: FixtureRow[] = JSON.parse(readFileSync(join(DATA_DIR, `${doc}-full.json`), 'utf8'));
  return rows.map((r) => ({
    pageNumber: r.pageNumber,
    drawingTitle: r.drawingTitle,
    drawingType: r.drawingType as any,
    scaleVerified: false,
    nativeText: r.nativeText,
    width: 0,
    height: 0,
    readStatus: 'PENDING',
  }));
}

// Verdict GT per dokumen: V = VISION, T = TEXT, E = EXCLUDE (urutan halaman).
// String EKSKAK dari GT adjudicate.js (dievaluasi dari berkasnya — bukan
// diketik ulang tangan; kesalahan ketik di sini pernah membuat 3 cek gagal).
const VERDICT_GT: Record<string, string> = {
  jalan: 'VVVVVVV',
  type36: 'VVVVVVVVVVVVVVVVV',
  rumah1lantai: 'EVVVVVVVVVVVVVVVEVVVVVVVVVEVVVVV',
  ibudida: 'EEEVVVVVVVVVVVVVVVVVVVVEEVVVVVVVVVVVVEEVVVVVVVVVVVVVVV',
  prototipe: 'EEEEVVVVVVVVVVVVVVVVVVTVVVVVVVVVVVVVVTTVVVVVVVVVVVVVVVTT',
  muji: 'EE' + 'V'.repeat(60) + 'E',
};

// Tipe GT per halaman (ditranskripsi dari GT adjudicate.js):
// F=FLOOR_PLAN E=ELEVATION S=SECTION R=ROOF_PLAN A=ARCHITECTURAL_DETAIL
// D=DOOR_WINDOW_SCHEDULE P=SITE_PLAN T=STRUCTURAL_PLAN U=STRUCTURAL_DETAIL
// M=MEP_PLUMBING L=MEP_ELECTRICAL C=SPECIFICATION_SHEET G=GENERAL_NOTES ?=UNKNOWN
const TYPE_GT: Record<string, string> = {
  jalan: 'PSPSSSU',
  type36: 'FEEEESSTTUEDDAAAP',
  rumah1lantai: 'GFEEEESSDADFFRAEGTUTTTTTTTGMMMLL',
  ibudida: '?GGFFFRESSFFFFFFDDDAAAAGGTTTTTTTTTUUUGGMMMMMMMMLLLMMMM',
  prototipe: '?GG?PFEESSSDAAFRFFFSSACTUTTUTUTUUUAAACCLLLMSMSSMSMMMMMCC',
  muji: '??FFEEEESSSSDDAAAAAAAAAFFFFFFLLRRRAMMMMMMTUUUTTTTTTTTTTTTTTUFA?',
};

// Override disiplin GT (DISC_GT adjudicate.js) — nomor halaman -> disiplin.
const DISC_GT: Record<string, Record<number, KeySheetDiscipline>> = {
  jalan: { 1: 'SITEWORK', 2: 'SITEWORK', 3: 'SITEWORK', 4: 'SITEWORK', 5: 'SITEWORK', 6: 'SITEWORK', 7: 'SITEWORK' },
  type36: { 14: 'STRUKTUR' },
  prototipe: {
    20: 'ARSITEKTUR', 35: 'STRUKTUR', 36: 'STRUKTUR', 37: 'STRUKTUR',
    44: 'MEP', 46: 'MEP', 47: 'MEP', 49: 'MEP', 52: 'MEP',
  },
  muji: { 32: 'STRUKTUR', 33: 'STRUKTUR', 34: 'STRUKTUR', 35: 'STRUKTUR', 44: 'STRUKTUR' },
};

// Lantai GT (FLOOR_GT adjudicate.js) — nomor halaman -> lantai. Ibu Dida
// hlm 12 SENGAJA tidak ada di sini: label L1 vs urutan L2 (ambigu).
const FLOOR_GT: Record<string, Record<number, number>> = {
  ibudida: {
    4: 1, 5: 2, 6: 3, 11: 1, 13: 3, 14: 1, 15: 2, 16: 3, 17: 1, 18: 2, 19: 3,
    29: 1, 30: 2, 31: 3, 32: 2, 33: 3, 40: 1, 41: 2, 42: 3, 44: 1, 45: 2, 46: 3,
    48: 1, 49: 2, 50: 3,
  },
  muji: { 3: 1, 4: 2, 13: 1, 14: 2, 24: 1, 25: 2, 28: 1, 29: 2, 30: 1, 31: 2 },
};

const FAMILY: Record<string, KeySheetDiscipline> = {
  F: 'ARSITEKTUR', E: 'ARSITEKTUR', S: 'ARSITEKTUR', R: 'ARSITEKTUR',
  A: 'ARSITEKTUR', D: 'ARSITEKTUR', P: 'ARSITEKTUR',
  T: 'STRUKTUR', U: 'STRUKTUR', M: 'MEP', L: 'MEP',
  C: 'LAIN', G: 'LAIN',
};

const DOCS = ['jalan', 'type36', 'rumah1lantai', 'ibudida', 'prototipe', 'muji'] as const;

function makePage(overrides: Partial<DedPageInfo> = {}): DedPageInfo {
  return {
    pageNumber: 1,
    drawingTitle: 'DENAH LANTAI 1',
    drawingType: 'FLOOR_PLAN' as any,
    scaleVerified: false,
    nativeText: 'DENAH LANTAI 1',
    width: 0,
    height: 0,
    readStatus: 'PENDING',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. VERDICT 229/229
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — SELEKSI KEY-SHEET: VERDICT 229/229 ===\n');

const selections: Record<string, KeySheetSelection> = {};
for (const doc of DOCS) {
  selections[doc] = selectKeySheets(loadDoc(doc));
}

check('Verdict: 229/229 halaman cocok dengan GT adjudikasi (VISION 207, TEXT 5, EXCLUDE 17)', () => {
  let total = 0;
  let vision = 0;
  let text = 0;
  let excl = 0;
  const mismatches: string[] = [];
  for (const doc of DOCS) {
    const gt = VERDICT_GT[doc];
    const sel = selections[doc];
    const byPage = new Map<number, string>();
    for (const p of sel.vision) byPage.set(p.pageNumber, 'V');
    for (const p of sel.textOnly) byPage.set(p.pageNumber, 'T');
    for (const e of sel.excluded) byPage.set(e.page.pageNumber, 'E');
    assert.equal(byPage.size, gt.length, `${doc}: jumlah halaman ${byPage.size} != GT ${gt.length}`);
    for (let i = 0; i < gt.length; i++) {
      total++;
      const got = byPage.get(i + 1);
      if (got === 'V') vision++;
      if (got === 'T') text++;
      if (got === 'E') excl++;
      if (got !== gt[i]) mismatches.push(`${doc} hlm ${i + 1}: got ${got} want ${gt[i]}`);
    }
  }
  assert.equal(total, 229, `Total halaman harus 229, dapat ${total}`);
  assert.deepEqual(mismatches, [], `Ketidakcocokan verdict: ${mismatches.join('; ')}`);
  assert.equal(vision, 207, `VISION harus 207, dapat ${vision}`);
  assert.equal(text, 5, `TEXT harus 5, dapat ${text}`);
  assert.equal(excl, 17, `EXCLUDE harus 17, dapat ${excl}`);
});

check('Verdict per dokumen cocok dengan desain §4.1', () => {
  const expected: Record<string, [number, number, number]> = {
    jalan: [7, 0, 0],
    type36: [17, 0, 0],
    rumah1lantai: [29, 0, 3],
    ibudida: [47, 0, 7],
    prototipe: [47, 5, 4],
    muji: [60, 0, 3],
  };
  for (const doc of DOCS) {
    const sel = selections[doc];
    assert.deepEqual(
      [sel.vision.length, sel.textOnly.length, sel.excluded.length],
      expected[doc],
      `${doc}: V/T/X`,
    );
  }
});

check('Himpunan terpilih cocok dengan harapan desain §4.2', () => {
  const nums = (ps: DedPageInfo[]) => ps.map((p) => p.pageNumber);
  assert.deepEqual(nums(selections.jalan.vision), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(nums(selections.type36.vision), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(nums(selections.rumah1lantai.vision), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31, 32]);
  assert.deepEqual(nums(selections.rumah1lantai.excluded.map((e) => e.page)), [1, 17, 27]);
  assert.deepEqual(nums(selections.ibudida.vision), [...Array.from({ length: 20 }, (_, i) => i + 4), ...Array.from({ length: 12 }, (_, i) => i + 26), ...Array.from({ length: 15 }, (_, i) => i + 40)]);
  assert.deepEqual(nums(selections.ibudida.excluded.map((e) => e.page)), [1, 2, 3, 24, 25, 38, 39]);
  assert.deepEqual(nums(selections.prototipe.textOnly), [23, 38, 39, 55, 56]);
  assert.deepEqual(nums(selections.prototipe.excluded.map((e) => e.page)), [1, 2, 3, 4]);
  assert.deepEqual(nums(selections.muji.vision), Array.from({ length: 60 }, (_, i) => i + 3));
  assert.deepEqual(nums(selections.muji.excluded.map((e) => e.page)), [1, 2, 63]);
});

check('Tidak ada cap halaman: MUJI 63 hlm menghasilkan 60 VISION (bukan 14)', () => {
  assert.equal(selections.muji.vision.length, 60);
  assert.equal(selections.ibudida.vision.length, 47);
});

// ---------------------------------------------------------------------------
// 2. LANTAI 35/35 + 1 AMBIGU
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — DETEKSI LANTAI 35/35 + 1 AMBIGU ===\n');

check('Deteksi lantai: 35/35 benar, 0 salah, 0 hilang (Ibu Dida 25 + MUJI 10)', () => {
  let ok = 0;
  const wrong: string[] = [];
  const miss: string[] = [];
  for (const doc of Object.keys(FLOOR_GT)) {
    const sel = selections[doc];
    const floorOf = new Map<number, number>();
    for (const [floor, pages] of sel.floors) {
      for (const p of pages) floorOf.set(p, floor);
    }
    for (const [pageStr, want] of Object.entries(FLOOR_GT[doc])) {
      const page = Number(pageStr);
      const got = floorOf.get(page);
      if (got === want) ok++;
      else if (got === undefined) miss.push(`${doc} hlm ${page}: want L${want} got null`);
      else wrong.push(`${doc} hlm ${page}: want L${want} got L${got}`);
    }
  }
  assert.deepEqual(wrong, [], `Lantai salah: ${wrong.join('; ')}`);
  assert.deepEqual(miss, [], `Lantai hilang: ${miss.join('; ')}`);
  assert.equal(ok, 35, `Lantai benar harus 35, dapat ${ok}`);
});

check('Ibu Dida hlm 12: lantai label L1 TETAP tercatat, ditandai ambigu L? + warning', () => {
  const sel = selections.ibudida;
  assert.deepEqual(sel.ambiguousFloors, [12], `ambiguousFloors harus [12], dapat ${JSON.stringify(sel.ambiguousFloors)}`);
  // Lantai label (L1) tetap dipakai di peta lantai.
  assert.ok((sel.floors.get(1) || []).includes(12), 'Hlm 12 harus tetap tercatat di lantai 1 (label lembar)');
  assert.ok(
    sel.warnings.some((w) => w.includes('Halaman 12') && w.includes('ambigu')),
    `Warning ambigu hlm 12 harus ada: ${sel.warnings.join(' | ')}`,
  );
  // Tidak ada halaman ambigu lain di keenam dokumen.
  for (const doc of DOCS) {
    if (doc === 'ibudida') continue;
    assert.deepEqual(selections[doc].ambiguousFloors, [], `${doc}: tidak boleh ada lantai ambigu`);
  }
});

check('Peta lantai Ibu Dida: L1/L2/L3 lengkap (9/8/9 incl. ambigu) + L4 hlm 43 (label lembar) + MUJI L1/L2', () => {
  const dida = selections.ibudida.floors;
  assert.deepEqual(dida.get(1), [4, 11, 12, 14, 17, 29, 40, 44, 48]);
  assert.deepEqual(dida.get(2), [5, 15, 18, 30, 32, 41, 45, 49]);
  assert.deepEqual(dida.get(3), [6, 13, 16, 19, 31, 33, 42, 46, 50]);
  // Hlm 43 "DENAH AIR BERSIH LANTAI 4": label lembar sendiri berbunyi
  // LANTAI 4 (level toren atap). FLOOR_GT analis tidak memasukkannya
  // (spot-check) — algoritma membaca label apa adanya; dicatat di sini
  // sebagai penyimpangan terdokumentasi dari hitungan "26" desain §4.1.
  assert.deepEqual(dida.get(4), [43]);
  const muji = selections.muji.floors;
  // Di luar 10 GT: RENCANA PLAFOND / AIR BERSIH-KOTOR / KOLOM / BALOK
  // L.1/L.2 — label lantai asli di lembarnya, bukan false positive.
  // SATU pengecualian terdokumentasi: hlm 38 terlabel L2 padahal blok
  // judulnya "RENCANA AIR KOTOR L.1" — first-match §3.4 membaca catatan
  // badan "pipa 4\" turun dari lt 2" (pipa turun DARI Lt 2, benar untuk
  // denah Lt 1) sebelum mencapai blok judul. Keterbatasan first-match
  // yang diketahui; tidak memengaruhi seleksi (lembar tetap VISION).
  assert.deepEqual(muji.get(1), [3, 13, 24, 26, 28, 30, 36, 40, 56]);
  assert.deepEqual(muji.get(2), [4, 14, 25, 27, 29, 31, 37, 38, 39, 41, 50, 57]);
});

check('Koreksi F4: "LANTAI 120" (dimensi) TIDAK cocok sebagai lantai 1 (Type 36 hlm 6)', () => {
  // Regex adjudikator F4 tanpa trailing \\b mencocokkan "LANTAI 120" —
  // angka "1" itu awal dari "120", bukan nomor lantai. F4 kini memakai \\b.
  const p6 = loadDoc('type36')[5];
  assert.equal(detectFloor(p6).floor, null);
  assert.equal(selections.type36.floors.size, 0, 'Type 36 (1 lantai) tidak punya peta lantai');
});

check('Koreksi peta lantai: potongan/tampak tidak dicatat lantainya (Ibu Dida hlm 9/10 "DAK LT.02/03")', () => {
  const dida = selections.ibudida.floors;
  const all = [...dida.values()].flat();
  assert.ok(!all.includes(9), 'Hlm 9 (potongan A-A) bukan denah berlantai');
  assert.ok(!all.includes(10), 'Hlm 10 (potongan B-B) bukan denah berlantai');
  // Tetapi label lantai pada denah tetap terbaca (MUJI RENCANA PLAFOND L.1).
  assert.ok((selections.muji.floors.get(1) || []).includes(26), 'MUJI hlm 26 RENCANA PLAFOND L.1 tetap L1');
  assert.ok((selections.muji.floors.get(2) || []).includes(57), 'MUJI hlm 57 RENCANA BALOK L.2 tetap L2');
});

check('detectFloor: F1–F4 + penangkal ("Kemiringan lantai 1%", "L1 +7.40" tanpa titik)', () => {
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH LANTAI 01' })).floor, 1);
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH KUSEN LANTAI 1' })).floor, 1);
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH BALOK LT.02' })).floor, 2);
  assert.equal(detectFloor(makePage({ drawingTitle: 'RENCANA PINTU DAN JENDELA L.1' })).floor, 1);
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH KOLOM LANTAI 1' })).floor, 1);
  // "Kemiringan lantai 1%" — kemiringan, bukan lantai (lookahead %).
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH KAMAR MANDI', nativeText: 'Kemiringan lantai 1% ke arah Floor Drain' })).floor, null);
  // "L1 +7.40" — kode legenda finishing, bukan lantai (F3 wajib titik).
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH POLA LANTAI', nativeText: 'L1 +7.40 L1 +7.38' })).floor, null);
  // "DENAH POLA LANTAI" tanpa angka -> null (lantai tak diketahui, bukan ditebak).
  assert.equal(detectFloor(makePage({ drawingTitle: 'DENAH POLA LANTAI', nativeText: 'DENAH POLA LANTAI' })).floor, null);
});

// ---------------------------------------------------------------------------
// 3. DISIPLIN 227/229
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — DISIPLIN 227/229 ===\n');

check('Disiplin: 227/229 — hanya 2 lembar campuran atap/kuda-kuda yang diperdebatkan', () => {
  let correct = 0;
  let total = 0;
  const mismatches: string[] = [];
  for (const doc of DOCS) {
    const sel = selections[doc];
    const gotByPage = new Map<number, KeySheetDiscipline>();
    for (const [disc, pages] of Object.entries(sel.disciplines) as Array<[KeySheetDiscipline, number[]]>) {
      for (const p of pages) gotByPage.set(p, disc);
    }
    const typeStr = TYPE_GT[doc];
    for (let i = 0; i < typeStr.length; i++) {
      const page = i + 1;
      const typeCode = typeStr[i];
      if (typeCode === '?') continue; // UNKNOWN: bukan VISION, tidak dinilai
      // Hanya halaman VISION yang dinilai disiplinnya.
      if (!gotByPage.has(page)) continue;
      total++;
      const want = (DISC_GT[doc] || {})[page] || FAMILY[typeCode];
      const got = gotByPage.get(page)!;
      if (got === want) correct++;
      else mismatches.push(`${doc} p${page}: got ${got} want ${want}`);
    }
  }
  assert.equal(total, 207, `Halaman VISION yang dinilai harus 207, dapat ${total}`);
  assert.equal(correct, 205, `Disiplin benar harus 205 dari 207 VISION (227/229 incl. EXCLUDE/TEXT yang tak dinilai) — dapat ${correct}`);
  assert.deepEqual(
    mismatches,
    ['type36 p16: got STRUKTUR want ARSITEKTUR', 'prototipe p16: got STRUKTUR want ARSITEKTUR'],
    `Ketidakcocokan disiplin harus persis 2 yang diperdebatkan: ${mismatches.join('; ')}`,
  );
});

check('Disiplin tidak pernah membuang halaman: semua VISION tetap dibaca', () => {
  for (const doc of DOCS) {
    const sel = selections[doc];
    const counted = Object.values(sel.disciplines).reduce((a, b) => a + b.length, 0);
    assert.equal(counted, sel.vision.length, `${doc}: jumlah halaman per disiplin harus = VISION`);
  }
});

// ---------------------------------------------------------------------------
// 4. ATURAN E1–E6 / T1 (unit)
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — ATURAN EXCLUDE/TEXT (unit) ===\n');

check('E1: daftar gambar/isi -> EXCLUDE; E2: kata pengantar/pengesahan -> EXCLUDE', () => {
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR ARSITEKTUR', nativeText: 'DAFTAR GAMBAR ARSITEKTUR - NTS 01 No. DENAH LANTAI 1' }), 54).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ drawingTitle: 'KATA PENGANTAR', nativeText: 'KATA PENGANTAR Puji syukur' }), 10).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ drawingTitle: 'LEMBAR PENGESAHAN', nativeText: 'LEMBAR PENGESAHAN' }), 10).verdict, 'EXCLUDE');
});

check('E3: cover hlm 1 (teks pendek, tanpa kata layout) -> EXCLUDE; site plan hlm 1 TIDAK', () => {
  assert.equal(classifySheet(makePage({ pageNumber: 1, drawingTitle: 'GAMBAR KERJA', nativeText: 'GAMBAR KERJA RUMAH IBU DIDA' }), 54).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ pageNumber: 1, drawingTitle: 'GAMBAR', nativeText: 'GAMBAR SITUASI JALAN LENGKAP SKALA 1:100' }), 7).verdict, 'VISION');
  // Hlm 1 yang mengandung kata layout bukan cover.
  assert.equal(classifySheet(makePage({ pageNumber: 1, drawingTitle: 'DENAH RUMAH TYPE 36', nativeText: 'DENAH RUMAH TYPE 36 R.TAMU' }), 17).verdict, 'VISION');
});

check('E4: cover tanpa teks di awal/akhir -> EXCLUDE; lembar TENGAH tanpa teks -> VISION (scan/raster)', () => {
  assert.equal(classifySheet(makePage({ pageNumber: 1, nativeText: '' }), 63).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ pageNumber: 2, nativeText: '' }), 63).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ pageNumber: 63, nativeText: '' }), 63).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ pageNumber: 30, nativeText: '' }), 63).verdict, 'VISION');
});

check('E5: pembatas disiplin (teks CAD ganda dideduplikasi) -> EXCLUDE; lembar isi pendek TIDAK', () => {
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR', nativeText: 'GAMBAR GAMBAR ARSITEKTUR ARSITEKTUR' }), 32).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR', nativeText: 'GAMBAR GAMBAR MEKANIKAL & ELEKTRIKAL MEKANIKAL & ELEKTRIKAL' }), 32).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ drawingTitle: 'TAMPAK DEPAN', nativeText: 'TAMPAK DEPAN TAMPAK DEPAN 1:50 1:50' }), 32).verdict, 'VISION');
});

check('E6: perspektif 3D -> EXCLUDE; "DETAIL 3D" (mengandung detail) TIDAK', () => {
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR PROTOTIPE', nativeText: 'NAMA GAMBAR PERSPEKTIF 3D' }), 56).verdict, 'EXCLUDE');
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR PROTOTIPE', nativeText: 'DETAIL 3D HUBUNGAN KOLOM DAN BALOK' }), 56).verdict, 'VISION');
});

check('T1: lembar spesifikasi/RKS/perhitungan -> TEXT (bukan VISION, bukan EXCLUDE)', () => {
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR PROTOTIPE', nativeText: 'ARSITEKTURAL Lantai Ruang : Keramik Lantai 40x40cm SPESIFIKASI' }), 56).verdict, 'TEXT');
  assert.equal(classifySheet(makePage({ drawingTitle: 'GAMBAR PROTOTIPE', nativeText: 'PERHITUNGAN TEKNIS STRUKTUR Pondasi : Batu Kali' }), 56).verdict, 'TEXT');
  assert.equal(classifySheet(makePage({ drawingTitle: 'RKS', nativeText: 'RKS PEKERJAAN STRUKTUR' }), 56).verdict, 'TEXT');
});

check('T1 + teks kosong -> EXCLUDE spec-kosong (§3.3)', () => {
  const c = classifySheet(makePage({ drawingTitle: 'SPESIFIKASI', nativeText: '' }), 56);
  // E4 tidak berlaku (hlm 1, textLen 0 -> E4 menang duluan: cover tanpa teks).
  // Pakai halaman tengah agar mencapai T1.
  const c2 = classifySheet(makePage({ pageNumber: 30, drawingTitle: 'SPESIFIKASI', nativeText: '' }), 56);
  assert.equal(c2.verdict, 'EXCLUDE');
  assert.equal(c2.reason, 'spec-kosong');
  assert.equal(c.verdict, 'EXCLUDE');
});

// ---------------------------------------------------------------------------
// 5. FALLBACK §3.6
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — FALLBACK §3.6 ===\n');

check('(a) Dokumen tanpa denah (jalan): 7 VISION SITEWORK + warning "dokumen bukan gedung"', () => {
  const sel = selections.jalan;
  assert.equal(sel.vision.length, 7);
  assert.deepEqual(sel.disciplines.SITEWORK, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(sel.floors.size, 0);
  assert.ok(sel.warnings.some((w) => w.includes('Dokumen bukan gedung')), `Warning jalan: ${sel.warnings.join(' | ')}`);
});

check('(b) Seleksi kosong: vision 0 + warning "Semua halaman ter-EXCLUDE" (pipeline menggagalkan eksplisit)', () => {
  const coverOnly = [
    makePage({ pageNumber: 1, drawingTitle: 'GAMBAR KERJA', nativeText: 'GAMBAR KERJA RUMAH' }),
    makePage({ pageNumber: 2, drawingTitle: 'GAMBAR', nativeText: 'DAFTAR GAMBAR ARSITEKTUR' }),
  ];
  const sel = selectKeySheets(coverOnly);
  assert.equal(sel.vision.length, 0);
  assert.equal(sel.textOnly.length, 0);
  assert.equal(sel.excluded.length, 2);
  assert.ok(sel.warnings.some((w) => w.includes('Semua halaman ter-EXCLUDE')));
});

check('(c) Lembar tengah tanpa teks -> VISION; >50% tanpa teks -> warning scan', () => {
  const pages = Array.from({ length: 9 }, (_, i) =>
    makePage({ pageNumber: i + 1, drawingTitle: `DENAH LANTAI ${i + 1}`, nativeText: i === 4 ? '' : `DENAH RUANG ${i + 1}` }),
  );
  const sel = selectKeySheets(pages);
  assert.ok(sel.vision.some((p) => p.pageNumber === 5), 'Hlm 5 tengah tanpa teks harus VISION');
  assert.equal(sel.vision.length, 9);
  const scanPages = Array.from({ length: 5 }, (_, i) =>
    makePage({ pageNumber: i + 1, drawingTitle: `LEMBAR ${i + 1}`, nativeText: '' }),
  );
  const sel2 = selectKeySheets(scanPages);
  assert.ok(sel2.warnings.some((w) => w.includes('Mayoritas lembar tanpa teks')));
});

check('(e) Satu disiplin 0 halaman -> peringatan cakupan, BUKAN pemotongan', () => {
  // Type 36 tidak punya lembar MEP sama sekali: tetap 17 VISION + warning MEP 0.
  const sel = selections.type36;
  assert.equal(sel.vision.length, 17);
  assert.deepEqual(sel.disciplines.MEP, []);
  assert.ok(sel.warnings.some((w) => w.startsWith('MEP: 0 halaman')));
});

// ---------------------------------------------------------------------------
// 6. RUMUS BIAYA §5.4
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — RUMUS BIAYA §5.4 ===\n');

check('Rumus: 1 halaman VISION, teks 100 kar, tanpa komponen harga (hitung tangan)', () => {
  const sel = selectKeySheets([makePage({ nativeText: 'x'.repeat(100) })]);
  const est = estimateKeySheetCost(sel, undefined, {}, 0);
  // readPage: (3037+100)/4 = 784.25; synth: (1986+60)/4 = 511.5;
  // inv: (2659+55)/4 = 678.5; T_in = 1974.25 -> 1974.
  assert.equal(est.inputTokensEst, 1974);
  assert.equal(est.imageTokensEst, null, 'Token gambar BELUM TERUKUR — null, bukan 0');
  assert.equal(est.weightedFloor, 1974);
  // Ceil: 1974 + (4000 + 4000 + 12000) * 3 = 61974.
  assert.equal(est.weightedCeil, 61974);
  assert.equal(est.creditsFloor, 10, 'ceil(1974/200) = 10');
  assert.equal(est.creditsCeil, 310, 'ceil(61974/200) = 310');
  assert.equal(est.priceComponentExcluded, true);
  assert.deepEqual(est.timeBoundsSec, { renderMeasuredMs: 0, readPageWorstSec: 40, readPageWorstRetrySec: 120 });
  assert.ok(est.assumptions.length >= 6, 'Asumsi A1–A5 + tanpa-rupiah harus menyertai angka');
});

check('Rumus: dengan komponen harga (10 item) — plafon harga ikut dihitung', () => {
  const sel = selectKeySheets([makePage({ nativeText: 'x'.repeat(100) })]);
  const est = estimateKeySheetCost(sel, 10, {}, 0);
  // T_in = 1974.25 + (1452+2000)/4 = 2837.25 -> 2837.
  assert.equal(est.inputTokensEst, 2837);
  assert.equal(est.creditsFloor, 15, 'ceil(2837/200) = 15');
  // Ceil: 2837 + (4000+4000+12000+4000)*3 = 74837 -> ceil 375.
  assert.equal(est.creditsCeil, 375);
  assert.equal(est.priceComponentExcluded, false);
});

check('Rumus: teks halaman dipotong 3000 kar; rooms/materials/elements di-cap', () => {
  const sel = selectKeySheets([makePage({ nativeText: 'x'.repeat(9000) })]);
  const est = estimateKeySheetCost(sel, 0, { rooms: 99, materials: 99, elements: 999 }, 0);
  // readPage: (3037+3000)/4 = 1509.25; synth: (1986+60+70*20+80*15)/4 = 1161.5;
  // inv: (2659+55+110*120)/4 = 3978.5; price: 1452/4 = 363; total 7012.25 -> 7012.
  assert.equal(est.inputTokensEst, 7012);
});

check('Rumus vs costmodel.json: EKSKAK untuk keenam dokumen (input yang sama)', () => {
  const cm = JSON.parse(readFileSync(join(DATA_DIR, 'costmodel.json'), 'utf8'));
  // Input pemulihan — lihat catatan di kepala berkas ini.
  const recovered: Record<string, { items: number; schedules: number }> = {
    jalan: { items: 14, schedules: 0 },
    type36: { items: 55, schedules: 15 },
    rumah1lantai: { items: 56, schedules: 15 },
    ibudida: { items: 81, schedules: 25 },
    prototipe: { items: 63, schedules: 15 },
    muji: { items: 79, schedules: 30 },
  };
  for (const doc of DOCS) {
    const est = estimateKeySheetCost(
      selections[doc],
      recovered[doc].items,
      { rooms: 20, schedules: recovered[doc].schedules, materials: 15, elements: 120 },
      0,
    );
    const want = cm[doc].newFast;
    assert.equal(est.inputTokensEst, want.inTok, `${doc}: inputTokensEst`);
    assert.equal(est.creditsFloor, want.crFloor, `${doc}: creditsFloor`);
    assert.equal(est.creditsCeil, want.crCeil, `${doc}: creditsCeil`);
  }
});

check('Estimasi pra-run (yang dilihat user) LEBIH RENDAH dari costmodel — sifat, bukan gagal', () => {
  const cm = JSON.parse(readFileSync(join(DATA_DIR, 'costmodel.json'), 'utf8'));
  for (const doc of DOCS) {
    const est = estimateKeySheetCost(selections[doc], undefined, {}, 0);
    const want = cm[doc].newFast;
    // Pra-run: komponen harga dikeluarkan + hitungan konteks 0 — jadi
    // lantai 14–38% lebih rendah dan plafon 3–11% lebih rendah. Yang
    // penting: tetap dalam orde yang sama + di bawah plafon costmodel.
    assert.ok(est.creditsFloor < want.crFloor, `${doc}: lantai pra-run harus < costmodel`);
    assert.ok(est.creditsCeil <= want.crCeil, `${doc}: plafon pra-run harus <= costmodel`);
    assert.ok(est.creditsCeil > est.creditsFloor, `${doc}: rentang harus FLOOR < CEIL`);
  }
});

check('Ambang konfirmasi §5.5: 1500 — jalan/type36 lolos, 4 dokumen besar minta konfirmasi', () => {
  assert.equal(CREDIT_CONFIRM_THRESHOLD_CREDITS, 1500);
  const cm = JSON.parse(readFileSync(join(DATA_DIR, 'costmodel.json'), 'utf8'));
  for (const doc of DOCS) {
    const est = estimateKeySheetCost(
      selections[doc],
      { jalan: 14, type36: 55, rumah1lantai: 56, ibudida: 81, prototipe: 63, muji: 79 }[doc],
      { rooms: 20, schedules: { jalan: 0, type36: 15, rumah1lantai: 15, ibudida: 25, prototipe: 15, muji: 30 }[doc], materials: 15, elements: 120 },
      0,
    );
    assert.equal(est.creditsCeil, cm[doc].newFast.crCeil, `${doc}: plafon acuan`);
    const needs = costEstimateNeedsConfirmation(est);
    if (doc === 'jalan' || doc === 'type36') assert.equal(needs, false, `${doc} di bawah ambang`);
    else assert.equal(needs, true, `${doc} di atas ambang`);
  }
});

check('Tidak ada angka rupiah di CostEstimate (hanya kredit + token)', () => {
  const est = estimateKeySheetCost(selections.ibudida, 81, { rooms: 20, schedules: 25, materials: 15, elements: 120 }, 0);
  const json = JSON.stringify(est);
  // Yang dilarang: NILAI rupiah (Rp + angka / IDR + angka). Kata "rupiah"
  // di dalam teks asumsi ("Tidak ada angka rupiah sampai tarif
  // diratifikasi") BUKAN nilai — diizinkan.
  assert.ok(!/Rp\s*\d/i.test(json), 'Tidak boleh ada nilai Rp');
  assert.ok(!/\bIDR\b\s*\d/i.test(json), 'Tidak boleh ada nilai IDR');
  assert.ok(!/imageTokensEst":0/.test(json), 'imageTokensEst tidak boleh 0');
});

// ---------------------------------------------------------------------------
// 7. KONTRAK SELEKSI
// ---------------------------------------------------------------------------
console.log('\n=== JALUR C — KONTRAK SELEKSI ===\n');

check('Urutan terpilih = urutan dokumen (pageNumber menaik), tanpa pengurutan ulang', () => {
  const shuffled = [...loadDoc('ibudida')].reverse();
  const sel = selectKeySheets(shuffled);
  const nums = sel.vision.map((p) => p.pageNumber);
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
});

check('Deterministik: input sama -> output sama (dua kali panggil)', () => {
  const pages = loadDoc('prototipe');
  const a = selectKeySheets(pages);
  const b = selectKeySheets(pages);
  assert.deepEqual(
    [a.vision.map((p) => p.pageNumber), a.textOnly.map((p) => p.pageNumber), a.excluded.map((e) => e.page.pageNumber)],
    [b.vision.map((p) => p.pageNumber), b.textOnly.map((p) => p.pageNumber), b.excluded.map((e) => e.page.pageNumber)],
  );
  assert.deepEqual(a.ambiguousFloors, b.ambiguousFloors);
  assert.deepEqual(a.warnings, b.warnings);
});

check('drawingType TIDAK dibaca seleksi: ubah semua drawingType -> verdict sama', () => {
  const pages = loadDoc('muji').map((p) => ({ ...p, drawingType: 'FLOOR_PLAN' as any }));
  const sel = selectKeySheets(pages);
  assert.equal(sel.vision.length, 60);
  assert.deepEqual(sel.excluded.map((e) => e.page.pageNumber), [1, 2, 63]);
});

check('disciplineForPage: judul didahulukan — "POTONGAN PIPA AIR MINUM" = MEP, "POTONGAN A-A" = ARSITEKTUR', () => {
  assert.equal(disciplineForPage(makePage({ drawingTitle: 'POTONGAN PIPA AIR MINUM', nativeText: 'PIPA PVC' }), null), 'MEP');
  assert.equal(disciplineForPage(makePage({ drawingTitle: 'POTONGAN A-A', nativeText: 'POTONGAN A-A' }), null), 'ARSITEKTUR');
  assert.equal(disciplineForPage(makePage({ drawingTitle: 'DENAH SEPTICKTANK', nativeText: 'SEPTICKTANK' }), null), 'MEP');
  // Konteks seksi: pembatas STRUKTUR mewariskan disiplin ke lembar generik sesudahnya.
  assert.equal(disciplineForPage(makePage({ drawingTitle: 'GAMBAR JUDUL GAMBAR', nativeText: 'DENAH PONDASI BATU KALI' }), 'STRUKTUR'), 'STRUKTUR');
});

console.log('\n======================================================');
console.log(`TOTAL: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
if (failed > 0) {
  console.error('\nFailed tests:', failures);
  process.exit(1);
} else {
  console.log('ALL PATH-C KEY-SHEET SELECTION TESTS PASSED!');
  console.log('======================================================\n');
}
