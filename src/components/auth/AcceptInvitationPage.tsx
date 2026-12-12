/**
 * AcceptInvitationPage — halaman publik /accept-invitation/<token> (Fase D).
 *
 * Alur:
 * 1. Token dari URL divalidasi ke server (POST /api/invitations/validate,
 *    token dikirim di BODY — bukan URL API — agar tidak bocor ke log).
 * 2. Ringkasan aman ditampilkan: perusahaan, role, nama, email termask,
 *    masa berlaku. Token mentah TIDAK pernah dirender.
 * 3. Penerima membuat kata sandi SENDIRI lewat Supabase Auth yang sudah ada
 *    (useAuth().signUp) — tidak ada penyimpanan password custom. Bila email
 *    sudah terdaftar: masuk dengan akun yang ada (signIn), lalu redeem.
 * 4. Redeem atomik di server dengan JWT akun yang emailnya harus sama
 *    dengan email undangan; role/workspace diambil dari data tersimpan.
 * 5. Bila Supabase/Auth belum aktif di deployment ini (keputusan pemilik:
 *    login OFF), halaman menyatakan itu secara jujur — undangan belum dapat
 *    ditebus, bukan disimulasikan berhasil.
 */
import React, { useEffect, useState } from 'react';
import { ShieldCheck, Mail, Building2, UserRound, Clock3, TriangleAlert, Loader2, LogIn, Eye, EyeOff } from 'lucide-react';
import { invitationClient, type InvitationSummary } from '../../services/invitationClient';
import { useAuth } from '../../auth/AuthContext';
import { getSupabaseClient, isSupabaseAuthEnabled } from '../../lib/supabase';
import { PASSWORD_MIN_LENGTH, passwordStrength, validateNewPassword } from './authFormShared';
import { paths } from '../../routing/routes';
import { useI18n } from '../../i18n';

type Phase =
  | { kind: 'validating' }
  | { kind: 'invalid'; message: string }
  | { kind: 'not-configured' }
  | { kind: 'summary'; summary: InvitationSummary }
  | { kind: 'confirm-email'; summary: InvitationSummary }
  | { kind: 'done'; workspaceName: string; role: string };

const card: React.CSSProperties = {
  width: '100%', maxWidth: 460, background: 'var(--ez-color-surface, #fff)',
  border: '1px solid var(--ez-color-border, #dbe3ee)', borderRadius: 16,
  padding: '28px 28px 24px', boxShadow: '0 12px 40px rgba(15, 42, 84, 0.10)',
};
// AUTHUI 2026-12-06: input berkotak lembut selaras mockup auth —
// latar abu-biru muda, border tipis, radius 12, ring biru saat fokus.
const inputFor = (isFocused: boolean): React.CSSProperties => ({
  width: '100%', minHeight: 46, padding: '0 44px 0 14px', borderRadius: 12, fontSize: 14.5,
  border: `1.5px solid ${isFocused ? '#2563eb' : '#d7e0ec'}`,
  background: isFocused ? '#ffffff' : '#f4f7fb',
  boxShadow: isFocused ? '0 0 0 4px rgba(37,99,235,0.15)' : 'none',
  color: '#16233b', fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none',
  transition: 'border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease',
});
const label: React.CSSProperties = {
  display: 'block', fontSize: 12.5, fontWeight: 700,
  color: '#33475e', margin: '14px 0 6px',
};
const primaryBtn: React.CSSProperties = {
  width: '100%', marginTop: 20, minHeight: 48, padding: '12px 16px', border: 'none', borderRadius: 999,
  background: 'linear-gradient(180deg, #173d77, #0f2a5c)', color: '#fff', fontSize: 15, fontWeight: 700,
  boxShadow: '0 10px 22px rgba(15, 42, 92, 0.28)',
  cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center',
  justifyContent: 'center', gap: 8,
};

export const AcceptInvitationPage: React.FC<{ token: string }> = ({ token }) => {
  const { t, lang } = useI18n();
  const auth = useAuth();
  const authEnabled = isSupabaseAuthEnabled();
  const [phase, setPhase] = useState<Phase>({ kind: 'validating' });
  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // AUTHUI 2026-12-06: ring fokus + tombol mata kata sandi.
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Pengerasan privasi (audit fast-track 2026-10-22): token undangan ada
  // di URL halaman ini. Pasang <meta name="referrer" content="no-referrer">
  // selama halaman tampil agar URL — dan token di dalamnya — tidak pernah
  // terkirim sebagai header Referer ke tujuan mana pun. index.html tidak
  // memasang meta referrer global, jadi elemen dibuat saat mount dan
  // kondisi semula dipulihkan saat unmount (khusus halaman ini saja).
  useEffect(() => {
    const existing = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    const meta: HTMLMetaElement = existing ?? document.createElement('meta');
    if (!existing) {
      meta.setAttribute('name', 'referrer');
      document.head.appendChild(meta);
    }
    const previous = meta.getAttribute('content');
    meta.setAttribute('content', 'no-referrer');
    return () => {
      if (!existing) meta.remove();
      else if (previous === null) meta.removeAttribute('content');
      else meta.setAttribute('content', previous);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const r = await invitationClient.validate(token);
      if (!alive) return;
      if (r.ok) setPhase({ kind: 'summary', summary: r.data.summary });
      else if (r.status === 503 || r.error === 'NOT_CONFIGURED') setPhase({ kind: 'not-configured' });
      else setPhase({ kind: 'invalid', message: r.message || t('landing.invite_invalid_fallback') });
    })();
    return () => { alive = false; };
  }, [token]);

  const redeemAndFinish = async (summary: InvitationSummary) => {
    const r = await invitationClient.redeem(token);
    if (r.ok) {
      setPhase({ kind: 'done', workspaceName: r.data.workspace.name || summary.company, role: r.data.role });
    } else {
      setError(r.message || t('landing.invite_error_redeem_fallback'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phase.kind !== 'summary') return;
    setBusy(true);
    setError(null);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (mode === 'signup') {
        const pwError = validateNewPassword(password);
        if (pwError) {
          // Petakan pesan validasi authFormShared yang dikenal ke kamus
          // (tanpa mengubah authFormShared); pesan tak dikenal apa adanya.
          setError(
            pwError === 'Isi kata sandi Anda.'
              ? t('landing.invite_error_password_empty')
              : pwError === `Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter.`
                ? t('landing.invite_error_password_min').replace('{count}', String(PASSWORD_MIN_LENGTH))
                : pwError,
          );
          return;
        }
        const res = await auth.signUp(cleanEmail, password, phase.summary.inviteeName || undefined);
        if (!res.ok) {
          if ((res.error || '').toLowerCase().includes('sudah terdaftar')) {
            setMode('signin');
            setError(t('landing.invite_error_already_registered'));
          } else {
            setError(res.error || t('landing.invite_error_signup_fallback'));
          }
          return;
        }
        // Bila provider mewajibkan konfirmasi email, sesi belum ada:
        // jangan buat akun setengah jadi — arahkan konfirmasi dulu, token
        // tetap sama dan undangan tetap Pending sampai redeem berhasil.
        const sb = getSupabaseClient();
        const { data } = sb ? await sb.auth.getSession() : { data: { session: null } };
        if (!data.session) {
          setPhase({ kind: 'confirm-email', summary: phase.summary });
          return;
        }
      } else {
        const res = await auth.signIn(cleanEmail, password);
        if (!res.ok) {
          setError(res.error || t('landing.invite_error_signin_fallback'));
          return;
        }
      }
      await redeemAndFinish(phase.summary);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmedContinue = async () => {
    if (phase.kind !== 'confirm-email') return;
    setBusy(true);
    setError(null);
    try {
      const sb = getSupabaseClient();
      const { data } = sb ? await sb.auth.getSession() : { data: { session: null } };
      if (!data.session) {
        setError(t('landing.invite_error_session_inactive'));
        return;
      }
      await redeemAndFinish(phase.summary);
    } finally {
      setBusy(false);
    }
  };

  // Label/missing dari passwordStrength (authFormShared) dipetakan ke kamus
  // di sini agar authFormShared tidak perlu diubah; nilai tak dikenal lolos apa adanya.
  const strengthLabel = (label: string): string =>
    label === 'Lemah' ? t('landing.invite_strength_weak')
      : label === 'Sedang' ? t('landing.invite_strength_medium')
        : label === 'Kuat' ? t('landing.invite_strength_strong')
          : label;
  const strengthMissing = (item: string): string =>
    item === 'campuran huruf, angka, atau simbol' ? t('landing.invite_strength_missing_mix')
      : item === `minimal ${PASSWORD_MIN_LENGTH} karakter`
        ? t('landing.invite_strength_missing_min').replace('{count}', String(PASSWORD_MIN_LENGTH))
        : item;
  const strength = mode === 'signup' && password.length > 0 ? passwordStrength(password) : null;
  const dateLocale = ({ id: 'id-ID', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN' } as const)[lang];

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--ez-color-background, #eef3fa)', padding: '32px 16px', fontFamily: 'inherit',
    }}>
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <ShieldCheck size={22} color="var(--ez-color-primary, #2563eb)" />
          <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--ez-color-text-primary, #0f2a54)' }}>
            {t('landing.invite_title')}
          </div>
        </div>

        {phase.kind === 'validating' && (
          <p style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ez-color-text-secondary, #47597a)', fontSize: 14 }}>
            <Loader2 size={16} className="spin" /> {t('landing.invite_validating')}
          </p>
        )}

        {phase.kind === 'invalid' && (
          <div>
            <p style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--ez-color-danger, #dc2626)', fontSize: 14, lineHeight: 1.55 }}>
              <TriangleAlert size={17} style={{ flexShrink: 0, marginTop: 2 }} /> {phase.message}
            </p>
            <p style={{ fontSize: 13, color: 'var(--ez-color-text-muted, #7c8aa5)', lineHeight: 1.55 }}>
              {t('landing.invite_invalid_hint')}
            </p>
          </div>
        )}

        {phase.kind === 'not-configured' && (
          <div>
            <p style={{ display: 'flex', gap: 8, alignItems: 'flex-start', color: 'var(--ez-color-warning, #b45309)', fontSize: 14, lineHeight: 1.55 }}>
              <TriangleAlert size={17} style={{ flexShrink: 0, marginTop: 2 }} />
              {t('landing.invite_not_configured_title')}
            </p>
            <p style={{ fontSize: 13, color: 'var(--ez-color-text-muted, #7c8aa5)', lineHeight: 1.55 }}>
              {t('landing.invite_not_configured_body')}
            </p>
          </div>
        )}

        {(phase.kind === 'summary' || phase.kind === 'confirm-email') && (
          <div>
            <div style={{
              background: 'var(--ez-color-primary-soft, #eaf1fe)', borderRadius: 12, padding: '14px 16px', margin: '12px 0 4px',
              display: 'grid', gap: 8, fontSize: 14, color: 'var(--ez-color-text-primary, #0f2a54)',
            }}>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Building2 size={15} /> {t('landing.invite_company_label')} <strong>{phase.summary.company}</strong></span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><UserRound size={15} /> {t('landing.invite_role_label')} <strong>{phase.summary.role}</strong></span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Mail size={15} /> {t('landing.invite_email_label')} <strong>{phase.summary.emailMasked}</strong></span>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Clock3 size={15} /> {t('landing.invite_expires_label')} <strong>{new Date(phase.summary.expiresAt).toLocaleString(dateLocale)}</strong></span>
            </div>

            {phase.kind === 'confirm-email' ? (
              <div>
                <p style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--ez-color-text-secondary, #47597a)' }}>
                  {t('landing.invite_confirm_body_before')}
                  <strong> {email}</strong>{t('landing.invite_confirm_body_after')}
                </p>
                {error && <p style={{ color: 'var(--ez-color-danger, #dc2626)', fontSize: 13.5 }}>{error}</p>}
                <button style={primaryBtn} disabled={busy} onClick={handleConfirmedContinue}>
                  {busy ? <Loader2 size={16} className="spin" /> : <LogIn size={16} />} {t('landing.invite_confirm_button')}
                </button>
              </div>
            ) : !authEnabled ? (
              <p style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--ez-color-warning, #b45309)', marginTop: 14 }}>
                {t('landing.invite_auth_disabled')}
              </p>
            ) : (
              <form onSubmit={handleSubmit}>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button type="button" onClick={() => setMode('signup')}
                    style={{ flex: 1, padding: '8px 10px', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                      border: '1px solid var(--ez-color-border, #dbe3ee)',
                      background: mode === 'signup' ? 'var(--ez-color-primary, #2563eb)' : 'transparent',
                      color: mode === 'signup' ? '#fff' : 'var(--ez-color-text-secondary, #47597a)' }}>
                    {t('landing.invite_mode_signup')}
                  </button>
                  <button type="button" onClick={() => setMode('signin')}
                    style={{ flex: 1, padding: '8px 10px', borderRadius: 9, fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                      border: '1px solid var(--ez-color-border, #dbe3ee)',
                      background: mode === 'signin' ? 'var(--ez-color-primary, #2563eb)' : 'transparent',
                      color: mode === 'signin' ? '#fff' : 'var(--ez-color-text-secondary, #47597a)' }}>
                    {t('landing.invite_mode_signin')}
                  </button>
                </div>
                <label style={label} htmlFor="inv-email">{t('landing.invite_email_field_label')}</label>
                <input id="inv-email" style={inputFor(focusedField === 'email')} type="email" required value={email}
                  onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder={t('landing.invite_email_placeholder')}
                  onFocus={() => setFocusedField('email')} onBlur={() => setFocusedField((cur) => (cur === 'email' ? null : cur))} />
                <label style={label} htmlFor="inv-pass">{mode === 'signup' ? t('landing.invite_password_label_signup') : t('landing.invite_password_label_signin')}</label>
                <span style={{ position: 'relative', display: 'block' }}>
                  <input id="inv-pass" style={inputFor(focusedField === 'password')} type={showPassword ? 'text' : 'password'} required value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={mode === 'signup' ? t('landing.invite_password_placeholder_signup').replace('{count}', String(PASSWORD_MIN_LENGTH)) : t('landing.invite_password_placeholder_signin')}
                    onFocus={() => setFocusedField('password')} onBlur={() => setFocusedField((cur) => (cur === 'password' ? null : cur))} />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('landing.invite_password_hide') : t('landing.invite_password_show')}
                    aria-pressed={showPassword}
                    style={{
                      position: 'absolute', right: 5, top: '50%', transform: 'translateY(-50%)',
                      width: 38, height: 38, display: 'grid', placeItems: 'center',
                      background: 'none', border: 'none', color: '#7c8da6', cursor: 'pointer', borderRadius: 9,
                    }}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                {strength && (
                  <span style={{ display: 'block' }} aria-live="polite">
                    <span style={{ display: 'block', height: 5, borderRadius: 999, background: '#e2e8f0', overflow: 'hidden', marginTop: 6 }} aria-hidden="true">
                      <span style={{
                        display: 'block', height: '100%', borderRadius: 999,
                        width: `${strength.score * 33.33}%`,
                        background: strength.score === 1 ? '#e11d48' : strength.score === 2 ? '#d97706' : '#16a34a',
                        transition: 'width 0.25s ease',
                      }} />
                    </span>
                    <span style={{ display: 'block', marginTop: 4, fontSize: 11.5, color: '#64748b' }}>
                      {t('landing.invite_strength_label').replace('{label}', strengthLabel(strength.label))}
                      {strength.missing.length > 0 ? t('landing.invite_strength_add').replace('{missing}', strength.missing.map(strengthMissing).join(t('landing.invite_strength_join'))) : ''}
                    </span>
                  </span>
                )}
                {error && <p style={{ color: 'var(--ez-color-danger, #dc2626)', fontSize: 13.5, marginTop: 12 }}>{error}</p>}
                <button style={primaryBtn} disabled={busy} type="submit">
                  {busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
                  {mode === 'signup' ? t('landing.invite_submit_signup') : t('landing.invite_submit_signin')}
                </button>
                <p style={{ fontSize: 12, color: 'var(--ez-color-text-muted, #7c8aa5)', lineHeight: 1.55, marginTop: 12 }}>
                  {t('landing.invite_privacy_note')}
                </p>
              </form>
            )}
          </div>
        )}

        {phase.kind === 'done' && (
          <div>
            <p style={{ fontSize: 14.5, lineHeight: 1.6, color: 'var(--ez-color-text-primary, #0f2a54)' }}>
              {t('landing.invite_done_before')} <strong>{phase.workspaceName}</strong> {t('landing.invite_done_middle')}{' '}
              <strong>{phase.role}</strong>{t('landing.invite_done_after')}
            </p>
            <button style={primaryBtn} onClick={() => { window.location.assign(paths.dashboard()); }}>
              <LogIn size={16} /> {t('landing.invite_done_button')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default AcceptInvitationPage;
