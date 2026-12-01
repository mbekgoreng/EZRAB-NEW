import {
  Project,
  RabItem,
  RABSection,
  RABItem,
  QTOItem,
  QTOItemRABMapping,
  ScheduleTask,
  KurvaSDataPoint,
  ProjectCostSummary,
  ProjectPriceOverride,
  ProjectVersionSnapshot,
} from '../types';
import { SafeDecimalEngine } from './safeDecimalEngine';
import { loadVersioned } from './storage/hardenedStorage';
import { exportItemAmount } from '../export/priceIntegrity';
import { canonicalItemAmount, resolveProjectCostConfig } from './projectCostConfig';

/**
 * Basis biaya harga satuan item — SATU-SATUNYA penentu pengecualian O&P
 * (§17.1 opsi b, grant gelombang 2 2026-11-13).
 *
 * - 'HSP': harga SUDAH Harga Satuan Pekerjaan / DHSP, yaitu Biaya Langsung
 *   + overhead & profit ±10% dari SE DJBK No. 47/SE/Dk/2026 (mis. Galvalum
 *   3.1.3.8 Rp135.600; makadam F.46 Rp1.723.874,06). O&P rekap TIDAK boleh
 *   dikenakan lagi — itu markup ganda.
 * - 'DIRECT_COST': harga adalah Biaya Langsung D = A+B+C (mis. 3.1.3.8
 *   Rp123.274 lewat gerbang kanonis DED). O&P rekap TETAP berlaku.
 *
 * Field ini ADITIF dan opsional (`priceCostBasis?` pada `RabItem`,
 * `src/types/index.ts`) — ditandai di produsen (gerbang resmi template
 * 'HSP'; DED/QTO/chat add_item/demo-gen 'DIRECT_COST') dan diteruskan
 * `rabItemFactory` + `buildPushPayload` + `normalizeSections`.
 * Penanda ini BERBEDA dari `priceBasis` rantai spek
 * (`ItemPriceBasis`: AHSP_RESMI/DATABASE/dst. — label ketertelusuran,
 * bukan basis biaya), karena itu namanya dibedakan.
 */
export type RabPriceCostBasis = 'HSP' | 'DIRECT_COST';

/** Medan minimal yang dibaca predikat basis. */
export interface PriceCostBasisLike {
  priceCostBasis?: RabPriceCostBasis;
}

/**
 * Apakah harga item ini SUDAH mengandung overhead & profit (basis HSP/DHSP)?
 *
 * DISTINGSI KRITIS (§17.1): pengecualian dikunci pada BASIS HARGA, BUKAN
 * pada kode AHSP semata — `priceSourceKind === 'OFFICIAL_AHSP'` saja TIDAK
 * cukup, karena lima jalur berbeda menempelkan kind itu dengan basis yang
 * berbeda (survei produsen 2026-11-13):
 *
 *   jalur template (hspPrice)      → HSP,    label 'Harga Resmi AHSP 2026'
 *   jalur DED (comp.unitPrice)     → DIRECT, label 'AHSP Kanonis (SE 47/2026)'
 *   Premium Demo (gerbang DED)     → DIRECT, label 'AHSP 2026 — SE DJBK…'
 *   QTO (komposisi)                → DIRECT, label 'RESMI AHSP'
 *   chat add_item (priced.unitPrice) → DIRECT, tanpa label
 *
 * Aturan (fail-closed ke arah MENAGIH O&P — item tanpa penanda 'HSP'
 * yang eksplisit tetap kena O&P, tidak pernah dibebaskan diam-diam):
 *   1. `priceCostBasis === 'DIRECT_COST'` → false.
 *   2. `priceCostBasis === 'HSP'` → true.
 *   3. Tanpa penanda → false. Label/kind TIDAK PERNAH menjadi bukti
 *      basis: jembatan transisional kind+label (Blok A) DIHAPUS setelah
 *      semua produsen menandai `priceCostBasis` secara eksplisit
 *      (Gelombang 2 threading 2026-11-13) — label 'Harga Resmi AHSP
 *      2026' tanpa penanda 'HSP' tidak lagi membebaskan apa pun.
 */
export function isHspPricedItem(item: PriceCostBasisLike | null | undefined): boolean {
  if (!item) return false;
  if (item.priceCostBasis === 'DIRECT_COST') return false;
  if (item.priceCostBasis === 'HSP') return true;
  return false;
}

/**
 * W7 FU3 (2026-11-24) — jumlah tersimpan yang sah untuk penjumlahan biaya.
 *
 * Amount tersimpan negatif/non-finite (mis. dari edit spreadsheet
 * langsung) TIDAK BOLEH mengurangi directCost: ia berkontribusi 0.
 * Nilai 0/undefined/null juga 0 (sama seperti pola `|| 0` sebelumnya).
 * Nilai sumber item TIDAK PERNAH diubah — yang digerbangi hanya
 * penjumlahan di sini.
 *
 * Kontrak P3B TIDAK tersentuh: `totalsFromItems` (pratinjau draft)
 * tidak pernah membaca amount tersimpan — ia menghitung ulang
 * volume × unitPrice — dan record factory selalu
 * amount == volume × unitPrice ≥ 0, sehingga pin
 * estimatedTotal == directCost tetap berlaku persis di domainnya
 * (lihat src/test/p3bCanonicalCalculation.test.ts). Amount negatif
 * hanya bisa datang dari jalur tulis non-factory (edit spreadsheet),
 * di luar jangkauan pin itu.
 */
function validAmountForTotal(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export class UnifiedProjectEngine {
  /**
   * Recalculates Project Cost Summary from a list of RAB items.
   *
   * MESIN KANONIS (P3B, 2026-11-13): tangga uang SATU-SATUNYA yang sah untuk
   * total proyek — dipakai ProjectContext untuk SEMUA tulis, Rekapitulasi
   * (lewat computeRekapSummary), Laporan, ekspor, dan konteks AI. Kaki
   * `directCost`-nya dipin SETARA PERSIS dengan `estimatedTotal` pratinjau
   * draft (`computeTotals`, universalRab.ts) pada item yang sama — lihat
   * `src/test/p3bCanonicalCalculation.test.ts`. Mesin parametrik rumah
   * (parametricVolumeEngine) adalah jalur TERPISAH dengan tangga sendiri
   * (O&P 5/5 + pajak 11% selalu) — penyatuan kedua tangga butuh keputusan
   * owner (temuan terbuka P3B-O3); jangan samakan default di sini.
   */
  static recalculateCostSummary(
    items: RabItem[],
    currentSummary?: Partial<ProjectCostSummary>
  ): ProjectCostSummary {
    // Phase 2 hardening: items whose price is unresolved must NOT silently
    // enter totals as Rp0. They are excluded from directCost and counted
    // separately. Legacy items without priceStatus are treated as resolved
    // (backward compatible).
    const unresolved = items.filter((itm) => itm.priceStatus === 'PRICE_UNRESOLVED');
    const pricedItems = items.filter((itm) => itm.priceStatus !== 'PRICE_UNRESOLVED');
    // W7 FU3 + W1R-10 (2026-12-01): jumlah kanonis per item —
    // amount negatif/non-finite berkontribusi 0, dan item berharga
    // legacy tanpa amount tersimpan diturunkan dari volume × harga
    // (sebelumnya engine mengabaikannya sehingga writer totalRab/kartu
    // menyimpang dari Rekap yang menormalisasi). Item terpelihara
    // (amount = volume × harga) tidak berubah.
    const directCost = pricedItems.reduce((acc, itm) => acc + canonicalItemAmount(itm), 0);
    /* Fallback overhead/profit 0% (keputusan owner 2026-11-08,
     * menggantikan fallback 10%/5% dari 2026-10-27):
     * berlaku bila pemanggil tidak memberi persen SAMA SEKALI
     * (undefined/null). Nilai eksplisit — termasuk 0% dan 10/5 yang
     * memang disetel — dipertahankan karena ?? tidak mengubah nilai
     * yang ada. Nilai ini BUKAN konfigurasi tersimpan:
     * pemanggil jalur proyek (ProjectContext) selalu memberi nilai dari
     * field proyek bila ada, sehingga fallback ini hanya menyentuh
     * proyek yang memang belum dikonfigurasi. */
    // W1R-13: persen digating finite + clamp ≥ 0 — `?? 0` lama tidak
    // menangkap NaN sehingga persen NaN menghasilkan grandTotal NaN.
    const pctGate = (v: unknown, dflt: number): number => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt;
      return n > 0 ? n : 0;
    };
    const overheadPercent = pctGate(currentSummary?.overheadPercent, 0);
    const profitPercent = pctGate(currentSummary?.profitPercent, 0);
    const taxPercent = pctGate(currentSummary?.taxPercent, 11);
    const contingencyPercent = pctGate(currentSummary?.contingencyPercent, 0);
    const directorMarkupPercent = pctGate(currentSummary?.directorMarkupPercent, 0);

    /* PENGECUALIAN O&P §17.1 opsi (b): item ber-basis HSP/DHSP (harganya
     * SUDAH mengandung overhead & profit ±10% dari SE DJBK 47/2026)
     * dikeluarkan dari BASIS overhead & profit rekap — bukan dari
     * directCost (nilai item tetap masuk total apa adanya). Basis O&P
     * = directCost − jumlah item HSP. Kontingensi & markup direksi
     * BUKAN O&P sehingga tetap memakai directCost penuh; PPN/PPh tetap
     * memakai subtotal (harga HSP mengandung O&P, bukan pajak). Proyek
     * 0%/0% tidak berubah (basis apa pun × 0% = 0); proyek O&P
     * terkonfigurasi berhenti menagih O&P dua kali atas item DHSP. */
    const hspExemptDirect = pricedItems.reduce(
      (acc, itm) => acc + (isHspPricedItem(itm as unknown as PriceCostBasisLike) ? canonicalItemAmount(itm) : 0),
      0
    );
    const overheadProfitBase = directCost - hspExemptDirect;
    const overheadAmount = Math.round(overheadProfitBase * (overheadPercent / 100));
    const profitAmount = Math.round(overheadProfitBase * (profitPercent / 100));
    const contingencyAmount = Math.round(directCost * (contingencyPercent / 100));
    const directorMarkupTotal = Math.round(directCost * (directorMarkupPercent / 100));

    const subtotalBeforeTax =
      directCost + overheadAmount + profitAmount + contingencyAmount + directorMarkupTotal;

    /* KEBIJAKAN PAJAK OPT-IN (owner 2026-10-27, selaras dengan Rekapitulasi):
     * - PPN/PPh hanya dihitung bila flag-nya === true; default MATI.
     *   Persentase diambil dari proyek (taxPercent untuk PPN, pphPercent
     *   untuk PPh — PPh tidak punya default karangan, default 0).
     * - Basis pajak mengikuti Rekapitulasi: item yang sudah termasuk pajak
     *   itu (taxIncludedPpn / taxIncludedPph, dari input manual) TIDAK
     *   kena pajak itu lagi. Karena mesin ini punya komponen pra-pajak
     *   lebih banyak dari Rekap (profit, kontingensi, markup), tiap
     *   komponen dialokasikan proporsional ke basis kena pajak
     *   (faktor = direct kena pajak / direct total). Bila komponen
     *   tambahan itu 0, rumusnya persis sama dengan Rekapitulasi.
     * - Nilai sumber item TIDAK PERNAH diubah; yang berubah hanya pajak
     *   yang ditambahkan di atas subtotal. */
    const ppnEnabled = currentSummary?.ppnEnabled === true;
    const pphEnabled = currentSummary?.pphEnabled === true;
    const pphPercent = pctGate(currentSummary?.pphPercent, 0);
    // W1R-09: basis pajak memakai jumlah kanonis yang sama dengan
    // directCost — item legacy tanpa amount sebelumnya masuk
    // directCost tetapi hilang dari basis pajak (faktor proporsional
    // menyimpang dari jalur seksi ekspor).
    const itemAmount = (itm: RabItem) => canonicalItemAmount(itm);
    const taxableDirect = (flag: 'taxIncludedPpn' | 'taxIncludedPph') =>
      pricedItems
        .filter((itm) => (itm as any)?.[flag] !== true)
        .reduce((acc, itm) => acc + itemAmount(itm), 0);
    const taxableSubtotal = (flag: 'taxIncludedPpn' | 'taxIncludedPph') => {
      if (directCost <= 0) return 0;
      return (subtotalBeforeTax * taxableDirect(flag)) / directCost;
    };
    const taxAmount = ppnEnabled
      ? Math.round((taxableSubtotal('taxIncludedPpn') * taxPercent) / 100)
      : 0;
    const pphAmount = pphEnabled
      ? Math.round((taxableSubtotal('taxIncludedPph') * pphPercent) / 100)
      : 0;
    const grandTotal = subtotalBeforeTax + taxAmount + pphAmount;

    return {
      directCost,
      overheadPercent,
      overheadAmount,
      profitPercent,
      profitAmount,
      contingencyPercent,
      contingencyAmount,
      directorMarkupPercent,
      directorMarkupNominal: 0,
      directorMarkupTotal,
      showMarkupToEditor: currentSummary?.showMarkupToEditor ?? false,
      showMarkupToClient: currentSummary?.showMarkupToClient ?? false,
      subtotalBeforeTax,
      taxPercent,
      taxAmount,
      ppnEnabled,
      pphEnabled,
      pphPercent,
      pphAmount,
      grandTotal,
      costPerM2: 0,
      unresolvedItems: unresolved.length,
      unresolvedItemIds: unresolved.map((i) => i.id),
    };
  }

  /**
   * Normalizes project sections.
   * Item pasokan pemanggil (providedRabItems / project.rabItems /
   * project.items) otoritatif: seksi direkonstruksi darinya. Tanpa item
   * pasokan, project.sections dipakai dengan totalPrice ternormalisasi;
   * tanpa keduanya, fallback storage per-proyek. Kosong berarti kosong
   * (tidak ada divisi karangan).
   */
  static normalizeSections(project: Project, providedRabItems?: RabItem[]): RABSection[] {
    // W1R-12 (rekonsiliasi 2026-12-02): item pasokan pemanggil
    // OTORITATIF atas project.sections. Sebelumnya sections tersimpan
    // selalu menang (early return) sehingga ekspor bisa memakai seksi
    // basi sementara spreadsheet menampilkan item live yang berbeda.
    // Aturan kini:
    // - Pemanggil memasok item (callerSuppliedItems DAN daftar
    //   non-kosong) → rekonstruksi seksi dari item pasokan itu.
    // - Pemanggil tidak memasok item (tanpa daftar, atau daftar
    //   kosong) → project.sections dipakai, dengan totalPrice
    //   dinormalisasi exportItemAmount (sama dengan jalur
    //   rekonstruksi). Daftar kosong eksplisit tetap memblokir
    //   fallback storage (tidak ada kebangkitan item terhapus).
    const suppliedItems: any[] | undefined =
      providedRabItems !== undefined
        ? providedRabItems
        : Array.isArray((project as any).rabItems)
          ? (project as any).rabItems
          : Array.isArray((project as any).items)
            ? (project as any).items
            : undefined;
    const callerSuppliedItems = suppliedItems !== undefined;
    const hasSuppliedItems = callerSuppliedItems && (suppliedItems as any[]).length > 0;

    if (!hasSuppliedItems && project.sections && Array.isArray(project.sections) && project.sections.length > 0) {
      // Jalur seksi tersimpan: totalPrice basi (item UNRESOLVED ber-total
      // nonzero, negatif, non-finite) dinormalisasi lewat gerbang yang
      // sama dengan rekonstruksi; subtotal seksi ber-item dihitung ulang
      // dari total ternormalisasi. Seksi tanpa item mempertahankan
      // subtotal tersimpan (total manual tanpa rincian).
      return project.sections.map((sec) => {
        if (!sec.items || sec.items.length === 0) return sec;
        const items = sec.items.map((it) => ({
          ...it,
          totalPrice: exportItemAmount(it as any) ?? 0,
        }));
        return {
          ...sec,
          items,
          subtotal: items.reduce((acc, it) => acc + it.totalPrice, 0),
        };
      });
    }

    let rawItems: any[] = suppliedItems ?? [];

    // W1R-12: fallback storage HANYA bila pemanggil tidak memasok item
    // sama sekali. Bila pemanggil memasok daftar (termasuk kosong =
    // proyek memang tanpa item), daftar itu otoritatif — membaca
    // storage di jendela debounce 400 ms bisa membangkitkan item yang
    // baru dihapus ke dalam ekspor.
    if (!callerSuppliedItems && rawItems.length === 0 && typeof window !== 'undefined') {
      try {
        const result = loadVersioned<any[]>('ezrab_prod_rab_items');
        if (result.ok && Array.isArray(result.data) && result.data.length > 0) {
          // AUDIT REGRESI FINAL (2026-11-03): fallback lama memakai SEMUA
          // item dari SEMUA proyek bila proyek ini tidak punya item —
          // ekspor PDF proyek kosong (PRJ-2026-002) terbukti berisi item
          // flagship + premium di bawah nama proyek kosong itu (total
          // Rp1.148.979.504 karangan lintas proyek). Kini: hanya item
          // milik proyek ini; tidak ada padanan = tetap kosong.
          rawItems = result.data.filter((it: any) => it.projectId === project.id);
        }
      } catch {
        // ignore storage error
      }
    }

    if (rawItems.length === 0) {
      // JUJUR (Fase 4): proyek tanpa item RAB nyata TIDAK diberi seksi
      // karangan. Implementasi sebelumnya mengarang divisi + item
      // berharga status VERIFIED dari baseBudget fallback
      // (totalRab proyek atau konstanta Rp150 juta) — fabrikasi itu menghapus
      // perbedaan antara "proyek kosong" dan "proyek berisi", dan
      // bocor ke ekspor PDF/Excel. Kini: kosong berarti kosong.
      return [];
    }

    // Group flat items by category
    const groups = new Map<string, any[]>();
    rawItems.forEach((item) => {
      // W1R-17: kunci grup sama dengan spreadsheet (sectionName || category).
      const cat = item.sectionName || item.category || 'Pekerjaan Utama';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat)!.push(item);
    });

    const sections: RABSection[] = [];
    let secIdx = 1;
    for (const [catName, items] of groups.entries()) {
      const code = `DIV-${secIdx < 10 ? '0' + secIdx : secIdx}`;
      // P0 ekspor 2026-10-26: subtotal rekonstruksi digating STATUS, bukan
      // nilai mentah — item PRICE_UNRESOLVED (termasuk totalPrice basi
      // nonzero dari jalur tulis non-factory) tidak masuk subtotal. Untuk
      // record factory nilainya sama (sentinel amount 0), jadi tidak ada
      // perubahan angka pada data normal.
      const subtotal = items.reduce(
        (acc, it) => acc + (exportItemAmount(it as any) ?? 0),
        0
      );
      sections.push({
        id: `sec-${secIdx}`,
        code,
        name: catName,
        subtotal,
        items: items.map((it, iIdx) => ({
          id: it.id || `it-${secIdx}-${iIdx + 1}`,
          sectionId: `sec-${secIdx}`,
          itemNumber: it.itemNumber || it.code || `${secIdx}.${iIdx + 1}`,
          code: it.code || it.ahspCode || `${secIdx}.${iIdx + 1}`,
          description: it.description || it.uraian || 'Pekerjaan Konstruksi',
          specification: it.specification || '',
          volume: Number(it.volume) || 0,
          unit: it.unit || 'ls',
          materialPrice: Number(it.materialPrice) || 0,
          laborPrice: Number(it.laborPrice) || 0,
          equipmentPrice: Number(it.equipmentPrice) || 0,
          unitPrice: Number(it.unitPrice) || 0,
          // W1R-17: total baris digating status (exportItemAmount) —
          // rumus `||` lama membangkitkan total basi item UNRESOLVED.
          totalPrice: exportItemAmount(it as any) ?? 0,
          // Fast Track H-08 (directive §7 — never fabricate verification
          // status): cerminkan aturan default factory — harga manual /
          // estimasi / belum terurai BUKAN harga terverifikasi, jadi item
          // warisan tanpa status eksplisit tidak lagi naik kelas menjadi
          // VERIFIED di seksi ekspor. PRICE_RESOLVED tanpa status tetap
          // default VERIFIED (keputusan owner, sama seperti factory).
          verificationStatus: it.verificationStatus ||
            ((it as any).priceStatus === 'PRICE_MANUAL' || (it as any).priceStatus === 'PRICE_ESTIMATED' || (it as any).priceStatus === 'PRICE_UNRESOLVED'
              ? 'NEEDS_VERIFICATION'
              : 'VERIFIED'),
          // P0 ekspor 2026-10-26: status & provenance HARUS diteruskan —
          // sebelumnya mapping ini membuang priceStatus/priceSourceKind,
          // sehingga sheet ekspor/PDF yang menerima seksi rekonstruksi
          // tidak bisa membedakan sentinel 0 dari harga Rp0 valid.
          // Field tambahan runtime (di luar tipe RABItem) dibaca jalur
          // ekspor via cast, seperti yang sudah dilakukan pdfExporter.
          ...((it as any).priceStatus ? { priceStatus: (it as any).priceStatus } : {}),
          ...((it as any).priceSourceKind ? { priceSourceKind: (it as any).priceSourceKind } : {}),
          ...((it as any).priceCostBasis ? { priceCostBasis: (it as any).priceCostBasis } : {}),
          ...((it as any).priceSourceLabel ? { priceSourceLabel: (it as any).priceSourceLabel } : {}),
          ...((it as any).priceSourceExplanation ? { priceSourceExplanation: (it as any).priceSourceExplanation } : {}),
          ...((it as any).priceSourceName !== undefined ? { priceSourceName: (it as any).priceSourceName } : {}),
          // S2 (§2): metadata sumber pasar diteruskan — sebelumnya dibuang
          // di sini padahal factory sudah membawanya dan mesin ekspor
          // membacanya (excelExportEngine: pemasok + tanggal berlaku +
          // wilayah di teks sumber). Tanpa ini provenance transfer tidak
          // lengkap sampai ekspor.
          ...((it as any).priceSourceSupplier !== undefined ? { priceSourceSupplier: (it as any).priceSourceSupplier } : {}),
          ...((it as any).priceSourceDate !== undefined ? { priceSourceDate: (it as any).priceSourceDate } : {}),
          ...((it as any).priceSourceRegion !== undefined ? { priceSourceRegion: (it as any).priceSourceRegion } : {}),
          ...((it as any).ahspMappingStatus ? { ahspMappingStatus: (it as any).ahspMappingStatus } : {}),
          // S4 (§4, menutup P6-O1): keputusan review diteruskan — tanpa
          // ini Sheet 5 menampilkan 'tidak tercatat' walau factory sudah
          // membawanya (jalur ekspor nyata: normalizeSections →
          // freezeRabSnapshot → Sheet 5). Tanpa nilai = field absen.
          ...((it as any).verificationDate ? { verificationDate: (it as any).verificationDate } : {}),
          ...((it as any).userDecisionStatus ? { userDecisionStatus: (it as any).userDecisionStatus } : {}),
          // F2 (lanjutan §5): rumus kuantitas diteruskan ke Sheet 4
          // (volumeFormulaOf) — tanpa ini rumus berhenti di record RAB.
          ...((it as any).calculationFormula ? { calculationFormula: (it as any).calculationFormula } : {}),
          // Batch 4 (§7.5 — menutup keterbatasan v1 "volumeBasis tidak
          // diteruskan ke normalizeSections/ekspor"): basis volume
          // diteruskan ke seksi ekspor (pola yang sama dengan
          // calculationFormula di atas) — tanpa ini basis hilang di
          // rekonstruksi seksi dan ekspor tidak bisa membedakan volume
          // dari dimensi pengguna vs asumsi template. Tanpa nilai =
          // field absen (tidak ada default karangan). Batas yang sama
          // dengan S6: seksi TERSIMPAN dikembalikan apa adanya (early
          // return di atas) tanpa pemetaan ini.
          ...((it as any).volumeBasis ? { volumeBasis: (it as any).volumeBasis } : {}),
          // S6 (§6, P5-O3): traceabilitas WBS diteruskan ke seksi ekspor
          // — tanpa ini Sheet 2 tidak bisa menampilkan hierarki WBS
          // (jalur ekspor nyata: normalizeSections → freezeRabSnapshot
          // → Sheet 2 kolom M). Field runtime (di luar tipe RABItem)
          // dibaca jalur ekspor via cast, seperti priceStatus.
          // Tanpa nilai = field absen. Catatan batas (pola S4-O3):
          // seksi TERSIMPAN dikembalikan apa adanya (early return di
          // atas) tanpa pemetaan ini — hanya rekonstruksi dari rabItems
          // yang meneruskannya.
          ...((it as any).wbsCode ? { wbsCode: (it as any).wbsCode } : {}),
          ...((it as any).wbsNodeId ? { wbsNodeId: (it as any).wbsNodeId } : {}),
          ...((it as any).wbsMappingStatus ? { wbsMappingStatus: (it as any).wbsMappingStatus } : {}),
          ...((it as any).wbsSuggestedNodeId ? { wbsSuggestedNodeId: (it as any).wbsSuggestedNodeId } : {}),
          // W-EXPORT2 (Continuation §5-C): lokasi area + referensi gambar
          // diteruskan ke seksi ekspor — sebelumnya dibuang di sini
          // padahal sheet 07_BOQ_MC0 membacanya ((itm as any).location /
          // drawingRef), sehingga item rekonstruksi selalu tampil 'Tidak
          // tersedia' walau record sumber membawanya. Tanpa nilai = field
          // absen (tidak ada default karangan). Batas yang sama dengan
          // S4/S6: seksi TERSIMPAN dikembalikan apa adanya (early return
          // di atas) tanpa pemetaan ini.
          ...((it as any).location ? { location: (it as any).location } : {}),
          ...((it as any).drawingRef ? { drawingRef: (it as any).drawingRef } : {}),
          // W1R-17: flag sudah-termasuk-pajak + penanda parsial diteruskan
          // — tanpa ini basis pajak ekspor menagih pajak ganda dan label
          // PARSIAL ekspor bisa hilang pada seksi rekonstruksi.
          ...((it as any).taxIncludedPpn === true ? { taxIncludedPpn: true } : {}),
          ...((it as any).taxIncludedPph === true ? { taxIncludedPph: true } : {}),
          ...((it as any).isPartial === true ? { isPartial: true } : {}),
          ...((it as any).unresolvedComponentCount ? { unresolvedComponentCount: (it as any).unresolvedComponentCount } : {}),
        })),
      });
      secIdx++;
    }

    return sections;
  }

  /**
   * Computes exact mathematical cost summary from normalized sections.
   * Guarantees 100% mathematical consistency across Excel, PDF, and UI.
   */
  static computeCostSummaryFromSections(
    project: Project,
    sections: RABSection[]
  ): ProjectCostSummary {
    // P0 ekspor 2026-10-26: directCost TIDAK lagi percaya subtotal
    // tersimpan mentah. Bila seksi punya item, total dihitung ulang
    // digating status (exportItemAmount) sehingga totalPrice basi pada
    // item UNRESOLVED tidak bocor ke directCost/grandTotal. Seksi tanpa
    // item tetap memakai subtotal tersimpan (total seksi yang diinput
    // manual tanpa rincian item tidak dihapus).
    // W7 FU3: jumlah negatif/non-finite (dari edit spreadsheet langsung)
    // berkontribusi 0 — sama seperti mesin utama di atas.
    const directCost = sections.reduce((sum, s) => {
      if (s.items && s.items.length > 0) {
        return sum + s.items.reduce((a, it) => a + validAmountForTotal(exportItemAmount(it as any)), 0);
      }
      return sum + validAmountForTotal(s.subtotal);
    }, 0);
    const unresolvedItems = sections.reduce(
      (n, s) => n + (s.items || []).filter((it: any) => it.priceStatus === 'PRICE_UNRESOLVED').length,
      0
    );
    const cost = project.costSummary || ({} as any);
    const pj = project as any;

    /* Penyelarasan 2026-10-27 (owner), fallback diperbarui 2026-11-08:
     * ringkasan ekspor ini adalah "ringkasan proyek" yang sama dengan
     * kartu/Rekap, jadi memakai aturan yang sama — sebelumnya ia
     * memakai default sendiri (overhead 5, PPN 11% otomatis) sehingga
     * total ekspor selalu berbeda dari layar.
     * - Overhead: field proyek (ditulis Pengaturan); bila tidak ada,
     *   fallback 0 (keputusan owner 2026-11-08 — proyek belum
     *   dikonfigurasi tidak lagi dibebani overhead karangan; sebelumnya
     *   fallback 10). Nilai eksplisit 0% dipertahankan (typeof-check,
     *   bukan truthy).
     * - Profit: persen ringkasan; bila tidak ada, fallback 0 (dulu 5).
     * - Pajak opt-in: PPN/PPh hanya bila flag === true (field proyek
     *   ATAU salinan ringkasan dari recalculate sebelumnya); persen dari
     *   proyek, PPh default 0. Basis pajak proporsional seperti mesin
     *   utama (item sudah-termasuk-pajak dikeluarkan). */
    /* Pengecualian O&P §17.1 opsi (b) — sama seperti mesin utama di atas:
     * basis overhead & profit = directCost − jumlah item ber-basis HSP.
     * Seksi tanpa item (subtotal tersimpan, tanpa rincian per item) tidak
     * bisa dibuktikan ber-basis HSP sehingga tetap masuk basis penuh
     * (fail-closed ke arah menagih O&P). Item PRICE_UNRESOLVED
     * menyumbang 0 lewat exportItemAmount, jadi tidak perlu disaring
     * terpisah di sini. */
    const hspExemptDirect = sections.reduce((sum, s) => {
      if (s.items && s.items.length > 0) {
        return (
          sum +
          s.items.reduce(
            (a, it) =>
              a +
              (isHspPricedItem(it as unknown as PriceCostBasisLike)
                ? validAmountForTotal(exportItemAmount(it as any))
                : 0),
            0
          )
        );
      }
      return sum;
    }, 0);
    const overheadProfitBase = directCost - hspExemptDirect;
    // W1R-09: SATU resolver konfigurasi (sama dengan Rekap di layar) —
    // sebelumnya profit hanya dibaca dari costSummary (field proyek
    // diabaikan), persen NaN lolos typeof-check, dan kontingensi +
    // markup direksi berada di luar subtotal sehingga grandTotal
    // ekspor menyimpang dari engine/Rekap.
    const cfg = resolveProjectCostConfig(project as any);
    const overheadPercent = cfg.overheadPercent;
    const overheadAmount = Math.round(overheadProfitBase * (overheadPercent / 100));

    const profitPercent = cfg.profitPercent;
    const profitAmount = Math.round(overheadProfitBase * (profitPercent / 100));

    const contingencyPercent = cfg.contingencyPercent;
    const contingencyAmount = Math.round(directCost * (contingencyPercent / 100));
    const directorMarkupPercent = cfg.directorMarkupPercent;
    const directorMarkupTotal = Math.round(directCost * (directorMarkupPercent / 100));

    const subtotalBeforeTax =
      directCost + overheadAmount + profitAmount + contingencyAmount + directorMarkupTotal;

    /* Seksi tanpa item memakai subtotal tersimpan (tidak ada flag pajak
     * yang bisa dibaca) sehingga nilainya sepenuhnya masuk basis pajak;
     * hanya seksi ber-item yang bisa dikecualikan per flag. */
    const taxableDirect = (flag: string) =>
      sections.reduce((sum, s: any) => {
        if (s?.items && s.items.length > 0) {
          return sum + s.items.filter((it: any) => it?.[flag] !== true).reduce((a: number, it: any) => a + validAmountForTotal(exportItemAmount(it as any)), 0);
        }
        return sum + validAmountForTotal(s?.subtotal);
      }, 0);
    const taxableSubtotal = (flag: string) =>
      directCost > 0 ? (subtotalBeforeTax * taxableDirect(flag)) / directCost : 0;
    const taxPercent = cfg.taxPercent;
    const ppnEnabled = cfg.ppnEnabled;
    const taxAmount = ppnEnabled ? Math.round((taxableSubtotal('taxIncludedPpn') * taxPercent) / 100) : 0;
    const pphPercent = cfg.pphPercent;
    const pphEnabled = cfg.pphEnabled;
    const pphAmount = pphEnabled ? Math.round((taxableSubtotal('taxIncludedPph') * pphPercent) / 100) : 0;

    const grandTotal = subtotalBeforeTax + taxAmount + pphAmount;

    return {
      directCost,
      overheadPercent,
      overheadAmount,
      profitPercent,
      profitAmount,
      contingencyPercent,
      contingencyAmount,
      directorMarkupPercent,
      directorMarkupNominal: directorMarkupTotal,
      directorMarkupTotal,
      showMarkupToEditor: cost.showMarkupToEditor ?? false,
      showMarkupToClient: cost.showMarkupToClient ?? false,
      subtotalBeforeTax,
      taxPercent,
      taxAmount,
      ppnEnabled,
      pphEnabled,
      pphPercent,
      pphAmount,
      grandTotal,
      costPerM2: cost.costPerM2 || (project.buildingArea ? Math.round(grandTotal / project.buildingArea) : 0),
      unresolvedItems,
    };
  }

  /**
   * Validates whether a project has complete schedule inputs for real Kurva S.
   */
  static validateScheduleReadiness(
    project: Project,
    tasks: ScheduleTask[]
  ): { isReady: boolean; missingFields: string[]; totalWeeks: number; reason?: string } {
    const missing: string[] = [];

    if (!tasks || tasks.length === 0) {
      missing.push('Daftar Tugas Pelaksanaan (Schedule Tasks)');
    }

    if (!project.startDate) {
      missing.push('Tanggal Mulai Proyek (Start Date)');
    }

    if (!project.targetDate) {
      missing.push('Target Selesai Proyek (Target Date)');
    }

    const validTasks = (tasks || []).filter(
      (t) => typeof t.startWeek === 'number' && typeof t.endWeek === 'number' && t.startWeek > 0 && t.endWeek >= t.startWeek
    );

    if (tasks && tasks.length > 0 && validTasks.length === 0) {
      missing.push('Penjadwalan Minggu Pelaksanaan (startWeek / endWeek)');
    }

    if (missing.length > 0) {
      return {
        isReady: false,
        missingFields: missing,
        totalWeeks: 0,
        reason: `Data jadwal belum lengkap. Field yang belum terisi: ${missing.join(', ')}.`,
      };
    }

    const start = new Date(project.startDate!);
    const end = new Date(project.targetDate!);
    const diffDays = Math.max(1, Math.ceil(Math.abs(end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
    const maxTaskEndWeek = Math.max(...validTasks.map((t) => t.endWeek));
    const totalWeeks = Math.max(maxTaskEndWeek, Math.ceil(diffDays / 7));

    return {
      isReady: true,
      missingFields: [],
      totalWeeks,
    };
  }

  /**
   * Computes item weight % for all RAB items against direct cost
   */
  static computeItemWeights(items: RabItem[]): RabItem[] {
    // W1R-16: bobot dari jumlah kanonis (UNRESOLVED/negatif tidak ikut).
    const directCost = items.reduce((acc, itm) => acc + canonicalItemAmount(itm), 0);
    return items.map((itm) => {
      const weight = directCost > 0 ? (canonicalItemAmount(itm) / directCost) * 100 : 0;
      return {
        ...itm,
        weight: Number(weight.toFixed(2)),
      };
    });
  }

  /**
   * Recalculates Schedule Tasks and S-Curve data points purely from real project data.
   * If tasks are empty or dates are missing, reports readiness status without fabricating curves.
   */
  static recalculateScheduleAndKurvaS(
    rabItems: RabItem[],
    existingTasks: ScheduleTask[],
    explicitTotalWeeks?: number,
    projectStartDate?: string,
    projectTargetDate?: string
  ): {
    tasks: ScheduleTask[];
    kurvaS: KurvaSDataPoint[];
    isReady: boolean;
    missingFields: string[];
    reason?: string;
  } {
    // W3 sinkronisasi: basis biaya kurva digating status harga — definisi
    // yang sama dengan exportItemAmount/resolveItemAmount (item
    // PRICE_UNRESOLVED ber-amount basi TIDAK ikut; amount finite dipakai,
    // selain itu volume × unitPrice). Sebelumnya amount mentah dijumlah
    // sehingga basis kurva berbeda dari spreadsheet/manajemen/laporan.
    // W1R-16: satu definisi jumlah kanonis (amount negatif finite
    // sebelumnya lolos ke basis kurva).
    const gatedAmount = (itm: RabItem): number => canonicalItemAmount(itm);
    const directCost = rabItems.reduce((acc, itm) => acc + gatedAmount(itm), 0);

    if (!existingTasks || existingTasks.length === 0) {
      return {
        tasks: [],
        kurvaS: [],
        isReady: false,
        missingFields: ['Jadwal Waktu Pelaksanaan (Tasks)'],
        reason: 'Data jadwal belum lengkap. Buat jadwal tahapan WBS di menu Manajemen Proyek untuk menghasilkan Kurva S.',
      };
    }

    // Recalculate weights of tasks against directCost.
    // W3 sinkronisasi — tiga jalur derivasi, urutan prioritas:
    // 1) Tugas tertaut item (rabItemId): bobot dari amount item itu.
    //    Item terhapus → bobot 0 (tugas tidak menggantung dengan bobot
    //    basi; sebelumnya fallback ke weightPercent lama membuat Σ bobot
    //    bisa 140% dan kurva berakhir di atas 100%).
    // 2) Tugas kategori (pola auto-sync Manajemen: tanpa rabItemId,
    //    category = nama kategori RAB): bobot dari total kategori
    //    (sectionName || category, kunci yang sama dengan Rekapitulasi)
    //    sehingga perubahan harga/kuantitas RAB menggerakkan bobot.
    //    Sebelumnya tugas kategori tidak pernah diturunkan ulang.
    // 3) Tugas manual tanpa kaitan RAB: bobot tersimpan (diklamp ≥ 0).
    const categoryTotals = new Map<string, number>();
    rabItems.forEach((itm) => {
      const cat = (itm as any).sectionName || itm.category || 'Pekerjaan Persiapan & Umum';
      categoryTotals.set(cat, (categoryTotals.get(cat) || 0) + gatedAmount(itm));
    });
    const clampPct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));
    const round2 = (v: number) => Number(v.toFixed(2));
    const storedWeight = (t: ScheduleTask) =>
      Math.max(0, Number.isFinite(t.weightPercent) ? t.weightPercent : 0);

    // S-01 celah derivasi: tugas-tugas yang berbagi kategori yang sama
    // TIDAK masing-masing menerima bobot kategori penuh (sebelumnya dua
    // tugas sekategori menggandakan bobot kategori → Σ > 100%). Bobot
    // kategori dibagi proporsional menurut weightPercent tersimpan
    // tugas-tugas sekategori (Σ tersimpan 0 → bagi rata) sehingga Σ
    // hasil = bobot kategori persis (sisa pembulatan 0,01 diserap tugas
    // terakhir grup).
    const categoryWeights = new Map<string, number>();
    const categoryGroups = new Map<string, ScheduleTask[]>();
    existingTasks.forEach((t) => {
      if (!t.rabItemId && t.category && categoryTotals.has(t.category)) {
        const group = categoryGroups.get(t.category) ?? [];
        group.push(t);
        categoryGroups.set(t.category, group);
      }
    });
    categoryGroups.forEach((group, cat) => {
      const catWeight = directCost > 0 ? ((categoryTotals.get(cat) || 0) / directCost) * 100 : 0;
      const storedSum = group.reduce((s, t) => s + storedWeight(t), 0);
      const shares = group.map((t) =>
        round2(catWeight * (storedSum > 0 ? storedWeight(t) / storedSum : 1 / group.length))
      );
      const drift = round2(round2(catWeight) - shares.reduce((s, v) => s + v, 0));
      if (drift !== 0 && shares.length > 0) {
        shares[shares.length - 1] = Math.max(0, round2(shares[shares.length - 1] + drift));
      }
      group.forEach((t, i) => categoryWeights.set(t.id, shares[i]));
    });

    const tasks = existingTasks.map((t) => {
      let weight: number;
      if (t.rabItemId) {
        const matched = rabItems.find((r) => r.id === t.rabItemId);
        const taskAmount = matched ? gatedAmount(matched) : 0;
        weight = directCost > 0 ? Number(((taskAmount / directCost) * 100).toFixed(2)) : 0;
      } else if (t.category && categoryTotals.has(t.category)) {
        weight = categoryWeights.get(t.id) ?? 0;
      } else if (t.category && t.name === t.category) {
        // S-02 cabang yatim: tugas pola-sync (name === category) yang
        // kategorinya sudah tidak ada di RAB berbobot 0 — sebelumnya
        // jatuh ke bobot tersimpan sehingga kategori terhapus tetap
        // menyumbang (Σ 140% untuk kategori B terhapus). Tugas manual
        // sejati (name ≠ category) tetap memakai bobot tersimpan.
        weight = 0;
      } else {
        weight = storedWeight(t);
      }
      return {
        ...t,
        weightPercent: weight,
        actualProgressPercent: clampPct(t.actualProgressPercent || 0),
      };
    });

    const maxEndWeek = Math.max(...tasks.map((t) => t.endWeek || 1), 1);
    // D-15 (keputusan koordinator): jumlah pekan mengikuti RENTANG
    // TANGGAL proyek — totalWeeks = max(maxEndWeek, weeksFromDates)
    // bila kedua tanggal valid, selain itu maxEndWeek. explicitTotalWeeks
    // TIDAK lagi menjadi lantai (pemanggil lama mengirim 12 sehingga
    // proyek 8 pekan tampil 12 titik di aplikasi tetapi 8 di ekspor);
    // parameter dipertahankan demi kompatibilitas pemanggil. Aturan yang
    // sama persis di engine ekspor (kurvaSEngine.generateKurvaSData).
    void explicitTotalWeeks;
    const weeksFromDates = (() => {
      if (!projectStartDate || !projectTargetDate) return 0;
      const s = new Date(projectStartDate);
      const e = new Date(projectTargetDate);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
      const diffDays = Math.max(1, Math.ceil(Math.abs(e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)));
      return Math.ceil(diffDays / 7);
    })();
    const totalWeeks = Math.max(maxEndWeek, weeksFromDates);

    const weeklyPlannedPercent = new Array(totalWeeks).fill(0);
    const weeklyActualPercent = new Array(totalWeeks).fill(0);

    tasks.forEach((t) => {
      const startW = Math.max(1, t.startWeek || 1);
      const endW = Math.max(startW, t.endWeek || startW);
      const duration = Math.max(1, endW - startW + 1);
      const weeklyWeight = (t.weightPercent || 0) / duration;

      for (let w = startW - 1; w < endW && w < totalWeeks; w++) {
        if (w >= 0) {
          weeklyPlannedPercent[w] += weeklyWeight;
          if (t.actualProgressPercent && t.actualProgressPercent > 0) {
            const actualWeekly = ((t.weightPercent || 0) * (t.actualProgressPercent / 100)) / duration;
            weeklyActualPercent[w] += actualWeekly;
          }
        }
      }
    });

    // D-14: snap HANYA untuk galat pembulatan — kumulatif akhir dalam
    // ±0,5 dari 100 disnap ke 100 dan persen mingguan pekan aktif
    // terakhir disesuaikan sebesar selisih snap, sehingga Σ mingguan =
    // kumulatif akhir persis. Σ di luar itu (mis. 96% / 104%) tampil apa
    // adanya (sebelumnya jendela 95–105 menyembunyikan kekurangan bobot
    // nyata: Σ96 digambar berakhir 100).
    const weeklyPlanRounded = weeklyPlannedPercent.map((v) => Number(v.toFixed(2)));
    const sumWeeklyPlan = Number(weeklyPlanRounded.reduce((s, v) => s + v, 0).toFixed(2));
    if (Math.abs(sumWeeklyPlan - 100) <= 0.5 && sumWeeklyPlan !== 100) {
      const delta = Number((100 - sumWeeklyPlan).toFixed(2));
      let target = totalWeeks - 1;
      for (let i = totalWeeks - 1; i >= 0; i--) {
        if (weeklyPlanRounded[i] > 0) { target = i; break; }
      }
      weeklyPlanRounded[target] = Number((weeklyPlanRounded[target] + delta).toFixed(2));
    }

    let cumulativePlan = 0;
    let cumulativeActual = 0;
    let sumWeeklyCost = 0;
    const kurvaS: KurvaSDataPoint[] = [];

    // Tanggal pekan berlabuh pada tanggal mulai proyek bila diberikan;
    // tanpa itu (jalur konteks lama) berlabuh pada hari ini — konsumen
    // yang memiliki tanggal proyek WAJIB meneruskannya agar tanggal
    // kurva tidak bergeser setiap hari.
    const parsedStart = projectStartDate ? new Date(projectStartDate) : null;
    const baseStart = parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : new Date();

    for (let i = 0; i < totalWeeks; i++) {
      const weeklyPlan = weeklyPlanRounded[i];
      cumulativePlan = Number((cumulativePlan + weeklyPlan).toFixed(2));

      const weeklyAct = Number(weeklyActualPercent[i].toFixed(2));
      cumulativeActual = Number((cumulativeActual + weeklyAct).toFixed(2));

      const cumulativePlannedCost = Math.round(directCost * (cumulativePlan / 100));
      // Biaya mingguan pekan terakhir menyerap sisa pembulatan rupiah
      // agar Σ biaya mingguan = biaya kumulatif akhir persis.
      const plannedWeeklyCost = i === totalWeeks - 1
        ? cumulativePlannedCost - sumWeeklyCost
        : Math.round(directCost * (weeklyPlan / 100));
      sumWeeklyCost += plannedWeeklyCost;

      const wStart = new Date(baseStart.getTime() + i * 7 * 86400000);
      const wEnd = new Date(baseStart.getTime() + (i + 1) * 7 * 86400000 - 86400000);

      kurvaS.push({
        weekIndex: i + 1,
        weekLabel: `M${i + 1}`,
        startDate: wStart.toISOString().substring(0, 10),
        endDate: wEnd.toISOString().substring(0, 10),
        plannedWeeklyPercent: weeklyPlan,
        cumulativePlannedPercent: cumulativePlan,
        plannedWeeklyCost,
        cumulativePlannedCost,
        actualProgressPercent: cumulativeActual > 0 ? cumulativeActual : undefined,
      });
    }

    return {
      tasks,
      kurvaS,
      isReady: true,
      missingFields: [],
    };
  }

  /**
   * Generates complete Lineage / Source Trace for any item
   */
  static traceItemLineage(
    qtoId: string,
    qtoItems: QTOItem[],
    rabItems: RabItem[],
    mappings: QTOItemRABMapping[]
  ) {
    const qto = qtoItems.find((q) => q.id === qtoId);
    const mapping = mappings.find((m) => m.qtoItemId === qtoId);
    const rab = mapping ? rabItems.find((r) => r.id === mapping.rabItemId) : undefined;
    return {
      qto,
      sourceCalculator: qto?.calculatorId,
      parameters: qto?.parameterSnapshot,
      formula: qto?.formulaSnapshot,
      linkedRabItem: rab,
      usedInDownstream: {
        rab: !!rab,
        boq: !!rab,
        rekapitulasi: !!rab,
        schedule: !!rab,
      },
    };
  }

  /**
   * Creates default schedule tasks from rab items
   */
  static createDefaultProjectScheduleTasks(projectId: string, rabItems: RabItem[]): ScheduleTask[] {
    return UnifiedProjectEngine.recalculateScheduleAndKurvaS(rabItems, [], 12).tasks;
  }
}

export const recalculateCostSummary = UnifiedProjectEngine.recalculateCostSummary;
export const computeItemWeights = UnifiedProjectEngine.computeItemWeights;
export const recalculateScheduleAndKurvaS = UnifiedProjectEngine.recalculateScheduleAndKurvaS;
export const traceItemLineage = UnifiedProjectEngine.traceItemLineage;
export const createDefaultProjectScheduleTasks = UnifiedProjectEngine.createDefaultProjectScheduleTasks;
export const normalizeSections = UnifiedProjectEngine.normalizeSections;
export const computeCostSummaryFromSections = UnifiedProjectEngine.computeCostSummaryFromSections;
export const validateScheduleReadiness = UnifiedProjectEngine.validateScheduleReadiness;



