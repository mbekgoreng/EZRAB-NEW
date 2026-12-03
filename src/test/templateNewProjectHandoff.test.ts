/**
 * templateNewProjectHandoff — regresi bug owner 2026-12-01:
 * "Proyek Baru -> isi form -> pilih Template RAB -> Buat" tidak
 * membuat proyek/RAB baru (item malah masuk Premium Demo / proyek
 * aktif, klik berikutnya 0 item karena dedupe).
 *
 * Perbaikan terintegrasi (program ini + temuan M-06/M-14/M-17/m-20
 * program audit menu, satu pohon kerja):
 *   form Step 1 (buildProjectFromFormRaw)
 *   -> modal onOpenTemplateWithIdentity
 *   -> WorkspaceView pendingTemplateIdentity (hidup selama menu
 *      template-rab)
 *   -> katalog -> konfigurator (resolveTemplateTargetMode NEW,
 *      resolveInitialNewProjectName, prefillTemplateParamsFromPending)
 *   -> meta { name, buildingArea, floorCount, identity,
 *      materialOverrides }
 *   -> WorkspaceView onApplyTemplate: probe-generate dulu (0 item =
 *      proyek tidak dibuat), createProject dari identity form,
 *      generate ulang ber-id proyek baru, bulkAdd (dedupe P1),
 *      simpan pilihan material, mendarat di spreadsheet proyek baru.
 *
 * Suite ini menjalankan fungsi murni yang sama dengan jalur live
 * (pendingNewProject + RabTemplateService + partitionExactDuplicates
 * ASLI dari ProjectContext) dan mencerminkan semantik store
 * ProjectContext (createProject: id PRJ-YYYYMM-XXXX, overhead/profit
 * 0, proyek baru menjadi aktif; bulkAddRabItems: gerbang eksistensi
 * + dedupe) serta resolusi identitas inline WorkspaceView
 * (WorkspaceView.tsx onApplyTemplate cabang NEW). Komponen React
 * tidak dirender (konvensi suite tsx repo ini) — plumbing React
 * dipin struktural di bagian F; verifikasi klik live tetap milik
 * owner di Preview.
 *
 * Jalankan: npx --yes tsx src/test/templateNewProjectHandoff.test.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import {
  buildProjectFromFormRaw,
  prefillTemplateParamsFromPending,
  resolveInitialNewProjectName,
  resolveTemplateTargetMode,
  type NewProjectFormRaw,
} from '../services/pendingNewProject';
import { syncProjectIdentity } from '../lib/projectIdentity';
import { RabTemplateService } from '../services/rabTemplateService';
import {
  adjustmentsToNewProjectConfig,
  applyWasteToItems,
  type TemplateQuoteAdjustments,
} from '../services/templateApplyQuote';
import { templateCategoryToBuildingType } from '../services/rabTemplateCatalogAdapter';
import { partitionExactDuplicates } from '../context/ProjectContext';
import { paths, routeForMenu } from '../routing/routes';
import type { Project, RabItem } from '../types';
import type { RabTemplate } from '../types/rabTemplate';
import type { TemplateApplyNewProjectMeta } from '../components/templates/UniversalTemplateConfigurator';

let passes = 0;
let failures = 0;
const check = (name: string, cond: boolean, detail?: string) => {
  if (cond) {
    passes++;
    console.log(`✓ ${name}`);
  } else {
    failures++;
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const tplService = RabTemplateService.getInstance();
const t36_2fl = tplService.getTemplateById('HOUSE-T36-2FL');
const t36_1fl = tplService.getTemplateById('HOUSE-T36-1FL');
if (!t36_2fl || !t36_1fl) {
  console.error('Template HOUSE-T36-2FL / HOUSE-T36-1FL tidak ditemukan — suite tidak bisa jalan.');
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Cermin store ProjectContext (semantik terdokumentasi, bukan React) */
/* ------------------------------------------------------------------ */

interface MirrorStore {
  projects: Project[];
  itemsByProject: Map<string, RabItem[]>;
  currentProjectId: string | null;
}

const DEMO_ID = 'PRJ-DEMO-PREMIUM-01';

function seedPreviewStore(): MirrorStore {
  // Keadaan Preview baru owner: localStorage kosong -> hanya Premium
  // Demo terinjeksi, belum ada proyek aktif.
  const demo = {
    id: DEMO_ID,
    name: 'Premium Demo',
    buildingType: 'Rumah Tinggal',
    status: 'draft',
  } as Project;
  return {
    projects: [demo],
    itemsByProject: new Map([[DEMO_ID, []]]),
    currentProjectId: null,
  };
}

/** Cermin createProject (ProjectContext: fallback jujur M-04 + sync identitas M-01). */
function mirrorCreateProject(store: MirrorStore, projectData: Partial<Project>): Project {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  const { id: _ignoredId, ...restData } = projectData;
  let newId = projectData.id || `PRJ-${yearMonth}-${randomSuffix}`;
  while (store.projects.some((p) => p.id === newId)) {
    newId = `PRJ-${yearMonth}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
  }
  const prefix = `PRJ-${now.getFullYear()}-`;
  const maxSuffix = store.projects.reduce((max, p) => {
    const m = (p.projectNumber || '').match(new RegExp(`^${prefix}(\\d+)$`));
    return m ? Math.max(max, parseInt(m[1], 10)) : max;
  }, 0);
  const base = {
    name: projectData.name || 'Proyek Konstruksi Baru',
    client: projectData.clientName || projectData.client || '',
    clientName: projectData.clientName || projectData.client || '',
    location: projectData.location || '',
    buildingType: projectData.buildingType || 'Rumah Tinggal',
    status: projectData.status || 'draft',
    pricingMode: 'LIVE_MASTER_PRICE',
    creationMethod: projectData.creationMethod || 'manual',
    progress: 0,
    totalRab: 0,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    itemsCount: 0,
    sections: [],
    costSummary: {
      directCost: 0,
      overheadPercent: 0,
      overheadAmount: 0,
      profitPercent: 0,
      profitAmount: 0,
      contingencyPercent: 0,
      contingencyAmount: 0,
      directorMarkupPercent: 0,
      directorMarkupNominal: 0,
      directorMarkupTotal: 0,
      showMarkupToEditor: false,
      showMarkupToClient: false,
      subtotalBeforeTax: 0,
      taxPercent: 11,
      taxAmount: 0,
      grandTotal: 0,
      costPerM2: 0,
    },
    ...restData,
  } as Project;
  const newProj = {
    ...syncProjectIdentity(base as unknown as Record<string, unknown>, projectData as Record<string, unknown>),
    id: newId,
    projectNumber: `${prefix}${String(maxSuffix + 1).padStart(4, '0')}`,
  } as Project;
  store.projects = [newProj, ...store.projects];
  store.currentProjectId = newId;
  if (!store.itemsByProject.has(newId)) store.itemsByProject.set(newId, []);
  return newProj;
}

/** Cermin updateProject (merge parsial + updatedAt). */
function mirrorUpdateProject(store: MirrorStore, id: string, patch: Partial<Project>) {
  store.projects = store.projects.map((p) =>
    p.id === id ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p,
  );
}

/** Cermin bulkAddRabItems: gerbang eksistensi + dedupe P1 asli. */
function mirrorBulkAdd(
  store: MirrorStore,
  items: RabItem[],
  projectId: string,
): { inserted: number; skipped: number } {
  if (!store.projects.some((p) => p.id === projectId)) return { inserted: 0, skipped: 0 };
  const existing = store.itemsByProject.get(projectId) ?? [];
  const { inserted, skipped } = partitionExactDuplicates(existing, items);
  store.itemsByProject.set(projectId, [...existing, ...inserted]);
  return { inserted: inserted.length, skipped: skipped.length };
}

/**
 * Cermin meta cabang NEW konfigurator (handleConfirm M-14/M-17):
 * nama dari input (kosong diblokir validasi di UI), luas hanya dari
 * parameter luas > 0 (road_length bukan luas; tanpa parameter luas
 * -> undefined, tidak dikarang), identitas form menang untuk
 * luas/lantai bila terisi.
 */
function buildMetaLikeConfigurator(
  params: Record<string, any>,
  newProjectName: string,
  identity: Partial<Project> | null | undefined,
  materialOverrides?: Record<string, string>,
): TemplateApplyNewProjectMeta {
  const buildingAreaParam = Number(params['building_area']);
  const pavingAreaParam = Number(params['paving_area']);
  const areaFromParams =
    buildingAreaParam > 0 ? buildingAreaParam : pavingAreaParam > 0 ? pavingAreaParam : undefined;
  const numFloorsParam = Number(params['num_floors']);
  const totalFloorsParam = Number(params['total_floors']);
  const floorsFromParams = numFloorsParam > 0 ? numFloorsParam : totalFloorsParam > 0 ? totalFloorsParam : 1;
  return {
    name: newProjectName.trim(),
    buildingArea:
      identity?.buildingArea && identity.buildingArea > 0 ? identity.buildingArea : areaFromParams,
    floorCount: identity?.floorCount ?? floorsFromParams,
    identity: identity ?? undefined,
    materialOverrides,
  };
}

/** Cermin resolusi identitas createProject cabang NEW WorkspaceView. */
function resolveIdentityLikeWorkspaceView(
  meta: TemplateApplyNewProjectMeta,
  template: RabTemplate,
  adjustments?: TemplateQuoteAdjustments,
): Partial<Project> {
  const identity = meta.identity;
  const newProjectConfig = adjustments ? adjustmentsToNewProjectConfig(adjustments) : null;
  return {
    name: meta.name || template.name,
    buildingType: identity?.buildingType || templateCategoryToBuildingType(template.category),
    buildingArea:
      identity?.buildingArea && identity.buildingArea > 0 ? identity.buildingArea : meta.buildingArea,
    landArea: identity?.landArea,
    floorCount: identity?.floorCount ?? meta.floorCount ?? 1,
    client: identity?.client,
    clientName: identity?.clientName,
    location: identity?.location,
    estimatedBudget: identity?.estimatedBudget,
    startDate: identity?.startDate,
    notes: identity?.notes,
    creationMethod: 'template',
    status: 'draft',
    ...(newProjectConfig
      ? {
          overheadPercent: newProjectConfig.overheadPercent,
          profitPercent: newProjectConfig.profitPercent,
          ppnEnabled: newProjectConfig.ppnEnabled,
          ppnPercent: newProjectConfig.taxPercent,
        }
      : {}),
  };
}

/** Cermin onApplyTemplate WorkspaceView terintegrasi. */
function applyLikeWorkspaceView(
  store: MirrorStore,
  args: {
    template: RabTemplate;
    params: Record<string, any>;
    targetProjectId?: string;
    newProjectMeta?: TemplateApplyNewProjectMeta;
    adjustments?: TemplateQuoteAdjustments;
  },
) {
  const meta: TemplateApplyNewProjectMeta = args.newProjectMeta ?? {};
  const applyItems = (projectId: string, generatedItems: RabItem[]) => {
    const itemsToAdd = args.adjustments
      ? applyWasteToItems(generatedItems, args.adjustments.wastePercent).items
      : generatedItems;
    return mirrorBulkAdd(store, itemsToAdd, projectId);
  };
  const saveMaterialSelections = (projectId: string, createdProject?: Project) => {
    const materialOverrides = meta.materialOverrides;
    if (!materialOverrides || Object.keys(materialOverrides).length === 0) return;
    const targetProject = createdProject ?? store.projects.find((p) => p.id === projectId);
    mirrorUpdateProject(store, projectId, {
      parameters: {
        ...((targetProject as any)?.parameters || {}),
        materialSpecSelections: materialOverrides,
      },
    } as Partial<Project>);
  };

  if (!args.targetProjectId) {
    // Probe dulu tanpa proyek: 0 item = proyek tidak dibuat.
    const probe = tplService.generateRabFromTemplate(args.template, args.params, undefined, 'PROFESSIONAL', []);
    if (!probe.items || probe.items.length === 0) {
      return {
        projectId: '',
        projectName: '',
        createdNewProject: false,
        inserted: 0,
        skipped: 0,
        generatedCount: 0,
        totalEstimate: 0,
        navigated: false,
        probeCount: 0,
      };
    }
    const newProj = mirrorCreateProject(
      store,
      resolveIdentityLikeWorkspaceView(meta, args.template, args.adjustments),
    );
    const result = tplService.generateRabFromTemplate(args.template, args.params, newProj.id, 'PROFESSIONAL', []);
    const { inserted, skipped } = applyItems(
      newProj.id,
      result.items.length > 0 ? result.items : probe.items,
    );
    saveMaterialSelections(newProj.id, newProj);
    return {
      projectId: newProj.id,
      projectName: newProj.name,
      createdNewProject: true,
      inserted,
      skipped,
      generatedCount: result.items.length,
      totalEstimate: result.totalEstimate,
      navigated: true,
      probeCount: probe.items.length,
    };
  }

  const effectiveProjectId = args.targetProjectId;
  const appliedProjectName =
    store.projects.find((p) => p.id === effectiveProjectId)?.name ?? 'Proyek';
  const result = tplService.generateRabFromTemplate(args.template, args.params, effectiveProjectId, 'PROFESSIONAL', []);
  if (!result.items || result.items.length === 0) {
    return {
      projectId: effectiveProjectId,
      projectName: appliedProjectName,
      createdNewProject: false,
      inserted: 0,
      skipped: 0,
      generatedCount: 0,
      totalEstimate: 0,
      navigated: false,
      probeCount: 0,
    };
  }
  const { inserted, skipped } = applyItems(effectiveProjectId, result.items);
  saveMaterialSelections(effectiveProjectId);
  return {
    projectId: effectiveProjectId,
    projectName: appliedProjectName,
    createdNewProject: false,
    inserted,
    skipped,
    generatedCount: result.items.length,
    totalEstimate: result.totalEstimate,
    navigated: true,
    probeCount: result.items.length,
  };
}

/** Cermin keputusan handleConfirm konfigurator (fungsi asli). */
function confirmLikeConfigurator(args: {
  template: RabTemplate;
  pending: Partial<Project> | null;
  currentProject: Project | null;
  projects: Project[];
  forceMode?: 'CURRENT' | 'EXISTING' | 'NEW';
  editedName?: string;
  paramOverrides?: Record<string, any>;
  materialOverrides?: Record<string, string>;
}) {
  const mode =
    args.forceMode ??
    resolveTemplateTargetMode(args.pending, args.currentProject, args.projects);
  const name =
    args.editedName ??
    resolveInitialNewProjectName(args.pending, args.currentProject, args.template.name);
  const defaults: Record<string, any> = {};
  for (const p of args.template.parameters) {
    defaults[p.key] = p.defaultValue !== undefined ? p.defaultValue : '';
  }
  const params = {
    ...defaults,
    ...prefillTemplateParamsFromPending(args.template, args.pending),
    ...(args.paramOverrides ?? {}),
  };
  if (mode === 'CURRENT') {
    return {
      mode,
      params,
      targetProjectId: args.currentProject?.id,
      newProjectMeta: { materialOverrides: args.materialOverrides } as TemplateApplyNewProjectMeta,
    };
  }
  if (mode === 'EXISTING') {
    const selectedProjectId = args.currentProject ? args.currentProject.id : args.projects[0]?.id || '';
    return {
      mode,
      params,
      targetProjectId: selectedProjectId,
      newProjectMeta: { materialOverrides: args.materialOverrides } as TemplateApplyNewProjectMeta,
    };
  }
  return {
    mode,
    params,
    targetProjectId: undefined,
    newProjectMeta: buildMetaLikeConfigurator(params, name, args.pending, args.materialOverrides),
  };
}

/* ------------------------------------------------------------------ */
/* A — Snapshot form Step 1                                            */
/* ------------------------------------------------------------------ */
console.log('== A — Snapshot identitas form ==');

const FULL_RAW: NewProjectFormRaw = {
  name: 'Rumah Uji',
  client: 'Budi',
  location: 'Malang',
  buildingType: 'Rumah Tinggal',
  buildingArea: '120',
  landArea: '200',
  floorCount: '2',
  estimatedBudgetDigits: '850000000',
  startDate: '2026-12-15',
  notes: 'Catatan uji',
};

const pending = buildProjectFromFormRaw(FULL_RAW, 'template');
check(
  'A.1 snapshot form lengkap: nama/klien/lokasi/luas/lahan/lantai/budget terbawa',
  pending.name === 'Rumah Uji' &&
    pending.client === 'Budi' &&
    pending.clientName === 'Budi' &&
    pending.location === 'Malang' &&
    pending.buildingArea === 120 &&
    pending.landArea === 200 &&
    pending.floorCount === 2 &&
    pending.estimatedBudget === 850000000 &&
    pending.startDate === '2026-12-15' &&
    pending.notes === 'Catatan uji' &&
    pending.creationMethod === 'template' &&
    pending.status === 'draft',
  JSON.stringify(pending),
);

const sparse = buildProjectFromFormRaw(
  { ...FULL_RAW, client: '', location: '', landArea: '', notes: '', startDate: '' },
  'template',
);

// Kartu DED RAB AI (wizard cara susun RAB): jalur ded_ai membawa
// identitas form yang sama persis, dengan creationMethod 'ded_ai'
// (proyek dibuat langsung lalu menu DED AI dibuka untuk proyek itu).
const dedPending = buildProjectFromFormRaw(FULL_RAW, 'ded_ai');
check(
  'A.3 jalur DED AI: identitas form terbawa + creationMethod ded_ai',
  dedPending.name === 'Rumah Uji' &&
    dedPending.buildingArea === 120 &&
    dedPending.floorCount === 2 &&
    dedPending.creationMethod === 'ded_ai' &&
    dedPending.status === 'draft',
  JSON.stringify(dedPending),
);
check(
  'A.2 field opsional kosong: tidak ditulis sama sekali (M-04 — tanpa fallback karangan)',
  !('client' in sparse) &&
    !('clientName' in sparse) &&
    !('location' in sparse) &&
    !('landArea' in sparse) &&
    !('notes' in sparse) &&
    !('startDate' in sparse),
  JSON.stringify(sparse),
);

/* ------------------------------------------------------------------ */
/* B — Resolusi target konfigurator                                    */
/* ------------------------------------------------------------------ */
console.log('== B — Resolusi target ==');

const demoOnly = [{ id: DEMO_ID }];
check(
  'B.1 konteks proyek-baru + hanya Premium Demo + tanpa proyek aktif -> NEW (kasus bug owner)',
  resolveTemplateTargetMode(pending, null, demoOnly) === 'NEW',
);
check(
  'B.2 konteks proyek-baru + ada proyek aktif -> tetap NEW',
  resolveTemplateTargetMode(pending, { id: 'PRJ-AKTIF' }, demoOnly) === 'NEW',
);
check(
  'B.3 tanpa konteks + proyek aktif -> CURRENT (katalog mandiri tidak berubah)',
  resolveTemplateTargetMode(null, { id: 'PRJ-AKTIF' }, demoOnly) === 'CURRENT',
);
check(
  'B.4 tanpa konteks + hanya proyek terdaftar -> EXISTING (katalog mandiri tidak berubah)',
  resolveTemplateTargetMode(null, null, demoOnly) === 'EXISTING',
);
check(
  'B.5 tanpa konteks + tidak ada proyek -> NEW',
  resolveTemplateTargetMode(null, null, []) === 'NEW',
);

/* ------------------------------------------------------------------ */
/* C — Nama awal + isi-awal parameter                                 */
/* ------------------------------------------------------------------ */
console.log('== C — Nama + parameter terisi dari form ==');

const initialName = resolveInitialNewProjectName(pending, null, t36_2fl.name);
check(
  'C.1 nama proyek baru = nama form, bukan "<Template> - Proyek Baru"',
  initialName === 'Rumah Uji' && initialName !== `${t36_2fl.name} - Proyek Baru`,
  initialName,
);
check(
  'C.2 tanpa konteks nama awal tetap pola lama',
  resolveInitialNewProjectName(null, null, t36_2fl.name) === `${t36_2fl.name} - Proyek Baru` &&
    resolveInitialNewProjectName(null, { name: 'Proyek Lama' }, t36_2fl.name) ===
      'Proyek Lama - Estimasi Baru',
);

const prefill = prefillTemplateParamsFromPending(t36_2fl, pending);
check(
  'C.3 parameter T36-2FL terisi dari form: building_area=120, num_floors=2',
  prefill['building_area'] === 120 && prefill['num_floors'] === 2,
  JSON.stringify(prefill),
);

const noAreaTemplate = tplService
  .getAllTemplates()
  .find((t) => !t.parameters.some((p) => p.key === 'building_area'));
check(
  'C.4 template tanpa building_area tidak menerima override luas',
  !!noAreaTemplate &&
    !('building_area' in prefillTemplateParamsFromPending(noAreaTemplate, pending)),
  noAreaTemplate?.id,
);

/* ------------------------------------------------------------------ */
/* D — Identitas proyek yang dibuat (resolusi terintegrasi)           */
/* ------------------------------------------------------------------ */
console.log('== D — Identitas proyek hasil penerapan ==');

const metaFromForm = buildMetaLikeConfigurator(
  { building_area: 120, num_floors: 2 },
  'Rumah Uji',
  pending,
);
const identity = resolveIdentityLikeWorkspaceView(metaFromForm, t36_2fl);
check(
  'D.1 identitas = form persis (nama/jenis/luas/lahan/lantai/klien/lokasi/budget)',
  identity.name === 'Rumah Uji' &&
    identity.buildingType === 'Rumah Tinggal' &&
    identity.buildingArea === 120 &&
    identity.landArea === 200 &&
    identity.floorCount === 2 &&
    identity.client === 'Budi' &&
    identity.location === 'Malang' &&
    identity.estimatedBudget === 850000000 &&
    identity.creationMethod === 'template' &&
    identity.status === 'draft',
  JSON.stringify(identity),
);

// Divergensi desain terintegrasi (M-14): identitas form menang atas
// editan parameter luas/lantai di konfigurator untuk METADATA
// proyek, sementara item RAB tetap ter-generate dari parameter
// terpilih. Dicatat untuk keputusan owner di ledger program.
const editedMeta = buildMetaLikeConfigurator(
  { building_area: 150, num_floors: 3 },
  'Rumah Uji Revisi',
  pending,
);
const editedIdentity = resolveIdentityLikeWorkspaceView(editedMeta, t36_2fl);
check(
  'D.2 nama editan menang; luas/lantai metadata mengikuti identitas form (M-14)',
  editedMeta.name === 'Rumah Uji Revisi' &&
    editedMeta.buildingArea === 120 &&
    editedMeta.floorCount === 2 &&
    editedIdentity.name === 'Rumah Uji Revisi' &&
    editedIdentity.buildingArea === 120 &&
    editedIdentity.floorCount === 2 &&
    editedIdentity.client === 'Budi',
  JSON.stringify(editedMeta),
);

const standaloneIdentity = resolveIdentityLikeWorkspaceView(
  { name: 'Proyek Katalog', buildingArea: 90, floorCount: 1 },
  t36_1fl,
);
check(
  'D.3 tanpa identitas: jenis dari kategori template, luas lahan tidak dikarang',
  standaloneIdentity.name === 'Proyek Katalog' &&
    standaloneIdentity.buildingType === templateCategoryToBuildingType(t36_1fl.category) &&
    standaloneIdentity.buildingArea === 90 &&
    standaloneIdentity.landArea === undefined &&
    standaloneIdentity.floorCount === 1,
  JSON.stringify(standaloneIdentity),
);

const d29Identity = resolveIdentityLikeWorkspaceView(metaFromForm, t36_2fl, {
  wastePercent: 5,
  overheadPercent: 10,
  profitPercent: 5,
  taxPercent: 11,
  taxEnabled: true,
});
check(
  'D.4 konfigurasi D-29 terbawa ke proyek baru (overhead/profit/PPN kuotasi)',
  d29Identity.overheadPercent === 10 &&
    d29Identity.profitPercent === 5 &&
    d29Identity.ppnEnabled === true &&
    d29Identity.ppnPercent === 11,
  JSON.stringify(d29Identity),
);

const roadMeta = buildMetaLikeConfigurator({ road_length: 1000 }, 'Jalan Uji', null);
check(
  'D.5 M-14: road_length bukan luas — buildingArea kosong, tidak dikarang 100',
  roadMeta.buildingArea === undefined && roadMeta.floorCount === 1,
  JSON.stringify(roadMeta),
);

/* ------------------------------------------------------------------ */
/* E — Rantai ujung-ke-ujung                                           */
/* ------------------------------------------------------------------ */
console.log('== E — Rantai ujung-ke-ujung ==');

// E.1 Jalur owner: Proyek Baru (form terisi) -> Template -> Terapkan.
const store = seedPreviewStore();
const confirm1 = confirmLikeConfigurator({
  template: t36_2fl,
  pending,
  currentProject: null,
  projects: store.projects,
  materialOverrides: { SEMEN: 'mat-uji-semen' },
});
check('E.1a konfigurator default NEW dengan konteks proyek-baru', confirm1.mode === 'NEW');

const applied1 = applyLikeWorkspaceView(store, {
  template: t36_2fl,
  params: confirm1.params,
  targetProjectId: confirm1.targetProjectId,
  newProjectMeta: confirm1.newProjectMeta,
});
const newProj = store.projects.find((p) => p.id === applied1.projectId);
const newItems = store.itemsByProject.get(applied1.projectId) ?? [];
check(
  'E.1b proyek baru ADA di store dengan nama dari form',
  applied1.createdNewProject === true &&
    !!newProj &&
    newProj.name === 'Rumah Uji' &&
    store.projects.length === 2,
  `created=${applied1.createdNewProject} name=${newProj?.name} count=${store.projects.length}`,
);
check(
  'E.1c item RAB proyek baru terisi 50 (T36-2FL), semua ber-projectId proyek baru',
  applied1.probeCount === 50 &&
    applied1.generatedCount === 50 &&
    applied1.inserted === 50 &&
    applied1.skipped === 0 &&
    newItems.length === 50 &&
    newItems.every((i) => i.projectId === applied1.projectId),
  `probe=${applied1.probeCount} gen=${applied1.generatedCount} ins=${applied1.inserted} skip=${applied1.skipped} items=${newItems.length}`,
);
check(
  'E.1d total estimasi > 0 dan identitas proyek utuh (luas/lantai/budget/overhead-profit 0)',
  applied1.totalEstimate > 0 &&
    newProj?.buildingArea === 120 &&
    newProj?.floorCount === 2 &&
    newProj?.estimatedBudget === 850000000 &&
    newProj?.creationMethod === 'template' &&
    newProj?.costSummary?.overheadPercent === 0 &&
    newProj?.costSummary?.profitPercent === 0,
  `total=${applied1.totalEstimate}`,
);
check(
  'E.1e mendarat di spreadsheet proyek baru (proyek aktif + route estimate proyek baru)',
  applied1.navigated === true &&
    store.currentProjectId === applied1.projectId &&
    routeForMenu('rab-estimasi', applied1.projectId) === paths.project.estimate(applied1.projectId),
  `current=${store.currentProjectId} route=${routeForMenu('rab-estimasi', applied1.projectId)}`,
);
check(
  'E.1f Premium Demo tidak disentuh (0 item masuk ke demo)',
  (store.itemsByProject.get(DEMO_ID) ?? []).length === 0,
);
check(
  'E.1g pilihan material konfigurator tersimpan ke proyek baru (m-20)',
  (newProj as any)?.parameters?.materialSpecSelections?.SEMEN === 'mat-uji-semen',
  JSON.stringify((newProj as any)?.parameters),
);

// E.2 Klik kedua: konteks terpakai -> katalog mandiri, target proyek
// aktif (proyek baru itu), dedupe membuang semua — tidak ada proyek
// duplikat kosong.
const confirm2 = confirmLikeConfigurator({
  template: t36_2fl,
  pending: null,
  currentProject: newProj ?? null,
  projects: store.projects,
});
const applied2 = applyLikeWorkspaceView(store, {
  template: t36_2fl,
  params: confirm2.params,
  targetProjectId: confirm2.targetProjectId,
  newProjectMeta: confirm2.newProjectMeta,
});
check(
  'E.2 klik kedua: target proyek aktif, 0 inserted / 50 skipped, tidak ada proyek duplikat',
  confirm2.mode === 'CURRENT' &&
    applied2.createdNewProject === false &&
    applied2.projectId === applied1.projectId &&
    applied2.inserted === 0 &&
    applied2.skipped === 50 &&
    store.projects.length === 2 &&
    (store.itemsByProject.get(applied1.projectId) ?? []).length === 50,
  `mode=${confirm2.mode} ins=${applied2.inserted} skip=${applied2.skipped} count=${store.projects.length}`,
);

// E.3 Reproduksi bug lama: tanpa konteks, keadaan Preview yang sama
// menerapkan ke Premium Demo dan tidak membuat proyek apa pun.
const bugStore = seedPreviewStore();
const bugConfirm = confirmLikeConfigurator({
  template: t36_2fl,
  pending: null,
  currentProject: null,
  projects: bugStore.projects,
});
const bugApplied = applyLikeWorkspaceView(bugStore, {
  template: t36_2fl,
  params: bugConfirm.params,
  targetProjectId: bugConfirm.targetProjectId,
  newProjectMeta: bugConfirm.newProjectMeta,
});
check(
  'E.3 reproduksi bug: tanpa konteks item masuk Premium Demo, proyek "Rumah Uji" tidak ada',
  bugConfirm.mode === 'EXISTING' &&
    bugApplied.createdNewProject === false &&
    bugApplied.projectId === DEMO_ID &&
    bugApplied.inserted === 50 &&
    bugStore.projects.length === 1 &&
    !bugStore.projects.some((p) => p.name === 'Rumah Uji'),
  `mode=${bugConfirm.mode} target=${bugApplied.projectId} ins=${bugApplied.inserted}`,
);

// E.4 Katalog mandiri dengan proyek aktif: perilaku lama dipertahankan.
const soloStore = seedPreviewStore();
const activeProj = mirrorCreateProject(soloStore, { name: 'Proyek Aktif Uji', status: 'draft' });
const soloConfirm = confirmLikeConfigurator({
  template: t36_1fl,
  pending: null,
  currentProject: activeProj,
  projects: soloStore.projects,
});
const soloApplied = applyLikeWorkspaceView(soloStore, {
  template: t36_1fl,
  params: soloConfirm.params,
  targetProjectId: soloConfirm.targetProjectId,
  newProjectMeta: soloConfirm.newProjectMeta,
});
check(
  'E.4 katalog mandiri: terapkan ke proyek aktif menambah 47 item, tanpa proyek baru',
  soloConfirm.mode === 'CURRENT' &&
    soloApplied.createdNewProject === false &&
    soloApplied.projectId === activeProj.id &&
    soloApplied.inserted === 47 &&
    soloStore.projects.length === 2,
  `mode=${soloConfirm.mode} ins=${soloApplied.inserted} count=${soloStore.projects.length}`,
);

// E.5 Owner eksplisit memilih proyek lain walau konteks ada: pilihan
// eksplisit dihormati, tidak ada proyek baru.
const choiceStore = seedPreviewStore();
const choiceConfirm = confirmLikeConfigurator({
  template: t36_2fl,
  pending,
  currentProject: null,
  projects: choiceStore.projects,
  forceMode: 'EXISTING',
});
const choiceApplied = applyLikeWorkspaceView(choiceStore, {
  template: t36_2fl,
  params: choiceConfirm.params,
  targetProjectId: choiceConfirm.targetProjectId,
  newProjectMeta: choiceConfirm.newProjectMeta,
});
check(
  'E.5 pilihan eksplisit EXISTING dihormati: masuk demo, proyek baru tidak dibuat',
  choiceApplied.createdNewProject === false &&
    choiceApplied.projectId === DEMO_ID &&
    choiceApplied.inserted === 50 &&
    choiceStore.projects.length === 1,
  `target=${choiceApplied.projectId} ins=${choiceApplied.inserted}`,
);

/* ------------------------------------------------------------------ */
/* F — Pin struktural plumbing React                                   */
/* ------------------------------------------------------------------ */
console.log('== F — Plumbing React (pin struktural) ==');

const here = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (rel: string) => fs.readFileSync(path.join(here, '..', rel), 'utf8');
const modalSrc = readSrc('components/projects/CreateProjectModal.tsx');
const workspaceSrc = readSrc('components/dashboard/WorkspaceView.tsx');
const catalogSrc = readSrc('components/templates/TemplateRabCatalogView.tsx');
const configuratorSrc = readSrc('components/templates/UniversalTemplateConfigurator.tsx');

const tplAt = modalSrc.indexOf('const handleTemplatePathway');
const tplBody = tplAt >= 0 ? modalSrc.slice(tplAt, modalSrc.indexOf('};', tplAt)) : '';
check(
  'F.1 modal meneruskan snapshot form lewat onOpenTemplateWithIdentity sebelum handleClose',
  tplBody.includes("const identity = buildProjectFromForm('template')") &&
    tplBody.includes('onOpenTemplateWithIdentity(identity)') &&
    tplBody.indexOf('buildProjectFromForm') < tplBody.indexOf('handleClose()'),
);
check(
  'F.2 WorkspaceView menyimpan konteks, menavigasi ke katalog, mendarat di spreadsheet proyek baru',
  workspaceSrc.includes('onOpenTemplateWithIdentity={(identity) => {') &&
    workspaceSrc.includes("setActiveMenu('template-rab', null)") &&
    workspaceSrc.includes('pendingNewProjectIdentity={pendingTemplateIdentity}') &&
    workspaceSrc.includes("setActiveMenu('rab-estimasi', effectiveProjectId)"),
);
check(
  'F.3 konfigurator memakai resolusi target + nama + prefill dari modul handoff',
  configuratorSrc.includes('resolveTemplateTargetMode(pendingNewProjectIdentity, currentProject, projects)') &&
    configuratorSrc.includes('resolveInitialNewProjectName(pendingNewProjectIdentity, currentProject, template.name)') &&
    configuratorSrc.includes('prefillTemplateParamsFromPending(tpl, pendingNewProjectIdentity)'),
);
check(
  'F.4 toast katalog menyebut proyek tujuan + banner konteks tampil + konteks diteruskan ke konfigurator',
  catalogSrc.includes('Template diterapkan ke ${targetLabel}') &&
    catalogSrc.includes('Membuat proyek baru:') &&
    catalogSrc.includes('pendingNewProjectIdentity={pendingNewProjectIdentity}'),
);
check(
  'F.5 fallback pembuat proyek kosong sudah dihapus dari rantai live (R5)',
  !catalogSrc.includes('onCreateProjectWithTemplate') &&
    !workspaceSrc.includes('onCreateProjectWithTemplate') &&
    !catalogSrc.includes('onSelectTemplate'),
);
check(
  'F.6 probe-generate mendahului createProject (template 0 item tidak melahirkan proyek kosong)',
  workspaceSrc.includes('proyek tidak dibuat') &&
    workspaceSrc.indexOf('const probe = tplService.generateRabFromTemplate') >= 0 &&
    workspaceSrc.indexOf('const probe = tplService.generateRabFromTemplate') <
      workspaceSrc.indexOf('const newProj = createProject({'),
);

console.log(`\nHasil: ${passes} lolos, ${failures} gagal`);
if (failures > 0) process.exit(1);
console.log('SEMUA TEST HANDOFF PROYEK BARU LOLOS');
