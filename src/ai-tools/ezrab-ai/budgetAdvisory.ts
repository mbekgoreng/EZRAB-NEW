/**
 * budgetAdvisory — rekomendasi ukuran/tipe rumah dari budget
 * (perintah owner 2026-11-28 04:12).
 *
 * CACAT YANG DIPERBAIKI: "saya ada budget 100jt ingin membuat rumah,
 * sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya
 * bangun?" dijawab ringkasan kebutuhan kosong + minta pengguna
 * melengkapi luas/tanah — padahal ukuran/tipe itulah yang didelegasikan
 * ke AI. Jawaban benar: AI MENENTUKAN ukuran/tipe dari perhitungannya
 * sendiri, lalu hanya minta pilihan/konfirmasi.
 *
 * ALUR DATA (aturan owner 2026-11-28 04:20 — prompt → AI EZRAB →
 * skill/database EZRAB → jawab): cabang ini 100% deterministik dan
 * TIDAK PERNAH memanggil LLM. Deteksi intent di intentRouter,
 * rekomendasi dihitung dari data EZRAB sendiri — HouseTypeCatalog +
 * mesin parametrik buildDirectRab (template + AHSP 2026 + indeks harga)
 * — angka tidak pernah dikarang. Bila data tidak bisa menghitung,
 * jawabannya jujur "tidak bisa dihitung", bukan tebakan.
 *
 * YANG TIDAK DIUBAH: aturan echo-first 2026-11-26 tetap berlaku untuk
 * permintaan yang SUDAH menyebut spek (ukuran/tipe/luas). Cabang
 * advisory hanya aktif bila keputusan ukuran/tipe didelegasikan ke AI
 * (budget disebut + frasa saran + rumah, TANPA ukuran/tipe eksplisit).
 *
 * ARAH OWNER 2026-11-28 15:06 (Option B): jawaban advisory DISUSUN Full AI
 * dari data hitungan di bawah (angka dari EZRAB, kalimat dari AI) — bukan
 * lagi balasan template deterministik. computeBudgetAdvisory tetap SATU-
 * SATUNYA sumber angka; formatBudgetAdvisoryMessage tetap ada sebagai
 * FALLBACK bila panggilan Full AI gagal / jawabannya tidak memuat total
 * utama digit-per-digit (angka dikarang / dump katalog). buildBudget-
 * AdvisoryFullAiPrompt menyusun prompt grounding untuk model; view yang
 * mengirimnya ke pipeline Chat AI dan memeriksa angka totalnya.
 */

import { buildDirectRab, getLastDirectRab, setLastDirectRab } from './directRab';
import type { DirectRabResult } from './directRab';
import { HouseTypeCatalog } from '../../data/houseTypeCatalog';
import { extractRabNeeds, parseBudgetMentions, stripLandPhrases, BUDGET_UNIT_FACTORS } from './rabNeeds';
import type { RabNeeds } from './rabNeeds';
import { formatRupiah } from './budgetFeasibility';
import type { ChatLanguage } from './chatLanguage';
import { buildComposedReplyPrompt } from './composedReply';

/* ------------------------------------------------------------------ */
/* Deteksi intent advisory (dipakai intentRouter, SEBELUM pola          */
/* CREATE_RAB_SUMMARY — kalau tidak, pesan ini jatuh ke ringkasan       */
/* kebutuhan yang justru menanyakan balik ukuran yang diminta AI        */
/* putuskan).                                                           */
/* ------------------------------------------------------------------ */

export interface BudgetAdvisoryDetection {
  budgetIdr: number;
  floors: number | null;
  floorsMentioned: boolean;
}

const ADVISORY_WORD_RE =
  /\b(sebaiknya|rekomendasi|rekomendasikan|saran|sarankan|mending|enaknya|cocok|disarankan|ideal|bagusnya|recommend|recommendation|advice|advise|best|better|should|suggest|suggestion)\b/i;
const ADVISORY_ASK_RE =
  /\b(ukuran|tipe|type|besar|luas)\s+(berapa|mana|apa)\b|\b(what|which)\s+(size|type|big|large)\b|\bhow\s+(big|large)\b/i;
const ADVISORY_CAN_RE =
  /\b(bisa|dapat|dpt)\b[^.]{0,50}\b(dibangun|dibuat|didapat|diperoleh|bangun|membangun)\b|\b(can|could)\b[^.]{0,50}\b(build|make|get|afford)\b/i;
const HOUSE_RE = /\b(rumah|hunian|house|home)\b/i;
/** Ukuran/tipe EKSPLISIT — bila ada, bukan pertanyaan saran. */
const TYPE_NUM_RE = /\b(type|tipe)\s*[-_]?\s*\d/i;
const AREA_NUM_RE = /\d+\s*(m2|m²|meter\s+persegi|sqm|sq\s*m|square\s*meters?)\b/i;
const DIM_RE = /\d+\s*[x×]\s*\d+/;
/** Penjaga: DED dan "full ai" literal tidak diambil alih cabang ini. */
const DED_RE = /\b(ded|gambar\s+kerja)\b/i;
const FULL_AI_RE = /\bfull\s*ai\b/i;
/** Renovasi adalah pekerjaan atas bangunan eksisting — advisory rumah
 *  baru (tipe katalog) bukan jawabannya; jalur intake renovasi yang
 *  memilikinya (audit pra-push #31). */
const RENOVATION_RE = /\b(renovasi|rehab|rehabilitasi|renovation)\b/i;

export function detectBudgetAdvisoryIntent(rawText: string): BudgetAdvisoryDetection | null {
  const raw = rawText ?? '';
  if (!raw.trim()) return null;
  // D4: "full ai" literal tetap merute ke Full AI.
  if (FULL_AI_RE.test(raw)) return null;
  // Permintaan DED tetap jalur DED.
  if (DED_RE.test(raw)) return null;
  if (RENOVATION_RE.test(raw)) return null;
  const mentions = parseBudgetMentions(raw);
  if (mentions.length === 0) return null;
  // Last-match, selaras semantik budgetCap (kemunculan TERAKHIR menang).
  const budgetIdr = mentions[mentions.length - 1].amount;
  if (!Number.isFinite(budgetIdr) || budgetIdr <= 0) return null;
  // Frasa lahan dibuang dulu agar "tanah 6x15" tidak terbaca sebagai
  // dimensi/ukuran BANGUNAN (pola yang sama dengan findDirectTemplate).
  const stripped = stripLandPhrases(raw);
  if (!HOUSE_RE.test(stripped)) return null;
  const advisory =
    ADVISORY_WORD_RE.test(stripped) ||
    ADVISORY_ASK_RE.test(stripped) ||
    ADVISORY_CAN_RE.test(stripped);
  if (!advisory) return null;
  // Ukuran/tipe sudah disebut → echo-first yang berlaku, bukan saran.
  if (TYPE_NUM_RE.test(stripped)) return null;
  if (AREA_NUM_RE.test(stripped)) return null;
  if (DIM_RE.test(stripped)) return null;
  const needs = extractRabNeeds(stripped);
  return { budgetIdr, floors: needs.floors ?? null, floorsMentioned: needs.floors != null };
}

/** Perintah MEMBUAT RAB / MEREVISI draft — bukan pernyataan budget. */
const CREATE_RAB_VERB_RE =
  /\b(buatkan|buatin|bikinkan|bikin|susun|susunkan|generate|hitung|hitungkan)\b[^.]{0,30}\b(rab|draft)\b/i;
const REVISE_DRAFT_VERB_RE =
  /\b(ubah|ganti|revisi|perbaiki|tambah|kurangi|naikkan|turunkan)\b[^.]{0,40}\b(draft|rab|budget|anggaran|lantai|atap|kamar)\b/i;

/**
 * Pernyataan budget+rumah TANPA frasa saran (perbaikan Fix29-B1):
 * "budget 300jt rumah 2 lantai" adalah permintaan yang sama dengan
 * bentuk ber-frasa-saran — ukuran/tipe didelegasikan ke AI — tetapi
 * detectBudgetAdvisoryIntent menolaknya (tidak ada kata saran),
 * sehingga ia jatuh ke prosa LLM bebas yang mengarang angka dan
 * ditahan gerbang kualitas. Deteksi ini memakai penjaga yang sama
 * (budget + rumah + tanpa tipe/luas/dimensi eksplisit + bukan DED/
 * Full AI) minus syarat frasa saran, dan menolak perintah membuat
 * RAB / merevisi draft (itu milik jalur susun/revisi).
 */
export function detectBudgetHouseStatement(rawText: string): BudgetAdvisoryDetection | null {
  const raw = rawText ?? '';
  if (!raw.trim()) return null;
  if (FULL_AI_RE.test(raw)) return null;
  if (DED_RE.test(raw)) return null;
  if (RENOVATION_RE.test(raw)) return null;
  if (CREATE_RAB_VERB_RE.test(raw)) return null;
  if (REVISE_DRAFT_VERB_RE.test(raw)) return null;
  const stripped = stripLandPhrases(raw);
  const houseWord = HOUSE_RE.test(stripped);
  const mentions = parseBudgetMentions(raw);
  let budgetIdr = mentions.length > 0 ? mentions[mentions.length - 1].amount : null;
  // Audit pra-push #31 — nominal telanjang ber-satuan ("300 juta buat
  // rumah 2 lantai", "saya ada 300 juta, mau bangun rumah") tidak
  // diparse parseBudgetMentions (butuh kata kunci/Rp). Kata rumah
  // adalah disambiguatornya di sini — pola yang sama dengan budget
  // telanjang pada follow-up advisory.
  if (budgetIdr == null && houseWord) budgetIdr = parseBareBudgetMention(stripped);
  if (budgetIdr == null || !Number.isFinite(budgetIdr) || budgetIdr <= 0) return null;
  if (TYPE_NUM_RE.test(stripped)) return null;
  if (AREA_NUM_RE.test(stripped)) return null;
  if (DIM_RE.test(stripped)) return null;
  const needs = extractRabNeeds(stripped);
  // Audit pra-push #31 — "budget 200jt 1 lantai" (lantai disebut, kata
  // rumah tidak): lantai adalah sinyal bangunan hunian selama tidak
  // ada jenis pekerjaan lain yang disebut ("budget 200jt gedung 1
  // lantai" tetap bukan advisory rumah).
  const floorsSignal = needs.floors != null && !NEW_KIND_RE.test(stripped);
  if (!houseWord && !floorsSignal) return null;
  return { budgetIdr, floors: needs.floors ?? null, floorsMentioned: needs.floors != null };
}

/* ------------------------------------------------------------------ */
/* Konteks advisory sesi + deteksi follow-up (Option B, 2026-11-28).    */
/*                                                                        */
/* Masalah yang diperbaiki (diagnosis read-only 2026-11-28): follow-up  */
/* "jika saya ada 200jt?" / "jika 2 lantai?" jatuh UNKNOWN. Dua sebab:   */
/* (1) "200jt" telanjang tidak diparse parseBudgetMentions (butuh kata   */
/* kunci budget atau "Rp"); (2) "jika 2 lantai?" diparse (floors=2)     */
/* tapi ditelan blok refinement kebutuhan di view SEBELUM routeIntent,   */
/* karena case advisory sendiri menyimpan setLastRabNeeds — jebakan yang */
/* dipasang jawabannya sendiri. Slot konteks di bawah + gate di view     */
/* (sebelum blok refinement) + hook routeIntent menutup keduanya.        */
/* ------------------------------------------------------------------ */

export interface BudgetAdvisoryContext {
  projectId: string | null;
  /** Percakapan pemilik konteks (audit lintas sektor 2026-12-04):
   * konteks advisory tidak boleh memasok luas/tipe ke percakapan
   * lain pada proyek yang sama. Absen = konteks lama tanpa cap
   * percakapan (tetap diterima demi kompatibilitas). */
  conversationId?: string | null;
  budgetIdr: number;
  floors: number;
  needs: RabNeeds;
  at: number;
  /** Audit pra-push #31 — batas atas hasil langkah "terlalu mahal"
   *  terakhir: rekomendasi berikutnya harus di bawah total primer
   *  sebelumnya. Absen/null = belum ada langkah lebih-murah. */
  cheaperCapIdr?: number | null;
}

let lastBudgetAdvisoryContext: BudgetAdvisoryContext | null = null;

export function getLastBudgetAdvisoryContext(
  projectId: string | null,
  conversationId?: string | null,
): BudgetAdvisoryContext | null {
  if (!lastBudgetAdvisoryContext) return null;
  if (lastBudgetAdvisoryContext.projectId !== projectId) return null;
  if (
    conversationId !== undefined &&
    lastBudgetAdvisoryContext.conversationId != null &&
    lastBudgetAdvisoryContext.conversationId !== conversationId
  ) return null;
  return lastBudgetAdvisoryContext;
}

export function setLastBudgetAdvisoryContext(ctx: BudgetAdvisoryContext): void {
  lastBudgetAdvisoryContext = ctx;
}

export function clearBudgetAdvisoryContext(): void {
  lastBudgetAdvisoryContext = null;
}

/** Budget telanjang ("200jt", "kalau 599jt?", "200jt gimana?") — pola
 *  longgar yang HANYA aman di dalam konteks advisory aktif (di luar
 *  konteks, "200jt" bisa berarti apa saja). Satuan "m" (meter) SENGAJA
 *  tidak diterima — "200m" ambigu dengan 200 meter.
 *  Inggris (2026-11-28): "million"/"billion" + "m" MENEMPEL ("150m" =
 *  150 juta — bentuk Inggris "150m" adalah uang, BUKAN meter; "150 m"
 *  BERSPASI tetap meter dan TIDAK diparse; "150m2" tetap luas). */
const BARE_BUDGET_RE =
  /(\d+(?:[.,]\d+)?)\s*(jt|juta|miliar|milyar|rb|ribu|k|million|billion)\b|(\d+(?:[.,]\d+)?)m(?![2²\w])/i;

export function parseBareBudgetMention(rawText: string): number | null {
  const m = (rawText ?? '').match(BARE_BUDGET_RE);
  if (!m) return null;
  // Alternatif kedua ("150m" menempel) tidak membawa grup satuan kata.
  if (m[3] != null) {
    const v = parseFloat(m[3].replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0) return null;
    return Math.round(v * 1_000_000);
  }
  const v = parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return null;
  const factor = BUDGET_UNIT_FACTORS[m[2].toLowerCase()] ?? 1;
  return Math.round(v * factor);
}

export interface BudgetAdvisoryFollowUp {
  budgetIdr: number;
  floors: number | null;
  floorsMentioned: boolean;
  /** Needs hasil gabungan (konteks lama + revisi baru). */
  needs: RabNeeds;
  /** Audit pra-push #31 — pengguna meminta opsi lebih murah dari
   *  rekomendasi sebelumnya ("terlalu mahal"). Handler menghitung
   *  ulang dengan batas di bawah total primer sebelumnya. */
  cheaper?: boolean;
  /** Batas lebih-murah yang sedang berlaku di konteks (null = belum ada). */
  cheaperCapIdr?: number | null;
}

/** Permintaan opsi lebih murah atas rekomendasi advisory aktif. */
const CHEAPER_RE =
  /\b(terlalu mahal|kemahalan|lebih murah|yang murah|murahan|lebih hemat|hematkan|turunkan harganya|kurangi harganya|too expensive|cheaper)\b/i;

/** Jenis pekerjaan BARU — follow-up yang mengganti jenis bukan lagi
 *  advisory rumah (mis. "200jt untuk gudang?"). */
const NEW_KIND_RE = /\b(gudang|jembatan|drainase|jalan|kantor|mall|ruko|kolam|taman|villa|gedung|renovasi|sekolah|masjid|pabrik|warehouse|bridge|road|office|apartment|hotel|factory|workshop|school|mosque|renovation)\b/i;
const FICTION_FOLLOWUP_RE = /\b(fiksi|khayalan|khayal|fantasi|dongeng|seandainya|andaikan)\b|\bdi\s+mars\b|\bplanet\b|\bberandai\b|\bfiction\b|\bfantasy\b|\bon\s+mars\b/i;

export function detectBudgetAdvisoryFollowUp(
  rawText: string,
  context: BudgetAdvisoryContext | null,
): BudgetAdvisoryFollowUp | null {
  const raw = rawText ?? '';
  if (!raw.trim() || !context) return null;
  if (FULL_AI_RE.test(raw)) return null;
  if (DED_RE.test(raw)) return null;
  if (FICTION_FOLLOWUP_RE.test(raw)) return null;
  const stripped = stripLandPhrases(raw);
  if (NEW_KIND_RE.test(stripped)) return null;
  // Spek eksplisit = echo-first, bukan follow-up advisory.
  if (TYPE_NUM_RE.test(stripped)) return null;
  if (AREA_NUM_RE.test(stripped)) return null;
  if (DIM_RE.test(stripped)) return null;
  const bareBudget = parseBareBudgetMention(raw);
  const needs = extractRabNeeds(stripped);
  const paramRevision =
    needs.floors != null || needs.bedrooms != null || needs.bathrooms != null || needs.location != null;
  const cheaper = CHEAPER_RE.test(raw);
  if (bareBudget == null && !paramRevision && !cheaper) return null;
  // Gabung: budget baru menang, bila tidak ada pakai konteks; parameter
  // baru menimpa konteks, sisanya dipertahankan (lantai dibawa saat
  // hanya budget berubah, budget dibawa saat hanya lantai berubah).
  const merged: RabNeeds = {
    ...context.needs,
    floors: needs.floors ?? context.needs.floors ?? context.floors,
    floorsMentioned: needs.floors != null ? true : context.needs.floorsMentioned,
    bedrooms: needs.bedrooms ?? context.needs.bedrooms,
    bathrooms: needs.bathrooms ?? context.needs.bathrooms,
    location: needs.location ?? context.needs.location,
  };
  return {
    budgetIdr: bareBudget ?? context.budgetIdr,
    floors: merged.floors ?? null,
    floorsMentioned: merged.floorsMentioned,
    needs: merged,
    cheaper,
    cheaperCapIdr: context.cheaperCapIdr ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Perhitungan rekomendasi dari data EZRAB (tanpa LLM, tanpa karangan). */
/* ------------------------------------------------------------------ */

export interface AdvisoryOption {
  /** Label tampil, mis. "Rumah Type 45" / "Rumah 26 m² (basis Type 36)". */
  label: string;
  /** Luas bangunan TOTAL (m²) yang direkomendasikan. */
  areaM2: number;
  floors: number;
  /** Tipe katalog yang menjadi basis perhitungan. */
  basisType: number;
  totalRabCost: number;
  totalDirectCost: number;
  costPerM2: number | null;
  itemCount: number;
  unpricedCount: number;
  totalStatus: string;
  templateName: string;
  region: string;
  regionIsDefault: boolean;
  bedrooms: number | null;
  bathrooms: number | null;
  /** true bila luas BUKAN tipe standar (denah template diskalakan). */
  viaAreaAdaptation: boolean;
  /** Teks perintah yang, bila dikirim ke CREATE_RAB_DIRECT, membangun
   *  RAB yang SAMA PERSIS (total identik) — dipakai tombol "Lanjut". */
  buildParamText: string;
}

export interface BudgetAdvisoryComputation {
  budgetIdr: number;
  floors: number;
  floorsMentioned: boolean;
  /** Opsi yang muat di budget, urut luas TERBESAR dulu. */
  fitting: AdvisoryOption[];
  primary: AdvisoryOption | null;
  /** Tipe standar TERKECIL pada lantai ini (selalu dihitung bila ada). */
  cheapest: AdvisoryOption | null;
  /** Area tangga TERKECIL yang dihitung (dipakai pesan "belum cukup"). */
  smallestLadder: AdvisoryOption | null;
  /** Jumlah kandidat tipe yang berhasil dihitung engine. */
  candidatesComputed: number;
}

/** Luas minimum tangga (m² per lantai) — Type 21 adalah ukuran rumah
 *  subsidi terkecil yang umum; di bawah itu denah template tidak lagi
 *  bermakna. */
const LADDER_MIN_PER_FLOOR_M2 = 21;
const LADDER_STEP_M2 = 2;

function advisoryNeeds(userNeeds: RabNeeds, floors: number, buildingArea: number | null): RabNeeds {
  return {
    ...userNeeds,
    kind: 'rumah',
    kindLabel: 'Rumah Tinggal',
    floors,
    floorsMentioned: true,
    buildingArea,
    // Dimensi LAHAN tidak boleh menggerakkan denah bangunan (engine
    // memakai landLength/landWidth sebagai footprint bila terisi) —
    // rekomendasi ini soal bangunannya, bukan tanahnya.
    landLength: null,
    landWidth: null,
    landAreaM2: null,
    footprintM2: null,
    footprintFromDims: false,
  };
}

function provNumber(r: DirectRabResult, label: string): number | null {
  const entry = r.provenance.find((p) => p.label === label);
  if (!entry) return null;
  const m = entry.value.match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

function optionFromBuild(
  r: DirectRabResult | null,
  floors: number,
  viaAreaAdaptation: boolean,
  buildParamText: string,
): AdvisoryOption | null {
  if (!r) return null;
  // Pertahanan: template yang ter-resolve harus berlantai sama dengan
  // yang diminta (template 2 lantai tidak boleh menyamar jadi 1 lantai).
  if (r.floors !== floors) return null;
  const g: any = r.generation;
  const totalRabCost = g?.totalRabCost;
  const totalDirectCost = g?.totalDirectCost;
  if (typeof totalRabCost !== 'number' || !Number.isFinite(totalRabCost)) return null;
  if (typeof totalDirectCost !== 'number' || !Number.isFinite(totalDirectCost)) return null;
  const priced = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0;
  const unpricedCount = r.calc.items.filter((it) => !priced(it.unitPrice)).length;
  return {
    label: viaAreaAdaptation
      ? `Rumah ${r.totalArea} m² (basis Type ${r.houseType})`
      : `Rumah Type ${r.houseType}`,
    areaM2: r.totalArea,
    floors,
    basisType: r.houseType,
    totalRabCost,
    totalDirectCost,
    costPerM2: typeof g?.costPerM2 === 'number' ? g.costPerM2 : null,
    itemCount: r.calc.items.length,
    unpricedCount,
    totalStatus: typeof g?.totalStatus === 'string' ? g.totalStatus : 'INDICATIVE',
    templateName: r.templateName,
    region: r.region,
    regionIsDefault: r.regionIsDefault,
    bedrooms: provNumber(r, 'Kamar tidur'),
    bathrooms: provNumber(r, 'Kamar mandi'),
    viaAreaAdaptation,
    buildParamText,
  };
}

function typeText(area: number, floors: number): string {
  return `buatkan rab rumah type ${area}${floors > 1 ? ` ${floors} lantai` : ''}`;
}

export function computeBudgetAdvisory(
  budgetIdr: number,
  userNeeds: RabNeeds,
  floorsOverride: number | null,
): BudgetAdvisoryComputation {
  const floors = floorsOverride ?? 1;
  const floorsMentioned = floorsOverride != null;
  // buildDirectRab menulis slot lastDirectRab sebagai efek samping —
  // simpan & pulihkan agar perhitungan rekomendasi tidak menimpa hasil
  // RAB langsung pengguna yang sedang tampil.
  const prevDirect = getLastDirectRab();
  try {
    const candidates = HouseTypeCatalog.getAll().filter(
      (h) => h.templateId && h.area != null && h.defaultFloorCount === floors && h.readinessStatus === 'READY',
    );
    const computed: AdvisoryOption[] = [];
    for (const cand of candidates) {
      const area = cand.area as number;
      const text = typeText(area, floors);
      const needs = advisoryNeeds(userNeeds, floors, null);
      const opt = optionFromBuild(
        buildDirectRab(text, needs),
        floors,
        false,
        `${text} budget ${budgetIdr}`,
      );
      if (opt) computed.push(opt);
    }
    computed.sort((a, b) => a.areaM2 - b.areaM2);
    const fitting = computed
      .filter((o) => o.totalRabCost <= budgetIdr)
      .sort((a, b) => b.areaM2 - a.areaM2);
    const cheapest = computed.length > 0 ? computed[0] : null;
    let smallestLadder: AdvisoryOption | null = null;
    let primary: AdvisoryOption | null = fitting.length > 0 ? fitting[0] : null;
    if (!primary && cheapest) {
      // Tidak ada tipe standar yang muat — tangga luas di bawah tipe
      // terkecil, dihitung dari template yang SAMA (denah diskalakan,
      // jalur areaAdaptation engine). Bukan tebakan: tiap anak tangga
      // dihitung penuh oleh mesin parametrik.
      const basisArea = cheapest.areaM2;
      const minArea = LADDER_MIN_PER_FLOOR_M2 * floors;
      // Anak tangga turun 2 m² dari basis; luas minimum (21 m²/lantai)
      // SELALU ikut sebagai anak tangga terakhir meski tidak kelipatan
      // 2 dari basis (36 → 22 akan berhenti tanpa 21 bila hanya
      // mengandalkan langkah 2).
      const ladderAreas: number[] = [];
      for (let a = basisArea - LADDER_STEP_M2; a >= minArea; a -= LADDER_STEP_M2) ladderAreas.push(a);
      if (ladderAreas[ladderAreas.length - 1] !== minArea) ladderAreas.push(minArea);
      const ladderFitting: AdvisoryOption[] = [];
      let smallest: AdvisoryOption | null = null;
      for (const a of ladderAreas) {
        const text = typeText(cheapest.basisType, floors);
        const needs = advisoryNeeds(userNeeds, floors, a);
        const opt = optionFromBuild(
          buildDirectRab(text, needs),
          floors,
          true,
          `${text} luas bangunan ${a} m2 budget ${budgetIdr}`,
        );
        if (!opt) continue;
        smallest = opt;
        if (opt.totalRabCost <= budgetIdr) ladderFitting.push(opt);
      }
      smallestLadder = smallest;
      if (ladderFitting.length > 0) {
        ladderFitting.sort((a, b) => b.areaM2 - a.areaM2);
        primary = ladderFitting[0];
        fitting.push(...ladderFitting);
        fitting.sort((a, b) => b.areaM2 - a.areaM2);
      }
    }
    return {
      budgetIdr,
      floors,
      floorsMentioned,
      fitting,
      primary,
      cheapest,
      smallestLadder,
      candidatesComputed: computed.length,
    };
  } finally {
    setLastDirectRab(prevDirect);
  }
}

/* ------------------------------------------------------------------ */
/* Format jawaban + tombol pilihan.                                     */
/* ------------------------------------------------------------------ */

function partialNote(o: AdvisoryOption, language: ChatLanguage = 'id'): string {
  if (o.unpricedCount <= 0) return '';
  const priced = o.itemCount - o.unpricedCount;
  if (language === 'en') {
    return (
      ` (PARTIAL — ${priced} of ${o.itemCount} items priced; ` +
      `the final total may change once the remaining ${o.unpricedCount} item price(s) come in)`
    );
  }
  return (
    ` (PARSIAL — ${priced} dari ${o.itemCount} item berharga; ` +
    `total final dapat berubah sesudah harga ${o.unpricedCount} item sisanya masuk)`
  );
}

/**
 * Sisa budget dihitung dari total opsi; bila total itu PARSIAL, sisanya
 * ikut sementara (dapat berkurang sesudah harga item sisanya masuk) —
 * tanpa penanda ini angka sisa tampil seolah final padahal totalnya
 * sendiri sudah ditandai PARSIAL (audit Area C 2026-12-02).
 */
function remainingProvisionalNote(o: AdvisoryOption, language: ChatLanguage = 'id'): string {
  if (o.unpricedCount <= 0) return '';
  if (language === 'en') {
    return ' (provisional — based on the PARTIAL total above; it may shrink once the remaining item prices come in)';
  }
  return ' (sementara — dihitung dari total PARSIAL di atas; dapat berkurang sesudah harga item sisanya masuk)';
}

function optionLine(o: AdvisoryOption, language: ChatLanguage = 'id'): string {
  const size = o.viaAreaAdaptation
    ? `${o.areaM2} m² (basis Type ${o.basisType})`
    : `Type ${o.basisType} (${o.areaM2} m²)`;
  if (language === 'en') {
    return `House ${size}, ${o.floors} floor${o.floors === 1 ? '' : 's'} — ${formatRupiah(o.totalRabCost)}${partialNote(o, 'en')}`;
  }
  return `Rumah ${size}, ${o.floors} lantai — ${formatRupiah(o.totalRabCost)}${partialNote(o)}`;
}

function shortLabel(o: AdvisoryOption): string {
  return o.viaAreaAdaptation ? `Rumah ${o.areaM2} m²` : `Rumah Type ${o.basisType}`;
}

/** English rendering of the deterministic advisory fallback (2026-11-28).
 *  Mirrors formatBudgetAdvisoryMessage; item/template names stay
 *  Indonesian (official names, per RESPONSE_LANGUAGE_RULE). */
function formatBudgetAdvisoryMessageEn(comp: BudgetAdvisoryComputation): string {
  const budgetRp = formatRupiah(comp.budgetIdr);
  if (!comp.cheapest) {
    return (
      `With a budget of ${budgetRp}, honestly there is no registered house template for ${comp.floors} floor${comp.floors === 1 ? '' : 's'} ` +
      `in the EZRAB catalog, so I cannot compute a recommendation from data — and I will not invent the figures. ` +
      `Compose it manually via RAB & Estimasi, or state 1–2 floors.`
    );
  }
  const primary = comp.primary;
  if (!primary) {
    const cheapest = comp.cheapest;
    const gap = cheapest.totalRabCost - comp.budgetIdr;
    const smallest = comp.smallestLadder;
    const lines: string[] = [
      `With a budget of ${budgetRp}, according to my calculations you cannot yet build a house from the EZRAB catalog.`,
      '',
      `The smallest standard type — ${optionLine(cheapest, 'en')} — so you are still short ${formatRupiah(gap)}.`,
    ];
    if (smallest) {
      lines.push(
        `The smallest house computable from the same template (${smallest.areaM2} m²) totals ` +
          `${formatRupiah(smallest.totalRabCost)} — still above your budget.`,
        '',
        `If the budget can be raised to at least ${formatRupiah(smallest.totalRabCost)}, I can compose the RAB for a ${smallest.areaM2} m² house. ` +
          `Or compose it manually via RAB & Estimasi.`,
      );
    } else {
      lines.push('', 'If the budget can be raised, I can compute it again. Or compose it manually via RAB & Estimasi.');
    }
    return lines.join('\n');
  }
  const floorWord = primary.floors === 1 ? 'floor' : 'floors';
  const lines: string[] = [
    `With a budget of ${budgetRp}, according to my calculations you can build a house with an area of ${primary.areaM2} m² ` +
      `and type ${primary.basisType} (${primary.floors} ${floorWord}) — Total RAB ${formatRupiah(primary.totalRabCost)}${partialNote(primary, 'en')}.`,
  ];
  if (primary.viaAreaAdaptation && comp.cheapest) {
    lines.push(
      `• Basis: the Type ${primary.basisType} template with the plan scaled to ${primary.areaM2} m² — the smallest standard type ` +
        `(Type ${comp.cheapest.basisType}, ${comp.cheapest.areaM2} m²) totals ${formatRupiah(comp.cheapest.totalRabCost)}, ` +
        `above the budget by ${formatRupiah(comp.cheapest.totalRabCost - comp.budgetIdr)}, so it is not the main recommendation.`,
    );
  }
  if (primary.costPerM2 != null) {
    lines.push(`• Cost per m²: ±${formatRupiah(primary.costPerM2)}/m².`);
  }
  lines.push(`• Remaining budget: ${formatRupiah(comp.budgetIdr - primary.totalRabCost)}${remainingProvisionalNote(primary, 'en')}.`);
  const alternatives = comp.fitting.filter((o) => o !== primary).slice(0, 2);
  if (alternatives.length > 0) {
    lines.push('', 'Other alternatives that also fit:');
    for (const alt of alternatives) lines.push(`• ${optionLine(alt, 'en')}`);
  }
  const regionNote = primary.regionIsDefault
    ? `${primary.region} (default — location not stated)`
    : primary.region;
  const assumptions: string[] = [];
  assumptions.push(
    comp.floorsMentioned
      ? `${comp.floors} ${floorWord} (as you stated)`
      : `${comp.floors} ${floorWord} (assumption — not stated; correct me if different)`,
  );
  if (primary.bedrooms != null && primary.bathrooms != null) {
    assumptions.push(
      `${primary.bedrooms} bedrooms and ${primary.bathrooms} bathrooms follow the template default`,
    );
  }
  assumptions.push('land purchase cost is not included in this RAB');
  lines.push(
    '',
    `Computed from the EZRAB parametric template (${primary.templateName}), AHSP 2026, ${regionNote} price index.`,
    '',
    `Assumptions I used (correct me if different): ${assumptions.join('; ')}.`,
    '',
    'Which one would you like to continue with? Choose below — I will compose the full RAB.',
  );
  return lines.join('\n');
}

export function formatBudgetAdvisoryMessage(comp: BudgetAdvisoryComputation, language: ChatLanguage = 'id'): string {
  if (language === 'en') return formatBudgetAdvisoryMessageEn(comp);
  const budgetRp = formatRupiah(comp.budgetIdr);
  // Tanpa kandidat sama sekali (mis. 3 lantai — tidak ada template
  // terdaftar): jujur tidak bisa menghitung, bukan mengarang.
  if (!comp.cheapest) {
    return (
      `Dengan budget ${budgetRp}, sejujurnya belum ada template rumah terdaftar untuk ${comp.floors} lantai ` +
      `di katalog EZRAB, jadi saya tidak bisa menghitung rekomendasi dari data — dan saya tidak akan mengarang angkanya. ` +
      `Susun manual lewat RAB & Estimasi, atau sebutkan 1–2 lantai.`
    );
  }
  const primary = comp.primary;
  if (!primary) {
    const cheapest = comp.cheapest;
    const gap = cheapest.totalRabCost - comp.budgetIdr;
    const smallest = comp.smallestLadder;
    const lines: string[] = [
      `Dengan budget ${budgetRp}, menurut perhitungan saya Anda belum bisa membangun rumah dari katalog EZRAB.`,
      '',
      `Tipe standar terkecil — ${optionLine(cheapest)} — jadi masih kurang ${formatRupiah(gap)}.`,
    ];
    if (smallest) {
      lines.push(
        `Rumah paling kecil yang bisa dihitung dari template yang sama (${smallest.areaM2} m²) totalnya ` +
          `${formatRupiah(smallest.totalRabCost)} — masih di atas budget Anda.`,
        '',
        `Bila budget bisa ditambah sampai minimal ${formatRupiah(smallest.totalRabCost)}, rumah ${smallest.areaM2} m² ` +
          `bisa saya susunkan RAB-nya. Atau susun manual lewat RAB & Estimasi.`,
      );
    } else {
      lines.push('', 'Bila budget bisa ditambah, saya bisa hitungkan lagi. Atau susun manual lewat RAB & Estimasi.');
    }
    return lines.join('\n');
  }
  const lines: string[] = [
    `Dengan budget ${budgetRp}, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran ${primary.areaM2} m² ` +
      `dan tipe ${primary.basisType} (${primary.floors} lantai) — Total RAB ${formatRupiah(primary.totalRabCost)}${partialNote(primary)}.`,
  ];
  if (primary.viaAreaAdaptation && comp.cheapest) {
    lines.push(
      `• Basis: template Type ${primary.basisType} dengan denah diskalakan ke ${primary.areaM2} m² — tipe standar terkecil ` +
        `(Type ${comp.cheapest.basisType}, ${comp.cheapest.areaM2} m²) totalnya ${formatRupiah(comp.cheapest.totalRabCost)}, ` +
        `di atas budget ${formatRupiah(comp.cheapest.totalRabCost - comp.budgetIdr)}, jadi bukan rekomendasi utama.`,
    );
  }
  if (primary.costPerM2 != null) {
    lines.push(`• Biaya per m²: ±${formatRupiah(primary.costPerM2)}/m².`);
  }
  lines.push(`• Sisa budget: ${formatRupiah(comp.budgetIdr - primary.totalRabCost)}${remainingProvisionalNote(primary)}.`);
  const alternatives = comp.fitting.filter((o) => o !== primary).slice(0, 2);
  if (alternatives.length > 0) {
    lines.push('', 'Alternatif lain yang juga muat:');
    for (const alt of alternatives) lines.push(`• ${optionLine(alt)}`);
  }
  const regionNote = primary.regionIsDefault
    ? `${primary.region} (default — lokasi tidak disebutkan)`
    : primary.region;
  const assumptions: string[] = [];
  assumptions.push(
    comp.floorsMentioned
      ? `${comp.floors} lantai (Anda sebutkan)`
      : `${comp.floors} lantai (asumsi — tidak disebutkan; koreksi bila berbeda)`,
  );
  if (primary.bedrooms != null && primary.bathrooms != null) {
    assumptions.push(
      `kamar tidur ${primary.bedrooms} dan kamar mandi ${primary.bathrooms} mengikuti default template`,
    );
  }
  assumptions.push('biaya pembelian tanah tidak termasuk dalam RAB ini');
  lines.push(
    '',
    `Dihitung dari template parametrik EZRAB (${primary.templateName}), AHSP 2026, indeks harga ${regionNote}.`,
    '',
    `Asumsi yang saya pakai (koreksi bila berbeda): ${assumptions.join('; ')}.`,
    '',
    'Mau lanjut dengan yang mana? Pilih di bawah — saya susun RAB lengkapnya.',
  );
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Prompt grounding Full AI (Option B, 2026-11-28) + pemeriksaan angka.  */
/*                                                                        */
/* Model MENYUSUN jawaban dari DATA HITUNGAN di bawah — angka-angka itu  */
/* SATU-SATUNYA yang boleh muncul sebagai total/harga. Instruksi         */
/* "jangan memanggil tool" ada karena model di chat punya tool            */
/* cari_template_rab; bila ia tetap memanggilnya, jawabannya jadi dump   */
/* katalog — dan pemeriksaan digit total utama di view (di bawah) akan   */
/* menggagalkannya ke fallback deterministik.                             */
/* ------------------------------------------------------------------ */

function optionDataLine(o: AdvisoryOption, language: ChatLanguage = 'id'): string {
  const size = o.viaAreaAdaptation
    ? `${o.areaM2} m² (basis Type ${o.basisType})`
    : `Type ${o.basisType} (${o.areaM2} m²)`;
  if (language === 'en') {
    return `- House ${size}, ${o.floors} floor${o.floors === 1 ? '' : 's'} — Total RAB ${formatRupiah(o.totalRabCost)}${partialNote(o, 'en')}`;
  }
  return `- Rumah ${size}, ${o.floors} lantai — Total RAB ${formatRupiah(o.totalRabCost)}${partialNote(o)}`;
}

/** English rendering of the grounded Full AI prompt (2026-11-28).
 *  Same figures, same rules, composed in English. */
function buildBudgetAdvisoryFullAiPromptEn(comp: BudgetAdvisoryComputation, userText: string): string {
  const budgetRp = formatRupiah(comp.budgetIdr);
  const floorWord = (n: number) => (n === 1 ? 'floor' : 'floors');
  // LLM SEBAGAI PEMBACA (2026-11-29): prompt advisory memakai amplop
  // bersama buildComposedReplyPrompt — PEMAHAMAN (hasil baca) terlihat
  // eksplisit di konteks; semua baris data + instruksi dipertahankan
  // verbatim dari builder lama (pin budgetAdvisory.test.ts §2/§9/§10).
  const data: string[] = [
    `User budget: ${budgetRp}`,
    `Floors: ${comp.floors}`,
  ];
  let reading: string;
  let instructions: string;
  if (!comp.cheapest) {
    data.push(`Registered templates: NO house template for ${comp.floors} ${floorWord(comp.floors)} in the EZRAB catalog.`);
    reading = `The user asked which house size and type can be built with a budget of ${budgetRp}, for ${comp.floors} ${floorWord(comp.floors)} — but no house template is registered for that number of floors in the EZRAB catalog. What this turn needs: an honest answer that no recommendation can be computed from the data, plus a suggestion of another path.`;
    instructions = 'Say honestly that no house template is registered for that number of floors, so you cannot compute a recommendation from the data — and do not invent any figures. Suggest composing it manually via RAB & Estimasi, or stating 1–2 floors.';
  } else {
    const primary = comp.primary;
    if (!primary) {
      const cheapest = comp.cheapest;
      const gap = cheapest.totalRabCost - comp.budgetIdr;
      data.push(
        `Fitting recommendation: NONE — the budget is not enough for a house from the EZRAB catalog.`,
        `Smallest standard type: ${optionDataLine(cheapest, 'en')}`,
        `Still short by: ${formatRupiah(gap)}.`,
      );
      if (comp.smallestLadder) {
        data.push(`Smallest house computable from the same template: ${optionDataLine(comp.smallestLadder, 'en')}`);
      }
      data.push(
        `Computed from: the EZRAB parametric template (${cheapest.templateName}), AHSP 2026, ${cheapest.regionIsDefault ? `${cheapest.region} (default — location not stated)` : cheapest.region} price index.`,
      );
      reading = `The user asked which house size and type can be built with a budget of ${budgetRp} (${comp.floors} ${floorWord(comp.floors)}), but the budget is not enough for any house from the EZRAB catalog. What this turn needs: an honest "not yet enough" answer — the smallest standard type, its total, and the shortfall.`;
      instructions = 'Say honestly that the budget cannot yet build a house from the EZRAB catalog. State the smallest standard type with its total and the shortfall — all with figures from the data above. If a smallest computable house exists, state its total and the minimum budget needed. Do not force a fitting recommendation. Do not ask for the building area or land size. Close by offering to recompute if the budget is raised, or to compose it manually.';
    } else {
      data.push(`Main recommendation: ${optionDataLine(primary, 'en')}`);
      if (primary.viaAreaAdaptation && comp.cheapest) {
        data.push(
          `Basis of the main recommendation: the Type ${primary.basisType} template with the plan scaled to ${primary.areaM2} m² — the smallest standard type (Type ${comp.cheapest.basisType}, ${comp.cheapest.areaM2} m²) totals ${formatRupiah(comp.cheapest.totalRabCost)}, above the budget by ${formatRupiah(comp.cheapest.totalRabCost - comp.budgetIdr)}, so it is not the main recommendation.`,
        );
      }
      if (primary.costPerM2 != null) {
        data.push(`Cost per m² of the main recommendation: ±${formatRupiah(primary.costPerM2)}/m².`);
      }
      data.push(`Remaining budget if using the main recommendation: ${formatRupiah(comp.budgetIdr - primary.totalRabCost)}${remainingProvisionalNote(primary, 'en')}.`);
      const alternatives = comp.fitting.filter((o) => o !== primary).slice(0, 2);
      if (alternatives.length > 0) {
        data.push('Other alternatives that also fit the budget:');
        for (const alt of alternatives) data.push(optionDataLine(alt, 'en'));
      }
      const regionNote = primary.regionIsDefault
        ? `${primary.region} (default — location not stated)`
        : primary.region;
      const assumptions: string[] = [];
      assumptions.push(
        comp.floorsMentioned
          ? `${comp.floors} ${floorWord(comp.floors)} (as stated by the user)`
          : `${comp.floors} ${floorWord(comp.floors)} (assumption — not stated; correct me if different)`,
      );
      if (primary.bedrooms != null && primary.bathrooms != null) {
        assumptions.push(
          `${primary.bedrooms} bedrooms and ${primary.bathrooms} bathrooms follow the template default`,
        );
      }
      assumptions.push('land purchase cost is not included in this RAB');
      data.push(
        `Computed from: the EZRAB parametric template (${primary.templateName}), AHSP 2026, ${regionNote} price index.`,
        `Assumptions: ${assumptions.join('; ')}.`,
      );
      reading = `The user asked which house size and type can be built with a budget of ${budgetRp} (${comp.floors} ${floorWord(comp.floors)}). What this turn needs: the main recommendation that fits the budget, its alternatives, the remaining budget, the computation basis, and the assumptions.`;
      instructions = [
        `1. Open with the sentence: "With a budget of ${budgetRp}, according to my calculations you can build a house with an area of ${primary.areaM2} m² and type ${primary.basisType} (${primary.floors} ${floorWord(primary.floors)}) — Total RAB ${formatRupiah(primary.totalRabCost)}${partialNote(primary, 'en')}" — the figures in this sentence MUST match the data above exactly.`,
        '2. State the cost per m², remaining budget, and fitting alternatives — all with figures from the data above.',
        '3. State the computation basis and assumptions as in the data.',
        '4. Close by asking which one to continue with.',
        '5. Do not add any other figures, prices, or totals beyond the data above. Do not ask for the building area, land size, or number of floors — all are already decided from the data.',
      ].join('\n');
    }
  }
  return buildComposedReplyPrompt({
    userText,
    language: 'en',
    reading,
    dataBlock: data.join('\n'),
    instructions,
  });
}

export function buildBudgetAdvisoryFullAiPrompt(comp: BudgetAdvisoryComputation, userText: string, language: ChatLanguage = 'id'): string {
  if (language === 'en') return buildBudgetAdvisoryFullAiPromptEn(comp, userText);
  const budgetRp = formatRupiah(comp.budgetIdr);
  // LLM SEBAGAI PEMBACA (2026-11-29): prompt advisory memakai amplop
  // bersama buildComposedReplyPrompt — PEMAHAMAN (hasil baca) terlihat
  // eksplisit di konteks; semua baris data + instruksi dipertahankan
  // verbatim dari builder lama (pin budgetAdvisory.test.ts §2/§9).
  const data: string[] = [
    `Budget pengguna: ${budgetRp}`,
    `Jumlah lantai: ${comp.floors}`,
  ];
  let reading: string;
  let instructions: string;
  if (!comp.cheapest) {
    data.push(`Template terdaftar: TIDAK ADA template rumah untuk ${comp.floors} lantai di katalog EZRAB.`);
    reading = `Pengguna bertanya rumah ukuran/tipe apa yang bisa dibangun dengan budget ${budgetRp}, untuk ${comp.floors} lantai — tetapi tidak ada template rumah terdaftar untuk jumlah lantai itu di katalog EZRAB. Yang dibutuhkan giliran ini: jawaban jujur bahwa rekomendasi tidak bisa dihitung dari data, plus saran jalur lain.`;
    instructions = 'Katakan dengan jujur bahwa belum ada template rumah terdaftar untuk jumlah lantai itu, jadi kamu tidak bisa menghitung rekomendasi dari data — dan jangan mengarang angkanya. Sarankan menyusun manual lewat RAB & Estimasi, atau menyebutkan 1–2 lantai.';
  } else {
    const primary = comp.primary;
    if (!primary) {
      const cheapest = comp.cheapest;
      const gap = cheapest.totalRabCost - comp.budgetIdr;
      data.push(
        `Rekomendasi yang muat: TIDAK ADA — budget belum cukup untuk rumah dari katalog EZRAB.`,
        `Tipe standar terkecil: ${optionDataLine(cheapest)}`,
        `Selisih yang masih kurang: ${formatRupiah(gap)}.`,
      );
      if (comp.smallestLadder) {
        data.push(`Rumah paling kecil yang bisa dihitung dari template yang sama: ${optionDataLine(comp.smallestLadder)}`);
      }
      data.push(
        `Dihitung dari: template parametrik EZRAB (${cheapest.templateName}), AHSP 2026, indeks harga ${cheapest.regionIsDefault ? `${cheapest.region} (default — lokasi tidak disebutkan)` : cheapest.region}.`,
      );
      reading = `Pengguna bertanya rumah ukuran/tipe apa yang bisa dibangun dengan budget ${budgetRp} (${comp.floors} lantai), tetapi budget belum cukup untuk rumah dari katalog EZRAB. Yang dibutuhkan giliran ini: jawaban jujur "belum cukup" — tipe standar terkecil, totalnya, dan selisih yang masih kurang.`;
      instructions = 'Katakan dengan jujur bahwa budget belum bisa membangun rumah dari katalog EZRAB. Sebutkan tipe standar terkecil beserta totalnya dan selisih yang masih kurang — semua dengan angka dari data di atas. Bila ada rumah paling kecil yang bisa dihitung, sebutkan totalnya dan budget minimal yang dibutuhkan. Jangan memaksakan rekomendasi yang muat. Jangan meminta luas bangunan atau ukuran tanah. Tutup dengan menawarkan hitung ulang bila budget ditambah, atau susun manual.';
    } else {
      data.push(`Rekomendasi utama: ${optionDataLine(primary)}`);
      if (primary.viaAreaAdaptation && comp.cheapest) {
        data.push(
          `Basis rekomendasi utama: template Type ${primary.basisType} dengan denah diskalakan ke ${primary.areaM2} m² — tipe standar terkecil (Type ${comp.cheapest.basisType}, ${comp.cheapest.areaM2} m²) totalnya ${formatRupiah(comp.cheapest.totalRabCost)}, di atas budget ${formatRupiah(comp.cheapest.totalRabCost - comp.budgetIdr)}, jadi bukan rekomendasi utama.`,
        );
      }
      if (primary.costPerM2 != null) {
        data.push(`Biaya per m² rekomendasi utama: ±${formatRupiah(primary.costPerM2)}/m².`);
      }
      data.push(`Sisa budget bila memakai rekomendasi utama: ${formatRupiah(comp.budgetIdr - primary.totalRabCost)}${remainingProvisionalNote(primary)}.`);
      const alternatives = comp.fitting.filter((o) => o !== primary).slice(0, 2);
      if (alternatives.length > 0) {
        data.push('Alternatif lain yang juga muat di budget:');
        for (const alt of alternatives) data.push(optionDataLine(alt));
      }
      const regionNote = primary.regionIsDefault
        ? `${primary.region} (default — lokasi tidak disebutkan)`
        : primary.region;
      const assumptions: string[] = [];
      assumptions.push(
        comp.floorsMentioned
          ? `${comp.floors} lantai (pengguna menyebutkan)`
          : `${comp.floors} lantai (asumsi — tidak disebutkan; koreksi bila berbeda)`,
      );
      if (primary.bedrooms != null && primary.bathrooms != null) {
        assumptions.push(
          `kamar tidur ${primary.bedrooms} dan kamar mandi ${primary.bathrooms} mengikuti default template`,
        );
      }
      assumptions.push('biaya pembelian tanah tidak termasuk dalam RAB ini');
      data.push(
        `Dihitung dari: template parametrik EZRAB (${primary.templateName}), AHSP 2026, indeks harga ${regionNote}.`,
        `Asumsi: ${assumptions.join('; ')}.`,
      );
      reading = `Pengguna bertanya rumah ukuran/tipe apa yang bisa dibangun dengan budget ${budgetRp} (${comp.floors} lantai). Yang dibutuhkan giliran ini: rekomendasi utama yang muat di budget beserta alternatif, sisa budget, dasar perhitungan, dan asumsi.`;
      instructions = [
        `1. Buka dengan kalimat: "Dengan budget ${budgetRp}, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran ${primary.areaM2} m² dan tipe ${primary.basisType} (${primary.floors} lantai) — Total RAB ${formatRupiah(primary.totalRabCost)}${partialNote(primary)}" — angka-angka di kalimat ini HARUS sama persis dengan data di atas.`,
        '2. Sebutkan biaya per m², sisa budget, dan alternatif yang muat — semua dengan angka dari data di atas.',
        '3. Sebutkan dasar perhitungan dan asumsi seperti di data.',
        '4. Tutup dengan menanyakan mana yang mau dilanjutkan.',
        '5. Jangan menambah angka, harga, atau total lain di luar data di atas. Jangan meminta luas bangunan, ukuran tanah, atau jumlah lantai — semua sudah diputuskan dari data.',
      ].join('\n');
    }
  }
  return buildComposedReplyPrompt({
    userText,
    language: 'id',
    reading,
    dataBlock: data.join('\n'),
    instructions,
  });
}

/** Apakah balasan tersusun memuat angka `amount` digit-per-digit
 *  (format Rp bebas — "Rp183.726.930", "Rp 183.726.930", "183726930"
 *  semua lolos; "183.726.931" tidak). Dipakai view untuk menggagalkan
 *  jawaban yang mengarang total / dump katalog ke fallback. */
export function replyContainsFigure(reply: string, amount: number): boolean {
  const target = String(Math.round(amount));
  for (const m of (reply ?? '').matchAll(/[\d.,]+/g)) {
    const digits = m[0].replace(/[.,]/g, '');
    if (digits === target) return true;
  }
  return false;
}

export interface BudgetAdvisoryAction {
  label: string;
  action:
    | { kind: 'intent'; intent: 'CREATE_RAB_DIRECT'; param: string }
    | { kind: 'navigate'; menu: 'rab-estimasi' };
}

export function buildBudgetAdvisoryActions(comp: BudgetAdvisoryComputation): BudgetAdvisoryAction[] {
  if (comp.primary) {
    const shown = [comp.primary, ...comp.fitting.filter((o) => o !== comp.primary).slice(0, 2)];
    return shown.map((o) => ({
      label: `Lanjut: ${shortLabel(o)} — ${formatRupiah(o.totalRabCost)}`,
      action: { kind: 'intent', intent: 'CREATE_RAB_DIRECT', param: o.buildParamText },
    }));
  }
  const actions: BudgetAdvisoryAction[] = [];
  if (comp.cheapest) {
    actions.push({
      label: `Lanjut: ${shortLabel(comp.cheapest)} — ${formatRupiah(comp.cheapest.totalRabCost)}`,
      action: { kind: 'intent', intent: 'CREATE_RAB_DIRECT', param: comp.cheapest.buildParamText },
    });
  }
  if (comp.smallestLadder && comp.smallestLadder !== comp.cheapest) {
    actions.push({
      label: `Lanjut: ${shortLabel(comp.smallestLadder)} — ${formatRupiah(comp.smallestLadder.totalRabCost)}`,
      action: { kind: 'intent', intent: 'CREATE_RAB_DIRECT', param: comp.smallestLadder.buildParamText },
    });
  }
  actions.push({ label: 'Mulai manual', action: { kind: 'navigate', menu: 'rab-estimasi' } });
  return actions;
}

/* ------------------------------------------------------------------ */
/* Fix29-B1 — angka gerbang + fallback deterministik                   */
/* ------------------------------------------------------------------ */

/** Deteksi advisory untuk keperluan gerbang/fallback: intent ber-frasa
 *  saran ATAU pernyataan budget+rumah polos. */
function detectForGate(requestText: string): BudgetAdvisoryDetection | null {
  return detectBudgetAdvisoryIntent(requestText) ?? detectBudgetHouseStatement(requestText);
}

function computeForRequest(
  requestText: string,
  projectId: string | null = null,
  conversationId: string | null = null,
): BudgetAdvisoryComputation | null {
  const det = detectForGate(requestText);
  if (det) {
    const needs = extractRabNeeds(stripLandPhrases(requestText));
    return computeBudgetAdvisory(det.budgetIdr, needs, det.floors);
  }
  // Audit pra-push #31 — follow-up advisory (termasuk "terlalu mahal")
  // tidak membawa budget di teksnya; tanpa konteks, angka gerbang +
  // fallback deterministik hilang dan jawaban LLM yang benar ikut
  // ditahan / jawaban karangan lolos. Konteks percakapan memasok
  // budget + spek hasil gabungan.
  const ctx = getLastBudgetAdvisoryContext(projectId, conversationId);
  const fu = detectBudgetAdvisoryFollowUp(requestText, ctx);
  if (!fu) return null;
  if (fu.cheaper) {
    const cap = fu.cheaperCapIdr ?? fu.budgetIdr;
    const prev = computeBudgetAdvisory(cap, fu.needs, fu.floors);
    if (!prev.primary) return { ...prev, budgetIdr: fu.budgetIdr };
    const cheaperComp = computeBudgetAdvisory(prev.primary.totalRabCost - 1, fu.needs, fu.floors);
    return { ...cheaperComp, budgetIdr: fu.budgetIdr };
  }
  return computeBudgetAdvisory(fu.budgetIdr, fu.needs, fu.floors);
}

/**
 * Angka engine yang sah untuk permintaan ini, untuk bukti gerbang
 * kualitas: budget + total rekomendasi/opsi advisory yang dihitung
 * engine dari data EZRAB. Tanpa ini, jawaban advisory yang BENAR
 * (angka engine) ikut ditahan aturan G karena totalnya berbeda dari
 * total draft aktif yang tak berhubungan.
 */
export function advisoryGateFigures(
  requestText: string,
  projectId: string | null = null,
  conversationId: string | null = null,
): Array<{ value: number; label: string }> {
  const comp = computeForRequest(requestText, projectId, conversationId);
  if (!comp) return [];
  const out: Array<{ value: number; label: string }> = [
    { value: comp.budgetIdr, label: 'budget' },
  ];
  const pushOption = (o: AdvisoryOption | null, label: string) => {
    if (!o) return;
    out.push({ value: o.totalRabCost, label });
    out.push({ value: o.totalDirectCost, label: 'biaya langsung rekomendasi advisory engine' });
    // Audit pra-push #31: biaya per m² adalah angka turunan engine
    // yang dicetak pesan advisory — tanpa ini jangkar harga A2
    // menahan jawaban advisory engine sendiri.
    if (o.costPerM2 != null) out.push({ value: o.costPerM2, label: 'biaya per m² advisory engine' });
    const sisa = comp.budgetIdr - o.totalRabCost;
    if (sisa >= 0) out.push({ value: sisa, label: 'sisa budget' });
  };
  pushOption(comp.primary, 'total rekomendasi advisory engine');
  for (const o of comp.fitting) {
    if (o !== comp.primary) pushOption(o, 'total opsi advisory engine');
  }
  pushOption(comp.cheapest, 'total opsi advisory engine');
  pushOption(comp.smallestLadder, 'total opsi advisory engine');
  return out;
}

export interface GateFallbackReply {
  message: string;
  actions: BudgetAdvisoryAction[];
}

/**
 * Pengganti deterministik saat gerbang kualitas menahan jawaban LLM
 * atas permintaan budget+rumah (perbaikan Fix29-B1): pengguna tetap
 * menerima angka engine EZRAB (advisory), bukan hanya pemberitahuan
 * penahanan. Hanya untuk pelanggaran angka tak berdasar (A/G) atau
 * spek (D) — pelanggaran lain (klaim tindakan dsb.) tetap memakai
 * pemberitahuan penahanan biasa. Mengembalikan null bila permintaan
 * bukan budget+rumah atau engine tidak bisa menghitung.
 */
export function buildGateFallbackReply(
  requestText: string,
  verdict: { passed: boolean; violations: Array<{ rule: string; check: string; detail: string }> },
  language: ChatLanguage = 'id',
  projectId: string | null = null,
  conversationId: string | null = null,
): GateFallbackReply | null {
  if (verdict.passed) return null;
  const figureViolation = verdict.violations.some((v) => v.rule === 'A' || v.rule === 'G' || v.rule === 'D');
  if (!figureViolation) return null;
  const comp = computeForRequest(requestText, projectId, conversationId);
  if (!comp) return null;
  const det = detectForGate(requestText);
  const needs = extractRabNeeds(stripLandPhrases(requestText));
  setLastBudgetAdvisoryContext({
    projectId,
    conversationId,
    budgetIdr: comp.budgetIdr,
    floors: comp.floors,
    needs,
    at: Date.now(),
  });
  void det;
  const prefix =
    language === 'en'
      ? 'The AI answer was held back because it contained figures that are not in EZRAB data. Here is the result computed by the EZRAB engine instead:\n\n'
      : 'Jawaban AI ditahan karena memuat angka yang tidak ada di data EZRAB. Berikut hasil perhitungan engine EZRAB sebagai penggantinya:\n\n';
  return {
    message: prefix + formatBudgetAdvisoryMessage(comp, language),
    actions: buildBudgetAdvisoryActions(comp),
  };
}
