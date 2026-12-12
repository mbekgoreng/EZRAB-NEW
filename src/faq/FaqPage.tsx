import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, ArrowRight } from 'lucide-react';
import { ExactNavbar } from '../components/landing/exact/ExactNavbar';
import { ExactFooter } from '../components/landing/exact/ExactFooter';
import { FaqAccordion } from './FaqAccordion';
import { enhanceLandingMotion } from '../components/landing/exact/motionEnhancer';
import { useI18n } from '../i18n';
import {
  FAQ_CATEGORIES,
  FAQ_ITEMS,
  searchLocalizedFaqs,
  localizeFaqCategoryLabel,
  buildFaqPageJsonLd,
} from './faqData';
import '../styles/faq.css';
import '../styles/landing-critical.css';

interface FaqPageProps {
  onOpenAuth: (tab: 'masuk' | 'daftar') => void;
  onBackToLanding?: () => void;
  onOpenAbout?: () => void;
  onOpenAdvantages?: () => void;
}

const FAQ_PAGE_URL = 'https://ezrab.site/faq';
const FAQ_PAGE_DESCRIPTION =
  'Jawaban resmi EZRAB tentang RAB, AHSP 2026, Magic AI, QTO, ekspor laporan, paket, dan keamanan data — ditulis sesuai kondisi produk yang sebenarnya, termasuk status ketersediaan aplikasi saat ini.';
function upsertMeta(selector: string, create: () => HTMLMetaElement, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  const prev = el.getAttribute('content');
  el.setAttribute('content', content);
  return () => {
    if (prev === null) el?.remove();
    else el?.setAttribute('content', prev);
  };
}

/**
 * Halaman FAQ lengkap (/faq): hero + pencarian real-time + filter kategori
 * + akordeon aksesibel, seluruhnya dari dataset kanonis faqData.ts.
 * SEO: meta description, canonical, OG, dan JSON-LD FAQPage dipasang saat
 * halaman aktif dan dibersihkan saat keluar (SPA tanpa SSR).
 */
export const FaqPage: React.FC<FaqPageProps> = ({
  onOpenAuth,
  onBackToLanding,
  onOpenAbout,
  onOpenAdvantages,
}) => {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('semua');
  const pageRef = useRef<HTMLDivElement>(null);

  // ExactNavbar/ExactFooter memakai exact-landing.css (pola sama dengan
  // PricingPage/landing): tanpa impor ini, masuk langsung ke halaman ini
  // me-render footer tanpa gaya (temuan audit Preview nightly 2026-12-02).
  useEffect(() => {
    void import('../styles/exact-landing.css');
  }, []);

  // Animasi masuk halaman (split-text judul + reveal blok) — sama seperti
  // beranda; grup hasil pencarian yang me-render ulang tampil normal.
  useEffect(() => {
    if (!pageRef.current) return;
    return enhanceLandingMotion(pageRef.current);
  }, [lang]);

  useEffect(() => {
    const restores: Array<() => void> = [];
    restores.push(
      upsertMeta(
        'meta[name="description"]',
        () => {
          const m = document.createElement('meta');
          m.setAttribute('name', 'description');
          return m;
        },
        FAQ_PAGE_DESCRIPTION
      )
    );
    restores.push(
      upsertMeta(
        'meta[property="og:title"]',
        () => {
          const m = document.createElement('meta');
          m.setAttribute('property', 'og:title');
          return m;
        },
        'Pertanyaan Umum (FAQ) — EZRAB'
      )
    );
    restores.push(
      upsertMeta(
        'meta[property="og:description"]',
        () => {
          const m = document.createElement('meta');
          m.setAttribute('property', 'og:description');
          return m;
        },
        FAQ_PAGE_DESCRIPTION
      )
    );
    restores.push(
      upsertMeta(
        'meta[property="og:url"]',
        () => {
          const m = document.createElement('meta');
          m.setAttribute('property', 'og:url');
          return m;
        },
        FAQ_PAGE_URL
      )
    );

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const createdCanonical = !canonical;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    const prevCanonical = canonical.getAttribute('href');
    canonical.setAttribute('href', FAQ_PAGE_URL);

    const jsonLd = document.createElement('script');
    jsonLd.setAttribute('type', 'application/ld+json');
    jsonLd.id = 'faq-jsonld';
    jsonLd.textContent = JSON.stringify(buildFaqPageJsonLd(FAQ_ITEMS));
    document.head.appendChild(jsonLd);

    return () => {
      restores.forEach((fn) => fn());
      if (createdCanonical) canonical?.remove();
      else if (prevCanonical) canonical?.setAttribute('href', prevCanonical);
      jsonLd.remove();
    };
  }, []);

  // Pencarian atas teks terjemahan bahasa aktif (resolve t() dulu, baru filter).
  const results = useMemo(
    () => searchLocalizedFaqs(query, category, t),
    [query, category, t]
  );
  const searching = query.trim().length > 0;

  const groups = useMemo(
    () =>
      FAQ_CATEGORIES.map((cat) => ({
        cat,
        items: results.filter((f) => f.category === cat.id),
      })).filter((g) => g.items.length > 0),
    [results]
  );

  const resetSearch = () => {
    setQuery('');
    setCategory('semua');
  };

  return (
    <div className="faq-page" ref={pageRef}>
      <ExactNavbar
        onOpenAuth={onOpenAuth}
        onBackToLanding={onBackToLanding}
        onOpenAbout={onOpenAbout}
        onOpenAdvantages={onOpenAdvantages}
      />
      <main className="faq-main">
        <section className="faq-hero">
          <span className="faq-eyebrow">{t('landing.faq_eyebrow')}</span>
          <h1 key={lang} data-split>{t('landing.faq_h1')}</h1>
          <p className="faq-sub" data-reveal>
            {t('landing.faq_sub')}
          </p>
          <form
            className="faq-search"
            role="search"
            data-reveal
            onSubmit={(e) => e.preventDefault()}
          >
            <Search size={20} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('landing.faq_search_ph')}
              aria-label={t('landing.faq_search_aria')}
            />
            {searching && (
              <button type="button" className="faq-clear" onClick={() => setQuery('')}>
                <X size={14} aria-hidden="true" /> {t('landing.faq_clear')}
              </button>
            )}
          </form>
          <p className="faq-count" role="status">
            {searching || category !== 'semua'
              ? t('landing.faq_count_some')
                  .replace('{shown}', String(results.length))
                  .replace('{total}', String(FAQ_ITEMS.length))
              : t('landing.faq_count_all')
                  .replace('{total}', String(FAQ_ITEMS.length))
                  .replace('{cats}', String(FAQ_CATEGORIES.length))}
          </p>
        </section>

        <nav className="faq-cats" aria-label={t('landing.faqb_cats_aria')} data-reveal>
          <button
            type="button"
            className={`faq-chip${category === 'semua' ? ' on' : ''}`}
            aria-pressed={category === 'semua'}
            onClick={() => setCategory('semua')}
          >
            {t('landing.faqb_all')}
          </button>
          {FAQ_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`faq-chip${category === cat.id ? ' on' : ''}`}
              aria-pressed={category === cat.id}
              onClick={() => setCategory(cat.id)}
            >
              {localizeFaqCategoryLabel(cat.id, t)}
            </button>
          ))}
        </nav>

        {groups.map(({ cat, items }) => (
          <section className="faq-group" key={cat.id} data-reveal aria-labelledby={`faq-cat-${cat.id}`}>
            <h2 id={`faq-cat-${cat.id}`}>{localizeFaqCategoryLabel(cat.id, t)}</h2>
            <p className="faq-group-count">
              {t('landing.faqb_group_count').replace('{count}', String(items.length))}
            </p>
            <FaqAccordion items={items} idPrefix={`faq-${cat.id}`} />
          </section>
        ))}

        {results.length === 0 && (
          <div className="faq-empty">
            <h2>{t('landing.faqb_empty_h')}</h2>
            <p>{t('landing.faqb_empty_p')}</p>
            <button type="button" className="faq-clear" onClick={resetSearch}>
              <X size={14} aria-hidden="true" /> {t('landing.faqb_empty_clear')}
            </button>
          </div>
        )}

        <section className="faq-cta" data-reveal>
          <h2>{t('landing.faqb_cta_h')}</h2>
          <p>{t('landing.faqb_cta_p')}</p>
          <div className="faq-cta-row">
            <a
              className="primary"
              href="https://blog.ezrab.site"
              target="_blank"
              rel="noreferrer"
            >
              {t('landing.faqb_cta_blog')} <ArrowRight size={16} aria-hidden="true" />
            </a>
            <a className="ghost" href="/fitur">
              {t('landing.faqb_cta_features')}
            </a>
          </div>
        </section>
      </main>
      <ExactFooter />
    </div>
  );
};
