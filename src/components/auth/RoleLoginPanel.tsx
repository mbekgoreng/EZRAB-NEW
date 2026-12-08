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

/** Gambar peran (generate AI, gaya seragam: helm putih + rompi biru). */
const ROLE_IMAGES: Partial<Record<RoleId, string>> = {
  qs: '/images/roles/role-qs.webp',
  estimator: '/images/roles/role-estimator.webp',
  kontraktor: '/images/roles/role-kontraktor.webp',
  konsultan: '/images/roles/role-konsultan.webp',
  team: '/images/roles/role-team.webp',
  // Direksi (2026-12-08) belum punya aset gambar — kartu memakai ubin
  // inisial, bukan gambar karangan.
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
      <img
        src={src}
        alt=""
        style={{
          width: `${size}px`, height: `${size}px`, borderRadius: '10px', flexShrink: 0,
          objectFit: 'cover', objectPosition: 'top center', background: '#eef2f7',
        }}
      />
    );
  }
  return (
    <div
      aria-hidden
      style={{
        width: `${size}px`, height: `${size}px`, borderRadius: '10px', flexShrink: 0,
        display: 'grid', placeItems: 'center', background: '#fef3c7', color: '#b45309',
        fontWeight: 800, fontSize: `${Math.round(size * 0.34)}px`,
      }}
    >
      {ROLE_INITIALS[roleId]}
    </div>
  );
};

/** Satu aksen biru login untuk semua kartu role (bahasa desain login EZRAB). */
const ROLE_BLUE = '#2563eb';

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
        setSuccess(`${t('auth.berhasil_masuk_sebagai')} ${account?.name ?? selectedRole}.`);
        setTimeout(() => onSuccess(), 650);
      } else {
        setError(t('auth.pin_salah'));
        setPin('');
        pinInputRef.current?.focus();
      }
    }, 350);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Title — disamakan dengan desain login: terpusat, badge biru */}
      <div style={{ textAlign: 'center' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '10.5px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            color: '#1e40af',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            padding: '4px 10px',
            borderRadius: '999px',
            marginBottom: '10px',
          }}
        >
          {t('auth.mode_demo')}
        </div>
        <h3 style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', letterSpacing: '-0.02em', margin: '0 0 6px' }}>
          {t('auth.judul_role')}
        </h3>
        <p style={{ fontSize: '13px', color: '#64748b', margin: 0, lineHeight: 1.55 }}>
          {selectedRole ? `${t('auth.masukkan_pin_untuk')} ${ROLE_ACCOUNTS.find((r) => r.id === selectedRole)?.name}.` : t('auth.subjudul_role')}
        </p>
      </div>

      {/* Feedback */}
      {error && (
        <div
          style={{
            display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px 12px',
            backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px',
            color: '#991b1b', fontSize: '12.5px', lineHeight: 1.4,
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
            backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px',
            color: '#166534', fontSize: '12.5px', lineHeight: 1.4,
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
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))',
              gap: '10px',
            }}
          >
            {ROLE_ACCOUNTS.map((role) => {
              const color = ROLE_BLUE;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => handleSelectRole(role.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '14px', textAlign: 'left',
                    padding: '12px 14px', borderRadius: '12px',
                    border: '1px solid transparent', background: '#eef2f7', cursor: 'pointer',
                    transition: 'all 0.15s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = color;
                    e.currentTarget.style.boxShadow = `0 4px 14px ${color}22`;
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'transparent';
                    e.currentTarget.style.boxShadow = 'none';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  <RoleAvatar roleId={role.id} size={56} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>{role.name}</div>
                    <div style={{ fontSize: '11.5px', fontWeight: 600, color }}>{role.title}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px', lineHeight: 1.4 }}>
                      {role.description}
                    </div>
                    <div style={{ fontSize: '11px', color: '#475569', marginTop: '6px', lineHeight: 1.4 }}>
                      {role.capabilityLine} · PIN demo
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <p style={{ fontSize: '11px', color: '#94a3b8', margin: 0, lineHeight: 1.5 }}>
            {t('auth.pilih_role_desc')}
          </p>

          {/* Strip klien terpisah — bukan kartu PIN demo. */}
          <div
            style={{
              border: '1px dashed #cbd5e1', borderRadius: '14px', padding: '14px 16px',
              display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: 1, minWidth: '220px' }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>{t('auth.klien_judul')}</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px', lineHeight: 1.5 }}>
                {t('auth.klien_desc')}
              </div>
            </div>
            <button
              type="button"
              onClick={handleEnterAsClient}
              style={{
                padding: '10px 18px', borderRadius: '999px', border: 'none',
                background: '#2563eb', color: '#ffffff', fontSize: '13px', fontWeight: 700, cursor: 'pointer',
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
                  background: '#eff6ff', border: '1px solid #bfdbfe',
                }}
              >
                <RoleAvatar roleId={role.id} size={40} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>{role.name}</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b' }}>{role.title}</div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedRole(null); setPin(''); setError(null); }}
                  style={{
                    background: 'none', border: 'none', color: '#64748b', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600,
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
              <label style={{ fontSize: '12px', fontWeight: 600, color: '#334155', display: 'block', marginBottom: '8px' }}>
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
                    borderRadius: '10px', border: '1px solid transparent', background: '#eef2f7',
                    fontSize: '22px', fontWeight: 700, letterSpacing: '0.5em', textAlign: 'center',
                    color: '#0f172a', outline: 'none',
                  }}
                  onFocus={(e) => {
                    e.currentTarget.style.borderColor = '#2563eb';
                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.15)';
                  }}
                  onBlur={(e) => {
                    e.currentTarget.style.borderColor = 'transparent';
                    e.currentTarget.style.boxShadow = 'none';
                  }}
                />
                <Fingerprint
                  size={20}
                  style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }}
                />
              </div>
              {/* PIN dots */}
              <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '10px' }}>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    style={{
                      width: '12px', height: '12px', borderRadius: '50%',
                      background: i < pin.length ? '#2563eb' : '#e2e8f0',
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
                background: 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 55%, #38bdf8 130%)',
                opacity: loading || pin.length !== 6 ? 0.65 : 1,
                color: '#ffffff', border: 'none', borderRadius: '22px',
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

      {/* Back link */}
      <div style={{ textAlign: 'center', fontSize: '12.5px', color: '#64748b', marginTop: '2px' }}>
        <button
          type="button"
          onClick={onBackToLogin}
          style={{ color: '#2563eb', fontWeight: 650, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          ← {t('auth.masuk')} / {t('auth.daftar')}
        </button>
      </div>
    </div>
  );
};

export default RoleLoginPanel;
