import React from 'react';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n';

export const AboutAiSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <section className="ez-about-ai-section" id="ai">
      <div className="ez-about-ai-container">
        {/* Left: Copy & 3 Professional Stages */}
        <motion.div
          initial={{ opacity: 0, x: -30 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-hero-tag">
            <Sparkles size={13} />
            <span>EZRAB MAGIC AI</span>
          </div>

          <h2 className="ez-about-ai-headline">
            {t('landing.aboutb_ai_title_a')}<br />
            {t('landing.aboutb_ai_title_b')}
          </h2>

          <p className="ez-about-ai-subhead">
            {t('landing.aboutb_ai_sub')}
          </p>

          <div className="ez-about-ai-stages-list">
            {/* Stage 01: READ */}
            <motion.div
              className="ez-about-ai-stage-card"
              initial={{ opacity: 0, y: 15 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <span className="ez-about-ai-stage-tag">{t('landing.aboutb_ai_s1_tag')}</span>
              <div>
                <h4 style={{ fontSize: '15px', fontWeight: 750, color: '#FFFFFF', marginBottom: '4px' }}>
                  {t('landing.aboutb_ai_s1_title')}
                </h4>
                <p style={{ fontSize: '13.5px', color: '#94A3B8', margin: 0, lineHeight: 1.5 }}>
                  {t('landing.aboutb_ai_s1_desc')}
                </p>
              </div>
            </motion.div>

            {/* Stage 02: ASSIST */}
            <motion.div
              className="ez-about-ai-stage-card"
              initial={{ opacity: 0, y: 15 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.2 }}
            >
              <span className="ez-about-ai-stage-tag">{t('landing.aboutb_ai_s2_tag')}</span>
              <div>
                <h4 style={{ fontSize: '15px', fontWeight: 750, color: '#FFFFFF', marginBottom: '4px' }}>
                  {t('landing.aboutb_ai_s2_title')}
                </h4>
                <p style={{ fontSize: '13.5px', color: '#94A3B8', margin: 0, lineHeight: 1.5 }}>
                  {t('landing.aboutb_ai_s2_desc')}
                </p>
              </div>
            </motion.div>

            {/* Stage 03: REVIEW */}
            <motion.div
              className="ez-about-ai-stage-card"
              initial={{ opacity: 0, y: 15 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.3 }}
            >
              <span className="ez-about-ai-stage-tag">{t('landing.aboutb_ai_s3_tag')}</span>
              <div>
                <h4 style={{ fontSize: '15px', fontWeight: 750, color: '#FFFFFF', marginBottom: '4px' }}>
                  {t('landing.aboutb_ai_s3_title')}
                </h4>
                <p style={{ fontSize: '13.5px', color: '#94A3B8', margin: 0, lineHeight: 1.5 }}>
                  {t('landing.aboutb_ai_s3_desc')}
                </p>
              </div>
            </motion.div>
          </div>
        </motion.div>

        {/* Right: Dedicated visual column showcasing the full background graphics */}
        <div className="ez-about-ai-visual-space" aria-hidden="true" />
      </div>
    </section>
  );
};
