import React, { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import './advantages-page.css';
import '../../../styles/landing-critical.css';
import { ExactFooter } from '../exact/ExactFooter';
import { ExactNavbar } from '../exact/ExactNavbar';
import { AdvantagesHero } from './AdvantagesHero';
import { useI18n } from '../../../i18n';
import {
  ProblemSection,
  WorkflowSection,
  PriceIntegritySection,
  AiOversightSection,
  EcosystemSection,
  RolesSection,
  TransparencySection,
  FinalCtaSection,
} from './AdvantageSections';

interface AdvantagesPageProps {
  onBackToLanding: () => void;
  /** AUTH-03: pintu auth yang sama seperti landing (route /masuk & /daftar). */
  onOpenAuth?: (tab: 'masuk' | 'daftar') => void;
  onOpenWorkspace: () => void;
  onOpenFeatures: () => void;
}

const Section: React.FC<{
  id: string;
  no: string;
  meta: string;
  title: React.ReactNode;
  sub?: string;
  dark?: boolean;
  children: React.ReactNode;
}> = ({ id, no, meta, title, sub, dark, children }) => (
  <section id={id} className={`adv-section ${dark ? 'adv-section-dark' : ''}`} aria-labelledby={`${id}-title`}>
    <div className="adv-container">
      <div className="adv-sec-head adv-reveal" aria-hidden="true">
        <span className="adv-sec-no">{no}</span>
        <span className="adv-sec-rule" />
        <span className="adv-sec-meta">{meta}</span>
      </div>
      <h2 id={`${id}-title`} className="adv-h2 adv-reveal">
        {title}
      </h2>
      {sub && <p className="adv-sub adv-reveal">{sub}</p>}
      <div>{children}</div>
    </div>
  </section>
);

/**
 * /keunggulan — "Keunggulan EZRAB": mengapa memilih EZRAB.
 * Editorial engineering — bukan katalog fitur kedua.
 */
export const AdvantagesPage: React.FC<AdvantagesPageProps> = ({
  onBackToLanding,
  onOpenAuth,
  onOpenWorkspace,
  onOpenFeatures,
}) => {
  const { t } = useI18n();
  // ExactNavbar/ExactFooter memakai exact-landing.css (pola sama dengan
  // PricingPage/landing): tanpa impor ini, masuk langsung ke halaman ini
  // me-render footer tanpa gaya (temuan audit Preview nightly 2026-12-02).
  useEffect(() => {
    void import('../../../styles/exact-landing.css');
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Satu momen gerak: reveal saat scroll, sekali saja per elemen.
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('.adv-page .adv-reveal'));
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((el) => el.classList.add('is-in'));
      return;
    }
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -6% 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const scrollToWorkflow = () => {
    document.getElementById('alur')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="adv-page">
      {/* Nav — sama seperti landing page */}
      <ExactNavbar
        onOpenAuth={(tab) => (onOpenAuth ? onOpenAuth(tab) : onOpenWorkspace())}
        onBackToLanding={onBackToLanding}
        onOpenAdvantages={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      />

      {/* 01 — Opening */}
      <AdvantagesHero onExploreWorkflow={scrollToWorkflow} onOpenFeatures={onOpenFeatures} />

      {/* 02 — Problem */}
      <Section
        id="masalah"
        no="02"
        meta={t('landing.unggulb_s02_meta')}
        title={t('landing.unggulb_s02_title')}
      >
        <ProblemSection />
      </Section>

      {/* 03 — Workflow */}
      <Section
        id="alur"
        no="03"
        meta={t('landing.unggulb_s03_meta')}
        title={t('landing.unggulb_s03_title')}
        sub={t('landing.unggulb_s03_sub')}
      >
        <WorkflowSection onOpenWorkspace={onOpenWorkspace} />
      </Section>

      {/* 04 — Price integrity (navy anchor) */}
      <Section
        id="integritas-harga"
        no="04"
        meta={t('landing.unggulb_s04_meta')}
        title={t('landing.unggulb_s04_title')}
        sub={t('landing.unggulb_s04_sub')}
        dark
      >
        <PriceIntegritySection />
      </Section>

      {/* 05 — AI oversight */}
      <Section
        id="ai"
        no="05"
        meta={t('landing.unggulb_s05_meta')}
        title={t('landing.unggulb_s05_title')}
      >
        <AiOversightSection />
      </Section>

      {/* 06 — Ecosystem */}
      <Section
        id="ekosistem"
        no="06"
        meta={t('landing.unggulb_s06_meta')}
        title={t('landing.unggulb_s06_title')}
        sub={t('landing.unggulb_s06_sub')}
      >
        <EcosystemSection />
      </Section>

      {/* 07 — Roles */}
      <Section
        id="peran"
        no="07"
        meta={t('landing.unggulb_s07_meta')}
        title={t('landing.unggulb_s07_title')}
        sub={t('landing.unggulb_s07_sub')}
      >
        <RolesSection />
      </Section>

      {/* 08 — Transparency */}
      <Section
        id="transparansi"
        no="08"
        meta={t('landing.unggulb_s08_meta')}
        title={t('landing.unggulb_s08_title')}
      >
        <TransparencySection />
      </Section>

      {/* 09 — Final CTA */}
      <section className="adv-section adv-final-section" aria-labelledby="final-title">
        <div className="adv-container">
          <h2 id="final-title" className="adv-sr-only">
            {t('landing.unggulb_s09_sr_title')}
          </h2>
          <FinalCtaSection onOpenFeatures={onOpenFeatures} onOpenWorkspace={onOpenWorkspace} />
        </div>
      </section>

      <ExactFooter />
    </div>
  );
};
