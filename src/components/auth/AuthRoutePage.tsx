/**
 * AuthRoutePage — halaman login EZRAB di route sendiri: /masuk & /daftar.
 *
 * Merender kartu login animasi yang sama seperti AuthModal
 * (SlidingAuthCard), tetapi sebagai halaman dokumen sungguhan, bukan
 * modal: halaman bisa di-scroll alami sehingga kartu setinggi apa pun
 * (mode daftar lebih tinggi) tetap terjangkau penuh, banner demo-only
 * mengalir di atas kartu, dan tombol tutup/kembali menempel di kartu —
 * bukan melayang di pojok viewport.
 *
 * Pengkabelan meniru AuthModal persis: demoOnly dari sumber yang sama
 * (LOGIN_UI di App), onSuccessLogin = perilaku pasca-login yang sama
 * (masuk aplikasi), onShowRoleLogin berganti ke RoleLoginPanel di
 * halaman ini juga dengan jalan kembali ke form, dan tutup/kembali =
 * navigasi ke '/'.
 */
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { navigateTo } from '../../routing/routes';
import { RoleLoginPanel } from './RoleLoginPanel';
import { SlidingAuthCard } from './SlidingAuthCard';
import { useI18n } from '../../i18n';

interface AuthRoutePageProps {
  initialTab?: 'masuk' | 'daftar';
  /** True bila backend login belum aktif: tampilkan banner + paksa peran demo. */
  demoOnly?: boolean;
  /** Login berhasil → masuk aplikasi (perilaku sama seperti modal). */
  onSuccessLogin: () => void;
  /** Kembali ke landing '/'. */
  onBackToLanding: () => void;
}

export const ROLE_CARD: React.CSSProperties = {
  // Model role 2026-12-08: panel role lebih lebar — grid 2 kolom di
  // desktop (6 kartu + strip klien), 1 kolom di HP.
  // ROLEPANELFIT 2026-12-09: kotak menyesuaikan luas layar — lebar
  // dibatasi 94vw, tinggi maks 92dvh, badan menggulir internal
  // (role-panel.css) sehingga strip Klien tidak pernah terpotong.
  width: 'min(880px, 94vw)',
  maxHeight: '92dvh',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  // Koreksi owner 2026-12-09: panel role selalu PUTIH di kedua mode
  // aplikasi — bukan token permukaan bertema.
  background: '#FFFFFF',
  borderRadius: '18px',
  boxShadow: '0 24px 70px -18px rgba(37, 99, 235, 0.35), 0 10px 24px rgba(15, 23, 42, 0.12)',
  padding: '18px 22px 14px',
  position: 'relative',
  // margin auto vertikal: terpusat aman — bila isi setinggi kartu,
  // tepi atas tetap terjangkau (tidak terpotong oleh flex centering).
  marginTop: 'auto',
  marginBottom: 'auto',
};

const ROLE_CLOSE: React.CSSProperties = {
  position: 'absolute',
  top: 14,
  right: 14,
  width: 36,
  height: 36,
  borderRadius: '50%',
  // Panel role selalu putih (koreksi owner 2026-12-09): tombol tutup
  // ikut putih dengan ikon slate gelap di kedua mode.
  border: '1px solid #E2E8F0',
  background: '#FFFFFF',
  color: '#64748B',
  display: 'grid',
  placeItems: 'center',
  cursor: 'pointer',
};

export const AuthRoutePage: React.FC<AuthRoutePageProps> = ({
  initialTab = 'masuk',
  demoOnly = false,
  onSuccessLogin,
  onBackToLanding,
}) => {
  const { t } = useI18n();
  const [showRole, setShowRole] = useState(false);

  if (showRole) {
    // Panel peran demo sebagai halaman (bukan overlay): kartu mengalir
    // di backdrop .sac-page varian route; X menempel di kartu dan
    // kembali ke beranda; panel sendiri punya jalan kembali ke form.
    return (
      <div className="sac-page sac-page--role" style={{ justifyContent: 'flex-start' }}>
        <div style={ROLE_CARD}>
          <button
            type="button"
            onClick={onBackToLanding}
            aria-label={t('landing.auth_back_home')}
            style={ROLE_CLOSE}
          >
            <X size={18} />
          </button>
          <RoleLoginPanel
            // FIX36: panel ini hanya tampil sesudah klik eksplisit tombol
            // "Coba masuk sebagai peran demo" — paksa peran demo + PIN.
            // Sebelumnya pemaksaan mengikuti demoOnly, sehingga mode
            // real-login jatuh ke SupabaseLoginPanel (kartu login lama)
            // dan tombol demo tidak pernah membuka demo.
            forceDemoRoles
            onSuccess={onSuccessLogin}
            onBackToLogin={() => setShowRole(false)}
          />
        </div>
      </div>
    );
  }

  return (
    <SlidingAuthCard
      initialTab={initialTab}
      onSuccessLogin={onSuccessLogin}
      onClose={onBackToLanding}
      onShowRoleLogin={() => setShowRole(true)}
      onModeChange={(tab) => {
        // AUTH-06: tukar mode = tukar route; query (mis. ?returnTo= untuk
        // AUTH-05) ikut dipertahankan agar tujuan pengguna tidak hilang.
        navigateTo(`${tab === 'daftar' ? '/daftar' : '/masuk'}${window.location.search}`);
      }}
      demoOnly={demoOnly}
    />
  );
};

export default AuthRoutePage;
