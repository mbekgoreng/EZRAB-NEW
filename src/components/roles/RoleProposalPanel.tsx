/**
 * Panel Usulan & Persetujuan — model role owner 2026-12-08.
 *
 * - Role pengusul (QS/Kontraktor/Konsultan/Project Team) melihat
 *   usulannya berstatus menunggu; angka resmi tidak bergerak.
 * - Estimator menyetujui/menolak usulan (termasuk update harga);
 *   persetujuan diterapkan pemanggil ke RAB resmi dan riwayat
 *   sebelum → sesudah tercatat.
 * - Direksi melihat riwayat dan memberi persetujuan akhir RAB —
 *   terblokir selama masih ada usulan menunggu keputusan Estimator
 *   (urutan owner, Fix46-B4).
 * - Tanpa sesi role demo panel tidak tampil (jalur auth nyata dan
 *   mode tes Tamu tidak berubah).
 *
 * Fix46-B3: tombol persetujuan dirender deterministik dari
 * ApproverState yang sama yang dipakai decideProposal/
 * decideFinalApproval — dihitung sinkron saat render dari sesi +
 * PIN sesi + try-out eksplisit, tanpa bergantung efek yang terlambat.
 * Sesi Estimator/Direksi yang dipulihkan (reload/deep-link, PIN belum
 * dimasukkan di tab ini) menampilkan formulir PIN ulang yang terlihat
 * pada render pertama, bukan ketiadaan tombol yang senyap.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, History, Inbox, KeyRound, ShieldCheck, XCircle } from 'lucide-react';
import { useRole } from '../../auth/RoleContext';
import { roleHasCapability } from '../../auth/roleAccounts';
import {
  ROLE_MODEL_CHANGED_EVENT,
  canViewHistory,
  decideFinalApproval,
  decideProposal,
  finalApprovalForProject,
  formatProposalValue,
  historyForProject,
  loadRoleModelState,
  pendingProposalsForProject,
  proposalFieldLabel,
  resolveFinalApproverState,
  resolveProposalApproverState,
  saveRoleModelState,
  type ProposalField,
  type RoleModelState,
  type RoleProposal,
} from '../../roles/roleProposals';
import {
  TRYOUT_ROLE_CHANGED_EVENT,
  readExplicitTryoutRole,
} from '../../roles/serverRoleTryout';
import type { SkillRole } from '../../ai-tools/skill-engine/types';

interface RoleProposalPanelProps {
  projectId: string;
  /** Terapkan perubahan yang disetujui ke RAB resmi + catat riwayat (pemanggil). */
  onApplyApprovedChange: (
    change: { itemId: string; field: ProposalField; value: number | string },
    proposal: RoleProposal,
  ) => void;
  showToast: (msg: string) => void;
}

const fmtRp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export const RoleProposalPanel: React.FC<RoleProposalPanelProps> = ({ projectId, onApplyApprovedChange, showToast }) => {
  const { activeRole, session, pinVerifiedInTab, loginWithPin } = useRole();
  const [state, setState] = useState<RoleModelState>(() => loadRoleModelState());
  const [tryoutRole, setTryoutRole] = useState<SkillRole | null>(() => readExplicitTryoutRole());
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const refresh = useCallback(() => setState(loadRoleModelState()), []);
  useEffect(() => {
    refresh();
    const refreshTryout = () => setTryoutRole(readExplicitTryoutRole());
    refreshTryout();
    window.addEventListener(ROLE_MODEL_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener(TRYOUT_ROLE_CHANGED_EVENT, refreshTryout);
    window.addEventListener('storage', refreshTryout);
    return () => {
      window.removeEventListener(ROLE_MODEL_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener(TRYOUT_ROLE_CHANGED_EVENT, refreshTryout);
      window.removeEventListener('storage', refreshTryout);
    };
  }, [refresh, projectId]);

  if (!activeRole || !session) return null;

  const pending = pendingProposalsForProject(state, projectId);
  const history = historyForProject(state, projectId);
  const finalApproval = finalApprovalForProject(state, projectId);
  // Satu keadaan penyetuju untuk render DAN keputusan (Fix46-B3).
  const proposalApprover = resolveProposalApproverState(session, pinVerifiedInTab, tryoutRole);
  const finalApprover = resolveFinalApproverState(session, pinVerifiedInTab, tryoutRole);
  const isEstimatorApprover = proposalApprover.canApprove;
  const showHistory = canViewHistory(session, pinVerifiedInTab);
  const isDireksiSession = roleHasCapability(session.roleId, 'approve-final');
  const finalBlockedByPending = pending.length > 0;

  const handleVerifyPin = () => {
    const result = loginWithPin(session.roleId, pinInput);
    if (result.ok) {
      setPinInput('');
      setPinError(null);
      showToast(`PIN ${activeRole.name} terverifikasi — aksi persetujuan aktif di tab ini.`);
    } else {
      setPinError('PIN salah — periksa kembali PIN role ini.');
    }
  };

  const pinForm = (roleName: string, purpose: string) => (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
        border: '1px solid #fde68a', borderRadius: '10px', padding: '10px 12px', background: '#fffbeb', marginTop: '12px',
      }}
    >
      <KeyRound size={16} color="#b45309" />
      <span style={{ fontSize: '12.5px', color: '#92400e', flex: 1, minWidth: '220px' }}>
        Sesi {roleName} dipulihkan — masukkan PIN {roleName} untuk {purpose}.
      </span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={`PIN ${roleName}`}
        placeholder="••••••"
        value={pinInput}
        maxLength={6}
        onChange={(e) => { setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleVerifyPin(); } }}
        style={{
          width: '130px', height: '36px', padding: '0 10px', borderRadius: '8px',
          border: '1px solid #fcd34d', background: '#fff', fontSize: '15px', fontWeight: 700,
          letterSpacing: '0.3em', textAlign: 'center', color: '#0f172a', outline: 'none',
        }}
      />
      <button
        type="button"
        onClick={handleVerifyPin}
        disabled={pinInput.length !== 6}
        style={{
          padding: '8px 14px', borderRadius: '999px', border: 'none',
          background: pinInput.length === 6 ? '#b45309' : '#d6d3d1', color: '#fff',
          fontSize: '12.5px', fontWeight: 700, cursor: pinInput.length === 6 ? 'pointer' : 'not-allowed',
        }}
      >
        Verifikasi PIN
      </button>
      {pinError && <span style={{ fontSize: '12px', color: '#991b1b', width: '100%' }}>{pinError}</span>}
    </div>
  );

  const handleDecide = (proposal: RoleProposal, decision: 'disetujui' | 'ditolak') => {
    const result = decideProposal(state, proposal.id, decision, session, pinVerifiedInTab, undefined, tryoutRole);
    if (!result.ok) {
      showToast(result.reason ?? 'Usulan tidak dapat diputuskan.');
      return;
    }
    saveRoleModelState(result.state);
    setState(result.state);
    if (result.change && result.proposal) {
      onApplyApprovedChange(result.change, result.proposal);
      showToast(`Usulan ${proposalFieldLabel(proposal.field)} "${proposal.itemLabel}" disetujui — RAB resmi diperbarui, riwayat sebelum → sesudah tercatat.`);
    } else {
      showToast(`Usulan "${proposal.itemLabel}" ditolak — RAB resmi tidak berubah.`);
    }
  };

  const handleFinal = (decision: 'disetujui' | 'ditolak') => {
    const result = decideFinalApproval(state, projectId, decision, session, pinVerifiedInTab, undefined, tryoutRole);
    if (!result.ok) {
      showToast(result.reason ?? 'Persetujuan akhir tidak dapat diberikan.');
      return;
    }
    saveRoleModelState(result.state);
    setState(result.state);
    showToast(decision === 'disetujui' ? 'RAB disetujui final oleh Direksi.' : 'RAB ditolak Direksi — perlu perbaikan sebelum diajukan lagi.');
  };

  return (
    <section
      aria-label="Usulan dan persetujuan role"
      style={{
        border: '1px solid var(--ez-color-border-line, #d7e0ec)',
        borderRadius: '14px',
        background: 'var(--ez-color-surface, #fff)',
        padding: '16px 18px',
        marginBottom: '16px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <Inbox size={18} color="#2563eb" />
        <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>Usulan &amp; Persetujuan</h3>
        <span style={{ fontSize: '11.5px', color: '#64748b' }}>
          Estimator editor resmi · role lain mengusulkan · harga berlaku sesudah persetujuan Estimator
        </span>
        <span
          style={{
            marginLeft: 'auto', fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '999px',
            background: finalApproval.status === 'disetujui' ? '#f0fdf4' : finalApproval.status === 'ditolak' ? '#fef2f2' : '#fffbeb',
            color: finalApproval.status === 'disetujui' ? '#166534' : finalApproval.status === 'ditolak' ? '#991b1b' : '#92400e',
            border: '1px solid currentColor',
          }}
        >
          Persetujuan akhir Direksi: {finalApproval.status}
        </span>
      </div>

      {proposalApprover.needsPin && pending.length > 0 && pinForm(activeRole.name, 'menyetujui atau menolak usulan')}

      {pending.length === 0 ? (
        <p style={{ fontSize: '12.5px', color: '#64748b', margin: '10px 0 0' }}>
          Tidak ada usulan menunggu untuk proyek ini.
          {activeRole.id !== 'estimator' && activeRole.id !== 'direksi'
            ? ' Edit sel harga/volume di spreadsheet akan menjadi usulan di sini.'
            : ''}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
          {pending.map((p) => (
            <div
              key={p.id}
              style={{
                display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
                border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px', background: '#f8fafc',
              }}
            >
              <div style={{ flex: 1, minWidth: '220px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{p.itemLabel}</div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                  {proposalFieldLabel(p.field)}: {formatProposalValue(p.field, p.oldValue)} →{' '}
                  <strong>{formatProposalValue(p.field, p.newValue)}</strong>
                  {' · '}diusulkan {p.proposedByName} · {fmtDate(p.createdAt)} ·{' '}
                  <span style={{ color: '#92400e', fontWeight: 700 }}>menunggu persetujuan Estimator</span>
                </div>
              </div>
              {isEstimatorApprover ? (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => handleDecide(p, 'disetujui')}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px',
                      borderRadius: '999px', border: 'none', background: '#1d4ed8', color: '#fff',
                      fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    <CheckCircle2 size={15} /> Setujui
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecide(p, 'ditolak')}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px',
                      borderRadius: '999px', border: '1px solid #fecaca', background: '#fef2f2', color: '#991b1b',
                      fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    <XCircle size={15} /> Tolak
                  </button>
                </div>
              ) : proposalApprover.needsPin ? (
                <span style={{ fontSize: '11.5px', color: '#92400e', fontWeight: 700 }}>Menunggu verifikasi PIN Estimator</span>
              ) : proposalApprover.blockedByTryout ? (
                <span style={{ fontSize: '11.5px', color: '#64748b' }}>Mode try-out lihat-saja — persetujuan hanya untuk Estimator</span>
              ) : (
                <span style={{ fontSize: '11.5px', color: '#64748b' }}>Total resmi belum berubah</span>
              )}
            </div>
          ))}
        </div>
      )}

      {isDireksiSession && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <ShieldCheck size={16} color="#b45309" />
            <span style={{ fontSize: '12.5px', color: '#475569' }}>Persetujuan akhir RAB proyek ini:</span>
            <button
              type="button"
              onClick={() => handleFinal('disetujui')}
              disabled={!finalApprover.canApprove || finalBlockedByPending}
              style={{
                padding: '7px 14px', borderRadius: '999px', border: 'none',
                background: finalApprover.canApprove && !finalBlockedByPending ? '#b45309' : '#d6d3d1',
                color: '#fff', fontSize: '12.5px', fontWeight: 700,
                cursor: finalApprover.canApprove && !finalBlockedByPending ? 'pointer' : 'not-allowed',
              }}
            >
              Setujui final
            </button>
            <button
              type="button"
              onClick={() => handleFinal('ditolak')}
              disabled={!finalApprover.canApprove || finalBlockedByPending}
              style={{
                padding: '7px 14px', borderRadius: '999px', border: '1px solid #fecaca',
                background: finalApprover.canApprove && !finalBlockedByPending ? '#fef2f2' : '#f5f5f4',
                color: '#991b1b', fontSize: '12.5px', fontWeight: 700,
                cursor: finalApprover.canApprove && !finalBlockedByPending ? 'pointer' : 'not-allowed',
              }}
            >
              Tolak
            </button>
          </div>
          {finalBlockedByPending && (
            <p style={{ fontSize: '12px', color: '#92400e', margin: '8px 0 0' }}>
              Persetujuan akhir terblokir: {pending.length} usulan masih menunggu keputusan Estimator. Usulan diputuskan Estimator dulu sebelum Direksi memberi persetujuan akhir.
            </p>
          )}
          {finalApprover.blockedByTryout && (
            <p style={{ fontSize: '12px', color: '#64748b', margin: '8px 0 0' }}>
              Mode lihat saja Klien — persetujuan akhir hanya untuk Direksi (sesi PIN) tanpa mode lihat-saja.
            </p>
          )}
          {finalApprover.needsPin && pinForm(activeRole.name, 'memberi persetujuan akhir')}
        </div>
      )}

      {showHistory && history.length > 0 && (
        <div style={{ marginTop: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <History size={15} color="#2563eb" />
            <span style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>Riwayat perubahan (sebelum → sesudah)</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
            {history.slice(0, 12).map((h) => (
              <div key={h.id} style={{ fontSize: '12px', color: '#475569', borderLeft: '3px solid #bfdbfe', paddingLeft: '10px' }}>
                <strong style={{ color: '#0f172a' }}>{h.itemLabel}</strong> · {proposalFieldLabel(h.field)}:{' '}
                {formatProposalValue(h.field, h.before)} → <strong>{formatProposalValue(h.field, h.after)}</strong>
                {' · '}total {fmtRp(h.totalBefore)} → {fmtRp(h.totalAfter)}
                {' · '}{h.source === 'usulan' ? `usulan disetujui ${h.actorName ?? 'Estimator'}` : `edit langsung ${h.actorName ?? 'Estimator'}`} · {fmtDate(h.at)}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

export default RoleProposalPanel;
