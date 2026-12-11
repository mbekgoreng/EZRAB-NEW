/**
 * D-08(b) lanjutan — navbar first paint di /harga (nightly 2026-11-30,
 * temuan N-4 / live Preview item 4).
 *
 * Defect: di Preview https://ezrab-site-h337bzijf-yf-arch.vercel.app
 * (SHA 67517b6) nav /harga tampil translusen saat load — tautan putih di
 * atas latar terang nyaris tak terbaca — dan baru gelap sesudah ±15 dtk.
 * Penyebab: `exact-landing.css` (lazy chunk, dimuat sesudah mount) memberi
 * `.ez-nav-dark { background: transparent }` sampai `.is-scrolled`, dan
 * `isScrolled` di `ExactNavbar` dulu diinisialisasi `false` lalu baru jadi
 * `true` di `useEffect` sesudah mount. Di antara keduanya ada jendela
 * first paint dengan navbar transparan di atas halaman terang; transisi
 * background 0,35 dtk menutupi jendela itu di server lokal yang cepat,
 * tapi tidak di Preview.
 *
 * Perbaikan (lapisan benar): `isScrolled` diinisialisasi dari pathname
 * (`isLightTopPage`), sehingga render pertama di /harga sudah membawa
 * `.is-scrolled` — gelap sejak first paint, tanpa menunggu effect maupun
 * chunk CSS. Steady state landing (/) tidak berubah: `/` bukan light-top
 * page, jadi nav di atas hero gelap tetap transparan.
 *
 * Tes ini mengunci perbaikan pada sumber (pola yang sama dipakai
 * d08Contrast.test.ts untuk aturan CSS): state awal harus diturunkan dari
 * LIGHT_TOP_PATHS, bukan `false` polos.
 *
 * Jalankan: npx tsx src/test/d08NavFirstPaint.test.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let failures = 0;
let passes = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passes++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${(e as Error).message}`);
  }
}
function ok(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

const read = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
const navbarSrc = stripComments(read('../components/landing/exact/ExactNavbar.tsx'));

console.log('D-08(b) — navbar first paint /harga (N-4):');

test("'/harga' terdaftar sebagai light-top page", () => {
  ok(navbarSrc.includes("'/harga'"), "LIGHT_TOP_PATHS tidak memuat '/harga'");
  const m = navbarSrc.match(/LIGHT_TOP_PATHS[^=]*=\s*\[([^\]]*)\]/);
  ok(m, 'LIGHT_TOP_PATHS tidak ditemukan');
  ok(m![1].includes("'/harga'"), `LIGHT_TOP_PATHS tidak memuat '/harga': [${m![1]}]`);
});

test('isScrolled diinisialisasi dari isLightTopPage(pathname), bukan false polos', () => {
  const m = navbarSrc.match(/const \[isScrolled, setIsScrolled\] = useState\(([\s\S]*?)\);/);
  ok(m, 'deklarasi useState isScrolled tidak ditemukan');
  const init = m![1];
  ok(
    init.includes('isLightTopPage'),
    `initializer isScrolled tidak memakai isLightTopPage: ${init.slice(0, 160)}`
  );
  ok(init.includes('window.location.pathname'), 'initializer tidak membaca pathname');
  ok(!/^\s*false\s*$/.test(init), 'isScrolled masih diinisialisasi false polos');
});

test('header tetap memakai .is-scrolled dari state', () => {
  ok(
    navbarSrc.includes("`ez-nav-dark ${isScrolled ? 'is-scrolled' : ''}`"),
    'header tidak lagi memakai kelas is-scrolled dari state'
  );
});

test('effect scroll tetap menyinkronkan isScrolled (defense in depth)', () => {
  ok(navbarSrc.includes('window.scrollY > 30'), 'effect scroll tidak lagi memeriksa scrollY');
  ok(
    navbarSrc.includes('isLightTopPage(window.location.pathname)'),
    'effect tidak lagi memakai isLightTopPage'
  );
});

test('landing (/) bukan light-top page — steady state transparan di hero terjaga', () => {
  const m = navbarSrc.match(/LIGHT_TOP_PATHS[^=]*=\s*\[([^\]]*)\]/);
  ok(m, 'LIGHT_TOP_PATHS tidak ditemukan');
  ok(!m![1].includes("'/'"), `LIGHT_TOP_PATHS memuat '/' — nav landing ikut gelap: [${m![1]}]`);
});

test("'/keunggulan' terdaftar sebagai light-top page (latar .adv-page terang)", () => {
  const m = navbarSrc.match(/LIGHT_TOP_PATHS[^=]*=\s*\[([^\]]*)\]/);
  ok(m, 'LIGHT_TOP_PATHS tidak ditemukan');
  ok(m![1].includes("'/keunggulan'"), `LIGHT_TOP_PATHS tidak memuat '/keunggulan': [${m![1]}]`);
  const advCss = read('../components/landing/advantages/advantages-page.css');
  ok(
    /\.adv-page\s*\{[^}]*background:\s*#F8FAFC/.test(advCss),
    '.adv-page tidak lagi berlatar terang #F8FAFC — tinjau ulang LIGHT_TOP_PATHS'
  );
});

console.log(`\nd08NavFirstPaint.test: ${passes} PASS, ${failures} FAIL`);
process.exit(failures ? 1 : 0);
