/**
 * mobileV3Utils — fungsi murni lapisan presentasi mode HP v3.
 *
 * Dipisahkan dari MobileV3.tsx (Workstream E, FINISH MODE) supaya bisa
 * diuji di runner Node/tsx tanpa mengimpor berkas aset gambar. MobileV3
 * mengimpor + mengekspor ulang semuanya dari sini; perilaku tidak berubah.
 */
import type { Project } from '../../types';

export const formatRpShort = (val: number): string => {
  if (!val || val <= 0) return 'Rp 0';
  if (val >= 1e9) {
    const m = val / 1e9;
    return `Rp ${m >= 10 ? m.toFixed(1).replace('.', ',') : m.toFixed(2).replace('.', ',')} M`;
  }
  if (val >= 1e6) return `Rp ${Math.round(val / 1e6)} jt`;
  if (val >= 1e3) return `Rp ${Math.round(val / 1e3)} rb`;
  return `Rp ${Math.round(val)}`;
};

export const formatRpFull = (val: number): string =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(val || 0);

type StatusMeta = { label: string; color: string };
export const projectStatusMeta = (p: Project): StatusMeta => {
  const s = (p.status || 'draft') as string;
  if (s === 'in_progress') return { label: 'Sedang Dikerjakan', color: '#16A34A' };
  if (s === 'completed' || s === 'approved' || s === 'COMPLETED') return { label: 'Selesai', color: '#2563EB' };
  if (s === 'archived' || p.isArchived) return { label: 'Arsip', color: '#94A3B8' };
  return { label: 'Draft', color: '#F59E0B' };
};

/** Foto ilustrasi deterministik per urutan proyek (BUKAN foto proyek asli —
 * gambar generate AI dari mockup; proyek ke-4 dst. memakai siklus yang sama).
 * Daftar URL disuntik MobileV3 lewat setProyekPhotos() saat modul dimuat —
 * modul ini sendiri bebas impor aset agar bisa diuji di runner Node. */
export let PROYEK_PHOTOS: string[] = [];
export const setProyekPhotos = (photos: string[]): void => {
  PROYEK_PHOTOS = photos;
};
export const projectPhoto = (index: number): string =>
  PROYEK_PHOTOS.length > 0 ? PROYEK_PHOTOS[index % PROYEK_PHOTOS.length] : '';

/**
 * Ringkasan jumlah item RAB untuk header mobile (audit Area E
 * 2026-12-02, E-04). `amounts` = hasil exportItemAmount per item
 * (null = item belum berharga / harga tidak valid). Item null TIDAK
 * menyumbang jumlah dan TIDAK dihitung sebagai "terhitung" —
 * sebelumnya header menjumlah null sebagai 0 lalu melabeli semua
 * item "terhitung", menyembunyikan item yang belum berharga.
 */
export interface RabHeaderSummary {
  sum: number;
  pricedCount: number;
  totalCount: number;
}

export const summarizeRabHeader = (amounts: Array<number | null>): RabHeaderSummary => {
  let sum = 0;
  let pricedCount = 0;
  for (const a of amounts) {
    if (typeof a === 'number' && Number.isFinite(a)) {
      sum += a;
      pricedCount += 1;
    }
  }
  return { sum, pricedCount, totalCount: amounts.length };
};

/**
 * Total yang ditampilkan kartu "TOTAL RAB" header mobile (E-04).
 * Grand total proyek (`totalRab` = costSummary.grandTotal mesin,
 * sudah termasuk overhead/profit/PPN sesuai konfigurasi proyek)
 * adalah angka otoritatif yang sama dengan Rekapitulasi. Jumlah
 * langsung per item (direct cost) hanya cadangan bila tidak ada
 * proyek aktif — sebelumnya jumlah langsung SELALU dipakai saat
 * item ada, sehingga header meremehkan total sebesar overhead/PPN
 * yang dikonfigurasi pengguna dan berbeda dari angka Rekap.
 */
export const resolveRabHeaderTotal = (
  project: { totalRab?: number } | null | undefined,
  itemsSum: number,
): number => {
  const grand = project?.totalRab;
  if (typeof grand === 'number' && Number.isFinite(grand) && grand > 0) return grand;
  return itemsSum;
};

/**
 * Urutkan proyek dari yang paling baru diubah (audit Area E
 * 2026-12-02, E-09). Bagian "Proyek Terbaru" beranda mobile
 * sebelumnya mengambil projects.slice(0, 3) apa adanya — urutan
 * penyimpanan, bukan kebaruan — sehingga proyek lama bisa tampil
 * sebagai "terbaru". Tanggal tidak valid diperlakukan sebagai 0
 * (paling lama); urutan asal dipertahankan untuk tanggal sama.
 */
export const sortProjectsByRecent = <T extends { updatedAt?: string; createdAt?: string }>(
  projects: T[],
): T[] => {
  const stamp = (p: T): number => {
    const raw = p.updatedAt || p.createdAt;
    const t = raw ? new Date(raw).getTime() : NaN;
    return Number.isFinite(t) ? t : 0;
  };
  return projects
    .map((p, i) => ({ p, i, t: stamp(p) }))
    .sort((a, b) => b.t - a.t || a.i - b.i)
    .map((x) => x.p);
};
