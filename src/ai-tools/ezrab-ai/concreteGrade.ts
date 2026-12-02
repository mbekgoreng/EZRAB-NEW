/**
 * concreteGrade — MUTU BETON STRUKTUR: parse, pemetaan AHSP kanonis,
 * dan penerapan konsisten ke item beton struktural (Cacat A3,
 * 2026-12-02).
 *
 * Masalah live: pengguna menyebut "beton K-250" saat membuat draft
 * villa, tetapi spek itu hilang diam-diam — teks bebas hanya masuk
 * `technicalSpecs` intake dan tidak pernah menjadi spek terstruktur
 * (deriveStructuredSpecs hanya membaca kuesioner/jawaban), dan rantai
 * spek tidak punya binding mutu beton (specChain: varian mutu di luar
 * v1). Hasilnya item template tampil campur mutu (K-250 pada
 * footplate/tangga bawaan template, K-225 sloof/kolom/balok, f'c 21
 * pelat) seolah spek pengguna teraplikasi sebagian.
 *
 * Mekanisme perbaikan (deterministik, satu sumber):
 * - Mutu eksplisit pengguna (K-xxx / f'c NN) dipetakan ke seri AHSP
 *   kanonis beton 2.2.1.4.x (f'c 7,5/10/15/17/20/21 MPa) — seri yang
 *   sama yang dipakai komponen template (K-225 → 2.2.1.4.5 f'c 20,
 *   K-250 → 2.2.1.4.6 f'c 21). Pasangan kanonis K↔f'c mengikuti
 *   konvensi template itu; mutu di atas seri tertinggi (mis. K-300)
 *   DITURUNKAN ke f'c 21 dengan catatan terbuka (preseden priceNote
 *   template), tidak pernah diam-diam.
 * - Penerapan = ganti token mutu pada deskripsi item beton
 *   STRUKTURAL berlabel mutu + harga ulang dari resolver AHSP resmi
 *   (DHSP, komposisi FULL saja). Item beton tanpa label mutu
 *   (mis. beton kedap air aditif) dan beton mutu rendah/lantai kerja
 *   TIDAK diubah — dilaporkan terbuka sebagai tidak diubah.
 * - Resolver gagal/tidak FULL → item TIDAK diganti namanya dan
 *   dilaporkan sebagai belum teraplikasi beserta alasannya. Harga
 *   tidak pernah dikarang dan tidak pernah Rp0.
 */

import { officialAhspRepository } from '../../data/nationalCostDatabase/officialAhspRepository';
import { priceResolver2026 } from '../../data/priceDatabase2026/resolver';
import type { UniversalDraft } from './universalRab';

import {
  parseConcreteGradeTarget,
  concreteGradeCountBreakdown,
  formatConcreteGradeCountBreakdown,
  isStructuralConcreteItem,
  isUnlabelledConcreteItem,
  renameConcreteGrade,
  fmtConcreteFc,
  type ConcreteGradeTarget,
} from './concreteGradeParse';

export {
  CONCRETE_GRADE_SERIES,
  parseConcreteGradeTarget,
  concreteGradeTokens,
  countItemsAtConcreteGrade,
  concreteGradeCountBreakdown,
  formatConcreteGradeCount,
  formatConcreteGradeCountBreakdown,
  isStructuralConcreteItem,
  isUnlabelledConcreteItem,
  renameConcreteGrade,
  fmtConcreteFc,
  type ConcreteGradeCountBreakdown,
  type ConcreteGradePair,
  type ConcreteGradeTarget,
} from './concreteGradeParse';

/* ------------------------------------------------------------------ */
/* Harga AHSP kanonis untuk mutu target                                */
/* ------------------------------------------------------------------ */

export interface ConcreteGradePrice {
  unitPrice: number;
  splits: { material: number; labor: number; equipment: number };
  ahspCode: string;
  explanation: string;
  sourceName: string;
}

/** Alokasi rincian proporsional terhadap HSP (kontrak W1 rabTemplateService). */
function allocateSplits(
  splits: { material: number; labor: number; equipment: number },
  unitPrice: number,
): { material: number; labor: number; equipment: number } {
  const directSum = splits.material + splits.labor + splits.equipment;
  if (!(directSum > 0)) {
    const material = Math.round(unitPrice * 0.7);
    const labor = Math.round(unitPrice * 0.25);
    return { material, labor, equipment: Math.round(unitPrice) - material - labor };
  }
  const scale = unitPrice / directSum;
  const raw = {
    material: splits.material * scale,
    labor: splits.labor * scale,
    equipment: splits.equipment * scale,
  };
  const floored = {
    material: Math.floor(raw.material),
    labor: Math.floor(raw.labor),
    equipment: Math.floor(raw.equipment),
  };
  let remainder = Math.round(unitPrice) - (floored.material + floored.labor + floored.equipment);
  const order = (Object.keys(raw) as Array<keyof typeof raw>).sort(
    (a, b) => raw[b] - floored[b] - (raw[a] - floored[a]),
  );
  for (const k of order) {
    if (remainder <= 0) break;
    floored[k] += 1;
    remainder -= 1;
  }
  return floored;
}

/**
 * Harga resmi AHSP untuk mutu target (DHSP, komposisi FULL saja —
 * gerbang yang sama dengan resolveTemplateComponentPrice). Null bila
 * katalog/resolver tidak menghasilkan harga penuh yang sah.
 */
export function resolveConcreteGradePrice(target: ConcreteGradeTarget): ConcreteGradePrice | null {
  try {
    const canonical = officialAhspRepository.getOfficialAhsp(target.pair.ahspCode);
    if (!canonical) return null;
    const composition = priceResolver2026.resolveAhspUnitPrice(canonical);
    if (composition.pricingStatus !== 'FULL' || composition.hspPrice == null || composition.hspPrice <= 0) {
      return null;
    }
    return {
      unitPrice: composition.hspPrice,
      splits: allocateSplits(
        {
          material: composition.material.subtotalPerUnit,
          labor: composition.labor.subtotalPerUnit,
          equipment: composition.equipment.subtotalPerUnit,
        },
        composition.hspPrice,
      ),
      ahspCode: target.pair.ahspCode,
      explanation:
        `Kode ${target.pair.ahspCode} terverifikasi di katalog AHSP 2026 kanonis; komposisi resolver FULL ` +
        `(${composition.resolvedComponents}/${composition.totalComponents} komponen). Harga DHSP termasuk overhead & profit ` +
        `(SE DJBK No. 47/SE/Dk/2026). Rincian bahan/upah/alat dialokasikan proporsional terhadap HSP DHSP ` +
        `(rasio komponen master dipertahankan).`,
      sourceName: composition.provenanceSource || 'SE DJBK No. 47/SE/Dk/2026',
    };
  } catch {
    return null;
  }
}

export interface GradeAdjustedPrice {
  unitPrice: number;
  /** true = harga seri AHSP resmi utuh; false = harga asal disesuaikan
   *  selisih mutu resmi (basis harga asal dipertahankan). */
  official: boolean;
  ahspCode: string;
  splits: { material: number; labor: number; equipment: number } | null;
  explanation: string;
  sourceName: string;
}

/**
 * Harga item sesudah ganti mutu — DUA basis yang jujur:
 * 1. Item yang harganya ADALAH harga seri AHSP mutu saat ini
 *    (mis. template universal: sloof K-225 @1.325.155) → harga seri
 *    mutu target utuh (resmi).
 * 2. Item komposit/benchmark (mis. "Beton Sloof Bertulang K-225"
 *    @4.000.000 — beton+besi+bekisting menyatu, seri A.4.1.1.x) →
 *    harga asal + SELISIH HSP resmi (target − saat ini). Mengganti
 *    harga komposit dengan HSP beton polos akan menghapus nilai
 *    besi+bekisting diam-diam; selisih mutu adalah satu-satunya
 *    komponen yang berubah karena mutu. Status harga asal
 *    dipertahankan pemanggil (benchmark tetap benchmark).
 * null bila harga seri target/saat ini tidak teresolusi atau hasil
 * penyesuaian tidak positif.
 */
export function resolveGradeAdjustedPrice(
  currentUnitPrice: number | null | undefined,
  itemName: string,
  target: ConcreteGradeTarget,
): GradeAdjustedPrice | null {
  const targetPrice = resolveConcreteGradePrice(target);
  if (!targetPrice) return null;
  const currentTarget = parseConcreteGradeTarget(itemName);
  const currentPrice = currentTarget ? resolveConcreteGradePrice(currentTarget) : null;
  if (
    typeof currentUnitPrice === 'number' &&
    currentPrice != null &&
    currentUnitPrice === currentPrice.unitPrice
  ) {
    return {
      unitPrice: targetPrice.unitPrice,
      official: true,
      ahspCode: targetPrice.ahspCode,
      splits: targetPrice.splits,
      explanation: targetPrice.explanation,
      sourceName: targetPrice.sourceName,
    };
  }
  if (typeof currentUnitPrice !== 'number' || !(currentUnitPrice > 0) || currentPrice == null) {
    // Tanpa harga asal yang sah / mutu asal tak terbaca: harga seri
    // resmi adalah satu-satunya harga yang dapat dipertanggungjawabkan.
    return {
      unitPrice: targetPrice.unitPrice,
      official: true,
      ahspCode: targetPrice.ahspCode,
      splits: targetPrice.splits,
      explanation: targetPrice.explanation,
      sourceName: targetPrice.sourceName,
    };
  }
  const delta = targetPrice.unitPrice - currentPrice.unitPrice;
  const adjusted = currentUnitPrice + delta;
  if (!(adjusted > 0)) return null;
  return {
    unitPrice: adjusted,
    official: false,
    ahspCode: targetPrice.ahspCode,
    splits: null,
    explanation:
      `Harga asal item (komposit/benchmark) disesuaikan selisih mutu AHSP resmi: ` +
      `${target.pair.kLabel} (${targetPrice.ahspCode}) − ${currentTarget?.pair.kLabel ?? 'mutu asal'} ` +
      `(${currentPrice.ahspCode}) = ${delta >= 0 ? '+' : ''}${delta.toLocaleString('id-ID')} per m³. ` +
      `Basis harga asal dipertahankan — bukan harga resmi utuh.`,
    sourceName: targetPrice.sourceName,
  };
}

/* ------------------------------------------------------------------ */
/* Penerapan ke draft universal                                        */
/* ------------------------------------------------------------------ */

export interface ConcreteGradeApplyOutcome {
  applied: Array<{ item: string; from: string; to: string }>;
  unapplied: Array<{ item: string; reason: string }>;
  /** Item beton tanpa label mutu — tidak diubah, dinyatakan terbuka. */
  unlabelled: string[];
  /**
   * Jumlah baris item struktural pada tabel HASIL yang menampilkan
   * mutu target (label K pasangan kanonis ATAU f'c pasangan kanonis)
   * — inilah angka pengungkapan yang jujur (MINOR live18: hitungan
   * lama hanya menghitung item yang BERGANTI mutu sehingga item
   * bawaan template yang sudah bermutu target tidak terhitung dan
   * angka pengungkapan < baris tabel bermutu target).
   */
  atTargetCount: number;
  /** Rincian atTargetCount (Sisa 3 live19): berlabel K vs berlabel
   *  f'c setara — wording pengungkapan menyebut kesetaraannya. */
  atTargetKLabelCount: number;
  atTargetFcOnlyCount: number;
}

/**
 * Terapkan mutu target ke item beton struktural pada part-part draft
 * universal (mutasi item generation — pemanggil bertanggung jawab
 * atas klon/pratinjau). Item berharga manual pengguna tidak ditimpa.
 * Volume tidak berubah; total dihitung ulang pemanggil dari item
 * efektif.
 */
export function applyConcreteGradeToParts(
  parts: UniversalDraft['parts'],
  target: ConcreteGradeTarget,
): ConcreteGradeApplyOutcome {
  const outcome: ConcreteGradeApplyOutcome = {
    applied: [],
    unapplied: [],
    unlabelled: [],
    atTargetCount: 0,
    atTargetKLabelCount: 0,
    atTargetFcOnlyCount: 0,
  };
  const price = resolveConcreteGradePrice(target);
  for (const part of parts) {
    for (const it of part.generation.items) {
      const key = `${it.description.trim().toLowerCase()}|${it.unit}`;
      if (part.removedKeys.includes(key)) continue;
      if (isUnlabelledConcreteItem(it.description)) {
        outcome.unlabelled.push(it.description);
        continue;
      }
      if (!isStructuralConcreteItem(it.description)) continue;
      const renamed = renameConcreteGrade(it.description, target);
      if (!renamed || renamed === it.description) {
        // Sudah pada mutu target — bukan kegagalan, tidak dicatat.
        if (renamed === it.description) {
          outcome.applied.push({ item: it.description, from: it.description, to: renamed });
        }
        continue;
      }
      if (part.manualPrices[key]) {
        outcome.unapplied.push({
          item: it.description,
          reason: 'harga item ini ditetapkan manual oleh pengguna — mutu tidak diubah agar harga manual tidak tertimpa',
        });
        continue;
      }
      if (!price) {
        outcome.unapplied.push({
          item: it.description,
          reason: `harga AHSP kanonis untuk mutu ${target.requestedLabel} (${target.pair.ahspCode}) tidak teresolusi penuh — item tetap pada mutu template`,
        });
        continue;
      }
      const adjusted = resolveGradeAdjustedPrice(it.unitPrice, it.description, target);
      if (!adjusted) {
        outcome.unapplied.push({
          item: it.description,
          reason: `penyesuaian harga mutu ${target.requestedLabel} tidak menghasilkan harga positif yang sah — item tetap pada mutu template`,
        });
        continue;
      }
      const from = it.description;
      const oldUnitPrice = typeof it.unitPrice === 'number' ? it.unitPrice : 0;
      it.description = renamed;
      it.unitPrice = adjusted.unitPrice;
      it.amount = Math.round(it.volume * adjusted.unitPrice);
      it.totalPrice = it.amount;
      if (adjusted.official) {
        it.ahspCode = adjusted.ahspCode;
        if (adjusted.splits) {
          it.materialPrice = adjusted.splits.material;
          it.laborPrice = adjusted.splits.labor;
          it.equipmentPrice = adjusted.splits.equipment;
        }
        it.priceStatus = 'PRICE_RESOLVED';
        it.priceSourceKind = 'OFFICIAL_AHSP';
        it.priceSourceLabel = 'Harga Resmi AHSP 2026';
        it.priceSourceExplanation = adjusted.explanation;
        it.priceCostBasis = 'HSP';
        it.priceSourceName = adjusted.sourceName;
        it.ahspMappingStatus = 'VERIFIED';
      } else {
        // Basis harga asal (komposit/benchmark) dipertahankan —
        // hanya selisih mutu resmi yang diterapkan; rincian bahan
        // menyerap selisihnya (beton adalah komponen bahan).
        if (typeof it.materialPrice === 'number') {
          it.materialPrice = Math.max(0, it.materialPrice + (adjusted.unitPrice - oldUnitPrice));
        }
        it.priceSourceExplanation = adjusted.explanation;
      }
      outcome.applied.push({ item: from, from, to: renamed });
    }
  }
  // Pengungkapan = baris tabel hasil yang menampilkan mutu target
  // (termasuk item bawaan template yang sudah bermutu target dan
  // item f'c-saja setara pasangan kanonis) — dihitung dari tabel
  // hasil, bukan dari daftar perubahan.
  const resultNames: string[] = [];
  for (const part of parts) {
    for (const it of part.generation.items) {
      const key = `${it.description.trim().toLowerCase()}|${it.unit}`;
      if (part.removedKeys.includes(key)) continue;
      resultNames.push(it.description);
    }
  }
  const breakdown = concreteGradeCountBreakdown(resultNames, target);
  outcome.atTargetCount = breakdown.total;
  outcome.atTargetKLabelCount = breakdown.kLabelCount;
  outcome.atTargetFcOnlyCount = breakdown.fcOnlyCount;
  return outcome;
}

/** Terapkan mutu target ke draft universal utuh (jalur revisi). */
export function applyConcreteGradeToUniversalDraft(
  draft: UniversalDraft,
  target: ConcreteGradeTarget,
): ConcreteGradeApplyOutcome {
  return applyConcreteGradeToParts(draft.parts, target);
}

/** Baris catatan terbuka hasil penerapan mutu (asumsi + peringatan draft). */
export function concreteGradeOutcomeNotes(
  target: ConcreteGradeTarget,
  outcome: ConcreteGradeApplyOutcome,
): { assumptionNotes: string[]; warningNotes: string[] } {
  const assumptionNotes: string[] = [];
  const warningNotes: string[] = [];
  const changed = outcome.applied.filter((a) => a.from !== a.to);
  const already = outcome.applied.length - changed.length;
  // Angka pengungkapan = baris tabel hasil yang menampilkan mutu
  // target (atTargetCount) — bukan hanya item yang berganti mutu:
  // item bawaan template yang sudah bermutu target tampil di tabel
  // dan wajib ikut terhitung (MINOR live18).
  const shown = outcome.atTargetCount > 0 ? outcome.atTargetCount : outcome.applied.length;
  // Wording hitungan menyebut kesetaraan f'c (Sisa 3 live19): total
  // = baris tabel bermutu target, dirinci berlabel K + berlabel
  // f'c setara agar cocok dengan label yang terlihat pembaca.
  const shownText =
    outcome.atTargetCount > 0
      ? formatConcreteGradeCountBreakdown(
          {
            total: outcome.atTargetCount,
            kLabelCount: outcome.atTargetKLabelCount,
            fcOnlyCount: outcome.atTargetFcOnlyCount,
          },
          target,
        )
      : `${shown} item struktural`;
  if (changed.length > 0) {
    assumptionNotes.push(
      `Mutu beton struktur ${target.requestedLabel} dari permintaan Anda diterapkan ke ${shownText} ` +
        `(harga AHSP kanonis ${target.pair.ahspCode}, f'c ${fmtConcreteFc(target.pair.fc)} MPa): ${changed.map((a) => a.to).join('; ')}` +
        `${already > 0 ? `; ${already} item lain sudah bermutu ${target.pair.kLabel} dari template` : ''}.`,
    );
  } else if (outcome.applied.length > 0) {
    assumptionNotes.push(
      `Mutu beton struktur ${target.requestedLabel} dari permintaan Anda sudah sesuai pada ${shownText} — tidak ada perubahan harga.`,
    );
  }
  if (target.downgraded) {
    warningNotes.push(
      `Mutu ${target.requestedLabel} melebihi seri beton kanonis AHSP 2026 tertinggi (f'c 21 MPa) — dipakai f'c 21 MPa ` +
        `(setara K-250, kode ${target.pair.ahspCode}); penurunan mutu ini perlu validasi perencana struktur/QS sebelum dipakai.`,
    );
  }
  for (const u of outcome.unapplied) {
    warningNotes.push(`Mutu ${target.requestedLabel} belum teraplikasi pada item "${u.item}": ${u.reason}.`);
  }
  if (outcome.unlabelled.length > 0) {
    assumptionNotes.push(
      `Item beton tanpa label mutu tidak diubah mutunya (harga AHSP-nya spesifik pada pekerjaannya): ${outcome.unlabelled.join('; ')}.`,
    );
  }
  return { assumptionNotes, warningNotes };
}
