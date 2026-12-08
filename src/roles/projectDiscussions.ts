/**
 * Diskusi Proyek EZRAB (keputusan owner 2026-12-08, mockup ACC
 * 18:26 — calon Push #47).
 *
 * Menu Diskusi per proyek, per topik: harga material, permintaan
 * Klien, arahan Direksi, teknis, jadwal, umum. Bukan catatan lepas
 * dan bukan chat real-time — setiap topik punya utas balasan,
 * status, dan kesimpulan tersemat sebagai jejak keputusan.
 *
 * Pagar model role (Push #45/#46, tidak berubah):
 * - Diskusi TIDAK PERNAH mengubah angka RAB. Dari utas, role berhak
 *   membuat USULAN lewat jalur usulan yang sudah ada (roleProposals);
 *   angka resmi hanya bergerak sesudah persetujuan Estimator, lalu
 *   persetujuan akhir Direksi.
 * - Klien tidak membuat usulan harga dari diskusi; permintaannya
 *   menjadi diskusi Permintaan Klien dan Estimator menerjemahkannya.
 * - Visibilitas ditegakkan di lapisan data ini, bukan hanya UI:
 *   utas internal ditolak untuk sesi Klien pada daftar, baca utas,
 *   balasan, dan penanda dibaca. Klien hanya melihat utas
 *   "dengan Klien" miliknya + balasan untuknya.
 * - Role internal (QS/Estimator/Kontraktor/Konsultan/Project Team/
 *   Direksi sesi PIN, try-out internal) melihat semua utas proyek.
 *
 * Penyimpanan demo: localStorage per proyek, pola sama dengan
 * roleProposals (ezrab_role_model_v1) — BUKAN otorisasi server.
 * Siap dipindah ke server saat undangan tim dibangun.
 */

import { getRoleAccount, type RoleId } from '../auth/roleAccounts';
import { TRYOUT_ROLE_META } from './serverRoleTryout';
import {
  addProposals,
  buildProposalsFromUpdates,
  decideOfficialEditGate,
  proposalFieldLabel,
  type PricedItemLike,
  type ProposalField,
  type RoleModelState,
  type RoleProposal,
} from './roleProposals';
import type { SkillRole } from '../ai-tools/skill-engine/types';

export type DiscussionCategory =
  | 'harga-material'
  | 'permintaan-klien'
  | 'arahan-direksi'
  | 'teknis'
  | 'jadwal'
  | 'umum';

export type DiscussionVisibility = 'internal' | 'klien';
export type DiscussionStatus = 'terbuka' | 'menunggu-keputusan' | 'selesai';

/** Tujuan diskusi ("untuk Estimator / untuk Direksi / untuk QS" dst). */
export type DiscussionTarget = RoleId | 'klien' | 'semua';

export interface DiscussionMessage {
  id: string;
  authorKey: string;
  authorLabel: string;
  authorRoleLabel: string;
  body: string;
  at: string;
  kind: 'pesan' | 'sistem';
  /** Nama berkas lampiran (biner menyusul fase server; cukup nama dulu). */
  attachmentName?: string;
}

export interface DiscussionConclusion {
  body: string;
  byLabel: string;
  byRoleLabel: string;
  at: string;
}

export interface DiscussionThread {
  id: string;
  projectId: string;
  category: DiscussionCategory;
  visibility: DiscussionVisibility;
  title: string;
  status: DiscussionStatus;
  target?: DiscussionTarget;
  createdByKey: string;
  createdByLabel: string;
  createdByRoleLabel: string;
  /** Pemilik klien untuk utas "dengan Klien" (demo: satu klien). */
  clientOwnerId?: string;
  relatedItemLabel?: string;
  createdAt: string;
  updatedAt: string;
  messages: DiscussionMessage[];
  conclusion?: DiscussionConclusion;
  /** Usulan roleProposals yang lahir dari utas ini (tautan dua arah). */
  proposalIds: string[];
  /** Terakhir dibaca per kunci aktor (ISO) — penanda belum dibaca. */
  readBy: Record<string, string>;
}

export interface DiscussionState {
  threads: DiscussionThread[];
}

export const DISCUSSION_STORAGE_KEY = 'ezrab_diskusi_v1';
export const DISCUSSION_CHANGED_EVENT = 'ezrab-diskusi-changed';
export const DEMO_CLIENT_ID = 'klien-demo';

const emptyState = (): DiscussionState => ({ threads: [] });

export function loadDiscussionState(): DiscussionState {
  try {
    const raw = localStorage.getItem(DISCUSSION_STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<DiscussionState>;
    return { threads: Array.isArray(parsed.threads) ? parsed.threads : [] };
  } catch {
    return emptyState();
  }
}

export function saveDiscussionState(state: DiscussionState): void {
  try {
    localStorage.setItem(DISCUSSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* penyimpanan gagal — keadaan tetap berlaku untuk sesi ini di memori pemanggil */
  }
  try {
    window.dispatchEvent(new CustomEvent(DISCUSSION_CHANGED_EVENT));
  } catch {
    /* lingkungan tanpa window (tes) */
  }
}

// ---------------------------------------------------------------------------
// Aktor diskusi — satu resolusi sesi (cermin gerbang Fix46: pilihan
// try-out eksplisit selalu menang atas sesi PIN)
// ---------------------------------------------------------------------------

export interface DiscussionActor {
  /** Kunci stabil per sesi role untuk readBy/penulis: 'role:qs', 'tryout:CLIENT', dst. */
  key: string;
  kind: 'internal' | 'klien' | 'superadmin';
  roleId?: RoleId;
  tryoutRole?: SkillRole;
  label: string;
  roleLabel: string;
  clientId?: string;
  pinVerifiedInTab: boolean;
}

interface RoleSessionLike {
  roleId: string;
}

export function resolveDiscussionActor(input: {
  session: RoleSessionLike | null;
  pinVerifiedInTab: boolean;
  tryoutRole: SkillRole | null;
}): DiscussionActor | null {
  const { session, pinVerifiedInTab, tryoutRole } = input;
  if (tryoutRole !== null) {
    const meta = TRYOUT_ROLE_META[tryoutRole];
    if (tryoutRole === 'CLIENT') {
      return {
        key: 'tryout:CLIENT', kind: 'klien', tryoutRole,
        label: meta.person, roleLabel: meta.label,
        clientId: DEMO_CLIENT_ID, pinVerifiedInTab: false,
      };
    }
    if (tryoutRole === 'SUPER_ADMIN') {
      return {
        key: 'tryout:SUPER_ADMIN', kind: 'superadmin', tryoutRole,
        label: meta.person, roleLabel: meta.label, pinVerifiedInTab: false,
      };
    }
    const roleId: RoleId | undefined =
      tryoutRole === 'ESTIMATOR' ? 'estimator' : tryoutRole === 'DIREKSI' ? 'direksi' : undefined;
    return {
      key: `tryout:${tryoutRole}`, kind: 'internal', tryoutRole, roleId,
      label: meta.person, roleLabel: meta.label, pinVerifiedInTab: false,
    };
  }
  if (!session) return null;
  const account = getRoleAccount(session.roleId);
  if (!account) return null;
  return {
    key: `role:${session.roleId}`, kind: 'internal', roleId: session.roleId as RoleId,
    label: account.name, roleLabel: account.name, pinVerifiedInTab,
  };
}

const isEstimatorActor = (actor: DiscussionActor): boolean =>
  actor.roleId === 'estimator' || actor.tryoutRole === 'ESTIMATOR';

const isDireksiActor = (actor: DiscussionActor): boolean =>
  actor.roleId === 'direksi' || actor.tryoutRole === 'DIREKSI';

/**
 * Aksi keputusan diskusi (semat kesimpulan, buat usulan) untuk sesi
 * PIN Estimator/Direksi menuntut PIN di tab ini (cermin R1);
 * aktor try-out mengikuti perilaku try-out yang sudah ada.
 */
const decisionPinOk = (actor: DiscussionActor): boolean =>
  actor.tryoutRole !== undefined || actor.kind === 'superadmin' || actor.pinVerifiedInTab;

// ---------------------------------------------------------------------------
// Visibilitas — ditegakkan di lapisan data
// ---------------------------------------------------------------------------

export function canSeeThread(actor: DiscussionActor, thread: DiscussionThread): boolean {
  if (actor.kind === 'klien') {
    return thread.visibility === 'klien' && thread.clientOwnerId === actor.clientId;
  }
  return true;
}

const threadSort = (a: DiscussionThread, b: DiscussionThread): number => {
  const pinA = a.category === 'arahan-direksi' ? 0 : 1;
  const pinB = b.category === 'arahan-direksi' ? 0 : 1;
  if (pinA !== pinB) return pinA - pinB;
  return b.updatedAt.localeCompare(a.updatedAt);
};

export function listThreadsForActor(
  state: DiscussionState,
  projectId: string,
  actor: DiscussionActor,
): DiscussionThread[] {
  return state.threads
    .filter((t) => t.projectId === projectId && canSeeThread(actor, t))
    .sort(threadSort);
}

export interface DiscussionResult<T = DiscussionThread> {
  ok: boolean;
  reason?: string;
  state: DiscussionState;
  thread?: T;
}

const findThread = (state: DiscussionState, threadId: string): DiscussionThread | undefined =>
  state.threads.find((t) => t.id === threadId);

export function getThreadForActor(
  state: DiscussionState,
  threadId: string,
  actor: DiscussionActor,
): DiscussionResult {
  const thread = findThread(state, threadId);
  if (!thread) return { ok: false, reason: 'Diskusi tidak ditemukan.', state };
  if (!canSeeThread(actor, thread)) {
    return {
      ok: false,
      reason: 'Diskusi internal tidak tersedia untuk Klien.',
      state,
    };
  }
  return { ok: true, state, thread };
}

const replaceThread = (state: DiscussionState, next: DiscussionThread): DiscussionState => ({
  threads: state.threads.map((t) => (t.id === next.id ? next : t)),
});

// ---------------------------------------------------------------------------
// Penanda belum dibaca
// ---------------------------------------------------------------------------

export function isThreadUnread(thread: DiscussionThread, actor: DiscussionActor): boolean {
  const last = thread.messages[thread.messages.length - 1];
  if (!last) return false;
  if (last.authorKey === actor.key) return false;
  const readAt = thread.readBy[actor.key];
  return !readAt || readAt < last.at;
}

export function unreadCountForActor(
  state: DiscussionState,
  projectId: string,
  actor: DiscussionActor,
): number {
  return listThreadsForActor(state, projectId, actor).filter((t) => isThreadUnread(t, actor)).length;
}

export function markThreadRead(
  state: DiscussionState,
  threadId: string,
  actor: DiscussionActor,
  now?: string,
): DiscussionResult {
  const got = getThreadForActor(state, threadId, actor);
  if (!got.ok || !got.thread) return got;
  const at = now ?? new Date().toISOString();
  const next: DiscussionThread = {
    ...got.thread,
    readBy: { ...got.thread.readBy, [actor.key]: at },
  };
  return { ok: true, state: replaceThread(state, next), thread: next };
}

// ---------------------------------------------------------------------------
// Buat utas & balasan
// ---------------------------------------------------------------------------

let seq = 0;
const nextId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const makeMessage = (
  actor: DiscussionActor,
  body: string,
  at: string,
  kind: 'pesan' | 'sistem' = 'pesan',
  attachmentName?: string,
): DiscussionMessage => ({
  id: nextId('msg'),
  authorKey: actor.key,
  authorLabel: actor.label,
  authorRoleLabel: actor.roleLabel,
  body,
  at,
  kind,
  ...(attachmentName ? { attachmentName } : {}),
});

export interface CreateThreadInput {
  projectId: string;
  category: DiscussionCategory;
  visibility: DiscussionVisibility;
  title: string;
  openingMessage: string;
  target?: DiscussionTarget;
  relatedItemLabel?: string;
  attachmentName?: string;
  now?: string;
}

export function createThread(
  state: DiscussionState,
  actor: DiscussionActor,
  input: CreateThreadInput,
): DiscussionResult {
  const title = input.title.trim();
  const opening = input.openingMessage.trim();
  if (!title) return { ok: false, reason: 'Judul topik wajib diisi.', state };
  if (!opening) return { ok: false, reason: 'Pesan pembuka wajib diisi.', state };

  let category = input.category;
  let visibility = input.visibility;
  let clientOwnerId: string | undefined;

  if (actor.kind === 'klien') {
    // Klien hanya membuat Permintaan Klien yang terlihat olehnya.
    category = 'permintaan-klien';
    visibility = 'klien';
    clientOwnerId = actor.clientId;
  } else {
    if (category === 'arahan-direksi' && !isDireksiActor(actor) && actor.kind !== 'superadmin') {
      return {
        ok: false,
        reason: 'Kategori Arahan Direksi hanya dapat dibuat Direksi.',
        state,
      };
    }
    if (category === 'permintaan-klien') visibility = 'klien';
    if (visibility === 'klien') clientOwnerId = DEMO_CLIENT_ID;
  }

  const now = input.now ?? new Date().toISOString();
  const thread: DiscussionThread = {
    id: nextId('dsk'),
    projectId: input.projectId,
    category,
    visibility,
    title,
    status: 'terbuka',
    ...(input.target ? { target: input.target } : {}),
    createdByKey: actor.key,
    createdByLabel: actor.label,
    createdByRoleLabel: actor.roleLabel,
    ...(clientOwnerId ? { clientOwnerId } : {}),
    ...(input.relatedItemLabel?.trim() ? { relatedItemLabel: input.relatedItemLabel.trim() } : {}),
    createdAt: now,
    updatedAt: now,
    messages: [makeMessage(actor, opening, now, 'pesan', input.attachmentName)],
    proposalIds: [],
    readBy: { [actor.key]: now },
  };
  return { ok: true, state: { threads: [thread, ...state.threads] }, thread };
}

export function replyToThread(
  state: DiscussionState,
  threadId: string,
  actor: DiscussionActor,
  body: string,
  now?: string,
  attachmentName?: string,
): DiscussionResult {
  const got = getThreadForActor(state, threadId, actor);
  if (!got.ok || !got.thread) return got;
  const text = body.trim();
  if (!text) return { ok: false, reason: 'Balasan tidak boleh kosong.', state };
  const at = now ?? new Date().toISOString();
  const next: DiscussionThread = {
    ...got.thread,
    updatedAt: at,
    messages: [...got.thread.messages, makeMessage(actor, text, at, 'pesan', attachmentName)],
    readBy: { ...got.thread.readBy, [actor.key]: at },
  };
  return { ok: true, state: replaceThread(state, next), thread: next };
}

// ---------------------------------------------------------------------------
// Status & kesimpulan tersemat
// ---------------------------------------------------------------------------

export function setThreadStatus(
  state: DiscussionState,
  threadId: string,
  actor: DiscussionActor,
  status: DiscussionStatus,
  now?: string,
): DiscussionResult {
  const got = getThreadForActor(state, threadId, actor);
  if (!got.ok || !got.thread) return got;
  if (actor.kind === 'klien') {
    return { ok: false, reason: 'Status diskusi diubah role internal — Klien mengikuti perkembangannya di utas ini.', state };
  }
  const at = now ?? new Date().toISOString();
  const next: DiscussionThread = { ...got.thread, status, updatedAt: at };
  return { ok: true, state: replaceThread(state, next), thread: next };
}

export function pinConclusion(
  state: DiscussionState,
  threadId: string,
  actor: DiscussionActor,
  body: string,
  now?: string,
): DiscussionResult {
  const got = getThreadForActor(state, threadId, actor);
  if (!got.ok || !got.thread) return got;
  if (!isEstimatorActor(actor) && !isDireksiActor(actor) && actor.kind !== 'superadmin') {
    return { ok: false, reason: 'Kesimpulan tersemat ditulis Estimator atau Direksi.', state };
  }
  if (!decisionPinOk(actor)) {
    return {
      ok: false,
      reason: 'Sesi dipulihkan — masukkan PIN role ini di panel Usulan & Persetujuan untuk menyematkan kesimpulan.',
      state,
    };
  }
  const text = body.trim();
  if (!text) return { ok: false, reason: 'Isi kesimpulan wajib diisi.', state };
  const at = now ?? new Date().toISOString();
  const next: DiscussionThread = {
    ...got.thread,
    updatedAt: at,
    conclusion: { body: text, byLabel: actor.label, byRoleLabel: actor.roleLabel, at },
    readBy: { ...got.thread.readBy, [actor.key]: at },
  };
  return { ok: true, state: replaceThread(state, next), thread: next };
}

// ---------------------------------------------------------------------------
// Jembatan ke usulan RAB — angka resmi tidak bergerak dari diskusi
// ---------------------------------------------------------------------------

export interface CreateProposalFromThreadResult {
  ok: boolean;
  reason?: string;
  discussionState: DiscussionState;
  roleState: RoleModelState;
  proposals?: RoleProposal[];
  thread?: DiscussionThread;
}

/**
 * Buat usulan harga/volume/deskripsi dari sebuah utas lewat jalur
 * usulan yang sudah ada (buildProposalsFromUpdates + addProposals).
 * Jembatan diskusi selalu melewati antrean usulan agar jejak
 * keputusannya utuh — termasuk untuk Estimator (berbeda dari edit
 * sel langsung di spreadsheet): usulan berstatus menunggu dan total
 * resmi tidak bergerak sebelum persetujuan Estimator di panel
 * Usulan & Persetujuan. Klien dan Direksi ditolak gerbang yang sama
 * dengan edit resmi (decideOfficialEditGate).
 */
export function createProposalFromThread(input: {
  discussionState: DiscussionState;
  roleState: RoleModelState;
  threadId: string;
  actor: DiscussionActor;
  session: RoleSessionLike | null;
  pinVerifiedInTab: boolean;
  tryoutRole: SkillRole | null;
  item: PricedItemLike & { description?: string };
  field: ProposalField;
  newValue: number | string;
  now?: string;
}): CreateProposalFromThreadResult {
  const { discussionState, roleState } = input;
  const fail = (reason: string): CreateProposalFromThreadResult => ({
    ok: false, reason, discussionState, roleState,
  });

  const got = getThreadForActor(discussionState, input.threadId, input.actor);
  if (!got.ok || !got.thread) return fail(got.reason ?? 'Diskusi tidak ditemukan.');
  const thread = got.thread;

  if (input.actor.kind === 'klien') {
    return fail('Klien tidak membuat usulan harga dari diskusi — permintaan Klien diterjemahkan Estimator menjadi usulan.');
  }

  const gate = decideOfficialEditGate({
    session: input.session,
    pinVerifiedInTab: input.pinVerifiedInTab,
    tryoutRole: input.tryoutRole,
  });
  let proposedBy: RoleId | SkillRole | undefined;
  if (gate.kind === 'usulan') {
    proposedBy = gate.proposedBy;
  } else if (gate.kind === 'langsung') {
    proposedBy = input.actor.roleId ?? 'ESTIMATOR';
  } else if (gate.kind === 'tanpa-sesi' && input.actor.kind === 'superadmin') {
    proposedBy = 'SUPER_ADMIN';
  } else if (gate.kind === 'perlu-pin' || gate.kind === 'ditolak') {
    return fail(gate.reason ?? 'Sesi ini tidak dapat membuat usulan.');
  } else {
    return fail('Sesi ini tidak dapat membuat usulan dari diskusi.');
  }
  if (!proposedBy) return fail('Pengusul tidak teridentifikasi.');

  const proposals = buildProposalsFromUpdates({
    projectId: thread.projectId,
    item: input.item,
    updates: { [input.field]: input.newValue },
    proposedBy,
    now: input.now,
  }).map((p) => ({ ...p, note: `Dari diskusi "${thread.title}"` }));
  if (proposals.length === 0) {
    return fail('Nilai usulan sama dengan nilai resmi saat ini — tidak ada usulan yang dibuat.');
  }

  const at = input.now ?? new Date().toISOString();
  const nextThread: DiscussionThread = {
    ...thread,
    updatedAt: at,
    status: thread.status === 'terbuka' ? 'menunggu-keputusan' : thread.status,
    proposalIds: [...thread.proposalIds, ...proposals.map((p) => p.id)],
    messages: [
      ...thread.messages,
      makeMessage(
        input.actor,
        `Usulan ${proposalFieldLabel(input.field).toLowerCase()} dibuat dari diskusi ini — menunggu persetujuan Estimator. Total resmi belum berubah.`,
        at,
        'sistem',
      ),
    ],
    readBy: { ...thread.readBy, [input.actor.key]: at },
  };
  return {
    ok: true,
    discussionState: replaceThread(discussionState, nextThread),
    roleState: addProposals(roleState, proposals),
    proposals,
    thread: nextThread,
  };
}

export interface ThreadProposalLink {
  proposalId: string;
  status: RoleProposal['status'] | 'tidak-ditemukan';
  itemLabel?: string;
  field?: ProposalField;
}

export function proposalLinksForThread(
  roleState: RoleModelState,
  thread: DiscussionThread,
): ThreadProposalLink[] {
  return thread.proposalIds.map((id) => {
    const p = roleState.proposals.find((x) => x.id === id);
    return p
      ? { proposalId: id, status: p.status, itemLabel: p.itemLabel, field: p.field }
      : { proposalId: id, status: 'tidak-ditemukan' as const };
  });
}

// ---------------------------------------------------------------------------
// Label kanonis (Indonesia) — UI memakai kunci i18n diskusi.*
// ---------------------------------------------------------------------------

export const DISCUSSION_CATEGORY_LABEL: Record<DiscussionCategory, string> = {
  'harga-material': 'Harga Material',
  'permintaan-klien': 'Permintaan Klien',
  'arahan-direksi': 'Arahan Direksi',
  teknis: 'Teknis',
  jadwal: 'Jadwal',
  umum: 'Umum',
};

export const DISCUSSION_STATUS_LABEL: Record<DiscussionStatus, string> = {
  terbuka: 'Terbuka',
  'menunggu-keputusan': 'Menunggu keputusan',
  selesai: 'Selesai',
};

export const DISCUSSION_CATEGORIES: DiscussionCategory[] = [
  'harga-material', 'permintaan-klien', 'arahan-direksi', 'teknis', 'jadwal', 'umum',
];

export const DISCUSSION_STATUSES: DiscussionStatus[] = [
  'terbuka', 'menunggu-keputusan', 'selesai',
];
