import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  FolderKanban,
  LineChart,
  Calendar,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Users,
  Plus,
  TrendingUp,
  Download,
  Filter,
  BarChart2,
  ArrowUpRight,
  ShieldCheck,
  Layers,
  X,
  RefreshCw,
  Edit2,
  Trash2,
  Check,
} from 'lucide-react';
import { useProject } from '../../context/ProjectContext';
import { computeScheduleProgress } from '../../lib/scheduleHonesty';
import { loadProgressHistory, computeRealisasiSeries } from '../../lib/progressHistory';
import { UnifiedProjectEngine } from '../../engine/unifiedProjectEngine';
import { formatCurrencyIDR } from '../../calculations/decimalEngine';
import { canonicalDirectCost } from '../../engine/projectCostConfig';
import { planCategorySync, needsCategorySync } from '../../lib/scheduleSync';
import { ScheduleTask } from '../../types';
import { scurveSmoothPath } from '../../lib/scurvePath';
import { useNarrowMobile } from '../mobile/useNarrowMobile';
import { MobileManajemenProyek } from '../mobile/MobileManajemenProyek';
import { TutorialHelpButton } from '../onboarding/tutorials/TutorialHelpButton';

interface ManajemenProyekViewProps {
  projects?: any[];
  onNavigateToTab?: (tab: string) => void;
  /**
   * Bagian awal yang dibuka/disorot saat view dimuat — membedakan pintu
   * masuk menu "Jadwal" (bagian Time Schedule) dan "Kurva S" (bagian
   * Kurva S) yang sama-sama me-render view gabungan ini (F6).
   */
  initialSection?: 'jadwal' | 'kurva-s';
}

export const ManajemenProyekView: React.FC<ManajemenProyekViewProps> = ({ projects: propProjects, onNavigateToTab, initialSection }) => {
  const jadwalSectionRef = useRef<HTMLDivElement>(null);
  const kurvaSSectionRef = useRef<HTMLDivElement>(null);

  // Gulir ke bagian yang diminta menu asal (Jadwal → Time Schedule,
  // Kurva S → grafik Kurva S) agar label menu sesuai isi yang terlihat.
  useEffect(() => {
    if (!initialSection) return;
    const target = initialSection === 'jadwal' ? jadwalSectionRef.current : kurvaSSectionRef.current;
    if (!target) return;
    const t = window.setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [initialSection]);
  const {
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    projects,
    projectRabItems,
    projectScheduleTasks,
    projectKurvaSData,
    addScheduleTask,
    updateScheduleTask,
    deleteScheduleTask,
    updateProject,
  } = useProject();

  // Gelombang Native 2: deteksi viewport sempit (mekanisme yang sama
  // dengan lapisan MobileV3) untuk presentasi Jadwal & Kurva S native.
  const isNarrowMobile = useNarrowMobile();

  // Modal for adding task
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [taskName, setTaskName] = useState('');
  const [taskCategory, setTaskCategory] = useState('Pekerjaan Struktur');
  const [taskStartWeek, setTaskStartWeek] = useState(1);
  const [taskEndWeek, setTaskEndWeek] = useState(4);
  const [taskWeightInput, setTaskWeightInput] = useState<number>(10);

  // Edit Task Progress Modal
  const [editingTask, setEditingTask] = useState<ScheduleTask | null>(null);
  const [editProgress, setEditProgress] = useState<number>(0);
  const [editStatus, setEditStatus] = useState<ScheduleTask['status']>('ON_TRACK');
  // W3: nama/bobot/rentang pekan tahapan kini dapat diubah (dulu hanya
  // progres & status — kesalahan bobot/pekan hanya bisa diperbaiki
  // dengan menghapus dan membuat ulang tahapan).
  const [editName, setEditName] = useState('');
  const [editWeight, setEditWeight] = useState<number>(0);
  const [editStartWeek, setEditStartWeek] = useState<number>(1);
  const [editEndWeek, setEditEndWeek] = useState<number>(1);
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const openEditTask = (task: ScheduleTask) => {
    setEditingTask(task);
    setEditProgress(task.actualProgressPercent);
    setEditStatus(task.status);
    setEditName(task.name);
    setEditWeight(task.weightPercent);
    setEditStartWeek(task.startWeek || 1);
    setEditEndWeek(task.endWeek || task.startWeek || 1);
    setEditFormError(null);
  };

  // Calculate live project metrics from active project data — basis
  // biaya langsung kanonis yang sama dengan engine/Rekap (S-01:
  // canonicalDirectCost; item PRICE_UNRESOLVED & amount non-finite
  // tidak ikut total).
  const totalDirectCost = useMemo(() => {
    return canonicalDirectCost(projectRabItems as any);
  }, [projectRabItems]);

  // Tugas hasil derivasi engine (bobot diturunkan ulang dari RAB) —
  // basis bersama progres total, seri realisasi, peringatan Σ bobot, dan
  // tabel tahapan (D-12: tabel menampilkan bobot turunan yang sama
  // dengan kurva, bukan bobot tersimpan yang bisa basi). Kurva dihitung
  // ulang di sini dengan tanggal proyek agar pekan berlabuh pada
  // rentang tanggal proyek (D-15), sama seperti engine ekspor.
  const derivedSchedule = useMemo(
    () => UnifiedProjectEngine.recalculateScheduleAndKurvaS(
      projectRabItems,
      projectScheduleTasks,
      12,
      currentProject?.startDate,
      currentProject?.targetDate
    ),
    [projectRabItems, projectScheduleTasks, currentProject?.startDate, currentProject?.targetDate]
  );
  const derivedTasks = derivedSchedule.tasks;
  const localKurvaSData = derivedSchedule.kurvaS.length > 0 ? derivedSchedule.kurvaS : projectKurvaSData;

  // Progres aktual total DINORMALISASI terhadap total bobot tugas
  // (Σ bobot×progres / Σ bobot) — bukan asumsi Σ bobot = 100.
  const currentActualProgress = useMemo(() => {
    // Bobot hasil derivasi engine agar progres total memakai bobot yang
    // sama dengan kurva rencana (bobot tersimpan bisa basi sesudah RAB
    // berubah). Fallback field proyek hanya bila belum ada tugas.
    const normalized = computeScheduleProgress(derivedTasks);
    if (normalized != null) return normalized;
    return projectScheduleTasks.length === 0 ? currentProject?.progress || 0 : 0;
  }, [derivedTasks, projectScheduleTasks.length, currentProject?.progress]);

  // Target rencana = kumulatif rencana AKHIR dari data Kurva S nyata
  // (dulu hardcode 100% begitu ada satu tugas).
  const currentPlannedProgress = useMemo(() => {
    if (localKurvaSData.length === 0) return null;
    return localKurvaSData[localKurvaSData.length - 1].cumulativePlannedPercent;
  }, [localKurvaSData]);

  // Seri realisasi: HANYA dari riwayat laporan mingguan tersimpan
  // (lib/progressHistory) — basis yang sama persis dengan Tab Kurva S
  // Laporan. Sebelumnya seri ini memakai actualProgressPercent engine
  // yang menyebar progres TERKINI ke seluruh rentang tugas, sehingga
  // garis realisasi Manajemen berbeda dari Laporan untuk data yang sama.
  // Bobot memakai tugas hasil derivasi engine (sama dengan basis rencana).
  const totalTaskWeight = useMemo(
    () => derivedTasks.reduce((s, t) => s + (t.weightPercent || 0), 0),
    [derivedTasks]
  );
  const actualSeries = useMemo(() => {
    if (!currentProjectId || localKurvaSData.length === 0) return [];
    const history = loadProgressHistory(currentProjectId);
    const series = computeRealisasiSeries(derivedTasks, localKurvaSData, history);
    if (!series) return [];
    return localKurvaSData
      .filter((d) => series.has(d.weekIndex))
      .map((d) => ({ ...d, actualProgressPercent: series.get(d.weekIndex)!.actCum }));
  }, [currentProjectId, derivedTasks, localKurvaSData]);

  // Deviasi pada pekan beraktual terakhir: aktual − rencana kumulatif pekan
  // yang sama. null bila belum ada data realisasi (dulu dibandingkan ke pekan
  // pertama dan tidak pernah dirender).
  const deviasi = useMemo(() => {
    if (actualSeries.length === 0) return null;
    const last = actualSeries[actualSeries.length - 1];
    return Number(((last.actualProgressPercent || 0) - last.cumulativePlannedPercent).toFixed(1));
  }, [actualSeries]);

  // --- S-Curve chart enhancements: hover tooltip state ---
  const [scurveHoverIdx, setScurveHoverIdx] = useState<number | null>(null);

  // Jalur halus Kurva S memakai scurveSmoothPath bersama (src/lib/scurvePath.ts).

  // Auto-sync tasks from RAB Categories — S-01/S-04: rencana sinkron
  // murni dari lib/scheduleSync (kunci kategori kanonis sectionName ||
  // category, sama dengan engine kurva; basis canonicalDirectCost).
  // Tugas legacy berkunci category lama termigrasi ke kunci kanonis
  // (progres/status/rentang pekan dipertahankan), duplikat sekategori
  // dan pola-sync yatim dibersihkan, klik berulang idempoten.
  const [syncError, setSyncError] = useState<string | null>(null);
  const handleAutoSyncFromRab = () => {
    if (projectRabItems.length === 0) return;
    const plan = planCategorySync(projectRabItems as any, projectScheduleTasks);
    // Validator konteks (validateScheduleTask) melempar untuk tugas
    // invalid — kegagalan satu operasi tidak boleh menghentikan
    // kategori lain. Setiap operasi dicoba sendiri; kegagalan
    // dikumpulkan dan ditampilkan jujur, bukan crash diam-diam.
    const failures: string[] = [];
    const attempt = (label: string, fn: () => void) => {
      try {
        fn();
      } catch (err) {
        failures.push(`${label}: ${err instanceof Error ? err.message : 'kesalahan tidak dikenal'}`);
      }
    };
    plan.remove.forEach((id) => attempt('Hapus duplikat/yatim', () => deleteScheduleTask(id)));
    plan.update.forEach(({ id, patch }) => attempt(`Perbarui ${patch.category ?? 'tahapan'}`, () => updateScheduleTask(id, patch)));
    plan.add.forEach((task) => attempt(`Buat ${task.category}`, () => addScheduleTask(task)));
    setSyncError(
      failures.length > 0
        ? `Sinkronisasi selesai sebagian — ${failures.length} operasi gagal (${failures.join('; ')}). Kategori lain tetap tersinkron.`
        : null
    );
  };

  // Tombol sinkron tampil bila masih ada pekerjaan sinkronisasi:
  // belum ada tugas, ada kategori kanonis RAB tanpa tugas, ada
  // duplikat/yatim pola-sync, atau tugas legacy menunggu migrasi
  // kunci (sebelumnya tombol hilang begitu ada satu tugas apa pun,
  // sehingga kategori baru RAB tidak pernah bisa disinkronkan).
  const showSyncFromRab = useMemo(
    () => needsCategorySync(projectRabItems as any, projectScheduleTasks),
    [projectRabItems, projectScheduleTasks]
  );

  const [taskFormError, setTaskFormError] = useState<string | null>(null);

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskName.trim()) return;

    // Validasi eksplisit (atribut min/max input tidak cukup: nilai
    // negatif/0/nol-pekan dulu lolos lewat `|| fallback`).
    const weight = Number(taskWeightInput);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
      setTaskFormError('Bobot pekerjaan harus lebih dari 0% dan maksimal 100%.');
      return;
    }
    const startW = Math.floor(Number(taskStartWeek));
    if (!Number.isFinite(startW) || startW < 1) {
      setTaskFormError('Pekan mulai harus 1 atau lebih.');
      return;
    }
    const endRaw = Math.floor(Number(taskEndWeek));
    if (!Number.isFinite(endRaw) || endRaw < startW) {
      setTaskFormError('Pekan selesai tidak boleh sebelum pekan mulai.');
      return;
    }
    const endW = endRaw;
    setTaskFormError(null);

    addScheduleTask({
      name: taskName,
      category: taskCategory,
      weightPercent: weight,
      startDate: `Minggu ${startW}`,
      endDate: `Minggu ${endW}`,
      startWeek: startW,
      endWeek: endW,
      durationWeeks: endW - startW + 1,
      actualProgressPercent: 0,
      status: 'PENDING',
    });

    setIsAddModalOpen(false);
    setTaskName('');
  };

  const handleSaveProgress = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;

    const weight = Number(editWeight);
    const startW = Math.floor(Number(editStartWeek));
    const endW = Math.floor(Number(editEndWeek));
    if (!editName.trim()) {
      setEditFormError('Nama tahapan tidak boleh kosong.');
      return;
    }
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
      setEditFormError('Bobot pekerjaan harus lebih dari 0% dan maksimal 100%.');
      return;
    }
    if (!Number.isFinite(startW) || startW < 1 || !Number.isFinite(endW) || endW < startW) {
      setEditFormError('Rentang pekan tidak valid: selesai tidak boleh sebelum mulai.');
      return;
    }
    setEditFormError(null);

    const progress = Math.min(100, Math.max(0, Number(editProgress) || 0));
    updateScheduleTask(editingTask.id, {
      name: editName.trim(),
      weightPercent: weight,
      startWeek: startW,
      endWeek: endW,
      startDate: `Minggu ${startW}`,
      endDate: `Minggu ${endW}`,
      durationWeeks: endW - startW + 1,
      actualProgressPercent: progress,
      // Status mengikuti progres bila bertentangan (100% tidak boleh
      // PENDING; 0% tidak boleh COMPLETED).
      status: progress >= 100 ? 'COMPLETED' : progress <= 0 && editStatus === 'COMPLETED' ? 'PENDING' : editStatus,
    });

    // W3 sinkronisasi: tulis progres total hasil tahapan ke field
    // proyek agar kartu proyek/dashboard (yang membaca project.progress)
    // tidak tertinggal dari progres Manajemen/Laporan.
    if (currentProjectId) {
      const nextTasks = derivedTasks.map((t) =>
        t.id === editingTask.id ? { ...t, actualProgressPercent: progress, weightPercent: weight } : t
      );
      const totalProgress = computeScheduleProgress(nextTasks);
      if (totalProgress != null) {
        updateProject(currentProjectId, { progress: totalProgress });
      }
    }

    setEditingTask(null);
  };

  if (!currentProject) {
    return (
      <div style={{ background: 'var(--ez-color-surface)', borderRadius: 'var(--ez-radius-card)', padding: '48px 24px', textAlign: 'center', border: '1px solid #EEF1F6', boxShadow: '0 4px 20px rgba(0,0,0,0.045)', fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
        <FolderKanban size={36} color="#64748B" style={{ margin: '0 auto 12px' }} />
        <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--ez-color-text-primary)', margin: '0 0 6px' }}>Belum Ada Proyek Aktif</h3>
        <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', margin: 0 }}>Silakan buat atau pilih proyek di menu utama untuk melihat jadwal dan Kurva S.</p>
      </div>
    );
  }

  // Modal tambah/edit diekstrak sebagai konstanta agar presentasi
  // desktop & mobile me-render modal yang PERSIS sama (state & handler
  // di atas tidak berubah).
  const addTaskModal = <>{isAddModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--ez-color-surface)', borderRadius: '20px', padding: '24px', width: '100%', maxWidth: '440px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: 'var(--ez-color-text-primary)' }}>Tambah Tahapan Proyek</h3>
              <button onClick={() => setIsAddModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ez-color-text-muted)' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Nama Tahapan</label>
                <input
                  type="text"
                  placeholder="e.g. Pekerjaan Pondasi Tapak"
                  value={taskName}
                  onChange={(e) => setTaskName(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  required
                />
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Kategori Pekerjaan</label>
                <select
                  value={taskCategory}
                  onChange={(e) => setTaskCategory(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                >
                  <option value="Pekerjaan Persiapan">Pekerjaan Persiapan</option>
                  <option value="Pekerjaan Tanah & Pondasi">Pekerjaan Tanah & Pondasi</option>
                  <option value="Pekerjaan Struktur">Pekerjaan Struktur</option>
                  <option value="Pekerjaan Arsitektur">Pekerjaan Arsitektur</option>
                  <option value="Pekerjaan MEP">Pekerjaan MEP</option>
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Mulai Pekan Ke-</label>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={taskStartWeek}
                    onChange={(e) => setTaskStartWeek(Number(e.target.value))}
                    style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Selesai Pekan Ke-</label>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={taskEndWeek}
                    onChange={(e) => setTaskEndWeek(Number(e.target.value))}
                    style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Bobot Pekerjaan (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="100"
                  value={taskWeightInput}
                  onChange={(e) => setTaskWeightInput(Number(e.target.value))}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                />
              </div>

              {taskFormError && <p role="alert" style={{ margin: 0, fontSize: '12px', fontWeight: 600, color: '#B91C1C' }}>{taskFormError}</p>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  style={{ height: '36px', padding: '0 14px', borderRadius: '10px', background: 'var(--ez-color-surface-tertiary)', color: 'var(--ez-color-text-slate)', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  style={{ height: '36px', padding: '0 16px', borderRadius: '10px', background: 'var(--ez-color-primary)', color: '#FFFFFF', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}
                >
                  Simpan Tahapan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}</>;
  const editProgressModal = <>{editingTask && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--ez-color-surface)', borderRadius: '20px', padding: '24px', width: '100%', maxWidth: '380px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--ez-color-text-primary)' }}>Update Progres: {editingTask.name}</h3>
              <button onClick={() => setEditingTask(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ez-color-text-muted)' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveProgress} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Nama Tahapan</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  required
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Bobot (%)</label>
                  <input type="number" step="0.1" min="0.1" max="100" value={editWeight} onChange={(e) => setEditWeight(Number(e.target.value))} style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                </div>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Mulai Pekan</label>
                  <input type="number" min="1" value={editStartWeek} onChange={(e) => setEditStartWeek(Number(e.target.value))} style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                </div>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Selesai Pekan</label>
                  <input type="number" min="1" value={editEndWeek} onChange={(e) => setEditEndWeek(Number(e.target.value))} style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                </div>
              </div>
              {editingTask.rabItemId || projectRabItems.some((i) => (i.sectionName || i.category) === editingTask.category) ? (
                <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>Bobot tahapan ini diturunkan otomatis dari nilai RAB — perubahan bobot manual akan ditimpa derivasi RAB.</p>
              ) : null}
              {editFormError && <p role="alert" style={{ margin: 0, fontSize: '12px', fontWeight: 600, color: '#B91C1C' }}>{editFormError}</p>}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Progres Realisasi Lapangan (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={editProgress}
                  onChange={(e) => setEditProgress(Number(e.target.value))}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  required
                />
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>Status Pelaksanaan</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as any)}
                  style={{ width: '100%', height: '38px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                >
                  <option value="PENDING">PENDING</option>
                  <option value="ON_TRACK">ON_TRACK</option>
                  <option value="DELAYED">DELAYED</option>
                  <option value="COMPLETED">COMPLETED</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  style={{ height: '36px', padding: '0 14px', borderRadius: '10px', background: 'var(--ez-color-surface-tertiary)', color: 'var(--ez-color-text-slate)', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  style={{ height: '36px', padding: '0 16px', borderRadius: '10px', background: '#16A34A', color: '#FFFFFF', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}
                >
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}</>;

  if (isNarrowMobile) {
    return (
      <>
        <MobileManajemenProyek
          projectName={currentProject.name}
          clientLabel={currentProject.client || currentProject.clientName || '-'}
          locationLabel={currentProject.location || '-'}
          totalRab={currentProject.totalRab || 0}
          rabItemCount={projectRabItems.length}
          tasks={derivedTasks}
          kurvaSData={localKurvaSData}
          actualSeries={actualSeries}
          deviasi={deviasi}
          currentPlannedProgress={currentPlannedProgress}
          currentActualProgress={currentActualProgress}
          initialSection={initialSection}
          onAddTask={() => setIsAddModalOpen(true)}
          onSyncFromRab={handleAutoSyncFromRab}
          showSyncFromRab={showSyncFromRab}
          onEditTask={openEditTask}
          onDeleteTask={deleteScheduleTask}
        />
        {addTaskModal}
        {editProgressModal}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
      {/* Header Card */}
      <div
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: 'var(--ez-radius-card)',
          border: '1px solid #EEF1F6',
          padding: '20px 24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '44px',
              height: '44px',
              borderRadius: 'var(--ez-radius-control)',
              background: 'var(--ez-hue-blue-bg)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ez-color-primary)',
            }}
          >
            <FolderKanban size={24} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h1 data-tutorial="manajemen-main" style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                {currentProject.name}
              </h1>
              <TutorialHelpButton tutorialId="manajemen-proyek" label="Buka tutorial manajemen proyek" />
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: 'var(--ez-pastel-mint)',
                  color: 'var(--ez-hue-green-text)',
                  padding: '2px 8px',
                  borderRadius: 'var(--ez-radius-pill)',
                }}
              >
                {projectScheduleTasks.length === 0 ? 'Fase Persiapan' : 'Fase Konstruksi'}
              </span>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '4px 0 0' }}>
              Klien: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{currentProject.client || currentProject.clientName || '-'}</strong> · Lokasi:{' '}
              <strong style={{ color: 'var(--ez-color-text-primary)' }}>{currentProject.location || '-'}</strong> · Total RAB:{' '}
              <strong style={{ color: 'var(--ez-color-primary)' }}>{formatCurrencyIDR(currentProject.totalRab || 0)}</strong>
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {showSyncFromRab && (
            <button
              onClick={handleAutoSyncFromRab}
              style={{
                height: '38px',
                padding: '0 14px',
                borderRadius: '10px',
                background: 'var(--ez-color-surface-tertiary)',
                color: 'var(--ez-color-text-strong)',
                fontSize: '12.5px',
                fontWeight: 600,
                border: '1px solid var(--ez-hue-slate-border)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <RefreshCw size={14} color="var(--ez-hue-blue-text)" />
              <span>Sinkronkan dari RAB ({projectRabItems.length} item)</span>
            </button>
          )}

          <button
            onClick={() => setIsAddModalOpen(true)}
            style={{
              height: '38px',
              padding: '0 16px',
              borderRadius: '10px',
              background: 'var(--ez-color-primary)',
              color: '#FFFFFF',
              fontSize: '12.5px',
              fontWeight: 600,
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 2px 6px rgba(37,99,235,0.2)',
            }}
          >
            <Plus size={15} />
            <span>Tambah Tahapan</span>
          </button>
        </div>
      </div>

      {syncError && (
        <p role="alert" style={{ margin: 0, fontSize: '12px', fontWeight: 600, color: '#B91C1C' }}>{syncError}</p>
      )}

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
        <div className="ez-stat" style={{ background: 'var(--ez-stat-sky)', borderRadius: 'var(--ez-radius-card)', padding: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.045)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)', textTransform: 'uppercase' }}>
              Target Rencana
            </span>
            <Clock size={15} color="#FFFFFF" />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#FFFFFF', marginTop: '6px' }}>
            {currentPlannedProgress != null ? `${Math.round(currentPlannedProgress)}%` : '—'}
          </div>
          <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)', marginTop: '4px' }}>
            {projectScheduleTasks.length === 0
              ? 'Belum ada jadwal tahapan'
              : `Kumulatif rencana akhir · ${localKurvaSData.length} pekan · ${projectScheduleTasks.length} tahapan`}
          </div>
        </div>

        <div className="ez-stat" style={{ background: 'var(--ez-stat-indigo)', borderRadius: 'var(--ez-radius-card)', padding: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.045)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)', textTransform: 'uppercase' }}>
              Realisasi Lapangan
            </span>
            <CheckCircle2 size={15} color="#FFFFFF" />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#FFFFFF', marginTop: '6px' }}>
            {currentActualProgress}%
          </div>
          <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)', marginTop: '4px' }}>
            Progres kumulatif bobot kerja aktual
          </div>
        </div>

        <div className="ez-stat" style={{ background: 'var(--ez-stat-mint)', borderRadius: 'var(--ez-radius-card)', padding: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.045)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)', textTransform: 'uppercase' }}>
              Total Nilai Proyek
            </span>
            <TrendingUp size={15} color="#FFFFFF" />
          </div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF', marginTop: '6px' }}>
            {formatCurrencyIDR(currentProject.totalRab || 0)}
          </div>
          <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)', marginTop: '4px' }}>
            {projectRabItems.length} item pekerjaan RAB terhubung
          </div>
        </div>

        <div className="ez-stat" style={{ background: 'var(--ez-stat-cyan)', borderRadius: 'var(--ez-radius-card)', padding: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.045)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)', textTransform: 'uppercase' }}>
              Status Pelaksanaan
            </span>
            <ShieldCheck size={15} color="#FFFFFF" />
          </div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF', marginTop: '6px' }}>
            {currentActualProgress >= 100 ? 'Selesai' : (currentActualProgress > 0 ? 'Berjalan' : 'Persiapan')}
          </div>
          <div style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)', marginTop: '4px' }}>
            {projectScheduleTasks.filter((t) => t.status === 'COMPLETED').length} dari {projectScheduleTasks.length} tahapan rampung
          </div>
        </div>
      </div>

      {/* S-Curve (Kurva S) Visual Canvas */}
      <div
        ref={kurvaSSectionRef}
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: 'var(--ez-radius-card)',
          border: initialSection === 'kurva-s' ? '2px solid var(--ez-color-primary)' : '1px solid #EEF1F6',
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          scrollMarginTop: '84px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <LineChart size={18} color="var(--ez-hue-blue-text)" />
              <h2 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                Kurva S (S-Curve): Rencana vs Realisasi
              </h2>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '4px 0 0' }}>
              Grafik kumulatif bobot (%) pekerjaan selama {localKurvaSData.length > 0 ? localKurvaSData.length : '—'} pekan masa pelaksanaan
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', fontSize: '12px', fontWeight: 600 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div style={{ width: '12px', height: '3px', background: 'var(--ez-color-primary)', borderRadius: '2px' }} />
              <span style={{ color: 'var(--ez-color-text-primary)' }}>Rencana (Plan)</span>
            </div>
            {actualSeries.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '12px', height: '3px', background: '#16A34A', borderRadius: '2px' }} />
                <span style={{ color: 'var(--ez-color-text-primary)' }}>Realisasi (Actual)</span>
              </div>
            )}
            {deviasi != null && (
              <span style={{ color: deviasi < 0 ? 'var(--ez-hue-red-text, #DC2626)' : 'var(--ez-hue-green-text)' }}>
                Deviasi pekan beraktual terakhir: {deviasi > 0 ? '+' : ''}{deviasi}%
              </span>
            )}
          </div>
        </div>

        {projectScheduleTasks.length > 0 && Math.abs(totalTaskWeight - 100) > 0.5 && (
          <div role="alert" style={{
            padding: '12px 16px', borderRadius: '12px', background: 'var(--ez-hue-amber-bg-deep)',
            border: '1px solid var(--ez-hue-amber-border)', marginBottom: '16px',
            fontSize: '12.5px', color: 'var(--ez-hue-amber-text-dark)', lineHeight: 1.5,
          }}>
            <strong>Total bobot tahapan {totalTaskWeight.toLocaleString('id-ID', { maximumFractionDigits: 2 })}% (belum 100%)</strong> —
            kurva rencana berakhir di angka tersebut, bukan 100%. Sesuaikan bobot tahapan manual atau gunakan
            Sinkronisasi dari RAB agar total bobot menjadi 100%.
          </div>
        )}
        {projectScheduleTasks.length > 0 && actualSeries.length === 0 && (
          <div style={{
            padding: '12px 16px', borderRadius: '12px', background: 'var(--ez-hue-amber-bg-deep)',
            border: '1px solid var(--ez-hue-amber-border)', marginBottom: '16px',
            fontSize: '12.5px', color: 'var(--ez-hue-amber-text-dark)', lineHeight: 1.5,
          }}>
            <strong>Belum ada data realisasi mingguan</strong> — garis realisasi tidak digambar. Catat laporan
            progres mingguan dari menu Laporan (tombol Catat Progres pada Tab Kurva S); seri realisasi dihitung
            dari snapshot mingguan tersimpan, bukan disebar dari satu angka snapshot.
          </div>
        )}

        {projectScheduleTasks.length === 0 && (
          <div style={{
            padding: '24px', borderRadius: '12px', background: 'var(--ez-hue-blue-bg)',
            border: '1px solid var(--ez-hue-blue-border)', marginBottom: '16px',
            display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap',
          }}>
            <div style={{ fontSize: '13px', color: 'var(--ez-color-text-primary)', flex: '1 1 260px', lineHeight: 1.55 }}>
              <strong>Belum ada jadwal tahapan.</strong> Buat tahapan pertama untuk menyusun jadwal proyek,
              atau tambah item RAB terlebih dahulu agar Kurva S dapat dihitung otomatis.
            </div>
            <button
              onClick={() => setIsAddModalOpen(true)}
              style={{
                height: '38px',
                padding: '0 16px',
                borderRadius: '10px',
                background: 'var(--ez-color-primary)',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 6px rgba(37,99,235,0.2)',
              }}
            >
              <Plus size={15} />
              <span>Tambah Tahapan</span>
            </button>
          </div>
        )}

        {/* Dynamic SVG Curve Display — animated, smooth, gradient */}
        <style>{`
          @keyframes scurve-draw { to { stroke-dashoffset: 0; } }
          @keyframes scurve-pop {
            0% { transform: scale(0); opacity: 0; }
            70% { transform: scale(1.3); opacity: 1; }
            100% { transform: scale(1); opacity: 1; }
          }
          @keyframes scurve-ping {
            0% { transform: scale(0.6); opacity: 0.7; }
            80%, 100% { transform: scale(2.2); opacity: 0; }
          }
          .scurve-line { stroke-dasharray: 2600; stroke-dashoffset: 2600; animation: scurve-draw 1.6s ease-out 0.15s forwards; }
          .scurve-area { opacity: 0; animation: scurve-pop 0.9s ease-out 0.9s forwards; }
          .scurve-dot { transform-box: fill-box; transform-origin: center; opacity: 0; animation: scurve-pop 0.45s cubic-bezier(0.34,1.56,0.64,1) forwards; }
          .scurve-ping { transform-box: fill-box; transform-origin: center; animation: scurve-ping 1.8s cubic-bezier(0,0,0.2,1) infinite; }
          @media (prefers-reduced-motion: reduce) {
            .scurve-line, .scurve-area, .scurve-dot, .scurve-ping { animation: none !important; opacity: 1 !important; stroke-dashoffset: 0 !important; transform: none !important; }
          }
        `}</style>
        <div style={{ position: 'relative', width: '100%', height: '240px', background: 'var(--ez-color-surface)', borderRadius: '16px', padding: '16px', border: '1px solid #EEF1F6' }}>
          <svg viewBox="0 0 1000 200" style={{ width: '100%', height: '100%', overflow: 'visible' }}>
            <defs>
              <linearGradient id="scurvePlanGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#2563EB" stopOpacity="0.0" />
              </linearGradient>
              <filter id="scurveGlow" x="-60%" y="-60%" width="220%" height="220%">
                <feDropShadow dx="0" dy="0" stdDeviation="5" floodColor="#16A34A" floodOpacity="0.55" />
              </filter>
            </defs>
            {/* Grid lines */}
            {[0, 25, 50, 75, 100].map((pct, i) => {
              const y = 180 - (pct / 100) * 160;
              return (
                <g key={i}>
                  <line x1="40" y1={y} x2="980" y2={y} stroke="var(--ez-color-border-line)" strokeDasharray="4 4" strokeWidth="1" />
                  <text x="30" y={y + 4} textAnchor="end" fontSize="10" fill="#94A3B8">
                    {pct}%
                  </text>
                </g>
              );
            })}

            {/* X Axis Weeks */}
            {localKurvaSData.map((d, idx) => {
              const x = 50 + (idx / Math.max(1, localKurvaSData.length - 1)) * 920;
              return (
                <text key={idx} x={x} y="195" textAnchor="middle" fontSize="10" fill="#64748B" fontWeight="600">
                  W{d.weekIndex}
                </text>
              );
            })}

            {projectScheduleTasks.length === 0 ? (
              <line x1="50" y1="180" x2="970" y2="180" stroke="var(--ez-hue-slate-border)" strokeWidth="2" strokeDasharray="6 6" />
            ) : (
              (() => {
                const n = localKurvaSData.length;
                const pts = localKurvaSData.map((d, idx) => ({
                  x: 50 + (idx / Math.max(1, n - 1)) * 920,
                  y: 180 - (d.cumulativePlannedPercent / 100) * 160,
                  pct: d.cumulativePlannedPercent,
                  weekIndex: d.weekIndex,
                }));
                const lineD = scurveSmoothPath(pts);
                const areaD = pts.length > 0
                  ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} 180 L ${pts[0].x.toFixed(1)} 180 Z`
                  : '';
                const hovered = scurveHoverIdx !== null ? pts[scurveHoverIdx] : null;
                return (
                  <>
                    {/* Gradient area under plan curve */}
                    {areaD && <path d={areaD} fill="url(#scurvePlanGrad)" className="scurve-area" />}

                    {/* Smooth animated plan line */}
                    <path
                      d={lineD}
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth="3"
                      strokeLinecap="round"
                      className="scurve-line"
                    />

                    {/* Plan points — staggered pop-in + hover tooltip */}
                    {pts.map((p, idx) => (
                      <g key={idx}>
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={scurveHoverIdx === idx ? 6 : 3.5}
                          fill="#2563EB"
                          stroke="#FFFFFF"
                          strokeWidth="2"
                          className="scurve-dot"
                          style={{ animationDelay: `${0.5 + idx * 0.07}s`, cursor: 'pointer' }}
                          onMouseEnter={() => setScurveHoverIdx(idx)}
                          onMouseLeave={() => setScurveHoverIdx(null)}
                        />
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r="12"
                          fill="transparent"
                          style={{ cursor: 'pointer' }}
                          onMouseEnter={() => setScurveHoverIdx(idx)}
                          onMouseLeave={() => setScurveHoverIdx(null)}
                        />
                      </g>
                    ))}

                    {/* Hover tooltip */}
                    {hovered && (
                      <g transform={`translate(${Math.min(Math.max(hovered.x - 62, 46), 830)}, ${Math.max(hovered.y - 62, 8)})`}>
                        <rect width="124" height="44" rx="8" fill="#0F172A" opacity="0.94" />
                        <text x="10" y="18" fill="#94A3B8" fontSize="10" fontWeight="700">W{hovered.weekIndex} · Rencana</text>
                        <circle cx="14" cy="32" r="3.5" fill="#3B82F6" />
                        <text x="22" y="35" fill="#FFFFFF" fontSize="10.5" fontWeight="700">
                          {hovered.pct.toFixed(1)}%
                        </text>
                      </g>
                    )}

                    {/* Actual series — HANYA dari titik aktual Kurva S nyata.
                        Titik tunggal di pekan 1 (snapshot ditempel ke sumbu)
                        DIHAPUS: itu fabrikasi seri waktu. */}
                    {actualSeries.length > 0 && (
                      <>
                        <path
                          d={scurveSmoothPath(
                            actualSeries.map((d) => {
                              const idx = localKurvaSData.indexOf(d);
                              return {
                                x: 50 + (idx / Math.max(1, n - 1)) * 920,
                                y: 180 - ((d.actualProgressPercent || 0) / 100) * 160,
                              };
                            })
                          )}
                          fill="none"
                          stroke="#16A34A"
                          strokeWidth="3"
                          strokeLinecap="round"
                        />
                        {actualSeries.map((d, i) => {
                          const idx = localKurvaSData.indexOf(d);
                          return (
                            <circle
                              key={i}
                              cx={50 + (idx / Math.max(1, n - 1)) * 920}
                              cy={180 - ((d.actualProgressPercent || 0) / 100) * 160}
                              r="4.5"
                              fill="#16A34A"
                              stroke="#FFFFFF"
                              strokeWidth="2"
                            />
                          );
                        })}
                      </>
                    )}
                  </>
                );
              })()
            )}
          </svg>
        </div>
      </div>

      {/* Milestone & Task Table */}
      <div
        ref={jadwalSectionRef}
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: 'var(--ez-radius-card)',
          border: initialSection === 'jadwal' ? '2px solid var(--ez-color-primary)' : '1px solid #EEF1F6',
          padding: '20px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
          scrollMarginTop: '84px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--ez-color-text-primary)', margin: 0 }}>
              Jadwal Tahapan Pelaksanaan (Time Schedule)
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '2px 0 0' }}>
              Bobot (%) dan progres aktual tiap tahapan pekerjaan
            </p>
          </div>
        </div>

        {projectScheduleTasks.length === 0 ? (
          <div
            style={{
              padding: '48px 20px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
            }}
          >
            <div style={{ width: '48px', height: '48px', borderRadius: 'var(--ez-radius-control)', background: 'var(--ez-hue-blue-bg)', color: 'var(--ez-color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Calendar size={24} />
            </div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
              Belum Ada Jadwal Tahapan
            </div>
            <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', maxWidth: '380px', margin: 0, lineHeight: 1.5 }}>
              Tambahkan tahapan pelaksanaan atau sinkronkan langsung dari RAB untuk mengaktifkan pemantauan Kurva S dan timeline progres proyek.
            </p>
            <div style={{ display: 'flex', gap: '10px' }}>
              {projectRabItems.length > 0 && (
                <button
                  onClick={handleAutoSyncFromRab}
                  style={{
                    height: '36px',
                    padding: '0 16px',
                    borderRadius: '10px',
                    background: 'var(--ez-color-surface-tertiary)',
                    color: 'var(--ez-color-text-strong)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    border: '1px solid var(--ez-hue-slate-border)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <RefreshCw size={14} color="var(--ez-hue-blue-text)" />
                  <span>Sinkronkan dari RAB</span>
                </button>
              )}
              <button
                onClick={() => setIsAddModalOpen(true)}
                style={{
                  height: '36px',
                  padding: '0 16px',
                  borderRadius: '10px',
                  background: 'var(--ez-color-primary)',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Plus size={15} />
                <span>Tambah Manual</span>
              </button>
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="ezrab-sched-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', textAlign: 'left', color: 'var(--ez-color-text-muted)', fontSize: '11.5px', fontWeight: 700, textTransform: 'uppercase' }}>
                  <th style={{ padding: '10px 14px' }}>Tahapan Pekerjaan</th>
                  <th style={{ padding: '10px 14px' }}>Kategori</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right' }}>Bobot (%)</th>
                  <th style={{ padding: '10px 14px' }}>Periode Waktu</th>
                  <th style={{ padding: '10px 14px', textAlign: 'center' }}>Progres Lapangan</th>
                  <th style={{ padding: '10px 14px', textAlign: 'center' }}>Status</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {/* D-12: tabel menampilkan tugas TURUNAN engine — bobot
                    yang sama dengan kurva sesudah RAB berubah (edit/hapus
                    tetap berbasis id yang sama). */}
                {derivedTasks.map((task) => (
                  <tr key={task.id} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 600, color: 'var(--ez-color-text-primary)' }}>
                      {task.name}
                    </td>
                    <td style={{ padding: '12px 14px', color: 'var(--ez-color-text-muted)' }}>
                      {task.category}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-primary)' }}>
                      {task.weightPercent}%
                    </td>
                    <td style={{ padding: '12px 14px', color: 'var(--ez-color-text-primary)' }}>
                      {task.startDate} s/d {task.endDate} ({task.durationWeeks} pekan)
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                        <div style={{ width: '70px', height: '6px', background: 'var(--ez-color-border-line)', borderRadius: '3px', overflow: 'hidden' }}>
                          <div style={{ width: `${task.actualProgressPercent}%`, height: '100%', background: task.actualProgressPercent === 100 ? '#16A34A' : 'var(--ez-color-primary)' }} />
                        </div>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: task.actualProgressPercent === 100 ? 'var(--ez-hue-green-text-bright)' : 'var(--ez-color-text-primary)' }}>
                          {task.actualProgressPercent}%
                        </span>
                      </div>
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: 'var(--ez-radius-pill)',
                          background:
                            task.status === 'COMPLETED' ? 'var(--ez-pastel-mint)' : task.status === 'ON_TRACK' ? 'var(--ez-pastel-sky)' : 'var(--ez-pastel-cream)',
                          color:
                            task.status === 'COMPLETED' ? 'var(--ez-hue-green-text)' : task.status === 'ON_TRACK' ? 'var(--ez-hue-blue-text-deep)' : 'var(--ez-hue-amber-text)',
                        }}
                      >
                        {task.status}
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                        <button
                          onClick={() => openEditTask(task)}
                          style={{
                            padding: '4px 10px',
                            background: 'var(--ez-pastel-sky)',
                            border: 'none',
                            borderRadius: 'var(--ez-radius-pill)',
                            color: 'var(--ez-hue-blue-text-deep)',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Edit2 size={12} />
                          <span>Update</span>
                        </button>
                        <button
                          onClick={() => deleteScheduleTask(task.id)}
                          style={{
                            padding: '4px 8px',
                            background: 'var(--ez-hue-red-bg)',
                            border: 'none',
                            borderRadius: 'var(--ez-radius-pill)',
                            color: 'var(--ez-hue-rose-text)',
                            cursor: 'pointer',
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {addTaskModal}

      {editProgressModal}
    </div>
  );
};
