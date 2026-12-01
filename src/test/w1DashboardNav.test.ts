/**
 * W1 (audit 2026-12-01, Gelombang 1 Beranda/Dashboard & Navigasi):
 * regresi untuk helper bersama projectListMetrics —
 * 1) klasifikasi status saling eksklusif (arsip menang; jumlah tab = total),
 * 2) nilai RAB kanonis dari item nyata (bukan cache totalRab basi),
 * 3) patch ubah-status menyinkronkan isArchived/archivedAt (round-trip
 *    serialisasi = perilaku sesudah reload),
 * 4) progres tampil jujur (null -> '—', bukan 0% karangan),
 * 5) statistik berubah mengikuti data (probe tambah proyek).
 *
 * Harness: skrip asersi tsx polos (tanpa vitest), dari root repo:
 *   npx --yes tsx src/test/w1DashboardNav.test.ts
 */
import {
  buildCanonicalRabValues,
  canonicalRabValue,
  countProjectsByStatus,
  deriveEditStatusPatch,
  getProjectStatusKey,
  projectProgressDisplay,
} from '../components/projects/projectListMetrics';
import { computeProjectInfoTotal } from '../services/projectInfoTotal';
import type { Project, RabItem } from '../types';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) {
    passed += 1;
    console.log(`  ok - ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL - ${name} ${detail}`);
  }
};

const mkProject = (over: Partial<Project>): Project =>
  ({
    id: 'PRJ-W1-1',
    name: 'Proyek W1',
    status: 'draft',
    totalRab: 0,
    itemsCount: 0,
    sections: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  }) as Project;

const mkItem = (over: Partial<RabItem>): RabItem =>
  ({
    id: 'item-1',
    projectId: 'PRJ-W1-1',
    volume: 2,
    unitPrice: 500_000,
    amount: 1_000_000,
    priceStatus: 'OFFICIAL_AHSP',
    ...over,
  }) as RabItem;

console.log('[W1] klasifikasi status saling eksklusif');
{
  const projects = [
    mkProject({ id: 'a', status: 'draft' }),
    mkProject({ id: 'b', status: 'in_progress' }),
    mkProject({ id: 'c', status: 'completed' }),
    // selesai + terarsip: dulu terhitung di Selesai DAN Arsip.
    mkProject({ id: 'd', status: 'completed', isArchived: true }),
    mkProject({ id: 'e', status: 'archived', isArchived: true }),
    // berjalan + terarsip (sisa bug edit lama): harus Arsip saja.
    mkProject({ id: 'f', status: 'in_progress', isArchived: true }),
    mkProject({ id: 'g', status: 'approved' }),
    mkProject({ id: 'h', status: undefined as never }),
  ];
  const counts = countProjectsByStatus(projects);
  check('total = 8', counts.total === 8, JSON.stringify(counts));
  check('draft = 2 (draft + tanpa status)', counts.draft === 2, JSON.stringify(counts));
  check('berjalan = 1', counts.berjalan === 1, JSON.stringify(counts));
  check('selesai = 2 (completed + approved, tanpa yang terarsip)', counts.selesai === 2, JSON.stringify(counts));
  check('arsip = 3 (arsip menang)', counts.arsip === 3, JSON.stringify(counts));
  check(
    'jumlah tab = total (tidak ada hitung dobel)',
    counts.draft + counts.berjalan + counts.selesai + counts.arsip === counts.total,
  );
  check('statusKey selesai+isArchived = arsip', getProjectStatusKey(projects[3]) === 'arsip');
  check('statusKey berjalan+isArchived = arsip', getProjectStatusKey(projects[5]) === 'arsip');

  // Probe statistik berubah mengikuti data.
  const after = countProjectsByStatus([...projects, mkProject({ id: 'i', status: 'in_progress' })]);
  check('tambah 1 proyek berjalan -> berjalan 2, total 9', after.berjalan === 2 && after.total === 9);
}

console.log('[W1] nilai RAB kanonis dari item nyata, bukan cache');
{
  // Cache totalRab sengaja basi/salah (999) — nilai tampil wajib dari item.
  const project = mkProject({
    id: 'PRJ-W1-1',
    status: 'in_progress',
    totalRab: 999,
    overheadPercent: 0,
    profitPercent: 0,
    ppnPercent: 0,
  } as Partial<Project>);
  const empty = mkProject({ id: 'PRJ-W1-2', status: 'draft', totalRab: 777_000_000 });
  const items = [
    mkItem({ id: 'i1', amount: 1_000_000 }),
    mkItem({ id: 'i2', volume: 3, unitPrice: 200_000, amount: 600_000 }),
    mkItem({ id: 'i3', projectId: 'PRJ-LAIN', amount: 5_000_000 }),
  ];
  const values = buildCanonicalRabValues([project, empty], items);
  const expected = computeProjectInfoTotal(
    items.filter((i) => i.projectId === 'PRJ-W1-1'),
    project as never,
  )?.total;
  check('nilai kanonis = mesin kanonis (Rp1.600.000 tanpa O&P/pajak)', canonicalRabValue(values, project) === 1_600_000 && expected === 1_600_000, `got ${canonicalRabValue(values, project)} expected ${expected}`);
  check('cache totalRab 999 tidak dipakai', canonicalRabValue(values, project) !== 999);
  check('proyek tanpa item -> null (bukan Rp777jt cache, bukan Rp0)', canonicalRabValue(values, empty) === null);
  check('item proyek lain tidak bocor', canonicalRabValue(values, project) === 1_600_000);
}

console.log('[W1] patch ubah-status menyinkronkan arsip (round-trip reload)');
{
  const now = '2026-12-01T10:00:00.000Z';
  const archived = mkProject({ status: 'archived', isArchived: true, archivedAt: '2026-11-01T00:00:00.000Z' });

  // Batal arsip lewat modal: archived -> in_progress.
  const unarchived: Project = { ...archived, ...deriveEditStatusPatch('in_progress', now) };
  check('batal arsip: isArchived=false', unarchived.isArchived === false);
  check('batal arsip: archivedAt dibersihkan', unarchived.archivedAt === undefined);
  check('batal arsip: klasifikasi berjalan (bukan arsip lagi)', getProjectStatusKey(unarchived) === 'berjalan');

  // Round-trip serialisasi (simulasi simpan -> reload dari storage).
  const reloaded = JSON.parse(JSON.stringify(unarchived)) as Project;
  check('sesudah reload tetap berjalan', getProjectStatusKey(reloaded) === 'berjalan' && reloaded.isArchived === false);

  // Arsip lewat modal: completed -> archived.
  const done = mkProject({ status: 'completed', isArchived: false });
  const toArchive: Project = { ...done, ...deriveEditStatusPatch('archived', now) };
  check('arsip via modal: isArchived=true + archivedAt terisi', toArchive.isArchived === true && toArchive.archivedAt === now);
  check('arsip via modal: klasifikasi arsip', getProjectStatusKey(toArchive) === 'arsip');
  const counts = countProjectsByStatus([toArchive]);
  check('arsip via modal tidak ikut terhitung selesai', counts.arsip === 1 && counts.selesai === 0);
}

console.log('[W1] progres tampil jujur');
{
  check('progres tersimpan 40 -> 40', projectProgressDisplay(mkProject({ status: 'in_progress', progress: 40 })) === 40);
  check('berjalan tanpa progres -> null (—), bukan 0%', projectProgressDisplay(mkProject({ status: 'in_progress' })) === null);
  check('selesai tanpa progres -> 100 (turunan status)', projectProgressDisplay(mkProject({ status: 'completed' })) === 100);
  check('progres >100 dijepit 100', projectProgressDisplay(mkProject({ status: 'in_progress', progress: 140 })) === 100);
  check('progres negatif dijepit 0', projectProgressDisplay(mkProject({ status: 'in_progress', progress: -5 })) === 0);
  check('arsip tanpa progres -> null', projectProgressDisplay(mkProject({ status: 'archived', isArchived: true })) === null);
}

console.log(`\nw1DashboardNav: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
