/**
 * Regresi live 2026-12-15 (Push #62): identitas sesi benar (Super
 * Admin) tetapi chip "BELUM TERHUBUNG" + sidebar "Paket Gratis 0
 * kredit (simulasi)" — saldo tidak terhubung otomatis.
 * Jalankan: npx --yes tsx src/test/balanceAutoConnect.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  BALANCE_RETRY_DELAYS_MS,
  isTransientBalanceError,
  nextBalanceRetryDelay,
  shouldWaitForBootstrap,
  sidebarBillingText,
} from '../ai-credits/balanceLoadPolicy';
import type { CreditBalance } from '../ai-credits/types';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}`); }
}

// --- Tunggu bootstrap: jangan fetch sebelum workspace diketahui -----------
check('bootstrap pending + tanpa workspace: tunggu',
  shouldWaitForBootstrap({ hasSession: true, workspaceId: null, bootstrapPending: true }));
check('workspace tiba: fetch jalan (saldo 8.100 tampil tanpa refresh)',
  !shouldWaitForBootstrap({ hasSession: true, workspaceId: 'ws-utama', bootstrapPending: false }));
check('bootstrap gagal final: tidak ditunggu selamanya',
  !shouldWaitForBootstrap({ hasSession: true, workspaceId: null, bootstrapPending: false }));
check('tanpa sesi (demo): tidak menunggu',
  !shouldWaitForBootstrap({ hasSession: false, workspaceId: null, bootstrapPending: true }));

// --- Retry otomatis kegagalan transien --------------------------------------
for (const code of ['NETWORK_ERROR', 'ACCESS_REQUIRED', 'WORKSPACE_AMBIGUOUS', 'NOT_A_MEMBER',
  'CREDITS_BACKEND_UNAVAILABLE', 'AUTH_REQUIRED', 'BALANCE_HTTP_503', 'BALANCE_HTTP_401']) {
  check(`transien: ${code}`, isTransientBalanceError(code));
}
for (const code of ['MALFORMED_BALANCE', 'SIMULATED_RESPONSE_REJECTED', 'BALANCE_HTTP_400']) {
  check(`permanen tidak diulang: ${code}`, !isTransientBalanceError(code));
}
check('jadwal retry menaik terbatas',
  nextBalanceRetryDelay('NETWORK_ERROR', 0) === BALANCE_RETRY_DELAYS_MS[0] &&
  nextBalanceRetryDelay('NETWORK_ERROR', BALANCE_RETRY_DELAYS_MS.length) === null &&
  nextBalanceRetryDelay('MALFORMED_BALANCE', 0) === null);

// --- Teks sidebar per sumber -------------------------------------------------
const serverBal: CreditBalance = {
  total: 8100, subscription: 0, topup: 8000, bonus: 0, freeOnce: 100,
  plan: 'free', validUntil: null, currency: 'CREDIT',
};
const srv = sidebarBillingText('server', serverBal, false);
check('server: saldo nyata tanpa label simulasi',
  srv.sub === '8.100 kredit' && !srv.sub.includes('simulasi') && srv.title === 'Billing: Paket Gratis');
const un = sidebarBillingText('unavailable', { ...serverBal, total: 0 }, false);
check('unavailable: jujur belum terhubung, bukan Paket Gratis 0',
  un.title.includes('belum terhubung') && !un.sub.includes('0 kredit'));
const loading = sidebarBillingText('unavailable', { ...serverBal, total: 0 }, true);
check('loading: menghubungkan, bukan gagal', loading.title.includes('menghubungkan'));
const sim = sidebarBillingText('simulation', { ...serverBal, total: 250 }, false);
check('simulasi demo tetap berlabel', sim.sub === '250 kredit (simulasi)');

// --- Penjaga sumber: satu store bersama + retry + label per sumber ----------
const hook = readFileSync(new URL('../ai-credits/useCreditSimulation.ts', import.meta.url), 'utf8');
check('hook: store bersama satu fetch', hook.includes('sharedInFlight') && hook.includes('sharedListeners'));
check('hook: tunggu bootstrap', hook.includes('shouldWaitForBootstrap'));
check('hook: retry otomatis terjadwal', hook.includes('nextBalanceRetryDelay') && hook.includes('sharedRetryTimer'));
check('hook: bangun fokus coba lagi', hook.includes("addEventListener('focus'"));
const sidebar = readFileSync(new URL('../components/layout/Sidebar.tsx', import.meta.url), 'utf8');
check('sidebar: teks per sumber, bukan simulasi hardcoded',
  sidebar.includes('sidebarBillingText') && !sidebar.includes('kredit (simulasi)'));
const chip = readFileSync(new URL('../ai-credits/components/CreditBalance.tsx', import.meta.url), 'utf8');
check('chip: keadaan menghubungkan', chip.includes('menghubungkan'));
const page = readFileSync(new URL('../ai-credits/CreditPage.tsx', import.meta.url), 'utf8');
check('halaman kredit: kode error + coba lagi', page.includes('Kode:') && page.includes('Coba lagi sekarang'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
