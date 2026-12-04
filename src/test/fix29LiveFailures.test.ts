/**
 * fix29LiveFailures.test.ts — reproduksi + penerimaan tiga kegagalan
 * verifikasi live Push #29 (Preview c5eg3pgo9, commit cc047b1,
 * 2026-12-04 17:48):
 *
 *  A5  jalur manual tanpa template berputar di klarifikasi sesudah
 *      draft v1 tersusun: "langsung susun" dijawab pertanyaan baru,
 *      "pilih yang cocok aja" mengulang klarifikasi 6×13,5, dan
 *      spesifikasi lanjutan (plafon 3,5 m, 3KT/2KM, spandek pasir)
 *      tidak pernah menghasilkan draft berangka revisi.
 *  B1  "budget 300jt rumah 2 lantai" tidak pernah menampilkan
 *      advisory Type 36 2 lantai Rp243.115.744 — gerbang kualitas
 *      membandingkan spek dengan draft aktif proyek (1 lantai) dan
 *      menahan jawaban hanya dengan pemberitahuan.
 *  C2  manifes Swasta tidak bernomor di pratinjau funnel + editor
 *      (PDF ekspor benar bernomor).
 *  Minor: brief jalan mencetak "luas 12 m²" (volume memakai
 *      12.000 m²); subtotal per unit klaster dinyatakan dihitung
 *      engine tanpa mencetak angkanya.
 *
 * Harness A5 meniru urutan routing view.tsx (awaitingConcept →
 * kelanjutan draft komposisi → Gate 3 revisi universal → routeIntent)
 * memakai predikat yang sama dengan view — bukan memanggil
 * tryContinueUniversalContext langsung seperti harness penerimaan
 * lama, yang menutupi celah routing ini.
 *
 * Jalankan: npx --yes tsx src/test/fix29LiveFailures.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  executeIntent, tryContinueUniversalContext, getUniversalContextState,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { buildUniversalBriefLines, extractUniversalContext } from '../ai-tools/ezrab-ai/universalIntake';
import {
  getLastUniversalDraft, computeTotals, looksLikeUniversalRevision,
} from '../ai-tools/ezrab-ai/universalRab';
import { looksLikeDraftRevisionRequest, universalRevisionNeedsPlan } from '../ai-tools/ezrab-ai/chatDraftRevision';
import { buildRevisionPreview } from '../ai-tools/ezrab-ai/draftRevision';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  buildQualityGateEvidence, checkResponseQuality,
} from '../ai-tools/ezrab-ai/responseQualityGate';
import {
  computeBudgetAdvisory, formatBudgetAdvisoryMessage, advisoryGateFigures,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import { extractRabNeeds, stripLandPhrases } from '../ai-tools/ezrab-ai/rabNeeds';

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

const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
  conversationId: 'conv-fix29',
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;

type Res = { message: string; awaitProjectConcept?: boolean; actions?: Array<{ action: { kind: string } }> } | null;

/* Simulator routing view.tsx (cabang relevan saja, urutan sama):
 * awaitingConcept → kelanjutan draft komposisi (perbaikan A5) →
 * Gate 3 revisi universal → routeIntent → LLM. */
let awaitingConcept = false;
async function viewTurn(text: string): Promise<{ kind: string; message: string; res?: Res }> {
  if (awaitingConcept) {
    const ctxRes = tryContinueUniversalContext(text, null, 'conv-fix29') as Res;
    if (ctxRes) {
      awaitingConcept = ctxRes.awaitProjectConcept === true;
      return { kind: 'universal-continue', message: ctxRes.message, res: ctxRes };
    }
    awaitingConcept = false;
  }
  // Perbaikan A5: kelanjutan draft komposisi deterministik.
  try {
    const reg = await import('../ai-tools/ezrab-ai/actionRegistry');
    const fn = (reg as Record<string, unknown>).tryComposedDraftContinuation as
      | ((t: string, p: string | null, c: string | null) => Res)
      | undefined;
    if (typeof fn === 'function') {
      const cont = fn(text, null, 'conv-fix29');
      if (cont) {
        awaitingConcept = cont.awaitProjectConcept === true;
        return { kind: 'composed-continuation', message: cont.message, res: cont };
      }
    }
  } catch {
    /* ekspor belum ada — routing lama berlanjut (reproduksi) */
  }
  const draft = getLastUniversalDraft();
  if (draft && (looksLikeUniversalRevision(text) || looksLikeDraftRevisionRequest(text))) {
    if (universalRevisionNeedsPlan(text)) return { kind: 'llm-plan', message: '' };
    const outcome = buildRevisionPreview(draft, text, null);
    if (outcome.kind === 'unrecognized') return { kind: 'llm-plan', message: '' };
    if (outcome.kind === 'clarification' || outcome.kind === 'rejected') {
      return { kind: 'clarification', message: outcome.message };
    }
    return { kind: 'revision-preview', message: '' };
  }
  const routed = routeIntent(text);
  if (routed.localOnly && routed.intent !== 'UNKNOWN') {
    const res = executeIntent(routed.intent, routed.param, ctxFor(text)) as Res;
    if (res?.awaitProjectConcept) awaitingConcept = true;
    return { kind: `intent:${routed.intent}`, message: res?.message ?? '', res };
  }
  return { kind: 'llm', message: '' };
}

const draftTotal = (): number | null => {
  const d = getLastUniversalDraft();
  return d ? computeTotals(d).estimatedTotal : null;
};

clearUniversalContext();
clearProjectContext();

console.log('— A5: jalur manual sesudah draft v1 (routing view) —');
// Giliran 1 live: "buatkan proyek …" melewati gerbang konfirmasi
// perintah proyek di view, proyek dibuat, lalu bagian RAB masuk
// intake universal. Simulator memulai dari intake RAB itu (proyek
// terkonfirmasi) — kegagalan A5 hidup di giliran sesudah draft,
// bukan di gerbang pembuatan proyek.
{
  const res = executeIntent(
    'CREATE_RAB_SUMMARY',
    undefined,
    ctxFor('buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan'),
  ) as Res;
  if (res?.awaitProjectConcept) awaitingConcept = true;
}
await viewTurn('bangunan 1-10 sama ukurannya desain sama');
await viewTurn('semua bangunan 1 lantai');
await viewTurn('tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident');
const v1Turn = await viewTurn('langsung susun');
const v1Total = draftTotal();
await check('A5-0 draft v1 komposisi tersusun dari afirmasi (default berlabel)', () => {
  const d = getLastUniversalDraft();
  assert(d, 'tidak ada draft');
  assert(d!.parts[0]?.template.id === 'CUSTOM-HOUSE-COMPOSITION', `template draft: ${d!.parts[0]?.template.id}`);
  assert(v1Total != null && v1Total > 0, 'total v1 tidak berangka');
});
await check('A5-0b sesudah draft, awaitingConcept mati (kondisi live)', () => {
  assert(awaitingConcept === false, 'awaitingConcept masih true — simulator tidak meniru live');
});

const specTurns: Array<{ text: string; label: string }> = [
  { text: '6 x 13,5', label: 'dimensi' },
  { text: 'no 2 lainnya teras', label: 'teras' },
  { text: 'tinggi 3,5', label: 'tinggi' },
  { text: 'tinggi ke plafon', label: 'plafon' },
  { text: 'atap spanek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga', label: 'atap+ruang' },
  { text: '4,5m2 langsung kerjakan aja', label: 'teras+eksekusi' },
  { text: 'langsung susun', label: 'afirmasi susun' },
  { text: 'pilih yang cocok aja', label: 'afirmasi pilih' },
];
for (const st of specTurns) {
  const out = await viewTurn(st.text);
  await check(`A5-${st.label} "${st.text}" mengeksekusi deterministik (bukan klarifikasi/LLM)`, () => {
    assert(
      out.kind === 'composed-continuation' || out.kind === 'universal-continue' || out.kind.startsWith('intent:'),
      `kind=${out.kind} message=${out.message.slice(0, 200)}`,
    );
    assert(
      !out.message.includes('Dimensi denah per unit (mis.'),
      'klarifikasi dimensi diulang sesudah draft',
    );
  });
}
// Katalog 2026-12-05 (keputusan owner dari brief katalog): emas
// Aselole di-re-baseline Rp2.497.008.058 → Rp2.592.066.595. Alasan
// selisih (+Rp95.058.537): enam item yang sebelumnya belum ber-harga
// kini masuk total (+Rp115.176.377: pembersihan lahan 1.200 m² ×
// Rp12.100; kloset/wastafel/shower/floor drain 20 bh × harga resmi;
// septic tank pabrikasi 1000 L + sumur resapan 10 × Rp4.457.680
// komposisi kustom) dikurangi perubahan basis spandek pasir dari
// DHSP Rp188.775/m² ke biaya langsung komposisi kustom
// Rp171.614/m² (−Rp20.117.840; harga material HSD-nya sama
// Rp112.500/m²). Komposisi kini 39/39 ber-harga (37 RESMI AHSP +
// 2 komposisi kustom), status ESTIMASI.
await check('A5-final draft revisi berangka dengan spek akhir = emas penerimaan Rp2.592.066.595', () => {
  // Toleransi < Rp1 (semantik figuresEqual gerbang): sisa float dari
  // volume desimal × harga bukan selisih nyata.
  assert(draftTotal() != null && Math.abs(draftTotal()! - 2592066595) < 1, `total=${draftTotal()}`);
});
await check('A5-final subtotal per unit tercetak sebagai angka di asumsi draft', () => {
  const d = getLastUniversalDraft();
  const joined = (d?.assumptions ?? []).join('\n');
  assert(joined.includes('259.206.659'), `asumsi: ${joined.slice(0, 400)}`);
  assert(!joined.includes('dihitung engine terpisah'), 'masih menyatakan dihitung engine tanpa angka');
});

await check('A5-guard pertanyaan kasual tidak ditelan revisi draft', async () => {
  const before = draftTotal();
  const out = await viewTurn('kenapa rumah saya terasa panas?');
  assert(out.kind === 'llm', `kind=${out.kind} — pertanyaan kasual harus ke LLM`);
  assert(draftTotal() === before, 'draft berubah oleh pertanyaan kasual');
});

console.log('— B1: gerbang kualitas sadar konteks + fallback advisory —');
const aseloleDraft = getLastUniversalDraft();
const evBase = buildQualityGateEvidence({
  draft: aseloleDraft, intake: null, snapshot: null, toolResults: [], projectId: null,
});
await check('B1-0 bukti dasar: lantai draft Aselole = 1', () => {
  assert(evBase.dimensions.floors === 1, `floors=${evBase.dimensions.floors}`);
});
await check('B1-1 sebutan nama template "(2 Lantai)" bukan pelanggaran D', () => {
  const v = checkResponseQuality(
    'Katalog rumah yang didukung antara lain Rumah Type 36 (1 Lantai), Rumah Type 36 (2 Lantai), dan Rumah Type 45.',
    evBase,
  );
  assert(!v.violations.some((x) => x.rule === 'D'), `pelanggaran: ${JSON.stringify(v.violations)}`);
});
await check('B1-2 asersi asli "Rumah Anda 2 lantai" tetap tertangkap D (penjaga tidak dilemahkan)', () => {
  const v = checkResponseQuality('Rumah Anda akan dibangun 2 lantai sesuai rencana.', evBase);
  assert(v.violations.some((x) => x.rule === 'D'), 'D tidak menangkap asersi asli');
});
// Bukti seperti yang dirakit view: spek permintaan + angka advisory engine.
const evRequest = () =>
  buildQualityGateEvidence({
    draft: aseloleDraft, intake: null, snapshot: null, toolResults: [], projectId: null,
    requestText: 'budget 300jt rumah 2 lantai',
    extraKnownFigures: advisoryGateFigures('budget 300jt rumah 2 lantai'),
  });
await check('B1-3 spek permintaan menang: request "2 lantai" → asersi 2 lantai lolos D', () => {
  const ev = evRequest();
  assert(ev.dimensions.floors === 2, `floors bukti=${ev.dimensions.floors} (permintaan menyebut 2)`);
  assert(ev.budgetCap === 300_000_000, `budgetCap bukti=${ev.budgetCap}`);
  const v = checkResponseQuality('Rumah Anda akan dibangun 2 lantai sesuai rencana.', ev);
  assert(!v.violations.some((x) => x.rule === 'D'), `pelanggaran: ${JSON.stringify(v.violations)}`);
});
await check('B1-4 jawaban advisory engine lolos gerbang dengan bukti sadar-permintaan', () => {
  const comp = computeBudgetAdvisory(300_000_000, extractRabNeeds(stripLandPhrases('budget 300jt rumah 2 lantai')), 2);
  assert(comp.primary && comp.primary.totalRabCost === 243115744, `primary=${comp.primary?.totalRabCost}`);
  const text = formatBudgetAdvisoryMessage(comp, 'id');
  const v = checkResponseQuality(text, evRequest());
  assert(v.passed, `advisory engine ditahan: ${JSON.stringify(v.violations)}`);
});
await check('B1-5 angka karangan tetap tertangkap A, lalu fallback deterministik menampilkan Rp243.115.744', async () => {
  const ev = evRequest();
  // Stub meniru bentuk live: angka karangan dikaitkan ke proyek
  // (pemberitahuan live: "[A] Angka Rp790.000.000 tidak ditemukan").
  const stub =
    'Dengan budget Rp300.000.000, biaya proyek rumah Type 36 (2 Lantai) sebesar Rp790.000.000.';
  const v = checkResponseQuality(stub, ev);
  assert(v.violations.some((x) => x.rule === 'A'), `A tidak menangkap Rp790jt: ${JSON.stringify(v.violations)}`);
  assert(!v.violations.some((x) => x.rule === 'D'), 'D ikut menahan sebutan 2 lantai yang diminta pengguna');
  const mod = await import('../ai-tools/ezrab-ai/budgetAdvisory');
  const fn = (mod as Record<string, unknown>).buildGateFallbackReply as
    | ((t: string, verdict: unknown, lang: string, p: string | null, c: string | null) => { message: string } | null)
    | undefined;
  assert(typeof fn === 'function', 'buildGateFallbackReply belum ada');
  const fb = fn!('budget 300jt rumah 2 lantai', v, 'id', null, 'conv-fix29');
  assert(fb && fb.message.includes('243.115.744'), `fallback: ${fb?.message.slice(0, 300)}`);
});
await check('B1-6 fallback null untuk permintaan non-budget (pemberitahuan tetap berlaku)', async () => {
  const mod = await import('../ai-tools/ezrab-ai/budgetAdvisory');
  const fn = (mod as Record<string, unknown>).buildGateFallbackReply as
    | ((t: string, verdict: unknown, lang: string, p: string | null, c: string | null) => unknown)
    | undefined;
  assert(typeof fn === 'function', 'buildGateFallbackReply belum ada');
  const v = checkResponseQuality('Total proyek Rp790.000.000.', evBase);
  assert(fn!('halo, apa kabar', v, 'id', null, 'conv-fix29') == null, 'fallback muncul untuk non-budget');
});

console.log('— C2: penomoran manifes terlihat di pratinjau/editor —');
await check('C2-1 CSS dokumen memulihkan penanda daftar bernomor di semua permukaan pratinjau', () => {
  const css = readFileSync('src/ai-tools/document-ai/document-ai.css', 'utf8');
  for (const sel of ['.docai-samplepreview ol', '.docai-page ol', '.docai-md ol', '.docai-prose ol']) {
    const re = new RegExp(`${sel.replace('.', '\\.')}[^}]*list-style:\\s*decimal`);
    assert(re.test(css), `tidak ada list-style decimal untuk ${sel}`);
  }
});
await check('C2-2 markup manifes Swasta memakai <ol> (penjaga regresi)', () => {
  const tpl = readFileSync('src/ai-tools/document-ai/docTemplates.ts', 'utf8');
  assert(tpl.includes('<p>Manifes lampiran:</p><ol>'), 'manifes template bukan <ol>');
});

console.log('— Minor: brief jalan 12.000 m² —');
await check('M1 brief jalan 2 km × 6 m mencetak 12.000 m² (bukan 12 m²)', () => {
  clearUniversalContext();
  const ctx = extractUniversalContext('buatkan rab jalan aspal sepanjang 2 km lebar 6 m');
  const brief = buildUniversalBriefLines(ctx).join('\n');
  assert(brief.includes('12.000'), `brief: ${brief.slice(0, 500)}`);
  assert(!/tapak ±12 m²/.test(brief), 'tapak masih 12 m²');
  assert(!/Dimensi: 2 × 6 m/.test(brief), 'dimensi masih 2 × 6 m');
});

console.log(`\nfix29LiveFailures: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log(failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
