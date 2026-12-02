/**
 * Audit DED/Document AI sesudah Push #16 (2026-12-02) — gerbang
 * konfirmasi kredit Jalur C (§5.5).
 *
 * Dua cacat gerbang lama di DedAnalysisDashboard:
 * 1. Gerbang hanya memeriksa `preRunEstimateStatus === 'ready'`;
 *    tombol Jalankan tidak dinonaktifkan saat panel estimasi masih
 *    "Menghitung estimasi…" — klik pada jendela itu menjalankan
 *    analisis tanpa konfirmasi walau plafon prediksi > 1.500 kredit.
 * 2. Tombol "Ya, lanjutkan" memanggil setCreditConfirmed(true) lalu
 *    runAnalysisPipeline() pada render yang sama; handler membaca
 *    closure basi (creditConfirmed masih false) sehingga kotak
 *    konfirmasi muncul lagi — user mengonfirmasi dua kali.
 *
 * Keputusan gerbang kini fungsi murni `creditGateDecision`
 * (keySheetSelection.ts); dashboard meneruskan override eksplisit
 * dari tombol konfirmasi. Suite ini memaku semantiknya.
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

/* Status loading menahan run (cacat 1) — apa pun estimasinya. */
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: null, confirmed: false }) === 'WAIT_ESTIMATE',
  'loading + belum ada estimasi -> WAIT_ESTIMATE (run ditahan)',
);
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: over, confirmed: true }) === 'WAIT_ESTIMATE',
  'loading -> WAIT_ESTIMATE walau sudah pernah konfirmasi berkas lain',
);

/* Estimasi siap di atas ambang: konfirmasi eksplisit wajib. */
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: over, confirmed: false }) === 'NEEDS_CONFIRMATION',
  'ready + plafon > 1.500 + belum konfirmasi -> NEEDS_CONFIRMATION',
);
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: over, confirmed: true }) === 'PROCEED',
  'ready + plafon > 1.500 + sudah konfirmasi (override tombol) -> PROCEED satu klik',
);

/* Di bawah / tepat ambang: jalan tanpa konfirmasi (ambang = >). */
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: under, confirmed: false }) === 'PROCEED',
  'ready + plafon < 1.500 -> PROCEED',
);
ok(
  creditGateDecision({ estimateStatus: 'ready', estimate: atThreshold, confirmed: false }) === 'PROCEED',
  'ready + plafon tepat 1.500 -> PROCEED (gerbang hanya > ambang)',
);

/* Estimasi gagal: gerbang tidak memblokir analisis (perilaku lama). */
ok(
  creditGateDecision({ estimateStatus: 'error', estimate: null, confirmed: false }) === 'PROCEED',
  'error -> PROCEED (panel gagal tidak memblokir analisis)',
);
ok(
  creditGateDecision({ estimateStatus: 'idle', estimate: null, confirmed: false }) === 'PROCEED',
  'idle (belum ada berkas) -> PROCEED (handler berkas kosong menahan sendiri)',
);

/* Auto-start dokumen contoh owner: lewati gerbang eksplisit. */
ok(
  creditGateDecision({ estimateStatus: 'loading', estimate: null, confirmed: false, fromSampleAutoStart: true }) === 'PROCEED',
  'auto-start contoh -> PROCEED walau estimasi masih loading',
);

/* Penjaga sumber — dashboard memakai keputusan murni + override. */
{
  const here = dirname(fileURLToPath(import.meta.url));
  const dash = readFileSync(join(here, '../components/magic-ai/DedAnalysisDashboard.tsx'), 'utf8');
  ok(dash.includes('creditGateDecision({'), 'dashboard memanggil creditGateDecision');
  ok(dash.includes("{ creditConfirmed: true }"), 'tombol konfirmasi meneruskan override eksplisit');
  ok(dash.includes("{ fromSampleAutoStart: true }"), 'auto-start contoh eksplisit melewati gerbang');
  ok(
    dash.includes("preRunEstimateStatus === 'loading'") && dash.includes('disabled={isAnalyzing || !selectedFile ||'),
    'tombol Jalankan nonaktif selama estimasi dihitung',
  );
  ok(
    !dash.includes("preRunEstimateStatus === 'ready' &&\n      preRunEstimate &&\n      costEstimateNeedsConfirmation(preRunEstimate.estimate) &&\n      !creditConfirmed"),
    'gerbang lama berbasis status ready saja sudah hilang',
  );
}

console.log(`# ${total - failed}/${total} lulus`);
if (failed > 0) process.exit(1);
