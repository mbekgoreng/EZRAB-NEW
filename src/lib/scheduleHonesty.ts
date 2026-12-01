/**
 * scheduleHonesty — logika murni untuk P0-B.
 *
 * Aturan: JANGAN menampilkan nilai fiktif sebagai fakta.
 * - Jadwal/Gantt/progres/durasi hanya dari data tersimpan (ScheduleTask).
 * - Tanpa data -> null/kosong -> UI menampilkan empty state jujur.
 * - Identitas perusahaan: tidak ada fallback nama/NPWP/telepon/kota contoh.
 *   Field kosong berarti kosong; lapisan tampilan memakai '-' (bukan nama palsu).
 */

import type { RabItem, ScheduleTask } from '../types';

export interface GanttTask {
  id: number;
  wbs: string;
  name: string;
  duration: number; // hari
  start: string;
  end: string;
  startWeekIdx: number;
  weekSpan: number;
  weight: number;
  progress: number;
  status: 'Selesai' | 'On Progress' | 'Terlambat' | 'Pending';
  color: string;
}

/** Bangun task Gantt HANYA dari jadwal tersimpan. Kosong bila tanpa data. */
export function buildGanttTasks(
  scheduleTasks: ScheduleTask[] | null | undefined
): GanttTask[] {
  if (!scheduleTasks || scheduleTasks.length === 0) return [];
  return scheduleTasks.map((t, idx) => {
    const startWeek = Math.max(1, t.startWeek || 1);
    const endWeek = Math.max(startWeek, t.endWeek || startWeek);
    return {
      id: idx + 1,
      wbs: `${idx + 1}.0`,
      name: t.name,
      // D-09 (Audit Area D): durasi dari rentang pekan nyata — durationWeeks
      // tersimpan bisa basi (impor/edit lama) dan tidak boleh mengalahkan
      // startWeek..endWeek yang digambar sebagai bar Gantt.
      duration: (endWeek - startWeek + 1) * 7,
      start: `W${startWeek}`,
      end: `W${endWeek}`,
      startWeekIdx: startWeek - 1,
      weekSpan: endWeek - startWeek + 1,
      weight: Math.max(0, Number.isFinite(t.weightPercent) ? t.weightPercent : 0),
      progress: Math.min(100, Math.max(0, Number.isFinite(t.actualProgressPercent) ? t.actualProgressPercent : 0)),
      status:
        t.status === 'COMPLETED'
          ? 'Selesai'
          : t.status === 'ON_TRACK'
            ? 'On Progress'
            : t.status === 'DELAYED'
              ? 'Terlambat'
              : 'Pending',
      color: '#2563EB',
    } as GanttTask;
  });
}

/** Progres keseluruhan (rata-rata berbobot). null = tidak ada data valid. */
export function computeScheduleProgress(
  scheduleTasks: ScheduleTask[] | null | undefined
): number | null {
  if (!scheduleTasks || scheduleTasks.length === 0) return null;
  // W3: klamp per tugas — data tersimpan/impor bisa membawa progres
  // >100 atau bobot negatif; hasil akhir tidak boleh keluar 0..100.
  const clampPct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));
  const weightOf = (t: ScheduleTask) => Math.max(0, Number.isFinite(t.weightPercent) ? t.weightPercent : 0);
  const totalW = scheduleTasks.reduce((s, t) => s + weightOf(t), 0);
  if (totalW <= 0) return null;
  const wsum = scheduleTasks.reduce(
    (s, t) => s + clampPct(t.actualProgressPercent || 0) * weightOf(t),
    0
  );
  return clampPct(Math.round(wsum / totalW));
}

/** Status tugas jadwal yang sah — cermin union `ScheduleTask.status`. */
export const SCHEDULE_TASK_STATUSES: readonly ScheduleTask['status'][] = [
  'PENDING',
  'ON_TRACK',
  'DELAYED',
  'COMPLETED',
];

/**
 * Validasi konteks jadwal (audit rekonsiliasi 2026-12-02) — gerbang
 * lapis konteks di bawah validasi form view. View memvalidasi untuk UX;
 * fungsi murni ini adalah otoritas terakhir sebelum tugas masuk state,
 * agar pemanggil mana pun (auto-sync, impor, Chat AI) tidak dapat
 * menyimpan tugas yang mustahil:
 *
 * - nama tidak kosong sesudah trim (dinormalisasi ke hasil trim);
 * - bobot finite dan 0 < w ≤ 100;
 * - progres aktual finite 0–100 — DITOLAK di lapis ini, bukan diklamp
 *   (klamp diam-diam menyembunyikan data rusak sebagai fakta);
 * - pekan mulai integer ≥ 1; pekan selesai integer ≥ pekan mulai;
 * - `durationWeeks` SELALU dihitung ulang `endWeek - startWeek + 1`
 *   (kiriman pemanggil diabaikan — durasi basi tidak boleh mengalahkan
 *   rentang pekan, sejalan D-09 di buildGanttTasks);
 * - status ∈ enum ScheduleTask;
 * - `rabItemId` bila terisi wajib menunjuk item RAB proyek pemilik
 *   tugas (`rabItemsProyek`); string kosong dinormalisasi menjadi
 *   tanpa tautan;
 * - kategori string tidak kosong (dinormalisasi ke hasil trim).
 *
 * Melempar Error berpesan Bahasa Indonesia pada pelanggaran pertama;
 * mengembalikan salinan ternormalisasi bila sah. Tidak mengubah
 * masukan.
 */
export function validateScheduleTask(
  task: ScheduleTask,
  rabItemsProyek: readonly Pick<RabItem, 'id'>[]
): ScheduleTask {
  const name = typeof task.name === 'string' ? task.name.trim() : '';
  if (!name) {
    throw new Error('Nama tahapan jadwal tidak boleh kosong.');
  }
  const category = typeof task.category === 'string' ? task.category.trim() : '';
  if (!category) {
    throw new Error('Kategori tahapan jadwal tidak boleh kosong.');
  }
  if (!Number.isFinite(task.weightPercent) || task.weightPercent <= 0 || task.weightPercent > 100) {
    throw new Error('Bobot pekerjaan harus lebih dari 0% dan maksimal 100%.');
  }
  if (
    !Number.isFinite(task.actualProgressPercent) ||
    task.actualProgressPercent < 0 ||
    task.actualProgressPercent > 100
  ) {
    throw new Error('Progres aktual harus antara 0% dan 100%.');
  }
  if (!Number.isInteger(task.startWeek) || task.startWeek < 1) {
    throw new Error('Pekan mulai harus bilangan bulat 1 atau lebih.');
  }
  if (!Number.isInteger(task.endWeek) || task.endWeek < task.startWeek) {
    throw new Error('Pekan selesai harus bilangan bulat dan tidak boleh sebelum pekan mulai.');
  }
  if (!SCHEDULE_TASK_STATUSES.includes(task.status)) {
    throw new Error(`Status tahapan jadwal tidak dikenal: ${String(task.status)}.`);
  }
  let rabItemId: string | undefined;
  if (task.rabItemId !== undefined && task.rabItemId !== null && task.rabItemId !== '') {
    if (typeof task.rabItemId !== 'string') {
      throw new Error('Tautan item RAB tahapan jadwal tidak valid.');
    }
    if (!rabItemsProyek.some((i) => i.id === task.rabItemId)) {
      throw new Error('Tautan item RAB tahapan jadwal tidak menunjuk item RAB proyek ini.');
    }
    rabItemId = task.rabItemId;
  }
  return {
    ...task,
    name,
    category,
    rabItemId,
    durationWeeks: task.endWeek - task.startWeek + 1,
  };
}

/**
 * Saring tugas yatim sesudah daftar RAB proyek berubah (item dihapus /
 * diganti): tugas proyek `projectId` yang `rabItemId`-nya tidak lagi
 * ada di `nextRabIds` dibuang; tugas proyek lain dan tugas tanpa
 * tautan item tidak pernah tersentuh. Mengembalikan daftar berikutnya
 * + id tugas terbuang (untuk membersihkan riwayat progresnya).
 */
export function filterOrphanScheduleTasks(
  tasks: readonly ScheduleTask[],
  projectId: string,
  nextRabIds: ReadonlySet<string>
): { tasks: ScheduleTask[]; removedIds: string[] } {
  const removedIds: string[] = [];
  const kept = tasks.filter((t) => {
    const orphan = t.projectId === projectId && !!t.rabItemId && !nextRabIds.has(t.rabItemId);
    if (orphan) removedIds.push(t.id);
    return !orphan;
  });
  return { tasks: kept, removedIds };
}

/** Label durasi dari jadwal nyata. null = belum dijadwalkan. */
export function formatScheduleDuration(
  scheduleTasks: ScheduleTask[] | null | undefined
): string | null {
  if (!scheduleTasks || scheduleTasks.length === 0) return null;
  const starts = scheduleTasks.map((t) => t.startWeek || 1);
  const ends = scheduleTasks.map((t) => t.endWeek || t.startWeek || 1);
  const weeks = Math.max(...ends) - Math.min(...starts) + 1;
  return `Total Durasi: ${weeks * 7} Hari Kalender (${weeks} Minggu)`;
}

export interface HonestCompanyInput {
  name?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  taxNumber?: string;
  directorName?: string;
  leadEstimatorName?: string;
}

export interface HonestCompany {
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  taxNumber: string;
  directorName: string;
  leadEstimatorName: string;
}

/**
 * Normalisasi identitas perusahaan untuk dokumen resmi.
 * TIDAK PERNAH mengarang: field yang tidak diisi tetap string kosong.
 * Lapisan tampilan/export memakai '-' untuk field kosong.
 */
export function resolveHonestCompany(
  input: HonestCompanyInput | null | undefined
): HonestCompany {
  const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  return {
    name: s(input?.name),
    address: s(input?.address),
    phone: s(input?.phone),
    email: s(input?.email),
    website: s(input?.website),
    taxNumber: s(input?.taxNumber),
    directorName: s(input?.directorName),
    leadEstimatorName: s(input?.leadEstimatorName),
  };
}

/** Nilai-nilai yang dilarang tampil sebagai fakta (dipakai test). */
export const FORBIDDEN_IDENTITY_MARKERS = [
  'EZRAB Construction',
  'EZRAB CONSTRUCTION MANAGEMENT',
  'PT. EZRAB KONSTRUKSI INDONESIA',
  'Jakarta, Indonesia',
  'Equity Tower',
  '+62 21 555-',
  '01.234.567.8-',
  '001/PNH-EZRAB/2026',
  'Ahmad Yusuf',
  'Ir. Hendra Kusuma',
  'PRJ-2026-001',
];
