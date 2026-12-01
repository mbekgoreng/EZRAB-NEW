/**
 * AUDIT AREA B (2026-12-02) — kejujuran nol & negatif kalkulator volume.
 *
 * Temuan B-03: 40 parameter di 15+ kalkulator legacy memakai pola
 * `inputs.X || default`, sehingga nilai 0 yang diketik pengguna (sah
 * untuk hitungan cacah seperti jumlah kloset, overstek, luas bukaan)
 * diam-diam diganti nilai bawaan dan hasil bawaan tampil sebagai fakta
 * serta bisa disimpan ke RAB. Negatif juga lolos di tingkat mesin
 * (108 kalkulator menghasilkan primaryQuantity negatif) — tampilan
 * memblokirnya, tetapi konsumen mesin lain tidak.
 *
 * Perilaku benar yang dikunci suite ini:
 *  1. Nilai 0 dipertahankan: hasil berubah sesuai matematika (bukan
 *     identik dengan hasil default), tetap finite.
 *  2. Nilai negatif di-clamp ke min parameter di batas registry:
 *     primaryQuantity tidak pernah negatif.
 *  3. Nilai hilang/NaN tetap memakai default (perilaku lama yang sah).
 *  4. Input default tidak berubah hasilnya (pin SLOOF 0,90 m³).
 *
 * Jalankan: npx --yes tsx src/test/volcalcZeroHonesty.test.ts
 */
import { ALL_CONSTRUCTION_CALCULATORS, getCalculatorById } from '../engine/constructionCalculators/registry';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ GAGAL: ${name} ${detail}`); }
}

function defaultsOf(spec: any): Record<string, number> {
  const d: Record<string, number> = {};
  for (const p of spec.parameters) d[p.id] = p.defaultValue;
  return d;
}

// 1. Kasus cacah yang sah bernilai 0 harus mengubah hasil.
const sanitair = getCalculatorById('SANITAIR') as any;
const sDef = sanitair.calculate(defaultsOf(sanitair));
const sZero = sanitair.calculate({ ...defaultsOf(sanitair), nKlosetDuduk: 0, nWastafel: 0, nShowerSet: 0 });
check('SANITAIR: kloset/wastafel/shower = 0 mengurangi hasil (bukan default diam-diam)',
  sZero.primaryQuantity < sDef.primaryQuantity, `def=${sDef.primaryQuantity} zero=${sZero.primaryQuantity}`);
check('SANITAIR hasil nol finite & >= 0', Number.isFinite(sZero.primaryQuantity) && sZero.primaryQuantity >= 0);

const pintu = getCalculatorById('PINTU_JENDELA') as any;
const pDef = pintu.calculate(defaultsOf(pintu));
const pZero = pintu.calculate({ ...defaultsOf(pintu), nPintuUtama: 0, nPintuKamar: 0, nPintuKM: 0, nJendelaGanda: 0, nJendelaTunggal: 0 });
check('PINTU_JENDELA: semua bukaan 0 -> hasil 0 (bukan 20,41 bawaan)',
  pZero.primaryQuantity === 0, `def=${pDef.primaryQuantity} zero=${pZero.primaryQuantity}`);

const atap = getCalculatorById('ATAP_BAJA_RINGAN') as any;
const aDef = atap.calculate(defaultsOf(atap));
const aZero = atap.calculate({ ...defaultsOf(atap), overstek: 0 });
check('ATAP_BAJA_RINGAN: overstek 0 mengurangi luas atap',
  aZero.primaryQuantity < aDef.primaryQuantity, `def=${aDef.primaryQuantity} zero=${aZero.primaryQuantity}`);

// 2. Sapuan: tidak ada parameter min<=0 yang nolnya identik hasil default
//    padahal parameter itu berpengaruh (diuji lewat sensitivitas +1).
let misleading = 0;
const misleadingList: string[] = [];
for (const spec of ALL_CONSTRUCTION_CALCULATORS as any[]) {
  const defs = defaultsOf(spec);
  const base = spec.calculate({ ...defs });
  for (const p of spec.parameters) {
    const min = p.min ?? 0;
    if (min > 0 || p.defaultValue === 0) continue;
    // Sentinel terdokumentasi: deskripsi parameter menyatakan 0 = otomatis
    // (mis. BAJA_WF.kgPerM "0 = otomatis dari standar SNI/Kalkulasi") —
    // substitusi eksplisit berlabel, bukan diam-diam.
    if (/0\s*=\s*otomatis/i.test(p.description ?? '')) continue;
    const bumped = spec.calculate({ ...defs, [p.id]: p.defaultValue + 1 });
    const influential = Number.isFinite(bumped.primaryQuantity) && Math.abs(bumped.primaryQuantity - base.primaryQuantity) > 1e-9;
    if (!influential) continue;
    const zeroed = spec.calculate({ ...defs, [p.id]: 0 });
    if (Number.isFinite(zeroed.primaryQuantity) && Math.abs(zeroed.primaryQuantity - base.primaryQuantity) < 1e-9) {
      misleading++; misleadingList.push(`${spec.id}.${p.id}`);
    }
  }
}
check('sapuan 190 kalkulator: nol tidak lagi diganti default diam-diam', misleading === 0, misleadingList.slice(0, 12).join(', '));

// Sentinel terdokumentasi BAJA_WF.kgPerM: 0 = otomatis SNI (berlabel di
// deskripsi parameter + sumber profil tampil di rincian hasil).
const wf = getCalculatorById('BAJA_WF') as any;
const wfAuto = wf.calculate({ ...defaultsOf(wf), kgPerM: 0 });
check('BAJA_WF kgPerM=0 -> otomatis SNI (finite, > 0)', Number.isFinite(wfAuto.primaryQuantity) && wfAuto.primaryQuantity > 0, String(wfAuto.primaryQuantity));
const wfManual = wf.calculate({ ...defaultsOf(wf), kgPerM: 40 });
check('BAJA_WF kgPerM manual 40 mengubah hasil', wfManual.primaryQuantity !== wfAuto.primaryQuantity, `${wfAuto.primaryQuantity} vs ${wfManual.primaryQuantity}`);

// 3. Negatif tidak pernah menghasilkan primaryQuantity negatif.
let negBad = 0;
const negList: string[] = [];
for (const spec of ALL_CONSTRUCTION_CALCULATORS as any[]) {
  const defs = defaultsOf(spec);
  for (const p of spec.parameters) {
    const r = spec.calculate({ ...defs, [p.id]: -5 });
    if (!Number.isFinite(r.primaryQuantity) || r.primaryQuantity < 0) { negBad++; negList.push(`${spec.id}.${p.id}=${r.primaryQuantity}`); }
  }
}
check('sapuan negatif: primaryQuantity selalu finite & >= 0', negBad === 0, negList.slice(0, 12).join(', '));

// 4. Hilang/NaN tetap default; pin default SLOOF tidak bergerak.
const sloof = getCalculatorById('SLOOF') as any;
const sloofDef = sloof.calculate(defaultsOf(sloof));
check('SLOOF default tetap 0,90 m³', Math.abs(sloofDef.primaryQuantity - 0.9) < 1e-9, String(sloofDef.primaryQuantity));
const sloofNaN = sloof.calculate({ ...defaultsOf(sloof), P: NaN });
check('SLOOF NaN -> default (finite, sama dengan default)', sloofNaN.primaryQuantity === sloofDef.primaryQuantity, String(sloofNaN.primaryQuantity));
const sloofMissing = sloof.calculate({});
check('SLOOF input kosong -> default', sloofMissing.primaryQuantity === sloofDef.primaryQuantity, String(sloofMissing.primaryQuantity));

console.log(`\nvolcalcZeroHonesty: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
