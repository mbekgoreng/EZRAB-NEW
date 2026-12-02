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
  /** Nama item PERSIS seperti di data draft (dicocokkan ternormalisasi).
   *  Untuk scaleScope: label paket/cakupan (mis. "Fasilitas Olahraga"). */
  item: string;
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
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function fmtQty(v: number, en: boolean): string {
  if (Number.isInteger(v)) return String(v);
  return v.toLocaleString(en ? 'en-US' : 'id-ID', { maximumFractionDigits: 2 });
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

/** Permintaan RAB BARU ("buatkan ... rab") — BUKAN revisi. */
const NEW_RAB_RE = /\b(buatkan|bikin|buat|buatlah|make|create|build)\b[^.!?]{0,60}\brab\b/i;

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
  if (/\b\d+\s*lantai\b|\blantai\s*\d/.test(t)) return true;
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
  if (NEW_RAB_RE.test(t)) return false;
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

/** Apakah pesan berbentuk permintaan RAB BARU ("buatkan ... rab"). */
export function looksLikeNewRabRequest(text: string): boolean {
  return NEW_RAB_RE.test((text ?? '').toLowerCase());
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
      return `${i + 1}. "${it.name}" — ${en ? 'volume' : 'volume'} ${fmtQty(it.volume, en)} ${it.unit}, ${en ? 'unit price' : 'harga satuan'} ${price}, ${en ? 'amount' : 'jumlah'} ${amount}`;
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
    en ? 'ITEMS — refer to items using the EXACT names below:' : 'ITEM — pakai nama PERSIS seperti di bawah saat merujuk item:',
    itemLines,
  );
  const reading = en
    ? 'The user asks for a REVISION of the active RAB draft above — not a new RAB and not a needs summary. Read the request, map it onto the draft items in the data, and decide the changes per item.'
    : 'Pengguna meminta REVISI atas draft RAB yang sedang aktif di atas — bukan RAB baru dan bukan ringkasan kebutuhan. Baca permintaannya, petakan ke item-item draft di data, dan putuskan perubahannya per item.';
  // CATATAN: larangan menunda di butir 2 SENGAJA tidak mengutip frasa
  // stall apa pun — prompt ini sendiri tidak boleh mengandungnya (pin
  // tes: isRevisionStallText(prompt) === false).
  const instructions = en
    ? [
        '1. Decide the changes PER ITEM using only the data above — one change entry per item the user asked to change.',
        '2. Do not stall with a promise of any kind: your answer IS the change plan — output it directly, right now.',
        '3. Keep the introductory prose SHORT (1–2 sentences), with NO totals and NO Rp figures — the total is computed by the engine after this and shown separately.',
        '4. Output the plan as ONE ```json block with this schema (a single block, nothing else after it):',
        '{ "changes": [{ "item": "<item name EXACTLY as in the data>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <number — the NEW total quantity, not a delta; setQty only>, "newSpec": "<new specification; setSpec only>", "newName": "<full replacement item name when the material itself changes, e.g. a wall material swap>", "newUnitPrice": <number, rupiah per unit; setPrice only>, "priceAssumption": <true when this price is an assumption, not from the data>, "newAreaM2": <number — new area in m² of an area-based item; scaleScope only>, "newGrade": "<concrete grade like K-200; setGrade only — applies to structural concrete items>", "reason": "<one-sentence reason>" }], "notes": ["<what was asked but cannot be mapped onto an item in the data, with the reason>"] }',
        '5. One change may carry two effects at once (for example setSpec + newUnitPrice to change the specification and its price together) — fill in every field that applies.',
        '6. When the user asks for "the cheapest", "lower the quality", or a replacement without naming one exactly, pick a reasonable replacement from the data context and mark it as an assumption (priceAssumption: true) + write it in notes.',
        '7. Items that are not in the data must NOT be invented — write them in "notes" with the reason. A replacement price comes from the data when one exists there; when it does not exist in the data, fill newUnitPrice as a labelled assumption (priceAssumption: true) and write it in notes.',
        '8. Concrete grade changes ("use K-200 concrete") are ONE setGrade change (item: "beton", newGrade: "K-200") — the engine renames and reprices every structural concrete item from the AHSP series; do not emit per-item prices for grade changes.',
        '9. When a material itself is replaced (walls to batako/gypsum, cheaper 60x60 ceramic), emit setSpec with newName = the full replacement item name; add newUnitPrice only when the data has that price, otherwise mark priceAssumption: true.',
        '10. Do NOT call any tool — all the data you need is already above; answer directly.',
      ].join('\n')
    : [
        '1. Putuskan perubahan PER ITEM hanya dari data di atas — satu entri perubahan per item yang diminta diubah.',
        '2. Jangan menunda dengan janji apa pun: jawabanmu ADALAH rencana perubahannya — langsung keluarkan rencananya.',
        '3. Prosa pengantar SINGKAT (1–2 kalimat), TANPA total dan TANPA angka Rp — total dihitung mesin sesudah ini dan ditampilkan terpisah.',
        '4. Keluarkan rencana sebagai SATU blok ```json dengan skema berikut (satu blok saja, tanpa teks lain sesudahnya):',
        '{ "changes": [{ "item": "<nama item PERSIS seperti di data>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <angka — kuantitas BARU total, bukan selisih; hanya untuk setQty>, "newSpec": "<spesifikasi baru; hanya untuk setSpec>", "newName": "<nama item pengganti utuh bila materialnya yang berganti, mis. ganti material dinding>", "newUnitPrice": <angka rupiah per satuan; hanya untuk setPrice>, "priceAssumption": <true bila harga ini asumsi, bukan dari data>, "newAreaM2": <angka — luas baru m² untuk item berbasis luas; hanya scaleScope>, "newGrade": "<mutu beton seperti K-200; hanya setGrade — berlaku item beton struktural>", "reason": "<alasan satu kalimat>" }], "notes": ["<yang diminta tapi tidak bisa dipetakan ke item di data + alasannya>"] }',
        '5. Satu perubahan boleh membawa dua efek sekaligus (mis. setSpec + newUnitPrice untuk ganti spesifikasi sekaligus harganya) — isi field yang berlaku.',
        '6. Bila pengguna meminta "yang termurah", "turunkan kualitas", atau pengganti tanpa menyebut pasti, pilih pengganti yang wajar dari konteks data dan nyatakan sebagai asumsi (priceAssumption: true) + tulis di notes.',
        '7. Item yang tidak ada di data JANGAN dikarang — tulis di "notes" beserta alasannya. Harga pengganti hanya dari data bila ada; bila tidak ada di data, isi newUnitPrice sebagai asumsi berlabel (priceAssumption: true) dan tulis di notes.',
        '8. Perubahan mutu beton ("beton ganti K-200") adalah SATU perubahan setGrade (item: "beton", newGrade: "K-200") — engine mengganti nama + menghargai ulang semua item beton struktural dari seri AHSP; jangan keluarkan harga per item untuk perubahan mutu.',
        '9. Bila materialnya yang diganti (dinding menjadi batako/gypsum, keramik 60x60 yang murah), keluarkan setSpec dengan newName = nama item pengganti utuh; tambahkan newUnitPrice hanya bila harga itu ada di data, selain itu tandai priceAssumption: true.',
        '10. JANGAN memanggil tool apa pun — semua data yang dibutuhkan sudah ada di atas; jawab langsung.',
      ].join('\n');
  return buildComposedReplyPrompt({ userText: rawText, language, reading, dataBlock: dataLines.join('\n'), instructions });
}

/* ------------------------------------------------------------------ */
/* Parse rencana (output LLM → struktur)                               */
/* ------------------------------------------------------------------ */

const REVISION_ACTIONS = new Set(['setQty', 'setSpec', 'setPrice', 'drop', 'scaleScope', 'setGrade']);

/**
 * Ambil blok ```json pertama; bila tidak ada fence, coba parse seluruh
 * balasan sebagai JSON. Validasi bentuk penuh — SATU change tak valid
 * menggugurkan SELURUH rencana (null, bukan parsial): rencana setengah
 * jadi lebih berbahaya daripada fallback jujur. Rencana kosong
 * (changes []) juga null.
 */
export function parseDraftRevisionPlan(replyText: string): DraftRevisionPlan | null {
  const text = replyText ?? '';
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  let parsed: unknown = null;
  try {
    parsed = JSON.parse((fence ? fence[1] : text).trim());
  } catch {
    return null;
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  if (!Array.isArray(raw.changes) || raw.changes.length === 0) return null;
  const changes: DraftRevisionChange[] = [];
  for (const c of raw.changes) {
    if (c == null || typeof c !== 'object' || Array.isArray(c)) return null;
    const ch = c as Record<string, unknown>;
    if (typeof ch.item !== 'string' || ch.item.trim() === '') return null;
    if (typeof ch.action !== 'string' || !REVISION_ACTIONS.has(ch.action)) return null;
    const change: DraftRevisionChange = {
      item: ch.item.trim(),
      action: ch.action as DraftRevisionChange['action'],
    };
    if (ch.newQty !== undefined) {
      if (typeof ch.newQty !== 'number' || !Number.isFinite(ch.newQty) || ch.newQty <= 0) return null;
      change.newQty = ch.newQty;
    }
    if (ch.newSpec !== undefined) {
      if (typeof ch.newSpec !== 'string' || ch.newSpec.trim() === '') return null;
      change.newSpec = ch.newSpec.trim();
    }
    if (ch.newUnitPrice !== undefined) {
      if (typeof ch.newUnitPrice !== 'number' || !Number.isFinite(ch.newUnitPrice) || ch.newUnitPrice <= 0) {
        return null;
      }
      change.newUnitPrice = ch.newUnitPrice;
    }
    if (ch.priceAssumption !== undefined) {
      if (typeof ch.priceAssumption !== 'boolean') return null;
      change.priceAssumption = ch.priceAssumption;
    }
    if (ch.reason !== undefined) {
      if (typeof ch.reason !== 'string') return null;
      change.reason = ch.reason;
    }
    if (ch.newName !== undefined) {
      if (typeof ch.newName !== 'string' || ch.newName.trim() === '') return null;
      change.newName = ch.newName.trim();
    }
    if (ch.newAreaM2 !== undefined) {
      if (typeof ch.newAreaM2 !== 'number' || !Number.isFinite(ch.newAreaM2) || ch.newAreaM2 <= 0) return null;
      change.newAreaM2 = ch.newAreaM2;
    }
    if (ch.newGrade !== undefined) {
      if (typeof ch.newGrade !== 'string' || ch.newGrade.trim() === '') return null;
      // Mutu harus terbaca sebagai K-xxx / f'c — mutu karangan bebas
      // ("mutu bagus") bukan rencana yang bisa dihargai engine.
      if (!parseConcreteGradeTarget(ch.newGrade)) return null;
      change.newGrade = ch.newGrade.trim();
    }
    // Aksi butuh field-nya: setQty tanpa newQty / setSpec tanpa newSpec /
    // setPrice tanpa newUnitPrice = rencana tak lengkap → tolak.
    if (change.action === 'setQty' && change.newQty == null) return null;
    if (change.action === 'setSpec' && change.newSpec == null && change.newName == null) return null;
    if (change.action === 'setPrice' && change.newUnitPrice == null) return null;
    if (change.action === 'scaleScope' && change.newAreaM2 == null) return null;
    if (change.action === 'setGrade' && change.newGrade == null) return null;
    changes.push(change);
  }
  const notes: string[] = Array.isArray(raw.notes)
    ? (raw.notes as unknown[])
        .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
        .map((n) => n.trim())
    : [];
  return { changes, notes };
}

/* ------------------------------------------------------------------ */
/* Terapkan rencana (deterministik — TIDAK MUTASI draft asli)          */
/* ------------------------------------------------------------------ */

/**
 * Cocokkan nama change ke TEPAT SATU item draft: persis ternormalisasi
 * dulu, lalu substring unik (nama change terkandung di nama item atau
 * sebaliknya). Tidak cocok / ambigu → unapplied + alasan jujur.
 */
function findRevisionItemIndex(
  items: Array<{ name: string }>,
  changeItem: string,
): { ok: true; index: number } | { ok: false; reason: string } {
  const norm = normalizeRevisionName(changeItem);
  const norms = items.map((it) => normalizeRevisionName(it.name));
  const exact = norms.findIndex((n) => n === norm);
  if (exact >= 0) return { ok: true, index: exact };
  const subs = norms
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => n.includes(norm) || norm.includes(n));
  if (subs.length === 1) return { ok: true, index: subs[0].i };
  if (subs.length === 0) {
    return { ok: false, reason: `item "${changeItem}" tidak ada di draft ini` };
  }
  return { ok: false, reason: `item "${changeItem}" ambigu — cocok dengan ${subs.length} item di draft` };
}

export function applyDraftRevisionPlan(
  draft: DirectRabResult,
  plan: DraftRevisionPlan,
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
  const changedTotalIdx = new Set<number>();
  let priceChangedCount = 0;
  let qtyChangedCount = 0;
  let assumedTotal = 0;
  const filledDetails: FullAiCompletionSummary['filledDetails'] = [];

  for (const change of plan.changes) {
    // setGrade (Cacat A2): mutu beton berlaku ke item beton
    // struktural — target spesifik bila change.item menunjuk tepat
    // satu item struktural, selain itu semua item struktural.
    // Harga dari seri AHSP resmi (bukan asumsi AI).
    if (change.action === 'setGrade') {
      const target = change.newGrade ? parseConcreteGradeTarget(change.newGrade) : null;
      if (!target) {
        unapplied.push({ change, reason: `mutu beton "${change.newGrade ?? ''}" tidak terbaca sebagai K-xxx / f'c` });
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
      const specific = findRevisionItemIndex(items, change.item);
      let targets: number[] = [];
      if (specific.ok && isStructuralConcreteItem(items[specific.index].name)) {
        targets = [specific.index];
      } else if (specific.ok) {
        unapplied.push({
          change,
          reason: `item "${items[specific.index].name}" bukan item beton struktural bermutu — mutu beton tidak berlaku di sana`,
        });
        continue;
      } else {
        targets = items
          .map((it, i) => (isStructuralConcreteItem(it.name) ? i : -1))
          .filter((i) => i >= 0);
      }
      if (targets.length === 0) {
        unapplied.push({ change, reason: 'draft ini tidak memuat item beton struktural bermutu (K-xxx / f\'c)' });
        continue;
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
        changedTotalIdx.add(idx);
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
        continue;
      }
      applied.push({
        change,
        itemName: renamedNames.length === 1 ? renamedNames[0] : 'Beton struktural',
        detail: `Mutu beton menjadi ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) pada ${renamedNames.length} item struktural — ${anyOfficial && !anyAdjusted ? `harga seri AHSP resmi ${priced.ahspCode}` : 'harga disesuaikan selisih mutu AHSP resmi (basis harga asal dipertahankan)'}${target.downgraded ? ` (mutu diminta di atas seri AHSP tertinggi — memakai f'c ${fmtConcreteFc(target.pair.fc)} MPa)` : ''}`,
      });
      continue;
    }
    const found = findRevisionItemIndex(items, change.item);
    if (!found.ok) {
      unapplied.push({ change, reason: found.reason });
      continue;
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
      continue;
    }
    if (
      change.newUnitPrice != null &&
      !(Number.isFinite(change.newUnitPrice) && change.newUnitPrice > 0)
    ) {
      unapplied.push({
        change,
        reason: `harga baru "${change.newUnitPrice}" tidak valid (harus angka > 0)`,
      });
      continue;
    }
    if (change.newSpec != null && change.newSpec.trim() === '') {
      unapplied.push({ change, reason: 'spesifikasi baru kosong' });
      continue;
    }
    const wi = findWorkItem(it.wbsCode, origName);

    if (change.action === 'drop') {
      items.splice(found.index, 1);
      if (wi) workItems.splice(workItems.indexOf(wi), 1);
      applied.push({ change, itemName: origName, detail: 'Item dihapus dari draft' });
      continue;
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
        changedTotalIdx.add(found.index);
        parts.push(`Luas menjadi ${fmtQty(change.newAreaM2, false)} ${it.unit}`);
      } else {
        unapplied.push({
          change,
          reason: `draft langsung tidak punya paket template untuk diskalakan — sebut item "${origName}" beserta kuantitas barunya`,
        });
        continue;
      }
    }
    // setQty (atau efek kuantitas pada change gabungan).
    if (change.newQty != null) {
      it.volume = change.newQty;
      qtyChangedCount += 1;
      changedTotalIdx.add(found.index);
      parts.push(`Volume menjadi ${fmtQty(change.newQty, false)} ${it.unit}`);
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
      changedTotalIdx.add(found.index);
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
      continue;
    }
    // Kuantitas yang berubah tanpa harga baru tetap memakai volume
    // revisi di total (totalPrice dihitung ulang di bawah).
    applied.push({ change, itemName: origName, detail: parts.join('; ') });
  }

  // Hitung ulang per item totalPrice = volume × unitPrice — HANYA untuk
  // item yang volume/harganya berubah; baris tak tersentuh dibiarkan
  // byte-identik dengan totalPrice engine. Item tak berharga →
  // totalPrice 0 (konvensi formatter: tampil "—", tidak masuk total,
  // TIDAK PERNAH Rp0 karangan), total tetap PARSIAL.
  items.forEach((it, i) => {
    if (!changedTotalIdx.has(i)) return;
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
    warnings: plan.notes,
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
    for (const u of unapplied) lines.push(`• ${u.change.item}: ${u.reason}`);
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
      for (const u of unapplied) lines.push(`• ${u.change.item}: ${u.reason}`);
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
      for (const u of unapplied) lines.push(`• ${u.change.item}: ${u.reason}`);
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
    const params = Object.entries(part.evaluatedParams ?? {})
      .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    const partItems = items.filter((it) => it.__partScope === part.scope.label);
    const partTotal = partItems.reduce(
      (s, it) => s + (typeof it.amount === 'number' ? it.amount : 0),
      0,
    );
    return en
      ? `- Package "${part.scope.label}" (template: ${part.template.name}${params ? `; parameters: ${params}` : ''}) — ${partItems.length} items, subtotal ${formatRupiah(partTotal)}`
      : `- Paket "${part.scope.label}" (template: ${part.template.name}${params ? `; parameter: ${params}` : ''}) — ${partItems.length} item, subtotal ${formatRupiah(partTotal)}`;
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
      return `${i + 1}. "${it.description}" [${it.__partScope ?? ''}] — volume ${fmtQty(it.volume, en)} ${it.unit}, ${en ? 'unit price' : 'harga satuan'} ${price}, ${en ? 'amount' : 'jumlah'} ${amount}`;
    })
    .join('\n');
  const dataLines: string[] = [];
  if (en) {
    dataLines.push(
      `ACTIVE UNIVERSAL RAB DRAFT — "${draft.title}" (version ${draft.version})`,
      `Estimated total: ${formatRupiah(totals.estimatedTotal)}${totals.unpricedCount > 0 ? ` (PARTIAL — ${totals.unpricedCount} item(s) unpriced)` : ''}`,
      'PACKAGES (scopes) — a package area change is ONE scaleScope change:',
      ...partLines,
      'ITEMS — refer to items using the EXACT names below:',
      itemLines,
    );
  } else {
    dataLines.push(
      `DRAFT RAB UNIVERSAL AKTIF — "${draft.title}" (versi ${draft.version})`,
      `Total estimasi: ${formatRupiah(totals.estimatedTotal)}${totals.unpricedCount > 0 ? ` (PARSIAL — ${totals.unpricedCount} item belum berharga)` : ''}`,
      'PAKET (cakupan) — perubahan luas paket adalah SATU perubahan scaleScope:',
      ...partLines,
      'ITEM — pakai nama PERSIS seperti di bawah saat merujuk item:',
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
        '4. Output the plan as ONE ```json block with this schema (a single block, nothing else after it):',
        '{ "changes": [{ "item": "<item or package name EXACTLY as in the data>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <number — NEW total quantity; setQty only>, "newSpec": "<new specification; setSpec only>", "newName": "<full replacement item name when the material changes>", "newUnitPrice": <number, rupiah per unit; setPrice only>, "priceAssumption": <true when this price is an assumption, not from the data>, "newAreaM2": <number — new package area in m²; scaleScope only>, "newGrade": "<concrete grade like K-200; setGrade only>", "reason": "<one-sentence reason>" }], "notes": ["<what was asked but cannot be mapped, with the reason>"] }',
        '5. PACKAGE AREA changes (e.g. "make the pool 40m2") are ONE scaleScope change naming the package (item: the package label) with newAreaM2 — the template engine rescales every package item consistently. Do NOT emit per-item quantities for package items.',
        '6. Concrete grade changes ("use K-200 concrete") are ONE setGrade change (item: "beton", newGrade: "K-200") — the engine renames and reprices structural concrete from the official AHSP series.',
        '7. Material replacements (walls to batako/gypsum, cheaper 60x60 ceramic) are setSpec with newName = the full replacement item name. Add newUnitPrice only when that price exists in the data; otherwise mark priceAssumption: true and explain in notes — the engine first tries the official AHSP catalog for the new name.',
        '8. Items or packages not in the data must NOT be invented — write them in "notes" with the reason.',
        '9. Do NOT call any tool — all the data you need is already above; answer directly.',
      ].join('\n')
    : [
        '1. Putuskan perubahan hanya dari data di atas.',
        '2. Jangan menunda dengan janji apa pun: jawabanmu ADALAH rencana perubahannya — langsung keluarkan rencananya.',
        '3. Prosa pengantar SINGKAT (1–2 kalimat), TANPA total dan TANPA angka Rp — total baru dihitung mesin sesudah ini.',
        '4. Keluarkan rencana sebagai SATU blok ```json dengan skema berikut (satu blok saja, tanpa teks lain sesudahnya):',
        '{ "changes": [{ "item": "<nama item atau paket PERSIS seperti di data>", "action": "setQty" | "setSpec" | "setPrice" | "drop" | "scaleScope" | "setGrade", "newQty": <angka — kuantitas BARU total; hanya setQty>, "newSpec": "<spesifikasi baru; hanya setSpec>", "newName": "<nama item pengganti utuh bila material berganti>", "newUnitPrice": <angka rupiah per satuan; hanya setPrice>, "priceAssumption": <true bila harga ini asumsi, bukan dari data>, "newAreaM2": <angka — luas paket baru m²; hanya scaleScope>, "newGrade": "<mutu beton seperti K-200; hanya setGrade>", "reason": "<alasan satu kalimat>" }], "notes": ["<yang diminta tapi tidak bisa dipetakan + alasannya>"] }',
        '5. Perubahan LUAS PAKET (mis. "kolam renang jadi 40m2") adalah SATU perubahan scaleScope yang menyebut paketnya (item: label paket) dengan newAreaM2 — mesin template menskalakan semua item paket secara konsisten. JANGAN keluarkan kuantitas per item untuk item paket.',
        '6. Perubahan mutu beton ("beton ganti K-200") adalah SATU perubahan setGrade (item: "beton", newGrade: "K-200") — mesin mengganti nama + menghargai ulang beton struktural dari seri AHSP resmi.',
        '7. Penggantian material (dinding menjadi batako/gypsum, keramik 60x60 yang murah) adalah setSpec dengan newName = nama item pengganti utuh. Tambahkan newUnitPrice hanya bila harga itu ada di data; selain itu tandai priceAssumption: true dan jelaskan di notes — mesin lebih dulu mencoba katalog AHSP resmi untuk nama baru itu.',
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

/** Cari part untuk scaleScope: label persis → substring label →
 *  kata kunci cakupan yang muncul di teks change. */
function findScalePart(
  draft: UniversalDraft,
  changeItem: string,
): { ok: true; part: DraftPart } | { ok: false; reason: string } {
  const norm = normalizeRevisionName(changeItem);
  const exact = draft.parts.find((p) => normalizeRevisionName(p.scope.label) === norm);
  if (exact) return { ok: true, part: exact };
  const subs = draft.parts.filter((p) => {
    const label = normalizeRevisionName(p.scope.label);
    const tpl = normalizeRevisionName(p.template.name);
    return label.includes(norm) || norm.includes(label) || tpl.includes(norm);
  });
  if (subs.length === 1) return { ok: true, part: subs[0] };
  const byKeyword = draft.parts.filter((p) =>
    p.scope.keywords.some((kw) => norm.includes(normalizeRevisionName(kw))),
  );
  if (byKeyword.length === 1) return { ok: true, part: byKeyword[0] };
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

/** Harga AHSP resmi untuk nama item pengganti (ganti material):
 *  cari katalog → resolver FULL + satuan cocok. null bila tidak
 *  teresolusi (harga tidak dikarang). */
function resolveReplacementAhspPrice(
  description: string,
  unit: string,
): { hspPrice: number; ahspCode: string; materialPrice: number; laborPrice: number; equipmentPrice: number } | null {
  const hits = officialAhspRepository.searchOfficialAhsp(description, { limit: 5, unit });
  const unitNorm = (u: string) => u.toLowerCase().replace('²', '2').replace('³', '3').trim();
  for (const hit of hits) {
    if (unitNorm(hit.item.unit ?? '') !== unitNorm(unit)) continue;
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

  // 1) scaleScope — penskalaan paket oleh engine template.
  for (const change of plan.changes.filter((c) => c.action === 'scaleScope')) {
    if (change.newAreaM2 == null || !(change.newAreaM2 > 0)) {
      unapplied.push({ change, reason: 'luas paket baru tidak valid (harus angka > 0)' });
      continue;
    }
    const found = findScalePart(candidate, change.item);
    if (!found.ok) {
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
      const prev = before.get(it.sourceComponentId ?? it.description);
      if (prev && Math.abs(prev.volume - it.volume) > 1e-9) {
        scaledLines.push(`${it.description} ${fmtQty(prev.volume, false)}→${fmtQty(it.volume, false)} ${it.unit}`);
      }
    }
    const detail =
      `Paket "${part.scope.label}" diskalakan ke ${fmtQty(change.newAreaM2, false)} m²` +
      (scaledLines.length > 0
        ? `: ${scaledLines.slice(0, 6).join('; ')}${scaledLines.length > 6 ? `; dan ${scaledLines.length - 6} item lain` : ''}`
        : ' (volume item tidak berubah — parameter template tidak bergantung luas)') +
      (regen.notes.length > 0 ? `. ${regen.notes.join('. ')}` : '');
    applied.push({ change, itemName: part.scope.label, detail });
    changesSummary.push(detail);
  }

  // 2) setGrade — mutu beton struktural dari seri AHSP resmi.
  for (const change of plan.changes.filter((c) => c.action === 'setGrade')) {
    const target = change.newGrade ? parseConcreteGradeTarget(change.newGrade) : null;
    if (!target) {
      unapplied.push({ change, reason: `mutu beton "${change.newGrade ?? ''}" tidak terbaca sebagai K-xxx / f'c` });
      continue;
    }
    // Target spesifik bila change.item menunjuk tepat satu item.
    const flat = candidate.parts.flatMap((part) =>
      part.generation.items.map((it) => ({ part, it })),
    );
    const specific = findRevisionItemIndex(
      flat.map((f) => ({ name: f.it.description })),
      change.item,
    );
    if (specific.ok) {
      const { part, it } = flat[specific.index];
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
      `Mutu beton menjadi ${target.pair.kLabel} (f'c ${fmtConcreteFc(target.pair.fc)} MPa) pada ${changedGrade.length} item struktural` +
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
  for (const change of plan.changes.filter(
    (c) => c.action !== 'scaleScope' && c.action !== 'setGrade',
  )) {
    const flat = candidate.parts.flatMap((part) =>
      part.generation.items
        .filter((it) => !part.removedKeys.includes(itemKey(it)))
        .map((it) => ({ part, it })),
    );
    const found = findRevisionItemIndex(
      flat.map((f) => ({ name: f.it.description })),
      change.item,
    );
    if (!found.ok) {
      unapplied.push({ change, reason: found.reason });
      continue;
    }
    const { part, it } = flat[found.index];
    const origName = it.description;
    if (
      change.newQty != null &&
      !(Number.isFinite(change.newQty) && change.newQty > 0)
    ) {
      unapplied.push({ change, reason: `kuantitas baru "${change.newQty}" tidak valid (harus angka > 0)` });
      continue;
    }
    if (
      change.newUnitPrice != null &&
      !(Number.isFinite(change.newUnitPrice) && change.newUnitPrice > 0)
    ) {
      unapplied.push({ change, reason: `harga baru "${change.newUnitPrice}" tidak valid (harus angka > 0)` });
      continue;
    }

    if (change.action === 'drop') {
      part.removedKeys = [...part.removedKeys, itemKey(it)];
      const detail = `Item "${origName}" dihapus dari draft`;
      applied.push({ change, itemName: origName, detail });
      changesSummary.push(detail);
      continue;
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
      parts.push(`Item diganti menjadi ${change.newName}${change.newSpec ? ` (${change.newSpec})` : ''}`);
    } else if (change.newSpec != null) {
      it.description = `${origName} (revisi: ${change.newSpec})`;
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
      continue;
    }
    const detail = parts.join('; ');
    applied.push({ change, itemName: origName, detail });
    changesSummary.push(`${origName} — ${detail}`);
  }

  if (applied.length > 0) {
    candidate.changes = changesSummary;
    snapshotVersion(candidate, changesSummary.join('; '));
  }
  return { candidate, applied, unapplied, changesSummary };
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
      for (const u of unapplied) lines.push(`• ${u.change.item}: ${u.reason}`);
    } else {
      lines.push('The change plan I put together does not contain any change that maps onto a package or item in this draft.');
    }
    lines.push('To continue, tell me one thing: which package or item you mean and its exact replacement (for example, "make the pool 40m2" or "use K-200 concrete").');
  } else {
    lines.push(`Saya belum bisa menerapkan revisi "${short}" pada draft RAB "${draft.title}" di percakapan ini.`);
    if (unapplied.length > 0) {
      for (const u of unapplied) lines.push(`• ${u.change.item}: ${u.reason}`);
    } else {
      lines.push('Rencana perubahan yang saya susun tidak memuat perubahan yang bisa dipetakan ke paket atau item draft ini.');
    }
    lines.push('Untuk melanjutkan, sebutkan satu hal ini: paket atau item mana yang dimaksud dan pengganti pastinya (mis. "kolam renang jadi 40m2" atau "beton ganti K-200").');
  }
  return lines.join('\n');
}
