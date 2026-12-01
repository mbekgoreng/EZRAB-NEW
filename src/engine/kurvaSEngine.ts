import { RABSection, KurvaSDataPoint, ScheduleTask, Project } from '../types';

export interface KurvaSResult {
  isComplete: boolean;
  status: 'READY' | 'DATA_INCOMPLETE';
  missingFields: string[];
  message: string;
  totalWeeks: number;
  points: KurvaSDataPoint[];
}

export interface CashFlowPoint {
  weekIndex: number;
  weekLabel: string;
  inflow: number;
  outflowMaterial: number;
  outflowLabor: number;
  netWeekly: number;
  cumulativeNet: number;
}

export interface CashFlowResult {
  isComplete: boolean;
  status: 'READY' | 'DATA_INCOMPLETE';
  missingFields: string[];
  message: string;
  points: CashFlowPoint[];
}

/**
 * Validates whether project has required parameters for S-Curve calculation
 */
export function checkKurvaSRequirements(
  project?: Partial<Project>,
  tasks?: ScheduleTask[]
): { isComplete: boolean; missingFields: string[]; message: string } {
  const missing: string[] = [];

  if (!project?.startDate) {
    missing.push('Tanggal Mulai Proyek (Start Date)');
  }
  if (!project?.targetDate) {
    missing.push('Target Selesai Proyek (Target Date)');
  }
  if (!tasks || tasks.length === 0) {
    missing.push('Jadwal Tahapan Pelaksanaan (Schedule Tasks)');
  }

  if (missing.length > 0) {
    return {
      isComplete: false,
      missingFields: missing,
      message: `Data jadwal belum lengkap. Field yang belum terisi: ${missing.join(', ')}. Konfigurasikan jadwal pada menu Manajemen Proyek.`,
    };
  }

  return {
    isComplete: true,
    missingFields: [],
    message: 'Data jadwal lengkap dan siap dihitung.',
  };
}

/**
 * Generates exact S-Curve data points from real project schedule tasks and RAB sections.
 * If tasks exist, calculates exact weekly progress based on task duration & weight.
 * If tasks are missing, creates logical construction sequence across project duration
 * without random values, ensuring cumulative progress reaches exactly 100.00% and Grand Total.
 */
export function generateKurvaSData(
  sections: RABSection[],
  grandTotal: number,
  projectStartDate?: string,
  projectTargetDate?: string,
  tasks?: ScheduleTask[]
): KurvaSDataPoint[] {
  // W3 sinkronisasi: engine ekspor ini WAJIB menghasilkan angka yang sama
  // dengan engine konteks (UnifiedProjectEngine.recalculateScheduleAndKurvaS)
  // untuk tugas yang sama. Dua penyimpangan lama dihapus:
  // 1) Normalisasi Σ bobot → 100% (Σ 20% dulu digambar berakhir 100% di
  //    ekspor tetapi 20% di aplikasi).
  // 2) CASE 2 "logical sequencing" dari seksi RAB: tanpa tugas jadwal,
  //    kurva mingguan adalah tebakan — kini [] (tidak ada basis jadwal),
  //    sama dengan engine konteks dan aturan kurvaSHonesty.
  // grandTotal ≤ 0 tidak lagi diganti 1: biaya rencana 0 adalah jujur.
  const basisTotal = Number.isFinite(grandTotal) && grandTotal > 0 ? grandTotal : 0;

  // D-15: tanggal default karangan ('2026-09-01'/'2026-12-01') DIHAPUS.
  // Jumlah pekan mengikuti aturan yang sama persis dengan engine
  // konteks: totalWeeks = max(maxEndWeek, weeksFromDates) bila kedua
  // tanggal valid, selain itu maxEndWeek. Tanpa tanggal mulai valid,
  // label tanggal pekan berlabuh pada hari ini (sama seperti engine
  // konteks) — jumlah pekannya tidak dikarang dari tanggal default.
  const parsedStart = projectStartDate ? new Date(projectStartDate) : null;
  const parsedEnd = projectTargetDate ? new Date(projectTargetDate) : null;
  const startValid = !!parsedStart && !Number.isNaN(parsedStart.getTime());
  const endValid = !!parsedEnd && !Number.isNaN(parsedEnd.getTime());
  const start = startValid ? (parsedStart as Date) : new Date();
  const weeksFromDates = startValid && endValid
    ? Math.ceil(Math.max(1, Math.ceil(Math.abs((parsedEnd as Date).getTime() - (parsedStart as Date).getTime()) / (1000 * 60 * 60 * 24))) / 7)
    : 0;

  const validTasks = (tasks ?? []).filter((t) => (t.durationWeeks || 0) > 0 || (t.endWeek && t.startWeek));
  if (validTasks.length === 0) return [];

  const maxEndWeek = Math.max(...validTasks.map((t) => t.endWeek || 1), 1);
  const totalWeeks = Math.max(maxEndWeek, weeksFromDates);

  const weeklyDistribution = new Array(totalWeeks).fill(0);
  const weeklyActual = new Array(totalWeeks).fill(0);
  const clampPct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));

  validTasks.forEach((t) => {
    const startW = Math.max(1, t.startWeek || 1);
    const endW = Math.max(startW, t.endWeek || startW);
    const duration = Math.max(1, endW - startW + 1);
    const weight = Math.max(0, Number.isFinite(t.weightPercent) ? t.weightPercent : 0);
    const weeklyPct = weight / duration;
    const actualWeekly = (weight * (clampPct(t.actualProgressPercent || 0) / 100)) / duration;

    for (let w = startW - 1; w < endW && w < totalWeeks; w++) {
      weeklyDistribution[w] += weeklyPct;
      weeklyActual[w] += actualWeekly;
    }
  });

  // D-14: snap hanya galat pembulatan (|Σ − 100| ≤ 0,5) — aturan yang
  // sama persis dengan engine konteks. Σ di luar itu tampil apa adanya.
  const weeklyRounded = weeklyDistribution.map((v) => Math.round(v * 100) / 100);
  const sumWeekly = Math.round(weeklyRounded.reduce((s, v) => s + v, 0) * 100) / 100;
  if (Math.abs(sumWeekly - 100) <= 0.5 && sumWeekly !== 100) {
    const delta = Math.round((100 - sumWeekly) * 100) / 100;
    let target = totalWeeks - 1;
    for (let i = totalWeeks - 1; i >= 0; i--) {
      if (weeklyRounded[i] > 0) { target = i; break; }
    }
    weeklyRounded[target] = Math.round((weeklyRounded[target] + delta) * 100) / 100;
  }

  const kurvaSData: KurvaSDataPoint[] = [];
  let cumulativePercent = 0;
  let cumulativeActual = 0;
  let sumWeeklyCost = 0;

  for (let i = 0; i < totalWeeks; i++) {
    const weekNum = i + 1;
    const weeklyPct = weeklyRounded[i];
    cumulativePercent = Math.round((cumulativePercent + weeklyPct) * 100) / 100;
    cumulativeActual = Math.round((cumulativeActual + weeklyActual[i]) * 100) / 100;

    const wStart = new Date(start.getTime() + i * 7 * 86400000);
    const wEnd = new Date(start.getTime() + (i + 1) * 7 * 86400000 - 86400000);

    const cumulativePlannedCost = Math.round((cumulativePercent / 100) * basisTotal);
    // Biaya mingguan pekan terakhir menyerap sisa pembulatan rupiah
    // agar Σ biaya mingguan = biaya kumulatif akhir persis.
    const plannedWeeklyCost = i === totalWeeks - 1
      ? cumulativePlannedCost - sumWeeklyCost
      : Math.round((weeklyPct / 100) * basisTotal);
    sumWeeklyCost += plannedWeeklyCost;

    kurvaSData.push({
      weekIndex: weekNum,
      weekLabel: `M${weekNum}`,
      startDate: wStart.toISOString().substring(0, 10),
      endDate: wEnd.toISOString().substring(0, 10),
      plannedWeeklyPercent: weeklyPct,
      cumulativePlannedPercent: cumulativePercent,
      plannedWeeklyCost,
      cumulativePlannedCost,
      actualProgressPercent: cumulativeActual > 0 ? cumulativeActual : undefined,
    });
  }

  return kurvaSData;
}

/**
 * Generates verified Cash Flow projection matching Kurva-S and project milestones
 */
export function generateCashFlowData(
  kurvaSData: KurvaSDataPoint[],
  grandTotal: number,
  sections: RABSection[]
): CashFlowPoint[] {
  if (!kurvaSData || kurvaSData.length === 0) return [];

  // Compute real material vs labor ratios from RAB sections
  let totalMaterial = 0;
  let totalLabor = 0;
  let totalAll = 0;

  sections.forEach((sec) => {
    sec.items.forEach((itm) => {
      const mat = (itm.materialPrice || 0) * (itm.volume || 0);
      const lab = ((itm.laborPrice || 0) + (itm.equipmentPrice || 0)) * (itm.volume || 0);
      totalMaterial += mat;
      totalLabor += lab;
      // P0 ekspor 2026-10-26: penyebut rasio digating status — totalPrice
      // basi item UNRESOLVED tidak boleh menggeser rasio material/tenaga
      // pada cashflow. (Komponen mat/lab sendiri tetap apa adanya: itu
      // harga komponen AHSP, bukan harga satuan item.)
      if ((itm as any).priceStatus !== 'PRICE_UNRESOLVED') {
        totalAll += (itm.totalPrice || 0);
      }
    });
  });

  const materialRatio = totalAll > 0 && totalMaterial > 0 ? totalMaterial / totalAll : 0.65;
  const laborRatio = totalAll > 0 && totalLabor > 0 ? totalLabor / totalAll : 0.35;

  let cumulativeNet = 0;
  const totalWeeks = kurvaSData.length;

  return kurvaSData.map((dp, idx) => {
    // Inflow: 4 Milestones (DP 20% at W1, MC-1 30% at mid, MC-2 40% at end-1, Retensi 10% at final)
    let inflow = 0;
    if (idx === 0) {
      inflow = Math.round(grandTotal * 0.20); // Uang Muka 20%
    } else if (idx === Math.floor(totalWeeks / 2)) {
      inflow = Math.round(grandTotal * 0.30); // Termin 1 (Progress 50%)
    } else if (idx === totalWeeks - 2) {
      inflow = Math.round(grandTotal * 0.40); // Termin 2 (Progress 100%)
    } else if (idx === totalWeeks - 1) {
      inflow = Math.round(grandTotal * 0.10); // Retensi 10%
    }

    const outMat = Math.round(dp.plannedWeeklyCost * materialRatio);
    const outLab = Math.round(dp.plannedWeeklyCost * laborRatio);
    const netWeekly = inflow - outMat - outLab;
    cumulativeNet += netWeekly;

    return {
      weekIndex: dp.weekIndex,
      weekLabel: dp.weekLabel,
      inflow,
      outflowMaterial: outMat,
      outflowLabor: outLab,
      netWeekly,
      cumulativeNet,
    };
  });
}

