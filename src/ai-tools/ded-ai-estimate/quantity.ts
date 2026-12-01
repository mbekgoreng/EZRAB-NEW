/**
 * DED AI ESTIMATE — Quantity Calculator (src/ai-tools/ded-ai-estimate/quantity.ts)
 * Deterministic quantity computation from DED geometry/context. This owns ALL
 * arithmetic for quantities. The AI may give a formula or dimension string, but
 * the actual numbers are computed here, in code. Never fabricated, never coerces
 * null→0.
 */

export interface QtyInputs {
  length?: number;
  width?: number;
  height?: number;
  depth?: number;
  area?: number;
  volume?: number;
  count?: number;
  factor?: number;
  /**
   * W7 (§7/S3-3, 2026-11-22) — bentuk WEIGHT: berat = volume × faktor
   * kg/m³. `densityKgPerM3` = densitas material (mis. aspal ±2400
   * kg/m³); `ratioKgPerM3` = rasio tulangan terhadap volume beton
   * (mis. pembesian 120 kg/m³). Bila keduanya diisi, densitas menang.
   * TANPA salah satunya, WEIGHT mengembalikan null (tidak ditebak).
   */
  densityKgPerM3?: number;
  ratioKgPerM3?: number;
  /** Satuan hasil WEIGHT: 'kg' (default) atau 'ton' (= kg / 1000). */
  weightUnit?: 'kg' | 'ton';
}

/**
 * FASE DED-FIX TASK 4 — parsing angka Indonesia vs internasional.
 * - "1.200 mm" (titik + tepat 3 digit, konteks ID) -> 1200
 * - "1,2 m" -> 1.2 ; "0,15 m" -> 0.15
 * - "1.200,50" -> 1200.50
 * - "1.5" (titik + bukan 3 digit) -> 1.5 (desimal internasional)
 * - "1.200.000" -> 1200000
 * Aturan: bila ada koma, titik = pemisah ribuan. Bila pola \d\.\d{3}\b (tepat 3 digit
 * setelah titik dan tidak diikuti digit/koma lain), titik = pemisah ribuan Indonesia.
 * Selain itu titik = desimal.
 */
function parseIndonesianNumber(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  let normalized: string;
  if (t.includes(',')) {
    // Koma = desimal Indonesia; semua titik adalah pemisah ribuan.
    normalized = t.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    // Pola ribuan Indonesia murni: 1.200, 1.200.000, 12.345
    normalized = t.replace(/\./g, '');
  } else {
    // Desimal internasional atau bilangan bulat: 1.5, 0.15, 1200
    normalized = t;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function parseDimensionsString(input: string | undefined): number[] {
  if (!input) return [];
  const tokens = input.match(/-?\d+(?:[.,]\d+)*/g) || [];
  const out: number[] = [];
  for (const tok of tokens) {
    const n = parseIndonesianNumber(tok);
    if (n !== null) out.push(n);
  }
  return out;
}

export type QuantityShape = 'VOLUME' | 'AREA' | 'LENGTH' | 'COUNT' | 'WEIGHT';

export function computeQuantity(
  shape: QuantityShape,
  inputs: QtyInputs,
  formula: string
): { quantity: number | null; formula: string } {
  // W7 (S3-3): volume eksplisit BUKAN kuantitas untuk WEIGHT — volume
  // adalah INPUT berat (volume × densitas/rasio), bukan hasilnya.
  // Tanpa pengecualian ini, beton 10 m³ akan "menghasilkan" besi 10 kg.
  if (shape !== 'WEIGHT' && typeof inputs.volume === 'number' && Number.isFinite(inputs.volume) && inputs.volume > 0) {
    return { quantity: inputs.volume, formula: `${formula} (volume eksplisit ${inputs.volume})` };
  }
  if (shape === 'AREA' && typeof inputs.area === 'number' && Number.isFinite(inputs.area) && inputs.area > 0) {
    return { quantity: inputs.area, formula: `${formula} (luas eksplisit ${inputs.area})` };
  }
  if (shape === 'COUNT' && typeof inputs.count === 'number' && Number.isFinite(inputs.count) && inputs.count > 0) {
    return { quantity: inputs.count, formula: `${formula} (jumlah eksplisit ${inputs.count})` };
  }

  const l = inputs.length;
  const w = inputs.width;
  const h = inputs.height;
  const d = inputs.depth;

  if (shape === 'VOLUME') {
    // W1 (2026-11-24): dimensi WAJIB positif — dulu panjang/lebar/
    // tinggi negatif (mis. token "-5" dari parseDimensionsString)
    // menghasilkan kuantitas negatif, bukan null. Cabang nilai
    // eksplisit di atas sudah mensyaratkan > 0; cabang produk dimensi
    // diselaraskan (nol/negatif = tidak dapat dihitung, bukan volume).
    if (typeof l === 'number' && typeof w === 'number' && typeof h === 'number' && Number.isFinite(l + w + h) && l > 0 && w > 0 && h > 0) {
      return { quantity: l * w * h, formula: `${formula} (= ${l} × ${w} × ${h})` };
    }
    if (typeof l === 'number' && typeof w === 'number' && typeof d === 'number' && Number.isFinite(l + w + d) && l > 0 && w > 0 && d > 0) {
      return { quantity: l * w * d, formula: `${formula} (= ${l} × ${w} × ${d})` };
    }
  }

  if (shape === 'AREA') {
    if (typeof l === 'number' && typeof w === 'number' && Number.isFinite(l + w) && l > 0 && w > 0) {
      return { quantity: l * w, formula: `${formula} (= ${l} × ${w})` };
    }
    if (typeof l === 'number' && typeof h === 'number' && Number.isFinite(l + h) && l > 0 && h > 0) {
      return { quantity: l * h, formula: `${formula} (= ${l} × ${h})` };
    }
  }

  if (shape === 'LENGTH' && typeof l === 'number' && Number.isFinite(l) && l > 0) {
    return { quantity: l, formula: `${formula} (= panjang ${l})` };
  }

  // W7 (§7/S3-3): WEIGHT — berat = volume × densitas/rasio (kg/m³).
  // Volume dari input eksplisit, atau L×W×H, atau L×W×D. Tanpa faktor
  // kg/m³ yang valid → null (tidak pernah ditebak; tidak pernah 0).
  if (shape === 'WEIGHT') {
    const factor = inputs.densityKgPerM3 ?? inputs.ratioKgPerM3;
    let vol: number | null = null;
    let volText = '';
    if (typeof inputs.volume === 'number' && Number.isFinite(inputs.volume) && inputs.volume > 0) {
      vol = inputs.volume;
      volText = `${inputs.volume} m³`;
    } else if (typeof l === 'number' && typeof w === 'number' && typeof h === 'number' && Number.isFinite(l + w + h) && l > 0 && w > 0 && h > 0) {
      vol = l * w * h;
      volText = `${l} × ${w} × ${h} m³`;
    } else if (typeof l === 'number' && typeof w === 'number' && typeof d === 'number' && Number.isFinite(l + w + d) && l > 0 && w > 0 && d > 0) {
      vol = l * w * d;
      volText = `${l} × ${w} × ${d} m³`;
    }
    if (vol !== null && typeof factor === 'number' && Number.isFinite(factor) && factor > 0) {
      const kg = vol * factor;
      const factorLabel = inputs.densityKgPerM3 != null ? 'densitas' : 'rasio';
      if (inputs.weightUnit === 'ton') {
        const ton = kg / 1000;
        return { quantity: ton, formula: `${formula} (= ${volText} × ${factor} kg/m³ [${factorLabel}] = ${kg} kg = ${ton} ton)` };
      }
      return { quantity: kg, formula: `${formula} (= ${volText} × ${factor} kg/m³ [${factorLabel}] = ${kg} kg)` };
    }
  }

  return { quantity: null, formula };
}

export const UNIT_SHAPE: Record<string, QuantityShape> = {
  'm3': 'VOLUME',
  'm2': 'AREA',
  "m'": 'LENGTH',
  m1: 'LENGTH',
  m: 'LENGTH',
  cm: 'LENGTH',
  mm: 'LENGTH',
  unit: 'COUNT',
  bh: 'COUNT',
  set: 'COUNT',
  l: 'VOLUME',
  titik: 'COUNT',
  // W7 (§7/S3-3): kg/ton adalah WEIGHT, bukan COUNT.
  kg: 'WEIGHT',
  ton: 'WEIGHT',
};

/**
 * WD-3.7-06: ejaan satuan kanonis — 'm²'/'m³' (superskrip, keluaran
 * model) adalah satuan yang sama dengan 'm2'/'m3'. Tanpa normalisasi
 * ini shapeForUnit('m²') jatuh ke COUNT dan kuantitas luas hilang
 * diam-diam (attemptQuantityFromDimensionString('m²', '6 x 10 m')
 * → null, padahal 'm2' → 60).
 */
/**
 * Audit Area C 2026-12-02: ejaan satuan bentuk kata dari model
 * ("meter", "meter kubik", "Meter Persegi") sebelumnya tidak dikenal
 * UNIT_SHAPE sehingga jatuh ke COUNT — dan COUNT melewati seluruh
 * penolakan bentuk di validateQuantity (kolom dalam "meter" lolos ke
 * total). Alias kata → satuan kanonis menutup bypass ejaan itu;
 * satuan hitung diskret (buah/pcs) tetap COUNT seperti sebelumnya.
 */
const UNIT_ALIASES: Record<string, string> = {
  meter: 'm',
  mtr: 'm',
  meterlari: 'm',
  meterkubik: 'm3',
  kubik: 'm3',
  meterpersegi: 'm2',
  persegi: 'm2',
  buah: 'bh',
  pcs: 'bh',
  pc: 'bh',
  liter: 'l',
  kilogram: 'kg',
  ls: 'unit',
  lumpsum: 'unit',
};

export function normalizeUnit(unit: string | undefined | null): string {
  const base = (unit ?? '').toLowerCase().replace(/\s+/g, '').replace(/²/g, '2').replace(/³/g, '3').replace(/\.$/, '');
  return UNIT_ALIASES[base] ?? base;
}

export function shapeForUnit(unit: string): QuantityShape {
  return UNIT_SHAPE[normalizeUnit(unit)] || 'COUNT';
}

/**
 * Deteksi penanda satuan panjang eksplisit pada string dimensi.
 * "12000 x 8000 mm" -> 0.001, "120 x 80 cm" -> 0.01, "12 x 8 m" -> 1.
 * Tanpa penanda eksplisit -> unit null. FASE DED-FIX: JANGAN asumsikan meter.
 */
export function detectLengthUnitFactor(dimensionString: string): { factor: number; unit: string | null } {
  const lower = ` ${dimensionString.toLowerCase()} `;
  // Hindari false positive: "mm" jangan cocok di dalam kata lain.
  if (/[^a-z]mm[^a-z]/.test(lower)) return { factor: 0.001, unit: 'mm' };
  if (/[^a-z]cm[^a-z]/.test(lower)) return { factor: 0.01, unit: 'cm' };
  if (/[^a-z]m[^a-z]/.test(lower)) return { factor: 1, unit: 'm' };
  return { factor: 1, unit: null };
}

export interface DimensionParseResult {
  quantity: number | null;
  formula: string;
  /** true bila satuan dimensi tidak jelas — kuantitas tidak boleh dianggap final */
  ambiguousUnit: boolean;
  /** dimensi mentah sebagai evidence untuk audit */
  rawDimensions: string;
  /**
   * Sprint 3 (B2): true bila satu-satunya dimensi yang terparse adalah
   * diameter (ø/D) — diameter BUKAN panjang elemen; kuantitas linear tidak
   * boleh diturunkan darinya (kasus Sprint 2: "ø800 mm" terbaca 0,8 m').
   */
  diameterOnly?: boolean;
}

/**
 * Sprint 3 (B2): deteksi string dimensi yang HANYA memuat satu diameter.
 * Sempit dengan sengaja: tepat satu angka terparse DAN ada penanda
 * diameter eksplisit (simbol ø/Ø, kata "diameter", atau awalan "D<angka>"
 * seperti "D16"). "800 mm" polos (bisa panjang sah) tidak dicocokkan.
 */
export function isDiameterOnlyDimension(dimensionString: string, parsedCount: number): boolean {
  if (parsedCount !== 1) return false;
  const s = dimensionString;
  if (/[øØ]/.test(s)) return true;
  if (/diameter/i.test(s)) return true;
  if (/^\s*[dD]\s*\d/.test(s)) return true;
  return false;
}

/**
 * Sprint 3 (B2): format tampilan kuantitas yang TIDAK PERNAH membulatkan
 * nilai tak-nol menjadi "0". Nilai internal tidak diubah — ini murni
 * lapisan tampilan. Nilai kecil dirender dengan presisi yang cukup
 * (hingga 6 desimal; di bawah itu notasi eksponensial ringkas).
 * null/tidak valid → '—' (bukan 0).
 */
export function formatQuantityDisplay(quantity: number | null | undefined): string {
  if (quantity === null || quantity === undefined || !Number.isFinite(quantity)) return '—';
  if (quantity === 0) return '0';
  const sign = quantity < 0 ? '-' : '';
  const abs = Math.abs(quantity);
  if (abs < 1e-6) {
    // Terlalu kecil untuk 6 desimal — notasi eksponensial ringkas,
    // koma desimal ala id-ID: 2.5e-7 → "2,5e-7".
    return sign + quantity.toExponential(2).replace('.', ',');
  }
  let text: string;
  if (abs < 1) {
    // Presisi penuh hingga 6 desimal, nol ekor dibuang: 2e-6 → "0.000002".
    text = abs.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  } else {
    // Hingga 4 desimal untuk nilai >= 1, nol ekor dibuang.
    text = abs.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  const [intPart, fracPart] = text.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return sign + grouped + (fracPart ? `,${fracPart}` : '');
}

export function attemptQuantityFromDimensionString(
  unit: string,
  dimensionString: string | undefined
): DimensionParseResult {
  const raw = dimensionString || '';
  if (!dimensionString) return { quantity: null, formula: '', ambiguousUnit: false, rawDimensions: raw };
  const nums = parseDimensionsString(dimensionString);
  if (nums.length === 0) return { quantity: null, formula: dimensionString, ambiguousUnit: false, rawDimensions: raw };

  const { factor, unit: dimUnit } = detectLengthUnitFactor(dimensionString);

  // Sprint 3 (B2): satu-satunya dimensi adalah diameter dan satuan item
  // linear (m/m') — diameter bukan panjang; jangan turunkan kuantitas.
  // Pemeriksaan sebelum konversi satuan agar "ø800 mm" tidak menjadi 0,8.
  if (shapeForUnit(unit) === 'LENGTH' && isDiameterOnlyDimension(dimensionString, nums.length)) {
    return {
      quantity: null,
      formula: `${dimensionString} [hanya diameter; panjang elemen tidak tercantum — kuantitas tidak dapat diturunkan dari diameter]`,
      ambiguousUnit: false,
      rawDimensions: raw,
      diameterOnly: true,
    };
  }

  // FASE DED-FIX TASK 1: tanpa penanda satuan eksplisit -> unresolved, bukan meter.
  if (dimUnit === null) {
    return {
      quantity: null,
      formula: `${dimensionString} [satuan dimensi tidak jelas; perlu verifikasi]`,
      ambiguousUnit: true,
      rawDimensions: raw,
    };
  }

  const scaled = nums.map((n) => n * factor);

  const shape = shapeForUnit(unit);
  const [a, b, c] = scaled;
  // W7 (S3-3): teruskan satuan berat agar item 'ton' mengonversi kg→ton
  // bila densitas/rasio tersedia di jalur ini (saat ini belum — WEIGHT
  // tanpa faktor tetap null).
  const weightUnit = shape === 'WEIGHT' ? (unit.trim().toLowerCase() === 'ton' ? 'ton' as const : 'kg' as const) : undefined;
  const res = computeQuantity(shape, { length: a, width: b, height: c, weightUnit }, dimensionString);
  const formula = res.formula || dimensionString;
  // Catat konversi agar transparan di UI (provenance).
  const annotated = dimUnit !== 'm'
    ? `${formula} [konversi ${dimUnit}→m]`
    : formula;
  return { quantity: res.quantity, formula: annotated, ambiguousUnit: false, rawDimensions: raw };
}

/**
 * Tingkat asumsi berlabel (owner 2026-11-08): varian parser dimensi untuk
 * dimensi yang satuannya TIDAK tertulis, tetapi model MENYATAKAN satuannya
 * secara eksplisit sebagai asumsi (dimensionUnitAssumption). Hasilnya
 * hanya sah sebagai kuantitas ASSUMPTION di mode FULL_AI — tidak pernah
 * sebagai dimensi DED. Pagar diameter-saja tetap berlaku penuh: diameter
 * tidak pernah menjadi panjang, dengan atau tanpa asumsi satuan.
 */
export function attemptQuantityWithAssumedUnit(
  unit: string,
  dimensionString: string | undefined,
  assumedUnit: 'mm' | 'cm' | 'm',
): DimensionParseResult {
  const raw = dimensionString || '';
  if (!dimensionString) return { quantity: null, formula: '', ambiguousUnit: true, rawDimensions: raw };
  const nums = parseDimensionsString(dimensionString);
  if (nums.length === 0) return { quantity: null, formula: dimensionString, ambiguousUnit: true, rawDimensions: raw };

  if (shapeForUnit(unit) === 'LENGTH' && isDiameterOnlyDimension(dimensionString, nums.length)) {
    return {
      quantity: null,
      formula: `${dimensionString} [hanya diameter; panjang elemen tidak tercantum — asumsi satuan tidak mengubah diameter menjadi panjang]`,
      ambiguousUnit: false,
      rawDimensions: raw,
      diameterOnly: true,
    };
  }

  const factor = assumedUnit === 'mm' ? 0.001 : assumedUnit === 'cm' ? 0.01 : 1;
  const scaled = nums.map((n) => n * factor);
  const shape = shapeForUnit(unit);
  const [a, b, c] = scaled;
  // W7 (S3-3): satuan berat diteruskan seperti di attemptQuantityFromDimensionString.
  const weightUnit = shape === 'WEIGHT' ? (unit.trim().toLowerCase() === 'ton' ? 'ton' as const : 'kg' as const) : undefined;
  const res = computeQuantity(shape, { length: a, width: b, height: c, weightUnit }, dimensionString);
  const base = res.formula || dimensionString;
  return {
    quantity: res.quantity,
    formula: `${base} [satuan dimensi DIASUMSIKAN model: ${assumedUnit} — asumsi, bukan fakta DED]`,
    ambiguousUnit: false,
    rawDimensions: raw,
  };
}
