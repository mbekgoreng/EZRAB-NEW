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

import { resolveCapability, getRoleAccount, roleHasCapability, type RoleId } from '../auth/roleAccounts';
import { exportItemAmount } from '../export/priceIntegrity';
import { canTryout, TRYOUT_ROLE_META } from './serverRoleTryout';
import type { SkillRole } from '../ai-tools/skill-engine/types';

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
  /** Pengusul: role PIN demo, atau peran try-out EDITOR (Fix46-B). */
  proposedBy: RoleId | SkillRole;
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
  /**
   * Nama pelaku sebenarnya (Fix47) — label riwayat menampilkan aktor
   * ini, bukan teks tetap "Estimator". Absen pada catatan lama.
   */
  actorName?: string;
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
 * - 'perlu-pin' : Estimator sesi pulihan (PIN belum dimasukkan di tab
 *   ini) — edit ditolak jujur dengan jalan PIN ulang, TIDAK dijadikan
 *   usulan untuk diri sendiri (Fix46-B2).
 * - 'tanpa-sesi': tidak ada sesi role demo (auth nyata / mode tes Tamu) —
 *   perilaku lama dipertahankan, model role demo tidak campur tangan.
 */
export type OfficialEditDecision = 'langsung' | 'usulan' | 'ditolak' | 'perlu-pin' | 'tanpa-sesi';

export interface OfficialEditGate {
  kind: OfficialEditDecision;
  /** Alasan jujur untuk toast pada 'ditolak' / 'perlu-pin'. */
  reason?: string;
  /** Pengusul untuk kind 'usulan'. */
  proposedBy?: RoleId | SkillRole;
  proposedByName?: string;
  /** True bila edit 'langsung' wajib mencatat riwayat sebelum → sesudah. */
  recordHistory?: boolean;
  /**
   * Pelaku sebenarnya untuk kind 'langsung' (Fix47): riwayat wajib
   * menyebut role/nama pelaku aktif, bukan label tetap "Estimator".
   */
  actorRole?: RoleId | SkillRole;
  actorName?: string;
}

/**
 * SATU gerbang commit edit RAB resmi (Fix46-B + Fix47) — memeriksa
 * SEMUA sesi: PIN demo + try-out server + tamu/auth nyata. Dipakai
 * lapisan commit spreadsheet (RabEstimasiView), inspector, adopsi
 * harga, dan tambah item AHSP, agar tidak ada jalur commit yang lolos
 * intersepsi.
 *
 * Urutan (Fix47 — sesi PIN AKTIF adalah otoritas commit; try-out
 * hanya boleh MEMPERSEMPIT, tidak pernah memperlebar):
 * 1. Try-out eksplisit CLIENT/DIREKSI (lihat saja) -> ditolak jujur,
 *    total tidak bergerak (Fix46-B1: gerbang lama buta try-out dan
 *    jatuh ke 'tanpa-sesi' sehingga edit Klien tersimpan). Ini
 *    berlaku juga di atas sesi PIN Estimator (try-out memang untuk
 *    mencoba batas lihat-saja).
 * 2. Ada sesi PIN: keputusan SELALU dari sesi PIN aktif. Try-out
 *    ESTIMATOR/EDITOR/SUPER_ADMIN yang tertinggal dari pilihan lama
 *    TIDAK memperlebar sesi PIN lain — cacat live Push #46: sesi
 *    Direksi + try-out ESTIMATOR tertinggal menghasilkan 'langsung'
 *    dan edit Direksi tersimpan berlabel "edit langsung Estimator".
 *    Estimator PIN sesi -> langsung + riwayat (aktor = sesi aktif);
 *    Estimator sesi pulihan -> perlu-pin; role pengusul -> usulan;
 *    Direksi -> ditolak.
 * 3. Tanpa sesi PIN: try-out memutuskan — ESTIMATOR -> langsung +
 *    riwayat (aktor try-out); EDITOR (draf saja) -> usulan;
 *    SUPER_ADMIN -> perilaku lama mode tes owner.
 * 4. Tanpa sesi apa pun -> tanpa-sesi (perilaku lama dipertahankan).
 */
export function decideOfficialEditGate(input: {
  session: RoleSessionLike | null;
  pinVerifiedInTab: boolean;
  tryoutRole: SkillRole | null;
}): OfficialEditGate {
  const { session, pinVerifiedInTab, tryoutRole } = input;
  if (tryoutRole !== null && !canTryout(tryoutRole, 'edit')) {
    return {
      kind: 'ditolak',
      reason: tryoutRole === 'CLIENT'
        ? 'Mode lihat saja Klien — edit RAB tidak dapat disimpan. Klien hanya melihat RAB; perubahan dilakukan Estimator.'
        : 'Peran Direksi tidak mengedit RAB — gunakan persetujuan akhir di panel Usulan & Persetujuan.',
    };
  }
  if (session) {
    if (canEditOfficial(session, pinVerifiedInTab)) {
      return {
        kind: 'langsung',
        recordHistory: true,
        actorRole: session.roleId as RoleId,
        actorName: getRoleAccount(session.roleId)?.name ?? session.roleId,
      };
    }
    if (roleHasCapability(session.roleId, 'edit-official')) {
      return {
        kind: 'perlu-pin',
        reason: 'Sesi Estimator dipulihkan — masukkan PIN Estimator di panel Usulan & Persetujuan untuk mengedit RAB resmi. Edit tidak dijadikan usulan untuk diri sendiri.',
      };
    }
    if (canPropose(session, pinVerifiedInTab)) {
      return {
        kind: 'usulan',
        proposedBy: session.roleId as RoleId,
        proposedByName: getRoleAccount(session.roleId)?.name ?? session.roleId,
      };
    }
    return {
      kind: 'ditolak',
      reason: session.roleId === 'direksi'
        ? 'Role Direksi tidak mengedit RAB — gunakan persetujuan akhir di panel Usulan & Persetujuan.'
        : 'Role ini tidak punya izin mengedit RAB resmi.',
    };
  }
  if (tryoutRole === 'ESTIMATOR') {
    return {
      kind: 'langsung',
      recordHistory: true,
      actorRole: 'ESTIMATOR',
      actorName: TRYOUT_ROLE_META.ESTIMATOR.label,
    };
  }
  if (tryoutRole === 'EDITOR') {
    return { kind: 'usulan', proposedBy: 'EDITOR', proposedByName: TRYOUT_ROLE_META.EDITOR.label };
  }
  return { kind: 'tanpa-sesi' };
}

/** Pandangan PIN-saja dari gerbang (kompatibilitas suite lama). */
export function decideOfficialEdit(
  session: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
): OfficialEditDecision {
  return decideOfficialEditGate({ session, pinVerifiedInTab, tryoutRole: null }).kind;
}

/**
 * Keadaan penyetuju untuk render panel & keputusan — SATU sumber yang
 * sama dipakai tombol (render) dan decideProposal/decideFinalApproval
 * (keputusan), agar render pertama deterministik (Fix46-B3):
 * - canApprove: tombol persetujuan aktif.
 * - needsPin: sesi Estimator/Direksi pulihan — tampilkan PIN ulang,
 *   bukan ketiadaan tombol yang senyap.
 * - blockedByTryout: try-out lihat-saja eksplisit mempersempit izin.
 */
export interface ApproverState {
  canApprove: boolean;
  needsPin: boolean;
  blockedByTryout: boolean;
}

export function resolveProposalApproverState(
  session: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
  tryoutRole: SkillRole | null,
): ApproverState {
  const blockedByTryout = tryoutRole === 'CLIENT' || tryoutRole === 'DIREKSI';
  const needsPin = !!session && roleHasCapability(session.roleId, 'approve-proposals') && !pinVerifiedInTab;
  return {
    canApprove: canApproveProposals(session, pinVerifiedInTab) && !blockedByTryout,
    needsPin,
    blockedByTryout,
  };
}

export function resolveFinalApproverState(
  session: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
  tryoutRole: SkillRole | null,
): ApproverState {
  const blockedByTryout = tryoutRole === 'CLIENT';
  const needsPin = !!session && roleHasCapability(session.roleId, 'approve-final') && !pinVerifiedInTab;
  return {
    canApprove: canApproveFinal(session, pinVerifiedInTab) && !blockedByTryout,
    needsPin,
    blockedByTryout,
  };
}

// ---------------------------------------------------------------------------
// Total & penerapan perubahan (murni — dipakai UI dan suite)
// ---------------------------------------------------------------------------

export interface PricedItemLike {
  id: string;
  volume?: number | null;
  unitPrice?: number | null;
  description?: string;
  /** Jumlah baris tersimpan (terbulatkan per item) — sumber total resmi tampil. */
  amount?: number | null;
  totalPrice?: number | null;
  priceStatus?: string;
}

/** Total RAB dari item: Σ volume × harga satuan (harga kosong = 0, bukan karangan). */
export function computeItemsTotal(items: readonly PricedItemLike[]): number {
  return items.reduce((sum, item) => {
    const volume = typeof item.volume === 'number' && Number.isFinite(item.volume) ? item.volume : 0;
    const price = typeof item.unitPrice === 'number' && Number.isFinite(item.unitPrice) ? item.unitPrice : 0;
    return sum + volume * price;
  }, 0);
}

/**
 * Total resmi RAB — SATU sumber dengan total yang ditampilkan
 * spreadsheet (Fix47): Σ exportItemAmount(item) (amount tersimpan
 * terbulatkan per item menang; item PRICE_UNRESOLVED tidak ikut).
 * Riwayat sebelum → sesudah WAJIB memakai total ini, bukan
 * computeItemsTotal mentah — cacat live Push #46: total riwayat
 * konsisten Rp2 di atas total resmi tampil karena dua sumber total
 * berbeda (pecahan volume×harga tak terbulatkan vs amount per item).
 */
export function computeOfficialTotal(items: readonly PricedItemLike[]): number {
  return items.reduce((sum, item) => sum + (exportItemAmount(item) ?? 0), 0);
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
  proposedBy: RoleId | SkillRole;
  now?: string;
}): RoleProposal[] {
  const account = getRoleAccount(input.proposedBy);
  const tryoutMeta = (TRYOUT_ROLE_META as Partial<Record<string, { label: string }>>)[input.proposedBy];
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
      proposedByName: account?.name ?? tryoutMeta?.label ?? input.proposedBy,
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
  tryoutRole?: SkillRole | null,
): DecideResult {
  const proposal = state.proposals.find((p) => p.id === proposalId);
  if (!proposal) return { ok: false, reason: 'Usulan tidak ditemukan.', state };
  if (proposal.status !== 'menunggu') {
    return { ok: false, reason: `Usulan sudah ${proposal.status} — tidak dapat diputuskan ulang.`, state, proposal };
  }
  const approverState = resolveProposalApproverState(approver, pinVerifiedInTab, tryoutRole ?? null);
  if (!approverState.canApprove) {
    return {
      ok: false,
      reason: approverState.blockedByTryout
        ? 'Mode try-out lihat-saja — persetujuan usulan hanya untuk Estimator (sesi PIN) tanpa mode lihat-saja.'
        : approverState.needsPin
          ? 'Sesi Estimator dipulihkan — masukkan PIN Estimator di panel Usulan & Persetujuan untuk memutuskan usulan.'
          : 'Hanya Estimator (sesi PIN) yang dapat menyetujui usulan perubahan dan update harga.',
      state,
      proposal,
    };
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

/**
 * Persetujuan akhir Direksi atas RAB proyek. Urutan owner (Fix46-B4):
 * usulan diputuskan Estimator dulu — persetujuan akhir terblokir
 * selama masih ada usulan menunggu untuk proyek itu, dengan pesan
 * jujur yang menyebut jumlahnya.
 */
export function decideFinalApproval(
  state: RoleModelState,
  projectId: string,
  decision: 'disetujui' | 'ditolak',
  approver: RoleSessionLike | null,
  pinVerifiedInTab: boolean,
  now?: string,
  tryoutRole?: SkillRole | null,
): { ok: boolean; reason?: string; state: RoleModelState } {
  const approverState = resolveFinalApproverState(approver, pinVerifiedInTab, tryoutRole ?? null);
  if (!approverState.canApprove) {
    return {
      ok: false,
      reason: approverState.blockedByTryout
        ? 'Mode lihat saja Klien — persetujuan akhir hanya untuk Direksi (sesi PIN).'
        : approverState.needsPin
          ? 'Sesi Direksi dipulihkan — masukkan PIN Direksi di panel Usulan & Persetujuan untuk memberi persetujuan akhir.'
          : 'Hanya Direksi (sesi PIN) yang dapat memberi persetujuan akhir.',
      state,
    };
  }
  const pending = pendingProposalsForProject(state, projectId);
  if (pending.length > 0) {
    return {
      ok: false,
      reason: `Persetujuan akhir terblokir: ${pending.length} usulan masih menunggu keputusan Estimator. Usulan diputuskan Estimator dulu sebelum Direksi memberi persetujuan akhir.`,
      state,
    };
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
