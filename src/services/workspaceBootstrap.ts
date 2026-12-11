/**
 * Phase 2 W5 — pemicu bootstrap workspace dari browser.
 *
 * SESI TERAUTENTIKASI PERTAMA → POST /api/credits/bootstrap dengan Bearer
 * token Supabase. Server yang memutuskan SEGALANYA: workspace mana,
 * peran apa (allowlist env server-side), dan provisioning billing.
 * Klien TIDAK PERNAH mengirim role, workspaceId, atau klaim kepemilikan
 * apa pun — body request kosong.
 *
 * Idempoten & aman dipanggil berulang: panggilan kedua mengembalikan
 * keanggotaan yang sudah ada. Dedup in-flight mencegah dua panggilan
 * bersamaan dari dua efek React. Kegagalan TIDAK PERNAH memecahkan login:
 * pemanggil (AuthContext) memanggil ini fire-and-forget, dan endpoint
 * billing tetap menjawab NOT_A_MEMBER secara jujur bila bootstrap belum
 * berhasil — percobaan berikutnya terjadi pada event sesi berikutnya.
 *
 * Tidak ada panggilan jaringan bila Supabase tidak dikonfigurasi atau
 * tidak ada sesi (mode demo / belum login).
 *
 * PERBAIKAN 2026-12-09 (bootstrap owner tidak pernah tertulis): pemicu
 * lama hanya mendengar state `user` AuthContext dari instance klien lib,
 * sedangkan login terjadi di instance services/supabaseClient — dua
 * singleton createClient. Event storage tidak menyala di tab asal,
 * sehingga pasca-login SPA pemicu tidak pernah berjalan. Kini klien
 * TUNGGAL (services mendelegasikan ke lib/supabase) dan AuthContext
 * menyinkronkan ulang sesi pada event storage/fokus; keputusan pemicu
 * murni ada di shouldTriggerBootstrap().
 */
import { getSupabaseClient, isSupabaseAuthEnabled } from '../lib/supabase';

export interface WorkspaceBootstrapResult {
  ok: boolean;
  created?: boolean;
  workspaceId?: string | null;
  role?: string | null;
  billingProvisioned?: boolean;
  freeOnceGranted?: boolean;
  ownerAllowlistConfigured?: boolean;
  billingNotConfigured?: boolean;
  billingError?: string;
  error?: string;
  /** Tahap server yang gagal (auth/membership_list/profile_ensure/…). */
  component?: string;
  /** SQLSTATE dari server (bukan pesan mentah) untuk diagnosis. */
  pgCode?: string;
  /** Alasan auth server (invalid_token/verify_timeout/…) bila component=auth. */
  reason?: string;
}

interface BootstrapResponseBody {
  success?: boolean;
  workspaceId?: string;
  role?: string;
  created?: boolean;
  billingProvisioned?: boolean;
  freeOnceGranted?: boolean;
  ownerAllowlistConfigured?: boolean;
  billingNotConfigured?: boolean;
  billingError?: string;
  errorCode?: string;
  error?: string;
  component?: string;
  pgCode?: string;
  reason?: string;
}

let inFlight: Promise<WorkspaceBootstrapResult> | null = null;

/**
 * Keputusan pemicu bootstrap (murni, teruji): picu hanya bila ada pengguna
 * terautentikasi yang belum berhasil di-bootstrap pada sesi ini. Tamu/demo
 * (user null) tidak pernah memicu; kegagalan tidak menandai ref sehingga
 * resync berikutnya mencoba lagi.
 */
export function shouldTriggerBootstrap(
  user: { id: string } | null | undefined,
  bootstrappedUserId: string | null,
): boolean {
  if (!user || !user.id) return false;
  return bootstrappedUserId !== user.id;
}

/**
 * Apakah kunci storage ini kunci sesi Supabase Auth (sb-<ref>-auth-token)?
 * Kunci null berarti storage dibersihkan (clear) — tetap resync agar
 * keadaan logout terbaca jujur.
 */
export function isAuthStorageKey(key: string | null): boolean {
  if (key === null) return true;
  return /^sb-.+-auth-token$/.test(key);
}

let lastResult: WorkspaceBootstrapResult | null = null;

/**
 * Hasil bootstrap terakhir (peran + workspace dari SERVER) untuk pembaca
 * non-React. Null sebelum percobaan pertama selesai — pembaca wajib
 * memperlakukannya sebagai "belum diketahui", bukan asumsi peran.
 */
export function getLastBootstrapResult(): WorkspaceBootstrapResult | null {
  return lastResult;
}

/**
 * Retry terbatas bootstrap (2026-12-11): kegagalan transien (jaringan,
 * 5xx backend, gerbang akses yang baru saja dilewati) dicoba lagi
 * otomatis dengan jeda menaik — sebelumnya percobaan berikutnya hanya
 * terjadi bila state user berubah, sehingga satu kegagalan di detik
 * pertama sesudah masuk bisa membiarkan pengguna tanpa peran server
 * selama sesi itu. Kegagalan permanen (konfigurasi) tidak diulang
 * membabi buta: maks 3 retry, sesudah itu keadaan jujur ditampilkan
 * UI dengan tombol coba lagi manual.
 */
export const BOOTSTRAP_RETRY_DELAYS_MS = [2000, 5000, 15000] as const;

export function isTransientBootstrapError(error: string | null | undefined): boolean {
  if (!error) return false;
  if (error === 'NETWORK_ERROR' || error === 'BOOTSTRAP_FAILED') return true;
  if (error === 'BOOTSTRAP_BACKEND_ERROR' || error === 'BOOTSTRAP_RETRY_EXHAUSTED') return true;
  if (error === 'ACCESS_REQUIRED' || error === 'ACCESS_NOT_CONFIGURED') return true;
  if (error === 'AUTH_REQUIRED') return true; // sesi/token bisa saja baru terbentuk
  if (error === 'NO_SESSION') return true;
  if (/^BOOTSTRAP_HTTP_5\d\d$/.test(error)) return true;
  if (error === 'RATE_LIMITED') return true;
  return false;
}

/** Jeda retry berikutnya (ms) atau null bila retry habis/permanen. Murni. */
export function nextBootstrapRetryDelay(error: string | null | undefined, attempt: number): number | null {
  if (!isTransientBootstrapError(error)) return null;
  if (attempt < 0 || attempt >= BOOTSTRAP_RETRY_DELAYS_MS.length) return null;
  return BOOTSTRAP_RETRY_DELAYS_MS[attempt];
}

/**
 * Label jujur kegagalan bootstrap untuk UI (Bahasa Indonesia, tanpa
 * kode mentah sebagai satu-satunya penjelasan). Murni.
 */
export function bootstrapErrorLabel(result: Pick<WorkspaceBootstrapResult, 'error' | 'component' | 'reason'> | null | undefined): string {
  if (!result || !result.error) return 'Peran server belum terhubung.';
  const code = result.error;
  if (code === 'BOOTSTRAP_NOT_CONFIGURED' || code === 'SUPABASE_NOT_CONFIGURED') {
    return 'Backend peran server belum terkonfigurasi di server.';
  }
  if (code === 'ACCESS_REQUIRED' || code === 'ACCESS_NOT_CONFIGURED') {
    return 'Gerbang kode akses belum dilewati untuk host ini.';
  }
  if (code === 'AUTH_REQUIRED') {
    return result.reason === 'verify_timeout'
      ? 'Verifikasi sesi ke server kehabisan waktu.'
      : 'Sesi belum terverifikasi server.';
  }
  if (code === 'NETWORK_ERROR') return 'Jaringan ke server terputus saat menghubungkan peran.';
  if (code === 'RATE_LIMITED') return 'Terlalu banyak percobaan — tunggu sebentar.';
  if (code === 'BOOTSTRAP_BACKEND_ERROR' || code === 'BOOTSTRAP_RETRY_EXHAUSTED' || /^BOOTSTRAP_HTTP_5/.test(code)) {
    return 'Server gagal menyiapkan workspace (tahap: ' + (result.component || 'backend') + ').';
  }
  return 'Peran server belum terhubung (' + code + ').';
}

/** Pastikan workspace pengguna terautentikasi ada (idempoten, dedup in-flight). */
export async function ensureWorkspaceBootstrap(): Promise<WorkspaceBootstrapResult> {
  if (inFlight) return inFlight;
  const run = runBootstrap();
  inFlight = run;
  try {
    const result = await run;
    lastResult = result;
    return result;
  } finally {
    if (inFlight === run) inFlight = null;
  }
}

async function runBootstrap(): Promise<WorkspaceBootstrapResult> {
  try {
    if (!isSupabaseAuthEnabled()) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' };
    const sb = getSupabaseClient();
    if (!sb) return { ok: false, error: 'SUPABASE_NOT_CONFIGURED' };
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token ?? null;
    if (!token) return { ok: false, error: 'NO_SESSION' };

    let resp: Response;
    try {
      resp = await fetch('/api/credits/bootstrap', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
    } catch {
      return { ok: false, error: 'NETWORK_ERROR' };
    }

    let parsed: BootstrapResponseBody | null = null;
    try {
      parsed = (await resp.json()) as BootstrapResponseBody;
    } catch {
      return { ok: false, error: `BOOTSTRAP_HTTP_${resp.status}` };
    }
    if (!resp.ok || !parsed || parsed.success !== true) {
      return {
        ok: false,
        error: parsed?.errorCode || parsed?.error || `BOOTSTRAP_HTTP_${resp.status}`,
        ...(parsed?.component ? { component: parsed.component } : {}),
        ...(parsed?.pgCode ? { pgCode: parsed.pgCode } : {}),
        ...(parsed?.reason ? { reason: parsed.reason } : {}),
      };
    }
    return {
      ok: true,
      created: parsed.created === true,
      workspaceId: parsed.workspaceId ?? null,
      role: parsed.role ?? null,
      billingProvisioned: parsed.billingProvisioned === true,
      freeOnceGranted: parsed.freeOnceGranted === true,
      ownerAllowlistConfigured: parsed.ownerAllowlistConfigured === true,
      billingNotConfigured: parsed.billingNotConfigured === true,
      billingError: parsed.billingError,
    };
  } catch {
    return { ok: false, error: 'BOOTSTRAP_FAILED' };
  }
}
