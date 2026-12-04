/**
 * AI DOKUMEN — Funnel "Mau bikin apa?" (logika murni, tanpa React/DOM).
 *
 * Di-ACC owner 2026-11-20 (mockup `document-ai-funnel-mockup`, sesudah 6
 * revisi): pembuatan dokumen dimulai dari TUJUAN, bukan dari alat — satu
 * pertanyaan "Mau bikin apa?" dengan kartu kategori, lalu semakin mengerucut
 * (kategori → dokumen → custom prompt + tanggal → periksa → selesai).
 *
 * Prinsip: pengguna HANYA mengisi isi pokok (custom prompt) + tanggal;
 * struktur, bahasa formal, dan pasal standar disusun AI dari template.
 * Modul ini TIDAK memanggil AI: penyempurnaan prompt (tombol ✨ AI) adalah
 * pembingkaian deterministik atas teks pengguna sendiri + nama dokumen —
 * tanpa fakta baru, tanpa panggilan berbayar.
 *
 * Sumber kebenaran katalog: TEMPLATE_CATEGORIES + TEMPLATE_META
 * (docTemplates.ts) + EXTRA_BUILTIN_TEMPLATES. Label subjenis dibaca dari
 * TEMPLATE_META saat runtime (bukan diduplikasi di sini) agar tidak drift;
 * label template laporan/QC/rapat/bebas adalah nama katalognya (diuji
 * silang terhadap EXTRA_BUILTIN_TEMPLATES + dictionaries.ts).
 */

import {
  EXTRA_BUILTIN_TEMPLATES,
  TEMPLATE_CATEGORIES,
  TEMPLATE_META,
  type TemplateCategory,
} from './docTemplates';

/** Label 5 langkah funnel (pola DED v4). */
export const FUNNEL_STEPS = [
  'Mau bikin apa?',
  'Pilih dokumen',
  'Custom Prompt',
  'Periksa',
  'Selesai',
] as const;

/** Batas karakter custom prompt (sesuai mockup: penghitung 0/600). */
export const FUNNEL_PROMPT_MAX = 600;

/** Kategori funnel langkah 1: kategori katalog (termasuk Pembayaran dan
 * Termin RISET-2 §4.8) + kartu "Dokumen bebas". */
export type FunnelCategoryId = TemplateCategory | 'bebas';

export const FUNNEL_CATEGORIES: Array<{ id: FunnelCategoryId; label: string }> = [
  ...TEMPLATE_CATEGORIES,
  { id: 'bebas', label: 'Dokumen Bebas' },
];

/** Satu pilihan dokumen pada langkah 2 funnel. */
export interface FunnelChoice {
  /** Kunci stabil: `${templateId}` atau `${templateId}:${subtypeId}`. */
  key: string;
  /** Label tampil (nama katalog / label subjenis asli). */
  label: string;
  /** Deskripsi singkat dari katalog (bila ada). */
  desc?: string;
  templateId: string;
  subtypeId?: string;
}

const choiceKey = (templateId: string, subtypeId?: string): string =>
  subtypeId ? `${templateId}:${subtypeId}` : templateId;

/** Nama katalog template tanpa subjenis (diuji silang ke sumbernya).
 * Nama dari EXTRA_BUILTIN_TEMPLATES menang bila ada (satu sumber kebenaran
 * katalog); daftar ini hanya cadangan untuk template di luar EXTRA. */
const TEMPLATE_DISPLAY_NAMES: Record<string, string> = {
  'laporan-harian': 'Laporan Harian',
  'laporan-mingguan': 'Laporan Mingguan',
  'laporan-k3': 'Laporan K3',
  'checklist-qc': 'Checklist QC',
  notulen: 'Notulen Rapat',
  bebas: 'Dokumen Bebas',
  bapp: 'Berita Acara Pembayaran (BAPP)',
  spk: 'Surat Perintah Kerja (SPK)',
  kontrak: 'Kontrak / Perjanjian Kerja',
  'permohonan-pembayaran': 'Surat Permohonan Pembayaran',
  'invoice-termin': 'Invoice Termin',
  kuitansi: 'Kuitansi',
  'mc-0': 'Berita Acara Pemeriksaan Bersama Awal (MC-0)',
  'mc-100': 'Berita Acara Pemeriksaan Bersama Akhir (MC-100)',
  'surat-kuasa': 'Surat Kuasa',
  'surat-tugas': 'Surat Tugas',
  'surat-keterangan': 'Surat Keterangan',
  addendum: 'Addendum Kontrak',
  spmk: 'Surat Perintah Mulai Kerja (SPMK)',
  'permohonan-pho': 'Surat Permohonan Serah Terima (PHO)',
  'pemberitahuan-kahar': 'Surat Pemberitahuan Keadaan Kahar',
  'perpanjangan-waktu': 'Surat Permohonan Perpanjangan Waktu',
  'surat-peringatan': 'Surat Peringatan',
  'ba-musyawarah': 'Berita Acara Musyawarah',
  somasi: 'Somasi',
  'instruksi-kerja': 'Instruksi Kerja Tertulis',
  'pakta-integritas': 'Pakta Integritas',
  'pernyataan-kesanggupan': 'Surat Pernyataan Kesanggupan',
  'ba-klarifikasi': 'Berita Acara Klarifikasi / Negosiasi',
};

/** Deskripsi katalog untuk template tanpa subjenis. */
const TEMPLATE_DESCS: Record<string, string> = {
  'laporan-harian': 'Realisasi pekerjaan, sumber daya, dan kendala hari ini.',
  'laporan-mingguan': 'Progres mingguan: rencana vs realisasi, kendala, dan rencana minggu depan.',
  'laporan-k3': 'Laporan keselamatan kerja: inspeksi, temuan, dan tindak lanjut.',
  'checklist-qc': 'Pemeriksaan mutu pekerjaan dengan kriteria dari spesifikasi proyek.',
  notulen: 'Catatan rapat: agenda, pembahasan, keputusan, dan tindak lanjut.',
  bebas: 'Dokumen bebas — AI menyusun struktur dari prompt Anda.',
  bapp: 'Perhitungan pembayaran prestasi pekerjaan: bruto, potongan, dan nilai bersih.',
  spk: 'Perintah kerja resmi dengan nilai, jangka waktu, dan syarat umum pekerjaan.',
  kontrak: 'Perjanjian kerja lengkap: lingkup, nilai, jaminan, denda, dan penyelesaian sengketa.',
  'permohonan-pembayaran': 'Permohonan pembayaran termin berdasarkan berita acara pembayaran.',
  'invoice-termin': 'Tagihan termin pekerjaan dengan rincian potongan dan total terbilang.',
  kuitansi: 'Bukti penerimaan pembayaran — bermeterai bila nilai di atas Rp5.000.000.',
  'mc-0': 'Pemeriksaan bersama kondisi awal pekerjaan sebelum pelaksanaan dimulai.',
  'mc-100': 'Pemeriksaan bersama hasil akhir pekerjaan menjelang serah terima.',
  'surat-kuasa': 'Pemberian kuasa bertindak atas nama pemberi kuasa dengan batas kewenangan.',
  'surat-tugas': 'Penugasan resmi personel dengan jangka waktu dan batas kewenangan.',
  'surat-keterangan': 'Keterangan resmi, termasuk keterangan pengalaman pekerjaan.',
  addendum: 'Perubahan kontrak yang disepakati para pihak — lingkup, nilai, atau waktu.',
  spmk: 'Perintah resmi memulai pekerjaan dan awal perhitungan waktu pelaksanaan.',
  'permohonan-pho': 'Permohonan pemeriksaan dan serah terima pekerjaan selesai (PHO).',
  'pemberitahuan-kahar': 'Pemberitahuan keadaan kahar yang memengaruhi pelaksanaan pekerjaan.',
  'perpanjangan-waktu': 'Permohonan perpanjangan waktu pelaksanaan beserta dasar alasannya.',
  'surat-peringatan': 'Peringatan resmi atas keterlambatan atau ketidaksesuaian pelaksanaan.',
  'ba-musyawarah': 'Catatan musyawarah penyelesaian perbedaan pendapat para pihak.',
  somasi: 'Teguran resmi agar pihak lain memenuhi kewajiban dalam tenggat tertentu.',
  'instruksi-kerja': 'Instruksi tertulis pelaksanaan pekerjaan di lapangan.',
  'pakta-integritas': 'Pernyataan komitmen integritas dalam proses pengadaan dan pelaksanaan.',
  'pernyataan-kesanggupan': 'Pernyataan kesanggupan melaksanakan pekerjaan sesuai ketentuan.',
  'ba-klarifikasi': 'Catatan klarifikasi dan negosiasi penawaran atau pelaksanaan pekerjaan.',
};

function subtypeChoices(templateId: string): FunnelChoice[] {
  const meta = TEMPLATE_META[templateId];
  if (!meta?.subtypes) return [];
  return meta.subtypes.map((s) => ({
    key: choiceKey(templateId, s.id),
    // Label dibaca dari katalog (bukan diduplikasi) — satu sumber kebenaran.
    label: s.label,
    templateId,
    subtypeId: s.id,
  }));
}

/** Subjenis dalam urutan tampil yang dipilih funnel (mis. PHO/FHO lebih
 * dulu pada Berita Acara); subjenis katalog lain yang tidak disebut tetap
 * tampil sesudahnya — tidak ada subjenis katalog yang disembunyikan. */
function subtypeChoicesOrdered(templateId: string, preferredIds: string[]): FunnelChoice[] {
  const all = subtypeChoices(templateId);
  const byId = new Map(all.map((c) => [c.subtypeId as string, c]));
  const ordered = preferredIds
    .map((id) => byId.get(id))
    .filter((c): c is FunnelChoice => c !== undefined);
  const rest = all.filter((c) => !preferredIds.includes(c.subtypeId as string));
  return [...ordered, ...rest];
}

function templateChoice(templateId: string): FunnelChoice | null {
  const meta = TEMPLATE_META[templateId];
  if (!meta) return null;
  const extra = EXTRA_BUILTIN_TEMPLATES.find((t) => t.id === templateId);
  return {
    key: choiceKey(templateId),
    label: extra?.name ?? TEMPLATE_DISPLAY_NAMES[templateId] ?? templateId,
    desc: extra?.desc ?? TEMPLATE_DESCS[templateId],
    templateId,
  };
}

/** Pilihan template: subjenisnya bila katalog memilikinya, selain itu
 * template-nya langsung (pola lama: yang tidak ditemukan difilter null). */
function templateOrSubtypeChoices(templateId: string): FunnelChoice[] {
  const subs = subtypeChoices(templateId);
  if (subs.length > 0) return subs;
  const single = templateChoice(templateId);
  return single ? [single] : [];
}

/** Gabungan pilihan template utuh (id yang belum ada di katalog difilter). */
function templateChoices(templateIds: string[]): FunnelChoice[] {
  return templateIds
    .map(templateChoice)
    .filter((c): c is FunnelChoice => c !== null);
}

/**
 * Pilihan langkah 2 per kategori — SESUAI desain yang di-ACC owner,
 * diperluas RISET-2 §6 agar template baru terjangkau dari "Mau bikin apa?":
 * - Surat dan Administrasi: subjenis template `surat` (dari TEMPLATE_META,
 *   bukan hardcode) + surat kuasa/tugas/keterangan, SPMK, addendum,
 *   permohonan PHO, pemberitahuan kahar, perpanjangan waktu, surat
 *   peringatan, somasi, instruksi kerja.
 * - Berita Acara: subjenis template `berita-acara` (PHO & FHO tampil
 *   lebih dulu, lalu pemeriksaan, opname, kesepakatan, tambah-kurang,
 *   serah-terima) + BAPP, MC-0, MC-100, BA musyawarah, BA klarifikasi.
 * - Laporan: Harian, Mingguan, K3 (K3 di Laporan sesuai keputusan owner —
 *   bukan di QC seperti pengelompokan katalog TEMPLATE_CATEGORY_BY_ID)
 *   + Notulen (subjenis PCM + bawaan).
 * - QC: Checklist QC saja.
 * - Rapat: Notulen Rapat saja.
 * - Penawaran dan Tender: Surat Penawaran (subjenis pemerintah/swasta
 *   bila katalog memilikinya; bisa dibuat langsung dari funnel — B1
 *   2026-12-03) + SPK, Kontrak, Pakta Integritas, Pernyataan Kesanggupan.
 *   Kartu info "Paket 19 dokumen tender" tetap tampil sebagai jalan ke
 *   wizard Tender (Dokumen Proyek) untuk paket lengkapnya.
 * - Pembayaran dan Termin (kategori baru RISET-2 §4.8): permohonan
 *   pembayaran, invoice termin, kuitansi, BAPP.
 * - Dokumen bebas: template `bebas`.
 * Template yang belum ada di TEMPLATE_META difilter (pola lama) — pilihan
 * muncul otomatis begitu template-nya masuk katalog.
 */
export function funnelChoicesFor(category: FunnelCategoryId): FunnelChoice[] {
  switch (category) {
    case 'surat-administrasi':
      return [
        ...subtypeChoices('surat'),
        ...templateChoices([
          'surat-kuasa',
          'surat-tugas',
          'surat-keterangan',
          'spmk',
          'addendum',
          'permohonan-pho',
          'pemberitahuan-kahar',
          'perpanjangan-waktu',
          'surat-peringatan',
          'somasi',
          'instruksi-kerja',
        ]),
      ];
    case 'berita-acara':
      return [
        ...subtypeChoicesOrdered('berita-acara', [
          'pho',
          'fho',
          'pemeriksaan',
          'opname',
          'kesepakatan',
          'tambah-kurang',
          'serah-terima',
        ]),
        ...templateChoices(['bapp', 'mc-0', 'mc-100', 'ba-musyawarah', 'ba-klarifikasi']),
      ];
    case 'laporan':
      return [
        ...templateChoices(['laporan-harian', 'laporan-mingguan', 'laporan-k3']),
        ...templateOrSubtypeChoices('notulen'),
      ];
    case 'qc-k3':
      return templateChoices(['checklist-qc']);
    case 'rapat':
      return templateOrSubtypeChoices('notulen');
    case 'penawaran-tender':
      return [
        ...templateOrSubtypeChoices('surat-penawaran'),
        ...templateChoices(['spk', 'kontrak', 'pakta-integritas', 'pernyataan-kesanggupan']),
      ];
    case 'pembayaran':
      return templateChoices(['permohonan-pembayaran', 'invoice-termin', 'kuitansi', 'bapp']);
    case 'bebas':
      return templateChoices(['bebas']);
    default:
      return [];
  }
}

/** Semua pilihan funnel (untuk validasi/tes) — unik per kunci: dokumen
 * yang tampil di dua kategori (Notulen di Laporan & Rapat, BAPP di Berita
 * Acara & Pembayaran) dihitung satu kali. */
export function allFunnelChoices(): FunnelChoice[] {
  const seen = new Set<string>();
  const out: FunnelChoice[] = [];
  for (const c of FUNNEL_CATEGORIES.flatMap((cat) => funnelChoicesFor(cat.id))) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(c);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Contoh prompt (teks revisi owner 2026-11-20 — JANGAN diubah tanpa   */
/* persetujuan owner). Hanya 10 dokumen yang punya contoh terverifikasi */
/* owner; dokumen lain TIDAK diberi contoh karangan — chip contoh      */
/* disembunyikan untuknya dan tombol ✨ AI tetap bekerja atas ketikan   */
/* pengguna sendiri.                                                   */
/* ------------------------------------------------------------------ */

export const FUNNEL_EXAMPLE_PROMPTS: Record<string, string> = {
  'surat:permohonan':
    'Mohon izin lembur pekerjaan pengecoran balok lantai 2 pada hari Sabtu karena jadwal pengecoran mundur 3 hari',
  'surat:pemberitahuan':
    'Pemberitahuan jadwal pemadaman listrik sementara pada hari Minggu untuk pekerjaan instalasi panel utama',
  'berita-acara:serah-terima':
    'Pekerjaan pemasangan atap baja ringan blok B selesai 100 persen dan siap diperiksa untuk diserahterimakan',
  'berita-acara:pemeriksaan':
    'Pemeriksaan hasil pekerjaan plesteran dinding lantai 1 bersama pengawas sebelum lanjut ke pengecatan',
  'laporan-harian':
    'Pemasangan bekisting kolom lantai 2 grid D sampai F, cuaca berawan, 15 pekerja, satu unit mixer rusak ringan',
  'laporan-mingguan':
    'Minggu ini progres pengecoran pelat lantai 2 mencapai 80 persen, pengiriman besi beton terlambat 2 hari',
  notulen:
    'Rapat koordinasi mingguan membahas keterlambatan pengiriman besi beton dan penyesuaian jadwal pengecoran',
  'checklist-qc':
    'Pemeriksaan mutu beton ready mix K-300 sebelum pengecoran pelat lantai 2',
  'surat:undangan':
    'Undangan rapat evaluasi progres bulanan untuk konsultan pengawas dan kontraktor pelaksana',
  'surat:penyampaian-laporan':
    'Penyampaian laporan progres mingguan ke-12 kepada pemilik proyek',
};

/** Contoh prompt untuk satu pilihan (undefined bila owner belum memberi contoh).
 * Contoh tingkat template (mis. 'notulen' dari revisi owner) tetap
 * terjangkau pilihan subjenisnya (notulen:rapat-umum / notulen:pcm). */
export function examplePromptFor(choice: FunnelChoice): string | undefined {
  return FUNNEL_EXAMPLE_PROMPTS[choice.key] ?? FUNNEL_EXAMPLE_PROMPTS[choice.templateId];
}

/* ------------------------------------------------------------------ */
/* Penyempurnaan prompt (tombol ✨ AI) — deterministik, tanpa AI.      */
/* ------------------------------------------------------------------ */

/**
 * Membingkai prompt ketikan pengguna menjadi prompt yang lebih lengkap dan
 * formal — persis perilaku mockup: "Buatkan {nama dokumen} berdasarkan
 * keterangan berikut: {prompt}. Susun dengan struktur lengkap dan bahasa
 * formal sesuai standar dokumen proyek."
 * Mengembalikan null bila prompt kosong (pemanggil mengisi contoh bila ada).
 * Sudah-ditingkatkan (diawali "Buatkan ") dikembalikan apa adanya.
 * Bila hasil bingkai melebihi 600 karakter, teks ASLI pengguna dikembalikan
 * apa adanya (dipotong di 600 bila inputnya sendiri melebihi batas) —
 * bingkai TIDAK BOLEH memotong isi pengguna (audit DocAI 2026-11-22:
 * slice hasil bingkai memangkas kata-kata pengguna sendiri saat prompt
 * panjang).
 */
export function enhanceFunnelPrompt(prompt: string, docLabel: string): string | null {
  const text = (prompt || '').trim();
  if (!text) return null;
  if (/^Buatkan\s/i.test(text)) return text.slice(0, FUNNEL_PROMPT_MAX);
  const framed =
    `Buatkan ${docLabel} berdasarkan keterangan berikut: ${text} ` +
    'Susun dengan struktur lengkap dan bahasa formal sesuai standar dokumen proyek.';
  if (framed.length <= FUNNEL_PROMPT_MAX) return framed;
  // Bingkai tidak muat: kembalikan teks asli, bukan bingkai terpotong.
  return text.slice(0, FUNNEL_PROMPT_MAX);
}

/* ------------------------------------------------------------------ */
/* Tanggal dokumen                                                     */
/* ------------------------------------------------------------------ */

/** Tanggal hari ini sebagai YYYY-MM-DD (nilai default input date). */
export function todayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format tanggal ISO (YYYY-MM-DD) menjadi "20 November 2026" (id-ID). */
export function formatFunnelDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!m) return isoDate || '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return isoDate;
  try {
    return dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return isoDate;
  }
}
