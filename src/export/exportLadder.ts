/**
 * exportLadder — formula tangga biaya ekspor Excel yang SETARA dengan
 * mesin kanonis (UnifiedProjectEngine.recalculateCostSummary).
 *
 * Audit Area A (2026-12-02): formula lama di excelExportEngine tidak
 * setara mesin —
 *  - PPN selalu `subtotal × taxPercent` padahal taxPercent default 11
 *    walau PPN nonaktif (taxAmount mesin = 0). Workbook memakai
 *    fullCalcOnLoad, jadi Excel menghitung ulang saat dibuka dan PPN
 *    11% "muncul" — grand total berkas ≠ aplikasi.
 *  - Overhead/profit memakai directCost penuh; mesin mengecualikan
 *    item ber-basis HSP (§17.1) dari basis O&P.
 *  - Kontingensi & markup direksi tidak punya baris; formula subtotal
 *    menghilangkannya saat recalc.
 *  - Pajak menagih subtotal penuh; mesin mengalokasikan proporsional
 *    mengecualikan item yang harganya sudah termasuk pajak itu.
 *  - Tanpa ROUND per komponen (mesin membulatkan tiap komponen).
 *
 * Helper murni ini membangun formula yang mereproduksi aritmetika
 * mesin persis pada data ekspor. Faktor pajak proporsional dan jumlah
 * pengecualian HSP diturunkan dari item yang sama dengan yang ditulis
 * ke sheet (amount kanonis via priceIntegrity).
 */

import { exportItemAmount, isExportPriceValid } from './priceIntegrity';

export interface LadderItemLike {
  volume?: number | null;
  unitPrice?: number | null;
  amount?: number | null;
  totalPrice?: number | null;
  priceStatus?: string | null;
  priceCostBasis?: string | null;
  taxIncludedPpn?: boolean;
  taxIncludedPph?: boolean;
}

/** Jumlah amount kanonis item ber-basis HSP (dikecualikan dari basis O&P). */
export function hspExemptAmount(items: LadderItemLike[]): number {
  return items.reduce((acc, it) => {
    if (it?.priceCostBasis !== 'HSP') return acc;
    return acc + (exportItemAmount(it as any) ?? 0);
  }, 0);
}

/**
 * Faktor basis kena pajak proporsional mesin:
 * direct kena pajak / direct total (item berharga saja).
 * 1 bila tidak ada item termasuk-pajak; 0 bila direct 0.
 */
export function taxableFactor(
  items: LadderItemLike[],
  flag: 'taxIncludedPpn' | 'taxIncludedPph'
): number {
  let direct = 0;
  let taxable = 0;
  for (const it of items) {
    const amt = exportItemAmount(it as any);
    if (amt == null) continue;
    direct += amt;
    if ((it as any)?.[flag] !== true) taxable += amt;
  }
  if (direct <= 0) return 0;
  return taxable / direct;
}

/**
 * Formula live baris item hanya aman bila amount tersimpan memang
 * sama dengan ROUND(volume × harga): amount override sah (total
 * komponen AHSP) atau negatif tidak boleh ditimpa formula saat Excel
 * menghitung ulang.
 */
export function shouldUseLiveItemFormula(item: LadderItemLike): boolean {
  if (!isExportPriceValid(item as any)) return false;
  const amt = exportItemAmount(item as any);
  if (amt == null || amt < 0) return false;
  const vol = Number(item.volume);
  const price = Number(item.unitPrice);
  if (!Number.isFinite(vol) || !Number.isFinite(price)) return false;
  return Math.round(vol * price) === amt;
}

/** Formula SUM rentang baris seksi; seksi kosong → '0' (bukan SUM(Gx:Gx-1)). */
export function sectionSumFormula(
  firstRow: number,
  lastRow: number,
  column = 'G'
): string {
  if (lastRow < firstRow) return '0';
  return `SUM(${column}${firstRow}:${column}${lastRow})`;
}

export interface LadderParams {
  /** Kolom nilai tangga ('E' rekap, 'G' detail). */
  column: string;
  directRow: number;
  overheadRow: number;
  profitRow: number;
  contingencyRow: number | null;
  markupRow: number | null;
  subtotalRow: number;
  ppnRow: number;
  pphRow: number;
  grandRow: number;
  /** Formula sel direct (SUM subtotal seksi). */
  directFormula: string;
  hspExempt: number;
  overheadPercent: number;
  profitPercent: number;
  contingencyPercent: number;
  directorMarkupPercent: number;
  ppnEnabled: boolean;
  taxPercent: number;
  ppnFactor: number;
  pphEnabled: boolean;
  pphPercent: number;
  pphFactor: number;
}

export interface LadderFormulas {
  direct: string;
  overhead: string;
  profit: string;
  contingency: string | null;
  markup: string | null;
  subtotal: string;
  ppn: string;
  pph: string;
  grand: string;
}

const num = (n: number): string => {
  // Literal numerik Excel: desimal titik, tanpa notasi ilmiah untuk
  // nilai persen/faktor yang dipakai di sini.
  const v = Number.isFinite(n) ? n : 0;
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(10)));
};

/**
 * Bangun formula tangga setara mesin:
 *  overhead/profit = ROUND((direct − hspExempt) × pct, 0)
 *  kontingensi/markup = ROUND(direct × pct, 0)
 *  subtotal = direct + overhead + profit + kontingensi + markup
 *  PPN/PPh = aktif ? ROUND(subtotal × faktor × pct, 0) : 0
 *  grand = subtotal + PPN + PPh
 */
export function buildLadderFormulas(p: LadderParams): LadderFormulas {
  const c = p.column;
  const directCell = `${c}${p.directRow}`;
  const subtotalCell = `${c}${p.subtotalRow}`;
  const ohBase =
    p.hspExempt > 0 ? `(${directCell}-${num(p.hspExempt)})` : directCell;

  const contingency =
    p.contingencyRow != null
      ? `ROUND(${directCell}*${num(p.contingencyPercent / 100)},0)`
      : null;
  const markup =
    p.markupRow != null
      ? `ROUND(${directCell}*${num(p.directorMarkupPercent / 100)},0)`
      : null;

  const subtotalParts = [
    directCell,
    `${c}${p.overheadRow}`,
    `${c}${p.profitRow}`,
    ...(p.contingencyRow != null ? [`${c}${p.contingencyRow}`] : []),
    ...(p.markupRow != null ? [`${c}${p.markupRow}`] : []),
  ];

  return {
    direct: p.directFormula,
    overhead: `ROUND(${ohBase}*${num(p.overheadPercent / 100)},0)`,
    profit: `ROUND(${ohBase}*${num(p.profitPercent / 100)},0)`,
    contingency,
    markup,
    subtotal: subtotalParts.join('+'),
    ppn: p.ppnEnabled
      ? `ROUND(${subtotalCell}*${num(p.ppnFactor)}*${num(p.taxPercent / 100)},0)`
      : '0',
    pph: p.pphEnabled
      ? `ROUND(${subtotalCell}*${num(p.pphFactor)}*${num(p.pphPercent / 100)},0)`
      : '0',
    grand: `${subtotalCell}+${c}${p.ppnRow}+${c}${p.pphRow}`,
  };
}
