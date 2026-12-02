/**
 * AUDIT W2 Document AI (2026-12-01) — regresi perbaikan:
 * 1. approveDraft menolak finalisasi draf yang masih memuat [ISI: ...].
 * 2. Tabel markdown: sel memuat "|" bertahan pada round-trip revisi.
 * 3. buildFieldBlock memformat field tanggal ke Indonesia (bukan ISO mentah).
 * 4. Sel tabel blok tanda tangan: <br> tidak menempelkan dua baris.
 * 5. Ekspor kertas draf ditandai DRAF pada footer PDF; gerbang ekspor
 *    [ISI] + daftar missing funnel + persistensi draf contoh (marker sumber).
 * 6. Jumlah paket tender funnel = jumlah definisi registry (19).
 *
 * Plain-tsx (pola docaiFunnel.test.ts). Jalankan:
 *   npx --yes tsx src/test/docAiW2AuditFixes.test.ts
 */
let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, v); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};

import { readFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { approveDraft, type DraftRecord } from '../ai-tools/document-ai/store';
import { markdownToHtml, htmlToMarkdownLite } from '../ai-tools/document-ai/markdownHtml';
import { htmlToPaperBlocks, paperBlocksToText } from '../ai-tools/document-ai/paperModel';
import { TEMPLATE_META, resolveTemplate, buildFieldBlock } from '../ai-tools/document-ai/docTemplates';
import { exportPaperPdf } from '../ai-tools/document-ai/paperExport';
import { emptyProfile } from '../ai-tools/document-ai/companyProfile';

const here = dirname(fileURLToPath(import.meta.url));
const src = (p: string) => readFileSync(join(here, '..', p), 'utf8');

console.log('[1] approveDraft — gerbang [ISI: ...]');
const base: DraftRecord = {
  id: 'w2-1', templateId: 'surat', templateName: 'Surat', title: 'Uji',
  content: '<p>Nomor: [ISI: nomor surat]</p><p>Isi lengkap.</p>', contentFormat: 'html',
  status: 'reviewed', createdAt: 1, updatedAt: 1,
};
const blocked = approveDraft(base, 'Budi Santoso', 123);
check('draf ber-[ISI] ditolak final', blocked.ok === false && blocked.draft.status === 'reviewed');
check('alasan menyebut penanda belum dilengkapi', !!blocked.reason && blocked.reason.includes('[ISI:'));
const clean = approveDraft({ ...base, content: '<p>Nomor: 001/SRT/X/2026</p>' }, 'Budi Santoso', 123);
check('draf bersih tetap bisa final', clean.ok === true && clean.draft.status === 'final');

console.log('[2] Tabel markdown — pipa di dalam sel');
const htmlPipe = '<table><tbody><tr><th>Uraian</th><th>Ket</th></tr><tr><td>Pekerjaan A | B</td><td>ok</td></tr></tbody></table>';
const back = htmlToPaperBlocks(markdownToHtml(htmlToMarkdownLite(htmlPipe)));
const tbl = back.find((b) => b.type === 'table') as { header: string[] | null; rows: string[][] } | undefined;
check('header tetap 2 kolom', !!tbl && tbl.header?.length === 2, JSON.stringify(tbl?.header));
check('sel "Pekerjaan A | B" utuh', !!tbl && tbl.rows[0]?.[0] === 'Pekerjaan A | B' && tbl.rows[0]?.[1] === 'ok', JSON.stringify(tbl?.rows));

console.log('[3] buildFieldBlock — tanggal Indonesia');
const block = buildFieldBlock(resolveTemplate(TEMPLATE_META['surat'], 'permohonan'), { tanggalDokumen: '2026-12-01', nomorDokumen: '001/SRT/XII/2026' });
check('tanggal terformat "1 Desember 2026"', block.includes('- Tanggal Dokumen: 1 Desember 2026'), block.split('\n')[1]);
check('ISO mentah tidak bocor', !block.includes('2026-12-01'));
check('field non-tanggal persis', block.includes('- Nomor Dokumen: 001/SRT/XII/2026'));

console.log('[4] Blok tanda tangan — <br> menjadi pemisah');
const ttdHtml = '<table><tbody><tr><td>PIHAK PERTAMA<br>( Nama jelas )</td><td>PIHAK KEDUA<br>( Nama jelas )</td></tr></tbody></table>';
const ttdText = paperBlocksToText(htmlToPaperBlocks(ttdHtml));
check('baris tanda tangan tidak menempel', ttdText.includes('PIHAK PERTAMA ( Nama jelas )'), ttdText);

console.log('[5] Ekspor DRAF + gerbang ekspor (marker sumber)');
const creator = src('ai-tools/document-ai/components/DocCreator.tsx');
check('doExport memindai [ISI] sebelum ekspor', creator.includes('scanIsiMarkers(html)') && creator.includes('setExportPending'));
check('doExport memasang draftMark dari status', creator.includes("draftMark: draft.status !== 'final'"));
check('funnel menerima missingLabels', creator.includes('missingLabels={genMissing.map'));
check('createFromSample menulis durable', creator.includes('persistDraftDurable(rec);\n    loadIntoEditor(rec);'));
const funnel = src('ai-tools/document-ai/components/DocFunnel.tsx');
check('langkah Selesai menampilkan data belum lengkap', funnel.includes('Data belum lengkap'));
// Audit sesudah Push #16: keluaran AI terpotong (E-02) wajib terlihat
// di langkah Selesai funnel — banner truncated editor tidak terlihat
// dari funnel, padahal unduhan PDF/Word terjadi di langkah itu.
check('funnel menerima truncated dari genTruncated', creator.includes('truncated={genTruncated}'));
check('langkah Selesai menampilkan peringatan terpotong', funnel.includes('Isi dokumen terpotong'));
const review = src('ai-tools/document-ai/components/DocStudioReview.tsx');
check('kandidat revisi membawa truncated orchestrator', review.includes('truncated: res.truncated === true'));
check('dialog kandidat memperingatkan terpotong sebelum diterapkan', review.includes('Kandidat terpotong'));
const paper = src('ai-tools/document-ai/paperExport.ts');
check('footer PDF+DOCX memakai penanda DRAF', paper.includes('DRAFT_FOOTER_MARK') && (paper.match(/DRAFT_FOOTER_MARK/g) ?? []).length >= 3);

console.log('[6] Paket tender — jumlah funnel = registry');
const registry = src('document-engine/registry.ts');
const allBlock = registry.slice(registry.indexOf('ALL: ['), registry.indexOf(']', registry.indexOf('ALL: [')));
const presetCount = (allBlock.match(/'[a-z-]+'/g) ?? []).length;
check('preset ALL registry berisi 19 dokumen', presetCount === 19, `count=${presetCount}`);
check('kartu funnel menyebut 19', funnel.includes('Paket 19 dokumen tender') && !funnel.includes('Paket 18 dokumen'));

console.log('[7] PDF draf — footer DRAF pada berkas nyata');
const pdfTitle = 'W2Regresi Draf';
await exportPaperPdf({
  title: pdfTitle,
  blocks: htmlToPaperBlocks('<h1>SURAT UJI</h1><p>Nomor: [ISI: nomor surat]</p>'),
  profile: emptyProfile({ name: 'PT Uji' }),
  draftMark: true,
});
const pdfPath = join(process.cwd(), `${pdfTitle}.pdf`);
check('berkas PDF terbentuk', existsSync(pdfPath));
if (existsSync(pdfPath)) {
  const raw = readFileSync(pdfPath, 'latin1');
  const words = [...raw.matchAll(/\((?:[^()\\]|\\.)*\)\s*Tj/g)].map((m) => m[0].slice(1, m[0].lastIndexOf(')')));
  const text = words.join(' ');
  check('footer memuat DRAF — belum disetujui', text.includes('DRAF') && text.includes('belum disetujui'), text.slice(-160));
  check('[ISI] tetap jujur di PDF', text.includes('[ISI: nomor surat]'));
  check('nomor halaman ada', text.includes('Halaman 1 dari 1'));
  unlinkSync(pdfPath);
}

console.log(`\nHasil: ${passed} lulus, ${failed} gagal${failures.length ? ' — ' + failures.join('; ') : ''}`);
if (failed > 0) process.exit(1);
