import React, { memo } from 'react';
import {
  BarChart3,
  Calculator,
  Database,
  FileCheck,
  FileText,
  FolderKanban,
  Layers,
  LayoutDashboard,
  Sparkles,
  Table2,
  Wallet,
} from 'lucide-react';
import { useI18n } from '../../../i18n';

export interface MockMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  ai?: boolean;
}

export interface MockMenuSection {
  title: string;
  items: MockMenuItem[];
}

/**
 * Lightweight visual reproduction of the EZRAB workspace chrome
 * (light theme #F8FAFC, accent #2563EB) for the cinematic demo stage.
 * Menu labels mirror the real sidebar (src/components/layout/Sidebar.tsx).
 */
export const MOCK_MENU: MockMenuSection[] = [
  {
    title: '',
    items: [{ id: 'dashboard', label: 'landing.frame_nav_dashboard', icon: <LayoutDashboard size={15} /> }],
  },
  {
    title: 'landing.frame_nav_section_projects',
    items: [
      { id: 'proyek', label: 'landing.frame_nav_projects', icon: <FolderKanban size={15} /> },
      { id: 'kalkulator-volume', label: 'landing.bento_calc_t', icon: <Calculator size={15} /> },
      { id: 'rab-estimasi', label: 'landing.frame_nav_rab_estimate', icon: <Table2 size={15} /> },
      { id: 'ezrab-chat-ai', label: 'Ezrab Chat AI', icon: <Sparkles size={15} />, ai: true },
      { id: 'ded-estimate-ai', label: 'Ded Estimate AI', icon: <FileCheck size={15} />, ai: true },
      { id: 'ai-document', label: 'AI Document', icon: <FileText size={15} />, ai: true },
    ],
  },
  {
    title: 'landing.frame_nav_section_finance',
    items: [
      { id: 'template-rab', label: 'landing.frame_nav_template_rab', icon: <Layers size={15} /> },
      { id: 'keuangan-proyek', label: 'landing.frame_nav_project_finance', icon: <Wallet size={15} /> },
    ],
  },
  {
    title: '',
    items: [
      { id: 'ahsp', label: 'AHSP 2026', icon: <Database size={15} /> },
      { id: 'laporan', label: 'landing.frame_nav_reports', icon: <BarChart3 size={15} /> },
    ],
  },
];

interface DashboardMockProps {
  activeMenuId: string;
  children: React.ReactNode;
}

/** Renders the sidebar + topbar chrome; scene content goes in `children`. */
export const DashboardMock: React.FC<DashboardMockProps> = memo(({ activeMenuId, children }) => {
  const { t } = useI18n();
  // Label menu berupa kunci kamus (landing.*) diterjemahkan; nama produk
  // (Ezrab Chat AI, AHSP 2026, …) tampil apa adanya di semua bahasa.
  const label = (v: string): string => (v.startsWith('landing.') ? t(v) : v);
  return (
  <div className="ch-dash">
    {/* Sidebar (hidden below 640px via CSS; topbar remains) */}
    <aside className="ch-dash-sidebar" aria-hidden="true">
      <div className="ch-dash-logo">
        <span className="ch-dash-logo-mark">E</span>
        <span className="ch-dash-logo-text">EZRAB</span>
      </div>
      <nav className="ch-dash-nav">
        {MOCK_MENU.map((section, si) => (
          <div key={si} className="ch-dash-navgroup">
            {section.title !== '' && <p className="ch-dash-navtitle">{label(section.title)}</p>}
            {section.items.map((item) => (
              <div
                key={item.id}
                className={`ch-dash-navitem${item.id === activeMenuId ? ' is-active' : ''}`}
              >
                <span className="ch-dash-navicon">{item.icon}</span>
                <span className="ch-dash-navlabel">{label(item.label)}</span>
                {item.ai && <span className="ch-dash-aibadge">AI</span>}
              </div>
            ))}
          </div>
        ))}
      </nav>
    </aside>

    {/* Main column */}
    <div className="ch-dash-main">
      <header className="ch-dash-topbar">
        <span className="ch-dash-logo-mark ch-dash-logo-mark--sm">E</span>
        <span className="ch-dash-topbar-title">EZRAB</span>
        <div className="ch-dash-search" aria-hidden="true">
          {t('landing.frame_search_placeholder')}
        </div>
        <span className="ch-dash-avatar" aria-hidden="true">
          D
        </span>
      </header>
      <div className="ch-dash-content">
        {/* Pembungkus geser: di HP konten scene digeser vertikal mengikuti
            progres scene (lihat ProductStage) karena isi scene jauh lebih
            tinggi dari layar demo; di desktop pembungkus ini diam. */}
        <div className="ch-dash-scroll">{children}</div>
      </div>
    </div>
  </div>
  );
});

DashboardMock.displayName = 'DashboardMock';
