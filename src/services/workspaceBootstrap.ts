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
