import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import {
  Project,
  RabItem,
  CalculationRun,
  QTOItem,
  QTOItemRABMapping,
  ManualOverrideAudit,
  RABSection,
  RABItem,
  ProjectCostSummary,
  ScheduleTask,
  KurvaSDataPoint,
  ProjectPriceOverride,
  ProjectVersionSnapshot,
  EstimateVersion,
  EstimateScenario,
  PriceStatus,
  QTOSourceType,
  QTOItemStatus,
  VolumeSourceType,
  WorkItem,
  WorkItemStatus,
} from '../types';
import { CONSTRUCTION_CALCULATORS, getCalculatorById } from '../engine/constructionCalculators/registry';
import { SafeDecimalEngine } from '../engine/safeDecimalEngine';
import { createRabItemRecord } from '../engine/rab/rabItemFactory';
import { resolveQtoSyncCode, decideQtoSyncPrice } from '../lib/qtoSyncPricing';
import { applyRecalcPriceIntegrity } from '../lib/qtoRecalcIntegrity';
import {
  createRevision,
  activateVersion,
  resolveEffectiveActiveVersionId,
  baselineVersionId,
  BASELINE_AUTHOR,
  BASELINE_DESCRIPTION,
  BASELINE_REVISION_NOTES,
} from '../engine/estimateVersioning';
import { checkAhspIdentitySafety, canonicalAhspCodeExists } from '../data/priceDatabase2026/ahspDisplayPolicy';
import { normalizeName, normalizeUnit } from '../data/priceDatabase2026/normalize';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { canonicalDirectCost } from '../engine/projectCostConfig';
import { clearLogoutInProgress, isLogoutInProgress } from '../auth/sessionBoundary';
import { projectPriceEngine } from '../engine/pricing/projectPriceEngine';
import {
  resolveInitialProjects,
  resolveInitialRabItems,
  computeSeedCostSummary,
  markSeedProject,
  injectOnceById,
  refreshByMatch,
  reconcileProjectSummaries,
} from '../lib/demoSeed';
import {
  PREMIUM_DEMO_PROJECT,
  PREMIUM_DEMO_RAB_ITEMS,
} from '../data/premiumDemoData';
import { cloneProjectItems, cloneScheduleTasks } from '../lib/projectClone';
import {
  computeScheduleProgress,
  filterOrphanScheduleTasks,
  validateScheduleTask,
} from '../lib/scheduleHonesty';
import {
  clearProgressHistory,
  cloneProgressHistoryTo,
  loadProgressHistory,
  purgeProgressHistoryForTasks,
} from '../lib/progressHistory';
import { clearProjectStorage, listProjectStorage } from '../project-data/repository';
import { syncProjectIdentity } from '../lib/projectIdentity';
import {
  saveVersioned,
  loadVersioned,
  quarantineCorruptPayload,
  onExternalStorageChange,
  peekEnvelope,
  type SaveResult,
} from '../engine/storage/hardenedStorage';
// MASTER PRICING §10/§11 — TYPE-ONLY: a runtime import would pull the
// 16 MB canonical module into the initial bundle.
import type { AdoptionResult } from '../engine/pricing/projectPriceModes';

// ============================================================================
// W3-01 residu (rekonsiliasi 2026-12-02) — tiga kunci localStorage
// per-proyek yang TIDAK memakai awalan `ezrab:project:<id>:` sehingga
// lolos dari listProjectStorage/clearProjectStorage: template dokumen
// kustom per proyek, draf wizard paket dokumen, dan foto sampul
// laporan. Backup + hapus proyek wajib ikut membawanya/membersihkannya
// lewat daftar kunci eksplisit per id — kunci proyek lain (termasuk
// `ezrab:custom_templates:global`) tidak pernah tersentuh.
// ============================================================================

export function residualProjectStorageKeys(projectId: string): string[] {
  return [
    `ezrab:custom_templates:${projectId}`,
    `ezrab:wizard-draft:${projectId}`,
    `ezrab:report-cover:${projectId}`,
  ];
}

// ============================================================================
// W3-09 (rekonsiliasi 2026-12-02) — kloning storage per-proyek untuk
// duplikasi proyek. `listProjectStorage(srcId)` mengembalikan seluruh
// kunci `ezrab:project:<src>:` (lima domain project-data:
// personnel/equipment/jsa/rkk/ahsp + record dokumen/revisi/ekspor
// document-engine). Fungsi murni ini menyalinnya ke prefix target:
// - `projectId` sumber di-remap ke target di mana pun ia muncul
//   sebagai nilai string persis (termasuk bersarang di payload dokumen);
// - id record diganti id baru lewat `makeId`, dan rujukan string ke
//   id lama (mis. documentId ekspor, kunci peta riwayat revisi)
//   ikut di-remap agar keterlacakan tidak putus;
// - nilai `definitionId` TIDAK PERNAH di-remap: identitas record
//   dokumen adalah (definitionId, projectId) dan id turunannya
//   (`<definitionId>-REV-NN`) sudah ter-scope oleh kunci storage
//   per-proyek — menggantinya memutus getDocument/getRevisionHistory
//   yang mencari lewat definitionId;
// - data sumber tidak diubah (salinan dalam lewat transformasi murni).
// ============================================================================

export function cloneProjectStorageRecords(
  storage: Record<string, unknown>,
  sourceProjectId: string,
  targetProjectId: string,
  makeId: (oldId: string, index: number) => string
): Record<string, unknown> {
  const srcPrefix = `ezrab:project:${sourceProjectId}:`;
  const tgtPrefix = `ezrab:project:${targetProjectId}:`;
  const entries = Object.entries(storage).filter(([key]) => key.startsWith(srcPrefix));

  const collectRecordIds = (value: unknown, into: Set<string>, depth: number): void => {
    if (Array.isArray(value)) {
      for (const el of value) collectRecordIds(el, into, depth);
      return;
    }
    if (value && typeof value === 'object') {
      const rec = value as Record<string, unknown>;
      if (typeof rec.id === 'string' && rec.id) into.add(rec.id);
      // Satu tingkat sarang: peta riwayat revisi { definitionId: record[] }.
      if (depth < 1) {
        for (const v of Object.values(rec)) collectRecordIds(v, into, depth + 1);
      }
    }
  };
  const collectDefinitionIds = (value: unknown, into: Set<string>): void => {
    if (Array.isArray(value)) {
      for (const el of value) collectDefinitionIds(el, into);
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (k === 'definitionId' && typeof v === 'string' && v) into.add(v);
        collectDefinitionIds(v, into);
      }
    }
  };

  const recordIds = new Set<string>();
  const definitionIds = new Set<string>();
  for (const [, value] of entries) {
    collectRecordIds(value, recordIds, 0);
    collectDefinitionIds(value, definitionIds);
  }
  const idMap = new Map<string, string>();
  let counter = 0;
  for (const oldId of recordIds) {
    if (definitionIds.has(oldId) || oldId === sourceProjectId) continue;
    idMap.set(oldId, makeId(oldId, counter));
    counter += 1;
  }

  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (value === sourceProjectId) return targetProjectId;
      return idMap.get(value) ?? value;
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const newKey = idMap.get(k) ?? k;
        out[newKey] = k === 'definitionId' ? v : rewrite(v);
      }
      return out;
    }
    return value;
  };

  const cloned: Record<string, unknown> = {};
  for (const [key, value] of entries) {
    cloned[`${tgtPrefix}${key.slice(srcPrefix.length)}`] = rewrite(value);
  }
  return cloned;
}

export interface SourceTraceLineage {
  qto?: QTOItem;
  sourceCalculator?: string;
  parameters?: Record<string, any>;
  formula?: string;
  linkedRabItem?: RabItem;
  usedInDownstream: {
    rab: boolean;
    boq: boolean;
    rekapitulasi: boolean;
    schedule: boolean;
    laporan: boolean;
  };
}

// ============================================================================
// P1 — Safe template-apply deduplication (exact duplicates only).
//
// The duplicate key is the normalized triple: code-part + name + unit.
// - code-part: ahspCode when present, else code; trimmed + lowercased.
// - name: normalizeName (lowercase, diacritics stripped, punctuation and
//   whitespace collapsed) — same helper the price pipeline already uses.
// - unit: normalizeUnit (spelling canonicalization ONLY, e.g. m² -> m2,
//   "Meter Persegi" -> m2). No conversion: different canonical units never
//   match, and no unit is ever silently converted.
// A code alone is NEVER enough: all three parts must be present and equal.
// A row lacking any part has no key and is always inserted (conservative:
// never discard a row on a partial match). No price, provenance, mapping
// status, or volume field is read or changed by this logic.
// ============================================================================

export interface TemplateApplyDedupeResult {
  /** Sequence number of the dedupe request this result answers. */
  seq: number;
  /** Proposed rows actually inserted. */
  inserted: number;
  /** Proposed rows skipped as exact duplicates. */
  skipped: number;
  /** Descriptions of skipped rows, for the result message. */
  skippedDescriptions: string[];
}

// ============================================================================
// G4 (Sprint 3) — Finalization idempotency at the store boundary.
//
// A caller finalizing an analysis (e.g. DED-AI) may pass a deterministic
// `finalizationKey` (built from target project + canonicalized item set).
// The provider records applied keys per project in a persisted registry
// ('ezrab_prod_finalization_keys'). Re-submitting the same key for the same
// project is a NO-OP duplicate: zero records are added and the outcome is
// reported via getLastBulkAddOutcome. The same key under a DIFFERENT project
// is a different finalization and is allowed. Keys are recorded only after a
// successful insert, so a failed attempt stays retryable. The registry
// helpers below are pure and exported for unit tests, following the same
// pattern as buildExactDuplicateKey/partitionExactDuplicates above.
// ============================================================================

export interface BulkAddRabItemsOptions {
  /** Deterministic finalization identity (see G4 note above). */
  finalizationKey?: string;
}

export interface BulkAddOutcome {
  /** True when the call was a no-op because the key was already applied. */
  duplicate: boolean;
  /** True when the call was rejected because the target project is unknown. */
  projectMissing?: boolean;
  /** Records actually inserted by the call (0 for duplicates). */
  insertedCount: number;
  /** Echo of the finalizationKey the call carried, if any. */
  finalizationKey?: string;
}

export type FinalizationKeyRegistry = Record<string, string[]>;

export function isFinalizationKeyApplied(
  registry: FinalizationKeyRegistry,
  projectId: string,
  finalizationKey: string
): boolean {
  return (registry[projectId] || []).includes(finalizationKey);
}

/** Immutable append: returns a NEW registry with the key recorded. */
export function applyFinalizationKey(
  registry: FinalizationKeyRegistry,
  projectId: string,
  finalizationKey: string
): FinalizationKeyRegistry {
  if (isFinalizationKeyApplied(registry, projectId, finalizationKey)) return registry;
  return {
    ...registry,
    [projectId]: [...(registry[projectId] || []), finalizationKey],
  };
}

/** Immutable removal of a project's registry entry (project deletion). */
export function removeFinalizationKeysForProject(
  registry: FinalizationKeyRegistry,
  projectId: string
): FinalizationKeyRegistry {
  if (!(projectId in registry)) return registry;
  const next = { ...registry };
  delete next[projectId];
  return next;
}

export interface DedupeKeyInput {
  ahspCode?: string;
  code?: string;
  description?: string;
  unit?: string;
}

/**
 * Build the exact-duplicate key for one RAB row, or null when the row lacks
 * sufficient identity to match safely.
 */
export function buildExactDuplicateKey(item: DedupeKeyInput): string | null {
  const codePart = (item.ahspCode?.trim() || item.code?.trim() || '').toLowerCase();
  const namePart = normalizeName(item.description || '');
  const unitPart = normalizeUnit(item.unit || '');
  if (!codePart || !namePart || !unitPart) return null;
  return `${codePart}|||${namePart}|||${unitPart}`;
}

/**
 * Partition proposed rows into inserted vs skipped-exact-duplicates.
 * `existing` must already be scoped to the target project (the caller
 * filters by projectId). A proposed row is skipped only when its full
 * triple key matches an existing row OR an earlier proposed row in the
 * same batch. Rows without a key are always inserted. No field is mutated:
 * both lists carry the original record objects.
 */
export function partitionExactDuplicates<T extends DedupeKeyInput>(
  existing: readonly T[],
  proposed: readonly T[],
): { inserted: T[]; skipped: T[] } {
  const seen = new Set<string>();
  for (const row of existing) {
    const key = buildExactDuplicateKey(row);
    if (key) seen.add(key);
  }
  const inserted: T[] = [];
  const skipped: T[] = [];
  for (const row of proposed) {
    const key = buildExactDuplicateKey(row);
    if (key && seen.has(key)) {
      skipped.push(row);
    } else {
      inserted.push(row);
      if (key) seen.add(key);
    }
  }
  return { inserted, skipped };
}

/** B-01/M-24: satu pemberitahuan pemulihan penyimpanan (data korup saat muat). */
export interface StorageRecoveryNotice {
  key: string;
  label: string;
  quarantineKey: string | null;
  error: string;
}

interface ProjectContextType {
  // 1. Projects Root
  projects: Project[];
  currentProjectId: string | null;
  currentProject: Project | null;
  setCurrentProjectId: (id: string | null) => void;
  createProject: (projectData: Partial<Project>) => Project;
  updateProject: (id: string, projectData: Partial<Project>) => void;
  /** Hitung ulang total proyek dari item RAB + flag pajak proyek saat ini
   * (dipanggil sesudah updateProject mengubah flag/persen pajak). */
  refreshProjectTotals: (id: string) => void;
  deleteProject: (id: string) => void;
  /** F1a: salin item RAB, QTO, dan mapping milik proyek sumber ke proyek tujuan (id baru). */
  duplicateProjectData: (sourceProjectId: string, targetProjectId: string) => void;
  backupProjectData: (id: string) => any;

  // 2. Work Items (Daftar Pekerjaan Master Workspace)
  allWorkItems: WorkItem[];
  projectWorkItems: WorkItem[];
  createWorkItem: (item: Omit<WorkItem, 'id' | 'projectId' | 'createdAt' | 'updatedAt' | 'totalAmount'>) => WorkItem;
  updateWorkItem: (id: string, updates: Partial<WorkItem>) => void;
  deleteWorkItem: (id: string) => void;
  duplicateWorkItem: (id: string) => WorkItem;
  bulkSyncWorkItemsToQto: (ids: string[]) => void;
  bulkSyncWorkItemsToRab: (ids: string[]) => void;
  linkAhspToWorkItem: (
    workItemId: string,
    ahsp: {
      code: string;
      name: string;
      unitPrice: number;
      unit?: string;
      laborPrice?: number;
      materialPrice?: number;
      equipmentPrice?: number;
    }
  ) => void;

  // 3. Calculation Runs
  calculationRuns: CalculationRun[];
  projectCalculationRuns: CalculationRun[];
  getCalculationRun: (runId: string) => CalculationRun | undefined;

  // 4. QTO Master Quantity Takeoff
  qtoItems: QTOItem[];
  projectQtoItems: QTOItem[];
  getQtoItem: (qtoId: string) => QTOItem | undefined;
  createManualQtoItem: (data: {
    kode?: string;
    uraian: string;
    quantity: number;
    unit: string;
    category?: string;
    notes?: string;
    /** D-67 (Batch A): harga manual opsional — disimpan sebagai PRICE_MANUAL. */
    unitPrice?: number;
    priceStatus?: PriceStatus;
  }) => QTOItem;
  deleteQtoItem: (qtoItemId: string) => { success: boolean; message?: string; affectedRabCount?: number };
  checkQtoDependencies: (qtoItemId: string) => { rabItems: RabItem[]; canDeleteSafely: boolean };

  // 5. Mappings & Traceability
  mappings: QTOItemRABMapping[];
  projectMappings: QTOItemRABMapping[];
  getSourceTrace: (qtoIdOrRabId: string) => SourceTraceLineage;

  // 6. Master RAB & Cost Estimation
  allRabItems: RabItem[];
  projectRabItems: RabItem[];
  executeCalculationAndSave: (
    calculatorId: string,
    inputs: Record<string, number>,
    options?: {
      targetQtoId?: string;
      notes?: string;
      autoSyncRab?: boolean;
      targetSectionName?: string;
      ahspCode?: string;
      unitPrice?: number;
      /** Master Repair Fase 9: integritas harga rincian kalkulator. */
      priceIntegrity?: {
        isPartial: boolean;
        unresolvedComponentCount: number;
        priceValidationWarnings?: string[];
      };
      /** D-67 (Batch A): status harga kalkulator untuk harga tersimpan QTO. */
      calculatorPriceStatus?: PriceStatus;
      /** D-67 (Batch A): grand total kalkulator (Rp) yang menjadi dasar unitPrice. */
      calculatorTotalCost?: number;
      /** D-67 (Batch A): jejak dasar harga tersimpan. */
      priceNotes?: string;
    }
  ) => { run: CalculationRun; qto: QTOItem; updatedRabItem?: RabItem };

  syncQtoToRabSpreadsheet: (
    qtoItemId: string,
    targetSectionName?: string,
    ahspCode?: string,
    customUnitPrice?: number
  ) => RabItem;

  updateRabItemManualOverride: (
    rabItemId: string,
    newVolume: number,
    reason: string
  ) => void;

  updateRabItemUnitPrice: (
    rabItemId: string,
    newUnitPrice: number
  ) => void;
  createRabItemDirect: (item: Partial<RabItem> & { description: string; volume: number; unit: string }) => RabItem;
  bulkAddRabItems: (
    items: Array<Partial<RabItem> & { description: string; volume: number; unit: string }>,
    targetProjectId?: string,
    options?: BulkAddRabItemsOptions
  ) => RabItem[];
  /**
   * G4: outcome of the most recent bulkAddRabItems call (duplicate /
   * project-missing / inserted count), or null before the first call.
   * Read it immediately after invoking bulkAddRabItems in the same tick.
   */
  getLastBulkAddOutcome: () => BulkAddOutcome | null;
  /**
   * P1: one-shot opt-in for template-apply deduplication. The catalog view
   * calls this immediately before invoking the apply callback; the NEXT
   * bulkAddRabItems call then dedupes exact duplicates and records the
   * result for getLastTemplateApplyResult. Returns a sequence number so
   * the caller can verify the result it reads answers THIS request.
   * Callers that never request are completely unaffected.
   */
  requestTemplateApplyDedupe: () => number;
  /**
   * P1: result of the most recent deduped bulk add, or null when no
   * deduped add has run yet. Read it only after checking its seq matches
   * the sequence returned by requestTemplateApplyDedupe.
   */
  getLastTemplateApplyResult: () => TemplateApplyDedupeResult | null;
  updateRabItemFull: (rabItemId: string, updates: Partial<RabItem>) => void;
  deleteRabItem: (rabItemId: string) => void;
  bulkDeleteRabItems: (rabItemIds: string[]) => void;
  replaceProjectRabItems: (items: RabItem[], targetProjectId?: string) => void;

  // 6. Schedule & Kurva S
  scheduleTasks: ScheduleTask[];
  projectScheduleTasks: ScheduleTask[];
  projectKurvaSData: KurvaSDataPoint[];
  addScheduleTask: (task: Omit<ScheduleTask, 'id' | 'projectId'>) => ScheduleTask;
  updateScheduleTask: (taskId: string, updates: Partial<ScheduleTask>) => void;
  deleteScheduleTask: (taskId: string) => void;

  // 7. Project Resource Price Overrides
  projectPriceOverrides: ProjectPriceOverride[];
  updateProjectPriceOverride: (
    resourceCode: string,
    resourceName: string,
    category: 'MATERIAL' | 'LABOR' | 'EQUIPMENT',
    unit: string,
    masterPrice: number,
    projectPrice: number
  ) => void;
  resetProjectPriceOverride: (resourceCode: string) => void;

  // 8. Version History, Scenarios & Autosave State
  estimateVersions: EstimateVersion[];
  projectEstimateVersions: EstimateVersion[];
  /**
   * D-43 (Batch A): id versi estimasi AKTIF proyek aktif (efektif) — versi
   * yang snapshot-nya sama dengan state RAB saat ini. Stored pointer di
   * Project.activeEstimateVersionId; bila belum pernah diset, baseline
   * virtual (belum ada versi tersimpan) atau versi terakhir (proyek lama).
   */
  activeEstimateVersionId: string | null;
  createEstimateVersion: (label: string, description: string, revisionNotes?: string, targetProjectId?: string) => EstimateVersion;
  /** MASTER PRICING §10/§11: persist an approved adoption (§10 `approveAdoption` result) — the full new version list + the active pointer move. Old versions and live RAB items are untouched. */
  applyAdoptionResult: (result: AdoptionResult) => void;
  restoreEstimateVersion: (versionId: string, expectedActiveVersionId?: string) => { success: boolean; message: string };
  updateEstimateVersionNotes: (versionId: string, notes: string) => void;
  applyScenarioToActiveProject: (scenario: EstimateScenario) => void;
  projectVersions: ProjectVersionSnapshot[];
  createVersionSnapshot: (description: string) => ProjectVersionSnapshot;
  saveStatus: 'saved' | 'saving' | 'dirty' | 'error';
  saveError: string | null;
  /** B-01/M-24: pemberitahuan data korup yang terdeteksi saat muat awal. */
  storageRecoveryNotices: StorageRecoveryNotice[];
  dismissStorageRecoveryNotice: (key: string) => void;
  downloadQuarantineCopy: (key: string) => void;
  attemptQuarantineRestore: (key: string) => boolean;
  /** External (other-tab) storage change — app should prompt user, not auto-merge. */
  externalChange: { key: string; detectedAt: string } | null;
  dismissExternalChange: () => void;
  /**
   * Audit Area A (2026-12-02): user memilih versi tab lain — matikan
   * flush tertunda agar flush pagehide saat reload tidak menimpa data
   * tab lain dengan state lokal basi. Dipanggil tepat sebelum reload.
   */
  prepareExternalReload: () => void;

  // 9. Data Utilities
  loadProjectTemplate: (templateName?: string) => Project;
  resetAllProductionData: () => void;
}

export const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

const DEFAULT_FLAGSHIP_PROJECT_ID = 'PRJ-RUMAH-2LT-01';

const DEFAULT_FLAGSHIP_RAB_ITEMS: RabItem[] = [
  {
    id: 'RAB-TROPIS-01',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 1,
    code: 'A.2.2.1.1',
    category: 'Pekerjaan Persiapan & Bowplank',
    sectionName: 'Pekerjaan Persiapan & Bowplank',
    description: 'Pengukuran dan pemasangan Bowplank',
    volume: 124.5,
    unit: 'm¹',
    unitPrice: 48500,
    amount: 6038250,
    totalPrice: 6038250,
    ahspCode: 'A.2.2.1.1',
    volumeSource: 'MANUAL',
  },
  {
    id: 'RAB-TROPIS-02',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 1,
    code: 'A.2.3.1.1',
    category: 'Pekerjaan Tanah & Pondasi',
    sectionName: 'Pekerjaan Tanah & Pondasi',
    description: 'Galian tanah pondasi footplat kedalaman 2m',
    volume: 68.2,
    unit: 'm³',
    unitPrice: 86200,
    amount: 5878840,
    totalPrice: 5878840,
    ahspCode: 'A.2.3.1.1',
    volumeSource: 'MANUAL',
  },
  {
    id: 'RAB-TROPIS-03',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 1,
    code: 'A.4.1.1.5',
    category: 'Pekerjaan Struktur Beton Bertulang',
    sectionName: 'Pekerjaan Struktur Beton Bertulang',
    description: 'Beton K-300 ready mix untuk Kolom & Balok Lt. 1 & 2',
    volume: 184.0,
    unit: 'm³',
    unitPrice: 1250000,
    amount: 230000000,
    totalPrice: 230000000,
    ahspCode: 'A.4.1.1.5',
    volumeSource: 'AHSP 2026' as any,
  },
  {
    id: 'RAB-TROPIS-04',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 2,
    code: 'A.4.1.1.17',
    category: 'Pekerjaan Struktur Beton Bertulang',
    sectionName: 'Pekerjaan Struktur Beton Bertulang',
    description: 'Pembesian ulir D13 & D16 baja tulangan BJTS 420B',
    volume: 14250.0,
    unit: 'kg',
    unitPrice: 18144,
    amount: 258552000,
    totalPrice: 258552000,
    ahspCode: 'A.4.1.1.17',
    volumeSource: 'AHSP 2026' as any,
  },
  {
    id: 'RAB-TROPIS-05',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 1,
    code: 'A.4.4.1.1',
    category: 'Pekerjaan Dinding & Plesteran',
    sectionName: 'Pekerjaan Dinding & Plesteran',
    description: 'Pasangan dinding bata ringan (hebel) tebal 10cm + mortar',
    volume: 485.0,
    unit: 'm²',
    unitPrice: 142000,
    amount: 68870000,
    totalPrice: 68870000,
    ahspCode: 'A.4.4.1.1',
    volumeSource: 'MANUAL',
  },
  {
    id: 'RAB-TROPIS-06',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 1,
    code: 'A.4.4.3.3',
    category: 'Pekerjaan Lantai & Keramik',
    sectionName: 'Pekerjaan Lantai & Keramik',
    description: 'Pemasangan Granit Tile 60×60cm Glazed Polish ruang utama',
    volume: 320.0,
    unit: 'm²',
    unitPrice: 285000,
    amount: 91200000,
    totalPrice: 91200000,
    ahspCode: 'A.4.4.3.3',
    volumeSource: 'MANUAL',
  },
  {
    id: 'RAB-TROPIS-07',
    projectId: DEFAULT_FLAGSHIP_PROJECT_ID,
    no: 2,
    code: 'A.4.4.3.5',
    category: 'Pekerjaan Lantai & Keramik',
    sectionName: 'Pekerjaan Lantai & Keramik',
    description: 'Pemasangan Plint Granit Tile 10×60cm ruang utama',
    volume: 35.0,
    unit: 'm¹',
    unitPrice: 2850,
    amount: 99750,
    totalPrice: 99750,
    ahspCode: 'A.4.4.3.5',
    volumeSource: 'MANUAL',
  },
];
// F1a: ringkasan biaya flagship DITURUNKAN dari item-itemnya sendiri
// (directCost = Σ amount item; pajak 11% × subtotal) — tidak ada angka yatim
// seperti taxAmount lama yang tidak cocok dengan subtotalnya.
const FLAGSHIP_COST_SUMMARY = computeSeedCostSummary(DEFAULT_FLAGSHIP_RAB_ITEMS, {
  costPerM2: 2450000,
});

const DEFAULT_FLAGSHIP_PROJECT: Project = {
  id: DEFAULT_FLAGSHIP_PROJECT_ID,
  projectNumber: 'PRJ-2026-001',
  // AUDIT REGRESI FINAL (2026-11-03): ringkasan biaya flagship DITULIS
  // terkonfigurasi — PPN 11% terhitung (taxAmount > 0) dan overhead 5%.
  // Menurut model konfigurasi owner 2026-10-27, konfigurasi hidup di
  // FIELD proyek (mesin kanonis membacanya dari sini; overhead tanpa
  // field jatuh ke fallback 10 dan PPN opt-in butuh flag). Tanpa kedua
  // field ini, ekspor PDF/Rekap/kalkulasi ulang mengubah total proyek
  // (843.305.479 / tanpa PPN) tanpa tindakan pengguna apa pun.
  // D-77 (Batch C): profitPercent 5% JUGA di field — sebelumnya hanya
  // hidup di costSummary (computeSeedCostSummary default 5/5), pola
  // summary-only yang sama dengan demo premium (NEW-08).
  ppnEnabled: true,
  overheadPercent: 5,
  profitPercent: 5,
  name: 'Rumah Tinggal 2 Lantai',
  client: 'Ir. Hendra Kusuma',
  clientName: 'Ir. Hendra Kusuma',
  location: 'Jakarta Selatan',
  buildingType: 'Rumah Tinggal',
  status: 'draft',
  progress: 0,
  totalRab: FLAGSHIP_COST_SUMMARY.grandTotal,
  createdAt: '2026-09-19T08:00:00.000Z',
  updatedAt: '2026-09-19T10:24:00.000Z',
  itemsCount: 7,
  sections: [],
  costSummary: FLAGSHIP_COST_SUMMARY,
};

export const DEFAULT_PORTFOLIO_PROJECTS: Project[] = ([
  DEFAULT_FLAGSHIP_PROJECT,
  // AUDIT LINTAS MODUL (2026-11-03): proyek bawaan selain flagship & premium
  // demo TIDAK memiliki item RAB di store (ezrab_prod_rab_items) — ringkasan
  // biayanya karena itu dikosongkan agar total selalu cocok dengan record
  // item yang benar-benar ada (proyek kosong tetap jujur kosong). Identitas
  // proyek (nama/klien/lokasi/status/progres) tidak diubah.
  {
    id: 'PRJ-KANTOR-BDG-02',
    projectNumber: 'PRJ-2026-002',
    name: 'Gedung Perkantoran',
    client: 'PT Ruang Kreatif Nusantara',
    clientName: 'PT Ruang Kreatif Nusantara',
    location: 'Bandung',
    buildingType: 'Gedung Kantor',
    status: 'in_progress',
    progress: 0,
    totalRab: 0,
    createdAt: '2026-09-18T08:00:00.000Z',
    updatedAt: '2026-09-18T14:12:00.000Z',
        itemsCount: 0, sections: [],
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
  },
  {
    id: 'PRJ-SEKOLAH-SBY-03',
    projectNumber: 'PRJ-2026-003',
    name: 'Renovasi Sekolah',
    client: 'Yayasan Pendidikan Wijaya',
    clientName: 'Yayasan Pendidikan Wijaya',
    location: 'Surabaya',
    buildingType: 'Sekolah / Kampus',
    status: 'in_progress',
    progress: 70,
    totalRab: 0,
    createdAt: '2026-09-17T08:00:00.000Z',
    updatedAt: '2026-09-17T09:03:00.000Z',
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
  },
  {
    id: 'PRJ-FASILITAS-SMG-04',
    projectNumber: 'PRJ-2026-004',
    name: 'Pembangunan Fasilitas Publik',
    client: 'Dinas PUPR Semarang',
    clientName: 'Dinas PUPR Semarang',
    location: 'Semarang',
    buildingType: 'Gudang & Pabrik',
    status: 'completed',
    progress: 100,
    totalRab: 0,
    createdAt: '2026-07-01T08:00:00.000Z',
    updatedAt: '2026-09-15T11:00:00.000Z',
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
  },
  {
    id: 'PRJ-RUMAH-MODERN-05',
    projectNumber: 'PRJ-2026-005',
    name: 'Rumah Tinggal Modern Tropis 2 Lantai',
    client: 'Bpk. Kevin Tan',
    clientName: 'Bpk. Kevin Tan',
    location: 'BSD City, Tangerang Selatan',
    buildingType: 'Rumah Tinggal',
    status: 'draft',
    progress: 0,
    totalRab: 0,
    createdAt: '2026-08-10T08:00:00.000Z',
    updatedAt: '2026-09-14T08:30:00.000Z',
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
  },
  // F1a: seluruh proyek bawaan ditandai sebagai data contoh (isDemo) dan
  // costSummary-nya dinormalisasi (pajak & grand total diturunkan dari
  // subtotal) oleh markSeedProject.
] as Project[]).map(markSeedProject);
export const ProjectProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // B-01/M-24 (gelombang 1B): catatan data korup yang ditemukan saat
  // muat awal. Ref diisi selama initializer useState berjalan (sebelum
  // state pemberitahuan dibuat di bawah); kunci yang karantinanya GAGAL
  // masuk blockedFlushKeysRef agar flush tidak menimpa byte aslinya.
  const recoveryNoticesRef = useRef<Array<{ key: string; label: string; quarantineKey: string | null; error: string }>>([]);
  const blockedFlushKeysRef = useRef<Set<string>>(new Set());

  function labelDariKey(key: string): string {
    const labels: Record<string, string> = {
      ezrab_prod_projects: 'Daftar Proyek',
      ezrab_prod_rab_items: 'Item RAB',
      ezrab_prod_schedule_tasks: 'Jadwal',
      ezrab_prod_qto_items: 'Item QTO',
    };
    return labels[key] ?? key;
  }

  function recordCorrupt(key: string, label: string, error: string, raw?: string): void {
    // B3 (2026-11-25): karantina byte mentah SEBELUM fallback — tanpa
    // ini flush mount menimpa kunci korup dan satu-satunya salinan data
    // hilang tanpa jejak (lihat b3-repro-corrupt-storage). Fallback
    // tetap sama; hanya byte aslinya yang kini terselamatkan.
    const qkey = quarantineCorruptPayload(key, raw);
    recoveryNoticesRef.current.push({ key, label, quarantineKey: qkey, error });
    if (!qkey) blockedFlushKeysRef.current.add(key);
    console.warn(`[EZRAB] Storage ${error} for key ${key}; using fallback.${qkey ? ` Raw bytes quarantined at ${qkey}.` : ''}`);
  }

  /**
   * Hardened dataset loader: reads versioned envelope or legacy raw JSON.
   * Returns fallback on NOT_FOUND/CORRUPT (caller decides default).
   */
  function loadDataset<T>(key: string, fallback: T): T {
    const result = loadVersioned<T>(key);
    if (result.ok) return result.data;
    if (result.error === 'CORRUPT' || result.error === 'MIGRATION_FAILED') {
      recordCorrupt(key, labelDariKey(key), result.error, result.raw);
    }
    return fallback;
  }

  // 1. Projects Store
  const [projects, setProjects] = useState<Project[]>(() => {
    // P0-B: data demo JANGAN muncul kembali setelah pengguna menghapusnya.
    // Flag ezrab_prod_seeded_v1 menandai seed awal sudah pernah dilakukan;
    // setelah itu, isi localStorage dihormati apa adanya (termasuk kosong).
    const SEED_FLAG = 'ezrab_prod_seeded_v1';
    try {
      const alreadySeeded = localStorage.getItem(SEED_FLAG) === '1';
      // Hardened: unwrap versioned envelope if present, else legacy raw.
      const loaded = loadVersioned<Project[]>('ezrab_prod_projects');
      // B3 (2026-11-25): karantina byte mentah bila kunci proyek korup —
      // initializer ini tidak memakai loadDataset, jadi tanpa baris ini
      // flush mount (±400 ms) menimpa kunci korup dengan daftar fallback
      // dan seluruh proyek user hilang tanpa jejak (b3-repro).
      if (!loaded.ok && (loaded.error === 'CORRUPT' || loaded.error === 'MIGRATION_FAILED')) {
        recordCorrupt('ezrab_prod_projects', 'Daftar Proyek', loaded.error, loaded.raw);
      }
      const savedJson = loaded.ok ? JSON.stringify(loaded.data) : localStorage.getItem('ezrab_prod_projects');
      // Keputusan owner 2026-11-04 — SATU proyek contoh super lengkap:
      // instalasi baru TIDAK lagi di-seed portofolio 5 proyek. Daftar awal
      // kosong; satu-satunya proyek contoh datang dari injeksi Premium Demo
      // di bawah (213 item AHSP kanonis, isDemo, terlabel demonstrasi).
      // DEFAULT_PORTFOLIO_PROJECTS dipertahankan sebagai dataset legacy
      // (fixture tes & referensi), tidak lagi di-seed. Instalasi lama:
      // isi penyimpanan tetap dihormati apa adanya (aturan P0-B).
      const resolved = resolveInitialProjects(savedJson, alreadySeeded, []);
      if (resolved.shouldMarkSeeded) {
        try {
          localStorage.setItem(SEED_FLAG, '1');
        } catch {
          /* abaikan */
        }
      }
      // Premium Demo: injeksi satu kali (flag sendiri) — proyek demo lengkap
      // ditambahkan ke instalasi lama maupun baru, tanpa respawn setelah
      // pengguna menghapusnya (aturan P0-B yang sama).
      const PREMIUM_FLAG = 'ezrab_premium_demo_v1';
      const alreadyInjected = localStorage.getItem(PREMIUM_FLAG) === '1';
      const injected = injectOnceById(resolved.projects, [PREMIUM_DEMO_PROJECT], alreadyInjected);
      if (injected.shouldMarkInjected) {
        try {
          localStorage.setItem(PREMIUM_FLAG, '1');
        } catch {
          /* abaikan */
        }
      }
      // Penyegaran versi dataset demo (v2 = 213/213 berharga, 2026-11-04):
      // instalasi lama yang masih menyimpan dataset v1 diganti salinan
      // segarnya satu kali; penghapusan oleh pengguna tetap dihormati.
      const DATASET_V_KEY = 'ezrab_premium_demo_dataset_v';
      const datasetCurrent = localStorage.getItem(DATASET_V_KEY) === '2';
      const refreshed = refreshByMatch(
        injected.items,
        [PREMIUM_DEMO_PROJECT],
        (p) => p.id === PREMIUM_DEMO_PROJECT.id,
        datasetCurrent
      );
      if (!datasetCurrent) {
        try {
          localStorage.setItem(DATASET_V_KEY, '2');
        } catch {
          /* abaikan */
        }
      }
      return refreshed;
    } catch {
      // Jalur pengecualian mengikuti model yang sama: satu proyek contoh.
      return [PREMIUM_DEMO_PROJECT];
    }
  });

  // 2. Active Project ID (Persistent)
  const [currentProjectId, setCurrentProjectIdState] = useState<string | null>(() => {
    try {
      const saved = localStorage.getItem('ezrab_prod_active_project_id');
      if (saved) return saved;
      return null;
    } catch {
      return null;
    }
  });

  // 3. Calculation Runs Store
  const [calculationRuns, setCalculationRuns] = useState<CalculationRun[]>(() =>
    loadDataset<CalculationRun[]>('ezrab_prod_calculation_runs', [])
  );

  // 4. QTO Items Store
  const [qtoItems, setQtoItems] = useState<QTOItem[]>(() =>
    loadDataset<QTOItem[]>('ezrab_prod_qto_items', [])
  );

  // 5. Mappings Store
  const [mappings, setMappings] = useState<QTOItemRABMapping[]>(() =>
    loadDataset<QTOItemRABMapping[]>('ezrab_prod_qto_rab_mappings', [])
  );

  // 5.5. Work Items Store (Daftar Pekerjaan)
  const [workItems, setWorkItems] = useState<WorkItem[]>(() =>
    loadDataset<WorkItem[]>('ezrab_prod_work_items', [])
  );

  // 6. RAB Items Flat Database per Project
  // F1a: kunci yang SUDAH ADA dihormati apa adanya — termasuk array kosong
  // hasil pengguna menghapus seluruh item (menghapus semua item tidak boleh
  // memunculkan kembali item contoh setelah reload).
  // Keputusan owner 2026-11-04: instalasi pertama TIDAK lagi di-seed item
  // flagship — daftar awal kosong; item contoh satu-satunya berasal dari
  // injeksi Premium Demo (213 item) di bawah ini.
  const [allRabItems, setAllRabItems] = useState<RabItem[]>(() => {
    const result = loadVersioned<RabItem[]>('ezrab_prod_rab_items');
    if (!result.ok && (result.error === 'CORRUPT' || result.error === 'MIGRATION_FAILED')) {
      recordCorrupt('ezrab_prod_rab_items', 'Item RAB', result.error, result.raw);
    }
    const baseItems = resolveInitialRabItems(result, []);
    // Premium Demo: item-itemnya diinjeksikan satu kali dengan flag sendiri
    // (terpisah dari flag proyek agar urutan inisialisasi tidak saling kunci).
    try {
      const ITEMS_FLAG = 'ezrab_premium_demo_items_v1';
      const alreadyInjected = localStorage.getItem(ITEMS_FLAG) === '1';
      const injected = injectOnceById(baseItems, PREMIUM_DEMO_RAB_ITEMS, alreadyInjected);
      if (injected.shouldMarkInjected) {
        try {
          localStorage.setItem(ITEMS_FLAG, '1');
        } catch {
          /* abaikan */
        }
      }
      // Penyegaran versi dataset demo (v2) untuk item: pola yang sama
      // dengan proyeknya di atas.
      const ITEMS_DATASET_V_KEY = 'ezrab_premium_demo_items_dataset_v';
      const datasetCurrent = localStorage.getItem(ITEMS_DATASET_V_KEY) === '2';
      const refreshed = refreshByMatch(
        injected.items,
        PREMIUM_DEMO_RAB_ITEMS,
        (i) => i.projectId === PREMIUM_DEMO_PROJECT.id,
        datasetCurrent
      );
      if (!datasetCurrent) {
        try {
          localStorage.setItem(ITEMS_DATASET_V_KEY, '2');
        } catch {
          /* abaikan */
        }
      }
      return refreshed;
    } catch {
      return baseItems;
    }
  });

  // 7. Schedule Tasks Store
  const [scheduleTasks, setScheduleTasks] = useState<ScheduleTask[]>(() =>
    loadDataset<ScheduleTask[]>('ezrab_prod_schedule_tasks', [])
  );

  // 8. Project Price Overrides Store
  const [priceOverrides, setPriceOverrides] = useState<ProjectPriceOverride[]>(() =>
    loadDataset<ProjectPriceOverride[]>('ezrab_prod_price_overrides', [])
  );

  // 9. Version History Snapshots Store
  const [versionSnapshots, setVersionSnapshots] = useState<ProjectVersionSnapshot[]>(() =>
    loadDataset<ProjectVersionSnapshot[]>('ezrab_prod_version_snapshots', [])
  );

  // 10. Estimate Versions Store (Phase 11)
  const [estimateVersions, setEstimateVersions] = useState<EstimateVersion[]>(() =>
    loadDataset<EstimateVersion[]>('ezrab_prod_estimate_versions', [])
  );

  // 10.5 G4 — Finalization idempotency registry Store (per-project applied
  // finalization keys; persisted with the other datasets, see flushToStorage).
  const [finalizationKeys, setFinalizationKeys] = useState<FinalizationKeyRegistry>(() =>
    loadDataset<FinalizationKeyRegistry>('ezrab_prod_finalization_keys', {})
  );

  // B-01/M-24: pemberitahuan pemulihan dari korup yang tercatat selama
  // initializer dataset di atas berjalan — kini menjadi state agar
  // StorageRecoveryBanner bisa menampilkannya ke user.
  const [storageRecoveryNotices, setStorageRecoveryNotices] = useState<StorageRecoveryNotice[]>(
    () => [...recoveryNoticesRef.current]
  );

  const dismissStorageRecoveryNotice = useCallback((key: string) => {
    setStorageRecoveryNotices((prev) => prev.filter((n) => n.key !== key));
  }, []);

  const downloadQuarantineCopy = useCallback(
    (key: string) => {
      const notice = storageRecoveryNotices.find((n) => n.key === key);
      if (!notice?.quarantineKey) return;
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(notice.quarantineKey);
      } catch {
        return;
      }
      if (raw == null) return;
      const blob = new Blob([raw], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${key}-karantina.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    [storageRecoveryNotices]
  );

  const attemptQuarantineRestore = useCallback(
    (key: string): boolean => {
      const notice = storageRecoveryNotices.find((n) => n.key === key);
      if (!notice?.quarantineKey) return false;
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(notice.quarantineKey);
      } catch {
        return false;
      }
      if (raw == null) return false;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return false;
      }
      let data: unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const env = parsed as Record<string, unknown>;
        data = 'v' in env && 'data' in env ? env.data : parsed;
      } else if (Array.isArray(parsed)) {
        data = parsed;
      } else {
        return false;
      }
      const result = saveVersioned(key, data);
      if (!result.ok) return false;
      // Kunci karantina SENGAJA tidak dihapus — salinan asli tetap ada
      // bila pemulihan ternyata keliru.
      dismissStorageRecoveryNotice(key);
      window.location.reload();
      return true;
    },
    [storageRecoveryNotices, dismissStorageRecoveryNotice]
  );

  // 11. Autosave Status
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'dirty' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [externalChange, setExternalChange] = useState<{ key: string; detectedAt: string } | null>(null);

  const dismissExternalChange = useCallback(() => setExternalChange(null), []);

  // Audit Area A (2026-12-02): penekan flush untuk reload eksternal —
  // deklarasi prepareExternalReload ada di bawah pendingFlushRef.

  // Cross-tab conflict detection: if another tab writes to our dataset keys,
  // surface it to the user instead of silently overwriting on next save.
  // We do NOT auto-merge — user decides (reload or keep editing).
  useEffect(() => {
    const datasetKeys = new Set([
      'ezrab_prod_projects',
      'ezrab_prod_rab_items',
      'ezrab_prod_work_items',
      'ezrab_prod_calculation_runs',
      'ezrab_prod_qto_items',
      'ezrab_prod_qto_rab_mappings',
      'ezrab_prod_schedule_tasks',
      'ezrab_prod_price_overrides',
      'ezrab_prod_version_snapshots',
      'ezrab_prod_estimate_versions',
      'ezrab_prod_finalization_keys',
    ]);
    const unsubscribe = onExternalStorageChange((ev) => {
      if (datasetKeys.has(ev.key)) {
        setExternalChange({ key: ev.key, detectedAt: new Date().toISOString() });
      }
    });
    return unsubscribe;
  }, []);

  // AUDIT REGRESI FINAL (2026-11-03): rekonsiliasi cache ringkasan SEKALI
  // saat muat awal — instalasi lama dapat menyimpan totalRab/costSummary
  // basi terhadap record itemnya. Non-destruktif & idempoten (lihat
  // reconcileProjectSummaries di lib/demoSeed): record item tidak diubah,
  // proyek tanpa item tidak disentuh, perlakuan pajak dipertahankan.
  const summaryReconcileDoneRef = useRef(false);
  useEffect(() => {
    if (summaryReconcileDoneRef.current) return;
    summaryReconcileDoneRef.current = true;
    setProjects((prev) => {
      const { projects: next, changedIds } = reconcileProjectSummaries(prev, allRabItems);
      return changedIds.length > 0 ? next : prev;
    });
    // Hanya muat awal: allRabItems awal adalah hasil loader penyimpanan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refs for unmount flush — always point at latest state.
  const projectsRef = useRef(projects);
  const currentProjectIdRef = useRef(currentProjectId);
  const workItemsRef = useRef(workItems);
  const calculationRunsRef = useRef(calculationRuns);
  const qtoItemsRef = useRef(qtoItems);
  const mappingsRef = useRef(mappings);
  const allRabItemsRef = useRef(allRabItems);
  const scheduleTasksRef = useRef(scheduleTasks);
  const priceOverridesRef = useRef(priceOverrides);
  const versionSnapshotsRef = useRef(versionSnapshots);
  const estimateVersionsRef = useRef(estimateVersions);
  const finalizationKeysRef = useRef(finalizationKeys);
  useEffect(() => {
    projectsRef.current = projects;
    currentProjectIdRef.current = currentProjectId;
    workItemsRef.current = workItems;
    calculationRunsRef.current = calculationRuns;
    qtoItemsRef.current = qtoItems;
    mappingsRef.current = mappings;
    allRabItemsRef.current = allRabItems;
    scheduleTasksRef.current = scheduleTasks;
    priceOverridesRef.current = priceOverrides;
    versionSnapshotsRef.current = versionSnapshots;
    estimateVersionsRef.current = estimateVersions;
    finalizationKeysRef.current = finalizationKeys;
  });

  // E-GAP-E1 (2026-11-26): ref untuk efek debounce di bawah — flushToStorage
  // ikut memakainya (pendingFlushRef dibersihkan sesudah tiap percobaan
  // flush; mountedRef menjaga flushSync tidak jalan saat unmount).
  const prevDatasetsRef = useRef<unknown[] | null>(null);
  const prevSnapshotRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(currentProjectId);
  const pendingFlushRef = useRef(false);
  const mountedRef = useRef(true);

  // Audit Area A (2026-12-02): penekan flush untuk reload eksternal.
  // Tanpa ini, memilih "Muat versi terbaru" memicu reload → pagehide →
  // flush state lokal basi menimpa data tab lain yang baru dipilih user.
  const suppressFlushRef = useRef(false);
  const prepareExternalReload = useCallback(() => {
    suppressFlushRef.current = true;
    pendingFlushRef.current = false;
    setExternalChange(null);
  }, []);

  // E-GAP-E1: penanda mount. Efek ini DIDEKLARASIKAN SEBELUM efek
  // flush-unmount supaya cleanup-nya jalan duluan saat unmount (cleanup
  // React jalan dalam urutan deklarasi) — flush unmount kemudian tahu
  // bahwa flushSync harus dilewati (setState sudah no-op di sana).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Flush pending writes on unmount (e.g. project switch / tab close via React tree).
  useEffect(() => {
    return () => {
      flushToStorageRef.current();
    };
  }, []);

  // R2: sesi workspace baru dimulai saat provider ini mount — penanda
  // logout dari sesi sebelumnya dibersihkan, supaya flush unmount sesi
  // baru ini kembali normal. Tanpa ini, flush sesi baru pun akan
  // dilewati (kehilangan penyimpanan saat tab ditutup).
  useEffect(() => {
    clearLogoutInProgress();
  }, []);

  // Debounced Sync to LocalStorage (hardened)
  // Extracted so unmount can flush pending writes instead of dropping them.
  const flushToStorageRef = useRef<() => void>(() => {});
  const flushToStorage = useCallback(() => {
    // R2: saat logout sedang berlangsung, JANGAN menulis kembali state
    // dari memori ke localStorage. Flush unmount inilah yang akan
    // menghidupkan kembali kunci transien yang baru dibersihkan
    // logoutAll (penunjuk proyek aktif) — dan menulis state sesi lama
    // di atas penyimpanan yang sudah dibersihkan. Badan data proyek
    // tetap utuh di storage (tidak dihapus logout), jadi melewati
    // flush ini tidak menghilangkan data apa pun.
    if (isLogoutInProgress()) return;
    // Audit Area A (2026-12-02): reload eksternal yang dipilih user —
    // jangan tulis state lokal basi di atas data tab lain.
    if (suppressFlushRef.current) return;
    // E-GAP-E1 (2026-11-26): commit 'saving' SECARA SINKRON sebelum
    // menulis, supaya keadaan "Menyimpan…" benar-benar ter-render.
    // Tanpa flushSync, setSaveStatus('saving') di sini dan
    // setSaveStatus('saved'/'error') di bawah ter-batch dalam satu
    // render dan 'saving' tidak pernah tampil (terbukti probe jsdom:
    // tanpa flushSync urutan commit = saved → dirty → saved).
    // Saat unmount (flush via flushToStorageRef) mountedRef sudah false
    // dan flushSync dilewati — setState di sana memang sudah no-op.
    if (mountedRef.current) {
      flushSync(() => setSaveStatus('saving'));
    }
    const failures: string[] = [];
    const saveOne = (key: string, data: unknown) => {
      // B-01/M-24: kunci korup yang karantinanya gagal TIDAK ditimpa —
      // byte aslinya adalah satu-satunya salinan yang tersisa.
      if (blockedFlushKeysRef.current.has(key)) {
        failures.push(`${key}: tidak ditimpa — data korup belum terkarantina`);
        return;
      }
      const result: SaveResult = saveVersioned(key, data);
      if (!result.ok) {
        failures.push(`${key}: ${result.message}`);
      }
    };

    // Read latest state via refs to avoid stale closure on unmount flush.
    // (Values captured here are from the render that scheduled the flush.)
    saveOne('ezrab_prod_projects', projectsRef.current);
    try {
      if (currentProjectIdRef.current) {
        localStorage.setItem('ezrab_prod_active_project_id', currentProjectIdRef.current);
      } else {
        localStorage.removeItem('ezrab_prod_active_project_id');
      }
    } catch (e) {
      failures.push(`ezrab_prod_active_project_id: ${String((e as Error)?.message || e)}`);
    }
    saveOne('ezrab_prod_work_items', workItemsRef.current);
    saveOne('ezrab_prod_calculation_runs', calculationRunsRef.current);
    saveOne('ezrab_prod_qto_items', qtoItemsRef.current);
    saveOne('ezrab_prod_qto_rab_mappings', mappingsRef.current);
    saveOne('ezrab_prod_rab_items', allRabItemsRef.current);
    saveOne('ezrab_prod_schedule_tasks', scheduleTasksRef.current);
    saveOne('ezrab_prod_price_overrides', priceOverridesRef.current);
    saveOne('ezrab_prod_version_snapshots', versionSnapshotsRef.current);
    saveOne('ezrab_prod_estimate_versions', estimateVersionsRef.current);
    saveOne('ezrab_prod_finalization_keys', finalizationKeysRef.current);

    if (failures.length > 0) {
      console.error('Failed to sync EZRAB state to localStorage:', failures);
      setSaveError(failures.join('; '));
      setSaveStatus('error');
    } else {
      setSaveError(null);
      setSaveStatus('saved');
    }
    // E-GAP-E1: percobaan flush (berhasil/gagal) menutup jendela
    // "perubahan tertunda" — edit berikutnya akan menandainya lagi.
    pendingFlushRef.current = false;
  }, []);

  // Keep ref in sync so unmount flush uses the latest implementation.
  useEffect(() => {
    flushToStorageRef.current = flushToStorage;
  }, [flushToStorage]);

  // m-01 (gelombang 1B): flush perubahan tertunda saat tab disembunyikan
  // atau ditutup — jendela debounce 400 ms tidak lagi bisa menelan edit
  // terakhir bila user langsung menutup tab / berpindah aplikasi di HP.
  useEffect(() => {
    const flushIfPending = () => {
      if (pendingFlushRef.current) flushToStorageRef.current();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushIfPending();
    };
    window.addEventListener('pagehide', flushIfPending);
    window.addEventListener('beforeunload', flushIfPending);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushIfPending);
      window.removeEventListener('beforeunload', flushIfPending);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // E-GAP-E1 (2026-11-26) — keadaan 'dirty' sebelumnya DEAD STATE:
  // efek ini langsung men-set 'saving' pada setiap perubahan, sehingga
  // label "Belum tersimpan" tidak pernah bisa muncul. Siklus yang benar:
  //   data berubah → 'dirty' (jendela debounce 400 ms) → 'saving'
  //   (saat flush mulai; di-commit sinkron di flushToStorage) →
  //   'saved' / 'error' (sesudah flush).
  // Satu pendekatan saja — EFEK ini. Mutator TIDAK men-set saveStatus.
  //
  // Dua penjaga supaya 'dirty' tidak pernah bohong:
  // 1. Mount: state awal baru saja dimuat dari storage → bukan dirty.
  //    Flush mount tetap jalan seperti sebelumnya ('saving' → flush).
  // 2. Perubahan tanpa perubahan DATA (ganti proyek aktif saja, atau
  //    update no-op yang hanya men-stempel updatedAt) → bukan dirty.
  //    Data dibandingkan dengan snapshot JSON terakhir (tanpa updatedAt —
  //    stempel itu berubah di tiap updateProject walau nilainya sama).
  //    Ganti proyek saat ada perubahan tertunda TIDAK mereset 'dirty':
  //    status ini milik SELURUH store lokal (bukan per-proyek), jadi
  //    flush tertunda tetap menulis semua dataset, termasuk proyek
  //    yang ditinggalkan — tidak ada "save state proyek lain" yang
  //    bocor ke tampilan.
  useEffect(() => {
    const datasets = [
      projects,
      workItems,
      calculationRuns,
      qtoItems,
      mappings,
      allRabItems,
      scheduleTasks,
      priceOverrides,
      versionSnapshots,
      estimateVersions,
      finalizationKeys,
    ];
    const refsChanged =
      prevDatasetsRef.current === null ||
      datasets.some((d, i) => d !== prevDatasetsRef.current![i]);
    prevDatasetsRef.current = datasets;
    let snapshot = prevSnapshotRef.current;
    if (refsChanged) {
      try {
        snapshot = JSON.stringify(datasets, (k, v) => (k === 'updatedAt' ? undefined : v));
      } catch {
        // Tidak bisa diserialisasi (seharusnya tak terjadi — flush juga
        // men-JSON-kan dataset yang sama): jangan pernah klaim tidak ada
        // perubahan; anggap data berubah bila ada referensi berganti.
        snapshot = null;
      }
    }
    const isFirstRun = prevSnapshotRef.current === null;
    const dataChanged =
      !isFirstRun && (snapshot === null ? refsChanged : snapshot !== prevSnapshotRef.current);
    if (snapshot !== null) prevSnapshotRef.current = snapshot;
    const pointerChanged = prevProjectIdRef.current !== currentProjectId;
    prevProjectIdRef.current = currentProjectId;

    if (isFirstRun) {
      // Mount: tulis ulang state awal seperti sebelumnya; bukan dirty.
      setSaveStatus('saving');
      setSaveError(null);
    } else if (dataChanged) {
      pendingFlushRef.current = true;
      setSaveStatus('dirty');
      setSaveError(null);
    } else if (!pendingFlushRef.current && !pointerChanged) {
      // No-op murni: tidak ada data baru, tidak ada ganti proyek, tidak
      // ada flush tertunda — jangan sentuh status DAN jangan jadwalkan
      // tulis ulang (tidak ada yang perlu ditulis; flush unmount tetap
      // menulis bila tab ditutup).
      return;
    } else if (pointerChanged && !pendingFlushRef.current) {
      // Ganti proyek saja: hanya penunjuk aktif yang perlu ditulis.
      // Perilaku lama dipertahankan ('saving' → flush), tanpa 'dirty'
      // palsu — tidak ada data proyek yang berubah.
      setSaveStatus('saving');
      setSaveError(null);
    }
    // dataChanged, atau ganti proyek saat flush tertunda: 'dirty' tetap
    // tampil sampai flush mulai; flush tetap dijadwalkan ulang (debounce
    // 400 ms dipertahankan; pembatalan timer lama oleh cleanup efek).
    const timer = setTimeout(flushToStorage, 400);
    return () => clearTimeout(timer);
  }, [
    projects,
    currentProjectId,
    workItems,
    calculationRuns,
    qtoItems,
    mappings,
    allRabItems,
    scheduleTasks,
    priceOverrides,
    versionSnapshots,
    estimateVersions,
    finalizationKeys,
  ]);

  // Keep active project valid
  useEffect(() => {
    if (projects.length > 0) {
      if (currentProjectId && !projects.some((p) => p.id === currentProjectId)) {
        setCurrentProjectIdState(null);
      }
    } else {
      if (currentProjectId !== null) {
        setCurrentProjectIdState(null);
      }
    }
  }, [projects, currentProjectId]);

  // Active Project Object - strictly isolated, zero silent fallback to projects[0]
  const currentProject = useMemo(() => {
    return (currentProjectId ? projects.find((p) => p.id === currentProjectId) : null) || null;
  }, [projects, currentProjectId]);

  const activePid = currentProjectId || '';

  // Filtered Isolated Data per Project
  const projectWorkItems = useMemo(
    () => (activePid ? workItems.filter((w) => w.projectId === activePid) : []),
    [workItems, activePid]
  );
  const projectCalculationRuns = useMemo(
    () => (activePid ? calculationRuns.filter((r) => r.projectId === activePid) : []),
    [calculationRuns, activePid]
  );
  const projectQtoItems = useMemo(
    () => (activePid ? qtoItems.filter((q) => q.projectId === activePid) : []),
    [qtoItems, activePid]
  );
  const projectMappings = useMemo(
    () => (activePid ? mappings.filter((m) => m.projectId === activePid) : []),
    [mappings, activePid]
  );
  const projectRabItems = useMemo(
    () => (activePid ? allRabItems.filter((item) => item.projectId === activePid) : []),
    [allRabItems, activePid]
  );
  const projectScheduleTasks = useMemo(
    () => (activePid ? scheduleTasks.filter((t) => t.projectId === activePid) : []),
    [scheduleTasks, activePid]
  );
  const projectPriceOverrides = useMemo(
    () => (activePid ? priceOverrides.filter((po) => po.projectId === activePid) : []),
    [priceOverrides, activePid]
  );
  const projectVersions = useMemo(
    () => (activePid ? versionSnapshots.filter((v) => v.projectId === activePid) : []),
    [versionSnapshots, activePid]
  );
  const projectEstimateVersions = useMemo(() => {
    if (!activePid) return [];
    const list = estimateVersions.filter((v) => v.projectId === activePid);
    if (list.length === 0 && projectRabItems.length > 0) {
      // D-43/D-41 (Batch A): baseline virtual HANYA untuk tampilan sebelum
      // revisi pertama dibuat — begitu revisi pertama dibuat,
      // createEstimateVersion mem-persist baseline ASLI (v1.0) lewat engine
      // dan memo ini tidak lagi mensintesis apa pun. Stempel memakai waktu
      // pembuatan proyek yang sebenarnya, bukan lagi hardcode 2026-09-01.
      // Audit Area A (2026-12-02): total baseline digating status —
      // rumus lama memasukkan amount basi item PRICE_UNRESOLVED
      // sehingga baseline virtual menyimpang dari total kanonis
      // proyek yang sama. W1R-14 (rekonsiliasi 2026-12-02): satu
      // definisi `canonicalDirectCost` yang sama dengan baseline
      // persisten engine (totalOfItems) — baseline virtual dan
      // persisten tidak boleh lagi berbeda untuk item yang sama.
      const total = canonicalDirectCost(projectRabItems);
      return [
        {
          id: baselineVersionId(activePid),
          projectId: activePid,
          versionNumber: 'v1.0',
          label: 'v1.0 - Baseline Awal',
          timestamp: currentProject?.createdAt ?? new Date().toISOString(),
          // D-41 (Batch F): label memakai konstanta engine yang sama
          // dengan baseline persisten — tidak ada lagi literal ganda
          // yang bisa melenceng (penulis + catatan kini jujur: sistem).
          author: BASELINE_AUTHOR,
          description: BASELINE_DESCRIPTION,
          revisionNotes: BASELINE_REVISION_NOTES,
          costBefore: total,
          costAfter: total,
          difference: 0,
          percentageDiff: 0,
          rabItemsSnapshot: JSON.parse(JSON.stringify(projectRabItems)),
          itemsCount: projectRabItems.length,
          isBaseline: true,
        },
      ];
    }
    return list;
  }, [estimateVersions, activePid, projectRabItems, currentProject]);

  // D-43 (Batch A): versi estimasi AKTIF yang efektif untuk proyek aktif.
  // Pointer tersimpan (Project.activeEstimateVersionId) menang bila masih
  // menunjuk versi yang ada; proyek lama tanpa pointer memakai versi
  // terakhir; sebelum ada versi tersimpan, baseline virtual-lah yang aktif.
  const activeEstimateVersionId = useMemo(() => {
    if (!activePid) return null;
    const storedList = estimateVersions.filter((v) => v.projectId === activePid);
    const emptyFallback =
      storedList.length === 0 && projectRabItems.length > 0
        ? baselineVersionId(activePid)
        : null;
    return resolveEffectiveActiveVersionId(
      storedList,
      currentProject?.activeEstimateVersionId ?? null,
      emptyFallback
    );
  }, [estimateVersions, activePid, currentProject, projectRabItems.length]);

  // Dynamic Kurva S calculated from RAB items & Schedule Tasks
  const projectKurvaSData = useMemo(() => {
    // D-17 (audit full 2026-12-02): tanggal pekan berlabuh pada tanggal
    // proyek — tanpa startDate/targetDate engine berlabuh hari ini
    // sehingga tanggal kurva konteks bergeser harian tanpa perubahan data.
    // Sisa D-17 (rekonsiliasi 2026-12-02): proyek tanpa tanggal mulai
    // berlabuh pada tanggal pembuatannya (createdAt), bukan hari ini —
    // tanggal kurva tetap stabil dari hari ke hari.
    const { kurvaS } = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
      projectRabItems,
      projectScheduleTasks,
      12,
      currentProject?.startDate ?? currentProject?.createdAt,
      currentProject?.targetDate
    );
    return kurvaS;
  }, [projectRabItems, projectScheduleTasks, currentProject?.startDate, currentProject?.createdAt, currentProject?.targetDate]);

  // Set Current Project
  const setCurrentProjectId = useCallback((id: string | null) => {
    if (id === null) {
      setCurrentProjectIdState(null);
      return;
    }
    setProjects((available) => {
      if (available.some((project) => project.id === id)) {
        setCurrentProjectIdState(id);
      }
      return available;
    });
  }, []);

  // Recalculate and update project summary.
  // Kebijakan pajak opt-in (owner 2026-10-27): perhitungan kartu total
  // proyek memakai flag + persen PAJAK PROYEK ITU SENDIRI (bukan default
  // mesin). Komputasi dilakukan di dalam updater setProjects agar flag
  // yang baru saja disimpan lewat updateProject (mis. centang PPN di
  // Pengaturan) ikut terbaca — updater fungsional dieksekusi berurutan.
  // Fallback overhead 0% (keputusan owner 2026-11-08, menggantikan
  // fallback 10% dari 2026-10-27): overhead proyek diambil dari FIELD
  // PROYEK (yang ditulis Pengaturan); bila field itu undefined/null
  // (belum dikonfigurasi), mesin memakai fallback 0 — BUKAN persen ringkasan lama (5, default pembuatan
  // proyek). Operator ?? mempertahankan nilai eksplisit 0%. Recalculate
  // tidak pernah menulis field proyek, jadi fallback tidak menimpa
  // konfigurasi tersimpan apa pun.
  const recalculateProjectSummary = useCallback(
    (projId: string, updatedRabItemsList: RabItem[], tasksOverride?: ScheduleTask[]) => {
      const pItems = updatedRabItemsList.filter((i) => i.projectId === projId);
      // Sisa D-19 (rekonsiliasi 2026-12-02): pemanggil yang baru saja
      // mengubah daftar tugas meneruskan daftar tugas BERIKUTNYA lewat
      // tasksOverride — closure `scheduleTasks` di sini masih daftar
      // sebelum mutasi (setScheduleTasks belum ter-render), sehingga
      // progres kartu akan tertinggal satu mutasi bila diturunkan dari
      // closure. Pemanggil RAB biasa tidak meneruskannya dan tetap
      // memakai daftar tugas terkini dari closure.
      const pTasks = (tasksOverride ?? scheduleTasks).filter((t) => t.projectId === projId);

      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projId) return p;
          const cs = p.costSummary ?? ({} as any);
          const updatedCostSummary = UnifiedProjectEngine.recalculateCostSummary(pItems, {
            ...cs,
            overheadPercent: (p as any)?.overheadPercent ?? undefined,
            profitPercent: (p as any)?.profitPercent ?? cs.profitPercent,
            taxPercent: (p as any)?.ppnPercent ?? cs.taxPercent,
            ppnEnabled: (p as any)?.ppnEnabled === true,
            pphEnabled: (p as any)?.pphEnabled === true,
            pphPercent: (p as any)?.pphPercent ?? cs.pphPercent ?? 0,
          });
          // D-19 (audit full 2026-12-02): progres kartu proyek diturunkan
          // ulang dari bobot turunan RAB setiap ringkasan dihitung —
          // sebelumnya hanya ditulis saat edit tugas di Manajemen,
          // sehingga perubahan harga RAB menggeser progres
          // Laporan/Manajemen tetapi kartu dashboard diam di angka lama.
          // Tanpa tugas berbobot (null) progres lama dipertahankan
          // (proyek demo/seed membawa progres contohnya sendiri).
          const derivedProgress =
            pTasks.length > 0
              ? computeScheduleProgress(
                  UnifiedProjectEngine.recalculateScheduleAndKurvaS(
                    pItems,
                    pTasks,
                    12,
                    p.startDate,
                    p.targetDate
                  ).tasks
                )
              : null;
          return {
            ...p,
            totalRab: updatedCostSummary.grandTotal,
            itemsCount: pItems.length,
            costSummary: updatedCostSummary,
            progress: derivedProgress ?? p.progress,
            updatedAt: new Date().toISOString(),
          };
        })
      );
    },
    [scheduleTasks]
  );

  // Dipanggil sesudah updateProject mengubah flag/persen pajak atau
  // overhead, agar kartu total proyek langsung selaras dengan Rekap —
  // tanpa menunggu ada item yang diubah. Dipakai di handler simpan
  // Pengaturan Estimasi dan Pengaturan Terpadu.
  const refreshProjectTotals = useCallback(
    (projId: string) => {
      recalculateProjectSummary(projId, allRabItems);
    },
    [allRabItems, recalculateProjectSummary]
  );

  // 1. Create Project (Standardized PRJ-YYYYMM-XXXX Contract)
  const createProject = useCallback((projectData: Partial<Project>): Project => {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    // m-07: id dari pemanggil tidak ikut spread — ID akhir ditentukan di
    // sini dan dijamin unik terhadap proyek yang sudah ada.
    const { id: _pid, ...restData } = projectData;
    const randomId = () =>
      `PRJ-${yearMonth}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    let newId = projectData.id || randomId();
    let idAttempts = 0;
    while (projectsRef.current.some((p) => p.id === newId) && idAttempts < 20) {
      newId = randomId();
      idAttempts += 1;
    }
    if (projectsRef.current.some((p) => p.id === newId)) {
      newId = `${newId}-${Date.now().toString(36)}`;
    }
    // m-07: nomor proyek berurutan per tahun (PRJ-<tahun>-NNNN), bukan
    // potongan timestamp yang bisa bertabrakan.
    const numberPrefix = `PRJ-${now.getFullYear()}-`;
    let maxNumberSuffix = 0;
    for (const p of projectsRef.current) {
      const pn = p.projectNumber;
      if (typeof pn === 'string' && pn.startsWith(numberPrefix)) {
        const suffix = Number.parseInt(pn.slice(numberPrefix.length), 10);
        if (Number.isFinite(suffix) && suffix > maxNumberSuffix) maxNumberSuffix = suffix;
      }
    }
    const projectNumber = `${numberPrefix}${String(maxNumberSuffix + 1).padStart(4, '0')}`;
    const newProj: Project = {
      name: projectData.name || 'Proyek Konstruksi Baru',
      // M-04: tanpa karangan — klien/lokasi kosong tetap kosong.
      client: projectData.clientName || projectData.client || '',
      clientName: projectData.clientName || projectData.client || '',
      location: projectData.location || '',
      buildingType: projectData.buildingType || 'Rumah Tinggal',
      status: projectData.status || 'draft',
      // MASTER PRICING §10 (a) / D5 — a NEW project is born LIVE (it
      // follows current master prices). An explicit pricingMode in
      // projectData wins via the spread below (e.g. a restore/clone
      // that carries its own mode). Legacy projects (no mode) read as
      // SNAPSHOT downstream — never silently live.
      pricingMode: 'LIVE_MASTER_PRICE',
      creationMethod: projectData.creationMethod || 'manual',
      progress: 0,
      totalRab: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      itemsCount: 0,
      sections: [],
      costSummary: {
        directCost: 0,
        // Proyek BARU lahir dengan overhead/profit 0 (keputusan owner
        // 2026-11-08) — selaras fallback mesin kanonis, agar kalkulasi
        // ulang pertama tidak mengubah persen proyek baru.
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
      // Spread restData (tanpa id) tetap diizinkan — jalur duplikasi
      // draft bergantung padanya untuk costSummary/sections/totalRab
      // (FIXED-CONSERVATIVE m-07). id & projectNumber akhir dipasang
      // sesudah spread agar keunikan m-07 tidak bisa ditimpa pemanggil.
      ...restData,
      id: newId,
      projectNumber,
    };

    // M-01: satukan kunci identitas (klien/lokasi/lantai) sebelum proyek
    // masuk ref/state — semua permukaan membaca nilai yang sama.
    const synced = syncProjectIdentity(
      newProj as unknown as Record<string, unknown>,
      projectData as unknown as Record<string, unknown>
    ) as unknown as Project;

    // G4: mirror the creation into projectsRef SYNCHRONOUSLY. Callers that
    // create a project and immediately add RAB items in the same tick
    // (finalize flows) must pass bulkAddRabItems' existence check, which
    // reads the ref — React state has not settled yet at that point. The
    // every-render ref sync later overwrites the ref with the settled
    // state (which contains this project), so the mirror cannot diverge.
    projectsRef.current = [synced, ...projectsRef.current];
    setProjects((prev) => [synced, ...prev]);
    setCurrentProjectIdState(newId);
    return synced;
  }, []);

  // 2. Update Project
  const updateProject = useCallback((id: string, projectData: Partial<Project>) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const merged = { ...p, ...projectData, updatedAt: new Date().toISOString() };
        // M-01: sinkronkan kunci identitas terhadap penulisan ini —
        // mengosongkan klien/lantai/lokasi di form benar-benar
        // mengosongkan semua kunci kembarnya.
        return syncProjectIdentity(
          merged as unknown as Record<string, unknown>,
          projectData as unknown as Record<string, unknown>
        ) as unknown as Project;
      })
    );
  }, []);

  // 3. Backup Project Helper
  const backupProjectData = useCallback((id: string) => {
    const proj = projects.find((p) => p.id === id);
    if (!proj) return null;
    const backup = {
      version: '2.0',
      exportedAt: new Date().toISOString(),
      project: proj,
      workItems: workItems.filter((w) => w.projectId === id),
      rabItems: allRabItems.filter((r) => r.projectId === id),
      qtoItems: qtoItems.filter((q) => q.projectId === id),
      scheduleTasks: scheduleTasks.filter((t) => t.projectId === id),
      priceOverrides: priceOverrides.filter((po) => po.projectId === id),
      calculationRuns: calculationRuns.filter((c) => c.projectId === id),
      // Audit Area A (2026-12-02): backup ikut membawa versi estimasi
      // + snapshot versi — kaskade hapus membersihkannya, jadi backup
      // tanpa keduanya bukan salinan lengkap proyek.
      estimateVersions: estimateVersions.filter((v) => v.projectId === id),
      versionSnapshots: versionSnapshots.filter((v) => v.projectId === id),
      // D-18 (audit full 2026-12-02): backup ikut membawa riwayat
      // progres mingguan + seluruh storage per-proyek (data
      // personil/peralatan/JSA/RKK/AHSP dan record dokumen) — kaskade
      // hapus membersihkannya, jadi backup tanpa keduanya kehilangan
      // data proyek secara permanen.
      progressHistory: loadProgressHistory(id),
      projectStorage: listProjectStorage(id),
      // W3-01 residu (rekonsiliasi 2026-12-02): tiga kunci per-proyek
      // non-awalan ikut dibackup — kaskade hapus membersihkannya, jadi
      // backup tanpa ketiganya kehilangan draf wizard/sampul laporan/
      // template kustom proyek. Hanya kunci yang benar-benar ada.
      residualProjectKeys: (() => {
        const out: Record<string, unknown> = {};
        try {
          for (const key of residualProjectStorageKeys(id)) {
            const raw = localStorage.getItem(key);
            if (raw === null) continue;
            try {
              out[key] = JSON.parse(raw);
            } catch {
              out[key] = raw;
            }
          }
        } catch {
          /* storage tidak tersedia — backup tetap berisi data konteks */
        }
        return out;
      })(),
    };
    try {
      const stored = localStorage.getItem('ezrab_project_backups');
      const backups = stored ? JSON.parse(stored) : [];
      backups.unshift(backup);
      localStorage.setItem('ezrab_project_backups', JSON.stringify(backups.slice(0, 20)));
    } catch (e) {
      console.warn('Could not save to localStorage backups:', e);
    }
    return backup;
  }, [projects, workItems, allRabItems, qtoItems, scheduleTasks, priceOverrides, calculationRuns, estimateVersions, versionSnapshots]);

  // Delete Project with Cascading Clean & Automatic Backup
  const deleteProject = useCallback(
    (id: string) => {
      backupProjectData(id);
      // G4: mirror the deletion into projectsRef synchronously (same-tick
      // adds targeting this id must fail the existence check immediately),
      // and drop the project's finalization-key registry entry with the
      // rest of the cascade.
      projectsRef.current = projectsRef.current.filter((p) => p.id !== id);
      finalizationKeysRef.current = removeFinalizationKeysForProject(finalizationKeysRef.current, id);
      setFinalizationKeys(finalizationKeysRef.current);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setWorkItems((prev) => prev.filter((w) => w.projectId !== id));
      setCalculationRuns((prev) => prev.filter((r) => r.projectId !== id));
      setQtoItems((prev) => prev.filter((q) => q.projectId !== id));
      setMappings((prev) => prev.filter((m) => m.projectId !== id));
      setAllRabItems((prev) => prev.filter((r) => r.projectId !== id));
      setScheduleTasks((prev) => prev.filter((t) => t.projectId !== id));
      setPriceOverrides((prev) => prev.filter((po) => po.projectId !== id));
      setVersionSnapshots((prev) => prev.filter((v) => v.projectId !== id));
      // Audit Area A (2026-12-02): versi estimasi proyek ikut dihapus
      // — sebelumnya yatim selamanya di storage (menggelembungkan
      // kuota dan bisa menempel lagi bila id proyek dipakai ulang).
      setEstimateVersions((prev) => prev.filter((v) => v.projectId !== id));
      // D-18 (audit full 2026-12-02): riwayat progres + storage
      // per-proyek (personil/peralatan/JSA/RKK/AHSP + record dokumen)
      // ikut dibersihkan — sebelumnya yatim selamanya di localStorage.
      clearProgressHistory(id);
      clearProjectStorage(id);
      // W3-01 residu (rekonsiliasi 2026-12-02): tiga kunci non-awalan
      // milik proyek ini ikut dihapus lewat daftar kunci eksplisit —
      // kunci proyek lain tidak tersentuh.
      try {
        for (const key of residualProjectStorageKeys(id)) {
          localStorage.removeItem(key);
        }
      } catch {
        /* storage tidak tersedia */
      }
      if (currentProjectId === id) {
        setCurrentProjectIdState(null);
      }
    },
    [currentProjectId, backupProjectData]
  );

  // F1a: Duplicate project data — salin item RAB, QTO, dan mapping proyek
  // sumber ke proyek tujuan dengan id baru (nilai duplikat konsisten dengan
  // isinya; dulu duplikat hanya menyalin totalRab tanpa item apa pun).
  const duplicateProjectData = useCallback(
    (sourceProjectId: string, targetProjectId: string) => {
      const stamp = Date.now().toString(36);
      const cloned = cloneProjectItems(
        { rabItems: allRabItems, qtoItems, mappings },
        sourceProjectId,
        targetProjectId,
        (kind, _oldId, idx) =>
          `${kind}-copy-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
      );
      if (cloned.qtoItems.length > 0) {
        setQtoItems((prev) => [...prev, ...cloned.qtoItems]);
      }
      if (cloned.rabItems.length > 0) {
        setAllRabItems((prev) => {
          const next = [...prev, ...cloned.rabItems];
          recalculateProjectSummary(targetProjectId, next);
          return next;
        });
      }
      if (cloned.mappings.length > 0) {
        setMappings((prev) => [...prev, ...cloned.mappings]);
      }
      // D-18 (audit full 2026-12-02): jadwal + riwayat progres ikut
      // disalin — sebelumnya duplikat ber-RAB sama tetapi Kurva S
      // kosong diam-diam. rabItemId tugas di-remap ke item kloning;
      // riwayat progres di-remap ke tugas kloning.
      const clonedSchedule = cloneScheduleTasks(
        scheduleTasks,
        sourceProjectId,
        targetProjectId,
        cloned.rabIdMap,
        (kind, _oldId, idx) =>
          `${kind}-copy-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
      );
      if (clonedSchedule.tasks.length > 0) {
        setScheduleTasks((prev) => {
          const next = [...prev, ...clonedSchedule.tasks];
          // Sisa D-19: progres kartu target diturunkan dari tugas
          // kloning (daftar berikutnya), bukan closure basi.
          recalculateProjectSummary(targetProjectId, [...allRabItems, ...cloned.rabItems], next);
          return next;
        });
        cloneProgressHistoryTo(sourceProjectId, targetProjectId, clonedSchedule.taskIdMap);
      }
      // W3-09 (rekonsiliasi 2026-12-02): data sumber per-proyek
      // (personil/peralatan/JSA/RKK/AHSP + record dokumen/revisi/
      // ekspor) ikut disalin ke prefix target — sebelumnya duplikat
      // ber-RAB sama tetapi kehilangan seluruh data sumber diam-diam.
      // projectId di-remap dan id record diganti baru (lihat
      // cloneProjectStorageRecords); data sumber tidak berubah.
      const clonedStorage = cloneProjectStorageRecords(
        listProjectStorage(sourceProjectId),
        sourceProjectId,
        targetProjectId,
        (_oldId, idx) =>
          `${targetProjectId}-copy-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`
      );
      for (const [key, value] of Object.entries(clonedStorage)) {
        try {
          localStorage.setItem(key, JSON.stringify(value));
        } catch (e) {
          console.warn(`Gagal menyalin storage proyek ${key}:`, e);
        }
      }
    },
    [allRabItems, qtoItems, mappings, scheduleTasks, recalculateProjectSummary]
  );

  // Getters
  const getCalculationRun = useCallback(
    (runId: string) => calculationRuns.find((r) => r.id === runId),
    [calculationRuns]
  );
  const getQtoItem = useCallback(
    (qtoId: string) => qtoItems.find((q) => q.id === qtoId),
    [qtoItems]
  );

  // Check QTO Item Dependencies before deletion
  const checkQtoDependencies = useCallback(
    (qtoItemId: string) => {
      const activeMappings = mappings.filter(
        (m) => m.projectId === activePid && m.qtoItemId === qtoItemId
      );
      const linkedRab = allRabItems.filter((r) =>
        activeMappings.some((m) => m.rabItemId === r.id)
      );
      return {
        rabItems: linkedRab,
        canDeleteSafely: linkedRab.length === 0,
      };
    },
    [mappings, allRabItems, activePid]
  );

  // 4. Execute Calculation and Save (Atomic Chain with reactive propagation)
  const executeCalculationAndSave = useCallback(
    (
      calculatorId: string,
      inputs: Record<string, number>,
      options?: {
        targetQtoId?: string;
        notes?: string;
        autoSyncRab?: boolean;
        targetSectionName?: string;
        ahspCode?: string;
        unitPrice?: number;
        /** Master Repair Fase 9: integritas harga rincian kalkulator. */
        priceIntegrity?: {
          isPartial: boolean;
          unresolvedComponentCount: number;
          priceValidationWarnings?: string[];
        };
        /**
         * D-67 (Batch A): status harga kalkulator (dari priceBreakdown UI:
         * RESOLVED → PRICE_RESOLVED, REFERENCE_ESTIMATE → PRICE_ESTIMATED).
         * Disimpan bersama unitPrice di QTOItem agar sinkronisasi rekap →
         * RAB membawa provenance yang sama dengan yang dilihat user.
         */
        calculatorPriceStatus?: PriceStatus;
        /** D-67: grand total kalkulator (Rp) yang menjadi dasar unitPrice. */
        calculatorTotalCost?: number;
        /** D-67: jejak dasar harga (mis. "Grand total kalkulator Rp… / … m"). */
        priceNotes?: string;
      }
    ): { run: CalculationRun; qto: QTOItem; updatedRabItem?: RabItem } => {
      if (!currentProjectId) {
        throw new Error('Tidak ada proyek aktif. Silakan buat atau pilih proyek terlebih dahulu.');
      }

      const spec = getCalculatorById(calculatorId);
      if (!spec) {
        throw new Error(`Calculator ${calculatorId} tidak terdaftar dalam registry.`);
      }

      // Execute calculation engine with exact formula logic
      const result = spec.calculate(inputs);

      // QTO lapis kedua (rekonsiliasi 2026-12-02): kuantitas hasil
      // hitungan wajib > 0 sebelum run/QTO apa pun dibuat — view
      // sudah memblokir simpan nol/negatif/NaN (isCalculationValid),
      // tetapi pemanggil non-view tidak boleh mencatat kuantitas
      // mustahil sebagai fakta. Bentuk negasi agar NaN ikut tertolak.
      // Pemanggil view menangkap throw ini sebagai toast pesan.
      if (!(result.primaryQuantity > 0)) {
        throw new Error('Kuantitas hasil hitungan tidak valid (harus lebih dari 0) — periksa nilai input.');
      }

      // A. Create Immutable CalculationRun
      const existingRuns = calculationRuns.filter(
        (r) => r.projectId === currentProjectId && r.calculatorId === calculatorId
      );
      const version = existingRuns.length + 1;
      const calcRunId = `CALC-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;

      const newRun: CalculationRun = {
        id: calcRunId,
        projectId: currentProjectId,
        calculatorId,
        formulaVersion: spec.version,
        inputSnapshot: inputs,
        normalizedInputSnapshot: inputs,
        resultSnapshot: {
          primaryQuantity: result.primaryQuantity,
          unit: result.primaryUnit,
          breakdown: result.breakdown,
          materials: result.materials,
          labor: result.labor.map((l) => ({
            name: l.role,
            quantity: l.hoursOrDays,
            unit: l.unit,
            coefficient: l.coefficient,
          })),
          equipment: result.equipment,
          notes: options?.notes,
        },
        notes: options?.notes,
        createdBy: 'Estimator',
        createdAt: new Date().toISOString(),
        version,
        parentRunId: existingRuns.length > 0 ? existingRuns[existingRuns.length - 1].id : undefined,
      };

      setCalculationRuns((prev) => [...prev, newRun]);

      // D-67 (Batch A): harga kalkulator disimpan DI QTOItem agar jalur
      // rekap "Sinkronkan ke RAB" membawa harga yang sama dengan jalur
      // kalkulator "Tambahkan & Sinkron ke RAB". Gerbang penyimpanan sama
      // ketatnya dengan gerbang sinkron Fase 9: harga HANYA disimpan bila
      // (a) unitPrice finite & > 0 dan (b) pemanggil menyatakan rincian
      // TIDAK parsial (isPartial === false, eksplisit). Tanpa pernyataan
      // itu (priceIntegrity tidak dibawa / parsial), TIDAK ADA harga yang
      // disimpan — harga satuan dari total parsial adalah angka semu dan
      // tidak boleh menjadi harga tercatat.
      const canStorePrice =
        options?.unitPrice !== undefined &&
        Number.isFinite(options.unitPrice) &&
        options.unitPrice > 0 &&
        options?.priceIntegrity?.isPartial === false;
      const storedPriceFields: Pick<
        QTOItem,
        'unitPrice' | 'totalCost' | 'priceStatus' | 'priceUnit' | 'priceNotes' | 'priceValidationWarnings'
      > = canStorePrice
        ? {
            unitPrice: options!.unitPrice as number,
            totalCost:
              options!.calculatorTotalCost ??
              (options!.unitPrice as number) * result.primaryQuantity,
            priceStatus: options!.calculatorPriceStatus ?? 'PRICE_RESOLVED',
            priceUnit: result.primaryUnit,
            ...(options!.priceNotes ? { priceNotes: options!.priceNotes } : {}),
            ...(options!.priceIntegrity?.priceValidationWarnings?.length
              ? { priceValidationWarnings: [...options!.priceIntegrity.priceValidationWarnings] }
              : {}),
          }
        : {};
      // Bila harga TIDAK bisa disimpan, field harga lama (dari hitungan
      // sebelumnya) WAJIB dibersihkan — harga basi untuk dasar hitung yang
      // baru sama berbahayanya dengan harga karangan.
      const clearedPriceFields: Pick<
        QTOItem,
        'unitPrice' | 'totalCost' | 'priceStatus' | 'priceUnit' | 'priceNotes' | 'priceValidationWarnings'
      > = canStorePrice
        ? {}
        : {
            unitPrice: undefined,
            totalCost: undefined,
            priceStatus: undefined,
            priceUnit: undefined,
            priceNotes: undefined,
            priceValidationWarnings: undefined,
          };

      // B. Create or Update QTO Item
      let qtoToReturn: QTOItem;
      const targetQtoId = options?.targetQtoId;
      const existingQto = targetQtoId ? qtoItems.find((q) => q.id === targetQtoId) : undefined;

      if (existingQto) {
        const updatedQto: QTOItem = {
          ...existingQto,
          calculationRunId: calcRunId,
          quantity: result.primaryQuantity,
          parameterSnapshot: inputs,
          formulaSnapshot: result.formulaSteps
            .map((s) => `${s.code}: ${s.formulaText} = ${s.calculatedValue}`)
            .join(' | '),
          status: 'CALCULATED',
          source: 'CALCULATOR',
          updatedAt: new Date().toISOString(),
          // D-67: segarkan harga tersimpan dari hitungan BARU — atau
          // bersihkan bila hitungan baru tidak membawa harga lengkap.
          ...clearedPriceFields,
          ...storedPriceFields,
        };
        setQtoItems((prev) => prev.map((q) => (q.id === existingQto.id ? updatedQto : q)));
        qtoToReturn = updatedQto;
      } else {
        const newQtoId = `QTO-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
        const newQto: QTOItem = {
          id: newQtoId,
          projectId: currentProjectId,
          calculationRunId: calcRunId,
          calculatorId,
          formulaId: spec.codePrefix,
          formulaVersion: spec.version,
          kode: `${spec.codePrefix}.${(projectQtoItems.length + 1).toString().padStart(2, '0')}`,
          uraian: spec.title,
          quantity: result.primaryQuantity,
          unit: spec.primaryUnit,
          parameterSnapshot: inputs,
          formulaSnapshot: result.formulaSteps
            .map((s) => `${s.code}: ${s.formulaText} = ${s.calculatedValue}`)
            .join(' | '),
          status: 'CALCULATED',
          source: 'CALCULATOR',
          category: spec.category === 'persiapan' ? 'Pekerjaan Persiapan' : 'Pekerjaan Struktur',
          notes: options?.notes,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          // D-67: harga kalkulator (bila rincian lengkap) ikut tersimpan.
          ...storedPriceFields,
        };
        setQtoItems((prev) => [...prev, newQto]);
        qtoToReturn = newQto;
      }

      // C. Reactive Downstream Update to Linked RAB Items
      let updatedRabItemResult: RabItem | undefined;
      const existingMapping = mappings.find(
        (m) => m.projectId === currentProjectId && m.qtoItemId === qtoToReturn.id
      );

      if (existingMapping) {
        setAllRabItems((prev) => {
          const next = prev.map((item) => {
            if (item.id === existingMapping.rabItemId) {
              const newAmount = item.unitPrice == null ? null : SafeDecimalEngine.safeMultiply(result.primaryQuantity, item.unitPrice, 0);
              const updatedItem: RabItem = {
                ...item,
                volume: result.primaryQuantity,
                amount: newAmount,
                calculationRunId: calcRunId,
                volumeSource: 'CALCULATOR',
                // ONE-PASS Task C: status integritas rincian BARU kini
                // disebarkan ke item tertaut. Bila rincian berubah lengkap
                // → parsial, flag + peringatan ditetapkan (harga satuan
                // tersimpan TIDAK ditimpa, tidak ada harga sintetis); bila
                // parsial → lengkap, metadata dibersihkan dari data rincian
                // tervalidasi pemanggil. Tanpa data integritas dari
                // pemanggil, metadata lama tidak disentuh.
                ...applyRecalcPriceIntegrity(item, options?.priceIntegrity),
              };
              updatedRabItemResult = updatedItem;
              return updatedItem;
            }
            return item;
          });
          recalculateProjectSummary(currentProjectId, next);
          return next;
        });
      } else if (options?.autoSyncRab) {
        // Master Repair Fase 9 (P0): rincian komponen yang TIDAK lengkap
        // tidak boleh menjadi item RAB berharga final lewat jalur mana pun.
        // Harga satuan campuran grandTotal/volume dari breakdown parsial
        // adalah angka semu — tolak di boundary ini, bukan hanya di UI.
        if (options.priceIntegrity?.isPartial) {
          throw new Error(
            `Sinkronisasi RAB ditolak: ${options.priceIntegrity.unresolvedComponentCount} komponen belum memiliki harga — ` +
            'total kalkulator bersifat parsial dan tidak boleh tercatat sebagai harga final RAB. ' +
            'Simpan ke QTO terlebih dahulu, lalu lengkapi harga komponennya.'
          );
        }
        if (options.unitPrice === undefined || !Number.isFinite(options.unitPrice) || options.unitPrice < 0) {
          throw new Error('AHSP/pricing context wajib disediakan sebelum sinkronisasi RAB.');
        }
        // P1 fix (audit 2026-10-18): QTO auto-sync WAJIB lewat factory resmi.
        // Sebelumnya: object literal mentah tanpa priceStatus, tanpa
        // verificationStatus, tanpa identity-safety gate — melanggar aturan
        // "semua jalur masuk RAB lewat factory".
        const newRab: RabItem = createRabItemRecord(
          {
            id: `RAB-${Date.now().toString().slice(-6)}`,
            no: projectRabItems.length + 1,
            code: options?.ahspCode || '',
            category:
              options?.targetSectionName ||
              (spec.category === 'persiapan' ? 'Pekerjaan Persiapan' : 'Pekerjaan Struktur'),
            description: spec.title,
            volume: result.primaryQuantity,
            unit: spec.primaryUnit,
            unitPrice: options.unitPrice,
            ahspCode: options?.ahspCode || '',
            volumeSource: 'CALCULATOR' as const,
            qtoItemId: qtoToReturn.id,
            calculationRunId: calcRunId,
            calculatorId,
            // Price Integrity Gate 2026-11-06: teruskan status integritas
            // harga dari pemanggil ke record RAB. Factory adalah allowlist —
            // tanpa penerusan ini, isPartial/unresolvedComponentCount/
            // priceValidationWarnings yang sudah lolos gerbang di atas
            // hilang senyap saat item dibuat.
            ...(options.priceIntegrity
              ? {
                  isPartial: options.priceIntegrity.isPartial,
                  unresolvedComponentCount: options.priceIntegrity.unresolvedComponentCount,
                  ...(options.priceIntegrity.priceValidationWarnings?.length
                    ? { priceValidationWarnings: options.priceIntegrity.priceValidationWarnings }
                    : {}),
                }
              : {}),
          },
          currentProjectId,
          { defaultVolumeSource: 'CALCULATOR' as const }
        );

        const newMap: QTOItemRABMapping = {
          id: `MAP-${Date.now().toString().slice(-6)}`,
          projectId: currentProjectId,
          qtoItemId: qtoToReturn.id,
          rabItemId: newRab.id,
          quantitySource: 'CALCULATOR',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        setMappings((prev) => [...prev, newMap]);
        setAllRabItems((prev) => {
          const next = [...prev, newRab];
          recalculateProjectSummary(currentProjectId, next);
          return next;
        });
        updatedRabItemResult = newRab;
      }

      return { run: newRun, qto: qtoToReturn, updatedRabItem: updatedRabItemResult };
    },
    [currentProjectId, calculationRuns, qtoItems, mappings, projectQtoItems.length, projectRabItems.length, recalculateProjectSummary]
  );

  // 5. Sync QTO Item to RAB
  const syncQtoToRabSpreadsheet = useCallback(
    (
      qtoItemId: string,
      targetSectionName?: string,
      ahspCode?: string,
      customUnitPrice?: number
    ): RabItem => {
      if (!currentProjectId) {
        throw new Error('Tidak ada proyek aktif.');
      }

      const qto = qtoItems.find((q) => q.id === qtoItemId && q.projectId === currentProjectId);
      if (!qto) {
        throw new Error(`QTO item ${qtoItemId} tidak ditemukan.`);
      }

      // QTO lapis kedua (rekonsiliasi 2026-12-02): record lama bisa
      // membawa kuantitas 0/negatif/NaN dari sebelum gerbang simpan
      // ada — sinkronisasi menolaknya di sini agar volume mustahil
      // tidak pernah masuk RAB. Bentuk negasi agar NaN tertolak.
      if (!(qto.quantity > 0)) {
        throw new Error('Kuantitas QTO tidak valid (harus lebih dari 0) — hitung ulang item ini sebelum sinkron ke RAB.');
      }

      const existingMap = mappings.find(
        (m) => m.projectId === currentProjectId && m.qtoItemId === qtoItemId
      );

      if (existingMap) {
        const existingRab = allRabItems.find((r) => r.id === existingMap.rabItemId);
        if (existingRab) {
          // D-67 (Batch A): keputusan harga sinkron-ulang lewat SATU titik
          // (decideQtoSyncPrice). Harga pemanggil menang; item RAB yang
          // sudah berharga (termasuk harga manual user) TIDAK PERNAH
          // ditimpa; item PRICE_UNRESOLVED "disembuhkan" oleh harga
          // tersimpan QTO bila ada (kasus retry sesudah rekalkulasi
          // lengkap); tanpa harga apa pun, status lama dipertahankan.
          // (Bug audit 2026-10-18 — status tidak dihitung ulang saat harga
          // berubah — tetap tercakup: keputusan mengembalikan status baru
          // bersama harganya. Klasifikasi PRICE_RESOLVED vs PRICE_MANUAL
          // untuk harga pemanggil tetap seperti sebelumnya; lihat
          // src/lib/qtoSyncPricing.ts.)
          const decision = decideQtoSyncPrice({ customUnitPrice, qto, existingRab });
          const unitPrice = decision.unitPrice;
          const priceStatus = decision.priceStatus;
          const newAhspCode = ahspCode || existingRab.ahspCode || '';
          // Identity safety: periksa bila ahspCode berubah/diset
          let ahspIdentityStatus = existingRab.ahspIdentityStatus;
          let ahspIdentityReason = existingRab.ahspIdentityReason;
          if (ahspCode && ahspCode !== existingRab.ahspCode) {
            const idCheck = checkAhspIdentitySafety({ code: ahspCode, name: qto.uraian || '' });
            ahspIdentityStatus = idCheck.safe ? 'SAFE' : 'UNSAFE';
            ahspIdentityReason = idCheck.safe ? undefined : idCheck.reason;
          }
          const updatedRab: RabItem = {
            ...existingRab,
            volume: qto.quantity,
            unitPrice,
            priceStatus,
            verificationStatus: decision.verificationStatus,
            amount: unitPrice == null ? null : SafeDecimalEngine.safeMultiply(qto.quantity, unitPrice, 0),
            category: targetSectionName || existingRab.category,
            code: ahspCode || existingRab.code,
            ahspCode: newAhspCode,
            ...(ahspIdentityStatus ? { ahspIdentityStatus, ahspIdentityReason } : {}),
            // Jejak harga tersimpan ikut saat item "disembuhkan" dari QTO.
            ...(decision.source === 'QTO_STORED' && decision.notes
              ? { notes: decision.notes }
              : {}),
            ...(decision.priceValidationWarnings?.length
              ? { priceValidationWarnings: decision.priceValidationWarnings }
              : {}),
          };
          setAllRabItems((prev) => {
            const next = prev.map((r) => (r.id === existingRab.id ? updatedRab : r));
            recalculateProjectSummary(currentProjectId, next);
            return next;
          });
          return updatedRab;
        }
      }

      // P1 PRICE-1 fix (2026-10-09): JANGAN PERNAH mengarang harga fallback.
      // Sebelumnya: harga default Rp125.000 + kode 'AHSP.2026.01' palsu.
      // D-67 (Batch A): tanpa harga dari pemanggil, harga TERSIMPAN QTO
      // (dari kalkulator, rincian lengkap) kini ditransfer — status
      // provenance-nya dipertahankan. Baru bila tidak ada harga apa pun,
      // item menjadi PRICE_UNRESOLVED, amount 0, NEEDS_VERIFICATION.
      // Pengguna wajib mengisi harga nyata.
      const priceRes = decideQtoSyncPrice({ customUnitPrice, qto });
      const unitPrice = priceRes.unitPrice;
      const rabId = `RAB-${Date.now().toString().slice(-6)}`;
      const syncAhspCode = ahspCode || qto.kode;
      // Identity safety (audit 2026-10-18): QTO sync juga diperiksa
      const syncIdCheck = syncAhspCode
        ? checkAhspIdentitySafety({ code: syncAhspCode, name: qto.uraian || '' })
        : null;
      const newRabItem: RabItem = {
        id: rabId,
        projectId: currentProjectId,
        no: projectRabItems.length + 1,
        code: resolveQtoSyncCode(ahspCode, qto.kode),
        category: targetSectionName || qto.category || 'Pekerjaan Struktur',
        description: qto.uraian,
        volume: qto.quantity,
        unit: qto.unit,
        unitPrice,
        amount: unitPrice == null ? null : SafeDecimalEngine.safeMultiply(qto.quantity, unitPrice, 0),
        priceStatus: priceRes.priceStatus,
        verificationStatus: priceRes.verificationStatus,
        notes: priceRes.notes,
        ahspCode: syncAhspCode,
        ...(syncIdCheck ? {
          ahspIdentityStatus: (syncIdCheck.safe ? 'SAFE' : 'UNSAFE') as 'SAFE' | 'UNSAFE',
          ahspIdentityReason: syncIdCheck.safe ? undefined : syncIdCheck.reason,
        } : {}),
        ...(priceRes.priceValidationWarnings?.length
          ? { priceValidationWarnings: priceRes.priceValidationWarnings }
          : {}),
        volumeSource: qto.source === 'CALCULATOR' ? 'CALCULATOR' : 'MANUAL',
        qtoItemId: qto.id,
        calculationRunId: qto.calculationRunId,
        calculatorId: qto.calculatorId,
      };

      const newMap: QTOItemRABMapping = {
        id: `MAP-${Date.now().toString().slice(-6)}`,
        projectId: currentProjectId,
        qtoItemId: qto.id,
        rabItemId: rabId,
        quantitySource: qto.source === 'CALCULATOR' ? 'CALCULATOR' : 'MANUAL',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setMappings((prev) => [...prev, newMap]);
      setQtoItems((prev) =>
        prev.map((q) => (q.id === qtoItemId ? { ...q, status: 'SYNCED_TO_RAB' } : q))
      );
      setAllRabItems((prev) => {
        const next = [...prev, newRabItem];
        recalculateProjectSummary(currentProjectId, next);
        return next;
      });

      return newRabItem;
    },
    [currentProjectId, qtoItems, mappings, allRabItems, projectRabItems.length, recalculateProjectSummary]
  );

  // 6. Manual QTO Creation
  const createManualQtoItem = useCallback(
    (data: {
      kode?: string;
      uraian: string;
      quantity: number;
      unit: string;
      category?: string;
      notes?: string;
      /** D-67 (Batch A): harga manual opsional — disimpan sebagai harga tersimpan (PRICE_MANUAL) agar sinkronisasi membawanya ke RAB. */
      unitPrice?: number;
      priceStatus?: PriceStatus;
    }): QTOItem => {
      if (!currentProjectId) {
        throw new Error('Tidak ada proyek aktif.');
      }

      const newQtoId = `QTO-MANUAL-${Date.now().toString().slice(-6)}`;
      const manualUnit = data.unit || 'm³';
      const manualPrice =
        data.unitPrice !== undefined && Number.isFinite(data.unitPrice) && data.unitPrice >= 0
          ? data.unitPrice
          : undefined;
      const newQto: QTOItem = {
        id: newQtoId,
        projectId: currentProjectId,
        kode: data.kode || `MANUAL.${(projectQtoItems.length + 1).toString().padStart(2, '0')}`,
        uraian: data.uraian,
        quantity: Number(data.quantity) || 0,
        unit: manualUnit,
        category: data.category || 'Pekerjaan Utama',
        status: 'MANUAL',
        source: 'MANUAL',
        // D-66 (Batch B): tandai eksplisit — label sumber memeriksa
        // calculatorId, dan item manual tanpa tanda ini dulu tampil
        // sebagai "Volume Calculator".
        calculatorId: 'MANUAL',
        notes: data.notes,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        // D-67: harga manual yang diberikan eksplisit ikut tersimpan
        // (status MANUAL, bukan RESOLVED — asal harganya jujur).
        ...(manualPrice !== undefined
          ? {
              unitPrice: manualPrice,
              totalCost: manualPrice * (Number(data.quantity) || 0),
              priceStatus: data.priceStatus ?? 'PRICE_MANUAL',
              priceUnit: manualUnit,
            }
          : {}),
      };

      setQtoItems((prev) => [...prev, newQto]);
      return newQto;
    },
    [currentProjectId, projectQtoItems.length]
  );

  // 7. Delete QTO Item with Cascade Protection
  const deleteQtoItem = useCallback(
    (qtoItemId: string) => {
      if (!currentProjectId) {
        return { success: false, message: 'Tidak ada proyek aktif.' };
      }

      const activeMaps = mappings.filter(
        (m) => m.projectId === currentProjectId && m.qtoItemId === qtoItemId
      );

      // Clean mappings and detach QTO reference from RAB
      setMappings((prev) => prev.filter((m) => !(m.projectId === currentProjectId && m.qtoItemId === qtoItemId)));
      setQtoItems((prev) => prev.filter((q) => !(q.projectId === currentProjectId && q.id === qtoItemId)));

      if (activeMaps.length > 0) {
        setAllRabItems((prev) =>
          prev.map((item) => {
            if (activeMaps.some((m) => m.rabItemId === item.id)) {
              return {
                ...item,
                qtoItemId: undefined,
                calculationRunId: undefined,
                volumeSource: 'MANUAL',
              };
            }
            return item;
          })
        );
      }

      return {
        success: true,
        affectedRabCount: activeMaps.length,
        message: `QTO item berhasil dihapus.${activeMaps.length > 0 ? ` ${activeMaps.length} item RAB terkait telah dialihkan ke sumber manual.` : ''}`,
      };
    },
    [currentProjectId, mappings]
  );

  // 8. Manual Override RAB Item
  const updateRabItemManualOverride = useCallback(
    (rabItemId: string, newVolume: number, reason: string) => {
      if (!currentProjectId) return;

      setAllRabItems((prev) => {
        const next = prev.map((item) => {
          // Audit Area A (2026-12-02): mutasi item dibatasi ke proyek
          // AKTIF. Id basi dari proyek sebelumnya (mis. seleksi
          // spreadsheet yang tertinggal sesudah ganti proyek) tidak
          // boleh mengubah item proyek lain diam-diam.
          if (item.id === rabItemId && item.projectId === currentProjectId) {
            const audit: ManualOverrideAudit = {
              userId: 'Estimator',
              userName: 'Estimator Proyek',
              timestamp: new Date().toISOString(),
              reason,
              previousCalculationRunId: item.calculationRunId,
              previousVolume: item.volume,
              newVolume,
            };
            return {
              ...item,
              volume: newVolume,
              amount: item.unitPrice == null ? null : SafeDecimalEngine.safeMultiply(newVolume, item.unitPrice, 0),
              volumeSource: 'MANUAL_OVERRIDE' as VolumeSourceType,
              manualOverrideAudit: audit,
            };
          }
          return item;
        });
        recalculateProjectSummary(currentProjectId, next);
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  // 9. Update Unit Price
  const updateRabItemUnitPrice = useCallback(
    (rabItemId: string, newUnitPrice: number) => {
      if (!currentProjectId) return;
      // Audit Area A (2026-12-02): harga negatif/NaN dari pemanggil
      // mana pun tidak boleh tersimpan (amount negatif ikut tampil).
      const safePrice = Number.isFinite(newUnitPrice) ? Math.max(0, newUnitPrice) : null;
      if (safePrice == null) return;

      setAllRabItems((prev) => {
        const next = prev.map((item) => {
          if (item.id === rabItemId && item.projectId === currentProjectId) {
            const amt = SafeDecimalEngine.safeMultiply(item.volume, safePrice, 0);
            return {
              ...item,
              unitPrice: safePrice,
              amount: amt,
              totalPrice: amt,
            };
          }
          return item;
        });
        recalculateProjectSummary(currentProjectId, next);
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  const createRabItemDirect = useCallback(
    (itemData: Partial<RabItem> & { description: string; volume: number; unit: string }): RabItem => {
      if (!currentProjectId) throw new Error('Tidak ada proyek aktif.');
      // Phase 2 hardening: item construction (price-integrity rules) lives in
      // the pure, unit-tested factory — never inline coercions here.
      const newItem = createRabItemRecord(itemData, currentProjectId, {
        defaultVolumeSource: 'MANUAL',
      });

      setAllRabItems((prev) => {
        const next = [...prev, newItem];
        recalculateProjectSummary(currentProjectId, next);
        return next;
      });

      return newItem;
    },
    [currentProjectId, recalculateProjectSummary]
  );

  // P1 — one-shot template-apply dedupe state. Refs (not state) so the
  // request -> apply -> result-read sequence stays synchronous within one
  // event tick: the catalog view requests, the apply callback inserts, and
  // the view reads the result before the menu switch unmounts it.
  const templateApplyDedupePendingRef = useRef(false);
  const templateApplyDedupeSeqRef = useRef(0);
  const lastTemplateApplyResultRef = useRef<TemplateApplyDedupeResult | null>(null);

  const requestTemplateApplyDedupe = useCallback((): number => {
    templateApplyDedupePendingRef.current = true;
    templateApplyDedupeSeqRef.current += 1;
    return templateApplyDedupeSeqRef.current;
  }, []);

  const getLastTemplateApplyResult = useCallback((): TemplateApplyDedupeResult | null => {
    return lastTemplateApplyResultRef.current;
  }, []);

  // G4 — outcome of the most recent bulkAddRabItems call (same ref pattern
  // as the template-apply result above: synchronous within one event tick).
  const lastBulkAddOutcomeRef = useRef<BulkAddOutcome | null>(null);

  const getLastBulkAddOutcome = useCallback((): BulkAddOutcome | null => {
    return lastBulkAddOutcomeRef.current;
  }, []);

  const bulkAddRabItems = useCallback(
    (
      items: Array<Partial<RabItem> & { description: string; volume: number; unit: string }>,
      targetProjectId?: string,
      options?: BulkAddRabItemsOptions
    ): RabItem[] => {
      // P1: consume the one-shot request FIRST, so a requested-but-never-
      // applied flag can never leak into an unrelated later insertion
      // (e.g. when bulkAdd throws below on a missing project id).
      const dedupeSeq = templateApplyDedupeSeqRef.current;
      const dedupeRequested = templateApplyDedupePendingRef.current;
      templateApplyDedupePendingRef.current = false;
      const pid = targetProjectId || currentProjectId;
      if (!pid) throw new Error('Tidak ada proyek aktif untuk menambahkan item RAB.');

      // G4 — project-existence gate at the store boundary (ALL bulk-add
      // paths, not only finalization): an unknown/deleted target is
      // rejected BEFORE any record is built, so zero orphan rows can be
      // created. The check reads projectsRef — the store's live mirror —
      // which already contains projects created in this same tick
      // (createProject prepends synchronously), so create-then-add flows
      // (template apply, DED finalize) keep working unchanged.
      if (!projectsRef.current.some((p) => p.id === pid)) {
        lastBulkAddOutcomeRef.current = {
          duplicate: false,
          projectMissing: true,
          insertedCount: 0,
          finalizationKey: options?.finalizationKey,
        };
        const err = new Error(
          `Proyek tujuan tidak ditemukan (ID: ${pid}). Item RAB tidak disimpan — proyek mungkin sudah dihapus.`
        ) as Error & { code?: string };
        err.code = 'PROJECT_NOT_FOUND';
        throw err;
      }

      // G4 — finalization idempotency: the same key already applied to THIS
      // project makes the call a no-op duplicate (double click, retry after
      // a UI state reset, reopened analysis). Checked on the ref so a
      // repeat within the same tick is caught before any re-render. The
      // same key under a different project is a different finalization.
      const finalizationKey = options?.finalizationKey;
      if (finalizationKey && isFinalizationKeyApplied(finalizationKeysRef.current, pid, finalizationKey)) {
        lastBulkAddOutcomeRef.current = { duplicate: true, insertedCount: 0, finalizationKey };
        return [];
      }

      const newItems: RabItem[] = items.map((itemData, idx) =>
        // Phase 2 hardening: same pure factory as createRabItemDirect.
        createRabItemRecord(itemData, pid, {
          defaultVolumeSource: 'AI_GENERATED',
          defaultUnit: 'ls',
          index: idx,
        })
      );

      // P1: when (and only when) the template-apply path requested it,
      // drop exact duplicates against the TARGET project only. Existing
      // rows are never deleted or overwritten; skipped rows are counted
      // for the result message. All other callers keep the old behavior
      // byte-for-byte (insertedItems === newItems).
      let insertedItems = newItems;
      if (dedupeRequested) {
        const existingForProject = allRabItems.filter((it) => it.projectId === pid);
        const { inserted, skipped } = partitionExactDuplicates(existingForProject, newItems);
        insertedItems = inserted;
        lastTemplateApplyResultRef.current = {
          seq: dedupeSeq,
          inserted: inserted.length,
          skipped: skipped.length,
          skippedDescriptions: skipped.map((it) => it.description),
        };
      }

      setAllRabItems((prev) => {
        const next = [...prev, ...insertedItems];
        recalculateProjectSummary(pid, next);
        return next;
      });

      // G4: record the finalization key only AFTER the insert succeeded —
      // a call that threw above (factory error, missing project) never
      // burns the key, so a genuine retry stays possible. The ref is
      // updated synchronously so an immediate retry is seen as duplicate
      // before React re-renders; state follows for persistence.
      if (finalizationKey) {
        finalizationKeysRef.current = applyFinalizationKey(finalizationKeysRef.current, pid, finalizationKey);
        setFinalizationKeys(finalizationKeysRef.current);
      }
      lastBulkAddOutcomeRef.current = {
        duplicate: false,
        insertedCount: insertedItems.length,
        finalizationKey,
      };

      return insertedItems;
    },
    [currentProjectId, recalculateProjectSummary, allRabItems]
  );

  const updateRabItemFull = useCallback(
    (rabItemId: string, updates: Partial<RabItem>) => {
      if (!currentProjectId) return;

      setAllRabItems((prev) => {
        const next = prev.map((item) => {
          // Audit Area A (2026-12-02): batasi mutasi ke proyek aktif
          // (id basi lintas-proyek tidak boleh mengubah item lain).
          if (item.id === rabItemId && item.projectId === currentProjectId) {
            const updated = { ...item, ...updates };
            // G1 (Sprint 3) — edit-path closure: this update function writes
            // onto EXISTING records without passing the factory, so the
            // canonical-existence rule is enforced here at the update
            // boundary. When an edit SETS a non-empty ahspCode that does
            // not exist in the canonical catalog, mirror the factory
            // outcome: identity UNSAFE (+reason), a VERIFIED claim drops
            // to NEEDS_VERIFICATION, and an OFFICIAL_AHSP price claim
            // drops to UNRESOLVED. The typed code itself is preserved as
            // an unverified claim; price VALUE and priceStatus are not
            // touched (price axis stays independent). Edits that do not
            // set ahspCode never re-litigate pre-existing records.
            let identityPatch: Partial<RabItem> = {};
            // Keputusan B (Sprint 3.1) — cabang PENGHAPUSAN kode: bila edit
            // secara eksplisit mengosongkan ahspCode ('' atau null), penanda
            // kepercayaan yang bertumpu pada kode lama tidak boleh basi:
            // status identitas & alasannya dibersihkan (record tanpa kode
            // sah sebagai item non-AHSP — ketiadaan kode TIDAK ditandai
            // UNSAFE), klaim OFFICIAL_AHSP turun ke UNRESOLVED (provenance
            // resmi mensyaratkan kode kanonis terverifikasi), dan status
            // VERIFIED yang bertumpu pada kode itu turun ke
            // NEEDS_VERIFICATION. Edit yang tidak menyentuh ahspCode tidak
            // memicu cabang ini.
            if (
              (typeof updates.ahspCode === 'string' && updates.ahspCode.trim() === '' && typeof item.ahspCode === 'string' && item.ahspCode.trim() !== '') ||
              (updates.ahspCode === null && typeof item.ahspCode === 'string' && item.ahspCode.trim() !== '')
            ) {
              identityPatch = {
                ahspIdentityStatus: undefined,
                ahspIdentityReason: undefined,
                ...(updated.verificationStatus === 'VERIFIED'
                  ? { verificationStatus: 'NEEDS_VERIFICATION' as const }
                  : {}),
                ...(updated.priceSourceKind === 'OFFICIAL_AHSP'
                  ? { priceSourceKind: 'UNRESOLVED' as const }
                  : {}),
              };
            } else if (
              typeof updates.ahspCode === 'string' &&
              updates.ahspCode.trim() !== '' &&
              !canonicalAhspCodeExists(updates.ahspCode)
            ) {
              identityPatch = {
                ahspIdentityStatus: 'UNSAFE',
                ahspIdentityReason:
                  `Kode AHSP "${updates.ahspCode.trim()}" tidak ditemukan di katalog AHSP kanonis 2026 — ` +
                  'identitas belum terverifikasi.',
                ...(updated.verificationStatus === 'VERIFIED'
                  ? { verificationStatus: 'NEEDS_VERIFICATION' as const }
                  : {}),
                ...(updated.priceSourceKind === 'OFFICIAL_AHSP'
                  ? { priceSourceKind: 'UNRESOLVED' as const }
                  : {}),
              };
            }
            const merged = { ...updated, ...identityPatch };
            // Audit Area A (2026-12-02): sanitasi volume/harga di
            // batas store — jalur non-sel (chat, inspector, bulk)
            // tidak boleh menyimpan volume/harga negatif atau NaN.
            // Nilai tak-finite mempertahankan nilai lama; negatif
            // di-clamp 0 (selaras edit sel). Harga null tetap null.
            const rawVol = typeof updates.volume !== 'undefined' ? updates.volume : item.volume;
            const vol = Number.isFinite(rawVol) ? Math.max(0, rawVol as number) : item.volume;
            const rawUp = typeof updates.unitPrice !== 'undefined' ? updates.unitPrice : item.unitPrice;
            const up =
              rawUp == null ? null : Number.isFinite(rawUp) ? Math.max(0, rawUp as number) : item.unitPrice;
            // Audit Area A (2026-12-02): amount hanya dihitung ulang
            // bila volume/harga berubah ATAU pemanggil memberi amount
            // eksplisit (inspector AHSP: total komponen). Edit
            // deskripsi/kategori/satuan dulu menimpa amount override
            // sah dengan volume × harga — total berubah diam-diam.
            // Phase 2J P0 fix tetap berlaku: harga null → amount null.
            const priceOrVolumeTouched =
              typeof updates.volume !== 'undefined' || typeof updates.unitPrice !== 'undefined';
            const amt =
              up == null
                ? null
                : typeof updates.amount !== 'undefined' && updates.amount != null && Number.isFinite(updates.amount)
                  ? Math.max(0, updates.amount as number)
                  : priceOrVolumeTouched
                    ? SafeDecimalEngine.safeMultiply(vol, up, 0)
                    : item.amount;
            return {
              ...merged,
              volume: vol,
              unitPrice: up,
              amount: amt,
              totalPrice: amt,
            };
          }
          return item;
        });
        recalculateProjectSummary(currentProjectId, next);
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  const deleteRabItem = useCallback(
    (rabItemId: string) => {
      if (!currentProjectId) return;

      setAllRabItems((prev) => {
        // Audit Area A (2026-12-02): hapus hanya item proyek aktif —
        // id basi dari proyek lain tidak boleh ikut terhapus.
        const next = prev.filter(
          (item) => !(item.id === rabItemId && item.projectId === currentProjectId)
        );
        // Rekonsiliasi 2026-12-02: tugas jadwal tertaut item terhapus
        // ikut dibersihkan (beserta riwayat progresnya) — tugas yatim
        // berbobot basi tidak boleh menggantung di Kurva S. Rekap
        // progres memakai daftar tugas berikutnya (sisa D-19).
        const nextRabIds = new Set(
          next.filter((i) => i.projectId === currentProjectId).map((i) => i.id)
        );
        setScheduleTasks((prevTasks) => {
          const { tasks: nextTasks, removedIds } = filterOrphanScheduleTasks(
            prevTasks,
            currentProjectId,
            nextRabIds
          );
          if (removedIds.length > 0) {
            purgeProgressHistoryForTasks(currentProjectId, removedIds);
          }
          recalculateProjectSummary(currentProjectId, next, nextTasks);
          return nextTasks;
        });
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  const bulkDeleteRabItems = useCallback(
    (rabItemIds: string[]) => {
      if (!currentProjectId || rabItemIds.length === 0) return;
      const idSet = new Set(rabItemIds);

      setAllRabItems((prev) => {
        // Audit Area A (2026-12-02): hapus massal dibatasi proyek
        // aktif (seleksi basi lintas-proyek tidak menghapus data
        // proyek sebelumnya).
        const next = prev.filter(
          (item) => !(item.projectId === currentProjectId && idSet.has(item.id))
        );
        // Rekonsiliasi 2026-12-02: bersihkan tugas yatim tertaut item
        // terhapus + riwayat progresnya; rekap memakai tugas berikutnya.
        const nextRabIds = new Set(
          next.filter((i) => i.projectId === currentProjectId).map((i) => i.id)
        );
        setScheduleTasks((prevTasks) => {
          const { tasks: nextTasks, removedIds } = filterOrphanScheduleTasks(
            prevTasks,
            currentProjectId,
            nextRabIds
          );
          if (removedIds.length > 0) {
            purgeProgressHistoryForTasks(currentProjectId, removedIds);
          }
          recalculateProjectSummary(currentProjectId, next, nextTasks);
          return nextTasks;
        });
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  const replaceProjectRabItems = useCallback(
    (newItems: RabItem[], targetProjectId?: string) => {
      const pid = targetProjectId || currentProjectId;
      if (!pid) return;
      setAllRabItems((prev) => {
        const otherProjectItems = prev.filter((r) => r.projectId !== pid);
        const mappedItems = newItems.map((item) => ({ ...item, projectId: pid }));
        const next = [...otherProjectItems, ...mappedItems];
        // Rekonsiliasi 2026-12-02: penggantian daftar RAB membersihkan
        // tugas tertaut item yang tidak ikut dalam daftar baru (tugas
        // tertaut id yang dipertahankan — mis. restore versi — tetap
        // hidup); rekap memakai tugas berikutnya.
        const nextRabIds = new Set(mappedItems.map((i) => i.id));
        setScheduleTasks((prevTasks) => {
          const { tasks: nextTasks, removedIds } = filterOrphanScheduleTasks(
            prevTasks,
            pid,
            nextRabIds
          );
          if (removedIds.length > 0) {
            purgeProgressHistoryForTasks(pid, removedIds);
          }
          recalculateProjectSummary(pid, next, nextTasks);
          return nextTasks;
        });
        return next;
      });
    },
    [currentProjectId, recalculateProjectSummary]
  );

  // 10. Schedule Tasks Management
  // Validasi konteks jadwal (rekonsiliasi 2026-12-02): setiap mutasi
  // melewati validateScheduleTask — view memvalidasi untuk UX, tetapi
  // konteks adalah otoritas terakhir (auto-sync/pemanggil non-form
  // tidak boleh menyimpan tugas mustahil). Mutasi juga menurunkan
  // ulang progres kartu proyek dari daftar tugas BERIKUTNYA (sisa
  // D-19): recalculateProjectSummary membaca closure scheduleTasks
  // yang basi sesudah setScheduleTasks, jadi daftar berikutnya
  // diteruskan eksplisit lewat tasksOverride dari dalam updater.
  const addScheduleTask = useCallback(
    (taskData: Omit<ScheduleTask, 'id' | 'projectId'>): ScheduleTask => {
      if (!currentProjectId) throw new Error('Tidak ada proyek aktif.');
      const taskId = `task-${Date.now().toString().slice(-6)}`;
      const candidate: ScheduleTask = {
        ...taskData,
        id: taskId,
        projectId: currentProjectId,
      };
      const newTask = validateScheduleTask(
        candidate,
        allRabItems.filter((i) => i.projectId === currentProjectId)
      );
      setScheduleTasks((prev) => {
        const next = [...prev, newTask];
        recalculateProjectSummary(currentProjectId, allRabItems, next);
        return next;
      });
      return newTask;
    },
    [currentProjectId, allRabItems, recalculateProjectSummary]
  );

  const updateScheduleTask = useCallback(
    (taskId: string, updates: Partial<ScheduleTask>) => {
      const existing = scheduleTasks.find((t) => t.id === taskId);
      if (!existing) {
        throw new Error('Tugas jadwal tidak ditemukan.');
      }
      // id/projectId tidak pernah bisa ditimpa lewat updates —
      // identitas tugas tetap milik record aslinya.
      const { id: _ignoredId, projectId: _ignoredProjectId, ...rest } = updates;
      const merged: ScheduleTask = {
        ...existing,
        ...rest,
        id: existing.id,
        projectId: existing.projectId,
      };
      const validated = validateScheduleTask(
        merged,
        allRabItems.filter((i) => i.projectId === existing.projectId)
      );
      setScheduleTasks((prev) => {
        const next = prev.map((t) => (t.id === taskId ? validated : t));
        recalculateProjectSummary(existing.projectId, allRabItems, next);
        return next;
      });
    },
    [scheduleTasks, allRabItems, recalculateProjectSummary]
  );

  const deleteScheduleTask = useCallback(
    (taskId: string) => {
      setScheduleTasks((prev) => {
        const removed = prev.find((t) => t.id === taskId);
        const next = prev.filter((t) => t.id !== taskId);
        if (removed) {
          // Riwayat progres tugas terhapus ikut dibersihkan dan
          // progres kartu diturunkan ulang dari tugas berikutnya.
          purgeProgressHistoryForTasks(removed.projectId, [removed.id]);
          recalculateProjectSummary(removed.projectId, allRabItems, next);
        }
        return next;
      });
    },
    [allRabItems, recalculateProjectSummary]
  );

  // 11. Project Price Overrides
  const updateProjectPriceOverride = useCallback(
    (
      resourceCode: string,
      resourceName: string,
      category: 'MATERIAL' | 'LABOR' | 'EQUIPMENT',
      unit: string,
      masterPrice: number,
      projectPrice: number
    ) => {
      if (!currentProjectId) return;

      // Sync with dedicated ProjectPriceEngine
      try {
        projectPriceEngine.setProjectPrice({
          projectId: currentProjectId,
          materialId: resourceCode,
          materialCode: resourceCode,
          materialName: resourceName,
          price: projectPrice,
          unit,
          source: 'USER',
          notes: 'Ditetapkan dari Project Price Workspace',
        });
      } catch (err) {
        console.warn('Gagal menyinkronkan ke projectPriceEngine:', err);
      }

      setPriceOverrides((prev) => {
        const filtered = prev.filter(
          (p) => !(p.projectId === currentProjectId && p.resourceCode === resourceCode)
        );
        const newOverride: ProjectPriceOverride = {
          id: `PO-${Date.now().toString().slice(-6)}`,
          projectId: currentProjectId,
          resourceCode,
          resourceName,
          category,
          unit,
          masterPrice,
          projectPrice,
          isOverridden: true,
          lastUpdated: new Date().toISOString(),
        };
        return [...filtered, newOverride];
      });
    },
    [currentProjectId]
  );

  const resetProjectPriceOverride = useCallback(
    (resourceCode: string) => {
      if (!currentProjectId) return;
      try {
        projectPriceEngine.removeProjectPrice(currentProjectId, resourceCode);
      } catch (err) {
        console.warn('Gagal reset dari projectPriceEngine:', err);
      }
      setPriceOverrides((prev) =>
        prev.filter((p) => !(p.projectId === currentProjectId && p.resourceCode === resourceCode))
      );
    },
    [currentProjectId]
  );

  // 12. Version History Snapshot (Freezes prices for revision immutability)
  const createVersionSnapshot = useCallback(
    (description: string): ProjectVersionSnapshot => {
      if (!currentProjectId || !currentProject) {
        throw new Error('Tidak ada proyek aktif.');
      }

      const existingVersions = versionSnapshots.filter((v) => v.projectId === currentProjectId);
      const versionNumber = existingVersions.length + 1;
      const snapshot: ProjectVersionSnapshot = {
        id: `VER-${Date.now().toString().slice(-6)}`,
        versionNumber,
        projectId: currentProjectId,
        timestamp: new Date().toISOString(),
        description: description || `Revisi ${versionNumber}`,
        totalRab: currentProject.costSummary?.grandTotal || currentProject.totalRab || 0,
        totalDirectCost: currentProject.costSummary?.directCost || 0,
        itemsCount: projectRabItems.length,
        qtoCount: projectQtoItems.length,
      };

      // Freeze all current active project prices into immutable locked revision
      try {
        const itemsToLock = projectRabItems.map((item) => ({
          materialId: item.code || item.id,
          materialCode: item.code,
          materialName: item.description,
          price: item.unitPrice,
          unit: item.unit,
          source: 'PROJECT_PRICE' as const,
          status: 'LOCKED' as const,
        }));
        projectPriceEngine.lockRevisionPrices(
          currentProjectId,
          snapshot.id,
          snapshot.description,
          itemsToLock,
          'Ahmad Yusuf (Lead Estimator)'
        );
      } catch (err) {
        console.warn('Gagal mengunci revisi harga di projectPriceEngine:', err);
      }

      setVersionSnapshots((prev) => [snapshot, ...prev]);
      return snapshot;
    },
    [currentProjectId, currentProject, versionSnapshots, projectRabItems, projectQtoItems.length]
  );

  // 13. Trace Item Lineage
  const getSourceTrace = useCallback(
    (qtoIdOrRabId: string): SourceTraceLineage => {
      let qto = projectQtoItems.find((q) => q.id === qtoIdOrRabId);
      let rab = projectRabItems.find((r) => r.id === qtoIdOrRabId);

      if (!qto && rab && rab.qtoItemId) {
        qto = projectQtoItems.find((q) => q.id === rab!.qtoItemId);
      }
      if (!rab && qto) {
        const mapping = projectMappings.find((m) => m.qtoItemId === qto!.id);
        if (mapping) {
          rab = projectRabItems.find((r) => r.id === mapping.rabItemId);
        }
      }

      return {
        qto,
        sourceCalculator: qto?.calculatorId,
        parameters: qto?.parameterSnapshot,
        formula: qto?.formulaSnapshot,
        linkedRabItem: rab,
        usedInDownstream: {
          rab: !!rab,
          boq: !!rab,
          rekapitulasi: !!rab,
          schedule: !!rab,
          laporan: !!rab,
        },
      };
    },
    [projectQtoItems, projectRabItems, projectMappings]
  );

  // 14. Work Items (Daftar Pekerjaan) Handlers
  const createWorkItem = useCallback(
    (data: Omit<WorkItem, 'id' | 'projectId' | 'createdAt' | 'updatedAt' | 'totalAmount'>): WorkItem => {
      if (!activePid) {
        throw new Error('Tidak ada proyek aktif.');
      }
      const newId = `WI-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
      const totalAmount = SafeDecimalEngine.safeMultiply(data.volume || 0, data.unitPrice || 0, 0);
      const newItem: WorkItem = {
        ...data,
        id: newId,
        projectId: activePid,
        totalAmount,
        status: data.status || (data.volume > 0 ? 'TERHITUNG' : 'BELUM_DIHITUNG'),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setWorkItems((prev) => [newItem, ...prev]);
      return newItem;
    },
    [activePid]
  );

  const updateWorkItem = useCallback(
    (id: string, updates: Partial<WorkItem>) => {
      setWorkItems((prev) =>
        prev.map((item) => {
          if (item.id === id) {
            const vol = updates.volume !== undefined ? updates.volume : item.volume;
            const price = updates.unitPrice !== undefined ? updates.unitPrice : item.unitPrice;
            const totalAmount = SafeDecimalEngine.safeMultiply(vol, price, 0);
            return {
              ...item,
              ...updates,
              totalAmount,
              updatedAt: new Date().toISOString(),
            };
          }
          return item;
        })
      );
    },
    []
  );

  const deleteWorkItem = useCallback((id: string) => {
    setWorkItems((prev) => {
      const itemToDelete = prev.find((w) => w.id === id);
      const next = prev.filter((w) => w.id !== id);

      if (currentProjectId && itemToDelete) {
        setAllRabItems((rabPrev) => {
          const nextRab = rabPrev.filter((r) => {
            if (itemToDelete.rabItemId && r.id === itemToDelete.rabItemId) return false;
            if (r.id === id) return false;
            if (itemToDelete.code && r.code === itemToDelete.code && r.projectId === currentProjectId) return false;
            return true;
          });
          // Rekonsiliasi 2026-12-02: item RAB yang ikut terhapus lewat
          // jalur work item membersihkan tugas jadwal tertautnya +
          // riwayat progres; rekap memakai tugas berikutnya.
          const nextRabIds = new Set(
            nextRab.filter((i) => i.projectId === currentProjectId).map((i) => i.id)
          );
          setScheduleTasks((prevTasks) => {
            const { tasks: nextTasks, removedIds } = filterOrphanScheduleTasks(
              prevTasks,
              currentProjectId,
              nextRabIds
            );
            if (removedIds.length > 0) {
              purgeProgressHistoryForTasks(currentProjectId, removedIds);
            }
            recalculateProjectSummary(currentProjectId, nextRab, nextTasks);
            return nextTasks;
          });
          return nextRab;
        });
      }
      return next;
    });
  }, [currentProjectId, recalculateProjectSummary]);

  const duplicateWorkItem = useCallback(
    (id: string): WorkItem => {
      const existing = workItems.find((w) => w.id === id);
      if (!existing) throw new Error('Item pekerjaan tidak ditemukan.');
      const newId = `WI-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
      const duplicated: WorkItem = {
        ...existing,
        id: newId,
        name: `${existing.name} (Salinan)`,
        qtoItemId: undefined,
        rabItemId: undefined,
        status: existing.volume > 0 ? 'TERHITUNG' : 'BELUM_DIHITUNG',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setWorkItems((prev) => [duplicated, ...prev]);
      return duplicated;
    },
    [workItems]
  );

  const linkAhspToWorkItem = useCallback(
    (
      workItemId: string,
      ahsp: {
        code: string;
        name: string;
        unitPrice: number;
        unit?: string;
        laborPrice?: number;
        materialPrice?: number;
        equipmentPrice?: number;
      }
    ) => {
      setWorkItems((prev) =>
        prev.map((item) => {
          if (item.id === workItemId) {
            const unitPrice = ahsp.unitPrice;
            const totalAmount = SafeDecimalEngine.safeMultiply(item.volume, unitPrice, 0);
            return {
              ...item,
              ahspCode: ahsp.code,
              ahspDescription: ahsp.name,
              unit: ahsp.unit || item.unit,
              materialPrice: ahsp.materialPrice || 0,
              laborPrice: ahsp.laborPrice || 0,
              equipmentPrice: ahsp.equipmentPrice || 0,
              unitPrice,
              totalAmount,
              status: (item.status === 'MASUK_RAB' ? 'MASUK_RAB' : item.status === 'MASUK_QTO' ? 'MASUK_QTO' : 'AHSP_TERHUBUNG') as WorkItemStatus,
              updatedAt: new Date().toISOString(),
            };
          }
          return item;
        })
      );
    },
    []
  );

  const bulkSyncWorkItemsToQto = useCallback(
    (ids: string[]) => {
      if (!activePid) return;
      const targetItems = workItems.filter((w) => ids.includes(w.id) && w.projectId === activePid);
      const newQtos: QTOItem[] = [];
      const updatedWorkItems = workItems.map((w) => {
        if (ids.includes(w.id)) {
          let qtoId = w.qtoItemId;
          if (!qtoId) {
            qtoId = `QTO-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
            const newQto: QTOItem = {
              id: qtoId,
              projectId: activePid,
              kode: w.code || 'QTO.AUTO',
              uraian: w.name,
              quantity: w.volume,
              unit: w.unit,
              category: w.category,
              source: w.source,
              calculatorId: w.calculatorId,
              status: 'SYNCED_TO_RAB',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            newQtos.push(newQto);
          }
          return {
            ...w,
            qtoItemId: qtoId,
            status: 'MASUK_QTO' as WorkItemStatus,
            updatedAt: new Date().toISOString(),
          };
        }
        return w;
      });

      if (newQtos.length > 0) {
        setQtoItems((prev) => [...prev, ...newQtos]);
      }
      setWorkItems(updatedWorkItems);
    },
    [activePid, workItems]
  );

  const bulkSyncWorkItemsToRab = useCallback(
    (ids: string[]) => {
      if (!activePid) return;
      const targetItems = workItems.filter((w) => ids.includes(w.id) && w.projectId === activePid);
      const newRabItems: RabItem[] = [];
      const newMappings: QTOItemRABMapping[] = [];

      const updatedWorkItems = workItems.map((w) => {
        if (ids.includes(w.id)) {
          let rabId = w.rabItemId;
          if (!rabId) {
            rabId = `RAB-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
            const rabAmount = SafeDecimalEngine.safeMultiply(w.volume, w.unitPrice, 0);
            const newRab: RabItem = {
              id: rabId,
              no: allRabItems.length + newRabItems.length + 1,
              code: w.code || '01.01',
              category: w.category || 'Pekerjaan Utama',
              description: w.name,
              volume: w.volume,
              unit: w.unit,
              unitPrice: w.unitPrice,
              amount: rabAmount,
              ahspCode: w.ahspCode,
              projectId: activePid,
              volumeSource: w.calculatorId ? 'CALCULATOR' : 'MANUAL',
              calculatorId: w.calculatorId,
              qtoItemId: w.qtoItemId,
            };
            newRabItems.push(newRab);

            if (w.qtoItemId) {
              newMappings.push({
                id: `map-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`,
                projectId: activePid,
                qtoItemId: w.qtoItemId,
                rabItemId: rabId,
                quantitySource: w.calculatorId ? 'CALCULATOR' : 'MANUAL',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              });
            }
          }
          return {
            ...w,
            rabItemId: rabId,
            status: 'MASUK_RAB' as WorkItemStatus,
            updatedAt: new Date().toISOString(),
          };
        }
        return w;
      });

      if (newRabItems.length > 0) {
        setAllRabItems((prev) => {
          const combined = [...prev, ...newRabItems];
          recalculateProjectSummary(activePid, combined);
          return combined;
        });
      }
      if (newMappings.length > 0) {
        setMappings((prev) => [...prev, ...newMappings]);
      }
      setWorkItems(updatedWorkItems);
    },
    [activePid, workItems, allRabItems, recalculateProjectSummary]
  );

  // 14. Estimate Version Control & Scenario Engine Handlers
  // D-43 (Batch A): seluruh logika identitas revisi hidup di engine murni
  // src/engine/estimateVersioning.ts. Wrapper di sini hanya mengikat engine
  // ke state React + persistensi localStorage + penunjuk versi aktif.
  const createEstimateVersion = useCallback(
    (label: string, description: string, revisionNotes?: string, targetProjectId?: string): EstimateVersion => {
      const pid = targetProjectId || currentProjectId || (projects.length > 0 ? projects[0].id : '');
      const targetProject = projects.find((p) => p.id === pid);
      const currentItems = allRabItems.filter((i) => i.projectId === pid);
      const existingForProject = estimateVersions.filter((v) => v.projectId === pid);

      // Engine: materialisasi baseline v1.0 bila daftar masih kosong, lalu
      // revisi BARU bernomor dari maksimum yang ada — revisi pertama TIDAK
      // PERNAH lagi menjadi v1.0 dan TIDAK PERNAH menimpa baseline.
      const result = createRevision(
        existingForProject,
        pid,
        currentItems,
        { label, description, revisionNotes },
        { baselineTimestamp: targetProject?.createdAt }
      );

      setEstimateVersions((prev) => [
        ...prev.filter((v) => v.projectId !== pid),
        ...result.versions,
      ]);
      // Revisi baru memotret state live, jadi ia menjadi versi aktif.
      updateProject(pid, { activeEstimateVersionId: result.created.id });
      return result.created;
    },
    [currentProjectId, projects, allRabItems, estimateVersions, updateProject]
  );

  // MASTER PRICING §10/§11 — persist an approved adoption: the engine
  // returns the FULL new version list for the project (old versions
  // included, untouched) plus the created version; the active pointer
  // moves to the adoption version. Mirrors createEstimateVersion's
  // persistence pattern exactly.
  const applyAdoptionResult = useCallback(
    (result: AdoptionResult): void => {
      const pid = result.project.id;
      setEstimateVersions((prev) => [
        ...prev.filter((v) => v.projectId !== pid),
        ...result.versions,
      ]);
      updateProject(pid, { activeEstimateVersionId: result.created.id });
    },
    [updateProject]
  );

  const restoreEstimateVersion = useCallback(
    (versionId: string, expectedActiveVersionId?: string): { success: boolean; message: string } => {
      // Baseline virtual (belum ada versi tersimpan) SELALU sama dengan
      // state live — memulihkannya adalah no-op sukses, bukan kegagalan.
      if (versionId === baselineVersionId(activePid)) {
        const storedForActive = estimateVersions.filter((v) => v.projectId === activePid);
        if (storedForActive.length === 0) {
          return { success: true, message: 'Versi v1.0 sudah aktif.' };
        }
      }

      const targetVersion = estimateVersions.find((v) => v.id === versionId);
      if (!targetVersion) {
        return { success: false, message: 'Versi estimasi tidak ditemukan' };
      }

      const targetPid = targetVersion.projectId;
      const versionsForProject = estimateVersions.filter((v) => v.projectId === targetPid);
      const currentItems = allRabItems.filter((i) => i.projectId === targetPid);
      const targetProject = projects.find((p) => p.id === targetPid);
      const effectiveActive = resolveEffectiveActiveVersionId(
        versionsForProject,
        targetProject?.activeEstimateVersionId ?? null
      );

      // Engine memvalidasi SEMUANYA dulu (target ada, tidak basi, snapshot
      // valid) dan mengembalikan state input TANPA PERUBAHAN bila gagal —
      // aktivasi yang gagal TIDAK PERNAH mengubah versi aktif maupun item.
      const result = activateVersion(
        { versions: versionsForProject, currentItems, activeVersionId: effectiveActive },
        versionId,
        { expectedActiveVersionId }
      );

      if (!result.success) {
        return { success: false, message: result.message };
      }
      if (result.alreadyActive) {
        return { success: true, message: result.message };
      }

      // Sukses: terapkan hasil engine secara utuh (backup + item pulih +
      // penunjuk aktif pindah). Riwayat tidak pernah dihapus — backup
      // ditambahkan, versi lama utuh.
      setEstimateVersions((prev) => [
        ...prev.filter((v) => v.projectId !== targetPid),
        ...result.versions,
      ]);
      setAllRabItems((prev) => {
        const otherProjectItems = prev.filter((i) => i.projectId !== targetPid);
        const combined = [...otherProjectItems, ...result.items];
        recalculateProjectSummary(targetPid, combined);
        return combined;
      });
      updateProject(targetPid, { activeEstimateVersionId: result.activeVersionId });

      return { success: true, message: result.message };
    },
    [estimateVersions, allRabItems, projects, activePid, recalculateProjectSummary, updateProject]
  );

  const updateEstimateVersionNotes = useCallback((versionId: string, notes: string) => {
    setEstimateVersions((prev) =>
      prev.map((v) => (v.id === versionId ? { ...v, revisionNotes: notes } : v))
    );
  }, []);

  const applyScenarioToActiveProject = useCallback(
    (scenario: EstimateScenario) => {
      const pid = currentProjectId || (projects.length > 0 ? projects[0].id : '');
      if (!pid || !scenario.items || scenario.items.length === 0) return;

      // D-43 (Batch A): penerapan skenario kini jujur dalam dua versi.
      // Sebelumnya SATU versi berlabel "Penerapan <Skenario>" dibuat SEBELUM
      // item diterapkan — snapshot-nya adalah state PRA-terapan sementara
      // labelnya mengklaim hasil terapan, dan penunjuk aktif menunjuk
      // snapshot yang tidak sama dengan state live. Sekarang: (1) backup
      // state pra-terapan, lalu (2) versi "Penerapan ..." yang memotret
      // item SETELAH diterapkan — dan penunjuk aktif pindah ke versi (2).
      const targetProject = projects.find((p) => p.id === pid);
      const currentItems = allRabItems.filter((i) => i.projectId === pid);
      const existingForProject = estimateVersions.filter((v) => v.projectId === pid);
      const clonedItems = scenario.items.map((item) => ({
        ...item,
        projectId: pid,
      }));

      const backup = createRevision(
        existingForProject,
        pid,
        currentItems,
        {
          label: 'Backup Otomatis Sebelum Skenario',
          description: `Backup otomatis sebelum penerapan skenario ${scenario.name}`,
          revisionNotes: 'Dibuat otomatis oleh EZRAB Safety Recovery Engine.',
        },
        { baselineTimestamp: targetProject?.createdAt }
      );
      const applied = createRevision(
        backup.versions,
        pid,
        clonedItems,
        {
          label: `Penerapan ${scenario.name}`,
          description: `Adopsi Value Engineering dari Skenario: ${scenario.name} (${scenario.description})`,
          revisionNotes: `Target: ${scenario.targetObjective}`,
        },
        { baselineTimestamp: targetProject?.createdAt }
      );

      setEstimateVersions((prev) => [
        ...prev.filter((v) => v.projectId !== pid),
        ...applied.versions,
      ]);
      updateProject(pid, { activeEstimateVersionId: applied.created.id });

      setAllRabItems((prev) => {
        const otherProjectItems = prev.filter((i) => i.projectId !== pid);
        const combined = [...otherProjectItems, ...clonedItems];
        recalculateProjectSummary(pid, combined);
        return combined;
      });
    },
    [currentProjectId, projects, allRabItems, estimateVersions, recalculateProjectSummary, updateProject]
  );

  // 15. Load Realistic Construction Template on Demand
  const loadProjectTemplate = useCallback(
    (templateName: string = 'Rumah Tinggal Modern 2 Lantai'): Project => {
      const pId = `PRJ-SAMPLE-${Date.now().toString().slice(-4)}`;
      const sampleProject: Project = {
        id: pId,
        projectNumber: `PRJ-${new Date().getFullYear()}-001`,
        name: templateName,
        client: 'Bpk. Hendra Gunawan',
        clientName: 'Bpk. Hendra Gunawan',
        location: 'Kebayoran Baru, Jakarta Selatan',
        buildingType: 'Rumah Tinggal',
        status: 'in_progress',
        progress: 25,
        totalRab: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        itemsCount: 6,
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
      };

      // Seed connected items
      const sampleRuns: CalculationRun[] = [
        {
          id: `CALC-${pId}-01`,
          projectId: pId,
          calculatorId: 'BOWPLANK',
          formulaVersion: '1.0',
          inputSnapshot: { p: 15, l: 10, c: 0.6, h: 1, r: 2 },
          normalizedInputSnapshot: { p: 15, l: 10, c: 0.6, h: 1, r: 2 },
          resultSnapshot: { primaryQuantity: 54.0, unit: 'm', breakdown: { keliling: 54.0, luas: 182.4 } },
          createdBy: 'Estimator',
          createdAt: new Date().toISOString(),
          version: 1,
        },
        {
          id: `CALC-${pId}-02`,
          projectId: pId,
          calculatorId: 'PONDASI_BATU_KALI',
          formulaVersion: '1.0',
          inputSnapshot: { p: 48, a: 0.3, b: 0.8, t: 0.8 },
          normalizedInputSnapshot: { p: 48, a: 0.3, b: 0.8, t: 0.8 },
          resultSnapshot: { primaryQuantity: 21.12, unit: 'm³', breakdown: { volume: 21.12 } },
          createdBy: 'Estimator',
          createdAt: new Date().toISOString(),
          version: 1,
        },
      ];

      const sampleQto: QTOItem[] = [
        {
          id: `QTO-${pId}-01`,
          projectId: pId,
          calculationRunId: `CALC-${pId}-01`,
          calculatorId: 'BOWPLANK',
          kode: '1.01',
          uraian: 'Pengukuran & Pemasangan Bowplank',
          quantity: 54.0,
          unit: 'm',
          parameterSnapshot: { p: 15, l: 10, c: 0.6, h: 1, r: 2 },
          formulaSnapshot: 'Keliling = 2 * (15 + 10 + 2*1) = 54.0 m',
          status: 'VERIFIED',
          source: 'CALCULATOR',
          category: 'Pekerjaan Persiapan',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: `QTO-${pId}-02`,
          projectId: pId,
          calculationRunId: `CALC-${pId}-02`,
          calculatorId: 'PONDASI_BATU_KALI',
          kode: '2.01',
          uraian: 'Pemasangan Pondasi Batu Kali 1:4',
          quantity: 21.12,
          unit: 'm³',
          parameterSnapshot: { p: 48, a: 0.3, b: 0.8, t: 0.8 },
          formulaSnapshot: 'Volume = 48 * ((0.3+0.8)/2) * 0.8 = 21.12 m³',
          status: 'VERIFIED',
          source: 'CALCULATOR',
          category: 'Pekerjaan Pondasi',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: `QTO-${pId}-03`,
          projectId: pId,
          kode: '3.01',
          uraian: 'Pekerjaan Beton Kolom K1 15/15',
          quantity: 8.4,
          unit: 'm³',
          status: 'VERIFIED',
          source: 'MANUAL',
          // D-66 (Batch B): tandai eksplisit agar label sumber benar.
          calculatorId: 'MANUAL',
          category: 'Pekerjaan Struktur',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];

      const sampleRab: RabItem[] = [
        {
          id: `RAB-${pId}-01`,
          projectId: pId,
          no: 1,
          code: 'A.2.2.1.1',
          category: 'Pekerjaan Persiapan',
          description: 'Pengukuran & Pemasangan Bowplank',
          volume: 54.0,
          unit: 'm',
          unitPrice: 125000,
          amount: 6750000,
          ahspCode: 'A.2.2.1.1',
          volumeSource: 'CALCULATOR',
          qtoItemId: `QTO-${pId}-01`,
          calculationRunId: `CALC-${pId}-01`,
          calculatorId: 'BOWPLANK',
        },
        {
          id: `RAB-${pId}-02`,
          projectId: pId,
          no: 2,
          code: 'A.3.2.1.2',
          category: 'Pekerjaan Pondasi',
          description: 'Pemasangan Pondasi Batu Kali 1:4',
          volume: 21.12,
          unit: 'm³',
          unitPrice: 980000,
          amount: 20697600,
          ahspCode: 'A.3.2.1.2',
          volumeSource: 'CALCULATOR',
          qtoItemId: `QTO-${pId}-02`,
          calculationRunId: `CALC-${pId}-02`,
          calculatorId: 'PONDASI_BATU_KALI',
        },
        {
          id: `RAB-${pId}-03`,
          projectId: pId,
          no: 3,
          code: 'A.4.1.1.5',
          category: 'Pekerjaan Struktur',
          description: 'Pekerjaan Beton Kolom K1 15/15',
          volume: 8.4,
          unit: 'm³',
          unitPrice: 4850000,
          amount: 40740000,
          ahspCode: 'A.4.1.1.5',
          volumeSource: 'MANUAL',
          qtoItemId: `QTO-${pId}-03`,
        },
      ];

      const sampleMappings: QTOItemRABMapping[] = [
        {
          id: `MAP-${pId}-01`,
          projectId: pId,
          qtoItemId: `QTO-${pId}-01`,
          rabItemId: `RAB-${pId}-01`,
          quantitySource: 'CALCULATOR',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: `MAP-${pId}-02`,
          projectId: pId,
          qtoItemId: `QTO-${pId}-02`,
          rabItemId: `RAB-${pId}-02`,
          quantitySource: 'CALCULATOR',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: `MAP-${pId}-03`,
          projectId: pId,
          qtoItemId: `QTO-${pId}-03`,
          rabItemId: `RAB-${pId}-03`,
          quantitySource: 'MANUAL',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];

      const sampleTasks: ScheduleTask[] = [
        {
          id: `TASK-${pId}-01`,
          projectId: pId,
          name: 'Pekerjaan Persiapan',
          category: 'Pekerjaan Persiapan',
          rabItemId: `RAB-${pId}-01`,
          weightPercent: 9.89,
          startDate: 'Minggu 1',
          endDate: 'Minggu 2',
          startWeek: 1,
          endWeek: 2,
          durationWeeks: 2,
          actualProgressPercent: 100,
          status: 'COMPLETED',
        },
        {
          id: `TASK-${pId}-02`,
          projectId: pId,
          name: 'Pekerjaan Pondasi',
          category: 'Pekerjaan Pondasi',
          rabItemId: `RAB-${pId}-02`,
          weightPercent: 30.34,
          startDate: 'Minggu 2',
          endDate: 'Minggu 5',
          startWeek: 2,
          endWeek: 5,
          durationWeeks: 4,
          actualProgressPercent: 60,
          status: 'ON_TRACK',
        },
        {
          id: `TASK-${pId}-03`,
          projectId: pId,
          name: 'Pekerjaan Struktur',
          category: 'Pekerjaan Struktur',
          rabItemId: `RAB-${pId}-03`,
          weightPercent: 59.77,
          startDate: 'Minggu 4',
          endDate: 'Minggu 10',
          startWeek: 4,
          endWeek: 10,
          durationWeeks: 7,
          actualProgressPercent: 0,
          status: 'PENDING',
        },
      ];

      const direct = sampleRab.reduce((sum, i) => sum + (i.amount ?? 0), 0);
      // Proyek contoh juga 0/0 (keputusan owner 2026-11-08 05:01 —
      // penyamaan template/contoh/portfolio): tanpa markup overhead/
      // profit 5%; total contoh konsisten internal dari item-itemnya.
      const overhead = 0;
      const profit = 0;
      const subtotal = direct + overhead + profit;
      const tax = Math.round(subtotal * 0.11);
      const grandTotal = subtotal + tax;

      sampleProject.totalRab = grandTotal;
      sampleProject.costSummary = {
        directCost: direct,
        overheadPercent: 0,
        overheadAmount: overhead,
        profitPercent: 0,
        profitAmount: profit,
        contingencyPercent: 0,
        contingencyAmount: 0,
        directorMarkupPercent: 0,
        directorMarkupNominal: 0,
        directorMarkupTotal: 0,
        showMarkupToEditor: false,
        showMarkupToClient: false,
        subtotalBeforeTax: subtotal,
        taxPercent: 11,
        taxAmount: tax,
        grandTotal,
        costPerM2: 0,
      };

      setProjects((prev) => [sampleProject, ...prev]);
      setCalculationRuns((prev) => [...prev, ...sampleRuns]);
      setQtoItems((prev) => [...prev, ...sampleQto]);
      setAllRabItems((prev) => [...prev, ...sampleRab]);
      setMappings((prev) => [...prev, ...sampleMappings]);
      setScheduleTasks((prev) => [...prev, ...sampleTasks]);
      setCurrentProjectIdState(pId);

      return sampleProject;
    },
    []
  );

  // 15. Reset all production data cleanly
  const resetAllProductionData = useCallback(() => {
    localStorage.removeItem('ezrab_prod_projects');
    localStorage.removeItem('ezrab_prod_active_project_id');
    localStorage.removeItem('ezrab_prod_work_items');
    localStorage.removeItem('ezrab_prod_calculation_runs');
    localStorage.removeItem('ezrab_prod_qto_items');
    localStorage.removeItem('ezrab_prod_qto_rab_mappings');
    localStorage.removeItem('ezrab_prod_rab_items');
    localStorage.removeItem('ezrab_prod_schedule_tasks');
    localStorage.removeItem('ezrab_prod_price_overrides');
    localStorage.removeItem('ezrab_prod_version_snapshots');
    localStorage.removeItem('ezrab_prod_estimate_versions');
    localStorage.removeItem('ezrab_prod_finalization_keys');

    projectsRef.current = [];
    finalizationKeysRef.current = {};
    setFinalizationKeys({});
    setProjects([]);
    setCurrentProjectIdState(null);
    setWorkItems([]);
    setCalculationRuns([]);
    setQtoItems([]);
    setMappings([]);
    setAllRabItems([]);
    setScheduleTasks([]);
    setPriceOverrides([]);
    setVersionSnapshots([]);
    setEstimateVersions([]);
  }, []);

  const value = useMemo(
    () => ({
      projects,
      currentProjectId,
      currentProject,
      setCurrentProjectId,
      createProject,
      updateProject,
      refreshProjectTotals,
      deleteProject,
      duplicateProjectData,
      backupProjectData,
      allWorkItems: workItems,
      projectWorkItems,
      createWorkItem,
      updateWorkItem,
      deleteWorkItem,
      duplicateWorkItem,
      bulkSyncWorkItemsToQto,
      bulkSyncWorkItemsToRab,
      linkAhspToWorkItem,
      calculationRuns,
      projectCalculationRuns,
      getCalculationRun,
      qtoItems,
      projectQtoItems,
      getQtoItem,
      createManualQtoItem,
      deleteQtoItem,
      checkQtoDependencies,
      mappings,
      projectMappings,
      getSourceTrace,
      allRabItems,
      projectRabItems,
      executeCalculationAndSave,
      syncQtoToRabSpreadsheet,
      updateRabItemManualOverride,
      updateRabItemUnitPrice,
      createRabItemDirect,
      bulkAddRabItems,
      getLastBulkAddOutcome,
      requestTemplateApplyDedupe,
      getLastTemplateApplyResult,
      updateRabItemFull,
      deleteRabItem,
      bulkDeleteRabItems,
      replaceProjectRabItems,
      scheduleTasks,
      projectScheduleTasks,
      projectKurvaSData,
      addScheduleTask,
      updateScheduleTask,
      deleteScheduleTask,
      projectPriceOverrides,
      updateProjectPriceOverride,
      resetProjectPriceOverride,
      estimateVersions,
      projectEstimateVersions,
      activeEstimateVersionId,
      createEstimateVersion,
      applyAdoptionResult,
      restoreEstimateVersion,
      updateEstimateVersionNotes,
      applyScenarioToActiveProject,
      projectVersions,
      createVersionSnapshot,
      saveStatus,
      saveError,
      storageRecoveryNotices,
      dismissStorageRecoveryNotice,
      downloadQuarantineCopy,
      attemptQuarantineRestore,
      externalChange,
      dismissExternalChange,
      prepareExternalReload,
      loadProjectTemplate,
      resetAllProductionData,
    }),
    [
      projects,
      currentProjectId,
      currentProject,
      setCurrentProjectId,
      createProject,
      updateProject,
      refreshProjectTotals,
      deleteProject,
      duplicateProjectData,
      backupProjectData,
      workItems,
      projectWorkItems,
      createWorkItem,
      updateWorkItem,
      deleteWorkItem,
      duplicateWorkItem,
      bulkSyncWorkItemsToQto,
      bulkSyncWorkItemsToRab,
      linkAhspToWorkItem,
      calculationRuns,
      projectCalculationRuns,
      getCalculationRun,
      qtoItems,
      projectQtoItems,
      getQtoItem,
      createManualQtoItem,
      deleteQtoItem,
      checkQtoDependencies,
      mappings,
      projectMappings,
      getSourceTrace,
      allRabItems,
      projectRabItems,
      executeCalculationAndSave,
      syncQtoToRabSpreadsheet,
      updateRabItemManualOverride,
      updateRabItemUnitPrice,
      createRabItemDirect,
      bulkAddRabItems,
      getLastBulkAddOutcome,
      requestTemplateApplyDedupe,
      getLastTemplateApplyResult,
      updateRabItemFull,
      deleteRabItem,
      bulkDeleteRabItems,
      replaceProjectRabItems,
      scheduleTasks,
      projectScheduleTasks,
      projectKurvaSData,
      addScheduleTask,
      updateScheduleTask,
      deleteScheduleTask,
      projectPriceOverrides,
      updateProjectPriceOverride,
      resetProjectPriceOverride,
      estimateVersions,
      projectEstimateVersions,
      activeEstimateVersionId,
      createEstimateVersion,
      applyAdoptionResult,
      restoreEstimateVersion,
      updateEstimateVersionNotes,
      applyScenarioToActiveProject,
      projectVersions,
      createVersionSnapshot,
      saveStatus,
      saveError,
      storageRecoveryNotices,
      dismissStorageRecoveryNotice,
      downloadQuarantineCopy,
      attemptQuarantineRestore,
      externalChange,
      dismissExternalChange,
      prepareExternalReload,
      loadProjectTemplate,
      resetAllProductionData,
    ]
  );

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
};

export const useProject = (): ProjectContextType => {
  const context = useContext(ProjectContext);
  if (!context) {
    throw new Error('useProject must be used within a ProjectProvider');
  }
  return context;
};
