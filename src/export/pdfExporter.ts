import jsPDFConstructor, * as jspdfNamespace from 'jspdf';
import autoTableFn, * as autoTableNamespace from 'jspdf-autotable';
import fileSaver from 'file-saver';
const saveAs = (fileSaver as any)?.saveAs || fileSaver;
import { Project, Company, EstimateVersion, RABSection, RabItem } from '../types';
import { formatRupiah, formatNumberId } from '../engine/formulaEngine';
import {
  effectiveProjectPricingStateForProject,
  formatPricingBasisLabel,
} from '../engine/pricing/projectPriceModes';
import { terbilangIndo } from './exportDesignSystem';
import { renderPdfWatermark } from './pdfWatermark';
import { loadOfficialEzrabEmblem, loadOfficialEzrabLogo } from './pdfAssets';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { loadVersioned } from '../engine/storage/hardenedStorage';
import { extractConversionTrail } from './conversionTrail';
import { isExportPriceValid, exportItemAmount, summarizeExportSections } from './priceIntegrity';
// D1 (2026-11-19): baris lama masih menyimpan awalan "[Chat AI] " di
// deskripsinya; spreadsheet sudah menampilkannya bersih via helper ini
// (stripChatAiPrefix) — ekspor memakai helper yang sama di titik baca,
// tanpa mengubah data tersimpan.
import { stripChatAiPrefix } from '../ai-tools/ezrab-ai/workItemTitle';
import { resolveProjectIdentity } from '../lib/projectIdentity';

/**
 * Bangun anotasi sumber harga untuk sel deskripsi item di PDF.
 * Diekstrak sebagai fungsi murni agar dapat diuji unit.
 *
 * - PRICE_MANUAL → penanda [INPUT MANUAL — bukan harga resmi AHSP].
 * - Jejak UNIT_CONVERTED → penanda [KONVERSI SATUAN: ...] ringkas namun
 *   dapat diaudit. Item resmi tanpa konversi tidak mendapat penanda.
 */
export function buildPdfSourceAnnotations(item: {
  priceStatus?: string;
  priceSourceKind?: string;
  priceSourceExplanation?: string;
  priceValidationWarnings?: string[];
  priceSourceName?: string | null;
  priceSourceSupplier?: string | null;
  priceSourceDate?: string | null;
  priceSourceRegion?: string | null;
  isPartial?: boolean | null;
  unresolvedComponentCount?: number | null;
}): string {
  const isUnresolved = item.priceStatus === 'PRICE_UNRESOLVED';
  const isManualPrice = item.priceStatus === 'PRICE_MANUAL';
  const isAssumption = item.priceSourceKind === 'EZRAB_ASSUMPTION';
  const conversionTrail = extractConversionTrail(item.priceSourceExplanation);
  // ONE-PASS Task D: samakan informasi sumber PDF dengan Excel —
  // (1) flag parsial eksplisit item tampil sebagai anotasi (sebelumnya PDF
  // hanya tahu status per item, bukan kelengkapan rinciannya);
  // (2) REFERENSI PASAR mendapat label + metadata tercatat (pemasok/
  // tanggal/wilayah sumber) seperti kolom Sumber Excel — metadata hanya
  // ditampilkan bila benar-benar tercatat, tidak dikarang. Harga item
  // hasil sinkron QTO adalah campuran banyak komponen: anotasinya tetap
  // per kelas item ini, TIDAK mengklaim satu sumber resmi terverifikasi.
  const flaggedPartial =
    item.isPartial === true ||
    (typeof item.unresolvedComponentCount === 'number' && item.unresolvedComponentCount > 0);
  const partialNote = flaggedPartial
    ? `\n[HARGA PARSIAL — ${
        typeof item.unresolvedComponentCount === 'number' && item.unresolvedComponentCount > 0
          ? `${item.unresolvedComponentCount} komponen belum memiliki harga; `
          : ''
      }total baris ini bukan total lengkap]`
    : '';
  let marketNote = '';
  if (item.priceSourceKind === 'MARKET_REFERENCE' && !isManualPrice) {
    const supplier = item.priceSourceSupplier || item.priceSourceName || '';
    const meta = [
      supplier,
      item.priceSourceDate ? `berlaku ${item.priceSourceDate}` : '',
      item.priceSourceRegion || '',
    ]
      .filter(Boolean)
      .join(' · ');
    marketNote = `\n[REFERENSI PASAR${meta ? ` (${meta})` : ''} — bukan harga resmi AHSP]`;
  }
  // Price Integrity Gate 2026-11-06: peringatan validasi harga tersimpan
  // (catatan lintas-wilayah §9, penanda INDEX_ONLY dari sinkronisasi QTO)
  // diteruskan ke anotasi PDF — sebelumnya tidak mencapai ekspor mana pun.
  const warnings = (item.priceValidationWarnings ?? [])
    .filter((w) => typeof w === 'string' && w.trim().length > 0)
    .map((w) => `\n[PERINGATAN HARGA: ${w}]`)
    .join('');
  return (
    (isUnresolved ? '\n(Harga belum tersedia — bukan Rp0)' : '') +
    partialNote +
    (isAssumption ? '\n[ASUMSI — PERLU VERIFIKASI, bukan harga resmi AHSP]' : '') +
    (isManualPrice ? '\n[INPUT MANUAL — bukan harga resmi AHSP]' : '') +
    marketNote +
    (conversionTrail ? `\n[KONVERSI SATUAN: ${conversionTrail}]` : '') +
    warnings
  );
}
// PHASE 1 (audit §16): single canonical default set, so the PDF agrees with the screen.

const SafeJsPDF: any =
  (jspdfNamespace as any).default?.jsPDF ||
  (jspdfNamespace as any).default ||
  (jspdfNamespace as any).jsPDF ||
  jsPDFConstructor;

const safeAutoTable: any =
  (autoTableNamespace as any).default || autoTableFn;

export interface PDFExportOptions {
  subscriptionPlan?: 'free' | 'trial' | 'basic' | 'pro' | 'enterprise';
  isWatermarkRequired?: boolean;
  companyLogoUrl?: string; // Data URL or verified image
  /**
   * MASTER PRICING §12: daftar versi estimasi proyek (opsional).
   * Bila disediakan, pin AHSP/harga master pada baris Basis Harga
   * cover diambil dari versi estimasi AKTIF proyek; bila tidak,
   * pin dibaca sebagai default legacy.
   */
  estimateVersions?: readonly EstimateVersion[];
  leadEstimatorName?: string;
  directorName?: string;
  clientApproverName?: string;
  documentNumberOverride?: string;
  revisionOverride?: string;
  accentColor?: string;
}

// Color Palette for Official Construction Documents
const DOC_COLORS = {
  NAVY_PRIMARY: [15, 23, 42] as [number, number, number], // #0F172A
  NAVY_SECONDARY: [30, 41, 59] as [number, number, number], // #1E293B
  BLUE_ACCENT: [37, 99, 235] as [number, number, number], // #2563EB
  BLUE_LIGHT: [239, 246, 255] as [number, number, number], // #EFF6FF
  SLATE_MUTED: [100, 116, 139] as [number, number, number], // #64748B
  SLATE_LIGHT: [241, 245, 249] as [number, number, number], // #F1F5F9
  BORDER_COLOR: [203, 213, 225] as [number, number, number], // #CBD5E1
  TEXT_DARK: [15, 23, 42] as [number, number, number],
  TEXT_BODY: [51, 65, 85] as [number, number, number], // #334155
};

/**
 * Main export function to generate high-end, professional construction RAB PDF.
 */
export async function exportProjectToPDF(
  project: Project,
  company: Company,
  options?: PDFExportOptions
): Promise<any> {
  // 1. Validation & Safety Checks
  if (!project) {
    throw new Error('Data proyek tidak ditemukan.');
  }

  const sections = UnifiedProjectEngine.normalizeSections(project);
  if (sections.length === 0) {
    throw new Error('Tidak ada data rincian pekerjaan (RAB) yang dapat diekspor.');
  }

  const costs = UnifiedProjectEngine.computeCostSummaryFromSections(project, sections);

  // P0 ekspor 2026-10-26: ringkasan digating STATUS (priceIntegrity) —
  // total per seksi, bobot, dan hitungan item tanpa harga tidak lagi
  // memakai subtotal/totalPrice tersimpan mentah.
  const exportSummary = summarizeExportSections(sections as any);

  // 2. Resolve Subscription & Watermark Entitlement (FAIL-CLOSED SECURITY)
  const plan = options?.subscriptionPlan || 'free';
  const isPaid = plan === 'basic' || plan === 'pro' || plan === 'enterprise';
  // FREE and TRIAL tiers ALWAYS mandate the watermark. Client override is strictly ignored.
  const isWatermarkRequired = !isPaid ? true : (options?.isWatermarkRequired ?? false);

  // 3. Preload Official EZRAB Assets
  const [officialEmblem, officialLogo] = await Promise.all([
    loadOfficialEzrabEmblem(),
    loadOfficialEzrabLogo(),
  ]);

  // Company logo resolution (respecting paid plan status and aspect ratio)
  const effectiveCompanyLogo = isPaid && (options?.companyLogoUrl || company.logo)
    ? (options?.companyLogoUrl || company.logo)
    : officialLogo;

  // 4. Initialize jsPDF Document (Portrait for Cover & Summary)
  const doc = new SafeJsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm

  const watermarkOpts = {
    enabled: isWatermarkRequired,
    emblemDataUrl: officialEmblem,
    text: 'EZRAB AI — FREE / TRIAL VERSION',
    opacity: 0.08,
  };

  // W3 Laporan: nomor dokumen TIDAK dikarang ('PRJ-2026-001' lama bisa
  // bertabrakan dengan proyek nyata lain) — kosong tampil jujur.
  // W3 Laporan: identitas dibaca lewat resolver kanonis (M-01) — proyek
  // yang diisi via Info Proyek (province/cityRegency/ownerName) tampil
  // sama seperti proyek dari form (location/clientName).
  const identity = resolveProjectIdentity(project as any);
  const documentNumber = options?.documentNumberOverride || project.projectNumber || 'Belum diisi';
  const revisionNumber = options?.revisionOverride || project.currentVersion || 'Rev. 0.0';
  const dateFormatted = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // =========================================================================
  // HALAMAN 1 — COVER (PORTRAIT)
  // =========================================================================

  // Decorative border margin
  doc.setDrawColor(...DOC_COLORS.BLUE_ACCENT);
  doc.setLineWidth(0.8);
  doc.rect(10, 10, pageWidth - 20, pageHeight - 20);

  doc.setDrawColor(...DOC_COLORS.BORDER_COLOR);
  doc.setLineWidth(0.3);
  doc.rect(12, 12, pageWidth - 24, pageHeight - 24);

  // Watermark on Cover (if free/trial)
  renderPdfWatermark(doc, pageWidth, pageHeight, watermarkOpts);

  // Top Logo / Header in Cover
  const logoTopY = 22;
  if (effectiveCompanyLogo) {
    try {
      // Fit logo in a clean 48mm width x 20mm height box without distortion
      doc.addImage(effectiveCompanyLogo, 'PNG', 20, logoTopY, 45, 15);
    } catch (e) {
      console.warn('[PDF Cover] Failed to render company logo, using text header:', e);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
      doc.text(company.name.toUpperCase(), 20, logoTopY + 8);
    }
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
    doc.text(company.name.toUpperCase(), 20, logoTopY + 8);
  }

  // Company contact right side of cover header
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  const compName = company.name || '-';
  const compAddress = company.address || '-';
  const compPhone = company.phone || '-';
  const compTax = company.taxNumber || '-';
  doc.text(compName, pageWidth - 20, logoTopY + 4, { align: 'right' });
  doc.text(compAddress, pageWidth - 20, logoTopY + 8, { align: 'right' });
  doc.text(`Telp: ${compPhone} | NPWP: ${compTax}`, pageWidth - 20, logoTopY + 12, { align: 'right' });

  // Divider Line
  doc.setDrawColor(...DOC_COLORS.BLUE_ACCENT);
  doc.setLineWidth(0.6);
  doc.line(20, logoTopY + 18, pageWidth - 20, logoTopY + 18);

  // Title Box in middle of Cover
  const titleY = 82;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
  doc.text('RENCANA ANGGARAN BIAYA', pageWidth / 2, titleY, { align: 'center' });

  doc.setFontSize(12);
  doc.setTextColor(...DOC_COLORS.BLUE_ACCENT);
  doc.text('( R A B )', pageWidth / 2, titleY + 8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text('DOKUMEN PENAWARAN & ESTIMASI BIAYA KONSTRUKSI', pageWidth / 2, titleY + 15, { align: 'center' });

  // Blue Accent Bar
  doc.setFillColor(...DOC_COLORS.BLUE_ACCENT);
  doc.rect((pageWidth / 2) - 25, titleY + 20, 50, 1.2, 'F');

  // Project Identity Metadata Box (Formal Certificate Grid)
  const metaBoxY = titleY + 30;
  // MASTER PRICING §12: Basis Harga — mode harga proyek (§10) + pin
  // AHSP / harga master yang berlaku. Pin '(default)' = default
  // legacy, bukan pin tercatat pada versi estimasi aktif.
  const pricingBasisLabel = formatPricingBasisLabel(
    effectiveProjectPricingStateForProject(project, options?.estimateVersions ?? null),
  );
  const metaBody = [
    [{ content: 'Nama Proyek', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${project.name}`],
    [{ content: 'Lokasi Proyek', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${identity.location || 'Belum diisi'}`],
    [{ content: 'Pemilik Pekerjaan (Klien)', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${identity.clientName || 'Belum diisi'}`],
    [{ content: 'Kontraktor / Konsultan', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${company.name}`],
    [{ content: 'Nomor Dokumen', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${documentNumber}`],
    [{ content: 'Status / Revisi', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${revisionNumber} (${(project.status || 'DRAFT').toUpperCase()})`],
    [{ content: 'Tanggal Dokumen', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${dateFormatted}`],
    [{ content: 'Penyusun (Lead Estimator)', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${options?.leadEstimatorName || company.leadEstimatorName || '-'}`],
    [{ content: 'Basis Harga', styles: { fontStyle: 'bold', textColor: DOC_COLORS.NAVY_PRIMARY } }, `: ${pricingBasisLabel}`],
  ];

  safeAutoTable(doc, {
    startY: metaBoxY,
    body: metaBody,
    theme: 'plain',
    tableWidth: 160,
    styles: {
      fontSize: 9,
      cellPadding: 2,
      textColor: DOC_COLORS.TEXT_BODY,
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: 50 },
      1: { cellWidth: 110 },
    },
    margin: { left: 25, right: 25 },
  });

  // Grand Total Highlight Banner on Cover
  const coverTableEndY = (doc as any).lastAutoTable.finalY || (metaBoxY + 50);
  const totalCardY = coverTableEndY + 8;

  doc.setFillColor(...DOC_COLORS.BLUE_LIGHT);
  doc.setDrawColor(...DOC_COLORS.BLUE_ACCENT);
  doc.setLineWidth(0.4);
  doc.roundedRect(25, totalCardY, pageWidth - 50, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...DOC_COLORS.BLUE_ACCENT);
  // W3 Laporan: label pajak mengikuti opt-in nyata — sebelumnya selalu
  // "(TERMASUK PPN)" walau PPN nonaktif dan taxAmount 0.
  const taxLabel = (costs as any).ppnEnabled === true
    ? '(TERMASUK PPN)'
    : '(PPN TIDAK DIHITUNG)';
  doc.text(exportSummary.isPartial
    ? `TOTAL ESTIMASI ANGGARAN BIAYA ${taxLabel} — PARSIAL (${exportSummary.unpricedCount} item belum memiliki harga)`
    : `TOTAL ESTIMASI ANGGARAN BIAYA ${taxLabel}`, pageWidth / 2, totalCardY + 6.5, { align: 'center' });

  doc.setFontSize(16);
  doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
  doc.text(formatRupiah(costs.grandTotal), pageWidth / 2, totalCardY + 14, { align: 'center' });

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text(`Terbilang: ${terbilangIndo(costs.grandTotal)}`, pageWidth / 2, totalCardY + 20, { align: 'center' });

  // Cover Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text(
    `Dokumen Sah Dihasilkan oleh Platform EZRAB AI Konstruksi • ${new Date().getFullYear()}`,
    pageWidth / 2,
    pageHeight - 16,
    { align: 'center' }
  );

  // =========================================================================
  // HALAMAN 2 — IDENTITAS TEKNIS & REKAPITULASI BIAYA (PORTRAIT)
  // =========================================================================
  doc.addPage('a4', 'portrait');

  // Watermark for page 2
  renderPdfWatermark(doc, pageWidth, pageHeight, watermarkOpts);

  // Running Header Page 2
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
  doc.text('REKAPITULASI RENCANA ANGGARAN BIAYA (RAB)', 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text(`Proyek: ${project.name} | No: ${documentNumber} | Tanggal: ${dateFormatted}`, 14, 21);

  doc.setDrawColor(...DOC_COLORS.BLUE_ACCENT);
  doc.setLineWidth(0.6);
  doc.line(14, 23, pageWidth - 14, 23);

  // Project Technical Parameters Sub-table
  // W3 Laporan: luas TIDAK dikarang (fallback 120/150 m² lama membuat
  // biaya/m² terhitung dari pembagi fiktif — probe: Rp191.667/m² dari
  // luas karangan). Tanpa luas tercatat (>0), biaya/m² tidak dapat
  // dihitung dan tampil jujur.
  const buildingArea = typeof project.buildingArea === 'number' && project.buildingArea > 0 ? project.buildingArea : null;
  const landArea = typeof project.landArea === 'number' && project.landArea > 0 ? project.landArea : null;
  const costPerM2 = buildingArea ? Math.round(costs.grandTotal / buildingArea) : null;

  const techParamsBody = [
    [
      { content: 'Jenis Bangunan:', styles: { fontStyle: 'bold' } },
      project.buildingType || 'Belum diisi',
      { content: 'Luas Bangunan:', styles: { fontStyle: 'bold' } },
      buildingArea ? `${buildingArea} m² (Tanah: ${landArea ? `${landArea} m²` : 'Belum diisi'})` : 'Belum diisi',
    ],
    [
      { content: 'Standar Regional:', styles: { fontStyle: 'bold' } },
      (project as any).regionalStandard || 'Belum diisi',
      { content: 'Estimasi Biaya / m²:', styles: { fontStyle: 'bold' } },
      costPerM2 !== null ? `${formatRupiah(costPerM2)} / m²` : 'Belum dapat dihitung (luas belum diisi)',
    ],
  ];

  safeAutoTable(doc, {
    startY: 26,
    body: techParamsBody as any,
    theme: 'plain',
    tableWidth: 182,
    styles: { fontSize: 8, cellPadding: 1.2, textColor: DOC_COLORS.TEXT_BODY },
    columnStyles: {
      0: { cellWidth: 32 },
      1: { cellWidth: 59 },
      2: { cellWidth: 32 },
      3: { cellWidth: 59 },
    },
    margin: { left: 14, right: 14 },
  });

  // WBS Category Summary Rows
  const recapRows: any[] = [];
  sections.forEach((sec, idx) => {
    // P0 ekspor 2026-10-26: total & bobot seksi digating status.
    const gatedSecTotal = exportSummary.sections[idx]?.pricedTotal ?? sec.subtotal;
    const weightPercent = costs.directCost > 0 ? (gatedSecTotal / costs.directCost) * 100 : 0;
    recapRows.push([
      (idx + 1).toString(),
      sec.name,
      `${formatNumberId(weightPercent, 2)} %`,
      formatRupiah(gatedSecTotal),
    ]);
  });

  // Subtotal Direct Cost Row
  recapRows.push([
    '',
    { content: 'JUMLAH BIAYA LANGSUNG FISIK (DIRECT COST)', styles: { fontStyle: 'bold', halign: 'right' } },
    // W3 Laporan: 100% hanya bila ada biaya langsung berharga; proyek
    // tanpa item berharga tidak boleh mengklaim bobot 100%.
    { content: costs.directCost > 0 ? '100,00 %' : '—', styles: { fontStyle: 'bold', halign: 'center' } },
    { content: formatRupiah(costs.directCost), styles: { fontStyle: 'bold', halign: 'right' } },
  ]);

  // Overhead Row
  if (costs.overheadPercent > 0) {
    recapRows.push([
      '',
      { content: `Biaya Overhead Umum (${costs.overheadPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(costs.overheadPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(costs.overheadAmount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }

  // Profit Row
  if (costs.profitPercent > 0) {
    recapRows.push([
      '',
      { content: `Keuntungan Kontraktor (${costs.profitPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(costs.profitPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(costs.profitAmount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }

  // W3 Laporan: baris kontingensi & markup direksi — tanpa baris ini
  // tangga rekap tidak menjumlah ke grand total untuk proyek yang
  // mengonfigurasikannya (mesin kanonis memasukkannya ke subtotal).
  if ((costs.contingencyPercent ?? 0) > 0) {
    recapRows.push([
      '',
      { content: `Kontingensi (${costs.contingencyPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(costs.contingencyPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(costs.contingencyAmount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }
  if ((costs.directorMarkupPercent ?? 0) > 0) {
    recapRows.push([
      '',
      { content: `Markup Direksi (${costs.directorMarkupPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(costs.directorMarkupPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(costs.directorMarkupTotal), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }

  // Tax PPN Row
  if (costs.taxAmount > 0) {
    recapRows.push([
      '',
      { content: `Pajak Pertambahan Nilai (PPN ${costs.taxPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(costs.taxPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(costs.taxAmount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }

  // Tax PPh Row — Batch 4 (addendum): print the canonical engine's PPh figure.
  // The previous export-layer recompute used the direct-cost base while the
  // engine (whose total this row sits above) allocates PPh on the taxable
  // subtotal, and it ignored the pphEnabled opt-in flag entirely.
  const pphPercent = (costs as any).pphPercent || 0;
  if ((costs as any).pphEnabled === true && pphPercent > 0) {
    const pphAmount = (costs as any).pphAmount || 0;
    recapRows.push([
      '',
      { content: `Pajak Penghasilan (PPh Final ${pphPercent}%)`, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: `${formatNumberId(pphPercent, 2)} %`, styles: { halign: 'center', textColor: DOC_COLORS.SLATE_MUTED } },
      { content: formatRupiah(pphAmount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    ]);
  }

  // Grand Total Highlight Row
  recapRows.push([
    '',
    {
      content: 'TOTAL BIAYA KESELURUHAN (GRAND TOTAL)',
      styles: {
        fontStyle: 'bold',
        halign: 'right',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
    {
      content: '-',
      styles: {
        fontStyle: 'bold',
        halign: 'center',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
    {
      content: formatRupiah(costs.grandTotal),
      styles: {
        fontStyle: 'bold',
        halign: 'right',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
  ]);

  safeAutoTable(doc, {
    startY: (doc as any).lastAutoTable.finalY + 4,
    head: [['No', 'Uraian Kelompok Pekerjaan (WBS)', 'Bobot (%)', 'Jumlah Harga (Rp)']],
    body: recapRows,
    theme: 'grid',
    tableWidth: 182,
    headStyles: {
      fillColor: DOC_COLORS.NAVY_PRIMARY,
      textColor: [255, 255, 255],
      fontSize: 8.5,
      fontStyle: 'bold',
      halign: 'center',
    },
    styles: {
      fontSize: 8,
      cellPadding: 2,
      textColor: DOC_COLORS.TEXT_DARK,
      lineColor: DOC_COLORS.BORDER_COLOR,
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 104 },
      2: { cellWidth: 24, halign: 'center' },
      3: { cellWidth: 42, halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  // Terbilang Note under Recap Table
  const recapEndY = (doc as any).lastAutoTable.finalY + 4;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text(`Terbilang: ${terbilangIndo(costs.grandTotal)}`, 14, recapEndY);

  // Formal 3-Column Signature Block
  const sigY = recapEndY + 12;
  const col1X = 35;
  const col2X = pageWidth / 2;
  const col3X = pageWidth - 35;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...DOC_COLORS.TEXT_BODY);

  doc.text('Disusun Oleh,', col1X, sigY, { align: 'center' });
  doc.text('Lead Estimator', col1X, sigY + 4, { align: 'center' });
  doc.line(col1X - 22, sigY + 22, col1X + 22, sigY + 22);
  doc.setFont('helvetica', 'bold');
  doc.text(options?.leadEstimatorName || company.leadEstimatorName || '-', col1X, sigY + 26, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.text('Direview & Disetujui,', col2X, sigY, { align: 'center' });
  doc.text('Direktur Teknik', col2X, sigY + 4, { align: 'center' });
  doc.line(col2X - 22, sigY + 22, col2X + 22, sigY + 22);
  doc.setFont('helvetica', 'bold');
  doc.text(options?.directorName || company.directorName || '-', col2X, sigY + 26, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.text('Disetujui Oleh,', col3X, sigY, { align: 'center' });
  doc.text('Pemilik / Klien Proyek', col3X, sigY + 4, { align: 'center' });
  doc.line(col3X - 22, sigY + 22, col3X + 22, sigY + 22);
  doc.setFont('helvetica', 'bold');
  doc.text(options?.clientApproverName || identity.clientName || '-', col3X, sigY + 26, { align: 'center' });

  // Page 2 Footer
  // H-10 (Continuation §5-C, directive §7): footer TIDAK BOLEH mengklaim
  // "Resmi" — dokumen ini dapat memuat item HARGA BELUM TERSEDIA +
  // peringatan "Estimasi ini belum final" (di bawah), sehingga stempel
  // resmi adalah klaim tanpa bukti yang bertentangan dengan isi dokumen
  // sendiri. Footer netral mempertahankan nama produk (EZRAB PRO) tanpa
  // klaim ke-resmian.
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
  doc.text(`Dokumen EZRAB PRO • Halaman 2`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  doc.text(`Dicetak pada: ${dateFormatted}`, 14, pageHeight - 8);

  // =========================================================================
  // HALAMAN 3 DST — DETAIL RINCIAN RAB (LANDSCAPE)
  // =========================================================================
  // Add first landscape page for detailed items
  doc.addPage('a4', 'landscape');

  const lsWidth = doc.internal.pageSize.getWidth(); // 297mm
  const lsHeight = doc.internal.pageSize.getHeight(); // 210mm

  // Prepare table rows for Detailed RAB
  const detailRows: any[] = [];
  let globalItemIndex = 1;

  sections.forEach((section, secIdx) => {
    // P0 ekspor 2026-10-26: subtotal & bobot header seksi digating status.
    const gatedSectionTotal = exportSummary.sections[secIdx]?.pricedTotal ?? section.subtotal;
    const secWeight = costs.directCost > 0 ? (gatedSectionTotal / costs.directCost) * 100 : 0;

    // Section Category Header Row
    detailRows.push([
      {
        content: section.code,
        styles: { fontStyle: 'bold', fillColor: DOC_COLORS.SLATE_LIGHT, textColor: DOC_COLORS.NAVY_PRIMARY },
      },
      {
        content: section.name.toUpperCase(),
        colSpan: 5,
        styles: { fontStyle: 'bold', fillColor: DOC_COLORS.SLATE_LIGHT, textColor: DOC_COLORS.NAVY_PRIMARY },
      },
      {
        content: formatRupiah(gatedSectionTotal),
        styles: { fontStyle: 'bold', halign: 'right', fillColor: DOC_COLORS.SLATE_LIGHT, textColor: DOC_COLORS.NAVY_PRIMARY },
      },
      {
        content: `${formatNumberId(secWeight, 2)} %`,
        styles: { fontStyle: 'bold', halign: 'right', fillColor: DOC_COLORS.SLATE_LIGHT, textColor: DOC_COLORS.NAVY_PRIMARY },
      },
    ]);

    // Items within section
    (section.items || []).forEach((item) => {
      // P0 ekspor 2026-10-26: jumlah & bobot item digating status —
      // sebelumnya itemTotalPrice mentah (totalPrice basi item unresolved
      // ikut membobot, walau sel tampil '–').
      const itemTotalPrice = isExportPriceValid(item as any) ? (exportItemAmount(item as any) ?? 0) : 0;
      const itemWeight = costs.directCost > 0 ? (itemTotalPrice / costs.directCost) * 100 : 0;
      // FASE 5D: bedakan harga belum tersedia dari harga nol yang valid.
      // P0 ekspor 2026-10-26: gerbang = priceIntegrity (status, bukan
      // sekadar unitPrice === 0), sehingga item berharga null tanpa status
      // pun tidak tampil Rp0.
      // Price Fallback Layer: label asumsi.
      const isUnresolved = !isExportPriceValid(item as any);
      const unitPriceCell = isUnresolved
        ? { content: 'HARGA BELUM TERSEDIA', styles: { halign: 'center' as const, textColor: [180, 83, 9] } }
        : formatRupiah(item.unitPrice);
      const totalPriceCell = isUnresolved
        ? { content: '-', styles: { halign: 'center' as const, textColor: [180, 83, 9] } }
        : formatRupiah(itemTotalPrice);

      detailRows.push([
        globalItemIndex.toString(),
        item.code || '-',
        stripChatAiPrefix(item.description) + (item.specification ? `\nSpesifikasi: ${item.specification}` : '') +
          buildPdfSourceAnnotations(item as any),
        item.unit || 'ls',
        // W3 Laporan: volume bisa null pada record hasil transfer —
        // toLocaleString langsung akan melempar dan menggagalkan ekspor.
        typeof item.volume === 'number' && Number.isFinite(item.volume)
          ? item.volume.toLocaleString('id-ID', { maximumFractionDigits: 2 })
          : '—',
        unitPriceCell,
        totalPriceCell,
        `${formatNumberId(itemWeight, 2)} %`,
      ]);
      globalItemIndex++;
    });
  });

  // Direct Cost Subtotal Row
  detailRows.push([
    '',
    { content: exportSummary.isPartial ? `SUBTOTAL BIAYA LANGSUNG FISIK (DIRECT COST) — PARSIAL (${exportSummary.unpricedCount} item belum memiliki harga)` : 'SUBTOTAL BIAYA LANGSUNG FISIK (DIRECT COST)', colSpan: 5, styles: { fontStyle: 'bold', halign: 'right' } },
    { content: formatRupiah(costs.directCost), styles: { fontStyle: 'bold', halign: 'right' } },
    { content: costs.directCost > 0 ? '100,00 %' : '—', styles: { fontStyle: 'bold', halign: 'right' } },
  ]);

  // W3 Laporan: tangga lengkap di tabel detail — sebelumnya hanya PPN
  // yang tampil sehingga subtotal + PPN tidak menjumlah ke grand total
  // untuk proyek ber-overhead/profit/kontingensi/PPh.
  const ladderRow = (label: string, amount: number) => detailRows.push([
    '',
    { content: label, colSpan: 5, styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    { content: formatRupiah(amount), styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
    { content: '-', styles: { halign: 'right', textColor: DOC_COLORS.SLATE_MUTED } },
  ]);
  if (costs.overheadPercent > 0) ladderRow(`Biaya Overhead Umum (${costs.overheadPercent}%)`, costs.overheadAmount);
  if (costs.profitPercent > 0) ladderRow(`Keuntungan Kontraktor (${costs.profitPercent}%)`, costs.profitAmount);
  if ((costs.contingencyPercent ?? 0) > 0) ladderRow(`Kontingensi (${costs.contingencyPercent}%)`, costs.contingencyAmount);
  if ((costs.directorMarkupPercent ?? 0) > 0) ladderRow(`Markup Direksi (${costs.directorMarkupPercent}%)`, costs.directorMarkupTotal);

  // Tax Row
  if (costs.taxAmount > 0) {
    ladderRow(`Pajak Pertambahan Nilai (PPN ${costs.taxPercent}%)`, costs.taxAmount);
  }
  if ((costs as any).pphEnabled === true && ((costs as any).pphPercent || 0) > 0) {
    ladderRow(`Pajak Penghasilan (PPh Final ${(costs as any).pphPercent}%)`, (costs as any).pphAmount || 0);
  }

  // Grand Total in Detail Table
  detailRows.push([
    '',
    {
      content: 'TOTAL BIAYA KESELURUHAN (GRAND TOTAL)',
      colSpan: 5,
      styles: {
        fontStyle: 'bold',
        halign: 'right',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
    {
      content: formatRupiah(costs.grandTotal),
      styles: {
        fontStyle: 'bold',
        halign: 'right',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
    {
      content: '-',
      styles: {
        fontStyle: 'bold',
        halign: 'right',
        fillColor: DOC_COLORS.BLUE_ACCENT,
        textColor: [255, 255, 255],
      },
    },
  ]);

  // FASE 5D: hitung item tanpa harga untuk catatan peringatan.
  // P0 ekspor 2026-10-26: dari ringkasan digating status (mencakup juga
  // harga null tanpa status, bukan hanya PRICE_UNRESOLVED).
  const unresolvedCount = exportSummary.unpricedCount;

  // Landscape Table Widths: Total 273 mm (fits in 297 mm with 12 mm margins)
  safeAutoTable(doc, {
    startY: 22,
    head: [['No', 'Kode AHSP', 'Uraian Pekerjaan & Spesifikasi', 'Satuan', 'Volume', 'Harga Satuan (Rp)', 'Jumlah Harga (Rp)', 'Bobot (%)']],
    body: detailRows,
    theme: 'grid',
    tableWidth: 273,
    rowPageBreak: 'avoid',
    showHead: 'everyPage', // REPEAT HEADER AUTOMATICALLY ON EVERY LANDSCAPE PAGE
    headStyles: {
      fillColor: DOC_COLORS.NAVY_PRIMARY,
      textColor: [255, 255, 255],
      fontSize: 8,
      fontStyle: 'bold',
      halign: 'center',
    },
    styles: {
      fontSize: 7.5,
      cellPadding: 1.5,
      textColor: DOC_COLORS.TEXT_DARK,
      lineColor: DOC_COLORS.BORDER_COLOR,
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 24, halign: 'center' },
      2: { cellWidth: 100 },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 20, halign: 'right' },
      5: { cellWidth: 40, halign: 'right' },
      6: { cellWidth: 44, halign: 'right' },
      7: { cellWidth: 20, halign: 'right' },
    },
    margin: { left: 12, right: 12, top: 22, bottom: 14 },
    didDrawPage: (data: any) => {
      // Only apply landscape header & footer for page 3 onwards
      if (data.pageNumber >= 3) {
        // Watermark for each landscape page
        renderPdfWatermark(doc, lsWidth, lsHeight, watermarkOpts);

        // Running Header Landscape
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...DOC_COLORS.NAVY_PRIMARY);
        doc.text('RINCIAN DETAIL RENCANA ANGGARAN BIAYA (RAB)', 12, 12);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
        doc.text(`Proyek: ${project.name} | Dok: ${documentNumber} | Revisi: ${revisionNumber}`, 12, 16.5);

        doc.text(`Dicetak: ${dateFormatted}`, lsWidth - 12, 16.5, { align: 'right' });

        // Running Line Separator Top
        doc.setDrawColor(...DOC_COLORS.BORDER_COLOR);
        doc.setLineWidth(0.3);
        doc.line(12, 18.5, lsWidth - 12, 18.5);

        // Running Footer Landscape
        doc.setFontSize(7.5);
        doc.setTextColor(...DOC_COLORS.SLATE_MUTED);
        doc.text(
          `Dokumen EZRAB PRO • Dicetak pada ${dateFormatted}`,
          12,
          lsHeight - 6
        );

        // Page numbering
        doc.text(
          `Halaman ${data.pageNumber}`,
          lsWidth - 12,
          lsHeight - 6,
          { align: 'right' }
        );
      }
    },
  });

  // 9. Multi-tier cross-browser PDF download execution
  // Phase 2I.2: peringatan unresolved digambar ke dokumen SEBELUM cek window,
  // agar PDF headless/server-side tetap memuat warning.
  if (unresolvedCount > 0) {
    try {
      const warnY = (doc as any).lastAutoTable.finalY + 8;
      doc.setFontSize(8);
      doc.setTextColor(180, 83, 9);
      doc.text(
        `PERINGATAN: ${unresolvedCount} item belum memiliki harga (HARGA BELUM TERSEDIA) dan tidak termasuk dalam total. Estimasi ini belum final.`,
        12,
        warnY,
        { maxWidth: 273 }
      );
      doc.setTextColor(0, 0, 0);
    } catch { /* abaikan bila layout belum siap */ }
  }
  if (typeof window !== 'undefined') {
    // P0-B: jangan pakai nomor dokumen contoh sebagai identitas resmi.
    const cleanDocNum = (documentNumber || project.projectNumber || project.id || 'TANPA-NOMOR').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanProjName = (project.name || 'Proyek').replace(/[^a-zA-Z0-9_-]/g, '_');
    // H-10 (Continuation §5-C): nama file tidak lagi mengklaim "_Resmi"
    // — alasan yang sama dengan footer (dokumen dapat belum final).
    const fileName = `RAB_${cleanDocNum}_${cleanProjName}.pdf`;

    try {
      // (Warning unresolved sudah digambar sebelum blok window — Phase 2I.2.)
      // Tier 1: Blob-based download via file-saver
      const blob = doc.output('blob');
      if (typeof saveAs === 'function') {
        saveAs(blob, fileName);
      } else if (typeof window.URL !== 'undefined' && typeof document !== 'undefined') {
        // Tier 2: Programmatic anchor download
        const blobUrl = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
          document.body.removeChild(link);
          window.URL.revokeObjectURL(blobUrl);
        }, 1500);
      } else {
        doc.save(fileName);
      }
    } catch (saveErr) {
      console.warn('[PDFExporter] Blob download fallback to doc.save:', saveErr);
      try {
        doc.save(fileName);
      } catch (finalErr) {
        console.error('[PDFExporter] All download methods failed:', finalErr);
      }
    }
  }

  return doc;
}
