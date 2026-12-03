// Suite: Trial Demo 4 Paket Billing — gerbang fitur AI per paket di lapisan
// SIMULASI (src/ai-credits/featureGate.ts + mockAdapter.ts), mengikuti
// Keputusan Owner 2026-11-07 (Amendemen Spec v1.2):
//   - Free = 100 kredit AI SEKALI per akun (habis = habis).
//   - Fitur AI Free HANYA Chat AI (DED AI & AI Document tertutup).
//   - Top-up tidak tersedia untuk Free.
//   - Saldo awal demo: Starter 5.000, Professional 10.000, Business 30.000.
//
// Gaya harness sama seperti billingPlans.test.ts (plain, tanpa vitest).
// Jalankan dari root repo:
//   npx --yes esbuild src/test/billingDemoGate.test.ts --bundle --platform=node --format=cjs --outfile=/tmp/billing-demo-gate.cjs && node /tmp/billing-demo-gate.cjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  aiFeatureLockedMessage,
  planAllowsAiFeature,
  resolveAiFeatureGate,
} from '../ai-credits/featureGate';
import {
  mockConsume,
  mockGetBalance,
  mockGetLedger,
  mockReset,
  mockSetPlan,
  mockTopUp,
} from '../ai-credits/mockAdapter';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}`); }
}

console.log('=== Gerbang fitur AI per paket (featureGate) ===');
check("free: chat-ai BOLEH", planAllowsAiFeature('free', 'chat-ai') === true);
check("free: ded-ai TERTOLAK", planAllowsAiFeature('free', 'ded-ai') === false);
check("free: ai-document TERTOLAK", planAllowsAiFeature('free', 'ai-document') === false);
check("starter: chat-ai BOLEH", planAllowsAiFeature('starter', 'chat-ai') === true);
check("starter: ded-ai BOLEH", planAllowsAiFeature('starter', 'ded-ai') === true);
check("starter: ai-document TERTOLAK (locked di plans.ts)", planAllowsAiFeature('starter', 'ai-document') === false);
check("pro: semua fitur BOLEH",
  planAllowsAiFeature('pro', 'chat-ai') && planAllowsAiFeature('pro', 'ded-ai') && planAllowsAiFeature('pro', 'ai-document'));
check("business: semua fitur BOLEH",
  planAllowsAiFeature('business', 'chat-ai') && planAllowsAiFeature('business', 'ded-ai') && planAllowsAiFeature('business', 'ai-document'));
const msgFree = aiFeatureLockedMessage('free', 'ded-ai');
check('pesan penolakan free menyebut Chat AI & MODE DEMO',
  msgFree.includes('hanya Chat AI') && msgFree.includes('MODE DEMO'));
const msgStarter = aiFeatureLockedMessage('starter', 'ai-document');
check('pesan penolakan starter menyebut Professional & MODE DEMO',
  msgStarter.includes('Professional') && msgStarter.includes('MODE DEMO'));

console.log('=== BUG-1: saldo awal Free harus 100 (sekali), bukan 0 ===');
mockReset();
mockSetPlan('free');
check('free: saldo total = 100', mockGetBalance().total === 100);
check('free: bucket langganan = 100', mockGetBalance().subscription === 100);
check('free: chat consume 16 berhasil', mockConsume('chat-ai', 16, 'uji chat free') === true);
check('free: saldo sesudah chat = 84', mockGetBalance().total === 84);
check('free: consume ded-ai di atas saldo gagal wajar', mockConsume('ded-ai', 500, 'uji') === false);
check('free: saldo tidak berubah oleh consume gagal', mockGetBalance().total === 84);

console.log('=== Saldo awal paket berbayar ===');
// RE-PIN DISENGAJA (Mode Tes owner 2026-12-03): paket demo
// default starter → pro agar DED AI + AI Document terbuka saat
// pengujian. Pin gerbang di bawah memasang paketnya eksplisit.
mockReset();
check('default (pro, Mode Tes): 10.000', mockGetBalance().total === 10_000 && mockGetBalance().plan === 'pro');
check('default pro: DED AI + AI Document TERBUKA di keadaan demo segar',
  planAllowsAiFeature(mockGetBalance().plan, 'ded-ai') && planAllowsAiFeature(mockGetBalance().plan, 'ai-document'));
mockSetPlan('free');
check('sesudah mockSetPlan(free): DED AI + AI Document TERKUNCI lagi (uji gerbang tetap bisa)',
  !planAllowsAiFeature(mockGetBalance().plan, 'ded-ai') && !planAllowsAiFeature(mockGetBalance().plan, 'ai-document'));
const msgFreeDed = aiFeatureLockedMessage('free', 'ded-ai');
const msgFreeDoc = aiFeatureLockedMessage('free', 'ai-document');
check('pesan kunci free menyebut fitur + paket (DED AI / AI Document + Free)',
  msgFreeDed.includes('DED AI') && msgFreeDed.includes('Free') && msgFreeDoc.includes('AI Document') && msgFreeDoc.includes('Free'));
mockReset();
mockSetPlan('pro');
check('pro: 10.000', mockGetBalance().total === 10_000);
mockSetPlan('business');
check('business: 30.000', mockGetBalance().total === 30_000);
mockSetPlan('starter');
check('starter: 5.000', mockGetBalance().total === 5_000);

console.log('=== Ganti paket membersihkan bucket top-up/bonus paket sebelumnya ===');
mockReset();
mockSetPlan('starter'); // eksplisit: pin ini menguji bucket, bukan default
mockTopUp('topup-1500');
check('starter sesudah top-up 1.500: total 6.500', mockGetBalance().total === 6_500);
mockSetPlan('pro');
const bPro = mockGetBalance();
check('pro sesudah pindah: topup 0 & bonus 0', bPro.topup === 0 && bPro.bonus === 0);
check('pro sesudah pindah: total tepat 10.000', bPro.total === 10_000);

console.log('=== BUG-4: top-up ditolak untuk Free di adapter ===');
mockReset();
mockSetPlan('free');
const ledgerBefore = mockGetLedger().length;
const resFree = mockTopUp();
check("top-up free: status 'failed'", resFree.status === 'failed');
check('top-up free: totalCredits 0', resFree.totalCredits === 0);
check('top-up free: saldo tetap 100', mockGetBalance().total === 100);
check('top-up free: ledger tidak bertambah', mockGetLedger().length === ledgerBefore);

console.log('=== Top-up paket berbayar tetap berfungsi (simulasi) ===');
mockReset();
mockSetPlan('starter'); // eksplisit: pin top-up starter, bukan default
const resStarter = mockTopUp('topup-1500');
check("top-up starter: status 'simulated'", resStarter.status === 'simulated');
check('top-up starter K6: +1.500 (tier Spec, tanpa bonus)', mockGetBalance().total === 6_500 && resStarter.bonusCredits === 0);

console.log('=== WS-B: gerbang fitur ditegakkan DI LAPISAN DEBIT (bukan hanya UI) ===');
mockReset();
mockSetPlan('free');
check('free: debit ded-ai DITOLAK walau saldo cukup (100 >= 50)',
  mockConsume('ded-ai', 50, 'uji debit ded free') === false);
check('free: saldo utuh sesudah penolakan ded-ai', mockGetBalance().total === 100);
// RE-PIN ANTAR-LANE (keputusan koordinator 2026-12-03, menggantikan
// pengecualian showcase): simulasi WAJIB menghormati paket simulasi
// aktif — default demo 'pro' membuka Document AI untuk tes, tetapi
// mockSetPlan('free'|'starter') benar-benar mengunci lagi di lapisan
// debit (syarat A2: gerbang tetap bisa diuji).
check('free: debit ai-document DITOLAK di simulasi (paket simulasi Free mengunci)',
  mockConsume('ai-document', 50, 'uji debit dokumen free') === false);
check('free: saldo utuh 100 sesudah penolakan ai-document', mockGetBalance().total === 100);
mockReset();
mockSetPlan('starter'); // eksplisit: pin gerbang starter, bukan default
check('starter: debit ai-document DITOLAK di simulasi (paket simulasi Starter mengunci)',
  mockConsume('ai-document', 50, 'uji debit dokumen starter') === false);
check('starter: saldo utuh 5.000 sesudah penolakan ai-document', mockGetBalance().total === 5_000);
check('starter: debit ded-ai tetap BOLEH (matriks: dedAi true)',
  mockConsume('ded-ai', 50, 'uji debit ded starter') === true);
check('starter: saldo 4.950 sesudah debit ded sah', mockGetBalance().total === 4_950);

console.log('=== WS-B: idempotency debit via jobReference ===');
mockReset();
mockSetPlan('starter'); // eksplisit: aritmetika pin ini berbasis 5.000
check('debit pertama jobReference job-wsb-1 berhasil',
  mockConsume('chat-ai', 25, 'uji idem', { jobReference: 'job-wsb-1' }) === true);
check('saldo 4.975 sesudah debit pertama', mockGetBalance().total === 4_975);
check('debit KEDUA jobReference sama DITOLAK (tidak terpotong dua kali)',
  mockConsume('chat-ai', 25, 'uji idem ulang', { jobReference: 'job-wsb-1' }) === false);
check('saldo tetap 4.975 (tidak ada potongan ganda)', mockGetBalance().total === 4_975);
check('ledger hanya memuat SATU entri untuk job-wsb-1',
  mockGetLedger().filter((e) => e.jobReference === 'job-wsb-1').length === 1);
check('debit jobReference berbeda tetap berhasil',
  mockConsume('chat-ai', 25, 'uji idem lain', { jobReference: 'job-wsb-2' }) === true);
check('saldo 4.950 sesudah debit job lain', mockGetBalance().total === 4_950);

console.log('=== WS-B: jumlah kredit pecahan ditolak (integer-only) ===');
check('debit 4.5 kredit DITOLAK', mockConsume('chat-ai', 4.5, 'uji pecahan') === false);
check('saldo tidak berubah oleh debit pecahan', mockGetBalance().total === 4_950);

console.log('=== A3: klik terkunci menjelaskan, tidak no-op diam (2026-12-03) ===');
const gateFreeDed = resolveAiFeatureGate('free', 'ded-ai', 'server');
check('gerbang free/ded-ai (akun nyata): terkunci + lockedMessage menyebut fitur, paket & MODE DEMO',
  gateFreeDed.allowed === false
  && gateFreeDed.lockedMessage !== null
  && gateFreeDed.lockedMessage.includes('DED AI')
  && gateFreeDed.lockedMessage.includes('Free')
  && gateFreeDed.lockedMessage.includes('MODE DEMO'));
const gateFreeDedSim = resolveAiFeatureGate('free', 'ded-ai', 'simulation');
check('gerbang free/ded-ai (simulasi): DED tetap terkunci untuk Free (simulasi menghormati paket)',
  gateFreeDedSim.allowed === false && gateFreeDedSim.demoEnabled === false && gateFreeDedSim.lockedMessage !== null);
const gateStarterDocSim = resolveAiFeatureGate('starter', 'ai-document', 'simulation');
check('gerbang starter/ai-document (simulasi): terkunci + lockedMessage (A2: gerbang bisa diuji)',
  gateStarterDocSim.allowed === false && gateStarterDocSim.demoEnabled === false
  && gateStarterDocSim.lockedMessage !== null && gateStarterDocSim.lockedMessage.includes('Professional'));
const gateProDocSim = resolveAiFeatureGate('pro', 'ai-document', 'simulation');
check('gerbang pro/ai-document (simulasi, default demo): diizinkan + demoEnabled untuk pemberitahuan demo',
  gateProDocSim.allowed === true && gateProDocSim.demoEnabled === true && gateProDocSim.lockedMessage === null);
const gateProDed = resolveAiFeatureGate('pro', 'ded-ai', 'server');
check('gerbang pro/ded-ai: diizinkan + tanpa pesan kunci',
  gateProDed.allowed === true && gateProDed.lockedMessage === null);
const gateStarterDoc = resolveAiFeatureGate('starter', 'ai-document', 'server');
check('gerbang starter/ai-document (akun nyata): terkunci + pesan menyebut Professional',
  gateStarterDoc.allowed === false
  && gateStarterDoc.lockedMessage !== null
  && gateStarterDoc.lockedMessage.includes('AI Document')
  && gateStarterDoc.lockedMessage.includes('Professional'));
const dedInputSrc = readFileSync(join(process.cwd(), 'src/ai-tools/ded-ai-estimate/DedAiInputView.tsx'), 'utf8');
check('DedAiInputView memakai resolveAiFeatureGate satu sumber',
  dedInputSrc.includes("resolveAiFeatureGate(balance.plan, 'ded-ai', creditSource)"));
check('handleStart terkunci menampilkan pemberitahuan (showLockedNotice), bukan return diam',
  dedInputSrc.includes('if (!dedAllowed) {\n      showLockedNotice();'));
check('tombol Mulai TIDAK disabled oleh gerbang paket (klik terkunci sampai ke handler)',
  !dedInputSrc.includes('disabled={!canStart || !creditApproved || !dedAllowed}')
  && dedInputSrc.includes('disabled={!dedAllowed ? false : (!canStart || !creditApproved)}'));
check('klik terkunci menerbitkan toast + pesan inline di samping tombol',
  dedInputSrc.includes('notificationBus.publish') && dedInputSrc.includes('lockedNotice'));
const dedViewSrc = readFileSync(join(process.cwd(), 'src/ai-tools/ded-ai-estimate/view.tsx'), 'utf8');
check('autorun DED terkunci menampilkan aiFeatureLockedMessage (autorunNotice)',
  dedViewSrc.includes("setAutorunNotice(aiFeatureLockedMessage(creditBalance.plan, 'ded-ai'))"));
const dedCmdSrc = readFileSync(join(process.cwd(), 'src/ai-tools/ezrab-ai/commands/dedDocCommands.ts'), 'utf8');
check('perintah chat DED/Doc terkunci mengembalikan pesan kunci (bukan diam)',
  dedCmdSrc.includes('ctx.dedAiLockedMessage') && dedCmdSrc.includes('ctx.docAiLockedMessage'));

console.log(`\nHasil: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
