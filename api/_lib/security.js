/**
 * api/_lib/security.js — shared server-side security primitives for Vercel functions.
 *
 * Phase 2 hardening. Provides:
 *  - CORS allowlist (origin-checked; CORS is NOT a substitute for auth)
 *  - In-memory per-IP rate limiting (per function instance; documented limitation)
 *  - Service-token auth (AI_GATEWAY_TOKEN). Fail-closed when configured;
 *    degraded (strict rate limit + origin check) when not — with a loud warning.
 *  - Bounded JSON body parsing (413 on oversize)
 *  - Strict AI input validation (clamped temperature/tokens, length caps)
 *  - Safe structured logging (never logs keys, tokens, or full prompt content)
 *
 * NOTE on Vercel: files under api/_lib/ are NOT routed as endpoints
 * (underscore-prefixed paths are ignored by the Vercel router).
 */
import { createHash, timingSafeEqual } from 'node:crypto';

// ---------------------------------------------------------------- CORS ---
// SECURITY (P0 fix): the `*.vercel.app` wildcard was REMOVED from defaults.
// Any Vercel deployment — including an attacker's — could previously make
// credentialed browser calls to the gateway. Same-origin calls (the app calls
// its own /api/...) do not need CORS at all. If a preview deployment genuinely
// needs cross-origin access, allowlist its exact origin via CORS_ALLOWED_ORIGINS.
const DEFAULT_ALLOWED_ORIGINS = [
  // Production custom domain (Fase 3A recovery): the public app is served
  // from ezrab.site — without these exact entries every browser API call
  // from production was rejected 403 at this gate while previews passed.
  'https://ezrab.site',
  'https://www.ezrab.site',
  'https://ezrab-site.vercel.app',
  'https://www.ezrab-site.vercel.app',
  // Preview deployments under the verified yf-arch team.
  // Vercel preview hostnames: <project>-<hash>-yf-arch.vercel.app
  // (hyphen-separated team slug, hence '*-' not '*.').
  '*-yf-arch.vercel.app',
];

function configuredOrigins() {
  const extra = String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

function originAllowed(origin, allowed) {
  for (const a of allowed) {
    if (a.startsWith('*.')) {
      // "*.vercel.app" matches any vercel.app subdomain (covers preview deploys)
      if (origin.endsWith(a.slice(1)) && origin.length > a.length - 1) return true;
    } else if (a.startsWith('*-')) {
      // "*-yf-arch.vercel.app" matches Vercel team deployments:
      // <project>[-<hash>]-yf-arch.vercel.app (hyphen-separated team slug).
      // Security boundary is the Vercel team: only yf-arch team members can
      // deploy under *-yf-arch.vercel.app. Attacker subdomains like
      // "yf-arch.vercel.app.attacker.example" do not end with the suffix.
      const suffix = a.slice(1); // "-yf-arch.vercel.app"
      if (origin.endsWith(suffix) && origin.length > a.length - 1) return true;
    } else if (origin === a) {
      return true;
    }
  }
  return false;
}

/**
 * Applies CORS headers. Returns true when the request may proceed.
 * Requests WITHOUT an Origin header (same-origin, curl, health checks) are allowed
 * through — CORS is a browser mechanism, not authentication.
 */
export function applyCors(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed = configuredOrigins();
  if (origin && !originAllowed(origin, allowed)) return false;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-ezrab-api-token, x-user-id, x-user-role, x-workspace-id'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  return true;
}

// ---------------------------------------------------------- rate limit ---
// In-memory token bucket per key. LIMITATION: on serverless each instance has
// its own bucket, so this is per-instance protection, not global. It still
// stops naive abuse and accidental loops. Tune via AI_RATE_LIMIT_PER_MIN.
const buckets = new Map();

export function rateLimit(req, { limit = 30, windowMs = 60000, keyPrefix = 'rl', key = null } = {}) {
  const id = key || keyPrefix + ':' + clientIp(req);
  const now = Date.now();
  let b = buckets.get(id);
  if (!b || now >= b.reset) {
    b = { count: 0, reset: now + windowMs };
    buckets.set(id, b);
  }
  b.count += 1;
  if (buckets.size > 8000) {
    for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    // Audit Area E (2026-12-02, E-19): pembersihan di atas hanya
    // menghapus bucket KEDALUWARSA. Bila >8.000 identitas aktif dalam
    // jendela yang sama (mis. serangan IP berganti-ganti), peta
    // tumbuh tanpa batas selama jendela berjalan. Cap keras:
    // buang entri tertua (urutan sisip Map) sampai di bawah batas —
    // bucket yang dibuang kehilangan hitungannya (fail-open untuk
    // identitas itu saja), jauh lebih aman daripada memori instance
    // habis dan seluruh fungsi mati.
    while (buckets.size > 8000) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  }
  return {
    allowed: b.count <= limit,
    remaining: Math.max(0, limit - b.count),
    resetMs: Math.max(0, b.reset - now),
  };
}

/**
 * Client IP for rate limiting / logging.
 * SECURITY (P0 fix): previously the FIRST x-forwarded-for entry was trusted,
 * which any client can spoof (`X-Forwarded-For: victim-ip`) to evade per-IP
 * rate limits or frame someone else. On Vercel the platform APPENDS the real
 * client IP, so the LAST entry is the one the trusted proxy added. We also
 * honor x-real-ip when present (set by the platform, not the client).
 */
export function clientIp(req) {
  const realIp = String(req.headers['x-real-ip'] || '').trim();
  if (realIp) return realIp;
  const xff = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (xff.length > 0) return xff[xff.length - 1];
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

/** SHA-256 hash of the client IP — logged instead of the raw IP (privacy). */
export function ipHash(req) {
  return createHash('sha256').update(clientIp(req)).digest('hex').slice(0, 16);
}

// ------------------------------------------------------------ token auth ---
/**
 * Service-token check for AI endpoints.
 * - When AI_GATEWAY_TOKEN is set: fail-closed. Requests must carry it as
 *   `x-ezrab-api-token` header or `Authorization: Bearer <token>`.
 * - When NOT set: degraded mode — allowed through, but the caller MUST apply
 *   strict rate limiting and log a warning. This keeps the app working while
 *   the owner provisions the token; it is NOT real authentication.
 */
export function checkApiToken(req) {
  const expected = String(process.env.AI_GATEWAY_TOKEN || '').trim();
  if (!expected) return { enforced: false, ok: true, reason: 'token_not_configured' };
  const headerToken = String(req.headers['x-ezrab-api-token'] || '').trim();
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const got = headerToken || bearer;
  if (!got) return { enforced: true, ok: false, reason: 'missing_token' };
  const a = Buffer.from(got, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  const ok = a.length === b.length && timingSafeEqual(a, b);
  return { enforced: true, ok, reason: ok ? '' : 'invalid_token' };
}

// ---------------------------------------------------------------- body ---
export async function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
        throw Object.assign(new Error('Payload too large'), { status: 413 });
      }
      return req.body ? JSON.parse(req.body) : {};
    }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('Payload too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

// ------------------------------------------------------- input validation ---
function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(Math.max(n, min), max);
}

// Batas prompt sistem klien yang diterima gateway (Wave D1, direktif owner
// 2026-11-12; dinaikkan 16.000 → 20.000 pada re-baseline prompt v2.3.0,
// audit integritas FASE 1, 2026-11-19; dinaikkan lagi 20.000 → 32.000 pada
// Fix41, keputusan owner E-11 2026-12-06: "gamasalah banyak karakter yang
// penting output kredit yang dikeluarkan sesuai. lalu biarkan agar hasilnya
// maksimal" — jumlah karakter prompt bukan masalah selama kredit sesuai
// pekerjaan nyata; prompt tidak boleh dikorbankan demi hemat karakter).
// Prompt kanonis EZRAB v2.6.0 (±20.300 karakter, kaya) WAJIB lolos utuh
// byte-for-byte. Batas 32.000 menyelaraskan dengan batas message/prompt
// (32.000) dan tetap jauh di bawah plafon body 4 MiB di readJsonBody;
// fungsi batas sebagai pelindung DoS dipertahankan — 32.000 karakter per
// field ≈ 8–11 ribu token, jauh di bawah jendela konteks model rantai
// Chat AI, sehingga batas ini bukan batas provider melainkan pagar
// kebijakan. Disiplin anggaran request DED (19.500) dan DocAI TIDAK
// berubah: keduanya disiplin subdivisi keandalan timeout, bukan cermin
// batas gateway ini.
// Melebihi batas ini = penolakan eksplisit (PAYLOAD_TOO_LARGE), BUKAN
// pemotongan diam-diam seperti perilaku slice(0, 8000) sebelumnya.
export const MAX_SYSTEM_PROMPT_CHARS = 32000;
export const MAX_MESSAGE_CHARS = 32000;

// D-03 (audit DED 2026-11-30, diperbaiki 2026-11-30): plafon output-token
// PER PRODUK. Satu plafon global 8.000 untuk semua pemanggil memotong
// diam-diam permintaan kedua service DED — 16.000 (FAST) / 24.000
// (DETAIL, estimasi) / 32.000 (DETAIL, Full AI); lihat
// ded-ai-estimate/service.ts:1217 dan ded-full-ai/service.ts:661.
// Model yang dijepit ke 8.000 bisa berhenti rapi dengan JSON valid yang
// isinya kurang (item hilang diam-diam) sementara split-retry service
// hanya menangani JSON malformed / 0 item.
// Plafon per produk memberi DED tepat yang dimintanya dan TIDAK mengubah
// apa pun untuk pemanggil lain (Chat AI 3.000–4.000, DocAI 4.000,
// vision ≤8.000 — semuanya di bawah 8.000), jadi permukaan biaya/DoS
// untuk fitur lain tidak melebar. Kunci plafon = productId yang SAMA
// dengan yang dipakai routing server (productIdToMode di
// api/ai/tools/execute.js + api/ai/multi-provider/execute.js) — tidak
// ada asumsi kepercayaan baru: productId sudah dipercaya untuk memilih
// rantai, dan pemalsuan productId hanya memindahkan pemanggil ke rantai
// DED itu sendiri (bukan jalan pintas ke plafon tanpa rantai).
// max_tokens adalah PLAFON, bukan target: model berhenti di 'stop'
// begitu JSON lengkap, jadi kenaikan ini tidak memaksa belanja token
// lebih — hanya mengizinkan penyelesaian bila JSON memang butuh
// >8.000 token. Split-retry service tetap menjadi penawar bila JSON
// tetap tidak muat.
// BATASAN YANG TETAP BERLAKU (di luar file ini, lihat laporan D-03):
// attempt provider di aiGateway.js tetap dibatasi 55 dtk
// (ATTEMPT_TIMEOUT_MS) — apakah keluaran 16k/32k muat dalam jendela
// itu harus diverifikasi live; plafon token saja tidak menjaminnya.
export const MAX_TOKENS_DEFAULT_CAP = 8000;
export const DED_MAX_TOKENS = {
  DED_AI_FAST: 16000,
  DED_AI_DETAIL: 32000,
};

export function maxTokensCapForProduct(productId) {
  const pid = typeof productId === 'string' ? productId : '';
  // Pencocokan PERSIS (case-sensitive), sejajar productIdToMode yang
  // memakai === — 'ded_ai_fast' kecil bukan DED dan tetap 8.000.
  if (Object.prototype.hasOwnProperty.call(DED_MAX_TOKENS, pid)) return DED_MAX_TOKENS[pid];
  return MAX_TOKENS_DEFAULT_CAP;
}

export function validateAiInput(body) {
  const errors = [];
  // Sprint 1 (Workstream C): klasifikasi kegagalan validasi agar respons 400
  // membawa errorCode terstruktur — PAYLOAD_TOO_LARGE untuk kegagalan batas
  // ukuran (prompt/media/body), INVALID_REQUEST untuk kegagalan lain.
  // Pesan human-readable dan semua batas TIDAK berubah.
  let errorCode = null;
  const fail = (msg, kind) => {
    errors.push(msg);
    if (kind === 'size') errorCode = 'PAYLOAD_TOO_LARGE';
    else if (!errorCode) errorCode = 'INVALID_REQUEST';
  };
  const message = String(body.message ?? body.prompt ?? body.input ?? '');
  if (!message.trim()) fail('message/prompt wajib diisi', 'invalid');
  if (message.length > MAX_MESSAGE_CHARS) fail('message/prompt maksimal 32000 karakter', 'size');
  const rawMode = String(body.mode || body.capabilityMode || 'fast').toLowerCase();
  // 'vision' = multimodal (gambar/PDF ikut dikirim ke provider). Nilai lain
  // yang tak dikenal tetap di-clamp ke 'fast' agar tak jadi mode liar.
  const mode = rawMode === 'advanced' || rawMode === 'vision' ? rawMode : 'fast';
  const temperature = clampNum(body.temperature, 0, 1, 0.3);
  // D-03: plafon mengikuti produk (DED_AI_FAST 16.000, DED_AI_DETAIL
  // 32.000, lainnya 8.000 — lihat maxTokensCapForProduct di atas).
  // Semantik lama dipertahankan: jepit diam-diam ke [100, plafon],
  // default 4.000 bila tak terhingga/hilang, dibulatkan.
  const maxTokens = Math.round(clampNum(body.maxTokens, 100, maxTokensCapForProduct(body.productId), 4000));
  // systemPrompt: string kosong/hilang/null tetap didukung sebagai ''
  // (perilaku lama). Non-string ditolak eksplisit (INVALID_REQUEST) —
  // koersi String() lama menghasilkan sampah seperti "[object Object]"
  // sebagai prompt sistem. String sah diteruskan UTUH tanpa slice/trim;
  // kebijakan server tetap didahulukan nanti oleh composeSystemPrompt.
  let systemPrompt = '';
  if (body.systemPrompt !== undefined && body.systemPrompt !== null) {
    if (typeof body.systemPrompt !== 'string') {
      fail('systemPrompt harus berupa teks', 'invalid');
    } else if (body.systemPrompt.length > MAX_SYSTEM_PROMPT_CHARS) {
      fail('systemPrompt maksimal 32000 karakter', 'size');
    } else {
      systemPrompt = body.systemPrompt;
    }
  }
  const jsonMode = Boolean(body.jsonMode);
  // Streaming SSE (Fase 1, 2026-11-20): flag `stream` HANYA aktif bila
  // literal boolean true — string 'true'/1/dll. TIDAK mengaktifkan
  // (fail-closed; field tak dikenal sebelumnya dihilangkan diam-diam,
  // dan flag streaming tidak boleh menyala karena koersi longgar).
  // Kombinasi yang ditolak eksplisit (INVALID_REQUEST, bukan diabaikan
  // diam-diam): stream + jsonMode (JSON harus lengkap sebelum parse —
  // DED/pass terstruktur tetap buffered) dan stream + media (Fase 1
  // teks saja; vision tetap buffered sampai leg streaming vision
  // terverifikasi terpisah). Cek kombinasi ada di bawah, sesudah media
  // disanitasi.
  const stream = body.stream === true;
  // conversationId opsional (korelasi stream klien, Fase 1): diteruskan
  // apa adanya ke event message_start bila string tak kosong; dipotong
  // 128 karakter. Server tidak memvalidasi keberadaannya — ini label
  // korelasi klien, bukan otorisasi.
  let conversationId = null;
  if (typeof body.conversationId === 'string' && body.conversationId.trim()) {
    conversationId = body.conversationId.trim().slice(0, 128);
  }
  // Media (vision): base64 murni atau data URL. Batas 3,5 juta karakter
  // (~2,6 MB biner) agar tetap di bawah limit body Vercel.
  const { data: imageDataBase64, mime: imageMimeType, error: imageError, errorKind: imageErrorKind } = sanitizeMedia(
    body.imageDataBase64,
    body.imageMimeType,
    ['image/png', 'image/jpeg', 'image/webp'],
    'image/png',
    'imageDataBase64'
  );
  if (imageError) fail(imageError, imageErrorKind);
  const { data: pdfDataBase64, error: pdfError, errorKind: pdfErrorKind } = sanitizeMedia(
    body.pdfDataBase64,
    'application/pdf',
    ['application/pdf'],
    'application/pdf',
    'pdfDataBase64'
  );
  if (pdfError) fail(pdfError, pdfErrorKind);
  // Kombinasi streaming yang ditolak (lihat komentar flag `stream` di atas).
  if (stream && jsonMode) fail('stream tidak dapat dipakai bersama jsonMode', 'invalid');
  if (stream && (imageDataBase64 || pdfDataBase64)) fail('stream belum mendukung media (gambar/PDF)', 'invalid');
  return {
    errors,
    errorCode,
    input: {
      message,
      mode,
      temperature,
      maxTokens,
      systemPrompt,
      jsonMode,
      stream,
      conversationId,
      imageDataBase64,
      imageMimeType,
      pdfDataBase64,
      productId: body.productId ? String(body.productId) : undefined,
    },
  };
}

/**
 * Sanitasi satu lampiran media base64. Mengembalikan { data, mime, error }.
 * - Terima base64 murni atau data URL (prefix dilepas).
 * - Tolak karakter di luar alfabet base64 dan ukuran melebihi batas.
 * - mimeType di luar allowlist → pakai default (jangan 400, cukup normalisasi).
 */
const MAX_MEDIA_B64_CHARS = 3500000;
function sanitizeMedia(raw, mimeType, allowlist, defaultMime, fieldName) {
  if (raw === undefined || raw === null || raw === '') {
    return { data: undefined, mime: undefined, error: undefined };
  }
  let data = String(raw).trim().replace(/\s+/g, '');
  const dataUrlMatch = data.match(/^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  let mime = String(mimeType || '').trim().toLowerCase();
  if (dataUrlMatch) {
    if (!mime) mime = dataUrlMatch[1].toLowerCase();
    data = dataUrlMatch[2];
  }
  if (!allowlist.includes(mime)) mime = defaultMime;
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) {
    return { data: undefined, mime: undefined, error: `${fieldName}: bukan base64 valid`, errorKind: 'invalid' };
  }
  if (data.length > MAX_MEDIA_B64_CHARS) {
    return {
      data: undefined,
      mime: undefined,
      error: `${fieldName}: ukuran melebihi batas (${Math.round(data.length / 1e6)} jt karakter, maks 3,5 jt)`,
      errorKind: 'size',
    };
  }
  return { data, mime, error: undefined };
}

// --------------------------------------------------------------- logging ---
export function sha256hex(s) {
  return createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/**
 * Structured, secret-free logging. Never pass API keys, tokens, or full
 * prompt/document content here — lengths and hashes only.
 */
export function logAiUsage(evt) {
  try {
    console.log('[ai-gateway] ' + JSON.stringify(evt));
  } catch {
    /* logging must never break the request */
  }
}

// ------------------------------------------------- unified authentication ---
// Phase 3: Supabase JWT is the primary method. The browser sends the USER's
// own JWT (Authorization: Bearer) — no shared secret ever lives in the
// browser bundle. Static AI_GATEWAY_TOKEN remains as a legacy fallback for
// service-to-service callers only when Supabase is not configured.
import { isSupabaseConfigured, extractBearerToken, verifySupabaseJwt } from './supabaseAuth.js';

/**
 * Authenticate an incoming request. Returns:
 *  { ok:true,  method:'jwt'|'token'|'none', user:{id,email}|null, degraded?:boolean }
 *  { ok:false, method:'jwt'|'token', reason }
 *
 * Order: Supabase JWT (if configured, fail-closed) -> static token (if
 * configured, fail-closed) -> degraded (strict rate limit + origin check).
 */
export async function authenticateRequest(req, opts = {}) {
  // strictBearer (2026-12-16, pengecualian JWT-only Chat AI): pemanggil
  // yang mengaktifkan ini (gateway AI) menolak Bearer yang dikirim
  // tetapi tidak sah dengan 401 — TIDAK jatuh ke degraded tanpa
  // identitas, bahkan di Preview. Tanpa ini, middleware yang
  // meloloskan /api/ai/* ber-Bearer tanpa cookie gerbang akan membuka
  // AI gratis bagi Bearer palsu (degraded Preview). Permintaan TANPA
  // Bearer tidak berubah (degraded Preview tetap untuk demo ber-cookie
  // gerbang; middleware yang menegakkan cookie-atau-Bearer). Token
  // layanan yang persis cocok tetap diterima di non-produksi seperti
  // jalur failsafe lama. Pemanggil lain (kredit/market/invitations)
  // tidak mengaktifkan opsi ini — perilaku mereka tidak berubah.
  const strictBearer = opts.strictBearer === true;
  if (isSupabaseConfigured()) {
    const token = extractBearerToken(req);
    // Fase pengembangan: login dimatikan (AUTH_ENABLED=false di frontend).
    // AI_ALLOW_ANONYMOUS=true mengizinkan akses AI tanpa JWT — tetap
    // rate-limit ketat per IP + origin check (degraded). Default: fail-closed.
    // SECURITY (P0 fix): the anonymous bypass can NEVER activate in
    // production, even if the env var is set by accident. Vercel sets
    // VERCEL_ENV=production on production deployments.
    const vercelEnv = String(process.env.VERCEL_ENV || '').toLowerCase();
    // SECURITY: hanya VERCEL_ENV yang menentukan production. NODE_ENV=production
    // diset Vercel untuk SEMUA deployment (termasuk preview), jadi tidak boleh
    // dipakai sebagai penanda production — kalau dipakai, AI_ALLOW_ANONYMOUS
    // tidak akan pernah aktif di preview dan AI Online mati total (401).
    // PORTABILITY (migrasi AWS/VPS): di luar Vercel, VERCEL_ENV tidak pernah
    // ada, jadi APP_ENV=production adalah penanda production yang setara.
    // Aditif murni: di Vercel APP_ENV tidak diset, perilaku tidak berubah.
    const appEnv = String(process.env.APP_ENV || '').toLowerCase();
    const isProd = vercelEnv === 'production' || appEnv === 'production';
    if (!token && process.env.AI_ALLOW_ANONYMOUS === 'true' && !isProd) {
      return { ok: true, method: 'none', user: null, degraded: true };
    }
    if (!token && process.env.AI_ALLOW_ANONYMOUS === 'true' && isProd) {
      console.error('[ai-gateway] REFUSED: AI_ALLOW_ANONYMOUS is set but VERCEL_ENV=production — anonymous AI access stays disabled.');
    }
    const v = await verifySupabaseJwt(token, opts.jwtVerifier);
    if (v.ok) return { ok: true, method: 'jwt', user: v.user };
    if (strictBearer && token) {
      // Bearer dikirim tetapi tidak sah (palsu/kedaluwarsa/timeout
      // verifikasi): fail-closed. Satu-satunya jalan lain yang sah
      // adalah token layanan persis cocok di non-produksi (jalur
      // service-to-service lama); produksi tidak berubah.
      if (!isProd) {
        const t = checkApiToken(req);
        if (t.enforced && t.ok) return { ok: true, method: 'token', user: null };
      }
      return { ok: false, method: 'jwt', reason: v.reason };
    }
    // FAILSAFE PREVIEW (audit gateway 2026-12-02): deployment Preview
    // (VERCEL_ENV=preview/development) dengan Supabase server
    // terkonfigurasi tetapi JWT klien hilang/tidak valid — persis
    // keadaan mode failsafe-demo klien (auth Supabase tidak valid →
    // klien tidak mengirim token) — sebelumnya menjawab 401 untuk
    // SEMUA panggilan AI sehingga Chat AI mati total di Preview,
    // padahal mode yang sama tanpa konfigurasi Supabase server berjalan
    // degraded. Di Preview, kegagalan JWT kini jatuh berurutan ke
    // token layanan (AI_GATEWAY_TOKEN bila cocok) lalu degraded
    // (rate-limit ketat per IP + CORS allowlist di handleAiRequest).
    // Produksi TIDAK berubah: tetap fail-closed. Lingkungan tanpa
    // penanda Preview (lokal/tes) juga tetap fail-closed kecuali
    // AI_ALLOW_ANONYMOUS=true — pin lama phase3/p0 dipertahankan.
    // Identitas tidak pernah difabrikasi: degraded membawa user=null
    // dan evaluateCreditAccess tetap menolaknya untuk kredit.
    const isPreviewDeployment = vercelEnv === 'preview' || vercelEnv === 'development';
    const anonymousAllowed = process.env.AI_ALLOW_ANONYMOUS === 'true' && !isProd;
    if (!isProd && (isPreviewDeployment || anonymousAllowed)) {
      const t = checkApiToken(req);
      if (t.enforced && t.ok) return { ok: true, method: 'token', user: null };
      console.error('[ai-gateway] DEGRADED PREVIEW: Supabase JWT gagal (' + String(v.reason || 'unknown') + ') — request dilayani degraded (rate-limited, tanpa identitas). Produksi tetap fail-closed.');
      return { ok: true, method: 'none', user: null, degraded: true };
    }
    return { ok: false, method: 'jwt', reason: v.reason };
  }
  const t = checkApiToken(req);
  if (t.enforced) {
    if (!t.ok) return { ok: false, method: 'token', reason: t.reason };
    return { ok: true, method: 'token', user: null };
  }
  // strictBearer tanpa Supabase terkonfigurasi: Bearer yang dikirim
  // tidak bisa diverifikasi sebagai JWT dan tidak cocok token layanan
  // (di atas) — jangan layani degraded hanya karena ia membawa
  // Bearer karangan. Tanpa Bearer, degraded lama tidak berubah.
  if (strictBearer && extractBearerToken(req)) {
    return { ok: false, method: 'jwt', reason: 'supabase_not_configured' };
  }
  return { ok: true, method: 'none', user: null, degraded: true };
}

/** Rate-limit identity: verified user id when available, else client IP. */
export function rateLimitIdentity(req, auth) {
  if (auth && auth.ok && auth.user && auth.user.id) return 'user:' + auth.user.id;
  return 'ip:' + clientIp(req);
}

/**
 * Access decision for the credit endpoints (balance/usage), given an
 * authenticateRequest() result. Pure + exported so the policy is unit-testable
 * without a live Supabase project:
 *  - failed auth            -> deny 401 AUTH_REQUIRED
 *  - NO verified identity   -> deny 401 AUTH_REQUIRED. Phase 5.3 hardening
 *    (audit R-01): degraded mode and the static service-token method return
 *    auth.ok=true with user=null — they carry NO user identity. The previous
 *    contract allowed them through and the handlers then fell back to a
 *    shared userId 'anonymous', i.e. one shared credit balance for every
 *    unauthenticated caller once a credit database is configured. That
 *    fallback is now closed here, at the single policy point; handlers must
 *    never invent an identity when this returns deny.
 *  - demo (anonymous) users -> deny 403 DEMO_RESTRICTED (demo credit is a
 *                              gateway-side quota, never a ledger balance)
 *  - verified user          -> allow; the caller keeps its not-configured
 *    (503) behaviour ahead of this check, so nothing changes while the
 *    credit backend is dormant.
 */
export function evaluateCreditAccess(auth) {
  if (!auth || !auth.ok) {
    return { allow: false, status: 401, errorCode: 'AUTH_REQUIRED', error: 'Login diperlukan.' };
  }
  if (!auth.user || !auth.user.id) {
    return { allow: false, status: 401, errorCode: 'AUTH_REQUIRED', error: 'Identitas terverifikasi diperlukan untuk akses kredit.' };
  }
  if (auth.user.isAnonymous) {
    return { allow: false, status: 403, errorCode: 'DEMO_RESTRICTED', error: 'Mode demo tidak memiliki akses kredit.' };
  }
  return { allow: true };
}
