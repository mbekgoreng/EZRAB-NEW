/**
 * Tests: FIX38 — total klaster hilang pada jalur direct/template
 * (kegagalan verifikasi live Push #38 skenario 3, Preview
 * ezrab-site-g63rhzgfj, commit 4fd40af; 2026-12-06).
 *
 * Frasa persis "RAB perumahan 10 unit rumah 1 lantai identik, lahan
 * 120 m2, bangunan 89 m2" menghasilkan RAB satu unit (35 item,
 * Rp234.827.658) tanpa total klaster Rp2.348.276.580 dan tanpa
 * menyebut "10 unit". Akar: RabNeeds tidak membawa jumlah unit →
 * buildSpecRabFromNeeds/buildDirectRab buta klaster →
 * DirectRabResult tanpa field cluster → formatter hanya merender
 * total per unit. Jalur universal/custom-composition (Aselole)
 * sudah benar dan TIDAK boleh dobel-kali.
 *
 * Perbaikan umum: parseExplicitUnitCount (rabNeeds) → RabNeeds.
 * unitCount + FreeSpec.unitCount → DirectRabResult.cluster →
 * formatDirectRabMessage (ID+EN) menampilkan "Total N unit" =
 * total per unit engine × N, verdict budget berbasis klaster,
 * prompt komposisi membawa angka klaster sebagai grounding.
 *
 * Run: npx --yes tsx src/test/fix38ClusterTotal.test.ts
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, tryContinueUniversalContext, tryContinueProjectContext,
  continueRabFinalize, continueRabNeeds, hasActiveRabNeeds,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import {
  formatDirectRabMessage, getLastDirectRab, setLastDirectRab,
} from '../ai-tools/ezrab-ai/directRab';
import { buildSpecRabFromNeeds } from '../ai-tools/ezrab-ai/specRab';
import { emptyRabNeeds, parseExplicitUnitCount } from '../ai-tools/ezrab-ai/rabNeeds';
import { clearBudgetAdvisoryContext } from '../ai-tools/ezrab-ai/budgetAdvisory';
import { getLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';
import { formatRupiah } from '../engine/formulaEngine';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const mockCtx = { navigate: () => {}, currentMenu: 'ezrab-ai', activeProject: null, projects: [], projectTotal: null };
let CONV = 'fix38-suite';
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText, conversationId: CONV }) as never;

type Res = { message: string } | null;
function turn(text: string): string {
  const proj = tryContinueProjectContext(text) as Res;
  if (proj) return proj.message;
  const cont = tryContinueUniversalContext(text, undefined, CONV) as Res;
  if (cont) return cont.message;
  if (hasActiveRabNeeds(null, CONV)) {
    const fin = continueRabFinalize(text, null, CONV) as Res;
    if (fin) return fin.message;
    const needs = continueRabNeeds(text, null, CONV) as Res;
    if (needs) return needs.message;
  }
  const routed = routeIntent(text);
  if (routed.intent === 'RAB_BUDGET_ADVISORY') {
    return (executeIntent('RAB_BUDGET_ADVISORY', routed.param, ctxFor(text)) as Res)?.message ?? '';
  }
  return (executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor(text)) as Res)?.message ?? '';
}

function reset(conv: string): void {
  CONV = conv;
  clearUniversalContext();
  clearProjectContext();
  clearBudgetAdvisoryContext();
  setLastDirectRab(null);
}

function main(): void {
  /* ============ detektor jumlah unit (mekanisme umum) ============ */
  check('detektor: frasa live persis → 10',
    parseExplicitUnitCount('RAB perumahan 10 unit rumah 1 lantai identik, lahan 120 m2, bangunan 89 m2') === 10);
  check('detektor: rumah type 36 2 lantai → null',
    parseExplicitUnitCount('buatkan rab rumah type 36 2 lantai') === null);
  check('detektor: 20 unit lampu (bukan hunian) → null',
    parseExplicitUnitCount('pasang 20 unit lampu sorot') === null);
  check('detektor: perumahan 12 kavling → 12',
    parseExplicitUnitCount('RAB perumahan 12 kavling rumah 1 lantai') === 12);
  check('detektor: 10 bangunan berbeda ukuran → null (bukan identik)',
    parseExplicitUnitCount('RAB 10 bangunan berbeda ukuran') === null);
  check('detektor: bangunan 1-10 sama ukurannya → 10',
    parseExplicitUnitCount('bangunan 1-10 sama ukurannya desain sama') === 10);
  check('detektor: rumah 1 lantai lahan 120 → null',
    parseExplicitUnitCount('RAB rumah 1 lantai, lahan 120 m2, bangunan 89 m2') === null);
  check('detektor: revisi "unitnya jadi 8" dengan konteks klaster → 8',
    parseExplicitUnitCount('unitnya jadi 8', { hasClusterContext: true }) === 8);
  check('detektor: sebanyak 10 bangunan (konteks perumahan) → 10',
    parseExplicitUnitCount('buatkan rab untuk rumah perumahan sebanyak 10 bangunan') === 10);

  /* ============ frasa live persis (jalur spec/finalisasi) ============ */
  reset('fix38-live');
  const t1 = turn('RAB perumahan 10 unit rumah 1 lantai identik, lahan 120 m2, bangunan 89 m2');
  check('live: ringkasan kebutuhan menyebut 10 unit', t1.includes('10 unit identik'), t1.split('\n').find((l) => /unit/i.test(l)) ?? 'tanpa baris unit');
  const t2 = turn('oke');
  const builtLive = getLastDirectRab();
  check('live: hasil membawa cluster 10', builtLive?.cluster?.unitCount === 10, JSON.stringify(builtLive?.cluster ?? null));
  check('live: total per unit tetap Rp234.827.658', t2.includes('**Total RAB: Rp 234.827.658**'));
  check('live: total klaster tampil persis Rp2.348.276.580',
    t2.includes('**Total 10 unit: Rp 2.348.276.580** (per unit Rp 234.827.658 × 10 unit identik)'),
    t2.match(/\*\*Total 10 unit[^\n]*/)?.[0] ?? 'tanpa baris klaster');
  check('live: aritmetika engine per unit × 10 = klaster',
    builtLive != null && builtLive.generation.totalRabCost === 234827658 && builtLive.generation.totalRabCost * 10 === 2348276580);
  check('live: jumlah unit disebut di asal nilai', /Jumlah unit: 10 unit identik/.test(t2));
  check('live: 35 item + eksklusi lantai-2 utuh (Fix37 tidak regresi)',
    t2.includes('35 item pekerjaan') && t2.includes('3 item tidak berlaku untuk spesifikasi ini'));
  check('live: tidak ada baris Rp 0 senyap', !/\|\s*Rp 0\s*\|/.test(t2));
  check('live: catatan push per-unit dinyatakan', t2.includes('estimasi awal parametrik per unit tipikal (10 unit identik)'));
  if (builtLive) {
    const en = formatDirectRabMessage(builtLive, 'en');
    check('live EN: total klaster tampil', en.includes('**Total for 10 units: Rp 2.348.276.580** (per unit Rp 234.827.658 × 10 identical units)'));
  }

  /* ============ varian jumlah unit lain ============ */
  for (const n of [5, 20]) {
    reset(`fix38-var-${n}`);
    turn(`RAB perumahan ${n} unit rumah 1 lantai identik, lahan 120 m2, bangunan 89 m2`);
    const out = turn('oke');
    const b = getLastDirectRab();
    const perUnit = b?.generation.totalRabCost ?? 0;
    check(`varian ${n} unit: cluster terbaca`, b?.cluster?.unitCount === n, JSON.stringify(b?.cluster ?? null));
    check(`varian ${n} unit: total klaster = per unit × ${n}`,
      perUnit === 234827658 && out.includes(`**Total ${n} unit: ${formatRupiah(perUnit * n)}**`),
      out.match(new RegExp(`\\*\\*Total ${n} unit[^\\n]*`))?.[0] ?? 'tanpa baris klaster');
  }

  /* ============ brief tanpa jumlah unit tidak berubah ============ */
  reset('fix38-single');
  turn('RAB rumah 1 lantai, lahan 120 m2, bangunan 89 m2');
  const single = turn('oke');
  const builtSingle = getLastDirectRab();
  check('satu unit: cluster null', builtSingle != null && (builtSingle.cluster ?? null) === null);
  check('satu unit: total per unit tampil', single.includes('**Total RAB: Rp 234.827.658**'));
  check('satu unit: TIDAK ada baris total klaster', !/\*\*Total \d+ unit/.test(single));
  check('satu unit: penutup lama utuh', single.includes('Ini estimasi awal parametrik — bukan pengganti DED.'));

  /* ============ jalur template (buildDirectRab) ============ */
  reset('fix38-template');
  const tplText = 'buatkan RAB perumahan 8 unit rumah type 36 1 lantai';
  const routedTpl = routeIntent(tplText);
  const tplOut = executeIntent(routedTpl.intent === 'CREATE_RAB_DIRECT' ? 'CREATE_RAB_DIRECT' : 'CREATE_RAB_SUMMARY', routedTpl.param, ctxFor(tplText)).message;
  const builtTpl = getLastDirectRab();
  check('template: cluster 8 terbaca', builtTpl?.cluster?.unitCount === 8, JSON.stringify(builtTpl?.cluster ?? null));
  check('template: per unit = golden T36 Rp126.271.601',
    builtTpl?.generation.totalRabCost === 126271601, String(builtTpl?.generation.totalRabCost));
  check('template: total klaster = 126.271.601 × 8 = Rp1.010.172.808',
    tplOut.includes('**Total 8 unit: Rp 1.010.172.808**'),
    tplOut.match(/\*\*Total 8 unit[^\n]*/)?.[0] ?? 'tanpa baris klaster');

  /* ============ verdict budget berbasis klaster ============ */
  const needsCluster = { ...emptyRabNeeds(), kind: 'rumah' as const, floors: 1, floorsMentioned: true, buildingArea: 89, landAreaM2: 120, unitCount: 10 };
  const builtBudget = buildSpecRabFromNeeds(needsCluster, 2_000_000_000);
  check('budget: build klaster dari needs berhasil', builtBudget != null && builtBudget.cluster?.unitCount === 10);
  if (builtBudget) {
    const msg = formatDirectRabMessage(builtBudget);
    check('budget: verdict memakai total klaster (MELEBIHI anggaran)',
      msg.includes('MELEBIHI anggaran') && msg.includes('2.348.276.580'),
      msg.match(/Penilaian kelayakan budget[^\n]*/)?.[0] ?? 'tanpa verdict');
  }

  /* ============ klaster PARSIAL dinyatakan PARSIAL ============ */
  if (builtLive) {
    const partialClone = {
      ...builtLive,
      generation: { ...builtLive.generation, totalStatus: 'INCOMPLETE' as const },
    };
    const partialMsg = formatDirectRabMessage(partialClone);
    check('parsial: total klaster berlabel PARSIAL — BELUM FINAL',
      partialMsg.includes('**Total 10 unit PARSIAL — BELUM FINAL: Rp 2.348.276.580**'),
      partialMsg.match(/\*\*Total 10 unit[^\n]*/)?.[0] ?? 'tanpa baris klaster');
  }

  /* ============ Aselole: jalur universal tidak dobel-kali ============ */
  reset('fix38-aselole');
  turn('buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
  turn('bangunan 1-10 sama ukurannya desain sama');
  turn('1 lantai aja');
  turn('semua bangunan 1 lantai');
  turn('tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident');
  turn('ini bukan pekerjaan gedung');
  turn('susun ulang');
  turn('iya benar luas per unit');
  turn('jika tanpa memakai template');
  turn('oke');
  turn('no 1 aja');
  turn('6 x 13,5');
  turn('tinggi 3,5');
  turn('tinggi ke plafon');
  turn('no 2 lainnya teras');
  turn('atap spanek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga');
  turn('4,5m2 langsung kerjakan aja');
  const aseloleOut = turn('langsung susun');
  check('aselole: total klaster golden tampil sekali (Rp2.592.066.595)', aseloleOut.includes('2.592.066.595'));
  check('aselole: TIDAK dobel-kali (tanpa Rp25.920.665.950)', !aseloleOut.includes('25.920.665.950'));
  check('aselole: baris klaster jalur direct tidak ikut campur', !/\*\*Total 10 unit:/.test(aseloleOut));
  const draft = getLastUniversalDraft();
  check('aselole: draft komposisi kustom unit_count 10 utuh',
    draft?.parts[0]?.template.id === 'CUSTOM-HOUSE-COMPOSITION' && draft?.parts[0]?.evaluatedParams.unit_count === 10,
    `${draft?.parts[0]?.template.id} / ${draft?.parts[0]?.evaluatedParams.unit_count}`);
  check('aselole: per unit Rp259.206.659 disebut (×10 = golden)',
    aseloleOut.includes('259.206.659')); 

  console.log(`\nfix38ClusterTotal: ${passed} lulus, ${failed} gagal`);
  if (failed > 0) process.exit(1);
}

main();
