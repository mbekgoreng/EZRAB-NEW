/**
 * Audit DED/Document AI sesudah Push #16 (2026-12-02) — E-02 Jalur C:
 * respons terpotong pada tahap baca halaman + inventaris pekerjaan
 * wajib sampai ke peringatan hasil.
 *
 * Push #16 menutup E-02 untuk DED standar (MALFORMED→split), Full AI
 * (split-retry), dan tahap harga Jalur C (PRICE_RESPONSE_TRUNCATED),
 * tetapi dua tahap Jalur C lain masih menerima keluaran parsial
 * diam-diam:
 * - readPage: JSON parsial ter-parse (structuredData/balanced) dengan
 *   elemen sebagian lolos pageReadWarnings (bukan kosong, bukan
 *   fallback, gambar ada) → pekerjaan lembar itu hilang tanpa jejak.
 * - inventaris pekerjaan: array parsial diterima sebagai daftar utuh
 *   → RAB kekurangan pekerjaan tanpa peringatan apa pun.
 *
 * Suite ini menguji pageReadWarnings perilaku (instance pipeline
 * nyata) + penanda sumber plumbing truncated kedua tahap.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiEstimatePipeline } from '../ai-estimate/aiEstimatePipeline';
import type { AiEstimateWarning } from '../ai-estimate/types';

let total = 0;
let failed = 0;
function ok(cond: boolean, label: string) {
  total += 1;
  if (cond) {
    console.log(`ok ${total} - ${label}`);
  } else {
    failed += 1;
    console.log(`not ok ${total} - ${label}`);
  }
}

const pipeline = AiEstimatePipeline.getInstance() as unknown as {
  pageReadWarnings: (page: unknown, result: unknown) => AiEstimateWarning[];
  inventoryTruncatedWarning: () => AiEstimateWarning;
};

const page = { pageNumber: 3, drawingTitle: 'DENAH LANTAI 1', imageDataBase64: 'aGVsbG8=' };
const healthy = {
  constructionElements: [{ id: 'el-p3-1' }, { id: 'el-p3-2' }],
  dimensions: [{}, {}],
  rooms: [{}],
  schedules: [{}],
};

/* Bacaan sehat utuh: tanpa peringatan. */
ok(pipeline.pageReadWarnings(page, healthy).length === 0, 'bacaan sehat utuh -> tanpa peringatan');

/* Bacaan terpotong dengan elemen parsial: wajib diperingatkan. */
const truncWarn = pipeline.pageReadWarnings(page, { ...healthy, truncated: true });
ok(truncWarn.length === 1 && truncWarn[0].type === 'PAGE_READ_INCOMPLETE', 'bacaan terpotong parsial -> PAGE_READ_INCOMPLETE');
ok(truncWarn[0]?.message.includes('terpotong batas token') === true, 'pesan menyebut terpotong batas token');
ok(truncWarn[0]?.message.includes('Lembar 3') === true, 'pesan menyebut nomor lembar');

/* truncated=false eksplisit: perilaku lama tidak berubah. */
ok(pipeline.pageReadWarnings(page, { ...healthy, truncated: false }).length === 0, 'truncated=false -> tanpa peringatan');

/* Peringatan inventaris: tipe + pesan jujur. */
const invWarn = pipeline.inventoryTruncatedWarning();
ok(invWarn.type === 'INVENTORY_RESPONSE_TRUNCATED', 'peringatan inventaris bertipe INVENTORY_RESPONSE_TRUNCATED');
ok(invWarn.message.includes('mungkin belum lengkap'), 'pesan inventaris menyatakan daftar mungkin belum lengkap');
ok(typeof invWarn.suggestedAction === 'string' && invWarn.suggestedAction.length > 0, 'peringatan inventaris membawa tindakan saran');

/* Plumbing sumber kedua tahap. */
const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(here, '..', rel), 'utf8');

const reader = src('ded-rab-v3/reading/dedDocumentReader.ts');
ok(reader.includes('truncated: response.truncated === true'), 'readPage meneruskan response.truncated ke PageReadingResult');

const engine = src('ded-rab-v3/inventory/dedWorkInventoryEngine.ts');
ok(engine.includes('Promise<{ items: FullAiWorkItem[]; truncated: boolean }>'), 'inventaris mengembalikan { items, truncated }');
ok(engine.includes('truncated: resp.truncated === true'), 'inventaris meneruskan resp.truncated');

const pipe = src('ai-estimate/aiEstimatePipeline.ts');
ok((pipe.match(/if \(inventory\.truncated\) pageWarnings\.push\(this\.inventoryTruncatedWarning\(\)\);/g) ?? []).length === 2, 'pipeline FAST+DETAIL memasang peringatan inventaris terpotong');

const v3pipe = src('ded-rab-v3/pipeline/fullAiDedRabPipeline.ts');
ok(v3pipe.includes('inventory.truncated'), 'pipeline v3 membaca inventory.truncated');
ok(v3pipe.includes('warnings: pipelineWarnings'), 'pipeline v3 membawa warnings ke output');

const agent = src('ded-rab-v3/agent/aiEstimatorAgent.ts');
ok(agent.includes('warnings: pipelineOutput.warnings'), 'agent meneruskan warnings pipeline ke hasil');

const types = src('ai-estimate/types.ts');
ok(types.includes("'INVENTORY_RESPONSE_TRUNCATED'"), 'WarningType memuat INVENTORY_RESPONSE_TRUNCATED');

console.log(`# ${total - failed}/${total} lulus`);
if (failed > 0) process.exit(1);
