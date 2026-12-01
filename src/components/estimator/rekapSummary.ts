/**
 * rekapSummary — perhitungan Rekapitulasi RAB sebagai fungsi murni.
 *
 * Diekstrak VERBATIM dari useMemo EstimatorRekapitulasiView (mengikuti pola
 * mobileV3Utils: fungsi murni dipindah ke modul sendiri agar bisa dipakai
 * ulang presentasi lain — di sini presentasi native mobile MobileRekapRab)
 * TANPA mengubah satu pun rumus/aturan: pengelompokan per sectionName ||
 * category, tangga uang dari mesin kanonis recalculateCostSummary, dan
 * resolusi konfigurasi proyek yang sama persis.
 */
import type { Project, RabItem } from "../../types";
import { recalculateCostSummary } from "../../engine/unifiedProjectEngine";
import { canonicalItemAmount, resolveProjectCostConfig } from "../../engine/projectCostConfig";

export interface RekapCategoryRow {
  no: number;
  name: string;
  total: number;
  count: number;
  weight: number;
}

export interface RekapSummary {
  categoryList: RekapCategoryRow[];
  directCost: number;
  overheadNominal: number;
  profitNominal: number;
  profitPct: number;
  /** W3 Laporan: kontingensi & markup direksi ikut tangga kanonis —
   *  sebelumnya tidak diekspos sehingga baris tangga di view tidak
   *  pernah menjumlah ke grandTotal untuk proyek berkontingensi. */
  contingencyNominal: number;
  contingencyPct: number;
  markupNominal: number;
  markupPct: number;
  subtotalBeforeTax: number;
  ppnNominal: number;
  pphNominal: number;
  grandTotal: number;
  overheadPct: number;
  ppnPct: number;
  pphPct: number;
  ppnEnabled: boolean;
  pphEnabled: boolean;
  ppnExcludedCount: number;
  pphExcludedCount: number;
  unresolvedCount: number;
}

export function computeRekapSummary(items: RabItem[], currentProject: Project | null): RekapSummary {
  const map = new Map<string, { name: string; total: number; count: number }>();
  let ppnExcluded = 0;
  let pphExcluded = 0;

  items.forEach((item) => {
    // F1a: kunci pengelompokan sama dengan spreadsheet (sectionName || category).
    const cat = item.sectionName || item.category || "Pekerjaan Persiapan & Umum";
    // W3 Laporan (2026-12-01): jumlah kategori memakai aturan kanonis
    // yang sama dengan directCost mesin (canonicalItemAmount:
    // UNRESOLVED dikecualikan, amount tersimpan menang, tanpa amount →
    // volume × harga, negatif → 0). Rumus lama
    // `item.amount || volume*unitPrice` menghitung amount negatif dan
    // total basi item UNRESOLVED, sehingga Σ baris kategori ≠ baris
    // Biaya Langsung di tabel yang sama (probe W3: kategori Rp15 jt
    // vs directCost Rp10 jt).
    const amt = canonicalItemAmount(item);
    if ((item as any)?.taxIncludedPpn === true) ppnExcluded += 1;
    if ((item as any)?.taxIncludedPph === true) pphExcluded += 1;

    const existing = map.get(cat);
    if (existing) {
      existing.total += amt;
      existing.count += 1;
    } else {
      map.set(cat, { name: cat, total: amt, count: 1 });
    }
  });

  // Batch 4 (P0 — total Rekapitulasi menyimpang dari semua permukaan lain):
  // tangga uang diambil dari mesin kanonis yang sama dengan kartu proyek,
  // Laporan, ekspor, dan konteks AI (recalculateCostSummary). View ini
  // sebelumnya menghitung tangga sendiri dan TIDAK PERNAH membaca
  // profitPercent, sehingga totalnya lebih kecil dari total kanonis untuk
  // proyek yang sama (terverifikasi pada proyek demo premium:
  // Rp1.040.339.744 di sini vs Rp1.089.879.733 kanonis).
  // Batch C (D-77): resolusi konfigurasi memakai SATU resolver kanonis
  // (field proyek → costSummary → default mesin) — aturan yang sama persis
  // dengan inline lama di sini, kini dibagi dengan kartu Info Proyek,
  // Settings, skenario, dan rekonsiliasi agar tidak bisa drift lagi.
  const config = resolveProjectCostConfig(currentProject);
  const ppnEnabled = config.ppnEnabled;
  const pphEnabled = config.pphEnabled;
  // W3 Laporan: mesin membaca `amount` tersimpan saja; item berharga
  // tanpa amount (volume × harga tersedia) sebelumnya hilang dari
  // directCost mesin padahal terhitung di kategori/BOQ/ekspor.
  // Normalisasi amount ke jumlah kanonis sebelum masuk mesin membuat
  // directCost mesin = Σ kategori = total laporan/ekspor (definisi
  // P3B: biaya langsung = Σ volume × harga item berharga, amount
  // tersimpan menang). Item UNRESOLVED tetap dikecualikan mesin via
  // priceStatus.
  const normalizedItems = items.map((item) => ({
    ...item,
    amount: canonicalItemAmount(item),
  }));
  const summary = recalculateCostSummary(normalizedItems as never, config as never);

  // Bobot kategori terhadap directCost kanonis mesin (bukan jumlah
  // lokal terpisah) agar Σ bobot = 100% tepat pada total yang sama.
  const categories = Array.from(map.values()).map((c, idx) => ({
    no: idx + 1,
    name: c.name,
    total: c.total,
    count: c.count,
    weight: summary.directCost > 0 ? (c.total / summary.directCost) * 100 : 0,
  }));

  return {
    categoryList: categories,
    directCost: summary.directCost,
    overheadNominal: summary.overheadAmount,
    profitNominal: summary.profitAmount,
    profitPct: summary.profitPercent,
    contingencyNominal: summary.contingencyAmount ?? 0,
    contingencyPct: summary.contingencyPercent ?? 0,
    markupNominal: summary.directorMarkupTotal ?? 0,
    markupPct: summary.directorMarkupPercent ?? 0,
    subtotalBeforeTax: summary.subtotalBeforeTax,
    ppnNominal: summary.taxAmount,
    pphNominal: summary.pphAmount ?? 0,
    grandTotal: summary.grandTotal,
    overheadPct: summary.overheadPercent,
    ppnPct: summary.taxPercent,
    pphPct: summary.pphPercent ?? 0,
    ppnEnabled,
    pphEnabled,
    ppnExcludedCount: ppnExcluded,
    pphExcludedCount: pphExcluded,
    unresolvedCount: summary.unresolvedItems ?? 0,
  };
}
