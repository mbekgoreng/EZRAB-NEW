import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Fingerprint,
  Loader2,
} from 'lucide-react';
import { ROLE_ACCOUNTS, type RoleId } from '../../auth/roleAccounts';
import { useRole } from '../../auth/RoleContext';
import { storeTryoutRole } from '../../roles/serverRoleTryout';
import { useI18n } from '../../i18n';
import { isSupabaseReadyForAuth } from '../../auth/authMode';
import { SupabaseLoginPanel } from './SupabaseLoginPanel';
import './role-panel.css';

/** Gambar peran (generate AI, gaya seragam: helm putih + rompi biru). */
const ROLE_IMAGES: Partial<Record<RoleId, string>> = {
  qs: '/images/roles/role-qs.webp',
  estimator: '/images/roles/role-estimator.webp',
  kontraktor: '/images/roles/role-kontraktor.webp',
  konsultan: '/images/roles/role-konsultan.webp',
  team: '/images/roles/role-team.webp',
  // Direksi (2026-12-09, koreksi owner "yang direksi gada"): karakter
  // berhelm putih + blazer navy memegang tablet grafik, gaya sama
  // dengan lima avatar lain — menggantikan ubin inisial DR.
  direksi: '/images/roles/role-direksi.webp',
};

const ROLE_INITIALS: Record<RoleId, string> = {
  qs: 'QS',
  estimator: 'ES',
  kontraktor: 'KT',
  konsultan: 'KP',
  team: 'PT',
  direksi: 'DR',
};

const RoleAvatar: React.FC<{ roleId: RoleId; size: number }> = ({ roleId, size }) => {
  const src = ROLE_IMAGES[roleId];
  if (src) {
    return (
      <div
        className="role-avatar"
        // Bingkai lebih tinggi dari lebar: karakter potret tampil
        // utuh dan cukup besar; aset persegi tetap utuh di tengah.
        style={{ width: `${size}px`, height: `${Math.round(size * 1.25)}px` }}
      >
        {/* contain (role-panel.css): karakter tampil utuh — aset
            QS/Team potret 1:2 sebelumnya terpotong oleh cover. */}
        <img src={src} alt="" />
      </div>
    );
  }
  return (
    <div
      aria-hidden
      style={{
        width: `${size}px`, height: `${size}px`, borderRadius: '10px', flexShrink: 0,
        display: 'grid', placeItems: 'center', background: 'var(--ez-hue-amber-bg)', color: 'var(--ez-hue-amber-text-dark)',
        fontWeight: 800, fontSize: `${Math.round(size * 0.34)}px`,
      }}
    >
      {ROLE_INITIALS[roleId]}
    </div>
  );
};

/** Satu aksen biru login untuk semua kartu role (bahasa desain login EZRAB).
 *  Token bertema: kontras ≥4,5:1 di terang (#1E40AF), gelap (#93C5FD),
 *  dan tema premium — hex tetap #2563eb gagal di gelap/premium. */
const ROLE_BLUE = 'var(--ez-hue-blue-text-deep)';

interface RoleLoginPanelProps {
  onSuccess: () => void;
  onBackToLogin: () => void;
  /** Tab awal untuk SupabaseLoginPanel (dari route /masuk vs /daftar). */
  initialMode?: 'signin' | 'signup';
  /** Paksa tampilkan role demo + PIN walau Supabase aktif (route /masuk/role). */
  forceDemoRoles?: boolean;
}

export const RoleLoginPanel: React.FC<RoleLoginPanelProps> = ({ onSuccess, onBackToLogin, initialMode = 'signin', forceDemoRoles = false }) => {
  // Semua hooks dipanggil TANPA syarat di awal (AUTH-07, audit 2026-10-29:
  // sebelumnya return dini mendahului hooks — pelanggaran rules-of-hooks
  // yang hanya stabil karena cek konfigurasi adalah konstanta build-time).
  const { t } = useI18n();
  // Teks kartu peran dilokalkan via landing.role_<id>_* (nilai id =
  // copy roleAccounts.ts persis); data PIN/kemampuan tidak berubah.
  const roleText = (id: RoleId, field: 'name' | 'title' | 'desc' | 'cap') =>
    t(`landing.role_${id}_${field}`);
  const { loginWithPin } = useRole();
  const [selectedRole, setSelectedRole] = useState<RoleId | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pinInputRef = useRef<HTMLInputElement>(null);

  // Phase 3: when real Supabase Auth is configured, demo PINs are REPLACED
  // by verified login — never shown side by side. Without Supabase config,
  // the legacy demo flow stays so the owner is never locked out.
  // forceDemoRoles bypasses this for the dedicated /masuk/role route.
  // AUTH-08: memakai cek ketat tunggal dari authMode (bukan lagi cek
  // keberadaan env saja) agar keadaan auth tidak tercampur dalam satu layar.
  if (isSupabaseReadyForAuth() && !forceDemoRoles) {
    return <SupabaseLoginPanel onSuccess={onSuccess} onBackToLogin={onBackToLogin} initialMode={initialMode} />;
  }

  // Klien bukan role PIN demo (keputusan owner 2026-12-08): jalur
  // terpisah lewat undangan proyek. Di demo, masuk sebagai peran
  // try-out CLIENT (lihat-saja) pada proyek contoh yang ada.
  const handleEnterAsClient = () => {
    storeTryoutRole('CLIENT');
    onSuccess();
  };

  const handleSelectRole = (roleId: RoleId) => {
    setSelectedRole(roleId);
    setPin('');
    setError(null);
    setSuccess(null);
    setTimeout(() => pinInputRef.current?.focus(), 60);
  };

  const handlePinChange = (value: string) => {
    // Hanya digit, maksimal 6.
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setPin(digits);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRole) return;
    if (pin.length !== 6) {
      setError(t('auth.pin_kosong'));
      return;
    }
    setLoading(true);
    setError(null);
    // Simulasi jeda verifikasi agar terasa seperti pemeriksaan nyata.
    setTimeout(() => {
      const result = loginWithPin(selectedRole, pin);
      setLoading(false);
      if (result.ok) {
        const account = ROLE_ACCOUNTS.find((r) => r.id === selectedRole);
        setSuccess(`${t('auth.berhasil_masuk_sebagai')} ${account ? roleText(account.id, 'name') : selectedRole}.`);
        setTimeout(() => onSuccess(), 650);
      } else {
        setError(t('auth.pin_salah'));
        setPin('');
        pinInputRef.current?.focus();
      }
    }, 350);
  };

  return (
    <div className="role-panel">
      {/* Title — disamakan dengan desain login: terpusat, badge biru.
          Kepala tetap terlihat; badan di bawahnya menggulir internal
          hanya bila isi melebihi tinggi kartu (ROLEPANELFIT). */}
      <div className="role-panel-head">
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '11.5px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            color: 'var(--ez-hue-blue-text-deep)',
            background: 'var(--ez-color-surface-secondary)',
            border: '1px solid var(--ez-hue-blue-border)',
            padding: '4px 10px',
            borderRadius: '999px',
            marginBottom: '6px',
          }}
        >
          {t('auth.mode_demo')}
        </div>
        <h3 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ez-color-text-primary)', letterSpacing: '-0.02em', margin: '0 0 4px' }}>
          {t('auth.judul_role')}
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--ez-color-text-secondary)', margin: 0, lineHeight: 1.5 }}>
          {selectedRole ? `${t('auth.masukkan_pin_untuk')} ${roleText(selectedRole, 'name')}.` : t('auth.subjudul_role')}
        </p>
      </div>

      <div className="role-panel-scroll">
      {/* Feedback */}
      {error && (
        <div
          style={{
            display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px 12px',
            backgroundColor: 'var(--ez-hue-rose-bg)', border: '1px solid var(--ez-hue-rose-border)', borderRadius: '8px',
            color: 'var(--ez-hue-red-text)', fontSize: '12.5px', lineHeight: 1.4,
          }}
        >
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div
          style={{
            display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px 12px',
            backgroundColor: 'var(--ez-hue-green-bg)', border: '1px solid var(--ez-hue-green-border)', borderRadius: '8px',
            color: 'var(--ez-hue-green-text-deep)', fontSize: '12.5px', lineHeight: 1.4,
          }}
        >
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{success}</span>
        </div>
      )}

      {!selectedRole ? (
        <>
          {/* Role selection grid — model role 2026-12-08: desktop 2
              kolom lebar (6 kartu), HP 1 kolom lewat auto-fit. */}
          <div className="role-grid">
            {ROLE_ACCOUNTS.map((role) => {
              const color = ROLE_BLUE;
              return (
                <button
                  key={role.id}
                  type="button"
                  className="role-card"
                  onClick={() => handleSelectRole(role.id)}
                >
                  <RoleAvatar roleId={role.id} size={48} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="role-name" style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{roleText(role.id, 'name')}</div>
                    <div className="role-title" style={{ fontSize: '12px', fontWeight: 700, color }}>{roleText(role.id, 'title')}</div>
                    <div className="role-desc" style={{ fontSize: '12.5px', color: 'var(--ez-color-text-secondary)', marginTop: '2px', lineHeight: 1.45 }}>
                      {roleText(role.id, 'desc')}
                    </div>
                    <div className="role-cap" style={{ fontSize: '12px', color: 'var(--ez-color-text-slate)', marginTop: '5px', lineHeight: 1.4 }}>
                      {roleText(role.id, 'cap')} · {t('landing.role_pin_demo')}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <p style={{ fontSize: '12px', color: 'var(--ez-color-text-secondary)', margin: 0, lineHeight: 1.5 }}>
            {t('auth.pilih_role_desc')}
          </p>

          {/* Strip klien terpisah — bukan kartu PIN demo. */}
          <div className="role-strip">
            <div className="role-strip-text" style={{ flex: 1, minWidth: '220px' }}>
              <div style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{t('auth.klien_judul')}</div>
              <div style={{ fontSize: '12.5px', color: 'var(--ez-color-text-secondary)', marginTop: '2px', lineHeight: 1.5 }}>
                {t('auth.klien_desc')}
              </div>
            </div>
            <button
              type="button"
              className="role-strip-btn"
              onClick={handleEnterAsClient}
              style={{
                padding: '10px 18px', borderRadius: '999px', border: 'none',
                background: 'var(--ez-color-primary)', color: 'var(--ez-color-on-primary)', fontSize: '13px', fontWeight: 700, cursor: 'pointer',
              }}
            >
              {t('auth.masuk_klien')}
            </button>
          </div>
        </>
      ) : (
        <>
          {/* Selected role summary */}
          {(() => {
            const role = ROLE_ACCOUNTS.find((r) => r.id === selectedRole)!;
            const color = ROLE_BLUE;
            return (
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: '12px',
                  padding: '12px 14px', borderRadius: '12px',
                  background: 'var(--ez-color-surface-secondary)', border: '1px solid var(--ez-hue-blue-border)',
                }}
              >
                <RoleAvatar roleId={role.id} size={40} />
                <div style={{ flex: 1 }}>
                  <div className="role-name" style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{roleText(role.id, 'name')}</div>
                  <div style={{ fontSize: '12px', color: 'var(--ez-color-text-secondary)' }}>{roleText(role.id, 'title')}</div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedRole(null); setPin(''); setError(null); }}
                  style={{
                    background: 'none', border: 'none', color: 'var(--ez-color-text-body)', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12.5px', fontWeight: 600,
                  }}
                >
                  <ArrowLeft size={14} /> {t('auth.kembali')}
                </button>
              </div>
            );
          })()}

          {/* PIN form */}
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ez-color-text-body)', display: 'block', marginBottom: '8px' }}>
                {t('auth.pin_placeholder')}
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  ref={pinInputRef}
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="••••••"
                  value={pin}
                  onChange={(e) => handlePinChange(e.target.value)}
                  maxLength={6}
                  style={{
                    width: '100%', height: '52px', padding: '0 14px 0 44px',
                    borderRadius: '10px', border: '1px solid var(--ez-color-border-line)', background: 'var(--ez-color-surface-tertiary)',
                    fontSize: '22px', fontWeight: 700, letterSpacing: '0.5em', textAlign: 'center',
                    color: 'var(--ez-color-text-primary)', outline: 'none',
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = 'var(--ez-color-primary)';
                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.15)';
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = 'var(--ez-color-border-line)';
                    e.currentTarget.style.boxShadow = 'none';
                  }}
                />
                <Fingerprint
                  size={20}
                  style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--ez-color-text-muted)', pointerEvents: 'none' }}
                />
              </div>
              {/* PIN dots */}
              <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '10px' }}>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    style={{
                      width: '12px', height: '12px', borderRadius: '50%',
                      background: i < pin.length ? 'var(--ez-hue-blue-text-deep)' : 'var(--ez-color-border-strong)',
                      transition: 'background 0.15s',
                    }}
                  />
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || pin.length !== 6}
              style={{
                width: '100%', height: '44px', marginTop: '4px',
                background: 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 60%, #38bdf8 160%)',
                opacity: loading || pin.length !== 6 ? 0.65 : 1,
                color: 'var(--ez-color-on-primary)', border: 'none', borderRadius: '22px',
                fontSize: '14.5px', fontWeight: 800,
                cursor: loading || pin.length !== 6 ? 'not-allowed' : 'pointer',
                transition: 'background 0.2s, transform 0.15s, opacity 0.2s',
                boxShadow: '0 10px 24px -10px rgba(37, 99, 235, 0.7)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              }}
            >
              {loading && <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />}
              <span>{loading ? t('auth.memproses') : t('auth.masuk_sebagai')}</span>
            </button>
          </form>
        </>
      )}

      </div>

      {/* Back link — kaki tetap terlihat di bawah area gulir */}
      <div className="role-panel-foot">
        <button
          type="button"
          onClick={onBackToLogin}
          style={{ color: 'var(--ez-hue-blue-text-deep)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          ← {t('auth.masuk')} / {t('auth.daftar')}
        </button>
      </div>
    </div>
  );
};

export default RoleLoginPanel;
