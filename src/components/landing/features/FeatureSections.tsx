import React from 'react';
import { Check, ShieldCheck, ArrowRight, Layers, Award, Tag } from 'lucide-react';
import {
  PROBLEMS,
  AI_ROLES,
  AUDIENCES,
  START_STEPS,
  TRANSPARENCY,
} from './featuresContent';
import { FaqAccordion } from '../../../faq/FaqAccordion';
import { getFaqsByIds, FAQ_FITUR_IDS } from '../../../faq/faqData';
import { useI18n } from '../../../i18n';
// D-02: harga paket di halaman ini WAJIB dari plans.ts (kanonis) —
// string harga hardcode pernah menampilkan Starter Rp 59.999 (salah;
// kanonis Rp54.999). D-31: jumlah AHSP dari konstanta publik yang
// dipin tes terhadap dataset kanonis.
import { getPlanDefinition } from '../../../billing/plans';
import { AHSP_ACTIVE_ITEM_COUNT, AHSP_ACTIVE_ITEM_COUNT_FORMATTED } from '../../../data/ahspPublicCounts';

// Format kanonis harga publik = 'Rp' + angka tanpa spasi, sama dengan
// PricingBlocks.formatIdr di /harga & kartu landing (audit nightly
// 2026-12-12: 'Rp ' + di sini membuat /fitur satu-satunya permukaan
// publik yang menampilkan "Rp 54.999").
const formatPlanPriceIdr = (n: number) => 'Rp' + n.toLocaleString('id-ID');

/* ---------- B — Mengapa EZRAB: pernyataan editorial ---------- */
export const WhySection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="fp-problems">
      {PROBLEMS.map((p, i) => (
        <article key={p.titleKey} className="fp-problem">
          <span className="fp-problem-no" aria-hidden="true">
            {String(i + 1).padStart(2, '0')}
          </span>
          <h3 className="fp-problem-title">{t(p.titleKey)}</h3>
          <div className="fp-problem-body">
            <p className="fp-problem-desc">{t(p.descKey)}</p>
            <p className="fp-problem-how">
              <Check size={14} aria-hidden="true" /> {t(p.howKey)}
            </p>
          </div>
        </article>
      ))}
    </div>
  );
};

/* ---------- F — AHSP 2026 & integritas harga ---------- */
export const AhspSection: React.FC = () => {
  const { t, lang } = useI18n();
  return (
    <div className="ahsp-wrap">
      <div className="ahsp-chain" aria-label={t('landing.fiturb_ahsp_chain_aria')}>
        {[
          'landing.fiturb_ahsp_node1',
          'landing.fiturb_ahsp_node2',
          'landing.fiturb_ahsp_node3',
          'landing.fiturb_ahsp_node4',
        ].map((s, i, arr) => (
          <React.Fragment key={s}>
            <div className="ahsp-node">
              <span className="ahsp-node-num">{i + 1}</span>
              <span>{t(s)}</span>
            </div>
            {i < arr.length - 1 && <span className="ahsp-link" aria-hidden="true">→</span>}
          </React.Fragment>
        ))}
      </div>
      <div className="fp-grid-3">
        <div className="fp-card">
          <h3 className="fp-card-title">{t('landing.fiturb_ahsp_card1_title')}</h3>
          <p className="fp-card-desc">
            {t('landing.fiturb_ahsp_card1_desc_a')}{lang === 'id' ? AHSP_ACTIVE_ITEM_COUNT_FORMATTED : AHSP_ACTIVE_ITEM_COUNT.toLocaleString('en-US')}{t('landing.fiturb_ahsp_card1_desc_b')}
          </p>
        </div>
        <div className="fp-card">
          <h3 className="fp-card-title">{t('landing.fiturb_ahsp_card2_title')}</h3>
          <p className="fp-card-desc">{t('landing.fiturb_ahsp_card2_desc')}</p>
        </div>
        <div className="fp-card">
          <h3 className="fp-card-title">{t('landing.fiturb_ahsp_card3_title')}</h3>
          <p className="fp-card-desc">{t('landing.fiturb_ahsp_card3_desc')}</p>
        </div>
      </div>
    </div>
  );
};

/* ---------- G — Peran AI: panel editorial ---------- */
export const AiRolesSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="fp-roles">
      {AI_ROLES.map((r, i) => (
        <article key={r.nameKey} className="fp-role">
          <span className="fp-role-ghost" aria-hidden="true">
            {['I', 'II', 'III'][i]}
          </span>
          <div>
            <span className="fp-role-when">{t(r.whenKey)}</span>
            <h3 className="fp-role-name">{t(r.nameKey)}</h3>
            <p className="fp-role-desc">{t(r.descKey)}</p>
            <p className="fp-role-cta">{t(r.ctaKey)}</p>
          </div>
        </article>
      ))}
    </div>
  );
};

/* ---------- H — Dokumen AI ---------- */
export const DocAiSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div>
      <div className="ded-chain" aria-label={t('landing.fiturb_docai_chain_aria')}>
        {[
          { label: 'landing.fiturb_docai_node1', sub: 'landing.fiturb_docai_node1_sub' },
          { label: 'landing.fiturb_docai_node2', sub: 'landing.fiturb_docai_node2_sub' },
          { label: 'landing.fiturb_docai_node3', sub: 'landing.fiturb_docai_node3_sub' },
          { label: 'landing.fiturb_docai_node4', sub: 'landing.fiturb_docai_node4_sub' },
        ].map((node, i, arr) => (
          <React.Fragment key={node.label}>
            <div className="ded-node">
              <div className="ded-node-label">{t(node.label)}</div>
              <div className="ded-node-sub">{t(node.sub)}</div>
            </div>
            {i < arr.length - 1 && <ArrowRight size={18} className="ded-arrow" aria-hidden="true" />}
          </React.Fragment>
        ))}
      </div>
      <div className="fp-grid-3" style={{ marginTop: '28px' }}>
        {[
          { title: 'landing.fiturb_docai_card1_title', desc: 'landing.fiturb_docai_card1_desc' },
          { title: 'landing.fiturb_docai_card2_title', desc: 'landing.fiturb_docai_card2_desc' },
          { title: 'landing.fiturb_docai_card3_title', desc: 'landing.fiturb_docai_card3_desc' },
        ].map((card) => (
          <div key={card.title} className="fp-card">
            <h3 className="fp-card-title">{t(card.title)}</h3>
            <p className="fp-card-desc">{t(card.desc)}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ---------- I — Manajemen proyek & laporan ---------- */
export const ProjectSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="fp-grid-3">
      {[
        { title: 'landing.fiturb_proj1_title', desc: 'landing.fiturb_proj1_desc' },
        { title: 'landing.fiturb_proj2_title', desc: 'landing.fiturb_proj2_desc' },
        { title: 'landing.fiturb_proj3_title', desc: 'landing.fiturb_proj3_desc' },
        { title: 'landing.fiturb_proj4_title', desc: 'landing.fiturb_proj4_desc' },
        { title: 'landing.fiturb_proj5_title', desc: 'landing.fiturb_proj5_desc' },
        { title: 'landing.fiturb_proj6_title', desc: 'landing.fiturb_proj6_desc' },
      ].map((card) => (
        <div key={card.title} className="fp-card">
          <h3 className="fp-card-title">{t(card.title)}</h3>
          <p className="fp-card-desc">{t(card.desc)}</p>
        </div>
      ))}
    </div>
  );
};

/* ---------- J — Audiens ---------- */
export const AudienceSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="fp-grid-3">
      {AUDIENCES.map((a) => (
        <div key={a.roleKey} className="fp-card">
          <h3 className="fp-card-title">{t(a.roleKey)}</h3>
          <p className="fp-card-desc">{t(a.needKey)}</p>
          <div className="fp-tags">
            {a.moduleKeys.map((m) => (
              <span key={m} className="fp-tag">{t(m)}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

/* ---------- K — Cara mulai ---------- */
export const StartSection: React.FC<{ onOpenWorkspace: () => void }> = ({ onOpenWorkspace }) => {
  const { t } = useI18n();
  return (
    <div>
      <ol className="start-steps">
        {START_STEPS.map((s) => (
          <li key={s.no} className="start-step">
            <span className="start-step-no">{s.no}</span>
            <div>
              <strong>{t(s.titleKey)}</strong>
              <p>{t(s.descKey)}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="fp-cta-row" style={{ marginTop: '36px', marginBottom: 0 }}>
        <button type="button" className="fp-btn-primary" onClick={onOpenWorkspace}>
          {t('landing.fiturb_cta_start')} <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
};

/* ---------- L — Transparansi ---------- */
export const TransparencySection: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="fp-grid-3">
      {TRANSPARENCY.map((item) => (
        <div key={item.titleKey} className="fp-card">
          <div className="fp-trust-icon"><ShieldCheck size={20} /></div>
          <h3 className="fp-card-title">{t(item.titleKey)}</h3>
          <p className="fp-card-desc">{t(item.descKey)}</p>
        </div>
      ))}
    </div>
  );
};

/* ---------- M — FAQ (dataset kanonis src/faq/faqData.ts) ---------- */
export const FaqSection: React.FC = () => (
  <FaqAccordion items={getFaqsByIds(FAQ_FITUR_IDS)} idPrefix="fitur-faq" />
);

/* ---------- Wayfinding: tiga jalur + CTA mulai (hub "Kenali EZRAB") ---------- */
export const WayfindingSection: React.FC<{
  onExploreFeatures: () => void;
  onOpenAdvantages: () => void;
  onOpenPricing: () => void;
  onOpenWorkspace: () => void;
}> = ({ onExploreFeatures, onOpenAdvantages, onOpenPricing, onOpenWorkspace }) => {
  const { t } = useI18n();
  const paths = [
    {
      icon: Layers,
      title: t('landing.fiturb_way1_title'),
      desc: t('landing.fiturb_way1_desc'),
      action: onExploreFeatures,
      cta: t('landing.fiturb_way1_cta'),
    },
    {
      icon: Award,
      title: t('landing.fiturb_way2_title'),
      desc: t('landing.fiturb_way2_desc'),
      action: onOpenAdvantages,
      cta: t('landing.fiturb_way2_cta'),
    },
    {
      icon: Tag,
      title: t('landing.fiturb_way3_title'),
      desc: `${t('landing.fiturb_way3_desc_a')}${formatPlanPriceIdr(getPlanDefinition('starter').monthlyPriceIdr)}${t('landing.fiturb_way3_desc_b')}${formatPlanPriceIdr(getPlanDefinition('professional').monthlyPriceIdr)}${t('landing.fiturb_way3_desc_c')}${formatPlanPriceIdr(getPlanDefinition('business').monthlyPriceIdr)}${t('landing.fiturb_way3_desc_d')}`,
      action: onOpenPricing,
      cta: t('landing.fiturb_way3_cta'),
    },
  ];
  return (
    <div>
      <div className="fp-grid-3">
        {paths.map((p) => {
          const Icon = p.icon;
          return (
            <button
              key={p.title}
              type="button"
              onClick={p.action}
              className="fp-card fp-wayfind-card"
              aria-label={`${p.title}: ${p.cta}`}
            >
              <span className="fp-wayfind-icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <h3 className="fp-card-title">{p.title}</h3>
              <p className="fp-card-desc">{p.desc}</p>
              <span className="fp-wayfind-link">
                {p.cta} <ArrowRight size={14} aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>
      <div className="fp-wayfind-cta">
        <button type="button" className="fp-btn-primary fp-btn-lg" onClick={onOpenWorkspace}>
          {t('landing.fiturb_cta_start')} <ArrowRight size={16} />
        </button>
        <p className="fp-wayfind-note">{t('landing.fiturb_way_note')}</p>
      </div>
    </div>
  );
};
