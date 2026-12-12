/**
 * Tests: AUTHFIX2 — perbaikan login + daftar (2026-12-05).
 *
 * Verifies (tanpa jaringan / tanpa kredensial):
 * 1. Klasifikasi error jujur per kelas: server tak terjangkau (fetch
 *    gagal/DNS/5xx/status 0) TIDAK menyalahkan jaringan pengguna dan
 *    membawa aksi Coba Lagi; email terdaftar → arahkan Masuk;
 *    kredensial salah; 429 → tunggu; email belum terkonfirmasi →
 *    kirim ulang; sandi lemah → syarat tampil; captcha gagal.
 * 2. Kebijakan kata sandi: minimum 8, kekuatan bertingkat.
 * 3. Turnstile fail-safe: tanpa site key tidak ada widget/token;
 *    dengan site key token diteruskan ke signUp/signIn/reset/resend
 *    (kontrak sumber wrapper + AuthContext); akses env literal.
 * 4. Tombol Google selalu tampil (AUTHGOOGLE 2026-12-09; pin rinci
 *    di authGoogle.test.ts).
 * 5. Double-submit tertahan (penjaga ref + busy di kedua panel).
 * 6. Keadaan menunggu konfirmasi + kirim ulang tersedia di kedua panel.
 *
 * Run: npx tsx src/test/authFormFixes.test.ts
 */
import { readFileSync } from 'node:fs';
import { id as idDict } from '../i18n/dictionaries';
import {
  PASSWORD_MIN_LENGTH,
  authErrorInfoOf,
  classifyAuthError,
  friendlyAuthError,
  googleAuthEnabled,
  passwordStrength,
  toAuthFormError,
  turnstileSiteKey,
  validateNewPassword,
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

function main(): void {
  /* ---- 1. Klasifikasi error per kelas ---- */
  const fetchFail = classifyAuthError({ message: 'Failed to fetch', name: 'TypeError' });
  check('fetch gagal → server_unreachable', fetchFail.kind === 'server_unreachable');
  check('fetch gagal → aksi retry', fetchFail.action === 'retry');
  check(
    'fetch gagal → pesan server, bukan menyalahkan jaringan pengguna',
    fetchFail.message === 'Server login sedang tidak terjangkau. Coba lagi beberapa saat.' &&
      !fetchFail.message.toLowerCase().includes('jaringan anda')
  );
  check(
    'DNS mati → server_unreachable',
    classifyAuthError('net::ERR_NAME_NOT_RESOLVED').kind === 'server_unreachable'
  );
  check('5xx → server_unreachable', classifyAuthError({ message: 'Internal', status: 503 }).kind === 'server_unreachable');
  check('status 0 → server_unreachable', classifyAuthError({ message: '', status: 0 }).kind === 'server_unreachable');
  check(
    'AuthRetryableFetchError → server_unreachable',
    classifyAuthError({ message: 'fetch failed', name: 'AuthRetryableFetchError' }).kind === 'server_unreachable'
  );

  const exists = classifyAuthError({ code: 'user_already_exists', message: 'User already registered' });
  check('user_already_exists → already_registered', exists.kind === 'already_registered');
  check('already_registered → aksi switch_to_signin', exists.action === 'switch_to_signin');
  check(
    'pesan lama "User already registered" → already_registered',
    classifyAuthError('User already registered').kind === 'already_registered'
  );

  const cred = classifyAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' });
  check('invalid_credentials → kelas kredensial', cred.kind === 'invalid_credentials');
  check('kredensial salah → pesan persis', cred.message === 'Email atau kata sandi salah.');

  check('429 → rate_limited', classifyAuthError({ message: 'Too many', status: 429 }).kind === 'rate_limited');
  check(
    'over_request_rate_limit → rate_limited + sebut tunggu',
    classifyAuthError({ code: 'over_request_rate_limit' }).message.toLowerCase().includes('tunggu')
  );

  const unconfirmed = classifyAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed' });
  check('email_not_confirmed → kelas konfirmasi', unconfirmed.kind === 'email_not_confirmed');
  check('email_not_confirmed → aksi resend_confirmation', unconfirmed.action === 'resend_confirmation');

  const weak = classifyAuthError({ code: 'weak_password', message: 'Password should be at least 6 characters' });
  check('weak_password → kelas sandi lemah', weak.kind === 'weak_password');
  check('sandi lemah → syarat 8 tampil', weak.message.includes('8 karakter'));

  check('captcha_failed → kelas captcha', classifyAuthError({ code: 'captcha_failed' }).kind === 'captcha_failed');
  check(
    'provider mati → provider_disabled',
    classifyAuthError('provider is not enabled').kind === 'provider_disabled'
  );
  check(
    'sesi pemulihan hilang → session_expired jujur',
    classifyAuthError('Auth session missing!').kind === 'session_expired'
  );
  check(
    'pesan tak dikenal → unknown + retry',
    classifyAuthError('something odd').kind === 'unknown' && classifyAuthError('something odd').action === 'retry'
  );
  check(
    'friendlyAuthError(string) kompatibel pemanggil lama',
    friendlyAuthError('Invalid login credentials') === 'Email atau kata sandi salah.'
  );
  const wrapped = toAuthFormError({ message: 'Failed to fetch' });
  check(
    'AuthFormError membawa kind + message aman',
    wrapped.kind === 'server_unreachable' && wrapped.message.includes('Server login')
  );
  check(
    'authErrorInfoOf meneruskan AuthFormError',
    authErrorInfoOf(wrapped).kind === 'server_unreachable'
  );

  /* ---- 2. Kebijakan kata sandi ---- */
  check('minimum 8', PASSWORD_MIN_LENGTH === 8);
  check('7 karakter ditolak', validateNewPassword('abcdefg') !== null);
  check('8 karakter lolos', validateNewPassword('abcdefgh') === null);
  check('kosong ditolak dengan pesan isi', validateNewPassword('') === 'Isi kata sandi Anda.');
  check('kekuatan: kosong 0', passwordStrength('').score === 0);
  check('kekuatan: pendek 1 kelas = lemah', passwordStrength('abc').score === 1);
  check('kekuatan: 8+ dua kelas = sedang', passwordStrength('abcd1234').score === 2);
  check('kekuatan: 8+ tiga kelas = kuat', passwordStrength('Abcd1234').score === 3);
  check(
    'kekuatan menyebut yang kurang',
    passwordStrength('abc').missing.some((m) => m.includes('8 karakter'))
  );

  /* ---- 3. Flag env fail-safe (di tsx env kosong) ---- */
  check('tanpa env: site key kosong', turnstileSiteKey() === '');
  // AUTHGOOGLE 2026-12-09 (perintah owner): tombol Google SELALU
  // tampil — gerbang flag env dihapus; sebelum provider aktif klik
  // memberi pesan jujur provider_disabled (pin di authGoogle).
  check('Google selalu tampil (keputusan owner)', googleAuthEnabled() === true);

  /* ---- Kontrak sumber ---- */
  const shared = readFileSync(new URL('../components/auth/authFormShared.ts', import.meta.url), 'utf8');
  const svc = readFileSync(new URL('../services/supabaseClient.ts', import.meta.url), 'utf8');
  const ctx = readFileSync(new URL('../auth/AuthContext.tsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../components/auth/SlidingAuthCard.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../components/auth/SupabaseLoginPanel.tsx', import.meta.url), 'utf8');
  const widget = readFileSync(new URL('../components/auth/TurnstileWidget.tsx', import.meta.url), 'utf8');
  const viteCfg = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');

  check(
    // AUTHGOOGLE 2026-12-09: flag env Google dihapus (tombol selalu
    // tampil) — akses literal yang tersisa hanya Turnstile.
    'akses env literal Turnstile; flag Google sudah dihapus',
    shared.includes('import.meta.env?.VITE_TURNSTILE_SITE_KEY') &&
      !shared.includes('VITE_GOOGLE_AUTH_ENABLED')
  );
  check(
    'define Vite untuk env Turnstile',
    viteCfg.includes("'import.meta.env.VITE_TURNSTILE_SITE_KEY'")
  );
  check(
    'wrapper meneruskan captchaToken ke signIn/signUp/reset/resend',
    (svc.match(/captchaToken/g) || []).length >= 6 &&
      svc.includes('auth.resend({') &&
      svc.includes("type: 'signup'")
  );
  check(
    'AuthContext meneruskan captchaToken + resendConfirmation',
    ctx.includes('resendConfirmation') && (ctx.match(/captchaToken/g) || []).length >= 6
  );
  check(
    'widget tidak merender tanpa site key + skrip malas',
    widget.includes('if (!siteKey) return null') && widget.includes('render=explicit')
  );
  check(
    'kedua panel merender widget hanya dengan site key',
    card.includes('siteKey && !fieldsLocked') && panel.includes('{siteKey && (')
  );
  check(
    'token sekali pakai: reset sesudah percobaan di kedua panel',
    card.includes('setCaptchaReset((v) => v + 1)') && panel.includes('setCaptchaReset((v) => v + 1)')
  );
  check(
    // AUTHGOOGLE 2026-12-09: googleAuthEnabled kini kebijakan
    // "selalu tampil" satu sumber (bukan gerbang flag env).
    'tombol Google tampil di kedua panel (kebijakan selalu)',
    card.includes('googleAuthEnabled() && (') && panel.includes('googleAuthEnabled() && (')
  );
  check(
    'double-submit tertahan (ref + busy) di kedua panel',
    card.includes('submittingRef.current || busy') && panel.includes('submittingRef.current || busy')
  );
  check(
    // AUTHOTP 2026-12-08: konfirmasi kini KODE (keputusan owner) —
    // label kirim ulang berubah 'Kirim ulang email konfirmasi' →
    // 'Kirim ulang kode'; pin mengikuti label baru. i18n 2026-12-12:
    // label itu kini lewat kunci authx_resend_code (nilai id sama).
    'keadaan menunggu konfirmasi + kirim ulang di kedua panel',
    card.includes('awaitingConfirmation') &&
      panel.includes('awaitingConfirmation') &&
      wired(card, 'landing.authx_resend_code', 'Kirim ulang kode') &&
      wired(panel, 'landing.authx_resend_code', 'Kirim ulang kode')
  );
  check(
    'aksi error terklasifikasi tampil (retry/resend/switch)',
    card.includes("errorInfo?.action === 'retry'") &&
      card.includes("errorInfo?.action === 'resend_confirmation'") &&
      panel.includes("errorKind === 'email_not_confirmed'")
  );
  check(
    'kebijakan 8 dipakai panel (bukan 6)',
    !card.includes('password.length < 6') && !panel.includes('length < 6')
  );
  check(
    'sudah-terdaftar dari identities kosong ditangani',
    svc.includes('identities') && ctx.includes('alreadyRegistered')
  );
  check(
    'tidak ada pesan lama menyalahkan jaringan pengguna',
    !shared.includes('Periksa jaringan Anda')
  );
  // Nightly 2026-12-06: label "Lupa password??" (tanda tanya ganda) di
  // Preview #34 — kamus sudah memuat '?' dan template lama menambah satu
  // lagi. Pin: tidak ada panel yang menempelkan '?' ke lupa_password,
  // dan setiap nilai kamus lupa_password berakhir tepat satu '?'.
  check(
    'label lupa password tanpa tanda tanya ganda (kedua panel)',
    !card.includes("lupa_password')}?") && !panel.includes("lupa_password')}?")
  );
  const dict = readFileSync(new URL('../i18n/dictionaries.ts', import.meta.url), 'utf8');
  const lupaValues = [...dict.matchAll(/lupa_password:\s*'([^']*)'/g)].map((m) => m[1]);
  check(
    'nilai kamus lupa_password tanpa tanda tanya ganda di semua bahasa',
    lupaValues.length >= 2 &&
      lupaValues.every((v) => !v.includes('??') && !v.includes('？？')) &&
      lupaValues.some((v) => v === 'Lupa password?')
  );

  console.log(`authFormFixes: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
