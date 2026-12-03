import type { DocumentDefinition, DocumentData, ProjectMasterData } from './types';
import type { RABItem, RabItem, ScheduleTask, KurvaSDataPoint } from '../types';
import { mapBoqRows } from './integrations/boqIntegration';
import { mapRabRows } from './integrations/rabIntegration';
import { mapScheduleRows } from './integrations/scheduleIntegration';
import { mapKurvaSData } from './integrations/kurvaSIntegration';
import { mapAhspRows } from './integrations/ahspIntegration';
import { mapRkkRows } from './integrations/rkkIntegration';
import { mapJsaRows } from './integrations/jsaIntegration';
import { mapPersonnelRows } from './integrations/personnelIntegration';
import { mapEquipmentRows } from './integrations/equipmentIntegration';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { buildLaporanKurvaS } from '../lib/kurvaSHonesty';
import { loadProgressHistory } from '../lib/progressHistory';
import type { ProjectAhspItem, ProjectEquipment, ProjectJsaItem, ProjectPersonnel, ProjectRkkData } from '../project-data';

export interface DocumentSourceContext {
  master: ProjectMasterData;
  /**
   * Konfigurasi biaya proyek (field proyek + costSummary) untuk resolver
   * kanonis — sumber grand total dokumen (B4). Tanpa ini total dokumen
   * jatuh ke default mesin 0%/0%/pajak mati.
   */
  costConfig?: import('../engine/projectCostConfig').ProjectCostConfigInput | null;
  rabItems?: Array<RABItem | RabItem>;
  scheduleTasks?: ScheduleTask[];
  kurvaSData?: KurvaSDataPoint[];
  ahsp?: Array<Record<string, unknown>>;
  rkk?: Array<Record<string, unknown>>;
  jsa?: Array<Record<string, unknown>>;
  personnel?: Array<Record<string, unknown>>;
  equipment?: Array<Record<string, unknown>>;
  projectAhspItems?: ProjectAhspItem[];
  projectRkk?: ProjectRkkData[];
  projectJsa?: ProjectJsaItem[];
  projectPersonnel?: ProjectPersonnel[];
  projectEquipment?: ProjectEquipment[];
  userFieldValues?: Record<string, any>;
  companyHeaderId?: string;
  revision?: number;
  metadata?: Record<string, unknown>;
}

export const buildDocumentData = (
  definition: DocumentDefinition,
  context: DocumentSourceContext
): DocumentData => {
  const rab = mapRabRows(context.rabItems || []);
  const boq = mapBoqRows(context.rabItems || []);
  // D-03 (Audit Area D): jadwal & Kurva S dokumen diturunkan ulang dari
  // RAB + tugas tersimpan dengan engine yang sama seperti aplikasi —
  // bobot tersimpan bisa basi sesudah RAB berubah, dan titik kurva
  // konteks membawa actualProgressPercent hasil penyebaran progres
  // terkini (seri waktu karangan). Aktual dokumen hanya dari riwayat
  // laporan mingguan (buildLaporanKurvaS), sama seperti Laporan.
  const derivedSchedule = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
    (context.rabItems || []) as RabItem[],
    context.scheduleTasks || [],
    12,
    context.master.startDate || undefined,
    context.master.endDate || undefined
  );
  const schedule = mapScheduleRows(derivedSchedule.tasks);
  const honestCurve = buildLaporanKurvaS(
    derivedSchedule.kurvaS,
    derivedSchedule.tasks,
    loadProgressHistory(context.master.projectNumber || '')
  );
  const curveS = honestCurve.available
    ? honestCurve.weeks.map((w) => ({
        period: w.week,
        plannedProgress: w.planWeekly,
        cumulativeProgress: w.planCum,
        actualProgress: w.actCum,
      }))
    : mapKurvaSData([]);
  const ahsp = mapAhspRows(context.ahsp || context.projectAhspItems || []);
  const rkk = mapRkkRows(context.rkk || context.projectRkk || []);
  const jsa = mapJsaRows(context.jsa || context.projectJsa || []);
  const personnel = mapPersonnelRows(context.personnel || context.projectPersonnel || []);
  const equipment = mapEquipmentRows(context.equipment || context.projectEquipment || []);

  const revision = context.revision !== undefined ? context.revision : 0;
  const userVals = context.userFieldValues || {};

  const signatoryName = userVals['signatory.name'] || userVals['director_name'] || context.master.director || '';
  const signatoryPosition = userVals['signatory.position'] || userVals['director_position'] || 'Direktur Utama';

  return {
    project: context.master,
    company: {
      // B3e: identitas perusahaan dari isian pengguna (kop terpilih)
      // menang atas master — ekspor tidak boleh mengabaikannya.
      name: userVals['company.name'] || userVals['companyName'] || context.master.companyName || '',
      address: userVals['company.address'] || userVals['companyAddress'] || context.master.companyAddress || '',
      phone: userVals['company.phone'] || userVals['companyPhone'] || context.master.companyPhone || '',
      email: userVals['company.email'] || userVals['companyEmail'] || context.master.companyEmail || '',
      logo: context.master.companyLogo,
      signature: context.master.companySignature,
      signatory: signatoryName,
      signatoryPosition: signatoryPosition,
    },
    boq,
    rab,
    ahsp,
    schedule,
    curveS,
    rkk,
    jsa,
    personnel,
    equipment,
    metadata: {
      definitionId: definition.id,
      definitionCode: definition.code,
      definitionName: definition.name,
      sourceModule: definition.existingModule || 'Project Master Data',
      generatedAt: new Date().toISOString(),
      revision,
      ...(context.metadata || {}),
    },
    revision,
  };
};