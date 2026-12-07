/**
 * fix44AseloleProjectClick.test.ts — regresi live Push #43 Skenario 2:
 * alur Aselole 12 pesan gagal total sesudah klik konfirmasi pembuatan
 * proyek di tengah percakapan (di Push #40 alur yang sama mencapai
 * golden). Replay Fix39 lolos karena TIDAK memodelkan klik itu:
 * proyek tidak pernah benar-benar dibuat/terpilih.
 *
 * Akar: intake/needs percakapan tersemai TANPA cap proyek
 * (projectId null) saat gerbang konfirmasi tampil; sesudah klik,
 * proyek baru menjadi proyek aktif dan isolasi B-gap-3 menganggap
 * konteks tanpa cap itu ASING — fakta pesan 1 (lahan 120, bangunan
 * 89, 1 lantai, 10 unit) yatim, giliran jatuh ke LLM yang menanyakan
 * ulang, "no 1 aja" terbaca jumlah unit 1, dan perintah menyusun
 * berakhir penolakan pencarian mentah.
 *
 * Suite ini memodelkan klik persis jalur view (executeDirect-
 * Confirmation tanpa rawText, proyek terpilih sesudahnya) dan
 * menegaskan: fakta pesan 1 bertahan, 12 pesan mencapai komposisi
 * golden, "no 1 aja" tidak mengubah unitCount.
 *
 * Jalankan: npx --yes tsx src/test/fix44AseloleProjectClick.test.ts
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, executeDirectConfirmation, tryContinueUniversalContext,
  tryContinueProjectContext, tryComposedDraftContinuation, continueRabNeeds,
  continueRabFinalize, hasActiveRabNeeds, clearUniversalContext,
  clearProjectContext, getUniversalContextState, getLastRabNeeds,
  isUniversalContextForeign,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { looksLikeNeedsAnswer, extractRabNeeds } from '../ai-tools/ezrab-ai/rabNeeds';
import { checkResponseQuality, buildQualityGateEvidence } from '../ai-tools/ezrab-ai/responseQualityGate';
import { getLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';
import { recordConversationDraft, getConversationDraft } from '../ai-tools/ezrab-ai/conversationDraft';
import { setAssistantOperationContext } from '../ai-tools/ezrab-ai/operations';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, fn: () => void): void {
  try {
    fn();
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

const MSG1 = 'buatkan proyek dengan nama perumahan Permata Aselole Resident, lalu buatkan RAB untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan';
const CONV = 'fix44-suite';
const NEW_PROJECT = { id: 'PRJ-FIX44', name: 'perumahan Permata Aselole Resident' };

setAssistantOperationContext({ actor: 'Penguji Fix44', writesEnabled: true });
clearUniversalContext();
clearProjectContext();

let awaitingConcept = false;
let awaitingNeeds = false;
let activeProject: { id: string; name: string } | null = null;
const createdProjects: string[] = [];

// ctx giliran teks (cermin submit view): rawText = pesan user.
const textCtx = (rawText: string) => ({
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject,
  projects: activeProject ? [activeProject] : [],
  projectTotal: null,
  rawText,
  conversationId: CONV,
  createProject: (name: string) => { createdProjects.push(name); return { id: NEW_PROJECT.id, name }; },
}) as never;

// ctx klik tombol konfirmasi (cermin handleActionButtonInner view):
// TANPA rawText; createProject benar-benar membuat + memilih proyek.
const clickCtx = () => ({
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject,
  projects: activeProject ? [activeProject] : [],
  projectTotal: null,
  conversationId: CONV,
  createProject: (name: string) => {
    createdProjects.push(name);
    activeProject = { id: NEW_PROJECT.id, name };
    return { id: NEW_PROJECT.id, name };
  },
}) as never;

type Res = { message: string; actions?: Array<{ action: { kind: string; intent?: string; param?: string } }>; awaitProjectConcept?: boolean; awaitRabNeeds?: boolean } | null;
function applyResult(r: Res): Res {
  if (!r) return r;
  awaitingConcept = r.awaitProjectConcept === true;
  if (r.awaitRabNeeds === true) awaitingNeeds = true;
  const draft = getLastUniversalDraft();
  if (draft && (r.actions ?? []).some((a) => a.action.kind === 'push-universal')) {
    recordConversationDraft(CONV, { kind: 'universal', draft }, activeProject?.id ?? null);
  }
  return r;
}
function turn(msg: string): { via: string; res: Res } {
  const pid = activeProject?.id ?? null;
  if (awaitingConcept) {
    const liveIntake = getUniversalContextState();
    const foreignIntake = isUniversalContextForeign(liveIntake, pid);
    const r = (tryContinueProjectContext(msg, pid) ?? (foreignIntake ? null : tryContinueUniversalContext(msg, pid, CONV))) as Res;
    if (r) return { via: 'intake', res: applyResult(r) };
    awaitingConcept = false;
  }
  const convDraft = getConversationDraft(CONV, pid);
  const composed = tryComposedDraftContinuation(msg, pid, CONV, convDraft?.kind === 'universal' ? convDraft.draft : undefined) as Res;
  if (composed) return { via: 'composed-continuation', res: applyResult(composed) };
  if (awaitingNeeds) {
    awaitingNeeds = false;
    if (looksLikeNeedsAnswer(msg)) return { via: 'needs-answer', res: applyResult(continueRabNeeds(msg, pid, CONV) as Res) };
  }
  if (hasActiveRabNeeds(pid, CONV)) {
    const fin = continueRabFinalize(msg, pid, CONV) as Res;
    if (fin) return { via: 'finalize', res: applyResult(fin) };
    if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) return { via: 'needs-refine', res: applyResult(continueRabNeeds(msg, pid, CONV) as Res) };
  }
  const routed = routeIntent(msg);
  return { via: `route:${routed.intent}`, res: applyResult(executeIntent(routed.intent, routed.param, textCtx(msg)) as Res) };
}

console.log('— Pesan 1 + klik konfirmasi proyek (persis live) —');
const t1 = turn(MSG1);
const confirmAction = (t1.res?.actions ?? []).find((a) => a.action.kind === 'intent' && a.action.intent === 'CREATE_PROJECT');
check('K1 pesan 1: gerbang konfirmasi tampil + ringkasan RAB tersemai', () => {
  assert(confirmAction != null, `tombol konfirmasi tidak ada: ${JSON.stringify(t1.res?.actions)}`);
  assert(/10 unit identik/.test(t1.res?.message ?? ''), (t1.res?.message ?? '').slice(0, 300));
});
check('K2 sebelum klik: sesi kebutuhan hidup tanpa cap proyek, fakta 120/89/1/10 ada', () => {
  const needs = getLastRabNeeds(null, CONV);
  assert(needs != null, 'needs null sesudah pesan 1');
  assert(needs!.landAreaM2 === 120 && needs!.buildingArea === 89 && needs!.floors === 1 && needs!.unitCount === 10,
    JSON.stringify({ l: needs!.landAreaM2, b: needs!.buildingArea, f: needs!.floors, u: needs!.unitCount }));
});

// Klik persis view: executeDirectConfirmation tanpa rawText.
const clickRes = executeDirectConfirmation('CREATE_PROJECT' as never, confirmAction?.action.param, clickCtx()) as Res;
check('K3 klik membuat proyek dan proyek menjadi aktif', () => {
  assert(createdProjects.includes('perumahan Permata Aselole Resident'), JSON.stringify(createdProjects));
  assert(activeProject?.id === NEW_PROJECT.id, `proyek aktif: ${JSON.stringify(activeProject)}`);
  assert(/berhasil|dibuat/i.test(clickRes?.message ?? ''), (clickRes?.message ?? '').slice(0, 200));
});
check('K4 sesudah klik: kebutuhan percakapan yang sama TIDAK yatim (adopsi proyek baru)', () => {
  const needs = getLastRabNeeds(NEW_PROJECT.id, CONV);
  assert(needs != null, 'needs yatim sesudah klik (tersembunyi dari proyek baru)');
  assert(needs!.landAreaM2 === 120 && needs!.buildingArea === 89 && needs!.floors === 1 && needs!.unitCount === 10,
    `fakta pesan 1 hilang sesudah klik: ${JSON.stringify({ l: needs!.landAreaM2, b: needs!.buildingArea, f: needs!.floors, u: needs!.unitCount })}`);
});
check('K5 sesudah klik: sesi kebutuhan percakapan terlihat untuk proyek baru', () => {
  assert(hasActiveRabNeeds(NEW_PROJECT.id, CONV), 'hasActiveRabNeeds false sesudah klik');
  const needs = getLastRabNeeds(NEW_PROJECT.id, CONV);
  assert(needs != null, 'needs null untuk proyek baru');
});

console.log('— Pesan 2–12 sesudah klik —');
const MSGS = [
  'bangunan 1-10 sama ukurannya desain sama',
  'tidak ada gedung hanya perumahan',
  'iya benar luas per unit',
  'jika tanpa memakai template',
  'no 1 aja',
  '6 x 13,5',
  'tinggi ke plafon 3,5',
  'atap spandek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga',
  'teras 4,5m2 langsung kerjakan aja',
  'langsung susun',
  'pilih yang cocok aja',
];
const turns = MSGS.map((t) => turn(t));
const DUMP_MARKS = ['Hasil cocok sebagian', 'kata kunci', 'Persempit dengan nama pekerjaan', 'STP / IPAL', 'daftar hasil pencarian mentah', 'Mohon sebutkan kota', 'Pesan sebelumnya terpotong'];

check('R1 pesan 2 dijawab jalur deterministik membawa fakta pesan 1 (bukan UNKNOWN/LLM)', () => {
  assert(turns[0].via !== 'route:UNKNOWN', `pesan 2 via ${turns[0].via}`);
  const m = turns[0].res?.message ?? '';
  assert(m.length > 0, 'pesan 2 tanpa jawaban deterministik');
  assert(/120/.test(m) && /89|85,5/.test(m), `fakta pesan 1 tidak dibawa: ${m.slice(0, 400)}`);
});
check('R2 tidak ada giliran UNKNOWN / dump / penolakan pencarian mentah', () => {
  turns.forEach((t, i) => {
    assert(t.via !== 'route:UNKNOWN', `pesan ${i + 2} UNKNOWN`);
    const m = t.res?.message ?? '';
    for (const mark of DUMP_MARKS) assert(!m.includes(mark), `pesan ${i + 2} mengandung "${mark}"`);
  });
});
check('R3 "no 1 aja" tidak mengubah jumlah unit (tetap 10)', () => {
  const ctx = getUniversalContextState();
  const draft = getLastUniversalDraft();
  const units = draft?.parts[0].evaluatedParams.unit_count ?? (ctx as unknown as { unitCount?: number } | null)?.unitCount;
  assert(units === 10, `unitCount: ${units}`);
});
check('R4 draft komposisi: 39 item, 0 tanpa harga, template komposisi kustom', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft!.parts[0].template.id}`);
  const items = draft!.parts[0].generation.items;
  assert(items.length === 39, `items: ${items.length}`);
  const unpriced = items.filter((i) => i.unitPrice == null || i.priceStatus === 'PRICE_UNRESOLVED');
  assert(unpriced.length === 0, `unpriced: ${unpriced.length}`);
});
check('R5 golden persis: per unit Rp259.206.659 × 10 = Rp2.592.066.595, lahan 120, luas 85,5', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.spec.landAreaM2 === 120, `lahan: ${draft!.spec.landAreaM2}`);
  assert(Math.abs((draft!.spec.areaM2 ?? 0) - 85.5) < 0.01, `luas per unit: ${draft!.spec.areaM2}`);
  const lastMsg = turns[turns.length - 1].res?.message ?? '';
  assert(lastMsg.includes('Rp259.206.659'), `per unit hilang: ${lastMsg.slice(0, 300)}`);
  assert(lastMsg.includes('Rp2.592.066.595'), `klaster hilang: ${lastMsg.slice(0, 300)}`);
});

console.log('— Pin "no 1 aja" bukan jumlah unit —');
check('U1 parse deterministik: "no 1 aja" atas basis 10 unit tidak mengubah unitCount', () => {
  const base = extractRabNeeds('buatkan RAB rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
  assert(base.unitCount === 10, `basis unitCount: ${base.unitCount}`);
  const after = extractRabNeeds('no 1 aja', base);
  assert(after.unitCount === 10, `unitCount sesudah "no 1 aja": ${after.unitCount}`);
  const explicit = extractRabNeeds('unitnya jadi 8 aja', base);
  assert(explicit.unitCount === 8, `revisi eksplisit unit: ${explicit.unitCount}`);
});
check('U2 gerbang kualitas menahan klaim "Jumlah unit: 1" melawan spek klaster 10', () => {
  const ev = buildQualityGateEvidence({ intake: { cluster: { unitCount: 10 } } } as never);
  const verdict = checkResponseQuality('Saya catat: Jumlah unit: 1 unit (Anda pilih "no 1 aja").', ev);
  assert(!verdict.passed, `klaim unit 1 lolos gerbang: ${JSON.stringify(verdict.violations)}`);
});

console.log('— Pin negatif isolasi: adopsi tidak membuka lintas-percakapan/proyek —');
check('N1 konteks percakapan LAIN tetap asing bagi proyek baru', () => {
  const foreignCtx = { ...(getUniversalContextState() ?? {}), projectId: null, conversationId: 'percakapan-lain' } as never;
  assert(isUniversalContextForeign(foreignCtx, NEW_PROJECT.id), 'konteks percakapan lain tidak asing');
});
check('N2 konteks tercap proyek lain tetap asing', () => {
  const otherCtx = { ...(getUniversalContextState() ?? {}), projectId: 'PRJ-LAIN', conversationId: CONV } as never;
  assert(isUniversalContextForeign(otherCtx, NEW_PROJECT.id), 'konteks proyek lain tidak asing');
});

console.log(`\nfix44AseloleProjectClick: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(` - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
