/**
 * API: POST /api/market/search
 * Proxy pencarian harga pasar server-side (kredensial tidak ke browser).
 * Body: { materialName, spec, baseUnit, region?, limit? }
 */
import { createMarketSearchProvider } from '../_lib/marketSearch/serperProvider.js';
import { applyCors, authenticateRequest, rateLimit, rateLimitIdentity, readJsonBody } from '../_lib/security.js';

export default async function handler(req, res) {
  // Defense-in-depth (audit 2026-10-31, F4): handler ini sebelumnya TANPA
  // proteksi apa pun dan hanya selamat karena middleware menutup
  // /api/market/*. Bila matcher middleware suatu hari berubah/terlewati,
  // endpoint ini menjadi proxy terbuka yang membakar kuota Serper berbayar.
  // Tegakkan pagar yang sama seperti handler lain DI SINI juga.
  if (!applyCors(req, res)) {
    return res.status(403).json({ error: 'ORIGIN_NOT_ALLOWED' });
  }
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }
  const auth = await authenticateRequest(req);
  // S7 (2026-11-13): authenticateRequest mengembalikan { ok, method, user }
  // — BUKAN { allow, status, errorCode } (itu bentuk evaluateCreditAccess).
  // Kode lama membaca auth.allow yang tidak pernah ada, sehingga SEMUA
  // panggilan — termasuk yang terautentikasi — ditolak 401 dan endpoint
  // ini mati total. Pagar yang dimaksud komentar F4 di atas adalah pagar
  // yang sama seperti handler lain: tolak hanya bila auth gagal.
  if (!auth.ok) {
    return res.status(401).json({ error: 'AUTH_REQUIRED' });
  }
  // Audit Area E (2026-12-02, E-07): kunci rate limit per pengguna
  // terverifikasi bila ada (sejajar credits estimate/usage), bukan
  // selalu per IP — pengguna terautentikasi di IP bersama tidak lagi
  // saling menghabiskan jatah.
  const rl = rateLimit(req, { limit: 30, key: 'rl-market:' + rateLimitIdentity(req, auth) });
  if (!rl.allowed) {
    return res.status(429).json({ error: 'RATE_LIMITED' });
  }

  // E-07: body dibaca lewat readJsonBody (batas ukuran + parse JSON
  // string). Kode lama membaca req.body langsung — body string JSON
  // yang sah (runtime tanpa parser bawaan) ter-destructure menjadi
  // undefined dan ditolak MISSING_PARAMS yang menyesatkan.
  let body;
  try {
    body = await readJsonBody(req);
  } catch (e) {
    return res.status(e.status || 400).json({ error: 'INVALID_BODY' });
  }
  const { materialName, spec, baseUnit, region, limit } = body || {};
  if (!materialName || !baseUnit) {
    return res.status(400).json({ error: 'MISSING_PARAMS: materialName dan baseUnit wajib.' });
  }

  // E-07: limit dijepit ke bilangan bulat [1, 20] (nilai negatif/NaN
  // lama lolos ke provider: Math.min(-5, 20) = -5).
  const parsedLimit = Number(limit);
  const safeLimit = Number.isFinite(parsedLimit)
    ? Math.min(20, Math.max(1, Math.round(parsedLimit)))
    : 10;
  // E-07: spec dinormalisasi ke bentuk yang dikenal provider —
  // objek asing dari klien tidak diteruskan mentah.
  const safeSpec =
    spec && typeof spec === 'object' && !Array.isArray(spec)
      ? {
          category: typeof spec.category === 'string' ? spec.category.slice(0, 60) : 'lainnya',
          keyAttributes:
            spec.keyAttributes && typeof spec.keyAttributes === 'object' && !Array.isArray(spec.keyAttributes)
              ? spec.keyAttributes
              : {},
        }
      : { category: 'lainnya', keyAttributes: {} };

  try {
    const provider = createMarketSearchProvider();
    const result = await provider.search({
      materialName: String(materialName).slice(0, 120),
      spec: safeSpec,
      baseUnit: String(baseUnit).slice(0, 20),
      region: region ? String(region).slice(0, 40) : undefined,
      limit: safeLimit,
    });

    // Jangan bocorkan error internal mentah; kategorikan untuk UI.
    return res.status(200).json({
      candidates: result.candidates,
      isLive: result.isLive,
      searchedAt: result.searchedAt,
      limitations: result.limitations,
      errorCode: result.error ? result.error.split(':')[0] : null,
      errorMessage: result.error || null,
      provider: provider.capabilities.name,
    });
  } catch (e) {
    // Jangan bocorkan pesan error internal mentah ke klien (nama env dsb.).
    return res.status(500).json({ error: 'SEARCH_FAILED' });
  }
};
