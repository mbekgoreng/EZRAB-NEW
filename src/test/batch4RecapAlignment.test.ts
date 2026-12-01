/**
 * Batch 4 regression (P0): the Rekapitulasi ladder must equal the canonical
 * engine ladder for the same project.
 *
 * Root cause covered: EstimatorRekapitulasiView used to compute its own
 * ladder (direct + overhead% + taxes) and never read profitPercent, so for
 * the Premium Demo project it displayed Rp1.040.339.744 while the canonical
 * engine (project cards, Laporan, exports, AI context) produced
 * Rp1.089.879.733 for the SAME project. The view now delegates to
 * recalculateCostSummary VIA computeRekapSummary (rekapSummary.ts —
 * refactor mobile 99de892 memindahkan panggilan engine ke modul itu);
 * this suite locks the arithmetic with independent expected values and
 * guards the source against regressing to a hand-rolled ladder.
 *
 * S9 (P3B-O4): penjaga B4-REKAP-3 adalah pin 2-hop — view mengimpor &
 * memanggil computeRekapSummary DAN rekapSummary memanggil
 * recalculateCostSummary (pola pin P3B 3.3). Pin 1-hop lama (mencari
 * 'recalculateCostSummary' di berkas view) basi sejak refactor 99de892
 * dan gagal walau aritmetika 9/9 hijau; ia diganti pin 2-hop ini, bukan
 * dilonggarkan — kedua hop diasersi, bukan satu.
 *
 * Run: bundle with esbuild and execute with node (house pattern).
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { recalculateCostSummary } from '../engine/unifiedProjectEngine';
import { computeRekapSummary } from '../components/estimator/rekapSummary';

let pass = 0,
  fail = 0;
const check = (label: string, cond: boolean, detail: string) => {
  if (cond) {
    pass++;
    console.log(`  [PASS] ${label}`);
  } else {
    fail++;
    console.log(`  [FAIL] ${label} — ${detail}`);
  }
};

console.log('B4-REKAP-1: tangga kanonis proyek demo premium (nilai ekspektasi independen)');
{
  // Direct cost and configuration as stored on the Premium Demo project.
  const items = [{ amount: 892612393, priceStatus: 'PRICE_RESOLVED' }] as never;
  const s = recalculateCostSummary(items, {
    overheadPercent: 5,
    profitPercent: 5,
    taxPercent: 11,
    ppnEnabled: true,
  } as never);
  // Independent arithmetic:
  //   overhead = round(892,612,393 x 5%)  = 44,630,620
  //   profit   = round(892,612,393 x 5%)  = 44,630,620
  //   subtotal = 981,873,633
  //   PPN      = round(981,873,633 x 11%) = 108,006,100
  //   grand    = 1,089,879,733
  check('overhead 44.630.620', s.overheadAmount === 44630620, `dapat ${s.overheadAmount}`);
  check('profit 44.630.620 (baris terpisah, bukan nol)', s.profitAmount === 44630620, `dapat ${s.profitAmount}`);
  check('subtotal sebelum pajak 981.873.633', s.subtotalBeforeTax === 981873633, `dapat ${s.subtotalBeforeTax}`);
  check('PPN 108.006.100', s.taxAmount === 108006100, `dapat ${s.taxAmount}`);
  check('grand total 1.089.879.733', s.grandTotal === 1089879733, `dapat ${s.grandTotal}`);
}

console.log('B4-REKAP-2: profit 0% eksplisit tidak mengarang keuntungan');
{
  const items = [{ amount: 200000000, priceStatus: 'PRICE_RESOLVED' }] as never;
  const s = recalculateCostSummary(items, {
    overheadPercent: 10,
    profitPercent: 0,
    taxPercent: 11,
    ppnEnabled: false,
  } as never);
  check('profitAmount 0', s.profitAmount === 0, `dapat ${s.profitAmount}`);
  check('grand = direct + overhead saja = 220.000.000', s.grandTotal === 220000000, `dapat ${s.grandTotal}`);
}

console.log('B4-REKAP-3: view Rekapitulasi memakai mesin kanonis (penjaga sumber 2-hop, S9/P3B-O4)');
{
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(
    join(here, '../components/estimator/EstimatorRekapitulasiView.tsx'),
    'utf8'
  );
  const rekapSrc = readFileSync(
    join(here, '../components/estimator/rekapSummary.ts'),
    'utf8'
  );
  // Hop 1 — view mendelegasikan ke computeRekapSummary (bukan tangga
  // tangan, bukan panggilan engine langsung); hop 2 — modul itu
  // memanggil mesin kanonis recalculateCostSummary. Kedua hop diasersi
  // dalam satu cek agar jumlah cek suite tetap 10.
  const hop1Import = src.includes('from "./rekapSummary"');
  const hop1Call = src.includes('computeRekapSummary(items, currentProject)');
  // W3 Laporan: argumen mesin kini item ternormalisasi kanonis
  // (normalizedItems) — delegasi 2-hop tetap sama.
  const hop2 = rekapSrc.includes('recalculateCostSummary(normalizedItems as never');
  check(
    'view → computeRekapSummary → recalculateCostSummary (delegasi 2-hop)',
    hop1Import && hop1Call && hop2,
    `hop1-impor=${hop1Import} hop1-panggil=${hop1Call} hop2-engine=${hop2}`
  );
  check(
    'tidak ada lagi tangga tangan (direct * overheadPct)',
    !src.includes('(direct * overheadPct) / 100'),
    'pola lama masih ada'
  );
  check(
    'baris Keuntungan Pelaksana tampil terpisah',
    src.includes('Keuntungan Pelaksana'),
    'label baris profit tidak ditemukan'
  );
}

console.log('B4-REKAP-4 (W1R-15): kontingensi + markup direksi tampil dan menjumlah ke grandTotal');
{
  // Skenario W1R-15: langsung Rp100jt + profit 5% + kontingensi 3% +
  // markup direksi 2% + pajak mati → grand Rp110jt. Sebelumnya kaki
  // tabel hanya A/B/C/D/E sehingga Σ baris tampil Rp105jt ≠ grandTotal.
  const items = [
    {
      amount: 100000000,
      volume: 1,
      unitPrice: 100000000,
      priceStatus: 'PRICE_RESOLVED',
      category: 'Pekerjaan Struktur',
    },
  ] as never;
  const project = {
    overheadPercent: 0,
    profitPercent: 5,
    ppnEnabled: false,
    pphEnabled: false,
    costSummary: { contingencyPercent: 3, directorMarkupPercent: 2 },
  } as never;
  const s = computeRekapSummary(items, project);
  check('biaya langsung 100.000.000', s.directCost === 100000000, `dapat ${s.directCost}`);
  check('profit 5% = 5.000.000', s.profitNominal === 5000000, `dapat ${s.profitNominal}`);
  check('kontingensi 3% = 3.000.000', s.contingencyNominal === 3000000, `dapat ${s.contingencyNominal}`);
  check('markup direksi 2% = 2.000.000', s.markupNominal === 2000000, `dapat ${s.markupNominal}`);
  check(
    'Σ baris tampil (A+B+C+kontingensi+markup) == grandTotal 110.000.000',
    s.directCost + s.overheadNominal + s.profitNominal + s.contingencyNominal + s.markupNominal ===
      s.grandTotal &&
      s.grandTotal === 110000000,
    `Σ=${s.directCost + s.overheadNominal + s.profitNominal + s.contingencyNominal + s.markupNominal} grand=${s.grandTotal}`,
  );
  check(
    'subtotal sebelum pajak == Σ pra-pajak == grandTotal (pajak mati)',
    s.subtotalBeforeTax === 110000000 && s.subtotalBeforeTax === s.grandTotal,
    `subtotal=${s.subtotalBeforeTax} grand=${s.grandTotal}`,
  );
  // Pajak aktif: subtotal tetap Σ pra-pajak, grand = subtotal + PPN.
  const taxed = computeRekapSummary(items, {
    overheadPercent: 0,
    profitPercent: 5,
    ppnEnabled: true,
    ppnPercent: 11,
    pphEnabled: false,
    costSummary: { contingencyPercent: 3, directorMarkupPercent: 2 },
  } as never);
  check(
    'PPN 11% atas subtotal 110jt = 12.100.000, grand 122.100.000',
    taxed.ppnNominal === 12100000 && taxed.grandTotal === 122100000,
    `ppn=${taxed.ppnNominal} grand=${taxed.grandTotal}`,
  );
  check(
    'Σ tampil incl. PPN == grandTotal berpajak',
    taxed.subtotalBeforeTax + taxed.ppnNominal + taxed.pphNominal === taxed.grandTotal,
    `subtotal+ppn=${taxed.subtotalBeforeTax + taxed.ppnNominal} grand=${taxed.grandTotal}`,
  );
}

console.log('B4-REKAP-5 (W1R-15): view merender kontingensi/markup/subtotal; nominal 0 → tanpa baris tambahan');
{
  const here = dirname(fileURLToPath(import.meta.url));
  const desktop = readFileSync(
    join(here, '../components/estimator/EstimatorRekapitulasiView.tsx'),
    'utf8'
  );
  const mobile = readFileSync(join(here, '../components/mobile/MobileRekapRab.tsx'), 'utf8');
  check(
    'desktop destructure contingency/markup/subtotal',
    desktop.includes('contingencyNominal') &&
      desktop.includes('markupNominal') &&
      desktop.includes('subtotalBeforeTax'),
    'field kontingensi/markup tidak dirujuk desktop',
  );
  check(
    'desktop render baris Kontingensi + Markup Direksi + Subtotal sebelum pajak',
    desktop.includes('Kontingensi (') &&
      desktop.includes('Markup Direksi (') &&
      desktop.includes('Subtotal sebelum pajak ('),
    'label baris kontingensi/markup/subtotal tidak ditemukan di desktop',
  );
  check(
    'desktop: baris kontingensi/markup hanya bila nominal > 0',
    desktop.includes('contingencyNominal > 0') && desktop.includes('markupNominal > 0'),
    'guard nominal > 0 tidak ditemukan di desktop',
  );
  check(
    'mobile render kontingensi/markup/subtotal dari summary yang sama',
    mobile.includes('summary.contingencyNominal') &&
      mobile.includes('summary.markupNominal') &&
      mobile.includes('summary.subtotalBeforeTax') &&
      mobile.includes('Kontingensi (') &&
      mobile.includes('Markup Direksi ('),
    'baris kontingensi/markup mobile tidak ditemukan',
  );
  check(
    'mobile: baris kontingensi/markup hanya bila nominal > 0',
    mobile.includes('summary.contingencyNominal > 0') &&
      mobile.includes('summary.markupNominal > 0'),
    'guard nominal > 0 tidak ditemukan di mobile',
  );
  // Nominal 0 + pajak mati: tidak ada baris tambahan — Σ A+B+C == grand
  // dan guard > 0 di atas memastikan baris kontingensi/markup absen.
  const items = [
    {
      amount: 100000000,
      volume: 1,
      unitPrice: 100000000,
      priceStatus: 'PRICE_RESOLVED',
      category: 'Pekerjaan Struktur',
    },
  ] as never;
  const plain = computeRekapSummary(items, {
    overheadPercent: 0,
    profitPercent: 5,
    ppnEnabled: false,
    pphEnabled: false,
    costSummary: { contingencyPercent: 0, directorMarkupPercent: 0 },
  } as never);
  check(
    'kontingensi/markup 0 → nominal 0, Σ A+B+C == grandTotal 105.000.000',
    plain.contingencyNominal === 0 &&
      plain.markupNominal === 0 &&
      plain.directCost + plain.overheadNominal + plain.profitNominal === plain.grandTotal &&
      plain.grandTotal === 105000000,
    `kont=${plain.contingencyNominal} markup=${plain.markupNominal} grand=${plain.grandTotal}`,
  );
}

console.log(`\nbatch4RecapAlignment: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
