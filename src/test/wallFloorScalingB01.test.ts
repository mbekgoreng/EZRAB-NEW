/**
 * KOREKSI B-01+B-02 (2026-12-02, keputusan owner: "Setujui koreksi
 * 2 lantai + re-baseline golden") — dinding/plester/acian/cat rumah
 * 2 lantai tidak lagi dihargai 1 lantai, dan deduksi bukaan tidak
 * lagi konstanta 12 m² untuk semua ukuran.
 *
 * Cacat lama (houseType36Template.ts rule 05.01/06.01/06.02/11.01/
 * 11.02): luas dinding = panjang dinding tapak × tinggi − 12, tanpa
 * faktor floorCount → qty 2FL identik 1FL (114 m²) padahal lantai
 * atas punya dinding sendiri. Deduksi bukaan tetap 12 m² untuk
 * semua tipe (T54/T60/T70/T90 kurang deduksi).
 *
 * Perilaku benar:
 *  - Luas bersih dinding per lantai = kotor − deduksi jadwal bukaan
 *    (2 + 1,8×kamar + 1,4×KM + 1,25×(2+kamar)); total = per-lantai
 *    × floorCount. T36-1FL (2 kamar, 1 KM) jadwal = 12,00 persis →
 *    qty 1FL tidak berubah (114 m²).
 *  - T36-2FL default (6×6, 2 kamar, 2 KM): jadwal 13,40/lantai →
 *    dinding (126 − 13,40) × 2 = 225,20 m². (Angka 228 pada
 *    spesifikasi awal B-01 adalah aritmetika B-01-saja dengan
 *    deduksi 12/lantai; gabungan B-01+B-02 = 225,20.)
 *  - Plester/acian = bersih × 2 sisi; cat interior = bersih × 1,35;
 *    cat eksterior = (keliling luar × tinggi − 6) × lantai.
 *  - T54 (3 kamar, 1 KM) deduksi 15,05; T90 (4 kamar, 2 KM) 19,50.
 *
 * Jalankan: npx --yes tsx src/test/wallFloorScalingB01.test.ts
 */
import { HOUSE_TYPE_36_WORK_ITEMS } from '../data/buildingTemplates/templates/houseType36Template';
import { parametricVolumeEngine } from '../engine/parametricVolumeEngine/parametricVolumeEngine';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ GAGAL: ${name} ${detail}`); }
}
function near(a: number, b: number, eps = 0.01) { return Math.abs(a - b) <= eps; }

const item = (wbs: string) => HOUSE_TYPE_36_WORK_ITEMS.find((i) => i.wbsCode === wbs)!;
const qty = (wbs: string, params: Record<string, unknown>) =>
  item(wbs).quantityRule(params as any, {} as any).quantity;

// --- 1FL tidak berubah (jadwal 2 kamar/1 KM = 12,00 persis) ---
const p1 = { buildingWidth: 6, buildingLength: 6, floorCount: 1, bedroomCount: 2, bathroomCount: 1 };
check('05.01 T36-1FL tetap 114 m²', near(qty('05.01', p1), 114), String(qty('05.01', p1)));
check('06.01 T36-1FL tetap 228 m²', near(qty('06.01', p1), 228), String(qty('06.01', p1)));
check('06.02 T36-1FL tetap 228 m²', near(qty('06.02', p1), 228), String(qty('06.02', p1)));
check('11.01 T36-1FL tetap 153,90 m²', near(qty('11.01', p1), 153.9), String(qty('11.01', p1)));
check('11.02 T36-1FL tetap 78 m²', near(qty('11.02', p1), 78), String(qty('11.02', p1)));

// --- 2FL berskala (jadwal 2 kamar/2 KM = 13,40 per lantai) ---
const p2 = { buildingWidth: 6, buildingLength: 6, floorCount: 2, bedroomCount: 2, bathroomCount: 2 };
check('05.01 T36-2FL = 225,20 m² (bukan 114)', near(qty('05.01', p2), 225.2), String(qty('05.01', p2)));
check('06.01 T36-2FL = 450,40 m²', near(qty('06.01', p2), 450.4), String(qty('06.01', p2)));
check('06.02 T36-2FL = 450,40 m²', near(qty('06.02', p2), 450.4), String(qty('06.02', p2)));
check('11.01 T36-2FL = 304,02 m²', near(qty('11.01', p2), 304.02), String(qty('11.01', p2)));
check('11.02 T36-2FL = 156 m²', near(qty('11.02', p2), 156), String(qty('11.02', p2)));
check('05.01 2FL > 1FL (berskala lantai)', qty('05.01', p2) > qty('05.01', p1) * 1.9);

// --- B-02: deduksi mengikuti jadwal kamar/KM ---
// T54: 6×9 → panjang dinding 2×15 + 9 + 4,5 = 43,5 m; kotor 152,25;
// jadwal (3 kamar, 1 KM) = 15,05 → bersih 137,20.
const p54 = { buildingWidth: 6, buildingLength: 9, floorCount: 1, bedroomCount: 3, bathroomCount: 1 };
check('05.01 T54 deduksi 15,05 → 137,20 m²', near(qty('05.01', p54), 137.2), String(qty('05.01', p54)));
// T90: 9×10 → panjang 2×19 + 13,5 + 5 = 56,5 m; kotor 197,75;
// jadwal (4 kamar, 2 KM) = 19,50/lantai → (197,75 − 19,50) × 2 = 356,50.
const p90 = { buildingWidth: 9, buildingLength: 10, floorCount: 2, bedroomCount: 4, bathroomCount: 2 };
check('05.01 T90-2FL deduksi 19,50/lantai → 356,50 m²', near(qty('05.01', p90), 356.5), String(qty('05.01', p90)));
// Tanpa parameter kamar/KM (mis. ruko): default jadwal 12,00.
const pRuko = { buildingWidth: 4.5, buildingLength: 12, floorCount: 2 };
const panjangRuko = 2 * (4.5 + 12) + 1.5 * 4.5 + 0.5 * 12;
check('05.01 ruko tanpa kamar/KM → deduksi default 12/lantai',
  near(qty('05.01', pRuko), (panjangRuko * 3.5 - 12) * 2), String(qty('05.01', pRuko)));

// --- Engine parametrik (jalur chat): qty dinding 2FL berskala ---
const calc2 = parametricVolumeEngine.calculate({ templateId: 'template-house-type-36-two-floor', parameters: {} });
const dinding2 = calc2.items.find((i) => i.wbsCode === '05.01');
check('engine T36-2FL memuat item dinding 05.01', !!dinding2);
if (dinding2) {
  check('engine T36-2FL qty dinding 225,20', near(dinding2.volume, 225.2), String(dinding2.volume));
}
const plester2 = calc2.items.find((i) => i.wbsCode === '06.01');
if (plester2) {
  check('engine T36-2FL qty plester 450,40', near(plester2.volume, 450.4), String(plester2.volume));
}
const calc1 = parametricVolumeEngine.calculate({ templateId: 'template-house-type-36-single-floor', parameters: {} });
const dinding1 = calc1.items.find((i) => i.wbsCode === '05.01');
if (dinding1) {
  check('engine T36-1FL qty dinding tetap 114', near(dinding1.volume, 114), String(dinding1.volume));
}

console.log(`\nwallFloorScalingB01: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
