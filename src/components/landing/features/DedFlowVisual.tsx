import React from 'react';
import { FileImage, Boxes, ClipboardList, Table2, ArrowRight } from 'lucide-react';
import { DED_STEPS } from './featuresContent';
import { useI18n } from '../../../i18n';

/**
 * Visualisasi alur DED → RAB: dokumen → komponen → item → tabel RAB.
 * Murni ilustratif (CSS/SVG) — tidak terhubung ke engine produksi.
 */
export const DedFlowVisual: React.FC = () => {
  const { t } = useI18n();
  const nodes = [
    { icon: <FileImage size={26} />, label: 'landing.fiturb_dedflow_node1_label', sub: 'landing.fiturb_dedflow_node1_sub', final: false },
    { icon: <Boxes size={26} />, label: 'landing.fiturb_dedflow_node2_label', sub: 'landing.fiturb_dedflow_node2_sub', final: false },
    { icon: <ClipboardList size={26} />, label: 'landing.fiturb_dedflow_node3_label', sub: 'landing.fiturb_dedflow_node3_sub', final: false },
    { icon: <Table2 size={26} />, label: 'landing.fiturb_dedflow_node4_label', sub: 'landing.fiturb_dedflow_node4_sub', final: true },
  ];
  return (
    <div className="ded-visual" aria-label={t('landing.fiturb_dedflow_aria')}>
      <div className="ded-chain">
        {nodes.map((node, i, arr) => (
          <React.Fragment key={node.label}>
            <div className={`ded-node${node.final ? ' ded-node-final' : ''}`}>
              <div className="ded-node-icon">{node.icon}</div>
              <div className="ded-node-label">{t(node.label)}</div>
              <div className="ded-node-sub">{t(node.sub)}</div>
            </div>
            {i < arr.length - 1 && <ArrowRight size={18} className="ded-arrow" aria-hidden="true" />}
          </React.Fragment>
        ))}
      </div>

      <ol className="ded-steps">
        {DED_STEPS.map((s) => (
          <li key={s.no} className="ded-step">
            <span className="ded-step-no">{s.no}</span>
            <div>
              <strong>{t(s.titleKey)}</strong>
              <p>{t(s.descKey)}</p>
            </div>
          </li>
        ))}
      </ol>

      <p className="ded-note">
        <strong>{t('landing.fiturb_dedflow_note_a')}</strong> {t('landing.fiturb_dedflow_note_b')}
      </p>
    </div>
  );
};
