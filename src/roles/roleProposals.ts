/**
 * Model role EZRAB (keputusan owner 2026-12-08):
 * "untuk bagian edit asli itu ada di estimator, untuk lainnya hanya
 * kasaran jika ada update harga harus persetujuan estimator. ada
 * perbedaan yang sebelum dan sesudah."
 *
 * - Estimator = satu-satunya editor RAB resmi (capability edit-official).
 * - Role internal lain (QS, Kontraktor, Konsultan Perencana, Project
 *   Team) bekerja di lapisan kasaran/usulan: perubahan mereka menjadi
 *   USULAN berstatus 'menunggu' dan tidak menggerakkan angka resmi.
 * - Update harga berlaku hanya sesudah persetujuan Estimator
 *   (approve-proposals). Selama menunggu, total resmi tidak bergerak.
 * - Setiap perubahan yang disetujui (termasuk edit langsung Estimator)
 *   menyimpan riwayat sebelum → sesudah: item, nilai lama → baru,
 *   total sebelum → sesudah. Tidak ada perubahan diam-diam.
 * - Direksi (approve-final) memberi persetujuan akhir RAB; Klien tidak
 *   punya jalur edit sama sekali (jalur undangan terpisah).
 *
 * Penyimpanan demo: localStorage proyek yang sama polanya dengan data
 * demo lain — BUKAN otorisasi server (pagar R1 tetap: capability
 * sensitif hanya untuk sesi PIN di tab ini, lihat resolveCapability).
 */

import { resolveCapability, getRoleAccount, type RoleId } from '../auth/roleAccounts';

export type ProposalField = 'unitPrice' | 'volume' | 'description';
export type ProposalStatus = 'menunggu' | 'disetujui' | 'ditolak';
export type FinalApprovalStatus = 'menunggu' | 'disetujui' | 'ditolak';

export interface RoleProposal {
  id: string;
  projectId: string;
  itemId: string;
  itemLabel: string;
  field: ProposalField;
  /** Nilai resmi saat usulan dibuat (angka untuk harga/volume, teks untuk deskripsi). */
  oldValue: number | string;
  /** Nilai yang diusulkan. */
  newValue: number | string;
  proposedBy: RoleId;
  proposedByName: string;
  status: ProposalStatus;
  createdAt: string;
  decidedBy?: RoleId;
  decidedAt?: string;
  note?: string;
}

export interface RoleChangeHistory {
  id: string;
  projectId: string;
  proposalId?: string;
  itemId: string;
  itemLabel: string;
  field: ProposalField;
  before: number | string;
  after: number | string;
  totalBefore: number;
  totalAfter: number;
  approvedBy: RoleId;
  at: string;
  source: 'usulan' | 'langsung-estimator';
}

export interface FinalApproval {
  projectId: string;
  status: FinalApprovalStatus;
  by?: RoleId;
  at?: string;
}

export interface RoleModelState {
  proposals: RoleProposal[];
  history: RoleChangeHistory[];
  finalApprovals: FinalApproval[];
}

export const ROLE_MODEL_STORAGE_KEY = 'ezrab_role_model_v1';
export const ROLE_MODEL_CHANGED_EVENT = 'ezrab-role-model-changed';

const emptyState = (): RoleModelState => ({ proposals: [], history: [], finalApprovals: [] });

export function loadRoleModelState(): RoleModelState {
  try {
    const raw = localStorage.getItem(ROLE_MODEL_STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<RoleModelState>;
    return {
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      finalApprovals: Array.isArray(parsed.finalApprovals) ? parsed.finalApprovals : [],
    };
  } catch {
    return emptyState();
  }
}

export function saveRoleModelState(state: RoleModelState): void {
  try {
    localStorage.setItem(ROLE_MODEL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* penyimpanan gagal — keadaan tetap berlaku untuk sesi ini di memori pemanggil */
  }
  try {
    window.dispatchEvent(new CustomEvent(ROLE_MODEL_CHANGED_EVENT));
  } catch {
    /* lingkungan tanpa window (tes) */
  }
}

// ---------------------------------------------------------------------------
// Matriks izin (satu sumber — semua jalur edit membaca dari sini)
// ---------------------------------------------------------------------------

interface RoleSessionLike {
  roleId: string;
}

/** Boleh mengubah RAB resmi langsung? Hanya Estimator sesi PIN tab ini. */
export function canEditOfficial(session: RoleSessionLike | null, pinVerifiedInTab: boolean): boolean {
  return resolveCapability(session, 'edit-official', pinVerifiedInTab);
}

/** Boleh membuat usulan perubahan? Role internal pengusul. */
export function canPropose(session: RoleSessionLike | null, pinVerifiedInTab: boolean): boolean {
  return resolveCapability(session, 'propose-changes', pinVerifiedInTab);
}

/** Boleh menyetujui/menolak usulan (termasuk update harga)? Hanya Estimator. */
export function canApproveProposals(session: RoleSessionLike | null, pinVerifiedInTab: boolean): boolean {
  return resolveCapability(session, 'approve-proposals', pinVerifiedInTab);
}

/** Boleh memberi persetujuan akhir RAB? Hanya Direksi. */
export function canApproveFinal(session: RoleSessionLike | null, pinVerifiedInTab: boolean): boolean {
  return resolveCapability(session, 'approve-final', pinVerifiedInTab);
}

/** Boleh melihat riwayat sebelum → sesudah? */
export function canViewHistory(session: RoleSessionLike | null, pinVerifiedInTab: boolean): boolean {
  return resolveCapability(session, 'view-history', pinVerifiedInTab);
}

/**
 * Keputusan jalur edit resmi untuk sebuah sesi demo:
 * - 'langsung'  : Estimator — perubahan diterapkan + riwayat tercatat.
 * - 'usulan'    : role pengusul — perubahan menjadi usulan menunggu.
 * - 'ditolak'   : role tanpa izin edit/usul (mis. Direksi) — tidak ada jalur edit.
 * - 'tanpa-sesi': tidak ada sesi role demo (auth nyata / mode tes Tamu) —
 *   perilaku lama dipertahankan, model role demo tidak campur tangan.
 */
export type OfficialEditDecision = 'langsung' | 'usulan' | 'ditolak' | 'tanpa-sesi';

export function decideOfficialEdit(
  session: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
): OfficialEditDecision {
  if (!session) return 'tanpa-sesi';
  if (canEditOfficial(session, pinVerifiedInTab)) return 'langsung';
  if (canPropose(session, pinVerifiedInTab)) return 'usulan';
  return 'ditolak';
}

// ---------------------------------------------------------------------------
// Total & penerapan perubahan (murni — dipakai UI dan suite)
// ---------------------------------------------------------------------------

export interface PricedItemLike {
  id: string;
  volume?: number | null;
  unitPrice?: number | null;
  description?: string;
}

/** Total RAB dari item: Σ volume × harga satuan (harga kosong = 0, bukan karangan). */
export function computeItemsTotal(items: readonly PricedItemLike[]): number {
  return items.reduce((sum, item) => {
    const volume = typeof item.volume === 'number' && Number.isFinite(item.volume) ? item.volume : 0;
    const price = typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice) ? item.unitPrice : 0;
    return sum + volume * price;
  }, 0);
}

const FIELD_LABEL: Record<ProposalField, string> = {
  unitPrice: 'Harga satuan',
  volume: 'Volume',
  description: 'Deskripsi',
};

export const proposalFieldLabel = (field: ProposalField): string => FIELD_LABEL[field];

let seq = 0;
const nextId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * Bangun usulan dari updates sebuah edit item. Hanya field yang benar-
 * benar berubah yang menjadi usulan; field lain diabaikan jujur.
 */
export function buildProposalsFromUpdates(input: {
  projectId: string;
  item: PricedItemLike & { description?: string };
  updates: Partial<Record<ProposalField, number | string>>;
  proposedBy: RoleId;
  now?: string;
}): RoleProposal[] {
  const account = getRoleAccount(input.proposedBy);
  const now = input.now ?? new Date().toISOString();
  const proposals: RoleProposal[] = [];
  const fields: ProposalField[] = ['unitPrice', 'volume', 'description'];
  for (const field of fields) {
    if (!(field in input.updates)) continue;
    const newValue = input.updates[field];
    if (newValue === undefined) continue;
    const oldRaw = field === 'description' ? input.item.description ?? '' : input.item[field];
    const oldValue: number | string = typeof oldRaw === 'number' ? oldRaw : field === 'description' ? String(oldRaw ?? '') : 0;
    if (oldValue === newValue) continue;
    proposals.push({
      id: nextId('usl'),
      projectId: input.projectId,
      itemId: input.item.id,
      itemLabel: input.item.description?.trim() || input.item.id,
      field,
      oldValue,
      newValue,
      proposedBy: input.proposedBy,
      proposedByName: account?.name ?? input.proposedBy,
      status: 'menunggu',
      createdAt: now,
    });
  }
  return proposals;
}

export function addProposals(state: RoleModelState, proposals: RoleProposal[]): RoleModelState {
  if (proposals.length === 0) return state;
  return { ...state, proposals: [...proposals, ...state.proposals] };
}

export interface DecideResult {
  ok: boolean;
  reason?: string;
  state: RoleModelState;
  /** Perubahan yang harus diterapkan pemanggil ke RAB resmi (hanya saat disetujui). */
  change?: { itemId: string; field: ProposalField; value: number | string };
  proposal?: RoleProposal;
}

/**
 * Putuskan sebuah usulan. Persetujuan hanya sah dari Estimator sesi PIN
 * tab ini; penolakan tidak mengubah RAB resmi sama sekali. Riwayat
 * sebelum → sesudah dicatat terpisah oleh recordHistory sesudah
 * pemanggil menerapkan perubahan dan mengukur total nyata.
 */
export function decideProposal(
  state: RoleModelState,
  proposalId: string,
  decision: 'disetujui' | 'ditolak',
  approver: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
  now?: string,
): DecideResult {
  const proposal = state.proposals.find((p) => p.id === proposalId);
  if (!proposal) return { ok: false, reason: 'Usulan tidak ditemukan.', state };
  if (proposal.status !== 'menunggu') {
    return { ok: false, reason: `Usulan sudah ${proposal.status} — tidak dapat diputuskan ulang.`, state, proposal };
  }
  if (!canApproveProposals(approver, pinVerifiedInTab)) {
    return { ok: false, reason: 'Hanya Estimator (sesi PIN) yang dapat menyetujui usulan perubahan dan update harga.', state, proposal };
  }
  const decided: RoleProposal = {
    ...proposal,
    status: decision,
    decidedBy: approver!.roleId as RoleId,
    decidedAt: now ?? new Date().toISOString(),
  };
  const nextState: RoleModelState = {
    ...state,
    proposals: state.proposals.map((p) => (p.id === proposalId ? decided : p)),
  };
  return {
    ok: true,
    state: nextState,
    proposal: decided,
    change: decision === 'disetujui'
      ? { itemId: proposal.itemId, field: proposal.field, value: proposal.newValue }
      : undefined,
  };
}

/** Terapkan perubahan yang disetujui ke daftar item (murni, untuk UI & suite). */
export function applyChangeToItems<T extends PricedItemLike>(
  items: readonly T[],
  change: { itemId: string; field: ProposalField; value: number | string },
): T[] {
  return items.map((item) =>
    item.id === change.itemId ? { ...item, [change.field]: change.value } : item,
  );
}

/** Catat riwayat sebelum → sesudah sesudah perubahan benar-benar diterapkan. */
export function recordHistory(
  state: RoleModelState,
  entry: Omit<RoleChangeHistory, 'id' | 'at'> & { at?: string },
): RoleModelState {
  const record: RoleChangeHistory = {
    ...entry,
    id: nextId('rwy'),
    at: entry.at ?? new Date().toISOString(),
  };
  return { ...state, history: [record, ...state.history] };
}

/** Persetujuan akhir Direksi atas RAB proyek. */
export function decideFinalApproval(
  state: RoleModelState,
  projectId: string,
  decision: 'disetujui' | 'ditolak',
  approver: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
  now?: string,
): { ok: boolean; reason?: string; state: RoleModelState } {
  if (!canApproveFinal(approver, pinVerifiedInTab)) {
    return { ok: false, reason: 'Hanya Direksi (sesi PIN) yang dapat memberi persetujuan akhir.', state };
  }
  const record: FinalApproval = {
    projectId,
    status: decision,
    by: approver!.roleId as RoleId,
    at: now ?? new Date().toISOString(),
  };
  return {
    ok: true,
    state: {
      ...state,
      finalApprovals: [
        record,
        ...state.finalApprovals.filter((f) => f.projectId !== projectId),
      ],
    },
  };
}

export const pendingProposalsForProject = (state: RoleModelState, projectId: string): RoleProposal[] =>
  state.proposals.filter((p) => p.projectId === projectId && p.status === 'menunggu');

export const historyForProject = (state: RoleModelState, projectId: string): RoleChangeHistory[] =>
  state.history.filter((h) => h.projectId === projectId);

export const finalApprovalForProject = (state: RoleModelState, projectId: string): FinalApproval =>
  state.finalApprovals.find((f) => f.projectId === projectId) ?? { projectId, status: 'menunggu' };

/** Format nilai usulan/riwayat untuk tampilan (Rp untuk harga, angka polos untuk volume). */
export function formatProposalValue(field: ProposalField, value: number | string): string {
  if (field === 'description') return String(value);
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  if (field === 'unitPrice') {
    return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
  }
  return num.toLocaleString('id-ID', { maximumFractionDigits: 4 });
}
