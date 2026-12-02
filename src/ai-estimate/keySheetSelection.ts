/**
 * JALUR C — SELEKSI KEY-SHEET "BACA SEMUA GAMBAR KERJA"
 * ======================================================
 * Program: EZRAB-DED-FIX-2026-11-30 (keputusan owner 2026-12-01 00:12 +
 * 00:13 + 00:14). Desain: work/keysheet-design.md §3 (algoritma) + §5.4
 * (rumus kalkulator biaya).
 *
 * FUNGSI MURNI — tanpa I/O, tanpa LLM, tanpa state global. Deterministik:
 * input yang sama selalu menghasilkan output yang sama. Diuji terhadap
 * 229 halaman fixture nyata (work/keysheet-data/*-full.json + GT di
 * work/keysheet-data/adjudication.json): verdict 229/229, lantai 35/35
 * + 1 ambigu, disiplin 227/229 (2 lembar campuran atap/kuda-kuda yang
 * diperdebatkan — tetap dibaca, hanya ember kuotanya yang bisa
 * diperdebatkan).
 *
 * YANG SENGAJA TIDAK ADA: parameter `budget` / `maxPages`. Tidak ada
 * pemotongan diam-diam. Satu-satunya pembatas adalah biaya (token/kredit)
 * yang dikendalikan lewat estimasi di muka + ambang peringatan +
 * konfirmasi user (CREDIT_CONFIRM_THRESHOLD_CREDITS) — BUKAN lewat
 * pemotongan halaman.
 *
 * `drawingType` TIDAK dibaca oleh selectKeySheets (keandalan terukur
 * 42,8% exact — desain §1.2). Seleksi didasarkan pada judul + teks +
 * sinyal struktural (nomor gambar, pembatas disiplin, daftar isi).
 */

import type { DedPageInfo } from '../ded-rab-v3/types';

// ---------------------------------------------------------------------------
// 1. KONTRAK (§3.1)
// ---------------------------------------------------------------------------

export type KeySheetVerdict = 'VISION' | 'TEXT' | 'EXCLUDE';

export type KeySheetDiscipline = 'ARSITEKTUR' | 'STRUKTUR' | 'MEP' | 'SITEWORK' | 'LAIN';

export interface KeySheetSelection {
  /** Dibaca penuh: nativeText + PNG (readPage). Urutan dokumen (pageNumber menaik). */
  vision: DedPageInfo[];
  /** Teks native masuk konteks sintesis/inventaris, TANPA vision call. */
  textOnly: DedPageInfo[];
  /** Jangan dibaca sama sekali, beserta alasannya. */
  excluded: Array<{ page: DedPageInfo; reason: string }>;
  /** Lantai -> nomor halaman denah (pelaporan cakupan, bukan urutan baca). */
  floors: Map<number, number[]>;
  /** Disiplin -> nomor halaman VISION (pelaporan kuota, bukan pemotongan). */
  disciplines: Record<KeySheetDiscipline, number[]>;
  /** Halaman yang lantainya ambigu label-vs-urutan (mis. Ibu Dida hlm 12:
   * label lembar L1, urutan menyiratkan L2). Lantai label tetap tercatat
   * di `floors`; halaman ini ditandai `L?` + warning. */
  ambiguousFloors: number[];
  /** Peringatan cakupan, mis. "MEP: 0 halaman terbaca". */
  warnings: string[];
}

export interface CostEstimate {
  visionPages: number;
  textOnlyPages: number;
  excludedPages: number;
  /** Token input teks (estimasi, asumsi A1: 1 token ≈ 4 karakter). TANPA token gambar. */
  inputTokensEst: number;
  /** Token gambar vision — null = BELUM TERUKUR (A4). JANGAN diisi 0 atau karangan. */
  imageTokensEst: number | null;
  /** Token terbobot (input×1 + output×3): lantai (output 0) dan plafon (output = maxTokens). */
  weightedFloor: number;
  weightedCeil: number;
  /** Kredit = max(1, ceil(tokenTerbobot / 200)). Rentang, bukan satu angka. */
  creditsFloor: number;
  creditsCeil: number;
  /** true bila komponen harga (panggilan estimatePricesWithAI) TIDAK termasuk
   * karena jumlah item inventaris belum diketahui pra-run — "komponen harga
   * menyusul sesudah inventaris terbentuk". */
  priceComponentExcluded: boolean;
  timeBoundsSec: {
    /** Durasi render terukur (ms) bila diukur pemanggil, else 0. */
    renderMeasuredMs: number;
    /** Batas atas durasi readPage sekuensial: 40 dtk × halaman VISION. */
    readPageWorstSec: number;
    /** Batas atas bila tiap halaman retry 3×. */
    readPageWorstRetrySec: number;
  };
  /** Asumsi A1–A5 yang ditampilkan bersama angka. */
  assumptions: string[];
}

/** Jumlah konteks terstruktur yang memengaruhi ukuran prompt sintesis/inventaris.
 * Pra-run nilainya belum diketahui (default 0); pasca-readPage diisi dari
 * konteks nyata (rooms/schedules/materials/drawings) untuk koreksi estimasi. */
export interface KeySheetCostCounts {
  rooms?: number;
  schedules?: number;
  materials?: number;
  elements?: number;
}

// ---------------------------------------------------------------------------
// 2. KONSTANTA RUMUS (§5.4) + AMBANG PERINGATAN (§5.5)
// ---------------------------------------------------------------------------

/** Ambang peringatan kredit (§5.5) — REKOMENDASI DESAIN (O-1), masih menunggu
 * ratifikasi owner. Dasar: 2× kalibrasi "DED menengah ±750 kredit" (Amendemen
 * v1.1) dan 15% pool Professional 10.000 kredit/bulan. BUKAN batas keras:
 * konfirmasi "ya" = baca semua. */
export const CREDIT_CONFIRM_THRESHOLD_CREDITS = 1500;

/** 1 kredit = 200 token terbobot (Amendemen v1.1, LOCKED_OWNER). */
export const TOKENS_PER_CREDIT = 200;
/** Bobot output 3× (nilai interim — rasio provider nyata belum terverifikasi). */
export const OUTPUT_TOKEN_WEIGHT = 3;
/** A1: 1 token ≈ 4 karakter (teks campur Indonesia/Inggris, ±~25%). */
export const CHARS_PER_TOKEN = 4;

/** Karakter tetap per panggilan readPage: template 2.881 + system 116 + judul/skala ~40. */
export const READ_PAGE_FIXED_CHARS = 3037;
/** Batas potong nativeText per halaman readPage. */
export const READ_PAGE_TEXT_CAP_CHARS = 3000;
/** maxTokens readPage / synthesize / prices (default klien bila tidak ditulis). */
export const READ_PAGE_MAX_OUTPUT_TOKENS = 4000;
export const SYNTH_MAX_OUTPUT_TOKENS = 4000;
export const INVENTORY_MAX_OUTPUT_TOKENS = 12000;
export const PRICE_MAX_OUTPUT_TOKENS = 4000;
/** Timeout readPage per halaman (40 dtk) + retry maks 3× (AI_CLIENT_MAX_ATTEMPTS). */
export const READ_PAGE_TIMEOUT_SEC = 40;
export const READ_PAGE_MAX_ATTEMPTS = 3;

const SYNTH_FIXED_CHARS = 1986;
const SYNTH_PER_PAGE_CHARS = 60;
const SYNTH_PER_ROOM_CHARS = 70;
const SYNTH_ROOMS_CAP = 20;
const SYNTH_PER_SCHEDULE_CHARS = 70;
const SYNTH_PER_MATERIAL_CHARS = 80;
const SYNTH_MATERIALS_CAP = 15;

const INVENTORY_FIXED_CHARS = 2659;
const INVENTORY_PER_PAGE_CHARS = 55;
const INVENTORY_PER_ELEMENT_CHARS = 110;
const INVENTORY_ELEMENTS_CAP = 120;

const PRICE_FIXED_CHARS = 1452;
const PRICE_PER_ITEM_CHARS = 200;

export const COST_ASSUMPTIONS: string[] = [
  'A1 — 1 token ≈ 4 karakter (aturan praktis umum, bukan pengukuran provider; token aktual bisa menyimpang ±~25%).',
  'A2 — token cached = 0 (tidak ada prompt caching yang terhubung).',
  'A3 — token output belum terukur: rentang memakai lantai 0 dan plafon maxTokens kode (4.000/4.000/12.000/4.000).',
  'A4 — BELUM TERMASUK token gambar vision (belum terukur; besarnya baru diketahui dari usage live pertama).',
  'A5 — 1 attempt (tanpa retry; tiap retry melipatgandakan biaya panggilan itu, maks 3×).',
  'Tidak ada angka rupiah sampai tarif model diratifikasi (D5/M-14) — kredit + token saja.',
];

// ---------------------------------------------------------------------------
// 3. NORMALISASI + KLASIFIKASI PER LEMBAR (§3.2–§3.3)
// ---------------------------------------------------------------------------

/** Lipat whitespace ke satu spasi + lowercase (sama seperti adjudikator). */
export function normalizeSheetText(s: string | undefined | null): string {
  return (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface SheetClassification {
  verdict: KeySheetVerdict;
  reason: string;
}

/**
 * Aturan EXCLUDE E1–E6 (cek berurutan; aturan pertama yang cocok menang),
 * lalu TEXT T1, lalu VISION. Daftar EXCLUDE ini FINAL untuk program ini —
 * kategori "dan sejenisnya" dari keputusan owner dipetakan eksplisit ke
 * E1–E6; kategori baru hanya ditambah sebagai E7 dengan bukti, jangan
 * perluas E1–E6 secara diam-diam.
 */
export function classifySheet(page: DedPageInfo, totalPages: number): SheetClassification {
  const title = normalizeSheetText(page.drawingTitle);
  const text = normalizeSheetText(page.nativeText);
  const joined = `${title} ${text}`;
  const textLen = (page.nativeText || '').length;

  // E1 — Daftar isi / daftar gambar.
  if (/\bdaftar\s+(gambar|isi)\b/.test(joined)) {
    return { verdict: 'EXCLUDE', reason: 'TOC: daftar gambar/isi' };
  }
  // E2 — Kata pengantar / pengesahan / pustaka (pertahanan untuk dokumen baru).
  if (/\bkata pengantar\b|\blembar pengesahan\b|\bpengesahan\b|\bdaftar pustaka\b/.test(joined)) {
    return { verdict: 'EXCLUDE', reason: 'front-matter' };
  }
  // E3 — Cover (halaman 1). Jalan hlm 1 mengandung `situasi` sehingga TIDAK
  // di-exclude — benar: itu site plan, bukan cover.
  if (
    page.pageNumber === 1 &&
    textLen < 200 &&
    /gambar kerja|desain|cover|proyek/.test(joined) &&
    !/\bdenah\b|\btampak\b|\bpotongan\b|\bdetail\b|\bsituasi\b|\bpondasi\b|\bstruktur\b|\binstalasi\b/.test(joined)
  ) {
    return { verdict: 'EXCLUDE', reason: 'cover p1' };
  }
  // E4 — Cover tanpa teks (awal/akhir dokumen). Lembar TENGAH tanpa teks TIDAK
  // di-exclude: bisa jadi gambar hasil scan/raster — dibaca vision (§3.6c).
  if (textLen === 0 && (page.pageNumber <= 2 || page.pageNumber >= totalPages)) {
    return { verdict: 'EXCLUDE', reason: 'zero-text first/last (cover)' };
  }
  // E5 — Pembatas disiplin. WAJIB deduplikasi kata ganda dulu (teks CAD
  // menduplikasi tiap kata: "GAMBAR GAMBAR ARSITEKTUR ARSITEKTUR").
  const uniq = [...new Set(text.split(' ').filter((w) => w && w !== 'gambar'))].join(' ');
  if (
    textLen <= 80 &&
    /^(arsitektur|struktur|mep|mekanikal\s*&\s*elektrikal|elektrikal|plumbing|sipil)$/.test(uniq)
  ) {
    return { verdict: 'EXCLUDE', reason: 'divider' };
  }
  // E6 — Perspektif 3D (bukan layout). "DETAIL 3D ..." mengandung `detail`
  // sehingga TIDAK di-exclude — dibaca sebagai detail.
  if (/\bperspektif\s*3d\b/.test(joined) && !/\bdenah\b|\btampak\b|\bpotongan\b|\bdetail\b/.test(joined)) {
    return { verdict: 'EXCLUDE', reason: 'perspektif 3D, bukan layout' };
  }
  // T1 — Lembar spesifikasi / RKS / perhitungan teknis (TEXT-only).
  if (/\bspesifikasi\b|\brks\b|\bperhitungan teknis\b/.test(joined)) {
    // §3.3: teks lembar TEXT ternyata kosong -> EXCLUDE (tidak ada isi).
    // Kasus ini tidak muncul di 6 PDF audit.
    if (textLen === 0) {
      return { verdict: 'EXCLUDE', reason: 'spec-kosong' };
    }
    return { verdict: 'TEXT', reason: 'spec/calc sheet' };
  }
  return { verdict: 'VISION', reason: 'gambar kerja' };
}

// ---------------------------------------------------------------------------
// 4. DETEKSI LANTAI (§3.4)
// ---------------------------------------------------------------------------

export interface FloorDetection {
  floor: number | null;
  /** Regex mana yang cocok (untuk diagnosis; null bila tidak terdeteksi). */
  via: string | null;
}

// F1–F4 desain §3.4, dengan DUA koreksi batas kata terhadap regex harfiah
// adjudikator (keduanya terbukti dari fixture, keduanya mempertahankan
// 35/35 — lihat suite):
//  - F2 memakai leading `\b` (teks desain sudah mengklaimnya — "memerlukan
//    batas kata \b sebelum lt" — tapi regex adjudikator tidak memilikinya;
//    tanpanya "ALT 2" ikut cocok).
//  - F4 memakai trailing `\b` (F1–F3 sudah memilikinya; tanpanya dimensi
//    "LANTAI 120" pada Type 36 hlm 6 cocok sebagai lantai 1 — angka "1"
//    itu awal dari "120", bukan nomor lantai).
const FLOOR_REGEXES: RegExp[] = [
  /denah(?:\s+\w+){0,3}?\s+lantai\s*0?([1-9])\b/,
  /\blt\.?\s*0?([1-9])\b/,
  /\bl\.\s*0?([1-9])\b/,
  /lantai\s*0?([1-9])\b(?!\s*%)/,
];

/**
 * Deteksi lantai denah — judul dulu, lalu teks; regex pertama yang cocok
 * menang (F1–F4). Yang TIDAK dideteksi (jujur): lantai dari elevasi saja
 * (mis. "+7.40" = Lt 3 — itu penalaran elevasi, bukan regex; dicatat null
 * + halaman tetap dibaca). Dokumen 1 lantai memang tidak punya penanda
 * lantai — `floors` kosong dan itu BENAR, bukan kegagalan.
 */
export function detectFloor(page: DedPageInfo): FloorDetection {
  const title = normalizeSheetText(page.drawingTitle);
  const text = normalizeSheetText(page.nativeText);
  for (const src of [title, text]) {
    for (const re of FLOOR_REGEXES) {
      const m = src.match(re);
      if (m) return { floor: parseInt(m[1], 10), via: String(re).slice(0, 40) };
    }
  }
  return { floor: null, via: null };
}

// ---------------------------------------------------------------------------
// 5. DISIPLIN (§3.5 — PELAPORAN KUOTA, BUKAN PEMOTONGAN)
// ---------------------------------------------------------------------------

/**
 * Pulihkan judul efektif bila drawingTitle generik ("Lembar Gambar N",
 * "GAMBAR JUDUL GAMBAR", "GAMBAR PROTOTIPE", "DETAIL C", ...): (a) pola
 * `NAMA GAMBAR <…>`, atau (b) frasa gambar TERAKHIR berbentuk
 * `(denah|tampak|potongan|detail) …` di teks — blok judul duduk di akhir teks.
 */
export function effectiveTitle(page: DedPageInfo): string {
  const t = normalizeSheetText(page.drawingTitle);
  if (
    /^(lembar gambar \d+|gambar\s*\/?\s*judul gambar|gambar prototipe|gambar\s*\/?\s*gambar|gambar\s*\/?\s*nama siswa|detail\s+[a-z0-9][\s-]?[a-z0-9]?)$/.test(
      t,
    )
  ) {
    const text = normalizeSheetText(page.nativeText);
    const m = text.match(/nama gambar\s+([^\n]{3,60})/);
    if (m) return m[1].trim();
    const all = [...text.matchAll(/(denah|tampak|potongan|detail)\s+[a-z0-9][a-z0-9 .&'/-]{2,40}/g)];
    if (all.length) return all[all.length - 1][0].trim();
  }
  return t;
}

function sheetCodeDiscipline(page: DedPageInfo): KeySheetDiscipline | null {
  const m = normalizeSheetText(page.nativeText).match(/\b(ars|str|mep|a|s|m)[- ]?\d{2}\b/);
  if (!m) return null;
  const c = m[1];
  if (c === 'str' || c === 's') return 'STRUKTUR';
  if (c === 'mep' || c === 'm') return 'MEP';
  return 'ARSITEKTUR';
}

/**
 * Disiplin lembar — judul didahulukan atas isi (pelajaran §1: kata elemen di
 * dalam potongan/denah tidak menentukan disiplin lembar). Dipakai HANYA untuk
 * pelaporan kuota; TIDAK PERNAH menjadi alasan membuang halaman.
 * `section` = disiplin dari pembatas terakhir (E5) — konteks seksi.
 */
export function disciplineForPage(page: DedPageInfo, section: KeySheetDiscipline | null): KeySheetDiscipline {
  const title = effectiveTitle(page);
  const text = normalizeSheetText(page.nativeText);
  const body = text.replace(/\b[a-z]{2,4}-\d+\b/g, ' ');
  const MEP_T =
    /air bersih|air kotor|listrik|elektrikal|instalasi|penerangan|septi[ck]|sumur resapan|bak kontrol|ruang pompa|pompa|drainase|pipa|plumbing|sanitair|titik lampu|grounding|arde|persampahan|air hujan|air minum|air limbah/;
  const STR_T =
    /pondasi|sloof|kolom|balok|pelat|plat lantai|footplat|footplate|ring\s?balok|ringbalk|struktur|tulangan|kuda-kuda|rangka atap|gording|sambungan atap|slab|\bfp\d+\b/;
  const SITE_T = /\bjalan\b|jembatan|gorong|\baspal\b|lapen|sirtu|\bsituasi\b|profil memanjang|potongan melintang/;

  // 1. Judul potongan/tampak -> ARSITEKTUR, kecuali kata MEP/struktur.
  if (/potongan|tampak/.test(title)) {
    if (MEP_T.test(title)) return 'MEP';
    if (/struktur/.test(title)) return 'STRUKTUR';
    return 'ARSITEKTUR';
  }
  // 2. Kata SITE / MEP / STRUKTUR di judul.
  if (SITE_T.test(title)) return 'SITEWORK';
  if (MEP_T.test(title)) return 'MEP';
  if (STR_T.test(title)) return 'STRUKTUR';
  // 3. Isi (body, tanpa kode lembar): >=2 kata kunci disiplin berbeda ->
  // disiplin mayoritas; atau 1 kata kunci bila judulnya `detail ...`.
  const strong = [
    'pondasi', 'sloof', 'kolom', 'balok', 'pelat', 'footplat', 'footplate', 'ringbalk',
    'tulangan', 'kuda-kuda', 'rangka atap', 'gording', 'slab',
    'air bersih', 'air kotor', 'listrik', 'elektrikal', 'septik', 'pompa',
    'drainase', 'pipa', 'instalasi', 'sumur resapan', 'bak kontrol',
  ];
  const hits = new Set(strong.filter((k) => body.includes(k)));
  if (hits.size >= 2 || (hits.size >= 1 && /^detail\b/.test(title))) {
    const mepHits = [...hits].filter((k) =>
      /air|listrik|elektrikal|septik|pompa|drainase|pipa|instalasi|sumur|bak kontrol/.test(k),
    ).length;
    const strHits = hits.size - mepHits;
    if (mepHits > strHits) return 'MEP';
    if (strHits > mepHits) return 'STRUKTUR';
  }
  // 4. Nomor gambar "22/S/..." -> STRUKTUR, "40/M/..." -> MEP, "13/A/..." -> ARSITEKTUR.
  const numM = text.match(/\b\d+\/([ASM])\//);
  if (numM) return numM[1] === 'S' ? 'STRUKTUR' : numM[1] === 'M' ? 'MEP' : 'ARSITEKTUR';
  // 5. Konteks seksi (pembatas E5 terakhir).
  if (section) return section;
  // 6. Judul eksplisit denah/detail/... tanpa kata kunci -> ARSITEKTUR.
  if (/^(denah|detail|tampak|potongan)\b/.test(title)) return 'ARSITEKTUR';
  // 7. Sinyal SITEWORK di isi.
  if (/aspal|gorong|jembatan|lapen|sirtu|\bsituasi\b|potongan melintang|profil memanjang/.test(body)) {
    return 'SITEWORK';
  }
  // 8. Kode lembar sebagai cadangan terakhir (wajib sesudah langkah 6-7,
  // karena kode bisa menyesatkan — "MEP-09" pada "DENAH TANGGA").
  const code = sheetCodeDiscipline(page);
  if (code) return code;
  return 'ARSITEKTUR';
}

// ---------------------------------------------------------------------------
// 6. SELEKSI (§3.1–§3.7)
// ---------------------------------------------------------------------------

function sectionFromDivider(page: DedPageInfo): KeySheetDiscipline {
  const t = normalizeSheetText(page.nativeText);
  if (/struktur/.test(t)) return 'STRUKTUR';
  if (/mep|elektrikal|mekanikal/.test(t)) return 'MEP';
  return 'ARSITEKTUR';
}

/**
 * Ambigu label-vs-urutan: dalam satu run halaman berurutan dengan judul
 * lembar yang sama, bila lantai terdeteksi suatu halaman menduplikasi lantai
 * halaman sebelumnya SEMENTARA halaman berikutnya di run yang sama punya
 * lantai yang LEBIH TINGGI, halaman tengah itu ambigu (labelnya bertentangan
 * dengan urutan dokumen — dokumennya sendiri inkonsisten, mis. Ibu Dida
 * hlm 12: label "LANTAI 1" di antara Lt 1 (hlm 11) dan Lt 3 (hlm 13)).
 * Lantai label tetap dipakai di `floors`; halaman ditandai `L?` + warning.
 * Aturan ini TIDAK menebak urutan — hanya menandai konfliknya.
 */
function findAmbiguousFloorPages(
  visionInDocOrder: DedPageInfo[],
  floorByPage: Map<number, number>,
): number[] {
  const ambiguous: number[] = [];
  let run: DedPageInfo[] = [];
  const flush = (group: DedPageInfo[]) => {
    const withFloor = group.filter((p) => floorByPage.has(p.pageNumber));
    for (let i = 0; i < withFloor.length; i++) {
      const f = floorByPage.get(withFloor[i].pageNumber)!;
      const earlierDup = withFloor.slice(0, i).some((q) => floorByPage.get(q.pageNumber) === f);
      const laterGreater = withFloor.slice(i + 1).some((q) => floorByPage.get(q.pageNumber)! > f);
      if (earlierDup && laterGreater) ambiguous.push(withFloor[i].pageNumber);
    }
  };
  for (const p of visionInDocOrder) {
    const title = normalizeSheetText(p.drawingTitle);
    if (run.length > 0 && normalizeSheetText(run[run.length - 1].drawingTitle) !== title) {
      flush(run);
      run = [];
    }
    run.push(p);
  }
  if (run.length > 0) flush(run);
  return ambiguous;
}

export function selectKeySheets(pages: DedPageInfo[]): KeySheetSelection {
  // Urutan akhir halaman terpilih = urutan dokumen (pageNumber menaik).
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const totalPages = sorted.length > 0 ? Math.max(...sorted.map((p) => p.pageNumber)) : 0;

  const vision: DedPageInfo[] = [];
  const textOnly: DedPageInfo[] = [];
  const excluded: Array<{ page: DedPageInfo; reason: string }> = [];
  const disciplines: Record<KeySheetDiscipline, number[]> = {
    ARSITEKTUR: [],
    STRUKTUR: [],
    MEP: [],
    SITEWORK: [],
    LAIN: [],
  };
  const floorByPage = new Map<number, number>();
  let section: KeySheetDiscipline | null = null;

  for (const p of sorted) {
    const c = classifySheet(p, totalPages);
    if (c.verdict === 'EXCLUDE') {
      excluded.push({ page: p, reason: c.reason });
      // Pembatas disiplin yang di-exclude TETAP dicatat sebagai penanda
      // seksi untuk discipline() halaman-halaman sesudahnya.
      if (c.reason === 'divider') section = sectionFromDivider(p);
      continue;
    }
    if (c.verdict === 'TEXT') {
      textOnly.push(p);
      continue;
    }
    vision.push(p);
    // Peta lantai = nomor halaman DENAH berlantai. Potongan/tampak TIDAK
    // dicatat lantainya: label level di sana ("DAK LT.02/03" pada potongan
    // Ibu Dida hlm 9/10) bukan denah lantai — tanpanya, potongan ikut
    // tercatat sebagai "denah Lt 3". Judul efektif dipakai agar pembatas
    // generik ("GAMBAR JUDUL GAMBAR") yang dipulihkan ke "potongan ..."
    // juga ikut tersaring.
    if (!/^(potongan|tampak)\b/.test(effectiveTitle(p))) {
      const f = detectFloor(p);
      if (f.floor !== null) floorByPage.set(p.pageNumber, f.floor);
    }
    disciplines[disciplineForPage(p, section)].push(p.pageNumber);
  }

  const floors = new Map<number, number[]>();
  for (const [pageNumber, floor] of [...floorByPage.entries()].sort((a, b) => a[0] - b[0])) {
    const list = floors.get(floor) || [];
    list.push(pageNumber);
    floors.set(floor, list);
  }

  const ambiguousFloors = findAmbiguousFloorPages(vision, floorByPage);

  // --- Peringatan cakupan (§3.5–§3.6) ---
  const warnings: string[] = [];
  const totalTextless = sorted.filter((p) => (p.nativeText || '').length === 0).length;
  if (vision.length === 0) {
    warnings.push(
      'Semua halaman ter-EXCLUDE — tidak ada halaman gambar kerja untuk dibaca. ' +
        'Pipeline gagal eksplisit (AI_ESTIMATE_EMPTY_SELECTION) dan tidak menghasilkan RAB generik.',
    );
  }
  const isBuildingDoc =
    disciplines.ARSITEKTUR.length + disciplines.STRUKTUR.length + disciplines.MEP.length > 0;
  if (floors.size === 0 && !isBuildingDoc && vision.length > 0) {
    // §3.6(a): dokumen tanpa denah sama sekali (mis. jalan) — bukan gedung.
    warnings.push('Dokumen bukan gedung — tidak ada denah (tidak ada lantai terdeteksi).');
  }
  if (isBuildingDoc) {
    for (const d of ['ARSITEKTUR', 'STRUKTUR', 'MEP'] as const) {
      if (disciplines[d].length === 0) {
        warnings.push(
          `${d}: 0 halaman terbaca — hasil tidak berisi pekerjaan ${d === 'MEP' ? 'MEP' : d.toLowerCase()}.`,
        );
      }
    }
  }
  if (sorted.length > 0 && totalTextless / sorted.length > 0.5) {
    warnings.push(
      'Mayoritas lembar tanpa teks — kemungkinan hasil scan; akurasi teks rendah (vision tetap jalan).',
    );
  }
  for (const pageNumber of ambiguousFloors) {
    warnings.push(
      `Halaman ${pageNumber}: lantai ambigu (label lembar vs urutan dokumen) — ditandai L?; ` +
        'lantai label tetap dipakai, perlu cek visual satu lembar untuk menetapkan lantai final.',
    );
  }

  return { vision, textOnly, excluded, floors, disciplines, ambiguousFloors, warnings };
}

// ---------------------------------------------------------------------------
// 7. KALKULATOR BIAYA (§5.4)
// ---------------------------------------------------------------------------

function creditsFromWeighted(weightedTokens: number): number {
  return Math.max(1, Math.ceil(weightedTokens / TOKENS_PER_CREDIT));
}

/**
 * Estimasi biaya token/kredit Jalur C — rumus §5.4, SATU-SATUNYA yang boleh
 * dipakai kalkulator. `itemsEstimate` = jumlah item inventaris perkiraan;
 * bila undefined (pra-run, inventaris belum terbentuk), komponen harga
 * DIKELUARKAN sepenuhnya dan `priceComponentExcluded = true` — JANGAN
 * mengarang "halaman × 1,3 item/halaman". Sesudah inventaris terbentuk,
 * panggil ulang dengan jumlah item nyata untuk koreksi.
 *
 * `imageTokensEst` SELALU null (A4 — belum terukur). TIDAK ADA angka rupiah.
 * Sebelum run tampilkan RENTANG kredit + asumsi; sesudah run tampilkan aktual
 * hanya bila `usage` tersedia, bila tidak "aktual belum terukur".
 */
export function estimateKeySheetCost(
  sel: KeySheetSelection,
  itemsEstimate?: number,
  counts: KeySheetCostCounts = {},
  renderMeasuredMs = 0,
): CostEstimate {
  const nVision = sel.vision.length;
  const rooms = counts.rooms ?? 0;
  const schedules = counts.schedules ?? 0;
  const materials = counts.materials ?? 0;
  const elements = counts.elements ?? 0;

  // Per halaman VISION: inputChars = 3037 + min(len(nativeText), 3000).
  const readPageInputChars = sel.vision.reduce(
    (acc, p) => acc + READ_PAGE_FIXED_CHARS + Math.min((p.nativeText || '').length, READ_PAGE_TEXT_CAP_CHARS),
    0,
  );
  const tReadPage = readPageInputChars / CHARS_PER_TOKEN;
  const tSynth =
    (SYNTH_FIXED_CHARS +
      SYNTH_PER_PAGE_CHARS * nVision +
      SYNTH_PER_ROOM_CHARS * Math.min(rooms, SYNTH_ROOMS_CAP) +
      SYNTH_PER_SCHEDULE_CHARS * schedules +
      SYNTH_PER_MATERIAL_CHARS * Math.min(materials, SYNTH_MATERIALS_CAP)) /
    CHARS_PER_TOKEN;
  const tInventory =
    (INVENTORY_FIXED_CHARS +
      INVENTORY_PER_PAGE_CHARS * nVision +
      INVENTORY_PER_ELEMENT_CHARS * Math.min(elements, INVENTORY_ELEMENTS_CAP)) /
    CHARS_PER_TOKEN;

  const priceIncluded = typeof itemsEstimate === 'number' && itemsEstimate >= 0;
  const tPrice = priceIncluded
    ? (PRICE_FIXED_CHARS + PRICE_PER_ITEM_CHARS * itemsEstimate!) / CHARS_PER_TOKEN
    : 0;

  const inputTokensEst = Math.round(tReadPage + tSynth + tInventory + tPrice);
  const outCeilTokens =
    READ_PAGE_MAX_OUTPUT_TOKENS * nVision +
    SYNTH_MAX_OUTPUT_TOKENS +
    INVENTORY_MAX_OUTPUT_TOKENS +
    (priceIncluded ? PRICE_MAX_OUTPUT_TOKENS : 0);

  const weightedFloor = inputTokensEst;
  const weightedCeil = inputTokensEst + outCeilTokens * OUTPUT_TOKEN_WEIGHT;

  return {
    visionPages: nVision,
    textOnlyPages: sel.textOnly.length,
    excludedPages: sel.excluded.length,
    inputTokensEst,
    imageTokensEst: null,
    weightedFloor,
    weightedCeil,
    creditsFloor: creditsFromWeighted(weightedFloor),
    creditsCeil: creditsFromWeighted(weightedCeil),
    priceComponentExcluded: !priceIncluded,
    timeBoundsSec: {
      renderMeasuredMs,
      readPageWorstSec: READ_PAGE_TIMEOUT_SEC * nVision,
      readPageWorstRetrySec: READ_PAGE_TIMEOUT_SEC * READ_PAGE_MAX_ATTEMPTS * nVision,
    },
    assumptions: [...COST_ASSUMPTIONS],
  };
}

/** Gerbang §5.5: plafon prediksi > ambang -> tampilkan estimasi + minta
 * konfirmasi eksplisit user sebelum run. BUKAN batas keras. */
export function costEstimateNeedsConfirmation(est: CostEstimate): boolean {
  return est.creditsCeil > CREDIT_CONFIRM_THRESHOLD_CREDITS;
}

/**
 * Keputusan gerbang kredit pra-run (audit sesudah Push #16,
 * 2026-12-02) — fungsi murni agar semantik gerbang teruji tanpa UI:
 * - 'WAIT_ESTIMATE': estimasi masih dihitung. Run TIDAK boleh jalan
 *   (dulu gerbang hanya memeriksa status 'ready', sehingga klik
 *   Jalankan saat panel masih "Menghitung estimasi…" melewati
 *   gerbang >1.500 kredit sepenuhnya).
 * - 'NEEDS_CONFIRMATION': estimasi siap, plafon > ambang, user belum
 *   mengonfirmasi.
 * - 'PROCEED': estimasi siap di bawah ambang / sudah dikonfirmasi /
 *   estimasi gagal dihitung (gerbang tidak memblokir analisis karena
 *   panelnya sendiri gagal — perilaku lama dipertahankan) / auto-start
 *   dokumen contoh owner (fixture 1 lantai yang terbukti di bawah
 *   ambang pada suite pathC; panel estimasi tetap tampil).
 * `confirmed` harus nilai EFEKTIF pemanggil (state UI ATAU override
 * eksplisit dari tombol konfirmasi) — membaca state basi sesudah
 * setState membuat user mengonfirmasi dua kali.
 */
export type CreditGateDecision = 'PROCEED' | 'WAIT_ESTIMATE' | 'NEEDS_CONFIRMATION';

export function creditGateDecision(input: {
  estimateStatus: 'idle' | 'loading' | 'ready' | 'error';
  estimate: CostEstimate | null;
  confirmed: boolean;
  fromSampleAutoStart?: boolean;
}): CreditGateDecision {
  if (input.fromSampleAutoStart) return 'PROCEED';
  if (input.estimateStatus === 'loading') return 'WAIT_ESTIMATE';
  if (
    input.estimateStatus === 'ready' &&
    input.estimate &&
    costEstimateNeedsConfirmation(input.estimate) &&
    !input.confirmed
  ) {
    return 'NEEDS_CONFIRMATION';
  }
  return 'PROCEED';
}
