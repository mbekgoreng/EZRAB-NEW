/**
 * api/_lib/documentMetering.js — Adapter metering Document AI ke batas bersama
 * ============================================================================
 * AKAR YANG DIPERBAIKI (2026-12-19): Document AI adalah permukaan AI
 * terakhir yang masih gratis pada saldo server. Chat AI ter-metering
 * (Push #66, terbukti live) dan DED ter-metering per panggilan provider
 * (Push #69, dedMetering.js), tetapi productId DOKUMEN_AI lolos ke
 * provider tanpa reservasi/settle: kondisi realMeteringApplies di
 * aiGateway.js hanya mencakup Chat FAST + DED, dan debit klien
 * (consume/consumeActual 'ai-document' di DocAnalyzer/DocCreator/
 * DocEnhance/DocStudioReview/Chat headless) pada sumber saldo server
 * adalah no-op tampilan. Provider bekerja, ledger tidak bergerak.
 *
 * Adapter ini menutup celah itu di titik yang sama dengan DED: setiap
 * request gateway DOKUMEN_AI (satu panggilan provider — mode SUMMARY/
 * QA/CHAT/EXTRACT/COMPARE/CHECKLIST/DRAFT/ENHANCE/TRANSLATE di
 * document-ai/service.ts, termasuk potongan map-reduce per chunk,
 * orchestrator Document Studio di atasnya, ringkasan headless dari
 * Chat AI, dan OCR nota aiReceiptIntelligence yang memakai productId
 * yang sama) berjalan lewat boundary persisten yang sama
 * (chatMeteringWiring.js: reservasi ter-flush SEBELUM provider,
 * settle/release ter-flush sesudahnya, gagal jujur berkode).
 *
 * IDENTITAS FITUR DITURUNKAN SERVER dari productId tervalidasi:
 * DOKUMEN_AI → featureKey kanonis yang SUDAH ada di matriks
 * 'ai-document/analysis' (FLAT_DRAFT, featureBillingMatrix.js) dengan
 * pricingFeatureKey 'ai-document/complex' (tarif draft yang sudah ada
 * di creditPricing.js: { min:100, max:250 }) — persis resolusi yang
 * sudah dirancang resolveGatewayFeature di aiMetering.js untuk
 * kategori 'complex'. Kunci baru 'document-ai/*' TIDAK dikarang:
 * konvensi repo untuk fitur ini adalah 'ai-document/*' (matriks,
 * tarif, consume klien, modelMasking).
 *
 * KENAPA KATEGORI COMPLEX (reservasi flat 250) UNTUK SEMUA MODE:
 * gateway hanya menerima productId — mode dokumen (SUMMARY s.d.
 * TRANSLATE) dan kategori simple/complex pilihan UI TIDAK sampai ke
 * server dan tidak boleh diterima sebagai masukan billing (field
 * billing klien ditolak boundary). Satu plafon reservasi per panggilan
 * provider harus menampung panggilan terbesar yang sah: prompt
 * Document AI dibatasi ±30.000 karakter (MAX_AI_REQUEST_CHARS) dengan
 * plafon keluaran 4.000 token → pemakaian terbobot satu attempt
 * ±(7.500 + 3×4.000)/200 ≈ 98 kredit; attempt failover kedua yang
 * sama-sama terukur usage-nya menggandakan angka itu (±196), dan OCR
 * nota membawa token gambar yang tidak terikat batas karakter.
 * Plafon simple (100) akan rutin terlampaui → REQUIRES_REVIEW massal;
 * plafon complex (250) yang sudah ada di tarif draft menampungnya.
 * Angka flat adalah PLAFON RESERVASI per panggilan, bukan tagihan:
 * settle selalu dari usage token aktual provider (pricingPolicy
 * v1.1, pola DED). Aktual melebihi reservasi → REQUIRES_REVIEW oleh
 * ledger, tanpa debit otomatis di luar reservasi. Provider gagal
 * tanpa usage terukur → release penuh (tidak ada kerja AI = tidak
 * potong); gagal dengan usage terukur → settle parsial panggilan
 * yang terjadi (Fix41).
 *
 * Entitlement paket TIDAK diubah di sini: gerbang klien yang sudah
 * ada (resolveAiFeatureGate 'ai-document' — Professional/Business,
 * Free/Starter terkunci, demo simulasi) tetap satu-satunya gerbang
 * paket, sama seperti DED yang juga tidak menegakkan paket di
 * adapter servernya. Adapter ini hanya memastikan kerja provider
 * yang benar-benar berjalan ter-reserve/ter-settle.
 *
 * Gerbang AI_METERING_ENABLED mati / demo / tanpa JWT: gateway
 * mem-bypass adapter ini total (keputusan di aiGateway.js, sama
 * seperti Chat FAST + DED) — perilaku lama utuh, nol panggilan
 * billing. Di dalam adapter sendiri gerbang mati juga bypass, agar
 * aman dipanggil langsung.
 */
import { isAiMeteringEnabled, CLIENT_BILLING_FIELDS } from './aiMetering.js';
import { usageCallsFromGatewayResult } from './chatFastMetering.js';

export const DOCUMENT_FEATURE_KEY = 'ai-document/analysis';
export const DOCUMENT_PRICING_FEATURE_KEY = 'ai-document/complex';
export const DOCUMENT_PRODUCT_ID = 'DOKUMEN_AI';

/**
 * Derivasi server kunci fitur Document AI dari productId tervalidasi.
 * Selain DOKUMEN_AI → null (bukan operasi Document AI).
 */
export function deriveDocumentFeatureKey(input) {
  const { productId } = input || {};
  if (productId === DOCUMENT_PRODUCT_ID) return DOCUMENT_FEATURE_KEY;
  return null;
}

export function isDocumentOperation(input) {
  return deriveDocumentFeatureKey(input) !== null;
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
 * Jalankan satu request Document AI lewat metering. Kontrak hasil sama
 * seperti runDedWithMetering:
 * - Di luar cakupan / gerbang mati: { metered:false, featureKey, result }.
 * - Gerbang menyala, provider gagal: { metered:true, ok:false,
 *   status:'RELEASED'|parsial, result: hasil gateway yang gagal }.
 * - Gerbang menyala, sukses: { metered:true, ok:true, status,
 *   settledCredits?, result }.
 * - Ditolak sebelum eksekusi: { metered:true, ok:false, error,
 *   result:null } — provider TIDAK pernah dipanggil.
 */
export async function runDocumentWithMetering(args) {
  const a = args || {};
  if (typeof a.execute !== 'function') {
    throw new Error('runDocumentWithMetering: execute wajib berupa fungsi');
  }
  const featureKey = deriveDocumentFeatureKey({ productId: a.productId });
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
    a.idempotencyKey || (a.requestId ? `doc-${a.requestId}` : null);

  let failedGatewayResult = null;
  const run = await a.boundary.runMeteredOperation(
    a.context,
    {
      featureKey,
      pricingFeatureKey: DOCUMENT_PRICING_FEATURE_KEY,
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
