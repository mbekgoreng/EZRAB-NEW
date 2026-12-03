/**
 * d15ExportWeeks.test.ts — D-15 ratifikasi (keputusan owner
 * 2026-12-03): penomoran minggu ekspor Time Schedule/Kurva S
 * mengikuti rentang tanggal proyek — Minggu 1 = minggu tanggal
 * mulai proyek, bukan minggu kalender tetap.
 *
 * Yang di-pin untuk KEDUA engine (konteks + ekspor, wajib sama):
 *  1. Minggu 1 berlabuh persis pada tanggal mulai proyek (termasuk
 *     bila tanggal mulai bukan Senin — bukti bukan minggu kalender).
 *  2. Jumlah minggu mengikuti rentang tanggal proyek
 *     (totalWeeks = max(maxEndWeek tugas, minggu-dari-tanggal));
 *     explicitTotalWeeks lama (12) TIDAK menjadi lantai.
 *  3. Menggeser tanggal mulai menggeser seluruh tanggal minggu.
 *  4. Tugas yang melewati rentang tanggal memperpanjang minggu
 *     (maxEndWeek menang) — minggu mengikuti proyek, bukan dipotong.
 *  5. Tanpa tanggal proyek: jumlah minggu = maxEndWeek tugas
 *     (tidak ada tanggal default karangan).
 *
 * Verifikasi ekspor live (satu ekspor jadwal di Preview) tetap
 * terutang sebagai bukti live — suite ini menutup sisi engine.
 *
 * Jalankan dari ROOT repo: npx --yes tsx src/test/d15ExportWeeks.test.ts
 */
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { generateKurvaSData } from '../engine/kurvaSEngine';
import type { RabItem, ScheduleTask, RABSection } from '../types';

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const items: RabItem[] = [{
  id: 'item-1',
  projectId: 'PRJ-D15',
  code: 'A.1',
  description: 'Pekerjaan struktur',
  category: 'Pekerjaan Struktur',
  volume: 1,
  unit: 'ls',
  unitPrice: 100_000_000,
  amount: 100_000_000,
} as RabItem];

const task = (startWeek: number, endWeek: number): ScheduleTask => ({
  id: `task-${startWeek}-${endWeek}`,
  projectId: 'PRJ-D15',
  name: 'Pekerjaan struktur',
  category: 'Pekerjaan Struktur',
  weightPercent: 100,
  startDate: `Minggu ${startWeek}`,
  endDate: `Minggu ${endWeek}`,
  startWeek,
  endWeek,
  durationWeeks: endWeek - startWeek + 1,
  actualProgressPercent: 0,
  status: 'PENDING',
});

const sections: RABSection[] = [{
  id: 'sec-a', code: 'A', name: 'PEKERJAAN STRUKTUR', subtotal: 100_000_000, items: [],
}];

// 2026-09-02 = Rabu (bukan Senin) — bila minggu berlabuh kalender,
// Minggu 1 akan mulai Senin 2026-08-31; D-15 mewajibkan 2026-09-02.
const START_WED = '2026-09-02';
const TARGET = '2026-09-29'; // 27 hari -> ceil(27/7) = 4 minggu

console.log('== 1. Engine konteks: Minggu 1 = minggu tanggal mulai proyek ==');
const ctx = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
  items, [task(1, 2)], 12, START_WED, TARGET,
);
check('1a kurva tersedia', ctx.kurvaS.length > 0, `len=${ctx.kurvaS.length}`);
check('1b jumlah minggu mengikuti rentang tanggal (4, bukan lantai 12)',
  ctx.kurvaS.length === 4, `len=${ctx.kurvaS.length}`);
check('1c Minggu 1 mulai tepat tanggal mulai proyek (Rabu)',
  ctx.kurvaS[0]?.startDate === '2026-09-02', `start=${ctx.kurvaS[0]?.startDate}`);
check('1d Minggu 2 = +7 hari dari tanggal mulai',
  ctx.kurvaS[1]?.startDate === '2026-09-09', `start=${ctx.kurvaS[1]?.startDate}`);
check('1e Minggu 4 = +21 hari dari tanggal mulai',
  ctx.kurvaS[3]?.startDate === '2026-09-23', `start=${ctx.kurvaS[3]?.startDate}`);
check('1f label minggu M1..M4',
  ctx.kurvaS.map((p) => p.weekLabel).join(',') === 'M1,M2,M3,M4',
  ctx.kurvaS.map((p) => p.weekLabel).join(','));

console.log('== 2. Engine ekspor: aturan yang sama persis ==');
const exp = generateKurvaSData(sections, 100_000_000, START_WED, TARGET, [task(1, 2)]);
check('2a jumlah minggu ekspor = 4', exp.length === 4, `len=${exp.length}`);
check('2b Minggu 1 ekspor = tanggal mulai proyek',
  exp[0]?.startDate === '2026-09-02', `start=${exp[0]?.startDate}`);
check('2c tanggal minggu ekspor identik engine konteks',
  exp.map((p) => p.startDate).join(',') === ctx.kurvaS.map((p) => p.startDate).join(','),
  `${exp.map((p) => p.startDate).join(',')} vs ${ctx.kurvaS.map((p) => p.startDate).join(',')}`);

console.log('== 3. Menggeser tanggal mulai menggeser minggu (bukan kalender tetap) ==');
const shifted = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
  items, [task(1, 2)], 12, '2026-09-07', '2026-10-04',
);
check('3a Minggu 1 mengikuti tanggal mulai baru (Senin 2026-09-07)',
  shifted.kurvaS[0]?.startDate === '2026-09-07', `start=${shifted.kurvaS[0]?.startDate}`);
check('3b rentang 27 hari tetap 4 minggu', shifted.kurvaS.length === 4,
  `len=${shifted.kurvaS.length}`);
const shiftedExp = generateKurvaSData(sections, 100_000_000, '2026-09-07', '2026-10-04', [task(1, 2)]);
check('3c ekspor ikut bergeser sama',
  shiftedExp[0]?.startDate === '2026-09-07' && shiftedExp.length === 4,
  `start=${shiftedExp[0]?.startDate} len=${shiftedExp.length}`);

console.log('== 4. Tugas melewati rentang tanggal -> minggu diperpanjang ==');
const longTask = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
  items, [task(1, 6)], 12, START_WED, TARGET,
);
check('4a totalWeeks = maxEndWeek 6 (bukan dipotong ke 4)',
  longTask.kurvaS.length === 6, `len=${longTask.kurvaS.length}`);
check('4b Minggu 6 tetap berlabuh tanggal mulai +35 hari',
  longTask.kurvaS[5]?.startDate === '2026-10-07', `start=${longTask.kurvaS[5]?.startDate}`);
const longExp = generateKurvaSData(sections, 100_000_000, START_WED, TARGET, [task(1, 6)]);
check('4c ekspor sama (6 minggu)', longExp.length === 6, `len=${longExp.length}`);

console.log('== 5. Tanpa tanggal proyek: minggu = maxEndWeek, tanpa tanggal karangan ==');
const noDates = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, [task(1, 3)], 12);
check('5a tanpa tanggal -> 3 minggu dari tugas', noDates.kurvaS.length === 3,
  `len=${noDates.kurvaS.length}`);
const noDatesExp = generateKurvaSData(sections, 100_000_000, undefined, undefined, [task(1, 3)]);
check('5b ekspor tanpa tanggal -> 3 minggu', noDatesExp.length === 3, `len=${noDatesExp.length}`);

console.log(`\nHASIL: ${pass} lulus, ${fail} gagal (total ${pass + fail})`);
if (fail > 0) process.exitCode = 1;
