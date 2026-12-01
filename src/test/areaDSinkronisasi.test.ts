/**
 * areaDSinkronisasi — regresi Audit Area D (RKT/Jadwal/Manajemen +
 * Sinkronisasi Antar-Menu, 2026-12-02).
 *
 * Setiap cek mengunci perilaku BENAR hasil perbaikan; cek yang sama
 * GAGAL pada kode pra-perbaikan (dibuktikan saat suite ini pertama
 * dijalankan sebelum perbaikan diterapkan):
 *
 * D-01 Gantt Laporan memakai bobot turunan engine (bukan bobot
 *      tersimpan basi), kolom pekan dinamis mengikuti rentang tugas,
 *      dan penanda pekan berjalan dihitung dari tanggal proyek
 *      (bukan kolom W5 karangan).
 * D-02 Kunci kategori Laporan = kunci kanonis spreadsheet/rekap
 *      (sectionName || category) — total per kategori Laporan sama
 *      dengan Rekapitulasi untuk item yang sama.
 * D-03 Dokumen Time Schedule & Kurva-S mencetak tabel jadwal/kurva
 *      (bukan tabel RAB); bobot jadwal dokumen = bobot turunan RAB;
 *      aktual Kurva S dokumen hanya dari riwayat laporan mingguan.
 * D-04 Validasi dokumen Kurva-S (id registry 'curve-s') menolak
 *      ekspor tanpa jadwal (sebelumnya lolos karena cek id 'kurva-s'
 *      tidak pernah cocok).
 * D-05 Laporan keuangan tercetak tidak memakai identitas perusahaan
 *      karangan ('EZRAB CONSTRUCTION MANAGEMENT' dsb.).
 * D-06 Tab Kurva S Estimator memperingatkan Σ bobot ≠ 100% (seperti
 *      Manajemen) — footer total tidak lagi diam-diam berbeda dari
 *      jumlah baris Biaya.
 * D-07 RKK dapat dihapus dari ProjectRkkView.
 * D-08 LaporanMax memakai jumlah kanonis (bukan totalPrice basi).
 * D-09 Durasi Gantt = rentang pekan tugas (durationWeeks basi tidak
 *      mengalahkan startWeek..endWeek).
 */
import { readFileSync } from 'node:fs';
import { buildGanttTasks, computeScheduleProgress } from '../lib/scheduleHonesty';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { computeLaporanSummary } from '../lib/laporanSummary';
import { computeRekapSummary } from '../components/estimator/rekapSummary';
import { buildDocumentData } from '../document-engine/documentData';
import { renderDocument } from '../document-engine/renderer';
import { validateDocument } from '../document-engine/validationEngine';
import { getDocumentDefinition } from '../document-engine/registry';
import { EMPTY_MASTER_DATA } from '../document-engine/types';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
};
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

const task = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  projectId: 'p1',
  name: 'Pekerjaan Beton',
  category: 'Pekerjaan Beton',
  weightPercent: 10,
  startDate: 'Minggu 1',
  endDate: 'Minggu 4',
  startWeek: 1,
  endWeek: 4,
  durationWeeks: 2, // basi: rentang nyata 4 pekan
  actualProgressPercent: 50,
  status: 'ON_TRACK',
  ...over,
}) as any;

const rabItem = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  projectId: 'p1',
  code: 'A.1',
  description: 'Beton K-250',
  category: 'Struktur',
  sectionName: 'Pekerjaan Beton',
  volume: 10,
  unit: 'm3',
  unitPrice: 1_000_000,
  amount: 10_000_000,
  ...over,
}) as any;

console.log('[D-09] Durasi Gantt dari rentang pekan');
{
  const g = buildGanttTasks([task()]);
  check('durasi 4 pekan → 28 hari (bukan 14 dari durationWeeks basi)', g[0]?.duration === 28, `got ${g[0]?.duration}`);
}

console.log('[D-02] Kunci kategori kanonis (sectionName || category)');
{
  const items = [
    rabItem({ id: 'a', category: 'Umum', sectionName: 'Pekerjaan Beton', amount: 30_000_000 }),
    rabItem({ id: 'b', category: 'Umum', sectionName: 'Pekerjaan Baja', amount: 10_000_000 }),
  ];
  const s = computeLaporanSummary(items as any, [], undefined);
  check('categoryCount mengikuti sectionName (2 kategori)', s.categoryCount === 2, `got ${s.categoryCount}`);

  const rekap = computeRekapSummary(items as any, null);
  const rekapByName = new Map(rekap.categoryList.map((c: any) => [c.name, c.value ?? c.amount ?? c.total]));
  check('Rekapitulasi: Pekerjaan Beton = Rp30jt', rekapByName.get('Pekerjaan Beton') === 30_000_000, `got ${rekapByName.get('Pekerjaan Beton')}`);
  check('Rekapitulasi: Pekerjaan Baja = Rp10jt', rekapByName.get('Pekerjaan Baja') === 10_000_000, `got ${rekapByName.get('Pekerjaan Baja')}`);

  const laporanSrc = src('../components/reports/LaporanView.tsx');
  check('LaporanView mengelompokkan rekap per sectionName || category', /sectionName\s*\|\|\s*item\.category/.test(laporanSrc));
}

console.log('[D-01] Gantt Laporan: bobot turunan, kolom dinamis, pekan berjalan nyata');
{
  const laporanSrc = src('../components/reports/LaporanView.tsx');
  check('buildGanttTasks menerima derivedScheduleTasks', /buildGanttTasks\(\s*derivedScheduleTasks/.test(laporanSrc));
  check('tidak ada penanda pekan berjalan karangan (i === 4)', !/i === 4/.test(laporanSrc));
  check('kolom pekan Gantt dinamis (ganttWeekCount)', /ganttWeekCount/.test(laporanSrc));
}

console.log('[D-03] Dokumen jadwal/kurva: tabel benar + bobot turunan + aktual jujur');
{
  const master = { ...EMPTY_MASTER_DATA, projectName: 'Proyek Uji', projectNumber: 'p1', startDate: '2026-09-01', endDate: '2026-11-24' };
  const items = [
    rabItem({ id: 'r1', amount: 75_000_000 }),
    rabItem({ id: 'r2', description: 'Baja', sectionName: 'Pekerjaan Baja', category: 'Struktur', amount: 25_000_000 }),
  ];
  const tasks = [task({ weightPercent: 10 })]; // bobot tersimpan basi; turunan RAB = 75%
  const curveDef = getDocumentDefinition('curve-s')!;
  const schedDef = getDocumentDefinition('schedule')!;
  const data = buildDocumentData(curveDef, { master, rabItems: items, scheduleTasks: tasks, kurvaSData: [] });

  check('bobot jadwal dokumen = turunan RAB (75%)', data.schedule[0]?.weight === 75, `got ${data.schedule[0]?.weight}`);
  check('curveS dokumen terisi dari engine (bukan kosong)', data.curveS.length > 0, `got ${data.curveS.length}`);
  check('aktual kurva dokumen kosong tanpa riwayat laporan', data.curveS.every((p: any) => p.actualProgress == null));
  check('kumulatif rencana akhir dokumen = 75% (Σ bobot jujur)', data.curveS[data.curveS.length - 1]?.cumulativeProgress === 75, `got ${data.curveS[data.curveS.length - 1]?.cumulativeProgress}`);

  const renderedCurve = renderDocument(curveDef, data);
  check('dokumen Kurva-S mencetak tabel kurva (kolom period)', renderedCurve.tableColumns.some((c) => c.key === 'period'));
  check('dokumen Kurva-S tidak mencetak tabel RAB', !renderedCurve.tableColumns.some((c) => c.key === 'workItem'));

  const renderedSched = renderDocument(schedDef, data);
  check('dokumen Time Schedule mencetak tabel jadwal (kolom activity)', renderedSched.tableColumns.some((c) => c.key === 'activity'));
  check('dokumen Time Schedule tidak mencetak tabel RAB', !renderedSched.tableColumns.some((c) => c.key === 'workItem'));
}

console.log('[D-04] Validasi Kurva-S tanpa jadwal ditolak');
{
  const master = { ...EMPTY_MASTER_DATA, projectName: 'Proyek Uji', projectNumber: 'p1' };
  const curveDef = getDocumentDefinition('curve-s')!;
  const data = buildDocumentData(curveDef, { master, rabItems: [rabItem()], scheduleTasks: [], kurvaSData: [] });
  const v = validateDocument(curveDef, data, { master, rabItems: [rabItem()], scheduleTasks: [], kurvaSData: [] });
  check('valid=false tanpa jadwal', v.valid === false, `errors=${JSON.stringify(v.errors)}`);
  check('error menyebut jadwal/kurva', v.errors.some((e) => /schedule|jadwal|kurva/i.test(e)), `errors=${JSON.stringify(v.errors)}`);

  const schedDef = getDocumentDefinition('schedule')!;
  const v2 = validateDocument(schedDef, data, { master, rabItems: [rabItem()], scheduleTasks: [], kurvaSData: [] });
  check('dokumen Time Schedule tanpa jadwal juga ditolak', v2.valid === false, `errors=${JSON.stringify(v2.errors)}`);
}

console.log('[D-05] Laporan keuangan tanpa identitas karangan');
{
  const fin = src('../components/finance/FinancialReportsTab.tsx');
  check("tidak ada fallback 'EZRAB CONSTRUCTION MANAGEMENT'", !fin.includes('EZRAB CONSTRUCTION MANAGEMENT'));
  check('memakai resolveHonestCompany', fin.includes('resolveHonestCompany'));
  check("tidak ada revisi karangan 'RAB Rev. 01'", !fin.includes('RAB Rev. 01'));
}

console.log('[D-06] Peringatan Σ bobot Kurva S Estimator');
{
  const view = src('../components/estimator/EstimatorKurvaSView.tsx');
  check('EstimatorKurvaSView memperingatkan Σ bobot ≠ 100%', /belum 100%/.test(view));
  const mobile = src('../components/mobile/MobileKurvaS.tsx');
  check('MobileKurvaS memperingatkan Σ bobot ≠ 100%', /belum 100%/.test(mobile));
  const laporan = src('../components/reports/LaporanView.tsx');
  check('Tab Kurva S Laporan memperingatkan Σ bobot ≠ 100%', /belum 100%/.test(laporan));
}

console.log('[D-07] RKK dapat dihapus');
{
  const rkk = src('../components/project-source/ProjectRkkView.tsx');
  check('ProjectRkkView memanggil repo.remove', rkk.includes('repo.remove'));
}

console.log('[D-08] LaporanMax jumlah kanonis');
{
  const max = src('../components/reports/LaporanMax.tsx');
  check('LaporanMax memakai canonicalItemAmount', max.includes('canonicalItemAmount'));
  check('tidak ada rantai totalPrice basi', !/totalPrice \?\? it\.subtotal/.test(max));
}

console.log('[D-10] Progres Laporan memakai bobot turunan (sama dengan Manajemen)');
{
  const laporanSrc = src('../components/reports/LaporanView.tsx');
  check('computeLaporanSummary menerima derivedScheduleTasks', /computeLaporanSummary\(\s*initialRabItems \?\? \[\],\s*derivedScheduleTasks/.test(laporanSrc));
  // Perilaku: dua tugas kategori, bobot tersimpan 50/50 basi; RAB berubah
  // menjadi 75/25. Progres tugas A=100%, B=0% → turunan 75%, mentah 50%.
  const items = [
    rabItem({ id: 'r1', sectionName: 'Pekerjaan Beton', amount: 75_000_000 }),
    rabItem({ id: 'r2', sectionName: 'Pekerjaan Baja', description: 'Baja', amount: 25_000_000 }),
  ];
  const tasks = [
    task({ id: 'ta', category: 'Pekerjaan Beton', weightPercent: 50, actualProgressPercent: 100, status: 'COMPLETED' }),
    task({ id: 'tb', category: 'Pekerjaan Baja', weightPercent: 50, actualProgressPercent: 0, status: 'PENDING', startWeek: 5, endWeek: 8 }),
  ];
  const derived = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items as any, tasks as any, 12, '2026-09-01', '2026-11-24');
  check('progres turunan = 75% (bobot mengikuti RAB)', computeScheduleProgress(derived.tasks) === 75, `got ${computeScheduleProgress(derived.tasks)}`);
  check('progres mentah = 50% (bobot basi — bukti beda permukaan lama)', computeScheduleProgress(tasks as any) === 50, `got ${computeScheduleProgress(tasks as any)}`);
}

console.log('[D-12] tabel tugas Manajemen memakai tugas turunan engine');
{
  const manajemen = src('../components/management/ManajemenProyekView.tsx');
  check('tabel tahapan me-render derivedTasks.map', manajemen.includes('{derivedTasks.map((task) => ('));
  check('tidak ada projectScheduleTasks.map untuk tabel', !manajemen.includes('{projectScheduleTasks.map((task) => ('));
  check('prop mobile tasks={derivedTasks}', manajemen.includes('tasks={derivedTasks}'));
  check('edit/hapus tetap berbasis id tugas turunan',
    manajemen.includes('openEditTask(task)') && manajemen.includes('deleteScheduleTask(task.id)'));
  // Perilaku: bobot yang ditampilkan tabel (derivedTasks) = bobot basis
  // kurva sesudah harga RAB berubah — Σ bobot tabel = kumulatif akhir.
  const items = [
    rabItem({ id: 'r1', sectionName: 'Pekerjaan Beton', amount: 75_000_000 }),
    rabItem({ id: 'r2', sectionName: 'Pekerjaan Baja', description: 'Baja', amount: 25_000_000 }),
  ];
  const tasks = [
    task({ id: 'ta', category: 'Pekerjaan Beton', weightPercent: 50 }),
    task({ id: 'tb', category: 'Pekerjaan Baja', weightPercent: 50, startWeek: 5, endWeek: 8 }),
  ];
  const derived = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items as any, tasks as any, 12, '2026-09-01', '2026-11-24');
  const tableWeights = derived.tasks.map((t) => t.weightPercent);
  check('bobot tabel sesudah perubahan harga = 75/25 (bukan tersimpan 50/50)',
    tableWeights[0] === 75 && tableWeights[1] === 25, `got ${tableWeights}`);
  check('Σ bobot tabel = kumulatif akhir kurva',
    tableWeights.reduce((s, w) => s + w, 0) === derived.kurvaS[derived.kurvaS.length - 1].cumulativePlannedPercent);
}

console.log('[S-03] kedua pemanggil ExportProjectPackageModal melampirkan scheduleTasks');
{
  const rab = src('../components/rab/RabEstimasiView.tsx');
  check('Rab: objek ekspor bersama exportProjectWithSchedule ada',
    rab.includes('const exportProjectWithSchedule = useMemo'));
  check('Rab: objek bersama melampirkan scheduleTasks turunan',
    /exportProjectWithSchedule[\s\S]*?scheduleTasks: UnifiedProjectEngine\.recalculateScheduleAndKurvaS\(/.test(rab));
  check('Rab: modal menerima exportProjectWithSchedule',
    rab.includes('currentProject={exportProjectWithSchedule}'));
  check('Rab: handleExportExcel memakai objek yang sama',
    rab.includes('exportProjectToExcel(exportProjectWithSchedule'));
  const laporan = src('../components/reports/LaporanView.tsx');
  check('Laporan: modal melampirkan scheduleTasks turunan',
    laporan.includes('scheduleTasks: derivedScheduleTasks'));
}

console.log(`\nHasil: ${passed} lolos, ${failed} gagal`);
if (failed > 0) process.exit(1);
console.log('SEMUA TES SINKRONISASI AREA D LOLOS');
