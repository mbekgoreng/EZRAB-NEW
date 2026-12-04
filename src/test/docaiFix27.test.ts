/**
 * docaiFix27 — pin perbaikan cacat verifikasi live Push #27 (2026-12-04).
 *
 * Bukti live (Preview q8gy3gnna, proyek Premium Demo):
 *  1. Terbilang tidak terisi: draf Surat Penawaran (Pemerintah LKPP
 *     maupun Swasta) menampilkan "Rp1.089.879.733 (Grand Total RAB
 *     proyek) ([ISI: terbilang])" — angka dikenal, terbilang tetap
 *     placeholder. Perbaikan: terbilang mesin dari total kanonis yang
 *     sama terisi otomatis (jalur template + jalur AI deterministik);
 *     total tidak tersedia → placeholder tetap perilaku benar.
 *  2. Blok tanda tangan dobel: "(Nama terang)" muncul dua kali pada
 *     pratinjau/ekspor Surat Penawaran (TTD2 dipanggil dengan sel
 *     kanan '&nbsp;' menggambar sel penandatangan hantu).
 *  3. Varian Swasta tanpa manifes lampiran (varian Pemerintah memuatnya).
 *
 * Jalankan dari root repo: npx --yes tsx src/test/docaiFix27.test.ts
 */
import { TEMPLATE_META, applyUserDataToSampleHtml, resolveTemplate } from '../ai-tools/document-ai/docTemplates';
import { fillMachineTerbilang, type ContextField } from '../ai-tools/document-ai/contextAdapter';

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

const TERBILANG_GOLDEN =
  'satu miliar delapan puluh sembilan juta delapan ratus tujuh puluh sembilan ribu tujuh ratus tiga puluh tiga rupiah';
const RAB_CTX = {
  rabTotalFormatted: 'Rp1.089.879.733',
  rabBasisLabel: 'Grand Total RAB proyek',
  rabTerbilang: TERBILANG_GOLDEN,
};

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

/* ---------------- Cacat 1a: terbilang jalur template ---------------- */
console.log('== Cacat 1a — terbilang mesin jalur template (applyUserDataToSampleHtml) ==');
{
  const baseMeta = TEMPLATE_META['surat-penawaran'];
  for (const [label, subtypeId] of [
    ['dasar', undefined],
    ['pemerintah', 'pemerintah'],
    ['swasta', 'swasta'],
  ] as const) {
    const meta = resolveTemplate(baseMeta, subtypeId);
    const merged = applyUserDataToSampleHtml(meta.sampleHtml ?? '', meta, {}, RAB_CTX);
    check(
      `1a ${label}: angka kanonis terisi`,
      merged.html.includes('Rp1.089.879.733 (Grand Total RAB proyek)'),
    );
    check(
      `1a ${label}: terbilang mesin terisi (bukan [ISI: terbilang])`,
      merged.html.includes(TERBILANG_GOLDEN) && !merged.html.includes('[ISI: terbilang]'),
      merged.html.includes('[ISI: terbilang]') ? 'placeholder terbilang masih ada' : 'terbilang mesin tidak ditemukan',
    );
  }

  // Total dikenal tetapi terbilang konteks tidak diberikan → jujur tetap placeholder.
  const metaGov = resolveTemplate(baseMeta, 'pemerintah');
  const noTerb = applyUserDataToSampleHtml(metaGov.sampleHtml ?? '', metaGov, {}, {
    rabTotalFormatted: 'Rp1.089.879.733',
    rabBasisLabel: 'Grand Total RAB proyek',
  });
  check('1a tanpa rabTerbilang: placeholder tetap (tidak dikarang)', noTerb.html.includes('[ISI: terbilang]'));

  // Tanpa konteks sama sekali → placeholder tetap.
  const noCtx = applyUserDataToSampleHtml(metaGov.sampleHtml ?? '', metaGov, {});
  check('1a tanpa konteks: placeholder nilai + terbilang tetap', noCtx.html.includes('[ISI: nilai penawaran]') && noCtx.html.includes('[ISI: terbilang]'));

  // Nilai penawaran isian pengguna yang terparse → terbilang mesin dari angka itu.
  const userVal = applyUserDataToSampleHtml(metaGov.sampleHtml ?? '', metaGov, { nilaiPenawaran: 'Rp 250.000.000' });
  check(
    '1a nilai pengguna Rp 250.000.000: terbilang mesin terisi',
    userVal.html.includes('dua ratus lima puluh juta rupiah') && !userVal.html.includes('[ISI: terbilang]'),
  );

  // Nilai pengguna tak terparse sebagai angka utuh → placeholder tetap (tidak menebak).
  const vagueVal = applyUserDataToSampleHtml(metaGov.sampleHtml ?? '', metaGov, { nilaiPenawaran: '250 juta' });
  check('1a nilai pengguna "250 juta": placeholder tetap (tidak ditebak)', vagueVal.html.includes('[ISI: terbilang]'));
}

/* ---------------- Cacat 1b: terbilang jalur AI (deterministik) ---------------- */
console.log('== Cacat 1b — pengisian terbilang mesin sesudah keluaran AI ==');
{
  const fields: ContextField[] = [
    {
      fieldName: 'totalNilaiRab',
      value: 'Rp1.089.879.733',
      sourceType: 'rab',
      sourceId: 'fixture',
      retrievedAt: '2026-12-04T00:00:00.000Z',
      verificationStatus: 'verified',
    },
    {
      fieldName: 'terbilangTotalRab',
      value: TERBILANG_GOLDEN,
      sourceType: 'rab',
      sourceId: 'fixture',
      retrievedAt: '2026-12-04T00:00:00.000Z',
      verificationStatus: 'verified',
    },
  ];
  const draft = '<p>Total nilai penawaran kami sebesar <strong>Rp1.089.879.733</strong> (Grand Total RAB proyek) ([ISI: terbilang]), sudah termasuk PPN.</p>';
  const filled = fillMachineTerbilang(draft, fields);
  check('1b draf memuat angka kanonis: terbilang terisi mesin', filled.includes(TERBILANG_GOLDEN) && !filled.includes('[ISI: terbilang]'));

  const spaced = fillMachineTerbilang('<p>sebesar Rp 1.089.879.733 ([ISI: terbilang])</p>', fields);
  check('1b angka ber-spasi "Rp 1.089.879.733": tetap terisi', spaced.includes(TERBILANG_GOLDEN));

  const noFigure = fillMachineTerbilang('<p>sebesar [ISI: nilai penawaran] ([ISI: terbilang])</p>', fields);
  check('1b draf tanpa angka kanonis: placeholder tetap', noFigure.includes('[ISI: terbilang]'));

  const otherFigure = fillMachineTerbilang('<p>sebesar Rp500.000.000 ([ISI: terbilang])</p>', fields);
  check('1b draf memuat angka lain: placeholder tetap (angka≠huruf tidak dipaksakan)', otherFigure.includes('[ISI: terbilang]'));

  const missingFields: ContextField[] = [
    { ...fields[0] },
    { ...fields[1], value: '', verificationStatus: 'missing' },
  ];
  const missingOut = fillMachineTerbilang(draft, missingFields);
  check('1b terbilang konteks missing: placeholder tetap', missingOut.includes('[ISI: terbilang]'));

  const noPlaceholder = '<p>sebesar Rp1.089.879.733 (satu miliar rupiah)</p>';
  check('1b tanpa placeholder: tidak berubah', fillMachineTerbilang(noPlaceholder, fields) === noPlaceholder);
}

/* ---------------- Cacat 2: satu blok tanda tangan ---------------- */
console.log('== Cacat 2 — blok tanda tangan tidak dobel ==');
{
  const baseMeta = TEMPLATE_META['surat-penawaran'];
  for (const [label, subtypeId] of [
    ['dasar', undefined],
    ['pemerintah', 'pemerintah'],
    ['swasta', 'swasta'],
  ] as const) {
    const meta = resolveTemplate(baseMeta, subtypeId);
    check(
      `2 surat-penawaran ${label}: tepat satu "( Nama terang )"`,
      countOccurrences(meta.sampleHtml ?? '', '( Nama terang )') === 1,
      `ditemukan ${countOccurrences(meta.sampleHtml ?? '', '( Nama terang )')}`,
    );
  }

  // Surat satu penandatangan lain (suratSample) juga tepat satu.
  const undangan = TEMPLATE_META['surat-undangan'];
  check(
    '2 surat-undangan: tepat satu "( Nama terang )"',
    countOccurrences(undangan.sampleHtml ?? '', '( Nama terang )') === 1,
    `ditemukan ${countOccurrences(undangan.sampleHtml ?? '', '( Nama terang )')}`,
  );

  // Dokumen dua pihak tetap dua blok (tidak ikut terpangkas).
  const bapp = TEMPLATE_META['bapp'];
  check(
    '2 bapp (dua pihak): tetap dua "( Nama terang )"',
    countOccurrences(bapp.sampleHtml ?? '', '( Nama terang )') === 2,
    `ditemukan ${countOccurrences(bapp.sampleHtml ?? '', '( Nama terang )')}`,
  );
}

/* ---------------- Cacat 3: manifes lampiran varian Swasta ---------------- */
console.log('== Cacat 3 — manifes lampiran Surat Penawaran Swasta ==');
{
  const swasta = resolveTemplate(TEMPLATE_META['surat-penawaran'], 'swasta');
  const html = swasta.sampleHtml ?? '';
  check('3 swasta sampleHtml memuat "Manifes lampiran"', html.includes('Manifes lampiran'));
  check('3 swasta manifes memuat RAB/rincian harga', /RAB penawaran|rincian harga/i.test(html));
  check('3 swasta manifes memuat dokumen kualifikasi', /dokumen kualifikasi/i.test(html));
  check('3 swasta manifes memuat jadwal pelaksanaan', /jadwal pelaksanaan/i.test(html));
  check('3 swasta manifes memuat pernyataan kesanggupan', /pernyataan kesanggupan/i.test(html));
  check('3 swasta scaffold menyebut manifes lampiran', /manifes lampiran/i.test(swasta.scaffold));

  const pemerintah = resolveTemplate(TEMPLATE_META['surat-penawaran'], 'pemerintah');
  check('3 pemerintah manifes tetap ada (tidak regresi)', (pemerintah.sampleHtml ?? '').includes('Manifes lampiran'));
}

console.log(`\ndocaiFix27: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log('FAILURES:', failures.slice(0, 12));
  process.exit(1);
}
