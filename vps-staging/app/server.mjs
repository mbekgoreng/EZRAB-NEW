/**
 * EZRAB VPS staging adapter — Node HTTP server (zero dependencies).
 *
 * Runs the repo's Vercel-style API handlers (api/**) unchanged behind a
 * small compatibility shim, serves the Vite build (dist/) with SPA
 * fallback, and enforces the same temporary access gate as
 * middleware.ts (reusing api/_lib/accessGate.js, the Node twin the
 * middleware is cross-tested against).
 *
 * Layout expected next to this file (assembled by buat-artefak.sh):
 *   server.mjs   (this file)
 *   api/         (copied verbatim from the repo)
 *   dist/        (Vite production build)
 *   package.json ({"type":"module"} so api/*.js ESM imports resolve)
 *
 * Env:
 *   PORT                listen port (default 3000)
 *   EZRAB_API_DIR       override api dir (local testing)
 *   EZRAB_DIST_DIR      override dist dir (local testing)
 *   EZRAB_TRUST_PROXY   "1" when behind Caddy: honor x-forwarded-* for
 *                       client IP + https detection (default on when
 *                       x-forwarded-for present is NOT assumed — set it)
 *   ...plus every env the handlers themselves read (see .env.example).
 *
 * Fidelity notes vs Vercel:
 *   - Routes: static file wins over [param] segment (Vercel semantics).
 *   - req.query = URL query params + route params (action).
 *   - req.body: JSON parsed when content-type is JSON (4 MiB cap,
 *     mirroring api/_lib/security.js readJsonBody); unparseable JSON
 *     falls back to the raw string, which handlers already tolerate.
 *   - res.status()/res.json()/res.flush() shimmed; writeHead/write/end/
 *     setHeader/on/off are Node-native and used as-is (SSE included).
 *   - Gate: mirrors middleware.ts matcher exactly — /app/* and
 *     /api/ai|credits|market/* gated; /api/access/*, /api/credits/webhook
 *     and /api/ai/engine-status exempt; /access bounces valid sessions
 *     to /app/dashboard. Unconfigured gate fails closed (503 on APIs).
 *   - Blog host rewrites (blog.ezrab.site) are NOT replicated: staging
 *     runs on the sslip.io host; /blog/* prerendered files are still
 *     served as static paths and /sitemap.xml rewrites to
 *     /blog/sitemap.xml like vercel.json does for every host.
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = process.env.EZRAB_API_DIR || path.join(HERE, 'api');
const DIST_DIR = process.env.EZRAB_DIST_DIR || path.join(HERE, 'dist');
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 4 * 1024 * 1024;

// ---------------------------------------------------------------- routes --
async function collectRoutes(dir, prefix = '/api') {
  const routes = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name.startsWith('_')) continue; // _lib etc. are not endpoints
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      routes.push(...(await collectRoutes(full, `${prefix}/${e.name}`)));
    } else if (e.name.endsWith('.js')) {
      const base = e.name.slice(0, -3);
      if (base === 'index') {
        routes.push({ pattern: prefix, file: full, params: [] });
      } else if (base.startsWith('[') && base.endsWith(']')) {
        const param = base.slice(1, -1);
        routes.push({ pattern: `${prefix}/:${param}`, file: full, params: [param] });
      } else {
        routes.push({ pattern: `${prefix}/${base}`, file: full, params: [] });
      }
    }
  }
  return routes;
}

function matchRoute(routes, pathname) {
  let dynamic = null;
  for (const r of routes) {
    const rSegs = r.pattern.split('/').filter(Boolean);
    const pSegs = pathname.split('/').filter(Boolean);
    if (rSegs.length !== pSegs.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < rSegs.length; i++) {
      if (rSegs[i].startsWith(':')) params[rSegs[i].slice(1)] = decodeURIComponent(pSegs[i]);
      else if (rSegs[i] !== pSegs[i]) { ok = false; break; }
    }
    if (!ok) continue;
    if (r.params.length === 0) return { route: r, params }; // static wins
    if (!dynamic) dynamic = { route: r, params };
  }
  return dynamic;
}

// ------------------------------------------------------------------ shim --
function shimResponse(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => { res.end(body); return res; };
  res.flush = () => { if (typeof res.flushHeaders === 'function') res.flushHeaders(); };
  return res;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ------------------------------------------------------------------ gate --
let accessGate = null;
async function loadAccessGate() {
  if (!accessGate) {
    accessGate = await import(pathToFileURL(path.join(API_DIR, '_lib', 'accessGate.js')).href);
  }
  return accessGate;
}

const PUBLIC_API_PATHS = new Set(['/api/ai/engine-status']);
const GATED_API_PREFIXES = ['/api/ai/', '/api/credits/', '/api/market/'];

/** Returns true when the request may proceed; otherwise responds and returns false. */
async function enforceGate(req, res, url) {
  const pathname = url.pathname;
  if (pathname.startsWith('/api/access/')) return true;
  if (pathname === '/api/credits/webhook') return true;
  if (PUBLIC_API_PATHS.has(pathname)) return true;

  const isApp = pathname === '/app' || pathname.startsWith('/app/');
  const isAccessPage = pathname === '/access';
  const isGatedApi = GATED_API_PREFIXES.some((p) => pathname.startsWith(p));
  if (!isApp && !isAccessPage && !isGatedApi) return true;

  const { checkAccessSession, getAccessConfig } = await loadAccessGate();
  const { configured } = getAccessConfig();
  const session = checkAccessSession(req);

  if (isAccessPage) {
    if (session.active) {
      res.writeHead(307, { Location: '/app/dashboard' });
      res.end();
      return false;
    }
    return true;
  }
  if (isApp) {
    if (session.active) return true;
    const gate = new URL('/access', 'http://placeholder');
    gate.searchParams.set('next', pathname + url.search);
    res.writeHead(307, { Location: gate.pathname + gate.search });
    res.end();
    return false;
  }
  // gated API
  if (session.active) return true;
  if (!configured) {
    res.status(503).json({ success: false, error: 'ACCESS_NOT_CONFIGURED' });
    return false;
  }
  res.status(401).json({ success: false, error: 'ACCESS_REQUIRED' });
  return false;
}

// ---------------------------------------------------------------- static --
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'",
};

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/sitemap.xml') rel = '/blog/sitemap.xml'; // vercel.json, all hosts
  const filePath = path.join(DIST_DIR, rel);
  if (!filePath.startsWith(DIST_DIR)) {
    res.status(400).json({ success: false, error: 'Bad path' });
    return;
  }
  let st = null;
  try { st = await stat(filePath); } catch { st = null; }
  if (st && st.isDirectory()) {
    const idx = path.join(filePath, 'index.html');
    try { st = await stat(idx); } catch { st = null; }
    if (st) return sendFile(req, res, idx, st);
  }
  if (st && st.isFile()) return sendFile(req, res, filePath, st);
  // SPA fallback (vercel.json: /((?!api/).*) -> /index.html). Asset-like
  // paths that miss stay 404 so broken references surface honestly.
  if (/\.[a-z0-9]+$/i.test(rel)) {
    res.status(404).json({ success: false, error: 'Not found' });
    return;
  }
  const indexPath = path.join(DIST_DIR, 'index.html');
  try {
    const ist = await stat(indexPath);
    return sendFile(req, res, indexPath, ist, { noCache: true });
  } catch {
    res.status(500).json({ success: false, error: 'dist/index.html missing — build belum dibuat' });
  }
}

function sendFile(req, res, filePath, st, opts = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    ...SECURITY_HEADERS,
    'Cache-Control': opts.noCache || ext === '.html'
      ? 'no-cache'
      : isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
  };
  const range = req.headers.range;
  const m = typeof range === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (m && req.method === 'GET') {
    let start = m[1] === '' ? null : Number(m[1]);
    let end = m[2] === '' ? null : Number(m[2]);
    if (start === null && end !== null) { start = Math.max(0, st.size - end); end = st.size - 1; }
    if (end === null || end >= st.size) end = st.size - 1;
    if (start === null || start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${st.size}`,
      'Content-Length': end - start + 1,
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(filePath).pipe(res);
}

// ------------------------------------------------------------------ main --
const routes = await collectRoutes(API_DIR);
const handlerCache = new Map();
async function loadHandler(file) {
  if (!handlerCache.has(file)) {
    const mod = await import(pathToFileURL(file).href);
    handlerCache.set(file, mod.default);
  }
  return handlerCache.get(file);
}

const server = http.createServer(async (req, res) => {
  shimResponse(res);
  try {
    const url = new URL(req.url || '/', 'http://placeholder');
    const pathname = url.pathname;

    if (!(await enforceGate(req, res, url))) return;

    if (pathname.startsWith('/api/')) {
      const matched = matchRoute(routes, pathname);
      if (!matched) {
        res.status(404).json({ success: false, error: 'Endpoint tidak ditemukan' });
        return;
      }
      req.query = { ...Object.fromEntries(url.searchParams), ...matched.params };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const raw = await readBody(req);
        const ctype = String(req.headers['content-type'] || '');
        if (raw.length === 0) req.body = {};
        else if (ctype.includes('application/json')) {
          try { req.body = JSON.parse(raw.toString('utf8')); }
          catch { req.body = raw.toString('utf8'); }
        } else req.body = raw.toString('utf8');
      }
      const handler = await loadHandler(matched.route.file);
      await handler(req, res);
      if (!res.writableEnded) res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ success: false, error: 'Method not allowed' });
      return;
    }
    await serveStatic(req, res, pathname);
  } catch (err) {
    const status = err && Number.isInteger(err.status) ? err.status : 500;
    if (!res.headersSent) {
      res.status(status).json({
        success: false,
        error: status === 413 ? 'Payload too large' : 'Kesalahan server internal',
      });
    } else if (!res.writableEnded) res.end();
    if (status >= 500) console.error('[adapter]', err && err.stack ? err.stack : err);
  }
});

// AI gateway budget is 240 s and DED attempts run to 110 s: never let
// Node's defaults cut a legitimate long response.
server.requestTimeout = 0;
server.headersTimeout = 120_000;
server.timeout = 0;
server.keepAliveTimeout = 75_000;

server.listen(PORT, () => {
  console.log(`[adapter] EZRAB staging adapter listening on :${PORT}`);
  console.log(`[adapter] api routes: ${routes.map((r) => r.pattern).sort().join(', ')}`);
  console.log(`[adapter] dist: ${DIST_DIR}`);
});
