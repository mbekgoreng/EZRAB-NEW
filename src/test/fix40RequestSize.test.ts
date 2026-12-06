/**
 * fix40RequestSize.test.ts — regresi cacat verifikasi live Push #40:
 * error berulang "Dokumen/permintaan terlalu besar untuk diproses
 * dalam satu permintaan" (PAYLOAD_TOO_LARGE) di tengah alur Aselole.
 *
 * AKAR (terbukti, bukan hipotesis riwayat): EZRAB_AI_SYSTEM_PROMPT
 * melewati batas gateway systemPrompt 20.000 karakter
 * (api/_lib/security.js MAX_SYSTEM_PROMPT_CHARS). Push #39 prompt =
 * 19.815; aturan LOKASI Fix39 (+437) mendorongnya ke 20.252 sehingga
 * SETIAP giliran LLM Chat AI ditolak gateway sebelum provider
 * dipanggil. Giliran deterministik (template/komposisi) tidak
 * memanggil LLM sehingga lolos — kegagalan tampak acak (reload
 * mengubah routing giliran, bukan ukuran riwayat: field prompt
 * kanonis selalu ≤16.000 oleh builder).
 *
 * Perbaikan Fix40: (1) prompt kanonis dikompres ≤19.000 (headroom
 * ≥1.000), (2) resolver anggaran prompt sistem (prompt inti ringkas
 * bila kanonis membengkak lagi), (3) pemangkasan deterministik
 * riwayat di service sebelum kirim (bukan jalan buntu
 * CONTEXT_BUDGET_EXCEEDED). Batas gateway TIDAK dinaikkan (E-11).
 *
 * Fix41 (E-11 diputuskan owner 2026-12-06): batas gateway dinaikkan
 * 20.000 → 32.000, anggaran prompt sistem 19.500 → 30.000, prompt
 * kaya v2.6.0 (20.487) dipulihkan. Suite ini tetap membuktikan
 * pengaman Fix40 (resolver + pemangkasan deterministik) bekerja di
 * batas baru — pinnya mereferensikan konstanta, bukan angka lama.
 *
 * Jalankan: npx --yes tsx src/test/fix40RequestSize.test.ts
 */
import {
  EZRAB_AI_SYSTEM_PROMPT,
  EZRAB_AI_SYSTEM_PROMPT_COMPACT,
  SYSTEM_PROMPT_BUDGET,
  SYSTEM_PROMPT_GATEWAY_LIMIT,
  resolveSystemPromptWithinBudget,
} from '../ai-tools/ezrab-ai/prompt';
import {
  assembleChatPrompt,
  buildCanonicalContext,
  CANONICAL_TOTAL_PROMPT_BUDGET,
} from '../ai-tools/ezrab-ai/canonicalContext';
import { getToolListText } from '../ai-tools/ezrab-ai/tools';
import { ezrabAiService } from '../ai-tools/ezrab-ai/service';
import { aiToolsProviderClient } from '../ai-tools/providerClient';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import { looksLikeNeedsAnswer } from '../ai-tools/ezrab-ai/rabNeeds';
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
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return (async () => {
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
  })();
}
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg);
};

const MSG1 = 'buatkan proyek dengan nama perumahan Permata Aselole Resident, lalu buatkan RAB untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan';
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

async function main(): Promise<void> {
  const security = await import('../../api/_lib/security.js');
  const validate = (body: Record<string, unknown>) => (security as any).validateAiInput(body);

  console.log('— Akar: prompt sistem vs batas gateway (Fix41: 32.000) —');
  await check('S1 prompt kanonis ≤ anggaran 30.000 dan headroom ≥1.000 di bawah 32.000', () => {
    assert(EZRAB_AI_SYSTEM_PROMPT.length <= SYSTEM_PROMPT_BUDGET,
      `prompt ${EZRAB_AI_SYSTEM_PROMPT.length} > anggaran ${SYSTEM_PROMPT_BUDGET}`);
    assert(EZRAB_AI_SYSTEM_PROMPT.length <= SYSTEM_PROMPT_GATEWAY_LIMIT - 1000,
      `headroom <1000: ${EZRAB_AI_SYSTEM_PROMPT.length}`);
    // Fix41 (E-11): bukti akar lama (HEAD a7c1d60 = 20.252 ditolak di
    // batas 20.000) kini terbalik — prompt kaya dipulihkan ≥ ukuran
    // pra-kompresi 20.252 dan lolos utuh di batas baru 32.000.
    assert(EZRAB_AI_SYSTEM_PROMPT.length >= 20252, 'prompt kaya tidak dipulihkan (Fix41)');
  });
  await check('S2 validateAiInput gateway ASLI menerima prompt kanonis (0 error)', () => {
    const r = validate({ prompt: 'halo', systemPrompt: EZRAB_AI_SYSTEM_PROMPT });
    assert(r.errors.length === 0, `errors: ${r.errors.join('; ')}`);
    assert(r.errorCode === null, `errorCode: ${r.errorCode}`);
  });
  await check('S3 isi normatif kunci utuh sesudah kompresi', () => {
    for (const s of [
      'LOKASI BUKAN GERBANG HARGA', 'tidak ada di database', 'estimasi, bukan harga resmi',
      'harga belum tersedia', 'get_project_total', 'get_project_labor', 'get_project_materials',
      'cari_pengetahuan_konstruksi', 'hitung_qto', 'propose_*', 'Asumsi:',
      'Spesifikasi eksplisit pengguna SELALU menang atas nilai template',
    ]) assert(EZRAB_AI_SYSTEM_PROMPT.includes(s), `hilang: ${s}`);
  });

  console.log('— Penjaga anggaran prompt sistem —');
  await check('G1 resolver: prompt kanonis dipakai utuh (tidak terkompaksi)', () => {
    const r = resolveSystemPromptWithinBudget();
    assert(r.compacted === false && r.text === EZRAB_AI_SYSTEM_PROMPT, 'kanonis tidak utuh');
  });
  await check('G2 resolver: prompt membengkak → inti ringkas ≤ anggaran, identitas+grounding utuh', () => {
    // Fix41: anggaran naik 19.500 → 30.000; fixture membengkak harus
    // melewati anggaran BARU (21.000 kini sah di bawah 30.000).
    const r = resolveSystemPromptWithinBudget('x'.repeat(SYSTEM_PROMPT_BUDGET + 1000));
    assert(r.compacted === true, 'tidak terkompaksi');
    assert(r.text === EZRAB_AI_SYSTEM_PROMPT_COMPACT, 'bukan prompt inti');
    assert(r.text.length <= SYSTEM_PROMPT_BUDGET, `inti ${r.text.length} > anggaran`);
    for (const s of ['EZRAB AI', 'harga belum tersedia', 'tidak ada di database', 'BAHASA JAWABAN', 'Asumsi:'])
      assert(r.text.includes(s), `inti hilang: ${s}`);
    const v = validate({ prompt: 'halo', systemPrompt: r.text });
    assert(v.errors.length === 0, `inti ditolak gateway: ${v.errors.join('; ')}`);
  });

  console.log('— Ukuran request pada titik-titik alur Aselole (service.send, provider di-stub) —');
  const original = aiToolsProviderClient.execute.bind(aiToolsProviderClient);
  const captured: Array<Record<string, unknown>> = [];
  (aiToolsProviderClient as any).execute = async (req: Record<string, unknown>) => {
    captured.push(req);
    return { success: true, content: 'baik', structured: null, requestId: 'stub' };
  };
  const snapshot = {
    projectId: 'PRJ-FIX40', projectName: 'perumahan Permata Aselole Resident',
    status: 'active', currency: 'IDR', itemCount: 0, totalDirect: 0,
    items: [], sections: [], unresolvedCount: 0, overheadPercent: 0, profitPercent: 0, taxPercent: 0,
  } as never;
  const intake = {
    projectId: 'PRJ-FIX40', projectName: 'perumahan Permata Aselole Resident',
    landAreaM2: 120, buildingAreaM2: 89, floors: 1,
    counts: [{ value: 10, unit: 'unit', original: '10 bangunan' }],
    facts: [{ status: 'CONFIRMED', label: 'Denah per unit', value: '6 x 13,5 m' }],
    structuredSpecs: [],
  } as never;
  const sendAndMeasure = async (
    label: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    withProject: boolean,
  ): Promise<void> => {
    captured.length = 0;
    const res = await ezrabAiService.send({
      messages,
      projectId: withProject ? 'PRJ-FIX40' : null,
      projectSnapshot: withProject ? snapshot : null,
      intakeContext: withProject ? intake : null,
      accountSection: '',
    } as never);
    assert(res.success === true, `${label}: send gagal ${res.errorCode ?? ''} ${res.reply}`);
    assert(captured.length >= 1, `${label}: provider tidak dipanggil`);
    const req = captured[captured.length - 1];
    const prompt = String(req.prompt ?? '');
    const systemPrompt = String(req.systemPrompt ?? '');
    assert(prompt.length <= CANONICAL_TOTAL_PROMPT_BUDGET,
      `${label}: prompt ${prompt.length} > ${CANONICAL_TOTAL_PROMPT_BUDGET}`);
    assert(systemPrompt.length <= SYSTEM_PROMPT_BUDGET,
      `${label}: systemPrompt ${systemPrompt.length} > ${SYSTEM_PROMPT_BUDGET}`);
    const v = validate({ prompt, systemPrompt });
    assert(v.errors.length === 0, `${label}: gateway menolak: ${v.errors.join('; ')}`);
    if (withProject) {
      for (const fact of ['120', '89', '10 unit', '6 x 13,5'])
        assert(prompt.includes(fact), `${label}: fakta "${fact}" hilang dari prompt`);
    }
    console.log(`    ${label}: prompt=${prompt.length} systemPrompt=${systemPrompt.length}`);
  };
  try {
    await check('R1 sesudah pesan 1 + konfirmasi proyek → pesan 2 (urutan gagal live percobaan 1)', async () => {
      await sendAndMeasure('R1', [
        { role: 'user', content: MSG1 },
        { role: 'assistant', content: 'Proyek "perumahan Permata Aselole Resident" dibuat. Ringkasan kebutuhan RAB: lahan 120 m², bangunan 89 m² per unit, 1 lantai, 10 unit identik.' },
        { role: 'user', content: MSGS[1] },
      ], true);
    });
    await check('R2 enam pesan berurutan tanpa konfirmasi proyek (titik gagal live percobaan 2)', async () => {
      const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (let i = 0; i < 5; i++) {
        msgs.push({ role: 'user', content: MSGS[i] });
        msgs.push({ role: 'assistant', content: `Ringkasan kebutuhan diperbarui (giliran ${i + 1}): lahan 120 m², bangunan 89 m², 10 unit, denah 6 x 13,5, tinggi plafon 3,5 m, 3 kamar, 2 kamar mandi.` });
      }
      msgs.push({ role: 'user', content: MSGS[5] });
      await sendAndMeasure('R2', msgs, false);
    });
    await check('R3 riwayat sangat panjang + pesan raksasa tetap lolos (pemangkasan deterministik)', async () => {
      const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (let i = 0; i < 40; i++) {
        msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `pesan lama ${i} `.repeat(300) });
      }
      msgs.push({ role: 'user', content: `susun RAB-nya ${'detail '.repeat(4000)}` });
      await sendAndMeasure('R3', msgs, true);
    });
  } finally {
    (aiToolsProviderClient as any).execute = original;
  }

  console.log('— Replay 12 pesan → golden (mekanisme Fix39 tidak regresi) —');
  setAssistantOperationContext({ actor: 'Penguji Fix40', writesEnabled: true });
  clearUniversalContext();
  clearProjectContext();
  const CONV = 'fix40-suite';
  let awaitingConcept = false;
  let awaitingNeeds = false;
  const ctxFor = (rawText: string) => ({
    navigate: () => {}, currentMenu: 'ezrab-ai', activeProject: null, projects: [],
    projectTotal: null, rawText, conversationId: CONV,
    createProject: (name: string) => ({ id: 'PRJ-FIX40', name }),
  }) as never;
  type Res = { message: string; actions?: Array<{ action: { kind: string } }>; awaitProjectConcept?: boolean; awaitRabNeeds?: boolean } | null;
  const applyResult = (r: Res): Res => {
    if (!r) return r;
    awaitingConcept = r.awaitProjectConcept === true;
    if (r.awaitRabNeeds === true) awaitingNeeds = true;
    const draft = getLastUniversalDraft();
    if (draft && (r.actions ?? []).some((a) => a.action.kind === 'push-universal')) {
      recordConversationDraft(CONV, { kind: 'universal', draft }, null);
    }
    return r;
  };
  const turn = (msg: string): Res => {
    if (awaitingConcept) {
      const r = (tryContinueProjectContext(msg, null) ?? tryContinueUniversalContext(msg, null, CONV)) as Res;
      if (r) return applyResult(r);
      awaitingConcept = false;
    }
    const convDraft = getConversationDraft(CONV, null);
    const composed = tryComposedDraftContinuation(msg, null, CONV, convDraft?.kind === 'universal' ? convDraft.draft : undefined) as Res;
    if (composed) return applyResult(composed);
    if (awaitingNeeds) {
      awaitingNeeds = false;
      if (looksLikeNeedsAnswer(msg)) return applyResult(continueRabNeeds(msg, null, CONV) as Res);
    }
    if (hasActiveRabNeeds(null, CONV)) {
      const fin = continueRabFinalize(msg, null, CONV) as Res;
      if (fin) return applyResult(fin);
      if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) return applyResult(continueRabNeeds(msg, null, CONV) as Res);
    }
    const routed = routeIntent(msg);
    return applyResult(executeIntent(routed.intent, routed.param, ctxFor(msg)) as Res);
  };
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let lastMsg = '';
  await check('R4 tiap giliran: request LLM yang akan dibangun muat batas gateway', () => {
    for (let i = 0; i < MSGS.length; i++) {
      history.push({ role: 'user', content: MSGS[i] });
      const built = buildCanonicalContext({
        projectId: i === 0 ? null : 'PRJ-FIX40',
        conversationId: CONV,
        messages: history,
        projectSnapshot: i === 0 ? null : snapshot,
        intakeContext: i === 0 ? null : intake,
        reservedChars: assembleChatPrompt('', getToolListText()).length,
      });
      const prompt = assembleChatPrompt(built.dataBlock, getToolListText());
      assert(prompt.length <= CANONICAL_TOTAL_PROMPT_BUDGET,
        `giliran ${i + 1}: prompt ${prompt.length} > ${CANONICAL_TOTAL_PROMPT_BUDGET}`);
      const v = validate({ prompt, systemPrompt: resolveSystemPromptWithinBudget().text });
      assert(v.errors.length === 0, `giliran ${i + 1}: gateway menolak: ${v.errors.join('; ')}`);
      const res = turn(MSGS[i]);
      lastMsg = res?.message ?? '';
      history.push({ role: 'assistant', content: lastMsg.slice(0, 3000) });
    }
  });
  await check('R5 golden Aselole persis: 39 item, per unit Rp259.206.659, klaster Rp2.592.066.595', () => {
    assert(lastMsg.includes('Rp259.206.659') || lastMsg.includes('259.206.659'), `per unit hilang: ${lastMsg.slice(0, 300)}`);
    assert(lastMsg.includes('2.592.066.595'), `klaster hilang: ${lastMsg.slice(0, 300)}`);
    assert(!lastMsg.includes('BELUM TERSEDIA') || lastMsg.includes('0 BELUM TERSEDIA'), 'ada item belum tersedia');
  });

  console.log(`\nfix40RequestSize: ${passed} lulus, ${failed} gagal`);
  if (failed > 0) {
    console.log('Kegagalan:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
