/**
 * AUDIT AREA B (2026-12-02) — status generate untuk volume INVALID.
 *
 * Temuan B-07: komponen template dengan formula rusak (variabel tak
 * dikenal, bagi nol, sqrt negatif — lazim pada template kustom
 * pengguna) menghasilkan volume INVALID yang dinolkan per item
 * (catatan item menandainya), tetapi generationStatus hasil tetap
 * COMPLETE dan total parsial tampil sebagai total lengkap.
 *
 * Perilaku benar:
 *  1. Ada item bervolume INVALID -> generationStatus
 *     'PARTIAL_INVALID_VOLUME' (bukan COMPLETE) dan
 *     invalidVolumeItemCount menghitung itemnya.
 *  2. Template resmi pada parameter default tetap COMPLETE dengan
 *     invalidVolumeItemCount 0 (tidak ada regresi katalog).
 *  3. Konfigurator menampilkan peringatan volume invalid pada
 *     pratinjau (penerapan tetap boleh; item membawa catatan INVALID).
 *
 * Jalankan: npx --yes tsx src/test/templateInvalidVolumeStatus.test.ts
 */
import { readFileSync } from 'fs';
import { RabTemplateService } from '../services/rabTemplateService';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ GAGAL: ${name} ${detail}`); }
}

const svc = RabTemplateService.getInstance();
const bad: any = {
  name: 'Probe Formula Rusak', description: 'x', category: 'RUMAH_TINGGAL',
  parameters: [{ id: 'p1', key: 'building_area', label: 'Luas', type: 'NUMBER', defaultValue: 36, required: true, min: 1 }],
  components: [
    { id: 'c1', name: 'Item Var Tak Dikenal', category: '01', unit: 'm2', calculationRule: 'variabel_hantu * 2', variables: [], unitPrice: 100000, detailLevel: 'STANDARD' },
    { id: 'c2', name: 'Item Bagi Nol', category: '01', unit: 'm2', calculationRule: 'building_area / (building_area - building_area)', variables: ['building_area'], unitPrice: 100000, detailLevel: 'STANDARD' },
    { id: 'c3', name: 'Item Normal', category: '01', unit: 'm2', calculationRule: 'building_area * 1.5', variables: ['building_area'], unitPrice: 100000, detailLevel: 'STANDARD' },
  ],
};
const saved = svc.saveCustomTemplate(bad);
const r: any = svc.generateRabFromTemplate(saved, {});
check('formula rusak -> generationStatus PARTIAL_INVALID_VOLUME', r.generationStatus === 'PARTIAL_INVALID_VOLUME', String(r.generationStatus));
check('invalidVolumeItemCount = 2', r.invalidVolumeItemCount === 2, String(r.invalidVolumeItemCount));
check('item normal tetap terhitung (total 5.400.000)', r.totalEstimate === 5400000, String(r.totalEstimate));
svc.deleteCustomTemplate(saved.id);

const t36 = svc.getTemplateById('HOUSE-T36-1FL')!;
const ok: any = svc.generateRabFromTemplate(t36, {});
check('template resmi default tetap COMPLETE', ok.generationStatus === 'COMPLETE', String(ok.generationStatus));
check('template resmi invalidVolumeItemCount 0', ok.invalidVolumeItemCount === 0, String(ok.invalidVolumeItemCount));

const configurator = readFileSync('src/components/templates/UniversalTemplateConfigurator.tsx', 'utf8');
check('konfigurator memperingatkan volume invalid pada pratinjau',
  configurator.includes('PARTIAL_INVALID_VOLUME'));

console.log(`\ntemplateInvalidVolumeStatus: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
