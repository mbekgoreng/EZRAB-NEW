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
 * Tombol Google hanya tampil bila owner sudah mengaktifkan provider
 * Google di Supabase DAN memasang flag ini 'true' — tidak ada lagi
 * tombol jalan buntu (AUTHFIX2).
 */
export function googleAuthEnabled(): boolean {
  try {
    return (import.meta.env?.VITE_GOOGLE_AUTH_ENABLED || '').trim().toLowerCase() === 'true';
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Kebijakan kata sandi                                                */
/* ------------------------------------------------------------------ */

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
export function passwordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: '', missing: [`minimal ${PASSWORD_MIN_LENGTH} karakter`] };
  const missing: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) missing.push(`minimal ${PASSWORD_MIN_LENGTH} karakter`);
  const classes =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
  if (classes < 2) missing.push('campuran huruf, angka, atau simbol');
  if (password.length >= PASSWORD_MIN_LENGTH && classes >= 3) {
    return { score: 3, label: 'Kuat', missing: [] };
  }
  if (password.length >= PASSWORD_MIN_LENGTH && classes >= 2) {
    return { score: 2, label: 'Sedang', missing: [] };
  }
  return { score: 1, label: 'Lemah', missing };
}

/** Pesan validasi kata sandi baru, atau null bila lolos kebijakan. */
export function validateNewPassword(password: string): string | null {
  if (!password) return 'Isi kata sandi Anda.';
  if (password.length < PASSWORD_MIN_LENGTH)
    return `Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter.`;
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

const KIND_MESSAGES: Record<AuthErrorKind, { message: string; action: AuthErrorInfo['action'] }> = {
  server_unreachable: {
    message: 'Server login sedang tidak terjangkau. Coba lagi beberapa saat.',
    action: 'retry',
  },
  already_registered: {
    message: 'Email sudah terdaftar. Silakan masuk.',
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
  provider_disabled: { message: 'Login Google belum diaktifkan. Hubungi admin.', action: 'none' },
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
export function classifyAuthError(input: string | AuthErrorLike | null | undefined): AuthErrorInfo {
  const err: AuthErrorLike = typeof input === 'string' ? { message: input } : input ?? {};
  const code = (err.code || '').toLowerCase();
  const status = typeof err.status === 'number' ? err.status : undefined;
  const m = (err.message || '').toLowerCase();
  const name = (err.name || '').toLowerCase();

  const pick = (kind: AuthErrorKind): AuthErrorInfo => ({
    kind,
    message: KIND_MESSAGES[kind].message,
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
export function friendlyAuthError(input: string | AuthErrorLike): string {
  return classifyAuthError(input).message;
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
export function toAuthFormError(input: string | AuthErrorLike | null | undefined): AuthFormError {
  return new AuthFormError(classifyAuthError(input));
}

/** Info klasifikasi dari nilai error apa pun (AuthFormError diteruskan). */
export function authErrorInfoOf(error: unknown): AuthErrorInfo {
  if (error instanceof AuthFormError) {
    return { kind: error.kind, message: error.message, action: error.action, code: error.code, status: error.status };
  }
  if (error instanceof Error) return classifyAuthError({ message: error.message, name: error.name });
  return classifyAuthError(typeof error === 'string' ? error : undefined);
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

/** Jeda kirim ulang kode (detik) — pola cooldown yang sudah ada. */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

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
export function classifyOtpError(input: string | AuthErrorLike | null | undefined): AuthErrorInfo {
  const err: AuthErrorLike = typeof input === 'string' ? { message: input } : input ?? {};
  const code = (err.code || '').toLowerCase();
  const status = typeof err.status === 'number' ? err.status : undefined;
  const m = (err.message || '').toLowerCase();

  const pick = (kind: AuthErrorKind): AuthErrorInfo => ({
    kind,
    message: KIND_MESSAGES[kind].message,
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
  return classifyAuthError(err);
}
