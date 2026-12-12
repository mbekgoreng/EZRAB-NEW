/**
 * Tests: FIX36 — perbaikan cacat verifikasi live Push #35 (2026-12-06).
 *
 * Cacat dari verifikasi live Preview ezrab-site-6ohinsfxd (d68aecd):
 * 1. Tombol demo di dalam kartu /masuk tidak membuka demo: mode
 *    real-login jatuh ke SupabaseLoginPanel (kartu login lama).
 *    → AuthRoutePage memaksa peran demo (forceDemoRoles) karena panel
 *      hanya tampil sesudah klik eksplisit tombol demo.
 * 2. Deep-link /app/* → /access render halaman putih di mode
 *    real-login (PasscodeGate enabled=false + tanpa children).
 *    → Halaman /access selalu mengaktifkan gerbang.
 * 3. /daftar: validasi blur menandai kolom yang belum pernah diubah.
 *    → Validasi blur hanya untuk kolom dirty / sesudah submit dicoba.
 * 4. Tabel RAB Chat AI meluap horizontal; kolom Jumlah terpotong.
 *    → Tabel dibungkus kontainer scroll, kolom teks membungkus,
 *      kolom angka (rata kanan) utuh dengan kelas md-num.
 *
 * Run: npx tsx src/test/fix36LiveDefects.test.ts
 */
import { readFileSync } from 'node:fs';
import React from 'react';
import { id as idDict } from '../i18n/dictionaries';
import { renderMarkdown } from '../ai-tools/ezrab-ai/markdown';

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

/* i18n sisa permukaan publik (2026-12-12): teks auth kini lewat
   t('landing.authx_*'). Pin kabel-kunci: komponen memuat kunci itu
   DAN nilai id-nya di dictionaries.ts sama persis dengan literal
   lama — perlindungan label tidak dilemahkan, hanya pindah sumber. */
const idSections = idDict as unknown as Record<string, Record<string, string>>;
const idLanding = idSections.landing;
const wired = (src: string, fullKey: string, idValue: string): boolean => {
  const dot = fullKey.indexOf('.');
  return (
    src.includes(`t('${fullKey}')`) &&
    idSections[fullKey.slice(0, dot)]?.[fullKey.slice(dot + 1)] === idValue
  );
};

/** Kumpulkan semua elemen React dalam pohon (rekursif lewat props.children). */
function collect(node: unknown, out: React.ReactElement[] = []): React.ReactElement[] {
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out);
    return out;
  }
  if (React.isValidElement(node)) {
    out.push(node);
    const children = (node.props as { children?: unknown }).children;
    if (children !== undefined) collect(children, out);
  }
  return out;
}

function main(): void {
  /* ---- 1. Tombol demo membuka peran demo ---- */
  const routePage = read('src/components/auth/AuthRoutePage.tsx');
  check(
    'AuthRoutePage memaksa peran demo pada panel sesudah klik demo',
    /<RoleLoginPanel[\s\S]*?forceDemoRoles[\s\S]*?\/>/.test(routePage) &&
      !routePage.includes('forceDemoRoles={demoOnly}')
  );
  const rolePanel = read('src/components/auth/RoleLoginPanel.tsx');
  check(
    'RoleLoginPanel: panel Supabase hanya bila Supabase siap DAN tidak dipaksa demo',
    rolePanel.includes('isSupabaseReadyForAuth() && !forceDemoRoles')
  );
  const card = read('src/components/auth/SlidingAuthCard.tsx');
  check(
    'Tombol demo di dalam kartu tetap memakai handleDemoEntry',
    card.includes('className="demo-btn"') && card.includes('onClick={handleDemoEntry}')
  );
  check(
    'handleDemoEntry mode demoOnly tetap entri cepat PIN + onSuccessLogin',
    card.includes('loginWithPin(demo.id, demo.pin).ok') && card.includes('onSuccessLogin()')
  );

  /* ---- 2. /access selalu merender gerbang ---- */
  const app = read('src/App.tsx');
  check(
    '/access merender PasscodeGate enabled standalone (tanpa syarat AUTH_MODE)',
    app.includes('<PasscodeGate enabled standalone />') &&
      !app.includes("enabled={AUTH_MODE !== 'real-login'} standalone")
  );
  const gate = read('src/auth/PasscodeGate.tsx');
  check(
    'PasscodeGate standalone: sesi aktif → goNext; tanpa sesi → form kode',
    gate.includes('if (standalone) goNext()') && gate.includes('id="ezrab-passcode"')
  );

  /* ---- 3. Validasi blur hanya kolom dirty / sesudah submit ---- */
  check(
    'validateFieldOnBlur melewati kolom belum diubah sebelum submit',
    card.includes('if (!dirtyFieldsRef.current.has(field) && !submitAttemptedRef.current) return;')
  );
  for (const f of ['name', 'email', 'password', 'confirm'] as const) {
    check(`onChange kolom ${f} menandai dirty`, card.includes(`dirtyFieldsRef.current.add('${f}')`));
  }
  check('submit menandai submitAttempted', card.includes('submitAttemptedRef.current = true;'));
  check(
    'switchMode mereset dirty + submitAttempted',
    card.includes('dirtyFieldsRef.current.clear();') &&
      card.includes('submitAttemptedRef.current = false;')
  );
  check(
    'Validasi submit tetap memeriksa semua kolom (nama wajib saat daftar)',
    card.includes(
      "if (forSignUp && !name.trim()) nextErrors.name = t('landing.authx_name_required');"
    ) && wired(card, 'landing.authx_name_required', 'Isi nama Anda.')
  );

  /* ---- 4. Tabel RAB muat di gelembung ---- */
  const md = [
    '| No | Uraian Pekerjaan | Satuan | Volume | Harga Satuan | Jumlah |',
    '|---|---|---|---:|---:|---:|',
    '| 1 | Pemasangan dinding bata merah tebal setengah bata dengan adukan | m2 | 40 | Rp111.538 | Rp4.461.520 |',
    '| 2 | Penggalian tanah biasa sedalam satu meter | m3 | 12 | Rp82.600 | Rp991.200 |',
  ].join('\n');
  const els = collect(renderMarkdown(md));
  const wrap = els.find(
    (e) => e.type === 'div' && (e.props as { className?: string }).className === 'md-table-wrap'
  );
  check('Tabel markdown dibungkus .md-table-wrap', !!wrap);
  const table = els.find((e) => e.type === 'table');
  check('Tabel tetap dirender di dalam bungkus', !!table);
  const numCells = els.filter(
    (e) => e.type === 'td' && (e.props as { className?: string }).className === 'md-num'
  );
  check('Sel kolom rata kanan (Volume/Harga/Jumlah) ber-kelas md-num', numCells.length === 6);
  const uraianCells = els.filter(
    (e) =>
      e.type === 'td' && (e.props as { className?: string }).className === undefined
  );
  check('Sel kolom teks tidak ber-kelas md-num (boleh membungkus)', uraianCells.length === 6);

  for (const cssPath of [
    'src/ai-tools/ezrab-ai/markdown.css',
    'src/ai-tools/ezrab-ai/ezrab-ai-chat.css',
  ]) {
    const css = read(cssPath);
    check(`${cssPath}: .md-table-wrap scroll cadangan`, css.includes('.md-body .md-table-wrap'));
    check(
      `${cssPath}: sel tabel membungkus (bukan nowrap global)`,
      css.includes('white-space: normal') && !css.includes('display: block; overflow-x: auto; }')
    );
    check(`${cssPath}: .md-num utuh nowrap`, css.includes('.md-table td.md-num'));
  }
  const view = read('src/ai-tools/ezrab-ai/view.tsx');
  check(
    'Tabel streaming memakai bungkus + md-num yang sama',
    view.includes('className="md-table-wrap"') && view.includes("'md-num'")
  );

  /* ---- Kemenangan Push #35 tetap utuh ---- */
  check(
    'Eye toggle Konfirmasi Password tetap ada',
    wired(card, 'landing.authx_eye_show_confirm', 'Tampilkan konfirmasi kata sandi') &&
      wired(card, 'landing.authx_eye_hide_confirm', 'Sembunyikan konfirmasi kata sandi')
  );
  check(
    'Meter kekuatan kata sandi tetap ada',
    wired(card, 'landing.authx_strength', 'Kekuatan kata sandi: {label}') &&
      card.includes("t('landing.authx_strength').replace('{label}', label)")
  );

  /* ---- 5. Desktop satu layar penuh (umpan balik owner) ---- */
  const authCss = read('src/components/auth/sliding-auth.css');
  check(
    'Motif panggung default Kantor Estimator memakai cover via var satu-baris-ganti',
    /* FIX36-ROTASI: gambar dasar = varian A set rotasi
       (login-bg-kantor.webp dari mockup ACC owner), menggantikan
       login-stage-motif-kantor.webp generasi Fix36 sebelumnya. */
    authCss.includes('--sac-stage-bg-image: url("/images/login-bg-kantor.webp");') &&
      authCss.includes('var(--sac-stage-bg-image) 50% 32% / cover') &&
      !authCss.includes('login-stage-motif-clean.webp") center 30% / 100% auto')
  );
  /* FIX36-VIGNETTE (owner 2026-12-06 04:18): vignette biru tua
     radial di tepi panel DIMINTA owner — berbeda dari strip
     gradasi dasar yang dilarang FIX36-ADJ. Pin di bawah menjaga
     larangan strip dasar tetap berlaku, dan pin berikutnya
     menjaga vignette tetap radial-merata + di belakang maskot. */
  check(
    'Background panel full tanpa strip gradasi dasar (FIX36-ADJ owner)',
    !authCss.includes('.sac2-card .stage-panel::after') &&
      !authCss.includes('rgba(198, 224, 248, 0.85)') &&
      !authCss.includes('rgba(244, 247, 251, 0.55) 72%')
  );
  check(
    'Vignette biru tua radial di tepi panel, di belakang maskot (FIX36-VIGNETTE owner)',
    /* FIX36-ROTASI: z-index vignette 0→1 agar tetap di atas lapisan
       background berputar (0) dan di bawah maskot (2). */
    /* Kekuatan dinaikkan sesudah baca screenshot bukti-vignette:
       versi pertama terlalu lembut di atas art terang (sudut hanya
       ~35% lebih gelap, terbaca abu pucat) — target "biru tua"
       owner butuh alpha sudut 0.62 + shadow 0.5. */
    authCss.includes('--sac-stage-vignette: radial-gradient(ellipse 112% 112% at 50% 42%, transparent 50%, rgba(11, 30, 63, 0.32) 76%, rgba(8, 20, 46, 0.62) 100%);') &&
      authCss.includes('.sac2-card .stage-panel::before {\n  content: \'\';\n  position: absolute;\n  inset: 0;') &&
      authCss.includes('background: var(--sac-stage-vignette);')
  );
  check(
    'Pengunci layar penuh hanya pada viewport cukup tinggi (≥600px)',
    authCss.includes('@media (min-width: 761px) and (min-height: 600px)')
  );
  check(
    'Halaman terkunci 100dvh tanpa scroll; kartu lebih pendek & ke atas',
    authCss.includes('height: 100dvh;') &&
      authCss.includes('justify-content: flex-start;') &&
      authCss.includes('max-width: 980px;') &&
      authCss.includes('max-height: calc(100dvh - 46px);')
  );
  check(
    'Panel form punya scroll internal pengaman (isi tak terpotong)',
    authCss.includes('overflow-y: auto;')
  );
  const scene = read('src/components/auth/LoginMatesScene.tsx');
  check(
    'Pivot maskot translate(122, 510) tidak berubah',
    scene.includes('translate(122, 510)')
  );
  check(
    'Adegan menapak dasar (xMidYMax) + maskot menempel dasar panel tanpa strip napas (FIX36-ADJ)',
    scene.includes('preserveAspectRatio="xMidYMax meet"') &&
      authCss.includes('.sac2-card .huddle-svg {\n  bottom: 0;\n  height: 100%;') &&
      !authCss.includes('calc(100% - 28px)')
  );

  /* ---- 6. Pemisah "atau" bersih (laporan owner) ---- */
  check(
    'Pemisah or-divider flex tanpa kotak latar putih',
    authCss.includes('.sac2-card .or-divider {\n  display: flex;') &&
      authCss.includes('.sac2-card .or-text {\n  background: transparent;')
  );
  check(
    'Bayangan tombol utama diperkecil (tidak mengotori pemisah)',
    authCss.includes('box-shadow: 0 6px 14px rgba(15, 42, 92, 0.22);')
  );

  /* ---- 7. Rotasi 5 background (FIX36-ROTASI, ACC owner) ---- */
  const rotator = read('src/components/auth/StageBackgroundRotator.tsx');
  check(
    'Rotasi: 5 aset background mockup ACC terdaftar urut A→E',
    rotator.includes("'/images/login-bg-kantor.webp'") &&
      rotator.includes("'/images/login-bg-kantor-proyek.webp'") &&
      rotator.includes("'/images/login-bg-blueprint.webp'") &&
      rotator.includes("'/images/login-bg-malam.webp'") &&
      rotator.includes("'/images/login-bg-studio.webp'") &&
      rotator.indexOf('login-bg-kantor.webp') < rotator.indexOf('login-bg-malam.webp')
  );
  check(
    'Rotasi: default varian A (state awal 0) + interval 3 detik (keputusan owner 2026-12-08)',
    rotator.includes('useState(0)') && rotator.includes('STAGE_ROTATE_MS = 3000')
  );
  check(
    'Rotasi: crossfade opacity 1 detik, hanya lapisan aktif terlihat',
    authCss.includes('.sac2-card .stage-bg-layer {') &&
      authCss.includes('transition: opacity 1s ease;') &&
      authCss.includes('.sac2-card .stage-bg-layer.is-active {\n  opacity: 1;')
  );
  check(
    'Rotasi berhenti: hover panel, tab tidak aktif, reduced-motion, layar HP',
    // FIX37-5b: jeda hover pindah dari onMouseEnter kontainer rotator
    // (tidak pernah terpicu — tertutup SVG saudara; kegagalan live
    // Push #37) ke pointerenter/leave level .stage-panel. Perilaku
    // yang dipin sama: hover panel menghentikan rotasi.
    rotator.includes("closest('.stage-panel')") &&
      rotator.includes("addEventListener('pointerenter'") &&
      rotator.includes('visibilitychange') &&
      rotator.includes('(prefers-reduced-motion: reduce)') &&
      rotator.includes('(min-width: 641px)') &&
      authCss.includes('@media (prefers-reduced-motion: reduce)')
  );
  check(
    'Rotasi: indikator 5 titik button ber-aria-label + aria-current, klik me-reset timer',
    wired(rotator, 'landing.authx_stage_bg_label', 'Background {count}: {name}') &&
      rotator.includes(".replace('{count}', String(i + 1))") &&
      rotator.includes('.replace(\'{name}\', t(`landing.authx_stage_bg_${i + 1}`))') &&
      [
        'Kantor Estimator',
        'Kantor + Proyek',
        'Proyek & Blueprint',
        'Kantor Estimator Malam',
        'Studio Maket & Blueprint',
      ].every((name, idx) => idLanding[`authx_stage_bg_${idx + 1}`] === name) &&
      wired(rotator, 'landing.authx_stage_bg_group', 'Pilih background panel') &&
      rotator.includes('aria-current') &&
      rotator.includes('setCycle')
  );
  check(
    'Rotasi: kelima gambar di-preload agar crossfade tidak berkedip',
    rotator.includes('new Image()')
  );
  check(
    'Rotasi terpasang di panel stage; role img dilepas (panel kini interaktif)',
    card.includes('<StageBackgroundRotator />') &&
      !card.includes('role="img" aria-label="Ilustrasi tim konstruksi EZRAB"')
  );
  check(
    'Urutan tumpukan panel: background 0 < vignette 1 < maskot 2 < titik 3',
    // FIX37-5a: z-index 0 pindah dari kontainer rotator ke layer
    // background. z-index pada kontainer membuat konteks stacking
    // yang memerangkap titik (z3) di bawah SVG maskot (z2) —
    // titik tidak bisa diklik mouse (kegagalan live Push #37).
    // Urutan tumpukan yang dipin tetap sama.
    authCss.includes('.sac2-card .stage-bg-layer {\n  position: absolute;\n  inset: 0;\n  z-index: 0;') &&
      authCss.includes('.sac2-card .stage-bg-rotator {\n  position: absolute;\n  inset: 0;') &&
      authCss.includes('z-index: 1;\n  pointer-events: none;\n  background: var(--sac-stage-vignette);') &&
      authCss.includes('z-index: 2;\n}') &&
      authCss.includes('.sac2-card .stage-bg-dots {')
  );

  console.log(`\nfix36LiveDefects: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
