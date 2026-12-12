import React from 'react';
import { motion } from 'framer-motion';
import { Layers, Sparkles, CheckCircle2 } from 'lucide-react';
import { useI18n } from '../../i18n';

const CONVERGING_ITEM_KEYS = [
  'landing.aboutb_why_pill_1',
  'landing.aboutb_why_pill_2',
  'landing.aboutb_why_pill_3',
  'landing.aboutb_why_pill_4',
  'landing.aboutb_why_pill_5',
  'landing.aboutb_why_pill_6',
  'landing.aboutb_why_pill_7',
  'landing.aboutb_why_pill_8',
];

export const AboutWhySection: React.FC = () => {
  const { t } = useI18n();
  return (
    <section className="ez-about-why-section" id="why">
      {/* 1. Full-Bleed Minimalist UI Scene Background from repository */}
      <div className="ez-about-why-bg-layer">
        <img
          src="/images/about/about_workspace_converge.jpg"
          alt={t('landing.aboutb_why_img_alt')}
          className="ez-about-why-bg-img"
          loading="lazy"
        />
        {/* Soft Scrim Gradient: Clean white on left for text readability, open on right for the 3D monitor */}
        <div className="ez-about-why-bg-scrim" />
        <div className="ez-about-why-bg-top-fade" />
        <div className="ez-about-why-bg-bottom-fade" />
      </div>

      <div className="ez-about-why-container">
        {/* Left: Editorial Copy */}
        <motion.div
          className="ez-about-why-copy"
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-section-tag-light">
            <Layers size={13} />
            <span>{t('landing.aboutb_why_tag')}</span>
          </div>

          <h2 className="ez-about-why-headline">
            {t('landing.aboutb_why_title')}
          </h2>

          <div className="ez-about-why-list">
            {CONVERGING_ITEM_KEYS.map((itemKey, idx) => (
              <motion.span
                key={itemKey}
                className="ez-about-why-pill"
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: idx * 0.05 }}
              >
                {t(itemKey)}
              </motion.span>
            ))}
          </div>

          <div className="ez-about-why-punchline">
            {t('landing.aboutb_why_punchline')}
          </div>
        </motion.div>

        {/* Right: Floating Glass Convergence HUD that complements the background 3D workstation */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.9, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-why-hud-box">
            <div className="ez-about-why-hud-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={16} color="#2563EB" />
                <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#0B1B33' }}>
                  {t('landing.aboutb_why_hud_title')}
                </span>
              </div>
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#10B981', fontFamily: 'monospace' }}>
                {t('landing.aboutb_why_hud_badge')}
              </span>
            </div>

            <div className="ez-about-why-converge-list">
              <div className="ez-about-why-converge-row">
                <span>{t('landing.aboutb_why_row1_label')}</span>
                <b>{t('landing.aboutb_why_row1_status')}</b>
              </div>
              <div className="ez-about-why-converge-row">
                <span>{t('landing.aboutb_why_row2_label')}</span>
                <b>{t('landing.aboutb_why_row2_status')}</b>
              </div>
              <div className="ez-about-why-converge-row">
                <span>{t('landing.aboutb_why_row3_label')}</span>
                <b>{t('landing.aboutb_why_row3_status')}</b>
              </div>
              <div className="ez-about-why-converge-row">
                <span>{t('landing.aboutb_why_row4_label')}</span>
                <b>{t('landing.aboutb_why_row4_status')}</b>
              </div>
            </div>

            <div className="ez-about-why-hud-footer">
              <CheckCircle2 size={14} color="#10B981" />
              <span>{t('landing.aboutb_why_hud_footer')}</span>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
};
