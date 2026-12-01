import React, { useState } from 'react';
import {
  LineChart,
  MapPin,
  Sliders,
  CheckCircle,
  Plus,
  Search,
  Play,
} from 'lucide-react';
import { Project } from '../../types';
import { useProject } from '../../context/ProjectContext';
import { useI18n } from '../../i18n/I18nContext';
import { buildCanonicalRabValues, canonicalRabValue, getProjectStatusKey } from './projectListMetrics';

interface InProgressProjectsViewProps {
  projects: Project[];
  onCreateProject: () => void;
  onOpenMagicAi: () => void;
  onNavigateToTab?: (tab: string) => void;
  onOpenProject?: (projectId: string, menu?: string) => void;
}

export const InProgressProjectsView: React.FC<InProgressProjectsViewProps> = ({
  projects,
  onCreateProject,
  onOpenMagicAi,
  onNavigateToTab,
  onOpenProject,
}) => {
  const { updateProject, allRabItems } = useProject();
  const { t, lang } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusSubFilter, setStatusSubFilter] = useState<'all' | 'on_track' | 'behind'>('all');
  
  // Progress modal edit state
  const [editingProgressProjId, setEditingProgressProjId] = useState<string | null>(null);
  const [newProgressVal, setNewProgressVal] = useState<number>(0);

  // W1: klasifikasi bersama — proyek terarsip tidak ikut tampil di sini.
  const inProgressProjects = projects.filter((p) => getProjectStatusKey(p) === 'berjalan');
  const canonicalRabValues = buildCanonicalRabValues(projects, allRabItems);

  const formatRupiah = (val: number) => {
    return 'Rp ' + (val || 0).toLocaleString('id-ID');
  };

  // F1a: status jadwal JUJUR dari data nyata — progres aktual dari field
  // progress (bila terisi), progres rencana dari titik terakhir kurvaSData
  // proyek (bila ada). Dulu: progres kosong dianggap 35% dan rencana
  // dikarang dari paritas panjang id proyek (simulasi). Sekarang nilai yang
  // tidak ada datanya = null dan ditampilkan '—'.
  const getProjectScheduleStatus = (proj: Project) => {
    const progress = typeof proj.progress === 'number' ? proj.progress : null;
    const points = proj.kurvaSData ?? [];
    const lastPoint = points.length > 0 ? points[points.length - 1] : undefined;
    const planned =
      lastPoint && typeof lastPoint.cumulativePlannedPercent === 'number'
        ? lastPoint.cumulativePlannedPercent
        : null;
    const hasActualPoint = points.some((pt) => typeof pt.actualProgressPercent === 'number');
    const deviation =
      progress != null && planned != null && hasActualPoint ? progress - planned : null;
    const isAhead = deviation != null ? deviation >= 0 : null;
    return { progress, planned, deviation, isAhead };
  };

  const scheduleStatuses = inProgressProjects.map(getProjectScheduleStatus);
  const onTrackCount = scheduleStatuses.filter((s) => s.isAhead === true).length;
  const behindCount = scheduleStatuses.filter((s) => s.isAhead === false).length;
  const knownScheduleCount = scheduleStatuses.filter((s) => s.isAhead !== null).length;
  // W1: nilai kanonis dari item nyata (sama dengan Semua Proyek).
  const totalActiveValue = inProgressProjects.reduce(
    (acc, p) => acc + (canonicalRabValue(canonicalRabValues, p) ?? 0),
    0
  );
  const projectsWithProgress = inProgressProjects.filter((p) => typeof p.progress === 'number');
  const avgActiveProgress = projectsWithProgress.length > 0
    ? Math.round(
        projectsWithProgress.reduce((acc, p) => acc + (p.progress as number), 0) /
          projectsWithProgress.length
      )
    : null;

  const filteredProjects = inProgressProjects.filter((proj) => {
    const matchesSearch =
      !searchQuery.trim() ||
      proj.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (proj.clientName || proj.client || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (proj.location || '').toLowerCase().includes(searchQuery.toLowerCase());

    const { isAhead } = getProjectScheduleStatus(proj);
    const matchesSubFilter =
      statusSubFilter === 'all' ||
      (statusSubFilter === 'on_track' && isAhead === true) ||
      (statusSubFilter === 'behind' && isAhead === false);

    return matchesSearch && matchesSubFilter;
  });

  const handleOpenProgressModal = (proj: Project) => {
    setEditingProgressProjId(proj.id);
    // Progres belum terisi mulai dari 0 untuk diisi pengguna — bukan 35 karangan.
    setNewProgressVal(typeof proj.progress === 'number' ? proj.progress : 0);
  };

  const handleSaveProgress = (projId: string) => {
    updateProject(projId, {
      // Audit Area A (2026-12-02): progres disimpan dalam rentang
      // 0–100 (nilai lama di luar rentang tidak merusak bilah/rata-rata).
      progress: Math.min(100, Math.max(0, Math.round(newProgressVal || 0))),
      updatedAt: new Date().toISOString(),
    });
    setEditingProgressProjId(null);
  };

  const noScheduleText =
    ({ id: 'Belum ada data jadwal', en: 'No schedule data', zh: '暂无进度数据', ms: 'Belum ada data jadual' })[lang] ??
    'Belum ada data jadwal';

  const handleMarkAsCompleted = (proj: Project) => {
    if (
      window.confirm(
        t('proj.active.done_confirm_a') + proj.name + t('proj.active.done_confirm_b')
      )
    ) {
      updateProject(proj.id, {
        status: 'completed',
        progress: 100,
        targetDate: proj.targetDate || new Date().toISOString().split('T')[0],
      });
      alert(t('proj.active.done_ok_a') + proj.name + t('proj.active.done_ok_b'));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' , fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" }}>
      <style>{`
        @keyframes ezdb-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .ezdb-anim { animation: none !important; } }
      `}</style>
      {/* 1. TOP 4 LIVE CONSTRUCTION KPIS */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '18px',
        }}
      >
        {/* KPI 1: Proyek Aktif */}
        <div className="ezdb-anim ez-stat ez-stat-cyan" style={{ animation: 'ezdb-rise 0.6s 0.05s both' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255,255,255,0.88)', marginBottom: '8px' }}>
            {t('proj.active.kpi1_t')}
          </div>
          <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '-1px', color: '#FFFFFF' }}>
            {inProgressProjects.length}{' '}
            <span style={{ fontSize: '13px', color: 'rgba(255,255,255,0.85)', fontWeight: 500, letterSpacing: '0' }}>{t('proj.active.kpi1_u')}</span>
          </div>
          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.8)', marginTop: '6px' }}>
            {formatRupiah(totalActiveValue)}
          </div>
        </div>

        {/* KPI 2: On Schedule */}
        <div className="ezdb-anim ez-stat ez-stat-mint" style={{ animation: 'ezdb-rise 0.6s 0.12s both' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255,255,255,0.88)', marginBottom: '8px' }}>
            {t('proj.active.kpi2_t')}
          </div>
          <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '-1px', color: '#FFFFFF' }}>
            {knownScheduleCount > 0 ? (
              <>
                {onTrackCount}{' '}
                <span style={{ fontSize: '13px', color: 'rgba(255,255,255,0.85)', fontWeight: 500, letterSpacing: '0' }}>{t('proj.active.kpi2_u')}</span>
              </>
            ) : (
              '—'
            )}
          </div>
          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.8)', marginTop: '6px' }}>
            {t('proj.active.kpi2_s')}
          </div>
        </div>

        {/* KPI 3: Terlambat / Butuh Percepatan */}
        <div
          className="ezdb-anim ez-stat ez-stat-rose"
          style={{
            animation: 'ezdb-rise 0.6s 0.19s both',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255,255,255,0.88)', marginBottom: '8px' }}>
            {t('proj.active.kpi3_t')}
          </div>
          <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '-1px', color: '#FFFFFF' }}>
            {knownScheduleCount > 0 ? (
              <>
                {behindCount}{' '}
                <span style={{ fontSize: '13px', color: 'rgba(255,255,255,0.85)', fontWeight: 500, letterSpacing: '0' }}>{t('proj.active.kpi3_u')}</span>
              </>
            ) : (
              '—'
            )}
          </div>
          <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.8)', marginTop: '6px' }}>
            {t('proj.active.kpi3_s')}
          </div>
        </div>

        {/* KPI 4: Rata-rata Progres Realisasi */}
        <div className="ezdb-anim ez-stat ez-stat-cream" style={{ animation: 'ezdb-rise 0.6s 0.26s both' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'rgba(255,255,255,0.88)', marginBottom: '8px' }}>
            {t('proj.active.kpi4_t')}
          </div>
          <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '-1px', color: '#FFFFFF' }}>
            {avgActiveProgress != null ? `${avgActiveProgress}%` : '—'}
          </div>
          <div style={{ width: '100%', height: '6px', background: 'rgba(255,255,255,0.35)', borderRadius: 'var(--ez-radius-pill)', overflow: 'hidden', marginTop: '10px' }}>
            <div style={{ width: `${avgActiveProgress ?? 0}%`, height: '100%', background: '#FFFFFF', borderRadius: 'var(--ez-radius-pill)' }} />
          </div>
        </div>
      </div>

      {/* 2. KURVA S & MONITORING HEADER BAR */}
      <div
        className="ezdb-anim"
        style={{
          background: 'var(--ez-color-surface)',
          padding: '16px 20px',
          borderRadius: 'var(--ez-radius-card)',
          border: '1px solid var(--ez-color-border-soft)',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          animation: 'ezdb-rise 0.6s 0.3s both',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: '240px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: '100%', maxWidth: '320px' }}>
            <Search size={14} color="var(--ez-color-text-faint)" style={{ position: 'absolute', left: '12px', top: '12px' }} />
            <input
              type="text"
              placeholder={t('proj.active.search_ph')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                height: '38px',
                paddingLeft: '34px',
                paddingRight: '12px',
                borderRadius: 'var(--ez-radius-control)',
                border: '1px solid var(--ez-color-border-soft)',
                background: 'var(--ez-color-surface-faint)',
                fontSize: '13px',
                color: 'var(--ez-color-text-primary)',
                outline: 'none',
              }}
            />
          </div>

          {/* Subfilter Chips */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              onClick={() => setStatusSubFilter('all')}
              style={{
                height: '32px',
                padding: '0 12px',
                borderRadius: 'var(--ez-radius-pill)',
                fontSize: '12px',
                fontWeight: statusSubFilter === 'all' ? 700 : 600,
                background: statusSubFilter === 'all' ? 'var(--ez-pastel-sky)' : 'var(--ez-color-surface-faint)',
                color: statusSubFilter === 'all' ? 'var(--ez-hue-blue-text-deep)' : 'var(--ez-color-text-muted)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {t('proj.active.chip_all')} ({inProgressProjects.length})
            </button>
            <button
              onClick={() => setStatusSubFilter('on_track')}
              style={{
                height: '32px',
                padding: '0 12px',
                borderRadius: 'var(--ez-radius-pill)',
                fontSize: '12px',
                fontWeight: statusSubFilter === 'on_track' ? 700 : 600,
                background: statusSubFilter === 'on_track' ? 'var(--ez-pastel-mint)' : 'var(--ez-color-surface-faint)',
                color: statusSubFilter === 'on_track' ? 'var(--ez-pill-ok-text)' : 'var(--ez-color-text-muted)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {t('proj.active.chip_track')} ({onTrackCount})
            </button>
            <button
              onClick={() => setStatusSubFilter('behind')}
              style={{
                height: '32px',
                padding: '0 12px',
                borderRadius: 'var(--ez-radius-pill)',
                fontSize: '12px',
                fontWeight: statusSubFilter === 'behind' ? 700 : 600,
                background: statusSubFilter === 'behind' ? '#FCE9E9' : 'var(--ez-color-surface-faint)',
                color: statusSubFilter === 'behind' ? 'var(--ez-hue-rose-text)' : 'var(--ez-color-text-muted)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {t('proj.active.chip_delay')} ({behindCount})
            </button>
          </div>
        </div>

        <button
          onClick={onCreateProject}
          style={{
            height: '38px',
            padding: '0 16px',
            borderRadius: 'var(--ez-radius-control)',
            background: 'var(--ez-color-primary)',
            color: 'var(--ez-color-on-primary)',
            fontSize: '13px',
            fontWeight: 700,
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            boxShadow: '0 4px 14px rgba(37,99,235,0.28)',
          }}
        >
          <Plus size={14} />
          <span>{t('proj.active.add_btn')}</span>
        </button>
      </div>

      {/* 3. ACTIVE PROJECTS DETAILED MONITORING CARDS */}
      {filteredProjects.length === 0 ? (
        <div
          className="ezdb-anim"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: 'var(--ez-radius-card)',
            border: '1px solid var(--ez-color-border-soft)',
            boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
            padding: '48px 24px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            animation: 'ezdb-rise 0.6s 0.36s both',
          }}
        >
          <div
            style={{
              width: '56px',
              height: '56px',
              borderRadius: 'var(--ez-radius-control)',
              background: 'var(--ez-pastel-sky)',
              color: 'var(--ez-color-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '14px',
            }}
          >
            <Play size={26} />
          </div>
          <h3 style={{ fontSize: '17px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: '0 0 6px 0' }}>
            {t('proj.active.empty_t')}
          </h3>
          <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', maxWidth: '380px', margin: '0 0 16px 0', lineHeight: 1.5 }}>
            {t('proj.active.empty_b')}
          </p>
          <button
            onClick={onCreateProject}
            style={{
              height: '40px',
              padding: '0 20px',
              background: 'var(--ez-color-primary)',
              color: 'var(--ez-color-on-primary)',
              borderRadius: 'var(--ez-radius-control)',
              border: 'none',
              fontSize: '14px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {t('proj.active.new_btn')}
          </button>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
            gap: '18px',
          }}
        >
          {filteredProjects.map((proj) => {
            const { progress, planned, deviation, isAhead } = getProjectScheduleStatus(proj);
            const totalCost = canonicalRabValue(canonicalRabValues, proj);

            return (
              <div
                key={proj.id}
                className="ezdb-anim"
                style={{
                  background: 'var(--ez-color-surface)',
                  borderRadius: 'var(--ez-radius-card)',
                  border: '1px solid var(--ez-color-border-soft)',
                  boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                  padding: '22px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '14px',
                  animation: 'ezdb-rise 0.6s 0.36s both',
                }}
              >
                <div>
                  {/* Card Header: Code & Live Status Badge */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '5px 12px',
                        borderRadius: 'var(--ez-radius-pill)',
                        background: 'var(--ez-pastel-sky)',
                        color: 'var(--ez-hue-blue-text-deep)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {proj.projectNumber || proj.id}
                    </span>

                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '5px 12px',
                        borderRadius: 'var(--ez-radius-pill)',
                        background:
                          isAhead === null
                            ? 'var(--ez-color-surface-tertiary)'
                            : isAhead
                              ? 'var(--ez-pastel-mint)'
                              : '#FCE9E9',
                        color:
                          isAhead === null
                            ? 'var(--ez-color-text-muted)'
                            : isAhead
                              ? 'var(--ez-pill-ok-text)'
                              : 'var(--ez-hue-rose-text)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {isAhead === null ? noScheduleText : isAhead ? t('proj.active.badge_on') : t('proj.active.badge_late')}
                    </span>
                  </div>

                  {/* Project Name */}
                  <h4
                    onClick={() => onOpenProject?.(proj.id, 'manajemen-proyek')}
                    style={{
                      fontSize: '15px',
                      fontWeight: 800,
                      color: 'var(--ez-color-text-primary)',
                      margin: '0 0 4px 0',
                      cursor: 'pointer',
                      lineHeight: 1.3,
                    }}
                  >
                    {proj.name}
                    {proj.isDemo && (
                      <span style={{ marginLeft: '8px', fontSize: '10px', fontWeight: 800, letterSpacing: '0.05em', padding: '2px 8px', borderRadius: '99px', background: '#FEF3C7', color: '#92400E', verticalAlign: 'middle' }}>
                        CONTOH
                      </span>
                    )}
                  </h4>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--ez-color-text-muted)', marginBottom: '14px' }}>
                    <MapPin size={12} color="var(--ez-color-text-faint)" />
                    {/* W1: lokasi/klien kosong tampil '—', bukan karangan
                        'Indonesia'/'Klien Umum' dari kamus fallback. */}
                    <span>{proj.location || '—'}</span>
                    <span>•</span>
                    <span>{proj.clientName || proj.client || '—'}</span>
                  </div>

                  {/* Dual Kurva S Progress Comparison Box */}
                  <div
                    style={{
                      background: 'var(--ez-color-surface-faint)',
                      borderRadius: 'var(--ez-radius-control)',
                      padding: '12px',
                      border: '1px solid var(--ez-color-border-soft)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ fontWeight: 600, color: 'var(--ez-color-text-muted)' }}>{t('proj.active.actual_t')}</span>
                      <span style={{ fontWeight: 800, color: 'var(--ez-color-primary)', fontSize: '14px' }}>{progress != null ? `${progress}%` : '—'}</span>
                    </div>

                    {/* Dual Progress Bar */}
                    <div style={{ position: 'relative', width: '100%', height: '8px', background: '#F0EFE9', borderRadius: 'var(--ez-radius-pill)', overflow: 'hidden' }}>
                      {/* Actual Progress Bar */}
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          bottom: 0,
                          width: `${Math.min(100, Math.max(0, progress ?? 0))}%`,
                          background: isAhead === true ? '#16A34A' : 'var(--ez-color-primary)',
                          borderRadius: 'var(--ez-radius-pill)',
                          zIndex: 2,
                        }}
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                      <span>{t('proj.active.planned_t')}<strong>{planned != null ? `${planned}%` : '—'}</strong></span>
                      {deviation != null && (
                        <span style={{ fontWeight: 700, color: isAhead ? 'var(--ez-pill-ok-text)' : 'var(--ez-hue-rose-text)' }}>
                          {t('proj.active.dev_t')}{deviation >= 0 ? `+${deviation}%` : `${deviation}%`}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Inline Quick Progress Slider Editor */}
                  {editingProgressProjId === proj.id && (
                    <div
                      style={{
                        marginTop: '10px',
                        padding: '12px',
                        background: 'var(--ez-pastel-sky)',
                        borderRadius: 'var(--ez-radius-control)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', fontWeight: 700, color: 'var(--ez-hue-blue-text-deep)' }}>
                        <span>{t('proj.active.slider_t')}</span>
                        <span>{newProgressVal}%</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={newProgressVal}
                        onChange={(e) => setNewProgressVal(Number(e.target.value))}
                        style={{ width: '100%', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', lineHeight: 1.4 }}>
                        Progres manual untuk kartu proyek. Bila proyek memiliki tahapan di menu Jadwal/Manajemen Proyek, progres di sana mengikuti tahapan — perbarui progres tahapan agar kedua angka tetap sama.
                      </span>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '2px' }}>
                        <button
                          onClick={() => setEditingProgressProjId(null)}
                          style={{ height: '30px', padding: '0 12px', fontSize: '12px', fontWeight: 600, borderRadius: 'var(--ez-radius-control)', background: 'var(--ez-color-surface)', border: '1px solid var(--ez-color-border-line)', color: 'var(--ez-color-text-primary)', cursor: 'pointer' }}
                        >
                          {t('proj.active.cancel')}
                        </button>
                        <button
                          onClick={() => handleSaveProgress(proj.id)}
                          style={{ height: '30px', padding: '0 12px', fontSize: '12px', borderRadius: 'var(--ez-radius-control)', background: 'var(--ez-color-primary)', color: 'var(--ez-color-on-primary)', border: 'none', fontWeight: 700, cursor: 'pointer' }}
                        >
                          {t('proj.active.save')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Bottom Strip: Value, S-Curve Shortcut, & Mark Complete */}
                <div style={{ borderTop: '1px solid var(--ez-color-border-soft)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)' }}>{t('proj.active.value_t')}</div>
                      <div style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                        {totalCost != null ? formatRupiah(totalCost) : t('proj.all.no_value')}
                      </div>
                    </div>

                    <button
                      onClick={() => handleOpenProgressModal(proj)}
                      style={{
                        height: '32px',
                        padding: '0 12px',
                        borderRadius: 'var(--ez-radius-control)',
                        background: 'var(--ez-color-surface)',
                        border: '1px solid var(--ez-color-border-line)',
                        fontSize: '12px',
                        fontWeight: 700,
                        color: 'var(--ez-color-text-primary)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Sliders size={12} />
                      <span>{t('proj.active.update_opname')}</span>
                    </button>
                  </div>

                  {/* Primary Navigation Buttons */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      onClick={() => onOpenProject?.(proj.id, 'kurva-s')}
                      style={{
                        flex: 1,
                        height: '36px',
                        borderRadius: 'var(--ez-radius-control)',
                        background: 'var(--ez-pastel-sky)',
                        border: 'none',
                        color: 'var(--ez-hue-blue-text-deep)',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '4px',
                      }}
                    >
                      <LineChart size={13} />
                      <span>{t('proj.active.curve_btn')}</span>
                    </button>

                    <button
                      onClick={() => onOpenProject?.(proj.id, 'manajemen-proyek')}
                      style={{
                        flex: 1,
                        height: '36px',
                        borderRadius: 'var(--ez-radius-control)',
                        background: 'var(--ez-color-primary)',
                        color: 'var(--ez-color-on-primary)',
                        fontSize: '12px',
                        fontWeight: 700,
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {t('proj.active.dash_btn')} →
                    </button>

                    <button
                      onClick={() => handleMarkAsCompleted(proj)}
                      title={t('proj.active.complete_title')}
                      style={{
                        height: '36px',
                        width: '36px',
                        borderRadius: 'var(--ez-radius-control)',
                        background: 'var(--ez-pastel-mint)',
                        border: 'none',
                        color: 'var(--ez-pill-ok-text)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                      }}
                    >
                      <CheckCircle size={15} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
