/**
 * AUDIT AREA B (2026-12-02) — guard detailLevel tak dikenal.
 *
 * Temuan B-06: generateRabFromTemplate menerima detailLevel di luar
 * himpunan sah (mis. 'BASIC'/'PREMIUM' dari pemanggil JS/chat) tanpa
 * validasi; filter komponen jatuh ke perilaku "semua non-opsional"
 * sehingga tier tak dikenal menghasilkan total LEBIH BESAR dari
 * PROFESSIONAL (HOUSE-T36-1FL: 'BASIC' Rp193.433.785 > PROFESSIONAL
 * Rp177.209.889) — tier lebih rendah lebih mahal tanpa alasan.
 *
 * Perilaku benar (normalisasi di pintu engine):
 *  - 'PREMIUM' -> COMPREHENSIVE (label UI "Premium" = COMPREHENSIVE).
 *  - 'BASIC' -> STANDARD (tier terendah).
 *  - varian huruf kecil -> bentuk kanonisnya.
 *  - tak dikenal/kosong -> PROFESSIONAL (default terdokumentasi).
 * Tiga level sah tidak berubah; pin PROFESSIONAL tidak bergerak.
 *
 * Jalankan: npx --yes tsx src/test/templateDetailLevelGuard.test.ts
 */
import { RabTemplateService } from '../services/rabTemplateService';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ GAGAL: ${name} ${detail}`); }
}

const svc = RabTemplateService.getInstance();
const t36 = svc.getTemplateById('HOUSE-T36-1FL')!;
const pro = svc.generateRabFromTemplate(t36, {}, undefined, 'PROFESSIONAL');
const std = svc.generateRabFromTemplate(t36, {}, undefined, 'STANDARD');
const comp = svc.generateRabFromTemplate(t36, {}, undefined, 'COMPREHENSIVE');

const cases: Array<[string, any, string]> = [
  ['BASIC', std, 'STANDARD'],
  ['basic', std, 'STANDARD'],
  ['PREMIUM', comp, 'COMPREHENSIVE'],
  ['standard', std, 'STANDARD'],
  ['', pro, 'PROFESSIONAL'],
  ['XYZ', pro, 'PROFESSIONAL'],
];
for (const [bad, expected, levelName] of cases) {
  const r = svc.generateRabFromTemplate(t36, {}, undefined, bad as any);
  check(`detailLevel '${bad}' -> ${levelName}`,
    r.totalEstimate === expected.totalEstimate && r.itemCount === expected.itemCount && r.detailLevel === levelName,
    `total=${r.totalEstimate} items=${r.itemCount} level=${r.detailLevel} vs ${levelName} ${expected.totalEstimate}/${expected.itemCount}`);
}

check('STANDARD tetap lebih murah dari PROFESSIONAL', std.totalEstimate < pro.totalEstimate, `${std.totalEstimate} vs ${pro.totalEstimate}`);
check('COMPREHENSIVE tetap >= PROFESSIONAL', comp.totalEstimate >= pro.totalEstimate, `${comp.totalEstimate} vs ${pro.totalEstimate}`);
check('pin PROFESSIONAL HOUSE-T36-1FL tidak bergerak (177209889)', pro.totalEstimate === 177209889, String(pro.totalEstimate));

console.log(`\ntemplateDetailLevelGuard: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
