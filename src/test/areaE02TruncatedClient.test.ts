/**
 * E-02 (audit full 2026-12-02) — konsumsi flag `truncated` di klien.
 *
 * Gateway kini meneruskan finish_reason sebagai `truncated` end-to-end
 * (Area E). Suite ini memin sisi kliennya:
 *  - Gerbang tersusun (composedReplyPassesGate): prosa terpotong TIDAK
 *    lolos walau semua figure grounding muncul — jatuh ke fallback
 *    deterministik.
 *  - Gerbang revisi (revisionReplyPassesGate): rencana terpotong tidak
 *    diterapkan sebagian secara diam-diam.
 *  - Balasan umum terpotong ditandai jujur (appendTruncationNote),
 *    bahasa mengikuti pengguna.
 *  - EzrabAiService.send meneruskan `truncated` hanya bila reply
 *    berasal dari prosa model; reply output tool deterministik tidak
 *    ditandai.
 *  - DED Jalur A (executeDedPassAttempt): respons terpotong yang
 *    JSON-nya ter-parse bersih tetap MALFORMED (retry + pemecahan
 *    pass), bukan rencana parsial yang diterima.
 *  - View meneruskan res.truncated ke kedua gerbang (pin sumber).
 *
 * Jalankan: npx --yes tsx src/test/areaE02TruncatedClient.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import { readFileSync } from 'node:fs';
import { composedReplyPassesGate, appendTruncationNote, truncationNote } from '../ai-tools/ezrab-ai/composedReply';
import { revisionReplyPassesGate, parseDraftRevisionPlan } from '../ai-tools/ezrab-ai/chatDraftRevision';
import { aiToolsProviderClient } from '../ai-tools/providerClient';
import { ezrabAiService } from '../ai-tools/ezrab-ai/service';
import { executeDedPassAttempt } from '../ai-tools/ded-ai-estimate/service';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function main(): Promise<void> {
  console.log('§1 Gerbang tersusun — truncated jatuh ke fallback');
  const figures = [118422321];
  const goodReply = 'Total RAB rumah Type 36 adalah Rp118.422.321 berdasarkan data EZRAB.';
  check('1.1 prosa utuh + figure lengkap → lolos', composedReplyPassesGate(goodReply, figures) === true);
  check('1.2 prosa sama tetapi truncated → TIDAK lolos', composedReplyPassesGate(goodReply, figures, true) === false);
  check('1.3 truncated=false berperilaku seperti lama', composedReplyPassesGate(goodReply, figures, false) === true);
  check('1.4 truncated tanpa figure tetap tidak lolos', composedReplyPassesGate('Jawaban panjang tanpa angka', [], true) === false);

  console.log('§2 Gerbang revisi — rencana terpotong tidak diterapkan');
  const planText = [
    'Baik, kolam renang saya ubah jadi 40 m2.',
    '```json',
    JSON.stringify({
      changes: [
        { item: 'Kolam renang', action: 'setQty', newQty: 40, reason: 'permintaan user' },
      ],
    }),
    '```',
  ].join('\n');
  const plan = parseDraftRevisionPlan(planText);
  check('2.1 plan fixture ter-parse', !!plan && plan.changes.length === 1, JSON.stringify(plan));
  check('2.2 plan utuh → lolos', revisionReplyPassesGate(planText, plan) === true);
  check('2.3 plan sama tetapi truncated → TIDAK lolos', revisionReplyPassesGate(planText, plan, true) === false);

  console.log('§3 Catatan terpotong jujur (balasan umum)');
  check('3.1 catatan ID menyebut terpotong', /terpotong batas token/.test(truncationNote('id')));
  check('3.2 catatan EN menyebut cut off', /cut off at the token limit/.test(truncationNote('en')));
  check('3.3 append menambah catatan di akhir', appendTruncationNote('Halo.', 'id').startsWith('Halo.\n\n'));
  check('3.4 append pada balasan kosong tidak mengarang teks', appendTruncationNote('   ', 'id') === '   ');

  console.log('§4 EzrabAiService.send meneruskan truncated (prosa model)');
  const realExecute = aiToolsProviderClient.execute.bind(aiToolsProviderClient);
  try {
    (aiToolsProviderClient as any).execute = async () => ({
      success: true,
      content: 'Jawaban model yang berhenti di tengah kalimat karena plafon token tercapai dan',
      structured: null,
      requestId: 'req-e02',
      provider: 'ezrab',
      model: 'Ezrab-flash-v1',
      truncated: true,
    });
    const resTrunc = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'jelaskan sloof' }],
      accountSection: '',
    } as any);
    check('4.1 send sukses dengan stub truncated', resTrunc.success === true, resTrunc.reply?.slice(0, 80));
    check('4.2 res.truncated === true diteruskan', resTrunc.truncated === true);

    (aiToolsProviderClient as any).execute = async () => ({
      success: true,
      content: 'Jawaban model yang utuh dan selesai dengan benar.',
      structured: null,
      requestId: 'req-e02b',
      provider: 'ezrab',
      model: 'Ezrab-flash-v1',
    });
    const resOk = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'jelaskan sloof' }],
      accountSection: '',
    } as any);
    check('4.3 send utuh tidak ditandai truncated', resOk.success === true && resOk.truncated !== true);
  } finally {
    (aiToolsProviderClient as any).execute = realExecute;
  }

  console.log('§5 DED Jalur A — truncated = MALFORMED (retry, bukan rencana parsial)');
  const okContent = JSON.stringify({
    workItems: [{ name: 'Galian tanah', quantity: 10, unit: 'm3' }],
  });
  let calls = 0;
  const execTrunc = await executeDedPassAttempt(async () => {
    calls++;
    return {
      success: true,
      content: okContent,
      structured: null,
      requestId: 'req-ded-e02',
      provider: 'ezrab',
      model: 'Ezrab-pro',
      truncated: true,
    } as any;
  });
  check('5.1 truncated → outcome MALFORMED_RESPONSE', execTrunc.kind === 'OUTCOME' && execTrunc.outcome.status === 'MALFORMED_RESPONSE');
  check('5.2 truncated → retry terbatas berjalan (2 panggilan)', calls === 2, `calls=${calls}`);
  check('5.3 truncated → 0 item diterima', execTrunc.kind === 'OUTCOME' && execTrunc.outcome.items.length === 0);

  let callsOk = 0;
  const execOk = await executeDedPassAttempt(async () => {
    callsOk++;
    return {
      success: true,
      content: okContent,
      structured: null,
      requestId: 'req-ded-e02b',
      provider: 'ezrab',
      model: 'Ezrab-pro',
    } as any;
  });
  check('5.4 utuh → outcome OK 1 item, 1 panggilan', execOk.kind === 'OUTCOME' && execOk.outcome.status === 'OK' && execOk.outcome.items.length === 1 && callsOk === 1);

  console.log('§6 View meneruskan res.truncated ke kedua gerbang (pin sumber)');
  const viewSrc = readFileSync('src/ai-tools/ezrab-ai/view.tsx', 'utf8');
  check('6.1 gerbang tersusun menerima res.truncated', viewSrc.includes('composedReplyPassesGate(replyText, composedPending.figures, res.truncated)'));
  check('6.2 gerbang revisi menerima res.truncated', (() => {
    // Nightly 2026-12-03: panggilan gerbang revisi pindah ke
    // chatDraftRevision (applyDirectRevisionFromReply dkk); view
    // meneruskan `truncated: res.truncated === true` di kedua situs
    // panggilan dan gerbang menerima opts.truncated.
    const revSrc = readFileSync('src/ai-tools/ezrab-ai/chatDraftRevision.ts', 'utf8');
    const passCount = (viewSrc.match(/truncated: res\.truncated === true/g) ?? []).length;
    return passCount >= 2
      && revSrc.includes('revisionReplyPassesGate(replyText, detailed.plan, opts.truncated)')
      && revSrc.includes('if (truncated === true) return false;');
  })());
  check('6.3 jalur umum menambahkan catatan terpotong', viewSrc.includes('appendTruncationNote(res.reply'));

  console.log(`\nareaE02TruncatedClient: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    console.log('GAGAL:', failures.join('; '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Suite error:', err);
  process.exit(1);
});
