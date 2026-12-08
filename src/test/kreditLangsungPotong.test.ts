/**
 * Kredit langsung potong — keputusan owner 2026-12-08
 * ("untuk estimasi hapus aja jadi langsung kepotong saja", dari
 * tangkapan layar modal "Saldo kredit tidak cukup — Mode Cepat
 * membutuhkan estimasi hingga 16 kredit (simulasi)").
 *
 * Perilaku baru yang dipaku:
 * 1. Tidak ada estimasi pra-kirim: modal gerbang saldo, badge
 *    "Estimasi: X kredit" di composer, kartu estimasi+persetujuan
 *    DED, dan gerbang konfirmasi Jalur C semuanya hilang.
 * 2. Kirim/analisis berjalan tanpa gerbang saldo (termasuk saldo
 *    simulasi 0).
 * 3. Sesudah AI bekerja, potong pemakaian AKTUAL: saldo berkurang
 *    sebesar token terbobot aktual; saldo kurang → terpotong
 *    seadanya sampai lantai 0 + shortfall dilaporkan (UI memberi
 *    tahu saldo habis); kegagalan AI tanpa panggilan sukses =
 *    potongan 0 (gerbang debitChatCreditOnSuccess utuh).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockReset, mockSetPlan, mockConsumeActual, mockGetBalance, mockGetLedger } from '../ai-credits/mockAdapter';
import { meterTexts } from '../ai-credits/tokenMetering';
import { debitChatCreditOnSuccess } from '../ai-tools/ezrab-ai/chatCreditDebit';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}`); }
}

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(join(here, p), 'utf8');

console.log('== Tidak ada estimasi/gerbang pra-kirim (pin sumber) ==');
const chatView = read('../ai-tools/ezrab-ai/view.tsx');
check('modal "Saldo kredit tidak cukup" hilang', !chatView.includes('Saldo kredit tidak cukup'));
check('state creditConfirm hilang', !chatView.includes('creditConfirm'));
check('badge estimasi composer hilang', !chatView.includes('CreditEstimateBadge'));
check('gerbang saldo<estimasi hilang', !chatView.includes('reservationEstimate'));
check('settlement memakai consumeActual', chatView.includes("consumeActual('chat-ai'"));
check('pemberitahuan saldo habis sesudah potongan', chatView.includes('Saldo kredit habis'));
const docAnalyzer = read('../ai-tools/document-ai/components/DocAnalyzer.tsx');
check('DocAnalyzer tanpa badge estimasi', !docAnalyzer.includes('CreditEstimateBadge'));
check('DocAnalyzer memotong aktual sesudah hasil', docAnalyzer.includes("consumeActual('ai-document'"));
const dedInput = read('../ai-tools/ded-ai-estimate/DedAiInputView.tsx');
check('DED input tanpa persetujuan kredit pra-jalan', !dedInput.includes('creditApproved'));
check('DED input tanpa kartu estimasi ±kredit', !dedInput.includes("t('ai.ded.input.credit_title')"));
check('DED input tanpa potongan di muka', !dedInput.includes("consume('ded-ai'"));
const dedView = read('../ai-tools/ded-ai-estimate/view.tsx');
check('DED memotong sesudah sukses (chargeDedOnSuccess)', dedView.includes('chargeDedOnSuccess(sess)'));
const dash = read('../components/magic-ai/DedAnalysisDashboard.tsx');
check('Jalur C tanpa gerbang konfirmasi kredit', !dash.includes('creditGateDecision') && !dash.includes('showCreditConfirm'));
check('Jalur C memotong aktual sesudah sukses', dash.includes('consumeDedActual('));

console.log('== Perilaku potong aktual ==');
mockReset();
mockSetPlan('pro');
const start = mockGetBalance().total;
// Pemakaian aktual dari teks nyata: 8.000 char masuk + 4.000 keluar = 25 kredit.
const metered = meterTexts('a'.repeat(8000), 'b'.repeat(4000));
const r1 = mockConsumeActual('chat-ai', metered.credits, 'Chat AI (Cepat): uji langsung potong', {
  tokensIn: metered.tokensIn, tokensOut: metered.tokensOut, weightedTokens: metered.weightedTokens,
});
check('potongan = pemakaian aktual 25', r1.charged === 25 && r1.shortfall === 0);
check('saldo berkurang tepat 25', mockGetBalance().total === start - 25);
check('ledger mencatat -25 aktual', mockGetLedger()[0].credits === -25);

// Saldo 0: kirim tetap "berjalan" di lapisan debit — potongan 0,
// shortfall penuh, saldo tidak negatif (UI tidak memblokir kirim).
mockConsumeActual('chat-ai', mockGetBalance().total, 'drain');
check('saldo terkuras ke 0', mockGetBalance().total === 0);
const r0 = mockConsumeActual('chat-ai', 16, 'Chat AI (Cepat): saldo nol');
check('saldo 0 → charged 0, shortfall 16, saldo tetap 0',
  r0.charged === 0 && r0.shortfall === 16 && mockGetBalance().total === 0);

// Saldo sebagian: potong seadanya.
mockReset();
mockSetPlan('pro');
mockConsumeActual('chat-ai', mockGetBalance().total - 5, 'drain ke 5');
const rp = mockConsumeActual('chat-ai', 16, 'Chat AI (Cepat): parsial');
check('saldo 5, pemakaian 16 → terpotong 5, shortfall 11, lantai 0',
  rp.charged === 5 && rp.shortfall === 11 && mockGetBalance().total === 0);
check('ledger parsial mencatat -5 + catatan saldo habis',
  mockGetLedger()[0].credits === -5 && mockGetLedger()[0].description.includes('saldo habis'));

// Kegagalan AI tanpa panggilan sukses = potongan 0 (gerbang debit utuh).
let debitCalls = 0;
debitChatCreditOnSuccess({ success: false }, () => { debitCalls += 1; });
debitChatCreditOnSuccess(null, () => { debitCalls += 1; });
debitChatCreditOnSuccess(undefined, () => { debitCalls += 1; });
check('kegagalan AI → debit tidak pernah dijalankan', debitCalls === 0);
debitChatCreditOnSuccess({ success: true }, () => { debitCalls += 1; });
check('sukses tegas → debit tepat satu kali', debitCalls === 1);

// Idempotency: jobReference sama tidak terpotong dua kali.
mockReset();
mockSetPlan('pro');
const a = mockConsumeActual('ded-ai', 100, 'DED uji', { jobReference: 'ded-uji-1' });
const b = mockConsumeActual('ded-ai', 100, 'DED uji ulang', { jobReference: 'ded-uji-1' });
check('jobReference sama → potongan kedua 0 (duplikat)',
  a.charged === 100 && b.charged === 0 && b.blocked === 'duplicate');

console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
