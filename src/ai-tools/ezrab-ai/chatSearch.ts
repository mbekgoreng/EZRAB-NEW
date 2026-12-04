/**
 * EZRAB AI — Chat-local AHSP search (remediasi Batch 1, 2026-10-28).
 *
 * Lapisan CHAT saja. File ini TIDAK mengubah scoring
 * `officialAhspRepository.searchOfficialAhsp` maupun semantik resolver harga
 * bersama (keduanya dipakai adapter kanonis DED). Engine ini membaca katalog
 * aktif + resolver, lalu menerapkan aturannya sendiri:
 *
 * - Lookup kode eksak dulu (getOfficialAhsp); kode yang tidak ada dijawab
 *   NOT_FOUND eksplisit — tidak pernah disubstitusi hasil text search.
 * - Normalisasi kueri: buang kata tanya/stopword, pertahankan istilah
 *   konstruksi, rasio, notasi mutu, dan satuan yang diminta.
 * - Pencocokan batas kata (token), bukan substring mentah — "duduk" tidak
 *   lagi cocok dengan "dudukan". Substring hanya bonus kecil (+1) dan tidak
 *   pernah mengalahkan kecocokan token (+3).
 * - Varian ejaan sempit yang terdokumentasi: kloset <-> closet.
 * - Ambang relevansi: skor < 3 (tanpa satu pun kecocokan token) = NOT_FOUND.
 *   Daftar generik tidak pernah ditampilkan sebagai jawaban.
 * - Spesifier keras: rasio (1:4) atau notasi mutu (K-225) yang tidak cocok
 *   dengan item mana pun => NOT_FOUND + penjelasan, bukan item curing/tiang.
 * - Satuan: bila satuan diminta, item yang satuannya cocok diprioritaskan;
 *   bila TIDAK ADA item cocok bersatuan sesuai => NOT_FOUND + near-miss
 *   (bukan item bersatuan lain sebagai jawaban). Item bersatuan berbeda
 *   yang tetap ditampilkan selalu disertai peringatan eksplisit — tidak
 *   pernah ada konversi diam-diam. Kecocokan satuan memakai
 *   `unitsCompatible` master harga, termasuk kelas ekuivalensi
 *   terhitung bh/unit (Katalog 2026-12-05: 1 unit kloset = 1 buah
 *   kloset); mismatch dimensi (m2 vs m3 dst.) tetap mismatch.
 * - Provenance: sumber koefisien (sourceDocument) DIPISAH dari dasar harga
 *   (komposisi HSD / DHSP resmi / master katalog / belum tersedia).
 *   Status record VERIFIED tidak lagi ditempel sebagai bukti relevansi.
 * - Item demolisi (bongkar/pembongkaran) disaring kecuali kueri menyebut
 *   bongkar — cerminan perilaku searchOfficialAhsp.
 * - Penalti kecocokan subordinat (temuan uji live 2026-11-15): istilah
 *   UTAMA kueri yang hanya muncul di luar frasa kepala judul — mis.
 *   "plesteran" pada "kantor sementara ... lantai plesteran, dinding
 *   setengah tembok" — menandakan pekerjaan utama item itu BUKAN yang
 *   ditanyakan; skornya dipotong (dibatasi bawah ambang relevansi
 *   agar kueri yang HANYA punya padanan subordinat tetap menemukan
 *   jawaban, hanya tidak pernah mengalahkan padanan kepala).
 */
import { officialAhspRepository } from '../../data/nationalCostDatabase/officialAhspRepository';
import { priceResolver2026 } from '../../data/priceDatabase2026/resolver';
import {
  normalizeUnit as priceNormalizeUnit,
  unitsCompatible as priceUnitsCompatible,
} from '../../data/priceDatabase2026/normalize';
import { getAhspDirectPrice } from '../../data/priceDatabase2026/ahspDisplayPolicy';
import { ahspChatPriceSuffix } from './ahspChatPrice';
import { searchAhspItems, ahspDomainPreference } from '../../components/estimator/ahspPickerSearch';
import type { NationalAHSPItem } from '../../data/nationalCostDatabase/types';
import { classifyUniversal } from './universalTaxonomy';

export type ChatSearchOutcome = 'FOUND_RELEVANT' | 'FOUND_PARTIAL' | 'NOT_FOUND';

export type ChatPriceOrigin = 'COMPOSITION' | 'DHSP' | 'MASTER' | 'UNAVAILABLE';

export interface ChatSearchItem {
  code: string;
  title: string;
  unit: string;
  /** Sufiks harga dari ahspChatPriceSuffix (sudah termasuk label lengkap/parsial). */
  priceSuffix: string;
  priceOrigin: ChatPriceOrigin;
  pricingStatus: string;
  resolvedComponents: number;
  totalComponents: number;
  /** Nama sumber HSD komponen yang ter-resolve (unik, apa adanya dari resolver). */
  hsdSources: string[];
  /** Dokumen koefisien dari record (mis. Lampiran VI SE DJBK No. 47/SE/Dk/2026). */
  coefficientSource: string;
  /** Sumber DHSP resmi bila origin DHSP (mis. SE ... (Daftar Harga Satuan Pekerjaan, Baris N)). */
  dhspSource: string | null;
  /** True bila satuan katalog != satuan yang diminta. */
  unitMismatch: boolean;
  /** Istilah konten yang cocok token pada item ini. */
  matchedTerms: string[];
  score: number;
}

export interface ChatSearchResult {
  outcome: ChatSearchOutcome;
  /** Kueri mentah pengguna (untuk pesan, bukan untuk scoring). */
  rawQuery: string;
  /** Istilah konten setelah normalisasi. */
  terms: string[];
  /** Satuan yang diminta (normalisasi), atau null. */
  requestedUnit: string | null;
  /** Kode eksak yang terdeteksi, bila ada. */
  codeQuery: string | null;
  /** Spesifier yang gagal cocok (kode/rasio/mutu/satuan), bila ada. */
  unmatchedSpecifier: string | null;
  /** Item jawaban (maks 8). */
  items: ChatSearchItem[];
  /** Item skor-teratas bersatuan berbeda (hanya bila satuan diminta). */
  flaggedItems: ChatSearchItem[];
  /** Catatan kecocokan sebagian / klarifikasi (PARTIAL). */
  note: string | null;
  /** Pesan NOT_FOUND lengkap (hanya bila outcome NOT_FOUND). */
  notFoundMessage: string | null;
}

/* ------------------------------------------------------------------ */
/* Normalisasi                                                         */
/* ------------------------------------------------------------------ */

const STOPWORDS = new Set([
  'dan', 'atau', 'yang', 'berapa', 'berapakah', 'harganya', 'harga', 'per',
  'apa', 'itu', 'ini', 'adalah', 'untuk', 'dari', 'dengan', 'di', 'ke',
  'pada', 'dalam', 'bagaimana', 'gimana', 'mohon', 'tolong', 'saya', 'mau',
  'cari', 'carikan', 'search', 'ahsp', 'kode', 'pekerjaan', 'pemasangan',
  'pembuatan', 'pasang', 'buatkan', 'satuan', 'jika', 'kalau', 'apabila',
  'tidak', 'ada', 'tersedia', 'ditemukan', 'sebuah', 'satu', 'rp',
  'tolong', 'dong', 'ya', 'kah', 'sih', 'aja', 'saja',
  // "campuran" generik — maknanya dibawa rasio (1:4) atau istilah lain,
  // bukan kata itu sendiri. Tanpa ini, "plesteran dinding campuran 1:4"
  // kalah dari item pasangan bata yang kebetulan memuat "campuran".
  'campuran',
  // Kata sifat kualifikator ("yang cocok", "yang sesuai", ...) — penanda
  // kecocokan, bukan identitas pekerjaan. Tanpa ini, "carikan ahsp yang
  // cocok" mencari istilah "cocok" harfiah dan gagal dengan pesan
  // NOT_FOUND yang menyesatkan (temuan live 2026-11-17). Terverifikasi
  // terhadap katalog 2026-11-17: tidak satu pun kata ini menjadi identitas
  // pekerjaan pada judul item ('sesuai'/'baik' hanya muncul di klausa
  // subordinat). 'pas' SENGAJA tidak masuk: 'Pas.' adalah singkatan
  // "Pasangan" pada 163 judul — frasa "yang pas" ditangani di level
  // router (cleanAhspKeyword), bukan di sini.
  'cocok', 'sesuai', 'tepat', 'bagus', 'benar', 'baik', 'ideal',
]);

/** Varian ejaan sempit yang terdokumentasi (katalog memakai "closet"). */
const SPELLING_MAP: Record<string, string> = { kloset: 'closet' };

const UNIT_TOKENS = new Set(['m2', 'm3', 'kg', "m'", 'buah', 'unit', 'titik', 'ls', 'm']);

/**
 * Ambang kosakata generik katalog: istilah yang tercantum pada lebih
 * dari 25 judul item (dari ±5.725 item aktif) adalah kata umum
 * pekerjaan (mis. "material"), bukan identitas item — dipakai gerbang
 * anti over-matching N2 di searchChatAhsp.
 */
const GENERIC_TERM_DF = 25;

const DEMOLITION_RE = /bongkar|pembongkaran|dibongkar/;

/**
 * Normalisasi satuan chat memakai peta satuan master harga yang sama
 * (priceDatabase2026/normalize) — satu definisi untuk seluruh jalur:
 * 'Meter Persegi' → m2, 'buah' → bh, "m'" → m. Kompatibilitas satuan
 * memakai `unitsCompatible` master, termasuk kelas ekuivalensi
 * terhitung bh/unit (Katalog 2026-12-05); mismatch dimensi sungguhan
 * tetap ditandai unitMismatch.
 */
export function normalizeUnit(u: string | null | undefined): string {
  return priceNormalizeUnit(String(u ?? ''));
}

function tokenize(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[²]/g, '2')
    .replace(/[³]/g, '3')
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => SPELLING_MAP[t] ?? t);
}

export interface NormalizedChatQuery {
  terms: string[];
  requestedUnit: string | null;
  /** { a, b } untuk rasio a:b atau aSP:bPP. */
  ratio: { a: string; b: string } | null;
  /** Notasi mutu ternormalisasi: 'k225' atau 'fc20'. */
  grade: string | null;
  /** Kode eksak yang terdeteksi (bentuk penuh), atau null. */
  codeQuery: string | null;
  /**
   * WB-06: SEMUA token berbentuk kode pada kueri (mis. ["3.7.4",
   * "3.7.5"]). codeQuery tetap hanya terisi bila kueri adalah SATU
   * kode; daftar ini dipakai jalur multi-kode di searchChatAhsp.
   */
  codeQueries: string[];
  hasDemolitionWord: boolean;
}

function extractUnit(text: string): string | null {
  const m =
    text.match(/\bm\s*2\b|m²|\bm\s*3\b|m³|\bkg\b|m'|\bbuah\b|\bunit\b|\btitik\b|\bls\b/) ||
    text.match(/m\s*2|m²|m\s*3|m³/);
  if (!m) return null;
  const raw = m[0].replace(/\s+/g, '').replace('²', '2').replace('³', '3');
  if (raw.startsWith('m2')) return 'm2';
  if (raw.startsWith('m3')) return 'm3';
  if (raw === 'kg') return 'kg';
  if (raw === "m'") return "m'";
  return raw; // buah | unit | titik | ls
}

export function normalizeChatQuery(raw: string): NormalizedChatQuery {
  const text = String(raw ?? '').toLowerCase().trim();
  const requestedUnit = extractUnit(text);

  // Kode eksak: seluruh kueri, atau sisa setelah buang stopword.
  // Bentuk yang diterima: numerik (3.7.4, 9.9.9.9), huruf (B.38),
  // campuran huruf-angka (A.2.01.b1.1), dan parenthesized (2.3.(21a)).
  const stripped = text.replace(/[?.,!\s]+$/g, '').trim();
  const codeShape = /^(\d+(\.\d+)+[a-z]?|[a-z][a-z0-9]*(\.[a-z0-9]+)+|\d+(\.\d+)*\.\([0-9a-z]+\))$/i;
  const ws = text.split(/\s+/).map((t) => t.replace(/[?.,!]+$/g, ''));
  // WB-06: semua token berbentuk kode (untuk jalur multi-kode).
  const codeQueries = [...new Set(ws.filter((t) => t && codeShape.test(t)))];
  let codeQuery: string | null = null;
  if (codeShape.test(stripped)) {
    codeQuery = stripped;
  } else {
    const rest = ws.filter((t) => t && !STOPWORDS.has(t));
    if (rest.length === 1 && codeShape.test(rest[0])) codeQuery = rest[0];
  }

  let ratio: NormalizedChatQuery['ratio'] = null;
  const ratioMatch =
    text.match(/(\d+)\s*:\s*(\d+)/) || text.match(/(\d+)\s*sp\s*:\s*(\d+)\s*pp/);
  if (ratioMatch) ratio = { a: ratioMatch[1], b: ratioMatch[2] };

  let grade: string | null = null;
  const kMatch = text.match(/\bk\s*-?\s*(\d+)/);
  const fcMatch = text.match(/\bf\s*'?\s*c\s*(\d+)/);
  if (kMatch) grade = `k${kMatch[1]}`;
  else if (fcMatch) grade = `fc${fcMatch[1]}`;

  const terms: string[] = [];
  for (const t of tokenize(text)) {
    if (STOPWORDS.has(t)) continue;
    if (UNIT_TOKENS.has(t)) continue;
    if (/^\d+$/.test(t)) continue; // dimensi/angka bukan diskriminator judul
    if (t.length < 2) continue;
    if (!terms.includes(t)) terms.push(t);
  }

  return {
    terms,
    requestedUnit,
    ratio,
    grade,
    codeQuery,
    codeQueries,
    hasDemolitionWord: DEMOLITION_RE.test(text),
  };
}

/* ------------------------------------------------------------------ */
/* Harga + provenance per item                                         */
/* ------------------------------------------------------------------ */

function buildChatItem(item: any, requestedUnit: string | null): ChatSearchItem {
  let comp: any = null;
  try {
    comp = priceResolver2026.resolveAhspUnitPrice(item);
  } catch {
    comp = null;
  }
  const direct = comp ? getAhspDirectPrice(comp) : null;
  const baked =
    typeof item.unitPrice === 'number' && item.unitPrice > 0 ? item.unitPrice : null;
  let priceOrigin: ChatPriceOrigin;
  if (direct !== null && direct !== undefined) {
    priceOrigin = comp && comp.totalComponents > 0 ? 'COMPOSITION' : 'DHSP';
  } else if (baked !== null) {
    priceOrigin = 'MASTER';
  } else {
    priceOrigin = 'UNAVAILABLE';
  }
  const hsdSources: string[] = [];
  if (comp) {
    for (const cat of [comp.labor, comp.material, comp.equipment]) {
      for (const c of cat?.components ?? []) {
        if (c?.resolved && c.sourceName && !hsdSources.includes(c.sourceName)) {
          hsdSources.push(c.sourceName);
        }
      }
    }
  }
  const title = String(item.title ?? item.name ?? '-');
  return {
    code: String(item.code ?? '-'),
    title,
    unit: String(item.unit ?? ''),
    priceSuffix: ahspChatPriceSuffix(item),
    priceOrigin,
    pricingStatus: comp ? String(comp.pricingStatus ?? '') : '',
    resolvedComponents: comp ? Number(comp.resolvedComponents ?? 0) : 0,
    totalComponents: comp ? Number(comp.totalComponents ?? 0) : 0,
    hsdSources,
    coefficientSource: String(item.sourceDocument ?? ''),
    dhspSource: comp ? (comp.provenanceSource ?? null) : null,
    unitMismatch:
      requestedUnit !== null && !priceUnitsCompatible(String(item.unit ?? ''), requestedUnit),
    matchedTerms: [],
    score: 0,
  };
}

function provenanceLine(it: ChatSearchItem): string {
  const coef = it.coefficientSource
    ? `Sumber koefisien: ${it.coefficientSource}`
    : 'Sumber koefisien: tidak tercantum';
  let basis: string;
  if (it.priceOrigin === 'COMPOSITION') {
    basis = `Dasar harga: dihitung dari komposisi (koefisien × HSD: ${it.hsdSources.length ? it.hsdSources.join(', ') : 'input HSD tidak tercantum'})`;
  } else if (it.priceOrigin === 'DHSP') {
    basis = `Dasar harga: harga DHSP resmi${it.dhspSource ? ` (${it.dhspSource})` : ''}`;
  } else if (it.priceOrigin === 'MASTER') {
    basis = 'Dasar harga: harga master katalog (bukan hasil komposisi komponen)';
  } else {
    basis = 'Harga belum tersedia (bukan Rp0)';
  }
  // Wilayah/periode HSD tidak terekam terpisah pada record AHSP — ungkapkan,
  // jangan karang. (Nama sumber HSD sendiri memuat referensi dokumen/tahun.)
  return `${coef} · ${basis} · Wilayah/periode HSD: tidak tercantum terpisah pada record ini`;
}

/* ------------------------------------------------------------------ */
/* Pencarian                                                           */
/* ------------------------------------------------------------------ */

/** Perbandingan kode hierarkis (3.6.1.2 < 3.6.1.10) — bukan leksikografis. */
function compareCodes(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = Number(pa[i]);
    const nb = Number(pb[i]);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function ratioMatchesTitle(a: string, b: string, title: string): boolean {
  return new RegExp(`${a}\\s*SP\\s*:\\s*${b}\\s*PP`, 'i').test(title);
}

function gradeMatchesTitle(grade: string, title: string): boolean {
  // W1-AHSP (2026-12-01): pencocokan substring sesudah strip spasi
  // melahirkan kecocokan semu — "jarak 25…" dan "uk 250…" mengandung
  // "k250" sehingga gerbang jujur "K-250 tidak ada padanan langsung"
  // tidak pernah menyala dan "beton K-250" mengembalikan item beton
  // generik tanpa kualifikasi. Mutu kini dicocokkan sebagai token:
  // K-grade wajib diawali batas kata dan tidak diikuti digit lain;
  // f'c-grade wajib berbentuk f'c <angka> utuh.
  const t = title.toLowerCase();
  if (grade.startsWith('k')) {
    return new RegExp(`(^|[^a-z0-9])k\\s*-?\\s*${grade.slice(1)}(?!\\d)`).test(t);
  }
  return new RegExp(`f\\s*'?\\s*c\\s*${grade.slice(2)}(?!\\d)`).test(t);
}

/**
 * Frasa kepala judul: 3 token konten pertama sesudah kata kerja /
 * satuan / angka awal dihilangkan — nama pekerjaan UTAMA item
 * ("kantor sementara rumah" pada 1.1.2.3; "plesteran 1sp 4pp" pada
 * 3.7.4). Token di luar jendela ini adalah spesifikasi, fitur
 * bangunan, atau klausa subordinat ("lantai plesteran, dinding
 * setengah tembok" pada 1.1.2.3).
 */
const HEAD_PHRASE_TOKENS = 3;

function headPhraseTokens(title: string): string[] {
  return tokenize(title)
    .filter((t) => !STOPWORDS.has(t) && !UNIT_TOKENS.has(t) && !/^\d+$/.test(t))
    .slice(0, HEAD_PHRASE_TOKENS);
}

/**
 * Penalti kecocokan subordinat (temuan uji live 2026-11-15): istilah
 * utama kueri yang cocok token TETAPI di luar frasa kepala judul
 * kehilangan 4 poin — item yang cocok SEMUA istilah secara subordinat
 * (9-4=5) tetap kalah dari item yang pekerjaan utamanya cocok (6).
 * Skor dipagari di ambang relevansi (3) agar kueri yang hanya punya
 * padanan subordinat tetap menemukan jawaban, bukan NOT_FOUND.
 */
const SUBORDINATE_MATCH_PENALTY = 4;
const RELEVANCE_FLOOR = 3;

function scoreItem(
  title: string,
  terms: string[],
  ratio: NormalizedChatQuery['ratio'],
  grade: string | null,
): { matched: string[]; score: number } {
  const tokens = tokenize(title);
  const titleLower = title.toLowerCase();
  const matched: string[] = [];
  let score = 0;
  let firstTermTokenMatched = false;
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i];
    if (tokens.includes(t)) {
      matched.push(t);
      if (i === 0) firstTermTokenMatched = true;
      // Istilah pertama = kata kerja/pekerjaan utama ("plesteran dinding",
      // "pasangan bata") — bobot ganda agar tidak kalah dari istilah objek
      // generik ("dinding") yang muncul di ratusan judul.
      score += i === 0 ? 6 : 3;
    } else if (titleLower.includes(t)) {
      // Bonus substring kecil — tidak pernah mengalahkan kecocokan token.
      score += 1;
    }
  }
  if (
    firstTermTokenMatched &&
    terms.length > 0 &&
    !headPhraseTokens(title).includes(terms[0])
  ) {
    // Istilah utama hanya muncul di luar frasa kepala: pekerjaan utama
    // item ini bukan yang ditanyakan (temuan uji live 2026-11-15).
    score = Math.max(RELEVANCE_FLOOR, score - SUBORDINATE_MATCH_PENALTY);
  }
  if (ratio && ratioMatchesTitle(ratio.a, ratio.b, title)) score += 4;
  if (grade && gradeMatchesTitle(grade, title)) score += 4;
  return { matched, score };
}

/* ------------------------------------------------------------------ */
/* Koreksi ejaan fuzzy (temuan live 2026-11-17: "blowplank")           */
/* ------------------------------------------------------------------ */

/** Jarak edit Levenshtein (DP dua baris; dibatasi ambang agar murah). */
function levenshtein(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > cap) return cap + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/**
 * Cari koreksi ejaan untuk satu istilah yang TIDAK ada sebagai token judul
 * katalog. Syarat ketat agar tidak menebak: panjang istilah ≥ 5, jarak
 * edit ≤ 2, dan kandidat terbaik harus UNIK pada jaraknya (bila dua token
 * sama dekatnya, tidak ada koreksi — ambigu). Mengembalikan token
 * terkoreksi, atau null bila tidak ada koreksi yang meyakinkan.
 */
function findFuzzyCorrection(term: string, catalogTokens: Set<string>): string | null {
  if (term.length < 5) return null;
  let best: string | null = null;
  let bestDist = 3; // ambang: ≤ 2
  let bestCount = 0;
  for (const cand of catalogTokens) {
    if (Math.abs(cand.length - term.length) > 2) continue;
    const d = levenshtein(term, cand, 2);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
      bestCount = 1;
    } else if (d === bestDist) {
      bestCount++;
    }
  }
  if (bestDist > 2 || bestCount !== 1) return null;
  return best;
}

/**
 * Bidang proyek untuk preferensi domain picker AHSP: dari klasifikasi
 * kueri itu sendiri (jalan/jembatan → infrastruktur; drainase/
 * irigasi/bendung → drainase & sanitasi; landscape → landscape &
 * kawasan; selain itu bangunan → Cipta Karya di depan). Pemanggil
 * dengan konteks proyek aktif dapat menimpa lewat opts.buildingType.
 */
export function deriveAhspBuildingType(rawQuery: string): string | null {
  const cls = classifyUniversal(rawQuery);
  const p = cls.primary;
  if (!p) return null;
  if (p.family === 'civil') {
    if (['drainase', 'gorong-gorong', 'irigasi', 'bendung', 'pelindung-pantai'].includes(p.id)) {
      return 'Drainase & Sanitasi';
    }
    return 'Infrastruktur';
  }
  if (p.family === 'landscape') return 'Landscape & Kawasan';
  return null; // bangunan/MEP/khusus → preferensi bangunan picker
}

/**
 * Peringkat picker AHSP per kode: katalog aktif diadaptasi ke bentuk
 * NationalAHSPItem lalu diperingkat searchAhspItems (morfologi +
 * sinonim + domain). Mengembalikan peta kode → posisi (0 = teratas).
 * Kegagalan adaptasi apa pun menghasilkan peta kosong (peringkat
 * chat lama tetap berlaku — tidak pernah menggagalkan pencarian).
 */
function pickerRankByCode(active: any[], query: string, buildingType: string | null): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const adapted = active.map((it) => ({
      code: String(it.code ?? ''),
      name: String(it.title ?? it.name ?? ''),
      domain: it.domain ?? 'CIPTA_KARYA',
      category: String(it.category ?? ''),
      subDomain: String(it.subDomain ?? ''),
      subCategory: String(it.subCategory ?? ''),
      sourceDocument: String(it.sourceDocument ?? ''),
      standardCode: String(it.standardCode ?? ''),
      unit: String(it.unit ?? ''),
      unitPrice: typeof it.unitPrice === 'number' ? it.unitPrice : null,
    })) as unknown as NationalAHSPItem[];
    const ranked = searchAhspItems(adapted, query, { buildingType });
    ranked.forEach((it, i) => {
      if (!out.has(it.code)) out.set(it.code, i);
    });
  } catch {
    return new Map();
  }
  return out;
}

export function searchChatAhsp(
  rawQuery: string,
  opts?: { unit?: string; buildingType?: string | null },
): ChatSearchResult {  const raw = String(rawQuery ?? '').trim();
  const n = normalizeChatQuery(raw);
  const requestedUnit = opts?.unit
    ? normalizeUnit(opts.unit)
    : n.requestedUnit
      ? normalizeUnit(n.requestedUnit)
      : null;

  const base: Omit<ChatSearchResult, 'outcome' | 'notFoundMessage'> = {
    rawQuery: raw,
    terms: n.terms,
    requestedUnit,
    codeQuery: n.codeQuery,
    unmatchedSpecifier: null,
    items: [],
    flaggedItems: [],
    note: null,
  };
  const notFound = (specifier: string | null, message: string): ChatSearchResult => ({
    ...base,
    outcome: 'NOT_FOUND',
    unmatchedSpecifier: specifier,
    notFoundMessage: message,
  });

  const active = officialAhspRepository.getActiveOfficialAhsp();

  // 1. Kode eksak dulu — tidak pernah jatuh ke text search.
  if (n.codeQuery) {
    const exact: any = officialAhspRepository.getOfficialAhsp(n.codeQuery);
    if (exact) {
      const it = buildChatItem(exact, requestedUnit);
      it.matchedTerms = [];
      it.score = 100;
      return { ...base, outcome: 'FOUND_RELEVANT', items: [it], notFoundMessage: null };
    }
    // Awalan kelompok (maks 2 segmen, mis. "3.7") bukan kode lengkap yang
    // salah — tampilkan keluarganya sebagai PARTIAL, bukan NOT_FOUND.
    // Kode lengkap (>= 3 segmen) yang tidak ada tetap NOT_FOUND tegas.
    const segments = n.codeQuery.split('.').length;
    if (segments <= 2) {
      const prefix = n.codeQuery.toLowerCase() + '.';
      const family = (active as any[])
        .filter((it) => String(it.code ?? '').toLowerCase().startsWith(prefix))
        .sort((a, b) => compareCodes(String(a.code), String(b.code)))
        .slice(0, 8)
        .map((it) => {
          const built = buildChatItem(it, requestedUnit);
          built.score = 50;
          return built;
        });
      if (family.length > 0) {
        return {
          ...base,
          outcome: 'FOUND_PARTIAL',
          items: family,
          note: `Kode ${n.codeQuery} adalah awalan kelompok — menampilkan item di bawahnya; sebutkan kode lengkap untuk satu item.`,
          notFoundMessage: null,
        };
      }
    }
    return notFound(
      n.codeQuery,
      `Kode ${n.codeQuery} tidak ditemukan di katalog AHSP 2026 resmi. ` +
        'Periksa kembali kodenya — kode yang tidak ada tidak diganti dengan item lain.',
    );
  }

  // 1b. WB-06: kueri multi-kode ("3.7.4 3.7.5") — selesaikan tiap kode
  // secara eksak lewat getOfficialAhsp, bukan lewat text search yang
  // tercemar substring kode ('3.7.4' ⊂ '4.1.3.7.4'). Semua ditemukan →
  // RELEVANT; sebagian hilang → PARTIAL + nama kode yang hilang; tidak
  // satu pun ditemukan → NOT_FOUND tegas.
  if (!n.codeQuery && n.codeQueries.length >= 2) {
    const found: ChatSearchItem[] = [];
    const missing: string[] = [];
    for (const cq of n.codeQueries) {
      const exact: any = officialAhspRepository.getOfficialAhsp(cq);
      if (exact) {
        const it = buildChatItem(exact, requestedUnit);
        it.matchedTerms = [];
        it.score = 100;
        found.push(it);
      } else {
        missing.push(cq);
      }
    }
    if (found.length === 0) {
      return notFound(
        n.codeQueries.join(', '),
        `Kode ${n.codeQueries.join(', ')} tidak ditemukan di katalog AHSP 2026 resmi. ` +
          'Periksa kembali kodenya — kode yang tidak ada tidak diganti dengan item lain.',
      );
    }
    if (missing.length === 0) {
      return { ...base, outcome: 'FOUND_RELEVANT', items: found.slice(0, 8), notFoundMessage: null };
    }
    return {
      ...base,
      outcome: 'FOUND_PARTIAL',
      items: found.slice(0, 8),
      note: `Kode ${missing.join(', ')} tidak ditemukan di katalog AHSP 2026 resmi — hanya item yang ditemukan yang ditampilkan.`,
      notFoundMessage: null,
    };
  }

  // 2. Spesifier keras: rasio / mutu yang tidak cocok dengan item mana pun.
  if (n.ratio) {
    const anyRatio = active.some((it: any) =>
      ratioMatchesTitle(n.ratio!.a, n.ratio!.b, String(it.title ?? it.name ?? '')),
    );
    if (!anyRatio) {
      return notFound(
        `rasio ${n.ratio.a}:${n.ratio.b}`,
        `Tidak ditemukan item dengan rasio ${n.ratio.a}:${n.ratio.b} di katalog AHSP 2026. ` +
          'Coba rasio lain (mis. plesteran 1:4) atau sebutkan nama pekerjaannya.',
      );
    }
  }
  if (n.grade) {
    const anyGrade = active.some((it: any) =>
      gradeMatchesTitle(n.grade!, String(it.title ?? it.name ?? '')),
    );
    if (!anyGrade) {
      const gradeLabel = n.grade.startsWith('k')
        ? `K-${n.grade.slice(1)}`
        : `f'c ${n.grade.slice(2)} MPa`;
      // W1-AHSP: beri padanan f'c terdekat sebagai petunjuk (konversi
      // kubus→silinder ±0,83; dinyatakan sebagai kira-kira, bukan
      // kesetaraan resmi) agar user tidak berhenti di jalan buntu.
      let equivalenceHint = '';
      if (n.grade.startsWith('k')) {
        const kVal = Number(n.grade.slice(1));
        const fcApprox = kVal * 0.0833;
        const catalogFcs = new Set<number>();
        for (const it of active as any[]) {
          const m = String(it.title ?? it.name ?? '').match(/f\s*'?\s*c\s*(\d+(?:[.,]\d+)?)/i);
          if (m) catalogFcs.add(Number(m[1].replace(',', '.')));
        }
        let nearest: number | null = null;
        for (const fc of catalogFcs) {
          if (nearest === null || Math.abs(fc - fcApprox) < Math.abs(nearest - fcApprox)) nearest = fc;
        }
        if (nearest !== null && Math.abs(nearest - fcApprox) <= 2.5) {
          equivalenceHint =
            ` Sebagai petunjuk, ${gradeLabel} kira-kira setara f'c ${String(nearest).replace('.', ',')} MPa — ` +
            `coba cari "beton f'c ${String(nearest).replace('.', ',')}".`;
        }
      }
      return notFound(
        n.grade,
        `Notasi mutu ${gradeLabel} tidak memiliki padanan langsung di katalog AHSP 2026 — ` +
          'item beton di katalog memakai notasi f\'c (MPa), bukan K-xxx, dan tidak ditemukan ' +
          `item dengan notasi ${gradeLabel}. Sebutkan mutu f'c yang dimaksud (mis. f'c 20 MPa) ` +
          'atau pekerjaan yang memakai beton tersebut (sloof/kolom/pelat), agar saya carikan item yang tepat.' +
          equivalenceHint,
      );
    }
  }

  // 3. Tanpa istilah konten => tidak ada yang bisa dicari.
  if (n.terms.length === 0) {
    return notFound(
      null,
      `Kata kunci "${raw}" terlalu umum setelah dibersihkan — sebutkan nama pekerjaan ` +
        'atau kodenya (mis. "plesteran 1:4", "3.7.4").',
    );
  }

  // Indeks token judul katalog — bahan gerbang anti over-matching di
  // bawah (audit ekstrem C-039/C-040): istilah kueri yang tidak ada
  // pada judul item MANA PUN berarti katalog memang tidak menamai hal
  // itu; frekuensi dokumen (DF) membedakan istilah diskriminan dari
  // kosakata generik katalog.
  const titleTokenSets: Array<Set<string>> = (active as any[]).map(
    (it) => new Set(tokenize(String(it.title ?? it.name ?? '')))
  );
  const globalTitleTokens = new Set<string>();
  for (const s of titleTokenSets) for (const tk of s) globalTitleTokens.add(tk);

  // 4. Scoring batas kata atas katalog aktif.
  const scoreAll = (passTerms: string[]): ChatSearchItem[] => {
    const out: ChatSearchItem[] = [];
    for (const it of active as any[]) {
      const title = String(it.title ?? it.name ?? '');
      if (!n.hasDemolitionWord && DEMOLITION_RE.test(title.toLowerCase())) continue;
      const { matched, score } = scoreItem(title, passTerms, n.ratio, n.grade);
      if (score <= 0) continue;
      const built = buildChatItem(it, requestedUnit);
      built.matchedTerms = matched;
      built.score = score;
      out.push(built);
    }
    return out;
  };
  const maxScore = (list: ChatSearchItem[]): number =>
    list.reduce((m, it) => Math.max(m, it.score), 0);

  // 3b. Koreksi ejaan fuzzy — WB-07 (Fast Track 2026-11-24): HANYA
  // sebagai fallback, dan hanya bila diperlukan. Koreksi di muka
  // mengubah istilah teknis ("semen portlan" → "portal") padahal
  // istilah lain kueri sudah cukup menemukan jawaban, dan istilah
  // terkoreksi itu tidak cocok dengan satu pun item yang
  // dikembalikan. Maka koreksi dicoba hanya bila (a) kueri apa
  // adanya tidak mencapai ambang relevansi, ATAU (b) tidak satu pun
  // item skor-teratas cocok dengan istilah PERTAMA kueri (subjek
  // permintaan — bila subjeknya saja tidak cocok, ejaannya patut
  // dicurigai; bila subjek cocok, istilah lain yang salah eja cukup
  // dibiarkan tidak cocok). Kandidat koreksi sudah dibatasi pada
  // token judul katalog (findFuzzyCorrection); yang ditambahkan di
  // sini: (a) pemicu fallback ini, dan (b) istilah terkoreksi wajib
  // benar-benar cocok dengan item skor-teratas, atau koreksi
  // dibatalkan. `base.terms` tetap memuat istilah ASLI sebagai
  // catatan jujur atas apa yang ditanyakan, dan koreksi yang dipakai
  // diungkap di `note` hasil.
  let terms: string[] = n.terms;
  let corrections: Array<{ from: string; to: string }> = [];
  let scored = scoreAll(terms);
  let topScore = maxScore(scored);
  const subjectMatched =
    terms.length > 0 &&
    scored.some((it) => it.score === topScore && it.matchedTerms.includes(terms[0]));
  if (topScore < RELEVANCE_FLOOR || !subjectMatched) {
    const fallbackCorrections: Array<{ from: string; to: string }> = [];
    const correctedTerms: string[] = n.terms.map((term) => {
      if (globalTitleTokens.has(term)) return term;
      const fixed = findFuzzyCorrection(term, globalTitleTokens);
      if (!fixed) return term;
      fallbackCorrections.push({ from: term, to: fixed });
      return fixed;
    });
    if (fallbackCorrections.length > 0) {
      const rescored = scoreAll(correctedTerms);
      const rescoredTop = maxScore(rescored);
      const correctedMatched = rescored.some(
        (it) =>
          it.score === rescoredTop &&
          fallbackCorrections.some((c) => it.matchedTerms.includes(c.to))
      );
      if (rescoredTop >= RELEVANCE_FLOOR && correctedMatched) {
        terms = correctedTerms;
        corrections = fallbackCorrections;
        scored = rescored;
        topScore = rescoredTop;
      }
    }
  }
  const correctionNote =
    corrections.length > 0
      ? `Ejaan ${corrections.map((c) => `"${c.from}" dikoreksi menjadi "${c.to}"`).join('; ')} (tidak ada item dengan ejaan asal di katalog).`
      : null;

  const nonexistentTerms = terms.filter((term) => !globalTitleTokens.has(term));
  const termDf = new Map<string, number>();
  for (const term of terms) {
    let c = 0;
    for (const s of titleTokenSets) if (s.has(term)) c++;
    termDf.set(term, c);
  }

  if (topScore < RELEVANCE_FLOOR) {
    return notFound(
      null,
      `Tidak ditemukan AHSP untuk "${raw}" di katalog AHSP 2026 resmi. ` +
        'Coba kata yang lebih umum — nama pekerjaannya saja (mis. "beton", "pasangan bata", ' +
        'galian tanah") atau potongan kodenya.',
    );
  }
  // WB-07: seri skor diputus oleh jumlah istilah yang cocok dulu,
  // baru urutan kode — item yang cocok lebih banyak istilah kueri
  // didahulukan atas item yang hanya cocok satu istilah.
  // ASELOLE (2026-12-04) — peringkat picker AHSP (sinonim morfologi +
  // preferensi bidang proyek) ikut menentukan pita teratas: skor chat
  // saja menempatkan "galian tanah di rawa" (SDA) di atas "penggalian
  // tanah biasa" (Cipta Karya) untuk pondasi rumah karena token
  // 'galian'≠'penggalian'. Bonus peringkat picker (posisi 0..11)
  // ditambahkan ke skor chat; pita teratas = skor efektif dalam
  // rentang 2 dari maksimum. Gerbang N1/N2 tetap memakai skor chat
  // mentah (topScore) agar semantik anti over-matching tidak berubah.
  const buildingType = opts?.buildingType ?? deriveAhspBuildingType(raw);
  const pickerRank = pickerRankByCode(active as any[], terms.join(' '), buildingType);
  const pickerBonus = (code: string): number => {
    const rank = pickerRank.get(code);
    return rank == null ? 0 : Math.max(0, 12 - rank);
  };
  const effectiveScore = (it: ChatSearchItem): number => it.score + pickerBonus(it.code);
  const maxEffective = scored.reduce((m, it) => Math.max(m, effectiveScore(it)), 0);
  const topAll = scored
    .filter((it) => effectiveScore(it) >= maxEffective - 2)
    .sort(
      (a, b) =>
        effectiveScore(b) - effectiveScore(a) ||
        b.matchedTerms.length - a.matchedTerms.length ||
        compareCodes(a.code, b.code)
    );

  /* Gerbang anti over-matching (audit ekstrem C-039/C-040, 2026-11-08).
   * Skor token saja tidak cukup: satu kata yang kebetulan sama bisa
   * menempel pada item yang sama sekali tidak terkait ("emas" →
   * pohon "Hujan Emas" untuk pertanyaan harga emas batangan;
   * "material" → item pemadatan untuk "teleportasi material"), lalu
   * tampil sebagai jawaban parsial yang menyesatkan. Dua gerbang
   * berbasis bukti katalog (bukan daftar kata per kasus):
   * N1 — mayoritas istilah kueri (≥ 2 istilah dan ≥ separuh) tidak
   *   tercantum pada judul item mana pun: subjek/spesifikasi
   *   permintaan memang di luar katalog; sisa kecocokan adalah
   *   tempelan insidental.
   * N2 — istilah PERTAMA (subjek permintaan) tidak tercantum di
   *   judul mana pun DAN seluruh istilah yang cocok pada kelompok
   *   skor teratas adalah kosakata generik katalog (DF > ambang):
   *   yang cocok bukan identitas pekerjaan, hanya kata umum.
   * Kasus sah yang dijaga dataset ekstrem (C-001 "persiapan lahan",
   * C-014 "dynabolt m10", C-013 "sekrup gypsum") lolos karena istilah
   * penopangnya diskriminan (DF rendah) atau subjeknya memang ada. */
  if (
    terms.length >= 2 &&
    nonexistentTerms.length >= 2 &&
    nonexistentTerms.length * 2 >= terms.length
  ) {
    return notFound(
      nonexistentTerms.join(', '),
      `Tidak ditemukan AHSP untuk "${raw}" di katalog AHSP 2026 resmi: kata "${nonexistentTerms.join('", "')}" ` +
        'tidak tercantum pada judul item mana pun, sehingga sisa kata yang cocok hanya menempel pada item yang tidak terkait. ' +
        'Katalog tidak memuat pekerjaan/komoditas itu — sebutkan nama pekerjaan konstruksinya atau periksa ejaannya.',
    );
  }
  const topMatchedUnion = [...new Set(topAll.flatMap((it) => it.matchedTerms))];
  if (
    terms.length >= 2 &&
    nonexistentTerms.includes(terms[0]) &&
    topMatchedUnion.length > 0 &&
    topMatchedUnion.every((term) => (termDf.get(term) ?? 0) > GENERIC_TERM_DF)
  ) {
    return notFound(
      terms[0],
      `Tidak ditemukan AHSP untuk "${raw}" di katalog AHSP 2026 resmi: subjek "${terms[0]}" ` +
        'tidak tercantum pada judul item mana pun, dan kata lain pada pertanyaan Anda terlalu umum untuk memastikan itemnya. ' +
        'Sebutkan nama pekerjaannya dengan istilah katalog (mis. "galian tanah", "pasangan bata", "plesteran 1:4") atau kodenya.',
    );
  }

  // 5. Satuan yang diminta mengalahkan urutan katalog.
  let answer: ChatSearchItem[];
  let flagged: ChatSearchItem[] = [];
  if (requestedUnit) {
    const compatible = topAll.filter((it) => !it.unitMismatch);
    if (compatible.length === 0) {
      const nearMiss = topAll
        .slice(0, 4)
        .map((it) => `[${it.code}] ${it.title} — ${it.unit}`)
        .join('; ');
      return notFound(
        `satuan ${requestedUnit}`,
        `Tidak ditemukan "${terms.join(' ')}" dengan satuan ${requestedUnit} di katalog AHSP 2026. ` +
          `Item terdekat memakai satuan berbeda: ${nearMiss}. ` +
          'Item bersatuan berbeda bukan jawaban untuk satuan yang diminta — ' +
          'tanyakan ulang dengan satuan yang sesuai, atau sebutkan pekerjaan yang dimaksud.',
      );
    }
    answer = compatible.slice(0, 8);
    flagged = topAll.filter((it) => it.unitMismatch).slice(0, 4);
  } else {
    answer = topAll.slice(0, 8);
  }

  // Lebar hasil dinilai dari seri skor chat mentah (sebelum bonus
  // picker): "beton" saja punya belasan item seri teratas — hasil
  // lebar yang tidak boleh menyamar sebagai pilihan relevan tunggal
  // (resolveAhspTopicFromHistory mensyaratkan FOUND_RELEVANT ketat).
  const broad = scored.filter((it) => it.score === topScore).length > 8 || topAll.length > 8;
  const allMatched = answer.every((it) => it.matchedTerms.length === terms.length);
  const outcome: ChatSearchOutcome = allMatched && !broad ? 'FOUND_RELEVANT' : 'FOUND_PARTIAL';

  // Catatan koreksi ejaan selalu diungkap (juga pada FOUND_RELEVANT) —
  // koreksi diam-diam adalah karangan; pengguna berhak tahu istilahnya
  // diubah. Catatan parsial ditambahkan sesudahnya bila ada.
  // ASELOLE (2026-12-04): hasil lebar/parsial TIDAK lagi dijawab
  // "kata kunci terlalu umum — persempit lalu tanya lagi" (dump
  // pencarian mentah yang dilarang owner). Jawaban tersusun: item
  // terpilih dinyatakan sebagai pilihan + alternatif terdekat;
  // spesifikasi yang membedakan varian diminta sebagai penyesuaian,
  // bukan sebagai syarat untuk mendapat jawaban.
  let note: string | null = correctionNote;
  if (outcome === 'FOUND_PARTIAL') {
    let partialNote: string;
    const first = answer[0];
    if (broad) {
      partialNote =
        `Ada ${topAll.length} varian "${raw}" di katalog dengan kecocokan teratas. ` +
        `Saya pilihkan yang paling cocok: [${first.code}] ${first.title}. ` +
        'Varian lain berbeda pada spesifikasinya (mortar/mutu/cara kerja) — sebutkan spesifikasinya bila maksud Anda varian lain, saya sesuaikan pilihannya.';
    } else {
      const unmatched = terms.filter((t) => !first.matchedTerms.includes(t));
      const matchedDesc = [
        ...(first.matchedTerms.length ? [`"${first.matchedTerms.join('", "')}"`] : []),
        ...(n.ratio ? [`rasio ${n.ratio.a}:${n.ratio.b}`] : []),
        ...(n.grade ? [`mutu ${n.grade}`] : []),
      ].join(' + ');
      partialNote =
        `Pilihan terdekat untuk "${raw}": [${first.code}] ${first.title} — cocok dengan ${matchedDesc || 'sebagian istilah'}` +
        `${unmatched.length ? `; istilah "${unmatched.join('", "')}" tidak tercantum di judul record katalog` : ''}. ` +
        'Periksa judulnya sebelum memakai harganya; sebutkan spesifikasinya bila maksud Anda varian lain.';
    }
    note = note ? `${note} ${partialNote}` : partialNote;
  }

  return { ...base, outcome, items: answer, flaggedItems: flagged, note, notFoundMessage: null };
}

/* ------------------------------------------------------------------ */
/* Format output (dipakai tool cari_ahsp + klarifikasi AHSP)            */
/* ------------------------------------------------------------------ */

function formatItemLine(it: ChatSearchItem, index: number, requestedUnit: string | null): string {
  const head = `${index + 1}. [${it.code}] ${it.title} — ${it.unit}${it.priceSuffix}`;
  const lines = [`${head}\n   ${provenanceLine(it)}`];
  if (it.unitMismatch && requestedUnit) {
    lines.push(
      `   ⚠ Satuan katalog (${it.unit}) berbeda dari satuan yang Anda minta (${requestedUnit}) — angka ini per ${it.unit}, ` +
        `bukan per ${requestedUnit}. Jangan dikonversi tanpa data geometri.`,
    );
  }
  return lines.join('\n');
}

export function formatChatAhspResult(result: ChatSearchResult): string {
  if (result.outcome === 'NOT_FOUND') {
    return result.notFoundMessage ?? `Tidak ditemukan AHSP untuk "${result.rawQuery}".`;
  }
  // ASELOLE (2026-12-04) — jawaban AHSP tersusun, bukan dump hasil
  // pencarian: item terpilih dinyatakan dengan basisnya (provenans
  // lengkap hanya untuk pilihan), alternatif terdekat satu baris
  // tanpa paragraf provenans berulang. Bentuk lama ("Hasil cocok
  // sebagian…" + 8 item × paragraf sumber) adalah dump katalog yang
  // dilarang owner 2026-11-28.
  const parts: string[] = [];
  const [pick, ...rest] = result.items;
  if (result.note) parts.push(result.note);
  if (pick) {
    parts.push(
      `${result.outcome === 'FOUND_RELEVANT' ? 'Pilihan AHSP' : 'Pilihan terdekat'}: [${pick.code}] ${pick.title} — ${pick.unit}${pick.priceSuffix}\n   ${provenanceLine(pick)}`,
    );
  }
  const alternatives = rest.slice(0, 3);
  if (alternatives.length > 0) {
    parts.push(
      'Alternatif terdekat:\n' +
        alternatives.map((it) => `- [${it.code}] ${it.title} — ${it.unit}${it.priceSuffix}`).join('\n'),
    );
  }
  if (result.flaggedItems.length > 0) {
    parts.push(
      'Item berikut satuannya berbeda dengan yang Anda minta — ditampilkan hanya sebagai ' +
        'pemberitahuan, bukan sebagai jawaban:\n' +
        result.flaggedItems.map((it, i) => formatItemLine(it, i, result.requestedUnit)).join('\n'),
    );
  }
  return parts.join('\n\n');
}

/* ------------------------------------------------------------------ */
/* Fallback topik dari riwayat percakapan                               */
/* ------------------------------------------------------------------ */

/**
 * Kata meta permintaan — kata kerja/benda tentang PERMINTAANNYA, bukan
 * topik pekerjaannya. Diabaikan fallback topik saja (BUKAN stopword
 * pencarian — "penambahan tanah" sebagai kueri langsung tetap harus
 * menemukan item A.3.02.1c). Tanpa daftar ini, "penambahan item
 * pekerjaan blowplank..." salah diambil topiknya "penambahan" (item
 * tanah tanggul) atau "total" (Total Pressure Cell) — keduanya item
 * katalog sungguhan tapi bukan yang sedang dibahas.
 */
const TOPIC_SKIP_WORDS = new Set([
  'penambahan', 'penambah', 'tambah', 'tambahkan', 'tambahin', 'item',
  'daftar', 'total', 'proyek', 'jumlah', 'biaya',
]);

/**
 * Menyelesaikan pencarian AHSP tanpa kata kunci ("carikan ahsp yang
 * cocok") dari pesan pengguna SEBELUMNYA — "yang cocok" merujuk pada
 * topik yang sedang dibahas, bukan kata kunci harfiah (temuan live
 * 2026-11-17: topiknya "blowplank" dari pesan sebelumnya).
 *
 * `priorUserTexts` = teks pesan pengguna sebelumnya, TERBARU dulu;
 * hanya pesan terakhir yang dipakai (topik yang sedang dibahas).
 * Setiap istilah kontennya dicoba satu per satu sebagai kata kunci;
 * yang pertama menghasilkan FOUND_RELEVANT dipakai. KETAT: hanya
 * FOUND_RELEVANT yang diterima — hasil sebagian/terlalu umum lebih
 * baik dijawab dengan pertanyaan klarifikasi daripada daftar yang
 * mungkin salah topik. Mengembalikan null bila tidak ada topik yang
 * relevan (penelepon memakai prompt klarifikasi biasa).
 */
export function resolveAhspTopicFromHistory(
  priorUserTexts: string[],
): { query: string; message: string } | null {
  const last = (priorUserTexts ?? []).find((t) => t && t.trim() !== '');
  if (!last) return null;
  const terms = normalizeChatQuery(last).terms.filter((t) => !TOPIC_SKIP_WORDS.has(t));
  for (const term of terms) {
    const r = searchChatAhsp(term);
    if (r.outcome !== 'FOUND_RELEVANT') continue;
    return {
      query: term,
      message:
        `Mencari AHSP untuk "${term}" (dari pesan sebelumnya).\n\n` +
        formatChatAhspResult(r),
    };
  }
  return null;
}
