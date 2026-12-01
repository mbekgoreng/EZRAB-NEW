/**
 * scheduleSync — regresi S-01/S-04 (rekonsiliasi 2026-12-02).
 *
 * planCategorySync adalah rencana sinkronisasi tahapan dari kategori
 * RAB yang dipakai ManajemenProyekView.handleAutoSyncFromRab. Tes ini
 * mengunci:
 * 1. Kunci kategori kanonis (sectionName || category) — fixture
 *    sectionName≠category menghasilkan tugas berkategori sectionName
 *    (auto-sync lama berkunci category menghasilkan tugas 'Umum' yang
 *    tidak pernah cocok dengan derivasi engine).
 * 2. Basis bobot canonicalDirectCost; harga kategori naik → bobot
 *    bergerak (75/25).
 * 3. Idempoten: menerapkan rencana lalu merencanakan lagi → rencana
 *    kosong (klik berulang tidak menumpuk duplikat).
 * 4. Tugas legacy berkunci category lama termigrasi ke kunci kanonis
 *    (progres/rentang pekan dipertahankan).
 * 5. Tugas ter-rename tetap ter-update (tidak diduplikasi).
 * 6. Dua duplikat lama sekategori → satu tugas, Σ bobot 100%.
 * 7. Pola-sync yatim (kategori terhapus) dihapus; tugas manual sejati
 *    tidak disentuh.
 *
 * Jalankan: npx tsx src/test/scheduleSync.test.ts
 */
import { readFileSync } from 'node:fs';
import { planCategorySync, needsCategorySync, canonicalCategoryOf } from '../lib/scheduleSync';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { validateScheduleTask } from '../lib/scheduleHonesty';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; failures.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

const item = (id: string, sectionName: string, amount: number, extra: any = {}) => ({
  id, projectId: 'P1', category: 'Umum', sectionName, volume: 1, unit: 'ls',
  unitPrice: amount, amount, priceStatus: 'PRICE_RESOLVED', ...extra,
} as any);
const task = (id: string, name: string, category: string, w: number, sw = 1, ew = 4, extra: any = {}) => ({
  id, projectId: 'P1', name, category, weightPercent: w,
  startDate: `Minggu ${sw}`, endDate: `Minggu ${ew}`, startWeek: sw, endWeek: ew,
  durationWeeks: ew - sw + 1, actualProgressPercent: 0, status: 'PENDING', ...extra,
} as any);

/** Terapkan rencana seperti Manajemen: remove → update → add (id baru). */
function applyPlan(tasks: any[], plan: ReturnType<typeof planCategorySync>): any[] {
  let next = tasks.filter((t) => !plan.remove.includes(t.id));
  next = next.map((t) => {
    const u = plan.update.find((x) => x.id === t.id);
    return u ? { ...t, ...u.patch } : t;
  });
  plan.add.forEach((a, i) => next.push({ ...a, id: `new-${i}-${a.category}`, projectId: 'P1' }));
  return next;
}

console.log('[S-01] kunci kanonis sectionName≠category');
const items60_40 = [item('i1', 'Pekerjaan Beton', 60_000_000), item('i2', 'Pekerjaan Baja', 40_000_000)];
{
  check('canonicalCategoryOf memakai sectionName', canonicalCategoryOf(items60_40[0]) === 'Pekerjaan Beton');
  const plan = planCategorySync(items60_40, []);
  check('sinkron menghasilkan 2 tugas berkategori sectionName',
    plan.add.length === 2 && plan.add.map((a) => a.category).join('|') === 'Pekerjaan Beton|Pekerjaan Baja',
    `add=${JSON.stringify(plan.add.map((a) => a.category))}`);
  check('bobot sinkron 60/40 dari canonicalDirectCost',
    plan.add[0].weightPercent === 60 && plan.add[1].weightPercent === 40,
    `got ${plan.add.map((a) => a.weightPercent)}`);
  check('tidak ada tugas berkategori legacy Umum', plan.add.every((a) => a.category !== 'Umum'));
}

console.log('[S-01] harga Beton naik → bobot bergerak 75/25');
{
  const synced = applyPlan([], planCategorySync(items60_40, []));
  const items75 = [item('i1', 'Pekerjaan Beton', 75_000_000), item('i2', 'Pekerjaan Baja', 25_000_000)];
  const out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items75, synced, 12);
  check('derivasi engine: bobot 75/25 sesudah harga berubah',
    out.tasks[0].weightPercent === 75 && out.tasks[1].weightPercent === 25,
    `got ${out.tasks.map((t) => t.weightPercent)}`);
  check('kurva berakhir 100', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100);
}

console.log('[S-04] idempoten: rencana kedua kosong');
{
  const synced = applyPlan([], planCategorySync(items60_40, []));
  const plan2 = planCategorySync(items60_40, synced);
  check('panggilan kedua add=[]', plan2.add.length === 0, `add=${plan2.add.length}`);
  check('panggilan kedua update=[] & remove=[] (rencana kosong penuh)',
    plan2.update.length === 0 && plan2.remove.length === 0,
    `update=${plan2.update.length} remove=${plan2.remove.length}`);
  check('needsCategorySync false sesudah sinkron', needsCategorySync(items60_40, synced) === false);
  check('needsCategorySync true saat tugas kosong', needsCategorySync(items60_40, []) === true);
}

console.log('[S-01] migrasi tugas legacy berkunci category lama');
{
  const legacy = [task('tL', 'Umum', 'Umum', 100, 2, 6, { actualProgressPercent: 40, status: 'ON_TRACK' })];
  check('needsCategorySync true untuk tugas legacy', needsCategorySync(items60_40, legacy) === true);
  const plan = planCategorySync(items60_40, legacy);
  const migrated = applyPlan(legacy, plan);
  const beton = migrated.find((t) => t.id === 'tL');
  check('tugas legacy termigrasi ke kategori kanonis pertama',
    beton?.category === 'Pekerjaan Beton' && beton?.name === 'Pekerjaan Beton',
    `got ${beton?.category}/${beton?.name}`);
  check('migrasi mempertahankan progres & rentang pekan',
    beton?.actualProgressPercent === 40 && beton?.startWeek === 2 && beton?.endWeek === 6,
    `progress=${beton?.actualProgressPercent} weeks=${beton?.startWeek}-${beton?.endWeek}`);
  check('kategori kedua dibuat baru', migrated.some((t) => t.category === 'Pekerjaan Baja'));
  const sumW = migrated.reduce((s, t) => s + t.weightPercent, 0);
  check('Σ bobot tersimpan sesudah migrasi = 100', sumW === 100, `Σ=${sumW}`);
}

console.log('[S-04] tugas ter-rename tetap ter-update');
{
  const renamed = [
    task('t1', 'Pengecoran Beton (revisi nama)', 'Pekerjaan Beton', 10, 1, 4),
    task('t2', 'Pekerjaan Baja', 'Pekerjaan Baja', 90, 5, 8),
  ];
  const plan = planCategorySync(items60_40, renamed);
  check('tidak ada add duplikat untuk kategori ter-rename', plan.add.length === 0, `add=${plan.add.length}`);
  const after = applyPlan(renamed, plan);
  const t1 = after.find((t) => t.id === 't1');
  check('bobot tugas ter-rename disegarkan ke 60', t1?.weightPercent === 60, `got ${t1?.weightPercent}`);
  check('nama hasil rename dipertahankan', t1?.name === 'Pengecoran Beton (revisi nama)', `got ${t1?.name}`);
}

console.log('[S-04] dua duplikat lama → satu tugas per kategori, Σ=100%');
{
  const dupes = [
    task('t1', 'Pekerjaan Beton', 'Pekerjaan Beton', 60, 1, 4),
    task('t2', 'Pekerjaan Beton', 'Pekerjaan Beton', 60, 1, 4),
    task('t3', 'Pekerjaan Baja', 'Pekerjaan Baja', 40, 5, 8),
  ];
  const plan = planCategorySync(items60_40, dupes);
  check('duplikat kedua masuk remove', plan.remove.includes('t2'), `remove=${plan.remove}`);
  const after = applyPlan(dupes, plan);
  check('tersisa satu tugas per kategori',
    after.filter((t) => t.category === 'Pekerjaan Beton').length === 1 && after.length === 2,
    `tasks=${after.map((t) => t.id)}`);
  const out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items60_40, after, 12);
  const sumDerived = out.tasks.reduce((s, t) => s + t.weightPercent, 0);
  check('Σ bobot turunan = 100', sumDerived === 100, `Σ=${sumDerived}`);
}

console.log('[S-04] pola-sync yatim dihapus, manual sejati utuh');
{
  const withOrphan = [
    task('t1', 'Pekerjaan Beton', 'Pekerjaan Beton', 60, 1, 4),
    task('t2', 'Pekerjaan Baja', 'Pekerjaan Baja', 40, 5, 8),
    task('tX', 'Pekerjaan Lama', 'Pekerjaan Lama', 30, 1, 2),
    task('tM', 'Mobilisasi', 'Persiapan', 10, 1, 2),
  ];
  const plan = planCategorySync(items60_40, withOrphan);
  check('pola-sync yatim masuk remove', plan.remove.includes('tX'), `remove=${plan.remove}`);
  check('tugas manual tidak disentuh rencana',
    !plan.remove.includes('tM') && !plan.update.some((u) => u.id === 'tM'));
}

console.log('[S-01] source-guard: kunci auto-sync = kunci engine');
{
  const sync = src('../lib/scheduleSync.ts');
  const engine = src('../engine/unifiedProjectEngine.ts');
  const manajemen = src('../components/management/ManajemenProyekView.tsx');
  check('scheduleSync berkunci sectionName || category || fallback persiapan',
    sync.includes("item.sectionName || item.category || SYNC_FALLBACK_CATEGORY")
    && sync.includes("'Pekerjaan Persiapan & Umum'"));
  check('engine berkunci sectionName || category || Pekerjaan Persiapan & Umum',
    engine.includes("(itm as any).sectionName || itm.category || 'Pekerjaan Persiapan & Umum'"));
  check('Manajemen memakai planCategorySync (bukan kunci category lama)',
    manajemen.includes('planCategorySync(projectRabItems')
    && !manajemen.includes("itm.category || 'Pekerjaan Utama'"));
  check('Manajemen basis sinkron canonicalDirectCost',
    manajemen.includes('canonicalDirectCost(projectRabItems'));
  check('tombol sinkron memakai needsCategorySync',
    manajemen.includes('needsCategorySync(projectRabItems') && manajemen.includes('{showSyncFromRab && ('));
}

console.log('[Validator konteks] kategori kecil 0,00% tidak menghentikan sinkron');
{
  // Kategori Kecil: Rp4.000 dari Rp100jt = 0,004% → membulat 0,00%.
  // Validator konteks menolak bobot ≤ 0 (melempar) — rencana tidak
  // boleh menerbitkan add/update untuk kategori itu, dan kategori
  // lain tetap tersinkron tanpa lemparan.
  const itemsTiny = [
    item('i1', 'Pekerjaan Beton', 60_000_000),
    item('iTiny', 'Kategori Kecil', 4_000),
    item('i2', 'Pekerjaan Baja', 39_996_000),
  ];
  const plan = planCategorySync(itemsTiny, []);
  check('kategori 0,00% tidak dibuatkan tugas',
    !plan.add.some((a) => a.category === 'Kategori Kecil'),
    `add=${plan.add.map((a) => a.category)}`);
  check('kategori lain tetap dibuat (Beton & Baja)',
    plan.add.map((a) => a.category).join('|') === 'Pekerjaan Beton|Pekerjaan Baja',
    `add=${plan.add.map((a) => a.category)}`);
  check('tidak ada operasi berbobot ≤ 0 dalam rencana',
    plan.add.every((a) => (a.weightPercent || 0) > 0)
    && plan.update.every((u) => u.patch.weightPercent === undefined || u.patch.weightPercent > 0));

  // Terapkan rencana lewat validator konteks ASLI (meniru
  // addScheduleTask/updateScheduleTask ProjectContext): tidak boleh
  // melempar.
  let threw: string | null = null;
  let applied: any[] = [];
  try {
    plan.add.forEach((a, i) => {
      applied.push(validateScheduleTask({ ...a, id: `v-${i}`, projectId: 'P1' } as any, itemsTiny as any));
    });
  } catch (err) {
    threw = err instanceof Error ? err.message : String(err);
  }
  check('menerapkan rencana lewat validateScheduleTask tidak melempar', threw === null, `threw=${threw}`);
  check('needsCategorySync konvergen (kategori kecil tidak memicu tombol selamanya)',
    needsCategorySync(itemsTiny, applied) === false);

  // Tugas existing untuk kategori kecil: update tidak menulis bobot 0.
  const withTinyTask = [
    ...applied,
    task('tTiny', 'Kategori Kecil', 'Kategori Kecil', 5, 1, 2),
  ];
  const plan2 = planCategorySync(itemsTiny, withTinyTask);
  check('update kategori kecil tidak menulis weightPercent ≤ 0',
    plan2.update.every((u) => u.patch.weightPercent === undefined || u.patch.weightPercent > 0),
    `update=${JSON.stringify(plan2.update)}`);
  let threw2: string | null = null;
  try {
    plan2.update.forEach((u) => {
      const existing = withTinyTask.find((t) => t.id === u.id);
      validateScheduleTask({ ...existing, ...u.patch } as any, itemsTiny as any);
    });
  } catch (err) {
    threw2 = err instanceof Error ? err.message : String(err);
  }
  check('update rencana lolos validateScheduleTask', threw2 === null, `threw=${threw2}`);

  // Kategori tanpa nilai berharga (UNRESOLVED): tidak ada update bobot 0.
  const itemsUnpriced = [
    item('i1', 'Pekerjaan Beton', 100_000_000),
    item('iU', 'Kategori Belum Harga', 0, { unitPrice: 0, priceStatus: 'PRICE_UNRESOLVED' }),
  ];
  const unpricedTasks = [
    task('t1', 'Pekerjaan Beton', 'Pekerjaan Beton', 100, 1, 4),
    task('tU', 'Kategori Belum Harga', 'Kategori Belum Harga', 10, 5, 6),
  ];
  const plan3 = planCategorySync(itemsUnpriced, unpricedTasks);
  check('kategori UNRESOLVED: tidak ada update weightPercent 0',
    plan3.update.every((u) => u.patch.weightPercent === undefined || u.patch.weightPercent > 0),
    `update=${JSON.stringify(plan3.update)}`);
}

console.log(`\n${passed} lolos, ${failed} gagal`);
if (failed > 0) { console.log('Kegagalan:', failures.join('; ')); process.exit(1); }
