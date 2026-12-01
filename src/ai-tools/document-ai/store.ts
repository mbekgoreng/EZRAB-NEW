/**
 * AI DOKUMEN — Store (src/ai-tools/document-ai/store.ts)
 *
 * Persistensi client-side (localStorage) untuk library dokumen, riwayat
 * analisis, dan draf. JUJUR: ini bukan backend — data hanya di browser ini,
 * bukan isolasi multi-user server. Jangan diklaim sebagai storage resmi.
 */

export type DocStatus = 'ready' | 'processing' | 'failed' | 'needs_review';

export interface DocRecord {
  id: string;
  fileName: string;
  kind: 'pdf' | 'docx' | 'xlsx' | 'text' | 'unknown';
  sizeBytes: number;
  projectId?: string;
  projectName?: string;
  /** Teks terekstrak (dengan marker [Halaman N] untuk PDF). */
  text: string;
  pages?: number;
  charCount: number;
  status: DocStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  role: 'user' | 'ai';
  text: string;
  at: number;
}

export interface HistoryEntry {
  id: string;
  type: 'summary' | 'qa' | 'extract' | 'compare' | 'checklist' | 'draft';
  docIds: string[];
  docNames: string[];
  title: string;
  /** Ringkasan hasil (bukan seluruh teks) agar storage ringan. */
  resultPreview: string;
  /** Hasil lengkap. */
  resultFull: string;
  chat?: ChatMessage[];
  at: number;
}

/** Status dokumen AI Document (Fase B5). 'reviewed' = nilai lama, diperlakukan sama dengan 'review'. */
export type DocDraftStatus = 'draft' | 'editing' | 'review' | 'reviewed' | 'final' | 'archived';

/** Label status untuk UI (Indonesia). */
export function docStatusLabel(s: DocDraftStatus | string): string {
  switch (s) {
    case 'editing': return 'Sedang Disunting';
    case 'review': case 'reviewed': return 'Siap Ditinjau';
    case 'final': return 'Final';
    case 'archived': return 'Diarsipkan';
    default: return 'Draft';
  }
}

/** Satu versi isi draf pada riwayat versi (Document Studio). */
export interface DraftVersion {
  id: string;
  content: string;
  contentFormat?: 'plain' | 'html';
  createdAt: number;
  origin: 'generate' | 'revise' | 'manual' | 'restore' | 'enhance';
  note?: string;
}

export interface DraftRecord {
  id: string;
  templateId: string;
  templateName: string;
  title: string;
  content: string;
  /** 'plain' (draf lama) atau 'html' (editor rich text). Tanpa field = 'plain'. */
  contentFormat?: 'plain' | 'html';
  /** Versi isi sebelumnya (saat buat ulang AI) agar bisa dipulihkan. */
  previousContent?: string;
  previousFormat?: 'plain' | 'html';
  projectId?: string;
  projectName?: string;
  status: DocDraftStatus;
  createdAt: number;
  updatedAt: number;
  /* --- Document Studio (aditif; draf lama tanpa field ini tetap terbaca) --- */
  /** Riwayat versi isi (maks 20, tertua dibuang). */
  versions?: DraftVersion[];
  /** Snapshot konteks ber-provenance yang dipakai saat generate. */
  contextSnapshot?: import('./types').ContextField[];
  /** Label model yang menghasilkan draf (bila diketahui dari provider). */
  modelLabel?: string;
  /** Versi system prompt DRAFT yang dipakai (lihat prompt.ts DRAFT_PROMPT_VERSION). */
  promptVersion?: string;
  /* --- Polish (aditif; draf lama tanpa field ini tetap terbaca) --- */
  /** Profil perusahaan yang kopnya dipakai draf ini (null = pakai default). */
  companyProfileId?: string | null;
  /** Nama penyetuju — diisi HANYA lewat tindakan persetujuan eksplisit (approveDraft). */
  approvedBy?: string;
  /** Waktu persetujuan (epoch ms), pasangan approvedBy. */
  approvedAt?: number;
  /** Status temuan review per ID temuan — persisten lintas sesi (panel review). */
  findingStatuses?: Record<string, 'open' | 'fixed' | 'ignored' | 'checked'>;
  /* --- Terjemahan (F8, aditif; hanya ada pada draf hasil terjemahan) --- */
  /** ID draf sumber tempat draf terjemahan ini berasal. */
  sourceDraftId?: string;
  /** Kode bahasa ISI draf ini (TranslateLanguageCode, mis. 'en'). Tanpa field = Bahasa Indonesia. */
  language?: string;
  /** Kode bahasa draf sumber saat diterjemahkan (umumnya 'id'). */
  sourceLanguage?: string;
}

/** Batas riwayat versi per draf. */
export const MAX_DRAFT_VERSIONS = 20;

/**
 * Bangun record DRAF TERJEMAHAN dari draf sumber (F8). Murni: mengembalikan
 * record BARU — sumber tidak diubah. Mewarisi template, proyek, dan profil
 * kop sumber (kop dokumen terjemahan mengikuti profil dokumen sumber), serta
 * mencatat provenance terjemahan (sourceDraftId, sourceLanguage → language,
 * modelLabel bila diketahui dari provider, versi prompt terjemahan).
 * Status SELALU 'draft': persetujuan final sumber TIDAK PERNAH diwarisi —
 * approvedBy/approvedAt tidak disalin, jadi satu-satunya jalan draf ini
 * menjadi final tetap approveDraft atas namanya sendiri.
 */
export function buildTranslatedDraft(
  source: DraftRecord,
  opts: {
    /** Isi hasil terjemahan dalam HTML editor. */
    content: string;
    /** Kode bahasa target (TranslateLanguageCode). */
    targetLanguage: string;
    /** Label model aktual dari respons provider (null/tidak ada = tidak diketahui). */
    modelLabel?: string | null;
    /** Versi system prompt terjemahan (prompt.ts TRANSLATE_PROMPT_VERSION). */
    promptVersion?: string;
    now?: number;
  },
): DraftRecord {
  const now = opts.now ?? Date.now();
  return {
    id: newId('draft'),
    templateId: source.templateId,
    templateName: source.templateName,
    title: `${source.title} (${opts.targetLanguage.toUpperCase()})`,
    content: opts.content,
    contentFormat: 'html',
    projectId: source.projectId,
    projectName: source.projectName,
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    companyProfileId: source.companyProfileId,
    sourceDraftId: source.id,
    sourceLanguage: source.language ?? 'id',
    language: opts.targetLanguage,
    modelLabel: opts.modelLabel ?? undefined,
    promptVersion: opts.promptVersion,
  };
}

/**
 * Snapshot isi draf saat ini sebagai versi baru. Murni: mengembalikan draf
 * BARU, tidak mengubah argumen. Pemanggil menyimpan via draftStore.upsert.
 */
export function pushVersion(
  draft: DraftRecord,
  origin: DraftVersion['origin'],
  note?: string,
): DraftRecord {
  const version: DraftVersion = {
    id: newId('ver'),
    content: draft.content,
    contentFormat: draft.contentFormat,
    createdAt: Date.now(),
    origin,
    note,
  };
  const versions = [...(draft.versions ?? []), version].slice(-MAX_DRAFT_VERSIONS);
  return { ...draft, versions };
}

/**
 * Kembalikan isi draf ke versi terpilih TANPA menghilangkan isi berjalan:
 * isi saat ini di-snapshot dulu sebagai versi baru (origin 'restore'),
 * lalu isi diganti dengan isi versi tujuan. Versi tak ditemukan → draf
 * dikembalikan apa adanya.
 */
export function restoreVersion(draft: DraftRecord, versionId: string): DraftRecord {
  const target = (draft.versions ?? []).find((v) => v.id === versionId);
  if (!target) return draft;
  const snap = pushVersion(draft, 'restore', `Snapshot sebelum restore ke versi ${versionId}`);
  return {
    ...snap,
    content: target.content,
    contentFormat: target.contentFormat,
    updatedAt: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* Persetujuan & status tampil (polish §4)                             */
/* ------------------------------------------------------------------ */

export interface ApproveDraftResult {
  draft: DraftRecord;
  ok: boolean;
  /** Alasan bila persetujuan tidak dilakukan. */
  reason?: string;
}

/**
 * Tindakan persetujuan yang sah — SATU-SATUNYA jalan status menjadi
 * 'final'. Murni: mengembalikan draf BARU. Nama penyetuju kosong →
 * persetujuan DITOLAK (ok:false) dan draf dikembalikan apa adanya:
 * dokumen tidak pernah final tanpa nama penyetuju yang tercatat.
 */
export function approveDraft(draft: DraftRecord, approverName: string, now: number = Date.now()): ApproveDraftResult {
  const name = (approverName || '').trim();
  if (!name) {
    return { draft, ok: false, reason: 'Nama penyetuju wajib diisi — dokumen tidak dapat difinalkan tanpa persetujuan bernama.' };
  }
  // Gerbang kejujuran (audit W2 2026-12-01): dokumen yang masih memuat
  // penanda [ISI: ...] belum lengkap — tidak boleh menjadi 'final' resmi
  // dengan placeholder di dalamnya. Lengkapi penanda terlebih dahulu.
  const isiMarkers = (draft.content || '').match(/\[ISI:[^\]]*\]/g) ?? [];
  if (isiMarkers.length > 0) {
    return {
      draft,
      ok: false,
      reason: `Dokumen masih memuat ${isiMarkers.length} penanda belum dilengkapi (mis. ${isiMarkers[0]}) — lengkapi seluruh penanda [ISI: ...] sebelum disetujui sebagai final.`,
    };
  }
  return {
    draft: { ...draft, status: 'final', approvedBy: name, approvedAt: now, updatedAt: now },
    ok: true,
  };
}

/** Label status tampil Document Studio (polish §4) — diturunkan dari status + kelengkapan nyata. */
export type DraftDisplayStatus = 'Final' | 'Perlu dilengkapi' | 'Perlu ditinjau' | 'Siap disetujui' | 'Draf';

/**
 * Petakan status draf + jumlah field/penanda yang belum tersedia menjadi
 * label tampil. 'Final' hanya dari status final (yang hanya bisa dicapai
 * lewat approveDraft) — hasil generate AI tidak pernah langsung final.
 */
export function deriveDisplayStatus(draft: DraftRecord, missingCount: number): DraftDisplayStatus {
  if (draft.status === 'final') return 'Final';
  if (missingCount > 0) return 'Perlu dilengkapi';
  if (draft.status === 'review' || draft.status === 'editing') return 'Perlu ditinjau';
  if (draft.status === 'reviewed') return 'Siap disetujui';
  return 'Draf';
}

const LS_DOCS = 'ezrab_docai_library_v1';
const LS_HISTORY = 'ezrab_docai_history_v1';
const LS_DRAFTS = 'ezrab_docai_drafts_v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage penuh — abaikan, jangan crash */
  }
}

export const docStore = {
  list(): DocRecord[] {
    return read<DocRecord[]>(LS_DOCS, []).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get(id: string): DocRecord | undefined {
    return read<DocRecord[]>(LS_DOCS, []).find((d) => d.id === id);
  },
  upsert(doc: DocRecord): void {
    const all = read<DocRecord[]>(LS_DOCS, []);
    const i = all.findIndex((d) => d.id === doc.id);
    if (i >= 0) all[i] = doc;
    else all.push(doc);
    // Batasi 50 dokumen agar localStorage tidak bloat (teks bisa besar).
    const trimmed = all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50);
    write(LS_DOCS, trimmed);
  },
  remove(id: string): void {
    write(
      LS_DOCS,
      read<DocRecord[]>(LS_DOCS, []).filter((d) => d.id !== id)
    );
  },
};

export const historyStore = {
  list(): HistoryEntry[] {
    return read<HistoryEntry[]>(LS_HISTORY, []).sort((a, b) => b.at - a.at);
  },
  add(entry: Omit<HistoryEntry, 'id' | 'at'>): HistoryEntry {
    const full: HistoryEntry = {
      ...entry,
      id: `h_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      at: Date.now(),
    };
    const all = [full, ...read<HistoryEntry[]>(LS_HISTORY, [])].slice(0, 200);
    write(LS_HISTORY, all);
    return full;
  },
  remove(id: string): void {
    write(
      LS_HISTORY,
      read<HistoryEntry[]>(LS_HISTORY, []).filter((h) => h.id !== id)
    );
  },
  clear(): void {
    write(LS_HISTORY, []);
  },
};

export const draftStore = {
  list(): DraftRecord[] {
    return read<DraftRecord[]>(LS_DRAFTS, []).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get(id: string): DraftRecord | undefined {
    return read<DraftRecord[]>(LS_DRAFTS, []).find((d) => d.id === id);
  },
  upsert(draft: DraftRecord): void {
    const all = read<DraftRecord[]>(LS_DRAFTS, []);
    const i = all.findIndex((d) => d.id === draft.id);
    if (i >= 0) all[i] = draft;
    else all.push(draft);
    write(LS_DRAFTS, all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 100));
  },
  remove(id: string): void {
    write(
      LS_DRAFTS,
      read<DraftRecord[]>(LS_DRAFTS, []).filter((d) => d.id !== id)
    );
  },
};

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return '-';
  }
}
