/**
 * areaA20261202.test.ts — Pin regresi Audit Area A (Beranda/Dashboard
 * + Proyek + RAB Spreadsheet, 2026-12-02).
 *
 * Defect yang dipin (semua CODE VERIFIED dari pembacaan kode sebelum
 * perbaikan; perilaku lama modul murni dibuktikan melawan salinan
 * snapshot pra-program bila tersedia):
 *  1. Ekspor Excel: formula PPN mengabaikan ppnEnabled (fullCalcOnLoad
 *     memunculkan PPN 11% di berkas), basis O&P penuh (item HSP kena
 *     O&P dua kali), pajak atas subtotal penuh (item termasuk-pajak
 *     kena pajak ganda), kontingensi/markup hilang saat recalc,
 *     formula baris menimpa amount override, SUM seksi kosong invalid.
 *  2. Edit sel sampah ("abc"/kosong) menolkan volume / menghapus harga
 *     diam-diam; edit deskripsi/kategori menimpa amount override sah.
 *  3. Parser impor salah membaca "-1.500.000" dan "1,500,000".
 *  4. Mutasi RAB tidak dibatasi proyek aktif (seleksi basi lintas
 *     proyek bisa menghapus/mengubah item proyek lain); view tidak
 *     me-reset seleksi saat proyek berganti.
 *  5. DraftProjectsView tertinggal migrasi kanonis (draft terarsip
 *     bocor, nilai cache basi, duplikat kehilangan konfigurasi biaya).
 *  6. EstimatorMetrics mengklaim "Tersimpan otomatis" saat error dan
 *     membawa angka demo; ProjectInfoTab menyimpan nama kosong/NaN/
 *     tanggal terbalik; konflik tab lain menimpa data eksternal;
 *     pencarian TopBar melewatkan menu; jangkar tutorial hilang.
 *
 * Jalankan: npx --yes tsx src/test/areaA20261202.test.ts
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseIndonesianNumber,
  computeManualPriceEdit,
  buildRabCellUpdates,
} from '../components/rab/rabCellEdit';
import {
  buildLadderFormulas,
  hspExemptAmount,
  taxableFactor,
  shouldUseLiveItemFormula,
  sectionSumFormula,
  type LadderParams,
} from '../export/exportLadder';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { ExcelImportEngine } from '../engine/excelImportEngine';
import type { RabItem } from '../types';

const __dirname = dirname(fileURLToPath(import.meta.url));
let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function eq(name: string, actual: unknown, expected: unknown) {
  check(name, actual === expected, `actual=${String(actual)} expected=${String(expected)}`);
}

// ---------------------------------------------------------------------------
// 1. Edit sel: ketikan sampah tidak menghancurkan data
// ---------------------------------------------------------------------------
const baseItem = {
  id: 'it-1',
  projectId: 'p1',
  description: 'Pekerjaan beton',
  code: 'B.1',
  ahspCode: 'B.1',
  volume: 12.5,
  unit: 'm3',
  unitPrice: 1_250_000,
  amount: 15_625_000,
  totalPrice: 15_625_000,
  priceStatus: 'PRICE_RESOLVED',
  category: 'Pekerjaan Beton',
  sectionName: 'Pekerjaan Beton',
  volumeSource: 'MANUAL',
} as unknown as RabItem;

eq('volume sampah "abc" mempertahankan volume lama', buildRabCellUpdates(baseItem, 'volume', 'abc').volume, 12.5);
eq('volume kosong mempertahankan volume lama', buildRabCellUpdates(baseItem, 'volume', '').volume, 12.5);
eq('volume "0" eksplisit menolkan', buildRabCellUpdates(baseItem, 'volume', '0').volume, 0);
eq('volume negatif di-clamp 0', buildRabCellUpdates(baseItem, 'volume', '-5').volume, 0);
eq('volume format Indonesia', buildRabCellUpdates(baseItem, 'volume', '1.250,5').volume, 1250.5);

const garbagePrice = buildRabCellUpdates(baseItem, 'unitPrice', 'abc');
eq('harga sampah mempertahankan harga lama', garbagePrice.unitPrice, 1_250_000);
check('harga sampah tidak menimpa priceStatus', garbagePrice.priceStatus === undefined);
eq('harga kosong mengosongkan (null)', buildRabCellUpdates(baseItem, 'unitPrice', '').unitPrice, null);
eq('computeManualPriceEdit sampah mempertahankan harga', computeManualPriceEdit(baseItem as any, 'Rp').unitPrice, 1_250_000);

// Edit non-harga tidak menyentuh amount override
const overrideItem = {
  ...baseItem,
  volume: 3,
  unitPrice: 100_000,
  amount: 299_999, // total komponen AHSP, bukan 300.000
  totalPrice: 299_999,
} as unknown as RabItem;
const descEdit = buildRabCellUpdates(overrideItem, 'description', 'Pekerjaan beton K-250');
check('edit deskripsi tidak menulis amount', descEdit.amount === undefined);
check('edit deskripsi tidak menulis totalPrice', descEdit.totalPrice === undefined);
const catEdit = buildRabCellUpdates(overrideItem, 'category', 'Pekerjaan Struktur');
check('pindah kategori tidak menulis amount', catEdit.amount === undefined);
const volEdit = buildRabCellUpdates(overrideItem, 'volume', '4');
eq('edit volume menghitung ulang amount', volEdit.amount, 400_000);

// Parser angka: pola AS tak-ambigu
eq('parse "1,500,000" = 1500000', parseIndonesianNumber('1,500,000'), 1_500_000);
eq('parse "1,500.50" = 1500.5', parseIndonesianNumber('1,500.50'), 1500.5);
eq('parse "1,500" tetap desimal Indonesia 1.5', parseIndonesianNumber('1,500'), 1.5);
eq('parse "300.000.000" = 300jt', parseIndonesianNumber('300.000.000'), 300_000_000);

// ---------------------------------------------------------------------------
// 2. Bukti perilaku lama dari snapshot pra-program (bila tersedia)
// ---------------------------------------------------------------------------
const snapshotCellEdit = resolve(
  __dirname,
  '../../../snapshots/ezrab-audit-full-2026-12-02/src/components/rab/rabCellEdit.ts'
);
if (existsSync(snapshotCellEdit)) {
  const old = await import(snapshotCellEdit);
  eq(
    'snapshot lama: volume "abc" → 0 (defect)',
    old.buildRabCellUpdates(baseItem, 'volume', 'abc').volume,
    0
  );
  check(
    'snapshot lama: edit deskripsi menulis amount (defect)',
    old.buildRabCellUpdates(overrideItem, 'description', 'x').amount === 300_000
  );
  eq(
    'snapshot lama: harga "abc" → null (defect)',
    old.buildRabCellUpdates(baseItem, 'unitPrice', 'abc').unitPrice,
    null
  );
} else {
  console.log('SKIP bukti snapshot (salinan tidak ditemukan)');
}

// ---------------------------------------------------------------------------
// 3. Tangga ekspor Excel setara mesin kanonis
// ---------------------------------------------------------------------------
/** Evaluator mini untuk tata bahasa formula tangga: ROUND(x,0), + - * /, kurung, ref sel. */
function evalFormula(formula: string, cells: Map<string, number>): number {
  let i = 0;
  const s = formula.replace(/\s/g, '');
  function parseExpr(): number {
    let v = parseTerm();
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++];
      const rhs = parseTerm();
      v = op === '+' ? v + rhs : v - rhs;
    }
    return v;
  }
  function parseTerm(): number {
    let v = parseFactor();
    while (s[i] === '*' || s[i] === '/') {
      const op = s[i++];
      const rhs = parseFactor();
      v = op === '*' ? v * rhs : v / rhs;
    }
    return v;
  }
  function parseFactor(): number {
    if (s[i] === '(') {
      i++;
      const v = parseExpr();
      i++; // ')'
      return v;
    }
    if (s.startsWith('ROUND(', i)) {
      i += 6;
      const v = parseExpr();
      i++; // ','
      parseExpr(); // digit
      i++; // ')'
      return Math.round(v);
    }
    const numMatch = /^[0-9]*\.?[0-9]+/.exec(s.slice(i));
    if (numMatch) {
      i += numMatch[0].length;
      return parseFloat(numMatch[0]);
    }
    const cellMatch = /^[A-Z]+\d+/.exec(s.slice(i));
    if (cellMatch) {
      i += cellMatch[0].length;
      return cells.get(cellMatch[0]) ?? 0;
    }
    throw new Error(`token tak dikenal pada "${s.slice(i)}"`);
  }
  return parseExpr();
}

function mkItem(partial: Partial<RabItem>): RabItem {
  return {
    id: Math.random().toString(36).slice(2),
    projectId: 'p1',
    volume: 1,
    unitPrice: 0,
    amount: 0,
    priceStatus: 'PRICE_RESOLVED',
    ...partial,
  } as RabItem;
}

function ladderScenario(
  name: string,
  items: RabItem[],
  config: Record<string, unknown>
) {
  const engine = UnifiedProjectEngine.recalculateCostSummary(items, config as any);
  const hasCont = (engine.contingencyPercent ?? 0) > 0;
  const hasMarkup = (engine.directorMarkupPercent ?? 0) > 0;
  const rows = { direct: 10, overhead: 11, profit: 12 };
  const contRow = hasCont ? 13 : null;
  const markupRow = hasMarkup ? (contRow ?? 12) + 1 : null;
  const subtotalRow = (markupRow ?? contRow ?? 12) + 1;
  const params: LadderParams = {
    column: 'G',
    directRow: rows.direct,
    overheadRow: rows.overhead,
    profitRow: rows.profit,
    contingencyRow: contRow,
    markupRow,
    subtotalRow,
    ppnRow: subtotalRow + 1,
    pphRow: subtotalRow + 2,
    grandRow: subtotalRow + 3,
    directFormula: String(engine.directCost),
    hspExempt: hspExemptAmount(items as any[]),
    overheadPercent: engine.overheadPercent,
    profitPercent: engine.profitPercent,
    contingencyPercent: engine.contingencyPercent,
    directorMarkupPercent: engine.directorMarkupPercent,
    ppnEnabled: engine.ppnEnabled === true,
    taxPercent: engine.taxPercent,
    ppnFactor: taxableFactor(items as any[], 'taxIncludedPpn'),
    pphEnabled: engine.pphEnabled === true,
    pphPercent: engine.pphPercent ?? 0,
    pphFactor: taxableFactor(items as any[], 'taxIncludedPph'),
  };
  const f = buildLadderFormulas(params);
  const cells = new Map<string, number>();
  const put = (row: number, formula: string) =>
    cells.set(`G${row}`, evalFormula(formula, cells));
  put(rows.direct, f.direct);
  put(rows.overhead, f.overhead);
  put(rows.profit, f.profit);
  if (contRow != null && f.contingency) put(contRow, f.contingency);
  if (markupRow != null && f.markup) put(markupRow, f.markup);
  put(subtotalRow, f.subtotal);
  put(subtotalRow + 1, f.ppn);
  put(subtotalRow + 2, f.pph);
  put(subtotalRow + 3, f.grand);

  eq(`${name}: overhead formula = mesin`, cells.get(`G${rows.overhead}`), engine.overheadAmount);
  eq(`${name}: subtotal formula = mesin`, cells.get(`G${subtotalRow}`), engine.subtotalBeforeTax);
  eq(`${name}: PPN formula = mesin`, cells.get(`G${subtotalRow + 1}`), engine.taxAmount);
  eq(`${name}: PPh formula = mesin`, cells.get(`G${subtotalRow + 2}`), engine.pphAmount ?? 0);
  eq(`${name}: grand total formula = mesin`, cells.get(`G${subtotalRow + 3}`), engine.grandTotal);
  return { engine, f };
}

const itemsBasic = [
  mkItem({ amount: 100_000_000, unitPrice: 100_000_000 }),
  mkItem({ amount: 50_000_000, unitPrice: 50_000_000 }),
];
const s1 = ladderScenario('PPN nonaktif (default)', itemsBasic, {
  overheadPercent: 10,
  profitPercent: 5,
});
eq('PPN nonaktif: formula PPN literal 0', s1.f.ppn, '0');
check('PPN nonaktif: mesin taxAmount 0', s1.engine.taxAmount === 0);

ladderScenario(
  'PPN aktif + item termasuk PPN',
  [
    mkItem({ amount: 100_000_000, unitPrice: 100_000_000 }),
    mkItem({ amount: 55_500_000, unitPrice: 55_500_000, taxIncludedPpn: true } as any),
  ],
  { overheadPercent: 10, profitPercent: 5, ppnEnabled: true, taxPercent: 11 }
);

ladderScenario(
  'item HSP + overhead/profit',
  [
    mkItem({ amount: 80_000_000, unitPrice: 80_000_000 }),
    mkItem({ amount: 20_000_000, unitPrice: 20_000_000, priceCostBasis: 'HSP' } as any),
  ],
  { overheadPercent: 10, profitPercent: 5, ppnEnabled: true, taxPercent: 11 }
);

ladderScenario('kontingensi + markup direksi', itemsBasic, {
  overheadPercent: 10,
  profitPercent: 5,
  contingencyPercent: 3,
  directorMarkupPercent: 2,
  ppnEnabled: true,
  taxPercent: 11,
});

ladderScenario(
  'PPh aktif + item termasuk PPh',
  [
    mkItem({ amount: 100_000_000, unitPrice: 100_000_000 }),
    mkItem({ amount: 40_000_000, unitPrice: 40_000_000, taxIncludedPph: true } as any),
  ],
  { overheadPercent: 0, profitPercent: 0, pphEnabled: true, pphPercent: 2 }
);

check('formula live hanya untuk amount = ROUND(vol×harga)', shouldUseLiveItemFormula(overrideItem as any) === false);
check('formula live untuk amount persis', shouldUseLiveItemFormula(baseItem as any) === true);
check(
  'formula live ditolak untuk amount negatif',
  shouldUseLiveItemFormula({ ...baseItem, amount: -100 } as any) === false
);
eq('SUM seksi kosong = 0', sectionSumFormula(5, 4), '0');
eq('SUM seksi normal', sectionSumFormula(5, 7), 'SUM(G5:G7)');

// ---------------------------------------------------------------------------
// 4. Parser impor
// ---------------------------------------------------------------------------
eq('impor "-1.500.000" = -1500000', ExcelImportEngine.parseNumericOrNull('-1.500.000'), -1_500_000);
eq('impor "1,500,000" = 1500000', ExcelImportEngine.parseNumericOrNull('1,500,000'), 1_500_000);
eq('impor "1.500.000,50" = 1500000.5', ExcelImportEngine.parseNumericOrNull('1.500.000,50'), 1_500_000.5);
eq('impor "12,5" = 12.5', ExcelImportEngine.parseNumericOrNull('12,5'), 12.5);
eq('impor "Rp 1.250.000" = 1250000', ExcelImportEngine.parseNumericOrNull('Rp 1.250.000'), 1_250_000);
eq('impor "abc" = null', ExcelImportEngine.parseNumericOrNull('abc'), null);

// ---------------------------------------------------------------------------
// 5. Pin sumber: perbaikan React/store yang tidak bisa diimpor polos
// ---------------------------------------------------------------------------
const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

const ctx = read('../context/ProjectContext.tsx');
check('ProjectContext: hapus massal dibatasi proyek aktif', ctx.includes('item.projectId === currentProjectId && idSet.has(item.id)'));
check('ProjectContext: updateRabItemFull dibatasi proyek aktif', ctx.includes('item.id === rabItemId && item.projectId === currentProjectId'));
check('ProjectContext: amount hanya dihitung ulang saat vol/harga berubah', ctx.includes('priceOrVolumeTouched'));
check('ProjectContext: deleteProject membersihkan estimateVersions', ctx.includes('setEstimateVersions((prev) => prev.filter((v) => v.projectId !== id))'));
check('ProjectContext: prepareExternalReload menekan flush', ctx.includes('suppressFlushRef.current = true'));
// W1R-14 (rekonsiliasi 2026-12-02): total baseline virtual disamakan ke
// canonicalDirectCost — satu definisi dengan baseline persisten engine.
// Maksud pin Area A (amount basi UNRESOLVED tidak masuk baseline) tetap
// ditegakkan canonicalDirectCost (UNRESOLVED → 0).
check('ProjectContext: baseline via canonicalDirectCost', ctx.includes('const total = canonicalDirectCost(projectRabItems);'));

const rabView = read('../components/rab/RabEstimasiView.tsx');
check('RabEstimasiView: reset seleksi saat proyek berganti', rabView.includes('prevProjectIdRef'));
check('RabEstimasiView: validasi via gerbang ekspor', rabView.includes('exportItemAmount(i as any) == null'));
check('RabEstimasiView: tutup semua kelompok dari groupedWbsCategories', rabView.includes('groupedWbsCategories.forEach'));
check('RabEstimasiView: toast edit jujur', rabView.includes('Tidak ada perubahan pada sel'));

const metrics = read('../components/estimator/EstimatorMetrics.tsx');
check('EstimatorMetrics: tanpa fallback volume demo', !metrics.includes("'15.431,70'") && !metrics.includes('|| \'15.431'));
check('EstimatorMetrics: status simpan jujur', metrics.includes('Gagal menyimpan'));
check('EstimatorMetrics: default selesai bukan 7', !metrics.includes('completedItemsCount = 7'));

const draft = read('../components/projects/DraftProjectsView.tsx');
check('Draft: kunci status kanonis', draft.includes("getProjectStatusKey(p) === 'draft'"));
check('Draft: nilai kanonis', draft.includes('canonicalRabValue(rabValues, proj)'));
check('Draft: duplikat menyalin konfigurasi pajak', draft.includes('ppnEnabled: proj.ppnEnabled'));

const delModal = read('../components/projects/DeleteProjectModal.tsx');
check('DeleteModal: unduh via Blob', delModal.includes('URL.createObjectURL'));
check('DeleteModal: kegagalan unduhan terlihat', delModal.includes('downloadError'));

const infoTab = read('../components/estimator/ProjectInfoTab.tsx');
check('ProjectInfoTab: nama kosong ditolak', infoTab.includes('Nama proyek wajib diisi'));
check('ProjectInfoTab: angka format Indonesia', infoTab.includes('parseIndonesianNumber(raw)'));

const settings = read('../components/estimator/EstimatorSettingsView.tsx');
check('Pengaturan Estimasi: input profit ada', settings.includes('profitPercent: nextProfit'));

const topbar = read('../components/navigation/TopBar.tsx');
check('TopBar: indeks memuat jadwal/manajemen', topbar.includes("'manajemen-proyek'"));
check('TopBar: indeks memuat kurva S', topbar.includes("'rab-kurva-s'"));
check('TopBar: label Production dihapus', !topbar.includes('v2.0.0 (Production)'));

const registry = read('../components/onboarding/tutorials/tutorialRegistry.ts');
check('Tutorial: target dokumenai-main yang hilang sudah diganti', !registry.includes('[data-tutorial="dokumenai-main"]'));
check('Tutorial: menu dokumen yang benar', registry.includes('[data-tour="menu-dokumen-ai"]'));
const qtoView = read('../components/qto/QtoCalculatorView.tsx');
check('QTO: jangkar qto-calc ada', qtoView.includes('data-tutorial="qto-calc"'));

const saveIndicator = read('../components/storage/SaveStatusIndicator.tsx');
check('SaveStatusIndicator: reload eksternal menekan flush dulu', saveIndicator.includes('prepareExternalReload();'));

const excel = read('../export/excelExportEngine.ts');
check('Excel: tangga via buildLadderFormulas', excel.includes('buildLadderFormulas'));
check('Excel: formula PPN lama hilang', !excel.includes('E${rStart + 3}*${taxPercent / 100}'));
check('Excel: koordinat seksi tanpa Math.max(...,1)', !excel.includes('Math.max(sec.items.length, 1)'));

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
