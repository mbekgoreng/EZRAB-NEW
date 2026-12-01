/**
 * projectListMetrics — SATU aturan klasifikasi status + nilai RAB untuk
 * semua permukaan daftar proyek (Sidebar, Beranda modern/klasik, tab
 * Proyek, Semua Proyek, tab status).
 *
 * W1 (audit 2026-12-01): sebelumnya tiap permukaan menghitung sendiri —
 * hitungan "Selesai" mengabaikan isArchived sehingga proyek selesai yang
 * diarsipkan terhitung di DUA tab (jumlah tab > total), dan nilai RAB
 * Beranda/tab status memakai cache `totalRab` sementara Semua Proyek
 * memakai total kanonis dari item (D-85) sehingga proyek yang sama bisa
 * tampil dengan Rp berbeda di halaman berbeda.
 *
 * Aturan di sini:
 * - Status saling eksklusif; arsip MENANG atas status lain (sama seperti
 *   getStatusKey lama di AllProjectsView).
 * - Nilai RAB = total kanonis `computeProjectInfoTotal` dari item nyata
 *   proyek (sama dengan Rekapitulasi & Semua Proyek). Proyek tanpa item
 *   -> null ("belum ada nilai"), bukan Rp0 dan bukan cache basi.
 */
import { computeProjectInfoTotal } from '../../services/projectInfoTotal';
import type { Project, RabItem } from '../../types';

export type ProjectStatusKey = 'berjalan' | 'draft' | 'selesai' | 'arsip';

export const getProjectStatusKey = (
  p: Pick<Project, 'status' | 'isArchived'>,
): ProjectStatusKey => {
  if (p.status === 'archived' || p.isArchived) return 'arsip';
  if (p.status === 'completed' || p.status === 'approved' || p.status === 'COMPLETED') return 'selesai';
  if (p.status === 'in_progress') return 'berjalan';
  return 'draft';
};

export interface ProjectStatusCounts {
  total: number;
  draft: number;
  berjalan: number;
  selesai: number;
  arsip: number;
}

/** Hitungan saling eksklusif: draft+berjalan+selesai+arsip === total. */
export const countProjectsByStatus = (
  projects: Array<Pick<Project, 'status' | 'isArchived'>>,
): ProjectStatusCounts => {
  const counts: ProjectStatusCounts = { total: projects.length, draft: 0, berjalan: 0, selesai: 0, arsip: 0 };
  for (const p of projects) counts[getProjectStatusKey(p)] += 1;
  return counts;
};

/**
 * Nilai RAB kanonis per proyek dari item nyata.
 * @returns Map projectId -> total; proyek tanpa item tidak masuk map
 *          (pemanggil menampilkan "belum ada nilai", bukan Rp0).
 */
export const buildCanonicalRabValues = (
  projects: Project[],
  allRabItems: RabItem[] | undefined,
): Map<string, number> => {
  const byProject = new Map<string, RabItem[]>();
  for (const item of allRabItems || []) {
    if (!item.projectId) continue;
    const list = byProject.get(item.projectId) ?? [];
    list.push(item);
    byProject.set(item.projectId, list);
  }
  const values = new Map<string, number>();
  for (const p of projects) {
    const info = computeProjectInfoTotal(byProject.get(p.id) ?? [], p as never);
    if (info) values.set(p.id, info.total);
  }
  return values;
};

/** Nilai kanonis satu proyek; null bila belum ada item RAB. */
export const canonicalRabValue = (
  values: Map<string, number>,
  p: Pick<Project, 'id'>,
): number | null => {
  const v = values.get(p.id);
  return v != null && v > 0 ? v : null;
};

/**
 * Patch status dari modal Ubah Proyek — WAJIB menyinkronkan isArchived
 * dan archivedAt dengan status terpilih. Tanpa ini, membatalkan arsip
 * lewat modal (archived -> in_progress) meninggalkan isArchived=true:
 * proyek tetap tampil di Arsip DAN muncul di Sedang Dikerjakan.
 */
export const deriveEditStatusPatch = (
  status: Project['status'],
  nowIso: string,
): Pick<Project, 'status' | 'isArchived' | 'archivedAt'> =>
  status === 'archived'
    ? { status, isArchived: true, archivedAt: nowIso }
    : { status, isArchived: false, archivedAt: undefined };

/**
 * Progres tampil yang jujur: angka tersimpan bila ada; proyek selesai
 * tanpa angka = 100 (turunan status); selain itu null ("—"), bukan 0%
 * karangan untuk proyek berjalan yang progresnya belum pernah diisi.
 */
export const projectProgressDisplay = (
  p: Pick<Project, 'status' | 'isArchived' | 'progress'>,
): number | null => {
  if (typeof p.progress === 'number' && Number.isFinite(p.progress)) {
    return Math.min(100, Math.max(0, Math.round(p.progress)));
  }
  if (getProjectStatusKey(p) === 'selesai') return 100;
  return null;
};
