/**
 * DED-to-RAB — Validasi-SEBELUM-Sisip finalisasi (§9 + §11 directive
 * DED-RAB AI Dual Mode, W4 2026-11-13).
 *
 * Modul MURNI: memvalidasi SATU batch finalisasi secara utuh SEBELUM
 * ada tulis apa pun (sebelum proyek dibuat, sebelum `bulkAddRabItems`).
 *
 * Kontrak penggabungan (diperbarui perbaikan finalisasi diam
 * 2026-12-02 — bukti live Preview apd46dhl2: 1 item valid berharga +
 * 43 terblokir + 3 tanpa harga, klik Finalisasi tidak menghasilkan
 * penggabungan/pesan apa pun yang terlihat pengguna):
 * - Item VALID BERHARGA yang berhasil dipetakan (`mapped`) DIGABUNG
 *   ke spreadsheet proyek aktif — mayoritas item terblokir tidak
 *   boleh menahan item valid ikut masuk.
 * - Item terblokir / tanpa harga / gagal dipetakan TIDAK pernah
 *   masuk sebagai Rp0; mereka DITAHAN dan WAJIB dilaporkan jujur
 *   (rincian `held*` + alasan per item `failures`) — penggabungan
 *   parsial tidak pernah menyamar sebagai sukses penuh.
 * - Penggabungan hanya DITOLAK bila tidak ada satu pun baris yang
 *   bisa digabung (`canMerge: false`) — dan penolakan itu wajib
 *   berakhir dengan pesan jujur yang menyebut alasannya, bukan diam.
 * - `ok` mempertahankan makna ketat W4 (semua item savable
 *   terpetakan) sebagai sinyal integritas batch; ia tidak lagi
 *   menjadi gerbang all-or-nothing yang membatalkan item valid
 *   karena satu kegagalan pemetaan. Keputusan gabung/tolak yang
 *   dipakai handler adalah `decideDedFinalizeMerge` di bawah.
 *
 * Latar W4: handler lama memakai `flatMap` yang MEMBUANG diam-diam
 * item yang mapper-nya mengembalikan null, lalu menyisip sisanya
 * dengan pesan sukses — finalisasi "berhasil" yang kehilangan item
 * tanpa jejak. Perbaikan 2026-12-02 mempertahankan larangan buang
 * diam-diam itu lewat pelaporan tertahan yang eksplisit, tanpa
 * mengorbankan item validnya.
 *
 * Handler (`view.tsx` `handleFinalize` / `handleFullAiFinalize`)
 * memanggil validator ini DULU, lalu `decideDedFinalizeMerge`:
 * MERGE → buat proyek (bila perlu) + `bulkAddRabItems` dengan
 * `validation.mapped` + pesan parsial/penuh yang jujur; REFUSE →
 * pesan penolakan beralasan tanpa setState apa pun (hasil analisis +
 * draft dipertahankan, proyek aktif tidak berubah).
 *
 * BUKAN perutean ke alur draft→review→approval Chat AI (C6 — di luar
 * cakupan aman, dicatat PARTIAL + backlog di LAPORAN-W4).
 */

import type { DedAiItem, DedEstimationPolicy } from './types';
import type { FullAiItem } from '../ded-full-ai/types';
import {
  mapDedAiItemToRabInput,
  mapFullAiItemToRabInput,
  type DedFinalizeRabInput,
} from './finalizeMapping';
import { validateDedAiItem, validateFullAiItem } from './dedRabValidationGate';
import { AHSP_DATABASE_VERSION } from '../../data/nationalCostDatabase/types';

/** Satu item savable dengan kegagalan gate BLOCKING (advisory — Phase B). */
export interface DedGateBlockingItem {
  itemId: string;
  itemName: string;
  /** Alasan per gate, format "Gate N (nama): alasan". */
  failures: string[];
}

/** Satu item savable yang gagal dipetakan ke baris RAB. */
export interface DedFinalizeFailure {
  itemId: string;
  itemName: string;
  reason: string;
}

/** Hasil validasi satu batch finalisasi. */
export interface DedFinalizeValidation<TItem> {
  /** Item yang lolos saring savable handler (siap finalisasi). */
  savable: TItem[];
  /** Jumlah item yang ditahan saringan (tidak savable). */
  blockedCount: number;
  /**
   * Rincian item tertahan (perbaikan finalisasi diam 2026-12-02):
   * pesan finalisasi WAJIB menyebut rincian ini — "46 item ditahan"
   * tanpa rincian tidak cukup jujur untuk ditindaklanjuti pengguna.
   * heldBlockedCount + heldNoPriceCount = blockedCount (item tidak
   * savable); kegagalan pemetaan item savable dihitung terpisah di
   * heldMappingFailedCount (= failures.length).
   */
  /** Tertahan karena kuantitas tidak valid/belum terhitung/status belum siap. */
  heldBlockedCount: number;
  /** Tertahan karena harga tidak tersedia/tidak valid (tidak pernah Rp0). */
  heldNoPriceCount: number;
  /** Item savable yang gagal dipetakan ke baris RAB (= failures.length). */
  heldMappingFailedCount: number;
  /** Item savable yang kuantitasnya asumsi/inferensi (hanya jalur standar; Full AI: 0). */
  needsReviewCount: number;
  /** Baris RAB hasil pemetaan item savable — digabung handler bila `canMerge`. */
  mapped: DedFinalizeRabInput[];
  /** Item savable yang gagal dipetakan (alasan spesifik per item). */
  failures: DedFinalizeFailure[];
  /**
   * true ⟺ ada ≥1 baris RAB valid yang bisa digabung (`mapped`
   * tidak kosong). Inilah gerbang penggabungan handler sejak
   * 2026-12-02: item valid digabung walau item lain tertahan
   * (parsial dilaporkan parsial); false ⟹ handler WAJIB menolak
   * dengan pesan beralasan dan tidak menyisip apa pun.
   */
  canMerge: boolean;
  /** true ⟺ penggabungan akan parsial (ada item tertahan/gagal petakan). */
  partial: boolean;
  /**
   * ADVISORY (Phase B, DED RAB Validation Gate): item savable dengan
   * kegagalan gate BLOCKING, beserta alasannya. ANOTASI MURNI — tidak
   * mengubah `ok`, `savable`, `mapped`, atau perilaku finalisasi apa
   * pun. Finalize tetap berjalan seperti sebelumnya; laporan hanya
   * memberi tahu item mana yang membawa temuan blocking.
   */
  gateBlockingItemCount: number;
  gateBlockingItems: DedGateBlockingItem[];
  /**
   * Makna ketat W4 (dipertahankan): true ⟺ ada ≥1 item savable DAN
   * semua item savable terpetakan ke baris RAB yang valid. Sejak
   * 2026-12-02 `ok` adalah sinyal integritas batch, BUKAN gerbang
   * all-or-nothing — gerbang penggabungan adalah `canMerge` lewat
   * `decideDedFinalizeMerge` (item valid tetap digabung, sisanya
   * dilaporkan tertahan).
   */
  ok: boolean;
}

/** Keputusan penggabungan satu batch finalisasi (murni, teruji). */
export interface DedFinalizeMergeDecision {
  /** MERGE: gabung `mapped`; REFUSE: tolak dengan pesan beralasan. */
  action: 'MERGE' | 'REFUSE';
  /** Jumlah baris yang akan digabung (0 bila REFUSE). */
  mergeCount: number;
  /** Penggabungan parsial (ada item tertahan) — wajib diungkap. */
  partial: boolean;
  /** Rincian tertahan untuk pesan jujur handler. */
  heldBlockedCount: number;
  heldNoPriceCount: number;
  heldMappingFailedCount: number;
  /** Total item tertahan (blocked + tanpa harga + gagal petakan). */
  heldTotalCount: number;
  /**
   * Alasan penolakan bila REFUSE: NO_SAVABLE = tidak ada item valid
   * berharga sama sekali; ALL_MAPPING_FAILED = ada item savable
   * tetapi semuanya gagal dipetakan (alasan per item di `failures`).
   */
  refuseReason?: 'NO_SAVABLE' | 'ALL_MAPPING_FAILED';
}

/**
 * Keputusan gabung/tolak finalisasi — SATU-SATUNYA tempat keputusan
 * ini hidup (kedua handler view.tsx memanggilnya). Kontraknya:
 * setiap batch berakhir MERGE (≥1 baris valid digabung, parsial
 * diungkap) ATAU REFUSE beralasan — tidak ada jalur diam dan tidak
 * ada item valid yang ikut tertahan oleh item lain yang rusak.
 */
export function decideDedFinalizeMerge<TItem>(
  validation: DedFinalizeValidation<TItem>,
): DedFinalizeMergeDecision {
  const heldTotalCount =
    validation.heldBlockedCount +
    validation.heldNoPriceCount +
    validation.heldMappingFailedCount;
  if (validation.mapped.length > 0) {
    return {
      action: 'MERGE',
      mergeCount: validation.mapped.length,
      partial: heldTotalCount > 0,
      heldBlockedCount: validation.heldBlockedCount,
      heldNoPriceCount: validation.heldNoPriceCount,
      heldMappingFailedCount: validation.heldMappingFailedCount,
      heldTotalCount,
    };
  }
  return {
    action: 'REFUSE',
    mergeCount: 0,
    partial: false,
    heldBlockedCount: validation.heldBlockedCount,
    heldNoPriceCount: validation.heldNoPriceCount,
    heldMappingFailedCount: validation.heldMappingFailedCount,
    heldTotalCount,
    refuseReason: validation.savable.length === 0 ? 'NO_SAVABLE' : 'ALL_MAPPING_FAILED',
  };
}

/** Cek pertahanan kedua atas baris RAB hasil pemetaan (volume/harga sah). */
function mappedRowDefect(row: DedFinalizeRabInput): string | null {
  if (!Number.isFinite(row.volume) || row.volume <= 0) {
    return `volume hasil pemetaan tidak valid (${row.volume})`;
  }
  if (!Number.isFinite(row.unitPrice) || row.unitPrice <= 0) {
    return `harga satuan hasil pemetaan tidak valid (${row.unitPrice})`;
  }
  return null;
}

/**
 * Klasifikasi item TIDAK savable jalur standar untuk rincian pesan
 * tertahan. Urutan = penyebab pertama yang menghalangi:
 * kuantitas hilang/tidak valid/ditolak kalkulator (REJECTED) →
 * terblokir; harga hilang/tidak valid → tanpa harga; selain itu
 * (stage belum CALCULATED/subtotal belum terhitung) → terblokir.
 */
function classifyHeldDedItem(it: DedAiItem): 'blocked' | 'noPrice' {
  if (
    it.quantity == null ||
    !Number.isFinite(it.quantity) ||
    it.quantity <= 0 ||
    it.stage === 'REJECTED'
  ) {
    return 'blocked';
  }
  if (it.unitPrice == null || !Number.isFinite(it.unitPrice) || it.unitPrice <= 0) {
    return 'noPrice';
  }
  // Kuantitas + harga ada tetapi subtotal tidak terhitung (stage
  // PARSE: harga di luar kewajaran isSaneEstimate) — harga tidak
  // dapat dipakai, jadi alasannya "tanpa harga yang valid".
  if (it.subtotal == null) return 'noPrice';
  return 'blocked';
}

/** Klasifikasi item TIDAK savable jalur Full AI (cermin standar). */
function classifyHeldFullAiItem(it: FullAiItem): 'blocked' | 'noPrice' {
  const q = it.quantity.value;
  if (q == null || !Number.isFinite(q) || q <= 0) return 'blocked';
  const p = it.price.unitPrice;
  if (p == null || !Number.isFinite(p) || p <= 0) return 'noPrice';
  // Kuantitas + harga ada tetapi status belum READY (perlu
  // konfirmasi / belum teresolusi) atau subtotal belum terhitung.
  return 'blocked';
}

/**
 * Sisa 4a (2026-12-03, cacat live Push #20): proyek tujuan navigasi
 * "Buka Spreadsheet RAB" sesudah finalisasi. Bukti live: finalisasi
 * menyimpan ke proyek "Gambar_Kerja", tetapi tombol membuka
 * spreadsheet proyek Villa yang sedang aktif — navigasi lama hanya
 * berpindah menu dan mengandalkan proyek aktif ambient saat klik.
 * Resolusi murni ini menetapkan urutan kebenaran: id eksplisit dari
 * hasil finalisasi (yang diterima result view) → target finalisasi
 * terakhir handler induk (ref, tahan closure timer) → target sesi
 * (tertulis balik saat finalisasi, tahan remount) → null (belum ada
 * finalisasi: navigasi menu biasa, perilaku lama). Proyek aktif
 * ambient TIDAK PERNAH menjadi sumber bila finalisasi sudah
 * menetapkan tujuannya.
 */
export interface FinalizeSpreadsheetTargetInput {
  /** Id proyek dari hasil onFinalize (result view meneruskannya). */
  explicitProjectId?: string | null;
  /** Id proyek finalisasi terakhir handler induk (ref). */
  finalizeTargetProjectId?: string | null;
  /** session.targetProjectId (ditulis balik finalisasi ke sesi/run store). */
  sessionTargetProjectId?: string | null;
}

export function resolveFinalizeSpreadsheetTarget(
  input: FinalizeSpreadsheetTargetInput,
): string | null {
  for (const id of [input.explicitProjectId, input.finalizeTargetProjectId, input.sessionTargetProjectId]) {
    if (typeof id === 'string' && id !== '') return id;
  }
  return null;
}

/** Daftar kegagalan untuk pesan error (maks 5 + "dan N item lainnya"). */
export function formatFinalizeFailures(failures: DedFinalizeFailure[], max = 5): string {
  const shown = failures.slice(0, max).map((f) => `• "${f.itemName}": ${f.reason}`);
  if (failures.length > max) {
    shown.push(`• …dan ${failures.length - max} item lainnya`);
  }
  return shown.join('\n');
}

/**
 * Validasi batch finalisasi jalur STANDAR. Saringan savable = persis
 * filter handler lama (stage CALCULATED + subtotal + unitPrice terisi)
 * — tidak diperketat, tidak dilonggarkan.
 */
export function validateDedFinalizeBatch(
  items: DedAiItem[],
  policy: DedEstimationPolicy,
): DedFinalizeValidation<DedAiItem> {
  const savable = items.filter(
    (it) => it.stage === 'CALCULATED' && it.subtotal != null && it.unitPrice != null,
  );
  const needsReviewCount = savable.filter(
    (it) => it.quantitySource === 'AI_INFERENCE' || it.quantitySource === 'ASSUMPTION',
  ).length;
  // ADVISORY (Phase B): gate counts over savable items only. The gate is
  // read-only — it never changes savable/mapped/ok.
  const gateBlockingItems: DedGateBlockingItem[] = [];
  for (const it of savable) {
    const gate = validateDedAiItem(it, policy, { targetAhspVersion: AHSP_DATABASE_VERSION });
    if (gate.blockingFailures.length > 0) {
      gateBlockingItems.push({
        itemId: it.id,
        itemName: it.name,
        failures: gate.blockingFailures.map((g) => `Gate ${g.gate} (${g.name}): ${g.reason}`),
      });
    }
  }
  const mapped: DedFinalizeRabInput[] = [];
  const failures: DedFinalizeFailure[] = [];
  for (const it of savable) {
    const row = mapDedAiItemToRabInput(it, policy);
    if (!row) {
      let reason: string;
      if (it.unitPrice == null) reason = 'tanpa harga satuan (unitPrice kosong)';
      else if (it.quantity == null) reason = 'tanpa kuantitas';
      // Fast Track (W-AUTH2, w4 3.3): penjaga W1 mapper juga menolak
      // kuantitas tidak valid (non-finite / <= 0) — alasan itu TADINYA
      // tertutup cabang sumber-harga di bawah (mapper null untuk
      // kuantitas -5 dilaporkan sebagai "sumber harga AI_ESTIMATE
      // tidak dapat dipetakan"). Permukaan di sini agar alasan
      // menyebut cacat yang sebenarnya.
      else if (!Number.isFinite(it.quantity) || it.quantity <= 0) reason = `volume tidak valid (${it.quantity})`;
      // Fast Track (koordinator, residu w4 3.3): penjaga W1 mapper juga
      // menolak harga satuan tidak valid (non-finite / <= 0) — cermin
      // cabang volume di atas, agar alasannya menyebut cacat sebenarnya.
      else if (!Number.isFinite(it.unitPrice) || it.unitPrice <= 0) reason = `harga satuan tidak valid (${it.unitPrice})`;
      else if (it.priceSource === 'UNRESOLVED') {
        reason = 'sumber harga UNRESOLVED — tidak boleh menjadi baris RAB berharga';
      } else {
        reason = `sumber harga "${it.priceSource}" tidak dapat dipetakan ke baris RAB`;
      }
      failures.push({ itemId: it.id, itemName: it.name, reason });
      continue;
    }
    const defect = mappedRowDefect(row);
    if (defect) {
      failures.push({ itemId: it.id, itemName: it.name, reason: defect });
      continue;
    }
    mapped.push(row);
  }
  const savableIds = new Set(savable.map((it) => it.id));
  let heldBlockedCount = 0;
  let heldNoPriceCount = 0;
  for (const it of items) {
    if (savableIds.has(it.id)) continue;
    if (classifyHeldDedItem(it) === 'blocked') heldBlockedCount += 1;
    else heldNoPriceCount += 1;
  }
  return {
    savable,
    blockedCount: items.length - savable.length,
    heldBlockedCount,
    heldNoPriceCount,
    heldMappingFailedCount: failures.length,
    needsReviewCount,
    mapped,
    failures,
    canMerge: mapped.length > 0,
    partial: mapped.length > 0 && (heldBlockedCount + heldNoPriceCount + failures.length > 0),
    gateBlockingItemCount: gateBlockingItems.length,
    gateBlockingItems,
    ok: savable.length > 0 && failures.length === 0,
  };
}

/**
 * Validasi batch finalisasi jalur FULL AI. Saringan savable = persis
 * filter handler lama (status READY + subtotal > 0 + unitPrice terisi).
 * Mapper Full AI tidak pernah mengembalikan null untuk item savable
 * (cabang fallback-nya selalu menghasilkan baris berlabel) — gate ini
 * tetap dipasang agar perubahan mapper di masa depan tidak bisa
 * membuang item diam-diam.
 */
export function validateFullAiFinalizeBatch(
  items: FullAiItem[],
  policy: DedEstimationPolicy,
): DedFinalizeValidation<FullAiItem> {
  const savable = items.filter(
    (it) => it.status === 'READY' && it.subtotal != null && it.subtotal > 0 && it.price.unitPrice != null,
  );
  // ADVISORY (Phase B): gate counts over savable items only — read-only,
  // never changes savable/mapped/ok.
  const gateBlockingItems: DedGateBlockingItem[] = [];
  for (const it of savable) {
    const gate = validateFullAiItem(it, policy, { targetAhspVersion: AHSP_DATABASE_VERSION });
    if (gate.blockingFailures.length > 0) {
      gateBlockingItems.push({
        itemId: it.id,
        itemName: it.name,
        failures: gate.blockingFailures.map((g) => `Gate ${g.gate} (${g.name}): ${g.reason}`),
      });
    }
  }
  const mapped: DedFinalizeRabInput[] = [];
  const failures: DedFinalizeFailure[] = [];
  for (const it of savable) {
    const row = mapFullAiItemToRabInput(it, policy);
    if (!row) {
      let reason: string;
      if (it.price.unitPrice == null) reason = 'tanpa harga satuan (unitPrice kosong)';
      else if (it.quantity.value == null) reason = 'tanpa kuantitas';
      // Fast Track (W-AUTH2, w4 3.3 — cermin jalur standar): mapper
      // Full AI juga menolak kuantitas non-finite / <= 0; tanpa
      // cabang ini alasannya tertutup cabang sumber-harga di bawah.
      else if (!Number.isFinite(it.quantity.value) || it.quantity.value <= 0) reason = `volume tidak valid (${it.quantity.value})`;
      // Fast Track (koordinator, residu w4 3.3 — cermin jalur standar).
      else if (!Number.isFinite(it.price.unitPrice) || it.price.unitPrice <= 0) reason = `harga satuan tidak valid (${it.price.unitPrice})`;
      else reason = `sumber harga "${it.price.source}" tidak dapat dipetakan ke baris RAB`;
      failures.push({ itemId: it.id, itemName: it.name, reason });
      continue;
    }
    const defect = mappedRowDefect(row);
    if (defect) {
      failures.push({ itemId: it.id, itemName: it.name, reason: defect });
      continue;
    }
    mapped.push(row);
  }
  const savableIds = new Set(savable.map((it) => it.id));
  let heldBlockedCount = 0;
  let heldNoPriceCount = 0;
  for (const it of items) {
    if (savableIds.has(it.id)) continue;
    if (classifyHeldFullAiItem(it) === 'blocked') heldBlockedCount += 1;
    else heldNoPriceCount += 1;
  }
  return {
    savable,
    blockedCount: items.length - savable.length,
    heldBlockedCount,
    heldNoPriceCount,
    heldMappingFailedCount: failures.length,
    needsReviewCount: 0,
    mapped,
    failures,
    canMerge: mapped.length > 0,
    partial: mapped.length > 0 && (heldBlockedCount + heldNoPriceCount + failures.length > 0),
    gateBlockingItemCount: gateBlockingItems.length,
    gateBlockingItems,
    ok: savable.length > 0 && failures.length === 0,
  };
}
