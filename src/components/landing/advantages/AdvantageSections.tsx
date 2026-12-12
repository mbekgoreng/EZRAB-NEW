import React, { useState } from 'react';
import { ArrowRight, Check, ShieldAlert } from 'lucide-react';
import { useI18n } from '../../../i18n';
import {
  WORKFLOW_STEPS,
  PRICE_CATEGORIES,
  ECOSYSTEM_STAGES,
  ROLES,
  TRANSPARENCY_PRINCIPLES,
  PROBLEMS,
  AHSP_MASTER_COUNT_FORMATTED,
} from './advantagesContent';

/**
 * i18n badan /keunggulan: field teks di advantagesContent.ts berisi kunci
 * `landing.unggulb_*`; nilai non-kunci adalah nama produk/istilah yang sama
 * di semua bahasa dan ditampilkan apa adanya.
 */
const useTx = () => {
  const { t, lang } = useI18n();
  const tx = (value: string): string => (value.startsWith('landing.') ? t(value) : value);
  return { t, tx, lang };
};

/* ------------------------------------------------------------------ S02 */
export const ProblemSection: React.FC = () => {
  const { t, tx } = useTx();
  return (
    <div className="adv-problem-grid">
      <div className="adv-problem-narrative">
        <p className="adv-body adv-reveal">
          {t('landing.unggulb_prob_p1_a')}
          <strong>{t('landing.unggulb_prob_p1_strong')}</strong>
          {t('landing.unggulb_prob_p1_b')}
        </p>
        <p className="adv-body adv-muted adv-reveal" style={{ ['--adv-d' as any]: '0.08s' }}>
          {t('landing.unggulb_prob_p2')}
        </p>
      </div>
      <ol className="adv-problem-list">
        {PROBLEMS.map((p, i) => (
          <li key={p.title} className="adv-problem-item adv-reveal" style={{ ['--adv-d' as any]: `${i * 0.06}s` }}>
            <span className="adv-problem-no">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <h3 className="adv-h3">{tx(p.title)}</h3>
              <p className="adv-body-sm adv-muted">{tx(p.desc)}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
};

/* ------------------------------------------------------------------ S03 */
export const WorkflowSection: React.FC<{ onOpenWorkspace: () => void }> = ({ onOpenWorkspace }) => {
  const { t, tx } = useTx();
  return (
    <div>
      <div className="adv-flow">
        {WORKFLOW_STEPS.map((s, i) => (
          <React.Fragment key={s.no}>
            <div className="adv-flow-step adv-reveal" style={{ ['--adv-d' as any]: `${i * 0.07}s` }}>
              <span className="adv-flow-no">{s.no}</span>
              <span className="adv-flow-tag">{tx(s.tag)}</span>
              <h3 className="adv-h3">{tx(s.title)}</h3>
              <p className="adv-body-sm adv-muted">{tx(s.desc)}</p>
            </div>
            {i < WORKFLOW_STEPS.length - 1 && (
              <span
                className="adv-flow-arrow adv-reveal"
                style={{ ['--adv-d' as any]: `${i * 0.07 + 0.05}s` }}
                aria-hidden="true"
              />
            )}
          </React.Fragment>
        ))}
      </div>
      <div className="adv-callout adv-reveal">
        <p className="adv-body-sm">
          <strong>{t('landing.unggulb_wf_note_strong')}</strong>
          {t('landing.unggulb_wf_note')}
        </p>
        <button type="button" className="adv-btn-primary adv-btn-sm" onClick={onOpenWorkspace}>
          {t('landing.unggulb_wf_cta')} <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ S04 */
export const PriceIntegritySection: React.FC = () => {
  const { t, tx, lang } = useTx();
  return (
    <div>
      <div className="adv-price-table" role="table" aria-label={t('landing.unggulb_price_aria')}>
        {PRICE_CATEGORIES.map((c, i) => (
          <div key={c.name} className="adv-price-row adv-reveal" style={{ ['--adv-d' as any]: `${i * 0.06}s` }} role="row">
            <span className="adv-price-chip" style={{ color: c.color, background: c.bg, borderColor: c.border }}>
              {tx(c.name)}
            </span>
            <p className="adv-body-sm adv-price-desc">{tx(c.desc)}</p>
            <code className="adv-price-ex">{tx(c.example).replace('{count}', lang === 'id' ? AHSP_MASTER_COUNT_FORMATTED : AHSP_MASTER_COUNT_FORMATTED.replace('.', ','))}</code>
          </div>
        ))}
      </div>
      <div className="adv-rules">
        <div className="adv-rule adv-reveal">
          <ShieldAlert size={18} />
          <p className="adv-body-sm">
            <strong>{t('landing.unggulb_rule1_strong')}</strong>
            {t('landing.unggulb_rule1')}
          </p>
        </div>
        <div className="adv-rule adv-reveal" style={{ ['--adv-d' as any]: '0.08s' }}>
          <ShieldAlert size={18} />
          <p className="adv-body-sm">
            <strong>{t('landing.unggulb_rule2_strong')}</strong>
            {t('landing.unggulb_rule2')}
          </p>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ S05 */
const AI_LANES = [
  {
    title: 'landing.unggulb_lane1_title',
    desc: 'landing.unggulb_lane1_desc',
    items: ['landing.unggulb_lane1_i1', 'landing.unggulb_lane1_i2', 'landing.unggulb_lane1_i3'],
    tone: 'blue' as const,
  },
  {
    title: 'landing.unggulb_lane2_title',
    desc: 'landing.unggulb_lane2_desc',
    items: ['landing.unggulb_lane2_i1', 'landing.unggulb_lane2_i2', 'landing.unggulb_lane2_i3'],
    tone: 'navy' as const,
  },
  {
    title: 'landing.unggulb_lane3_title',
    desc: 'landing.unggulb_lane3_desc',
    items: ['landing.unggulb_lane3_i1', 'landing.unggulb_lane3_i2', 'landing.unggulb_lane3_i3'],
    tone: 'sky' as const,
  },
];

export const AiOversightSection: React.FC = () => {
  const { tx } = useTx();
  return (
    <div className="adv-lanes">
      {AI_LANES.map((lane, i) => (
        <div key={lane.title} className={`adv-lane adv-lane-${lane.tone} adv-reveal`} style={{ ['--adv-d' as any]: `${i * 0.09}s` }}>
          <h3 className="adv-h3">{tx(lane.title)}</h3>
          <p className="adv-body-sm adv-muted">{tx(lane.desc)}</p>
          <ul className="adv-check-list">
            {lane.items.map((it) => (
              <li key={it}>
                <Check size={13} /> {tx(it)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

/* ------------------------------------------------------------------ S06 */
export const EcosystemSection: React.FC = () => {
  const { tx } = useTx();
  return (
    <div className="adv-stages">
      {ECOSYSTEM_STAGES.map((st, i) => (
        <div key={st.stage} className="adv-stage adv-reveal" style={{ ['--adv-d' as any]: `${i * 0.07}s` }}>
          <div className="adv-stage-head">
            <span className="adv-stage-no">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <h3 className="adv-h3">{tx(st.stage)}</h3>
              <p className="adv-body-sm adv-muted">{tx(st.desc)}</p>
            </div>
          </div>
          <div className="adv-module-chips">
            {st.modules.map((m) => (
              <span key={m} className="adv-module-chip">
                {tx(m)}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

/* ------------------------------------------------------------------ S07 */
export const RolesSection: React.FC = () => {
  const { t, tx } = useTx();
  const [active, setActive] = useState(ROLES[0].id);
  const role = ROLES.find((r) => r.id === active) ?? ROLES[0];
  return (
    <div className="adv-reveal">
      <div className="adv-tabs" role="tablist" aria-label={t('landing.unggulb_roles_aria')}>
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            role="tab"
            aria-selected={active === r.id}
            className={`adv-tab ${active === r.id ? 'is-active' : ''}`}
            onClick={() => setActive(r.id)}
          >
            {tx(r.label)}
          </button>
        ))}
      </div>
      <div key={role.id} className="adv-role-panel adv-role-panel-anim" role="tabpanel">
        <p className="adv-body adv-role-scenario">{tx(role.scenario)}</p>
        <ul className="adv-check-list adv-role-points">
          {role.points.map((pt) => (
            <li key={pt}>
              <Check size={14} /> {tx(pt)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ S08 */
export const TransparencySection: React.FC = () => {
  const { t, tx } = useTx();
  return (
    <div>
      <ul className="adv-principles">
        {TRANSPARENCY_PRINCIPLES.map((p, i) => (
          <li key={p.title} className="adv-principle adv-reveal" style={{ ['--adv-d' as any]: `${i * 0.05}s` }}>
            <span className="adv-principle-no">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <h3 className="adv-h3">{tx(p.title)}</h3>
              <p className="adv-body-sm adv-muted">{tx(p.desc)}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="adv-fineprint adv-reveal">{t('landing.unggulb_tr_fineprint')}</p>
    </div>
  );
};

/* ------------------------------------------------------------------ S09 */
export const FinalCtaSection: React.FC<{
  onOpenFeatures: () => void;
  onOpenWorkspace: () => void;
}> = ({ onOpenFeatures, onOpenWorkspace }) => {
  const { t } = useTx();
  return (
    <div className="adv-final">
      <p className="adv-eyebrow adv-eyebrow-center adv-reveal">{t('landing.unggulb_final_eyebrow')}</p>
      <h2 className="adv-h2 adv-h2-center adv-reveal" style={{ ['--adv-d' as any]: '0.06s' }}>{t('landing.unggulb_final_title')}</h2>
      <p className="adv-lead adv-lead-center adv-reveal" style={{ ['--adv-d' as any]: '0.12s' }}>
        {t('landing.unggulb_final_lead')}
      </p>
      <div className="adv-hero-ctas adv-ctas-center adv-reveal" style={{ ['--adv-d' as any]: '0.18s' }}>
        <button type="button" className="adv-btn-primary" onClick={onOpenFeatures}>
          {t('landing.unggulb_final_cta_features')} <ArrowRight size={15} />
        </button>
        <button type="button" className="adv-btn-ghost" onClick={onOpenWorkspace}>
          {t('landing.unggulb_final_cta_start')} <ArrowRight size={15} />
        </button>
      </div>
      <p className="adv-lead adv-lead-center adv-reveal" style={{ ['--adv-d' as any]: '0.24s' }}>
        {t('landing.unggulb_final_note')}
      </p>
    </div>
  );
};
