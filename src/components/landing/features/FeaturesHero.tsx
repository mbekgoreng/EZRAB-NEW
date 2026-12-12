import React, { Suspense } from 'react';
import { ArrowRight, ArrowDown } from 'lucide-react';
import { ANCHORS } from './featuresContent';
import { useI18n } from '../../../i18n';

const ArchitecturalBackground = React.lazy(() =>
  import('../architectural/ArchitecturalBackground').then((m) => ({
    default: m.ArchitecturalBackground,
  })),
);

interface FeaturesHeroProps {
  onOpenWorkspace: () => void;
}

export const FeaturesHero: React.FC<FeaturesHeroProps> = ({ onOpenWorkspace }) => {
  const { t } = useI18n();
  const anchorLabel = (id: string, fallback: string): string => {
    const key: Record<string, string> = {
      mengapa: 'landing.fitur_anchor_why',
      ekosistem: 'landing.fitur_anchor_eco',
      'untuk-siapa': 'landing.fitur_anchor_who',
      mulai: 'landing.fitur_anchor_start',
      'mulai-dari-sini': 'landing.fiturb_anchor_begin',
    };
    return key[id] ? t(key[id]) : fallback;
  };
  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section className="fh-hero" aria-labelledby="fh-title">
      {/* Cinematic 3D background — lazy, with gradient fallback */}
      <div className="fh-bg" aria-hidden="true">
        <Suspense fallback={null}>
          <ArchitecturalBackground mode={0} />
        </Suspense>
      </div>
      <div className="fh-veil" aria-hidden="true" />

      <div className="fh-inner">
        {/* Motif garis dimensi gambar kerja */}
        <div className="fh-dim" aria-hidden="true">
          <span className="fh-dim-tick" />
          <span className="fh-dim-line" />
          <span className="fh-dim-label">DED → RAB</span>
          <span className="fh-dim-line" />
          <span className="fh-dim-tick" />
        </div>
        <h1 id="fh-title" className="fh-title">
          {t('landing.fitur_h1_a')}
          <br />
          {t('landing.fitur_h1_b')}
          <br />
          {t('landing.fitur_h1_c')}<span className="fh-accent">{t('landing.fitur_h1_accent')}</span>
        </h1>
        <p className="fh-lead">{t('landing.fitur_lead')}</p>
        <div className="fh-cta-row">
          <button type="button" className="fh-btn-primary" onClick={() => scrollTo('ekosistem')}>
            {t('landing.fitur_cta_explore')} <ArrowDown size={16} />
          </button>
          <button type="button" className="fh-btn-ghost" onClick={onOpenWorkspace}>
            {t('landing.fitur_cta_try')} <ArrowRight size={16} />
          </button>
        </div>

        {/* Anchor navigation */}
        <nav className="fh-anchors" aria-label={t('landing.fitur_anchors_aria')}>
          {ANCHORS.map((a) => (
            <button key={a.id} type="button" className="fh-anchor" onClick={() => scrollTo(a.id)}>
              {anchorLabel(a.id, a.label)}
            </button>
          ))}
        </nav>
      </div>

      <button
        type="button"
        className="fh-scroll"
        onClick={() => scrollTo('mengapa')}
        aria-label={t('landing.fitur_scroll_aria')}
      >
        <span className="fh-scroll-line" aria-hidden="true" />
      </button>
    </section>
  );
};
