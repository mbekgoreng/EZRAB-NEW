import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  FileText,
  Maximize2,
  Table,
  Database,
  Calculator,
  FileSpreadsheet,
  PieChart,
  TrendingUp,
  FileCheck2,
  Workflow,
  CheckCircle2,
  ArrowRight
} from 'lucide-react';
import { useI18n } from '../../i18n';

interface WorkflowStep {
  id: string;
  nameKey: string;
  icon: React.ReactNode;
  detailTitleKey: string;
  detailDescKey: string;
  telemetryKey: string;
}

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: '1',
    nameKey: 'landing.aboutb_wf_s1_name',
    icon: <FileText size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s1_title',
    detailDescKey: 'landing.aboutb_wf_s1_desc',
    telemetryKey: 'landing.aboutb_wf_s1_telemetry',
  },
  {
    id: '2',
    nameKey: 'landing.aboutb_wf_s2_name',
    icon: <Maximize2 size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s2_title',
    detailDescKey: 'landing.aboutb_wf_s2_desc',
    telemetryKey: 'landing.aboutb_wf_s2_telemetry',
  },
  {
    id: '3',
    nameKey: 'landing.aboutb_wf_s3_name',
    icon: <Table size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s3_title',
    detailDescKey: 'landing.aboutb_wf_s3_desc',
    telemetryKey: 'landing.aboutb_wf_s3_telemetry',
  },
  {
    id: '4',
    nameKey: 'landing.aboutb_wf_s4_name',
    icon: <Database size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s4_title',
    detailDescKey: 'landing.aboutb_wf_s4_desc',
    telemetryKey: 'landing.aboutb_wf_s4_telemetry',
  },
  {
    id: '5',
    nameKey: 'landing.aboutb_wf_s5_name',
    icon: <Calculator size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s5_title',
    detailDescKey: 'landing.aboutb_wf_s5_desc',
    telemetryKey: 'landing.aboutb_wf_s5_telemetry',
  },
  {
    id: '6',
    nameKey: 'landing.aboutb_wf_s6_name',
    icon: <FileSpreadsheet size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s6_title',
    detailDescKey: 'landing.aboutb_wf_s6_desc',
    telemetryKey: 'landing.aboutb_wf_s6_telemetry',
  },
  {
    id: '7',
    nameKey: 'landing.aboutb_wf_s7_name',
    icon: <PieChart size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s7_title',
    detailDescKey: 'landing.aboutb_wf_s7_desc',
    telemetryKey: 'landing.aboutb_wf_s7_telemetry',
  },
  {
    id: '8',
    nameKey: 'landing.aboutb_wf_s8_name',
    icon: <TrendingUp size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s8_title',
    detailDescKey: 'landing.aboutb_wf_s8_desc',
    telemetryKey: 'landing.aboutb_wf_s8_telemetry',
  },
  {
    id: '9',
    nameKey: 'landing.aboutb_wf_s9_name',
    icon: <FileCheck2 size={18} />,
    detailTitleKey: 'landing.aboutb_wf_s9_title',
    detailDescKey: 'landing.aboutb_wf_s9_desc',
    telemetryKey: 'landing.aboutb_wf_s9_telemetry',
  },
];

export const AboutWorkflowSection: React.FC = () => {
  const { t } = useI18n();
  const [activeStep, setActiveStep] = useState(0);

  // Auto-cycle through the 9 steps every 3.5 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setActiveStep((prev) => (prev + 1) % WORKFLOW_STEPS.length);
    }, 3500);
    return () => clearInterval(timer);
  }, []);

  const current = WORKFLOW_STEPS[activeStep];

  return (
    <section className="ez-about-workflow-section" id="workflow">
      <div className="ez-about-workflow-container">
        {/* Header */}
        <motion.div
          className="ez-about-workflow-header"
          initial={{ opacity: 0, y: 25 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-section-tag-light">
            <Workflow size={13} />
            <span>{t('landing.aboutb_wf_tag')}</span>
          </div>

          <h2 className="ez-about-workflow-headline">
            {t('landing.aboutb_wf_title_a')}<br />
            {t('landing.aboutb_wf_title_b')}
          </h2>

          <p className="ez-about-workflow-subhead">
            {t('landing.aboutb_wf_sub')}
          </p>
        </motion.div>

        {/* 9-Node Connected Flow */}
        <div className="ez-about-workflow-pipeline">
          {WORKFLOW_STEPS.map((step, idx) => {
            const isActive = activeStep === idx;
            return (
              <motion.div
                key={step.id}
                className={`ez-about-pipeline-node ${isActive ? 'active' : ''}`}
                initial={{ opacity: 0, y: 15 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: idx * 0.05 }}
                onClick={() => setActiveStep(idx)}
              >
                <span className="ez-about-pipeline-index">0{idx + 1}</span>
                <div className="ez-about-pipeline-icon">{step.icon}</div>
                <div className="ez-about-pipeline-title">{t(step.nameKey)}</div>
              </motion.div>
            );
          })}
        </div>

        {/* Contextual Inspector Box */}
        <motion.div
          className="ez-about-workflow-inspector"
          key={current.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '10px',
              background: '#EFF6FF',
              color: 'var(--ez-color-primary)',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0
            }}>
              {current.icon}
            </div>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0B1B33', marginBottom: '3px' }}>
                {t('landing.aboutb_wf_stage')} {activeStep + 1}: {t(current.detailTitleKey)}
              </div>
              <div style={{ fontSize: '13.5px', color: 'var(--ez-color-text-muted)', maxWidth: '680px' }}>
                {t(current.detailDescKey)}
              </div>
            </div>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            fontFamily: 'monospace',
            fontSize: '11.5px',
            color: 'var(--ez-color-primary)',
            background: '#EFF6FF',
            padding: '8px 16px',
            borderRadius: '8px',
            border: '1px solid #BFDBFE'
          }}>
            <CheckCircle2 size={15} color="#10B981" />
            <span>{t(current.telemetryKey)}</span>
          </div>
        </motion.div>
      </div>
    </section>
  );
};
