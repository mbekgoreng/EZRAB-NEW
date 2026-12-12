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
 *    skipBrowserRedirect: URL authorize DIPERIKSA lebih dulu
 *    (GOOGLEFIX 2026-12-09 — kegagalan live Push #49: navigasi
 *    buta membawa pengguna ke halaman JSON mentah Supabase);
 *    navigasi + penanda kembali-dari-OAuth hanya bila provider
 *    terbukti aktif (redirect ke Google).
 * 3. Provider belum aktif → kelas provider_disabled + pesan jujur
 *    "Masuk dengan Google belum aktif…" DI APLIKASI tanpa navigasi
 *    keluar (termasuk bentuk Supabase code validation_failed +
 *    "Unsupported provider" pada badan JSON authorize), kegagalan
 *    jaringan pemeriksaan → pesan jujur server tak terjangkau, dan
 *    error yang kembali lewat URL terparse jujur.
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
import { id as idDict } from '../i18n/dictionaries';
import {
  AUTH_BTN_SUCCESS_MS,
  GOOGLE_CONNECTING_LABEL,
  GOOGLE_AUTHORIZE_PROBE_TIMEOUT_MS,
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
  probeGoogleAuthorizeUrl,
  startGoogleOAuth,
  type GoogleAuthorizeFetch,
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

async function main(): Promise<void> {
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

  /* ---- 3b. GOOGLEFIX: periksa URL authorize sebelum navigasi ---- */
  // Kegagalan live Push #49: klik Google menavigasikan halaman
  // penuh ke /auth/v1/authorize dan Supabase membalas halaman JSON
  // mentah di luar aplikasi. Perbaikan memeriksa URL itu lebih
  // dulu; navigasi hanya bila provider terbukti aktif.
  const authorizeUrl =
    'https://tjgadmctzwqgexdilekq.supabase.co/auth/v1/authorize?provider=google&redirect_to=https%3A%2F%2Fezrab.site%2Fmasuk';
  const jsonErrorFetch: GoogleAuthorizeFetch = async () => ({
    type: 'default',
    status: 400,
    text: async () =>
      JSON.stringify({
        code: 400,
        error_code: 'validation_failed',
        msg: 'Unsupported provider: provider is not enabled',
      }),
  });
  const opaqueRedirectFetch: GoogleAuthorizeFetch = async () => ({
    type: 'opaqueredirect',
    status: 0,
  });
  const readableRedirectFetch: GoogleAuthorizeFetch = async () => ({
    type: 'default',
    status: 302,
  });
  const networkFailFetch: GoogleAuthorizeFetch = async () => {
    throw new TypeError('Failed to fetch');
  };

  const probeDisabled = await probeGoogleAuthorizeUrl(authorizeUrl, jsonErrorFetch);
  check(
    'probe: JSON validation_failed → unavailable provider_disabled',
    probeDisabled.status === 'unavailable' && probeDisabled.info.kind === 'provider_disabled'
  );
  check(
    'probe: pesan provider nonaktif jujur (belum aktif + jalur email)',
    probeDisabled.status === 'unavailable' &&
      probeDisabled.info.message.includes('Masuk dengan Google belum aktif')
  );
  const probeOpaque = await probeGoogleAuthorizeUrl(authorizeUrl, opaqueRedirectFetch);
  check(
    'probe: opaqueredirect → ready (provider aktif)',
    probeOpaque.status === 'ready' && probeOpaque.url === authorizeUrl
  );
  const probe302 = await probeGoogleAuthorizeUrl(authorizeUrl, readableRedirectFetch);
  check('probe: 302 terbaca → ready', probe302.status === 'ready');
  const probeNetwork = await probeGoogleAuthorizeUrl(authorizeUrl, networkFailFetch);
  check(
    'probe: jaringan gagal → unavailable server_unreachable (bukan navigasi buta)',
    probeNetwork.status === 'unavailable' && probeNetwork.info.kind === 'server_unreachable'
  );
  const probe5xx = await probeGoogleAuthorizeUrl(authorizeUrl, async () => ({
    type: 'default',
    status: 503,
    text: async () => 'Service Unavailable',
  }));
  check(
    'probe: 5xx non-JSON → unavailable server_unreachable',
    probe5xx.status === 'unavailable' && probe5xx.info.kind === 'server_unreachable'
  );
  check('batas waktu probe terdefinisi positif', GOOGLE_AUTHORIZE_PROBE_TIMEOUT_MS > 0);

  // startGoogleOAuth: provider nonaktif → pesan di aplikasi, TANPA
  // navigasi keluar dan TANPA penanda kembali-dari-OAuth.
  let navigatedTo: string | null = null;
  const navigateSpy = (target: string) => {
    navigatedTo = target;
  };
  const startDisabled = await startGoogleOAuth({
    requestAuthorizeUrl: async () => ({ url: authorizeUrl }),
    fetchImpl: jsonErrorFetch,
    navigate: navigateSpy,
  });
  check(
    'start: provider nonaktif → gagal provider_disabled',
    !startDisabled.ok && startDisabled.info.kind === 'provider_disabled'
  );
  check('start: provider nonaktif → TIDAK navigasi keluar aplikasi', navigatedTo === null);
  check('start: provider nonaktif → penanda OAuth tidak dipasang', consumeOAuthReturnPending() === false);

  // Provider aktif → navigasi ke URL authorize + penanda dipasang.
  const startReady = await startGoogleOAuth({
    requestAuthorizeUrl: async () => ({ url: authorizeUrl }),
    fetchImpl: opaqueRedirectFetch,
    navigate: navigateSpy,
  });
  check('start: provider aktif → ok', startReady.ok === true);
  check('start: provider aktif → navigasi ke URL authorize', navigatedTo === authorizeUrl);
  check('start: provider aktif → penanda OAuth dipasang', consumeOAuthReturnPending() === true);

  // Kegagalan jaringan pemeriksaan → pesan jujur, tanpa navigasi.
  navigatedTo = null;
  const startNetwork = await startGoogleOAuth({
    requestAuthorizeUrl: async () => ({ url: authorizeUrl }),
    fetchImpl: networkFailFetch,
    navigate: navigateSpy,
  });
  check(
    'start: jaringan gagal → pesan jujur server_unreachable, tanpa navigasi',
    !startNetwork.ok && startNetwork.info.kind === 'server_unreachable' && navigatedTo === null
  );

  // Galat terstruktur dari signInWithOAuth → tanpa pemeriksaan URL.
  let fetchCalls = 0;
  const startError = await startGoogleOAuth({
    requestAuthorizeUrl: async () => ({
      url: null,
      error: { code: 'validation_failed', message: 'Unsupported provider: provider is not enabled', status: 400 },
    }),
    fetchImpl: async () => {
      fetchCalls++;
      return { type: 'opaqueredirect', status: 0 };
    },
    navigate: navigateSpy,
  });
  check(
    'start: galat signInWithOAuth → provider_disabled tanpa probe/navigasi',
    !startError.ok && startError.info.kind === 'provider_disabled' && fetchCalls === 0 && navigatedTo === null
  );

  // URL authorize tidak tersedia → provider_disabled, tanpa navigasi.
  const startNoUrl = await startGoogleOAuth({
    requestAuthorizeUrl: async () => ({ url: null }),
    fetchImpl: opaqueRedirectFetch,
    navigate: navigateSpy,
  });
  check(
    'start: URL tidak tersedia → provider_disabled, tanpa navigasi',
    !startNoUrl.ok && startNoUrl.info.kind === 'provider_disabled' && navigatedTo === null
  );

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

  // GOOGLEFIX (2026-12-09): kedua wrapper kini meminta URL authorize
  // dengan skipBrowserRedirect dan menyerahkannya ke startGoogleOAuth
  // (periksa-dulu-baru-navigasi). Pin lama "wrapper memasang
  // markOAuthReturnPending()" diganti: penanda dipasang di dalam
  // startGoogleOAuth tepat sebelum navigasi — terbukti perilaku di
  // bagian 3b, dan kontrak sumbernya dipin di bawah.
  check(
    'wrapper OAuth: provider google + redirectTo bersama + skipBrowserRedirect + startGoogleOAuth',
    svc.includes("provider: 'google'") &&
      svc.includes('redirectTo: googleOAuthRedirectTo()') &&
      svc.includes('skipBrowserRedirect: true') &&
      svc.includes('startGoogleOAuth({')
  );
  check(
    'AuthContext OAuth: redirectTo bersama + skipBrowserRedirect + startGoogleOAuth (bukan origin mentah)',
    ctx.includes('redirectTo: googleOAuthRedirectTo()') &&
      ctx.includes('skipBrowserRedirect: true') &&
      ctx.includes('startGoogleOAuth({') &&
      !ctx.includes('redirectTo: window.location.origin')
  );
  const shared = readFileSync(new URL('../components/auth/authFormShared.ts', import.meta.url), 'utf8');
  const startSlice = shared.slice(shared.indexOf('export async function startGoogleOAuth'));
  check(
    'bersama: probe memakai redirect manual + opaqueredirect = siap',
    shared.includes("redirect: 'manual'") && shared.includes("'opaqueredirect'")
  );
  check(
    'bersama: penanda OAuth dipasang di startGoogleOAuth sebelum navigasi',
    startSlice.includes('markOAuthReturnPending();') &&
      startSlice.indexOf('markOAuthReturnPending();') < startSlice.indexOf('navigate(probe.url)')
  );
  check(
    'bersama: navigasi hanya sesudah probe ready (unavailable kembali lebih dulu)',
    startSlice.includes("if (probe.status === 'unavailable') return") &&
      startSlice.indexOf("if (probe.status === 'unavailable') return") < startSlice.indexOf('navigate(probe.url)')
  );
  check(
    'bootstrap berjalan pada sesi pengguna (termasuk sesi Google)',
    ctx.includes('ensureWorkspaceBootstrap()') && ctx.includes('[enabled, user, bootstrapRetryNonce]') && ctx.includes('nextBootstrapRetryDelay')
  );
  check(
    'kartu: tombol Google tampil dengan label per mode',
    card.includes('googleAuthEnabled() && (') &&
      wired(card, 'landing.authx_google_signup', 'Daftar dengan Google') &&
      wired(card, 'landing.authx_google_signin', 'Masuk dengan Google')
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
      wired(panel, 'landing.authx_google_signup', 'Daftar dengan Google') &&
      wired(panel, 'landing.authx_google_signin', 'Masuk dengan Google')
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
      wired(card, 'landing.authx_err_already_registered', 'Email ini sudah terdaftar — silakan Masuk') &&
      wired(card, 'auth.lupa_password', 'Lupa password?') &&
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
      wired(panel, 'landing.authx_err_already_registered', 'Email ini sudah terdaftar — silakan Masuk') &&
      wired(panel, 'auth.lupa_password', 'Lupa password?') &&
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
    card.includes("' is-busy'") &&
      card.includes("' is-success'") &&
      card.includes('submitBtnContent') &&
      card.includes('btn-dots') &&
      wired(card, 'landing.authx_signing_up', 'Mendaftar') &&
      wired(card, 'landing.authx_otp_verifying', 'Memverifikasi')
  );
  check(
    'kartu: sukses hijau mendahului panel kode & masuk aplikasi',
    card.includes("runBtnSuccess(t('landing.authx_success'), () => {") &&
      card.includes("runBtnSuccess(t('landing.authx_success'), () => onSuccessLogin())") &&
      wired(card, 'landing.authx_success', 'Berhasil!') &&
      card.includes('setResendSuccess(true)') &&
      wired(card, 'landing.authx_resend_sent', 'Kode terkirim')
  );
  check(
    'panel: sukses hijau + keyframes + reduced-motion',
    panel.includes('primaryBtnSuccess') &&
      panel.includes('#16a34a') &&
      panel.includes('ezrabBtnCheckDraw') &&
      panel.includes('ezrabBtnDot') &&
      panel.includes('prefers-reduced-motion: reduce') &&
      panel.includes("runBtnSuccess(t('landing.authx_success')") &&
      wired(panel, 'landing.authx_success', 'Berhasil!')
  );

  /* ---- GOOGLELOADING: animasi loading tombol Google ---- */
  check(
    'label proses Google satu sumber (Menghubungkan ke Google)',
    GOOGLE_CONNECTING_LABEL === 'Menghubungkan ke Google' &&
      wired(card, 'landing.authx_google_connecting', 'Menghubungkan ke Google') &&
      wired(panel, 'landing.authx_google_connecting', 'Menghubungkan ke Google') &&
      idLanding.autherr_google_connecting === 'Menghubungkan ke Google'
  );
  check(
    'CSS: cincin spinner mengelilingi logo + shimmer tombol Google',
    css.includes('sacGoogleRingSpin') &&
      css.includes('.google-btn.is-busy .btn-icon-slot .btn-ring') &&
      css.includes('.google-btn.is-busy::after') &&
      css.includes('.google-btn.is-busy:disabled')
  );
  check(
    'CSS: logo Google tidak disembunyikan saat loading',
    !css.includes('.google-btn.is-busy .btn-icon-slot .btn-icon { opacity: 0')
  );
  check(
    'CSS: reduced-motion mematikan cincin + shimmer Google',
    css.includes(
      '.sac2-card .google-btn.is-busy::after,\n  .sac2-card .google-btn.is-busy .btn-icon-slot .btn-ring,'
    )
  );
  check(
    'kartu: tombol Google loading = cincin + label proses + titik, nonaktif saat sibuk',
    card.includes('btn-ring') &&
      card.includes('google-btn-label') &&
      card.includes('disabled={demoOnly || googleBusy || busy}') &&
      card.includes('aria-busy={googleBusy}')
  );
  check(
    'kartu: animasi Google berlanjut sampai navigasi (sibuk hanya mati saat gagal)',
    card.includes('signInWithGoogleOAuth().catch') &&
      card.slice(card.indexOf('const googleLogin'), card.indexOf('const handleSignOut')).includes('if (gErr)') &&
      !card.slice(card.indexOf('const googleLogin'), card.indexOf('const handleSignOut')).includes('finally')
  );
  check(
    'panel: tombol Google loading = cincin + shimmer + label proses, logo tetap tampil',
    panel.includes('ezrabGoogleRingSpin') &&
      panel.includes('ezrabBtnShimmer 1.15s') &&
      panel.includes('className="ezrab-btn-anim"') &&
      !panel.slice(panel.indexOf('onClick={googleLogin}'), panel.indexOf('onClick={googleLogin}') + 1600).includes('opacity: googleBusy ? 0 : 1')
  );
  check(
    'panel: tombol Google nonaktif saat sibuk + reduced-motion menaungi animasi',
    panel.includes('disabled={googleBusy || busy}') &&
      panel.includes('.ezrab-btn-anim, .ezrab-btn-anim * { animation: none !important; }')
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

main().catch((e) => {
  console.error('authGoogle: suite error', e);
  process.exit(1);
});
