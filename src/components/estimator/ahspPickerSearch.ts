/**
 * ahspPickerSearch — pencarian + peringkat picker AHSP (Lane C, 2026-12-03).
 *
 * Masalah lama (bukti live Preview qdafz8owa): pencarian picker adalah
 * substring persis atas nama/kode/kategori, sehingga kata sehari-hari
 * estimator tidak menemukan itemnya:
 *  - "pasangan dinding bata" → 0 hasil (item resmi bernama
 *    "Pemasangan 1 m2 dinding bata merah ..." — frasa tidak menyambung);
 *  - "penggalian tanah" → tidak ketemu (item resmi "Penggalian 1 m3
 *    tanah biasa ..." — ada "1 m3" di tengah frasa);
 *  - item rumah yang benar terkubur ±urutan 30 di antara item sungai
 *    (SDA/Bina Marga) karena daftar tidak diperingkat menurut bidang
 *    proyek.
 *
 * Perbaikan di modul murni ini (tanpa React, dapat diuji unit):
 *  1. Pencocokan per kata, bebas urutan kata (token AND, jatuh ke OR
 *     berperingkat bila AND kosong — pencarian tidak pernah kosong
 *     selama ada satu kata yang cocok).
 *  2. Varian morfologi Bahasa Indonesia (awalan peN-/meN-/ber-/ter-/di-
 *     dan akhiran -kan/-an/-i) sehingga "pasangan"≈"pemasangan" dan
 *     "penggalian"≈"galian" bertemu tanpa kamus raksasa.
 *  3. Peta sinonim kata sehari-hari yang terbatas (tembok→dinding,
 *     cat→pengecatan, cor→beton/pengecoran, ubin→keramik, dst.).
 *  4. Peringkat: skor kecocokan kata, lalu kesesuaian bidang proyek
 *     (proyek bangunan → Cipta Karya di atas Bina Marga/SDA; proyek
 *     infrastruktur/drainase membaliknya), lalu item berharga, lalu
 *     nama. Tidak ada item yang disembunyikan — hanya urutan berubah.
 *  5. Pembeda varian yang NYATA dari data item (tebal, mortar/campuran,
 *     fc' MPa, ukuran, kedalaman, cara kerja) untuk chip di baris
 *     picker — tidak ada label karangan; penanda "dipakai" hanya dari
 *     data (template / proyek aktif), dihitung pemanggil.
 */
import type { NationalAHSPItem, AHSPDomain } from '../../data/nationalCostDatabase/types';

/** Label pendek domain untuk chip baris picker. */
export const AHSP_DOMAIN_SHORT_LABELS: Record<AHSPDomain, string> = {
  CIPTA_KARYA: 'Cipta Karya',
  BINA_MARGA: 'Bina Marga',
  SUMBER_DAYA_AIR: 'SDA',
  SMKK: 'SMKK',
  CUSTOM: 'Custom',
};

/** Kata umum yang tidak membedakan item — dibuang dari kueri. */
const QUERY_STOPWORDS = new Set([
  'pekerjaan', 'yang', 'dan', 'atau', 'untuk', 'dengan', 'dari', 'di', 'ke',
  'pada', 'adalah', 'ini', 'itu', 'saya', 'mau', 'tolong', 'buat', 'bikin',
  'tambah', 'tambahkan', 'cari', 'item', 'rab', 'ahsp', 'harga', 'satuan',
  'volume', 'the', 'and', 'for', 'with', 'please', 'add', 'find',
]);

/** Pecah teks menjadi token kata/angka huruf kecil. */
export function tokenizeAhspText(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

const variantCache = new Map<string, Set<string>>();

/**
 * Himpunan varian batang kata (stem) satu token Bahasa Indonesia.
 * Mencakup token apa adanya + hasil lepas akhiran (-kan/-an/-i) +
 * hasil lepas awalan (peng-/pem-/pen-/pe-/meng-/mem-/men-/me-/ber-/
 * ter-/di-) dengan pemulihan nasal (pem- + vokal → p-, pen- + vokal
 * → t-, peng- + vokal → k-/g-/c- maupun tanpa pemulihan). Dua token
 * dianggap seakar bila himpunan variannya beririsan.
 */
export function ahspStemVariants(token: string): Set<string> {
  const cached = variantCache.get(token);
  if (cached) return cached;
  const out = new Set<string>();
  const addWithSuffixStrips = (base: string) => {
    if (!base) return;
    out.add(base);
    if (base.endsWith('kan') && base.length > 5) out.add(base.slice(0, -3));
    if (base.endsWith('an') && base.length > 4) out.add(base.slice(0, -2));
    if (base.endsWith('i') && base.length > 4) out.add(base.slice(0, -1));
  };
  addWithSuffixStrips(token);
  const t = token;
  const prefixes: Array<[string, (rest: string) => string[]]> = [
    ['peng', (r) => (/^[aeiou]/.test(r) ? [r, `k${r}`, `g${r}`, `c${r}`] : [r])],
    ['pem', (r) => (/^[aeiou]/.test(r) ? [`p${r}`] : [r])],
    ['pen', (r) => (/^[aeiou]/.test(r) ? [`t${r}`] : [r])],
    ['meng', (r) => (/^[aeiou]/.test(r) ? [r, `k${r}`, `g${r}`, `c${r}`] : [r])],
    ['mem', (r) => (/^[aeiou]/.test(r) ? [`p${r}`] : [r])],
    ['men', (r) => (/^[aeiou]/.test(r) ? [`t${r}`] : [r])],
    ['ber', (r) => [r]],
    ['ter', (r) => [r]],
    ['per', (r) => [r]],
    ['pe', (r) => [r]],
    ['me', (r) => [r]],
    ['di', (r) => [r]],
  ];
  for (const [prefix, restore] of prefixes) {
    if (t.startsWith(prefix) && t.length - prefix.length >= 3) {
      for (const cand of restore(t.slice(prefix.length))) addWithSuffixStrips(cand);
    }
  }
  variantCache.set(token, out);
  return out;
}

/**
 * Sinonim kata sehari-hari estimator → kata AHSP resmi. Kunci dan nilai
 * adalah batang kata; ekspansi diterapkan di sisi kueri (varian batang
 * nilai sinonim ikut dicocokkan). Peta terbatas dan disengaja kecil —
 * morfologi di atas menanggung sebagian besar variasi bentuk kata.
 */
export const AHSP_EVERYDAY_SYNONYMS: Record<string, string[]> = {
  tembok: ['dinding'],
  dinding: ['tembok'],
  cat: ['pengecatan', 'ecat'],
  cor: ['pengecoran', 'beton'],
  ngecor: ['pengecoran', 'beton'],
  ubin: ['keramik'],
  keramik: ['ubin'],
  gypsum: ['gipsum'],
  gipsum: ['gypsum'],
  plafon: ['langit'],
  langit: ['plafon'],
  listrik: ['elektrikal'],
  besi: ['tulangan', 'baja'],
  tulangan: ['besi'],
  pas: ['pasangan'],
  hebel: ['bata', 'ringan'],
  batako: ['batako'],
  spesi: ['mortar', 'campuran'],
  adukan: ['mortar', 'campuran'],
  semen: ['mortar'],
  gali: ['galian'],
  urug: ['urugan', 'timbunan'],
  timbun: ['timbunan', 'urugan'],
  bongkar: ['pembongkaran'],
  pasang: ['pasangan', 'pemasangan'],
  plester: ['plesteran'],
  aci: ['acian'],
  genteng: ['atap'],
  seng: ['atap', 'penutup'],
  kayu: ['kayu'],
  pipa: ['plumbing'],
  ledeng: ['plumbing', 'pipa'],
  wc: ['kloset'],
  kloset: ['wc'],
  wastafel: ['wastafel'],
  shower: ['shower'],
  pondasi: ['pondasi'],
  sloof: ['sloof'],
  kolom: ['kolom'],
  balok: ['balok'],
  dak: ['plat', 'lantai'],
  tangga: ['tangga'],
  pagar: ['pagar'],
  jalan: ['jalan', 'perkerasan'],
  aspal: ['aspal', 'perkerasan'],
  drainase: ['saluran', 'drainase'],
  saluran: ['drainase'],
  sungai: ['sungai'],
  jembatan: ['jembatan'],
  bowplank: ['bowplank', 'bouwplank'],
  bouwplank: ['bowplank'],
};

/** Token kueri efektif: tanpa stopword, tanpa token satuan/kuantitas murni. */
export function ahspQueryTokens(query: string): string[] {
  const tokens = tokenizeAhspText(query).filter(
    (t) => !QUERY_STOPWORDS.has(t) && !/^(m1|m2|m3|kg|ls|bh|unit|set|ttk|btg|zak)$/.test(t),
  );
  return [...new Set(tokens)];
}

/** Himpunan varian batang satu token kueri termasuk sinonimnya. */
function queryTokenVariants(token: string): Set<string> {
  const out = new Set<string>(ahspStemVariants(token));
  for (const syn of AHSP_EVERYDAY_SYNONYMS[token] ?? []) {
    for (const v of ahspStemVariants(syn)) out.add(v);
  }
  // Sinonim juga dicari lewat batang token (mis. "mengecat" → batang "ecat").
  for (const stem of ahspStemVariants(token)) {
    for (const syn of AHSP_EVERYDAY_SYNONYMS[stem] ?? []) {
      for (const v of ahspStemVariants(syn)) out.add(v);
    }
  }
  return out;
}

function tokenMatches(queryVariants: Set<string>, itemToken: string): boolean {
  for (const v of ahspStemVariants(itemToken)) {
    if (queryVariants.has(v)) return true;
  }
  return false;
}

/**
 * Urutan preferensi domain menurut jenis bangunan proyek. Proyek
 * bangunan (termasuk tidak diketahui) mendahulukan Cipta Karya;
 * infrastruktur/jalan mendahulukan Bina Marga; drainase/pesisir
 * mendahulukan SDA. Item Custom user selalu di dekat atas.
 */
export function ahspDomainPreference(buildingType?: string | null): AHSPDomain[] {
  const t = (buildingType || '').trim();
  const water: AHSPDomain[] = ['SUMBER_DAYA_AIR', 'BINA_MARGA', 'CIPTA_KARYA', 'CUSTOM', 'SMKK'];
  const infra: AHSPDomain[] = ['BINA_MARGA', 'SUMBER_DAYA_AIR', 'CIPTA_KARYA', 'CUSTOM', 'SMKK'];
  const building: AHSPDomain[] = ['CIPTA_KARYA', 'CUSTOM', 'SMKK', 'BINA_MARGA', 'SUMBER_DAYA_AIR'];
  if (['Drainase & Sanitasi', 'Pelabuhan & Pesisir', 'Pertanian & Perkebunan', 'Landscape & Kawasan'].includes(t)) return water;
  if (['Infrastruktur', 'Jembatan & Struktur Khusus', 'Pekerjaan Tanah', 'Pondasi & Geoteknik', 'Demolisi & Rekonstruksi'].includes(t)) return infra;
  return building;
}

export interface AhspSearchOptions {
  buildingType?: string | null;
  /** Kode AHSP rekomendasi template bangunan (penanda data, bukan karangan). */
  recommendedCodes?: ReadonlySet<string>;
  /** Kode AHSP yang sudah dipakai item RAB proyek aktif. */
  inProjectCodes?: ReadonlySet<string>;
}

export interface AhspSearchHit {
  item: NationalAHSPItem;
  score: number;
  matchedTokens: number;
}

function scoreItem(
  item: NationalAHSPItem,
  queryTokens: string[],
  queryVariantSets: Set<string>[],
  rawQuery: string,
  opts: AhspSearchOptions,
): AhspSearchHit {
  const nameTokens = tokenizeAhspText(item.name);
  const metaTokens = tokenizeAhspText(
    `${item.category || ''} ${item.subDomain || ''} ${item.subCategory || ''} ${item.sourceDocument || ''}`,
  );
  const codeLower = (item.code || '').toLowerCase();
  const standardLower = (item.standardCode || '').toLowerCase();
  let score = 0;
  let matched = 0;
  // Kueri berbentuk kode ("3.6.1.10", "A.3.02") dicocokkan utuh ke
  // kode — token angka hasil pemecahan titik tidak boleh mengalahkan
  // item berkode persis.
  const rawLower = rawQuery.trim().toLowerCase();
  let codeExact = false;
  if (rawLower.length >= 3 && /[0-9]/.test(rawLower) && /^[a-z0-9.()]+$/.test(rawLower)) {
    if (codeLower === rawLower || standardLower === rawLower) { score += 60; codeExact = true; }
    else if (codeLower.startsWith(rawLower) || (standardLower && standardLower.startsWith(rawLower))) { score += 30; codeExact = true; }
    else if (codeLower.includes(rawLower)) score += 15;
  }
  const matchedNamePositions: number[] = [];
  queryTokens.forEach((qt, idx) => {
    const variants = queryVariantSets[idx];
    let best = 0;
    if (qt.length >= 2 && (codeLower.includes(qt) || (standardLower && standardLower.includes(qt)))) best = Math.max(best, 6);
    // Kecocokan nama diberi bonus posisi: kata kerja pembuka nama AHSP
    // ("Penggalian 1 m3 tanah...") adalah identitas itemnya, sehingga
    // "galian tanah" tidak kalah oleh "urukan kembali galian tanah"
    // yang memuat kedua kata secara persis di tengah nama.
    const exactIdx = nameTokens.indexOf(qt);
    const variantIdx = exactIdx === -1 ? nameTokens.findIndex((nt) => tokenMatches(variants, nt)) : -1;
    if (exactIdx !== -1) { best = Math.max(best, 4 + (exactIdx === 0 ? 3 : exactIdx <= 2 ? 1.5 : 0)); matchedNamePositions.push(exactIdx); }
    else if (variantIdx !== -1) { best = Math.max(best, 3 + (variantIdx === 0 ? 3 : variantIdx <= 2 ? 1.5 : 0)); matchedNamePositions.push(variantIdx); }
    else if (metaTokens.includes(qt)) best = Math.max(best, 2);
    else if (metaTokens.some((mt) => tokenMatches(variants, mt))) best = Math.max(best, 1.5);
    if (best > 0) matched += 1;
    score += best;
  });
  // Bonus frasa utuh (kueri lama yang sudah persis tetap menang) —
  // sengaja lebih kecil dari bonus bidang proyek di bawah agar item
  // sungai berfrasa persis tidak mengubur item bangunan yang benar.
  const phrase = rawQuery.trim().toLowerCase();
  if (phrase.length >= 4 && item.name.toLowerCase().includes(phrase)) {
    // Frasa di awal nama = identitas item; frasa di tengah nama
    // (mis. "urukan kembali galian tanah") hanya objek pekerjaan lain.
    const phraseStart = nameTokens.findIndex(
      (_, i) => queryTokens.every((qt, j) => nameTokens[i + j] === qt),
    );
    score += phraseStart !== -1 && phraseStart <= 1 ? 4 : phraseStart !== -1 && phraseStart <= 3 ? 1 : 0;
  }
  // Bonus kedekatan: token kueri yang berdekatan di nama ("penggalian
  // 1 m3 tanah biasa") lebih relevan daripada yang berjauhan
  // ("penggalian 1 m3 cadas atau tanah keras").
  for (let i = 1; i < matchedNamePositions.length; i++) {
    const dist = Math.abs(matchedNamePositions[i] - matchedNamePositions[i - 1]);
    score += Math.max(0, 2.5 - (dist - 1) * 0.75);
  }
  // Identitas pekerjaan (B1, 2026-12-03): kata pertama nama AHSP adalah
  // kata kerja pekerjaannya ("Pemasangan 1 m2 dinding bata…"). Bila kata
  // pertama itu seakar dengan token kueri mana pun, item adalah
  // pekerjaan yang dicari — bukan pekerjaan lain yang sekadar menyebut
  // frasa kueri sebagai objek ("Bongkaran 1 m3 pasangan bata merah…"
  // untuk kueri "pasangan bata"). Bonus identitas + penalti kata kerja
  // pembongkaran tanpa niat bongkar di kueri.
  const firstToken = nameTokens[0] ?? '';
  const firstIsIdentity = queryVariantSets.some((vs) => tokenMatches(vs, firstToken));
  if (firstIsIdentity) score += 3;
  const removalStems = new Set(['bongkar', 'bongkaran', 'pembongkaran', 'demolisi', 'roboh', 'perobohan']);
  const queryHasRemoval = queryTokens.some((qt) => [...ahspStemVariants(qt)].some((v) => removalStems.has(v)));
  if (!queryHasRemoval && [...ahspStemVariants(firstToken)].some((v) => removalStems.has(v))) {
    score -= 4;
  }
  // Kode persis = kecocokan penuh (token angka kueri kode tidak boleh
  // membuat item berkode persis gugur dari pool AND).
  if (codeExact) matched = queryTokens.length;
  score += matched * 2;
  if (opts.recommendedCodes?.has(item.code)) score += 1.5;
  if (opts.inProjectCodes?.has(item.code)) score += 1;
  return { item, score, matchedTokens: matched };
}

/**
 * Cari + peringkat item AHSP untuk picker. Kueri kosong mengembalikan
 * daftar apa adanya (perilaku lama). Kueri berisi: hanya item dengan
 * SEMUA token cocok yang tampil; bila tidak ada, item dengan sebagian
 * token cocok tampil berperingkat (tidak pernah kosong selama ada
 * kecocokan). Urutan akhir: skor, preferensi domain proyek, item
 * berharga, nama.
 */
export function searchAhspItems(
  items: NationalAHSPItem[],
  query: string,
  opts: AhspSearchOptions = {},
): NationalAHSPItem[] {
  const queryTokens = ahspQueryTokens(query);
  if (queryTokens.length === 0) return items;
  const variantSets = queryTokens.map(queryTokenVariants);
  const hits = items
    .map((item) => scoreItem(item, queryTokens, variantSets, query, opts))
    .filter((h) => h.matchedTokens > 0);
  const full = hits.filter((h) => h.matchedTokens === queryTokens.length);
  const pool = full.length > 0 ? full : hits;
  const pref = ahspDomainPreference(opts.buildingType);
  const prefRank = (d: AHSPDomain) => {
    const i = pref.indexOf(d);
    return i === -1 ? pref.length : i;
  };
  // Bonus bidang proyek masuk ke skor (bukan hanya pemutus seri):
  // bukti live menunjukkan item rumah terkubur ±urutan 30 di antara
  // item sungai yang skor katanya sedikit lebih tinggi.
  const DOMAIN_BONUS = [6, 3, 1.5, 0, -1.5];
  const effectiveScore = (h: AhspSearchHit) => h.score + (DOMAIN_BONUS[prefRank(h.item.domain)] ?? 0);
  pool.sort((a, b) => {
    const ds = effectiveScore(b) - effectiveScore(a);
    if (ds !== 0) return ds;
    const dp = prefRank(a.item.domain) - prefRank(b.item.domain);
    if (dp !== 0) return dp;
    const pa = a.item.unitPrice != null && a.item.unitPrice > 0 ? 0 : 1;
    const pb = b.item.unitPrice != null && b.item.unitPrice > 0 ? 0 : 1;
    if (pa !== pb) return pa - pb;
    // Pemutus seri terakhir: urutan katalog resmi (kode menaik) —
    // AHSP mencetak varian umum sebelum varian khusus (tanah biasa
    // 1.2.1 sebelum cadas 1.2.4), jadi urutan kode adalah urutan
    // kekhususan sumber, bukan urutan abjad nama.
    return a.item.code.localeCompare(b.item.code, undefined, { numeric: true });
  });
  return pool.map((h) => h.item);
}

/**
 * Pembeda varian yang benar-benar ada di data item (nama resmi):
 * tebal, mortar/campuran, fc' MPa, mutu beton, ukuran, kedalaman,
 * rentang volume, cara kerja, diameter, beda tinggi. Maks 4 chip,
 * urutan tetap. Item tanpa pembeda terbaca mengembalikan [] —
 * pemanggil menampilkan domain + satuan + harga yang sudah ada.
 */
export function extractAhspDifferentiators(item: Pick<NationalAHSPItem, 'name'>): string[] {
  const name = item.name || '';
  const chips: string[] = [];
  const push = (label: string) => {
    const clean = label.replace(/\s+/g, ' ').trim();
    if (clean && !chips.includes(clean) && chips.length < 4) chips.push(clean);
  };
  const tebal = name.match(/tebal\s+(1\/2\s*batu|1\s*batu|[0-9]+(?:[.,][0-9]+)?\s*(?:cm|mm|m)?)/i);
  if (tebal) push(`Tebal ${tebal[1]}`);
  const mortar = name.match(/mortar\s+tipe\s*([A-Za-z])/i);
  if (mortar) push(`Mortar tipe ${mortar[1].toUpperCase()}`);
  const campuran = name.match(/(1SP\s*:\s*[0-9]+PP|1\s*:\s*[0-9]+(?:\s*:\s*[0-9]+)?)/i);
  if (campuran && !mortar) push(`Campuran ${campuran[1].replace(/\s+/g, ' ')}`);
  else if (campuran && mortar) push(`Setara ${campuran[1].replace(/\s+/g, ' ')}`);
  const fc = name.match(/fc[’']\s*([0-9]+(?:[.,][0-9]+)?)\s*MPa/i);
  if (fc) push(`fc' ${fc[1]} MPa`);
  const mutu = name.match(/\bK[-\s]?([0-9]{3})\b/);
  if (mutu) push(`Beton K-${mutu[1]}`);
  const ukuran = name.match(/([0-9]+(?:[.,][0-9]+)?\s*[x×]\s*[0-9]+(?:[.,][0-9]+)?(?:\s*[x×]\s*[0-9]+(?:[.,][0-9]+)?)?)/);
  if (ukuran) push(`Ukuran ${ukuran[1].replace(/\s+/g, '')}`);
  const dalam = name.match(/sedalam\s+([^,]+?)(?:\s+untuk|\s+secara|,|$)/i);
  if (dalam) push(`Kedalaman ${dalam[1].trim()}`);
  const vol = name.match(/volume\s+([^,]+?)(?:\s+secara|,|$)/i);
  if (vol) push(`Volume ${vol[1].trim()}`);
  const beda = name.match(/beda\s+tinggi\s+([^,]+?)(?:\s+Harga|,|$)/i);
  if (beda) push(`Beda tinggi ${beda[1].trim()}`);
  const dia = name.match(/dia\.?\s*([≥<>]?\s*[0-9]+\s*mm)/i);
  if (dia) push(`Dia. ${dia[1].replace(/\s+/g, ' ')}`);
  const cara = name.match(/secara\s+(semi\s+mekanis|mekanis|manual)/i);
  if (cara) push(`Cara ${cara[1].toLowerCase()}`);
  return chips;
}
