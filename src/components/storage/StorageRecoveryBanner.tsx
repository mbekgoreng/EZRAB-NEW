/**
 * StorageRecoveryBanner — pemberitahuan pemulihan penyimpanan (B-01/M-24).
 *
 * Menampilkan data korup yang terdeteksi ProjectContext saat muat awal.
 * Byte aslinya sudah dikarantina (atau, bila karantina gagal, kunci
 * aslinya dilindungi dari timpaan flush). User dapat mencoba memulihkan
 * dari karantina, mengunduh salinannya untuk pemulihan manual, atau
 * menutup pemberitahuan. Banner tidak pernah mengklaim data pulih
 * sebelum pemulihan benar-benar berhasil.
 */
import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useProject } from '../../context/ProjectContext';

export const StorageRecoveryBanner: React.FC = () => {
  const {
    storageRecoveryNotices,
    dismissStorageRecoveryNotice,
    downloadQuarantineCopy,
    attemptQuarantineRestore,
  } = useProject();

  const [restoreFailedKeys, setRestoreFailedKeys] = React.useState<Set<string>>(new Set());

  if (storageRecoveryNotices.length === 0) return null;

  const handleRestore = (key: string) => {
    const ok = attemptQuarantineRestore(key);
    if (!ok) {
      setRestoreFailedKeys((prev) => new Set(prev).add(key));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, margin: '12px 0' }}>
      {storageRecoveryNotices.map((notice) => (
        <div
          key={notice.key}
          role="alert"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '14px 16px',
            borderRadius: 'var(--ez-radius-control, 10px)',
            background: 'var(--ez-hue-amber-bg)',
            border: '1px solid var(--ez-hue-amber-border)',
            color: 'var(--ez-hue-amber-text-dark)',
          }}
        >
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <AlertTriangle size={18} color="var(--ez-hue-amber-text-deep)" style={{ flexShrink: 0, marginTop: 1 }} />
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
              Data {notice.label} tidak terbaca dari penyimpanan lokal.{' '}
              {notice.quarantineKey
                ? 'Salinan byte aslinya tersimpan aman di karantina.'
                : 'Salinan karantina gagal dibuat — data asli dipertahankan dan tidak ditimpa.'}
            </p>
          </div>

          {restoreFailedKeys.has(notice.key) && (
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ez-hue-rose-text)' }}>
              Salinan tidak dapat dipulihkan otomatis — unduh salinannya untuk pemulihan manual.
            </p>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            {notice.quarantineKey && (
              <button
                type="button"
                onClick={() => handleRestore(notice.key)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'var(--ez-color-primary)',
                  color: '#FFFFFF',
                  fontSize: 12.5,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Coba Pulihkan dari Karantina
              </button>
            )}
            {notice.quarantineKey && (
              <button
                type="button"
                onClick={() => downloadQuarantineCopy(notice.key)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  border: '1px solid var(--ez-hue-amber-border)',
                  background: 'var(--ez-color-surface)',
                  color: 'var(--ez-hue-amber-text-dark)',
                  fontSize: 12.5,
                  fontWeight: 650,
                  cursor: 'pointer',
                }}
              >
                Unduh Salinan Karantina
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissStorageRecoveryNotice(notice.key)}
              style={{
                padding: '7px 14px',
                borderRadius: 8,
                border: '1px solid var(--ez-hue-amber-border)',
                background: 'transparent',
                color: 'var(--ez-hue-amber-text-dark)',
                fontSize: 12.5,
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              Tutup
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
