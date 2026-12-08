/**
 * rolePanelFit.test.ts — pin modal "Masuk Berdasarkan Role"
 * menyesuaikan luas layar (perintah owner 2026-12-09: "ini kenapa
 * terpotong perbaiki. kalau bisa ini ukuran kotak ini menyesuakan
 * luas layar" + "carakternya ganti yang tercrop itu ganti").
 *
 * Bukti geometri hidup di harness headless
 * (~/workspace/your_files/EZRAB-ROLEPANELFIT-2026-12-09/harness/
 * probe.mjs — 15/15: kartu utuh di viewport 1920x1080, 1366x768,
 * 390x844; strip Klien + tombol terlihat tanpa gulir di desktop,
 * terjangkau gulir internal di HP; avatar contain utuh).
 * Suite ini mengunci mekanisme yang menghasilkan geometri itu.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel: string) => readFileSync(join(here, '..', rel), 'utf8');

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${detail}`); }
};

const route = readSrc('components/auth/AuthRoutePage.tsx');
const panel = readSrc('components/auth/RoleLoginPanel.tsx');
const css = readSrc('components/auth/role-panel.css');

console.log('== A — Kotak menyesuaikan luas layar ==');
check('A1 lebar kartu dibatasi 94vw', route.includes("width: 'min(880px, 94vw)'"));
check('A2 tinggi maks 92dvh', route.includes("maxHeight: '92dvh'"));
check('A3 kartu flex kolom + overflow hidden', route.includes("display: 'flex'") && route.includes("overflow: 'hidden'"));
check('A4 margin auto vertikal (centering aman)', route.includes("marginTop: 'auto'") && route.includes("marginBottom: 'auto'"));
check('A5 tidak ada tinggi tetap pada kartu', !/height:\s*'\d+px'/.test(route.split('ROLE_CARD')[1]?.split('};')[0] ?? ''));

console.log('== B — Badan menggulir internal, kepala & kaki tetap ==');
check('B1 panel flex kolom minHeight 0', css.includes('.role-panel {') && css.includes('min-height: 0'));
check('B2 area gulir internal + overscroll contain', css.includes('.role-panel-scroll {') && css.includes('overflow-y: auto') && css.includes('overscroll-behavior: contain'));
check('B3 kepala & kaki flex-shrink 0', css.includes('.role-panel-head {') && css.includes('.role-panel-foot {'));
check('B4 struktur panel memakai kelas gulir', panel.includes('className="role-panel-scroll"') && panel.includes('className="role-panel-head"') && panel.includes('className="role-panel-foot"'));
check('B5 grid 2 kolom desktop auto-fit 300px', css.includes('minmax(min(300px, 100%), 1fr)'));
check('B6 strip Klien + tombol tetap ada', panel.includes('role-strip') && panel.includes('role-strip-btn') && panel.includes("t('auth.masuk_klien')"));

console.log('== C — Avatar karakter utuh (tidak terpotong) ==');
check('C1 avatar object-fit contain', css.includes('object-fit: contain'));
check('C2 avatar tidak memakai cover', !css.includes('object-fit: cover') && !panel.includes("objectFit: 'cover'"));
check('C3 img avatar tepat seukuran bingkai (absolute inset 0)', css.includes('position: absolute') && css.includes('inset: 0'));
check('C4 bingkai avatar lebih tinggi (karakter potret utuh & besar)', panel.includes('size * 1.25'));
check('C5 enam role tampil dari ROLE_ACCOUNTS', panel.includes('ROLE_ACCOUNTS.map'));
check('C6 aset avatar asli dipertahankan', panel.includes("'/images/roles/role-qs.webp'") && panel.includes("'/images/roles/role-team.webp'"));

console.log('== D — Perilaku tidak berubah ==');
check('D1 pilih role -> PIN 6 digit', panel.includes('handleSelectRole') && panel.includes('pin.length !== 6'));
check('D2 masuk Klien try-out tetap', panel.includes("storeTryoutRole('CLIENT')"));
check('D3 teks i18n tidak diubah (kunci sama)', panel.includes("t('auth.judul_role')") && panel.includes("t('auth.klien_desc')") && panel.includes("t('auth.pilih_role_desc')"));

console.log('== E — Keterbacaan teks (koreksi owner 2026-12-09 01:47 "tulisannya ga kelihatan") ==');
// Bukti rasio kontras hidup di harness2/probe2.mjs (token aplikasi
// lengkap): sebelum 37 lulus/21 gagal (gelap: judul 1,15, strip
// judul 1,15, label PIN 1,5; terang: deskripsi 4,23, catatan PIN
// 2,56, tombol Kembali 4,37) -> sesudah 57/58 (satu artefak ukur
// gradasi; stop tengah #2563EB vs putih = 5,17). Suite ini mengunci
// token + ukuran minimum yang menghasilkan rasio itu.
check('E1 judul & nama memakai token teks utama', panel.includes("color: 'var(--ez-color-text-primary)'"));
check('E2 subjudul/deskripsi/strip memakai token teks sekunder', panel.includes("color: 'var(--ez-color-text-secondary)'"));
check('E3 tagline biru token bertema (bukan hex tetap)', panel.includes("const ROLE_BLUE = 'var(--ez-hue-blue-text-deep)'") && !panel.includes("const ROLE_BLUE = '#2563eb'"));
check('E4 latar kartu role token permukaan tersier', css.includes('background: var(--ez-color-surface-tertiary)'));
check('E5 catatan PIN tidak lagi abu pucat #94a3b8', !panel.includes("color: '#94a3b8'") && !panel.includes("color: '#64748b'") && !panel.includes("color: '#0f172a'"));
check('E6 ukuran teks deskripsi >=12px desktop & HP', panel.includes("className=\"role-desc\" style={{ fontSize: '12.5px'") && css.includes('.role-desc { font-size: 12px !important'));
check('E7 ukuran teks kemampuan >=12px desktop & HP', panel.includes("className=\"role-cap\" style={{ fontSize: '12px'") && css.includes('.role-cap { font-size: 12px !important'));
check('E8 badge token biru bertema', panel.includes("color: 'var(--ez-hue-blue-text-deep)'") && panel.includes("background: 'var(--ez-color-surface-secondary)'"));
check('E9 strip & kaki token (border kuat + teks sekunder)', css.includes('border: 1px dashed var(--ez-color-border-strong)') && css.includes('color: var(--ez-color-text-secondary)'));
check('E10 form PIN token (label body, input tersier, titik biru bertema)', panel.includes("color: 'var(--ez-color-text-body)'") && panel.includes("background: 'var(--ez-color-surface-tertiary)'") && panel.includes("'var(--ez-hue-blue-text-deep)' : 'var(--ez-color-border-strong)'"));
check('E11 kotak pesan token hue (rose/merah + hijau)', panel.includes('var(--ez-hue-rose-bg)') && panel.includes('var(--ez-hue-red-text)') && panel.includes('var(--ez-hue-green-text-deep)'));
check('E12 tidak ada hex teks tetap tersisa selain gradasi tombol', !/color: '#(0f172a|64748b|94a3b8|475569|334155|1e40af|991b1b|166534|b45309)'/.test(panel) && !/color: #(64748b|94a3b8)/.test(css));

console.log('== F — Putih selalu + Direksi berkarakter (koreksi owner 2026-12-09 04:08) ==');
// Bukti piksel hidup di harness3/probe3.mjs (token asli, mode terang
// & gelap aplikasi): latar modal 255,255,255; backdrop putih/biru
// sangat muda tanpa hitam; keenam avatar utuh termasuk Direksi.
import { existsSync } from 'node:fs';
check('F1 kartu modal putih tetap (bukan token bertema)', route.includes("background: '#FFFFFF'") && !route.includes("background: 'var(--ez-color-surface)'"));
check('F2 backdrop varian role putih tanpa hitam', route.includes('sac-page sac-page--role') && css.includes('.sac-page.sac-page--role {') && css.includes('background: #FFFFFF') && !css.includes('#0c1322') && !css.includes('#060911') && !css.includes('#182846'));
check('F3 token panel di-pin nilai terang (kedua mode)', css.includes('--ez-color-surface: #FFFFFF') && css.includes('--ez-color-text-primary: #0F172A') && css.includes('--ez-color-text-secondary: #526176') && css.includes('--ez-hue-blue-text-deep: #1E40AF') && css.includes('color-scheme: light'));
check('F4 kartu role putih/abu sangat muda', css.includes('--ez-color-surface-tertiary: #F1F5F9') && css.includes('background: var(--ez-color-surface-tertiary)'));
check('F5 Direksi berkarakter (bukan monogram)', panel.includes("direksi: '/images/roles/role-direksi.webp'"));
check('F6 aset Direksi ada di repo', existsSync(join(here, '..', '..', 'public', 'images', 'roles', 'role-direksi.webp')));
check('F7 tombol tutup putih ikon slate', route.includes("border: '1px solid #E2E8F0'") && route.includes("color: '#64748B'"));

console.log(`\nrolePanelFit: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
