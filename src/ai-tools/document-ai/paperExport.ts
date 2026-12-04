/**
 * AI DOKUMEN — Ekspor Kertas (Fase B3 Paper System).
 *
 * Menghasilkan PDF dan DOCX ASLI dari PaperBlock (paperModel.ts) memakai
 * library yang sama dengan document-engine proyek: jsPDF + autotable untuk
 * PDF, paket `docx` untuk Word, file-saver untuk unduhan.
 *
 * Mengapa tidak lewat exportService document-engine: kontraknya terikat
 * DocumentDefinition + master-data tender (validasinya dapat menghentikan
 * ekspor dokumen bebas AI Document). Generator ramping ini memakai model
 * blok sendiri agar perilaku ekspor dokumen bebas dapat diprediksi & diuji.
 *
 * Fidelitas: PDF A4 dengan kop (halaman 1), footer + nomor halaman semua
 * halaman, tabel autotable. DOCX A4 dengan header kop Word, footer
 * bernomor halaman (field Word asli), heading & tabel Word asli.
 * Tipografi mengikuti standar RISET-2 §1 (paperTypography.ts): Arial/
 * Helvetica 11pt, spasi 1,15 + 6pt antarparagraf, margin asimetris
 * (kiri 3,0 cm), kop 16pt garis ganda, header tabel netral terbaca
 * hitam-putih. Preset 'tata-naskah-dinas' (Arial 12) & 'klasik'
 * (Times New Roman 12) tersedia lewat PaperExportInput.preset.
 * Kop dua mode (polish §3): terstruktur (logo + identitas) atau gambar kop
 * penuh yang menggantikan seluruh blok terstruktur; rasio gambar asli
 * dipertahankan di kedua format (jsPDF getImageProperties untuk PDF,
 * parser dimensi byte untuk DOCX).
 * Keterbatasan: gaya inline di dalam sel tabel diratakan; daftar bernomor
 * DOCX memakai satu skema penomoran dokumen (tidak restart per daftar).
 */
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlignmentType,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import fileSaver from 'file-saver';
import type { PaperBlock, PaperRun } from './paperModel';
import { kopContactLine, type CompanyProfile } from './companyProfile';
import {
  A4_MM,
  A4_TWIPS,
  bodyLineHeightMm,
  kopNameSizeFor,
  mmToTwips,
  paragraphAfterMm,
  ptToHalfPt,
  ptToMm,
  resolveTypography,
  type PaperPresetId,
  type PaperTypography,
  type PdfFontStyle,
} from './paperTypography';

export type { PaperPresetId } from './paperTypography';

export interface PaperExportInput {
  title: string;
  blocks: PaperBlock[];
  profile: CompanyProfile | null;
  orientation?: 'portrait' | 'landscape';
  /**
   * Dokumen belum disetujui final → footer ditandai "DRAF — belum
   * disetujui" agar berkas ekspor tidak tampak seperti dokumen resmi
   * final (audit W2). Pemanggil memasangnya dari status draf.
   */
  draftMark?: boolean;
  /**
   * Preset gaya tipografi (RISET-2 §1 + font formal 2026-12-04).
   * Default 'standar' (Arial 11). Preset tertanam (Carlito/PT/Caladea/
   * Gelasio/Source Serif) menanam font terbuka ke PDF; DOCX menamai
   * kembaran metriknya (Calibri/Cambria/Georgia) atau nama terbukanya.
   */
  preset?: PaperPresetId;
  /**
   * Loader byte font tertanam (injeksi untuk pengujian/SSR). Default:
   * fetch aset publik '/fonts/...'. Kegagalan memuat → font inti cadangan.
   */
  fontBytesLoader?: PdfFontBytesLoader;
  /**
   * Nomor dokumen resmi (mis. "012/SPK/XII/2026") — tampil di footer
   * kiri bawah 8,5pt dan kop ringkas halaman lanjutan. Kosong → judul
   * dokumen yang dipakai sebagai penanda footer (perilaku lama).
   */
  documentNumber?: string;
  /**
   * Kontrak/SPK multi-halaman: gambar dua kotak paraf (18×12mm) kanan
   * bawah tiap halaman KECUALI terakhir, berlabel "Paraf" (RISET-2 §1).
   */
  parafPages?: boolean;
}

const DRAFT_FOOTER_MARK = 'DRAF — belum disetujui';

function safeFilename(title: string, ext: string): string {
  const base = (title || 'Dokumen AI').replace(/[^\w\- ]/g, '').trim().slice(0, 60) || 'Dokumen AI';
  return `${base}.${ext}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = (hex || '#1d4ed8').replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  if (Number.isNaN(n)) return [29, 78, 216];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; kind: 'png' | 'jpg' | 'gif' | 'bmp' } {
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,(.+)$/);
  if (!m) return { bytes: new Uint8Array(0), kind: 'png' };
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const kind = m[1] === 'jpeg' || m[1] === 'jpg' ? 'jpg' : m[1] === 'gif' ? 'gif' : 'png';
  return { bytes, kind };
}

/**
 * Dimensi asli gambar dari byte mentah (PNG/JPEG/GIF/WebP) — deterministik,
 * tanpa memuat Image. Dipakai ekspor DOCX agar rasio logo/kop memakai rasio
 * ASLI gambar, bukan tebakan. null bila format tidak dikenali/rusak.
 */
export function imageSizeFromBytes(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    // PNG: IHDR pada offset 16 (lebar) & 20 (tinggi), big-endian.
    const w = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const h = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    // GIF: lebar/tinggi little-endian pada offset 6 & 8.
    const w = bytes[6] | (bytes[7] << 8);
    const h = bytes[8] | (bytes[9] << 8);
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    // WebP: VP8X (extended) menyimpan canvas 24-bit LE (+1) pada 24 & 27.
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58) {
      const w = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
      const h = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
      return { width: w, height: h };
    }
    // WebP VP8 (lossy): dimensi 14-bit pada offset 26 & 28.
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x20 && bytes.length >= 30) {
      const w = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const h = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return w > 0 && h > 0 ? { width: w, height: h } : null;
    }
    return null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    // JPEG: telusuri segmen sampai Start-Of-Frame (bukan DHT/JPGn/DAC).
    let i = 2;
    while (i + 8 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        const h = (bytes[i + 5] << 8) | bytes[i + 6];
        const w = (bytes[i + 7] << 8) | bytes[i + 8];
        return w > 0 && h > 0 ? { width: w, height: h } : null;
      }
      if (segLen < 2) return null;
      i += 2 + segLen;
    }
    return null;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* PDF (jsPDF) — standar RISET-2 §1 (paperTypography.ts)               */
/* ------------------------------------------------------------------ */

function fontStyleOf(r: PaperRun): string {
  if (r.bold && r.italic) return 'bolditalic';
  if (r.bold) return 'bold';
  if (r.italic) return 'italic';
  return 'normal';
}

interface StyledWord { text: string; style: string; underline?: boolean; strike?: boolean }

function wordsOf(runs: PaperRun[]): StyledWord[] {
  const words: StyledWord[] = [];
  for (const r of runs) {
    const style = fontStyleOf(r);
    for (const w of r.text.split(/\s+/)) {
      if (w) words.push({ text: w, style, underline: r.underline, strike: r.strike });
    }
  }
  return words;
}

/**
 * Blok meta surat (Nomor/Lampiran/Perihal/Hal/Yth./Kepada) tetap rata
 * kiri — hanya paragraf naratif yang di-justify (RISET-2 §1).
 */
function isMetaParagraph(runs: PaperRun[]): boolean {
  const text = runs.map((r) => r.text).join('').trim();
  return /^(nomor|lampiran|perihal|hal|sifat|yth\.|kepada)\b/i.test(text);
}

/**
 * Tabel blok tanda tangan dikenali dari isinya (label pihak / "tanda
 * tangan" / "Hormat kami") agar bloknya tidak terbelah antarhalaman
 * (keep-together, RISET-2 §1). Tabel data biasa tidak terpengaruh.
 */
function isSignatureTable(b: Extract<PaperBlock, { type: 'table' }>): boolean {
  const text = [...(b.header ?? []), ...b.rows.flat()].join(' ').toLowerCase();
  return /tanda tangan|pihak pertama|pihak kedua|pihak kesatu|hormat kami|nama jelas|yang menyerahkan|yang menerima/.test(text);
}

export type PdfFontBytesLoader = (path: string) => Promise<ArrayBuffer>;

/** Loader bawaan: ambil berkas font dari aset publik situs yang sama. */
async function fetchFontBytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(`/${path}`);
  if (!res.ok) throw new Error(`font ${path}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

function bytesToBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < view.length; i += CHUNK) {
    binary += String.fromCharCode(...view.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Daftarkan font tertanam preset ke dokumen jsPDF dan kembalikan nama
 * keluarga yang benar-benar dipakai menggambar. Preset font inti
 * langsung memakai keluarganya. Bila satu gaya gagal dimuat/didaftarkan,
 * seluruh ekspor jatuh ke font inti cadangan preset — dokumen tidak
 * pernah gagal hanya karena font (fallback dinyatakan di ledger).
 */
export async function registerPresetPdfFont(
  doc: jsPDF,
  t: PaperTypography,
  loadBytes: PdfFontBytesLoader = fetchFontBytes,
): Promise<string> {
  if (!t.pdfFontFiles) return t.pdfFontFamily;
  try {
    const styles = Object.entries(t.pdfFontFiles) as Array<[PdfFontStyle, string]>;
    for (const [style, path] of styles) {
      const bytes = await loadBytes(path);
      const vfsName = path.split('/').pop() ?? path;
      doc.addFileToVFS(vfsName, bytesToBase64(bytes));
      doc.addFont(vfsName, t.pdfFontFamily, style);
    }
    return t.pdfFontFamily;
  } catch {
    return t.pdfFallbackFamily;
  }
}

export interface KopLayoutGeometry {
  /** Baseline baris nama pertama dari y awal kop (mm). */
  nameFirstBaselineOffset: number;
  /** Langkah antarbaris nama (mm). */
  nameStepMm: number;
  /** Baseline baris kontak pertama dari y awal kop (mm). */
  contactFirstBaselineOffset: number;
  /** Langkah antarbaris kontak (mm). */
  contactStepMm: number;
  /** Total tinggi blok kop sebelum garis (mm). */
  advanceMm: number;
  /** Posisi garis ganda kop dari y awal kop (mm) = advanceMm. */
  ruleOffsetMm: number;
}

/**
 * Geometri kop terstruktur dari JUMLAH BARIS NYATA nama & kontak
 * (fix28 cacat 1): kontak/nama yang ter-wrap menambah tinggi blok,
 * sehingga garis ganda selalu di bawah baseline baris terakhir.
 * Kop satu baris menghasilkan advance yang identik dengan perilaku
 * lama (tanpa regresi visual).
 */
export function kopLayoutGeometry(input: {
  layout: 'left' | 'center' | 'minimal';
  nameLines: number;
  contactLines: number;
  logoH: number;
  nameSize: number;
  kopMetaSize: number;
}): KopLayoutGeometry {
  const nameStepMm = ptToMm(input.nameSize) * 1.15;
  const contactStepMm = ptToMm(input.kopMetaSize) * 1.3;
  const nameBlock =
    ptToMm(input.nameSize) + Math.max(0, input.nameLines - 1) * nameStepMm;
  const contactBlock =
    ptToMm(input.kopMetaSize) + Math.max(0, input.contactLines - 1) * contactStepMm;
  if (input.layout === 'center') {
    const logoOffset = input.logoH > 0 ? input.logoH + 3 : 0;
    const nameBlockCenter = input.nameLines > 0 ? nameBlock : 0;
    const afterName = logoOffset + (input.nameLines > 0 ? nameBlockCenter + 2 : 0);
    const advanceMm =
      afterName + (input.contactLines > 0 ? contactBlock + 1.5 : 0) + 1.5;
    return {
      nameFirstBaselineOffset: logoOffset + ptToMm(input.nameSize),
      nameStepMm,
      contactFirstBaselineOffset: afterName + ptToMm(input.kopMetaSize),
      contactStepMm,
      advanceMm,
      ruleOffsetMm: advanceMm,
    };
  }
  if (input.layout === 'minimal') {
    const advanceMm =
      Math.max(
        nameBlock,
        ptToMm(input.nameSize) + Math.max(0, input.contactLines - 1) * contactStepMm,
      ) + 2;
    return {
      nameFirstBaselineOffset: ptToMm(input.nameSize),
      nameStepMm,
      contactFirstBaselineOffset: ptToMm(input.nameSize),
      contactStepMm,
      advanceMm,
      ruleOffsetMm: advanceMm,
    };
  }
  // left (default)
  const advanceMm = Math.max(input.logoH, nameBlock + contactBlock + 4) + 2;
  return {
    nameFirstBaselineOffset: ptToMm(input.nameSize),
    nameStepMm,
    contactFirstBaselineOffset: nameBlock + ptToMm(input.kopMetaSize) + 2,
    contactStepMm,
    advanceMm,
    ruleOffsetMm: advanceMm,
  };
}

export async function exportPaperPdf(input: PaperExportInput): Promise<void> {
  const t: PaperTypography = resolveTypography(input.preset);
  const landscape = input.orientation === 'landscape';
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait' });
  const pdfFamily = await registerPresetPdfFont(doc, t, input.fontBytesLoader);
  const pageW = landscape ? A4_MM.height : A4_MM.width;
  const pageH = landscape ? A4_MM.width : A4_MM.height;
  const m = landscape ? t.marginsLandscape : t.marginsPortrait;
  const contentW = pageW - m.left - m.right;
  const bottomLimit = pageH - m.bottom;
  const contentTop = m.top; // halaman lanjutan: isi mulai di margin atas
  const lineH = bodyLineHeightMm(t); // 11pt × 1,15 ≈ 4,47mm
  const paraGap = paragraphAfterMm(t); // 6pt ≈ 2,12mm
  const p = input.profile;
  const docNumber = (input.documentNumber ?? '').trim();
  let y = contentTop;

  const newPageIfNeeded = (needed: number) => {
    if (y + needed > bottomLimit) {
      doc.addPage();
      y = contentTop;
    }
  };

  /** Garis ganda kop (2,25pt + 0,75pt) selebar area teks. */
  const drawKopRule = (accent: [number, number, number]) => {
    doc.setDrawColor(accent[0], accent[1], accent[2]);
    doc.setLineWidth(ptToMm(t.kopRuleThickPt));
    doc.line(m.left, y, pageW - m.right, y);
    doc.setLineWidth(ptToMm(t.kopRuleThinPt));
    doc.line(m.left, y + ptToMm(t.kopRuleThickPt) + 0.6, pageW - m.right, y + ptToMm(t.kopRuleThickPt) + 0.6);
    y += ptToMm(t.kopRuleThickPt + t.kopRuleThinPt) + 0.6 + t.contentTopGapMm;
  };

  /* Kop surat gambar penuh — halaman pertama, MENGGANTIKAN kop terstruktur
     (tidak ditumpuk). Lebar sesuai fullKopWidthPct dari area konten, rasio
     asli dipertahankan lewat properti gambar jsPDF; isi mulai di bawah kop
     + margin aman profil. Bila gambar gagal dibaca jsPDF, jatuh ke kop
     terstruktur di bawah (dokumen tidak pernah kehilangan kop diam-diam). */
  let fullKopDrawn = false;
  if (p && p.kopMode === 'full' && p.fullKopDataUrl) {
    try {
      const props = doc.getImageProperties(p.fullKopDataUrl);
      const pct = Math.max(10, Math.min(100, p.fullKopWidthPct ?? 100));
      const kopW = (contentW * pct) / 100;
      const kopH = (kopW * props.height) / props.width;
      doc.addImage(p.fullKopDataUrl, 'PNG', m.left + (contentW - kopW) / 2, y, kopW, kopH);
      y += kopH + Math.max(0, p.fullKopMarginMm ?? 0) + t.contentTopGapMm;
      fullKopDrawn = true;
    } catch { /* jatuh ke kop terstruktur */ }
  }

  /* Kop surat terstruktur — halaman pertama (RISET-2 §1: nama 16pt tebal
     KAPITAL, kontak 9pt, garis ganda; kop penuh halaman 1 saja). */
  if (!fullKopDrawn && p && (p.name.trim() || p.logoDataUrl)) {
    const accent = hexToRgb(p.accentColor);
    let logoW = 0;
    let logoH = 0;
    if (p.logoDataUrl) {
      try {
        const props = doc.getImageProperties(p.logoDataUrl);
        logoW = Math.max(14, Math.min(70, p.logoWidthMm || 32));
        logoH = (logoW * props.height) / props.width;
        if (logoH > t.kopLogoHeightMm) {
          logoH = t.kopLogoHeightMm;
          logoW = (t.kopLogoHeightMm * props.width) / props.height;
        }
      } catch { logoW = 0; }
    }
    const contact = kopContactLine(p);
    const nameSize = kopNameSizeFor(p.name, t);
    const nameUpper = p.name.trim().toUpperCase();
    doc.setTextColor(0, 0, 0);
    // Baris nyata nama & kontak (fix28 cacat 1): garis kop dihitung dari
    // tinggi blok sebenarnya agar tidak mencoret baris kontak ter-wrap.
    const splitLines = (text: string, maxW: number): string[] =>
      text ? (doc.splitTextToSize(text, Math.max(10, maxW)) as string[]) : [];
    if (p.layout === 'center') {
      if (logoW > 0) doc.addImage(p.logoDataUrl!, 'PNG', (pageW - logoW) / 2, y, logoW, logoH);
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      const nameLines = splitLines(nameUpper, contentW);
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      const contactLines = splitLines(contact, contentW);
      const g = kopLayoutGeometry({
        layout: 'center',
        nameLines: nameLines.length,
        contactLines: contactLines.length,
        logoH: logoW > 0 ? logoH : 0,
        nameSize,
        kopMetaSize: t.kopMetaSize,
      });
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      nameLines.forEach((ln, i) =>
        doc.text(ln, pageW / 2, y + g.nameFirstBaselineOffset + i * g.nameStepMm, { align: 'center' }),
      );
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      contactLines.forEach((ln, i) =>
        doc.text(ln, pageW / 2, y + g.contactFirstBaselineOffset + i * g.contactStepMm, { align: 'center' }),
      );
      y += g.advanceMm;
    } else if (p.layout === 'minimal') {
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      const nameLines = splitLines(nameUpper, contentW * 0.45);
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      const contactLines = splitLines(contact, contentW * 0.55);
      const g = kopLayoutGeometry({
        layout: 'minimal',
        nameLines: nameLines.length,
        contactLines: contactLines.length,
        logoH: 0,
        nameSize,
        kopMetaSize: t.kopMetaSize,
      });
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      nameLines.forEach((ln, i) =>
        doc.text(ln, m.left, y + g.nameFirstBaselineOffset + i * g.nameStepMm),
      );
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      contactLines.forEach((ln, i) =>
        doc.text(ln, pageW - m.right, y + g.contactFirstBaselineOffset + i * g.contactStepMm, { align: 'right' }),
      );
      y += g.advanceMm;
    } else {
      // left: logo kiri (tinggi 2,2 cm), identitas kanan logo
      let textX = m.left;
      if (logoW > 0) {
        doc.addImage(p.logoDataUrl!, 'PNG', m.left, y, logoW, logoH);
        textX = m.left + logoW + 6;
      }
      const textW = pageW - m.right - textX;
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      const nameLines = splitLines(nameUpper, textW);
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      const contactLines = splitLines(contact, textW);
      const g = kopLayoutGeometry({
        layout: 'left',
        nameLines: nameLines.length,
        contactLines: contactLines.length,
        logoH,
        nameSize,
        kopMetaSize: t.kopMetaSize,
      });
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(nameSize);
      nameLines.forEach((ln, i) =>
        doc.text(ln, textX, y + g.nameFirstBaselineOffset + i * g.nameStepMm),
      );
      doc.setFont(pdfFamily, 'normal');
      doc.setFontSize(t.kopMetaSize);
      contactLines.forEach((ln, i) =>
        doc.text(ln, textX, y + g.contactFirstBaselineOffset + i * g.contactStepMm),
      );
      y += g.advanceMm;
    }
    drawKopRule(accent);
  }

  /**
   * Gambar satu paragraf kaya (bold/italic per kata) dengan word-wrap manual.
   * Paragraf naratif rata kiri-kanan (justify): sisa lebar baris penuh
   * didistribusikan merata ke spasi antarkata; baris terakhir rata kiri.
   * Daftar & sel tabel tetap rata kiri (pemanggil memberi align 'left').
   * align center/right dipertahankan seperti perilaku lama.
   */
  const drawRichParagraph = (
    runs: PaperRun[],
    opts?: { size?: number; align?: string; indent?: number; justify?: boolean },
  ) => {
    const size = opts?.size ?? t.bodySize;
    const indent = opts?.indent ?? 0;
    const maxW = contentW - indent;
    const lh = ptToMm(size * t.lineSpacing);
    doc.setFontSize(size);
    const words = wordsOf(runs);
    if (words.length === 0) return;
    // Susun baris
    const lines: StyledWord[][] = [];
    let line: StyledWord[] = [];
    let lineW = 0;
    for (const w of words) {
      doc.setFont(pdfFamily, w.style);
      const ww = doc.getTextWidth(w.text);
      const spaceW = line.length ? doc.getTextWidth(' ') : 0;
      if (line.length && lineW + spaceW + ww > maxW) {
        lines.push(line);
        line = [w];
        lineW = ww;
      } else {
        line.push(w);
        lineW += spaceW + ww;
      }
    }
    if (line.length) lines.push(line);
    const justify = opts?.justify === true && opts?.align !== 'center' && opts?.align !== 'right';
    lines.forEach((ln, li) => {
      newPageIfNeeded(lh);
      let totalW = 0;
      for (let i = 0; i < ln.length; i++) {
        doc.setFont(pdfFamily, ln[i].style);
        totalW += doc.getTextWidth(ln[i].text) + (i ? doc.getTextWidth(' ') : 0);
      }
      let x = m.left + indent;
      if (opts?.align === 'center') x = m.left + indent + (maxW - totalW) / 2;
      else if (opts?.align === 'right') x = m.left + indent + (maxW - totalW);
      // Justify: hanya baris penuh (bukan baris terakhir, ≥2 kata).
      const isLast = li === lines.length - 1;
      const extraPerGap = justify && !isLast && ln.length > 1 ? (maxW - totalW) / (ln.length - 1) : 0;
      const base = y + ptToMm(size) * 0.8;
      for (let i = 0; i < ln.length; i++) {
        const w = ln[i];
        doc.setFont(pdfFamily, w.style);
        if (i) x += doc.getTextWidth(' ') + extraPerGap;
        doc.text(w.text, x, base);
        const ww = doc.getTextWidth(w.text);
        if (w.underline) doc.line(x, base + ptToMm(size) * 0.28, x + ww, base + ptToMm(size) * 0.28);
        if (w.strike) doc.line(x, base - ptToMm(size) * 0.32, x + ww, base - ptToMm(size) * 0.32);
        x += ww;
      }
      y += lh;
    });
    y += paraGap;
  };

  for (const b of input.blocks) {
    if (b.type === 'heading') {
      // H1 = judul dokumen: 14pt tebal KAPITAL rata tengah (bila align
      // tidak dinyatakan eksplisit); H2/H3 = 12/11pt tebal.
      const size = b.level === 1 ? t.heading1Size : b.level === 2 ? t.heading2Size : t.heading3Size;
      const align = b.align ?? (b.level === 1 ? 'center' : 'left');
      const text = b.level === 1 ? b.text.toUpperCase() : b.text;
      const lh = ptToMm(size * t.lineSpacing);
      newPageIfNeeded(lh * 2);
      y += b.level === 1 ? 2 : paraGap;
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, contentW) as string[];
      for (const ln of lines) {
        newPageIfNeeded(lh);
        doc.text(ln, align === 'left' ? m.left : align === 'center' ? pageW / 2 : pageW - m.right, y + ptToMm(size) * 0.8, { align });
        y += lh;
      }
      y += paraGap;
    } else if (b.type === 'paragraph') {
      // Naratif: justify kecuali align eksplisit center/right; blok meta
      // (Nomor/Perihal/Yth.) tetap rata kiri.
      const justify = b.align !== 'center' && b.align !== 'right' && !isMetaParagraph(b.runs);
      drawRichParagraph(b.runs, { align: b.align, justify });
    } else if (b.type === 'list') {
      b.items.forEach((item, i) => {
        const marker: PaperRun[] = [{ text: b.ordered ? `${i + 1}.` : '•', bold: false }];
        newPageIfNeeded(lineH);
        drawRichParagraph([...marker, ...item.map((r, ix) => (ix === 0 ? { ...r, text: ` ${r.text}` } : r))], { indent: 4, align: 'left', justify: false });
      });
      y += 1;
    } else if (b.type === 'table') {
      const sigTable = isSignatureTable(b);
      if (sigTable) {
        // Keep-together: perkirakan tinggi blok (ruang tanda tangan 2,8cm
        // + baris label/nama); bila tidak muat di sisa halaman, pindah
        // halaman agar blok tanda tangan tidak terbelah.
        const estH = t.signatureSpaceMm + (b.rows.length + (b.header ? 1 : 0)) * ptToMm(t.tableSize * t.lineSpacing) + 12;
        if (y + estH > bottomLimit && estH <= bottomLimit - contentTop) {
          doc.addPage();
          y = contentTop;
        }
      } else {
        newPageIfNeeded(14);
      }
      autoTable(doc, {
        startY: y,
        head: b.header ? [b.header] : undefined,
        body: b.rows,
        theme: 'grid',
        styles: {
          font: pdfFamily,
          fontSize: t.tableSize,
          cellPadding: 1.6,
          lineColor: [100, 116, 139],
          lineWidth: ptToMm(t.tableGridPt),
          textColor: [0, 0, 0],
        },
        // Header netral: latar abu muda + teks hitam — terbaca cetak B/W.
        headStyles: { fillColor: [226, 232, 240], textColor: [0, 0, 0], fontStyle: 'bold', fontSize: t.tableHeaderSize },
        margin: { left: m.left, right: m.right, top: contentTop, bottom: m.bottom },
        rowPageBreak: 'avoid',
      });
      const last = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
      y = (last?.finalY ?? y + 20) + paraGap + 2;
    } else if (b.type === 'hr') {
      newPageIfNeeded(6);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(ptToMm(0.75));
      doc.line(m.left, y + 2, pageW - m.right, y + 2);
      y += 6;
    } else if (b.type === 'image') {
      try {
        if (b.src.startsWith('data:')) {
          const props = doc.getImageProperties(b.src);
          const w = Math.min(120, contentW);
          const h = (w * props.height) / props.width;
          newPageIfNeeded(h + 4);
          doc.addImage(b.src, 'PNG', m.left + (contentW - w) / 2, y, w, h);
          y += h + 5;
        }
      } catch { /* gambar tidak dapat dirender — dilewati dengan sadar */ }
    } else if (b.type === 'pageBreak') {
      doc.addPage();
      y = contentTop;
    }
  }

  /* Footer, kop ringkas halaman lanjutan & kotak paraf — semua halaman */
  const total = doc.getNumberOfPages();
  const footLeft = docNumber || [p?.name?.trim(), input.title].filter(Boolean).join(' • ');
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    // Kop ringkas satu baris halaman 2+: nama perusahaan 9pt tebal kiri +
    // nomor dokumen 9pt kanan (RISET-2 §1; kop penuh halaman 1 saja).
    if (i > 1 && p && p.name.trim()) {
      doc.setFont(pdfFamily, 'bold');
      doc.setFontSize(t.kopMetaSize);
      doc.setTextColor(0, 0, 0);
      doc.text(p.name.trim().toUpperCase(), m.left, m.top - 4, { maxWidth: contentW * 0.6 });
      if (docNumber) {
        doc.setFont(pdfFamily, 'normal');
        doc.text(docNumber, pageW - m.right, m.top - 4, { align: 'right', maxWidth: contentW * 0.4 });
      }
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(ptToMm(t.kopRuleThinPt));
      doc.line(m.left, m.top - 2.5, pageW - m.right, m.top - 2.5);
    }
    // Footer: nomor dokumen kiri bawah 8,5pt; "Halaman X dari Y" tengah
    // bawah 9pt; penanda DRAF tetap tampil (audit W2).
    doc.setFont(pdfFamily, 'normal');
    doc.setFontSize(t.footerSize);
    doc.setTextColor(100, 116, 139);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(ptToMm(t.kopRuleThinPt));
    doc.line(m.left, pageH - m.footer - 3, pageW - m.right, pageH - m.footer - 3);
    if (footLeft) {
      doc.setFontSize(t.footerDocNumberSize);
      doc.text(footLeft, m.left, pageH - m.footer + 2, { maxWidth: contentW * 0.55 });
    }
    doc.setFontSize(t.footerSize);
    doc.text(`Halaman ${i} dari ${total}`, pageW / 2, pageH - m.footer + 2, { align: 'center' });
    if (input.draftMark) {
      doc.setFontSize(t.footerDocNumberSize);
      doc.text(DRAFT_FOOTER_MARK, pageW - m.right, pageH - m.footer + 2, { align: 'right', maxWidth: contentW * 0.3 });
    }
    // Kotak paraf dua pihak (18×12mm) kanan bawah tiap halaman kecuali
    // terakhir — hanya bila kontrak meminta parafPages.
    if (input.parafPages && i < total) {
      const bw = t.parafBoxMm.w;
      const bh = t.parafBoxMm.h;
      const by = pageH - m.bottom + 1;
      doc.setDrawColor(100, 116, 139);
      doc.setFillColor(255, 255, 255);
      doc.setLineWidth(ptToMm(t.tableGridPt));
      for (let k = 0; k < 2; k++) {
        // Fill putih agar garis footer tidak menembus kotak paraf.
        doc.rect(pageW - m.right - (2 - k) * bw, by, bw, bh, 'FD');
      }
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text('Paraf', pageW - m.right - bw, by - 1.5, { align: 'center' });
    }
    doc.setTextColor(0, 0, 0);
  }

  doc.save(safeFilename(input.title, 'pdf'));
}

/* ------------------------------------------------------------------ */
/* DOCX (paket docx)                                                   */
/* ------------------------------------------------------------------ */

function runsToTextRuns(runs: PaperRun[], t: PaperTypography): TextRun[] {
  return runs.map(
    (r) =>
      new TextRun({
        text: r.text,
        bold: r.bold,
        italics: r.italic,
        underline: r.underline ? {} : undefined,
        strike: r.strike,
        // Ukuran & font diwarisi gaya paragraf (Normal) — run hanya
        // membawa format inline agar preset bisa diganti lewat gaya.
        font: t.docxFontFamily,
      }),
  );
}

function alignOf(a?: string): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (a === 'center') return AlignmentType.CENTER;
  if (a === 'right') return AlignmentType.RIGHT;
  if (a === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

/**
 * Named styles DOCX (RISET-2 §1): Normal, Judul Dokumen, Pasal,
 * Isi Tabel, Header Tabel, Terbilang, Footer — preset mengubah gaya
 * Normal & turunannya, bukan format per paragraf.
 */
function paperDocxStyles(t: PaperTypography) {
  const line = Math.round(t.lineSpacing * 240); // 1,15 → 276
  const after = Math.round(t.paragraphAfterPt * 20); // 6pt → 120 twips
  const font = t.docxFontFamily;
  return {
    default: {
      document: {
        run: { font, size: ptToHalfPt(t.bodySize) },
        paragraph: { spacing: { line, lineRule: LineRuleType.AUTO, after } },
      },
    },
    paragraphStyles: [
      {
        id: 'Normal',
        name: 'Normal',
        quickFormat: true,
        run: { font, size: ptToHalfPt(t.bodySize) },
        paragraph: { spacing: { line, lineRule: LineRuleType.AUTO, after } },
      },
      {
        id: 'JudulDokumen',
        name: 'Judul Dokumen',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font, size: ptToHalfPt(t.titleSize), bold: true, allCaps: true },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: LineRuleType.AUTO, after }, keepNext: true },
      },
      {
        id: 'Pasal',
        name: 'Pasal',
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: { font, size: ptToHalfPt(t.heading3Size), bold: true, allCaps: true },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: LineRuleType.AUTO, after }, keepNext: true },
      },
      {
        id: 'IsiTabel',
        name: 'Isi Tabel',
        basedOn: 'Normal',
        next: 'IsiTabel',
        run: { font, size: ptToHalfPt(t.tableSize) },
        paragraph: { spacing: { line: 240, lineRule: LineRuleType.AUTO, after: 0 } },
      },
      {
        id: 'HeaderTabel',
        name: 'Header Tabel',
        basedOn: 'IsiTabel',
        next: 'IsiTabel',
        run: { font, size: ptToHalfPt(t.tableHeaderSize), bold: true },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: LineRuleType.AUTO, after: 0 } },
      },
      {
        id: 'Terbilang',
        name: 'Terbilang',
        basedOn: 'Normal',
        next: 'Normal',
        run: { font, size: ptToHalfPt(t.bodySize), italics: true },
        paragraph: { spacing: { line, lineRule: LineRuleType.AUTO, after } },
      },
      {
        id: 'Footer',
        name: 'Footer',
        basedOn: 'Normal',
        run: { font, size: ptToHalfPt(t.footerSize), color: '64748B' },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: LineRuleType.AUTO, after: 0 } },
      },
    ],
  };
}

/** Paragraf terbilang dikenali dari awalan "Terbilang" agar gaya miring terpakai. */
function isTerbilangParagraph(runs: PaperRun[]): boolean {
  const text = runs.map((r) => r.text).join('').trim().toLowerCase();
  return text.startsWith('terbilang');
}

/** Heading "PASAL n" memakai gaya Pasal (11pt tebal kapital tengah). */
function isPasalHeading(text: string): boolean {
  return /^pasal\s+\d+/i.test(text.trim());
}

export async function exportPaperDocx(input: PaperExportInput): Promise<void> {
  const t = resolveTypography(input.preset);
  const p = input.profile;
  const landscape = input.orientation === 'landscape';
  const m = landscape ? t.marginsLandscape : t.marginsPortrait;
  const line = Math.round(t.lineSpacing * 240);
  const after = Math.round(t.paragraphAfterPt * 20);
  const docNumber = (input.documentNumber ?? '').trim();

  /* Header kop Word — halaman pertama (titlePage) memakai kop penuh;
     halaman lanjutan memakai kop ringkas satu baris (nama 9pt tebal
     kiri + nomor dokumen 9pt kanan), sama seperti PDF. */
  let firstHeader: Header | undefined;
  let header: Header | undefined;
  const fullKopDocx = p && p.kopMode === 'full' && p.fullKopDataUrl ? p.fullKopDataUrl : null;
  if (p && (p.name.trim() || p.logoDataUrl || fullKopDocx)) {
    const children: Paragraph[] = [];
    // Lebar area konten DOCX (twips → px @96dpi) mengikuti margin standar.
    const contentWidthPx = Math.round((((landscape ? A4_TWIPS.height : A4_TWIPS.width) - mmToTwips(m.left) - mmToTwips(m.right)) / 1440) * 96);
    if (fullKopDocx) {
      // Kop gambar penuh: SATU gambar di header, rasio asli dari byte gambar;
      // tanpa nama/kontak terstruktur agar tidak dobel dengan isi kop.
      const { bytes, kind } = dataUrlToBytes(fullKopDocx);
      if (bytes.length) {
        const size = imageSizeFromBytes(bytes);
        const pct = Math.max(10, Math.min(100, p.fullKopWidthPct ?? 100));
        const widthPx = Math.round((contentWidthPx * pct) / 100);
        const ratio = size ? size.height / size.width : 0.25;
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new ImageRun({ type: kind, data: bytes, transformation: { width: widthPx, height: Math.max(1, Math.round(widthPx * ratio)) } })],
          }),
        );
      }
    } else if (p.logoDataUrl) {
      const { bytes, kind } = dataUrlToBytes(p.logoDataUrl);
      if (bytes.length) {
        const widthPx = Math.round((Math.max(14, Math.min(70, p.logoWidthMm || 32)) / 25.4) * 96);
        // Rasio ASLI logo dari byte gambar (sebelumnya ditebak 0.45).
        const size = imageSizeFromBytes(bytes);
        const ratio = size ? size.height / size.width : 0.45;
        children.push(
          new Paragraph({
            alignment: p.layout === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
            children: [new ImageRun({ type: kind, data: bytes, transformation: { width: widthPx, height: Math.max(1, Math.round(widthPx * ratio)) } })],
          }),
        );
      }
    }
    if (!fullKopDocx && p.name.trim()) {
      children.push(
        new Paragraph({
          alignment: p.layout === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: [new TextRun({ text: p.name.trim().toUpperCase(), bold: true, size: ptToHalfPt(kopNameSizeFor(p.name, t)), font: t.docxFontFamily })],
        }),
      );
    }
    const contact = fullKopDocx ? '' : kopContactLine(p);
    if (contact) {
      children.push(
        new Paragraph({
          alignment: p.layout === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
          children: [new TextRun({ text: contact, size: ptToHalfPt(t.kopMetaSize), font: t.docxFontFamily })],
        }),
      );
    }
    // Garis ganda kop: dua paragraf bergaris bawah (tebal + tipis).
    const accentHex = (p.accentColor || '#1d4ed8').replace('#', '').toUpperCase();
    children.push(new Paragraph({ border: { bottom: { style: 'single' as never, size: 18, color: accentHex, space: 1 } }, spacing: { after: 0 } }));
    children.push(new Paragraph({ border: { bottom: { style: 'single' as never, size: 6, color: accentHex, space: 1 } }, spacing: { after: 0 } }));
    firstHeader = new Header({ children });
    // Kop ringkas halaman lanjutan.
    header = new Header({
      children: [
        new Paragraph({
          children: [
            new TextRun({ text: p.name.trim().toUpperCase(), bold: true, size: ptToHalfPt(t.kopMetaSize), font: t.docxFontFamily }),
            ...(docNumber ? [new TextRun({ text: `\t${docNumber}`, size: ptToHalfPt(t.kopMetaSize), font: t.docxFontFamily })] : []),
          ],
          border: { bottom: { style: 'single' as never, size: 6, color: 'CBD5E1', space: 1 } },
          spacing: { after: 0 },
        }),
      ],
    });
  }

  const footLeftText = docNumber || [p?.name?.trim(), input.title].filter(Boolean).join(' • ');
  const footer = new Footer({
    children: [
      new Paragraph({
        style: 'Footer',
        children: [
          ...(footLeftText ? [new TextRun({ text: `${footLeftText}\t`, size: ptToHalfPt(t.footerDocNumberSize), color: '64748B', font: t.docxFontFamily })] : []),
          new TextRun({ text: 'Halaman ', size: ptToHalfPt(t.footerSize), color: '64748B', font: t.docxFontFamily }),
          new TextRun({ children: [PageNumber.CURRENT], size: ptToHalfPt(t.footerSize), color: '64748B', font: t.docxFontFamily }),
          new TextRun({ text: ' dari ', size: ptToHalfPt(t.footerSize), color: '64748B', font: t.docxFontFamily }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], size: ptToHalfPt(t.footerSize), color: '64748B', font: t.docxFontFamily }),
          ...(input.draftMark ? [new TextRun({ text: `\t${DRAFT_FOOTER_MARK}`, size: ptToHalfPt(t.footerDocNumberSize), color: '64748B', font: t.docxFontFamily })] : []),
        ],
      }),
    ],
  });

  const children: (Paragraph | Table)[] = [];
  for (const b of input.blocks) {
    if (b.type === 'heading') {
      if (b.level === 1) {
        children.push(new Paragraph({ style: 'JudulDokumen', children: [new TextRun({ text: b.text.toUpperCase(), bold: true, font: t.docxFontFamily })], alignment: alignOf(b.align ?? 'center'), keepNext: true }));
      } else if (isPasalHeading(b.text)) {
        children.push(new Paragraph({ style: 'Pasal', children: [new TextRun({ text: b.text.toUpperCase(), bold: true, font: t.docxFontFamily })], keepNext: true }));
      } else {
        const size = b.level === 2 ? t.heading2Size : t.heading3Size;
        children.push(
          new Paragraph({
            children: [new TextRun({ text: b.text, bold: true, size: ptToHalfPt(size), font: t.docxFontFamily })],
            alignment: alignOf(b.align),
            spacing: { line, lineRule: LineRuleType.AUTO, after },
            keepNext: true,
          }),
        );
      }
    } else if (b.type === 'paragraph') {
      if (isTerbilangParagraph(b.runs)) {
        children.push(new Paragraph({ style: 'Terbilang', children: runsToTextRuns(b.runs, t), alignment: alignOf(b.align) }));
      } else {
        // Naratif rata kiri-kanan (justify) kecuali align eksplisit;
        // blok meta (Nomor/Perihal/Yth.) tetap rata kiri.
        const alignment = b.align ? alignOf(b.align) : isMetaParagraph(b.runs) ? AlignmentType.LEFT : AlignmentType.JUSTIFIED;
        children.push(new Paragraph({ style: 'Normal', children: runsToTextRuns(b.runs, t), alignment }));
      }
    } else if (b.type === 'list') {
      b.items.forEach((item, i) => {
        if (b.ordered) {
          children.push(
            new Paragraph({
              style: 'Normal',
              children: [new TextRun({ text: `${i + 1}. `, font: t.docxFontFamily }), ...runsToTextRuns(item, t)],
              indent: { left: 360, hanging: 360 },
              alignment: AlignmentType.LEFT,
              spacing: { after: Math.round(after / 2), line, lineRule: LineRuleType.AUTO },
            }),
          );
        } else {
          children.push(
            new Paragraph({
              style: 'Normal',
              children: runsToTextRuns(item, t),
              bullet: { level: 0 },
              alignment: AlignmentType.LEFT,
              spacing: { after: Math.round(after / 2), line, lineRule: LineRuleType.AUTO },
            }),
          );
        }
      });
    } else if (b.type === 'table') {
      const sigTable = isSignatureTable(b);
      const rows: TableRow[] = [];
      if (b.header) {
        rows.push(
          new TableRow({
            tableHeader: true,
            cantSplit: true,
            children: b.header.map(
              (h) =>
                new TableCell({
                  // Header netral abu muda — terbaca cetak hitam-putih.
                  shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
                  children: [new Paragraph({ style: 'HeaderTabel', children: [new TextRun({ text: h, bold: true, font: t.docxFontFamily })] })],
                }),
            ),
          }),
        );
      }
      for (const row of b.rows) {
        rows.push(
          new TableRow({
            cantSplit: true,
            children: row.map(
              (c) => new TableCell({ children: [new Paragraph({ style: 'IsiTabel', children: [new TextRun({ text: c, font: t.docxFontFamily })] })] }),
            ),
          }),
        );
      }
      children.push(
        new Table({
          rows,
          // Fixed layout: lebar kolom tidak bergeser antarversi Word.
          layout: TableLayoutType.FIXED,
          width: { size: 100, type: WidthType.PERCENTAGE },
          // Blok tanda tangan tidak terbelah antarhalaman.
          ...(sigTable ? { cantSplit: true } : {}),
        } as never),
      );
      children.push(new Paragraph({ style: 'Normal', text: '' }));
    } else if (b.type === 'hr') {
      children.push(
        new Paragraph({
          text: '',
          border: { bottom: { style: 'single' as never, size: 6, color: '94A3B8', space: 1 } },
        }),
      );
    } else if (b.type === 'image') {
      if (b.src.startsWith('data:')) {
        const { bytes, kind } = dataUrlToBytes(b.src);
        if (bytes.length) {
          // Rasio ASLI gambar (sebelumnya tetap 453×300 — gambar terdistorsi).
          const size = imageSizeFromBytes(bytes);
          const ratio = size ? size.height / size.width : 300 / 453;
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new ImageRun({ type: kind, data: bytes, transformation: { width: 453, height: Math.max(1, Math.round(453 * ratio)) } })],
            }),
          );
        }
      }
    } else if (b.type === 'pageBreak') {
      children.push(new Paragraph({ pageBreakBefore: true, text: '' }));
    }
  }

  const docx = new Document({
    styles: paperDocxStyles(t),
    sections: [
      {
        properties: {
          titlePage: !!firstHeader,
          page: {
            size: {
              width: landscape ? A4_TWIPS.height : A4_TWIPS.width,
              height: landscape ? A4_TWIPS.width : A4_TWIPS.height,
              orientation: landscape ? ('landscape' as never) : ('portrait' as never),
            },
            margin: {
              top: mmToTwips(m.top),
              bottom: mmToTwips(m.bottom),
              left: mmToTwips(m.left),
              right: mmToTwips(m.right),
              header: mmToTwips(8),
              footer: mmToTwips(m.footer),
            },
          },
        },
        headers: firstHeader ? { first: firstHeader, default: header ?? firstHeader } : undefined,
        footers: { default: footer },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(docx);
  fileSaver.saveAs(blob, safeFilename(input.title, 'docx'));
}
