import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  FileText,
  Download,
  Printer,
  Share2,
  FileSpreadsheet,
  Check,
  Calendar,
  Building,
  Eye,
  Camera,
  Edit2,
  ChevronDown,
  ChevronRight,
  TrendingUp,
  Layers,
  Sparkles,
  Send,
  MoreVertical,
  Activity,
  Plus,
  Maximize2,
  Minimize2,
  Clock,
  Coins,
  MapPin,
  User,
  CheckCircle2,
  Trash2,
  Upload,
  PieChart,
  Sliders,
  Search,
  Filter,
  CheckCircle,
  AlertCircle,
  BarChart3,
  HardHat,
  Truck,
  Package,
  ArrowUpRight,
  ArrowDownRight,
  Compass,
  Loader2,
} from 'lucide-react';
import { Project, RabItem, AhspItem, Company } from '../../types';
import { useNarrowMobile } from '../mobile/useNarrowMobile';
import { MobileLaporan } from '../mobile/MobileLaporan';
import { formatCurrencyIDR } from '../../calculations/decimalEngine';
import { exportProjectToExcel } from '../../export/excelExportEngine';
import { exportProjectToPDF } from '../../export/pdfExporter';
import { brandingClient } from '../../services/brandingClient';
import { ExportProjectPackageModal } from '../export/ExportProjectPackageModal';
import { checkKurvaSRequirements } from '../../engine/kurvaSEngine';
import { UnifiedProjectEngine } from '../../engine/unifiedProjectEngine';
import { computeLaporanSummary, resolveItemAmount } from '../../lib/laporanSummary';
import { computeSeedCostSummary } from '../../lib/demoSeed';
import { buildLaporanKurvaS } from '../../lib/kurvaSHonesty';
import { loadProgressHistory, recordProgressSnapshot } from '../../lib/progressHistory';
import type { ProgressHistoryEntry } from '../../lib/progressHistory';
import { buildGanttTasks, formatScheduleDuration, resolveHonestCompany } from '../../lib/scheduleHonesty';
import { buildReportAhspDetails, type AhspDetailViewItem } from '../../engine/ahsp/reportAhspDetail';

import { useProject } from '../../context/ProjectContext';
import { TutorialHelpButton } from '../onboarding/tutorials/TutorialHelpButton';

interface LaporanViewProps {
  projects?: Project[];
  rabItems?: RabItem[];
  onOpenMagicAi?: () => void;
  onNavigateToTab?: (tab: string) => void;
  /** Tab awal dari URL (?tab= / reports/boq) + klik tab = routing. */
  initialTab?: 'rekapitulasi' | 'boq' | 'ahsp' | 'kurva-s' | 'jadwal';
  onTabChange?: (tab: string) => void;
}

// Smooth path (Catmull-Rom → cubic bezier) shared by the S-curve chart
const laporanSmoothPath = (pts: { x: number; y: number }[]): string => {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
};

/**
 * Format sel harga: angka bila ada, label jujur bila null.
 * null = harga belum tersedia (UNRESOLVED) — JANGAN tampilkan 0.
 */
export const formatPriceCell = (v: number | null | undefined): string =>
  v == null ? 'Harga belum diisi' : v.toLocaleString('id-ID');

export const LaporanView: React.FC<LaporanViewProps> = ({
  onOpenMagicAi,
  onNavigateToTab,
  initialTab,
  onTabChange,
}) => {
  const {
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    projects: contextProjects,
    projectRabItems,
    projectQtoItems,
    projectScheduleTasks,
    projectKurvaSData,
    projectEstimateVersions,
  } = useProject();

  const activeProject = currentProject || contextProjects[0] || {
    id: 'p-1',
    name: 'Proyek Baru',
    client: '-',
    location: '-',
    progress: 0,
    totalRab: 0,
    createdAt: '2026-09-06',
  };

  // Proyek nyata untuk modal ekspor paket (null bila belum ada proyek).
  const exportProject: Project | null = currentProject || contextProjects[0] || null;

  const initialRabItems = projectRabItems;

  // Active Tab: Rekapitulasi, BOQ, Analisa Harga Satuan, Kurva S, Jadwal Waktu
  const isNarrowMobile = useNarrowMobile();
  const [activeTab, setActiveTab] = useState<'rekapitulasi' | 'boq' | 'ahsp' | 'kurva-s' | 'jadwal'>(initialTab || 'rekapitulasi');
  React.useEffect(() => { if (initialTab) setActiveTab(initialTab); }, [initialTab]);
  const tabChangeReadyRef = React.useRef(false);
  React.useEffect(() => {
    if (!tabChangeReadyRef.current) { tabChangeReadyRef.current = true; return; }
    onTabChange?.(activeTab);
  }, [activeTab]);

  // Selected Project selector
  const selectedProjectId = currentProjectId || activeProject.id;
  const setSelectedProjectId = (id: string) => setCurrentProjectId(id);

  // AUDIT LINTAS MODUL (2026-11-03): tampilan menjadikan proyek pertama
  // sebagai bawaan, tetapi seluruh data konteks (item RAB, jadwal, kurva S)
  // terikat proyek AKTIF — tanpa sinkronisasi, laporan menampilkan nama
  // proyek A dengan data kosong. Samakan proyek aktif dengan yang tampil.
  useEffect(() => {
    if (!currentProjectId && activeProject?.id && activeProject.id !== 'p-1') {
      setCurrentProjectId(activeProject.id);
    }
  }, [currentProjectId, activeProject?.id, setCurrentProjectId]);

  // Audit F-LP-01 (2026-11-03): pemilih "Periode" dihapus — sebelumnya ia
  // tampil seperti dropdown (cursor pointer + chevron) tetapi tidak punya
  // onClick dan nilainya tidak pernah dipakai memfilter apa pun.

  // Opsi lembar Excel (audit F-LP-03): tombol header mengekspor paket penuh;
  // panel Pengaturan Laporan mengisi override ini lalu memicu tombol header
  // yang sama — satu implementasi ekspor, tanpa jalur ganda.
  const excelIncludeRef = useRef<Record<string, boolean> | null>(null);
  const excelButtonRef = useRef<HTMLButtonElement>(null);
  const [isProjectMenuOpen, setIsProjectMenuOpen] = useState(false);

  // Fullscreen state
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Project Cover Image State — audit F-LP-04 (2026-11-03): default BUKAN
  // lagi foto stok Unsplash yang tampil sebagai "foto proyek" untuk semua
  // proyek. Kosong = placeholder netral; foto tersimpan per proyek.
  const [projectCoverPhoto, setProjectCoverPhoto] = useState<string>('');
  const [photoUploadModalOpen, setPhotoUploadModalOpen] = useState(false);

  // Foto sampul dimuat per proyek (audit F-LP-04: sebelumnya satu state
  // global berisi URL stok — foto "milik" proyek lain ikut tampil dan hilang
  // setiap reload).
  useEffect(() => {
    try {
      setProjectCoverPhoto(localStorage.getItem(`ezrab:report-cover:${activeProject.id}`) || '');
    } catch {
      setProjectCoverPhoto('');
    }
  }, [activeProject.id]);
  const [tempPhotoUrl, setTempPhotoUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Report Settings Switches
  const [reportFormat, setReportFormat] = useState('Lengkap (RAB + QTO + Kurva S + Jadwal)');
  const [includeAhsp, setIncludeAhsp] = useState(true);
  const [includeResources, setIncludeResources] = useState(true);
  const [includeCover, setIncludeCover] = useState(false);

  // Detail Rekapitulasi Collapsible Category
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const toggleCategory = (catId: string) => {
    setExpandedCategories((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };


  // Selected AHSP Item in AHSP Tab
  const [selectedAhspIndex, setSelectedAhspIndex] = useState<number>(0);
  const [ahspSearch, setAhspSearch] = useState('');
  const [selectedAhspCategory, setSelectedAhspCategory] = useState<string>('SEMUA');
  const [hoveredWeekIndex, setHoveredWeekIndex] = useState<number | null>(null);

  // Dynamically derived Rekapitulasi Categories from real RAB Items (empty if no items)
  // Nilai kategori = jumlah amount item BERHARGA saja (resolveItemAmount);
  // item tanpa harga tidak menyumbang dan tidak diubah jadi 0 — jumlahnya
  // tercatat di pricedCount/itemCount agar sel dapat berlabel jujur.
  const rekapCategories = useMemo(() => {
    if (!initialRabItems || initialRabItems.length === 0) return [];

    const catMap = new Map<string, { no: number; id: string; name: string; value: number; color: string; pricedCount: number; itemCount: number }>();
    const colors = ['var(--ez-color-primary)', '#F59E0B', '#10B981', '#EF4444', '#38BDF8', '#EC4899', '#F97316', '#8B5CF6', '#14B8A6', '#6366F1'];

    initialRabItems.forEach((item) => {
      // D-02 (Audit Area D): kunci kategori kanonis spreadsheet/Rekapitulasi
      // (sectionName || category) — sebelumnya category-saja membuat total
      // per kategori Laporan berbeda dari Rekapitulasi untuk item yang sama.
      const catName = (item as any).sectionName || item.category || 'Pekerjaan Persiapan & Umum';
      const amt = resolveItemAmount(item);
      const existing = catMap.get(catName);
      if (existing) {
        existing.itemCount += 1;
        if (amt !== null) {
          existing.value += amt;
          existing.pricedCount += 1;
        }
      } else {
        const no = catMap.size + 1;
        catMap.set(catName, {
          no,
          id: `cat-${no}`,
          name: catName,
          value: amt ?? 0,
          color: colors[(no - 1) % colors.length],
          pricedCount: amt !== null ? 1 : 0,
          itemCount: 1,
        });
      }
    });

    return Array.from(catMap.values());
  }, [initialRabItems]);

  const totalRekapValue = useMemo(() => {
    return rekapCategories.reduce((acc, cat) => acc + cat.value, 0);
  }, [rekapCategories]);

  // AUDIT LINTAS MODUL X-08 (2026-11-03): total resmi proyek adalah grand
  // total ringkasan biayanya (langsung + overhead + profit + pajak) — angka
  // yang sama dengan picker Dokumen Proyek, wizard, dan totalRab proyek.
  // Ringkasan hanya dipakai bila directCost-nya terbukti berasal dari
  // item-item ini; selain itu tangga ringkasan tidak ditampilkan.
  const projectSummary = activeProject?.costSummary;
  const summaryMatchesItems =
    !!projectSummary &&
    projectSummary.grandTotal > 0 &&
    Math.abs((projectSummary.directCost ?? 0) - totalRekapValue) <= 1;
  const grandTotalValue = summaryMatchesItems ? projectSummary!.grandTotal : totalRekapValue;

  // W3: bobot tugas hasil derivasi engine agar basis realisasi sama
  // dengan basis rencana (bobot tersimpan bisa basi sesudah RAB berubah).
  // D-10 (Audit Area D): derivasi dihitung SEBELUM ringkasan KPI agar
  // progres Laporan memakai bobot turunan yang sama dengan Manajemen &
  // Kurva S — sebelumnya ringkasan memakai bobot tersimpan mentah,
  // sehingga % progres Laporan bisa berbeda dari Manajemen sesudah
  // harga RAB berubah.
  const derivedSchedule = useMemo(
    () => UnifiedProjectEngine.recalculateScheduleAndKurvaS(
      initialRabItems ?? [],
      projectScheduleTasks ?? [],
      12,
      activeProject?.startDate,
      activeProject?.targetDate
    ),
    [initialRabItems, projectScheduleTasks, activeProject?.startDate, activeProject?.targetDate]
  );
  const derivedScheduleTasks = derivedSchedule.tasks;

  // Ringkasan jujur untuk kartu KPI (definisi metrik: lib/laporanSummary).
  // Field progress hanya diteruskan bila ada proyek nyata — objek fallback
  // 'Proyek Baru' bukan proyek, progress-nya tidak boleh tampil sebagai fakta.
  const hasRealProject = Boolean(currentProject || contextProjects[0]);
  const laporanSummary = useMemo(
    () =>
      computeLaporanSummary(
        initialRabItems ?? [],
        derivedScheduleTasks,
        hasRealProject ? activeProject.progress : undefined
      ),
    [initialRabItems, derivedScheduleTasks, activeProject.progress, hasRealProject]
  );

  // BOQ Detailed Dataset derived from real items
  const boqData = useMemo(() => {
    if (!initialRabItems || initialRabItems.length === 0) return [];

    const grouped: Record<string, { categoryCode: string; categoryName: string; items: any[] }> = {};
    initialRabItems.forEach((item) => {
      // D-02: kunci yang sama dengan rekap di atas (sectionName || category).
      const cat = (item as any).sectionName || item.category || 'Pekerjaan Persiapan & Umum';
      if (!grouped[cat]) {
        grouped[cat] = {
          categoryCode: cat.charAt(0).toUpperCase(),
          categoryName: cat.toUpperCase(),
          items: [],
        };
      }
      grouped[cat].items.push({
        no: item.code || `${grouped[cat].items.length + 1}`,
        desc: item.description,
        vol: item.volume,
        unit: item.unit,
        price: item.unitPrice,
        // null = harga belum tersedia (BUKAN 0) — sel dirender "Harga belum diisi".
        amount: resolveItemAmount(item),
        // P0 ekspor 2026-10-26: status & provenance diteruskan ke jalur
        // ekspor — sebelumnya hilang di sini, sehingga sheet Excel/PDF
        // tidak bisa membedakan sentinel 0 dari harga Rp0 valid.
        priceStatus: (item as any).priceStatus,
        priceSourceKind: (item as any).priceSourceKind,
        // Harga komponen & status verifikasi ASLI dari item (untuk ekspor);
        // tidak lagi dipecah karangan 70/30 atau diklaim VERIFIED.
        materialPrice: item.materialPrice,
        laborPrice: item.laborPrice,
        equipmentPrice: item.equipmentPrice,
        verificationStatus: item.verificationStatus,
      });
    });

    return Object.values(grouped);
  }, [initialRabItems]);

  const totalBoqAmount = useMemo(() => {
    // Hanya amount berharga yang dijumlahkan; amount null dilewati (bukan 0 terselubung).
    return boqData.reduce((sum, cat) => sum + cat.items.reduce((cSum: number, it: any) => cSum + (it.amount ?? 0), 0), 0);
  }, [boqData]);

  // D-73 (Batch F): daftar Analisa dibangun modul murni
  // engine/ahsp/reportAhspDetail (populasi kanonis = baris RAB proyek
  // berkode, SATU aturan dengan EstimatorAhspView). Builder lama di sini
  // mendedup per kode lalu menambahkan 39 item master legacy Permen 2022
  // (155 vs 154) — keduanya dihapus; tipe AhspDetailViewItem ikut pindah
  // ke modul tersebut.
  const allAhspItems: AhspDetailViewItem[] = useMemo(() => {
    return buildReportAhspDetails(initialRabItems);
  }, [initialRabItems]);

  // Unique categories for filter pills
  const ahspCategories = useMemo(() => {
    const cats = new Set<string>();
    allAhspItems.forEach((it) => {
      if (it.category) cats.add(it.category);
    });
    return ['SEMUA', ...Array.from(cats)];
  }, [allAhspItems]);

  // Filtered AHSP list by Search and Category
  const filteredAhspList = useMemo(() => {
    return allAhspItems.filter((it) => {
      const matchCat = selectedAhspCategory === 'SEMUA' || it.category === selectedAhspCategory;
      if (!matchCat) return false;
      if (!ahspSearch.trim()) return true;
      const q = ahspSearch.toLowerCase();
      return (
        it.code.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q)
      );
    });
  }, [allAhspItems, selectedAhspCategory, ahspSearch]);

  const activeAhsp: AhspDetailViewItem = filteredAhspList[selectedAhspIndex] || filteredAhspList[0] || allAhspItems[0] || {
    id: 'fallback',
    code: 'A.0.0.0.0',
    category: 'Umum',
    name: 'Analisa Harga Satuan Tidak Ditemukan',
    unit: 'ls',
    overheadPct: 10,
    materials: [],
    labors: [],
    equipments: [],
  };

  const matSum = (activeAhsp.materials || []).reduce((s, m) => s + (m.total ?? 0), 0);
  const labSum = (activeAhsp.labors || []).reduce((s, l) => s + (l.total ?? 0), 0);
  const eqSum = (activeAhsp.equipments || []).reduce((s, e) => s + (e.total ?? 0), 0);
  const baseHsp = matSum + labSum + eqSum;
  const overheadVal = (baseHsp * activeAhsp.overheadPct) / 100;
  const grandHsp = baseHsp + overheadVal;

  // S-Curve Requirement Check & Data Validation
  const kurvaSRequirement = useMemo(() => {
    return checkKurvaSRequirements(activeProject, projectScheduleTasks);
  }, [activeProject, projectScheduleTasks]);

  // S-Curve Dataset — kurva rencana dari tugas jadwal tersimpan
  // (lib/kurvaSHonesty.buildLaporanKurvaS di atas projectKurvaSData).
  // Implementasi lama mensintesis tiga hal yang tidak ada di data:
  // (1) total biaya fallback karangan (konstanta Rp150 juta), (2) urutan konstruksi
  // mingguan dari seksi RAB bila tugas tidak ada (generateKurvaSData CASE 2),
  // (3) seri "realisasi" yang disebar mengikuti trajektori rencana sampai
  // project.progress dengan deviasi dipaksa 0,00. Ketiganya dihapus.
  // Seri realisasi & deviasi kini dihitung dari RIWAYAT LAPORAN MINGGUAN
  // (lib/progressHistory): snapshot progres tugas yang dicatat eksplisit
  // per minggu oleh pengguna lewat kontrol pencatatan di tab ini. Tanpa
  // riwayat, actWeekly/actCum/dev tetap null dan tab menampilkan status
  // belum tersedia secara eksplisit — tidak pernah disintesis.
  const [progressHistory, setProgressHistory] = useState<ProgressHistoryEntry[]>(
    () => loadProgressHistory(activeProject?.id ?? '')
  );
  useEffect(() => {
    setProgressHistory(loadProgressHistory(activeProject?.id ?? ''));
  }, [activeProject?.id]);
  const [reportWeek, setReportWeek] = useState<number>(1);
  // Kurva bertanggal proyek (kurva konteks berlabuh pada hari ini).
  const datedKurvaSData = derivedSchedule.kurvaS.length > 0 ? derivedSchedule.kurvaS : projectKurvaSData;
  const laporanKurvaS = useMemo(
    () => buildLaporanKurvaS(datedKurvaSData, derivedScheduleTasks, progressHistory),
    [datedKurvaSData, derivedScheduleTasks, progressHistory]
  );
  const sCurveWeeks = laporanKurvaS.weeks;
  const handleRecordProgress = () => {
    if (!activeProject?.id) return;
    setProgressHistory(
      recordProgressSnapshot(activeProject.id, projectScheduleTasks ?? [], reportWeek)
    );
  };

  // Gantt Schedule Dataset — HANYA dari tugas jadwal tersimpan
  // (lib/scheduleHonesty.buildGanttTasks). Sebelumnya dataset ini difabrikasi
  // dari item RAB (durasi 14 hari, W1–W2, progress 0 untuk semua item);
  // item RAB tidak memiliki data jadwal, jadi fabrikasi itu dihapus.
  // Kosong bila proyek belum memiliki tugas jadwal → empty state jujur.
  // D-01 (Audit Area D): Gantt memakai tugas hasil derivasi engine —
  // bobot tersimpan bisa basi sesudah RAB berubah, dan Tab Kurva S di
  // view yang sama sudah memakai bobot turunan. Dua tab tidak boleh
  // menampilkan bobot berbeda untuk tugas yang sama.
  const ganttTasks = useMemo(() => {
    return buildGanttTasks(derivedScheduleTasks);
  }, [derivedScheduleTasks]);
  // Kolom pekan mengikuti rentang tugas nyata (sebelumnya tetap 12 —
  // tugas pekan 13+ terpotong diam-diam dari Gantt).
  const ganttWeekCount = useMemo(
    () => Math.max(1, ...ganttTasks.map((t) => t.startWeekIdx + t.weekSpan)),
    [ganttTasks]
  );
  // Pekan berjalan dihitung dari tanggal mulai proyek terhadap hari ini;
  // null bila proyek belum mulai / sudah lewat / tanpa tanggal mulai.
  // (Sebelumnya kolom W5 selalu disorot seolah pekan berjalan.)
  const ganttCurrentWeekIdx = useMemo(() => {
    if (!activeProject?.startDate) return null;
    const start = new Date(activeProject.startDate);
    if (Number.isNaN(start.getTime())) return null;
    const idx = Math.floor((Date.now() - start.getTime()) / (7 * 86400000));
    return idx >= 0 && idx < ganttWeekCount ? idx : null;
  }, [activeProject?.startDate, ganttWeekCount]);

  // Handle Photo File Upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        if (event.target?.result) {
          setTempPhotoUrl(event.target.result as string);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSavePhoto = () => {
    if (tempPhotoUrl) {
      setProjectCoverPhoto(tempPhotoUrl);
      try {
        localStorage.setItem(`ezrab:report-cover:${activeProject.id}`, tempPhotoUrl);
      } catch {
        /* penyimpanan penuh/ditolak — foto tetap tampil selama sesi ini */
      }
      setPhotoUploadModalOpen(false);
      setTempPhotoUrl('');
    }
  };

  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportPackageModalOpen, setIsExportPackageModalOpen] = useState(false);

  // D-74 (Batch F): toast ekspor Laporan — pola yang sama dengan
  // RabEstimasiView (pesan + auto-dismiss 3,2 dtk). Sebelumnya ekspor
  // Laporan diam (PDF), memakai alert() pemblokir (Excel), atau
  // memanggil onToast yang tidak pernah diteruskan (modal paket).
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const handleExportPdf = async () => {
    if (isExportingPdf) return;
    // W3 Laporan: tanpa proyek nyata, activeProject adalah fallback
    // 'Proyek Baru' (p-1) — ekspor akan menghasilkan dokumen untuk
    // proyek yang tidak ada. Tolak jujur.
    if (!hasRealProject) {
      showToast('Pilih proyek terlebih dahulu sebelum mengekspor laporan.');
      return;
    }
    setIsExportingPdf(true);
    try {
      const branding = await brandingClient.getBranding('ws-default-ezrab');
      // Identitas perusahaan JUJUR (resolveHonestCompany): field yang belum
      // diisi tetap kosong — tidak ada lagi fallback alamat/telepon/NPWP/
      // nama contoh yang tercetak sebagai fakta di dokumen resmi.
      const honestCompany = resolveHonestCompany({
        name: branding.companyName,
        address: branding.address,
        phone: branding.phone,
        email: branding.email,
        website: branding.website,
        taxNumber: branding.taxNumber,
        directorName: branding.directorName,
        leadEstimatorName: branding.leadEstimatorName,
      });
      const company: Company = {
        id: 'comp-1',
        name: honestCompany.name,
        address: honestCompany.address,
        phone: honestCompany.phone,
        email: honestCompany.email,
        website: honestCompany.website,
        taxNumber: honestCompany.taxNumber,
        directorName: honestCompany.directorName,
        leadEstimatorName: honestCompany.leadEstimatorName,
        logo: branding.logoUrl || '',
        defaultOverheadPercent: 5,
        defaultProfitPercent: 5,
        defaultContingencyPercent: 0,
        defaultTaxPercent: 11,
      };

      const exportSections = boqData.length > 0
        ? boqData.map((b) => ({
            id: `sec-${b.categoryCode}`,
            code: b.categoryCode,
            name: b.categoryName,
            subtotal: b.items.reduce((s, it) => s + (it.amount ?? 0), 0),
            items: b.items.map((it) => ({
              id: `it-${it.no}`,
              sectionId: `sec-${b.categoryCode}`,
              itemNumber: it.no,
              code: it.no,
              description: it.desc,
              specification: it.desc,
              volume: it.vol,
              unit: it.unit,
              // Harga komponen ASLI dari item (0 = tidak terekam); status
              // verifikasi ASLI item — bukan pecahan 70/30 / klaim VERIFIED.
              materialPrice: it.materialPrice ?? 0,
              laborPrice: it.laborPrice ?? 0,
              equipmentPrice: it.equipmentPrice ?? 0,
              unitPrice: it.price,
              totalPrice: it.amount,
              // P0 ekspor 2026-10-26: status diteruskan agar gerbang
              // ekspor bisa mengecualikan item tanpa harga.
              priceStatus: it.priceStatus,
              priceSourceKind: it.priceSourceKind,
              verificationStatus: it.verificationStatus ?? 'NEEDS_VERIFICATION',
            })),
          }))
        : [];

      const exportProj: any = {
        ...activeProject,
        sections: exportSections,
        rabItems: initialRabItems || [],
        items: initialRabItems || [],
        // W3: tugas jadwal nyata ikut diekspor (sebelumnya tidak pernah
        // dilampirkan sehingga lembar Jadwal/Kurva S ekspor selalu
        // memakai sintesis, mengabaikan jadwal tersimpan).
        scheduleTasks: derivedScheduleTasks,
      };

      await exportProjectToPDF(exportProj, company, {
        subscriptionPlan: branding.subscriptionPlan,
        isWatermarkRequired: branding.isWatermarkRequired,
        companyLogoUrl: branding.logoUrl,
        leadEstimatorName: branding.leadEstimatorName,
        directorName: branding.directorName,
      });
      // D-74: toast sukses HANYA setelah ekspor benar-benar berhasil
      // (pola P0-B yang sama dengan ekspor spreadsheet).
      showToast('Dokumen PDF Laporan berhasil dibuat dan diunduh!');
    } catch (err: any) {
      console.error('[LaporanView PDF Error]:', err);
      showToast('Gagal membuat PDF. ' + (err?.message || 'Silakan periksa data proyek.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Handler ekspor Excel — diekstrak VERBATIM dari onClick tombol
  // header desktop agar tombol Excel mobile memakai jalur yang sama
  // (termasuk override Pengaturan Laporan lewat excelButtonRef).
  const handleExportExcel = async () => {
    // W3 Laporan: gerbang yang sama dengan PDF — tanpa proyek nyata
    // tidak ada dokumen untuk diekspor.
    if (!hasRealProject) {
      showToast('Pilih proyek terlebih dahulu sebelum mengekspor laporan.');
      return;
    }
              try {
                // Identitas perusahaan dari branding workspace (JUJUR —
                // resolveHonestCompany; tanpa branding, field kosong).
                // Sebelumnya blok ini meng-hardcode identitas contoh utuh.
                const branding = await brandingClient.getBranding('ws-default-ezrab');
                const honestCompany = resolveHonestCompany({
                  name: branding.companyName,
                  address: branding.address,
                  phone: branding.phone,
                  email: branding.email,
                  website: branding.website,
                  taxNumber: branding.taxNumber,
                  directorName: branding.directorName,
                  leadEstimatorName: branding.leadEstimatorName,
                });
                const company: Company = {
                  id: 'comp-1',
                  name: honestCompany.name,
                  address: honestCompany.address,
                  phone: honestCompany.phone,
                  email: honestCompany.email,
                  website: honestCompany.website,
                  taxNumber: honestCompany.taxNumber,
                  directorName: honestCompany.directorName,
                  leadEstimatorName: honestCompany.leadEstimatorName,
                  defaultOverheadPercent: 5,
                  defaultProfitPercent: 5,
                  defaultContingencyPercent: 0,
                  defaultTaxPercent: 11,
                };

                const exportProj: Project = {
                  ...activeProject,
                  // W3: lampirkan tugas jadwal hasil derivasi (bobot sinkron
                  // RAB) agar lembar Jadwal/Kurva S/Cashflow ekspor memakai
                  // jadwal tersimpan, bukan sintesis dari seksi.
                  scheduleTasks: derivedScheduleTasks,
                  sections: boqData.map((b) => ({
                    id: `sec-${b.categoryCode}`,
                    code: b.categoryCode,
                    name: b.categoryName,
                    subtotal: b.items.reduce((s, it) => s + (it.amount ?? 0), 0),
                    items: b.items.map((it, idx) => ({
                      id: `it-${it.no}`,
                      sectionId: `sec-${b.categoryCode}`,
                      itemNumber: it.no,
                      code: it.no,
                      description: it.desc,
                      specification: it.desc,
                      volume: it.vol,
                      unit: it.unit,
                      // Harga komponen & status verifikasi ASLI dari item.
                      materialPrice: it.materialPrice ?? 0,
                      laborPrice: it.laborPrice ?? 0,
                      equipmentPrice: it.equipmentPrice ?? 0,
                      unitPrice: it.price,
                      totalPrice: it.amount,
                      verificationStatus: it.verificationStatus ?? 'NEEDS_VERIFICATION',
                    })),
                  })),
                  // AUDIT LINTAS MODUL X-08 (2026-11-03): ringkasan ekspor
                  // sebelumnya tidak konsisten internal (subtotal & grand
                  // total disamakan dengan biaya langsung, mengabaikan
                  // overhead/profit/pajak yang dihitungnya sendiri). Kini:
                  // pakai costSummary proyek bila terbukti berasal dari
                  // item-item ini; selain itu hitung konsisten dengan
                  // formula kanonis (subtotal = langsung+OH+profit;
                  // pajak = % × subtotal; grand total = subtotal+pajak).
                  costSummary: (() => {
                    const cs = activeProject?.costSummary;
                    if (cs && cs.grandTotal > 0 && Math.abs((cs.directCost ?? 0) - totalBoqAmount) <= 1) {
                      return cs;
                    }
                    return computeSeedCostSummary(
                      initialRabItems.map((i) => ({ amount: resolveItemAmount(i) ?? 0 })),
                      {
                        // Luas bangunan ASLI proyek; tanpa luas tercatat → 0
                        // (tidak ada pembagi karangan 120 m²).
                        costPerM2: activeProject.buildingArea && activeProject.buildingArea > 0
                          ? Math.round(totalBoqAmount / activeProject.buildingArea)
                          : 0,
                      }
                    );
                  })(),
                };

                // Lembar yang disertakan: override dari panel Pengaturan
                // Laporan bila ada (audit F-LP-03), selain itu paket penuh.
                const settingsOverride = excelIncludeRef.current;
                excelIncludeRef.current = null;
                await exportProjectToExcel(exportProj, company, settingsOverride ?? {
                  includeCover: true,
                  includeProjectIdentity: true,
                  includeRekap: true,
                  includeRABDetail: true,
                  includeVolumeBackUp: true,
                  includeLabor: true,
                  includeMaterial: true,
                  includeEquipment: true,
                  includeAHSP: true,
                  includeSchedule: true,
                  includeKurvaS: true,
                  includeCashflow: true,
                });

                // D-74: toast (bukan alert() pemblokir) — pola yang sama
                // dengan ekspor spreadsheet.
                showToast(settingsOverride
                  ? 'Workbook Excel (.xlsx) sesuai Pengaturan Laporan berhasil di-generate & diunduh!'
                  : 'Workbook Excel (.xlsx) 16-Sheets berhasil di-generate & diunduh!');
              } catch (err) {
                console.error(err);
                showToast('Gagal mengunduh berkas Excel.');
              }
  };

  // Modal penutup (upload foto + ekspor paket) sebagai konstanta
  // bersama untuk presentasi desktop & mobile.
  const trailingModals = (
    <>
      {/* =========================================================================
          5. MODAL: UPLOAD / REPLACE PROJECT PHOTO
         ========================================================================= */}
      {photoUploadModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.6)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '20px',
          }}
        >
          <div
            style={{
              background: 'var(--ez-color-surface)',
              borderRadius: '20px',
              maxWidth: '480px',
              width: '100%',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-border-line)', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Camera size={18} color="var(--ez-hue-blue-text)" />
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                  Foto Sampul Proyek
                </h3>
              </div>
              <button
                onClick={() => setPhotoUploadModalOpen(false)}
                style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer', color: '#94A3B8' }}
              >
                ✕
              </button>
            </div>

            {/* Dropzone Container */}
            <div
              onClick={() => fileInputRef.current?.click()}
              style={{
                border: '2px dashed var(--ez-hue-slate-border)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '30px 20px',
                textAlign: 'center',
                background: 'var(--ez-color-surface-secondary)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept="image/png, image/jpeg, image/webp"
                style={{ display: 'none' }}
              />

              {tempPhotoUrl ? (
                <img
                  src={tempPhotoUrl}
                  alt="Pratinjau Foto"
                  style={{ maxHeight: '140px', width: 'auto', borderRadius: '8px', objectFit: 'cover' }}
                />
              ) : (
                <>
                  <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: 'var(--ez-hue-blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ez-color-primary)' }}>
                    <Upload size={20} />
                  </div>
                  <div>
                    <strong style={{ fontSize: '13px', color: 'var(--ez-color-text-primary)' }}>Drag & drop foto di sini</strong>
                    <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                      atau klik untuk memilih dari perangkat (JPG, PNG, WEBP max 10MB)
                    </div>
                  </div>
                </>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
              <button
                onClick={() => setPhotoUploadModalOpen(false)}
                style={{ height: '36px', padding: '0 16px', borderRadius: '8px', border: '1px solid var(--ez-hue-slate-border)', background: 'var(--ez-color-surface)', fontSize: '12.5px', cursor: 'pointer' }}
              >
                Batal
              </button>
              <button
                onClick={handleSavePhoto}
                disabled={!tempPhotoUrl}
                style={{
                  height: '36px',
                  padding: '0 20px',
                  borderRadius: '8px',
                  background: tempPhotoUrl ? 'var(--ez-color-primary)' : '#94A3B8',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: tempPhotoUrl ? 'pointer' : 'not-allowed',
                }}
              >
                Simpan Foto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Menu ekspor paket lengkap — modal yang sama dengan yang dibuka dari
          toolbar RAB (preset resmi + pilihan 15 lembar, Excel/PDF/both). */}
      {exportProject && (
        <ExportProjectPackageModal
          isOpen={isExportPackageModalOpen}
          onClose={() => setIsExportPackageModalOpen(false)}
          currentProject={{
            ...exportProject,
            rabItems: projectRabItems,
            items: projectRabItems,
            // W3 Laporan: tugas jadwal turunan ikut ke modal ekspor —
            // tanpa ini lembar Jadwal/Kurva S paket ekspor kosong
            // padahal proyek punya jadwal tersimpan.
            scheduleTasks: derivedScheduleTasks,
          } as any}
          onToast={showToast}
          estimateVersions={projectEstimateVersions}
        />
      )}

      {/* D-74: toast ekspor (di trailingModals agar tampil di cabang
          desktop MAUPUN mobile — keduanya memakai trailingModals). */}
      {toastMessage && (
        <div
          className="ez-toast"
          style={{
            position: 'fixed',
            bottom: '48px',
            right: '24px',
            background: '#0F172A',
            color: '#FFFFFF',
            padding: '10px 18px',
            borderRadius: 'var(--ez-radius-control)',
            fontSize: '12.5px',
            fontWeight: 650,
            boxShadow: '0 10px 20px -3px rgba(0,0,0,0.3)',
            zIndex: 300,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <Check size={16} color="#10B981" />
          <span>{toastMessage}</span>
        </div>
      )}

    </>
  );

  // Gelombang Native 2: tab Rekapitulasi di viewport sempit memakai
  // presentasi kartu native (angka & handler ekspor yang sama). Tab lain
  // tetap dirender cabang utama di bawah (sudah ditangani overhaul).
  if (isNarrowMobile && activeTab === 'rekapitulasi') {
    return (
      <>
        <MobileLaporan
          projectName={activeProject.name}
          projectOptions={contextProjects.map((p) => ({ id: p.id, name: p.name }))}
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          hasRealProject={hasRealProject}
          onExportPackage={() => setIsExportPackageModalOpen(true)}
          onExportPdf={handleExportPdf}
          isExportingPdf={isExportingPdf}
          onExportExcel={handleExportExcel}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          summary={laporanSummary}
          rekapCategories={rekapCategories}
          totalRekapValue={totalRekapValue}
          grandTotalValue={grandTotalValue}
          projectSummary={projectSummary}
          summaryMatchesItems={summaryMatchesItems}
          boqData={boqData}
          expandedCategories={expandedCategories}
          onToggleCategory={toggleCategory}
        />
        {trailingModals}
      </>
    );
  }

  return (
    <div
      className="lap-view"
      style={{
        width: '100%',
        maxWidth: isFullscreen ? '100%' : '1680px',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '20px',
        color: 'var(--ez-color-text-primary)',
        fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
      }}
    >
      {/* =========================================================================
          1. BREADCRUMB & PAGE HEADER
         ========================================================================= */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          {/* Breadcrumb */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              fontWeight: 500,
              color: 'var(--ez-color-text-muted)',
              marginBottom: '4px',
            }}
          >
            <span
              onClick={() => onNavigateToTab && onNavigateToTab('dashboard')}
              style={{ cursor: 'pointer', transition: 'color 0.15s' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--ez-color-primary)')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--ez-color-text-muted)')}
            >
              Dashboard
            </span>
            <span style={{ color: '#94A3B8' }}>&gt;</span>
            <span style={{ color: 'var(--ez-color-primary)', fontWeight: 600 }}>Laporan</span>
          </div>

          <h1
            data-tutorial="laporan-main"
            style={{
              fontSize: '24px',
              fontWeight: 800,
              letterSpacing: '-0.025em',
              color: 'var(--ez-color-text-primary)',
              margin: '0 0 2px 0',
            }}
          >
            Laporan Proyek
          </h1>
          <TutorialHelpButton tutorialId="laporan" label="Buka tutorial laporan" />
          <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', margin: 0 }}>
            Lihat dan kelola seluruh laporan proyek Anda dengan lengkap dan terstruktur.
          </p>
        </div>

        {/* Fullscreen Toggle */}
        <button
          onClick={() => setIsFullscreen(!isFullscreen)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 12px',
            borderRadius: '8px',
            background: 'var(--ez-color-surface)',
            border: '1px solid var(--ez-color-border-line)',
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--ez-color-text-muted)',
            cursor: 'pointer',
            boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
          }}
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          <span>{isFullscreen ? 'Keluar Fullscreen' : 'Fullscreen'}</span>
        </button>
      </div>

      {/* =========================================================================
          2. HORIZONTAL REPORT TABS BAR (REKAPITULASI, BOQ, AHSP, KURVA S, JADWAL)
         ========================================================================= */}
      <div
        className="lap-tabs"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          borderBottom: '1px solid var(--ez-color-border-line)',
          paddingBottom: '2px',
          overflowX: 'auto',
        }}
      >
        {[
          { id: 'rekapitulasi', label: 'Rekapitulasi', icon: Layers },
          { id: 'boq', label: 'BOQ', icon: FileSpreadsheet },
          { id: 'ahsp', label: 'Analisa Harga Satuan', icon: Sliders },
          { id: 'kurva-s', label: 'Kurva S', icon: TrendingUp },
          { id: 'jadwal', label: 'Jadwal Waktu', icon: Clock },
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              style={{
                height: '40px',
                padding: '0 18px',
                borderRadius: '10px 10px 0 0',
                background: isActive ? 'var(--ez-hue-blue-bg)' : 'transparent',
                color: isActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                fontSize: '13px',
                fontWeight: isActive ? 700 : 500,
                border: 'none',
                borderBottom: isActive ? '2.5px solid var(--ez-color-primary)' : '2.5px solid transparent',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.15s ease',
              }}
            >
              <Icon size={16} color={isActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* =========================================================================
          3. SUBHEADER FILTER & EXPORT BAR
         ========================================================================= */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        {/* Left: Project Selector & Period Selector */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {/* Project Selector — audit F-LP-02 (2026-11-03): sebelumnya kotak
              ini hanya mirip dropdown (chevron + cursor pointer) tanpa menu;
              setSelectedProjectId tidak pernah terhubung. Kini dropdown
              betulan yang mengganti proyek aktif lewat konteks proyek. */}
          <div style={{ position: 'relative' }}>
            <div
              onClick={() => setIsProjectMenuOpen((o) => !o)}
              style={{
                background: 'var(--ez-color-surface)',
                border: '1px solid var(--ez-color-border-line)',
                borderRadius: '10px',
                padding: '6px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
                cursor: 'pointer',
              }}
            >
              <div style={{ width: '28px', height: '28px', borderRadius: '6px', background: 'var(--ez-hue-blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ez-color-primary)' }}>
                <Building size={14} />
              </div>
              <div>
                <div style={{ fontSize: '10px', color: '#94A3B8', fontWeight: 600, lineHeight: 1 }}>Proyek</div>
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                  <span>{activeProject.name}</span>
                  <ChevronDown size={14} color="#94A3B8" />
                </div>
              </div>
            </div>
            {isProjectMenuOpen && (
              <>
                <div
                  onClick={() => setIsProjectMenuOpen(false)}
                  style={{ position: 'fixed', inset: 0, zIndex: 40 }}
                />
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    left: 0,
                    minWidth: '260px',
                    maxHeight: '320px',
                    overflowY: 'auto',
                    background: 'var(--ez-color-surface)',
                    border: '1px solid var(--ez-color-border-line)',
                    borderRadius: '12px',
                    boxShadow: '0 16px 40px rgba(15,23,42,0.16)',
                    padding: '6px',
                    zIndex: 41,
                  }}
                >
                  {contextProjects.length === 0 && (
                    <div style={{ padding: '10px 12px', fontSize: '12.5px', color: 'var(--ez-color-text-muted)' }}>
                      Belum ada proyek
                    </div>
                  )}
                  {contextProjects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setSelectedProjectId(p.id);
                        setIsProjectMenuOpen(false);
                      }}
                      style={{
                        display: 'flex',
                        width: '100%',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: p.id === activeProject.id ? 'var(--ez-hue-blue-bg)' : 'transparent',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span>
                        <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{p.name}</span>
                        <span style={{ display: 'block', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>{p.projectNumber || p.id}</span>
                      </span>
                      {p.id === activeProject.id && <Check size={14} color="var(--ez-color-primary)" />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Pemilih Periode dihapus (audit F-LP-01): kontrol palsu tanpa fungsi. */}
        </div>

        {/* Right: Export PDF & Export Excel Buttons */}
        <div className="lap-export-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            onClick={() => setIsExportPackageModalOpen(true)}
            disabled={!hasRealProject}
            title={hasRealProject ? 'Buka menu ekspor paket lengkap (preset + pilihan lembar kerja)' : 'Pilih proyek terlebih dahulu'}
            style={{
              height: '38px',
              padding: '0 16px',
              borderRadius: '10px',
              background: hasRealProject ? 'var(--ez-color-primary)' : 'var(--ez-color-surface-tertiary)',
              border: '1px solid transparent',
              color: hasRealProject ? '#FFFFFF' : 'var(--ez-color-text-faint)',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: hasRealProject ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
              transition: 'all 0.15s ease',
            }}
          >
            <Package size={14} />
            <span>Ekspor Paket Lengkap</span>
          </button>

          <button
            onClick={handleExportPdf}
            disabled={isExportingPdf || !hasRealProject}
            title={hasRealProject ? 'Ekspor laporan PDF' : 'Pilih proyek terlebih dahulu'}
            style={{
              height: '38px',
              padding: '0 16px',
              borderRadius: '10px',
              background: isExportingPdf ? 'var(--ez-color-surface-tertiary)' : 'var(--ez-color-surface)',
              border: '1px solid var(--ez-color-border-line)',
              color: isExportingPdf ? 'var(--ez-color-text-faint)' : 'var(--ez-color-text-body)',
              fontSize: '12.5px',
              fontWeight: 600,
              cursor: isExportingPdf ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              if (!isExportingPdf) e.currentTarget.style.borderColor = 'var(--ez-color-border)';
            }}
            onMouseLeave={(e) => {
              if (!isExportingPdf) e.currentTarget.style.borderColor = 'var(--ez-color-border)';
            }}
          >
            {isExportingPdf ? (
              <>
                <Loader2 size={14} color="var(--ez-hue-blue-text)" className="animate-spin" />
                <span>Membuat PDF...</span>
              </>
            ) : (
              <>
                <Upload size={14} color="var(--ez-hue-blue-text)" />
                <span>Export PDF</span>
              </>
            )}
          </button>

          <button
            ref={excelButtonRef}
            onClick={handleExportExcel}
            disabled={!hasRealProject}
            title={hasRealProject ? 'Ekspor laporan Excel' : 'Pilih proyek terlebih dahulu'}
            style={{
              height: '38px',
              padding: '0 18px',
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
              boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
              transition: 'background 0.15s ease',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ez-color-primary-hover)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--ez-color-primary)')}
          >
            <FileSpreadsheet size={15} />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* =========================================================================
          4. MAIN TWO-COLUMN LAYOUT: REPORT CONTENT (LEFT) + INFO/SETTINGS (RIGHT)
         ========================================================================= */}
      <div
        className="lap-main-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 330px',
          gap: '20px',
          alignItems: 'start',
        }}
      >
        {/* =====================================================================
            LEFT MAIN COLUMN: DYNAMIC TABS (REKAPITULASI, BOQ, AHSP, KURVA S, JADWAL)
           ===================================================================== */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          
          {/* ===================================================================
              TAB 1: REKAPITULASI (DEFAULT)
             =================================================================== */}
          {activeTab === 'rekapitulasi' && (
            <>
              {/* 4 TOP KPI CARDS */}
              <div
                className="lap-kpi-row"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: '16px',
                }}
              >
                {/* Card 1: Total Nilai RAB */}
                <div className="ez-stat"
                  style={{
                    background: 'var(--ez-stat-mint)',
                    borderRadius: 'var(--ez-radius-card)',
                    padding: '20px',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)' }}>Total Biaya Langsung RAB</span>
                    <div style={{ fontSize: laporanSummary.totalRabValue === null ? '15px' : '20px', fontWeight: 800, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
                      {laporanSummary.totalRabValue === null
                        ? 'Belum dapat dihitung'
                        : formatCurrencyIDR(laporanSummary.totalRabValue)}
                    </div>
                    <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)' }}>
                      {laporanSummary.rabTotalState === 'EMPTY'
                        ? 'Belum ada item RAB'
                        : laporanSummary.rabTotalState === 'UNPRICED'
                          ? `${laporanSummary.totalItems} item belum memiliki harga`
                          : laporanSummary.rabTotalState === 'PARTIAL'
                            ? `dari ${laporanSummary.pricedItemCount} dari ${laporanSummary.totalItems} item berharga`
                            : `Terakumulasi ${laporanSummary.categoryCount} kategori · sebelum overhead, profit & pajak`}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: 'var(--ez-color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ez-color-primary)' }}>
                      <FileText size={18} />
                    </div>
                    <svg viewBox="0 0 50 25" style={{ width: '50px', height: '25px', opacity: 0.7 }}>
                      <path d="M 0 20 Q 15 10, 30 18 T 50 8" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
                    </svg>
                  </div>
                </div>

                {/* Card 2: Total Item Pekerjaan */}
                <div className="ez-stat"
                  style={{
                    background: 'var(--ez-stat-sky)',
                    borderRadius: 'var(--ez-radius-card)',
                    padding: '20px',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)' }}>Total Item Pekerjaan</span>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
                      {laporanSummary.totalItems === 0 ? '—' : `${laporanSummary.totalItems} Item`}
                    </div>
                    <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)' }}>
                      {laporanSummary.totalItems === 0
                        ? 'Belum ada data'
                        : `${laporanSummary.categoryCount} Kategori aktif`}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: 'var(--ez-color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ez-color-primary)' }}>
                      <Layers size={18} />
                    </div>
                    <svg viewBox="0 0 50 25" style={{ width: '50px', height: '25px', opacity: 0.7 }}>
                      <path d="M 0 18 Q 15 22, 30 12 T 50 15" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
                    </svg>
                  </div>
                </div>

                {/* Card 3: Total Volume */}
                <div className="ez-stat"
                  style={{
                    background: 'var(--ez-stat-cyan)',
                    borderRadius: 'var(--ez-radius-card)',
                    padding: '20px',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)' }}>Total Volume</span>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
                      {laporanSummary.volumeItemCount === 0 ? (
                        '—'
                      ) : (
                        <>
                          {laporanSummary.totalVolume.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                          <span style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.85)' }}>{laporanSummary.dominantVolumeUnit}</span>
                        </>
                      )}
                    </div>
                    <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.8)' }}>
                      {laporanSummary.volumeItemCount === 0
                        ? 'Belum ada volume tercatat'
                        : [
                            laporanSummary.missingVolumeCount > 0
                              ? `dari ${laporanSummary.volumeItemCount} dari ${laporanSummary.totalItems} item`
                              : 'Akumulasi volume pekerjaan',
                            laporanSummary.otherUnitItemCount > 0
                              ? `${laporanSummary.otherUnitItemCount} item satuan lain tidak dijumlahkan`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: 'var(--ez-color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ez-color-primary)' }}>
                      <Activity size={18} />
                    </div>
                    <svg viewBox="0 0 50 25" style={{ width: '50px', height: '25px', opacity: 0.7 }}>
                      <path d="M 0 22 Q 20 8, 35 18 T 50 10" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
                    </svg>
                  </div>
                </div>

                {/* Card 4: Progress */}
                <div className="ez-stat"
                  style={{
                    background: 'var(--ez-stat-indigo)',
                    borderRadius: 'var(--ez-radius-card)',
                    padding: '20px',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'rgba(255, 255, 255, 0.88)' }}>Progress</span>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
                      {laporanSummary.progressPercent === null
                        ? '—'
                        : `${laporanSummary.progressPercent.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`}
                    </div>
                    <span style={{ fontSize: '11px', color: 'rgba(255, 255, 255, 0.85)', fontWeight: 600 }}>
                      {laporanSummary.progressPercent === null
                        ? 'Belum ada data progress'
                        : laporanSummary.progressSource === 'SCHEDULE_TASKS'
                          ? `Dari ${laporanSummary.scheduleTaskCount} tugas jadwal`
                          : 'Progress tercatat proyek'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: 'var(--ez-color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#16A34A' }}>
                      <TrendingUp size={18} />
                    </div>
                    <svg viewBox="0 0 50 25" style={{ width: '50px', height: '25px', opacity: 0.7 }}>
                      <path d="M 0 15 Q 15 25, 30 10 T 50 20" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* REKAPITULASI ANGGARAN BIAYA CARD (TABLE + DONUT CHART) */}
              <div
                style={{
                  background: 'var(--ez-color-surface)',
                  borderRadius: '20px',
                  border: '1px solid #EEF2F7',
                  padding: '24px',
                  boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                  Rekapitulasi Anggaran Biaya
                </h3>

                <div className="ezrab-lap-donut-grid" style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: '24px', alignItems: 'center' }}>
                  {/* Left: Summary Table */}
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                      <thead>
                        <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                          <th style={{ padding: '8px 10px', textAlign: 'center', width: '36px' }}>No</th>
                          <th style={{ padding: '8px 10px', textAlign: 'left' }}>Uraian</th>
                          <th style={{ padding: '8px 10px', textAlign: 'right', width: '120px' }}>Nilai (Rp)</th>
                          <th style={{ padding: '8px 10px', textAlign: 'right', width: '80px' }}>Persentase</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rekapCategories.map((cat) => {
                          const pct = totalRekapValue > 0 && cat.pricedCount > 0 ? ((cat.value / totalRekapValue) * 100).toFixed(2) : null;
                          return (
                            <tr key={cat.no} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                              <td style={{ padding: '6px 10px', textAlign: 'center', color: '#94A3B8' }}>{cat.no}</td>
                              <td style={{ padding: '6px 10px', fontWeight: 500, color: 'var(--ez-color-text-primary)' }}>{cat.name}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-primary)' }}>{cat.pricedCount === 0 ? 'Harga belum diisi' : cat.value.toLocaleString('id-ID')}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>{pct === null ? '—' : `${pct}%`}</td>
                            </tr>
                          );
                        })}
                        {/* Total Row — biaya langsung (jumlah item berharga) */}
                        <tr style={{ borderTop: '2px solid var(--ez-color-text-primary)', fontWeight: 800, background: 'var(--ez-color-surface-secondary)' }}>
                          <td colSpan={2} style={{ padding: '10px', textAlign: 'left' }}>Total Biaya Langsung</td>
                          <td style={{ padding: '10px', textAlign: 'right', color: 'var(--ez-color-primary)' }}>{laporanSummary.pricedItemCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(totalRekapValue)}</td>
                          <td style={{ padding: '10px', textAlign: 'right', color: 'var(--ez-color-primary)' }}>{totalRekapValue > 0 ? '100,00%' : '—'}</td>
                        </tr>
                        {/* Tangga ringkasan biaya proyek (X-08): overhead, profit,
                            subtotal, pajak, grand total — dari costSummary proyek
                            yang terverifikasi cocok dengan item-item ini. */}
                        {summaryMatchesItems && projectSummary && (
                          <>
                            <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                              <td colSpan={2} style={{ padding: '6px 10px', color: 'var(--ez-color-text-muted)' }}>Overhead ({projectSummary.overheadPercent}%)</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right' }}>{formatCurrencyIDR(projectSummary.overheadAmount)}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>—</td>
                            </tr>
                            <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                              <td colSpan={2} style={{ padding: '6px 10px', color: 'var(--ez-color-text-muted)' }}>Profit ({projectSummary.profitPercent}%)</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right' }}>{formatCurrencyIDR(projectSummary.profitAmount)}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>—</td>
                            </tr>
                            <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)', fontWeight: 600 }}>
                              <td colSpan={2} style={{ padding: '6px 10px' }}>Subtotal sebelum Pajak</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right' }}>{formatCurrencyIDR(projectSummary.subtotalBeforeTax)}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>—</td>
                            </tr>
                            <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                              <td colSpan={2} style={{ padding: '6px 10px', color: 'var(--ez-color-text-muted)' }}>PPN ({projectSummary.taxPercent}%)</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right' }}>{formatCurrencyIDR(projectSummary.taxAmount)}</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>—</td>
                            </tr>
                            <tr style={{ borderTop: '2px solid var(--ez-color-text-primary)', fontWeight: 800, background: 'var(--ez-hue-blue-bg)' }}>
                              <td colSpan={2} style={{ padding: '10px', textAlign: 'left' }}>Total Anggaran (Grand Total)</td>
                              <td style={{ padding: '10px', textAlign: 'right', color: 'var(--ez-color-primary)' }}>{formatCurrencyIDR(projectSummary.grandTotal)}</td>
                              <td style={{ padding: '10px', textAlign: 'right', color: 'var(--ez-color-primary)' }}>—</td>
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Right: Donut Chart + Legend */}
                  <div className="ezrab-lap-donut-row" style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
                    {/* SVG Donut Chart */}
                    <div style={{ position: 'relative', width: '130px', height: '130px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <svg viewBox="0 0 36 36" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
                        <path
                          stroke="var(--ez-color-surface-tertiary)"
                          strokeWidth="3.8"
                          fill="none"
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                        />
                        <path
                          stroke="#2563EB"
                          strokeDasharray={totalRekapValue > 0 ? '100, 100' : '0, 100'}
                          strokeWidth="3.8"
                          strokeLinecap="round"
                          fill="none"
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                        />
                      </svg>
                      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                        <span style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', lineHeight: 1 }}>{totalRekapValue > 0 ? '100%' : '—'}</span>
                        <span style={{ fontSize: '9px', color: '#94A3B8', marginTop: '2px' }}>Total Anggaran</span>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--ez-color-primary)' }}>{laporanSummary.pricedItemCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(grandTotalValue)}</span>
                      </div>
                    </div>

                    {/* Categories Legend List */}
                    <div className="ezrab-lap-legend" style={{ display: 'flex', flexDirection: 'column', gap: '4px', flexGrow: 1, fontSize: '11px' }}>
                      {rekapCategories.slice(0, 6).map((cat) => {
                        const pct = totalRekapValue > 0 && cat.pricedCount > 0 ? ((cat.value / totalRekapValue) * 100).toFixed(2) : null;
                        return (
                          <div key={cat.no} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                              <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: cat.color, flexShrink: 0 }} />
                              <span style={{ color: 'var(--ez-color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cat.name}</span>
                            </div>
                            <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)', flexShrink: 0 }}>{pct === null ? '—' : `${pct}%`}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                </div>
              </div>

              {/* DETAIL REKAPITULASI TABLE */}
              <div
                style={{
                  background: 'var(--ez-color-surface)',
                  borderRadius: '20px',
                  border: '1px solid #EEF2F7',
                  padding: '24px',
                  boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                    Detail Rekapitulasi
                  </h3>
                  <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8' }}>
                    <MoreVertical size={16} />
                  </button>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                        <th style={{ padding: '8px 10px', textAlign: 'center', width: '36px' }}>No</th>
                        <th style={{ padding: '8px 10px', textAlign: 'left', width: '80px' }}>Kode</th>
                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Uraian Pekerjaan</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right', width: '90px' }}>Volume</th>
                        <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>Satuan</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right', width: '120px' }}>Harga Satuan (Rp)</th>
                        <th style={{ padding: '8px 12px', textAlign: 'right', width: '130px' }}>Jumlah (Rp)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* Grup kategori + item ASLI dari data RAB proyek (boqData).
                          Sebelumnya tabel ini berisi baris contoh hardcode
                          (Pembersihan lahan dst. + subtotal Rp 10.500.000)
                          yang tampil sebagai fakta untuk semua proyek. */}
                      {boqData.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ padding: '16px 12px', textAlign: 'center', color: 'var(--ez-color-text-muted)', fontStyle: 'italic' }}>
                            Belum ada item RAB pada proyek ini.
                          </td>
                        </tr>
                      ) : (
                        boqData.map((group) => {
                          const toggleKey = `detail-${group.categoryName}`;
                          const isOpen = expandedCategories[toggleKey] ?? false;
                          const groupPricedCount = group.items.filter((it: any) => it.amount !== null && it.amount !== undefined).length;
                          const groupTotal = group.items.reduce((s: number, it: any) => s + (it.amount ?? 0), 0);
                          return (
                            <React.Fragment key={toggleKey}>
                              <tr style={{ background: 'var(--ez-hue-blue-bg)', borderTop: '1px solid var(--ez-hue-blue-bg-deep)', borderBottom: '1px solid var(--ez-hue-blue-bg-deep)' }}>
                                <td style={{ textAlign: 'center', padding: '6px' }}>
                                  <button
                                    onClick={() => toggleCategory(toggleKey)}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ez-color-primary)', padding: 0 }}
                                  >
                                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                </td>
                                <td style={{ fontWeight: 800, color: 'var(--ez-color-primary)', padding: '6px 10px' }}>{group.categoryCode}.</td>
                                <td colSpan={5} style={{ fontWeight: 800, color: 'var(--ez-color-primary)', padding: '6px 12px' }}>
                                  {group.categoryName}
                                </td>
                              </tr>

                              {isOpen && (
                                <>
                                  {group.items.map((item: any, idx: number) => (
                                    <tr key={`${toggleKey}-${idx}`} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                                      <td style={{ textAlign: 'center', color: '#94A3B8', padding: '8px' }}>{idx + 1}</td>
                                      <td style={{ color: 'var(--ez-color-primary)', fontWeight: 600, padding: '8px 10px' }}>{item.no}</td>
                                      <td style={{ fontWeight: 500, color: 'var(--ez-color-text-primary)', padding: '8px 12px' }}>{item.desc}</td>
                                      <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '8px 10px' }}>
                                        {typeof item.vol === 'number' && Number.isFinite(item.vol)
                                          ? item.vol.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                                          : '—'}
                                      </td>
                                      <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '8px 10px' }}>{item.unit}</td>
                                      <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '8px 10px' }}>{formatPriceCell(item.price)}</td>
                                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '8px 12px' }}>{formatPriceCell(item.amount)}</td>
                                    </tr>
                                  ))}
                                  {/* Subtotal Category — jumlah amount berharga grup ini */}
                                  <tr style={{ background: 'var(--ez-color-surface-secondary)', fontWeight: 700 }}>
                                    <td colSpan={6} style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--ez-color-text-primary)' }}>
                                      Total {group.categoryName}
                                    </td>
                                    <td style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--ez-color-primary)' }}>
                                      {groupPricedCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(groupTotal)}
                                    </td>
                                  </tr>
                                </>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* ===================================================================
              TAB 2: BOQ (BILL OF QUANTITY)
             =================================================================== */}
          {activeTab === 'boq' && (
            <div
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF2F7',
                padding: '24px',
                boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              {/* Header BOQ */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                    Bill of Quantity (BOQ)
                  </h3>
                  <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', margin: 0 }}>
                    Daftar kuantitas pekerjaan terstruktur berdasarkan perhitungan RAB dan QTO terverifikasi.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-primary)', background: 'var(--ez-hue-blue-bg)', padding: '4px 10px', borderRadius: '8px', border: '1px solid var(--ez-hue-blue-bg-deep)' }}>
                    Formula: Volume × Harga Satuan
                  </span>
                </div>
              </div>

              {/* BOQ Summary Pill Bar */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
                <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '12px 16px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Total Akumulasi BOQ</div>
                  <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', marginTop: '2px' }}>
                    {laporanSummary.totalItems === 0 ? '—' : laporanSummary.pricedItemCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(totalBoqAmount)}
                  </div>
                </div>

                <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '12px 16px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Kategori Pekerjaan</div>
                  <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-primary)', marginTop: '2px' }}>
                    {laporanSummary.categoryCount === 0 ? '—' : `${laporanSummary.categoryCount} Kategori`}
                  </div>
                </div>

                <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '12px 16px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Total Item Pekerjaan</div>
                  <div style={{ fontSize: '18px', fontWeight: 800, color: '#10B981', marginTop: '2px' }}>
                    {laporanSummary.totalItems === 0 ? '—' : `${laporanSummary.totalItems} Item Rinci`}
                  </div>
                </div>
              </div>

              {/* BOQ Table */}
              <div style={{ overflowX: 'auto', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-slate)', fontWeight: 700 }}>
                      <th style={{ padding: '10px 12px', textAlign: 'center', width: '50px' }}>No</th>
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '90px' }}>Kode</th>
                      <th style={{ padding: '10px 14px', textAlign: 'left' }}>Uraian Pekerjaan</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right', width: '90px' }}>Volume</th>
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '60px' }}>Satuan</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right', width: '130px' }}>Harga Satuan (Rp)</th>
                      <th style={{ padding: '10px 14px', textAlign: 'right', width: '140px' }}>Jumlah (Rp)</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right', width: '80px' }}>Bobot (%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {boqData.map((catGroup) => {
                      const catTotal = catGroup.items.reduce((s, it) => s + (it.amount ?? 0), 0);
                      const catPricedCount = catGroup.items.filter((it) => it.amount !== null && it.amount !== undefined).length;
                      const catBobot = totalBoqAmount > 0 && catPricedCount > 0 ? ((catTotal / totalBoqAmount) * 100).toFixed(2) : null;
                      const isExpanded = expandedCategories[`cat-${catGroup.categoryCode}`] ?? true;

                      return (
                        <React.Fragment key={catGroup.categoryCode}>
                          {/* Category Header Bar */}
                          <tr style={{ background: 'var(--ez-hue-blue-bg)', borderTop: '1px solid var(--ez-hue-blue-bg-deep)', borderBottom: '1px solid var(--ez-hue-blue-bg-deep)' }}>
                            <td style={{ textAlign: 'center', padding: '8px' }}>
                              <button
                                onClick={() => toggleCategory(`cat-${catGroup.categoryCode}`)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ez-color-primary)', padding: 0 }}
                              >
                                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                              </button>
                            </td>
                            <td style={{ fontWeight: 800, color: 'var(--ez-color-primary)', padding: '8px 12px' }}>{catGroup.categoryCode}.</td>
                            <td colSpan={4} style={{ fontWeight: 800, color: 'var(--ez-color-primary)', padding: '8px 14px' }}>
                              {catGroup.categoryName}
                            </td>
                            <td style={{ textAlign: 'right', fontWeight: 800, color: 'var(--ez-color-primary)', padding: '8px 14px' }}>
                              {catPricedCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(catTotal)}
                            </td>
                            <td style={{ textAlign: 'right', fontWeight: 800, color: 'var(--ez-color-primary)', padding: '8px 12px' }}>
                              {catBobot === null ? '—' : `${catBobot}%`}
                            </td>
                          </tr>

                          {/* Category Items */}
                          {isExpanded &&
                            catGroup.items.map((item, idx) => {
                              const itemBobot = totalBoqAmount > 0 && item.amount !== null && item.amount !== undefined ? ((item.amount / totalBoqAmount) * 100).toFixed(2) : null;
                              return (
                                <tr key={item.no} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                                  <td style={{ textAlign: 'center', color: '#94A3B8', padding: '8px' }}>{idx + 1}</td>
                                  <td style={{ color: 'var(--ez-color-primary)', fontWeight: 600, padding: '8px 12px' }}>{item.no}</td>
                                  <td style={{ fontWeight: 500, color: 'var(--ez-color-text-primary)', padding: '8px 14px' }}>{item.desc}</td>
                                  <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '8px 12px' }}>{item.vol.toLocaleString('id-ID')}</td>
                                  <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '8px 10px' }}>{item.unit}</td>
                                  <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '8px 12px' }}>{formatPriceCell(item.price)}</td>
                                  <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '8px 14px' }}>{formatPriceCell(item.amount)}</td>
                                  <td style={{ textAlign: 'right', color: 'var(--ez-color-text-muted)', padding: '8px 12px' }}>{itemBobot === null ? '—' : `${itemBobot}%`}</td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}

                    {/* BOQ Total Row */}
                    <tr style={{ borderTop: '2px solid var(--ez-color-text-primary)', fontWeight: 800, background: 'var(--ez-color-surface-secondary)' }}>
                      <td colSpan={3} style={{ padding: '12px 14px', textAlign: 'left', fontSize: '13px' }}>
                        TOTAL BILL OF QUANTITY (BOQ)
                      </td>
                      <td colSpan={3} style={{ textAlign: 'right', color: 'var(--ez-color-text-muted)', padding: '12px 14px' }}>
                        Akumulasi Keseluruhan
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', color: 'var(--ez-color-primary)', fontSize: '13px' }}>
                        {laporanSummary.pricedItemCount === 0 ? 'Harga belum diisi' : formatCurrencyIDR(totalBoqAmount)}
                      </td>
                      <td style={{ padding: '12px 12px', textAlign: 'right', color: 'var(--ez-color-primary)', fontSize: '13px' }}>
                        {totalBoqAmount > 0 ? '100,00%' : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ===================================================================
              TAB 3: ANALISA HARGA SATUAN (AHSP 2026)
             =================================================================== */}
          {activeTab === 'ahsp' && (
            <div
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF2F7',
                padding: '24px',
                boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              {/* Header AHSP */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                      Analisa Harga Satuan Pekerjaan (AHSP)
                    </h3>
                    <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-hue-green-text-bright)', background: 'var(--ez-hue-green-bg-deep)', border: '1px solid var(--ez-hue-green-border)', padding: '2px 8px', borderRadius: '6px' }}>
                      {activeAhsp.regulationSource || 'Permen PUPR Standar'}
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-primary)', background: 'var(--ez-hue-blue-bg)', border: '1px solid var(--ez-hue-blue-border)', padding: '2px 8px', borderRadius: '6px' }}>
                      {allAhspItems.length} Item Tersedia
                    </span>
                  </div>
                  <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', margin: '4px 0 0 0' }}>
                    Rincian koefisien bahan, upah tenaga kerja, dan peralatan dengan kalkulasi transparan dan akurat.
                  </p>
                </div>

                {/* Search Bar */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '260px' }}>
                  <div style={{ position: 'relative', width: '100%' }}>
                    <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="text"
                      placeholder="Cari kode atau uraian AHSP..."
                      value={ahspSearch}
                      onChange={(e) => {
                        setAhspSearch(e.target.value);
                        setSelectedAhspIndex(0);
                      }}
                      style={{
                        width: '100%',
                        padding: '8px 12px 8px 32px',
                        borderRadius: '10px',
                        border: '1px solid var(--ez-hue-slate-border)',
                        fontSize: '12px',
                        outline: 'none',
                        background: 'var(--ez-color-surface-secondary)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Category Filter Pills */}
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
                {ahspCategories.map((cat) => {
                  const isCatSelected = selectedAhspCategory === cat;
                  return (
                    <button
                      key={cat}
                      onClick={() => {
                        setSelectedAhspCategory(cat);
                        setSelectedAhspIndex(0);
                      }}
                      style={{
                        padding: '5px 12px',
                        borderRadius: '20px',
                        fontSize: '11.5px',
                        fontWeight: isCatSelected ? 700 : 500,
                        background: isCatSelected ? 'var(--ez-color-primary)' : 'var(--ez-color-surface-tertiary)',
                        color: isCatSelected ? '#ffffff' : 'var(--ez-color-text-slate)',
                        border: 'none',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {/* AHSP Item Selector Carousel / Tabs */}
              <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '6px' }}>
                {filteredAhspList.length === 0 ? (
                  <div style={{ padding: '12px', fontSize: '12px', color: 'var(--ez-color-text-muted)', fontStyle: 'italic' }}>
                    Tidak ada analisa harga satuan yang cocok dengan pencarian "{ahspSearch}".
                  </div>
                ) : (
                  filteredAhspList.slice(0, 40).map((item, idx) => {
                    const isSelected = selectedAhspIndex === idx;
                    return (
                      <button
                        key={item.id || item.code}
                        onClick={() => setSelectedAhspIndex(idx)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '10px',
                          background: isSelected ? 'var(--ez-color-primary)' : 'var(--ez-color-surface-secondary)',
                          color: isSelected ? '#ffffff' : 'var(--ez-color-text-body)',
                          border: isSelected ? '1px solid var(--ez-color-primary)' : '1px solid var(--ez-color-border-line)',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          whiteSpace: 'nowrap',
                          transition: 'all 0.15s ease',
                          flexShrink: 0,
                        }}
                      >
                        <span>{item.code}</span>
                        <span style={{ opacity: isSelected ? 0.9 : 0.6, fontSize: '11px', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.name}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Active Selected Item Header Banner */}
              <div
                style={{
                  background: 'var(--ez-color-surface-secondary)',
                  border: '1px solid var(--ez-hue-blue-bg-deep)',
                  borderRadius: '14px',
                  padding: '16px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px',
                }}
              >
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-primary)' }}>KODE: {activeAhsp.code} • SATUAN: {activeAhsp.unit}</div>
                  <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)', marginTop: '2px' }}>
                    {activeAhsp.name}
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>Total Harga Satuan Pekerjaan (HSP)</div>
                  <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ez-color-primary)' }}>
                    {formatCurrencyIDR(grandHsp)}
                  </div>
                </div>
              </div>

              {/* 3 Sub-Tables: Material (A), Labor (B), Equipment (C) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                
                {/* 1. MATERIAL SECTION */}
                {activeAhsp.materials.length > 0 ? (
                  <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', overflow: 'hidden' }}>
                    <div style={{ background: 'var(--ez-color-surface-secondary)', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-border-line)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '12.5px', color: 'var(--ez-color-text-primary)' }}>
                        <Package size={14} color="var(--ez-hue-blue-text)" />
                        <span>A. KEBUTUHAN BAHAN / MATERIAL</span>
                      </div>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-primary)' }}>
                        Subtotal: {formatCurrencyIDR(matSum)}
                      </span>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                          <th style={{ padding: '8px 12px', textAlign: 'left', width: '80px' }}>Kode</th>
                          <th style={{ padding: '8px 12px', textAlign: 'left' }}>Uraian Bahan</th>
                          <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>Satuan</th>
                          <th style={{ padding: '8px 10px', textAlign: 'right', width: '90px' }}>Koefisien</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '120px' }}>Harga Dasar (Rp)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '130px' }}>Subtotal (Rp)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeAhsp.materials.map((m) => (
                          <tr key={m.code} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                            <td style={{ color: 'var(--ez-color-primary)', fontWeight: 600, padding: '7px 12px' }}>{m.code}</td>
                            <td style={{ fontWeight: 500, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{m.name}</td>
                            <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '7px 10px' }}>{m.unit}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 10px' }}>{m.coeff.toFixed(3)}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(m.price)}</td>
                            <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(m.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ border: '1px dashed var(--ez-hue-slate-border)', borderRadius: '10px', padding: '10px 16px', background: 'var(--ez-color-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Package size={14} color="#94A3B8" />
                      <span><strong>A. Kebutuhan Bahan / Material:</strong> Tidak membutuhkan material langsung (pekerjaan berbasis jasa/tenaga/alat).</span>
                    </div>
                    <span style={{ fontWeight: 600, color: '#94A3B8' }}>Rp 0</span>
                  </div>
                )}

                {/* 2. LABOR SECTION */}
                {activeAhsp.labors.length > 0 ? (
                  <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', overflow: 'hidden' }}>
                    <div style={{ background: 'var(--ez-color-surface-secondary)', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-border-line)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '12.5px', color: 'var(--ez-color-text-primary)' }}>
                        <HardHat size={14} color="#F59E0B" />
                        <span>B. KEBUTUHAN TENAGA KERJA / UPAH</span>
                      </div>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#F59E0B' }}>
                        Subtotal: {formatCurrencyIDR(labSum)}
                      </span>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                          <th style={{ padding: '8px 12px', textAlign: 'left', width: '80px' }}>Kode</th>
                          <th style={{ padding: '8px 12px', textAlign: 'left' }}>Jenis Tenaga</th>
                          <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>Satuan</th>
                          <th style={{ padding: '8px 10px', textAlign: 'right', width: '90px' }}>Koefisien</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '120px' }}>Upah Standar (Rp)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '130px' }}>Subtotal (Rp)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeAhsp.labors.map((l) => (
                          <tr key={l.code} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                            <td style={{ color: '#F59E0B', fontWeight: 600, padding: '7px 12px' }}>{l.code}</td>
                            <td style={{ fontWeight: 500, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{l.name}</td>
                            <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '7px 10px' }}>{l.unit}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 10px' }}>{l.coeff.toFixed(3)}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(l.price)}</td>
                            <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(l.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ border: '1px dashed var(--ez-hue-slate-border)', borderRadius: '10px', padding: '10px 16px', background: 'var(--ez-color-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <HardHat size={14} color="#94A3B8" />
                      <span><strong>B. Kebutuhan Tenaga Kerja:</strong> Menggunakan pengadaan langsung/otomatisasi pabrik.</span>
                    </div>
                    <span style={{ fontWeight: 600, color: '#94A3B8' }}>Rp 0</span>
                  </div>
                )}

                {/* 3. EQUIPMENT SECTION */}
                {activeAhsp.equipments.length > 0 ? (
                  <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', overflow: 'hidden' }}>
                    <div style={{ background: 'var(--ez-color-surface-secondary)', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-border-line)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '12.5px', color: 'var(--ez-color-text-primary)' }}>
                        <Truck size={14} color="#10B981" />
                        <span>C. KEBUTUHAN PERALATAN</span>
                      </div>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#10B981' }}>
                        Subtotal: {formatCurrencyIDR(eqSum)}
                      </span>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                          <th style={{ padding: '8px 12px', textAlign: 'left', width: '80px' }}>Kode</th>
                          <th style={{ padding: '8px 12px', textAlign: 'left' }}>Nama Alat</th>
                          <th style={{ padding: '8px 10px', textAlign: 'center', width: '60px' }}>Satuan</th>
                          <th style={{ padding: '8px 10px', textAlign: 'right', width: '90px' }}>Koefisien</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '120px' }}>Harga Sewa (Rp)</th>
                          <th style={{ padding: '8px 12px', textAlign: 'right', width: '130px' }}>Subtotal (Rp)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeAhsp.equipments.map((e) => (
                          <tr key={e.code} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                            <td style={{ color: '#10B981', fontWeight: 600, padding: '7px 12px' }}>{e.code}</td>
                            <td style={{ fontWeight: 500, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{e.name}</td>
                            <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '7px 10px' }}>{e.unit}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 10px' }}>{e.coeff.toFixed(3)}</td>
                            <td style={{ textAlign: 'right', color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(e.price)}</td>
                            <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '7px 12px' }}>{formatPriceCell(e.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ border: '1px dashed var(--ez-hue-slate-border)', borderRadius: '10px', padding: '10px 16px', background: 'var(--ez-color-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Truck size={14} color="#94A3B8" />
                      <span><strong>C. Kebutuhan Peralatan:</strong> Dikerjakan secara manual menggunakan perkakas standar tukang (tanpa sewa alat berat).</span>
                    </div>
                    <span style={{ fontWeight: 600, color: '#94A3B8' }}>Rp 0</span>
                  </div>
                )}

                {/* Final Recapitulation Calculation Box */}
                <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Jumlah Biaya Langsung (A + B + C)</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatCurrencyIDR(baseHsp)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Overhead & Profit ({activeAhsp.overheadPct}%)</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatCurrencyIDR(overheadVal)}</span>
                  </div>
                  <div style={{ borderTop: '1px solid var(--ez-hue-slate-border)', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: 800 }}>
                    <span style={{ color: 'var(--ez-color-text-primary)' }}>Total Harga Satuan Pekerjaan (Dibulatkan)</span>
                    <span style={{ color: 'var(--ez-color-primary)' }}>{formatCurrencyIDR(grandHsp)}</span>
                  </div>
                </div>

              </div>
            </div>
          )}

          {/* ===================================================================
              TAB 4: KURVA S (S-CURVE TIMELINE & PROGRESS)
             =================================================================== */}
          {activeTab === 'kurva-s' && (
            <div
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF2F7',
                padding: '24px',
                boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              {/* Header Kurva S */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                    Kurva S Rencana Progres
                  </h3>
                  <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', margin: 0 }}>
                    {laporanKurvaS.hasActuals
                      ? 'Kurva rencana diturunkan dari tugas jadwal tersimpan: bobot tiap tugas didistribusikan pada rentang minggunya. Kurva realisasi dan deviasi dihitung dari laporan progres mingguan yang dicatat pada proyek ini.'
                      : 'Kurva rencana diturunkan dari tugas jadwal tersimpan: bobot tiap tugas didistribusikan pada rentang minggunya. Seri realisasi dan deviasi dihitung dari laporan progres mingguan — catat laporan pertama lewat kontrol di bawah agar kurva realisasi mulai tergambar.'}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', color: 'var(--ez-color-primary)', fontWeight: 700 }}>
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'var(--ez-color-primary)' }} />
                    Rencana (%)
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', color: 'var(--ez-color-text-muted)', fontWeight: 700 }}>
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: laporanKurvaS.hasActuals ? '#10B981' : '#94A3B8' }} />
                    {laporanKurvaS.hasActuals ? 'Realisasi (%)' : 'Realisasi (%) — data mingguan belum tersedia'}
                  </span>
                </div>
              </div>

              {/* Kontrol pencatatan laporan progres mingguan — sumber seri
                  realisasi & deviasi. Snapshot membekukan progres aktual
                  TERKINI seluruh tugas sebagai laporan akhir minggu yang
                  dipilih; mencatat ulang minggu yang sama menimpa
                  (koreksi laporan). */}
              {laporanKurvaS.available && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '12px 16px' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>Laporan Progres Mingguan</span>
                  <select
                    value={reportWeek}
                    onChange={(e) => setReportWeek(Number(e.target.value))}
                    style={{ fontSize: '12.5px', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--ez-color-border-line)', background: 'var(--ez-color-surface)' }}
                  >
                    {/* Opsi pekan dari kurva bertanggal yang sama dengan grafik
                        (sebelumnya dari kurva konteks berlabuh hari ini). */}
                    {datedKurvaSData.map((p) => (
                      <option key={p.weekIndex} value={p.weekIndex}>{p.weekLabel}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleRecordProgress}
                    style={{ fontSize: '12.5px', fontWeight: 700, padding: '7px 14px', borderRadius: '8px', border: 'none', background: 'var(--ez-color-primary)', color: '#fff', cursor: 'pointer' }}
                  >
                    Catat Progres Saat Ini
                  </button>
                  <span style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                    {laporanKurvaS.hasActuals
                      ? `Realisasi tercatat sampai minggu ke-${laporanKurvaS.lastReportedWeek}. Perbarui progres tugas di menu Jadwal terlebih dahulu, lalu catat sebagai laporan minggu berjalan.`
                      : 'Membekukan progres aktual tugas saat ini sebagai laporan akhir minggu terpilih. Kerjakan ini setiap akhir minggu agar deviasi terbaca.'}
                  </span>
                </div>
              )}

              {/* D-06 (Audit Area D): Σ bobot ≠ 100% diperingatkan di tab ini
                  juga (Manajemen & Estimator sudah) — kurva berakhir di
                  Σ bobot jujur, bukan diam-diam dibaca sebagai 100%. */}
              {laporanKurvaS.available && Math.abs(derivedScheduleTasks.reduce((s, t) => s + (t.weightPercent || 0), 0) - 100) > 0.5 && (
                <div role="alert" style={{ background: 'var(--ez-hue-amber-bg)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: 'var(--ez-radius-control)', padding: '12px 16px', fontSize: '12.5px', color: 'var(--ez-hue-amber-text-dark)', lineHeight: 1.5 }}>
                  <strong>Total bobot tahapan {derivedScheduleTasks.reduce((s, t) => s + (t.weightPercent || 0), 0).toLocaleString('id-ID', { maximumFractionDigits: 2 })}% (belum 100%)</strong> —
                  kurva rencana berakhir di angka tersebut. Sesuaikan bobot tahapan di menu Jadwal agar total bobot menjadi 100%.
                </div>
              )}

              {/* Data Readiness Banner if Schedule Tasks incomplete */}
              {!kurvaSRequirement.isComplete && (
                <div
                  style={{
                    background: 'var(--ez-hue-amber-bg)',
                    border: '1px solid var(--ez-hue-amber-border)',
                    borderRadius: 'var(--ez-radius-control)',
                    padding: '14px 18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <AlertCircle size={20} color="var(--ez-hue-amber-text-deep)" />
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ez-hue-amber-text-dark)' }}>
                        Data Kurva S Belum Lengkap
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--ez-hue-amber-text)', marginTop: '2px' }}>
                        {kurvaSRequirement.message}
                      </div>
                    </div>
                  </div>
                  {onNavigateToTab && (
                    <button
                      onClick={() => onNavigateToTab('jadwal')}
                      style={{
                        background: '#D97706',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '6px 14px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Lengkapi di Jadwal Proyek
                    </button>
                  )}
                </div>
              )}

              {/* Data Tidak Tersedia — kurva rencana butuh tugas jadwal
                  tersimpan berbobot. Tanpa itu kurva TIDAK digambar
                  (tidak ada sintesis dari progres/seksi RAB). */}
              {!laporanKurvaS.available && (
                <div
                  style={{
                    border: '1px dashed var(--ez-color-border-line)',
                    borderRadius: 'var(--ez-radius-control)',
                    padding: '28px 20px',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <TrendingUp size={28} color="var(--ez-color-text-muted)" />
                  <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                    Data Kurva S Tidak Tersedia
                  </div>
                  <div style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', maxWidth: '560px', lineHeight: 1.6 }}>
                    {laporanKurvaS.reason === 'NO_WEIGHTS'
                      ? 'Tugas jadwal tersimpan ditemukan, tetapi total bobot rencana (weight %) masih nol. Kurva rencana memerlukan bobot tiap tugas agar distribusi mingguan dapat dihitung dari data nyata.'
                      : 'Proyek ini belum memiliki tugas jadwal tersimpan dengan rentang minggu dan bobot, sehingga kurva rencana tidak dapat diturunkan dari data nyata. Kurva tidak digambar daripada mensintesis dari progres proyek atau urutan seksi RAB.'}
                  </div>
                  {onNavigateToTab && (
                    <button
                      onClick={() => onNavigateToTab('jadwal')}
                      style={{
                        background: 'var(--ez-color-primary)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '7px 16px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        marginTop: '4px',
                      }}
                    >
                      Lengkapi di Jadwal Proyek
                    </button>
                  )}
                </div>
              )}

              {laporanKurvaS.available && (
              <>
              {/* Summary Metric Cards for S-Curve — semua angka dari data
                  tersimpan: durasi & rencana dari tugas jadwal; realisasi
                  adalah SNAPSHOT progres terkini (bukan seri mingguan);
                  deviasi tidak dihitung tanpa riwayat realisasi mingguan. */}
              {(() => {
                const totalWeeksCount = sCurveWeeks.length;
                const lastPlanned = sCurveWeeks[sCurveWeeks.length - 1]?.planCum ?? 0;
                const currentProgress = laporanSummary.progressPercent;

                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                    <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '14px 16px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Total Durasi Proyek</div>
                      <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', marginTop: '2px' }}>
                        {totalWeeksCount} Minggu
                      </div>
                      <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>Berdasarkan rentang tugas jadwal tersimpan</div>
                    </div>

                    <div style={{ background: 'var(--ez-hue-blue-bg)', border: '1px solid var(--ez-hue-blue-bg-deep)', borderRadius: 'var(--ez-radius-control)', padding: '14px 16px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--ez-color-primary-hover)', fontWeight: 600 }}>Progres Rencana (Akhir Periode)</div>
                      <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-primary)', marginTop: '2px' }}>
                        {`${lastPlanned.toFixed(1)}%`}
                      </div>
                      <div style={{ fontSize: '11px', color: '#60A5FA', marginTop: '2px' }}>Kumulatif rencana minggu terakhir</div>
                    </div>

                    <div style={{ background: 'var(--ez-hue-emerald-bg)', border: '1px solid var(--ez-hue-green-border-deep)', borderRadius: 'var(--ez-radius-control)', padding: '14px 16px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--ez-hue-green-text)', fontWeight: 600 }}>Progres Realisasi Saat Ini</div>
                      <div style={{ fontSize: '18px', fontWeight: 800, color: '#10B981', marginTop: '2px' }}>
                        {currentProgress !== null ? `${currentProgress.toFixed(1)}%` : '—'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#34D399', marginTop: '2px' }}>
                        {currentProgress === null
                          ? 'Belum ada data progres aktual'
                          : laporanSummary.progressSource === 'SCHEDULE_TASKS'
                            ? 'Snapshot berbobot dari progres aktual tugas jadwal'
                            : 'Snapshot dari field progres proyek'}
                      </div>
                    </div>

                    <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)', padding: '14px 16px' }}>
                      <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Deviasi Rencana vs Realisasi</div>
                      {laporanKurvaS.hasActuals && laporanKurvaS.finalDev !== null ? (
                        <>
                          <div style={{ fontSize: '18px', fontWeight: 800, color: laporanKurvaS.finalDev >= 0 ? '#10B981' : '#D97706', marginTop: '2px' }}>
                            {`${laporanKurvaS.finalDev >= 0 ? '+' : ''}${laporanKurvaS.finalDev.toFixed(1)}%`}
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                            {`Pada minggu laporan terakhir (minggu ke-${laporanKurvaS.lastReportedWeek}) — ${laporanKurvaS.finalDev >= 0 ? 'di depan rencana' : 'di belakang rencana'}`}
                          </div>
                        </>
                      ) : (
                        <>
                          <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', marginTop: '2px' }}>
                            Belum dapat dihitung
                          </div>
                          <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                            Belum ada laporan progres mingguan tercatat pada proyek ini
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* S-Curve Interactive SVG Canvas */}
              <div
                style={{
                  background: 'linear-gradient(180deg, var(--ez-color-surface-secondary) 0%, var(--ez-color-surface) 100%)',
                  border: '1px solid var(--ez-color-border-line)',
                  borderRadius: '16px',
                  padding: '24px',
                  position: 'relative',
                }}
              >
                <style>{`
                  @keyframes lapkurva-draw { to { stroke-dashoffset: 0; } }
                  @keyframes lapkurva-pop {
                    0% { transform: scale(0); opacity: 0; }
                    70% { transform: scale(1.3); opacity: 1; }
                    100% { transform: scale(1); opacity: 1; }
                  }
                  @keyframes lapkurva-fade { to { opacity: 1; } }
                  @keyframes lapkurva-ping {
                    0% { transform: scale(0.6); opacity: 0.7; }
                    80%, 100% { transform: scale(2.4); opacity: 0; }
                  }
                  .lapkurva-line { stroke-dasharray: 2400; stroke-dashoffset: 2400; animation: lapkurva-draw 1.6s ease-out 0.15s forwards; }
                  .lapkurva-area { opacity: 0; animation: lapkurva-fade 0.9s ease-out 0.9s forwards; }
                  .lapkurva-dot { transform-box: fill-box; transform-origin: center; opacity: 0; animation: lapkurva-pop 0.45s cubic-bezier(0.34,1.56,0.64,1) forwards; }
                  .lapkurva-ping { transform-box: fill-box; transform-origin: center; animation: lapkurva-ping 1.8s cubic-bezier(0,0,0.2,1) 1.6s infinite; }
                  @media (prefers-reduced-motion: reduce) {
                    .lapkurva-line, .lapkurva-area, .lapkurva-dot, .lapkurva-ping { animation: none !important; opacity: 1 !important; stroke-dashoffset: 0 !important; transform: none !important; }
                  }
                `}</style>
                {/* SVG Chart Container */}
                <div style={{ width: '100%', height: '280px', position: 'relative' }}>
                  <svg viewBox="0 0 840 260" style={{ width: '100%', height: '100%', overflow: 'visible' }}>
                    <defs>
                      <linearGradient id="planGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2563EB" stopOpacity="0.20" />
                        <stop offset="100%" stopColor="#2563EB" stopOpacity="0.0" />
                      </linearGradient>
                      <linearGradient id="actGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.25" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
                      </linearGradient>
                      <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">
                        <feDropShadow dx="0" dy="2" stdDeviation="3" floodOpacity="0.15" />
                      </filter>
                    </defs>

                    {/* Horizontal Grid lines & Percent Labels */}
                    {[100, 80, 60, 40, 20, 0].map((pct) => {
                      const y = 30 + ((100 - pct) / 100) * 180;
                      return (
                        <g key={pct}>
                          <line x1="50" y1={y} x2="790" y2={y} stroke={pct === 0 ? 'var(--ez-hue-slate-border)' : 'var(--ez-color-border-line)'} strokeDasharray={pct === 0 ? undefined : '4,4'} strokeWidth={pct === 0 ? 1.5 : 1} />
                          <text x="42" y={y + 3.5} fontSize="10" fontWeight="600" textAnchor="end" style={{ fill: 'var(--ez-color-text-muted)' }}>{pct}%</text>
                        </g>
                      );
                    })}

                    {/* Compute Dynamic Planned & Actual Coordinates */}
                    {(() => {
                      const totalPoints = sCurveWeeks.length;
                      const stepX = totalPoints > 1 ? 730 / (totalPoints - 1) : 730;

                      // Planned points
                      const planCoords = sCurveWeeks.map((w, idx) => {
                        const x = 55 + idx * stepX;
                        const y = 210 - (w.planCum / 100) * 180;
                        return { x, y, week: w.week, planCum: w.planCum, planWeekly: w.planWeekly };
                      });

                      const planPathD = laporanSmoothPath(planCoords);

                      const lastPt = planCoords[planCoords.length - 1] || { x: 785, y: 30 };
                      const firstPt = planCoords[0] || { x: 55, y: 210 };
                      const planAreaD = `${planPathD} L ${lastPt.x} 210 L ${firstPt.x} 210 Z`;

                      // Actual points (filter where actCum != null)
                      const actPointsWithCoord = sCurveWeeks
                        .map((w, idx) => {
                          if (w.actCum === null) return null;
                          const x = 55 + idx * stepX;
                          const y = 210 - (w.actCum / 100) * 180;
                          return { x, y, week: w.week, actCum: w.actCum, actWeekly: w.actWeekly, dev: w.dev, idx };
                        })
                        .filter(Boolean) as Array<{ x: number; y: number; week: string; actCum: number; actWeekly: number | null; dev: number | null; idx: number }>;

                      const actPathD = laporanSmoothPath(actPointsWithCoord);

                      const actAreaD = actPointsWithCoord.length > 1
                        ? `${actPathD} L ${actPointsWithCoord[actPointsWithCoord.length - 1].x} 210 L ${actPointsWithCoord[0].x} 210 Z`
                        : '';

                      return (
                        <>
                          {/* Planned Area & Line — animated draw */}
                          {planAreaD && <path d={planAreaD} fill="url(#planGrad)" className="lapkurva-area" />}
                          <path d={planPathD} fill="none" stroke="#2563EB" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="lapkurva-line" />

                          {/* Actual Area & Line — animated draw */}
                          {actAreaD && <path d={actAreaD} fill="url(#actGrad)" className="lapkurva-area" style={{ animationDelay: '0.35s' }} />}
                          {actPathD && (
                            <path d={actPathD} fill="none" stroke="#10B981" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="lapkurva-line" style={{ animationDelay: '0.5s' }} />
                          )}

                          {/* Vertical Guidance Line on Hover */}
                          {hoveredWeekIndex !== null && sCurveWeeks[hoveredWeekIndex] && (
                            <line
                              x1={55 + hoveredWeekIndex * stepX}
                              y1="25"
                              x2={55 + hoveredWeekIndex * stepX}
                              y2="210"
                              stroke="#64748B"
                              strokeDasharray="3,3"
                              strokeWidth="1.5"
                            />
                          )}

                          {/* Planned Circles — staggered pop-in */}
                          {planCoords.map((pt, idx) => (
                            <circle
                              key={`plan-${idx}`}
                              cx={pt.x}
                              cy={pt.y}
                              r={hoveredWeekIndex === idx ? 6 : 4}
                              fill="#2563EB"
                              stroke="#ffffff"
                              strokeWidth="2.5"
                              className="lapkurva-dot"
                              style={{ cursor: 'pointer', transition: 'all 0.15s ease', animationDelay: `${0.6 + idx * 0.06}s` }}
                              onMouseEnter={() => setHoveredWeekIndex(idx)}
                              onMouseLeave={() => setHoveredWeekIndex(null)}
                            />
                          ))}

                          {/* Actual Circles — staggered pop-in */}
                          {actPointsWithCoord.map((pt, i) => (
                            <g key={`act-${pt.idx}`}>
                              {/* Pulse halo on the latest actual point */}
                              {i === actPointsWithCoord.length - 1 && (
                                <circle cx={pt.x} cy={pt.y} r="8" fill="#10B981" opacity="0.35" className="lapkurva-ping" />
                              )}
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={hoveredWeekIndex === pt.idx ? 7 : 5}
                                fill="#10B981"
                                stroke="#ffffff"
                                strokeWidth="2.5"
                                className="lapkurva-dot"
                                style={{ cursor: 'pointer', transition: 'all 0.15s ease', animationDelay: `${0.9 + i * 0.08}s` }}
                                onMouseEnter={() => setHoveredWeekIndex(pt.idx)}
                                onMouseLeave={() => setHoveredWeekIndex(null)}
                              />
                            </g>
                          ))}

                          {/* Floating Interactive Tooltip */}
                          {hoveredWeekIndex !== null && sCurveWeeks[hoveredWeekIndex] && (() => {
                            const curW = sCurveWeeks[hoveredWeekIndex];
                            const curX = 55 + hoveredWeekIndex * stepX;
                            const tipX = Math.min(Math.max(curX - 70, 50), 690);
                            return (
                              <g transform={`translate(${tipX}, 35)`} filter="url(#shadow)">
                                <rect width="140" height="75" rx="8" fill="#0F172A" opacity="0.92" />
                                <text x="10" y="18" fill="#94A3B8" fontSize="10.5" fontWeight="700">
                                  {curW.week} (Minggu {hoveredWeekIndex + 1})
                                </text>
                                <circle cx="14" cy="32" r="3.5" fill="#3B82F6" />
                                <text x="22" y="35" fill="#FFFFFF" fontSize="10">
                                  Rencana: {curW.planCum.toFixed(1)}% (+{curW.planWeekly.toFixed(2)}%)
                                </text>
                                <circle cx="14" cy="48" r="3.5" fill="#10B981" />
                                <text x="22" y="51" fill="#FFFFFF" fontSize="10">
                                  Realisasi: {curW.actCum !== null ? `${curW.actCum.toFixed(1)}%` : 'Belum tersedia'}
                                </text>
                                <text x="10" y="66" fill={curW.dev !== null && curW.dev >= 0 ? '#4ADE80' : '#F87171'} fontSize="9.5" fontWeight="700">
                                  Deviasi: {curW.dev !== null ? (curW.dev >= 0 ? `+${curW.dev.toFixed(2)}%` : `${curW.dev.toFixed(2)}%`) : 'Belum tersedia'}
                                </text>
                              </g>
                            );
                          })()}
                        </>
                      );
                    })()}

                    {/* Week X-Axis Labels */}
                    {sCurveWeeks.map((w, idx) => {
                      const totalPoints = sCurveWeeks.length;
                      const stepX = totalPoints > 1 ? 730 / (totalPoints - 1) : 730;
                      const x = 55 + idx * stepX;
                      const isHovered = hoveredWeekIndex === idx;
                      return (
                        <text
                          key={w.week}
                          x={x}
                          y="235"
                          fontSize="10.5"
                          fontWeight={isHovered ? '800' : '600'}
                          textAnchor="middle"
                          style={{ cursor: 'pointer', fill: isHovered ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)' }}
                          onMouseEnter={() => setHoveredWeekIndex(idx)}
                          onMouseLeave={() => setHoveredWeekIndex(null)}
                        >
                          {w.week}
                        </text>
                      );
                    })}
                  </svg>
                </div>

                {/* Status Indicator Bubble */}
                <div
                  style={{
                    position: 'absolute',
                    top: '20px',
                    right: '24px',
                    background: 'var(--ez-color-surface)',
                    border: '1px solid var(--ez-hue-green-border)',
                    borderRadius: 'var(--ez-radius-control)',
                    padding: '10px 14px',
                    boxShadow: '0 4px 12px rgba(16,185,129,0.1)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: kurvaSRequirement.isComplete ? '#10B981' : '#F59E0B' }} />
                  <div>
                    <div style={{ fontSize: '10px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Status Jadwal & Kurva-S</div>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: kurvaSRequirement.isComplete ? 'var(--ez-hue-green-text-bright)' : 'var(--ez-hue-amber-text-deep)' }}>
                      {kurvaSRequirement.isComplete ? 'Data jadwal tersedia' : 'Perlu Kelengkapan'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Kurva S Data Matrix Table */}
              <div style={{ overflowX: 'auto', border: '1px solid var(--ez-color-border-line)', borderRadius: 'var(--ez-radius-control)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                  <thead>
                    <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-slate)', fontWeight: 700 }}>
                      <th style={{ padding: '10px 14px', textAlign: 'left', minWidth: '160px' }}>Indikator Progres</th>
                      {sCurveWeeks.map((w, idx) => (
                        <th
                          key={w.week}
                          style={{
                            padding: '10px 8px',
                            textAlign: 'center',
                            width: '50px',
                            background: hoveredWeekIndex === idx ? 'var(--ez-hue-blue-bg)' : 'transparent',
                            color: hoveredWeekIndex === idx ? 'var(--ez-color-primary)' : undefined,
                            transition: 'background 0.15s ease',
                          }}
                        >
                          {w.week}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Row 1: Rencana Mingguan */}
                    <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 600, color: 'var(--ez-color-primary)' }}>Rencana Mingguan (%)</td>
                      {sCurveWeeks.map((w, idx) => (
                        <td
                          key={w.week}
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            color: 'var(--ez-color-text-body)',
                            background: hoveredWeekIndex === idx ? 'var(--ez-hue-blue-bg)' : 'transparent',
                          }}
                        >
                          {w.planWeekly.toFixed(2)}%
                        </td>
                      ))}
                    </tr>
                    {/* Row 2: Rencana Kumulatif */}
                    <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)', background: 'var(--ez-color-surface-secondary)' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 700, color: 'var(--ez-color-primary-hover)' }}>Rencana Kumulatif (%)</td>
                      {sCurveWeeks.map((w, idx) => (
                        <td
                          key={w.week}
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            fontWeight: 700,
                            color: 'var(--ez-color-primary-hover)',
                            background: hoveredWeekIndex === idx ? 'var(--ez-hue-blue-bg-deep)' : undefined,
                          }}
                        >
                          {w.planCum.toFixed(1)}%
                        </td>
                      ))}
                    </tr>
                    {/* Row 3: Realisasi Kumulatif */}
                    <tr style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 700, color: '#10B981' }}>Realisasi Kumulatif (%)</td>
                      {sCurveWeeks.map((w, idx) => (
                        <td
                          key={w.week}
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            fontWeight: 700,
                            color: w.actCum !== null ? '#10B981' : 'var(--ez-hue-slate-border)',
                            background: hoveredWeekIndex === idx ? 'var(--ez-hue-green-bg-deep)' : 'transparent',
                          }}
                        >
                          {w.actCum !== null ? `${w.actCum.toFixed(1)}%` : '-'}
                        </td>
                      ))}
                    </tr>
                    {/* Row 4: Deviasi */}
                    <tr style={{ borderTop: '1px solid var(--ez-color-border-line)', background: 'var(--ez-color-surface-secondary)' }}>
                      <td style={{ padding: '8px 14px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>Deviasi (%)</td>
                      {sCurveWeeks.map((w, idx) => (
                        <td
                          key={w.week}
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            fontWeight: 800,
                            color: w.dev !== null ? (w.dev >= 0 ? 'var(--ez-hue-green-text-bright)' : 'var(--ez-hue-rose-text)') : '#94A3B8',
                            background: hoveredWeekIndex === idx ? 'var(--ez-color-surface-tertiary)' : undefined,
                          }}
                        >
                          {w.dev !== null ? (w.dev >= 0 ? `+${w.dev.toFixed(2)}%` : `${w.dev.toFixed(2)}%`) : '-'}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', lineHeight: 1.6 }}>
                Sumber rencana: tugas jadwal tersimpan (bobot tugas didistribusikan merata pada rentang minggunya). Kolom Realisasi dan Deviasi kosong (—) karena proyek tidak menyimpan riwayat progres per minggu; progres aktual terkini tampil sebagai snapshot pada kartu Progres Realisasi Saat Ini.
              </div>
              </>
              )}
            </div>
          )}

          {/* ===================================================================
              TAB 5: JADWAL WAKTU (GANTT SCHEDULE TIMELINE)
             =================================================================== */}
          {activeTab === 'jadwal' && (
            <div
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF2F7',
                padding: '24px',
                boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
                display: 'flex',
                flexDirection: 'column',
                gap: '20px',
              }}
            >
              {/* Header Jadwal */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                    Jadwal Waktu Pelaksanaan (Gantt Chart)
                  </h3>
                  <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', margin: 0 }}>
                    Runtunan durasi, jadwal mingguan, dan bobot pekerjaan proyek berurutan logis.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-hue-green-text-bright)', background: 'var(--ez-hue-green-bg-deep)', border: '1px solid var(--ez-hue-green-border)', padding: '4px 10px', borderRadius: '8px' }}>
                    {formatScheduleDuration(projectScheduleTasks) ?? 'Belum ada jadwal tercatat'}
                  </span>
                </div>
              </div>

              {/* Gantt Interactive Board — audit F-LP-05 (2026-11-03): saat
                  kosong, status ditampilkan sebagai blok utuh. Sebelumnya
                  pesan berada di sel colSpan tabel 920px+ di dalam kontainer
                  overflow, sehingga kalimat terpotong di tengah. */}
              {ganttTasks.length === 0 ? (
                <div
                  style={{
                    border: '1px solid var(--ez-color-border-line)',
                    borderRadius: '14px',
                    padding: '26px 18px',
                    textAlign: 'center',
                    color: 'var(--ez-color-text-muted)',
                    fontStyle: 'italic',
                    fontSize: '12.5px',
                    lineHeight: 1.6,
                  }}
                >
                  Belum ada tugas jadwal untuk proyek ini — Gantt hanya menampilkan jadwal yang benar-benar tercatat.
                </div>
              ) : (
              <div style={{ overflowX: 'auto', border: '1px solid var(--ez-color-border-line)', borderRadius: '14px' }}>
                <table style={{ width: '100%', minWidth: '920px', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                  <thead>
                    <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-slate)', fontWeight: 700 }}>
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '50px' }}>WBS</th>
                      <th style={{ padding: '10px 14px', textAlign: 'left', width: '220px' }}>Uraian Aktivitas</th>
                      <th style={{ padding: '10px 8px', textAlign: 'center', width: '60px' }}>Durasi</th>
                      <th style={{ padding: '10px 8px', textAlign: 'center', width: '60px' }}>Bobot</th>
                      <th style={{ padding: '10px 8px', textAlign: 'center', width: '80px' }}>Status</th>
                      {/* Timeline Columns — dinamis mengikuti rentang tugas;
                          sorotan = pekan berjalan nyata dari tanggal proyek. */}
                      {Array.from({ length: ganttWeekCount }).map((_, i) => (
                        <th
                          key={i}
                          style={{
                            padding: '10px 4px',
                            textAlign: 'center',
                            width: '42px',
                            background: i === ganttCurrentWeekIdx ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface-secondary)',
                            color: i === ganttCurrentWeekIdx ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                            borderLeft: '1px solid var(--ez-color-border-line)',
                          }}
                        >
                          W{i + 1}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ganttTasks.map((t) => (
                      <tr key={t.id} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                        <td style={{ color: 'var(--ez-color-primary)', fontWeight: 700, padding: '10px 12px' }}>{t.wbs}</td>
                        <td style={{ fontWeight: 600, color: 'var(--ez-color-text-primary)', padding: '10px 14px' }}>{t.name}</td>
                        <td style={{ textAlign: 'center', color: 'var(--ez-color-text-muted)', padding: '10px 8px' }}>{t.duration} hr</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, color: 'var(--ez-color-text-primary)', padding: '10px 8px' }}>{t.weight.toFixed(1)}%</td>
                        <td style={{ textAlign: 'center', padding: '10px 8px' }}>
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background: t.status === 'Selesai' ? 'var(--ez-hue-green-bg-deep)' : t.status === 'On Progress' ? 'var(--ez-hue-blue-bg)' : t.status === 'Terlambat' ? 'var(--ez-hue-rose-bg)' : 'var(--ez-color-surface-tertiary)',
                              color: t.status === 'Selesai' ? 'var(--ez-hue-green-text-bright)' : t.status === 'On Progress' ? 'var(--ez-color-primary)' : t.status === 'Terlambat' ? 'var(--ez-hue-rose-text)' : 'var(--ez-color-text-muted)',
                            }}
                          >
                            {t.status}
                          </span>
                        </td>

                        {/* Timeline Cells with Gantt Bar Placement */}
                        {Array.from({ length: ganttWeekCount }).map((_, weekIdx) => {
                          const isTaskInWeek = weekIdx >= t.startWeekIdx && weekIdx < t.startWeekIdx + t.weekSpan;
                          const isStart = weekIdx === t.startWeekIdx;
                          const isEnd = weekIdx === t.startWeekIdx + t.weekSpan - 1;

                          return (
                            <td
                              key={weekIdx}
                              style={{
                                padding: '6px 2px',
                                borderLeft: '1px solid var(--ez-color-surface-tertiary)',
                                background: weekIdx === ganttCurrentWeekIdx ? 'var(--ez-color-surface-secondary)' : 'transparent',
                                position: 'relative',
                              }}
                            >
                              {isTaskInWeek && (
                                <div
                                  style={{
                                    height: '22px',
                                    background: t.color,
                                    borderRadius: isStart && isEnd ? '6px' : isStart ? '6px 0 0 6px' : isEnd ? '0 6px 6px 0' : '0',
                                    opacity: 0.9,
                                    boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#FFFFFF',
                                    fontSize: '9.5px',
                                    fontWeight: 700,
                                  }}
                                >
                                  {isStart && `${t.progress}%`}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}

        </div>

        {/* =====================================================================
            RIGHT SIDE COLUMN: INFORMASI PROYEK + PENGATURAN + AI ASSISTANT
           ===================================================================== */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          
          {/* CARD 1: INFORMASI PROYEK (WITH PROJECT PHOTO COVER) */}
          <div
            style={{
              background: 'var(--ez-color-surface)',
              borderRadius: '20px',
              border: '1px solid #EEF2F7',
              boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Header */}
            <div style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                Informasi Proyek
              </h3>
              <button
                onClick={() => setPhotoUploadModalOpen(true)}
                title="Edit Informasi & Foto"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8' }}
              >
                <Edit2 size={14} />
              </button>
            </div>

            {/* Project Photo Image Container with Upload Overlay */}
            <div style={{ position: 'relative', width: '100%', height: '140px', background: 'var(--ez-color-surface-secondary)' }}>
              {projectCoverPhoto ? (
                <img
                  src={projectCoverPhoto}
                  alt={activeProject.name}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    color: 'var(--ez-color-text-faint)',
                    fontSize: '12px',
                    fontWeight: 600,
                  }}
                >
                  <Building size={26} />
                  <span>Belum ada foto proyek</span>
                </div>
              )}
              <button
                onClick={() => setPhotoUploadModalOpen(true)}
                style={{
                  position: 'absolute',
                  bottom: '8px',
                  right: '8px',
                  background: 'rgba(15, 23, 42, 0.75)',
                  backdropFilter: 'blur(4px)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
              >
                <Camera size={12} />
                <span>Ubah Foto</span>
              </button>
            </div>

            {/* Details Meta */}
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '13.5px', color: 'var(--ez-color-text-primary)' }}>{activeProject.name}</strong>
                {(() => {
                  // Status badge diturunkan dari status proyek nyata — bukan label statis.
                  const statusLabel = activeProject.isArchived || activeProject.status === 'ARCHIVED' || activeProject.status === 'archived'
                    ? 'Diarsipkan'
                    : activeProject.status === 'COMPLETED' || activeProject.status === 'completed'
                      ? 'Selesai'
                      : activeProject.status === 'DRAFT' || activeProject.status === 'draft'
                        ? 'Draft'
                        : 'Aktif';
                  const isMuted = statusLabel === 'Diarsipkan' || statusLabel === 'Draft';
                  return (
                    <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', background: isMuted ? 'var(--ez-color-surface-tertiary)' : 'var(--ez-hue-green-bg-deep)', color: isMuted ? 'var(--ez-color-text-muted)' : 'var(--ez-hue-green-text-bright)', border: `1px solid ${isMuted ? 'var(--ez-hue-slate-border)' : 'var(--ez-hue-green-border)'}` }}>
                      {statusLabel}
                    </span>
                  );
                })()}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <MapPin size={13} color="#94A3B8" />
                <span>{activeProject.location || '—'}</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <User size={13} color="#94A3B8" />
                <span>Owner: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{activeProject.clientName || activeProject.client || '—'}</strong></span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <FileText size={13} color="#94A3B8" />
                <span>No. Proyek: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{activeProject.projectNumber || '—'}</strong></span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <Building size={13} color="#94A3B8" />
                <span>Tipe: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{activeProject.buildingType || activeProject.projectType || '—'}</strong></span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <Layers size={13} color="#94A3B8" />
                <span>Luas Bangunan: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{typeof activeProject.buildingArea === 'number' ? `${activeProject.buildingArea.toLocaleString('id-ID')} m²` : '—'}</strong></span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--ez-color-text-muted)' }}>
                <Building size={13} color="#94A3B8" />
                <span>Jumlah Lantai: <strong style={{ color: 'var(--ez-color-text-primary)' }}>{typeof activeProject.floorCount === 'number' ? activeProject.floorCount : '—'}</strong></span>
              </div>
            </div>
          </div>

          {/* CARD 2: PENGATURAN LAPORAN */}
          <div
            style={{
              background: 'var(--ez-color-surface)',
              borderRadius: '20px',
              border: '1px solid #EEF2F7',
              padding: '20px',
              boxShadow: '0 2px 16px rgba(15,23,42,0.04)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <h3 style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
              Pengaturan Laporan
            </h3>

            <div>
              <label style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>Format Laporan</label>
              <select
                value={reportFormat}
                onChange={(e) => setReportFormat(e.target.value)}
                style={{ width: '100%', height: '34px', borderRadius: '8px', border: '1px solid var(--ez-hue-slate-border)', fontSize: '12px', padding: '0 8px', marginTop: '4px', background: 'var(--ez-color-surface)' }}
              >
                <option>Lengkap (RAB + QTO + Kurva S + Jadwal)</option>
                <option>Ringkas (Rekapitulasi Saja)</option>
                <option>RAB + BOQ</option>
              </select>
            </div>

            {/* Pilihan "Template" dihapus (audit F-LP-03): tidak ada mesin
                ekspor yang mendukungnya — pilihan dekoratif yang menipu. */}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--ez-color-text-body)' }}>Sertakan AHSP 2026</span>
                <input
                  type="checkbox"
                  checked={includeAhsp}
                  onChange={(e) => setIncludeAhsp(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--ez-color-text-body)' }}>Sertakan Material / Upah / Alat</span>
                <input
                  type="checkbox"
                  checked={includeResources}
                  onChange={(e) => setIncludeResources(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--ez-color-text-body)' }}>Sertakan Gambar / Cover</span>
                <input
                  type="checkbox"
                  checked={includeCover}
                  onChange={(e) => setIncludeCover(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
              </div>
            </div>

            {/* Audit F-LP-03: tombol panel sebelumnya memanggil ekspor PDF
                yang mengabaikan seluruh pengaturan di panel ini. Kini
                pengaturan format + saklar isi dipetakan ke lembar Excel dan
                diterapkan lewat tombol Export Excel di header. */}
            <button
              onClick={() => {
                const ringkas = reportFormat.startsWith('Ringkas');
                const rabBoq = reportFormat.startsWith('RAB + BOQ');
                excelIncludeRef.current = {
                  includeCover,
                  includeProjectIdentity: true,
                  includeRekap: true,
                  includeRABDetail: !ringkas,
                  includeVolumeBackUp: !ringkas,
                  includeLabor: includeResources && !ringkas,
                  includeMaterial: includeResources && !ringkas,
                  includeEquipment: includeResources && !ringkas,
                  includeAHSP: includeAhsp && !ringkas,
                  includeSchedule: !ringkas && !rabBoq,
                  includeKurvaS: !ringkas && !rabBoq,
                  includeCashflow: !ringkas && !rabBoq,
                };
                excelButtonRef.current?.click();
              }}
              style={{
                marginTop: '4px',
                width: '100%',
                height: '38px',
                borderRadius: '10px',
                background: 'var(--ez-color-primary)',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
                transition: 'all 0.15s ease',
              }}
            >
              <Upload size={14} />
              <span>Terapkan & Export Excel</span>
            </button>
            <p style={{ fontSize: '11px', color: 'var(--ez-color-text-faint)', margin: 0, lineHeight: 1.5 }}>
              Format & isi di panel ini berlaku untuk Export Excel (.xlsx). Export PDF memakai format resmi standar.
            </p>
          </div>

        </div>

      </div>

      {trailingModals}
    </div>
  );
};
