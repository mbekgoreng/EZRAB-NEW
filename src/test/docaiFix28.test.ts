/**
 * docaiFix28 — pin perbaikan cacat ekspor verifikasi live Push #28
 * (2026-12-04, Preview 1xdb6jy76 + inspeksi PDF induk).
 *
 * Bukti: PDF ekspor Surat Penawaran Pemerintah LKPP (proyek Premium
 * Demo, kop contoh 2 baris kontak):
 *  1. Garis ganda kop mencoret baris kontak kedua yang ter-wrap —
 *     posisi garis dihitung tetap (satu baris kontak diasumsikan).
 *  2. Badan surat jalur AI memuat seksi "Kop Perusahaan" (mengulang
 *     kop profil), tabel berjudul "Blok Identitas Surat", dan judul
 *     scaffolding "Isi Penawaran".
 *  3. Footer PDF menulis BAST/PRJ-2026-DEMO/001/XII/2026 padahal nomor
 *     suratnya SPH/PRJ-2026-DEMO/001/XII/2026 (field nomor basi dari
 *     template lain menang atas nomor dokumen itu sendiri).
 *  4. Manifes lampiran varian Swasta tampil tanpa penomoran (jalur AI
 *     menulis item sebagai bullet/paragraf polos).
 *
 * Jalankan dari root repo: npx --yes tsx src/test/docaiFix28.test.ts
 */
import { kopLayoutGeometry } from '../ai-tools/document-ai/paperExport';
import {
  cleanLetterScaffolding,
  normalizeManifestNumbering,
} from '../ai-tools/document-ai/contextAdapter';
import { resolveExportDocumentNumber } from '../ai-tools/document-ai/docNumbering';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(detail ? `${name} — ${detail}` : name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const ptToMm = (pt: number) => (pt * 25.4) / 72;

/* ------------- Cacat 1: geometri garis kop vs kontak ter-wrap ------------- */
console.log('== Cacat 1 — garis kop tidak menabrak kontak ter-wrap ==');
{
  // Kop contoh demo: nama 16pt, kontak 9pt ter-wrap 2 baris, tanpa logo.
  for (const layout of ['left', 'center', 'minimal'] as const) {
    const g2 = kopLayoutGeometry({
      layout,
      nameLines: 1,
      contactLines: 2,
      logoH: 0,
      nameSize: 16,
      kopMetaSize: 9,
    });
    const lastBaseline =
      g2.contactFirstBaselineOffset + (2 - 1) * g2.contactStepMm;
    check(
      `1 ${layout}: garis kop di bawah baseline kontak terakhir (jarak ≥ 2mm)`,
      g2.ruleOffsetMm - lastBaseline >= 2,
      `rule=${g2.ruleOffsetMm.toFixed(2)} lastBaseline=${lastBaseline.toFixed(2)}`,
    );
    // Satu baris kontak: geometri harus identik perilaku lama (tanpa regresi visual).
    const g1 = kopLayoutGeometry({
      layout,
      nameLines: 1,
      contactLines: 1,
      logoH: 0,
      nameSize: 16,
      kopMetaSize: 9,
    });
    const legacyAdvance =
      layout === 'left'
        ? ptToMm(16 + 9) + 4 + 2
        : layout === 'center'
          ? ptToMm(16) + 2 + ptToMm(9) + 1.5 + 1.5
          : ptToMm(16) + 2;
    check(
      `1 ${layout}: kop 1 baris kontak tidak berubah dari perilaku lama`,
      Math.abs(g1.advanceMm - legacyAdvance) < 0.01,
      `advance=${g1.advanceMm.toFixed(2)} legacy=${legacyAdvance.toFixed(2)}`,
    );
    const last1 = g1.contactFirstBaselineOffset;
    check(
      `1 ${layout}: kop 1 baris tetap bersih dari garis`,
      g1.ruleOffsetMm - last1 >= 2,
      `rule=${g1.ruleOffsetMm.toFixed(2)} baseline=${last1.toFixed(2)}`,
    );
  }
  // Nama perusahaan ter-wrap 2 baris juga tidak boleh ditabrak kontak/garis.
  const gName = kopLayoutGeometry({
    layout: 'left',
    nameLines: 2,
    contactLines: 1,
    logoH: 0,
    nameSize: 16,
    kopMetaSize: 9,
  });
  check(
    '1 left: nama 2 baris — kontak mulai di bawah baris nama terakhir',
    gName.contactFirstBaselineOffset >
      gName.nameFirstBaselineOffset + gName.nameStepMm,
    `contact=${gName.contactFirstBaselineOffset.toFixed(2)} name2=${(gName.nameFirstBaselineOffset + gName.nameStepMm).toFixed(2)}`,
  );
}

/* ------------- Cacat 2: seksi scaffolding badan surat ------------- */
console.log('== Cacat 2 — badan surat tanpa seksi kop & judul scaffolding ==');
{
  const aiHtml = [
    '<h1>SURAT PENAWARAN PEKERJAAN KONSTRUKSI</h1>',
    '<h2>Kop Perusahaan</h2>',
    '<p><strong>PT Contoh Konstruksi Nusantara</strong></p>',
    '<p>Jl. Contoh Raya No. 1, Jakarta Selatan 12110</p>',
    '<p>Telepon: (021) 555-0100 | Email: info@contohkonstruksi.example | Website: www.contohkonstruksi.example</p>',
    '<p><em>Data contoh demo — ganti dengan profil perusahaan Anda</em></p>',
    '<h2>Identitas Penawar</h2>',
    '<table><tbody><tr><td>Nama Badan Usaha</td><td>PT Contoh Konstruksi Nusantara</td></tr><tr><td>NIB</td><td>[ISI: Nomor Induk Berusaha]</td></tr></tbody></table>',
    '<h2>Blok Identitas Surat</h2>',
    '<table><tbody><tr><td>Nomor</td><td>SPH/PRJ-2026-DEMO/001/XII/2026</td></tr><tr><td>Lampiran</td><td>[ISI: jumlah lampiran]</td></tr><tr><td>Sifat</td><td>[ISI: sifat surat]</td></tr><tr><td>Perihal</td><td>Penawaran Pekerjaan Konstruksi Rumah Tinggal 2 Lantai</td></tr></tbody></table>',
    '<p>Jakarta Selatan, 4 Desember 2026</p>',
    '<p>Yth. Pokja Pemilihan/Pejabat Pengadaan</p>',
    '<p>di tempat</p>',
    '<p>Dengan hormat,</p>',
    '<h2>Isi Penawaran</h2>',
    '<p>Sehubungan dengan Dokumen Pemilihan, kami mengajukan penawaran.</p>',
  ].join('');
  const cleaned = cleanLetterScaffolding(aiHtml);
  check('2: seksi "Kop Perusahaan" hilang dari badan', !/Kop Perusahaan/i.test(cleaned));
  check(
    '2: alamat kop tidak diulang di badan',
    !cleaned.includes('Jl. Contoh Raya No. 1, Jakarta Selatan 12110</p>'),
  );
  check('2: judul "Blok Identitas Surat" hilang', !/Blok Identitas Surat/i.test(cleaned));
  check(
    '2: meta klasik Nomor tampil sebagai baris (bukan tabel berjudul)',
    cleaned.includes('Nomor: SPH/PRJ-2026-DEMO/001/XII/2026'),
  );
  check(
    '2: meta Lampiran/Sifat/Perihal terbawa tanpa kehilangan data',
    cleaned.includes('Lampiran: [ISI: jumlah lampiran]') &&
      cleaned.includes('Sifat: [ISI: sifat surat]') &&
      cleaned.includes('Perihal: Penawaran Pekerjaan Konstruksi Rumah Tinggal 2 Lantai'),
  );
  check('2: judul "Isi Penawaran" hilang', !/Isi Penawaran/i.test(cleaned));
  check(
    '2: isi surat sesudah judul scaffolding tetap ada',
    cleaned.includes('kami mengajukan penawaran'),
  );
  check(
    '2: tabel Identitas Penawar dipertahankan',
    cleaned.includes('Identitas Penawar') && cleaned.includes('[ISI: Nomor Induk Berusaha]'),
  );
  // HTML bersih (jalur template) tidak diubah maknanya.
  const cleanHtml =
    '<p>Nomor: 0xx/SPH/CONTOH/2026<br>Lampiran: 1 (satu) berkas<br>Sifat: Biasa<br>Perihal: Penawaran Pekerjaan (Contoh)</p><p>Dengan hormat,</p>';
  check(
    '2: HTML template yang sudah klasik tidak dirusak',
    cleanLetterScaffolding(cleanHtml) === cleanHtml,
  );
}

/* ------------- Cacat 3: nomor footer = nomor dokumen sendiri ------------- */
console.log('== Cacat 3 — footer memakai nomor dokumen itu sendiri ==');
{
  const docText =
    'SURAT PENAWARAN Blok Identitas Surat Nomor SPH/PRJ-2026-DEMO/001/XII/2026 Lampiran [ISI] ' +
    'Sehubungan dengan Dokumen Pemilihan Nomor [ISI: nomor dokumen pemilihan] untuk pekerjaan Rumah Tinggal.';
  check(
    '3: field basi BAST tidak menang atas nomor SPH dokumen sendiri',
    resolveExportDocumentNumber({
      fieldValue: 'BAST/PRJ-2026-DEMO/001/XII/2026',
      documentText: docText,
      templateId: 'surat-penawaran',
    }) === 'SPH/PRJ-2026-DEMO/001/XII/2026',
  );
  check(
    '3: field berkode sama dengan template dipakai',
    resolveExportDocumentNumber({
      fieldValue: 'SPH/PRJ-2026-DEMO/002/XII/2026',
      documentText: docText,
      templateId: 'surat-penawaran',
    }) === 'SPH/PRJ-2026-DEMO/002/XII/2026',
  );
  check(
    '3: tanpa field, nomor dibaca dari dokumen',
    resolveExportDocumentNumber({
      fieldValue: '',
      documentText: docText,
      templateId: 'surat-penawaran',
    }) === 'SPH/PRJ-2026-DEMO/001/XII/2026',
  );
  check(
    '3: nomor kustom pengguna (tanpa kode dikenal) dihormati',
    resolveExportDocumentNumber({
      fieldValue: '001/PNW/XII/2026',
      documentText: 'Surat tanpa nomor meta.',
      templateId: 'surat-penawaran',
    }) === '001/PNW/XII/2026',
  );
  check(
    '3: subjenis PHO berkode BAST sah untuk berita-acara',
    resolveExportDocumentNumber({
      fieldValue: 'BAST/PRJ-2026-DEMO/003/XII/2026',
      documentText: 'Berita Acara Serah Terima',
      templateId: 'berita-acara',
      subtypeId: 'pho',
    }) === 'BAST/PRJ-2026-DEMO/003/XII/2026',
  );
}

/* ------------- Cacat 4: manifes Swasta bernomor ------------- */
console.log('== Cacat 4 — manifes lampiran bernomor di kedua jalur ==');
{
  const swastaUl =
    '<p>Manifes lampiran:</p><ul><li>Rincian harga penawaran (RAB penawaran).</li><li>Jadwal pelaksanaan pekerjaan.</li><li>Dokumen kualifikasi perusahaan.</li><li>Surat pernyataan kesanggupan.</li></ul><p>Hormat kami,</p>';
  const fixedUl = normalizeManifestNumbering(swastaUl);
  check(
    '4: manifes <ul> menjadi <ol> bernomor',
    fixedUl.includes('<ol>') && !fixedUl.includes('<ul>') && fixedUl.includes('<li>Rincian harga penawaran'),
  );
  const swastaPlain =
    '<p>Manifes lampiran:</p><p>- Rincian harga penawaran (RAB penawaran).</p><p>- Jadwal pelaksanaan pekerjaan.</p><p>- Dokumen kualifikasi perusahaan.</p><p>- Surat pernyataan kesanggupan.</p><p>Hormat kami,</p>';
  const fixedPlain = normalizeManifestNumbering(swastaPlain);
  check(
    '4: manifes paragraf polos menjadi <ol> bernomor',
    fixedPlain.includes('<ol>') &&
      fixedPlain.includes('<li>Rincian harga penawaran') &&
      !fixedPlain.includes('- Rincian'),
  );
  const pemerintahOl =
    '<p>Manifes lampiran:</p><ol><li>Surat penawaran harga.</li><li>Dokumen kualifikasi.</li></ol>';
  check(
    '4: manifes Pemerintah yang sudah <ol> tidak berubah',
    normalizeManifestNumbering(pemerintahOl) === pemerintahOl,
  );
  const nonManifest =
    '<p>Keunggulan kami:</p><ul><li>Tim berpengalaman.</li><li>Harga kompetitif.</li></ul>';
  check(
    '4: daftar non-manifes tidak diubah',
    normalizeManifestNumbering(nonManifest) === nonManifest,
  );
}

console.log(`\ndocaiFix28: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('GAGAL:\n- ' + failures.join('\n- '));
  process.exit(1);
}
