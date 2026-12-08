/**
 * Tests: MASCOTANIM — peningkatan animasi karakter panel panggung
 * login/daftar + mata password (perintah owner 2026-12-08 22:46 WIB:
 * "enhance animasi characternya" + "tutup mata saat ketik password saja").
 *
 * Yang dikunci:
 * 1. Pivot maskot utama translate(122, 510) utuh (keputusan owner
 *    2026-10-30) dan karya vektor verbatim tidak digambar ulang
 *    (jumlah path .lineless sama seperti sebelum MASCOTANIM: 12).
 * 2. Pembungkus gerak baru ada: .mate-breathe (4 karakter),
 *    .mate-nod (4), .mate-helmet-bob (1), .scene-sparkles (6 kilau),
 *    .scene-shadow.
 * 3. Keyframes baru hanya memakai transform/opacity (tanpa properti
 *    layout width/height/top/left/margin/padding).
 * 4. prefers-reduced-motion mematikan semua animasi MASCOTANIM.
 * 5. Mata password: :has() pada #sac2-password/#sac2-confirm
 *    type=password berfokus menutup mata (lapisan shut/shy opacity 1);
 *    keadaan password terlihat (mood exposed / type=text berfokus)
 *    membuka mata mengintip (ezrab-nosy + dark-peek opacity 1,
 *    ezrab-exposed opacity 0). Transisi mata 0.15s.
 * 6. Parallax adegan dibatasi ±3px horizontal (var --mx * 3px).
 *
 * Run: npx tsx src/test/mascotAnimEnhance.test.ts
 */
import { readFileSync } from 'node:fs';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const scene = read('src/components/auth/LoginMatesScene.tsx');
const css = read('src/components/auth/sliding-auth.css');
const block = css.slice(css.indexOf('MASCOTANIM 2026-12-08'));
check('blok MASCOTANIM ada di sliding-auth.css', block.length > 1000);

/* 1. Pivot + karya verbatim */
check('pivot transform translate(122, 510) utuh tepat 1x', (scene.match(/transform="translate\(122, 510\)"/g) ?? []).length === 1);
check('path .lineless karya verbatim tetap 12 (sama seperti snapshot pra-MASCOTANIM)', (scene.match(/className="lineless"/g) ?? []).length === 12);
check('skala karya verbatim utuh', scene.includes('translate(-98, -224) scale(0.12246)'));

/* 2. Pembungkus gerak */
check('.mate-breathe x4', (scene.match(/className="mate-breathe"/g) ?? []).length === 4);
check('.mate-nod x4', (scene.match(/className="mate-nod"/g) ?? []).length === 4);
check('.mate-helmet-bob x1', (scene.match(/className="mate-helmet-bob"/g) ?? []).length === 1);
check('.scene-shadow ada', scene.includes('className="scene-shadow"'));
check('kilau sparkle x6', (scene.match(/className="sparkle sparkle--/g) ?? []).length === 6);
check('kilau di luar mate--ezrab (bukan bagian karya)', scene.indexOf('scene-sparkles') > scene.indexOf('ezrab-blink'));

/* 3. Keyframes baru hanya transform/opacity */
const keyframeNames = ['mateEnter', 'mateBreathe', 'mateNod', 'helmetBob', 'matePop', 'shadowPulse', 'sparkleFloat'];
for (const name of keyframeNames) {
  const start = block.lastIndexOf(`@keyframes ${name}`);
  check(`@keyframes ${name} ada`, start >= 0);
  if (start < 0) continue;
  const body = block.slice(start, block.indexOf('\n}', start));
  check(
    `@keyframes ${name} tanpa properti layout`,
    !/(width|height|top|left|right|bottom|margin|padding)\s*:/.test(body),
  );
  check(`@keyframes ${name} memakai transform/opacity`, /(transform|opacity)\s*:/.test(body));
}
check('napas berporos dasar (50% 100%)', block.includes('.mate-breathe') && block.includes('transform-origin: 50% 100%'));
check('masuk adegan fill backwards (mood kembali berkuasa)', block.includes('mateEnter 0.65s') && block.includes('backwards'));
check('masuk adegan tidak menimpa bounce klik', block.includes('.mate:not(.mate-bounce)'));

/* 4. Reduced motion */
const rmStart = block.lastIndexOf('@media (prefers-reduced-motion: reduce)');
check('blok reduced-motion MASCOTANIM ada', rmStart >= 0);
const rm = rmStart >= 0 ? block.slice(rmStart) : '';
for (const cls of ['mate-breathe', 'mate-nod', 'mate-helmet-bob', 'scene-shadow', 'sparkle']) {
  check(`reduced-motion mematikan .${cls}`, rm.includes(cls) && rm.includes('animation: none'));
}
check('reduced-motion mematikan parallax', rm.includes('.huddle-svg') && rm.includes('transform: none'));

/* 5. Mata password */
check('transisi mata 0.15s', block.includes('.expr-layer { transition: opacity 0.15s ease'));
check(
  'password tersembunyi berfokus menutup mata hero (ezrab-shy)',
  block.includes(':has(#sac2-password[type="password"]:focus) .ezrab-shy') &&
    block.includes(':has(#sac2-confirm[type="password"]:focus) .ezrab-shy'),
);
check(
  'password tersembunyi berfokus menutup mata semua mate',
  block.includes(':has(#sac2-password[type="password"]:focus) .tall-shut') &&
    block.includes(':has(#sac2-password[type="password"]:focus) .dark-shut') &&
    block.includes(':has(#sac2-password[type="password"]:focus) .yellow-shy'),
);
check(
  'password terlihat membuka mata mengintip hero (ezrab-nosy)',
  block.includes('[data-mood="exposed"] .mate--ezrab .ezrab-nosy') &&
    block.includes(':has(#sac2-password[type="text"]:focus) .ezrab-nosy'),
);
check(
  'password terlihat menyembunyikan lapisan cemas (ezrab-exposed)',
  block.includes('[data-mood="exposed"] .mate--ezrab .ezrab-exposed'),
);
check(
  'password terlihat: dark mengintip satu mata (dark-peek)',
  block.includes('[data-mood="exposed"] .mate--dark .dark-peek'),
);
check(
  'password terlihat: tall/yellow mata terbuka',
  block.includes('[data-mood="exposed"] .tall-nosy') && block.includes('[data-mood="exposed"] .yellow-right'),
);

/* 6. Parallax terbatas */
check('parallax horizontal maks 3px', block.includes('calc(var(--mx, 0) * 3px)'));
check('parallax vertikal maks 1.5px', block.includes('calc(var(--my, 0) * -1.5px)'));
check('parallax berporos dasar tengah', block.includes('transform-origin: 50% 100%'));

console.log(`mascotAnimEnhance: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
