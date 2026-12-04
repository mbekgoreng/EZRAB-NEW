/**
 * AI DOKUMEN — Standar Tipografi & Tata Letak Ekspor (RISET-2 §1, 4 Des 2026).
 *
 * SATU sumber konstanta tipografi untuk ekspor PDF/DOCX (paperExport.ts)
 * dan pratinjau kertas (paperModel.ts + komponen pratinjau). Pratinjau,
 * PDF, dan DOCX WAJIB membaca konstanta dari sini agar pemecahan halaman
 * pratinjau = ekspor (RISET-2 §1: "standar §1 diterapkan konsisten
 * pratinjau = PDF = DOCX").
 *
 * Dasar keputusan: PerANRI 5/2021 Pasal 68–79 & 90, Permendagri 1/2023,
 * Permen PUPR 16/2019 (Arial 11 atau 12), PMK Kemenkeu 136/2018 &
 * 164/2021, praktik BoQ Bina Marga/LKPP. Detail & konflik: dokumen riset
 * `EZRAB-RISET-TEMPLATE-DOKUMEN-2026-12-04/parsial-2-tipografi.md` §B.
 *
 * Tiga preset gaya dokumen (pilihan pengguna, default 'standar'):
 * - 'standar'           : Arial/Helvetica 11pt — dalam rentang sah
 *                         PUPR/Kemenkeu, hemat halaman untuk BA/kontrak.
 * - 'tata-naskah-dinas' : Arial/Helvetica 12pt — persis PerANRI 5/2021
 *                         Pasal 76 untuk korespondensi & naskah khusus.
 * - 'klasik'            : Times New Roman 12pt — persepsi formal swasta.
 *
 * Preset font profesional formal tambahan (perintah owner 2026-12-04,
 * riset di EZRAB-FONTS-2026-12-04/LEDGER.md). Font berlisensi Microsoft
 * (Calibri/Cambria/Georgia) TIDAK di-embed; PDF menanam kembaran metrik
 * terbuka (OFL 1.1) dan DOCX menamai font Microsoft-nya agar Word
 * pengguna merender desain yang sama:
 * - 'sans-modern'       : Calibri 11pt — PDF: Carlito tertanam.
 * - 'sans-formal'       : PT Sans 11pt — PDF: PT Sans tertanam.
 * - 'serif-resmi'       : PT Serif 12pt — PDF: PT Serif tertanam.
 * - 'serif-legal'       : Cambria 11pt — PDF: Caladea tertanam.
 * - 'serif-georgia'     : Georgia 11pt — PDF: Gelasio tertanam.
 * - 'serif-profesional' : Source Serif 4 11pt — PDF tertanam.
 * Bila berkas font gagal dimuat saat ekspor PDF, ekspor jatuh ke font
 * inti jsPDF terdekat (helvetica/times) — dokumen tidak pernah gagal
 * hanya karena font.
 *
 * Satuan: ukuran huruf dalam pt, geometri dalam mm (kertas A4).
 */

/** Preset gaya tipografi dokumen (pilihan pengguna; default 'standar'). */
export type PaperPresetId =
  | 'standar'
  | 'tata-naskah-dinas'
  | 'klasik'
  | 'sans-modern'
  | 'sans-formal'
  | 'serif-resmi'
  | 'serif-legal'
  | 'serif-georgia'
  | 'serif-profesional';

/** Kelompok preset untuk pemilih gaya dokumen (Sans Formal / Serif Formal). */
export type PaperPresetGroup = 'sans' | 'serif';

/** Gaya font PDF yang dipakai ekspor (normal/bold/italic/bolditalic). */
export type PdfFontStyle = 'normal' | 'bold' | 'italic' | 'bolditalic';

/** Margin kertas A4 dalam mm. `footer` = jarak garis dasar footer dari tepi bawah. */
export interface PaperMargins {
  left: number;
  right: number;
  /** Kop mulai di sini dari tepi atas (potret berkop); isi tanpa kop mulai di sini. */
  top: number;
  bottom: number;
  footer: number;
}

export interface PaperTypography {
  /** Kelompok pemilih gaya: 'sans' (Sans Formal) atau 'serif' (Serif Formal). */
  group: PaperPresetGroup;
  /** Label pemilih gaya dokumen (satu sumber — UI tidak menduplikasi label). */
  label: string;
  /**
   * Nama keluarga font PDF. Untuk preset tertanam ini nama keluarga
   * jsPDF sesudah addFont (mis. 'Carlito'); untuk preset inti nama font
   * inti jsPDF ('helvetica' | 'times').
   */
  pdfFontFamily: string;
  /**
   * Berkas TTF subset (relatif terhadap root situs, disajikan dari
   * public/) untuk ditanam ke PDF per gaya. Kosong = font inti jsPDF.
   */
  pdfFontFiles?: Record<PdfFontStyle, string>;
  /** Font inti jsPDF cadangan bila berkas tertanam gagal dimuat. */
  pdfFallbackFamily: string;
  /** Nama keluarga font DOCX (nama yang ditulis ke berkas Word). */
  docxFontFamily: string;
  /** Stack font CSS pratinjau (keluarga tertanam @font-face lebih dulu). */
  cssFontStack: string;
  /** Ukuran huruf badan (pt). */
  bodySize: number;
  /** Spasi baris badan (pengali). */
  lineSpacing: number;
  /** Jarak sesudah paragraf (pt); 0pt sebelum, gaya blok tanpa indentasi. */
  paragraphAfterPt: number;
  /** Judul dokumen (pt): tebal, KAPITAL, rata tengah. */
  titleSize: number;
  /** Ukuran heading pasal/subjudul (pt), semua tebal. */
  heading1Size: number;
  heading2Size: number;
  heading3Size: number;
  /** Nama perusahaan pada kop (pt), tebal KAPITAL. */
  kopNameSize: number;
  /** Nama kop turun ke ukuran ini bila nama > kopNameLongThreshold karakter. */
  kopNameLongSize: number;
  kopNameLongThreshold: number;
  /** Bidang usaha/tagline kop (pt). */
  kopFieldSize: number;
  /** Alamat & kontak kop (pt). Lantai fotokopi: jangan di bawah 9pt. */
  kopMetaSize: number;
  /** Tinggi area kop penuh (mm), tepi atas → garis kop. */
  kopHeightMm: number;
  /** Tinggi logo kop (mm). */
  kopLogoHeightMm: number;
  /** Garis ganda kop: garis tebal & tipis (pt). */
  kopRuleThickPt: number;
  kopRuleThinPt: number;
  /** Isi tabel RAB/BoQ (pt). */
  tableSize: number;
  /** Header tabel (pt), tebal, berulang tiap halaman. */
  tableHeaderSize: number;
  /** Grid tabel (pt). */
  tableGridPt: number;
  /** Catatan kaki tabel (pt), miring. */
  tableNoteSize: number;
  /** Footer "Halaman X dari Y" (pt). */
  footerSize: number;
  /** Nomor dokumen di footer kiri bawah (pt). */
  footerDocNumberSize: number;
  /** Margin A4 potret berkop (mm): kiri 3,0 cm ruang jilid. */
  marginsPortrait: PaperMargins;
  /** Margin A4 lanskap tabel (mm): 1,5 cm semua sisi. */
  marginsLandscape: PaperMargins;
  /** Isi mulai ≈1,0 cm di bawah garis kop (2 spasi di bawah kop). */
  contentTopGapMm: number;
  /** Lebar blok tanda tangan satu pihak (mm). */
  signatureBlockWidthMm: number;
  /** Tinggi ruang tanda tangan (mm). */
  signatureSpaceMm: number;
  /** Celah antar dua kolom tanda tangan (mm). */
  signatureColumnGapMm: number;
  /** Kotak penanda meterai tempel (mm) di dalam ruang tanda tangan. */
  meteraiBoxMm: { w: number; h: number };
  /** Ruang e-Meterai (mm) di SAMPING tanda tangan (tidak menimpa QR). */
  eMeteraiSpaceMm: { w: number; h: number };
  /** Kotak paraf dua pihak kanan bawah tiap halaman kecuali terakhir (mm). */
  parafBoxMm: { w: number; h: number };
  /** Lebar label blok Nomor/Lampiran/Perihal (mm), titik dua sejajar tab. */
  metaLabelWidthMm: number;
}

const BASE: PaperTypography = {
  group: 'sans',
  label: 'Standar (Arial 11)',
  pdfFontFamily: 'helvetica',
  pdfFallbackFamily: 'helvetica',
  docxFontFamily: 'Arial',
  cssFontStack: 'Arial, Helvetica, sans-serif',
  bodySize: 11,
  lineSpacing: 1.15,
  paragraphAfterPt: 6,
  titleSize: 14,
  heading1Size: 14,
  heading2Size: 12,
  heading3Size: 11,
  kopNameSize: 16,
  kopNameLongSize: 14,
  kopNameLongThreshold: 38,
  kopFieldSize: 10,
  kopMetaSize: 9,
  kopHeightMm: 32,
  kopLogoHeightMm: 22,
  kopRuleThickPt: 2.25,
  kopRuleThinPt: 0.75,
  tableSize: 9,
  tableHeaderSize: 9,
  tableGridPt: 0.5,
  tableNoteSize: 8.5,
  footerSize: 9,
  footerDocNumberSize: 8.5,
  marginsPortrait: { left: 30, right: 20, top: 12, bottom: 25, footer: 15 },
  marginsLandscape: { left: 15, right: 15, top: 15, bottom: 15, footer: 10 },
  contentTopGapMm: 10,
  signatureBlockWidthMm: 75,
  signatureSpaceMm: 28,
  signatureColumnGapMm: 10,
  meteraiBoxMm: { w: 30, h: 20 },
  eMeteraiSpaceMm: { w: 35, h: 25 },
  parafBoxMm: { w: 18, h: 12 },
  metaLabelWidthMm: 28,
};

/**
 * Konfigurasi lengkap per preset. Preset non-standar hanya mengubah
 * keluarga/ukuran badan; geometri (margin, kop, tabel, tanda tangan)
 * identik agar dokumen tidak berubah bentuk hanya karena ganti gaya.
 */
/** Berkas TTF subset per gaya untuk satu keluarga tertanam (public/fonts). */
function embeddedFontFiles(slug: string, family: string): Record<PdfFontStyle, string> {
  return {
    normal: `fonts/${slug}/${family}-Regular.ttf`,
    bold: `fonts/${slug}/${family}-Bold.ttf`,
    italic: `fonts/${slug}/${family}-Italic.ttf`,
    bolditalic: `fonts/${slug}/${family}-BoldItalic.ttf`,
  };
}

export const PAPER_TYPOGRAPHY: Record<PaperPresetId, PaperTypography> = {
  standar: BASE,
  'tata-naskah-dinas': { ...BASE, label: 'Tata Naskah Dinas (Arial 12)', bodySize: 12 },
  'sans-modern': {
    ...BASE,
    label: 'Modern (Calibri 11)',
    pdfFontFamily: 'Carlito',
    pdfFontFiles: embeddedFontFiles('carlito', 'Carlito'),
    docxFontFamily: 'Calibri',
    cssFontStack: "'Carlito', 'Calibri', sans-serif",
  },
  'sans-formal': {
    ...BASE,
    label: 'Sans Formal (PT Sans 11)',
    pdfFontFamily: 'PTSans',
    pdfFontFiles: embeddedFontFiles('pt-sans', 'PTSans'),
    docxFontFamily: 'PT Sans',
    cssFontStack: "'PT Sans', sans-serif",
  },
  klasik: {
    ...BASE,
    group: 'serif',
    label: 'Klasik (Times New Roman 12)',
    pdfFontFamily: 'times',
    pdfFallbackFamily: 'times',
    docxFontFamily: 'Times New Roman',
    cssFontStack: "'Times New Roman', Times, serif",
    bodySize: 12,
  },
  'serif-resmi': {
    ...BASE,
    group: 'serif',
    label: 'Serif Resmi (PT Serif 12)',
    pdfFontFamily: 'PTSerif',
    pdfFontFiles: embeddedFontFiles('pt-serif', 'PTSerif'),
    pdfFallbackFamily: 'times',
    docxFontFamily: 'PT Serif',
    cssFontStack: "'PT Serif', serif",
    bodySize: 12,
  },
  'serif-legal': {
    ...BASE,
    group: 'serif',
    label: 'Serif Legal (Cambria 11)',
    pdfFontFamily: 'Caladea',
    pdfFontFiles: embeddedFontFiles('caladea', 'Caladea'),
    pdfFallbackFamily: 'times',
    docxFontFamily: 'Cambria',
    cssFontStack: "'Caladea', 'Cambria', serif",
  },
  'serif-georgia': {
    ...BASE,
    group: 'serif',
    label: 'Georgia 11',
    pdfFontFamily: 'Gelasio',
    pdfFontFiles: embeddedFontFiles('gelasio', 'Gelasio'),
    pdfFallbackFamily: 'times',
    docxFontFamily: 'Georgia',
    cssFontStack: "'Gelasio', 'Georgia', serif",
  },
  'serif-profesional': {
    ...BASE,
    group: 'serif',
    label: 'Serif Profesional (Source Serif 11)',
    pdfFontFamily: 'SourceSerif',
    pdfFontFiles: embeddedFontFiles('source-serif', 'SourceSerif'),
    pdfFallbackFamily: 'times',
    docxFontFamily: 'Source Serif 4',
    cssFontStack: "'Source Serif 4', serif",
  },
};

/** Urutan tampil preset di pemilih gaya dokumen. */
export const PAPER_PRESET_ORDER: PaperPresetId[] = [
  'standar',
  'tata-naskah-dinas',
  'sans-modern',
  'sans-formal',
  'klasik',
  'serif-resmi',
  'serif-legal',
  'serif-georgia',
  'serif-profesional',
];

/** Kelompok pemilih gaya dokumen (optgroup). */
export const PAPER_PRESET_GROUPS: Array<{ id: PaperPresetGroup; label: string }> = [
  { id: 'sans', label: 'Sans Formal' },
  { id: 'serif', label: 'Serif Formal' },
];

/** Konfigurasi tipografi preset (default 'standar' bila tak dikenal/kosong). */
export function resolveTypography(preset?: PaperPresetId): PaperTypography {
  return (preset && PAPER_TYPOGRAPHY[preset]) || PAPER_TYPOGRAPHY.standar;
}

/** Ukuran nama kop: 14pt bila nama legal >38 karakter (tetap satu baris). */
export function kopNameSizeFor(name: string, t: PaperTypography = BASE): number {
  return (name || '').trim().length > t.kopNameLongThreshold ? t.kopNameLongSize : t.kopNameSize;
}

/* Konversi satuan — satu tempat agar PDF (mm), DOCX (twips/half-pt) dan
   pratinjau (CSS) tidak pernah berbeda tafsir. */
export const PT_TO_MM = 0.3528;
export const MM_TO_TWIPS = 56.6929; // 1440 twips per inci / 25,4 mm
export const ptToMm = (pt: number): number => pt * PT_TO_MM;
export const mmToTwips = (mm: number): number => Math.round(mm * MM_TO_TWIPS);
/** DOCX mengukur ukuran huruf dalam half-points. */
export const ptToHalfPt = (pt: number): number => Math.round(pt * 2);
/** Tinggi satu baris badan dalam mm (ukuran × spasi baris). */
export const bodyLineHeightMm = (t: PaperTypography): number => ptToMm(t.bodySize * t.lineSpacing);
/** Jarak antarparagraf dalam mm. */
export const paragraphAfterMm = (t: PaperTypography): number => ptToMm(t.paragraphAfterPt);

/** Ukuran kertas A4 (mm) dan twips untuk section DOCX. */
export const A4_MM = { width: 210, height: 297 } as const;
export const A4_TWIPS = { width: 11906, height: 16838 } as const;

/**
 * Konstanta pratinjau kertas (CSS) diturunkan dari standar yang sama —
 * komponen pratinjau/editor mengimpor nilai ini agar pratinjau = ekspor.
 * Nilai px memakai CSS reference pixel (1pt = 4/3 px, 1mm = 96/25,4 px).
 */
export interface PaperPreviewMetrics {
  fontFamily: string;
  bodySizePt: number;
  lineHeight: number;
  paragraphAfterPt: number;
  titleSizePt: number;
  headingSizesPt: { h1: number; h2: number; h3: number };
  kopNameSizePt: number;
  kopMetaSizePt: number;
  tableSizePt: number;
  footerSizePt: number;
  marginsPortraitMm: PaperMargins;
  marginsLandscapeMm: PaperMargins;
  contentTopGapMm: number;
}

export function previewMetrics(preset?: PaperPresetId): PaperPreviewMetrics {
  const t = resolveTypography(preset);
  return {
    fontFamily: t.cssFontStack,
    bodySizePt: t.bodySize,
    lineHeight: t.lineSpacing,
    paragraphAfterPt: t.paragraphAfterPt,
    titleSizePt: t.titleSize,
    headingSizesPt: { h1: t.heading1Size, h2: t.heading2Size, h3: t.heading3Size },
    kopNameSizePt: t.kopNameSize,
    kopMetaSizePt: t.kopMetaSize,
    tableSizePt: t.tableSize,
    footerSizePt: t.footerSize,
    marginsPortraitMm: t.marginsPortrait,
    marginsLandscapeMm: t.marginsLandscape,
    contentTopGapMm: t.contentTopGapMm,
  };
}
