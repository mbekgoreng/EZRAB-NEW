/**
 * Audit DED/Document AI sesudah Push #16 (2026-12-02) — finalisasi
 * tidak duplikat (C-04) + penjaga in-flight.
 *
 * Lapisan pertahanan finalisasi DED:
 * 1. View hasil: `finalized`/`confirmed` mengunci tombol sesudah
 *    sukses dan sesudah remount (prop dari run store).
 * 2. Ref in-flight sinkron menutup celah antar-render (dua klik
 *    dalam tick yang sama) — FullAiResultView sudah memilikinya
 *    (D-05); DedAiResultView jalur standar belum (audit ini
 *    menyamakannya: tanpa ref, dua onFinalize dalam satu tick bisa
 *    membuat dua proyek di handler induk).
 * 3. Handler induk menulis balik targetProjectId ke sesi + run store
 *    (Push #16) agar finalisasi sesudah remount memakai proyek yang
 *    sama — finalizationKey G4 lalu benar-benar mengenali duplikat.
 * 4. Store: bulkAddRabItems menolak finalizationKey yang sama.
 *
 * Suite penanda sumber ini memaku keempat lapisan tetap ada.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(here, '..', rel), 'utf8');

const std = src('ai-tools/ded-ai-estimate/DedAiResultView.tsx');
ok(std.includes('finalizeInFlightRef'), 'standar: ref in-flight ada');
// Perbaikan finalisasi diam 2026-12-02: penjaga in-flight tetap
// menolak klik kedua (satu finalisasi saja), tetapi TIDAK lagi
// dengan return diam — klik saat berjalan/sudah final mendapat
// pesan terlihat. Pin lama ('if (...) return;') diganti pin
// perilaku baru ini.
ok(
  std.includes('if (finalizing || finalizeInFlightRef.current)') &&
    std.includes("t('ai.ded.result.finalize_inflight')"),
  'standar: klik saat in-flight ditolak dengan umpan balik (bukan diam)',
);
ok(
  std.includes("t('ai.ded.result.finalize_already')"),
  'standar: klik sesudah final diberi tahu sudah tersimpan',
);
ok(
  !std.includes('if (finalizing || finalized || finalizeInFlightRef.current) return;'),
  'standar: return diam lama sudah hilang',
);
ok(
  std.includes('finalizeInFlightRef.current = true;') && std.includes('finalizeInFlightRef.current = false;'),
  'standar: ref dipasang sebelum onFinalize dan dilepas di finally',
);
ok(std.includes('disabled={finalizing || finalized'), 'standar: tombol terkunci saat finalized');
ok(
  std.includes('disabled={finalizing || finalized}') && std.includes('aria-disabled={!gateComplete || calculableCount === 0}'),
  'standar: tombol tidak disabled oleh gerbang — klik terkunci menjelaskan alasannya',
);
ok(
  // Sisa 4a (2026-12-03): navigasi membawa proyek tujuan finalisasi.
  std.includes('window.setTimeout(() => { onOpenSpreadsheet(targetProjectId); }, 2000)'),
  'standar: sukses finalisasi menavigasi ke spreadsheet proyek tujuan (paritas D-05)',
);

const full = src('ai-tools/ded-full-ai/FullAiResultView.tsx');
ok(full.includes('finalizeInFlight'), 'Full AI: ref in-flight ada (D-05)');
ok(full.includes('useState(finalized)'), 'Full AI: confirmed diinisialisasi dari prop finalized (C-04)');
ok(full.includes('if (finalized) setConfirmed(true)'), 'Full AI: confirmed disinkronkan bila prop finalized berubah');

const view = src('ai-tools/ded-ai-estimate/view.tsx');
ok(
  (view.match(/setSession\(\(prev\) => \(\{ \.\.\.prev, targetProjectId: projectId \}\)\)/g) ?? []).length === 2,
  'induk: targetProjectId ditulis balik di kedua handler finalisasi',
);
ok(
  (view.match(/publishDedRun\(\{ finalized: true, session: \{ \.\.\.session, targetProjectId: projectId \} \}\)/g) ?? []).length === 2,
  'induk: run store menerima sesi + targetProjectId (remount tidak membuat proyek kedua)',
);
ok(view.includes('finalized={finalized}'), 'induk: prop finalized diteruskan ke FullAiResultView');
ok(
  (view.match(/buildFinalizationKey\(projectId, mappedInputs\)/g) ?? []).length === 2,
  'induk: finalizationKey G4 dibangun di kedua jalur',
);

console.log(`# ${total - failed}/${total} lulus`);
if (failed > 0) process.exit(1);
