import React from 'react';
import {
  Plus,
  ChevronRight,
  Sparkles,
  FileText,
  Upload,
  Calculator,
  Shield,
  Folder,
  Clock,
  CheckCircle2,
  TrendingUp,
  Pencil,
  Archive,
} from 'lucide-react';
import { Project } from '../../types';
import { useProject } from '../../context/ProjectContext';
import { useI18n } from '../../i18n';
import { useCurrency } from '../../context/CurrencyContext';
import { countUnpricedRabItems, unpricedInsightText, unpricedAnalysisPrompt } from '../../lib/dashboardInsight';
import { EZRABMascotLucu } from '../mascot/EZRABMascotLucu';
import { buildCanonicalRabValues, canonicalRabValue, countProjectsByStatus, getProjectStatusKey, projectProgressDisplay } from '../projects/projectListMetrics';

interface EzrabAiDashboardViewProps {
  projects: Project[];
  onCreateProject: () => void;
  onSelectProject: (projectId: string, menu?: string) => void;
  onNavigateToTab: (tab: string, projectId?: string | null) => void;
  onNavigateToProjects?: (filter: string) => void;
  onOpenMagicAi: (mode?: 'chat' | 'ded-rab', prompt?: string) => void;
  onOpenSubscription: () => void;
  onResetData?: () => void;
  onOpenOnboarding?: () => void;
  activities?: Array<{ text: string; time: string; type: string }>;
}

/* ------------------------------------------------------------------ */
/* Helpers — all values derived from real project data, never invented */
/* ------------------------------------------------------------------ */

/** BCP47 locale untuk bahasa antarmuka yang sedang aktif. */
const localeForLang = (lang: string): string =>
  ({ id: 'id-ID', en: 'en-US', zh: 'zh-CN', ms: 'ms-MY' } as Record<string, string>)[lang] ?? 'id-ID';

/** Tanggal panjang mengikuti bahasa antarmuka, mis. "Rabu, 14 Oktober 2026". */
const formatDateLong = (d: Date, lang: string): string =>
  new Intl.DateTimeFormat(localeForLang(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);

const formatRpFull = (v: number): string =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(v);

/** Short Indonesian Rp label for stat cards: Rp 684 jt / Rp 4,2 M */
const formatRpShort = (v: number): string => {
  if (v >= 1_000_000_000) {
    const n = v / 1_000_000_000;
    return `Rp ${n.toLocaleString('id-ID', { maximumFractionDigits: n >= 100 ? 0 : 1 })} M`;
  }
  if (v >= 1_000_000) {
    return `Rp ${Math.round(v / 1_000_000).toLocaleString('id-ID')} jt`;
  }
  return formatRpFull(v);
};

const formatProjectDate = (dateStr: string | undefined, lang: string): string => {
  if (!dateStr) return '-';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const datePart = new Intl.DateTimeFormat(localeForLang(lang), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(d);
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${datePart}, ${hours}:${minutes}`;
  } catch {
    return dateStr;
  }
};

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

export const EzrabAiDashboardView: React.FC<EzrabAiDashboardViewProps> = ({
  projects,
  onCreateProject,
  onSelectProject,
  onNavigateToTab,
  onNavigateToProjects,
  onOpenMagicAi,
  activities,
}) => {
  // Navigasi ke menu Proyek dengan filter status tertentu (fallback: tab proyek).
  const goProjects = (filter: string) => {
    if (onNavigateToProjects) onNavigateToProjects(filter);
    else onNavigateToTab('proyek');
  };

  const { currentProject, setCurrentProjectId, allRabItems } = useProject();
  const { displayCurrency, formatDisplay } = useCurrency();
const { t, lang } = useI18n();

  // F1a: "EZRAB Insight" dihitung dari data nyata (item RAB lintas proyek
  // yang belum berharga resmi). Kartu disembunyikan bila hitungannya 0 —
  // angka hardcode lama ("3 item material") dihapus.
  const unpricedCount = countUnpricedRabItems(allRabItems);

  // Proyek terkini: urut updatedAt terbaru. W1: nilai RAB dari total
  // kanonis item nyata (sama dengan Semua Proyek/Rekapitulasi), bukan
  // cache totalRab/grandTotal yang bisa berbeda antar permukaan.
  const recentProjects = [...projects]
    .sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0))
    .slice(0, 3);
  const canonicalRabValues = buildCanonicalRabValues(projects, allRabItems);
  const projectRabValue = (p: Project): number | null => canonicalRabValue(canonicalRabValues, p);

  // Dynamic time-based greeting (localized)
  const getLocalizedGreeting = (): string => {
    const hour = new Date().getHours();
    if (hour >= 4 && hour < 11) {
      return t('dashboard.pagi');
    } else if (hour >= 11 && hour < 15) {
      return t('dashboard.siang');
    } else if (hour >= 15 && hour < 18) {
      return t('dashboard.sore');
    } else {
      return t('dashboard.malam');
    }
  };

  // Genuine project metrics — W1: klasifikasi saling eksklusif bersama
  // (arsip menang) agar kartu sama dengan badge tab Proyek.
  const statusCounts = countProjectsByStatus(projects);
  const totalProjects = statusCounts.total;
  const inProgressProjects = statusCounts.berjalan;
  const completedProjects = statusCounts.selesai;
  const draftProjects = statusCounts.draft;

  // W1: tombol "Buka Proyek" membuka proyek terkini yang sama dengan
  // baris teratas tabel (updatedAt terbaru), bukan projects[0] urutan simpan.
  const latestProject = currentProject || recentProjects[0] || null;

  // Pastel status pills (tints only, no heavy borders)
  const getStatusBadge = (proj: Project) => {
    switch (getProjectStatusKey(proj)) {
      case 'berjalan':
return { label: t('dashboard.status_aktif'), bg: 'var(--ez-color-primary-soft)', color: 'var(--ez-color-info)' };
      case 'selesai':
        return { label: t('dashboard.status_selesai'), bg: 'var(--ez-pastel-mint)', color: 'var(--ez-color-success)' };
      case 'arsip':
        return { label: t('dashboard.status_arsip'), bg: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-muted)' };
      default:
        return { label: t('dashboard.status_draft'), bg: 'var(--ez-pastel-cream)', color: 'var(--ez-color-warning)' };
    }
  };

  const FONT = "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif";
  const CARD_SHADOW = 'var(--ez-shadow-card)';

  /* ---------------- Empty state: no fake zeros ---------------- */
  if (totalProjects === 0) {
    return (
      <div
        className="ezrab-dashboard-view"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
          maxWidth: '1440px',
          margin: '0 auto',
          width: '100%',
          color: 'var(--ez-color-text-primary)',
          fontFamily: FONT,
        }}
      >
        <style>{`
          @keyframes ezdb-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
          @media (prefers-reduced-motion: reduce) { .ezdb-anim { animation: none !important; } }
        `}</style>
        <header style={{ marginBottom: '2px' }}>
          <h1 style={{ fontSize: '24px', fontWeight: 800, letterSpacing: '-0.3px', margin: 0 }}>
            {t('dash.dashboard')}
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', margin: '4px 0 0 0' }}>
            {getLocalizedGreeting()} — {formatDateLong(new Date(), lang)}
          </p>
        </header>
        <div
          className="ezdb-anim"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: '22px',
            border: '1px solid var(--ez-color-border-soft)',
            boxShadow: CARD_SHADOW,
            padding: '64px 32px',
            textAlign: 'center',
            animation: 'ezdb-rise 0.6s 0.1s both',
          }}
        >
          <div
            style={{
              width: '56px',
              height: '56px',
              borderRadius: '22px',
              background: 'var(--ez-color-primary-soft)',
              color: 'var(--ez-color-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 18px auto',
            }}
          >
            <FileText size={26} />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 800, margin: '0 0 8px 0', color: 'var(--ez-color-text-primary)' }}>
            {t('dash.empty_title')}
          </h2>
          <p style={{ fontSize: '13.5px', color: 'var(--ez-color-text-muted)', margin: '0 0 24px 0', lineHeight: 1.6 }}>
            {t('dash.empty_desc')}
          </p>
          <button
            type="button"
            onClick={onCreateProject}
            style={{
              height: '44px',
              padding: '0 24px',
              borderRadius: '12px',
              background: 'var(--ez-color-primary)',
              color: '#FFFFFF',
              fontSize: '14px',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              boxShadow: '0 4px 14px rgba(37,99,235,0.28)',
            }}
          >
            <Plus size={16} strokeWidth={2.5} />
            <span>{t('dash.buat_proyek_pertama')}</span>
          </button>
        </div>
      </div>
    );
  }

  /* ---------------- Main dashboard ---------------- */
  return (
    <div
      className="ezrab-dashboard-view"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '22px',
        maxWidth: '1440px',
        margin: '0 auto',
        width: '100%',
        color: 'var(--ez-color-text-primary)',
        fontFamily: FONT,
      }}
    >
      <style>{`
        @keyframes ezdb-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .ezdb-anim { animation: none !important; } }
        @media (max-width: 1120px) { .ezdb-hero-annot { display: none !important; } }
        @media (max-width: 1000px) {
          .ezdb-stats { grid-template-columns: 1fr 1fr !important; }
          .ezdb-split { grid-template-columns: 1fr !important; }
        }
        @media (max-width: 640px) {
          .ezdb-stats { grid-template-columns: 1fr !important; }
        }
        @media (max-width: 767px) {
          /* Hero mobile: tumpuk vertikal — tanpa ini maskot flexShrink:0 (min 280px)
             memakan kolom teks hingga tombol terlipat & maskot terpotong tepi. */
          .ezdb-hero { flex-direction: column !important; align-items: stretch !important; padding: 20px 16px !important; min-height: 0 !important; gap: 12px !important; }
          .ezdb-hero-text { max-width: 100% !important; }
          .ezdb-hero h1 { font-size: 26px !important; }
          .ezdb-hero-text p { margin-bottom: 16px !important; }
          /* Maskot diperkecil (190px -> 150px) supaya hero muat satu frame HP;
             coretan tangan disembunyikan di HP — di layar sempit ia menumpuk
             teks dan menambah ramai, padahal hanya dekorasi. */
          .ezdb-hero-mascot { width: min(200px, 60vw) !important; height: 150px !important; margin: 0 auto !important; }
          .ezdb-hero-annot { display: none !important; }
          .ezdb-hero button { white-space: nowrap; }
        }
      `}</style>

      {/* ============ 1. HERO — greeting + mascot ============ */}
      <section
className="ezdb-anim ezdb-hero"
        style={{
          background: 'var(--ez-color-primary-soft)',
          borderRadius: '22px',
          boxShadow: CARD_SHADOW,
          padding: '36px 44px',
          position: 'relative',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '32px',
          minHeight: '280px',
          animation: 'ezdb-rise 0.6s 0s both',
        }}
      >
<div className="ezdb-hero-text" style={{ flex: 1, maxWidth: '580px', position: 'relative', zIndex: 2 }}>
          <div style={{ fontSize: '13.5px', fontWeight: 700, letterSpacing: '0.01em', marginBottom: '10px' }}>
            {/* F1a: sapaan netral — nama "Ahmad" hardcode dihapus (bukan data user). */}
            <span style={{ color: 'var(--ez-color-text-primary)' }}>{getLocalizedGreeting()}</span>
          </div>
          <h1
            style={{
              fontSize: 'clamp(28px, 3.2vw, 36px)',
              fontWeight: 800,
              letterSpacing: '-0.03em',
              color: 'var(--ez-color-text-primary)',
              lineHeight: 1.2,
              margin: '0 0 14px 0',
            }}
          >
            {t('dashboard.hero_title')}
          </h1>
<p style={{ fontSize: '14px', color: 'var(--ez-color-text-secondary)', lineHeight: 1.6, margin: '0 0 24px 0', maxWidth: '520px' }}>
            {t('dashboard.hero_sub')}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={onCreateProject}
              style={{
                height: '42px',
                padding: '0 20px',
                borderRadius: '12px',
                background: 'var(--ez-color-primary)',
                color: '#FFFFFF',
                fontSize: '13.5px',
                fontWeight: 650,
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 14px rgba(37,99,235,0.28)',
                transition: 'all 0.18s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'var(--ez-color-primary-hover)';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'var(--ez-color-primary)';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <Plus size={16} strokeWidth={2.5} />
              <span>{t('dashboard.buat_proyek_baru')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (latestProject) {
                  setCurrentProjectId(latestProject.id);
                  onSelectProject(latestProject.id, 'rab-estimasi');
                } else {
                  onNavigateToTab('proyek');
                }
              }}
              style={{
                height: '42px',
                padding: '0 18px',
                borderRadius: '12px',
                background: 'var(--ez-color-surface)',
                color: 'var(--ez-color-text-primary)',
                fontSize: '13.5px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: CARD_SHADOW,
                transition: 'all 0.18s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <span>{t('dashboard.buka_proyek')}</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>

        {/* Mascot + handwritten annotation */}
        <div
          className="ezdb-hero-mascot"
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            zIndex: 2,
            width: 'clamp(280px, 26vw, 380px)',
            height: 'clamp(260px, 24vw, 360px)',
            padding: '10px',
            overflow: 'visible',
          }}
        >
          <div
            className="ezdb-hero-annot"
            style={{
              position: 'absolute',
              top: '18%',
              left: '-70px',
              transform: 'translateY(-50%)',
              width: '220px',
              height: '138px',
              pointerEvents: 'none',
              zIndex: 10,
            }}
          >
            <svg width="220" height="138" viewBox="0 0 220 138" fill="none">
<text x="81" y="35" textAnchor="middle" fill="var(--ez-color-primary)"
                fontFamily="'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive"
                fontSize="20" fontWeight="700" transform="rotate(-3 81 35)">{t('dash.hero_note_1')}</text>
              <text x="85" y="60" textAnchor="middle" fill="var(--ez-color-primary)"
                fontFamily="'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive"
                fontSize="19" fontWeight="600" transform="rotate(-3 85 60)">{t('dash.hero_note_2')}</text>
              <text x="90" y="87" textAnchor="middle" fill="var(--ez-color-primary)"
                fontFamily="'Caveat', 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive"
                fontSize="21" fontWeight="800" transform="rotate(-3 90 87)">EZRAB</text>
              <path d="M 135 85 C 155 87, 172 95, 187 105" stroke="var(--ez-color-primary)" strokeWidth="2.2" strokeLinecap="round" fill="none" />
              <path d="M 175 106 L 189 105 L 185 92" stroke="var(--ez-color-primary)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            </svg>
          </div>
          <EZRABMascotLucu
            width="100%"
            height="100%"
            enableEyeTracking={true}
            enableFloat={true}
            enableBlink={true}
          />
        </div>
      </section>

      {/* ============ 2. QUICK ACTIONS ============ */}
      <section>
        <h2 style={{ fontSize: '16px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 14px 0' }}>
          {t('dash.quick_actions')}
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
          {[
            { icon: FileText, title: t('dash.qa_rab'), desc: t('dash.qa_rab_desc'), iconBg: 'var(--ez-color-primary-soft)', iconColor: 'var(--ez-color-primary)', onClick: onCreateProject, delay: '0.05s' },
            { icon: Upload, title: t('dash.qa_ded'), desc: t('dash.qa_ded_desc'), iconBg: 'var(--ez-pastel-cream)', iconColor: 'var(--ez-color-warning)', onClick: () => onOpenMagicAi('ded-rab'), delay: '0.1s' },
            { icon: Calculator, title: t('dash.qa_qto'), desc: t('dash.qa_qto_desc'), iconBg: 'var(--ez-pastel-mint)', iconColor: 'var(--ez-color-success)', onClick: () => onNavigateToTab('qto-vc'), delay: '0.15s' },
            { icon: Shield, title: t('dash.qa_ahsp'), desc: t('dash.qa_ahsp_desc'), iconBg: 'var(--ez-pastel-peach)', iconColor: 'var(--ez-color-warning)', onClick: () => onNavigateToTab('ahsp-2026'), delay: '0.2s' },
          ].map((a) => (
            <div
              key={a.title}
              onClick={a.onClick}
              role="button"
              tabIndex={0}
              aria-label={a.title}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') a.onClick(); }}
              className="ezdb-anim ez-mini"
              style={{
                height: '96px',
                background: 'var(--ez-color-surface)',
                borderRadius: '22px',
                border: '1px solid var(--ez-color-border-soft)',
                padding: '16px 18px',
                display: 'flex',
                alignItems: 'center',
                gap: '14px',
                cursor: 'pointer',
                boxShadow: CARD_SHADOW,
                transition: 'all 0.18s ease',
                animation: `ezdb-rise 0.6s ${a.delay} both`,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.08)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = CARD_SHADOW;
              }}
            >
              <div
                style={{
                  width: '42px',
                  height: '42px',
                  borderRadius: '12px',
                  background: a.iconBg,
                  color: a.iconColor,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <a.icon size={20} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)', marginBottom: '2px' }}>
                  {a.title}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', lineHeight: 1.35 }}>
                  {a.desc}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ============ 3. PROYEK ANDA — 4 pastel stat cards ============ */}
      <section>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <div>
            <h2 style={{ fontSize: '17px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 2px 0' }}>
              {t('dash.proyek_anda')}
            </h2>
<span style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)' }}>
              {t('dashboard.ringkasan_aktif')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => goProjects('Semua Proyek')}
            style={{
              fontSize: '12.5px',
              fontWeight: 650,
              color: 'var(--ez-color-primary)',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <span>{t('dash.semua_proyek')}</span>
            <ChevronRight size={14} />
          </button>
        </div>
        <div
          className="ezdb-stats"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '18px' }}
        >
          {[
            { bg: 'var(--ez-stat-sky)', icon: Folder, iconColor: 'var(--ez-color-primary)', value: totalProjects, label: t('dash.stat_total'), sub: `${draftProjects} ${t('dash.stat_draft_word')}`, delay: '0.05s', filter: 'Semua Proyek' },
            { bg: 'var(--ez-stat-cyan)', icon: Clock, iconColor: '#0E7490', value: inProgressProjects, label: t('dash.stat_aktif'), sub: t('dash.stat_aktif_sub'), delay: '0.12s', filter: 'Sedang Dikerjakan' },
            { bg: 'var(--ez-stat-mint)', icon: CheckCircle2, iconColor: 'var(--ez-color-success)', value: completedProjects, label: t('dash.stat_selesai'), sub: t('dash.stat_selesai_sub'), delay: '0.19s', filter: 'Selesai' },
            { bg: 'var(--ez-stat-peach)', icon: FileText, iconColor: 'var(--ez-color-warning)', value: draftProjects, label: t('dash.stat_draft'), sub: t('dash.stat_draft_sub'), delay: '0.26s', filter: 'Draft' },
          ].map((c) => (
            <div
              key={c.label}
              className="ezdb-anim ez-stat"
              role="button"
              tabIndex={0}
              onClick={() => goProjects(c.filter)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goProjects(c.filter); } }}
              style={{
                background: c.bg,
                borderRadius: '22px',
                padding: '22px',
                boxShadow: CARD_SHADOW,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                animation: `ezdb-rise 0.6s ${c.delay} both`,
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '-1px', color: '#FFFFFF', lineHeight: 1.1 }}>
                  {c.value}
                </div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255,255,255,0.9)', marginTop: '6px' }}>
                  {c.label}
                </div>
                <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.8)', marginTop: '2px' }}>
                  {c.sub}
                </div>
              </div>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '12px',
                  background: 'var(--ez-color-surface)',
                  color: c.iconColor,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <c.icon size={20} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ============ 4. SPLIT: DAFTAR PROYEK TERKINI + EZRAB INSIGHT ============ */}
      <section
className="ezdb-split"
        style={{ display: 'grid', gridTemplateColumns: unpricedCount > 0 ? 'minmax(0, 1fr) 350px' : 'minmax(0, 1fr)', gap: '18px', alignItems: 'stretch' }}
      >
        {/* LEFT: Daftar Proyek Terkini table */}
        <div
          className="ezdb-anim"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: '22px',
            border: '1px solid var(--ez-color-border-soft)',
            boxShadow: CARD_SHADOW,
            padding: '24px',
            animation: 'ezdb-rise 0.6s 0.3s both',
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
          }}
        >
          <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--ez-color-text-primary)', margin: '0 0 16px 0' }}>
            {t('dash.daftar_proyek_terkini')}
          </h3>
          <div style={{ overflowX: 'auto', flex: 1 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px', minWidth: '560px' }}>
              <thead>
                <tr style={{ color: 'var(--ez-color-text-muted)', fontWeight: 700, fontSize: '11px', borderBottom: '1px solid var(--ez-color-border-soft)' }}>
                  {[t('dash.col_proyek'), t('dash.col_lokasi'), t('dash.col_nilai_rab'), t('dash.col_progress'), t('dash.col_status'), t('dash.col_updated')].map((h) => (
                    <th key={h} style={{ padding: '8px 12px 12px 6px', fontWeight: 700, letterSpacing: '0.04em' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recentProjects.map((proj) => {
                  const badge = getStatusBadge(proj);
                  // W1: progres belum pernah diisi -> '—', bukan 0% karangan.
                  const progressPct = projectProgressDisplay(proj);
                  const barColor = progressPct != null && progressPct >= 70 ? 'var(--ez-color-success)' : progressPct != null && progressPct > 0 ? 'var(--ez-color-primary)' : 'var(--ez-color-border)';
                  return (
                    <tr
                      key={proj.id}
                      onClick={() => {
                        setCurrentProjectId(proj.id);
                        onSelectProject(proj.id, 'rab-estimasi');
                      }}
                      style={{ borderBottom: '1px solid var(--ez-color-border-soft)', cursor: 'pointer', transition: 'background-color 0.12s ease' }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)')}
                      onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                    >
                      <td style={{ padding: '14px 12px 14px 6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '12px',
                              background: 'var(--ez-color-primary-soft)',
                              color: 'var(--ez-color-primary)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontWeight: 800,
                              fontSize: '12px',
                              flexShrink: 0,
                            }}
                          >
                            {initialsOf(proj.name)}
                          </span>
                          <span style={{ fontWeight: 600, color: 'var(--ez-color-text-primary)', whiteSpace: 'nowrap' }}>
                            {proj.name}
                          </span>
                          {/* W1: proyek contoh wajib berlabel CONTOH di Beranda
                              juga (dulu hanya di Semua Proyek) agar nilai demo
                              tidak tampil sebagai fakta proyek user. */}
                          {proj.isDemo && (
                            <span style={{ fontSize: '10px', fontWeight: 800, letterSpacing: '0.05em', padding: '2px 8px', borderRadius: '99px', background: '#FEF3C7', color: '#92400E', whiteSpace: 'nowrap' }}>
                              CONTOH
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '14px 12px', color: 'var(--ez-color-text-muted)', whiteSpace: 'nowrap' }}>
                        {proj.location || '—'}
                      </td>
                      <td style={{ padding: '14px 12px', color: 'var(--ez-color-text-primary)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {projectRabValue(proj) ? (displayCurrency === 'IDR' ? formatRpFull(projectRabValue(proj) as number) : formatDisplay(projectRabValue(proj) as number)) : '-'}
                      </td>
                      <td style={{ padding: '14px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '110px' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--ez-color-text-muted)', width: '30px' }}>
                            {progressPct != null ? `${progressPct}%` : '—'}
                          </span>
                          <div style={{ flex: 1, height: '6px', borderRadius: '99px', background: 'var(--ez-color-border-soft)', overflow: 'hidden' }}>
                            <div style={{ width: `${progressPct ?? 0}%`, height: '100%', borderRadius: '99px', background: barColor }} />
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '14px 12px' }}>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: '5px 12px',
                            borderRadius: '99px',
                            background: badge.bg,
                            color: badge.color,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: '14px 6px 14px 12px', color: 'var(--ez-color-text-muted)', fontSize: '11.5px', whiteSpace: 'nowrap' }}>
                        {formatProjectDate(proj.updatedAt, lang)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIGHT: EZRAB Insight — hanya tampil bila ada item belum berharga
            resmi (hitungan nyata); bila 0, kartu disembunyikan. */}
        {unpricedCount > 0 && (
        <div
          className="ezdb-anim ez-mini"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: '22px',
            border: '1px solid var(--ez-color-border-soft)',
            boxShadow: CARD_SHADOW,
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            overflow: 'hidden',
            minHeight: '210px',
            animation: 'ezdb-rise 0.6s 0.36s both',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
              <div
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '12px',
                  background: 'var(--ez-color-primary-soft)',
                  color: 'var(--ez-color-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <TrendingUp size={16} />
              </div>
              <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                EZRAB Insight
              </span>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--ez-color-text-secondary)', lineHeight: 1.6, margin: 0, maxWidth: '220px' }}>
              {unpricedInsightText(unpricedCount, lang)}
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-start', marginTop: '20px' }}>
            <button
              type="button"
              // D-30 (Batch G2): bawa konteks analisis ke Chat AI sebagai
              // prefill (tidak autosend) — tombol tidak lagi membuka chat
              // generik kosong. Kartu ini hanya dirender bila
              // unpricedCount > 0, jadi konteksnya selalu ada.
              onClick={() => onOpenMagicAi('chat', unpricedAnalysisPrompt(unpricedCount, lang))}
              style={{
                height: '38px',
                padding: '0 16px',
                borderRadius: '12px',
                background: 'var(--ez-color-surface)',
                color: 'var(--ez-color-primary)',
                border: '1px solid var(--ez-hue-blue-border)',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.15s ease',
                position: 'relative',
                zIndex: 2,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-1px)';
                e.currentTarget.style.background = 'var(--ez-color-primary-soft)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.background = 'var(--ez-color-surface)';
              }}
            >
              <Sparkles size={14} />
              <span>{t('dash.lihat_analisis')}</span>
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
        )}
      </section>

      {/* ============ 5. AKTIVITAS TERBARU ============ */}
      {/* D-36 (Batch G2): padding bawah 96px agar tombol "Lihat Semua"
          di header seksi ini tidak tertutup pill checklist fixed
          (44px, bottom 20px) saat scroll mentok. */}
      <section style={{ paddingBottom: '96px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0 14px 0' }}>
          <h2 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: 0 }}>
            {t('dash.aktivitas_terbaru')}
          </h2>
          <button
            type="button"
            onClick={() => goProjects('Semua Proyek')}
            style={{
              fontSize: '12.5px',
              fontWeight: 650,
              color: 'var(--ez-color-primary)',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <span>{t('dashboard.lihat_semua')}</span>
            <ChevronRight size={14} />
          </button>
        </div>
        <div
          className="ezdb-anim"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: '22px',
            border: '1px solid var(--ez-color-border-soft)',
            boxShadow: CARD_SHADOW,
            padding: '6px 24px',
            animation: 'ezdb-rise 0.6s 0.42s both',
          }}
        >
          {activities && activities.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {activities.slice(0, 5).map((a, i, arr) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    gap: '12px',
                    alignItems: 'flex-start',
                    padding: '11px 0',
                    borderBottom: i < arr.length - 1 ? '1px solid var(--ez-color-border-soft)' : 'none',
                  }}
                >
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '10px',
                      flexShrink: 0,
                      background:
                        a.type === 'create'
                          ? 'var(--ez-pastel-sky)'
                          : a.type === 'done'
                            ? 'var(--ez-pastel-mint)'
                            : a.type === 'archive'
                              ? 'var(--ez-color-surface-tertiary)'
                              : 'var(--ez-pastel-cream)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {a.type === 'create' ? (
                      <Plus size={15} color="var(--ez-pill-run-text)" />
                    ) : a.type === 'done' ? (
                      <CheckCircle2 size={15} color="var(--ez-pill-ok-text)" />
                    ) : a.type === 'archive' ? (
                      <Archive size={15} color="var(--ez-color-text-muted)" />
                    ) : (
                      <Pencil size={14} color="var(--ez-pill-wait-text)" />
                    )}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ez-color-text-primary)', lineHeight: 1.45 }}>{a.text}</div>
                    <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>{a.time}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '12.5px', color: 'var(--ez-color-text-muted)', textAlign: 'center', padding: '18px 8px' }}>
              {t('proj.all.activity_empty')}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
