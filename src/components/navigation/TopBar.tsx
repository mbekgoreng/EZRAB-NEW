import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  HelpCircle,
  User,
  Settings,
  Shield,
  CreditCard,
  LogOut,
  Building2,
  Users,
  ExternalLink,
  Menu as MenuIcon,
  ChevronRight,
  BookOpen,
  Keyboard,
  LifeBuoy,
  Plus,
  Sun,
  Moon,
  Palette,
  ChevronDown,
  Check,
  Loader2,
} from 'lucide-react';
import { useCurrency } from '../../context/CurrencyContext';
import { SUPPORTED_CURRENCIES, CURRENCY_DEFINITIONS, type CurrencyCode } from '../../services/currencyService';
import { NotificationBell } from '../../notifications/NotificationBell';
import type { NotificationItem } from '../../notifications/NotificationContext';
import { setBrowserNotifyNavigationHandler } from '../../notifications/browserNotify';
import { resolveDisplayIdentity, resolveRoleLabel } from '../../auth/sessionIdentity';
import { UserRole, type Project } from '../../types';
import { useI18n, LANG_OPTIONS } from '../../i18n';
import type { Lang } from '../../i18n';
import type { SkillRole } from '../../ai-tools/skill-engine/types';
import { TRYOUT_ROLE_ORDER, TRYOUT_ROLE_META } from '../../roles/serverRoleTryout';

/** Pilihan tema — dipindah ke menu profil (pojok kanan atas). */
const THEME_OPTIONS: { id: PremiumTheme; name: string; desc: string; swatch: string }[] = [
  { id: 'default', name: 'Default', desc: 'Tema standar aplikasi', swatch: '#2563EB' },
  { id: 'blueprint', name: 'Blueprint', desc: 'Biru gambar teknik', swatch: '#0F3B73' },
  { id: 'gold', name: 'Midnight Gold', desc: 'Navy + aksen emas', swatch: '#D4A94E' },
  { id: 'emerald', name: 'Emerald', desc: 'Hijau zamrud gelap', swatch: '#0C3B2E' },
];

/** Label ringkas bahasa untuk tombol selector bahasa. */
const LANG_SHORT: Record<Lang, string> = { id: 'ID', en: 'EN', zh: '中文', ja: '日本' };

/** Satu baris hasil pada palet pencarian global. */
interface SearchResultItem {
  key: string;
  group: string;
  label: string;
  sub?: string;
  icon: React.ReactNode;
  run: () => void;
}

/**
 * Indeks menu untuk pencarian global.
 * - `labelKey`: key kamus untuk label (diterjemahkan via t() di dalam
 *   komponen — modul ini di luar komponen sehingga t() tidak tersedia
 *   di sini). Bila null, `label` Indonesia dipakai apa adanya karena
 *   belum ada key kamus yang cocok (kredit-ai, database-material).
 * - `keywords`: kata kunci pencarian — SENGAJA tetap Indonesia (lihat
 *   catatan di searchResults): pencocokan query terhadap keywords
 *   tidak diterjemahkan, jadi pencarian berbahasa lain hanya mencocokkan
 *   label terjemahan, bukan keywords.
 */
const MENU_SEARCH_INDEX: Array<{ id: string; label: string; labelKey: string | null; keywords: string }> = [
  { id: 'dashboard', label: 'Dashboard', labelKey: 'dash.dashboard', keywords: 'beranda home utama ringkasan' },
  { id: 'proyek', label: 'Proyek', labelKey: 'nav.proyek', keywords: 'projects daftar proyek portofolio' },
  { id: 'qto-vc', label: 'Kalkulator Volume', labelKey: 'nav.volume_kalkulator', keywords: 'volume kalkulator hitung qto' },
  { id: 'rab-estimasi', label: 'RAB & Estimasi', labelKey: 'nav.rab_estimasi', keywords: 'rab estimasi anggaran biaya spreadsheet' },
  { id: 'ezrab-ai', label: 'Ezrab Chat AI', labelKey: 'nav.chat_ai', keywords: 'chat ai asisten' },
  { id: 'ded-ai', label: 'DED Estimate AI', labelKey: 'nav.ded_ai', keywords: 'ded estimate gambar ai' },
  { id: 'dokumen-ai', label: 'AI Document', labelKey: 'nav.doc_ai', keywords: 'dokumen document ai' },
  { id: 'dokumen-tender', label: 'Dokumen Tender', labelKey: 'nav.dokumen_proyek', keywords: 'dokumen tender proyek lelang berkas' },
  { id: 'kredit-ai', label: 'Kredit AI', labelKey: null, keywords: 'kredit ai saldo token top up' },
  { id: 'template-rab', label: 'Template RAB', labelKey: 'nav.template_rab', keywords: 'template' },
  { id: 'keuangan-proyek', label: 'Keuangan Proyek', labelKey: 'nav.keuangan_proyek', keywords: 'keuangan finance kas' },
  { id: 'ahsp-2026', label: 'AHSP 2026', labelKey: 'nav.bottom_ahsp', keywords: 'ahsp analisa harga satuan pupr' },
  { id: 'database-material', label: 'Database Material', labelKey: null, keywords: 'material bahan harga' },
  { id: 'master-pricing', label: 'Harga Master', labelKey: 'nav.master_pricing', keywords: 'harga master ahsp versi adopsi admin pricing' },
  { id: 'laporan', label: 'Laporan', labelKey: 'nav.laporan', keywords: 'laporan report boq rekap' },
  { id: 'pengaturan', label: 'Pengaturan', labelKey: 'nav.pengaturan', keywords: 'pengaturan settings setelan' },
  // Audit Area A (2026-12-02): menu sidebar yang sebelumnya tidak
  // terindeks — mencari "jadwal"/"kurva"/"upah" menjawab "Tidak ada
  // hasil" padahal menunya ada. Id sama dengan Sidebar/WorkspaceView.
  { id: 'manajemen-proyek', label: 'Manajemen Proyek & Jadwal', labelKey: null, keywords: 'jadwal manajemen proyek schedule gantt kurva progres' },
  { id: 'rab-kurva-s', label: 'Kurva S', labelKey: 'nav.kurva_s', keywords: 'kurva s jadwal progres rencana realisasi' },
  { id: 'rab-rekapitulasi', label: 'Rekapitulasi RAB', labelKey: null, keywords: 'rekapitulasi rekap total overhead profit ppn pph' },
  { id: 'rab-analisa-harga', label: 'Analisa Harga', labelKey: null, keywords: 'analisa harga ahsp satuan komponen' },
  { id: 'rab-informasi-proyek', label: 'Informasi Proyek', labelKey: null, keywords: 'informasi proyek info identitas pemilik lokasi' },
  { id: 'rab-catatan', label: 'Catatan RAB', labelKey: null, keywords: 'catatan rab notes' },
  { id: 'rab-pengaturan', label: 'Pengaturan RAB', labelKey: null, keywords: 'pengaturan rab overhead profit pajak ppn pph parameter' },
  { id: 'qto', label: 'Rekap Volume QTO', labelKey: null, keywords: 'qto rekap volume quantity takeoff' },
  { id: 'database-upah', label: 'Database Upah', labelKey: 'nav.upah', keywords: 'upah tenaga kerja harga database' },
  { id: 'database-alat', label: 'Database Alat', labelKey: 'nav.alat', keywords: 'alat peralatan harga database' },
  { id: 'harga-proyek', label: 'Harga Proyek', labelKey: null, keywords: 'harga proyek override harga satuan proyek' },
];
import { useRole } from '../../auth/RoleContext';
import { useAuth } from '../../auth/AuthContext';
import { bootstrapErrorLabel } from '../../services/workspaceBootstrap';
import { logoutAll } from '../../auth/logoutAll';
import { useTheme, type PremiumTheme } from '../../context/ThemeContext';
import { CreditBalance } from '../../ai-credits/components/CreditBalance';
import { SaveStatusIndicator } from '../storage/SaveStatusIndicator';
import { ONBOARDING_OPEN_EVENT } from '../onboarding/OnboardingTour';
import { navigateTo } from '../../routing/routes';

interface TopBarProps {
  isMobile: boolean;
  isNarrowMobile: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** Proyek untuk hasil pencarian global. */
  projects?: Project[];
  onOpenProject?: (projectId: string) => void;
  onCreateProject?: () => void;
  onOpenMobileDrawer?: () => void;
  onNavigate: (menu: string, tab?: string) => void;
  onLogout?: () => void;
  workspaceName?: string;
  /** Peran try-out aktif (5 peran server, tampilan browser saja) +
   * handler ganti peran — disediakan WorkspaceView. Tanpa keduanya,
   * seksi ganti peran tidak tampil di menu pengguna. */
  tryoutRole?: SkillRole;
  /** True bila peran try-out EFEKTIF terselesaikan (pilihan
   * eksplisit pengguna, atau SUPER_ADMIN Mode Tes untuk Tamu
   * demo/test tanpa sesi PIN & tanpa sesi auth nyata —
   * resolveEffectiveDemoRole). Label pemilih peran membaca
   * resolusi yang sama dengan gerbang mutasi Chat AI; tanpa
   * peran efektif label menampilkan "Tamu". */
  tryoutEffective?: boolean;
  onTryoutRoleChange?: (role: SkillRole) => void;
breadcrumb?: React.ReactNode;
}

export const TopBar: React.FC<TopBarProps> = ({
  isMobile,
  isNarrowMobile,
  searchQuery,
  onSearchChange,
  projects = [],
  onOpenProject,
  onCreateProject,
  onOpenMobileDrawer,
  onNavigate,
  onLogout,
  workspaceName,
  tryoutRole,
  tryoutEffective = false,
  onTryoutRoleChange,
  breadcrumb,
}) => {
const { t, lang, setLang } = useI18n();
  const { activeRole, logoutRole, hasCapability } = useRole();
  const { session: supabaseSession, signOut: signOutAuth, serverRole, bootstrapError, bootstrapDetail, bootstrapPending, retryBootstrap } = useAuth();
  // D-83 (Batch G2) + fix live 2026-12-15: identitas tampilan TIDAK
  // PERNAH dari seed lokal — "Ahmad Yusuf, ST. /
  // ahmad.yusuf@ezrab.id" tampil padahal owner masuk dengan akun
  // gmail-nya). Sesi auth nyata menang: nama/email/avatar dari sesi,
  // badge dari peran server bootstrap. Tanpa sesi: peran demo PIN
  // dilabeli demo; tanpa keduanya Tamu gerbang kode akses
  // (name: 'Tamu', email 'Sesi demo — gerbang kode akses').
  const isGuestSession = !supabaseSession && !activeRole;
  const displayUser = resolveDisplayIdentity({
    sessionUser: supabaseSession?.user ?? null,
    serverRole,
    demoRoleName: !supabaseSession && activeRole ? activeRole.name : null,
  });
  // Nama workspace: prop eksplisit menang; sesi nyata tanpa nama dari
  // server dilabeli jujur (bukan nama demo 'EZRAB Construction
  // Workspace' yang tampil di screenshot owner 2026-12-15).
  const displayWorkspaceName =
    workspaceName ?? (supabaseSession ? 'Workspace server' : 'EZRAB Construction Workspace');
  // Audit 2026-11-03: foto stok eksternal (Unsplash) tidak ditampilkan sebagai
  // avatar siapa pun — avatar kosong/stok dirender sebagai inisial nama.
  const avatarSrc =
    displayUser.avatar && !/unsplash\.com|picsum\.photos/.test(displayUser.avatar)
      ? displayUser.avatar
      : '';
  const userInitials = (() => {
    const parts = String(displayUser.name || '').replace(/,.*$/, '').trim().split(/\s+/).filter(Boolean);
    return (((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?');
  })();
  // D-33/D-34 (Batch G2): kapabilitas yang sama dengan gerbang tab
  // Pengaturan (UnifiedSettingsView.isTabAllowed) — menu Tim/Keamanan
  // dinonaktifkan bila kapabilitasnya tidak ada, bukan diarahkan diam-diam.
  const canManageUsers = hasCapability('manage-users');
  const canManageSecurity = hasCapability('manage-security');
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutOpen, setShortcutOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [roleOpen, setRoleOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  /* Menu ganti kurs di Top Bar (owner 2026-10-27): satu-satunya tempat
   * ganti mata uang tampil yang mudah dijangkau (sebelumnya hanya di
   * Pengaturan). Default IDR; pilih kurs lain -> mata uang tampil
   * berubah seketika + animasi loading berputar selama kurs provider
   * dimuat ulang (best-effort; gagal fetch tidak membatalkan pilihan,
   * kurs lama/manual tetap dipakai). */
  const { displayCurrency, setDisplayCurrency, refreshRates } = useCurrency();
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [currencyLoading, setCurrencyLoading] = useState(false);
  const currencyMountedRef = useRef(true);
  useEffect(() => () => { currencyMountedRef.current = false; }, []);
  const handleCurrencyChange = (code: CurrencyCode) => {
    setCurrencyOpen(false);
    if (code === displayCurrency) return;
    setDisplayCurrency(code);
    setCurrencyLoading(true);
    void (async () => {
      try { await refreshRates(); } catch { /* best-effort: kurs lama tetap dipakai */ }
      if (currencyMountedRef.current) setCurrencyLoading(false);
    })();
  };

  // ---------- Global search palette ----------
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeResultIdx, setActiveResultIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const searchResults: SearchResultItem[] = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: SearchResultItem[] = [];
    const proyekGroup = t('nav.proyek');
    // 1. Proyek (maks 4) — nama/klien/lokasi proyek adalah data user,
    //    bukan string UI, jadi grupnya saja yang diterjemahkan.
    for (const p of projects) {
      if (out.length >= 9) break;
      const hay = `${p.name} ${p.clientName ?? ''} ${p.location ?? ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
      out.push({
        key: `project:${p.id}`,
        group: proyekGroup,
        label: p.name,
        sub: [p.clientName, p.location].filter(Boolean).join(' • ') || undefined,
        icon: <Building2 size={15} color="var(--ez-color-primary)" />,
        run: () => onOpenProject?.(p.id),
      });
      if (out.filter((r) => r.group === proyekGroup).length >= 4) break;
    }
    // 2. Menu navigasi — label diterjemahkan via labelKey; keywords
    //    tetap Indonesia (limitasi: query bahasa lain hanya mencocokkan
    //    label terjemahan, bukan keywords).
    for (const m of MENU_SEARCH_INDEX) {
      if (out.length >= 9) break;
      const label = m.labelKey ? t(m.labelKey) : m.label;
      if (!`${label} ${m.keywords}`.toLowerCase().includes(q)) continue;
      out.push({
        key: `menu:${m.id}`,
        // Grup 'Menu'/'Aksi' belum punya key kamus — dibiarkan Indonesia.
        group: 'Menu',
        label,
        icon: <ChevronRight size={15} color="var(--ez-color-text-muted)" />,
        run: () => onNavigate(m.id),
      });
    }
    // 3. Aksi cepat — label diterjemahkan; kondisi pencocokan tetap
    //    kata Indonesia ('buat proyek baru' / 'proyek', lihat limitasi
    //    keywords di atas).
    if ('buat proyek baru'.includes(q) || q.includes('proyek')) {
      out.push({
        key: 'action:create-project',
        group: 'Aksi',
        label: t('nav.create_project'),
        icon: <Plus size={15} color="var(--ez-color-success)" />,
        run: () => onCreateProject?.(),
      });
    }
    return out.slice(0, 9);
  }, [searchQuery, projects, onOpenProject, onNavigate, onCreateProject, t]);

  const closeSearch = () => {
    setSearchFocused(false);
    setActiveResultIdx(0);
  };

  const pickResult = (r: SearchResultItem) => {
    r.run();
    onSearchChange('');
    closeSearch();
    searchInputRef.current?.blur();
  };

  // ⌘K / Ctrl+K fokus ke pencarian
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const { effectiveTheme, setTheme, theme, premiumTheme, setPremiumTheme, canUsePremiumThemes } = useTheme();
  const isDark = effectiveTheme === 'dark';

const handleNotificationItemClick = (item: NotificationItem) => {
    if (item.link) {
      const [menu, tab] = item.link.split(':');
      onNavigate(menu, tab);
    }
  };
  // Klik pada notifikasi BROWSER (service worker → bridge) menavigasi lewat
  // jalur yang sama persis dengan klik item lonceng di atas: pecah link
  // 'menu:tab' lalu onNavigate.
  useEffect(() => {
    setBrowserNotifyNavigationHandler((link) => {
      const [menu, tab] = link.split(':');
      onNavigate(menu, tab);
    });
    return () => setBrowserNotifyNavigationHandler(null);
  }, [onNavigate]);
  const handleNotificationSettings = () => {
    onNavigate('pengaturan', 'notifications');
  };

  const helpRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const langRef = useRef<HTMLDivElement>(null);
  const currencyRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (helpRef.current && !helpRef.current.contains(event.target as Node)) {
        setHelpOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
        setThemeOpen(false);
      }
      if (langRef.current && !langRef.current.contains(event.target as Node)) {
        setLangOpen(false);
      }
      if (currencyRef.current && !currencyRef.current.contains(event.target as Node)) {
        setCurrencyOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHelpOpen(false);
        setProfileOpen(false);
        setThemeOpen(false);
        setLangOpen(false);
        setCurrencyOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const renderRoleBadge = (role: UserRole) => {
    const styles: Record<UserRole, { bg: string; color: string; border: string; label: string }> = {
      SUPER_ADMIN: { bg: 'var(--ez-hue-blue-bg)', color: 'var(--ez-color-primary-hover)', border: 'var(--ez-hue-blue-border)', label: 'Super Admin' },
      ESTIMATOR: { bg: 'var(--ez-hue-green-bg)', color: 'var(--ez-hue-green-text)', border: 'var(--ez-hue-green-border)', label: 'Estimator' },
      DIREKSI: { bg: 'var(--ez-hue-purple-bg)', color: 'var(--ez-hue-purple-text)', border: 'var(--ez-hue-purple-border)', label: 'Direksi' },
      CLIENT: { bg: 'var(--ez-hue-amber-bg)', color: 'var(--ez-hue-amber-text)', border: 'var(--ez-hue-amber-border)', label: 'Client' },
      EDITOR: { bg: 'var(--ez-color-surface-tertiary)', color: 'var(--ez-color-text-slate)', border: 'var(--ez-color-border-strong)', label: 'Editor' },
    };
    const currentStyle = styles[role] || styles.SUPER_ADMIN;

    return (
      <span
        style={{
          fontSize: '11px',
          fontWeight: 700,
          padding: '2px 8px',
          borderRadius: '999px',
          background: currentStyle.bg,
          color: currentStyle.color,
          border: `1px solid ${currentStyle.border}`,
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          letterSpacing: '0.01em',
        }}
      >
        {currentStyle.label}
      </span>
    );
  };

  return (
    <header
      style={{
        background: 'var(--ez-color-surface)',
        borderBottom: '1px solid var(--ez-color-border-neutral)',
        position: 'sticky',
        top: 0,
        zIndex: 40,
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
      }}
    >
      <div
        className="ezrab-topbar-row"
        style={{
          height: isNarrowMobile ? '48px' : '46px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: isNarrowMobile ? '0 12px' : '0 16px',
          gap: '10px',
        }}
      >
      {/* =======================================================================
          LEFT: BRAND LOGO / IDENTITY (MOBILE HAMBURGER)
         ======================================================================= */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
        {isMobile && onOpenMobileDrawer && (
          <button
            onClick={onOpenMobileDrawer}
            aria-label="Buka Menu Navigasi"
            className="ezrab-touch-target"
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '7px',
              background: 'var(--ez-color-surface-secondary)',
              border: '1px solid var(--ez-color-border-line)',
              color: 'var(--ez-color-text-ink)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'background 0.15s ease',
            }}
          >
            <MenuIcon size={19} />
          </button>
        )}

        <div
          onClick={() => onNavigate('dashboard')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            cursor: 'pointer',
            userSelect: 'none',
          }}
          title="EZRAB — Workspace"
        >
          {isNarrowMobile && (
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                background: 'var(--ez-color-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ez-color-on-primary)',
                fontWeight: 800,
                fontSize: '13px',
                boxShadow: 'var(--ez-shadow-logo)',
              }}
            >
              EZ
            </div>
          )}
        </div>
      </div>

      {/* =======================================================================
          CENTER: GLOBAL SEARCH (CLEAN & SUBTLE)
         ======================================================================= */}
      {!isNarrowMobile && (
      <div
        className="ezrab-topbar-center"
        style={{
          display: 'flex',
          justifyContent: 'center',
          flex: 1,
          padding: '0 12px',
        }}
      >
        <div
          ref={searchWrapRef}
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            width: '100%',
            maxWidth: isNarrowMobile ? '100%' : '460px',
          }}
        >
          <Search
            size={16}
            color="var(--ez-color-text-faint)"
            style={{ position: 'absolute', left: '12px', pointerEvents: 'none' }}
          />
          <input
            ref={searchInputRef}
            type="text"
            className="ezrab-topbar-search-input"
            placeholder={t('nav.search_placeholder')}
          value={searchQuery}
          onChange={(e) => { onSearchChange(e.target.value); setActiveResultIdx(0); setSearchFocused(true); }}
          aria-label={t('nav.search_aria_label')}
          style={{
            width: '100%',
            height: '32px',
            paddingLeft: '34px',
            paddingRight: isNarrowMobile ? '12px' : '50px',
            borderRadius: '8px',
            background: 'var(--ez-color-surface-secondary)',
            border: '1px solid var(--ez-color-border-line)',
            fontSize: '13px',
            color: 'var(--ez-color-text-primary)',
            outline: 'none',
            transition: 'border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease',
          }}
onFocus={(e) => {
            e.currentTarget.style.background = 'var(--ez-color-surface)';
            e.currentTarget.style.borderColor = 'var(--ez-color-primary)';
            e.currentTarget.style.boxShadow = 'var(--ez-focus-ring)';
            setSearchFocused(true);
          }}
          onBlur={(e) => {
            e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
            e.currentTarget.style.borderColor = 'var(--ez-color-border-line)';
            e.currentTarget.style.boxShadow = 'none';
            setTimeout(closeSearch, 120);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && searchResults.length > 0) {
              e.preventDefault();
              setActiveResultIdx((i) => (i + 1) % searchResults.length);
            } else if (e.key === 'ArrowUp' && searchResults.length > 0) {
              e.preventDefault();
              setActiveResultIdx((i) => (i - 1 + searchResults.length) % searchResults.length);
            } else if (e.key === 'Enter' && searchResults.length > 0) {
              e.preventDefault();
              pickResult(searchResults[activeResultIdx] ?? searchResults[0]);
            } else if (e.key === 'Escape') {
              onSearchChange('');
              searchInputRef.current?.blur();
            }
          }}
        />
        {!isNarrowMobile && (
          <span
            style={{
              position: 'absolute',
              right: '10px',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--ez-color-text-faint)',
              border: '1px solid var(--ez-color-border-line)',
              padding: '2px 6px',
              borderRadius: '5px',
              background: 'var(--ez-color-surface)',
              pointerEvents: 'none',
            }}
          >
            ⌘ K
          </span>
        )}

        {/* Hasil pencarian global */}
        {searchFocused && searchQuery.trim() && (
          <div
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              left: 0,
              right: 0,
              background: 'var(--ez-color-surface)',
              borderRadius: '14px',
              border: '1px solid var(--ez-color-border)',
              boxShadow: '0 16px 40px rgba(15,23,42,0.14)',
              zIndex: 100,
              overflow: 'hidden',
              maxHeight: 'min(380px, 60vh)',
              overflowY: 'auto',
            }}
          >
            {searchResults.length === 0 ? (
              <div style={{ padding: '18px 16px', fontSize: 13, color: 'var(--ez-color-text-muted)', textAlign: 'center' }}>
                Tidak ada hasil untuk “{searchQuery.trim()}”.
              </div>
            ) : (
              (() => {
                let lastGroup = '';
                return searchResults.map((r, i) => {
                  const header = r.group !== lastGroup ? r.group : null;
                  lastGroup = r.group;
                  return (
                    <div key={r.key}>
                      {header && (
                        <div style={{ padding: '10px 14px 4px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--ez-color-text-muted)' }}>
                          {header.toUpperCase()}
                        </div>
                      )}
                      <button
                        onMouseDown={(e) => { e.preventDefault(); pickResult(r); }}
                        onMouseEnter={() => setActiveResultIdx(i)}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '9px 14px',
                          background: i === activeResultIdx ? 'var(--ez-color-primary-soft)' : 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span style={{ flexShrink: 0, display: 'flex' }}>{r.icon}</span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ez-color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {r.label}
                          </span>
                          {r.sub && (
                            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ez-color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {r.sub}
                            </span>
                          )}
                        </span>
                      </button>
                    </div>
                  );
                });
              })()
            )}
          </div>
        )}
        </div>
      </div>
      )}

      {/* =======================================================================
          RIGHT: NOTIFICATION + HELP + PROFILE MENU
         ======================================================================= */}
      <div className="ezrab-topbar-right" style={{ display: 'flex', alignItems: 'center', gap: isNarrowMobile ? '6px' : '8px', flexShrink: 0 }}>

{/* 0. STATUS PENYIMPANAN (B3 2026-11-25): SaveStatusIndicator sebelumnya
            TIDAK PERNAH di-mount di mana pun — gagal simpan (kuota dsb.)
            + konflik antar-tab tidak terlihat user sama sekali, padahal
            status + modal error/konflik sudah dibangun di komponennya.
            m-08 (gelombang 1B): indikator kini tampil juga di HP sempit —
            varian compact memakai label pendek agar cluster kanan HP
            tidak terdesak, dan modal error tetap bisa dibuka dari pill. */}
        <SaveStatusIndicator compact />

{/* 0. THEME TOGGLE (terang/gelap) — di HP ringkas: tema tetap bisa
            diganti dari Pengaturan > Preferensi, TopBar HP fokus ke kredit. */}
        {!isNarrowMobile && (
        <button
          type="button"
          onClick={() => setTheme(isDark ? 'light' : 'dark')}
          title={isDark ? 'Mode terang' : 'Mode gelap'}
          aria-label={isDark ? 'Mode terang' : 'Mode gelap'}
          aria-pressed={isDark}
          style={{
            width: '32px',
            height: '32px',
            borderRadius: '8px',
            border: '1px solid var(--ez-color-border-line)',
            background: 'var(--ez-color-surface)',
            color: 'var(--ez-color-text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          {isDark ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        )}

        {/* 0a. CURRENCY SELECTOR — ganti kurs tampil dari Top Bar (owner 2026-10-27).
            Animasi loading: Loader2 berputar selama refreshRates berjalan.
            Sisa overhaul S1 (owner 2026-11-09): di HP ringkas tombol ini
            DISEMBUNYIKAN — ia adalah "pil kosong ±66px" pada audit video:
            satu-satunya elemen cluster kanan dengan min-width tetap 64px,
            berbatasan dengan pil kredit, berlabel redup (kode 3 huruf)
            sehingga terbaca kosong sambil memakan lebar hingga pil kredit
            terpotong. Kurs tampil tetap bisa diganti dari Pengaturan —
            pola yang sama seperti pemilih bahasa/tema/bantuan di HP. */}
        {!isNarrowMobile && (
        <div style={{ position: 'relative' }} ref={currencyRef}>
          <style>{`@keyframes ezTopbarSpin { to { transform: rotate(360deg); } }`}</style>
          <button
            type="button"
            onClick={() => {
              setCurrencyOpen(!currencyOpen);
              setHelpOpen(false);
              setProfileOpen(false);
              setLangOpen(false);
            }}
            title="Ganti mata uang tampil (default: IDR)"
            aria-label="Ganti mata uang tampil"
            aria-expanded={currencyOpen}
            disabled={currencyLoading}
            style={{
              height: '32px',
              minWidth: isNarrowMobile ? '50px' : '64px',
              padding: '0 8px',
              borderRadius: '8px',
              border: '1px solid var(--ez-color-border-line)',
              background: currencyOpen ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
              color: currencyOpen ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              cursor: currencyLoading ? 'wait' : 'pointer',
              fontSize: '12px',
              fontWeight: 800,
              letterSpacing: '0.03em',
              fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
              transition: 'all 0.15s ease',
              opacity: currencyLoading ? 0.75 : 1,
            }}
          >
            {currencyLoading ? (
              <Loader2 size={14} style={{ animation: 'ezTopbarSpin 0.9s linear infinite' }} />
            ) : null}
            {displayCurrency}
            {!currencyLoading && <ChevronDown size={13} />}
          </button>

          {currencyOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                right: 0,
                width: '220px',
                background: 'var(--ez-color-surface)',
                borderRadius: '14px',
                border: '1px solid var(--ez-color-border-line)',
                boxShadow: 'var(--ez-shadow-popover)',
                zIndex: 100,
                overflow: 'hidden',
                padding: '6px',
                animation: 'ezrabFadeIn 0.18s ease-out',
              }}
            >
              {SUPPORTED_CURRENCIES.map((code) => {
                const def = CURRENCY_DEFINITIONS[code];
                const isActive = code === displayCurrency;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleCurrencyChange(code)}
                    style={{
                      width: '100%',
                      height: '38px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 10px',
                      borderRadius: '8px',
                      background: isActive ? 'var(--ez-hue-blue-bg)' : 'transparent',
                      border: 'none',
                      color: isActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-body)',
                      fontSize: '12.5px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'background 0.12s ease',
                    }}
                  >
                    <span>{def.symbol} {code} — {def.name}</span>
                    {isActive && <Check size={14} />}
                  </button>
                );
              })}
              <div style={{ padding: '6px 10px 2px', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                Nilai tersimpan tetap IDR; yang berubah hanya tampilan.
              </div>
            </div>
          )}
        </div>
        )}

        {/* 0b. LANGUAGE SELECTOR (compact dropdown, wired to I18nContext) —
            di HP ringkas: bahasa tetap bisa diganti dari Pengaturan. */}
        {!isNarrowMobile && (
        <div style={{ position: 'relative' }} ref={langRef}>
          <button
            type="button"
            onClick={() => {
              setLangOpen(!langOpen);
              setHelpOpen(false);
              setProfileOpen(false);
            }}
            title={t('nav.pilih_bahasa')}
            aria-label={t('nav.pilih_bahasa')}
            aria-expanded={langOpen}
            style={{
              height: '32px',
              minWidth: '54px',
              padding: '0 8px',
              borderRadius: '8px',
              border: '1px solid var(--ez-color-border-line)',
              background: langOpen ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
              color: langOpen ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 800,
              letterSpacing: '0.03em',
              fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
              transition: 'all 0.15s ease',
            }}
          >
            {LANG_SHORT[lang]}
            <ChevronDown size={13} />
          </button>

          {langOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                right: 0,
                width: '168px',
                background: 'var(--ez-color-surface)',
                borderRadius: '14px',
                border: '1px solid var(--ez-color-border-line)',
                boxShadow: 'var(--ez-shadow-popover)',
                zIndex: 100,
                overflow: 'hidden',
                padding: '6px',
                animation: 'ezrabFadeIn 0.18s ease-out',
              }}
            >
              {LANG_OPTIONS.map((opt) => {
                const isActive = opt.id === lang;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      setLang(opt.id);
                      setLangOpen(false);
                    }}
                    style={{
                      width: '100%',
                      height: '36px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 10px',
                      borderRadius: '8px',
                      background: isActive ? 'var(--ez-hue-blue-bg)' : 'transparent',
                      border: 'none',
                      color: isActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-body)',
                      fontSize: '12.5px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'background 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      if (!isActive) e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                    }}
                    onMouseLeave={(e) => {
                      if (!isActive) e.currentTarget.style.background = 'transparent';
                    }}
                  >
                    <span>{opt.nativeName}</span>
                    {isActive && <Check size={14} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* 1. NOTIFICATION BELL & POPOVER (real notification center) */}
        <NotificationBell
          isNarrowMobile={isNarrowMobile}
          onItemClick={handleNotificationItemClick}
          onOpenSettings={handleNotificationSettings}
        />

        {/* 2. HELP MENU & POPOVER (DESKTOP) */}
        {!isNarrowMobile && (
          <div style={{ position: 'relative' }} ref={helpRef}>
            <button
              onClick={() => {
                setHelpOpen(!helpOpen);
                setProfileOpen(false);
              }}
              aria-label="Bantuan"
              aria-expanded={helpOpen}
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                background: helpOpen ? 'var(--ez-hue-blue-bg)' : 'transparent',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: helpOpen ? 'var(--ez-color-primary)' : 'var(--ez-color-text-muted)',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                if (!helpOpen) {
                  e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                  e.currentTarget.style.color = 'var(--ez-color-text-primary)';
                }
              }}
              onMouseLeave={(e) => {
                if (!helpOpen) {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = 'var(--ez-color-text-muted)';
                }
              }}
            >
              <HelpCircle size={18} />
            </button>

            {/* Help Popover */}
            {helpOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: 0,
                  width: '280px',
                  background: 'var(--ez-color-surface)',
                  borderRadius: '14px',
                  border: '1px solid var(--ez-color-border-line)',
                  boxShadow: 'var(--ez-shadow-popover)',
                  zIndex: 100,
                  overflow: 'hidden',
                  animation: 'ezrabFadeIn 0.18s ease-out',
                }}
              >
                <div
                  style={{
                    padding: '14px 16px',
                    borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                    background: 'var(--ez-color-surface-faint)',
                  }}
                >
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>Bantuan & Panduan</div>
                  <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                    Dokumentasi dan dukungan teknis EZRAB
                  </div>
                </div>

                <div style={{ padding: '6px' }}>
                  {[
                    // Panduan → picu ulang tur onboarding (mekanisme event yang
                    // sama dengan tombol "Ulangi Tutorial" di Pengaturan).
                    { label: 'Panduan Penggunaan EZRAB', icon: BookOpen, action: () => { setHelpOpen(false); window.dispatchEvent(new CustomEvent(ONBOARDING_OPEN_EVENT)); } },
                    // FAQ → bagian FAQ nyata di halaman publik /fitur.
                    // D-35: dulu navigate + setTimeout 250 ms tetap —
                    // diam-diam gagal bila chunk lazy /fitur belum
                    // termuat. Kini navigasi membawa hash; efek
                    // hash-scroll App.tsx mengulang sampai #faq ada.
                    { label: 'Pusat Bantuan & FAQ', icon: LifeBuoy, action: () => { setHelpOpen(false); navigateTo('/fitur#faq'); } },
                    { label: 'Shortcut Keyboard (⌘ K)', icon: Keyboard, action: () => { setHelpOpen(false); setShortcutOpen(true); } },
                    // Item dukungan teknis DIHAPUS (F6): tidak ada kanal
                    // support nyata di konfigurasi — item itu hanya melempar
                    // ke tab pengaturan yang sama dan menyesatkan.
                  ].map((menuItem) => {
                    const Icon = menuItem.icon;
                    return (
                      <button
                        key={menuItem.label}
                        onClick={menuItem.action}
                        style={{
                          width: '100%',
                          height: '36px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          padding: '0 10px',
                          borderRadius: '8px',
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--ez-color-text-body)',
                          fontSize: '12.5px',
                          fontWeight: 500,
                          cursor: 'pointer',
                          textAlign: 'left',
                          transition: 'background 0.12s ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                          e.currentTarget.style.color = 'var(--ez-color-primary)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.color = 'var(--ez-color-text-body)';
                        }}
                      >
                        <Icon size={15} color="var(--ez-color-text-muted)" />
                        <span>{menuItem.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    padding: '10px 16px',
                    background: 'var(--ez-color-surface-faint)',
                    borderTop: '1px solid var(--ez-color-surface-tertiary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '11px',
                    color: 'var(--ez-color-text-faint)',
                  }}
                >
                  <span>Versi Aplikasi</span>
                  {/* Audit Area A (2026-12-02): label "(Production)"
                      dihapus — aplikasi masih tahap Preview/showcase. */}
                  <span style={{ fontWeight: 700, color: 'var(--ez-color-text-slate)' }}>v2.0.0</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2b. AI CREDIT BALANCE (simulasi) — menuju halaman Kredit AI */}
        <CreditBalance
          compact={isNarrowMobile}
          onOpenCreditPage={() => onNavigate('kredit-ai')}
        />

        {/* 3. PROFILE AVATAR & DROPDOWN MENU */}
        <div style={{ position: 'relative' }} ref={profileRef}>
          <button
            onClick={() => {
              setProfileOpen(!profileOpen);
              setHelpOpen(false);
            }}
            aria-label="Menu akun"
            aria-expanded={profileOpen}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: isNarrowMobile ? '2px' : '3px 6px 3px 3px',
              borderRadius: '8px',
              background: profileOpen ? 'var(--ez-hue-blue-bg)' : 'transparent',
              border: profileOpen ? '1px solid var(--ez-hue-blue-border)' : '1px solid transparent',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              if (!profileOpen) {
                e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
              }
            }}
            onMouseLeave={(e) => {
              if (!profileOpen) {
                e.currentTarget.style.background = 'transparent';
              }
            }}
          >
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={displayUser.name}
                style={{
                  width: isNarrowMobile ? '28px' : '30px',
                  height: isNarrowMobile ? '28px' : '30px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '1.5px solid var(--ez-color-border-line)',
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                aria-label={displayUser.name}
                style={{
                  width: isNarrowMobile ? '28px' : '30px',
                  height: isNarrowMobile ? '28px' : '30px',
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '11px',
                  fontWeight: 800,
                  border: '1.5px solid var(--ez-color-border-line)',
                  flexShrink: 0,
                  userSelect: 'none',
                }}
              >
                {userInitials}
              </div>
            )}
            {!isNarrowMobile && (
              <div style={{ textAlign: 'left', lineHeight: 1.25 }}>
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                  {displayUser.name.split(',')[0]}
                </div>
<div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {/* NEW-04 + fix live 2026-12-18: label peran dari
                      sesi nyata (peran server bootstrap) menang;
                      'Tamu' hanya tanpa sesi & tanpa peran demo PIN
                      — sebelumnya owner SUPER_ADMIN tampil "Tamu"
                      karena hanya peran demo yang dibaca. */}
                  <span>{resolveRoleLabel({
                    sessionUser: supabaseSession?.user ?? null,
                    serverRole,
                    demoRoleName: !supabaseSession && activeRole ? activeRole.name : null,
                  })}</span>
                </div>
              </div>
            )}
          </button>

          {/* Profile Dropdown Menu — wajib muat viewport / bisa
              digulir internal (live 2026-12-16: isi menu ter-crop di
              bawah layar, tidak bisa dilihat). maxHeight memakai
              dvh agar aman di mobile (address bar), overflowY auto
              menggulir isi menu, bukan halaman. */}
          {profileOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                right: 0,
                width: 'min(290px, calc(100vw - 24px))',
                maxHeight: 'calc(100dvh - 96px)',
                background: 'var(--ez-color-surface)',
                borderRadius: '14px',
                border: '1px solid var(--ez-color-border-line)',
                boxShadow: 'var(--ez-shadow-popover)',
                zIndex: 100,
                overflowX: 'hidden',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                WebkitOverflowScrolling: 'touch',
                animation: 'ezrabFadeIn 0.18s ease-out',
              }}
            >
              {/* Profile Header */}
              <div
                style={{
                  padding: '16px',
                  borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                  background: 'linear-gradient(180deg, var(--ez-color-surface-faint) 0%, var(--ez-color-surface) 100%)',
                }}
              >
                <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt={displayUser.name}
                      style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '50%',
                        objectFit: 'cover',
                        border: '2px solid var(--ez-color-surface)',
                        boxShadow: 'var(--ez-shadow-avatar)',
                      }}
                    />
                  ) : (
                    <div
                      aria-label={displayUser.name}
                      style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '15px',
                        fontWeight: 800,
                        border: '2px solid var(--ez-color-surface)',
                        boxShadow: 'var(--ez-shadow-avatar)',
                        userSelect: 'none',
                        flexShrink: 0,
                      }}
                    >
                      {userInitials}
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--ez-color-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {displayUser.name}
                    </div>
                    <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: '1px' }}>
                      {displayUser.email}
                    </div>
                    <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {/* D-83 (Batch G2): sesi tamu tidak membawa badge
                          peran seed (SUPER_ADMIN) — pill netral 'Tamu'. */}
                      {displayUser.role ? (
                        renderRoleBadge(displayUser.role)
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex', alignItems: 'center',
                            fontSize: '10px', fontWeight: 800, letterSpacing: '0.04em',
                            color: 'var(--ez-color-text-muted)', background: 'var(--ez-color-surface-tertiary)',
                            border: '1px solid var(--ez-color-border-line)', padding: '3px 8px', borderRadius: '999px',
                          }}
                        >
                          Tamu
                        </span>
                      )}
                      {/* Peran SERVER (workspace_members via bootstrap):
                          tampil apa adanya; kegagalan bootstrap TIDAK
                          lagi senyap — label jujur + coba lagi
                          (live 2026-12-11: owner tampil Tamu tanpa
                          penjelasan). */}
                      {supabaseSession && serverRole && !displayUser.role && (
                        <span
                          style={{
                            display: 'inline-flex', alignItems: 'center',
                            fontSize: '10px', fontWeight: 800, letterSpacing: '0.04em',
                            color: 'var(--ez-color-text-primary)', background: 'var(--ez-color-surface-tertiary)',
                            border: '1px solid var(--ez-color-border-line)', padding: '3px 8px', borderRadius: '999px',
                          }}
                        >
                          {serverRole}
                        </span>
                      )}
                      {activeRole && (
                        <span
                          title={`${t('settings.role_aktif')}: ${activeRole.name}`}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px',
                            fontSize: '10px', fontWeight: 800, letterSpacing: '0.04em',
color: 'var(--ez-hue-violet-text)', background: 'var(--ez-hue-violet-bg)',
                            border: '1px solid var(--ez-hue-violet-border)', padding: '3px 8px', borderRadius: '999px',
                          }}
                        >
                          {t('auth.mode_demo')} · {activeRole.name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: '12px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: 'var(--ez-color-surface-secondary)',
                    border: '1px solid var(--ez-color-border-line)',
                    fontSize: '11px',
                    color: 'var(--ez-color-text-slate)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Building2 size={13} color="var(--ez-color-text-muted)" />
                  <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {displayWorkspaceName}
                  </span>
                </div>

                {supabaseSession && !serverRole && (
                  <div
                    role="status"
                    style={{
                      marginTop: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: 'var(--ez-color-surface-secondary)',
                      border: '1px solid var(--ez-color-border-line)',
                      fontSize: '11px',
                      color: 'var(--ez-color-text-slate)',
                      lineHeight: 1.45,
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                      {bootstrapPending ? 'Menghubungkan peran server…' : 'Peran server belum terhubung'}
                    </div>
                    {!bootstrapPending && bootstrapError && (
                      <div style={{ marginTop: '2px' }}>{bootstrapErrorLabel(bootstrapDetail)}</div>
                    )}
                    {!bootstrapPending && (
                      <button
                        type="button"
                        onClick={() => retryBootstrap()}
                        style={{
                          marginTop: '6px',
                          padding: '4px 10px',
                          borderRadius: '999px',
                          border: '1px solid var(--ez-color-border-line)',
                          background: 'var(--ez-color-surface)',
                          color: 'var(--ez-color-text-primary)',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Coba lagi
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Menu Links */}
              <div style={{ padding: '6px' }}>
                {([
                  {
                    label: t('nav.menu_profil'),
                    icon: User,
                    action: () => {
                      setProfileOpen(false);
                      onNavigate('pengaturan', 'profile');
                    },
                  },
                  {
                    label: t('nav.menu_pengaturan'),
                    icon: Settings,
                    action: () => {
                      setProfileOpen(false);
                      onNavigate('pengaturan', 'general');
                    },
                  },
                  {
                    label: t('nav.menu_tim'),
                    icon: Users,
                    // D-33 (Batch G2): dinonaktifkan bila kapabilitas
                    // manage-users tidak ada — jangan mengiklankan tab
                    // yang tidak bisa dibuka (dulu: redirect diam-diam
                    // ke Profil). Hanya peran Tim yang punya kapabilitas
                    // ini (NEW-07 — sengaja tidak diberikan ke peran
                    // demo default; lihat UnifiedSettingsView).
                    disabled: !canManageUsers,
                    disabledHint: t('nav.butuh_peran_tim'),
                    action: () => {
                      setProfileOpen(false);
                      onNavigate('pengaturan', 'users');
                    },
                  },
                  {
                    label: t('nav.menu_paket'),
                    icon: CreditCard,
                    action: () => {
                      setProfileOpen(false);
                      onNavigate('pengaturan', 'subscription');
                    },
                  },
                  {
                    label: t('nav.menu_keamanan'),
                    icon: Shield,
                    // D-34 (Batch G2): sama seperti menu_tim, untuk
                    // kapabilitas manage-security.
                    disabled: !canManageSecurity,
                    disabledHint: t('nav.butuh_peran_tim'),
                    action: () => {
                      setProfileOpen(false);
                      onNavigate('pengaturan', 'security');
                    },
                  },
                ] as Array<{
                  label: string;
                  icon: React.ComponentType<{ size?: number; color?: string }>;
                  disabled?: boolean;
                  disabledHint?: string;
                  action: () => void;
                }>).map((item) => {
                  const Icon = item.icon;
                  const itemDisabled = item.disabled === true;
                  return (
                    <button
                      key={item.label}
                      onClick={itemDisabled ? undefined : item.action}
                      disabled={itemDisabled}
                      title={itemDisabled ? item.disabledHint : undefined}
                      aria-disabled={itemDisabled || undefined}
                      style={{
                        width: '100%',
                        height: '36px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0 10px',
                        borderRadius: '8px',
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--ez-color-text-body)',
                        fontSize: '12.5px',
                        fontWeight: 500,
                        cursor: itemDisabled ? 'not-allowed' : 'pointer',
                        opacity: itemDisabled ? 0.55 : 1,
                        textAlign: 'left',
                        transition: 'background 0.12s ease',
                      }}
                      onMouseEnter={(e) => {
                        if (itemDisabled) return;
                        e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                        e.currentTarget.style.color = 'var(--ez-color-primary)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = 'var(--ez-color-text-body)';
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Icon size={15} color="var(--ez-color-text-muted)" />
                        <span>{item.label}</span>
                      </div>
                      {!itemDisabled && <ChevronRight size={13} color="var(--ez-color-border-strong)" />}
                    </button>
                  );
                })}
              </div>

              {/* Theme Section — pindahan dari Pengaturan */}
              <div style={{ padding: '6px', borderTop: '1px solid var(--ez-color-surface-tertiary)' }}>
                <button
                  onClick={() => setThemeOpen(!themeOpen)}
                  aria-expanded={themeOpen}
                  style={{
                    width: '100%',
                    height: '36px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0 10px',
                    borderRadius: '8px',
                    background: themeOpen ? 'var(--ez-color-surface-secondary)' : 'transparent',
                    border: 'none',
                    color: 'var(--ez-color-text-body)',
                    fontSize: '12.5px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.12s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                    e.currentTarget.style.color = 'var(--ez-color-primary)';
                  }}
                  onMouseLeave={(e) => {
                    if (!themeOpen) {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.color = 'var(--ez-color-text-body)';
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <Palette size={15} color="var(--ez-color-text-muted)" />
                    <span>Tema</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                      {THEME_OPTIONS.find((o) => o.id === premiumTheme)?.name ?? 'Default'}
                    </span>
                    <ChevronDown
                      size={13}
                      color="var(--ez-color-border-strong)"
                      style={{ transform: themeOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
                    />
                  </div>
                </button>

                {themeOpen && (
                  <div style={{ padding: '2px 2px 6px' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.05em', color: 'var(--ez-color-text-muted)', padding: '8px 8px 6px' }}>
                      MODE TAMPILAN
                    </div>
                    <div style={{ display: 'flex', gap: '6px', padding: '0 4px' }}>
                      {(['light', 'dark', 'system'] as const).map((m) => {
                        const modeDisabled = premiumTheme !== 'default';
                        const modeActive = theme === m;
                        return (
                          <button
                            key={m}
                            disabled={modeDisabled}
                            onClick={() => setTheme(m)}
                            style={{
                              flex: 1,
                              height: '30px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              border: `1px solid ${modeActive ? 'var(--ez-color-primary)' : 'var(--ez-color-border-line)'}`,
                              background: modeActive ? 'var(--ez-color-primary-soft)' : 'transparent',
                              color: modeActive ? 'var(--ez-color-primary)' : 'var(--ez-color-text-body)',
                              cursor: modeDisabled ? 'not-allowed' : 'pointer',
                              opacity: modeDisabled ? 0.5 : 1,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '5px',
                            }}
                          >
                            {m === 'light' && <Sun size={12} />}
                            {m === 'dark' && <Moon size={12} />}
                            {m === 'light' ? 'Terang' : m === 'dark' ? 'Gelap' : 'Sistem'}
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.05em', color: 'var(--ez-color-text-muted)', padding: '10px 8px 4px' }}>
                      TEMA
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {THEME_OPTIONS.map((opt) => {
                        const isActive = premiumTheme === opt.id;
                        const isPremium = opt.id !== 'default';
                        const locked = isPremium && !canUsePremiumThemes();
                        return (
                          <button
                            key={opt.id}
                            disabled={locked}
                            onClick={() => {
                              if (!locked) setPremiumTheme(opt.id);
                            }}
                            title={locked ? 'Tema premium memerlukan paket Pro' : opt.desc}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '10px',
                              width: '100%',
                              padding: '7px 8px',
                              borderRadius: '8px',
                              border: 'none',
                              background: isActive ? 'var(--ez-color-primary-soft)' : 'transparent',
                              cursor: locked ? 'not-allowed' : 'pointer',
                              textAlign: 'left',
                              opacity: locked ? 0.6 : 1,
                            }}
                            onMouseEnter={(e) => {
                              if (!isActive) e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                            }}
                            onMouseLeave={(e) => {
                              if (!isActive) e.currentTarget.style.background = 'transparent';
                            }}
                          >
                            <span
                              style={{
                                width: '22px',
                                height: '22px',
                                borderRadius: '7px',
                                background: opt.swatch,
                                border: '1px solid var(--ez-color-border-strong)',
                                flexShrink: 0,
                              }}
                            />
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, color: 'var(--ez-color-text-body)' }}>
                                {opt.name}
                                {isPremium && (
                                  <span style={{ fontSize: '8.5px', fontWeight: 800, letterSpacing: '0.06em', padding: '1px 5px', borderRadius: '20px', background: 'var(--ez-color-primary-soft)', color: 'var(--ez-color-primary)', border: '1px solid var(--ez-color-primary)' }}>
                                    PRO
                                  </span>
                                )}
                              </span>
                              <span style={{ display: 'block', fontSize: '10.5px', color: 'var(--ez-color-text-muted)' }}>
                                {locked ? 'Butuh paket Pro' : opt.desc}
                              </span>
                            </span>
                            {isActive && <Check size={14} color="var(--ez-color-primary)" />}
                          </button>
                        );
                      })}
                    </div>
                    {premiumTheme !== 'default' && (
                      <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', padding: '6px 8px 2px' }}>
                        Mode Tampilan nonaktif saat tema premium dipakai.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Ganti peran (try-out 5 peran server) — pindahan dari
                  baris chip di bawah TopBar (owner 2026-11-27): ganti
                  peran adanya di menu pengguna pojok kanan atas.
                  Tampilan browser saja, bukan otorisasi server (lihat
                  src/roles/serverRoleTryout.ts). Dropdown dibiarkan
                  terbuka sesudah memilih agar centang aktif terlihat;
                  toast konfirmasi tampil dari WorkspaceView. */}
              {tryoutRole && onTryoutRoleChange && (
                <div style={{ padding: '6px', borderTop: '1px solid var(--ez-color-surface-tertiary)' }}>
                  <button
                    onClick={() => setRoleOpen(!roleOpen)}
                    aria-expanded={roleOpen}
                    style={{
                      width: '100%',
                      height: '36px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0 10px',
                      borderRadius: '8px',
                      background: roleOpen ? 'var(--ez-color-surface-secondary)' : 'transparent',
                      border: 'none',
                      color: 'var(--ez-color-text-body)',
                      fontSize: '12.5px',
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'background 0.12s ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                      e.currentTarget.style.color = 'var(--ez-color-primary)';
                    }}
                    onMouseLeave={(e) => {
                      if (!roleOpen) {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.color = 'var(--ez-color-text-body)';
                      }
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Users size={15} color="var(--ez-color-text-muted)" />
                      <span>Ganti peran</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                        {tryoutEffective ? TRYOUT_ROLE_META[tryoutRole].label : 'Tamu'}
                      </span>
                      <ChevronDown
                        size={13}
                        color="var(--ez-color-border-strong)"
                        style={{ transform: roleOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
                      />
                    </div>
                  </button>

                  {roleOpen && (
                    <div style={{ padding: '2px 2px 6px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.05em', color: 'var(--ez-color-text-muted)', padding: '8px 8px 6px' }}>
                        PERAN DEMO
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        {TRYOUT_ROLE_ORDER.map((role) => {
                          const meta = TRYOUT_ROLE_META[role];
                          const isActive = tryoutEffective && role === tryoutRole;
                          return (
                            <button
                              key={role}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => onTryoutRoleChange(role)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px',
                                width: '100%',
                                padding: '7px 8px',
                                borderRadius: '8px',
                                border: 'none',
                                background: isActive ? 'var(--ez-color-primary-soft)' : 'transparent',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                              onMouseEnter={(e) => {
                                if (!isActive) e.currentTarget.style.background = 'var(--ez-color-surface-secondary)';
                              }}
                              onMouseLeave={(e) => {
                                if (!isActive) e.currentTarget.style.background = 'transparent';
                              }}
                            >
                              <span
                                aria-hidden="true"
                                style={{
                                  width: '26px', height: '26px', borderRadius: '8px', flex: 'none',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  fontWeight: 800, fontSize: '10.5px', color: '#FFFFFF',
                                  background: meta.color,
                                }}
                              >
                                {meta.initials}
                              </span>
                              <span style={{ flex: 1, minWidth: 0 }}>
                                <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-body)' }}>
                                  {meta.label}
                                </span>
                                <span style={{ display: 'block', fontSize: '10.5px', color: 'var(--ez-color-text-muted)' }}>
                                  {meta.person}
                                </span>
                              </span>
                              {isActive && <Check size={14} color="var(--ez-color-primary)" />}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', padding: '6px 8px 2px' }}>
                        Peran demo ≠ otorisasi server.
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Logout Footer */}
              <div style={{ padding: '6px', borderTop: '1px solid var(--ez-color-surface-tertiary)' }}>
                <button
                  onClick={() => {
                    setProfileOpen(false);
                    // R2: keluar lewat alur terpusat (role + Supabase +
                    // cookie gerbang + kunci transien). Navigasi tetap
                    // milik pemanggil di bawah — logoutAll tidak
                    // menavigasi sendiri. Kegagalan parsial hanya
                    // dicatat, tidak menghentikan keluar lokal.
                    void (async () => {
                      const result = await logoutAll({
                        logoutRole,
                        hasSupabaseSession: !!supabaseSession,
                        signOutSupabase: signOutAuth,
                      });
                      if (!result.allAttemptedOk) {
                        console.warn('[logout] partial failure:', result.errors);
                      }
                      if (onLogout) {
                        onLogout();
                      } else {
                        // Tanpa onLogout: kembali ke landing langsung (tanpa
                        // confirm — confirm browser auto-dismiss di pengujian
                        // membuat tombol ini tampak mati).
                        navigateTo('/');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    })();
                  }}
                  style={{
                    width: '100%',
                    height: '36px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--ez-color-danger-strong)',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.12s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'var(--ez-hue-red-bg)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
<LogOut size={15} color="var(--ez-color-danger-strong)" />
                  {/* NEW-03: komentar lama ("tidak mengakhiri sesi apa
                      pun") SALAH sejak R2 — tombol ini memanggil
                      logoutAll: mengakhiri peran + sesi Supabase +
                      cookie gerbang + kunci transien, lalu kembali
                      ke landing. Kembali tanpa sesi berarti gerbang
                      terkunci lagi. */}
                  <span>{{ id: 'Kembali ke Beranda', en: 'Back to Home', zh: '返回首页', ja: 'ホームに戻る' }[lang]}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      </div>
      {breadcrumb && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: isNarrowMobile ? '2px 12px' : '3px 16px',
            borderTop: '1px solid var(--ez-color-surface-tertiary)',
            background: 'var(--ez-color-surface)',
          }}
        >
          {breadcrumb}
        </div>
      )}
      {shortcutOpen && (
        <div
          role="dialog"
          aria-label={t('nav.shortcut_title')}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1200,
          }}
          onClick={() => setShortcutOpen(false)}
        >
          <div
            style={{
              background: 'var(--ez-color-surface)',
              border: '1px solid var(--ez-color-surface-tertiary)',
              borderRadius: '14px',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
              padding: '20px 22px',
              width: 'min(420px, calc(100vw - 32px))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '12px' }}>
              {t('nav.shortcut_title')}
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13.5px' }}>
              <li>⌘ K / Ctrl+K — {t('nav.shortcut_search')}</li>
              <li>Esc — {t('nav.shortcut_close')}</li>
              <li>Shift+A — {t('nav.shortcut_magic_ai')}</li>
            </ul>
            <div style={{ display: 'flex', gap: '8px', marginTop: '16px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  setShortcutOpen(false);
                  searchInputRef.current?.focus();
                }}
                style={{
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: 'var(--ez-color-primary)',
                  color: '#ffffff',
                }}
              >
                {t('nav.shortcut_search')}
              </button>
              <button
                type="button"
                onClick={() => setShortcutOpen(false)}
                style={{
                  border: '1px solid var(--ez-color-surface-tertiary)',
                  borderRadius: '8px',
                  padding: '8px 14px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: 'transparent',
                }}
              >
                {t('common.tutup')}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
