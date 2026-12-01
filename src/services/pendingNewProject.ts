/**
 * pendingNewProject — handoff niat "Proyek Baru" dari modal pembuatan
 * proyek ke katalog template RAB (perbaikan bug owner 2026-12-01,
 * terintegrasi sebagai temuan M-06 program audit menu).
 *
 * Bug lama: kartu Template RAB di CreateProjectModal menutup modal,
 * me-reset form Step 1, dan bernavigasi ke katalog tanpa membuat
 * proyek dan tanpa membawa identitas form. Konfigurator lalu default
 * menerapkan template ke proyek yang sudah ada (Premium Demo / proyek
 * aktif) — proyek baru owner tidak pernah tercipta.
 *
 * Perbaikan: identitas form Step 1 dibawa sebagai konteks
 * "proyek baru tertunda" (snapshot Partial<Project> dari
 * buildProjectFromFormRaw) — modal meneruskannya lewat
 * onOpenTemplateWithIdentity, WorkspaceView menyimpannya sebagai
 * pendingTemplateIdentity selama owner di menu template-rab, katalog
 * meneruskannya ke konfigurator, dan konfigurator membawanya kembali
 * sebagai meta.identity saat template diterapkan. WorkspaceView
 * membuat proyeknya dari identitas itu (probe-generate dulu agar
 * template 0 item tidak melahirkan proyek kosong).
 *
 * Modul ini memegang keputusan murni handoff-nya agar jalur live dan
 * suite perilaku menjalankan fungsi yang sama persis:
 *  - buildProjectFromFormRaw: satu sumber identitas proyek dari form
 *    (dipakai modal untuk keempat jalur pembuatan).
 *  - resolveTemplateTargetMode: konteks proyek-baru -> target NEW;
 *    tanpa konteks, default katalog mandiri tidak berubah.
 *  - resolveInitialNewProjectName: nama proyek baru = nama form.
 *  - prefillTemplateParamsFromPending: luas/lantai form mengisi awal
 *    parameter template yang punya padanannya.
 */
import type { BuildingType, Project } from '../types';
import type { RabTemplate } from '../types/rabTemplate';

export type ProjectCreationMethod = NonNullable<Project['creationMethod']>;

/** Nilai mentah form Step 1 CreateProjectModal (string apa adanya). */
export interface NewProjectFormRaw {
  name: string;
  client: string;
  location: string;
  buildingType: BuildingType;
  buildingArea: string;
  landArea: string;
  floorCount: string;
  /** Digit anggaran mentah tanpa pemisah ("850000000"). */
  estimatedBudgetDigits: string;
  startDate: string;
  notes: string;
}

/**
 * Satu sumber identitas proyek dari form Step 1 — dipakai keempat
 * jalur pembuatan (manual, Magic AI, volume, template). Field
 * opsional yang kosong TIDAK ditulis agar default aman kanonis
 * createProject yang berlaku.
 */
export function buildProjectFromFormRaw(
  raw: NewProjectFormRaw,
  creationMethod: ProjectCreationMethod,
): Partial<Project> {
  const budgetNumber = parseFloat(raw.estimatedBudgetDigits.replace(/[^0-9]/g, '')) || 0;
  const areaNumber = parseFloat(raw.buildingArea) || 0;
  const landNumber = parseFloat(raw.landArea) || 0;
  const floorsNumber = parseInt(raw.floorCount, 10) || 1;
  const data: Partial<Project> = {
    name: raw.name.trim(),
    buildingType: raw.buildingType,
    floorCount: floorsNumber,
    creationMethod,
    status: 'draft',
  };
  // M-04 (audit proyek baru manual 2026-12-01): field opsional yang
  // kosong TIDAK ditulis — dulu klien kosong menjadi 'Klien Proyek',
  // lokasi kosong menjadi 'Indonesia', luas kosong menjadi 0 m², dan
  // budget kosong menjadi Rp0: nilai karangan yang tersimpan sebagai
  // fakta proyek dan tampil di laporan/dokumen/prompt AI. Kosong
  // tetap kosong (createProject memberi default '' yang jujur).
  if (raw.client.trim()) {
    data.client = raw.client.trim();
    data.clientName = raw.client.trim();
  }
  if (raw.location.trim()) data.location = raw.location.trim();
  if (areaNumber > 0) data.buildingArea = areaNumber;
  // D-85 (Batch G2): anggaran perkiraan disimpan sebagai
  // estimatedBudget — BUKAN totalRab. Menulis budget ke totalRab
  // membuat proyek kosong tampil seolah sudah punya nilai RAB
  // terhitung. totalRab proyek baru tetap 0 sampai mesin kanonis
  // menghitungnya dari item RAB. Budget ini adalah BATAS ATAS
  // (maksimal), bukan target.
  if (budgetNumber > 0) data.estimatedBudget = budgetNumber;
  if (landNumber > 0) data.landArea = landNumber;
  if (raw.startDate) data.startDate = raw.startDate;
  if (raw.notes.trim()) data.notes = raw.notes.trim();
  return data;
}

export type TemplateTargetMode = 'CURRENT' | 'EXISTING' | 'NEW';

/**
 * Target awal konfigurator template. Konteks proyek-baru (datang dari
 * alur Proyek Baru) selalu berarti NEW — niat owner sudah dinyatakan.
 * Tanpa konteks, default katalog mandiri dipertahankan persis:
 * proyek aktif -> CURRENT, ada proyek lain -> EXISTING, kosong -> NEW.
 */
export function resolveTemplateTargetMode(
  pendingNewProject: Partial<Project> | null | undefined,
  currentProject: { id: string } | null | undefined,
  projects: readonly unknown[],
): TemplateTargetMode {
  if (pendingNewProject) return 'NEW';
  if (currentProject) return 'CURRENT';
  return projects.length > 0 ? 'EXISTING' : 'NEW';
}

/** Nama awal proyek baru di konfigurator: nama form menang. */
export function resolveInitialNewProjectName(
  pendingNewProject: Partial<Project> | null | undefined,
  currentProject: { name: string } | null | undefined,
  templateName: string,
): string {
  if (pendingNewProject?.name?.trim()) return pendingNewProject.name;
  return currentProject
    ? `${currentProject.name} - Estimasi Baru`
    : `${templateName} - Proyek Baru`;
}

/**
 * Isi awal parameter template dari form proyek baru, hanya untuk
 * parameter yang punya padanan langsung: building_area <- luas
 * bangunan form, num_floors/total_floors <- jumlah lantai form.
 * Parameter lain mempertahankan default template.
 */
export function prefillTemplateParamsFromPending(
  template: Pick<RabTemplate, 'parameters'>,
  pendingNewProject: Partial<Project> | null | undefined,
): Record<string, any> {
  const overrides: Record<string, any> = {};
  if (!pendingNewProject) return overrides;
  const keys = new Set(template.parameters.map((p) => p.key));
  if (keys.has('building_area') && (pendingNewProject.buildingArea ?? 0) > 0) {
    overrides['building_area'] = pendingNewProject.buildingArea;
  }
  if (pendingNewProject.floorCount != null && pendingNewProject.floorCount > 0) {
    if (keys.has('num_floors')) overrides['num_floors'] = pendingNewProject.floorCount;
    if (keys.has('total_floors')) overrides['total_floors'] = pendingNewProject.floorCount;
  }
  return overrides;
}
