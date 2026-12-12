import React, { useEffect, useRef, useState } from 'react';
import { navigateTo, paths } from '../../../routing/routes';
import { getBlogBaseUrl } from '../../../blog/site';
import { useI18n } from '../../../i18n';

interface ExactFooterProps {
  // Footer mandiri: link "Tentang EZRAB" selalu ke landing page.
}

export const ExactFooter: React.FC<ExactFooterProps> = () => {
  const { t } = useI18n();
  const [lineDrawn, setLineDrawn] = useState(false);
  const footerRef = useRef<HTMLElement>(null);

  /** Ke section landing (#fitur/#harga) — pola yang sama dengan handler FAQ
   *  di footer ini: pindah ke beranda dulu, lalu scroll ke section.
   *  Href relatif '#fitur' polos mati dari halaman selain beranda karena
   *  section targetnya tidak ada di sana (audit F3). */
  const goHomeSection =
    (sectionId: string) =>
    (e: React.MouseEvent): void => {
      e.preventDefault();
      navigateTo('/');
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 250);
    };

  useEffect(() => {
    const el = footerRef.current;
    if (!el) return;

    // Respect prefers-reduced-motion
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLineDrawn(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setLineDrawn(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <footer ref={footerRef} className="ez-minimal-footer">
      <div className="ez-minimal-footer-container">
        {/* Main Columns Row */}
        <div className="ez-minimal-footer-main">
          {/* Left Brand Column */}
          <div className="ez-minimal-footer-brand-col">
            <div className="ez-minimal-footer-brand-title">EZRAB</div>
            <div className="ez-minimal-footer-subhead">
              {t('landing.footer_tagline')}
            </div>
            <p className="ez-minimal-footer-quote">
              &ldquo;{t('landing.footer_quote')}&rdquo;
            </p>
            {/* Ikon sosial DIHAPUS (F6): tidak ada akun resmi EZRAB yang
                terkonfirmasi — tautan generik x.com/instagram/linkedin
                hanya menyesatkan. */}
          </div>

          {/* Navigation Links Columns */}
          <div className="ez-minimal-footer-nav-groups">
            {/* Product — hanya tautan bertarget nyata (section #fitur &
                #harga ada di landing; tautan mati #integrasi dihapus — F6).
                Dari halaman lain, handler menavigasi ke beranda dulu (F3). */}
            <div className="ez-minimal-footer-col">
              <h4 className="ez-minimal-footer-col-title">{t('landing.footer_product')}</h4>
              <ul className="ez-minimal-footer-links">
                <li><a href="/#fitur" onClick={goHomeSection('fitur')}>{t('landing.nav_fitur')}</a></li>
                <li><a href="/#harga" onClick={goHomeSection('harga')}>{t('landing.nav_harga')}</a></li>
              </ul>
            </div>

            {/* Perusahaan — tautan mati #karier & #kontak dihapus (F6) */}
            <div className="ez-minimal-footer-col">
              <h4 className="ez-minimal-footer-col-title">{t('landing.footer_perusahaan')}</h4>
              <ul className="ez-minimal-footer-links">
                <li>
                  <a
                    href="/about"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(paths.about());
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    {t('landing.footer_tentang')}
                  </a>
                </li>
              </ul>
            </div>

            {/* Sumber Daya — FAQ menuju bagian FAQ di halaman /fitur;
                tautan mati #panduan & #dukungan dihapus (F6) */}
            <div className="ez-minimal-footer-col">
              <h4 className="ez-minimal-footer-col-title">{t('landing.footer_sumber_daya')}</h4>
              <ul className="ez-minimal-footer-links">
                <li>
                  {/* Blog tinggal di subdomain — tautan absolut, tanpa SPA navigate */}
                  <a href={getBlogBaseUrl()}>{t('landing.foot_blog')}</a>
                </li>
                <li>
                  <a
                    href="/fitur#faq"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo('/fitur');
                      window.setTimeout(() => {
                        document.getElementById('faq')?.scrollIntoView({ behavior: 'smooth' });
                      }, 250);
                    }}
                  >
                    {t('landing.foot_faq_label')}
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom divider: Very thin #E2E8F0 line */}
        <div className="ez-minimal-footer-divider" />

        {/* Bottom Bar */}
        <div className="ez-minimal-footer-bottom">
          <div className="ez-minimal-footer-copyright-group">
            <span className="ez-copy-brand">© 2026 EZRAB</span>
            <span className="ez-copy-tagline">{t('landing.footer_built')}</span>
          </div>

          <div className="ez-minimal-footer-legal-group">
            <a
              href="/privacy"
              className="ez-legal-link"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/privacy');
                window.scrollTo({ top: 0 });
              }}
            >
              {t('landing.footer_privacy')}
            </a>
            <a
              href="/terms"
              className="ez-legal-link"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/terms');
                window.scrollTo({ top: 0 });
              }}
            >
              {t('landing.footer_terms')}
            </a>
          </div>
        </div>

        {/* Very subtle architectural blueprint line near bottom edge (draws itself once) */}
        <div className="ez-minimal-footer-blueprint-track">
          <svg
            className={`ez-blueprint-drawing-svg ${lineDrawn ? 'is-drawn' : ''}`}
            viewBox="0 0 1200 12"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {/* Main continuous dimension baseline */}
            <line
              x1="0"
              y1="6"
              x2="1200"
              y2="6"
              className="ez-blueprint-path-main"
            />
            {/* Architectural dimension ticks */}
            <line x1="2" y1="1" x2="2" y2="11" className="ez-blueprint-tick" />
            <line x1="300" y1="3" x2="300" y2="9" className="ez-blueprint-tick" />
            <line x1="600" y1="1" x2="600" y2="11" className="ez-blueprint-tick" />
            <line x1="900" y1="3" x2="900" y2="9" className="ez-blueprint-tick" />
            <line x1="1198" y1="1" x2="1198" y2="11" className="ez-blueprint-tick" />
          </svg>
        </div>
      </div>
    </footer>
  );
};
