/**
 * dedGatewayMaxTokens.test — Audit DED 2026-11-30, defect D-03.
 *
 * Gateway (api/_lib/security.js: validateAiInput) dulu menjepit maxTokens
 * ke SATU plafon global 8.000 untuk semua pemanggil, sementara kedua
 * service DED meminta 16.000 (FAST) / 24.000 (DETAIL, estimasi) /
 * 32.000 (DETAIL, Full AI) — ded-ai-estimate/service.ts:1217,
 * ded-full-ai/service.ts:661. Jepitan diam-diam itu membuat model
 * berhenti rapi dengan JSON valid yang isinya kurang (item hilang
 * diam-diam); split-retry service hanya menangani JSON malformed /
 * 0 item.
 *
 * Perbaikan (D-03): plafon maxTokens PER PRODUK di validateAiInput —
 * DED_AI_FAST 16.000, DED_AI_DETAIL 32.000, semua produk lain (dan
 * tanpa/unknown productId) tetap 8.000. Min 100, default 4.000, dan
 * semantik jepit-diam-diam TIDAK berubah. Rute yang tercakup: SEMUA
 * rute yang memakai handleAiRequest (api/ai/tools/execute.js,
 * api/ai/multi-provider/execute.js — M-13: DED v2/v3 juga lewat sini —
 * api/ai/chat.js), karena validateAiInput adalah satu-satunya titik
 * validasi ketiganya.
 *
 * YANG TIDAK DITES DI SINI (butuh live LLM / di luar kepemilikan D-03):
 * deteksi respons terpotong via finish_reason 'length' — finish_reason
 * TIDAK PERNAH dibaca gateway (callOAI di api/_lib/aiGateway.js hanya
 * membaca choices[0].message.content + usage), jadi tidak ada yang
 * bisa diuji dari security.js; desainnya ada di laporan D-03. Juga
 * tidak dites: apakah keluaran 16k/32k muat dalam timeout attempt
 * 55 dtk gateway (ATTEMPT_TIMEOUT_MS) — itu verifikasi live.
 *
 * Dijalankan via: npx --yes tsx src/test/dedGatewayMaxTokens.test.ts
 */
import { validateAiInput, maxTokensCapForProduct, MAX_TOKENS_DEFAULT_CAP, DED_MAX_TOKENS } from '../../api/_lib/security.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const mt = (body: any) => validateAiInput(body).input.maxTokens;

// === 1. Plafon per produk (helper murni) ===
check('cap DED_AI_FAST = 16000', maxTokensCapForProduct('DED_AI_FAST') === 16000);
check('cap DED_AI_DETAIL = 32000', maxTokensCapForProduct('DED_AI_DETAIL') === 32000);
check('cap EZRAB_AI = 8000 (default)', maxTokensCapForProduct('EZRAB_AI') === 8000);
check('cap DOKUMEN_AI = 8000 (default)', maxTokensCapForProduct('DOKUMEN_AI') === 8000);
check('cap tanpa productId = 8000', maxTokensCapForProduct(undefined) === 8000);
check('cap productId kosong = 8000', maxTokensCapForProduct('') === 8000);
check('cap productId null = 8000', maxTokensCapForProduct(null as any) === 8000);
check('cap productId non-string = 8000', maxTokensCapForProduct(123 as any) === 8000);
check('cap productId unknown = 8000', maxTokensCapForProduct('DED_AI_X') === 8000);
check('cap case-sensitive: ded_ai_fast kecil = 8000', maxTokensCapForProduct('ded_ai_fast') === 8000);
check('konstanta default = 8000', MAX_TOKENS_DEFAULT_CAP === 8000);
check('tabel DED = { FAST 16000, DETAIL 32000 }',
  (DED_MAX_TOKENS as any).DED_AI_FAST === 16000 && (DED_MAX_TOKENS as any).DED_AI_DETAIL === 32000);

// === 2. Nilai yang diminta service DED kini LOLOS utuh (bukan 8000) ===
check('DED FAST minta 16000 -> 16000 (service.ts:1217)',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 16000 }) === 16000);
check('DED DETAIL estimasi minta 24000 -> 24000 (service.ts:1217)',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 24000 }) === 24000);
check('DED DETAIL Full AI minta 32000 -> 32000 (ded-full-ai/service.ts:661)',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 32000 }) === 32000);

// === 3. Nilai di atas plafon produk TETAP dijepit (bukan lolos bebas) ===
check('DED FAST minta 16001 -> dijepit 16000',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 16001 }) === 16000);
check('DED FAST minta 20000 -> dijepit 16000',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 20000 }) === 16000);
check('DED FAST minta 99999 -> dijepit 16000',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 99999 }) === 16000);
check('DED DETAIL minta 32001 -> dijepit 32000',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 32001 }) === 32000);
check('DED DETAIL minta 99999 -> dijepit 32000',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 99999 }) === 32000);

// === 4. Produk lain TIDAK berubah — plafon lama 8000 tetap berlaku ===
check('Chat AI minta 16000 -> tetap dijepit 8000',
  mt({ message: 'x', productId: 'EZRAB_AI', maxTokens: 16000 }) === 8000);
check('Chat AI minta 99999 -> tetap dijepit 8000',
  mt({ message: 'x', productId: 'EZRAB_AI', maxTokens: 99999 }) === 8000);
check('DocAI minta 12000 -> tetap dijepit 8000',
  mt({ message: 'x', productId: 'DOKUMEN_AI', maxTokens: 12000 }) === 8000);
check('Tanpa productId minta 16000 -> tetap dijepit 8000',
  mt({ message: 'x', maxTokens: 16000 }) === 8000);
check('Tanpa productId minta 99999 -> tetap 8000 (penjaga phase2GatewaySecurity.mjs:114)',
  mt({ message: 'x', maxTokens: 99999 }) === 8000);
check('productId unknown minta 16000 -> tetap dijepit 8000',
  mt({ message: 'x', productId: 'DED_AI_X', maxTokens: 16000 }) === 8000);
check('productId lowercase minta 16000 -> tetap dijepit 8000',
  mt({ message: 'x', productId: 'ded_ai_fast', maxTokens: 16000 }) === 8000);

// === 5. Batas bawah / default / pembulatan TIDAK berubah ===
check('DED FAST maxTokens 50 -> min 100',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 50 }) === 100);
check('DED DETAIL maxTokens 1 -> min 100 (penjaga phase2GatewaySecurity.mjs:115)',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 1 }) === 100);
check('DED FAST tanpa maxTokens -> default 4000',
  mt({ message: 'x', productId: 'DED_AI_FAST' }) === 4000);
check('DED DETAIL tanpa maxTokens -> default 4000',
  mt({ message: 'x', productId: 'DED_AI_DETAIL' }) === 4000);
check('DED FAST maxTokens non-angka -> default 4000',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 'bukan-angka' }) === 4000);
check('DED DETAIL maxTokens 16000.7 -> dibulatkan 16001',
  mt({ message: 'x', productId: 'DED_AI_DETAIL', maxTokens: 16000.7 }) === 16001);
check('DED FAST maxTokens 8000 (nilai plafon lama) -> tetap 8000',
  mt({ message: 'x', productId: 'DED_AI_FAST', maxTokens: 8000 }) === 8000);

// === 6. Request DED yang valid tetap lolos validasi + productId diteruskan ===
const dedOk = validateAiInput({ message: 'analisis DED', productId: 'DED_AI_DETAIL', maxTokens: 32000, jsonMode: true });
check('request DED DETAIL 32000 valid (errors kosong)',
  dedOk.errors.length === 0, `errors=${JSON.stringify(dedOk.errors)}`);
check('productId DED diteruskan ke input', dedOk.input.productId === 'DED_AI_DETAIL');
check('jsonMode DED diteruskan', dedOk.input.jsonMode === true);
const fastOk = validateAiInput({ message: 'analisis DED', productId: 'DED_AI_FAST', maxTokens: 16000 });
check('request DED FAST 16000 valid (errors kosong)',
  fastOk.errors.length === 0, `errors=${JSON.stringify(fastOk.errors)}`);

console.log(`\n=== HASIL: ${pass} PASS, ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
