/**
 * Validator formal dokumen (RISET-2 §2 & §6, parsial-3 §G).
 *
 * Tiga lapis:
 * 1. Tolak keras (errors) — bentuk yang dilarang kaidah penulisan resmi:
 *    kata "Kepada" sebelum "Yth.", penutup "-nya" untuk pembaca, penutup
 *    tanpa predikat, label nomor tanpa titik, singkatan badan usaha
 *    bertitik, kata tak baku berat, tanggal numerik ambigu, frasa
 *    "Bersama ini" tanpa lampiran, konsideran keputusan di surat biasa.
 * 2. Normalisasi otomatis (normalizeFormalText) — kata tak baku → baku
 *    (daftar parsial-3 §A8), singkatan badan usaha tanpa titik,
 *    kapitalisasi nama bulan.
 * 3. Peringatan mutu (warnings) — kalimat terlalu panjang, "mohon"
 *    berlebihan, penawaran tanpa masa berlaku/PPN, komparisi tanpa
 *    dasar kewenangan.
 *
 * Fungsi murni: tanpa akses storage/jaringan.
 *
 * Pelengkapan audit malam 2026-12-04 terhadap parsial-3 §G: cek
 * angka↔terbilang (mesin yang sama dengan konteks, terbilangIndo),
 * label "Nomor:" penuh, format angka Inggris, "Lampiran: -", salam
 * bertitik/H kapital, pleonasme §G1.11–12, pihak tercampur, dan
 * penandaan seluruh kata tak baku sebagai errors; normalisasi kini
 * hanya menyentuh simpul teks HTML dan meregenerasi terbilang dari
 * angka (saran yang tetap disetujui pengguna di UI).
 */
import { terbilangIndo } from '../../export/exportDesignSystem';

export interface FormalValidationResult {
  errors: string[];
  warnings: string[];
}

/** Pasangan kata tak baku → baku (parsial-3 §A8). Kunci huruf kecil. */
export const NONSTANDARD_WORD_MAP: Record<string, string> = {
  materai: 'meterai',
  meterei: 'meterai',
  materei: 'meterai',
  kwitansi: 'kuitansi',
  milyar: 'miliar',
  miliyar: 'miliar',
  miliard: 'miliar',
  triliyun: 'triliun',
  projek: 'proyek',
  pondasi: 'fondasi',
  ijin: 'izin',
  idzin: 'izin',
  analisa: 'analisis',
  metoda: 'metode',
  survai: 'survei',
  praktek: 'praktik',
  resiko: 'risiko',
  obyek: 'objek',
  obyektif: 'objektif',
  kwalitas: 'kualitas',
  kwalifikasi: 'kualifikasi',
  kwantitatif: 'kuantitatif',
  tehnik: 'teknik',
  tehnologi: 'teknologi',
  sistim: 'sistem',
  standard: 'standar',
  standarisasi: 'standardisasi',
  presentase: 'persentase',
  propinsi: 'provinsi',
  nomer: 'nomor',
  jadual: 'jadwal',
  hutang: 'utang',
  nasehat: 'nasihat',
  silahkan: 'silakan',
  sekedar: 'sekadar',
  aktifitas: 'aktivitas',
  produktifitas: 'produktivitas',
  kreatifitas: 'kreativitas',
  komplek: 'kompleks',
  komplit: 'komplet',
  konkrit: 'konkret',
  detil: 'detail',
  ekstrim: 'ekstrem',
  omset: 'omzet',
  netto: 'neto',
  managemen: 'manajemen',
  legalisir: 'legalisasi',
  merubah: 'mengubah',
  mempengaruhi: 'memengaruhi',
  mengkonsumsi: 'mengonsumsi',
  kerjasama: 'kerja sama',
  tatacara: 'tata cara',
  kosakata: 'kosa kata',
  ibukota: 'ibu kota',
  batubara: 'batu bara',
  mataair: 'mata air',
  tandatangan: 'tanda tangan',
  dibawah: 'di bawah',
  diatas: 'di atas',
  kedepan: 'ke depan',
  terimakasih: 'terima kasih',
  pebruari: 'Februari',
  nopember: 'November',
  jaman: 'zaman',
  mesjid: 'masjid',
  retension: 'retensi',
  termyn: 'termin',
  guaransi: 'garansi',
  spesipikasi: 'spesifikasi',
  volum: 'volume',
  suplier: 'pemasok',
  scaffolding: 'perancah',
  setruktur: 'struktur',
  sruktur: 'struktur',
  menganalisa: 'menganalisis',
  survey: 'survei',
  kumplit: 'komplet',
  elit: 'elite',
  photocopy: 'fotokopi',
  photokopi: 'fotokopi',
  faximili: 'faksimile',
  berhutang: 'berutang',
  penasehat: 'penasihat',
  adendum: 'addendum',
  amandemen: 'amendemen',
  progress: 'progres',
  mengijinkan: 'mengizinkan',
  kerjasamanya: 'kerja samanya',
};

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

/** Buang tag HTML dan rapikan entitas dasar agar teks dapat divalidasi. */
export function htmlToPlainText(htmlOrText: string): string {
  return (htmlOrText || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h1|h2|h3|li|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function preserveCase(original: string, replacement: string): string {
  if (!original) return replacement;
  if (original === original.toUpperCase() && original.length > 1) return replacement.toUpperCase();
  if (original[0] === original[0].toUpperCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/** Kata terbilang mesin untuk bilangan bulat (tanpa akhiran "Rupiah"). */
function terbilangWords(n: number): string {
  return terbilangIndo(n).replace(/\s*Rupiah\s*$/i, '').trim().toLowerCase();
}

function normalizeWords(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Normalisasi satu segmen teks (bukan tag/atribut HTML). */
function normalizeSegment(segment: string): string {
  let out = segment;

  // "Kepada Yth." → "Yth." (pleonasme dilarang).
  out = out.replace(/\bKepada(?:[ \t]|&nbsp;)+Yth\.?/gi, 'Yth.');
  out = out.replace(/\bYth,/g, 'Yth.');

  // Frasa penutup terlarang → kanonis (RISET-2 §2).
  out = out.replace(/atas perhatiannya/gi, (m) => preserveCase(m, 'atas perhatian dan kerja sama yang baik'));
  out = out.replace(/demikian harap maklum/gi, (m) => preserveCase(m, 'Demikian surat ini kami sampaikan'));
  out = out.replace(/\bdiucapkan terima kasih\b/gi, (m) => preserveCase(m, 'kami ucapkan terima kasih'));

  // Label nomor penuh "Nomor:" (RISET-2 §2: kata "Nomor" ditulis penuh).
  out = out.replace(/(^|\n)([ \t]*)No\.?[ \t]*:/g, (_m, pre: string, indent: string) => `${pre}${indent}Nomor:`);

  // Singkatan badan usaha tanpa titik (EYD V) + singkatan surat bertitik tiap huruf (§G2).
  out = out.replace(/\bPT\./g, 'PT').replace(/\bCV\./g, 'CV');
  out = out.replace(/\ban\.(?=[ \t]+[A-Z])/g, 'a.n.');
  out = out.replace(/\bup\.(?=[ \t]+[A-Z])/g, 'u.p.');
  out = out.replace(/\bs\/d\b/g, 's.d.');
  out = out.replace(/\bcq\b/g, 'c.q.');

  // Mata uang & persen: Rp tanpa titik/spasi; "5 %" → "5%" (§G2).
  out = out.replace(/\bRp\.(?=[ \t]*\d)/g, 'Rp');
  out = out.replace(/\bRp[ \t]+(?=\d)/g, 'Rp');
  out = out.replace(/(\d)[ \t]+%/g, '$1%');
  out = out.replace(/\b(Rp[\d.]+),-/g, '$1');

  // Alamat & salam.
  out = out.replace(/(^|\n)([ \t]*)Di[ \t]+Tempat\b/g, (_m, pre: string, indent: string) => `${pre}${indent}di Tempat`);
  out = out.replace(/\bDengan hormat\./g, 'Dengan hormat,');
  out = out.replace(/\bDengan Hormat[,.]/g, 'Dengan hormat,');
  out = out.replace(/\bHormat Kami[,.]/g, 'Hormat kami,');

  // Perihal tanpa titik akhir.
  out = out.replace(/(^|\n)([ \t]*Perihal[ \t]*:[^\n]*?)\.[ \t]*(\n|$)/gi, '$1$2$3');

  // Kata tak baku → baku (batas kata, tidak peka huruf, kapital dipertahankan).
  for (const [bad, good] of Object.entries(NONSTANDARD_WORD_MAP)) {
    const re = new RegExp(`\\b${bad}\\b`, 'gi');
    out = out.replace(re, (m) => preserveCase(m, good));
  }
  out = out.replace(/\banda\b/g, 'Anda');

  // Kapitalisasi nama bulan.
  for (const month of MONTH_NAMES) {
    const re = new RegExp(`\\b${month.toLowerCase()}\\b`, 'g');
    out = out.replace(re, month);
  }

  // Terbilang diregenerasi dari angka (§G2) — hanya pola uang sen 00/tanpa sen
  // dan jangka waktu; hasil tetap saran yang disetujui pengguna.
  out = out.replace(/Rp([\d][\d.]*)(?:,(\d{2}))?[ \t]*\(([^)]+)\)/g, (m, digits: string, sen: string | undefined) => {
    if (sen !== undefined && sen !== '00') return m;
    const value = Number(digits.replace(/\./g, ''));
    if (!Number.isFinite(value) || value < 0) return m;
    return `Rp${digits}${sen ? `,${sen}` : ''} (${terbilangWords(value)} rupiah)`;
  });
  out = out.replace(/\b(\d{1,4})[ \t]*\(([^)]+)\)[ \t]*(hari|bulan|tahun)\b/gi, (m, digits: string, _words: string, unit: string) => {
    const value = Number(digits);
    if (!Number.isFinite(value) || value < 0 || value > 9999) return m;
    return `${digits} (${terbilangWords(value)}) ${unit.toLowerCase()}`;
  });

  return out;
}

/**
 * Normalisasi otomatis teks formal: kata tak baku → baku, "PT."/"CV."
 * bertitik → tanpa titik, nama bulan berkapital, dan kata "Kepada"
 * sebelum "Yth." dibuang. Pada HTML hanya simpul teks yang disentuh
 * (tag/atribut utuh); masukan dikembalikan apa adanya bila tidak ada
 * perbaikan yang berlaku.
 */
export function normalizeFormalText(text: string): string {
  const input = text || '';
  if (!input) return input;
  if (!/<[a-z][^>]*>/i.test(input)) {
    const out = normalizeSegment(input);
    return out === input ? input : out;
  }
  const parts = input.split(/(<[^>]*>)/g);
  let changed = false;
  let skipDepth = 0;
  const mapped = parts.map((part) => {
    if (part.startsWith('<')) {
      if (/^<\s*(style|script)\b/i.test(part)) skipDepth += 1;
      if (/^<\s*\/(style|script)\b/i.test(part)) skipDepth = Math.max(0, skipDepth - 1);
      return part;
    }
    if (skipDepth > 0 || !part) return part;
    const next = normalizeSegment(part);
    if (next !== part) changed = true;
    return next;
  });
  return changed ? mapped.join('') : input;
}

/** Validasi formal: tolak keras + peringatan mutu atas teks/HTML dokumen. */
export function validateFormalText(htmlOrText: string): FormalValidationResult {
  const text = htmlToPlainText(htmlOrText);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!text) return { errors, warnings };

  // --- Tolak keras ---
  if (/\bKepada\s+Yth\.?/i.test(text)) {
    errors.push('Alamat tujuan tidak boleh diawali "Kepada Yth." — gunakan "Yth." saja.');
  }
  if (/\bYth,/.test(text)) {
    errors.push('Sapaan "Yth," tanpa titik salah — tulis "Yth." dengan titik.');
  }
  if (/atas perhatiannya/i.test(text)) {
    errors.push('Frasa "atas perhatiannya" salah (akhiran -nya untuk orang ketiga) — gunakan "atas perhatian dan kerja sama yang baik".');
  }
  if (/Demikian harap maklum/i.test(text)) {
    errors.push('Penutup "Demikian harap maklum" tidak lengkap (tanpa predikat) — gunakan penutup kanonis "Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih."');
  }
  if (/\bdiucapkan terima kasih\b/i.test(text)) {
    errors.push('Frasa "diucapkan terima kasih" tanpa subjek — gunakan "kami ucapkan terima kasih".');
  }
  if (/(?:^|\n)[ \t]*No\.?[ \t]*:/.test(text)) {
    errors.push('Label nomor dokumen ditulis penuh "Nomor:" — singkatan "No."/"No:" tidak dipakai (RISET-2 §2).');
  }
  if (/\bPT\./.test(text) || /\bCV\./.test(text)) {
    errors.push('Singkatan badan usaha bertitik ("PT."/"CV.") tidak baku — gunakan "PT"/"CV" tanpa titik (kecuali titik bagian nama terdaftar dalam akta).');
  }
  if (/\bRp\.(?=[ \t]*\d)/.test(text)) {
    errors.push('Lambang mata uang "Rp" ditulis tanpa titik (mis. Rp1.000).');
  }
  if (/\bRp[ \t]+(?=\d)/.test(text)) {
    errors.push('Lambang mata uang "Rp" ditulis tanpa spasi sebelum angka (mis. Rp1.000).');
  }
  if (/(?:^|\n)[ \t]*Di[ \t]+Tempat\b/.test(text)) {
    errors.push('Alamat tujuan ditulis "di Tempat" (kata depan "di" huruf kecil).');
  }
  if (/(?:^|\n)[ \t]*Lampiran[ \t]*:[ \t]*(-|0)[ \t]*(?:\n|$)/i.test(text)) {
    errors.push('Baris "Lampiran: -" tidak ditulis — bila tidak ada lampiran, baris Lampiran dihilangkan.');
  }
  if (/(?:^|\n)[ \t]*Perihal[ \t]*:[^\n]*\.[ \t]*(?:\n|$)/i.test(text)) {
    errors.push('Perihal ditulis tanpa titik di akhir.');
  }
  if (/\bDengan Hormat[,.]/.test(text) || /\bDengan hormat\./.test(text)) {
    errors.push('Salam pembuka ditulis "Dengan hormat," (huruf h kecil, diakhiri koma).');
  }
  if (/\bHormat Kami[,.]/.test(text)) {
    errors.push('Salam penutup ditulis "Hormat kami," (huruf k kecil, diakhiri koma).');
  }
  // Seluruh kata tak baku daftar A8 ditandai (satu temuan per bentuk);
  // normalisasi otomatis memperbaikinya sesudah persetujuan pengguna.
  for (const [bad, good] of Object.entries(NONSTANDARD_WORD_MAP)) {
    const m = new RegExp(`\\b${bad}\\b`, 'i').exec(text);
    if (m) errors.push(`Kata "${m[0]}" tidak baku — gunakan "${preserveCase(m[0], good)}".`);
  }
  if (/\banda\b/.test(text)) {
    errors.push('Kata ganti "anda" selalu ditulis kapital menjadi "Anda".');
  }
  // Pleonasme & frasa amatir (§G1.11–12).
  const pleonasms: Array<[RegExp, string]> = [
    [/\bmaksud daripada\b/i, 'Frasa "maksud daripada" pleonasme — gunakan "maksud" saja.'],
    [/\bagar supaya\b/i, 'Frasa "agar supaya" pleonasme — pilih "agar" atau "supaya".'],
    [/\bmulai sejak\b/i, 'Frasa "mulai sejak" pleonasme — pilih "mulai" atau "sejak".'],
    [/\bpara hadirin sekalian\b/i, 'Frasa "para hadirin sekalian" pleonasme — gunakan "hadirin" atau "para hadirin".'],
    [/\bsebelum dan sesudahnya\b/i, 'Frasa "sebelum dan sesudahnya" tidak baku — nyatakan rentang waktunya secara tegas.'],
    [/\bmohon kiranya berkenan untuk dapat\b/i, 'Tumpukan penanda kesantunan "mohon kiranya berkenan untuk dapat" — gunakan satu penanda ("mohon").'],
    [/\bmenunjuk surat\b/i, 'Frasa "menunjuk surat" tidak baku — gunakan "merujuk surat".'],
    [/\btertanggal\b/i, 'Kata "tertanggal" untuk surat tidak baku — gunakan "tanggal".'],
  ];
  for (const [re, message] of pleonasms) {
    if (re.test(text)) errors.push(message);
  }
  if (/\bPIHAK PERTAMA\b/.test(text) && /\bPIHAK KESATU\b/.test(text)) {
    errors.push('Sebutan pihak tercampur ("PIHAK PERTAMA" dan "PIHAK KESATU") — satu dokumen memakai satu pola (KESATU hanya mode pemerintah formal).');
  }
  // Tanggal numerik ambigu; bentuk akta "(22-10-2026)" sesudah terbilang sah.
  for (const m of text.matchAll(/\b\d{1,2}([/-])\d{1,2}\1\d{2,4}\b/g)) {
    if (m.index !== undefined && text[m.index - 1] === '(') continue;
    errors.push(`Tanggal numerik "${m[0]}" ambigu — tulis tanggal dengan nama bulan, mis. "4 Desember 2026".`);
    break;
  }
  if (/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/.test(text)) {
    errors.push('Format angka Inggris (mis. 1,500,000.00) dilarang — gunakan format Indonesia (mis. 1.500.000,00).');
  }
  if (/\bRp[\d.]+,-/.test(text)) {
    errors.push('Bentuk "Rp…,-" tidak dipakai — tulis nominal lengkap (mis. Rp1.500.000,00).');
  }
  if (/\btahun\s+2\.\d{3}\b/i.test(text)) {
    errors.push('Tahun ditulis tanpa titik ribuan (mis. "tahun 2026", bukan "tahun 2.026").');
  }
  // Angka ↔ terbilang (§G1.6): konflik ditandai, tidak dipilih diam-diam.
  for (const m of text.matchAll(/Rp\.?[ \t]*([\d][\d.]*)(?:,(\d{2}))?[ \t]*\(([^)]+)\)/g)) {
    const sen = m[2];
    if (sen !== undefined && sen !== '00') continue;
    const value = Number(m[1].replace(/\./g, ''));
    if (!Number.isFinite(value) || value < 0) continue;
    const writtenRaw = m[3].trim();
    if (/\b(sejuta|satu puluh|satu belas)\b/i.test(writtenRaw)) {
      errors.push(`Terbilang "(${writtenRaw})" memakai bentuk terlarang ("sejuta"/"satu puluh"/"satu belas") — kaidah se- hanya sepuluh/sebelas/seratus/seribu.`);
      continue;
    }
    const written = normalizeWords(writtenRaw.replace(/\brupiah\b/gi, ''));
    const expected = terbilangWords(value);
    if (written && written !== expected) {
      errors.push(`Angka Rp${m[1]} tidak sama dengan terbilang "(${writtenRaw})" — terbilang mesin: "(${expected} rupiah)". Periksa angka yang benar; validator tidak memilih diam-diam.`);
    } else if (/^[A-Z]/.test(writtenRaw)) {
      warnings.push('Terbilang uang dalam kurung ditulis huruf kecil (mis. "(enam ratus juta rupiah)").');
    }
  }
  for (const m of text.matchAll(/\b(\d{1,4})[ \t]*\(([^)]+)\)[ \t]*(hari|bulan|tahun)\b/gi)) {
    const value = Number(m[1]);
    if (!Number.isFinite(value) || value < 0 || value > 9999) continue;
    const written = normalizeWords(m[2]);
    const expected = terbilangWords(value);
    if (written && written !== expected) {
      errors.push(`Jangka waktu ${m[1]} ${m[3]} tidak sama dengan terbilang "(${m[2].trim()})" — terbilang mesin: "(${expected})".`);
    }
  }
  if (/\bbersama (surat )?ini\b/i.test(text) && !/lampiran/i.test(text)) {
    errors.push('Frasa "Bersama ini" mensyaratkan lampiran/dokumen yang menyertai — tanpa lampiran gunakan "Melalui surat ini".');
  }
  if (/\b(Menimbang|Mengingat)\b/.test(text) && !/\b(MEMUTUSKAN|MENETAPKAN)\b/.test(text)) {
    errors.push('Konsideran Menimbang/Mengingat hanya untuk naskah keputusan (SK) — surat biasa memakai rujukan "Berdasarkan/Sehubungan dengan/Menindaklanjuti".');
  }

  // --- Peringatan mutu ---
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const longSentences = sentences.filter((s) => s.split(/\s+/).filter(Boolean).length > 40);
  if (longSentences.length > 0) {
    warnings.push(`Terdapat ${longSentences.length} kalimat melebihi 40 kata — pecah menjadi kalimat yang lebih ringkas (satu kalimat satu gagasan).`);
  }
  const mohonCount = (text.match(/\bmohon\b/gi) ?? []).length;
  if (mohonCount > 2) {
    warnings.push(`Kata "mohon" muncul ${mohonCount} kali — gunakan sekali untuk permintaan inti agar tidak berlebihan.`);
  }
  if (/\bsaya\b/i.test(text) && /\bkami\b/i.test(text)) {
    warnings.push('Kata ganti tercampur ("saya" dan "kami") — satu surat memakai satu kata ganti secara konsisten.');
  }
  if (/penawaran/i.test(text)) {
    if (!/masa berlaku|berlaku selama/i.test(text)) {
      warnings.push('Surat penawaran belum menyebut masa berlaku penawaran.');
    }
    if (!/\bPPN\b/.test(text)) {
      warnings.push('Surat penawaran belum menyatakan keterangan PPN (sudah/belum termasuk PPN).');
    }
  }
  if (/bertindak untuk dan atas nama/i.test(text) && !/\bselaku\b/i.test(text) && !/\bberdasarkan\b/i.test(text)) {
    warnings.push('Komparisi menyebut "bertindak untuk dan atas nama" tanpa dasar kewenangan — tambahkan "selaku …" atau "berdasarkan …" (jabatan/akta/surat kuasa/SK).');
  }

  return { errors, warnings };
}
