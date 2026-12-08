/**
 * Gerbang kredit pra-run Jalur C — DIHAPUS (keputusan owner
 * 2026-12-08: "untuk estimasi hapus aja jadi langsung kepotong
 * saja").
 *
 * Perilaku lama (§5.5, audit Push #16): estimasi pra-run menahan
 * analisis (WAIT_ESTIMATE saat panel loading, NEEDS_CONFIRMATION
 * bila plafon > 1.500 kredit). Perilaku baru: tidak ada estimasi /
 * konfirmasi pra-run; analisis langsung berjalan dan pemakaian
 * aktual dipotong sesudah pipeline sukses. Suite ini memaku
 * perilaku baru: creditGateDecision selalu PROCEED, dan dashboard
 * tidak lagi memanggil gerbang / menampilkan angka estimasi.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  creditGateDecision,
  CREDIT_CONFIRM_THRESHOLD_CREDITS,
  type CostEstimate,
} from '../ai-estimate/keySheetSelection';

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

function est(creditsCeil: number): CostEstimate {
  return { creditsCeil, creditsFloor: Math.floor(creditsCeil / 2) } as CostEstimate;
}

const over = est(CREDIT_CONFIRM_THRESHOLD_CREDITS + 500);
const under = est(CREDIT_CONFIRM_THRESHOLD_CREDITS - 500);
const atThreshold = est(CREDIT_CONFIRM_THRESHOLD_CREDITS);

/* Gerbang dihapus: semua keadaan -> PROCEED (owner 2026-12-08). */
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: null, confirmed: false }) === 'PROCEED',
  'loading -> PROCEED (tidak ada penahanan estimasi)',
);
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: over, confirmed: true }) === 'PROCEED',
  'loading + estimasi lama di atas ambang -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: over, confirmed: false }) === 'PROCEED',
  'ready + plafon > 1.500 + tanpa konfirmasi -> PROCEED (tanpa konfirmasi pra-run)',
);
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: under, confirmed: false }) === 'PROCEED',
  'ready + plafon < 1.500 -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: atThreshold, confirmed: false }) === 'PROCEED',
  'ready + plafon tepat 1.500 -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'error', estimate: null, confirmed: false }) === 'PROCEED',
  'error -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'idle', estimate: null, confirmed: false }) === 'PROCEED',
  'idle -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: null, confirmed: false, fromSampleAutoStart: true }) === 'PROCEED',
  'auto-start contoh -> PROCEED',
);

/* Penjaga sumber — dashboard tanpa gerbang/angka estimasi, potong aktual sesudah sukses. */
{
  const here = dirname(fileURLToPath(import.meta.url));
  const dash = readFileSync(join(here, '../components/magic-ai/DedAnalysisDashboard.tsx'), 'utf8');
  ok(!dash.includes('creditGateDecision'), 'dashboard tidak lagi memanggil creditGateDecision');
  ok(!dash.includes('showCreditConfirm'), 'banner konfirmasi kredit pra-run hilang');
  ok(!dash.includes('Perkiraan biaya analisis'), 'angka estimasi pra-run tidak ditampilkan');
  ok(!dash.includes('creditsCeil'), 'plafon estimasi kredit tidak dirender');
  ok(dash.includes('consumeDedActual('), 'pemotongan aktual sesudah pipeline sukses terpasang');
  ok(
    dash.includes('disabled={isAnalyzing || !selectedFile}'),
    'tombol Jalankan tidak lagi ditahan status estimasi',
  );
}

console.log(`# ${total - failed}/${total} lulus`);
if (failed > 0) process.exit(1);
