/**
 * I18N DICTIONARY PARITY + KEY-EXISTENCE GUARD — program i18n 2026-11-27.
 *
 * Mengunci temuan audit & perbaikan program ganti bahasa:
 *  1. Paritas kunci: ke-4 locale punya set kunci yang IDENTIK (tipe
 *     `Dictionary = typeof id` hanya menjamin bentuk, bukan isi).
 *  2. Tidak ada nilai kosong tak disengaja (pengecualian: 2 suffix halaman
 *     yang memang "" di id/en/ja dan " 页"/"页" di zh).
 *  3. Kamus Jepang (owner 2026-12-12, menggantikan Melayu): locale set
 *     tanpa ms + ada ja, pemilih menampilkan 日本語, nilai tersimpan
 *     lama 'ms' jatuh aman ke id, dan nilai ja kunci dipin eksplisit.
 *  4. Kunci-kunci yang pernah hilang saat merge (banner_ez_a, instr_hint,
 *     ahsp_match, confirm_too, lib.title_view) ada + tidak kosong di
 *     ke-4 locale — fallback fail-open akan menampilkan raw key bila hilang.
 *  5. Setiap t('literal') di src (di luar src/test) ada di kamus id —
 *     pemanggilan kunci yang tak ada adalah bug senyap (raw key tampil).
 *
 * Plain-tsx (pola docStudioUi.test.ts, check()) — BUKAN vitest.
 * Jalankan: npx --yes tsx src/test/i18nDictionaryParity.test.ts
 */

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { dictionaries } from '../i18n/dictionaries';
import { LANG_OPTIONS } from '../i18n/I18nContext';
import {
  PRICING_CATEGORIES,
  BILLING_TRANSPARENCY_POINTS,
} from '../components/landing/exact/pricingMatrix';

type Flat = Record<string, string>;
function flatten(o: unknown, prefix: string, out: Flat): void {
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, p, out);
    else out[p] = v as string;
  }
}

async function main(): Promise<void> {
  const langs = ['id', 'en', 'zh', 'ja'] as const;
  const flat: Record<string, Flat> = {};
  for (const lang of langs) { flat[lang] = {}; flatten((dictionaries as any)[lang], '', flat[lang]); }

  console.log('\n[1] Paritas kunci per locale:');
  const counts = langs.map((l) => Object.keys(flat[l]).length);
  check('jumlah kunci sama di 4 locale', counts.every((c) => c === counts[0]), counts.join('/'));
  const idKeys = new Set(Object.keys(flat.id));
  for (const lang of ['en', 'zh', 'ja'] as const) {
    const missing = [...idKeys].filter((k) => !(k in flat[lang]));
    const extra = Object.keys(flat[lang]).filter((k) => !idKeys.has(k));
    check(`set kunci ${lang} identik dengan id`, missing.length === 0 && extra.length === 0,
      `hilang: ${missing.slice(0, 3).join(', ')} | lebih: ${extra.slice(0, 3).join(', ')}`);
  }

  console.log('\n[2] Nilai kosong:');
  const allowedEmpty = new Set(['ai.ded.result.page_abbr_suffix', 'ai.doc.ana.page_abbr_suffix']);
  for (const lang of langs) {
    const empty = Object.entries(flat[lang]).filter(([k, v]) => v.trim() === '' && !allowedEmpty.has(k));
    check(`tidak ada nilai kosong tak disengaja (${lang})`, empty.length === 0, empty.slice(0, 3).map(([k]) => k).join(', '));
  }

  console.log('\n[3] Kamus Jepang menggantikan Melayu (owner 2026-12-12):');
  check('locale set tanpa ms, ada ja', !('ms' in dictionaries) && 'ja' in dictionaries);
  check('pemilih bahasa: Indonesia, English, 日本語, 简体中文',
    LANG_OPTIONS.map((o) => o.nativeName).join('|') === 'Indonesia|English|日本語|简体中文',
    LANG_OPTIONS.map((o) => o.nativeName).join('|'));
  // Nilai tersimpan lama 'ms' tidak lagi valid → readStoredLang jatuh ke
  // 'id' (whitelist VALID_LANGS tanpa ms). Dipin lewat sumber konteks.
  const ctxSrc = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'i18n', 'I18nContext.tsx'), 'utf8');
  check("whitelist bahasa tanpa 'ms' (tersimpan 'ms' → fallback id)",
    ctxSrc.includes("const VALID_LANGS: Lang[] = ['id', 'en', 'zh', 'ja'];") && !ctxSrc.includes("'ms'"));
  const jaPins: Array<[string, string]> = [
    ['nav.home', 'ホーム'],
    ['ai.doc.create.tb_left', '左揃え'],
    ['ai.doc.create.tb_right', '右揃え'],
    ['ai.doc.create.tb_justify', '両端揃え'],
    ['proj.all.sort_due', '期限が近い順'],
    ['proj.all.th_due', '期限'],
    ['proj.all.progress_behind_a', '差異'],
    ['ai.ded.input.type_bendungan', 'ダム / 堰'],
    ['ai.ded.input.type_irigasi', '灌漑'],
  ];
  for (const [key, want] of jaPins) {
    check(`ja ${key} = "${want}"`, flat.ja[key] === want, `dapat: ${JSON.stringify(flat.ja[key])}`);
  }
  // Sisa Melayu: nilai ja tidak boleh memuat penanda Melayu khas.
  const melayuHits = Object.entries(flat.ja).filter(([, v]) => /Tarikh akhir|Laman Utama|Hantar cadangan/.test(v)).map(([k]) => k);
  check('nilai ja bebas sisa string Melayu', melayuHits.length === 0, melayuHits.slice(0, 3).join(', '));

  console.log('\n[4] Kunci yang pernah hilang (fail-open = raw key tampil):');
  const mustExist = [
    'ai.ded.result.banner_ez_a',
    'ai.doc.create.instr_hint',
    'ai.ded.result.ahsp_match',
    'ai.ded.result.confirm_too',
    'ai.doc.lib.title_view',
  ];
  for (const key of mustExist) {
    const ok = langs.every((l) => typeof flat[l][key] === 'string' && flat[l][key].trim() !== '');
    check(`kunci ada + tidak kosong di 4 locale: ${key}`, ok);
  }
  check('id instr_hint memuat 5 frasa kunci placeholder',
    ['AI hanya memakai instruksi ini', 'data pada ringkasan konteks', 'ditandai [ISI: ...]', 'tidak dikarang', 'dalam Bahasa Indonesia']
      .every((f) => flat.id['ai.doc.create.instr_hint'].includes(f)));

  console.log('\n[5] Semua t(\'literal\') di src ada di kamus id:');
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const used = new Set<string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      const st = statSync(p);
      if (st.isDirectory()) { if (e !== 'test') walk(p); continue; }
      if (!/\.(tsx?|mts|cts)$/.test(e)) continue;
      if (p.endsWith('src/i18n/dictionaries.ts')) continue;
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/\bt\(['"]([A-Za-z0-9_.]+)['"]\)/g)) used.add(m[1]);
    }
  };
  walk(join(repoRoot, 'src'));
  const missing = [...used].filter((k) => !(k in flat.id));
  check(`t('literal') terpakai: ${used.size} kunci, 0 hilang`, missing.length === 0, missing.slice(0, 5).join(', '));

  console.log('\n[6] Frame demo hero + alt/meta landing (audit 2026-12-12):');
  const frameKeys = Object.keys(flat.id).filter((k) => k.startsWith('landing.frame_'));
  check(`kunci landing.frame_* >= 70 di id (aktual ${frameKeys.length})`, frameKeys.length >= 70);
  check('frame_demo_badge terjemah 4 locale',
    flat.id['landing.frame_demo_badge'] === 'Data demonstrasi' &&
    flat.en['landing.frame_demo_badge'] === 'Demo data' &&
    flat.ja['landing.frame_demo_badge'] === 'デモデータ' &&
    flat.zh['landing.frame_demo_badge'] === '演示数据');
  check('label kejujuran dalam frame terjemah (bukan Indonesia di en/ja/zh)',
    ['en', 'ja', 'zh'].every((l) =>
      flat[l]['landing.frame_caption_example_price'] !== flat.id['landing.frame_caption_example_price'] &&
      flat[l]['landing.frame_caption_ai_sim'] !== flat.id['landing.frame_caption_ai_sim'] &&
      flat[l]['landing.frame_caption_doc_example'] !== flat.id['landing.frame_caption_doc_example']));
  check('bento_calc_t/bento_sheet_t en+zh tidak lagi Indonesia',
    flat.en['landing.bento_calc_t'] === 'Volume Calculator' &&
    flat.en['landing.bento_sheet_t'] === 'RAB Spreadsheet' &&
    flat.zh['landing.bento_calc_t'] === '工程量计算器' &&
    flat.zh['landing.bento_sheet_t'] === 'RAB 电子表格');
  check('alt/meta landing ada + terjemah 4 locale',
    ['landing.alt_denah', 'landing.alt_maskot', 'landing.alt_logo', 'landing.alt_logo_nav',
     'landing.alt_kurva_s_demo', 'landing.meta_title', 'landing.meta_description']
      .every((k) => ['id', 'en', 'ja', 'zh'].every((l) => typeof flat[l][k] === 'string' && flat[l][k].length > 0)));

  console.log('\n[7] Tabel perbandingan /harga (PricingComparison, 2026-12-12):');
  const cmpKeys = Object.keys(flat.id).filter((k) => k.startsWith('landing.cmp_'));
  check(`kunci landing.cmp_* >= 59 di id (aktual ${cmpKeys.length})`, cmpKeys.length >= 59);
  check('cmp_unlimited/cmp_per_month terjemah 4 locale',
    flat.id['landing.cmp_unlimited'] === 'Tanpa batas' &&
    flat.en['landing.cmp_unlimited'] === 'Unlimited' &&
    flat.ja['landing.cmp_unlimited'] === '無制限' &&
    flat.zh['landing.cmp_unlimited'] === '无限制' &&
    flat.id['landing.cmp_per_month'] === '/bulan' &&
    flat.en['landing.cmp_per_month'] === '/month');
  // Kunci dinamis dari matriks (kategori/baris/catatan/billing) wajib ada
  // di 4 locale, dan nilai id wajib sama persis dengan teks sumber matriks.
  const dyn: Array<[string, string]> = [];
  for (const cat of PRICING_CATEGORIES) {
    dyn.push([`landing.cmp_cat_${cat.id}_title`, cat.title]);
    if (cat.note) dyn.push([`landing.cmp_cat_${cat.id}_note`, cat.note]);
    for (const row of cat.rows) dyn.push([`landing.cmp_row_${row.id}`, row.label]);
  }
  BILLING_TRANSPARENCY_POINTS.forEach((point, i) => dyn.push([`landing.cmp_bill_${i + 1}`, point]));
  const dynMissing = dyn.filter(([k]) => !langs.every((l) => typeof flat[l][k] === 'string' && flat[l][k].length > 0));
  check(`kunci dinamis matriks harga ada di 4 locale (${dyn.length} kunci)`, dynMissing.length === 0,
    dynMissing.slice(0, 3).map(([k]) => k).join(', '));
  const dynDrift = dyn.filter(([k, idText]) => flat.id[k] !== idText);
  check('nilai id kunci matriks = teks sumber pricingMatrix (tanpa drift)', dynDrift.length === 0,
    dynDrift.slice(0, 3).map(([k]) => k).join(', '));
  // Regresi hardcoded: teks Indonesia tabel tidak boleh kembali ke komponen.
  const blocksSrc = readFileSync(
    join(repoRoot, 'src', 'components', 'landing', 'exact', 'PricingBlocks.tsx'), 'utf8');
  const hardcoded = ['Tanpa batas', '/bulan', '(sekali)', 'Terbatas', 'Tidak tersedia',
    'Perbandingan fitur lengkap', 'Ketentuan billing yang transparan', "'/bln'"]
    .filter((s) => blocksSrc.includes(s));
  check('PricingBlocks tanpa teks tabel hardcoded Indonesia', hardcoded.length === 0, hardcoded.join(', '));
  check('PricingBlocks format angka sel mengikuti lang (formatNum(..., lang))',
    (blocksSrc.match(/formatNum\([^)]*, lang\)/g) ?? []).length >= 5);

  // §8 Judul/header publik (2026-12-12): kunci header /harga, /fitur,
  // /keunggulan, /faq, /about ada di 4 locale; nilai id = copy lama persis;
  // judul split-text di-remount per bahasa agar tidak beku di bahasa awal.
  const headerKeys = ['harga_eyebrow','harga_title_a','harga_title_accent','harga_sub','harga_demo_note',
    'fitur_h1_a','fitur_h1_b','fitur_h1_c','fitur_h1_accent','fitur_lead','fitur_cta_explore','fitur_cta_try',
    'unggul_eyebrow','unggul_h1_a','unggul_h1_accent','unggul_h1_b','unggul_lead',
    'faq_eyebrow','faq_h1','faq_sub','about_badge','about_hero_h1_a','about_hero_h1_accent','about_hero_h1_b','about_hero_sub']
    .map((k) => `landing.${k}`);
  const headerMissing = headerKeys.filter((k) => !langs.every((l) => typeof flat[l][k] === 'string' && flat[l][k].length > 0));
  check(`kunci judul/header publik ada di 4 locale (${headerKeys.length} kunci)`, headerMissing.length === 0,
    headerMissing.join(', '));
  check('nilai id judul = copy Indonesia lama persis',
    flat.id['landing.harga_title_a'] + flat.id['landing.harga_title_accent'] === 'Paket mengikuti kebutuhan AI Anda.' &&
    flat.id['landing.fitur_h1_a'] === 'Dari Gambar Kerja' &&
    flat.id['landing.faq_h1'] === 'Ada yang ingin kamu ketahui tentang EZRAB?' &&
    flat.ja['landing.harga_title_accent'] === 'プラン。');
  const splitSrc = ['src/components/landing/cinematic/CinematicHero.tsx',
    'src/components/landing/exact/ExactWorkflow.tsx', 'src/faq/FaqPage.tsx']
    .map((f) => readFileSync(join(repoRoot, f), 'utf8'));
  check('judul split-text key={lang} (tidak beku bahasa awal)',
    splitSrc.every((src) => src.includes('key={lang}')));
  const enhancerHosts = ['src/components/landing/ExactLandingPage.tsx',
    'src/components/landing/pricing/PricingPage.tsx', 'src/faq/FaqPage.tsx']
    .map((f) => readFileSync(join(repoRoot, f), 'utf8'));
  check('enhanceLandingMotion jalan ulang saat lang berubah',
    enhancerHosts.every((src) => src.includes('}, [lang]);')));

  console.log(`\nHasil: ${passed} lolos, ${failed} gagal`);
  if (failed > 0) { console.log('GAGAL:', failures.join(' | ')); process.exitCode = 1; }
  else console.log('SEMUA TEST I18N DICTIONARY PARITY LOLOS');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
