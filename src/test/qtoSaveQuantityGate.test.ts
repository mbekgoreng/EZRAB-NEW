/**
 * QTO lapis kedua (rekonsiliasi 2026-12-02) — gerbang kuantitas di
 * konteks, di bawah gerbang view yang sudah ada.
 *
 * Temuan: executeCalculationAndSave mencatat CalculationRun + QTOItem
 * tanpa memeriksa primaryQuantity; syncQtoToRabSpreadsheet menyalin
 * qto.quantity record lama apa adanya ke RAB. View memang memblokir
 * simpan nol/negatif/NaN (isCalculationValid), tetapi pemanggil
 * non-view dan record lama dari sebelum gerbang view ada tidak
 * terlindungi — volume mustahil bisa tercatat sebagai fakta.
 *
 * Yang dikunci suite ini:
 *  a. Keterjangkauan: kalkulator input-nol menghasilkan
 *     primaryQuantity 0 (pola volcalcZeroHonesty) dan predikat
 *     gerbang `!(q > 0)` menolak 0/negatif/NaN.
 *  b. Gerbang konteks di executeCalculationAndSave hadir SEBELUM
 *     pembuatan run (setCalculationRuns), dengan pesan persis.
 *  c. Gerbang yang sama di awal syncQtoToRabSpreadsheet.
 *  d. Gerbang view tetap utuh dan throw konteks tertangkap sebagai
 *     pesan yang terlihat user (toast), bukan crash senyap.
 *
 * Jalankan: npx --yes tsx src/test/qtoSaveQuantityGate.test.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import { getCalculatorById } from '../engine/constructionCalculators/registry';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function assert(cond: unknown, msg: string) {
  if (cond) passed++;
  else {
    failed++;
    failures.push(msg);
    console.error(`✗ ${msg}`);
  }
}
function readSrc(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), 'src', rel), 'utf8');
}

// --- (a) keterjangkauan: hasil nol benar-benar bisa terjadi -----------------
{
  const pintu = getCalculatorById('PINTU_JENDELA') as any;
  const defs: Record<string, number> = {};
  for (const p of pintu.parameters) defs[p.id] = p.defaultValue;
  const zero = pintu.calculate({
    ...defs,
    nPintuUtama: 0,
    nPintuKamar: 0,
    nPintuKM: 0,
    nJendelaGanda: 0,
    nJendelaTunggal: 0,
  });
  assert(zero.primaryQuantity === 0, `PINTU_JENDELA semua nol → primaryQuantity 0, dapat ${zero.primaryQuantity}`);
  // Predikat gerbang (bentuk negasi): menolak 0, negatif, dan NaN.
  const gate = (q: number) => !(q > 0);
  assert(gate(zero.primaryQuantity) === true, 'gerbang menolak kuantitas 0 hasil kalkulator');
  assert(gate(-3) === true, 'gerbang menolak kuantitas negatif');
  assert(gate(NaN) === true, 'gerbang menolak NaN (bentuk negasi)');
  assert(gate(0.5) === false, 'gerbang meloloskan kuantitas positif');
}

// --- (b)+(c) gerbang konteks --------------------------------------------------
{
  const ctx = readSrc('context/ProjectContext.tsx');

  const execIdx = ctx.indexOf('const executeCalculationAndSave');
  assert(execIdx >= 0, 'executeCalculationAndSave ditemukan');
  const execBody = ctx.slice(execIdx, ctx.indexOf('const syncQtoToRabSpreadsheet', execIdx));
  const gateIdx = execBody.indexOf('if (!(result.primaryQuantity > 0))');
  const runIdx = execBody.indexOf('setCalculationRuns');
  assert(gateIdx >= 0, 'gerbang !(result.primaryQuantity > 0) hadir di executeCalculationAndSave');
  assert(runIdx > gateIdx, 'gerbang hadir SEBELUM setCalculationRuns (run tidak dibuat untuk kuantitas mustahil)');
  assert(
    execBody.includes("throw new Error('Kuantitas hasil hitungan tidak valid (harus lebih dari 0) — periksa nilai input.')"),
    'pesan gerbang simpan persis dan terlihat user'
  );
  const calcIdx = execBody.indexOf('spec.calculate(inputs)');
  assert(calcIdx >= 0 && gateIdx > calcIdx, 'gerbang tepat sesudah spec.calculate(inputs)');

  const syncIdx = ctx.indexOf('const syncQtoToRabSpreadsheet');
  assert(syncIdx >= 0, 'syncQtoToRabSpreadsheet ditemukan');
  const syncBody = ctx.slice(syncIdx, ctx.indexOf('// 6. Manual QTO Creation', syncIdx));
  const syncGateIdx = syncBody.indexOf('if (!(qto.quantity > 0))');
  assert(syncGateIdx >= 0, 'gerbang !(qto.quantity > 0) hadir di syncQtoToRabSpreadsheet');
  const mapIdx = syncBody.indexOf('const existingMap');
  assert(mapIdx > syncGateIdx, 'gerbang sync di awal, sebelum jalur mapping/RAB mana pun');
  assert(
    syncBody.includes('Kuantitas QTO tidak valid (harus lebih dari 0)'),
    'pesan gerbang sync berpesan jelas'
  );
}

// --- (d) gerbang view utuh + throw tertangkap --------------------------------
{
  const calc = readSrc('components/qto/QtoCalculatorView.tsx');
  assert(
    calc.includes('if (!(calculationResult.primaryQuantity > 0)) return false;'),
    'gerbang view isCalculationValid tetap utuh'
  );
  assert(
    calc.includes("showToast(err.message || 'Gagal menyimpan kalkulasi', 'warning')"),
    'handleSaveToQTO menangkap throw konteks sebagai toast pesan'
  );
  assert(
    calc.includes("showToast(err.message || 'Gagal sinkronisasi ke RAB', 'warning')"),
    'handleSyncToRAB menangkap throw konteks sebagai toast pesan'
  );
  const rekap = readSrc('components/qto/QtoRekapVolumeView.tsx');
  assert(
    rekap.includes("showToast(err?.message || 'Gagal menyinkronkan item ke RAB.', 'info')"),
    'sinkron rekap menangkap throw gerbang sync sebagai toast pesan'
  );
}

console.log(`\nqtoSaveQuantityGate: ${passed} lulus, ${failed} gagal`);
if (failed > 0) {
  console.error('Kegagalan:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
