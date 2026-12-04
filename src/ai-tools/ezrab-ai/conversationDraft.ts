/**
 * conversationDraft.ts — kepemilikan draft per percakapan (Cacat A1,
 * 2026-12-02).
 *
 * Akar masalah live: handler revisi Chat AI membaca slot draft-aktif
 * GLOBAL (`lastDirectRab` di directRab.ts / `lastUniversalDraft` di
 * universalRab.ts). Slot itu tidak mengenal percakapan: percakapan
 * baru yang membuat draft universal (villa) tidak menimpa slot
 * direct, sehingga revisi di percakapan villa menargetkan draft
 * "Rumah Type 36" dari percakapan sebelumnya dan ditolak.
 *
 * Modul ini adalah registry kepemilikan: percakapan mana memiliki
 * draft mana. Revisi HANYA boleh menargetkan draft yang terdaftar
 * untuk percakapan aktif; tanpa entri → jujur minta basis (tidak
 * pernah jatuh diam-diam ke slot global percakapan lain).
 *
 * Pendaftaran terjadi di corong tampil pesan asisten (view.tsx):
 * bila slot berubah sejak pesan asisten terakhir dan isi pesan
 * adalah tampilan draft itu, draft dicatat milik percakapan yang
 * sedang menerima pesan. Fungsi murni di modul ini (sidik jari,
 * pencocokan tampilan, penanaman dari pesan terpulihkan) dapat
 * dites tanpa view.
 */
import type { DirectRabResult } from './directRab';
import { getLastDirectRab } from './directRab';
import type { UniversalDraft } from './universalRab';
import { getLastUniversalDraft } from './universalRab';
import type { RabNeeds } from './rabNeeds';
import { loadVersioned } from '../../engine/storage/hardenedStorage';

export type ConversationDraftEntry =
  | { kind: 'direct'; draft: DirectRabResult; projectId: string | null; seq: number }
  | { kind: 'universal'; draft: UniversalDraft; projectId: string | null; seq: number };

const registry = new Map<string, ConversationDraftEntry>();
let seqCounter = 0;

/** Catat draft sebagai milik percakapan (menimpa entri lama percakapan itu). */
export function recordConversationDraft(
  conversationId: string,
  entry: { kind: 'direct'; draft: DirectRabResult } | { kind: 'universal'; draft: UniversalDraft },
  projectId?: string | null,
): void {
  if (!conversationId) return;
  seqCounter += 1;
  // UniversalDraft tidak membawa projectId (hanya lastTransfer sesudah
  // push) — identitas proyek datang dari pemanggil (view) dan isolasi
  // proyek ditegakkan getConversationDraft.
  const pid = projectId ?? null;
  if (entry.kind === 'direct') {
    registry.set(conversationId, { kind: 'direct', draft: entry.draft, projectId: pid, seq: seqCounter });
  } else {
    registry.set(conversationId, { kind: 'universal', draft: entry.draft, projectId: pid, seq: seqCounter });
  }
}

/**
 * Draft milik percakapan ini, atau null. Bila projectId aktif
 * diketahui dan entri terikat proyek lain (kedua-duanya non-null),
 * entri TIDAK dikembalikan — draft proyek lain tidak boleh menjadi
 * target revisi proyek ini (isolasi proyek B-gap-3).
 */
export function getConversationDraft(
  conversationId: string | null | undefined,
  projectId?: string | null,
): ConversationDraftEntry | null {
  if (!conversationId) return null;
  const entry = registry.get(conversationId);
  if (!entry) return null;
  if (projectId != null && entry.projectId != null && entry.projectId !== projectId) {
    return null;
  }
  return entry;
}

export function clearConversationDraft(conversationId: string): void {
  registry.delete(conversationId);
}

/**
 * Fix30-B2: apakah draft universal ini terdaftar sebagai milik
 * percakapan LAIN? Dipakai resolusi target revisi komposisi: draft
 * slot global yang pemilik terdaftarnya percakapan lain tidak boleh
 * direvisi dari percakapan ini (kebocoran lintas percakapan live
 * Push #30), walau cap pembuatnya tidak tercatat.
 */
export function isUniversalDraftOwnedByOtherConversation(
  draftId: string,
  conversationId: string,
): boolean {
  for (const [ownerId, entry] of registry) {
    if (ownerId === conversationId) continue;
    if (entry.kind === 'universal' && entry.draft.id === draftId) return true;
  }
  return false;
}

/** Untuk tes: kosongkan registry (termasuk record persisten basis
 *  repeat agar basis tidak bangkit lagi antar-tes). */
export function resetConversationDraftRegistryForTest(): void {
  registry.clear();
  repeatBasisRegistry.clear();
  seqCounter = 0;
  const storage = repeatBasisStorage();
  if (storage) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && key.startsWith(REPEAT_BASIS_STORAGE_PREFIX)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    } catch {
      // abaikan — pembersihan tes best-effort
    }
  }
}

/* ------------------------------------------------------------------ */
/* Basis repeat "ulang" per percakapan (Cacat 2 ronde 2, 2026-12-02).  */
/*                                                                     */
/* Akar masalah live (Push #18): basis repeat adalah slot global      */
/* tunggal ber-scope proyek — percakapan 2 yang membuat draft villa    */
/* menimpa basis Type 36 percakapan 1, sehingga "ulang" di            */
/* percakapan 1 meregenerasi villa. Basis kini terindeks              */
/* conversationId di registry yang sama dengan kepemilikan draft:     */
/* snapshot kebutuhan + jalur builder + teks asal + anggaran yang     */
/* BENAR-BENAR menghasilkan RAB sukses terakhir PERCAKAPAN ITU.       */
/* Pembacaan hanya mengembalikan basis percakapan yang diminta;       */
/* percakapan tanpa basis tidak pernah meminjam basis percakapan      */
/* lain. Isolasi proyek tetap ditegakkan di dalam basis (B-gap-3):    */
/* basis proyek A tidak terlihat dari proyek B maupun chat global,    */
/* dan sebaliknya — conversationId saja tidak cukup bila percakapan   */
/* berpindah proyek.                                                  */
/* ------------------------------------------------------------------ */

/** Jalur builder yang menghasilkan RAB basis repeat. */
export type RabRepeatRoute = 'template' | 'spec' | 'universal';

export interface ConversationRepeatBasis {
  /** Snapshot kebutuhan penghasil RAB (null untuk basis universal —
   *  draft universal disajikan kembali, bukan dibangun ulang dari
   *  kebutuhan). RabNeeds seluruhnya field primitif, jadi salinan
   *  dangkal adalah snapshot yang aman dari mutasi pemanggil. */
  needs: RabNeeds | null;
  route: RabRepeatRoute;
  /** Teks asal yang menghasilkan RAB basis (penyebutan tipe untuk
   *  rebuild template hidup di teks ini, bukan fragmen refinement). */
  raw: string;
  /** Anggaran yang dipakai hasil asal (verdict ikut identik). */
  budgetIdr: number | null;
  /** Proyek pemilik basis (null = ditangkap tanpa proyek aktif). */
  projectId: string | null;
  /** Draft universal basis (route 'universal'): referensi objek yang
   *  sama dengan kepemilikan draft — slot universal global bisa
   *  ditimpa percakapan lain tanpa menghilangkan draft ini. */
  universalDraftId: string | null;
  universalDraft: UniversalDraft | null;
  seq: number;
}

const repeatBasisRegistry = new Map<string, ConversationRepeatBasis>();

/* ------------------------------------------------------------------ */
/* Persistensi basis repeat sesudah reload (keputusan owner           */
/* 2026-12-03). Basis disimpan per percakapan ke localStorage agar    */
/* "ulang" tetap bekerja sesudah halaman dimuat ulang. Aturan:        */
/* - kunci per conversationId; record membawa projectId pemilik dan   */
/*   isolasi proyek STRICT yang sama ditegakkan saat baca;            */
/* - validasi ulang saat baca: bentuk record utuh, proyek pemilik     */
/*   masih ada (daftar proyek kanonis ezrab_prod_projects), dan basis */
/*   masih bisa dibangun/disajikan ulang (needs utuh untuk jalur      */
/*   template/spec; draft universal utuh untuk jalur universal);     */
/* - kedaluwarsa 7 hari sejak dicatat;                                */
/* - data korup/asing/validasi gagal → berperilaku persis seperti     */
/*   hari ini (jujur "tidak ada basis"), tidak pernah crash.          */
/* Persistensi bersifat best-effort: kegagalan tulis (kuota dsb.)     */
/* tidak mengubah perilaku memori sesi berjalan.                      */
/* ------------------------------------------------------------------ */

export const REPEAT_BASIS_STORAGE_PREFIX = 'ezrab_repeat_basis_v1:';
export const REPEAT_BASIS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredRepeatBasis {
  v: 1;
  savedAt: number;
  basis: Omit<ConversationRepeatBasis, 'seq'>;
}

function repeatBasisStorage(): Storage | null {
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

function persistRepeatBasis(conversationId: string, basis: ConversationRepeatBasis): void {
  const storage = repeatBasisStorage();
  if (!storage) return;
  try {
    const record: StoredRepeatBasis = {
      v: 1,
      savedAt: Date.now(),
      basis: {
        needs: basis.needs,
        route: basis.route,
        raw: basis.raw,
        budgetIdr: basis.budgetIdr,
        projectId: basis.projectId,
        universalDraftId: basis.universalDraftId,
        universalDraft: basis.universalDraft,
      },
    };
    storage.setItem(REPEAT_BASIS_STORAGE_PREFIX + conversationId, JSON.stringify(record));
  } catch {
    // Best-effort: kuota penuh / serialisasi gagal → basis tetap hidup
    // di memori untuk sesi ini; reload berikutnya jujur tanpa basis.
  }
}

function removePersistedRepeatBasis(conversationId: string): void {
  const storage = repeatBasisStorage();
  if (!storage) return;
  try {
    storage.removeItem(REPEAT_BASIS_STORAGE_PREFIX + conversationId);
  } catch {
    // abaikan — pembersihan best-effort
  }
}

const RAB_NEEDS_NUMBER_FIELDS = [
  'buildingLength', 'buildingWidth', 'footprintM2', 'landAreaM2', 'lengthM',
  'floors', 'buildingArea', 'landLength', 'landWidth', 'bedrooms', 'bathrooms',
] as const;
const RAB_NEEDS_STRING_FIELDS = [
  'kind', 'kindLabel', 'functionId', 'functionLabel', 'subtypeId',
  'subtypeLabel', 'location', 'roofMaterial',
] as const;
const RAB_NEEDS_BOOLEAN_FIELDS = ['footprintFromDims', 'floorsMentioned', 'carport'] as const;

/** needs hasil parse masih bisa dibangun ulang? RabNeeds seluruhnya
 *  field primitif (rabNeeds.ts) — setiap field yang hadir wajib
 *  null atau primitif dengan jenis yang benar; field inti wajib ada
 *  sebagai kunci (emptyRabNeeds selalu menerbitkan semuanya). */
function isRebuildableNeeds(value: unknown): value is RabNeeds {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const needs = value as Record<string, unknown>;
  for (const field of [...RAB_NEEDS_NUMBER_FIELDS, ...RAB_NEEDS_STRING_FIELDS, ...RAB_NEEDS_BOOLEAN_FIELDS]) {
    if (!(field in needs)) return false;
  }
  for (const field of RAB_NEEDS_NUMBER_FIELDS) {
    const v = needs[field];
    if (v !== null && (typeof v !== 'number' || !Number.isFinite(v))) return false;
  }
  for (const field of RAB_NEEDS_STRING_FIELDS) {
    const v = needs[field];
    if (v !== null && typeof v !== 'string') return false;
  }
  for (const field of RAB_NEEDS_BOOLEAN_FIELDS) {
    const v = needs[field];
    if (v !== null && typeof v !== 'boolean') return false;
  }
  return true;
}

/** Draft universal hasil parse masih bisa disajikan ulang? Bentuk
 *  minimal UniversalDraft: id cocok dengan universalDraftId, judul
 *  string, parts array, version angka berhingga. */
function isRebuildableUniversalDraft(value: unknown, expectedId: string | null): value is UniversalDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const draft = value as Record<string, unknown>;
  if (typeof draft.id !== 'string' || !draft.id) return false;
  if (expectedId != null && draft.id !== expectedId) return false;
  if (typeof draft.title !== 'string') return false;
  if (!Array.isArray(draft.parts)) return false;
  if (typeof draft.version !== 'number' || !Number.isFinite(draft.version)) return false;
  return true;
}

/** Proyek pemilik basis masih ada? Daftar proyek kanonis yang sama
 *  dengan yang dimuat ProjectContext. null = tidak dapat diverifikasi
 *  (storage proyek korup) → pemanggil fail-safe ke tanpa-basis tanpa
 *  menghapus record. */
function repeatBasisProjectExists(projectId: string): boolean | null {
  try {
    const loaded = loadVersioned<Array<{ id?: unknown }>>('ezrab_prod_projects');
    if (!loaded.ok) return loaded.error === 'NOT_FOUND' ? false : null;
    if (!Array.isArray(loaded.data)) return null;
    return loaded.data.some((p) => p && typeof p === 'object' && p.id === projectId);
  } catch {
    return null;
  }
}

/**
 * Baca + validasi basis persisten percakapan ini. Mengembalikan basis
 * terhidrasi (sudah masuk registry memori) atau null. Record yang
 * kedaluwarsa/korup/proyeknya hilang dihapus; record yang tidak dapat
 * diverifikasi (storage proyek korup) dibiarkan tetapi tidak dipakai.
 */
function loadPersistedRepeatBasis(conversationId: string): ConversationRepeatBasis | null {
  const storage = repeatBasisStorage();
  if (!storage) return null;
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(REPEAT_BASIS_STORAGE_PREFIX + conversationId);
  } catch {
    return null;
  }
  if (!rawText) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  const record = parsed as Partial<StoredRepeatBasis> | null;
  const basis = record?.basis as Partial<ConversationRepeatBasis> | undefined;
  const savedAt = record?.savedAt;
  if (
    !record || record.v !== 1 ||
    typeof savedAt !== 'number' || !Number.isFinite(savedAt) ||
    !basis || typeof basis !== 'object'
  ) {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  const now = Date.now();
  // Kedaluwarsa 7 hari; savedAt jauh di masa depan = record tidak
  // dapat dipercaya (jam berubah/record asing) → perlakukan korup.
  if (now - savedAt > REPEAT_BASIS_TTL_MS || savedAt - now > 5 * 60 * 1000) {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  const route = basis.route;
  if (route !== 'template' && route !== 'spec' && route !== 'universal') {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  if (typeof basis.raw !== 'string') {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  if (basis.budgetIdr !== null && (typeof basis.budgetIdr !== 'number' || !Number.isFinite(basis.budgetIdr))) {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  if (basis.projectId !== null && typeof basis.projectId !== 'string') {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  if (route === 'universal') {
    if (typeof basis.universalDraftId !== 'string' || !basis.universalDraftId) {
      removePersistedRepeatBasis(conversationId);
      return null;
    }
    if (!isRebuildableUniversalDraft(basis.universalDraft, basis.universalDraftId)) {
      removePersistedRepeatBasis(conversationId);
      return null;
    }
  } else if (!isRebuildableNeeds(basis.needs)) {
    removePersistedRepeatBasis(conversationId);
    return null;
  }
  if (typeof basis.projectId === 'string') {
    const exists = repeatBasisProjectExists(basis.projectId);
    if (exists === false) {
      removePersistedRepeatBasis(conversationId);
      return null;
    }
    if (exists === null) return null; // tidak terverifikasi → fail-safe, record dibiarkan
  }
  seqCounter += 1;
  const hydrated: ConversationRepeatBasis = {
    needs: route === 'universal' ? (basis.needs ?? null) : (basis.needs as RabNeeds),
    route,
    raw: basis.raw,
    budgetIdr: basis.budgetIdr ?? null,
    projectId: basis.projectId ?? null,
    universalDraftId: basis.universalDraftId ?? null,
    universalDraft: route === 'universal' ? (basis.universalDraft as UniversalDraft) : (basis.universalDraft ?? null),
    seq: seqCounter,
  };
  repeatBasisRegistry.set(conversationId, hydrated);
  return hydrated;
}

/** Untuk tes: kosongkan HANYA memori basis repeat (simulasi reload —
 *  record persisten tetap ada untuk dihidrasi ulang saat baca). */
export function dropRepeatBasisMemoryForTest(): void {
  repeatBasisRegistry.clear();
}

/** Catat basis repeat sebagai milik percakapan (menimpa basis lama
 *  percakapan itu saja — basis percakapan lain tidak tersentuh). */
export function recordConversationRepeatBasis(
  conversationId: string,
  basis: Omit<ConversationRepeatBasis, 'seq'>,
): void {
  if (!conversationId) return;
  seqCounter += 1;
  const stored: ConversationRepeatBasis = {
    ...basis,
    needs: basis.needs ? { ...basis.needs } : null,
    seq: seqCounter,
  };
  repeatBasisRegistry.set(conversationId, stored);
  // Persistensi reload (keputusan owner 2026-12-03) — best-effort,
  // tidak mengubah perilaku memori di atas.
  persistRepeatBasis(conversationId, stored);
}

/**
 * Basis repeat milik percakapan ini, atau null. Isolasi proyek
 * STRICT (B-gap-3, cermin scopedRepeatRoute lama): konteks global
 * (stored null) tidak terlihat di dalam proyek dan sebaliknya;
 * antar-proyek tidak terlihat — semuanya return null TANPA
 * self-clean (basis tetap utuh untuk scope asalnya; "tidak
 * terlihat" ≠ "basi"). projectId undefined = pemanggil lama tanpa
 * scope proyek (tanpa filter).
 */
export function getConversationRepeatBasis(
  conversationId: string | null | undefined,
  projectId?: string | null,
): ConversationRepeatBasis | null {
  if (!conversationId) return null;
  // Memori dulu; sesudah reload registry kosong → hidrasi dari record
  // persisten yang tervalidasi (keputusan owner 2026-12-03). Filter
  // isolasi proyek di bawah berlaku sama untuk basis terhidrasi:
  // mismatch proyek = tidak terlihat TANPA menghapus record.
  const basis = repeatBasisRegistry.get(conversationId) ?? loadPersistedRepeatBasis(conversationId);
  if (!basis) return null;
  if (projectId === undefined) return basis;
  const stored = basis.projectId;
  if (stored === null && projectId !== null) return null;
  if (stored !== null && projectId === null) return null;
  if (stored !== null && projectId !== null && stored !== projectId) return null;
  return basis;
}

/** Hapus basis repeat percakapan ini saja (memori + record persisten). */
export function clearConversationRepeatBasis(conversationId: string): void {
  repeatBasisRegistry.delete(conversationId);
  removePersistedRepeatBasis(conversationId);
}

/* ------------------------------------------------------------------ */
/* Sidik jari slot — mendeteksi "slot berubah sejak pesan terakhir"   */
/* ------------------------------------------------------------------ */

/**
 * Sidik jari slot direct: identitas objek (buildDirectRab dan
 * penerapan revisi selalu membuat objek baru; advisory memulihkan
 * objek yang sama sehingga sidik tidak berubah — pesan advisory
 * tidak pernah merebut kepemilikan draft).
 */
export function directSlotFingerprint(draft: DirectRabResult | null): string {
  if (!draft) return 'none';
  const items = draft.fullAiCompletion ? draft.fullAiCompletion.items : draft.calc.items;
  const total = draft.fullAiCompletion
    ? draft.fullAiCompletion.summary.estimatedTotal
    : draft.generation.totalRabCost;
  const first = items[0]?.name ?? '';
  const last = items[items.length - 1]?.name ?? '';
  return `direct:${draft.displayLabel}:${total}:${items.length}:${first}|${last}`;
}

/**
 * Sidik jari slot universal: id + versi (revisi universal memutasi
 * objek yang sama dan menaikkan versi lewat snapshotVersion).
 */
export function universalSlotFingerprint(draft: UniversalDraft | null): string {
  if (!draft) return 'none';
  return `universal:${draft.id}:v${draft.version}`;
}

export interface SlotFingerprints {
  direct: string;
  universal: string;
}

export function currentSlotFingerprints(projectId?: string | null): SlotFingerprints {
  return {
    direct: directSlotFingerprint(getLastDirectRab()),
    universal: universalSlotFingerprint(getLastUniversalDraft(projectId ?? undefined)),
  };
}

/* ------------------------------------------------------------------ */
/* Pencocokan tampilan — pesan ini menampilkan draft slot yang mana?  */
/* ------------------------------------------------------------------ */

/** Label tampilan draft direct (judul yang terlihat pengguna). */
export function directDraftDisplayLabel(draft: DirectRabResult): string {
  return draft.displayLabel?.trim() || `Rumah Type ${draft.houseType}`;
}

/**
 * Apakah isi pesan asisten adalah tampilan draft direct ini?
 * Tampilan draft memuat tabel item + total (penanda
 * "Total estimasi" / tabel markdown) dan menyebut label draft.
 */
export function contentShowsDirectDraft(content: string, draft: DirectRabResult): boolean {
  if (!content) return false;
  const label = directDraftDisplayLabel(draft);
  if (label && content.includes(label)) return true;
  // Tampilan tanpa label eksplisit (mis. ringkasan "Draft RAB
  // selesai"): tabel + total khas formatDirectRabMessage.
  return content.includes('Total estimasi') && content.includes('|');
}

/** Apakah isi pesan asisten adalah tampilan draft universal ini? */
export function contentShowsUniversalDraft(content: string, draft: UniversalDraft): boolean {
  if (!content) return false;
  if (draft.title && content.includes(draft.title)) return true;
  return content.includes('Draft RAB Universal') || content.includes('draft RAB universal');
}

/**
 * Tentukan draft yang baru ditampilkan pesan asisten ini (untuk
 * didaftarkan sebagai milik percakapan penerima), atau null.
 *
 * Aturan: hanya slot yang BERUBAH sejak sidik sebelumnya dan yang
 * tampilannya cocok dengan isi pesan. Bila dua slot berubah
 * sekaligus (langka), kecocokan tampilan yang menentukan; direct
 * diperiksa lebih dulu karena formatnya memuat label eksplisit.
 */
export function captureDisplayedDraft(
  content: string,
  before: SlotFingerprints,
  projectId?: string | null,
): { kind: 'direct'; draft: DirectRabResult } | { kind: 'universal'; draft: UniversalDraft } | null {
  const direct = getLastDirectRab();
  if (direct && directSlotFingerprint(direct) !== before.direct && contentShowsDirectDraft(content, direct)) {
    return { kind: 'direct', draft: direct };
  }
  const universal = getLastUniversalDraft(projectId ?? undefined);
  if (
    universal &&
    universalSlotFingerprint(universal) !== before.universal &&
    contentShowsUniversalDraft(content, universal)
  ) {
    return { kind: 'universal', draft: universal };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Penanaman dari pesan terpulihkan (reload / buka percakapan lama)   */
/* ------------------------------------------------------------------ */

/**
 * Sesudah reload, registry kosong tetapi slot global mungkin masih
 * memegang draft percakapan ini. Tanam kepemilikan HANYA bila pesan
 * terpulihkan percakapan ini benar-benar menampilkan draft slot itu
 * (label/judul muncul pada pesan draft terakhirnya). Tanpa
 * kecocokan → tidak ditanam (revisi jujur minta basis, bukan
 * memakai draft percakapan lain).
 */
export function seedConversationDraftFromMessages(
  conversationId: string,
  messages: Array<{ role: string; content: string }>,
  projectId?: string | null,
): boolean {
  if (!conversationId || registry.has(conversationId)) return false;
  const assistantContents = messages
    .filter((m) => m.role === 'assistant' && m.content)
    .map((m) => m.content);
  if (assistantContents.length === 0) return false;
  // Pesan draft TERAKHIR percakapan ini yang cocok dengan salah satu
  // draft slot — kecocokan label/judul adalah buktinya (format pesan
  // draft berbeda antar jalur; penanda teks tunggal tidak cukup).
  const direct = getLastDirectRab();
  const universal = getLastUniversalDraft(projectId ?? undefined);
  for (const content of [...assistantContents].reverse()) {
    if (direct && contentShowsDirectDraft(content, direct)) {
      recordConversationDraft(conversationId, { kind: 'direct', draft: direct }, projectId ?? null);
      return true;
    }
    if (universal && contentShowsUniversalDraft(content, universal)) {
      recordConversationDraft(conversationId, { kind: 'universal', draft: universal }, projectId ?? null);
      return true;
    }
  }
  return false;
}
