/**
 * volumeFastNav — helper murni untuk Navigasi Cepat Kalkulator Volume
 * (ACC owner 2026-11-30).
 *
 * - flattenMockupCatItems: urutan hitungan se-kategori mockup (semua sub,
 *   mengikuti urutan sub lalu urutan item di katalog) — dipakai chip
 *   saudara + tombol Sebelumnya/Berikutnya. Sub hanya pengelompok di
 *   dalam daftar, bukan lagi tingkat navigasi sendiri.
 * - prevNextIndex: tetangga dalam urutan kerja (null di ujung).
 * Fungsi-fungsi di sini murni (tanpa React) agar bisa diuji langsung.
 */

import type { MockupCat, MockupItem, MockupSub } from './volumeStepNav';

export interface FlatMockupItem {
  item: MockupItem;
  sub: MockupSub;
}

/** Semua hitungan satu kategori mockup, dalam urutan katalog. */
export function flattenMockupCatItems(cat: MockupCat): FlatMockupItem[] {
  const out: FlatMockupItem[] = [];
  cat.subs.forEach((sub) => {
    sub.items.forEach((item) => out.push({ item, sub }));
  });
  return out;
}

export interface PrevNext {
  /** Indeks aktif dalam urutan (-1 bila tidak ditemukan). */
  index: number;
  prevId: string | null;
  nextId: string | null;
  total: number;
}

/** Tetangga aktif dalam urutan kerja `ids` (urutan katalog). */
export function prevNextIndex(ids: string[], activeId: string | null): PrevNext {
  const index = activeId === null ? -1 : ids.indexOf(activeId);
  return {
    index,
    prevId: index > 0 ? ids[index - 1] : null,
    nextId: index >= 0 && index < ids.length - 1 ? ids[index + 1] : null,
    total: ids.length,
  };
}
