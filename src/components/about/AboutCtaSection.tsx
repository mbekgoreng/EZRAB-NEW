import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Layers } from 'lucide-react';
import { useI18n } from '../../i18n';

interface AboutCtaSectionProps {
  onStartFree: () => void;
  onViewFeatures: () => void;
}

export const AboutCtaSection: React.FC<AboutCtaSectionProps> = ({
  onStartFree,
  onViewFeatures,
}) => {
  const { t } = useI18n();
  return (
    <section className="ez-about-cta-section" id="final-cta">
      {/* Background Architectural Wireframe from repository */}
      <img
        src="/images/about/about_wireframe_philosophy.png"
        alt={t('landing.aboutb_cta_img_alt')}
        className="ez-about-cta-wireframe-bg"
        loading="lazy"
      />

      <div className="ez-about-cta-container">
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        >
          <h2 className="ez-about-cta-headline">
            {t('landing.aboutb_cta_title_a')}<br />
            {t('landing.aboutb_cta_title_b')}
          </h2>

          <p className="ez-about-cta-subhead">
            {t('landing.aboutb_cta_sub')}
          </p>

          <div className="ez-about-cta-buttons">
            <button
              onClick={onStartFree}
              className="ez-about-btn-primary"
              aria-label={t('landing.about_cta_start')}
            >
              <span>{t('landing.about_cta_start')}</span>
              <ArrowRight size={17} />
            </button>

            <button
              onClick={onViewFeatures}
              className="ez-about-btn-secondary"
              aria-label={t('landing.aboutb_cta_features')}
            >
              <Layers size={16} />
              <span>{t('landing.aboutb_cta_features')}</span>
            </button>
          </div>

          <p className="ez-about-cta-note">
            {t('landing.aboutb_cta_note')}
          </p>
        </motion.div>
      </div>
    </section>
  );
};
