/**
 * Tes regresi validator formal (RISET-2 §2/§6 + parsial-3 §G).
 * Dijalankan via tsx (pola tes rumah repo) — BUKAN vitest-native.
 */
import { validateFormalText, normalizeFormalText } from '../ai-tools/document-ai/formalValidator';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}`);
  }
}
const hasErr = (t: string, frag: string) =>
  validateFormalText(t).errors.some((e) => e.includes(frag));
const hasWarn = (t: string, frag: string) =>
  validateFormalText(t).warnings.some((w) => w.includes(frag));

console.log('== (a) tolak keras: sapaan & penutup ==');
check('A1 Kepada Yth. error', hasErr('Kepada Yth. Bapak Direktur', 'Kepada Yth.'));
check('A2 normalize Kepada Yth. → Yth.', normalizeFormalText('Kepada Yth. Bapak Direktur') === 'Yth. Bapak Direktur');
check('A3 Yth, tanpa titik error', hasErr('Yth, Bapak Direktur', 'Yth,'));
check('A4 atas perhatiannya error', hasErr('Atas perhatiannya kami ucapkan terima kasih.', 'atas perhatiannya'));
check('A5 normalize atas perhatiannya kanonis', normalizeFormalText('Atas perhatiannya kami ucapkan terima kasih.').includes('Atas perhatian dan kerja sama yang baik'));
check('A6 Demikian harap maklum error', hasErr('Demikian harap maklum.', 'harap maklum'));
check('A7 normalize harap maklum kanonis', normalizeFormalText('Demikian harap maklum.') === 'Demikian surat ini kami sampaikan.');
check('A8 diucapkan terima kasih error', hasErr('Demikian, diucapkan terima kasih.', 'diucapkan terima kasih'));

console.log('== (b) tolak keras: label, singkatan, alamat ==');
check('B1 No. label error', hasErr('No. : 001/SPH/XII/2026', 'Nomor:'));
check('B2 No: label error', hasErr('No: 001/SPH/XII/2026', 'Nomor:'));
check('B3 normalize No. → Nomor:', normalizeFormalText('No. : 001/SPH/XII/2026') === 'Nomor: 001/SPH/XII/2026');
check('B4 PT. error', hasErr('PT. Karya Bangun Sejahtera', 'PT'));
check('B5 normalize PT. → PT', normalizeFormalText('PT. Karya Bangun Sejahtera') === 'PT Karya Bangun Sejahtera');
check('B6 Di Tempat error', hasErr('Yth. Kepala Dinas\ndi kantor\nDi Tempat', 'di Tempat'));
check('B7 normalize Di Tempat', normalizeFormalText('Yth. Kepala Dinas\nDi Tempat').includes('\ndi Tempat'));
check('B8 Lampiran: - error', hasErr('Lampiran: -\nPerihal: Penawaran', 'Lampiran'));
check('B9 Perihal titik akhir error', hasErr('Perihal: Penawaran Harga.\nDengan hormat,', 'Perihal'));
check('B10 normalize Perihal tanpa titik', normalizeFormalText('Perihal: Penawaran Harga.\nDengan hormat,').includes('Perihal: Penawaran Harga\n'));
check('B11 Dengan Hormat, error', hasErr('Dengan Hormat,\nKami sampaikan.', 'Dengan hormat,'));
check('B12 normalize salam', normalizeFormalText('Dengan Hormat,\nKami sampaikan.').startsWith('Dengan hormat,'));

console.log('== (c) kata baku ==');
check('C1 pondasi error', hasErr('Pekerjaan pondasi selesai.', 'fondasi'));
check('C2 milyar error', hasErr('Nilai Rp2 milyar.', 'miliar'));
check('C3 kwitansi error', hasErr('Lampiran kwitansi pembayaran.', 'kuitansi'));
check('C4 kerjasama error', hasErr('Kerjasama kedua pihak.', 'Kerja sama'));
check('C5 anda error', hasErr('Surat ini untuk anda.', 'Anda'));
check('C6 normalize kata baku + kapital awal', normalizeFormalText('Pondasi dan kerjasama selesai.') === 'Fondasi dan kerja sama selesai.');
check('C7 normalize anda → Anda', normalizeFormalText('Surat ini untuk anda.') === 'Surat ini untuk Anda.');

console.log('== (d) angka, tanggal, terbilang ==');
check('D1 tanggal numerik / error', hasErr('Surat tanggal 04/12/2026.', 'ambigu'));
check('D2 tanggal numerik - error', hasErr('Surat tanggal 04-12-2026.', 'ambigu'));
check('D3 tanggal akta dalam kurung sah', !hasErr('tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026)', 'ambigu'));
check('D4 format Inggris error', hasErr('Nilai 1,500,000.00.', 'Inggris'));
check('D5 Rp…,- error', hasErr('Sebesar Rp1.500.000,-.', 'Rp'));
check('D6 normalize Rp…,-', normalizeFormalText('Sebesar Rp1.500.000,-.') === 'Sebesar Rp1.500.000.');
check('D7 Rp spasi error', hasErr('Sebesar Rp 600.000.', 'tanpa spasi'));
check('D8 terbilang cocok lolos', !hasErr('Sebesar Rp600.000.000,00 (enam ratus juta rupiah).', 'tidak sama'));
check('D9 terbilang konflik error', hasErr('Sebesar Rp600.000.000,00 (lima ratus juta rupiah).', 'tidak sama'));
check('D10 sejuta error', hasErr('Sebesar Rp1.000.000 (sejuta rupiah).', 'sejuta'));
check('D11 normalize regenerasi terbilang', normalizeFormalText('Sebesar Rp600.000.000,00 (lima ratus juta rupiah).').includes('(enam ratus juta rupiah)'));
check('D12 jangka waktu cocok lolos', !hasErr('Selama 14 (empat belas) hari kalender.', 'tidak sama'));
check('D13 jangka waktu konflik error', hasErr('Selama 14 (lima belas) hari kalender.', 'tidak sama'));
check('D14 tahun 2.026 error', hasErr('Pada tahun 2.026 ini.', '2.026'));

console.log('== (e) pleonasme & konsistensi ==');
check('E1 agar supaya error', hasErr('Agar supaya pekerjaan selesai.', 'agar supaya'));
check('E2 pihak campur error', hasErr('PIHAK PERTAMA dan PIHAK KESATU sepakat.', 'tercampur'));
check('E3 mohon 3x peringatan', hasWarn('Mohon mohon mohon diperhatikan.', 'mohon'));
check('E4 saya+kami peringatan', hasWarn('Saya menyampaikan bahwa kami sepakat.', 'tercampur'));
const longSentence = `Kami menyampaikan bahwa ${'pekerjaan '.repeat(45)}telah selesai.`;
check('E5 kalimat >40 kata peringatan', hasWarn(longSentence, '40 kata'));

console.log('== (f) HTML: simpul teks saja & identitas ==');
{
  const html = '<p class="survey">Pekerjaan <strong>pondasi</strong> selesai.</p>';
  const out = normalizeFormalText(html);
  check('F1 atribut tidak disentuh', out.includes('class="survey"'));
  check('F2 teks dinormalisasi', out.includes('<strong>fondasi</strong>'));
  const clean = '<p>Dengan hormat,</p><p>Pekerjaan fondasi selesai.</p>';
  check('F3 identitas bila tak berubah', normalizeFormalText(clean) === clean);
  check('F4 validasi HTML membaca teks', hasErr('<p>Kepada Yth. Bapak Direktur</p>', 'Kepada Yth.'));
}

console.log('== (g) surat bersih lolos ==');
{
  const cleanLetter = [
    'Nomor: 001/SPH/PRJ-001/XII/2026',
    'Lampiran: 1 (satu) berkas',
    'Perihal: Penawaran Harga Pekerjaan',
    'Yth. Kepala Dinas Pekerjaan Umum',
    'di Tempat',
    'Dengan hormat,',
    'Berdasarkan undangan nomor 12/UND/XI/2026, kami menyampaikan penawaran sebesar Rp600.000.000,00 (enam ratus juta rupiah) selama 14 (empat belas) hari kalender.',
    'Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.',
    'Hormat kami,',
  ].join('\n');
  const res = validateFormalText(cleanLetter);
  check('G1 surat bersih 0 error', res.errors.length === 0);
  if (res.errors.length > 0) console.log('    errors:', res.errors);
}

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
