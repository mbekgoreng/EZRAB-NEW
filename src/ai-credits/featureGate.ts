/**
 * GERBANG FITUR AI PER PAKET — lapisan simulasi kredit (demo).
 * ============================================================================
 * Menurunkan hak fitur AI dari matriks entitlement KANONIS
 * (src/billing/plans.ts → activeAiFeatures, Keputusan Owner 2026-11-07 /
 * Amendemen Spec v1.2) ke ID paket SIMULASI (CreditPlan).
 *
 * Dipakai permukaan demo/simulasi untuk MENOLAK fitur yang tidak termasuk
 * paket dengan pesan yang jelas — khususnya: Free hanya Chat AI; DED AI
 * tertutup untuk Free; AI Document tertutup untuk Free & Starter.
 *
 * Ini gerbang SIMULASI FRONTEND (mode demo/showcase) — bukan penegakan
 * billing produksi. Billing sungguhan tetap dormant menunggu backend.
 */
import { activeAiFeatures, type AiFeatureKey } from '../billing/plans';
import { CREDIT_PLAN_TO_PLAN_ID, FEATURE_LABELS } from './config';
import type { BalanceSource, CreditPlan } from './types';

/** Label paket simulasi untuk pesan pengguna. */
export const CREDIT_PLAN_LABELS: Record<CreditPlan, string> = {
  free: 'Free (Gratis)',
  starter: 'Starter',
  pro: 'Professional (Pro)',
  business: 'Business',
};

/** true bila paket simulasi berhak memakai fitur AI ini. */
export function planAllowsAiFeature(plan: CreditPlan, feature: AiFeatureKey): boolean {
  return activeAiFeatures(CREDIT_PLAN_TO_PLAN_ID[plan]).includes(feature);
}

/* ------------------------------------------------------------------ */
/* Gerbang efektif per sumber saldo (perbaikan A1, 2026-12-03)         */
/* ------------------------------------------------------------------ */

export interface AiFeatureGate {
  /** true bila aksi fitur AI boleh berjalan sekarang. */
  allowed: boolean;
  /**
   * true bila fitur berjalan di dalam MODE DEMO (saldo simulasi)
   * berdasarkan hak paket simulasi aktif. Permukaan UI memakai flag
   * ini untuk menampilkan pemberitahuan demo yang jujur di samping
   * fitur yang aktif — bukan strip terkunci.
   */
  demoEnabled: boolean;
  /** Pesan penolakan saat terkunci; null bila allowed. */
  lockedMessage: string | null;
}

/**
 * Gerbang efektif fitur AI.
 *
 * Keputusan koordinator 2026-12-03 (interaksi antar-lane, menggantikan
 * pengecualian showcase A1): simulasi WAJIB tetap menghormati paket
 * simulasi aktif. Default demo kini 'pro' sehingga Document AI terbuka
 * untuk tes, tetapi mockSetPlan('free'|'starter') harus benar-benar
 * mengunci lagi dengan aiFeatureLockedMessage (syarat A2 owner:
 * gerbang tetap bisa diuji). Tidak ada fitur yang selalu diizinkan di
 * simulasi — gerbang simulasi = planAllowsAiFeature terhadap paket
 * simulasi aktif, sama persis dengan jalur server ('server' source
 * tidak berubah).
 */
export function resolveAiFeatureGate(
  plan: CreditPlan,
  feature: AiFeatureKey,
  balanceSource: BalanceSource,
): AiFeatureGate {
  const allowed = planAllowsAiFeature(plan, feature);
  return {
    allowed,
    demoEnabled: balanceSource === 'simulation' && allowed,
    lockedMessage: allowed ? null : aiFeatureLockedMessage(plan, feature),
  };
}

/**
 * Pemberitahuan jujur saat AI Document aktif di mode demo (paket
 * simulasi aktif memang berhak): menyebut sifat simulasi + hak paket
 * akun nyata, agar pengguna tidak mengira kredit yang terpotong
 * adalah penagihan nyata.
 */
export function aiDocumentDemoNotice(plan: CreditPlan): string {
  return (
    'MODE DEMO — kredit yang terpotong adalah kredit simulasi, bukan penagihan nyata. ' +
    `Paket simulasi saat ini: ${CREDIT_PLAN_LABELS[plan]}. Pada akun nyata fitur ini tersedia mulai paket Professional.`
  );
}

/**
 * Pesan penolakan yang jelas (Bahasa Indonesia) untuk fitur yang tidak
 * termasuk paket. Selalu menyebut: fitur, paket aktif, dan sifat demo.
 */
export function aiFeatureLockedMessage(plan: CreditPlan, feature: AiFeatureKey): string {
  const featureLabel = FEATURE_LABELS[feature];
  const planLabel = CREDIT_PLAN_LABELS[plan];
  if (plan === 'free') {
    return (
      `${featureLabel} tidak tersedia untuk paket ${planLabel}. ` +
      'Fitur AI paket Free hanya Chat AI, dan kredit Free (100 kredit sekali) hanya dapat dipakai di Chat AI. ' +
      'MODE DEMO — simulasi, bukan penagihan nyata.'
    );
  }
  return (
    `${featureLabel} tidak tersedia untuk paket ${planLabel}. ` +
    'Fitur ini tersedia mulai paket Professional. MODE DEMO — simulasi, bukan penagihan nyata.'
  );
}

/**
 * Kontrak klik terkunci (perbaikan 2026-12-03, Lane A): permukaan
 * AI yang memakai resolveAiFeatureGate di atas wajib menampilkan
 * lockedMessage saat tombolnya diklik dalam keadaan terkunci
 * (toast/pesan inline) — tombol terkunci tidak boleh sekadar
 * disabled tanpa penjelasan. DedAiInputView adalah permukaan
 * acuan untuk DED AI.
 */
