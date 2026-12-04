/**
 * AI DOKUMEN — Template & Variabel (Fase B4 Paper System + Perbaikan
 * Template Profesional).
 *
 * Satu struktur template menjadi sumber bagi: form input (field dinamis,
 * termasuk field bergantung subjenis), instruksi AI (scaffold + aiGuidance),
 * contoh dokumen profesional (sampleHtml, data dummy bertanda CONTOH), dan
 * ekspor (contoh memakai HTML yang sama dengan editor → paperModel →
 * PDF/DOCX, jadi tidak ada format terpisah yang bisa berbeda hasil).
 *
 * Aturan kejujuran (master prompt §2):
 * - Nomor dokumen, nama pihak, tanggal, nilai, dan persetujuan HANYA dari
 *   input pengguna; AI dilarang mengarang (lihat aiGuidance per template).
 * - Tidak ada nomor SNI/pasal/toleransi yang dikarang. Metadata `reference`
 *   membedakan acuan administrasi proyek, ketentuan kontrak, dan standar
 *   teknis; status verifikasinya dinyatakan apa adanya.
 * - Contoh dokumen adalah data dummy yang DITANDAI JELAS sebagai CONTOH dan
 *   tidak pernah menyatakan pekerjaan selesai/disertujui/lulus uji.
 *
 * Kompatibilitas: id 12 template lama tidak berubah; draf lama dan Template
 * Saya tetap berjalan (field/subtype/reference/sampleHtml semuanya opsional).
 */

import { terbilangIndo } from '../../export/exportDesignSystem';

export interface DocFieldDef {
  key: string;
  label: string;
  required?: boolean;
  type?: 'text' | 'date' | 'textarea' | 'select';
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  /** Bila diisi, field hanya tampil untuk subjenis-subjenis ini. */
  subtypeIds?: string[];
}

export type TemplateVerification = 'terverifikasi' | 'sebagian' | 'belum-terverifikasi';

/** Metadata acuan dokumen — dinyatakan jujur, tidak diklaim sebagai SNI. */
export interface TemplateReference {
  sourceName: string;
  /** Nomor dokumen/standar HANYA bila benar-benar ada & terverifikasi. */
  sourceRef?: string;
  verification: TemplateVerification;
  scope: string;
  reviewedAt: string;
}

export function referenceStatusLabel(v: TemplateVerification): string {
  return v === 'terverifikasi' ? 'Terverifikasi' : v === 'sebagian' ? 'Sebagian terverifikasi' : 'Belum terverifikasi';
}

/**
 * Kewajiban meterai dokumen (UU 10/2020 Bea Meterai):
 * - 'wajib': dokumen bermeterai (perjanjian/SPK/addendum, pernyataan, kuasa).
 * - 'tidak-wajib': surat biasa, penawaran, BA, invoice belum lunas.
 * - 'tergantung-nilai': wajib bila nilai dokumen > Rp5.000.000 (kuitansi).
 * Meterai BUKAN syarat sah perjanjian (Pasal 1320 KUHPerdata) — kekurangan
 * meterai diselesaikan dengan pemeteraian kemudian.
 */
export type MeteraiRequirement = 'wajib' | 'tidak-wajib' | 'tergantung-nilai';

export interface DocSubtype {
  id: string;
  label: string;
  /** Field tambahan khusus subjenis ini (di luar field dasar template). */
  fields?: DocFieldDef[];
  scaffold: string;
  aiGuidance?: string;
  sampleHtml: string;
  /** Menimpa meterai template induk bila diisi. */
  meterai?: MeteraiRequirement;
  /** Kode jenis untuk penomoran dokumen (mis. 'BAST'). */
  documentCode?: string;
  /** Id template/subjenis pendahulu rantai dokumen (peringatan rantai). */
  chainPredecessors?: string[];
}

export interface DocTemplateMeta {
  id: string;
  fields: DocFieldDef[];
  /** Instruksi struktur dokumen untuk AI (kerangka bagian). */
  scaffold: string;
  /** Larangan & aturan isi untuk AI (anti fakta karangan). */
  aiGuidance?: string;
  /** Metadata acuan + status verifikasi. */
  reference?: TemplateReference;
  /** Subjenis dengan field/scaffold/contoh sendiri. */
  subtypes?: DocSubtype[];
  /** Contoh dokumen lengkap (template tanpa subjenis). */
  sampleHtml?: string;
  /** Kewajiban meterai dokumen ini (sistem meterai RISET-2 §3). */
  meterai?: MeteraiRequirement;
  /** Kode jenis untuk penomoran dokumen (mis. 'BAPP', 'SPK'). */
  documentCode?: string;
  /** Id template/subjenis pendahulu rantai dokumen (peringatan rantai). */
  chainPredecessors?: string[];
}

/** Baris penanda wajib di awal setiap contoh dokumen. */
export const CONTOH_BANNER_HTML =
  '<p><strong>CONTOH</strong> — seluruh nama, nomor, tanggal, dan nilai pada dokumen ini adalah data dummy untuk menunjukkan struktur. Ganti dengan data sebenarnya sebelum dokumen dipakai secara resmi.</p>';

/** Resolusi template efektif untuk satu subjenis terpilih. */
export function resolveTemplate(meta: DocTemplateMeta, subtypeId?: string): DocTemplateMeta {
  const sub = meta.subtypes?.find((s) => s.id === subtypeId) ?? meta.subtypes?.[0];
  if (!sub) return meta;
  const activeId = sub.id;
  // Field subjenis aktif kehilangan penanda subtypeIds-nya: pada template
  // hasil resolusi field itu berlaku tanpa syarat (divalidasi & dirender).
  const fields = [
    ...meta.fields
      .filter((f) => !f.subtypeIds || f.subtypeIds.includes(activeId))
      .map((f) => {
        const { subtypeIds: _drop, ...rest } = f;
        return rest;
      }),
    ...(sub.fields ?? []),
  ];
  return {
    id: meta.id,
    fields,
    scaffold: sub.scaffold,
    aiGuidance: [meta.aiGuidance, sub.aiGuidance].filter(Boolean).join(' '),
    reference: meta.reference,
    sampleHtml: sub.sampleHtml,
    meterai: sub.meterai ?? meta.meterai,
    documentCode: sub.documentCode ?? meta.documentCode,
    chainPredecessors: sub.chainPredecessors ?? meta.chainPredecessors,
  };
}

export function subtypeLabel(meta: DocTemplateMeta, subtypeId?: string): string {
  const sub = meta.subtypes?.find((s) => s.id === subtypeId) ?? meta.subtypes?.[0];
  return sub?.label ?? '';
}

/* ------------------------------------------------------------------ */
/* Field bersama                                                       */
/* ------------------------------------------------------------------ */

const F_NOMOR: DocFieldDef = { key: 'nomorDokumen', label: 'Nomor Dokumen', required: true, placeholder: 'mis. 012/BA/X/2026' };
const F_TANGGAL: DocFieldDef = { key: 'tanggalDokumen', label: 'Tanggal Dokumen', required: true, type: 'date' };
const F_LOKASI: DocFieldDef = { key: 'lokasi', label: 'Lokasi Pekerjaan', placeholder: 'Alamat / lokasi proyek' };
const F_PIHAK1: DocFieldDef = { key: 'pihakPertama', label: 'Pihak Pertama (nama & jabatan)', placeholder: 'mis. PT ABC — Direktur Proyek' };
const F_PIHAK2: DocFieldDef = { key: 'pihakKedua', label: 'Pihak Kedua (nama & jabatan)', placeholder: 'mis. CV XYZ — Site Manager' };
const F_NOKONTRAK: DocFieldDef = { key: 'nomorKontrak', label: 'Nomor Kontrak / SPK (bila ada)', placeholder: 'Nomor kontrak yang menjadi dasar dokumen' };

/** Sifat surat (tata naskah dinas): tampil pada surat resmi. */
const F_SIFAT: DocFieldDef = {
  key: 'sifatSurat', label: 'Sifat Surat', type: 'select',
  options: [
    { value: 'biasa', label: 'Biasa' },
    { value: 'segera', label: 'Segera' },
    { value: 'rahasia', label: 'Rahasia' },
  ],
};

/**
 * Komparisi terstruktur — identitas + dasar kewenangan bertindak para pihak
 * (RISET-2 §2, parsial-3 §D). Dipakai template kontrak/SPK/BA/kuasa.
 * Semua opsional: nilai yang kosong ditandai [ISI: …] oleh AI, tidak dikarang.
 */
const F_BENTUK_BADAN: DocFieldDef = {
  key: 'bentukBadan', label: 'Bentuk Badan Pihak Penandatangan', type: 'select',
  options: [
    { value: 'pt', label: 'PT (Perseroan Terbatas)' },
    { value: 'cv', label: 'CV (Perseroan Komanditer)' },
    { value: 'firma', label: 'Firma' },
    { value: 'perorangan', label: 'Perorangan' },
    { value: 'instansi', label: 'Instansi Pemerintah' },
    { value: 'kso', label: 'KSO (Kerja Sama Operasi)' },
  ],
};
const F_KEDUDUKAN: DocFieldDef = { key: 'kedudukan', label: 'Kedudukan / Alamat Badan', placeholder: 'Kota kedudukan & alamat lengkap sesuai akta/NIB' };
const F_NIB: DocFieldDef = { key: 'nib', label: 'NIB (Nomor Induk Berusaha)', placeholder: 'Nomor NIB dari data perusahaan' };
const F_NPWP: DocFieldDef = { key: 'npwp', label: 'NPWP', placeholder: 'Nomor NPWP badan/orang' };
const F_DASAR_KEWENANGAN: DocFieldDef = {
  key: 'dasarKewenangan', label: 'Dasar Kewenangan Bertindak', type: 'select',
  options: [
    { value: 'direksi', label: 'Direksi sesuai anggaran dasar (akta + SK Kemenkumham)' },
    { value: 'surat-kuasa', label: 'Berdasarkan surat kuasa bernomor' },
    { value: 'sk-penunjukan', label: 'Berdasarkan SK pengangkatan/penunjukan' },
    { value: 'diri-sendiri', label: 'Untuk dan atas nama diri sendiri' },
  ],
};
const F_NOMOR_KUASA: DocFieldDef = { key: 'nomorKuasa', label: 'Nomor & Tanggal Surat Kuasa / SK (bila berlaku)', placeholder: 'mis. Surat Kuasa No. 12/SK/2026 tanggal 3 Desember 2026' };

/** Set field komparisi bersama (kontrak/SPK/BA/kuasa). */
const KOMPARISI_FIELDS: DocFieldDef[] = [F_BENTUK_BADAN, F_KEDUDUKAN, F_NIB, F_NPWP, F_DASAR_KEWENANGAN, F_NOMOR_KUASA];

/** Instruksi komparisi untuk scaffold/aiGuidance template berpara pihak. */
const KOMPARISI_SCAFFOLD =
  'Komparisi para pihak WAJIB memuat: nama penandatangan, jabatan, bentuk badan (PT/CV/firma/perorangan/instansi/KSO), kedudukan & alamat, NIB dan NPWP (bila badan usaha), serta dasar kewenangan bertindak — PT: direksi sesuai anggaran dasar (akta pendirian + SK Kemenkumham + perubahan terakhir) atau surat kuasa bernomor; CV: pesero pengurus; instansi: NIP + SK pengangkatan; KSO: perusahaan utama (lead firm) + porsi keikutsertaan modal + tanggung jawab bersama; perorangan: NIK. Tutup tiap komparisi dengan "selanjutnya disebut …" dan pakai sebutan itu konsisten di seluruh dokumen (PIHAK PERTAMA/KEDUA untuk umum & swasta; PIHAK KESATU/KEDUA hanya mode pemerintah formal — jangan dicampur).';

const KOMPARISI_GUIDANCE =
  'Dasar kewenangan, nomor akta, SK Kemenkumham, NIB, NPWP, dan nomor surat kuasa HANYA dari field/input pengguna; bila kosong tulis [ISI: dasar kewenangan] — jangan mengarang nomor akta/SK/NIB/NPWP.';

/** Panduan meterai bersama untuk dokumen wajib meterai. */
const METERAI_GUIDANCE =
  'Dokumen ini bermeterai Rp10.000 per rangkap (UU 10/2020). Tanda tangan pihak yang dibebani meterai dibubuhkan melintasi sebagian meterai tempel beserta tanggal penandatanganan; untuk e-Meterai Peruri, ruang e-Meterai disediakan berdampingan dengan tanda tangan (tidak menimpa kode QR) dan dibubuhkan sebelum tanda tangan elektronik tersertifikasi. Meterai bukan syarat sah perjanjian — jangan menyatakan dokumen tidak sah tanpa meterai.';

const REF_RISET2: TemplateReference = {
  sourceName: 'Praktik administrasi & kontrak konstruksi Indonesia; model dokumen pengadaan LKPP (PerLKPP 12/2021) dan kerangka UU 2/2017 tentang Jasa Konstruksi',
  verification: 'sebagian',
  scope: 'Format administrasi/kontrak — BUKAN format yang diatur SNI. Klausul & ambang mengikuti ketentuan kontrak dan regulasi pengadaan yang berlaku; ambang SPK-vs-perjanjian berubah oleh Perpres 46/2025 — verifikasi berkala ke JDIH LKPP. Dokumen akhir wajib disesuaikan dengan kontrak dan ditinjau pihak berwenang.',
  reviewedAt: '2026-12-04',
};

const REVIEWED = '2026-10-22';
const REF_ADMIN: TemplateReference = {
  sourceName: 'Praktik administrasi proyek konstruksi Indonesia (dokumen berbasis kontrak/SPK)',
  verification: 'sebagian',
  scope: 'Format administrasi — BUKAN format yang diatur SNI. Struktur mengikuti praktik umum administrasi proyek dan harus disesuaikan dengan dokumen kontrak, ketentuan instansi, dan SOP organisasi.',
  reviewedAt: REVIEWED,
};

/* ------------------------------------------------------------------ */
/* Pembangun contoh (data dummy, bertanda CONTOH)                      */
/* ------------------------------------------------------------------ */

/**
 * Blok tanda tangan profesional: label pihak, ruang tanda tangan, nama
 * terang bergaris bawah, dan jabatan. Bila `meterai` true, ditambah
 * instruksi pembubuhan meterai (tanda tangan melintasi meterai tempel +
 * tanggal; e-Meterai berdampingan, tidak menimpa QR).
 */
const TTD2 = (kiri: string, kanan: string, opts?: { meterai?: boolean }): string => {
  const sel = (label: string): string =>
    `${label}<br><br><br><br><u>( Nama terang )</u><br>Jabatan: [ISI: jabatan penandatangan]`;
  // Satu penandatangan (kanan kosong/'&nbsp;'): sel kanan dibiarkan
  // kosong — sebelumnya sel hantu ikut menggambar "( Nama terang )"
  // kedua sehingga blok tanda tangan tampak dobel (cacat Push #27).
  const kananKosong = kanan.trim() === '' || kanan.trim() === '&nbsp;';
  const instruksi = opts?.meterai
    ? '<p><em>Meterai Rp10.000: tanda tangan dibubuhkan melintasi sebagian meterai tempel beserta tanggal penandatanganan. Bila memakai e-Meterai Peruri, sediakan ruang e-Meterai di samping tanda tangan (tidak menimpa kode QR) dan bubuhkan sebelum tanda tangan elektronik tersertifikasi.</em></p>'
    : '';
  return `<table><tbody><tr><td>${sel(kiri)}</td><td>${kananKosong ? '&nbsp;' : sel(kanan)}</td></tr></tbody></table>${instruksi}`;
};

/** Blok tanda tangan dua pihak + dua orang saksi (kontrak/SPK/pernyataan). */
const TTD_SAKSI = (kiri: string, kanan: string, opts?: { meterai?: boolean }): string =>
  TTD2(kiri, kanan, opts) +
  '<p>Saksi-saksi:</p><table><tbody><tr><td>Saksi 1<br><br><br><br><u>( Nama terang )</u><br>Jabatan: [ISI: jabatan saksi 1]</td><td>Saksi 2<br><br><br><br><u>( Nama terang )</u><br>Jabatan: [ISI: jabatan saksi 2]</td></tr></tbody></table>';

/** Blok tanda tangan serah terima: Pemberi Tugas, Penyedia, Pengawas (Mengetahui). */
const TTD3_ST = (pemberiTugas: string, penyedia: string, pengawas: string): string => {
  const sel = (label: string): string =>
    `${label}<br><br><br><br><u>( Nama terang )</u><br>Jabatan: [ISI: jabatan penandatangan]`;
  return `<table><tbody><tr><td>${sel(pemberiTugas)}</td><td>${sel(penyedia)}</td><td>${sel(pengawas)}</td></tr></tbody></table>`;
};

function baSample(o: {
  judul: string;
  nomor: string;
  uraianJudul: string;
  uraian: string;
  tabel?: string;
  catatan: string;
}): string {
  return [
    CONTOH_BANNER_HTML,
    `<h1 style="text-align: center">${o.judul}</h1>`,
    `<p style="text-align: center">Nomor: ${o.nomor}</p>`,
    '<p>Pada hari ini, Kamis, tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026), bertempat di lokasi Proyek Pembangunan Rumah Tinggal 2 Lantai (contoh), kami yang bertanda tangan di bawah ini:</p>',
    '<p><strong>PIHAK PERTAMA</strong> — A. Contoh, ST, Site Manager PT Contoh Konstruksi, bertindak untuk dan atas nama kontraktor pelaksana.</p>',
    '<p><strong>PIHAK KEDUA</strong> — B. Teladan, ST, Pengawas Lapangan PT Contoh Konsultan, bertindak untuk dan atas nama konsultan pengawas.</p>',
    '<h2>A. Dasar Pelaksanaan</h2>',
    '<ol><li>Kontrak/SPK Nomor 045/SPK/CONTOH/X/2026 (dummy).</li><li>Gambar kerja dan spesifikasi teknis yang disetujui para pihak.</li><li>Instruksi lapangan yang tercatat pada laporan harian terkait.</li></ol>',
    '<h2>B. Maksud dan Tujuan</h2>',
    `<p>Berita acara ini dibuat untuk mencatat secara tertulis ${o.uraianJudul} agar menjadi acuan administrasi para pihak.</p>`,
    `<h2>C. ${o.uraianJudul.charAt(0).toUpperCase() + o.uraianJudul.slice(1)}</h2>`,
    o.uraian,
    o.tabel ?? '',
    '<h2>D. Catatan dan Tindak Lanjut</h2>',
    `<p>${o.catatan}</p>`,
    '<h2>E. Penutup</h2>',
    '<p>Berita acara ini dibuat dengan sebenarnya berdasarkan pemeriksaan/pengukuran bersama di lapangan dan ditandatangani para pihak untuk dipergunakan sebagaimana mestinya. Status penerimaan akhir pekerjaan mengikuti keputusan pihak yang berwenang sesuai kontrak.</p>',
    '<p>Lampiran: dokumentasi foto lapangan dan daftar periksa terkait (bila ada).</p>',
    '<p style="text-align: center">Dibuat di lokasi proyek, pada tanggal tersebut di atas.</p>',
    TTD2('PIHAK PERTAMA<br>PT Contoh Konstruksi', 'PIHAK KEDUA<br>PT Contoh Konsultan'),
  ].join('');
}

/**
 * Contoh BA Serah Terima (PHO/FHO) dengan struktur pihak yang benar:
 * PIHAK PERTAMA = Pemberi Tugas/PPK, PIHAK KEDUA = Penyedia,
 * Pengawas = Mengetahui/pemeriksa (RISET-2 §4 butir 2–3).
 */
function baSampleST(o: {
  judul: string;
  nomor: string;
  /** 'pho' = serah terima pertama; 'fho' = serah terima akhir. */
  jenis: 'pho' | 'fho';
}): string {
  const pho = o.jenis === 'pho';
  const punchList =
    '<table><tbody><tr><th>No</th><th>Lokasi</th><th>Uraian Cacat/Kekurangan</th><th>Tenggat Perbaikan</th><th>Status</th></tr>' +
    '<tr><td>1</td><td>Ruang contoh lantai 1, as B–C (contoh)</td><td>Perapihan cat dinding belum rata (contoh)</td><td>[ISI: tanggal tenggat]</td><td>Belum selesai</td></tr>' +
    '<tr><td>2</td><td>[ISI: lokasi berikutnya — kosongkan bila tidak ada]</td><td>—</td><td>—</td><td>—</td></tr></tbody></table>';
  const isiPho = [
    '<h2>C. Pernyataan Penyelesaian Pekerjaan</h2>',
    '<p>PIHAK KEDUA menyatakan pekerjaan telah selesai 100% (seratus persen) pada tanggal [ISI: tanggal selesai aktual] dan hasil pekerjaan dapat dimanfaatkan sesuai fungsinya. Pernyataan ini berdasarkan hasil pemeriksaan bersama; cacat/kekurangan minor yang masih terbuka dicatat pada daftar periksa (punch list) dan tidak dianggap telah diterima sempurna.</p>',
    '<p>Keterlambatan: pekerjaan selesai [ISI: jumlah hari keterlambatan — tulis 0 bila tepat waktu] hari kalender melewati batas waktu kontraktual (termasuk perpanjangan sah bila ada). Denda keterlambatan dihitung sebesar 1‰ (satu permil) per hari kalender dari nilai kontrak/bagian kontrak sebelum PPN dikali jumlah hari keterlambatan, dan dicatat pada perhitungan pembayaran termin akhir.</p>',
    '<h2>D. Daftar Cacat dan Kekurangan (Punch List)</h2>',
    '<p>Daftar berikut wajib diperbaiki PIHAK KEDUA paling lambat pada tenggat masing-masing butir dan diperiksa ulang bersama:</p>',
    punchList,
    '<h2>E. Masa Pemeliharaan dan Retensi</h2>',
    '<p>Masa pemeliharaan terhitung sejak tanggal Berita Acara ini sampai dengan tanggal [ISI: tanggal akhir masa pemeliharaan] ([ISI: durasi masa pemeliharaan, mis. 6 (enam) bulan]). Selama masa pemeliharaan PIHAK KEDUA wajib memperbaiki cacat dan kekurangan yang timbul akibat pelaksanaan pekerjaan.</p>',
    '<p>Skema pengamanan pemeliharaan: Retensi sebesar 5% (lima persen) dari nilai kontrak ditahan sampai serah terima akhir, ATAU diganti Jaminan Pemeliharaan sebesar 5% (lima persen) — pilih satu sesuai field skema retensi; pembayaran termin akhir mengikuti skema yang dipilih (95% dengan retensi, atau 100% dengan jaminan pemeliharaan).</p>',
    '<h2>F. Daftar Dokumen Serah Terima</h2>',
    '<ol><li>Gambar terlaksana (as-built drawing).</li><li>Manual operasi dan pemeliharaan (O&amp;M manual).</li><li>Kartu garansi peralatan dan suku cadang (bila ada).</li><li>Hasil pengujian mutu laboratorium dan uji fungsi.</li><li>Kunci dan perlengkapan bangunan yang diserahkan.</li><li>Laporan akhir pelaksanaan pekerjaan.</li></ol>',
    '<p>Sejak Berita Acara ini ditandatangani, pemanfaatan hasil pekerjaan beralih kepada PIHAK PERTAMA; risiko kerusakan akibat cacat pekerjaan tetap menjadi tanggung jawab PIHAK KEDUA selama masa pemeliharaan.</p>',
  ].join('');
  const isiFho = [
    '<h2>C. Hasil Pemeriksaan Akhir Masa Pemeliharaan</h2>',
    '<p>Masa pemeliharaan berakhir pada tanggal [ISI: tanggal akhir masa pemeliharaan] berdasarkan Berita Acara Serah Terima Pertama (PHO) Nomor [ISI: nomor BAST PHO]. Pemeriksaan akhir dilakukan bersama terhadap seluruh butir punch list dan cacat yang timbul selama masa pemeliharaan, dengan hasil sebagai berikut:</p>',
    punchList,
    '<p>PIHAK KEDUA menyatakan seluruh cacat dan kekurangan telah selesai diperbaiki, kecuali butir yang dinyatakan belum selesai pada tabel di atas.</p>',
    '<h2>D. Perhitungan Pelepasan Retensi</h2>',
    '<table><tbody><tr><th>No</th><th>Uraian</th><th>Nilai (Rp)</th></tr>' +
      '<tr><td>1</td><td>Retensi yang ditahan (5% nilai kontrak)</td><td>[ISI: nilai retensi]</td></tr>' +
      '<tr><td>2</td><td>Potongan biaya perbaikan oleh pemilik akibat kelalaian penyedia (bila ada)</td><td>[ISI: nilai potongan — tulis 0 bila tidak ada]</td></tr>' +
      '<tr><td>3</td><td>Denda keterlambatan yang belum terbayar (bila ada)</td><td>[ISI: nilai denda — tulis 0 bila tidak ada]</td></tr>' +
      '<tr><td>4</td><td><strong>Retensi bersih yang dibayarkan</strong> (1 − 2 − 3)</td><td>[ISI: retensi bersih]</td></tr></tbody></table>',
    '<p>Retensi bersih dibayarkan dan/atau jaminan pemeliharaan dilepaskan paling lambat 14 (empat belas) hari kerja sejak Berita Acara ini ditandatangani.</p>',
    '<h2>E. Masa Pertanggungan Kegagalan Bangunan</h2>',
    '<p>Serah terima akhir ini tidak menghapus tanggung jawab PIHAK KEDUA atas kegagalan bangunan selama masa pertanggungan sesuai ketentuan peraturan perundang-undangan (paling lama 10 (sepuluh) tahun sesuai umur konstruksi), terhitung sejak tanggal [ISI: tanggal mulai masa pertanggungan].</p>',
  ].join('');
  return [
    CONTOH_BANNER_HTML,
    `<h1 style="text-align: center">${o.judul}</h1>`,
    `<p style="text-align: center">Nomor: ${o.nomor}</p>`,
    '<p>Pada hari ini, Kamis, tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026), bertempat di lokasi Proyek Pembangunan Rumah Tinggal 2 Lantai (contoh), kami yang bertanda tangan di bawah ini:</p>',
    '<p><strong>PIHAK PERTAMA</strong> — A. Contoh, ST, Pejabat Pembuat Komitmen (PPK) selaku Pemberi Tugas, bertindak untuk dan atas nama pemberi tugas berdasarkan surat keputusan pengangkatan (contoh).</p>',
    '<p><strong>PIHAK KEDUA</strong> — B. Teladan, ST, Direktur PT Contoh Konstruksi selaku Penyedia, bertindak untuk dan atas nama penyedia pekerjaan.</p>',
    '<p><strong>MENGETAHUI</strong> — Pengawas Lapangan PT Contoh Konsultan selaku konsultan pengawas/pemeriksa hasil pekerjaan.</p>',
    '<h2>A. Dasar Pelaksanaan</h2>',
    '<ol><li>Kontrak/SPK Nomor 045/SPK/CONTOH/X/2026 (dummy) beserta addendumnya bila ada.</li><li>Surat Perintah Mulai Kerja (SPMK) terkait.</li><li>Berita Acara Pemeriksaan Hasil Pekerjaan beserta punch list (nomor dan tanggal dari data pengguna).</li><li>Surat permohonan serah terima dari Penyedia (untuk PHO).</li></ol>',
    '<h2>B. Data Kontrak</h2>',
    '<p>Nama Pekerjaan: Pembangunan Rumah Tinggal 2 Lantai (contoh)<br>Nomor Kontrak: 045/SPK/CONTOH/X/2026 (dummy)<br>Nilai Kontrak Akhir: [ISI: nilai kontrak akhir]<br>Jangka Waktu Pelaksanaan: [ISI: jangka waktu pelaksanaan]<br>Tanggal SPMK: [ISI: tanggal SPMK]</p>',
    pho ? isiPho : isiFho,
    `<h2>${pho ? 'G' : 'F'}. Penutup</h2>`,
    `<p>Demikian Berita Acara Serah Terima ${pho ? 'Pertama (PHO)' : 'Akhir (FHO)'} ini dibuat dengan sebenarnya dalam rangkap secukupnya untuk dipergunakan sebagaimana mestinya. Status penerimaan akhir pekerjaan mengikuti keputusan pihak yang berwenang sesuai kontrak.</p>`,
    '<p>Lampiran: punch list, hasil uji mutu, dan dokumentasi foto (bila ada).</p>',
    '<p style="text-align: center">Dibuat di lokasi proyek, pada tanggal tersebut di atas.</p>',
    TTD3_ST('PIHAK PERTAMA<br>Pemberi Tugas/PPK', 'PIHAK KEDUA<br>Penyedia', 'MENGETAHUI<br>Pengawas Lapangan'),
  ].join('');
}

function suratSample(o: {
  perihal: string;
  tujuan: string;
  isi: string;
  tembusan?: string;
  /** Lampiran yang benar-benar ada, mis. '1 (satu) berkas'. Tanpa lampiran baris Lampiran tidak ditulis. */
  lampiran?: string;
  nomor?: string;
}): string {
  return [
    CONTOH_BANNER_HTML,
    '<p>Nomor: ' + (o.nomor ?? '021/SRT/CONTOH/X/2026') +
      (o.lampiran ? '<br>Lampiran: ' + o.lampiran : '') +
      '<br>Sifat: Biasa<br>Perihal: ' + o.perihal + '</p>',
    '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
    `<p>Yth.<br><strong>${o.tujuan}</strong><br>di Tempat</p>`,
    '<p>Dengan hormat,</p>',
    o.isi,
    '<p>Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.</p>',
    '<p>Hormat kami,<br><strong>PT Contoh Konstruksi</strong></p>',
    TTD2('C. Pemimpin, ST<br>Project Manager', '&nbsp;'),
    o.tembusan ? `<p>Tembusan: ${o.tembusan}</p>` : '',
  ].join('');
}

/* ------------------------------------------------------------------ */
/* Template bawaan                                                     */
/* ------------------------------------------------------------------ */

const BA_SCAFFOLD_INTI =
  'Struktur: judul BERITA ACARA, nomor & tanggal, pembuka (hari/tanggal/waktu/lokasi, nama proyek & nomor kontrak bila ada), identitas PIHAK PERTAMA dan PIHAK KEDUA (nama, jabatan, kapasitas), dasar pelaksanaan, maksud & tujuan, uraian hasil, tabel hasil bila relevan, catatan/kekurangan/tindak lanjut, pernyataan penutup, blok tanda tangan kedua pihak, keterangan lampiran.';

export const TEMPLATE_META: Record<string, DocTemplateMeta> = {
  'berita-acara': {
    id: 'berita-acara',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'waktu', label: 'Waktu (jam)', placeholder: 'mis. 10.00 WIB' },
      F_LOKASI, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'dasarPelaksanaan', label: 'Dasar Pelaksanaan / Referensi Kontrak', type: 'textarea', placeholder: 'Dasar kontrak, instruksi, atau kesepakatan yang melandasi berita acara' },
      { key: 'masaPemeliharaan', label: 'Masa Pemeliharaan (khusus serah terima)', subtypeIds: ['serah-terima', 'pho', 'fho'], placeholder: 'mis. 180 hari kalender sejak serah terima' },
      { key: 'hariKeterlambatan', label: 'Hari Keterlambatan (PHO — 0 bila tepat waktu)', subtypeIds: ['pho', 'serah-terima'], placeholder: 'mis. 5' },
      { key: 'tanggalMulaiPemeliharaan', label: 'Tanggal Mulai Masa Pemeliharaan (PHO)', type: 'date', subtypeIds: ['pho', 'serah-terima'] },
      { key: 'durasiPemeliharaanBulan', label: 'Durasi Masa Pemeliharaan (bulan)', subtypeIds: ['pho', 'serah-terima'], placeholder: 'mis. 6' },
      {
        key: 'skemaRetensi', label: 'Skema Retensi / Jaminan Pemeliharaan (PHO)', type: 'select', subtypeIds: ['pho', 'serah-terima'],
        options: [
          { value: 'retensi-5', label: 'Retensi 5% ditahan sampai FHO' },
          { value: 'jaminan-pemeliharaan-5', label: 'Jaminan Pemeliharaan 5% pengganti retensi' },
        ],
      },
      { key: 'nomorBaPemeriksaan', label: 'Nomor BA Pemeriksaan Pendahulu', subtypeIds: ['pho', 'fho', 'serah-terima'], placeholder: 'Nomor BA pemeriksaan hasil pekerjaan' },
      { key: 'nomorBastPho', label: 'Nomor BAST PHO (FHO)', subtypeIds: ['fho'], placeholder: 'Nomor Berita Acara Serah Terima Pertama' },
      { key: 'potonganPerbaikanPemilik', label: 'Potongan Biaya Perbaikan oleh Pemilik (FHO, Rp)', subtypeIds: ['fho'], placeholder: 'Kosongkan/0 bila tidak ada' },
      { key: 'periode', label: 'Periode Opname', required: true, subtypeIds: ['opname'], placeholder: 'mis. 1–31 Oktober 2026' },
      ...KOMPARISI_FIELDS,
    ],
    scaffold: BA_SCAFFOLD_INTI + ' ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'DILARANG menyatakan pekerjaan telah diterima sempurna, volume telah disetujui, atau pembayaran berhak diproses kecuali pengguna menyatakannya secara eksplisit dalam input. Hasil pemeriksaan/pengukuran ditulis apa adanya, termasuk kekurangan dan selisih. Nama pihak, nomor kontrak, dan tanggal hanya dari DATA DOKUMEN/input pengguna. ' + KOMPARISI_GUIDANCE,
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'BA',
    subtypes: [
      {
        id: 'pho',
        label: 'Berita Acara Serah Terima Pertama (PHO)',
        documentCode: 'BAST',
        chainPredecessors: ['berita-acara:pemeriksaan'],
        scaffold:
          'Struktur BA SERAH TERIMA PERTAMA (PHO): judul & nomor, pembuka hari/tanggal terbilang + lokasi, para pihak dengan struktur serah terima yang benar — PIHAK PERTAMA = Pemberi Tugas/PPK, PIHAK KEDUA = Penyedia, Pengawas = Mengetahui/pemeriksa — dasar (kontrak + addendum, SPMK, surat permohonan PHO penyedia, BA Pemeriksaan Hasil Pekerjaan), data kontrak (nama pekerjaan, nomor kontrak, nilai kontrak akhir, jangka waktu, tanggal SPMK), pernyataan pekerjaan selesai 100% + tanggal selesai aktual, pencatatan keterlambatan: jumlah hari keterlambatan dari field + denda 1‰ (satu permil) per hari kalender dari nilai kontrak/bagian kontrak sebelum PPN, hasil pemeriksaan bersama (kesesuaian spesifikasi, gambar, mutu/uji fungsi), punch list WAJIB berkolom No | Lokasi | Uraian Cacat/Kekurangan | Tenggat Perbaikan | Status (lokasi spesifik per ruang/as/STA, bukan generik), penetapan masa pemeliharaan: tanggal mulai (field tanggalMulaiPemeliharaan, lazimnya tanggal BA ini) + durasi bulan (field durasiPemeliharaanBulan) + tanggal akhir dinyatakan tegas, skema pengamanan pemeliharaan sesuai field skemaRetensi (Retensi 5% ditahan s.d. FHO ATAU Jaminan Pemeliharaan 5% pengganti retensi; pembayaran 95% dengan retensi atau 100% dengan jaminan), daftar dokumen serah terima (as-built drawing, manual O&M, kartu garansi, hasil uji mutu, kunci, suku cadang, laporan akhir), peralihan pemanfaatan & risiko, penutup rangkap, tanda tangan Pemberi Tugas + Penyedia + Pengawas Mengetahui. ' + KOMPARISI_SCAFFOLD,
        aiGuidance:
          'Pernyataan selesai 100% HANYA bila pengguna menyatakannya; cacat mayor yang mengganggu fungsi utama berarti PHO ditunda — catat apa adanya, jangan memaksakan serah terima. Hari keterlambatan, tanggal masa pemeliharaan, nilai retensi/jaminan, dan nomor BA pendahulu HANYA dari field/input pengguna; bila kosong tandai [ISI: …]. Punch list tanpa lokasi & tenggat tidak dapat ditagih — lengkapi dari data pengguna, jangan mengarang lokasi/tenggat.',
        sampleHtml: baSampleST({ judul: 'BERITA ACARA SERAH TERIMA PERTAMA (PHO)', nomor: '001/BAST-PHO/CONTOH/X/2026', jenis: 'pho' }),
      },
      {
        id: 'fho',
        label: 'Berita Acara Serah Terima Akhir (FHO)',
        documentCode: 'BAST',
        chainPredecessors: ['berita-acara:pho'],
        scaffold:
          'Struktur BA SERAH TERIMA AKHIR (FHO): judul & nomor, pembuka hari/tanggal terbilang + lokasi, para pihak (PIHAK PERTAMA = Pemberi Tugas/PPK, PIHAK KEDUA = Penyedia, Pengawas = Mengetahui), dasar (kontrak, BAST PHO dari field nomorBastPho, berakhirnya masa pemeliharaan), hasil pemeriksaan akhir: status tiap butir punch list (selesai/belum) + cacat baru selama pemeliharaan dan tindak lanjutnya, pernyataan cacat dan kekurangan telah selesai diperbaiki (kecuali butir yang dinyatakan belum selesai), perhitungan pelepasan retensi berkolom Uraian | Nilai: retensi ditahan − potongan biaya perbaikan oleh pemilik akibat kelalaian penyedia (field potonganPerbaikanPemilik) − denda belum terbayar = retensi bersih, pelepasan retensi/jaminan pemeliharaan paling lambat 14 hari kerja sejak BA ditandatangani, catatan masa pertanggungan kegagalan bangunan (paling lama 10 tahun sesuai umur konstruksi; FHO tidak menghapusnya) + tanggal mulai masa pertanggungan dinyatakan tegas, penutup rangkap, tanda tangan tiga pihak. ' + KOMPARISI_SCAFFOLD,
        aiGuidance:
          'Nilai retensi, potongan perbaikan pemilik, dan denda HANYA dari field/input pengguna; retensi bersih = retensi − potongan − denda, hitung hanya dari angka yang diberikan pengguna dan tampilkan rumusnya — bila angka belum diberikan tandai [ISI: …], jangan mengarang nilai. Jangan menyatakan penyedia bebas dari tanggung jawab kegagalan bangunan.',
        sampleHtml: baSampleST({ judul: 'BERITA ACARA SERAH TERIMA AKHIR (FHO)', nomor: '002/BAST-FHO/CONTOH/X/2026', jenis: 'fho' }),
      },
      {
        id: 'serah-terima',
        label: 'Berita Acara Serah Terima Pekerjaan',
        documentCode: 'BAST',
        chainPredecessors: ['berita-acara:pemeriksaan'],
        scaffold:
          'Alias kompatibel draf lama — diarahkan ke struktur PHO: struktur pihak serah terima yang benar (PIHAK PERTAMA = Pemberi Tugas/PPK, PIHAK KEDUA = Penyedia, Pengawas = Mengetahui), pernyataan selesai 100% bila dinyatakan pengguna, pencatatan keterlambatan + denda 1‰ per hari, punch list berkolom No | Lokasi | Uraian Cacat/Kekurangan | Tenggat Perbaikan | Status, masa pemeliharaan mulai–akhir dinyatakan tegas (field tanggal mulai + durasi bulan), skema Retensi 5% vs Jaminan Pemeliharaan 5% sesuai field skemaRetensi, daftar dokumen serah terima, penutup, tanda tangan tiga pihak. ' + KOMPARISI_SCAFFOLD,
        aiGuidance:
          'Pernyataan selesai 100% HANYA bila pengguna menyatakannya. Hari keterlambatan, masa pemeliharaan, dan nilai retensi HANYA dari field/input pengguna; bila kosong tandai [ISI: …].',
        sampleHtml: baSampleST({ judul: 'BERITA ACARA SERAH TERIMA PEKERJAAN', nomor: '001/BAST/CONTOH/X/2026', jenis: 'pho' }),
      },
      {
        id: 'pemeriksaan',
        label: 'Berita Acara Pemeriksaan Pekerjaan',
        scaffold: BA_SCAFFOLD_INTI + ' Khusus pemeriksaan: tabel hasil pemeriksaan per item (item yang diperiksa, hasil pemeriksaan, keterangan), temuan ketidaksesuaian bila ada, dan rekomendasi tindak lanjut beserta penanggung jawabnya.',
        sampleHtml: baSample({
          judul: 'BERITA ACARA PEMERIKSAAN PEKERJAAN',
          nomor: '002/BAP/CONTOH/X/2026',
          uraianJudul: 'hasil pemeriksaan pekerjaan',
          uraian:
            '<p>Pemeriksaan dilakukan bersama terhadap item pekerjaan berikut. Hasil ditulis berdasarkan pengamatan dan pengukuran di lapangan pada saat pemeriksaan.</p>' +
            '<table><tbody><tr><th>No</th><th>Item yang Diperiksa</th><th>Hasil Pemeriksaan</th><th>Keterangan</th></tr><tr><td>1</td><td>Posisi dan dimensi kolom lantai 1 (contoh)</td><td>Sesuai gambar kerja terpasang</td><td>Diukur bersama di lapangan</td></tr><tr><td>2</td><td>Permukaan beton kolom (contoh)</td><td>Ditemukan keropos ringan pada 1 titik</td><td>Perbaikan permukaan, diperiksa ulang</td></tr></tbody></table>',
          catatan: 'Item dengan temuan ketidaksesuaian wajib diperbaiki dan diperiksa ulang; hasil pemeriksaan ulang dicatat pada berita acara tersendiri.',
        }),
      },
      {
        id: 'opname',
        label: 'Berita Acara Opname / Pengukuran Volume',
        documentCode: 'BAO',
        scaffold:
          BA_SCAFFOLD_INTI +
          ' Khusus opname (BAP pemeriksaan prestasi): cantumkan periode opname dan acuan pengukuran (gambar kerja/shop drawing terakhir, BoQ/RAB, kontrak + addendum, laporan harian/mingguan). WAJIB tabel opname kumulatif per mata pembayaran dengan kolom persis: No | Mata Bayar | Uraian | Satuan | Volume Kontrak | Kumulatif Lalu | Periode Ini | Total Kumulatif | Sisa | Bobot % | Bobot Tercapai %. Rumus: Total Kumulatif = Kumulatif Lalu + Periode Ini; Sisa = Volume Kontrak − Total Kumulatif; Bobot Tercapai % = Bobot % × (Total Kumulatif ÷ Volume Kontrak). Sesudah tabel: rekap progres fisik kumulatif % dan periode ini % serta deviasi terhadap kurva S rencana bila datanya diberikan pengguna. WAJIB nyatakan lampiran pendukung opname: (1) back-up volume/quantity sheet hasil pengukuran bersama (joint measurement) beserta sketsa dimensi terukur, (2) hasil uji mutu (mis. kuat tekan beton, slump, uji tarik baja, kepadatan tanah, uji fungsi MEP) — pekerjaan tanpa uji mutu yang lulus tidak dimasukkan ke opname, (3) foto progres dari titik/STA tetap. Kesimpulan & rekomendasi pengawas, tanda tangan kontraktor + pengawas + direksi lapangan.',
        aiGuidance:
          'Volume (kontrak, kumulatif lalu, periode ini) dan bobot HANYA dari data yang diberikan pengguna; bila pengguna tidak memberikan angka, biarkan sel bertanda [ISI: volume] — jangan memperkirakan volume atau bobot. Total Kumulatif, Sisa, dan Bobot Tercapai dihitung hanya dari angka pengguna dengan rumus pada scaffold; tampilkan hasil hitung apa adanya. Hasil uji mutu jangan dikarang: nyatakan lulus hanya bila pengguna memberikan hasil ujinya.',
        sampleHtml: baSample({
          judul: 'BERITA ACARA OPNAME / PENGUKURAN VOLUME',
          nomor: '003/BAO/CONTOH/X/2026',
          uraianJudul: 'hasil pengukuran volume pekerjaan periode contoh',
          uraian:
            '<p>Pengukuran bersama (opname) dilakukan terhadap volume pekerjaan terpasang untuk periode 1–22 Oktober 2026 (contoh), berdasarkan gambar kerja yang disetujui, BoQ/RAB, dan kontrak terkait. Hasil pengukuran kumulatif dicatat pada tabel berikut; angka pada contoh ini adalah dummy dan kolom turunan dihitung dari angka dummy tersebut.</p>' +
            '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Satuan</th><th>Volume Kontrak</th><th>Kumulatif Lalu</th><th>Periode Ini</th><th>Total Kumulatif</th><th>Sisa</th><th>Bobot %</th><th>Bobot Tercapai %</th></tr>' +
            '<tr><td>1</td><td>3.2.1</td><td>Pekerjaan kolom beton bertulang (contoh)</td><td>m3</td><td>12,00</td><td>5,00</td><td>6,50</td><td>11,50</td><td>0,50</td><td>40,00</td><td>38,33</td></tr>' +
            '<tr><td>2</td><td>4.1.2</td><td>Pekerjaan pasangan bata merah (contoh)</td><td>m2</td><td>150,00</td><td>80,00</td><td>68,25</td><td>148,25</td><td>1,75</td><td>60,00</td><td>59,30</td></tr></tbody></table>' +
            '<p>Rekap progres (contoh, dari angka dummy di atas): bobot tercapai kumulatif 97,63%; bobot periode ini 48,97%. Deviasi terhadap kurva S rencana: [ISI: deviasi % bila data rencana diberikan].</p>' +
            '<p>Lampiran pendukung opname: (1) back-up volume hasil pengukuran bersama beserta sketsa dimensi terukur; (2) hasil uji mutu pekerjaan terkait; (3) foto progres dari titik tetap. Pekerjaan yang belum lulus uji mutu tidak dimasukkan ke dalam opname periode ini.</p>',
          catatan: 'Selisih dan sisa volume dicatat apa adanya dan menjadi bahan evaluasi para pihak; berita acara ini menjadi dasar perhitungan pembayaran prestasi (BAPP) dan tidak dengan sendirinya menyatakan persetujuan pembayaran.',
        }),
      },
      {
        id: 'kesepakatan',
        label: 'Berita Acara Rapat / Kesepakatan Lapangan',
        scaffold: BA_SCAFFOLD_INTI + ' Khusus kesepakatan lapangan: pokok-pokok kesepakatan bernomor, tabel tindak lanjut (tindakan, penanggung jawab, tenggat), dan isu yang belum disepakati bila ada.',
        aiGuidance: 'Kesepakatan yang ditulis harus benar-benar dinyatakan pengguna sebagai kesepakatan; usulan yang masih dibahas dicatat sebagai pembahasan, bukan kesepakatan.',
        sampleHtml: baSample({
          judul: 'BERITA ACARA KESEPAKATAN LAPANGAN',
          nomor: '004/BAK/CONTOH/X/2026',
          uraianJudul: 'kesepakatan hasil rapat lapangan',
          uraian:
            '<p>Rapat lapangan dihadiri para pihak terkait. Pokok yang dibahas dan disepakati dicatat sebagai berikut (isi contoh bersifat dummy):</p><ol><li>Urutan pekerjaan minggu berikutnya mengikuti jadwal yang dibagikan pada rapat.</li><li>Setiap perubahan lapangan dicatat pada laporan harian dan dikonfirmasi tertulis.</li></ol>' +
            '<table><tbody><tr><th>No</th><th>Tindak Lanjut</th><th>Penanggung Jawab</th><th>Tenggat</th></tr><tr><td>1</td><td>[ISI: tindakan yang disepakati]</td><td>[ISI: nama penanggung jawab]</td><td>[ISI: tanggal]</td></tr></tbody></table>',
          catatan: 'Isu yang belum mencapai kesepakatan dicatat terpisah sebagai isu terbuka dan dibahas kembali pada rapat berikutnya.',
        }),
      },
      {
        id: 'tambah-kurang',
        label: 'Berita Acara Pekerjaan Tambah-Kurang',
        scaffold: BA_SCAFFOLD_INTI + ' Khusus tambah-kurang: tabel pekerjaan tambah dan kurang (uraian, jenis tambah/kurang, satuan, volume perubahan, keterangan), dasar instruksi perubahan, dan pernyataan bahwa perhitungan nilai mengikuti dokumen perhitungan terpisah sesuai kontrak.',
        aiGuidance: 'Jangan mencantumkan nilai harga/nilai kontrak perubahan kecuali pengguna memberikannya; berita acara ini mencatat lingkup dan volume perubahan, bukan persetujuan nilai.',
        sampleHtml: baSample({
          judul: 'BERITA ACARA PEKERJAAN TAMBAH-KURANG',
          nomor: '005/BATK/CONTOH/X/2026',
          uraianJudul: 'pekerjaan tambah dan pekerjaan kurang',
          uraian:
            '<p>Berdasarkan instruksi tertulis pemberi tugas (dummy), para pihak mencatat perubahan lingkup pekerjaan sebagai berikut:</p>' +
            '<table><tbody><tr><th>No</th><th>Uraian Pekerjaan</th><th>Jenis</th><th>Satuan</th><th>Volume Perubahan</th><th>Keterangan</th></tr><tr><td>1</td><td>Penambahan partisi ruang (contoh)</td><td>Tambah</td><td>m2</td><td>24,00</td><td>Instruksi lapangan tertulis (dummy)</td></tr><tr><td>2</td><td>Pengurangan pekerjaan plester area gudang (contoh)</td><td>Kurang</td><td>m2</td><td>18,00</td><td>Sesuai gambar revisi (dummy)</td></tr></tbody></table>' +
            '<p>Perhitungan nilai atas perubahan di atas mengikuti dokumen perhitungan terpisah sesuai ketentuan kontrak; berita acara ini tidak mencantumkan nilai harga.</p>',
          catatan: 'Pekerjaan tambah dilaksanakan setelah instruksi tertulis diterima; pekerjaan kurang tidak dilaksanakan sejak berita acara ini ditandatangani.',
        }),
      },
    ],
  },
  surat: {
    id: 'surat',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'Nama/jabatan & instansi tujuan' },
      { key: 'perihal', label: 'Perihal', required: true },
      { key: 'lampiran', label: 'Lampiran (bila ada)', placeholder: 'mis. 1 (satu) berkas' },
      { key: 'tembusan', label: 'Tembusan (bila ada)', placeholder: 'Pihak penerima tembusan' },
      { key: 'acara', label: 'Nama Acara', required: true, subtypeIds: ['undangan'], placeholder: 'mis. Rapat Koordinasi Mingguan' },
      { key: 'waktuTempat', label: 'Hari/Tanggal, Jam & Tempat', required: true, subtypeIds: ['undangan'], placeholder: 'mis. Senin, 2 Nov 2026, 09.00 WIB, Kantor Proyek' },
      { key: 'nomorSuratDirujuk', label: 'Nomor Surat yang Dirujuk (klarifikasi/tanggapan)', subtypeIds: ['klarifikasi'], placeholder: 'Nomor surat pihak lain yang ditanggapi' },
      { key: 'lokasiPemeriksaan', label: 'Lokasi / Item yang Diminta Diperiksa', required: true, subtypeIds: ['permintaan-pemeriksaan'] },
      { key: 'waktuPemeriksaan', label: 'Waktu Pemeriksaan yang Diajukan', required: true, subtypeIds: ['permintaan-pemeriksaan'], placeholder: 'mis. Jumat, 30 Okt 2026 pukul 09.00 WIB' },
    ],
    scaffold:
      'Struktur surat resmi: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi yang rapi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan) (label "Nomor" ditulis penuh; Lampiran hanya tampil bila benar-benar ada, ditulis mis. "1 (satu) berkas"; Perihal tanpa titik akhir), tanggal "Kota, 4 Desember 2026" sejajar baris Nomor, alamat tujuan diawali "Yth." tanpa kata "Kepada" di depannya + nama/jabatan penerima + "di Tempat" atau nama kota, salam pembuka "Dengan hormat,", paragraf pembuka yang merujuk konteks (nomor surat/dokumen yang dirujuk — bukan klise tanpa rujukan), isi sistematis satu paragraf satu gagasan, tanggal/tindakan yang diminta bila relevan, penutup kanonis "Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.", salam penutup "Hormat kami,", nama terang + jabatan + blok tanda tangan pejabat berwenang, tembusan bila ada. Frasa "Bersama ini" hanya dipakai bila ada lampiran/dokumen yang menyertai; tanpa lampiran gunakan "Melalui surat ini".',
    aiGuidance:
      'Bahasa Indonesia formal baku (EYD V), ringkas, tanpa paragraf generik berulang. DILARANG: menulis kata "Kepada" sebelum "Yth.", frasa penutup dengan akhiran "-nya" untuk pembaca (gunakan "Atas perhatian Bapak/Ibu"), penutup "harap maklum" tanpa predikat, singkatan badan usaha bertitik (PT/CV tanpa titik), kata tak baku (gunakan meterai, kuitansi, miliar), tanggal numerik ambigu. Nomor surat, nama pejabat, lampiran, dan dasar hukum/kontrak HANYA dari field/input pengguna; bila kosong tulis [ISI: ...] — jangan mengarang. Jangan memaksakan format surat instansi pemerintah pada surat perusahaan swasta. Menimbang/Mengingat hanya untuk naskah keputusan, bukan surat biasa.',
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'SRT',
    subtypes: [
      {
        id: 'permohonan',
        label: 'Surat Permohonan',
        scaffold: 'Surat permohonan: konteks/latar belakang singkat, maksud permohonan dinyatakan tegas, rincian yang dimohon, batas waktu yang diharapkan bila diberikan pengguna, penutup sopan.',
        sampleHtml: suratSample({
          perihal: 'Permohonan Persetujuan Material (Contoh)',
          lampiran: '1 (satu) berkas',
          tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
          isi: '<p>Bersama surat ini kami mengajukan permohonan persetujuan atas material yang akan digunakan pada pekerjaan struktur, sebagaimana daftar material terlampir (contoh). Data teknis material mengikuti dokumen yang diberikan pengguna dan tidak diubah dalam surat ini.</p><p>Kami mohon persetujuan atau tanggapan tertulis agar pekerjaan dapat berjalan sesuai jadwal. Apabila diperlukan, kami siap mempresentasikan contoh material pada kesempatan pertama.</p>',
          tembusan: 'Arsip proyek (contoh).',
        }),
      },
      {
        id: 'pemberitahuan',
        label: 'Surat Pemberitahuan',
        scaffold: 'Surat pemberitahuan: hal yang diberitahukan dinyatakan di awal isi, latar belakang seperlunya, dampak/tindak lanjut bila ada, kontak penanggung jawab bila diberikan pengguna.',
        sampleHtml: suratSample({
          perihal: 'Pemberitahuan Jadwal Pekerjaan (Contoh)',
          tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
          isi: '<p>Melalui surat ini kami memberitahukan bahwa pekerjaan pengecoran lantai 2 (contoh) dijadwalkan ulang mengikuti kesiapan lapangan dan hasil pemeriksaan pembesian. Jadwal pengganti serta urutan pekerjaan kami sampaikan pada laporan harian terkait.</p><p>Pemberitahuan ini dibuat agar para pihak dapat menyesuaikan kehadiran dan pengawasan di lapangan.</p>',
        }),
      },
      {
        id: 'undangan',
        label: 'Surat Undangan',
        scaffold: 'Surat undangan: maksud undangan, nama acara, hari/tanggal/jam/tempat (dari field), agenda singkat, permohonan konfirmasi kehadiran, penutup.',
        sampleHtml: suratSample({
          perihal: 'Undangan Rapat Koordinasi (Contoh)',
          tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
          isi: '<p>Melalui surat ini kami mengundang Bapak/Ibu untuk menghadiri Rapat Koordinasi Mingguan (contoh) yang akan dilaksanakan pada:</p><p>Hari/Tanggal: Senin, 2 November 2026 (contoh)<br>Waktu: 09.00 WIB s.d. selesai<br>Tempat: Kantor Proyek (contoh)</p><p>Agenda: evaluasi progres mingguan, kendala lapangan, dan rencana pekerjaan minggu berikutnya. Sehubungan dengan pentingnya rapat, kami mohon konfirmasi kehadiran.</p>',
          tembusan: 'Seluruh peserta rapat (contoh).',
        }),
      },
      {
        id: 'penyampaian-laporan',
        label: 'Surat Penyampaian Laporan',
        scaffold: 'Surat penyampaian laporan: laporan yang disampaikan (judul & periode dari input), dasar kewajiban penyampaian bila ada, daftar lampiran sebenar-benarnya, pernyataan kesiapan klarifikasi.',
        sampleHtml: suratSample({
          perihal: 'Penyampaian Laporan Kemajuan Pekerjaan (Contoh)',
          lampiran: '1 (satu) berkas',
          tujuan: 'Bapak/Ibu Pimpinan Pemberi Tugas (Contoh)',
          isi: '<p>Bersama surat ini kami sampaikan Laporan Kemajuan Pekerjaan periode contoh sebagaimana terlampir. Laporan disusun berdasarkan catatan pelaksanaan di lapangan dan dokumen proyek terkait.</p><p>Apabila diperlukan penjelasan lebih lanjut, kami siap memberikan klarifikasi pada kesempatan yang Bapak/Ibu tentukan.</p>',
        }),
      },
      {
        id: 'klarifikasi',
        label: 'Surat Klarifikasi / Tanggapan',
        scaffold: 'Surat klarifikasi/tanggapan: surat/hal yang dirujuk (nomor surat dari field), pokok yang diklarifikasi per butir, penjelasan berdasarkan fakta/dokumen yang diberikan pengguna, kesimpulan tanggapan.',
        aiGuidance: 'Klarifikasi hanya berdasarkan fakta dan dokumen yang diberikan pengguna; jangan menambahkan pengakuan, janji, atau dasar hukum yang tidak diberikan.',
        sampleHtml: suratSample({
          perihal: 'Klarifikasi atas Surat Konsultan Pengawas (Contoh)',
          tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
          isi: '<p>Menanggapi surat Bapak/Ibu nomor [ISI: nomor surat yang dirujuk] perihal permintaan klarifikasi (contoh), dengan ini kami sampaikan penjelasan sebagai berikut:</p><ol><li>Pokok pertama dijelaskan berdasarkan dokumen/catatan yang diberikan pengguna.</li><li>Pokok berikutnya ditulis apa adanya; hal yang belum dapat dipastikan dinyatakan belum dapat dipastikan, bukan ditebak.</li></ol>',
        }),
      },
      {
        id: 'permintaan-pemeriksaan',
        label: 'Surat Permintaan Pemeriksaan Pekerjaan',
        scaffold: 'Surat permintaan pemeriksaan: item/lokasi pekerjaan yang siap diperiksa (dari field), waktu pemeriksaan yang diajukan (dari field), dasar kesiapan (pemeriksaan internal selesai dinyatakan pengguna), permohonan kehadiran pengawas.',
        aiGuidance: 'Jangan menyatakan pekerjaan sudah memenuhi syarat/lulus; surat ini hanya MEMINTA pemeriksaan — hasil pemeriksaan ditentukan pihak pemeriksa.',
        sampleHtml: suratSample({
          perihal: 'Permintaan Pemeriksaan Pekerjaan (Contoh)',
          tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
          isi: '<p>Melalui surat ini kami mengajukan permintaan pemeriksaan atas pekerjaan pembesian balok lantai 2 (contoh) yang menurut catatan internal kami telah siap diperiksa. Kami mengajukan waktu pemeriksaan pada Jumat, 30 Oktober 2026 pukul 09.00 WIB (contoh) di lokasi pekerjaan.</p><p>Hasil pemeriksaan sepenuhnya merupakan kewenangan pihak pemeriksa; kami akan menindaklanjuti setiap catatan yang diberikan.</p>',
        }),
      },
    ],
  },

  'laporan-harian': {
    id: 'laporan-harian',
    fields: [
      F_TANGGAL,
      { key: 'nomorLaporan', label: 'Nomor Laporan / Revisi', placeholder: 'mis. LH-045 Rev. 0' },
      F_LOKASI,
      { key: 'cuaca', label: 'Cuaca & Kondisi Lapangan', placeholder: 'Diisi sesuai kondisi aktual, mis. Cerah berawan' },
      { key: 'cuacaPerJam', label: 'Cuaca per Jam & Dampaknya', type: 'textarea', placeholder: 'mis. 08.00–10.00 cerah; 13.00–14.30 hujan, pekerjaan luar berhenti' },
      { key: 'jamHilang', label: 'Jam Hilang (jam kerja hilang & penyebab)', placeholder: 'mis. 1,5 jam — hujan deras' },
      { key: 'pelaksana', label: 'Kontraktor / Pelaksana', placeholder: 'Nama pelaksana pekerjaan' },
      { key: 'pengawas', label: 'Pengawas / Pihak Terkait', placeholder: 'Nama pengawas lapangan' },
    ],
    scaffold:
      'Struktur LAPORAN HARIAN — Bagian A Identitas: nama proyek, nomor kontrak bila ada, lokasi, tanggal, nomor laporan & revisi, pelaksana, pengawas. Bagian B Cuaca & jam kerja: tabel cuaca per jam (Jam | Kondisi Cuaca | Dampak terhadap Pekerjaan) dan jam hilang (jam kerja yang hilang akibat cuaca/gangguan beserta penyebabnya). Bagian C Realisasi pekerjaan: tabel No | Uraian Pekerjaan | Lokasi/Segmen | Satuan | Volume Hari Ini | Volume Kumulatif | Target/Acuan | Keterangan | Bobot % (bobot per item dari data pengguna). Bagian D Sumber daya: tenaga kerja per posisi; peralatan berkolom Peralatan | Jumlah | Status (beroperasi/standby/rusak) | Hour Meter; material utama berkolom Material | Jumlah | Satuan | No. Surat Jalan | Status Penerimaan. Bagian E Kendala & tindak lanjut: kendala lapangan, gangguan/keterlambatan, instruksi lapangan yang benar-benar diberikan, tindakan korektif, rencana pekerjaan besok. Bagian F Dokumentasi & pengesahan: keterangan foto (nomor, waktu, lokasi), nama & jabatan pembuat laporan, kolom pemeriksaan/persetujuan sesuai tata kelola proyek.',
    aiGuidance:
      'JANGAN mengarang volume harian, volume kumulatif, bobot, jumlah tenaga kerja, kondisi cuaca per jam, jam hilang, hour meter, nomor surat jalan, atau persetujuan pengawas. Data yang tidak diberikan pengguna ditulis [ISI: ...] dan kolom volume aktual dikosongkan/ditandai "—", BUKAN diisi angka perkiraan sebagai realisasi.',
    reference: {
      sourceName: 'Praktik pelaporan berkala pekerjaan konstruksi; kerangka umum UU No. 2 Tahun 2017 tentang Jasa Konstruksi',
      verification: 'sebagian',
      scope: 'Undang-undang memberi kerangka jasa konstruksi, BUKAN format formulir laporan. Isi & format rinci laporan harian mengikuti dokumen kontrak, pedoman proyek, dan SOP organisasi.',
      reviewedAt: REVIEWED,
    },
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">LAPORAN HARIAN PEKERJAAN</h1>',
      '<h2>A. Identitas Laporan</h2>',
      '<p>Nama Proyek: Pembangunan Rumah Tinggal 2 Lantai (contoh)<br>Nomor Kontrak: 045/SPK/CONTOH/X/2026 (dummy)<br>Lokasi: [ISI: lokasi pekerjaan]<br>Tanggal Laporan: 22 Oktober 2026 (contoh)<br>Nomor Laporan/Revisi: LH-045 Rev. 0 (contoh)<br>Pelaksana: PT Contoh Konstruksi<br>Pengawas: [ISI: nama pengawas]<br>Cuaca &amp; Kondisi Lapangan: — (diisi sesuai kondisi aktual hari laporan)</p>',
      '<h2>B. Cuaca dan Jam Kerja</h2>',
      '<table><tbody><tr><th>Jam</th><th>Kondisi Cuaca</th><th>Dampak terhadap Pekerjaan</th></tr><tr><td>[ISI: rentang jam]</td><td>[ISI: kondisi cuaca aktual]</td><td>[ISI: dampak — tulis "Tidak ada" bila tidak berdampak]</td></tr></tbody></table>',
      '<p>Jam Hilang: [ISI: jumlah jam kerja hilang beserta penyebabnya — tulis 0 bila tidak ada].</p>',
      '<h2>C. Realisasi Pekerjaan</h2>',
      '<p>Volume aktual TIDAK dicontohkan dengan angka — kolom volume pada contoh ini sengaja dikosongkan karena realisasi hanya boleh diisi dari pengukuran/catatan lapangan yang sebenarnya.</p>',
      '<table><tbody><tr><th>No</th><th>Uraian Pekerjaan</th><th>Lokasi / Segmen</th><th>Satuan</th><th>Volume Hari Ini</th><th>Volume Kumulatif</th><th>Target / Acuan</th><th>Keterangan</th><th>Bobot %</th></tr>' +
        '<tr><td>1</td><td>Pekerjaan kolom beton bertulang (contoh uraian)</td><td>Lantai 1</td><td>m3</td><td>—</td><td>—</td><td>[ISI: target/acuan]</td><td>—</td><td>[ISI: bobot item]</td></tr>' +
        '<tr><td>2</td><td>Pekerjaan pasangan bata merah (contoh uraian)</td><td>Lantai 1</td><td>m2</td><td>—</td><td>—</td><td>[ISI: target/acuan]</td><td>—</td><td>[ISI: bobot item]</td></tr></tbody></table>',
      '<h2>D. Sumber Daya</h2>',
      '<p><strong>Tenaga kerja</strong> (jumlah diisi dari absensi aktual):</p>',
      '<table><tbody><tr><th>No</th><th>Posisi</th><th>Jumlah (orang)</th><th>Keterangan</th></tr><tr><td>1</td><td>Mandor</td><td>—</td><td>—</td></tr><tr><td>2</td><td>Tukang</td><td>—</td><td>—</td></tr><tr><td>3</td><td>Pekerja</td><td>—</td><td>—</td></tr></tbody></table>',
      '<p><strong>Peralatan:</strong></p>',
      '<table><tbody><tr><th>No</th><th>Peralatan</th><th>Jumlah</th><th>Status</th><th>Hour Meter</th></tr><tr><td>1</td><td>[ISI: peralatan yang digunakan]</td><td>—</td><td>[ISI: beroperasi / standby / rusak]</td><td>[ISI: angka hour meter]</td></tr></tbody></table>',
      '<p><strong>Material utama:</strong></p>',
      '<table><tbody><tr><th>No</th><th>Material</th><th>Jumlah</th><th>Satuan</th><th>No. Surat Jalan</th><th>Status Penerimaan</th></tr><tr><td>1</td><td>[ISI: material yang diterima hari ini — kosongkan bila tidak ada]</td><td>—</td><td>—</td><td>[ISI: nomor surat jalan]</td><td>[ISI: diterima / diperiksa / ditolak]</td></tr></tbody></table>',
      '<h2>E. Kendala dan Tindak Lanjut</h2>',
      '<p>Kendala Lapangan: [ISI: kendala aktual — tulis "Tidak ada" bila memang tidak ada, jangan dikarang.]<br>Instruksi Lapangan: [ISI: hanya instruksi yang benar-benar diberikan.]<br>Tindakan Korektif: [ISI: tindakan yang diambil.]<br>Rencana Pekerjaan Besok: [ISI: rencana pekerjaan hari berikutnya.]</p>',
      '<h2>F. Dokumentasi dan Pengesahan</h2>',
      '<table><tbody><tr><th>No</th><th>Keterangan Foto</th><th>Waktu</th><th>Lokasi</th></tr><tr><td>1</td><td>[ISI: keterangan foto dokumentasi]</td><td>[ISI: waktu]</td><td>[ISI: lokasi]</td></tr></tbody></table>',
      TTD2('Dibuat oleh,<br>Pelaksana Lapangan', 'Diperiksa oleh,<br>Pengawas Lapangan'),
    ].join(''),
    meterai: 'tidak-wajib',
    documentCode: 'LH',
  },
  notulen: {
    id: 'notulen',
    fields: [
      F_TANGGAL,
      { key: 'nomorNotulen', label: 'Nomor Notulen', placeholder: 'mis. NOT-012/X/2026' },
      { key: 'tempatRapat', label: 'Tempat / Media Rapat', placeholder: 'mis. Kantor Proyek / daring' },
      { key: 'waktuRapat', label: 'Waktu Mulai – Selesai', placeholder: 'mis. 09.00 – 11.00 WIB' },
      { key: 'pemimpinRapat', label: 'Pimpinan Rapat', placeholder: 'Nama & jabatan' },
      { key: 'notulis', label: 'Notulis', placeholder: 'Nama pencatat notulen' },
    ],
    scaffold:
      'Struktur NOTULEN RAPAT: judul & nomor notulen, tanggal, waktu mulai–selesai, lokasi/media rapat, agenda, pimpinan rapat & notulis, daftar peserta (nama, instansi/jabatan), pokok pembahasan per agenda, keputusan yang BENAR-BENAR disepakati, tabel tindak lanjut (No | Isu/Tindakan | Keputusan/Hasil yang Diharapkan | Penanggung Jawab | Tenggat | Status), isu terbuka/belum diputuskan, jadwal rapat berikutnya bila disepakati, pengesahan/distribusi bila diperlukan.',
    aiGuidance:
      'Bedakan secara tegas antara USULAN, PEMBAHASAN, dan KEPUTUSAN FINAL. DILARANG mengubah saran atau usulan peserta menjadi keputusan rapat. Nama peserta, penanggung jawab, dan tenggat HANYA dari input pengguna; bila tidak tersedia tulis [ISI: ...]. Keputusan yang belum tercapai dicatat sebagai isu terbuka.',
    reference: REF_ADMIN,
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">NOTULEN RAPAT KOORDINASI PROYEK</h1>',
      '<p style="text-align: center">Nomor: NOT-012/CONTOH/X/2026 (dummy)</p>',
      '<p>Tanggal: Rabu, 22 Oktober 2026 (contoh)<br>Waktu: 09.00 – 11.00 WIB (contoh)<br>Tempat: Kantor Proyek (contoh)<br>Pimpinan Rapat: [ISI: nama &amp; jabatan]<br>Notulis: [ISI: nama notulis]</p>',
      '<h2>A. Agenda</h2>',
      '<ol><li>Evaluasi progres pekerjaan.</li><li>Kendala lapangan dan tindak lanjutnya.</li><li>Rencana pekerjaan periode berikutnya.</li></ol>',
      '<h2>B. Peserta</h2>',
      '<table><tbody><tr><th>No</th><th>Nama</th><th>Instansi / Jabatan</th><th>Kehadiran</th></tr><tr><td>1</td><td>[ISI: nama peserta]</td><td>[ISI: instansi/jabatan]</td><td>[ISI: hadir/izin]</td></tr></tbody></table>',
      '<h2>C. Pokok Pembahasan</h2>',
      '<p><strong>Agenda 1 — Evaluasi progres:</strong> dibahas perkembangan pekerjaan berdasarkan laporan berkala. Usulan peserta dicatat sebagai usulan dan TIDAK otomatis menjadi keputusan.</p>',
      '<p><strong>Agenda 2 — Kendala lapangan:</strong> [ISI: ringkasan pembahasan sesuai jalannya rapat.]</p>',
      '<h2>D. Keputusan</h2>',
      '<p>Keputusan hanya dicatat bila benar-benar disepakati dalam rapat. Pada contoh ini keputusan dinyatakan DITUNDA menunggu data progres yang terverifikasi — contoh tidak mengarang kesepakatan.</p>',
      '<h2>E. Tindak Lanjut</h2>',
      '<table><tbody><tr><th>No</th><th>Isu / Tindakan</th><th>Keputusan / Hasil yang Diharapkan</th><th>Penanggung Jawab</th><th>Tenggat</th><th>Status</th></tr>' +
        '<tr><td>1</td><td>Penyusunan data progres terverifikasi (contoh)</td><td>Ditunda — dibahas kembali setelah data tersedia</td><td>[ISI: nama penanggung jawab]</td><td>[ISI: tanggal]</td><td>Terbuka</td></tr></tbody></table>',
      '<h2>F. Isu Terbuka &amp; Rapat Berikutnya</h2>',
      '<p>Isu terbuka: [ISI: isu yang belum diputuskan — kosongkan bila tidak ada.]<br>Rapat berikutnya: [ISI: jadwal bila disepakati.]</p>',
      '<p>Notulen ini dibagikan kepada seluruh peserta rapat untuk ditindaklanjuti sesuai bagian masing-masing.</p>',
      TTD2('Notulis', 'Pimpinan Rapat'),
    ].join(''),
    meterai: 'tidak-wajib',
    documentCode: 'NOT',
    subtypes: [
      {
        id: 'rapat-umum',
        label: 'Notulen Rapat Koordinasi',
        scaffold:
          'Struktur NOTULEN RAPAT: judul & nomor notulen, tanggal, waktu mulai–selesai, lokasi/media rapat, agenda, pimpinan rapat & notulis, daftar peserta (nama, instansi/jabatan), pokok pembahasan per agenda, keputusan yang BENAR-BENAR disepakati, tabel tindak lanjut (No | Isu/Tindakan | Keputusan/Hasil yang Diharapkan | Penanggung Jawab | Tenggat | Status), isu terbuka/belum diputuskan, jadwal rapat berikutnya bila disepakati, pengesahan/distribusi bila diperlukan.',
        sampleHtml: [
          CONTOH_BANNER_HTML,
          '<h1 style="text-align: center">NOTULEN RAPAT KOORDINASI PROYEK</h1>',
          '<p style="text-align: center">Nomor: NOT-012/CONTOH/X/2026 (dummy)</p>',
          '<p>Tanggal: Rabu, 22 Oktober 2026 (contoh)<br>Waktu: 09.00 – 11.00 WIB (contoh)<br>Tempat: Kantor Proyek (contoh)<br>Pimpinan Rapat: [ISI: nama &amp; jabatan]<br>Notulis: [ISI: nama notulis]</p>',
          '<h2>A. Agenda</h2>',
          '<ol><li>Evaluasi progres pekerjaan.</li><li>Kendala lapangan dan tindak lanjutnya.</li><li>Rencana pekerjaan periode berikutnya.</li></ol>',
          '<h2>B. Peserta</h2>',
          '<table><tbody><tr><th>No</th><th>Nama</th><th>Instansi / Jabatan</th><th>Kehadiran</th></tr><tr><td>1</td><td>[ISI: nama peserta]</td><td>[ISI: instansi/jabatan]</td><td>[ISI: hadir/izin]</td></tr></tbody></table>',
          '<h2>C. Pokok Pembahasan</h2>',
          '<p><strong>Agenda 1 — Evaluasi progres:</strong> dibahas perkembangan pekerjaan berdasarkan laporan berkala. Usulan peserta dicatat sebagai usulan dan TIDAK otomatis menjadi keputusan.</p>',
          '<p><strong>Agenda 2 — Kendala lapangan:</strong> [ISI: ringkasan pembahasan sesuai jalannya rapat.]</p>',
          '<h2>D. Keputusan</h2>',
          '<p>Keputusan hanya dicatat bila benar-benar disepakati dalam rapat. Pada contoh ini keputusan dinyatakan DITUNDA menunggu data progres yang terverifikasi — contoh tidak mengarang kesepakatan.</p>',
          '<h2>E. Tindak Lanjut</h2>',
          '<table><tbody><tr><th>No</th><th>Isu / Tindakan</th><th>Keputusan / Hasil yang Diharapkan</th><th>Penanggung Jawab</th><th>Tenggat</th><th>Status</th></tr>' +
            '<tr><td>1</td><td>Penyusunan data progres terverifikasi (contoh)</td><td>Ditunda — dibahas kembali setelah data tersedia</td><td>[ISI: nama penanggung jawab]</td><td>[ISI: tanggal]</td><td>Terbuka</td></tr></tbody></table>',
          '<h2>F. Isu Terbuka &amp; Rapat Berikutnya</h2>',
          '<p>Isu terbuka: [ISI: isu yang belum diputuskan — kosongkan bila tidak ada.]<br>Rapat berikutnya: [ISI: jadwal bila disepakati.]</p>',
          '<p>Notulen ini dibagikan kepada seluruh peserta rapat untuk ditindaklanjuti sesuai bagian masing-masing.</p>',
          TTD2('Notulis', 'Pimpinan Rapat'),
        ].join(''),
      },
      {
        id: 'pcm',
        label: 'Notulen PCM (Rapat Persiapan Pelaksanaan Kontrak)',
        fields: [
          { key: 'nomorRapatPcm', label: 'Nomor Rapat PCM (berurutan)', placeholder: 'mis. PCM-01' },
          { key: 'nomorSpmk', label: 'Nomor & Tanggal SPMK', placeholder: 'SPMK yang menjadi dasar PCM (maks. 7 hari setelah SPMK)' },
        ],
        scaffold:
          'Struktur NOTULEN PCM (Pre-Construction Meeting / Rapat Persiapan Pelaksanaan Kontrak, diselenggarakan maks. 7 hari setelah SPMK): nomor BA rapat berurutan, hari/tanggal/tempat, daftar hadir bertanda tangan (nama, jabatan, instansi, tanda tangan), agenda baku 7 butir: (1) struktur organisasi proyek & wakil sah para pihak; (2) penjelasan dokumen kontrak & hierarkinya; (3) mutual check (MC-0) — jadwal & metode pengukuran bersama; (4) jadwal pelaksanaan/kurva S & jadwal mobilisasi; (5) sumber material & persetujuan material (material approval); (6) metode pelaksanaan & rencana mutu dan keselamatan (RMPK/RKK); (7) administrasi proyek (termin/MC, format laporan harian-mingguan-bulanan, korespondensi, jadwal rapat berkala). Pembahasan per butir agenda, tabel tindak lanjut berkolom No | Topik | Kesepakatan/Tindak Lanjut | Penanggung Jawab | Tenggat | Status, lampiran (struktur organisasi, kurva S, jadwal MC-0), tanda tangan PPK + pengawas + penyedia. Pengingat wajib: perubahan kontrak yang disepakati dalam PCM hanya mengikat setelah dituangkan dalam addendum — notulen PCM yang ditandatangani menjadi BA Rapat Persiapan Pelaksanaan Kontrak (dokumen kontrak kelompok "dokumen lainnya").',
        aiGuidance:
          'Kesepakatan PCM hanya yang benar-benar dinyatakan pengguna sebagai kesepakatan; usulan dicatat sebagai usulan. Nama peserta, penanggung jawab, tenggat, dan nomor SPMK HANYA dari field/input pengguna. Jangan menyatakan perubahan kontrak telah berlaku hanya karena dibahas di PCM — perubahan kontrak memerlukan addendum.',
        sampleHtml: [
          CONTOH_BANNER_HTML,
          '<h1 style="text-align: center">NOTULEN RAPAT PERSIAPAN PELAKSANAAN KONTRAK (PCM)</h1>',
          '<p style="text-align: center">Nomor: PCM-01/CONTOH/X/2026 (dummy)</p>',
          '<p>Hari/Tanggal: Rabu, 22 Oktober 2026 (contoh)<br>Waktu: 09.00 – 12.00 WIB (contoh)<br>Tempat: Kantor Proyek (contoh)<br>Dasar: Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy) dan SPMK terkait (PCM maks. 7 hari setelah SPMK)</p>',
          '<h2>A. Daftar Hadir</h2>',
          '<table><tbody><tr><th>No</th><th>Nama</th><th>Jabatan</th><th>Instansi</th><th>Tanda Tangan</th></tr><tr><td>1</td><td>[ISI: nama peserta]</td><td>[ISI: jabatan]</td><td>[ISI: instansi]</td><td>—</td></tr></tbody></table>',
          '<h2>B. Agenda dan Pembahasan</h2>',
          '<ol><li>Struktur organisasi proyek dan wakil sah para pihak — [ISI: ringkasan pembahasan].</li><li>Dokumen kontrak dan hierarkinya — [ISI: ringkasan pembahasan].</li><li>Mutual check (MC-0): jadwal dan metode pengukuran bersama — [ISI: ringkasan pembahasan].</li><li>Jadwal pelaksanaan (kurva S) dan mobilisasi — [ISI: ringkasan pembahasan].</li><li>Sumber material dan persetujuan material — [ISI: ringkasan pembahasan].</li><li>Metode pelaksanaan serta rencana mutu dan keselamatan (RMPK/RKK) — [ISI: ringkasan pembahasan].</li><li>Administrasi proyek: termin/MC, format laporan, korespondensi, jadwal rapat berkala — [ISI: ringkasan pembahasan].</li></ol>',
          '<h2>C. Kesepakatan dan Tindak Lanjut</h2>',
          '<table><tbody><tr><th>No</th><th>Topik</th><th>Kesepakatan / Tindak Lanjut</th><th>Penanggung Jawab</th><th>Tenggat</th><th>Status</th></tr>' +
            '<tr><td>1</td><td>Pelaksanaan MC-0 (contoh)</td><td>[ISI: kesepakatan yang benar-benar tercapai]</td><td>[ISI: nama penanggung jawab]</td><td>[ISI: tanggal]</td><td>Terbuka</td></tr></tbody></table>',
          '<p>Perubahan kontrak yang disepakati dalam rapat ini hanya mengikat setelah dituangkan dalam addendum yang ditandatangani para pihak; pekerjaan tambah yang dilaksanakan tanpa addendum tidak dapat ditagihkan.</p>',
          '<h2>D. Lampiran</h2>',
          '<p>Struktur organisasi proyek, kurva S rencana, dan jadwal MC-0 (bila ada).</p>',
          TTD2('Pejabat Pembuat Komitmen', 'Penyedia'),
          '<p>Mengetahui: Pengawas/Manajemen Konstruksi — tanda tangan pada daftar hadir terlampir.</p>',
        ].join(''),
      },
    ],
  },
  'checklist-qc': {
    id: 'checklist-qc',
    fields: [
      F_TANGGAL, F_LOKASI,
      { key: 'itemPemeriksaan', label: 'Item / Area Pemeriksaan', required: true, placeholder: 'mis. Kolom lantai 1 grid A–C' },
      { key: 'jenisPekerjaan', label: 'Jenis Pekerjaan', required: true, placeholder: 'mis. Pekerjaan beton bertulang' },
      { key: 'tahapanPekerjaan', label: 'Tahapan Pekerjaan', placeholder: 'mis. Sebelum pengecoran / sesudah pembesian' },
      { key: 'referensiGambar', label: 'Referensi Gambar / Spesifikasi', placeholder: 'Nomor gambar & dokumen spesifikasi yang berlaku' },
      { key: 'acuanTeknis', label: 'Acuan Teknis (spesifikasi/ITP/standar dari dokumen proyek)', type: 'textarea', placeholder: 'Isi dari dokumen proyek Anda — jangan menebak nomor standar' },
      { key: 'standarRelevan', label: 'Standar Relevan & Status Verifikasinya', placeholder: 'mis. Spesifikasi teknis proyek Bab 5 (terverifikasi dari dokumen proyek)' },
    ],
    scaffold:
      'Struktur CHECKLIST QC — A. Identitas inspeksi: proyek, lokasi/segmen, jenis pekerjaan, tanggal inspeksi, nomor checklist, kontraktor & pengawas, referensi gambar/spesifikasi, acuan teknis. B. Tabel pemeriksaan: No | Item Pemeriksaan | Kriteria Penerimaan | Referensi (Spesifikasi/Gambar/ITP/Standar) | Metode Pemeriksaan | Hasil/Nilai Aktual | Satuan | Status (Lulus/Tidak Lulus/Belum Diperiksa) | Catatan & Tindakan Korektif. C. Penutup: daftar ketidaksesuaian, tindakan korektif, penanggung jawab, target penyelesaian, pemeriksaan ulang, tanda tangan pihak terkait, kolom lampiran hasil uji & foto.',
    aiGuidance:
      'Kriteria penerimaan HANYA dari spesifikasi teknis/gambar/ITP yang diberikan pengguna. DILARANG mencantumkan angka toleransi, kuat tekan, slump, kepadatan, atau ketebalan tanpa acuan tertulis dari pengguna — bila acuan tidak diberikan, tulis pada sel kriteria: "Sesuai spesifikasi teknis/gambar kerja yang berlaku — acuan perlu dilengkapi". Status setiap item DEFAULT "Belum Diperiksa"; status Lulus hanya bila pengguna memberikan hasil pemeriksaannya. DILARANG menyatakan checklist ini memenuhi SNI. Bila acuan teknis belum terverifikasi, tampilkan penanda "Acuan perlu dilengkapi/dikonfirmasi".',
    reference: {
      sourceName: 'Spesifikasi teknis proyek, gambar kerja, dan ITP (Inspection & Test Plan) proyek yang berlaku',
      verification: 'belum-terverifikasi',
      scope: 'Acuan teknis spesifik WAJIB dilengkapi dari dokumen proyek pengguna. Template ini adalah format formulir pemeriksaan umum dan TIDAK mengklaim kesesuaian terhadap SNI atau standar tertentu.',
      reviewedAt: REVIEWED,
    },
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">CHECKLIST PEMERIKSAAN MUTU (QC)</h1>',
      '<p><strong>Acuan perlu dilengkapi/dikonfirmasi:</strong> kriteria penerimaan pada contoh ini bersifat umum. Isi acuan teknis dari spesifikasi/gambar/ITP proyek Anda sebelum checklist dipakai; contoh ini tidak menyatakan kesesuaian terhadap standar tertentu.</p>',
      '<h2>A. Identitas Inspeksi</h2>',
      '<p>Proyek: Pembangunan Rumah Tinggal 2 Lantai (contoh)<br>Lokasi/Segmen: Lantai 1 (contoh)<br>Jenis Pekerjaan: Pekerjaan beton bertulang (contoh)<br>Tanggal Inspeksi: 22 Oktober 2026 (contoh)<br>Nomor Checklist: QC-012 (contoh)<br>Kontraktor: PT Contoh Konstruksi<br>Pengawas: [ISI: nama pengawas]<br>Referensi Gambar/Spesifikasi: [ISI: nomor gambar &amp; dokumen spesifikasi]<br>Acuan Teknis: [ISI: acuan dari dokumen proyek]</p>',
      '<h2>B. Tabel Pemeriksaan</h2>',
      '<table><tbody><tr><th>No</th><th>Item Pemeriksaan</th><th>Kriteria Penerimaan</th><th>Referensi (Spesifikasi/Gambar/ITP/Standar)</th><th>Metode Pemeriksaan</th><th>Hasil / Nilai Aktual</th><th>Satuan</th><th>Status</th><th>Catatan &amp; Tindakan Korektif</th></tr>' +
        '<tr><td>1</td><td>Dimensi dan posisi elemen struktur</td><td>Sesuai gambar kerja yang disetujui — acuan perlu dilengkapi</td><td>[ISI: no. gambar]</td><td>Pengukuran langsung di lapangan</td><td>—</td><td>—</td><td>Belum Diperiksa</td><td>—</td></tr>' +
        '<tr><td>2</td><td>Kondisi visual permukaan beton (keropos/retak)</td><td>Tidak terdapat keropos atau retak yang melampaui ketentuan spesifikasi teknis — acuan perlu dilengkapi</td><td>[ISI: acuan spesifikasi]</td><td>Pemeriksaan visual</td><td>—</td><td>—</td><td>Belum Diperiksa</td><td>—</td></tr>' +
        '<tr><td>3</td><td>Kelurusan dan kerataan elemen (plumb &amp; level)</td><td>Sesuai ketentuan spesifikasi teknis proyek — acuan perlu dilengkapi</td><td>[ISI: acuan spesifikasi]</td><td>Waterpass / unting-unting</td><td>—</td><td>—</td><td>Belum Diperiksa</td><td>—</td></tr>' +
        '<tr><td>4</td><td>Kelengkapan dokumen mutu (hasil uji &amp; sertifikat material)</td><td>Dokumen tersedia dan sesuai daftar dokumen mutu proyek</td><td>[ISI: daftar dokumen mutu]</td><td>Pemeriksaan dokumen</td><td>—</td><td>—</td><td>Belum Diperiksa</td><td>—</td></tr></tbody></table>',
      '<h2>C. Penutup</h2>',
      '<p>Daftar Ketidaksesuaian: [ISI: diisi hanya dari hasil pemeriksaan yang sebenarnya.]<br>Tindakan Korektif: [ISI: tindakan perbaikan yang disepakati.]<br>Penanggung Jawab: [ISI: nama]<br>Target Penyelesaian: [ISI: tanggal]<br>Pemeriksaan Ulang: dilakukan setelah tindakan korektif selesai dan dicatat pada checklist pemeriksaan ulang.<br>Lampiran: hasil pengujian dan foto pemeriksaan (bila ada).</p>',
      TTD2('Pemeriksa QC', 'Pengawas / Kontraktor'),
    ].join(''),
    meterai: 'tidak-wajib',
    documentCode: 'QC',
  },
  bebas: {
    id: 'bebas',
    fields: [
      {
        key: 'jenisDokumen', label: 'Jenis Dokumen', type: 'select',
        options: [
          { value: 'surat', label: 'Surat' },
          { value: 'berita-acara', label: 'Berita Acara' },
          { value: 'laporan', label: 'Laporan' },
          { value: 'notulen', label: 'Notulen / Catatan Rapat' },
          { value: 'checklist', label: 'Checklist / Formulir' },
          { value: 'lainnya', label: 'Lainnya (jelaskan di instruksi)' },
        ],
      },
      { key: 'tujuanDokumen', label: 'Tujuan Dokumen', placeholder: 'Untuk apa dokumen ini dibuat' },
      { key: 'penerimaDokumen', label: 'Pembaca / Penerima', placeholder: 'Siapa yang akan membaca/menerima dokumen' },
      {
        key: 'gayaBahasa', label: 'Gaya Bahasa', type: 'select',
        options: [
          { value: 'formal', label: 'Formal' },
          { value: 'semi-formal', label: 'Semi-formal' },
          { value: 'ringkas-teknis', label: 'Ringkas & teknis' },
        ],
      },
      { key: 'strukturDiinginkan', label: 'Struktur yang Diinginkan', type: 'textarea', placeholder: 'Bagian-bagian dokumen yang Anda inginkan, bila ada' },
      { key: 'instruksiKhusus', label: 'Instruksi Khusus', type: 'textarea', placeholder: 'Ketentuan khusus isi/format dokumen' },
    ],
    scaffold: 'Struktur bebas mengikuti instruksi pengguna; tetap rapi dengan judul dan bagian yang jelas.',
    aiGuidance:
      'Draf Bebas tetap tunduk pada aturan integritas: bila jenis dokumen tidak jelas, susun struktur yang paling masuk akal dan tandai bagian yang perlu dilengkapi dengan [ISI: ...]. JANGAN mengarang fakta, angka, nama, tanggal, persetujuan, atau nilai teknis. Proyek terkait dan profil kop mengikuti pilihan pengguna di form.',
    reference: {
      sourceName: 'Struktur dokumen profesional umum EZRAB',
      verification: 'belum-terverifikasi',
      scope: 'Mengikuti jenis dokumen dan instruksi pengguna; acuan teknis mengikuti dokumen yang dipilih/dijelaskan pengguna.',
      reviewedAt: REVIEWED,
    },
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">[ISI: Judul Dokumen]</h1>',
      '<h2>A. Pendahuluan</h2>',
      '<p>Paragraf pembuka menjelaskan konteks dan tujuan dokumen secara ringkas. Fakta, nama, tanggal, dan angka hanya berasal dari instruksi serta data yang Anda berikan.</p>',
      '<h2>B. Isi</h2>',
      '<p>Isi disusun mengikuti struktur yang Anda minta. Bila jenis dokumen tidak disebutkan, AI menyusun struktur yang paling masuk akal dan menandai bagian yang perlu Anda lengkapi seperti ini: [ISI: keterangan yang perlu dilengkapi].</p>',
      '<h2>C. Penutup</h2>',
      '<p>Penutup merangkum tindak lanjut yang benar-benar Anda sebutkan. Dokumen ini berstatus DRAF sampai Anda meninjaunya.</p>',
      TTD2('[ISI: nama & jabatan penandatangan]', '&nbsp;'),
    ].join(''),
    meterai: 'tidak-wajib',
    documentCode: 'DOK',
  },

  bast: {
    id: 'bast',
    fields: [
      F_NOMOR, F_TANGGAL, F_PIHAK1, F_PIHAK2,
      { key: 'nomorKontrak', label: 'Nomor Kontrak / SPK', placeholder: 'Nomor kontrak yang menjadi dasar serah terima' },
      { key: 'hariKeterlambatan', label: 'Hari Keterlambatan (0 bila tepat waktu)', placeholder: 'mis. 5' },
      { key: 'tanggalMulaiPemeliharaan', label: 'Tanggal Mulai Masa Pemeliharaan', type: 'date' },
      { key: 'durasiPemeliharaanBulan', label: 'Durasi Masa Pemeliharaan (bulan)', placeholder: 'mis. 6' },
      {
        key: 'skemaRetensi', label: 'Skema Retensi / Jaminan Pemeliharaan', type: 'select',
        options: [
          { value: 'retensi-5', label: 'Retensi 5% ditahan sampai FHO' },
          { value: 'jaminan-pemeliharaan-5', label: 'Jaminan Pemeliharaan 5% pengganti retensi' },
        ],
      },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur BERITA ACARA SERAH TERIMA (selaras subjenis PHO katalog Berita Acara): para pihak dengan struktur serah terima yang benar — PIHAK PERTAMA = Pemberi Tugas/PPK, PIHAK KEDUA = Penyedia, Pengawas = Mengetahui — dasar kontrak/SPK + SPMK + BA pemeriksaan pendahulu, data kontrak, pernyataan pekerjaan selesai 100% bila dinyatakan pengguna, pencatatan keterlambatan + denda 1‰ per hari dari nilai kontrak/bagian kontrak sebelum PPN, punch list berkolom No | Lokasi | Uraian Cacat/Kekurangan | Tenggat Perbaikan | Status, masa pemeliharaan mulai–akhir dinyatakan tegas (tanggal mulai + durasi bulan), skema Retensi 5% vs Jaminan Pemeliharaan 5% sesuai field skemaRetensi, daftar dokumen serah terima (as-built, manual O&M, garansi, hasil uji, kunci), penutup, tanda tangan tiga pihak. ' + KOMPARISI_SCAFFOLD,
    aiGuidance: 'Jangan menyatakan pekerjaan diterima sempurna atau pembayaran berhak diproses kecuali pengguna menyatakannya secara eksplisit. Hari keterlambatan, masa pemeliharaan, dan nilai retensi HANYA dari field/input pengguna; bila kosong tandai [ISI: …]. ' + KOMPARISI_GUIDANCE,
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'BAST',
    chainPredecessors: ['berita-acara:pemeriksaan'],
    sampleHtml: baSampleST({ judul: 'BERITA ACARA SERAH TERIMA PEKERJAAN', nomor: '001/BAST/CONTOH/X/2026', jenis: 'pho' }),
  },
  opname: {
    id: 'opname',
    fields: [F_NOMOR, F_TANGGAL, F_PIHAK1, F_PIHAK2, { key: 'periode', label: 'Periode Opname', placeholder: 'mis. 1–31 Oktober 2026' }],
    scaffold:
      'Struktur BERITA ACARA OPNAME (selaras subjenis opname katalog Berita Acara): dasar & acuan pengukuran (gambar kerja, BoQ/RAB, kontrak + addendum), periode pengukuran, WAJIB tabel opname kumulatif berkolom No | Mata Bayar | Uraian | Satuan | Volume Kontrak | Kumulatif Lalu | Periode Ini | Total Kumulatif | Sisa | Bobot % | Bobot Tercapai % (Total Kumulatif = Kumulatif Lalu + Periode Ini; Sisa = Volume Kontrak − Total Kumulatif; Bobot Tercapai % = Bobot % × Total Kumulatif ÷ Volume Kontrak), rekap progres & deviasi kurva S bila data rencana diberikan, lampiran yang dinyatakan: back-up volume pengukuran bersama, hasil uji mutu (pekerjaan tanpa uji lulus tidak masuk opname), foto titik tetap; kesimpulan progres, tanda tangan kontraktor + pengawas + direksi lapangan.',
    aiGuidance: 'Volume dan bobot hanya dari data pengguna; jangan memperkirakan volume. Kolom turunan dihitung hanya dari angka pengguna. Hasil uji mutu jangan dikarang.',
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'BAO',
    sampleHtml: baSample({
      judul: 'BERITA ACARA OPNAME / PENGUKURAN VOLUME',
      nomor: '003/BAO/CONTOH/X/2026',
      uraianJudul: 'hasil pengukuran volume pekerjaan periode contoh',
      uraian:
        '<p>Pengukuran bersama (opname) dilakukan terhadap volume pekerjaan terpasang untuk periode 1–22 Oktober 2026 (contoh), berdasarkan gambar kerja yang disetujui, BoQ/RAB, dan kontrak terkait. Hasil pengukuran kumulatif dicatat pada tabel berikut; angka pada contoh ini adalah dummy dan kolom turunan dihitung dari angka dummy tersebut.</p>' +
        '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Satuan</th><th>Volume Kontrak</th><th>Kumulatif Lalu</th><th>Periode Ini</th><th>Total Kumulatif</th><th>Sisa</th><th>Bobot %</th><th>Bobot Tercapai %</th></tr>' +
        '<tr><td>1</td><td>3.2.1</td><td>Pekerjaan kolom beton bertulang (contoh)</td><td>m3</td><td>12,00</td><td>5,00</td><td>6,50</td><td>11,50</td><td>0,50</td><td>40,00</td><td>38,33</td></tr>' +
        '<tr><td>2</td><td>4.1.2</td><td>Pekerjaan pasangan bata merah (contoh)</td><td>m2</td><td>150,00</td><td>80,00</td><td>68,25</td><td>148,25</td><td>1,75</td><td>60,00</td><td>59,30</td></tr></tbody></table>' +
        '<p>Rekap progres (contoh, dari angka dummy di atas): bobot tercapai kumulatif 97,63%; bobot periode ini 48,97%. Deviasi terhadap kurva S rencana: [ISI: deviasi % bila data rencana diberikan].</p>' +
        '<p>Lampiran pendukung opname: (1) back-up volume hasil pengukuran bersama beserta sketsa dimensi terukur; (2) hasil uji mutu pekerjaan terkait; (3) foto progres dari titik tetap. Pekerjaan yang belum lulus uji mutu tidak dimasukkan ke dalam opname periode ini.</p>',
      catatan: 'Selisih dan sisa volume dicatat apa adanya dan menjadi bahan evaluasi para pihak; berita acara ini menjadi dasar perhitungan pembayaran prestasi (BAPP) dan tidak dengan sendirinya menyatakan persetujuan pembayaran.',
    }),
  },
  'laporan-mingguan': {
    id: 'laporan-mingguan',
    fields: [
      F_TANGGAL,
      { key: 'mingguKe', label: 'Minggu Ke-', placeholder: 'mis. 12' },
      { key: 'periodeMingguan', label: 'Periode Laporan', placeholder: 'mis. 13–19 Oktober 2026' },
      F_LOKASI,
      { key: 'bobotRencana', label: 'Bobot Rencana Kumulatif % (dari kurva S)', placeholder: 'mis. 45,50' },
      { key: 'bobotRealisasi', label: 'Bobot Realisasi Kumulatif %', placeholder: 'mis. 42,10' },
    ],
    scaffold:
      'Struktur LAPORAN MINGGUAN: identitas (proyek, minggu ke-, periode, lokasi), tabel bobot rencana vs realisasi berkolom Uraian Pekerjaan | Bobot Rencana % | Bobot Realisasi % | Deviasi % (deviasi = realisasi − rencana; hitung hanya dari angka pengguna) beserta baris total kumulatif, penilaian deviasi terhadap ambang kontrak kritis SCM: deviasi terlambat >10% pada realisasi rencana 0–70% dan >5% pada 70–100% dinyatakan sebagai indikasi kontrak kritis yang memerlukan Show Cause Meeting (SCM) — nyatakan ambang yang tertulis di kontrak/SSUK terkait bila diberikan pengguna, pekerjaan selesai & berjalan minggu ini, tabel material & tenaga, kendala & solusi, foto/dokumentasi (tandai [ISI: keterangan foto] bila tidak diberikan), look-ahead rencana 2 minggu ke depan (pekerjaan, kebutuhan material/tenaga/peralatan, titik kritis), rencana pemulihan bila deviasi negatif.',
    aiGuidance:
      'Angka bobot rencana/realisasi dan deviasi hanya dari data pengguna (field bobotRencana/bobotRealisasi atau input eksplisit); jangan mengarang persentase realisasi atau menyatakan kontrak kritis tanpa angka deviasi dari pengguna. Deviasi dihitung realisasi dikurangi rencana dan ditampilkan apa adanya, termasuk bila negatif.',
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'LM',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">LAPORAN MINGGUAN PEKERJAAN</h1>',
      '<p>Nama Proyek: Pembangunan Rumah Tinggal 2 Lantai (contoh)<br>Minggu Ke-: [ISI: minggu ke-]<br>Periode: [ISI: periode laporan]<br>Lokasi: [ISI: lokasi pekerjaan]</p>',
      '<h2>A. Bobot Rencana vs Realisasi</h2>',
      '<p>Angka bobot pada contoh ini sengaja dikosongkan — bobot hanya boleh diisi dari kurva S dan pengukuran progres yang sebenarnya.</p>',
      '<table><tbody><tr><th>No</th><th>Uraian Pekerjaan</th><th>Bobot Rencana %</th><th>Bobot Realisasi %</th><th>Deviasi %</th></tr>' +
        '<tr><td>1</td><td>Pekerjaan struktur lantai 1 (contoh uraian)</td><td>—</td><td>—</td><td>—</td></tr>' +
        '<tr><td>2</td><td>Pekerjaan pasangan dinding (contoh uraian)</td><td>—</td><td>—</td><td>—</td></tr>' +
        '<tr><td></td><td><strong>Kumulatif</strong></td><td>[ISI: bobot rencana kumulatif]</td><td>[ISI: bobot realisasi kumulatif]</td><td>[ISI: deviasi = realisasi − rencana]</td></tr></tbody></table>',
      '<p>Penilaian deviasi: deviasi terlambat melebihi 10% pada tahap rencana 0–70% atau melebihi 5% pada tahap 70–100% merupakan indikasi kontrak kritis yang memerlukan Show Cause Meeting (SCM) sesuai ambang pada kontrak terkait. Kesimpulan minggu ini: [ISI: kesimpulan berdasarkan angka deviasi pengguna].</p>',
      '<h2>B. Pekerjaan Minggu Ini</h2>',
      '<p>Pekerjaan selesai: [ISI: pekerjaan yang selesai minggu ini].<br>Pekerjaan berjalan: [ISI: pekerjaan yang sedang berjalan].</p>',
      '<h2>C. Material dan Tenaga</h2>',
      '<table><tbody><tr><th>No</th><th>Material / Tenaga</th><th>Jumlah</th><th>Keterangan</th></tr><tr><td>1</td><td>[ISI: material atau tenaga minggu ini]</td><td>—</td><td>—</td></tr></tbody></table>',
      '<h2>D. Kendala dan Solusi</h2>',
      '<p>Kendala: [ISI: kendala aktual — tulis "Tidak ada" bila memang tidak ada].<br>Solusi/tindak lanjut: [ISI: solusi yang diambil].</p>',
      '<h2>E. Look-Ahead Dua Minggu ke Depan</h2>',
      '<table><tbody><tr><th>No</th><th>Rencana Pekerjaan</th><th>Kebutuhan Material/Tenaga/Peralatan</th><th>Titik Kritis</th></tr><tr><td>1</td><td>[ISI: rencana pekerjaan 2 minggu ke depan]</td><td>[ISI: kebutuhan sumber daya]</td><td>[ISI: titik kritis/risiko]</td></tr></tbody></table>',
      '<p>Dokumentasi foto: [ISI: keterangan foto progres minggu ini].</p>',
      TTD2('Dibuat oleh,<br>Pelaksana Lapangan', 'Diperiksa oleh,<br>Pengawas Lapangan'),
    ].join(''),
  },
  'laporan-k3': {
    id: 'laporan-k3',
    fields: [F_TANGGAL, F_LOKASI, { key: 'petugasK3', label: 'Petugas K3', placeholder: 'Nama petugas K3' }],
    scaffold:
      'Struktur LAPORAN K3: kondisi umum lokasi, toolbox meeting, inspeksi APD & peralatan, temuan unsafe act/condition (tabel), insiden/nearmiss (hanya bila diberikan pengguna), tindak lanjut & penanggung jawab.',
    aiGuidance: 'Insiden/nearmiss jangan dikarang; tulis hanya yang diberikan pengguna.',
    reference: {
      sourceName: 'Praktik pelaporan K3 (keselamatan & kesehatan kerja) proyek konstruksi',
      verification: 'belum-terverifikasi',
      scope: 'Format mengikuti rencana K3 proyek, ketentuan kontrak, dan SOP organisasi — bukan format baku yang diatur SNI.',
      reviewedAt: REVIEWED,
    },
    meterai: 'tidak-wajib',
    documentCode: 'LK3',
  },
  'surat-penawaran': {
    id: 'surat-penawaran',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true },
      { key: 'perihal', label: 'Perihal', required: true },
      { key: 'ruangLingkup', label: 'Ruang Lingkup yang Ditawarkan', type: 'textarea', placeholder: 'Lingkup pekerjaan/jasa yang ditawarkan' },
      { key: 'nilaiPenawaran', label: 'Nilai Penawaran (bila tidak memakai total RAB proyek)', placeholder: 'mis. Rp 250.000.000' },
      { key: 'masaBerlaku', label: 'Masa Berlaku Penawaran (hari kalender)', placeholder: 'mis. 30' },
    ],
    scaffold:
      'Struktur SURAT PENAWARAN: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." (tanpa kata "Kepada"), salam pembuka, pembuka yang merujuk permintaan/undangan/dokumen pemilihan, ruang lingkup yang ditawarkan, nilai penawaran angka + terbilang, masa berlaku penawaran dari field, syarat & ketentuan, manifes lampiran bernomor bila ada lampiran, penutup kanonis, blok tanda tangan pejabat berwenang + cap. Rincian harga HANYA bila pengguna memberikan angkanya — jangan mengarang harga, tandai [ISI: rincian harga] bila belum diberikan.',
    aiGuidance:
      'Nilai penawaran HANYA dari totalNilaiRab konteks proyek terverifikasi atau angka yang diberikan pengguna; sebutkan basisnya (Grand Total) apa adanya. Terbilang WAJIB diambil dari field konteks terbilangTotalRab bila tersedia; bila kosong tulis [ISI: terbilang] — jangan menulis terbilang dari ingatan model. Masa berlaku HANYA dari field masaBerlaku pengguna — bila kosong tandai [ISI: masa berlaku penawaran], jangan mengunci 30/60 hari.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SPH',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<p>Nomor: 0xx/SPH/CONTOH/2026<br>Lampiran: 1 (satu) berkas<br>Sifat: Biasa<br>Perihal: Penawaran Pekerjaan (Contoh)</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      '<p>Yth.<br><strong>Bapak/Ibu Pimpinan Pemberi Tugas (Contoh)</strong><br>di Tempat</p>',
      '<p>Dengan hormat,</p>',
      '<p>Menindaklanjuti permintaan penawaran pekerjaan pada proyek yang Bapak/Ibu kelola, dengan ini kami mengajukan penawaran untuk lingkup pekerjaan berikut: [ISI: ruang lingkup yang ditawarkan].</p>',
      '<p>Total nilai penawaran kami sebesar <strong>[ISI: nilai penawaran]</strong> ([ISI: terbilang]), sudah termasuk PPN. Nilai tersebut mengikuti total RAB proyek aktif (Grand Total) bila proyek dipilih; rincian harga mengikuti rekapitulasi RAB proyek dan tidak diubah dalam surat ini.</p>',
      '<p>Penawaran ini berlaku selama [ISI: masa berlaku penawaran] sejak tanggal surat ini diterbitkan. Jangka waktu pelaksanaan dihitung sejak Surat Perintah Mulai Kerja (SPMK) diterbitkan. Syarat dan ketentuan umum mengikuti dokumen kontrak/SPK yang disepakati para pihak.</p>',
      '<p>Manifes lampiran:</p><ol><li>Rekapitulasi RAB/daftar kuantitas dan harga.</li><li>Jadwal pelaksanaan pekerjaan.</li><li>Dokumen kualifikasi perusahaan (NIB, NPWP, dan sertifikat terkait).</li></ol>',
      '<p>Demikian surat penawaran ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.</p>',
      '<p>Hormat kami,<br><strong>PT Contoh Konstruksi</strong></p>',
      TTD2('C. Pemimpin, ST<br>Project Manager', '&nbsp;'),
    ].join(''),
    subtypes: [
      {
        id: 'pemerintah',
        label: 'Surat Penawaran Pemerintah (LKPP)',
        fields: [
          { key: 'nomorDokumenPemilihan', label: 'Nomor Dokumen Pemilihan / Undangan', placeholder: 'Nomor dokumen pemilihan yang dirujuk' },
          { key: 'jangkaWaktuSpmk', label: 'Jangka Waktu Pelaksanaan sejak SPMK (hari kalender)', placeholder: 'mis. 180' },
          { key: 'identitasPenawar', label: 'Identitas Penawar (badan usaha, NIB, NPWP)', type: 'textarea', placeholder: 'Nama badan usaha, alamat, NIB, NPWP penawar' },
        ],
        scaffold:
          'Struktur SURAT PENAWARAN PEMERINTAH (model LKPP): identitas penawar lengkap (nama badan usaha, alamat, NIB, NPWP, nama penandatangan berwenang) sebagai tabel Identitas Penawar (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi, tanggal, alamat tujuan "Yth." Pokja Pemilihan/pejabat pengadaan (tanpa kata "Kepada"), salam pembuka, pembuka merujuk dokumen pemilihan (nomor dari field nomorDokumenPemilihan) dan pernyataan telah mempelajari dokumen pemilihan, nilai penawaran angka + terbilang dengan keterangan tegas SUDAH TERMASUK PPN, jangka waktu pelaksanaan sejak SPMK (field jangkaWaktuSpmk), masa berlaku penawaran (field masaBerlaku — mengikuti dokumen pemilihan), pernyataan kesanggupan dan tunduk pada dokumen pemilihan serta ketentuan yang berlaku, manifes lampiran bernomor (daftar seluruh lampiran penawaran satu per satu), penutup kanonis, tanda tangan pejabat berwenang + cap. Terbilang dari konteks terbilangTotalRab bila tersedia, selain itu [ISI: terbilang].',
        aiGuidance:
          'Masa berlaku dan jangka waktu HANYA dari field pengguna/dokumen pemilihan — masa berlaku yang salah dapat menggugurkan penawaran, jadi jangan mengarang angka. Nilai HANYA dari totalNilaiRab konteks atau angka pengguna, dinyatakan termasuk PPN apa adanya. Jangan menyatakan sanggup/tunduk melebihi pernyataan yang diberikan pengguna.',
        sampleHtml: [
          CONTOH_BANNER_HTML,
          '<p>Nomor: 0xx/SPH/CONTOH/2026<br>Lampiran: 1 (satu) berkas<br>Sifat: Biasa<br>Perihal: Penawaran Pekerjaan (Contoh)</p>',
          '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
          '<p>Yth.<br><strong>Pokja Pemilihan Pemberi Tugas (Contoh)</strong><br>di Tempat</p>',
          '<p>Dengan hormat,</p>',
          '<p>Menindaklanjuti Dokumen Pemilihan Nomor [ISI: nomor dokumen pemilihan] untuk pekerjaan berikut, setelah mempelajari dokumen pemilihan dengan ini kami mengajukan penawaran untuk lingkup pekerjaan: [ISI: ruang lingkup yang ditawarkan].</p>',
          '<p>Identitas penawar: PT Contoh Konstruksi, berkedudukan di [ISI: alamat badan usaha], NIB [ISI: NIB], NPWP [ISI: NPWP], diwakili penandatangan berwenang di bawah ini.</p>',
          '<p>Total nilai penawaran kami sebesar <strong>[ISI: nilai penawaran]</strong> ([ISI: terbilang]), sudah termasuk PPN. Nilai tersebut mengikuti total RAB proyek aktif (Grand Total) bila proyek dipilih; rincian harga mengikuti rekapitulasi RAB proyek dan tidak diubah dalam surat ini.</p>',
          '<p>Jangka waktu pelaksanaan adalah [ISI: jangka waktu pelaksanaan sejak SPMK] hari kalender sejak Surat Perintah Mulai Kerja (SPMK) diterbitkan. Penawaran ini berlaku selama [ISI: masa berlaku penawaran] sejak tanggal surat ini diterbitkan, sesuai dokumen pemilihan.</p>',
          '<p>Dengan disampaikannya surat penawaran ini, kami menyatakan sanggup melaksanakan pekerjaan sesuai dokumen pemilihan dan tunduk pada ketentuan yang berlaku.</p>',
          '<p>Manifes lampiran:</p><ol><li>Surat penawaran harga beserta daftar kuantitas dan harga.</li><li>Dokumen kualifikasi (NIB, NPWP, sertifikat badan usaha).</li><li>Jadwal pelaksanaan dan metode pelaksanaan ringkas.</li><li>Pakta integritas.</li></ol>',
          '<p>Demikian surat penawaran ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.</p>',
          '<p>Hormat kami,<br><strong>PT Contoh Konstruksi</strong></p>',
          TTD2('C. Pemimpin, ST<br>Project Manager', '&nbsp;'),
        ].join(''),
      },
      {
        id: 'swasta',
        label: 'Surat Penawaran Swasta',
        fields: [
          { key: 'nomorRfq', label: 'Nomor Permintaan Penawaran/RFQ (bila ada)', placeholder: 'Nomor RFQ atau rujukan permintaan klien' },
          { key: 'lingkupTidakTermasuk', label: 'Yang TIDAK Termasuk (exclusion)', type: 'textarea', placeholder: 'Pekerjaan/biaya di luar lingkup penawaran' },
          { key: 'syaratPembayaran', label: 'Syarat Pembayaran (DP/termin)', type: 'textarea', placeholder: 'mis. DP 30% saat tanda tangan, termin berbasis progres, pelunasan saat serah terima' },
        ],
        scaffold:
          'Struktur SURAT PENAWARAN SWASTA: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan); NIB/NPWP dicantumkan pada tabel identitas penawar untuk kredibilitas, tanggal, alamat tujuan "Yth." nama orang + jabatan + perusahaan penerima (tanpa kata "Kepada"), salam pembuka, pembuka menanggapi permintaan penawaran/RFQ (nomor dari field nomorRfq bila ada) atau hasil survei/pertemuan, ringkasan kebutuhan klien 2–3 kalimat, lingkup pekerjaan spesifik (jenis, lokasi, spesifikasi, volume), daftar yang TIDAK termasuk (exclusion dari field lingkupTidakTermasuk — penangkal scope creep), tabel rincian harga bila angka diberikan pengguna + total angka + terbilang + keterangan termasuk/belum termasuk PPN secara eksplisit, syarat pembayaran DP/termin dari field syaratPembayaran, jadwal pelaksanaan dihitung sejak DP diterima/sejak SPMK (bukan sejak tanggal surat), masa berlaku penawaran 7–30 hari dari field masaBerlaku, garansi & ketentuan perubahan harga bila diberikan pengguna, penutup kanonis + kontak klarifikasi, tanda tangan pejabat berwenang + cap, manifes lampiran bernomor (rincian harga/RAB penawaran, jadwal pelaksanaan, dokumen kualifikasi perusahaan, pernyataan kesanggupan). Terbilang dari konteks terbilangTotalRab bila tersedia, selain itu [ISI: terbilang].',
        aiGuidance:
          'Exclusion list, syarat pembayaran, masa berlaku, dan garansi HANYA dari field/input pengguna; bila kosong tandai [ISI: …] — jangan mengarang skema DP/termin atau masa garansi. Nilai HANYA dari totalNilaiRab konteks atau angka pengguna; nyatakan termasuk/belum termasuk PPN apa adanya sesuai data pengguna.',
        sampleHtml: [
          CONTOH_BANNER_HTML,
          '<p>Nomor: 0xx/SPH/CONTOH/2026<br>Lampiran: 1 (satu) berkas<br>Sifat: Biasa<br>Perihal: Penawaran Harga Pekerjaan (Contoh)</p>',
          '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
          '<p>Yth.<br><strong>Bapak/Ibu Pimpinan Pemberi Tugas (Contoh)</strong><br>di Tempat</p>',
          '<p>Dengan hormat,</p>',
          '<p>Menindaklanjuti permintaan penawaran Bapak/Ibu, dengan ini kami sampaikan penawaran harga untuk lingkup pekerjaan berikut: [ISI: ruang lingkup yang ditawarkan]. Penawaran ini disusun berdasarkan kebutuhan yang Bapak/Ibu sampaikan dan hasil peninjauan kami.</p>',
          '<p>Yang tidak termasuk dalam penawaran ini: [ISI: daftar pekerjaan/biaya di luar lingkup]. Pekerjaan di luar lingkup di atas dihitung sebagai pekerjaan tambah berdasarkan kesepakatan tertulis kedua pihak.</p>',
          '<p>Total nilai penawaran kami sebesar <strong>[ISI: nilai penawaran]</strong> ([ISI: terbilang]). Harga tersebut mengikuti total RAB proyek aktif (Grand Total) bila proyek dipilih; keterangan termasuk/belum termasuk PPN: [ISI: keterangan PPN]. Rincian harga mengikuti rekapitulasi RAB proyek dan tidak diubah dalam surat ini.</p>',
          '<p>Syarat pembayaran: [ISI: syarat pembayaran DP/termin]. Jangka waktu pelaksanaan dihitung sejak uang muka diterima atau sejak Surat Perintah Mulai Kerja diterbitkan.</p>',
          '<p>Penawaran ini berlaku selama [ISI: masa berlaku penawaran] sejak tanggal surat ini diterbitkan; lewat dari jangka waktu tersebut harga dapat ditinjau kembali.</p>',
          '<p>Manifes lampiran:</p><ol><li>Rincian harga penawaran (RAB penawaran).</li><li>Jadwal pelaksanaan pekerjaan.</li><li>Dokumen kualifikasi perusahaan (NIB, NPWP, dan sertifikat terkait).</li><li>Surat pernyataan kesanggupan melaksanakan pekerjaan.</li></ol>',
          '<p>Demikian surat penawaran ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.</p>',
          '<p>Hormat kami,<br><strong>PT Contoh Konstruksi</strong></p>',
          TTD2('C. Pemimpin, ST<br>Project Manager', '&nbsp;'),
        ].join(''),
      },
    ],
  },
  'surat-undangan': {
    id: 'surat-undangan',
    fields: [F_NOMOR, F_TANGGAL, F_SIFAT, { key: 'tujuanSurat', label: 'Tujuan Undangan (Yth.)', required: true }, { key: 'acara', label: 'Nama Acara', required: true }, { key: 'waktuTempat', label: 'Hari/Tanggal, Jam & Tempat', required: true, placeholder: 'mis. Senin, 2 Nov 2026, 09.00 WIB, Kantor Proyek' }],
    scaffold:
      'Struktur SURAT UNDANGAN: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." (tanpa kata "Kepada"), salam pembuka, maksud undangan, nama acara, hari/tanggal/jam/tempat acara dari field, agenda singkat, permohonan konfirmasi kehadiran, penutup kanonis, tanda tangan pengundang.',
    aiGuidance: 'Nama acara, waktu, dan tempat HANYA dari field/input pengguna; bila kosong tandai [ISI: …] — jangan mengarang jadwal acara.',
    reference: REF_ADMIN,
    meterai: 'tidak-wajib',
    documentCode: 'UND',
    sampleHtml: suratSample({
      perihal: 'Undangan Rapat Koordinasi (Contoh)',
      tujuan: 'Bapak/Ibu Pimpinan PT Contoh Konsultan selaku Konsultan Pengawas',
      isi: '<p>Melalui surat ini kami mengundang Bapak/Ibu untuk menghadiri Rapat Koordinasi Mingguan (contoh) yang akan dilaksanakan pada:</p><p>Hari/Tanggal: Senin, 2 November 2026 (contoh)<br>Waktu: 09.00 WIB s.d. selesai<br>Tempat: Kantor Proyek (contoh)</p><p>Agenda: evaluasi progres mingguan, kendala lapangan, dan rencana pekerjaan minggu berikutnya. Sehubungan dengan pentingnya rapat, kami mohon konfirmasi kehadiran.</p>',
      tembusan: 'Seluruh peserta rapat (contoh).',
    }),
  },

  /* ---------------------------------------------------------------- */
  /* Template baru RISET-2 (2026-12-04)                                */
  /* ---------------------------------------------------------------- */

  bapp: {
    id: 'bapp',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'terminKe', label: 'Termin Ke-', required: true, placeholder: 'mis. 2' },
      { key: 'nomorBapMc', label: 'Nomor BAP/MC Rujukan', placeholder: 'Nomor BA opname/MC periode terkait' },
      { key: 'prestasiKumulatifBaru', label: 'Nilai Prestasi Kumulatif Baru (Rp)', placeholder: 'Nilai prestasi s.d. periode ini' },
      { key: 'prestasiKumulatifLalu', label: 'Nilai Prestasi Kumulatif Lalu (Rp)', placeholder: 'Nilai prestasi s.d. periode lalu' },
      { key: 'persenUangMuka', label: 'Persentase Uang Muka (%)', placeholder: 'mis. 20' },
      { key: 'hariKeterlambatan', label: 'Hari Keterlambatan (0 bila tidak ada)', placeholder: 'mis. 0' },
      { key: 'rekeningTujuan', label: 'Rekening Tujuan (bank, nomor, atas nama badan usaha)', placeholder: 'Rekening atas nama badan usaha sesuai kontrak' },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur BERITA ACARA PEMBAYARAN PRESTASI (BAPP): judul & nomor, pembuka hari/tanggal terbilang, para pihak (PPK/Pemberi Tugas dan Penyedia) dengan komparisi, dasar (kontrak, BAP/MC rujukan dari field nomorBapMc, laporan verifikasi pengawas, kurva S), BLOK HITUNG WAJIB berurutan: (a) Nilai prestasi fisik kumulatif baru; (b) Nilai prestasi fisik kumulatif lalu; (c) Nilai tagihan bruto termin ini = (a) − (b); potongan: (d) pengembalian uang muka proporsional = persentase uang muka × nilai bruto; (e) retensi pemeliharaan 5% × nilai bruto (bila tanpa jaminan pemeliharaan); (f) denda keterlambatan = 1‰ per hari × hari keterlambatan × nilai kontrak/bagian kontrak sebelum PPN; (g) jumlah tagihan bersih sebelum pajak = (c) − (d) − (e) − (f); PPN dan PPh final dicatat sebagai pungutan/potongan pajak negara sesuai ketentuan (jangan menghitung tarif pajak tanpa field/data pengguna). Terbilang jumlah bersih: ambil dari konteks terbilang bila tersedia, selain itu [ISI: terbilang]. Pernyataan hak bayar termin ke-N (field terminKe), rekening tujuan atas nama badan usaha sesuai kontrak (field rekeningTujuan), berkas pendukung yang dinyatakan (permohonan pembayaran, MC rekap, back-up kuantitas, hasil uji mutu, laporan berkala + kurva S, foto titik tetap, kuitansi bermeterai + faktur pajak), penutup, tanda tangan PPK + Penyedia. ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'Angka prestasi, persentase uang muka, hari keterlambatan, dan rekening HANYA dari field/input pengguna; bruto dan potongan dihitung hanya dari angka tersebut dengan rumus pada scaffold dan ditampilkan langkahnya — bila angka belum diberikan tandai [ISI: …], jangan mengarang nilai tagihan. Terbilang dari konteks bila tersedia, selain itu [ISI: terbilang]. Jangan menyatakan pembayaran telah disetujui/dicairkan; BAPP adalah dasar pengajuan pembayaran. ' + KOMPARISI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'BAPP',
    chainPredecessors: ['berita-acara:opname'],
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">BERITA ACARA PEMBAYARAN PRESTASI</h1>',
      '<p style="text-align: center">Nomor: 001/BAPP/CONTOH/X/2026</p>',
      '<p>Pada hari ini, Kamis, tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026), kami yang bertanda tangan di bawah ini menyatakan telah mengadakan perhitungan pembayaran atas kemajuan pekerjaan Pembangunan Rumah Tinggal 2 Lantai (contoh):</p>',
      '<p><strong>PIHAK PERTAMA</strong> — A. Contoh, ST, Pejabat Pembuat Komitmen (PPK) selaku Pemberi Tugas.</p>',
      '<p><strong>PIHAK KEDUA</strong> — B. Teladan, ST, Direktur PT Contoh Konstruksi selaku Penyedia.</p>',
      '<h2>A. Dasar Perhitungan</h2>',
      '<ol><li>Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy).</li><li>Berita Acara Pemeriksaan/Opname (BAP/MC) Nomor [ISI: nomor BAP/MC rujukan] periode terkait.</li><li>Laporan verifikasi pengawas dan kurva S realisasi.</li></ol>',
      '<h2>B. Perhitungan Pembayaran Termin</h2>',
      '<p>Angka pada contoh ini sengaja dikosongkan — nilai prestasi hanya boleh diisi dari opname/MC yang terverifikasi.</p>',
      '<table><tbody><tr><th>No</th><th>Uraian</th><th>Nilai (Rp)</th></tr>' +
        '<tr><td>a</td><td>Nilai prestasi fisik kumulatif baru</td><td>[ISI: prestasi kumulatif baru]</td></tr>' +
        '<tr><td>b</td><td>Nilai prestasi fisik kumulatif lalu</td><td>[ISI: prestasi kumulatif lalu]</td></tr>' +
        '<tr><td>c</td><td><strong>Nilai tagihan bruto termin ini (a − b)</strong></td><td>[ISI: bruto]</td></tr>' +
        '<tr><td>d</td><td>Potongan pengembalian uang muka proporsional (% uang muka × c)</td><td>[ISI: potongan uang muka]</td></tr>' +
        '<tr><td>e</td><td>Potongan retensi pemeliharaan 5% × c</td><td>[ISI: retensi]</td></tr>' +
        '<tr><td>f</td><td>Potongan denda keterlambatan 1‰ × hari keterlambatan × nilai kontrak sebelum PPN</td><td>[ISI: denda — tulis 0 bila tidak ada]</td></tr>' +
        '<tr><td>g</td><td><strong>Jumlah tagihan bersih sebelum pajak (c − d − e − f)</strong></td><td>[ISI: bersih]</td></tr></tbody></table>',
      '<p>Terbilang: [ISI: terbilang]. PPN dan PPh final dipungut/dipotong sesuai ketentuan perpajakan yang berlaku dan dicatat pada dokumen pembayaran.</p>',
      '<h2>C. Hak Bayar dan Rekening Tujuan</h2>',
      '<p>Berdasarkan perhitungan di atas, PIHAK KEDUA berhak mengajukan pembayaran Termin [ISI: termin ke-] sebesar jumlah bersih tersebut. Pembayaran ditransfer ke rekening: Bank [ISI: nama bank], Nomor Rekening [ISI: nomor rekening], atas nama [ISI: nama badan usaha sesuai kontrak].</p>',
      '<h2>D. Penutup</h2>',
      '<p>Demikian Berita Acara Pembayaran Prestasi ini dibuat dengan sebenarnya untuk dipergunakan sebagai dasar pembayaran termin terkait.</p>',
      TTD2('PIHAK PERTAMA<br>Pemberi Tugas/PPK', 'PIHAK KEDUA<br>Penyedia'),
    ].join(''),
  },
  spk: {
    id: 'spk',
    fields: [
      F_NOMOR, F_TANGGAL, F_PIHAK1, F_PIHAK2,
      { key: 'paketPekerjaan', label: 'Paket Pekerjaan', required: true, placeholder: 'Nama paket pekerjaan' },
      { key: 'sumberDana', label: 'Sumber Dana (DIPA/DPA & mata anggaran, mode pemerintah)', placeholder: 'mis. DIPA Tahun Anggaran 2026, mata anggaran kegiatan …' },
      { key: 'nilaiSpk', label: 'Nilai SPK termasuk PPN (Rp)', placeholder: 'Nilai kontrak termasuk PPN' },
      {
        key: 'jenisKontrakSpk', label: 'Jenis Kontrak', type: 'select',
        options: [
          { value: 'lumsum', label: 'Lumsum' },
          { value: 'harga-satuan', label: 'Harga Satuan' },
          { value: 'gabungan', label: 'Gabungan Lumsum & Harga Satuan' },
        ],
      },
      { key: 'waktuPelaksanaan', label: 'Waktu Pelaksanaan (hari kalender)', placeholder: 'mis. 90' },
      { key: 'ambangNilaiSpk', label: 'Ambang nilai SPK (sesuai regulasi pengadaan yang berlaku — Perpres 46/2025; verifikasi ke JDIH LKPP)', placeholder: 'Isi ambang yang berlaku saat SPK diterbitkan — jangan menebak' },
      { key: 'nomorBaPengadaan', label: 'Nomor & Tanggal BA Hasil Pengadaan Langsung/Negosiasi (mode pemerintah)', placeholder: 'Nomor BA hasil pengadaan langsung' },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur SURAT PERINTAH KERJA (SPK): (1) LEMBAR MUKA berbentuk tabel identitas: kop satuan kerja/pemberi kerja, judul SPK, nomor & tanggal SPK, nama PPK/pemberi kerja dan nama penyedia beserta komparisi, paket pengadaan (field paketPekerjaan), nomor & tanggal surat undangan/permintaan penawaran, nomor & tanggal BA hasil pengadaan langsung/negosiasi (field nomorBaPengadaan, mode pemerintah), sumber dana (field sumberDana, mode pemerintah), nilai kontrak termasuk PPN angka + terbilang (field nilaiSpk; terbilang dari konteks bila tersedia, selain itu [ISI: terbilang]), jenis kontrak (field jenisKontrakSpk), waktu pelaksanaan hari kalender (field waktuPelaksanaan), ambang nilai SPK dicatat sebagai parameter regulasi dari field ambangNilaiSpk (sesuai Perpres 46/2025 — verifikasi ke JDIH LKPP; JANGAN menulis angka ambang sebagai aturan tetap). (2) TABEL BoQ RINGKAS: No | Uraian | Kuantitas | Satuan | Harga Satuan | Total; jumlah, PPN, nilai total. (3) INSTRUKSI KEPADA PENYEDIA (baku): penagihan hanya setelah pekerjaan selesai dibuktikan BAST; denda keterlambatan 1‰ (1/1000) per hari kalender dari nilai kontrak/sisa bagian kontrak sebelum PPN; kewajiban mematuhi Syarat Umum SPK terlampir. (4) SYARAT UMUM SPK ringkas — klausul inti: itikad baik; lingkup pekerjaan; hukum yang berlaku (hukum Republik Indonesia); penyedia mandiri; harga SPK termasuk keuntungan, pajak, overhead, asuransi; hak kepemilikan; cacat mutu (tanggung jawab 12 bulan setelah serah terima); perpajakan; larangan pengalihan/subkontrak (kecuali ganti nama karena merger/konsolidasi); jadwal & SPMK; asuransi; penanggungan & risiko; pemeliharaan lingkungan; pengawasan & pemeriksaan; pengujian; laporan hasil pekerjaan (buku harian, laporan mingguan/bulanan, foto); waktu penyelesaian; serah terima pekerjaan; perubahan SPK hanya melalui addendum; peristiwa kompensasi; perpanjangan waktu; penghentian & pemutusan SPK; jaminan bebas cacat mutu/garansi; pembayaran (tagihan + laporan kemajuan, dipotong denda/pajak/retensi); denda; penyelesaian perselisihan (musyawarah, lalu mediasi/konsiliasi/arbitrase/pengadilan — pilih satu forum final); larangan pemberian komisi/gratifikasi. Mode swasta sederhana: ganti klausul pemerintah (sumber dana DIPA, daftar hitam/KKN) dengan klausul wanprestasi KUHPerdata. (5) Blok tanda tangan PPK & penyedia bermeterai dengan 2 saksi. ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'Nilai SPK, waktu pelaksanaan, sumber dana, dan ambang regulasi HANYA dari field/input pengguna; ambang SPK-vs-perjanjian adalah parameter berlabel regulasi — jangan menuliskan angka ambang dari ingatan model sebagai aturan. BoQ ringkas hanya dari data pengguna/RAB proyek; jangan mengarang harga satuan. ' + METERAI_GUIDANCE + ' ' + KOMPARISI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'SPK',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">SURAT PERINTAH KERJA (SPK)</h1>',
      '<p style="text-align: center">Nomor: 001/SPK/CONTOH/X/2026<br>Tanggal: 22 Oktober 2026 (contoh)</p>',
      '<h2>A. Identitas SPK</h2>',
      '<table><tbody>' +
        '<tr><td>Paket Pekerjaan</td><td>[ISI: nama paket pekerjaan]</td></tr>' +
        '<tr><td>Pejabat Penandatangan Kontrak / Pemberi Kerja</td><td>[ISI: nama & jabatan]</td></tr>' +
        '<tr><td>Penyedia</td><td>PT Contoh Konstruksi — [ISI: nama & jabatan penandatangan]</td></tr>' +
        '<tr><td>Nomor & Tanggal BA Hasil Pengadaan Langsung</td><td>[ISI: nomor & tanggal BA — mode pemerintah]</td></tr>' +
        '<tr><td>Sumber Dana</td><td>[ISI: DIPA/DPA & mata anggaran — mode pemerintah]</td></tr>' +
        '<tr><td>Nilai SPK (termasuk PPN)</td><td>[ISI: nilai SPK] ([ISI: terbilang])</td></tr>' +
        '<tr><td>Jenis Kontrak</td><td>[ISI: lumsum / harga satuan / gabungan]</td></tr>' +
        '<tr><td>Waktu Pelaksanaan</td><td>[ISI: jumlah] hari kalender</td></tr>' +
        '<tr><td>Ambang Nilai SPK</td><td>Sesuai regulasi pengadaan yang berlaku (Perpres 46/2025; verifikasi ke JDIH LKPP): [ISI: ambang yang berlaku]</td></tr>' +
        '</tbody></table>',
      '<h2>B. Daftar Kuantitas dan Harga (Ringkas)</h2>',
      '<table><tbody><tr><th>No</th><th>Uraian</th><th>Kuantitas</th><th>Satuan</th><th>Harga Satuan (Rp)</th><th>Total (Rp)</th></tr>' +
        '<tr><td>1</td><td>[ISI: uraian pekerjaan]</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>' +
        '<tr><td></td><td>Jumlah</td><td></td><td></td><td></td><td>[ISI: jumlah]</td></tr>' +
        '<tr><td></td><td>PPN</td><td></td><td></td><td></td><td>[ISI: PPN]</td></tr>' +
        '<tr><td></td><td><strong>Nilai SPK</strong></td><td></td><td></td><td></td><td>[ISI: nilai SPK]</td></tr></tbody></table>',
      '<h2>C. Instruksi kepada Penyedia</h2>',
      '<ol><li>Penagihan pembayaran hanya dapat dilakukan setelah pekerjaan selesai dan dibuktikan dengan Berita Acara Serah Terima (BAST).</li><li>Keterlambatan penyelesaian pekerjaan dikenakan denda sebesar 1‰ (1/1000) per hari kalender dari nilai kontrak atau sisa bagian kontrak yang terlambat, sebelum PPN.</li><li>Penyedia wajib mematuhi Syarat Umum SPK yang terlampir dan merupakan satu kesatuan dengan SPK ini.</li></ol>',
      '<h2>D. Syarat Umum SPK (Ringkas)</h2>',
      '<p>Para pihak beritikad baik dan Penyedia bertanggung jawab penuh atas personel serta hasil pekerjaannya. Harga SPK sudah termasuk keuntungan, pajak, overhead, dan asuransi. Penyedia bertanggung jawab atas cacat mutu selama 12 (dua belas) bulan setelah serah terima. Pengalihan dan subkontrak dilarang kecuali karena perubahan nama badan usaha. Perubahan SPK hanya sah melalui addendum. Pembayaran dilakukan berdasarkan tagihan dan laporan kemajuan, dipotong denda, pajak, dan retensi sesuai ketentuan. Perselisihan diselesaikan secara musyawarah, dan apabila tidak tercapai kesepakatan melalui forum final yang dipilih para pihak dalam SPK ini. Pemberian komisi/gratifikasi merupakan pelanggaran mendasar SPK. Ketentuan lengkap Syarat Umum SPK terlampir pada dokumen ini.</p>',
      '<p>SPK ini dibuat dalam rangkap secukupnya, rangkap asli bermeterai Rp10.000, masing-masing mempunyai kekuatan hukum yang sama.</p>',
      TTD_SAKSI('Pejabat Penandatangan Kontrak / Pemberi Kerja', 'Untuk dan atas nama Penyedia<br>PT Contoh Konstruksi', { meterai: true }),
    ].join(''),
  },
  kontrak: {
    id: 'kontrak',
    fields: [
      F_NOMOR, F_TANGGAL, F_PIHAK1, F_PIHAK2,
      { key: 'namaPekerjaanKontrak', label: 'Nama Pekerjaan / Paket', required: true, placeholder: 'Nama pekerjaan yang diperjanjikan' },
      { key: 'nilaiKontrak', label: 'Nilai Kontrak termasuk PPN (Rp)', placeholder: 'Nilai kontrak angka' },
      {
        key: 'jenisKontrak', label: 'Jenis Kontrak', type: 'select',
        options: [
          { value: 'lumsum', label: 'Lumsum' },
          { value: 'harga-satuan', label: 'Harga Satuan' },
          { value: 'cost-plus', label: 'Cost-Plus (Biaya + Imbalan)' },
          { value: 'gabungan', label: 'Gabungan Lumsum & Harga Satuan' },
        ],
      },
      { key: 'waktuPelaksanaanKontrak', label: 'Waktu Pelaksanaan (hari kalender)', placeholder: 'mis. 270' },
      { key: 'masaPemeliharaanKontrak', label: 'Masa Pemeliharaan (bulan)', placeholder: 'mis. 6' },
      { key: 'forumSengketa', label: 'Forum Final Penyelesaian Sengketa', type: 'select', options: [
        { value: 'arbitrase', label: 'Arbitrase BANI' },
        { value: 'pengadilan', label: 'Pengadilan Negeri' },
      ] },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur SURAT PERJANJIAN/KONTRAK KERJA KONSTRUKSI: judul & nomor, PEMBUKAAN: "Pada hari ini, [hari], tanggal [terbilang] bulan [bulan] tahun [terbilang] ([tgl-bln-thn])" + komparisi terstruktur kedua pihak (nama, jabatan, bentuk badan, kedudukan, NIB/NPWP, dasar kewenangan: direksi/akta + SK Kemenkumham atau surat kuasa bernomor; PPK: NIP + SK pengangkatan; KSO: lead firm + porsi modal + tanggung jawab bersama) ditutup "selanjutnya disebut PIHAK PERTAMA/KEDUA" (PIHAK KESATU/KEDUA hanya mode pemerintah formal) dan "Para Pihak". PASAL 1 Definisi (istilah terdefinisi: Pekerjaan, Nilai Kontrak, Hari Kalender, Masa Pemeliharaan, Keadaan Kahar, dsb.). Pasal-pasal mengikuti checklist UU 2/2017 Pasal 47 ayat (1) huruf a–p: para pihak; rumusan pekerjaan (lingkup, nilai, harga satuan/lumsum, batas waktu); masa pertanggungan; hak & kewajiban setara; penggunaan tenaga kerja konstruksi bersertifikat; cara pembayaran termasuk jaminan pembayaran; wanprestasi; penyelesaian perselisihan; pemutusan kontrak; keadaan kahar; kegagalan bangunan; perlindungan pekerja (K3 & jaminan sosial); perlindungan pihak ketiga; aspek lingkungan; jaminan atas risiko & tanggung jawab hukum; pilihan penyelesaian sengketa. HIERARKI DOKUMEN kontrak dinyatakan eksplisit satu urutan: (1) addendum, (2) pokok perjanjian, (3) surat penawaran beserta daftar kuantitas & harga hasil negosiasi/koreksi, (4) SSKK + lampiran, (5) SSUK, (6) spesifikasi teknis/KAK, (7) gambar kerja, (8) daftar kuantitas & harga (BoQ), (9) dokumen lain (SPPBJ, jaminan, jadwal, BA rapat persiapan). Nilai kontrak angka + terbilang (terbilang dari konteks bila tersedia, selain itu [ISI: terbilang]) dengan KLAUSUL PENENTU: bila terjadi perbedaan antara angka dan huruf, yang berlaku adalah penulisan huruf. Jaminan pelaksanaan 5% nilai kontrak (ditambah 5% nilai HPS bila penawaran di bawah 80% HPS). Uang muka & pengembaliannya proporsional. Denda keterlambatan 1‰ per hari kalender dari nilai kontrak/bagian kontrak sebelum PPN. Kesempatan menyelesaikan pekerjaan maks. 50 hari kalender dengan denda tetap berjalan (dibedakan dari perpanjangan kahar/CCO yang bebas denda). Perubahan kontrak melalui addendum; penambahan nilai akhir maks. 10% harga kontrak awal (kecuali darurat dengan persetujuan PA). Penyesuaian harga hanya untuk kontrak tahun jamak >18 bulan mulai bulan ke-13 (cantumkan hanya bila syarat terpenuhi). Keadaan kahar: pemberitahuan tertulis maks. 14 hari kalender disertai bukti. Tangga sengketa Pasal 88 UU 2/2017: musyawarah (maks. 14 hari) → Dewan Sengketa Konstruksi (keputusan mengikat kontraktual selama pekerjaan berlangsung) → forum final sesuai field forumSengketa (arbitrase BANI ATAU pengadilan negeri — pilih satu, jangan ambigu). Varian jenis kontrak sesuai field jenisKontrak: lumsum (harga tetap lingkup tergambar; perubahan scope = tambah-kurang bernegosiasi), harga satuan (bayar volume aktual terukur; eskalasi dimungkinkan), cost-plus (biaya aktual disetujui + imbalan; wajib klausul biaya yang boleh diganti & hak audit). PENUTUP: dibuat dalam rangkap bermeterai cukup, paraf para pihak pada tiap halaman kecuali halaman terakhir, nomor halaman "Halaman X dari Y", tanda tangan kedua pihak + 2 orang saksi. ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'Nilai kontrak, waktu pelaksanaan, dan identitas para pihak HANYA dari field/input pengguna; terbilang dari konteks bila tersedia, selain itu [ISI: terbilang]. Jangan menjanjikan eskalasi pada kontrak lumsum atau masa pelaksanaan ≤18 bulan. Forum final sengketa harus satu pilihan tegas dari field forumSengketa. Dokumen ini draf template — nyatakan perlunya peninjauan pihak berwenang/penasihat hukum sebelum ditandatangani. ' + METERAI_GUIDANCE + ' ' + KOMPARISI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'KTR',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">SURAT PERJANJIAN KERJA KONSTRUKSI</h1>',
      '<p style="text-align: center">Nomor: 001/KTR/CONTOH/X/2026</p>',
      '<p>Pada hari ini, Kamis, tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026), kami yang bertanda tangan di bawah ini:</p>',
      '<p><strong>PIHAK PERTAMA</strong> — A. Contoh, ST, Pejabat Pembuat Komitmen (PPK), NIP [ISI: NIP], bertindak untuk dan atas nama pemberi tugas berdasarkan Surat Keputusan Pengangkatan PPK Nomor [ISI: nomor SK] (contoh).</p>',
      '<p><strong>PIHAK KEDUA</strong> — B. Teladan, ST, Direktur PT Contoh Konstruksi, berkedudukan di [ISI: kedudukan], NIB [ISI: NIB], NPWP [ISI: NPWP], bertindak untuk dan atas nama PT Contoh Konstruksi selaku direksi berdasarkan akta pendirian dan pengesahan Kemenkumham (contoh).</p>',
      '<p>PIHAK PERTAMA dan PIHAK KEDUA secara bersama-sama disebut Para Pihak. Para Pihak sepakat mengadakan perjanjian kerja konstruksi untuk pekerjaan [ISI: nama pekerjaan] dengan ketentuan sebagai berikut:</p>',
      '<h2 style="text-align: center">PASAL 1<br>DEFINISI</h2>',
      '<p>(1) "Pekerjaan" adalah pekerjaan konstruksi sebagaimana dimaksud dalam Pasal 2 perjanjian ini. (2) "Nilai Kontrak" adalah nilai sebagaimana dimaksud dalam Pasal 4. (3) "Hari Kalender" adalah hari menurut kalender termasuk hari libur. (4) "Masa Pemeliharaan" adalah jangka waktu tanggung jawab pemeliharaan PIHAK KEDUA setelah serah terima pertama. (5) "Keadaan Kahar" adalah kejadian di luar kemauan dan kemampuan Para Pihak sebagaimana dimaksud dalam pasal keadaan kahar.</p>',
      '<h2 style="text-align: center">PASAL 2<br>RUMUSAN PEKERJAAN</h2>',
      '<p>PIHAK KEDUA melaksanakan pekerjaan [ISI: nama pekerjaan] meliputi lingkup: [ISI: lingkup pekerjaan], sesuai spesifikasi teknis, gambar kerja, dan daftar kuantitas dan harga yang merupakan satu kesatuan dengan perjanjian ini. Jenis kontrak: [ISI: lumsum / harga satuan / cost-plus]. Waktu pelaksanaan [ISI: jumlah] hari kalender sejak Surat Perintah Mulai Kerja.</p>',
      '<h2 style="text-align: center">PASAL 3<br>DOKUMEN KONTRAK</h2>',
      '<p>Dokumen-dokumen berikut merupakan satu kesatuan yang tidak terpisahkan. Jika terjadi pertentangan, berlaku ketentuan dokumen yang lebih tinggi menurut urutan hierarki berikut: (1) addendum perjanjian; (2) pokok perjanjian ini; (3) surat penawaran beserta daftar kuantitas dan harga hasil negosiasi/koreksi; (4) Syarat-Syarat Khusus Kontrak beserta lampirannya; (5) Syarat-Syarat Umum Kontrak; (6) spesifikasi teknis; (7) gambar-gambar kerja; (8) daftar kuantitas dan harga; (9) dokumen lain termasuk SPPBJ, jaminan, dan jadwal pelaksanaan.</p>',
      '<h2 style="text-align: center">PASAL 4<br>NILAI KONTRAK DAN PEMBAYARAN</h2>',
      '<p>(1) Nilai kontrak adalah sebesar [ISI: nilai kontrak] ([ISI: terbilang]), sudah termasuk PPN. (2) Apabila terdapat perbedaan antara penulisan angka dan penulisan huruf, yang berlaku adalah penulisan huruf. (3) Pembayaran dilakukan berdasarkan prestasi pekerjaan yang dibuktikan berita acara pemeriksaan/opname dan berita acara pembayaran, dipotong pengembalian uang muka proporsional, retensi 5%, denda, dan pajak sesuai ketentuan.</p>',
      '<h2 style="text-align: center">PASAL 5<br>JAMINAN, DENDA, DAN PERUBAHAN</h2>',
      '<p>(1) PIHAK KEDUA menyerahkan jaminan pelaksanaan sebesar 5% (lima persen) nilai kontrak. (2) Keterlambatan dikenakan denda 1‰ (satu permil) per hari kalender dari nilai kontrak/bagian kontrak sebelum PPN. (3) Kesempatan menyelesaikan pekerjaan dapat diberikan paling lama 50 (lima puluh) hari kalender dengan denda tetap berjalan. (4) Perubahan kontrak hanya sah melalui addendum; penambahan nilai akhir paling banyak 10% (sepuluh persen) dari harga kontrak awal kecuali keadaan darurat dengan persetujuan Pengguna Anggaran.</p>',
      '<h2 style="text-align: center">PASAL 6<br>KEADAAN KAHAR DAN PENYELESAIAN SENGKETA</h2>',
      '<p>(1) Pihak yang mengalami keadaan kahar wajib memberitahukan secara tertulis paling lambat 14 (empat belas) hari kalender sejak kejadian diketahui, disertai bukti. (2) Perselisihan diselesaikan bertingkat: musyawarah untuk mufakat paling lama 14 (empat belas) hari kalender; Dewan Sengketa Konstruksi; dan forum final [ISI: arbitrase BANI / pengadilan negeri — pilih satu] yang putusannya final dan mengikat.</p>',
      '<h2 style="text-align: center">PASAL 7<br>PENUTUP</h2>',
      '<p>Perjanjian ini dibuat dalam rangkap secukupnya, rangkap asli bermeterai Rp10.000, masing-masing mempunyai kekuatan hukum yang sama. Para Pihak membubuhkan paraf pada tiap halaman kecuali halaman terakhir. Ketentuan mengenai hak dan kewajiban, tenaga kerja bersertifikat, wanprestasi, pemutusan, kegagalan bangunan, perlindungan pekerja dan pihak ketiga, serta aspek lingkungan diatur dalam pasal-pasal perjanjian ini sesuai UU 2/2017 Pasal 47.</p>',
      TTD_SAKSI('PIHAK PERTAMA', 'PIHAK KEDUA<br>PT Contoh Konstruksi', { meterai: true }),
    ].join(''),
  },
  'permohonan-pembayaran': {
    id: 'permohonan-pembayaran',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'PPK / pemilik proyek' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'mis. Permohonan Pembayaran Termin 2' },
      F_NOKONTRAK,
      { key: 'terminKe', label: 'Termin Ke-', required: true, placeholder: 'mis. 2' },
      { key: 'progresKumulatif', label: 'Progres Kumulatif %', placeholder: 'mis. 60,00' },
      { key: 'nilaiTagihanBruto', label: 'Nilai Tagihan Bruto (Rp)', placeholder: 'Bruto termin ini dari BAPP' },
      { key: 'nilaiTagihanBersih', label: 'Nilai Tagihan Bersih (Rp)', placeholder: 'Bersih setelah potongan' },
      { key: 'rekeningTujuan', label: 'Rekening Tujuan (bank, nomor, atas nama badan usaha)', placeholder: 'Rekening atas nama badan usaha sesuai kontrak' },
    ],
    scaffold:
      'Struktur SURAT PERMOHONAN PEMBAYARAN TERMIN: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." PPK/pemilik (tanpa kata "Kepada"), salam pembuka, pembuka merujuk kontrak (nomor dari field) dan SPMK, permohonan pembayaran Termin ke-N (field terminKe) dengan progres kumulatif % (field progresKumulatif), tabel rincian perhitungan (nilai kontrak; pembayaran s.d. lalu; pembayaran termin ini bruto; potongan pengembalian uang muka, retensi, denda, pajak; jumlah bersih yang diajukan), terbilang jumlah bersih dari konteks bila tersedia selain itu [ISI: terbilang], instruksi rekening: pembayaran ditransfer ke rekening atas nama badan usaha sesuai kontrak (field rekeningTujuan — nama rekening harus sama dengan nama badan usaha pada kontrak/SPSE), daftar lampiran pendukung bernomor (BAPP/BAP-MC, invoice, faktur pajak, kuitansi bermeterai, laporan kemajuan & foto), penutup kanonis, tanda tangan direktur penyedia.',
    aiGuidance:
      'Seluruh nilai dan persentase HANYA dari field/input pengguna atau BAPP rujukan; jangan menghitung ulang nilai tagihan di luar rumus BAPP dan jangan mengarang nomor rekening — rekening harus atas nama badan usaha sesuai kontrak, bila kosong tandai [ISI: rekening tujuan].',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SPP',
    chainPredecessors: ['bapp'],
    sampleHtml: suratSample({
      perihal: 'Permohonan Pembayaran Termin (Contoh)',
      lampiran: '1 (satu) berkas',
      tujuan: 'Bapak/Ibu Pejabat Pembuat Komitmen Pemberi Tugas (Contoh)',
      isi: '<p>Sehubungan dengan pelaksanaan pekerjaan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy) dan Surat Perintah Mulai Kerja terkait, dengan ini kami mengajukan permohonan pembayaran Termin [ISI: termin ke-] dengan progres kumulatif sebesar [ISI: progres kumulatif]%. Perhitungan pembayaran mengikuti Berita Acara Pembayaran Prestasi (BAPP) periode terkait, dengan rincian sebagai berikut:</p>' +
        '<table><tbody><tr><th>No</th><th>Uraian</th><th>Nilai (Rp)</th></tr>' +
        '<tr><td>1</td><td>Nilai tagihan bruto termin ini</td><td>[ISI: bruto]</td></tr>' +
        '<tr><td>2</td><td>Potongan (pengembalian uang muka, retensi, denda, pajak)</td><td>[ISI: total potongan]</td></tr>' +
        '<tr><td>3</td><td><strong>Jumlah bersih yang diajukan</strong></td><td>[ISI: bersih]</td></tr></tbody></table>' +
        '<p>Terbilang: [ISI: terbilang]. Pembayaran mohon ditransfer ke rekening kami: Bank [ISI: nama bank], Nomor Rekening [ISI: nomor rekening], atas nama PT Contoh Konstruksi (atas nama badan usaha sesuai kontrak).</p>' +
        '<p>Sebagai kelengkapan, bersama surat ini kami lampirkan: 1. Berita Acara Pembayaran Prestasi (BAPP); 2. Invoice termin; 3. Faktur pajak; 4. Kuitansi bermeterai; 5. Laporan kemajuan dan foto dokumentasi.</p>',
    }),
  },
  'invoice-termin': {
    id: 'invoice-termin',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK,
      { key: 'terminKe', label: 'Termin Ke- (N)', required: true, placeholder: 'mis. 2' },
      { key: 'totalTermin', label: 'Dari Total Termin (M)', required: true, placeholder: 'mis. 4' },
      { key: 'nomorBaRujukan', label: 'Nomor & Tanggal BA Rujukan (BAP/BAPP)', placeholder: 'Nomor berita acara dasar invoice' },
      { key: 'nilaiKontrakInvoice', label: 'Nilai Kontrak Total (Rp)', placeholder: 'Nilai kontrak induk' },
      { key: 'nilaiPrestasiTermin', label: 'Nilai Prestasi Termin Ini (Rp)', placeholder: 'Prestasi bruto termin ini' },
      { key: 'potonganUangMuka', label: 'Potongan Pengembalian Uang Muka (Rp)', placeholder: 'Pengembalian UM termin ini' },
      { key: 'potonganRetensi', label: 'Potongan Retensi (Rp)', placeholder: 'Retensi termin ini' },
      { key: 'dppNilaiLain', label: 'DPP Nilai Lain (Rp) — 11/12 × dasar pengenaan', placeholder: 'Isi dari perhitungan pajak pengguna' },
      { key: 'ppnInvoice', label: 'PPN 12% × DPP Nilai Lain (Rp)', placeholder: 'Isi dari perhitungan pajak pengguna' },
      { key: 'pphFinal', label: 'PPh Final Jasa Konstruksi (Rp)', placeholder: 'Tarif per PP 9/2022 sesuai kualifikasi — dari data pengguna' },
      { key: 'akumulasiTagihan', label: 'Akumulasi Tagihan s.d. Termin Ini (Rp)', placeholder: 'Total tertagih termasuk termin ini' },
      { key: 'sisaPembayaran', label: 'Sisa Pembayaran Kontrak (Rp)', placeholder: 'Nilai kontrak − akumulasi tagihan' },
      { key: 'jatuhTempo', label: 'Jatuh Tempo (sejak dokumen lengkap diterima)', placeholder: 'mis. 14 hari kerja sejak dokumen lengkap' },
      { key: 'rekeningTujuan', label: 'Rekening Tujuan (bank, nomor, atas nama badan usaha)', placeholder: 'Rekening atas nama badan usaha sesuai kontrak' },
    ],
    scaffold:
      'Struktur INVOICE TERMIN: judul INVOICE (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), nomor invoice berkode proyek + tanggal terbit + jatuh tempo (dihitung sejak dokumen lengkap diterima, field jatuhTempo), identitas lengkap kedua pihak + NPWP, nomor kontrak/SPK induk, penomoran eksplisit "Termin N dari M" (field terminKe & totalTermin — bukan "Tahap N"), nomor & tanggal BA rujukan (field nomorBaRujukan), uraian pekerjaan + progres kumulatif %, nilai kontrak total, rincian berbaris tersendiri: nilai prestasi termin; potongan pengembalian uang muka; potongan retensi; dasar pengenaan PPN = prestasi − pengembalian uang muka termin ini; DPP Nilai Lain = 11/12 × dasar pengenaan (field dppNilaiLain); PPN = 12% × DPP Nilai Lain (field ppnInvoice); PPh final jasa konstruksi per PP 9/2022 sesuai kualifikasi SBU (field pphFinal); nilai transfer = prestasi − pengembalian UM − retensi + PPN − PPh final. Rekapitulasi termin: seluruh tahap dengan status lunas/ditagihkan/belum ditagihkan + akumulasi tagihan (field akumulasiTagihan) & sisa pembayaran (field sisaPembayaran). Terbilang nilai transfer dari konteks bila tersedia, selain itu [ISI: terbilang]. Rekening pembayaran atas nama badan usaha sesuai kontrak. Faktur pajak diterbitkan setiap penerimaan pembayaran termin.',
    aiGuidance:
      'Seluruh nilai pajak (DPP nilai lain, PPN, PPh final) HANYA dari field/input pengguna — JANGAN menghitung atau mengunci tarif pajak diam-diam tanpa field; rumus 11/12 dan 12% hanya ditampilkan sebagai keterangan perhitungan atas angka pengguna. Nilai transfer dihitung hanya dari angka pengguna dengan rumus pada scaffold. Invoice tidak diterbitkan sebelum BAP/MC terverifikasi — nyatakan nomor BA rujukan apa adanya.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'INV',
    chainPredecessors: ['bapp'],
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">INVOICE</h1>',
      '<p>Nomor: INV-001/CONTOH/X/2026<br>Tanggal Terbit: 22 Oktober 2026 (contoh)<br>Jatuh Tempo: [ISI: jatuh tempo sejak dokumen lengkap diterima]</p>',
      '<p>Dari: PT Contoh Konstruksi, NPWP [ISI: NPWP penyedia]<br>Kepada: [ISI: nama pemberi tugas], NPWP [ISI: NPWP pemberi tugas]<br>Nomor Kontrak: 045/SPK/CONTOH/X/2026 (dummy)<br>BA Rujukan: [ISI: nomor &amp; tanggal BAP/BAPP]</p>',
      '<h2>Termin [ISI: N] dari [ISI: M]</h2>',
      '<p>Uraian: pembayaran prestasi pekerjaan periode terkait, progres kumulatif [ISI: progres]%. Nilai kontrak total: [ISI: nilai kontrak].</p>',
      '<table><tbody><tr><th>No</th><th>Uraian</th><th>Nilai (Rp)</th></tr>' +
        '<tr><td>1</td><td>Nilai prestasi termin ini</td><td>[ISI: prestasi]</td></tr>' +
        '<tr><td>2</td><td>Potongan pengembalian uang muka</td><td>[ISI: potongan UM]</td></tr>' +
        '<tr><td>3</td><td>Potongan retensi</td><td>[ISI: retensi]</td></tr>' +
        '<tr><td>4</td><td>DPP Nilai Lain (11/12 × (1 − 2))</td><td>[ISI: DPP nilai lain]</td></tr>' +
        '<tr><td>5</td><td>PPN 12% × DPP Nilai Lain</td><td>[ISI: PPN]</td></tr>' +
        '<tr><td>6</td><td>PPh final jasa konstruksi (PP 9/2022)</td><td>[ISI: PPh final]</td></tr>' +
        '<tr><td>7</td><td><strong>Nilai transfer (1 − 2 − 3 + 5 − 6)</strong></td><td>[ISI: nilai transfer]</td></tr></tbody></table>',
      '<p>Terbilang: [ISI: terbilang].</p>',
      '<h2>Rekapitulasi Termin</h2>',
      '<table><tbody><tr><th>Termin</th><th>Nilai (Rp)</th><th>Status</th></tr>' +
        '<tr><td>Termin sebelumnya</td><td>[ISI: akumulasi lalu]</td><td>Lunas</td></tr>' +
        '<tr><td>Termin ini</td><td>[ISI: nilai termin ini]</td><td>Ditagihkan</td></tr>' +
        '<tr><td>Akumulasi tagihan s.d. termin ini</td><td>[ISI: akumulasi]</td><td>—</td></tr>' +
        '<tr><td>Sisa pembayaran kontrak</td><td>[ISI: sisa]</td><td>Belum ditagihkan</td></tr></tbody></table>',
      '<p>Pembayaran ditransfer ke: Bank [ISI: nama bank], Nomor Rekening [ISI: nomor rekening], atas nama PT Contoh Konstruksi.</p>',
      TTD2('PT Contoh Konstruksi', '&nbsp;'),
    ].join(''),
  },
  kuitansi: {
    id: 'kuitansi',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'terimaDari', label: 'Telah Terima Dari', required: true, placeholder: 'Nama pihak pembayar' },
      { key: 'jumlahUang', label: 'Uang Sejumlah (Rp)', required: true, placeholder: 'mis. Rp408.400.000' },
      { key: 'untukPembayaran', label: 'Untuk Pembayaran', required: true, type: 'textarea', placeholder: 'mis. Termin 2 pekerjaan … berdasarkan Kontrak No. … & BAPP No. …' },
      { key: 'penerimaKuitansi', label: 'Penerima (nama & jabatan)', required: true, placeholder: 'Nama penandatangan penerima' },
    ],
    scaffold:
      'Struktur KUITANSI: judul KUITANSI, nomor kuitansi, "Telah terima dari: [pihak pembayar]", "Uang sejumlah: Rp… ([terbilang])" (terbilang dari konteks bila tersedia, selain itu [ISI: terbilang]; gaya kolom terbilang konsisten satu dokumen), "Untuk pembayaran: [uraian pembayaran termasuk nomor kontrak & nomor BAPP rujukan]", kota & tanggal, blok tanda tangan penerima di atas meterai: tanda tangan penerima melintasi sebagian meterai tempel beserta tanggal; e-Meterai berdampingan tidak menimpa QR. Meterai Rp10.000 WAJIB bila jumlah > Rp5.000.000 (UU 10/2020); di bawah atau sama dengan batas tersebut meterai tidak wajib — nyatakan status meterai apa adanya mengikuti jumlah dari field jumlahUang. Cap perusahaan bila ada.',
    aiGuidance:
      'Jumlah uang dan terbilang HANYA dari field/konteks pengguna; jangan mengubah jumlah atau menulis terbilang dari ingatan model. Jangan menyatakan pembayaran telah diterima/lunas melebihi bunyi kuitansi yang diisi pengguna. ' + METERAI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'tergantung-nilai',
    documentCode: 'KWT',
    chainPredecessors: ['invoice-termin'],
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">KUITANSI</h1>',
      '<p>Nomor: KWT-001/CONTOH/X/2026</p>',
      '<p>Telah terima dari: [ISI: pihak pembayar]</p>',
      '<p>Uang sejumlah: <strong>[ISI: jumlah uang]</strong> ([ISI: terbilang])</p>',
      '<p>Untuk pembayaran: [ISI: uraian pembayaran — sebutkan termin, pekerjaan, nomor kontrak, dan nomor BAPP rujukan].</p>',
      '<p>Meterai Rp10.000 wajib dibubuhkan bila jumlah melebihi Rp5.000.000; tanda tangan penerima melintasi sebagian meterai tempel beserta tanggal penandatanganan. Bila memakai e-Meterai Peruri, ruang e-Meterai disediakan di samping tanda tangan (tidak menimpa kode QR).</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      TTD2('Penerima,<br>PT Contoh Konstruksi', '&nbsp;', { meterai: true }),
    ].join(''),
  },
  'mc-0': {
    id: 'mc-0',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'nomorSpmkMc', label: 'Nomor & Tanggal SPMK', placeholder: 'SPMK sebelum pelaksanaan MC-0' },
    ],
    scaffold:
      'Struktur MC-0 — BA Pemeriksaan Bersama Awal + Rekap Mutual Check 0%: label eksplisit "Mutual Check (MC-0) — pemeriksaan bersama awal, bukan Monthly Certificate". Kepala: nomor BA, hari/tanggal terbilang, lokasi, pihak pemeriksa (penyedia, pengawas, tim teknis PPK). Dasar: kontrak, SPMK (field nomorSpmkMc), gambar kerja, BoQ. Isi: pemeriksaan bersama kondisi eksisting 0% (volume & kondisi awal lapangan), REKAP MC-0 berkolom No | Mata Bayar | Uraian | Satuan | Volume Kontrak | Volume Ukur Ulang Awal | Selisih | Nilai Selisih (Rp) | Keterangan, foto 0% titik tetap, kurva S rencana yang disepakati, jadwal pelaksanaan. MC-0 adalah garis dasar (baseline) seluruh opname berikutnya. Pengingat wajib: selisih volume yang menimbulkan perubahan nilai tunduk pada ambang perubahan kontrak/CCO maks. 10% dan hanya mengikat setelah addendum. Urutan awal pelaksanaan: tanda tangan kontrak → jaminan pelaksanaan → BA serah terima lapangan → SPMK → PCM → MC-0 → pelaksanaan. Penutup, tanda tangan tiga pihak.',
    aiGuidance:
      'Volume ukur ulang dan nilai selisih HANYA dari pengukuran bersama yang diberikan pengguna; selisih dihitung dari angka pengguna, nilai selisih hanya bila harga satuan diberikan pengguna. Jangan menyatakan perubahan nilai telah disetujui — perubahan kontrak memerlukan addendum.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'MC0',
    chainPredecessors: ['spmk'],
    sampleHtml: baSample({
      judul: 'BERITA ACARA PEMERIKSAAN BERSAMA AWAL (MC-0)',
      nomor: '001/MC0/CONTOH/X/2026',
      uraianJudul: 'hasil mutual check awal (MC-0) — bukan Monthly Certificate',
      uraian:
        '<p>Pemeriksaan bersama awal (mutual check) dilakukan sebelum pelaksanaan pekerjaan untuk menetapkan kondisi dan volume awal 0% sebagai garis dasar opname berikutnya. Angka pada contoh ini adalah dummy.</p>' +
        '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Satuan</th><th>Volume Kontrak</th><th>Volume Ukur Ulang Awal</th><th>Selisih</th><th>Nilai Selisih (Rp)</th></tr>' +
        '<tr><td>1</td><td>3.2.1</td><td>Pekerjaan kolom beton bertulang (contoh)</td><td>m3</td><td>12,00</td><td>12,00</td><td>0,00</td><td>0</td></tr>' +
        '<tr><td>2</td><td>4.1.2</td><td>Pekerjaan pasangan bata merah (contoh)</td><td>m2</td><td>150,00</td><td>148,00</td><td>-2,00</td><td>[ISI: nilai selisih dari harga satuan pengguna]</td></tr></tbody></table>' +
        '<p>Lampiran: foto 0% titik tetap, kurva S rencana yang disepakati, dan jadwal pelaksanaan. Selisih volume yang menimbulkan perubahan nilai tunduk pada ambang perubahan kontrak/CCO paling banyak 10% dan hanya mengikat setelah dituangkan dalam addendum.</p>',
      catatan: 'Hasil MC-0 menjadi garis dasar pengukuran prestasi berikutnya; selisih dicatat apa adanya dan ditindaklanjuti melalui mekanisme perubahan kontrak bila diperlukan.',
    }),
  },
  'mc-100': {
    id: 'mc-100',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'nomorMc0', label: 'Nomor MC-0 Garis Dasar', placeholder: 'Nomor MC-0 yang menjadi baseline' },
    ],
    scaffold:
      'Struktur MC-100 — BA Pemeriksaan Bersama Akhir + Rekap Mutual Check 100%: label eksplisit "Mutual Check (MC-100) — pemeriksaan bersama akhir menjelang PHO, bukan Monthly Certificate". Kepala: nomor BA, hari/tanggal terbilang, lokasi, pihak pemeriksa. Dasar: kontrak + addendum, MC-0 garis dasar (field nomorMc0), rekap opname kumulatif terakhir. Isi: pemeriksaan bersama volume riil terpasang 100%, REKAP MC-100 berkolom No | Mata Bayar | Uraian | Satuan | Volume Kontrak | Volume Riil Terpasang | Selisih | Nilai (Rp) | Keterangan, rekap nilai prestasi akhir dan selisih terhadap nilai kontrak, status uji mutu akhir, foto 100% titik tetap yang sama dengan foto 0%. MC-100 menjadi lampiran wajib permohonan PHO bersama laporan akhir dan as-built drawing. Selisih volume/nilai yang mengubah nilai kontrak hanya mengikat setelah addendum (ambang penambahan maks. 10%). Penutup, tanda tangan tiga pihak.',
    aiGuidance:
      'Volume riil dan nilai HANYA dari pengukuran bersama pengguna; jangan menyatakan pekerjaan selesai 100% atau layak PHO kecuali pengguna menyatakannya — MC-100 mencatat hasil ukur, keputusan PHO berada pada BAST PHO.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'MC100',
    chainPredecessors: ['mc-0'],
    sampleHtml: baSample({
      judul: 'BERITA ACARA PEMERIKSAAN BERSAMA AKHIR (MC-100)',
      nomor: '001/MC100/CONTOH/X/2026',
      uraianJudul: 'hasil mutual check akhir (MC-100) — bukan Monthly Certificate',
      uraian:
        '<p>Pemeriksaan bersama akhir dilakukan terhadap volume riil terpasang menjelang serah terima pertama (PHO), dibandingkan terhadap volume kontrak dan garis dasar MC-0. Angka pada contoh ini adalah dummy.</p>' +
        '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Satuan</th><th>Volume Kontrak</th><th>Volume Riil Terpasang</th><th>Selisih</th><th>Nilai (Rp)</th></tr>' +
        '<tr><td>1</td><td>3.2.1</td><td>Pekerjaan kolom beton bertulang (contoh)</td><td>m3</td><td>12,00</td><td>11,50</td><td>-0,50</td><td>[ISI: nilai dari harga satuan pengguna]</td></tr>' +
        '<tr><td>2</td><td>4.1.2</td><td>Pekerjaan pasangan bata merah (contoh)</td><td>m2</td><td>150,00</td><td>148,25</td><td>-1,75</td><td>[ISI: nilai dari harga satuan pengguna]</td></tr></tbody></table>' +
        '<p>Lampiran: rekap opname kumulatif terakhir, hasil uji mutu akhir, foto 100% titik tetap, dan daftar dokumen untuk permohonan PHO (laporan akhir, as-built drawing).</p>',
      catatan: 'Selisih volume dan nilai dicatat apa adanya; perubahan nilai kontrak hanya mengikat setelah addendum. Berita acara ini menjadi lampiran permohonan serah terima pertama (PHO).',
    }),
  },
  'surat-kuasa': {
    id: 'surat-kuasa',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'pemberiKuasa', label: 'Pemberi Kuasa (nama, jabatan/badan, NIK/alamat)', required: true, type: 'textarea', placeholder: 'Identitas lengkap pemberi kuasa' },
      { key: 'penerimaKuasa', label: 'Penerima Kuasa (nama, jabatan/badan, NIK/alamat)', required: true, type: 'textarea', placeholder: 'Identitas lengkap penerima kuasa' },
      { key: 'rincianKuasa', label: 'Rincian Kuasa (tindakan yang dikuasakan)', required: true, type: 'textarea', placeholder: 'Tindakan spesifik yang dikuasakan' },
      { key: 'batasKewenanganKuasa', label: 'Batas Kewenangan', type: 'textarea', placeholder: 'Hal yang TIDAK boleh dilakukan penerima kuasa tanpa persetujuan tertulis' },
      { key: 'masaBerlakuKuasa', label: 'Masa Berlaku Kuasa', placeholder: 'mis. sejak ditandatangani s.d. 31 Desember 2026 / sampai maksud kuasa tercapai' },
      {
        key: 'hakSubstitusi', label: 'Hak Substitusi', type: 'select',
        options: [
          { value: 'tanpa-substitusi', label: 'Tanpa hak substitusi' },
          { value: 'dengan-substitusi', label: 'Dengan hak substitusi' },
        ],
      },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur SURAT KUASA: judul & nomor, "Yang bertanda tangan di bawah ini:" + komparisi Pemberi Kuasa (nama, jabatan/badan beserta akta/NIB/NPWP untuk badan, atau tempat/tanggal lahir + NIK + alamat untuk perorangan) ditutup "Selanjutnya disebut Pemberi Kuasa.", "Dengan ini memberi kuasa [dengan/tanpa hak substitusi sesuai field hakSubstitusi] kepada:" + komparisi Penerima Kuasa ditutup "Selanjutnya disebut Penerima Kuasa.", bagian KHUSUS: rincian tindakan yang dikuasakan (field rincianKuasa) — kuasa khusus untuk satu kepentingan tertentu (KUHPerdata Pasal 1795): menghadap, mengajukan, menandatangani, mengambil, mewakili, termasuk menandatangani dokumen yang diperlukan untuk maksud tersebut, BATAS KEWENANGAN tegas (field batasKewenanganKuasa: tindakan yang tidak berwenang dilakukan tanpa persetujuan tertulis Pemberi Kuasa), masa berlaku (field masaBerlakuKuasa) + pencabutan sewaktu-waktu secara tertulis, penutup "Demikian surat kuasa ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.", kota & tanggal, tanda tangan Pemberi Kuasa di atas meterai + tanda tangan Penerima Kuasa. ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'NIK, nomor akta, NIB, dan NPWP HANYA dari field/input pengguna; bila kosong tandai [ISI: …] — jangan mengarang nomor identitas. Rincian dan batas kewenangan tidak boleh diperluas melebihi field pengguna. Meterai wajib terutama bila kuasa dipakai ke instansi/bank. ' + METERAI_GUIDANCE + ' ' + KOMPARISI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'SKU',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">SURAT KUASA</h1>',
      '<p style="text-align: center">Nomor: 001/SKU/CONTOH/X/2026</p>',
      '<p>Yang bertanda tangan di bawah ini:</p>',
      '<p>Nama: [ISI: nama pemberi kuasa]<br>Jabatan/Badan: [ISI: jabatan & badan usaha]<br>NIK/Alamat: [ISI: NIK dan alamat lengkap]<br>Selanjutnya disebut <strong>Pemberi Kuasa</strong>.</p>',
      '<p>Dengan ini memberi kuasa tanpa hak substitusi kepada:</p>',
      '<p>Nama: [ISI: nama penerima kuasa]<br>Jabatan/Badan: [ISI: jabatan & badan usaha]<br>NIK/Alamat: [ISI: NIK dan alamat lengkap]<br>Selanjutnya disebut <strong>Penerima Kuasa</strong>.</p>',
      '<h2>KHUSUS</h2>',
      '<p>Untuk dan atas nama Pemberi Kuasa: [ISI: rincian tindakan yang dikuasakan], termasuk menandatangani dokumen yang diperlukan untuk maksud tersebut.</p>',
      '<p>Batas kewenangan: Penerima Kuasa tidak berwenang [ISI: batas kewenangan] tanpa persetujuan tertulis Pemberi Kuasa.</p>',
      '<p>Kuasa ini berlaku sejak tanggal ditandatangani sampai dengan [ISI: masa berlaku kuasa], dan dapat dicabut sewaktu-waktu secara tertulis oleh Pemberi Kuasa.</p>',
      '<p>Demikian surat kuasa ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      TTD2('Pemberi Kuasa', 'Penerima Kuasa', { meterai: true }),
    ].join(''),
  },
  'surat-tugas': {
    id: 'surat-tugas',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'yangDitugaskan', label: 'Yang Ditugaskan (nama & jabatan)', required: true, type: 'textarea', placeholder: 'Daftar personel yang ditugaskan' },
      { key: 'tugasDiberikan', label: 'Tugas yang Diberikan', required: true, type: 'textarea', placeholder: 'Uraian tugas' },
      { key: 'jangkaWaktuTugas', label: 'Jangka Waktu Tugas', required: true, placeholder: 'mis. 1–30 November 2026' },
      { key: 'batasKewenanganTtd', label: 'Batas Kewenangan Tanda Tangan', type: 'textarea', placeholder: 'Dokumen yang boleh/tidak boleh ditandatangani yang ditugaskan' },
      { key: 'dasarPenugasan', label: 'Dasar Penugasan', type: 'textarea', placeholder: 'Kontrak/SK/kebutuhan yang melandasi penugasan' },
    ],
    scaffold:
      'Struktur SURAT TUGAS gaya surat biasa: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, pembuka dasar penugasan (field dasarPenugasan), "dengan ini kami menugaskan:" daftar yang ditugaskan (nama, jabatan — field yangDitugaskan), uraian tugas (field tugasDiberikan), jangka waktu tugas tegas mulai–akhir (field jangkaWaktuTugas), batas kewenangan tanda tangan (field batasKewenanganTtd: dokumen yang boleh ditandatangani atas nama perusahaan/instansi dan yang memerlukan persetujuan atasan), kewajiban melaporkan hasil pelaksanaan tugas, pembebanan biaya bila diberikan pengguna, penutup "Demikian surat tugas ini dibuat untuk dilaksanakan dengan penuh tanggung jawab.", tanda tangan pejabat pemberi tugas. Bila bentuknya keputusan pejabat, gunakan gaya diktum Menimbang/Mengingat/MEMUTUSKAN — hanya untuk naskah keputusan.',
    aiGuidance:
      'Nama yang ditugaskan, jangka waktu, dan batas kewenangan HANYA dari field/input pengguna; jangan memperluas kewenangan tanda tangan melebihi field. Jangan memakai konsideran Menimbang/Mengingat kecuali pengguna meminta bentuk keputusan.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'STG',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<p>Nomor: 001/STG/CONTOH/X/2026<br>Sifat: Biasa<br>Perihal: Penugasan Lapangan (Contoh)</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      '<h1 style="text-align: center">SURAT TUGAS</h1>',
      '<p>Sehubungan dengan [ISI: dasar penugasan], dengan ini kami menugaskan:</p>',
      '<table><tbody><tr><th>No</th><th>Nama</th><th>Jabatan</th></tr><tr><td>1</td><td>[ISI: nama yang ditugaskan]</td><td>[ISI: jabatan]</td></tr></tbody></table>',
      '<p>Untuk melaksanakan tugas: [ISI: uraian tugas], dengan ketentuan:</p>',
      '<ol><li>Jangka waktu tugas: [ISI: jangka waktu mulai–akhir].</li><li>Batas kewenangan tanda tangan: [ISI: dokumen yang boleh ditandatangani; dokumen di luar itu memerlukan persetujuan tertulis pemberi tugas].</li><li>Yang ditugaskan wajib melaporkan hasil pelaksanaan tugas kepada pemberi tugas paling lambat [ISI: batas laporan].</li></ol>',
      '<p>Demikian surat tugas ini dibuat untuk dilaksanakan dengan penuh tanggung jawab.</p>',
      TTD2('Pemberi Tugas<br>PT Contoh Konstruksi', '&nbsp;'),
    ].join(''),
  },
  'surat-keterangan': {
    id: 'surat-keterangan',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'subjekKeterangan', label: 'Subjek yang Diterangkan (nama, NIK/jabatan)', required: true, type: 'textarea', placeholder: 'Identitas pihak yang diterangkan' },
      { key: 'isiKeterangan', label: 'Isi Keterangan', required: true, type: 'textarea', placeholder: 'Fakta yang diterangkan' },
      { key: 'keperluanKeterangan', label: 'Keperluan Surat Keterangan', placeholder: 'mis. kelengkapan administrasi tender' },
    ],
    scaffold:
      'Struktur SURAT KETERANGAN: judul & nomor (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), "Yang bertanda tangan di bawah ini:" identitas penerang (nama, jabatan, instansi/perusahaan), "dengan ini menerangkan bahwa:" data subjek (field subjekKeterangan), isi keterangan faktual (field isiKeterangan), keperluan surat (field keperluanKeterangan), penutup "Demikian surat keterangan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.", kota & tanggal, tanda tangan penerang di atas meterai + cap. Subjenis pengalaman: inti keterangan adalah TABEL PROYEK berkolom No | Nama Proyek | Pengguna Jasa | Nilai (Rp) | Tanggal Awal | Tanggal Akhir — diisi dari data proyek pengguna.',
    aiGuidance:
      'Fakta yang diterangkan HANYA dari field/input pengguna dan data proyek terverifikasi; jangan mengarang pengalaman, nilai proyek, atau tanggal. Surat keterangan adalah dokumen pernyataan — meterai wajib. ' + METERAI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'SKT',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">SURAT KETERANGAN</h1>',
      '<p style="text-align: center">Nomor: 001/SKT/CONTOH/X/2026</p>',
      '<p>Yang bertanda tangan di bawah ini:</p>',
      '<p>Nama: [ISI: nama penerang]<br>Jabatan: [ISI: jabatan]<br>Perusahaan: PT Contoh Konstruksi</p>',
      '<p>dengan ini menerangkan bahwa:</p>',
      '<p>Nama: [ISI: nama subjek]<br>NIK/Jabatan: [ISI: NIK atau jabatan subjek]</p>',
      '<p>[ISI: isi keterangan faktual]. Surat keterangan ini dibuat untuk keperluan [ISI: keperluan].</p>',
      '<p>Demikian surat keterangan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      TTD2('PT Contoh Konstruksi', '&nbsp;', { meterai: true }),
    ].join(''),
    subtypes: [
      {
        id: 'pengalaman',
        label: 'Surat Keterangan Pengalaman Perusahaan',
        fields: [
          { key: 'namaPerusahaanPengalaman', label: 'Nama Perusahaan', required: true, placeholder: 'Badan usaha pemilik pengalaman' },
        ],
        scaffold:
          'Struktur SURAT KETERANGAN PENGALAMAN: judul & nomor (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), "Yang bertanda tangan di bawah ini:" identitas penerang (direktur perusahaan), "dengan ini menerangkan bahwa [perusahaan] telah melaksanakan pekerjaan sebagai berikut:", TABEL PROYEK WAJIB berkolom No | Nama Proyek | Pengguna Jasa | Nilai (Rp) | Tanggal Awal | Tanggal Akhir (diisi dari data proyek pengguna — nilai dan tanggal tidak dikarang), pernyataan kebenaran data pengalaman, keperluan surat, penutup "Demikian surat keterangan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.", tanda tangan direktur di atas meterai + cap.',
        aiGuidance:
          'Baris tabel proyek HANYA dari data proyek pengguna/konteks terverifikasi; proyek, pengguna jasa, nilai, dan tanggal yang tidak diberikan ditandai [ISI: …] — jangan mengarang pengalaman perusahaan.',
        sampleHtml: [
          CONTOH_BANNER_HTML,
          '<h1 style="text-align: center">SURAT KETERANGAN PENGALAMAN PERUSAHAAN</h1>',
          '<p style="text-align: center">Nomor: 002/SKT/CONTOH/X/2026</p>',
          '<p>Yang bertanda tangan di bawah ini:</p>',
          '<p>Nama: [ISI: nama direktur]<br>Jabatan: Direktur<br>Perusahaan: PT Contoh Konstruksi</p>',
          '<p>dengan ini menerangkan bahwa PT Contoh Konstruksi telah melaksanakan pekerjaan sebagai berikut:</p>',
          '<table><tbody><tr><th>No</th><th>Nama Proyek</th><th>Pengguna Jasa</th><th>Nilai (Rp)</th><th>Tanggal Awal</th><th>Tanggal Akhir</th></tr>' +
            '<tr><td>1</td><td>[ISI: nama proyek]</td><td>[ISI: pengguna jasa]</td><td>[ISI: nilai proyek]</td><td>[ISI: tanggal awal]</td><td>[ISI: tanggal akhir]</td></tr></tbody></table>',
          '<p>Data pengalaman di atas adalah benar sesuai dokumen kontrak dan berita acara serah terima terkait. Surat keterangan ini dibuat untuk keperluan [ISI: keperluan].</p>',
          '<p>Demikian surat keterangan ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.</p>',
          '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
          TTD2('Direktur<br>PT Contoh Konstruksi', '&nbsp;', { meterai: true }),
        ].join(''),
      },
    ],
  },
  addendum: {
    id: 'addendum',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'adendumKe', label: 'Addendum Ke-', required: true, placeholder: 'mis. 1' },
      { key: 'dasarPerubahan', label: 'Dasar Perubahan (perbedaan kondisi lapangan vs gambar/spesifikasi)', required: true, type: 'textarea', placeholder: 'Uraian faktual + rujukan BA kajian teknis/CCO' },
      { key: 'nilaiKontrakAwal', label: 'Nilai Kontrak Awal (Rp)', placeholder: 'Nilai sebelum addendum' },
      { key: 'nilaiTambahKurang', label: 'Nilai Tambah/Kurang (Rp)', placeholder: 'Selisih nilai akibat addendum ini' },
      { key: 'jangkaWaktuBaru', label: 'Jangka Waktu Baru (bila berubah)', placeholder: 'Masa pelaksanaan & tanggal penyelesaian baru' },
      ...KOMPARISI_FIELDS,
    ],
    scaffold:
      'Struktur ADDENDUM KONTRAK: judul "Addendum Ke-N atas Kontrak Nomor … tanggal …" (field adendumKe & nomorKontrak), nomor & tanggal addendum, para pihak sama dengan kontrak induk (komparisi), konsideran: perbedaan kondisi lapangan dengan gambar/spesifikasi (field dasarPerubahan + rujukan BA kajian teknis/CCO), persetujuan PA/KPA & ketersediaan anggaran bila nilai naik. Pasal perubahan mengikuti 4 ruang lingkup perubahan sah Perpres Pasal 54: (1) tambah/kurang volume; (2) tambah/kurang jenis pekerjaan (mata bayar baru); (3) ubah spesifikasi teknis sesuai kondisi lapangan; (4) ubah jadwal pelaksanaan — uraikan per mata bayar (volume lama → baru, harga satuan, nilai tambah/kurang; mata bayar baru + dasar harga hasil negosiasi/analisis harga satuan). REKAP NILAI WAJIB: nilai kontrak awal; nilai tambah; nilai kurang; nilai kontrak akhir; persentase perubahan terhadap kontrak awal dengan uji ambang penambahan maks. 10% (keadaan darurat dengan persetujuan PA dapat melebihi). Jangka waktu lama → baru bila berubah. Penyesuaian jaminan pelaksanaan & uang muka mengikuti masa/nilai baru. Klausul tetap: ketentuan kontrak induk yang tidak diubah tetap berlaku; addendum merupakan satu kesatuan tak terpisahkan. Pembedaan tegas: CCO adalah perintah perubahan teknis-operasional di lapangan; agar mengikat pembayaran CCO wajib ditindaklanjuti addendum — CCO bukan addendum. Penutup rangkap bermeterai, tanda tangan para pihak + 2 saksi. ' + KOMPARISI_SCAFFOLD,
    aiGuidance:
      'Nilai awal, tambah/kurang, dan persentase HANYA dari field/input pengguna; persentase perubahan dihitung dari angka pengguna dan diuji terhadap ambang 10% apa adanya. Jangan menyatakan perubahan telah disetujui PA/KPA kecuali pengguna menyatakannya. Pekerjaan tambah tanpa addendum tidak dapat ditagihkan — jangan menjanjikan pembayaran atas perubahan yang belum dituangkan dalam addendum. ' + METERAI_GUIDANCE + ' ' + KOMPARISI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'ADD',
    chainPredecessors: ['kontrak'],
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">ADDENDUM KE-[ISI: N] ATAS KONTRAK</h1>',
      '<p style="text-align: center">Nomor: 001/ADD/CONTOH/X/2026<br>Kontrak Induk Nomor 045/SPK/CONTOH/X/2026 (dummy)</p>',
      '<p>Pada hari ini, Kamis, tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam (22-10-2026), kami yang bertanda tangan di bawah ini, PIHAK PERTAMA selaku Pemberi Tugas dan PIHAK KEDUA selaku Penyedia berdasarkan Kontrak Induk tersebut di atas, sepakat mengadakan addendum sebagai berikut:</p>',
      '<h2>A. Dasar Perubahan</h2>',
      '<p>[ISI: perbedaan kondisi lapangan dengan gambar/spesifikasi, beserta rujukan BA kajian teknis/CCO]. Perubahan ini termasuk ruang lingkup perubahan kontrak yang sah: tambah/kurang volume, tambah/kurang jenis pekerjaan, perubahan spesifikasi teknis, dan/atau perubahan jadwal pelaksanaan.</p>',
      '<h2>B. Perubahan Pekerjaan</h2>',
      '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Volume Lama</th><th>Volume Baru</th><th>Harga Satuan (Rp)</th><th>Nilai Tambah/Kurang (Rp)</th></tr>' +
        '<tr><td>1</td><td>[ISI: mata bayar]</td><td>[ISI: uraian perubahan]</td><td>—</td><td>—</td><td>—</td><td>[ISI: nilai tambah/kurang]</td></tr></tbody></table>',
      '<h2>C. Rekap Nilai</h2>',
      '<table><tbody><tr><th>Uraian</th><th>Nilai (Rp)</th></tr>' +
        '<tr><td>Nilai kontrak awal</td><td>[ISI: nilai awal]</td></tr>' +
        '<tr><td>Nilai tambah</td><td>[ISI: nilai tambah]</td></tr>' +
        '<tr><td>Nilai kurang</td><td>[ISI: nilai kurang]</td></tr>' +
        '<tr><td><strong>Nilai kontrak akhir</strong></td><td>[ISI: nilai akhir]</td></tr>' +
        '<tr><td>Persentase perubahan terhadap kontrak awal (ambang penambahan maks. 10%)</td><td>[ISI: persentase]</td></tr></tbody></table>',
      '<h2>D. Ketentuan Tetap</h2>',
      '<p>Jangka waktu pelaksanaan: [ISI: jangka waktu lama → baru bila berubah]. Jaminan pelaksanaan dan jaminan uang muka disesuaikan mengikuti masa dan nilai baru. Ketentuan kontrak induk yang tidak diubah oleh addendum ini tetap berlaku; addendum ini merupakan satu kesatuan yang tidak terpisahkan dari kontrak induk. Perintah perubahan lapangan (CCO) yang mendasari addendum ini hanya mengikat pembayaran setelah addendum ini ditandatangani.</p>',
      '<p>Addendum ini dibuat dalam rangkap secukupnya, rangkap asli bermeterai Rp10.000.</p>',
      TTD_SAKSI('PIHAK PERTAMA', 'PIHAK KEDUA<br>PT Contoh Konstruksi', { meterai: true }),
    ].join(''),
  },
  spmk: {
    id: 'spmk',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK,
      { key: 'penyediaSpmk', label: 'Penyedia (nama badan usaha & direktur)', required: true },
      { key: 'paketSpmk', label: 'Paket Pekerjaan & Lokasi', required: true },
      { key: 'tanggalMulaiKerja', label: 'Tanggal Mulai Kerja', required: true, type: 'date' },
      { key: 'jangkaWaktuSpmk', label: 'Jangka Waktu Pelaksanaan (hari kalender)', required: true, placeholder: 'mis. 270' },
      { key: 'nomorJaminanPelaksanaan', label: 'Nomor & Penerbit Jaminan Pelaksanaan', placeholder: 'Jaminan pelaksanaan yang telah diterima' },
    ],
    scaffold:
      'Struktur SURAT PERINTAH MULAI KERJA (SPMK): judul & nomor & tanggal SPMK (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), alamat tujuan penyedia (nama badan usaha, direktur), rujukan nomor & tanggal kontrak/SPK, SPPBJ, dan BA serah terima lapangan, perintah memulai paket pekerjaan & lokasi (field paketSpmk), TANGGAL MULAI KERJA dinyatakan tegas (field tanggalMulaiKerja — titik hitung masa pelaksanaan; SPMK diterbitkan paling lambat 14 hari sejak tanda tangan kontrak atau 14 hari kerja sejak penyerahan lokasi pertama), jangka waktu pelaksanaan hari kalender (field jangkaWaktuSpmk) & tanggal penyelesaian hasil hitungan, kewajiban awal penyedia: mobilisasi, PCM maks. 7 hari setelah SPMK, penyampaian RMPK/RKK & jadwal pelaksanaan, pernyataan jaminan pelaksanaan telah diterima (nomor & penerbit dari field nomorJaminanPelaksanaan), tanda tangan PPK/pemberi tugas, tanda terima penyedia dengan tanggal terima dicatat.',
    aiGuidance:
      'Tanggal mulai kerja dan jangka waktu HANYA dari field pengguna; tanggal penyelesaian dihitung dari kedua field tersebut dan ditampilkan apa adanya. Jangan menerbitkan SPMK mendahului serah terima lapangan/jaminan pelaksanaan dalam narasi — nyatakan rujukannya apa adanya.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SPMK',
    chainPredecessors: ['kontrak'],
    sampleHtml: suratSample({
      perihal: 'Surat Perintah Mulai Kerja (Contoh)',
      nomor: '001/SPMK/CONTOH/X/2026',
      tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia',
      isi: '<p>Berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy) dan Berita Acara Serah Terima Lapangan terkait, dengan ini kami memerintahkan Saudara untuk memulai pelaksanaan pekerjaan [ISI: nama paket & lokasi].</p>' +
        '<p>Tanggal Mulai Kerja ditetapkan pada tanggal [ISI: tanggal mulai kerja]. Jangka waktu pelaksanaan adalah [ISI: jumlah] hari kalender, sehingga pekerjaan wajib selesai paling lambat tanggal [ISI: tanggal penyelesaian].</p>' +
        '<p>Saudara wajib melaksanakan mobilisasi, mengikuti Rapat Persiapan Pelaksanaan Kontrak (PCM) paling lambat 7 (tujuh) hari setelah SPMK ini, serta menyampaikan rencana mutu dan keselamatan (RMPK/RKK) dan jadwal pelaksanaan. Jaminan pelaksanaan Nomor [ISI: nomor jaminan] dari [ISI: penerbit jaminan] telah kami terima.</p>',
    }),
  },
  'permohonan-pho': {
    id: 'permohonan-pho',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'PPK pemberi tugas' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'Permohonan Serah Terima Pertama (PHO)' },
      F_NOKONTRAK,
      { key: 'tanggalSelesai100', label: 'Tanggal Pekerjaan Selesai 100%', type: 'date' },
    ],
    scaffold:
      'Struktur SURAT PERMOHONAN PHO: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." PPK (tanpa kata "Kepada"), salam pembuka, pembuka merujuk kontrak, pernyataan penyedia bahwa pekerjaan telah selesai 100% sesuai kontrak (nomor kontrak, tanggal selesai dari field tanggalSelesai100) — permintaan tertulis penyedia setelah pekerjaan 100% (Perpres Pasal 57), permohonan pemeriksaan bersama dan penandatanganan BAST PHO, daftar lampiran (laporan progres 100% terverifikasi pengawas, MC-100, laporan akhir, as-built drawing, hasil uji mutu), penutup kanonis, tanda tangan direktur penyedia. Nomor surat ini dikutip dalam konsideran BAST PHO.',
    aiGuidance:
      'Pernyataan selesai 100% HANYA bila pengguna menyatakannya; tanggal selesai HANYA dari field. Jangan menyatakan pekerjaan telah diterima — surat ini MEMOHON pemeriksaan dan serah terima.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'PPHO',
    chainPredecessors: ['mc-100'],
    sampleHtml: suratSample({
      perihal: 'Permohonan Serah Terima Pertama (PHO) (Contoh)',
      lampiran: '1 (satu) berkas',
      tujuan: 'Bapak/Ibu Pejabat Pembuat Komitmen Pemberi Tugas (Contoh)',
      isi: '<p>Sehubungan dengan pelaksanaan pekerjaan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy), dengan ini kami menyatakan pekerjaan telah selesai 100% (seratus persen) pada tanggal [ISI: tanggal selesai 100%] sesuai ketentuan kontrak.</p>' +
        '<p>Berdasarkan hal tersebut, kami mohon dilakukan pemeriksaan bersama dan penandatanganan Berita Acara Serah Terima Pertama (PHO). Sebagai kelengkapan, bersama surat ini kami lampirkan: 1. Laporan progres 100% terverifikasi pengawas; 2. Rekap MC-100; 3. Laporan akhir; 4. Gambar terlaksana (as-built drawing); 5. Hasil pengujian mutu.</p>',
    }),
  },
  'pemberitahuan-kahar': {
    id: 'pemberitahuan-kahar',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'Pihak lawan kontrak' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'Pemberitahuan Keadaan Kahar' },
      F_NOKONTRAK,
      { key: 'kejadianKahar', label: 'Kejadian Kahar (jenis, tanggal & lokasi kejadian)', required: true, type: 'textarea', placeholder: 'Uraian kejadian dan sejak kapan diketahui' },
      { key: 'dampakKahar', label: 'Kewajiban Terdampak & Mitigasi', type: 'textarea', placeholder: 'Pekerjaan terdampak + langkah mitigasi yang dilakukan' },
      { key: 'usulanTindakLanjutKahar', label: 'Usulan Tindak Lanjut', type: 'textarea', placeholder: 'Penghentian sementara / perpanjangan / perubahan kontrak' },
    ],
    scaffold:
      'Struktur SURAT PEMBERITAHUAN KEADAAN KAHAR: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." pihak lawan kontrak, salam pembuka, pembuka merujuk kontrak, uraian kejadian kahar (jenis kahar, tanggal & lokasi kejadian, sejak kapan diketahui — field kejadianKahar), kewajiban kontraktual yang tidak dapat dipenuhi/dampaknya, langkah mitigasi yang telah/sedang dilakukan (field dampakKahar), usulan tindak lanjut (field usulanTindakLanjutKahar: penghentian sementara, perpanjangan sekurang-kurangnya sama dengan waktu terhenti, dan/atau perubahan kontrak), lampiran bukti (keterangan instansi berwenang/BMKG, foto, laporan harian), penutup kanonis, tanda tangan pihak yang memberitahu. Batas pemberitahuan: paling lambat 14 hari kalender sejak menyadari/seharusnya menyadari kejadian — nyatakan tanggal kejadian dan tanggal pemberitahuan apa adanya agar tenggat dapat diverifikasi.',
    aiGuidance:
      'Kejadian, dampak, dan bukti HANYA dari field/input pengguna; jangan menyatakan suatu kejadian pasti kahar atau perpanjangan pasti dikabulkan — penentuan kahar mengikuti kontrak dan penilaian para pihak. Kejadian akibat perbuatan/kelalaian pihak yang memberitahu bukan kahar — jangan membingkainya sebagai kahar.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'PKH',
    chainPredecessors: ['kontrak'],
    sampleHtml: suratSample({
      perihal: 'Pemberitahuan Keadaan Kahar (Contoh)',
      lampiran: '1 (satu) berkas',
      tujuan: 'Bapak/Ibu Pejabat Pembuat Komitmen Pemberi Tugas (Contoh)',
      isi: '<p>Sehubungan dengan pelaksanaan pekerjaan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy), dengan ini kami memberitahukan terjadinya keadaan kahar sebagai berikut: [ISI: jenis kejadian, tanggal & lokasi kejadian, sejak kapan diketahui].</p>' +
        '<p>Kewajiban yang terdampak: [ISI: pekerjaan/kewajiban yang tidak dapat dipenuhi]. Langkah mitigasi yang telah dan sedang kami lakukan: [ISI: langkah mitigasi].</p>' +
        '<p>Sehubungan dengan hal tersebut, kami mengusulkan tindak lanjut berupa [ISI: usulan tindak lanjut]. Bukti pendukung kami lampirkan: keterangan instansi berwenang, dokumentasi foto, dan laporan harian terkait. Pemberitahuan ini kami sampaikan dalam batas 14 (empat belas) hari kalender sejak kejadian diketahui.</p>',
    }),
  },
  'perpanjangan-waktu': {
    id: 'perpanjangan-waktu',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'PPK pemberi tugas' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'Permohonan Perpanjangan Waktu Pelaksanaan' },
      F_NOKONTRAK,
      {
        key: 'dasarPerpanjangan', label: 'Dasar Perpanjangan', type: 'select',
        options: [
          { value: 'perubahan-pekerjaan', label: 'Perubahan pekerjaan' },
          { value: 'peristiwa-kompensasi', label: 'Peristiwa kompensasi' },
          { value: 'keadaan-kahar', label: 'Keadaan kahar' },
        ],
      },
      { key: 'kronologiPenyebab', label: 'Kronologi Penyebab (bertanggal)', required: true, type: 'textarea', placeholder: 'Kejadian, durasi henti, pekerjaan terdampak di jalur kritis' },
      { key: 'hariPerpanjanganDiminta', label: 'Perpanjangan yang Diminta (hari kalender)', placeholder: 'mis. 21' },
      { key: 'tanggalPenyelesaianBaru', label: 'Tanggal Penyelesaian Baru yang Diusulkan', type: 'date' },
    ],
    scaffold:
      'Struktur SURAT PERMOHONAN PERPANJANGAN WAKTU: blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), tanggal, alamat tujuan "Yth." PPK, salam pembuka, pembuka merujuk kontrak + SPMK + tanggal penyelesaian kontraktual, uraian peristiwa penyebab dengan kronologi bertanggal (field kronologiPenyebab: kejadian, durasi henti, pekerjaan terdampak pada jalur kritis), dasar kontraktual sesuai field dasarPerpanjangan — tiga dasar sah perpanjangan: perubahan pekerjaan, peristiwa kompensasi, keadaan kahar (sebut pasal SSUK terkait dan nomor surat pemberitahuan kahar ≤14 hari bila dasarnya kahar), analisis dampak: keterlambatan jalur kritis (hari) + jadwal/kurva S sebelum–sesudah, permohonan tegas: perpanjangan N hari kalender (field hariPerpanjanganDiminta) sehingga tanggal penyelesaian menjadi tanggal baru (field tanggalPenyelesaianBaru), pernyataan kesanggupan menyelesaikan + perpanjangan jaminan, lampiran bukti (laporan harian cuaca, data BMKG, foto, BA penghentian, instruksi PPK, analisis jadwal/jalur kritis), penutup kanonis, tanda tangan direktur. Bedakan tegas dari permohonan KESEMPATAN (keterlambatan karena kelalaian penyedia: maks. 50 hari, denda berjalan, wajib surat pernyataan sanggup membayar denda) — perpanjangan berdasarkan tiga dasar sah di atas bebas denda.',
    aiGuidance:
      'Kronologi, durasi henti, analisis jalur kritis, dan jumlah hari perpanjangan HANYA dari field/input pengguna; jangan mengarang bukti atau menyatakan perpanjangan telah disetujui — penetapan PPK berdasarkan pertimbangan pengawas dan dituangkan dalam addendum. Hujan biasa yang terprediksi dalam jadwal bukan dasar perpanjangan.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SPW',
    chainPredecessors: ['kontrak'],
    sampleHtml: suratSample({
      perihal: 'Permohonan Perpanjangan Waktu Pelaksanaan (Contoh)',
      lampiran: '1 (satu) berkas',
      tujuan: 'Bapak/Ibu Pejabat Pembuat Komitmen Pemberi Tugas (Contoh)',
      isi: '<p>Sehubungan dengan pelaksanaan pekerjaan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy) dengan jangka waktu pelaksanaan [ISI: jangka waktu kontraktual] hari kalender, dengan ini kami mengajukan permohonan perpanjangan waktu pelaksanaan.</p>' +
        '<p>Kronologi penyebab: [ISI: kronologi bertanggal — kejadian, durasi henti, pekerjaan terdampak di jalur kritis]. Dasar permohonan ini adalah [ISI: perubahan pekerjaan / peristiwa kompensasi / keadaan kahar] sesuai ketentuan kontrak, dengan analisis dampak keterlambatan jalur kritis sebagaimana terlampir (jadwal sebelum dan sesudah).</p>' +
        '<p>Berdasarkan pertimbangan tersebut, kami mengusulkan perpanjangan waktu pelaksanaan selama [ISI: jumlah] hari kalender, sehingga tanggal penyelesaian menjadi [ISI: tanggal penyelesaian baru]. Kami menyatakan sanggup menyelesaikan pekerjaan dalam jangka waktu tersebut dan memperpanjang jaminan terkait.</p>',
    }),
  },
  'surat-peringatan': {
    id: 'surat-peringatan',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Surat (Yth.)', required: true, placeholder: 'Direktur penyedia' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'Surat Peringatan ke-… atas Keterlambatan Pekerjaan' },
      F_NOKONTRAK,
      { key: 'deviasiPersen', label: 'Deviasi Kemajuan (rencana % vs realisasi %)', placeholder: 'mis. rencana 45,00%, realisasi 32,10%, deviasi −12,90%' },
      { key: 'targetUjiCoba', label: 'Target Uji Coba SCM yang Gagal Dicapai', type: 'textarea', placeholder: 'Target kemajuan & BA SCM sebelumnya' },
      { key: 'batasWaktuPerbaikan', label: 'Batas Waktu Perbaikan', placeholder: 'mis. 14 hari kalender sejak surat diterima' },
    ],
    scaffold:
      'Struktur SURAT PERINGATAN KONTRAK KRITIS (jenjang SCM — BUKAN surat peringatan kepegawaian): blok Nomor/Lampiran/Sifat/Perihal klasik tanpa judul seksi (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan) (perihal menyebut peringatan ke-N), tanggal, alamat tujuan "Yth." direktur penyedia, salam pembuka, pembuka fakta + rujukan (kontrak, SPMK, kurva S, laporan mingguan, BA SCM sebelumnya), fakta deviasi dengan angka rencana vs realisasi (field deviasiPersen) dan penilaian ambang kontrak kritis (Periode I rencana 0–70%: terlambat >10%; Periode II 70–100%: terlambat >5%; Periode III: terlambat <5% tetapi melampaui tahun anggaran — rujuk ambang tertulis di SSUK kontrak terkait), target uji coba SCM yang gagal dicapai (field targetUjiCoba), perintah perbaikan: program percepatan (penambahan tenaga/peralatan/shift, rencana pemulihan, target kemajuan periode berikutnya), batas waktu perbaikan (field batasWaktuPerbaikan), konsekuensi kontraktual (SCM berikutnya, denda 1‰ per hari, pemutusan kontrak + pencairan jaminan + daftar hitam untuk pemerintah setelah SP3), lampiran BA SCM & kurva S, penutup tegas tanpa ucapan terima kasih berlebihan, tanda tangan PPK. Subjenis SP1/SP2/SP3 mengikuti jenjang SCM I–III.',
    aiGuidance:
      'Angka deviasi, target uji coba, dan batas waktu HANYA dari field/input pengguna; jangan menyatakan kontrak kritis atau kegagalan uji coba tanpa data SCM pengguna. Nada tegas berbasis fakta dan pasal kontrak — dilarang tuduhan karakter/ancaman di luar konsekuensi kontraktual.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SP',
    chainPredecessors: ['laporan-mingguan'],
    sampleHtml: suratSample({
      perihal: 'Surat Peringatan ke-1 atas Keterlambatan Pekerjaan (Contoh)',
      lampiran: '1 (satu) berkas',
      tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia',
      isi: '<p>Sehubungan dengan pelaksanaan pekerjaan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy), berdasarkan laporan kemajuan dan kurva S diketahui terjadi keterlambatan pekerjaan: rencana [ISI: rencana]%, realisasi [ISI: realisasi]%, deviasi [ISI: deviasi]% terhadap jadwal yang disepakati.</p>' +
        '<p>Target kemajuan uji coba pada Show Cause Meeting sebelumnya sebesar [ISI: target uji coba] tidak tercapai. Sehubungan dengan hal tersebut, kami menginstruksikan agar Saudara segera memacu pelaksanaan pekerjaan melalui program percepatan dan menyampaikan rencana pemulihan (recovery plan) paling lambat [ISI: batas waktu] sejak surat ini diterima.</p>' +
        '<p>Apabila keterlambatan berlanjut, akan dikenakan denda keterlambatan sesuai ketentuan kontrak dan sanksi kontraktual lainnya, termasuk tahapan peringatan berikutnya hingga pemutusan kontrak.</p>',
    }),
    subtypes: [
      { id: 'sp1', label: 'Surat Peringatan 1 (SP1) — sesudah SCM I', scaffold: 'SP1 diterbitkan setelah SCM I gagal mencapai target uji coba pertama: sebut BA SCM I, target yang gagal, perintah program percepatan, batas waktu, konsekuensi SCM II/SP2.', sampleHtml: suratSample({ perihal: 'Surat Peringatan ke-1 (SP1) (Contoh)', lampiran: '1 (satu) berkas', tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia', isi: '<p>Berdasarkan BA Show Cause Meeting I dan laporan kemajuan, target uji coba pertama sebesar [ISI: target] tidak tercapai dengan deviasi [ISI: deviasi]% terhadap kurva S. Kami menginstruksikan program percepatan dan rencana pemulihan paling lambat [ISI: batas waktu]. Kegagalan berikutnya berakibat Surat Peringatan ke-2.</p>' }) },
      { id: 'sp2', label: 'Surat Peringatan 2 (SP2) — sesudah SCM II', scaffold: 'SP2 diterbitkan setelah SCM II gagal mencapai target uji coba kedua: sebut BA SCM II, kegagalan berulang, perintah percepatan terukur, batas waktu, konsekuensi SCM III/SP3.', sampleHtml: suratSample({ perihal: 'Surat Peringatan ke-2 (SP2) (Contoh)', lampiran: '1 (satu) berkas', tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia', isi: '<p>Berdasarkan BA Show Cause Meeting II, target uji coba kedua sebesar [ISI: target] kembali tidak tercapai dengan deviasi [ISI: deviasi]%. Kami menginstruksikan program percepatan terukur paling lambat [ISI: batas waktu]. Kegagalan berikutnya berakibat Surat Peringatan ke-3.</p>' }) },
      { id: 'sp3', label: 'Surat Peringatan 3 (SP3) — sesudah SCM III', scaffold: 'SP3 diterbitkan setelah SCM III gagal mencapai target uji coba ketiga: sebut BA SCM III, peringatan terakhir, konsekuensi pemutusan kontrak sepihak + pencairan jaminan + sanksi daftar hitam (pemerintah) sesuai kontrak.', sampleHtml: suratSample({ perihal: 'Surat Peringatan ke-3 (SP3) (Contoh)', lampiran: '1 (satu) berkas', tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia', isi: '<p>Berdasarkan BA Show Cause Meeting III, target uji coba ketiga sebesar [ISI: target] tidak tercapai. Surat ini merupakan peringatan terakhir: apabila target pemulihan tidak tercapai sampai [ISI: batas waktu], pemberi tugas berhak memutus kontrak dan mengenakan sanksi kontraktual sesuai ketentuan kontrak.</p>' }) },
    ],
  },
  'ba-musyawarah': {
    id: 'ba-musyawarah',
    fields: [
      F_NOMOR, F_TANGGAL, F_NOKONTRAK, F_PIHAK1, F_PIHAK2,
      { key: 'pokokPerselisihan', label: 'Pokok Perselisihan', required: true, type: 'textarea', placeholder: 'Hal yang diperselisihkan para pihak' },
      { key: 'hasilMusyawarah', label: 'Hasil Musyawarah', type: 'textarea', placeholder: 'Kesepakatan yang tercapai / belum tercapai' },
    ],
    scaffold:
      'Struktur BERITA ACARA MUSYAWARAH (tahap pertama penyelesaian sengketa Pasal 88 UU 2/2017): judul & nomor, pembuka hari/tanggal terbilang + tempat, para pihak yang hadir (wakil berwenang masing-masing pihak), dasar (kontrak, pemberitahuan perselisihan tertulis), pokok perselisihan (field pokokPerselisihan), jalannya musyawarah (posisi masing-masing pihak dicatat berimbang), hasil musyawarah (field hasilMusyawarah): kesepakatan yang tercapai dirumuskan tegas beserta tindak lanjut & tenggatnya; bila mufakat tidak tercapai, nyatakan musyawarah tidak mencapai kesepakatan dan para pihak menempuh tahapan berikutnya sesuai kontrak (Dewan Sengketa Konstruksi, lalu forum final arbitrase/pengadilan sesuai klausul kontrak), penutup, tanda tangan wakil para pihak.',
    aiGuidance:
      'Pokok perselisihan dan hasil musyawarah HANYA dari field/input pengguna; jangan menyatakan mufakat tercapai kecuali pengguna menyatakannya. Catat posisi para pihak berimbang tanpa memihak atau menambahkan pengakuan yang tidak diberikan.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'BAM',
    chainPredecessors: ['kontrak'],
    sampleHtml: baSample({
      judul: 'BERITA ACARA MUSYAWARAH PENYELESAIAN PERSELISIHAN',
      nomor: '001/BAM/CONTOH/X/2026',
      uraianJudul: 'musyawarah penyelesaian perselisihan tahap pertama (Pasal 88 UU 2/2017)',
      uraian:
        '<p>Para pihak mengadakan musyawarah untuk mufakat sebagai tahap pertama penyelesaian perselisihan berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy). Pokok perselisihan: [ISI: pokok perselisihan].</p>' +
        '<p>Posisi PIHAK PERTAMA: [ISI: posisi pihak pertama]. Posisi PIHAK KEDUA: [ISI: posisi pihak kedua].</p>' +
        '<p>Hasil musyawarah: [ISI: kesepakatan yang tercapai beserta tindak lanjut & tenggatnya — atau nyatakan mufakat belum tercapai dan para pihak menempuh tahapan berikutnya sesuai kontrak].</p>',
      catatan: 'Apabila mufakat tidak tercapai dalam musyawarah ini, penyelesaian perselisihan dilanjutkan ke tahapan berikutnya sesuai klausul penyelesaian sengketa dalam kontrak (Dewan Sengketa Konstruksi dan forum final yang dipilih para pihak).',
    }),
  },
  somasi: {
    id: 'somasi',
    fields: [
      F_NOMOR, F_TANGGAL, F_SIFAT,
      { key: 'tujuanSurat', label: 'Tujuan Somasi (Yth.)', required: true, placeholder: 'Pihak yang disomasi' },
      { key: 'perihal', label: 'Perihal', required: true, placeholder: 'Somasi / Teguran atas Wanprestasi' },
      F_NOKONTRAK,
      { key: 'kewajibanTidakDipenuhi', label: 'Kewajiban yang Tidak Dipenuhi (fakta & pasal)', required: true, type: 'textarea', placeholder: 'Kewajiban kontraktual + fakta wanprestasi' },
      { key: 'tuntutanSomasi', label: 'Tuntutan (pemenuhan/pembatalan/ganti rugi)', type: 'textarea', placeholder: 'Tuntutan yang diajukan' },
      { key: 'tenggatSomasi', label: 'Tenggat Pemenuhan', placeholder: 'mis. 14 hari kalender sejak somasi diterima' },
    ],
    scaffold:
      'Struktur SURAT SOMASI/TEGURAN WANPRESTASI — wajib memuat 6 unsur: (1) identitas para pihak dan hubungan hukumnya (kontrak/perjanjian nomor & tanggal dari field); (2) kewajiban pihak yang disomasi berdasarkan kontrak beserta pasal/rujukannya; (3) fakta wanprestasi: kewajiban yang tidak dipenuhi (field kewajibanTidakDipenuhi) dengan uraian waktu dan bukti pendukung; (4) teguran/penyataan lalai: dengan somasi ini pihak yang disomasi dinyatakan lalai (in mora) berdasarkan Pasal 1238 KUHPerdata; (5) tuntutan tegas (field tuntutanSomasi): pemenuhan kewajiban, dan/atau pembatalan perjanjian, dan/atau ganti rugi berdasarkan Pasal 1243 KUHPerdata (biaya, rugi, bunga) dengan rincian bila diberikan pengguna; (6) tenggat pemenuhan (field tenggatSomasi) dan konsekuensi hukum bila tenggat dilampaui (penyelesaian sengketa sesuai kontrak/peradilan). Penutup tegas dan santun, tanda tangan pihak yang menyomasi/kuasanya. Somasi adalah teguran resmi sebelum upaya hukum — nada faktual, tanpa ancaman di luar konsekuensi hukum.',
    aiGuidance:
      'Fakta wanprestasi, nilai ganti rugi, dan tenggat HANYA dari field/input pengguna; jangan mengarang kerugian atau menyatakan pihak lawan pasti kalah di pengadilan. Somasi adalah draf teguran — sarankan peninjauan penasihat hukum sebelum dikirim.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'SOM',
    chainPredecessors: ['kontrak'],
    sampleHtml: suratSample({
      perihal: 'Somasi atas Wanprestasi (Contoh)',
      tujuan: 'Direktur PT Contoh Konstruksi selaku Penyedia',
      isi: '<p>Berdasarkan Kontrak Nomor 045/SPK/CONTOH/X/2026 (dummy), Saudara berkewajiban [ISI: kewajiban kontraktual beserta pasalnya]. Berdasarkan catatan pelaksanaan, kewajiban tersebut tidak dipenuhi sebagaimana mestinya: [ISI: fakta wanprestasi beserta waktu dan bukti pendukung].</p>' +
        '<p>Dengan surat ini kami menyatakan Saudara lalai (in mora) berdasarkan Pasal 1238 KUHPerdata dan menuntut: [ISI: tuntutan — pemenuhan kewajiban dan/atau ganti rugi berdasarkan Pasal 1243 KUHPerdata].</p>' +
        '<p>Tuntutan tersebut wajib dipenuhi paling lambat [ISI: tenggat] sejak somasi ini diterima. Apabila tenggat dilampaui, kami akan menempuh penyelesaian sengketa sesuai ketentuan kontrak dan peraturan perundang-undangan.</p>',
    }),
  },
  'instruksi-kerja': {
    id: 'instruksi-kerja',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'ditujukanKepada', label: 'Ditujukan Kepada (pelaksana/pihak penerima instruksi)', required: true },
      { key: 'isiInstruksi', label: 'Isi Instruksi Kerja', required: true, type: 'textarea', placeholder: 'Instruksi tertulis yang diberikan' },
      { key: 'dasarInstruksi', label: 'Dasar Instruksi (kontrak/gambar/instruksi atasan)', type: 'textarea', placeholder: 'Dasar kewenangan instruksi' },
      { key: 'tenggatInstruksi', label: 'Tenggat Pelaksanaan Instruksi', placeholder: 'mis. sebelum pekerjaan lanjutan dimulai' },
    ],
    scaffold:
      'Struktur INSTRUKSI KERJA TERTULIS LAPANGAN: judul & nomor instruksi, tanggal, ditujukan kepada pelaksana/pihak penerima (field ditujukanKepada), dasar instruksi (field dasarInstruksi: kontrak, gambar kerja, spesifikasi, atau instruksi atasan yang dirujuk nomornya), isi instruksi bernomor yang spesifik dan terukur (field isiInstruksi: pekerjaan yang diinstruksikan, lokasi/segmen, standar mutu/gambar acuan), tenggat pelaksanaan (field tenggatInstruksi), kewajiban melaporkan hasil pelaksanaan & pemeriksaan ulang, pernyataan bahwa instruksi yang mengubah lingkup/nilai/waktu kontrak hanya mengikat setelah dituangkan dalam addendum/CCO, tanda tangan pemberi instruksi + tanda terima penerima instruksi.',
    aiGuidance:
      'Isi instruksi HANYA dari field/input pengguna; jangan menambahkan instruksi teknis (dimensi, mutu, metode) yang tidak diberikan. Instruksi lisan tidak dicatat sebagai instruksi tertulis — instruksi ini hanya memuat yang dinyatakan pengguna.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'IKL',
    chainPredecessors: ['spmk'],
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">INSTRUKSI KERJA TERTULIS</h1>',
      '<p style="text-align: center">Nomor: 001/IKL/CONTOH/X/2026<br>Tanggal: 22 Oktober 2026 (contoh)</p>',
      '<p>Ditujukan kepada: [ISI: pelaksana/pihak penerima instruksi]<br>Dasar: [ISI: kontrak/gambar kerja/spesifikasi yang dirujuk]</p>',
      '<h2>Isi Instruksi</h2>',
      '<ol><li>[ISI: instruksi pertama — spesifik: pekerjaan, lokasi/segmen, acuan gambar/spesifikasi].</li><li>[ISI: instruksi berikutnya bila ada].</li></ol>',
      '<p>Tenggat pelaksanaan: [ISI: tenggat]. Hasil pelaksanaan wajib dilaporkan dan diperiksa ulang sebelum pekerjaan lanjutan dimulai.</p>',
      '<p>Instruksi yang mengubah lingkup, nilai, atau waktu kontrak hanya mengikat setelah dituangkan dalam addendum/CCO sesuai ketentuan kontrak.</p>',
      TTD2('Pemberi Instruksi', 'Diterima oleh,<br>Penerima Instruksi'),
    ].join(''),
  },
  'pakta-integritas': {
    id: 'pakta-integritas',
    fields: [
      F_TANGGAL,
      { key: 'penandatanganPakta', label: 'Penandatangan (nama, jabatan, badan usaha)', required: true, type: 'textarea', placeholder: 'Identitas penanda tangan pakta' },
      { key: 'paketPakta', label: 'Paket Pengadaan/Pekerjaan', placeholder: 'Nama paket yang diikuti' },
    ],
    scaffold:
      'Struktur PAKTA INTEGRITAS (isi baku LKPP): judul, identitas penanda tangan (nama, jabatan, badan usaha — field penandatanganPakta), paket pengadaan yang diikuti (field paketPakta), ikrar bernomor: (1) tidak melakukan kolusi, korupsi, dan nepotisme (KKN); (2) mengikuti proses pengadaan secara bersih, transparan, dan profesional; (3) tidak memengaruhi Pokja Pemilihan/PPK untuk keuntungan pribadi/kelompok; (4) melaporkan penyimpangan yang diketahui kepada pihak berwenang; kesediaan menerima sanksi sesuai peraturan perundang-undangan bila melanggar (pembatalan keikutsertaan, daftar hitam, tuntutan hukum), pernyataan data kualifikasi dan penawaran benar serta dapat dipertanggungjawabkan, kota & tanggal, tanda tangan + cap, meterai bila disyaratkan dokumen pemilihan.',
    aiGuidance:
      'Identitas penanda tangan dan paket HANYA dari field/input pengguna. Pakta integritas adalah pernyataan ikrar penanda tangan sendiri — jangan menambahkan ikrar di luar isi baku tanpa diminta pengguna.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'PI',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">PAKTA INTEGRITAS</h1>',
      '<p>Yang bertanda tangan di bawah ini:</p>',
      '<p>Nama: [ISI: nama penanda tangan]<br>Jabatan: [ISI: jabatan]<br>Badan Usaha: PT Contoh Konstruksi</p>',
      '<p>Dalam rangka mengikuti pengadaan [ISI: nama paket], dengan ini menyatakan:</p>',
      '<ol><li>Tidak akan melakukan kolusi, korupsi, dan nepotisme (KKN).</li><li>Akan mengikuti proses pengadaan secara bersih, transparan, dan profesional.</li><li>Tidak akan memengaruhi Pokja Pemilihan/PPK untuk keuntungan pribadi atau kelompok.</li><li>Akan melaporkan penyimpangan yang diketahui kepada pihak yang berwenang.</li></ol>',
      '<p>Apabila melanggar pakta ini, kami bersedia menerima sanksi sesuai peraturan perundang-undangan. Data kualifikasi dan penawaran yang kami sampaikan adalah benar dan dapat dipertanggungjawabkan.</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      TTD2('PT Contoh Konstruksi', '&nbsp;'),
    ].join(''),
  },
  'pernyataan-kesanggupan': {
    id: 'pernyataan-kesanggupan',
    fields: [
      F_NOMOR, F_TANGGAL,
      { key: 'penandatanganSanggup', label: 'Penandatangan (nama, jabatan, badan usaha, alamat)', required: true, type: 'textarea', placeholder: 'Identitas penanggung jawab perusahaan' },
      { key: 'pekerjaanDisanggupi', label: 'Pekerjaan yang Disanggupi', required: true, type: 'textarea', placeholder: 'Nama pekerjaan, nilai, waktu pelaksanaan' },
      { key: 'butirKesanggupan', label: 'Butir Kesanggupan', type: 'textarea', placeholder: 'Kesanggupan spesifik: tanpa uang muka, skema termin, batas penyelesaian, masa pemeliharaan' },
    ],
    scaffold:
      'Struktur SURAT PERNYATAAN KESANGGUPAN: judul & nomor (kop surat dirender otomatis dari profil di kepala lembar — tanpa seksi kop di badan), "Yang bertanda tangan di bawah ini:" penanggung jawab perusahaan (nama, bertindak untuk dan atas nama badan usaha, jabatan, alamat — field penandatanganSanggup), pernyataan kesanggupan bernomor atas pekerjaan (field pekerjaanDisanggupi: nama pekerjaan, nilai + terbilang bila diberikan, waktu pelaksanaan, lokasi): sanggup melaksanakan sesuai spesifikasi dan gambar; sanggup menyelesaikan tepat waktu; sanggup dengan skema pembayaran yang dinyatakan (mis. tanpa uang muka / termin tertentu dari field butirKesanggupan); sanggup menanggung perbaikan selama masa pemeliharaan; tidak menuntut ganti rugi atas proses/keputusan survei kemampuan (bila konteksnya survei kemampuan), penutup "Demikian surat pernyataan ini dibuat dengan penuh tanggung jawab untuk dipergunakan sebagaimana mestinya.", kota & tanggal, tanda tangan di atas meterai + cap, nama & jabatan (direktur/pimpinan sesuai akta).',
    aiGuidance:
      'Butir kesanggupan HANYA dari field/input pengguna; jangan menyatakan sanggup atas nilai, waktu, atau skema pembayaran yang tidak diberikan pengguna. ' + METERAI_GUIDANCE,
    reference: REF_RISET2,
    meterai: 'wajib',
    documentCode: 'PSK',
    sampleHtml: [
      CONTOH_BANNER_HTML,
      '<h1 style="text-align: center">SURAT PERNYATAAN KESANGGUPAN</h1>',
      '<p style="text-align: center">Nomor: 001/PSK/CONTOH/X/2026</p>',
      '<p>Yang bertanda tangan di bawah ini:</p>',
      '<p>Nama: [ISI: nama penanggung jawab]<br>Jabatan: Direktur<br>Badan Usaha: PT Contoh Konstruksi<br>Alamat: [ISI: alamat perusahaan]</p>',
      '<p>dengan ini menyatakan sanggup melaksanakan pekerjaan [ISI: nama pekerjaan] dengan ketentuan sebagai berikut:</p>',
      '<ol><li>Melaksanakan pekerjaan sesuai spesifikasi teknis dan gambar kerja.</li><li>Menyelesaikan pekerjaan dalam jangka waktu [ISI: waktu pelaksanaan] hari kalender.</li><li>Melaksanakan pekerjaan dengan skema pembayaran: [ISI: skema termin/uang muka yang disanggupi].</li><li>Menanggung perbaikan cacat selama masa pemeliharaan [ISI: masa pemeliharaan].</li></ol>',
      '<p>Demikian surat pernyataan ini dibuat dengan penuh tanggung jawab untuk dipergunakan sebagaimana mestinya.</p>',
      '<p style="text-align: right">Kota Contoh, 22 Oktober 2026</p>',
      TTD2('Direktur<br>PT Contoh Konstruksi', '&nbsp;', { meterai: true }),
    ].join(''),
  },
  'ba-klarifikasi': {
    id: 'ba-klarifikasi',
    fields: [
      F_NOMOR, F_TANGGAL, F_PIHAK1, F_PIHAK2,
      { key: 'rujukanKlarifikasi', label: 'Rujukan (undangan penawaran, dokumen penawaran, HPS)', type: 'textarea', placeholder: 'Dokumen yang menjadi dasar klarifikasi/negosiasi' },
      { key: 'hasilEvaluasi', label: 'Hasil Evaluasi Unsur (administrasi/teknis/kualifikasi)', type: 'textarea', placeholder: 'Memenuhi/tidak per unsur' },
      { key: 'hargaPenawaranTerkoreksi', label: 'Harga Penawaran Terkoreksi (Rp)', placeholder: 'Setelah koreksi aritmatik' },
      { key: 'hargaHasilNegosiasi', label: 'Harga Hasil Negosiasi (Rp)', placeholder: 'Harga yang disepakati' },
    ],
    scaffold:
      'Struktur BERITA ACARA KLARIFIKASI DAN NEGOSIASI HARGA: judul & nomor, hari/tanggal terbilang + tempat, para pihak (pejabat pengadaan/Pokja/PPK dan penyedia), rujukan: undangan penawaran, dokumen penawaran (administrasi, teknis, harga, kualifikasi), dan HPS (field rujukanKlarifikasi), hasil evaluasi unsur yang dievaluasi — administrasi/teknis/kualifikasi memenuhi atau tidak (field hasilEvaluasi), klarifikasi teknis: pertanyaan dan jawaban tercatat (spesifikasi, metode, jadwal, personel), negosiasi harga berkolom Mata Bayar | Uraian | Harga Penawaran Terkoreksi | Harga Hasil Negosiasi | Keterangan dengan total (field hargaPenawaranTerkoreksi → hargaHasilNegosiasi) dan dasar kewajaran (HPS/pembanding), kesepakatan akhir: harga negosiasi menjadi harga kontrak/SPK dan pernyataan penyedia menerima, keterangan lain yang perlu, penutup, tanda tangan kedua pihak. Isi minimum BA hasil pengadaan langsung: nama & alamat penyedia; harga penawaran terkoreksi & harga hasil negosiasi; unsur yang dievaluasi; hasil negosiasi harga; keterangan lain; tanggal BA.',
    aiGuidance:
      'Harga terkoreksi, harga negosiasi, dan hasil evaluasi HANYA dari field/input pengguna; jangan mengarang harga negosiasi atau menyatakan penawaran memenuhi syarat kecuali pengguna menyatakannya. Klarifikasi teknis dicatat apa adanya dari jalannya klarifikasi yang diberikan pengguna.',
    reference: REF_RISET2,
    meterai: 'tidak-wajib',
    documentCode: 'BAK',
    sampleHtml: baSample({
      judul: 'BERITA ACARA KLARIFIKASI DAN NEGOSIASI HARGA',
      nomor: '001/BAK/CONTOH/X/2026',
      uraianJudul: 'hasil klarifikasi dan negosiasi harga',
      uraian:
        '<p>Klarifikasi dan negosiasi dilakukan berdasarkan undangan penawaran, dokumen penawaran, dan Harga Perkiraan Sendiri (HPS) terkait. Hasil evaluasi unsur: administrasi [ISI: memenuhi/tidak], teknis [ISI: memenuhi/tidak], kualifikasi [ISI: memenuhi/tidak].</p>' +
        '<p>Klarifikasi teknis: [ISI: pertanyaan dan jawaban tercatat mengenai spesifikasi, metode, jadwal, dan personel].</p>' +
        '<table><tbody><tr><th>No</th><th>Mata Bayar</th><th>Uraian</th><th>Harga Penawaran Terkoreksi (Rp)</th><th>Harga Hasil Negosiasi (Rp)</th><th>Keterangan</th></tr>' +
        '<tr><td>1</td><td>[ISI: mata bayar]</td><td>[ISI: uraian]</td><td>[ISI: harga terkoreksi]</td><td>[ISI: harga negosiasi]</td><td>[ISI: dasar kewajaran]</td></tr>' +
        '<tr><td></td><td></td><td><strong>Total</strong></td><td>[ISI: total terkoreksi]</td><td>[ISI: total negosiasi]</td><td></td></tr></tbody></table>' +
        '<p>Harga hasil negosiasi tersebut disepakati menjadi harga kontrak/SPK dan penyedia menyatakan menerima hasil negosiasi ini.</p>',
      catatan: 'Berita acara ini menjadi dasar penerbitan kontrak/SPK; harga yang mengikat adalah harga hasil negosiasi yang tercatat di atas.',
    }),
  },
};

/** Template bawaan BARU (di luar 6 lama yang dirender via i18n di DocCreator). */
export const EXTRA_BUILTIN_TEMPLATES: Array<{ id: string; name: string; desc: string }> = [
  { id: 'bast', name: 'Berita Acara Serah Terima', desc: 'Serah terima hasil pekerjaan dari kontraktor ke pemilik, berbasis kontrak/SPK.' },
  { id: 'opname', name: 'Berita Acara Opname', desc: 'Pengukuran volume terpasang per periode dengan tabel perbandingan kontrak.' },
  { id: 'laporan-mingguan', name: 'Laporan Mingguan', desc: 'Progres mingguan: rencana vs realisasi, kendala, dan rencana minggu depan.' },
  { id: 'laporan-k3', name: 'Laporan K3', desc: 'Laporan keselamatan kerja: inspeksi, temuan, dan tindak lanjut.' },
  { id: 'surat-penawaran', name: 'Surat Penawaran', desc: 'Penawaran pekerjaan/jasa — harga hanya dari angka yang Anda berikan.' },
  { id: 'surat-undangan', name: 'Surat Undangan', desc: 'Undangan rapat/pertemuan resmi dengan agenda dan waktu yang jelas.' },
  { id: 'bapp', name: 'Berita Acara Pembayaran Prestasi (BAPP)', desc: 'Perhitungan tagihan termin: bruto, potongan uang muka, retensi, denda, dan bersih.' },
  { id: 'spk', name: 'Surat Perintah Kerja (SPK)', desc: 'Perintah kerja bernilai terbatas dengan lembar muka, BoQ ringkas, dan Syarat Umum.' },
  { id: 'kontrak', name: 'Surat Perjanjian / Kontrak', desc: 'Perjanjian kerja konstruksi dengan komparisi, hierarki dokumen, dan klausul UU 2/2017.' },
  { id: 'permohonan-pembayaran', name: 'Surat Permohonan Pembayaran', desc: 'Permohonan pembayaran termin dengan rincian dan instruksi rekening badan usaha.' },
  { id: 'invoice-termin', name: 'Invoice Termin', desc: 'Tagihan termin N dari M dengan akumulasi, sisa, DPP nilai lain, PPN, dan PPh final.' },
  { id: 'kuitansi', name: 'Kuitansi', desc: 'Bukti terima pembayaran; meterai wajib bila jumlah melebihi Rp5.000.000.' },
  { id: 'mc-0', name: 'MC-0 (Mutual Check Awal)', desc: 'Pemeriksaan bersama awal 0% dan rekap volume kontrak vs ukur ulang.' },
  { id: 'mc-100', name: 'MC-100 (Mutual Check Akhir)', desc: 'Pemeriksaan bersama akhir 100% menjelang PHO dengan rekap volume riil.' },
  { id: 'surat-kuasa', name: 'Surat Kuasa', desc: 'Kuasa khusus dengan rincian, batas kewenangan, masa berlaku, dan NIK.' },
  { id: 'surat-tugas', name: 'Surat Tugas', desc: 'Penugasan personel dengan jangka waktu dan batas kewenangan tanda tangan.' },
  { id: 'surat-keterangan', name: 'Surat Keterangan', desc: 'Keterangan faktual, termasuk keterangan pengalaman perusahaan bertabel proyek.' },
  { id: 'addendum', name: 'Addendum Kontrak', desc: 'Perubahan kontrak: ruang lingkup Pasal 54, rekap nilai, dan uji ambang 10%.' },
  { id: 'spmk', name: 'Surat Perintah Mulai Kerja (SPMK)', desc: 'Perintah mulai kerja dengan tanggal mulai tegas dan kewajiban awal penyedia.' },
  { id: 'permohonan-pho', name: 'Surat Permohonan PHO', desc: 'Permohonan tertulis penyedia untuk serah terima pertama setelah pekerjaan 100%.' },
  { id: 'pemberitahuan-kahar', name: 'Pemberitahuan Keadaan Kahar', desc: 'Pemberitahuan kahar paling lambat 14 hari kalender beserta bukti dan mitigasi.' },
  { id: 'perpanjangan-waktu', name: 'Permohonan Perpanjangan Waktu', desc: 'Perpanjangan masa pelaksanaan berdasarkan 3 dasar sah dan bukti jalur kritis.' },
  { id: 'surat-peringatan', name: 'Surat Peringatan (SP1–SP3)', desc: 'Peringatan kontrak kritis berbasis deviasi dan jenjang Show Cause Meeting.' },
  { id: 'ba-musyawarah', name: 'Berita Acara Musyawarah', desc: 'Musyawarah penyelesaian perselisihan tahap pertama Pasal 88 UU 2/2017.' },
  { id: 'somasi', name: 'Surat Somasi', desc: 'Teguran wanprestasi dengan 6 unsur Pasal 1238/1243 KUHPerdata.' },
  { id: 'instruksi-kerja', name: 'Instruksi Kerja Tertulis', desc: 'Instruksi lapangan tertulis dengan dasar, tenggat, dan tanda terima.' },
  { id: 'pakta-integritas', name: 'Pakta Integritas', desc: 'Ikrar anti-KKN mengikuti isi baku pengadaan LKPP.' },
  { id: 'pernyataan-kesanggupan', name: 'Surat Pernyataan Kesanggupan', desc: 'Pernyataan sanggup melaksanakan pekerjaan sesuai spesifikasi dan waktu.' },
  { id: 'ba-klarifikasi', name: 'BA Klarifikasi & Negosiasi Harga', desc: 'Klarifikasi teknis dan negosiasi harga dari harga terkoreksi ke harga negosiasi.' },
];

/* ------------------------------------------------------------------ */
/* Kategori katalog template (polish §2) — pengelompokan UI saja;      */
/* metadata/field/scaffold template TIDAK berubah.                     */
/* ------------------------------------------------------------------ */

export type TemplateCategory =
  | 'surat-administrasi'
  | 'berita-acara'
  | 'laporan'
  | 'qc-k3'
  | 'rapat'
  | 'penawaran-tender'
  | 'pembayaran';

export const TEMPLATE_CATEGORIES: Array<{ id: TemplateCategory; label: string }> = [
  { id: 'surat-administrasi', label: 'Surat dan Administrasi' },
  { id: 'berita-acara', label: 'Berita Acara dan Serah Terima' },
  { id: 'laporan', label: 'Laporan Pelaksanaan' },
  { id: 'qc-k3', label: 'QC, Inspeksi, dan K3' },
  { id: 'rapat', label: 'Rapat dan Koordinasi' },
  { id: 'penawaran-tender', label: 'Penawaran dan Tender' },
  { id: 'pembayaran', label: 'Pembayaran dan Termin' },
];

/**
 * Kategori per id template yang dikenal UI (seluruh TEMPLATE_META +
 * template ekstra + 'bebas'). Id di luar peta ini tidak dikategorikan —
 * pemanggil memutuskan tampilannya (mis. grup "Lainnya"), tidak ditebak.
 */
export const TEMPLATE_CATEGORY_BY_ID: Record<string, TemplateCategory> = {
  'berita-acara': 'berita-acara',
  bast: 'berita-acara',
  opname: 'berita-acara',
  'mc-0': 'berita-acara',
  'mc-100': 'berita-acara',
  'ba-musyawarah': 'berita-acara',
  'ba-klarifikasi': 'berita-acara',
  surat: 'surat-administrasi',
  'surat-undangan': 'surat-administrasi',
  bebas: 'surat-administrasi',
  'surat-kuasa': 'surat-administrasi',
  'surat-tugas': 'surat-administrasi',
  'surat-keterangan': 'surat-administrasi',
  'permohonan-pho': 'surat-administrasi',
  'pemberitahuan-kahar': 'surat-administrasi',
  'perpanjangan-waktu': 'surat-administrasi',
  'surat-peringatan': 'surat-administrasi',
  somasi: 'surat-administrasi',
  'instruksi-kerja': 'surat-administrasi',
  'laporan-harian': 'laporan',
  'laporan-mingguan': 'laporan',
  'checklist-qc': 'qc-k3',
  'laporan-k3': 'qc-k3',
  notulen: 'rapat',
  'surat-penawaran': 'penawaran-tender',
  'pakta-integritas': 'penawaran-tender',
  'pernyataan-kesanggupan': 'penawaran-tender',
  // RISET-2 §6: SPK & kontrak berkelompok dengan Penawaran dan Tender;
  // SPMK & addendum berkelompok Administrasi.
  spk: 'penawaran-tender',
  kontrak: 'penawaran-tender',
  addendum: 'surat-administrasi',
  spmk: 'surat-administrasi',
  bapp: 'pembayaran',
  'permohonan-pembayaran': 'pembayaran',
  'invoice-termin': 'pembayaran',
  kuitansi: 'pembayaran',
};

/* ------------------------------------------------------------------ */
/* Field values → blok deterministik                                   */
/* ------------------------------------------------------------------ */

export function missingRequiredFields(meta: DocTemplateMeta | undefined, values: Record<string, string>): string[] {
  if (!meta) return [];
  // Field yang masih bertanda subtypeIds bersifat kondisional — hanya
  // berlaku setelah template diresolusi ke subjenisnya (resolveTemplate).
  return meta.fields
    .filter((f) => f.required && !f.subtypeIds && !(values[f.key] || '').trim())
    .map((f) => f.label);
}

/** Tanggal ISO (YYYY-MM-DD) dari input date → "1 Desember 2026" (id-ID). */
function formatFieldDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return iso;
  try {
    return dt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return iso;
  }
}

/** Blok data pengguna untuk prompt — AI wajib memakai nilai ini persis. */
export function buildFieldBlock(meta: DocTemplateMeta | undefined, values: Record<string, string>): string {
  if (!meta) return '';
  const lines = meta.fields
    .filter((f) => (values[f.key] || '').trim())
    // Field tanggal diformat Indonesia: blok ini memerintahkan AI memakai
    // nilai "persis", jadi nilai mentah ISO (2026-12-01) tidak boleh bocor
    // ke dokumen resmi (audit W2).
    .map((f) => `- ${f.label}: ${f.type === 'date' ? formatFieldDate(values[f.key]) : values[f.key].trim()}`);
  const parts: string[] = [];
  if (lines.length) {
    parts.push(`DATA DOKUMEN (diisi pengguna — gunakan persis, jangan diubah/dikarang):\n${lines.join('\n')}`);
  }
  if (meta.scaffold) parts.push(`KERANGKA STRUKTUR: ${meta.scaffold}`);
  if (meta.aiGuidance) parts.push(`PANDUAN KEJUJURAN ISI: ${meta.aiGuidance}`);
  return parts.join('\n');
}

/* ------------------------------------------------------------------ */
/* Contoh → draf: data pengguna TIDAK boleh dibuang (B2)               */
/* ------------------------------------------------------------------ */

function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Terbilang hari (cermin kecil formatOfferValidity di document-engine). */
function terbilangHari(days: number): string {
  const units = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  const conv = (n: number): string => {
    n = Math.floor(n);
    if (n === 0) return '';
    if (n < 12) return units[n];
    if (n < 20) return (conv(n - 10) + ' belas').trim();
    if (n < 100) return (conv(Math.floor(n / 10)) + ' puluh ' + conv(n % 10)).trim();
    if (n < 200) return ('seratus ' + conv(n - 100)).trim();
    if (n < 1000) return (conv(Math.floor(n / 100)) + ' ratus ' + conv(n % 100)).trim();
    return String(n);
  };
  return conv(days) || 'nol';
}

export interface SampleMergeContext {
  projectName?: string;
  companyName?: string;
  /** Total RAB proyek terformat (mis. "Rp1.089.879.733") + label basisnya. */
  rabTotalFormatted?: string;
  rabBasisLabel?: string;
  /**
   * Terbilang mesin dari total kanonis yang SAMA dengan rabTotalFormatted
   * (field konteks terbilangTotalRab). Tanpa ini placeholder
   * [ISI: terbilang] bertahan apa adanya — tidak pernah dikarang.
   */
  rabTerbilang?: string;
  /** Instruksi bebas pengguna (textarea form) — A3: tidak boleh dibuang. */
  instruction?: string;
}

/**
 * Parse teks nilai uang isian pengguna menjadi angka utuh. Hanya bentuk
 * angka utuh yang diterima (berpemisah ribuan titik atau ≥4 digit
 * berurutan, mis. "Rp 250.000.000"); bentuk ringkas seperti "250 juta"
 * ditolak (null) agar terbilang tidak pernah ditebak.
 */
function parseAmountText(text: string): number | null {
  const m = /(\d{1,3}(?:\.\d{3})+|\d{4,})/.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export interface SampleMergeResult {
  html: string;
  /** Label field yang datanya benar-benar masuk ke dokumen. */
  appliedLabels: string[];
  /** Label field wajib yang masih memakai data contoh (belum diisi pengguna). */
  exampleLabels: string[];
}

/**
 * Gabungkan isian pengguna ke contoh dokumen (jalur template/tanpa AI).
 * Aturan B2: data yang diisi pengguna SELALU terbawa ke dokumen; data
 * contoh (dummy) hanya mengisi field yang benar-benar kosong dan tetap
 * dilabeli contoh lewat banner. Field terisi yang tidak punya jangkar
 * pengganti di contoh dimasukkan sebagai blok "Data dari isian Anda"
 * sesudah banner — tidak pernah dibuang diam-diam.
 */
export function applyUserDataToSampleHtml(
  sampleHtml: string,
  meta: DocTemplateMeta | undefined,
  fieldValues: Record<string, string>,
  context: SampleMergeContext = {},
): SampleMergeResult {
  let html = sampleHtml || '';
  const applied = new Set<string>();
  const labelOf = (key: string): string =>
    meta?.fields.find((f) => f.key === key)?.label ?? key;
  const val = (key: string): string => (fieldValues[key] || '').trim();

  const replace = (key: string, pattern: RegExp, replacement: string): void => {
    if (!pattern.test(html)) return;
    html = html.replace(pattern, replacement);
    applied.add(key);
  };

  // --- field pengguna ---
  if (val('nomorDokumen')) {
    replace('nomorDokumen', /Nomor: [^<\n]+/, `Nomor: ${escapeHtmlText(val('nomorDokumen'))}`);
  }
  if (val('tanggalDokumen')) {
    const formatted = formatFieldDate(val('tanggalDokumen'));
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val('tanggalDokumen'));
    const dmy = m ? `${m[3]}-${m[2]}-${m[1]}` : '';
    replace('tanggalDokumen', /tanggal dua puluh dua Oktober tahun dua ribu dua puluh enam \(22-10-2026\)/, `tanggal ${escapeHtmlText(formatted)}${dmy ? ` (${dmy})` : ''}`);
    replace('tanggalDokumen', /22 Oktober 2026/g, escapeHtmlText(formatted));
    replace('tanggalDokumen', /\(22-10-2026\)/g, dmy ? `(${dmy})` : escapeHtmlText(formatted));
  }
  if (val('pihakPertama')) {
    replace('pihakPertama', /(<strong>PIHAK PERTAMA<\/strong> — )[^<]+/, `$1${escapeHtmlText(val('pihakPertama'))}`);
  }
  if (val('pihakKedua')) {
    replace('pihakKedua', /(<strong>PIHAK KEDUA<\/strong> — )[^<]+/, `$1${escapeHtmlText(val('pihakKedua'))}`);
  }
  if (val('tujuanSurat')) {
    replace('tujuanSurat', /(Yth\.<br><strong>)[^<]+(<\/strong>)/, `$1${escapeHtmlText(val('tujuanSurat'))}$2`);
  }
  if (val('perihal')) {
    replace('perihal', /Perihal: [^<\n]+/, `Perihal: ${escapeHtmlText(val('perihal'))}`);
  }
  if (val('lokasi')) {
    replace('lokasi', /bertempat di lokasi Proyek Pembangunan Rumah Tinggal 2 Lantai \(contoh\)/, `bertempat di ${escapeHtmlText(val('lokasi'))}`);
    replace('lokasi', /\[ISI: lokasi pekerjaan\]/g, escapeHtmlText(val('lokasi')));
  }
  if (val('nomorKontrak')) {
    replace('nomorKontrak', /045\/SPK\/CONTOH\/X\/2026( \(dummy\))?/g, escapeHtmlText(val('nomorKontrak')));
  }
  if (val('waktu')) {
    // A3: jam pelaksanaan masuk ke kalimat pembuka berita acara.
    replace('waktu', /Pada hari ini,/, `Pada hari ini, pukul ${escapeHtmlText(val('waktu'))},`);
  }
  if (val('dasarPelaksanaan')) {
    // A3: dasar pelaksanaan pengguna menjadi butir pertama daftar Dasar.
    replace(
      'dasarPelaksanaan',
      /(<p><strong>Dasar:<\/strong><\/p><ul>)/,
      `$1<li>${escapeHtmlText(val('dasarPelaksanaan'))}</li>`,
    );
  }
  if (val('ruangLingkup')) {
    replace('ruangLingkup', /\[ISI: ruang lingkup yang ditawarkan\]/, escapeHtmlText(val('ruangLingkup')));
  }
  if (val('nilaiPenawaran')) {
    replace('nilaiPenawaran', /\[ISI: nilai penawaran\]/, escapeHtmlText(val('nilaiPenawaran')));
  }
  if (val('masaBerlaku')) {
    const days = Math.round(parseFloat(val('masaBerlaku').replace(/[^0-9.-]/g, '')));
    if (Number.isFinite(days) && days > 0) {
      replace('masaBerlaku', /\[ISI: masa berlaku penawaran\]/, `${days} (${terbilangHari(days)}) hari kalender`);
    }
  }

  // --- konteks proyek/perusahaan terverifikasi ---
  if ((context.projectName || '').trim()) {
    const p = escapeHtmlText(context.projectName!.trim());
    replace('__projectName', /Proyek Pembangunan Rumah Tinggal 2 Lantai \(contoh\)/g, p);
    replace('__projectName', /Pembangunan Rumah Tinggal 2 Lantai \(contoh\)/g, p);
  }
  if ((context.companyName || '').trim()) {
    replace('__companyName', /PT Contoh Konstruksi/g, escapeHtmlText(context.companyName!.trim()));
  }
  if ((context.rabTotalFormatted || '').trim() && !applied.has('nilaiPenawaran')) {
    const basis = (context.rabBasisLabel || 'Grand Total').trim();
    replace('__rabTotal', /\[ISI: nilai penawaran\]/, `${escapeHtmlText(context.rabTotalFormatted!.trim())} (${escapeHtmlText(basis)})`);
  }

  // --- terbilang mesin berpasangan dengan angka yang terisi ---
  // Cacat verifikasi Push #27: angka kanonis terisi tetapi
  // [ISI: terbilang] bertahan. Angka dan huruf wajib berasal dari
  // angka yang sama (RISET-2 §2): total kanonis → terbilang konteks
  // terverifikasi; nilai isian pengguna → terbilang mesin dari angka
  // isian itu sendiri. Bila pasangan angkanya tidak tersedia,
  // placeholder bertahan apa adanya.
  if (applied.has('__rabTotal') && (context.rabTerbilang || '').trim()) {
    replace('__rabTerbilang', /\[ISI: terbilang\]/g, escapeHtmlText(context.rabTerbilang!.trim()));
  } else if (applied.has('nilaiPenawaran')) {
    const parsed = parseAmountText(val('nilaiPenawaran'));
    if (parsed != null) {
      replace('__nilaiTerbilang', /\[ISI: terbilang\]/g, escapeHtmlText(terbilangIndo(parsed).toLowerCase()));
    }
  }

  // --- instruksi bebas pengguna (A3): masuk sebagai paragraf berlabel ---
  const instruction = (context.instruction || '').trim();
  if (instruction) {
    const block = `<p><strong>Uraian dari pengguna:</strong> ${escapeHtmlText(instruction)}</p>`;
    html = html.includes(CONTOH_BANNER_HTML)
      ? html.replace(CONTOH_BANNER_HTML, CONTOH_BANNER_HTML + block)
      : block + html;
    applied.add('__instruction');
  }

  // --- field terisi tanpa jangkar: masuk sebagai blok data pengguna ---
  const filledKeys = Object.keys(fieldValues).filter((k) => val(k));
  const unapplied = filledKeys.filter((k) => !applied.has(k));
  const appliedLabels = filledKeys.filter((k) => applied.has(k)).map(labelOf);
  if (applied.has('__instruction')) appliedLabels.push('Instruksi');
  if (unapplied.length > 0) {
    const items = unapplied
      .map((k) => `<li><strong>${escapeHtmlText(labelOf(k))}:</strong> ${escapeHtmlText(val(k))}</li>`)
      .join('');
    const block = `<p><strong>Data dari isian Anda</strong> (masukkan ke bagian terkait sebelum dokumen dipakai resmi):</p><ul>${items}</ul>`;
    html = html.includes(CONTOH_BANNER_HTML)
      ? html.replace(CONTOH_BANNER_HTML, CONTOH_BANNER_HTML + block)
      : block + html;
    for (const k of unapplied) appliedLabels.push(labelOf(k));
  }

  // --- banner: nyatakan mana data pengguna, mana yang masih contoh ---
  const exampleLabels = (meta?.fields ?? [])
    .filter((f) => f.required && !val(f.key))
    .map((f) => f.label);
  if (appliedLabels.length > 0 && html.includes(CONTOH_BANNER_HTML)) {
    const banner =
      `<p><strong>DRAF DARI TEMPLATE</strong> — data yang Anda isi sudah dimasukkan ke dokumen ini (${appliedLabels.map(escapeHtmlText).join('; ')}). ` +
      'Bagian lain yang masih memuat nama, nomor, tanggal, atau nilai dummy adalah <strong>CONTOH</strong> struktur — ganti dengan data sebenarnya sebelum dokumen dipakai secara resmi.</p>';
    html = html.replace(CONTOH_BANNER_HTML, banner);
  }

  return { html, appliedLabels, exampleLabels };
}

/* ------------------------------------------------------------------ */
/* Template pengguna (lokal)                                           */
/* ------------------------------------------------------------------ */

export interface UserTemplate {
  id: string;
  name: string;
  desc: string;
  baseTemplateId: string;
  scaffold: string;
  /** Contoh isi (HTML) — bila ada, dokumen dimulai dari contoh ini tanpa AI. */
  sampleHtml?: string;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

const LS_UT_KEY = 'ezrab_docai_templates_v1';
const mem = new Map<string, string>();
function lsGet(k: string): string | null {
  try { if (typeof localStorage !== 'undefined') return localStorage.getItem(k); } catch { /* abaikan */ }
  return mem.get(k) ?? null;
}
function lsSet(k: string, v: string): void {
  try { if (typeof localStorage !== 'undefined') { localStorage.setItem(k, v); return; } } catch { /* abaikan */ }
  mem.set(k, v);
}

export function listUserTemplates(includeArchived = true): UserTemplate[] {
  try {
    const raw = lsGet(LS_UT_KEY);
    const arr = raw ? (JSON.parse(raw) as UserTemplate[]) : [];
    return (Array.isArray(arr) ? arr : []).filter((x) => includeArchived || !x.archived);
  } catch {
    return [];
  }
}

function persistUserTemplates(all: UserTemplate[]): void {
  lsSet(LS_UT_KEY, JSON.stringify(all));
}

export function saveUserTemplate(t: UserTemplate): UserTemplate[] {
  const all = listUserTemplates();
  const saved = { ...t, updatedAt: Date.now() };
  const i = all.findIndex((x) => x.id === saved.id);
  if (i >= 0) all[i] = saved;
  else all.push(saved);
  persistUserTemplates(all);
  return all;
}

export function deleteUserTemplate(id: string): UserTemplate[] {
  const all = listUserTemplates().filter((x) => x.id !== id);
  persistUserTemplates(all);
  return all;
}

export function newUserTemplate(partial: Partial<UserTemplate>): UserTemplate {
  return {
    id: `ut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    desc: '',
    baseTemplateId: 'bebas',
    scaffold: '',
    archived: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...partial,
  };
}
