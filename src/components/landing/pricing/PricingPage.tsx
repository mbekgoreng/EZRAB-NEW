import React, { useEffect, useRef } from 'react';
import '../../../styles/landing-ai-showcase.css';
import '../../../styles/landing-critical.css';
import '../../../styles/exact-landing-flagship-mobile.css';
import { ExactNavbar } from '../exact/ExactNavbar';
import { ExactFooter } from '../exact/ExactFooter';
import { PricingCards, PricingComparison } from '../exact/PricingBlocks';
import { enhanceLandingMotion } from '../exact/motionEnhancer';
import { useI18n } from '../../../i18n';

interface PricingPageProps {
  onOpenAuth: (tab?: 'masuk' | 'daftar') => void;
  onBackToLanding?: () => void;
  onOpenAbout?: () => void;
  onOpenAdvantages?: () => void;
}

/**
 * Halaman Harga & Paket (/harga) — rumah lengkap billing EZRAB:
 * empat kartu paket + tabel perbandingan fitur Spec Billing v1.0 +
 * ketentuan transparan. Landing hanya menampilkan versi minimal
 * (kartu + tombol ke halaman ini). Harga/kredit dari plans.ts.
 */
export const PricingPage: React.FC<PricingPageProps> = ({
  onOpenAuth,
  onBackToLanding,
  onOpenAbout,
  onOpenAdvantages,
}) => {
  useEffect(() => {
    void import('../../../styles/exact-landing.css');
  }, []);

  const pageRef = useRef<HTMLDivElement>(null);
  const { t, lang } = useI18n();
  useEffect(() => {
    if (!pageRef.current) return;
    return enhanceLandingMotion(pageRef.current);
  }, [lang]);

  return (
    <div ref={pageRef} style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--ez-color-surface)' }}>
      <ExactNavbar
        onOpenAuth={onOpenAuth}
        onBackToLanding={onBackToLanding}
        onOpenAbout={onOpenAbout}
        onOpenAdvantages={onOpenAdvantages}
      />
      <main style={{ flexGrow: 1 }}>
        <div className="ezai-scope">
          <section className="ezai-sec" style={{ paddingTop: '120px' }}>
            <div className="grid-bg"></div>
            <div className="wrap" style={{ position: 'relative' }}>
              <div className="center">
                <span className="eyebrow">{t('landing.harga_eyebrow')}</span>
                <h2>{t('landing.harga_title_a')}<span className="bl">{t('landing.harga_title_accent')}</span></h2>
                <p className="sub" style={{ margin: '0 auto' }}>
                  {t('landing.harga_sub')}
                </p>
              </div>
              <PricingCards onOpenAuth={onOpenAuth} />
              <PricingComparison />
              <p className="demo-note" style={{ textAlign: 'center' }}>
                {t('landing.harga_demo_note')}
              </p>
            </div>
          </section>
        </div>
      </main>
      <ExactFooter />
    </div>
  );
};
