/**
 * concreteGradeParse — parser + pemetaan mutu beton murni (tanpa
 * impor berat): seri AHSP kanonis 2.2.1.4.x, pasangan K↔f'c, token
 * mutu pada deskripsi item, dan rename token mutu. Dipakai
 * concreteGrade.ts (harga + penerapan) dan specChain.ts (cakupan
 * validasi) tanpa menarik resolver harga ke modul rantai spek.
 * Lihat concreteGrade.ts untuk latar Cacat A3.
 */

export interface ConcreteGradePair {
  /** f'c kanonis (MPa). */
  fc: number;
  /** Label K pasangan kanonis (konvensi template EZRAB). */
  kLabel: string;
  /** Kode AHSP kanonis seri 2.2.1.4.x. */
  ahspCode: string;
}

/** Seri beton kanonis AHSP 2026 (2.2.1.4.1–2.2.1.4.6), urut naik. */
export const CONCRETE_GRADE_SERIES: ConcreteGradePair[] = [
  { fc: 7.5, kLabel: 'K-100', ahspCode: '2.2.1.4.1' },
  { fc: 10, kLabel: 'K-125', ahspCode: '2.2.1.4.2' },
  { fc: 15, kLabel: 'K-175', ahspCode: '2.2.1.4.3' },
  { fc: 17, kLabel: 'K-200', ahspCode: '2.2.1.4.4' },
  { fc: 20, kLabel: 'K-225', ahspCode: '2.2.1.4.5' },
  { fc: 21, kLabel: 'K-250', ahspCode: '2.2.1.4.6' },
];

export interface ConcreteGradeTarget {
  /** Pasangan kanonis yang dipakai (f'c + label K + kode AHSP). */
  pair: ConcreteGradePair;
  /** Label mutu seperti diminta pengguna ("K-250" / "f'c 25 MPa"). */
  requestedLabel: string;
  /** true bila mutu permintaan melebihi seri kanonis tertinggi. */
  downgraded: boolean;
}

const K_GRADE_RE = /\bk-?\s*(\d{3})\b/i;
const FC_GRADE_RE = /f'?c\s*(\d+(?:[.,]\d+)?)\s*(?:mpa)?/i;

/** Ekuivalen f'c dari label K (K-200 ≈ 16,6; K-225 ≈ 18,7; K-250 ≈ 20,8). */
function fcEquivalentOfK(k: number): number {
  return k * 0.083;
}

function pairForFcEquivalent(fcEq: number): { pair: ConcreteGradePair; downgraded: boolean } {
  for (const p of CONCRETE_GRADE_SERIES) {
    if (fcEq <= p.fc + 1e-9) return { pair: p, downgraded: false };
  }
  return { pair: CONCRETE_GRADE_SERIES[CONCRETE_GRADE_SERIES.length - 1], downgraded: true };
}

/**
 * Baca mutu beton eksplisit dari teks ("beton K-250", "mutu K-200",
 * "f'c 21 MPa"). Mengembalikan null bila tidak ada mutu yang disebut —
 * tanpa mutu eksplisit TIDAK ADA penerapan apa pun (golden T36 aman).
 * Bila teks memuat keduanya, label K menang (bentuk yang paling
 * sering dipakai pengguna Indonesia untuk mutu struktur).
 */
export function parseConcreteGradeTarget(text: string): ConcreteGradeTarget | null {
  const t = text ?? '';
  const k = t.match(K_GRADE_RE);
  if (k) {
    const kv = Number(k[1]);
    if (Number.isFinite(kv) && kv > 0) {
      const { pair, downgraded } = pairForFcEquivalent(fcEquivalentOfK(kv));
      return { pair, requestedLabel: `K-${kv}`, downgraded };
    }
  }
  const fc = t.match(FC_GRADE_RE);
  if (fc) {
    const fv = Number(fc[1].replace(',', '.'));
    if (Number.isFinite(fv) && fv > 0) {
      const { pair, downgraded } = pairForFcEquivalent(fv);
      return { pair, requestedLabel: `f'c ${fc[1]} MPa`, downgraded };
    }
  }
  return null;
}

/** Token mutu pada deskripsi item (label K dan/atau f'c). */
export function concreteGradeTokens(description: string): { k: string | null; fc: number | null } {
  const d = description ?? '';
  const k = d.match(K_GRADE_RE);
  const fc = d.match(FC_GRADE_RE);
  return {
    k: k ? `K-${k[1]}` : null,
    fc: fc ? Number(fc[1].replace(',', '.')) : null,
  };
}

/**
 * Item beton STRUKTURAL berlabel mutu: memuat kata beton + token mutu
 * (K-xxx / f'c ≥ 15) dan BUKAN beton mutu rendah/lantai kerja/lean
 * concrete (beton non-struktural tidak ikut diganti mutunya).
 */
export function isStructuralConcreteItem(description: string): boolean {
  const d = (description ?? '').toLowerCase();
  if (!/\bbeton\b/.test(d)) return false;
  if (/mutu rendah|lantai kerja|lean concrete|rabat beton/.test(d)) return false;
  const { k, fc } = concreteGradeTokens(description);
  if (k) return true;
  return fc != null && fc >= 15;
}

/** Item beton tanpa label mutu (tidak bisa diganti mutunya secara jujur). */
export function isUnlabelledConcreteItem(description: string): boolean {
  const d = (description ?? '').toLowerCase();
  if (!/\bbeton\b/.test(d)) return false;
  if (/mutu rendah|lantai kerja|lean concrete|rabat beton/.test(d)) return false;
  const { k, fc } = concreteGradeTokens(description);
  return !k && fc == null;
}

export function fmtConcreteFc(fc: number): string {
  return Number.isInteger(fc) ? String(fc) : String(fc).replace('.', ',');
}

/**
 * Hitung baris yang menampilkan mutu target pada daftar nama item
 * hasil: item beton struktural yang token mutunya cocok pasangan
 * kanonis target (K-xxx sama ATAU f'c sama — item "… (f'c 21 MPa)"
 * menampilkan mutu setara K-250). Satu sumber untuk semua jalur
 * pengungkapan mutu (universal, direct, spec, revisi): angka
 * pengungkapan wajib sama dengan baris tabel hasil bermutu target,
 * termasuk item bawaan template yang sudah bermutu target
 * (MINOR live18).
 */
export interface ConcreteGradeCountBreakdown {
  /** Total baris tabel hasil yang menampilkan mutu target. */
  total: number;
  /** Baris berlabel K pasangan kanonis (mis. "K-250"). */
  kLabelCount: number;
  /** Baris tanpa label K pasangan yang menampilkan f'c pasangan
   *  kanonis (mis. pelat "f'c 21 MPa" setara K-250). */
  fcOnlyCount: number;
}

/**
 * Rincian hitungan mutu target pada daftar nama item hasil:
 * berlabel K vs berlabel f'c setara (Sisa 3 live19 — pengungkapan
 * "6 item" benar substansi tetapi pembaca menghitung 5 label
 * "K-250" lalu mengira hitungannya salah; rincian ini menyebut
 * kesetaraan f'c-nya). Satu sumber hitungan: countItemsAtConcreteGrade
 * mendelegasikan ke sini.
 */
export function concreteGradeCountBreakdown(
  names: string[],
  target: ConcreteGradeTarget,
): ConcreteGradeCountBreakdown {
  let kLabelCount = 0;
  let fcOnlyCount = 0;
  for (const name of names) {
    if (!isStructuralConcreteItem(name)) continue;
    const { k, fc } = concreteGradeTokens(name);
    if (k === target.pair.kLabel) kLabelCount += 1;
    else if (fc != null && Math.abs(fc - target.pair.fc) < 1e-9) fcOnlyCount += 1;
  }
  return { total: kLabelCount + fcOnlyCount, kLabelCount, fcOnlyCount };
}

export function countItemsAtConcreteGrade(
  names: string[],
  target: ConcreteGradeTarget,
): number {
  return concreteGradeCountBreakdown(names, target).total;
}

/**
 * Wording pengungkapan hitungan mutu (Sisa 3 live19): menyebut
 * kesetaraan f'c agar angka total cocok dengan label yang terlihat
 * pembaca di tabel — mis. "6 item struktural bermutu K-250 (5
 * berlabel K-250 + 1 berlabel f'c 21 MPa setara)". Dipakai SEMUA
 * jalur pengungkapan mutu (universal, direct, spec, revisi).
 */
export function formatConcreteGradeCountBreakdown(
  breakdown: ConcreteGradeCountBreakdown,
  target: ConcreteGradeTarget,
): string {
  const fc = `f'c ${fmtConcreteFc(target.pair.fc)} MPa`;
  if (breakdown.fcOnlyCount > 0) {
    return (
      `${breakdown.total} item struktural bermutu ${target.pair.kLabel} ` +
      `(${breakdown.kLabelCount} berlabel ${target.pair.kLabel} + ${breakdown.fcOnlyCount} berlabel ${fc} setara)`
    );
  }
  return `${breakdown.total} item struktural bermutu ${target.pair.kLabel} (semua berlabel ${target.pair.kLabel})`;
}

export function formatConcreteGradeCount(
  names: string[],
  target: ConcreteGradeTarget,
): string {
  return formatConcreteGradeCountBreakdown(concreteGradeCountBreakdown(names, target), target);
}

/**
 * Ganti token mutu pada deskripsi ke pasangan kanonis target.
 * Mengembalikan null bila deskripsi tidak memuat token mutu.
 */
export function renameConcreteGrade(description: string, target: ConcreteGradeTarget): string | null {
  let out = description ?? '';
  let changed = false;
  if (K_GRADE_RE.test(out)) {
    out = out.replace(K_GRADE_RE, target.pair.kLabel);
    changed = true;
  }
  if (FC_GRADE_RE.test(out)) {
    out = out.replace(FC_GRADE_RE, (m) => {
      // Pertahankan sufiks MPa bila aslinya memuatnya.
      return /mpa/i.test(m) ? `f'c ${fmtConcreteFc(target.pair.fc)} MPa` : `f'c ${fmtConcreteFc(target.pair.fc)}`;
    });
    changed = true;
  }
  return changed ? out : null;
}
