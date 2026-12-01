import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  FileSpreadsheet,
  Building,
  ArrowRight,
  Check,
  CheckCircle2,
  Package,
  Layers,
  Info,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Eye,
  Sliders,
  ShieldCheck,
  Plus,
  RefreshCw,
  FolderPlus,
  Wrench,
  Sparkles,
  HelpCircle,
  ExternalLink
} from 'lucide-react';
import {
  RabTemplate,
  DetailLevel,
  TemplateParameter,
  ConstructionComponentTemplate,
  MaterialItem
} from '../../types/rabTemplate';
import { Project, RabItem } from '../../types';
import { RabTemplateService } from '../../services/rabTemplateService';
import type { GlobalEstimationSettings } from './GlobalEstimationSettingsModal';
import { buildTemplateApplicationQuote } from '../../services/templateApplyQuote';
import {
  prefillTemplateParamsFromPending,
  resolveInitialNewProjectName,
  resolveTemplateTargetMode,
} from '../../services/pendingNewProject';
import { resolveProjectCostConfig } from '../../engine/projectCostConfig';
import { MaterialLibraryService } from '../../services/materialLibraryService';
import { formatRupiah, formatNumberId } from '../../engine/formulaEngine';

/**
 * Meta penerapan template yang diteruskan ke WorkspaceView (M-06,
 * m-20). Selalu diteruskan sebagai objek: cabang NEW membawa
 * nama/luas/lantai + identitas form + pilihan material; cabang
 * CURRENT/EXISTING membawa pilihan material saja.
 */
export interface TemplateApplyNewProjectMeta {
  name?: string;
  buildingArea?: number;
  floorCount?: number;
  identity?: Partial<Project>;
  materialOverrides?: Record<string, string>;
}

export interface UniversalTemplateConfiguratorProps {
  template: RabTemplate;
  currentProject: Project | null;
  projects?: Project[];
  isOpen: boolean;
  onClose: () => void;
  onConfirmApply: (
    template: RabTemplate,
    params: Record<string, any>,
    targetProjectId?: string,
    newProjectMeta?: TemplateApplyNewProjectMeta,
    detailLevel?: DetailLevel,
    selectedOptionalItemIds?: string[],
    /**
     * D-29: penyesuaian estimasi global yang dipakai kuotasi — DITERUSKAN
     * ke penerapan agar proyek yang dibuat memakai konfigurasi yang sama
     * (proyek baru) dan waste yang sama (semua target). Tanpa ini, kuotasi
     * dan proyek yang dibuat menyimpang Rp273.315.000 pada template contoh.
     */
    adjustments?: GlobalEstimationSettings
  ) => void;
  /** Pengaturan Estimasi Global dari katalog — diterapkan pada total konfigurator. */
  globalSettings?: GlobalEstimationSettings;
  /**
   * Identitas proyek-baru tertunda dari form Proyek Baru (M-06):
   * bila ada, target awal = NEW dengan nama/luas/lantai terisi dari
   * form, dan identitasnya diteruskan lewat meta saat diterapkan.
   * Tanpa konteks, default katalog mandiri berlaku.
   */
  pendingNewProjectIdentity?: Partial<Project> | null;
}

export const UniversalTemplateConfigurator: React.FC<UniversalTemplateConfiguratorProps> = ({
  template,
  currentProject,
  projects = [],
  isOpen,
  onClose,
  onConfirmApply,
  globalSettings,
  pendingNewProjectIdentity
}) => {
  // Parameter awal: default template, ditimpa isi-awal dari form
  // proyek baru untuk parameter yang punya padanan (luas/lantai).
  const buildInitialParams = (tpl: RabTemplate): Record<string, any> => {
    const initial: Record<string, any> = {};
    for (const p of tpl.parameters) {
      initial[p.key] = p.defaultValue !== undefined ? p.defaultValue : '';
    }
    return { ...initial, ...prefillTemplateParamsFromPending(tpl, pendingNewProjectIdentity) };
  };

  // Detail Level State (Standard, Professional, Comprehensive)
  const [detailLevel, setDetailLevel] = useState<DetailLevel>(
    template.defaultDetailLevel || 'PROFESSIONAL'
  );

  // Dynamic parameters state
  const [paramValues, setParamValues] = useState<Record<string, any>>(() => buildInitialParams(template));

  // Optional components selection state
  const [selectedOptionalIds, setSelectedOptionalIds] = useState<string[]>([]);

  // Project Target State: 'CURRENT' | 'EXISTING' | 'NEW'
  // Konteks proyek-baru -> NEW; tanpa konteks default katalog mandiri
  // (CURRENT bila ada proyek aktif, else EXISTING bila ada proyek).
  const [targetMode, setTargetMode] = useState<'CURRENT' | 'EXISTING' | 'NEW'>(
    resolveTemplateTargetMode(pendingNewProjectIdentity, currentProject, projects)
  );
  // m-20: target EXISTING tidak default ke proyek pertama daftar —
  // pengguna memilih proyek tujuan secara eksplisit.
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    currentProject ? currentProject.id : ''
  );
  const [newProjectName, setNewProjectName] = useState<string>(
    resolveInitialNewProjectName(pendingNewProjectIdentity, currentProject, template.name)
  );

  // Material Ecosystem Specification Overrides state: category -> materialId
  const [materialOverrides, setMaterialOverrides] = useState<Record<string, string>>({});
  const [activeMaterialPickerCategory, setActiveMaterialPickerCategory] = useState<string | null>(null);

  // Modals & Drawers inside Configurator
  const [showItemDetailModal, setShowItemDetailModal] = useState<boolean>(false);
  const [showTransparencyAccordion, setShowTransparencyAccordion] = useState<boolean>(false);

  const tplService = useMemo(() => RabTemplateService.getInstance(), []);
  const matService = useMemo(() => MaterialLibraryService.getInstance(), []);

  // Sync state when template changes (parameter diisi ulang dari
  // default template + isi-awal form proyek baru bila ada konteks)
  useEffect(() => {
    setDetailLevel(template.defaultDetailLevel || 'PROFESSIONAL');
    setParamValues(buildInitialParams(template));
    setSelectedOptionalIds([]);
    setMaterialOverrides({});
    // buildInitialParams membaca pendingNewProjectIdentity dari
    // closure render ini; konteks tidak berubah selama konfigurator terbuka.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template]);

  // Optional components available in this template
  const optionalComponents = useMemo(() => {
    return (template.components || []).filter((c) => c.isOptional);
  }, [template]);

  // Material categories detected in template components
  const templateMaterialCategories = useMemo(() => {
    const categories = new Set<string>();
    (template.components || []).forEach((c) => {
      if (c.materialCategory) categories.add(c.materialCategory);
    });
    return Array.from(categories);
  }, [template]);

  // Live calculation result based on parameters, detail level, and optionals.
  // Kegagalan generate ditangkap ke previewError (M-17) agar kotak
  // status jujur — bukan hijau "siap diterapkan" sementara tombol
  // Terapkan mati tanpa sebab.
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewMemo = useMemo(() => {
    try {
      const effectiveProjectId = targetMode === 'CURRENT' && currentProject
        ? currentProject.id
        : targetMode === 'EXISTING'
        ? selectedProjectId || undefined
        : undefined;

      return {
        result: tplService.generateRabFromTemplate(
          template,
          paramValues,
          effectiveProjectId,
          detailLevel,
          selectedOptionalIds
        ),
        error: null as string | null,
      };
    } catch (err) {
      console.warn('Configurator live preview error:', err);
      return { result: null, error: err instanceof Error ? err.message : String(err) };
    }
  }, [tplService, template, paramValues, targetMode, currentProject, selectedProjectId, detailLevel, selectedOptionalIds]);
  const previewResult = previewMemo.result;
  useEffect(() => {
    setPreviewError(previewMemo.error);
  }, [previewMemo.error]);

  // D-29: proyek tujuan kuotasi — proyek BARU memakai penyesuaian global
  // sebagai konfigurasinya; proyek yang sudah ada memakai konfigurasinya
  // sendiri (kuotasi TIDAK mengubah konfigurasi proyek yang sudah ada).
  const targetProjectForQuote = useMemo(() => {
    if (targetMode === 'CURRENT') return currentProject;
    if (targetMode === 'EXISTING') {
      return projects.find((p) => p.id === selectedProjectId) ?? null;
    }
    return null;
  }, [targetMode, currentProject, projects, selectedProjectId]);

  const targetQuoteConfig = useMemo(
    () => (targetProjectForQuote ? resolveProjectCostConfig(targetProjectForQuote) : null),
    [targetProjectForQuote]
  );

  // Penyesuaian Pengaturan Estimasi Global atas total konfigurator.
  // D-29: kuotasi dihitung lewat MESIN KANONIS dengan konfigurasi efektif
  // (templateApplyQuote — implementasi yang SAMA dengan penerapan di
  // WorkspaceView), BUKAN tangga paralel. Waste dibakar ke volume item
  // non-HSP; overhead/profit/PPN mengikuti konfigurasi efektif. Doktrin
  // anti-markup-ganda dipertahankan: item HSP dikecualikan dari waste
  // dan dari basis O&P (§17.1).
  const globalAdjustment = useMemo(() => {
    if (!previewResult || !globalSettings) return null;
    return buildTemplateApplicationQuote(previewResult.items, globalSettings, targetQuoteConfig);
  }, [previewResult, globalSettings, targetQuoteConfig]);

  // Dynamic Item Counts for each Detail Level (live evaluation)
  const detailLevelCounts = useMemo(() => {
    const counts: Record<DetailLevel, { count: number; total: number }> = {
      STANDARD: { count: 0, total: 0 },
      PROFESSIONAL: { count: 0, total: 0 },
      COMPREHENSIVE: { count: 0, total: 0 },
    };

    const levels: DetailLevel[] = ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'];
    levels.forEach((lvl) => {
      try {
        const res = tplService.generateRabFromTemplate(template, paramValues, undefined, lvl, selectedOptionalIds);
        // D-29: total per level adalah kuotasi yang disesuaikan (sama
        // seperti kuotasi utama) — bukan total dasar yang menguap saat
        // diterapkan.
        const quote = globalSettings
          ? buildTemplateApplicationQuote(res.items, globalSettings, targetQuoteConfig)
          : null;
        counts[lvl] = { count: res.items.length, total: quote ? quote.adjustedTotal : res.totalEstimate };
      } catch {
        counts[lvl] = { count: 0, total: 0 };
      }
    });

    return counts;
  }, [tplService, template, paramValues, selectedOptionalIds, globalSettings, targetQuoteConfig]);

  // Parameter Grouping (dynamically groups by p.group or assigns fallback)
  const groupedParameters = useMemo(() => {
    const groups: Record<string, { label: string; order: number; params: TemplateParameter[] }> = {
      dimensions: { label: 'Dimensi & Geometri Utama', order: 1, params: [] },
      specifications: { label: 'Struktur & Spesifikasi Teknis', order: 2, params: [] },
      scope: { label: 'Ruang Lingkup & Kapasitas', order: 3, params: [] },
      finishing: { label: 'Arsitektur & Finishing', order: 4, params: [] },
      mep: { label: 'MEP & Utilitas', order: 5, params: [] },
      general: { label: 'Parameter Tambahan', order: 6, params: [] },
    };

    template.parameters.forEach((param) => {
      const grpKey = param.group && groups[param.group] ? param.group : 'general';
      groups[grpKey].params.push(param);
    });

    return Object.entries(groups)
      .filter(([_, grp]) => grp.params.length > 0)
      .sort((a, b) => a[1].order - b[1].order);
  }, [template]);

  // Parameter Validation Check (M-17: batas max + syarat target)
  const validationErrors = useMemo(() => {
    const errors: string[] = [];
    for (const p of template.parameters) {
      const val = paramValues[p.key];
      const isEmpty = val === undefined || val === null || val === '';
      if (p.required && isEmpty) {
        errors.push(`Parameter "${p.label}" wajib diisi.`);
      } else if (!isEmpty && p.type === 'NUMBER') {
        if (p.min !== undefined && Number(val) < p.min) {
          errors.push(`Parameter "${p.label}" minimal ${p.min} ${p.unit || ''}.`);
        }
        if (p.max !== undefined && Number(val) > p.max) {
          errors.push(`Parameter "${p.label}" maksimal ${p.max} ${p.unit || ''}.`);
        }
      }
    }
    if (targetMode === 'NEW' && !newProjectName.trim()) {
      errors.push('Nama proyek baru wajib diisi.');
    }
    if (targetMode === 'EXISTING' && !selectedProjectId) {
      errors.push('Pilih proyek tujuan dulu.');
    }
    return errors;
  }, [template, paramValues, targetMode, newProjectName, selectedProjectId]);

  const isValidToApply = validationErrors.length === 0 && previewResult && previewResult.items.length > 0;

  if (!isOpen) return null;

  // Handlers
  const handleParamChange = (key: string, val: any) => {
    setParamValues((prev) => ({ ...prev, [key]: val }));
  };

  const toggleOptionalItem = (id: string) => {
    setSelectedOptionalIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectMaterial = (category: string, materialId: string) => {
    setMaterialOverrides((prev) => ({ ...prev, [category]: materialId }));
    setActiveMaterialPickerCategory(null);
  };

  const handleConfirm = () => {
    if (!isValidToApply) return;

    if (targetMode === 'CURRENT' && currentProject) {
      onConfirmApply(
        template,
        paramValues,
        currentProject.id,
        { materialOverrides },
        detailLevel,
        selectedOptionalIds,
        globalSettings
      );
    } else if (targetMode === 'EXISTING' && selectedProjectId) {
      onConfirmApply(
        template,
        paramValues,
        selectedProjectId,
        { materialOverrides },
        detailLevel,
        selectedOptionalIds,
        globalSettings
      );
    } else {
      // M-14: luas bangunan hanya dari parameter luas (building_area /
      // paving_area yang > 0) — road_length adalah panjang (m), tidak
      // pernah menjadi luas (m²); tanpa parameter luas, buildingArea
      // kosong (tidak dikarang 100).
      const buildingAreaParam = Number(paramValues['building_area']);
      const pavingAreaParam = Number(paramValues['paving_area']);
      const areaFromParams =
        buildingAreaParam > 0 ? buildingAreaParam : pavingAreaParam > 0 ? pavingAreaParam : undefined;
      const numFloorsParam = Number(paramValues['num_floors']);
      const totalFloorsParam = Number(paramValues['total_floors']);
      const floorsFromParams = numFloorsParam > 0 ? numFloorsParam : totalFloorsParam > 0 ? totalFloorsParam : 1;
      const identity = pendingNewProjectIdentity ?? undefined;
      onConfirmApply(
        template,
        paramValues,
        undefined,
        {
          // Nama kosong sudah diblokir validasi (M-17) — tidak ada
          // fallback diam-diam ke nama template.
          name: newProjectName.trim(),
          buildingArea:
            identity?.buildingArea && identity.buildingArea > 0 ? identity.buildingArea : areaFromParams,
          floorCount: identity?.floorCount ?? floorsFromParams,
          identity,
          materialOverrides,
        },
        detailLevel,
        selectedOptionalIds,
        globalSettings
      );
    }
    onClose();
  };

  // Helper label for target project display
  const targetProjectLabel = targetMode === 'CURRENT' && currentProject
    ? currentProject.name
    : targetMode === 'EXISTING'
    ? projects.find((p) => p.id === selectedProjectId)?.name || 'Belum dipilih'
    : newProjectName.trim() || 'Proyek Baru';

  return (
    <div
      className="ezrab-tpl-modal-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10020,
        padding: '16px',
      }}
    >
      <div
        className="ezrab-tpl-modal"
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: '16px',
          width: '100%',
          maxWidth: '1240px',
          height: '92vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          border: '1px solid var(--ez-color-border-line)',
          overflow: 'hidden',
        }}
      >
        {/* =====================================================================
            1. WORKSTATION CONFIGURATOR HEADER (Compact 60-70px)
           ===================================================================== */}
        <div
          style={{
            padding: '14px 22px',
            borderBottom: '1px solid var(--ez-color-border-line)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--ez-color-surface-secondary)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '8px',
                background: '#0F172A',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#38BDF8',
                border: '1px solid #1E293B',
                flexShrink: 0,
              }}
            >
              <FileSpreadsheet size={20} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                  {template.name}
                </h2>
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 700,
                    background: 'var(--ez-hue-blue-bg)',
                    color: 'var(--ez-color-primary-hover)',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--ez-hue-blue-bg-deep)',
                    textTransform: 'uppercase',
                  }}
                >
                  {template.category.replace(/_/g, ' ')}
                </span>
                {template.subcategory && (
                  <span
                    style={{
                      fontSize: '10.5px',
                      color: 'var(--ez-color-text-slate)',
                      background: 'var(--ez-color-surface-tertiary)',
                      padding: '2px 8px',
                      borderRadius: '4px',
                    }}
                  >
                    {template.subcategory}
                  </span>
                )}
                <span style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', fontFamily: 'monospace' }}>
                  v{template.metadata.version}
                </span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '2px 0 0', lineHeight: 1.3 }}>
                {template.description}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            style={{
              padding: '8px',
              borderRadius: '8px',
              border: '1px solid var(--ez-color-border-line)',
              background: 'var(--ez-color-surface)',
              color: 'var(--ez-color-text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.12s ease',
            }}
            title="Tutup Configurator"
          >
            <X size={18} />
          </button>
        </div>

        {/* =====================================================================
            2. WORKSTATION 70 / 30 SPLIT BODY
           ===================================================================== */}
        <div className="ezrab-tpl-split" style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {/* ===================================================================
              LEFT SECTION: CONFIGURATION FORM (~68% width)
             =================================================================== */}
          <div
            className="ezrab-tpl-left"
            style={{
              flex: '1 1 68%',
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
              borderRight: '1px solid var(--ez-color-border-line)',
            }}
          >
            {/* SECTION 01: PROJECT TARGET SELECTOR */}
            <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Building size={15} color="var(--ez-hue-blue-text)" />
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    01. Target Proyek Konstruksi
                  </span>
                </div>
                <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                  Tentukan proyek penerima item RAB
                </span>
              </div>

              {/* Mode Tabs */}
              <div className="ezrab-tpl-target-tabs" style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                {currentProject && (
                  <button
                    onClick={() => setTargetMode('CURRENT')}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontSize: '11.5px',
                      fontWeight: targetMode === 'CURRENT' ? 700 : 500,
                      background: targetMode === 'CURRENT' ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface-secondary)',
                      color: targetMode === 'CURRENT' ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-slate)',
                      border: targetMode === 'CURRENT' ? '1.5px solid #2563EB' : '1px solid var(--ez-hue-slate-border)',
                      cursor: 'pointer',
                    }}
                  >
                    Proyek Aktif ({currentProject.name})
                  </button>
                )}

                {projects.length > 0 && (
                  <button
                    onClick={() => setTargetMode('EXISTING')}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontSize: '11.5px',
                      fontWeight: targetMode === 'EXISTING' ? 700 : 500,
                      background: targetMode === 'EXISTING' ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface-secondary)',
                      color: targetMode === 'EXISTING' ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-slate)',
                      border: targetMode === 'EXISTING' ? '1.5px solid #2563EB' : '1px solid var(--ez-hue-slate-border)',
                      cursor: 'pointer',
                    }}
                  >
                    Pilih Proyek Lain
                  </button>
                )}

                <button
                  onClick={() => setTargetMode('NEW')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    fontSize: '11.5px',
                    fontWeight: targetMode === 'NEW' ? 700 : 500,
                    background: targetMode === 'NEW' ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface-secondary)',
                    color: targetMode === 'NEW' ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-slate)',
                    border: targetMode === 'NEW' ? '1.5px solid #2563EB' : '1px solid var(--ez-hue-slate-border)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Plus size={13} />
                  <span>Buat Proyek Baru</span>
                </button>
              </div>

              {pendingNewProjectIdentity && (
                <div style={{ background: 'var(--ez-hue-amber-bg)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: '6px', padding: '8px 10px', marginBottom: '12px', fontSize: '11.5px', color: 'var(--ez-color-text-body)', lineHeight: 1.45 }}>
                  Membuat proyek baru dari form: <strong>{pendingNewProjectIdentity.name}</strong> — identitas form (lokasi, klien, budget) akan dipakai untuk proyek baru ini.
                </div>
              )}

              {/* Mode Specific Input */}
              {targetMode === 'CURRENT' && currentProject && (
                <div style={{ background: 'var(--ez-color-surface-secondary)', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--ez-color-border-line)', fontSize: '12px', color: 'var(--ez-color-text-body)' }}>
                  Item RAB akan langsung di-generate dan ditambahkan ke lembar kerja <strong>{currentProject.name}</strong>.
                </div>
              )}

              {targetMode === 'EXISTING' && (
                <div>
                  <label htmlFor="select-target-project" style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>
                    Pilih Proyek Terdaftar:
                  </label>
                  <select
                    id="select-target-project"
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    style={{
                      width: '100%',
                      height: '34px',
                      borderRadius: '6px',
                      border: '1px solid var(--ez-hue-slate-border)',
                      background: 'var(--ez-color-surface-secondary)',
                      fontSize: '12px',
                      color: 'var(--ez-color-text-primary)',
                      padding: '0 8px',
                      outline: 'none',
                    }}
                  >
                    <option value="" disabled>
                      Pilih proyek tujuan…
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.buildingType || 'Umum'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {targetMode === 'NEW' && (
                <div>
                  <label htmlFor="input-new-project-name" style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', display: 'block', marginBottom: '4px' }}>
                    Nama Proyek Baru:
                  </label>
                  <input
                    id="input-new-project-name"
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="Contoh: Pembangunan Ruko 2 Lantai Modern"
                    style={{
                      width: '100%',
                      height: '34px',
                      borderRadius: '6px',
                      border: '1px solid var(--ez-hue-slate-border)',
                      background: 'var(--ez-color-surface)',
                      fontSize: '12.5px',
                      color: 'var(--ez-color-text-primary)',
                      padding: '0 10px',
                      outline: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                  {pendingNewProjectIdentity && (
                    <p style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', margin: '6px 0 0', lineHeight: 1.4 }}>
                      Nama, luas, dan lantai terisi dari form — ubah di sini bila perlu; proyek dibuat saat template diterapkan.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* SECTION 02: UNIVERSAL 3-TIER DETAIL LEVEL */}
            <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Layers size={15} color="var(--ez-hue-blue-text)" />
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    02. Tingkat Kedalaman Estimasi (Detail Level)
                  </span>
                </div>
                <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                  Menentukan kelengkapan item WBS
                </span>
              </div>

              <div className="ezrab-tpl-level-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                {([
                  {
                    id: 'STANDARD' as DetailLevel,
                    title: 'Standard',
                    scope: 'Pekerjaan utama struktural & arsitektur inti',
                  },
                  {
                    id: 'PROFESSIONAL' as DetailLevel,
                    title: 'Professional',
                    scope: 'Pekerjaan utama + pendukung + MEP lengkap',
                  },
                  {
                    id: 'COMPREHENSIVE' as DetailLevel,
                    title: 'Premium',
                    scope: 'Item detail penuh + accessories + finishing',
                  },
                ]).map((lvl) => {
                  const isSelected = detailLevel === lvl.id;
                  const info = detailLevelCounts[lvl.id] || { count: 0, total: 0 };
                  return (
                    <div
                      key={lvl.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDetailLevel(lvl.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setDetailLevel(lvl.id); }}
                      style={{
                        padding: '12px 14px',
                        borderRadius: '8px',
                        border: isSelected ? '2px solid #2563EB' : '1px solid var(--ez-color-border-line)',
                        background: isSelected ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '6px',
                        transition: 'all 0.12s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '13px', fontWeight: 800, color: isSelected ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-primary)' }}>
                          {lvl.title}
                        </span>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            background: isSelected ? 'var(--ez-color-primary)' : 'var(--ez-color-surface-tertiary)',
                            color: isSelected ? '#ffffff' : 'var(--ez-color-text-slate)',
                          }}
                        >
                          {info.count} Item
                        </span>
                      </div>
                      <p style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', margin: 0, lineHeight: 1.3 }}>
                        {lvl.scope}
                      </p>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, fontFamily: 'monospace', color: isSelected ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-body)', marginTop: '4px' }}>
                        {formatRupiah(info.total)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* SECTION 03: DYNAMIC PARAMETERS (Grouped by Context) */}
            <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', borderBottom: '1px solid var(--ez-color-surface-tertiary)', paddingBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Sliders size={15} color="var(--ez-hue-blue-text)" />
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    03. Parameter Konstruksi ({template.parameters.length} Parameter)
                  </span>
                </div>
                <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                  Nilai otomatis menghitung volume QTO
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {groupedParameters.map(([grpKey, group]) => (
                  <div key={grpKey}>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ez-color-text-slate)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ width: '4px', height: '12px', background: 'var(--ez-color-primary)', borderRadius: '2px', display: 'inline-block' }}></span>
                      <span>{group.label}</span>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                      {group.params.map((param) => {
                        const val = paramValues[param.key] ?? '';
                        return (
                          <div
                            key={param.key}
                            style={{
                              background: 'var(--ez-color-surface-secondary)',
                              borderRadius: '8px',
                              border: '1px solid var(--ez-color-border-line)',
                              padding: '10px 12px',
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              gap: '6px',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <label
                                htmlFor={`param-${param.key}`}
                                style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ez-color-text-strong)', display: 'flex', alignItems: 'center', gap: '4px' }}
                              >
                                <span>{param.label}</span>
                                {param.required && <span style={{ color: '#EF4444' }}>*</span>}
                              </label>
                              {param.unit && (
                                <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)', background: '#EDF2F7', padding: '1px 5px', borderRadius: '4px' }}>
                                  {param.unit}
                                </span>
                              )}
                            </div>

                            {/* Dynamic Input Types */}
                            {param.type === 'SELECT' && param.options ? (
                              <select
                                id={`param-${param.key}`}
                                value={val}
                                onChange={(e) => handleParamChange(param.key, e.target.value)}
                                style={{
                                  width: '100%',
                                  height: '32px',
                                  borderRadius: '5px',
                                  border: '1px solid var(--ez-hue-slate-border)',
                                  background: 'var(--ez-color-surface)',
                                  fontSize: '12px',
                                  color: 'var(--ez-color-text-primary)',
                                  padding: '0 8px',
                                  outline: 'none',
                                }}
                              >
                                {param.options.map((opt) => (
                                  <option key={String(opt.value)} value={String(opt.value)}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : param.type === 'BOOLEAN' ? (
                              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', height: '32px' }}>
                                <input
                                  id={`param-${param.key}`}
                                  type="checkbox"
                                  checked={val === true || val === 'true'}
                                  onChange={(e) => handleParamChange(param.key, e.target.checked)}
                                  style={{ width: '16px', height: '16px', accentColor: 'var(--ez-color-primary)', cursor: 'pointer' }}
                                />
                                <span style={{ fontSize: '12px', color: 'var(--ez-color-text-body)' }}>
                                  {val ? 'Aktif' : 'Non-Aktif'}
                                </span>
                              </label>
                            ) : (
                              <div style={{ position: 'relative' }}>
                                <input
                                  id={`param-${param.key}`}
                                  type={param.type === 'NUMBER' ? 'number' : 'text'}
                                  inputMode={param.type === 'NUMBER' ? 'decimal' : 'text'}
                                  step={param.step || (param.type === 'NUMBER' ? 'any' : undefined)}
                                  min={param.min}
                                  max={param.max}
                                  value={val}
                                  onChange={(e) => handleParamChange(param.key, param.type === 'NUMBER' ? e.target.value : e.target.value)}
                                  style={{
                                    width: '100%',
                                    height: '32px',
                                    borderRadius: '5px',
                                    border: '1px solid var(--ez-hue-slate-border)',
                                    background: 'var(--ez-color-surface)',
                                    fontSize: '12.5px',
                                    fontFamily: param.type === 'NUMBER' ? 'monospace' : 'inherit',
                                    fontWeight: param.type === 'NUMBER' ? 700 : 500,
                                    color: 'var(--ez-color-text-primary)',
                                    padding: '0 8px',
                                    outline: 'none',
                                    boxSizing: 'border-box',
                                  }}
                                />
                              </div>
                            )}

                            {param.description && (
                              <span style={{ fontSize: '10px', color: '#94A3B8', lineHeight: 1.2 }}>
                                {param.description}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* SECTION 04: WORK PACKAGES INCLUDED */}
            <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Package size={15} color="var(--ez-hue-blue-text)" />
                  <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    04. Paket Pekerjaan (Work Packages)
                  </span>
                </div>
                <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                  {previewResult ? Object.keys(previewResult.categorySummaries).length : 0} Kategori Aktif
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {previewResult &&
                  Object.entries(previewResult.categorySummaries).map(([catName, amount]) => (
                    <div
                      key={catName}
                      style={{
                        background: 'var(--ez-color-surface-secondary)',
                        border: '1px solid var(--ez-color-border-line)',
                        borderRadius: '6px',
                        padding: '6px 10px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '11px',
                      }}
                    >
                      <CheckCircle2 size={13} color="var(--ez-hue-green-text-bright)" />
                      <span style={{ fontWeight: 600, color: 'var(--ez-color-text-strong)' }}>{catName}</span>
                      <span style={{ fontFamily: 'monospace', color: 'var(--ez-color-primary)', fontWeight: 700 }}>
                        {formatRupiah(amount)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            {/* SECTION 05: OPTIONAL WORKS (Pekerjaan Tambahan) */}
            {optionalComponents.length > 0 && (
              <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Plus size={15} color="var(--ez-hue-blue-text)" />
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      05. Pekerjaan Tambahan Opsional ({optionalComponents.length} Pilihan)
                    </span>
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                    Centang untuk menyertakan ke dalam estimasi RAB
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '8px' }}>
                  {optionalComponents.map((comp) => {
                    const isChecked = selectedOptionalIds.includes(comp.id);
                    return (
                      <label
                        key={comp.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '8px',
                          padding: '8px 10px',
                          borderRadius: '6px',
                          background: isChecked ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface-secondary)',
                          border: isChecked ? '1.5px solid #2563EB' : '1px solid var(--ez-color-border-line)',
                          cursor: 'pointer',
                          transition: 'all 0.1s ease',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleOptionalItem(comp.id)}
                          style={{ width: '16px', height: '16px', marginTop: '2px', accentColor: 'var(--ez-color-primary)', cursor: 'pointer' }}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: isChecked ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-primary)' }}>
                            {comp.name}
                          </div>
                          <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '1px' }}>
                            <span>{comp.category}</span>
                            {comp.unitPrice && (
                              <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--ez-hue-green-text)' }}>
                                {formatRupiah(comp.unitPrice)}/{comp.unit}
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SECTION 06: MATERIAL & SPECIFICATION LINKAGE */}
            {templateMaterialCategories.length > 0 && (
              <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', padding: '14px 16px', background: 'var(--ez-color-surface)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Wrench size={15} color="var(--ez-hue-blue-text)" />
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                      06. Spesifikasi Material (Material Library Ecosystem)
                    </span>
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 700 }}>
                    Preferensi Spesifikasi
                  </span>
                </div>

                <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: '0 0 10px', lineHeight: 1.3 }}>
                  Pilih merek/spesifikasi sebagai preferensi standar proyek. Catatan jujur: pilihan merek saat ini <strong>tidak mengubah harga satuan maupun volume item</strong> — harga mengikuti sumber template/AHSP. Pilihan disimpan ke proyek sebagai catatan spesifikasi.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {templateMaterialCategories.map((catKey) => {
                    const availableMaterials = matService.getMaterialsByCategory(catKey);
                    // B-08: tanpa pilihan eksplisit pengguna, jangan
                    // tampilkan material pertama seolah sudah dipilih —
                    // yang tersimpan hanya pilihan nyata (m-20).
                    const selectedMatId = materialOverrides[catKey];
                    const selectedMat = selectedMatId ? matService.getMaterialById(selectedMatId) : undefined;

                    return (
                      <div
                        key={catKey}
                        style={{
                          background: 'var(--ez-color-surface-secondary)',
                          border: '1px solid var(--ez-hue-slate-border)',
                          borderRadius: '6px',
                          padding: '6px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: '11px',
                        }}
                      >
                        <span style={{ fontWeight: 800, color: 'var(--ez-color-text-strong)', background: 'var(--ez-color-border-line)', padding: '1px 5px', borderRadius: '3px' }}>
                          {catKey}
                        </span>
                        <span style={{ color: 'var(--ez-color-text-primary)', fontWeight: 600 }}>
                          {selectedMat?.name || 'Spesifikasi Standar Template'}
                        </span>
                        <button
                          onClick={() => setActiveMaterialPickerCategory(activeMaterialPickerCategory === catKey ? null : catKey)}
                          style={{
                            background: 'var(--ez-hue-blue-bg)',
                            border: '1px solid var(--ez-hue-blue-border)',
                            color: 'var(--ez-color-primary-hover)',
                            borderRadius: '4px',
                            padding: '2px 6px',
                            fontSize: '10.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Pilih Merek
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Sub-picker for active material category */}
                {activeMaterialPickerCategory && (
                  <div style={{ marginTop: '10px', padding: '10px', background: 'var(--ez-hue-blue-bg)', borderRadius: '8px', border: '1px solid var(--ez-hue-blue-border)' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ez-hue-blue-text-deep)', marginBottom: '6px' }}>
                      Pilih Spesifikasi untuk Kategori {activeMaterialPickerCategory}:
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '6px' }}>
                      {matService.getMaterialsByCategory(activeMaterialPickerCategory).map((m) => (
                        <button
                          key={m.id}
                          onClick={() => handleSelectMaterial(activeMaterialPickerCategory, m.id)}
                          style={{
                            textAlign: 'left',
                            padding: '6px 8px',
                            borderRadius: '5px',
                            background: 'var(--ez-color-surface)',
                            border: materialOverrides[activeMaterialPickerCategory] === m.id ? '2px solid #2563EB' : '1px solid var(--ez-hue-slate-border)',
                            cursor: 'pointer',
                            fontSize: '11px',
                          }}
                        >
                          <div style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{m.name}</div>
                          <div style={{ color: 'var(--ez-color-text-muted)', fontSize: '10px' }}>{m.brand} • {m.specification}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SECTION 07: TRANSPARENCY & ASSUMPTIONS ACCORDION */}
            <div style={{ border: '1px solid var(--ez-color-border-line)', borderRadius: '10px', overflow: 'hidden', background: 'var(--ez-color-surface)' }}>
              <button
                onClick={() => setShowTransparencyAccordion(!showTransparencyAccordion)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  background: 'var(--ez-color-surface-secondary)',
                  border: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--ez-color-text-body)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Info size={14} color="var(--ez-hue-blue-text)" />
                  <span>Transparansi Estimasi & Asumsi Formula</span>
                </div>
                {showTransparencyAccordion ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>

              {showTransparencyAccordion && (
                <div style={{ padding: '12px 14px', background: 'var(--ez-color-surface)', fontSize: '11.5px', color: 'var(--ez-color-text-slate)', lineHeight: 1.6, borderTop: '1px solid var(--ez-color-border-line)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div>
                    <strong>Dasar Hukum & Standardisasi:</strong>
                    <div>• AHSP PUPR S.E. No. 47/SE/M/2026 & Bina Marga 2026.</div>
                    <div>• Indeks Produktivitas Tenaga Kerja & Koefisien Material Standar SNI.</div>
                  </div>
                  <div>
                    <strong>Aturan Perhitungan:</strong>
                    <div>• Seluruh perhitungan volume mengikuti formula deterministik WBS level {detailLevel}.</div>
                    <div>• Pembulatan nilai kuantitas mengikuti SafeDecimalEngine (Half-Up 2 desimal).</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ===================================================================
              RIGHT SECTION: STICKY ESTIMATION SUMMARY (~32% width)
             =================================================================== */}
          <div
            className="ezrab-tpl-right"
            style={{
              flex: '1 1 32%',
              background: 'var(--ez-color-surface-secondary)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* PRIMARY TOTAL ESTIMATE CARD */}
              <div
                style={{
                  background: '#0F172A',
                  borderRadius: 'var(--ez-radius-control)',
                  padding: '16px',
                  color: '#FFFFFF',
                  border: '1px solid #1E293B',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    TOTAL ESTIMASI RAB
                  </span>
                  <span style={{ fontSize: '10px', background: '#059669', color: '#FFFFFF', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                    PUPR 2026
                  </span>
                </div>

                <div style={{ fontSize: '26px', fontWeight: 800, color: '#38BDF8', fontFamily: 'monospace', marginTop: '6px', letterSpacing: '-0.02em' }}>
                  {formatRupiah(previewResult?.totalEstimate || 0)}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #1E293B', fontSize: '11.5px', color: 'var(--ez-color-border)' }}>
                  <span>Total Komponen WBS:</span>
                  <strong style={{ color: '#FFFFFF' }}>{previewResult?.items.length || 0} Item</strong>
                </div>
              </div>

              {/* ESTIMATION METADATA OVERVIEW */}
              <div style={{ background: 'var(--ez-color-surface)', borderRadius: '10px', border: '1px solid var(--ez-color-border-line)', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11.5px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                  <span>Detail Level:</span>
                  <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{detailLevel}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                  <span>Target Proyek:</span>
                  <span style={{ fontWeight: 700, color: 'var(--ez-color-primary)', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {targetProjectLabel}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                  <span>Baseline AHSP:</span>
                  <span style={{ fontWeight: 600, color: 'var(--ez-hue-green-text)' }}>PUPR S.E. 2026</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                  <span>Pekerjaan Opsional:</span>
                  <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{selectedOptionalIds.length} dipilih</span>
                </div>
              </div>

              {/* Katalog 180 (Fase F.8): REVIEW SUMBER HARGA sebelum terapkan.
                  Angka dari priceSummary generate nyata — bukan label kosmetik. */}
              {previewResult?.priceSummary && (
                <div style={{ background: 'var(--ez-color-surface)', borderRadius: '10px', border: '1px solid var(--ez-color-border-line)', padding: '12px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11.5px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ez-color-text-body)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Review Sumber Harga
                  </span>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Harga Resmi AHSP 2026:</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-hue-green-text)' }}>{previewResult.priceSummary.officialCount} item</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Harga Referensi:</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{previewResult.priceSummary.referenceCount + previewResult.priceSummary.manualCount} item</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Belum Terpetakan ke AHSP:</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{previewResult.priceSummary.mappingFailedCount} item</span>
                  </div>
                  {previewResult.priceSummary.unpricedCount > 0 && (
                    <div style={{ background: 'var(--ez-hue-amber-bg-deep)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: '6px', padding: '6px 8px', color: 'var(--ez-hue-amber-text-dark)', fontWeight: 650 }}>
                      {previewResult.priceSummary.unpricedCount} item belum memiliki harga — total di atas bersifat PARSIAL. Item tanpa harga diterapkan dengan harga kosong (bukan Rp0) agar dapat dilengkapi manual.
                    </div>
                  )}
                  <div style={{ color: 'var(--ez-color-text-muted)', fontSize: '11px', lineHeight: 1.5 }}>
                    Harga resmi adalah DHSP yang sudah termasuk overhead &amp; profit (SE DJBK No. 47/SE/Dk/2026). Karena itu Pengaturan Estimasi Global di bawah diterapkan hanya pada subtotal non-resmi agar markup tidak ganda pada item resmi.
                  </div>
                </div>
              )}

              {/* Penyesuaian Pengaturan Estimasi Global — angka NYATA dari
                  pengaturan pengguna atas subtotal hasil generate. */}
              {globalAdjustment && globalSettings && (
                <div style={{ background: 'var(--ez-color-surface)', borderRadius: '10px', border: '1px solid var(--ez-color-border-line)', padding: '12px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11.5px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ez-color-text-body)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Penyesuaian Estimasi Global
                  </span>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Subtotal non-resmi (basis markup):</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.nonOfficialSubtotal)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Waste material ({globalSettings.wastePercent}%):</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.wasteAmount)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Overhead ({globalAdjustment.effectiveConfig.overheadPercent}%):</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.summary.overheadAmount)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>Profit ({globalAdjustment.effectiveConfig.profitPercent}%):</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.summary.profitAmount)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                    <span>PPN ({globalAdjustment.effectiveConfig.taxPercent}%):</span>
                    <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.summary.taxAmount)}</span>
                  </div>
                  {(globalAdjustment.summary.pphAmount ?? 0) > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ez-color-text-muted)' }}>
                      <span>PPh ({globalAdjustment.effectiveConfig.pphPercent}%):</span>
                      <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{formatRupiah(globalAdjustment.summary.pphAmount ?? 0)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--ez-color-border-line)', paddingTop: '6px', color: 'var(--ez-color-text-primary)' }}>
                    <span style={{ fontWeight: 800 }}>Total + Penyesuaian Global:</span>
                    <span style={{ fontWeight: 800 }}>{formatRupiah(globalAdjustment.adjustedTotal)}</span>
                  </div>
                  <div style={{ color: 'var(--ez-color-text-muted)', fontSize: '11px', lineHeight: 1.5 }}>
                    Subtotal resmi ({formatRupiah(globalAdjustment.officialSubtotal)}) dikecualikan dari waste &amp; markup. Waste sudah termasuk dalam volume item non-resmi
                    {targetProjectForQuote
                      ? '; overhead/profit/PPN mengikuti Pengaturan proyek tujuan.'
                      : '; proyek baru dibuat dengan overhead/profit/PPN ini — total di atas sama dengan grand total proyek yang dibuat.'}
                  </div>
                </div>
              )}

              {/* WORK CATEGORY SUMMARY BREAKDOWN */}
              {previewResult && (
                <div style={{ background: 'var(--ez-color-surface)', borderRadius: '10px', border: '1px solid var(--ez-color-border-line)', overflow: 'hidden' }}>
                  <div style={{ padding: '8px 12px', background: 'var(--ez-color-surface-tertiary)', fontSize: '11px', fontWeight: 800, color: 'var(--ez-color-text-body)', textTransform: 'uppercase' }}>
                    Ringkasan Biaya per Kategori
                  </div>
                  <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                    {Object.entries(previewResult.categorySummaries).map(([cat, amt]) => (
                      <div
                        key={cat}
                        style={{
                          padding: '6px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                          fontSize: '11px',
                        }}
                      >
                        <span style={{ color: 'var(--ez-color-text-slate)', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {cat}
                        </span>
                        <span style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--ez-color-text-primary)' }}>
                          {formatRupiah(amt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* VALIDATION & ERROR STATUS BOX (M-17: status jujur —
                  hijau hanya bila pratinjau benar-benar siap) */}
              {validationErrors.length > 0 ? (
                <div style={{ background: 'var(--ez-hue-rose-bg)', border: '1px solid var(--ez-hue-rose-border)', borderRadius: '8px', padding: '10px', fontSize: '11.5px', color: 'var(--ez-hue-red-text)' }}>
                  <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px' }}>
                    <AlertCircle size={14} /> Parameter Belum Lengkap:
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '16px' }}>
                    {validationErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              ) : previewError ? (
                <div style={{ background: 'var(--ez-hue-rose-bg)', border: '1px solid var(--ez-hue-rose-border)', borderRadius: '8px', padding: '10px', fontSize: '11.5px', color: 'var(--ez-hue-red-text)', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>Pratinjau gagal dibuat: {previewError}</span>
                </div>
              ) : previewResult?.generationStatus === 'PARTIAL_INVALID_VOLUME' ? (
                // B-07: formula rusak pada sebagian komponen — total
                // parsial; penerapan tetap boleh (item bervolume 0
                // berlabel INVALID), tetapi kotak hijau "siap" tidak
                // boleh tampil seolah lengkap.
                <div style={{ background: 'var(--ez-hue-amber-bg-deep)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: '8px', padding: '10px', fontSize: '11.5px', color: 'var(--ez-hue-amber-text-dark)', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>{previewResult.invalidVolumeItemCount ?? 0} item bervolume tidak valid (formula komponen rusak) dan tidak ikut terhitung — total pratinjau bersifat parsial. Periksa formula komponen tersebut sebelum menerapkan.</span>
                </div>
              ) : !previewResult || previewResult.items.length === 0 ? (
                <div style={{ background: 'var(--ez-hue-amber-bg-deep)', border: '1px solid var(--ez-hue-amber-border)', borderRadius: '8px', padding: '10px', fontSize: '11.5px', color: 'var(--ez-hue-amber-text-dark)', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: '1px' }} />
                  <span>Template menghasilkan 0 item dengan parameter ini — sesuaikan parameter agar tombol Terapkan aktif.</span>
                </div>
              ) : (
                <div style={{ background: 'var(--ez-hue-green-bg)', border: '1px solid var(--ez-hue-green-border)', borderRadius: '8px', padding: '8px 10px', fontSize: '11px', color: 'var(--ez-hue-green-text-deep)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <CheckCircle2 size={14} color="var(--ez-hue-green-text-bright)" />
                  <span>Seluruh parameter valid & siap diterapkan ke proyek.</span>
                </div>
              )}
            </div>

            {/* ACTION BUTTONS (STICKY BOTTOM) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '16px' }}>
              <button
                onClick={() => setShowItemDetailModal(true)}
                style={{
                  height: '34px',
                  borderRadius: '6px',
                  background: 'var(--ez-color-surface)',
                  border: '1px solid var(--ez-hue-slate-border)',
                  color: 'var(--ez-color-text-body)',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <Eye size={14} />
                <span>Lihat Rincian Item RAB ({previewResult?.items.length || 0})</span>
              </button>

              <button
                onClick={handleConfirm}
                disabled={!isValidToApply}
                style={{
                  height: '42px',
                  borderRadius: '8px',
                  background: isValidToApply ? 'var(--ez-color-primary)' : '#94A3B8',
                  color: '#FFFFFF',
                  fontSize: '13px',
                  fontWeight: 800,
                  border: 'none',
                  cursor: isValidToApply ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: isValidToApply ? '0 4px 12px rgba(37,99,235,0.25)' : 'none',
                  transition: 'all 0.12s ease',
                }}
              >
                <span>Terapkan ke Proyek</span>
                <ArrowRight size={15} />
              </button>

              <button
                onClick={onClose}
                style={{
                  height: '32px',
                  borderRadius: '6px',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--ez-color-text-muted)',
                  fontSize: '11.5px',
                  cursor: 'pointer',
                }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* =======================================================================
          3. FULL ITEM DETAIL MODAL (Itemized WBS Table)
         ======================================================================= */}
      {showItemDetailModal && previewResult && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '20px',
          }}
        >
          <div
            style={{
              background: 'var(--ez-color-surface)',
              borderRadius: '14px',
              width: '100%',
              maxWidth: '960px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)',
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--ez-color-border-line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--ez-color-surface-secondary)' }}>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                  Rincian Item Pekerjaan RAB — {template.name} ({detailLevel})
                </h3>
                <span style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                  Total: {previewResult.items.length} Item • {formatRupiah(previewResult.totalEstimate)}
                </span>
              </div>
              <button
                onClick={() => setShowItemDetailModal(false)}
                style={{ padding: '6px', border: 'none', background: 'var(--ez-color-border)', borderRadius: '6px', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
                <thead>
                  <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1.5px solid var(--ez-hue-slate-border)', color: 'var(--ez-color-text-body)', fontWeight: 700 }}>
                    <th style={{ padding: '8px 10px', width: '36px' }}>No</th>
                    <th style={{ padding: '8px 10px' }}>Uraian Pekerjaan & WBS</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Volume</th>
                    <th style={{ padding: '8px 10px', width: '50px' }}>Satuan</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Harga Satuan</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Jumlah Harga</th>
                    <th style={{ padding: '8px 10px' }}>Kode AHSP</th>
                  </tr>
                </thead>
                <tbody>
                  {previewResult.items.map((item, idx) => (
                    <tr
                      key={item.id}
                      style={{
                        borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                        background: idx % 2 === 0 ? '#ffffff' : 'var(--ez-color-surface-faint)',
                      }}
                    >
                      <td style={{ padding: '7px 10px', color: 'var(--ez-color-text-muted)' }}>{idx + 1}</td>
                      <td style={{ padding: '7px 10px' }}>
                        <div style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{item.description}</div>
                        <div style={{ fontSize: '10px', color: 'var(--ez-color-text-muted)' }}>{item.category}</div>
                      </td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: 'var(--ez-color-primary)' }}>
                        {formatNumberId(item.volume, 2)}
                      </td>
<td style={{ padding: '7px 10px', color: '#475569' }}>{item.unit}</td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                        {item.unitPrice != null ? formatRupiah(item.unitPrice) : 'Belum ada harga'}
                      </td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#0F172A' }}>
                        {item.amount != null ? formatRupiah(item.amount) : 'Belum ada harga'}
                      </td>
                      <td style={{ padding: '7px 10px', fontSize: '10.5px', color: 'var(--ez-color-text-muted)', fontFamily: 'monospace' }}>
                        {item.ahspCode || 'SNI-2026'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ padding: '12px 20px', borderTop: '1px solid var(--ez-color-border-line)', display: 'flex', justifyContent: 'flex-end', background: 'var(--ez-color-surface-secondary)' }}>
              <button
                onClick={() => setShowItemDetailModal(false)}
                style={{
                  height: '32px',
                  padding: '0 16px',
                  borderRadius: '6px',
                  background: '#0F172A',
                  color: '#FFFFFF',
                  fontSize: '12px',
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Tutup Rincian
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
