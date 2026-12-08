/**
 * fix45AseloleViewReset.test.ts — regresi live Push #44 S1+S2:
 * sesudah klik "Buat proyek …", aplikasi me-reset tampilan chat
 * sendiri (proyek baru menjadi aktif → efek muat-percakapan membuka
 * percakapan proyek baru dengan conversationId BARU). Adopsi Fix44
 * mencap sesi kebutuhan ke proyek, tetapi registry kebutuhan +
 * konteks universal berkunci conversationId LAMA — tampilan baru
 * tidak membacanya: fakta pesan 1 yatim lagi, pesan 2 menanyakan
 * ulang, "langsung kerjakan aja" jatuh ke fragmen pencarian AHSP,
 * loop klarifikasi struktur/pondasi, akhir 0 item Rp0.
 *
 * Suite ini memodelkan reset itu persis: sesudah klik, SELURUH
 * giliran berikutnya memakai conversationId baru (CONV2) dengan
 * proyek baru aktif — cermin convIdRef sesudah efek muat-percakapan.
 *
 * Jalankan: npx --yes tsx src/test/fix45AseloleViewReset.test.ts
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, executeDirectConfirmation, tryContinueUniversalContext,
  tryContinueProjectContext, tryComposedDraftContinuation, continueRabNeeds,
  continueRabFinalize, hasActiveRabNeeds, clearUniversalContext,
  clearProjectContext, getUniversalContextState, getLastRabNeeds,
  isUniversalContextForeign,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { looksLikeNeedsAnswer } from '../ai-tools/ezrab-ai/rabNeeds';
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
const CONV_OLD = 'fix45-suite-sebelum-reset';
const CONV_NEW = 'fix45-suite-sesudah-reset';
const NEW_PROJECT = { id: 'PRJ-FIX45', name: 'perumahan Permata Aselole Resident' };

setAssistantOperationContext({ actor: 'Penguji Fix45', writesEnabled: true });
clearUniversalContext();
clearProjectContext();

let awaitingConcept = false;
let awaitingNeeds = false;
let activeProject: { id: string; name: string } | null = null;
let convId = CONV_OLD;
const createdProjects: string[] = [];

const textCtx = (rawText: string) => ({
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject,
  projects: activeProject ? [activeProject] : [],
  projectTotal: null,
  rawText,
  conversationId: convId,
  createProject: (name: string) => { createdProjects.push(name); return { id: NEW_PROJECT.id, name }; },
}) as never;

const clickCtx = () => ({
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject,
  projects: activeProject ? [activeProject] : [],
  projectTotal: null,
  conversationId: convId,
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
    recordConversationDraft(convId, { kind: 'universal', draft }, activeProject?.id ?? null);
  }
  return r;
}
function turn(msg: string): { via: string; res: Res } {
  const pid = activeProject?.id ?? null;
  if (awaitingConcept) {
    const liveIntake = getUniversalContextState();
    const foreignIntake = isUniversalContextForeign(liveIntake, pid);
    const r = (tryContinueProjectContext(msg, pid) ?? (foreignIntake ? null : tryContinueUniversalContext(msg, pid, convId))) as Res;
    if (r) return { via: 'intake', res: applyResult(r) };
    awaitingConcept = false;
  }
  const convDraft = getConversationDraft(convId, pid);
  const composed = tryComposedDraftContinuation(msg, pid, convId, convDraft?.kind === 'universal' ? convDraft.draft : undefined) as Res;
  if (composed) return { via: 'composed-continuation', res: applyResult(composed) };
  if (awaitingNeeds) {
    awaitingNeeds = false;
    if (looksLikeNeedsAnswer(msg)) return { via: 'needs-answer', res: applyResult(continueRabNeeds(msg, pid, convId) as Res) };
  }
  if (hasActiveRabNeeds(pid, convId)) {
    const fin = continueRabFinalize(msg, pid, convId) as Res;
    if (fin) return { via: 'finalize', res: applyResult(fin) };
    if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) return { via: 'needs-refine', res: applyResult(continueRabNeeds(msg, pid, convId) as Res) };
  }
  const routed = routeIntent(msg);
  return { via: `route:${routed.intent}`, res: applyResult(executeIntent(routed.intent, routed.param, textCtx(msg)) as Res) };
}

console.log('— Pesan 1 + klik proyek + RESET TAMPILAN (conversationId baru) —');
const t1 = turn(MSG1);
const confirmAction = (t1.res?.actions ?? []).find((a) => a.action.kind === 'intent' && a.action.intent === 'CREATE_PROJECT');
check('K1 pesan 1: gerbang konfirmasi tampil', () => {
  assert(confirmAction != null, `tombol konfirmasi tidak ada: ${JSON.stringify(t1.res?.actions)}`);
});
const clickRes = executeDirectConfirmation('CREATE_PROJECT' as never, confirmAction?.action.param, clickCtx()) as Res;
check('K2 klik membuat proyek dan proyek menjadi aktif', () => {
  assert(activeProject?.id === NEW_PROJECT.id, `proyek aktif: ${JSON.stringify(activeProject)}`);
  assert(/berhasil|dibuat/i.test(clickRes?.message ?? ''), (clickRes?.message ?? '').slice(0, 200));
});

// RESET TAMPILAN persis live: proyek baru aktif → efek muat-percakapan
// membuka percakapan proyek baru; convIdRef berganti ke id baru.
convId = CONV_NEW;

check('K3 sesudah reset: sesi kebutuhan terbaca tampilan baru (kunci proyek)', () => {
  const needs = getLastRabNeeds(NEW_PROJECT.id, CONV_NEW);
  assert(needs != null, 'needs yatim sesudah reset tampilan');
  assert(needs!.landAreaM2 === 120 && needs!.buildingArea === 89 && needs!.floors === 1 && needs!.unitCount === 10,
    `fakta pesan 1 hilang: ${JSON.stringify({ l: needs!.landAreaM2, b: needs!.buildingArea, f: needs!.floors, u: needs!.unitCount })}`);
  assert(hasActiveRabNeeds(NEW_PROJECT.id, CONV_NEW), 'hasActiveRabNeeds false sesudah reset');
});

console.log('— Pesan 2–12 sesudah reset —');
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

check('R1 pesan 2 menggemakan data tercatat 120/89/1 lantai/10 unit (bukan menanyakan ulang)', () => {
  assert(turns[0].via !== 'route:UNKNOWN', `pesan 2 via ${turns[0].via}`);
  const m = turns[0].res?.message ?? '';
  assert(/Data tercatat/.test(m) && /120/.test(m) && /89/.test(m) && /1 lantai/.test(m) && /10 unit/.test(m),
    `gema data tercatat tidak muncul: ${m.slice(0, 400)}`);
  assert(!/bangunan apa dan berapa ukurannya/i.test(m), `menanyakan ulang: ${m.slice(0, 300)}`);
});
check('R2 tidak ada giliran UNKNOWN / dump / fragmen pencarian AHSP', () => {
  turns.forEach((t, i) => {
    assert(t.via !== 'route:UNKNOWN', `pesan ${i + 2} UNKNOWN`);
    const m = t.res?.message ?? '';
    for (const mark of DUMP_MARKS) assert(!m.includes(mark), `pesan ${i + 2} mengandung "${mark}"`);
  });
});
check('R3 perintah menyusun mencapai komposisi (pesan 10–12 bukan klarifikasi struktur)', () => {
  const last = turns[turns.length - 1].res?.message ?? '';
  assert(last.includes('Rp259.206.659'), `pesan 12 belum komposisi: ${last.slice(0, 300)}`);
  // Cacat live pesan 10: jawaban HANYA fragmen pencarian AHSP tanpa
  // tabel RAB. Pesan 10 boleh berupa brief tinjauan (langkah sah
  // sebelum susun), tetapi pesan 11 "langsung susun" wajib membawa
  // hasil komposisi — dan tidak ada pesan yang memblokir dengan
  // pertanyaan struktur/pondasi.
  const m11 = turns[9].res?.message ?? '';
  assert(/Rp259\.206\.659|Rp2\.592\.066\.595|39 item/.test(m11),
    `pesan 11 hanya fragmen pencarian: ${m11.slice(0, 300)}`);
  for (const idx of [8, 9, 10]) {
    const m = turns[idx].res?.message ?? '';
    assert(!/sistem struktur|pondasi apa|struktur apa/i.test(m),
      `pesan ${idx + 2} memblokir dengan pertanyaan struktur: ${m.slice(0, 300)}`);
  }
});
check('R4 draft komposisi: 39 item, 0 tanpa harga, cakupan tetap 10 unit', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft!.parts[0].template.id}`);
  const items = draft!.parts[0].generation.items;
  assert(items.length === 39, `items: ${items.length}`);
  const unpriced = items.filter((i) => i.unitPrice == null || i.priceStatus === 'PRICE_UNRESOLVED');
  assert(unpriced.length === 0, `unpriced: ${unpriced.length}`);
  const units = draft!.parts[0].evaluatedParams.unit_count;
  assert(units === 10, `unit_count menyusut: ${units}`);
});
check('R5 golden persis: per unit Rp259.206.659 × 10 = Rp2.592.066.595, lahan 120, luas 85,5', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.spec.landAreaM2 === 120, `lahan: ${draft!.spec.landAreaM2}`);
  assert(Math.abs((draft!.spec.areaM2 ?? 0) - 85.5) < 0.01, `luas per unit: ${draft!.spec.areaM2}`);
  const lastMsg = turns[turns.length - 1].res?.message ?? '';
  assert(lastMsg.includes('Rp2.592.066.595'), `klaster hilang: ${lastMsg.slice(0, 300)}`);
  assert(!/1 unit \(unit no\. 1\)/.test(lastMsg), `cakupan menyusut jadi 1 unit: ${lastMsg.slice(0, 300)}`);
});

console.log('— Pin negatif isolasi: klaim kunci-proyek tidak membuka proyek lain —');
check('N1 tampilan proyek LAIN tidak membaca kebutuhan proyek ini', () => {
  const needs = getLastRabNeeds('PRJ-LAIN', 'percakapan-proyek-lain');
  assert(needs === null, `kebutuhan bocor ke proyek lain: ${JSON.stringify(needs)}`);
});
check('N2 chat global tidak membaca kebutuhan tercap proyek', () => {
  const needs = getLastRabNeeds(null, 'percakapan-global');
  assert(needs === null, `kebutuhan proyek bocor ke global: ${JSON.stringify(needs)}`);
});

console.log('— Pin negatif F30-L3: intake lahir-tercap tidak diklaim percakapan lain proyek sama —');
check('N3 intake lahir-tercap tidak dilanjutkan percakapan asing proyek sama', () => {
  clearUniversalContext();
  clearProjectContext();
  activeProject = { id: NEW_PROJECT.id, name: NEW_PROJECT.name };
  convId = 'fix45-n3-pemilik';
  const res = executeIntent(
    'CREATE_RAB_SUMMARY',
    undefined,
    textCtx('buatkan rab sekolah dengan taman dan pagar dan drainase'),
  ) as Res;
  assert(res?.awaitProjectConcept === true, `intake tidak terbuka: ${res?.message.slice(0, 200)}`);
  const foreign = tryContinueUniversalContext('luas bangunan 400 m2', NEW_PROJECT.id, 'fix45-n3-asing') as Res;
  assert(foreign === null, `intake pemilik dilanjutkan asing: ${foreign?.message.slice(0, 200)}`);
  const own = tryContinueUniversalContext('luas bangunan 400 m2', NEW_PROJECT.id, 'fix45-n3-pemilik') as Res;
  assert(own, 'intake pemilik tidak bisa dilanjutkan pemiliknya');
});
check('N4 kebutuhan lahir-tercap tidak dibaca percakapan asing proyek sama', () => {
  convId = 'fix45-n4-pemilik';
  const res = executeIntent(
    'CREATE_RAB_SUMMARY',
    undefined,
    textCtx('buatkan rab rumah 5x10'),
  ) as Res;
  assert(res, 'ringkasan kebutuhan tidak terbentuk');
  const ownNeeds = getLastRabNeeds(NEW_PROJECT.id, 'fix45-n4-pemilik');
  assert(ownNeeds != null, 'kebutuhan pemilik kosong (prasyarat N4)');
  const foreignNeeds = getLastRabNeeds(NEW_PROJECT.id, 'fix45-n4-asing');
  assert(foreignNeeds === null, `kebutuhan pemilik bocor ke percakapan asing: ${JSON.stringify(foreignNeeds)}`);
});

console.log(`\nfix45AseloleViewReset: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(` - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
