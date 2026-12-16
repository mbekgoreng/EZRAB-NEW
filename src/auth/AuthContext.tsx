/**
 * Phase 3 — real authentication context (Supabase Auth, env-gated).
 *
 * When VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set, this provides the
 * verified user session. When not set, everything is null and the app keeps
 * its legacy demo-PIN flow — the owner is never locked out.
 *
 * Server-side, identity is re-verified from the JWT on every sensitive call.
 * Nothing here is trusted by the server on its own.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseAuthEnabled } from '../lib/supabase';
import {
  authEmailRedirectTo,
  classifyAuthError,
  classifyOtpError,
  googleOAuthRedirectTo,
  isRepeatedSignupUser,
  startGoogleOAuth,
  type AuthErrorKind,
} from '../components/auth/authFormShared';
import {
  ensureWorkspaceBootstrap,
  isAuthStorageKey,
  nextBootstrapRetryDelay,
  shouldTriggerBootstrap,
  type WorkspaceBootstrapResult,
} from '../services/workspaceBootstrap';
import { setAiGatewayWorkspaceId } from '../ai-tools/aiGatewayAuth';

/** Hasil panggilan auth: pesan aman + kelas error untuk aksi pemulihan UI. */
export interface AuthCallResult {
  ok: boolean;
  error?: string;
  kind?: AuthErrorKind;
  /** signUp: akun menunggu konfirmasi email (belum ada sesi). */
  needsConfirmation?: boolean;
  /** signUp: email sudah terdaftar — UI mengarahkan ke Masuk. */
  alreadyRegistered?: boolean;
}

interface AuthState {
  /** false when Supabase env is not configured (legacy demo mode) */
  enabled: boolean;
  user: User | null;
  session: Session | null;
  loading: boolean;
  /**
   * Peran SERVER dari hasil bootstrap (workspace_members) — null selama
   * belum diketahui (belum login / bootstrap belum selesai / gagal).
   * Tidak pernah diasumsikan: SUPER_ADMIN hanya muncul bila server
   * benar-benar mengembalikannya.
   */
  serverRole: string | null;
  /** Workspace server hasil bootstrap; null selama belum diketahui. */
  serverWorkspaceId: string | null;
  /** Kode kegagalan bootstrap terakhir; null bila belum ada kegagalan. */
  bootstrapError: string | null;
  /** Detail kegagalan bootstrap terakhir (tahap server + alasan) untuk label jujur UI. */
  bootstrapDetail: WorkspaceBootstrapResult | null;
  /** True selama percobaan bootstrap berjalan (termasuk jeda retry). */
  bootstrapPending: boolean;
  /** Coba bootstrap lagi sekarang (tombol "Coba lagi" UI). */
  retryBootstrap: () => void;
  signIn: (email: string, password: string, captchaToken?: string) => Promise<AuthCallResult>;
  signUp: (email: string, password: string, name?: string, captchaToken?: string) => Promise<AuthCallResult>;
  /** Kirim email reset kata sandi (tautan mendarat di /masuk, type=recovery). */
  resetPassword: (email: string, captchaToken?: string) => Promise<AuthCallResult>;
  /** Kirim ulang kode konfirmasi pendaftaran. */
  resendConfirmation: (email: string, captchaToken?: string) => Promise<AuthCallResult>;
  /** Verifikasi kode konfirmasi pendaftaran (OTP email) → sesi terbentuk. */
  verifySignupOtp: (email: string, token: string) => Promise<AuthCallResult>;
  /** Pasang kata sandi baru pada sesi pemulihan yang aktif. */
  updatePassword: (newPassword: string) => Promise<AuthCallResult>;
  /** Redirects the browser to Google; resolves false only when the redirect cannot start. */
  signInWithGoogle: () => Promise<AuthCallResult>;
  signOut: () => Promise<void>;
  /** Fresh access token for API calls (null when logged out/disabled) */
  getAccessToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthState>({
  enabled: false,
  user: null,
  session: null,
  loading: false,
  serverRole: null,
  serverWorkspaceId: null,
  bootstrapError: null,
  bootstrapDetail: null,
  bootstrapPending: false,
  retryBootstrap: () => {},
  signIn: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  signUp: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  resetPassword: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  resendConfirmation: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  verifySignupOtp: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  updatePassword: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  signInWithGoogle: async () => ({ ok: false, error: 'Auth tidak dikonfigurasi' }),
  signOut: async () => {},
  getAccessToken: async () => null,
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const enabled = isSupabaseAuthEnabled();
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) return;
    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }
    let mounted = true;
    sb.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setUser(data.session?.user ?? null);
      setLoading(false);
    });
    const { data: sub } = sb.auth.onAuthStateChange((_event, s) => {
      if (!mounted) return;
      setSession(s);
      setUser(s?.user ?? null);
      setLoading(false);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [enabled]);

  // Resync sesi lintas-tab/jendela (perbaikan 2026-12-09): sesi dapat
  // berubah di luar aliran event instance ini (tab lain login/logout,
  // kembali dari OAuth, storage dibersihkan). Tanpa resync, state `user`
  // basi dan bootstrap tidak pernah terpanggil untuk sesi yang sah.
  // getSession membaca storage bersama — sumber kebenaran yang sama.
  useEffect(() => {
    if (!enabled) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    let mounted = true;
    const resync = () => {
      sb.auth.getSession().then(({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        setUser(data.session?.user ?? null);
      }).catch(() => { /* resync gagal diam — event berikutnya mencoba lagi */ });
    };
    const onStorage = (e: StorageEvent) => {
      if (isAuthStorageKey(e.key)) resync();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') resync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', resync);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted = false;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', resync);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);

  // Phase 2 W5 — bootstrap workspace pada sesi terautentikasi pertama.
  // Tanpa ini pengguna baru punya akun auth + profil tetapi NOL keanggotaan
  // workspace → semua endpoint billing menolak 403 NOT_A_MEMBER. Server yang
  // memutuskan workspace + peran (allowlist env); klien hanya memicu.
  // Fire-and-forget: kegagalan bootstrap TIDAK PERNAH memecahkan login —
  // ref hanya ditandai sesudah sukses, jadi event sesi berikutnya (termasuk
  // refresh token dan resync di atas) mencoba lagi; endpoint billing tetap
  // jujur sementara itu. Hasil (peran/workspace server) terekspos apa
  // adanya lewat serverRole/serverWorkspaceId — tidak pernah diasumsikan.
  const bootstrappedUserRef = useRef<string | null>(null);
  const [serverRole, setServerRole] = useState<string | null>(null);
  const [serverWorkspaceId, setServerWorkspaceId] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapDetail, setBootstrapDetail] = useState<WorkspaceBootstrapResult | null>(null);
  const [bootstrapPending, setBootstrapPending] = useState(false);
  const [bootstrapRetryNonce, setBootstrapRetryNonce] = useState(0);
  const retryBootstrap = useCallback(() => {
    setBootstrapRetryNonce((n) => n + 1);
  }, []);
  // Daftarkan workspace bootstrap ke lapisan servis AI agar Chat AI
  // mengirim x-workspace-id (target metering; server verifikasi
  // keanggotaan dari JWT). Mengikuti serverWorkspaceId persis —
  // signOut mengosongkannya sehingga header ikut hilang.
  useEffect(() => {
    setAiGatewayWorkspaceId(serverWorkspaceId);
  }, [serverWorkspaceId]);
  useEffect(() => {
    if (!enabled) return;
    if (!shouldTriggerBootstrap(user, bootstrappedUserRef.current)) return;
    const userId = user!.id;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (n: number) => {
      if (cancelled) return;
      setBootstrapPending(true);
      ensureWorkspaceBootstrap()
        .then((result) => {
          if (cancelled) return;
          if (result.ok) {
            bootstrappedUserRef.current = userId;
            setServerRole(result.role ?? null);
            setServerWorkspaceId(result.workspaceId ?? null);
            setBootstrapError(null);
            setBootstrapDetail(null);
            setBootstrapPending(false);
            return;
          }
          const code = result.error ?? 'BOOTSTRAP_FAILED';
          setBootstrapError(code);
          setBootstrapDetail(result);
          // Retry terbatas untuk kegagalan transien (jaringan/5xx/
          // gerbang baru dilewati/sesi baru terbentuk): sebelumnya
          // kegagalan pertama membiarkan pengguna tanpa peran server
          // sampai state user berubah lagi (live 2026-12-11).
          const delay = nextBootstrapRetryDelay(code, n);
          if (delay !== null) {
            timer = setTimeout(() => attempt(n + 1), delay);
          } else {
            setBootstrapPending(false);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setBootstrapError('BOOTSTRAP_FAILED');
          setBootstrapDetail({ ok: false, error: 'BOOTSTRAP_FAILED' });
          const delay = nextBootstrapRetryDelay('BOOTSTRAP_FAILED', n);
          if (delay !== null) {
            timer = setTimeout(() => attempt(n + 1), delay);
          } else {
            setBootstrapPending(false);
          }
        });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, user, bootstrapRetryNonce]);

  const signIn = useCallback(async (email: string, password: string, captchaToken?: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    try {
      const { error } = await sb.auth.signInWithPassword({
        email: email.trim(),
        password,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      });
      if (error) {
        const info = classifyAuthError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      return { ok: true };
    } catch (e) {
      const info = classifyAuthError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const signUp = useCallback(async (email: string, password: string, name?: string, captchaToken?: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    const cleanName = (name ?? '').trim();
    try {
      const { data, error } = await sb.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: authEmailRedirectTo(),
          ...(captchaToken ? { captchaToken } : {}),
          ...(cleanName ? { data: { full_name: cleanName, display_name: cleanName } } : {}),
        },
      });
      if (error) {
        const info = classifyAuthError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      // Email sudah terdaftar (konfirmasi aktif): provider mengembalikan
      // user semu ber-identities kosong — arahkan ke Masuk secara jujur.
      const alreadyRegistered = isRepeatedSignupUser(data.user);
      if (alreadyRegistered) {
        const info = classifyAuthError({ code: 'user_already_exists' });
        return { ok: false, error: info.message, kind: info.kind, alreadyRegistered: true };
      }
      return { ok: true, needsConfirmation: !!data.user && !data.session };
    } catch (e) {
      const info = classifyAuthError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const resetPassword = useCallback(async (email: string, captchaToken?: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: authEmailRedirectTo(),
        ...(captchaToken ? { captchaToken } : {}),
      });
      if (error) {
        const info = classifyAuthError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      return { ok: true };
    } catch (e) {
      const info = classifyAuthError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const resendConfirmation = useCallback(async (email: string, captchaToken?: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    try {
      const { error } = await sb.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: {
          emailRedirectTo: authEmailRedirectTo(),
          ...(captchaToken ? { captchaToken } : {}),
        },
      });
      if (error) {
        const info = classifyAuthError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      return { ok: true };
    } catch (e) {
      const info = classifyAuthError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const verifySignupOtp = useCallback(async (email: string, token: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    try {
      const { error } = await sb.auth.verifyOtp({
        email: email.trim(),
        token: token.trim(),
        type: 'signup',
      });
      if (error) {
        const info = classifyOtpError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      // Sesi terbentuk → onAuthStateChange memasang user dan efek
      // bootstrap workspace/SUPER_ADMIN yang sudah ada berjalan.
      return { ok: true };
    } catch (e) {
      const info = classifyOtpError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthCallResult> => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    try {
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) {
        const info = classifyAuthError(error);
        return { ok: false, error: info.message, kind: info.kind };
      }
      return { ok: true };
    } catch (e) {
      const info = classifyAuthError(e as Error);
      return { ok: false, error: info.message, kind: info.kind };
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'Auth tidak dikonfigurasi' };
    // GOOGLEFIX (2026-12-09): periksa URL authorize sebelum navigasi
    // (provider belum aktif = pesan jujur di aplikasi, bukan halaman
    // JSON mentah Supabase di luar aplikasi — kegagalan live #49).
    // Redirect satu sumber dari authFormShared (origin host aktif +
    // /masuk); penanda kembali-dari-OAuth dipasang startGoogleOAuth
    // tepat sebelum navigasi.
    const started = await startGoogleOAuth({
      requestAuthorizeUrl: async () => {
        const { data, error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: googleOAuthRedirectTo(), skipBrowserRedirect: true },
        });
        return { url: data?.url ?? null, error: error ?? null };
      },
    });
    if (!started.ok) return { ok: false, error: started.info.message, kind: started.info.kind };
    return { ok: true };
  }, []);

  const signOut = useCallback(async () => {
    const sb = getSupabaseClient();
    if (sb) await sb.auth.signOut();
    setUser(null);
    setSession(null);
    // Peran server milik sesi lama tidak boleh terbawa ke sesi berikutnya.
    bootstrappedUserRef.current = null;
    setServerRole(null);
    setServerWorkspaceId(null);
    setBootstrapError(null);
    setBootstrapDetail(null);
    setBootstrapPending(false);
  }, []);

  const getAccessToken = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  }, []);

  const value = useMemo(
    () => ({ enabled, user, session, loading, serverRole, serverWorkspaceId, bootstrapError, bootstrapDetail, bootstrapPending, retryBootstrap, signIn, signUp, resetPassword, resendConfirmation, verifySignupOtp, updatePassword, signInWithGoogle, signOut, getAccessToken }),
    [enabled, user, session, loading, serverRole, serverWorkspaceId, bootstrapError, bootstrapDetail, bootstrapPending, retryBootstrap, signIn, signUp, resetPassword, resendConfirmation, verifySignupOtp, updatePassword, signInWithGoogle, signOut, getAccessToken]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
