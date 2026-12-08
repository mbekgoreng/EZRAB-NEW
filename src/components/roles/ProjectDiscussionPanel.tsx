/**
 * Panel Diskusi Proyek — menu Diskusi per proyek (keputusan owner
 * 2026-12-08, mockup ACC; calon Push #47).
 *
 * - Daftar topik kiri (filter kategori/belum dibaca, cari), isi
 *   utas kanan, kesimpulan tersemat di atas isi.
 * - Visibilitas ditegakkan lapisan data (projectDiscussions):
 *   sesi Klien hanya menerima utas "dengan Klien" miliknya dari
 *   listThreadsForActor/getThreadForActor — utas internal tidak
 *   pernah sampai ke komponen ini untuk Klien.
 * - Tombol Buat Usulan dari utas memakai jalur usulan yang ada
 *   (roleProposals) dan menautkan id usulan ke utas; angka resmi
 *   tidak bergerak sebelum persetujuan Estimator di panel
 *   Usulan & Persetujuan.
 * - Tanpa sesi role demo / try-out eksplisit panel tidak tampil
 *   (jalur auth nyata dan mode tes Tamu tidak berubah).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  FilePlus2,
  MessagesSquare,
  Pin,
  Plus,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useRole } from '../../auth/RoleContext';
import { getRoleAccount } from '../../auth/roleAccounts';
import { useI18n } from '../../i18n/I18nContext';
import {
  ROLE_MODEL_CHANGED_EVENT,
  decideOfficialEditGate,
  formatProposalValue,
  loadRoleModelState,
  saveRoleModelState,
  type PricedItemLike,
  type ProposalField,
  type RoleModelState,
} from '../../roles/roleProposals';
import {
  DISCUSSION_CATEGORIES,
  DISCUSSION_CHANGED_EVENT,
  DISCUSSION_STATUSES,
  createProposalFromThread,
  createThread,
  isThreadUnread,
  listThreadsForActor,
  loadDiscussionState,
  markThreadRead,
  pinConclusion,
  proposalLinksForThread,
  replyToThread,
  resolveDiscussionActor,
  saveDiscussionState,
  setThreadStatus,
  type DiscussionCategory,
  type DiscussionState,
  type DiscussionStatus,
  type DiscussionTarget,
  type DiscussionThread,
  type DiscussionVisibility,
} from '../../roles/projectDiscussions';
import {
  TRYOUT_ROLE_CHANGED_EVENT,
  readExplicitTryoutRole,
} from '../../roles/serverRoleTryout';
import type { SkillRole } from '../../ai-tools/skill-engine/types';

interface ProjectDiscussionPanelProps {
  projectId: string;
  items: readonly (PricedItemLike & { description?: string })[];
  showToast: (msg: string) => void;
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const CAT_KEY: Record<DiscussionCategory, string> = {
  'harga-material': 'diskusi.cat_harga_material',
  'permintaan-klien': 'diskusi.cat_permintaan_klien',
  'arahan-direksi': 'diskusi.cat_arahan_direksi',
  teknis: 'diskusi.cat_teknis',
  jadwal: 'diskusi.cat_jadwal',
  umum: 'diskusi.cat_umum',
};

const STATUS_KEY: Record<DiscussionStatus, string> = {
  terbuka: 'diskusi.status_terbuka',
  'menunggu-keputusan': 'diskusi.status_menunggu',
  selesai: 'diskusi.status_selesai',
};

const CAT_COLOR: Record<DiscussionCategory, { bg: string; fg: string }> = {
  'harga-material': { bg: '#e3eefb', fg: '#1763b6' },
  'permintaan-klien': { bg: '#fdeee1', fg: '#b45309' },
  'arahan-direksi': { bg: '#ece6fa', fg: '#6b4bb8' },
  teknis: { bg: '#ddf2ef', fg: '#0f766e' },
  jadwal: { bg: '#fdf0d3', fg: '#9a6206' },
  umum: { bg: '#eef1f5', fg: '#475569' },
};

const STATUS_COLOR: Record<DiscussionStatus, { bg: string; fg: string }> = {
  terbuka: { bg: '#e3eefb', fg: '#1d4ed8' },
  'menunggu-keputusan': { bg: '#fffbeb', fg: '#92400e' },
  selesai: { bg: '#f0fdf4', fg: '#166534' },
};

type Filter = 'semua' | 'belum-dibaca' | DiscussionCategory;

export const ProjectDiscussionPanel: React.FC<ProjectDiscussionPanelProps> = ({ projectId, items, showToast }) => {
  const { session, pinVerifiedInTab } = useRole();
  const { t } = useI18n();
  const [discState, setDiscState] = useState<DiscussionState>(() => loadDiscussionState());
  const [roleState, setRoleState] = useState<RoleModelState>(() => loadRoleModelState());
  const [tryoutRole, setTryoutRole] = useState<SkillRole | null>(() => readExplicitTryoutRole());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('semua');
  const [search, setSearch] = useState('');
  const [replyText, setReplyText] = useState('');
  const [conclusionText, setConclusionText] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showProposal, setShowProposal] = useState(false);
  const [newForm, setNewForm] = useState({
    title: '', category: 'harga-material' as DiscussionCategory,
    visibility: 'internal' as DiscussionVisibility, target: 'semua' as DiscussionTarget,
    relatedItemLabel: '', message: '',
  });
  const [proposalForm, setProposalForm] = useState({ itemId: '', field: 'unitPrice' as ProposalField, newValue: '' });

  const refresh = useCallback(() => {
    setDiscState(loadDiscussionState());
    setRoleState(loadRoleModelState());
  }, []);
  useEffect(() => {
    refresh();
    const refreshTryout = () => setTryoutRole(readExplicitTryoutRole());
    refreshTryout();
    window.addEventListener(DISCUSSION_CHANGED_EVENT, refresh);
    window.addEventListener(ROLE_MODEL_CHANGED_EVENT, refresh);
    window.addEventListener(TRYOUT_ROLE_CHANGED_EVENT, refreshTryout);
    window.addEventListener('storage', refresh);
    window.addEventListener('storage', refreshTryout);
    return () => {
      window.removeEventListener(DISCUSSION_CHANGED_EVENT, refresh);
      window.removeEventListener(ROLE_MODEL_CHANGED_EVENT, refresh);
      window.removeEventListener(TRYOUT_ROLE_CHANGED_EVENT, refreshTryout);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('storage', refreshTryout);
    };
  }, [refresh, projectId]);

  const actor = useMemo(
    () => resolveDiscussionActor({ session, pinVerifiedInTab, tryoutRole }),
    [session, pinVerifiedInTab, tryoutRole],
  );

  const threads = useMemo(
    () => (actor ? listThreadsForActor(discState, projectId, actor) : []),
    [discState, projectId, actor],
  );
  const visibleThreads = useMemo(() => {
    if (!actor) return [];
    const q = search.trim().toLowerCase();
    return threads.filter((th) => {
      if (filter === 'belum-dibaca' && !isThreadUnread(th, actor)) return false;
      if (filter !== 'semua' && filter !== 'belum-dibaca' && th.category !== filter) return false;
      if (q && !`${th.title} ${th.messages.map((m) => m.body).join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [threads, filter, search, actor]);

  const selected: DiscussionThread | null = useMemo(
    () => threads.find((th) => th.id === selectedId) ?? visibleThreads[0] ?? null,
    [threads, selectedId, visibleThreads],
  );

  // Membuka utas menandainya dibaca untuk sesi ini.
  useEffect(() => {
    if (!actor || !selected) return;
    if (!isThreadUnread(selected, actor)) return;
    const result = markThreadRead(discState, selected.id, actor);
    if (result.ok) {
      saveDiscussionState(result.state);
      setDiscState(result.state);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, actor?.key]);

  if (!actor) return null;

  const unreadTotal = threads.filter((th) => isThreadUnread(th, actor)).length;
  const isKlien = actor.kind === 'klien';
  const canPin = actor.kind === 'superadmin' || actor.roleId === 'estimator' || actor.roleId === 'direksi'
    || actor.tryoutRole === 'ESTIMATOR' || actor.tryoutRole === 'DIREKSI';
  const gate = decideOfficialEditGate({ session, pinVerifiedInTab, tryoutRole });
  const canProposeFromThread = !isKlien && (gate.kind === 'usulan' || gate.kind === 'langsung' || actor.kind === 'superadmin');
  const proposalLinks = selected ? proposalLinksForThread(roleState, selected) : [];

  const persistDisc = (next: DiscussionState) => {
    saveDiscussionState(next);
    setDiscState(next);
  };

  const handleCreate = () => {
    const result = createThread(discState, actor, {
      projectId,
      category: newForm.category,
      visibility: newForm.visibility,
      title: newForm.title,
      openingMessage: newForm.message,
      target: newForm.target,
      relatedItemLabel: newForm.relatedItemLabel,
    });
    if (!result.ok || !result.thread) {
      showToast(result.reason ?? t('diskusi.empty_list'));
      return;
    }
    persistDisc(result.state);
    setSelectedId(result.thread.id);
    setShowNew(false);
    setNewForm({ title: '', category: 'harga-material', visibility: 'internal', target: 'semua', relatedItemLabel: '', message: '' });
    showToast(`${t('diskusi.create')}: "${result.thread.title}"`);
  };

  const handleReply = () => {
    if (!selected) return;
    const result = replyToThread(discState, selected.id, actor, replyText);
    if (!result.ok) {
      showToast(result.reason ?? t('diskusi.reply_ph'));
      return;
    }
    persistDisc(result.state);
    setReplyText('');
  };

  const handleStatus = (status: DiscussionStatus) => {
    if (!selected) return;
    const result = setThreadStatus(discState, selected.id, actor, status);
    if (!result.ok) {
      showToast(result.reason ?? t('diskusi.change_status'));
      return;
    }
    persistDisc(result.state);
  };

  const handlePin = () => {
    if (!selected) return;
    const result = pinConclusion(discState, selected.id, actor, conclusionText);
    if (!result.ok) {
      showToast(result.reason ?? t('diskusi.pin_conclusion'));
      return;
    }
    persistDisc(result.state);
    setConclusionText('');
    showToast(t('diskusi.conclusion'));
  };

  const handleProposal = () => {
    if (!selected) return;
    const item = items.find((i) => i.id === proposalForm.itemId) ?? items[0];
    if (!item) {
      showToast(t('diskusi.proposal_item'));
      return;
    }
    const raw = proposalForm.newValue.trim();
    const newValue: number | string = proposalForm.field === 'description'
      ? raw
      : Number(raw.replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.'));
    if (proposalForm.field !== 'description' && !Number.isFinite(newValue as number)) {
      showToast(t('diskusi.proposal_new_value'));
      return;
    }
    const result = createProposalFromThread({
      discussionState: discState,
      roleState,
      threadId: selected.id,
      actor,
      session,
      pinVerifiedInTab,
      tryoutRole,
      item,
      field: proposalForm.field,
      newValue,
    });
    if (!result.ok) {
      showToast(result.reason ?? t('diskusi.create_proposal'));
      return;
    }
    saveRoleModelState(result.roleState);
    setRoleState(result.roleState);
    persistDisc(result.discussionState);
    setShowProposal(false);
    setProposalForm({ itemId: '', field: 'unitPrice', newValue: '' });
    showToast(t('diskusi.proposal_waiting'));
  };

  const chip = (label: string, active: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      style={{
        padding: '6px 12px', borderRadius: '999px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
        border: active ? '1px solid #1d4ed8' : '1px solid #d7e0ec',
        background: active ? '#1d4ed8' : '#fff', color: active ? '#fff' : '#475569',
      }}
    >
      {label}
    </button>
  );

  const badge = (text: string, bg: string, fg: string) => (
    <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: bg, color: fg, whiteSpace: 'nowrap' }}>
      {text}
    </span>
  );

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '9px 10px', borderRadius: '8px', border: '1px solid #d7e0ec',
    background: '#fff', fontSize: '13px', color: '#0f172a', outline: 'none', boxSizing: 'border-box',
  };
  const labelStyle: React.CSSProperties = { fontSize: '12px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '5px' };

  const modal = (title: string, onClose: () => void, children: React.ReactNode) => (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 80,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{ background: '#fff', borderRadius: '14px', padding: '20px', width: '560px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
          <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>{title}</h4>
          <button type="button" onClick={onClose} aria-label={t('diskusi.cancel')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748b' }}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );

  return (
    <section
      aria-label={t('diskusi.title')}
      style={{
        border: '1px solid var(--ez-color-border-line, #d7e0ec)',
        borderRadius: '14px',
        background: 'var(--ez-color-surface, #fff)',
        padding: '16px 18px',
        marginBottom: '16px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <MessagesSquare size={18} color="#2563eb" />
        <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>{t('diskusi.title')}</h3>
        <span style={{ fontSize: '11.5px', color: '#64748b' }}>{t('diskusi.subtitle')}</span>
        {unreadTotal > 0 && badge(`${unreadTotal} ${t('diskusi.unread')}`, '#fef2f2', '#991b1b')}
        <button
          type="button"
          onClick={() => setShowNew(true)}
          style={{
            marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px',
            padding: '8px 14px', borderRadius: '999px', border: 'none', background: '#1d4ed8',
            color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
          }}
        >
          <Plus size={15} /> {t('diskusi.new_thread')}
        </button>
      </div>
      <p style={{ fontSize: '11.5px', color: '#64748b', margin: '8px 0 0' }}>{t('diskusi.flow_note')}</p>
      {isKlien && (
        <p style={{ fontSize: '11.5px', color: '#92400e', margin: '6px 0 0' }}>{t('diskusi.client_note')}</p>
      )}

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginTop: '12px' }}>
        {chip(t('diskusi.filter_all'), filter === 'semua', () => setFilter('semua'))}
        {chip(t('diskusi.filter_unread'), filter === 'belum-dibaca', () => setFilter('belum-dibaca'))}
        {DISCUSSION_CATEGORIES.filter((c) => !isKlien || c === 'permintaan-klien').map((c) =>
          chip(t(CAT_KEY[c]), filter === c, () => setFilter(c)),
        )}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' }}>
          <Search size={14} color="#64748b" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('diskusi.search_ph')}
            aria-label={t('diskusi.search_ph')}
            style={{ ...inputStyle, width: '190px', padding: '7px 10px' }}
          />
        </span>
      </div>

      <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '12px' }}>
        <div style={{ flex: '1 1 260px', minWidth: '240px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {visibleThreads.length === 0 && (
            <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0 }}>{t('diskusi.empty_list')}</p>
          )}
          {visibleThreads.map((th) => {
            const unread = isThreadUnread(th, actor);
            const last = th.messages[th.messages.length - 1];
            const active = selected?.id === th.id;
            return (
              <button
                key={th.id}
                type="button"
                onClick={() => setSelectedId(th.id)}
                style={{
                  textAlign: 'left', border: active ? '1px solid #1d4ed8' : '1px solid #e2e8f0',
                  borderRadius: '10px', padding: '10px 12px', background: active ? '#eff6ff' : '#f8fafc', cursor: 'pointer',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  {th.category === 'arahan-direksi' && <Pin size={13} color="#6b4bb8" />}
                  <strong style={{ fontSize: '13px', color: '#0f172a' }}>{th.title}</strong>
                  {unread && <span aria-label={t('diskusi.unread')} style={{ width: '8px', height: '8px', borderRadius: '999px', background: '#dc2626', display: 'inline-block' }} />}
                </span>
                <span style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '6px' }}>
                  {badge(t(CAT_KEY[th.category]), CAT_COLOR[th.category].bg, CAT_COLOR[th.category].fg)}
                  {badge(t(STATUS_KEY[th.status]), STATUS_COLOR[th.status].bg, STATUS_COLOR[th.status].fg)}
                  {badge(th.visibility === 'klien' ? t('diskusi.vis_klien') : t('diskusi.vis_internal'), '#eef1f5', '#475569')}
                </span>
                <span style={{ display: 'block', fontSize: '11.5px', color: '#64748b', marginTop: '6px' }}>
                  {th.messages.length} {t('diskusi.replies')} · {fmtDate(th.updatedAt)}
                  {last ? ` · ${last.authorRoleLabel}: ${last.body.slice(0, 60)}${last.body.length > 60 ? '…' : ''}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ flex: '2 1 340px', minWidth: '300px' }}>
          {!selected ? (
            <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0 }}>{t('diskusi.empty_detail')}</p>
          ) : (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', background: '#fff' }}>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <strong style={{ fontSize: '14px', color: '#0f172a' }}>{selected.title}</strong>
                {selected.category === 'arahan-direksi' && badge(t('diskusi.pinned_arahan'), '#ece6fa', '#6b4bb8')}
              </div>
              <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '7px' }}>
                {badge(t(CAT_KEY[selected.category]), CAT_COLOR[selected.category].bg, CAT_COLOR[selected.category].fg)}
                {badge(t(STATUS_KEY[selected.status]), STATUS_COLOR[selected.status].bg, STATUS_COLOR[selected.status].fg)}
                {badge(selected.visibility === 'klien' ? t('diskusi.vis_klien') : t('diskusi.vis_internal'), '#eef1f5', '#475569')}
                {selected.target && badge(`${t('diskusi.for_target')} ${selected.target === 'klien' ? t('diskusi.target_klien') : selected.target === 'semua' ? t('diskusi.target_all') : getRoleAccount(selected.target)?.name ?? selected.target}`, '#eef1f5', '#475569')}
              </div>
              <p style={{ fontSize: '11.5px', color: '#64748b', margin: '7px 0 0' }}>
                {selected.createdByRoleLabel} · {fmtDate(selected.createdAt)}
                {selected.relatedItemLabel ? ` · ${t('diskusi.related_item')}: ${selected.relatedItemLabel}` : ''}
              </p>

              {selected.conclusion && (
                <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '8px', background: '#f0fdf4', borderLeft: '3px solid #166534' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800, color: '#166534' }}>
                    <Pin size={13} /> {t('diskusi.conclusion')}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#0f172a', marginTop: '4px' }}>{selected.conclusion.body}</div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                    {selected.conclusion.byRoleLabel} · {fmtDate(selected.conclusion.at)}
                  </div>
                </div>
              )}

              {proposalLinks.length > 0 && (
                <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  {proposalLinks.map((link) => (
                    <div key={link.proposalId} style={{ fontSize: '12px', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <FilePlus2 size={14} color="#2563eb" />
                      <span>{link.itemLabel ?? link.proposalId}</span>
                      {badge(
                        link.status === 'menunggu' ? t('diskusi.proposal_waiting')
                          : link.status === 'disetujui' ? t('diskusi.proposal_approved')
                            : link.status === 'ditolak' ? t('diskusi.proposal_rejected')
                              : t('diskusi.proposal_missing'),
                        link.status === 'disetujui' ? '#f0fdf4' : link.status === 'ditolak' ? '#fef2f2' : '#fffbeb',
                        link.status === 'disetujui' ? '#166534' : link.status === 'ditolak' ? '#991b1b' : '#92400e',
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' }}>
                {selected.messages.map((m) => (
                  <div key={m.id} style={m.kind === 'sistem' ? { fontSize: '12px', color: '#475569', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '8px', padding: '8px 10px' } : undefined}>
                    <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                      <strong style={{ color: '#0f172a' }}>{m.authorRoleLabel}</strong> · {fmtDate(m.at)}
                      {m.attachmentName ? ` · ${t('diskusi.attachment')}: ${m.attachmentName}` : ''}
                    </div>
                    <div style={{ fontSize: '13px', color: '#0f172a', marginTop: '2px', whiteSpace: 'pre-wrap' }}>{m.body}</div>
                  </div>
                ))}
              </div>

              {!isKlien && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginTop: '14px' }}>
                  <Clock3 size={14} color="#64748b" />
                  <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 700 }}>{t('diskusi.change_status')}:</span>
                  {DISCUSSION_STATUSES.map((s) => chip(t(STATUS_KEY[s]), selected.status === s, () => handleStatus(s)))}
                  {canProposeFromThread && (
                    <button
                      type="button"
                      onClick={() => setShowProposal(true)}
                      style={{
                        marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px',
                        padding: '8px 14px', borderRadius: '999px', border: 'none', background: '#1d4ed8',
                        color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
                      }}
                    >
                      <FilePlus2 size={15} /> {t('diskusi.create_proposal')}
                    </button>
                  )}
                </div>
              )}

              {canPin && (
                <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
                  <input
                    value={conclusionText}
                    onChange={(e) => setConclusionText(e.target.value)}
                    placeholder={t('diskusi.conclusion_ph')}
                    aria-label={t('diskusi.pin_conclusion')}
                    style={{ ...inputStyle, flex: '1 1 220px', width: 'auto' }}
                  />
                  <button
                    type="button"
                    onClick={handlePin}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px',
                      borderRadius: '999px', border: '1px solid #166534', background: '#f0fdf4',
                      color: '#166534', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    <Pin size={14} /> {t('diskusi.pin_conclusion')}
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
                <textarea
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={t('diskusi.reply_ph')}
                  aria-label={t('diskusi.send_reply')}
                  rows={2}
                  style={{ ...inputStyle, flex: '1 1 240px', width: 'auto', resize: 'vertical' }}
                />
                <button
                  type="button"
                  onClick={handleReply}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px',
                    borderRadius: '999px', border: 'none', background: '#1d4ed8', color: '#fff',
                    fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', alignSelf: 'flex-start',
                  }}
                >
                  <Send size={14} /> {t('diskusi.send_reply')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showNew && modal(t('diskusi.new_thread'), () => setShowNew(false), (
        <div>
          <p style={{ fontSize: '12.5px', color: '#64748b', margin: '0 0 12px' }}>{t('diskusi.new_sub')}</p>
          <div style={{ marginBottom: '10px' }}>
            <label style={labelStyle} htmlFor="dsk-title">{t('diskusi.f_title')}</label>
            <input id="dsk-title" style={inputStyle} value={newForm.title} placeholder={t('diskusi.f_title_ph')}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })} />
          </div>
          {!isKlien && (
            <>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                <div style={{ flex: '1 1 200px' }}>
                  <label style={labelStyle} htmlFor="dsk-cat">{t('diskusi.f_category')}</label>
                  <select id="dsk-cat" style={inputStyle} value={newForm.category}
                    onChange={(e) => setNewForm({ ...newForm, category: e.target.value as DiscussionCategory })}>
                    {DISCUSSION_CATEGORIES.map((c) => (
                      <option key={c} value={c} disabled={c === 'arahan-direksi' && !(actor.roleId === 'direksi' || actor.tryoutRole === 'DIREKSI' || actor.kind === 'superadmin')}>
                        {t(CAT_KEY[c])}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ flex: '1 1 200px' }}>
                  <label style={labelStyle} htmlFor="dsk-target">{t('diskusi.f_target')}</label>
                  <select id="dsk-target" style={inputStyle} value={newForm.target}
                    onChange={(e) => setNewForm({ ...newForm, target: e.target.value as DiscussionTarget })}>
                    <option value="semua">{t('diskusi.target_all')}</option>
                    <option value="estimator">Estimator</option>
                    <option value="direksi">Direksi</option>
                    <option value="qs">Quantity Surveyor</option>
                    <option value="kontraktor">Kontraktor</option>
                    <option value="konsultan">Konsultan Perencana</option>
                    <option value="team">Project Team</option>
                    <option value="klien">{t('diskusi.target_klien')}</option>
                  </select>
                </div>
              </div>
              <div style={{ marginBottom: '10px' }}>
                <label style={labelStyle} htmlFor="dsk-item">{t('diskusi.f_item')}</label>
                <input id="dsk-item" style={inputStyle} value={newForm.relatedItemLabel} placeholder={t('diskusi.f_item_ph')}
                  onChange={(e) => setNewForm({ ...newForm, relatedItemLabel: e.target.value })} />
              </div>
              <div style={{ marginBottom: '10px' }}>
                <span style={labelStyle}>{t('diskusi.f_visibility')}</span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {chip(t('diskusi.vis_internal'), newForm.visibility === 'internal', () => setNewForm({ ...newForm, visibility: 'internal' }))}
                  {chip(t('diskusi.vis_klien'), newForm.visibility === 'klien', () => setNewForm({ ...newForm, visibility: 'klien' }))}
                </div>
              </div>
            </>
          )}
          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle} htmlFor="dsk-msg">{t('diskusi.f_message')}</label>
            <textarea id="dsk-msg" style={{ ...inputStyle, resize: 'vertical' }} rows={4} value={newForm.message} placeholder={t('diskusi.f_message_ph')}
              onChange={(e) => setNewForm({ ...newForm, message: e.target.value })} />
          </div>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setShowNew(false)}
              style={{ padding: '8px 14px', borderRadius: '999px', border: '1px solid #d7e0ec', background: '#fff', color: '#475569', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
              {t('diskusi.cancel')}
            </button>
            <button type="button" onClick={handleCreate}
              style={{ padding: '8px 14px', borderRadius: '999px', border: 'none', background: '#1d4ed8', color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
              {t('diskusi.create')}
            </button>
          </div>
        </div>
      ))}

      {showProposal && selected && modal(t('diskusi.create_proposal'), () => setShowProposal(false), (
        <div>
          <p style={{ fontSize: '12.5px', color: '#64748b', margin: '0 0 12px' }}>
            {selected.title} — {t('diskusi.proposal_hint')}
          </p>
          <div style={{ marginBottom: '10px' }}>
            <label style={labelStyle} htmlFor="dsk-pitem">{t('diskusi.proposal_item')}</label>
            <select id="dsk-pitem" style={inputStyle} value={proposalForm.itemId || items[0]?.id || ''}
              onChange={(e) => setProposalForm({ ...proposalForm, itemId: e.target.value })}>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.description?.trim() || i.id}</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <div style={{ flex: '1 1 180px' }}>
              <label style={labelStyle} htmlFor="dsk-pfield">{t('diskusi.proposal_field')}</label>
              <select id="dsk-pfield" style={inputStyle} value={proposalForm.field}
                onChange={(e) => setProposalForm({ ...proposalForm, field: e.target.value as ProposalField })}>
                <option value="unitPrice">{t('diskusi.field_price')}</option>
                <option value="volume">{t('diskusi.field_volume')}</option>
                <option value="description">{t('diskusi.field_description')}</option>
              </select>
            </div>
            <div style={{ flex: '1 1 180px' }}>
              <label style={labelStyle} htmlFor="dsk-pnew">{t('diskusi.proposal_new_value')}</label>
              <input id="dsk-pnew" style={inputStyle} value={proposalForm.newValue}
                onChange={(e) => setProposalForm({ ...proposalForm, newValue: e.target.value })} />
            </div>
          </div>
          {(() => {
            const item = items.find((i) => i.id === (proposalForm.itemId || items[0]?.id));
            if (!item) return null;
            const cur = proposalForm.field === 'description' ? item.description ?? '' : item[proposalForm.field] ?? 0;
            return (
              <p style={{ fontSize: '12px', color: '#475569', margin: '0 0 12px' }}>
                {t('diskusi.current_value')}: <strong>{formatProposalValue(proposalForm.field, cur)}</strong>
              </p>
            );
          })()}
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setShowProposal(false)}
              style={{ padding: '8px 14px', borderRadius: '999px', border: '1px solid #d7e0ec', background: '#fff', color: '#475569', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
              {t('diskusi.cancel')}
            </button>
            <button type="button" onClick={handleProposal}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '999px', border: 'none', background: '#1d4ed8', color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
              <ShieldCheck size={14} /> {t('diskusi.send_proposal')}
            </button>
          </div>
          <p style={{ fontSize: '11px', color: '#64748b', margin: '10px 0 0', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <CheckCircle2 size={12} /> {t('diskusi.proposal_waiting')}
          </p>
        </div>
      ))}
    </section>
  );
};

export default ProjectDiscussionPanel;
