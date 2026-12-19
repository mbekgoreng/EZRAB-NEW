/**
 * EZRAB AI TOOLS — No-Fallback AI Provider Client
 *
 * The ONLY channel the three AI products use to reach a model.
 * Enforces the registry gate: sends `getModelTarget(productId).model` verbatim.
 * Throws/surfaces MODEL_MISMATCH if anything changes it. Never fabricates success.
 */

import { getModelTarget } from './aiModelRegistry';
import { aiToolsError, AIToolsStructuredError, AIToolsErrorCode } from './types';
import { aiGatewayAuthHeaders, aiGatewayWorkspaceHeaders } from './aiGatewayAuth';
import {
  createSseParser,
  createLegStaging,
  type StreamEvent,
  type StreamErrorEvent,
  type StreamMessageCompleteEvent,
} from './ezrab-ai/streamEvents';
import {
  withTimeout,
  isAiTimeoutError,
  AI_GATEWAY_AUTH_TIMEOUT_MS,
  AI_GATEWAY_AUTH_TIMEOUT_MESSAGE,
} from './withTimeout';

export type { AIProductId } from './aiModelRegistry';

export interface AiToolsRequest {
  productId: 'EZRAB_AI' | 'DED_AI_FAST' | 'DED_AI_DETAIL' | 'DOKUMEN_AI';
  prompt: string;
  systemPrompt?: string;
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  imageDataBase64?: string;
  imageMimeType?: string;
  pdfDataBase64?: string;
  mode?: 'fast' | 'advanced';
  /** Kunci idempotensi operasi pemanggil. Dikirim apa adanya sebagai
   *  header Idempotency-Key pada panggilan gateway (jalur browser);
   *  klien TIDAK membuat/mengubah kunci — satu operasi = satu kunci,
   *  ditentukan pemanggil. Jalur non-gateway (adapter Node) tidak
   *  terpengaruh.
   *
   *  SATU pengecualian (LIVE-AI-FIX 2026-11-15): percobaan ulang JSON-only
   *  internal memakai kunci TURUNAN (`<kunci>:json-retry-1`) — operasi
   *  yang BERBEDA (prompt berbeda) sehingga TIDAK BOLEH me-replay respons
   *  pertama; gateway me-replay respons sukses untuk kunci yang sama
   *  (TTL 120 dtk, per-instance) dan respons prosa itu "sukses" di mata
   *  gateway (tanpa validasi JSON server-side). Lihat
   *  deriveJsonRetryIdempotencyKey. Diratifikasi owner 2026-11-15 18:39 WIB. */
  idempotencyKey?: string;
  /**
   * G3 (2026-11-13, K-10) — id proyek aktif pemanggil, dikirim apa adanya
   * di body gateway (jalur browser). Server saat ini belum membaca field
   * ini; klien mengirimnya agar konteks proyek tersedia bila server
   * diaktifkan nanti. Opsional — absen bila tanpa proyek aktif, dan
   * body tidak memuat kunci `projectId` sama sekali dalam kasus itu.
   */
  projectId?: string;
  /**
   * FINAL HARDENING §8 (2026-11-11) — sinyal pembatalan MILIK PEMANGGIL
   * (AbortSignal dari AbortController view), diteruskan apa adanya —
   * klien TIDAK membuat controller pengganti untuknya. Jalur browser:
   * sinyal ini dihubungkan ke controller timeout internal sehingga
   * abort pemanggil membatalkan fetch gateway yang sedang berjalan.
   * Jalur Node: adapter server tidak menerima AbortSignal — sinyal
   * diabaikan di sana (batas terdokumentasi di
   * bukti/timing-cancellation.md). Gateway serverless juga tidak
   * meneruskan disconnect klien ke fetch provider; abort di sini
   * menghentikan MENUNGGU di klien, bukan pekerjaan provider.
   */
  signal?: AbortSignal;
}

/**
 * SPRINT 5 (X2) — Usage provider ternormalisasi (SATU tipe bersama
 * untuk jalur browser & Node). Semua field token `number | null`:
 * null = provider/gateway TIDAK melaporkan angka itu. Nilai absen
 * TIDAK PERNAH dinormalisasi menjadi 0 — nol hanya sah bila provider
 * benar-benar mengukur nol (`usageStatus: 'measured_zero'`).
 * - cachedTokens: token input yang dilayani dari cache (sudah termasuk
 *   di dalam inputTokens menurut pelaporan provider — jangan dijumlah
 *   ulang).
 * - reasoningTokens: token penalaran (sudah termasuk di dalam
 *   outputTokens menurut pelaporan provider).
 */
export interface AiToolsUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedTokens: number | null;
  reasoningTokens: number | null;
  /** Tag sumber pelaporan ('gemini_usageMetadata' | 'oai_usage' | 'node_adapter'); bukan identitas penagih. */
  source: string | null;
}

/** Keadaan bukti usage — selaras skema client-safe gateway (X1/X4). */
export type AiToolsUsageStatus = 'measured' | 'measured_zero' | 'missing' | 'malformed';

/** Satu attempt dalam riwayat failover gateway, bentuk client-safe (X1). */
export interface AiToolsAttemptEvidence {
  provider: string | null;
  model: string | null;
  ok: boolean;
  ms: number | null;
  /** Hanya pada attempt gagal; teks error mentah tidak pernah diteruskan. */
  errorClass?: string;
  usage: AiToolsUsage | null;
  usageStatus: AiToolsUsageStatus;
}

const usageTokenOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

const USAGE_TOKEN_FIELDS = ['inputTokens', 'outputTokens', 'totalTokens', 'cachedTokens', 'reasoningTokens'] as const;

/**
 * Normalisasi usage mentah (respons gateway / adapter Node) menjadi
 * AiToolsUsage + status. Aturan kejujuran: absen → null; rusak →
 * 'malformed' + usage null (tidak pernah menjadi jumlah karangan);
 * semua angka nol persis → 'measured_zero' (berbeda dari 'missing').
 * Pure + exported untuk tes.
 */
export function normalizeAiUsage(
  raw: unknown,
  reportedStatus?: unknown,
): { usage: AiToolsUsage | null; usageStatus: AiToolsUsageStatus } {
  if (raw == null) return { usage: null, usageStatus: 'missing' };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { usage: null, usageStatus: 'malformed' };
  const rec = raw as Record<string, unknown>;
  const usage = {} as AiToolsUsage;
  let numericCount = 0;
  let allZero = true;
  let sawInvalid = false;
  for (const f of USAGE_TOKEN_FIELDS) {
    const v = rec[f];
    if (v === undefined) { usage[f] = null; continue; }
    const n = usageTokenOrNull(v);
    if (n !== null) { usage[f] = n; numericCount++; if (n !== 0) allZero = false; }
    else if (v === null) usage[f] = null;
    else { usage[f] = null; sawInvalid = true; }
  }
  usage.source = typeof rec.source === 'string' ? rec.source : null;
  if (numericCount === 0) {
    if (sawInvalid) return { usage: null, usageStatus: 'malformed' };
    // Tanpa satu pun angka terukur → bentuk kanonik tanpa-bukti:
    // usage null + 'missing' (kerangka semua-null tidak diteruskan).
    return { usage: null, usageStatus: 'missing' };
  }
  const computed: AiToolsUsageStatus = allZero ? 'measured_zero' : 'measured';
  // Status yang dilaporkan gateway (X1) dihormati bila sah & konsisten
  // dengan angka yang lolos normalisasi; selain itu hasil hitung lokal.
  const reported = typeof reportedStatus === 'string' ? reportedStatus : '';
  if ((reported === 'measured' || reported === 'measured_zero') && reported !== computed) {
    return { usage, usageStatus: computed };
  }
  return { usage, usageStatus: computed };
}

/** Normalisasi satu entri attempts[] gateway (X1) — defensif, tanpa fabrikasi. */
export function normalizeAiAttempt(raw: unknown): AiToolsAttemptEvidence | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const { usage, usageStatus } = normalizeAiUsage(rec.usage ?? null, rec.usageStatus);
  const out: AiToolsAttemptEvidence = {
    provider: typeof rec.provider === 'string' ? rec.provider : null,
    model: typeof rec.model === 'string' ? rec.model : null,
    ok: rec.ok === true,
    ms: usageTokenOrNull(rec.ms),
    usage,
    usageStatus,
  };
  if (!out.ok) out.errorClass = typeof rec.errorClass === 'string' ? rec.errorClass : 'unknown';
  return out;
}

export interface AiToolsSuccess<T = unknown> {
  success: true;
  content: string;
  structured: T | null;
  requestId: string;
  /** Identitas provider/model AKTUAL yang melayani (dari respons gateway /
   * adapter), diteruskan agar provenance hasil tidak perlu menebak.
   * null bila sumber tidak menyediakannya — pemanggil wajib jujur soal itu. */
  provider?: string | null;
  model?: string | null;
  /** SPRINT 5 (X2): usage attempt FINAL yang melayani, ternormalisasi.
   * null = tidak dilaporkan (lihat usageStatus); JANGAN dianggap nol. */
  usage?: AiToolsUsage | null;
  /** SPRINT 5 (X2): keadaan bukti usage (measured/measured_zero/missing/malformed). */
  usageStatus?: AiToolsUsageStatus;
  /** SPRINT 5 (X2): riwayat attempt gateway client-safe (X1); jalur Node: undefined (adapter tak mengekspos riwayat). */
  attempts?: AiToolsAttemptEvidence[];
  /** W2-DED (2026-12-01): true bila model berhenti karena plafon token
   * (gateway E-02) — konten mungkin tidak lengkap walau JSON ter-parse.
   * Pemanggil JSON (DED Full AI) memperlakukannya seperti MALFORMED
   * (split-retry), bukan rencana utuh. Absen = tidak terpotong. */
  truncated?: boolean;
}

export type AiToolsResult<T = unknown> = AiToolsSuccess<T> | AIToolsStructuredError;

// Plafon timeout SEMUA permintaan AI (2026-11-20: 180->300 dtk atas
// keputusan owner "coba 5 menit aja") — plafon fungsi Vercel 300 dtk
// adalah dindingnya; klien meng-abort di timeoutMs + 1 dtk.
const MAX_TIMEOUT_MS = 300_000;

/**
 * Map a gateway HTTP failure onto a user-facing error (Fase 3B).
 * Pure + exported for tests. The server's errorCode distinguishes an AUTH
 * rejection (401 — the gateway refused the request) and a DEMO restriction
 * (403 DEMO_RESTRICTED) from an origin rejection (403) — three causes that
 * used to collapse into one generic message.
 *
 * F3 honesty fix: this build ships with AUTH_ENABLED=false — there is NO
 * sign-in screen the user could go to. The old messages ("Silakan login
 * kembali…") instructed an action that does not exist in the app and hid
 * the real cause. Messages now name the actual cause (the gateway/server
 * refused access) and the actions that actually exist: retry, or check
 * the app's access code (kode akses) that gates this deployment.
 */
export function mapGatewayHttpError(
  status: number,
  serverErrorCode: string,
  failureClass?: string,
): { code: AIToolsErrorCode; message: string; retryable: boolean } {
  // Fix round 6 (2026-12-03): rantai gateway yang seluruh attempt-nya
  // timeout percobaan 55 dtk adalah MODEL_TIMEOUT, bukan gangguan
  // generik — pesan menyebut timeout apa adanya agar pengguna (dan
  // jalur split-retry) tahu sebab sebenarnya.
  if (serverErrorCode === 'AI_UNAVAILABLE' && failureClass === 'timeout') {
    return {
      code: 'MODEL_TIMEOUT',
      message:
        'Model AI tidak merespons dalam batas waktu percobaan (timeout). Coba lagi; untuk dokumen besar, mode Cepat atau cakupan halaman lebih kecil biasanya lolos.',
      retryable: true,
    };
  }
  if (status === 401 || serverErrorCode === 'AUTH_REQUIRED') {
    return {
      code: 'AUTH_REQUIRED',
      message:
        'Akses AI ditolak oleh gerbang server. Coba lagi sebentar lagi; bila tetap gagal, periksa kode akses aplikasi Anda.',
      retryable: false,
    };
  }
  if (serverErrorCode === 'DEMO_RESTRICTED') {
    return {
      code: 'DEMO_RESTRICTED',
      message:
        'Mode Demo tidak mengizinkan permintaan ini. Coba permintaan yang lebih sederhana, atau coba lagi nanti.',
      retryable: false,
    };
  }
  // Audit 2026-10-31 (uji dinamis E6): kode dari perbaikan gateway F1 harus
  // sampai ke pengguna sebagai sebab yang sebenarnya — sebelumnya tertelan
  // pesan generik "gagal memproses" sehingga penolakan kebijakan konten
  // terlihat seperti gangguan layanan.
  if (serverErrorCode === 'CONTENT_REJECTED') {
    return {
      code: 'CONTENT_REJECTED',
      message:
        'Permintaan ditolak oleh kebijakan konten provider AI. Ubah rumusan permintaan Anda, lalu coba lagi.',
      retryable: false,
    };
  }
  if (serverErrorCode === 'AI_BAD_REQUEST') {
    return {
      code: 'AI_BAD_REQUEST',
      message:
        'Permintaan tidak valid untuk provider AI. Persingkat atau sederhanakan permintaan Anda.',
      retryable: false,
    };
  }
  // Sprint 1 (Workstream C): kegagalan ukuran dari validasi gateway harus
  // sampai sebagai sebab sebenarnya — bukan MODEL_ERROR generik. Pesan
  // jujur: muatan terlalu besar untuk satu permintaan; fitur yang mendukung
  // pemrosesan bertahap (mis. Analisis Dokumen) membaginya otomatis.
  if (status === 400 && serverErrorCode === 'PAYLOAD_TOO_LARGE') {
    return {
      code: 'PAYLOAD_TOO_LARGE',
      message:
        'Dokumen/permintaan terlalu besar untuk diproses dalam satu permintaan. Pada fitur yang mendukung, dokumen diproses dalam beberapa bagian; bila Anda melihat pesan ini, persingkat isi yang dikirim lalu coba lagi.',
      retryable: false,
    };
  }
  if (status === 400 && serverErrorCode === 'INVALID_REQUEST') {
    return {
      code: 'INVALID_REQUEST',
      message:
        'Permintaan tidak valid dan ditolak oleh gerbang server sebelum mencapai AI. Periksa isi permintaan Anda, lalu coba lagi.',
      retryable: false,
    };
  }
  const message =
    status === 403
      ? 'AI Online sementara tidak dapat diakses. Silakan coba lagi nanti.'
      : status === 429
        ? 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.'
        : status >= 500
          ? 'Layanan AI sedang gangguan. Silakan coba lagi nanti.'
          : 'Layanan AI gagal memproses permintaan.';
  return { code: 'MODEL_ERROR', message, retryable: status >= 500 || status === 429 };
}

/**
 * Index just past the balanced close of the JSON value that starts at
 * `start` (text[start] must be '{' or '['), honouring string literals and
 * backslash escapes so braces inside strings don't affect depth.
 * Returns -1 when the value never balances out.
 */
export function balancedJsonEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Scan `text` for balanced '{'…'}' / '['…']' spans and return the longest
 * one that parses as JSON (after a trailing-comma cleanup), or undefined
 * when nothing parses. Used by extractJson so prose brackets can never
 * hijack payload extraction.
 */
export function scanLongestParseableJson(text: string): unknown {
  let best: unknown = undefined;
  let bestLen = -1;
  let candidates = 0;
  for (let i = 0; i < text.length && candidates < 200; i++) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    candidates++;
    const end = balancedJsonEnd(text, i);
    if (end === -1) continue;
    const slice = text.slice(i, end);
    if (slice.length <= bestLen) continue;
    try {
      best = JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
      bestLen = slice.length;
    } catch {
      /* not valid JSON — keep scanning */
    }
  }
  return best;
}

/**
 * MAGIC-AI-FIX (2026-11-13) — pemetaan timeout resolusi auth pra-fetch
 * menjadi structured error MODEL_TIMEOUT dengan pesan banner yang presis.
 * Pure + exported untuk tes. Pemanggil (modal) menampilkan `message` ini
 * sebagai banner TERLIHAT; identitas TIDAK PERNAH di-downgrade diam-diam
 * ke tanpa-header.
 */
export function authTimeoutResult(stage: string): AIToolsStructuredError {
  return aiToolsError('MODEL_TIMEOUT', `${stage}:auth`, AI_GATEWAY_AUTH_TIMEOUT_MESSAGE, {
    retryable: true,
  });
}

// ---------------------------------------------------------------------------
// LIVE-AI-FIX (2026-11-15) — satu percobaan ulang JSON-only + cuplikan mentah
// pada MALFORMED_JSON. Temuan uji live Preview b8c420a: submit Magic AI jalur
// langsung gagal dengan banner 'Respons model tidak valid sebagai JSON.'
// sesudah ±60 dtk, 0 item masuk. Penelusuran jalur instruksi JSON:
//  - Jalur browser (yang gagal di live): modal mengirim jsonMode:true +
//    system prompt berisi skema JSON; gateway meneruskannya ke provider
//    sebagai flag native (callOAI: response_format {type:'json_object'},
//    callGemini: responseMimeType 'application/json') — TETAPI gateway
//    TIDAK memvalidasi JSON server-side dan mengembalikan
//    {success:true, content} apa adanya. extractJson (sudah toleran:
//    strip fence + scan span seimbang terpanjang) tidak menemukan JSON
//    yang bisa di-parse → model live mengembalikan prosa murni (atau
//    teks terpotong) walau flag + skema sudah diberikan.
//  - Jalur Node: sama — adapter menyetel flag native yang sama dan
//    mencoba JSON.parse ke structuredData; gagal parse jatuh ke
//    extractJson yang sama.
// Karena flag terstruktur SUDAH ada dan terbukti tidak cukup, satu-satunya
// tuas yang tersisa di sisi klien adalah instruksi JSON-only di LEVEL
// PROMPT (teks, di akhir prompt pengguna — efek resensi). Retry dibatasi
// SATU kali, hanya untuk kegagalan parse jsonMode (`:parse`) — BUKAN
// untuk kegagalan transport (`:http`, body 200 bukan JSON) dan bukan
// untuk EMPTY_RESPONSE / timeout / error lain. Parse sukses tidak berubah.
// ---------------------------------------------------------------------------

/** Instruksi JSON-only yang ditambahkan di akhir prompt pengguna pada
 *  SATU-SATUNYA percobaan ulang sesudah kegagalan parse. Sengaja
 *  agnostik-skema ("satu objek JSON valid") agar berlaku untuk semua
 *  pemanggil jsonMode — skema spesifik tetap hidup di system prompt
 *  masing-masing. ~270 karakter: jauh di bawah batas prompt gateway
 *  (32000 karakter) untuk prompt Magic AI; pemanggil dengan prompt
 *  mendekati batas tetap berisiko 400 pada percobaan ulang (dicatat di
 *  laporan — kegagalan pertama sudah terjadi, jadi hasil tidak memburuk). */
export const JSON_ONLY_RETRY_INSTRUCTION =
  '\n\n[FORMAT WAJIB: jawaban sebelumnya tidak dapat dibaca sebagai JSON. ' +
  'Balas HANYA dengan satu objek JSON valid — tanpa penjelasan, tanpa kalimat pembuka, ' +
  'tanpa teks apa pun di luar JSON, dan tanpa blok kode markdown. ' +
  'Mulai jawaban langsung dengan karakter { dan akhiri dengan }.]';

/** Catatan diagnosis yang ditambahkan ke `details` bila percobaan ulang
 *  sudah habis dan respons tetap bukan JSON. */
export const JSON_RETRY_EXHAUSTED_NOTE =
  'Percobaan ulang JSON-only (1x) sudah dilakukan; respons tetap bukan JSON.';

/** Panjang maksimum konten cuplikan respons mentah di detail error
 *  MALFORMED_JSON (penanda "[dipotong]" di luar hitungan ini). */
export const MALFORMED_JSON_SNIPPET_MAX_CHARS = 200;

/**
 * Cuplikan respons mentah untuk detail error diagnosis — whitespace
 * diratakan (prosa berbaris baru tidak menghabiskan anggaran), dipotong
 * pada 200 karakter dengan penanda bila terpotong. Ini OUTPUT MODEL
 * (bukan kredensial): tidak pernah mengandung header auth / kunci —
 * yang dicuplik hanyalah teks respons yang gagal di-parse. Pure +
 * exported untuk tes.
 */
export function rawResponseSnippet(raw: string): string {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (text.length <= MALFORMED_JSON_SNIPPET_MAX_CHARS) return text;
  return `${text.slice(0, MALFORMED_JSON_SNIPPET_MAX_CHARS)}… [dipotong]`;
}

/**
 * Error terstruktur MALFORMED_JSON untuk kegagalan parse sisi klien
 * (`:parse`). `message` TIDAK berubah ('Respons model tidak valid
 * sebagai JSON.') sehingga banner yang dilihat user tetap bersih;
 * cuplikan mentah masuk ke `details` HANYA untuk diagnosis (tidak ada
 * UI yang me-render `details`). Pure + exported untuk tes.
 */
export function malformedJsonParseError(
  stage: string,
  rawContent: string,
  opts?: { retried?: boolean },
): AIToolsStructuredError {
  const details = [`Cuplikan respons mentah: ${rawResponseSnippet(rawContent)}`];
  if (opts?.retried) details.push(JSON_RETRY_EXHAUSTED_NOTE);
  return aiToolsError('MALFORMED_JSON', `${stage}:parse`, 'Respons model tidak valid sebagai JSON.', {
    retryable: true,
    details,
  });
}

/**
 * Kunci idempotensi untuk percobaan ulang JSON-only. WAJIB BERBEDA dari
 * kunci percobaan pertama: gateway menyimpan respons SUKSES pertama
 * untuk satu kunci (TTL 120 dtk, per-instance serverless) dan
 * me-replay-nya verbatim — respons prosa itu "sukses" di mata gateway,
 * sehingga retry dengan kunci sama akan menerima prosa YANG SAMA (bila
 * mengenai instance yang sama) dan retry menjadi sia-sia secara flaky.
 * Kunci turunan = kunci pemanggil + ':json-retry-1' (deterministik,
 * bukan identitas karangan). Bila turunan melebihi batas 128 karakter
 * gateway, kunci DIHILANGKAN (tanpa idempotensi) daripada dipotong
 * kembali menjadi kunci asli. Pure + exported untuk tes.
 */
export function deriveJsonRetryIdempotencyKey(key: string | undefined): string | undefined {
  if (!key) return undefined;
  const derived = `${key}:json-retry-1`;
  return derived.length <= 128 ? derived : undefined;
}

/**
 * Membangun request percobaan ulang JSON-only: prompt asli + instruksi
 * JSON-only yang lebih tegas, kunci idempotensi turunan. Semua field
 * lain (temperature, maxTokens, timeoutMs, signal, mode, media,
 * projectId) diteruskan apa adanya — retry adalah panggilan model yang
 * sama dengan instruksi format yang lebih tegas, bukan operasi baru.
 * Pure + exported untuk tes.
 */
export function buildJsonOnlyRetryRequest(request: AiToolsRequest): AiToolsRequest {
  return {
    ...request,
    prompt: `${request.prompt}${JSON_ONLY_RETRY_INSTRUCTION}`,
    idempotencyKey: deriveJsonRetryIdempotencyKey(request.idempotencyKey),
  };
}

/**
 * Pemetaan errorCode event `stream_error` gateway ke kode error klien.
 * Pesan event dipakai apa adanya (gateway sudah user-safe); kode yang
 * tidak dikenal dipetakan ke MODEL_ERROR retryable (gangguan transien).
 * Pure + exported untuk tes.
 */
export function mapStreamError(
  event: StreamErrorEvent,
  stage: string,
): AIToolsStructuredError {
  const serverCode = event.errorCode;
  let code: AIToolsErrorCode;
  let retryable: boolean;
  switch (serverCode) {
    case 'CONTENT_REJECTED':
      code = 'CONTENT_REJECTED';
      retryable = false;
      break;
    case 'AI_BAD_REQUEST':
      code = 'AI_BAD_REQUEST';
      retryable = false;
      break;
    case 'MEDIA_NOT_SUPPORTED_FOR_MODE':
      code = 'INVALID_REQUEST';
      retryable = false;
      break;
    case 'AUTH_REQUIRED':
      code = 'AUTH_REQUIRED';
      retryable = false;
      break;
    case 'DEMO_RESTRICTED':
      code = 'DEMO_RESTRICTED';
      retryable = false;
      break;
    case 'PAYLOAD_TOO_LARGE':
      code = 'PAYLOAD_TOO_LARGE';
      retryable = false;
      break;
    case 'RATE_LIMITED':
      code = 'MODEL_ERROR';
      retryable = true;
      break;
    default:
      // Fix round 6: rantai yang seluruh attempt-nya timeout adalah
      // MODEL_TIMEOUT (sebab sebenarnya), bukan gangguan generik.
      if (serverCode === 'AI_UNAVAILABLE' && event.failureClass === 'timeout') {
        code = 'MODEL_TIMEOUT';
        retryable = true;
        break;
      }
      // AI_UNAVAILABLE + kode tak dikenal = gangguan layanan (transien).
      code = 'MODEL_ERROR';
      retryable = event.retryable === true;
      break;
  }
  return aiToolsError(code, `${stage}:stream`, event.message || 'Layanan AI gagal memproses permintaan.', {
    retryable,
  });
}

/**
 * Callback streaming untuk executeStream(). onEvent menerima SEMUA event
 * tervalidasi (urutan jaringan); onDelta hanya delta konten; onFirstChunk
 * dipanggil SEKALI pada content_delta pertama — sinyal yang dipakai Fase 2
 * untuk membatalkan waitForMinimum (token pertama langsung tampil).
 * Konten parsial yang sudah disampaikan via callback adalah milik
 * pemanggil — hasil akhir executeStream TIDAK membawa konten parsial
 * pada kegagalan (Fase 2 menyimpannya di conversation store).
 */
export interface AiToolsStreamHandlers {
  onEvent?: (event: StreamEvent) => void;
  onDelta?: (delta: string, leg: number) => void;
  onFirstChunk?: () => void;
}

export class AiToolsProviderClient {
  /**
   * Satu panggilan model. LIVE-AI-FIX (2026-11-15): bila jsonMode dan
   * respons gagal di-parse (`:parse`), execute memanggil dirinya sendiri
   * SATU kali dengan instruksi JSON-only yang lebih tegas
   * (buildJsonOnlyRetryRequest) lalu mengembalikan hasil percobaan kedua
   * apa adanya. `_jsonRetryUsed` adalah flag INTERNAL pencegah retry
   * berulang — pemanggil TIDAK PERNAH mengisinya (default false).
   * Retry dibatalkan bila sinyal pemanggil sudah aborted. Parse sukses,
   * non-jsonMode, dan kegagalan non-parse tidak pernah me-retry.
   */
  public async execute<T = unknown>(request: AiToolsRequest, _jsonRetryUsed = false): Promise<AiToolsResult<T>> {
    const target = getModelTarget(request.productId);
    const isNode = typeof window === 'undefined';
    const stage = request.productId;

    if (isNode) {
      try {
        const { loadServerEnv } = await import(/* @vite-ignore */ '../../server/config/loadServerEnv');
        loadServerEnv();
        const { chatOpenAiCompatible, chatGemini } = await import(/* @vite-ignore */ '../../server/providers/multiProvider/adapters');
        const payload: any = {
          providerId: target.provider,
          modelId: target.model,
          prompt: request.prompt,
          systemPrompt: request.systemPrompt,
          jsonMode: Boolean(request.jsonMode),
          temperature: request.temperature ?? 0.1,
          maxTokens: request.maxTokens ?? 6000,
          timeoutMs: Math.min(request.timeoutMs ?? 60000, MAX_TIMEOUT_MS),
          imageDataBase64: request.imageDataBase64,
          imageMimeType: request.imageMimeType || 'image/png',
          pdfDataBase64: request.pdfDataBase64,
          mode: request.mode,
        };
        const result =
          target.provider === 'gemini'
            ? await chatGemini(payload)
            : await chatOpenAiCompatible(payload);

        if (!result || typeof result.content !== 'string' || result.content.trim() === '') {
          return aiToolsError('EMPTY_RESPONSE', stage, 'Model mengembalikan respons kosong.', { retryable: true });
        }

        let structured: T | null = null;
        if (request.jsonMode) {
          try {
            structured = (result.structuredData as T) ?? this.extractJson<T>(result.content);
          } catch {
            // LIVE-AI-FIX (2026-11-15): model mengembalikan teks tanpa
            // JSON yang bisa di-parse — coba SATU kali lagi dengan
            // instruksi JSON-only di level prompt. Retry tidak berulang
            // (_jsonRetryUsed) dan dibatalkan bila pemanggil abort.
            if (!_jsonRetryUsed && !request.signal?.aborted) {
              return this.execute<T>(buildJsonOnlyRetryRequest(request), true);
            }
            return malformedJsonParseError(stage, result.content, { retried: _jsonRetryUsed });
          }
        }

        // SPRINT 5 (X2): adapter Node melaporkan identitas AKTUAL lewat
        // `providerId`/`modelId` — nama field lama (`provider`/`model`)
        // tidak pernah ada di hasil adapter, sehingga fallback target
        // (identitas yang DIMINTA) selalu menang dan menyamar sebagai
        // aktual. Sekarang providerId/modelId dibaca lebih dulu;
        // fallback target hanya bila adapter tak melaporkan apa pun.
        // Token adapter (promptTokens/…) kini diteruskan ternormalisasi;
        // cachedTokens tidak dilaporkan adapter → null (bukan 0).
        const rawResult = result as any;
        const hasNodeTokens =
          rawResult?.promptTokens != null || rawResult?.completionTokens != null ||
          rawResult?.totalTokens != null || rawResult?.reasoningTokens != null;
        const nodeUsage = normalizeAiUsage(hasNodeTokens ? {
          inputTokens: rawResult.promptTokens ?? null,
          outputTokens: rawResult.completionTokens ?? null,
          totalTokens: rawResult.totalTokens ?? null,
          cachedTokens: null,
          reasoningTokens: rawResult.reasoningTokens ?? null,
          source: 'node_adapter',
        } : null);
        return {
          success: true, content: result.content, structured, requestId: '',
          provider: typeof rawResult?.providerId === 'string' ? rawResult.providerId : (rawResult?.provider ?? target.provider),
          model: typeof rawResult?.modelId === 'string' ? rawResult.modelId : (rawResult?.model ?? target.model),
          usage: nodeUsage.usage,
          usageStatus: nodeUsage.usageStatus,
          // E-02 (audit gateway 2026-12-02): jalur Node meneruskan
          // finishReason adapter sebagai truncated, sejajar jalur
          // browser — sebelumnya hilang sehingga pemanggil JSON di
          // Node tidak pernah melihat penanda terpotong.
          truncated: rawResult?.finishReason === 'length' || rawResult?.finishReason === 'MAX_TOKENS',
        };
      } catch (err: any) {
        const code = this.classifyError(err);
        return aiToolsError(code, `${stage}:provider`, this.friendly(err, code), { retryable: this.isRetryable(code) });
      }
    }

    // Browser path
    // §8: sinyal pemanggil yang sudah dibatalkan sebelum kirim → gagal
    // segera sebagai pembatalan, tanpa menyentuh jaringan sama sekali.
    if (request.signal?.aborted) {
      return aiToolsError('MODEL_TIMEOUT', `${stage}:http`, 'Permintaan dibatalkan sebelum dikirim.', { retryable: true });
    }
    const controller = new AbortController();
    // §8: hubungkan sinyal pemanggil ke controller internal (timeout
    // tetap milik klien). Listener dilepas sesudah fetch selesai agar
    // tidak menumpuk pada sinyal yang dipakai ulang pemanggil.
    const onCallerAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onCallerAbort, { once: true });
    try {
      const timeoutMs = Math.min(request.timeoutMs ?? 90000, MAX_TIMEOUT_MS);
      // MAGIC-AI-FIX (2026-11-13): aiGatewayAuthHeaders() dulunya di-await
      // di dalam literal headers fetch — DI LUAR jangkauan AbortController —
      // sehingga getSession()/signInAnonymously() yang menggantung membuat
      // spinner berputar selamanya tanpa banner (timer 91 dtk hanya
      // meng-abort fetch yang sudah berjalan). Sekarang diselesaikan DULU
      // dengan batas 10 detik; timeout → structured error MODEL_TIMEOUT
      // dengan pesan presis (bukan downgrade diam-diam ke tanpa-header).
      let authHeaders: Record<string, string>;
      try {
        authHeaders = await withTimeout(
          aiGatewayAuthHeaders(),
          AI_GATEWAY_AUTH_TIMEOUT_MS,
          AI_GATEWAY_AUTH_TIMEOUT_MESSAGE,
        );
      } catch (err) {
        if (isAiTimeoutError(err)) {
          request.signal?.removeEventListener('abort', onCallerAbort);
          return authTimeoutResult(stage);
        }
        throw err;
      }
      const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs + 1000);
      const resp = await fetch('/api/ai/tools/execute', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
          // Metering nyata Chat AI + DED (2026-12-18) + Document AI
          // (2026-12-19): workspace bootstrap sebagai target
          // x-workspace-id (server verifikasi keanggotaan dari JWT).
          ...(request.productId === 'EZRAB_AI' || request.productId === 'DED_AI_FAST' || request.productId === 'DED_AI_DETAIL' || request.productId === 'DOKUMEN_AI'
            ? aiGatewayWorkspaceHeaders()
            : {}),
        },
        body: JSON.stringify({
          productId: request.productId,
          // G3 (K-10): projectId hanya bila ada — tanpa proyek aktif,
          // kunci ini absen dari body (jalur lama tidak berubah).
          ...(request.projectId ? { projectId: request.projectId } : {}),
          prompt: request.prompt,
          systemPrompt: request.systemPrompt,
          jsonMode: Boolean(request.jsonMode),
          temperature: request.temperature ?? 0.1,
          maxTokens: request.maxTokens ?? 6000,
          timeoutMs,
          imageDataBase64: request.imageDataBase64,
          imageMimeType: request.imageMimeType || 'image/png',
          pdfDataBase64: request.pdfDataBase64,
          mode: request.mode,
        }),
      });
      globalThis.clearTimeout(timer);
      request.signal?.removeEventListener('abort', onCallerAbort);

      if (!resp.ok) {
        /* Phase 3: jangan bocorkan raw JSON / detail internal ke user.
         * Pesan ramah; detail diagnostik tetap di log server via requestId.
         * Fase 3B: errorCode server dibaca untuk membedakan penolakan AUTH
         * (401 — gerbang menolak akses) dan DEMO (403 DEMO_RESTRICTED)
         * dari penolakan origin (403) — ketiganya tadinya melebur jadi satu
         * pesan generik sehingga penyebab asli tak terlihat oleh pengguna. */
        let serverErrorCode = '';
        let serverFailureClass = '';
        try {
          const errJson = await resp.json();
          serverErrorCode = String(errJson?.errorCode || '');
          serverFailureClass = String(errJson?.failureClass || '');
        } catch {
          /* body bukan JSON — lanjutkan dengan pemetaan status */
        }
        const mapped = mapGatewayHttpError(resp.status, serverErrorCode, serverFailureClass);
        return aiToolsError(mapped.code, `${stage}:http`, mapped.message, {
          retryable: mapped.retryable,
        });
      }
      let json: any;
      try {
        json = await resp.json();
      } catch {
        // GATE 6 (5F) — body sukses yang bukan JSON adalah kegagalan FORMAT
        // transport, bukan penolakan provider: tanpa cabang ini, SyntaxError
        // jatuh ke catch umum dan dipetakan ke MODEL_ERROR dengan pesan
        // "Penyedia layanan AI menolak permintaan atau terjadi kesalahan
        // otentikasi" — tuduhan yang keliru untuk body yang rusak. Konvensi
        // yang sama dengan klien DED (copilotMagicF5: 200 non-JSON →
        // MALFORMED_JSON). Retryable: kerusakan body di perbatasan gateway
        // bersifat transien (proxy/gateway glitch).
        return aiToolsError('MALFORMED_JSON', `${stage}:http`, 'Respons layanan AI tidak dapat dibaca (format tidak valid). Silakan coba lagi.', {
          retryable: true,
        });
      }
      if (!json || json.success === false) {
        return aiToolsError(
          json?.errorCode || 'MODEL_ERROR',
          json?.stage || `${stage}:gateway`,
          json?.message || 'Layanan AI gagal memproses permintaan.',
          { retryable: Boolean(json?.retryable) }
        );
      }
      // Mirror the Node path: a "successful" gateway response with empty /
      // whitespace-only content is NOT a success — surface EMPTY_RESPONSE
      // instead of letting callers render an empty bubble/result.
      if (typeof json.content !== 'string' || json.content.trim() === '') {
        return aiToolsError('EMPTY_RESPONSE', `${stage}:http`, 'Model mengembalikan respons kosong.', {
          retryable: true,
        });
      }
      let structured: T | null = null;
      if (request.jsonMode) {
        try {
          structured = (json.structured as T) ?? this.extractJson<T>(json.content);
        } catch {
          // LIVE-AI-FIX (2026-11-15): sama seperti jalur Node — model
          // mengembalikan teks tanpa JSON yang bisa di-parse; coba SATU
          // kali lagi dengan instruksi JSON-only di level prompt.
          // (Kunci idempotensi percobaan ulang DITURUNKAN di
          // buildJsonOnlyRetryRequest agar gateway tidak me-replay
          // respons prosa pertama.)
          if (!_jsonRetryUsed && !request.signal?.aborted) {
            return this.execute<T>(buildJsonOnlyRetryRequest(request), true);
          }
          return malformedJsonParseError(stage, json.content, { retried: _jsonRetryUsed });
        }
      }
      // SPRINT 5 (X2): bukti usage X1 dari gateway diteruskan
      // ternormalisasi. Respons gateway LAMA (tanpa field usage) tetap
      // diterima: usage null + 'missing' — kompatibilitas mundur utuh.
      const gwUsage = normalizeAiUsage(json.usage ?? null, json.usageStatus);
      return {
        success: true, content: json.content, structured, requestId: json.requestId,
        provider: typeof json.provider === 'string' ? json.provider : null,
        model: typeof json.model === 'string' ? json.model : null,
        usage: gwUsage.usage,
        usageStatus: gwUsage.usageStatus,
        attempts: Array.isArray(json.attempts)
          ? json.attempts.map(normalizeAiAttempt).filter((a: AiToolsAttemptEvidence | null): a is AiToolsAttemptEvidence => a !== null)
          : undefined,
        truncated: json.truncated === true,
      };
    } catch (err: any) {
      request.signal?.removeEventListener('abort', onCallerAbort);
      const code = err?.name === 'AbortError' ? 'MODEL_TIMEOUT' : this.classifyError(err);
      return aiToolsError(code, `${stage}:http`, this.friendly(err, code), { retryable: true });
    }
  }

  /**
   * Streaming inkremental (Fase 1, 2026-11-20): SATU panggilan model yang
   * sama seperti execute(), tetapi gateway membalas SSE (flag stream:true)
   * dan konten mengalir per delta lewat `handlers` selagi dibaca.
   * Nilai kembali = AiToolsResult yang SAMA bentuknya dengan execute()
   * (content = gabungan delta leg yang melayani; usage dari
   * message_complete) sehingga pemanggil bisa memakai salah satu jalur
   * tanpa mengubah penanganan hasil.
   *
   * Transport ini BROWSER-ONLY (fetch ke /api/ai/tools/execute) — tidak
   * ada cabang Node seperti execute(): adapter server dorman tidak punya
   * varian streaming, dan tidak ada pemanggil server-side di Fase 1.
   *
   * Semantik yang SAMA dengan execute(): auth header 10 dtk (timeout ->
   * MODEL_TIMEOUT presis), timeoutMs default 90 dtk cap 300 dtk (+1 dtk
   * grace), sinyal pemanggil di-link ke controller internal, pemetaan
   * error HTTP via mapGatewayHttpError. SATU perbedaan yang disengaja:
   * timer timeout mencakup SELURUH stream (sampai message_complete /
   * stream_error / abort), bukan hanya sampai header tiba seperti di
   * execute() — timer yang mati sesudah header tidak melindungi stream
   * yang menggantung di tengah jalan.
   *
   * Batas Fase 1 (gagal-cepat di klien, tanpa panggilan jaringan):
   * jsonMode dan media (gambar/PDF) ditolak INVALID_REQUEST — gateway
   * juga menolak kombinasi itu dengan 400. Fallback jujur: respons 200
   * yang BUKAN event-stream dibaca sebagai JSON utuh (proxy/deployment
   * lama) dengan penanganan yang sama seperti execute().
   *
   * Kegagalan di tengah stream (jaringan putus, abort, stream terpotong
   * tanpa message_complete) mengembalikan structured error; konten
   * parsial yang sudah disampaikan via onDelta/onEvent TETAP milik
   * pemanggil (Fase 2 menyimpannya di conversation store sebagai pesan
   * gagal berparsial). Event malformed dilewati parser (tidak
   * menggagalkan stream); delta dari messageId lain diabaikan (pencegah
   * chunk basi/asing).
   */
  public async executeStream<T = unknown>(
    request: AiToolsRequest,
    handlers: AiToolsStreamHandlers = {},
  ): Promise<AiToolsResult<T>> {
    const stage = request.productId;
    if (request.jsonMode) {
      return aiToolsError(
        'INVALID_REQUEST',
        `${stage}:stream`,
        'Streaming tidak didukung untuk permintaan JSON terstruktur.',
        { retryable: false },
      );
    }
    if (request.imageDataBase64 || request.pdfDataBase64) {
      return aiToolsError(
        'INVALID_REQUEST',
        `${stage}:stream`,
        'Streaming belum mendukung media (gambar/PDF).',
        { retryable: false },
      );
    }
    if (request.signal?.aborted) {
      return aiToolsError('MODEL_TIMEOUT', `${stage}:stream`, 'Permintaan dibatalkan sebelum dikirim.', {
        retryable: true,
      });
    }
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onCallerAbort, { once: true });
    const cleanupListener = () => request.signal?.removeEventListener('abort', onCallerAbort);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutMs = Math.min(request.timeoutMs ?? 90000, MAX_TIMEOUT_MS);
      let authHeaders: Record<string, string>;
      try {
        authHeaders = await withTimeout(
          aiGatewayAuthHeaders(),
          AI_GATEWAY_AUTH_TIMEOUT_MS,
          AI_GATEWAY_AUTH_TIMEOUT_MESSAGE,
        );
      } catch (err) {
        if (isAiTimeoutError(err)) {
          return authTimeoutResult(stage);
        }
        throw err;
      }
      timer = globalThis.setTimeout(() => controller.abort(), timeoutMs + 1000);
      const resp = await fetch('/api/ai/tools/execute', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
          // Metering nyata Chat AI + DED (2026-12-18) + Document AI
          // (2026-12-19): workspace bootstrap sebagai target
          // x-workspace-id (server verifikasi keanggotaan dari JWT).
          ...(request.productId === 'EZRAB_AI' || request.productId === 'DED_AI_FAST' || request.productId === 'DED_AI_DETAIL' || request.productId === 'DOKUMEN_AI'
            ? aiGatewayWorkspaceHeaders()
            : {}),
        },
        body: JSON.stringify({
          productId: request.productId,
          ...(request.projectId ? { projectId: request.projectId } : {}),
          prompt: request.prompt,
          systemPrompt: request.systemPrompt,
          jsonMode: false,
          temperature: request.temperature ?? 0.1,
          maxTokens: request.maxTokens ?? 6000,
          timeoutMs,
          mode: request.mode,
          stream: true,
        }),
      });

      if (!resp.ok) {
        let serverErrorCode = '';
        let serverFailureClass = '';
        try {
          const errJson = await resp.json();
          serverErrorCode = String(errJson?.errorCode || '');
          serverFailureClass = String(errJson?.failureClass || '');
        } catch {
          /* body bukan JSON — lanjutkan dengan pemetaan status */
        }
        const mapped = mapGatewayHttpError(resp.status, serverErrorCode, serverFailureClass);
        return aiToolsError(mapped.code, `${stage}:stream`, mapped.message, {
          retryable: mapped.retryable,
        });
      }

      const contentType =
        resp.headers && typeof resp.headers.get === 'function'
          ? resp.headers.get('content-type') || ''
          : '';
      if (!/text\/event-stream/i.test(contentType)) {
        // Fallback JSON utuh (bukan SSE): penanganan identik execute().
        let json: any;
        try {
          json = await resp.json();
        } catch {
          return aiToolsError(
            'MALFORMED_JSON',
            `${stage}:stream`,
            'Respons layanan AI tidak dapat dibaca (format tidak valid). Silakan coba lagi.',
            { retryable: true },
          );
        }
        if (!json || json.success === false) {
          return aiToolsError(
            json?.errorCode || 'MODEL_ERROR',
            json?.stage || `${stage}:gateway`,
            json?.message || 'Layanan AI gagal memproses permintaan.',
            { retryable: Boolean(json?.retryable) },
          );
        }
        if (typeof json.content !== 'string' || json.content.trim() === '') {
          return aiToolsError('EMPTY_RESPONSE', `${stage}:stream`, 'Model mengembalikan respons kosong.', {
            retryable: true,
          });
        }
        const gwUsage = normalizeAiUsage(json.usage ?? null, json.usageStatus);
        return {
          success: true,
          content: json.content,
          structured: null,
          requestId: json.requestId,
          provider: typeof json.provider === 'string' ? json.provider : null,
          model: typeof json.model === 'string' ? json.model : null,
          usage: gwUsage.usage,
          usageStatus: gwUsage.usageStatus,
          truncated: json.truncated === true,
        };
      }

      // Jalur SSE: baca inkremental via ReadableStream + TextDecoder.
      const reader = resp.body?.getReader();
      if (!reader) {
        return aiToolsError(
          'MALFORMED_JSON',
          `${stage}:stream`,
          'Respons streaming tidak memiliki body yang dapat dibaca.',
          { retryable: true },
        );
      }
      const staging = createLegStaging();
      let messageId: string | null = null;
      let streamError: StreamErrorEvent | null = null;
      // `complete` di-assign di dalam callback onEvent — TS tidak melihat
      // assignment itu dalam control-flow analysis, sehingga `= null` akan
      // menyempitkan tipe ke `null` (lalu `never` sesudah cek `!complete`)
      // dan akses .usage/.requestId/.model gagal TS2339. Widening eksplisit
      // menjaga tipe deklarasi tetap utuh (perbaikan induk 2026-11-20).
      let complete: StreamMessageCompleteEvent | null =
        null as StreamMessageCompleteEvent | null;
      let firstChunkFired = false;
      const parser = createSseParser({
        onEvent: (event) => {
          handlers.onEvent?.(event);
          switch (event.type) {
            case 'message_start':
              messageId = event.messageId;
              break;
            case 'content_delta': {
              if (messageId !== null && event.messageId !== messageId) break;
              staging.applyDelta(event.leg, event.delta);
              if (!firstChunkFired) {
                firstChunkFired = true;
                handlers.onFirstChunk?.();
              }
              handlers.onDelta?.(event.delta, event.leg);
              break;
            }
            case 'content_reset':
              if (messageId !== null && event.messageId !== messageId) break;
              staging.resetLeg(event.leg);
              break;
            case 'content_complete':
              if (messageId !== null && event.messageId !== messageId) break;
              staging.completeLeg(event.leg);
              break;
            case 'message_complete':
              complete = event;
              break;
            case 'stream_error':
              streamError = event;
              break;
            default:
              break; // leg_start, leg_failed, stage — diteruskan ke onEvent saja
          }
        },
        // Event malformed dilewati (parser tidak pernah melempar); tidak
        // ada aksi tambahan — stream jalan terus.
        onMalformed: () => {},
      });
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) parser.feed(decoder.decode(value, { stream: true }));
          if (complete || streamError) break;
        }
        parser.feed(decoder.decode());
        parser.finish();
      } catch (err: any) {
        const code = err?.name === 'AbortError' ? 'MODEL_TIMEOUT' : this.classifyError(err);
        return aiToolsError(code, `${stage}:stream`, this.friendly(err, code), { retryable: true });
      } finally {
        // Reader selalu dibatalkan saat keluar loop (selesai normal,
        // berhenti dini sesudah event terminal, maupun error) agar
        // koneksi tidak menggantung.
        try {
          await reader.cancel();
        } catch {
          /* reader sudah selesai/tertutup — abaikan */
        }
      }
      if (streamError) {
        return mapStreamError(streamError, stage);
      }
      if (!complete) {
        return aiToolsError(
          'NETWORK_ERROR',
          `${stage}:stream`,
          'Aliran respons AI terputus sebelum selesai.',
          { retryable: true },
        );
      }
      const content = staging.completedContent ?? '';
      if (!content.trim()) {
        return aiToolsError('EMPTY_RESPONSE', `${stage}:stream`, 'Model mengembalikan respons kosong.', {
          retryable: true,
        });
      }
      const gwUsage = normalizeAiUsage(complete.usage ?? null, complete.usageStatus);
      return {
        success: true,
        content,
        structured: null,
        requestId: complete.requestId,
        // Nilai tampil netral gateway (cerminan EZRAB_PROVIDER_DISPLAY di
        // api/_lib/modelMasking.js — gateway tidak pernah mengirim nilai
        // lain; event message_complete tidak membawa field provider).
        provider: 'ezrab',
        model: complete.model,
        usage: gwUsage.usage,
        usageStatus: gwUsage.usageStatus,
        truncated: complete.truncated === true,
      };
    } catch (err: any) {
      const code = err?.name === 'AbortError' ? 'MODEL_TIMEOUT' : this.classifyError(err);
      return aiToolsError(code, `${stage}:stream`, this.friendly(err, code), { retryable: true });
    } finally {
      if (timer !== undefined) globalThis.clearTimeout(timer);
      cleanupListener();
    }
  }

  public extractJson<T = unknown>(raw: string): T {
    if (!raw || typeof raw !== 'string') {
      throw new Error('AI returned empty response text');
    }
    let text = raw.trim();
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (fence && fence[1]) text = fence[1].trim();
    try {
      return JSON.parse(text) as T;
    } catch {
      /* fall through to the balanced-span scan below */
    }
    // F3 fix: the old heuristic decided array-vs-object from the FIRST '['
    // anywhere in the text — prose containing a bracket (e.g. "[gambar: …]"
    // or "[1]") hijacked the slice and the real payload failed to parse.
    // Now: scan every '{'/'[' start, take its string-aware BALANCED span,
    // keep the spans that actually parse, and return the LONGEST one (the
    // model's payload dwarfs any prose bracket). Type is returned as-is.
    const value = scanLongestParseableJson(text);
    if (value !== undefined) return value as T;
    throw new Error(`Failed to parse AI JSON response: ${text.slice(0, 160)}...`);
  }

  private classifyError(err: any): AIToolsErrorCode {
    const msg = String(err?.message || '');
    if (err instanceof Error && err.name === 'AbortError') return 'MODEL_TIMEOUT';
    if (/404|not found|unknown model|does not exist/i.test(msg)) return 'MODEL_PROVIDER_404';
    if (/timeout|timed out|ETIMEDOUT/i.test(msg)) return 'MODEL_TIMEOUT';
    if (/401|403|auth|api key/i.test(msg)) return 'MODEL_ERROR';
    if (/429|rate/i.test(msg)) return 'MODEL_ERROR';
    if (/empty/i.test(msg)) return 'EMPTY_RESPONSE';
    // Audit 2026-10-31 (uji dinamis E7): putus jaringan (fetch TypeError /
    // connection reset) sebelumnya jatuh ke MODEL_ERROR dan diberi label
    // "penyedia menolak / kesalahan otentikasi" — label yang keliru.
    if (err instanceof TypeError || /failed to fetch|network|connection|econnrefused|econnreset|load failed/i.test(msg)) return 'NETWORK_ERROR';
    return 'MODEL_ERROR';
  }

  private isRetryable(code: string): boolean {
    return code === 'MODEL_TIMEOUT' || code === 'MODEL_PROVIDER_404' || code === 'MALFORMED_JSON';
  }

  private friendly(err: any, code: string): string {
    switch (code) {
      case 'MODEL_TIMEOUT':
        return 'Proses AI memakan waktu terlalu lama dan dibatalkan. Silakan coba lagi.';
      case 'MODEL_PROVIDER_404':
        return 'Model yang diminta tidak ditemukan pada penyedia layanan (404). Periksa konfigurasi model.';
      case 'MALFORMED_JSON':
        return err?.message || 'Respons model dalam format yang tidak valid.';
      case 'NETWORK_ERROR':
        return 'Tidak dapat terhubung ke layanan AI. Periksa koneksi internet Anda, lalu coba lagi.';
      case 'MODEL_ERROR':
        return 'Penyedia layanan AI menolak permintaan atau terjadi kesalahan otentikasi.';
      default:
        return err?.message || 'Terjadi kesalahan internal saat menghubungi AI.';
    }
  }
}

export const aiToolsProviderClient = new AiToolsProviderClient();
