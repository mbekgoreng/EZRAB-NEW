import type { SupabaseClient, User, Session } from '@supabase/supabase-js';
import { isSupabaseReadyForAuth } from '../auth/authMode';
import { getSupabaseClient as getSharedSupabaseClient } from '../lib/supabase';
import {
  AuthFormError,
  authEmailRedirectTo,
  classifyOtpError,
  googleOAuthRedirectTo,
  isRepeatedSignupUser,
  startGoogleOAuth,
  toAuthFormError,
} from '../components/auth/authFormShared';

export function isSupabaseConfigured(): boolean {
  // AUTH-08 (audit 2026-10-29): satu sumber kebenaran untuk "apakah
  // Supabase terkonfigurasi" — cek ketat yang sama seperti authMode
  // (URL https:// + key cukup panjang), dipakai semua modul.
  return isSupabaseReadyForAuth();
}

/**
 * Klien TUNGGAL (perbaikan 2026-12-09): modul ini TIDAK lagi membuat
 * createClient sendiri. Dua singleton (services vs lib) membuat
 * AuthContext tidak pernah mendengar login yang terjadi lewat
 * SlidingAuthCard pada tab yang sama (event storage tidak menyala di
 * tab asal) sehingga bootstrap workspace/SUPER_ADMIN tidak pernah
 * terpanggil pasca-login SPA. Semua pemanggil kini berbagi instance
 * lib/supabase yang sama — satu sesi, satu aliran event auth.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  return getSharedSupabaseClient();
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getUser();
    return data.user || null;
  } catch {
    return null;
  }
}

const NOT_CONFIGURED = 'Konfigurasi Supabase tidak ditemukan atau belum valid.';

/** Opsi bersama panggilan auth: token Turnstile (bila captcha aktif). */
export interface AuthCallOptions {
  captchaToken?: string;
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
  options?: AuthCallOptions
): Promise<{
  user: User | null;
  session: Session | null;
  error: AuthFormError | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { user: null, session: null, error: toAuthFormError(NOT_CONFIGURED) };
  }
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
      ...(options?.captchaToken ? { options: { captchaToken: options.captchaToken } } : {}),
    });
    return {
      user: data.user,
      session: data.session,
      error: error ? toAuthFormError(error) : null,
    };
  } catch (e) {
    // Fetch yang melempar (host tak terjangkau/DNS mati) diklasifikasikan
    // server_unreachable — bukan lagi menyalahkan jaringan pengguna.
    return { user: null, session: null, error: toAuthFormError(e as Error) };
  }
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  fullName?: string,
  options?: AuthCallOptions
): Promise<{
  user: User | null;
  session: Session | null;
  error: AuthFormError | null;
  /** True bila akun menunggu konfirmasi email (belum ada sesi). */
  needsConfirmation: boolean;
  /** True bila email sudah terdaftar (identitas kosong dari provider). */
  alreadyRegistered: boolean;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: toAuthFormError(NOT_CONFIGURED),
      needsConfirmation: false,
      alreadyRegistered: false,
    };
  }
  try {
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: authEmailRedirectTo(),
        ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
        data: {
          full_name: fullName || '',
        },
      },
    });
    // Konfirmasi email aktif + email sudah terdaftar: provider
    // mengembalikan user semu dengan identities kosong (anti-enumerasi
    // di sisi provider). UI mengarahkannya ke Masuk secara jujur.
    const alreadyRegistered = !error && isRepeatedSignupUser(data.user);
    return {
      user: data.user,
      session: data.session,
      error: error ? toAuthFormError(error) : null,
      needsConfirmation: !error && !alreadyRegistered && !!data.user && !data.session,
      alreadyRegistered,
    };
  } catch (e) {
    return {
      user: null,
      session: null,
      error: toAuthFormError(e as Error),
      needsConfirmation: false,
      alreadyRegistered: false,
    };
  }
}

/**
 * Verifikasi kode konfirmasi pendaftaran (OTP 6 digit dari email —
 * keputusan owner 2026-12-08: konfirmasi pakai kode, bukan tautan).
 * Sukses membentuk sesi (onAuthStateChange AuthContext menjalankan
 * bootstrap workspace/SUPER_ADMIN yang sudah ada). Kode salah atau
 * kedaluwarsa diklasifikasikan classifyOtpError — pesan jujur +
 * aksi kirim ulang. Tidak pernah melempar.
 */
export async function verifySignupOtp(
  email: string,
  token: string
): Promise<{
  user: User | null;
  session: Session | null;
  error: AuthFormError | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { user: null, session: null, error: toAuthFormError(NOT_CONFIGURED) };
  }
  try {
    const { data, error } = await client.auth.verifyOtp({
      email: email.trim(),
      token: token.trim(),
      type: 'signup',
    });
    return {
      user: data.user,
      session: data.session,
      error: error ? new AuthFormError(classifyOtpError(error)) : null,
    };
  } catch (e) {
    return { user: null, session: null, error: new AuthFormError(classifyOtpError(e as Error)) };
  }
}

/**
 * Kirim ulang kode konfirmasi pendaftaran (AUTHFIX2; sejak keputusan
 * owner 2026-12-08 konfirmasi memakai KODE OTP, bukan tautan).
 * Dipakai panel kode sesudah daftar dan error email_not_confirmed
 * saat masuk. Tidak pernah melempar.
 */
export async function resendSignupConfirmation(
  email: string,
  options?: AuthCallOptions
): Promise<{ error: AuthFormError | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: toAuthFormError(NOT_CONFIGURED) };
  }
  try {
    const { error } = await client.auth.resend({
      type: 'signup',
      email,
      options: {
        emailRedirectTo: authEmailRedirectTo(),
        ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
      },
    });
    return { error: error ? toAuthFormError(error) : null };
  } catch (e) {
    return { error: toAuthFormError(e as Error) };
  }
}

/**
 * Kirim email reset kata sandi. Tautan di email mendarat di /masuk
 * dengan sesi pemulihan (type=recovery) — lihat penanganan
 * PASSWORD_RECOVERY di SupabaseLoginPanel. Mengembalikan error jujur
 * (termasuk saat Supabase belum terkonfigurasi), tidak pernah melempar.
 */
export async function requestPasswordReset(
  email: string,
  options?: AuthCallOptions
): Promise<{ error: AuthFormError | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: toAuthFormError(NOT_CONFIGURED) };
  }
  try {
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: authEmailRedirectTo(),
      ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
    });
    return { error: error ? toAuthFormError(error) : null };
  } catch (e) {
    return { error: toAuthFormError(e as Error) };
  }
}

/** Pasang kata sandi baru pada sesi pemulihan yang aktif. */
export async function updatePasswordWithSession(newPassword: string): Promise<{ error: AuthFormError | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: toAuthFormError(NOT_CONFIGURED) };
  }
  try {
    const { error } = await client.auth.updateUser({ password: newPassword });
    return { error: error ? toAuthFormError(error) : null };
  } catch (e) {
    return { error: toAuthFormError(e as Error) };
  }
}

export async function signOutSupabase(): Promise<{ error: Error | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: null };
  }
  const { error } = await client.auth.signOut();
  return { error: error ? new Error(error.message) : null };
}

export async function signInWithGoogleOAuth(): Promise<{ error: AuthFormError | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: toAuthFormError('Konfigurasi Supabase tidak ditemukan.') };
  }
  // GOOGLEFIX (2026-12-09): jangan navigasi buta ke URL authorize —
  // provider yang belum aktif dibalas Supabase sebagai halaman JSON
  // mentah di luar aplikasi (kegagalan live Push #49). Minta URL
  // dengan skipBrowserRedirect, periksa lebih dulu, navigasi hanya
  // bila provider terbukti aktif; selain itu pesan jujur di aplikasi.
  // Redirect mengikuti origin host aktif + /masuk (bukan hardcode).
  const started = await startGoogleOAuth({
    requestAuthorizeUrl: async () => {
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: googleOAuthRedirectTo(),
          skipBrowserRedirect: true,
        },
      });
      return { url: data?.url ?? null, error: error ?? null };
    },
  });
  return { error: started.ok ? null : new AuthFormError(started.info) };
}
