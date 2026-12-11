/**
 * /api/credits/[action] — SATU Serverless Function untuk seluruh permukaan
 * kredit & billing server:
 *   GET  /api/credits/balance      — saldo kredit (Phase 2/3, TIDAK berubah)
 *   POST /api/credits/checkout     — buat order + transaksi Snap Midtrans
 *   POST /api/credits/webhook      — notifikasi Midtrans → grant (idempoten)
 *   GET  /api/credits/order        — status satu order milik workspace
 *   GET  /api/credits/subscription — status langganan + plan hak efektif
 *   GET  /api/credits/account-context — konteks akun server-backed untuk
 *                                    Chat AI (Fase B, 2026-11-20):
 *                                    identitas + workspace + langganan +
 *                                    kredit + pemakaian + order +
 *                                    undangan. Identitas HANYA dari JWT;
 *                                    tanpa data proyek (D1). Tanpa repo
 *                                    billing, menjawab 200 terdegradasi
 *                                    (identitas live, sisanya unavailable)
 *                                    — bukan 503 seperti balance.
 *   POST /api/credits/bootstrap    — bootstrap workspace pasca-signup
 *                                    (Phase 2 W5, 2026-11-19 — lihat
 *                                    api/_lib/workspaceBootstrap.js).
 *                                    AKSI, bukan file handler baru: plafon
 *                                    Vercel Hobby 12 fungsi SUDAH PENUH,
 *                                    jadi endpoint baru WAJIB menumpang
 *                                    handler dinamis yang ada.
 *   GET  /api/credits/monitor      — Monitor EZRAB dashboard owner
 *                                    (2026-12-06; SUPER_ADMIN saja;
 *                                    api/_lib/monitorService.js).
 *   POST /api/credits/monitor-error— pencatatan error klien (in-memory,
 *                                    disanitasi; api/_lib/monitorErrorLog.js).
 *
 * PENANGANAN ERROR (Phase 2 W5): setiap handler membungkus pemanggilan
 * service dalam try/catch dan menjawab 500 BILLING_BACKEND_ERROR yang
 * tersanitasi (tanpa stack, tanpa secret) bila service melempar — repo
 * yang gagal (mis. tabel belum ada) TIDAK LAGI menjadi 500 tak tertangkap.
 * Dispatcher default juga punya jaring pengaman yang sama. Webhook
 * mengembalikan 5xx agar Midtrans me-retry (idempoten); checkout
 * mengembalikan 500 jujur agar klien tidak mengira order berhasil.
 *
 * KENAPA DIGABUNG (keputusan owner D9(a), 2026-11-09): plafon Vercel Hobby
 * 12 fungsi/deployment SUDAH PENUH (11 handler + middleware). Aksi billing
 * TIDAK boleh menjadi fungsi baru, jadi ia digabung ke handler credits yang
 * sudah ada — pola yang sama persis dengan api/access/[action].js dan
 * api/invitations/[action].js. File ini MENGGANTIKAN api/credits/balance.js;
 * URL publik /api/credits/balance tidak berubah (isi handler balance
 * di-re-point ke ledger batch gen-2 pada 2026-11-10, D18(ii)). Total
 * handler tetap 11
 * (src/test/apiEndpointInventory.test.ts adalah penjaganya).
 *
 * KEJUJURAN STATUS: billing hanya hidup bila env server lengkap
 * (MIDTRANS_SERVER_KEY + Supabase service-role). Selama belum, aksi billing
 * menjawab 503 BILLING_NOT_CONFIGURED dan frontend tetap pada simulasi —
 * persis pola CREDITS_NOT_CONFIGURED yang sudah berlaku untuk balance.
 * Webhook TIDAK memakai auth pengguna: autentikasinya adalah signature
 * Midtrans yang diverifikasi di billingService sebelum apa pun diproses.
 */
import { applyCors, authenticateRequest, evaluateCreditAccess, rateLimit, readJsonBody } from '../_lib/security.js';
import { getBillingRepository } from '../_lib/billingStore.js';
import { getMidtransConfig } from '../_lib/midtrans.js';
import { createBillingService } from '../_lib/billingService.js';
import { requestedWorkspaceId } from '../_lib/billingAuthorization.js';
import {
  createBootstrapService,
  getBootstrapServiceConfig,
  getWorkspaceRepository,
} from '../_lib/workspaceBootstrap.js';
import {
  ensureFreeOnceGrant,
  getOrCreateBillingAccount,
  resolveWorkspaceAccess,
} from '../_lib/billingAccountService.js';
import { resolveAccountContext } from '../_lib/accountContextResolver.js';
import { getInvitationRepository } from '../_lib/invitations/repository.js';
import { createMonitorService } from '../_lib/monitorService.js';
import { recordMonitorError } from '../_lib/monitorErrorLog.js';

function buildBillingService() {
  return createBillingService({
    repo: getBillingRepository(),
    midtransConfig: getMidtransConfig(),
  });
}

async function readBody(req, res) {
  try {
    return typeof req.body === 'object' && req.body !== null ? req.body : await readJsonBody(req);
  } catch {
    res.status(400).json({ success: false, error: 'Body tidak valid.' });
    return undefined;
  }
}

function sendServiceResult(res, result) {
  if (result.ok) return res.status(200).json({ success: true, ...result, ok: undefined });
  return res.status(result.status || 400).json({
    success: false,
    error: result.error || 'BILLING_ERROR',
    errorCode: result.errorCode || result.error,
    ...(result.component ? { component: result.component } : {}),
    ...(result.message ? { message: result.message } : {}),
  });
}

/**
 * Respons 500 TERSANITASI untuk pengecualian tak terduga dari service —
 * tidak pernah memuat stack, pesan error mentah, atau nilai secret.
 * Dipakai semua handler yang memanggil service (checkout/webhook/order/
 * subscription/bootstrap) + jaring pengaman dispatcher.
 */
function sendBackendError(res) {
  return res.status(500).json({
    success: false,
    error: 'BILLING_BACKEND_ERROR',
    errorCode: 'BILLING_BACKEND_ERROR',
  });
}

// ---------------------------------------------------------------------------
// GET /api/credits/balance — saldo ledger batch gen-2 (D18(ii), 2026-11-10;
// menggantikan adapter gen-1/placeholder memori). Backend authoritative:
// saldo diturunkan dari batch kredit akun billing workspace pemanggil.
// Provisioning di jalur baca ini (D18(iii)): akun billing dibuat bila
// belum ada dan Free-once 100 kredit diterbitkan tepat sekali per akun
// (idempoten). 503 jujur bila repository Supabase server belum
// terkonfigurasi (frontend tetap memakai simulasi Phase 1). Flag lama
// CREDITS_DB_CONFIGURED tidak lagi menentukan endpoint ini.
// ---------------------------------------------------------------------------
async function balanceHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const repo = getBillingRepository();
  if (!repo) {
    return res.status(503).json({
      success: false,
      error: 'CREDITS_NOT_CONFIGURED',
      message: 'Backend kredit belum aktif — frontend memakai simulasi Phase 1.',
    });
  }

  const auth = await authenticateRequest(req);
  const access = evaluateCreditAccess(auth);
  if (!access.allow) {
    return res.status(access.status).json({ success: false, error: access.error, errorCode: access.errorCode });
  }
  // Phase 5.3 (audit R-01): TIDAK ada fallback 'anonymous'. evaluateCreditAccess
  // sudah menjamin identitas terverifikasi saat allow=true; penjaga eksplisit
  // ini memastikan handler gagal tertutup bila jaminan itu tidak terpenuhi,
  // bukan mengarang identitas bersama.
  if (!auth.user || !auth.user.id) {
    return res.status(401).json({ success: false, error: 'AUTH_REQUIRED', errorCode: 'AUTH_REQUIRED' });
  }
  const userId = auth.user.id;
  try {
    const authz = await resolveWorkspaceAccess(repo, auth, requestedWorkspaceId(req), 'billing:read');
    if (!authz.ok) {
      return res.status(authz.status).json({ success: false, error: authz.error, errorCode: authz.errorCode });
    }
    const account = await getOrCreateBillingAccount(repo, authz.workspaceId, userId);
    const grant = await ensureFreeOnceGrant(repo, account, {
      actorUserId: userId,
      workspaceId: authz.workspaceId,
    });
    if (!grant.ok) {
      return res.status(503).json({ success: false, error: 'CREDITS_BACKEND_UNAVAILABLE' });
    }
    return res.status(200).json({
      success: true,
      balance: grant.balance,
      freeOnceGranted: grant.granted === true,
      simulated: false,
    });
  } catch {
    return res.status(503).json({ success: false, error: 'CREDITS_BACKEND_UNAVAILABLE' });
  }
}

// ---------------------------------------------------------------------------
// POST /api/credits/checkout — buat order dari katalog server + Snap.
// Body: { kind: 'SUBSCRIPTION'|'TOP_UP', itemId: string, workspaceId?: string }
// Jumlah TIDAK dibaca dari body sama sekali — harga selalu dari katalog.
// ---------------------------------------------------------------------------
async function checkoutHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const body = await readBody(req, res);
  if (body === undefined) return;
  const auth = await authenticateRequest(req);
  const service = buildBillingService();
  let result;
  try {
    result = await service.checkout({
      auth,
      workspaceId: requestedWorkspaceId(req),
      kind: typeof body?.kind === 'string' ? body.kind : '',
      itemId: typeof body?.itemId === 'string' ? body.itemId : '',
    });
  } catch {
    return sendBackendError(res);
  }
  return sendServiceResult(res, result);
}

// ---------------------------------------------------------------------------
// POST /api/credits/webhook — notifikasi HTTP Midtrans.
// Tanpa auth pengguna & tanpa syarat Origin (server-to-server); keamanan
// sepenuhnya dari verifikasi signature di dalam layanan. Balasan 200 untuk
// setiap notifikasi yang terverifikasi & tercatat (termasuk yang tidak
// memberi grant) agar Midtrans berhenti mengulang; 400 hanya untuk
// signature tidak valid; 503 bila layanan belum terkonfigurasi.
// ---------------------------------------------------------------------------
async function webhookHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const body = await readBody(req, res);
  if (body === undefined) return;
  const service = buildBillingService();
  let result;
  try {
    result = await service.handleNotification(body || {});
  } catch {
    // 500 agar Midtrans me-retry; notifikasi yang sama aman diproses ulang
    // (idempoten per order_id) bila backend pulih.
    return sendBackendError(res);
  }
  if (result.ok) {
    return res.status(200).json({
      success: true,
      received: true,
      matched: result.matched === true,
      granted: result.granted === true,
    });
  }
  return sendServiceResult(res, result);
}

// ---------------------------------------------------------------------------
// GET /api/credits/order?orderId=... — status order milik workspace pemanggil.
// ---------------------------------------------------------------------------
async function orderHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const auth = await authenticateRequest(req);
  const service = buildBillingService();
  let result;
  try {
    result = await service.getOrder({
      auth,
      workspaceId: requestedWorkspaceId(req),
      orderId: typeof req.query?.orderId === 'string' ? req.query.orderId : '',
    });
  } catch {
    return sendBackendError(res);
  }
  return sendServiceResult(res, result);
}

// ---------------------------------------------------------------------------
// GET /api/credits/subscription — status langganan workspace + plan efektif.
// ---------------------------------------------------------------------------
async function subscriptionHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const auth = await authenticateRequest(req);
  const service = buildBillingService();
  let result;
  try {
    result = await service.getSubscriptionState({
      auth,
      workspaceId: requestedWorkspaceId(req),
    });
  } catch {
    return sendBackendError(res);
  }
  return sendServiceResult(res, result);
}

// ---------------------------------------------------------------------------
// POST /api/credits/bootstrap — bootstrap workspace pasca-signup (Phase 2 W5).
// Dipanggil klien sekali per sesi terautentikasi pertama (lihat
// src/services/workspaceBootstrap.ts). Body DIABAIKAN TOTAL: tidak ada
// role/workspaceId dari klien yang dipercaya — identitas HANYA dari JWT
// terverifikasi, peran HANYA dari allowlist env server-side
// (EZRAB_BOOTSTRAP_OWNER_EMAILS). Idempoten: pemanggilan ulang mengembalikan
// keanggotaan yang sudah ada tanpa workspace kedua.
// ---------------------------------------------------------------------------
async function bootstrapHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const workspaceRepo = getWorkspaceRepository();
  if (!workspaceRepo) {
    return res.status(503).json({
      success: false,
      error: 'BOOTSTRAP_NOT_CONFIGURED',
      errorCode: 'BOOTSTRAP_NOT_CONFIGURED',
      message: 'Backend bootstrap belum aktif — Supabase service belum terkonfigurasi di server.',
    });
  }

  const auth = await authenticateRequest(req);
  const access = evaluateCreditAccess(auth);
  if (!access.allow) {
    // component+reason membuat kegagalan auth bootstrap terdiagnosis
    // (JWT gagal verifikasi vs tanpa identitas) — reason adalah kode
    // internal verifySupabaseJwt, bukan data pengguna/secret.
    const reason = auth && auth.reason ? String(auth.reason) : (auth && auth.degraded ? 'degraded_no_identity' : 'no_identity');
    console.error('[bootstrap] auth ditolak', JSON.stringify({ status: access.status, errorCode: access.errorCode, reason }));
    return res.status(access.status).json({ success: false, error: access.error, errorCode: access.errorCode, component: 'auth', reason });
  }
  if (!auth.user || !auth.user.id) {
    return res.status(401).json({ success: false, error: 'AUTH_REQUIRED', errorCode: 'AUTH_REQUIRED', component: 'auth', reason: 'no_identity' });
  }

  const cfg = getBootstrapServiceConfig();
  const service = createBootstrapService({
    workspaceRepo,
    billingRepo: getBillingRepository(),
    allowlist: cfg.ownerAllowlist,
  });
  let result;
  try {
    result = await service.bootstrap({
      userId: auth.user.id,
      email: auth.user.email ?? null,
    });
  } catch {
    return sendBackendError(res);
  }
  if (!result.ok) {
    // Log terstruktur (kode + tahap + SQLSTATE saja; tanpa email/uid/
    // secret) agar kegagalan live berikutnya terbaca dari log fungsi.
    console.error('[bootstrap] gagal', JSON.stringify({
      status: result.status || 500,
      errorCode: result.errorCode || result.error,
      component: result.component || null,
      pgCode: result.pgCode || null,
    }));
    return res.status(result.status || 500).json({
      success: false,
      error: result.error,
      errorCode: result.errorCode || result.error,
      ...(result.component ? { component: result.component } : {}),
      ...(result.pgCode ? { pgCode: result.pgCode } : {}),
    });
  }
  return res.status(200).json({
    success: true,
    workspaceId: result.workspaceId,
    role: result.role,
    created: result.created === true,
    billingProvisioned: result.billingProvisioned === true,
    freeOnceGranted: result.freeOnceGranted === true,
    ownerAllowlistConfigured: result.ownerAllowlistConfigured === true,
    ...(result.billingNotConfigured ? { billingNotConfigured: true } : {}),
    ...(result.billingError ? { billingError: result.billingError } : {}),
  });
}

// ---------------------------------------------------------------------------
// GET /api/credits/account-context — konteks akun server-backed untuk
// Chat AI (Fase B, 2026-11-20). Pola auth PERSIS balance:
// authenticateRequest + evaluateCreditAccess + resolveWorkspaceAccess
// (di dalam resolver). Identitas HANYA dari JWT terverifikasi — body
// DIABAIKAN TOTAL; workspaceId (bila dikirim) hanya target tak terpercaya.
// BEDA dari balance: tanpa repo billing, handler TIDAK menjawab 503 —
// resolver mengembalikan 200 terdegradasi (identitas live dari JWT,
// seksi lain 'unavailable' beralasan) agar Chat AI tetap tahu siapa
// penggunanya. BACA-SAIA: tidak ada provisioning akun di jalur ini.
// ---------------------------------------------------------------------------
async function accountContextHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const auth = await authenticateRequest(req);
  const access = evaluateCreditAccess(auth);
  if (!access.allow) {
    return res.status(access.status).json({ success: false, error: access.error, errorCode: access.errorCode });
  }
  // Penjaga eksplisit yang sama seperti balance (audit R-01): tanpa
  // identitas terverifikasi, tidak ada konteks akun — jangan karang.
  if (!auth.user || !auth.user.id) {
    return res.status(401).json({ success: false, error: 'AUTH_REQUIRED', errorCode: 'AUTH_REQUIRED' });
  }
  try {
    const context = await resolveAccountContext({
      identity: {
        userId: auth.user.id,
        email: auth.user.email ?? null,
        isAnonymous: auth.user.isAnonymous === true,
      },
      workspaceId: requestedWorkspaceId(req),
      billingRepo: getBillingRepository(),
      invitationRepo: getInvitationRepository(),
    });
    return res.status(200).json({ success: true, ...context });
  } catch {
    return sendBackendError(res);
  }
}

// ---------------------------------------------------------------------------
// GET /api/credits/monitor?range=7|30 — Monitor EZRAB (dashboard owner,
// ACC owner 2026-12-06). Menumpang handler dinamis ini karena plafon
// 12 fungsi Vercel Hobby sudah penuh — pola yang sama dengan bootstrap.
// HANYA SUPER_ADMIN: JWT Supabase terverifikasi + allowlist owner /
// keanggotaan SUPER_ADMIN (monitorService.authorizeMonitor, fail-closed).
// Token Vercel + service-role Supabase hanya hidup di server; respons
// hanya agregat hitungan, jujur per panel bila sumber belum tersambung.
// ---------------------------------------------------------------------------
async function monitorHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });

  const auth = await authenticateRequest(req);
  const service = createMonitorService();
  const gate = await service.authorizeMonitor(auth);
  if (!gate.ok) {
    return res.status(gate.status).json({ success: false, error: gate.errorCode, errorCode: gate.errorCode });
  }
  const rl = rateLimit(req, { limit: 30, key: 'rl-monitor:' + (auth.user?.id || 'anon') });
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: 'Terlalu banyak permintaan. Coba lagi sebentar.', errorCode: 'RATE_LIMITED', retryAfterMs: rl.resetMs });
  }
  try {
    const range = parseInt(String(req.query.range || '7'), 10) === 30 ? 30 : 7;
    const payload = await service.buildMonitorPayload(range);
    return res.status(200).json({ success: true, ...payload });
  } catch {
    return sendBackendError(res);
  }
}

// ---------------------------------------------------------------------------
// POST /api/credits/monitor-error — pencatatan error klien untuk panel
// Kesehatan & Bug. Publik (error juga terjadi untuk tamu) tetapi keras:
// CORS, rate-limit per IP, body kecil, semua field disanitasi di
// monitorErrorLog (tanpa query string, tanpa identitas). Penyimpanan
// in-memory per instance — keterbatasan dinyatakan di panel + ledger.
// ---------------------------------------------------------------------------
async function monitorErrorHandler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ success: false, error: 'Origin tidak diizinkan' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method not allowed' });
  const rl = rateLimit(req, { limit: 20, keyPrefix: 'rl-monitor-error' });
  if (!rl.allowed) {
    return res.status(429).json({ success: false, error: 'Terlalu banyak permintaan.', errorCode: 'RATE_LIMITED', retryAfterMs: rl.resetMs });
  }
  const body = await readBody(req, res);
  if (body === undefined) return undefined;
  const entry = recordMonitorError({
    message: body?.message,
    page: body?.page,
    mode: body?.mode,
    ua: req.headers['user-agent'],
  });
  return res.status(200).json({ success: true, recorded: Boolean(entry) });
}

const ACTIONS = {
  balance: balanceHandler,
  checkout: checkoutHandler,
  webhook: webhookHandler,
  order: orderHandler,
  subscription: subscriptionHandler,
  'account-context': accountContextHandler,
  bootstrap: bootstrapHandler,
  monitor: monitorHandler,
  'monitor-error': monitorErrorHandler,
};

export default async function handler(req, res) {
  // G5 (Phase B, 2026-11-20): rate limit dispatcher — 60/mnt per IP,
  // sebelum dispatch (menutupi SEMUA aksi + aksi tak dikenal). 60 = 2×
  // /api/market/search (30), setengah /api/ai/providers|engine-status
  // (120); jauh di atas burst baca UI maupun volume retry webhook
  // Midtrans, jadi webhook TIDAK dikecualikan.
  const rl = rateLimit(req, { limit: 60, keyPrefix: 'rl-credits' });
  if (!rl.allowed) {
    return res.status(429).json({
      success: false,
      error: 'Terlalu banyak permintaan. Coba lagi sebentar.',
      errorCode: 'RATE_LIMITED',
      retryAfterMs: rl.resetMs,
    });
  }
  const action = req.query?.action;
  const fn = action ? ACTIONS[action] : undefined;
  if (!fn) {
    return res.status(404).json({ success: false, error: 'NOT_FOUND', message: 'Endpoint kredit tidak ditemukan.' });
  }
  try {
    return await fn(req, res);
  } catch {
    // Jaring pengaman terakhir (mis. authenticateRequest melempar):
    // 500 tersanitasi, tidak pernah crash tak tertangkap.
    if (res.headersSent) return undefined;
    return sendBackendError(res);
  }
}
