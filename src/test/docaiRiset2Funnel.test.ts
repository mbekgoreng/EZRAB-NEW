/**
 * DOCAI RISET-2 — Funnel, Konteks & Wiring UI (Pekerja A3, 2026-12-04).
 *
 * Membuktikan perluasan funnel "Mau bikin apa?" untuk template RISET-2:
 * kategori Pembayaran memuat paket termin, Berita Acara memuat PHO/FHO/
 * BAPP, Penawaran memuat SPK & Kontrak, dan contextAdapter menghasilkan
 * terbilang mesin yang cocok dengan totalNilaiRab (missing bila RAB
 * kosong — tidak pernah dikarang).
 *
 * Plain-tsx (pola docaiFunnel.test.ts, check()) — BUKAN vitest.
 * Jalankan: npx --yes tsx src/test/docaiRiset2Funnel.test.ts
 */

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Mock localStorage untuk node (companyProfile/store aman diimpor).
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, v); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};

import { FUNNEL_CATEGORIES, allFunnelChoices, funnelChoicesFor } from '../ai-tools/document-ai/funnel';
import { collectProjectContext } from '../ai-tools/document-ai/contextAdapter';
import { TEMPLATE_META } from '../ai-tools/document-ai/docTemplates';
import type { Project } from '../types';

console.log('\n[1] Kategori funnel RISET-2:');
check(
  'kategori Pembayaran ada pada langkah 1',
  FUNNEL_CATEGORIES.some((c) => c.id === 'pembayaran' && c.label === 'Pembayaran dan Termin'),
);

console.log('\n[2] Pilihan per kategori:');
const pembayaran = funnelChoicesFor('pembayaran');
const pembayaranKeys = pembayaran.map((c) => c.key);
check('Pembayaran: memuat invoice-termin', pembayaranKeys.includes('invoice-termin'), pembayaranKeys.join(','));
check('Pembayaran: memuat kuitansi', pembayaranKeys.includes('kuitansi'), pembayaranKeys.join(','));
check('Pembayaran: memuat permohonan-pembayaran & bapp', pembayaranKeys.includes('permohonan-pembayaran') && pembayaranKeys.includes('bapp'));

const ba = funnelChoicesFor('berita-acara');
const baKeys = ba.map((c) => c.key);
check('Berita Acara: memuat subjenis pho', baKeys.includes('berita-acara:pho'), baKeys.join(','));
check('Berita Acara: memuat subjenis fho', baKeys.includes('berita-acara:fho'), baKeys.join(','));
check('Berita Acara: memuat bapp', baKeys.includes('bapp'), baKeys.join(','));
check('Berita Acara: memuat mc-0 & mc-100', baKeys.includes('mc-0') && baKeys.includes('mc-100'));
check('Berita Acara: subjenis lama tetap ada (pemeriksaan/opname/kesepakatan/tambah-kurang/serah-terima)',
  ['berita-acara:pemeriksaan', 'berita-acara:opname', 'berita-acara:kesepakatan', 'berita-acara:tambah-kurang', 'berita-acara:serah-terima']
    .every((k) => baKeys.includes(k)));

const penawaran = funnelChoicesFor('penawaran-tender');
const penawaranKeys = penawaran.map((c) => c.key);
check('Penawaran: memuat spk', penawaranKeys.includes('spk'), penawaranKeys.join(','));
check('Penawaran: memuat kontrak', penawaranKeys.includes('kontrak'), penawaranKeys.join(','));
check('Penawaran: memuat pakta-integritas & pernyataan-kesanggupan',
  penawaranKeys.includes('pakta-integritas') && penawaranKeys.includes('pernyataan-kesanggupan'));
check('Penawaran: surat penawaran dua mode (pemerintah/swasta)',
  penawaranKeys.includes('surat-penawaran:pemerintah') && penawaranKeys.includes('surat-penawaran:swasta'),
  penawaranKeys.join(','));

const suratAdm = funnelChoicesFor('surat-administrasi');
const suratAdmKeys = suratAdm.map((c) => c.key);
check('Surat dan Administrasi: memuat surat-kuasa/spmk/addendum/somasi',
  ['surat-kuasa', 'spmk', 'addendum', 'somasi'].every((k) => suratAdmKeys.includes(k)), suratAdmKeys.join(','));

const laporan = funnelChoicesFor('laporan');
const laporanKeys = laporan.map((c) => c.key);
check('Laporan: memuat notulen subjenis pcm', laporanKeys.includes('notulen:pcm'), laporanKeys.join(','));
check('Laporan: laporan-harian/mingguan/k3 tetap ada',
  ['laporan-harian', 'laporan-mingguan', 'laporan-k3'].every((k) => laporanKeys.includes(k)));

console.log('\n[3] Integritas pilihan funnel:');
const all = allFunnelChoices();
check('semua kunci pilihan unik (dedupe antar-kategori)', new Set(all.map((c) => c.key)).size === all.length);
check('semua pilihan resolve ke template/subjenis katalog', all.every((c) => {
  const meta = TEMPLATE_META[c.templateId];
  if (!meta) return false;
  return !c.subtypeId || (meta.subtypes ?? []).some((s) => s.id === c.subtypeId);
}));

console.log('\n[4] Konteks: terbilang mesin + kode proyek + rujukan pendahulu:');
const rabProject = {
  id: 'proj-riset2',
  projectNumber: 'PRJ-2026-001',
  name: 'Proyek Uji RISET-2',
  status: 'active',
  sections: [],
  costSummary: { grandTotal: 126271601 },
  createdAt: '2026-01-01',
} as unknown as Project;
const fields = collectProjectContext(rabProject, null, { sources: { project: true, company: false } });
const get = (name: string) => fields.find((f) => f.fieldName === name);

check('totalNilaiRab fixture = Rp126.271.601', get('totalNilaiRab')?.value === 'Rp126.271.601', get('totalNilaiRab')?.value);
check(
  'terbilangTotalRab cocok dengan totalNilaiRab (huruf kecil + rupiah)',
  get('terbilangTotalRab')?.value ===
    'seratus dua puluh enam juta dua ratus tujuh puluh satu ribu enam ratus satu rupiah',
  get('terbilangTotalRab')?.value,
);
check('terbilangTotalRab terverifikasi + sumber rab',
  get('terbilangTotalRab')?.verificationStatus === 'verified' && get('terbilangTotalRab')?.sourceType === 'rab');
check('kodeProyek dari nomor proyek nyata', get('kodeProyek')?.value === 'PRJ-2026-001' && get('kodeProyek')?.verificationStatus === 'verified');
check('nomorKontrakProyek missing bila tidak ada di data proyek (tidak dikarang)',
  get('nomorKontrakProyek')?.verificationStatus === 'missing' && get('nomorKontrakProyek')?.value === '');
check('nomorSpmkProyek missing bila tidak ada di data proyek',
  get('nomorSpmkProyek')?.verificationStatus === 'missing');

const noRabProject = {
  id: 'proj-tanpa-rab',
  name: 'Proyek Tanpa RAB',
  status: 'active',
  sections: [],
  costSummary: { grandTotal: 0 },
  createdAt: '2026-01-01',
} as unknown as Project;
const noRabFields = collectProjectContext(noRabProject, null, { sources: { project: true, company: false } });
const getNoRab = (name: string) => noRabFields.find((f) => f.fieldName === name);
check('RAB kosong: totalNilaiRab missing', getNoRab('totalNilaiRab')?.verificationStatus === 'missing');
check('RAB kosong: terbilangTotalRab missing (tidak dikarang)',
  getNoRab('terbilangTotalRab')?.verificationStatus === 'missing' && getNoRab('terbilangTotalRab')?.value === '');
check('kodeProyek jatuh ke id proyek nyata bila nomor proyek kosong',
  getNoRab('kodeProyek')?.value === 'proj-tanpa-rab' && getNoRab('kodeProyek')?.verificationStatus === 'verified');

const kontrakProject = {
  id: 'proj-kontrak',
  name: 'Proyek Berkontrak',
  status: 'active',
  sections: [],
  costSummary: { grandTotal: 0 },
  createdAt: '2026-01-01',
  parameters: { nomorKontrak: 'KTR-001/2026', nomorSpmk: 'SPMK-001/2026' },
} as unknown as Project;
const kontrakFields = collectProjectContext(kontrakProject, null, { sources: { project: true, company: false } });
const getK = (name: string) => kontrakFields.find((f) => f.fieldName === name);
check('nomorKontrakProyek terbaca bila benar-benar ada di data proyek',
  getK('nomorKontrakProyek')?.value === 'KTR-001/2026' && getK('nomorKontrakProyek')?.verificationStatus === 'verified');
check('nomorSpmkProyek terbaca bila benar-benar ada di data proyek',
  getK('nomorSpmkProyek')?.value === 'SPMK-001/2026' && getK('nomorSpmkProyek')?.verificationStatus === 'verified');

console.log(`\n=== docaiRiset2Funnel: ${passed} lulus, ${failed} gagal ===`);
if (failed > 0) {
  console.log('GAGAL:', failures.join(' | '));
  process.exit(1);
}
