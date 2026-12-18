import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense, lazy } from 'react';
import {
  LayoutDashboard,
  FolderGit2,
  Calculator,
  FolderKanban,
  FileText,
  Database,
  Ruler,
  Settings,
  Search,
  Bell,
  Moon,
  Plus,
  ArrowLeft,
  ChevronDown,
  Sparkles,
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  MapPin,
  TrendingUp,
  Target,
  FileUp,
  BookOpen,
  LineChart,
  HardHat,
  Share2,
  Compass,
  Wrench,
  Building,
  X,
  Clock,
  Layers,
  Menu,
} from 'lucide-react';
import { Project, RabItem } from '../../types';
import { getProjectStatusKey } from '../projects/projectListMetrics';
import { useRole } from '../../auth/RoleContext';
import { useAuth } from '../../auth/AuthContext';
import { logoutAll } from '../../auth/logoutAll';
import { EzrabAiView } from '../../ai-tools/ezrab-ai/view';
// Chat-to-RAB Workspace (Fase 3): lazy agar three.js/studio tidak memuat awal.
const ChatToRabWorkspaceLazy = lazy(() =>
  import('../../ai-design/ChatToRabWorkspace').then(m => ({ default: m.ChatToRabWorkspace })),
);
import { DedAiEstimateView } from '../../ai-tools/ded-ai-estimate/view';
import { DokumenAiView } from '../../ai-tools/document-ai/view';
import { exportItemAmount } from '../../export/priceIntegrity';
import { CreditPage } from '../../ai-credits/CreditPage';
import '../../ai-credits/ai-credits.css';
import { MagicAiSuperView } from '../magic-ai/MagicAiSuperView';

import { ProjectsView } from '../projects/ProjectsView';
import { FirstProjectChecklist } from '../onboarding/FirstProjectChecklist';
import { RabEstimasiView } from '../rab/RabEstimasiView';
import { ManajemenProyekView } from '../management/ManajemenProyekView';
// AHSP explorer lazy (F-12): data kanonis ±19 MB tidak ikut bundle awal,
// mengikuti pola ChatToRabWorkspaceLazy di bawah.
const AhspExplorerViewLazy = lazy(() =>
  import('../ahsp/AhspExplorerView').then(m => ({ default: m.AhspExplorerView })),
);
// Gelombang 1 native: penjelajah AHSP mobile juga lazy (data kanonis sama).
const MobileAhspExplorerLazy = lazy(() =>
  import('../mobile/MobileAhspExplorer').then(m => ({ default: m.MobileAhspExplorer })),
);
// MASTER PRICING §11: konsol admin harga master & AHSP — lazy karena
// menarik katalog kanonis ±19 MB (sama seperti penjelajah AHSP).
const MasterPricingAdminViewLazy = lazy(() =>
  import('../masterPricing/MasterPricingAdminView').then(m => ({ default: m.MasterPricingAdminView })),
);
import { DaftarPekerjaanView } from '../workItems/DaftarPekerjaanView';
import { QtoCalculatorView } from '../qto/QtoCalculatorView';
import { QtoRekapVolumeView } from '../qto/QtoRekapVolumeView';
import { LaporanView } from '../reports/LaporanView';
import { PengaturanView } from '../settings/PengaturanView';
import { PricesExplorerView } from '../database/PricesExplorerView';
import { ResourceLibraryView } from '../resources/ResourceLibraryView';
import { DashboardViewSwitcher } from './DashboardViewSwitcher';
import { PricingSection } from '../landing/PricingSection';
import { EzrabCoAssistantChatbox, ChatboxDisplayMode } from '../copilot/EzrabCoAssistantChatbox';
import { EzrabCoAssistantLauncher } from '../copilot/EzrabCoAssistantLauncher';
import { coAssistantService } from '../../services/coAssistantService';
import {
  applyWasteToItems,
  adjustmentsToNewProjectConfig,
} from '../../services/templateApplyQuote';

import { Bot, MessageSquare } from 'lucide-react';
import {
  Folder,
  Box,
  Coins,
  Tag,
  HelpCircle,
  Sun,
  Package,
  FileCheck,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  User as UserIcon,
  CreditCard,
  Calendar,
  Layers3,
} from 'lucide-react';

import { useProject } from '../../context/ProjectContext';
import { useI18n } from '../../i18n';
import type { SkillRole } from '../../ai-tools/skill-engine/types';
import {
  tryoutMenuAccess,
  tryoutDeniedMenuMessage,
  tryoutEnteredMessage,
  tryoutReadOnlyBanner,
  readStoredTryoutRole,
  readExplicitTryoutRole,
  resolveChatWritesEnabled,
  resolveEffectiveDemoRole,
  storeTryoutRole,
} from '../../roles/serverRoleTryout';
import { routeLabel, type WorkspaceRoute } from '../../routing/routes';
import { openEzrabAI } from '../../ai-tools/aiNavigation';
import '../layout/menu-animations.css';
import '../layout/premium-frame.css';
import '../../styles/dashboard-refined.css';
import '../../styles/workspace-mobile-fixes.css';
import '../../styles/mobile-v3.css';
import '../../styles/mobile-native-w1.css';
import {
  MobileBottomNavV3,
  MobileMenuSheet,
  MobileHomeV3,
  MobileProjectsV3,
  MobileRabQtoHeader,
  type MobileNavTab,
} from '../mobile/MobileV3';
import { MobileQtoRekap } from '../mobile/MobileQtoRekap';
import type { NationalAHSPItem } from '../../data/nationalCostDatabase/types';
import { openDashboardTour } from '../onboarding/OnboardingOrchestrator';
import { UnifiedBreadcrumb } from '../navigation/UnifiedBreadcrumb';
import { TopBar } from '../navigation/TopBar';
import { TemplateRabCatalogView } from '../templates/TemplateRabCatalogView';
import { HouseTypeCatalogItem } from '../../data/houseTypeCatalog';
import { RabTemplateService } from '../../services/rabTemplateService';
import { templateCategoryToBuildingType } from '../../services/rabTemplateCatalogAdapter';
import { useToast } from '../onboarding/Toast';
import { StorageRecoveryBanner } from '../storage/StorageRecoveryBanner';
import { RabTemplate } from '../../types/rabTemplate';
import { CreateProjectModal } from '../projects/CreateProjectModal';
import { TenderDocumentsView } from '../document/TenderDocumentsView';
import { BlogAdminPage } from '../../blog/cms/BlogAdminPage';
import { Sidebar } from '../layout/Sidebar';
import { EnterpriseEntryPage } from '../enterprise/EnterpriseEntryPage';
import { ProjectFinanceView } from '../finance/ProjectFinanceView';
import { MaterialDatabaseView } from '../materials/MaterialDatabaseView';

interface WorkspaceViewProps {
  onBackToLanding?: () => void;
  route: WorkspaceRoute;
  onNavigateMenu: (menu: string, projectId?: string | null, sub?: string) => void;
}


/** Waktu relatif Bahasa Indonesia untuk feed aktivitas (dari timestamp nyata). */
const formatRelativeId = (iso: string): string => {
  const then = new Date(iso).getTime();
  if (isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Baru saja';
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Kemarin';
  if (days < 30) return `${days} hari lalu`;
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({ onBackToLanding, route, onNavigateMenu }) => {
  // Navigation active tab (Default: 'dashboard' as requested)
  const [activeMenu, setActiveMenuState] = useState<string>(route.menu);
  const [searchQuery, setSearchQuery] = useState('');
  const { t } = useI18n();

  // Try-out 5 peran server (mockup "Coba 5 Role") — tampilan di browser
  // SAJA, bukan otorisasi server. Terpisah dari role demo login
  // (RoleContext: qs/estimator/kontraktor/konsultan/team) — keduanya
  // tidak dipetakan satu sama lain (K-16 tetap terbuka). Default mengikuti
  // mockup (Super Admin = akses penuh, perilaku lama dipertahankan).
  const [tryoutRole, setTryoutRoleState] = useState<SkillRole>(() => readStoredTryoutRole());
  // Pilihan peran EKSPLISIT (kunci tersimpan) — masukan resolusi
  // peran efektif untuk izin tulis Chat AI + label pemilih peran.
  // null = belum memilih: resolusi sesudahnya membedakan sesi PIN
  // demo (kapabilitas PIN) dari Tamu demo/test (Super Admin,
  // Mode Tes owner 2026-12-03) dan sesi auth nyata (tak berubah).
  const [explicitTryoutRole, setExplicitTryoutRole] = useState<SkillRole | null>(() => readExplicitTryoutRole());
  const [tryoutToast, setTryoutToast] = useState<{ message: string; kind: 'denied' | 'ok' } | null>(null);
  const tryoutToastTimerRef = useRef<number | null>(null);
  const showTryoutToast = useCallback((message: string, kind: 'denied' | 'ok') => {
    setTryoutToast({ message, kind });
    if (tryoutToastTimerRef.current !== null) window.clearTimeout(tryoutToastTimerRef.current);
    // Durasi toast mengikuti mockup (4200 ms).
    tryoutToastTimerRef.current = window.setTimeout(() => setTryoutToast(null), 4200);
  }, []);
  useEffect(() => () => {
    if (tryoutToastTimerRef.current !== null) window.clearTimeout(tryoutToastTimerRef.current);
  }, []);
  const handleTryoutRoleChange = useCallback((role: SkillRole) => {
    setTryoutRoleState(role);
    setExplicitTryoutRole(role);
    storeTryoutRole(role);
    showTryoutToast(tryoutEnteredMessage(role), 'ok');
    // Bila menu aktif terkunci untuk peran baru, pengalihan ke dashboard
    // ditangani efek sinkronisasi route di bawah (satu jalur yang sama
    // dengan deep link ke menu terkunci).
  }, [showTryoutToast]);
  // Akses menu aktif untuk peran try-out ('full' | 'read' | 'lock').
  const tryoutAccess = tryoutMenuAccess(tryoutRole, activeMenu);

  // Project status filter ('Semua Proyek', 'Draft', 'Sedang Dikerjakan', 'Selesai', 'Arsip')
  const [projectFilter, setProjectFilter] = useState<string>('Semua Proyek');
  // Filter status proyek hidup di URL (?status=) agar klik sidebar/tab
  // filter routing + refresh/back memulihkan (owner 2026-12-18).
  const FILTER_TO_SLUG: Record<string, string> = { 'Semua Proyek': 'semua', Draft: 'draft', 'Sedang Dikerjakan': 'aktif', Selesai: 'selesai', Arsip: 'arsip' };
  const SLUG_TO_FILTER: Record<string, string> = { semua: 'Semua Proyek', draft: 'Draft', aktif: 'Sedang Dikerjakan', selesai: 'Selesai', arsip: 'Arsip' };

  // Sidebar Layout State (collapsible to 72px)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Grouped Submenu Expand/Collapse States
  const [proyekSubmenuOpen, setProyekSubmenuOpen] = useState(true);
  const [pengaturanSubmenuOpen, setPengaturanSubmenuOpen] = useState(false);
  const [pengaturanActiveTab, setPengaturanActiveTab] = useState<string>('profile');
  /** Paket yang dipilih user di halaman Subscription (status jujur di tempat,
   * tanpa navigasi menyesatkan — pembayaran memang belum tersedia). */
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [workspaceSubmenuOpen, setWorkspaceSubmenuOpen] = useState(true);
  const [estimasiSubmenuOpen, setEstimasiSubmenuOpen] = useState(true);
  const [dataMasterLaporanOpen, setDataMasterLaporanOpen] = useState(true);
  const [accountSubmenuOpen, setAccountSubmenuOpen] = useState(false);

  // Calculator Navigation States
  const [activeCalcId, setActiveCalcId] = useState('BOWPLANK');
  const [activeCalcQtoId, setActiveCalcQtoId] = useState<string | null>(null);

  const [coAssistantMode, setCoAssistantMode] = useState<ChatboxDisplayMode>('closed');



  // Project Context Central State
  const {
    projects,
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    createProject,
    updateProject,
    resetAllProductionData,
    projectRabItems,
    projectQtoItems,
    projectScheduleTasks,
    projectKurvaSData,
    createRabItemDirect,
    bulkAddRabItems,
  } = useProject();
  const { showToast } = useToast();

  /* Audit 2026-10-31 (F-2.2): CoAssistant floating sebelumnya menerima
   * userRole="SUPER_ADMIN" hard-coded untuk SEMUA pengunjung. Kini peran
   * diturunkan dari sesi role nyata: sesi aktif berkemampuan edit-estimate
   * -> ESTIMATOR (dapat menerapkan proposal, sama seperti alur demo yang
   * sah); tanpa sesi/kemampuan -> CLIENT (privilese terendah). */
  const { activeRole, hasCapability, logoutRole, session: roleSessionForFocus } = useRole();
  // D-32 (Batch G2, OD-01(a)): keluar sidebar & menu akun diseragamkan
  // lewat logoutAll — sesi Supabase diperlukan di sini agar alur keluar
  // sidebar sama persis dengan TopBar.
  const { session: supabaseSession, signOut: signOutAuth } = useAuth();
  // Peran efektif Chat AI (keputusan owner 2026-12-03, Mode Tes):
  // SATU resolusi untuk gerbang dan label pemilih peran — pilihan
  // try-out eksplisit menang; sesi PIN demo mengikuti kapabilitas
  // PIN seperti semula; Tamu demo/test tanpa sesi PIN & tanpa
  // sesi auth nyata terselesaikan SUPER_ADMIN; sesi auth nyata
  // tidak berubah.
  const chatWritesResolution = {
    demoWritesEnabled: hasCapability('edit-estimate'),
    explicitTryoutRole,
    hasPinDemoSession: activeRole !== null,
    hasRealAuthSession: supabaseSession !== null,
  };
  const effectiveTryoutRole = resolveEffectiveDemoRole(chatWritesResolution);
  const coAssistantUserRole = resolveChatWritesEnabled(chatWritesResolution)
    ? 'ESTIMATOR'
    : 'CLIENT';

  // Mobile Navigation & Viewport State
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  // Overlay mobile v3 (ACC owner 2026-11-08): layar Menu semua fitur —
  // presentasi saja, datanya dari konteks aplikasi yang sama.
  const [mobileSheet, setMobileSheet] = useState<'menu' | null>(null);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 1024 : false);
  const [isNarrowMobile, setIsNarrowMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 768 : false);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 1024;
      const narrow = window.innerWidth < 768;
      setIsMobile(mobile);
      setIsNarrowMobile(narrow);
      if (!mobile) {
        setMobileDrawerOpen(false);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // D-15 (Batch G2): .pf-main adalah wadah scroll workspace (overflowY
  // auto; .pf-frame 100vh + .pf-panel overflow hidden), BUKAN window.
  // Tanpa reset scroll, menu baru dibuka di posisi scroll menu lama dan
  // H1-nya bisa terpotong di bawah TopBar sticky (z-40). Reset dilakukan
  // di setiap pergantian menu — baik lewat klik (setActiveMenu) maupun
  // lewat URL (efek sinkronisasi route di bawah, termasuk deep link &
  // back/forward; browser tidak memulihkan scroll div kustom ini).
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const resetMainScroll = useCallback(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
    if (typeof window !== 'undefined') window.scrollTo(0, 0);
  }, []);

  // Browser URL is authoritative for module and project context. The menu remains a
  // presentation state only; every user navigation is mirrored into browser history.
  const setActiveMenu = useCallback((menu: string, projectId: string | null = currentProjectId, sub?: string) => {
    // Gerbang menu try-out 5 peran (mockup): menu 'lock' menolak saat
    // diklik — navigasi tidak terjadi, penolakan dijawab lewat toast.
    // Semua jalur pindah menu (sidebar, breadcrumb, topbar, bottom nav,
    // panggilan onNavigateToTab dari view anak) lewat sini.
    if (tryoutMenuAccess(tryoutRole, menu) === 'lock') {
      // m-10: proyek yang baru dibuat tidak boleh ditinggalkan tanpa
      // jejak — arahkan ke Daftar Proyek (tidak terkunci) dan sebut
      // bahwa proyeknya sudah dibuat.
      if (projectId && projectId !== currentProjectId) {
        setCurrentProjectId(projectId);
        setActiveMenuState('proyek');
        setMobileDrawerOpen(false);
        resetMainScroll();
        onNavigateMenu('proyek', projectId);
        showTryoutToast(
          tryoutDeniedMenuMessage(tryoutRole, menu) + ' Proyek sudah dibuat — lihat di Daftar Proyek.',
          'denied'
        );
        return;
      }
      showTryoutToast(tryoutDeniedMenuMessage(tryoutRole, menu), 'denied');
      return;
    }
    setActiveMenuState(menu);
    setMobileDrawerOpen(false);
    resetMainScroll();
    onNavigateMenu(menu, projectId, sub);
  }, [currentProjectId, onNavigateMenu, resetMainScroll, setCurrentProjectId, tryoutRole, showTryoutToast]);

  // Model role 2026-12-08: sesudah login demo, arahkan sekali ke menu
  // fokus kerja role (QS→QTO, Estimator→RAB, Kontraktor→kurva S,
  // Konsultan→rekapitulasi EE/HPS, Team→manajemen proyek,
  // Direksi→RAB + panel persetujuan). Sekali per sesi login (penanda
  // sessionStorage per loginAt) — navigasi manual sesudahnya bebas.
  useEffect(() => {
    if (!activeRole || !roleSessionForFocus) return;
    const flagKey = `ezrab_role_focus_${roleSessionForFocus.loginAt}`;
    try {
      if (sessionStorage.getItem(flagKey)) return;
      sessionStorage.setItem(flagKey, '1');
    } catch {
      return;
    }
    setActiveMenu(activeRole.focusMenu);
  }, [activeRole, roleSessionForFocus, setActiveMenu]);

  const routeProject = route.projectId ? projects.find((project) => project.id === route.projectId) : undefined;
  const hasRouteError = route.status === 'not-found' || (route.scope === 'project' && !routeProject);

  // Menu terakhir yang disinkron dari route — dipakai agar reset scroll
  // efek route hanya terjadi saat MENU berubah, bukan saat data proyek
  // berubah (recalc RAB membuat ulang objek proyek; tanpa guard ini
  // scroll akan meloncat ke atas setiap kali item RAB diedit).
  const prevRouteMenuRef = useRef(route.menu);

  useEffect(() => {
    setActiveMenuState(route.menu);
    // Gerbang menu try-out 5 peran (mockup) untuk jalur URL: deep link /
    // back-forward / ganti peran ke menu yang terkunci dialihkan ke
    // dashboard — menu terkunci tidak bisa dibuka oleh peran ini.
    if (tryoutMenuAccess(tryoutRole, route.menu) === 'lock') {
      setActiveMenuState('dashboard');
      onNavigateMenu('dashboard', null);
    }
    if (prevRouteMenuRef.current !== route.menu) {
      prevRouteMenuRef.current = route.menu;
      resetMainScroll();
    }
    if (route.scope === 'project' && routeProject && route.projectId !== currentProjectId) {
      setCurrentProjectId(routeProject.id);
    }
    // Sub-posisi dari URL (deep link/refresh/back): tab pengaturan,
    // filter proyek, kalkulator QTO mengikuti URL.
    if (route.menu === 'pengaturan' && route.sub) setPengaturanActiveTab(route.sub);
    if (route.menu === 'proyek' && route.sub && SLUG_TO_FILTER[route.sub]) setProjectFilter(SLUG_TO_FILTER[route.sub]);
    if ((route.menu === 'qto-vc' || route.menu === 'volume-calculation') && route.sub) setActiveCalcId(route.sub);
  }, [currentProjectId, route.menu, route.projectId, route.scope, route.sub, routeProject, setCurrentProjectId, resetMainScroll, tryoutRole, onNavigateMenu]);

  // User activity log
  const [activities, setActivities] = useState<Array<{ text: string; time: string; type: string }>>(() => {
    try {
      const saved = localStorage.getItem('ezrab_db_activities');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Modals state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  // Identitas proyek-baru tertunda (M-06): identitas form Proyek
  // Baru yang dibawa ke katalog template. Hidup hanya selama owner
  // berada di menu template-rab; dibersihkan saat menu berpindah
  // atau sesudah template berhasil diterapkan (konteks terpakai).
  const [pendingTemplateIdentity, setPendingTemplateIdentity] = useState<Partial<Project> | null>(null);
  useEffect(() => {
    if (activeMenu !== 'template-rab' && pendingTemplateIdentity) {
      setPendingTemplateIdentity(null);
    }
  }, [activeMenu, pendingTemplateIdentity]);
  const [magicAiModalOpen, setMagicAiModalOpen] = useState(false);
  // Legacy in-workspace onboarding modal — superseded by the App-level
  // OnboardingTour (src/components/onboarding/OnboardingTour.tsx), which is the
  // single first-run/replayable tutorial. Kept mounted but never auto-opens.

  // Sync activities to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('ezrab_db_activities', JSON.stringify(activities));
    } catch (e) {
      console.error(e);
    }
  }, [activities]);

  // Event global: buka tab pengaturan tertentu (mis. dari tutorial fitur).
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as { tab?: string } | undefined;
      const tab = detail?.tab;
      if (typeof tab === 'string' && tab) {
        setPengaturanActiveTab(tab);
        setActiveMenu('pengaturan', currentProjectId, tab);
      }
    };
    window.addEventListener('ezrab:open-settings-tab', handler);
    return () => window.removeEventListener('ezrab:open-settings-tab', handler);
  }, [setActiveMenu]);

  // Event global: buka modal buat proyek (wiring gelombang lain,
  // mis. checklist/tur onboarding yang tidak punya akses langsung
  // ke state modal workspace).
  useEffect(() => {
    const handler = () => setCreateModalOpen(true);
    window.addEventListener('ezrab:open-create-project', handler);
    return () => window.removeEventListener('ezrab:open-create-project', handler);
  }, []);

  // Event global (Command Router 2026-10-26): set filter status proyek dari
  // Chat AI. Filter BUKAN parameter URL (parseWorkspaceRoute membuang
  // ?status=), jadi dipakai event yang sama polanya dengan
  // ezrab:open-settings-tab di atas. Allowlist ketat: nilai di luar daftar
  // diabaikan. Pengirim (chat) men-dispatch SEBELUM navigateTo, dan
  // ProjectsView menyinkronkan initialFilter lewat useEffect, sehingga
  // filter berlaku baik saat halaman proyek baru di-mount maupun saat
  // sudah terbuka. Sidebar TIDAK diubah sama sekali.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const filter = typeof detail === 'string' ? detail : undefined;
      const allowed = ['Semua Proyek', 'Draft', 'Sedang Dikerjakan', 'Selesai', 'Arsip'];
      if (filter && allowed.includes(filter)) {
        setProjectFilter(filter);
      }
    };
    window.addEventListener('ezrab:set-project-filter', handler);
    return () => window.removeEventListener('ezrab:set-project-filter', handler);
  }, []);

  // Dynamic calculations (100% genuine - 0 dummy data)
  const totalProjects = projects.length;
  const totalRab = projects.reduce((acc, p) => acc + (p.totalRab || 0), 0);
  const completedProjects = projects.filter((p) => p.status === 'completed' || p.status === 'approved').length;
  const activeProjects = projects.filter((p) => p.status === 'in_progress').length;

  // Latest project for the showcase card
  const latestProject = currentProject || (projects.length > 0 ? projects[0] : null);

  // Feed "Aktivitas Terbaru" — derivasi jujur dari timestamp proyek nyata
  // (createdAt / updatedAt / archivedAt). Aplikasi belum memiliki event log
  // per-aksi; log lama di localStorage hanya terisi saat proyek dibuat dan
  // waktunya membeku di 'Baru saja', jadi feed diturunkan dari data proyek
  // itu sendiri: dibuat / diperbarui / selesai / diarsipkan.
  const derivedActivities = useMemo(() => {
    type Ev = { text: string; time: string; type: string; ts: number };
    const events: Ev[] = [];
    for (const p of projects) {
      const createdTs = p.createdAt ? Date.parse(p.createdAt) : NaN;
      if (!isNaN(createdTs)) {
        events.push({ text: `Proyek "${p.name}" dibuat`, time: formatRelativeId(p.createdAt), type: 'create', ts: createdTs });
      }
      const updatedTs = p.updatedAt ? Date.parse(p.updatedAt) : NaN;
      if (!isNaN(updatedTs) && p.updatedAt !== p.createdAt) {
        // Audit Area A (2026-12-02): kunci status kanonis (sama
        // dengan daftar proyek) — cek string lama melewatkan varian
        // status selesai lain. Catatan: waktu peristiwa selesai
        // memakai updatedAt (tidak ada field completedAt); edit
        // sesudah selesai memunculkan lagi peristiwa ini.
        const isDone = getProjectStatusKey(p) === 'selesai';
        events.push({
          text: isDone ? `Proyek "${p.name}" selesai` : `Proyek "${p.name}" diperbarui`,
          time: formatRelativeId(p.updatedAt as string),
          type: isDone ? 'done' : 'update',
          ts: updatedTs,
        });
      }
      const archivedTs = p.archivedAt ? Date.parse(p.archivedAt) : NaN;
      if (!isNaN(archivedTs) && (p.isArchived || p.status === 'archived')) {
        events.push({ text: `Proyek "${p.name}" diarsipkan`, time: formatRelativeId(p.archivedAt as string), type: 'archive', ts: archivedTs });
      }
    }
    return events
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 8)
      .map(({ text, time, type }) => ({ text, time, type }));
  }, [projects]);

  // Total RAB from real items — digating STATUS (priceIntegrity): item
  // PRICE_UNRESOLVED dengan total basi tidak ikut (nilai 0 valid tetap 0).
  // Catatan: nilai ini saat ini belum dirender di view manapun — gating
  // dipasang agar tetap jujur bila suatu saat dipakai.
  const totalRabDetail = projectRabItems.reduce((acc, item) => acc + (exportItemAmount(item as any) ?? 0), 0);

  // Currency Formatter
  const formatRupiah = (val: number) => {
    if (val === 0) return 'Rp 0';
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(val);
  };

  // Handle Project Creation from Centralized Modal
  /**
   * R2: SATU handler keluar workspace — dipakai TopBar (onLogout) dan
   * Pengaturan (onLogout lewat PengaturanView). Isinya sama dengan
   * handler inline lama di TopBar: reset sesi co-assistant + tutup
   * chatbox + kembali ke landing. Data proyek TIDAK dihapus di sini
   * (keputusan produk yang sudah ada; penghapusan transien/sesi
   * dilakukan logoutAll sebelum handler ini dipanggil).
   */
  const handleWorkspaceLogout = () => {
    // Tanpa confirm: confirm browser auto-dismiss di pengujian membuat
    // tombol keluar tampak mati; keluar ke landing tidak menghapus data
    // (workspace tersimpan lokal dan bisa dibuka lagi lewat gerbang).
    coAssistantService.resetSession();
    setCoAssistantMode('closed');
    if (onBackToLanding) onBackToLanding();
  };

  // D-32 (Batch G2, OD-01(a) — satu alur keluar): tombol "Keluar" di
  // sidebar dulunya hanya memanggil onBackToLanding (navigasi polos,
  // sesi gerbang tetap hidup) sementara tombol keluar menu akun TopBar
  // mengakhiri semua sesi lewat logoutAll. Kini keduanya memakai
  // logoutAll yang sama; navigasi tetap milik handleWorkspaceLogout.
  // Klik logo sidebar tetap navigasi polos (bukan keluar) — hanya
  // tombol "Keluar" yang memakai handler ini.
  const handleExitWorkspace = useCallback(() => {
    void (async () => {
      const result = await logoutAll({
        logoutRole,
        hasSupabaseSession: !!supabaseSession,
        signOutSupabase: signOutAuth,
      });
      if (!result.allAttemptedOk) {
        console.warn('[logout] partial failure:', result.errors);
      }
      handleWorkspaceLogout();
    })();
  }, [logoutRole, supabaseSession, signOutAuth]);

  const handleProjectCreated = (newProj: Project) => {
    setActivities((prev) => [
      { text: `Proyek baru "${newProj.name}" (${newProj.creationMethod || 'manual'}) telah dibuat`, time: 'Baru saja', type: 'create' },
      ...prev,
    ]);
  };

  // "Ulangi Tutorial" dari Pengaturan me-dispatch `ezrab:open-onboarding`;
  // event tersebut ditangkap oleh useOnboardingTour() di App (tur baru).
  // Listener lama untuk modal legacy sengaja dihapus agar tidak dobel.

  // Reset to pure 0 state
  const handleResetData = () => {
    resetAllProductionData();
    setActivities([]);
    localStorage.removeItem('ezrab_db_activities');
  };

  // Handler tambah-ke-RAB dari penjelajah AHSP — dipakai bersama oleh
  // penjelajah desktop dan presentasi native mobile (Gelombang 1),
  // agar perilaku F-01 (false tanpa proyek aktif) identik di keduanya.
  const handleAddAhspToRab = (ahsp: NationalAHSPItem, volume: number): boolean => {
                if (currentProject) {
                  createRabItemDirect({
                    code: ahsp.code,
                    ahspCode: ahsp.code,
                    description: ahsp.name,
                    unit: ahsp.unit,
                    volume: volume,
                    unitPrice: ahsp.unitPrice,
                    // Harga AHSP boleh null (belum tersedia): total ikut null agar
                    // factory membuat PRICE_UNRESOLVED — JANGAN fallback ke 0.
                    totalPrice: ahsp.unitPrice != null ? ahsp.unitPrice * volume : null,
                    category: ahsp.category || 'Pekerjaan',
                    sectionName: ahsp.category || 'Pekerjaan',
                    laborPrice: ahsp.totalLabor || 0,
                    materialPrice: ahsp.totalMaterial || 0,
                    equipmentPrice: ahsp.totalEquipment || 0,
                  });
                  return true;
                }
                // Tanpa proyek aktif: kembalikan false agar explorer menampilkan
                // peringatan, bukan toast sukses palsu (regresi F-01).
                return false;
              };

  return (
    <div
      className="pf-page"
      style={{
        minHeight: '100vh',
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
        color: 'var(--ez-color-text-primary)',
      }}
    >
      {/* PREMIUM FRAME — Layer 2 (outer dark frame) + Layer 3 (app panel) */}
      <div className="pf-frame">
        <div className="pf-panel">
      {/* Mobile Drawer Backdrop Overlay — WAJIB di dalam .pf-panel, konteks
          stacking yang sama dengan sidebar: .pf-frame membentuk stacking
          context sendiri (z-index 1), jadi backdrop di luar frame selalu
          melukis DI ATAS seluruh frame dan backdrop-filter-nya ikut
          mem-blur drawer (z-index 9999 sidebar hanya berlaku lokal di
          dalam frame). Di sini backdrop (z 9990) berada di bawah aside
          (z 9999): konten utama tetap ter-blur/gelap, drawer tetap tajam. */}
      {isMobile && mobileDrawerOpen && (
        <div
          className="ezrab-drawer-backdrop"
          onClick={() => setMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}
      {/* =========================================================================
          LEFT SIDEBAR (DESKTOP) / SLIDE-OVER OFF-CANVAS DRAWER (MOBILE)
         ========================================================================= */}
      <Sidebar
        activeMenu={activeMenu}
        onSelectMenu={(menu, projectId) => setActiveMenu(menu, projectId)}
        sidebarCollapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        isMobile={isMobile}
        mobileDrawerOpen={mobileDrawerOpen}
        onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        projectFilter={projectFilter}
        onSelectProjectFilter={(filter) => { setProjectFilter(filter); setActiveMenu('proyek', null, FILTER_TO_SLUG[filter]); }}
        projects={projects}
        currentProject={currentProject}
        onBackToLanding={onBackToLanding}
        onExitWorkspace={handleExitWorkspace}
        onOpenSettingsTab={(tab) => {
          setPengaturanActiveTab(tab);
          setActiveMenu('pengaturan', currentProjectId, tab);
        }}
        onCreateProject={() => setCreateModalOpen(true)}
      />

      {/* =========================================================================
          RIGHT MAIN AREA
         ========================================================================= */}
      <div
        className="pf-main"
        ref={mainScrollRef}
        style={{
          flexGrow: 1,
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          // DED Estimate AI + AI Document (pola app shell, ACC owner
          // 2026-11-10): halaman TIDAK scroll — scroll dikunci di sini dan
          // kedua fitur mengurus scroll internalnya sendiri.
          overflowY: (activeMenu === 'ded-ai' || activeMenu === 'dokumen-ai') ? 'hidden' : 'auto',
          // Lane C (C6): ruang bebas bawah untuk launcher asisten
          // melayang (fixed kanan bawah, ±74px + tarikan pegas 34px +
          // inset 24px) — kontrol bawah halaman (Simpan/Lanjut/total)
          // selalu bisa digeser keluar dari zona maskot. Mobile sudah
          // punya ruang bebas bottom-nav 96px; desktop kini 132px.
          // KECUALI menu app-shell terkunci (DED/Dokumen AI): wilayah
          // scroll-nya internal, jadi padding 132px di sini hanya
          // memotong tinggi shell dan menyisakan strip kosong di
          // bawah kartu (live 2026-12-18: "tampilan tercrop
          // bawahnya"). Ruang launcher untuk kedua menu itu hidup
          // di dalam scroll internalnya sendiri (dedAi.css .mk4-col).
          paddingBottom: isNarrowMobile
            ? 'calc(96px + var(--ezrab-safe-bottom, 0px))'
            : (activeMenu === 'ded-ai' || activeMenu === 'dokumen-ai') ? '0px' : '132px',
        }}
      >
        {/* TOPBAR (CLEAN, MINIMAL — breadcrumb menyatu dalam satu header).
            Disembunyikan PENUH di mode Ezrab Chat AI (owner 2026-10-27):
            header milik Chat AI sendiri yang memanjang penuh menggantikannya.
            Breadcrumb ikut hilang karena ia adalah prop TopBar ini. */}
        {activeMenu !== 'ezrab-ai' && (
        <TopBar
          breadcrumb={
            activeMenu !== 'dashboard' &&
            activeMenu !== 'material' &&
            activeMenu !== 'database-material' &&
            activeMenu !== 'material-harga' &&
            activeMenu !== 'harga' ? (
              <UnifiedBreadcrumb
                route={route}
                currentProject={currentProject}
                activeMenu={activeMenu}
                onNavigate={(menu, projectId) => setActiveMenu(menu, projectId)}
                projectFilter={projectFilter}
                settingsTab={
                  activeMenu === 'pengaturan'
                    ? pengaturanActiveTab === 'profile'
                      ? t('dash.set_tab_profile')
                      : pengaturanActiveTab === 'workspace' || pengaturanActiveTab === 'company'
                      ? t('dash.set_tab_company')
                      : pengaturanActiveTab === 'users'
                      ? t('dash.set_tab_team')
                      : pengaturanActiveTab === 'roles'
                      ? t('dash.set_tab_roles')
                      : pengaturanActiveTab === 'notifications'
                      ? t('dash.set_tab_notif')
                      : pengaturanActiveTab === 'calculation' || pengaturanActiveTab === 'ded-volume'
                      ? t('dash.set_tab_ded')
                      : pengaturanActiveTab === 'rab' || pengaturanActiveTab === 'estimator'
                      ? t('dash.set_tab_estimator')
                      : pengaturanActiveTab === 'master-data'
                      ? t('dash.set_tab_master')
                      : pengaturanActiveTab === 'export' || pengaturanActiveTab === 'documents'
                      ? t('dash.set_tab_docs')
                      : pengaturanActiveTab === 'schedule'
                      ? t('dash.set_tab_schedule')
                      : pengaturanActiveTab === 'cost'
                      ? t('dash.set_tab_cost')
                      : pengaturanActiveTab === 'integrations'
                      ? t('dash.set_tab_integrations')
                      : pengaturanActiveTab === 'audit-log'
                      ? t('dash.set_tab_audit')
                      : pengaturanActiveTab === 'security'
                      ? t('dash.set_tab_security')
                      : pengaturanActiveTab === 'subscription'
                      ? t('dash.set_tab_billing')
                      : t('dash.set_tab_system')
                    : undefined
                }
              />
            ) : undefined
          }
          isMobile={isMobile}
          isNarrowMobile={isNarrowMobile}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
          onNavigate={(menu, tab) => {
            if (tab) {
              setPengaturanActiveTab(tab);
            }
            if (menu === 'landing') {
              if (onBackToLanding) onBackToLanding();
            } else {
              setActiveMenu(menu, currentProjectId, tab);
            }
          }}
          onLogout={handleWorkspaceLogout}
          projects={projects}
          onOpenProject={(id) => {
            setCurrentProjectId(id);
            setActiveMenu('rab-estimasi', id);
          }}
          onCreateProject={() => setCreateModalOpen(true)}
          tryoutRole={effectiveTryoutRole ?? tryoutRole}
          tryoutEffective={effectiveTryoutRole !== null}
          onTryoutRoleChange={handleTryoutRoleChange}
        />
        )}

        {activeRole && (
          <div
            role="status"
            style={{
              display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap',
              margin: '12px 16px 0', padding: '10px 14px', borderRadius: '12px',
              fontSize: '13px', lineHeight: 1.5, flexShrink: 0,
              background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af',
            }}
          >
            <strong>{activeRole.focusLabel}</strong>
            <span>
              {activeRole.id === 'estimator'
                ? 'Anda editor resmi RAB & harga — usulan role lain menunggu persetujuan Anda di panel Usulan & Persetujuan.'
                : activeRole.id === 'direksi'
                  ? 'Anda melihat versi resmi + riwayat perubahan dan memberi persetujuan akhir — tanpa edit RAB.'
                  : 'Perubahan harga/volume Anda menjadi usulan — resmi sesudah disetujui Estimator.'}
            </span>
          </div>
        )}

        {tryoutAccess === 'read' && (
          <div
            role="status"
            style={{
              display: 'flex', gap: '10px', alignItems: 'flex-start',
              margin: '12px 16px 0', padding: '11px 14px', borderRadius: '12px',
              fontSize: '13.5px', lineHeight: 1.5, flexShrink: 0,
              background: 'var(--ez-hue-amber-bg, #FFFBEB)',
              border: '1px solid var(--ez-hue-amber-border, #FDE68A)',
              color: '#92400E',
            }}
          >
            <Eye size={16} style={{ flex: 'none', marginTop: '2px' }} aria-hidden="true" />
            <span>{tryoutReadOnlyBanner(tryoutRole)}</span>
          </div>
        )}

        {/* Pemberitahuan pemulihan storage (M-24): tampil di semua
            menu agar data proyek yang tidak terbaca tidak hilang
            diam-diam. */}
        <StorageRecoveryBanner />

        {/* =========================================================================
            MAIN VIEW (PROYEK, DAFTAR PEKERJAAN, MAGIC AI, QTO, OR DASHBOARD)
           ========================================================================= */}
        {/* minHeight: 0 WAJIB: wrapper ini adalah flex item dari .pf-main.
            Tanpa itu, min-height:auto (= ukuran konten) menahan wrapper
            setinggi konten <main> (terukur 2977px di HP), sehingga rantai
            flex app shell DED + Dokumen AI putus — <main> ikut setinggi
            konten, wilayah scroll internal tidak pernah aktif, dan bawah
            halaman terpotong oleh .pf-main overflow hidden. */}
        <div key={activeMenu} className="ezr-menu-enter" style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {hasRouteError ? (
          <main style={{ padding: '48px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)', display: 'grid', placeItems: 'center' }}>
            <section style={{ maxWidth: '480px', textAlign: 'center', background: 'var(--ez-color-surface)', border: '1px solid var(--ez-color-border)', borderRadius: '22px', padding: '32px' }}>
              <FolderKanban size={32} color="var(--ez-color-text-muted)" style={{ margin: '0 auto 14px' }} />
              <h1 style={{ fontSize: '20px', color: 'var(--ez-color-text-primary)', marginBottom: '8px' }}>{route.scope === 'project' ? t('dash.err_project_title') : t('dash.err_page_title')}</h1>
              <p style={{ color: 'var(--ez-color-text-muted)', fontSize: '13px', lineHeight: 1.6, marginBottom: '20px' }}>{route.scope === 'project' ? t('dash.err_project_desc') : t('dash.err_page_desc')}</p>
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <button onClick={() => setActiveMenu('dashboard')} style={{ padding: '10px 16px', background: 'var(--ez-color-primary)', color: '#FFFFFF', borderRadius: '8px', fontWeight: 700, border: 'none', cursor: 'pointer' }}>{t('dash.err_go_dashboard')}</button>
                <button onClick={() => setActiveMenu('proyek', null)} style={{ padding: '10px 16px', background: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-primary)', borderRadius: '8px', fontWeight: 600, border: '1px solid var(--ez-color-border)', cursor: 'pointer' }}>{t('dash.err_view_projects')}</button>
              </div>
            </section>
          </main>
        ) : activeMenu === 'proyek' ? (
          <main style={{ padding: isNarrowMobile ? '14px 14px 20px' : '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            {isNarrowMobile ? (
              <MobileProjectsV3
                projects={projects}
                initialFilter={projectFilter}
                onFilterChange={(f) => { setProjectFilter(f); setActiveMenu('proyek', null, FILTER_TO_SLUG[f]); }}
                onCreateProject={() => setCreateModalOpen(true)}
                onOpenProject={(projectId) => {
                  setCurrentProjectId(projectId);
                  setActiveMenu('manajemen-proyek', projectId);
                }}
              />
            ) : (
            <ProjectsView
              projects={projects}
              activities={derivedActivities}
              initialFilter={projectFilter}
              onFilterChange={(f) => { setProjectFilter(f); setActiveMenu('proyek', null, FILTER_TO_SLUG[f]); }}
              onCreateProject={() => setCreateModalOpen(true)}
              onOpenMagicAi={() => openEzrabAI({ mode: 'chat', projectId: currentProjectId, projectName: currentProject?.name, source: 'other' })}
              onNavigateToTab={(tab) => setActiveMenu(tab)}
              onOpenProject={(projectId, menu = 'manajemen-proyek') => {
                setCurrentProjectId(projectId);
                setActiveMenu(menu, projectId);
              }}
            />
            )}
          </main>
        ) : (activeMenu === 'daftar-pekerjaan' || activeMenu === 'pekerjaan' || activeMenu === 'qto-daftar') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <DaftarPekerjaanView
              onNavigateToCalculator={(calcId, qtoId) => {
                setActiveCalcId(calcId || 'BOWPLANK');
                setActiveCalcQtoId(qtoId || null);
                setActiveMenu('qto-vc', currentProjectId, calcId || 'BOWPLANK');
              }}
              onNavigateToTab={(tab) => setActiveMenu(tab)}
            />
          </main>
        ) : (activeMenu === 'ai-assistant' || activeMenu === 'magic-ai' || activeMenu === 'ded-rab') ? (
          <main style={{ minHeight: 'calc(100vh - 64px)' }}>
            <MagicAiSuperView
              initialMode={route.mode}
              currentProject={currentProject}
              projects={projects}
              projectRabItems={projectRabItems}
              onSelectProject={(projectId) => {
                setCurrentProjectId(projectId);
                setActiveMenu(activeMenu, projectId);
              }}
              onNavigateToTab={(tab) => setActiveMenu(tab)}
              onAddRabItemDirect={createRabItemDirect}
              onOpenFloatingChat={() => setCoAssistantMode('compact')}
              onBackToDashboard={() => setActiveMenu('dashboard')}
              onOpenRabDetail={(targetProjectId?: string) => {
                const pid = targetProjectId || currentProjectId;
                if (pid) {
                  setCurrentProjectId(pid);
                }
                setActiveMenu('rab-estimasi', pid);
              }}
            />
          </main>
        ) : activeMenu === 'ezrab-ai' ? (
          <main style={{ minHeight: 'calc(100vh - 64px)', background: 'var(--ez-color-background)' }}>
            <EzrabAiView />
          </main>
        ) : activeMenu === 'desain-rab' ? (
          <main style={{ minHeight: 'calc(100vh - 64px)', background: 'var(--ez-color-background)' }}>
            <Suspense fallback={null}>
              <ChatToRabWorkspaceLazy />
            </Suspense>
          </main>
        ) : activeMenu === 'ded-ai' ? (
          <main className="pf-main-locked" style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--ez-color-background)' }}>
            {/* Ronde 5 (2026-12-03): teruskan projectId tujuan ke
                route — tanpa itu route ditulis proyek ambient dan
                efek sinkronisasi route di atas membatalkan target
                finalisasi DED (cacat live Push #21). */}
            <DedAiEstimateView onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)} />
          </main>
        ) : activeMenu === 'dokumen-ai' ? (
          <main className="pf-main-locked" style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--ez-color-background)' }}>
            <DokumenAiView onNavigateToMenu={(menu) => setActiveMenu(menu)} />
          </main>
        ) : activeMenu === 'kredit-ai' ? (
          <main style={{ minHeight: 'calc(100vh - 64px)', background: 'var(--ez-color-background)' }}>
            <CreditPage onBack={() => setActiveMenu('dashboard')} />
          </main>
        ) : (activeMenu === 'rab-estimasi' ||
             activeMenu === 'rab-informasi-proyek' ||
             activeMenu === 'rab-spreadsheet' ||
             activeMenu === 'rab-rekapitulasi' ||
             activeMenu === 'rab-analisa-harga' ||
             activeMenu === 'rab-kurva-s' ||
             activeMenu === 'rab-catatan' ||
             activeMenu === 'rab-pengaturan') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            {isNarrowMobile && (
              <MobileRabQtoHeader
                family="rab"
                onSelectFamily={(fam) => { if (fam === 'qto') setActiveMenu('qto-rekap'); }}
                currentProject={currentProject}
                rabItems={projectRabItems}
                onOpenRelatedProject={() => { if (currentProject) setActiveMenu('manajemen-proyek', currentProject.id); }}
              />
            )}
            <RabEstimasiView
              key={activeMenu}
              projects={projects}
              initialTab={
                activeMenu === 'rab-informasi-proyek'
                  ? 'informasi-proyek'
                  : activeMenu === 'rab-rekapitulasi'
                  ? 'rekapitulasi'
                  : activeMenu === 'rab-analisa-harga'
                  ? 'analisa-harga'
                  : activeMenu === 'rab-kurva-s'
                  ? 'kurva-s'
                  : activeMenu === 'rab-catatan'
                  ? 'catatan'
                  : activeMenu === 'rab-pengaturan'
                  ? 'pengaturan'
                  : 'spreadsheet'
              }
              onNavigateToTab={(tab) => setActiveMenu(tab)}
            />
          </main>
        ) : activeMenu === 'manajemen-proyek' ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <ManajemenProyekView projects={projects} />
          </main>
        ) : (activeMenu === 'ahsp-2026' || activeMenu === 'ahsp' || activeMenu === 'analisa-ahsp') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <Suspense
              fallback={
                <div style={{ padding: '48px 24px', textAlign: 'center' }}>
                  <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '8px' }}>
                    Memuat katalog AHSP 2026…
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)' }}>
                    Data kanonis ±19 MB sedang dimuat. Mohon tunggu sebentar.
                  </div>
                </div>
              }
            >
            {isNarrowMobile ? (
              <MobileAhspExplorerLazy
                key={JSON.stringify(route.ahsp ?? {})}
                routeParams={route.ahsp}
                onAddAhspToRab={handleAddAhspToRab}
              />
            ) : (
              <AhspExplorerViewLazy
                routeParams={route.ahsp}
                onAddAhspToRab={handleAddAhspToRab}
              />
            )}
            </Suspense>
          </main>
        ) : (activeMenu === 'qto' || activeMenu === 'qto-rekap') ? (
          <main style={{ minHeight: 'calc(100vh - 64px)', padding: isNarrowMobile ? '20px 24px' : undefined }}>
            {isNarrowMobile ? (
              /* Gelombang 1 native: Rekapitulasi QTO di HP memakai
                 presentasi native dari data & handler yang sama
                 (useProject + qtoCategory). Header keluarga lama tidak
                 lagi dirender untuk menu ini. */
              <MobileQtoRekap
                onNavigateToCalculator={(calcId, qtoId) => {
                  setActiveCalcId(calcId || 'BOWPLANK');
                  setActiveCalcQtoId(qtoId || null);
                  setActiveMenu('qto-vc', currentProjectId, calcId || 'BOWPLANK');
                }}
                onNavigateToTab={(tab) => setActiveMenu(tab)}
              />
            ) : (
              <QtoRekapVolumeView
                onNavigateToCalculator={(calcId, qtoId) => {
                  setActiveCalcId(calcId || 'BOWPLANK');
                  setActiveCalcQtoId(qtoId || null);
                  setActiveMenu('qto-vc', currentProjectId, calcId || 'BOWPLANK');
                }}
              />
            )}
          </main>
        ) : (activeMenu === 'qto-vc' || activeMenu === 'volume-calculation') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <QtoCalculatorView
              initialCalcId={route.sub || activeCalcId}
              initialQtoId={activeCalcQtoId || undefined}
              onCalcChange={(calcId) => { if (route.sub !== calcId) { setActiveCalcId(calcId); setActiveMenu('qto-vc', currentProjectId, calcId); } }}
              onNavigateToTab={(tab) => setActiveMenu(tab)}
              onCreateProject={() => setCreateModalOpen(true)}
            />
          </main>
        ) : activeMenu === 'template-rab' ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <TemplateRabCatalogView
              currentProject={currentProject}
              projects={projects}
              pendingNewProjectIdentity={pendingTemplateIdentity}
              onClearPendingNewProjectIdentity={() => setPendingTemplateIdentity(null)}
              onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)}
              onApplyTemplate={(template, params, targetProjectId, newProjectMeta, detailLevel, selectedOptionalIds, adjustments) => {
                const tplService = RabTemplateService.getInstance();
                const meta: NonNullable<typeof newProjectMeta> = newProjectMeta ?? {};
                const detail = detailLevel || 'PROFESSIONAL';
                const optionals = selectedOptionalIds || [];
                let effectiveProjectId: string | undefined = targetProjectId;
                // D-29 (carry-through, OD-06 opsi (a)): penyesuaian yang
                // dikutip konfigurator DITERAPKAN ke proyek yang dibuat.
                // Proyek BARU dibuat dengan konfigurasi dari penyesuaian
                // (overhead/profit/PPN yang sama dengan kuotasi); proyek
                // yang sudah ada TIDAK diubah konfigurasinya — kuotasi
                // untuk target itu sudah memakai konfigurasinya sendiri.
                const newProjectConfig = adjustments
                  ? adjustmentsToNewProjectConfig(adjustments)
                  : null;

                const applyItems = (projectId: string, generatedItems: RabItem[]) => {
                  // D-29: waste dibakar ke volume item non-HSP dengan
                  // FUNGSI YANG SAMA dengan kuotasi konfigurator — item
                  // yang masuk RAB adalah item yang dikutip.
                  const itemsToAdd = adjustments
                    ? applyWasteToItems(generatedItems, adjustments.wastePercent).items
                    : generatedItems;
                  bulkAddRabItems(itemsToAdd, projectId);
                };
                const saveMaterialSelections = (projectId: string, createdProject?: Project) => {
                  // m-20: pilihan material konfigurator disimpan ke
                  // proyek sebagai catatan spesifikasi (tidak mengubah
                  // harga — harga mengikuti template/AHSP).
                  const materialOverrides = meta.materialOverrides;
                  if (!materialOverrides || Object.keys(materialOverrides).length === 0) return;
                  const targetProject =
                    createdProject ?? projects.find((p) => p.id === projectId);
                  updateProject(projectId, {
                    parameters: {
                      ...(targetProject?.parameters || {}),
                      materialSpecSelections: materialOverrides,
                    },
                  });
                };

                if (!targetProjectId) {
                  // Target NEW (m-14): generate dulu TANPA proyek —
                  // template 0 item tidak boleh melahirkan proyek
                  // kosong diam-diam.
                  const probe = tplService.generateRabFromTemplate(
                    template,
                    params,
                    undefined,
                    detail,
                    optionals
                  );
                  if (!probe.items || probe.items.length === 0) {
                    showToast(
                      'Template tidak menghasilkan item RAB dengan parameter ini — proyek tidak dibuat. Sesuaikan parameter template.',
                      'warning'
                    );
                    return;
                  }
                  // Identitas proyek baru (M-06/M-14): identitas form
                  // menang; luas lahan tidak dikarang (kosong tetap
                  // kosong); creationMethod 'template'.
                  const identity = meta.identity;
                  const newProj = createProject({
                    name: meta.name || template.name,
                    buildingType:
                      identity?.buildingType || templateCategoryToBuildingType(template.category),
                    buildingArea:
                      identity?.buildingArea && identity.buildingArea > 0
                        ? identity.buildingArea
                        : meta.buildingArea,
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
                  });
                  effectiveProjectId = newProj.id;
                  // Generate ulang dengan id proyek baru (otoritatif);
                  // hasil probe menjadi cadangan bila generate ulang
                  // kosong (bulkAdd menstempel projectId tujuan).
                  const result = tplService.generateRabFromTemplate(
                    template,
                    params,
                    effectiveProjectId,
                    detail,
                    optionals
                  );
                  applyItems(effectiveProjectId, result.items.length > 0 ? result.items : probe.items);
                  saveMaterialSelections(effectiveProjectId, newProj);
                  // Konteks proyek-baru terpakai oleh penerapan ini —
                  // klik berikutnya di katalog kembali ke perilaku
                  // mandiri (target proyek aktif = proyek baru ini,
                  // dedupe P1 menjaga item tidak dobel).
                  setPendingTemplateIdentity(null);
                  setActiveMenu('rab-estimasi', effectiveProjectId);
                  return {
                    projectId: effectiveProjectId,
                    projectName: newProj.name,
                    createdNewProject: true,
                  };
                }

                const existingProjectId = targetProjectId;
                const appliedProjectName =
                  projects.find((p) => p.id === existingProjectId)?.name ??
                  currentProject?.name ??
                  'Proyek';
                const result = tplService.generateRabFromTemplate(
                  template,
                  params,
                  existingProjectId,
                  detail,
                  optionals
                );
                if (!result.items || result.items.length === 0) {
                  showToast(
                    'Template tidak menghasilkan item RAB dengan parameter ini — tidak ada item yang ditambahkan. Sesuaikan parameter template.',
                    'warning'
                  );
                  return;
                }
                applyItems(existingProjectId, result.items);
                saveMaterialSelections(existingProjectId);
                setPendingTemplateIdentity(null);
                setActiveMenu('rab-estimasi', existingProjectId);
                return {
                  projectId: existingProjectId,
                  projectName: appliedProjectName,
                  createdNewProject: false,
                };
              }}
            />
          </main>
        ) : activeMenu === 'dokumen-tender' ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <TenderDocumentsView
              onNavigateToTab={(tab) => setActiveMenu(tab)}
              currentProject={currentProject}
              rabItems={projectRabItems}
              scheduleTasks={projectScheduleTasks}
              kurvaSData={projectKurvaSData}
              onSelectProject={(p) => setCurrentProjectId(p.id)}
            />
          </main>
        ) : (activeMenu === 'keuangan-proyek' || activeMenu === 'keuangan' || activeMenu === 'termin' || activeMenu === 'invoice' || activeMenu === 'pemasukan' || activeMenu === 'pengeluaran' || activeMenu === 'cash-flow') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <ProjectFinanceView
              currentProject={currentProject}
              projects={projects}
              rabItems={projectRabItems}
              initialTab={(route.sub as any) ||
                (activeMenu === 'termin'
                  ? 'terms'
                  : activeMenu === 'invoice'
                  ? 'invoices'
                  : activeMenu === 'pemasukan'
                  ? 'payments'
                  : activeMenu === 'pengeluaran'
                  ? 'expenses'
                  : activeMenu === 'cash-flow'
                  ? 'cashflow'
                  : 'overview')
              }
              onTabChange={(tab) => { if (route.sub !== tab) setActiveMenu('keuangan-proyek', currentProjectId, tab); }}
              onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)}
            />
          </main>
        ) : (activeMenu === 'laporan' || activeMenu === 'boq' || activeMenu === 'rekapitulasi') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <LaporanView projects={projects} rabItems={projectRabItems} initialTab={(route.sub as any) || ((activeMenu as string) === 'boq' ? 'boq' : 'rekapitulasi')} onTabChange={(tab) => { if (route.sub !== tab) setActiveMenu('laporan', currentProjectId, tab); }} onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'material' || activeMenu === 'database-material' || activeMenu === 'material-harga' || activeMenu === 'harga') ? (
          <main style={{ padding: 0, minHeight: 'calc(100vh - 64px)' }}>
            <MaterialDatabaseView initialTab="MATERIALS" onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'upah' || activeMenu === 'database-upah') ? (
          <main style={{ padding: 0, minHeight: 'calc(100vh - 64px)' }}>
            <MaterialDatabaseView initialTab="LABOR" onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'alat' || activeMenu === 'database-alat') ? (
          <main style={{ padding: 0, minHeight: 'calc(100vh - 64px)' }}>
            <MaterialDatabaseView initialTab="EQUIPMENT" onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'harga-proyek' || activeMenu === 'project-price') ? (
          <main style={{ padding: 0, minHeight: 'calc(100vh - 64px)' }}>
            <MaterialDatabaseView initialTab="PROJECT_PRICE" onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'master-pricing') ? (
          <main style={{ padding: 0, minHeight: 'calc(100vh - 64px)' }}>
            <Suspense fallback={<div style={{ padding: 24 }}>Memuat konsol harga master…</div>}>
              <MasterPricingAdminViewLazy />
            </Suspense>
          </main>
        ) : (activeMenu === 'resource-library' || activeMenu === 'suppliers') ? (
          <main style={{ padding: 0, background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <ResourceLibraryView initialTab="SUPPLIERS" onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : (activeMenu === 'kurva-s' || activeMenu === 'jadwal') ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <ManajemenProyekView projects={projects} initialSection={activeMenu === 'jadwal' ? 'jadwal' : 'kurva-s'} />
          </main>
        ) : activeMenu === 'export' ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <LaporanView projects={projects} rabItems={projectRabItems} initialTab={(route.sub as any) || ((activeMenu as string) === 'boq' ? 'boq' : 'rekapitulasi')} onTabChange={(tab) => { if (route.sub !== tab) setActiveMenu('laporan', currentProjectId, tab); }} onNavigateToTab={(tab) => setActiveMenu(tab)} />
          </main>
        ) : activeMenu === 'pengaturan' ? (
          <main style={{ padding: '20px 24px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            <PengaturanView
              initialTab={pengaturanActiveTab}
              initialScope={route.scope === 'project' ? 'PROJECT' : 'GLOBAL'}
              onNavigateTab={(tab) => setActiveMenu(tab)}
              onTabChange={(tab) => { if (route.sub !== tab) { setPengaturanActiveTab(tab); setActiveMenu('pengaturan', currentProjectId, tab); } }}
              onLogout={handleWorkspaceLogout}
            />
          </main>
        ) : activeMenu === 'subscription' ? (
          <main style={{ padding: isNarrowMobile ? '16px 14px' : '24px 28px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)' }}>
            {selectedPlanId && (
              <div
                role="status"
                style={{
                  marginBottom: '16px',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  border: '1px solid var(--ez-hue-amber-border, #FDE68A)',
                  background: 'var(--ez-hue-amber-bg, #FFFBEB)',
                  color: 'var(--ez-color-text-primary)',
                  fontSize: '13.5px',
                  fontWeight: 600,
                }}
              >
                Paket {(({ free: 'Free', starter: 'Starter', professional: 'Professional', business: 'Business' } as Record<string, string>)[selectedPlanId] || selectedPlanId)} dipilih — pembayaran belum tersedia. Paket Anda saat ini: <strong>Gratis</strong>.
              </div>
            )}
            <PricingSection onSelectPlan={(planId) => setSelectedPlanId(planId)} />
          </main>
        ) : activeMenu === 'blog-admin' ? (
          // CMS blog — internal, tidak ada di sidebar. Gate capability di BlogAdminPage.
          <BlogAdminPage />
        ) : (
          <main data-tour="dashboard" style={{ padding: isNarrowMobile ? '14px 14px 20px' : '24px 28px', background: 'var(--ez-color-background)', minHeight: 'calc(100vh - 64px)', display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {isNarrowMobile ? (
              <MobileHomeV3
                projects={projects}
                currentProject={currentProject}
                onNavigate={(menu, projectId) => {
                  if (menu === '__menu__') {
                    setMobileSheet('menu');
                  } else if (projectId) {
                    setCurrentProjectId(projectId);
                    setActiveMenu(menu, projectId);
                  } else {
                    setActiveMenu(menu);
                  }
                }}
                onCreateProject={() => setCreateModalOpen(true)}
                onOpenProjects={(filter) => {
                  setProjectFilter(filter);
                  setActiveMenu('proyek', null);
                }}
              />
            ) : (
            <DashboardViewSwitcher
              projects={projects}
              activities={derivedActivities}
              onCreateProject={() => setCreateModalOpen(true)}
              onSelectProject={(projectId, menu = 'manajemen-proyek') => {
                setCurrentProjectId(projectId);
                setActiveMenu(menu, projectId);
              }}
              onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)}
              onNavigateToProjects={(filter) => {
                setProjectFilter(filter);
                setActiveMenu('proyek', null);
              }}
              onOpenMagicAi={(mode?: 'chat' | 'ded-rab', prompt?: string) => {
                // Fase 1: semua pintu dashboard lewat resolver. DED eksplisit
                // (kartu Upload DED) → ded-ai; generik → chat ezrab-ai.
                // Catatan: ini mengubah tujuan DED dashboard dari SuperView
                // (magic-ai) ke DedAiEstimateView (ded-ai) — dua permukaan
                // DED belum digabung, route /app/magic-ai tetap SuperView.
                // D-30 (Batch G2): prompt diteruskan ke openEzrabAI sebagai
                // prefill (initialPrompt — TIDAK autosend), sehingga tombol
                // "Lihat Analisis" membawa konteks analisisnya, bukan chat
                // kosong.
                if (mode === 'ded-rab') {
                  openEzrabAI({ mode: 'ded', projectId: currentProjectId, projectName: currentProject?.name, source: 'dashboard' });
                } else {
                  openEzrabAI({ mode: 'chat', prompt, projectId: currentProjectId, projectName: currentProject?.name, source: 'dashboard' });
                }
              }}
              onOpenSubscription={() => setActiveMenu('subscription')}
              onResetData={handleResetData}
            />
            )}
          </main>
        )}
        </div>
      </div>

      {/* =========================================================================
          CENTRALIZED + PROYEK BARU MODAL (THE 4 KICKOFF PATHWAYS)
         ========================================================================= */}
      <CreateProjectModal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreateProject={(projectData) => {
          const newProj = createProject(projectData);
          handleProjectCreated(newProj);
          return newProj;
        }}
        onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)}
        onOpenTemplateWithIdentity={(identity) => {
          setPendingTemplateIdentity(identity);
          setActiveMenu('template-rab', null);
        }}
        activeProject={currentProject ? { id: currentProject.id, name: currentProject.name } : null}
        existingProjectNames={projects.map((p) => p.name)}
        onOpenMagicAiWithPrompt={(prompt, projectId, projectName, options) => {
          // Opsi A (2026-11-11): "Mulai dengan AI" (Magic AI) membuka
          // percakapan KANONIS mode rab-generator; keputusan proyek +
          // metadata + idempotensi di modal (projectCreationIntent).
          // R1: pakai ID terusan modal, bukan currentProject closure.
          // 2026-11-26 (alur proyek baru): teruskan greeting/saran dari
          // form agar Chat AI menyapa duluan memakai nama proyek.
          openEzrabAI({ mode: 'rab-generator', prompt, projectId: projectId ?? null, projectName, source: 'create-project', greeting: options?.greeting, greetingSuggestions: options?.greetingSuggestions });
        }}
      />

      {/* =========================================================================
          LIGHTWEIGHT ONBOARDING TOUR MODAL (DISMISSIBLE / RE-TRIGGERABLE)
         ========================================================================= */}
      {/* =========================================================================
          MOBILE BOTTOM NAVIGATION BAR (< 768px)
         ========================================================================= */}
      {isNarrowMobile && (
        <>
          <MobileBottomNavV3
            activeTab={
              mobileSheet === 'menu'
                ? 'menu'
                : activeMenu === 'dashboard'
                  ? 'beranda'
                  : activeMenu === 'proyek'
                    ? 'proyek'
                    : activeMenu === 'ezrab-ai' || activeMenu === 'ai-assistant'
                      ? 'chat'
                      : null
            }
            onTab={(tab: MobileNavTab) => {
              if (tab === 'beranda') {
                setMobileSheet(null);
                setActiveMenu('dashboard');
              } else if (tab === 'proyek') {
                setMobileSheet(null);
                setActiveMenu('proyek', null);
              } else if (tab === 'chat') {
                setMobileSheet(null);
                setActiveMenu('ezrab-ai');
              } else {
                setMobileSheet('menu');
              }
            }}
            onCreateProject={() => {
              setMobileSheet(null);
              setCreateModalOpen(true);
            }}
          />
          {mobileSheet === 'menu' && (
            <MobileMenuSheet
              activeMenu={activeMenu}
              onSelectMenu={(menu) => {
                setMobileSheet(null);
                setActiveMenu(menu);
              }}
              onOpenSubscription={() => {
                setMobileSheet(null);
                setActiveMenu('subscription');
              }}
              onOpenTutorial={() => {
                setMobileSheet(null);
                openDashboardTour();
              }}
              onClose={() => setMobileSheet(null)}
            />
          )}
        </>
      )}



      {/* EZRAB Floating Launcher (Bottom-Right, safe from mobile bottom nav; hidden in AI views per Single-Mascot Rule) */}
      {activeMenu !== 'magic-ai' && activeMenu !== 'ai-assistant' && activeMenu !== 'ded-rab' && activeMenu !== 'ezrab-ai' && activeMenu !== 'ded-ai' && activeMenu !== 'dokumen-ai' && (
        <>
          <EzrabCoAssistantLauncher
            isOpen={coAssistantMode !== 'closed' && coAssistantMode !== 'minimized'}
            onClick={() => setCoAssistantMode('compact')}
            hasActiveContext={Boolean(currentProject)}
          />

          {/* EZRAB Co-Assistant Floating Panel */}
          <EzrabCoAssistantChatbox
            mode={coAssistantMode}
            onModeChange={setCoAssistantMode}
            currentProject={currentProject}
            projectRabItems={projectRabItems}
            projectQtoItems={projectQtoItems}
            projects={projects}
            currentProjectId={currentProjectId}
            activeModule={activeMenu}
            userRole={coAssistantUserRole}
            onSelectProject={(pId) => {
              setCurrentProjectId(pId);
              setActiveMenu(activeMenu, pId);
            }}
            onAddRabItemDirect={createRabItemDirect}
            onOpenSuperView={() => {
              setCoAssistantMode('closed');
              openEzrabAI({ mode: 'chat', projectId: currentProjectId, projectName: currentProject?.name, source: 'copilot' });
            }}
          />
        </>
      )}
        </div>
      </div>
      {/* Checklist onboarding hanya di Dashboard (audit 2026-11-03 F-DB-05):
          panel terbuka menutupi kolom harga pada view data (Database, RAB,
          Laporan) di semua view non-dashboard. Progres tetap tersimpan dan
          checklist muncul lagi saat kembali ke Dashboard. */}
      {activeMenu === 'dashboard' && <FirstProjectChecklist onCreateProject={() => setCreateModalOpen(true)} />}

      {/* Toast try-out 5 peran (mockup): penolakan izin & konfirmasi masuk
          peran. Posisi bawah-tengah, hilang otomatis setelah 4,2 detik. */}
      {tryoutToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: '22px',
            transform: 'translateX(-50%)',
            maxWidth: 'min(92vw, 520px)',
            width: 'max-content',
            background: tryoutToast.kind === 'denied' ? '#B91C1C' : '#15803D',
            color: '#FFFFFF',
            borderRadius: '12px',
            padding: '13px 18px',
            fontSize: '14px',
            fontWeight: 600,
            lineHeight: 1.5,
            boxShadow: '0 18px 44px rgba(22, 42, 84, .13)',
            zIndex: 60,
          }}
        >
          {tryoutToast.message}
        </div>
      )}
    </div>
  );
};

export default WorkspaceView;


