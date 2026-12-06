/**
 * chatDraftRevision — REVISI DRAFT RAB CHAT YANG DIKERJAKAN AI
 * (2026-11-29; diagnosis koordinator atas macet "saya cek dulu draft").
 *
 * Masalah: pesan revisi draft ("kolam renang jadi 40m2 aja, ganti item
 * yang super murah menurutmu, yang mahal turunkan kualitas tapi
 * terbaik") tidak punya jalur — tidak ada intent revisi item draft RAB
 * chat (revisi spek yang ada hanya untuk DED), pesan ditelan sebagai
 * jawaban kebutuhan (looksLikeNeedsAnswer=true karena "40m2") sehingga
 * continueRabNeeds hanya update state + ringkasan, dan model mengarang
 * "saya cek dulu draft" (string itu TIDAK ADA di kode; tidak ada tool /
 * data draft di prompt, tidak ada proses latar).
 *
 * Arsitektur (keputusan owner — REVISI DIKERJAKAN AI, bukan handler
 * deterministik sempit; produk untuk banyak user, masalah beda-beda):
 * LLM memutuskan perubahan per item (rencana perubahan JSON terstruktur)
 * → engine/deterministik menerapkan + menghitung ulang total → draft
 * revisi NYATA (tabel + total baru + aksi Push). AI memutuskan, EZRAB
 * menghitung. Aturan tetap: AI = pembaca/penyusun, EZRAB = data (skill,
 * database md, template, AHSP 2026, harga, engine satu-satunya sumber
 * angka/fakta). AI boleh mengisi harga/kuantitas HANYA sebagai asumsi
 * berlabel (carve-out Full AI 2026-11-20/21).
 *
 * CATATAN NAMA: modul ini BUKAN `draftRevision.ts` — berkas itu sudah
 * ada dan berisi mesin revisi draft UNIVERSAL (Gate 3: pratinjau +
 * aktivasi). Modul ini khusus revisi draft RAB LANGSUNG di chat
 * (DirectRabResult / lastDirectRab), jadi dinamai `chatDraftRevision`.
 *
 * Anti-stall (mengikat): jawaban revisi TIDAK BOLEH berupa "saya cek
 * dulu" / janji tanpa eksekusi — bila LLM tidak bisa menghasilkan revisi
 * yang grounded, fallback deterministik berkata jujur apa yang tidak
 * bisa direvisi + meminta SATU basis yang kurang, tidak pernah diam dan
 * tidak pernah stall. Karena itu TIDAK ADA satu pun string keluaran di
 * modul ini yang mengandung frasa stall (lihat isRevisionStallText) —
 * bahkan larangannya di prompt ditulis tanpa mengutip frasa itu.
 */

import { buildComposedReplyPrompt, splitMessageAtFirstTable } from './composedReply';
import { isCatalogListText } from './catalogDumpGuard';
import { formatDirectRabMessage, type DirectRabResult } from './directRab';
import { isRabFinalizeText } from './actionRegistry';
import { assessBudgetFeasibility, formatRupiah } from './budgetFeasibility';
import type { ChatLanguage } from './chatLanguage';
import type { FullAiCompletionSummary } from './fullAiRabCompletion';
/* Cacat A (2026-12-02) — rencana revisi juga melayani draft
 * UNIVERSAL (villa dkk.): penskalaan paket + mutu beton + ganti
 * material dipetakan engine universal, bukan ditolak. */
import {
  computeTotals,
  effectiveItems,
  itemKey,
  partAchievedAreaM2,
  regeneratePartForScopeSpec,
  setDraftScopeArea,
  snapshotVersion,
  specForScope,
  type DraftPart,
  type UniversalDraft,
} from './universalRab';
import { booleanParamOverrides, selectParamOverrides } from './specChain';
import {
  applyConcreteGradeToUniversalDraft,
  fmtConcreteFc,
  formatConcreteGradeCount,
  isStructuralConcreteItem,
  parseConcreteGradeTarget,
  renameConcreteGrade,
  resolveConcreteGradePrice,
  resolveGradeAdjustedPrice,
} from './concreteGrade';
import { priceResolver2026 } from '../../data/priceDatabase2026/resolver';
import { officialAhspRepository } from '../../data/nationalCostDatabase/officialAhspRepository';
import type { RabItem } from '../../types';

/* ------------------------------------------------------------------ */
/* Bentuk rencana perubahan (output LLM)                               */
/* ------------------------------------------------------------------ */

export interface DraftRevisionChange {
  /** Nama item seperti di data draft (dicocokkan toleran: persis →
   *  substring unik → skor token unik). Untuk scaleScope: label
   *  paket/cakupan (mis. "Fasilitas Olahraga"). */
  item: string;
  /** Id stabil dari katalog prompt ("I12" item, "pkg:olahraga"
   *  paket) — resolusi utama bila ada; nama menjadi cadangan. */
  itemId?: string;
  /** Label/id paket pemilik item (pembatas resolusi bila nama
   *  item mirip lintas paket). */
  scope?: string;
  action: 'setQty' | 'setSpec' | 'setPrice' | 'drop' | 'scaleScope' | 'setGrade';
  /** Kuantitas BARU total (bukan selisih) — setQty. */
  newQty?: number;
  /** Spesifikasi baru — setSpec. */
  newSpec?: string;
  /** Nama item PENGGANTI utuh (ganti material: "Pasangan Dinding
   *  Batako") — bila ada, nama item diganti persis ini (bukan
   *  ditambahi "(revisi: ...)"). */
  newName?: string;
  /** Harga satuan baru (Rp per satuan) — setPrice. */
  newUnitPrice?: number;
  /** true bila harga pengganti ini ASUMSI (bukan dari data draft). */
  priceAssumption?: boolean;
  /** Luas paket BARU (m²) — scaleScope: engine menskalakan semua
   *  item paket secara konsisten dari parameter template. */
  newAreaM2?: number;
  /** Mutu beton BARU ("K-200" / "f'c 17") — setGrade: item beton
   *  struktural diganti namanya + dihargai ulang dari seri AHSP. */
  newGrade?: string;
  /** Alasan satu kalimat. */
  reason?: string;
}

export interface DraftRevisionPlan {
  changes: DraftRevisionChange[];
  /** Yang diminta tapi tidak bisa dipetakan ke item di data + alasannya. */
  notes: string[];
}

export interface DraftRevisionAppliedChange {
  change: DraftRevisionChange;
  /** Nama item SEBELUM revisi (dipakai baris pembuka pesan hasil). */
  itemName: string;
  /** Uraian perubahan satu baris — TANPA angka Rp (total hanya boleh
   *  muncul dari formatter deterministik). */
  detail: string;
}

export interface DraftRevisionUnappliedChange {
  change: DraftRevisionChange;
  reason: string;
}

export interface DraftRevisionApplyResult {
  revised: DirectRabResult;
  applied: DraftRevisionAppliedChange[];
  unapplied: DraftRevisionUnappliedChange[];
}

/* ------------------------------------------------------------------ */
/* Util kecil                                                           */
/* ------------------------------------------------------------------ */

/** Item punya harga valid (konvensi formatter: > 0 — bukan Rp0 karangan). */
function hasRevisionPrice(it: { unitPrice?: number | null }): boolean {
  return typeof it.unitPrice === 'number' && Number.isFinite(it.unitPrice) && it.unitPrice > 0;
}

/** Item yang sedang tampil sebagai draft: salinan completion bila ada
 *  (revisi berantai bekerja di atas hasil revisi/completion sebelumnya),
 *  else item calc engine. `calc` ASLI tidak pernah diubah di sini. */
function activeRevisionItems(
  draft: DirectRabResult,
): Array<DirectRabResult['calc']['items'][number]> {
  return draft.fullAiCompletion ? draft.fullAiCompletion.items : draft.calc.items;
}

function normalizeRevisionName(name: string): string {
  return (name ?? '')
    .toLowerCase()
    // CACAT 1 live18: lipat varian tulis yang wajar dari model —
    // "60x60" (ASCII) harus cocok item "60×60", "m2" cocok "m²",
    // "fc 21" cocok "f'c 21". Tanpa lipatan ini nama parafrase
    // model gagal cocok dan revisi ditolak sebagai tak terpetakan.
    .replace(/[×✕]/g, 'x')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Token nama ternormalisasi untuk pencocokan skor (live18). */
function revisionNameTokens(name: string): string[] {
  return normalizeRevisionName(name).split(' ').filter(Boolean);
}

const REVISION_TOKEN_STOPWORDS = new Set([
  'dan', 'atau', 'di', 'ke', 'dari', 'yang', 'cm', 'mm', 'm', 'the', 'of', 'and',
]);

/** Sinonim lintas bahasa yang wajar dari model (pool = kolam). */
const REVISION_TOKEN_SYNONYMS: Record<string, string> = {
  pool: 'kolam',
  swimming: 'kolam',
  wall: 'dinding',
  floor: 'lantai',
  ceramic: 'keramik',
  granite: 'granit',
  concrete: 'beton',
};

function foldRevisionToken(tok: string): string {
  return REVISION_TOKEN_SYNONYMS[tok] ?? tok;
}

/**
 * Skor kecocokan nama change ↔ nama item: token dimensi (60x60,
 * 10x20, 15/20) berbobot tinggi karena paling membedakan (mis.
 * "keramik 60x60" → item lantai 60x60, bukan keramik dinding
 * 10x20); token isi berbobot 1; kata henti berbobot kecil.
 */
function revisionTokenScore(changeTokens: string[], itemTokens: string[]): number {
  const itemSet = new Set(itemTokens.map(foldRevisionToken));
  let score = 0;
  for (const raw of changeTokens) {
    const tok = foldRevisionToken(raw);
    if (!itemSet.has(tok)) continue;
    if (/^\d+x\d+$/.test(tok) || /^\d+\/\d+$/.test(tok)) score += 3;
    else if (REVISION_TOKEN_STOPWORDS.has(tok)) score += 0.25;
    else if (tok.length >= 3) score += 1;
    else score += 0.5;
  }
  return score;
}

function fmtQty(v: number, en: boolean): string {
  if (Number.isInteger(v)) return String(v);
  return v.toLocaleString(en ? 'en-US' : 'id-ID', { maximumFractionDigits: 2 });
}

/* ------------------------------------------------------------------ */
/* Dua material untuk satu kategori dinding/partisi (Sisa 2 live19)   */
/* ------------------------------------------------------------------ */
/*
 * Cacat live: "dinding pakai batako dan gypsum" hanya menerapkan
 * batako pada satu item dinding — gypsum hilang diam-diam (tidak
 * diterapkan DAN tidak disebut tidak diterapkan). Mekanisme umum
 * (bukan khusus batako/gypsum): material dinding dikenali dari
 * leksikon; dua material untuk kategori dinding/partisi dipetakan
 * ke item yang tepat bila draft punya >1 item dinding/partisi,
 * atau item dinding tunggal DIBELAH menjadi dua baris dengan
 * proporsi dinyatakan terbuka. Setiap klausa material yang
 * diminta terhitung: diterapkan, atau disebut tidak diterapkan
 * beserta alasannya (akuntansi klausa di apply).
 */

export interface WallMaterialDef {
  re: RegExp;
  label: string;
  /** true = pasangan bata/batako (dinding luar); false = papan
   *  partisi (dinding dalam). */
  masonry: boolean;
  token: string;
}

const WALL_MATERIAL_LEXICON: WallMaterialDef[] = [
  { re: /\bbatako\b/, label: 'Batako', masonry: true, token: 'batako' },
  { re: /\bbata\s+ringan\b|\bhebel\b/, label: 'Bata Ringan', masonry: true, token: 'bata ringan' },
  { re: /\bbata\s+merah\b/, label: 'Bata Merah', masonry: true, token: 'bata merah' },
  { re: /\bgypsum\b|\bgipsum\b/, label: 'Gypsum', masonry: false, token: 'gypsum' },
];

/** Material dinding pertama yang disebut teks (nama item/spek). */
function wallMaterialOfText(text: string): WallMaterialDef | null {
  const t = (text ?? '').toLowerCase();
  let best: { mat: WallMaterialDef; idx: number } | null = null;
  for (const mat of WALL_MATERIAL_LEXICON) {
    const m = t.match(mat.re);
    if (m && m.index != null && (!best || m.index < best.idx)) best = { mat, idx: m.index };
  }
  return best?.mat ?? null;
}

/**
 * Material dinding yang DIMINTA pengguna dalam teks revisi
 * (konteks dinding/partisi, atau ≥2 material dinding disebut,
 * atau satu material + kata kerja penggantian). Urutan = urutan
 * kemunculan di teks.
 */
export function requestedWallMaterials(rawText: string): WallMaterialDef[] {
  const t = (rawText ?? '').toLowerCase();
  if (!t.trim()) return [];
  const hits: Array<{ mat: WallMaterialDef; idx: number }> = [];
  for (const mat of WALL_MATERIAL_LEXICON) {
    const m = t.match(mat.re);
    if (m && m.index != null) hits.push({ mat, idx: m.index });
  }
  if (hits.length === 0) return [];
  const hasWallContext = /\b(dinding|tembok|partisi|wall|partition)\b/.test(t);
  const hasSwapVerb = /\b(pakai|ganti|gantikan|menjadi|jadi|use|using|replace)\b/.test(t);
  if (!hasWallContext && hits.length < 2 && !hasSwapVerb) return [];
  return hits.sort((a, b) => a.idx - b.idx).map((h) => h.mat);
}

/** Item pasangan dinding/partisi (bukan plesteran/cat/keramik/plafon). */
function isWallMasonryItemName(name: string): boolean {
  const n = normalizeRevisionName(name);
  if (/plester|acian|pengecatan|keramik|plafon|cat /.test(n)) return false;
  return (
    /pasangan dinding/.test(n) ||
    /partisi/.test(n) ||
    /^dinding (bata|batako|gypsum|gipsum|hebel)/.test(n)
  );
}

function isPartitionItemName(name: string): boolean {
  return /partisi/.test(normalizeRevisionName(name));
}

/** Material yang sedang dibawa item dinding (null bila tak terbaca). */
function wallItemMaterial(name: string): WallMaterialDef | null {
  if (!isWallMasonryItemName(name)) return null;
  return wallMaterialOfText(name);
}

function swapWallMaterialName(origName: string, label: string): string {
  if (/(bata ringan|bata merah|batako|hebel)/i.test(origName)) {
    // Sinonim material lama dalam kurung ("(Hebel)") tidak boleh
    // tertinggal pada nama material baru.
    return origName
      .replace(/(bata ringan|bata merah|batako|hebel)/i, label)
      .replace(label === 'Bata Ringan' ? /$^/ : /\s*\(hebel\)/i, '');
  }
  const thick = origName.match(/t\s*=\s*\d+\s*cm/i)?.[0];
  return `Pasangan Dinding ${label}${thick ? ` ${thick}` : ''}`;
}

/** Nama baris hasil pemetaan/pembelahan untuk satu material. */
function wallMaterialRowName(origName: string, mat: WallMaterialDef): string {
  if (mat.masonry) return swapWallMaterialName(origName, mat.label);
  const thick = origName.match(/t\s*=\s*\d+\s*cm/i)?.[0];
  return `Partisi ${mat.label}${thick ? ` ${thick}` : ''}`;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * Proporsi belah dinding luar (pasangan) vs partisi dalam (papan):
 * dari data draft bila ada — luas pengecatan eksterior adalah
 * muka luar dinding luar, sehingga bagian dinding luar =
 * luas cat eksterior / total dinding. Tanpa dasar data itu,
 * asumsi 50/50 dinyatakan terbuka. Proporsi TIDAK PERNAH
 * diam-diam: teks basis selalu menyertai pembelahan.
 *
 * Ratifikasi owner 2026-12-03: proporsi dari data dipertahankan,
 * dengan clamp kewajaran 10–90% — data draft ekstrem (mis. cat
 * eksterior 99% luas dinding) tidak boleh menghasilkan belahan
 * absurd 99/1. Bila clamp berlaku, teks basis menyatakan proporsi
 * hasil clamp DAN angka mentahnya. Σ volume tetap utuh
 * (splitWallVolumes: baris kedua = sisa persis).
 */
const WALL_SPLIT_MIN_SHARE = 0.1;
const WALL_SPLIT_MAX_SHARE = 0.9;

function wallSplitProportion(
  items: Array<{ name: string; volume: number; unit: string }>,
  wallVolume: number,
  mixedMasonryBoard: boolean,
): { firstShare: number; basis: string } {
  if (mixedMasonryBoard && wallVolume > 0) {
    const ext = items.find(
      (it) =>
        /pengecatan.*eksterior|cat.*eksterior/i.test(it.name) &&
        (it.unit ?? '').toLowerCase().replace('²', '2') === 'm2' &&
        it.volume > 0,
    );
    if (ext && ext.volume < wallVolume) {
      const rawShare = ext.volume / wallVolume;
      const share = Math.min(WALL_SPLIT_MAX_SHARE, Math.max(WALL_SPLIT_MIN_SHARE, rawShare));
      const clamped = share !== rawShare;
      const pctOut = Math.round(share * 1000) / 10;
      const pctIn = Math.round((1 - share) * 1000) / 10;
      const rawPctOut = Math.round(rawShare * 1000) / 10;
      const rawPctIn = Math.round((1 - rawShare) * 1000) / 10;
      return {
        firstShare: share,
        basis:
          `proporsi dari data draft: luas pengecatan eksterior ${fmtQty(ext.volume, false)} m² dari total dinding ${fmtQty(wallVolume, false)} m² ` +
          `(dinding luar ${fmtQty(pctOut, false)}%, partisi dalam ${fmtQty(pctIn, false)}%)` +
          (clamped
            ? ` — dibatasi kewajaran 10–90% dari data mentah ${fmtQty(rawPctOut, false)}% / ${fmtQty(rawPctIn, false)}%`
            : '') +
          ` — asumsi terlabel, dapat diubah lewat revisi`,
      };
    }
  }
  return {
    firstShare: 0.5,
    basis:
      'asumsi proporsi 50% / 50% antara dua material (template tidak memberi dasar proporsi pembagian — asumsi terlabel, dapat diubah lewat revisi)',
  };
}

/** Volume dua baris hasil belah (jumlah = volume asal persis). */
function splitWallVolumes(totalVolume: number, firstShare: number): { v1: number; v2: number } {
  const v1 = round2(totalVolume * firstShare);
  return { v1, v2: round2(totalVolume - v1) };
}

/* ------------------------------------------------------------------ */
/* Deteksi stall ("saya cek dulu" dkk.) — TIDAK PERNAH tampil         */
/* ------------------------------------------------------------------ */

/**
 * Frasa stall yang pernah dikarang model ("saya cek dulu draft") +
 * variannya (ID + EN). Dipakai gerbang konsumsi view + tes: TIDAK ADA
 * keluaran modul ini (prompt, pesan fallback, pesan hasil) yang boleh
 * cocok pola ini — larangan di prompt pun ditulis tanpa mengutipnya.
 */
const REVISION_STALL_RE =
  /cek dulu|saya cek|akan (saya )?cek|sebentar.*cek|nanti saya cek|let me check(\s+the)?(\s+draft)?\s+first|i'?ll check(\s+the)?(\s+draft)?\s+first|check the draft first/i;

export function isRevisionStallText(text: string): boolean {
  return REVISION_STALL_RE.test(text ?? '');
}

/* ------------------------------------------------------------------ */
/* Deteksi permintaan revisi draft                                     */
/* ------------------------------------------------------------------ */

/** Kata kerja revisi (ID + EN). */
const REVISION_VERBS_RE =
  /\b(ubah|ganti|gantikan|turunkan|naikkan|kurangi|tambah|tambahkan|jadi|menjadi|revisi|perbaiki|hilangkan|hapus|kecilkan|besarkan|murahkan|naikin|turunin|gantiin|kurangin|tambahin|change|replace|reduce|increase|decrease|add|make|revise|update|fix|remove|drop|shrink|enlarge)\b/;

/**
 * Permintaan RAB/estimasi BARU — BUKAN revisi (FIX37-7, kegagalan
 * live Push #37: "i want to make house type 36, make the estimate"
 * dijawab pesan "tidak ada draft untuk direvisi" karena pola lama
 * hanya mengenal objek "rab" dan kata kerja lemah "make" + angka
 * tipe terbaca revisi). Objek estimasi Inggris ("estimate", "boq",
 * "cost plan") sama sahnya dengan "rab", dan pembuatan bangunan
 * berspek ("make house type 36") adalah permintaan baru. Kata
 * revisi EKSPLISIT (change/revise/ubah/ganti...) membatalkan
 * klasifikasi baru — "change the house type to 45" tetap revisi,
 * "estimate the cost to replace the roof" tetap revisi.
 */
const NEW_ESTIMATE_OBJECT_RE =
  /\b(buatkan|bikin|buat|buatlah|susun|make|create|build|prepare|generate|calculate|estimate|hitung|hitungkan)\b[^.!?]{0,60}\b(rab|estimate|estimation|boq|bill of quantities|cost plan|budget plan)\b/i;
const NEW_BUILDING_ESTIMATE_RE =
  /\b(buatkan|bikin|buat|susun|make|create|build|generate)\b[^.!?]{0,60}\b(house|home|rumah|building|gedung|villa|kantor|office|gudang|warehouse|ruko|hotel|apartemen|apartment|sekolah|school|masjid|mosque)\b[^.!?]{0,40}(\b(?:type|tipe)\s*\d+|\d+\s*(?:m2|m²|sqm|sq\s*m|square\s*meters?)|\d+\s*(?:lantai|floors?|storeys?|stories)\b|\bestimate\b)/i;
/** Kata revisi eksplisit (ID + EN) — penanda perubahan yang tegas. */
const EXPLICIT_REVISION_RE =
  /\b(revise|change|replace|update|modify|adjust|remove|drop|reduce|increase|decrease|shrink|enlarge|bigger|smaller|cheaper|ubah|ganti|gantikan|revisi|perbaiki|hapus|hilangkan|turunkan|naikkan|kurangi|tambah|tambahkan|murahkan|kecilkan|besarkan|lebih\s+(?:besar|kecil|murah|mahal))\b/i;

/** Permintaan membuat RAB/estimasi baru (ID + EN) — bukan revisi. */
export function looksLikeNewEstimateRequest(text: string): boolean {
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return false;
  if (EXPLICIT_REVISION_RE.test(t)) return false;
  return NEW_ESTIMATE_OBJECT_RE.test(t) || NEW_BUILDING_ESTIMATE_RE.test(t);
}

/**
 * Penanda revisi EKSPLISIT: kata revisi tegas, penyebutan draft,
 * atau instruksi ubah komponen berangka ("make the pool 40m2",
 * "kolam jadi 40m2" — kata kerjanya lemah tetapi sasarannya
 * perubahan komponen yang pasti). Dipakai gerbang view: pesan
 * "belum ada draft" hanya untuk revisi eksplisit; permintaan
 * pembuatan baru tanpa draft masuk jalur pembuatan draft/brief.
 */
export function hasExplicitRevisionMarker(text: string): boolean {
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return false;
  if (EXPLICIT_REVISION_RE.test(t)) return true;
  if (/\b(draft|draf)\b/.test(t)) return true;
  if (COMPONENT_NOUN_RE.test(t) && /\d/.test(t)) return true;
  return false;
}

/** Kata benda komponen/item — konteks bahwa pesan menyangkut draft. */
const COMPONENT_NOUN_RE =
  /\b(kolam renang|kolam|dapur|kamar|teras|garasi|carport|ruang|toilet|taman|tangga|balkon|gudang|mushola|gazebo|pantry|laundry|beton|granit|granite|keramik|ceramic|bata|brick|semen|cement|cat|paint|atap|roof|pondasi|foundation|dinding|wall|lantai|floor|pintu|door|jendela|window|plafon|ceiling|pool|kitchen|bedroom|bathroom|terrace|garage|harga|price|biaya|cost|kualitas|quality|spek|spesifikasi|spec|material|item|draft|draf)\b/;

/**
 * Koreksi SPEK KEBUTUHAN ("luas bangunan jadi 120m2", "jadi 2 lantai",
 * "6x15", "kamar tidur 4") — BUKAN revisi draft: ia milik jalur
 * kebutuhan (continueRabNeeds / finalisasi), yang bisa membangun ulang
 * draft dari spek baru. Tanpa pengecualian ini, koreksi luas/lantai
 * pengguna yang sudah punya draft aktif akan dibajak jalur revisi —
 * padahal rencana perubahan per item tidak bisa menyatakan "luas
 * bangunan" atau "jumlah lantai" — dan berakhir fallback. Pin D1
 * 2026-11-26 ("luas bangunan jadi 120m2" tetap dibaca kebutuhan).
 * Dimensi polos ("6x15") hanya dikecualikan bila tanpa nama item/
 * komponen ("keramik 40x40" tetap revisi item, bukan ukuran bangunan).
 */
export function looksLikeNeedsSpecCorrection(t: string): boolean {
  if (/\b(?:luas(?:\s+bangunan)?|lb)\s*(?:=|sekitar|kurang lebih|jadi|menjadi)?\s*\d/.test(t)) return true;
  if (/\b\d+\s*(?:lantai|floors?|storeys?|stories)\b|\b(?:lantai|floors?)\s*\d/.test(t)) return true;
  if (
    /\b(kamar\s*tidur|kamar\s*mandi|bedrooms?|bathrooms?)\b[^.!?]{0,24}\d|\b\d+\s*kamar\b/.test(
      t,
    )
  ) {
    return true;
  }
  if (/\b\d+\s*[x×]\s*\d+/.test(t) && !COMPONENT_NOUN_RE.test(t)) return true;
  return false;
}

/**
 * Apakah pesan ini berbau perubahan draft RAB yang sudah ada.
 * Konservatif: lebih baik false negative (jatuh ke LLM biasa) daripada
 * false positive menelan perintah baru / jawaban kebutuhan / finalisasi.
 */
export function looksLikeDraftRevisionRequest(text: string): boolean {  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return false;
  if (isRabFinalizeText(text)) return false;
  if (looksLikeNewEstimateRequest(t)) return false;
  if (!REVISION_VERBS_RE.test(t)) return false;
  if (looksLikeNeedsSpecCorrection(t)) return false;
  // Konteks draft: kata "draft"/"item", nama komponen/item, angka
  // (perubahan kuantitas), atau penanda murah/mahal — tanpa satu pun
  // dari ini pesan generik ("ubah dong") bukan revisi yang bisa
  // dikerjakan.
  if (/\b(draft|draf|item|rab)\b/.test(t)) return true;
  if (COMPONENT_NOUN_RE.test(t)) return true;
  if (/\d/.test(t)) return true;
  if (/\b(yang\s+)?(mahal|murah|termahal|termurah|paling\s+murah|paling\s+mahal)\b/.test(t)) {
    return true;
  }
  return false;
}

/**
 * Seam routing yang dipakai view: true HANYA bila pesan ini revisi
 * draft DAN ada draft aktif DAN pengiriman ini bukan forcedAi.
 * hasActiveDraft false → false juga: tanpa draft jalurnya adalah
 * fallback jujur di view (draftRevisionNoDraftMessage), BUKAN LLM.
 */
export function shouldRouteToDraftRevision(
  msg: string,
  opts: { hasActiveDraft: boolean; forcedAi?: boolean },
): boolean {
  if (opts.forcedAi) return false;
  if (!opts.hasActiveDraft) return false;
  if (isRabFinalizeText(msg)) return false;
  return looksLikeDraftRevisionRequest(msg);
}

/** Apakah pesan menyebut komponen/item draft (konteks revisi per item). */
export function hasRevisionComponentNoun(text: string): boolean {
  return COMPONENT_NOUN_RE.test((text ?? '').toLowerCase());
}

/** Apakah pesan berbentuk permintaan RAB/estimasi BARU (ID + EN). */
export function looksLikeNewRabRequest(text: string): boolean {
  return looksLikeNewEstimateRequest(text);
}

/* ------------------------------------------------------------------ */
/* Contoh few-shot rencana (dari katalog draft ini — live18)           */
/* ------------------------------------------------------------------ */

/**
 * Contoh JSON per jenis aksi memakai id + nama NYATA dari katalog
 * draft ini. Tanpa contoh konkret model asli menghasilkan varian
 * skema (field/aksi lain) yang gagal terpetakan. Contoh tidak
 * memuat angka Rp berformat dan tidak memuat frasa stall.
 */
function buildDirectRevisionExamples(
  items: Array<{ name: string; unit: string }>,
  en: boolean,
): { id: string; en: string } {
  const find = (re: RegExp) => items.findIndex((it) => re.test(it.name));
  const poolIdx = find(/kolam/i);
  const wallIdx = find(/pasangan dinding|dinding bata|dinding.*bata/i);
  const floorIdx = find(/lantai.*(granit|keramik|tile)|keramik.*lantai|granit/i);
  const ex: Array<Record<string, unknown>> = [];
  if (poolIdx >= 0) {
    ex.push({
      itemId: `I${poolIdx + 1}`,
      item: items[poolIdx].name,
      action: 'setQty',
      newQty: 40,
      reason: en ? 'example: pool area becomes 40 m2' : 'contoh: luas kolam menjadi 40 m2',
    });
  }
  ex.push({
    item: 'beton',
    action: 'setGrade',
    newGrade: 'K-200',
    reason: en ? 'example: concrete grade becomes K-200' : 'contoh: mutu beton menjadi K-200',
  });
  if (wallIdx >= 0) {
    ex.push({
      itemId: `I${wallIdx + 1}`,
      item: items[wallIdx].name,
      action: 'setSpec',
      newSpec: 'batako',
      newName: 'Pasangan Dinding Batako t=10 cm',
      reason: en ? 'example: wall material becomes batako' : 'contoh: material dinding menjadi batako',
    });
    // Dua material dinding = dua entri setSpec pada item dinding
    // yang sama — mesin memetakan/membelahnya (Sisa 2 live19).
    ex.push({
      itemId: `I${wallIdx + 1}`,
      item: items[wallIdx].name,
      action: 'setSpec',
      newSpec: 'gypsum',
      newName: 'Partisi Gypsum t=10 cm',
      reason: en
        ? 'example: second wall material (gypsum partitions) — one setSpec per material'
        : 'contoh: material dinding kedua (partisi gypsum) — satu setSpec per material',
    });
  }
  if (floorIdx >= 0) {
    ex.push({
      itemId: `I${floorIdx + 1}`,
      item: items[floorIdx].name,
      action: 'setSpec',
      newSpec: 'keramik 60x60 murah',
      newName: 'Lantai Keramik 60x60 cm Ekonomis',
      newUnitPrice: 120000,
      priceAssumption: true,
      reason: en ? 'example: cheaper 60x60 ceramic (labelled price assumption)' : 'contoh: keramik 60x60 lebih murah (harga asumsi berlabel)',
    });
  }
  const compound = JSON.stringify({ changes: ex, notes: [] });
  const single = JSON.stringify({ changes: [ex[0]], notes: [] });
  return {
    id:
      'Contoh format (id + nama dari katalog di atas; sesuaikan isinya dengan permintaan pengguna):\n' +
      `- Satu perubahan: ${single}\n- Permintaan majemuk = beberapa entri changes dalam satu blok: ${compound}`,
    en:
      'Format examples (ids + names from the catalog above; adapt the content to the user request):\n' +
      `- One change: ${single}\n- A compound request = several changes entries in one block: ${compound}`,
  };
}

/** Contoh few-shot universal: paket kolam (id pkg:) + mutu + material. */
function buildUniversalRevisionExamples(
  draft: UniversalDraft,
  items: Array<{ description: string; __partScope?: string }>,
  en: boolean,
): { id: string; en: string } {
  const poolPart =
    draft.parts.find((p) => p.scope.keywords.some((kw) => /kolam/.test(kw))) ?? draft.parts[1] ?? draft.parts[0];
  const findItem = (re: RegExp) => items.findIndex((it) => re.test(it.description));
  const wallIdx = findItem(/pasangan dinding/i);
  const floorIdx = findItem(/lantai.*(granit|keramik|tile)|keramik.*lantai/i);
  const ex: Array<Record<string, unknown>> = [];
  if (poolPart) {
    ex.push({
      itemId: `pkg:${poolPart.scope.id}`,
      item: poolPart.scope.label,
      action: 'scaleScope',
      newAreaM2: 40,
      reason: en ? 'example: pool package area becomes 40 m2' : 'contoh: luas paket kolam menjadi 40 m2',
    });
  }
  ex.push({
    item: 'beton',
    action: 'setGrade',
    newGrade: 'K-200',
    reason: en ? 'example: concrete grade becomes K-200' : 'contoh: mutu beton menjadi K-200',
  });
  if (wallIdx >= 0) {
    ex.push({
      itemId: `I${wallIdx + 1}`,
      item: items[wallIdx].description,
      scope: items[wallIdx].__partScope,
      action: 'setSpec',
      newSpec: 'batako',
      newName: 'Pasangan Dinding Batako t=10 cm',
      reason: en ? 'example: wall material becomes batako' : 'contoh: material dinding menjadi batako',
    });
    // Dua material dinding = dua entri setSpec pada item dinding
    // yang sama — mesin memetakan/membelahnya (Sisa 2 live19).
    ex.push({
      itemId: `I${wallIdx + 1}`,
      item: items[wallIdx].description,
      scope: items[wallIdx].__partScope,
      action: 'setSpec',
      newSpec: 'gypsum',
      newName: 'Partisi Gypsum t=10 cm',
      reason: en
        ? 'example: second wall material (gypsum partitions) — one setSpec per material'
        : 'contoh: material dinding kedua (partisi gypsum) — satu setSpec per material',
    });
  }
  if (floorIdx >= 0) {
    ex.push({
      itemId: `I${floorIdx + 1}`,
      item: items[floorIdx].description,
      scope: items[floorIdx].__partScope,
      action: 'setSpec',
      newSpec: 'keramik 60x60 murah',
      newName: 'Lantai Keramik 60x60 cm Ekonomis',
      newUnitPrice: 120000,
      priceAssumption: true,
      reason: en ? 'example: cheaper 60x60 ceramic (labelled price assumption)' : 'contoh: keramik 60x60 lebih murah (harga asumsi berlabel)',
    });
  }
  const compound = JSON.stringify({ changes: ex, notes: [] });
  const single = JSON.stringify({ changes: [ex[0]], notes: [] });
  return {
    id:
      'Contoh format (id + nama dari katalog di atas; sesuaikan isinya dengan permintaan pengguna):\n' +
      `- Satu perubahan: ${single}\n- Permintaan majemuk = beberapa entri changes dalam satu blok: ${compound}`,
    en:
      'Format examples (ids + names from the catalog above; adapt the content to the user request):\n' +
      `- One change: ${single}\n- A compound request = several changes entries in one block: ${compound}`,
  };
}

/* ------------------------------------------------------------------ */
/* Prompt revisi (envelope composedReply)                              */
/* ------------------------------------------------------------------ */

export function buildDraftRevisionPrompt(
  draft: DirectRabResult,
  rawText: string,
  language: ChatLanguage,
): string {
  const en = language === 'en';
  const items = activeRevisionItems(draft);
  const g = draft.generation;
  const completion = draft.fullAiCompletion;
  const unpricedCount = items.filter((it) => !hasRevisionPrice(it)).length;
  const pricedTotal = items.reduce(
    (s, it) =>
      s + (hasRevisionPrice(it) && typeof it.totalPrice === 'number' ? it.totalPrice : 0),
    0,
  );
  const totalDirect = completion ? completion.summary.estimatedTotal : g.totalDirectCost;
  const totalPricedForVerdict = completion ? completion.summary.estimatedTotal : pricedTotal;
  const itemLines = items
    .map((it, i) => {
      const price = hasRevisionPrice(it)
        ? formatRupiah(it.unitPrice as number)
        : en
          ? '(no price yet)'
          : '(belum berharga)';
      const amount =
        hasRevisionPrice(it) && typeof it.totalPrice === 'number'
          ? formatRupiah(it.totalPrice)
          : '—';
      // CACAT 1 live18: id stabil per item (I1..In) — model merujuk
      // item lewat itemId, nama menjadi cadangan; tanpa id model
      // parafrase nama dan pemetaan gagal.
      return `id="I${i + 1}" "${it.name}" — ${en ? 'volume' : 'volume'} ${fmtQty(it.volume, en)} ${it.unit}, ${en ? 'unit price' : 'harga satuan'} ${price}, ${en ? 'amount' : 'jumlah'} ${amount}`;
    })
    .join('\n');
  const dataLines: string[] = [];
  if (en) {
    dataLines.push(
      `ACTIVE RAB DRAFT — ${draft.displayLabel} (${draft.floors} ${draft.floors === 1 ? 'floor' : 'floors'}, total area ±${draft.totalArea} m²)`,
      `Template: ${draft.templateName} — AHSP 2026, ${draft.region} price index${draft.regionIsDefault ? ' (default)' : ''}`,
      `Total direct cost: ${formatRupiah(totalDirect)}${completion ? ' (Provisional Estimate — AI assumptions)' : unpricedCount > 0 ? ` (PARTIAL — ${items.length - unpricedCount} of ${items.length} items priced)` : ''}`,
      `Total RAB: ${formatRupiah(g.totalRabCost)}`,
    );
  } else {
    dataLines.push(
      `DRAFT RAB AKTIF — ${draft.displayLabel} (${draft.floors} lantai, luas total ±${draft.totalArea} m²)`,
      `Template: ${draft.templateName} — AHSP 2026, indeks harga ${draft.region}${draft.regionIsDefault ? ' (default — lokasi tidak disebutkan)' : ''}`,
      `Total biaya langsung: ${formatRupiah(totalDirect)}${completion ? ' (Estimasi Sementara — asumsi AI)' : unpricedCount > 0 ? ` (PARSIAL — ${items.length - unpricedCount} dari ${items.length} item berharga)` : ''}`,
      `Total RAB: ${formatRupiah(g.totalRabCost)}`,
    );
  }
  if (draft.budgetIdr != null) {
    const feas = assessBudgetFeasibility({
      totalPriced: totalPricedForVerdict,
      unpricedCount,
      budgetCap: draft.budgetIdr,
    });
    dataLines.push(
      en
        ? `Budget: ${formatRupiah(draft.budgetIdr)} — verdict: ${feas.verdict}${feas.provisional ? ' (PROVISIONAL — partial total)' : ''}`
        : `Budget: ${formatRupiah(draft.budgetIdr)} — verdict: ${feas.verdict}${feas.provisional ? ' (SEMENTARA — total PARSIAL)' : ''}`,
    );
  }
  dataLines.push(
    en
      ? `Status: ${g.totalStatus ?? 'INDICATIVE'} — ${items.length} work items from a verified EZRAB template${unpricedCount > 0 ? `; ${unpricedCount} item(s) still unpriced and not counted in the total` : ''}.`
      : `Status total: ${g.totalStatus ?? 'INDICATIVE'} — ${items.length} item pekerjaan dari template terverifikasi EZRAB${unpricedCount > 0 ? `; ${unpricedCount} item belum berharga dan tidak masuk total` : ''}.`,
    en ? 'ITEM CATALOG — refer to items by itemId (the id="I.." value) and copy the name as backup:' : 'KATALOG ITEM — rujuk item lewat itemId (nilai id="I..") dan salin namanya sebagai cadangan:',
    itemLines,
  );
  const reading = en
    ? 'The user asks for a REVISION of the active RAB draft above — not a new RAB and not a needs summary. Read the request, map it onto the draft items in the data, and decide the changes per item.'
    : 'Pengguna meminta REVISI atas draft RAB yang sedang aktif di atas — bukan RAB baru dan bukan ringkasan kebutuhan. Baca permintaannya, petakan ke item-item draft di data, dan putuskan perubahannya per item.';
  // Contoh few-shot dari item draft INI (live18): model asli gagal
  // memetakan tanpa contoh konkret per jenis aksi.
  const directExamples = buildDirectRevisionExamples(items, en);
  // CATATAN: larangan menunda di butir 2 SENGAJA tidak mengutip frasa
  // stall apa pun — prompt ini sendiri tidak boleh mengandungnya (pin
  // tes: isRevisionStallText(prompt) === false).
  const instructions = en
    ? [
        '1. Decide the changes PER ITEM using only the data above — one change entry per item the user asked to change.',
        '2. Do not stall with a promise of any kind: your answer IS the change plan — output it directly, right now.',
        '3. Keep the introductory prose SHORT (1–2 sentences), with NO totals and NO Rp figures — the total is computed by the engine after this and shown separately.',
        '4. Output the plan as ONE ```json block with this schema (a single block, nothing else after it). Numbers must be JSON numbers (40, not "40"):',
        '{ "changes": [{ "itemId": "<catalog id, e.g. I3>", "item": "<item name copied from the catalog>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <number — the NEW total quantity, not a delta; setQty only>, "newSpec": "<new specification; setSpec only>", "newName": "<full replacement item name when the material itself changes, e.g. a wall material swap>", "newUnitPrice": <number, rupiah per unit; setPrice only>, "priceAssumption": <true when this price is an assumption, not from the data>, "newAreaM2": <number — new area in m² of an area-based item; scaleScope only>, "newGrade": "<concrete grade like K-200; setGrade only — applies to structural concrete items>", "reason": "<one-sentence reason>" }], "notes": ["<what was asked but cannot be mapped onto an item in the data, with the reason>"] }',
        directExamples.en,
        '5. One change may carry two effects at once (for example setSpec + newUnitPrice to change the specification and its price together) — fill in every field that applies.',
        '6. When the user asks for "the cheapest", "lower the quality", or a replacement without naming one exactly, pick a reasonable replacement from the data context and mark it as an assumption (priceAssumption: true) + write it in notes.',
        '7. Items that are not in the data must NOT be invented — write them in "notes" with the reason. A replacement price comes from the data when one exists there; when it does not exist in the data, fill newUnitPrice as a labelled assumption (priceAssumption: true) and write it in notes.',
        '8. Concrete grade changes ("use K-200 concrete") are ONE setGrade change (item: "beton", newGrade: "K-200") — the engine renames and reprices every structural concrete item from the AHSP series; do not emit per-item prices for grade changes.',
        '9. When a material itself is replaced (walls to batako/gypsum, cheaper 60x60 ceramic), emit setSpec with newName = the full replacement item name; add newUnitPrice only when the data has that price, otherwise mark priceAssumption: true. When TWO wall materials are asked for ("walls with batako and gypsum"), emit ONE setSpec PER material on the wall item — the engine maps the second material onto a matching item or splits the wall quantity into two rows; never drop the second material.',
        '10. Do NOT call any tool — all the data you need is already above; answer directly.',
      ].join('\n')
    : [
        '1. Putuskan perubahan PER ITEM hanya dari data di atas — satu entri perubahan per item yang diminta diubah.',
        '2. Jangan menunda dengan janji apa pun: jawabanmu ADALAH rencana perubahannya — langsung keluarkan rencananya.',
        '3. Prosa pengantar SINGKAT (1–2 kalimat), TANPA total dan TANPA angka Rp — total dihitung mesin sesudah ini dan ditampilkan terpisah.',
        '4. Keluarkan rencana sebagai SATU blok ```json dengan skema berikut (satu blok saja, tanpa teks lain sesudahnya). Angka harus angka JSON (40, bukan "40"):',
        '{ "changes": [{ "itemId": "<id katalog, mis. I3>", "item": "<nama item disalin dari katalog>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <angka — kuantitas BARU total, bukan selisih; hanya untuk setQty>, "newSpec": "<spesifikasi baru; hanya untuk setSpec>", "newName": "<nama item pengganti utuh bila materialnya yang berganti, mis. ganti material dinding>", "newUnitPrice": <angka rupiah per satuan; hanya untuk setPrice>, "priceAssumption": <true bila harga ini asumsi, bukan dari data>, "newAreaM2": <angka — luas baru m² untuk item berbasis luas; hanya scaleScope>, "newGrade": "<mutu beton seperti K-200; hanya setGrade — berlaku item beton struktural>", "reason": "<alasan satu kalimat>" }], "notes": ["<yang diminta tapi tidak bisa dipetakan ke item di data + alasannya>"] }',
        directExamples.id,
        '5. Satu perubahan boleh membawa dua efek sekaligus (mis. setSpec + newUnitPrice untuk ganti spesifikasi sekaligus harganya) — isi field yang berlaku.',
        '6. Bila pengguna meminta "yang termurah", "turunkan kualitas", atau pengganti tanpa menyebut pasti, pilih pengganti yang wajar dari konteks data dan nyatakan sebagai asumsi (priceAssumption: true) + tulis di notes.',
        '7. Item yang tidak ada di data JANGAN dikarang — tulis di "notes" beserta alasannya. Harga pengganti hanya dari data bila ada; bila tidak ada di data, isi newUnitPrice sebagai asumsi berlabel (priceAssumption: true) dan tulis di notes.',
        '8. Perubahan mutu beton ("beton ganti K-200") adalah SATU perubahan setGrade (item: "beton", newGrade: "K-200") — engine mengganti nama + menghargai ulang semua item beton struktural dari seri AHSP; jangan keluarkan harga per item untuk perubahan mutu.',
        '9. Bila materialnya yang diganti (dinding menjadi batako/gypsum, keramik 60x60 yang murah), keluarkan setSpec dengan newName = nama item pengganti utuh; tambahkan newUnitPrice hanya bila harga itu ada di data, selain itu tandai priceAssumption: true. Bila DUA material dinding diminta ("dinding pakai batako dan gypsum"), keluarkan SATU setSpec PER material pada item dinding — mesin memetakan material kedua ke item yang tepat atau membelah kuantitas dinding menjadi dua baris; jangan hilangkan material kedua.',
        '10. JANGAN memanggil tool apa pun — semua data yang dibutuhkan sudah ada di atas; jawab langsung.',
      ].join('\n');
  return buildComposedReplyPrompt({ userText: rawText, language, reading, dataBlock: dataLines.join('\n'), instructions });
}

/* ------------------------------------------------------------------ */
/* Parse rencana (output LLM → struktur)                               */
/* ------------------------------------------------------------------ */

const REVISION_ACTIONS = new Set(['setQty', 'setSpec', 'setPrice', 'drop', 'scaleScope', 'setGrade']);

/** Alias aksi yang wajar dari model asli (live18). */
const REVISION_ACTION_ALIASES: Record<string, DraftRevisionChange['action']> = {
  setqty: 'setQty', set_qty: 'setQty', changeqty: 'setQty', updateqty: 'setQty', quantity: 'setQty',
  setspec: 'setSpec', set_spec: 'setSpec', changespec: 'setSpec', updatespec: 'setSpec',
  replace: 'setSpec', replacespec: 'setSpec', ganti: 'setSpec',
  setprice: 'setPrice', set_price: 'setPrice', changeprice: 'setPrice', updateprice: 'setPrice',
  drop: 'drop', remove: 'drop', delete: 'drop', hapus: 'drop',
  scalescope: 'scaleScope', scale_scope: 'scaleScope', scale: 'scaleScope',
  setarea: 'scaleScope', resize: 'scaleScope', scalearea: 'scaleScope',
  setgrade: 'setGrade', set_grade: 'setGrade', changegrade: 'setGrade', grade: 'setGrade',
};

/**
 * Angka longgar dari keluaran model: 40, "40", "40 m2", "Rp120.000",
 * "120.000" (ribuan titik), "40,5" (koma desimal), "1.296.885".
 * null bila tidak terbaca sebagai angka positif.
 */
function parseLooseRevisionNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase().replace(/^rp\.?\s*/, '').replace(/\s*(m2|m²|m3|m³|m|unit|buah|titik|kg|ls|set)$/, '').trim();
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.');
  else if (/^\d+\.\d+$/.test(s)) { /* desimal titik — biarkan */ }
  else if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function looseString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function looseBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (/^(true|ya|yes|1)$/i.test(v.trim())) return true;
    if (/^(false|tidak|no|0)$/i.test(v.trim())) return false;
  }
  return undefined;
}

/** Ambil field pertama yang terisi dari daftar alias. */
function pickField(ch: Record<string, unknown>, aliases: string[]): unknown {
  for (const a of aliases) if (ch[a] !== undefined && ch[a] !== null) return ch[a];
  return undefined;
}

/**
 * Koersi satu change mentah → change sah, atau alasan buang.
 * Toleran terhadap varian wajar model (alias field/aksi, angka
 * string, reason null) tetapi tetap menolak change yang tidak
 * bisa dihargai/diterapkan engine (mutu tak terbaca, angka ≤ 0,
 * aksi tanpa field wajibnya).
 */
function coerceRevisionChange(
  c: unknown,
): { change: DraftRevisionChange } | { dropReason: string } {
  if (c == null || typeof c !== 'object' || Array.isArray(c)) {
    return { dropReason: 'entri perubahan bukan objek' };
  }
  const ch = c as Record<string, unknown>;
  const itemId = looseString(pickField(ch, ['itemId', 'id', 'ref']));
  const itemName = looseString(pickField(ch, ['item', 'name', 'target', 'package', 'paket', 'itemName', 'description']));
  const item = itemName ?? itemId;
  if (!item) return { dropReason: 'perubahan tanpa item/itemId' };
  const scope = looseString(pickField(ch, ['scope', 'packageLabel', 'part'])) ?? undefined;
  const newQty = parseLooseRevisionNumber(pickField(ch, ['newQty', 'qty', 'quantity', 'volume', 'newVolume']));
  const newAreaM2 = parseLooseRevisionNumber(pickField(ch, ['newAreaM2', 'area', 'areaM2', 'newArea', 'luas']));
  const newUnitPrice = parseLooseRevisionNumber(pickField(ch, ['newUnitPrice', 'unitPrice', 'price', 'harga']));
  const newSpec = looseString(pickField(ch, ['newSpec', 'spec', 'spesifikasi']));
  const newName = looseString(pickField(ch, ['newName', 'replacement', 'replacementName', 'namaBaru']));
  const newGradeRaw = looseString(pickField(ch, ['newGrade', 'grade', 'mutu']));
  const newGrade = newGradeRaw && parseConcreteGradeTarget(newGradeRaw) ? newGradeRaw : null;
  if (newGradeRaw && !newGrade) {
    return { dropReason: `mutu "${newGradeRaw}" pada "${item}" tidak terbaca sebagai K-xxx / f'c` };
  }
  const rawAction = looseString(pickField(ch, ['action', 'aksi', 'type']));
  let action: DraftRevisionChange['action'] | null = null;
  if (rawAction) {
    if (REVISION_ACTIONS.has(rawAction)) action = rawAction as DraftRevisionChange['action'];
    else action = REVISION_ACTION_ALIASES[rawAction.toLowerCase().replace(/[\s-]/g, '_')] ?? REVISION_ACTION_ALIASES[rawAction.toLowerCase()] ?? null;
  }
  if (!action) {
    // Inferensi aksi dari field yang terisi (hanya bila tak ambigu).
    if (newGrade) action = 'setGrade';
    else if (newAreaM2 != null) action = 'scaleScope';
    else if (newName || newSpec) action = 'setSpec';
    else if (newQty != null) action = 'setQty';
    else if (newUnitPrice != null) action = 'setPrice';
  }
  if (!action) return { dropReason: `aksi "${rawAction ?? ''}" pada "${item}" tidak dikenal` };
  const change: DraftRevisionChange = { item, action };
  if (itemId) change.itemId = itemId;
  if (scope) change.scope = scope;
  if (newQty != null) change.newQty = newQty;
  if (newAreaM2 != null) change.newAreaM2 = newAreaM2;
  if (newUnitPrice != null) change.newUnitPrice = newUnitPrice;
  if (newSpec) change.newSpec = newSpec;
  if (newName) change.newName = newName;
  if (newGrade) change.newGrade = newGrade;
  const pa = looseBool(pickField(ch, ['priceAssumption', 'asumsi']));
  if (pa !== undefined) change.priceAssumption = pa;
  const reason = looseString(pickField(ch, ['reason', 'alasan']));
  if (reason) change.reason = reason;
  // Field wajib per aksi — dengan penyelamatan niat yang jelas:
  // setSpec ber-harga tanpa spek/nama = perubahan harga; setQty
  // ber-luas = penskalaan; scaleScope ber-qty = luas dari qty.
  if (change.action === 'setSpec' && change.newSpec == null && change.newName == null) {
    if (change.newUnitPrice != null) change.action = 'setPrice';
    else return { dropReason: `setSpec pada "${item}" tanpa spesifikasi/nama pengganti` };
  }
  if (change.action === 'setQty' && change.newQty == null) {
    if (change.newAreaM2 != null) change.action = 'scaleScope';
    else return { dropReason: `setQty pada "${item}" tanpa kuantitas baru` };
  }
  if (change.action === 'scaleScope' && change.newAreaM2 == null) {
    if (change.newQty != null) change.newAreaM2 = change.newQty;
    else return { dropReason: `scaleScope pada "${item}" tanpa luas baru` };
  }
  if (change.action === 'setPrice' && change.newUnitPrice == null) {
    return { dropReason: `setPrice pada "${item}" tanpa harga baru` };
  }
  if (change.action === 'setGrade' && change.newGrade == null) {
    return { dropReason: `setGrade pada "${item}" tanpa mutu baru` };
  }
  return { change };
}

/** Perbaikan JSON ringan: koma menggantung sebelum } atau ]. */
function repairRevisionJson(s: string): string {
  return s.replace(/,\s*([}\]])/g, '$1');
}

function tryParseRevisionJson(s: string): unknown {
  try {
    return JSON.parse(s.trim());
  } catch {
    try {
      return JSON.parse(repairRevisionJson(s.trim()));
    } catch {
      return undefined;
    }
  }
}

/** Potongan {...} seimbang pertama yang memuat kunci rencana. */
function extractBalancedRevisionObject(text: string): string | null {
  const keyIdx = text.search(/"(changes|perubahan|plan|revisions)"/);
  const start = keyIdx >= 0 ? text.lastIndexOf('{', keyIdx) : text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function revisionChangesFromParsed(parsed: unknown): { rawChanges: unknown[]; notes: string[] } | null {
  if (Array.isArray(parsed)) return { rawChanges: parsed, notes: [] };
  if (parsed == null || typeof parsed !== 'object') return null;
  const raw = parsed as Record<string, unknown>;
  const rawChanges = pickField(raw, ['changes', 'perubahan', 'plan', 'revisions']);
  if (!Array.isArray(rawChanges)) return null;
  const notesRaw = pickField(raw, ['notes', 'catatan']);
  const notes: string[] = Array.isArray(notesRaw)
    ? (notesRaw as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim())
    : [];
  return { rawChanges, notes };
}

export interface DraftRevisionPlanParse {
  plan: DraftRevisionPlan | null;
  /** Change yang dibuang parser + alasannya (dinyatakan terbuka). */
  dropped: string[];
  failure: 'none' | 'no-json' | 'empty' | 'no-valid-changes';
}

/**
 * Parse rencana revisi dari balasan model — TOLERAN (CACAT 1
 * live18): pagar ```json, pagar polos, JSON berbalut prosa, array
 * polos, koma menggantung, alias field/aksi, angka string. Change
 * cacat dibuang PER-CHANGE dengan catatan — tidak lagi
 * men-null-kan seluruh rencana (satu change rusak di antara yang
 * valid sebelumnya menolak revisi majemuk live secara total).
 * Plan null hanya bila JSON tidak ditemukan, changes kosong, atau
 * tidak ada satu pun change sah.
 */
export function parseDraftRevisionPlanDetailed(replyText: string): DraftRevisionPlanParse {
  const text = replyText ?? '';
  const candidates: string[] = [];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fm: RegExpExecArray | null;
  while ((fm = fenceRe.exec(text)) !== null) candidates.push(fm[1]);
  const balanced = extractBalancedRevisionObject(text);
  if (balanced) candidates.push(balanced);
  candidates.push(text);
  let found: { rawChanges: unknown[]; notes: string[] } | null = null;
  for (const cand of candidates) {
    const parsed = tryParseRevisionJson(cand);
    if (parsed === undefined) continue;
    const got = revisionChangesFromParsed(parsed);
    if (got) { found = got; break; }
  }
  if (!found) return { plan: null, dropped: [], failure: 'no-json' };
  if (found.rawChanges.length === 0) return { plan: null, dropped: [], failure: 'empty' };
  const changes: DraftRevisionChange[] = [];
  const dropped: string[] = [];
  for (const c of found.rawChanges) {
    const r = coerceRevisionChange(c);
    if ('change' in r) changes.push(r.change);
    else dropped.push(r.dropReason);
  }
  if (changes.length === 0) return { plan: null, dropped, failure: 'no-valid-changes' };
  const notes = [...found.notes];
  for (const d of dropped) notes.push(`Perubahan tidak terbaca dan dibuang: ${d}.`);
  return { plan: { changes, notes }, dropped, failure: 'none' };
}

export function parseDraftRevisionPlan(replyText: string): DraftRevisionPlan | null {
  return parseDraftRevisionPlanDetailed(replyText).plan;
}

/* ------------------------------------------------------------------ */
/* Terapkan rencana (deterministik — TIDAK MUTASI draft asli)          */
/* ------------------------------------------------------------------ */

/**
 * Cocokkan nama change ke TEPAT SATU item draft (CACAT 1 live18 —
 * pemetaan toleran berlapis): persis ternormalisasi → substring
 * unik → skor token unik-terbaik (parafrase wajar model, mis.
 * "Dinding bata ringan" → "Pasangan Dinding Bata Ringan t=10 cm";
 * "keramik 60x60" → item lantai 60x60 lewat token dimensi).
 * Bila change membawa scope paket, kandidat dibatasi paket itu.
 * Tidak cocok / ambigu → unapplied + alasan jujur (ambigu
 * menyebut kandidatnya agar pengguna bisa memperjelas).
 */
function findRevisionItemIndex(
  items: Array<{ name: string }>,
  changeItem: string,
  opts?: { scope?: string; itemScopes?: Array<string | undefined> },
): { ok: true; index: number } | { ok: false; reason: string } {
  const norm = normalizeRevisionName(changeItem);
  if (!norm) return { ok: false, reason: `item "${changeItem}" tidak ada di draft ini` };
  let candidates = items.map((_, i) => i);
  if (opts?.scope && opts.itemScopes) {
    const scopeNorm = normalizeRevisionName(opts.scope.replace(/^pkg:/i, ''));
    const scoped = candidates.filter((i) => {
      const s = opts.itemScopes![i];
      if (!s) return false;
      const sn = normalizeRevisionName(s);
      return sn === scopeNorm || sn.includes(scopeNorm) || scopeNorm.includes(sn);
    });
    if (scoped.length > 0) candidates = scoped;
  }
  const norms = items.map((it) => normalizeRevisionName(it.name));
  const exact = candidates.find((i) => norms[i] === norm);
  if (exact != null) return { ok: true, index: exact };
  const subs = candidates.filter((i) => norms[i].includes(norm) || norm.includes(norms[i]));
  if (subs.length === 1) return { ok: true, index: subs[0] };
  // Skor token: parafrase wajar yang bukan substring utuh.
  const changeTokens = revisionNameTokens(changeItem);
  const scored = candidates
    .map((i) => ({ i, score: revisionTokenScore(changeTokens, revisionNameTokens(items[i].name)) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  if (scored.length > 0) {
    const best = scored[0];
    const second = scored[1];
    if (best.score >= 2 && (!second || best.score > second.score)) {
      return { ok: true, index: best.i };
    }
    if (subs.length > 0 || best.score >= 1) {
      const names = (subs.length > 0 ? subs : scored.map((s) => s.i))
        .slice(0, 4)
        .map((i) => `"${items[i].name}"`)
        .join(', ');
      return {
        ok: false,
        reason: `item "${changeItem}" ambigu — cocok dengan beberapa item di draft (${names}); sebutkan nama item yang lebih lengkap`,
      };
    }
  }
  if (subs.length > 1) {
    return { ok: false, reason: `item "${changeItem}" ambigu — cocok dengan ${subs.length} item di draft` };
  }
  return { ok: false, reason: `item "${changeItem}" tidak ada di draft ini` };
}

export function applyDraftRevisionPlan(
  draft: DirectRabResult,
  plan: DraftRevisionPlan,
  opts?: { rawText?: string },
): DraftRevisionApplyResult {
  const baseItems = activeRevisionItems(draft);
  const items = baseItems.map((it) => ({ ...it }));
  const applied: DraftRevisionAppliedChange[] = [];
  const unapplied: DraftRevisionUnappliedChange[] = [];
  // Salinan generation: nama work item mengikuti rename, flag (est.)
  // mengikuti harga-asumsi, item drop keluar — agar formatter + push
  // membaca draft revisi yang sama dengan tabel chat. Kuantitas work
  // item SENGAJA tidak diubah: logika delta mapper push memakai nilai
  // lama sebagai pembanding (lihat directRabPush.ts).
  const workItems = draft.generation.workItems.map((w) => ({ ...w }));
  const findWorkItem = (wbsCode?: string | null, name?: string | null) =>
    workItems.find(
      (w) => (wbsCode != null && w.wbsCode === wbsCode) || (name != null && w.name === name),
    );
  // Item yang totalnya dihitung ulang — berbasis identitas objek
  // (pembelahan dinding menyisipkan baris baru sehingga indeks
  // bergeser; Sisa 2 live19).
  const changedTotalItems = new Set<(typeof items)[number]>();
  // Katalog id prompt (I1..In) → objek item klon (identitas objek
  // bertahan melewati rename/drop item lain — live18).
  const catalogById = new Map<string, (typeof items)[number]>();
  items.forEach((it, i) => catalogById.set(`I${i + 1}`, it));
  const resolveDirectIndex = (
    change: DraftRevisionChange,
  ): { ok: true; index: number } | { ok: false; reason: string } => {
    const idRef = change.itemId ?? (/^I\d+$/i.test(change.item.trim()) ? change.item.trim() : null);
    if (idRef) {
      const obj = catalogById.get(idRef.toUpperCase());
      if (obj) {
        const idx = items.indexOf(obj);
        if (idx >= 0) return { ok: true, index: idx };
        return { ok: false, reason: `item ${idRef.toUpperCase()} sudah dihapus dari draft revisi ini` };
      }
    }
    return findRevisionItemIndex(items, change.item);
  };
  let priceChangedCount = 0;
  let qtyChangedCount = 0;
  let assumedTotal = 0;
  const filledDetails: FullAiCompletionSummary['filledDetails'] = [];

  // Sisa 2 live19: material dinding yang sudah diterapkan ke satu
  // item pada rencana ini (material kedua → pemetaan/pembelahan,
  // bukan penimpaan diam-diam).
  const wallMatByItem = new Map<
    (typeof items)[number],
    { mat: WallMaterialDef; change: DraftRevisionChange }
  >();
  type DirectItem = (typeof items)[number];
  type DirectWorkItem = (typeof workItems)[number];
  const priceDirectWallRow = (
    item: DirectItem,
    mat: WallMaterialDef,
    change: DraftRevisionChange,
    wiForRow: DirectWorkItem | undefined,
  ): string => {
    if (change.newUnitPrice != null) {
      item.unitPrice = change.newUnitPrice;
      priceChangedCount += 1;
      changedTotalItems.add(item);
      if (change.priceAssumption) {
        if (wiForRow) wiForRow.isPriceFabricated = true;
        assumedTotal += change.newUnitPrice * item.volume;
      }
      filledDetails.push({
        description: item.name,
        unitPrice: change.newUnitPrice,
        unit: item.unit,
        spec: change.newSpec ?? mat.token,
        basis: change.reason ?? 'revisi draft chat',
      });
      return `harga satuan diubah${change.priceAssumption ? ' (estimasi AI — asumsi, bukan harga resmi)' : ''}`;
    }
    const resolved = resolveReplacementAhspPrice(item.name, item.unit);
    if (resolved) {
      item.unitPrice = resolved.hspPrice;
      priceChangedCount += 1;
      changedTotalItems.add(item);
      if (wiForRow) {
        wiForRow.ahspCode = resolved.ahspCode;
        wiForRow.isPriceFabricated = false;
      }
      filledDetails.push({
        description: item.name,
        unitPrice: resolved.hspPrice,
        unit: item.unit,
        spec: `material dinding ${mat.label}`,
        basis: `AHSP ${resolved.ahspCode}`,
      });
      return `harga dari katalog AHSP resmi ${resolved.ahspCode}`;
    }
    // Harga tak teresolusi: sentinel tak berharga (tampil "—",
    // total parsial) — tidak pernah Rp0 karangan.
    item.unitPrice = 0;
    changedTotalItems.add(item);
    return 'harga pengganti belum teresolusi — item sementara tidak masuk total (parsial)';
  };
  const findUnusedDirectWallTarget = (
    mat: WallMaterialDef,
    exclude: DirectItem,
  ): DirectItem | null => {
    const wanted = items.filter(
      (x) => x !== exclude && isWallMasonryItemName(x.name) && !wallMatByItem.has(x),
    );
    const preferred = mat.masonry
      ? wanted.filter((x) => !isPartitionItemName(x.name))
      : wanted.filter((x) => isPartitionItemName(x.name));
    return preferred[0] ?? wanted[0] ?? null;
  };
  /** Belah satu item dinding direct menjadi dua baris material. */
  const splitDirectWallItem = (
    it: DirectItem,
    wi: DirectWorkItem | undefined,
    first: { mat: WallMaterialDef; change: DraftRevisionChange },
    second: { mat: WallMaterialDef; change: DraftRevisionChange },
    totalVolume: number,
  ): { detail: string; row2: DirectItem } => {
    // Akuntansi harga-asumsi perubahan pertama dihitung ulang atas
    // volume baris hasil belah (bukan volume penuh asal).
    if (first.change.priceAssumption && first.change.newUnitPrice != null) {
      assumedTotal -= first.change.newUnitPrice * totalVolume;
      priceChangedCount -= 1;
    }
    const prevDetailIdx = filledDetails.findIndex((d) => d.description === it.name);
    if (prevDetailIdx >= 0) filledDetails.splice(prevDetailIdx, 1);
    const origDesc = it.name;
    const rows = first.mat.masonry || !second.mat.masonry ? [first, second] : [second, first];
    const mixed = rows[0].mat.masonry !== rows[1].mat.masonry;
    const { firstShare, basis } = wallSplitProportion(
      items.map((x) => ({ name: x.name, volume: x.volume, unit: x.unit })),
      totalVolume,
      mixed,
    );
    const { v1, v2 } = splitWallVolumes(totalVolume, firstShare);
    const row1Name = wallMaterialRowName(origDesc, rows[0].mat);
    const row2Name = wallMaterialRowName(origDesc, rows[1].mat);
    it.name = row1Name;
    it.volume = v1;
    if (wi) wi.name = row1Name;
    const price1 = priceDirectWallRow(it, rows[0].mat, rows[0].change, wi);
    const row2: DirectItem = { ...it, name: row2Name, volume: v2 };
    items.splice(items.indexOf(it) + 1, 0, row2);
    let wi2: DirectWorkItem | undefined;
    if (wi) {
      wi2 = {
        ...wi,
        workItemId: `${wi.workItemId}:split:${rows[1].mat.token.replace(/\s+/g, '-')}`,
        name: row2Name,
        quantity: v2,
      };
      workItems.splice(workItems.indexOf(wi) + 1, 0, wi2);
    }
    const price2 = priceDirectWallRow(row2, rows[1].mat, rows[1].change, wi2);
    if (wi2) {
      wi2.unitPrice = typeof row2.unitPrice === 'number' ? row2.unitPrice : 0;
      wi2.totalPrice = Math.round(v2 * wi2.unitPrice);
    }
    wallMatByItem.set(it, rows[0]);
    wallMatByItem.set(row2, rows[1]);
    qtyChangedCount += 1;
    const detail =
      `Item dinding dibelah menjadi dua baris: ${row1Name} ${fmtQty(v1, false)} ${it.unit} (${price1}) + ` +
      `${row2Name} ${fmtQty(v2, false)} ${it.unit} (${price2}); jumlah ${fmtQty(totalVolume, false)} ${it.unit} sama dengan volume asal; ${basis}. ` +
      'Item turunan dinding (plesteran/acian/cat) tidak diubah.';
    return { detail, row2 };
  };

  const applyDirectChange = (change: DraftRevisionChange): void => {
    // setGrade (Cacat A2): mutu beton berlaku ke item beton
    // struktural — target spesifik bila change.item menunjuk tepat
    // satu item struktural, selain itu semua item struktural.
    // Harga dari seri AHSP resmi (bukan asumsi AI).
    if (change.action === 'setGrade') {
      const target = change.newGrade ? parseConcreteGradeTarget(change.newGrade) : null;
      if (!target) {
        unapplied.push({ change, reason: `mutu beton "${change.newGrade ?? ''}" tidak terbaca sebagai K-xxx / f'c` });
        return;
      }
      const priced = resolveConcreteGradePrice(target);
      if (!priced) {
        unapplied.push({
          change,
          reason: `harga AHSP resmi untuk mutu ${target.pair.kLabel} tidak teresolusi penuh — mutu tidak diganti tanpa harga resmi`,
        });
        return;
      }
      const specific = resolveDirectIndex(change);
      let targets: number[] = [];
      if (specific.ok && isStructuralConcreteItem(items[specific.index].name)) {
        targets = [specific.index];
      } else if (specific.ok) {
        unapplied.push({
          change,
          reason: `item "${items[specific.index].name}" bukan item beton struktural bermutu — mutu beton tidak berlaku di sana`,
        });
        return;
      } else {
        targets = items
          .map((it, i) => (isStructuralConcreteItem(it.name) ? i : -1))
          .filter((i) => i >= 0);
      }
      if (targets.length === 0) {
        unapplied.push({ change, reason: 'draft ini tidak memuat item beton struktural bermutu (K-xxx / f\'c)' });
        return;
      }
      const renamedNames: string[] = [];
      let anyOfficial = false;
      let anyAdjusted = false;
      for (const idx of targets) {
        const it = items[idx];
        const before = it.name;
        // Item komposit bertulang hanya disesuaikan selisih mutu
        // resmi; item berharga seri AHSP menerima harga seri utuh.
        const adjusted = resolveGradeAdjustedPrice(it.unitPrice, it.name, target);
        if (!adjusted) continue;
        it.name = renameConcreteGrade(it.name, target) ?? it.name;
        it.unitPrice = adjusted.unitPrice;
        changedTotalItems.add(it);
        priceChangedCount += 1;
        if (adjusted.official) anyOfficial = true;
        else anyAdjusted = true;
        const wi = findWorkItem(it.wbsCode, before);
        if (wi) {
          // Konvensi apply yang ada: workItem hanya mengikuti nama +
          // flag harga (kuantitas/harga workItem adalah pembanding
          // delta push — lihat catatan di atas).
          wi.name = it.name;
          if (adjusted.official) {
            wi.ahspCode = adjusted.ahspCode;
            wi.isPriceFabricated = false;
          }
        }
        filledDetails.push({
          description: it.name,
          unitPrice: adjusted.unitPrice,
          unit: it.unit,
          spec: `mutu beton ${target.pair.kLabel}`,
          basis: adjusted.official
            ? `AHSP ${adjusted.ahspCode} (${target.pair.kLabel}, f'c ${fmtConcreteFc(target.pair.fc)} MPa)`
            : `harga asal disesuaikan selisih mutu AHSP ${adjusted.ahspCode} (${target.pair.kLabel})`,
        });
        renamedNames.push(it.name);
      }
      if (renamedNames.length === 0) {
        unapplied.push({
          change,
          reason: `penyesuaian harga mutu ${target.pair.kLabel} tidak menghasilkan harga sah pada item struktural draft ini`,
        });
        return;
      }
      applied.push({
        change,
        itemName: renamedNames.length === 1 ? renamedNames[0] : 'Beton struktural',
        // Pengungkapan = baris tabel hasil yang menampilkan mutu
        // target (MINOR live18), dihitung dari tabel hasil dan
        // dirinci berlabel K + berlabel f'c setara (Sisa 3 live19).
        detail: `Mutu beton menjadi ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) pada ${formatConcreteGradeCount(items.map((x) => x.name), target)} — ${anyOfficial && !anyAdjusted ? `harga seri AHSP resmi ${priced.ahspCode}` : 'harga disesuaikan selisih mutu AHSP resmi (basis harga asal dipertahankan)'}${target.downgraded ? ` (mutu diminta di atas seri AHSP tertinggi — memakai f'c ${fmtConcreteFc(target.pair.fc)} MPa)` : ''}`,
      });
      return;
    }
    const found = resolveDirectIndex(change);
    if (!found.ok) {
      unapplied.push({ change, reason: found.reason });
      return;
    }
    const it = items[found.index];
    const origName = it.name;
    const origUnitPrice = it.unitPrice;
    // Validasi pertahanan (parse sudah memvalidasi — apply tidak pernah
    // percaya plan mentah): angka tak valid → unapplied, bukan diterapkan.
    if (
      change.newQty != null &&
      !(Number.isFinite(change.newQty) && change.newQty > 0)
    ) {
      unapplied.push({
        change,
        reason: `kuantitas baru "${change.newQty}" tidak valid (harus angka > 0)`,
      });
      return;
    }
    if (
      change.newUnitPrice != null &&
      !(Number.isFinite(change.newUnitPrice) && change.newUnitPrice > 0)
    ) {
      unapplied.push({
        change,
        reason: `harga baru "${change.newUnitPrice}" tidak valid (harus angka > 0)`,
      });
      return;
    }
    if (change.newSpec != null && change.newSpec.trim() === '') {
      unapplied.push({ change, reason: 'spesifikasi baru kosong' });
      return;
    }
    const wi = findWorkItem(it.wbsCode, origName);

    if (change.action === 'drop') {
      items.splice(found.index, 1);
      if (wi) workItems.splice(workItems.indexOf(wi), 1);
      applied.push({ change, itemName: origName, detail: 'Item dihapus dari draft' });
      return;
    }

    const parts: string[] = [];
    // scaleScope pada draft langsung: tidak ada paket template untuk
    // diskalakan — item berbasis luas (m²) menerima luas baru sebagai
    // kuantitas; selain itu jujur tidak terpetakan.
    if (change.action === 'scaleScope') {
      const unitNorm = (it.unit ?? '').toLowerCase().replace('²', '2');
      if (unitNorm === 'm2' && change.newAreaM2 != null) {
        it.volume = change.newAreaM2;
        qtyChangedCount += 1;
        changedTotalItems.add(it);
        parts.push(`Luas menjadi ${fmtQty(change.newAreaM2, false)} ${it.unit}`);
      } else {
        unapplied.push({
          change,
          reason: `draft langsung tidak punya paket template untuk diskalakan — sebut item "${origName}" beserta kuantitas barunya`,
        });
        return;
      }
    }
    // setQty (atau efek kuantitas pada change gabungan).
    if (change.newQty != null) {
      it.volume = change.newQty;
      qtyChangedCount += 1;
      changedTotalItems.add(it);
      parts.push(`Volume menjadi ${fmtQty(change.newQty, false)} ${it.unit}`);
    }
    // Material dinding kedua untuk item yang sama (Sisa 2):
    // petakan ke item lain yang tepat, atau belah itemnya.
    const changeMat =
      change.action === 'setSpec'
        ? wallMaterialOfText(`${change.newName ?? ''} ${change.newSpec ?? ''}`)
        : null;
    if (changeMat && isWallMasonryItemName(origName)) {
      const prev = wallMatByItem.get(it);
      if (prev && prev.mat.label !== changeMat.label) {
        const retarget = findUnusedDirectWallTarget(changeMat, it);
        if (retarget) {
          const targetOrig = retarget.name;
          const targetWi = findWorkItem(retarget.wbsCode, targetOrig);
          retarget.name = wallMaterialRowName(targetOrig, changeMat);
          if (targetWi) targetWi.name = retarget.name;
          const priceNote = priceDirectWallRow(retarget, changeMat, change, targetWi);
          wallMatByItem.set(retarget, { mat: changeMat, change });
          const detail =
            `Material ${changeMat.label} dipetakan ke item "${targetOrig}" menjadi ${retarget.name} ` +
            `(item dinding pertama tetap ${prev.mat.label}); ${priceNote}`;
          applied.push({ change, itemName: targetOrig, detail });
          return;
        }
        const { detail } = splitDirectWallItem(
          it,
          wi,
          prev,
          { mat: changeMat, change },
          it.volume,
        );
        const prevApplied = applied.find((a) => a.change === prev.change);
        if (prevApplied) {
          prevApplied.detail += ` (volume akhir ${fmtQty(it.volume, false)} ${it.unit} sesudah pembelahan dua material)`;
        }
        applied.push({
          change,
          itemName: origName,
          detail: parts.length > 0 ? `${parts.join('; ')}; ${detail}` : detail,
        });
        return;
      }
    }
    // setSpec (atau efek spesifikasi pada change gabungan). newName =
    // ganti material utuh: nama diganti persis; tanpa newName nama
    // ditambahi penanda revisi (konvensi lama).
    if (change.newName != null) {
      it.name = change.newName;
      if (wi) wi.name = change.newName;
      parts.push(`Item diganti menjadi ${change.newName}${change.newSpec ? ` (${change.newSpec})` : ''}`);
    } else if (change.newSpec != null) {
      const newName = `${origName} (revisi: ${change.newSpec})`;
      it.name = newName;
      if (wi) wi.name = newName;
      parts.push(`Spesifikasi menjadi ${change.newSpec}`);
    }
    // setPrice (atau efek harga pada change gabungan).
    if (change.newUnitPrice != null) {
      it.unitPrice = change.newUnitPrice;
      priceChangedCount += 1;
      changedTotalItems.add(it);
      if (change.priceAssumption && wi) wi.isPriceFabricated = true;
      if (change.priceAssumption) assumedTotal += change.newUnitPrice * it.volume;
      filledDetails.push({
        description: it.name,
        unitPrice: change.newUnitPrice,
        unit: it.unit,
        spec: change.newSpec ?? change.reason ?? 'revisi harga',
        basis: change.reason ?? 'revisi draft chat',
      });
      const dir =
        typeof origUnitPrice === 'number' && Number.isFinite(origUnitPrice) && origUnitPrice > 0
          ? change.newUnitPrice > origUnitPrice
            ? 'dinaikkan'
            : change.newUnitPrice < origUnitPrice
              ? 'diturunkan'
              : 'diubah'
          : 'diisi';
      parts.push(
        `Harga satuan ${dir}${change.priceAssumption ? ' (estimasi AI — asumsi, bukan harga resmi)' : ''}`,
      );
    }
    if (parts.length === 0) {
      // Tidak ada efek yang bisa diterapkan (tak mungkin lolos parse —
      // pertahanan saja).
      unapplied.push({ change, reason: `perubahan untuk "${origName}" tidak memuat efek yang bisa diterapkan` });
      return;
    }
    // Kuantitas yang berubah tanpa harga baru tetap memakai volume
    // revisi di total (totalPrice dihitung ulang di bawah).
    if (changeMat && isWallMasonryItemName(it.name)) {
      wallMatByItem.set(it, { mat: changeMat, change });
    }
    applied.push({ change, itemName: origName, detail: parts.join('; ') });
  };

  for (const change of plan.changes) {
    applyDirectChange(change);
  }

  // Akuntansi klausa eksplisit (Sisa 2b live19) — cerminan jalur
  // universal: material dinding yang hilang dilengkapi mesin,
  // klausa lain yang tidak terpetakan dinyatakan terbuka.
  if (opts?.rawText) {
    const rawText = opts.rawText;
    const requestedMats = requestedWallMaterials(rawText);
    for (const mat of requestedMats) {
      const represented = items.some((x) => wallItemMaterial(x.name)?.label === mat.label);
      if (represented) continue;
      const synthetic: DraftRevisionChange = {
        item: mat.label,
        action: 'setSpec',
        newSpec: mat.token,
        reason: 'Dilengkapi dari instruksi eksplisit Anda (rencana perubahan tidak memuat material ini)',
      };
      const wallItems = items.filter((x) => isWallMasonryItemName(x.name));
      if (wallItems.length === 0) {
        unapplied.push({
          change: synthetic,
          reason: `draft ini tidak memuat item dinding/partisi untuk material ${mat.label}`,
        });
        continue;
      }
      const splitHost =
        wallItems.find((x) => wallMatByItem.has(x)) ??
        wallItems.find((x) => !isPartitionItemName(x.name)) ??
        wallItems[0];
      const unused = findUnusedDirectWallTarget(mat, splitHost);
      if (unused) {
        synthetic.item = unused.name;
        synthetic.newName = wallMaterialRowName(unused.name, mat);
        applyDirectChange(synthetic);
        continue;
      }
      const hostPrev = wallMatByItem.get(splitHost);
      const hostMat =
        hostPrev?.mat ??
        wallItemMaterial(splitHost.name) ??
        requestedMats.find((m) => m.label !== mat.label) ??
        null;
      if (!hostMat || hostMat.label === mat.label) {
        synthetic.item = splitHost.name;
        synthetic.newName = wallMaterialRowName(splitHost.name, mat);
        applyDirectChange(synthetic);
        continue;
      }
      const hostChange: DraftRevisionChange =
        hostPrev?.change ?? {
          item: splitHost.name,
          action: 'setSpec',
          newSpec: hostMat.token,
          newName: wallMaterialRowName(splitHost.name, hostMat),
          reason: synthetic.reason,
        };
      synthetic.item = splitHost.name;
      synthetic.newName = wallMaterialRowName(splitHost.name, mat);
      if (hostPrev) {
        applyDirectChange(synthetic);
      } else if (requestedMats.some((m) => m.label === hostMat.label)) {
        applyDirectChange(hostChange);
        applyDirectChange(synthetic);
      } else {
        const hostOrig = splitHost.name;
        const { detail } = splitDirectWallItem(
          splitHost,
          findWorkItem(splitHost.wbsCode, hostOrig),
          { mat: hostMat, change: hostChange },
          { mat, change: synthetic },
          splitHost.volume,
        );
        applied.push({ change: synthetic, itemName: hostOrig, detail });
      }
    }
    const gradeTarget = parseConcreteGradeTarget(rawText);
    if (
      gradeTarget &&
      /\b(beton|mutu)\b/.test(rawText.toLowerCase()) &&
      !applied.some((a) => a.change.action === 'setGrade')
    ) {
      unapplied.push({
        change: { item: 'beton', action: 'setGrade', newGrade: gradeTarget.requestedLabel },
        reason: 'rencana perubahan tidak memuat penerapan mutu beton ini',
      });
    }
    for (const clause of netAreaClauses(rawText.toLowerCase())) {
      const hit = findRevisionItemIndex(items, clause.phrase);
      if (!hit.ok) continue;
      const target = items[hit.index];
      if ((target.unit ?? '').toLowerCase().replace('²', '2') !== 'm2') continue;
      const scaled = applied.some(
        (a) =>
          (a.change.action === 'scaleScope' || a.change.action === 'setQty') &&
          a.itemName === target.name,
      );
      if (!scaled) {
        unapplied.push({
          change: { item: target.name, action: 'scaleScope', newAreaM2: clause.area },
          reason: 'rencana perubahan tidak memuat penskalaan item ini',
        });
      }
    }
    const floorClause = floorCeramicClause(rawText.toLowerCase());
    if (
      floorClause &&
      !applied.some((a) =>
        `${a.change.newName ?? ''} ${a.change.newSpec ?? ''}`.toLowerCase().includes(floorClause),
      )
    ) {
      unapplied.push({
        change: { item: `keramik ${floorClause}`, action: 'setSpec', newSpec: `keramik ${floorClause}` },
        reason: 'rencana perubahan tidak memuat penggantian keramik lantai ini',
      });
    }
    // Tukar material lantai eksplisit (SISA 2 live20) — cerminan
    // akuntansi universal.
    const swapAcc = parseFloorSwapClause(rawText.toLowerCase());
    if (swapAcc && !plan.notes.some((n) => n.includes(swapAcc.phrase))) {
      const represented = applied.some((a) => {
        const txt = `${a.change.newName ?? ''} ${a.change.newSpec ?? ''}`.toLowerCase();
        return (
          txt.includes(swapAcc.toSearch) &&
          (swapAcc.sizeToken == null || txt.includes(swapAcc.sizeToken))
        );
      });
      if (!represented) {
        let reason = 'rencana perubahan tidak memuat penukaran material lantai ini';
        if (swapAcc.sizeToken) {
          const floorItem = items.find((x) => /lantai/i.test(x.name));
          const variant = resolveSizedVariant(
            buildFloorSwapName(floorItem?.name ?? 'Lantai', swapAcc, swapAcc.sizeToken),
            floorItem?.unit ?? 'm2',
            swapAcc.sizeToken,
            swapAcc.toSearch,
          );
          if (!variant.exists) {
            reason =
              `varian ${swapAcc.toMat} ${swapAcc.sizeToken} tidak ditemukan di katalog AHSP` +
              (variant.availableSizes.length > 0
                ? ` (ukuran ${swapAcc.toMat} yang tersedia: ${variant.availableSizes.join(', ')})`
                : '');
          }
        }
        unapplied.push({
          change: {
            item: swapAcc.phrase,
            action: 'setSpec',
            newSpec: `${swapAcc.toMat}${swapAcc.sizeToken ? ` ${swapAcc.sizeToken}` : ''}`,
          },
          reason,
        });
      }
    }
  }

  // Hitung ulang per item totalPrice = volume × unitPrice — HANYA untuk
  // item yang volume/harganya berubah; baris tak tersentuh dibiarkan
  // byte-identik dengan totalPrice engine. Item tak berharga →
  // totalPrice 0 (konvensi formatter: tampil "—", tidak masuk total,
  // TIDAK PERNAH Rp0 karangan), total tetap PARSIAL.
  items.forEach((it) => {
    if (!changedTotalItems.has(it)) return;
    it.totalPrice = hasRevisionPrice(it) ? Math.round(it.volume * (it.unitPrice as number)) : 0;
  });
  const estimatedTotal = items.reduce(
    (s, it) =>
      s + (hasRevisionPrice(it) && typeof it.totalPrice === 'number' ? it.totalPrice : 0),
    0,
  );
  const unpricedCount = items.filter((it) => !hasRevisionPrice(it)).length;
  const unfilled = items.filter((it) => !hasRevisionPrice(it)).map((it) => it.name);
  const feasibility = assessBudgetFeasibility({
    totalPriced: estimatedTotal,
    unpricedCount,
    budgetCap: draft.budgetIdr ?? null,
  });
  // Ringkasan memakai bentuk FullAiCompletionSummary (preseden Full AI
  // completion — calc ASLI tidak diubah, hasil revisi tinggal di
  // fullAiCompletion). Field yang tidak cocok untuk revisi diisi nilai
  // jujur yang paling dekat:
  // - filledPriceCount/filledQuantityCount = JUMLAH PERUBAHAN revisi
  //   (bukan isian completion) — baris formatter "Harga diubah AI
  //   untuk N dari M item" membacanya sebagai perubahan revisi.
  // - assumedTotal = Σ qty × harga atas item yang harganya diubah
  //   sebagai asumsi pada revisi INI (bukan total keseluruhan).
  // - qualityUsed 'standar' + qualityDefaulted true = revisi ini tidak
  //   membawa tier kualitas (bukan klaim kualitas standar).
  // - kind 'revision' = penanda agar formatter + push mapper memakai
  //   kata/label revisi, bukan "Lengkapi dengan Full AI".
  const summary: FullAiCompletionSummary = {
    totalItems: items.length,
    filledPriceCount: priceChangedCount,
    filledQuantityCount: qtyChangedCount,
    unfilled,
    estimatedTotal,
    assumedTotal: Math.round(assumedTotal),
    unpricedCount,
    qualityUsed: 'standar',
    qualityDefaulted: true,
    qualityDowngradedFrom: null,
    totalAtRequestedTier: null,
    budgetCap: draft.budgetIdr ?? null,
    feasibility,
    // Catatan rencana yang menyatakan klausa tidak terpetakan
    // tampil sebagai "Tidak diterapkan:" (Sisa 2b); catatan
    // material yang kini terwakili di hasil adalah basi.
    warnings: plan.notes
      .filter((note) => {
        const mat = wallMaterialOfText(note);
        return !(
          mat &&
          /tidak (dipetakan|terpetakan)|dibuang/.test(note.toLowerCase()) &&
          items.some((x) => wallItemMaterial(x.name)?.label === mat.label)
        );
      })
      .map((note) =>
        /tidak (dipetakan|terpetakan)|dibuang|tidak tunggal/.test(note.toLowerCase())
          ? `Tidak diterapkan: ${note}`
          : note,
      ),
    filledDetails,
    kind: 'revision',
  };
  const revised: DirectRabResult = {
    ...draft,
    generation: { ...draft.generation, workItems },
    fullAiCompletion: { items, summary },
  };
  return { revised, applied, unapplied };
}

/* ------------------------------------------------------------------ */
/* Pesan hasil + fallback (deterministik, tanpa stall)                 */
/* ------------------------------------------------------------------ */

export function formatDraftRevisionMessage(
  revised: DirectRabResult,
  applied: DraftRevisionAppliedChange[],
  unapplied: DraftRevisionUnappliedChange[],
  language: ChatLanguage = 'id',
): string {
  const en = language === 'en';
  const lines: string[] = [];
  lines.push(
    en
      ? 'Done — the RAB draft has been revised as requested:'
      : 'Siap — draft RAB sudah saya revisi sesuai permintaan:',
  );
  for (const a of applied) lines.push(`• ${a.itemName} — ${a.detail}`);
  if (unapplied.length > 0) {
    lines.push('');
    lines.push(en ? 'What I could not change:' : 'Yang belum bisa saya ubah:');
    for (const u of unapplied) lines.push(`• Tidak diterapkan: ${u.change.item} — ${u.reason}`);
  }
  lines.push('');
  const full = formatDirectRabMessage(revised, language);
  const split = splitMessageAtFirstTable(full);
  if (split.tableBlock) return `${lines.join('\n')}\n${split.tableBlock}`;
  return `${lines.join('\n')}\n${full}`;
}

/** Jujur bila belum ada draft RAB aktif untuk direvisi. */
export function draftRevisionNoDraftMessage(rawText: string, language: ChatLanguage = 'id'): string {
  const en = language === 'en';
  const req = (rawText ?? '').trim().replace(/\s+/g, ' ');
  const short = req.length > 100 ? `${req.slice(0, 100)}…` : req;
  if (en) {
    return `Honestly: there is no active RAB draft I could revise yet, so I cannot apply the revision "${short}". Create a draft first — for example, "buatkan rab rumah type 70 2 lantai" — then send the revision (for example, "make the pool 40m2").`;
  }
  return `Jujur: belum ada draft RAB aktif yang bisa saya revisi, jadi saya belum bisa menerapkan revisi "${short}". Buat draft dulu — mis. "buatkan rab rumah type 70 2 lantai" — lalu kirim revisinya (mis. "kolam renang jadi 40m2").`;
}

/**
 * Jujur bila rencana LLM tidak bisa dipakai / kosong / tidak ada yang
 * bisa diterapkan: sebut apa yang tidak bisa direvisi + minta SATU
 * basis yang kurang (spesifikasi pengganti yang pasti / item mana).
 * Tanpa stall, tanpa karangan.
 */
export function draftRevisionFallbackMessage(
  draft: DirectRabResult,
  rawText: string,
  language: ChatLanguage = 'id',
  unapplied: DraftRevisionUnappliedChange[] = [],
): string {
  const en = language === 'en';
  const req = (rawText ?? '').trim().replace(/\s+/g, ' ');
  const short = req.length > 100 ? `${req.slice(0, 100)}…` : req;
  const lines: string[] = [];
  if (en) {
    lines.push(
      `I could not apply the revision "${short}" to the active RAB draft "${draft.displayLabel}".`,
    );
    if (unapplied.length > 0) {
      for (const u of unapplied) lines.push(`• Tidak diterapkan: ${u.change.item} — ${u.reason}`);
    } else {
      lines.push('The change plan I put together does not contain any change that maps onto an item in this draft.');
    }
    lines.push(
      'To continue, tell me one thing: which item you mean and its exact replacement (for example, "make the pool 40m2" or "replace imported granite with local 60x60 ceramic").',
    );
  } else {
    lines.push(
      `Saya belum bisa menerapkan revisi "${short}" pada draft RAB "${draft.displayLabel}" yang aktif.`,
    );
    if (unapplied.length > 0) {
      for (const u of unapplied) lines.push(`• Tidak diterapkan: ${u.change.item} — ${u.reason}`);
    } else {
      lines.push(
        'Rencana perubahan yang saya susun tidak memuat perubahan yang bisa dipetakan ke item draft ini.',
      );
    }
    lines.push(
      'Untuk melanjutkan, sebutkan satu hal ini: item mana yang dimaksud dan pengganti pastinya (mis. "kolam renang jadi 40m2" atau "ganti granit impor dengan keramik lokal 60x60").',
    );
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Gerbang jawaban tersusun + prosa pengantar                          */
/* ------------------------------------------------------------------ */

/**
 * LOLOS bila: reply tak kosong + plan ter-parse + ≥1 change + tidak
 * ada stall phrase + bukan dump katalog. Gerbang TIDAK mensyaratkan
 * angka grounding (total baru belum diketahui sebelum engine
 * menghitung) dan TIDAK memeriksa keterterapan per item — itu diputus
 * applyDraftRevisionPlan sesudahnya (0 applied → fallback jujur
 * dengan alasan per item).
 */
export function revisionReplyPassesGate(
  replyText: string,
  plan: DraftRevisionPlan | null,
  truncated?: boolean,
): boolean {
  // E-02: rencana revisi terpotong plafon token bisa ter-parse sebagai
  // JSON sah tetapi diam-diam tidak lengkap (model berhenti di tengah
  // daftar change) — menerapkan sebagian revisi tanpa memberi tahu
  // user adalah perubahan diam-diam. Jatuhkan ke fallback jujur.
  if (truncated === true) return false;
  const text = replyText ?? '';
  if (!text.trim()) return false;
  if (isRevisionStallText(text)) return false;
  if (isCatalogListText(text)) return false;
  if (!plan || plan.changes.length === 0) return false;
  return true;
}

/** Prosa pengantar di luar blok ```json rencana (untuk ditampilkan). */
export function extractRevisionProse(replyText: string): string {
  const text = replyText ?? '';
  const withoutFence = text
    .replace(/```json\s*[\s\S]*?```/i, '')
    .replace(/```[\s\S]*?```/g, '');
  return withoutFence.trim();
}

const RUPIAH_FIGURE_RE = /Rp\s*[\d.,]/i;

/**
 * Prosa LLM boleh dipakai sebagai pengantar HANYA bila: tak kosong,
 * tanpa stall phrase, TANPA angka berformat Rp (total hanya boleh
 * muncul dari formatter deterministik), bukan sisa JSON, bukan dump
 * katalog.
 */
export function isUsableRevisionProse(prose: string): boolean {
  const p = (prose ?? '').trim();
  if (!p) return false;
  if (isRevisionStallText(p)) return false;
  if (RUPIAH_FIGURE_RE.test(p)) return false;
  if (isCatalogListText(p)) return false;
  if (p.startsWith('{') || /\{\s*"changes"\s*:/.test(p)) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* REVISI DRAFT UNIVERSAL VIA RENCANA AI (Cacat A2, 2026-12-02)       */
/* ------------------------------------------------------------------ */
/*
 * Mesin revisi deterministik universal (reviseUniversalDraft) hanya
 * mengenal revisi tunggal yang sempit: satu ukuran, ganti template,
 * hapus item, harga manual. Revisi majemuk nyata ("kolam jadi 40m2,
 * beton K-200, dinding batako/gypsum, keramik 60x60 murah") tidak
 * dikenalnya sama sekali — dan cabang ukuran tunggalnya menelan
 * klausa lain diam-diam. Jalur ini memberi draft universal rencana
 * AI yang sama dengan draft langsung (keputusan owner: revisi
 * dikerjakan AI dari data EZRAB, engine menghitung):
 *  - scaleScope: engine template menskalakan paket (regenerasi
 *    part dari luas baru) — AI tidak mengarang volume per item.
 *  - setGrade: seri AHSP resmi menghargai ulang beton struktural.
 *  - setSpec/newName: ganti material dihargai dari katalog AHSP
 *    bila teresolusi; bila tidak, harga rencana berlabel asumsi;
 *    bila keduanya tidak ada harga menjadi null (total parsial
 *    jujur, tidak pernah Rp0 karangan).
 *  - setQty/setPrice/drop per item seperti jalur langsung.
 * Hasilnya kandidat Gate 3 (pratinjau + aktivasi eksplisit) —
 * semantik Gate 3 owner dipertahankan: revisi AI tidak pernah
 * langsung mengaktifkan dirinya.
 */

export interface UniversalRevisionApplyResult {
  /** Klon kandidat (draft aktif tidak disentuh). */
  candidate: UniversalDraft;
  applied: DraftRevisionAppliedChange[];
  unapplied: DraftRevisionUnappliedChange[];
  /** Ringkasan perubahan untuk versions[]/pratinjau Gate 3. */
  changesSummary: string[];
}

/**
 * Apakah revisi universal ini butuh rencana AI (bukan mesin
 * deterministik)? Mesin deterministik menangani revisi TUNGGAL
 * (satu ukuran / ganti template / hapus / harga manual) dan
 * mengembalikan hasil sesudah klausa pertamanya — pesan majemuk
 * akan kehilangan klausa lain diam-diam. Mutu beton tidak dikenal
 * mesin deterministik sama sekali. Aturan: ≥2 jenis sinyal klausa
 * berbeda, atau sinyal mutu beton → rencana AI.
 */
export function universalRevisionNeedsPlan(text: string): boolean {
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return false;
  const signals = new Set<string>();
  if (/\bk-?\s*\d{3}\b|f'?c\s*\d/.test(t)) signals.add('grade');
  if (
    /\b(luas|panjang|lebar|tebal|bentang|tinggi|kedalaman|lantai)\b[^.!?]{0,24}\d|\d+(?:[.,]\d+)?\s*(m2|m²|m3|m³|meter|m\b)/.test(t)
  ) {
    signals.add('measure');
  }
  // Sinyal material = bahasa PENGGANTIAN material (pakai/ganti/
  // menjadi + nama material), bukan sekadar nama material di dalam
  // nama item ("hapus item keramik kolam" adalah hapus tunggal).
  if (
    /\b(pakai|ganti|gantikan|menjadi|jadi|replace|use|using)\b[^.!?]{0,40}\b(batako|gypsum|gipsum|keramik|granit|granite|bata ringan|bata merah|hebel|marmer|vinyl|parket|baja ringan|genteng|asbes|spandek|aluminium|kayu|pvc|upvc)\b/.test(t) ||
    /\b(batako|gypsum|gipsum|bata ringan|bata merah|hebel)\b/.test(t)
  ) {
    signals.add('material');
  }
  if (/\b(harga|murah|mahal|termurah|termahal|budget|anggaran)\b/.test(t)) signals.add('price');
  if (/\b(hapus|hilangkan|buang|remove|drop)\b/.test(t)) signals.add('drop');
  if (/\b(tambah|tambahkan|add)\b/.test(t)) signals.add('add');
  if (signals.has('grade')) return true;
  // Dua material dinding dalam satu klausa ("dinding pakai batako
  // dan gypsum") butuh rencana (pemetaan/pembelahan) — Sisa 2.
  if (requestedWallMaterials(t).length >= 2) return true;
  return signals.size >= 2;
}

/** Prompt rencana revisi untuk draft universal (envelope yang sama). */
export function buildUniversalDraftRevisionPrompt(
  draft: UniversalDraft,
  rawText: string,
  language: ChatLanguage,
): string {
  const en = language === 'en';
  const totals = computeTotals(draft);
  const items = effectiveItems(draft);
  const partLines = draft.parts.map((part) => {
    const partItems = items.filter((it) => it.__partScope === part.scope.label);
    const partTotal = partItems.reduce(
      (s, it) => s + (typeof it.amount === 'number' ? it.amount : 0),
      0,
    );
    // CACAT 1 live18: katalog paket membawa id stabil + luas
    // SAAT INI + kata kunci — model harus bisa tahu paket mana
    // yang dimaksud "kolam renang" dan luasnya sekarang tanpa
    // menebak dari parameter mentah (pool_area pada part gedung
    // menyesatkan; luas kolam adalah panjang×lebar part kolam).
    const scopedArea = draft.spec.scopeSpecs?.[part.scope.id]?.areaM2;
    // Basis penskalaan = luas tercapai parameter (yang menggerakkan
    // kuantitas item paket), bukan luas disebut — Sisa 4 live19.
    const achievedArea = partAchievedAreaM2(part);
    const currentArea = achievedArea ?? scopedArea;
    const areaText =
      currentArea != null
        ? en
          ? `current area ±${fmtQty(Math.round(currentArea * 100) / 100, en)} m²${scopedArea != null && achievedArea != null && Math.abs(scopedArea - achievedArea) > 0.5 ? ` (stated ${fmtQty(scopedArea, en)} m²)` : ''}`
          : `luas saat ini ±${fmtQty(Math.round(currentArea * 100) / 100, en)} m²${scopedArea != null && achievedArea != null && Math.abs(scopedArea - achievedArea) > 0.5 ? ` (disebut ${fmtQty(scopedArea, en)} m²)` : ''}`
        : en
          ? 'current area not measured'
          : 'luas saat ini tidak terukur';
    const keywords = part.scope.keywords.slice(0, 8).join(', ');
    return en
      ? `- Package id="pkg:${part.scope.id}" label="${part.scope.label}" — ${areaText}; keywords: ${keywords}; template: ${part.template.name} — ${partItems.length} items, subtotal ${formatRupiah(partTotal)}`
      : `- Paket id="pkg:${part.scope.id}" label="${part.scope.label}" — ${areaText}; kata kunci: ${keywords}; template: ${part.template.name} — ${partItems.length} item, subtotal ${formatRupiah(partTotal)}`;
  });
  const itemLines = items
    .map((it, i) => {
      const price =
        typeof it.unitPrice === 'number' && it.unitPrice > 0
          ? formatRupiah(it.unitPrice)
          : en
            ? '(no price yet)'
            : '(belum berharga)';
      const amount = typeof it.amount === 'number' ? formatRupiah(it.amount) : '—';
      return `id="I${i + 1}" "${it.description}" [${it.__partScope ?? ''}] — volume ${fmtQty(it.volume, en)} ${it.unit}, ${en ? 'unit price' : 'harga satuan'} ${price}, ${en ? 'amount' : 'jumlah'} ${amount}`;
    })
    .join('\n');
  const universalExamples = buildUniversalRevisionExamples(draft, items, en);
  const dataLines: string[] = [];
  if (en) {
    dataLines.push(
      `ACTIVE UNIVERSAL RAB DRAFT — "${draft.title}" (version ${draft.version})`,
      `Estimated total: ${formatRupiah(totals.estimatedTotal)}${totals.unpricedCount > 0 ? ` (PARTIAL — ${totals.unpricedCount} item(s) unpriced)` : ''}`,
      'PACKAGE CATALOG — a package area change is ONE scaleScope change naming the package id (itemId "pkg:<id>"):',
      ...partLines,
      'ITEM CATALOG — refer to items by itemId (the id="I.." value), copy the name as backup, and add scope when the name resembles items in other packages:',
      itemLines,
    );
  } else {
    dataLines.push(
      `DRAFT RAB UNIVERSAL AKTIF — "${draft.title}" (versi ${draft.version})`,
      `Total estimasi: ${formatRupiah(totals.estimatedTotal)}${totals.unpricedCount > 0 ? ` (PARSIAL — ${totals.unpricedCount} item belum berharga)` : ''}`,
      'KATALOG PAKET — perubahan luas paket adalah SATU perubahan scaleScope yang menyebut id paket (itemId "pkg:<id>"):',
      ...partLines,
      'KATALOG ITEM — rujuk item lewat itemId (nilai id="I.."), salin namanya sebagai cadangan, dan tambahkan scope bila namanya mirip item paket lain:',
      itemLines,
    );
  }
  const reading = en
    ? 'The user asks for a REVISION of the active universal RAB draft above — not a new RAB. Read the request, map it onto the packages and items in the data, and decide the changes.'
    : 'Pengguna meminta REVISI atas draft RAB universal yang sedang aktif di atas — bukan RAB baru. Baca permintaannya, petakan ke paket dan item di data, dan putuskan perubahannya.';
  const instructions = en
    ? [
        '1. Decide the changes from the data above only.',
        '2. Do not stall with a promise of any kind: your answer IS the change plan — output it directly, right now.',
        '3. Keep the introductory prose SHORT (1–2 sentences), with NO totals and NO Rp figures — the engine computes the new total after this.',
        '4. Output the plan as ONE ```json block with this schema (a single block, nothing else after it). Numbers must be JSON numbers (40, not "40"):',
        '{ "changes": [{ "itemId": "<catalog id: I3 for an item, pkg:olahraga for a package>", "item": "<item or package name copied from the catalog>", "scope": "<package label of the item, when needed>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <number — NEW total quantity; setQty only>, "newSpec": "<new specification; setSpec only>", "newName": "<full replacement item name when the material changes>", "newUnitPrice": <number, rupiah per unit; setPrice only>, "priceAssumption": <true when this price is an assumption, not from the data>, "newAreaM2": <number — new package area in m²; scaleScope only>, "newGrade": "<concrete grade like K-200; setGrade only>", "reason": "<one-sentence reason>" }], "notes": ["<what was asked but cannot be mapped, with the reason>"] }',
        universalExamples.en,
        '5. PACKAGE AREA changes (e.g. "make the pool 40m2") are ONE scaleScope change naming the package id (itemId "pkg:<id>", item: the package label) with newAreaM2 — match the user wording to the package keywords (pool wording = the package whose keywords contain kolam). The template engine rescales every package item consistently. Do NOT emit per-item quantities for package items.',
        '6. Concrete grade changes ("use K-200 concrete") are ONE setGrade change (item: "beton", newGrade: "K-200") — the engine renames and reprices structural concrete from the official AHSP series.',
        '7. Material replacements (walls to batako/gypsum, cheaper 60x60 ceramic) are setSpec with newName = the full replacement item name. Add newUnitPrice only when that price exists in the data; otherwise mark priceAssumption: true and explain in notes — the engine first tries the official AHSP catalog for the new name. When TWO wall materials are asked for ("walls with batako and gypsum"), emit ONE setSpec PER material on the wall item — the engine maps the second material onto a matching item or splits the wall quantity into two rows; never drop the second material.',
        '8. Items or packages not in the data must NOT be invented — write them in "notes" with the reason.',
        '9. Do NOT call any tool — all the data you need is already above; answer directly.',
      ].join('\n')
    : [
        '1. Putuskan perubahan hanya dari data di atas.',
        '2. Jangan menunda dengan janji apa pun: jawabanmu ADALAH rencana perubahannya — langsung keluarkan rencananya.',
        '3. Prosa pengantar SINGKAT (1–2 kalimat), TANPA total dan TANPA angka Rp — total baru dihitung mesin sesudah ini.',
        '4. Keluarkan rencana sebagai SATU blok ```json dengan skema berikut (satu blok saja, tanpa teks lain sesudahnya). Angka harus angka JSON (40, bukan "40"):',
        '{ "changes": [{ "itemId": "<id katalog: I3 untuk item, pkg:olahraga untuk paket>", "item": "<nama item atau paket disalin dari katalog>", "scope": "<label paket pemilik item, bila perlu>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <angka — kuantitas BARU total; hanya setQty>, "newSpec": "<spesifikasi baru; hanya setSpec>", "newName": "<nama item pengganti utuh bila material berganti>", "newUnitPrice": <angka rupiah per satuan; hanya setPrice>, "priceAssumption": <true bila harga ini asumsi, bukan dari data>, "newAreaM2": <angka — luas paket baru m²; hanya scaleScope>, "newGrade": "<mutu beton seperti K-200; hanya setGrade>", "reason": "<alasan satu kalimat>" }], "notes": ["<yang diminta tapi tidak bisa dipetakan + alasannya>"] }',
        universalExamples.id,
        '5. Perubahan LUAS PAKET (mis. "kolam renang jadi 40m2") adalah SATU perubahan scaleScope yang menyebut id paketnya (itemId "pkg:<id>", item: label paket) dengan newAreaM2 — cocokkan kata pengguna dengan kata kunci paket (kata kolam = paket yang kata kuncinya memuat kolam). Mesin template menskalakan semua item paket secara konsisten. JANGAN keluarkan kuantitas per item untuk item paket.',
        '6. Perubahan mutu beton ("beton ganti K-200") adalah SATU perubahan setGrade (item: "beton", newGrade: "K-200") — mesin mengganti nama + menghargai ulang beton struktural dari seri AHSP resmi.',
        '7. Penggantian material (dinding menjadi batako/gypsum, keramik 60x60 yang murah) adalah setSpec dengan newName = nama item pengganti utuh. Tambahkan newUnitPrice hanya bila harga itu ada di data; selain itu tandai priceAssumption: true dan jelaskan di notes — mesin lebih dulu mencoba katalog AHSP resmi untuk nama baru itu. Bila DUA material dinding diminta ("dinding pakai batako dan gypsum"), keluarkan SATU setSpec PER material pada item dinding — mesin memetakan material kedua ke item yang tepat atau membelah kuantitas dinding menjadi dua baris; jangan hilangkan material kedua.',
        '8. Item atau paket yang tidak ada di data JANGAN dikarang — tulis di "notes" beserta alasannya.',
        '9. JANGAN memanggil tool apa pun — semua data yang dibutuhkan sudah ada di atas; jawab langsung.',
      ].join('\n');
  return buildComposedReplyPrompt({
    userText: rawText,
    language,
    reading,
    dataBlock: dataLines.join('\n'),
    instructions,
  });
}

/**
 * Cari part untuk scaleScope (CACAT 1 live18 — berlapis toleran):
 * id katalog (pkg:<scopeId> / scopeId) → label persis → substring
 * label/template → kata kunci cakupan dua arah (teks memuat kata
 * kunci ATAU kata kunci memuat teks, mis. "renang" ⊂ "kolam
 * renang") → keanggotaan item (teks cocok item di tepat satu
 * paket, mis. "Galian Kolam" → paket kolam) → skor token atas
 * label+template+kata kunci unik-terbaik.
 */
function findScalePart(
  draft: UniversalDraft,
  changeItem: string,
  itemId?: string,
): { ok: true; part: DraftPart } | { ok: false; reason: string } {
  const idRef = (itemId ?? changeItem).trim();
  const pkgMatch = idRef.match(/^pkg:(.+)$/i);
  const bareId = pkgMatch ? pkgMatch[1].trim() : idRef;
  const byId = draft.parts.find((p) => p.scope.id === bareId);
  if (byId && (pkgMatch || draft.parts.some((p) => p.scope.id === idRef))) return { ok: true, part: byId };
  const norm = normalizeRevisionName(changeItem);
  if (!norm) {
    return { ok: false, reason: `paket "${changeItem}" tidak ada di draft ini (paket tersedia: ${draft.parts.map((p) => p.scope.label).join(', ')})` };
  }
  const exact = draft.parts.find((p) => normalizeRevisionName(p.scope.label) === norm);
  if (exact) return { ok: true, part: exact };
  const subs = draft.parts.filter((p) => {
    const label = normalizeRevisionName(p.scope.label);
    const tpl = normalizeRevisionName(p.template.name);
    return label.includes(norm) || norm.includes(label) || tpl.includes(norm) || norm.includes(tpl);
  });
  if (subs.length === 1) return { ok: true, part: subs[0] };
  const foldedNorm = revisionNameTokens(changeItem).map(foldRevisionToken).join(' ');
  const byKeyword = draft.parts.filter((p) =>
    p.scope.keywords.some((kw) => {
      const kwn = normalizeRevisionName(kw);
      return foldedNorm.includes(kwn) || kwn.includes(foldedNorm);
    }),
  );
  if (byKeyword.length === 1) return { ok: true, part: byKeyword[0] };
  // Keanggotaan item: teks change cocok (persis/substring/skor)
  // item di tepat satu paket → paket itu.
  const flat = draft.parts.flatMap((part) =>
    part.generation.items
      .filter((it) => !part.removedKeys.includes(itemKey(it)))
      .map((it) => ({ part, name: it.description })),
  );
  const itemHit = findRevisionItemIndex(flat.map((f) => ({ name: f.name })), changeItem);
  if (itemHit.ok) return { ok: true, part: flat[itemHit.index].part };
  const changeTokens = revisionNameTokens(changeItem);
  const scored = draft.parts
    .map((p) => ({
      p,
      score: revisionTokenScore(
        changeTokens,
        revisionNameTokens(`${p.scope.label} ${p.template.name} ${p.scope.keywords.join(' ')}`),
      ),
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length > 0 && scored[0].score >= 2 && (!scored[1] || scored[0].score > scored[1].score)) {
    return { ok: true, part: scored[0].p };
  }
  if (byKeyword.length > 1) {
    return {
      ok: false,
      reason: `paket "${changeItem}" ambigu — cocok dengan ${byKeyword.length} paket di draft (${byKeyword.map((p) => p.scope.label).join(', ')})`,
    };
  }
  return {
    ok: false,
    reason: `paket "${changeItem}" tidak ada di draft ini (paket tersedia: ${draft.parts.map((p) => p.scope.label).join(', ')})`,
  };
}

/** Token ukuran NxN ternormalisasi ("80x80") dari teks, atau null. */
function sizeTokenOf(text: string): string | null {
  const m = (text ?? '').toLowerCase().match(/(\d+)\s*[x×]\s*(\d+)/);
  return m ? `${m[1]}x${m[2]}` : null;
}

/**
 * Varian berukuran di katalog AHSP (SISA 2 live20): varian ada
 * hanya bila item katalog bersatuan cocok, ber-token ukuran yang
 * SAMA, dan teresolusi FULL. Mengembalikan juga ukuran material
 * yang tersedia agar penolakan menyebut alternatif katalog apa
 * adanya (granit katalog: 30x30/40x40/60x60 — 80x80 tidak ada).
 */
function resolveSizedVariant(
  newName: string,
  unit: string,
  sizeToken: string,
  materialToken: string,
): { exists: boolean; availableSizes: string[] } {
  const hits = officialAhspRepository.searchOfficialAhsp(newName, { limit: 8, unit });
  const unitNorm = (u: string) => u.toLowerCase().replace('²', '2').replace('³', '3').trim();
  const available = new Set<string>();
  let exists = false;
  for (const hit of hits) {
    if (unitNorm(hit.item.unit ?? '') !== unitNorm(unit)) continue;
    const hitName = (hit.item.name ?? '').toLowerCase();
    if (!hitName.includes(materialToken)) continue;
    const hitSize = sizeTokenOf(hitName);
    if (hitSize) available.add(hitSize);
    if (hitSize !== sizeToken) continue;
    const composition = priceResolver2026.resolveAhspUnitPrice(hit.item);
    if (composition.pricingStatus === 'FULL' && composition.hspPrice != null && composition.hspPrice > 0) {
      exists = true;
    }
  }
  return { exists, availableSizes: [...available].sort() };
}

/** Harga AHSP resmi untuk nama item pengganti (ganti material):
 *  cari katalog → resolver FULL + satuan cocok. null bila tidak
 *  teresolusi (harga tidak dikarang). SISA 2 live20: nama
 *  ber-token ukuran hanya boleh dihargai item katalog berukuran
 *  sama — granit 80x80 tidak boleh diam-diam memakai harga
 *  granit 60x60. */
function resolveReplacementAhspPrice(
  description: string,
  unit: string,
): { hspPrice: number; ahspCode: string; materialPrice: number; laborPrice: number; equipmentPrice: number } | null {
  const wantedSize = sizeTokenOf(description);
  const hits = officialAhspRepository.searchOfficialAhsp(description, { limit: 8, unit });
  const unitNorm = (u: string) => u.toLowerCase().replace('²', '2').replace('³', '3').trim();
  for (const hit of hits) {
    if (unitNorm(hit.item.unit ?? '') !== unitNorm(unit)) continue;
    if (wantedSize && sizeTokenOf(hit.item.name ?? '') !== wantedSize) continue;
    const composition = priceResolver2026.resolveAhspUnitPrice(hit.item);
    if (composition.pricingStatus !== 'FULL' || composition.hspPrice == null || composition.hspPrice <= 0) {
      continue;
    }
    const hsp = composition.hspPrice;
    const raw = [
      composition.material.subtotalPerUnit,
      composition.labor.subtotalPerUnit,
      composition.equipment.subtotalPerUnit,
    ];
    const sum = raw.reduce((s, v) => s + v, 0);
    let splits = raw;
    if (sum > 0) {
      const scaled = raw.map((v) => Math.floor((v / sum) * hsp));
      const remainder = hsp - scaled.reduce((s, v) => s + v, 0);
      const largest = scaled.indexOf(Math.max(...scaled));
      scaled[largest] += remainder;
      splits = scaled;
    }
    return {
      hspPrice: hsp,
      ahspCode: hit.item.code,
      materialPrice: splits[0],
      laborPrice: splits[1],
      equipmentPrice: splits[2],
    };
  }
  return null;
}

/** Terapkan harga ke item universal + hitung ulang jumlahnya. */
function setUniversalItemPrice(
  item: RabItem,
  price: number | null,
  kind: 'OFFICIAL_AHSP' | 'EZRAB_ASSUMPTION' | null,
  opts?: {
    ahspCode?: string;
    materialPrice?: number;
    laborPrice?: number;
    equipmentPrice?: number;
    explanation?: string;
  },
): void {
  item.unitPrice = price;
  item.amount = price != null ? Math.round(item.volume * price) : null;
  item.totalPrice = item.amount;
  if (price == null) {
    item.priceStatus = 'PRICE_UNRESOLVED';
    item.priceSourceKind = 'UNRESOLVED';
    item.priceSourceLabel = 'Harga belum teresolusi';
    item.priceSourceExplanation = opts?.explanation ?? 'Harga item pengganti belum teresolusi dari data EZRAB.';
    item.ahspCode = undefined;
    item.ahspMappingStatus = 'NEEDS_MAPPING';
    item.priceCostBasis = undefined;
    return;
  }
  if (kind === 'OFFICIAL_AHSP') {
    item.priceStatus = 'PRICE_RESOLVED';
    item.priceSourceKind = 'OFFICIAL_AHSP';
    item.priceSourceLabel = 'Harga Resmi AHSP 2026';
    item.priceSourceExplanation = opts?.explanation ?? 'Harga dari katalog AHSP 2026 kanonis (resolver FULL).';
    item.ahspCode = opts?.ahspCode;
    item.ahspMappingStatus = 'VERIFIED';
    item.priceCostBasis = 'HSP';
    if (opts?.materialPrice != null) item.materialPrice = opts.materialPrice;
    if (opts?.laborPrice != null) item.laborPrice = opts.laborPrice;
    if (opts?.equipmentPrice != null) item.equipmentPrice = opts.equipmentPrice;
  } else {
    item.priceStatus = 'PRICE_ESTIMATED';
    item.priceSourceKind = 'EZRAB_ASSUMPTION';
    item.priceSourceLabel = 'Estimasi AI (asumsi berlabel)';
    item.priceSourceExplanation =
      opts?.explanation ?? 'Harga asumsi AI dari revisi draft — bukan harga resmi AHSP.';
    item.ahspCode = undefined;
    item.ahspMappingStatus = 'NOT_APPLICABLE';
    item.priceCostBasis = undefined;
  }
}

/**
 * Terapkan rencana AI ke klon draft universal. Urutan: scaleScope
 * (regenerasi paket) → setGrade → perubahan per item atas item
 * hasil regenerasi. Kegagalan sebagian dilaporkan per perubahan —
 * perubahan lain yang terpetakan tetap diterapkan (bukan penolakan
 * total). Draft aktif TIDAK disentuh; kandidat siap Gate 3.
 */
export function applyUniversalDraftRevisionPlan(
  active: UniversalDraft,
  plan: DraftRevisionPlan,
  opts?: { rawText?: string },
): UniversalRevisionApplyResult {
  const candidate: UniversalDraft = structuredClone(active);
  const applied: DraftRevisionAppliedChange[] = [];
  const unapplied: DraftRevisionUnappliedChange[] = [];
  const changesSummary: string[] = [];
  const boolOverrides = candidate.structuredSpecs
    ? booleanParamOverrides(candidate.structuredSpecs)
    : undefined;
  const selectOverrides = candidate.structuredSpecs
    ? selectParamOverrides(candidate.structuredSpecs)
    : undefined;

  const volumeSnapshot = (part: DraftPart): Map<string, { name: string; volume: number; unit: string }> => {
    const map = new Map<string, { name: string; volume: number; unit: string }>();
    for (const it of part.generation.items) {
      map.set(it.sourceComponentId ?? it.description, {
        name: it.description,
        volume: it.volume,
        unit: it.unit,
      });
    }
    return map;
  };

  // Katalog id prompt (I1..In urutan effectiveItems draft aktif)
  // → kunci stabil (indeks part + sourceComponentId/deskripsi).
  // Regenerasi paket dapat mengganti objek item (bahkan template),
  // jadi resolusi selalu lewat kunci, bukan referensi objek.
  interface CatalogEntry { partIndex: number; srcId: string | null; description: string; unit: string; scopeLabel: string }
  const catalogById = new Map<string, CatalogEntry>();
  {
    let n = 0;
    active.parts.forEach((part, partIndex) => {
      for (const it of part.generation.items) {
        if (part.removedKeys.includes(itemKey(it))) continue;
        n += 1;
        catalogById.set(`I${n}`, {
          partIndex,
          srcId: it.sourceComponentId ?? null,
          description: it.description,
          unit: it.unit,
          scopeLabel: part.scope.label,
        });
      }
    });
  }
  const renamedAlias = new Map<string, string>();
  const flatCandidate = () =>
    candidate.parts.flatMap((part, partIndex) =>
      part.generation.items
        .filter((it) => !part.removedKeys.includes(itemKey(it)))
        .map((it) => ({ part, partIndex, it })),
    );
  const resolveUniversalItem = (
    change: DraftRevisionChange,
  ): { ok: true; part: DraftPart; it: RabItem } | { ok: false; reason: string } => {
    const idRef = change.itemId ?? (/^I\d+$/i.test(change.item.trim()) ? change.item.trim() : null);
    if (idRef) {
      const entry = catalogById.get(idRef.toUpperCase());
      if (entry) {
        const part = candidate.parts[entry.partIndex];
        if (part) {
          const live = part.generation.items.filter((x) => !part.removedKeys.includes(itemKey(x)));
          const bySrc = entry.srcId ? live.find((x) => x.sourceComponentId === entry.srcId) : undefined;
          if (bySrc) return { ok: true, part, it: bySrc };
          const alias = renamedAlias.get(`${entry.partIndex}|${entry.description}`) ?? entry.description;
          const byDesc = live.find((x) => x.description === alias);
          if (byDesc) return { ok: true, part, it: byDesc };
          const inPart = findRevisionItemIndex(live.map((x) => ({ name: x.description })), entry.description);
          if (inPart.ok) return { ok: true, part, it: live[inPart.index] };
        }
      }
    }
    const flat = flatCandidate();
    const scopeLabel = change.scope
      ? (candidate.parts.find((p) => p.scope.id === change.scope!.replace(/^pkg:/i, ''))?.scope.label ?? change.scope)
      : undefined;
    const found = findRevisionItemIndex(
      flat.map((f) => ({ name: f.it.description })),
      change.item,
      { scope: scopeLabel, itemScopes: flat.map((f) => f.part.scope.label) },
    );
    if (!found.ok) return { ok: false, reason: found.reason };
    return { ok: true, part: flat[found.index].part, it: flat[found.index].it };
  };

  // Pra-proses silang (live18): setQty yang menunjuk PAKET (model
  // menulis setQty untuk kolam) adalah penskalaan paket; item
  // tidak ditemukan tetapi paket ditemukan → scaleScope.
  const effectiveChanges: DraftRevisionChange[] = plan.changes.map((c) => {
    if (c.action !== 'setQty' || c.newQty == null) return c;
    const itemHit = resolveUniversalItem(c);
    if (itemHit.ok) return c;
    const pkgHit = findScalePart(candidate, c.item, c.itemId);
    if (pkgHit.ok) return { ...c, action: 'scaleScope' as const, newAreaM2: c.newQty };
    return c;
  });

  // 1) scaleScope — penskalaan paket oleh engine template.
  for (const change of effectiveChanges.filter((c) => c.action === 'scaleScope')) {
    if (change.newAreaM2 == null || !(change.newAreaM2 > 0)) {
      unapplied.push({ change, reason: 'luas paket baru tidak valid (harus angka > 0)' });
      continue;
    }
    const found = findScalePart(candidate, change.item, change.itemId);
    if (!found.ok) {
      // Silang: scaleScope menunjuk item berbasis luas (bukan
      // paket) → luas item itu yang diubah.
      const itemHit = resolveUniversalItem(change);
      if (itemHit.ok) {
        const unitNorm = (itemHit.it.unit ?? '').toLowerCase().replace('²', '2');
        if (unitNorm === 'm2') {
          itemHit.it.volume = change.newAreaM2;
          itemHit.it.amount = typeof itemHit.it.unitPrice === 'number' ? Math.round(itemHit.it.volume * itemHit.it.unitPrice) : null;
          itemHit.it.totalPrice = itemHit.it.amount;
          const detail = `Luas item "${itemHit.it.description}" menjadi ${fmtQty(change.newAreaM2, false)} ${itemHit.it.unit}`;
          applied.push({ change, itemName: itemHit.it.description, detail });
          changesSummary.push(detail);
          continue;
        }
      }
      unapplied.push({ change, reason: found.reason });
      continue;
    }
    const part = found.part;
    if (part.spec) {
      unapplied.push({
        change,
        reason: `paket "${part.scope.label}" adalah bagian gedung dengan spek sendiri — ubah ukurannya lewat revisi ukuran gedung, bukan scaleScope`,
      });
      continue;
    }
    const before = volumeSnapshot(part);
    setDraftScopeArea(candidate.spec, part.scope.id, change.newAreaM2);
    const regen = regeneratePartForScopeSpec(
      candidate,
      part,
      specForScope(candidate.spec, part.scope.id),
      boolOverrides,
      selectOverrides,
    );
    const scaledLines: string[] = [];
    for (const it of part.generation.items) {
      // Template dapat berganti saat penskalaan (sourceComponentId
      // berubah) — cocokkan juga lewat deskripsi agar rincian
      // tidak mengaku "volume tidak berubah" padahal item hasil
      // regenerasi template baru.
      const prev =
        before.get(it.sourceComponentId ?? it.description) ??
        [...before.values()].find((v) => v.name === it.description);
      if (prev && Math.abs(prev.volume - it.volume) > 1e-9) {
        scaledLines.push(`${it.description} ${fmtQty(prev.volume, false)}→${fmtQty(it.volume, false)} ${it.unit}`);
      }
    }
    const detail =
      `Paket "${part.scope.label}" diskalakan ke ${fmtQty(change.newAreaM2, false)} m²` +
      (scaledLines.length > 0
        ? `: ${scaledLines.slice(0, 6).join('; ')}${scaledLines.length > 6 ? `; dan ${scaledLines.length - 6} item lain` : ''}`
        : regen.templateChanged
          ? ' (item paket diregenerasi dari template pengganti)'
          : ' (volume item tidak berubah — parameter template tidak bergantung luas)') +
      (regen.notes.length > 0 ? `. ${regen.notes.join('. ')}` : '');
    applied.push({ change, itemName: part.scope.label, detail });
    changesSummary.push(detail);
  }

  // 2) setGrade — mutu beton struktural dari seri AHSP resmi.
  for (const change of effectiveChanges.filter((c) => c.action === 'setGrade')) {
    const target = change.newGrade ? parseConcreteGradeTarget(change.newGrade) : null;
    if (!target) {
      unapplied.push({ change, reason: `mutu beton "${change.newGrade ?? ''}" tidak terbaca sebagai K-xxx / f'c` });
      continue;
    }
    // Target spesifik bila change menunjuk tepat satu item (id
    // katalog atau nama unik); "beton" generik → semua struktural.
    const specific = resolveUniversalItem(change);
    if (specific.ok) {
      const { part, it } = specific;
      if (!isStructuralConcreteItem(it.description)) {
        unapplied.push({
          change,
          reason: `item "${it.description}" bukan item beton struktural bermutu — mutu beton tidak berlaku di sana`,
        });
        continue;
      }
      if (part.manualPrices[itemKey(it)]) {
        unapplied.push({
          change,
          reason: `item "${it.description}" berharga manual pengguna — mutu tidak diganti tanpa mencabut harga manual`,
        });
        continue;
      }
      const priced = resolveConcreteGradePrice(target);
      if (!priced) {
        unapplied.push({
          change,
          reason: `harga AHSP resmi untuk mutu ${target.pair.kLabel} tidak teresolusi penuh — mutu tidak diganti tanpa harga resmi`,
        });
        continue;
      }
      const adjusted = resolveGradeAdjustedPrice(it.unitPrice, it.description, target);
      if (!adjusted) {
        unapplied.push({
          change,
          reason: `penyesuaian harga mutu ${target.pair.kLabel} pada "${it.description}" tidak menghasilkan harga sah`,
        });
        continue;
      }
      const beforeName = it.description;
      const oldUnitPrice = typeof it.unitPrice === 'number' ? it.unitPrice : 0;
      it.description = renameConcreteGrade(it.description, target) ?? it.description;
      if (adjusted.official) {
        setUniversalItemPrice(it, adjusted.unitPrice, 'OFFICIAL_AHSP', {
          ahspCode: adjusted.ahspCode,
          materialPrice: adjusted.splits?.material,
          laborPrice: adjusted.splits?.labor,
          equipmentPrice: adjusted.splits?.equipment,
          explanation: `Mutu beton ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) — AHSP ${adjusted.ahspCode}, resolver FULL.`,
        });
      } else {
        // Basis harga asal dipertahankan; selisih mutu resmi saja.
        it.unitPrice = adjusted.unitPrice;
        it.amount = Math.round(it.volume * adjusted.unitPrice);
        it.totalPrice = it.amount;
        if (typeof it.materialPrice === 'number') {
          it.materialPrice = Math.max(0, it.materialPrice + (adjusted.unitPrice - oldUnitPrice));
        }
        it.priceSourceExplanation = adjusted.explanation;
      }
      const detail = `Mutu "${beforeName}" menjadi ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) — harga seri AHSP resmi ${priced.ahspCode}`;
      applied.push({ change, itemName: beforeName, detail });
      changesSummary.push(detail);
      continue;
    }
    const outcome = applyConcreteGradeToUniversalDraft(candidate, target);
    for (const u of outcome.unapplied) unapplied.push({ change, reason: `${u.item}: ${u.reason}` });
    const changedGrade = outcome.applied.filter((a) => a.from !== a.to);
    const alreadyGrade = outcome.applied.filter((a) => a.from === a.to);
    if (outcome.applied.length === 0) {
      if (outcome.unapplied.length === 0) {
        unapplied.push({ change, reason: 'draft ini tidak memuat item beton struktural bermutu (K-xxx / f\'c)' });
      }
      continue;
    }
    const detail =
      // Pengungkapan = baris tabel hasil yang menampilkan mutu
      // target (atTargetCount — MINOR live18), dirinci berlabel K +
      // berlabel f'c setara (Sisa 3 live19), dengan rincian berapa
      // yang berganti vs sudah sesuai.
      `Mutu beton menjadi ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) pada ${outcome.atTargetCount > 0 ? formatConcreteGradeCount(flatCandidate().map((f) => f.it.description), target) : `${outcome.applied.length} item struktural`}` +
      (changedGrade.length > 0 ? `: ${changedGrade.map((r) => r.to).join('; ')}` : '') +
      (alreadyGrade.length > 0
        ? ` (${alreadyGrade.length} item sudah ${target.pair.kLabel})`
        : '') +
      (outcome.unlabelled.length > 0
        ? `. Item beton tanpa label mutu tidak diubah: ${outcome.unlabelled.join('; ')}`
        : '') +
      (target.downgraded
        ? `. Mutu diminta di atas seri AHSP tertinggi — memakai f'c ${fmtConcreteFc(target.pair.fc)} MPa`
        : '');
    applied.push({ change, itemName: 'Beton struktural', detail });
    changesSummary.push(detail);
  }

  // 3) Perubahan per item atas item hasil regenerasi.
  // Sisa 2 live19: material dinding yang sudah diterapkan ke satu
  // item pada rencana ini — material KEDUA untuk item yang sama
  // tidak menimpa material pertama diam-diam: ia dipetakan ke
  // item dinding/partisi lain yang tepat bila ada, atau item
  // dibelah menjadi dua baris berproporsi terbuka.
  const wallMatByItem = new Map<RabItem, { mat: WallMaterialDef; change: DraftRevisionChange }>();
  const priceUniversalWallRow = (
    item: RabItem,
    change: DraftRevisionChange,
  ): string => {
    if (change.newUnitPrice != null) {
      setUniversalItemPrice(item, change.newUnitPrice, 'EZRAB_ASSUMPTION', {
        explanation: change.priceAssumption
          ? 'Harga asumsi AI dari revisi draft (berlabel) — bukan harga resmi AHSP.'
          : 'Harga dari rencana revisi AI atas data draft.',
      });
      return `harga satuan diubah${change.priceAssumption ? ' (estimasi AI — asumsi, bukan harga resmi)' : ''}`;
    }
    const resolved = resolveReplacementAhspPrice(item.description, item.unit);
    if (resolved) {
      setUniversalItemPrice(item, resolved.hspPrice, 'OFFICIAL_AHSP', {
        ahspCode: resolved.ahspCode,
        materialPrice: resolved.materialPrice,
        laborPrice: resolved.laborPrice,
        equipmentPrice: resolved.equipmentPrice,
        explanation: `Harga pengganti dari katalog AHSP 2026 (kode ${resolved.ahspCode}, resolver FULL, satuan cocok).`,
      });
      return `harga dari katalog AHSP resmi ${resolved.ahspCode}`;
    }
    setUniversalItemPrice(item, null, null, {
      explanation: `Harga "${item.description}" belum teresolusi dari katalog AHSP 2026 — item tidak masuk total sampai harganya terisi.`,
    });
    return 'harga pengganti belum teresolusi — item sementara tidak masuk total (parsial)';
  };
  /** Item dinding/partisi lain yang tepat untuk material ini (belum
   *  membawa material rencana lain) — pemetaan sebelum pembelahan. */
  const findUnusedWallTarget = (
    mat: WallMaterialDef,
    exclude: RabItem,
  ): { part: DraftPart; it: RabItem } | null => {
    const flat = flatCandidate();
    const wanted = flat.filter(
      (f) =>
        f.it !== exclude &&
        isWallMasonryItemName(f.it.description) &&
        !wallMatByItem.has(f.it),
    );
    const preferred = mat.masonry
      ? wanted.filter((f) => !isPartitionItemName(f.it.description))
      : wanted.filter((f) => isPartitionItemName(f.it.description));
    const pick = preferred[0] ?? wanted[0];
    return pick ? { part: pick.part, it: pick.it } : null;
  };
  /** Belah satu item dinding menjadi dua baris material. */
  const splitUniversalWallItem = (
    part: DraftPart,
    it: RabItem,
    first: { mat: WallMaterialDef; change: DraftRevisionChange },
    second: { mat: WallMaterialDef; change: DraftRevisionChange },
    totalVolume: number,
  ): { detail: string; row2: RabItem } => {
    const origDesc = it.description;
    const rows = first.mat.masonry || !second.mat.masonry ? [first, second] : [second, first];
    const mixed = rows[0].mat.masonry !== rows[1].mat.masonry;
    const partItems = part.generation.items
      .filter((x) => !part.removedKeys.includes(itemKey(x)))
      .map((x) => ({ name: x.description, volume: x.volume, unit: x.unit }));
    const { firstShare, basis } = wallSplitProportion(partItems, totalVolume, mixed);
    const { v1, v2 } = splitWallVolumes(totalVolume, firstShare);
    const row1Name = wallMaterialRowName(origDesc, rows[0].mat);
    const row2Name = wallMaterialRowName(origDesc, rows[1].mat);
    const partIndex = candidate.parts.indexOf(part);
    it.description = row1Name;
    it.volume = v1;
    renamedAlias.set(`${partIndex}|${origDesc}`, row1Name);
    const price1 = priceUniversalWallRow(it, rows[0].change);
    const row2: RabItem = structuredClone(it);
    row2.description = row2Name;
    row2.volume = v2;
    if (row2.sourceComponentId) {
      row2.sourceComponentId = `${row2.sourceComponentId}:split:${rows[1].mat.token.replace(/\s+/g, '-')}`;
    }
    const price2 = priceUniversalWallRow(row2, rows[1].change);
    const at = part.generation.items.indexOf(it);
    part.generation.items.splice(at + 1, 0, row2);
    wallMatByItem.set(it, rows[0]);
    wallMatByItem.set(row2, rows[1]);
    const detail =
      `Item dinding dibelah menjadi dua baris: ${row1Name} ${fmtQty(v1, false)} ${it.unit} (${price1}) + ` +
      `${row2Name} ${fmtQty(v2, false)} ${it.unit} (${price2}); jumlah ${fmtQty(totalVolume, false)} ${it.unit} sama dengan volume asal; ${basis}. ` +
      'Item turunan dinding (plesteran/acian/cat) tidak diubah.';
    return { detail, row2 };
  };

  const applyUniversalItemChange = (change: DraftRevisionChange): void => {
    const found = resolveUniversalItem(change);
    if (!found.ok) {
      unapplied.push({ change, reason: found.reason });
      return;
    }
    const { part, it } = found;
    const origName = it.description;
    if (
      change.newQty != null &&
      !(Number.isFinite(change.newQty) && change.newQty > 0)
    ) {
      unapplied.push({ change, reason: `kuantitas baru "${change.newQty}" tidak valid (harus angka > 0)` });
      return;
    }
    if (
      change.newUnitPrice != null &&
      !(Number.isFinite(change.newUnitPrice) && change.newUnitPrice > 0)
    ) {
      unapplied.push({ change, reason: `harga baru "${change.newUnitPrice}" tidak valid (harus angka > 0)` });
      return;
    }

    if (change.action === 'drop') {
      part.removedKeys = [...part.removedKeys, itemKey(it)];
      const detail = `Item "${origName}" dihapus dari draft`;
      applied.push({ change, itemName: origName, detail });
      changesSummary.push(detail);
      return;
    }

    // Material dinding kedua untuk item yang sama (Sisa 2):
    // petakan ke item lain yang tepat, atau belah itemnya.
    const changeMat =
      change.action === 'setSpec'
        ? wallMaterialOfText(`${change.newName ?? ''} ${change.newSpec ?? ''}`)
        : null;
    if (changeMat && isWallMasonryItemName(origName)) {
      const prev = wallMatByItem.get(it);
      if (prev && prev.mat.label !== changeMat.label) {
        const retarget = findUnusedWallTarget(changeMat, it);
        if (retarget) {
          const targetOrig = retarget.it.description;
          retarget.it.description = wallMaterialRowName(targetOrig, changeMat);
          renamedAlias.set(
            `${candidate.parts.indexOf(retarget.part)}|${targetOrig}`,
            retarget.it.description,
          );
          const priceNote = priceUniversalWallRow(retarget.it, change);
          wallMatByItem.set(retarget.it, { mat: changeMat, change });
          const detail =
            `Material ${changeMat.label} dipetakan ke item "${targetOrig}" menjadi ${retarget.it.description} ` +
            `(item dinding pertama tetap ${prev.mat.label}); ${priceNote}`;
          applied.push({ change, itemName: targetOrig, detail });
          changesSummary.push(`${targetOrig} — ${detail}`);
          return;
        }
        const totalVolume = change.newQty ?? it.volume;
        const { detail } = splitUniversalWallItem(
          part,
          it,
          prev,
          { mat: changeMat, change },
          totalVolume,
        );
        // Baris pertama: volume akhir berubah karena pembelahan —
        // rincian perubahan pertama dilengkapi agar pratinjau tidak
        // mengaku volume penuh untuk material pertama.
        const prevApplied = applied.find((a) => a.change === prev.change);
        if (prevApplied) {
          prevApplied.detail += ` (volume akhir ${fmtQty(it.volume, false)} ${it.unit} sesudah pembelahan dua material)`;
          const sumIdx = changesSummary.findIndex((s) => s.startsWith(`${prevApplied.itemName} — `));
          if (sumIdx >= 0) changesSummary[sumIdx] = `${prevApplied.itemName} — ${prevApplied.detail}`;
        }
        applied.push({ change, itemName: origName, detail });
        changesSummary.push(`${origName} — ${detail}`);
        return;
      }
    }

    const parts: string[] = [];
    if (change.newQty != null) {
      it.volume = change.newQty;
      it.amount = typeof it.unitPrice === 'number' ? Math.round(it.volume * it.unitPrice) : null;
      it.totalPrice = it.amount;
      parts.push(`Volume menjadi ${fmtQty(change.newQty, false)} ${it.unit}`);
    }
    const renamed = change.newName != null || change.newSpec != null;
    if (change.newName != null) {
      it.description = change.newName;
      renamedAlias.set(`${candidate.parts.indexOf(part)}|${origName}`, change.newName);
      parts.push(`Item diganti menjadi ${change.newName}${change.newSpec ? ` (${change.newSpec})` : ''}`);
    } else if (change.newSpec != null) {
      it.description = `${origName} (revisi: ${change.newSpec})`;
      renamedAlias.set(`${candidate.parts.indexOf(part)}|${origName}`, it.description);
      parts.push(`Spesifikasi menjadi ${change.newSpec}`);
    }
    if (change.newUnitPrice != null) {
      setUniversalItemPrice(it, change.newUnitPrice, 'EZRAB_ASSUMPTION', {
        explanation: change.priceAssumption
          ? 'Harga asumsi AI dari revisi draft (berlabel) — bukan harga resmi AHSP.'
          : 'Harga dari rencana revisi AI atas data draft.',
      });
      parts.push(
        `Harga satuan diubah${change.priceAssumption ? ' (estimasi AI — asumsi, bukan harga resmi)' : ''}`,
      );
    } else if (renamed) {
      // Ganti material tanpa harga rencana: katalog AHSP resmi dulu.
      // Tidak teresolusi → harga null (total parsial jujur), BUKAN
      // harga material lama yang diam-diam dipertahankan.
      const resolved = resolveReplacementAhspPrice(it.description, it.unit);
      if (resolved) {
        setUniversalItemPrice(it, resolved.hspPrice, 'OFFICIAL_AHSP', {
          ahspCode: resolved.ahspCode,
          materialPrice: resolved.materialPrice,
          laborPrice: resolved.laborPrice,
          equipmentPrice: resolved.equipmentPrice,
          explanation: `Harga pengganti dari katalog AHSP 2026 (kode ${resolved.ahspCode}, resolver FULL, satuan cocok).`,
        });
        parts.push(`Harga dari katalog AHSP resmi ${resolved.ahspCode}`);
      } else {
        setUniversalItemPrice(it, null, null, {
          explanation: `Harga "${it.description}" belum teresolusi dari katalog AHSP 2026 — item tidak masuk total sampai harganya terisi.`,
        });
        parts.push('Harga pengganti belum teresolusi — item sementara tidak masuk total (parsial)');
      }
    }
    if (parts.length === 0) {
      unapplied.push({ change, reason: `perubahan untuk "${origName}" tidak memuat efek yang bisa diterapkan` });
      return;
    }
    if (changeMat && isWallMasonryItemName(it.description)) {
      wallMatByItem.set(it, { mat: changeMat, change });
    }
    const detail = parts.join('; ');
    applied.push({ change, itemName: origName, detail });
    changesSummary.push(`${origName} — ${detail}`);
  };

  for (const change of effectiveChanges.filter(
    (c) => c.action !== 'scaleScope' && c.action !== 'setGrade',
  )) {
    applyUniversalItemChange(change);
  }

  // 4) Akuntansi klausa eksplisit (Sisa 2b live19): setiap klausa
  // yang diminta pengguna terhitung — diterapkan, atau disebut
  // tidak diterapkan beserta alasannya. Material dinding yang
  // hilang dari rencana AI dilengkapi mesin dari instruksi
  // eksplisit (pemetaan/pembelahan yang sama); klausa lain yang
  // tidak terpetakan rencana dinyatakan terbuka.
  if (opts?.rawText) {
    const rawText = opts.rawText;
    const requestedMats = requestedWallMaterials(rawText);
    for (const mat of requestedMats) {
      const represented = flatCandidate().some(
        (f) => wallItemMaterial(f.it.description)?.label === mat.label,
      );
      if (represented) continue;
      const synthetic: DraftRevisionChange = {
        item: mat.label,
        action: 'setSpec',
        newSpec: mat.token,
        reason: 'Dilengkapi dari instruksi eksplisit Anda (rencana perubahan tidak memuat material ini)',
      };
      const wallItems = flatCandidate().filter((f) => isWallMasonryItemName(f.it.description));
      if (wallItems.length === 0) {
        unapplied.push({
          change: synthetic,
          reason: `draft ini tidak memuat item dinding/partisi untuk material ${mat.label}`,
        });
        continue;
      }
      const splitHost =
        wallItems.find((f) => wallMatByItem.has(f.it)) ??
        wallItems.find((f) => !isPartitionItemName(f.it.description)) ??
        wallItems[0];
      const unused = findUnusedWallTarget(mat, splitHost.it);
      if (unused) {
        synthetic.item = unused.it.description;
        synthetic.newName = wallMaterialRowName(unused.it.description, mat);
        applyUniversalItemChange(synthetic);
        continue;
      }
      const host = splitHost;
      const hostPrev = wallMatByItem.get(host.it);
      const hostMat =
        hostPrev?.mat ??
        wallItemMaterial(host.it.description) ??
        requestedMats.find((m) => m.label !== mat.label) ??
        null;
      if (!hostMat || hostMat.label === mat.label) {
        synthetic.item = host.it.description;
        synthetic.newName = wallMaterialRowName(host.it.description, mat);
        applyUniversalItemChange(synthetic);
        continue;
      }
      const hostChange: DraftRevisionChange =
        hostPrev?.change ?? {
          item: host.it.description,
          action: 'setSpec',
          newSpec: hostMat.token,
          newName: wallMaterialRowName(host.it.description, hostMat),
          reason: synthetic.reason,
        };
      synthetic.item = host.it.description;
      synthetic.newName = wallMaterialRowName(host.it.description, mat);
      if (hostPrev) {
        // Tuan rumah sudah membawa material rencana pertama —
        // perubahan sintetis memicu pembelahan di jalur per item.
        applyUniversalItemChange(synthetic);
      } else if (requestedMats.some((m) => m.label === hostMat.label)) {
        // Tuan rumah belum membawa material permintaan pertama —
        // terapkan dulu, lalu belah untuk material ini.
        applyUniversalItemChange(hostChange);
        applyUniversalItemChange(synthetic);
      } else {
        // Tuan rumah mempertahankan material asalnya sebagai baris
        // pertama (bukan perubahan yang diminta pengguna) — belah
        // langsung tanpa mengklaim penggantian material asal.
        const hostOrig = host.it.description;
        const { detail } = splitUniversalWallItem(
          host.part,
          host.it,
          { mat: hostMat, change: hostChange },
          { mat, change: synthetic },
          host.it.volume,
        );
        applied.push({ change: synthetic, itemName: hostOrig, detail });
        changesSummary.push(`${hostOrig} — ${detail}`);
      }
    }
    // Mutu beton eksplisit tanpa setGrade terterapkan.
    const gradeTarget = parseConcreteGradeTarget(rawText);
    if (
      gradeTarget &&
      /\b(beton|mutu)\b/.test(rawText.toLowerCase()) &&
      !applied.some((a) => a.change.action === 'setGrade')
    ) {
      unapplied.push({
        change: { item: 'beton', action: 'setGrade', newGrade: gradeTarget.requestedLabel },
        reason: 'rencana perubahan tidak memuat penerapan mutu beton ini',
      });
    }
    // Luas paket eksplisit tanpa penskalaan terterapkan.
    for (const clause of netAreaClauses(rawText.toLowerCase())) {
      const pkg = findScalePart(candidate, clause.phrase);
      if (!pkg.ok) continue;
      const scaled = applied.some(
        (a) => a.change.action === 'scaleScope' && a.itemName === pkg.part.scope.label,
      );
      if (!scaled) {
        unapplied.push({
          change: {
            item: pkg.part.scope.label,
            action: 'scaleScope',
            newAreaM2: clause.area,
          },
          reason: 'rencana perubahan tidak memuat penskalaan paket ini',
        });
      }
    }
    // Keramik lantai berukuran eksplisit tanpa perubahan terterapkan.
    const floorClause = floorCeramicClause(rawText.toLowerCase());
    if (
      floorClause &&
      !applied.some((a) =>
        `${a.change.newName ?? ''} ${a.change.newSpec ?? ''}`.toLowerCase().includes(floorClause),
      )
    ) {
      unapplied.push({
        change: { item: `keramik ${floorClause}`, action: 'setSpec', newSpec: `keramik ${floorClause}` },
        reason: 'rencana perubahan tidak memuat penggantian keramik lantai ini',
      });
    }
    // Tukar material lantai eksplisit (SISA 2 live20) tanpa
    // perubahan terterapkan: disebut tidak diterapkan beralasan —
    // varian berukuran yang tidak ada di katalog AHSP adalah
    // alasan katalog, bukan kegagalan total.
    const swapAcc = parseFloorSwapClause(rawText.toLowerCase());
    if (swapAcc && !plan.notes.some((n) => n.includes(swapAcc.phrase))) {
      const represented = applied.some((a) => {
        const txt = `${a.change.newName ?? ''} ${a.change.newSpec ?? ''}`.toLowerCase();
        return (
          txt.includes(swapAcc.toSearch) &&
          (swapAcc.sizeToken == null || txt.includes(swapAcc.sizeToken))
        );
      });
      if (!represented) {
        let reason = 'rencana perubahan tidak memuat penukaran material lantai ini';
        if (swapAcc.sizeToken) {
          const floorItem = flatCandidate().find((f) => /lantai/i.test(f.it.description));
          const variant = resolveSizedVariant(
            buildFloorSwapName(floorItem?.it.description ?? 'Lantai', swapAcc, swapAcc.sizeToken),
            floorItem?.it.unit ?? 'm2',
            swapAcc.sizeToken,
            swapAcc.toSearch,
          );
          if (!variant.exists) {
            reason =
              `varian ${swapAcc.toMat} ${swapAcc.sizeToken} tidak ditemukan di katalog AHSP` +
              (variant.availableSizes.length > 0
                ? ` (ukuran ${swapAcc.toMat} yang tersedia: ${variant.availableSizes.join(', ')})`
                : '');
          }
        }
        unapplied.push({
          change: {
            item: swapAcc.phrase,
            action: 'setSpec',
            newSpec: `${swapAcc.toMat}${swapAcc.sizeToken ? ` ${swapAcc.sizeToken}` : ''}`,
          },
          reason,
        });
      }
    }
  }

  // 5) Pelaporan per perubahan di pratinjau: yang tidak diterapkan
  // disebut eksplisit (Sisa 2b) + catatan rencana yang memuat
  // klausa tak terpetakan tidak lagi hilang diam-diam.
  for (const u of unapplied) {
    const line = `Tidak diterapkan: ${u.change.item} — ${u.reason}`;
    if (!changesSummary.includes(line)) changesSummary.push(line);
  }
  for (const note of plan.notes) {
    const noteMats = requestedWallMaterials(note);
    const noteMatRepresented =
      noteMats.length > 0 &&
      noteMats.every((m) =>
        flatCandidate().some((f) => wallItemMaterial(f.it.description)?.label === m.label),
      );
    if (noteMatRepresented) continue;
    const line = /tidak dipetakan|tidak terpetakan|belum dipetakan|dibuang|tidak tunggal|tidak ada item|tidak ditemukan/i.test(note)
      ? `Tidak diterapkan: ${note}`
      : `Catatan rencana: ${note}`;
    if (!changesSummary.includes(line)) changesSummary.push(line);
  }

  if (changesSummary.length > 0) {
    // SISA 2 live20: ringkasan berisi baris "Tidak diterapkan"
    // saja (varian tidak ada di katalog) tetap menjadi perubahan
    // kandidat yang tercatat — pratinjau Gate 3 menampilkannya
    // apa adanya alih-alih kegagalan total.
    candidate.changes = changesSummary;
    snapshotVersion(candidate, changesSummary.join('; '));
  }
  return { candidate, applied, unapplied, changesSummary };
}

/* ------------------------------------------------------------------ */
/* Kegagalan panggilan rencana — pesan jujur BERBEDA (live18)          */
/* ------------------------------------------------------------------ */

export type RevisionCallFailureCause = 'provider' | 'timeout' | 'truncated' | 'held' | 'unreadable';

/**
 * Jujur bila PANGGILAN rencana gagal (provider error / balasan
 * terpotong / ditahan gate kualitas / AI tidak mengembalikan
 * rencana terbaca) — BERBEDA dari "rencana tidak memuat perubahan
 * terpetakan": kegagalan panggilan tidak boleh menyamar sebagai
 * rencana kosong (CACAT 1 live18: semua kegagalan runtuh ke satu
 * pesan generik yang sama).
 */
export function revisionCallFailureMessage(
  draftLabel: string,
  rawText: string,
  language: ChatLanguage,
  cause: RevisionCallFailureCause,
  dropped: string[] = [],
): string {
  const en = language === 'en';
  const req = (rawText ?? '').trim().replace(/\s+/g, ' ');
  const short = req.length > 100 ? `${req.slice(0, 100)}…` : req;
  const droppedLines = dropped.map((d) => `• ${d}`);
  if (en) {
    const head =
      cause === 'provider'
        ? `The AI call to build the revision plan failed, so the revision "${short}" has not been applied and the draft "${draftLabel}" is unchanged.`
        : cause === 'timeout'
          ? `The AI service did not respond in time (timeout) while building the revision plan, so the revision "${short}" has not been applied and the draft "${draftLabel}" is unchanged.`
          : cause === 'truncated'
          ? `The AI reply for the revision plan was cut off before the plan was complete, so the revision "${short}" has not been applied and the draft "${draftLabel}" is unchanged.`
          : cause === 'held'
            ? `The AI reply for the revision plan was held by the quality check, so the revision "${short}" has not been applied and the draft "${draftLabel}" is unchanged.`
            : `The AI did not return a readable change plan, so the revision "${short}" has not been applied and the draft "${draftLabel}" is unchanged.`;
    return [
      head,
      ...droppedLines,
      'Please send the revision again — if it keeps failing, name the item and its exact replacement (for example, "make the pool 40m2" or "use K-200 concrete").',
    ].join('\n');
  }
  const head =
    cause === 'provider'
      ? `Panggilan AI untuk menyusun rencana revisi gagal, jadi revisi "${short}" belum diterapkan dan draft "${draftLabel}" tidak berubah.`
      : cause === 'timeout'
        ? `Layanan AI tidak merespons tepat waktu (timeout) saat menyusun rencana revisi, jadi revisi "${short}" belum diterapkan dan draft "${draftLabel}" tidak berubah.`
        : cause === 'truncated'
        ? `Balasan AI untuk rencana revisi terpotong sebelum rencananya lengkap, jadi revisi "${short}" belum diterapkan dan draft "${draftLabel}" tidak berubah.`
        : cause === 'held'
          ? `Balasan AI untuk rencana revisi ditahan pemeriksaan kualitas, jadi revisi "${short}" belum diterapkan dan draft "${draftLabel}" tidak berubah.`
          : `AI tidak mengembalikan rencana perubahan yang terbaca, jadi revisi "${short}" belum diterapkan dan draft "${draftLabel}" tidak berubah.`;
  return [
    head,
    ...droppedLines,
    'Kirim ulang revisinya — bila tetap gagal, sebutkan item dan pengganti pastinya (mis. "kolam renang jadi 40m2" atau "beton ganti K-200").',
  ].join('\n');
}

/** Baris pengungkapan jaring pengaman klausa eksplisit. */
export function explicitNetDisclosure(language: ChatLanguage): string {
  return language === 'en'
    ? 'Note: the AI plan produced no mappable change, so the changes below were filled from your explicit instruction (safety net) and computed by the EZRAB engine.'
    : 'Catatan: rencana AI tidak menghasilkan perubahan terpetakan, jadi perubahan di bawah diisi dari instruksi eksplisit Anda (jaring pengaman) dan dihitung mesin EZRAB.';
}

/* ------------------------------------------------------------------ */
/* Jaring pengaman TERAKHIR: klausa eksplisit (live18)                 */
/* ------------------------------------------------------------------ */
/*
 * Hanya menyala bila rencana AI tidak menghasilkan perubahan
 * terpetakan (dijaga pemanggil/orkestrasi di bawah) DAN klausa
 * instruksi eksplisit tak ambigu: luas paket berangka, mutu beton
 * bernama, material pengganti bernama eksplisit. Revisi yang
 * butuh penilaian ("item termahal", "yang super murah menurutmu")
 * TIDAK PERNAH diisi jaring — tetap jalur AI / jujur gagal.
 * Harga pengganti tidak dikarang jaring: engine mencoba katalog
 * AHSP resmi; tidak teresolusi → null parsial berlabel.
 */

const NET_REASON =
  'Diisi dari instruksi eksplisit Anda (jaring pengaman — rencana AI tidak menghasilkan perubahan terpetakan)';

interface NetCatalogItem {
  itemId: string;
  name: string;
  unit: string;
  volume: number;
  scopeLabel?: string;
}

const NET_WALL_MATERIALS: Array<{ re: RegExp; label: string; masonry: boolean }> =
  WALL_MATERIAL_LEXICON;

const NET_SWAP_MATERIALS = [
  'bata ringan', 'bata merah', 'batako', 'gypsum', 'gipsum', 'hebel',
  'granit', 'keramik', 'marmer', 'vinyl', 'parket', 'genteng', 'spandek',
  'baja ringan', 'aluminium', 'kayu', 'homogenous tile',
];

/** Token ukuran keramik lantai eksplisit ("keramik 60x60") — satu
 *  sumber untuk jaring pengaman + akuntansi klausa (Sisa 2b). */
function floorCeramicClause(t: string): string | null {
  const m =
    t.match(/\b(?:keramik|ceramic)\s*(?:lantai\s*)?(\d+)\s*[x×]\s*(\d+)/) ??
    t.match(/\b(\d+)\s*[x×]\s*(\d+)\s*(?:cm\s*)?(?:keramik|ceramic)\b/);
  return m ? `${m[1]}x${m[2]}` : null;
}

/** Material lantai yang dapat ditukar eksplisit (SISA 2 live20). */
const FLOOR_SWAP_MATERIALS: Array<{ token: string; label: string; search: string }> = [
  { token: 'keramik', label: 'Keramik', search: 'keramik' },
  { token: 'granit', label: 'Granit', search: 'granit' },
  { token: 'homogenous tile', label: 'Homogenous Tile', search: 'homogenous' },
  { token: 'homogeneous tile', label: 'Homogenous Tile', search: 'homogenous' },
  { token: 'marmer', label: 'Marmer', search: 'marmer' },
  { token: 'vinyl', label: 'Vinyl', search: 'vinyl' },
  { token: 'parket', label: 'Parket', search: 'parket' },
];

interface FloorSwapClause {
  fromMat: string;
  toMat: string;
  toLabel: string;
  toSearch: string;
  sizeToken: string | null;
  phrase: string;
}

/**
 * Klausa tukar material lantai eksplisit (SISA 2 live20):
 * "keramik jadi granit 80x80", "ganti keramik dengan granit
 * 80x80", "keramik lantai menjadi granit 60x60". Dua material
 * bernama + kata penghubung tukar = tak ambigu; ukuran sesudah
 * material tujuan (bila ada) adalah ukuran varian yang diminta.
 */
function parseFloorSwapClause(t: string): FloorSwapClause | null {
  const matAlt = FLOOR_SWAP_MATERIALS.map((m) => m.token.replace(/\s+/g, '\\s+')).join('|');
  const sizePart = String.raw`(?:\s*(?:ukuran\s*)?(\d+)\s*[x×]\s*(\d+)(?:\s*cm)?)?`;
  const patterns = [
    new RegExp(
      String.raw`\b(${matAlt})\b[^.!?]{0,30}?\b(?:jadi|menjadi)\s+(${matAlt})\b${sizePart}`,
    ),
    new RegExp(
      String.raw`\b(?:ganti|replace|ubah)\b[^.!?]{0,40}?\b(${matAlt})\b[^.!?]{0,30}?\b(?:dengan|ke|menjadi|jadi|to|with)\s+(${matAlt})\b${sizePart}`,
    ),
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (!m) continue;
    const fromMat = m[1].replace(/\s+/g, ' ');
    const toMat = m[2].replace(/\s+/g, ' ');
    if (fromMat === toMat && !m[3]) continue;
    const toDef = FLOOR_SWAP_MATERIALS.find((x) => x.token === toMat);
    if (!toDef) continue;
    return {
      fromMat,
      toMat,
      toLabel: toDef.label,
      toSearch: toDef.search,
      sizeToken: m[3] && m[4] ? `${m[3]}x${m[4]}` : null,
      phrase: m[0].trim().replace(/\s+/g, ' '),
    };
  }
  return null;
}

/** Nama item lantai pengganti: pola nama asal dipertahankan,
 *  material + ukuran diganti (mis. "Lantai Granit Tile 60x60 cm
 *  Polished" → "Lantai Granit 80x80 cm Polished"). */
function buildFloorSwapName(origName: string, clause: FloorSwapClause, sizeToken: string | null): string {
  const sizeText = sizeToken ? ` ${sizeToken} cm` : '';
  const matSizeRe = new RegExp(
    String.raw`(keramik|granit(?:\s+tile)?|homogenous\s+tile|homogeneous\s+tile|marmer|vinyl|parket)(\s+\d+\s*[x×]\s*\d+\s*cm)?`,
    'i',
  );
  if (matSizeRe.test(origName)) {
    return origName.replace(matSizeRe, `${clause.toLabel}${sizeText}`);
  }
  if (/^lantai\b/i.test(origName)) return `Lantai ${clause.toLabel}${sizeText}`;
  return `${clause.toLabel}${sizeText}`;
}

function netAreaClauses(t: string): Array<{ area: number; phrase: string }> {
  const out: Array<{ area: number; phrase: string }> = [];
  const re = /([a-z][a-z\s]{0,40}?)\s*(?:jadi|menjadi|=)\s*(\d+(?:[.,]\d+)?)\s*(?:m2|m²)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    const area = parseLooseRevisionNumber(m[2]);
    if (area == null) continue;
    const phrase = m[1].trim().split(/\s+/).slice(-4).join(' ');
    out.push({ area, phrase });
  }
  const reLuas = /\bluas\s+([a-z\s]{1,30}?)\s*(?:menjadi|=)?\s*(\d+(?:[.,]\d+)?)\s*(?:m2|m²)\b/g;
  while ((m = reLuas.exec(t)) !== null) {
    const area = parseLooseRevisionNumber(m[2]);
    if (area == null) continue;
    out.push({ area, phrase: m[1].trim() });
  }
  return out;
}

function extractExplicitClauses(
  rawText: string,
  catalog: NetCatalogItem[],
  resolveArea: (phrase: string) => { change: DraftRevisionChange } | { note: string } | null,
): DraftRevisionPlan | null {
  const t = (rawText ?? '').toLowerCase();
  if (!t.trim()) return null;
  const changes: DraftRevisionChange[] = [];
  const notes: string[] = [];
  const usedItems = new Set<string>();

  // 1) Luas eksplisit berangka.
  const areaByKey = new Map<string, { change: DraftRevisionChange; areas: Set<number> }>();
  for (const clause of netAreaClauses(t)) {
    const r = resolveArea(clause.phrase);
    if (!r) continue;
    if ('note' in r) { notes.push(r.note); continue; }
    const key = r.change.itemId ?? r.change.item;
    const prev = areaByKey.get(key);
    if (prev) prev.areas.add(clause.area);
    else areaByKey.set(key, { change: { ...r.change, newAreaM2: clause.area, reason: NET_REASON }, areas: new Set([clause.area]) });
  }
  for (const { change, areas } of areaByKey.values()) {
    if (areas.size > 1) {
      notes.push(`Luas untuk "${change.item}" disebut lebih dari satu nilai (${[...areas].join(', ')} m²) — tidak dipetakan jaring pengaman.`);
      continue;
    }
    changes.push(change);
    if (change.itemId) usedItems.add(change.itemId);
  }

  // 2) Mutu beton eksplisit.
  const gradeTarget = parseConcreteGradeTarget(t);
  if (gradeTarget && /\b(beton|mutu)\b/.test(t)) {
    changes.push({ item: 'beton', action: 'setGrade', newGrade: gradeTarget.requestedLabel, reason: NET_REASON });
  }

  // 3) Material dinding eksplisit ("dinding pakai batako dan
  // gypsum") — Sisa 2 live19: SATU perubahan per material.
  // Material papan tanpa item partisi menargetkan item dinding
  // (mesin apply membelahnya menjadi baris partisi); material
  // pasangan dipetakan ke item dinding berbeda bila tersedia.
  // Material yang benar-benar tanpa item tujuan menjadi catatan
  // tidak-terpetakan yang kini tampil di pratinjau.
  const requestedMats = requestedWallMaterials(t);
  if (requestedMats.length > 0) {
    const wallItems = catalog.filter(
      (c) => isWallMasonryItemName(c.name) && !isPartitionItemName(c.name),
    );
    const partisiItems = catalog.filter((c) => isPartitionItemName(c.name));
    let masonryIdx = 0;
    for (const mat of requestedMats) {
      if (!mat.masonry && partisiItems.length > 0) {
        const target = partisiItems.find((c) => !usedItems.has(c.itemId)) ?? partisiItems[0];
        changes.push({
          itemId: target.itemId,
          item: target.name,
          scope: target.scopeLabel,
          action: 'setSpec',
          newSpec: mat.token,
          newName: wallMaterialRowName(target.name, mat),
          reason: NET_REASON,
        });
        usedItems.add(target.itemId);
        continue;
      }
      if (wallItems.length > 0) {
        const target = mat.masonry
          ? wallItems[Math.min(masonryIdx, wallItems.length - 1)]
          : wallItems[0];
        if (mat.masonry) masonryIdx += 1;
        changes.push({
          itemId: target.itemId,
          item: target.name,
          scope: target.scopeLabel,
          action: 'setSpec',
          newSpec: mat.token,
          newName: wallMaterialRowName(target.name, mat),
          reason: NET_REASON,
        });
        usedItems.add(target.itemId);
        continue;
      }
      if (partisiItems.length > 0) {
        const target = partisiItems[0];
        changes.push({
          itemId: target.itemId,
          item: target.name,
          scope: target.scopeLabel,
          action: 'setSpec',
          newSpec: mat.token,
          newName: wallMaterialRowName(target.name, mat),
          reason: NET_REASON,
        });
        usedItems.add(target.itemId);
        continue;
      }
      notes.push(
        `Material dinding ${mat.label}: tidak ada item dinding/partisi di draft ini — tidak dipetakan jaring pengaman.`,
      );
    }
  }

  // 4) Keramik lantai berukuran eksplisit ("keramik 60x60 yang murah").
  // Klausa tukar dua material (klausa 6) menang atas klausa ini:
  // "keramik 60x60 jadi granit 80x80" adalah tukar, bukan
  // penggantian keramik 60x60.
  const swapClauseEarly = parseFloorSwapClause(t);
  const sizeToken = swapClauseEarly ? null : floorCeramicClause(t);
  if (sizeToken) {
    const [a, b] = sizeToken.split('x');
    const scored = catalog
      .map((c) => {
        const n = c.name.toLowerCase();
        let s = 0;
        if (n.includes(sizeToken) || n.includes(`${a}×${b}`)) s += 3;
        if (/lantai/.test(n)) s += 2;
        if (/(granit|keramik|tile|homogenous)/.test(n)) s += 1;
        if (/kamar mandi/.test(n)) s -= 2;
        if (/dinding/.test(n)) s -= 3;
        if (/kolam/.test(n)) s -= 3;
        return { c, s };
      })
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s);
    if (scored.length > 0 && scored[0].s >= 4 && (!scored[1] || scored[0].s > scored[1].s)) {
      const target = scored[0].c;
      if (!usedItems.has(target.itemId)) {
        const cheap = /\b(murah|ekonomis|cheap)\b/.test(t);
        changes.push({
          itemId: target.itemId,
          item: target.name,
          scope: target.scopeLabel,
          action: 'setSpec',
          newSpec: `keramik ${sizeToken}${cheap ? ' murah' : ''}`,
          newName: `Lantai Keramik ${sizeToken} cm${cheap ? ' Ekonomis' : ''}`,
          reason: NET_REASON,
        });
        usedItems.add(target.itemId);
      }
    } else {
      notes.push(`Keramik ${sizeToken}: item lantai tujuan tidak tunggal di draft — tidak dipetakan jaring pengaman.`);
    }
  }

  // 6) Tukar material lantai berukuran eksplisit (SISA 2 live20:
  // "keramik jadi granit 80x80" sebelumnya tidak tertangkap
  // klausa 4 — ukuran tidak menempel pada kata keramik — maupun
  // klausa 5 — tanpa kata "ganti" — sehingga kegagalan panggilan
  // AI menjadi kegagalan total). Tujuan = item finishing lantai
  // tunggal (dinding/kolam/kamar mandi/plint dipenalti). Varian
  // berukuran diperiksa ke katalog AHSP: tidak ada → catatan
  // tidak-diterapkan beralasan, bukan substitusi diam-diam.
  const swapClause = swapClauseEarly;
  if (swapClause) {
    const scored = catalog
      .map((c) => {
        const n = c.name.toLowerCase();
        let s = 0;
        if (c.unit.toLowerCase().replace('²', '2') === 'm2') s += 1;
        if (/lantai/.test(n)) s += 3;
        if (/(keramik|granit|tile|homogenous|homogeneous|marmer|vinyl|parket)/.test(n)) s += 2;
        if (n.includes(swapClause.fromMat)) s += 2;
        if (/dinding/.test(n)) s -= 4;
        if (/kolam/.test(n)) s -= 4;
        if (/kamar mandi/.test(n)) s -= 3;
        if (/plint/.test(n)) s -= 4;
        return { c, s };
      })
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s);
    if (scored.length > 0 && scored[0].s >= 4 && (!scored[1] || scored[0].s > scored[1].s)) {
      const target = scored[0].c;
      if (!usedItems.has(target.itemId)) {
        const size = swapClause.sizeToken ?? sizeTokenOf(target.name);
        const newName = buildFloorSwapName(target.name, swapClause, size);
        if (size) {
          const variant = resolveSizedVariant(newName, target.unit, size, swapClause.toSearch);
          if (!variant.exists) {
            notes.push(
              `${swapClause.phrase} — varian ${swapClause.toMat} ${size} tidak ditemukan di katalog AHSP` +
                (variant.availableSizes.length > 0
                  ? ` (ukuran ${swapClause.toMat} yang tersedia: ${variant.availableSizes.join(', ')})`
                  : ''),
            );
          } else {
            changes.push({
              itemId: target.itemId,
              item: target.name,
              scope: target.scopeLabel,
              action: 'setSpec',
              newSpec: `${swapClause.toMat} ${size}`,
              newName,
              reason: NET_REASON,
            });
            usedItems.add(target.itemId);
          }
        } else {
          changes.push({
            itemId: target.itemId,
            item: target.name,
            scope: target.scopeLabel,
            action: 'setSpec',
            newSpec: swapClause.toMat,
            newName,
            reason: NET_REASON,
          });
          usedItems.add(target.itemId);
        }
      }
    } else {
      notes.push(
        `${swapClause.phrase} — item lantai tujuan tidak tunggal di draft ini — tidak dipetakan jaring pengaman.`,
      );
    }
  }

  // 5) Ganti material bernama eksplisit dua sisi ("ganti granit dengan keramik").
  const matAlt = NET_SWAP_MATERIALS.map((m) => m.replace(/\s+/g, '\\s+')).join('|');
  const swapRe = new RegExp(
    `\\b(?:ganti|replace)\\b[^.!?]{0,50}?\\b(${matAlt})\\b[^.!?]{0,40}?\\b(?:dengan|menjadi|jadi|ke|to|with)\\s+(?:\\w+\\s+){0,2}?(${matAlt})\\b`,
  );
  const swap = t.match(swapRe);
  if (swap) {
    const fromMat = swap[1].replace(/\s+/g, ' ');
    const toMat = swap[2].replace(/\s+/g, ' ');
    if (fromMat !== toMat) {
      const hit = findRevisionItemIndex(catalog.map((c) => ({ name: c.name })), fromMat);
      if (hit.ok) {
        const target = catalog[hit.index];
        if (!usedItems.has(target.itemId)) {
          const toLabel = toMat.replace(/\b\w/g, (ch) => ch.toUpperCase());
          const newName = target.name.replace(new RegExp(fromMat.replace(/\s+/g, '\\s+'), 'i'), toLabel);
          if (newName !== target.name) {
            changes.push({
              itemId: target.itemId,
              item: target.name,
              scope: target.scopeLabel,
              action: 'setSpec',
              newSpec: toMat,
              newName,
              reason: NET_REASON,
            });
            usedItems.add(target.itemId);
          }
        }
      }
    }
  }

  // SISA 2 live20: klausa eksplisit yang dikenali tetapi tidak
  // dapat diterapkan (varian tidak ada di katalog, tujuan tidak
  // tunggal) tetap dikembalikan sebagai rencana ber-catatan agar
  // orkestrasi menampilkan pratinjau "Tidak diterapkan" beralasan
  // — bukan kegagalan total. Tanpa perubahan DAN tanpa catatan
  // (revisi penilaian) tetap null: jaring tidak mengarang.
  if (changes.length === 0 && notes.length === 0) return null;
  return { changes, notes };
}

/** Jaring pengaman klausa eksplisit untuk draft universal. */
export function extractExplicitUniversalRevisionPlan(
  draft: UniversalDraft,
  rawText: string,
): DraftRevisionPlan | null {
  const catalog: NetCatalogItem[] = [];
  let n = 0;
  for (const part of draft.parts) {
    for (const it of part.generation.items) {
      if (part.removedKeys.includes(itemKey(it))) continue;
      n += 1;
      catalog.push({ itemId: `I${n}`, name: it.description, unit: it.unit, volume: it.volume, scopeLabel: part.scope.label });
    }
  }
  return extractExplicitClauses(rawText, catalog, (phrase) => {
    const hit = findScalePart(draft, phrase);
    if (!hit.ok) return null;
    if (hit.part.spec) {
      return { note: `Luas paket "${hit.part.scope.label}" adalah bagian gedung berspek sendiri — tidak dipetakan jaring pengaman.` };
    }
    return {
      change: {
        itemId: `pkg:${hit.part.scope.id}`,
        item: hit.part.scope.label,
        action: 'scaleScope' as const,
        newAreaM2: 0,
      },
    };
  });
}

/** Jaring pengaman klausa eksplisit untuk draft langsung. */
export function extractExplicitDirectRevisionPlan(
  draft: DirectRabResult,
  rawText: string,
): DraftRevisionPlan | null {
  const items = activeRevisionItems(draft);
  const catalog: NetCatalogItem[] = items.map((it, i) => ({
    itemId: `I${i + 1}`,
    name: it.name,
    unit: it.unit,
    volume: it.volume,
  }));
  return extractExplicitClauses(rawText, catalog, (phrase) => {
    const hit = findRevisionItemIndex(catalog.map((c) => ({ name: c.name })), phrase);
    if (!hit.ok) return null;
    const target = catalog[hit.index];
    if (target.unit.toLowerCase().replace('²', '2') !== 'm2') return null;
    return {
      change: {
        itemId: target.itemId,
        item: target.name,
        action: 'scaleScope' as const,
        newAreaM2: 0,
      },
    };
  });
}

/**
 * Rencana klausa eksplisit (jaring pengaman) untuk draft mana pun —
 * pintu tunggal orkestrasi: applyUniversalRevisionFromReply /
 * applyDirectRevisionFromReply memanggil jaring ini SEBELUM
 * menyerah dengan pesan kegagalan panggilan.
 */
export function buildExplicitClausePlan(
  draft: UniversalDraft | DirectRabResult,
  rawText: string,
): DraftRevisionPlan | null {
  return 'parts' in draft
    ? extractExplicitUniversalRevisionPlan(draft, rawText)
    : extractExplicitDirectRevisionPlan(draft, rawText);
}

/* ------------------------------------------------------------------ */
/* Orkestrasi balasan → penerapan (parse → AI → jaring → pesan)        */
/* ------------------------------------------------------------------ */

export interface RevisionFromReplyOpts {
  /** Panggilan provider gagal (res.success false). */
  callFailed?: boolean;
  /** Panggilan melewati batas waktu (timeout). Bila tidak
   *  diteruskan pemanggil, timeout dikenali dari teks kegagalan
   *  service pada replyText. */
  timeout?: boolean;
  truncated?: boolean;
  /** Balasan ditahan gate kualitas. */
  held?: boolean;
}

/** Penyebab kegagalan panggilan dari opsi + teks balasan. */
function revisionFailureCause(
  replyText: string,
  opts: RevisionFromReplyOpts,
): RevisionCallFailureCause | null {
  if (opts.timeout || (opts.callFailed && /timed out|timeout|tidak merespons tepat waktu/i.test(replyText ?? ''))) {
    return 'timeout';
  }
  if (opts.callFailed) return 'provider';
  if (opts.truncated) return 'truncated';
  if (opts.held) return 'held';
  return null;
}

export interface DirectRevisionFromReply {
  kind: 'applied' | 'failed';
  result?: DraftRevisionApplyResult;
  source?: 'ai' | 'explicit-net';
  dropped: string[];
  /** Pesan siap tampil bila kind failed. */
  message?: string;
}

export interface UniversalRevisionFromReply {
  kind: 'applied' | 'failed';
  result?: UniversalRevisionApplyResult;
  source?: 'ai' | 'explicit-net';
  dropped: string[];
  message?: string;
}

/**
 * Satu jalur keputusan revisi draft langsung dari balasan LLM:
 * rencana AI terpetakan dipakai apa adanya (jaring TIDAK menyala);
 * rencana kosong/gagal → jaring klausa eksplisit; tetap kosong →
 * pesan jujur sesuai penyebab (kegagalan panggilan BERBEDA dari
 * rencana tak terpetakan).
 */
export function applyDirectRevisionFromReply(
  draft: DirectRabResult,
  replyText: string,
  rawText: string,
  language: ChatLanguage,
  opts: RevisionFromReplyOpts = {},
): DirectRevisionFromReply {
  const detailed = parseDraftRevisionPlanDetailed(replyText);
  const gateOk =
    !opts.callFailed && !opts.held && revisionReplyPassesGate(replyText, detailed.plan, opts.truncated);
  let aiUnapplied: DraftRevisionUnappliedChange[] = [];
  if (gateOk && detailed.plan) {
    const result = applyDraftRevisionPlan(draft, detailed.plan, { rawText });
    if (result.applied.length > 0) {
      return { kind: 'applied', result, source: 'ai', dropped: detailed.dropped };
    }
    aiUnapplied = result.unapplied;
  }
  const netPlan = extractExplicitDirectRevisionPlan(draft, rawText);
  if (netPlan) {
    const result = applyDraftRevisionPlan(draft, netPlan, { rawText });
    if (result.applied.length > 0) {
      return { kind: 'applied', result, source: 'explicit-net', dropped: detailed.dropped };
    }
    // SISA 2 live20: klausa eksplisit dikenali jaring tetapi
    // tidak dapat diterapkan (varian tidak ada di katalog) →
    // hasil jaring ditampilkan sebagai jawaban "Tidak
    // diterapkan" beralasan, bukan pesan kegagalan panggilan.
    if (netPlan.notes.length > 0 || result.unapplied.length > 0) {
      return { kind: 'applied', result, source: 'explicit-net', dropped: detailed.dropped };
    }
    aiUnapplied = [...aiUnapplied, ...result.unapplied];
  }
  const cause = revisionFailureCause(replyText, opts);
  if (cause) {
    return { kind: 'failed', dropped: detailed.dropped, message: revisionCallFailureMessage(draft.displayLabel, rawText, language, cause, detailed.dropped) };
  }
  if (!detailed.plan) {
    return { kind: 'failed', dropped: detailed.dropped, message: revisionCallFailureMessage(draft.displayLabel, rawText, language, 'unreadable', detailed.dropped) };
  }
  return {
    kind: 'failed',
    dropped: detailed.dropped,
    message: draftRevisionFallbackMessage(draft, rawText, language, aiUnapplied),
  };
}

/** Cerminan universal dari applyDirectRevisionFromReply (Gate 3
 *  tetap milik pemanggil: hasil applied adalah kandidat). */
export function applyUniversalRevisionFromReply(
  draft: UniversalDraft,
  replyText: string,
  rawText: string,
  language: ChatLanguage,
  opts: RevisionFromReplyOpts = {},
): UniversalRevisionFromReply {
  const detailed = parseDraftRevisionPlanDetailed(replyText);
  const gateOk =
    !opts.callFailed && !opts.held && revisionReplyPassesGate(replyText, detailed.plan, opts.truncated);
  let aiUnapplied: DraftRevisionUnappliedChange[] = [];
  if (gateOk && detailed.plan) {
    const result = applyUniversalDraftRevisionPlan(draft, detailed.plan, { rawText });
    if (result.applied.length > 0) {
      return { kind: 'applied', result, source: 'ai', dropped: detailed.dropped };
    }
    aiUnapplied = result.unapplied;
  }
  const netPlan = extractExplicitUniversalRevisionPlan(draft, rawText);
  if (netPlan) {
    const result = applyUniversalDraftRevisionPlan(draft, netPlan, { rawText });
    if (result.applied.length > 0) {
      return { kind: 'applied', result, source: 'explicit-net', dropped: detailed.dropped };
    }
    // SISA 2 live20: klausa eksplisit dikenali jaring tetapi
    // tidak dapat diterapkan (varian tidak ada di katalog) →
    // pratinjau Gate 3 menampilkan "Tidak diterapkan" beralasan,
    // bukan kegagalan total panggilan.
    if (netPlan.notes.length > 0 || result.unapplied.length > 0) {
      return { kind: 'applied', result, source: 'explicit-net', dropped: detailed.dropped };
    }
    aiUnapplied = [...aiUnapplied, ...result.unapplied];
  }
  const cause = revisionFailureCause(replyText, opts);
  if (cause) {
    return { kind: 'failed', dropped: detailed.dropped, message: revisionCallFailureMessage(draft.title, rawText, language, cause, detailed.dropped) };
  }
  if (!detailed.plan) {
    return { kind: 'failed', dropped: detailed.dropped, message: revisionCallFailureMessage(draft.title, rawText, language, 'unreadable', detailed.dropped) };
  }
  return {
    kind: 'failed',
    dropped: detailed.dropped,
    message: universalDraftRevisionFallbackMessage(draft, rawText, language, aiUnapplied),
  };
}

/** Jujur bila rencana revisi universal tidak menghasilkan perubahan
 *  yang bisa diterapkan: sebut per perubahan + minta satu basis. */
export function universalDraftRevisionFallbackMessage(
  draft: UniversalDraft,
  rawText: string,
  language: ChatLanguage = 'id',
  unapplied: DraftRevisionUnappliedChange[] = [],
): string {
  const en = language === 'en';
  const req = (rawText ?? '').trim().replace(/\s+/g, ' ');
  const short = req.length > 100 ? `${req.slice(0, 100)}…` : req;
  const lines: string[] = [];
  if (en) {
    lines.push(`I could not apply the revision "${short}" to the RAB draft "${draft.title}" in this conversation.`);
    if (unapplied.length > 0) {
      for (const u of unapplied) lines.push(`• Tidak diterapkan: ${u.change.item} — ${u.reason}`);
    } else {
      lines.push('The change plan I put together does not contain any change that maps onto a package or item in this draft.');
    }
    lines.push('To continue, tell me one thing: which package or item you mean and its exact replacement (for example, "make the pool 40m2" or "use K-200 concrete").');
  } else {
    lines.push(`Saya belum bisa menerapkan revisi "${short}" pada draft RAB "${draft.title}" di percakapan ini.`);
    if (unapplied.length > 0) {
      for (const u of unapplied) lines.push(`• Tidak diterapkan: ${u.change.item} — ${u.reason}`);
    } else {
      lines.push('Rencana perubahan yang saya susun tidak memuat perubahan yang bisa dipetakan ke paket atau item draft ini.');
    }
    lines.push('Untuk melanjutkan, sebutkan satu hal ini: paket atau item mana yang dimaksud dan pengganti pastinya (mis. "kolam renang jadi 40m2" atau "beton ganti K-200").');
  }
  return lines.join('\n');
}
