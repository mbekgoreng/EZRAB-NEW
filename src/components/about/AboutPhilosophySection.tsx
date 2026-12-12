import React from 'react';
import { motion } from 'framer-motion';
import { useI18n } from '../../i18n';

export const AboutPhilosophySection: React.FC = () => {
  const { t } = useI18n();
  return (
    <section className="ez-about-philosophy-section" id="philosophy">
      {/* Background Architectural Wireframe Image from Asset Repository */}
      <img
        src="/images/about/about_wireframe_philosophy.png"
        alt={t('landing.aboutb_phil_img_alt')}
        className="ez-about-philosophy-wireframe-bg"
        loading="lazy"
      />

      <div className="ez-about-philosophy-container">
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-philosophy-tag">
            {t('landing.aboutb_phil_tag')}
          </div>

          <h2 className="ez-about-philosophy-headline">
            {t('landing.aboutb_phil_title_a')}<br />
            {t('landing.aboutb_phil_title_b')}<br />
            {t('landing.aboutb_phil_title_c')}<br />
            {t('landing.aboutb_phil_title_d')}
          </h2>

          <p className="ez-about-philosophy-subhead">
            {t('landing.aboutb_phil_sub')}
          </p>
        </motion.div>
      </div>
    </section>
  );
};
