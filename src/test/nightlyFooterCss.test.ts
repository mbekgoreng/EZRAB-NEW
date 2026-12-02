/**
 * Nightly 2026-12-02 — regresi CSS footer halaman publik.
 *
 * Temuan audit Preview (Push 16): masuk LANGSUNG ke /fitur me-render
 * ExactFooter tanpa gaya — judul kolom gelap-di-atas-gelap nyaris tak
 * terlihat, kolom runtuh satu baris, teks copyright/legal menempel
 * tanpa spasi. Akar: FeaturesPage/AdvantagesPage/AboutPage/FaqPage
 * me-render ExactFooter (dan ExactNavbar) tetapi tidak pernah memuat
 * exact-landing.css; hanya landing + PricingPage yang memuatnya
 * (landing-critical.css sinkron + exact-landing.css lazy). Navigasi
 * SPA dari landing menyembunyikan cacat ini karena CSS sudah termuat.
 *
 * Tes ini mengunci pola PricingPage untuk SETIAP halaman yang
 * mengimpor ExactFooter: impor sinkron landing-critical.css + impor
 * lazy exact-landing.css. Pemindaian dinamis: halaman baru yang
 * memakai ExactFooter tanpa pola ini akan menggagalkan tes.
 *
 * Jalankan: npx tsx src/test/nightlyFooterCss.test.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO = path.resolve(process.cwd(), 'src');
let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const footerPages = walk(REPO).filter((f) => {
  const src = fs.readFileSync(f, 'utf8');
  return src.includes('ExactFooter') && !f.endsWith('ExactFooter.tsx');
});

const EXPECTED = [
  'components/about/AboutPage.tsx',
  'components/landing/advantages/AdvantagesPage.tsx',
  'components/landing/features/FeaturesPage.tsx',
  'components/landing/pricing/PricingPage.tsx',
  'faq/FaqPage.tsx',
];
const found = footerPages.map((f) => path.relative(REPO, f)).sort();
check('halaman pemakai ExactFooter = 5 halaman publik dikenal',
  JSON.stringify(found) === JSON.stringify([...EXPECTED].sort()),
  `dapat: ${found.join(', ')}`);

for (const f of footerPages) {
  const rel = path.relative(REPO, f);
  const src = fs.readFileSync(f, 'utf8');
  check(`${rel}: impor sinkron landing-critical.css`,
    /import\s+['"][^'"]*landing-critical\.css['"]/.test(src));
  check(`${rel}: impor lazy exact-landing.css`,
    /import\(\s*['"][^'"]*exact-landing\.css['"]\s*\)/.test(src));
}

// Aturan CSS footer yang menjadi korban cacat ini harus tetap ada.
const landingCss = fs.readFileSync(path.join(REPO, 'styles/exact-landing.css'), 'utf8');
check('exact-landing.css: .ez-minimal-footer berlatar putih', /\.ez-minimal-footer\s*\{[^}]*background:\s*#ffffff/.test(landingCss));
check('exact-landing.css: judul kolom footer berwarna gelap terbaca', /\.ez-minimal-footer-col-title\s*\{[^}]*color:\s*#0f172a/.test(landingCss));

console.log(`\nnightlyFooterCss: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
