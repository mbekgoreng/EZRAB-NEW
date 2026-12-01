/**
 * paramUnitConversion — konversi satuan tampil untuk isian Kalkulator Volume.
 *
 * Navigasi Cepat (ACC owner 2026-11-30, aturan 8): tiap isian angka boleh
 * memakai satuan tampil lain (m/cm/mm, m²/cm²/mm², m³/liter/cm³, kg/g/ton).
 * Mesin hitung SELALU menerima nilai dalam satuan dasar parameter
 * (satuan yang dideklarasikan spek, mis. 'm'), jadi hasil hitung TIDAK
 * PERNAH berubah hanya karena satuan tampil diubah:
 *   nilaiDasar = nilaiTampil × toBase
 *   nilaiTampil = nilaiDasar / toBase
 * Fungsi-fungsi di sini murni (tanpa React) agar bisa diuji langsung.
 */

export interface DisplayUnitOption {
  /** Label satuan tampil, mis. 'cm'. */
  unit: string;
  /** Kalikan nilai tampil dengan ini untuk mendapat nilai satuan dasar. */
  toBase: number;
}

/** Satu keluarga satuan: nilai per satuan kanonis keluarga itu. */
interface UnitFamily {
  units: Array<{ unit: string; perCanonical: number }>;
}

const FAMILIES: UnitFamily[] = [
  // Panjang (kanonis m).
  {
    units: [
      { unit: 'm', perCanonical: 1 },
      { unit: 'cm', perCanonical: 0.01 },
      { unit: 'mm', perCanonical: 0.001 },
    ],
  },
  // Luas (kanonis m²).
  {
    units: [
      { unit: 'm²', perCanonical: 1 },
      { unit: 'cm²', perCanonical: 0.0001 },
      { unit: 'mm²', perCanonical: 0.000001 },
    ],
  },
  // Volume (kanonis m³).
  {
    units: [
      { unit: 'm³', perCanonical: 1 },
      { unit: 'liter', perCanonical: 0.001 },
      { unit: 'cm³', perCanonical: 0.000001 },
    ],
  },
  // Massa (kanonis kg).
  {
    units: [
      { unit: 'kg', perCanonical: 1 },
      { unit: 'g', perCanonical: 0.001 },
      { unit: 'ton', perCanonical: 1000 },
    ],
  },
];

/**
 * Samakan penulisan satuan dari registry ke label kanonis keluarga.
 * 'Ton' (kapital) dan 'm2'/'m3'/'L' tanpa superscript ikut dinormalisasi;
 * satuan yang tidak dikenal dikembalikan apa adanya.
 */
export function canonicalUnit(unit: string): string {
  const t = unit.trim();
  if (t === 'Ton') return 'ton';
  if (t === 'm2') return 'm²';
  if (t === 'cm2') return 'cm²';
  if (t === 'mm2') return 'mm²';
  if (t === 'm3') return 'm³';
  if (t === 'cm3') return 'cm³';
  if (t === 'L' || t === 'ltr' || t === 'Ltr') return 'liter';
  return t;
}

/**
 * Pilihan satuan tampil untuk sebuah satuan dasar parameter.
 * [] = satuan tidak punya keluarga konversi (buah, sak, %, 'm'', OH,
 * kg/m³, ...) — isian memakai label satuan apa adanya, tanpa pemilih.
 * Urutan: satuan dasar dulu, lalu turunannya.
 */
export function unitOptionsFor(baseUnit: string): DisplayUnitOption[] {
  const norm = canonicalUnit(baseUnit);
  const family = FAMILIES.find((f) => f.units.some((u) => u.unit === norm));
  if (!family) return [];
  const base = family.units.find((u) => u.unit === norm);
  if (!base) return [];
  const options = family.units.map((u) => ({ unit: u.unit, toBase: u.perCanonical / base.perCanonical }));
  // Satuan dasar selalu pertama, sisanya mengikuti urutan keluarga.
  options.sort((a, b) => (a.unit === norm ? -1 : b.unit === norm ? 1 : 0));
  return options;
}

/** Nilai tampil -> nilai satuan dasar (yang dimakan mesin hitung). */
export function toBaseValue(displayValue: number, baseUnit: string, displayUnit: string): number {
  const opt = unitOptionsFor(baseUnit).find((o) => o.unit === canonicalUnit(displayUnit));
  return opt ? displayValue * opt.toBase : displayValue;
}

/** Nilai satuan dasar -> nilai tampil. */
export function fromBaseValue(baseValue: number, baseUnit: string, displayUnit: string): number {
  const opt = unitOptionsFor(baseUnit).find((o) => o.unit === canonicalUnit(displayUnit));
  return opt && opt.toBase !== 0 ? baseValue / opt.toBase : baseValue;
}

/**
 * Format angka tampil: bulatkan ke 9 desimal untuk membuang debu
 * floating-point konversi (0.3 m -> 30.000000000000004 cm -> "30"),
 * lalu buang nol ekor. Hanya untuk tampilan — nilai dasar di state
 * tidak pernah disentuh.
 */
export function formatDisplayValue(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return String(parseFloat(n.toFixed(9)));
}
