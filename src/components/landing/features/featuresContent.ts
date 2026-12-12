/**
 * Konten halaman /fitur — "Kenali EZRAB".
 * Semua klaim angka merujuk pada implementasi yang terverifikasi.
 * Jangan menambah angka/klaim baru tanpa verifikasi di codebase.
 *
 * i18n badan halaman (2026-12-12): field teks = kunci kamus
 * `landing.fiturb_*` yang di-t() saat render; nilai `id` di kamus =
 * copy Indonesia sebelumnya persis.
 */
import { AHSP_ACTIVE_ITEM_COUNT, AHSP_ACTIVE_ITEM_COUNT_FORMATTED } from '../../../data/ahspPublicCounts';

export interface EcosystemModule {
  id: string;
  nameKey: string;
  descKey: string;
  /** posisi di diagram: pusat rantai atau satelit */
  tier: 'core' | 'ai' | 'data' | 'output';
  status: 'live' | 'beta';
}

export const ECOSYSTEM_MODULES: EcosystemModule[] = [
  { id: 'proyek', nameKey: 'landing.fiturb_eco_proyek_name', descKey: 'landing.fiturb_eco_proyek_desc', tier: 'core', status: 'live' },
  { id: 'qto', nameKey: 'landing.fiturb_eco_qto_name', descKey: 'landing.fiturb_eco_qto_desc', tier: 'core', status: 'live' },
  { id: 'kalkulator', nameKey: 'landing.fiturb_eco_kalkulator_name', descKey: 'landing.fiturb_eco_kalkulator_desc', tier: 'core', status: 'live' },
  { id: 'rab', nameKey: 'landing.fiturb_eco_rab_name', descKey: 'landing.fiturb_eco_rab_desc', tier: 'core', status: 'live' },
  { id: 'ded-ai', nameKey: 'landing.fiturb_eco_ded_ai_name', descKey: 'landing.fiturb_eco_ded_ai_desc', tier: 'ai', status: 'live' },
  { id: 'chat-ai', nameKey: 'landing.fiturb_eco_chat_ai_name', descKey: 'landing.fiturb_eco_chat_ai_desc', tier: 'ai', status: 'live' },
  { id: 'dokumen-ai', nameKey: 'landing.fiturb_eco_dokumen_ai_name', descKey: 'landing.fiturb_eco_dokumen_ai_desc', tier: 'ai', status: 'live' },
  { id: 'ahsp', nameKey: 'landing.fiturb_eco_ahsp_name', descKey: 'landing.fiturb_eco_ahsp_desc', tier: 'data', status: 'live' },
  { id: 'harga', nameKey: 'landing.fiturb_eco_harga_name', descKey: 'landing.fiturb_eco_harga_desc', tier: 'data', status: 'live' },
  { id: 'template', nameKey: 'landing.fiturb_eco_template_name', descKey: 'landing.fiturb_eco_template_desc', tier: 'data', status: 'live' },
  { id: 'kurva-s', nameKey: 'landing.fiturb_eco_kurva_s_name', descKey: 'landing.fiturb_eco_kurva_s_desc', tier: 'output', status: 'live' },
  { id: 'laporan', nameKey: 'landing.fiturb_eco_laporan_name', descKey: 'landing.fiturb_eco_laporan_desc', tier: 'output', status: 'live' },
  { id: 'keuangan', nameKey: 'landing.fiturb_eco_keuangan_name', descKey: 'landing.fiturb_eco_keuangan_desc', tier: 'output', status: 'live' },
];

/** Deskripsi modul ekosistem; placeholder {count} = jumlah item AHSP aktif kanonis. */
export const ecosystemModuleDesc = (
  t: (key: string) => string,
  m: EcosystemModule,
  lang: string = 'id',
): string => t(m.descKey).replace(
  '{count}',
  lang === 'id' ? AHSP_ACTIVE_ITEM_COUNT_FORMATTED : AHSP_ACTIVE_ITEM_COUNT.toLocaleString('en-US'),
);


export interface ProblemItem {
  titleKey: string;
  descKey: string;
  howKey: string;
}

export const PROBLEMS: ProblemItem[] = [
  { titleKey: 'landing.fiturb_prob1_title', descKey: 'landing.fiturb_prob1_desc', howKey: 'landing.fiturb_prob1_how' },
  { titleKey: 'landing.fiturb_prob2_title', descKey: 'landing.fiturb_prob2_desc', howKey: 'landing.fiturb_prob2_how' },
  { titleKey: 'landing.fiturb_prob3_title', descKey: 'landing.fiturb_prob3_desc', howKey: 'landing.fiturb_prob3_how' },
  { titleKey: 'landing.fiturb_prob4_title', descKey: 'landing.fiturb_prob4_desc', howKey: 'landing.fiturb_prob4_how' },
  { titleKey: 'landing.fiturb_prob5_title', descKey: 'landing.fiturb_prob5_desc', howKey: 'landing.fiturb_prob5_how' },
];

export interface DedStep {
  no: string;
  titleKey: string;
  descKey: string;
}

export const DED_STEPS: DedStep[] = [
  { no: '01', titleKey: 'landing.fiturb_dedstep1_title', descKey: 'landing.fiturb_dedstep1_desc' },
  { no: '02', titleKey: 'landing.fiturb_dedstep2_title', descKey: 'landing.fiturb_dedstep2_desc' },
  { no: '03', titleKey: 'landing.fiturb_dedstep3_title', descKey: 'landing.fiturb_dedstep3_desc' },
  { no: '04', titleKey: 'landing.fiturb_dedstep4_title', descKey: 'landing.fiturb_dedstep4_desc' },
  { no: '05', titleKey: 'landing.fiturb_dedstep5_title', descKey: 'landing.fiturb_dedstep5_desc' },
  { no: '06', titleKey: 'landing.fiturb_dedstep6_title', descKey: 'landing.fiturb_dedstep6_desc' },
];

export interface AiRole {
  nameKey: string;
  whenKey: string;
  descKey: string;
  ctaKey: string;
}

export const AI_ROLES: AiRole[] = [
  { nameKey: 'landing.fiturb_airole1_name', whenKey: 'landing.fiturb_airole1_when', descKey: 'landing.fiturb_airole1_desc', ctaKey: 'landing.fiturb_airole1_cta' },
  { nameKey: 'landing.fiturb_airole2_name', whenKey: 'landing.fiturb_airole2_when', descKey: 'landing.fiturb_airole2_desc', ctaKey: 'landing.fiturb_airole2_cta' },
  { nameKey: 'landing.fiturb_airole3_name', whenKey: 'landing.fiturb_airole3_when', descKey: 'landing.fiturb_airole3_desc', ctaKey: 'landing.fiturb_airole3_cta' },
];

export interface Audience {
  roleKey: string;
  needKey: string;
  moduleKeys: string[];
}

export const AUDIENCES: Audience[] = [
  { roleKey: 'landing.fiturb_aud1_role', needKey: 'landing.fiturb_aud1_need', moduleKeys: ['landing.fiturb_eco_kalkulator_name', 'landing.fiturb_tag_qto', 'landing.fiturb_eco_ahsp_name', 'landing.fiturb_eco_rab_name'] },
  { roleKey: 'landing.fiturb_aud2_role', needKey: 'landing.fiturb_aud2_need', moduleKeys: ['landing.fiturb_tag_mgmt', 'landing.fiturb_eco_keuangan_name', 'landing.fiturb_eco_kurva_s_name', 'landing.fiturb_eco_laporan_name'] },
  { roleKey: 'landing.fiturb_aud3_role', needKey: 'landing.fiturb_aud3_need', moduleKeys: ['landing.fiturb_eco_ded_ai_name', 'landing.fiturb_eco_template_name', 'landing.fiturb_eco_dokumen_ai_name'] },
  { roleKey: 'landing.fiturb_aud4_role', needKey: 'landing.fiturb_aud4_need', moduleKeys: ['landing.fiturb_eco_ded_ai_name', 'landing.fiturb_eco_kalkulator_name', 'landing.fiturb_eco_chat_ai_name'] },
  { roleKey: 'landing.fiturb_aud5_role', needKey: 'landing.fiturb_aud5_need', moduleKeys: ['landing.fiturb_eco_kurva_s_name', 'landing.fiturb_eco_keuangan_name', 'landing.fiturb_tag_mgmt'] },
  { roleKey: 'landing.fiturb_aud6_role', needKey: 'landing.fiturb_aud6_need', moduleKeys: ['landing.fiturb_tag_tutorials', 'landing.fiturb_eco_ahsp_name', 'landing.fiturb_eco_template_name'] },
];

export const START_STEPS = [
  { no: '1', titleKey: 'landing.fiturb_start1_title', descKey: 'landing.fiturb_start1_desc' },
  { no: '2', titleKey: 'landing.fiturb_start2_title', descKey: 'landing.fiturb_start2_desc' },
  { no: '3', titleKey: 'landing.fiturb_start3_title', descKey: 'landing.fiturb_start3_desc' },
  { no: '4', titleKey: 'landing.fiturb_start4_title', descKey: 'landing.fiturb_start4_desc' },
  { no: '5', titleKey: 'landing.fiturb_start5_title', descKey: 'landing.fiturb_start5_desc' },
  { no: '6', titleKey: 'landing.fiturb_start6_title', descKey: 'landing.fiturb_start6_desc' },
];

export const TRANSPARENCY = [
  { titleKey: 'landing.fiturb_trans1_title', descKey: 'landing.fiturb_trans1_desc' },
  { titleKey: 'landing.fiturb_trans2_title', descKey: 'landing.fiturb_trans2_desc' },
  { titleKey: 'landing.fiturb_trans3_title', descKey: 'landing.fiturb_trans3_desc' },
  { titleKey: 'landing.fiturb_trans4_title', descKey: 'landing.fiturb_trans4_desc' },
];

// Label anchor hero: FeaturesHero memetakan sebagian id ke kunci
// landing.fitur_anchor_* dan memakai `label` ini sebagai fallback
// (ded-ai/qto/ahsp/faq = istilah produk; mulai-dari-sini belum terpetakan).
export const ANCHORS = [
  { id: 'mengapa', label: 'Mengapa EZRAB' },
  { id: 'ekosistem', label: 'Ekosistem' },
  { id: 'ded-ai', label: 'DED → RAB AI' },
  { id: 'qto', label: 'QTO' },
  { id: 'ahsp', label: 'AHSP 2026' },
  { id: 'untuk-siapa', label: 'Untuk Siapa' },
  { id: 'mulai', label: 'Cara Mulai' },
  { id: 'faq', label: 'FAQ' },
  { id: 'mulai-dari-sini', label: 'Mulai' },
];
