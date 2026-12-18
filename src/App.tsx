import React, { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react';
import { ExactLandingPage } from './components/landing/ExactLandingPage';
import { DemoModal } from './components/common/DemoModal';
import { BootScreen, ChunkErrorBoundary } from './components/common/BootScreen';
import { NotificationProvider } from './notifications/NotificationContext';
import {
  OnboardingTour,
  migrateLegacyOnboardingFlag,
  useOnboardingTour,
} from './components/onboarding/OnboardingTour';
import { OnboardingProvider } from './components/onboarding/OnboardingContext';
import { ToastProvider } from './components/onboarding/Toast';
import { OnboardingOrchestrator, openDashboardTour } from './components/onboarding/OnboardingOrchestrator';
import { shouldScheduleAutoTour } from './components/onboarding/autoTourTrigger';
import { FeatureTutorialPlayer } from './components/onboarding/tutorials/FeatureTutorialPlayer';
import { WelcomeSlotGuard } from './components/onboarding/tutorials/WelcomeSlotGuard';
import { isAppPath, isSafeInternalReturnTo, navigateTo, parseWorkspaceRoute, paths, routeForMenu, routeLabel } from './routing/routes';
import { useI18n } from './i18n';
import { scrollToHashTarget } from './routing/scrollToHash';
import { useBrowserLocation } from './routing/useBrowserLocation';
import { resolveAuthMode, resolveLoginUi, type AuthMode } from './auth/authMode';
import { PasscodeGate } from './auth/PasscodeGate';

// Login dinonaktifkan sementara (perintah user 2026-10-12): seluruh pintu
// masuk login disembunyikan — CTA "Masuk/Daftar" langsung ke dashboard
// tanpa menampilkan modal atau halaman login. Ubah ke true untuk
// mengaktifkan kembali.
//
// FAIL-SAFE (audit auth 2026-10-17): flag true TANPA konfigurasi Supabase
// yang valid TIDAK mengunci owner dan TIDAK crash — aplikasi jatuh ke mode
// 'failsafe-demo' (akses terbuka seperti hari ini + banner peringatan).
// Lihat src/auth/authMode.ts untuk matriks resolusinya.
const AUTH_ENABLED = true;

// Login UI frontend-only (perintah user 2026-10-28): tombol "Masuk" /
// "Coba Gratis" membuka halaman login /masuk & /daftar walau AUTH_ENABLED=false. Backend
// login TIDAK ikut aktif — user akan mendesain ulang backend nanti.
// Di mode ini modal berjalan DEMO-ONLY: form email tampil, tapi submit
// email/Google gagal jujur karena Supabase belum terkonfigurasi (lihat
// SlidingAuthCard), dan jalur masuk yang jalan adalah peran demo lokal
// (RoleLoginPanel + forceDemoRoles). Owner tidak pernah terkunci:
// masuk demo → workspace seperti akses terbuka hari ini.
// Membalik flag ini ke false mengembalikan perilaku lama (CTA langsung
// ke workspace, modal tidak pernah tampil).
const LOGIN_UI_ENABLED = true;

/**
 * Mode auth efektif hasil resolusi flag + env. Dihitung sekali di module
 * scope karena import.meta.env di-inline saat build (vite).
 * - 'open'          : AUTH_ENABLED=false → perilaku hari ini (akses terbuka).
 * - 'real-login'    : AUTH_ENABLED=true + Supabase valid → login wajib aktif.
 * - 'failsafe-demo' : AUTH_ENABLED=true tapi Supabase belum valid → akses
 *                     terbuka + banner. Owner tidak pernah terkunci.
 */
const AUTH_MODE: AuthMode = resolveAuthMode(AUTH_ENABLED);

/** Keputusan tampilnya modal login (lihat src/auth/authMode.ts). */
const LOGIN_UI = resolveLoginUi(AUTH_MODE, LOGIN_UI_ENABLED);

if (typeof console !== 'undefined' && AUTH_MODE === 'failsafe-demo') {
  console.warn(
    '[EZRAB auth] AUTH_ENABLED=true tetapi konfigurasi Supabase belum valid ' +
      '(butuh VITE_SUPABASE_URL https:// + VITE_SUPABASE_ANON_KEY yang cukup panjang). ' +
      'Berjalan dalam mode fail-safe demo: akses terbuka, banner peringatan ditampilkan.'
  );
}

const FAILSAFE_BANNER_DISMISS_KEY = 'ezrab_auth_failsafe_dismissed';

/**
 * Banner fail-safe: hanya muncul saat AUTH_MODE === 'failsafe-demo'.
 * Dapat disembunyikan per sesi (sessionStorage); muncul lagi di sesi baru.
 */
const AuthFailsafeBanner: React.FC = () => {
  const [dismissed, setDismissed] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(FAILSAFE_BANNER_DISMISS_KEY) === '1') {
        setDismissed(true);
      }
    } catch {
      /* storage tidak tersedia — banner tetap tampil */
    }
  }, []);

  // Perbaikan overlap banner (2026-11-23): banner in-flow di atas dokumen,
  // navbar fixed top:0 — tanpa offset keduanya berebut 52px teratas dan
  // hasilnya ditentukan stacking context per halaman (overlap di / & /harga,
  // banner tertutup navbar di /fitur). Tinggi diukur live (wrap di HP)
  // dan disalurkan sebagai --ez-failsafe-banner-h untuk .ez-nav-dark.
  useEffect(() => {
    if (dismissed) return;
    const el = bannerRef.current;
    if (!el || typeof document === 'undefined') return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty('--ez-failsafe-banner-h', `${el.offsetHeight}px`);
    };
    apply();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(apply);
      ro.observe(el);
      return () => {
        ro.disconnect();
        root.style.removeProperty('--ez-failsafe-banner-h');
      };
    }
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--ez-failsafe-banner-h');
    };
  }, [dismissed]);

  if (dismissed) return null;

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(FAILSAFE_BANNER_DISMISS_KEY, '1');
    } catch {
      /* abaikan */
    }
    setDismissed(true);
  };

  return (
    <div
      ref={bannerRef}
      role="alert"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: '10px 16px',
        background: '#FEF3C7',
        borderBottom: '2px solid #F59E0B',
        color: '#92400E',
        fontSize: 13,
        fontWeight: 600,
        lineHeight: 1.5,
        position: 'relative',
        zIndex: 1000,
      }}
    >
      <span aria-hidden="true">⚠️</span>
      <span>
        Mode demo (fail-safe): konfigurasi login (Supabase) belum lengkap — workspace
        tetap dilindungi kode akses. Aktifkan login resmi sebelum go-live publik.
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Sembunyikan peringatan"
        style={{
          marginLeft: 8,
          border: '1px solid #F59E0B',
          background: 'transparent',
          color: '#92400E',
          borderRadius: 8,
          padding: '2px 10px',
          fontSize: 12,
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        Sembunyikan
      </button>
    </div>
  );
};

// Blog host lazy: markdown blog tidak ikut bundle awal aplikasi utama.
const BlogHostPage = lazy(() =>
  import('./blog/BlogHostPage').then((m) => ({ default: m.BlogHostPage })),
);

// Workspace lazy (code-splitting, mandat owner 2026-11-09): seluruh pohon
// workspace — WorkspaceView, ProjectProvider, engine, dan data AHSP
// generated (±20 MB sumber) — menjadi chunk terpisah yang baru diunduh
// saat pengguna masuk /app/*. Muat awal rute publik tidak menanggungnya.
const WorkspaceShell = lazy(() => import('./components/workspace/WorkspaceShell'));

// Halaman publik selain landing: lazy (audit performa 2026-11-10) agar muat
// awal rute "/" tidak menanggung kode halaman tentang/fitur/faq/harga/
// keunggulan/login/undangan. Masing-masing menjadi chunk terpisah yang baru
// diunduh saat rutenya dibuka; fallback Suspense ada di render root.
const AboutPage = lazy(() =>
  import('./components/about/AboutPage').then((m) => ({ default: m.AboutPage })),
);
const FeaturesPage = lazy(() =>
  import('./components/landing/features/FeaturesPage').then((m) => ({ default: m.FeaturesPage })),
);
const FaqPage = lazy(() =>
  import('./faq/FaqPage').then((m) => ({ default: m.FaqPage })),
);
const PricingPage = lazy(() =>
  import('./components/landing/pricing/PricingPage').then((m) => ({ default: m.PricingPage })),
);
const AdvantagesPage = lazy(() =>
  import('./components/landing/advantages/AdvantagesPage').then((m) => ({
    default: m.AdvantagesPage,
  })),
);
const AuthRoutePage = lazy(() =>
  import('./components/auth/AuthRoutePage').then((m) => ({ default: m.AuthRoutePage })),
);
const AcceptInvitationPage = lazy(() =>
  import('./components/auth/AcceptInvitationPage').then((m) => ({
    default: m.AcceptInvitationPage,
  })),
);
const PrivacyPage = lazy(() =>
  import('./components/public/PublicInfoPages').then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazy(() =>
  import('./components/public/PublicInfoPages').then((m) => ({ default: m.TermsPage })),
);
const AuthNoticePage = lazy(() =>
  import('./components/public/PublicInfoPages').then((m) => ({ default: m.AuthNoticePage })),
);
const PublicNotFoundPage = lazy(() =>
  import('./components/public/PublicInfoPages').then((m) => ({
    default: m.PublicNotFoundPage,
  })),
);

export const App: React.FC = () => {
  const { t, lang } = useI18n();
  const location = useBrowserLocation();
  const workspaceRoute = parseWorkspaceRoute(location.pathname, location.search);
  const isWorkspace = isAppPath(location.pathname);
  const isAccess = location.pathname === '/access';
  // Halaman publik penerimaan undangan: /accept-invitation/<token>
  // Token hanya dipakai untuk pemanggilan API (body), tidak dirender.
  const invitationMatch = location.pathname.match(/^\/accept-invitation\/([^/]+)\/?$/);
  const invitationToken = invitationMatch ? decodeURIComponent(invitationMatch[1]) : null;
  const isAbout = location.pathname === '/about' || location.hash === '#tentang';
  const isFeatures = location.pathname === '/fitur';
  const isAdvantages = location.pathname === '/keunggulan';
  // Halaman publik jujur (F6): /masuk & /daftar selama login nonaktif TIDAK
  // lagi jatuh diam-diam ke landing; /privacy & /terms punya halaman nyata;
  // path publik lain yang tak dikenal → 404 publik.
  const isAuthNotice =
    location.pathname === '/masuk' ||
    location.pathname === '/daftar' ||
    location.pathname === '/lupa-password' ||
    location.pathname.startsWith('/masuk/');
  const authNoticeTab: 'masuk' | 'daftar' = location.pathname === '/daftar' ? 'daftar' : 'masuk';
  // Route login sungguhan: /masuk & /daftar merender halaman login animasi
  // (AuthRoutePage) selama UI login aktif. /lupa-password adalah alias
  // deep-link ke tab masuk yang sama (tombol "Lupa password?" + alur
  // pemulihan type=recovery hidup di sana) — tanpa alias ini URL yang
  // ditebak pengguna jatuh ke 404. Bila UI login mati
  // (LOGIN_UI.showModal=false, mis. mode 'failsafe-demo'), ketiga route
  // jatuh ke AuthNoticePage seperti sebelumnya — owner tidak terkunci.
  const isAuthRoute =
    (location.pathname === '/masuk' ||
      location.pathname === '/daftar' ||
      location.pathname === '/lupa-password') &&
    LOGIN_UI.showModal;
  const isPrivacy = location.pathname === '/privacy';
  const isTerms = location.pathname === '/terms';
  const isFaq = location.pathname === '/faq';
  const isPricing = location.pathname === '/harga';
  const isHomePath = location.pathname === '/' || location.pathname === '';
  // Host blog: fallback SPA bila rewrite statis /blog/* tidak tersaji.
  const isBlogHost =
    typeof window !== 'undefined' && window.location.hostname === 'blog.ezrab.site';

  const [demoModalOpen, setDemoModalOpen] = useState(false);

  // Boot screen dihapus (permintaan user): aplikasi langsung tampil.
  // Flag migrasi onboarding tetap dijalankan sekali saat mount.
  const [booted] = useState(true);
  const { open: tourOpen, closeTour } = useOnboardingTour();
  const [tourPending, setTourPending] = useState(false);
  /** welcome otomatis hanya ditampilkan sekali per sesi, saat masuk workspace */
  const autoTourShownRef = useRef(false);
  /**
   * Workspace sungguh tampil (gerbang lolos + chunk termuat), dilaporkan
   * WorkspaceShell. Pop-up tutorial otomatis menunggu sinyal ini — bukan
   * sekadar URL /app/* — agar tidak muncul di atas layar kunci/boot dan
   * flag selesai tidak ter-set sebelum dashboard terlihat.
   */
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const handleWorkspaceReadyChange = useCallback(
    (ready: boolean) => setWorkspaceReady(ready),
    []
  );

  useEffect(() => {
    if (location.pathname === paths.app()) navigateTo(paths.dashboard(), { replace: true });
  }, [location.pathname]);


  // D-04/D-35 — hash-scroll pasca-mount: pada fresh load (`/#harga`,
  // `/fitur#faq`, deep-link apa pun), scroll anchor bawaan browser
  // berjalan sebelum React me-mount section target, sehingga pengguna
  // mendarat di hero. Efek ini mengulang sampai elemen ada (maks.
  // ~3 detik), jadi halaman lazy pun terkejar. Tanpa hash → no-op.
  useEffect(() => {
    if (!location.hash || location.hash.length < 2) return;
    return scrollToHashTarget(location.hash);
  }, [location.pathname, location.hash]);

  // Judul tab mengikuti bahasa aktif (i18n): judul Masuk/Daftar dan
  // 'Halaman tidak ditemukan' memakai key kamus yang sudah ada
  // (auth.masuk/auth.daftar, dash.err_page_title). Judul workspace tetap
  // memakai routeLabel() — modul routes.ts tidak punya akses hook dan
  // nilainya dikunci tes d17RouteLabels. Judul rute publik lain memakai
  // key landing.title_* (i18n sisa permukaan publik 2026-12-12).
  useEffect(() => {
    if (isBlogHost) document.title = 'Blog EZRAB';
    else if (isWorkspace) document.title = workspaceRoute.status === 'not-found' ? `${t('dash.err_page_title')} — EZRAB` : `${routeLabel(workspaceRoute)} — EZRAB`;
    else if (isAccess) document.title = `${t('landing.title_access')} — EZRAB`;
    else if (invitationToken) document.title = `${t('landing.title_invitation')} — EZRAB`;
    else if (isAbout) document.title = t('landing.title_about');
    else if (isFeatures) document.title = t('landing.title_features');
    else if (isAdvantages) document.title = t('landing.title_advantages');
    else if (isPrivacy) document.title = `${t('landing.title_privacy')} — EZRAB`;
    else if (isTerms) document.title = `${t('landing.title_terms')} — EZRAB`;
    else if (isFaq) document.title = `${t('landing.title_faq')} — EZRAB`;
    else if (isPricing) document.title = `${t('landing.title_pricing')} — EZRAB`;
    else if (isAuthRoute) document.title = authNoticeTab === 'daftar' ? `${t('auth.daftar')} — EZRAB` : `${t('auth.masuk')} — EZRAB`;
    else if (isAuthNotice) document.title = authNoticeTab === 'daftar' ? `${t('auth.daftar')} — EZRAB` : `${t('auth.masuk')} — EZRAB`;
    else if (!isHomePath) document.title = `${t('dash.err_page_title')} — EZRAB`;
    else document.title = t('landing.title_home');
  }, [isAbout, isFeatures, isAdvantages, isWorkspace, workspaceRoute, isPrivacy, isTerms, isFaq, isPricing, isAuthRoute, isAuthNotice, authNoticeTab, isHomePath, lang, t]);

  useEffect(() => {
    migrateLegacyOnboardingFlag(); // idempoten: pengguna lama tidak ditanya ulang
  }, []);

  // Welcome otomatis HANYA di dalam workspace (/app/*), bukan di landing page,
  // dan hanya setelah workspace sungguh tampil (workspaceReady). Mencakup
  // alur landing -> klik Masuk -> dashboard (tanpa reboot) serta deep-link /
  // refresh langsung di /app/*. Ref sesi dikunci saat pop-up BENAR-BENAR
  // tampil (di dalam timer), bukan saat dijadwalkan — pembatalan timer oleh
  // cleanup (keluar workspace <900 ms, render ulang) tidak lagi membuang
  // satu-satunya kesempatan sesi ini; penjadwalan ulang aman karena flag
  // selesai hanya ter-set saat pengguna menutup/menyelesaikan tur.
  useEffect(() => {
    if (
      !shouldScheduleAutoTour({
        booted,
        isWorkspace,
        workspaceReady,
        autoShownThisSession: autoTourShownRef.current,
      })
    )
      return;
    const t = window.setTimeout(() => {
      autoTourShownRef.current = true;
      setTourPending(true);
    }, 900);
    return () => window.clearTimeout(t);
  }, [booted, isWorkspace, workspaceReady]);

  const handleTourClose = useCallback((completed: boolean) => {
    setTourPending(false);
    closeTour();
    // Welcome selesai (bukan dilewati) → tawarkan dashboard tour jika belum pernah dilihat.
    // Berlaku juga saat welcome dibuka ulang via "Tutorial EZRAB" (bug 2026-10-16).
    if (completed) {
      try {
        const seen = window.localStorage.getItem('ezrab_tour_seen_dashboard-tour');
        if (seen !== '1') {
          setTimeout(() => openDashboardTour(), 600);
        }
      } catch {
        /* abaikan */
      }
    }
  }, [closeTour]);

  const handleSetWorkspace = (val: boolean) => {
    navigateTo(val ? paths.dashboard() : paths.home());
  };

  const handleOpenAbout = () => {
    navigateTo(paths.about());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenFeaturesPage = () => {
    navigateTo('/fitur');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenPricing = () => {
    navigateTo(paths.pricing());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAuth = (tab: 'masuk' | 'daftar' = 'masuk') => {
    // Pintu masuk login sekarang berupa route sendiri (/masuk & /daftar)
    // selama UI login aktif — mode 'real-login' (penuh) dan 'open' +
    // LOGIN_UI_ENABLED (demo-only). Mode lain (termasuk 'failsafe-demo')
    // selalu memberi akses terbuka — tidak pernah mengunci owner.
    if (LOGIN_UI.showModal) {
      navigateTo(tab === 'daftar' ? '/daftar' : '/masuk');
      window.scrollTo({ top: 0 });
      return;
    }
    handleSetWorkspace(true);
  };

  const handleReturnToLanding = () => {
    navigateTo(paths.home());
    setDemoModalOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenFeatures = () => {
    handleReturnToLanding();
    setTimeout(() => {
      const el = document.getElementById('fitur');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }, 150);
  };

  let content: React.ReactNode = null;

  if (isBlogHost && !isWorkspace && !isAccess) {
    // Subdomain blog: indeks/artikel dari data markdown yang sama — bukan
    // landing (audit A-1). Path /app/* tetap ke workspace normal.
    content = (
      <Suspense
        fallback={
          <div style={{ padding: '48px', fontFamily: 'system-ui' }}>
            Memuat Blog EZRAB…
          </div>
        }
      >
        <BlogHostPage pathname={location.pathname} />
      </Suspense>
    );
  } else if (invitationToken) {
    // Penerimaan undangan bersifat publik (di luar shell workspace dan di
    // luar PasscodeGate) — keamanan ditegakkan server-side oleh endpoint
    // /api/invitations/* (validasi token + redeem atomik ber-JWT).
    content = <AcceptInvitationPage token={invitationToken} />;
  } else if (isAccess) {
    // Halaman gerbang akses (target redirect middleware untuk /app/* tanpa
    // sesi). Validasi kode sepenuhnya di server — lihat src/auth/passcode.ts.
    // FIX36: halaman ini SELALU mengaktifkan gerbang. Sebelumnya
    // enabled={AUTH_MODE !== 'real-login'} membuat mode real-login
    // merender children kosong (halaman putih) padahal middleware tetap
    // mengarahkan deep-link /app/* ke sini di Preview.
    content = (
      <PasscodeGate enabled standalone />
    );
  } else if (isWorkspace) {
    // Komposisi gerbang + provider + WorkspaceView hidup di WorkspaceShell
    // (chunk terpisah). Selama chunk diunduh, tampil layar muat bermerek
    // yang sama dengan layar boot index.html; bila unduhan gagal, boundary
    // menawarkan muat ulang — perilaku sesudah tampil identik seperti
    // sebelumnya.
    content = (
      <ChunkErrorBoundary>
        <Suspense fallback={<BootScreen message={t('landing.boot_loading_workspace')} />}>
          <WorkspaceShell
            authMode={AUTH_MODE}
            route={workspaceRoute}
            onBackToLanding={handleReturnToLanding}
            onNavigateMenu={(menu, projectId, sub) => navigateTo(routeForMenu(menu, projectId, undefined, sub))}
            onReadyChange={handleWorkspaceReadyChange}
          />
        </Suspense>
      </ChunkErrorBoundary>
    );
  } else if (isAbout) {
    content = (
      <AboutPage
        onBackToLanding={handleReturnToLanding}
        onOpenWorkspace={() => handleOpenAuth('daftar')}
        onOpenFeatures={handleOpenFeatures}
      />
    );
  } else if (isFeatures) {
    content = (
      <FeaturesPage
        onBackToLanding={handleReturnToLanding}
        onOpenAuth={handleOpenAuth}
        onOpenWorkspace={() => handleOpenAuth('daftar')}
        onOpenPricing={handleOpenPricing}
        onOpenAdvantages={() => {
          navigateTo('/keunggulan');
          window.scrollTo(0, 0);
        }}
      />
    );
  } else if (isFaq) {
    content = (
      <FaqPage
        onOpenAuth={handleOpenAuth}
        onBackToLanding={handleReturnToLanding}
        onOpenAbout={handleOpenAbout}
        onOpenAdvantages={() => {
          navigateTo('/keunggulan');
          window.scrollTo(0, 0);
        }}
      />
    );
  } else if (isPricing) {
    content = (
      <PricingPage
        onOpenAuth={handleOpenAuth}
        onBackToLanding={handleReturnToLanding}
        onOpenAbout={handleOpenAbout}
        onOpenAdvantages={() => {
          navigateTo('/keunggulan');
          window.scrollTo(0, 0);
        }}
      />
    );
  } else if (isAdvantages) {
    content = (
      <AdvantagesPage
        onBackToLanding={handleReturnToLanding}
        onOpenAuth={handleOpenAuth}
        onOpenWorkspace={() => handleOpenAuth('daftar')}
        onOpenFeatures={handleOpenFeaturesPage}
      />
    );
  } else if (isPrivacy) {
    content = (
      <PrivacyPage
        onBackToLanding={handleReturnToLanding}
        onOpenWorkspace={() => handleSetWorkspace(true)}
      />
    );
  } else if (isTerms) {
    content = (
      <TermsPage
        onBackToLanding={handleReturnToLanding}
        onOpenWorkspace={() => handleSetWorkspace(true)}
      />
    );
  } else if (isAuthRoute) {
    // /masuk & /daftar: halaman login animasi di route sendiri — kartu
    // yang sama seperti modal, tetapi halaman dokumen: bisa di-scroll
    // alami, banner demo-only mengalir di atas kartu, dan tombol kembali
    // menempel di kartu. Login/peran-demo berhasil → masuk aplikasi,
    // persis perilaku modal sebelumnya.
    content = (
      <AuthRoutePage
        initialTab={authNoticeTab}
        demoOnly={LOGIN_UI.demoOnly}
        onSuccessLogin={() => {
          // AUTH-05: tujuan asal (?returnTo=) dipertahankan lewat login —
          // hanya path internal /app yang lolos validasi; selain itu
          // perilaku lama (dashboard) berlaku.
          const returnTo = new URLSearchParams(location.search).get('returnTo');
          if (returnTo && isSafeInternalReturnTo(returnTo) && isAppPath(returnTo)) {
            navigateTo(returnTo);
          } else {
            handleSetWorkspace(true);
          }
        }}
        onBackToLanding={handleReturnToLanding}
      />
    );
  } else if (isAuthNotice) {
    // Sisa jalur pemberitahuan: sub-path /masuk/* dan /masuk & /daftar
    // saat UI login tidak aktif (LOGIN_UI.showModal=false) — tampilkan
    // pemberitahuan jujur + jalan masuk aplikasi, bukan landing diam-diam.
    content = (
      <AuthNoticePage
        tab={authNoticeTab}
        onBackToLanding={handleReturnToLanding}
        onOpenWorkspace={() => handleSetWorkspace(true)}
      />
    );
  } else if (!isHomePath) {
    // Path publik tak dikenal → 404 yang jelas, bukan landing tanpa penjelasan.
    content = (
      <PublicNotFoundPage
        onBackToLanding={handleReturnToLanding}
        onOpenWorkspace={() => handleSetWorkspace(true)}
      />
    );
  } else {
    content = (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--ezrab-bg, var(--ez-hue-slate-bg))',
          color: 'var(--ezrab-text, #0f172a)',
        }}
      >
        {/* Exact Landing Page matching reference design */}
        <ExactLandingPage
          onOpenWorkspace={() => handleSetWorkspace(true)}
          onOpenAuth={(tab) => handleOpenAuth(tab || 'masuk')}
          onOpenDemo={() => setDemoModalOpen(true)}
          onBackToLanding={handleReturnToLanding}
          onOpenAbout={handleOpenAbout}
          onOpenAdvantages={() => {
            navigateTo('/keunggulan');
            window.scrollTo(0, 0);
          }}
          onOpenFaq={() => {
            navigateTo(paths.faq());
            window.scrollTo(0, 0);
          }}
          onOpenPricing={handleOpenPricing}
        />

        {/* AuthModal lama sudah dipensiunkan (AUTH-07, audit 2026-10-29):
            tidak ada pemanggil yang pernah membukanya sejak CTA pindah ke
            route /masuk & /daftar (AuthRoutePage). */}
        <DemoModal
          isOpen={demoModalOpen}
          onClose={() => setDemoModalOpen(false)}
          onOpenWorkspace={() => handleSetWorkspace(true)}
        />

      </div>
    );
  }

  return (
    <NotificationProvider>
      <ToastProvider>
        <OnboardingProvider>
          {/* Banner fail-safe hanya di mode 'failsafe-demo' (AUTH_ENABLED=true
              tanpa Supabase valid). Di mode 'open'/'real-login' tidak tampil. */}
          {AUTH_MODE === 'failsafe-demo' && <AuthFailsafeBanner />}
          <Suspense fallback={<BootScreen message={t('landing.boot_loading_page')} />}>{content}</Suspense>
          <OnboardingTour open={tourOpen || tourPending} onClose={handleTourClose} />
          <OnboardingOrchestrator />
          <FeatureTutorialPlayer />
          <WelcomeSlotGuard active={tourOpen || tourPending} />
        </OnboardingProvider>
      </ToastProvider>
    </NotificationProvider>
  );
};

export default App;
