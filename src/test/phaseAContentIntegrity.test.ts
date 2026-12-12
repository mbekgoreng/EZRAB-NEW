// Suite: regresi perbaikan audit landing+auth 2026-10-29 (semua temuan
// P2+P3 + batch maskot). Gaya harness sama seperti suite src/test lainnya
// (plain-tsx, tanpa vitest). Aplikasi React penuh tidak dapat di-mount
// headless di sandbox ini, jadi asersi bersifat source-level terhadap
// file yang dirender + keberadaan/ukuran aset publik — dilengkapi gate
// tsc dan suite loginUiDemo/authHardeningR1R2 untuk perilaku.
//
// Jalankan dari root repo:
//   npx --yes esbuild src/test/phaseAContentIntegrity.test.ts --bundle --platform=node --format=cjs --outfile=/tmp/phase-a.cjs && node /tmp/phase-a.cjs
import { existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

console.log('=== LAND-01: ExactPricing DIHAPUS (keputusan owner 2026-11-24) ===');
// ExactPricing dihapus: komponen mati tanpa importer yang membawa klaim
// promo tak terverifikasi (harga coret Rp 125.000/Rp 180.000). Cek-cek
// LAND-01 lama yang membaca berkas itu diganti pin penghapusan ini.
check('ExactPricing.tsx terhapus (klaim promo tak terverifikasi ikut hilang)', !existsSync(join(root, 'src/components/landing/exact/ExactPricing.tsx')));
const pricingCss = read('src/styles/exact-landing.css');
check('CSS catatan tahap (.ez-pricing-stage-note) ada', pricingCss.includes('.ez-pricing-stage-note'));

console.log('=== LAND-02: klaim tak berdasar hilang, showcase berlabel ===');
const drawings = read('src/components/landing/exact/DrawingsToDecisionsSection.tsx');
check("'DECISION ACCURACY 99.8%' hilang", !drawings.includes('99.8%'));
const hero = read('src/components/landing/cinematic/CinematicHero.tsx');
check("hero tidak lagi menjanjikan 'RAB siap tender'", !hero.includes('RAB siap tender'));
// RE-PIN nightly 2026-12-02: copy hero kini hidup di kamus i18n
// (landing.hero_sub), bukan literal di komponen. Klaim terverifikasi
// tetap berdasar data ("membaca gambar kerja, menjawab dari data
// proyek Anda") dan tanpa janji tender. KEPUTUSAN OWNER 2026-12-02:
// klaim kecepatan "dipadatkan jadi hitungan menit" DILUNAKKAN — draf
// memang cepat, tetapi memeriksa & mengunci angka bukan pekerjaan
// "menit". Pin di bawah mengunci kalimat lunak baru + melarang klaim
// menit kembali dalam bahasa apa pun.
const dict = read('src/i18n/dictionaries.ts');
check('hero_sub berdasar data (gambar kerja + data proyek), tanpa janji tender',
  dict.includes('membaca gambar kerja, menjawab dari data proyek Anda') && !dict.includes('siap tender'));
check('hero_sub ter-pin persis (perubahan copy memaksa tinjauan owner)',
  dict.includes("hero_sub: 'EZRAB sekarang bertumpu pada AI: membaca gambar kerja, menjawab dari data proyek Anda, dan menyusun dokumen — draf RAB tersusun jauh lebih cepat, siap Anda periksa dan kunci.'"));
check('klaim menit tidak kembali di hero_sub bahasa mana pun',
  !dict.includes('hitungan menit') && !dict.includes('compressed into minutes') && !dict.includes('beberapa minit sahaja') && !dict.includes('几分钟内完成'));
const showcase = read('src/components/landing/exact/ExactStackedShowcase.tsx');
check('showcase berlabel ilustrasi antarmuka', showcase.includes('Ilustrasi antarmuka'));

console.log('=== AUTH-02: pesan demo-only eksplisit di kartu ===');
const card = read('src/components/auth/SlidingAuthCard.tsx');
// Pin diperbarui 2026-12-07: sistem akun siap & diuji bertahap (Fase 0), frasa
// jujur di mode demoOnly kini "sedang tidak tersedia", bukan "belum dibuka".
// RE-PIN i18n 2026-12-12: copy kartu kini lewat kunci authx_* — kabel
// kunci di komponen + nilai id persis di kamus (pola sama seperti
// re-pin nightly 2026-12-02 di atas).
check('subjudul daftar menyebut pendaftaran email sedang tidak tersedia',
  card.includes("t('landing.authx_subtitle_demo_signup')") &&
  dict.includes("authx_subtitle_demo_signup: 'Pendaftaran email sedang tidak tersedia — EZRAB masih tahap pengujian. Coba lewat peran demo.'"));
check('catatan formulir nonaktif selama demo tampil',
  card.includes("t('landing.authx_demo_banner')") &&
  dict.includes("authx_demo_banner: 'Formulir email nonaktif selama tahap pengujian — gunakan tombol peran demo di bawah untuk masuk.'"));
check('submit ter-guard demoOnly', card.includes("if (demoOnly) {"));
// AUTHOTP 2026-12-08: kolom Nama/Konfirmasi kini tetap terpasang
// (animasi mengembang mode) dengan disabled={demoOnly || !isSignUp}
// — lebih ketat dari disabled={demoOnly} lama (juga nonaktif saat
// mode Masuk). Pin menerima bentuk baru itu.
check('input dinonaktifkan saat demoOnly', card.includes('disabled={demoOnly || !isSignUp}'));

console.log('=== AUTH-06/AUTH-05/AUTH-09/AUTH-10/A11Y-01/PERF-01 di kartu & route ===');
check('kartu punya callback onModeChange', card.includes('onModeChange'));
check('mode tersinkron dari initialTab', card.includes('setIsSignUp(initialTab === \'daftar\');'));
check('validasi format email per-field',
  card.includes("t('landing.authx_email_invalid')") &&
  dict.includes("authx_email_invalid: 'Format email tidak valid.'"));
check('pesan gabungan lama hilang', !card.includes('Isi email valid dan kata sandi min. 6 karakter.'));
check('error provider dipetakan terklasifikasi (AUTHFIX2: authErrorInfoOf)', card.includes('authErrorInfoOf(r.error)'));
check('daftar sadar konfirmasi email (r.session)', card.includes('if (r.session) {'));
check('tombol mata punya aria-pressed', card.includes('aria-pressed={showPassword}'));
check('tracker kursor menghormati reduced-motion', card.includes("matchMedia('(prefers-reduced-motion: reduce)').matches) return;"));
check('scene maskot dimuat lazy', card.includes('React.lazy('));
const routePage = read('src/components/auth/AuthRoutePage.tsx');
check('route page menavigasikan URL saat mode ditukar', routePage.includes('onModeChange={(tab) => {'));
const app = read('src/App.tsx');
check('AUTH-05: App memvalidasi returnTo (/app saja)', app.includes('isSafeInternalReturnTo(returnTo) && isAppPath(returnTo)'));
check('AUTH-03: AboutPage CTA lewat handleOpenAuth', app.includes("onOpenWorkspace={() => handleOpenAuth('daftar')}"));
check('AUTH-07: AuthModal tidak lagi diimpor/di-mount', !app.includes("from './components/auth/AuthModal'") && !app.includes('<AuthModal'));
check('file AuthModal.tsx sudah dihapus', !existsSync(join(root, 'src/components/auth/AuthModal.tsx')));

console.log('=== AUTH-08: satu sumber kebenaran konfigurasi Supabase ===');
const libSupabase = read('src/lib/supabase.ts');
check('lib/supabase mendelegasikan ke isSupabaseReadyForAuth', libSupabase.includes('isSupabaseReadyForAuth(readAuthEnv())'));
const servicesClient = read('src/services/supabaseClient.ts');
check('services/supabaseClient mendelegasikan ke cek yang sama', servicesClient.includes('return isSupabaseReadyForAuth();'));
const rolePanel = read('src/components/auth/RoleLoginPanel.tsx');
check('RoleLoginPanel memakai cek ketat tunggal', rolePanel.includes('isSupabaseReadyForAuth() && !forceDemoRoles'));
check(
  'RoleLoginPanel: hooks sebelum return kondisional (AUTH-07)',
  rolePanel.indexOf('useState<RoleId | null>') < rolePanel.indexOf('if (isSupabaseReadyForAuth()'),
);

console.log('=== NAV-01 / LAND-03 / GATE-01 ===');
const navbar = read('src/components/landing/exact/ExactNavbar.tsx');
check("label menyesatkan 'Masuk ke Workspace' hilang", !navbar.includes('Masuk ke Workspace'));
// RE-PIN nightly 2026-12-02: label kini via i18n nav_coba_gratis.
check('menu mobile punya entri Coba Gratis', navbar.includes("onOpenAuth('daftar')") && navbar.includes("t('landing.nav_coba_gratis')") && read('src/i18n/dictionaries.ts').includes("nav_coba_gratis: 'Coba Gratis'"));
check('navbar gelap sejak load di halaman berlatar terang (/harga)', navbar.includes("'/harga'") && navbar.includes('isLightTopPage') && navbar.includes('window.scrollY > 30 || isLightTopPage(window.location.pathname)'));
const infoPages = read('src/components/public/PublicInfoPages.tsx');
check("judul lama 'Masuk/Daftar belum dibuka' hilang", !infoPages.includes("'Masuk belum dibuka'") && !infoPages.includes("'Daftar belum dibuka'") && !app.includes('belum dibuka — EZRAB'));
check('AuthNoticePage tanpa janji peran demo (Opsi A 2026-11-24)', !infoPages.includes('peran demo'));
// RE-PIN nightly 2026-12-02: copy AuthNotice kini via i18n
// (info_open_app + auth_notice_p1_suffix; jalur /daftar vs /masuk via
// isSignup). Maksud cek sama: jalur Buka Aplikasi -> kode akses
// dijelaskan, dan rute disebut sesuai tab (bukan hardcode /masuk).
check('AuthNoticePage menjelaskan jalur Buka Aplikasi -> kode akses',
  infoPages.includes("t('landing.info_open_app')") && infoPages.includes("t('landing.auth_notice_p1_suffix')") &&
  read('src/i18n/dictionaries.ts').includes("info_open_app: 'Buka Aplikasi'") &&
  read('src/i18n/dictionaries.ts').includes('lalu masukkan kode akses'));
check('AuthNoticePage /daftar menyebut /daftar, /masuk menyebut /masuk (bukan hardcode /masuk untuk keduanya)',
  infoPages.includes("isSignup ? '/daftar' : '/masuk'") && !infoPages.includes('<strong>/masuk</strong>') &&
  read('src/i18n/dictionaries.ts').includes("auth_notice_p1_signup_a: 'Halaman pendaftaran EZRAB tersedia di '") &&
  read('src/i18n/dictionaries.ts').includes("auth_notice_p1_signin_a: 'Halaman masuk EZRAB tersedia di '"));
const gate = read('src/auth/PasscodeGate.tsx');
check("gate tidak lagi mengklaim '4 digit'", !gate.includes('4 digit'));
check('gate input tanpa autoFocus (A11Y-02)', !gate.includes('autoFocus'));

console.log('=== CSS-01 / A11Y / batch maskot ===');
const css = read('src/components/auth/sliding-auth.css');
check("tidak ada sampah '<style>' di CSS", !css.includes('<style>'));
check('aturan .outlined pulih dalam bentuk valid', css.includes('.sac2-card .strokeless-svg .outlined'));
check('aturan transisi .mate-face idle 0.22s pulih', css.includes('.sac2-card[data-mood="idle"] .mate-face { transition: transform 0.22s'));
check('maskot utama ikut miring per mood di tingkat akar (keputusan owner 2026-10-30)', css.includes('.sac2-card[data-mood="nosy"] .mate--ezrab { transform: translate(8px, 1px) rotate(4.5deg); }') && css.includes('.sac2-card[data-mood="exposed"] .mate--ezrab { transform: translate(-12px, 3px) rotate(-7.5deg); }'));
check('wajah hero tetap menyatu: tanpa aturan transform untuk .mate-face/.mate-visor/.mate-helmet milik hero', !css.includes('.mate--ezrab .mate-face { transform') && !css.includes('.mate--ezrab .mate-visor { transform') && !css.includes('.mate--ezrab .mate-helmet { transform'));
check('pop/bounce kini termasuk maskot utama (tanpa :not pengecualian)', css.includes('.sac2-card .mate-bounce {') && css.includes('.sac2-card.is-logging-in .mate {') && !css.includes(':not(.mate--ezrab)'));
check('default --hx/--hy tetap ada', css.includes('.sac2-card .mate--ezrab { --hx: 0; --hy: 0; }'));
check('shake mati di reduced-motion (A11Y-01)', css.includes('.sac2-card.shake { animation: none !important; }'));
check('.or-text kini #64748b (A11Y-02)', css.includes('.or-text { position: relative; z-index: 1; background: #ffffff; padding: 0 12px; font-size: 11px; color: #64748b; }'));
check('.sac-close punya :focus-visible (A11Y-02)', css.includes('.sac-close:focus-visible'));
check('gaya .sac2-field-error ada (AUTH-09)', css.includes('.sac2-field-error'));
const scene = read('src/components/auth/LoginMatesScene.tsx');
check('mate kuning bermata dua (mata cermin cx=-12)', scene.includes('cx="-12" cy="-78"'));
check('mulut bar kuning terpusat x=-18', scene.includes('x="-18" y="-56"'));
check('arc malu kuning ganda', scene.includes('<g transform="translate(29, 0)">'));

console.log('=== PERF-01 / LAND-04: aset & komponen mati ===');
check('mascot-login-3d.png (842 KB, 0 referensi) terhapus', !existsSync(join(root, 'public/images/mascot-login-3d.png')));
check('construction-cinematic.png (2,25 MB, 0 referensi) terhapus', !existsSync(join(root, 'public/images/construction-cinematic.png')));
const logoSize = statSync(join(root, 'public/images/ez-logo.png')).size;
check(`ez-logo.png terkompresi (< 150 KB, aktual ${logoSize} B)`, logoSize < 150_000);
for (const f of [
  'src/components/landing/exact/ExactHero.tsx',
  'src/components/landing/FeatureGrid.tsx',
  'src/components/landing/FiturUtama.tsx',
  'src/components/landing/AhspDatabaseExplorer.tsx',
  'src/components/landing/InteractiveSpreadsheetPreview.tsx',
]) {
  check(`komponen tak terpakai terhapus: ${f.split('/').pop()}`, !existsSync(join(root, f)));
}
check(
  'PricingSection DIPERTAHANKAN (dipakai WorkspaceView)',
  existsSync(join(root, 'src/components/landing/PricingSection.tsx')),
);

console.log('=== NIGHTLY-2026-12-08: copy publik jujur (instan/privasi/gerbang) ===');
// Audit Preview publik Push #44: /about menjanjikan hasil "secara
// instan", /privacy masih menyatakan EZRAB berjalan tanpa akun
// (usang di samping form auth Fase 0), /keunggulan tanpa
// pengungkapan gerbang kode akses di CTA akhir.
const aboutRoles = read('src/components/about/AboutRolesSection.tsx');
check('AboutRolesSection tanpa klaim hasil instan', !aboutRoles.includes('secara instan'));
const dictionariesAll = read('src/i18n/dictionaries.ts');
check('privasi ID tidak lagi menyatakan berjalan tanpa akun', !dictionariesAll.includes('berjalan tanpa akun'));
check('privasi EN tidak lagi menyatakan runs without accounts', !dictionariesAll.includes('runs without accounts'));
check('privasi ZH tidak lagi menyatakan tanpa akaun', !dictionariesAll.includes('目前无需账号即可运行'));
check('privasi MS tidak lagi menyatakan beroperasi tanpa akaun', !dictionariesAll.includes('beroperasi tanpa akaun'));
check('privasi ID menyatakan akun dibuka bertahap', dictionariesAll.includes('Akun EZRAB dibuka bertahap selama masa pengujian'));
const advantageSections = read('src/components/landing/advantages/AdvantageSections.tsx');
// Copy badan /keunggulan kini di kamus i18n (2026-12-12): kabel kunci
// unggulb_final_note + nilai id kamus mengungkap gerbang kode akses.
check('CTA akhir /keunggulan mengungkap gerbang kode akses',
  advantageSections.includes("t('landing.unggulb_final_note')") &&
  dictionariesAll.includes("unggulb_final_note: 'Tanpa kartu kredit · Demo dibuka dengan kode akses selama masa pratinjau'"));
// Audit Preview nightly 2026-12-11: CTA akhir /about ("Mulai Gratis")
// belum mengungkap gerbang kode akses, tidak konsisten dengan /fitur,
// /keunggulan, dan landing.
const aboutCta = read('src/components/about/AboutCtaSection.tsx');
check('CTA akhir /about mengungkap gerbang kode akses',
  aboutCta.includes("t('landing.aboutb_cta_note')") &&
  dictionariesAll.includes("aboutb_cta_note: 'Tanpa kartu kredit · Demo dibuka dengan kode akses selama masa pratinjau'"));

console.log('=== QTO-DEMO-01: artefak float tidak bocor ke input demo ===');
// Nightly 2026-12-06: step native input number menghasilkan
// 0.4000000059604645 untuk Tinggi 0.4 — nilai tersimpan wajib dibulatkan.
const qtoDemo = read('src/components/landing/features/QtoDemo.tsx');
check('QtoDemo membulatkan dimensi (roundDim/toFixed(6))', qtoDemo.includes('roundDim') && qtoDemo.includes('toFixed(6)'));
check('QtoDemo tidak menyimpan Number mentah tanpa pembulatan', !qtoDemo.includes('Math.max(0, Number(e.target.value) || 0)'));

console.log(`\nHASIL: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
