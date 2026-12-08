/**
 * Phase 3 — real login panel (Supabase Auth). Simple version:
 * email + nama + password, plus Gmail (Google) OAuth.
 * Rendered INSTEAD of the demo-PIN panel when Supabase is configured.
 */
import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, LogOut, Mail, Lock, User } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useRole } from '../../auth/RoleContext';
import { logoutSessionsOnly } from '../../auth/logoutAll';
import {
  EMAIL_FORMAT,
  OTP_CODE_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_VALIDITY_LABEL,
  PASSWORD_MIN_LENGTH,
  googleAuthEnabled,
  isCompleteOtp,
  normalizeOtpInput,
  passwordStrength,
  turnstileSiteKey,
  validateNewPassword,
  type AuthErrorKind,
} from './authFormShared';
import { TurnstileWidget } from './TurnstileWidget';

interface Props {
  onSuccess: () => void;
  onBackToLogin: () => void;
  /** Tab awal — dari route /masuk atau /daftar. */
  initialMode?: 'signin' | 'signup';
}

function GoogleIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

export const SupabaseLoginPanel: React.FC<Props> = ({ onSuccess, onBackToLogin, initialMode = 'signin' }) => {
  const { user, loading, signIn, signUp, signInWithGoogle, signOut, updatePassword, resendConfirmation, verifySignupOtp } = useAuth();
  const { logoutRole } = useRole();
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<AuthErrorKind | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string; password?: string; confirm?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submittingRef = React.useRef(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  // AUTHFIX2: captcha Turnstile (hanya bila site key terkonfigurasi).
  const siteKey = turnstileSiteKey();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  // AUTHFIX2: keadaan menunggu konfirmasi email sesudah daftar.
  // AUTHOTP 2026-12-08: konfirmasi memakai KODE 6 digit (keputusan
  // owner), bukan tautan — panel kode menggantikan panel tautan.
  const [awaitingConfirmation, setAwaitingConfirmation] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpFieldError, setOtpFieldError] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  React.useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setTimeout(() => setResendCooldown((v) => v - 1), 1000);
    return () => window.clearTimeout(id);
  }, [resendCooldown]);

  const showResultError = (r: { error?: string; kind?: AuthErrorKind }) => {
    setError(r.error || 'Gagal. Coba lagi.');
    setErrorKind(r.kind ?? null);
  };

  const doResendConfirmation = async (targetEmail: string) => {
    if (resendBusy || resendCooldown > 0) return;
    setResendBusy(true);
    try {
      const r = await resendConfirmation(targetEmail, captchaToken ?? undefined);
      if (r.ok) {
        setError(null);
        setErrorKind(null);
        setNotice('Kode konfirmasi baru sudah dikirim. Periksa kotak masuk Anda.');
        setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
      } else {
        showResultError(r);
      }
    } finally {
      setResendBusy(false);
      if (siteKey) setCaptchaReset((v) => v + 1);
    }
  };

  /** Verifikasi kode konfirmasi (OTP) — sukses membentuk sesi;
   *  panel menampilkan status login lewat `user` (bootstrap
   *  workspace/SUPER_ADMIN berjalan di AuthContext). */
  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpBusy || !awaitingConfirmation) return;
    const code = normalizeOtpInput(otpCode);
    if (!isCompleteOtp(code)) {
      setOtpFieldError(`Masukkan ${OTP_CODE_LENGTH} digit kode dari email Anda.`);
      return;
    }
    setOtpFieldError(null);
    setError(null);
    setErrorKind(null);
    setNotice(null);
    setOtpBusy(true);
    const r = await verifySignupOtp(awaitingConfirmation, code);
    setOtpBusy(false);
    if (!r.ok) {
      showResultError(r);
      return;
    }
    setAwaitingConfirmation(null);
    setOtpCode('');
    setNotice('Email terkonfirmasi. Anda sudah masuk.');
  };

  /** AUTHOTP: isi tombol dengan spinner berjangkar di kiri label —
   *  label tidak pernah bergerak; spinner hanya memudar/membesar. */
  const busyContent = (isBusy: boolean, label: string) => (
    <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <span style={{ position: 'relative' }}>
        <span
          aria-hidden="true"
          style={{
            position: 'absolute', left: -24, top: '50%', width: 16, height: 16,
            display: 'grid', placeItems: 'center',
            opacity: isBusy ? 1 : 0,
            transform: isBusy ? 'translateY(-50%) scale(1)' : 'translateY(-50%) scale(0.6)',
            transition: 'opacity 0.18s ease, transform 0.18s ease',
          }}
        >
          <Loader2 size={16} className="animate-spin" />
        </span>
        {label}
      </span>
    </span>
  );
  // WS-A (2026-11-08): mode PEMULIHAN — terpicu penanda sesi pemulihan
  // yang dipasang SlidingAuthCard saat event PASSWORD_RECOVERY (tautan
  // reset dari email). Selama mode ini, panel menampilkan form kata
  // sandi baru, BUKAN status "sudah masuk".
  const [recovery, setRecovery] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('ezrab_pw_recovery') === '1';
    } catch {
      return false;
    }
  });
  const [newPassword, setNewPassword] = useState('');
  const [newConfirm, setNewConfirm] = useState('');
  // AUTHUI 2026-12-06: ring fokus input kotak lembut + tombol mata.
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showNewConfirm, setShowNewConfirm] = useState(false);
  const focusProps = (id: string) => ({
    onFocus: () => setFocusedField(id),
    onBlur: () => setFocusedField((cur) => (cur === id ? null : cur)),
  });
  const eyeButton = (shown: boolean, toggle: () => void, label: string, tabIndex?: number) => (
    <button
      type="button"
      onClick={toggle}
      tabIndex={tabIndex}
      aria-label={shown ? `Sembunyikan ${label}` : `Tampilkan ${label}`}
      aria-pressed={shown}
      style={eyeBtn}
    >
      {shown ? <EyeOff size={17} /> : <Eye size={17} />}
    </button>
  );
  const strengthBar = (value: string) => {
    const s = passwordStrength(value);
    return (
      <span style={{ display: 'block' }}>
        <span style={strengthTrack} aria-hidden="true">
          <span
            style={{
              display: 'block', height: '100%', borderRadius: 999,
              width: `${s.score * 33.33}%`,
              background: s.score === 1 ? '#e11d48' : s.score === 2 ? '#d97706' : '#16a34a',
              transition: 'width 0.25s ease',
            }}
          />
        </span>
        <span style={strengthText}>
          Kekuatan kata sandi: {s.label}
          {s.missing.length > 0 ? ` — tambahkan ${s.missing.join(' dan ')}` : ''}
        </span>
      </span>
    );
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '24px 0', color: '#64748b' }}>
        <Loader2 size={18} className="animate-spin" /> Memeriksa sesi…
      </div>
    );
  }

  if (recovery && user) {
    const submitRecovery = async (e: React.FormEvent) => {
      e.preventDefault();
      if (submittingRef.current) return;
      const pwError = validateNewPassword(newPassword);
      if (pwError) {
        setError(pwError);
        return;
      }
      if (newPassword !== newConfirm) {
        setError('Konfirmasi kata sandi tidak sama.');
        return;
      }
      submittingRef.current = true;
      setBusy(true);
      setError(null);
      setNotice(null);
      const r = await updatePassword(newPassword);
      submittingRef.current = false;
      setBusy(false);
      if (r.ok) {
        try {
          sessionStorage.removeItem('ezrab_pw_recovery');
        } catch {
          /* abaikan */
        }
        setRecovery(false);
        setNewPassword('');
        setNewConfirm('');
        setNotice('Kata sandi berhasil diganti. Anda sudah masuk dengan kata sandi baru.');
      } else {
        setError(r.error || 'Gagal mengganti kata sandi. Tautan reset mungkin sudah kedaluwarsa — minta tautan baru.');
      }
    };
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h3 style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
            Atur kata sandi baru
          </h3>
          <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
            Anda membuka tautan reset kata sandi. Pasang kata sandi baru untuk akun Anda.
          </p>
        </div>
        <form noValidate onSubmit={submitRecovery} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={field}>
            <span style={labelRow}><Lock size={14} /> Kata sandi baru</span>
            <span style={inputWrap}>
              <input
                type={showNewPassword ? 'text' : 'password'} value={newPassword} onChange={(e) => { setNewPassword(e.target.value); if (error) setError(null); }}
                placeholder={`Min. ${PASSWORD_MIN_LENGTH} karakter`} style={inputStyle(focusedField === 'newPassword', false)} autoComplete="new-password"
                {...focusProps('newPassword')}
              />
              {eyeButton(showNewPassword, () => setShowNewPassword((v) => !v), 'kata sandi baru')}
            </span>
            {newPassword.length > 0 && strengthBar(newPassword)}
          </label>
          <label style={field}>
            <span style={labelRow}><Lock size={14} /> Konfirmasi kata sandi baru</span>
            <span style={inputWrap}>
              <input
                type={showNewConfirm ? 'text' : 'password'} value={newConfirm} onChange={(e) => { setNewConfirm(e.target.value); if (error) setError(null); }}
                placeholder="••••••••" style={inputStyle(focusedField === 'newConfirm', false)} autoComplete="new-password"
                {...focusProps('newConfirm')}
              />
              {eyeButton(showNewConfirm, () => setShowNewConfirm((v) => !v), 'konfirmasi kata sandi baru')}
            </span>
          </label>
          {error && (
            <div role="alert" style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#DC2626', fontSize: 12.5 }}>
              <AlertCircle size={14} /> {error}
            </div>
          )}
          {notice && (
            <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#166534', fontSize: 12.5 }}>
              <CheckCircle2 size={14} /> {notice}
            </div>
          )}
          <button type="submit" disabled={busy} aria-busy={busy} style={primaryBtn}>
            {busyContent(busy, 'Simpan kata sandi baru')}
          </button>
        </form>
        <div>
          <button type="button" onClick={onBackToLogin} style={linkBtn}>
            <ArrowLeft size={14} /> Kembali
          </button>
        </div>
      </div>
    );
  }

  if (user) {
    const displayName =
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.display_name as string | undefined) ||
      user.email;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ fontSize: 14, color: '#334155', margin: 0 }}>
          Masuk sebagai <strong>{displayName}</strong>
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={onSuccess} style={primaryBtn}>
            Lanjut ke Aplikasi
          </button>
          <button
            type="button"
            onClick={() => {
              // R2: Keluar di panel login = akhiri SEMUA sesi (Supabase
              // + role demo + cookie gerbang), tanpa menghapus data
              // workspace dan tanpa navigasi (panel tetap tampil
              // sebagai formulir login). Sebelum R2 hanya signOut.
              void (async () => {
                const result = await logoutSessionsOnly({
                  logoutRole,
                  hasSupabaseSession: !!user,
                  signOutSupabase: signOut,
                });
                if (!result.allAttemptedOk) {
                  console.warn('[logout] partial failure:', result.errors);
                }
              })();
            }}
            style={ghostBtn}
          >
            <LogOut size={14} /> Keluar
          </button>
        </div>
      </div>
    );
  }

  if (awaitingConfirmation) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <h3 style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
            Masukkan kode konfirmasi
          </h3>
          <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
            Akun untuk <strong>{awaitingConfirmation}</strong> sudah dibuat. Kami mengirim kode{' '}
            {OTP_CODE_LENGTH} digit ke email itu — masukkan kodenya untuk mengaktifkan akun.
            Kode berlaku {OTP_VALIDITY_LABEL}.
          </p>
        </div>
        {error && (
          <div role="alert" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', color: '#DC2626', fontSize: 12.5 }}>
            <AlertCircle size={14} /> {error}
            {(errorKind === 'otp_expired' || errorKind === 'email_not_confirmed') && (
              <button
                type="button" style={actionBtn}
                disabled={resendBusy || resendCooldown > 0}
                onClick={() => void doResendConfirmation(awaitingConfirmation)}
              >
                {resendBusy ? 'Mengirim…' : resendCooldown > 0 ? `Kirim ulang (${resendCooldown} dtk)` : 'Kirim ulang kode'}
              </button>
            )}
          </div>
        )}
        {notice && (
          <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#166534', fontSize: 12.5 }}>
            <CheckCircle2 size={14} /> {notice}
          </div>
        )}
        <form noValidate onSubmit={(e) => void verifyOtp(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={field}>
            <span style={labelRow}><Mail size={14} /> Kode konfirmasi</span>
            <input
              type="text" value={otpCode} autoFocus
              inputMode="numeric" autoComplete="one-time-code"
              aria-label={`Kode konfirmasi ${OTP_CODE_LENGTH} digit`}
              aria-invalid={otpFieldError ? true : undefined}
              disabled={otpBusy}
              onChange={(e) => { setOtpCode(normalizeOtpInput(e.target.value)); if (otpFieldError) setOtpFieldError(null); if (error) setError(null); }}
              onFocus={() => setFocusedField('otp')}
              onBlur={() => setFocusedField((cur) => (cur === 'otp' ? null : cur))}
              placeholder="••••••"
              style={{ ...inputStyle(focusedField === 'otp', !!otpFieldError), textAlign: 'center', fontSize: 22, fontWeight: 800, letterSpacing: '0.45em', textIndent: '0.45em', color: '#0f2a5c', padding: '0 14px' }}
            />
            {otpFieldError && <span style={fieldErrorText} role="alert">{otpFieldError}</span>}
          </label>
          <button type="submit" disabled={otpBusy} aria-busy={otpBusy} style={primaryBtn}>
            {busyContent(otpBusy, 'Verifikasi Kode')}
          </button>
          <span style={{ fontSize: 11.5, color: '#64748b', textAlign: 'center' }}>
            Belum menerima kode? Periksa folder spam, atau kirim ulang.
          </span>
        </form>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            style={ghostBtn}
            disabled={resendBusy || resendCooldown > 0}
            onClick={() => void doResendConfirmation(awaitingConfirmation)}
          >
            {resendBusy ? 'Mengirim…' : resendCooldown > 0 ? `Kirim ulang (${resendCooldown} dtk)` : 'Kirim ulang kode'}
          </button>
          <button
            type="button"
            style={linkBtn}
            onClick={() => { setAwaitingConfirmation(null); setMode('signin'); setError(null); setErrorKind(null); setNotice(null); setOtpCode(''); setOtpFieldError(null); }}
          >
            Sudah konfirmasi? Masuk
          </button>
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // AUTHFIX2: cegah double-submit.
    if (submittingRef.current || busy) return;
    // AUTHFIX2: validasi inline per kolom.
    const nextErrors: typeof fieldErrors = {};
    if (mode === 'signup' && !name.trim()) nextErrors.name = 'Isi nama Anda.';
    if (!email.trim()) nextErrors.email = 'Isi email Anda.';
    else if (!EMAIL_FORMAT.test(email.trim())) nextErrors.email = 'Format email tidak valid.';
    if (mode === 'signup') {
      const pwError = validateNewPassword(password);
      if (pwError) nextErrors.password = pwError;
    } else if (!password) nextErrors.password = 'Isi kata sandi Anda.';
    if (mode === 'signup' && password && password !== confirmPassword)
      nextErrors.confirm = 'Konfirmasi kata sandi tidak sama.';
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (siteKey && !captchaToken) {
      setCaptchaError('Selesaikan verifikasi keamanan terlebih dahulu.');
      return;
    }
    setCaptchaError(null);
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setErrorKind(null);
    setNotice(null);
    try {
      const r =
        mode === 'signin'
          ? await signIn(email, password, captchaToken ?? undefined)
          : await signUp(email, password, name, captchaToken ?? undefined);
      if (r.ok) {
        if (mode === 'signup') {
          if (r.needsConfirmation) {
            setAwaitingConfirmation(email.trim());
          } else {
            // Konfirmasi nonaktif: sesi langsung terbentuk; panel
            // menampilkan status login lewat `user`.
            setMode('signin');
            setNotice('Akun dibuat dan Anda sudah masuk.');
          }
        } else {
          onSuccess();
        }
      } else if (mode === 'signin' && r.kind === 'email_not_confirmed') {
        // AUTHOTP: masuk dengan email belum terkonfirmasi diarahkan
        // ke panel kode yang sama seperti sesudah daftar.
        setAwaitingConfirmation(email.trim());
        setOtpCode('');
        setOtpFieldError(null);
        setNotice('Email belum dikonfirmasi. Masukkan kode konfirmasi dari email Anda, atau kirim ulang kode.');
      } else {
        showResultError(r);
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
      if (siteKey) setCaptchaReset((v) => v + 1);
    }
  };

  const googleLogin = async () => {
    setGoogleBusy(true);
    setError(null);
    setErrorKind(null);
    const r = await signInWithGoogle();
    if (!r.ok) {
      setGoogleBusy(false);
      showResultError({ error: r.error || 'Gagal membuka login Google.', kind: r.kind });
    }
    // Jika ok, browser redirect ke Google — tidak ada lanjutan di sini.
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <h3 style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
          {mode === 'signin' ? 'Masuk ke EZRAB' : 'Buat Akun EZRAB'}
        </h3>
        <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
          {mode === 'signin'
            ? 'Masuk untuk mengelola proyek dan RAB Anda.'
            : 'Daftar gratis untuk mulai menyusun RAB.'}
        </p>
      </div>

      {googleAuthEnabled() && (
        <>
          <button type="button" onClick={googleLogin} disabled={googleBusy || busy} aria-busy={googleBusy} style={googleBtn}>
            <span style={{ position: 'relative', width: 18, height: 18, flex: 'none', display: 'grid', placeItems: 'center' }} aria-hidden="true">
              <span style={{ gridArea: '1 / 1', display: 'grid', placeItems: 'center', opacity: googleBusy ? 0 : 1, transform: googleBusy ? 'scale(0.6)' : 'scale(1)', transition: 'opacity 0.18s ease, transform 0.18s ease' }}>
                <GoogleIcon />
              </span>
              <span style={{ gridArea: '1 / 1', display: 'grid', placeItems: 'center', opacity: googleBusy ? 1 : 0, transform: googleBusy ? 'scale(1)' : 'scale(0.6)', transition: 'opacity 0.18s ease, transform 0.18s ease' }}>
                <Loader2 size={18} className="animate-spin" />
              </span>
            </span>
            <span>Lanjutkan dengan Google</span>
          </button>

          <div style={divider}>
            <span style={dividerLine} />
            <span style={{ fontSize: 12, color: '#94a3b8' }}>atau</span>
            <span style={dividerLine} />
          </div>
        </>
      )}

      <form noValidate onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* AUTHOTP: kolom khusus Daftar mengembang/menyusut halus
            (grid-rows) agar tombol meluncur, bukan melompat. */}
        <div style={collapseStyle(mode === 'signup')} aria-hidden={mode !== 'signup'}>
          <div style={collapseInner}>
          <label style={field}>
            <span style={labelRow}><User size={14} /> Nama</span>
            <input
              type="text" value={name}
              disabled={mode !== 'signup'} tabIndex={mode === 'signup' ? 0 : -1}
              onChange={(e) => { setName(e.target.value); if (error) setError(null); if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined })); }}
              onFocus={() => setFocusedField('name')}
              onBlur={() => { setFocusedField((cur) => (cur === 'name' ? null : cur)); setFieldErrors((p) => ({ ...p, name: !name.trim() ? 'Isi nama Anda.' : undefined })); }}
              placeholder="Nama lengkap" style={inputStyle(focusedField === 'name', !!fieldErrors.name)} autoComplete="name"
            />
            {fieldErrors.name && <span style={fieldErrorText} role="alert">{fieldErrors.name}</span>}
          </label>
          </div>
        </div>
        <label style={field}>
          <span style={labelRow}><Mail size={14} /> Email</span>
          <input
            type="email" value={email}
            onChange={(e) => { setEmail(e.target.value); if (error) setError(null); if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined })); }}
            onFocus={() => setFocusedField('email')}
            onBlur={() => { setFocusedField((cur) => (cur === 'email' ? null : cur)); setFieldErrors((p) => ({ ...p, email: !email.trim() ? 'Isi email Anda.' : !EMAIL_FORMAT.test(email.trim()) ? 'Format email tidak valid.' : undefined })); }}
            placeholder="nama@perusahaan.id" style={inputStyle(focusedField === 'email', !!fieldErrors.email)} autoComplete="email"
          />
          {fieldErrors.email && <span style={fieldErrorText} role="alert">{fieldErrors.email}</span>}
        </label>
        <label style={field}>
          <span style={labelRow}><Lock size={14} /> Kata sandi</span>
          <span style={inputWrap}>
            <input
              type={showPassword ? 'text' : 'password'} value={password}
              onChange={(e) => { setPassword(e.target.value); if (error) setError(null); if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined })); }}
              onFocus={() => setFocusedField('password')}
              onBlur={() => { setFocusedField((cur) => (cur === 'password' ? null : cur)); setFieldErrors((p) => ({ ...p, password: mode === 'signup' ? (validateNewPassword(password) ?? undefined) : !password ? 'Isi kata sandi Anda.' : undefined })); }}
              placeholder={mode === 'signup' ? `Min. ${PASSWORD_MIN_LENGTH} karakter` : '••••••••'} style={inputStyle(focusedField === 'password', !!fieldErrors.password)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            />
            {eyeButton(showPassword, () => setShowPassword((v) => !v), 'kata sandi')}
          </span>
          {fieldErrors.password && <span style={fieldErrorText} role="alert">{fieldErrors.password}</span>}
          {mode === 'signup' && password.length > 0 && strengthBar(password)}
        </label>
        {error && (
          <div role="alert" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', color: '#DC2626', fontSize: 12.5 }}>
            <AlertCircle size={14} /> {error}
            {(errorKind === 'server_unreachable' || errorKind === 'rate_limited' || errorKind === 'captcha_failed') && (
              <button type="submit" style={actionBtn} disabled={busy || googleBusy}>Coba Lagi</button>
            )}
            {errorKind === 'email_not_confirmed' && (
              <button
                type="button" style={actionBtn}
                onClick={() => { setAwaitingConfirmation(email.trim()); setOtpCode(''); setOtpFieldError(null); setError(null); setErrorKind(null); }}
              >
                Masukkan kode konfirmasi
              </button>
            )}
            {errorKind === 'already_registered' && mode === 'signup' && (
              <button
                type="button" style={actionBtn}
                onClick={() => { setMode('signin'); setError(null); setErrorKind(null); setPassword(''); setConfirmPassword(''); }}
              >
                Masuk
              </button>
            )}
          </div>
        )}
        {notice && (
          <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#166534', fontSize: 12.5 }}>
            <CheckCircle2 size={14} /> {notice}
          </div>
        )}
        <div style={collapseStyle(mode === 'signup')} aria-hidden={mode !== 'signup'}>
          <div style={collapseInner}>
          <label style={field}>
            <span style={labelRow}><Lock size={14} /> Konfirmasi kata sandi</span>
            <span style={inputWrap}>
              <input
                type={showConfirm ? 'text' : 'password'} value={confirmPassword}
                disabled={mode !== 'signup'} tabIndex={mode === 'signup' ? 0 : -1}
                onChange={(e) => { setConfirmPassword(e.target.value); if (error) setError(null); if (fieldErrors.confirm) setFieldErrors((p) => ({ ...p, confirm: undefined })); }}
                onFocus={() => setFocusedField('confirm')}
                onBlur={() => { setFocusedField((cur) => (cur === 'confirm' ? null : cur)); setFieldErrors((p) => ({ ...p, confirm: password && password !== confirmPassword ? 'Konfirmasi kata sandi tidak sama.' : undefined })); }}
                placeholder="••••••••" style={inputStyle(focusedField === 'confirm', !!fieldErrors.confirm)} autoComplete="new-password"
              />
              {eyeButton(showConfirm, () => setShowConfirm((v) => !v), 'konfirmasi kata sandi', mode === 'signup' ? 0 : -1)}
            </span>
            {fieldErrors.confirm && <span style={fieldErrorText} role="alert">{fieldErrors.confirm}</span>}
          </label>
          </div>
        </div>
        {siteKey && (
          <div>
            <TurnstileWidget
              siteKey={siteKey}
              resetSignal={captchaReset}
              onToken={(token) => { setCaptchaToken(token); if (token) setCaptchaError(null); }}
              onError={() => setCaptchaError('Verifikasi keamanan gagal dimuat. Periksa koneksi lalu coba lagi.')}
            />
            {captchaError && <span style={fieldErrorText} role="alert">{captchaError}</span>}
          </div>
        )}
        <button type="submit" disabled={busy || googleBusy} aria-busy={busy} style={primaryBtn}>
          {busyContent(busy, mode === 'signin' ? 'Masuk' : 'Daftar')}
        </button>
      </form>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button type="button" onClick={onBackToLogin} style={linkBtn}>
          <ArrowLeft size={14} /> Kembali
        </button>
        <button
          type="button"
          onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(null); setErrorKind(null); setFieldErrors({}); setNotice(null); setPassword(''); setConfirmPassword(''); setShowPassword(false); setShowConfirm(false); setCaptchaError(null); setCaptchaToken(null); setCaptchaReset((v) => v + 1); setOtpCode(''); setOtpFieldError(null); }}
          style={linkBtn}
        >
          {mode === 'signin' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
        </button>
      </div>
    </div>
  );
};

const primaryBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  background: 'linear-gradient(180deg, #173d77, #0f2a5c)', color: '#fff', border: 'none', borderRadius: 999,
  minHeight: 48, padding: '11px 20px', fontWeight: 700, fontSize: 15, cursor: 'pointer',
  boxShadow: '0 10px 22px rgba(15, 42, 92, 0.28)',
  // AUTHOTP: keadaan busy/disabled bertransisi halus (transform/
  // opacity/box-shadow), bukan berubah seketika.
  transition: 'transform 0.18s ease, box-shadow 0.18s ease, opacity 0.18s ease',
};
// AUTHOTP: pembungkus kolom khusus mode — mengembang/menyusut halus
// (grid-rows) agar tombol meluncur saat mode Masuk↔Daftar berganti.
const collapseStyle = (open: boolean): React.CSSProperties => ({
  display: 'grid',
  gridTemplateRows: open ? '1fr' : '0fr',
  opacity: open ? 1 : 0,
  transition: 'grid-template-rows 0.32s ease, opacity 0.25s ease',
});
const collapseInner: React.CSSProperties = { overflow: 'hidden', minHeight: 0 };
const googleBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 10,
  background: '#fff', color: '#1e293b', border: '1px solid #CBD5E1', borderRadius: 999,
  padding: '10px 16px', fontWeight: 600, fontSize: 14, cursor: 'pointer',
};
const ghostBtn: React.CSSProperties = {
  ...primaryBtn, background: '#F1F5F9', color: '#334155', boxShadow: 'none',
};
const linkBtn: React.CSSProperties = {
  background: 'none', border: 'none', color: '#1D4ED8', fontSize: 13, fontWeight: 600,
  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
};
const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 };
const labelRow: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: '#33475e' };
// AUTHUI 2026-12-06: input berkotak lembut — latar abu-biru muda,
// border tipis, radius 12, ring biru saat fokus, merah muda saat error.
const inputStyle = (isFocused: boolean, hasError: boolean): React.CSSProperties => ({
  width: '100%', boxSizing: 'border-box', minHeight: 46,
  border: `1.5px solid ${hasError ? (isFocused ? '#be123c' : '#f2a9bc') : isFocused ? '#2563eb' : '#d7e0ec'}`,
  background: hasError ? '#fff1f2' : isFocused ? '#ffffff' : '#f4f7fb',
  boxShadow: isFocused ? `0 0 0 4px ${hasError ? 'rgba(190,18,60,0.12)' : 'rgba(37,99,235,0.15)'}` : 'none',
  borderRadius: 12, padding: '0 44px 0 14px', fontSize: 14.5, color: '#16233b', outline: 'none',
  transition: 'border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease',
});
const inputWrap: React.CSSProperties = { position: 'relative', display: 'block' };
const eyeBtn: React.CSSProperties = {
  position: 'absolute', right: 5, top: '50%', transform: 'translateY(-50%)',
  width: 38, height: 38, display: 'grid', placeItems: 'center',
  background: 'none', border: 'none', color: '#7c8da6', cursor: 'pointer', borderRadius: 9,
};
const strengthTrack: React.CSSProperties = {
  display: 'block', height: 5, borderRadius: 999, background: '#e2e8f0', overflow: 'hidden', marginTop: 6,
};
const divider: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10 };
const dividerLine: React.CSSProperties = { flex: 1, height: 1, background: '#E2E8F0' };
const fieldErrorText: React.CSSProperties = { fontSize: 12, color: '#DC2626' };
const strengthText: React.CSSProperties = { fontSize: 12, color: '#64748b' };
const actionBtn: React.CSSProperties = {
  padding: '3px 10px', borderRadius: 999, border: '1px solid currentColor',
  background: 'transparent', color: 'inherit', fontSize: 12, fontWeight: 700, cursor: 'pointer',
};

export default SupabaseLoginPanel;
