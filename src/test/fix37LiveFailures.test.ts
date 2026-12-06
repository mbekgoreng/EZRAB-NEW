/**
 * Tests: FIX37 — perbaikan 3 kegagalan verifikasi live Push #37
 * (Preview ezrab-site-ji6n9q66q, commit 61f6018; 2026-12-06).
 *
 * 5a. Titik indikator background tidak bisa diklik mouse (tertutup
 *     SVG maskot) → kontainer rotator tidak lagi membuat konteks
 *     stacking (z-index auto); titik z-index 3 + pointer-events auto
 *     kini efektif di konteks panel. Bukti DOM nyata: probe CDP
 *     headless (klik titik 3 melompat, hit-test mengenai tombol)
 *     di ~/workspace/your_files/EZRAB-FIX37-2026-12-06/harness/probe.mjs.
 * 5b. Hover panel tidak menghentikan rotasi → jeda didengarkan di
 *     level .stage-panel (pointerenter/leave + fokus), bukan di
 *     kontainer rotator yang tertutup SVG saudara.
 * 7.  "i want to make house type 36, make the estimate" dijawab
 *     sebagai revisi tanpa draft → permintaan membuat estimasi
 *     (Inggris/Indonesia) dikenali sebagai pembuatan baru; gerbang
 *     revisi-tanpa-draft di view kini menuntut penanda revisi
 *     eksplisit.
 * 8.  Cluster 1 lantai memuat Balok Lantai / Pelat Lantai 2 /
 *     Tangga sebagai baris Rp0 → engine parametrik kini mendukung
 *     eksklusi kondisional ('not_applicable'): item lantai-2
 *     dikeluarkan + dinyatakan, bukan baris volume 0 / Rp0; sisa
 *     volume 0 dinyatakan "Volume belum dapat dihitung" (PARSIAL).
 *
 * Run: npx tsx src/test/fix37LiveFailures.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  looksLikeDraftRevisionRequest,
  looksLikeNewEstimateRequest,
  hasExplicitRevisionMarker,
} from '../ai-tools/ezrab-ai/chatDraftRevision';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, tryContinueUniversalContext, tryContinueProjectContext,
  continueRabFinalize, continueRabNeeds, hasActiveRabNeeds,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { setLastDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { clearBudgetAdvisoryContext } from '../ai-tools/ezrab-ai/budgetAdvisory';
import { parametricVolumeEngine } from '../engine/parametricVolumeEngine/parametricVolumeEngine';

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

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const mockCtx = { navigate: () => {}, currentMenu: 'ezrab-ai', activeProject: null, projects: [], projectTotal: null };
let CONV = 'fix37-suite';
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText, conversationId: CONV }) as never;

function block(css: string, selector: string): string {
  const i = css.indexOf(selector);
  if (i < 0) return '';
  const open = css.indexOf('{', i);
  const close = css.indexOf('}', open);
  return open >= 0 && close > open ? css.slice(open, close) : '';
}

/* Alur percakapan setia view (pola crossSectorAudit). */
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

function main(): void {
  /* ================= 5a — titik bisa diklik mouse ================= */
  const css = read('src/components/auth/sliding-auth.css');
  const rotatorBlock = block(css, '.sac2-card .stage-bg-rotator');
  check('5a rotator tanpa z-index 0 (tidak memerangkap titik)', rotatorBlock.includes('z-index: auto') && !/z-index:\s*0\s*;/.test(rotatorBlock));
  const layerBlock = block(css, '.sac2-card .stage-bg-layer');
  check('5a layer background z-index 0 (di bawah vignette/maskot)', /z-index:\s*0\s*;/.test(layerBlock));
  const dotsBlock = block(css, '.sac2-card .stage-bg-dots');
  check('5a titik z-index 3 + pointer-events auto', /z-index:\s*3\s*;/.test(dotsBlock) && dotsBlock.includes('pointer-events: auto'));
  const huddleBlock = block(css, '.sac2-card .huddle-svg');
  check('5a SVG maskot tidak di-pointer-events:none (klik bounce utuh)', !huddleBlock.includes('pointer-events: none'));
  check('5a maskot tetap mepet dasar (bottom: 0)', huddleBlock.includes('bottom: 0'));
  const scene = read('src/components/auth/LoginMatesScene.tsx');
  check('5a pivot maskot terkunci utuh translate(122, 510)', scene.includes('translate(122, 510)'));

  /* ================= 5b — hover panel menghentikan rotasi ================= */
  const rotator = read('src/components/auth/StageBackgroundRotator.tsx');
  check('5b jeda didengarkan di level .stage-panel', rotator.includes("closest('.stage-panel')"));
  check('5b pointerenter/pointerleave terpasang', rotator.includes("addEventListener('pointerenter'") && rotator.includes("addEventListener('pointerleave'"));
  check('5b handler mouse lama di kontainer rotator dihapus', !rotator.includes('onMouseEnter') && !rotator.includes('onMouseLeave'));
  check('5b interval menghormati flag jeda (rotating)', rotator.includes('!hoverPaused') && rotator.includes('data-hover-paused'));
  check('5b fokus keyboard di panel ikut menjeda', rotator.includes("addEventListener('focusin'") && rotator.includes("addEventListener('focusout'"));

  /* ================= 7 — estimasi Inggris bukan revisi ================= */
  const LIVE7 = 'i want to make house type 36, make the estimate';
  check('7 kalimat live: bukan permintaan revisi', looksLikeDraftRevisionRequest(LIVE7) === false);
  check('7 kalimat live: permintaan estimasi baru', looksLikeNewEstimateRequest(LIVE7) === true);
  check('7 kalimat live: tanpa penanda revisi eksplisit', hasExplicitRevisionMarker(LIVE7) === false);
  const routed7 = routeIntent(LIVE7);
  check('7 kalimat live: rute CREATE_RAB_DIRECT', routed7.intent === 'CREATE_RAB_DIRECT', routed7.intent);
  const out7 = executeIntent('CREATE_RAB_DIRECT', routed7.param, ctxFor(LIVE7)).message;
  check('7 kalimat live: menghasilkan draft T36 (bukan penolakan revisi)', out7.includes('126.271.601') && !/no active RAB draft/i.test(out7));

  for (const v of ['create an estimate for a type 45 house', 'build me a house estimate', 'buatkan rab rumah type 36']) {
    check(`7 varian "${v}": estimasi baru, bukan revisi`, looksLikeNewEstimateRequest(v) === true && looksLikeDraftRevisionRequest(v) === false);
  }
  check('7 revisi komponen+angka tetap revisi ("make the pool 40m2")', looksLikeDraftRevisionRequest('make the pool 40m2') === true && hasExplicitRevisionMarker('make the pool 40m2') === true);
  check('7 revisi eksplisit tetap revisi', looksLikeDraftRevisionRequest('revise the draft: change the roof to metal') === true && hasExplicitRevisionMarker('revise the draft: change the roof to metal') === true);
  check('7 kata revisi eksplisit mengalahkan pola pembuatan', looksLikeNewEstimateRequest('change the house type to 45') === false && looksLikeNewEstimateRequest('estimate the cost to replace the roof') === false);
  const view = read('src/ai-tools/ezrab-ai/view.tsx');
  check('7 gerbang revisi-tanpa-draft menuntut penanda eksplisit', view.includes('hasExplicitRevisionMarker(msg)'));

  /* ================= 8 — item lantai-2 tidak bocor ke 1 lantai ================= */
  const calc1 = parametricVolumeEngine.calculate({ templateId: 'template-house-type-36-single-floor', parameters: {} });
  const excluded = calc1.generationResult.excludedItems ?? [];
  const excludedNames = excluded.map((e) => e.name).join(' | ');
  check('8 engine 1 lantai: 3 item lantai-2 dikeluarkan', excluded.length === 3, excludedNames);
  check('8 engine 1 lantai: eksklusi = balok lantai + pelat lantai 2 + tangga', /Balok Lantai/.test(excludedNames) && /Pelat Lantai 2/.test(excludedNames) && /Tangga/.test(excludedNames));
  const names1 = calc1.items.map((i) => i.name).join(' | ');
  check('8 engine 1 lantai: tabel tanpa item lantai-2', !/Pelat Lantai 2/.test(names1) && !/Beton Tangga/.test(names1) && !/Balok Lantai \/ Balok Induk/.test(names1));
  check('8 engine 1 lantai: tidak ada baris volume 0 senyap', calc1.items.every((i) => i.volume > 0 || i.priceStatus === 'PRICE_UNAVAILABLE' || i.priceStatus === 'UNIT_MISMATCH' || i.priceStatus === 'AHSP_UNRESOLVED'));
  check('8 engine 1 lantai: eksklusi dinyatakan di peringatan', calc1.generationResult.warnings.some((w) => w.startsWith('TIDAK BERLAKU')));
  check('8 engine 1 lantai: eksklusi tidak membuat total INCOMPLETE', calc1.generationResult.totalStatus !== 'INCOMPLETE' || calc1.generationResult.unpricedItemCount > 0);

  const calc2 = parametricVolumeEngine.calculate({ templateId: 'template-house-type-36-two-floor', parameters: {} });
  const pelat2 = calc2.items.find((i) => /Pelat Lantai 2/.test(i.name));
  const tangga2 = calc2.items.find((i) => /Beton Tangga/.test(i.name));
  check('8 engine 2 lantai: pelat lantai 2 tetap ada bervolume > 0', Boolean(pelat2 && pelat2.volume > 0));
  check('8 engine 2 lantai: tangga tetap ada bervolume > 0', Boolean(tangga2 && tangga2.volume > 0));
  check('8 engine 2 lantai: tidak ada eksklusi lantai-2', !(calc2.generationResult.excludedItems ?? []).some((e) => /Pelat Lantai 2|Tangga/.test(e.name)));

  const engineSrc = read('src/engine/parametricVolumeEngine/parametricVolumeEngine.ts');
  check('8 gerbang volume nol ada di engine (VOLUME_NOL)', engineSrc.includes('VOLUME_NOL'));
  const directSrc = read('src/ai-tools/ezrab-ai/directRab.ts');
  check('8 baris volume 0 dirender jujur di directRab', directSrc.includes('Volume belum dapat dihitung') && directSrc.includes('tidak berlaku untuk spesifikasi ini'));

  /* Cluster frasa persis live: 10 unit 1 lantai, lahan 120, bangunan 89.
     Percakapan baru + konteks dibersihkan (seksi 7 meninggalkan draft). */
  CONV = 'fix37-cluster';
  clearUniversalContext();
  clearProjectContext();
  clearBudgetAdvisoryContext();
  setLastDirectRab(null);
  const t1 = turn('RAB perumahan 10 unit rumah 1 lantai identik, lahan 120 m2, bangunan 89 m2');
  check('8 cluster: brief diterima (1 lantai, bangunan 89)', /89/.test(t1) && /1 lantai/.test(t1));
  const t2 = turn('oke');
  check('8 cluster: draft tanpa baris Pelat Lantai 2', !/\|[^|]*Pelat Lantai 2[^|]*\|/.test(t2));
  check('8 cluster: draft tanpa baris Tangga/Balok Lantai', !/\|[^|]*Beton Tangga[^|]*\|/.test(t2) && !/\|[^|]*Balok Lantai \/ Balok Induk[^|]*\|/.test(t2));
  check('8 cluster: tidak ada baris Rp 0 senyap', !/\|\s*Rp 0\s*\|/.test(t2));
  check('8 cluster: item dikeluarkan dinyatakan apa adanya', t2.includes('3 item tidak berlaku untuk spesifikasi ini'));
  check('8 cluster: total per unit tetap Rp234.827.658 (item keluar menyumbang 0)', t2.includes('Rp 234.827.658'), t2.match(/Total RAB[^\n]*/)?.[0] ?? 'tanpa total');
  check('8 cluster: 35 item pekerjaan', t2.includes('35 item pekerjaan'));

  console.log(`\nfix37LiveFailures: ${passed} lulus, ${failed} gagal`);
  if (failed > 0) process.exit(1);
}

main();
