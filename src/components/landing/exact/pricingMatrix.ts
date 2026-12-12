import type { PlanId } from '../../../billing/plans';

/**
 * METADATA TAMPILAN PERBANDINGAN PAKET — LANDING PAGE
 * =====================================================
 * Sumber kebijakan: EZRAB — FINAL BILLING & SUBSCRIPTION SPECIFICATION v1.0
 * (§3 matriks entitlement, §3.5 total seat, §6 ketentuan transparansi).
 *
 * Harga, batas proyek, dan kredit AI bulanan TIDAK didefinisikan di sini —
 * ketiganya selalu dibaca dari konfigurasi kanonis src/billing/plans.ts
 * (sel 'projects' dan 'credits' di bawah diselesaikan saat render dari sana).
 * File ini hanya memuat matriks fitur tampilan + teks ketentuan, agar tidak
 * ada definisi paket kedua yang bisa menyimpang dari konfigurasi billing.
 *
 * CATATAN KETIDAKSESUAIAN (DISELESAIKAN 2026-11-23, perintah owner 'perbaiki'):
 * plans.ts menamai paket tertinggi 'Business' (id 'business'); Spec v1.0
 * menamainya 'Advanced'. Nama tampil kini mengikuti plans.ts ('Business')
 * di semua permukaan — selaras dengan knowledge base Chat AI, FAQ /fitur,
 * dan CTA kartu ('Coba Business').
 * - (TERSELESAIKAN oleh Amendemen v1.2, Keputusan Owner 2026-11-07)
 *   plans.ts memberi Free kredit 'initial' 100; Spec v1.0 §4 semula
 *   menetapkan Free = 0 kredit AI. Amendemen v1.2 membatalkan ketentuan
 *   itu: Free = 100 kredit AI SEKALI per akun (bukan per bulan; habis =
 *   habis), dan fitur AI Free hanya Chat AI. Landing kini menampilkan
 *   ketentuan amendemen ini, selaras dengan plans.ts.
 * - (DISELESAIKAN oleh keputusan K8 / Gelombang 2, 2026-11-13 — copy
 *   diselaraskan ke kode, bukan sebaliknya) plans.ts menetapkan AHSP
 *   Starter = Cipta Karya saja (entitlement kanonis owner-approved);
 *   Spec v1.0 §3 semula menjanjikan semua kategori untuk paket berbayar.
 *   Matriks tampilan di sini kini mengikuti plans.ts: Starter hanya
 *   Cipta Karya (SDA/Bina Marga/SMKK = tidak tersedia), selaras dengan
 *   kartu harga. Gating runtime ahspDomains tetap belum ada (di luar
 *   penyelarasan copy ini).
 */

export type PricingCell =
  | { t: 'yes' }
  | { t: 'limited' }
  | { t: 'no' }
  | { t: 'text'; v: string }
  /** Kuota terukur, dirender ✓ + angka locale + akhiran kamus (/bulan, /siklus). */
  | { t: 'quota'; n: number; per: 'month' | 'cycle' }
  /** Tanpa batas (teks dari kamus landing.cmp_unlimited). */
  | { t: 'unlimited' }
  /** Kredit sekali di awal (angka + akhiran kamus landing.cmp_once). */
  | { t: 'once'; n: number }
  /** Diselesaikan dari plans.ts: batas proyek (null = Tanpa batas). */
  | { t: 'projects' }
  /** Diselesaikan dari plans.ts: kredit periodik per bulan untuk paket
   *  berbayar. Free tidak memakai sel ini (grant sekali — lihat baris
   *  kredit pada kategori AI). */
  | { t: 'credits' };

export interface PricingRow {
  /** Slug stabil → kunci kamus landing.cmp_row_<id>; label = sumber teks id. */
  id: string;
  label: string;
  values: Record<PlanId, PricingCell>;
}

export interface PricingCategory {
  id: string;
  title: string;
  note?: string;
  rows: PricingRow[];
}

const Y: PricingCell = { t: 'yes' };
const L: PricingCell = { t: 'limited' };
const N: PricingCell = { t: 'no' };
const T = (v: string): PricingCell => ({ t: 'text', v });
const Q = (n: number, per: 'month' | 'cycle'): PricingCell => ({ t: 'quota', n, per });
const U: PricingCell = { t: 'unlimited' };

/** Nama tampil mengikuti konfigurasi kanonis plans.ts (diselaraskan 2026-11-23:
    Spec v1.0 menamai paket tertinggi 'Advanced', tapi plans.ts, knowledge base
    Chat AI, FAQ /fitur, dan CTA kartu semuanya memakai 'Business' — satu nama
    kini berlaku di semua permukaan). */
export const PLAN_DISPLAY_NAME: Record<PlanId, string> = {
  free: 'Free',
  starter: 'Starter',
  professional: 'Professional',
  business: 'Business',
};

/** Deskripsi target pengguna per paket (Spec v1.0 §2 positioning). */
export const PLAN_TAGLINE: Record<PlanId, string> = {
  free: 'Jelajahi EZRAB',
  starter: 'Untuk estimator individu',
  professional: 'Untuk estimator profesional & tim kecil',
  business: 'Untuk kontraktor & perusahaan',
};

/** Total seat per paket — baseline Spec v1.0 §3.5 (mencakup Owner/Admin). */
export const PLAN_TOTAL_SEATS: Record<PlanId, number> = {
  free: 1,
  starter: 1,
  professional: 6,
  business: 10,
};

export const PRICING_CATEGORIES: PricingCategory[] = [
  {
    id: 'rab',
    title: 'A. RAB & Manajemen Proyek',
    note: 'Semua paket memakai mesin hitung dan ketepatan numerik yang sama — akurasi perhitungan tidak pernah diturunkan untuk paket apa pun.',
    rows: [
      { id: 'rab_manual', label: 'RAB Manual', values: { free: Y, starter: Y, professional: Y, business: Y } },
      { id: 'volume', label: 'Perhitungan Volume', values: { free: L, starter: Y, professional: Y, business: Y } },
      { id: 'qto', label: 'QTO', values: { free: L, starter: L, professional: Y, business: Y } },
      { id: 'template_rab', label: 'Template RAB', values: { free: L, starter: Y, professional: Y, business: Y } },
      { id: 'manajemen_proyek', label: 'Manajemen Proyek', values: { free: L, starter: L, professional: Y, business: Y } },
      { id: 'laporan_proyek', label: 'Laporan Proyek', values: { free: L, starter: L, professional: Y, business: Y } },
      { id: 'proyek_aktif', label: 'Proyek Aktif', values: { free: { t: 'projects' }, starter: { t: 'projects' }, professional: { t: 'projects' }, business: { t: 'projects' } } },
    ],
  },
  {
    id: 'ahsp',
    title: 'B. Akses AHSP 2026',
    note: 'Harga yang belum tersedia tetap ditahan sebagai belum tersedia — tidak pernah ditampilkan sebagai harga resmi atau diganti angka karangan, di semua paket.',
    rows: [
      { id: 'ahsp_cipta_karya', label: 'AHSP Cipta Karya', values: { free: Y, starter: Y, professional: Y, business: Y } },
      { id: 'ahsp_sda', label: 'AHSP Sumber Daya Air', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'ahsp_bina_marga', label: 'AHSP Bina Marga', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'ahsp_smkk', label: 'AHSP SMKK', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'item_manual', label: 'Item Manual / Non-AHSP', values: { free: Y, starter: Y, professional: Y, business: Y } },
    ],
  },
  {
    id: 'ai',
    title: 'C. Fitur AI',
    note: 'AI membantu membaca dokumen, mengidentifikasi item pekerjaan, mencocokkan referensi, dan menyusun draf. Koefisien, harga resmi, volume, dan total RAB selalu berasal dari database dan mesin hitung EZRAB — bukan dari AI. Kredit AI dihitung dari pemakaian aktual, bukan jumlah generasi.',
    rows: [
      { id: 'rab_ai', label: 'RAB AI', values: { free: N, starter: L, professional: Y, business: Y } },
      { id: 'chat_ai', label: 'Chat AI', values: { free: L, starter: L, professional: Y, business: Y } },
      { id: 'dokumen_ai', label: 'Dokumen AI', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'custom_instructions', label: 'Custom Instructions', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'kredit_ai', label: 'Kredit AI', values: { free: { t: 'once', n: 100 }, starter: { t: 'credits' }, professional: { t: 'credits' }, business: { t: 'credits' } } },
    ],
  },
  {
    id: 'ekspor',
    title: 'D. Ekspor',
    note: 'Kuota Free diperbarui setiap bulan kalender; kuota paket berbayar diperbarui setelah siklus tagihan berhasil dibayar. Hanya ekspor yang berhasil yang mengurangi kuota. Ekspor tanpa batas tetap tunduk pada pencegahan penyalahgunaan yang wajar.',
    rows: [
      { id: 'ekspor_pdf', label: 'Ekspor PDF', values: { free: Q(15, 'month'), starter: Q(50, 'cycle'), professional: U, business: U } },
      { id: 'ekspor_excel', label: 'Ekspor Excel', values: { free: Q(1, 'month'), starter: Q(30, 'cycle'), professional: U, business: U } },
    ],
  },
  {
    id: 'tim',
    title: 'E. Role Team & Kolaborasi',
    rows: [
      { id: 'role_team', label: 'Role Team', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'undangan_tim', label: 'Undangan Anggota Tim', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'akses_bersama', label: 'Akses Proyek Bersama', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'izin_peran', label: 'Izin Berbasis Peran', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'riwayat_aktivitas', label: 'Riwayat Aktivitas', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'pembagian_tugas', label: 'Pembagian Tanggung Jawab Tugas', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'pemantauan_rab', label: 'Pemantauan Perubahan RAB', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'review_persetujuan', label: 'Review & Persetujuan', values: { free: N, starter: N, professional: Y, business: Y } },
      { id: 'total_seat', label: 'Total Seat (termasuk Owner/Admin)', values: { free: T(String(PLAN_TOTAL_SEATS.free)), starter: T(String(PLAN_TOTAL_SEATS.starter)), professional: T(String(PLAN_TOTAL_SEATS.professional)), business: T(String(PLAN_TOTAL_SEATS.business)) } },
    ],
  },
];

/** Ketentuan billing transparan (Spec v1.0 §4–§11). Teks tampil dari kamus
 *  landing.cmp_bill_<n> (urutan sama); string di sini = sumber teks id. */
export const BILLING_TRANSPARENCY_POINTS: string[] = [
  'Paket Free berlaku selamanya — bukan uji coba berbatas waktu dan tidak memiliki tanggal kedaluwarsa.',
  'Paket Free menerima 100 kredit AI sekali di awal — bukan per bulan. Bila habis, kredit tidak terisi otomatis dan top-up tidak tersedia untuk paket Free. Pada paket Free, fitur AI yang aktif hanya Chat AI.',
  'Paket berbayar berjalan sebagai langganan berkala per siklus tagihan.',
  'Kredit langganan diperbarui hanya setelah pembayaran berhasil — pembayaran pending atau gagal tidak menghasilkan alokasi baru.',
  'Sisa kredit langganan yang memenuhi syarat mengikuti kebijakan rollover maksimal 30 hari.',
  'Kredit top-up tidak kedaluwarsa dan tidak hilang saat paket berubah atau langganan berakhir.',
  'Upgrade aktif seketika setelah pembayaran berhasil, dengan harga prorata untuk sisa periode.',
  'Downgrade berlaku mulai periode tagihan berikutnya — hak paket lama tetap utuh sampai periode berakhir.',
  'Membatalkan perpanjangan otomatis tidak langsung menghapus akses berbayar Anda.',
  'Data dan proyek tidak dihapus ketika langganan berakhir; proyek berlebih menjadi hanya-baca di paket Free.',
];
