import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  Coins,
  Sparkles,
  Calculator,
  Layers,
  Database,
  Ruler,
  LineChart,
  FileText,
  Settings,
  X,
  ChevronDown,
  Files,
  CheckCircle2,
  Receipt,
  Package,
  HardHat,
  Truck,
  Tag,
  FileSpreadsheet,
  FileCheck,
  Calendar,
  Building2,
  Plus,
  Check,
  HelpCircle,
  Info,
  LogOut,
  User as UserIcon,
  Zap,
  Crown,
} from 'lucide-react';
import { Project } from '../../types';
import { useI18n } from '../../i18n';
import { RabTemplateService } from '../../services/rabTemplateService';
import { useCreditSimulation } from '../../ai-credits/useCreditSimulation';
import { sidebarBillingText } from '../../ai-credits/balanceLoadPolicy';
import { EXPAND_SIDEBAR_SUBMENU_EVENT, type SidebarSubmenuId } from '../onboarding/sidebarSubmenuEvents';
import { countProjectsByStatus, getProjectStatusKey } from '../projects/projectListMetrics';

export interface SidebarProps {
  activeMenu: string;
  onSelectMenu: (menu: string, projectId?: string | null) => void;
  sidebarCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobile: boolean;
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
  projectFilter: string;
  onSelectProjectFilter: (filter: string) => void;
  projects: Project[];
  currentProject: Project | null;
  onBackToLanding?: () => void;
  /**
   * D-32 (Batch G2, OD-01(a)): keluar workspace lewat alur terpusat
   * logoutAll (milik WorkspaceView). Bila tidak diisi, tombol Keluar
   * mundur ke onBackToLanding. Klik logo tetap memakai onBackToLanding
   * (navigasi polos, bukan keluar).
   */
  onExitWorkspace?: () => void;
  onOpenSettingsTab?: (tab: string) => void;
  /** Buka modal Buat Proyek Baru (dimiliki WorkspaceView). */
  onCreateProject?: () => void;
}

interface NavItemDef {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; color?: string; className?: string }>;
  badge?: string | number;
  badgeType?: 'primary' | 'success' | 'neutral';
  /** Item AI: render dengan identitas ungu khusus (token --ez-ai-*). */
  ai?: boolean;
  matchMenu?: (active: string) => boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeMenu,
  onSelectMenu,
  sidebarCollapsed,
  onToggleCollapse,
  isMobile,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  projectFilter,
  onSelectProjectFilter,
  projects,
  currentProject,
  onBackToLanding,
  onExitWorkspace,
  onOpenSettingsTab,
  onCreateProject,
}) => {
  const { t } = useI18n();
  /* Billing aktif (owner 2026-10-27): kartu bawah sidebar BUKAN lagi
   * teks hardcode "Estimator Pro / estimator@ezrab.id", melainkan paket
   * yang sedang dipakai menurut simulasi kredit (satu-satunya sumber
   * paket di frontend saat ini; backend billing belum live, jadi
   * selalu dilabeli simulasi). Default mock = starter. */
  const { balance, source: balanceSource, loading: balanceLoading } = useCreditSimulation();
  const billingPlan = balance.plan;
  // Grup submenu mulai TERTUTUP agar sidebar ringkas (perintah owner 2026-11-03:
  // detail disembunyikan dulu, tampil saat grup diklik). Grup yang memuat menu
  // aktif dibuka otomatis oleh effect akordeon di bawah.
  const [proyekSubmenuOpen, setProyekSubmenuOpen] = useState(false);
  // Floating pill toggle: slides sidebar completely away (manual only, no auto-expand)
  const [isHidden, setIsHidden] = useState(false);
  const [rabSubmenuOpen, setRabSubmenuOpen] = useState(false);
  const [databaseSubmenuOpen, setDatabaseSubmenuOpen] = useState(false);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ top: number; label: string } | null>(null);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  // Mode rel ikon (keputusan owner 2026-11-04): di desktop sidebar TIDAK
  // pernah hilang total — tombol "sembunyikan" kini berhenti di rel ikon
  // 72px agar ikon menu minimal selalu tampil dan bisa diklik. isHidden
  // (state lokal pill) dan sidebarCollapsed (prop) sama-sama berarti rel.
  const railMode = !isMobile && (sidebarCollapsed || isHidden);

  // Volume Calculation Submenu Items
  const volumeSubItems = [
    {
      id: 'qto-vc',
      label: t('nav.volume_kalkulator'),
      icon: Calculator,
      match: (m: string) => m === 'qto-vc' || m === 'volume-calculation',
    },
    {
      id: 'qto',
      label: t('nav.rekap_qto'),
      icon: Ruler,
      match: (m: string) => m === 'qto' || m === 'qto-rekap',
    },
  ];

  const isVolumeActive = volumeSubItems.some((sub) => sub.match(activeMenu));

  // RAB & Estimasi Submenu Items
  const rabSubItems = [
    {
      id: 'rab-informasi-proyek',
      label: t('nav.informasi_proyek'),
      icon: Info,
      match: (m: string) => m === 'rab-informasi-proyek',
    },
    {
      id: 'rab-spreadsheet',
      label: t('nav.rab_spreadsheet'),
      icon: FileSpreadsheet,
      match: (m: string) => m === 'rab-spreadsheet' || m === 'rab-estimasi',
    },
    {
      id: 'rab-rekapitulasi',
      label: t('nav.rekap_rab'),
      icon: FileCheck,
      match: (m: string) => m === 'rab-rekapitulasi',
    },
    {
      id: 'rab-analisa-harga',
      label: t('nav.analisa_harga'),
      icon: Calculator,
      match: (m: string) => m === 'rab-analisa-harga',
    },
    {
      id: 'rab-kurva-s',
      label: t('nav.kurva_s'),
      icon: LineChart,
      match: (m: string) => m === 'rab-kurva-s',
    },
    {
      id: 'rab-catatan',
      label: t('nav.catatan'),
      icon: FileText,
      match: (m: string) => m === 'rab-catatan',
    },
    {
      id: 'rab-pengaturan',
      label: t('nav.pengaturan_rab'),
      icon: Settings,
      match: (m: string) => m === 'rab-pengaturan',
    },
  ];

  const isRabActive = rabSubItems.some((sub) => sub.match(activeMenu));

  // Database Submenu Items
  const databaseSubItems = [
    {
      id: 'database-material',
      label: t('nav.material'),
      icon: Package,
      match: (m: string) => m === 'database-material' || m === 'material' || m === 'material-harga',
    },
    {
      id: 'ahsp-2026',
      label: t('nav.ahsp'),
      icon: Database,
      match: (m: string) => m === 'ahsp-2026' || m === 'ahsp' || m === 'analisa-ahsp',
    },
    {
      id: 'database-upah',
      label: t('nav.upah'),
      icon: HardHat,
      match: (m: string) => m === 'database-upah' || m === 'upah',
    },
    {
      id: 'database-alat',
      label: t('nav.alat'),
      icon: Truck,
      match: (m: string) => m === 'database-alat' || m === 'alat',
    },
    {
      id: 'harga-proyek',
      label: t('nav.harga_proyek'),
      icon: Tag,
      match: (m: string) => m === 'harga-proyek' || m === 'project-price',
    },
    {
      id: 'master-pricing',
      label: t('nav.master_pricing'),
      icon: Coins,
      match: (m: string) => m === 'master-pricing',
    },
  ];

  const isDatabaseActive = databaseSubItems.some((sub) => sub.match(activeMenu));

  // Akordeon ringkas: setiap pindah menu, hanya grup yang memuat menu aktif
  // yang terbuka; grup lain tertutup. Klik manual pada header grup tetap bisa
  // membuka/menutup bebas sampai navigasi berikutnya.
  useEffect(() => {
    setDatabaseSubmenuOpen(isDatabaseActive);
    setRabSubmenuOpen(isRabActive);
  }, [isDatabaseActive, isRabActive]);

  // D-16 / D-86 (Batch G2): tur terpandu meminta submenu dibuka sebelum
  // menyorot target di dalamnya (target di submenu tertutup tidak ada di
  // DOM → langkah dilewati). Event ini tidak memicu efek akordeon di
  // atas (isRabActive/isDatabaseActive tidak berubah selama tur), jadi
  // submenu tetap terbuka sampai navigasi berikutnya.
  useEffect(() => {
    const onExpand = (event: Event) => {
      const which = (event as CustomEvent<SidebarSubmenuId>).detail;
      if (which === 'rab') setRabSubmenuOpen(true);
      if (which === 'database') setDatabaseSubmenuOpen(true);
    };
    window.addEventListener(EXPAND_SIDEBAR_SUBMENU_EVENT, onExpand);
    return () => window.removeEventListener(EXPAND_SIDEBAR_SUBMENU_EVENT, onExpand);
  }, []);

  // Counts for Project Statuses — W1: satu klasifikasi saling eksklusif
  // (arsip menang) agar proyek selesai+terarsip tidak terhitung dua tab
  // dan angka sidebar sama dengan Beranda/tab Proyek/Semua Proyek.
  const statusCounts = countProjectsByStatus(projects);
  const totalProjects = statusCounts.total;
  const draftCount = statusCounts.draft;
  const inProgressCount = statusCounts.berjalan;
  const completedCount = statusCounts.selesai;
  const archivedCount = statusCounts.arsip;

  // Real template count from RAB template registry (never hardcoded)
  const templateCount = RabTemplateService.getInstance().getAllTemplates().length;

  const handleMouseEnterItem = (e: React.MouseEvent<HTMLElement>, label: string, id: string) => {
    setHoveredItemId(id);
    if (railMode) {
      const rect = e.currentTarget.getBoundingClientRect();
      setTooltipPos({ top: rect.top + rect.height / 2, label });
    }
  };

  const handleMouseLeaveItem = () => {
    setHoveredItemId(null);
    setTooltipPos(null);
  };

  const isItemActive = (item: NavItemDef): boolean => {
    if (item.matchMenu) return item.matchMenu(activeMenu);
    return activeMenu === item.id;
  };

  const mainNavItems: NavItemDef[] = [
    {
      id: 'dashboard',
      label: t('nav.home'),
      icon: LayoutDashboard,
    },
    // Proyek is handled with dedicated dropdown (Portofolio, Volume/QTO, Jadwal/Manajemen)
    // RAB & Estimasi is handled with dedicated dropdown (Spreadsheet, Rekapitulasi, AHSP, Kurva S, Catatan, Pengaturan)
    // AI section: exactly 3 items (per Director order 2026-10-08)
    {
      id: 'ezrab-ai',
      label: t('nav.chat_ai'),
      icon: Sparkles,
      badge: 'AI',
      badgeType: 'primary',
      ai: true,
      matchMenu: (menu) => menu === 'ezrab-ai' || menu === 'ai-assistant',
    },
    {
      id: 'ded-ai',
      label: t('nav.ded_ai'),
      icon: FileCheck,
      badge: 'AI',
      badgeType: 'primary',
      ai: true,
      matchMenu: (menu) => menu === 'ded-ai' || menu === 'ded-rab' || menu === 'magic-ai',
    },
    {
      id: 'dokumen-ai',
      label: t('nav.doc_ai'),
      icon: FileText,
      badge: 'AI',
      badgeType: 'primary',
      ai: true,
      matchMenu: (menu) => menu === 'dokumen-ai',
    },
    {
      id: 'template-rab',
      label: t('nav.template_rab'),
      icon: Layers,
      badge: templateCount > 0 ? String(templateCount) : undefined,
      badgeType: 'neutral',
    },
    // Database handled with dedicated expandable dropdown!
    {
      id: 'laporan',
      label: t('nav.laporan'),
      icon: FileText,
      matchMenu: (menu) => menu === 'laporan' || menu === 'boq' || menu === 'rekapitulasi',
    },
    {
      id: 'dokumen-tender',
      label: t('nav.dokumen_proyek'),
      icon: Files,
      matchMenu: (menu) => menu === 'dokumen-tender',
    },
    {
      id: 'keuangan-proyek',
      label: t('nav.keuangan_proyek'),
      icon: Receipt,
      matchMenu: (menu) =>
        menu === 'keuangan-proyek' ||
        menu === 'keuangan' ||
        menu === 'termin' ||
        menu === 'invoice' ||
        menu === 'pemasukan' ||
        menu === 'pengeluaran' ||
        menu === 'cash-flow',
    },
  ];

  return (
    <>
      <aside
        data-tour="sidebar"
        className="ezrab-workspace-sidebar"
        style={
          isMobile
            ? {
                position: 'fixed',
                top: 0,
                left: 0,
                bottom: 0,
                width: 'min(84vw, 290px)',
                background: 'var(--ez-color-surface)',
                borderRight: '1px solid var(--ez-color-sidebar-border)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                flexShrink: 0,
                height: '100vh',
                zIndex: 9999,
                transform: mobileDrawerOpen ? 'translateX(0)' : 'translateX(-100%)',
                transition: 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
                boxShadow: mobileDrawerOpen ? '0 16px 40px rgba(15,23,42,0.18)' : 'none',
                pointerEvents: mobileDrawerOpen ? 'auto' : 'none',
              }
            : {
                width: railMode ? '72px' : '226px',
                background: 'var(--ez-color-sidebar)',
                borderRight: '1px solid var(--ez-color-sidebar-border)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                flexShrink: 0,
                position: 'sticky',
                top: 0,
                height: '100%',
                // Desktop: sidebar tidak pernah keluar layar — mode
                // sembunyi berhenti di rel ikon (railMode, lebar 72px).
                marginLeft: '0',
                transition: 'margin-left 0.35s cubic-bezier(0.4, 0, 0.2, 1), width 200ms ease-out',
                zIndex: 40,
              }
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, overflowY: 'auto', overflowX: 'hidden', paddingBottom: '8px' }}>
          {/* =========================================================================
              TOP: LOGO & WORKSPACE HEADER
             ========================================================================= */}
          <div
            style={{
              height: '64px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: railMode ? 'center' : 'space-between',
              padding: railMode ? '0 12px' : '0 16px',
              borderBottom: '1px solid var(--ez-color-sidebar-border)',
              flexShrink: 0,
            }}
          >
            <div
              onClick={() => {
                if (isMobile) onCloseMobileDrawer();
                if (onBackToLanding) onBackToLanding();
              }}
              title={`EZRAB — ${t('nav.back_landing')}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                cursor: onBackToLanding ? 'pointer' : 'default',
              }}
            >
              <div
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <img
                  src="/images/ez-emblem.png"
                  alt="EZ"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              </div>

              {(!railMode) && (
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                    <span style={{ fontWeight: 800, fontSize: '16px', letterSpacing: '-0.025em', color: 'var(--ez-color-text-primary)' }}>
                      EZRAB
                    </span>
                    <span style={{ width: '4px', height: '4px', borderRadius: '50%', background: 'var(--ez-color-primary)', display: 'inline-block' }} />
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 500, letterSpacing: '0.01em' }}>
                    {t('nav.tagline')}
                  </span>
                </div>
              )}
            </div>

            {/* Mobile drawer close (desktop uses floating pill toggle) */}
            {isMobile && (
              <button
                type="button"
                onClick={onCloseMobileDrawer}
                aria-label={t('common.tutup')}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--ez-color-surface-secondary)',
                  color: 'var(--ez-color-sidebar-text)',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                <X size={16} />
              </button>
            )}

          </div>


          {/* Project selector — compact, minimal */}
          {(!railMode) ? (
            <div style={{ position: 'relative', margin: '4px 0 8px 0' }}>
              <button
                type="button"
                className="ezrab-project-picker-btn"
                onClick={() => setProjectPickerOpen((v) => !v)}
                aria-label={t('nav.pick_current_project')}
                aria-expanded={projectPickerOpen}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  padding: '8px 10px',
                  borderRadius: '12px',
                  background: 'var(--ez-color-surface)',
                  border: '1px solid var(--ez-color-border)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  transition: 'all 0.15s ease',
                  boxShadow: projectPickerOpen ? '0 4px 12px rgba(37,99,235,0.08)' : 'none',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <div
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '8px',
                      background: 'var(--ez-color-primary-soft)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      color: 'var(--ez-color-primary)',
                    }}
                  >
                    <Building2 size={15} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '9px', fontWeight: 800, color: 'var(--ez-color-primary)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                      {t('nav.current_project')}
                    </div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {currentProject ? currentProject.name : t('nav.pick_project')}
                    </div>
                  </div>
                </div>
                <ChevronDown
                  size={14}
                  color="var(--ez-color-text-muted)"
                  style={{
                    transform: projectPickerOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s ease',
                    flexShrink: 0,
                  }}
                />
              </button>

              {projectPickerOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    marginTop: '6px',
                    backgroundColor: 'var(--ez-color-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--ez-color-border-soft)',
                    boxShadow: '0 12px 28px rgba(15,23,42,0.14)',
                    zIndex: 100,
                    maxHeight: '280px',
                    overflowY: 'auto',
                    padding: '6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ padding: '6px 8px 4px', fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    {t('nav.project_list')} ({projects.length})
                  </div>
                  {projects.map((proj) => {
                    const isSelected = currentProject?.id === proj.id;
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => {
                          onSelectMenu(activeMenu, proj.id);
                          setProjectPickerOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '7px 8px',
                          borderRadius: '8px',
                          border: isSelected ? '1px solid var(--ez-hue-blue-border)' : '1px solid transparent',
                          background: isSelected ? 'var(--ez-color-primary-soft)' : 'transparent',
                          cursor: 'pointer',
                          textAlign: 'left',
                          width: '100%',
                          transition: 'background 0.12s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) e.currentTarget.style.background = 'transparent';
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1, marginRight: '6px' }}>
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: isSelected ? 'var(--ez-color-primary)' : 'var(--ez-color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {proj.name}
                            {proj.isDemo && (
                              <span style={{ marginLeft: '6px', fontSize: '9px', fontWeight: 800, letterSpacing: '0.05em', padding: '1px 6px', borderRadius: '99px', background: '#FEF3C7', color: '#92400E' }}>
                                CONTOH
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '10px', color: 'var(--ez-color-text-muted)' }}>
                            {proj.projectNumber || proj.id} • {getProjectStatusKey(proj) === 'selesai' ? t('nav.st_selesai') : getProjectStatusKey(proj) === 'berjalan' ? t('nav.st_berjalan') : getProjectStatusKey(proj) === 'arsip' ? t('dashboard.status_arsip') : t('nav.st_draft')}
                          </div>
                        </div>
                        {isSelected && <Check size={14} color="var(--ez-color-primary)" style={{ flexShrink: 0 }} />}
                      </button>
                    );
                  })}
                  <div style={{ borderTop: '1px solid var(--ez-color-surface-secondary)', marginTop: '4px', paddingTop: '4px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        // Entri ini WAJIB benar-benar membuka modal buat
                        // proyek (dulu hanya menavigasi ke daftar proyek).
                        setProjectPickerOpen(false);
                        if (onCreateProject) onCreateProject();
                        else onSelectMenu('proyek');
                      }}
                      style={{
                        width: '100%',
                        padding: '8px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'var(--ez-color-primary-soft)',
                        color: 'var(--ez-color-primary)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      <Plus size={13} />
                      <span>+ {t('nav.create_project')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'center', margin: '6px 0 10px 0' }}>
              <button
                type="button"
                onClick={() => onSelectMenu('proyek')}
                title={`${t('nav.current_project')}: ${currentProject ? currentProject.name : t('nav.pick_project')}`}
                aria-label={t('nav.pick_project_aria')}
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '12px',
                  background: 'var(--ez-color-primary-soft)',
                  border: 'none',
                  color: 'var(--ez-color-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <Building2 size={18} />
              </button>
            </div>
          )}

          {/* Buat Proyek Baru — permanen di sidebar, terlihat & bisa diklik
              di SEMUA mode (lebar penuh, rel ikon, drawer mobile). Keputusan
              owner 2026-11-04: menu proyek baru tidak boleh ikut hilang. */}
          <div style={{ display: 'flex', justifyContent: railMode ? 'center' : 'stretch', padding: railMode ? 0 : '0 12px', margin: '2px 0 8px' }}>
            <button
              type="button"
              onClick={() => {
                if (isMobile) onCloseMobileDrawer();
                if (onCreateProject) onCreateProject();
                else onSelectMenu('proyek');
              }}
              title={t('nav.create_project')}
              aria-label={t('nav.create_project')}
              style={{
                width: railMode ? '38px' : '100%',
                height: railMode ? '38px' : undefined,
                display: 'flex',
                alignItems: 'center',
                justifyContent: railMode ? 'center' : 'flex-start',
                gap: '8px',
                padding: railMode ? '0' : '8px 12px',
                borderRadius: railMode ? '12px' : '10px',
                border: 'none',
                background: 'var(--ez-color-primary)',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
                flexShrink: 0,
              }}
            >
              <Plus size={16} />
              {!railMode && <span>{t('nav.create_project')}</span>}
            </button>
          </div>

          {/* =========================================================================
              MAIN NAVIGATION
             ========================================================================= */}
          <nav
            style={{
              padding: railMode ? '12px 8px' : '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
            }}
          >
            {/* 1. BERANDA Header & Dashboard */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '6px 10px 3px 10px' }}>
                {t('nav.group_beranda')}
              </div>
            )}
            {(() => {
              const item = mainNavItems[0];
              const active = isItemActive(item);
              const IconComp = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={`menu-${item.id}`}
                  onClick={() => onSelectMenu(item.id)}
                  onMouseEnter={(e) => handleMouseEnterItem(e, item.label, item.id)}
                  onMouseLeave={handleMouseLeaveItem}
                  aria-label={item.label}
                  style={{
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: railMode ? 'center' : 'flex-start',
                    padding: railMode ? '0' : '0 10px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: active ? 650 : 500,
                    color: active ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                    background: active ? 'var(--ez-color-sidebar-active)' : hoveredItemId === item.id ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%',
                    gap: '10px',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <IconComp size={17} color={active ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                  {(!railMode) && <span>{item.label}</span>}
                </button>
              );
            })()}

            {/* 2. PROYEK — status filters with real counts */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                {t('nav.proyek')}
              </div>
            )}
            {[
              { label: t('nav.f_semua'), filter: 'Semua Proyek', count: totalProjects, icon: FolderKanban },
              { label: t('nav.f_draft'), filter: 'Draft', count: draftCount, icon: FileText },
              { label: t('nav.f_aktif'), filter: 'Sedang Dikerjakan', count: inProgressCount, icon: HardHat },
              { label: t('nav.f_selesai'), filter: 'Selesai', count: completedCount, icon: CheckCircle2 },
              { label: t('nav.f_arsip'), filter: 'Arsip', count: archivedCount, icon: Files },
            ].map((sub) => {
              const isSubActive = activeMenu === 'proyek' && projectFilter === sub.filter;
              const SubIcon = sub.icon;
              return (
                <button
                  key={sub.filter}
                  type="button"
                  data-tour={sub.filter === 'Semua Proyek' ? 'menu-proyek' : undefined}
                  onClick={() => {
                    // Satu navigasi: filter proyek = sub-route ?status=
                    // (WorkspaceView yang mengubah URL); panggilan kedua
                    // onSelectMenu akan menimpa URL tanpa status.
                    onSelectProjectFilter(sub.filter);
                  }}
                  onMouseEnter={(e) => handleMouseEnterItem(e, sub.label, `proyek-${sub.filter}`)}
                  onMouseLeave={handleMouseLeaveItem}
                  aria-label={sub.label}
                  style={{
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: railMode ? 'center' : 'space-between',
                    padding: railMode ? '0' : '0 10px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: isSubActive ? 650 : 500,
                    color: isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                    background: isSubActive ? 'var(--ez-color-sidebar-active)' : hoveredItemId === `proyek-${sub.filter}` ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <SubIcon size={17} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                    {(!railMode) && <span>{sub.label}</span>}
                  </span>
                  {(!railMode) && sub.count > 0 && (
                    <span style={{ fontSize: '11px', fontWeight: 650, color: isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)' }}>
                      {sub.count}
                    </span>
                  )}
                </button>
              );
            })}

            {/* 3. VOLUME & QTO */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                {t('nav.group_volume_qto')}
              </div>
            )}
            {volumeSubItems.map((sub) => {
              const isSubActive = sub.match(activeMenu);
              const SubIcon = sub.icon;
              return (
                <button
                  key={sub.id}
                  type="button"
                  data-tour={`menu-${sub.id}`}
                  onClick={() => onSelectMenu(sub.id)}
                  onMouseEnter={(e) => handleMouseEnterItem(e, sub.label, sub.id)}
                  onMouseLeave={handleMouseLeaveItem}
                  aria-label={sub.label}
                  style={{
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: railMode ? 'center' : 'flex-start',
                    padding: railMode ? '0' : '0 10px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: isSubActive ? 650 : 500,
                    color: isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                    background: isSubActive ? 'var(--ez-color-sidebar-active)' : hoveredItemId === sub.id ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%',
                    gap: '10px',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <SubIcon size={17} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                  {(!railMode) && <span>{sub.label}</span>}
                </button>
              );
            })}

            {/* 3b. JADWAL & MANAJEMEN */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                {t('nav.group_jadwal')}
              </div>
            )}
            <button
              type="button"
              onClick={() => onSelectMenu('manajemen-proyek')}
              onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.jadwal_manajemen'), 'manajemen-proyek')}
              onMouseLeave={handleMouseLeaveItem}
              aria-label={t('nav.jadwal_manajemen')}
              style={{
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: railMode ? 'center' : 'flex-start',
                padding: railMode ? '0' : '0 10px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: activeMenu === 'manajemen-proyek' ? 650 : 500,
                color: activeMenu === 'manajemen-proyek' ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                background: activeMenu === 'manajemen-proyek' ? 'var(--ez-color-sidebar-active)' : hoveredItemId === 'manajemen-proyek' ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                border: 'none',
                cursor: 'pointer',
                textAlign: 'left',
                width: '100%',
                gap: '10px',
                transition: 'all 0.15s ease',
              }}
            >
              <Calendar size={17} color={activeMenu === 'manajemen-proyek' ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
              {(!railMode) && <span>{t('nav.jadwal_manajemen')}</span>}
            </button>

            {/* 4. RAB & ESTIMASI */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                {t('nav.group_rab')}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div
                data-tour="menu-rab"
                style={{
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: railMode ? 'center' : 'space-between',
                  padding: railMode ? '0' : '0 10px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: isRabActive ? 650 : 500,
                  color: isRabActive ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                  background: isRabActive && !rabSubmenuOpen ? 'var(--ez-color-sidebar-active)' : hoveredItemId === 'rab-parent' ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  width: '100%',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.rab_estimasi'), 'rab-parent')}
                onMouseLeave={handleMouseLeaveItem}
              >
                <div
                  onClick={() => onSelectMenu('rab-spreadsheet')}
                  style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, height: '100%' }}
                >
                  <Coins size={17} color={isRabActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                  {(!railMode) && <span>{t('nav.rab_estimasi')}</span>}
                </div>

                {(!railMode) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRabSubmenuOpen(!rabSubmenuOpen);
                    }}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--ez-color-text-muted)', padding: '5px', display: 'flex' }}
                    title={t('nav.toggle_rab')}
                    aria-label={t('nav.toggle_rab')}
                  >
                    <ChevronDown
                      size={14}
                      style={{
                        transform: rabSubmenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s ease',
                      }}
                    />
                  </button>
                )}
              </div>

              {/* W1: mode rel ikon — sub-menu RAB tetap bisa dijangkau
                  sebagai ikon (dulu hanya induknya, 6 sub-menu tak
                  terjangkau dari sidebar rel). */}
              {railMode && rabSubItems.map((sub) => {
                const isSubActive = sub.match(activeMenu);
                const SubIcon = sub.icon;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    data-tour={`menu-${sub.id}`}
                    onClick={() => onSelectMenu(sub.id)}
                    onMouseEnter={(e) => handleMouseEnterItem(e, sub.label, sub.id)}
                    onMouseLeave={handleMouseLeaveItem}
                    aria-label={sub.label}
                    style={{
                      height: '32px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '0',
                      borderRadius: '8px',
                      background: isSubActive ? 'var(--ez-color-sidebar-active)' : hoveredItemId === sub.id ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      width: '100%',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <SubIcon size={16} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                  </button>
                );
              })}

              {/* Sub-items RAB & Estimasi */}
              {(!railMode) && rabSubmenuOpen && (
                <div
                  style={{
                    paddingLeft: '22px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                    borderLeft: '2px solid var(--ez-color-sidebar-border)',
                    marginLeft: '20px',
                    marginTop: '2px',
                    marginBottom: '4px',
                  }}
                >
                  {rabSubItems.map((sub) => {
                    const isSubActive = sub.match(activeMenu);
                    const SubIcon = sub.icon;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-tour={`menu-${sub.id}`}
                        onClick={() => onSelectMenu(sub.id)}
                        style={{
                          height: '28px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '0 8px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: isSubActive ? 650 : 500,
                          color: isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                          background: isSubActive ? 'var(--ez-color-sidebar-active)' : 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          textAlign: 'left',
                          width: '100%',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <SubIcon size={13} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {sub.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Remaining Main Nav Items */}
            {mainNavItems.slice(1).map((item) => {
              const active = isItemActive(item);
              const IconComp = item.icon;
              const isAi = !!item.ai;
              return (
                <React.Fragment key={item.id}>
                  {item.id === 'ezrab-ai' && (!railMode) && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px', fontWeight: 800, color: 'var(--ez-ai-text)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                      <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--ez-ai-chip)', flexShrink: 0 }} />
                      {t('nav.group_ai')}
                    </div>
                  )}
                  {item.id === 'template-rab' && (!railMode) && (
                    <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '10px 10px 2px 10px' }}>
                      {t('nav.group_data')}
                    </div>
                  )}
                  <button
                    type="button"
                    className={isAi ? 'ez-ai-item' : undefined}
                    data-tour={`menu-${item.id}`}
                  onClick={() => onSelectMenu(item.id)}
                  onMouseEnter={(e) => handleMouseEnterItem(e, item.label, item.id)}
                  onMouseLeave={handleMouseLeaveItem}
                  aria-label={item.label}
                  style={{
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: railMode ? 'center' : 'space-between',
                    padding: railMode ? '0' : '0 10px',
                    borderRadius: isAi ? '10px' : '8px',
                    fontSize: '13px',
                    fontWeight: isAi ? (active ? 700 : 600) : active ? 650 : 500,
                    color: isAi
                      ? active ? '#FFFFFF' : 'var(--ez-ai-text)'
                      : active ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                    background: isAi
                      ? active ? 'var(--ez-ai-surface-active)' : hoveredItemId === item.id ? 'var(--ez-ai-surface-hover)' : 'var(--ez-ai-surface)'
                      : active ? 'var(--ez-color-sidebar-active)' : hoveredItemId === item.id ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                    boxShadow: isAi
                      ? active ? '0 4px 12px rgba(2, 132, 199, 0.35)' : 'inset 0 0 0 1px var(--ez-ai-border)'
                      : undefined,
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%',
                    gap: '10px',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {isAi ? (
                      <span style={{ width: '24px', height: '24px', borderRadius: '8px', background: 'var(--ez-ai-chip)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 2px 6px rgba(2, 132, 199, 0.35)' }}>
                        <IconComp size={14} color="#FFFFFF" />
                      </span>
                    ) : (
                      <IconComp size={17} color={active ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                    )}
                    {(!railMode) && <span>{item.label}</span>}
                  </div>

                  {(!railMode) && item.badge && (
                    isAi ? (
                      <span
                        style={{
                          fontSize: '9.5px',
                          fontWeight: 800,
                          letterSpacing: '0.05em',
                          color: '#FFFFFF',
                          background: active ? 'rgba(255, 255, 255, 0.25)' : 'var(--ez-ai-badge)',
                          padding: '2px 7px',
                          borderRadius: '999px',
                        }}
                      >
                        {item.badge}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 650,
                          color: item.badgeType === 'primary' ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                        }}
                      >
                        {item.badge}
                      </span>
                    )
                  )}
                </button>

                {/* Database Expandable Dropdown (Material & Harga, AHSP, Upah, Peralatan, Harga Proyek) */}
                {item.id === 'template-rab' && (
                  <div key="database-expandable-group" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <div
                      data-tour="menu-database"
                      style={{
                        height: '32px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: railMode ? 'center' : 'space-between',
                        padding: railMode ? '0' : '0 10px',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: isDatabaseActive ? 650 : 500,
                        color: isDatabaseActive ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                        background:
                          isDatabaseActive && !databaseSubmenuOpen
                            ? 'var(--ez-color-sidebar-active)'
                            : hoveredItemId === 'database-parent'
                            ? 'var(--ez-color-sidebar-hover)'
                            : 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        width: '100%',
                        transition: 'all 0.15s ease',
                      }}
                      onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.database'), 'database-parent')}
                      onMouseLeave={handleMouseLeaveItem}
                    >
                      <div
                        onClick={() => {
                          onSelectMenu('database-material');
                        }}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, height: '100%' }}
                      >
                        <Database size={17} color={isDatabaseActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                        {(!railMode) && <span>{t('nav.database')}</span>}
                      </div>

                      {(!railMode) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDatabaseSubmenuOpen(!databaseSubmenuOpen);
                          }}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--ez-color-text-muted)',
                            padding: '5px',
                            display: 'flex',
                          }}
                          title={t('nav.toggle_db')}
                          aria-label={t('nav.toggle_db')}
                        >
                          <ChevronDown
                            size={14}
                            style={{
                              transform: databaseSubmenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                              transition: 'transform 0.2s ease',
                            }}
                          />
                        </button>
                      )}
                    </div>

                    {/* W1: mode rel ikon — sub-menu Database sebagai ikon. */}
                    {railMode && databaseSubItems.map((sub) => {
                      const isSubActive = sub.match(activeMenu);
                      const SubIcon = sub.icon;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          data-tour={`menu-${sub.id}`}
                          onClick={() => onSelectMenu(sub.id)}
                          onMouseEnter={(e) => handleMouseEnterItem(e, sub.label, sub.id)}
                          onMouseLeave={handleMouseLeaveItem}
                          aria-label={sub.label}
                          style={{
                            height: '32px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0',
                            borderRadius: '8px',
                            background: isSubActive ? 'var(--ez-color-sidebar-active)' : hoveredItemId === sub.id ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            width: '100%',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <SubIcon size={16} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                        </button>
                      );
                    })}

                    {/* Expanded Database Submenu */}
                    {(!railMode) && databaseSubmenuOpen && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '2px',
                          paddingLeft: '22px',
                          paddingRight: '6px',
                          marginTop: '2px',
                          marginBottom: '4px',
                          borderLeft: '2px solid var(--ez-color-border)',
                          marginLeft: '20px',
                        }}
                      >
                        {databaseSubItems.map((sub) => {
                          const isSubActive = sub.match(activeMenu);
                          const SubIcon = sub.icon;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              data-tour={`menu-${sub.id}`}
                              onClick={() => onSelectMenu(sub.id)}
                              style={{
                                height: '32px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                padding: '0 8px',
                                borderRadius: '8px',
                                fontSize: '12px',
                                fontWeight: isSubActive ? 650 : 500,
                                color: isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                                background: isSubActive ? 'var(--ez-color-sidebar-active)' : 'transparent',
                                border: 'none',
                                cursor: 'pointer',
                                textAlign: 'left',
                                width: '100%',
                                transition: 'all 0.12s ease',
                              }}
                            >
                              <SubIcon size={14} color={isSubActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'} />
                              <span style={{ flex: 1 }}>{sub.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </React.Fragment>
              );
            })}

            {/* Separator to SYSTEM section */}
            <div style={{ height: '1px', background: 'var(--ez-color-sidebar-border)', margin: '8px 4px' }} />

            {/* SYSTEM: Pengaturan */}
            {(!railMode) && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', padding: '6px 10px 3px 10px' }}>
                {t('nav.group_lainnya')}
              </div>
            )}
            <button
              type="button"
              onClick={() => onSelectMenu('pengaturan')}
              onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.pengaturan'), 'pengaturan')}
              onMouseLeave={handleMouseLeaveItem}
              aria-label={t('nav.pengaturan')}
              style={{
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: railMode ? 'center' : 'flex-start',
                padding: railMode ? '0' : '0 10px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: activeMenu === 'pengaturan' || activeMenu === 'subscription' ? 650 : 500,
                color: activeMenu === 'pengaturan' || activeMenu === 'subscription' ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                background:
                  activeMenu === 'pengaturan' || activeMenu === 'subscription'
                    ? 'var(--ez-color-sidebar-active)'
                    : hoveredItemId === 'pengaturan'
                    ? 'var(--ez-color-sidebar-hover)'
                    : 'transparent',
                border: 'none',
                cursor: 'pointer',
                textAlign: 'left',
                width: '100%',
                gap: '10px',
                transition: 'all 0.15s ease',
              }}
            >
              <Settings
                size={17}
                color={activeMenu === 'pengaturan' || activeMenu === 'subscription' ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'}
              />
              {(!railMode) && <span>{t('nav.pengaturan')}</span>}
            </button>
            {/* Tutorial EZRAB */}
            <button
              type="button"
              data-tour="help"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('ezrab:open-onboarding'));
                }
                if (isMobile) onCloseMobileDrawer();
              }}
              onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.tutorial_ezrab'), 'tutorial')}
              onMouseLeave={handleMouseLeaveItem}
              aria-label={t('nav.tutorial_ezrab')}
              style={{
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: railMode ? 'center' : 'flex-start',
                padding: railMode ? '0' : '0 10px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 500,
                color: hoveredItemId === 'tutorial' ? 'var(--ez-color-primary)' : 'var(--ez-color-sidebar-text)',
                background: hoveredItemId === 'tutorial' ? 'var(--ez-color-sidebar-hover)' : 'transparent',
                border: 'none',
                cursor: 'pointer',
                textAlign: 'left',
                width: '100%',
                gap: '10px',
                transition: 'all 0.15s ease',
              }}
            >
              <HelpCircle
                size={17}
                color={hoveredItemId === 'tutorial' ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)'}
              />
              {(!railMode) && <span>{t('nav.tutorial_ezrab')}</span>}
            </button>
          </nav>
        </div>

        {/* =========================================================================
            BOTTOM: USER PROFILE & LOGOUT
            Footer memakai background solid + z-index agar kartu profil tidak
            pernah tampak tumpang tindih dengan item menu di atasnya.
           ========================================================================= */}
        <div
          style={{
            padding: railMode ? '12px 8px' : '10px 12px',
            borderTop: '1px solid var(--ez-color-sidebar-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            flexShrink: 0,
            position: 'relative',
            zIndex: 2,
            background: isMobile ? 'var(--ez-color-surface)' : 'var(--ez-color-sidebar)',
          }}
        >
          {(!railMode) && (() => {
            /* Tampilan kotak BERBEDA per paket (owner 2026-10-27):
               Free = polos sederhana; Starter = biru muda berbingkai;
               Pro = gradien biru premium. Judul = paket aktif, bukan
               nama hardcode; angka = saldo kredit simulasi saat ini. */
            const planStyle = billingPlan === 'pro'
              ? {
                  box: { background: 'linear-gradient(135deg, var(--ez-color-primary-hover), var(--ez-color-primary))', border: 'none', boxShadow: '0 6px 18px -4px rgba(37,99,235,0.55)' },
                  avatar: { background: 'rgba(255,255,255,0.22)', color: '#FFFFFF' },
                  title: { color: '#FFFFFF' },
                  sub: { color: 'rgba(255,255,255,0.85)' },
                  icon: <Crown size={16} />,
                }
              : billingPlan === 'starter'
              ? {
                  box: { background: 'var(--ez-color-primary-soft)', border: '1.5px solid var(--ez-color-primary)', boxShadow: 'none' },
                  avatar: { background: 'var(--ez-color-surface)', color: 'var(--ez-color-primary)' },
                  title: { color: 'var(--ez-color-text-primary)' },
                  sub: { color: 'var(--ez-color-text-muted)' },
                  icon: <Zap size={16} />,
                }
              : {
                  /* Free: polos, tanpa aksen — sesuai permintaan "simple aja". */
                  box: { background: 'var(--ez-color-surface)', border: '1px solid var(--ez-color-border-soft)', boxShadow: 'none' },
                  avatar: { background: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-muted)' },
                  title: { color: 'var(--ez-color-text-primary)' },
                  sub: { color: 'var(--ez-color-text-muted)' },
                  icon: <UserIcon size={16} />,
                };
            const billingText = sidebarBillingText(balanceSource, balance, balanceLoading);
            return (
            <div
              title={billingText.title}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 8px',
                borderRadius: '12px',
                ...planStyle.box,
              }}
            >
              <div
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  ...planStyle.avatar,
                }}
              >
                {planStyle.icon}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    ...planStyle.title,
                  }}
                >
                  {billingText.title}
                </div>
                <div
                  style={{
                    fontSize: '10.5px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    ...planStyle.sub,
                  }}
                >
                  {billingText.sub}
                </div>
              </div>
            </div>
            );
          })()}

          <button
            type="button"
            onClick={() => {
              // D-32 (Batch G2, OD-01(a)): keluar lewat alur terpusat
              // logoutAll (onExitWorkspace) bila tersedia; tanpa confirm —
              // confirm browser auto-dismiss di pengujian membuat tombol
              // ini tampak mati; keluar ke beranda tidak menghapus data.
              // Fallback ke onBackToLanding bila prop tidak diisi.
              if (onExitWorkspace) onExitWorkspace();
              else if (onBackToLanding) onBackToLanding();
            }}
            onMouseEnter={(e) => handleMouseEnterItem(e, t('nav.back_landing'), 'logout')}
            onMouseLeave={handleMouseLeaveItem}
            title={t('nav.back_landing')}
            aria-label={t('nav.back_landing')}
            style={{
              width: '100%',
              height: '32px',
              borderRadius: '8px',
              background: 'transparent',
              border: 'none',
              color: hoveredItemId === 'logout' ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
              fontSize: '12.5px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: railMode ? 'center' : 'flex-start',
              padding: railMode ? '0' : '0 10px',
              gap: '10px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
          >
            <LogOut size={16} />
            {(!railMode) && <span>{t('nav.back_landing')}</span>}
          </button>
        </div>
      </aside>

      {/* Floating pill toggle — distinctive hide/show control on sidebar boundary.
          NOT a conventional header chevron; NOT auto-expand on hover. */}
      {!isMobile && (
        <button
          type="button"
          onClick={() => {
            // Pill kini berputar antara lebar penuh ⇄ rel ikon (tidak ada
            // lagi keadaan hilang total di desktop).
            if (isHidden) setIsHidden(false);
            else if (sidebarCollapsed) onToggleCollapse();
            else setIsHidden(true);
          }}
          title={railMode ? t('nav.show_sidebar') : t('nav.hide_sidebar')}
          aria-label={railMode ? t('nav.show_sidebar') : t('nav.hide_sidebar')}
          aria-pressed={railMode}
          style={{
            position: 'fixed',
            // Capsule straddles the sidebar edge (left = sidebar width
            // − 4px: 222px expanded / 68px rail) so it never crowds
            // group-header text or item rows; bottom-anchored in the
            // sidebar's neutral empty band instead of vertical center.
            // 2026-11-19: sidebar 196px -> 226px (owner: label AI tidak
            // boleh melipat); pill mengikuti (192px -> 222px).
            left: railMode ? '68px' : '222px',
            top: 'auto',
            bottom: '32px',
            transform: 'none',
            width: '28px',
            height: '64px',
            borderRadius: '99px',
            background: 'var(--ez-color-surface)',
            border: '1px solid var(--ez-color-sidebar-border)',
            boxShadow: '0 4px 16px rgba(38,54,75,0.12)',
            cursor: 'pointer',
            zIndex: 50,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'left 0.35s cubic-bezier(0.4, 0, 0.2, 1), background 0.2s, color 0.2s',
            color: 'var(--ez-color-text-muted)',
            fontSize: '14px',
            fontWeight: 700,
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--ez-color-primary)';
            e.currentTarget.style.borderColor = 'var(--ez-color-primary)';
            e.currentTarget.style.color = 'var(--ez-color-surface)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'var(--ez-color-surface)';
            e.currentTarget.style.borderColor = 'var(--ez-color-sidebar-border)';
            e.currentTarget.style.color = 'var(--ez-color-text-muted)';
          }}
        >
          {railMode ? '›' : '‹'}
        </button>
      )}

      {/* Floating Tooltip when collapsed */}
      {railMode && tooltipPos && (
        <div
          style={{
            position: 'fixed',
            left: '80px',
            top: `${tooltipPos.top}px`,
            transform: 'translateY(-50%)',
            background: 'var(--ez-color-text-primary)',
            color: '#FFFFFF',
            fontSize: '11.5px',
            fontWeight: 600,
            padding: '5px 10px',
            borderRadius: '8px',
            whiteSpace: 'nowrap',
            zIndex: 99999,
            pointerEvents: 'none',
            boxShadow: '0 4px 12px rgba(15,23,42,0.15)',
          }}
        >
          {tooltipPos.label}
        </div>
      )}
    </>
  );
};
