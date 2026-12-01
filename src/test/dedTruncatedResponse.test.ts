/**
 * W2-DED (2026-12-01) — respons AI terpotong plafon token.
 *
 * Gateway kini meneruskan `truncated` (E-02: finish_reason 'length' /
 * Gemini 'MAX_TOKENS'). Sebelumnya finish_reason dibuang sehingga
 * rencana DED yang terpotong di tengah daftar item bisa ter-parse
 * sebagai JSON valid dan diterima sebagai rencana utuh (item hilang
 * diam-diam). Perilaku yang dikunci suite ini:
 *  1. Gateway mengirim boolean `truncated` (bukan finish_reason mentah).
 *  2. providerClient meneruskannya di ketiga jalur sukses (JSON, SSE
 *     fallback JSON, SSE message_complete) + field di AiToolsSuccess.
 *  3. DED Full AI memperlakukan truncated seperti JSON malformed:
 *     kelompok dipecah dua & dijalankan ulang; di kedalaman maksimum
 *     gagal jujur berkode TRUNCATED_RESPONSE.
 *
 * Gaya plain-tsx + pin sumber (runExecute butuh gateway live):
 * jalankan dari ROOT repo: `npx tsx src/test/dedTruncatedResponse.test.ts`
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name} ${detail}`); }
}
const here = dirname(fileURLToPath(import.meta.url));
const srcOf = (rel: string) => readFileSync(join(here, rel), 'utf8');

const gateway = srcOf('../../api/_lib/aiGateway.js');
const provider = srcOf('../ai-tools/providerClient.ts');
const service = srcOf('../ai-tools/ded-full-ai/service.ts');

// 1. Gateway: truncated boolean di body respons + event SSE.
check('gateway body memuat truncated: r.truncated === true',
  gateway.includes('truncated: r.truncated === true,'));
const bodyIdx = gateway.indexOf('truncated: r.truncated === true,');
const bodyRegion = bodyIdx >= 0 ? gateway.slice(Math.max(0, bodyIdx - 1200), bodyIdx + 200) : '';
check('body respons gateway tidak memuat finish_reason mentah',
  bodyRegion.includes('truncated: r.truncated === true,') && !bodyRegion.includes('finishReason:'));

// 2. providerClient: field + tiga jalur sukses.
check('AiToolsSuccess punya field truncated opsional',
  provider.includes('truncated?: boolean;'));
check('jalur JSON meneruskan json.truncated',
  (provider.match(/truncated: json\.truncated === true/g) ?? []).length === 2);
check('jalur SSE meneruskan complete.truncated',
  provider.includes('truncated: complete.truncated === true,'));

// 3. DED Full AI: truncated -> split-retry / gagal jujur.
check('service membaca groupAiResult.truncated',
  service.includes('const groupTruncated = groupAiResult.truncated === true;'));
check('truncated melempar ke jalur split-retry',
  service.includes("if (groupTruncated) throw new Error('TRUNCATED_RESPONSE');"));
check('peringatan split menyebut terpotong batas token',
  service.includes('mengembalikan keluaran terpotong batas token'));
check('kedalaman maksimum gagal berkode TRUNCATED_RESPONSE',
  service.includes("code: groupTruncated ? 'TRUNCATED_RESPONSE' : 'INVALID_JSON',"));

// 4. Bukti kebutuhan gerbang: JSON terpotong sesudah item utuh tetap
// ter-parse — tanpa gerbang, rencana tidak lengkap lolos diam-diam.
const truncatedButParseable = JSON.stringify({ items: [{ name: 'Sloof', quantity: 1 }] });
let parses = true;
try { JSON.parse(truncatedButParseable); } catch { parses = false; }
check('JSON rencana sebagian tetap ter-parse (gerbang memang diperlukan)', parses);

console.log(`\ndedTruncatedResponse: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
