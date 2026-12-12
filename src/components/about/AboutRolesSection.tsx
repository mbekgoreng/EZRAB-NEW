import React from 'react';
import { motion } from 'framer-motion';
import { Ruler, Calculator, HardHat, Compass, Users2, ArrowUpRight } from 'lucide-react';
import { useI18n } from '../../i18n';

interface RoleItem {
  id: string;
  titleKey: string;
  subtitleKey: string;
  descKey: string;
  icon: React.ReactNode;
}

const ROLES: RoleItem[] = [
  {
    id: 'qs',
    titleKey: 'landing.aboutb_role_qs_title',
    subtitleKey: 'landing.aboutb_role_qs_sub',
    descKey: 'landing.aboutb_role_qs_desc',
    icon: <Ruler size={20} />,
  },
  {
    id: 'estimator',
    titleKey: 'landing.aboutb_role_estimator_title',
    subtitleKey: 'landing.aboutb_role_estimator_sub',
    descKey: 'landing.aboutb_role_estimator_desc',
    icon: <Calculator size={20} />,
  },
  {
    id: 'kontraktor',
    titleKey: 'landing.aboutb_role_kontraktor_title',
    subtitleKey: 'landing.aboutb_role_kontraktor_sub',
    descKey: 'landing.aboutb_role_kontraktor_desc',
    icon: <HardHat size={20} />,
  },
  {
    id: 'konsultan',
    titleKey: 'landing.aboutb_role_konsultan_title',
    subtitleKey: 'landing.aboutb_role_konsultan_sub',
    descKey: 'landing.aboutb_role_konsultan_desc',
    icon: <Compass size={20} />,
  },
  {
    id: 'team',
    titleKey: 'landing.aboutb_role_team_title',
    subtitleKey: 'landing.aboutb_role_team_sub',
    descKey: 'landing.aboutb_role_team_desc',
    icon: <Users2 size={20} />,
  },
];

export const AboutRolesSection: React.FC = () => {
  const { t } = useI18n();
  return (
    <section className="ez-about-roles-section" id="roles">
      <div className="ez-about-roles-container">
        {/* Section Header */}
        <motion.div
          className="ez-about-roles-header"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="ez-about-section-tag-light">
            <Compass size={13} />
            <span>{t('landing.aboutb_roles_tag')}</span>
          </div>

          <h2 className="ez-about-roles-headline">
            {t('landing.aboutb_roles_title_a')}<br />
            {t('landing.aboutb_roles_title_b')}
          </h2>
        </motion.div>

        {/* 5-Column Grid */}
        <div className="ez-about-roles-grid">
          {ROLES.map((role, idx) => (
            <motion.div
              key={role.id}
              className="ez-about-role-card"
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: idx * 0.08 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div className="ez-about-role-icon-box">
                  {role.icon}
                </div>
                <ArrowUpRight size={18} color="#94A3B8" />
              </div>

              <div>
                <div className="ez-about-role-title">{t(role.titleKey)}</div>
                <div style={{ fontSize: '11.5px', color: 'var(--ez-color-primary)', fontWeight: 650, marginTop: '2px' }}>
                  {t(role.subtitleKey)}
                </div>
              </div>

              <div className="ez-about-role-desc">
                {t(role.descKey)}
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
};
