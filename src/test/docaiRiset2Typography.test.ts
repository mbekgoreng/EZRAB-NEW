/**
 * RISET-2 §1 — pin standar tipografi & tata letak ekspor Document AI.
 * Jalankan: npx vitest run src/test/docaiRiset2Typography.test.ts
 * (pola ekspor PDF nyata mengikuti docAiW2AuditFixes.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  PAPER_TYPOGRAPHY,
  bodyLineHeightMm,
  kopNameSizeFor,
  mmToTwips,
  paragraphAfterMm,
  ptToMm,
  resolveTypography,
} from '../ai-tools/document-ai/paperTypography';
import { htmlToPaperBlocks } from '../ai-tools/document-ai/paperModel';
import { emptyProfile } from '../ai-tools/document-ai/companyProfile';
import { exportPaperPdf } from '../ai-tools/document-ai/paperExport';

describe('paperTypography — standar RISET-2 §1', () => {
  it('preset standar: Arial/Helvetica 11, spasi 1,15 + 6pt, margin kiri 30 kanan 20', () => {
    const t = PAPER_TYPOGRAPHY.standar;
    expect(t.pdfFontFamily).toBe('helvetica');
    expect(t.docxFontFamily).toBe('Arial');
    expect(t.bodySize).toBe(11);
    expect(t.lineSpacing).toBe(1.15);
    expect(t.paragraphAfterPt).toBe(6);
    expect(t.marginsPortrait.left).toBe(30);
    expect(t.marginsPortrait.right).toBe(20);
    expect(t.marginsPortrait.bottom).toBe(25);
    expect(t.marginsPortrait.footer).toBe(15);
    expect(t.marginsLandscape).toMatchObject({ left: 15, right: 15, top: 15, bottom: 15 });
    expect(t.contentTopGapMm).toBe(10);
  });

  it('judul/kop/tabel/footer sesuai standar', () => {
    const t = PAPER_TYPOGRAPHY.standar;
    expect(t.titleSize).toBe(14);
    expect(t.heading1Size).toBe(14);
    expect(t.heading2Size).toBe(12);
    expect(t.heading3Size).toBe(11);
    expect(t.kopNameSize).toBe(16);
    expect(t.kopMetaSize).toBe(9);
    expect(t.tableSize).toBe(9);
    expect(t.tableHeaderSize).toBe(9);
    expect(t.footerSize).toBe(9);
    expect(t.footerDocNumberSize).toBe(8.5);
    // Nama kop >38 karakter turun ke 14pt agar tetap satu baris.
    expect(kopNameSizeFor('PT Contoh Konstruksi', t)).toBe(16);
    expect(kopNameSizeFor('PT Contoh Konstruksi Bangun Nusantara Sejahtera', t)).toBe(14);
  });

  it('preset tata-naskah-dinas = Arial 12; klasik = Times 12; geometri identik', () => {
    expect(PAPER_TYPOGRAPHY['tata-naskah-dinas'].bodySize).toBe(12);
    expect(PAPER_TYPOGRAPHY['tata-naskah-dinas'].docxFontFamily).toBe('Arial');
    expect(PAPER_TYPOGRAPHY.klasik.pdfFontFamily).toBe('times');
    expect(PAPER_TYPOGRAPHY.klasik.docxFontFamily).toBe('Times New Roman');
    expect(PAPER_TYPOGRAPHY.klasik.bodySize).toBe(12);
    for (const id of ['tata-naskah-dinas', 'klasik'] as const) {
      expect(PAPER_TYPOGRAPHY[id].marginsPortrait).toEqual(PAPER_TYPOGRAPHY.standar.marginsPortrait);
      expect(PAPER_TYPOGRAPHY[id].lineSpacing).toBe(1.15);
    }
  });

  it('resolveTypography konsisten: default standar, preset dikenal utuh', () => {
    expect(resolveTypography()).toBe(PAPER_TYPOGRAPHY.standar);
    expect(resolveTypography('standar')).toBe(PAPER_TYPOGRAPHY.standar);
    expect(resolveTypography('klasik')).toBe(PAPER_TYPOGRAPHY.klasik);
    expect(resolveTypography('tata-naskah-dinas').bodySize).toBe(12);
  });

  it('geometri tanda tangan/meterai/paraf sesuai standar', () => {
    const t = PAPER_TYPOGRAPHY.standar;
    expect(t.signatureBlockWidthMm).toBe(75);
    expect(t.signatureSpaceMm).toBe(28);
    expect(t.meteraiBoxMm).toEqual({ w: 30, h: 20 });
    expect(t.eMeteraiSpaceMm).toEqual({ w: 35, h: 25 });
    expect(t.parafBoxMm).toEqual({ w: 18, h: 12 });
  });

  it('konversi satuan: baris 11pt×1,15 ≈ 4,47mm; 6pt ≈ 2,12mm; margin DOCX 1701/1134/1417 twips', () => {
    const t = PAPER_TYPOGRAPHY.standar;
    expect(bodyLineHeightMm(t)).toBeCloseTo(4.46, 2); // 11 × 1,15 × 0,3528 = 4,4629
    expect(paragraphAfterMm(t)).toBeCloseTo(2.12, 2);
    expect(ptToMm(1)).toBeCloseTo(0.3528, 4);
    expect(mmToTwips(30)).toBe(1701);
    expect(mmToTwips(20)).toBe(1134);
    expect(mmToTwips(25)).toBe(1417);
  });
});

describe('ekspor PDF nyata — A4 standar RISET-2', () => {
  it('menghasilkan PDF A4 dengan footer Halaman X dari Y + nomor dokumen', async () => {
    const title = 'Riset2TipografiUji';
    await exportPaperPdf({
      title,
      blocks: htmlToPaperBlocks(
        '<h1>SURAT PENAWARAN</h1><p>Dengan hormat, bersama ini kami sampaikan penawaran pekerjaan konstruksi untuk dipertimbangkan.</p>' +
          '<table><tbody><tr><th>Uraian</th><th>Jumlah</th></tr><tr><td>Pekerjaan persiapan</td><td>1.000.000</td></tr></tbody></table>',
      ),
      profile: emptyProfile({ name: 'PT Uji Konstruksi', address: 'Jl. Merdeka 1', phone: '0812' }),
      documentNumber: '012/SPN/XII/2026',
    });
    const pdfPath = join(process.cwd(), `${title}.pdf`);
    expect(existsSync(pdfPath)).toBe(true);
    const raw = readFileSync(pdfPath, 'latin1');
    // A4 portrait: MediaBox 595.28 × 841.89 pt (jsPDF menulis float panjang).
    expect(raw).toMatch(/MediaBox\s*\[\s*0\s+0\s+595\.2\d+\s+841\.8\d+\s*\]/);
    const words = [...raw.matchAll(/\((?:[^()\\]|\\.)*\)\s*Tj/g)].map((m) => m[0].slice(1, m[0].lastIndexOf(')')));
    const text = words.join(' ');
    expect(text).toContain('Halaman 1 dari 1');
    expect(text).toContain('012/SPN/XII/2026');
    expect(text).toContain('SURAT PENAWARAN');
    unlinkSync(pdfPath);
  });
});
