/**
 * Validasi konteks jadwal (rekonsiliasi 2026-12-02) — gerbang lapis
 * konteks di bawah validasi form view.
 *
 * Temuan: addScheduleTask/updateScheduleTask menerima apa pun tanpa
 * validasi (update bahkan bisa menimpa id/projectId), sehingga
 * pemanggil non-form (auto-sync, impor) dapat menyimpan tugas
 * mustahil: bobot 0/>100, progres di luar 0–100, pekan terbalik,
 * status asing, tautan RAB yatim, durationWeeks basi.
 *
 * Yang dikunci suite ini:
 *  1. validateScheduleTask menolak setiap aturan yang dilanggar dan
 *     menerima batas sah; durationWeeks selalu dihitung ulang.
 *  2. ProjectContext benar-benar memanggil validator di add/update,
 *     membuang id/projectId dari updates, dan melempar untuk id asing.
 *  3. filterOrphanScheduleTasks + purgeProgressHistoryForTasks
 *     membersihkan tugas yatim beserta riwayatnya tanpa menyentuh
 *     proyek lain.
 *
 * Jalankan: npx --yes tsx src/test/jadwalValidasiKonteks.test.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  filterOrphanScheduleTasks,
  validateScheduleTask,
} from '../lib/scheduleHonesty';
import {
  loadProgressHistory,
  purgeProgressHistoryForTasks,
  recordProgressSnapshot,
  clearProgressHistory,
} from '../lib/progressHistory';
import type { ScheduleTask } from '../types';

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

// localStorage stub (Node tidak punya)
class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
(globalThis as any).localStorage = new MemStorage();

const RAB = [{ id: 'A' }, { id: 'B' }];
const valid = (over: Partial<ScheduleTask> = {}): ScheduleTask => ({
  id: 'task-1',
  projectId: 'P1',
  rabItemId: 'A',
  name: 'Galian tanah',
  category: 'Pekerjaan Struktur',
  weightPercent: 25,
  startDate: 'Minggu 2',
  endDate: 'Minggu 4',
  startWeek: 2,
  endWeek: 4,
  durationWeeks: 3,
  actualProgressPercent: 40,
  status: 'ON_TRACK',
  ...over,
});

function rejects(over: Partial<ScheduleTask>, msg: string) {
  let threw = false;
  try {
    validateScheduleTask(valid(over), RAB);
  } catch {
    threw = true;
  }
  assert(threw, msg);
}
function accepts(over: Partial<ScheduleTask>, msg: string): ScheduleTask | null {
  try {
    const out = validateScheduleTask(valid(over), RAB);
    assert(true, msg);
    return out;
  } catch (e: any) {
    assert(false, `${msg} — melempar: ${e?.message}`);
    return null;
  }
}

// --- terima: bentuk sah + normalisasi ---------------------------------------
{
  const out = accepts({}, 'tugas sah diterima');
  assert(out?.durationWeeks === 3, `durationWeeks 2..4 = 3, dapat ${out?.durationWeeks}`);
  const wrong = accepts({ durationWeeks: 99 }, 'durationWeeks kiriman salah tetap diterima (dihitung ulang)');
  assert(wrong?.durationWeeks === 3, `durationWeeks 99 dihitung ulang ke 3, dapat ${wrong?.durationWeeks}`);
  const trimmed = accepts({ name: '  Galian tanah  ', category: '  Struktur ' }, 'nama/kategori ber-spasi diterima');
  assert(trimmed?.name === 'Galian tanah' && trimmed?.category === 'Struktur', 'nama/kategori dinormalisasi trim');
  const unlinked = accepts({ rabItemId: '' as any }, 'rabItemId string kosong = tanpa tautan');
  assert(unlinked?.rabItemId === undefined, 'rabItemId kosong dinormalisasi undefined');
  accepts({ rabItemId: undefined }, 'tanpa rabItemId diterima');
  accepts({ weightPercent: 100 }, 'bobot 100 diterima (batas atas)');
  accepts({ weightPercent: 0.01 }, 'bobot 0,01 diterima');
  accepts({ actualProgressPercent: 0 }, 'progres 0 diterima');
  accepts({ actualProgressPercent: 100 }, 'progres 100 diterima');
  accepts({ startWeek: 1, endWeek: 1 }, 'pekan tunggal 1..1 diterima');
  for (const status of ['PENDING', 'ON_TRACK', 'DELAYED', 'COMPLETED'] as const) {
    accepts({ status }, `status ${status} diterima`);
  }
}

// --- tolak: setiap aturan ----------------------------------------------------
{
  rejects({ name: '' }, 'nama kosong ditolak');
  rejects({ name: '   ' }, 'nama hanya spasi ditolak');
  rejects({ category: '' }, 'kategori kosong ditolak');
  rejects({ category: '  ' }, 'kategori hanya spasi ditolak');
  rejects({ weightPercent: 0 }, 'bobot 0 ditolak');
  rejects({ weightPercent: -5 }, 'bobot negatif ditolak');
  rejects({ weightPercent: 100.01 }, 'bobot >100 ditolak');
  rejects({ weightPercent: NaN }, 'bobot NaN ditolak');
  rejects({ weightPercent: Infinity }, 'bobot Infinity ditolak');
  rejects({ actualProgressPercent: -1 }, 'progres -1 ditolak (bukan diklamp)');
  rejects({ actualProgressPercent: 101 }, 'progres 101 ditolak (bukan diklamp)');
  rejects({ actualProgressPercent: NaN }, 'progres NaN ditolak');
  rejects({ startWeek: 0 }, 'pekan mulai 0 ditolak');
  rejects({ startWeek: -2 }, 'pekan mulai negatif ditolak');
  rejects({ startWeek: 1.5 }, 'pekan mulai pecahan ditolak');
  rejects({ startWeek: NaN }, 'pekan mulai NaN ditolak');
  rejects({ startWeek: 4, endWeek: 2 }, 'pekan terbalik ditolak');
  rejects({ endWeek: 2.5 }, 'pekan selesai pecahan ditolak');
  rejects({ status: 'in_progress' as any }, 'status asing ditolak');
  rejects({ status: '' as any }, 'status kosong ditolak');
  rejects({ rabItemId: 'TIDAK-ADA' }, 'rabItemId tak dikenal ditolak');
  rejects({ rabItemId: 42 as any }, 'rabItemId non-string ditolak');
  // Pesan error harus berpesan (bukan kosong) agar view dapat menampilkannya.
  let message = '';
  try {
    validateScheduleTask(valid({ weightPercent: 0 }), RAB);
  } catch (e: any) {
    message = String(e?.message ?? '');
  }
  assert(message.length > 0, 'penolakan membawa pesan error');
}

// --- filterOrphanScheduleTasks ----------------------------------------------
{
  const tasks: ScheduleTask[] = [
    valid({ id: 'T1', rabItemId: 'A' }),
    valid({ id: 'T2', rabItemId: 'B' }),
    valid({ id: 'T3', rabItemId: undefined }),
    valid({ id: 'T4', projectId: 'P2', rabItemId: 'B' }),
  ];
  const { tasks: kept, removedIds } = filterOrphanScheduleTasks(tasks, 'P1', new Set(['A']));
  assert(removedIds.length === 1 && removedIds[0] === 'T2', `hanya T2 yatim terbuang, dapat ${removedIds.join(',')}`);
  assert(kept.map((t) => t.id).join(',') === 'T1,T3,T4', 'tugas tertaut sah + tanpa tautan + proyek lain utuh');
  const none = filterOrphanScheduleTasks(tasks, 'P1', new Set(['A', 'B']));
  assert(none.removedIds.length === 0 && none.tasks.length === 4, 'semua item masih ada → tidak ada yang terbuang');
}

// --- purgeProgressHistoryForTasks -------------------------------------------
{
  clearProgressHistory('P1');
  clearProgressHistory('P2');
  recordProgressSnapshot('P1', [valid({ id: 'T1' }), valid({ id: 'T2' })], 1);
  recordProgressSnapshot('P2', [valid({ id: 'T1', projectId: 'P2' })], 1);
  const removed = purgeProgressHistoryForTasks('P1', ['T2']);
  assert(removed === 1, `satu entri riwayat T2 terbuang, dapat ${removed}`);
  const p1 = loadProgressHistory('P1');
  assert(p1.length === 1 && p1[0].taskId === 'T1', 'riwayat T1 proyek sama utuh');
  assert(loadProgressHistory('P2').length === 1, 'riwayat proyek lain (taskId sama) utuh');
  assert(purgeProgressHistoryForTasks('P1', []) === 0, 'daftar kosong → 0 terbuang');
  assert(purgeProgressHistoryForTasks('P1', ['TIDAK-ADA']) === 0, 'tugas asing → 0 terbuang');
}

// --- pin sumber ProjectContext ------------------------------------------------
{
  const ctx = readSrc('context/ProjectContext.tsx');
  const addIdx = ctx.indexOf('const addScheduleTask');
  const updIdx = ctx.indexOf('const updateScheduleTask');
  const delIdx = ctx.indexOf('const deleteScheduleTask');
  assert(addIdx >= 0 && updIdx > addIdx && delIdx > updIdx, 'ketiga handler jadwal ditemukan');
  const addBody = ctx.slice(addIdx, updIdx);
  const updBody = ctx.slice(updIdx, delIdx);
  assert(addBody.includes('validateScheduleTask('), 'addScheduleTask memanggil validateScheduleTask');
  assert(updBody.includes('validateScheduleTask('), 'updateScheduleTask memanggil validateScheduleTask');
  assert(
    /id:\s*_ignoredId/.test(updBody) && /projectId:\s*_ignoredProjectId/.test(updBody),
    'updateScheduleTask membuang id/projectId dari updates'
  );
  assert(updBody.includes("throw new Error('Tugas jadwal tidak ditemukan.')"), 'update id tak dikenal melempar Error');
  assert(
    addBody.includes('recalculateProjectSummary(currentProjectId, allRabItems, next)'),
    'addScheduleTask menurunkan ulang progres dari tugas berikutnya'
  );
  assert(
    updBody.includes('recalculateProjectSummary(existing.projectId, allRabItems, next)'),
    'updateScheduleTask menurunkan ulang progres dari tugas berikutnya'
  );
  const delBody = ctx.slice(delIdx, delIdx + 1200);
  assert(
    delBody.includes('recalculateProjectSummary(removed.projectId, allRabItems, next)'),
    'deleteScheduleTask menurunkan ulang progres dari tugas berikutnya'
  );
  assert(delBody.includes('purgeProgressHistoryForTasks('), 'deleteScheduleTask membersihkan riwayat tugas terhapus');
}

console.log(`\njadwalValidasiKonteks: ${passed} lulus, ${failed} gagal`);
if (failed > 0) {
  console.error('Kegagalan:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
