/**
 * authFormShared — konstanta, klasifikasi error & kebijakan form bersama
 * untuk permukaan login email/kata sandi (SlidingAuthCard +
 * SupabaseLoginPanel + AuthContext), agar validasi dan pesan tidak
 * divergen antar-panel (audit login 2026-10-30, temuan T-1).
 *
 * AUTHFIX2 (2026-12-05): error auth diklasifikasikan per kelas dengan
 * pesan jujur — kegagalan server (fetch gagal/DNS/5xx) TIDAK lagi
 * menyalahkan jaringan pengguna; email belum terkonfirmasi dan server
 * tak terjangkau membawa aksi pemulihan (kirim ulang / coba lagi).
 */

export const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Tujuan redirect sesudah tautan email Supabase diklik (reset kata
 * sandi; konfirmasi pendaftaran kini memakai KODE OTP — keputusan
 * owner 2026-12-08 — jadi redirect ini tidak lagi menentukan alur
 * konfirmasi, tetapi tetap dikirim agar tautan cadangan provider
 * mendarat di tempat yang benar). Supabase menambahkan hash
 * sesi-nya sendiri ke URL ini; rute /masuk yang menerimanya (klien
 * mendeteksi sesi dari URL). Path relatif terhadap origin aplikasi,
 * SATU definisi untuk kedua wrapper Supabase — tanpa ini Supabase
 * jatuh ke Site URL mentah dan alur reset tidak punya halaman tujuan.
 */
export const AUTH_EMAIL_REDIRECT_PATH = '/masuk';

/** Origin aplikasi saat ini ('' di luar browser/SSR). */
export function authRedirectOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

/** URL redirect email lengkap, atau undefined di luar browser. */
export function authEmailRedirectTo(): string | undefined {
  const origin = authRedirectOrigin();
  return origin ? `${origin}${AUTH_EMAIL_REDIRECT_PATH}` : undefined;
}

/* ------------------------------------------------------------------ */
/* Flag env form auth (akses literal — pelajaran Push #33)             */
/* ------------------------------------------------------------------ */

/**
 * Site key Cloudflare Turnstile. WAJIB akses literal
 * `import.meta.env.<KEY>` agar define Vite menggantinya di build
 * produksi (akses lewat variabel tidak ter-inline — terbukti Fase 0).
 * Kosong = captcha nonaktif, form bekerja persis seperti sebelumnya.
 */
export function turnstileSiteKey(): string {
  try {
    return (import.meta.env?.VITE_TURNSTILE_SITE_KEY || '').trim();
  } catch {
    return '';
  }
}

/**
 * AUTHGOOGLE (keputusan owner 2026-12-09): tombol Google SELALU
 * tampil di panel Masuk & Daftar. Gerbang flag env lama (AUTHFIX2)
 * dihapus — sebelum provider
 * Google diaktifkan di Supabase, klik tombol menghasilkan pesan
 * jujur kelas provider_disabled ("Masuk dengan Google belum
 * aktif…"), bukan tombol yang hilang. Fungsi dipertahankan sebagai
 * satu sumber kebijakan tampil agar kedua panel tidak divergen.
 */
export function googleAuthEnabled(): boolean {
  return true;
}

/* ------------------------------------------------------------------ */
/* Masuk/Daftar dengan Google (OAuth)                                  */
/* ------------------------------------------------------------------ */

/** Path tujuan sesudah Google mengembalikan pengguna (rute /masuk
 *  yang menerima sesi dari URL). */
export const GOOGLE_OAUTH_REDIRECT_PATH = '/masuk';

/** Label proses tombol Google selama probe provider berjalan
 *  (perintah owner 2026-12-11: animasi loading Google) — satu
 *  sumber untuk kedua panel agar tidak divergen. */
export const GOOGLE_CONNECTING_LABEL = 'Menghubungkan ke Google';

/** Kunci kamus label di atas — pemanggil ber-hook memakai
 *  t(GOOGLE_CONNECTING_LABEL_KEY); konstanta teks lama tetap ada
 *  untuk pemanggil tanpa i18n. */
export const GOOGLE_CONNECTING_LABEL_KEY = 'landing.autherr_google_connecting';

/**
 * URL redirect OAuth lengkap mengikuti origin host yang sedang
 * dipakai (Preview per-deployment maupun ezrab.site) — tidak pernah
 * hardcode satu host, agar kembali dari Google selalu mendarat di
 * host yang sama dengan yang memulai.
 */
export function googleOAuthRedirectTo(): string | undefined {
  const origin = authRedirectOrigin();
  return origin ? `${origin}${GOOGLE_OAUTH_REDIRECT_PATH}` : undefined;
}

/** Kunci sessionStorage penanda "sedang kembali dari OAuth" — kartu
 *  auth memakainya untuk langsung masuk aplikasi sesudah sesi
 *  terbentuk, bukan berhenti di keadaan "Sudah masuk". */
export const OAUTH_RETURN_FLAG_KEY = 'ezrab_after_oauth';

/** Tandai bahwa alur OAuth baru dimulai (sebelum redirect ke Google). */
export function markOAuthReturnPending(): void {
  try {
    sessionStorage.setItem(OAUTH_RETURN_FLAG_KEY, '1');
  } catch {
    /* storage tak tersedia — kembali dari OAuth tetap dikenali sesi */
  }
}

/** Baca + hapus penanda kembali-dari-OAuth (sekali pakai). */
export function consumeOAuthReturnPending(): boolean {
  try {
    const v = sessionStorage.getItem(OAUTH_RETURN_FLAG_KEY);
    if (v) sessionStorage.removeItem(OAUTH_RETURN_FLAG_KEY);
    return v === '1';
  } catch {
    return false;
  }
}

/**
 * Baca error OAuth yang dikembalikan provider lewat URL (query atau
 * hash: error/error_description/error_code) menjadi info
 * terklasifikasi — mis. provider Google belum diaktifkan di
 * Supabase kembali sebagai "Unsupported provider: provider is not
 * enabled". Null bila URL tidak membawa error OAuth.
 */
export function oauthReturnErrorInfo(search: string, hash: string, t?: AuthTranslate): AuthErrorInfo | null {
  const fromParams = (raw: string): URLSearchParams =>
    new URLSearchParams(raw.replace(/^[#?]/, ''));
  const qs = fromParams(search || '');
  const hs = fromParams(hash || '');
  const get = (k: string) => qs.get(k) || hs.get(k) || '';
  const description = get('error_description');
  const code = get('error_code') || get('error');
  if (!description && !code) return null;
  return classifyAuthError({ message: description || code, code: code || undefined }, t);
}

/**
 * Nama tampil pengguna: nama profil (Google mengisi
 * user_metadata.full_name/name) bila tersedia, selain itu email.
 * Pengguna Google baru tidak pernah diarahkan ke panel kode —
 * email Google sudah terverifikasi oleh provider.
 */
export function displayNameOfUser(
  user:
    | { email?: string | null; user_metadata?: Record<string, unknown> | null }
    | null
    | undefined,
): string | null {
  if (!user) return null;
  const meta = user.user_metadata || {};
  const name = meta.full_name ?? meta.name ?? meta.display_name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  return user.email ?? null;
}

/* ------------------------------------------------------------------ */
/* GOOGLEFIX (2026-12-09): periksa URL authorize sebelum navigasi      */
/* ------------------------------------------------------------------ */

/**
 * Kegagalan live Push #49: signInWithOAuth tanpa skipBrowserRedirect
 * menavigasikan halaman penuh ke /auth/v1/authorize; provider yang
 * belum aktif dibalas Supabase sebagai halaman JSON mentah
 * ("Unsupported provider: provider is not enabled") sehingga
 * pengguna keluar aplikasi dan pesan jujur tidak pernah tampil.
 *
 * Perbaikan: minta URL authorize dengan skipBrowserRedirect, lalu
 * PERIKSA URL itu lebih dulu (fetch redirect manual):
 * - redirect (opaqueredirect / 3xx) → provider aktif → navigasi.
 * - respons JSON galat (mis. 400 validation_failed) → provider
 *   belum aktif → pesan jujur di aplikasi, TANPA navigasi keluar.
 * - kegagalan jaringan pemeriksaan → pesan jujur server tak
 *   terjangkau, TANPA navigasi buta.
 */
export interface GoogleAuthorizeProbeResponse {
  type?: string;
  status: number;
  text?: () => Promise<string>;
}

export type GoogleAuthorizeFetch = (
  input: string,
  init?: { method?: string; redirect?: string },
) => Promise<GoogleAuthorizeProbeResponse>;

export type GoogleAuthorizeProbe =
  | { status: 'ready'; url: string }
  | { status: 'unavailable'; info: AuthErrorInfo };

/** Batas waktu pemeriksaan URL authorize (ms). */
export const GOOGLE_AUTHORIZE_PROBE_TIMEOUT_MS = 8000;

function defaultAuthorizeFetch(
  input: string,
  init?: { method?: string; redirect?: string },
): Promise<GoogleAuthorizeProbeResponse> {
  return fetch(input, init as RequestInit);
}

/**
 * Klasifikasikan badan JSON galat authorize Supabase
 * ({code, error_code, msg} / {error, error_description}) menjadi
 * info jujur — pola pesan provider menang atas code
 * validation_failed (provider_disabled, bukan invalid_email).
 */
function classifyAuthorizeErrorBody(body: unknown, status: number, t?: AuthTranslate): AuthErrorInfo {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    const message = [b.msg, b.message, b.error_description, b.error].find(
      (v): v is string => typeof v === 'string' && v.trim() !== '',
    );
    const code = [b.error_code, b.code].find(
      (v): v is string => typeof v === 'string' && v.trim() !== '',
    );
    if (message || code) return classifyAuthError({ message, code, status }, t);
  }
  return classifyAuthError({ status }, t);
}

/**
 * Periksa URL authorize Google tanpa meninggalkan aplikasi:
 * redirect berarti Supabase meneruskan ke Google (provider aktif);
 * selain itu badan galatnya diklasifikasikan jujur.
 */
export async function probeGoogleAuthorizeUrl(
  url: string,
  fetchImpl: GoogleAuthorizeFetch = defaultAuthorizeFetch,
  timeoutMs: number = GOOGLE_AUTHORIZE_PROBE_TIMEOUT_MS,
  t?: AuthTranslate,
): Promise<GoogleAuthorizeProbe> {
  let response: GoogleAuthorizeProbeResponse;
  try {
    response = await Promise.race([
      fetchImpl(url, { method: 'GET', redirect: 'manual' }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Failed to fetch')), timeoutMs),
      ),
    ]);
  } catch (e) {
    // Jaringan pemeriksaan gagal (termasuk timeout) — jangan
    // navigasi buta; pesan jujur server tak terjangkau.
    return { status: 'unavailable', info: classifyAuthError(e as Error, t) };
  }
  // Redirect = provider aktif. Lintas-origin dengan redirect manual
  // tampil sebagai opaqueredirect (status 0); 3xx terbaca bila
  // se-origin/CORS mengizinkan.
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    return { status: 'ready', url };
  }
  let info: AuthErrorInfo;
  try {
    const raw = response.text ? await response.text() : '';
    info = classifyAuthorizeErrorBody(raw ? JSON.parse(raw) : null, response.status, t);
  } catch {
    info = classifyAuthError({ status: response.status }, t);
  }
  return { status: 'unavailable', info };
}

export interface GoogleOAuthStartDeps {
  /** Minta URL authorize via signInWithOAuth skipBrowserRedirect. */
  requestAuthorizeUrl: () => Promise<{ url?: string | null; error?: AuthErrorLike | null }>;
  fetchImpl?: GoogleAuthorizeFetch;
  navigate?: (url: string) => void;
  /** Penerjemah opsional untuk pesan kegagalan (landing.autherr_*). */
  t?: AuthTranslate;
}

/**
 * Mulai alur Google TANPA meninggalkan aplikasi sebelum provider
 * terbukti aktif: minta URL authorize → periksa → navigasi hanya
 * bila siap. Penanda kembali-dari-OAuth dipasang tepat sebelum
 * navigasi (bukan saat provider ternyata belum aktif).
 */
export async function startGoogleOAuth(
  deps: GoogleOAuthStartDeps,
): Promise<{ ok: true } | { ok: false; info: AuthErrorInfo }> {
  let requested: { url?: string | null; error?: AuthErrorLike | null };
  try {
    requested = await deps.requestAuthorizeUrl();
  } catch (e) {
    return { ok: false, info: classifyAuthError(e as Error, deps.t) };
  }
  if (requested.error) return { ok: false, info: classifyAuthError(requested.error, deps.t) };
  if (!requested.url) {
    // URL authorize tidak tersedia tanpa galat terstruktur —
    // perlakukan sebagai provider belum aktif (jalur email tetap
    // ditawarkan), bukan navigasi buta.
    return { ok: false, info: classifyAuthError({ code: 'provider_disabled' }, deps.t) };
  }
  const probe = await probeGoogleAuthorizeUrl(requested.url, deps.fetchImpl, GOOGLE_AUTHORIZE_PROBE_TIMEOUT_MS, deps.t);
  if (probe.status === 'unavailable') return { ok: false, info: probe.info };
  markOAuthReturnPending();
  const navigate =
    deps.navigate ??
    ((target: string) => {
      if (typeof window !== 'undefined') window.location.assign(target);
    });
  navigate(probe.url);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Kebijakan kata sandi                                                */
/* ------------------------------------------------------------------ */

/**
 * Penerjemah opsional dari useI18n().t. Semua fungsi pesan di berkas
 * ini menerima parameter `t` OPSIONAL di posisi terakhir: tanpa `t`
 * perilaku + teks Indonesia PERSIS seperti sebelumnya (pemanggil lama
 * tidak berubah); dengan `t`, pesan diambil dari kamus landing.pw_* /
 * landing.autherr_* ({count} diinterpolasi di sini).
 */
export type AuthTranslate = (key: string) => string;

/** Minimum kata sandi baru (daftar & reset). Masuk TIDAK dibatasi —
 *  akun lama berkata sandi lebih pendek tetap bisa masuk. */
export const PASSWORD_MIN_LENGTH = 8;

export interface PasswordStrength {
  /** 0 = kosong, 1 = lemah, 2 = sedang, 3 = kuat. */
  score: 0 | 1 | 2 | 3;
  label: string;
  /** Syarat yang belum terpenuhi (untuk petunjuk inline). */
  missing: string[];
}

/** Penilai kekuatan sederhana tanpa library: panjang + keragaman kelas. */
export function passwordStrength(password: string, t?: AuthTranslate): PasswordStrength {
  const missingMin = t
    ? t('landing.pw_missing_min').replace('{count}', String(PASSWORD_MIN_LENGTH))
    : `minimal ${PASSWORD_MIN_LENGTH} karakter`;
  if (!password) return { score: 0, label: '', missing: [missingMin] };
  const missing: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) missing.push(missingMin);
  const classes =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
  if (classes < 2) missing.push(t ? t('landing.pw_missing_mix') : 'campuran huruf, angka, atau simbol');
  if (password.length >= PASSWORD_MIN_LENGTH && classes >= 3) {
    return { score: 3, label: t ? t('landing.pw_strong') : 'Kuat', missing: [] };
  }
  if (password.length >= PASSWORD_MIN_LENGTH && classes >= 2) {
    return { score: 2, label: t ? t('landing.pw_medium') : 'Sedang', missing: [] };
  }
  return { score: 1, label: t ? t('landing.pw_weak') : 'Lemah', missing };
}

/** Pesan validasi kata sandi baru, atau null bila lolos kebijakan. */
export function validateNewPassword(password: string, t?: AuthTranslate): string | null {
  if (!password) return t ? t('landing.pw_empty') : 'Isi kata sandi Anda.';
  if (password.length < PASSWORD_MIN_LENGTH)
    return t
      ? t('landing.pw_too_short').replace('{count}', String(PASSWORD_MIN_LENGTH))
      : `Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter.`;
  return null;
}

/* ------------------------------------------------------------------ */
/* Klasifikasi error auth                                              */
/* ------------------------------------------------------------------ */

export type AuthErrorKind =
  | 'server_unreachable'
  | 'already_registered'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'email_not_confirmed'
  | 'otp_invalid'
  | 'otp_expired'
  | 'weak_password'
  | 'captcha_failed'
  | 'provider_disabled'
  | 'invalid_email'
  | 'session_expired'
  | 'unknown';

export interface AuthErrorInfo {
  kind: AuthErrorKind;
  /** Pesan aman berbahasa Indonesia untuk pengguna. */
  message: string;
  /** Aksi pemulihan yang ditawarkan UI. */
  action: 'retry' | 'resend_confirmation' | 'switch_to_signin' | 'none';
  /** Kode provider asli (tidak ditampilkan mentah ke pengguna). */
  code?: string;
  status?: number;
}

/** Bentuk minimal error provider yang bisa diklasifikasikan. */
export interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
}

/** Kunci kamus per kelas error (landing.autherr_*); weak_password
 *  membawa {count} = PASSWORD_MIN_LENGTH. */
const KIND_MESSAGE_KEYS: Record<AuthErrorKind, string> = {
  server_unreachable: 'landing.autherr_server_unreachable',
  already_registered: 'landing.autherr_already_registered',
  invalid_credentials: 'landing.autherr_invalid_credentials',
  rate_limited: 'landing.autherr_rate_limited',
  email_not_confirmed: 'landing.autherr_email_not_confirmed',
  otp_invalid: 'landing.autherr_otp_invalid',
  otp_expired: 'landing.autherr_otp_expired',
  weak_password: 'landing.autherr_weak_password',
  captcha_failed: 'landing.autherr_captcha_failed',
  provider_disabled: 'landing.autherr_provider_disabled',
  invalid_email: 'landing.autherr_invalid_email',
  session_expired: 'landing.autherr_session_expired',
  unknown: 'landing.autherr_unknown',
};

/** Pesan kelas error: terjemahan bila `t` diberikan, selain itu teks
 *  Indonesia bawaan KIND_MESSAGES persis seperti sebelumnya. */
function kindMessage(kind: AuthErrorKind, t?: AuthTranslate): string {
  if (!t) return KIND_MESSAGES[kind].message;
  return t(KIND_MESSAGE_KEYS[kind]).replace('{count}', String(PASSWORD_MIN_LENGTH));
}

const KIND_MESSAGES: Record<AuthErrorKind, { message: string; action: AuthErrorInfo['action'] }> = {
  server_unreachable: {
    message: 'Server login sedang tidak terjangkau. Coba lagi beberapa saat.',
    action: 'retry',
  },
  already_registered: {
    // Nada informasi, bukan kesalahan pengguna (owner 2026-12-09):
    // UI menyajikannya sebagai pemberitahuan netral + aksi Masuk
    // dan tautan Lupa password, bukan kotak error.
    message: 'Email ini sudah terdaftar — silakan Masuk',
    action: 'switch_to_signin',
  },
  invalid_credentials: { message: 'Email atau kata sandi salah.', action: 'none' },
  rate_limited: {
    message: 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.',
    action: 'retry',
  },
  email_not_confirmed: {
    message: 'Email belum dikonfirmasi. Masukkan kode konfirmasi dari email Anda, atau kirim ulang kode.',
    action: 'resend_confirmation',
  },
  otp_invalid: {
    message: 'Kode konfirmasi salah. Periksa kode 6 digit di email Anda, lalu coba lagi.',
    action: 'none',
  },
  otp_expired: {
    message: 'Kode salah atau sudah kedaluwarsa. Masukkan kode terbaru dari email Anda, atau kirim ulang kode.',
    action: 'resend_confirmation',
  },
  weak_password: {
    message: `Kata sandi tidak memenuhi syarat (minimal ${PASSWORD_MIN_LENGTH} karakter, campur huruf dan angka).`,
    action: 'none',
  },
  captcha_failed: {
    message: 'Verifikasi keamanan gagal. Selesaikan verifikasi, lalu coba lagi.',
    action: 'retry',
  },
  provider_disabled: {
    message: 'Masuk dengan Google belum aktif. Gunakan email dan kata sandi untuk saat ini.',
    action: 'none',
  },
  invalid_email: { message: 'Format email tidak valid.', action: 'none' },
  session_expired: {
    message: 'Tautan sudah kedaluwarsa. Minta tautan baru, lalu coba lagi.',
    action: 'retry',
  },
  unknown: { message: 'Gagal autentikasi. Coba lagi.', action: 'retry' },
};

/**
 * Klasifikasikan error auth provider (Supabase AuthError / Error /
 * string) ke kelas + pesan jujur. Urutan: kode terstruktur dulu,
 * lalu status HTTP, lalu pola pesan. Kegagalan fetch/DNS/5xx =
 * server_unreachable — TIDAK pernah menyalahkan jaringan pengguna.
 */
export function classifyAuthError(input: string | AuthErrorLike | null | undefined, t?: AuthTranslate): AuthErrorInfo {
  const err: AuthErrorLike = typeof input === 'string' ? { message: input } : input ?? {};
  const code = (err.code || '').toLowerCase();
  const status = typeof err.status === 'number' ? err.status : undefined;
  const m = (err.message || '').toLowerCase();
  const name = (err.name || '').toLowerCase();

  const pick = (kind: AuthErrorKind): AuthErrorInfo => ({
    kind,
    message: kindMessage(kind, t),
    action: KIND_MESSAGES[kind].action,
    ...(code ? { code } : {}),
    ...(status !== undefined ? { status } : {}),
  });

  // 1. Kode terstruktur Supabase Auth.
  if (code === 'user_already_exists' || code === 'email_exists') return pick('already_registered');
  if (code === 'invalid_credentials') return pick('invalid_credentials');
  if (code === 'email_not_confirmed') return pick('email_not_confirmed');
  if (code === 'weak_password') return pick('weak_password');
  if (code === 'captcha_failed') return pick('captcha_failed');
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit')
    return pick('rate_limited');
  if (code === 'provider_disabled' || code === 'oauth_provider_not_supported')
    return pick('provider_disabled');
  // AUTHGOOGLE: provider OAuth belum diaktifkan kembali dari Supabase
  // sebagai code 'validation_failed' + pesan "Unsupported provider:
  // provider is not enabled" — pola pesan provider WAJIB menang atas
  // code validation_failed agar tidak salah kelas invalid_email.
  if (
    m.includes('provider is not enabled') ||
    m.includes('provider not enabled') ||
    m.includes('unsupported provider') ||
    m.includes('oauth provider')
  )
    return pick('provider_disabled');
  if (code === 'validation_failed' || code === 'email_address_invalid') return pick('invalid_email');
  if (code === 'otp_expired' || code === 'flow_state_expired') return pick('session_expired');

  // 2. Status HTTP.
  if (status === 429) return pick('rate_limited');
  if (status !== undefined && status >= 500) return pick('server_unreachable');
  if (status === 0) return pick('server_unreachable');

  // 3. Kegagalan jaringan/fetch (termasuk AuthRetryableFetchError dan
  //    TypeError "Failed to fetch" saat host tidak terjangkau/DNS mati).
  if (
    name.includes('authretryablefetcherror') ||
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('network request failed') ||
    m.includes('load failed') ||
    m.includes('dns') ||
    m.includes('err_name_not_resolved') ||
    m.includes('econnrefused') ||
    m.includes('fetch failed')
  ) {
    return pick('server_unreachable');
  }

  // 4. Pola pesan provider.
  if (m.includes('invalid login credentials')) return pick('invalid_credentials');
  if (m.includes('email not confirmed')) return pick('email_not_confirmed');
  if (m.includes('user already registered') || m.includes('already exists') || m.includes('already registered'))
    return pick('already_registered');
  if (m.includes('rate limit') || m.includes('too many requests')) return pick('rate_limited');
  if (m.includes('captcha')) return pick('captcha_failed');
  if (m.includes('provider is not enabled') || m.includes('unsupported provider'))
    return pick('provider_disabled');
  if (m.includes('unable to validate email') || m.includes('invalid email') || m.includes('email address is invalid'))
    return pick('invalid_email');
  if (m.includes('auth session missing') || m.includes('session missing') || m.includes('token has expired') || m.includes('otp expired'))
    return pick('session_expired');
  if (m.includes('password')) return pick('weak_password');

  return pick('unknown');
}

/**
 * AUTH-09: pesan error provider TIDAK ditampilkan mentah ke pengguna —
 * petakan ke pesan aman berbahasa Indonesia. Menerima string pesan
 * (kompatibel pemanggil lama) atau objek error terstruktur.
 */
export function friendlyAuthError(input: string | AuthErrorLike, t?: AuthTranslate): string {
  return classifyAuthError(input, t).message;
}

/** Error auth terklasifikasi yang tetap berperilaku seperti Error
 *  (`.message` = pesan aman) agar pemanggil lama tidak berubah. */
export class AuthFormError extends Error {
  readonly kind: AuthErrorKind;
  readonly action: AuthErrorInfo['action'];
  readonly code?: string;
  readonly status?: number;

  constructor(info: AuthErrorInfo) {
    super(info.message);
    this.name = 'AuthFormError';
    this.kind = info.kind;
    this.action = info.action;
    this.code = info.code;
    this.status = info.status;
  }
}

/** Bungkus error provider apa pun menjadi AuthFormError terklasifikasi. */
export function toAuthFormError(input: string | AuthErrorLike | null | undefined, t?: AuthTranslate): AuthFormError {
  return new AuthFormError(classifyAuthError(input, t));
}

/** Info klasifikasi dari nilai error apa pun (AuthFormError diteruskan). */
export function authErrorInfoOf(error: unknown, t?: AuthTranslate): AuthErrorInfo {
  if (error instanceof AuthFormError) {
    return { kind: error.kind, message: error.message, action: error.action, code: error.code, status: error.status };
  }
  if (error instanceof Error) {
    // AUTHGOOGLE (diagnosa live 2026-12-09): Error provider Supabase
    // membawa code/status sebagai properti — jangan buang, atau
    // klasifikasi jatuh ke unknown ("Gagal autentikasi" umum).
    const like = error as Error & AuthErrorLike;
    return classifyAuthError({ message: error.message, name: error.name, code: like.code, status: like.status }, t);
  }
  if (error && typeof error === 'object') {
    // Objek error terstruktur polos (mis. { code: 'user_already_exists' }
    // dari deteksi signup berulang) — klasifikasikan apa adanya.
    // Sebelumnya objek seperti ini dibuang menjadi undefined →
    // unknown, penyebab pesan umum pada signup email terdaftar.
    const like = error as AuthErrorLike;
    if (like.code || like.message || like.status !== undefined || like.name) return classifyAuthError(like, t);
  }
  return classifyAuthError(typeof error === 'string' ? error : undefined, t);
}

/**
 * Deteksi signup BERULANG anti-enumerasi Supabase: dengan Confirm
 * email aktif, mendaftar lagi memakai email yang sudah terdaftar
 * dibalas HTTP 200 (event user_repeated_signup — terbukti log live
 * 2026-12-09 01:36:07 & 01:37:58 WIB) dengan pengguna semu tanpa
 * sesi dan identities KOSONG, tanpa pengiriman konfirmasi baru.
 * Signup yang benar-benar baru mengembalikan identities berisi
 * identitas email. Kasus berulang diarahkan ke Masuk/reset —
 * TIDAK PERNAH ke panel kode (tidak ada kode baru yang dikirim).
 */
export function isRepeatedSignupUser(
  user: { identities?: unknown[] | null } | null | undefined,
): boolean {
  return !!user && Array.isArray(user.identities) && user.identities.length === 0;
}

/* ------------------------------------------------------------------ */
/* Konfirmasi email dengan KODE (keputusan owner 2026-12-08)           */
/* ------------------------------------------------------------------ */

/** Jumlah digit kode konfirmasi email (OTP Supabase). */
export const OTP_CODE_LENGTH = 6;

/** Masa berlaku kode konfirmasi — teks UI & templat email. Nilai
 *  sebenarnya diatur owner di dashboard Supabase (Email OTP
 *  expiration 86400 detik); konstanta ini hanya label jujurnya. */
export const OTP_VALIDITY_LABEL = '1 hari';

/** Kunci kamus label masa berlaku di atas (pola sama seperti
 *  GOOGLE_CONNECTING_LABEL_KEY). */
export const OTP_VALIDITY_LABEL_KEY = 'landing.autherr_otp_validity';

/** Jeda kirim ulang kode (detik) — pola cooldown yang sudah ada. */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

/** Durasi keadaan sukses hijau pada tombol kirim auth (ms) sebelum
 *  beralih ke keadaan berikutnya (perintah owner 2026-12-09). */
export const AUTH_BTN_SUCCESS_MS = 900;

/** Bersihkan masukan kode: hanya digit, maksimal OTP_CODE_LENGTH. */
export function normalizeOtpInput(raw: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, OTP_CODE_LENGTH);
}

/** True bila kode sudah lengkap OTP_CODE_LENGTH digit. */
export function isCompleteOtp(code: string): boolean {
  return normalizeOtpInput(code).length === OTP_CODE_LENGTH;
}

/**
 * Klasifikasikan error verifikasi kode (verifyOtp). Provider
 * menggabungkan kode salah & kedaluwarsa dalam satu kode
 * 'otp_expired' ("Token has expired or is invalid"), jadi pesan
 * kelas otp_expired menyebut keduanya secara jujur dan menawarkan
 * kirim ulang; pola "invalid" murni tanpa "expired" = otp_invalid.
 * Error non-kode (rate limit, server tak terjangkau) diteruskan ke
 * klasifikasi umum agar pesannya tetap jujur.
 */
export function classifyOtpError(input: string | AuthErrorLike | null | undefined, t?: AuthTranslate): AuthErrorInfo {
  const err: AuthErrorLike = typeof input === 'string' ? { message: input } : input ?? {};
  const code = (err.code || '').toLowerCase();
  const status = typeof err.status === 'number' ? err.status : undefined;
  const m = (err.message || '').toLowerCase();

  const pick = (kind: AuthErrorKind): AuthErrorInfo => ({
    kind,
    message: kindMessage(kind, t),
    action: KIND_MESSAGES[kind].action,
    ...(code ? { code } : {}),
    ...(status !== undefined ? { status } : {}),
  });

  if (code === 'otp_expired' || m.includes('expired')) return pick('otp_expired');
  if (
    m.includes('invalid') &&
    (m.includes('token') || m.includes('otp') || m.includes('code') || m.includes('kode'))
  ) {
    return pick('otp_invalid');
  }
  if (code === 'otp_invalid' || code === 'invalid_otp') return pick('otp_invalid');
  return classifyAuthError(err, t);
}
