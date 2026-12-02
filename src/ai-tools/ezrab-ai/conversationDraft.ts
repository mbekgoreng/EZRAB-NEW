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

/** Untuk tes: kosongkan registry. */
export function resetConversationDraftRegistryForTest(): void {
  registry.clear();
  seqCounter = 0;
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
