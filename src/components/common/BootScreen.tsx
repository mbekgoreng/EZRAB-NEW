import React from 'react';
import '../../styles/boot-screen.css';
import { useI18n } from '../../i18n';

/**
 * Layar muat bermerek — fallback Suspense untuk chunk berat (workspace).
 * Visualnya identik dengan layar "ezrab-boot" di index.html yang tampil
 * sebelum bundle awal selesai dimuat, supaya transisi muat terasa satu
 * kesatuan: navy, logo EZRAB asli, bar muat beranimasi.
 *
 * i18n: label/tagline bawaan dari landing.boot_*; prop `message`
 * diterima apa adanya (pemanggil di App.tsx yang melokalkannya,
 * mis. t('landing.boot_loading_workspace')).
 */
export const BootScreen: React.FC<{ message?: string }> = ({ message }) => {
  const { t } = useI18n();
  return (
    <div className="ezrab-boot" role="status" aria-label={t('landing.boot_loading_aria')}>
      <img className="ezrab-boot-logo" src="/images/ezrab-logo.png" alt="EZRAB" />
      <div className="ezrab-boot-tag">{message ?? t('landing.boot_tagline')}</div>
      <div className="ezrab-boot-bar">
        <i />
      </div>
    </div>
  );
};

/** Isi layar gagal muat — komponen fungsi agar bisa memakai hook i18n
 *  dari dalam class boundary di bawah. */
const ChunkErrorFallback: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="ezrab-boot" role="alert" aria-label={t('landing.boot_failed_aria')}>
      <img className="ezrab-boot-logo" src="/images/ezrab-logo.png" alt="EZRAB" />
      <div className="ezrab-boot-tag">{t('landing.boot_failed_text')}</div>
      <button
        type="button"
        className="ezrab-boot-retry"
        onClick={() => window.location.reload()}
      >
        {t('landing.boot_retry')}
      </button>
    </div>
  );
};

/**
 * Penjaga kegagalan muat chunk: bila unduhan chunk (mis. workspace) gagal
 * di tengah jalan (koneksi putus / berkas berubah setelah deploy), tampilkan
 * layar bermerek yang sama + tombol muat ulang, bukan layar error mentah.
 * Hanya membungkus pohon lazy — error render biasa di luar cakupannya
 * tetap berperilaku seperti sebelumnya bila boundary ini tidak dipasang.
 */
interface ChunkErrorBoundaryState {
  hasError: boolean;
}

export class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <ChunkErrorFallback />;
    }
    return this.props.children;
  }
}
