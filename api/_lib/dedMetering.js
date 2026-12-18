/**
 * api/_lib/dedMetering.js — Adapter metering DED AI ke batas bersama
 * ============================================================================
 * AKAR YANG DIPERBAIKI (laporan owner 2026-12-18): sesudah generate
 * DED RAB AI kredit tidak terpotong. Penyebabnya bukan settle yang
 * gagal diam-diam: jalur DED memang BELUM pernah di-metering nyata.
 * Wiring Push #66 hanya mengaktifkan Chat FAST
 * (isChatFastOperation di aiGateway.js); productId DED_AI_FAST /
 * DED_AI_DETAIL lolos ke provider tanpa reservasi/settle, adapter
 * dedBillingAdapter.js dorman tidak pernah dipanggil handler mana
 * pun, dan debit klien (chargeDedOnSuccess → consumeActual) pada
 * sumber saldo server adalah no-op tampilan. Provider bekerja,
 * ledger tidak bergerak.
 *
 * Adapter ini menutup celah itu di titik yang sama dengan Chat FAST:
 * setiap request gateway DED (satu pass pipeline DED di klien) yang
 * memakai provider AI berjalan lewat boundary persisten yang sama
 * (chatMeteringWiring.js: reservasi ter-flush SEBELUM provider,
 * settle/release ter-flush sesudahnya, gagal jujur berkode).
 *
 * IDENTITAS FITUR DITURUNKAN SERVER dari productId tervalidasi:
 * - DED_AI_FAST   → 'ded-ai/simple'  (reservasi flat 500)
 * - DED_AI_DETAIL → 'ded-ai/medium'  (reservasi flat 650)
 * Selaras pemetaan usageMetadata klien (FAST=simple, selain itu
 * medium). Kompleksitas pilihan user di UI TIDAK diterima sebagai
 * masukan billing (field billing klien ditolak boundary) — angka
 * flat adalah PLAFON RESERVASI per panggilan provider, bukan
 * tagihan: settle selalu dari usage token aktual provider
 * (pricingPolicy v1.1, pola dedBillingAdapter D11). Aktual melebihi
 * reservasi → REQUIRES_REVIEW oleh ledger, tanpa debit otomatis
 * di luar reservasi. Provider gagal tanpa usage terukur → release
 * penuh (tidak ada kerja AI = tidak potong); gagal dengan usage
 * terukur → settle parsial panggilan yang terjadi (Fix41).
 *
 * Gerbang AI_METERING_ENABLED mati / demo / tanpa JWT: gateway
 * mem-bypass adapter ini total (keputusan di aiGateway.js, sama
 * seperti Chat FAST) — perilaku lama utuh, nol panggilan billing.
 * Di dalam adapter sendiri gerbang mati juga bypass, agar aman
 * dipanggil langsung.
 */
import { isAiMeteringEnabled, CLIENT_BILLING_FIELDS } from './aiMetering.js';
import { usageCallsFromGatewayResult } from './chatFastMetering.js';

export const DED_FAST_FEATURE_KEY = 'ded-ai/simple';
export const DED_DETAIL_FEATURE_KEY = 'ded-ai/medium';

/**
 * Derivasi server kunci fitur DED dari productId tervalidasi.
 * Selain DED_AI_FAST/DED_AI_DETAIL → null (bukan operasi DED).
 */
export function deriveDedFeatureKey(input) {
  const { productId } = input || {};
  if (productId === 'DED_AI_FAST') return DED_FAST_FEATURE_KEY;
  if (productId === 'DED_AI_DETAIL') return DED_DETAIL_FEATURE_KEY;
  return null;
}

export function isDedOperation(input) {
  return deriveDedFeatureKey(input) !== null;
}

function validContext(context) {
  return Boolean(
    context &&
      typeof context.accountId === 'string' && context.accountId.length > 0 &&
      typeof context.workspaceId === 'string' && context.workspaceId.length > 0 &&
      typeof context.userId === 'string' && context.userId.length > 0,
  );
}

function findForbiddenClientFields(payload) {
  if (!payload || typeof payload !== 'object') return [];
  return CLIENT_BILLING_FIELDS.filter((f) =>
    Object.prototype.hasOwnProperty.call(payload, f));
}

/**
 * Jalankan satu request DED lewat metering. Kontrak hasil sama
 * seperti runChatFastWithMetering:
 * - Di luar cakupan / gerbang mati: { metered:false, featureKey, result }.
 * - Gerbang menyala, provider gagal: { metered:true, ok:false,
 *   status:'RELEASED'|parsial, result: hasil gateway yang gagal }.
 * - Gerbang menyala, sukses: { metered:true, ok:true, status,
 *   settledCredits?, result }.
 * - Ditolak sebelum eksekusi: { metered:true, ok:false, error,
 *   result:null } — provider TIDAK pernah dipanggil.
 */
export async function runDedWithMetering(args) {
  const a = args || {};
  if (typeof a.execute !== 'function') {
    throw new Error('runDedWithMetering: execute wajib berupa fungsi');
  }
  const featureKey = deriveDedFeatureKey({ productId: a.productId });
  if (!featureKey) {
    const result = await a.execute();
    return { metered: false, featureKey: null, result };
  }
  if (!isAiMeteringEnabled(a.env)) {
    const result = await a.execute();
    return { metered: false, bypassed: true, featureKey, result };
  }
  if (!validContext(a.context)) {
    return { metered: true, ok: false, error: 'AUTH_CONTEXT_REQUIRED', featureKey, result: null };
  }
  if (!a.boundary || typeof a.boundary.runMeteredOperation !== 'function') {
    return { metered: true, ok: false, error: 'METERING_BOUNDARY_UNAVAILABLE', featureKey, result: null };
  }
  const forbidden = findForbiddenClientFields(a.clientPayload);
  if (forbidden.length > 0) {
    return {
      metered: true, ok: false, error: 'CLIENT_BILLING_FIELDS_FORBIDDEN',
      fields: forbidden, featureKey, result: null,
    };
  }

  const idempotencyKey =
    a.idempotencyKey || (a.requestId ? `ded-${a.requestId}` : null);

  let failedGatewayResult = null;
  const run = await a.boundary.runMeteredOperation(
    a.context,
    {
      featureKey,
      idempotencyKey,
      ...(a.approvedMaxCredits != null ? { approvedMaxCredits: a.approvedMaxCredits } : {}),
    },
    async () => {
      const result = await a.execute();
      const usageCalls = usageCallsFromGatewayResult(result);
      if (!result || result.ok !== true) {
        failedGatewayResult = result || null;
        const err = new Error((result && result.error) || 'PROVIDER_FAILURE');
        err.code = (result && result.errorCode) || 'PROVIDER_FAILURE';
        if (usageCalls.length > 0) err.usageCalls = usageCalls;
        throw err;
      }
      if (usageCalls.length > 0) {
        return {
          provider: result.provider || null,
          model: result.model || null,
          usageCalls,
          result,
        };
      }
      const u = result.usage || null;
      const usage =
        u && Number.isSafeInteger(u.inputTokens) && Number.isSafeInteger(u.outputTokens)
          ? {
              tokensIn: u.inputTokens,
              tokensOut: u.outputTokens,
              tokensCached: u.cachedTokens == null ? 0 : u.cachedTokens,
            }
          : null; // bukti hilang → boundary → REQUIRES_REVIEW, bukan angka karangan
      return { provider: result.provider || null, model: result.model || null, usage, result };
    },
  );

  if (!run.ok && failedGatewayResult && (run.status === 'RELEASED' || run.partial)) {
    return {
      metered: true, ok: false, status: run.status,
      partial: run.partial === true,
      settledCredits: run.settledCredits != null ? run.settledCredits : null,
      releasedCredits: run.releasedCredits != null ? run.releasedCredits : null,
      estimateVsActual: run.estimateVsActual || null,
      error: run.error, record: run.record || null, result: failedGatewayResult,
    };
  }
  if (run.duplicate) {
    return {
      metered: true, ok: Boolean(run.ok), duplicate: true,
      status: run.status, error: run.ok ? 'OPERATION_ALREADY_COMPLETED' : run.error,
      record: run.record || null, result: null,
    };
  }
  if (!run.ok) {
    return {
      metered: true, ok: false, error: run.error, status: run.status,
      record: run.record || null, result: null,
    };
  }
  return {
    metered: true, ok: true, status: run.status, record: run.record || null,
    settledCredits: run.settledCredits != null ? run.settledCredits : null,
    releasedCredits: run.releasedCredits != null ? run.releasedCredits : null,
    estimateVsActual: run.estimateVsActual || null,
    result: run.result !== undefined ? run.result : null,
  };
}
