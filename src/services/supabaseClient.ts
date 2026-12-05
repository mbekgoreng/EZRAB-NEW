import { createClient, SupabaseClient, User, Session } from '@supabase/supabase-js';
import { isSupabaseReadyForAuth, readAuthEnv } from '../auth/authMode';
import { authEmailRedirectTo } from '../components/auth/authFormShared';

// Safe environment retrieval without exposing secrets.
// Satu sumber: readAuthEnv() (akses literal import.meta.env.<KEY> agar
// define Vite menggantinya di build produksi — lihat authMode.ts).
const authEnv = readAuthEnv();
const supabaseUrl: string = authEnv.VITE_SUPABASE_URL || '';

const supabasePublishableKey: string =
  authEnv.VITE_SUPABASE_PUBLISHABLE_KEY || authEnv.VITE_SUPABASE_ANON_KEY || '';

let clientInstance: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  // AUTH-08 (audit 2026-10-29): satu sumber kebenaran untuk "apakah
  // Supabase terkonfigurasi" — cek ketat yang sama seperti authMode
  // (URL https:// + key cukup panjang), dipakai semua modul.
  return isSupabaseReadyForAuth();
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!clientInstance) {
    clientInstance = createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return clientInstance;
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

export async function signInWithEmailPassword(email: string, password: string): Promise<{
  user: User | null;
  session: Session | null;
  error: Error | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: new Error('Konfigurasi Supabase tidak ditemukan atau belum valid.'),
    };
  }

  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  return {
    user: data.user,
    session: data.session,
    error: error ? new Error(error.message) : null,
  };
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  fullName?: string
): Promise<{
  user: User | null;
  session: Session | null;
  error: Error | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      user: null,
      session: null,
      error: new Error('Konfigurasi Supabase tidak ditemukan atau belum valid.'),
    };
  }

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: authEmailRedirectTo(),
      data: {
        full_name: fullName || '',
      },
    },
  });

  return {
    user: data.user,
    session: data.session,
    error: error ? new Error(error.message) : null,
  };
}

/**
 * Kirim email reset kata sandi. Tautan di email mendarat di /masuk
 * dengan sesi pemulihan (type=recovery) — lihat penanganan
 * PASSWORD_RECOVERY di SupabaseLoginPanel. Mengembalikan error jujur
 * (termasuk saat Supabase belum terkonfigurasi), tidak pernah melempar.
 */
export async function requestPasswordReset(email: string): Promise<{ error: Error | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: new Error('Konfigurasi Supabase tidak ditemukan atau belum valid.') };
  }
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: authEmailRedirectTo(),
  });
  return { error: error ? new Error(error.message) : null };
}

/** Pasang kata sandi baru pada sesi pemulihan yang aktif. */
export async function updatePasswordWithSession(newPassword: string): Promise<{ error: Error | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: new Error('Konfigurasi Supabase tidak ditemukan atau belum valid.') };
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  return { error: error ? new Error(error.message) : null };
}

export async function signOutSupabase(): Promise<{ error: Error | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: null };
  }
  const { error } = await client.auth.signOut();
  return { error: error ? new Error(error.message) : null };
}

export async function signInWithGoogleOAuth(): Promise<{ error: Error | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { error: new Error('Konfigurasi Supabase tidak ditemukan.') };
  }
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    },
  });
  return { error: error ? new Error(error.message) : null };
}
