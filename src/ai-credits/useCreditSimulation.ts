/**
 * Hook saldo kredit AI — SERVER PERTAMA (B11/D14, Gelombang 2).
 * ============================================================================
 * Sumber saldo tampilan, menurut keadaan sesi:
 * - Sesi nyata ADA → saldo dibaca dari server (/api/credits/balance,
 *   ledger batch gen-2) lewat src/ai-credits/serverBalance.ts. Bila
 *   server menjawab, `source = 'server'` dan angka yang tampil adalah
 *   angka server. Bila server TIDAK menjawab (backend belum aktif /
 *   jaringan gagal), `source = 'unavailable'` dan saldo tampil sebagai
 *   "belum terhubung" — angka simulasi TIDAK PERNAH ditampilkan sebagai
 *   pengganti saldo akun nyata.
 * - Tanpa sesi (mode demo/showcase) → `source = 'simulation'`; simulasi
 *   localStorage (mockAdapter) tetap menjadi pengalaman demo, dan
 *   seluruh permukaan WAJIB melabelinya "simulasi" secara eksplisit.
 *
 * Perilaku pemakaian per sumber:
 * - server: `consume` HANYA cek kecukupan saldo server (tanpa debit
 *   lokal — debit sesungguhnya dilakukan metering server di gateway AI;
 *   debit lokal akan menghitung ganda). `topUp`/`setPlan`/`reset`
 *   adalah no-op yang gagal jujur (top-up server lewat checkout online,
 *   paket lewat langganan).
 * - unavailable: `consume` selalu false (fail-closed — saldo tidak
 *   dapat diverifikasi); top-up/set-plan/reset no-op.
 * - simulation: perilaku mock lama (debit lokal + persist localStorage).
 *
 * Kompatibilitas: bentuk kembalian lama (balance, ledger, consume,
 * topUp, setPlan, reset) dipertahankan agar 10+ pemakai hook yang ada
 * tidak berubah; field baru (`source`, `refresh`) bersifat aditif.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  mockConsume,
  mockConsumeActual,
  mockGetBalance,
  mockGetLedger,
  mockReset,
  mockSetPlan,
  mockTopUp,
  subscribeMock,
} from './mockAdapter';
import { fetchServerBalance, unavailableBalance } from './serverBalance';
import { nextBalanceRetryDelay, shouldWaitForBootstrap } from './balanceLoadPolicy';
import { planAllowsAiFeature } from './featureGate';
import { useAuth } from '../auth/AuthContext';
import type { AiFeature, BalanceSource, CreditBalance, LedgerEntry, TopUpStatus } from './types';

const FAILED_TOPUP: TopUpStatus = {
  topUpId: '',
  amountIdr: 0,
  baseCredits: 0,
  bonusCredits: 0,
  totalCredits: 0,
  status: 'failed',
  simulated: false,
};

/**
 * Store saldo server BERSAMA (perbaikan live 2026-12-15): chip header,
 * sidebar, halaman Kredit AI, dan modal top-up adalah instans hook
 * terpisah — sebelumnya tiap instans fetch sendiri dan bisa berbeda
 * keadaan (chip 'unavailable', sidebar masih simulasi). Kini satu
 * keadaan modul + satu fetch in-flight untuk semua permukaan.
 */
interface SharedBalanceState {
  key: string;
  source: BalanceSource;
  serverBalance: CreditBalance | null;
  error: string | null;
  loading: boolean;
  attempt: number;
}

const shared: SharedBalanceState = {
  key: '',
  source: 'simulation',
  serverBalance: null,
  error: null,
  loading: false,
  attempt: 0,
};
const sharedListeners = new Set<() => void>();
let sharedInFlight: Promise<void> | null = null;
let sharedRetryTimer: ReturnType<typeof setTimeout> | null = null;
let sharedTokenGetter: (() => Promise<string | null>) | null = null;
let sharedWorkspaceId: string | undefined;

function emitShared() {
  sharedListeners.forEach((fn) => fn());
}

function clearSharedRetry() {
  if (sharedRetryTimer) {
    clearTimeout(sharedRetryTimer);
    sharedRetryTimer = null;
  }
}

async function loadSharedServer(): Promise<void> {
  if (sharedInFlight) return sharedInFlight;
  const key = shared.key;
  shared.loading = true;
  emitShared();
  sharedInFlight = (async () => {
    const token = sharedTokenGetter ? await sharedTokenGetter() : null;
    if (key !== shared.key) return; // sesi/workspace berubah — buang hasil basi
    // Workspace hasil bootstrap WAJIB diteruskan (x-workspace-id):
    // tanpa itu akun berkeanggotaan >1 ditolak WORKSPACE_AMBIGUOUS.
    const result = await fetchServerBalance(token, undefined, sharedWorkspaceId);
    if (key !== shared.key) return;
    shared.loading = false;
    if (result.ok) {
      shared.serverBalance = result.balance;
      shared.source = 'server';
      shared.error = null;
      shared.attempt = 0;
      clearSharedRetry();
    } else {
      shared.serverBalance = null;
      shared.source = 'unavailable';
      shared.error = result.error;
      // Retry otomatis terbatas untuk kegagalan transien — keadaan
      // 'unavailable' tidak boleh membeku sampai refresh manual.
      const delay = nextBalanceRetryDelay(result.error, shared.attempt);
      if (delay !== null) {
        shared.attempt += 1;
        clearSharedRetry();
        sharedRetryTimer = setTimeout(() => {
          sharedRetryTimer = null;
          void loadSharedServer();
        }, delay);
      }
    }
    emitShared();
  })();
  try {
    await sharedInFlight;
  } finally {
    sharedInFlight = null;
  }
}

export function useCreditSimulation() {
  const auth = useAuth();
  const [simBalance, setSimBalance] = useState<CreditBalance>(() => mockGetBalance());
  const [simLedger, setSimLedger] = useState<LedgerEntry[]>(() => mockGetLedger());
  const [, setSharedTick] = useState(0);
  const authRef = useRef(auth);
  authRef.current = auth;

  useEffect(
    () =>
      subscribeMock(() => {
        setSimBalance(mockGetBalance());
        setSimLedger(mockGetLedger());
      }),
    []
  );

  useEffect(() => {
    const fn = () => setSharedTick((n) => n + 1);
    sharedListeners.add(fn);
    return () => {
      sharedListeners.delete(fn);
    };
  }, []);

  const userId = auth.enabled && auth.user ? auth.user.id : null;
  const workspaceId = auth.serverWorkspaceId ?? undefined;
  const waitBootstrap = shouldWaitForBootstrap({
    hasSession: Boolean(userId),
    workspaceId,
    bootstrapPending: auth.bootstrapPending,
  });

  useEffect(() => {
    sharedTokenGetter = () => authRef.current.getAccessToken();
    if (!userId) {
      clearSharedRetry();
      if (shared.key !== '' || shared.source !== 'simulation') {
        shared.key = '';
        shared.source = 'simulation';
        shared.serverBalance = null;
        shared.error = null;
        shared.loading = false;
        shared.attempt = 0;
        emitShared();
      }
      return;
    }
    sharedWorkspaceId = workspaceId;
    const key = `${userId}:${workspaceId ?? ''}`;
    if (key !== shared.key) {
      // Sesi/workspace baru: mulai bersih, jangan tampilkan saldo lama.
      clearSharedRetry();
      shared.key = key;
      shared.source = 'unavailable';
      shared.serverBalance = null;
      shared.error = null;
      shared.attempt = 0;
      shared.loading = true;
      emitShared();
    }
    // Bootstrap belum selesai + workspace belum diketahui: TUNGGU.
    // Fetch sekarang pasti ditolak untuk akun multi-workspace dan
    // membekukan 'unavailable'; efek ini jalan lagi begitu
    // serverWorkspaceId tiba (dependensi di bawah).
    if (waitBootstrap) return;
    if (shared.source !== 'server') void loadSharedServer();
  }, [userId, workspaceId, waitBootstrap]);

  // Kembali ke tab/jendela: coba lagi bila saldo belum terhubung —
  // gerbang host baru yang baru dilewati tidak menunggu refresh manual.
  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === 'hidden') return;
      if (shared.key && shared.source !== 'server' && !sharedInFlight) {
        shared.attempt = 0;
        void loadSharedServer();
      }
    };
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, []);

  const source: BalanceSource = userId ? shared.source : 'simulation';
  const serverBalance = userId ? shared.serverBalance : null;
  const loading = Boolean(userId) && (shared.loading || waitBootstrap);
  const error = userId ? shared.error : null;

  const refresh = useCallback(() => {
    if (!shared.key) return;
    clearSharedRetry();
    shared.attempt = 0;
    void loadSharedServer();
  }, []);

  const balance: CreditBalance =
    source === 'server' && serverBalance
      ? serverBalance
      : source === 'unavailable'
        ? unavailableBalance()
        : simBalance;
  // Riwayat simulasi hanya bermakna di mode simulasi; di mode server
  // riwayat pemakaian dibaca dari endpoint usage (UsageMeterSection),
  // bukan dari ledger mock yang kosong/palsu.
  const ledger: LedgerEntry[] = source === 'simulation' ? simLedger : [];

  const consume = useCallback(
    (
      feature: AiFeature,
      credits: number,
      description: string,
      opts?: { model?: string; jobReference?: string; tokensIn?: number; tokensOut?: number; weightedTokens?: number },
    ): boolean => {
      if (source === 'server') {
        // Cek kecukupan saja — tanpa debit lokal (lihat header).
        if (
          (feature === 'chat-ai' || feature === 'ded-ai' || feature === 'ai-document') &&
          serverBalance &&
          !planAllowsAiFeature(serverBalance.plan, feature)
        ) {
          return false;
        }
        if (!serverBalance || !Number.isInteger(credits) || credits <= 0) return false;
        return credits <= serverBalance.total;
      }
      if (source === 'unavailable') return false;
      return mockConsume(feature, credits, description, opts);
    },
    [source, serverBalance],
  );

  /**
   * Potong pemakaian AKTUAL sesudah AI bekerja (keputusan owner
   * 2026-12-08: tanpa estimasi/gerbang pra-kirim — langsung potong).
   * Simulasi: debit lokal seadanya sampai lantai 0 + shortfall.
   * Server: cek kecukupan saja (debit nyata di metering server);
   * shortfall = kekurangan terhadap saldo server.
   * Unavailable: tidak terpotong, shortfall penuh.
   */
  const consumeActual = useCallback(
    (
      feature: AiFeature,
      credits: number,
      description: string,
      opts?: { model?: string; jobReference?: string; tokensIn?: number; tokensOut?: number; weightedTokens?: number },
    ): { charged: number; shortfall: number } => {
      if (source === 'server') {
        if (
          (feature === 'chat-ai' || feature === 'ded-ai' || feature === 'ai-document') &&
          serverBalance &&
          !planAllowsAiFeature(serverBalance.plan, feature)
        ) {
          return { charged: 0, shortfall: Math.max(0, credits) };
        }
        if (!serverBalance || !Number.isInteger(credits) || credits <= 0) return { charged: 0, shortfall: 0 };
        const charged = Math.min(credits, serverBalance.total);
        return { charged, shortfall: credits - charged };
      }
      if (source === 'unavailable') return { charged: 0, shortfall: Math.max(0, credits) };
      const r = mockConsumeActual(feature, credits, description, opts);
      return { charged: r.charged, shortfall: r.shortfall };
    },
    [source, serverBalance],
  );

  const topUp = useCallback(
    (itemId?: string): TopUpStatus => {
      // Mode server/unavailable: top-up hanya lewat checkout online
      // (CreditTopUpModal); simulasi top-up tidak boleh mengubah angka
      // yang tampil sebagai saldo server.
      if (source !== 'simulation') return FAILED_TOPUP;
      return mockTopUp(itemId);
    },
    [source],
  );

  const setPlan = useCallback(
    (plan: CreditBalance['plan']) => {
      if (source !== 'simulation') return;
      mockSetPlan(plan);
    },
    [source],
  );

  const reset = useCallback(() => {
    if (source !== 'simulation') return;
    mockReset();
  }, [source]);

  return {
    balance,
    ledger,
    /** Sumber saldo yang sedang ditampilkan: 'server' | 'simulation' | 'unavailable'. */
    source,
    /** True selama bootstrap/fetch saldo server berjalan (tampil "menghubungkan…", bukan gagal). */
    loading,
    /** Kode error saldo server terakhir (diagnosis jujur), null bila tidak ada. */
    error,
    /** Catat pemakaian (simulasi) atau cek kecukupan (server). false = tidak ada yang terpotong. */
    consume,
    /** Potong pemakaian aktual sesudah AI bekerja; mengembalikan terpotong + kekurangan. */
    consumeActual,
    topUp,
    setPlan,
    reset,
    /** Muat ulang saldo server (no-op bermakna di mode simulasi — tidak ada server untuk dibaca). */
    refresh,
  };
}
