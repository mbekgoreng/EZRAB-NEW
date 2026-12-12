/**
 * /keunggulan — copy & data.
 * Semua klaim merujuk pada kemampuan aktual aplikasi. Tanpa statistik fiktif,
 * tanpa testimoni, tanpa persentase penghematan.
 *
 * i18n: field teks berisi kunci kamus `landing.unggulb_*` (copy id/en/ja/zh
 * di src/i18n/dictionaries.ts); konsumen menerjemahkannya via t(). Nilai yang
 * TIDAK berawalan `landing.` adalah nama produk/istilah yang sama di semua
 * bahasa (mis. 'RAB', 'DED Estimate AI') dan ditampilkan apa adanya.
 */
import { AHSP_ACTIVE_ITEM_COUNT_FORMATTED } from '../../../data/ahspPublicCounts';

/** Jumlah item master AHSP aktif (terformat id-ID) untuk contoh kategori harga;
 *  disisipkan konsumen menggantikan `{count}` pada kunci unggulb_price1_ex. */
export const AHSP_MASTER_COUNT_FORMATTED = AHSP_ACTIVE_ITEM_COUNT_FORMATTED;

export interface WorkflowStep {
  no: string;
  title: string;
  desc: string;
  tag: string;
}

export const WORKFLOW_STEPS: WorkflowStep[] = [
  { no: '01', title: 'landing.unggulb_wf1_title', desc: 'landing.unggulb_wf1_desc', tag: 'landing.unggulb_wf1_tag' },
  { no: '02', title: 'landing.unggulb_wf2_title', desc: 'landing.unggulb_wf2_desc', tag: 'landing.unggulb_wf2_tag' },
  { no: '03', title: 'landing.unggulb_wf3_title', desc: 'landing.unggulb_wf3_desc', tag: 'landing.unggulb_wf3_tag' },
  { no: '04', title: 'landing.unggulb_wf4_title', desc: 'landing.unggulb_wf4_desc', tag: 'landing.unggulb_wf4_tag' },
  { no: '05', title: 'RAB', desc: 'landing.unggulb_wf5_desc', tag: 'landing.unggulb_wf5_tag' },
  { no: '06', title: 'landing.unggulb_wf6_title', desc: 'landing.unggulb_wf6_desc', tag: 'landing.unggulb_wf6_tag' },
];

export interface PriceCategory {
  name: string;
  desc: string;
  color: string;
  bg: string;
  border: string;
  example: string;
}

export const PRICE_CATEGORIES: PriceCategory[] = [
  {
    name: 'landing.unggulb_price1_name',
    desc: 'landing.unggulb_price1_desc',
    color: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#BFDBFE',
    example: 'landing.unggulb_price1_ex',
  },
  {
    name: 'landing.unggulb_price2_name',
    desc: 'landing.unggulb_price2_desc',
    color: '#047857',
    bg: '#ECFDF5',
    border: '#A7F3D0',
    example: 'landing.unggulb_price2_ex',
  },
  {
    name: 'landing.unggulb_price3_name',
    desc: 'landing.unggulb_price3_desc',
    color: '#92400E',
    bg: '#FFFBEB',
    border: '#FDE68A',
    example: 'landing.unggulb_price3_ex',
  },
  {
    name: 'landing.unggulb_price4_name',
    desc: 'landing.unggulb_price4_desc',
    color: '#6D28D9',
    bg: '#F5F3FF',
    border: '#DDD6FE',
    example: 'landing.unggulb_price4_ex',
  },
  {
    name: 'landing.unggulb_price5_name',
    desc: 'landing.unggulb_price5_desc',
    color: '#92400E',
    bg: '#FEF3C7',
    border: '#FCD34A',
    example: 'landing.unggulb_price5_ex',
  },
];

export interface Ecostage {
  stage: string;
  desc: string;
  modules: string[];
}

export const ECOSYSTEM_STAGES: Ecostage[] = [
  {
    stage: 'landing.unggulb_eco1_stage',
    desc: 'landing.unggulb_eco1_desc',
    modules: ['DED Estimate AI', 'Ezrab Chat AI', 'landing.unggulb_eco1_m3'],
  },
  {
    stage: 'landing.unggulb_eco2_stage',
    desc: 'landing.unggulb_eco2_desc',
    modules: ['landing.unggulb_eco2_m1', 'landing.unggulb_eco2_m2'],
  },
  {
    stage: 'landing.unggulb_eco3_stage',
    desc: 'landing.unggulb_eco3_desc',
    modules: ['AHSP 2026', 'landing.unggulb_eco3_m2', 'landing.unggulb_eco3_m3'],
  },
  {
    stage: 'landing.unggulb_eco4_stage',
    desc: 'landing.unggulb_eco4_desc',
    modules: [
      'landing.unggulb_eco4_m1',
      'landing.unggulb_eco4_m2',
      'landing.unggulb_eco4_m3',
      'landing.unggulb_eco4_m4',
    ],
  },
];

export interface Role {
  id: string;
  label: string;
  scenario: string;
  points: string[];
}

export const ROLES: Role[] = [
  {
    id: 'estimator',
    label: 'landing.unggulb_role1_label',
    scenario: 'landing.unggulb_role1_scenario',
    points: ['landing.unggulb_role1_p1', 'landing.unggulb_role1_p2', 'landing.unggulb_role1_p3'],
  },
  {
    id: 'kontraktor',
    label: 'landing.unggulb_role2_label',
    scenario: 'landing.unggulb_role2_scenario',
    points: ['landing.unggulb_role2_p1', 'landing.unggulb_role2_p2', 'landing.unggulb_role2_p3'],
  },
  {
    id: 'konsultan',
    label: 'landing.unggulb_role3_label',
    scenario: 'landing.unggulb_role3_scenario',
    points: ['landing.unggulb_role3_p1', 'landing.unggulb_role3_p2', 'landing.unggulb_role3_p3'],
  },
  {
    id: 'arsitek',
    label: 'landing.unggulb_role4_label',
    scenario: 'landing.unggulb_role4_scenario',
    points: ['landing.unggulb_role4_p1', 'landing.unggulb_role4_p2', 'landing.unggulb_role4_p3'],
  },
  {
    id: 'mahasiswa',
    label: 'landing.unggulb_role5_label',
    scenario: 'landing.unggulb_role5_scenario',
    points: ['landing.unggulb_role5_p1', 'landing.unggulb_role5_p2', 'landing.unggulb_role5_p3'],
  },
];

export const TRANSPARENCY_PRINCIPLES = [
  { title: 'landing.unggulb_tr1_title', desc: 'landing.unggulb_tr1_desc' },
  { title: 'landing.unggulb_tr2_title', desc: 'landing.unggulb_tr2_desc' },
  { title: 'landing.unggulb_tr3_title', desc: 'landing.unggulb_tr3_desc' },
  { title: 'landing.unggulb_tr4_title', desc: 'landing.unggulb_tr4_desc' },
  { title: 'landing.unggulb_tr5_title', desc: 'landing.unggulb_tr5_desc' },
];

export const PROBLEMS = [
  { title: 'landing.unggulb_prob1_title', desc: 'landing.unggulb_prob1_desc' },
  { title: 'landing.unggulb_prob2_title', desc: 'landing.unggulb_prob2_desc' },
  { title: 'landing.unggulb_prob3_title', desc: 'landing.unggulb_prob3_desc' },
  { title: 'landing.unggulb_prob4_title', desc: 'landing.unggulb_prob4_desc' },
  { title: 'landing.unggulb_prob5_title', desc: 'landing.unggulb_prob5_desc' },
];
