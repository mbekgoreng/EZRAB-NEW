/**
 * Kebijakan muat saldo server (perbaikan live 2026-12-15).
 * ============================================================================
 * Screenshot owner di Push #62: identitas sesi sudah benar (Super Admin)
 * tetapi chip header tetap "BELUM TERHUBUNG" dan sidebar "Paket Gratis
 * 0 kredit (simulasi)" — saldo tidak terhubung OTOMATIS. Dua cacat:
 * (1) fetch saldo pertama berjalan SEBELUM bootstrap selesai (tanpa
 *     x-workspace-id → ditolak), lalu tidak ada retry otomatis bila
 *     fetch sesudah bootstrap pun gagal transien (gerbang host baru,
 *     cold-start 503, jaringan) — keadaan 'unavailable' membeku sampai
 *     refresh manual;
 * (2) label sidebar "(simulasi)" hardcoded untuk semua sumber, jadi
 *     sesi nyata pun tampak simulasi.
 *
 * Modul ini MURNI: keputusan tunggu-bootstrap, jadwal retry, dan teks
 * permukaan saldo per sumber — diuji tanpa React/jaringan.
 */
import type { BalanceSource, CreditBalance } from './types';

/** Jeda retry otomatis saldo (ms) — menaik, terbatas, lalu berhenti jujur. */
export const BALANCE_RETRY_DELAYS_MS = [2000, 5000, 15000, 30000] as const;

/**
 * Error saldo yang layak dicoba lagi otomatis: kegagalan transien
 * (jaringan, gerbang kode akses host Preview baru, bootstrap belum
 * konvergen, backend cold-start). Error permanen (payload malformed,
 * respons simulasi) TIDAK diulang membabi buta.
 */
export function isTransientBalanceError(error: string | null | undefined): boolean {
  if (!error) return false;
  if (
    error === 'NETWORK_ERROR' ||
    error === 'NO_TOKEN' ||
    error === 'ACCESS_REQUIRED' ||
    error === 'ACCESS_NOT_CONFIGURED' ||
    error === 'AUTH_REQUIRED' ||
    error === 'CREDITS_NOT_CONFIGURED' ||
    error === 'CREDITS_BACKEND_UNAVAILABLE' ||
    error === 'WORKSPACE_AMBIGUOUS' ||
    error === 'NOT_A_MEMBER'
  ) {
    return true;
  }
  return /^BALANCE_HTTP_(401|403|429|5\d\d)$/.test(error);
}

/** Jeda retry berikutnya (ms) atau null bila retry habis/permanen. Murni. */
export function nextBalanceRetryDelay(
  error: string | null | undefined,
  attempt: number,
): number | null {
  if (!isTransientBalanceError(error)) return null;
  if (attempt < 0 || attempt >= BALANCE_RETRY_DELAYS_MS.length) return null;
  return BALANCE_RETRY_DELAYS_MS[attempt];
}

/**
 * Fetch saldo WAJIB menunggu bootstrap selesai bila sesi nyata ada
 * tetapi workspace belum diketahui: fetch tanpa x-workspace-id untuk
 * akun berkeanggotaan >1 pasti ditolak WORKSPACE_AMBIGUOUS dan hanya
 * membekukan tampilan 'unavailable'. Bootstrap yang sudah gagal final
 * (pending=false, tanpa workspace) tidak ditunggu — fetch tetap jalan
 * (akun berkeanggotaan satu tetap terbaca tanpa header) dan retry
 * kebijakan di atas yang bekerja.
 */
export function shouldWaitForBootstrap(input: {
  hasSession: boolean;
  workspaceId: string | null | undefined;
  bootstrapPending: boolean;
}): boolean {
  return input.hasSession && !input.workspaceId && input.bootstrapPending;
}

const PLAN_LABEL: Record<CreditBalance['plan'], string> = {
  free: 'Gratis',
  starter: 'Starter',
  pro: 'Pro',
  business: 'Business',
};

/**
 * Teks kartu Billing sidebar per sumber saldo. Sesi nyata (server)
 * TIDAK PERNAH berlabel simulasi; unavailable jujur belum terhubung
 * (bukan "Paket Gratis 0"); simulasi hanya demo/tamu dan berlabel.
 */
export function sidebarBillingText(
  source: BalanceSource,
  balance: CreditBalance,
  loading: boolean,
): { title: string; sub: string } {
  if (source === 'server') {
    return {
      title: `Billing: Paket ${PLAN_LABEL[balance.plan]}`,
      sub: `${balance.total.toLocaleString('id-ID')} kredit`,
    };
  }
  if (source === 'unavailable') {
    return loading
      ? { title: 'Billing: menghubungkan…', sub: 'memuat saldo server' }
      : { title: 'Billing: belum terhubung', sub: 'saldo server belum terbaca' };
  }
  return {
    title: `Billing: Paket ${PLAN_LABEL[balance.plan]}`,
    sub: `${balance.total.toLocaleString('id-ID')} kredit (simulasi)`,
  };
}
