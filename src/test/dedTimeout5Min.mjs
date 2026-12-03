/**
 * dedTimeout5Min.mjs — Timeout DED 5 menit + perilaku fallback gateway.
 *
 * Keputusan owner 2026-11-20 19:04 ("coba 5 menit aja", jalur Vercel —
 * VPS Amazon ditunda): per panggilan AI DED menjadi 300 detik (maksimal
 * yang diizinkan fungsi Vercel Hobby), kedua mode (Full AI + EZRAB /
 * Database). Owner minta UJI DULU: khawatir LLM pertama yang tidak
 * menjawab memakan seluruh waktu — suite ini membuktikan dengan WAKTU
 * NYATA (bukan AbortError simulasi seperti suite F3) bahwa satu kaki
 * yang menggantung dibatalkan tepat pada batas attempt-nya lalu rantai
 * pindah ke kaki berikutnya, dan rantai berhenti sebelum plafon fungsi
 * 300 dtk.
 *
 * Ditulis ulang 2026-11-22 untuk SPESIFIKASI FINAL owner 01:37 — rantai
 * 'ded' kini PERSIS 2 kaki Atmo (cx/gpt-6-luna -> ag/gemini-3.8-flash-high),
 * bukan lagi 12 kaki WeizeRouter+Crown+River+Atmo.
 *
 * Diperbarui 2026-12-03 (keputusan owner voice): timeout attempt rute
 * 'ded' (DED Dalam/Mendalam) naik 55 -> 110 dtk, digabung kelompok kecil
 * ronde 7; rute lain TETAP 55 dtk. Konsekuensi yang dipin di sini:
 * worst case semua-menggantung rantai ded kini 2 x 110 = 220 dtk — masih
 * di bawah budget rantai 240 dtk (jalur entri budget tetap tidak
 * terjangkau lewat timeout) dan jauh di bawah plafon fungsi 300 dtk.
 * Attempt yang dimulai menjelang akhir budget di-clamp ke sisa budget
 * + 55 dtk (clampedAttemptTimeoutMs), sehingga worst case total rantai
 * tetap <= 295 dtk untuk semua rute — dipin aritmetikanya di C.
 * Skenario E membuktikan rute 'fast' TIDAK ikut naik (tetap ~55 dtk).
 *
 * Yang dibuktikan (semua provider di-mock — fetch di-stub per model,
 * tanpa panggilan jaringan nyata, tanpa key asli):
 *  A. Failover kaki pertama yang MENGGANTUNG di rute ded (waktu nyata
 *     ~110 dtk): kaki 1 (cx/gpt-6-luna) diam total → diaborsi 110 dtk
 *     (errorClass 'timeout') → kaki 2 (ag/gemini-3.8-flash-high)
 *     menjawab → sukses. Total ~110 dtk, BUKAN 5 menit.
 *  B. Semua kaki ded menggantung (waktu nyata ~220 dtk): tepat 2 kaki x
 *     110 dtk, TANPA entri budget — total ~220 dtk < budget 240 dtk <
 *     plafon bunuh Vercel 300 dtk.
 *  C. Pin sumber + aritmetika: CHAIN_BUDGET_MS 240000, MAX_TIMEOUT_MS
 *     300_000 (3 situs clamp), FULL_AI_TIMEOUT_MS 300000/300000,
 *     timeout pass DED standar 300000; ATTEMPT_TIMEOUT_MS TETAP 55000
 *     dan DED_ATTEMPT_TIMEOUT_MS = 110000; attemptTimeoutForMode hanya
 *     'ded' yang 110000; clamp menjaga elapsed+timeout <= 295000 untuk
 *     semua titik mulai; worst case 4-kaki 220 dtk dan ded 2x110=220
 *     dtk < maxDuration Vercel (dibaca dari vercel.json).
 *  D. Kegagalan CEPAT tetap menelusuri seluruh rantai (2 kaki ded +
 *     4 kaki fast dalam hitungan detik) — failover cepat tidak rusak.
 *  E. Rute 'fast' kaki pertama menggantung (waktu nyata ~55 dtk):
 *     diaborsi ~55 dtk (BUKAN 110) → kaki kedua menjawab → sukses.
 *     Membuktikan kenaikan timeout hanya untuk rute ded.
 *
 * RUNTIME: ~6,5 menit (110 + 220 + 55 dtk waktu nyata + sisanya
 * seketika). Itu harga bukti waktu-nyata; JANGAN "mempercepat" dengan
 * AbortError simulasi — simulasi membuktikan klasifikasi, bukan timer.
 * Jalankan: node src/test/dedTimeout5Min.mjs
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Hanya key rantai ded/fast (Crown + River + Atmo); key provider lain
// dihapus supaya tidak ada kaki asing yang ikut terhitung.
for (const k of Object.keys(process.env)) {
  if (/^(GEMINI|RIVER|DAHL|ATRIA|ZYROUTER|ATMO|GEMINI_OAI|WEIZEROUTER)_/.test(k) || k === 'ZYROUTER_API_KEY' || k === 'ATMO_API_KEY' || k === 'WEIZEROUTER_API_KEY') {
    delete process.env[k];
  }
}
process.env.CROWN_API_KEY = 'probe-crown';
process.env.RIVER_API_KEY_1 = 'probe-river';
process.env.ATMO_API_KEY = 'probe-atmo';

// Perilaku per MODEL (kaki ded berbagi host — stub per host tidak cukup).
// 'hang' = tidak pernah merespons kecuali sinyal abort menembak (meniru
// provider yang diam total; stub WAJIB menghormati sinyal seperti fetch
// asli, kalau tidak timer attempt gateway tidak bisa dibuktikan).
// 'ok' = menjawab seketika. 'fail500' = HTTP 500 seketika.
const behavior = new Map();
function modelOf(init) {
  try {
    const b = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    return b?.model || 'unknown';
  } catch { return 'unknown'; }
}

global.fetch = (url, init = {}) => {
  const model = modelOf(init);
  const b = behavior.get(model) || 'ok';
  if (b === 'hang') {
    return new Promise((_resolve, reject) => {
      const sig = init.signal;
      const abortErr = () => {
        const e = new Error('The operation was aborted');
        e.name = 'AbortError';
        reject(e);
      };
      if (sig?.aborted) { abortErr(); return; }
      if (sig && typeof sig.addEventListener === 'function') {
        sig.addEventListener('abort', abortErr, { once: true });
      }
    });
  }
  if (b === 'fail500') {
    return Promise.resolve({
      ok: false, status: 500,
      headers: { get: () => 'application/json' },
      json: async () => ({}),
      text: async () => 'stub-500',
    });
  }
  const payload = { choices: [{ message: { content: 'OK-' + model } }], usage: {} };
  return Promise.resolve({
    ok: true, status: 200,
    headers: { get: () => 'application/json' },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  });
};

const { executeAI, attemptTimeoutForMode, clampedAttemptTimeoutMs } = await import('../../api/_lib/aiGateway.js');

const DED_MODELS = ['cx/gpt-6-luna', 'ag/gemini-3.8-flash-high'];
const FAST_MODELS = [
  'deepseek-ai/DeepSeek-V4-Flash-0731',
  'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
  'deepseek-ai/DeepSeek-V4.1-Flash-1017',
  'cx/gpt-6-luna',
];
function setAll(b) { for (const m of [...DED_MODELS, ...FAST_MODELS]) behavior.set(m, b); }

let passed = 0, failed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; console.log(`  PASS ${name}`); }
  catch (e) { failed++; failures.push(name); console.log(`  FAIL ${name}: ${e.message}`); }
}
const fmt = (r) => r.attempts.map((a) => `${a.provider}:${a.model ?? '-'}[${a.ok ? 'ok' : a.errorClass}]${a.ms}ms`).join(' | ');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// --- A. Failover kaki pertama yang menggantung, rute ded (waktu nyata
//      ~110 dtk — timeout attempt ded sesudah kenaikan 2026-12-03) ---
console.log('A: ded leg 1 hang, leg 2 ok (ekspektasi: sukses via ag/gemini-3.8-flash-high dalam ~110 dtk)...');
setAll('ok');
behavior.set('cx/gpt-6-luna', 'hang');
const tA = Date.now();
const rA = await executeAI({ message: 'halo', mode: 'ded' });
const wallA = Date.now() - tA;
console.log(`  TERUKUR wall=${wallA}ms ok=${rA.ok} provider=${rA.provider} model=${rA.model}`);
console.log(`  attempts: ${fmt(rA)}`);
check('A1 sukses via kaki kedua (ag/gemini-3.8-flash-high), bukan kaki pertama', () => {
  assert.equal(rA.ok, true);
  assert.equal(rA.provider, 'atmorouter');
  assert.equal(rA.model, 'ag/gemini-3.8-flash-high');
});
check('A2 kaki pertama errorClass timeout (bukan network/aborted)', () => {
  assert.equal(rA.attempts[0].errorClass, 'timeout');
});
check('A3 kaki pertama diaborsi ~110 dtk (105-118 dtk) — timeout ded baru', () => {
  assert.ok(rA.attempts[0].ms >= 105000 && rA.attempts[0].ms <= 118000, `ms=${rA.attempts[0].ms}`);
});
check('A4 total wall ~110 dtk (105-125 dtk) — SATU kaki diam TIDAK memakan 5 menit', () => {
  assert.ok(wallA >= 105000 && wallA <= 125000, `wall=${wallA}`);
});

// --- B. Semua kaki ded menggantung (waktu nyata ~220 dtk): 2 kaki x
//      110 dtk, TANPA entri budget — 220 < budget 240 dtk. ---
console.log('B: semua kaki ded hang (ekspektasi: 2 kaki x 110 dtk, tanpa entri budget, ~220 dtk total)...');
setAll('hang');
const tB = Date.now();
const rB = await executeAI({ message: 'halo', mode: 'ded' });
const wallB = Date.now() - tB;
console.log(`  TERUKUR wall=${wallB}ms ok=${rB.ok}`);
console.log(`  attempts: ${fmt(rB)}`);
check('B1 gagal fail-closed (ok=false)', () => assert.equal(rB.ok, false));
check('B2 tepat 2 kaki menggantung, TANPA entri budget (2 entri)', () => {
  assert.equal(rB.attempts.length, 2);
  assert.equal(rB.attempts[0].errorClass, 'timeout');
  assert.equal(rB.attempts[1].errorClass, 'timeout');
  assert.equal(rB.attempts.some((a) => a.provider === 'gateway'), false);
});
check('B3 tiap kaki menggantung diaborsi ~110 dtk (108-115 dtk)', () => {
  for (let i = 0; i < 2; i++) {
    const ms = rB.attempts[i].ms;
    assert.ok(ms >= 108000 && ms <= 115000, `kaki ${i + 1} ms=${ms}`);
  }
});
check('B4 total wall ~220 dtk (215-235 dtk)', () => {
  assert.ok(wallB >= 215000 && wallB <= 235000, `wall=${wallB}`);
});
check('B5 wall DI BAWAH plafon bunuh Vercel 300 dtk', () => {
  assert.ok(wallB < 300000, `wall=${wallB}`);
});
check('B6 jalur budget-entry TIDAK terjangkau lewat timeout di rantai ded 2-kaki (budget 240 dtk > 2 x 110 dtk)', () => {
  assert.equal(rB.error.includes('chain time budget exceeded'), false);
});

// --- C. Pin sumber + aritmetika timeout (tanpa penantian) ---
console.log('C: pin sumber nilai timeout + aritmetika clamp...');
const gw = readSrc('api/_lib/aiGateway.js');
const pc = readSrc('src/ai-tools/providerClient.ts');
const fullAi = readSrc('src/ai-tools/ded-full-ai/service.ts');
const stdDed = readSrc('src/ai-tools/ded-ai-estimate/service.ts');
check('C1 CHAIN_BUDGET_MS = 240000 (bukan 100000)', () => {
  assert.ok(gw.includes('const CHAIN_BUDGET_MS = 240000;'));
  assert.ok(!gw.includes('const CHAIN_BUDGET_MS = 100000;'));
});
check('C2 string error budget menyebut (240s)', () => {
  assert.ok(gw.includes("chain time budget exceeded (240s)"));
  assert.ok(!gw.includes('chain time budget exceeded (100s)'));
});
check('C3 ATTEMPT_TIMEOUT_MS TETAP 55000 (rute non-ded tidak berubah)', () => {
  assert.ok(gw.includes('const ATTEMPT_TIMEOUT_MS = 55000;'));
});
check('C4 MAX_TIMEOUT_MS = 300_000 (bukan 180_000)', () => {
  assert.ok(pc.includes('const MAX_TIMEOUT_MS = 300_000;'));
  assert.ok(!pc.includes('const MAX_TIMEOUT_MS = 180_000;'));
});
check('C5 ketiga situs clamp memakai Math.min(..., MAX_TIMEOUT_MS)', () => {
  const sites = pc.match(/Math\.min\(request\.timeoutMs \?\? \d+, MAX_TIMEOUT_MS\)/g) || [];
  assert.equal(sites.length, 3, `situs clamp=${sites.length}`);
});
check('C6 FULL_AI_TIMEOUT_MS FAST + ADVANCED = 300000', () => {
  assert.ok(/FAST:\s*300000/.test(fullAi));
  assert.ok(/ADVANCED:\s*300000/.test(fullAi));
  assert.ok(!/FULL_AI_TIMEOUT_MS = \{\n\s*FAST: 120000/.test(fullAi));
});
check('C7 timeout pass DED standar = 300000 (ternari lama 120000/180000 hilang)', () => {
  assert.ok(stdDed.includes('timeoutMs: 300000,'));
  assert.ok(!stdDed.includes("mode === 'FAST' ? 120000 : 180000"));
});
check('C8 worst case rantai 4-kaki 220 dtk < maxDuration Vercel (dari vercel.json)', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const maxDuration = vercel.functions?.['api/ai/**/*.js']?.maxDuration;
  assert.equal(typeof maxDuration, 'number', 'maxDuration tidak terbaca dari vercel.json');
  assert.ok(4 * 55 < maxDuration, `220 !< ${maxDuration}`);
  // Jaring pengaman lama tetap benar sebagai aritmetika: budget + 1 overshoot.
  assert.ok(240 + 55 < maxDuration, `295 !< ${maxDuration}`);
  console.log(`     (maxDuration Vercel = ${maxDuration} dtk; worst case rantai 4-kaki = 220 dtk; budget+overshoot = 295 dtk)`);
});
check('C9 DED_ATTEMPT_TIMEOUT_MS = 110000 (keputusan owner 2026-12-03)', () => {
  assert.ok(gw.includes('const DED_ATTEMPT_TIMEOUT_MS = 110000;'));
});
check('C10 attemptTimeoutForMode: hanya ded yang 110000, rute lain 55000', () => {
  assert.equal(attemptTimeoutForMode('ded'), 110000);
  for (const m of ['chat', 'fast', 'advanced', 'docai', 'vision', 'quick', undefined]) {
    assert.equal(attemptTimeoutForMode(m), 55000, `mode=${m}`);
  }
});
check('C11 clamp: ded penuh di awal rantai, dipersingkat menjelang akhir budget', () => {
  assert.equal(clampedAttemptTimeoutMs('ded', 0), 110000);
  assert.equal(clampedAttemptTimeoutMs('ded', 130000), 110000); // sisa 110000 + 55000 >= 110000
  assert.equal(clampedAttemptTimeoutMs('ded', 200000), 95000); // sisa 40000 + 55000
  assert.equal(clampedAttemptTimeoutMs('ded', 240000), 55000); // sisa 0 + 55000
  assert.equal(clampedAttemptTimeoutMs('chat', 0), 55000);
  assert.equal(clampedAttemptTimeoutMs('fast', 200000), 55000);
});
check('C12 invariant worst case: elapsed + clamped <= 295000 untuk semua titik mulai (semua rute)', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const maxDurationMs = vercel.functions?.['api/ai/**/*.js']?.maxDuration * 1000;
  for (const mode of ['ded', 'chat', 'fast', 'advanced', 'docai', 'vision']) {
    for (let elapsed = 0; elapsed <= 240000; elapsed += 5000) {
      const total = elapsed + clampedAttemptTimeoutMs(mode, elapsed);
      assert.ok(total <= 295000, `mode=${mode} elapsed=${elapsed} total=${total}`);
      assert.ok(total < maxDurationMs, `mode=${mode} elapsed=${elapsed} total=${total} >= plafon ${maxDurationMs}`);
    }
  }
});
check('C13 aritmetika ded: 2 kaki x 110 dtk = 220 < budget 240 < plafon 300', () => {
  assert.ok(2 * 110 < 240);
  assert.ok(240 < 300);
});

// --- D. Kegagalan cepat tetap menelusuri seluruh rantai ---
console.log('D: semua kaki fail 500 cepat (ekspektasi: 2 kaki ded + 4 kaki fast dalam hitungan detik)...');
setAll('fail500');
const tD = Date.now();
const rD = await executeAI({ message: 'halo', mode: 'ded' });
const wallD = Date.now() - tD;
console.log(`  TERUKUR wall=${wallD}ms ok=${rD.ok} attempts=${rD.attempts.length}`);
check('D1 gagal fail-closed (ok=false)', () => assert.equal(rD.ok, false));
check('D2 kedua kaki ded dicoba (cx -> ag)', () => {
  assert.equal(rD.attempts.length, 2);
  assert.deepEqual(rD.attempts.map((a) => a.model), DED_MODELS);
});
check('D3 kegagalan cepat selesai <10 dtk', () => {
  assert.ok(wallD < 10000, `wall=${wallD}`);
});
const tD2 = Date.now();
const rD2 = await executeAI({ message: 'halo', mode: 'fast' });
const wallD2 = Date.now() - tD2;
console.log(`  TERUKUR fast wall=${wallD2}ms ok=${rD2.ok} attempts=${rD2.attempts.length}`);
check('D4 keempat kaki fast dicoba (Crown -> Nemotron -> 1017 -> cx)', () => {
  assert.equal(rD2.ok, false);
  assert.equal(rD2.attempts.length, 4);
  assert.deepEqual(rD2.attempts.map((a) => a.model), FAST_MODELS);
  assert.ok(wallD2 < 10000, `wall=${wallD2}`);
});

// --- E. Rute fast kaki pertama menggantung: TETAP ~55 dtk (kenaikan
//      timeout hanya untuk ded) ---
console.log('E: fast leg 1 hang, leg 2 ok (ekspektasi: diaborsi ~55 dtk, BUKAN 110)...');
setAll('ok');
behavior.set('deepseek-ai/DeepSeek-V4-Flash-0731', 'hang');
const tE = Date.now();
const rE = await executeAI({ message: 'halo', mode: 'fast' });
const wallE = Date.now() - tE;
console.log(`  TERUKUR wall=${wallE}ms ok=${rE.ok} provider=${rE.provider} model=${rE.model}`);
console.log(`  attempts: ${fmt(rE)}`);
check('E1 sukses via kaki kedua fast (Nemotron)', () => {
  assert.equal(rE.ok, true);
  assert.equal(rE.model, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4');
});
check('E2 kaki pertama fast errorClass timeout', () => {
  assert.equal(rE.attempts[0].errorClass, 'timeout');
});
check('E3 kaki pertama fast diaborsi ~55 dtk (50-60 dtk) — fast TIDAK ikut naik', () => {
  assert.ok(rE.attempts[0].ms >= 50000 && rE.attempts[0].ms <= 60000, `ms=${rE.attempts[0].ms}`);
});
check('E4 total wall fast ~55 dtk (50-65 dtk)', () => {
  assert.ok(wallE >= 50000 && wallE <= 65000, `wall=${wallE}`);
});

console.log(`\nHasil: ${passed} lolos, ${failed} gagal${failed ? ` — GAGAL: ${failures.join(', ')}` : ''}`);
if (failed) process.exit(1);
console.log('SEMUA TEST DED TIMEOUT 5 MENIT LOLOS');
