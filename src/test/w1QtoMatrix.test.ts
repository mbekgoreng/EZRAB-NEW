/**
 * W1 QTO (audit 2026-12-01) — matriks hitungan semua kalkulator volume.
 *
 * Untuk SETIAP spek di ALL_CONSTRUCTION_CALCULATORS:
 * - input default → hasil finite, primaryQuantity ≥ 0, rincian finite;
 * - input nol → tercatat (pola `inputs.X || default` mengganti 0 dengan
 *   default — tampilan hasil wajib digating view, lihat QtoCalculatorView);
 * - input negatif → finite, tidak NaN;
 * - input NaN → finite (sanitize);
 * - input sangat besar → finite.
 * Plus hitungan independen: Bowplank 42,4 m; Sloof 0,90 m³ + bekisting
 * 9,0 m²; konversi satuan tampil (300 cm = 3 m = 3000 mm → hasil sama).
 *
 * Jalankan: npx --yes tsx src/test/w1QtoMatrix.test.ts
 */
import { ALL_CONSTRUCTION_CALCULATORS, getCalculatorById } from '../engine/constructionCalculators/registry';
import { toBaseValue, fromBaseValue, unitOptionsFor } from '../components/qto/paramUnitConversion';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; } else { failed++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const finite = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n);

console.log(`[W1-QTO] ${ALL_CONSTRUCTION_CALCULATORS.length} kalkulator`);
const zeroFabricated: string[] = [];
const negativePrimary: string[] = [];

for (const spec of ALL_CONSTRUCTION_CALCULATORS) {
  const defaults: Record<string, number> = {};
  for (const p of spec.parameters) defaults[p.id] = p.defaultValue;

  let r: any;
  try {
    r = spec.calculate({ ...defaults });
  } catch (e) {
    check(`${spec.id} default tidak throw`, false, String(e));
    continue;
  }
  check(`${spec.id} default primary finite ≥0`, finite(r.primaryQuantity) && r.primaryQuantity >= 0, `=${r.primaryQuantity}`);
  const breakdownFinite = Object.values(r.breakdown ?? {}).every((v) => finite(v));
  check(`${spec.id} default breakdown finite`, breakdownFinite);
  const matsFinite = (r.materials ?? []).every((m: any) => finite(m.quantity));
  check(`${spec.id} default material finite`, matsFinite);
  const stepsFinite = (r.formulaSteps ?? []).every((s: any) => finite(s.calculatedValue));
  check(`${spec.id} default langkah finite`, stepsFinite);

  const zeros: Record<string, number> = {};
  for (const p of spec.parameters) zeros[p.id] = 0;
  try {
    const rz: any = spec.calculate({ ...zeros });
    check(`${spec.id} nol finite`, finite(rz.primaryQuantity), `=${rz.primaryQuantity}`);
    if (finite(rz.primaryQuantity) && rz.primaryQuantity > 0) zeroFabricated.push(`${spec.id}=${rz.primaryQuantity}`);
  } catch (e) {
    check(`${spec.id} nol tidak throw`, false, String(e));
  }

  const negs: Record<string, number> = {};
  for (const p of spec.parameters) negs[p.id] = -5;
  try {
    const rn: any = spec.calculate({ ...negs });
    check(`${spec.id} negatif finite`, finite(rn.primaryQuantity), `=${rn.primaryQuantity}`);
    if (finite(rn.primaryQuantity) && rn.primaryQuantity < 0) negativePrimary.push(`${spec.id}=${rn.primaryQuantity}`);
  } catch (e) {
    check(`${spec.id} negatif tidak throw`, false, String(e));
  }

  const nans: Record<string, number> = {};
  for (const p of spec.parameters) nans[p.id] = NaN;
  try {
    const rnan: any = spec.calculate({ ...nans });
    check(`${spec.id} NaN finite`, finite(rnan.primaryQuantity), `=${rnan.primaryQuantity}`);
  } catch (e) {
    check(`${spec.id} NaN tidak throw`, false, String(e));
  }

  const huge: Record<string, number> = {};
  for (const p of spec.parameters) huge[p.id] = p.defaultValue * 1000 + 1000;
  try {
    const rh: any = spec.calculate({ ...huge });
    check(`${spec.id} sangat besar finite`, finite(rh.primaryQuantity), `=${rh.primaryQuantity}`);
  } catch (e) {
    check(`${spec.id} sangat besar tidak throw`, false, String(e));
  }
}

console.log(`[W1-QTO] nol→hasil positif (pola ||default): ${zeroFabricated.length} kalkulator`);
console.log(`[W1-QTO] negatif→primary negatif: ${negativePrimary.length} kalkulator ${negativePrimary.slice(0, 8).join(', ')}`);

// Hitungan independen.
const bow = getCalculatorById('BOWPLANK')!;
const bowDefaults: Record<string, number> = {};
for (const p of bow.parameters) bowDefaults[p.id] = p.defaultValue;
const bowR: any = bow.calculate({ ...bowDefaults });
check('Bowplank keliling = 2(12+8+2×0,6) = 42,4 m', bowR.primaryQuantity === 42.4, `=${bowR.primaryQuantity}`);

const sloof = getCalculatorById('SLOOF')!;
const sloofDefaults: Record<string, number> = {};
for (const p of sloof.parameters) sloofDefaults[p.id] = p.defaultValue;
const sloofR: any = sloof.calculate({ ...sloofDefaults });
check('Sloof volume = 0,2×0,3×3×5 = 0,90 m³', sloofR.primaryQuantity === 0.9, `=${sloofR.primaryQuantity}`);
check('Sloof bekisting = 2×0,3×3×5 = 9,0 m²', sloofR.breakdown?.luasBekisting === 9 || Object.values(sloofR.breakdown ?? {}).includes(9), JSON.stringify(sloofR.breakdown));

// Konversi satuan tampil: 300 cm = 3 m = 3000 mm → volume sama.
check('toBase 300cm→3m', toBaseValue(300, 'm', 'cm') === 3);
check('toBase 3000mm→3m', toBaseValue(3000, 'm', 'mm') === 3);
check('fromBase 3m→300cm', fromBaseValue(3, 'm', 'cm') === 300);
check('toBase 2,5 liter→0,0025 m³', toBaseValue(2.5, 'm³', 'liter') === 0.0025);
check('toBase 1 ton→1000 kg', toBaseValue(1, 'kg', 'ton') === 1000);
check('unitOptionsFor m memuat cm+mm', unitOptionsFor('m').some((o) => o.unit === 'cm') && unitOptionsFor('m').some((o) => o.unit === 'mm'));
const sloofCm: any = sloof.calculate({ ...sloofDefaults, P: toBaseValue(300, 'm', 'cm') });
const sloofMm: any = sloof.calculate({ ...sloofDefaults, P: toBaseValue(3000, 'm', 'mm') });
check('Sloof P 3m=300cm=3000mm hasil sama', sloofCm.primaryQuantity === 0.9 && sloofMm.primaryQuantity === 0.9);

console.log(`\nw1QtoMatrix: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('Kegagalan:\n' + failures.slice(0, 30).map((f) => ' - ' + f).join('\n'));
  process.exit(1);
}
