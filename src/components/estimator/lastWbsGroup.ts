/**
 * lastWbsGroup — persistensi kelompok WBS terakhir dipakai (Lane C, C3).
 *
 * Masalah lama (bukti live 2026-12-03): picker tambah-item selalu
 * kembali ke "Pekerjaan Persiapan & Bowplank" setiap dibuka, sehingga
 * estimator yang sedang mengisi kelompok Dinding harus memilih ulang
 * kelompoknya pada setiap item. Helper murni ini menyimpan kelompok
 * terakhir per proyek (localStorage) dan menyelesaikan kelompok awal
 * picker: konteks eksplisit (klik "+" di header kelompok) menang,
 * lalu kelompok terakhir tersimpan, lalu filter kategori aktif, lalu
 * bawaan. Nilai tersimpan yang tidak lagi dikenal (kelompok dihapus)
 * tidak pernah dipakai.
 */

export interface WbsGroupStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export const LAST_WBS_GROUP_FALLBACK = 'Pekerjaan Persiapan & Bowplank';

export function lastWbsGroupKey(projectId?: string | null): string {
  return `ezrab:lastWbsGroup:v1:${projectId || '__global__'}`;
}

function defaultStorage(): WbsGroupStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Baca kelompok terakhir tersimpan; null bila tidak ada / tidak terbaca. */
export function readLastWbsGroup(
  projectId?: string | null,
  storage: WbsGroupStorage | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(lastWbsGroupKey(projectId));
    const value = (raw || '').trim();
    return value === '' ? null : value;
  } catch {
    return null;
  }
}

/** Simpan kelompok terakhir dipakai untuk proyek ini. */
export function recordLastWbsGroup(
  projectId: string | null | undefined,
  group: string,
  storage: WbsGroupStorage | null = defaultStorage(),
): void {
  const value = (group || '').trim();
  if (!storage || value === '') return;
  try {
    storage.setItem(lastWbsGroupKey(projectId), value);
  } catch {
    /* penyimpanan penuh/diblokir — picker tetap memakai bawaan */
  }
}

export interface ResolveInitialWbsGroupInput {
  /** Konteks eksplisit pemanggil (mis. klik "+" header kelompok). */
  explicit?: string | null;
  /** Kelompok terakhir tersimpan untuk proyek ini. */
  stored?: string | null;
  /** Filter kategori spreadsheet aktif (null bila "ALL"). */
  filterCategory?: string | null;
  /** Kelompok yang sah dipilih (kategori tetap + kelompok custom proyek). */
  allowed: string[];
  fallback?: string;
}

/**
 * Selesaikan kelompok awal picker. Urutan menang: eksplisit >
 * tersimpan > filter aktif > bawaan. Kandidat yang tidak ada di
 * daftar sah dilewati (kelompok tersimpan yang sudah dihapus tidak
 * menghidupkan kembali kelompok hantu).
 */
export function resolveInitialWbsGroup(input: ResolveInitialWbsGroupInput): string {
  const allowed = new Set(input.allowed);
  const candidates = [input.explicit, input.stored, input.filterCategory];
  for (const cand of candidates) {
    const value = (cand || '').trim();
    if (value !== '' && allowed.has(value)) return value;
  }
  return input.fallback || LAST_WBS_GROUP_FALLBACK;
}
