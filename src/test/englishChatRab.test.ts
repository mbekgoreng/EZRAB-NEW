/**
 * English Chat AI — RAB requests in English must work exactly like the
 * Indonesian ones (owner report 2026-11-28 21:07: "masih ga nyambung").
 *
 * CACAT: "i have money rp 150 million, i want to make house type 36.
 * so can u make the estimate" dumped the raw template-catalog list,
 * because NO deterministic handler knew English: "150 million" was not
 * parsed as a budget, "type 36" did not match the Indonesian type
 * patterns, "make the estimate" did not match "ingin membuat rumah" —
 * so the message routed UNKNOWN, fell to the LLM, the model called
 * cari_template_rab, and rule 17 pasted the tool output verbatim.
 *
 * PERILAKU BENAR (dipin di sini):
 *  - The exact owner message routes CREATE_RAB_DIRECT and produces the
 *    Type 36 RAB in ENGLISH (total Rp126.271.601 LENGKAP, engine-verified,
 *    within the Rp150jt budget, remaining budget stated) — NEVER the
 *    catalog list (no "[HOUSE-…" code, no "item pekerjaan" line).
 *  - English advisory questions (type NOT specified) route to the
 *    budget-advisory Full AI path with the same grounded figures as the
 *    Indonesian advisory (Rp100jt → 22 m² Rp98.892.934), composed in
 *    English; the deterministic fallback message is English too.
 *  - English bare-budget follow-ups inside an advisory ("what about 200
 *    million?", "2 floors?") behave like the Indonesian follow-ups.
 *  - Money edge cases: "150m" (attached) = 150 million ONLY in the
 *    advisory-context bare parser; "150 m" (spaced) = meters, never
 *    money; "150m2" = area, never money; "m" in the canonical parser
 *    stays miliar (pinned Indonesian behaviour).
 *  - "36 sqm" is an AREA, not a type.
 *  - Indonesian behaviour is untouched (spot checks at the end).
 *
 * Angka yang dipin DIHITUNG mesin (bukan sintetis): Type 36 standar
 * (1 lantai) = Rp126.271.601 (lengkap 38/38); Type 70 = Rp204.670.178;
 * Type 90 (2 lantai) = Rp349.000.930; Type 36 (2 lantai) =
 * Rp199.704.911; tangga Type 36: 22 m² = Rp98.892.934
 * (lihat budgetAdvisory.test.ts).
 * MP-B1 (2026-12-01): 31 -> 38 item; primary 100jt kini 22 m²;
 * primary 200jt kini Type 60 Rp179.419.158.
 * PEMBARUAN G1 (2026-11-30): 25 -> 31 item master (3 pipa air resmi
 * + penskalaan S6; 3 struktur lantai 2 jujur kosong).
 * PEMBARUAN G2 (2026-12-01, harga pasar master): 3 struktur lantai 2
 * kini berharga pasar BENCHMARK — Type 90 (2FL) Rp255.242.404 ->
 * Rp335.261.228 sehingga tidak lagi muat di Rp300jt; primary 2 lantai
 * Rp300jt kini Type 36 (2FL) Rp187.509.637.
 *
 * Jalankan: npx --yes tsx src/test/englishChatRab.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  detectBudgetAdvisoryIntent,
  detectBudgetAdvisoryFollowUp,
  getLastBudgetAdvisoryContext,
  clearBudgetAdvisoryContext,
  parseBareBudgetMention,
  computeBudgetAdvisory,
  formatBudgetAdvisoryMessage,
  buildBudgetAdvisoryFullAiPrompt,
  replyContainsFigure,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import { detectChatLanguage } from '../ai-tools/ezrab-ai/chatLanguage';
import {
  parseBudgetMentions,
  parseFloorsMention,
  extractRabNeeds,
  stripLandPhrases,
} from '../ai-tools/ezrab-ai/rabNeeds';
import { executeIntent } from '../ai-tools/ezrab-ai/actionRegistry';
import { getLastDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { isCatalogListText } from '../ai-tools/ezrab-ai/catalogDumpGuard';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;

const OWNER_EN =
  'i have money rp 150 million, i want to make house type 36. so can u make the estimate';

/* ------------------------------------------------------------------ */
/* 1 — Pesan owner persis (Inggris): RAB Type 36 langsung, Inggris     */
/* ------------------------------------------------------------------ */
console.log('== 1 — Owner message (English, Type 36 + Rp150m) ==');
{
  check('1.1 language detected English', detectChatLanguage(OWNER_EN) === 'en');
  const budgets = parseBudgetMentions(OWNER_EN);
  check('1.2 budget parsed Rp150.000.000', budgets.length === 1 && budgets[0]?.amount === 150_000_000, JSON.stringify(budgets));
  check('1.3 router = CREATE_RAB_DIRECT', routeIntent(OWNER_EN).intent === 'CREATE_RAB_DIRECT', routeIntent(OWNER_EN).intent);
  check('1.4 NOT advisory (type specified)', detectBudgetAdvisoryIntent(OWNER_EN) === null);
  const res = executeIntent('CREATE_RAB_DIRECT', OWNER_EN, ctxFor(OWNER_EN));
  check('1.5 executeIntent ok', res.ok === true);
  const built = getLastDirectRab();
  check('1.6 built houseType 36, 1 floor', built?.houseType === 36 && built?.floors === 1, `${built?.houseType}/${built?.floors}`);
  check('1.7 built totalRabCost Rp126.271.601 (engine)', built?.generation.totalRabCost === 126_271_601, String(built?.generation.totalRabCost));
  check('1.8 built budgetIdr Rp150.000.000', built?.budgetIdr === 150_000_000, String(built?.budgetIdr));
  const msg = res.message ?? '';
  check('1.9 message in English (header)', msg.startsWith('Sure — here is the initial RAB for **House Type 36'), msg.split('\n')[0]);
  check('1.10 message contains total Rp126.271.601', msg.includes('Rp126.271.601'));
  check('1.11 message contains budget Rp150.000.000', msg.includes('Rp150.000.000'));
  check('1.12 message states UNDER budget', msg.includes('UNDER budget'));
  // MP-B1 (2026-12-01): draf kini lengkap 38/38 — label PARTIAL hilang.
  check('1.13 message does NOT label PARTIAL (draft complete)', !msg.includes('PARTIAL'));
  check('1.14 message has NO catalog list', !isCatalogListText(msg) && !msg.includes('item pekerjaan') && !msg.includes('[HOUSE-'));
  check('1.15 message has NO Indonesian header', !msg.startsWith('Baik — berikut RAB awal'));
}

/* ------------------------------------------------------------------ */
/* 2 — Advisory Inggris (tanpa tipe): Full AI path, angka sama          */
/* ------------------------------------------------------------------ */
console.log('== 2 — English advisory (Rp100m, no type) ==');
{
  const q = 'i have 100 million, what size and type of house can i build?';
  check('2.1 language detected English', detectChatLanguage(q) === 'en');
  check('2.2 router = RAB_BUDGET_ADVISORY', routeIntent(q).intent === 'RAB_BUDGET_ADVISORY', routeIntent(q).intent);
  const det = detectBudgetAdvisoryIntent(q);
  check('2.3 advisory budget Rp100.000.000', det?.budgetIdr === 100_000_000, String(det?.budgetIdr));
  check('2.4 advisory floors not mentioned', det?.floors === null && det?.floorsMentioned === false);
  const comp = computeBudgetAdvisory(100_000_000, extractRabNeeds(stripLandPhrases(q)), det?.floors ?? null);
  check('2.5 primary = 22 m² Rp98.892.934 (engine)', comp.primary?.areaM2 === 22 && comp.primary?.totalRabCost === 98_892_934, JSON.stringify(comp.primary));
  const res = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q));
  check('2.6 executeIntent ok', res.ok === true);
  const fb = res.message ?? '';
  check('2.7 fallback message in English', fb.startsWith('With a budget of Rp100.000.000, according to my calculations you can build a house with an area of 22 m² and type 36 (1 floor)'), fb.split('\n')[0]);
  // MP-B1: total baru Rp98.892.934; draf lengkap — tanpa label PARTIAL.
  check('2.8 fallback contains total, NO PARTIAL (draft complete)', fb.includes('Rp98.892.934') && !fb.includes('PARTIAL'));
  check('2.9 fallback has NO catalog list', !isCatalogListText(fb) && !fb.includes('item pekerjaan'));
  const prompt = res.fullAiPrompt ?? '';
  check('2.10 Full AI prompt is English', prompt.includes('Answer in English'));
  check('2.11 Full AI prompt grounds primary total', replyContainsFigure(prompt, 98_892_934));
  check('2.12 Full AI prompt forbids tool calls', prompt.includes('Do NOT call any tool'));
  check('2.13 Full AI prompt opens with the owner-phrasing sentence', prompt.includes('Open with the sentence: "With a budget of Rp100.000.000, according to my calculations you can build a house with an area of 22 m² and type 36 (1 floor) — Total RAB Rp98.892.934'));
}

/* ------------------------------------------------------------------ */
/* 3 — Follow-up Inggris di dalam advisory                             */
/* ------------------------------------------------------------------ */
console.log('== 3 — English follow-ups inside advisory ==');
{
  clearBudgetAdvisoryContext();
  const q100 = 'i have 100 million, what size and type of house can i build?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q100));
  const fu200 = detectBudgetAdvisoryFollowUp('what about 200 million?', getLastBudgetAdvisoryContext(null));
  check('3.1 "what about 200 million?" = follow-up Rp200.000.000', fu200?.budgetIdr === 200_000_000, JSON.stringify(fu200));
  const res200 = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('what about 200 million?'));
  check('3.2 200m → primary Type 60 Rp177.825.448', (res200.message ?? '').includes('Rp177.825.448'), (res200.message ?? '').split('\n')[0]);
  check('3.3 200m fallback in English', (res200.message ?? '').startsWith('With a budget of Rp200.000.000'));
  check('3.4 200m fallback has NO catalog list', !isCatalogListText(res200.message ?? ''));

  clearBudgetAdvisoryContext();
  const q300 = 'i have 300 million, what size and type of house can i build?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q300));
  const fu2lt = detectBudgetAdvisoryFollowUp('2 floors?', getLastBudgetAdvisoryContext(null));
  check('3.5 "2 floors?" = follow-up floors 2', fu2lt?.floors === 2 && fu2lt?.floorsMentioned === true, JSON.stringify(fu2lt));
  check('3.6 parseFloorsMention("two floors") = 2', parseFloorsMention('two floors') === 2);
  const res2lt = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('2 floors?'));
  check('3.7 2 floors → primary Type 36 (2FL) Rp243.115.744', (res2lt.message ?? '').includes('Rp243.115.744'), (res2lt.message ?? '').split('\n')[0]);
  check('3.8 2 floors fallback has NO catalog list', !isCatalogListText(res2lt.message ?? ''));
}

/* ------------------------------------------------------------------ */
/* 4 — Edge cases parsing uang/lantai/luas                             */
/* ------------------------------------------------------------------ */
console.log('== 4 — Money / floors / area edge cases ==');
{
  check('4.1 parseBudgetMentions("rp 150 million") = 150jt', JSON.stringify(parseBudgetMentions('rp 150 million').map((b) => b.amount)) === JSON.stringify([150_000_000]));
  check('4.2 parseBudgetMentions("150 million rupiah") = 150jt', JSON.stringify(parseBudgetMentions('150 million rupiah').map((b) => b.amount)) === JSON.stringify([150_000_000]));
  check('4.3 parseBudgetMentions("i have money 2 billion") = 2 miliar', JSON.stringify(parseBudgetMentions('i have money 2 billion').map((b) => b.amount)) === JSON.stringify([2_000_000_000]));
  check('4.4 canonical "150m" stays miliar (pinned ID)', JSON.stringify(parseBudgetMentions('budget 150m').map((b) => b.amount)) === JSON.stringify([150_000_000_000]));
  check('4.5 canonical "150 m" (spaced) = NOT money', parseBudgetMentions('land 150 m').length === 0);
  check('4.6 bare "150m" (attached) = 150 million', parseBareBudgetMention('what about 150m?') === 150_000_000);
  check('4.7 bare "150 m" (spaced) = NOT money', parseBareBudgetMention('what about 150 m?') === null);
  check('4.8 bare "150m2" = area, NOT money', parseBareBudgetMention('what about 150m2?') === null);
  check('4.9 bare "what about 200 million?" = 200jt', parseBareBudgetMention('what about 200 million?') === 200_000_000);
  check('4.10 parseFloorsMention("2 floors?") = 2', parseFloorsMention('2 floors?') === 2);
  check('4.11 parseFloorsMention("floor tiles") = null', parseFloorsMention('floor tiles for the kitchen') === null);
  const needs36 = extractRabNeeds('make a house 36 sqm');
  check('4.12 "36 sqm" = AREA (buildingArea 36), not a type', needs36.buildingArea === 36, JSON.stringify(needs36.buildingArea));
  check('4.13 "make a house 36 sqm" routes DIRECT (area fallback)', routeIntent('make a house 36 sqm').intent === 'CREATE_RAB_DIRECT', routeIntent('make a house 36 sqm').intent);
  const needsBed = extractRabNeeds('house with 3 bedrooms and 2 bathrooms');
  check('4.14 English bedrooms/bathrooms parsed', needsBed.bedrooms === 3 && needsBed.bathrooms === 2, `${needsBed.bedrooms}/${needsBed.bathrooms}`);
  check('4.15 bare "make the estimate" asks back (CLARIFY)', routeIntent('can u make the estimate').intent === 'CREATE_RAB_CLARIFY', routeIntent('can u make the estimate').intent);
  check('4.16 "i want to build a warehouse" routes SUMMARY', routeIntent('i want to build a warehouse').intent === 'CREATE_RAB_SUMMARY', routeIntent('i want to build a warehouse').intent);
}

/* ------------------------------------------------------------------ */
/* 5 — Regresi Indonesia (spot check)                                  */
/* ------------------------------------------------------------------ */
console.log('== 5 — Indonesian regression (spot check) ==');
{
  // Catatan: padanan Indonesianya ("ingin membuat rumah type 36")
  // secara historis me-route CREATE_RAB_SUMMARY (pola DIRECT Indonesia
  // butuh kata kerja "buatkan/rab") — perilaku itu TIDAK diubah di sini;
  // jalur SUMMARY yang sama tetap membangun RAB-nya lewat rabIntentFlow.
  check('5.1 ID equivalent still routes SUMMARY (unchanged behavior)', routeIntent('saya ada budget 100jt ingin membuat rumah type 36').intent === 'CREATE_RAB_SUMMARY', routeIntent('saya ada budget 100jt ingin membuat rumah type 36').intent);
  check('5.2 ID advisory still routes', routeIntent('saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?').intent === 'RAB_BUDGET_ADVISORY');
  check('5.3 ID fallback message unchanged (default id)', formatBudgetAdvisoryMessage(computeBudgetAdvisory(100_000_000, extractRabNeeds(stripLandPhrases('saya ada budget 100jt ingin membuat rumah')), null)).startsWith('Dengan budget Rp100.000.000, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran 22 m²'));
  check('5.4 ID bare "200jt" still parses as 200jt (parser is context-free)', parseBareBudgetMention('200jt') === 200_000_000);
  check('5.5 detectChatLanguage ID default on tie', detectChatLanguage('saya ada budget 100jt') === 'id');
}

console.log(`\nHASIL: ${passed} lulus, ${failed} gagal (total ${passed + failed})`);
if (failed > 0) {
  console.log('GAGAL:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
