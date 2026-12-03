import React, { useState, useMemo } from 'react';
import {
  History,
  GitCompare,
  GitBranch,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  ArrowRight,
  TrendingDown,
  TrendingUp,
  Sliders,
  Edit3,
  Layers,
  FileSpreadsheet,
  Download,
  Search,
  Check,
  X,
  Sparkles,
  Info,
  Calendar,
  User,
  ExternalLink,
  ChevronRight,
  FileText,
  Lock,
} from 'lucide-react';
import {
  EstimateVersion,
  VersionDiffItem,
  EstimateScenario,
  RabItem,
  Project,
} from '../../types';
import {
  VersionAndScenarioEngine,
} from '../../engine/versionAndScenarioEngine';
import { nextVersionNumber } from '../../engine/estimateVersioning';
import { resolveProjectCostConfig } from '../../engine/projectCostConfig';
import { formatCurrencyIDR } from '../../calculations/decimalEngine';

interface EstimateVersionAndScenarioModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentProject: Project | null;
  currentRabItems: RabItem[];
  versions: EstimateVersion[];
  /**
   * NEW-10 (Batch A): id versi AKTIF (dari ProjectContext). Badge
   * "CURRENT ACTIVE" + visibilitas tombol Pulihkan mengikuti penunjuk ini,
   * BUKAN posisi indeks — dulu `vIdx === 0` dianggap latest, padahal versi
   * ditambahkan kronologis (indeks 0 = baseline tertua), sehingga badge +
   * tombol Pulihkan terbalik begitu ada ≥2 versi.
   */
  activeVersionId: string | null;
  onCreateVersion: (label: string, description: string, notes?: string) => void;
  /**
   * D-43: mengembalikan hasil aktivasi (untuk pesan gagal) dan menerima id
   * versi aktif yang teramati pemanggil sebagai guard anti-basi.
   */
  onRestoreVersion: (
    version: EstimateVersion,
    expectedActiveVersionId?: string | null
  ) => { success: boolean; message: string } | void;
  onApplyScenarioToSpreadsheet: (scenario: EstimateScenario) => void;
}

export const EstimateVersionAndScenarioModal: React.FC<EstimateVersionAndScenarioModalProps> = ({
  isOpen,
  onClose,
  currentProject,
  currentRabItems,
  versions,
  activeVersionId,
  onCreateVersion,
  onRestoreVersion,
  onApplyScenarioToSpreadsheet,
}) => {
  // Modal View: 'VERSIONS' | 'COMPARE' | 'SCENARIOS'
  const [activeTab, setActiveTab] = useState<'VERSIONS' | 'COMPARE' | 'SCENARIOS'>('VERSIONS');

  // New Revision Form State
  const [isCreatingRevision, setIsCreatingRevision] = useState(false);
  const [newRevLabel, setNewRevLabel] = useState('');
  const [newRevDesc, setNewRevDesc] = useState('');
  const [newRevNotes, setNewRevNotes] = useState('');

  // Version Comparison State
  const [baseVersionId, setBaseVersionId] = useState<string>('');
  const [targetVersionId, setTargetVersionId] = useState<string>('');
  const [diffFilter, setDiffFilter] = useState<'ALL' | 'ADDED' | 'REMOVED' | 'CHANGED'>('ALL');
  const [diffSearchQuery, setDiffSearchQuery] = useState('');

  // Scenarios State
  // D-42: skenario dibangun dari SNAPSHOT BASELINE v1.0 yang sesungguhnya
  // (Batch A: versions[0]/isBaseline), BUKAN dari item live — dan dengan
  // konfigurasi biaya proyek yang sebenarnya (bukan markup ×1.15).
  // Rantai fallback: versi berlabel baseline → versi pertama (kronologis
  // tertua) → item live (bila belum ada versi tersimpan).
  const scenarios = useMemo(() => {
    const baselineItems =
      versions.find((v) => v.isBaseline)?.rabItemsSnapshot ??
      versions[0]?.rabItemsSnapshot ??
      currentRabItems;
    return VersionAndScenarioEngine.generateDefaultScenarios(
      currentProject?.id || 'DEFAULT',
      baselineItems,
      resolveProjectCostConfig(currentProject)
    );
  }, [currentProject, currentRabItems, versions]);

  const [selectedScenarioCode, setSelectedScenarioCode] = useState<EstimateScenario['code']>('SCENARIO_A');

  // Selected Comparison Versions
  const baseVersion = versions.find((v) => v.id === baseVersionId) || versions[versions.length - 1] || null;
  const targetVersion = versions.find((v) => v.id === targetVersionId) || versions[0] || null;

  const comparisonResult = useMemo(() => {
    if (!baseVersion || !targetVersion) return null;
    return VersionAndScenarioEngine.compareVersions(
      baseVersion.rabItemsSnapshot || [],
      targetVersion.rabItemsSnapshot || []
    );
  }, [baseVersion, targetVersion]);

  // Selected Active Scenario
  const activeScenario = scenarios.find((s) => s.code === selectedScenarioCode) || scenarios[1];
  const baselineScenario = scenarios.find((s) => s.isBaseline) || scenarios[0];

  const categoryVariances = useMemo(() => {
    if (!baselineScenario || !activeScenario) return [];
    return VersionAndScenarioEngine.calculateCategoryVariance(
      baselineScenario.items,
      activeScenario.items
    );
  }, [baselineScenario, activeScenario]);

  // Filtered diff items
  const filteredDiffItems = (comparisonResult?.diffItems || []).filter((item) => {
    if (diffFilter === 'ADDED' && item.status !== 'ADDED') return false;
    if (diffFilter === 'REMOVED' && item.status !== 'REMOVED') return false;
    if (diffFilter === 'CHANGED' && (item.status === 'ADDED' || item.status === 'REMOVED' || item.status === 'UNCHANGED')) return false;
    if (diffSearchQuery.trim()) {
      const q = diffSearchQuery.toLowerCase();
      return (
        item.code.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleCreateRevisionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRevDesc.trim()) return;
    // Nomor versi sistem (dari maksimum yang ada) — bukan dari panjang daftar.
    const label = newRevLabel.trim() || nextVersionNumber(versions);
    onCreateVersion(label, newRevDesc.trim(), newRevNotes.trim());
    setIsCreatingRevision(false);
    setNewRevLabel('');
    setNewRevDesc('');
    setNewRevNotes('');
  };

  // PENTING: early return HARUS sesudah semua hooks — return bersyarat di
  // antara hooks membuat React melempar "Rendered more hooks than during
  // the previous render" saat modal dibuka (halaman kosong). Regresi ini
  // dikunci oleh src/test/versionScenarioModalHooks.test.ts.
  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(6px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '1020px',
          maxHeight: '94vh',
          background: 'var(--ez-color-surface)',
          borderRadius: '16px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          border: '1px solid var(--ez-color-border-line)',
        }}
      >
        {/* ---------------------------------------------------------------------
            1. MODAL HEADER & TAB SWITCHER
           --------------------------------------------------------------------- */}
        {/* Header dibuat clean (owner 2026-10-27): mengikuti arah
            dashboard terang — tanpa blok navy, tanpa gradien, tanpa
            huruf kapital semua, tanpa badge tambahan. */}
        <div
          style={{
            padding: '16px 24px',
            background: 'var(--ez-color-surface)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--ez-color-border-line)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                background: 'var(--ez-hue-blue-bg)',
                color: 'var(--ez-hue-blue-text)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <History size={20} />
            </div>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                Versi &amp; Skenario
              </div>
              <div style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                Riwayat versi, bandingkan perubahan, dan uji skenario — baseline asli tidak pernah ditimpa.
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--ez-color-text-muted)',
              cursor: 'pointer',
              padding: '6px',
              borderRadius: '6px',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* ---------------------------------------------------------------------
            PRIMARY NAVIGATION TABS
           --------------------------------------------------------------------- */}
        <div
          style={{
            padding: '8px 24px',
            background: 'var(--ez-color-surface-secondary)',
            borderBottom: '1px solid var(--ez-color-border-line)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              onClick={() => setActiveTab('VERSIONS')}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                background: activeTab === 'VERSIONS' ? 'var(--ez-color-primary)' : 'transparent',
                color: activeTab === 'VERSIONS' ? '#FFFFFF' : 'var(--ez-color-text-slate)',
                border: 'none',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <History size={14} />
              Riwayat Versi ({versions.length})
            </button>

            <button
              onClick={() => {
                if (versions.length >= 2) {
                  setBaseVersionId(versions[versions.length - 1].id);
                  setTargetVersionId(versions[0].id);
                }
                setActiveTab('COMPARE');
              }}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                background: activeTab === 'COMPARE' ? 'var(--ez-color-primary)' : 'transparent',
                color: activeTab === 'COMPARE' ? '#FFFFFF' : 'var(--ez-color-text-slate)',
                border: 'none',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <GitCompare size={14} />
              Bandingkan 2 Versi (Diff)
            </button>

            <button
              onClick={() => setActiveTab('SCENARIOS')}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                background: activeTab === 'SCENARIOS' ? 'var(--ez-color-primary)' : 'transparent',
                color: activeTab === 'SCENARIOS' ? '#FFFFFF' : 'var(--ez-color-text-slate)',
                border: 'none',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <GitBranch size={14} />
              Skenario Estimasi ({scenarios.length})
            </button>
          </div>

          {activeTab === 'VERSIONS' && (
            <button
              onClick={() => setIsCreatingRevision(true)}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                background: '#10B981',
                color: '#FFFFFF',
                border: 'none',
                fontSize: '12px',
                fontWeight: 750,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                boxShadow: '0 2px 6px rgba(16, 185, 129, 0.3)',
              }}
            >
              <Plus size={13} />
              + Buat Revisi Baru
            </button>
          )}
        </div>

        {/* ---------------------------------------------------------------------
            2. SCROLLABLE TAB CONTENT
           --------------------------------------------------------------------- */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* ===================================================================
              TAB 1: VERSION HISTORY LIST
             =================================================================== */}
          {activeTab === 'VERSIONS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* NEW REVISION FORM ACCORDION */}
              {isCreatingRevision && (
                <form
                  onSubmit={handleCreateRevisionSubmit}
                  style={{
                    padding: '16px',
                    borderRadius: 'var(--ez-radius-control)',
                    background: 'var(--ez-color-surface-secondary)',
                    border: '1px solid var(--ez-hue-slate-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                      Snapshot Riwayat Revisi Baru
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsCreatingRevision(false)}
                      style={{ background: 'transparent', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', gap: '10px' }}>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>
                        Nomor Versi
                      </label>
                      <input
                        type="text"
                        value={newRevLabel}
                        onChange={(e) => setNewRevLabel(e.target.value)}
                        placeholder={nextVersionNumber(versions)}
                        style={{
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: '6px',
                          border: '1px solid var(--ez-hue-slate-border)',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>
                        Uraian Perubahan / Revisi *
                      </label>
                      <input
                        type="text"
                        required
                        value={newRevDesc}
                        onChange={(e) => setNewRevDesc(e.target.value)}
                        placeholder="Contoh: Revisi Mutu Beton K-300 dan Penyesuaian Harga Besi D13"
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--ez-hue-slate-border)',
                          fontSize: '12px',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>
                      Catatan Tambahan (Value Engineering & Log Perubahan)
                    </label>
                    <textarea
                      value={newRevNotes}
                      onChange={(e) => setNewRevNotes(e.target.value)}
                      placeholder="Tuliskan justifikasi teknis atau rujukan Berita Acara Rapat..."
                      rows={2}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--ez-hue-slate-border)',
                        fontSize: '12px',
                        resize: 'none',
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setIsCreatingRevision(false)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        background: 'var(--ez-color-surface)',
                        border: '1px solid var(--ez-hue-slate-border)',
                        color: 'var(--ez-color-text-slate)',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      style={{
                        padding: '6px 16px',
                        borderRadius: '6px',
                        background: 'var(--ez-color-primary)',
                        color: '#FFFFFF',
                        border: 'none',
                        fontSize: '12px',
                        fontWeight: 750,
                        cursor: 'pointer',
                      }}
                    >
                      Simpan Snapshot Versi
                    </button>
                  </div>
                </form>
              )}

              {/* VERSIONS TIMELINE LIST */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {versions.length === 0 ? (
                  <div style={{ padding: '30px', textAlign: 'center', color: '#94A3B8' }}>
                    Belum ada riwayat snapshot versi yang tersimpan.
                  </div>
                ) : (
                  versions.map((ver, vIdx) => {
                    // NEW-10 (Batch A): "CURRENT ACTIVE" ditentukan penunjuk
                    // versi aktif (id), BUKAN posisi. Versi ditambahkan
                    // kronologis (terlama dulu) — indeks 0 adalah baseline,
                    // bukan versi terbaru. Tombol Pulihkan tampil untuk
                    // semua versi KECUALI yang aktif.
                    const isActive = activeVersionId !== null && ver.id === activeVersionId;

                    return (
                      <div
                        key={ver.id || vIdx}
                        style={{
                          padding: '14px 18px',
                          borderRadius: 'var(--ez-radius-control)',
                          background: isActive ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
                          border: isActive ? '1px solid var(--ez-hue-blue-border)' : '1px solid var(--ez-color-border-line)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '16px',
                          transition: 'all 0.15s',
                        }}
                      >
                        {/* Left: Version Meta */}
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', flex: 1 }}>
                          <div
                            style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              background: ver.isBaseline ? '#0F172A' : 'var(--ez-color-primary)',
                              color: '#FFFFFF',
                              fontSize: '12px',
                              fontWeight: 800,
                              fontFamily: 'monospace',
                              flexShrink: 0,
                            }}
                          >
                            {ver.versionNumber || `v${vIdx + 1}.0`}
                          </div>

                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                                {ver.description || ver.label || 'Snapshot Estimasi'}
                              </span>
                              {isActive && (
                                <span
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 800,
                                    background: 'var(--ez-hue-blue-bg-deep)',
                                    color: 'var(--ez-hue-blue-text-deep)',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                  }}
                                >
                                  CURRENT ACTIVE
                                </span>
                              )}
                              {ver.isBaseline && (
                                <span
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 800,
                                    background: 'var(--ez-color-surface-tertiary)',
                                    color: 'var(--ez-color-text-slate)',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                  }}
                                >
                                  <Lock size={10} /> BASELINE
                                </span>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px', color: 'var(--ez-color-text-muted)', marginTop: '3px' }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Calendar size={12} color="#94A3B8" />
                                {new Date(ver.timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                              </span>
                              <span>•</span>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <User size={12} color="#94A3B8" />
                                {ver.author || 'Lead Estimator'}
                              </span>
                              <span>•</span>
                              <span>{ver.itemsCount || ver.rabItemsSnapshot?.length || 0} Item Pekerjaan</span>
                            </div>

                            {ver.revisionNotes && (
                              <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-slate)', marginTop: '6px', fontStyle: 'italic', background: 'rgba(255,255,255,0.7)', padding: '4px 8px', borderRadius: '4px' }}>
                                "{ver.revisionNotes}"
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right: Cost & Restore Action */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: '10px', color: 'var(--ez-color-text-muted)', textTransform: 'uppercase' }}>Nilai Total RAB (Biaya Langsung)</div>
                            <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                              {formatCurrencyIDR(ver.costAfter || 0)}
                            </div>
                            {ver.difference !== 0 && (
                              <div
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  color: ver.difference > 0 ? 'var(--ez-hue-rose-text)' : 'var(--ez-hue-green-text)',
                                }}
                              >
                                {ver.difference > 0 ? '+' : ''}
                                {formatCurrencyIDR(ver.difference)} ({ver.percentageDiff > 0 ? '+' : ''}
                                {ver.percentageDiff.toFixed(2)}%)
                              </div>
                            )}
                          </div>

                          {!isActive && (
                            <button
                              onClick={() => {
                                if (window.confirm(`Pulihkan estimasi ke versi "${ver.description}"? State saat ini akan otomatis dicadangkan.`)) {
                                  // D-43: teruskan id aktif teramati sebagai
                                  // guard anti-basi; modal hanya menutup bila
                                  // aktivasi berhasil (pesan gagal tampil
                                  // lewat toast pemanggil).
                                  const res = onRestoreVersion(ver, activeVersionId);
                                  if (!res || res.success) {
                                    onClose();
                                  }
                                }
                              }}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '6px',
                                background: 'var(--ez-color-surface)',
                                border: '1px solid var(--ez-hue-slate-border)',
                                color: 'var(--ez-color-primary)',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '5px',
                              }}
                            >
                              <RotateCcw size={13} />
                              Pulihkan
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ===================================================================
              TAB 2: VERSION COMPARISON (DIFF)
             =================================================================== */}
          {activeTab === 'COMPARE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Selectors Bar */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr auto 1fr',
                  alignItems: 'center',
                  gap: '12px',
                  background: 'var(--ez-color-surface-secondary)',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: '1px solid var(--ez-color-border-line)',
                }}
              >
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-muted)', display: 'block', marginBottom: '4px' }}>
                    Versi Dasar (Base / Before):
                  </label>
                  <select
                    value={baseVersionId}
                    onChange={(e) => setBaseVersionId(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--ez-hue-slate-border)',
                      fontSize: '12px',
                      fontWeight: 700,
                      background: 'var(--ez-color-surface)',
                    }}
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.versionNumber} — {v.description} ({formatCurrencyIDR(v.costAfter || 0)})
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ paddingTop: '16px' }}>
                  <ArrowRight size={18} color="#94A3B8" />
                </div>

                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-muted)', display: 'block', marginBottom: '4px' }}>
                    Versi Target Pembanding (Target / After):
                  </label>
                  <select
                    value={targetVersionId}
                    onChange={(e) => setTargetVersionId(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--ez-hue-slate-border)',
                      fontSize: '12px',
                      fontWeight: 700,
                      background: 'var(--ez-color-surface)',
                    }}
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.versionNumber} — {v.description} ({formatCurrencyIDR(v.costAfter || 0)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {versions.length < 2 && (
                <div style={{ padding: '30px', textAlign: 'center', color: '#94A3B8', fontSize: '12.5px' }}>
                  Perbandingan membutuhkan minimal 2 versi tersimpan. Simpan snapshot versi dari tab Versi terlebih dahulu.
                </div>
              )}

              {/* Comparison Summary Metrics */}
              {comparisonResult && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1.2fr',
                    gap: '12px',
                  }}
                >
                  <div style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)' }}>
                    <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', fontWeight: 700 }}>NILAI VERSI DASAR (BIAYA LANGSUNG)</div>
                    <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)', marginTop: '2px' }}>
                      {formatCurrencyIDR(comparisonResult.baseTotal)}
                    </div>
                  </div>

                  <div style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--ez-hue-blue-bg)', border: '1px solid var(--ez-hue-blue-border)' }}>
                    <div style={{ fontSize: '10.5px', color: 'var(--ez-hue-blue-text-deep)', fontWeight: 700 }}>NILAI VERSI TARGET (BIAYA LANGSUNG)</div>
                    <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-primary)', marginTop: '2px' }}>
                      {formatCurrencyIDR(comparisonResult.targetTotal)}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: comparisonResult.totalDelta >= 0 ? 'var(--ez-hue-rose-bg)' : 'var(--ez-hue-emerald-bg)',
                      border: `1px solid ${comparisonResult.totalDelta >= 0 ? 'var(--ez-hue-rose-border)' : 'var(--ez-hue-green-border-deep)'}`,
                    }}
                  >
                    <div style={{ fontSize: '10.5px', color: comparisonResult.totalDelta >= 0 ? 'var(--ez-hue-rose-text)' : 'var(--ez-hue-green-text)', fontWeight: 700 }}>
                      SELISIH PERUBAHAN
                    </div>
                    <div style={{ fontSize: '15px', fontWeight: 850, color: comparisonResult.totalDelta >= 0 ? 'var(--ez-hue-rose-text)' : 'var(--ez-hue-green-text)', marginTop: '2px' }}>
                      {comparisonResult.totalDelta >= 0 ? '+' : ''}
                      {formatCurrencyIDR(comparisonResult.totalDelta)} ({comparisonResult.percentageDelta >= 0 ? '+' : ''}
                      {comparisonResult.percentageDelta.toFixed(2)}%)
                    </div>
                  </div>
                </div>
              )}

              {/* Diff Filters & Search */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--ez-color-surface-secondary)',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--ez-color-border-line)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    onClick={() => setDiffFilter('ALL')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: diffFilter === 'ALL' ? 'var(--ez-color-primary)' : 'var(--ez-color-surface)',
                      color: diffFilter === 'ALL' ? '#FFFFFF' : 'var(--ez-color-text-slate)',
                      border: diffFilter === 'ALL' ? 'none' : '1px solid var(--ez-hue-slate-border)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Semua ({comparisonResult?.diffItems.length || 0})
                  </button>
                  <button
                    onClick={() => setDiffFilter('ADDED')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: diffFilter === 'ADDED' ? '#059669' : 'var(--ez-color-surface)',
                      color: diffFilter === 'ADDED' ? '#FFFFFF' : 'var(--ez-hue-green-text)',
                      border: diffFilter === 'ADDED' ? 'none' : '1px solid var(--ez-hue-green-border-deep)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    + Ditambahkan ({comparisonResult?.addedCount || 0})
                  </button>
                  <button
                    onClick={() => setDiffFilter('REMOVED')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: diffFilter === 'REMOVED' ? '#DC2626' : 'var(--ez-color-surface)',
                      color: diffFilter === 'REMOVED' ? '#FFFFFF' : 'var(--ez-hue-rose-text)',
                      border: diffFilter === 'REMOVED' ? 'none' : '1px solid var(--ez-hue-rose-border)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    - Dihapus ({comparisonResult?.removedCount || 0})
                  </button>
                  <button
                    onClick={() => setDiffFilter('CHANGED')}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: diffFilter === 'CHANGED' ? '#D97706' : 'var(--ez-color-surface)',
                      color: diffFilter === 'CHANGED' ? '#FFFFFF' : 'var(--ez-hue-amber-text-deep)',
                      border: diffFilter === 'CHANGED' ? 'none' : '1px solid var(--ez-hue-amber-border)',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Modifikasi Harga/Vol ({(comparisonResult?.priceChangedCount || 0) + (comparisonResult?.qtyChangedCount || 0)})
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--ez-color-surface)', padding: '3px 8px', borderRadius: '6px', border: '1px solid var(--ez-hue-slate-border)' }}>
                  <Search size={13} color="#94A3B8" />
                  <input
                    type="text"
                    value={diffSearchQuery}
                    onChange={(e) => setDiffSearchQuery(e.target.value)}
                    placeholder="Cari item diff..."
                    style={{ border: 'none', outline: 'none', fontSize: '11.5px', width: '130px' }}
                  />
                </div>
              </div>

              {/* Granular Diff Table */}
              <div
                style={{
                  border: '1px solid var(--ez-color-border-line)',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  background: 'var(--ez-color-surface)',
                  maxHeight: '260px',
                  overflowY: 'auto',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
                  <thead style={{ background: 'var(--ez-color-surface-tertiary)', color: 'var(--ez-color-text-slate)', position: 'sticky', top: 0, zIndex: 5 }}>
                    <tr>
                      <th style={{ padding: '8px 10px' }}>Status</th>
                      <th style={{ padding: '8px 10px' }}>Kode</th>
                      <th style={{ padding: '8px 10px' }}>Uraian Pekerjaan</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right' }}>Nilai Base</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right' }}>Nilai Target</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right' }}>Selisih (Rp)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDiffItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '24px', textAlign: 'center', color: '#94A3B8' }}>
                          Tidak ada perbedaan pada filter yang dipilih.
                        </td>
                      </tr>
                    ) : (
                      filteredDiffItems.map((dItem, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                          <td style={{ padding: '6px 10px' }}>
                            <span
                              style={{
                                fontSize: '9.5px',
                                fontWeight: 800,
                                padding: '2px 6px',
                                borderRadius: '4px',
                                background:
                                  dItem.status === 'ADDED'
                                    ? 'var(--ez-hue-emerald-bg)'
                                    : dItem.status === 'REMOVED'
                                    ? 'var(--ez-hue-rose-bg)'
                                    : dItem.status === 'UNCHANGED'
                                    ? 'var(--ez-color-surface-tertiary)'
                                    : 'var(--ez-hue-amber-bg)',
                                color:
                                  dItem.status === 'ADDED'
                                    ? 'var(--ez-hue-green-text)'
                                    : dItem.status === 'REMOVED'
                                    ? 'var(--ez-hue-rose-text)'
                                    : dItem.status === 'UNCHANGED'
                                    ? 'var(--ez-color-text-muted)'
                                    : 'var(--ez-hue-amber-text-deep)',
                              }}
                            >
                              {dItem.status}
                            </span>
                          </td>
                          <td style={{ padding: '6px 10px', fontFamily: 'monospace', color: 'var(--ez-color-primary)', fontWeight: 650 }}>
                            {dItem.code}
                          </td>
                          <td style={{ padding: '6px 10px', fontWeight: 600, color: 'var(--ez-color-text-primary)', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {dItem.description}
                          </td>
                          <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>
                            {dItem.baseAmount !== undefined ? formatCurrencyIDR(dItem.baseAmount) : '-'}
                          </td>
                          <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                            {dItem.targetAmount !== undefined ? formatCurrencyIDR(dItem.targetAmount) : '-'}
                          </td>
                          <td
                            style={{
                              padding: '6px 10px',
                              textAlign: 'right',
                              fontWeight: 750,
                              color: dItem.deltaAmount >= 0 ? 'var(--ez-hue-rose-text)' : 'var(--ez-hue-green-text)',
                            }}
                          >
                            {dItem.deltaAmount >= 0 ? '+' : ''}
                            {formatCurrencyIDR(dItem.deltaAmount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ===================================================================
              TAB 3: VALUE ENGINEERING SCENARIOS
             =================================================================== */}
          {activeTab === 'SCENARIOS' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* SCENARIO SELECTOR CARDS */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: '10px',
                }}
              >
                {scenarios.map((scen) => {
                  const isSelected = scen.code === selectedScenarioCode;

                  return (
                    <div
                      key={scen.code}
                      onClick={() => setSelectedScenarioCode(scen.code)}
                      style={{
                        padding: '12px',
                        borderRadius: '10px',
                        background: isSelected ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
                        border: isSelected ? '2px solid #2563EB' : '1px solid var(--ez-hue-slate-border)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        boxShadow: isSelected ? '0 4px 12px rgba(37, 99, 235, 0.15)' : 'none',
                        transition: 'all 0.15s',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            background: scen.isBaseline ? '#0F172A' : isSelected ? 'var(--ez-color-primary)' : 'var(--ez-color-border-line)',
                            color: isSelected || scen.isBaseline ? '#FFFFFF' : 'var(--ez-color-text-slate)',
                          }}
                        >
                          {scen.code}
                        </span>
                        {scen.isBaseline && <Lock size={11} color="#64748B" />}
                      </div>

                      <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', lineHeight: 1.3 }}>
                        {scen.name}
                      </div>

                      <div style={{ marginTop: 'auto', paddingTop: '4px' }}>
                        {/* W1R-14: total skenario adalah GRAND TOTAL (sesudah
                            overhead/profit/PPN) — berbeda basis dari total
                            versi (biaya langsung) di tab Versi; labelnya
                            dinyatakan agar keduanya tidak tertukar. */}
                        <div style={{ fontSize: '9.5px', color: 'var(--ez-color-text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>Grand Total</div>
                        <div style={{ fontSize: '13px', fontWeight: 850, color: 'var(--ez-color-text-primary)' }}>
                          {formatCurrencyIDR(scen.totalRab)}
                        </div>
                        {!scen.isBaseline && (
                          <div
                            style={{
                              fontSize: '11px',
                              fontWeight: 750,
                              color: scen.differenceFromBaseline <= 0 ? 'var(--ez-hue-green-text)' : 'var(--ez-hue-rose-text)',
                            }}
                          >
                            {scen.percentageFromBaseline <= 0 ? '' : '+'}
                            {scen.percentageFromBaseline.toFixed(1)}% vs Baseline
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ACTIVE SCENARIO DETAIL & VALUE ENGINEERING BREAKDOWN */}
              <div
                style={{
                  background: 'var(--ez-color-surface-secondary)',
                  borderRadius: 'var(--ez-radius-control)',
                  border: '1px solid var(--ez-color-border-line)',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
                      {activeScenario.name}
                    </span>
                    <div style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', marginTop: '2px' }}>
                      {activeScenario.description}
                    </div>
                  </div>

                  {!activeScenario.isBaseline && (
                    <button
                      onClick={() => {
                        if (window.confirm(`Terapkan skenario "${activeScenario.name}" ke spreadsheet utama? Baseline awal tetap aman tersimpan.`)) {
                          onApplyScenarioToSpreadsheet(activeScenario);
                          onClose();
                        }
                      }}
                      style={{
                        padding: '8px 16px',
                        borderRadius: '8px',
                        background: '#10B981',
                        color: '#FFFFFF',
                        border: 'none',
                        fontSize: '12.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)',
                      }}
                    >
                      <Check size={14} />
                      Terapkan Skenario Ini ke RAB
                    </button>
                  )}
                </div>

                {/* CATEGORY VALUE ENGINEERING VARIANCE TABLE */}
                <div
                  style={{
                    border: '1px solid var(--ez-color-border-line)',
                    borderRadius: '8px',
                    overflow: 'hidden',
                    background: 'var(--ez-color-surface)',
                    maxHeight: '180px',
                    overflowY: 'auto',
                  }}
                >
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
                    <thead style={{ background: 'var(--ez-color-surface-tertiary)', color: 'var(--ez-color-text-slate)', position: 'sticky', top: 0 }}>
                      <tr>
                        <th style={{ padding: '8px 10px' }}>Kelompok Pekerjaan (WBS)</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Baseline (Rp)</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Skenario (Rp)</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Penghematan / Selisih</th>
                      </tr>
                    </thead>
                    <tbody>
                      {categoryVariances.map((cVar, idx) => (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)' }}>
                          <td style={{ padding: '6px 10px', fontWeight: 650, color: 'var(--ez-color-text-strong)' }}>
                            {cVar.category}
                          </td>
                          <td style={{ padding: '6px 10px', textAlign: 'right', color: 'var(--ez-color-text-muted)' }}>
                            {formatCurrencyIDR(cVar.baselineAmount)}
                          </td>
                          <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                            {formatCurrencyIDR(cVar.scenarioAmount)}
                          </td>
                          <td
                            style={{
                              padding: '6px 10px',
                              textAlign: 'right',
                              fontWeight: 750,
                              color: cVar.deltaAmount <= 0 ? 'var(--ez-hue-green-text)' : 'var(--ez-hue-rose-text)',
                            }}
                          >
                            {cVar.deltaAmount <= 0 ? '' : '+'}
                            {formatCurrencyIDR(cVar.deltaAmount)} ({cVar.deltaPercent <= 0 ? '' : '+'}
                            {cVar.deltaPercent.toFixed(1)}%)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ---------------------------------------------------------------------
            3. MODAL FOOTER
           --------------------------------------------------------------------- */}
        <div
          style={{
            padding: '12px 24px',
            background: 'var(--ez-color-surface-secondary)',
            borderTop: '1px solid var(--ez-color-border-line)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
          }}
        >
          <button
            onClick={onClose}
            style={{
              padding: '6px 16px',
              borderRadius: '6px',
              background: 'var(--ez-color-surface)',
              border: '1px solid var(--ez-hue-slate-border)',
              color: 'var(--ez-color-text-slate)',
              fontSize: '12px',
              fontWeight: 650,
              cursor: 'pointer',
            }}
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
