/**
 * ============================================================================
 *  KONFIGURASI AKUN ROLE DEMO — EZRAB
 * ============================================================================
 * Alur "Masuk per Role": pengguna memilih salah satu role di bawah, lalu
 * memverifikasi identitasnya dengan PIN 6-digit khusus role tersebut.
 * Verifikasi PIN BENAR-BENAR dicek terhadap config ini (bukan pajangan).
 *
 * ----------------------------------------------------------------------------
 *  PIN DEMO (didokumentasikan untuk keperluan demo & pengujian):
 * ----------------------------------------------------------------------------
 *   Role            Nama Tampilan           PIN Demo
 *   --------------  ----------------------  --------
 *   qs              Quantity Surveyor       111111
 *   estimator       Estimator               222222
 *   kontraktor      Kontraktor              333333
 *   konsultan       Konsultan Perencana     444444
 *   team            Project Team            555555
 *   direksi         Direksi                 666666
 * ----------------------------------------------------------------------------
 * MODEL ROLE (keputusan owner 2026-12-08):
 *   Estimator adalah satu-satunya editor RAB resmi. Role internal lain
 *   bekerja di lapisan kasaran/usulan: perubahan mereka menjadi usulan
 *   berstatus menunggu dan tidak menggerakkan angka resmi. Update harga
 *   hanya berlaku sesudah persetujuan Estimator. Setiap perubahan yang
 *   disetujui menyimpan versi sebelum → sesudah (riwayat). Direksi
 *   melihat versi resmi + riwayat dan memberi persetujuan akhir. Klien
 *   BUKAN role PIN demo — jalurnya terpisah lewat undangan proyek
 *   (lihat strip klien di RoleLoginPanel).
 *   'edit-estimate' dipertahankan sebagai izin lapisan DRAF (termasuk
 *   revisi draf Chat AI yang dikonfirmasi eksplisit, kebijakan owner
 *   2026-12-02); izin RAB RESMI adalah capability terpisah
 *   'edit-official' (hanya Estimator).
 * ----------------------------------------------------------------------------
 * CATATAN KEAMANAN: PIN di atas adalah kredensial DEMO yang disengaja publik
 * agar alur login per role bisa dicoba siapa pun. JANGAN gunakan mekanisme ini
 * untuk data produksi yang sensitif — gunakan autentikasi server (Supabase)
 * yang sudah tersedia di AuthModal untuk akun nyata.
 * ----------------------------------------------------------------------------
 *  BATASAN DEMO (R1, hardening 2026-10-28 — default-deny):
 * ----------------------------------------------------------------------------
 *  Role demo HANYA tampilan/demo. RoleId yang tersimpan di browser BUKAN
 *  identitas terverifikasi dan BUKAN otorisasi server: siapa pun bisa
 *  menulis nilai apa pun ke localStorage, jadi sesi role yang dipulihkan
 *  dari penyimpanan tidak membuktikan apa pun. JANGAN PERNAH mengirim
 *  role demo ke endpoint server sebagai bukti hak akses, dan JANGAN
 *  PERNAH mempercayainya di sisi server. Kemampuan sensitif (manage-users,
 *  manage-security, verify-prices) hanya aktif bila PIN dimasukkan di tab
 *  ini (lihat SENSITIVE_CAPABILITIES + resolveCapability di bawah);
 *  sesi yang hanya dipulihkan dari localStorage tidak mendapatkannya.
 * ============================================================================
 */

export type RoleId = 'qs' | 'estimator' | 'kontraktor' | 'konsultan' | 'team' | 'direksi';

/** Kemampuan (capability) yang bisa dimiliki sebuah role. */
export type RoleCapability =
  | 'view-dashboard' // melihat dashboard & daftar proyek
  | 'edit-estimate' // lapisan draf: membuat/mengubah draf RAB, QTO, volume (bukan RAB resmi)
  | 'edit-official' // editor RAB resmi: ubah volume/item/harga satuan resmi (hanya Estimator; sensitif)
  | 'propose-changes' // mengusulkan perubahan volume/item/harga (menjadi usulan menunggu persetujuan Estimator)
  | 'approve-proposals' // menyetujui/menolak usulan perubahan & update harga (hanya Estimator; sensitif)
  | 'approve-final' // persetujuan akhir RAB & termin (hanya Direksi; sensitif)
  | 'view-history' // melihat riwayat perubahan sebelum → sesudah
  | 'export-doc' // ekspor Excel/PDF/laporan
  | 'manage-users' // mengelola tim & anggota (sensitif)
  | 'manage-security' // pengaturan keamanan akun (sensitif)
  | 'verify-prices' // verifikasi referensi harga pasar (setujui/tolak)
  | 'manage-blog'; // mengelola CMS blog (draft→publish; TIDAK diberikan ke role demo manapun secara default)

export interface RoleAccount {
  id: RoleId;
  /** Nama tampilan role (Indonesia — dilokalkan di UI via key `role.<id>` bila perlu). */
  name: string;
  /** Jabatan / spesialisasi. */
  title: string;
  /** Deskripsi singkat tugas role. */
  description: string;
  /** PIN demo 6-digit — diverifikasi sungguhan saat login. */
  pin: string;
  /** Daftar kemampuan role ini. */
  capabilities: RoleCapability[];
  /** Baris kemampuan nyata di kartu panel role (model owner 2026-12-08). */
  capabilityLine: string;
  /** Menu fokus yang dibuka sesudah login demo (id menu WorkspaceView). */
  focusMenu: string;
  /** Label fokus kerja role (ditandai di UI sesudah masuk). */
  focusLabel: string;
}

export const ROLE_ACCOUNTS: RoleAccount[] = [
  {
    id: 'qs',
    name: 'Quantity Surveyor',
    title: 'Presisi Volume & BoQ',
    description: 'Ekstraksi kuantitas dari gambar kerja dan penyusunan BoQ terstruktur.',
    pin: '111111',
    capabilities: ['view-dashboard', 'edit-estimate', 'propose-changes', 'view-history', 'export-doc'],
    capabilityLine: 'Bisa: usulan volume & BoQ — resmi sesudah disetujui Estimator',
    focusMenu: 'qto-rekap',
    focusLabel: 'Fokus QS: QTO & BoQ',
  },
  {
    id: 'estimator',
    name: 'Estimator',
    title: 'Analisa AHSP Cepat',
    description: 'Penyesuaian koefisien bahan, upah lokal, dan simulasi harga penawaran.',
    pin: '222222',
    capabilities: [
      'view-dashboard', 'edit-estimate', 'edit-official', 'propose-changes',
      'approve-proposals', 'view-history', 'export-doc', 'verify-prices',
    ],
    capabilityLine: 'Editor resmi RAB & harga — menyetujui usulan role lain',
    focusMenu: 'rab-spreadsheet',
    focusLabel: 'Fokus Estimator: RAB & AHSP',
  },
  {
    id: 'kontraktor',
    name: 'Kontraktor',
    title: 'Pengendalian Biaya',
    description: 'Pengawasan anggaran pelaksanaan, cash flow, dan monitoring kurva S.',
    pin: '333333',
    capabilities: ['view-dashboard', 'propose-changes', 'view-history', 'export-doc'],
    capabilityLine: 'Bisa: usulan opname & realisasi — resmi sesudah disetujui Estimator',
    focusMenu: 'rab-kurva-s',
    focusLabel: 'Fokus Kontraktor: opname & kurva S',
  },
  {
    id: 'konsultan',
    name: 'Konsultan Perencana',
    title: 'Owner Estimate (OE)',
    description: 'Penyusunan Engineer Estimate dan HPS yang transparan dan siap audit.',
    pin: '444444',
    capabilities: ['view-dashboard', 'edit-estimate', 'propose-changes', 'view-history', 'export-doc'],
    capabilityLine: 'Bisa: usulan EE & HPS — resmi sesudah disetujui Estimator',
    focusMenu: 'rab-rekapitulasi',
    focusLabel: 'Fokus Konsultan: EE & HPS',
  },
  {
    id: 'team',
    name: 'Project Team',
    title: 'Kolaborasi Terpadu',
    description: 'Sinkronisasi engineering lapangan, pengadaan material, dan keuangan.',
    pin: '555555',
    capabilities: [
      'view-dashboard', 'edit-estimate', 'propose-changes', 'view-history',
      'export-doc', 'manage-users', 'manage-security',
    ],
    capabilityLine: 'Bisa: usulan tugas & dokumen — resmi sesudah disetujui Estimator',
    focusMenu: 'manajemen-proyek',
    focusLabel: 'Fokus Project Team: tugas & dokumen',
  },
  {
    id: 'direksi',
    name: 'Direksi',
    title: 'Persetujuan & Pengawasan',
    description: 'Setujui RAB dan termin, pantau progres dan deviasi biaya semua proyek.',
    pin: '666666',
    capabilities: ['view-dashboard', 'approve-final', 'view-history', 'export-doc'],
    capabilityLine: 'Persetujuan akhir & riwayat perubahan — tanpa edit RAB',
    focusMenu: 'rab-spreadsheet',
    focusLabel: 'Fokus Direksi: persetujuan & riwayat',
  },
];

export const getRoleAccount = (roleId: string): RoleAccount | undefined =>
  ROLE_ACCOUNTS.find((r) => r.id === roleId);

/**
 * Verifikasi PIN sebuah role. Input di-trim dulu (spasi tempel tak sengaja
 * tidak menggagalkan), lalu harus persis 6 digit dan dibandingkan secara
 * constant-time terhadap config — tidak ada jalan pintas tipe data.
 * Mengembalikan true hanya jika cocok persis dengan config.
 */
export function verifyRolePin(roleId: string, pin: string): boolean {
  const account = getRoleAccount(roleId);
  if (!account) return false;
  const input = (pin || '').trim();
  if (!/^\d{6}$/.test(input)) return false;
  const expected = account.pin;
  if (input.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= input.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** True jika role boleh mengakses menu yang jelas-jelas sensitif. */
export function roleHasCapability(roleId: string, capability: RoleCapability): boolean {
  const account = getRoleAccount(roleId);
  if (!account) return false;
  return account.capabilities.includes(capability);
}

/** Semua nama capability yang dikenal. Nama di luar daftar ini selalu ditolak. */
export const ALL_CAPABILITIES: RoleCapability[] = [
  'view-dashboard',
  'edit-estimate',
  'edit-official',
  'propose-changes',
  'approve-proposals',
  'approve-final',
  'view-history',
  'export-doc',
  'manage-users',
  'manage-security',
  'verify-prices',
  'manage-blog',
];

/**
 * Capability sensitif (R1): tidak pernah diberikan hanya karena sebuah
 * roleId tersimpan di browser. Sesi yang dipulihkan dari localStorage
 * (termasuk yang dipalsukan) tidak mendapatkannya; hanya sesi yang
 * PIN-nya dimasukkan di tab ini (pinVerifiedInTab) yang mendapatkannya,
 * dan itu pun hanya bila role tersebut memang memilikinya.
 * Catatan: role demo TIDAK punya jalur otorisasi server sama sekali, jadi
 * "terverifikasi" di sini berarti PIN demo di tab ini — bukan otorisasi
 * server. Jangan pakai daftar ini untuk mengesahkan akses server.
 */
export const SENSITIVE_CAPABILITIES: RoleCapability[] = [
  'manage-users',
  'manage-security',
  'verify-prices',
  // Model role 2026-12-08: edit RAB resmi + persetujuan adalah aksi
  // berakibat angka resmi — hanya sesi PIN di tab ini yang boleh.
  'edit-official',
  'approve-proposals',
  'approve-final',
];

/**
 * Resolver capability murni (R1, default-deny). Dipakai RoleContext dan
 * diuji langsung oleh suite authHardeningR1R2.
 *
 * Aturan, berurutan:
 *  1. Tanpa sesi -> false (semua capability, tanpa kecuali).
 *  2. Nama capability tak dikenal -> false.
 *  3. Role tidak memiliki capability itu -> false.
 *  4. Capability sensitif + PIN tidak dimasukkan di tab ini -> false.
 *  5. Selain itu -> true.
 */
export function resolveCapability(
  session: { roleId: string } | null,
  capability: string,
  pinVerifiedInTab: boolean,
): boolean {
  if (!session) return false;
  if (!(ALL_CAPABILITIES as string[]).includes(capability)) return false;
  const cap = capability as RoleCapability;
  if (!roleHasCapability(session.roleId, cap)) return false;
  if (SENSITIVE_CAPABILITIES.includes(cap) && !pinVerifiedInTab) return false;
  return true;
}
