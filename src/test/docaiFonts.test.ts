/**
 * Font profesional formal Document AI (perintah owner 2026-12-04):
 * preset Sans Formal & Serif Formal di samping preset RISET-2.
 * Jalankan: npx vitest run src/test/docaiFonts.test.ts
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import fileSaver from 'file-saver';

// file-saver di node tidak menulis berkas — tangkap blob ekspor DOCX.
vi.mock('file-saver', () => ({ default: { saveAs: vi.fn() } }));
import {
  PAPER_PRESET_GROUPS,
  PAPER_PRESET_ORDER,
  PAPER_TYPOGRAPHY,
  previewMetrics,
  resolveTypography,
  type PaperPresetId,
} from '../ai-tools/document-ai/paperTypography';
import { htmlToPaperBlocks } from '../ai-tools/document-ai/paperModel';
import { emptyProfile } from '../ai-tools/document-ai/companyProfile';
import { exportPaperDocx, exportPaperPdf, registerPresetPdfFont } from '../ai-tools/document-ai/paperExport';
import { jsPDF } from 'jspdf';

const NEW_PRESETS: PaperPresetId[] = [
  'sans-modern',
  'sans-formal',
  'serif-resmi',
  'serif-legal',
  'serif-georgia',
  'serif-profesional',
];

/** Loader byte font dari berkas publik repo (pengganti fetch di node). */
async function fsFontLoader(path: string): Promise<ArrayBuffer> {
  const buf = readFileSync(join(process.cwd(), 'public', path));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('preset font formal — registrasi & default utuh', () => {
  it('sembilan preset terdaftar; urutan & kelompok konsisten', () => {
    expect(Object.keys(PAPER_TYPOGRAPHY)).toHaveLength(9);
    expect(PAPER_PRESET_ORDER).toHaveLength(9);
    for (const id of PAPER_PRESET_ORDER) {
      expect(PAPER_TYPOGRAPHY[id]).toBeDefined();
      expect(PAPER_TYPOGRAPHY[id].label.length).toBeGreaterThan(3);
    }
    expect(PAPER_PRESET_GROUPS.map((g) => g.id)).toEqual(['sans', 'serif']);
    for (const g of PAPER_PRESET_GROUPS) {
      expect(PAPER_PRESET_ORDER.some((id) => PAPER_TYPOGRAPHY[id].group === g.id)).toBe(true);
    }
  });

  it('default standar tidak berubah (Arial/Helvetica 11, tanpa font tertanam)', () => {
    const t = PAPER_TYPOGRAPHY.standar;
    expect(t.pdfFontFamily).toBe('helvetica');
    expect(t.docxFontFamily).toBe('Arial');
    expect(t.bodySize).toBe(11);
    expect(t.pdfFontFiles).toBeUndefined();
    expect(resolveTypography()).toBe(t);
    expect(previewMetrics().fontFamily).toBe('Arial, Helvetica, sans-serif');
  });

  it('preset baru: kelompok, ukuran formal, nama DOCX kembaran metrik', () => {
    const modern = PAPER_TYPOGRAPHY['sans-modern'];
    expect(modern.group).toBe('sans');
    expect(modern.bodySize).toBe(11);
    expect(modern.pdfFontFamily).toBe('Carlito');
    expect(modern.docxFontFamily).toBe('Calibri');
    expect(modern.pdfFallbackFamily).toBe('helvetica');

    const sansFormal = PAPER_TYPOGRAPHY['sans-formal'];
    expect(sansFormal.group).toBe('sans');
    expect(sansFormal.bodySize).toBe(11);
    expect(sansFormal.docxFontFamily).toBe('PT Sans');

    const resmi = PAPER_TYPOGRAPHY['serif-resmi'];
    expect(resmi.group).toBe('serif');
    expect(resmi.bodySize).toBe(12);
    expect(resmi.docxFontFamily).toBe('PT Serif');
    expect(resmi.pdfFallbackFamily).toBe('times');

    expect(PAPER_TYPOGRAPHY['serif-legal'].docxFontFamily).toBe('Cambria');
    expect(PAPER_TYPOGRAPHY['serif-legal'].pdfFontFamily).toBe('Caladea');
    expect(PAPER_TYPOGRAPHY['serif-georgia'].docxFontFamily).toBe('Georgia');
    expect(PAPER_TYPOGRAPHY['serif-georgia'].pdfFontFamily).toBe('Gelasio');
    expect(PAPER_TYPOGRAPHY['serif-profesional'].docxFontFamily).toBe('Source Serif 4');
    for (const id of NEW_PRESETS) {
      expect(PAPER_TYPOGRAPHY[id].bodySize).toBeGreaterThanOrEqual(11);
      expect(PAPER_TYPOGRAPHY[id].bodySize).toBeLessThanOrEqual(12);
    }
  });

  it('setiap preset tertanam menunjuk berkas TTF+WOFF2+lisensi yang ada', () => {
    for (const id of NEW_PRESETS) {
      const t = PAPER_TYPOGRAPHY[id];
      expect(t.pdfFontFiles).toBeDefined();
      for (const path of Object.values(t.pdfFontFiles!)) {
        expect(existsSync(join(process.cwd(), 'public', path)), path).toBe(true);
        expect(existsSync(join(process.cwd(), 'public', path.replace(/\.ttf$/, '.woff2')))).toBe(true);
      }
      const slug = Object.values(t.pdfFontFiles!)[0].split('/')[1];
      expect(existsSync(join(process.cwd(), 'public', 'fonts', slug, 'OFL.txt'))).toBe(true);
      // Stack pratinjau menamai keluarga tertanam lebih dulu.
      expect(previewMetrics(id).fontFamily).toBe(t.cssFontStack);
    }
  });

  it('geometri identik antarpreset (margin/kop/tabel tidak berubah bentuk)', () => {
    const base = PAPER_TYPOGRAPHY.standar;
    for (const id of NEW_PRESETS) {
      const t = PAPER_TYPOGRAPHY[id];
      expect(t.marginsPortrait).toEqual(base.marginsPortrait);
      expect(t.marginsLandscape).toEqual(base.marginsLandscape);
      expect(t.kopNameSize).toBe(base.kopNameSize);
      expect(t.tableSize).toBe(base.tableSize);
      expect(t.lineSpacing).toBe(base.lineSpacing);
    }
  });
});

describe('embed font PDF — jsPDF nyata', () => {
  it('registerPresetPdfFont menanam Carlito dan PDF memuat nama fontnya', async () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const family = await registerPresetPdfFont(doc, PAPER_TYPOGRAPHY['sans-modern'], fsFontLoader);
    expect(family).toBe('Carlito');
    doc.setFont(family, 'bold');
    doc.setFontSize(12);
    doc.text('SURAT PENAWARAN 1.089.879.733', 20, 20);
    const raw = doc.output();
    expect(raw).toContain('Carlito');
  });

  it('loader gagal → jatuh ke font inti cadangan, tidak melempar', async () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const failing = async (): Promise<ArrayBuffer> => {
      throw new Error('jaringan putus');
    };
    await expect(registerPresetPdfFont(doc, PAPER_TYPOGRAPHY['serif-resmi'], failing)).resolves.toBe('times');
    await expect(registerPresetPdfFont(doc, PAPER_TYPOGRAPHY['sans-formal'], failing)).resolves.toBe('helvetica');
    // Preset inti tidak menyentuh loader sama sekali.
    await expect(registerPresetPdfFont(doc, PAPER_TYPOGRAPHY.standar, failing)).resolves.toBe('helvetica');
  });

  it('ekspor PDF preset serif-legal menanam Caladea + teks utuh', async () => {
    const title = 'UjiFontCaladea';
    await exportPaperPdf({
      title,
      blocks: htmlToPaperBlocks(
        '<h1>PERJANJIAN KERJA</h1><p>Pekerjaan dinding bata merah seluas 40 m² dan galian 12 m³ dengan denda 1‰ per hari.</p>',
      ),
      profile: emptyProfile({ name: 'PT Uji Konstruksi', address: 'Jl. Merdeka 1', phone: '0812' }),
      documentNumber: '001/SPK/XII/2026',
      preset: 'serif-legal',
      fontBytesLoader: fsFontLoader,
    });
    const pdfPath = join(process.cwd(), `${title}.pdf`);
    expect(existsSync(pdfPath)).toBe(true);
    const raw = readFileSync(pdfPath, 'latin1');
    expect(raw).toContain('Caladea');
    expect(raw).toMatch(/MediaBox\s*\[\s*0\s+0\s+595\.2\d+\s+841\.8\d+\s*\]/);
    unlinkSync(pdfPath);
  });
});

describe('ekspor DOCX — nama font preset tertulis', () => {
  it('DOCX preset sans-modern menamai Calibri; serif-georgia menamai Georgia', async () => {
    for (const [preset, fontName] of [
      ['sans-modern', 'Calibri'],
      ['serif-georgia', 'Georgia'],
    ] as const) {
      const title = `UjiFont${fontName}`;
      await exportPaperDocx({
        title,
        blocks: htmlToPaperBlocks('<h1>SURAT PENAWARAN</h1><p>Dengan hormat, penawaran kami sampaikan.</p>'),
        profile: emptyProfile({ name: 'PT Uji Konstruksi', address: 'Jl. Merdeka 1', phone: '0812' }),
        preset,
      });
      const saveAs = fileSaver.saveAs as unknown as { mock: { calls: Array<[Blob, string]> } };
      const call = saveAs.mock.calls.at(-1);
      expect(call).toBeDefined();
      expect(call![1]).toBe(`${title}.docx`);
      const zip = await JSZip.loadAsync(await call![0].arrayBuffer());
      const xml = await zip.file('word/document.xml')!.async('string');
      expect(xml).toContain(fontName);
    }
  });
});
