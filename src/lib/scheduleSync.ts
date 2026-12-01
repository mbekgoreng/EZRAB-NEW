/**
 * scheduleSync — perencanaan sinkronisasi tahapan jadwal dari kategori RAB
 * (S-01/S-04, rekonsiliasi 2026-12-02).
 *
 * Fungsi MURNI: `planCategorySync(items, tasks)` menghitung rencana
 * {add, update, remove} tanpa menyentuh state; pemanggil (Manajemen)
 * menerapkan rencana lewat addScheduleTask/updateScheduleTask/
 * deleteScheduleTask. Klik berulang IDEMPOTEN: rencana kedua atas hasil
 * rencana pertama kosong (update no-op tidak diterbitkan).
 *
 * Kunci kategori KANONIS — sama persis dengan engine kurva
 * (UnifiedProjectEngine.recalculateScheduleAndKurvaS) dan Rekapitulasi:
 * `sectionName || category || 'Pekerjaan Persiapan & Umum'`. Auto-sync
 * lama memakai `category || 'Pekerjaan Utama'` sehingga tugas hasil
 * sinkron tidak pernah cocok dengan kunci derivasi engine untuk item
 * ber-sectionName ≠ category (bobot membeku di nilai sinkron pertama).
 *
 * Pencocokan tugas existing menerima kunci kanonis ATAU kunci legacy
 * (category mentah item-item dalam grup kanonis itu), sehingga tugas
 * hasil sinkron versi lama termigrasi: update menulis
 * `category: cat` dan — khusus tugas pola-sync (name === category lama) —
 * `name: cat`. Tugas yang sudah di-rename pengguna (name ≠ category)
 * tetap ter-update bobotnya tanpa namanya ditimpa. Rentang pekan
 * (startWeek/endWeek) tugas existing TIDAK pernah diubah sinkronisasi.
 *
 * Dedup: >1 tugas cocok satu kategori → yang pertama di-update, sisanya
 * dihapus. Tugas pola-sync yang kategorinya tidak dikenal RAB sama sekali
 * (kategori terhapus) ikut dihapus agar sinkronisasi konvergen; tugas
 * manual sejati (name ≠ category) tidak pernah disentuh.
 *
 * Kategori berbobot hasil pembulatan ≤ 0 (kategori sangat kecil terhadap
 * biaya langsung, atau tanpa nilai berharga) dilewati eksplisit: rencana
 * tidak pernah menerbitkan add/update berbobot 0 karena validator
 * konteks (validateScheduleTask) menolaknya dengan melempar Error.
 */
import type { RabItem, ScheduleTask } from '../types';
import { canonicalItemAmount, canonicalDirectCost } from '../engine/projectCostConfig';

/** Fallback kategori kanonis — identik dengan engine kurva. */
export const SYNC_FALLBACK_CATEGORY = 'Pekerjaan Persiapan & Umum';

/** Kunci kategori kanonis satu item (sectionName menang atas category). */
export function canonicalCategoryOf(item: Pick<RabItem, 'category'> & { sectionName?: string | null }): string {
  return item.sectionName || item.category || SYNC_FALLBACK_CATEGORY;
}

/** Tugas pola hasil auto-sync: tanpa tautan item dan namanya = kategorinya. */
export function isSyncPatternTask(task: Pick<ScheduleTask, 'name' | 'category' | 'rabItemId'>): boolean {
  return !task.rabItemId && !!task.category && task.name === task.category;
}

export interface CategorySyncPlan {
  /** Tugas kategori baru yang harus dibuat (tanpa id/projectId). */
  add: Array<Omit<ScheduleTask, 'id' | 'projectId'>>;
  /** Pembaruan tugas existing: hanya kategori (+nama pola-sync) & bobot. */
  update: Array<{ id: string; patch: Partial<ScheduleTask> }>;
  /** Id tugas yang harus dihapus (duplikat sekategori / pola-sync yatim). */
  remove: string[];
}

const round2 = (v: number): number => Number(v.toFixed(2));

export function planCategorySync(
  items: readonly RabItem[],
  tasks: readonly ScheduleTask[]
): CategorySyncPlan {
  const plan: CategorySyncPlan = { add: [], update: [], remove: [] };
  if (items.length === 0) return plan;

  const directCost = canonicalDirectCost(items as RabItem[]);

  // Grup kanonis: total per kategori + kunci legacy (category mentah
  // item-item grup itu) untuk mencocokkan tugas sinkron versi lama.
  const groups = new Map<string, { amount: number; legacyKeys: Set<string> }>();
  items.forEach((itm) => {
    const cat = canonicalCategoryOf(itm as any);
    let g = groups.get(cat);
    if (!g) {
      g = { amount: 0, legacyKeys: new Set<string>([cat]) };
      groups.set(cat, g);
    }
    g.amount += canonicalItemAmount(itm as any);
    if (itm.category) g.legacyKeys.add(itm.category);
  });

  const claimed = new Set<string>();
  let pricedIdx = 0;

  for (const [cat, g] of groups.entries()) {
    // Kandidat: tugas tanpa tautan item yang kategorinya kunci kanonis
    // atau legacy grup ini (tanpa syarat name === cat — tugas ter-rename
    // tetap ter-update; pola-sync cukup per kategori).
    const matches = tasks.filter(
      (t) => !t.rabItemId && !!t.category && g.legacyKeys.has(t.category) && !claimed.has(t.id)
    );
    matches.forEach((t) => claimed.add(t.id));

    if (!(g.amount > 0) || !(directCost > 0)) {
      // Kategori dikenal tetapi tanpa nilai berharga: jangan buat tugas
      // berbobot karangan. Tugas pola-sync existing TIDAK ditulis
      // weightPercent 0 — validator konteks (validateScheduleTask)
      // menolak bobot ≤ 0 dan updateScheduleTask melempar; bobot
      // tampilannya toh diturunkan engine menjadi 0. Migrasi kunci
      // legacy tetap dilakukan bila bobot tersimpan sah (> 0);
      // duplikat pola-sync dibersihkan.
      matches.forEach((t, i) => {
        if (i === 0) {
          if (isSyncPatternTask(t) && t.category !== cat && (t.weightPercent || 0) > 0) {
            plan.update.push({ id: t.id, patch: { category: cat, name: cat } });
          }
        } else if (isSyncPatternTask(t)) {
          plan.remove.push(t.id);
        }
      });
      continue;
    }

    const weight = round2((g.amount / directCost) * 100);
    if (!(weight > 0)) {
      // Kategori sangat kecil (< 0,005% biaya langsung) membulat ke
      // 0,00%: dilewati eksplisit — add/update berbobot 0 ditolak
      // validator konteks (melempar) dan akan menghentikan kategori
      // berikutnya. Tugas existing kategori ini dibiarkan (sudah
      // ter-claim di atas); engine menurunkan bobot tampilannya 0,00%.
      continue;
    }
    const startWeek = Math.min(pricedIdx * 2 + 1, 10);
    const endWeek = Math.min(startWeek + 3, 12);
    pricedIdx += 1;

    if (matches.length === 0) {
      plan.add.push({
        name: cat,
        category: cat,
        weightPercent: weight,
        startDate: `Minggu ${startWeek}`,
        endDate: `Minggu ${endWeek}`,
        startWeek,
        endWeek,
        durationWeeks: endWeek - startWeek + 1,
        actualProgressPercent: 0,
        status: 'PENDING',
      } as Omit<ScheduleTask, 'id' | 'projectId'>);
      continue;
    }

    const [first, ...rest] = matches;
    const patch: Partial<ScheduleTask> = { category: cat, weightPercent: weight };
    // Migrasi pola-sync lama: nama mengikuti kategori kanonis baru.
    // Tugas ter-rename (name ≠ category) mempertahankan namanya.
    if (isSyncPatternTask(first)) patch.name = cat;
    const isNoop =
      first.category === cat &&
      round2(first.weightPercent || 0) === weight &&
      (patch.name === undefined || first.name === patch.name);
    if (!isNoop) plan.update.push({ id: first.id, patch });
    // Duplikat sekategori: pola-sync dihapus; tugas manual sejati yang
    // kebetulan sekategori tidak disentuh (bukan hasil sinkronisasi).
    rest.forEach((t) => {
      if (isSyncPatternTask(t)) plan.remove.push(t.id);
    });
  }

  // Pola-sync yatim: kategori tidak dikenal grup RAB mana pun (kategori
  // terhapus dari RAB) — hapus agar Σ bobot tidak menggantung; engine
  // memberi bobot 0 pada tugas seperti ini (cabang yatim S-02).
  tasks.forEach((t) => {
    if (!claimed.has(t.id) && isSyncPatternTask(t)) {
      plan.remove.push(t.id);
    }
  });

  return plan;
}

/**
 * Apakah sinkronisasi kategori masih punya pekerjaan (tombol
 * "Sinkronkan dari RAB" ditampilkan): belum ada tugas sama sekali, ada
 * kategori kanonis RAB tanpa tugas, ada duplikat/yatim pola-sync, atau
 * ada tugas legacy yang harus termigrasi ke kunci kanonis. Rencana
 * kosong = sudah sinkron.
 */
export function needsCategorySync(
  items: readonly RabItem[],
  tasks: readonly ScheduleTask[]
): boolean {
  if (items.length === 0) return false;
  if (tasks.length === 0) return true;
  const plan = planCategorySync(items, tasks);
  return plan.add.length > 0 || plan.update.length > 0 || plan.remove.length > 0;
}
