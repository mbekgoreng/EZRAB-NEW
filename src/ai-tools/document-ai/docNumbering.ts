/**
 * Penomoran dokumen (RISET-2 §5 — pengendalian dokumen ISO 9001 7.5).
 *
 * Skema nomor: [KODE-JENIS]/[KODE-PROYEK]/[URUT 3 digit]/[BULAN ROMAWI]/[TAHUN]
 * mis. BAPP/PRJ-2026-001/007/XII/2026.
 *
 * Fungsi murni tanpa akses storage: penyimpanan nomor urut per proyek per
 * jenis (termasuk nomor batal yang tetap terkonsumsi) adalah tanggung
 * jawab pemanggil/UI.
 */

const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/** Bulan 1–12 → angka Romawi (I–XII). Melempar RangeError di luar 1–12. */
export function romanMonth(month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Bulan harus bilangan bulat 1–12, diterima: ${month}`);
  }
  return ROMAN_MONTHS[month - 1];
}

export interface DocumentNumberInput {
  /** Kode jenis dokumen, mis. 'BAPP', 'SPK', 'BAST'. */
  code: string;
  /** Kode proyek, mis. 'PRJ-2026-001'. */
  projectCode: string;
  /** Nomor urut (per proyek per jenis, reset tahunan). */
  seq: number;
  /** Tanggal dokumen: Date atau string ISO (YYYY-MM-DD). */
  date: Date | string;
}

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6,
  juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12,
};

function parseDateParts(date: Date | string): { month: number; year: number } {
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) throw new RangeError('Tanggal dokumen tidak valid.');
    return { month: date.getMonth() + 1, year: date.getFullYear() };
  }
  const raw = String(date ?? '').trim();
  // Tanggal kosong pada konteks saran nomor (field tanggalDokumen belum
  // terisi) memakai bulan/tahun berjalan — nomor saran tetap terisi dan
  // pengguna dapat mengubahnya; pemanggil yang mewajibkan tanggal tegas
  // memvalidasi field-nya sendiri.
  if (!raw) {
    const now = new Date();
    return { month: now.getMonth() + 1, year: now.getFullYear() };
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) {
    const month = Number(iso[2]);
    if (month < 1 || month > 12) throw new RangeError(`Bulan tidak valid pada tanggal: ${date}`);
    return { month, year: Number(iso[1]) };
  }
  // Tanggal Indonesia: "4 Desember 2026" / "Desember 2026" (field
  // tanggalDokumen DocCreator memakai format tampil Indonesia).
  const idn = /(?:\b\d{1,2}\s+)?(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+(\d{4})\b/i.exec(raw);
  if (idn) {
    return { month: MONTH_NAME_TO_NUMBER[idn[1].toLowerCase()], year: Number(idn[2]) };
  }
  throw new RangeError(`Tanggal harus Date, string ISO YYYY-MM-DD, atau tanggal Indonesia, diterima: ${date}`);
}

/**
 * Format nomor dokumen: [KODE]/[PROYEK]/[URUT 3 digit]/[BULAN ROMAWI]/[TAHUN].
 * Urut di bawah 1000 diisi nol di depan (007); urut 1000+ ditulis apa adanya.
 */
export function formatDocumentNumber(input: DocumentNumberInput): string {
  const code = String(input.code || '').trim().toUpperCase();
  const projectCode = String(input.projectCode || '').trim();
  if (!code) throw new RangeError('Kode jenis dokumen wajib diisi.');
  if (!projectCode) throw new RangeError('Kode proyek wajib diisi.');
  if (!Number.isInteger(input.seq) || input.seq < 1) {
    throw new RangeError(`Nomor urut harus bilangan bulat ≥ 1, diterima: ${input.seq}`);
  }
  const { month, year } = parseDateParts(input.date);
  const seq3 = String(input.seq).padStart(3, '0');
  return `${code}/${projectCode}/${seq3}/${romanMonth(month)}/${year}`;
}

/**
 * Kode jenis per id template (selaras `documentCode` di docTemplates.ts).
 * Kunci subjenis memakai bentuk `${templateId}:${subtypeId}`.
 */
export const DOCUMENT_CODES: Record<string, string> = {
  'berita-acara': 'BA',
  'berita-acara:pho': 'BAST',
  'berita-acara:fho': 'BAST',
  'berita-acara:serah-terima': 'BAST',
  'berita-acara:pemeriksaan': 'BAP',
  'berita-acara:opname': 'BAO',
  'berita-acara:kesepakatan': 'BAR',
  'berita-acara:tambah-kurang': 'BATK',
  bast: 'BAST',
  opname: 'BAO',
  bapp: 'BAPP',
  spk: 'SPK',
  kontrak: 'KTR',
  addendum: 'ADD',
  spmk: 'SPMK',
  'permohonan-pembayaran': 'SPP',
  'invoice-termin': 'INV',
  kuitansi: 'KWT',
  'mc-0': 'MC0',
  'mc-100': 'MC100',
  'surat-kuasa': 'SKU',
  'surat-tugas': 'STG',
  'surat-keterangan': 'SKT',
  'permohonan-pho': 'PPHO',
  'pemberitahuan-kahar': 'PKH',
  'perpanjangan-waktu': 'SPW',
  'surat-peringatan': 'SP',
  'ba-musyawarah': 'BAM',
  'ba-klarifikasi': 'BAK',
  somasi: 'SOM',
  'instruksi-kerja': 'IKL',
  'pakta-integritas': 'PI',
  'pernyataan-kesanggupan': 'PSK',
  surat: 'SRT',
  'surat-penawaran': 'SPH',
  'surat-undangan': 'UND',
  'laporan-harian': 'LH',
  'laporan-mingguan': 'LM',
  'laporan-k3': 'LK3',
  notulen: 'NOT',
  'checklist-qc': 'QC',
  bebas: 'DOK',
};

/** Kode jenis untuk template/subjenis; undefined bila id tidak dikenal. */
export function documentCodeFor(templateId: string, subtypeId?: string): string | undefined {
  if (subtypeId) {
    const sub = DOCUMENT_CODES[`${templateId}:${subtypeId}`];
    if (sub) return sub;
  }
  return DOCUMENT_CODES[templateId];
}

/** Seluruh kode sah untuk template (termasuk subjenisnya). */
export function documentCodesFor(templateId: string): string[] {
  const codes = new Set<string>();
  const base = DOCUMENT_CODES[templateId];
  if (base) codes.add(base);
  for (const [key, code] of Object.entries(DOCUMENT_CODES)) {
    if (key.startsWith(`${templateId}:`)) codes.add(code);
  }
  return [...codes];
}

const KNOWN_CODES = new Set(Object.values(DOCUMENT_CODES));

/** Prefiks kode pada nomor dokumen ("SPH/PRJ-..." → "SPH"); '' bila tak berpola. */
export function documentNumberCode(value: string): string {
  const m = /^([A-Za-z]{2,10})\//.exec((value || '').trim());
  return m ? m[1].toUpperCase() : '';
}

/**
 * Baca nomor dokumen dari baris meta dokumen itu sendiri ("Nomor: X"
 * klasik atau sel tabel "Nomor X"). Hanya nilai berpola nomor dokumen
 * (memuat '/') yang diterima — "Nomor Telepon" dan rujukan sejenis
 * tidak pernah terbaca sebagai nomor dokumen.
 */
export function parseDocumentNumberFromText(text: string): string | undefined {
  const plain = String(text || '');
  const withColon = /\bNomor\s*[:.]\s*([A-Za-z0-9][A-Za-z0-9/.-]*\/[A-Za-z0-9/.-]*)/.exec(plain);
  if (withColon) return withColon[1].replace(/[.,;:]$/, '');
  const tableForm = /\bNomor\s+([A-Z]{2,10}\/[A-Za-z0-9/.-]+)/.exec(plain);
  if (tableForm) return tableForm[1].replace(/[.,;:]$/, '');
  return undefined;
}

/**
 * Nomor untuk footer ekspor (fix28 cacat 3): footer wajib memakai
 * nomor dokumen ITU SENDIRI. Field nomor yang berkode jenis lain
 * (basi dari template sebelumnya dalam sesi yang sama) tidak boleh
 * menang atas nomor yang tertulis pada dokumen. Nomor kustom pengguna
 * tanpa kode dikenal tetap dihormati.
 */
export function resolveExportDocumentNumber(input: {
  fieldValue?: string;
  documentText?: string;
  templateId: string;
  subtypeId?: string;
}): string | undefined {
  const field = (input.fieldValue || '').trim();
  const own = parseDocumentNumberFromText(input.documentText || '');
  const validCodes = new Set(documentCodesFor(input.templateId));
  const subCode = documentCodeFor(input.templateId, input.subtypeId);
  if (subCode) validCodes.add(subCode);
  if (field) {
    const code = documentNumberCode(field);
    if (!code || validCodes.has(code)) return field;
    // Kode dikenal tetapi milik jenis lain → basi; nomor dokumen sendiri menang.
    if (KNOWN_CODES.has(code)) return own ?? field;
    return field;
  }
  return own;
}
