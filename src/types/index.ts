// MASTER PRICING §3 (I-11): pricing-mode vocabulary lives in the pricing
// domain; imported as a TYPE only (erased at compile — no runtime cycle).
import type {
  ProjectPriceSnapshotMap,
  ProjectPricingMode,
} from '../data/priceDatabase2026/types';

export type UserRole = 'SUPER_ADMIN' | 'ESTIMATOR' | 'DIREKSI' | 'CLIENT' | 'EDITOR';

export type ProjectStatus = 
  | 'DRAFT'
  | 'AI_ANALYSIS'
  | 'EDITOR_REVIEW'
  | 'SUBMITTED_FOR_REVIEW'
  | 'PENDING_DIRECTOR_REVIEW'
  | 'UNDER_REVIEW'
  | 'REVISION_REQUESTED'
  | 'RESUBMITTED'
  | 'DIRECTOR_APPROVED'
  | 'READY_FOR_CLIENT_REVIEW'
  | 'CLIENT_APPROVED'
  | 'CLIENT_REVISION_REQUESTED'
  | 'FINAL_LOCKED'
  | 'COMPLETED'
  | 'ARCHIVED'
  | 'draft'
  | 'in_progress'
  | 'approved'
  | 'completed'
  | 'archived';

export type VerificationStatus = 
  | 'AI_GENERATED'
  | 'NEEDS_VERIFICATION'
  | 'VERIFIED'
  | 'ESTIMATED'
  | 'BLOCKED_BY_PROJECT_CONSTRAINT'
  | 'REJECTED'
  | 'LOCKED';

/**
 * P5 FULL REPAIR (K-A6, 2026-11-13) — status keputusan user atas satu item
 * RAB / asumsi. Aditif & opsional: belum ada alur yang mengisinya
 * (pencatatan saat user menyetujui asumsi/manual = pekerjaan lanjutan);
 * ekspor 5 sheet menampilkan 'tidak tercatat' bila field ini kosong.
 */
export type UserDecisionStatus =
  | 'BELUM_DIPUTUSKAN'
  | 'DISETUJUI'
  | 'DITOLAK'
  | 'PERLU_REVISI';

/**
 * Phase 2 hardening — explicit price provenance status for RAB line items.
 * A missing/unresolvable price must NEVER silently become Rp0 in totals:
 * items flagged PRICE_UNRESOLVED are excluded from cost summaries and counted
 * separately (see UnifiedProjectEngine.recalculateCostSummary).
 */
export type PriceStatus =
  | 'PRICE_RESOLVED'
  | 'PRICE_UNRESOLVED'
  | 'PRICE_ESTIMATED'
  | 'PRICE_MANUAL';

export type ItemOriginType = 
  | 'AI_GENERATED'
  | 'MANUAL'
  | 'AI_VERIFIED'
  | 'EDITOR_MODIFIED';

export type BuildingType = 
  | 'Rumah Tinggal'
  | 'Gedung Kantor'
  | 'Hotel & Resort'
  | 'Apartemen'
  | 'Ruko / Rukan'
  | 'Sekolah / Kampus'
  | 'Rumah Sakit / Klinik'
  | 'Gudang & Pabrik'
  | 'Restoran / Cafe'
  | 'Renovasi'
  | 'Infrastruktur'
  | 'Landscape & Kawasan'
  | 'Renovasi & Maintenance'
  | 'MEP & Sistem'
  // --- Katalog 180: tipe proyek untuk 11 kategori template baru (aditif) ---
  | 'Pondasi & Geoteknik'
  | 'Jembatan & Struktur Khusus'
  | 'Drainase & Sanitasi'
  | 'Pekerjaan Tanah'
  | 'Struktur Beton & Baja'
  | 'Finishing & Interior'
  | 'Atap & Waterproofing'
  | 'Pertanian & Perkebunan'
  | 'Pelabuhan & Pesisir'
  | 'Fasilitas Olahraga'
  | 'Demolisi & Rekonstruksi'
  | 'Custom';

export type IndonesianRegion = 
  | 'DKI Jakarta (Indeks 1.00)'
  | 'Jawa Barat / Bandung (Indeks 0.95)'
  | 'Jawa Tengah / Semarang (Indeks 0.90)'
  | 'Jawa Timur / Surabaya (Indeks 0.94)'
  | 'Bali / Denpasar (Indeks 1.05)'
  | 'Sumatera Utara / Medan (Indeks 1.08)'
  | 'Kalimantan Timur / IKN (Indeks 1.25)'
  | 'Sulawesi Selatan / Makassar (Indeks 1.10)'
  | 'Papua & Maluku (Indeks 1.45)';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  companyId: string;
  companyName: string;
  title: string;
  phone?: string;
  twoFactorEnabled?: boolean;
}

export interface Company {
  id: string;
  name: string;
  logo?: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  taxNumber: string; // NPWP
  directorName: string;
  leadEstimatorName: string;
  defaultOverheadPercent: number;
  defaultProfitPercent: number;
  defaultContingencyPercent: number;
  defaultTaxPercent: number;
}

export interface ProjectDocument {
  id: string;
  projectId: string;
  fileName: string;
  fileSize: number;
  fileType: 'PDF' | 'DWG' | 'JPG' | 'PNG' | 'DOCX' | 'XLSX';
  category: 'Arsitektur' | 'Struktur' | 'MEP' | 'Detail' | 'Spesifikasi' | 'BoQ' | 'Lainnya';
  uploadedAt: string;
  uploadedBy: string;
  pageCount: number;
  analysisStatus: 'PENDING' | 'ANALYZING' | 'COMPLETED' | 'FAILED';
  previewUrl?: string;
  extractedText?: string;
}

export interface AIDetectionItem {
  id: string;
  documentId?: string;
  pageNumber: number;
  drawingTitle: string;
  category: string;
  elementName: string;
  detectedDimensions?: {
    length?: number;
    width?: number;
    height?: number;
    thickness?: number;
    deductionArea?: number;
    count?: number;
  };
  calculationFormula: string;
  quantity: number;
  unit: string;
  confidenceScore: number;
  isAssumption: boolean;
  assumptionReason?: string;
  verificationStatus: VerificationStatus;
  suggestedAHSPCode?: string;
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface AHSPComponent {
  id: string;
  code: string;
  name: string;
  unit: string;
  coefficient: number;
  /** Null = harga belum tersedia (PRICE_MISSING). Tidak sama dengan 0. */
  unitPrice: number | null;
  /** Null = total belum dapat dihitung karena harga komponen hilang. */
  total: number | null;
  resourceId?: string;
  resourceType?: 'MATERIAL' | 'LABOR' | 'EQUIPMENT';
  originalCoefficient?: number;
  isOverridden?: boolean;
  priceSource?: string;
  region?: string;
  // ---- AHSP 2026 canonical provenance extensions ----
  /** Coefficient exactly as printed in the source (e.g. "0,150"). */
  coefficientRaw?: string;
  /** Raw source line the component was reconstructed from (audit trail). */
  rawLine?: string;
  /** PDF page of the source annex where this component row appears. */
  sourcePage?: number;
}

export type TakeoffMethod = 
  | 'MANUAL' 
  | 'DIMENSION' 
  | 'PERIMETER' 
  | 'AREA' 
  | 'WALL' 
  | 'ROOF' 
  | 'EXCAVATION' 
  | 'FILL' 
  | 'FORMWORK' 
  | 'STEEL' 
  | 'BREAKDOWN' 
  | 'AI_TAKEOFF' 
  | 'CUSTOM';

export interface TakeoffBreakdownRow {
  id: string;
  description: string;
  length: number;
  width: number;
  height: number;
  quantity: number;
  subtotal: number;
}

export interface TakeoffConfig {
  method: TakeoffMethod;
  formulaName?: string;
  formulaExpression?: string;
  parameters?: Record<string, number>;
  breakdownRows?: TakeoffBreakdownRow[];
  calculatedVolume: number;
  manualVolume?: number;
  finalVolume: number;
  isManualOverridden?: boolean;
  aiConfidence?: number;
  notes?: string;
}

export interface AHSPProjectSnapshot {
  ahspId: string;
  code: string;
  version: string;
  name: string;
  unit: string;
  laborComponents: AHSPComponent[];
  materialComponents: AHSPComponent[];
  equipmentComponents: AHSPComponent[];
  unitPrice: number;
  sourceDocument?: string;
  isCustomModified?: boolean;
  snapshotTimestamp?: string;
  /**
   * MASTER PRICING §3 (I-11) — source versions this snapshot was frozen
   * against (see the twin interface in nationalCostDatabase/types.ts).
   * Optional: pre-§3 snapshots have no stamp; absent pricingMode reads as
   * SNAPSHOT_PRICE (Decision D). Model only — §10 behaviour is separate.
   */
  ahspDatabaseVersion?: string;
  masterPriceVersion?: string;
  pricingMode?: ProjectPricingMode;
}

export type ItemCalculationStatus = 
  | 'DRAFT'
  | 'CALCULATED'
  | 'PRICE_INCOMPLETE'
  | 'AI_VERIFIED'
  | 'MANUAL_OVERRIDE'
  | 'READY'
  | 'REVIEW_REQUIRED';

export interface AHSPItem {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  regulationSource: string;
  laborComponents: AHSPComponent[];
  materialComponents: AHSPComponent[];
  equipmentComponents: AHSPComponent[];
  /** Null = belum dapat dihitung karena ada harga komponen yang hilang. Bukan 0. */
  totalLabor: number | null;
  /** Null = belum dapat dihitung karena ada harga komponen yang hilang. Bukan 0. */
  totalMaterial: number | null;
  /** Null = belum dapat dihitung karena ada harga komponen yang hilang. Bukan 0. */
  totalEquipment: number | null;
  /** Null = harga item belum tersedia (PRICE_MISSING). Bukan 0. */
  unitPrice: number | null;
  lastUpdated: string;
  isCustom?: boolean;
}

export interface PriceItem {
  id: string;
  code: string;
  name: string;
  category: 'MATERIAL' | 'LABOR' | 'EQUIPMENT';
  subcategory?: string;
  brand?: string;
  minPrice?: number;
  maxPrice?: number;
  specification: string;
  unit: string;
  price: number;
  location: string;
  supplier?: string;
  periodVersion: string;
  lastUpdated: string;
  priceSource: string;
}

export interface ItemComment {
  id: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  timestamp: string;
  isResolved?: boolean;
}

export interface SubItem {
  id: string;
  code: string;
  description: string;
  volume: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
}

export interface RABItem {
  id: string;
  sectionId: string;
  subSectionId?: string;
  itemNumber: string; // e.g. "1.1", "C.1.2"
  wbsNumber?: string;  // e.g. "1.1.2"
  /**
   * S9 (§9, S6-O5) — traceabilitas WBS (aditif, opsional): kode WBS item
   * + tautan node artefak WBS + status asosiasi. Diisi rantai transfer
   * (§6: buildPushPayload → factory → normalizeSections); dibaca kolom
   * M Sheet 2 (wbsTraceText). `wbsMappingStatus` mencerminkan union
   * `WbsMappingStatus` di wbsArtifact.ts (ditulis literal di sini agar
   * types tidak mengimpor modul AI — hindari siklus impor).
   */
  wbsCode?: string;
  wbsNodeId?: string;
  wbsMappingStatus?: 'CONFIRMED' | 'PROVISIONAL' | 'UNMAPPED';
  wbsSuggestedNodeId?: string;
  code: string;
  description: string;
  specification: string;
  volume: number;
  unit: string;
  materialPrice: number;
  laborPrice: number;
  equipmentPrice: number;
  unitPrice: number;
  totalPrice: number; // volume * unitPrice
  weightPercent?: number; // Bobot % terhadap Grand Total
  
  // Scheduling & Kurva S
  startDate?: string;
  endDate?: string;
  duration?: number; // Days

  // Traceability & Origin
  ahspCode?: string;
  ahspId?: string;
  ahspVersion?: string;
  sourceId?: string;
  sourceDocument?: string;
  sourcePage?: number;
  calculationFormula?: string;
  aiConfidence?: number;
  isAssumption?: boolean;
  assumptionNote?: string;
  verificationStatus: VerificationStatus;
  /**
   * P5 FULL REPAIR (K-A6): tanggal verifikasi manual item (ISO), bila
   * pernah dicatat. Belum ada alur yang mengisinya; ekspor menampilkan
   * 'tidak tercatat' bila kosong — JANGAN diisi karangan.
   */
  verificationDate?: string | null;
  /**
   * P5 FULL REPAIR (K-A6): status keputusan user atas item/asumsi ini,
   * bila pernah dicatat. Belum ada alur yang mengisinya.
   */
  userDecisionStatus?: UserDecisionStatus | null;
  originType?: ItemOriginType;
  notes?: string;

  // Pipeline Reconciliation & Canonical ID
  canonicalItemId?: string;
  confidenceBreakdown?: {
    overall: number;
    quantity: number;
    specification: number;
    price: number;
  };
  evidenceDetails?: {
    sourcePages: number[];
    sourceRegion?: string;
    sourceType?: string;
    calculation?: string;
    inputs?: Record<string, number>;
  };
  conflicts?: string[];
  isDuplicateMerged?: boolean;
  mergeCount?: number;

  // Quantity Takeoff & AHSP Snapshot
  takeoffConfig?: TakeoffConfig;
  ahspSnapshot?: AHSPProjectSnapshot;
  calculationStatus?: ItemCalculationStatus;

  // Director Markup & Locks
  directorMarkupPercent?: number;
  directorMarkupNominal?: number;
  finalUnitPrice?: number;
  finalTotalPrice?: number;
  isLocked?: boolean;
  isCellLocked?: {
    volume?: boolean;
    unitPrice?: boolean;
    materialPrice?: boolean;
    laborPrice?: boolean;
    equipmentPrice?: boolean;
    description?: boolean;
  };

  // Comments & Hierarchy
  comments?: ItemComment[];
  subItems?: SubItem[];

  history?: Array<{
    timestamp: string;
    userId: string;
    userName: string;
    field: string;
    oldVal: any;
    newVal: any;
    reason?: string;
  }>;
}

export interface RABSubSection {
  id: string;
  sectionId: string;
  code: string; // e.g. "C.1"
  name: string; // e.g. "Pekerjaan Beton Bertulang"
  subtotal: number;
  items: RABItem[];
}

export interface RABSection {
  id: string;
  code: string; // e.g. "A", "B", "C"
  name: string; // e.g. "PEKERJAAN STRUKTUR"
  floor?: string;
  subtotal: number;
  subSections?: RABSubSection[];
  items: RABItem[];
}

export interface ProjectCostSummary {
  directCost: number;
  overheadPercent: number;
  overheadAmount: number;
  profitPercent: number;
  profitAmount: number;
  contingencyPercent: number;
  contingencyAmount: number;
  directorMarkupPercent: number;
  directorMarkupNominal: number;
  directorMarkupTotal: number;
  showMarkupToEditor: boolean;
  showMarkupToClient: boolean;
  subtotalBeforeTax: number;
  taxPercent: number;
  taxAmount: number;
  /** Kebijakan pajak opt-in (owner 2026-10-27): PPN/PPh hanya dihitung
   * bila flag-nya true; default false. Flag ini ikut tersimpan di
   * ringkasan agar recalculate berikutnya mempertahankannya. */
  ppnEnabled?: boolean;
  pphEnabled?: boolean;
  pphPercent?: number;
  pphAmount?: number;
  grandTotal: number;
  costPerM2: number;
  /** Phase 2: items excluded from totals because their price is unresolved. */
  unresolvedItems?: number;
  unresolvedItemIds?: string[];
}

export interface KurvaSDataPoint {
  weekIndex: number;
  weekLabel: string;
  startDate: string;
  endDate: string;
  plannedWeeklyPercent: number;
  cumulativePlannedPercent: number;
  plannedWeeklyCost: number;
  cumulativePlannedCost: number;
  actualProgressPercent?: number;
}

export interface ProjectVersion {
  id: string;
  versionNumber: string;
  createdAt: string;
  createdBy: string;
  creatorName: string;
  status: ProjectStatus;
  notes: string;
  summary: ProjectCostSummary;
  totalItems: number;
  snapshotData?: string;
}

export interface SpreadsheetLayoutConfig {
  columnWidths: Record<string, number>;
  hiddenColumns: Record<string, boolean>;
  frozenColumns: number; // 0, 1, 3
  rowDensity: 'COMPACT' | 'NORMAL' | 'LARGE';
  zoomLevel: number; // 75, 90, 100, 110, 125
}

export interface Project {
  id: string;
  projectNumber?: string;
  name: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  location?: string;
  region?: IndonesianRegion;
  buildingType?: BuildingType;
  landArea?: number;
  buildingArea?: number;
  floorCount?: number;
  year?: number;
  startDate?: string;
  targetDate?: string;
  estimatorId?: string;
  estimatorName?: string;
  reviewerId?: string;
  reviewerName?: string;
  status: ProjectStatus;
  currentVersion?: string;
  /**
   * D-43 (Batch A, 2026-11-14) — penunjuk versi estimasi AKTIF proyek ini
   * (id EstimateVersion yang snapshot-nya sama dengan state RAB saat ini).
   * Ditulis saat revisi dibuat (revisi baru menjadi aktif) dan saat
   * aktivasi/restore berhasil. Absen (proyek lama / belum ada revisi) =
   * versi aktif efektif adalah baseline (bila belum ada versi tersimpan)
   * atau versi terakhir (bila sudah ada) — lihat
   * `activeEstimateVersionId` di ProjectContext.
   */
  activeEstimateVersionId?: string | null;
  /**
   * MASTER PRICING §10 (a) / D5 — the project's pricing policy.
   * - `LIVE_MASTER_PRICE`: the project resolves current master prices
   *   (default for NEW projects, stamped by `createProject`).
   * - `SNAPSHOT_PRICE`: the project keeps its frozen prices; global
   *   updates never move it except through explicit adoption (§10 (d)).
   * - `PROJECT_OVERRIDE`: project-specific override prices win per
   *   component; the rest follows the pinned snapshot (§10 (e)).
   * Absent (legacy project) reads as SNAPSHOT_PRICE (Decision D —
   * `resolveEffectiveProjectPricingMode`); never assigned LIVE by a
   * reader. Written by §10's `setProjectPricingMode` (+ §11 UI);
   * `ProjectContext.createProject` stamps LIVE for new projects.
   */
  pricingMode?: ProjectPricingMode;
  notes?: string;
  companyId?: string;
  coverImage?: string;

  // Konfigurasi pajak tingkat proyek (kebijakan opt-in owner 2026-10-27).
  // Ditulis oleh Pengaturan Estimasi dan dibaca recalculateProjectSummary;
  // sebelumnya hanya diakses lewat cast `(p as any)` — kini terdeklarasi.
  ppnEnabled?: boolean;
  ppnPercent?: number;
  /** W4 penutupan audit (2026-12-01): PPh opt-in sejajar PPN —
   * resolver (projectCostConfig) sudah membaca field ini di level
   * proyek; tanpa deklarasi tipe, salinan duplikat proyek gagal tsc. */
  pphEnabled?: boolean;
  pphPercent?: number;

  // Konfigurasi biaya tingkat proyek: field inilah "konfigurasi" menurut
  // penyelarasan owner 2026-10-27 (nilai di costSummary hanyalah default
  // pembuatan). Mesin kanonis membaca field ini; overhead tanpa field
  // jatuh ke fallback 10. Juga sebelumnya hanya diakses via cast.
  overheadPercent?: number;
  profitPercent?: number;

  // Government & Standard Template Engine Snapshot
  institution?: string;           // e.g. "Kementerian PUPR", "Dinas PU Daerah", "Swasta"
  directorate?: string;           // e.g. "Bina Marga", "Cipta Karya", "Sumber Daya Air"
  projectTypeDomain?: string;     // e.g. "Jalan", "Jembatan", "Gedung", "Perumahan", "Irigasi", "Bendung"
  templateId?: string;            // e.g. "PUPR-BM-JALAN-01"
  templateVersion?: string;       // e.g. "1.0"
  templateSnapshot?: any;         // Frozen immutable copy of the template at project creation
  ahspVersion?: string;           // e.g. "Permen PUPR No. 1/2022"
  priceDatabaseVersion?: string;  // e.g. "2026 Q1 - Wilayah"
  formulaVersion?: string;        // e.g. "1.0"
  contractType?: string;          // e.g. "Harga Satuan (Unit Price)", "Lump Sum"
  fundingSource?: string;         // e.g. "APBN", "APBD", "Swasta"
  ownerName?: string;             // Nama Pemilik / PPK
  consultantName?: string;        // Nama Konsultan Supervisi
  contractorName?: string;        // Nama Kontraktor Pelaksana
  budgetYear?: number;            // Tahun Anggaran
  /**
   * D-85 (Batch G2): anggaran perkiraan yang diisi user saat membuat
   * proyek (input "Estimasi Anggaran" di CreateProjectModal). BUKAN
   * total RAB terhitung — tidak pernah dibaca sebagai NILAI ESTIMASI
   * (daftar proyek memakai total kanonis dari item RAB). Disimpan agar
   * input user tidak hilang; tampilan anggaran adalah pekerjaan terpisah.
   */
  estimatedBudget?: number;       // Anggaran perkiraan saat pembuatan (bukan total RAB)
  province?: string;              // Provinsi
  cityRegency?: string;           // Kabupaten / Kota
  district?: string;              // Kecamatan (dari database wilayah, lib data/wilayah)
  village?: string;               // Desa / Kelurahan (dari database wilayah)
  provinceCode?: string;          // Kode Kemendagri provinsi (mis. "35")
  regencyCode?: string;           // Kode Kemendagri kabupaten/kota (mis. "35.13")
  districtCode?: string;          // Kode Kemendagri kecamatan (mis. "35.13.14")
  villageCode?: string;           // Kode Kemendagri desa/kelurahan

  sections: RABSection[];
  costSummary: ProjectCostSummary;
  kurvaSData?: KurvaSDataPoint[];
  /** Tugas jadwal terlampir khusus payload ekspor (sumber kanonis tetap store jadwal konteks). */
  scheduleTasks?: ScheduleTask[];
  documents?: ProjectDocument[];
  detections?: AIDetectionItem[];
  versions?: ProjectVersion[];
  members?: ProjectMember[];
  notesList?: ProjectNote[];
  /**
   * Nama-nama kelompok WBS yang diketik manual oleh user lewat tombol
   * "Tambah Kelompok" di spreadsheet. Kelompok di spreadsheet selama ini
   * hanya turunan dari item (sectionName/category), sehingga kelompok
   * kosong tidak bisa ada — daftar ini membuat header kelompok kosong
   * tetap tampil (dengan tombol + tambah item di dalamnya) dan bertahan
   * lewat penyimpanan proyek. Bukan data AHSP, bukan harga.
   */
  customWbsGroups?: string[];
  shareToken?: string;
  sharePermission?: 'VIEW_ONLY' | 'CAN_COMMENT' | 'CAN_EDIT';
  isShareActive?: boolean;
  /** F1a: true hanya untuk proyek contoh bawaan (seed demo) — data contoh
   * tidak boleh menyamar sebagai proyek nyata pengguna. */
  isDemo?: boolean;
  layoutConfig?: SpreadsheetLayoutConfig;
  isArchived?: boolean;
  archivedAt?: string;
  createdAt: string;
  updatedAt?: string;

  // Project Creation & Lifecycle Contract
  creationMethod?: 'magic_ai' | 'manual' | 'volume_calculation' | 'template' | 'magic_ai_dashboard' | 'ded_ai';
  initialPrompt?: string;
  currentPrompt?: string;
  projectType?: string;
  parameters?: Record<string, any>;
  assumptions?: Record<string, any>;

  // Backwards Compatibility Fields
  client?: string;
  progress?: number;
  totalRab?: number;
  itemsCount?: number;
  type?: any;
}

export type NoteStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_REVIEW' | 'RESOLVED' | 'CLOSED';
export type NotePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface NoteAttachment {
  id: string;
  fileName: string;
  fileUrl: string;
  fileType: string;
  fileSizeFormatted: string;
  uploadedAt?: string;
}

export interface NoteComment {
  id: string;
  noteId: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  authorAvatar?: string;
  content: string;
  createdAt: string;
  attachments?: NoteAttachment[];
}

export interface NoteAISuggestion {
  id: string;
  noteId: string;
  analysisText: string;
  targetSectionId?: string;
  targetItemId?: string;
  targetItemName?: string;
  suggestedChanges: {
    field: string;
    label: string;
    oldValue: any;
    newValue: any;
  }[];
  estimatedCostDelta?: number;
  status: 'PENDING' | 'APPLIED' | 'REJECTED';
}

export interface ProjectNote {
  id: string;
  projectId: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  authorAvatar?: string;
  title: string;
  content: string;
  status: NoteStatus;
  priority: NotePriority;
  assignedToId?: string;
  assignedToName?: string;
  assignedToRole?: UserRole;
  relatedSectionId?: string;
  relatedItemId?: string;
  relatedItemName?: string;
  relatedWbsNumber?: string;
  relatedAhspCode?: string;
  attachments?: NoteAttachment[];
  comments?: NoteComment[];
  aiSuggestion?: NoteAISuggestion;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface ProjectMember {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  role: UserRole;
  avatar?: string;
  assignedAt: string;
  permissions?: string[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 
    | 'NOTE_NEW' 
    | 'NOTE_REPLY' 
    | 'REVIEW_SUBMITTED' 
    | 'REVISION_REQUESTED' 
    | 'PROJECT_APPROVED' 
    | 'PROJECT_ASSIGNED' 
    | 'CLIENT_CHANGE_REQUESTED'
    | 'SYSTEM';
  projectId?: string;
  projectName?: string;
  noteId?: string;
  itemId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  projectId?: string;
  projectName?: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  action: 
    | 'LOGIN'
    | 'LOGOUT'
    | 'PROJECT_CREATE'
    | 'PROJECT_UPDATE'
    | 'PROJECT_DELETE'
    | 'PROJECT_ARCHIVE'
    | 'PROJECT_UNARCHIVE'
    | 'DOCUMENT_UPLOAD'
    | 'AI_TAKEOFF_GENERATE'
    | 'ITEM_ADD'
    | 'ITEM_EDIT'
    | 'ITEM_DELETE'
    | 'VOLUME_CHANGE'
    | 'PRICE_CHANGE'
    | 'AHSP_MODIFY'
    | 'DIRECTOR_MARKUP'
    | 'DIRECTOR_APPROVE'
    | 'DIRECTOR_REJECT'
    | 'SUBMIT_FOR_REVIEW'
    | 'VERSION_CREATE'
    | 'EXPORT_EXCEL'
    | 'EXPORT_PDF'
    | 'SHARE_LINK_GENERATE'
    | 'PERMISSION_CHANGE';
  details: string;
  timestamp: string;
  ipAddress: string;
  oldValue?: string;
  newValue?: string;
}

export interface AIValidationRuleResult {
  id: string;
  ruleCode: string;
  severity: 'RED' | 'YELLOW' | 'GREEN';
  title: string;
  description: string;
  affectedItemIds: string[];
  recommendation: string;
  autoFixAvailable: boolean;
}

export interface RegulationStandard {
  id: string;
  code: string;
  name: string;
  institution: string;
  year: number;
  effectiveDate: string;
  status: 'ACTIVE' | 'SUPERSEDED' | 'DRAFT';
  description: string;
  totalAHSPTemplates: number;
  version: string;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  referencedItemIds?: string[];
  suggestedAction?: {
    label: string;
    actionType: string;
    payload: any;
  };
}

// Volume Calculator & Quantity Takeoff Architecture Types
export type VolumeSourceType = 'CALCULATOR' | 'MANUAL' | 'MANUAL_OVERRIDE' | 'IMPORT' | 'AI_GENERATED';

export interface CalculationRun {
  id: string; // e.g. "CALC-2026-000001"
  projectId: string;
  calculatorId: string; // e.g. "BOWPLANK"
  formulaVersion: string; // e.g. "1.0"
  inputSnapshot: Record<string, number | string>;
  normalizedInputSnapshot: Record<string, number>;
  resultSnapshot: {
    primaryQuantity: number;
    unit: string;
    breakdown: Record<string, number>;
    materials?: Array<{ name: string; quantity: number; unit: string; coefficient?: number }>;
    labor?: Array<{ name: string; quantity: number; unit: string; coefficient?: number }>;
    equipment?: Array<{ name: string; quantity: number; unit: string; coefficient?: number }>;
    notes?: string;
  };
  notes?: string;
  createdBy: string;
  createdAt: string;
  version: number;
  parentRunId?: string;
}

export type QTOSourceType = 'CALCULATOR' | 'MANUAL' | 'AI' | 'IMPORT';
export type QTOItemStatus = 'DRAFT' | 'CALCULATED' | 'VERIFIED' | 'MANUAL' | 'AI_GENERATED' | 'SYNCED_TO_RAB';

export interface QTOItem {
  id: string; // e.g. "QTO-2026-000001"
  projectId: string;
  calculationRunId?: string;
  calculatorId?: string;
  formulaId?: string;
  formulaVersion?: string;
  kode: string; // e.g. "QTO.01.BOWPLANK"
  uraian: string; // e.g. "Pekerjaan Bowplank & Pengukuran"
  quantity: number;
  unit: string;
  /**
   * D-67 (Batch A, 2026-11-14) — harga tersimpan dari kalkulator pada saat
   * item dibuat / dihitung ulang. Sebelumnya QTOItem TIDAK punya field
   * harga sama sekali, sehingga sinkronisasi rekap → RAB tidak pernah bisa
   * membawa harga kalkulator dan selalu jatuh ke sentinel Rp0
   * (PRICE_UNRESOLVED). Field-field ini HANYA diisi bila rincian harga
   * kalkulator lengkap (tidak parsial) — rincian parsial TIDAK PERNAH
   * disimpan sebagai harga (harga satuan dari total parsial adalah angka
   * semu). Item lama (tanpa field ini) diperlakukan sebagai "belum
   * memiliki harga", sama seperti perilaku sebelumnya.
   */
  /** Harga satuan tersimpan (Rp per `priceUnit`). null/undefined = belum ada harga — BUKAN Rp0. */
  unitPrice?: number | null;
  /** Total biaya kalkulator yang menjadi dasar unitPrice (unitPrice × quantity pada saat disimpan). */
  totalCost?: number | null;
  /** Status harga tersimpan: RESOLVED (semua komponen dari sumber nyata) atau ESTIMATED (ada baris estimasi kalkulator) / MANUAL. */
  priceStatus?: PriceStatus;
  /** Satuan yang dipakai unitPrice tersimpan — wajib cocok dengan `unit` saat transfer, bila tidak cocok transfer ditolak. */
  priceUnit?: string;
  /** Jejak dasar harga tersimpan (mis. "Grand total kalkulator Rp2.872.250 / 42,4 m") — diteruskan ke catatan item RAB saat sinkronisasi. */
  priceNotes?: string;
  /** Peringatan provenance harga (lintas-wilayah, INDEX_ONLY, dst.) dari kalkulator — diteruskan ke item RAB saat sinkronisasi. */
  priceValidationWarnings?: string[];
  parameterSnapshot?: Record<string, any>;
  formulaSnapshot?: string;
  status: QTOItemStatus;
  source?: QTOSourceType;
  category?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QTOItemRABMapping {
  id: string;
  projectId: string;
  qtoItemId: string;
  rabItemId: string;
  quantitySource: VolumeSourceType;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleTask {
  id: string;
  projectId: string;
  rabItemId?: string;
  name: string;
  category: string;
  weightPercent: number; // e.g. 14.5%
  startDate: string; // e.g. "2026-09-01" or "Minggu 1"
  endDate: string;   // e.g. "2026-09-28" or "Minggu 4"
  startWeek: number; // 1..12
  endWeek: number;   // 1..12
  durationWeeks: number;
  actualProgressPercent: number; // 0..100
  status: 'PENDING' | 'ON_TRACK' | 'DELAYED' | 'COMPLETED';
}

export interface ProjectPriceOverride {
  id: string;
  projectId: string;
  resourceCode: string;
  resourceName: string;
  category: 'MATERIAL' | 'LABOR' | 'EQUIPMENT';
  unit: string;
  masterPrice: number;
  projectPrice: number;
  isOverridden: boolean;
  lastUpdated: string;
  notes?: string;
}

export interface ProjectVersionSnapshot {
  id: string;
  versionNumber: number;
  projectId: string;
  timestamp: string;
  description: string;
  totalRab: number;
  totalDirectCost: number;
  itemsCount: number;
  qtoCount: number;
}

export interface ManualOverrideAudit {
  userId: string;
  userName?: string;
  timestamp: string;
  reason: string;
  previousCalculationRunId?: string;
  previousVolume: number;
  newVolume: number;
}

export interface WorkItemAuditEntry {
  id: string;
  timestamp: string;
  author: string;
  action: string;
  previousUnitPrice: number;
  newUnitPrice: number;
  previousAmount: number;
  newAmount: number;
  notes?: string;
  changes?: Array<{
    field: string;
    oldValue: any;
    newValue: any;
  }>;
}

// Backwards Compatibility Aliases
/**
 * W7 (§7/S3-6 + G7, Universal Construction Intelligence 2026-11-22) —
 * trace QTO terstruktur per item chat, mengikuti pola
 * `GeneratedWorkItemResult` parametric engine (`formula` /
 * `formulaInputs`). Ditulis `generateDefaultItemsFromComponents`
 * (rabTemplateService) saat generate; `formulaInputs` adalah snapshot
 * nilai parameter yang DIRUJUK rumus (bukan seluruh context).
 * `sourceComponentId` adalah join key stabil item↔komponen template —
 * pengganti tautan berbasis nama di `computeVolumeBasis` /
 * `traceItemSpecs` (G7; konsumsi oleh W4). Aditif & opsional; item
 * lama tanpa trace tetap valid.
 */
export interface ChatQtoTrace {
  /** Rumus template yang dipakai (calculationRule komponen); null bila komponen tanpa rule. */
  formula: string | null;
  /** Nilai parameter yang dirujuk rumus (nama → nilai saat evaluasi). */
  formulaInputs: Record<string, number | string>;
  /** Sumber volume — 'CALCULATOR' (evaluasi deterministik rule template, bukan karangan AI). */
  volumeSource: VolumeSourceType;
  /** ID komponen template sumber (stabil terhadap rename komponen). */
  sourceComponentId: string;
}

export interface RabItem {
  id: string;
  no: number;
  code: string;
  category: string;
  sectionName?: string;
  description: string;
  volume: number;
  unit: string;
  materialPrice?: number;
  laborPrice?: number;
  equipmentPrice?: number;
/** Phase 2J: null = price not yet available (not Rp0). */
  unitPrice: number | null;
  /** Phase 2J: null = amount not yet calculable (price null). */
  amount: number | null;
  totalPrice?: number | null;
  /** Phase 2: explicit price status. Absent (legacy items) => treated as resolved. */
  priceStatus?: PriceStatus;
  /**
   * Master Repair Fase 9 (2026-11-06): item yang harga satuannya berasal
   * dari rincian komponen yang TIDAK lengkap wajib membawa tanda ini —
   * status parsial tidak boleh hilang saat item disimpan/dibuka kembali.
   */
  isPartial?: boolean;
  /** Jumlah komponen kalkulator yang belum berharga saat sinkronisasi. */
  unresolvedComponentCount?: number;
  /** Peringatan validasi harga yang menyertai item parsial. */
  priceValidationWarnings?: string[];
  itemNumber?: string;
  wbsCode?: string;
  /**
   * S9 (§9, S6-O5) — traceabilitas WBS (aditif, opsional): tautan node
   * artefak WBS + status asosiasi + saran node heuristik. Diteruskan
   * factory (RabItemInput) → normalizeSections → snapshot → kolom M
   * Sheet 2. `wbsMappingStatus` mencerminkan union `WbsMappingStatus`
   * di wbsArtifact.ts (ditulis literal di sini agar types tidak
   * mengimpor modul AI — hindari siklus impor).
   */
  wbsNodeId?: string;
  wbsMappingStatus?: 'CONFIRMED' | 'PROVISIONAL' | 'UNMAPPED';
  wbsSuggestedNodeId?: string;
  status?: string;
  ahspCode?: string;
  isAiSuggested?: boolean;
  projectId?: string;
  /**
   * P6 FULL REPAIR (E, 2026-11-13) — cermin field K-A6 P5 di `RABItem`
   * (pencatatan keputusan review): tanggal verifikasi harga eksplisit
   * (ISO, HANYA dari aksi verifikasi eksplisit user — bukan dari edit
   * biasa) + status keputusan user atas asumsi item ini. Aditif &
   * opsional; diisi alur review draft (`draftReview.ts`), dibawa
   * `buildPushPayload` ke Spreadsheet. Catatan rantai hilir: factory
   * `createRabItemRecord` (allowlist) + `normalizeSections` belum
   * meneruskan kedua field ini ke `RABItem` ekspor — sampai keduanya
   * dikabel, Sheet 5 ekspor tetap menampilkan 'tidak tercatat'
   * (temuan terbuka P6-O1).
   */
  verificationDate?: string | null;
  userDecisionStatus?: UserDecisionStatus | null;
  volumeSource?: VolumeSourceType;
  qtoItemId?: string;
  calculationRunId?: string;
  calculatorId?: string;
  /**
   * S9 (§9, S4-O1 — koreksi premis: `RABItem` SUDAH mendeklarasikan
   * field ini sejak HEAD; yang belum adalah `RabItem` ini). Rumus
   * kuantitas item (mis. '10 × 0.15 × 0.3'), mengalir finalizeMapping
   * → factory (createRabItemRecord) → normalizeSections → Sheet 4
   * ekspor. Aditif opsional; deklarasi ini juga menutup celah tipe
   * laten factory (itemData.calculationFormula dibaca S4 tanpa field
   * ini di tipe). Tanpa rumus = field absen (Sheet 4 'Tidak tersedia',
   * tanpa karangan).
   */
  calculationFormula?: string;
  /**
   * W7 (§7/S3-6 + G7, 2026-11-22) — ID komponen template sumber item
   * ini (stabil terhadap rename; join key untuk `computeVolumeBasis` /
   * `traceItemSpecs`, menggantikan pencocokan `c.name ===
   * item.description`). Diisi generator template; item donor/revisi /
   * manual tidak membawanya (absen = tidak tertaut komponen).
   */
  sourceComponentId?: string;
  /**
   * W7 (§7/S3-6, 2026-11-22) — trace QTO terstruktur per item chat
   * (`ChatQtoTrace`): rumus + input rumus + sumber volume + ID
   * komponen. Diisi generator template; absen pada item lama/manual.
   * BELUM diteruskan factory ke `RABItem` ekspor (S3-15, W9).
   */
  qtoTrace?: ChatQtoTrace;
  verificationStatus?: VerificationStatus;
  manualOverrideAudit?: ManualOverrideAudit;
  ahspSnapshot?: AHSPProjectSnapshot;
  overheadPercent?: number;
  profitPercent?: number;
  otherComponentsPercent?: number;
  auditTrail?: WorkItemAuditEntry[];
  notes?: string;
  /**
   * Price Fallback Layer: source kind for the resolved price.
   * 'USER_MANUAL' (DED DUAL MODE §8, G-PV-3, 2026-11-13 — aditif):
   * harga dimasukkan pengguna secara manual; sejajar 'USER_MANUAL' yang
   * sudah ada di DedPriceSourceKind (ded-ai-estimate/types.ts). Sebelum
   * anggota ini ada, harga manual finalisasi DED mendarat tanpa kind
   * (finalizeMapping.ts) — kini berkind jujur. BUKAN bukti resolved
   * (hasResolvedPriceEvidence hanya mengakui OFFICIAL_AHSP /
   * MARKET_REFERENCE); ekspor mengemberkannya sebagai manual lewat
   * priceStatus PRICE_MANUAL (priceIntegrity.bucketOf).
   */
  /**
   * 'CUSTOM_COMPOSED' (W8, S3-12, 2026-11-22 — aditif): harga dirakit
   * dari komponen sendiri (komposer `composeCustomAhspPrice` di
   * rabTemplateService) — tiap komponen ter-resolve di master harga 2026
   * via `priceResolver2026.resolveResourcePrice`; harga = jumlah biaya
   * langsung komponen (basis DIRECT_COST, tanpa O&P). BUKAN bukti resolved
   * (hasResolvedPriceEvidence hanya mengakui OFFICIAL_AHSP /
   * MARKET_REFERENCE) — di transfer turun ke PRICE_ESTIMATED; di
   * totalsFromItems masuk ember database. Komposisi PARTIAL tidak pernah
   * menghasilkan harga (fail-closed, seperti aturan kanonis DED).
   */
  priceSourceKind?: 'OFFICIAL_AHSP' | 'MARKET_REFERENCE' | 'EZRAB_ASSUMPTION' | 'UNRESOLVED' | 'USER_MANUAL' | 'CUSTOM_COMPOSED';
  /** Human-readable source label. */
  priceSourceLabel?: string;
  /** Explanation of price provenance (e.g. assumption ID, basis). */
  priceSourceExplanation?: string;
  /**
   * Basis biaya harga satuan — SATU-SATUNYA penentu pengecualian O&P
   * (§17.1 opsi b, Gelombang 2 2026-11-13). 'HSP' = harga SUDAH Harga
   * Satuan Pekerjaan/DHSP (mengandung overhead & profit SE DJBK
   * No. 47/SE/Dk/2026; hanya gerbang resmi template yang menghasilkan
   * basis ini) — O&P rekap tidak dikenakan lagi. 'DIRECT_COST' = harga
   * adalah Biaya Langsung D = A+B+C (gerbang kanonis DED, QTO, chat
   * add_item, generator Premium Demo) — O&P rekap tetap berlaku.
   * Absen = basis tidak terbukti → fail-closed, O&P tetap ditagih.
   * BERBEDA dari `priceBasis` rantai spek (label ketertelusuran, bukan
   * basis biaya) — namanya sengaja dibedakan.
   */
  priceCostBasis?: 'HSP' | 'DIRECT_COST';
  /** Katalog 180: status pemetaan AHSP terhadap katalog kanonis 2026 (diisi generator template). */
  ahspMappingStatus?: 'VERIFIED' | 'MAPPED_UNPRICED' | 'UNIT_MISMATCH' | 'NEEDS_MAPPING' | 'NOT_APPLICABLE';
  /** Katalog 180: nama sumber harga — dokumen resmi (OFFICIAL_AHSP) atau pemasok katalog material (MARKET_REFERENCE); null bila tak tercatat. */
  priceSourceName?: string | null;
  /**
   * Katalog 180 (Final Fix): metadata sumber harga pasar dari katalog
   * material — null bila tak tercatat. Cabang seed template (comp.unitPrice)
   * dan cabang resmi TIDAK punya metadata ini dan tetap null (tidak dikarang).
   */
  priceSourceSupplier?: string | null;
  priceSourceDate?: string | null;
  priceSourceRegion?: string | null;
  /**
   * AHSP identity safety (audit 2026-10-18). Set by rabItemFactory when
   * ahspCode is present. 'UNSAFE' = parsing fragment / artefak / identitas
   * ambigu — item tidak boleh diperlakukan sebagai AHSP valid.
   * undefined = bukan item AHSP atau belum diperiksa (backward compat).
   */
  ahspIdentityStatus?: 'SAFE' | 'UNSAFE';
  /** Alasan ketidakamanan identitas (bila UNSAFE). */
  ahspIdentityReason?: string;
}

export interface AhspResource {
  id: string;
  code: string;
  name: string;
  type: 'material' | 'labor' | 'equipment';
  unit: string;
  coefficient: number;
  unitPrice: number;
  subtotal: number;
}

export interface AhspItem {
  id: string;
  code: string;
  category: string;
  description: string;
  unit: string;
  unitPrice: number;
  source: string;
  year: number;
  resources: AhspResource[];
}

export interface ProjectStatistics {
  totalProjects: number;
  activeProjects: number;
  totalEstimationValue: number;
  ahspMatchedRate: number;
  averageCalculationTime: string;
}

export type WorkItemStatus =
  | 'DRAFT'
  | 'BELUM_DIHITUNG'
  | 'TERHITUNG'
  | 'AHSP_BELUM_TERHUBUNG'
  | 'AHSP_TERHUBUNG'
  | 'MASUK_QTO'
  | 'MASUK_RAB'
  | 'LENGKAP';

export interface WorkItem {
  id: string;
  projectId: string;
  code: string;
  category: string;
  categoryNumber: number;
  name: string;
  source: 'CALCULATOR' | 'MANUAL' | 'AI' | 'IMPORT';
  calculatorId?: string;
  calculationRunId?: string;
  volume: number;
  unit: string;
  ahspCode?: string;
  ahspDescription?: string;
  ahspId?: string;
  materialPrice: number;
  laborPrice: number;
  equipmentPrice: number;
  unitPrice: number;
  totalAmount: number;
  status: WorkItemStatus;
  qtoItemId?: string;
  rabItemId?: string;
  parameterSnapshot?: Record<string, any>;
  ahspSnapshot?: AHSPProjectSnapshot;
  overheadPercent?: number;
  profitPercent?: number;
  otherComponentsPercent?: number;
  auditTrail?: WorkItemAuditEntry[];
  notes?: string;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AiChangeActionType =
  | 'ADD'
  | 'UPDATE'
  | 'DELETE'
  | 'REPLACE'
  | 'BULK_UPDATE'
  | 'PRICE_UPDATE'
  | 'AHSP_UPDATE';

export interface AiChangeAffectedRecord {
  id: string;
  code: string;
  description: string;
  category?: string;
  type: 'WORK_ITEM' | 'AHSP' | 'RESOURCE';
  before: {
    volume?: number;
    unit?: string;
    unitPrice?: number;
    amount?: number;
    spec?: string;
    coefficient?: number;
  };
  after: {
    volume?: number;
    unit?: string;
    unitPrice?: number;
    amount?: number;
    spec?: string;
    coefficient?: number;
  };
  deltaAmount?: number;
  deltaPercent?: number;
}

export interface AiChangeProposalData {
  id: string;
  actionType: AiChangeActionType;
  title: string;
  reason: string;
  confidence?: number;
  sourceContext?: string;
  isHighImpact?: boolean;
  affectedWorkItemsCount: number;
  affectedAhspCount: number;
  affectedResourcesCount: number;
  affectedRecords: AiChangeAffectedRecord[];
  currentTotalRab: number;
  proposedTotalRab: number;
  deltaAmount: number;
  deltaPercent: number;
  itemPayload?: Partial<RabItem>;
  bulkAdjustPercent?: number;
  replacementTarget?: { from: string; to: string };
  status: 'PENDING' | 'APPLIED' | 'DISCARDED';
  timestamp: string;
}

export interface EstimateVersion {
  id: string;
  projectId: string;
  versionNumber: string;
  label: string;
  timestamp: string;
  author: string;
  description: string;
  revisionNotes?: string;
  costBefore: number;
  costAfter: number;
  difference: number;
  percentageDiff: number;
  rabItemsSnapshot: RabItem[];
  itemsCount: number;
  isBaseline?: boolean;
  /**
   * MASTER PRICING §3 (I-11) — source versions the frozen RAB values were
   * computed against + the pricing mode in force. Versions are immutable
   * snapshots, so new versions default to pricingMode SNAPSHOT_PRICE
   * (Decision D). Optional: versions written before §3 have no stamp.
   * Model only — §10 adoption behaviour is separate.
   */
  ahspDatabaseVersion?: string;
  masterPriceVersion?: string;
  pricingMode?: ProjectPricingMode;
  /**
   * MASTER PRICING §13 (#4) — per-component frozen prices captured
   * at pin/adoption time (see ProjectPriceSnapshotMap). Absent on
   * versions written before the capture exists (capture at adoption
   * approval is §14 work) — QTO SNAPSHOT mode falls through to live
   * resolution with a labelled note until then. NEVER derived from
   * rabItemsSnapshot (per-item totals cannot be decomposed into
   * per-component prices).
   */
  componentPriceSnapshot?: ProjectPriceSnapshotMap | null;
}

export interface VersionDiffItem {
  id: string;
  code: string;
  description: string;
  category: string;
  status: 'ADDED' | 'REMOVED' | 'QTY_CHANGED' | 'PRICE_CHANGED' | 'AHSP_CHANGED' | 'UNCHANGED';
  baseVolume?: number;
  targetVolume?: number;
  // (Phase 2J: null = harga belum tersedia, bukan Rp0.)
  baseUnitPrice?: number | null;
  targetUnitPrice?: number | null;
  baseAmount?: number | null;
  targetAmount?: number | null;
  deltaAmount: number;
  deltaPercent: number;
  notes?: string;
}

export interface EstimateScenario {
  id: string;
  projectId: string;
  code: 'BASELINE' | 'SCENARIO_A' | 'SCENARIO_B' | 'SCENARIO_C';
  name: string;
  description: string;
  targetObjective: string;
  isBaseline: boolean;
  overheadPercent: number;
  profitPercent: number;
  items: RabItem[];
  totalDirectCost: number;
  totalRab: number;
  differenceFromBaseline: number;
  percentageFromBaseline: number;
  updatedAt: string;
}

export * from './magicAiLaunch';
export * from '../domain/ded/dedPipelineTypes';

