import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  FileEdit,
  Calculator,
  Layers,
  FileScan,
  X,
  ArrowRight,
  ChevronLeft,
} from 'lucide-react';
import { BuildingType, Project } from '../../types';
import { useI18n } from '../../i18n/I18nContext';
import {
  extractProjectCreationIntent,
  decideMagicAiProjectAction,
  decideVolumeCalcProjectAction,
  claimMagicAiSubmission,
  bindMagicAiSubmission,
} from '../../ai-tools/ezrab-ai/projectCreationIntent';
import {
  buildNewProjectMagicPrompt,
  buildNewProjectGreeting,
  buildNewProjectGreetingSuggestions,
  formatBudgetInputDigits,
  parseBudgetInputToNumber,
  type NewProjectFormInput,
} from '../../ai-tools/ezrab-ai/newProjectMagicPrompt';
import { structuredAiError } from '../../ai-tools/ezrab-ai/aiErrorCodes';
import { buildProjectFromFormRaw } from '../../services/pendingNewProject';

// m-21: nilai 'template' dihapus — tidak pernah menjadi langkah aktif
// (jalur Template keluar modal lewat handleTemplatePathway); grep
// membuktikan tidak ada pemakai nilai itu sebagai KickoffMethod.
export type KickoffMethod = 'select' | 'magic_ai' | 'manual' | 'volume_calculation';

/**
 * Opsi pembuka Magic AI dari form Step 1 — diteruskan apa adanya ke
 * handler `onOpenMagicAiWithPrompt` agar diteruskan ke konteks entry
 * (`greeting` / `greetingSuggestions` di `EzrabAiEntryContext`, yang
 * ditambahkan sisi chat). Modal TIDAK menyentuh aiNavigation.ts.
 */
export interface MagicAiOpenOptions {
  greeting?: string;
  greetingSuggestions?: string[];
}

interface CreateProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateProject: (projectData: Partial<Project>) => Project;
  onNavigateToTab: (tab: string, projectId?: string | null) => void;
  onOpenMagicAiWithPrompt?: (prompt: string, projectId: string, projectName: string, options?: MagicAiOpenOptions) => void;
  /**
   * Handoff jalur Template RAB (M-06): identitas form Step 1
   * diteruskan ke WorkspaceView sebagai konteks proyek-baru tertunda
   * agar proyek yang dibuat saat template diterapkan memakai
   * identitas form ini — bukan dibuang oleh reset form. Handler
   * bertanggung jawab bernavigasi ke katalog template-rab.
   */
  onOpenTemplateWithIdentity?: (identity: Partial<Project>) => void;
  /**
   * Proyek aktif saat ini (untuk keputusan pembuatan Magic AI §5.3):
   * bila ada, prompt Magic AI secara default dilanjutkan ke proyek
   * aktif — tidak diam-diam membuat proyek baru.
   */
  activeProject?: { id: string; name: string } | null;
  /**
   * Nama proyek yang sudah ada (m-03): hanya untuk peringatan nama
   * duplikat di bawah field nama — tidak pernah memblokir pembuatan.
   */
  existingProjectNames?: string[];
}

/** Error validasi Step 1 per field (M-08). */
type FormErrors = Partial<Record<'name' | 'area' | 'landArea' | 'floors' | 'budget', string>>;

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  isOpen,
  onClose,
  onCreateProject,
  onNavigateToTab,
  onOpenMagicAiWithPrompt,
  onOpenTemplateWithIdentity,
  activeProject,
  existingProjectNames,
}) => {
  const { t } = useI18n();
  // ALUR BARU (Step 1 form dulu, Step 2 wizard): modal dibuka pada form
  // 'manual' — identitas proyek diisi + divalidasi di sini, BARU sesudah
  // itu pengguna memilih cara menyusun RAB di langkah 'select'. Kartu
  // Manual di wizard membuat proyek langsung dari form ini
  // (createManualProject yang sama dengan submit Step 1).
  const [activeStep, setActiveStep] = useState<KickoffMethod>('manual');

  // Manual RAB Form State (Step 1). M-04: lokasi & luas TIDAK lagi
  // terisi nilai karangan — kosong berarti belum diisi, dan service
  // tidak menulis field kosong sebagai fakta.
  const [manualName, setManualName] = useState('');
  const [manualClient, setManualClient] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualBuildingType, setManualBuildingType] = useState<BuildingType>('Rumah Tinggal');
  const [manualBuildingArea, setManualBuildingArea] = useState('');
  const [manualLandArea, setManualLandArea] = useState('');
  const [manualFloorCount, setManualFloorCount] = useState('1');
  // Teks budget mentah apa adanya ("850jt", "1,5 miliar", digit polos);
  // angka rupiahnya diturunkan parseBudgetInputToNumber (m-19).
  // Budget = BATAS ATAS (maksimal).
  const [manualEstimatedBudget, setManualEstimatedBudget] = useState('');
  const [manualStartDate, setManualStartDate] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  // Error validasi Step 1 per field (M-08) + error pembuatan (m-03).
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [formSubmitError, setFormSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // M-07: konfirmasi buang isian saat menutup modal berform kotor.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // m-02: kunci submit sinkron (ref) — state isSubmitting saja tidak
  // cukup karena resetForm mengesetnya false lagi di jalur yang sama.
  const submitLockRef = useRef(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const requestCloseRef = useRef<() => void>(() => {});

  // Magic AI Form State. m-16: aiPromptEdited menandai pengguna sudah
  // menyentuh textarea — sesudah itu teks kosong pun sah (tidak jatuh
  // kembali ke prompt sintesis).
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiPromptEdited, setAiPromptEdited] = useState(false);
  // Keputusan proyek aktif untuk Magic AI (§5.3): tampilkan pilihan
  // lanjut-proyek-aktif vs buat-baru sebelum membuat apa pun.
  const [magicAskChoice, setMagicAskChoice] = useState(false);
  const [magicError, setMagicError] = useState<string | null>(null);

  // Volume Calculation Form State (D-28, Batch F): klik kartu Volume
  // TIDAK LAGI membuat proyek diam-diam — pengguna menamai proyeknya
  // (atau memakai ulang proyek aktif) sebelum ada proyek yang dibuat.
  // m-18: volumeNameEdited — nama volume mengikuti nama form sampai
  // pengguna mengubahnya manual di langkah Volume.
  const [volumeName, setVolumeName] = useState('');
  const [volumeNameEdited, setVolumeNameEdited] = useState(false);
  const [volumeAskChoice, setVolumeAskChoice] = useState(false);
  const [volumeError, setVolumeError] = useState<string | null>(null);

  // M-13: semantik dialog yang hidup — saat modal terbuka: simpan
  // elemen fokus semula, fokuskan input nama, Escape menutup lewat
  // requestClose (konfirmasi buang isian), Tab terperangkap di kartu.
  // Saat ditutup: kembalikan fokus ke elemen semula.
  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // Tanpa-scroll (2026-12-08): kunci gulir halaman belakang selama
    // modal terbuka; pulihkan nilai semula saat ditutup.
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const focusables = Array.from(
        card.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousBodyOverflow;
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  /** Parse angka luas: koma desimal -> titik; finite & > 0, selain itu null. */
  const parsePositiveArea = (raw: string): number | null => {
    const value = Number(raw.trim().replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? value : null;
  };

  /** Snapshot state form Step 1 untuk penyintesis prompt/sapaan. */
  const formDataForPrompt = (): NewProjectFormInput => {
    const budgetNumber = parseBudgetInputToNumber(manualEstimatedBudget);
    const areaNumber = parsePositiveArea(manualBuildingArea);
    const landNumber = parsePositiveArea(manualLandArea);
    const floorsRaw = Number(manualFloorCount.trim().replace(',', '.'));
    const floorsNumber = Number.isInteger(floorsRaw) && floorsRaw >= 1 && floorsRaw <= 50 ? floorsRaw : 1;
    return {
      name: manualName.trim(),
      clientName: manualClient.trim() || undefined,
      location: manualLocation.trim() || undefined,
      buildingType: manualBuildingType,
      buildingAreaM2: areaNumber ?? undefined,
      landAreaM2: landNumber ?? undefined,
      floorCount: floorsNumber,
      maxBudgetRp: budgetNumber ?? undefined,
      startDate: manualStartDate || undefined,
      notes: manualNotes.trim() || undefined,
    };
  };

  /** Opsi sapaan Magic AI dari form — diteruskan ke handler pembuka. */
  const magicOpenOptions = (): MagicAiOpenOptions => {
    const form = formDataForPrompt();
    return {
      greeting: buildNewProjectGreeting(form),
      greetingSuggestions: buildNewProjectGreetingSuggestions(form),
    };
  };

  // Prefill Magic AI dari form: textarea menampilkan sintesis form
  // selama pengguna belum menyentuhnya; sesudah disentuh (termasuk
  // dikosongkan), teks pengguna yang berlaku (m-16).
  const synthesizedMagicPrompt = buildNewProjectMagicPrompt(formDataForPrompt());
  const effectiveAiPrompt = aiPromptEdited ? aiPrompt : synthesizedMagicPrompt;

  /**
   * Validasi Step 1 di JS (M-08) — sama untuk jalur Lanjut dan jalur
   * buat-proyek, menggantikan validasi gelembung browser yang hanya
   * berlaku di submit form. Nama wajib; luas/lahan/budget opsional
   * tetapi bila diisi harus terbaca & > 0; lantai bilangan bulat 1..50.
   */
  const validateStep1 = (): boolean => {
    const errors: FormErrors = {};
    if (!manualName.trim()) {
      errors.name = t('proj.create.f_name_error');
    }
    if (manualBuildingArea.trim() && parsePositiveArea(manualBuildingArea) == null) {
      errors.area = t('proj.create.err_area');
    }
    if (manualLandArea.trim() && parsePositiveArea(manualLandArea) == null) {
      errors.landArea = t('proj.create.err_land');
    }
    const floorsRaw = Number(manualFloorCount.trim().replace(',', '.'));
    if (!manualFloorCount.trim() || !Number.isInteger(floorsRaw) || floorsRaw < 1 || floorsRaw > 50) {
      errors.floors = t('proj.create.err_floors');
    }
    if (manualEstimatedBudget.trim() && parseBudgetInputToNumber(manualEstimatedBudget) == null) {
      errors.budget = t('proj.create.err_budget');
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  /** Lanjut Step 1 -> Step 2 (wizard), hanya bila form valid. */
  const handleFormNext = () => {
    if (validateStep1()) setActiveStep('select');
  };

  // m-03: Enter pada input teks/angka form = Lanjut (bukan membuat
  // proyek seketika); textarea/select/tombol mempertahankan perilaku
  // bawaannya.
  const handleFormEnterKey = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    const target = e.target as HTMLElement;
    if (target.tagName !== 'INPUT') return;
    if ((target as HTMLInputElement).type === 'date') return;
    e.preventDefault();
    handleFormNext();
  };

  /**
   * Satu sumber identitas proyek dari form Step 1 — dipakai keempat
   * jalur yang membuat proyek (manual, Magic AI, volume, template).
   * Implementasi kanonisnya di services/pendingNewProject
   * (buildProjectFromFormRaw) agar suite perilaku menjalankan fungsi
   * yang sama; wrapper ini menyerahkan hasil parse tervalidasi:
   * budget sebagai string digit dari parseBudgetInputToNumber
   * (m-19), luas/lantai ternormalisasi koma->titik (M-08). Field
   * opsional kosong tidak ditulis service (M-04).
   */
  const buildProjectFromForm = (
    creationMethod: 'manual' | 'magic_ai' | 'volume_calculation' | 'template' | 'ded_ai',
  ): Partial<Project> =>
    buildProjectFromFormRaw(
      {
        name: manualName,
        client: manualClient,
        location: manualLocation,
        buildingType: manualBuildingType,
        buildingArea: manualBuildingArea.trim().replace(',', '.'),
        landArea: manualLandArea.trim().replace(',', '.'),
        floorCount: manualFloorCount.trim().replace(',', '.'),
        estimatedBudgetDigits: String(parseBudgetInputToNumber(manualEstimatedBudget) ?? ''),
        startDate: manualStartDate,
        notes: manualNotes,
      },
      creationMethod,
    );

  const resetForm = () => {
    setActiveStep('manual');
    setManualName('');
    setManualClient('');
    setManualLocation('');
    setManualBuildingType('Rumah Tinggal');
    setManualBuildingArea('');
    setManualLandArea('');
    setManualFloorCount('1');
    setManualEstimatedBudget('');
    setManualStartDate('');
    setManualNotes('');
    setFormErrors({});
    setFormSubmitError(null);
    setConfirmDiscard(false);
    setAiPrompt('');
    setAiPromptEdited(false);
    setIsSubmitting(false);
    setMagicAskChoice(false);
    setMagicError(null);
    setVolumeName('');
    setVolumeNameEdited(false);
    setVolumeAskChoice(false);
    setVolumeError(null);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  // M-07: form kotor = ada field menyimpang dari keadaan awal.
  const isFormDirty =
    manualName.trim() !== '' ||
    manualClient.trim() !== '' ||
    manualLocation.trim() !== '' ||
    manualBuildingArea.trim() !== '' ||
    manualLandArea.trim() !== '' ||
    manualEstimatedBudget.trim() !== '' ||
    manualStartDate !== '' ||
    manualNotes.trim() !== '' ||
    manualBuildingType !== 'Rumah Tinggal' ||
    manualFloorCount !== '1' ||
    aiPromptEdited ||
    volumeName.trim() !== '';

  /** Tutup yang menghormati isian: kotor -> tanya dulu (M-07). */
  const requestClose = () => {
    if (isFormDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    handleClose();
  };
  requestCloseRef.current = requestClose;

  // Buat proyek manual dari form Step 1 (M-11): satu-satunya jalur
  // pembuatan manual — dipakai submit form Step 1 DAN kartu Manual
  // RAB Builder di wizard, sehingga kartu itu benar-benar membuat
  // proyek (bukan berputar kembali ke form yang sama). Tombol
  // kembali (chevron header) tetap jalan untuk mengubah identitas.
  // m-02/m-03: kunci ref sinkron anti klik-ganda + try/catch dengan
  // pesan error (kegagalan tidak lagi mengunci modal diam-diam).
  const createManualProject = () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      if (!validateStep1()) {
        // Error tampil di form Step 1 — bawa pengguna ke sana (dari
        // kartu wizard, error tidak terlihat di langkah select).
        setActiveStep('manual');
        return;
      }
      setFormSubmitError(null);
      setIsSubmitting(true);
      const newProj = onCreateProject(buildProjectFromForm('manual'));

      handleClose();
      // Directly guide user to Spreadsheet RAB
      onNavigateToTab('rab-estimasi', newProj.id);
    } catch {
      setFormSubmitError(t('proj.create.create_failed'));
      setIsSubmitting(false);
      setActiveStep('manual');
    } finally {
      submitLockRef.current = false;
    }
  };

  // Lane C (C5, bukti live 2026-12-03): Step 1 dulu punya DUA tombol
  // maju yang membingungkan ("Simpan & Buka Lembar RAB" membuat proyek
  // seketika, "Lanjut" memilih cara) — pengguna tidak tahu mana jalan
  // utamanya. Kini satu-satunya aksi maju Step 1 adalah Lanjut ke
  // pilihan cara; pembuatan manual tetap satu klik di kartu Manual
  // RAB Builder langkah 2 (createManualProject yang sama). Submit
  // form (Enter) mengikuti aksi utama yang sama.
  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleFormNext();
  };

  /** Buat proyek BARU dari metadata hasil ekstraksi intent (idempoten). */
  const proceedMagicCreate = (aiPrompt: string) => {
    const prompt = aiPrompt;
    // Idempotensi: submit ganda/retry atas prompt yang sama dalam TTL
    // memakai ulang proyek yang sudah dibuat, tidak membuat duplikat.
    const claim = claimMagicAiSubmission(prompt);
    if (claim.duplicate && claim.projectId) {
      handleClose();
      if (onOpenMagicAiWithPrompt) {
        // R1: teruskan ID proyek yang sudah terikat ke submit ini.
        onOpenMagicAiWithPrompt(
          prompt,
          claim.projectId,
          activeProject?.id === claim.projectId ? activeProject.name : prompt,
          magicOpenOptions(),
        );
      } else {
        onNavigateToTab('magic-ai', claim.projectId);
      }
      return;
    }
    const intent = extractProjectCreationIntent(prompt);
    // Identitas proyek = form Step 1 (sudah tervalidasi) — MENANG atas
    // ekstraksi prompt. Intent hanya mengisi celah yang form kosongkan
    // (mis. luas lahan bila form mengosongkannya). Field yang tidak
    // diketahui di kedua sumber TIDAK dikarang: default aman kanonis
    // createProject yang berlaku.
    const data = buildProjectFromForm('magic_ai');
    if (!data.landArea && intent.landAreaM2 != null) data.landArea = intent.landAreaM2;
    if ((!data.buildingArea || data.buildingArea === 0) && intent.buildingAreaM2 != null) {
      data.buildingArea = intent.buildingAreaM2;
    }
    if (intent.floors != null && (!data.floorCount || data.floorCount <= 0)) {
      data.floorCount = intent.floors;
    }
    data.initialPrompt = prompt;

    let newProj: Project;
    try {
      newProj = onCreateProject(data);
    } catch {
      setMagicError(structuredAiError('PROJECT_CREATION_FAILED').message);
      setIsSubmitting(false);
      return;
    }
    bindMagicAiSubmission(claim.key, newProj.id);
    handleClose();
    if (onOpenMagicAiWithPrompt) {
      // R1: teruskan ID + nama proyek BARU ke handler — handler tidak boleh
      // menebak dari proyek aktif lama (closure render sebelum pembuatan).
      // Sapaan + chip saran dari form ikut sebagai opsi pembuka.
      onOpenMagicAiWithPrompt(aiPrompt, newProj.id, newProj.name, magicOpenOptions());
    } else {
      onNavigateToTab('magic-ai', newProj.id);
    }
  };

  /** Lanjutkan prompt ke proyek AKTIF (tanpa membuat proyek baru). */
  const proceedMagicReuseActive = () => {
    if (!activeProject) return;
    handleClose();
    if (onOpenMagicAiWithPrompt) {
      onOpenMagicAiWithPrompt(effectiveAiPrompt, activeProject.id, activeProject.name, magicOpenOptions());
    } else {
      onNavigateToTab('magic-ai', activeProject.id);
    }
  };

  // Launch Magic AI Project Pathway
  const handleMagicAiSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveAiPrompt.trim() || isSubmitting) return;
    setMagicError(null);
    const intent = extractProjectCreationIntent(effectiveAiPrompt);
    const action = decideMagicAiProjectAction({
      hasActiveProject: !!activeProject,
      explicitNewProject: intent.explicitNewProject,
    });
    if (action === 'ask') {
      // Ada proyek aktif & prompt tidak eksplisit meminta proyek baru:
      // tanya dulu (tidak membuat diam-diam). Entry modal ini adalah
      // tombol buat-proyek, jadi pilihan primernya membuat proyek
      // baru dari form (M-12); memakai ulang proyek aktif tetap
      // ditawarkan sebagai pilihan sekunder.
      setMagicAskChoice(true);
      return;
    }
    setIsSubmitting(true);
    proceedMagicCreate(effectiveAiPrompt.trim());
  };

  // Launch Volume Calculation Pathway (D-28, Batch F): klik kartu HANYA
  // membuka langkah penamaan/pilihan — TIDAK membuat proyek. Pembuatan
  // terjadi di handleVolumeSubmit (sesudah pengguna menamai proyek dan
  // menekan konfirmasi) atau tidak sama sekali bila pengguna memilih
  // memakai ulang proyek aktif / membatalkan. Pola ask-nya mencerminkan
  // Magic AI: pertanyaan dipertahankan (tidak membuat diam-diam),
  // tetapi pilihan primernya membuat proyek baru dari form ini
  // (M-12) — entry modal adalah tombol buat-proyek; memakai ulang
  // proyek aktif adalah pilihan sekunder.
  const handleVolumeCalcPathway = () => {
    const action = decideVolumeCalcProjectAction({ hasActiveProject: !!activeProject });
    setVolumeAskChoice(action === 'ask');
    setVolumeError(null);
    // m-18: nama volume mengikuti nama form setiap masuk langkah,
    // kecuali pengguna sudah mengubahnya manual di langkah Volume.
    if (!volumeNameEdited) setVolumeName(manualName.trim());
    setActiveStep('volume_calculation');
  };

  /** Lanjutkan kalkulasi volume ke proyek AKTIF (tanpa membuat proyek baru). */
  const proceedVolumeReuseActive = () => {
    if (!activeProject) return;
    handleClose();
    onNavigateToTab('qto-vc', activeProject.id);
  };

  // Buat proyek volume BARU dari nama yang dimasukkan pengguna
  // (diisi awal dari form Step 1) + identitas form lainnya.
  const handleVolumeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!volumeName.trim() || isSubmitting) return;
    setVolumeError(null);
    setIsSubmitting(true);
    let newProj;
    try {
      newProj = onCreateProject({
        ...buildProjectFromForm('volume_calculation'),
        name: volumeName.trim(),
        creationMethod: 'volume_calculation',
      });
    } catch {
      // m-19: pesan khusus Volume (menyebut nama proyek, bukan deskripsi).
      setVolumeError(structuredAiError('VOLUME_PROJECT_CREATION_FAILED').message);
      setIsSubmitting(false);
      return;
    }
    handleClose();
    onNavigateToTab('qto-vc', newProj.id);
  };

  // Launch Template RAB Pathway (M-06): identitas form diambil
  // SEBELUM modal ditutup/reset, lalu diteruskan sebagai konteks
  // proyek-baru tertunda. Proyeknya dibuat saat template diterapkan
  // di katalog (bukan di sini, agar batal memilih template tidak
  // meninggalkan proyek kosong), dengan identitas persis form ini.
  const handleTemplatePathway = () => {
    const identity = buildProjectFromForm('template');
    if (onOpenTemplateWithIdentity) {
      onOpenTemplateWithIdentity(identity);
    } else {
      onNavigateToTab('template-rab', null);
    }
    handleClose();
  };

  // Launch DED AI Pathway: proyek dibuat langsung dari identitas form
  // Step 1 (pola kartu Manual), lalu pengguna diarahkan ke menu DED
  // AI proyek itu untuk mengunggah gambar kerja (PDF) dan menyusun
  // RAB dari DED. Gagal validasi Step 1 membawa kembali ke form,
  // sama seperti kartu Manual.
  const handleDedAiPathway = () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      if (!validateStep1()) {
        setActiveStep('manual');
        return;
      }
      setFormSubmitError(null);
      setIsSubmitting(true);
      const newProj = onCreateProject(buildProjectFromForm('ded_ai'));
      handleClose();
      onNavigateToTab('ded-ai', newProj.id);
    } catch {
      setFormSubmitError(t('proj.create.create_failed'));
      setIsSubmitting(false);
      setActiveStep('manual');
    } finally {
      submitLockRef.current = false;
    }
  };

  // M-20: input aktif digeser ke tengah pandangan saat fokus (keyboard
  // HP tidak menutup field yang sedang diisi).
  const scrollInputIntoView = (e: React.FocusEvent<HTMLElement>) => {
    e.currentTarget.scrollIntoView({ block: 'center' });
  };

  const stepTitle =
    activeStep === 'select'
      ? t('proj.create.title_method')
      : activeStep === 'manual'
        ? t('proj.create.title_form')
        : activeStep === 'magic_ai'
          ? t('proj.create.title_ai')
          : t('proj.create.title_volume');
  // m-21: indikator langkah — manual = 1 dari 2, sisanya 2 dari 2.
  const stepLabel = t('proj.create.step_label')
    .replace('{n}', String(activeStep === 'manual' ? 1 : 2))
    .replace('{total}', '2');
  // m-03: peringatan nama duplikat (trim, case-insensitive) — hanya
  // peringatan, tidak memblokir.
  const isDuplicateName =
    manualName.trim() !== '' &&
    (existingProjectNames ?? []).some(
      (n) => n.trim().toLowerCase() === manualName.trim().toLowerCase(),
    );
  // m-19: tampilan budget — teks polos digit diformat berkelompok,
  // teks bersufiks ("850jt") ditampilkan apa adanya.
  const budgetDisplayValue = /^[0-9]+$/.test(manualEstimatedBudget)
    ? formatBudgetInputDigits(manualEstimatedBudget)
    : manualEstimatedBudget;

  const fieldLabelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    fontWeight: 650,
    color: 'var(--ez-color-text-body)',
    marginBottom: '3px',
    lineHeight: 1.25,
  };
  const fieldInputStyle = (invalid: boolean): React.CSSProperties => ({
    width: '100%',
    padding: '6px 10px',
    borderRadius: '8px',
    border: invalid ? '1px solid #DC2626' : '1px solid var(--ez-hue-slate-border)',
    fontSize: '12.5px',
    lineHeight: 1.35,
    outline: 'none',
    boxSizing: 'border-box',
  });
  const fieldError = (message?: string) =>
    message ? (
      <p role="alert" style={{ fontSize: '11px', color: '#DC2626', margin: '3px 0 0 0' }}>
        {message}
      </p>
    ) : null;
  const optionalSuffix = ` ${t('proj.create.optional')}`;

  return (
    <div
      className="ez-create-modal-veil"
      role="dialog"
      aria-modal="true"
      aria-label={stepTitle}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // M-09: di atas bottom nav (9985), launcher (9990), menu sheet (10005).
        zIndex: 10020,
        padding: '12px',
        // B6 (2026-12-03): ruang atas memperhitungkan banner demo
        // (--ez-failsafe-banner-h) agar judul dialog tidak terpotong
        // banner di layar pendek.
        paddingTop: 'calc(12px + var(--ez-failsafe-banner-h, 0px))',
        // Tanpa-scroll (2026-12-08): roda/geser di atas veil tidak
        // menggulir halaman di belakang modal.
        overscrollBehavior: 'contain',
      }}
      onClick={requestClose}
    >
      <div
        ref={cardRef}
        className="ez-create-modal-card"
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: 'var(--ez-radius-card)',
          width: '100%',
          maxWidth: activeStep === 'magic_ai' || activeStep === 'volume_calculation' ? '540px' : '700px',
          // M-19/M-20: dvh mengikuti keyboard; header sticky di dalam kartu.
          // B6: tinggi banner demo ikut dikurangkan agar kartu tidak
          // meluber ke bawah banner.
          maxHeight: 'calc(100dvh - 24px - var(--ez-failsafe-banner-h, 0px))',
          // Tanpa-scroll (2026-12-08): kartu tidak menggulir di dalam —
          // seluruh langkah tampil utuh; pemadatan di layar sangat
          // pendek diatur media query max-height di
          // workspace-mobile-fixes.css.
          overflowY: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          overscrollBehavior: 'contain',
          padding: '0',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          position: 'relative',
          transition: 'max-width 0.2s ease',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header — sticky agar judul + tombol kembali/X selalu terjangkau */}
        <div
          className="ez-create-modal-head"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            position: 'sticky',
            top: 0,
            zIndex: 3,
            background: 'var(--ez-color-surface)',
            padding: '12px 20px 8px',
            borderBottom: '1px solid var(--ez-color-border-line)',
            marginBottom: 0,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Kembali: wizard -> form Step 1; sub-langkah -> wizard. */}
            {activeStep !== 'manual' && (
              <button
                type="button"
                className="ez-create-modal-back"
                onClick={() => setActiveStep(activeStep === 'select' ? 'manual' : 'select')}
                style={{
                  background: 'var(--ez-color-surface-tertiary)',
                  border: 'none',
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: 'var(--ez-color-text-slate)',
                }}
                title={activeStep === 'select' ? t('proj.create.back_to_form') : t('proj.create.back_title')}
              >
                <ChevronLeft size={18} />
              </button>
            )}
            <div>
              <h2 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0 }}>
                {activeStep === 'select' && t('proj.create.title_method')}
                {activeStep === 'manual' && t('proj.create.title_form')}
                {activeStep === 'magic_ai' && t('proj.create.title_ai')}
                {activeStep === 'volume_calculation' && t('proj.create.title_volume')}
              </h2>
              <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: '1px 0 0 0', lineHeight: 1.3 }}>
                {activeStep === 'select' && t('proj.create.sub_method')}
                {activeStep === 'manual' && t('proj.create.sub_form')}
                {activeStep === 'magic_ai' && t('proj.create.sub_ai')}
                {activeStep === 'volume_calculation' && t('proj.create.sub_volume')}
              </p>
              <p style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--ez-color-primary)', margin: '2px 0 0 0' }}>
                {stepLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="ez-create-modal-close"
            onClick={requestClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#94A3B8',
              cursor: 'pointer',
              padding: '4px',
              borderRadius: 'var(--ez-radius-chip)',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* M-07: bar konfirmasi buang isian */}
        {confirmDiscard && (
          <div
            role="alert"
            style={{
              margin: '10px 20px 0',
              background: '#FFFBEB',
              border: '1px solid #FDE68A',
              color: '#92400E',
              padding: '10px',
              borderRadius: '8px',
              flexShrink: 0,
            }}
          >
            <p style={{ fontSize: '12.5px', margin: '0 0 10px', lineHeight: 1.45 }}>
              {t('proj.create.discard_q')}
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--ez-color-surface)', color: 'var(--ez-color-text-body)', border: '1px solid var(--ez-color-border-line)', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
              >
                {t('proj.create.discard_stay')}
              </button>
              <button
                type="button"
                onClick={handleClose}
                style={{ padding: '8px 14px', borderRadius: '8px', background: '#DC2626', color: '#FFFFFF', border: 'none', fontSize: '12.5px', fontWeight: 650, cursor: 'pointer' }}
              >
                {t('proj.create.discard_yes')}
              </button>
            </div>
          </div>
        )}

        <div className="ez-create-modal-body" style={{ padding: '10px 20px 14px', flex: '1 1 auto', minHeight: 0 }}>
        {/* =========================================================================
            STEP 2: METHOD SELECTION (THE 4 PATHWAYS)
            Kartu Manual membuat proyek langsung dari form Step 1
            (M-11); tombol kembali header mengubah identitas. Keempat
            kartu adalah <button> agar bisa dioperasikan keyboard (M-13).
           ========================================================================= */}
        {activeStep === 'select' && (
          <div data-tutorial="proyek-method" className="ez-create-modal-methods" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '10px' }}>
            {/* 1. MAGIC AI */}
            <button
              type="button"
              onClick={() => setActiveStep('magic_ai')}
              style={{
                background: 'var(--ez-pastel-sky)',
                border: '1.5px solid var(--ez-hue-blue-border)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '12px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                transition: 'all 0.15s ease',
                textAlign: 'left',
                font: 'inherit',
                width: '100%',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = '#6366F1';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--ez-hue-blue-border)';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: 'var(--ez-radius-control)',
                      background: 'var(--ez-color-primary)',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Sparkles size={19} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 800, background: 'var(--ez-pastel-sky)', color: 'var(--ez-hue-blue-text-deep)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', border: '1px solid var(--ez-hue-blue-border)' }}>
                    {t('proj.create.card1_tag')}
                  </span>
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                  {t('proj.create.card1_t')}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-hue-indigo-text)', lineHeight: 1.45, margin: 0 }}>
                  {t('proj.create.card1_b')}
                </p>
              </div>
              <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-hue-blue-text-deep)' }}>
                <span>{t('proj.create.card1_cta')}</span>
                <ArrowRight size={14} />
              </div>
            </button>

            {/* 2. MANUAL BUILDER — membuat proyek langsung (M-11) */}
            <button
              type="button"
              onClick={createManualProject}
              style={{
                background: 'var(--ez-color-surface)',
                border: '1.5px solid var(--ez-color-border-line)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '12px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                transition: 'all 0.15s ease',
                textAlign: 'left',
                font: 'inherit',
                width: '100%',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = 'var(--ez-color-primary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--ez-color-border)';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: 'var(--ez-radius-control)',
                      background: 'var(--ez-hue-blue-bg)',
                      color: 'var(--ez-color-primary)',
                      border: '1px solid var(--ez-hue-blue-bg-deep)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <FileEdit size={19} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, background: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-muted)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', border: '1px solid var(--ez-color-border-line)' }}>
                    {t('proj.create.card2_tag')}
                  </span>
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                  {t('proj.create.card2_t')}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', lineHeight: 1.45, margin: 0 }}>
                  {t('proj.create.card2_b')}
                </p>
              </div>
              <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-primary)' }}>
                <span>{t('proj.create.card2_cta')}</span>
                <ArrowRight size={14} />
              </div>
            </button>

            {/* 3. VOLUME CALCULATION */}
            <button
              type="button"
              onClick={handleVolumeCalcPathway}
              style={{
                background: 'var(--ez-color-surface)',
                border: '1.5px solid var(--ez-color-border-line)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '12px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                transition: 'all 0.15s ease',
                textAlign: 'left',
                font: 'inherit',
                width: '100%',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = '#059669';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--ez-color-border)';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: 'var(--ez-radius-control)',
                      background: 'var(--ez-hue-emerald-bg)',
                      color: 'var(--ez-hue-green-text)',
                      border: '1px solid var(--ez-hue-green-border-deep)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Calculator size={19} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, background: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-muted)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', border: '1px solid var(--ez-color-border-line)' }}>
                    {t('proj.create.card3_tag')}
                  </span>
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                  {t('proj.create.card3_t')}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', lineHeight: 1.45, margin: 0 }}>
                  {t('proj.create.card3_b')}
                </p>
              </div>
              <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-hue-green-text)' }}>
                <span>{t('proj.create.card3_cta')}</span>
                <ArrowRight size={14} />
              </div>
            </button>

            {/* 4. TEMPLATE RAB */}
            <button
              type="button"
              onClick={handleTemplatePathway}
              style={{
                background: 'var(--ez-color-surface)',
                border: '1.5px solid var(--ez-color-border-line)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '12px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                transition: 'all 0.15s ease',
                textAlign: 'left',
                font: 'inherit',
                width: '100%',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = '#D97706';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--ez-color-border)';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: 'var(--ez-radius-control)',
                      background: 'var(--ez-hue-amber-bg)',
                      color: 'var(--ez-hue-amber-text-deep)',
                      border: '1px solid var(--ez-hue-amber-border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Layers size={19} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, background: 'var(--ez-color-success-soft)', color: 'var(--ez-hue-green-text)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)' }}>
                    {t('proj.create.card4_tag')}
                  </span>
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                  {t('proj.create.card4_t')}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', lineHeight: 1.45, margin: 0 }}>
                  {t('proj.create.card4_b')}
                </p>
              </div>
              <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-hue-amber-text-deep)' }}>
                <span>{t('proj.create.card4_cta')}</span>
                <ArrowRight size={14} />
              </div>
            </button>

            {/* 5. DED AI — buat proyek lalu buka menu DED AI proyek itu */}
            <button
              type="button"
              onClick={handleDedAiPathway}
              style={{
                background: 'var(--ez-color-surface)',
                border: '1.5px solid var(--ez-color-border-line)',
                borderRadius: 'var(--ez-radius-control)',
                padding: '12px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                transition: 'all 0.15s ease',
                textAlign: 'left',
                font: 'inherit',
                width: '100%',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.borderColor = 'var(--ez-hue-purple-text)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.borderColor = 'var(--ez-color-border)';
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: 'var(--ez-radius-control)',
                      background: 'var(--ez-hue-purple-bg)',
                      color: 'var(--ez-hue-purple-text)',
                      border: '1px solid var(--ez-hue-purple-border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <FileScan size={19} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, background: 'var(--ez-hue-purple-bg)', color: 'var(--ez-hue-purple-text)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', border: '1px solid var(--ez-hue-purple-border)' }}>
                    {t('proj.create.card5_tag')}
                  </span>
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 750, color: 'var(--ez-color-text-primary)', margin: '0 0 4px 0' }}>
                  {t('proj.create.card5_t')}
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', lineHeight: 1.45, margin: 0 }}>
                  {t('proj.create.card5_b')}
                </p>
              </div>
              <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-hue-purple-text)' }}>
                <span>{t('proj.create.card5_cta')}</span>
                <ArrowRight size={14} />
              </div>
            </button>
          </div>
        )}

        {/* =========================================================================
            STEP 1: PROJECT FORM (identitas proyek — nama wajib).
            Sesudah valid, "Lanjut" membuka STEP 2 (wizard 5 kartu).
            Tombol submit di sini dan kartu Manual wizard memakai
            createManualProject yang sama. noValidate: validasi JS
            (validateStep1) yang berlaku di kedua jalur (M-08).
           ========================================================================= */}
        {activeStep === 'manual' && (
          <form className="ez-create-modal-form" noValidate onSubmit={handleManualSubmit} onKeyDown={handleFormEnterKey} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div data-tutorial="proyek-form-name">
              <label htmlFor="cpm-name" style={fieldLabelStyle}>
                {t('proj.create.f_name').replace(/\s*\*$/, '')} <span style={{ color: '#DC2626' }}>*</span>
              </label>
              <input
                id="cpm-name"
                ref={nameInputRef}
                type="text"
                required
                aria-invalid={!!formErrors.name}
                placeholder={t('proj.create.f_name_ph')}
                value={manualName}
                onChange={(e) => { setManualName(e.target.value); if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: undefined })); }}
                onFocus={scrollInputIntoView}
                style={fieldInputStyle(!!formErrors.name)}
              />
              {fieldError(formErrors.name)}
              {isDuplicateName && !formErrors.name && (
                <p style={{ fontSize: '12px', color: '#B45309', margin: '5px 0 0 0' }}>
                  {t('proj.create.dup_name_warn')}
                </p>
              )}
            </div>

            <div className="ez-create-modal-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
              <div>
                <label htmlFor="cpm-type" style={fieldLabelStyle}>
                  {t('proj.create.f_type')}{optionalSuffix}
                </label>
                <select
                  id="cpm-type"
                  value={manualBuildingType}
                  onChange={(e) => setManualBuildingType(e.target.value as BuildingType)}
                  onFocus={scrollInputIntoView}
                  style={{
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--ez-hue-slate-border)',
                    fontSize: '12.5px',
                    lineHeight: 1.35,
                    background: 'var(--ez-color-surface)',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                >
                  {/* M-15: seluruh nilai BuildingType; label opsi i18n = keputusan owner tertunda */}
                  <optgroup label="Bangunan">
                    <option value="Rumah Tinggal">Rumah Tinggal</option>
                    <option value="Gedung Kantor">Gedung Kantor</option>
                    <option value="Hotel & Resort">Hotel & Resort</option>
                    <option value="Apartemen">Apartemen</option>
                    <option value="Ruko / Rukan">Ruko / Rukan</option>
                    <option value="Sekolah / Kampus">Sekolah / Kampus</option>
                    <option value="Rumah Sakit / Klinik">Rumah Sakit / Klinik</option>
                    <option value="Gudang & Pabrik">Gudang & Pabrik</option>
                    <option value="Restoran / Cafe">Restoran / Cafe</option>
                  </optgroup>
                  <optgroup label="Renovasi & Interior">
                    <option value="Renovasi">Renovasi</option>
                    <option value="Renovasi & Maintenance">Renovasi & Maintenance</option>
                    <option value="Finishing & Interior">Finishing & Interior</option>
                    <option value="MEP & Sistem">MEP & Sistem</option>
                    <option value="Atap & Waterproofing">Atap & Waterproofing</option>
                  </optgroup>
                  <optgroup label="Infrastruktur & Khusus">
                    <option value="Infrastruktur">Infrastruktur</option>
                    <option value="Landscape & Kawasan">Landscape & Kawasan</option>
                    <option value="Pondasi & Geoteknik">Pondasi & Geoteknik</option>
                    <option value="Jembatan & Struktur Khusus">Jembatan & Struktur Khusus</option>
                    <option value="Drainase & Sanitasi">Drainase & Sanitasi</option>
                    <option value="Pekerjaan Tanah">Pekerjaan Tanah</option>
                    <option value="Struktur Beton & Baja">Struktur Beton & Baja</option>
                    <option value="Pertanian & Perkebunan">Pertanian & Perkebunan</option>
                    <option value="Pelabuhan & Pesisir">Pelabuhan & Pesisir</option>
                    <option value="Fasilitas Olahraga">Fasilitas Olahraga</option>
                    <option value="Demolisi & Rekonstruksi">Demolisi & Rekonstruksi</option>
                  </optgroup>
                  <optgroup label="Lainnya">
                    <option value="Custom">Kustom Lainnya</option>
                  </optgroup>
                </select>
              </div>

              <div>
                <label htmlFor="cpm-location" style={fieldLabelStyle}>
                  {t('proj.create.f_loc')}{optionalSuffix}
                </label>
                <input
                  id="cpm-location"
                  type="text"
                  placeholder={t('proj.create.f_loc_ph')}
                  value={manualLocation}
                  onChange={(e) => setManualLocation(e.target.value)}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(false)}
                />
              </div>
            </div>

            <div className="ez-create-modal-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
              <div>
                <label htmlFor="cpm-area" style={fieldLabelStyle}>
                  {t('proj.create.f_area')}{optionalSuffix}
                </label>
                <input
                  id="cpm-area"
                  type="text"
                  inputMode="decimal"
                  aria-invalid={!!formErrors.area}
                  placeholder="cth. 120"
                  value={manualBuildingArea}
                  onChange={(e) => { setManualBuildingArea(e.target.value); if (formErrors.area) setFormErrors((prev) => ({ ...prev, area: undefined })); }}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(!!formErrors.area)}
                />
                {fieldError(formErrors.area)}
              </div>

              <div>
                <label htmlFor="cpm-land" style={fieldLabelStyle}>
                  {t('proj.create.f_land_area')}{optionalSuffix}
                </label>
                <input
                  id="cpm-land"
                  type="text"
                  inputMode="decimal"
                  aria-invalid={!!formErrors.landArea}
                  placeholder={t('proj.create.f_land_area_ph')}
                  value={manualLandArea}
                  onChange={(e) => { setManualLandArea(e.target.value); if (formErrors.landArea) setFormErrors((prev) => ({ ...prev, landArea: undefined })); }}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(!!formErrors.landArea)}
                />
                {fieldError(formErrors.landArea)}
              </div>
            </div>

            <div className="ez-create-modal-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
              <div>
                <label htmlFor="cpm-floors" style={fieldLabelStyle}>
                  {t('proj.create.f_floors')}{optionalSuffix}
                </label>
                <input
                  id="cpm-floors"
                  type="text"
                  inputMode="numeric"
                  aria-invalid={!!formErrors.floors}
                  value={manualFloorCount}
                  onChange={(e) => { setManualFloorCount(e.target.value); if (formErrors.floors) setFormErrors((prev) => ({ ...prev, floors: undefined })); }}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(!!formErrors.floors)}
                />
                {fieldError(formErrors.floors)}
              </div>

              <div>
                <label htmlFor="cpm-start" style={fieldLabelStyle}>
                  {t('proj.create.f_start_date')}{optionalSuffix}
                </label>
                <input
                  id="cpm-start"
                  type="date"
                  value={manualStartDate}
                  onChange={(e) => setManualStartDate(e.target.value)}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(false)}
                />
              </div>
            </div>

            <div className="ez-create-modal-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
              <div>
                <label htmlFor="cpm-client" style={fieldLabelStyle}>
                  {t('proj.create.f_client')}{optionalSuffix}
                </label>
                <input
                  id="cpm-client"
                  type="text"
                  placeholder={t('proj.create.f_client_ph')}
                  value={manualClient}
                  onChange={(e) => setManualClient(e.target.value)}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(false)}
                />
              </div>

              <div>
                <label htmlFor="cpm-budget" style={fieldLabelStyle}>
                  {t('proj.create.f_budget')}{optionalSuffix}
                </label>
                <input
                  id="cpm-budget"
                  type="text"
                  aria-invalid={!!formErrors.budget}
                  placeholder={t('proj.create.f_budget_ph')}
                  value={budgetDisplayValue}
                  onChange={(e) => { setManualEstimatedBudget(e.target.value); if (formErrors.budget) setFormErrors((prev) => ({ ...prev, budget: undefined })); }}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(!!formErrors.budget)}
                />
                {fieldError(formErrors.budget)}
              </div>
            </div>

            <div>
              <label htmlFor="cpm-notes" style={fieldLabelStyle}>
                {t('proj.create.f_notes')}{optionalSuffix}
              </label>
              <textarea
                id="cpm-notes"
                className="ez-create-modal-notes"
                rows={1}
                placeholder={t('proj.create.f_notes_ph')}
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                onFocus={scrollInputIntoView}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--ez-hue-slate-border)',
                  fontSize: '12.5px',
                  lineHeight: 1.35,
                  outline: 'none',
                  resize: 'vertical',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {formSubmitError && (
              <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: 1.45 }}>
                {formSubmitError}
              </div>
            )}

            <div
              className="ez-create-modal-actions"
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
                marginTop: '2px',
                background: 'var(--ez-color-surface)',
                paddingTop: '8px',
              }}
            >
              {/* B5 (2026-12-03, bukti live): dua aksi maju Step 1 kini
                  berlabel jelas bedanya — utama "Lanjut: Pilih Cara
                  Susun RAB" (ke pilihan cara langkah 2) dan sekunder
                  "Lewati — langsung ke Lembar RAB kosong" (buat proyek
                  manual seketika, createManualProject yang sama dengan
                  kartu Manual). Submit form (Enter) mengikuti aksi
                  utama. */}
              <button
                type="button"
                onClick={createManualProject}
                disabled={isSubmitting}
                title="Buat proyek sekarang dan langsung buka Lembar RAB kosong untuk diisi manual"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 14px',
                  borderRadius: '8px',
                  background: 'var(--ez-color-surface)',
                  color: 'var(--ez-color-text-primary)',
                  border: '1px solid var(--ez-color-border-line)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: isSubmitting ? 'wait' : 'pointer',
                }}
              >
                <span>{t('proj.create.save_open')}</span>
              </button>
              <button
                type="submit"
                data-tutorial="proyek-form-next"
                disabled={isSubmitting}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 16px',
                  borderRadius: '8px',
                  background: 'var(--ez-color-primary)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: 650,
                  cursor: isSubmitting ? 'wait' : 'pointer',
                }}
              >
                <span>{t('proj.create.next_btn')}</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </form>
        )}

        {/* =========================================================================
            STEP 2A: MAGIC AI FORM
            Textarea terisi awal dari sintesis form Step 1 (prompt efektif);
            sesudah pengguna menyentuhnya, teks pengguna yang berlaku —
            termasuk teks kosong (m-16).
           ========================================================================= */}
        {activeStep === 'magic_ai' && (
          <form onSubmit={handleMagicAiSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ background: 'var(--ez-color-surface-secondary)', padding: '12px', borderRadius: '8px', border: '1px solid var(--ez-color-border-line)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--ez-hue-blue-text-deep)', marginBottom: '4px' }}>
                <Sparkles size={14} />
                <span>{t('proj.create.ai_fmt')}</span>
              </div>
              <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: 0, lineHeight: 1.4 }}>
                {t('proj.create.ai_fmt_b')}
              </p>
            </div>

            <div>
              <label htmlFor="cpm-desc" style={fieldLabelStyle}>
                {t('proj.create.f_desc')}
              </label>
              <textarea
                id="cpm-desc"
                rows={3}
                required
                placeholder={t('proj.create.f_desc_ph')}
                value={effectiveAiPrompt}
                onChange={(e) => { setAiPrompt(e.target.value); setAiPromptEdited(true); }}
                onFocus={scrollInputIntoView}
                style={{
                  width: '100%',
                  padding: '12px',
                  borderRadius: '8px',
                  border: '1px solid var(--ez-hue-slate-border)',
                  fontSize: '13px',
                  color: 'var(--ez-color-text-primary)',
                  outline: 'none',
                  resize: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {magicError && (
              <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: 1.45 }}>
                {magicError}
              </div>
            )}

            {magicAskChoice && activeProject && (
              <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-body)', margin: '0 0 4px', lineHeight: 1.5 }}>
                  {t('proj.create.ask_title')} <strong>{activeProject.name}</strong>
                </p>
                <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: '0 0 10px', lineHeight: 1.45 }}>
                  {t('proj.create.ask_body_magic')}
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => { setMagicAskChoice(false); setIsSubmitting(true); proceedMagicCreate(effectiveAiPrompt.trim()); }}
                    style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--ez-color-primary)', color: '#FFFFFF', border: 'none', fontSize: '12.5px', fontWeight: 650, cursor: 'pointer' }}
                  >
                    {t('proj.create.ask_new')}
                  </button>
                  <button
                    type="button"
                    onClick={proceedMagicReuseActive}
                    style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--ez-color-surface)', color: 'var(--ez-color-text-body)', border: '1px solid var(--ez-color-border-line)', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {t('proj.create.ask_reuse')}: {activeProject.name}
                  </button>
                </div>
              </div>
            )}

            <div
              className="ez-create-modal-actions"
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
                marginTop: '2px',
                background: 'var(--ez-color-surface)',
                paddingTop: '8px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveStep('select')}
                style={{
                  padding: '7px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--ez-color-border-line)',
                  background: 'var(--ez-color-surface)',
                  color: 'var(--ez-color-text-muted)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('proj.create.back_btn')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !effectiveAiPrompt.trim()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 16px',
                  borderRadius: '8px',
                  background: 'var(--ez-color-primary)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: 650,
                  cursor: isSubmitting ? 'wait' : 'pointer',
                  opacity: !effectiveAiPrompt.trim() ? 0.6 : 1,
                  boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)',
                }}
              >
                <Sparkles size={14} />
                <span>{isSubmitting ? t('proj.create.preparing') : t('proj.create.process_ai')}</span>
              </button>
            </div>
          </form>
        )}

        {/* =========================================================================
            STEP 2B: VOLUME CALCULATION FORM (D-28, Batch F)
            Klik kartu Volume membuka langkah ini — proyek BARU dibuat hanya
            sesudah pengguna menamai + menekan tombol buat. Bila ada proyek
            aktif, pengguna ditawari memakai ulang proyek aktif (tanpa
            membuat proyek baru). Batal/kembali = tidak ada proyek yang
            dibuat.
           ========================================================================= */}
        {activeStep === 'volume_calculation' && (
          <form onSubmit={handleVolumeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {volumeAskChoice && activeProject && (
              <div style={{ background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-color-border-line)', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-body)', margin: '0 0 4px', lineHeight: 1.5 }}>
                  {t('proj.create.ask_title')} <strong>{activeProject.name}</strong>
                </p>
                <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: '0 0 10px', lineHeight: 1.45 }}>
                  {t('proj.create.ask_body_volume')}
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => { if (!volumeNameEdited) setVolumeName(manualName.trim()); setVolumeAskChoice(false); }}
                    style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--ez-color-primary)', color: '#FFFFFF', border: 'none', fontSize: '12.5px', fontWeight: 650, cursor: 'pointer' }}
                  >
                    {t('proj.create.ask_new')}
                  </button>
                  <button
                    type="button"
                    onClick={proceedVolumeReuseActive}
                    style={{ padding: '8px 14px', borderRadius: '8px', background: 'var(--ez-color-surface)', color: 'var(--ez-color-text-body)', border: '1px solid var(--ez-color-border-line)', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {t('proj.create.ask_reuse')}: {activeProject.name}
                  </button>
                </div>
              </div>
            )}

            {(!volumeAskChoice || !activeProject) && (
              <div>
                <label htmlFor="cpm-volume-name" style={fieldLabelStyle}>
                  {t('proj.create.f_name')}
                </label>
                <input
                  id="cpm-volume-name"
                  type="text"
                  required
                  placeholder={t('proj.create.f_name_ph')}
                  value={volumeName}
                  onChange={(e) => { setVolumeName(e.target.value); setVolumeNameEdited(true); }}
                  onFocus={scrollInputIntoView}
                  style={fieldInputStyle(false)}
                />
              </div>
            )}

            {volumeError && (
              <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', padding: '10px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: 1.45 }}>
                {volumeError}
              </div>
            )}

            <div
              className="ez-create-modal-actions"
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '8px',
                marginTop: '2px',
                background: 'var(--ez-color-surface)',
                paddingTop: '8px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveStep('select')}
                style={{
                  padding: '7px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--ez-color-border-line)',
                  background: 'var(--ez-color-surface)',
                  color: 'var(--ez-color-text-muted)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('proj.create.back_btn')}
              </button>
              {(!volumeAskChoice || !activeProject) && (
                <button
                  type="submit"
                  disabled={isSubmitting || !volumeName.trim()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '7px 16px',
                    borderRadius: '8px',
                    background: 'var(--ez-color-primary)',
                    color: '#FFFFFF',
                    border: 'none',
                    fontSize: '13px',
                    fontWeight: 650,
                    cursor: isSubmitting ? 'wait' : 'pointer',
                    opacity: !volumeName.trim() ? 0.6 : 1,
                  }}
                >
                  <Calculator size={14} />
                  <span>{isSubmitting ? t('proj.create.saving') : t('proj.create.volume_create')}</span>
                </button>
              )}
            </div>
          </form>
        )}
        </div>
      </div>
    </div>
  );
};

export default CreateProjectModal;
