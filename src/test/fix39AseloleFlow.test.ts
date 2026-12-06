/**
 * fix39AseloleFlow.test.ts — regresi 4 penghambat verifikasi live
 * Push #39 skenario 2 (alur percakapan Aselole 12 pesan gagal total):
 *
 *  1. Parser nama proyek menelan ekor klausa instruksi ("… Resident,
 *     lalu buatkan RAB untuk …") → nama 130 karakter ditolak batas 120.
 *  2. Lokasi dituntut berulang sebagai gerbang harga padahal brief
 *     tidak menyebut lokasi.
 *  3. Evaluator perkalian gerbang kualitas salah aritmetika pada
 *     ekspresi berkurung/desimal koma ("2 × (6 + 13,5) = 39" dibaca
 *     12; "39 × 3,5" berlabel dibaca 3,5) + bendera total-tidak-
 *     konsisten pada jawaban tanpa tabel rincian.
 *  4. Alur 12 pesan tidak pernah mencapai komposisi (jatuh UNKNOWN →
 *     LLM → dump pencarian AHSP).
 *
 * Replay setia-view meniru urutan kelanjutan view.tsx (awaitingConcept
 * → intake universal; tryComposedDraftContinuation; awaitingNeeds /
 * hasActiveRabNeeds → continueRabNeeds/continueRabFinalize; lalu
 * routeIntent + executeIntent) dan menegaskan hasil akhir = golden
 * Aselole: komposisi 39 item, per unit Rp259.206.659, klaster
 * Rp2.592.066.595, 0 item tanpa harga.
 *
 * Jalankan: npx --yes tsx src/test/fix39AseloleFlow.test.ts
 */
import { matchProjectCommand, cleanCreateProjectName, handleProjectCommand } from '../ai-tools/ezrab-ai/commands/projectCommands';
import { extractExplicitProducts, extractExplicitSums, extractTableSumChecks, checkResponseQuality, emptyQualityGateEvidence } from '../ai-tools/ezrab-ai/responseQualityGate';
import { extractRabNeeds, missingNeeds, summarizeRabNeeds, looksLikeNeedsAnswer } from '../ai-tools/ezrab-ai/rabNeeds';
import { extractUniversalContext, buildUniversalBriefLines } from '../ai-tools/ezrab-ai/universalIntake';
import { PROMPT_SECTION_WORKFLOW_RULES } from '../ai-tools/ezrab-ai/prompt';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, tryContinueUniversalContext, tryContinueProjectContext,
  tryComposedDraftContinuation, continueRabNeeds, continueRabFinalize,
  hasActiveRabNeeds, clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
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

console.log('— Penghambat 1: parser nama proyek berhenti di pemisah klausa —');
check('P1 pesan live persis: nama = "perumahan Permata Aselole Resident" (≤120)', () => {
  const m = matchProjectCommand(MSG1);
  assert(m?.intent === 'CREATE_PROJECT', `intent: ${m?.intent}`);
  const name = cleanCreateProjectName(m?.param);
  assert(name === 'perumahan Permata Aselole Resident', `nama: "${name}" (${name.length})`);
});
check('P1b varian pemisah klausa: kemudian / titik-koma / tanpa koma', () => {
  const variants: Array<[string, string]> = [
    ['buatkan proyek dengan nama Villa Teduh, kemudian susun RAB rumah 2 lantai', 'Villa Teduh'],
    ['buat proyek namanya Griya Asri; buatkan RAB untuk rumah 36', 'Griya Asri'],
    ['buatkan proyek bernama Rumah Impian lalu buatkan RAB rumah type 45', 'Rumah Impian'],
    ['buat proyek Rumah Impian, dan buatkan RAB rumah 2 lantai', 'Rumah Impian'],
  ];
  for (const [text, expected] of variants) {
    const name = cleanCreateProjectName(matchProjectCommand(text)?.param);
    assert(name === expected, `"${text}" → "${name}", diharapkan "${expected}"`);
  }
});
check('P1c nama berkutip utuh; nama sah ber-RAB tidak terpotong', () => {
  assert(cleanCreateProjectName('"Rumah, Lalu Jadi"') === 'Rumah, Lalu Jadi', 'kutip terpotong');
  assert(cleanCreateProjectName('RAB Gedung') === 'RAB Gedung', 'nama RAB Gedung berubah');
  assert(cleanCreateProjectName('Rumah Impian') === 'Rumah Impian', 'nama polos berubah');
});
check('P1d negatif: nama sungguhan >120 karakter tetap ditolak', () => {
  const long = 'A'.repeat(121);
  const res = handleProjectCommand('CREATE_PROJECT', long, {
    activeProject: null,
    projects: [],
    createProject: (name: string) => ({ id: 'x', name }),
  });
  assert(res != null && res.ok === false && /maksimal 120/.test(res.message), `res: ${JSON.stringify(res)}`);
});
check('P1e handler menerima nama hasil potong klausa (proyek dibuat)', () => {
  const created: string[] = [];
  const res = handleProjectCommand('CREATE_PROJECT', matchProjectCommand(MSG1)?.param, {
    activeProject: null,
    projects: [],
    createProject: (name: string) => { created.push(name); return { id: 'p1', name }; },
  });
  assert(res?.ok === true, `res: ${JSON.stringify(res)}`);
  assert(created[0] === 'perumahan Permata Aselole Resident', `dibuat: ${JSON.stringify(created)}`);
});

console.log('— Penghambat 3: evaluator aritmetika gerbang —');
check('G1 ekspresi live 1: "2 × (6 + 13,5) = 39" benar (39, bukan 12)', () => {
  const p = extractExplicitProducts('Keliling dinding = 2 × (6 + 13,5) = 39 m');
  assert(p.length === 1 && Math.abs(p[0].product - 39) < 1e-9 && p[0].result === 39, JSON.stringify(p));
});
check('G2 ekspresi live 2: label berangka tidak jadi operan ("1 lantai: 39 × 3,5 = 136,5")', () => {
  const p = extractExplicitProducts('Dinding 1 lantai: 39 × 3,5 = 136,5 m²');
  assert(p.length === 1 && Math.abs(p[0].product - 136.5) < 1e-9, JSON.stringify(p));
  const p2 = extractExplicitProducts('Luas dinding kotor = 39 × 3,5 = 136,5 m²');
  assert(p2.length === 1 && Math.abs(p2[0].product - 136.5) < 1e-9, JSON.stringify(p2));
});
check('G3 varian sah: kurung bersarang, rantai, pembagian, persen', () => {
  const cases: Array<[string, number]> = [
    ['Luas = 2 × ((6 + 13,5) + 0) = 39 m', 39],
    ['Volume = 0,3 × 0,3 × 3,5 × 12 = 3,78 m³', 3.78],
    ['Tinggi = 136,5 ÷ 3,5 = 39 m', 39],
    ['Dinding = (6 + 13,5) × 2 × 3,5 = 136,5 m²', 136.5],
    ['PPN = 10% × 1.000.000 = 100.000', 100000],
  ];
  for (const [line, expected] of cases) {
    const p = extractExplicitProducts(line);
    assert(p.length === 1 && Math.abs(p[0].product - expected) < 1e-6, `"${line}" → ${JSON.stringify(p)}`);
  }
});
check('G4 negatif: aritmetika salah TETAP terdeteksi (gerbang tidak dilemahkan)', () => {
  const wrong = extractExplicitProducts('Keliling dinding = 2 × (6 + 13,5) = 40 m');
  assert(wrong.length === 1 && Math.abs(wrong[0].product - 39) < 1e-9 && wrong[0].result === 40, JSON.stringify(wrong));
  const wrongChain = extractExplicitProducts('Volume = 0,3 × 0,3 × 3,5 × 12 = 4,20 m³');
  assert(wrongChain.length === 1 && Math.abs(wrongChain[0].product - 3.78) < 1e-6, JSON.stringify(wrongChain));
  const verdict = checkResponseQuality('Keliling dinding = 2 × (6 + 13,5) = 40 m', emptyQualityGateEvidence());
  assert(!verdict.passed && verdict.violations.some((v) => v.check === 'G1'), JSON.stringify(verdict.violations));
});
check('G4b persen ber-Rp rapat ("5% × Rp1.089.879.733") dievaluasi, salah tetap ditahan', () => {
  const p = extractExplicitProducts('Retensi 5% × Rp1.089.879.733 = Rp60.000.000.');
  assert(p.length === 1 && Math.abs(p[0].product - 54493986.65) < 0.01 && p[0].result === 60000000, JSON.stringify(p));
  const verdict = checkResponseQuality('Retensi 5% × Rp1.089.879.733 = Rp60.000.000.', emptyQualityGateEvidence());
  assert(!verdict.passed && verdict.violations.some((v) => v.check === 'G1'), JSON.stringify(verdict.violations));
  const ok = extractExplicitProducts('Retensi 5% × Rp1.089.879.733 = Rp54.493.987.');
  assert(ok.length === 1 && Math.abs(ok[0].product - ok[0].result) <= Math.abs(ok[0].product) * 0.01, JSON.stringify(ok));
});
check('G5 jawaban benar tidak ditahan gerbang', () => {
  const verdict = checkResponseQuality(
    'Keliling dinding = 2 × (6 + 13,5) = 39 m\nLuas dinding kotor = 39 × 3,5 = 136,5 m²',
    emptyQualityGateEvidence(),
  );
  assert(verdict.passed, JSON.stringify(verdict.violations));
});
check('G6 jumlah berkurung ber-Rp dievaluasi benar', () => {
  const s = extractExplicitSums('Subtotal = (Rp 100.000 + Rp 50.000) = Rp 150.000');
  assert(s.length === 1 && s[0].sum === 150000 && s[0].result === 150000, JSON.stringify(s));
  const wrong = extractExplicitSums('Subtotal = Rp 100.000 + Rp 50.000 = Rp 160.000');
  assert(wrong.length === 1 && wrong[0].sum === 150000, JSON.stringify(wrong));
});
check('G7 tanpa tabel rincian: tidak ada bendera total-tidak-konsisten', () => {
  const prose = [
    'Harga satuan dinding bata ringan Rp 111.538/m² dari data EZRAB.',
    'Item septic tank: Rp 0 (belum tersedia di katalog).',
    'Total RAB: Rp 259.206.659',
  ].join('\n');
  assert(extractTableSumChecks(prose).length === 0, JSON.stringify(extractTableSumChecks(prose)));
});
check('G8 tabel rincian sungguhan yang salah TETAP ditahan', () => {
  const table = [
    '| Item | Jumlah |',
    '| Galian | Rp 1.000.000 |',
    '| Dinding | Rp 2.000.000 |',
    'Total RAB: Rp 3.500.000',
  ].join('\n');
  const checks = extractTableSumChecks(table);
  assert(checks.length === 1 && checks[0].itemSum === 3000000 && checks[0].total === 3500000, JSON.stringify(checks));
  const verdict = checkResponseQuality(table, emptyQualityGateEvidence());
  assert(verdict.violations.some((v) => v.check === 'G1'), JSON.stringify(verdict.violations));
});

console.log('— Penghambat 2: lokasi tidak menghambat —');
check('L1 missingNeeds tidak pernah menuntut lokasi', () => {
  const needs = extractRabNeeds('buatkan RAB rumah lahan 120m2 bangunan 89m2 1 lantai');
  assert(!missingNeeds(needs).some((m) => /lokasi/i.test(m)), JSON.stringify(missingNeeds(needs)));
});
check('L2 ringkasan kebutuhan menyatakan asumsi basis harga default', () => {
  const needs = extractRabNeeds('buatkan RAB rumah lahan 120m2 bangunan 89m2 1 lantai');
  const summary = summarizeRabNeeds(needs, missingNeeds(needs));
  assert(/Lokasi: tidak disebutkan — basis harga default\/nasional/.test(summary), summary.slice(0, 400));
});
check('L3 brief universal: lokasi tampil sebagai asumsi berlabel, bukan tuntutan', () => {
  const ctx = extractUniversalContext('rumah perumahan lahan 120 m2 bangunan 89 m2 1 lantai sebanyak 10 bangunan');
  const brief = buildUniversalBriefLines(ctx).join('\n');
  assert(/lokasi proyek — tidak disebutkan; RAB tetap disusun dengan basis harga default/.test(brief), brief.slice(0, 600));
});
check('L4 prompt sistem memuat aturan lokasi bukan gerbang harga', () => {
  assert(/LOKASI BUKAN GERBANG HARGA/.test(PROMPT_SECTION_WORKFLOW_RULES), 'aturan lokasi hilang dari prompt');
});
check('L5 negasi disiplin tidak membalik jenis kebutuhan', () => {
  const base = extractRabNeeds('buatkan RAB rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
  assert(base.kind === 'rumah', `base kind: ${base.kind}`);
  const neg = extractRabNeeds('tidak ada gedung hanya perumahan', base);
  assert(neg.kind === 'rumah', `kind sesudah negasi: ${neg.kind}`);
  const neg2 = extractRabNeeds('ini bukan pekerjaan gedung', base);
  assert(neg2.kind === 'rumah', `kind sesudah "bukan pekerjaan gedung": ${neg2.kind}`);
});
check('L6 jawaban koreksi dikenali sesi kebutuhan (bukan UNKNOWN)', () => {
  for (const t of ['bangunan 1-10 sama ukurannya desain sama', 'tidak ada gedung hanya perumahan', 'iya benar luas per unit', 'jika tanpa memakai template', 'tinggi ke plafon 3,5', 'teras 4,5m2 langsung kerjakan aja']) {
    assert(looksLikeNeedsAnswer(t), `"${t}" tidak dikenali`);
  }
  assert(!looksLikeNeedsAnswer('buatkan RAB rumah baru'), 'perintah baru tertelan sebagai jawaban');
});

console.log('— Penghambat 4: replay 12 pesan setia-view → golden Aselole —');
setAssistantOperationContext({ actor: 'Penguji Fix39', writesEnabled: true });
clearUniversalContext();
clearProjectContext();
const CONV = 'fix39-suite';
let awaitingConcept = false;
let awaitingNeeds = false;
const createdProjects: string[] = [];
const ctxFor = (rawText: string) => ({
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
  rawText,
  conversationId: CONV,
  createProject: (name: string) => { createdProjects.push(name); return { id: 'PRJ-FIX39', name }; },
}) as never;
type Res = { message: string; actions?: Array<{ action: { kind: string } }>; awaitProjectConcept?: boolean; awaitRabNeeds?: boolean } | null;
function applyResult(r: Res): Res {
  if (!r) return r;
  awaitingConcept = r.awaitProjectConcept === true;
  if (r.awaitRabNeeds === true) awaitingNeeds = true;
  const draft = getLastUniversalDraft();
  if (draft && (r.actions ?? []).some((a) => a.action.kind === 'push-universal')) {
    recordConversationDraft(CONV, { kind: 'universal', draft }, null);
  }
  return r;
}
function turn(msg: string): { via: string; res: Res } {
  if (awaitingConcept) {
    const r = (tryContinueProjectContext(msg, null) ?? tryContinueUniversalContext(msg, null, CONV)) as Res;
    if (r) return { via: 'intake', res: applyResult(r) };
    awaitingConcept = false;
  }
  const convDraft = getConversationDraft(CONV, null);
  const composed = tryComposedDraftContinuation(msg, null, CONV, convDraft?.kind === 'universal' ? convDraft.draft : undefined) as Res;
  if (composed) return { via: 'composed-continuation', res: applyResult(composed) };
  if (awaitingNeeds) {
    awaitingNeeds = false;
    if (looksLikeNeedsAnswer(msg)) return { via: 'needs-answer', res: applyResult(continueRabNeeds(msg, null, CONV) as Res) };
  }
  if (hasActiveRabNeeds(null, CONV)) {
    const fin = continueRabFinalize(msg, null, CONV) as Res;
    if (fin) return { via: 'finalize', res: applyResult(fin) };
    if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) return { via: 'needs-refine', res: applyResult(continueRabNeeds(msg, null, CONV) as Res) };
  }
  const routed = routeIntent(msg);
  return { via: `route:${routed.intent}`, res: applyResult(executeIntent(routed.intent, routed.param, ctxFor(msg)) as Res) };
}

const MSGS = [
  MSG1,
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
const DUMP_MARKS = ['Hasil cocok sebagian', 'kata kunci', 'Persempit dengan nama pekerjaan', 'STP / IPAL', 'Sumber koefisien:', 'Tidak ditemukan penyiapan', 'Mohon sebutkan kota'];
const turns = MSGS.map((t) => turn(t));

check('R1 giliran 1: konfirmasi proyek nama benar + ringkasan RAB tersemai', () => {
  const m = turns[0].res?.message ?? '';
  assert(m.includes('perumahan Permata Aselole Resident'), m.slice(0, 300));
  assert(!/maksimal 120/.test(m), 'nama masih ditolak');
  assert(/10 unit identik/.test(m), `ringkasan klaster hilang: ${m.slice(0, 400)}`);
});
check('R2 tidak ada giliran jatuh UNKNOWN / dump / tuntutan lokasi', () => {
  turns.forEach((t, i) => {
    assert(t.via !== 'route:UNKNOWN', `giliran ${i + 1} UNKNOWN`);
    const m = t.res?.message ?? '';
    for (const mark of DUMP_MARKS) assert(!m.includes(mark), `giliran ${i + 1} mengandung "${mark}"`);
  });
});
check('R3 draft komposisi terbentuk: 39 item, 0 tanpa harga', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft!.parts[0].template.id}`);
  const items = draft!.parts[0].generation.items;
  assert(items.length === 39, `items: ${items.length}`);
  const unpriced = items.filter((i) => i.unitPrice == null || i.priceStatus === 'PRICE_UNRESOLVED');
  assert(unpriced.length === 0, `unpriced: ${unpriced.length}`);
});
check('R4 golden Aselole persis: per unit Rp259.206.659 × 10 = Rp2.592.066.595', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].evaluatedParams.unit_count === 10, `unit_count: ${draft!.parts[0].evaluatedParams.unit_count}`);
  assert(draft!.spec.landAreaM2 === 120, `lahan: ${draft!.spec.landAreaM2}`);
  assert(Math.abs((draft!.spec.areaM2 ?? 0) - 85.5) < 0.01, `luas per unit: ${draft!.spec.areaM2}`);
  const lastMsg = turns[turns.length - 1].res?.message ?? '';
  assert(lastMsg.includes('Rp259.206.659'), `per unit hilang: ${lastMsg.slice(0, 300)}`);
  assert(lastMsg.includes('Rp2.592.066.595'), `klaster hilang: ${lastMsg.slice(0, 300)}`);
  const dinding = draft!.parts[0].generation.items.find((i) => /dinding bata ringan/i.test(i.description ?? i.name ?? ''));
  assert(dinding != null && Math.abs((dinding!.volume ?? 0) - 1678.9) < 1, `volume dinding: ${dinding?.volume}`);
});
check('R5 CREATE_PROJECT tanpa RAB tidak menempel ringkasan (gabungan hanya bila ada RAB)', () => {
  clearUniversalContext();
  clearProjectContext();
  const routed = routeIntent('buat proyek Rumah Impian');
  assert(routed.intent === 'CREATE_PROJECT', `intent: ${routed.intent}`);
  const res = executeIntent(routed.intent, routed.param, ctxFor('buat proyek Rumah Impian')) as Res;
  assert(res != null && !/ringkasan kebutuhan/.test(res.message), res?.message.slice(0, 300));
});

console.log(`\nfix39AseloleFlow: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(` - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
