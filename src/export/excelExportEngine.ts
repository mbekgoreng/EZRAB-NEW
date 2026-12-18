import ExcelJS from 'exceljs';
import fileSaver from 'file-saver';
const saveAs = (fileSaver as any)?.saveAs || fileSaver;
import { Project, Company, EstimateVersion, RABSection, RABItem } from '../types';
import { MASTER_AHSP_DATABASE } from '../data/indonesianAHSP';
import { getPriceDatabase } from '../data/indonesianPrices';
// D1 (2026-11-19): baris lama masih menyimpan awalan "[Chat AI] " di
// deskripsinya; spreadsheet sudah menampilkannya bersih via helper ini
// (stripChatAiPrefix) — ekspor memakai helper yang sama di titik baca,
// tanpa mengubah data tersimpan.
import { stripChatAiPrefix } from '../ai-tools/ezrab-ai/workItemTitle';
import { resolveProjectIdentity } from '../lib/projectIdentity';
import { generateKurvaSData, generateCashFlowData } from '../engine/kurvaSEngine';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import {
  effectiveProjectPricingStateForProject,
  formatPricingBasisLabel,
} from '../engine/pricing/projectPriceModes';
import {
  ExportPackageOptions,
  ExportPresetId,
  ExportSheetKey,
  EXPORT_PRESETS,
} from './types';
import { extractConversionTrail } from './conversionTrail';
import { injectKurvaSChart, type KurvaSChartSpec } from './kurvaSChart';
import {
  buildLadderFormulas,
  hspExemptAmount,
  taxableFactor,
  shouldUseLiveItemFormula,
  sectionSumFormula,
} from './exportLadder';
import {
  FIVE_SHEET_PRESET_ID,
  buildFiveSheetWorkbook,
  freezeRabSnapshot,
  wbsTraceText,
  type RabExportSnapshot,
} from './fiveSheetPreset';
import {
  isExportPriceValid,
  exportItemAmount,
  summarizeExportSections,
  exportTotalNote,
} from './priceIntegrity';
import {
  EXCEL_COLORS,
  FONT_FAMILY,
  FONT_HIERARCHY,
  NUMBER_FORMATS,
  BORDER_THIN_LIGHT,
  BORDER_THIN_MEDIUM,
  BORDER_MEDIUM_DARK,
  BORDER_DOUBLE_DARK,
  sanitizeFileName,
  terbilangIndo,
  generateExportFileName,
  applyPrintSetup,
  applySignatureBlock,
} from './exportDesignSystem';

export interface ExcelExportOptions {
  includeValidation?: boolean;
  includeCover?: boolean;
  includeProjectIdentity?: boolean;
  includeRekap?: boolean;
  includeRABDetail?: boolean;
  includeVolumeBackUp?: boolean;
  includeLabor?: boolean;
  includeMaterial?: boolean;
  includeEquipment?: boolean;
  includeAHSP?: boolean;
  includeSchedule?: boolean;
  includeKurvaS?: boolean;
  includeCashflow?: boolean;
  includeProgress?: boolean;
  includeNotes?: boolean;
  useLiveFormulas?: boolean;
  /**
   * P5: preset workbook. `'FIVE_SHEET_RAB'` membangun preset RAB 5 sheet
   * dari snapshot beku (lihat `fiveSheetPreset.ts`); nilai lain memakai
   * jalur 16-sheet yang ada. P6 (P5-O6): kini bertipe `ExportPresetId`
   * (ID preset resmi anggota union) — cast di mesin + modal dihapus.
   */
  preset?: ExportPresetId;
  /**
   * P5: snapshot beku yang sudah dibuat pemanggil (via
   * `freezeRabSnapshot`). Bila diisi, ekspor memakai snapshot ini
   * (bukan membekukan ulang dari state live) — dipakai untuk
   * idempotensi byte + pengujian pembekuan.
   */
  snapshot?: RabExportSnapshot;
  /**
   * MASTER PRICING §12: daftar versi estimasi proyek (opsional).
   * Bila disediakan, pin AHSP/harga master pada label Basis Harga
   * (cover 16-sheet + snapshot 5-sheet) diambil dari versi estimasi
   * AKTIF proyek; bila tidak, pin dibaca sebagai default legacy.
   */
  estimateVersions?: readonly EstimateVersion[];
}

/**
 * Resolve whether a specific sheet should be included based on preset or explicit flags
 */
function shouldIncludeSheet(
  sheetKey: ExportSheetKey,
  options: Partial<ExportPackageOptions> | Partial<ExcelExportOptions>
): boolean {
  // If modern ExportPackageOptions is passed
  if ('sheets' in options && options.sheets) {
    return Boolean(options.sheets[sheetKey]);
  }

  // If preset is passed
  if ('preset' in options && options.preset && EXPORT_PRESETS[options.preset]) {
    return EXPORT_PRESETS[options.preset].sheets.includes(sheetKey);
  }

  // Legacy fallback mapping
  const legacyMap: Record<ExportSheetKey, keyof ExcelExportOptions> = {
    validation: 'includeValidation',
    cover: 'includeCover',
    projectInfo: 'includeProjectIdentity',
    estimateSummary: 'includeRekap',
    rabRecap: 'includeRekap',
    rabDetail: 'includeRABDetail',
    boq: 'includeVolumeBackUp',
    boqMc0: 'includeVolumeBackUp',
    ahsp: 'includeAHSP',
    materials: 'includeMaterial',
    labor: 'includeLabor',
    equipment: 'includeEquipment',
    schedule: 'includeSchedule',
    kurvaS: 'includeKurvaS',
    cashflow: 'includeCashflow',
    notes: 'includeNotes',
  };

  const legacyKey = legacyMap[sheetKey];
  return (options as any)[legacyKey] !== false;
}

/**
 * P5 determinisme byte (perbaikan flaky "byte identik atas snapshot yang
 * sama", p5FiveSheetExport [9]): ExcelJS/JSZip menulis stempel waktu
 * wall-clock (format DOS, granularitas 2 detik) ke SETIAP entri ZIP —
 * header lokal maupun direktori pusat — sehingga dua ekspor atas snapshot
 * yang sama berbeda byte bila melewati batas jendela 2 detik (terbukti
 * probe fix-b: 10 ekspor → 5 buffer berbeda; seluruh 40 byte yang beda
 * adalah byte medan waktu-DOS; `docProps/core.xml` identik — pin
 * `wb.created`/`wb.modified` jalur snapshot BUKAN penyebabnya).
 *
 * Helper ini menimpa medan tanggal/waktu-DOS semua entri ZIP ke tanggal
 * workbook (`wb.created`: waktu beku snapshot di jalur snapshot — jadi
 * deterministik; waktu ekspor di jalur non-snapshot — metadata jujur
 * seperti semula). Hanya metadata stempel yang berubah: panjang buffer,
 * CRC, isi terkompresi, dan seluruh nilai/rumus/label sheet TIDAK berubah.
 * Fail-open: bila struktur ZIP tak dikenali (mis. deskriptor data, jumlah
 * entri pusat ≠ lokal), buffer dikembalikan apa adanya — perilaku lama,
 * tanpa risiko korupsi. Murni Uint8Array/DataView (aman browser + Node,
 * tanpa dependensi baru).
 */
function pinZipEntryTimestamps(buffer: Uint8Array<ArrayBuffer>, date: Date | undefined): Uint8Array<ArrayBuffer> {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return buffer;
  const year = date.getUTCFullYear();
  if (year < 1980 || year > 2107) return buffer;
  const dosTime = ((date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2)) & 0xffff;
  const dosDate = (((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate()) & 0xffff;

  const out = new Uint8Array(buffer);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const sig = (off: number, a: number, b: number, c: number, d: number): boolean =>
    out[off] === a && out[off + 1] === b && out[off + 2] === c && out[off + 3] === d;

  // 1) Header lokal PK\x03\x04 — jalan berurutan dari offset 0.
  //    Tata letak: flag +6, waktu-DOS +10, tanggal-DOS +12,
  //    ukuran terkompresi +18, panjang nama +26, panjang extra +28.
  let offset = 0;
  let localCount = 0;
  while (offset + 30 <= out.length && sig(offset, 0x50, 0x4b, 0x03, 0x04)) {
    const flags = view.getUint16(offset + 6, true);
    // Bit 3 = deskriptor data (ukuran tidak ada di header lokal) — struktur
    // yang tidak bisa dijalani aman: kembalikan buffer apa adanya.
    if ((flags & 0x08) !== 0) return buffer;
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const compressedSize = view.getUint32(offset + 18, true);
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    localCount++;
    offset += 30 + nameLen + extraLen + compressedSize;
    if (offset > out.length) return buffer;
  }
  if (localCount === 0) return buffer;

  // 2) Direktori pusat PK\x01\x02 — mulai dari offset akhir jalan lokal.
  //    Tata letak: waktu-DOS +12, tanggal-DOS +14, panjang nama +28,
  //    panjang extra +30, panjang komentar +32.
  let centralCount = 0;
  while (offset + 46 <= out.length && sig(offset, 0x50, 0x4b, 0x01, 0x02)) {
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    centralCount++;
    offset += 46 + nameLen + extraLen + commentLen;
    if (offset > out.length) return buffer;
  }
  // Konsistensi: jumlah entri pusat harus sama dengan entri lokal; bila
  // tidak, struktur tak seperti perkiraan — kembalikan buffer asli.
  if (centralCount !== localCount) return buffer;
  return out;
}

/**
 * P5: finalisasi workbook bersama jalur 16-sheet & preset 5 sheet —
 * kode tail lama yang dipindah verbatim ke helper agar kedua jalur
 * memakai penulisan buffer / penamaan / pemicu unduh yang sama.
 * Nama berkas preset 5 sheet: EZRAB_RAB-5SHEET_<Proyek>_<Rev>_<Tanggal>.xlsx
 * (prefixMap `generateExportFileName` tidak mengenal ID preset baru).
 */
async function finalizeWorkbook(
  wb: ExcelJS.Workbook,
  preset: ExportPresetId,
  project: Project,
  kurvaSChart?: KurvaSChartSpec | null
): Promise<Blob> {
  let rawBuffer: Uint8Array = new Uint8Array(await wb.xlsx.writeBuffer());
  // Grafik Kurva S native (2026-12-18): ExcelJS tak punya API chart,
  // jadi lineChart OOXML disuntikkan ke paket. Fail-open: bila suntikan
  // gagal, workbook tabel tetap terkirim (dicatat di konsol, tidak
  // mengarang grafik).
  if (kurvaSChart && kurvaSChart.categories.length > 0) {
    try {
      rawBuffer = await injectKurvaSChart(rawBuffer, kurvaSChart);
    } catch (err) {
      console.error('[Excel Export] Gagal menyematkan grafik Kurva S:', err);
    }
  }
  // P5 determinisme byte: pin stempel entri ZIP ke tanggal workbook
  // (lihat pinZipEntryTimestamps) — hanya metadata stempel yang berubah.
  // RV-FINDING-1: Buffer ExcelJS bukan Uint8Array dalam tiping proyek ini,
  // jadi dinormalisasi ke Uint8Array<ArrayBuffer> (juga menjamin backing
  // ArrayBuffer yang dituntut BlobPart). Salinan sekali, isi byte sama.
  const buffer = pinZipEntryTimestamps(new Uint8Array(rawBuffer), wb.created);
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const today = new Date().toISOString().substring(0, 10);
  const fileName =
    preset === FIVE_SHEET_PRESET_ID
      ? `EZRAB_RAB-5SHEET_${sanitizeFileName(project.name || 'Proyek')}_${sanitizeFileName(project.currentVersion || 'Rev00')}_${today}.xlsx`
      : generateExportFileName(
          preset,
          project.name,
          project.currentVersion,
          today
        );

  // Trigger download if running in browser
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    saveAs(blob, fileName);
  }

  return blob;
}

/**
 * Master Enterprise Excel Export Engine
 * Generates presentation-ready, editorial-standard construction workbooks.
 */
export async function exportRABToProfessionalExcel(
  project: Project,
  company: Company,
  userOptions?: Partial<ExportPackageOptions> | Partial<ExcelExportOptions>
): Promise<Blob> {
  const options = userOptions || {};
  // W3 Laporan: identitas lewat resolver kanonis (M-01) — lokasi/klien
  // dari Info Proyek (province/cityRegency/ownerName) tampil sama
  // seperti dari form; tidak ada lagi karangan 'Klien Proyek'.
  const identity = resolveProjectIdentity(project as any);
  /* P6 (P5-O6): kedua bentuk opsi kini membawa preset: ExportPresetId,
   * jadi tidak ada lagi cast any untuk membaca preset. */
  const preset: ExportPresetId = options.preset || 'COMPLETE_PACKAGE';
  const useLiveFormulas = options.useLiveFormulas !== false;

  const wb = new ExcelJS.Workbook();
  // Spesifikasi grafik Kurva S diisi saat sheet 13 dibangun (data yang
  // sama dengan tabelnya), disuntikkan di finalizeWorkbook.
  let kurvaSChartSpec: KurvaSChartSpec | null = null;
  wb.creator = company.name ? `${company.name} (via EZRAB PRO)` : 'EZRAB PRO';
  wb.lastModifiedBy = company.leadEstimatorName || '';
  wb.created = new Date();
  wb.modified = new Date();
  wb.properties.date1904 = false;
  wb.calcProperties.fullCalcOnLoad = true;

  // 0. NORMALIZE SECTIONS & COMPUTE EXACT COST SUMMARY
  // Ensures robust calculation, zero undefined references, and 100% mathematical parity across Excel, PDF, and UI.
  const normalizedSections = UnifiedProjectEngine.normalizeSections(project);
  const costSummary = UnifiedProjectEngine.computeCostSummaryFromSections(project, normalizedSections);

  // P0 ekspor 2026-10-26: ringkasan harga digating STATUS (priceIntegrity),
  // dipakai semua sheet untuk total per seksi, label PARSIAL, dan validasi.
  // costSummary.directCost/grandTotal sudah digating di
  // computeCostSummaryFromSections; ringkasan ini menambah hitungan item
  // tanpa harga + per-bucket (resmi/pasar/manual/lainnya).
  const exportSummary = summarizeExportSections(normalizedSections as any);
  const exportPartialNote = exportTotalNote(exportSummary);

  // =========================================================================
  // P5: PRESET RAB 5 SHEET — cabang lebih awal, sebelum pembangunan 16-sheet.
  // Snapshot dibekukan di sini (atau dipakai snapshot pemanggil), lalu
  // builder preset membaca SNAPSHOT SAJA — bukan state live. Jalur
  // 16-sheet di bawah tidak tersentuh preset ini.
  // =========================================================================
  if (preset === FIVE_SHEET_PRESET_ID) {
    const providedSnapshot = (options as Partial<ExcelExportOptions>).snapshot;
    const snapshot =
      providedSnapshot ??
      freezeRabSnapshot(project, normalizedSections, costSummary, exportSummary, {
        actor: 'demo/anonim',
        estimateVersions: (options as Partial<ExcelExportOptions>).estimateVersions,
      });
    // Determinisme byte: tanggal workbook mengikuti snapshot (bukan jam
    // ekspor), sehingga ekspor ulang atas snapshot yang sama menghasilkan
    // byte yang sama.
    wb.created = new Date(snapshot.createdAt);
    wb.modified = new Date(snapshot.createdAt);
    buildFiveSheetWorkbook(wb, snapshot, company, {
      useLiveFormulas,
      sourceText: buildExcelSourceText,
      projectMeta: {
        location: identity.location,
        clientName: identity.clientName,
        buildingType: project.buildingType as string | undefined,
        buildingArea: project.buildingArea,
      },
    });
    return finalizeWorkbook(wb, preset, project);
  }

  const taxPercent = costSummary.taxPercent ?? 11;
  // Batch 4 (addendum A5): PPh figures come from the canonical computed summary.
  // The previous source (stale project.costSummary cache, defaulting to an
  // invented 1.75%) plus a direct-cost recompute made exported workbooks show
  // a PPh the project never enabled, on a base the engine never uses.
  const pphPercent = costSummary.pphPercent ?? 0;
  const pphAmount = costSummary.pphAmount || 0;
  /* Fallback tampilan selaras keputusan fallback 0% owner 2026-11-08
   * (compute di atas selalu mengembalikan angka, jadi fallback ini
   * praktis tidak terpicu). */
  const overheadPercent = costSummary.overheadPercent ?? 0;
  const profitPercent = costSummary.profitPercent ?? 0;
  // Audit Area A (2026-12-02): masukan tangga formula setara mesin
  // (exportLadder) — flag pajak opt-in, kontingensi/markup, basis O&P
  // tanpa item HSP, dan faktor pajak proporsional dari item ekspor.
  const contingencyPercent = costSummary.contingencyPercent ?? 0;
  const directorMarkupPercent = costSummary.directorMarkupPercent ?? 0;
  const ppnEnabled = costSummary.ppnEnabled === true;
  const pphEnabled = costSummary.pphEnabled === true;
  const ladderItems = normalizedSections.flatMap((s) => s.items) as any[];
  const ladderHspExempt = hspExemptAmount(ladderItems);
  const ladderPpnFactor = taxableFactor(ladderItems, 'taxIncludedPpn');
  const ladderPphFactor = taxableFactor(ladderItems, 'taxIncludedPph');
  const hasContingencyRow = contingencyPercent > 0;
  const hasMarkupRow = directorMarkupPercent > 0;
  // Perbaikan final: HAPUS fabrikasi Rp1. Bila seluruh item tanpa harga,
  // total berharga = 0 (jujur) dan sel display memakai teks HARGA BELUM
  // TERSEDIA (lihat noPricedTotal di bawah). Guard pembagi internal tetap
  // memakai || 1 di tempatnya masing-masing (tidak pernah ditampilkan
  // sebagai total).
  const grandTotal = costSummary.grandTotal ?? 0;
  const noPricedTotal = exportSummary.pricedCount === 0;
  const directCost = costSummary.directCost || grandTotal;

  const isBoqMc0Only = preset === 'BOQ_MC0';

  // Coordinate tracking for formulas between Detail and Rekap
  const sectionCoordinates: Record<string, { startRow: number; endRow: number; subtotalRow: number }> = {};
  let rabDetailCurRow = 6;

  normalizedSections.forEach((sec) => {
    rabDetailCurRow++; // Group Header Row
    const itmStart = rabDetailCurRow;
    // Audit Area A (2026-12-02): pra-hitung koordinat harus meniru
    // render persis — seksi kosong tidak menulis baris item, jadi
    // Math.max(...,1) lama menggeser subtotalRow satu baris (tautan
    // rekap menunjuk baris salah + SUM rentang terbalik).
    rabDetailCurRow += sec.items.length;
    const itmEnd = rabDetailCurRow - 1;
    const subtotalRow = rabDetailCurRow;
    sectionCoordinates[sec.code] = { startRow: itmStart, endRow: itmEnd, subtotalRow };
    rabDetailCurRow++; // Subtotal Row
    rabDetailCurRow++; // Empty Spacer Row
  });

  const rabDetailDirectCostRow = rabDetailCurRow;
  const rabDetailOverheadRow = rabDetailDirectCostRow + 1;
  const rabDetailProfitRow = rabDetailDirectCostRow + 2;
  // Audit Area A (2026-12-02): baris kontingensi/markup hanya bila
  // persennya > 0 — tanpa baris ini formula subtotal menghilangkan
  // kedua komponen saat Excel menghitung ulang.
  const rabDetailContingencyRow = hasContingencyRow ? rabDetailProfitRow + 1 : null;
  const rabDetailMarkupRow = hasMarkupRow
    ? (rabDetailContingencyRow ?? rabDetailProfitRow) + 1
    : null;
  const rabDetailSubtotalPreTaxRow =
    (rabDetailMarkupRow ?? rabDetailContingencyRow ?? rabDetailProfitRow) + 1;
  const rabDetailTaxRow = rabDetailSubtotalPreTaxRow + 1;
  const rabDetailPphRow = rabDetailTaxRow + 1;
  const rabDetailGrandTotalRow = rabDetailPphRow + 1;

  // =========================================================================
  // 0. SHEET: 00_Validasi (Data Integrity & Compliance Audit Sheet)
  // =========================================================================
  if (shouldIncludeSheet('validation', options)) {
    const wsVal = wb.addWorksheet('00_Validasi', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsVal, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'LEMBAR VALIDASI INTEGRITAS DATA & FORMULA',
      revision: project.currentVersion,
    });

    wsVal.columns = [
      { width: 4 },  // Margin
      { width: 6 },  // No
      { width: 28 }, // Parameter Audit
      { width: 16 }, // Status
      { width: 24 }, // Nilai Uji / Temuan
      { width: 34 }, // Keterangan & Rekomendasi
    ];

    wsVal.mergeCells('B2:F2');
    wsVal.getCell('B2').value = 'LEMBAR VALIDASI & INTEGRITAS DOKUMEN ESTIMASI (AUDIT ENGINE)';
    wsVal.getCell('B2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsVal.mergeCells('B3:F3');
    wsVal.getCell('B3').value = `Proyek: ${project.name} • Waktu Audit: ${new Date().toLocaleString('id-ID')} • Versi: ${project.currentVersion || 'Rev 00'}`;
    wsVal.getCell('B3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    const vHead = wsVal.getRow(5);
    vHead.values = ['', 'NO', 'PARAMETER PEMERIKSAAN', 'STATUS', 'NILAI TERVERIFIKASI', 'KETERANGAN TEKNIS'];
    vHead.height = 24;
    for (let c = 2; c <= 6; c++) {
      const cell = vHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const totalRabItemsCount = normalizedSections.reduce((s, sec) => s + sec.items.length, 0);
    // P0 ekspor 2026-10-26: pisahkan HARGA BELUM TERSEDIA dari harga Rp0
    // valid — sebelumnya keduanya tercampur dalam satu WARNING "Harga 0"
    // (unitPrice <= 0), sehingga sentinel unresolved tampak seperti harga
    // nol dan harga nol valid tampak seperti masalah.
    const unresolvedCostItems = normalizedSections.reduce(
      (n, sec) => n + sec.items.filter((it: any) => !isExportPriceValid(it)).length,
      0
    );
    const validZeroCostItems = normalizedSections.reduce(
      (n, sec) => n + sec.items.filter((it: any) => isExportPriceValid(it) && Number(it.unitPrice) === 0).length,
      0
    );
    const hasZeroCostItems = normalizedSections.some((sec) => sec.items.some((it) => (it.volume || 0) <= 0 || (it.unitPrice || 0) <= 0));
    const scheduleCheck = UnifiedProjectEngine.validateScheduleReadiness(project, (project as any).scheduleTasks || []);

    // Fast Track H-04: bobot WBS DIHITUNG dari total berharga tiap seksi
    // terhadap Direct Cost — definisi bobot yang sama dengan kolom
    // Bobot % sheet 03_Estimate_Summary (secTotal / directCost) — bukan
    // literal '100.00%'. Bila tidak ada total berharga, jumlah bobot
    // tidak dapat dihitung (TIDAK DIPERIKSA, bukan PASS palsu).
    const wbsWeightSumPct = directCost > 0
      ? (exportSummary.pricedTotal / directCost) * 100
      : null;
    const wbsWeightOk = wbsWeightSumPct != null && Math.abs(wbsWeightSumPct - 100) <= 0.01;

    // Fast Track H-04: dua baris dihapus dari array di bawah karena tidak
    // pernah diukur — 'Konsistensi Grand Total (Excel/PDF)' (ekspor Excel
    // tidak pernah menghasilkan/membandingkan PDF) dan 'Integritas
    // Formula Matematika' (tidak ada formula yang dievaluasi). Baris
    // 'Kelompok Pekerjaan (WBS)' kini mencatat apa yang benar-benar
    // diperiksa (jumlah divisi), bukan klaim standar Permen PUPR.
    const validationParams = [
      {
        param: 'Kelengkapan Item Pekerjaan (RAB)',
        status: totalRabItemsCount > 0 ? 'PASS' : 'ERROR',
        val: `${totalRabItemsCount} Item Terdaftar`,
        notes: totalRabItemsCount > 0 ? 'Seluruh rincian volume & satuan terdaftar lengkap.' : 'Item RAB kosong.',
      },
      {
        param: 'Kelompok Pekerjaan (WBS)',
        status: normalizedSections.length > 0 ? 'PASS' : 'ERROR',
        val: `${normalizedSections.length} Divisi WBS`,
        notes: 'Jumlah divisi WBS terdaftar; kesesuaian kode terhadap Permen PUPR tidak diperiksa.',
      },
      {
        param: 'Integritas Volume & Harga Satuan',
        status: unresolvedCostItems > 0 ? 'WARNING' : 'PASS',
        val: unresolvedCostItems > 0
          ? `${unresolvedCostItems} item HARGA BELUM TERSEDIA (bukan Rp0)`
          : (validZeroCostItems > 0 ? `${validZeroCostItems} item harga Rp0 valid` : 'Valid Tanpa Nilai Kosong'),
        notes: unresolvedCostItems > 0
          ? 'Item tersebut tidak termasuk dalam total; periksa sheet 05_RAB_Detail (harga ditandai HARGA BELUM TERSEDIA, bukan Rp0).'
          : (hasZeroCostItems ? 'Periksa item tanpa volume pada sheet 05_RAB_Detail.' : 'Seluruh baris memiliki volume & harga positif.'),
      },
      {
        param: 'Total Akumulasi Bobot WBS',
        status: wbsWeightSumPct == null ? 'TIDAK DIPERIKSA' : (wbsWeightOk ? 'PASS' : 'WARNING'),
        val: wbsWeightSumPct == null ? 'Tidak dapat dihitung' : `${wbsWeightSumPct.toFixed(2)}%`,
        notes: wbsWeightSumPct == null
          ? 'Tidak ada total berharga sebagai pembagi bobot.'
          : 'Jumlah bobot seksi dihitung dari total berharga tiap seksi terhadap Direct Cost.',
      },
      {
        param: 'Kesiapan Data Jadwal & Kurva-S',
        status: scheduleCheck.isReady ? 'PASS' : 'DATA INCOMPLETE',
        val: scheduleCheck.isReady ? 'Jadwal Siap & Lengkap' : 'Jadwal Belum Dikonfigurasi',
        notes: scheduleCheck.isReady ? 'Durasi dan minggu pelaksanaan valid.' : (scheduleCheck.reason || 'Lengkapi jadwal di menu Manajemen Proyek.'),
      },
    ];

    validationParams.forEach((vp, idx) => {
      const r = 6 + idx;
      wsVal.getCell(`B${r}`).value = idx + 1;
      wsVal.getCell(`C${r}`).value = vp.param;
      wsVal.getCell(`C${r}`).font = FONT_HIERARCHY.BODY_BOLD;
      
      wsVal.getCell(`D${r}`).value = vp.status;
      wsVal.getCell(`D${r}`).alignment = { horizontal: 'center' };
      wsVal.getCell(`D${r}`).font = {
        name: FONT_FAMILY,
        size: 9.5,
        bold: true,
        color: {
          argb: vp.status === 'PASS' ? EXCEL_COLORS.TEXT_SUCCESS : vp.status === 'WARNING' ? 'FFD97706' : 'FFDC2626',
        },
      };

      wsVal.getCell(`E${r}`).value = vp.val;
      wsVal.getCell(`E${r}`).font = FONT_HIERARCHY.BODY;

      wsVal.getCell(`F${r}`).value = vp.notes;
      wsVal.getCell(`F${r}`).font = FONT_HIERARCHY.BODY_MUTED;

      for (let c = 2; c <= 6; c++) {
        wsVal.getCell(r, c).border = { bottom: BORDER_THIN_LIGHT };
      }
    });
  }

  // =========================================================================
  // 1. SHEET: 01_Cover
  // =========================================================================
  if (shouldIncludeSheet('cover', options)) {
    const wsCover = wb.addWorksheet('01_Cover', {
      views: [{ showGridLines: false }],
    });

    applyPrintSetup(wsCover, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'COVER DOKUMEN PROYEK',
      revision: project.currentVersion,
    });

    wsCover.columns = [
      { width: 4 },  // A (Left Margin)
      { width: 18 }, // B
      { width: 22 }, // C
      { width: 22 }, // D
      { width: 18 }, // E
      { width: 4 },  // F (Right Margin)
    ];

    // Top Brand Sub-header
    wsCover.mergeCells('B2:E2');
    wsCover.getCell('B2').value = (company.name || '-').toUpperCase();
    wsCover.getCell('B2').font = { name: FONT_FAMILY, size: 11, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE } };

    wsCover.mergeCells('B3:E3');
    wsCover.getCell('B3').value = `${company.address || '-'} • Telp: ${company.phone || '-'} • NPWP: ${company.taxNumber || '-'}`;
    wsCover.getCell('B3').font = { name: FONT_FAMILY, size: 8.5, color: { argb: EXCEL_COLORS.SLATE_MUTED } };

    // Divider Line
    wsCover.mergeCells('B4:E4');
    wsCover.getCell('B4').border = { bottom: BORDER_MEDIUM_DARK };

    // Document Type Banner
    const docTitleMap: Record<ExportPresetId, string> = {
      RAB: 'RENCANA ANGGARAN BIAYA (RAB)',
      BOQ: 'BILL OF QUANTITIES (BOQ)',
      RAB_BOQ: 'RAB & BILL OF QUANTITIES',
      RAB_BOQ_AHSP: 'DOKUMEN EVALUASI TEKNIS & RAB',
      BOQ_MC0: 'BOQ MC-0 (BASELINE QUANTITY SCHEDULE)',
      TENDER_PACKAGE: 'DOKUMEN PENAWARAN TENDER KONSTRUKSI',
      COMPLETE_PACKAGE: 'COMPLETE PROJECT ESTIMATE PACKAGE',
      CUSTOM: 'DOKUMEN ANGGARAN & KUANTITAS PROYEK',
      /* P6 (P5-O6): entri kelengkapan tipe — jalur 5 sheet bercabang
       * sebelum pembangunan cover 16-sheet, jadi nilai ini tidak
       * terpakai di runtime. */
      FIVE_SHEET_RAB: 'RENCANA ANGGARAN BIAYA — PAKET 5 SHEET',
      /* D-75 (Batch F): judul cover bila preset rekap dipanggil dengan
       * cover ikut dipilih (lewat modal, cover tidak termasuk — preset
       * ini hanya Ringkasan + Rekapitulasi). */
      RECAP_ONLY: 'REKAPITULASI RENCANA ANGGARAN BIAYA (RAB)',
    };
    const mainDocTitle = docTitleMap[preset] || 'DOKUMEN ESTIMASI PROYEK';

    wsCover.mergeCells('B7:E7');
    wsCover.getCell('B7').value = mainDocTitle;
    wsCover.getCell('B7').font = { name: FONT_FAMILY, size: 14, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE_DARK } };

    // Project Name (Large & Editorial)
    wsCover.mergeCells('B9:E10');
    wsCover.getCell('B9').value = project.name.toUpperCase();
    wsCover.getCell('B9').font = { name: FONT_FAMILY, size: 18, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };
    wsCover.getCell('B9').alignment = { vertical: 'middle', wrapText: true };

    // Two-Column Project Identity Cards on Cover
    wsCover.getCell('B12').value = 'LOKASI PEKERJAAN';
    wsCover.getCell('B12').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
    wsCover.mergeCells('B13:C13');
    wsCover.getCell('B13').value = identity.location || 'Belum diisi';
    wsCover.getCell('B13').font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };

    wsCover.getCell('D12').value = 'PEMILIK / KLIEN';
    wsCover.getCell('D12').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
    wsCover.mergeCells('D13:E13');
    wsCover.getCell('D13').value = identity.clientName || 'Belum diisi';
    wsCover.getCell('D13').font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };

    wsCover.getCell('B15').value = 'NOMOR DOKUMEN';
    wsCover.getCell('B15').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
    wsCover.mergeCells('B16:C16');
    wsCover.getCell('B16').value = project.projectNumber || 'Belum diisi';
    wsCover.getCell('B16').font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };

    wsCover.getCell('D15').value = 'STATUS REVISI & TANGGAL';
    wsCover.getCell('D15').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
    wsCover.mergeCells('D16:E16');
    wsCover.getCell('D16').value = `${project.currentVersion || 'Rev 00'} • ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    wsCover.getCell('D16').font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };

    // MASTER PRICING §12: Basis Harga — mode harga proyek (§10) + pin
    // AHSP / harga master yang berlaku. Pin '(default)' = default
    // legacy, bukan pin tercatat pada versi estimasi aktif.
    const pricingState = effectiveProjectPricingStateForProject(
      project,
      (options as Partial<ExcelExportOptions>).estimateVersions ?? null,
    );
    wsCover.getCell('B17').value = 'BASIS HARGA';
    wsCover.getCell('B17').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
    wsCover.mergeCells('B18:E18');
    wsCover.getCell('B18').value = formatPricingBasisLabel(pricingState);
    wsCover.getCell('B18').font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };
    wsCover.getCell('B18').alignment = { wrapText: true };
    wsCover.getRow(18).height = 28;

    // Executive Cost Card (ONLY for non-MC0 packages)
    if (!isBoqMc0Only) {
      wsCover.mergeCells('B19:E19');
      wsCover.getCell('B19').value = exportSummary.isPartial
        ? `TOTAL ESTIMASI ANGGARAN BIAYA (RAB) — PARSIAL (${exportSummary.unpricedCount} item belum memiliki harga)`
        : 'TOTAL ESTIMASI ANGGARAN BIAYA (RAB)';
      wsCover.getCell('B19').font = { name: FONT_FAMILY, size: 9, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE } };
      wsCover.getCell('B19').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SUBTLE_BLUE } };
      wsCover.getCell('B19').alignment = { horizontal: 'center' };

      wsCover.mergeCells('B20:E21');
      wsCover.getCell('B20').value = noPricedTotal ? 'HARGA BELUM TERSEDIA' : grandTotal;
      wsCover.getCell('B20').numFmt = NUMBER_FORMATS.CURRENCY;
      wsCover.getCell('B20').font = { name: FONT_FAMILY, size: 20, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE_DARK } };
      wsCover.getCell('B20').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SUBTLE_BLUE } };
      wsCover.getCell('B20').alignment = { vertical: 'middle', horizontal: 'center' };

      wsCover.mergeCells('B22:E22');
      wsCover.getCell('B22').value = noPricedTotal ? 'Terbilang: HARGA BELUM TERSEDIA' : `Terbilang: ${terbilangIndo(grandTotal)}`;
      wsCover.getCell('B22').font = { name: FONT_FAMILY, size: 8.5, italic: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
      wsCover.getCell('B22').alignment = { horizontal: 'center' };
    } else {
      // For BOQ MC-0: Baseline notice
      wsCover.mergeCells('B19:E21');
      wsCover.getCell('B19').value = 'BASELINE MEASURED QUANTITY (MC-0)\nJadwal Kuantitas Pengukuran Fisik Lapangan 0%\n(Diterbitkan Khusus Monitoring Volume & Verifikasi Lapangan Tanpa Nilai Finansial)';
      wsCover.getCell('B19').font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: EXCEL_COLORS.SLATE_BODY } };
      wsCover.getCell('B19').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
      wsCover.getCell('B19').alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }

    // Signature Block at Bottom
    applySignatureBlock(wsCover, 26, 'B', 'C', 'E', (options as any).signatures);
  }

  // =========================================================================
  // 2. SHEET: 02_Project_Info
  // =========================================================================
  if (shouldIncludeSheet('projectInfo', options)) {
    const wsInfo = wb.addWorksheet('02_Project_Info', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsInfo, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'INFORMASI TEKNIS & PARAMETER PROYEK',
      revision: project.currentVersion,
    });

    wsInfo.columns = [
      { width: 4 },  // Margin
      { width: 24 }, // Field A
      { width: 32 }, // Value A
      { width: 6 },  // Spacer
      { width: 24 }, // Field B
      { width: 32 }, // Value B
    ];

    wsInfo.mergeCells('B2:F2');
    wsInfo.getCell('B2').value = 'INFORMASI & PARAMETER TEKNIS PROYEK';
    wsInfo.getCell('B2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsInfo.mergeCells('B3:F3');
    wsInfo.getCell('B3').value = 'Data identitas fisik bangunan, legalitas kepemilikan, dan parameter finansial estimasi.';
    wsInfo.getCell('B3').font = FONT_HIERARCHY.BODY_MUTED;

    // Subheaders
    wsInfo.mergeCells('B5:C5');
    wsInfo.getCell('B5').value = 'A. IDENTITAS & LOKASI PROYEK';
    wsInfo.getCell('B5').font = FONT_HIERARCHY.SUBSECTION_TITLE;
    wsInfo.getCell('B5').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };

    wsInfo.mergeCells('E5:F5');
    wsInfo.getCell('E5').value = 'B. PARAMETER FINANSIAL & ACUAN';
    wsInfo.getCell('E5').font = FONT_HIERARCHY.SUBSECTION_TITLE;
    wsInfo.getCell('E5').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };

    /* Fallback jujur di ekspor dokumen (owner 2026-10-27): nilai kosong
     * TIDAK diganti data karangan. Nomor registrasi karangan, luas 250
     * karangan, tanggal hari ini, dan lokasi contoh dihapus — semuanya
     * menjadi "Belum diisi". Placeholder generik ('Klien Proyek',
     * 'Rumah Tinggal Modern', '-') dipertahankan karena itu label,
     * bukan data spesifik yang menyerupai milik pengguna. */
    const leftData = [
      ['Nama Proyek', project.name || 'Belum diisi'],
      ['Nomor Registrasi', project.projectNumber || 'Belum diisi'],
      ['Pemilik / Klien', identity.clientName || 'Belum diisi'],
      ['Tipe Bangunan', project.buildingType || 'Rumah Tinggal Modern'],
      ['Luas Bangunan', project.buildingArea ? `${project.buildingArea} m²` : 'Belum diisi'],
      ['Lokasi Pekerjaan', identity.location || 'Belum diisi'],
      ['Tanggal Mulai', project.startDate || 'Belum diisi'],
      ['Target Selesai', project.targetDate || '-'],
    ];

    const rightData = [
      ['Tahun Anggaran', `${new Date().getFullYear()}`],
      ['Versi Dokumen', project.currentVersion || 'Rev 00'],
      ['Overhead Cost (%)', `${overheadPercent}%`],
      ['Profit Margin (%)', `${profitPercent}%`],
      // Audit Area A (2026-12-02): tarif pajak nonaktif tidak
      // ditampilkan sebagai tarif berlaku (11% default mesin).
      ['Pajak PPN (%)', ppnEnabled ? `${taxPercent}%` : 'Nonaktif'],
      ['Pajak PPh (%)', pphEnabled ? `${pphPercent}%` : 'Nonaktif'],
      ['Standar Acuan AHSP', 'Permen PUPR / SNI 2024-2026'],
      ['Metode Perhitungan', 'Analisa Harga Satuan Resmi PUPR'],
    ];

    for (let i = 0; i < Math.max(leftData.length, rightData.length); i++) {
      const r = 7 + i;
      if (leftData[i]) {
        wsInfo.getCell(`B${r}`).value = leftData[i][0];
        wsInfo.getCell(`B${r}`).font = FONT_HIERARCHY.BODY_BOLD;
        wsInfo.getCell(`C${r}`).value = leftData[i][1];
        wsInfo.getCell(`C${r}`).font = FONT_HIERARCHY.BODY;
        wsInfo.getCell(`B${r}`).border = { bottom: BORDER_THIN_LIGHT };
        wsInfo.getCell(`C${r}`).border = { bottom: BORDER_THIN_LIGHT };
      }
      if (rightData[i]) {
        wsInfo.getCell(`E${r}`).value = rightData[i][0];
        wsInfo.getCell(`E${r}`).font = FONT_HIERARCHY.BODY_BOLD;
        wsInfo.getCell(`F${r}`).value = rightData[i][1];
        wsInfo.getCell(`F${r}`).font = FONT_HIERARCHY.BODY;
        wsInfo.getCell(`E${r}`).border = { bottom: BORDER_THIN_LIGHT };
        wsInfo.getCell(`F${r}`).border = { bottom: BORDER_THIN_LIGHT };
      }
    }
  }

  // =========================================================================
  // 3. SHEET: 03_Estimate_Summary
  // =========================================================================
  if (shouldIncludeSheet('estimateSummary', options) && !isBoqMc0Only) {
    const wsSum = wb.addWorksheet('03_Estimate_Summary', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsSum, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'RINGKASAN EKSEKUTIF ESTIMASI (SUMMARY)',
      revision: project.currentVersion,
    });

    wsSum.columns = [
      { width: 4 },  // Margin
      { width: 8 },  // No
      { width: 14 }, // Kode
      { width: 36 }, // Divisi / Uraian
      { width: 22 }, // Jumlah Biaya
      { width: 14 }, // Bobot %
    ];

    wsSum.mergeCells('B2:F2');
    wsSum.getCell('B2').value = 'RINGKASAN EKSEKUTIF ESTIMASI BIAYA';
    wsSum.getCell('B2').font = FONT_HIERARCHY.SECTION_TITLE;

    // 4 Key Metric Cards
    const cards = [
      { label: 'BIAYA LANGSUNG (DIRECT)', val: directCost },
      { label: 'OVERHEAD & PROFIT', val: (costSummary.overheadAmount || 0) + (costSummary.profitAmount || 0) },
      { label: 'TOTAL PAJAK (PPN+PPH)', val: (costSummary.taxAmount || 0) + pphAmount },
      { label: exportSummary.isPartial ? 'GRAND TOTAL RAB (PARSIAL)' : 'GRAND TOTAL RAB', val: grandTotal },
    ];

    cards.forEach((c, idx) => {
      const colLetter = ['B', 'C', 'D', 'E'][idx];
      wsSum.getCell(`${colLetter}4`).value = c.label;
      wsSum.getCell(`${colLetter}4`).font = { name: FONT_FAMILY, size: 8, bold: true, color: { argb: EXCEL_COLORS.SLATE_MUTED } };
      wsSum.getCell(`${colLetter}5`).value = c.val;
      wsSum.getCell(`${colLetter}5`).numFmt = NUMBER_FORMATS.CURRENCY;
      wsSum.getCell(`${colLetter}5`).font = { name: FONT_FAMILY, size: 11, bold: true, color: { argb: idx === 3 ? EXCEL_COLORS.PRIMARY_BLUE : EXCEL_COLORS.NAVY_DARK } };
      wsSum.getCell(`${colLetter}4`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_LIGHT } };
      wsSum.getCell(`${colLetter}5`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_LIGHT } };
      wsSum.getCell(`${colLetter}4`).border = { top: BORDER_THIN_MEDIUM, left: BORDER_THIN_MEDIUM, right: BORDER_THIN_MEDIUM };
      wsSum.getCell(`${colLetter}5`).border = { bottom: BORDER_THIN_MEDIUM, left: BORDER_THIN_MEDIUM, right: BORDER_THIN_MEDIUM };
    });

    // Breakdown Table Header
    wsSum.mergeCells('B8:F8');
    wsSum.getCell('B8').value = 'A. DISTRIBUSI ANGGARAN BIAYA PER KELOMPOK KERJA (WBS)';
    wsSum.getCell('B8').font = FONT_HIERARCHY.SUBSECTION_TITLE;

    const bHeadRow = wsSum.getRow(9);
    bHeadRow.values = ['', 'NO', 'KODE WBS', 'KELOMPOK PEKERJAAN', 'JUMLAH BIAYA (RP)', 'BOBOT (%)'];
    bHeadRow.height = 24;
    for (let c = 2; c <= 6; c++) {
      const cell = bHeadRow.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: c === 4 ? 'left' : 'center' };
    }

    const totRow = 10 + normalizedSections.length;
    normalizedSections.forEach((sec, idx) => {
      const r = 10 + idx;
      // P0 ekspor 2026-10-26: total seksi digating status, bukan jumlah
      // totalPrice mentah (total basi item UNRESOLVED ikut bocor sebelumnya).
      // L-01: fallback subtotal seksi digating status (exportItemAmount) — totalPrice mentah item UNRESOLVED/negatif tidak bocor.
      const secTotal = exportSummary.sections[idx]?.pricedTotal ?? sec.items.reduce((s, itm) => s + (exportItemAmount(itm as any) ?? 0), 0);
      const weight = secTotal / (directCost || 1);

      wsSum.getCell(`B${r}`).value = idx + 1;
      wsSum.getCell(`C${r}`).value = sec.code;
      wsSum.getCell(`D${r}`).value = sec.name;
      wsSum.getCell(`E${r}`).value = secTotal;
      wsSum.getCell(`E${r}`).numFmt = NUMBER_FORMATS.CURRENCY;
      if (useLiveFormulas) {
        wsSum.getCell(`F${r}`).value = { formula: `E${r}/$E$${totRow}`, result: weight };
      } else {
        wsSum.getCell(`F${r}`).value = weight;
      }
      wsSum.getCell(`F${r}`).numFmt = NUMBER_FORMATS.PERCENT;

      for (let c = 2; c <= 6; c++) {
        wsSum.getCell(r, c).border = { bottom: BORDER_THIN_LIGHT };
        wsSum.getCell(r, c).font = FONT_HIERARCHY.BODY;
      }
    });

    wsSum.getCell(`B${totRow}`).value = '';
    wsSum.getCell(`C${totRow}`).value = '';
    wsSum.getCell(`D${totRow}`).value = exportSummary.isPartial
      ? `TOTAL BIAYA LANGSUNG (DIRECT COST) — PARSIAL (${exportSummary.unpricedCount} item belum memiliki harga)`
      : 'TOTAL BIAYA LANGSUNG (DIRECT COST)';
    wsSum.getCell(`D${totRow}`).font = FONT_HIERARCHY.BODY_BOLD;
    if (useLiveFormulas) {
      const sumRange = totRow > 10 ? `E10:E${totRow - 1}` : `E10`;
      wsSum.getCell(`E${totRow}`).value = { formula: `SUM(${sumRange})`, result: directCost };
      wsSum.getCell(`F${totRow}`).value = { formula: `SUM(F10:F${totRow - 1})`, result: 1.0 };
    } else {
      wsSum.getCell(`E${totRow}`).value = directCost;
      wsSum.getCell(`F${totRow}`).value = 1.0;
    }
    wsSum.getCell(`E${totRow}`).numFmt = NUMBER_FORMATS.CURRENCY;
    wsSum.getCell(`E${totRow}`).font = FONT_HIERARCHY.BODY_BOLD;
    wsSum.getCell(`F${totRow}`).numFmt = NUMBER_FORMATS.PERCENT;
    wsSum.getCell(`F${totRow}`).font = FONT_HIERARCHY.BODY_BOLD;

    for (let c = 2; c <= 6; c++) {
      wsSum.getCell(totRow, c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_DOUBLE_DARK };
      wsSum.getCell(totRow, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
    }
  }

  // =========================================================================
  // 4. SHEET: 04_RAB_Recapitulation
  // =========================================================================
  if (shouldIncludeSheet('rabRecap', options) && !isBoqMc0Only) {
    const wsRecap = wb.addWorksheet('04_RAB_Recapitulation', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsRecap, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'REKAPITULASI RENCANA ANGGARAN BIAYA',
      revision: project.currentVersion,
    });

    wsRecap.columns = [
      { width: 4 },  // Margin
      { width: 6 },  // No
      { width: 14 }, // Kode
      { width: 44 }, // Kelompok Pekerjaan
      { width: 24 }, // Jumlah Biaya
      { width: 14 }, // Bobot %
    ];

    wsRecap.mergeCells('B2:F2');
    wsRecap.getCell('B2').value = 'REKAPITULASI RENCANA ANGGARAN BIAYA (RAB)';
    wsRecap.getCell('B2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsRecap.mergeCells('B3:F3');
    wsRecap.getCell('B3').value = `Proyek: ${project.name} • Lokasi: ${identity.location || 'Belum diisi'} • Rev: ${project.currentVersion || 'Rev 00'}`;
    wsRecap.getCell('B3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    const rHead = wsRecap.getRow(5);
    rHead.values = ['', 'NO', 'KODE', 'URAIAN KELOMPOK PEKERJAAN', 'JUMLAH BIAYA (RP)', 'BOBOT (%)'];
    rHead.height = 24;
    for (let c = 2; c <= 6; c++) {
      const cell = rHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: c === 4 ? 'left' : 'center' };
    }

    const rStart = 6 + normalizedSections.length;
    normalizedSections.forEach((sec, idx) => {
      const r = 6 + idx;
      const coords = sectionCoordinates[sec.code];
      // P0 ekspor 2026-10-26: total seksi digating status (lihat sheet ringkasan).
      // L-01: fallback subtotal seksi digating status (exportItemAmount) — totalPrice mentah item UNRESOLVED/negatif tidak bocor.
      const secTotal = exportSummary.sections[idx]?.pricedTotal ?? sec.items.reduce((s, itm) => s + (exportItemAmount(itm as any) ?? 0), 0);

      wsRecap.getCell(`B${r}`).value = idx + 1;
      wsRecap.getCell(`C${r}`).value = sec.code;
      wsRecap.getCell(`D${r}`).value = sec.name;

      if (useLiveFormulas && coords && shouldIncludeSheet('rabDetail', options)) {
        wsRecap.getCell(`E${r}`).value = { formula: `'05_RAB_Detail'!G${coords.subtotalRow}`, result: secTotal };
      } else {
        wsRecap.getCell(`E${r}`).value = secTotal;
      }
      wsRecap.getCell(`E${r}`).numFmt = NUMBER_FORMATS.CURRENCY;

      if (useLiveFormulas) {
        wsRecap.getCell(`F${r}`).value = { formula: `E${r}/$E$${rStart}`, result: secTotal / (directCost || 1) };
      } else {
        wsRecap.getCell(`F${r}`).value = secTotal / (directCost || 1);
      }
      wsRecap.getCell(`F${r}`).numFmt = NUMBER_FORMATS.PERCENT;

      for (let c = 2; c <= 6; c++) {
        wsRecap.getCell(r, c).border = { bottom: BORDER_THIN_LIGHT };
        wsRecap.getCell(r, c).font = FONT_HIERARCHY.BODY;
      }
    });

    // Summary Block
    const subtotalPreTaxVal = costSummary.subtotalBeforeTax;
    const pphVal = pphAmount;
    const sumRange = rStart > 6 ? `E6:E${rStart - 1}` : `E6`;

    // Audit Area A (2026-12-02): tangga formula setara mesin
    // (exportLadder) — PPN nonaktif tidak lagi muncul saat Excel
    // menghitung ulang, basis O&P mengecualikan item HSP, pajak
    // proporsional, kontingensi/markup punya baris sendiri.
    const recapContingencyRow = hasContingencyRow ? rStart + 3 : null;
    const recapMarkupRow = hasMarkupRow ? (recapContingencyRow ?? rStart + 2) + 1 : null;
    const recapSubtotalRow = (recapMarkupRow ?? recapContingencyRow ?? rStart + 2) + 1;
    const recapPpnRow = recapSubtotalRow + 1;
    const recapPphRow = recapPpnRow + 1;
    const recapGrandRow = recapPphRow + 1;
    const recapLadder = buildLadderFormulas({
      column: 'E',
      directRow: rStart,
      overheadRow: rStart + 1,
      profitRow: rStart + 2,
      contingencyRow: recapContingencyRow,
      markupRow: recapMarkupRow,
      subtotalRow: recapSubtotalRow,
      ppnRow: recapPpnRow,
      pphRow: recapPphRow,
      grandRow: recapGrandRow,
      directFormula: `SUM(${sumRange})`,
      hspExempt: ladderHspExempt,
      overheadPercent,
      profitPercent,
      contingencyPercent,
      directorMarkupPercent,
      ppnEnabled,
      taxPercent,
      ppnFactor: ladderPpnFactor,
      pphEnabled,
      pphPercent,
      pphFactor: ladderPphFactor,
    });

    const summaryRows = [
      { label: 'SUBTOTAL BIAYA PEKERJAAN (A)', formula: recapLadder.direct, val: directCost, bold: true },
      { label: `Biaya Overhead (${overheadPercent}%)`, formula: recapLadder.overhead, val: costSummary.overheadAmount || 0 },
      { label: `Keuntungan / Profit (${profitPercent}%)`, formula: recapLadder.profit, val: costSummary.profitAmount || 0 },
      ...(recapContingencyRow != null
        ? [{ label: `Kontingensi (${contingencyPercent}%)`, formula: recapLadder.contingency as string, val: costSummary.contingencyAmount || 0 }]
        : []),
      ...(recapMarkupRow != null
        ? [{ label: `Markup Direksi (${directorMarkupPercent}%)`, formula: recapLadder.markup as string, val: costSummary.directorMarkupTotal || 0 }]
        : []),
      { label: 'SUBTOTAL SEBELUM PAJAK', formula: recapLadder.subtotal, val: subtotalPreTaxVal, bold: true },
      { label: ppnEnabled ? `Pajak Pertambahan Nilai PPN (${taxPercent}%)` : 'Pajak Pertambahan Nilai PPN (nonaktif)', formula: recapLadder.ppn, val: costSummary.taxAmount || 0 },
      { label: pphEnabled ? `Pajak Penghasilan PPh (${pphPercent}%)` : 'Pajak Penghasilan PPh (nonaktif)', formula: recapLadder.pph, val: pphVal },
      { label: noPricedTotal ? 'TOTAL ESTIMASI ANGGARAN BIAYA (GRAND TOTAL) — HARGA BELUM TERSEDIA' : 'TOTAL ESTIMASI ANGGARAN BIAYA (GRAND TOTAL)', formula: recapLadder.grand, val: grandTotal, isGrandTotal: true },
    ];

    summaryRows.forEach((sr, sIdx) => {
      const curR = rStart + sIdx;
      wsRecap.getCell(`D${curR}`).value = sr.label;
      wsRecap.getCell(`D${curR}`).font = sr.isGrandTotal ? FONT_HIERARCHY.GRAND_TOTAL : sr.bold ? FONT_HIERARCHY.BODY_BOLD : FONT_HIERARCHY.BODY;

      if (useLiveFormulas) {
        wsRecap.getCell(`E${curR}`).value = { formula: sr.formula, result: sr.val };
      } else {
        wsRecap.getCell(`E${curR}`).value = sr.val;
      }
      wsRecap.getCell(`E${curR}`).numFmt = NUMBER_FORMATS.CURRENCY;
      wsRecap.getCell(`E${curR}`).font = sr.isGrandTotal ? FONT_HIERARCHY.GRAND_TOTAL : sr.bold ? FONT_HIERARCHY.BODY_BOLD : FONT_HIERARCHY.BODY;

      if (sr.isGrandTotal) {
        wsRecap.getCell(`F${curR}`).value = 1.0;
        wsRecap.getCell(`F${curR}`).numFmt = NUMBER_FORMATS.PERCENT;
        wsRecap.getCell(`F${curR}`).font = FONT_HIERARCHY.GRAND_TOTAL;

        for (let c = 2; c <= 6; c++) {
          wsRecap.getCell(curR, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SUBTLE_BLUE } };
          wsRecap.getCell(curR, c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_DOUBLE_DARK };
        }
      } else {
        for (let c = 2; c <= 6; c++) {
          wsRecap.getCell(curR, c).border = { bottom: BORDER_THIN_LIGHT };
        }
      }
    });

    // Terbilang Note
    const terbilangRow = rStart + summaryRows.length + 1;
    wsRecap.mergeCells(`B${terbilangRow}:F${terbilangRow}`);
    wsRecap.getCell(`B${terbilangRow}`).value = noPricedTotal ? 'Terbilang: HARGA BELUM TERSEDIA' : `Terbilang: ${terbilangIndo(grandTotal)}`;
    wsRecap.getCell(`B${terbilangRow}`).font = { name: FONT_FAMILY, size: 9.5, italic: true, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };

    // Signatures
    applySignatureBlock(wsRecap, terbilangRow + 3, 'B', 'D', 'F', (options as any).signatures);
  }

  // =========================================================================
  // 5. SHEET: 05_RAB_Detail
  // =========================================================================
  if (shouldIncludeSheet('rabDetail', options) && !isBoqMc0Only) {
    const wsDetail = wb.addWorksheet('05_RAB_Detail', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsDetail, {
      orientation: 'landscape',
      projectName: project.name,
      documentTitle: 'RINCIAN ESTIMASI BIAYA DETAIL',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsDetail.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 44 }, // Uraian
      { width: 12 }, // Volume
      { width: 8 },  // Satuan
      { width: 18 }, // Harga Satuan
      { width: 22 }, // Jumlah
      { width: 10 }, // Bobot %
      { width: 14 }, // Sumber / Keterangan
      // P5-O3 (Batch F): artefak WBS kini dipakai di Sheet 2 legacy —
      // kolom yang sama dengan kolom M preset 5 sheet.
      { width: 42 }, // Traceabilitas WBS
    ];

    wsDetail.mergeCells('A2:J2');
    wsDetail.getCell('A2').value = 'RINCIAN RENCANA ANGGARAN BIAYA (RAB) DETAIL';
    wsDetail.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsDetail.mergeCells('A3:J3');
    wsDetail.getCell('A3').value = `Proyek: ${project.name} • Lokasi: ${identity.location || 'Belum diisi'} • Versi: ${project.currentVersion || 'Rev 00'}`;
    wsDetail.getCell('A3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    const dHead = wsDetail.getRow(5);
    dHead.values = ['NO', 'KODE', 'URAIAN PEKERJAAN', 'VOLUME', 'SAT', 'HARGA SATUAN (RP)', 'JUMLAH HARGA (RP)', 'BOBOT (%)', 'SUMBER', 'TRACEABILITAS WBS'];
    dHead.height = 24;
    for (let c = 1; c <= 10; c++) {
      const cell = dHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : 'center' };
    }

    let detailCurRow = 6;
    normalizedSections.forEach((sec, secIdx) => {
      // Section Header Row
      const sHRow = wsDetail.getRow(detailCurRow);
      sHRow.values = [sec.code, '', sec.name.toUpperCase(), '', '', '', '', '', '', ''];
      sHRow.height = 22;
      for (let c = 1; c <= 10; c++) {
        const cell = sHRow.getCell(c);
        cell.font = FONT_HIERARCHY.WBS_HEADER;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
        cell.border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM };
      }
      detailCurRow++;

      const itmStart = detailCurRow;
      sec.items.forEach((itm, itmIdx) => {
        const iRow = wsDetail.getRow(detailCurRow);
        iRow.getCell(1).value = itmIdx + 1;
        iRow.getCell(2).value = itm.code || `${sec.code}.${itmIdx + 1}`;
        iRow.getCell(3).value = stripChatAiPrefix(itm.description || (itm as any).name || '');
        const numVol = Number(itm.volume) || 0;
        // P0 ekspor 2026-10-26: baris tanpa harga TIDAK ditulis Rp0.
        // Sel harga = teks 'HARGA BELUM TERSEDIA', sel jumlah = '–'
        // (teks diabaikan SUM Excel, jadi subtotal formula tidak ikut
        // menghitungnya; sebelumnya formula D*F menghitungnya sebagai 0
        // dan tampil sebagai harga Rp0 yang sah).
        const itemValid = isExportPriceValid(itm as any);
        const numPrice = Number(itm.unitPrice) || 0;
        const numTotal = itemValid ? (exportItemAmount(itm as any) ?? 0) : 0;

        iRow.getCell(4).value = numVol;
        iRow.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        iRow.getCell(5).value = itm.unit;
        if (itemValid) {
          iRow.getCell(6).value = numPrice;
          iRow.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
        } else {
          iRow.getCell(6).value = 'HARGA BELUM TERSEDIA';
        }

        if (!itemValid) {
          iRow.getCell(7).value = '–';
          iRow.getCell(8).value = 0;
          iRow.getCell(8).numFmt = NUMBER_FORMATS.PERCENT;
        } else if (useLiveFormulas && shouldUseLiveItemFormula(itm as any)) {
          // Audit Area A (2026-12-02): formula D×F hanya bila amount
          // tersimpan memang ROUND(volume × harga) — amount override
          // sah (total komponen AHSP) ditulis statis agar recalc
          // Excel tidak menimpanya.
          iRow.getCell(7).value = { formula: `IFERROR(D${detailCurRow}*F${detailCurRow},0)`, result: numTotal };
          iRow.getCell(8).value = { formula: `IFERROR(G${detailCurRow}/$G$${rabDetailGrandTotalRow},0)`, result: numTotal / (grandTotal || 1) };
          iRow.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
          iRow.getCell(8).numFmt = NUMBER_FORMATS.PERCENT;
        } else {
          iRow.getCell(7).value = numTotal;
          iRow.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
          iRow.getCell(8).value = numTotal / (grandTotal || 1);
          iRow.getCell(8).numFmt = NUMBER_FORMATS.PERCENT;
        }
        // Fase 4A: tandai item yang harganya belum tersedia secara eksplisit,
        // jangan biarkan Rp0 terlihat seperti harga resmi.
        // Price Fallback Layer: tampilkan label sumber harga.
        iRow.getCell(9).value = buildExcelSourceText(itm as any);
        // P5-O3 (Batch F): traceabilitas WBS — teks yang sama dengan
        // kolom M preset 5 sheet (wbsTraceText: hanya menampilkan field
        // tersimpan, tidak pernah mengklasifikasi ulang).
        iRow.getCell(10).value = wbsTraceText(itm as any);

        for (let c = 1; c <= 10; c++) {
          iRow.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
          iRow.getCell(c).font = FONT_HIERARCHY.BODY;
        }
        detailCurRow++;
      });

      const itmEnd = detailCurRow - 1;
      // Subtotal Row for this Section
      const subRow = wsDetail.getRow(detailCurRow);
      subRow.getCell(3).value = `SUBTOTAL ${sec.name.toUpperCase()}`;
      subRow.getCell(3).font = FONT_HIERARCHY.SUBTOTAL;

      // P0 ekspor 2026-10-26: subtotal digating status; formula SUM
      // mengabaikan sel teks '–' pada baris tanpa harga.
      // L-01: fallback subtotal seksi digating status (exportItemAmount) — totalPrice mentah item UNRESOLVED/negatif tidak bocor.
      const secSubtotalVal = exportSummary.sections[secIdx]?.pricedTotal ?? sec.items.reduce((s, itm) => s + (exportItemAmount(itm as any) ?? 0), 0);
      if (useLiveFormulas) {
        // Audit Area A (2026-12-02): seksi kosong → '0', bukan
        // SUM rentang terbalik (G5:G4) yang tidak valid di Excel.
        subRow.getCell(7).value = { formula: sectionSumFormula(itmStart, itmEnd), result: secSubtotalVal };
      } else {
        subRow.getCell(7).value = secSubtotalVal;
      }
      subRow.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
      subRow.getCell(7).font = FONT_HIERARCHY.SUBTOTAL;

      for (let c = 1; c <= 10; c++) {
        subRow.getCell(c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM };
        subRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_LIGHT } };
      }
      detailCurRow++;

      // Spacer row
      detailCurRow++;
    });

    // Grand Summary in Detail Sheet
    const subtotalCells = Object.values(sectionCoordinates).map((c) => `G${c.subtotalRow}`);
    const directCostFormula = subtotalCells.length > 0 ? `SUM(${subtotalCells.join(',')})` : `0`;
    const pphVal = pphAmount;

    // Audit Area A (2026-12-02): tangga setara mesin (exportLadder),
    // sama dengan sheet rekap.
    const detailLadder = buildLadderFormulas({
      column: 'G',
      directRow: rabDetailDirectCostRow,
      overheadRow: rabDetailOverheadRow,
      profitRow: rabDetailProfitRow,
      contingencyRow: rabDetailContingencyRow,
      markupRow: rabDetailMarkupRow,
      subtotalRow: rabDetailSubtotalPreTaxRow,
      ppnRow: rabDetailTaxRow,
      pphRow: rabDetailPphRow,
      grandRow: rabDetailGrandTotalRow,
      directFormula: directCostFormula,
      hspExempt: ladderHspExempt,
      overheadPercent,
      profitPercent,
      contingencyPercent,
      directorMarkupPercent,
      ppnEnabled,
      taxPercent,
      ppnFactor: ladderPpnFactor,
      pphEnabled,
      pphPercent,
      pphFactor: ladderPphFactor,
    });

    const sumDetails = [
      { label: exportSummary.isPartial ? 'TOTAL BIAYA LANGSUNG (DIRECT COST) — PARSIAL' : 'TOTAL BIAYA LANGSUNG (DIRECT COST)', formula: detailLadder.direct, val: directCost, bold: true },
      { label: `Overhead Cost (${overheadPercent}%)`, formula: detailLadder.overhead, val: costSummary.overheadAmount || 0 },
      { label: `Profit Margin (${profitPercent}%)`, formula: detailLadder.profit, val: costSummary.profitAmount || 0 },
      ...(rabDetailContingencyRow != null
        ? [{ label: `Contingency (${contingencyPercent}%)`, formula: detailLadder.contingency as string, val: costSummary.contingencyAmount || 0 }]
        : []),
      ...(rabDetailMarkupRow != null
        ? [{ label: `Director Markup (${directorMarkupPercent}%)`, formula: detailLadder.markup as string, val: costSummary.directorMarkupTotal || 0 }]
        : []),
      { label: 'SUBTOTAL SEBELUM PAJAK', formula: detailLadder.subtotal, val: costSummary.subtotalBeforeTax, bold: true },
      { label: ppnEnabled ? `Pajak Pertambahan Nilai PPN (${taxPercent}%)` : 'Pajak Pertambahan Nilai PPN (nonaktif)', formula: detailLadder.ppn, val: costSummary.taxAmount || 0 },
      { label: pphEnabled ? `Pajak Penghasilan PPh (${pphPercent}%)` : 'Pajak Penghasilan PPh (nonaktif)', formula: detailLadder.pph, val: pphVal },
      { label: noPricedTotal ? 'TOTAL ESTIMASI ANGGARAN BIAYA (GRAND TOTAL) — HARGA BELUM TERSEDIA' : 'TOTAL ESTIMASI ANGGARAN BIAYA (GRAND TOTAL)', formula: detailLadder.grand, val: grandTotal, isGrandTotal: true },
    ];

    sumDetails.forEach((sd, idx) => {
      const r = rabDetailDirectCostRow + idx;
      wsDetail.getCell(`C${r}`).value = sd.label;
      wsDetail.getCell(`C${r}`).font = sd.isGrandTotal ? FONT_HIERARCHY.GRAND_TOTAL : sd.bold ? FONT_HIERARCHY.BODY_BOLD : FONT_HIERARCHY.BODY;

      if (useLiveFormulas) {
        wsDetail.getCell(`G${r}`).value = { formula: sd.formula, result: sd.val };
      } else {
        wsDetail.getCell(`G${r}`).value = sd.val;
      }
      wsDetail.getCell(`G${r}`).numFmt = NUMBER_FORMATS.CURRENCY;
      wsDetail.getCell(`G${r}`).font = sd.isGrandTotal ? FONT_HIERARCHY.GRAND_TOTAL : sd.bold ? FONT_HIERARCHY.BODY_BOLD : FONT_HIERARCHY.BODY;

      if (sd.isGrandTotal) {
        wsDetail.getCell(`H${r}`).value = 1.0;
        wsDetail.getCell(`H${r}`).numFmt = NUMBER_FORMATS.PERCENT;
        wsDetail.getCell(`H${r}`).font = FONT_HIERARCHY.GRAND_TOTAL;

        for (let c = 1; c <= 10; c++) {
          wsDetail.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SUBTLE_BLUE } };
          wsDetail.getCell(r, c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_DOUBLE_DARK };
        }
      } else {
        for (let c = 1; c <= 10; c++) {
          wsDetail.getCell(r, c).border = { bottom: BORDER_THIN_LIGHT };
        }
      }
    });
  }

  // =========================================================================
  // 6. SHEET: 06_BOQ (Commercial Bill of Quantities)
  // =========================================================================
  if (shouldIncludeSheet('boq', options)) {
    const wsBoq = wb.addWorksheet('06_BOQ', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsBoq, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'BILL OF QUANTITIES (BOQ KOMERSIAL)',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsBoq.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 44 }, // Uraian Pekerjaan
      { width: 12 }, // Volume
      { width: 8 },  // Satuan
      { width: 18 }, // Harga Satuan
      { width: 22 }, // Jumlah
      { width: 14 }, // Keterangan
    ];

    wsBoq.mergeCells('A2:H2');
    wsBoq.getCell('A2').value = 'BILL OF QUANTITIES (BOQ KOMERSIAL)';
    wsBoq.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsBoq.mergeCells('A3:H3');
    wsBoq.getCell('A3').value = `Proyek: ${project.name} • Lokasi: ${identity.location || 'Belum diisi'} • Rev: ${project.currentVersion || 'Rev 00'}`;
    wsBoq.getCell('A3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    const bqHead = wsBoq.getRow(5);
    bqHead.values = ['NO', 'KODE', 'URAIAN PEKERJAAN', 'VOLUME', 'SAT', 'HARGA SATUAN (RP)', 'JUMLAH HARGA (RP)', 'KETERANGAN'];
    bqHead.height = 24;
    for (let c = 1; c <= 8; c++) {
      const cell = bqHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : 'center' };
    }

    let bqRowIdx = 6;
    normalizedSections.forEach((sec) => {
      // Header
      const sRow = wsBoq.getRow(bqRowIdx);
      sRow.values = [sec.code, '', sec.name.toUpperCase(), '', '', '', '', ''];
      for (let c = 1; c <= 8; c++) {
        sRow.getCell(c).font = FONT_HIERARCHY.WBS_HEADER;
        sRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
        sRow.getCell(c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM };
      }
      bqRowIdx++;

      sec.items.forEach((itm, idx) => {
        const r = wsBoq.getRow(bqRowIdx);
        r.getCell(1).value = idx + 1;
        r.getCell(2).value = itm.code || `${sec.code}.${idx + 1}`;
        r.getCell(3).value = stripChatAiPrefix(itm.description || (itm as any).name || '');
        const bqVol = Number(itm.volume) || 0;
        // Phase 2I.2: harga null ditandai eksplisit di kolom Keterangan,
        // tidak diam-diam menjadi Rp0.
        // P0 ekspor 2026-10-26: penanda saja tidak cukup — sel harga &
        // jumlah baris tanpa harga kini teks, bukan 0 + formula D*F
        // (sebelumnya baris unresolved tetap berkontribusi 0 yang tampil
        // sebagai harga sah dan ikut SUM saat dibuka di Excel).
        const isUnresolved = !isExportPriceValid(itm as any);
        const bqPrice = Number(itm.unitPrice) || 0;
        const bqTotal = isUnresolved ? 0 : (exportItemAmount(itm as any) ?? 0);

        r.getCell(4).value = bqVol;
        r.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        r.getCell(5).value = itm.unit;
        if (isUnresolved) {
          r.getCell(6).value = 'HARGA BELUM TERSEDIA';
          r.getCell(7).value = '–';
        } else {
          r.getCell(6).value = bqPrice;
          r.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
          if (useLiveFormulas && shouldUseLiveItemFormula(itm as any)) {
            // Audit Area A (2026-12-02): amount override ditulis
            // statis (lihat sheet detail).
            r.getCell(7).value = { formula: `IFERROR(D${bqRowIdx}*F${bqRowIdx},0)`, result: bqTotal };
          } else {
            r.getCell(7).value = bqTotal;
          }
          r.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
        }
        r.getCell(8).value = (isUnresolved ? 'HARGA BELUM TERSEDIA — ' : '') + (itm.notes || '');

        for (let c = 1; c <= 8; c++) {
          r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
          r.getCell(c).font = FONT_HIERARCHY.BODY;
        }
        bqRowIdx++;
      });
    });
  }

  // =========================================================================
  // 7. SHEET: 07_BOQ_MC0 (CRITICAL: STRICTLY NO COSTS / ZERO PRICES)
  // =========================================================================
  if (shouldIncludeSheet('boqMc0', options)) {
    const wsMc0 = wb.addWorksheet('07_BOQ_MC0', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsMc0, {
      orientation: 'landscape',
      projectName: project.name,
      documentTitle: 'BOQ MC-0 BASELINE QUANTITY SCHEDULE',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    // Columns: No, Kode, Uraian, Volume, Satuan, Lokasi / Area, Referensi Gambar, Keterangan, Status
    wsMc0.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 44 }, // Uraian Pekerjaan
      { width: 14 }, // Volume Baseline MC-0
      { width: 8 },  // Satuan
      { width: 22 }, // Lokasi / Area Kerja
      { width: 20 }, // Referensi Gambar
      { width: 22 }, // Catatan Pengukuran
      { width: 16 }, // Status Verifikasi
    ];

    wsMc0.mergeCells('A2:I2');
    wsMc0.getCell('A2').value = 'BOQ MC-0 — BASELINE QUANTITY SCHEDULE';
    wsMc0.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsMc0.mergeCells('A3:I3');
    wsMc0.getCell('A3').value = `Nomor Dokumen: MC-0 (Baseline Fisik 0%) • Proyek: ${project.name} • Lokasi: ${identity.location || 'Belum diisi'} • Rev: ${project.currentVersion || 'Rev 00'}`;
    wsMc0.getCell('A3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    // Fast Track H-03: tidak ada rekam pengukuran MC-0 eksplisit di
    // codebase — satu-satunya catatan verifikasi nyata adalah
    // verificationStatus VERIFIED + verificationDate (predikat yang sama
    // dengan hasResolvedPriceEvidence di universalRab: stempel aksi
    // verifikasi eksplisit, bukan sekadar adanya angka). Bila tidak ada
    // satu pun item yang membawa catatan itu, sheet menyatakan jujur
    // bahwa volumenya diambil dari RAB, bukan dari pengukuran lapangan.
    const mc0HasVerificationRecord = normalizedSections.some((sec) =>
      sec.items.some(
        (itm) => (itm as any).verificationStatus === 'VERIFIED' && !!(itm as any).verificationDate
      )
    );
    if (!mc0HasVerificationRecord) {
      wsMc0.mergeCells('A4:I4');
      wsMc0.getCell('A4').value =
        'Catatan: volume pada sheet ini diambil dari RAB, bukan dari hasil pengukuran lapangan bersama.';
      wsMc0.getCell('A4').font = FONT_HIERARCHY.BODY_MUTED;
    }

    const mc0Head = wsMc0.getRow(5);
    mc0Head.values = ['NO', 'KODE', 'URAIAN PEKERJAAN', 'VOLUME MC-0', 'SAT', 'LOKASI / AREA', 'REFERENSI GAMBAR', 'CATATAN PENGUKURAN', 'STATUS'];
    mc0Head.height = 24;
    for (let c = 1; c <= 9; c++) {
      const cell = mc0Head.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_HEADER } };
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : 'center' };
    }

    let mc0RowIdx = 6;
    normalizedSections.forEach((sec) => {
      // WBS Header
      const sRow = wsMc0.getRow(mc0RowIdx);
      sRow.values = [sec.code, '', sec.name.toUpperCase(), '', '', '', '', '', ''];
      for (let c = 1; c <= 9; c++) {
        sRow.getCell(c).font = FONT_HIERARCHY.WBS_HEADER;
        sRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
        sRow.getCell(c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM };
      }
      mc0RowIdx++;

      sec.items.forEach((itm, idx) => {
        const r = wsMc0.getRow(mc0RowIdx);
        r.getCell(1).value = idx + 1;
        r.getCell(2).value = itm.code || `${sec.code}.${idx + 1}`;
        r.getCell(3).value = stripChatAiPrefix(itm.description || (itm as any).name || '');
        r.getCell(4).value = itm.volume || 0;
        r.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        r.getCell(5).value = itm.unit;
        // Fast Track H-03: tanpa bukti pengukuran, lokasi / referensi /
        // catatan TIDAK BOLEH dikarang — 'Seluruh Area Bangunan',
        // 'DWG-…' sintetis, dan 'Hasil Pengukuran Joint Survey MC-0'
        // adalah fabrikasi bukti kontraktual. Status 'Terverifikasi'
        // hanya untuk item dengan catatan verifikasi nyata (VERIFIED +
        // verificationDate); volume > 0 + harga tersedia BUKAN bukti
        // verifikasi.
        r.getCell(6).value = (itm as any).location || 'Tidak tersedia';
        r.getCell(7).value = (itm as any).drawingRef || 'Tidak tersedia';
        r.getCell(8).value = itm.notes || 'Tidak tersedia';
        const hasVerificationRecord =
          (itm as any).verificationStatus === 'VERIFIED' && !!(itm as any).verificationDate;
        r.getCell(9).value = hasVerificationRecord ? 'Terverifikasi' : 'Belum Terverifikasi';

        for (let c = 1; c <= 9; c++) {
          r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
          r.getCell(c).font = FONT_HIERARCHY.BODY;
        }
        mc0RowIdx++;
      });
    });

    // Verification signatures
    applySignatureBlock(wsMc0, mc0RowIdx + 2, 'B', 'D', 'G', (options as any).signatures);
  }

  // =========================================================================
  // 8. SHEET: 08_AHSP (Analisa Harga Satuan Cards)
  // =========================================================================
  if (shouldIncludeSheet('ahsp', options) && !isBoqMc0Only) {
    const wsAhsp = wb.addWorksheet('08_AHSP', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsAhsp, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'ANALISA HARGA SATUAN PEKERJAAN (AHSP)',
      revision: project.currentVersion,
    });

    wsAhsp.columns = [
      { width: 4 },  // Margin
      { width: 6 },  // No
      { width: 38 }, // Komponen / Uraian
      { width: 12 }, // Koefisien
      { width: 8 },  // Satuan
      { width: 18 }, // Harga Satuan
      { width: 20 }, // Jumlah
    ];

    wsAhsp.mergeCells('B2:G2');
    wsAhsp.getCell('B2').value = 'DAFTAR ANALISA HARGA SATUAN PEKERJAAN (AHSP)';
    wsAhsp.getCell('B2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsAhsp.mergeCells('B3:G3');
    wsAhsp.getCell('B3').value = 'Rincian koefisien SNI / Permen PUPR untuk Tenaga Kerja, Material Bahan, dan Alat Kerja.';
    wsAhsp.getCell('B3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    let aRowIdx = 5;
    const allAhspList = MASTER_AHSP_DATABASE || [];

    // Render first 10 AHSP items as high-fidelity cards
    allAhspList.slice(0, 10).forEach((ahspItem: any, cardIdx: number) => {
      // Card Header
      wsAhsp.mergeCells(`B${aRowIdx}:G${aRowIdx}`);
      wsAhsp.getCell(`B${aRowIdx}`).value = `${cardIdx + 1}. [${ahspItem.code}] ${ahspItem.name.toUpperCase()} (Satuan: 1 ${ahspItem.unit})`;
      wsAhsp.getCell(`B${aRowIdx}`).font = FONT_HIERARCHY.WBS_HEADER;
      wsAhsp.getCell(`B${aRowIdx}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
      wsAhsp.getCell(`B${aRowIdx}`).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_LIGHT };
      aRowIdx++;

      // Section Table Header
      const hRow = wsAhsp.getRow(aRowIdx);
      hRow.values = ['', 'NO', 'URAIAN KOMPONEN', 'KOEFISIEN', 'SAT', 'HARGA SATUAN (RP)', 'JUMLAH (RP)'];
      hRow.height = 20;
      for (let c = 2; c <= 7; c++) {
        hRow.getCell(c).font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.WHITE } };
        hRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_HEADER } };
      }
      aRowIdx++;

      // Tenaga Kerja (Labor)
      const laborList = ahspItem.laborComponents || ahspItem.labor || [];
      let subLabor = 0;
      laborList.forEach((lab: any, idx: number) => {
        const r = wsAhsp.getRow(aRowIdx);
        const coef = Number(lab.coefficient) || 0;
        const price = Number(lab.unitPrice) || 0;
        const amt = Number(lab.total) || (coef * price);
        subLabor += amt;
        r.getCell(2).value = idx + 1;
        r.getCell(3).value = lab.name || 'Tenaga Kerja';
        r.getCell(4).value = coef;
        r.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        r.getCell(5).value = lab.unit || 'OH';
        r.getCell(6).value = price;
        r.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
        r.getCell(7).value = amt;
        r.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
        for (let c = 2; c <= 7; c++) r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        aRowIdx++;
      });

      // Material Bahan
      const materialList = ahspItem.materialComponents || ahspItem.materials || [];
      let subMat = 0;
      materialList.forEach((mat: any, idx: number) => {
        const r = wsAhsp.getRow(aRowIdx);
        const coef = Number(mat.coefficient) || 0;
        const price = Number(mat.unitPrice) || 0;
        const amt = Number(mat.total) || (coef * price);
        subMat += amt;
        r.getCell(2).value = idx + 1;
        r.getCell(3).value = mat.name || 'Bahan Material';
        r.getCell(4).value = coef;
        r.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        r.getCell(5).value = mat.unit || 'Kg';
        r.getCell(6).value = price;
        r.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
        r.getCell(7).value = amt;
        r.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
        for (let c = 2; c <= 7; c++) r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        aRowIdx++;
      });

      // Peralatan Kerja (Equipment)
      const equipmentList = ahspItem.equipmentComponents || ahspItem.equipment || [];
      let subEqp = 0;
      equipmentList.forEach((eqp: any, idx: number) => {
        const r = wsAhsp.getRow(aRowIdx);
        const coef = Number(eqp.coefficient) || 0;
        const price = Number(eqp.unitPrice) || 0;
        const amt = Number(eqp.total) || (coef * price);
        subEqp += amt;
        r.getCell(2).value = idx + 1;
        r.getCell(3).value = eqp.name || 'Peralatan Kerja';
        r.getCell(4).value = coef;
        r.getCell(4).numFmt = NUMBER_FORMATS.QUANTITY;
        r.getCell(5).value = eqp.unit || 'Sewa/Hari';
        r.getCell(6).value = price;
        r.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
        r.getCell(7).value = amt;
        r.getCell(7).numFmt = NUMBER_FORMATS.CURRENCY;
        for (let c = 2; c <= 7; c++) r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        aRowIdx++;
      });

      // Card Total Summary
      const directAhsp = subLabor + subMat + subEqp;
      const ovhAhsp = directAhsp * (overheadPercent / 100);
      const totalAhsp = directAhsp + ovhAhsp;

      wsAhsp.getCell(`C${aRowIdx}`).value = `TOTAL HARGA SATUAN [${ahspItem.code}] (Termasuk Overhead)`;
      wsAhsp.getCell(`C${aRowIdx}`).font = FONT_HIERARCHY.BODY_BOLD;
      wsAhsp.getCell(`G${aRowIdx}`).value = totalAhsp;
      wsAhsp.getCell(`G${aRowIdx}`).numFmt = NUMBER_FORMATS.CURRENCY;
      wsAhsp.getCell(`G${aRowIdx}`).font = FONT_HIERARCHY.BODY_BOLD;
      for (let c = 2; c <= 7; c++) {
        wsAhsp.getCell(aRowIdx, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_LIGHT } };
        wsAhsp.getCell(aRowIdx, c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM };
      }
      aRowIdx += 2; // Spacer
    });
  }

  // =========================================================================
  // 9. SHEET: 09_Materials
  // =========================================================================
  if (shouldIncludeSheet('materials', options)) {
    const wsMat = wb.addWorksheet('09_Materials', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsMat, {
      orientation: 'landscape',
      projectName: project.name,
      documentTitle: 'DAFTAR HARGA SATUAN MATERIAL',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsMat.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 34 }, // Material
      { width: 24 }, // Spesifikasi
      { width: 8 },  // Satuan
      { width: 18 }, // Harga Satuan
      { width: 16 }, // Lokasi
      { width: 18 }, // Sumber / Vendor
      { width: 14 }, // Tanggal Update
    ];

    wsMat.mergeCells('A2:I2');
    wsMat.getCell('A2').value = 'DAFTAR HARGA SATUAN MATERIAL / BAHAN';
    wsMat.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    const mHead = wsMat.getRow(5);
    mHead.values = ['NO', 'KODE', 'NAMA MATERIAL', 'SPESIFIKASI', 'SAT', 'HARGA (RP)', 'LOKASI', 'SUMBER / VENDOR', 'TANGGAL'];
    mHead.height = 24;
    for (let c = 1; c <= 9; c++) {
      const cell = mHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const matList = getPriceDatabase('MATERIAL') || [];
    matList.slice(0, 50).forEach((mat: any, idx: number) => {
      const r = wsMat.getRow(6 + idx);
      r.getCell(1).value = idx + 1;
      r.getCell(2).value = mat.code || `MAT-${idx + 1}`;
      r.getCell(3).value = mat.name;
      // Continuation §5-C: fallback lama mengarang provenance — 'Standar
      // SNI' (tanpa spesifikasi tercatat), 'Jabodetabek' (tanpa lokasi),
      // 'Distributor Resmi' (tanpa sumber), dan TANGGAL HARI INI (tanpa
      // tanggal) — ketiganya terakhir menembak 100% baris karena ekspor
      // membaca field `source`/`date` yang TIDAK ADA di tipe PriceItem
      // (field sebenarnya: `supplier`/`priceSource`/`lastUpdated`).
      // Kini: baca field yang benar; tanpa data = 'Tidak tersedia' /
      // 'Belum diisi', bukan klaim.
      r.getCell(4).value = mat.specification || 'Tidak tersedia';
      r.getCell(5).value = mat.unit;
      r.getCell(6).value = mat.price || 0;
      r.getCell(6).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(7).value = mat.location || identity.location || 'Belum diisi';
      r.getCell(8).value = mat.supplier || mat.priceSource || 'Tidak tersedia';
      r.getCell(9).value = mat.lastUpdated || 'Tidak tersedia';

      for (let c = 1; c <= 9; c++) {
        r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        r.getCell(c).font = FONT_HIERARCHY.BODY;
      }
    });
  }

  // =========================================================================
  // 10. SHEET: 10_Labor
  // =========================================================================
  if (shouldIncludeSheet('labor', options)) {
    const wsLab = wb.addWorksheet('10_Labor', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsLab, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'STANDAR UPAH TENAGA KERJA',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsLab.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 32 }, // Jenis Tenaga
      { width: 10 }, // Satuan
      { width: 18 }, // Standar Upah
      { width: 18 }, // Wilayah
      { width: 16 }, // Sumber Acuan
    ];

    wsLab.mergeCells('A2:G2');
    wsLab.getCell('A2').value = 'DAFTAR STANDAR UPAH KERJA (LABOR RATES)';
    wsLab.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    const lHead = wsLab.getRow(5);
    lHead.values = ['NO', 'KODE', 'JENIS TENAGA KERJA', 'SATUAN', 'UPAH HARIAN (RP)', 'WILAYAH', 'SUMBER'];
    lHead.height = 24;
    for (let c = 1; c <= 7; c++) {
      const cell = lHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const labList = getPriceDatabase('LABOR') || [];
    labList.forEach((lab: any, idx: number) => {
      const r = wsLab.getRow(6 + idx);
      r.getCell(1).value = idx + 1;
      r.getCell(2).value = lab.code || `LAB-${idx + 1}`;
      r.getCell(3).value = lab.name;
      r.getCell(4).value = lab.unit || 'OH';
      r.getCell(5).value = lab.price || 0;
      r.getCell(5).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(6).value = lab.location || identity.location || 'Belum diisi';
      // Continuation §5-C: fallback lama 'SK Gubernur / SHST 2026'
      // mengarang sumber keputusan gubernur untuk SEMUA baris (ekspor
      // membaca field `source` yang tidak ada di PriceItem; field
      // sebenarnya `priceSource`, mis. 'Standar SHBJ / Permen PUPR 2026').
      r.getCell(7).value = lab.priceSource || 'Tidak tersedia';

      for (let c = 1; c <= 7; c++) {
        r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        r.getCell(c).font = FONT_HIERARCHY.BODY;
      }
    });
  }

  // =========================================================================
  // 11. SHEET: 11_Equipment
  // =========================================================================
  if (shouldIncludeSheet('equipment', options)) {
    const wsEq = wb.addWorksheet('11_Equipment', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsEq, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'DAFTAR SEWA & ALAT KERJA',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsEq.columns = [
      { width: 5 },  // No
      { width: 14 }, // Kode
      { width: 32 }, // Alat
      { width: 10 }, // Satuan
      { width: 18 }, // Tarif Sewa
      { width: 18 }, // Wilayah
      { width: 16 }, // Sumber
    ];

    wsEq.mergeCells('A2:G2');
    wsEq.getCell('A2').value = 'DAFTAR SEWA ALAT KERJA & PERALATAN BERAT';
    wsEq.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    const eHead = wsEq.getRow(5);
    eHead.values = ['NO', 'KODE', 'NAMA PERALATAN', 'SATUAN', 'TARIF SEWA (RP)', 'WILAYAH', 'SUMBER'];
    eHead.height = 24;
    for (let c = 1; c <= 7; c++) {
      const cell = eHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const eqList = getPriceDatabase('EQUIPMENT') || [];
    eqList.forEach((eq: any, idx: number) => {
      const r = wsEq.getRow(6 + idx);
      r.getCell(1).value = idx + 1;
      r.getCell(2).value = eq.code || `EQ-${idx + 1}`;
      r.getCell(3).value = eq.name;
      r.getCell(4).value = eq.unit || 'Sewa-Jam';
      r.getCell(5).value = eq.price || 0;
      r.getCell(5).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(6).value = eq.location || identity.location || 'Belum diisi';
      // Continuation §5-C: fallback lama 'Vendor Rental' mengarang sumber
      // untuk SEMUA baris (field `source` tidak ada di PriceItem; yang
      // benar `priceSource`, mis. 'Tarif Sewa Alat Konstruksi 2026').
      r.getCell(7).value = eq.priceSource || 'Tidak tersedia';

      for (let c = 1; c <= 7; c++) {
        r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
        r.getCell(c).font = FONT_HIERARCHY.BODY;
      }
    });
  }

  // =========================================================================
  // 12. SHEET: 12_Schedule (TIME SCHEDULE & KURVA-S TERPADU INDONESIAN STANDARD)
  // =========================================================================
  if (shouldIncludeSheet('schedule', options)) {
    const wsSched = wb.addWorksheet('12_Schedule', {
      views: [{ state: 'frozen', xSplit: 5, ySplit: 6, showGridLines: true }],
    });

    applyPrintSetup(wsSched, {
      orientation: 'landscape',
      projectName: project.name,
      documentTitle: 'WAKTU PELAKSANAAN (TIME SCHEDULE & KURVA S)',
      revision: project.currentVersion,
      printTitlesRow: '5:6',
    });

    // 1. Calculate dynamic schedule timeline & weeks
    // W3 sinkronisasi: rentang Gantt HANYA dari tugas jadwal tersimpan
    // (tertaut item via rabItemId, atau tugas kategori untuk seksi yang
    // sama). Urutan "staggered" dari indeks seksi yang lama adalah jadwal
    // karangan — tanpa tugas, sel Gantt kosong dan keterangan jujur.
    const exportTasks: any[] = Array.isArray((project as any).scheduleTasks) ? (project as any).scheduleTasks : [];
    const spanByItemId = new Map<string, { startWeek: number; endWeek: number }>();
    const spanByCategory = new Map<string, { startWeek: number; endWeek: number }>();
    exportTasks.forEach((t) => {
      const sw = Math.max(1, Number(t.startWeek) || 1);
      const ew = Math.max(sw, Number(t.endWeek) || sw);
      if (t.rabItemId) spanByItemId.set(String(t.rabItemId), { startWeek: sw, endWeek: ew });
      if (t.category) spanByCategory.set(String(t.category), { startWeek: sw, endWeek: ew });
    });
    const kurvaPoints = generateKurvaSData(
      normalizedSections,
      directCost,
      project.startDate,
      project.targetDate,
      exportTasks
    );
    const totalWeeks = Math.max(kurvaPoints.length, exportTasks.length > 0 ? 4 : 12);

    // Group weeks by Month (e.g., JANUARI, FEBRUARI, MARET, APRIL)
    const monthNamesId = [
      'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
      'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'
    ];

    interface MonthGroup {
      name: string;
      year: number;
      startCol: number;
      endCol: number;
      weekCount: number;
    }

    const monthGroups: MonthGroup[] = [];
    const weekColumnsMeta: Array<{ colIdx: number; weekIndex: number; weekInMonth: number; monthName: string }> = [];

    let currentMonthName = '';
    let currentYear = new Date().getFullYear();
    let weekCounterInMonth = 0;

    for (let w = 0; w < totalWeeks; w++) {
      const pt = kurvaPoints[w];
      const ptDate = pt && pt.startDate ? new Date(pt.startDate) : new Date();
      const mName = monthNamesId[ptDate.getMonth()];
      const yNum = ptDate.getFullYear();
      const col = 6 + w; // Column F is index 6 (1-based)

      if (mName !== currentMonthName) {
        if (monthGroups.length > 0) {
          monthGroups[monthGroups.length - 1].endCol = col - 1;
        }
        currentMonthName = mName;
        currentYear = yNum;
        weekCounterInMonth = 1;
        monthGroups.push({
          name: `${mName} ${yNum}`,
          year: yNum,
          startCol: col,
          endCol: col,
          weekCount: 1,
        });
      } else {
        weekCounterInMonth++;
        monthGroups[monthGroups.length - 1].endCol = col;
        monthGroups[monthGroups.length - 1].weekCount++;
      }

      weekColumnsMeta.push({
        colIdx: col,
        weekIndex: w + 1,
        weekInMonth: weekCounterInMonth,
        monthName: mName,
      });
    }

    const ketColIdx = 6 + totalWeeks;

    // Set Column Widths
    const schedCols: any[] = [
      { width: 6 },  // A: NO
      { width: 14 }, // B: KODE WBS
      { width: 44 }, // C: URAIAN PEKERJAAN
      { width: 22 }, // D: JUMLAH HARGA (RP)
      { width: 12 }, // E: BOBOT (%)
    ];
    for (let w = 0; w < totalWeeks; w++) {
      schedCols.push({ width: 8.5 }); // F onwards: Week columns
    }
    schedCols.push({ width: 14 }); // Keterangan column
    wsSched.columns = schedCols;

    // Title Block (Rows 1-3)
    const endColLetter = wsSched.getColumn(ketColIdx).letter;
    wsSched.mergeCells(`A2:${endColLetter}2`);
    wsSched.getCell('A2').value = 'JADWAL WAKTU PELAKSANAAN & KURVA S (TIME SCHEDULE)';
    wsSched.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsSched.mergeCells(`A3:${endColLetter}3`);
    wsSched.getCell('A3').value = `Proyek: ${project.name.toUpperCase()} • Lokasi: ${identity.location || 'Belum diisi'} • Periode: ${project.startDate || '-'} s/d ${project.targetDate || '-'} • Rev: ${project.currentVersion || 'Rev 00'}`;
    wsSched.getCell('A3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    // Table Header Row 5: Top Categories & Months
    wsSched.mergeCells('A5:A6');
    wsSched.getCell('A5').value = 'NO';

    wsSched.mergeCells('B5:B6');
    wsSched.getCell('B5').value = 'KODE';

    wsSched.mergeCells('C5:C6');
    wsSched.getCell('C5').value = 'URAIAN PEKERJAAN';

    wsSched.mergeCells('D5:D6');
    wsSched.getCell('D5').value = 'JUMLAH HARGA (RP)';

    wsSched.mergeCells('E5:E6');
    wsSched.getCell('E5').value = 'BOBOT (%)';

    // Merge Month Headers
    monthGroups.forEach((mg) => {
      const startLetter = wsSched.getColumn(mg.startCol).letter;
      const endLetter = wsSched.getColumn(mg.endCol).letter;
      if (mg.startCol < mg.endCol) {
        wsSched.mergeCells(`${startLetter}5:${endLetter}5`);
      }
      const mCell = wsSched.getCell(`${startLetter}5`);
      mCell.value = mg.name;
      mCell.font = FONT_HIERARCHY.TABLE_HEADER;
      mCell.alignment = { vertical: 'middle', horizontal: 'center' };
      mCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
    });

    // Ket Header
    wsSched.mergeCells(`${endColLetter}5:${endColLetter}6`);
    wsSched.getCell(`${endColLetter}5`).value = 'KET';

    // Table Header Row 6: Week Numbers under Months
    weekColumnsMeta.forEach((wMeta) => {
      const cell = wsSched.getRow(6).getCell(wMeta.colIdx);
      cell.value = wMeta.weekInMonth; // 1, 2, 3, 4 per month
      cell.font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
    });

    // Style Header Rows (5 & 6)
    ['A5', 'B5', 'C5', 'D5', 'E5', `${endColLetter}5`].forEach((addr) => {
      const cell = wsSched.getCell(addr);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_HEADER } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
    });
    wsSched.getRow(5).height = 22;
    wsSched.getRow(6).height = 20;

    // Pre-calculate exact rows for WBS sections and items
    const totalScheduleRowsCount = normalizedSections.reduce((s, sec) => s + 1 + sec.items.length, 0);
    const totalSchedRow = 7 + totalScheduleRowsCount;

    // Body Rows: WBS Sections & Items
    let schedRowIdx = 7;
    const itemRowIndices: number[] = [];
    const divisionRowIndices: number[] = [];

    normalizedSections.forEach((sec, sIdx) => {
      // Division / Group Header Row
      const dRow = wsSched.getRow(schedRowIdx);
      const curDivRow = schedRowIdx;
      divisionRowIndices.push(curDivRow);

      dRow.getCell(1).value = sec.code;
      dRow.getCell(3).value = sec.name.toUpperCase();
      // P0 ekspor 2026-10-26: total divisi digating status.
      // L-01: fallback subtotal seksi digating status (exportItemAmount) — totalPrice mentah item UNRESOLVED/negatif tidak bocor.
      const secTotal = exportSummary.sections[sIdx]?.pricedTotal ?? sec.items.reduce((acc, it) => acc + (exportItemAmount(it as any) ?? 0), 0);
      dRow.getCell(4).value = secTotal;
      dRow.getCell(4).numFmt = NUMBER_FORMATS.CURRENCY;
      if (useLiveFormulas) {
        dRow.getCell(5).value = { formula: `IFERROR(D${curDivRow}/$D$${totalSchedRow}, 0)`, result: secTotal / (directCost || 1) };
      } else {
        dRow.getCell(5).value = secTotal / (directCost || 1);
      }
      dRow.getCell(5).numFmt = NUMBER_FORMATS.PERCENT;

      for (let c = 1; c <= ketColIdx; c++) {
        const cell = dRow.getCell(c);
        cell.font = FONT_HIERARCHY.WBS_HEADER;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_SECTION } };
        cell.border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_LIGHT, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
      }
      schedRowIdx++;

      // Section Items
      sec.items.forEach((itm, itmIdx) => {
        const r = wsSched.getRow(schedRowIdx);
        const curR = schedRowIdx;
        itemRowIndices.push(curR);

        // P0 ekspor 2026-10-26: bobot & jumlah item tanpa harga digating
        // status (sebelumnya totalPrice mentah, termasuk total basi).
        const schedAmt = exportItemAmount(itm as any);
        const itmWeight = (schedAmt ?? 0) / (directCost || 1);
        r.getCell(1).value = itmIdx + 1;
        r.getCell(2).value = itm.code || `${sec.code}.${itmIdx + 1}`;
        r.getCell(3).value = stripChatAiPrefix(itm.description || (itm as any).name || '');
        if (schedAmt == null) {
          r.getCell(4).value = '–';
        } else {
          r.getCell(4).value = schedAmt;
          r.getCell(4).numFmt = NUMBER_FORMATS.CURRENCY;
        }

        if (useLiveFormulas) {
          r.getCell(5).value = { formula: `IFERROR(D${curR}/$D$${totalSchedRow}, 0)`, result: itmWeight };
        } else {
          r.getCell(5).value = itmWeight;
        }
        r.getCell(5).numFmt = NUMBER_FORMATS.PERCENT;

        // Rentang Gantt dari tugas nyata; tanpa tugas tertaut/kategori,
        // item ini belum dijadwalkan (sel kosong, bukan urutan karangan).
        const span = spanByItemId.get(String(itm.id)) || spanByCategory.get(sec.name) || null;
        const startWeek = span ? span.startWeek : 0;
        const endWeek = span ? span.endWeek : -1;
        const activeDuration = span ? Math.max(1, endWeek - startWeek + 1) : 0;
        const weeklyWeightVal = activeDuration > 0 ? itmWeight / activeDuration : 0;

        // Render Gantt cells across weeks
        for (let w = 1; w <= totalWeeks; w++) {
          const col = 5 + w;
          const wCell = r.getCell(col);

          if (span && w >= startWeek && w <= endWeek) {
            // Active Gantt Bar: Fill with primary blue, show weekly weight number
            wCell.value = weeklyWeightVal;
            wCell.numFmt = NUMBER_FORMATS.PERCENT;
            wCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.GANTT_BAR } };
            wCell.font = { name: FONT_FAMILY, size: 8, bold: true, color: { argb: EXCEL_COLORS.GANTT_BAR_TEXT } };
            wCell.alignment = { vertical: 'middle', horizontal: 'center' };
          } else {
            wCell.value = '';
            wCell.alignment = { vertical: 'middle', horizontal: 'center' };
          }
          wCell.border = { top: BORDER_THIN_LIGHT, bottom: BORDER_THIN_LIGHT, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
        }

        r.getCell(ketColIdx).value = span ? `${activeDuration * 7} Hari` : 'Belum dijadwalkan';
        r.getCell(ketColIdx).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(ketColIdx).font = FONT_HIERARCHY.BODY_MUTED;
        r.getCell(ketColIdx).border = { top: BORDER_THIN_LIGHT, bottom: BORDER_THIN_LIGHT, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };

        for (let c = 1; c <= 5; c++) {
          r.getCell(c).border = { top: BORDER_THIN_LIGHT, bottom: BORDER_THIN_LIGHT, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
          r.getCell(c).font = FONT_HIERARCHY.BODY;
        }
        r.getCell(1).alignment = { horizontal: 'center' };
        r.getCell(2).alignment = { horizontal: 'center' };
        r.getCell(5).alignment = { horizontal: 'right' };

        schedRowIdx++;
      });
    });

    // =========================================================================
    // FOOTER RECAPITULATION (MATCHING REFERENCE ENGINEERING DRAWING)
    // =========================================================================
    
    // 1. Baris JUMLAH / TOTAL (Row totalSchedRow)
    const tRow = wsSched.getRow(totalSchedRow);
    tRow.getCell(3).value = 'JUMLAH BIAYA LANGSUNG (DIRECT COST)';
    tRow.getCell(3).font = FONT_HIERARCHY.BODY_BOLD;
    tRow.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };

    if (useLiveFormulas) {
      const itemPriceSumFormula = itemRowIndices.length > 0 ? itemRowIndices.map((i) => `D${i}`).join('+') : `0`;
      tRow.getCell(4).value = { formula: `IFERROR(${itemPriceSumFormula}, ${directCost})`, result: directCost };
      tRow.getCell(5).value = { formula: `IFERROR(D${totalSchedRow}/D${totalSchedRow}, 1.0)`, result: 1.0 };
    } else {
      tRow.getCell(4).value = directCost;
      tRow.getCell(5).value = 1.0;
    }
    tRow.getCell(4).numFmt = NUMBER_FORMATS.CURRENCY;
    tRow.getCell(4).font = FONT_HIERARCHY.BODY_BOLD;
    tRow.getCell(5).numFmt = NUMBER_FORMATS.PERCENT;
    tRow.getCell(5).font = FONT_HIERARCHY.BODY_BOLD;

    for (let c = 1; c <= ketColIdx; c++) {
      tRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.SUMMARY_YELLOW } };
      tRow.getCell(c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_THIN_MEDIUM, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
    }

    // 2. Baris RENCANA PROGRES MINGGUAN (%)
    const planWeeklyRow = totalSchedRow + 1;
    const pwRow = wsSched.getRow(planWeeklyRow);
    pwRow.getCell(3).value = 'RENCANA PROGRES MINGGUAN (%)';
    pwRow.getCell(3).font = FONT_HIERARCHY.BODY_BOLD;
    pwRow.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };

    weekColumnsMeta.forEach((wMeta, wIdx) => {
      const colLetter = wsSched.getColumn(wMeta.colIdx).letter;
      const cell = pwRow.getCell(wMeta.colIdx);
      const plannedWeekVal = (kurvaPoints[wIdx]?.plannedWeeklyPercent || 0) / 100;

      if (useLiveFormulas && itemRowIndices.length > 0) {
        // Formula SUM of all Gantt bar cells in this column
        const sumColFormula = `SUM(${colLetter}${itemRowIndices[0]}:${colLetter}${itemRowIndices[itemRowIndices.length - 1]})`;
        cell.value = { formula: `IFERROR(${sumColFormula}, ${plannedWeekVal})`, result: plannedWeekVal };
      } else {
        cell.value = plannedWeekVal;
      }
      cell.numFmt = NUMBER_FORMATS.PERCENT;
      cell.font = FONT_HIERARCHY.BODY_BOLD;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    for (let c = 1; c <= ketColIdx; c++) {
      pwRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.SUMMARY_YELLOW } };
      pwRow.getCell(c).border = { top: BORDER_THIN_LIGHT, bottom: BORDER_THIN_LIGHT, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
    }

    // 3. Baris RENCANA PROGRES KUMULATIF (%) -> THE S-CURVE DATA LINE
    const planCumRow = totalSchedRow + 2;
    const pcRow = wsSched.getRow(planCumRow);
    pcRow.getCell(3).value = 'RENCANA PROGRES KUMULATIF (KURVA S) (%)';
    pcRow.getCell(3).font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE_DARK } };
    pcRow.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };

    weekColumnsMeta.forEach((wMeta, wIdx) => {
      const colLetter = wsSched.getColumn(wMeta.colIdx).letter;
      const cell = pcRow.getCell(wMeta.colIdx);
      const cumVal = (kurvaPoints[wIdx]?.cumulativePlannedPercent || 0) / 100;

      if (useLiveFormulas) {
        if (wIdx === 0) {
          cell.value = { formula: `IFERROR(${colLetter}${planWeeklyRow}, ${cumVal})`, result: cumVal };
        } else {
          const prevColLetter = wsSched.getColumn(weekColumnsMeta[wIdx - 1].colIdx).letter;
          cell.value = { formula: `IFERROR(${prevColLetter}${planCumRow}+${colLetter}${planWeeklyRow}, ${cumVal})`, result: cumVal };
        }
      } else {
        cell.value = cumVal;
      }
      cell.numFmt = NUMBER_FORMATS.PERCENT;
      cell.font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: EXCEL_COLORS.PRIMARY_BLUE_DARK } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });

    for (let c = 1; c <= ketColIdx; c++) {
      pcRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.BG_ACCENT_BLUE } };
      pcRow.getCell(c).border = { top: BORDER_THIN_MEDIUM, bottom: BORDER_DOUBLE_DARK, left: BORDER_THIN_LIGHT, right: BORDER_THIN_LIGHT };
    }

    // Signatures block below schedule
    applySignatureBlock(wsSched, planCumRow + 3, 'B', 'D', wsSched.getColumn(Math.min(10, ketColIdx)).letter, (options as any).signatures);
  }

  // =========================================================================
  // 13. SHEET: 13_Kurva_S (EVM METRICS & TABEL DISTRIBUSI BOBOT LENGKAP)
  // =========================================================================
  if (shouldIncludeSheet('kurvaS', options)) {
    const wsKurva = wb.addWorksheet('13_Kurva_S', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsKurva, {
      orientation: 'landscape',
      projectName: project.name,
      documentTitle: 'TABEL DISTRIBUSI BOBOT & KURVA S',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsKurva.columns = [
      { width: 8 },  // A: Minggu
      { width: 14 }, // B: Periode
      { width: 13 }, // C: Tgl Mulai
      { width: 13 }, // D: Tgl Selesai
      { width: 16 }, // E: Rencana Mingguan %
      { width: 16 }, // F: Rencana Kumulatif %
      { width: 16 }, // G: Aktual Mingguan %
      { width: 16 }, // H: Aktual Kumulatif %
      { width: 22 }, // I: Planned Value (PV - Rp)
      { width: 22 }, // J: Actual Cost / Earned Value (EV - Rp)
      { width: 16 }, // K: Deviasi Bobot % (H - F)
      { width: 22 }, // L: Deviasi Nilai Rp (J - I)
      { width: 20 }, // M: Grafik Progres Batang (In-Cell Progress)
    ];

    wsKurva.mergeCells('A2:M2');
    wsKurva.getCell('A2').value = `TABEL PROGRES BERKALA & DISTRIBUSI BOBOT KURVA S — ${project.name.toUpperCase()}`;
    wsKurva.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    wsKurva.mergeCells('A3:M3');
    // Label sumber JUJUR (Fase 4): baseline hanya boleh diklaim berasal dari
    // jadwal bila tugas jadwal tersimpan benar-benar ada; tanpa tugas,
    // distribusi di bawah adalah estimasi dari bobot seksi RAB — bukan
    // "baseline terverifikasi".
    const kurvaBasisLabel = Array.isArray((project as any).scheduleTasks) && (project as any).scheduleTasks.length > 0
      ? 'Baseline dari tugas jadwal tersimpan'
      : 'Kurva S tidak tersedia — tugas jadwal belum tersimpan (buat jadwal di menu Manajemen Proyek)';
    wsKurva.getCell('A3').value = `${kurvaBasisLabel} • ${noPricedTotal ? 'Total RAB: HARGA BELUM TERSEDIA' : `Total RAB: Rp ${grandTotal.toLocaleString('id-ID')}`} • Durasi: ${project.startDate || '-'} s/d ${project.targetDate || '-'} • Rev: ${project.currentVersion || 'Rev 00'}`;
    wsKurva.getCell('A3').font = FONT_HIERARCHY.DOC_SUBTITLE;

    const kHead = wsKurva.getRow(5);
    kHead.values = [
      'MINGGU',
      'PERIODE',
      'TGL MULAI',
      'TGL SELESAI',
      'RENCANA MINGGUAN',
      'RENCANA KUMULATIF',
      'AKTUAL MINGGUAN',
      'AKTUAL KUMULATIF',
      'PLANNED VALUE (PV)',
      'EARNED VALUE (EV)',
      'DEVIASI BOBOT',
      'DEVIASI NILAI',
      'GRAFIK PROGRES',
    ];
    kHead.height = 26;
    for (let c = 1; c <= 13; c++) {
      const cell = kHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    }

    const kurvaData = generateKurvaSData(normalizedSections, grandTotal, project.startDate, project.targetDate, (project as any).scheduleTasks);
    if (kurvaData.length === 0) {
      const noteRow = wsKurva.getRow(6);
      noteRow.getCell(1).value = 'Data Kurva S tidak tersedia: belum ada tugas jadwal tersimpan untuk proyek ini.';
      noteRow.getCell(1).font = FONT_HIERARCHY.BODY_MUTED;
    }
    let cumulativeActualPercent = 0;
    let prevActualCumPct = 0;

    kurvaData.forEach((dp: any, idx: number) => {
      const r = wsKurva.getRow(6 + idx);
      const rowNum = 6 + idx;

      // W3: aktual kumulatif dari titik engine (actualProgressPercent);
      // mingguan = selisihnya. Field lama actualWeeklyPercent tidak
      // pernah ada di KurvaSDataPoint sehingga aktual ekspor selalu 0.
      const actualCumPct = dp.actualProgressPercent != null ? Number(dp.actualProgressPercent) : prevActualCumPct;
      const actualWeeklyPct = Math.max(0, actualCumPct - prevActualCumPct) / 100;
      prevActualCumPct = actualCumPct;
      cumulativeActualPercent = actualCumPct / 100;
      const plannedWeeklyPct = (Number(dp.plannedWeeklyPercent) || 0) / 100;
      const plannedWeeklyCost = Number(dp.plannedWeeklyCost) || 0;
      const cumulativePlannedCost = Number(dp.cumulativePlannedCost) || 0;
      const actualCost = Math.round(actualWeeklyPct * grandTotal);

      r.getCell(1).value = `W${dp.weekIndex}`;
      r.getCell(2).value = dp.weekLabel;
      r.getCell(3).value = dp.startDate;
      r.getCell(4).value = dp.endDate;
      r.getCell(5).value = plannedWeeklyPct;
      r.getCell(5).numFmt = NUMBER_FORMATS.PERCENT;

      if (useLiveFormulas) {
        if (idx === 0) {
          r.getCell(6).value = { formula: `IFERROR(E${rowNum}, 0)`, result: (dp.cumulativePlannedPercent || 0) / 100 };
          r.getCell(8).value = { formula: `IFERROR(G${rowNum}, 0)`, result: cumulativeActualPercent };
          r.getCell(9).value = { formula: `IFERROR(F${rowNum}*${grandTotal}, 0)`, result: cumulativePlannedCost };
          r.getCell(10).value = { formula: `IFERROR(H${rowNum}*${grandTotal}, 0)`, result: Math.round(cumulativeActualPercent * grandTotal) };
        } else {
          r.getCell(6).value = { formula: `IFERROR(F${rowNum - 1}+E${rowNum}, 0)`, result: (dp.cumulativePlannedPercent || 0) / 100 };
          r.getCell(8).value = { formula: `IFERROR(H${rowNum - 1}+G${rowNum}, 0)`, result: cumulativeActualPercent };
          r.getCell(9).value = { formula: `IFERROR(F${rowNum}*${grandTotal}, 0)`, result: cumulativePlannedCost };
          r.getCell(10).value = { formula: `IFERROR(H${rowNum}*${grandTotal}, 0)`, result: Math.round(cumulativeActualPercent * grandTotal) };
        }
        r.getCell(11).value = { formula: `IFERROR(H${rowNum}-F${rowNum}, 0)`, result: cumulativeActualPercent - ((dp.cumulativePlannedPercent || 0) / 100) };
        r.getCell(12).value = { formula: `IFERROR(J${rowNum}-I${rowNum}, 0)`, result: Math.round(cumulativeActualPercent * grandTotal) - cumulativePlannedCost };
      } else {
        r.getCell(6).value = (dp.cumulativePlannedPercent || 0) / 100;
        r.getCell(8).value = cumulativeActualPercent;
        r.getCell(9).value = cumulativePlannedCost;
        r.getCell(10).value = Math.round(cumulativeActualPercent * grandTotal);
        r.getCell(11).value = cumulativeActualPercent - ((dp.cumulativePlannedPercent || 0) / 100);
        r.getCell(12).value = Math.round(cumulativeActualPercent * grandTotal) - cumulativePlannedCost;
      }

      r.getCell(6).numFmt = NUMBER_FORMATS.PERCENT;
      r.getCell(6).font = FONT_HIERARCHY.BODY_BOLD;

      r.getCell(7).value = actualWeeklyPct;
      r.getCell(7).numFmt = NUMBER_FORMATS.PERCENT;

      r.getCell(8).numFmt = NUMBER_FORMATS.PERCENT;
      r.getCell(8).font = FONT_HIERARCHY.BODY_BOLD;

      r.getCell(9).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(10).numFmt = NUMBER_FORMATS.CURRENCY;

      r.getCell(11).numFmt = NUMBER_FORMATS.PERCENT;
      r.getCell(12).numFmt = NUMBER_FORMATS.CURRENCY;

      // In-cell visual progress bar (REPT character representation)
      const pctValue = Math.min(100, Math.max(0, Math.round((dp.cumulativePlannedPercent || 0))));
      const filledBlocks = Math.round(pctValue / 5); // 20 blocks max
      const emptyBlocks = 20 - filledBlocks;
      r.getCell(13).value = '█'.repeat(filledBlocks) + '░'.repeat(emptyBlocks) + ` ${pctValue}%`;
      r.getCell(13).font = { name: 'Consolas', size: 8.5, color: { argb: EXCEL_COLORS.PRIMARY_BLUE } };
      r.getCell(13).alignment = { vertical: 'middle', horizontal: 'left' };

      for (let c = 1; c <= 13; c++) {
        r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
      }
    });

    // Grafik garis Kurva S native di bawah tabel (seperti menu
    // Manajemen): seri menunjuk kolom F/H tabel ini. Realisasi hanya
    // digambar bila ada progres aktual tercatat — tanpa data, tidak
    // ada garis realisasi karangan.
    if (kurvaData.length > 0) {
      let prevActual = 0;
      const actualCumulative = kurvaData.map((dp: any) => {
        const pct = dp.actualProgressPercent != null ? Number(dp.actualProgressPercent) : prevActual;
        prevActual = pct;
        return pct / 100;
      });
      kurvaSChartSpec = {
        sheetName: '13_Kurva_S',
        headerRow: 5,
        firstDataRow: 6,
        categories: kurvaData.map((dp: any) => `W${dp.weekIndex}`),
        plannedCumulative: kurvaData.map(
          (dp: any) => (Number(dp.cumulativePlannedPercent) || 0) / 100
        ),
        actualCumulative: actualCumulative.some((v) => v > 0) ? actualCumulative : null,
        title: `Kurva S — ${project.name}`,
        anchorRow: 6 + kurvaData.length + 1,
      };
    }
  }

  // =========================================================================
  // 14. SHEET: 14_Cashflow
  // =========================================================================
  if (shouldIncludeSheet('cashflow', options) && !isBoqMc0Only) {
    const wsCash = wb.addWorksheet('14_Cashflow', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
    });

    applyPrintSetup(wsCash, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'PROYEKSI ARUS KAS (CASHFLOW)',
      revision: project.currentVersion,
      printTitlesRow: '5:5',
    });

    wsCash.columns = [
      { width: 14 }, // Periode
      { width: 22 }, // Inflow
      { width: 22 }, // Outflow Bahan
      { width: 22 }, // Outflow Upah
      { width: 22 }, // Net Cashflow
    ];

    wsCash.mergeCells('A2:E2');
    wsCash.getCell('A2').value = `PROYEKSI ARUS KAS (CASH FLOW) — ${project.name.toUpperCase()}`;
    wsCash.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    // D-16: label asumsi cashflow — inflow adalah skema termin ASUMSI,
    // bukan data termin proyek; outflow mengikuti Kurva S dengan rasio
    // bahan:upah dari komponen RAB.
    wsCash.mergeCells('A3:E3');
    const cashAssumption = wsCash.getCell('A3');
    cashAssumption.value = 'INFLOW adalah ASUMSI termin 20% uang muka / 30% termin tengah / 40% termin akhir / 10% retensi dari nilai kontrak — bukan data termin proyek. Outflow = biaya rencana mingguan Kurva S; rasio bahan:upah dari komponen RAB (fallback 65:35 bila komponen tidak tersedia).';
    cashAssumption.font = FONT_HIERARCHY.DOC_SUBTITLE;
    cashAssumption.alignment = { vertical: 'middle', wrapText: true };
    wsCash.getRow(3).height = 30;

    const cfHead = wsCash.getRow(5);
    cfHead.values = ['PERIODE', 'INFLOW TERMIN (RP)', 'OUTFLOW BAHAN (RP)', 'OUTFLOW UPAH & ALAT (RP)', 'NET CASH FLOW (RP)'];
    cfHead.height = 24;
    for (let c = 1; c <= 5; c++) {
      const cell = cfHead.getCell(c);
      cell.font = FONT_HIERARCHY.TABLE_HEADER;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_COLORS.NAVY_DARK } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    // Basis outflow = biaya langsung (plannedWeeklyCost dari kurva),
    // inflow termin = grandTotal kontrak — dua basis memang berbeda dan
    // kini eksplisit; sebelumnya kurva cashflow memakai grandTotal
    // sehingga outflow ikut membengkak sebesar margin+pajak.
    const kurvaPoints = generateKurvaSData(normalizedSections, directCost, project.startDate, project.targetDate, (project as any).scheduleTasks);
    const cashFlowPoints = generateCashFlowData(kurvaPoints, grandTotal, normalizedSections);
    if (cashFlowPoints.length === 0) {
      // S-03: pola sheet 13 — kurva kosong dinyatakan eksplisit, bukan
      // tabel kosong tanpa keterangan.
      const noteRow = wsCash.getRow(6);
      noteRow.getCell(1).value = 'Data arus kas tidak tersedia: belum ada tugas jadwal tersimpan untuk proyek ini.';
      noteRow.getCell(1).font = FONT_HIERARCHY.BODY_MUTED;
    }

    cashFlowPoints.forEach((dp: any, idx: number) => {
      const r = wsCash.getRow(6 + idx);
      const rowNum = 6 + idx;
      r.getCell(1).value = dp.weekLabel;
      r.getCell(2).value = dp.inflow;
      r.getCell(2).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(3).value = dp.outflowMaterial;
      r.getCell(3).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(4).value = dp.outflowLabor;
      r.getCell(4).numFmt = NUMBER_FORMATS.CURRENCY;

      if (useLiveFormulas) {
        r.getCell(5).value = { formula: `IFERROR(B${rowNum}-C${rowNum}-D${rowNum}, 0)`, result: dp.netWeekly };
      } else {
        r.getCell(5).value = dp.netWeekly;
      }
      r.getCell(5).numFmt = NUMBER_FORMATS.CURRENCY;
      r.getCell(5).font = FONT_HIERARCHY.BODY_BOLD;

      for (let c = 1; c <= 5; c++) r.getCell(c).border = { bottom: BORDER_THIN_LIGHT };
    });
  }

  // =========================================================================
  // 15. SHEET: 15_Notes
  // =========================================================================
  if (shouldIncludeSheet('notes', options)) {
    const wsNotes = wb.addWorksheet('15_Notes', {
      views: [{ showGridLines: true }],
    });

    applyPrintSetup(wsNotes, {
      orientation: 'portrait',
      projectName: project.name,
      documentTitle: 'CATATAN TEKNIS & SYARAT PELAKSANAAN',
      revision: project.currentVersion,
    });

    wsNotes.columns = [{ width: 6 }, { width: 30 }, { width: 65 }];

    wsNotes.mergeCells('A2:C2');
    wsNotes.getCell('A2').value = 'CATATAN TEKNIS, ASUMSI & SYARAT PELAKSANAAN';
    wsNotes.getCell('A2').font = FONT_HIERARCHY.SECTION_TITLE;

    const notesList = [
      ['Ruang Lingkup Pekerjaan', 'RAB ini mencakup pekerjaan persiapan, struktur beton bertulang, dinding, finishing arsitektur, dan instalasi MEP sesuai gambar rencana.'],
      ['Standar Acuan Koefisien', 'Seluruh analisa harga satuan merujuk pada Pedoman AHSP Kementerian PUPR & SNI Terkini.'],
      ['Masa Berlaku Harga', 'Harga material, upah kerja, dan alat sewa berlaku selama 30 hari kalender sejak tanggal penerbitan dokumen resmi.'],
      ['Ketentuan Pembayaran', 'Skema pembayaran bertahap (Termin Fisik): DP 20%, Termin Progres 50%, Termin Progres 100%, Retensi Pemeliharaan 5% selama 90 hari kalender.'],
      ['Pekerjaan Tambah Kurang', 'Pekerjaan tambah/kurang hanya sah apabila disetujui secara tertulis melalui Berita Acara Site Instruction (SI) yang ditandatangani Pengawas Lapangan.'],
      ['Integritas Formula Matematika', 'Seluruh lembar kerja Excel ini menggunakan formula aktif live (SUM, Perkalian Kuantitas, Pembobotan %, dan Rekapitulasi Otomatis).'],
      ['Jaminan Mutu & Retensi', 'Kontraktor wajib memberikan jaminan masa pemeliharaan selama minimal 90 hari kalender terhitung sejak Berita Acara Serah Terima Pertama (PHO).'],
      // P0 ekspor 2026-10-26: jejak audit parsial — total pada dokumen ini
      // tidak mencakup item tanpa harga (bukan total resmi final).
      ...(exportSummary.isPartial
        ? [['Status Total Dokumen', exportPartialNote + '. Perincian per sumber: resmi Rp ' + exportSummary.officialTotal.toLocaleString('id-ID') + '; referensi pasar Rp ' + exportSummary.marketTotal.toLocaleString('id-ID') + '; manual Rp ' + exportSummary.manualTotal.toLocaleString('id-ID') + '; lainnya Rp ' + exportSummary.otherTotal.toLocaleString('id-ID') + '.'] as [string, string]]
        : []),
    ];

    notesList.forEach((n, idx) => {
      const r = 5 + idx;
      wsNotes.getCell(`A${r}`).value = idx + 1;
      wsNotes.getCell(`B${r}`).value = n[0];
      wsNotes.getCell(`B${r}`).font = FONT_HIERARCHY.BODY_BOLD;
      wsNotes.getCell(`C${r}`).value = n[1];
      wsNotes.getCell(`C${r}`).font = FONT_HIERARCHY.BODY;

      for (let c = 1; c <= 3; c++) wsNotes.getCell(r, c).border = { bottom: BORDER_THIN_LIGHT };
    });
  }

  // =========================================================================
  // FILE DOWNLOAD TRIGGER (P5: dipindah ke finalizeWorkbook bersama —
  // perilaku jalur 16-sheet tidak berubah)
  // =========================================================================
  return finalizeWorkbook(wb, preset, project, kurvaSChartSpec);
}

export const exportProjectToExcel = exportRABToProfessionalExcel;

/**
 * Bangun teks kolom "Sumber" untuk satu item RAB (dipakai sheet RAB).
 * Diekstrak sebagai fungsi murni agar dapat diuji unit.
 *
 * Aturan:
 * - PRICE_UNRESOLVED → "HARGA BELUM TERSEDIA" — dicek PERTAMA, sebelum
 *   cabang kind apa pun (Continuation §5-C): item tanpa harga TIDAK
 *   PERNAH dilabeli OFFICIAL_AHSP / REFERENSI PASAR / ASUMSI. Kombinasi
 *   status UNRESOLVED + kind OFFICIAL_AHSP dapat diproduksi factory
 *   (kode AHSP kanonis-SAFE tetapi resolusi harga gagal) — sebelumnya
 *   cabang OFFICIAL_AHSP mendahului dan menampilkan kode/'RESMI AHSP'.
 * - PRICE_MANUAL → "INPUT MANUAL" (jangan tampilkan seolah harga resmi AHSP).
 * - OFFICIAL_AHSP + jejak UNIT_CONVERTED → tambah penanda konversi ringkas
 *   namun dapat diaudit (satuan & harga sumber, satuan hasil, faktor, dasar).
 * - OFFICIAL_AHSP tanpa konversi → tampil seperti sebelumnya (tanpa penanda).
 * - Kind UNRESOLVED TANPA status UNRESOLVED bukan berarti tanpa harga
 *   (factory menurunkannya dari klaim OFFICIAL_AHSP yang identitasnya
 *   tidak aman, sementara harganya sendiri bisa teresolusi) — jadi tidak
 *   lagi memaksa teks "HARGA BELUM TERSEDIA"; jatuh ke label legacy.
 */
function buildExcelSourceTextBase(itm: {
  priceStatus?: string;
  priceSourceKind?: string;
  priceSourceLabel?: string;
  priceSourceExplanation?: string;
  priceSourceName?: string | null;
  priceSourceSupplier?: string | null;
  priceSourceDate?: string | null;
  priceSourceRegion?: string | null;
  volumeSource?: string;
  ahspCode?: string;
}): string {
  const priceStatus = itm.priceStatus;
  const isPriceUnresolved = priceStatus === 'PRICE_UNRESOLVED';
  const isManualPrice = priceStatus === 'PRICE_MANUAL';
  const srcKind = itm.priceSourceKind;
  const srcLabel = itm.priceSourceLabel;
  const srcExpl = itm.priceSourceExplanation;
  // Continuation §5-C: status UNRESOLVED mengalahkan SEMUA label kind —
  // item tanpa harga tidak pernah tampil sebagai sumber resmi/pasar/asumsi.
  // Kode AHSP tetap terlihat sebagai konteks sesudah penanda (bukan klaim).
  if (isPriceUnresolved) {
    return 'HARGA BELUM TERSEDIA — ' + (itm.volumeSource || itm.ahspCode || 'MANUAL');
  }
  if (isManualPrice) {
    // Harga dioverride pengguna — jangan tampilkan seolah harga resmi AHSP.
    return `INPUT MANUAL${srcExpl ? ' — ' + srcExpl : ''}`;
  }
  if (srcKind === 'EZRAB_ASSUMPTION') {
    return `ASUMSI — PERLU VERIFIKASI${srcExpl ? ' — ' + srcExpl : ''}`;
  }
  if (srcKind === 'MARKET_REFERENCE') {
    // Final Fix: metadata pasar tampil bila tercatat; tanpa metadata tetap
    // tampil polos (tidak dikarang).
    const supplier = itm.priceSourceSupplier || itm.priceSourceName || '';
    const meta = [supplier, itm.priceSourceDate ? `berlaku ${itm.priceSourceDate}` : '', itm.priceSourceRegion || ''].filter(Boolean).join(' · ');
    return `REFERENSI PASAR${meta ? ` (${meta})` : ''}${srcExpl ? ' — ' + srcExpl : ''}`;
  }
  if (srcKind === 'OFFICIAL_AHSP') {
    const base = itm.volumeSource || itm.ahspCode || 'RESMI AHSP';
    // Transparansi konversi: hanya item yang benar-benar memakai konversi
    // whitelist (ada jejak UNIT_CONVERTED di provenance) yang diberi penanda.
    const trail = extractConversionTrail(srcExpl);
    return trail ? `${base} — KONVERSI SATUAN: ${trail}` : base;
  }
  // Continuation §5-C: cabang lama `srcKind === 'UNRESOLVED'` dihapus —
  // kind UNRESOLVED tanpa status UNRESOLVED berarti klaim sumber ditolak
  // factory (identitas AHSP tidak aman), BUKAN berarti item tanpa harga;
  // memaksa teks HARGA BELUM TERSEDIA di sini membuat item BERHARGA
  // tampil seolah tanpa harga. Jatuh ke label legacy di bawah.
  // legacy: no source kind recorded
  return srcLabel || itm.volumeSource || itm.ahspCode || 'MANUAL';
}

/**
 * Price Integrity Gate 2026-11-06: pembungkus ekspor buildExcelSourceText —
 * peringatan validasi harga yang tersimpan di item RAB (mis. catatan
 * lintas-wilayah §9 dan penanda INDEX_ONLY dari sinkronisasi QTO) ikut
 * tampil di kolom Sumber Excel. Sebelumnya peringatan itu tidak pernah
 * mencapai ekspor mana pun. Tanpa peringatan tersimpan, teks identik
 * dengan perilaku lama.
 */
export function buildExcelSourceText(itm: {
  priceStatus?: string;
  priceSourceKind?: string;
  priceSourceLabel?: string;
  priceSourceExplanation?: string;
  priceSourceName?: string | null;
  priceSourceSupplier?: string | null;
  priceSourceDate?: string | null;
  priceSourceRegion?: string | null;
  priceValidationWarnings?: string[];
  volumeSource?: string;
  ahspCode?: string;
}): string {
  const base = buildExcelSourceTextBase(itm);
  const warnings = (itm.priceValidationWarnings ?? []).filter((w) => typeof w === 'string' && w.trim().length > 0);
  return warnings.length > 0 ? `${base} — PERINGATAN: ${warnings.join(' ')}` : base;
}
