/**
 * docaiDemoKopSeed — profil perusahaan contoh mode demo (2026-12-04).
 *
 * Bukti live (verifikasi Push #27, Preview q8gy3gnna): seluruh dokumen
 * demo diekspor TANPA kop karena profil perusahaan demo kosong, sehingga
 * tipografi kop standar (16pt kapital, garis ganda) tidak pernah terlihat
 * di showcase. Perbaikan: mode akses terbuka (open/failsafe-demo) menyemai
 * SEKALI profil contoh berlabel jujur ("PT Contoh ...") bila belum ada
 * profil apa pun. Mode real-login tidak pernah disemai; profil pengguna
 * tidak pernah ditimpa; profil contoh yang dihapus tidak bangkit lagi.
 *
 * Jalankan dari root repo: npx --yes tsx src/test/docaiDemoKopSeed.test.ts
 * Catatan: penyimpanan companyProfile di Node memakai fallback memori
 * per-proses — urutan skenario di bawah disusun untuk satu proses segar.
 */
import {
  DEMO_EXAMPLE_PROFILE_ID,
  deleteProfile,
  emptyProfile,
  ensureDemoExampleProfile,
  getDefaultProfile,
  kopHtml,
  listProfiles,
  saveProfile,
} from '../ai-tools/document-ai/companyProfile';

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

console.log('docaiDemoKopSeed');

/* 1. Mode login asli: tidak pernah disemai. */
check('real-login: tidak menyemai', ensureDemoExampleProfile('real-login') === false);
check('real-login: daftar profil tetap kosong', listProfiles().length === 0);

/* 2. Mode demo, belum ada profil: semai profil contoh sekali. */
check('failsafe-demo: menyemai profil contoh', ensureDemoExampleProfile('failsafe-demo') === true);
const seeded = listProfiles();
check('tepat satu profil tersemai', seeded.length === 1, `jumlah=${seeded.length}`);
check('id profil contoh stabil', seeded[0]?.id === DEMO_EXAMPLE_PROFILE_ID);
check('nama menyatakan contoh secara jujur', (seeded[0]?.name ?? '').includes('Contoh'), seeded[0]?.name);
check('profil contoh menjadi default', getDefaultProfile()?.id === DEMO_EXAMPLE_PROFILE_ID);

/* 3. Kop profil contoh benar-benar tampil (bukan string kosong). */
const kop = kopHtml(getDefaultProfile());
check('kopHtml profil contoh tidak kosong', kop.length > 0);
check('kop memuat nama perusahaan contoh', kop.includes('PT Contoh Konstruksi Nusantara'));
check('kop memuat garis kop (docai-kop-rule)', kop.includes('docai-kop-rule'));
check('kop memuat baris kontak', kop.includes('docai-kop-contact'));

/* 4. Semai kedua tidak menggandakan. */
check('semai ulang: tidak terjadi', ensureDemoExampleProfile('failsafe-demo') === false);
check('tetap tepat satu profil', listProfiles().length === 1);

/* 5. Dihapus pengguna: tidak bangkit lagi. */
deleteProfile(DEMO_EXAMPLE_PROFILE_ID);
check('sesudah hapus: daftar kosong', listProfiles().length === 0);
check('sesudah hapus: tidak disemai ulang', ensureDemoExampleProfile('failsafe-demo') === false);
check('sesudah hapus: tetap kosong', listProfiles().length === 0);

/* 6. Profil pengguna sendiri: tidak ditimpa, tetap default. */
const mine = saveProfile({ ...emptyProfile(), name: 'PT Karya Sendiri', isDefault: true });
check('profil pengguna tersimpan', mine.length === 1 && mine[0].name === 'PT Karya Sendiri');
check('profil pengguna: semai tidak menimpa', ensureDemoExampleProfile('open') === false);
check('profil pengguna tetap satu-satunya', listProfiles().length === 1);
check('profil pengguna tetap default', getDefaultProfile()?.name === 'PT Karya Sendiri');

console.log(`\ndocaiDemoKopSeed: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('GAGAL:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
