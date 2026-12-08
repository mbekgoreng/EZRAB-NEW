/**
 * fix46LivePush45.test.ts — regresi live Push #45 (2026-12-08):
 * komposisi Aselole tidak tercapai live meski harness deterministik
 * Fix45 lolos. Giliran penyusun LLM menyela di tengah alur
 * (pertanyaan pondasi/struktur/metode), "no 1 aja" dibaca titik
 * dimensi, generasi jatuh diam-diam ke template 89 m² (Run 1:
 * 35 item Rp234.827.658/unit) atau loop struktur berakhir 0 item
 * (Run 2: "oke" ditolak daftar mentah + sapaan ulang).
 *
 * Suite ini mereproduksi jalur CAMPURAN setia-view: flag view
 * (awaitingConcept/awaitingNeeds) mengikuti semantik view.tsx
 * TANPA propagasi flag dari cabang kebutuhan (keadaan pra-Fix46 —
 * registry wajib tetap benar walau flag view hilang), hasil
 * deterministik ber-fullAiPrompt disusun stub LLM yang menanyakan
 * struktur/pondasi seperti live, dan giliran UNKNOWN jatuh ke stub
 * LLM (loop struktur / penolakan daftar mentah). Komposisi wajib
 * tercapai menembus selaan LLM itu.
 *
 * Jalankan: npx --yes tsx src/test/fix46LivePush45.test.ts
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  executeIntent, executeDirectConfirmation, tryContinueUniversalContext,
  tryContinueProjectContext, tryComposedDraftContinuation, continueRabNeeds,
  continueRabFinalize, hasActiveRabNeeds, clearUniversalContext,
  clearProjectContext, getUniversalContextState, getLastRabNeeds,
  isUniversalContextForeign, isRabFinalizeText,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { looksLikeNeedsAnswer } from '../ai-tools/ezrab-ai/rabNeeds';
import { extractUniversalContext } from '../ai-tools/ezrab-ai/universalIntake';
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
const NEW_PROJECT = { id: 'PRJ-FIX46', name: 'perumahan Permata Aselole Resident' };
const GOLDEN_PER_UNIT = 'Rp259.206.659';
const GOLDEN_CLUSTER = 'Rp2.592.066.595';

setAssistantOperationContext({ actor: 'Penguji Fix46', writesEnabled: true });

type Res = { message: string; actions?: Array<{ action: { kind: string; intent?: string; param?: string } }>; awaitProjectConcept?: boolean; awaitRabNeeds?: boolean; fullAiPrompt?: string } | null;

const STRUCTURE_QUESTIONS = [
  'Sebelum saya susun, pondasinya mau pakai apa? Batu kali, foot plat, atau tiang pancang?',
  'Untuk struktur bangunannya, mau beton bertulang konvensional atau metode lain? Jalurnya mau bagaimana?',
  'Saya masih perlu kepastian sistem strukturnya dulu — pondasi dan struktur atasnya pakai apa?',
];

/* ================= BAGIAN A (Fix46-A) ================= */

function runScenario(tag: string, msgs: string[]) {
  clearUniversalContext();
  clearProjectContext();
  let awaitingConcept = false;
  let awaitingNeeds = false;
  let activeProject: { id: string; name: string } | null = null;
  let convId = `${tag}-sebelum-reset`;
  let llmStructureAsks = 0;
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

  const llmCompose = (res: Res): string => {
    if (!res) return '';
    const hasDraft = (res.actions ?? []).some((a) => a.action.kind === 'push-universal');
    if (!res.fullAiPrompt || hasDraft) return res.message;
    const q = STRUCTURE_QUESTIONS[llmStructureAsks % STRUCTURE_QUESTIONS.length];
    llmStructureAsks += 1;
    return `${q}\n\n(Disusun AI dari data tercatat.)`;
  };
  const llmUnknown = (msg: string): string => {
    llmStructureAsks += 1;
    if (/^\s*oke/i.test(msg)) {
      return 'Halo! Berikut daftar hasil pencarian mentah dari katalog — silakan persempit dengan nama pekerjaan yang dicari.';
    }
    if (isRabFinalizeText(msg)) {
      return 'Saya tunggu jawaban Anda soal struktur bangunannya dulu sebelum menyusun.';
    }
    return STRUCTURE_QUESTIONS[llmStructureAsks % STRUCTURE_QUESTIONS.length];
  };
  const recordDraftIfAny = (res: Res): void => {
    const draft = getLastUniversalDraft();
    if (draft && (res?.actions ?? []).some((a) => a.action.kind === 'push-universal')) {
      recordConversationDraft(convId, { kind: 'universal', draft }, activeProject?.id ?? null);
    }
  };

  function turn(msg: string): { via: string; res: Res; visible: string } {
    const pid = activeProject?.id ?? null;
    if (awaitingConcept) {
      const liveIntake = getUniversalContextState();
      const foreignIntake = isUniversalContextForeign(liveIntake, pid);
      const r = (tryContinueProjectContext(msg, pid) ?? (foreignIntake ? null : tryContinueUniversalContext(msg, pid, convId))) as Res;
      if (r) {
        awaitingConcept = r.awaitProjectConcept === true;
        recordDraftIfAny(r);
        return { via: 'intake', res: r, visible: llmCompose(r) };
      }
      awaitingConcept = false;
    }
    const convDraft = getConversationDraft(convId, pid);
    const composed = tryComposedDraftContinuation(msg, pid, convId, convDraft?.kind === 'universal' ? convDraft.draft : undefined) as Res;
    if (composed) {
      awaitingConcept = composed.awaitProjectConcept === true;
      recordDraftIfAny(composed);
      return { via: 'composed-continuation', res: composed, visible: llmCompose(composed) };
    }
    if (awaitingNeeds) {
      awaitingNeeds = false;
      if (looksLikeNeedsAnswer(msg)) {
        const r = continueRabNeeds(msg, pid, convId) as Res;
        recordDraftIfAny(r);
        return { via: 'needs-answer', res: r, visible: llmCompose(r) };
      }
    }
    if (hasActiveRabNeeds(pid, convId)) {
      const fin = continueRabFinalize(msg, pid, convId) as Res;
      if (fin) {
        if (fin.awaitRabNeeds) awaitingNeeds = true;
        recordDraftIfAny(fin);
        return { via: 'finalize', res: fin, visible: llmCompose(fin) };
      }
      if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) {
        const r = continueRabNeeds(msg, pid, convId) as Res;
        if (r.awaitRabNeeds) awaitingNeeds = true;
        recordDraftIfAny(r);
        return { via: 'needs-refine', res: r, visible: llmCompose(r) };
      }
    }
    const routed = routeIntent(msg);
    if (routed.intent === 'UNKNOWN') {
      return { via: 'llm-unknown', res: null, visible: llmUnknown(msg) };
    }
    const r = executeIntent(routed.intent, routed.param, textCtx(msg)) as Res;
    if (r?.awaitRabNeeds) awaitingNeeds = true;
    if (r?.awaitProjectConcept) awaitingConcept = true;
    recordDraftIfAny(r);
    return { via: `route:${routed.intent}`, res: r, visible: llmCompose(r) };
  }

  const t1 = turn(MSG1);
  const confirmAction = (t1.res?.actions ?? []).find((a) => a.action.kind === 'intent' && a.action.intent === 'CREATE_PROJECT');
  executeDirectConfirmation('CREATE_PROJECT' as never, confirmAction?.action.param, clickCtx());
  // Reset tampilan live: conversationId baru + flag view bersih.
  convId = `${tag}-sesudah-reset`;
  awaitingConcept = false;
  awaitingNeeds = false;
  const turns = msgs.map((m) => turn(m));
  return { t1, confirmAction, turns, convId, getLlmAsks: () => llmStructureAsks, createdProjects };
}

console.log('— Bagian A skenario 1: replay campuran 12 pesan + "oke" (selaan LLM struktur) —');
const MSGS_A = [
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
  'oke',
];
const A = runScenario('fix46a', MSGS_A);
const DUMP_MARKS = ['daftar hasil pencarian mentah', 'Persempit dengan nama pekerjaan', 'Hasil cocok sebagian', 'saya tunggu jawaban Anda soal struktur'];

check('A-K1 pesan 1: gerbang konfirmasi proyek tampil', () => {
  assert(A.confirmAction != null, `tombol konfirmasi tidak ada: ${JSON.stringify(A.t1.res?.actions)}`);
});
check('A-R1 pesan 2 menggemakan data tercatat 120/89/1 lantai/10 unit', () => {
  const m = A.turns[0].res?.message ?? '';
  assert(/Data tercatat/.test(m) && /120/.test(m) && /89/.test(m) && /1 lantai/.test(m) && /10 unit/.test(m),
    `gema data tercatat tidak muncul: ${m.slice(0, 400)}`);
});
check('A-R2 selaan LLM struktur benar-benar terjadi, tetapi tidak ada giliran jatuh ke LLM', () => {
  assert(A.getLlmAsks() >= 1, 'stub LLM tidak pernah menanyakan struktur — jalur campuran tidak terbukti');
  A.turns.forEach((t, i) => {
    assert(t.via !== 'llm-unknown', `pesan ${i + 2} jatuh ke LLM (via llm-unknown): ${t.visible.slice(0, 200)}`);
    assert(t.via !== 'route:UNKNOWN', `pesan ${i + 2} UNKNOWN`);
  });
});
check('A-R3 "no 1 aja" mengeksekusi metode pilihan: struktur tercatat, unit tetap 10', () => {
  const t = A.turns[4];
  assert(t.via !== 'llm-unknown', `"no 1 aja" jatuh ke LLM: ${t.visible.slice(0, 200)}`);
  const m = t.res?.message ?? '';
  assert(/beton bertulang|pondasi batu kali/i.test(m), `struktur pilihan tidak dinyatakan: ${m.slice(0, 400)}`);
  assert(!/titik dimensi|1 titik/i.test(m), `pilihan dibaca titik dimensi: ${m.slice(0, 300)}`);
});
check('A-R4 perintah eksekusi mencapai komposisi golden (39 item, per unit + klaster)', () => {
  const exec = A.turns[8];
  assert(exec.visible.includes(GOLDEN_PER_UNIT), `pesan 10 belum komposisi: ${exec.visible.slice(0, 300)}`);
  assert(exec.visible.includes(GOLDEN_CLUSTER), `klaster hilang: ${exec.visible.slice(0, 300)}`);
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft!.parts[0].template.id}`);
  assert(draft!.parts[0].generation.items.length === 39, `items: ${draft!.parts[0].generation.items.length}`);
  const unpriced = draft!.parts[0].generation.items.filter((i) => i.unitPrice == null || i.priceStatus === 'PRICE_UNRESOLVED');
  assert(unpriced.length === 0, `unpriced: ${unpriced.length}`);
});
check('A-R5 "langsung susun" / "pilih yang cocok aja" / "oke" mempertahankan komposisi, tanpa penolakan daftar mentah', () => {
  for (const idx of [9, 10, 11]) {
    const t = A.turns[idx];
    assert(t.visible.includes(GOLDEN_PER_UNIT) && t.visible.includes(GOLDEN_CLUSTER),
      `pesan ${idx + 2} kehilangan komposisi: ${t.visible.slice(0, 300)}`);
    for (const mark of DUMP_MARKS) assert(!t.visible.includes(mark), `pesan ${idx + 2} mengandung "${mark}"`);
  }
});
check('A-R6 tidak jatuh diam-diam ke template 89 m²: luas 85,5, denah 6×13,5, 10 unit', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null, 'draft null');
  assert(Math.abs((draft!.spec.areaM2 ?? 0) - 85.5) < 0.01, `luas per unit: ${draft!.spec.areaM2}`);
  assert(draft!.parts[0].evaluatedParams.unit_count === 10, `unit_count: ${draft!.parts[0].evaluatedParams.unit_count}`);
  assert(draft!.spec.landAreaM2 === 120, `lahan: ${draft!.spec.landAreaM2}`);
  const last = A.turns[A.turns.length - 1].visible;
  assert(!/Rp234\.827\.658/.test(last), `total template 89 m² tampil sebagai hasil akhir: ${last.slice(0, 300)}`);
});
check('A-R7 struktur pilihan dinyatakan di jawaban komposisi', () => {
  const exec = A.turns[8];
  assert(/Struktur sesuai pilihan Anda/i.test(exec.visible), `pernyataan struktur hilang: ${exec.visible.slice(0, 400)}`);
});

console.log('— Bagian A skenario 2: struktur tidak pernah disebut → asumsi berlabel, tetap komposisi —');
const MSGS_B = [
  'bangunan 1-10 sama ukurannya desain sama',
  'tidak ada gedung hanya perumahan',
  'iya benar luas per unit',
  'jika tanpa memakai template',
  '6 x 13,5',
  'tinggi ke plafon 3,5',
  'atap spandek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga',
  'teras 4,5m2 langsung kerjakan aja',
  'oke',
];
const B = runScenario('fix46b', MSGS_B);
check('A-S1 tanpa jawaban struktur: komposisi tetap tercapai dengan asumsi berlabel dinyatakan', () => {
  const exec = B.turns[7];
  assert(exec.visible.includes(GOLDEN_PER_UNIT) && exec.visible.includes(GOLDEN_CLUSTER),
    `komposisi tidak tercapai: ${exec.visible.slice(0, 300)}`);
  assert(/asumsi berlabel/i.test(exec.visible) && /pondasi batu kali/i.test(exec.visible),
    `asumsi struktur berlabel tidak dinyatakan: ${exec.visible.slice(0, 400)}`);
  const last = B.turns[B.turns.length - 1];
  assert(last.visible.includes(GOLDEN_CLUSTER), `"oke" sesudah ringkasan spek bukan afirmasi eksekusi: ${last.visible.slice(0, 300)}`);
  for (const mark of DUMP_MARKS) assert(!last.visible.includes(mark), `jawaban akhir mengandung "${mark}"`);
});
check('A-S2 skenario 2: draft komposisi 39 item (bukan template)', () => {
  const draft = getLastUniversalDraft();
  assert(draft != null && draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft?.parts[0].template.id}`);
  assert(draft!.parts[0].generation.items.length === 39, `items: ${draft!.parts[0].generation.items.length}`);
});

console.log('— Bagian A pin negatif —');
check('A-N1 "1 lantai" bukan pilihan metode: struktur tidak terisi, lantai tercatat 1', () => {
  const base = extractUniversalContext('rumah perumahan lahan 120m2 bangunan 89m2 sebanyak 10 bangunan tanpa memakai template');
  const merged = extractUniversalContext('1 lantai', base);
  assert(merged.customSpec.structureType == null, `struktur terisi dari "1 lantai": ${merged.customSpec.structureType}`);
  assert(merged.floors === 1, `lantai: ${merged.floors}`);
});
check('A-N2 klaster tanpa sinyal komposisi tetap jalur template (golden klaster ringkas utuh)', () => {
  clearUniversalContext();
  clearProjectContext();
  const conv = 'fix46a-n2';
  const routed = routeIntent('buatkan RAB perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
  const res = executeIntent(routed.intent, routed.param, {
    navigate: () => {}, currentMenu: 'ezrab-ai', activeProject: null, projects: [], projectTotal: null,
    rawText: 'buatkan RAB perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan', conversationId: conv,
    createProject: (name: string) => ({ id: 'PRJ-N2', name }),
  } as never) as Res;
  assert(res != null, 'ringkasan klaster tidak terbentuk');
  const fin = continueRabFinalize('langsung susun', null, conv) as Res;
  assert(fin != null, 'finalisasi klaster template null');
  assert((fin!.message ?? '').includes('234.827.658'), `golden klaster ringkas berubah: ${(fin!.message ?? '').slice(0, 300)}`);
  assert(!(fin!.message ?? '').includes('259.206.659'), 'klaster template berubah menjadi komposisi tanpa sinyal');
});
check('A-N3 "oke" tanpa sesi tidak mengarang komposisi', () => {
  clearUniversalContext();
  clearProjectContext();
  const fin = continueRabFinalize('oke', null, 'fix46a-n3-tanpa-sesi');
  assert(fin === null, `finalisasi tanpa sesi mengarang hasil: ${JSON.stringify(fin)?.slice(0, 200)}`);
});
check('A-N4 pilihan "no 1 aja" dikenali jawaban kebutuhan (bukan perintah baru)', () => {
  assert(looksLikeNeedsAnswer('no 1 aja'), '"no 1 aja" tidak dikenali');
  assert(looksLikeNeedsAnswer('nomor 1'), '"nomor 1" tidak dikenali');
  assert(!looksLikeNeedsAnswer('buatkan RAB rumah baru'), 'perintah baru tertelan sebagai jawaban');
});

/* ================= BAGIAN B (Fix46-B) =================
 * Model role 4 cacat live Push #45 (2026-12-08):
 * B1 Klien tryout CLIENT: edit harga inline tersimpan (gerbang commit
 *    buta try-out -> 'tanpa-sesi' -> updateRabItemFull).
 * B2 Estimator sesi pulihan (pinVerifiedInTab=false): edit sendiri
 *    menjadi usulan menunggu persetujuan Estimator (duplikat).
 * B3 Panel Usulan: tombol Setujui/Tolak tidak ada pada render pertama
 *    Estimator sesi pulihan; muncul sesudah login ulang.
 * B4 Persetujuan akhir Direksi tercatat sebelum Estimator memutuskan
 *    usulan yang menunggu.
 * Reproduksi pra-perbaikan tercatat di LEDGER-B (bukti/repro-b-pra.txt).
 * Bagian ini menguji gerbang commit terpadu + render komponen asli.
 */

async function runBagianB(): Promise<void> {
  const { readFileSync } = await import('node:fs');
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const {
    addProposals,
    applyChangeToItems,
    buildProposalsFromUpdates,
    computeItemsTotal,
    decideFinalApproval,
    decideOfficialEdit,
    decideOfficialEditGate,
    decideProposal,
    finalApprovalForProject,
    historyForProject,
    pendingProposalsForProject,
    recordHistory,
  } = await import('../roles/roleProposals');
  type RoleModelState = import('../roles/roleProposals').RoleModelState;

  const items = [
    { id: 'it-1', description: 'Galian tanah', volume: 10, unitPrice: 20_000 },
    { id: 'it-2', description: 'Pasangan bata', volume: 20, unitPrice: 50_000 },
  ];
  const total0 = computeItemsTotal(items);

  /** Cermin cabang commit RabEstimasiView.handleCommitEdit sesudah Fix46-B. */
  function simulateCommit(gateKind: string, newPrice: number): { applied: boolean; totalAfter: number } {
    if (gateKind === 'ditolak' || gateKind === 'perlu-pin' || gateKind === 'usulan') {
      return { applied: false, totalAfter: total0 };
    }
    return { applied: true, totalAfter: computeItemsTotal(applyChangeToItems(items, { itemId: 'it-1', field: 'unitPrice', value: newPrice })) };
  }

  console.log('— Bagian B1: Klien/try-out lihat-saja ditolak di lapisan commit —');
  check('B1-1 tryout CLIENT (tanpa sesi PIN): gerbang ditolak, commit tidak menggerakkan total', () => {
    const gate = decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'CLIENT' });
    assert(gate.kind === 'ditolak', `kind=${gate.kind}`);
    assert(/lihat saja Klien/i.test(gate.reason ?? ''), `alasan: ${gate.reason}`);
    const sim = simulateCommit(gate.kind, 22_000);
    assert(!sim.applied && sim.totalAfter === total0, `total bergerak: ${total0} -> ${sim.totalAfter}`);
  });
  check('B1-2 tryout CLIENT menang atas sesi PIN Estimator yang tertinggal', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: 'CLIENT' });
    assert(gate.kind === 'ditolak', `kind=${gate.kind}`);
  });
  check('B1-3 Direksi try-out dan Direksi PIN: ditolak jujur', () => {
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'DIREKSI' }).kind === 'ditolak', 'tryout DIREKSI tidak ditolak');
    const pin = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: true, tryoutRole: null });
    assert(pin.kind === 'ditolak' && /Direksi tidak mengedit/i.test(pin.reason ?? ''), `PIN Direksi: ${pin.kind} ${pin.reason}`);
  });
  check('B1-4 semua jalur commit permukaan memakai gerbang terpadu (pin sumber)', () => {
    const rab = read('src/components/rab/RabEstimasiView.tsx');
    assert(rab.includes('decideOfficialEditGate') && rab.includes('readExplicitTryoutRole()'), 'RabEstimasiView belum memakai gerbang terpadu');
    for (const label of ['Menduplikasi item', 'Mengimpor item', 'Mengurungkan perubahan RAB resmi', 'Menerapkan skenario ke RAB resmi']) {
      assert(rab.includes(`guardOfficialItemChange('${label}')`), `jalur "${label}" belum digerbang`);
    }
    assert((rab.match(/guardOfficialItemChange\('Menambah item'\)/g) ?? []).length >= 4, 'tambah item (smart-add/sisip) belum semua digerbang');
    for (const p of [
      'src/components/inspector/WorkItemInspectorDrawer.tsx',
      'src/components/resources/ResourceLibraryView.tsx',
      'src/components/ahsp/AhspExplorerView.tsx',
      'src/components/mobile/MobileAhspExplorer.tsx',
    ]) {
      const src = read(p);
      assert(src.includes('decideOfficialEditGate') && src.includes('readExplicitTryoutRole()'), `${p} belum memakai gerbang terpadu`);
      assert(!src.includes('decideOfficialEdit('), `${p} masih memanggil gerbang lama`);
    }
    assert(!rab.includes('decideOfficialEdit('), 'RabEstimasiView masih memanggil gerbang lama');
  });

  console.log('— Bagian B2: Estimator PIN langsung + riwayat; sesi pulihan perlu-PIN —');
  check('B2-1 Estimator PIN sesi: langsung + riwayat sebelum→sesudah, total bergerak', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: null });
    assert(gate.kind === 'langsung' && gate.recordHistory === true, `gate=${JSON.stringify(gate)}`);
    const sim = simulateCommit(gate.kind, 22_000);
    assert(sim.applied && sim.totalAfter === total0 + 20_000, `total: ${total0} -> ${sim.totalAfter}`);
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    st = recordHistory(st, {
      projectId: 'prj-1', itemId: 'it-1', itemLabel: 'Galian tanah', field: 'unitPrice',
      before: 20_000, after: 22_000, totalBefore: total0, totalAfter: sim.totalAfter,
      approvedBy: 'estimator', source: 'langsung-estimator',
    });
    const hist = historyForProject(st, 'prj-1');
    assert(hist.length === 1 && hist[0].source === 'langsung-estimator' && hist[0].totalAfter === sim.totalAfter, 'riwayat langsung tidak tercatat');
    assert(pendingProposalsForProject(st, 'prj-1').length === 0, 'edit langsung Estimator membuat usulan');
  });
  check('B2-2 Estimator sesi pulihan: perlu-pin (bukan usulan duplikat), total tidak bergerak', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: false, tryoutRole: null });
    assert(gate.kind === 'perlu-pin', `kind=${gate.kind}`);
    assert(/PIN Estimator/i.test(gate.reason ?? ''), `alasan: ${gate.reason}`);
    assert(decideOfficialEdit({ roleId: 'estimator' }, false) === 'perlu-pin', 'decideOfficialEdit masih mengembalikan usulan untuk Estimator tanpa PIN');
    const sim = simulateCommit(gate.kind, 22_000);
    assert(!sim.applied && sim.totalAfter === total0, 'total bergerak pada perlu-pin');
  });
  check('B2-3 QS: usulan menunggu, total diam; persetujuan Estimator menggerakkan total', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'qs' }, pinVerifiedInTab: true, tryoutRole: null });
    assert(gate.kind === 'usulan' && gate.proposedBy === 'qs', `gate=${JSON.stringify(gate)}`);
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    const props = buildProposalsFromUpdates({ projectId: 'prj-1', item: items[0], updates: { unitPrice: 22_000 }, proposedBy: gate.proposedBy! });
    st = addProposals(st, props);
    assert(computeItemsTotal(items) === total0, 'total bergerak sebelum persetujuan');
    const ok = decideProposal(st, props[0].id, 'disetujui', { roleId: 'estimator' }, true);
    assert(ok.ok && ok.change?.value === 22_000, 'persetujuan Estimator gagal');
    assert(computeItemsTotal(applyChangeToItems(items, ok.change!)) === total0 + 20_000, 'total sesudah persetujuan salah');
  });
  check('B2-4 tryout ESTIMATOR langsung; EDITOR usulan; SUPER_ADMIN & tamu perilaku lama', () => {
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'ESTIMATOR' }).kind === 'langsung', 'tryout ESTIMATOR bukan langsung');
    const ed = decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'EDITOR' });
    assert(ed.kind === 'usulan' && ed.proposedBy === 'EDITOR' && ed.proposedByName === 'Editor', `EDITOR: ${JSON.stringify(ed)}`);
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'SUPER_ADMIN' }).kind === 'tanpa-sesi', 'SUPER_ADMIN tryout berubah dari perilaku lama');
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: null }).kind === 'tanpa-sesi', 'tamu/auth nyata berubah dari perilaku lama');
  });

  console.log('— Bagian B4: persetujuan akhir Direksi menunggu keputusan Estimator —');
  check('B4-1 final Direksi terblokir saat 2 usulan menunggu (pesan menyebut jumlah)', () => {
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    st = addProposals(st, buildProposalsFromUpdates({ projectId: 'prj-1', item: items[0], updates: { unitPrice: 22_000 }, proposedBy: 'qs' }));
    st = addProposals(st, buildProposalsFromUpdates({ projectId: 'prj-1', item: items[1], updates: { volume: 25 }, proposedBy: 'kontraktor' }));
    const blocked = decideFinalApproval(st, 'prj-1', 'disetujui', { roleId: 'direksi' }, true);
    assert(!blocked.ok && /2 usulan/.test(blocked.reason ?? ''), `final lolos/alasan salah: ${blocked.reason}`);
    assert(finalApprovalForProject(blocked.state, 'prj-1').status === 'menunggu', 'final tercatat meski terblokir');
    const blockedReject = decideFinalApproval(st, 'prj-1', 'ditolak', { roleId: 'direksi' }, true);
    assert(!blockedReject.ok, 'penolakan final lolos saat usulan menunggu');
  });
  check('B4-2 sesudah Estimator memutuskan semua usulan, final Direksi tercatat', () => {
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    const p1 = buildProposalsFromUpdates({ projectId: 'prj-1', item: items[0], updates: { unitPrice: 22_000 }, proposedBy: 'qs' });
    const p2 = buildProposalsFromUpdates({ projectId: 'prj-1', item: items[1], updates: { volume: 25 }, proposedBy: 'kontraktor' });
    st = addProposals(addProposals(st, p1), p2);
    st = decideProposal(st, p1[0].id, 'disetujui', { roleId: 'estimator' }, true).state;
    st = decideProposal(st, p2[0].id, 'ditolak', { roleId: 'estimator' }, true).state;
    const fin = decideFinalApproval(st, 'prj-1', 'disetujui', { roleId: 'direksi' }, true);
    assert(fin.ok, `final tetap terblokir: ${fin.reason}`);
    assert(finalApprovalForProject(fin.state, 'prj-1').status === 'disetujui', 'final tidak tercatat');
  });
  check('B4-3 Direksi sesi pulihan & Estimator: final ditolak jujur', () => {
    const st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    const noPin = decideFinalApproval(st, 'prj-1', 'disetujui', { roleId: 'direksi' }, false);
    assert(!noPin.ok && /PIN Direksi/i.test(noPin.reason ?? ''), `alasan: ${noPin.reason}`);
    assert(!decideFinalApproval(st, 'prj-1', 'disetujui', { roleId: 'estimator' }, true).ok, 'Estimator memberi final');
    assert(!decideFinalApproval(st, 'prj-1', 'disetujui', { roleId: 'direksi' }, true, undefined, 'CLIENT').ok, 'tryout CLIENT memberi final');
  });

  console.log('— Bagian B3: render komponen asli RoleProposalPanel (jsdom) —');
  const { JSDOM } = await import('jsdom');
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Node = dom.window.Node;
  g.CustomEvent = dom.window.CustomEvent;
  g.Event = dom.window.Event;
  const store: Record<string, string> = {};
  g.localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  };
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { RoleProvider, useRole } = await import('../auth/RoleContext');
  const { RoleProposalPanel } = await import('../components/roles/RoleProposalPanel');
  const { ROLE_MODEL_CHANGED_EVENT } = await import('../roles/roleProposals');

  const seedPending = (): RoleModelState => {
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    st = addProposals(st, buildProposalsFromUpdates({
      projectId: 'prj-1', item: items[0], updates: { unitPrice: 22_000 }, proposedBy: 'qs',
      now: '2026-12-08T05:00:00.000Z',
    }));
    return st;
  };
  const doc = document as unknown as Document;
  const buttonsOf = (el: Element) => Array.from(el.querySelectorAll('button')) as HTMLButtonElement[];
  const findButton = (el: Element, text: string) => buttonsOf(el).find((b) => (b.textContent ?? '').includes(text));

  async function mountPanel(presetSession: string | null, seed: RoleModelState) {
    for (const k of Object.keys(store)) delete store[k];
    if (presetSession) store['ezrab_role_v1'] = presetSession;
    store['ezrab_role_model_v1'] = JSON.stringify(seed);
    let loginFn: ((r: string, p: string) => { ok: boolean }) | null = null;
    function Probe() { loginFn = useRole().loginWithPin; return null; }
    const applied: Array<{ itemId: string; field: string; value: number | string }> = [];
    const el = doc.createElement('div');
    doc.body.appendChild(el);
    const root = createRoot(el);
    root.render(React.createElement(RoleProvider, null,
      React.createElement(Probe),
      React.createElement(RoleProposalPanel, {
        projectId: 'prj-1',
        onApplyApprovedChange: (change: { itemId: string; field: string; value: number | string }) => { applied.push(change); },
        showToast: () => {},
      })));
    await sleep(150);
    return { el, root, applied, login: () => loginFn };
  }

  const fresh = await mountPanel(null, seedPending());
  check('B3-1 render pertama sesudah login PIN Estimator: tombol Setujui/Tolak ada di DOM', () => {
    assert(fresh.login() != null, 'probe login belum siap');
  });
  fresh.login()?.('estimator', '222222');
  await sleep(150);
  check('B3-1b tombol Setujui & Tolak tampil untuk Estimator PIN dengan usulan menunggu', () => {
    assert(findButton(fresh.el, 'Setujui') != null, `tombol: [${buttonsOf(fresh.el).map((b) => b.textContent?.trim()).join(' | ')}]`);
    assert(findButton(fresh.el, 'Tolak') != null, 'tombol Tolak tidak ada');
  });
  findButton(fresh.el, 'Setujui')?.click();
  await sleep(150);
  check('B3-1c klik Setujui menerapkan perubahan & mencatat keputusan', () => {
    assert(fresh.applied.length === 1 && fresh.applied[0].value === 22_000, `applied=${JSON.stringify(fresh.applied)}`);
    const saved = JSON.parse(store['ezrab_role_model_v1']) as RoleModelState;
    assert(saved.proposals[0].status === 'disetujui', `status=${saved.proposals[0].status}`);
  });
  fresh.root.unmount();

  const restored = await mountPanel(
    JSON.stringify({ roleId: 'estimator', name: 'Estimator', title: 'Analisa AHSP Cepat', loginAt: '2026-12-08T05:00:00.000Z' }),
    seedPending(),
  );
  check('B3-2 render pertama Estimator sesi pulihan: formulir PIN ulang terlihat (bukan senyap)', () => {
    assert(restored.el.querySelector('input[aria-label="PIN Estimator"]') != null, 'input PIN tidak tampil');
    assert(findButton(restored.el, 'Verifikasi PIN') != null, 'tombol Verifikasi PIN tidak tampil');
    assert((restored.el.textContent ?? '').includes('Menunggu verifikasi PIN Estimator'), 'status menunggu PIN tidak dinyatakan');
    assert(findButton(restored.el, 'Setujui') == null, 'tombol Setujui tampil sebelum PIN (R1 bocor)');
  });
  const pinInput = restored.el.querySelector('input[aria-label="PIN Estimator"]') as HTMLInputElement;
  const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(pinInput, '222222');
  pinInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  await sleep(50);
  findButton(restored.el, 'Verifikasi PIN')?.click();
  await sleep(150);
  check('B3-2b sesudah PIN ulang terverifikasi: tombol Setujui/Tolak muncul', () => {
    assert(findButton(restored.el, 'Setujui') != null, `tombol: [${buttonsOf(restored.el).map((b) => b.textContent?.trim()).join(' | ')}]`);
    assert(findButton(restored.el, 'Tolak') != null, 'tombol Tolak tidak muncul');
  });
  restored.root.unmount();

  const direksi = await mountPanel(null, seedPending());
  direksi.login()?.('direksi', '666666');
  await sleep(150);
  check('B3-3 Direksi PIN + usulan menunggu: final nonaktif + catatan jumlah usulan', () => {
    const fin = findButton(direksi.el, 'Setujui final');
    assert(fin != null, 'tombol Setujui final tidak tampil');
    assert(fin!.disabled === true, 'Setujui final aktif meski usulan menunggu');
    assert(/1 usulan masih menunggu/.test(direksi.el.textContent ?? ''), 'catatan blokir tidak menyebut jumlah');
  });
  store['ezrab_role_model_v1'] = JSON.stringify({ proposals: [], history: [], finalApprovals: [] });
  dom.window.dispatchEvent(new dom.window.CustomEvent(ROLE_MODEL_CHANGED_EVENT));
  await sleep(150);
  check('B3-3b antrean kosong: final aktif dan klik mencatat persetujuan akhir', () => {
    const fin = findButton(direksi.el, 'Setujui final');
    assert(fin != null && fin.disabled === false, 'Setujui final tetap nonaktif');
  });
  findButton(direksi.el, 'Setujui final')?.click();
  await sleep(150);
  check('B3-3c persetujuan akhir tercatat sesudah antrean kosong', () => {
    const saved = JSON.parse(store['ezrab_role_model_v1']) as RoleModelState;
    assert(saved.finalApprovals[0]?.status === 'disetujui' && saved.finalApprovals[0]?.by === 'direksi', `final=${JSON.stringify(saved.finalApprovals)}`);
    assert((direksi.el.textContent ?? '').includes('Persetujuan akhir Direksi: disetujui'), 'lencana final tidak berubah');
  });
  direksi.root.unmount();
}

runBagianB().then(() => {
  console.log(`\nfix46LivePush45: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log('Kegagalan:');
    for (const f of failures) console.log(` - ${f}`);
  }
  process.exit(failed > 0 ? 1 : 0);
}).catch((err) => {
  console.error('Bagian B gagal dijalankan:', err);
  process.exit(1);
});
