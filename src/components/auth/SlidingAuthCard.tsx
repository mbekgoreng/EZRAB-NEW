/**
 * SlidingAuthCard — Masuk/Daftar EZRAB dengan kartu dua panel: panel
 * panggung maskot animasi (LoginMatesScene) + panel form.
 *
 * Port desain login animasi final yang disetujui user (2026-10-29):
 * - Mood karakter idle/nosy/shy/exposed mengikuti fokus form: email =
 *   nosy (kepo), kata sandi = shy (menutup mata), kata sandi terlihat =
 *   exposed. Kursor menggerakkan wajah/helm karakter LAIN (--mx/--my).
 *   MASKOT UTAMA (hero): ikut bergerak seperti mate lain di tingkat
 *   AKAR .mate (keputusan owner 2026-10-30 — menggeser spec diam total
 *   malam sebelumnya): miring per mood, memantul saat diklik, pop saat
 *   submit. Lapisan .mate-face hero TIDAK diberi transform — ia memuat
 *   seluruh karya vektor menyatu; mata replika tetap melacak kursor
 *   lewat tracker --hx/--hy, plus kedip dan pergantian lapisan ekspresi.
 *   Batch audit landing+auth 2026-10-29 menambahkan:
 *   pesan demo-only yang eksplisit (AUTH-02), sinkronisasi mode↔URL
 *   (AUTH-06), validasi per-field + pesan error aman (AUTH-09), pesan
 *   daftar sadar konfirmasi email (AUTH-10), scene dimuat lazy
 *   (PERF-01), dan tracker kursor menghormati reduced-motion (A11Y-01).
 * - Klik tombol submit memicu animasi pop karakter dari bawah; error
 *   validasi menggoyang kartu.
 *
 * Perilaku app TIDAK berubah: props sama, submit/validasi/Google/demo
 * sama, dan login berhasil tetap menunggu 1,4 dtk sebelum
 * onSuccessLogin agar animasinya sempat terlihat. Memakai
 * services/supabaseClient milik branch ini (bukan AuthContext).
 *
 * Deviasi sadar dari desain pratinjau: baris "ingat saya" tidak
 * di-port, dan judul memakai teks app berbahasa Indonesia yang sudah
 * ada. "Lupa kata sandi" DULU juga tidak di-port (desain pratinjau
 * memalsukan tautan reset terkirim); WS-A 2026-11-08 kini memasang
 * alur reset SUNGGUHAN di baliknya (requestPasswordReset →
 * SupabaseLoginPanel menangani sesi pemulihan), hanya tampil saat
 * auth nyata aktif (bukan demo-only) — di mode demo tautannya tetap
 * tidak ditampilkan agar tidak menjanjikan email yang tidak terkirim.
 */
import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, LogOut, X } from 'lucide-react';
import {
  getCurrentSupabaseUser,
  getSupabaseClient,
  isSupabaseConfigured,
  requestPasswordReset,
  resendSignupConfirmation,
  signInWithEmailPassword,
  signInWithGoogleOAuth,
  signOutSupabase,
  signUpWithEmailPassword,
  verifySignupOtp,
} from '../../services/supabaseClient';
import { useRole } from '../../auth/RoleContext';
import { useI18n } from '../../i18n/I18nContext';
import {
  AUTH_BTN_SUCCESS_MS,
  EMAIL_FORMAT,
  OTP_CODE_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  PASSWORD_MIN_LENGTH,
  authErrorInfoOf,
  consumeOAuthReturnPending,
  displayNameOfUser,
  googleAuthEnabled,
  isCompleteOtp,
  normalizeOtpInput,
  oauthReturnErrorInfo,
  passwordStrength,
  turnstileSiteKey,
  validateNewPassword,
  type AuthErrorInfo,
} from './authFormShared';
import { TurnstileWidget } from './TurnstileWidget';
import { StageBackgroundRotator } from './StageBackgroundRotator';
import { ROLE_ACCOUNTS } from '../../auth/roleAccounts';
import { logoutSessionsOnly } from '../../auth/logoutAll';
import './sliding-auth.css';

// PERF-01 (audit 2026-10-29): scene maskot adalah SVG inline ~386 KB —
// dimuat lazy agar tidak membebani bundle utama halaman landing; kartu
// login hanya tampil di route/modal auth, jadi chunk-nya terpisah.
/**
 * SceneReadyPing — dirender sebagai saudara LoginMatesScene di dalam
 * React.Suspense yang sama: efeknya baru berjalan setelah boundary
 * menampilkan konten (adegan lazy selesai dimuat & SVG terpasang di DOM).
 * Tanpa sinyal ini, efek karakter di SlidingAuthCard berjalan saat mount
 * ketika .mate belum ada -> klik/kedip/eye-tracking mati total.
 */
const SceneReadyPing: React.FC<{ onReady: () => void }> = ({ onReady }) => {
  React.useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
};

const LoginMatesScene = React.lazy(() =>
  import('./LoginMatesScene').then((m) => ({ default: m.LoginMatesScene })),
);

export type SlidingAuthTab = 'masuk' | 'daftar';
type Mood = 'idle' | 'nosy' | 'shy' | 'exposed';
type FocusField = 'email' | 'password' | null;

interface Props {
  initialTab?: SlidingAuthTab;
  onSuccessLogin: () => void;
  onClose: () => void;
  /** Tampilkan panel peran demo (PIN) sebagai ganti. */
  onShowRoleLogin: () => void;
  /** AUTH-06: dipanggil saat pengguna menukar mode Masuk/Daftar. Di
      varian 'page' pemilik route menavigasikan URL (/masuk ↔ /daftar)
      agar URL, judul, dan mode form tidak pernah berbeda. */
  onModeChange?: (tab: SlidingAuthTab) => void;
  /** True bila backend login belum aktif: tampilkan banner demo-only. */
  demoOnly?: boolean;
}

function GoogleIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

interface FieldErrors {
  name?: string;
  email?: string;
  password?: string;
  confirm?: string;
}

export const SlidingAuthCard: React.FC<Props> = ({
  initialTab = 'masuk',
  onSuccessLogin,
  onClose,
  onShowRoleLogin,
  onModeChange,
  demoOnly = false,
}) => {
  const { t } = useI18n();
  // i18n: pesan klasifikasi authFormShared dipetakan per kind ke kamus
  // (authFormShared tidak diubah — lane lain); nilai id sama persis.
  const authErrorMessage = (info: AuthErrorInfo): string => {
    const keyByKind: Record<AuthErrorInfo['kind'], string> = {
      server_unreachable: 'landing.authx_err_server_unreachable',
      already_registered: 'landing.authx_err_already_registered',
      invalid_credentials: 'landing.authx_err_invalid_credentials',
      rate_limited: 'landing.authx_err_rate_limited',
      email_not_confirmed: 'landing.authx_err_email_not_confirmed',
      otp_invalid: 'landing.authx_err_otp_invalid',
      otp_expired: 'landing.authx_err_otp_expired',
      weak_password: 'landing.authx_err_weak_password',
      captcha_failed: 'landing.authx_err_captcha_failed',
      provider_disabled: 'landing.authx_err_provider_disabled',
      invalid_email: 'landing.authx_email_invalid',
      session_expired: 'landing.authx_err_session_expired',
      unknown: 'landing.authx_err_unknown',
    };
    return t(keyByKind[info.kind]).replace('{count}', String(PASSWORD_MIN_LENGTH));
  };
  const localizedPasswordError = (msg: string | null): string | undefined =>
    !msg
      ? undefined
      : msg.startsWith('Kata sandi minimal')
        ? t('landing.authx_password_min').replace('{count}', String(PASSWORD_MIN_LENGTH))
        : msg === t('landing.authx_password_required')
          ? t('landing.authx_password_required')
          : msg;
  const localizedStrength = (s: ReturnType<typeof passwordStrength>): string => {
    const label =
      s.score === 3
        ? t('landing.authx_strength_strong')
        : s.score === 2
          ? t('landing.authx_strength_medium')
          : s.score === 1
            ? t('landing.authx_strength_weak')
            : s.label;
    const missing = s.missing.map((m) =>
      m.startsWith('minimal')
        ? t('landing.authx_strength_missing_min').replace('{count}', String(PASSWORD_MIN_LENGTH))
        : m === 'campuran huruf, angka, atau simbol'
          ? t('landing.authx_strength_missing_mix')
          : m,
    );
    const base = t('landing.authx_strength').replace('{label}', label);
    return missing.length > 0
      ? base +
          t('landing.authx_strength_add').replace(
            '{missing}',
            missing.join(` ${t('landing.authx_and')} `),
          )
      : base;
  };
  const [isSignUp, setIsSignUp] = useState(initialTab === 'daftar');
  // AUTH-06: mode mengikuti route — saat URL berpindah /masuk ↔ /daftar
  // (termasuk tombol kembali browser), form menyesuaikan, bukan sebaliknya.
  React.useEffect(() => {
    setIsSignUp(initialTab === 'daftar');
  }, [initialTab]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // AUTHFIX2: info error server terklasifikasi (kelas + aksi pemulihan).
  const [errorInfo, setErrorInfo] = useState<AuthErrorInfo | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // FIX36: validasi blur hanya untuk kolom yang benar-benar diubah
  // pengguna (atau sesudah submit dicoba). Sebelumnya kolom yang sekadar
  // dilewati fokusnya (klik/tab ke kolom lain) langsung ditandai merah
  // "Isi nama Anda." sebelum pengguna sempat mengisinya.
  const dirtyFieldsRef = React.useRef<Set<'name' | 'email' | 'password' | 'confirm'>>(new Set());
  const submitAttemptedRef = React.useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  // AUTHGOOGLE (owner 2026-12-09): email sudah terdaftar disajikan
  // sebagai pemberitahuan netral (bukan error merah) dengan aksi
  // Masuk (email terbawa) + Lupa password.
  const [registeredNotice, setRegisteredNotice] = useState(false);
  // AUTHGOOGLE: keadaan sukses hijau tombol kirim (±900ms) sebelum
  // beralih keadaan; label sukses per konteks aksi.
  const [btnSuccess, setBtnSuccess] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState(false);
  const btnSuccessTimer = React.useRef<number | null>(null);

  /** Tampilkan sukses hijau sesaat, lalu jalankan langkah berikutnya. */
  const runBtnSuccess = (label: string, next: () => void) => {
    setBtnSuccess(label);
    if (btnSuccessTimer.current !== null) window.clearTimeout(btnSuccessTimer.current);
    btnSuccessTimer.current = window.setTimeout(() => {
      setBtnSuccess(null);
      next();
    }, AUTH_BTN_SUCCESS_MS);
  };
  const [busy, setBusy] = useState(false);
  const submittingRef = React.useRef(false);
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
  const [googleBusy, setGoogleBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [sceneReady, setSceneReady] = useState(false);
  // Login pemilik (keputusan owner 2026-10-30): tersedia bila server
  // mengonfigurasi kode akses (flag ownerLogin dari /api/access/session).
  const [ownerLogin, setOwnerLogin] = useState(false);
  React.useEffect(() => {
    if (!demoOnly) return;
    let cancelled = false;
    fetch('/api/access/session', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ownerLogin?: boolean } | null) => {
        if (!cancelled && d?.ownerLogin) setOwnerLogin(true);
      })
      .catch(() => {
        /* server tak terjangkau: tetap mode demo murni */
      });
    return () => {
      cancelled = true;
    };
  }, [demoOnly]);
  // Form Masuk terbuka hanya pada tab Masuk; tab Daftar tetap terkunci
  // selama demoOnly karena pendaftaran email tidak tersedia di mode itu.
  const ownerSignIn = demoOnly && ownerLogin && !isSignUp;
  const fieldsLocked = demoOnly && !ownerSignIn;
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  // AUTHGOOGLE: nama tampil dari profil provider (Google) bila ada.
  const [currentUserName, setCurrentUserName] = useState<string | null>(null);
  const { logoutRole, loginWithPin } = useRole();
  const successTimer = React.useRef<number | null>(null);
  const emailRef = React.useRef<HTMLInputElement | null>(null);
  const nameRef = React.useRef<HTMLInputElement | null>(null);
  const initialFocusDone = React.useRef(false);

  /* ---- State mesin mood desain ---- */
  const [focusField, setFocusField] = useState<FocusField>(null);
  const [showPassword, setShowPassword] = useState(false);
  // AUTHUI 2026-12-06: tombol mata Konfirmasi Password punya keadaan
  // sendiri (sebelumnya mengikuti showPassword tanpa tombolnya).
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [peekToggle, setPeekToggle] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [shaking, setShaking] = useState(false);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const popTimer = React.useRef<number | null>(null);
  const shakeTimer = React.useRef<number | null>(null);
  /** Target tracking kursor global (--mx/--my), ditulis mousemove + input email. */
  const trackTarget = React.useRef({ x: 0, y: 0 });
  const focusRef = React.useRef<FocusField>(null);

  const mood: Mood =
    (showPassword && password.length > 0) || (showConfirmPassword && confirmPassword.length > 0)
      ? 'exposed'
      : focusField === 'password'
        ? 'shy'
        : focusField === 'email'
          ? 'nosy'
          : 'idle';
  const moodRef = React.useRef<Mood>(mood);
  React.useEffect(() => {
    moodRef.current = mood;
    focusRef.current = focusField;
  });

  React.useEffect(
    () => () => {
      if (successTimer.current !== null) window.clearTimeout(successTimer.current);
      if (btnSuccessTimer.current !== null) window.clearTimeout(btnSuccessTimer.current);
      if (popTimer.current !== null) window.clearTimeout(popTimer.current);
      if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current);
    },
    [],
  );

  // A11Y (audit 2026-10-30): fokus awal ke field pertama begitu form
  // tampil (sekali saja — pertukaran mode berikutnya tidak mencuri fokus).
  React.useEffect(() => {
    if (checking || currentUserEmail || initialFocusDone.current) return;
    initialFocusDone.current = true;
    (isSignUp ? nameRef.current : emailRef.current)?.focus();
  }, [checking, currentUserEmail, isSignUp]);

  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // S-5 (audit 2026-10-30): tanpa batas waktu, provider yang lambat
        // membiarkan panel tertahan di "Memeriksa sesi…" selamanya. Lewat
        // 4 detik, perlakukan sebagai belum masuk (form tampil normal).
        const u = await Promise.race([
          getCurrentSupabaseUser(),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
        ]);
        if (alive) {
          setCurrentUserEmail(u?.email ?? null);
          setCurrentUserName(displayNameOfUser(u));
          // AUTHGOOGLE: kembali dari Google dengan sesi terbentuk →
          // langsung masuk aplikasi (animasi sukses 1,4 dtk seperti
          // login biasa); bootstrap SUPER_ADMIN berjalan lewat
          // listener sesi AuthContext. Pengguna Google tidak pernah
          // diarahkan ke panel kode (email Google terverifikasi).
          if (u && consumeOAuthReturnPending()) {
            triggerPop();
            successTimer.current = window.setTimeout(() => onSuccessLogin(), 1400);
          } else if (!u) {
            // Kembali dari OAuth tanpa sesi = provider menolak
            // (mis. Google belum diaktifkan): tampilkan pesan jujur
            // dari parameter error URL, lalu bersihkan URL.
            const oauthError = oauthReturnErrorInfo(window.location.search, window.location.hash);
            if (oauthError) {
              showServerError(oauthError);
              try {
                window.history.replaceState(null, '', window.location.pathname);
              } catch {
                /* URL tidak bisa dibersihkan — pesan tetap tampil */
              }
            }
            consumeOAuthReturnPending();
          }
        }
      } catch {
        if (alive) setCurrentUserEmail(null);
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // WS-A (2026-11-08): sesi PEMULIHAN (tautan reset kata sandi) tidak
  // boleh diperlakukan sebagai "sudah masuk" penuh oleh cek sesi di
  // atas — pengguna yang mengeklik tautan reset harus diarahkan
  // memasang kata sandi baru, bukan dilepas ke workspace dengan sandi
  // lama yang terlupakan. Sesi pemulihan ditandai
  // sessionStorage 'ezrab_pw_recovery' (satu-satunya pemakai kuncinya
  // adalah SupabaseLoginPanel, yang menangani pemasangan sandi baru);
  // di sini sesi seperti itu diperlakukan sebagai belum masuk agar
  // alur pemulihan yang menanganinya yang tampil.
  React.useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    const { data: sub } = client.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        try {
          sessionStorage.setItem('ezrab_pw_recovery', '1');
        } catch {
          /* storage tak tersedia — pemulihan tetap ditangani panel */
        }
        setCurrentUserEmail(null);
        setChecking(false);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  /* ---- Tracking kursor global: wajah/helm karakter mengikuti kursor
         (lerp rAF 0.35 seperti desain; saat email fokus, mousemove diabaikan
         dan target diatur progres ketikan email). ---- */
  React.useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    // A11Y-01: pengguna reduced-motion tidak dilacak kursornya sama
    // sekali (sama seperti tracker mata maskot utama di bawah).
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let curX = 0;
    let curY = 0;
    let raf = 0;
    const loop = () => {
      curX += (trackTarget.current.x - curX) * 0.35;
      curY += (trackTarget.current.y - curY) * 0.35;
      card.style.setProperty('--mx', curX.toFixed(3));
      card.style.setProperty('--my', curY.toFixed(3));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onMove = (e: MouseEvent) => {
      if (focusRef.current === 'email') return;
      const rect = card.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.26;
      const centerY = rect.top + rect.height * 0.68;
      trackTarget.current = {
        x: clampUnit((e.clientX - centerX) / 210),
        y: clampUnit((e.clientY - centerY) / 210),
      };
    };
    window.addEventListener('mousemove', onMove);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMove);
    };
  }, []);

  /* ---- Eye tracking maskot utama: hanya mata yang bergerak (interval
         lerp konvergen menulis --hx/--hy pada elemen hero); pointer keluar
         kartu/jendela -> kembali netral; nonaktif bila reduced-motion. ---- */
  React.useEffect(() => {
    if (!sceneReady) return;
    const card = cardRef.current;
    if (!card) return;
    const hero = card.querySelector('.mate--ezrab') as HTMLElement | null;
    if (!hero) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let timerId: number | null = null;
    const loop = () => {
      cx += (tx - cx) * 0.16;
      cy += (ty - cy) * 0.16;
      if (Math.abs(tx - cx) < 0.002) cx = tx;
      if (Math.abs(ty - cy) < 0.002) cy = ty;
      hero.style.setProperty('--hx', cx.toFixed(3));
      hero.style.setProperty('--hy', cy.toFixed(3));
      if (cx === tx && cy === ty && timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };
    const kick = () => {
      if (timerId === null) {
        loop();
        timerId = window.setInterval(loop, 16);
      }
    };
    const onMove = (e: PointerEvent | MouseEvent) => {
      if (reduceMotion.matches) return;
      const r = hero.getBoundingClientRect();
      if (!r.width) return;
      const hx = r.left + r.width / 2;
      const hy = r.top + r.height / 2;
      tx = clampUnit((e.clientX - hx) / 260);
      ty = clampUnit((e.clientY - hy) / 260);
      kick();
    };
    const onLeave = () => {
      tx = 0;
      ty = 0;
      kick();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('mousemove', onMove, { passive: true });
    card.addEventListener('pointerleave', onLeave);
    card.addEventListener('mouseleave', onLeave);
    document.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('mousemove', onMove);
      card.removeEventListener('pointerleave', onLeave);
      card.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('mouseleave', onLeave);
      if (timerId !== null) window.clearInterval(timerId);
    };
  }, [sceneReady]);

  /* ---- Kedip berkala + reaksi klik karakter (blink + bounce) ---- */
  React.useEffect(() => {
    if (!sceneReady) return;
    const card = cardRef.current;
    if (!card) return;
    const mates = Array.from(card.querySelectorAll('.mate'));
    let cancelled = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const scheduleBlink = () => {
      later(() => {
        if (cancelled) return;
        const m = moodRef.current;
        if (m === 'idle' || m === 'nosy') {
          mates.forEach((mate, idx) => {
            if (Math.random() > 0.25 || idx === 3) {
              later(() => {
                mate.classList.add('is-blinking');
                later(() => mate.classList.remove('is-blinking'), 140);
              }, idx * 55);
            }
          });
        }
        scheduleBlink();
      }, 2200 + Math.random() * 2600);
    };
    scheduleBlink();
    const clickHandlers: Array<{ el: Element; fn: () => void }> = [];
    mates.forEach((mate) => {
      const fn = () => {
        mate.classList.add('is-blinking');
        mate.classList.remove('mate-bounce');
        void mate.getBoundingClientRect();
        mate.classList.add('mate-bounce');
        later(() => mate.classList.remove('is-blinking'), 180);
      };
      mate.addEventListener('click', fn);
      clickHandlers.push({ el: mate, fn });
    });
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
      clickHandlers.forEach(({ el, fn }) => el.removeEventListener('click', fn));
    };
  }, [sceneReady]);

  const triggerPop = () => {
    setLoggingIn(true);
    if (popTimer.current !== null) window.clearTimeout(popTimer.current);
    popTimer.current = window.setTimeout(() => setLoggingIn(false), 1250);
  };

  const triggerShake = () => {
    setShaking(true);
    if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current);
    shakeTimer.current = window.setTimeout(() => setShaking(false), 500);
  };

  const switchMode = (toSignUp: boolean) => {
    setIsSignUp(toSignUp);
    setError(null);
    setErrorInfo(null);
    // AUTHGOOGLE: pemberitahuan email-terdaftar selesai begitu
    // pengguna beralih mode; email TIDAK dibersihkan (terbawa ke
    // panel Masuk agar langsung terisi).
    setRegisteredNotice(false);
    setFieldErrors({});
    dirtyFieldsRef.current.clear();
    submitAttemptedRef.current = false;
    setNotice(null);
    setAwaitingConfirmation(null);
    setOtpCode('');
    setOtpFieldError(null);
    setCaptchaError(null);
    setCaptchaToken(null);
    setCaptchaReset((v) => v + 1);
    setFocusField(null);
    // S-2 (audit 2026-10-30): sandi tidak ikut menyeberang mode — cegah
    // kata sandi (apalagi yang sedang terlihat) bocor ke tab sebelah.
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setPeekToggle(false);
    // AUTH-06: di halaman route, pertukaran mode menavigasikan URL agar
    // /masuk dan /daftar selalu cocok dengan mode form + judul halaman.
    if (onModeChange) {
      onModeChange(toSignUp ? 'daftar' : 'masuk');
    }
  };

  /** Tampilkan error server terklasifikasi + aksi pemulihannya. */
  const showServerError = (info: AuthErrorInfo) => {
    // AUTHGOOGLE: email terdaftar bukan kesalahan pengguna — sajikan
    // sebagai pemberitahuan netral, bukan kotak error + guncangan.
    if (info.kind === 'already_registered') {
      setError(null);
      setErrorInfo(null);
      setRegisteredNotice(true);
      return;
    }
    setErrorInfo(info);
    setError(authErrorMessage(info));
    triggerShake();
  };

  /** Kirim ulang kode konfirmasi (panel kode + email_not_confirmed). */
  const resendConfirmation = async (targetEmail: string) => {
    if (resendBusy || resendCooldown > 0) return;
    setResendBusy(true);
    try {
      const r = await resendSignupConfirmation(targetEmail, {
        captchaToken: captchaToken ?? undefined,
      });
      if (r.error) {
        showServerError(authErrorInfoOf(r.error));
      } else {
        setError(null);
        setErrorInfo(null);
        setNotice(t('landing.authx_resend_notice'));
        setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        // AUTHGOOGLE: tombol kirim ulang hijau sesaat "Kode terkirim".
        setResendSuccess(true);
        window.setTimeout(() => setResendSuccess(false), AUTH_BTN_SUCCESS_MS);
      }
    } finally {
      setResendBusy(false);
      if (siteKey) setCaptchaReset((v) => v + 1);
    }
  };

  /** Verifikasi kode konfirmasi (OTP) — sukses membentuk sesi dan
   *  melanjutkan seperti login berhasil (animasi pop 1,4 dtk). */
  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpBusy || !awaitingConfirmation) return;
    const code = normalizeOtpInput(otpCode);
    if (!isCompleteOtp(code)) {
      setOtpFieldError(t('landing.authx_otp_enter').replace('{count}', String(OTP_CODE_LENGTH)));
      triggerShake();
      return;
    }
    setOtpFieldError(null);
    setError(null);
    setErrorInfo(null);
    setNotice(null);
    triggerPop();
    setOtpBusy(true);
    const r = await verifySignupOtp(awaitingConfirmation, code);
    if (r.error) {
      setOtpBusy(false);
      showServerError(authErrorInfoOf(r.error));
      return;
    }
    // Sesi terbentuk; bootstrap workspace/SUPER_ADMIN berjalan lewat
    // listener sesi AuthContext. AUTHGOOGLE: sukses hijau ±900ms
    // pada tombol Verifikasi, lalu masuk aplikasi.
    runBtnSuccess(t('landing.authx_success'), () => onSuccessLogin());
  };

  /** Validasi satu kolom saat blur (AUTHFIX2: inline sebelum submit).
   * FIX36: kolom yang belum pernah diubah pengguna tidak ditandai
   * error hanya karena fokus melewatinya; sesudah submit dicoba,
   * validasi blur berlaku untuk semua kolom agar koreksi langsung
   * terverifikasi. */
  const validateFieldOnBlur = (field: 'name' | 'email' | 'password' | 'confirm') => {
    if (!dirtyFieldsRef.current.has(field) && !submitAttemptedRef.current) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (field === 'name') next.name = isSignUp && !name.trim() ? t('landing.authx_name_required') : undefined;
      if (field === 'email')
        next.email = !email.trim()
          ? t('landing.authx_email_required')
          : !EMAIL_FORMAT.test(email.trim())
            ? t('landing.authx_email_invalid')
            : undefined;
      if (field === 'password')
        next.password = isSignUp
          ? localizedPasswordError(validateNewPassword(password))
          : !password
            ? t('landing.authx_password_required')
            : undefined;
      if (field === 'confirm')
        next.confirm =
          isSignUp && password && password !== confirmPassword
            ? t('landing.authx_confirm_mismatch')
            : undefined;
      return next;
    });
  };

  const submit = async (e: React.FormEvent, forSignUp: boolean) => {
    e.preventDefault();
    // AUTHFIX2: cegah double-submit (klik ganda / Enter beruntun).
    if (submittingRef.current || busy) return;
    submitAttemptedRef.current = true;
    setError(null);
    setErrorInfo(null);
    setFieldErrors({});
    setNotice(null);
    // Pop karakter dari bawah setiap klik submit (sesuai desain).
    triggerPop();

    const failValidation = (msg: string) => {
      setError(msg);
      triggerShake();
    };

    // Login pemilik: verifikasi kata sandi ke server (kode akses Preview).
    // Email bebas (identitas tampilan saja); yang memutuskan = kata sandi.
    if (demoOnly && ownerLogin && !forSignUp) {
      if (!email.trim()) {
        failValidation(t('landing.authx_email_required'));
        return;
      }
      if (!EMAIL_FORMAT.test(email.trim())) {
        failValidation(t('landing.authx_email_invalid'));
        return;
      }
      if (!password) {
        failValidation(t('landing.authx_password_required'));
        return;
      }
      setBusy(true);
      try {
        const resp = await fetch('/api/access/owner-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ password }),
        });
        if (resp.ok) {
          // Animasi sukses 1,4 dtk (pola yang sama seperti jalur lain),
          // lalu masuk workspace; busy dibiarkan true selama animasi.
          successTimer.current = window.setTimeout(() => onSuccessLogin(), 1400);
          return;
        }
        const data = (await resp.json().catch(() => null)) as { message?: string } | null;
        setBusy(false);
        failValidation(data?.message || t('landing.authx_owner_password_wrong'));
      } catch {
        setBusy(false);
        failValidation(t('landing.authx_server_unreachable_local'));
      }
      return;
    }

    // AUTH-02: selama demo-only formulir email nonaktif — jangan pernah
    // mengirim kredensial ke provider yang tidak terkonfigurasi.
    if (demoOnly) {
      failValidation(t('landing.authx_demo_unavailable'));
      return;
    }
    if (!isSupabaseConfigured()) {
      failValidation(t('landing.authx_supabase_unavailable'));
      return;
    }

    // AUTH-09: validasi per-field — setiap field menyebut masalahnya
    // sendiri (bukan satu pesan gabungan), dan error hilang saat diketik.
    // AUTHFIX2: kata sandi baru minimal 8 karakter (masuk tidak dibatasi).
    const nextErrors: FieldErrors = {};
    if (forSignUp && !name.trim()) nextErrors.name = t('landing.authx_name_required');
    if (!email.trim()) nextErrors.email = t('landing.authx_email_required');
    else if (!EMAIL_FORMAT.test(email.trim())) nextErrors.email = t('landing.authx_email_invalid');
    if (forSignUp) {
      const pwError = validateNewPassword(password);
      if (pwError) nextErrors.password = localizedPasswordError(pwError);
    } else if (!password) nextErrors.password = t('landing.authx_password_required');
    if (forSignUp && password && password !== confirmPassword)
      nextErrors.confirm = t('landing.authx_confirm_mismatch');
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      triggerShake();
      return;
    }
    // AUTHFIX2: captcha wajib terisi bila site key terkonfigurasi.
    if (siteKey && !captchaToken) {
      setCaptchaError(t('landing.authx_captcha_required'));
      triggerShake();
      return;
    }
    setCaptchaError(null);

    submittingRef.current = true;
    setBusy(true);
    let successShown = false;
    try {
      const r = forSignUp
        ? await signUpWithEmailPassword(email.trim(), password, name.trim(), {
            captchaToken: captchaToken ?? undefined,
          })
        : await signInWithEmailPassword(email.trim(), password, {
            captchaToken: captchaToken ?? undefined,
          });
      if (r.error) {
        const info = authErrorInfoOf(r.error);
        // AUTHOTP: masuk dengan email belum terkonfirmasi diarahkan
        // ke panel kode yang sama seperti sesudah daftar.
        if (!forSignUp && info.kind === 'email_not_confirmed') {
          setAwaitingConfirmation(email.trim());
          setOtpCode('');
          setOtpFieldError(null);
          setNotice(t('landing.authx_err_email_not_confirmed'));
        } else {
          showServerError(info);
        }
      } else if (forSignUp && 'alreadyRegistered' in r && r.alreadyRegistered) {
        showServerError(authErrorInfoOf(r.error ?? { code: 'user_already_exists' }));
      } else if (forSignUp) {
        if (r.session) {
          // AUTH-10: konfirmasi email NONAKTIF — sesi langsung terbentuk,
          // pengguna benar-benar sudah masuk; perlakukan seperti login.
          // AUTHGOOGLE: sukses hijau ±900ms, lalu masuk aplikasi.
          successShown = true;
          triggerPop();
          runBtnSuccess(t('landing.authx_success'), () => onSuccessLogin());
        } else {
          // AUTHFIX2/AUTHOTP: keadaan menunggu konfirmasi — tampilkan
          // panel kode konfirmasi (OTP), bukan sekadar notice.
          // AUTHGOOGLE: sukses hijau dulu, baru panel kode tampil.
          successShown = true;
          runBtnSuccess(t('landing.authx_success'), () => {
            setAwaitingConfirmation(email.trim());
            setOtpCode('');
            setOtpFieldError(null);
            setBusy(false);
          });
        }
      } else {
        // AUTHGOOGLE: sukses hijau ±900ms, lalu lanjut ke workspace.
        successShown = true;
        triggerPop();
        runBtnSuccess(t('landing.authx_success'), () => onSuccessLogin());
      }
    } finally {
      submittingRef.current = false;
      // Token captcha sekali pakai — reset sesudah setiap percobaan.
      if (siteKey) setCaptchaReset((v) => v + 1);
      if (!successShown) setBusy(false);
    }
  };

  const forgotPassword = async () => {
    setError(null);
    setNotice(null);
    // Urutan pagar sama seperti submit: demo-only tidak pernah mengirim
    // email reset (provider tidak terkonfigurasi / pendaftaran tertutup).
    if (demoOnly) {
      setError(t('landing.authx_demo_unavailable'));
      triggerShake();
      return;
    }
    if (!isSupabaseConfigured()) {
      setError(t('landing.authx_supabase_unavailable'));
      triggerShake();
      return;
    }
    if (!email.trim()) {
      setFieldErrors((prev) => ({ ...prev, email: t('landing.authx_email_required_reset') }));
      triggerShake();
      return;
    }
    if (!EMAIL_FORMAT.test(email.trim())) {
      setFieldErrors((prev) => ({ ...prev, email: t('landing.authx_email_invalid') }));
      triggerShake();
      return;
    }
    if (siteKey && !captchaToken) {
      setCaptchaError(t('landing.authx_captcha_required'));
      triggerShake();
      return;
    }
    setCaptchaError(null);
    setResetBusy(true);
    try {
      const r = await requestPasswordReset(email.trim(), {
        captchaToken: captchaToken ?? undefined,
      });
      if (r.error) {
        showServerError(authErrorInfoOf(r.error));
      } else {
        // Pesan netral yang sama apa pun keadaan akunnya (tidak membocorkan
        // apakah email terdaftar); tautan mendarat di /masuk sebagai sesi
        // pemulihan dan ditangani SupabaseLoginPanel.
        setNotice(t('landing.authx_reset_notice'));
      }
    } finally {
      setResetBusy(false);
      if (siteKey) setCaptchaReset((v) => v + 1);
    }
  };

  const googleLogin = async () => {
    setError(null);
    setNotice(null);
    if (!isSupabaseConfigured()) {
      setError(t('landing.authx_supabase_unavailable'));
      return;
    }
    if (demoOnly) {
      setError(t('landing.authx_demo_unavailable'));
      return;
    }
    setGoogleBusy(true);
    // GOOGLELOADING (owner 2026-12-11): animasi loading berlanjut
    // selama probe provider dan sampai halaman berpindah ke Google;
    // keadaan sibuk hanya dimatikan bila alur gagal (pesan jujur
    // tampil, tombol kembali normal).
    const { error: gErr } = await signInWithGoogleOAuth().catch((e: unknown) => ({ error: e }));
    if (gErr) {
      showServerError(authErrorInfoOf(gErr));
      setGoogleBusy(false);
    }
    // Jika ok, browser redirect ke Google — animasi tetap berjalan
    // sampai navigasi terjadi.
  };

  const handleSignOut = async () => {
    // R2: Keluar di kartu login = akhiri SEMUA sesi (Supabase + role
    // demo + cookie gerbang), tanpa menghapus data workspace dan tanpa
    // navigasi (kartu tetap tampil sebagai formulir login). Sebelum
    // R2 hanya signOutSupabase. signOutSupabase mengembalikan {error}
    // sehingga kegagalan tercatat jujur di result, bukan ditelan.
    const result = await logoutSessionsOnly({
      logoutRole,
      hasSupabaseSession: currentUserEmail !== null,
      signOutSupabase,
    });
    if (!result.allAttemptedOk) {
      console.warn('[logout] partial failure:', result.errors);
    }
    setCurrentUserEmail(null);
    setCurrentUserName(null);
  };

  const spinner = <Loader2 size={15} className="animate-spin" />;

  // AUTHGOOGLE: isi tombol kirim tiga keadaan — biasa / loading
  // (spinner berjangkar + label proses + titik berdenyut) / sukses
  // hijau (centang tergambar + tulisan sukses). Label tidak pernah
  // bergeser oleh spinner (jangkar absolut AUTHOTP dipertahankan).
  const btnCheck = (
    <span className="btn-check" aria-hidden="true">
      <svg width={16} height={16} viewBox="0 0 24 24" fill="none">
        <path d="M4 12.5 L9.5 18 L20 6" stroke="#ffffff" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
  const btnDots = (
    <span className="btn-dots" aria-hidden="true">
      <span className="btn-dot" />
      <span className="btn-dot" />
      <span className="btn-dot" />
    </span>
  );
  const submitBtnContent = (isBusy: boolean, normalLabel: string, busyLabel: string) => (
    <span className="btn-content" aria-live="polite">
      {btnSuccess ? (
        <>
          {btnCheck}
          {btnSuccess}
        </>
      ) : (
        <span className="btn-label">
          <span className="btn-spinner" aria-hidden="true">{spinner}</span>
          {isBusy ? (
            <>
              {busyLabel}
              {btnDots}
            </>
          ) : (
            normalLabel
          )}
        </span>
      )}
    </span>
  );

  const fieldFocus = (field: FocusField, validate?: 'name' | 'email' | 'password' | 'confirm') => ({
    onFocus: () => setFocusField(field),
    onBlur: () => {
      if (focusRef.current === field) setFocusField(null);
      if (validate) validateFieldOnBlur(validate);
    },
  });

  const strength = passwordStrength(password);

  // AUTHUI 2026-12-06: entri peran demo kini tombol di DALAM kartu
  // (sebelumnya tautan melayang di bawah kartu). Perilaku persis sama
  // dengan tautan lama: entri cepat akun demo pertama + animasi pop,
  // jatuh ke panel peran bila entri cepat gagal.
  const handleDemoEntry = () => {
    if (demoOnly) {
      const demo = ROLE_ACCOUNTS[0];
      if (demo && loginWithPin(demo.id, demo.pin).ok) {
        setLoggingIn(true);
        successTimer.current = window.setTimeout(() => onSuccessLogin(), 1400);
        return;
      }
    }
    onShowRoleLogin?.();
  };

  return (
    <div className="sac-page">
      {/* Header maskot ringkas khusus HP (≤640px) — menggantikan panel
          ilustrasi besar; disembunyikan CSS di layar lebih lebar. */}
      <div className="sac2-mobile-head" aria-hidden="true">
        <span className="mh-mascot">
          <img src="/images/ezrab-mascot-greeting.png" alt="" />
        </span>
        <img className="mh-logo" src="/images/ez-logo-glossy.png" alt="" />
        <span>
          <span className="mh-name">EZRAB</span>
          <span className="mh-tag">{t('landing.authx_tagline')}</span>
        </span>
      </div>
      <div
        ref={cardRef}
        className={`sac2-card${loggingIn ? ' is-logging-in' : ''}${shaking ? ' shake' : ''}`}
        data-mood={mood}
        data-peek={peekToggle ? 'true' : 'false'}
      >
        {/* Tombol tutup menempel di pojok kartu (bukan melayang di pojok
            viewport) — di halaman route ini jalan kembali ke beranda. */}
        <button type="button" className="sac-close" onClick={onClose} aria-label={t('auth.tutup')}>
          <X size={20} />
        </button>

        {/* ---- Panel panggung maskot ----
            FIX36-ROTASI: 5 background berputar di belakang maskot
            (StageBackgroundRotator). role="img" lama dilepas karena
            kini panel memuat tombol indikator interaktif; adegan SVG
            membawa aria-label-nya sendiri. */}
        <div className="stage-panel">
          <StageBackgroundRotator />
          <React.Suspense
            fallback={
              <div className="sac2-scene-loading" aria-hidden="true">
                <img src="/images/ez-logo-glossy.png" alt="" />
              </div>
            }
          >
            <LoginMatesScene />
            <SceneReadyPing onReady={() => setSceneReady(true)} />
          </React.Suspense>
        </div>

        {/* ---- Panel form ---- */}
        <div className="form-panel">
          {checking ? (
            <div className="sac2-state">
              <Loader2 size={22} className="animate-spin" style={{ color: 'var(--ez-color-primary)' }} />
              <p>{t('landing.authx_checking_session')}</p>
            </div>
          ) : currentUserEmail ? (
            <div className="sac2-state">
              <h2>{t('landing.authx_already_signed_in')}</h2>
              <p>
                {t('landing.authx_signed_in_as')} <strong>{currentUserName || currentUserEmail}</strong>
              </p>
              <div className="sac2-state-row">
                <button type="button" className="primary-btn sac2-btn-auto" onClick={onSuccessLogin}>
                  {t('landing.authx_continue_app')}
                </button>
                <button type="button" className="sac2-btn-secondary" onClick={() => void handleSignOut()}>
                  <LogOut size={14} /> {t('landing.authx_sign_out')}
                </button>
              </div>
            </div>
          ) : awaitingConfirmation ? (
            <div className="sac2-state">
              <h2>{t('landing.authx_otp_title')}</h2>
              <p>
                {t('landing.authx_otp_sent_a')}
                <strong>{awaitingConfirmation}</strong>
                {t('landing.authx_otp_sent_b')
                  .replace('{count}', String(OTP_CODE_LENGTH))
                  .replace('{validity}', t('landing.authx_otp_validity'))}
              </p>
              {error && (
                <div className="sac2-banner sac2-banner-error" role="alert">
                  <AlertCircle size={14} /> {error}
                  {errorInfo?.action === 'resend_confirmation' && (
                    <button
                      type="button"
                      className="sac2-banner-action"
                      disabled={resendBusy || resendCooldown > 0}
                      onClick={() => void resendConfirmation(awaitingConfirmation)}
                    >
                      {resendBusy
                        ? t('landing.authx_sending')
                        : resendCooldown > 0
                          ? t('landing.authx_resend_countdown').replace('{count}', String(resendCooldown))
                          : t('landing.authx_resend_code')}
                    </button>
                  )}
                </div>
              )}
              {notice && (
                <div className="sac2-banner sac2-banner-ok" role="status">
                  <CheckCircle2 size={14} /> {notice}
                </div>
              )}
              <form className="sac2-otp-form" noValidate onSubmit={(e) => void verifyOtp(e)}>
                <div className={`input-line sac2-otp-line${otpFieldError ? ' has-error' : ''}`}>
                  <input
                    type="text"
                    className="text-input sac2-otp-input"
                    value={otpCode}
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="••••••"
                    aria-label={t('landing.authx_otp_aria').replace('{count}', String(OTP_CODE_LENGTH))}
                    aria-invalid={otpFieldError ? true : undefined}
                    aria-describedby={otpFieldError ? 'sac2-otp-error' : undefined}
                    disabled={otpBusy}
                    onChange={(e) => {
                      setOtpCode(normalizeOtpInput(e.target.value));
                      if (otpFieldError) setOtpFieldError(null);
                      if (error) setError(null);
                    }}
                  />
                </div>
                {otpFieldError && (
                  <p className="sac2-field-error" id="sac2-otp-error" role="alert">
                    {otpFieldError}
                  </p>
                )}
                <button
                  type="submit"
                  className={`primary-btn${otpBusy ? ' is-busy' : ''}${btnSuccess ? ' is-success' : ''}`}
                  disabled={otpBusy || !!btnSuccess}
                  aria-busy={otpBusy}
                >
                  {submitBtnContent(otpBusy, t('landing.authx_otp_verify'), t('landing.authx_otp_verifying'))}
                </button>
                <p className="sac2-otp-hint">
                  {t('landing.authx_otp_hint')}
                </p>
              </form>
              <div className="sac2-state-row">
                <button
                  type="button"
                  className={`sac2-btn-secondary${resendSuccess ? ' is-success' : ''}`}
                  disabled={resendBusy || resendCooldown > 0}
                  onClick={() => void resendConfirmation(awaitingConfirmation)}
                >
                  {resendSuccess
                    ? t('landing.authx_resend_sent')
                    : resendBusy
                      ? t('landing.authx_sending')
                      : resendCooldown > 0
                        ? t('landing.authx_resend_countdown').replace('{count}', String(resendCooldown))
                        : t('landing.authx_resend_code')}
                </button>
                <button type="button" className="sac2-otp-back" onClick={() => switchMode(false)}>
                  {t('landing.authx_otp_already_confirmed')}
                </button>
              </div>
              {/* AUTHUI: jalur demo tetap tersedia di keadaan ini (dulu
                  tautan di bawah kartu), kini tombol di dalam kartu. */}
              <button type="button" className="demo-btn demo-btn-state" onClick={handleDemoEntry}>
                {t('landing.authx_demo_entry')}
              </button>
            </div>
          ) : (
            <>
              <div className="sac2-logo-wrap">
                <img src="/images/ez-logo-glossy.png" alt="EZRAB" style={{ width: 46, height: 46, display: 'block' }} />
              </div>
              <div className="sac2-form-head">
                <h2 className="sac2-form-title">{isSignUp ? t('landing.authx_signup_title') : t('landing.auth_notice_signin_title')}</h2>
                <p className="sac2-form-subtitle">
                  {demoOnly
                    ? isSignUp
                      ? t('landing.authx_subtitle_demo_signup')
                      : ownerLogin
                        ? t('landing.authx_subtitle_demo_owner')
                        : t('landing.authx_subtitle_demo_signin')
                    : isSignUp
                      ? t('landing.authx_subtitle_signup')
                      : t('landing.authx_subtitle_signin')}
                </p>
              </div>

              <form noValidate onSubmit={(e) => void submit(e, isSignUp)}>
                {/* Banner nonaktif hanya di tab Masuk — di tab Daftar
                    disembunyikan atas permintaan owner (2026-10-30). */}
                {demoOnly && !ownerSignIn && !isSignUp && (
                  <div className="sac2-banner sac2-banner-ok" role="note">
                    {t('landing.authx_demo_banner')}
                  </div>
                )}
                {/* AUTHOTP: kolom khusus Daftar mengembang/menyusut
                    halus (grid-rows) agar tombol meluncur, bukan
                    melompat, saat mode berganti. Kolom tetap
                    terpasang tetapi nonaktif + tak terjangkau Tab
                    saat tertutup. */}
                <div className={`sac2-collapse${isSignUp ? ' is-open' : ''}`} aria-hidden={!isSignUp}>
                  <div className="sac2-collapse-inner">
                  <div className="field-group">
                    <label className="field-label" htmlFor="sac2-name">{t('auth.nama_lengkap')}</label>
                    <div className={`input-line${fieldErrors.name ? ' has-error' : ''}`}>
                      <input
                        ref={nameRef}
                        id="sac2-name"
                        type="text"
                        className="text-input"
                        value={name}
                        disabled={demoOnly || !isSignUp}
                        tabIndex={isSignUp ? 0 : -1}
                        required
                        aria-invalid={fieldErrors.name ? true : undefined}
                        aria-describedby={fieldErrors.name ? 'sac2-name-error' : undefined}
                        onChange={(e) => {
                          setName(e.target.value);
                          dirtyFieldsRef.current.add('name');
                          if (error) setError(null);
                          if (fieldErrors.name)
                            setFieldErrors((prev) => ({ ...prev, name: undefined }));
                        }}
                        placeholder={t('auth.nama_placeholder')}
                        autoComplete="name"
                        {...fieldFocus(null, 'name')}
                      />
                    </div>
                    {fieldErrors.name && (
                      <p className="sac2-field-error" id="sac2-name-error" role="alert">
                        {fieldErrors.name}
                      </p>
                    )}
                  </div>
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="sac2-email">{t('landing.authx_email_label')}</label>
                  <div className={`input-line${fieldErrors.email ? ' has-error' : ''}`}>
                    <input
                      ref={emailRef}
                      id="sac2-email"
                      type="email"
                      className="text-input"
                      value={email}
                      disabled={fieldsLocked}
                      required
                      aria-invalid={fieldErrors.email ? true : undefined}
                      aria-describedby={fieldErrors.email ? 'sac2-email-error' : undefined}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        dirtyFieldsRef.current.add('email');
                        if (error) setError(null);
                        if (registeredNotice) setRegisteredNotice(false);
                        if (fieldErrors.email)
                          setFieldErrors((prev) => ({ ...prev, email: undefined }));
                        // Karakter menoleh mengikuti progres ketikan email (desain).
                        const progress = Math.min(1, e.target.value.length / 24);
                        trackTarget.current = { x: 0.35 + progress * 0.65, y: -0.35 };
                      }}
                      placeholder={t('auth.email_placeholder')}
                      autoComplete="email"
                      {...fieldFocus('email', 'email')}
                    />
                  </div>
                  {fieldErrors.email && (
                    <p className="sac2-field-error" id="sac2-email-error" role="alert">
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="sac2-password">{t('auth.password')}</label>
                  <div className={`input-line${fieldErrors.password ? ' has-error' : ''}`}>
                    <input
                      id="sac2-password"
                      type={showPassword ? 'text' : 'password'}
                      className="text-input"
                      value={password}
                      disabled={fieldsLocked}
                      required
                      aria-invalid={fieldErrors.password ? true : undefined}
                      aria-describedby={fieldErrors.password ? 'sac2-password-error' : undefined}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        dirtyFieldsRef.current.add('password');
                        if (error) setError(null);
                        if (fieldErrors.password)
                          setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }}
                      placeholder={isSignUp ? t('landing.authx_password_placeholder_min').replace('{count}', String(PASSWORD_MIN_LENGTH)) : '••••••••'}
                      autoComplete={isSignUp ? 'new-password' : 'current-password'}
                      {...fieldFocus('password', 'password')}
                    />
                    <button
                      type="button"
                      className={`eye-btn${showPassword ? ' is-on' : ''}`}
                      onClick={() => setShowPassword((v) => !v)}
                      onMouseEnter={() => setPeekToggle(true)}
                      onMouseLeave={() => setPeekToggle(false)}
                      onFocus={() => setPeekToggle(true)}
                      onBlur={() => setPeekToggle(false)}
                      aria-label={showPassword ? t('landing.authx_eye_hide_password') : t('landing.authx_eye_show_password')}
                      aria-pressed={showPassword}
                      title={t('landing.authx_eye_title_password')}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p className="sac2-field-error" id="sac2-password-error" role="alert">
                      {fieldErrors.password}
                    </p>
                  )}
                  {/* AUTHOTP: meter kekuatan ikut mengembang halus. */}
                  <div className={`sac2-collapse${isSignUp && password.length > 0 ? ' is-open' : ''}`} aria-hidden={!(isSignUp && password.length > 0)}>
                    <div className="sac2-collapse-inner">
                    <div className="sac2-strength" aria-live="polite">
                      <div className="sac2-strength-bar" data-score={strength.score}>
                        <span style={{ width: `${strength.score * 33.33}%` }} />
                      </div>
                      <span className="sac2-strength-label">{localizedStrength(strength)}</span>
                    </div>
                    </div>
                  </div>
                </div>

                <div className={`sac2-collapse${isSignUp ? ' is-open' : ''}`} aria-hidden={!isSignUp}>
                  <div className="sac2-collapse-inner">
                  <div className="field-group">
                    <label className="field-label" htmlFor="sac2-confirm">{t('auth.konfirmasi_password')}</label>
                    <div className={`input-line${fieldErrors.confirm ? ' has-error' : ''}`}>
                      <input
                        id="sac2-confirm"
                        type={showConfirmPassword ? 'text' : 'password'}
                        className="text-input"
                        value={confirmPassword}
                        disabled={demoOnly || !isSignUp}
                        tabIndex={isSignUp ? 0 : -1}
                        required
                        aria-invalid={fieldErrors.confirm ? true : undefined}
                        aria-describedby={fieldErrors.confirm ? 'sac2-confirm-error' : undefined}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          dirtyFieldsRef.current.add('confirm');
                          if (error) setError(null);
                          if (fieldErrors.confirm)
                            setFieldErrors((prev) => ({ ...prev, confirm: undefined }));
                        }}
                        placeholder="••••••••"
                        autoComplete="new-password"
                        {...fieldFocus('password', 'confirm')}
                      />
                      <button
                        type="button"
                        className={`eye-btn${showConfirmPassword ? ' is-on' : ''}`}
                        tabIndex={isSignUp ? 0 : -1}
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        onMouseEnter={() => setPeekToggle(true)}
                        onMouseLeave={() => setPeekToggle(false)}
                        onFocus={() => setPeekToggle(true)}
                        onBlur={() => setPeekToggle(false)}
                        aria-label={showConfirmPassword ? t('landing.authx_eye_hide_confirm') : t('landing.authx_eye_show_confirm')}
                        aria-pressed={showConfirmPassword}
                        title={t('landing.authx_eye_title_confirm')}
                      >
                        {showConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    {fieldErrors.confirm && (
                      <p className="sac2-field-error" id="sac2-confirm-error" role="alert">
                        {fieldErrors.confirm}
                      </p>
                    )}
                  </div>
                  </div>
                </div>

                <div className={`sac2-collapse${!isSignUp && !demoOnly ? ' is-open' : ''}`} aria-hidden={isSignUp || demoOnly}>
                  <div className="sac2-collapse-inner">
                  <div style={{ textAlign: 'right', marginTop: -4 }}>
                    <button
                      type="button"
                      className="signup-link"
                      tabIndex={!isSignUp && !demoOnly ? 0 : -1}
                      onClick={() => void forgotPassword()}
                      disabled={resetBusy || busy || googleBusy}
                    >
                      {resetBusy ? t('landing.authx_sending') : t('auth.lupa_password')}
                    </button>
                  </div>
                  </div>
                </div>

                {error && (
                  <div className="sac2-banner sac2-banner-error" role="alert">
                    <AlertCircle size={14} /> {error}
                    {errorInfo?.action === 'retry' && (
                      <button
                        type="submit"
                        className="sac2-banner-action"
                        disabled={busy || googleBusy}
                      >
                        {t('common.coba_lagi')}
                      </button>
                    )}
                    {errorInfo?.action === 'resend_confirmation' && (
                      <button
                        type="button"
                        className="sac2-banner-action"
                        disabled={resendBusy || resendCooldown > 0}
                        onClick={() => void resendConfirmation(email.trim())}
                      >
                        {resendBusy
                          ? t('landing.authx_sending')
                          : resendCooldown > 0
                            ? t('landing.authx_resend_countdown').replace('{count}', String(resendCooldown))
                            : t('landing.authx_resend_code')}
                      </button>
                    )}
                  </div>
                )}
                {/* AUTHGOOGLE: email sudah terdaftar — pemberitahuan
                    netral (gaya informasi, bukan error) dengan aksi
                    Masuk (email terbawa otomatis) + Lupa password. */}
                {registeredNotice && (
                  <div className="sac2-banner sac2-banner-info" role="status">
                    <CheckCircle2 size={14} /> {t('landing.authx_err_already_registered')}
                    <button
                      type="button"
                      className="sac2-banner-action"
                      onClick={() => switchMode(false)}
                    >
                      {t('auth.masuk')}
                    </button>
                    <button
                      type="button"
                      className="sac2-banner-action"
                      disabled={resetBusy || busy}
                      onClick={() => {
                        switchMode(false);
                        void forgotPassword();
                      }}
                    >
                      {resetBusy ? t('landing.authx_sending') : t('auth.lupa_password')}
                    </button>
                  </div>
                )}
                {notice && (
                  <div className="sac2-banner sac2-banner-ok" role="status">
                    <CheckCircle2 size={14} /> {notice}
                  </div>
                )}

                {siteKey && !fieldsLocked && (
                  <div className="sac2-captcha">
                    <TurnstileWidget
                      siteKey={siteKey}
                      resetSignal={captchaReset}
                      onToken={(token) => {
                        setCaptchaToken(token);
                        if (token) setCaptchaError(null);
                      }}
                      onError={() =>
                        setCaptchaError(t('landing.authx_captcha_load_failed'))
                      }
                    />
                    {captchaError && (
                      <p className="sac2-field-error" role="alert">
                        {captchaError}
                      </p>
                    )}
                  </div>
                )}

                {/* AUTHOTP: spinner menempati slot tetap; label
                    bergeser dengan transform — tanpa lompatan teks. */}
                <button
                  type="submit"
                  className={`primary-btn${busy ? ' is-busy' : ''}${btnSuccess ? ' is-success' : ''}`}
                  disabled={fieldsLocked || busy || googleBusy || !!btnSuccess}
                  aria-busy={busy}
                >
                  {submitBtnContent(
                    busy,
                    isSignUp ? t('auth.daftar') : t('auth.masuk'),
                    isSignUp ? t('landing.authx_signing_up') : t('auth.masuk')
                  )}
                </button>

                {/* AUTHUI: satu pemisah "atau" untuk jalur alternatif —
                    Google (AUTHGOOGLE: selalu tampil; sebelum provider
                    aktif kliknya memberi pesan jujur) lalu peran demo,
                    keduanya di dalam kartu. */}
                <div className="or-divider">
                  <div className="or-line" />
                  <span className="or-text">{t('landing.authx_or')}</span>
                </div>

                {googleAuthEnabled() && (
                  <button
                    type="button"
                    className={`google-btn${googleBusy ? ' is-busy' : ''}`}
                    onClick={() => void googleLogin()}
                    disabled={demoOnly || googleBusy || busy}
                    aria-busy={googleBusy}
                  >
                    <span className="btn-icon-slot" aria-hidden="true">
                      <span className="btn-icon"><GoogleIcon /></span>
                      <span className="btn-ring" />
                    </span>
                    <span className="google-btn-label" aria-live="polite">
                      {googleBusy ? (
                        <>
                          {t('landing.authx_google_connecting')}
                          {btnDots}
                        </>
                      ) : isSignUp ? (
                        t('landing.authx_google_signup')
                      ) : (
                        t('landing.authx_google_signin')
                      )}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="demo-btn"
                  onClick={handleDemoEntry}
                >
                  {t('landing.authx_demo_entry')}
                </button>
                {ownerSignIn && (
                  <p className="sac2-owner-hint">
                    {t('landing.authx_owner_hint')}
                  </p>
                )}
              </form>

              <p className="signup-footer">
                <span>{isSignUp ? t('auth.sudah_punya') : t('auth.belum_punya')}</span>
                <button type="button" className="signup-link" onClick={() => switchMode(!isSignUp)}>
                  {isSignUp ? t('auth.masuk') : t('landing.authx_signup_free')}
                </button>
              </p>
            </>
          )}
        </div>
      </div>

    </div>
  );
};

export default SlidingAuthCard;
