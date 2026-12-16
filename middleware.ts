/**
 * EZRAB — Temporary dashboard access gate (Vercel Edge Middleware).
 *
 * Gates the workspace document (/app/*) and the sensitive API groups
 * (/api/ai/*, /api/credits/*, /api/market/*) behind a signed, stateless
 * session cookie minted by POST /api/access/verify.
 *
 * - The access code is NEVER present here or in any client bundle: this
 *   middleware only verifies an HMAC signature with the server-only env
 *   EZRAB_ACCESS_SESSION_SECRET. Its twin implementation lives in
 *   api/_lib/accessGate.js (Node) — the two are cross-tested for agreement.
 * - FAIL CLOSED: when the env is not configured, /app/* redirects to the
 *   gate page (which reports the unconfigured state) and protected APIs
 *   answer 503. Nothing silently opens.
 * - Allowlist (minimal, proven needs): /api/ai/engine-status (health
 *   check), /access itself (the gate page; no redirect loop), the
 *   JWT-enforced /api/credits/* actions (their handlers verify a
 *   Supabase JWT — stronger than this cookie; the cookie is per-host
 *   and Preview hosts change every push), the Midtrans webhook
 *   (signature-authenticated), and all paths outside the matcher
 *   (landing, blog, static assets).
 *
 * Blog root (beranda blog, keputusan user 2026-10-29: URL tetap '/',
 * BUKAN '/blog/'): host blog.ezrab.site + path '/' di-rewrite ke
 * prerendered blog index (/blog/index.html) lewat header
 * 'x-middleware-rewrite', supaya Vercel sendiri melayani file statisnya.
 * Ini menggantikan redirect vercel.json ke '/blog/' (b41eafe) atas
 * permintaan user. Catatan jujur: mekanisme ini belum pernah dites di
 * production (cdeed46 tidak jadi dipromosikan); bila di production
 * ternyata juga tidak jalan, jalur berikutnya yang pasti adalah proyek
 * Vercel terpisah khusus blog. Fetch lewat edge (47239b4) sudah terbukti
 * gagal di production (body kosong/gantung) dan tidak dipakai lagi.
 * Selain host + path itu, middleware ini hanya melakukan gate di bawah.
 *
 * This is a temporary barrier, NOT user authentication.
 */

export const config = {
  matcher: [
    '/',
    '/app',
    '/app/:path*',
    '/access',
    '/api/ai/:path*',
    '/api/credits/:path*',
    '/api/market/:path*',
  ],
};

const COOKIE_NAME = 'ezrab_access';
const PUBLIC_API_PATHS = new Set(['/api/ai/engine-status']);
// Aksi /api/credits/* yang handler-nya mewajibkan JWT Supabase
// terverifikasi (atau, monitor-error, publik ber-rate-limit) — lihat
// komentar pengecualian di middleware(). Path PERSIS saja.
const JWT_CREDIT_API_PATHS = new Set([
  '/api/credits/bootstrap',
  '/api/credits/balance',
  '/api/credits/usage',
  '/api/credits/estimate',
  '/api/credits/checkout',
  '/api/credits/order',
  '/api/credits/subscription',
  '/api/credits/account-context',
  '/api/credits/monitor',
  '/api/credits/monitor-error',
]);
// Endpoint eksekusi AI yang handler-nya (api/_lib/aiGateway.js,
// handleAiRequest) memverifikasi JWT Supabase server-side dengan mode
// strictBearer: Bearer yang dikirim tetapi tidak sah = 401
// AUTH_REQUIRED, TIDAK jatuh ke degraded tanpa identitas. Middleware
// hanya memeriksa KEHADIRAN Bearer di path persis ini; kesahihannya
// diputuskan handler. Tanpa Bearer, path ini tetap tergerbang cookie
// seperti semula (demo). Path persis saja — lookalike tetap tergerbang.
const JWT_AI_API_PATHS = new Set([
  '/api/ai/chat',
  '/api/ai/tools/execute',
  '/api/ai/multi-provider/execute',
]);

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSha256Base64Url(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return base64UrlEncode(new Uint8Array(sig));
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifySessionToken(secret: string, token: string | undefined): Promise<boolean> {
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp)) return false;
  const expected = await hmacSha256Base64Url(secret, `v1.${parts[1]}`);
  if (!timingSafeEqualStr(expected, parts[2])) return false;
  return Math.floor(Date.now() / 1000) < exp;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export default async function middleware(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  const path = url.pathname;

  // Blog root (beranda): hanya blog.ezrab.site + '/' — URL tetap '/',
  // Vercel melayani /blog/index.html lewat header rewrite di bawah.
  // Jalur lain jatuh ke logika gate seperti biasa.
  if (url.hostname === 'blog.ezrab.site' && path === '/') {
    return new Response(null, {
      status: 200,
      headers: { 'x-middleware-rewrite': new URL('/blog/index.html', url).toString() },
    });
  }

  // The gate's own endpoints must NEVER be gated — defense in depth on top
  // of the matcher (which already excludes them). If this exemption were
  // lost, nobody could ever mint a session (permanent lockout).
  if (path.startsWith('/api/access/')) return undefined;

  // D17 (2026-11-10): Midtrans payment notifications are server-to-server
  // and carry no session cookie — gating them would reject every payment
  // notification before it reaches the handler. Exempt EXACTLY this one
  // path; its authentication is the Midtrans signature verification inside
  // the handler itself. Every other /api/credits/* path stays gated.
  if (path === '/api/credits/webhook') return undefined;

  // Bootstrap workspace (2026-12-11): pengguna yang BARU masuk (email/
  // Google) memicu POST ini dari halaman /masuk — sebelum ia sempat
  // melewati gerbang kode akses di host Preview ini (cookie gerbang
  // terikat host; host Preview berganti tiap push). Menggerbangnya
  // membuat bootstrap gagal 401 ACCESS_REQUIRED dan peran server tidak
  // pernah terbentuk (owner tampil "Tamu" sesudah masuk). Jalur ini
  // TIDAK bergantung pada cookie gerbang: handler mewajibkan JWT
  // Supabase terverifikasi + evaluateCreditAccess (lebih kuat dari
  // cookie gerbang) dan identitas/peran hanya dari JWT + allowlist
  // server.
  //
  // API kredit ber-JWT (2026-12-16): alasan yang sama persis berlaku
  // untuk SEMUA aksi kredit yang handler-nya mewajibkan identitas JWT
  // terverifikasi (evaluateCreditAccess / authorize SUPER_ADMIN /
  // billingService resolveWorkspace): cookie gerbang terikat host,
  // jadi di host Preview baru pengguna login nyata (termasuk
  // SUPER_ADMIN) ditolak 401 ACCESS_REQUIRED sebelum handler sempat
  // memverifikasi JWT-nya — saldo tidak pernah terbaca (live Push
  // #63). Gerbang cookie adalah penghalang demo sementara, BUKAN
  // autentikasi; JWT terverifikasi di handler lebih kuat. Tamu/demo
  // tanpa JWT tetap ditolak handler (401 AUTH_REQUIRED / 403
  // DEMO_RESTRICTED) — Status A tidak dilemahkan. monitor-error
  // memang dirancang publik di handler-nya (rate-limit + sanitasi).
  // Pengecualian HANYA path persis di daftar ini; /api/market/*
  // tetap tergerbang cookie, dan /api/ai/* hanya bebas cookie bila
  // membawa Bearer (blok berikutnya).
  if (JWT_CREDIT_API_PATHS.has(path)) return undefined;

  // Chat AI / eksekusi AI ber-JWT (2026-12-16, perintah owner):
  // pengguna login nyata di host Preview baru tidak punya cookie
  // gerbang host itu (cookie terikat host), jadi Chat AI-nya ditolak
  // 401 ACCESS_REQUIRED sebelum handler sempat memverifikasi JWT-nya
  // — persis insiden saldo Push #63, kini di Chat AI (live Push #64:
  // saldo 8.100 terbaca, Chat AI tetap ditolak gerbang). Berbeda dari
  // API kredit, gateway AI di Preview punya mode degraded tanpa
  // identitas, jadi path ini TIDAK dikecualikan begitu saja:
  // pengecualian hanya bila permintaan membawa Authorization Bearer,
  // dan handler wajib memverifikasinya (strictBearer di
  // api/_lib/security.js — Bearer palsu/kedaluwarsa = 401
  // AUTH_REQUIRED, tidak pernah dilayani degraded). Tanpa Bearer dan
  // tanpa cookie gerbang sah, permintaan tetap ditolak di sini
  // (ACCESS_REQUIRED); dengan cookie gerbang sah, demo berjalan
  // seperti semula. Identitas, metering, dan entitlement tetap
  // diputuskan handler dari JWT terverifikasi.
  if (JWT_AI_API_PATHS.has(path)) {
    const authHeader = request.headers.get('authorization') || '';
    if (/^Bearer\s+\S+/i.test(authHeader.trim())) return undefined;
  }

  const code = process.env.EZRAB_ACCESS_CODE || '';
  const secret = process.env.EZRAB_ACCESS_SESSION_SECRET || '';
  const configured = code.length > 0 && secret.length >= 16;

  // Health check stays public by design.
  if (PUBLIC_API_PATHS.has(path)) return undefined;

  const sessionValid = configured
    ? await verifySessionToken(secret, readCookie(request, COOKIE_NAME))
    : false;

  // Gate page: reachable without a session (no loop); with a valid session
  // it bounces straight to the dashboard.
  if (path === '/access') {
    if (sessionValid) {
      return Response.redirect(new URL('/app/dashboard', url.origin), 307);
    }
    return undefined;
  }

  // Workspace document: require a session, else send to the gate page.
  if (path === '/app' || path.startsWith('/app/')) {
    if (sessionValid) return undefined;
    const gate = new URL('/access', url.origin);
    gate.searchParams.set('next', path + url.search);
    return Response.redirect(gate, 307);
  }

  // Sensitive APIs: JSON answers, fail closed.
  if (path.startsWith('/api/')) {
    if (sessionValid) return undefined;
    if (!configured) {
      return new Response(
        JSON.stringify({ success: false, error: 'ACCESS_NOT_CONFIGURED' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({ success: false, error: 'ACCESS_REQUIRED' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    );
  }

  return undefined;
}
