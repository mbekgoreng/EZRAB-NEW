/**
 * fix30LiveFailures — reproduksi + regresi dua kegagalan live Push #30
 * (Preview fv9djc61u, commit f19dc59; bukti browser 2026-12-04 21:24).
 *
 * BUTIR 2 (advisory + kebocoran lintas percakapan):
 *  - "budget 300jt rumah 2 lantai" di percakapan baru TIDAK menampilkan
 *    advisory Type 36 2 lantai Rp243.115.744; AI bertanya luas dengan
 *    kisaran kasar. Akar: routeIntent hanya memakai
 *    detectBudgetAdvisoryIntent (butuh frasa saran) dan handler
 *    RAB_BUDGET_ADVISORY memvalidasi dengan detektor yang sama —
 *    pernyataan budget polos jatuh ke ringkasan kebutuhan/LLM.
 *  - Sesudah "oke", draft yang muncul membawa spek Aselole dari
 *    percakapan Butir 1 dan briefnya menyatakan "Budget belum
 *    disebutkan". Akar: tryReviseComposedDraft jatuh ke slot draft
 *    GLOBAL (getLastUniversalDraft) bila draftOverride kosong —
 *    percakapan baru merevisi draft percakapan lain.
 *
 * BUTIR 3 (panel wizard): manifes Swasta bernomor di editor + PDF,
 * tetapi panel "Pratinjau dokumen" langkah 5 wizard (.docai-funnel-
 * paper) masih polos — permukaan itu tidak ikut pemulihan list-style
 * Fix29-C2.
 *
 * Simulator view meniru urutan cabang view.tsx yang relevan:
 * awaitingConcept → kelanjutan komposisi (draft dari registry
 * percakapan, dicatat seperti corong tampil view) → gerbang follow-up
 * advisory → finalisasi kebutuhan → routeIntent → executeIntent.
 */
import { readFileSync } from 'node:fs';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent,
  tryComposedDraftContinuation,
  tryContinueUniversalContext,
  continueRabFinalize,
  hasActiveRabNeeds,
  clearUniversalContext,
  clearProjectContext,
  resetRabConversationStateForTest,
} from '../ai-tools/ezrab-ai/actionRegistry';
import {
  getLastBudgetAdvisoryContext,
  clearBudgetAdvisoryContext,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import {
  getLastUniversalDraft,
  setLastUniversalDraft,
  computeTotals,
} from '../ai-tools/ezrab-ai/universalRab';
import {
  recordConversationDraft,
  getConversationDraft,
} from '../ai-tools/ezrab-ai/conversationDraft';

let passed = 0;
let failed = 0;
const failures: string[] = [];
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e) {
    failed += 1;
    const msg = e instanceof Error ? e.message : String(e);
    failures.push(`${name}: ${msg}`);
    console.log(`  FAIL ${name}: ${msg}`);
  }
}
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg);
};

type Res = {
  message: string;
  awaitProjectConcept?: boolean;
  awaitRabNeeds?: boolean;
  fullAiPrompt?: string;
  actions?: Array<{ action: { kind: string } }>;
} | null;

const PROJECT = { id: 'PRJ-FIX30', name: 'Proyek Uji Fix30' };
const ctxFor = (rawText: string, conversationId: string) =>
  ({
    navigate: () => {},
    currentMenu: 'ezrab-ai',
    activeProject: PROJECT,
    projects: [PROJECT],
    projectTotal: null,
    conversationId,
    rawText,
  }) as never;

function resetAll(): void {
  resetRabConversationStateForTest();
  clearUniversalContext();
  clearProjectContext();
  clearBudgetAdvisoryContext();
  setLastUniversalDraft(null);
}

/** Catat draft universal slot sebagai milik percakapan (meniru corong
 *  tampil view: draft yang baru ditampilkan dicatat pemiliknya). */
function recordSlotDraft(conv: string): void {
  const d = getLastUniversalDraft(PROJECT.id);
  if (d) recordConversationDraft(conv, { kind: 'universal', draft: d }, PROJECT.id);
}

const draftTotal = (): number | null => {
  const d = getLastUniversalDraft(PROJECT.id);
  return d ? computeTotals(d).estimatedTotal : null;
};

/* ---------------- F30-R: routing + handler advisory ---------------- */
console.log('— F30-R: pernyataan budget+rumah merute ke advisory —');
resetAll();
await check('F30-R1 routeIntent "budget 300jt rumah 2 lantai" → RAB_BUDGET_ADVISORY', () => {
  const r = routeIntent('budget 300jt rumah 2 lantai');
  assert(r.intent === 'RAB_BUDGET_ADVISORY', `intent=${r.intent}`);
});
await check('F30-R2 handler advisory menampilkan Rp243.115.744 (bukan tanya luas)', () => {
  const res = executeIntent('RAB_BUDGET_ADVISORY', 'budget 300jt rumah 2 lantai', ctxFor('budget 300jt rumah 2 lantai', 'conv-b')) as Res;
  assert(res, 'handler null');
  assert(res!.message.includes('243.115.744'), `message: ${res!.message.slice(0, 300)}`);
  assert(!/berapa luas bangunan/i.test(res!.message), 'masih menanyakan luas sebagai hasil utama');
});
await check('F30-R3 follow-up advisory ber-proyek merute (konteks proyek+percakapan)', () => {
  const ctxAdv = getLastBudgetAdvisoryContext(PROJECT.id, 'conv-b');
  assert(ctxAdv, 'konteks advisory tidak tersimpan');
  const r = routeIntent('jika saya ada 200jt?', ctxAdv);
  assert(r.intent === 'RAB_BUDGET_ADVISORY', `intent=${r.intent}`);
});
await check('F30-R4 perintah buat RAB eksplisit tidak dibajak advisory', () => {
  const r = routeIntent('buatkan RAB rumah Type 36 1 lantai');
  assert(r.intent === 'CREATE_RAB_DIRECT', `intent=${r.intent}`);
  const r2 = routeIntent('buatkan RAB rumah budget 300jt');
  assert(r2.intent !== 'RAB_BUDGET_ADVISORY', `intent=${r2.intent} — perintah buat RAB dibajak advisory`);
});

/* ---------------- F30-B: afirmasi sesudah advisory ---------------- */
console.log('— F30-B: afirmasi membangun kandidat advisory, budget bertahan —');
await check('F30-B1 "oke" sesudah advisory membangun Type 36 2 lantai Rp243.115.744', () => {
  assert(hasActiveRabNeeds(PROJECT.id, 'conv-b'), 'needs advisory tidak aktif');
  const fin = continueRabFinalize('oke', PROJECT.id, 'conv-b') as Res;
  assert(fin, 'finalize null');
  assert(fin!.message.includes('243.115.744'), `message: ${fin!.message.slice(0, 400)}`);
});
await check('F30-B2 budget disebut → draft mengakui budget (bukan "belum disebutkan")', () => {
  const fin = continueRabFinalize('oke', PROJECT.id, 'conv-b') as Res;
  assert(fin, 'finalize null');
  assert(!fin!.message.includes('Budget belum disebutkan'), 'brief menyatakan budget belum disebutkan');
  assert(/300\.000\.000|Rp300|anggaran/i.test(fin!.message), `budget tidak diakui: ${fin!.message.slice(0, 400)}`);
});

/* ---------------- F30-L: skop percakapan ---------------- */
console.log('— F30-L: percakapan baru tidak mewarisi spek/draft percakapan lain —');
resetAll();
let awaitingConcept = false;
async function convATurn(text: string): Promise<Res> {
  if (awaitingConcept) {
    const r = tryContinueUniversalContext(text, PROJECT.id, 'conv-a') as Res;
    if (r) {
      awaitingConcept = r.awaitProjectConcept === true;
      recordSlotDraft('conv-a');
      return r;
    }
    awaitingConcept = false;
  }
  const entry = getConversationDraft('conv-a', PROJECT.id);
  const cont = tryComposedDraftContinuation(
    text,
    PROJECT.id,
    'conv-a',
    entry?.kind === 'universal' ? entry.draft : undefined,
  ) as Res;
  if (cont) {
    awaitingConcept = cont.awaitProjectConcept === true;
    recordSlotDraft('conv-a');
    return cont;
  }
  const routed = routeIntent(text);
  if (routed.localOnly && routed.intent !== 'UNKNOWN') {
    const r = executeIntent(routed.intent, routed.param, ctxFor(text, 'conv-a')) as Res;
    if (r?.awaitProjectConcept) awaitingConcept = true;
    recordSlotDraft('conv-a');
    return r;
  }
  return null;
}
{
  const res = executeIntent(
    'CREATE_RAB_SUMMARY',
    undefined,
    ctxFor('buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan', 'conv-a'),
  ) as Res;
  if (res?.awaitProjectConcept) awaitingConcept = true;
  recordSlotDraft('conv-a');
}
await convATurn('bangunan 1-10 sama ukurannya desain sama');
await convATurn('semua bangunan 1 lantai');
await convATurn('tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident');
await convATurn('langsung susun');
const aseloleTotal = draftTotal();
const aseloleDraftId = getLastUniversalDraft(PROJECT.id)?.id ?? null;
await check('F30-L0 draft Aselole tersusun di conv-a (prasyarat)', () => {
  assert(aseloleDraftId, 'tidak ada draft Aselole');
  assert(aseloleTotal != null && aseloleTotal > 0, 'total Aselole tidak berangka');
});
await check('F30-L1 kelanjutan komposisi conv-b tidak merevisi draft conv-a', () => {
  const before = draftTotal();
  const entryB = getConversationDraft('conv-b', PROJECT.id);
  const cont = tryComposedDraftContinuation(
    'oke',
    PROJECT.id,
    'conv-b',
    entryB?.kind === 'universal' ? entryB.draft : undefined,
  ) as Res;
  assert(cont === null, `conv-b merevisi draft conv-a: ${cont?.message.slice(0, 200)}`);
  assert(draftTotal() === before, 'total draft conv-a berubah oleh conv-b');
});
await check('F30-L2 kelanjutan dalam percakapan yang sama tetap bekerja (conv-a)', () => {
  const entryA = getConversationDraft('conv-a', PROJECT.id);
  const cont = tryComposedDraftContinuation(
    'tinggi 3,5',
    PROJECT.id,
    'conv-a',
    entryA?.kind === 'universal' ? entryA.draft : undefined,
  ) as Res;
  assert(cont, 'kelanjutan conv-a null — Butir 1 rusak');
});
await check('F30-L3 intake conv-a tidak dilanjutkan dari conv-b', () => {
  // Buka intake multi baru di conv-a2, lalu coba lanjutkan dari conv-b.
  resetAll();
  const res = executeIntent(
    'CREATE_RAB_SUMMARY',
    undefined,
    ctxFor('buatkan rab sekolah dengan taman dan pagar dan drainase', 'conv-a2'),
  ) as Res;
  assert(res?.awaitProjectConcept === true, `intake tidak terbuka: ${res?.message.slice(0, 200)}`);
  const foreign = tryContinueUniversalContext('luas bangunan 400 m2', PROJECT.id, 'conv-b') as Res;
  assert(foreign === null, `intake conv-a2 dilanjutkan conv-b: ${foreign?.message.slice(0, 200)}`);
  const own = tryContinueUniversalContext('luas bangunan 400 m2', PROJECT.id, 'conv-a2') as Res;
  assert(own, 'intake conv-a2 tidak bisa dilanjutkan pemiliknya');
});

/* ---------------- F30-C: panel wizard ---------------- */
console.log('— F30-C: penomoran manifes di panel Pratinjau wizard —');
await check('F30-C1 CSS memulihkan list-style untuk .docai-funnel-paper', () => {
  const css = readFileSync(new URL('../ai-tools/document-ai/document-ai.css', import.meta.url), 'utf8');
  assert(/\.docai-funnel-paper ol[^{]*\{[^}]*list-style:\s*decimal/.test(css), 'aturan .docai-funnel-paper ol decimal tidak ada');
  assert(/\.docai-funnel-paper ul[^{]*\{[^}]*list-style:\s*disc/.test(css), 'aturan .docai-funnel-paper ul disc tidak ada');
  assert(/\.docai-funnel-paper li[^{]*\{[^}]*display:\s*list-item/.test(css), 'aturan .docai-funnel-paper li list-item tidak ada');
});

console.log(`\nfix30LiveFailures: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log(failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
