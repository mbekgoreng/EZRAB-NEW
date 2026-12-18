/**
 * Regresi live 2026-12-15: owner masuk yusuffahrezzi.arch@gmail.com
 * tetapi TopBar menampilkan seed "Ahmad Yusuf, ST. /
 * ahmad.yusuf@ezrab.id" dan halaman Kredit AI "SALDO TIDAK TERSEDIA".
 * Akar: (1) identitas tampilan dari seed lokal, bukan sesi;
 * (2) pembaca saldo/usage/checkout tidak meneruskan workspace hasil
 * bootstrap → server menolak WORKSPACE_AMBIGUOUS untuk akun
 * berkeanggotaan >1.
 * Jalankan: npx --yes tsx src/test/sessionIdentityBalanceWiring.test.ts
 */
import { readFileSync } from 'node:fs';
import { resolveDisplayIdentity, resolveRoleLabel } from '../auth/sessionIdentity';
import { fetchServerBalance, fetchServerUsage } from '../ai-credits/serverBalance';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}`); }
}

// --- Identitas: sesi nyata menang atas seed/demo ---------------------------
const owner = resolveDisplayIdentity({
  sessionUser: { email: 'yusuffahrezzi.arch@gmail.com', user_metadata: { full_name: 'Ahmad Yusuf Fahrezzi' } },
  serverRole: 'SUPER_ADMIN',
  demoRoleName: 'Estimator',
});
check('sesi nyata: email sesi yang tampil', owner.email === 'yusuffahrezzi.arch@gmail.com');
check('sesi nyata: nama metadata sesi', owner.name === 'Ahmad Yusuf Fahrezzi');
check('sesi nyata: badge dari peran server', owner.role === 'SUPER_ADMIN');
check('sesi nyata: bukan seed ahmad.yusuf@ezrab.id', owner.email !== 'ahmad.yusuf@ezrab.id');

const noMeta = resolveDisplayIdentity({
  sessionUser: { email: 'seseorang@example.com', user_metadata: {} },
  serverRole: null,
  demoRoleName: null,
});
check('sesi tanpa metadata: nama dari awalan email', noMeta.name === 'seseorang');
check('sesi tanpa peran server: badge kosong (bukan seed)', noMeta.role === null);

const unknownRole = resolveDisplayIdentity({
  sessionUser: { email: 'a@b.co', user_metadata: null },
  serverRole: 'PERAN_ANEH',
  demoRoleName: null,
});
check('peran server tak dikenal: badge kosong fail-closed', unknownRole.role === null);

const demo = resolveDisplayIdentity({ sessionUser: null, serverRole: null, demoRoleName: 'Estimator' });
check('demo PIN: label peran + email demo jujur', demo.name === 'Estimator' && demo.email.includes('demo'));

const guest = resolveDisplayIdentity({ sessionUser: null, serverRole: null, demoRoleName: null });
check('tamu gerbang: Tamu (D-83 utuh)', guest.name === 'Tamu' && guest.email === 'Sesi demo — gerbang kode akses');

// --- Label peran sublabel (live 2026-12-18: SUPER_ADMIN tampil "Tamu") ----
check('label peran: sesi SUPER_ADMIN bukan Tamu',
  resolveRoleLabel({ sessionUser: { email: 'yusuffahrezzi.arch@gmail.com' }, serverRole: 'SUPER_ADMIN', demoRoleName: null }) === 'Super Admin');
check('label peran: sesi tanpa peran dikenal jujur',
  resolveRoleLabel({ sessionUser: { email: 'a@b.co' }, serverRole: null, demoRoleName: null }) === 'Pengguna terverifikasi');
check('label peran: demo PIN tetap peran demo',
  resolveRoleLabel({ sessionUser: null, serverRole: null, demoRoleName: 'Estimator' }) === 'Estimator');
check('label peran: tanpa sesi/demo = Tamu (NEW-04 utuh)',
  resolveRoleLabel({ sessionUser: null, serverRole: null, demoRoleName: null }) === 'Tamu');

// --- Wiring workspace: header x-workspace-id diteruskan --------------------
const seen: Array<{ url: string; headers: Record<string, string> }> = [];
const fakeFetcher = async (url: string, init?: { headers?: Record<string, string> }) => {
  seen.push({ url, headers: init?.headers ?? {} });
  if (url.includes('/balance')) {
    return {
      ok: true, status: 200,
      json: async () => ({
        success: true, simulated: false,
        balance: { subscriptionAvailable: 0, topupAvailable: 8000, bonusAvailable: 0, freeOnceAvailable: 100, reserved: 0, total: 8100 },
      }),
    };
  }
  if (url.includes('/subscription')) {
    return { ok: true, status: 200, json: async () => ({ success: true, entitlementPlanId: 'free' }) };
  }
  return { ok: true, status: 200, json: async () => ({ success: true, usage: [] }) };
};

const bal = await fetchServerBalance('token-uji', fakeFetcher as never, 'ws-utama-1');
check('balance: saldo server terbaca (8100)', bal.ok && bal.balance.total === 8100);
check('balance: x-workspace-id diteruskan',
  seen.filter((s) => s.url.includes('/balance')).every((s) => s.headers['x-workspace-id'] === 'ws-utama-1'));

seen.length = 0;
const usage = await fetchServerUsage('token-uji', fakeFetcher as never, 20, 'ws-utama-1');
check('usage: terbaca', usage.ok);
check('usage: x-workspace-id diteruskan', seen[0]?.headers['x-workspace-id'] === 'ws-utama-1');

// --- Penjaga sumber: titik render tidak kembali ke seed/tanpa workspace ----
const topBar = readFileSync(new URL('../components/navigation/TopBar.tsx', import.meta.url), 'utf8');
check('TopBar: identitas via resolveDisplayIdentity', topBar.includes('resolveDisplayIdentity'));
check('TopBar: tidak lagi memanggil seed getCurrentUser',
  !topBar.includes('ClientUserManagementService') && !/getCurrentUser\s*\(/.test(topBar));
check('TopBar: D-83 tamu utuh', topBar.includes('isGuestSession') && topBar.includes('Sesi demo — gerbang kode akses'));

const hook = readFileSync(new URL('../ai-credits/useCreditSimulation.ts', import.meta.url), 'utf8');
check('hook saldo: meneruskan serverWorkspaceId', hook.includes('auth.serverWorkspaceId'));
const settings = readFileSync(new URL('../components/settings/UnifiedSettingsView.tsx', import.meta.url), 'utf8');
check('Pengaturan: profil awal dari sesi nyata', settings.includes('sessionIdentity'));
const modal = readFileSync(new URL('../ai-credits/components/CreditTopUpModal.tsx', import.meta.url), 'utf8');
check('modal checkout: workspace efektif dari bootstrap', modal.includes('effectiveWorkspaceId'));

const mobile = readFileSync(new URL('../components/mobile/MobileV3.tsx', import.meta.url), 'utf8');
check('TopBar+MobileV3: sublabel via resolveRoleLabel',
  topBar.includes('resolveRoleLabel') && mobile.includes('resolveRoleLabel'));
check('tidak ada lagi fallback peran demo-saja',
  !topBar.includes("activeRole ? activeRole.name : 'Tamu'") && !mobile.includes("activeRole ? activeRole.name : 'Tamu'"));

// --- Crop DED (live 2026-12-18) + label kredit jujur -----------------------
const workspaceView = readFileSync(new URL('../components/dashboard/WorkspaceView.tsx', import.meta.url), 'utf8');
check('pf-main: padding launcher tidak memotong shell DED/Dokumen',
  workspaceView.includes("(activeMenu === 'ded-ai' || activeMenu === 'dokumen-ai') ? '0px' : '132px'"));
const dedCss = readFileSync(new URL('../ai-tools/ded-ai-estimate/dedAi.css', import.meta.url), 'utf8');
check('DED input: ruang launcher di dalam scroll internal', /\.mk4-col \{[^}]*padding-bottom: 96px/.test(dedCss));
const chatView = readFileSync(new URL('../ai-tools/ezrab-ai/view.tsx', import.meta.url), 'utf8');
check('Chat AI: chip kredit server tidak berlabel simulasi',
  chatView.includes("creditsSource === 'server'") && chatView.includes('±{m.creditsUsed} kredit'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
