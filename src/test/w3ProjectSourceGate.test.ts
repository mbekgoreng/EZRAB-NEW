// W3 audit regresi (2026-12-01) — project-source: mapper, renderer,
// gerbang validasi dokumen, dan konteks AI AHSP.
// Harness: tsx polos dari root repo (localStorage palsu di bawah).
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

import { mapAhspRows } from '../document-engine/integrations/ahspIntegration';
import { mapEquipmentRows } from '../document-engine/integrations/equipmentIntegration';
import { renderDocument } from '../document-engine/renderer';
import { buildDocumentData } from '../document-engine/documentData';
import { readFileSync } from 'node:fs';
import { validateDocument, validateDocumentAgainstTemplate } from '../document-engine/validationEngine';
import { ProjectDataRepository } from '../project-data/repository';
import { getSourceStatus } from '../document-engine/requirementEngine';
import { getDocumentDefinition } from '../document-engine/registry';
import { EMPTY_MASTER_DATA } from '../document-engine/types';
import { adaptAhspData } from '../services/unifiedProjectContext';
import type { ProjectAhspItem, ProjectEquipment, ProjectJsaItem, ProjectPersonnel, ProjectRkkData } from '../project-data/types';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name} ${detail}`); }
};

const base = { id: 'x', projectId: 'P1', createdAt: '', updatedAt: '' };

// --- AHSP mapper: harga parsial/nol bukan harga final ---
const zero = mapAhspRows([{ ...base, ahspCode: 'Z.1', description: 'Nol', unit: 'm3', coefficients: 1, materialCost: 0, laborCost: 0, equipmentCost: 0 } as ProjectAhspItem])[0] as any;
check('AHSP semua-nol -> unitPrice null (bukan Rp0 final)', zero.unitPrice === null && zero.amount === null, JSON.stringify(zero));

const partial = mapAhspRows([{ ...base, ahspCode: 'Z.2', description: 'Parsial', unit: 'm3', coefficients: 1, materialCost: 500000, laborCost: 0, equipmentCost: 0, pricingStatus: 'PARTIAL', missingComponents: 2, totalComponents: 5 } as ProjectAhspItem])[0] as any;
check('AHSP PARTIAL -> unitPrice null (jumlah parsial bukan harga final)', partial.unitPrice === null, JSON.stringify(partial));

const full = mapAhspRows([{ ...base, ahspCode: 'Z.3', description: 'Penuh', unit: 'm3', coefficients: 2, materialCost: 100000, laborCost: 50000, equipmentCost: 25000, pricingStatus: 'FULL' } as ProjectAhspItem])[0] as any;
check('AHSP FULL -> jumlah komponen', full.unitPrice === 175000 && full.amount === 350000, JSON.stringify(full));

const neg = mapAhspRows([{ ...base, ahspCode: 'Z.4', description: 'Negatif', unit: 'm3', coefficients: 1, materialCost: -50000, laborCost: 80000, equipmentCost: 0 } as ProjectAhspItem])[0] as any;
check('AHSP komponen negatif tidak mengurangi harga', neg.unitPrice === 80000, JSON.stringify(neg));

// --- Equipment mapper: tanpa fabrikasi ---
const eq = mapEquipmentRows([{ ...base, name: 'Excavator' } as ProjectEquipment])[0] as any;
check('Peralatan tanpa isian -> availability tidak dikarang', eq.availability === undefined, JSON.stringify(eq));
check('Peralatan tanpa isian -> condition tidak dikarang', eq.condition === undefined, JSON.stringify(eq));
check('Peralatan tanpa isian -> quantity tidak dikarang', eq.quantity === undefined, JSON.stringify(eq));
const eqFull = mapEquipmentRows([{ ...base, name: 'Crane', quantity: 3, condition: 'Sedang', owner: 'Sewa', capacity: '10 Ton' } as ProjectEquipment])[0] as any;
check('Peralatan terisi -> nilai user dipertahankan', eqFull.quantity === 3 && eqFull.condition === 'Sedang' && eqFull.ownership === 'Sewa' && eqFull.specification === '10 Ton', JSON.stringify(eqFull));

// --- Renderer: Daftar Alat & Personil memuat keduanya ---
const master = { ...EMPTY_MASTER_DATA, projectName: 'Proyek Uji', projectNumber: 'P1', director: 'Direktur Uji', companyName: 'PT Uji' };
const pers = [{ ...base, name: 'Budi', position: 'PM', qualification: 'S1 Sipil', experience: '7 Tahun', responsibility: 'Koordinasi lapangan' }] as ProjectPersonnel[];
const equip = [{ ...base, name: 'Excavator PC200', type: 'PC200', quantity: 2, capacity: '0.9 m3', condition: 'Baik', owner: 'Sewa' }] as ProjectEquipment[];
const ctxBoth = { master, projectPersonnel: pers, projectEquipment: equip, projectJsa: [], projectRkk: [], projectAhspItems: [], rabItems: [], scheduleTasks: [] } as any;
const renderedBoth = renderDocument(getDocumentDefinition('personnel-list')!, buildDocumentData(getDocumentDefinition('personnel-list')!, ctxBoth));
const names = renderedBoth.tables.map((r: any) => r.name);
check('Daftar Alat & Personil memuat personil DAN peralatan', names.includes('Budi') && names.includes('Excavator PC200'), JSON.stringify(names));
const equipRow = renderedBoth.tables.find((r: any) => r.name === 'Excavator PC200') as any;
check('Baris peralatan terpetakan ke kolom bersama', equipRow.position === 'PC200' && equipRow.quantity === 2 && equipRow.experience === 'Baik', JSON.stringify(equipRow));
check('Kolom tanggung jawab personil ada', renderedBoth.tableColumns.some(c => c.key === 'responsibility'));
check('Kolom status kepemilikan alat ada + terisi', renderedBoth.tableColumns.some(c => c.key === 'ownership') && equipRow.ownership === 'Sewa', JSON.stringify(equipRow));

// --- Renderer: kolom JSA APD/PIC & RKK prosedur ---
const jsa = [{ ...base, activity: 'Galian', hazard: 'Longsor', risk: 'Tinggi', control: 'Turap', responsiblePerson: 'Mandor', ppe: 'Helm, Rompi' }] as ProjectJsaItem[];
const renderedJsa = renderDocument(getDocumentDefinition('jsa')!, buildDocumentData(getDocumentDefinition('jsa')!, { ...ctxBoth, projectJsa: jsa }));
check('JSA render memuat kolom APD & penanggung jawab', renderedJsa.tableColumns.some(c => c.key === 'ppe') && renderedJsa.tableColumns.some(c => c.key === 'responsible'));
const rkk = [{ ...base, organization: 'UKK', hsePersonnel: 'Ahli K3', safetyObjectives: 'Zero accident', riskControls: 'Safety net', procedures: 'Evakuasi gempa' }] as ProjectRkkData[];
const renderedRkk = renderDocument(getDocumentDefinition('rkk')!, buildDocumentData(getDocumentDefinition('rkk')!, { ...ctxBoth, projectRkk: rkk }));
check('RKK render memuat kolom prosedur tanggap darurat', renderedRkk.tableColumns.some(c => c.key === 'procedures'));

// --- Gerbang validasi (pin perilaku benar yang sudah ada) ---
const ctxEmpty = { master, projectPersonnel: [], projectEquipment: [], projectJsa: [], projectRkk: [], projectAhspItems: [], rabItems: [], scheduleTasks: [] } as any;
const userVals = { 'signatory.name': 'Direktur Uji', 'signatory.position': 'Direktur Utama' };
const vJsa = validateDocument(getDocumentDefinition('jsa')!, buildDocumentData(getDocumentDefinition('jsa')!, ctxEmpty), ctxEmpty, userVals);
check('Gerbang: JSA kosong terblokir', !vJsa.valid && vJsa.errorSources.some(s => s.source === 'jsa'), JSON.stringify(vJsa.errors));
const rkkOrgOnly = [{ ...base, organization: 'UKK', hsePersonnel: 'Budi' }] as ProjectRkkData[];
const ctxRkkOrg = { ...ctxEmpty, projectRkk: rkkOrgOnly };
const vRkkOrg = validateDocument(getDocumentDefinition('rkk')!, buildDocumentData(getDocumentDefinition('rkk')!, ctxRkkOrg), ctxRkkOrg, userVals);
check('Gerbang: RKK org-only terblokir (m-04)', !vRkkOrg.valid, JSON.stringify(vRkkOrg.errors));
const ctxJsaOk = { ...ctxEmpty, projectJsa: jsa };
const vJsaOk = validateDocument(getDocumentDefinition('jsa')!, buildDocumentData(getDocumentDefinition('jsa')!, ctxJsaOk), ctxJsaOk, userVals);
check('Gerbang: JSA bermakna lolos', vJsaOk.valid, JSON.stringify(vJsaOk.errors));

// --- Konteks AI AHSP: parsial/nol -> null ---
const ctxAhsp = adaptAhspData('P1', [
  { ...base, ahspCode: 'A.1', description: 'Parsial', unit: 'm3', coefficients: 1, materialCost: 500000, laborCost: 0, equipmentCost: 0, pricingStatus: 'PARTIAL' } as ProjectAhspItem,
  { ...base, ahspCode: 'A.2', description: 'Nol', unit: 'm3', coefficients: 1, materialCost: 0, laborCost: 0, equipmentCost: 0 } as ProjectAhspItem,
  { ...base, ahspCode: 'A.3', description: 'Penuh', unit: 'm3', coefficients: 1, materialCost: 100000, laborCost: 50000, equipmentCost: 0, pricingStatus: 'FULL' } as ProjectAhspItem,
]);
check('Konteks AI: PARTIAL -> unitPrice null + status', ctxAhsp.data.items[0].unitPrice === null && ctxAhsp.data.items[0].pricingStatus === 'PARTIAL', JSON.stringify(ctxAhsp.data.items[0]));
check('Konteks AI: total nol -> unitPrice null', ctxAhsp.data.items[1].unitPrice === null, JSON.stringify(ctxAhsp.data.items[1]));
check('Konteks AI: FULL -> jumlah komponen', ctxAhsp.data.items[2].unitPrice === 150000, JSON.stringify(ctxAhsp.data.items[2]));

// --- W3-02: template ber-field tetap memeriksa sumber ---
// Regresi: sebelumnya validateDocumentAgainstTemplate pada template
// ber-field hanya memeriksa field user, sehingga jalur klik ekspor tidak
// pernah menghasilkan error sumber dan modal "Lengkapi {sumber}" tak
// terjangkau. Tes ini GAGAL melawan kode snapshot pra-perbaikan.
const tplWithFields = (documentType: string) => ({
  id: `tpl-${documentType}`,
  documentType,
  name: `Template ${documentType}`,
  description: '',
  category: 'HSE',
  source: 'EZRAB',
  fields: [{ id: 'signatory.name', label: 'Penandatangan', type: 'REQUIRED_USER' }],
}) as any;
const jsaDef = getDocumentDefinition('jsa')!;
const rkkDef = getDocumentDefinition('rkk')!;
const curveDef = getDocumentDefinition('curve-s')!;

const vtJsa = validateDocumentAgainstTemplate(tplWithFields('jsa'), jsaDef, buildDocumentData(jsaDef, ctxEmpty), ctxEmpty, userVals);
check('W3-02 template JSA + JSA kosong -> invalid + source jsa', !vtJsa.valid && (vtJsa.errorSources ?? []).some(s => s.source === 'jsa'), JSON.stringify(vtJsa.errors));
const vtRkk = validateDocumentAgainstTemplate(tplWithFields('rkk'), rkkDef, buildDocumentData(rkkDef, ctxEmpty), ctxEmpty, userVals);
check('W3-02 template RKK + RKK kosong -> invalid + source rkk', !vtRkk.valid && (vtRkk.errorSources ?? []).some(s => s.source === 'rkk'), JSON.stringify(vtRkk.errors));
const vtCurve = validateDocumentAgainstTemplate(tplWithFields('curve-s'), curveDef, buildDocumentData(curveDef, ctxEmpty), ctxEmpty, userVals);
check('W3-02 template Kurva-S tanpa jadwal -> invalid + source jadwal/kurva-s', !vtCurve.valid && (vtCurve.errorSources ?? []).some(s => ['schedule', 'kurva-s', 'curve-s'].includes(s.source)), JSON.stringify(vtCurve.errors));

// Field wajib template kosong tetap menghasilkan error field (pin perilaku).
const tplFieldKosong = { ...tplWithFields('jsa'), fields: [{ id: 'custom.note', label: 'Catatan Wajib', type: 'REQUIRED_USER' }] };
const vtField = validateDocumentAgainstTemplate(tplFieldKosong, jsaDef, buildDocumentData(jsaDef, ctxJsaOk), ctxJsaOk, userVals);
check('W3-02 field wajib kosong tetap error field', !vtField.valid && (vtField.errorSources ?? []).some(s => s.source === 'field' && s.message.includes('Catatan Wajib')), JSON.stringify(vtField.errors));

// Sumber bermakna + field terisi -> valid (gerbang tidak memblokir jalur sah).
const vtJsaOk = validateDocumentAgainstTemplate(tplWithFields('jsa'), jsaDef, buildDocumentData(jsaDef, ctxJsaOk), ctxJsaOk, userVals);
check('W3-02 template JSA + JSA bermakna -> valid', vtJsaOk.valid, JSON.stringify(vtJsaOk.errors));

// --- W3-03: personnel-list & ibpr ikut digerbangi sumbernya ---
const plDef = getDocumentDefinition('personnel-list')!;
const vPlEmpty = validateDocument(plDef, buildDocumentData(plDef, ctxEmpty), ctxEmpty, userVals);
check('W3-03 personnel-list kosong -> invalid + source personnel & equipment', !vPlEmpty.valid && (vPlEmpty.errorSources ?? []).some(s => s.source === 'personnel') && (vPlEmpty.errorSources ?? []).some(s => s.source === 'equipment'), JSON.stringify(vPlEmpty.errors));
const ctxPersOnly = { ...ctxEmpty, projectPersonnel: pers };
const vPlPers = validateDocument(plDef, buildDocumentData(plDef, ctxPersOnly), ctxPersOnly, userVals);
check('W3-03 personnel-list personil saja -> invalid equipment saja', !vPlPers.valid && (vPlPers.errorSources ?? []).some(s => s.source === 'equipment') && !(vPlPers.errorSources ?? []).some(s => s.source === 'personnel'), JSON.stringify(vPlPers.errors));
const vPlBoth = validateDocument(plDef, buildDocumentData(plDef, ctxBoth), ctxBoth, userVals);
check('W3-03 personnel-list keduanya terisi -> valid', vPlBoth.valid, JSON.stringify(vPlBoth.errors));
const vtPl = validateDocumentAgainstTemplate(tplWithFields('personnel-list'), plDef, buildDocumentData(plDef, ctxEmpty), ctxEmpty, userVals);
check('W3-02+03 template personnel-list kosong -> invalid personnel+equipment', !vtPl.valid && (vtPl.errorSources ?? []).some(s => s.source === 'personnel') && (vtPl.errorSources ?? []).some(s => s.source === 'equipment'), JSON.stringify(vtPl.errors));

const ibprDef = getDocumentDefinition('ibpr')!;
check('W3-03 registry ibpr dependencies memuat jsa + rkk', ibprDef.dependencies.includes('jsa') && ibprDef.dependencies.includes('rkk'), JSON.stringify(ibprDef.dependencies));
const ctxRkkOk = { ...ctxEmpty, projectRkk: rkk };
const vIbprNoJsa = validateDocument(ibprDef, buildDocumentData(ibprDef, ctxRkkOk), ctxRkkOk, userVals);
check('W3-03 ibpr tanpa JSA bermakna -> invalid + source jsa', !vIbprNoJsa.valid && (vIbprNoJsa.errorSources ?? []).some(s => s.source === 'jsa'), JSON.stringify(vIbprNoJsa.errors));
const ctxHseOk = { ...ctxRkkOk, projectJsa: jsa };
const vIbprOk = validateDocument(ibprDef, buildDocumentData(ibprDef, ctxHseOk), ctxHseOk, userVals);
check('W3-03 ibpr dengan JSA bermakna (+RKK bermakna) -> valid', vIbprOk.valid, JSON.stringify(vIbprOk.errors));
const vIbprNoRkk = validateDocument(ibprDef, buildDocumentData(ibprDef, ctxJsaOk), ctxJsaOk, userVals);
check('W3-03 ibpr JSA ok tapi RKK kosong -> invalid + source rkk', !vIbprNoRkk.valid && (vIbprNoRkk.errorSources ?? []).some(s => s.source === 'rkk'), JSON.stringify(vIbprNoRkk.errors));

// --- W3-14: kesiapan personil wizard dari record nyata, bukan nama PM ---
store.clear();
const wizPersonnelRepo = new ProjectDataRepository('personnel', 'P1');
const wizStatus = getSourceStatus({
  personnel: wizPersonnelRepo.list().length > 0,
  equipment: false, jsa: false, rkk: false, ahsp: false,
  boq: false, rab: false, schedule: false, curveS: false,
});
check('W3-14 repository personil kosong -> sourceStatus.personnel false', wizStatus.personnel === false);
const wizSrc = readFileSync(new URL('../components/documents/DocumentPackageWizardModal.tsx', import.meta.url), 'utf8');
check('W3-14 wizard: kesiapan personil hanya dari repository (tanpa fallback nama PM)', wizSrc.includes("personnel: new ProjectDataRepository('personnel', pid).list().length > 0,") && !wizSrc.includes('Boolean(masterData.projectManager || masterData.director)'));
check('W3-14 wizard: detail kartu menyebut jumlah record personil', wizSrc.includes('personil terdaftar') && wizSrc.includes('belum ada data personil'));

// --- W3-16: kunci repository DocumentWorkspace dari prop projectId ---
const wsSrc = readFileSync(new URL('../components/document/DocumentWorkspace.tsx', import.meta.url), 'utf8');
check('W3-16 repository dibangun dari prop projectId', wsSrc.includes('const projId = projectId ?? master.projectNumber') && wsSrc.includes('new LocalDocumentRepository(projId || undefined)'));
check("W3-16 tidak ada fallback bucket 'default' untuk kunci repository", !wsSrc.includes("|| 'default'") && !wsSrc.includes('new LocalDocumentRepository(master.projectNumber'));

console.log(`\nW3 PROJECT-SOURCE GATE: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
