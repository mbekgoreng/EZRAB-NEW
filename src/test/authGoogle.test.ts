/**
 * Tests: AUTHGOOGLE — Masuk/Daftar dengan Google (perintah owner
 * 2026-12-09 01:38).
 *
 * Verifies (tanpa jaringan / tanpa kredensial):
 * 1. Tombol Google SELALU tampil (kebijakan googleAuthEnabled) di
 *    panel Masuk & Daftar kedua permukaan, logo Google multiwarna
 *    resmi, label per mode.
 * 2. Klik Google → signInWithOAuth provider 'google' dengan
 *    redirectTo origin host aktif + /masuk (bukan hardcode host),
 *    penanda kembali-dari-OAuth dipasang.
 * 3. Provider belum aktif → kelas provider_disabled + pesan jujur
 *    "Masuk dengan Google belum aktif…" (termasuk bentuk Supabase
 *    code validation_failed + "Unsupported provider"), dan error
 *    yang kembali lewat URL terparse jujur.
 * 4. Kembali dari Google dengan sesi → langsung masuk aplikasi
 *    (onSuccessLogin/onSuccess), bootstrap workspace/SUPER_ADMIN
 *    AuthContext berjalan pada sesi pengguna; pengguna Google
 *    TIDAK diarahkan ke panel kode konfirmasi.
 * 5. Nama tampil dari profil Google (full_name/name/display_name)
 *    menang atas email.
 *
 * Run: npx tsx src/test/authGoogle.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  AUTH_BTN_SUCCESS_MS,
  GOOGLE_OAUTH_REDIRECT_PATH,
  OAUTH_RETURN_FLAG_KEY,
  authErrorInfoOf,
  classifyAuthError,
  consumeOAuthReturnPending,
  displayNameOfUser,
  googleAuthEnabled,
  googleOAuthRedirectTo,
  isRepeatedSignupUser,
  markOAuthReturnPending,
  oauthReturnErrorInfo,
} from '../components/auth/authFormShared';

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

function main(): void {
  /* ---- 1. Kebijakan tampil: selalu ---- */
  check('tombol Google selalu tampil (kebijakan)', googleAuthEnabled() === true);

  /* ---- 2. Redirect mengikuti origin host aktif ---- */
  check('path redirect OAuth = /masuk', GOOGLE_OAUTH_REDIRECT_PATH === '/masuk');
  const g = globalThis as Record<string, unknown>;
  const store = new Map<string, string>();
  g.window = { location: { origin: 'https://ezrab-site-contoh-yf-arch.vercel.app' } };
  g.sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  check(
    'redirectTo = origin host aktif + /masuk',
    googleOAuthRedirectTo() === 'https://ezrab-site-contoh-yf-arch.vercel.app/masuk'
  );
  (g.window as { location: { origin: string } }).location.origin = 'https://ezrab.site';
  check('redirectTo mengikuti host lain (ezrab.site)', googleOAuthRedirectTo() === 'https://ezrab.site/masuk');

  /* ---- Penanda kembali-dari-OAuth sekali pakai ---- */
  check('penanda kosong → false', consumeOAuthReturnPending() === false);
  markOAuthReturnPending();
  check('penanda terpasang dengan kunci bersama', store.get(OAUTH_RETURN_FLAG_KEY) === '1');
  check('penanda terbaca sekali → true', consumeOAuthReturnPending() === true);
  check('penanda habis sesudah dibaca', consumeOAuthReturnPending() === false);

  /* ---- 3. Provider belum aktif → pesan jujur ---- */
  const disabled = classifyAuthError({ code: 'provider_disabled', message: 'Provider is disabled' });
  check('code provider_disabled → kelas provider_disabled', disabled.kind === 'provider_disabled');
  check(
    'pesan jujur menyebut belum aktif + jalur email',
    disabled.message.includes('Masuk dengan Google belum aktif') && disabled.message.includes('email dan kata sandi')
  );
  const supabaseShape = classifyAuthError({
    code: 'validation_failed',
    message: 'Unsupported provider: provider is not enabled',
    status: 400,
  });
  check(
    'bentuk Supabase validation_failed+unsupported → provider_disabled (bukan invalid_email)',
    supabaseShape.kind === 'provider_disabled'
  );
  check(
    'pesan "provider is not enabled" → provider_disabled',
    classifyAuthError('provider is not enabled').kind === 'provider_disabled'
  );

  const fromHash = oauthReturnErrorInfo(
    '',
    '#error=server_error&error_code=validation_failed&error_description=Unsupported+provider%3A+provider+is+not+enabled'
  );
  check('error OAuth di hash terparse → provider_disabled', fromHash?.kind === 'provider_disabled');
  check('error hash membawa pesan jujur', (fromHash?.message || '').includes('belum aktif'));
  const fromQuery = oauthReturnErrorInfo('?error=access_denied&error_description=User+denied', '');
  check('error OAuth di query terparse (bukan null)', fromQuery !== null);
  check('URL tanpa error → null', oauthReturnErrorInfo('', '') === null);
  check('URL sesi normal (access_token) → null', oauthReturnErrorInfo('', '#access_token=abc&type=bearer') === null);

  /* ---- 4b. Signup berulang (diagnosa live 2026-12-09) ---- */
  check(
    'identities kosong → signup berulang terdeteksi',
    isRepeatedSignupUser({ identities: [] }) === true
  );
  check(
    'identities berisi → signup baru (bukan berulang)',
    isRepeatedSignupUser({ identities: [{ provider: 'email' }] }) === false
  );
  check('pengguna null → bukan berulang', isRepeatedSignupUser(null) === false);
  check(
    'identities tak diketahui → bukan berulang (tidak menebak)',
    isRepeatedSignupUser({}) === false && isRepeatedSignupUser({ identities: null }) === false
  );
  const repeatedInfo = authErrorInfoOf({ code: 'user_already_exists' });
  check(
    'objek {code:user_already_exists} → already_registered (bukan unknown)',
    repeatedInfo.kind === 'already_registered'
  );
  check(
    'pesan email terdaftar nada informasi (owner 2026-12-09)',
    repeatedInfo.message === 'Email ini sudah terdaftar — silakan Masuk'
  );
  check('aksi email terdaftar = switch_to_signin', repeatedInfo.action === 'switch_to_signin');
  const errWithCode = Object.assign(new Error('User already registered'), {
    code: 'user_already_exists',
    status: 422,
  });
  check(
    'Error provider membawa code/status → tetap terklasifikasi',
    authErrorInfoOf(errWithCode).kind === 'already_registered'
  );

  /* ---- 5. Nama tampil dari profil Google ---- */
  check(
    'full_name Google menang atas email',
    displayNameOfUser({ email: 'a@b.id', user_metadata: { full_name: 'Ahmad Yusuf' } }) === 'Ahmad Yusuf'
  );
  check(
    'name dipakai bila full_name kosong',
    displayNameOfUser({ email: 'a@b.id', user_metadata: { name: 'Yusuf' } }) === 'Yusuf'
  );
  check(
    'display_name dipakai sebagai cadangan',
    displayNameOfUser({ email: 'a@b.id', user_metadata: { display_name: 'YF' } }) === 'YF'
  );
  check('tanpa metadata → email', displayNameOfUser({ email: 'a@b.id' }) === 'a@b.id');
  check('pengguna null → null', displayNameOfUser(null) === null);

  /* ---- Kontrak sumber ---- */
  const svc = readFileSync(new URL('../services/supabaseClient.ts', import.meta.url), 'utf8');
  const ctx = readFileSync(new URL('../auth/AuthContext.tsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../components/auth/SlidingAuthCard.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../components/auth/SupabaseLoginPanel.tsx', import.meta.url), 'utf8');

  check(
    'wrapper OAuth: provider google + redirectTo bersama + penanda',
    svc.includes("provider: 'google'") &&
      svc.includes('redirectTo: googleOAuthRedirectTo()') &&
      svc.includes('markOAuthReturnPending()')
  );
  check(
    'AuthContext OAuth: redirectTo bersama + penanda (bukan origin mentah)',
    ctx.includes('redirectTo: googleOAuthRedirectTo()') &&
      ctx.includes('markOAuthReturnPending()') &&
      !ctx.includes('redirectTo: window.location.origin')
  );
  check(
    'bootstrap berjalan pada sesi pengguna (termasuk sesi Google)',
    ctx.includes('ensureWorkspaceBootstrap()') && ctx.includes('[enabled, user]')
  );
  check(
    'kartu: tombol Google tampil dengan label per mode',
    card.includes('googleAuthEnabled() && (') &&
      card.includes("'Daftar dengan Google'") &&
      card.includes("'Masuk dengan Google'")
  );
  check(
    'kartu: logo Google multiwarna resmi (4 warna)',
    card.includes('#4285F4') && card.includes('#34A853') && card.includes('#FBBC05') && card.includes('#EA4335')
  );
  check(
    'kartu: kembali dari OAuth + sesi → masuk aplikasi',
    card.includes('consumeOAuthReturnPending()') && card.includes('onSuccessLogin()')
  );
  check(
    'kartu: error OAuth dari URL ditampilkan jujur + URL dibersihkan',
    card.includes('oauthReturnErrorInfo(window.location.search, window.location.hash)') &&
      card.includes('replaceState')
  );
  check(
    'kartu: nama tampil memakai displayNameOfUser',
    card.includes('displayNameOfUser(u)') && card.includes('currentUserName || currentUserEmail')
  );
  check(
    'panel: tombol Google tampil dengan label per mode',
    panel.includes('googleAuthEnabled() && (') &&
      panel.includes("'Daftar dengan Google'") &&
      panel.includes("'Masuk dengan Google'")
  );
  check(
    'panel: kembali dari OAuth + sesi → onSuccess; error URL jujur',
    panel.includes('consumeOAuthReturnPending()') &&
      panel.includes('oauthReturnErrorInfo(window.location.search, window.location.hash)')
  );

  check(
    'kedua wrapper memakai deteksi signup berulang bersama',
    svc.includes('isRepeatedSignupUser(data.user)') && ctx.includes('isRepeatedSignupUser(data.user)')
  );
  check(
    'kartu: email terdaftar = pemberitahuan info (bukan error) + Masuk + Lupa password',
    card.includes('sac2-banner-info') &&
      card.includes('registeredNotice') &&
      card.includes('Email ini sudah terdaftar — silakan Masuk') &&
      card.includes('Lupa password?') &&
      card.includes('forgotPassword()')
  );
  check(
    'kartu: showServerError mengalihkan already_registered ke pemberitahuan (tanpa guncangan)',
    card.includes("info.kind === 'already_registered'") && card.includes('setRegisteredNotice(true)')
  );
  check(
    'kartu: beralih ke Masuk tidak membersihkan email (terbawa otomatis)',
    !card.slice(card.indexOf('const switchMode'), card.indexOf('const switchMode') + 900).includes("setEmail('')")
  );
  check(
    'panel: email terdaftar = pemberitahuan info + Masuk + Lupa password',
    panel.includes('registeredInfo') &&
      panel.includes('Email ini sudah terdaftar — silakan Masuk') &&
      panel.includes('Lupa password?') &&
      panel.includes('resetPassword(email.trim()') &&
      panel.includes("background: '#eff6ff'")
  );
  check(
    'panel: showResultError mengalihkan already_registered ke pemberitahuan',
    panel.includes("r.kind === 'already_registered'") && panel.includes('setRegisteredInfo(true)')
  );
  // Signup berulang tidak membuka panel kode: cabang alreadyRegistered
  // kartu hanya menampilkan pemberitahuan terklasifikasi.
  const cardRepeated = card.slice(
    card.indexOf("r.alreadyRegistered"),
    card.indexOf('} else if (forSignUp) {', card.indexOf('r.alreadyRegistered'))
  );
  check(
    'cabang signup berulang kartu tidak membuka panel kode',
    cardRepeated.includes('showServerError') && !cardRepeated.includes('setAwaitingConfirmation')
  );

  /* ---- Animasi loading + sukses hijau tombol ---- */
  const css = readFileSync(new URL('../components/auth/sliding-auth.css', import.meta.url), 'utf8');
  check('durasi sukses tombol 900ms', AUTH_BTN_SUCCESS_MS === 900);
  check(
    'CSS: shimmer loading + titik berdenyut + sukses hijau + centang tergambar',
    css.includes('sacBtnShimmer') &&
      css.includes('sacBtnDot') &&
      css.includes('.primary-btn.is-success') &&
      css.includes('#16a34a') &&
      css.includes('sacBtnCheckDraw')
  );
  check(
    'CSS: reduced-motion mematikan animasi loading/sukses',
    css.includes('prefers-reduced-motion: reduce') &&
      css.includes('.primary-btn.is-busy::after') &&
      css.includes('animation: none !important')
  );
  check(
    'CSS: gaya informasi netral sac2-banner-info ada (bukan merah error)',
    css.includes('.sac2-banner-info') && css.includes('#eff6ff')
  );
  check(
    'kartu: tombol punya keadaan is-busy + is-success + label proses + titik',
    card.includes("' is-success'") &&
      card.includes('submitBtnContent') &&
      card.includes('btn-dots') &&
      card.includes("'Mendaftar'") &&
      card.includes("'Memverifikasi'")
  );
  check(
    'kartu: sukses hijau mendahului panel kode & masuk aplikasi',
    card.includes("runBtnSuccess('Berhasil!', () => {") &&
      card.includes("runBtnSuccess('Berhasil!', () => onSuccessLogin())") &&
      card.includes('setResendSuccess(true)') &&
      card.includes('Kode terkirim')
  );
  check(
    'panel: sukses hijau + keyframes + reduced-motion',
    panel.includes('primaryBtnSuccess') &&
      panel.includes('#16a34a') &&
      panel.includes('ezrabBtnCheckDraw') &&
      panel.includes('ezrabBtnDot') &&
      panel.includes('prefers-reduced-motion: reduce') &&
      panel.includes("runBtnSuccess('Berhasil!'")
  );

  // Pengguna Google tidak pernah diarahkan ke panel kode: badan
  // googleLogin kedua permukaan tidak menyentuh keadaan panel kode.
  const cardGoogle = card.slice(card.indexOf('const googleLogin'), card.indexOf('const handleSignOut'));
  const panelGoogle = panel.slice(panel.indexOf('const googleLogin'), panel.indexOf('AUTHGOOGLE: kembali'));
  check(
    'jalur Google tidak membuka panel kode (kedua permukaan)',
    !cardGoogle.includes('setAwaitingConfirmation') && !panelGoogle.includes('setAwaitingConfirmation')
  );

  console.log(`authGoogle: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
