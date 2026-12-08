// Suite: Bootstrap SUPER_ADMIN — pemicu klien + penulisan baris (2026-12-09).
// Temuan live: owner terkonfirmasi & masuk, tetapi workspace_members KOSONG.
// Akar: DUA singleton klien Supabase (lib/supabase.ts untuk AuthContext,
// services/supabaseClient.ts untuk SlidingAuthCard). Login terjadi di
// instance services; efek bootstrap AuthContext hanya mendengar instance
// lib — event storage tidak menyala di tab asal, jadi pemicu tidak pernah
// berjalan pada navigasi SPA pasca-login. Endpoint server sendiri sehat.
// Perbaikan: satu singleton (services mendelegasikan ke lib) + AuthContext
// menyinkronkan ulang sesi pada event storage/fokus + peran server dari
// hasil bootstrap terekspos jujur.
// Jalankan dari root repo: npx --yes tsx src/test/bootstrapSuperAdmin.test.ts
import { readFileSync } from 'node:fs';
import {
  InMemoryWorkspaceRepository,
  createBootstrapService,
  parseBootstrapAllowlist,
} from '../../api/_lib/workspaceBootstrap.js';
import { InMemoryBillingRepository } from '../../api/_lib/billingStore.js';
import {
  isAuthStorageKey,
  shouldTriggerBootstrap,
} from '../services/workspaceBootstrap';

let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL  ${name}`); }
}

const OWNER_EMAIL = 'owner@example.id';
const OWNER_ID = '30a91731-a2cd-4527-86df-134b6ee4a831';
const USER_EMAIL = 'pengguna@example.id';
const USER_ID = 'user-aaaaaaaa-0001';

function read(rel: string): string {
  return readFileSync(new URL(rel, import.meta.url), 'utf8');
}

console.log('=== [1] Reproduksi: pemicu lama buta terhadap sesi instance lain ===');
{
  // Model pemicu lama: efek hanya berjalan saat state `user` instance lib
  // berubah. Sesi yang ditulis instance services (login SlidingAuthCard)
  // tidak mengubah state itu pada tab yang sama (storage event tidak
  // menyala di tab asal) → bootstrap tidak pernah terpanggil.
  const libUserState: { id: string } | null = null; // lib belum tahu sesi
  const storageSessionUserId = OWNER_ID; // sesi NYATA ada di storage
  const oldTriggerFires = libUserState !== null && libUserState.id === storageSessionUserId;
  check('pemicu lama: sesi instance lain TIDAK memicu bootstrap (cacat)', oldTriggerFires === false);

  // Pemicu baru: resync membaca sesi dari storage (getSession instance
  // tunggal) → user terisi → bootstrap terpanggil tepat sekali.
  check('shouldTriggerBootstrap: user ada + belum bootstrap → picu', shouldTriggerBootstrap({ id: OWNER_ID }, null) === true);
  check('shouldTriggerBootstrap: sudah bootstrap user sama → tidak picu lagi', shouldTriggerBootstrap({ id: OWNER_ID }, OWNER_ID) === false);
  check('shouldTriggerBootstrap: tanpa user (Tamu/demo) → tidak picu', shouldTriggerBootstrap(null, null) === false);
  check('shouldTriggerBootstrap: user berganti → picu untuk user baru', shouldTriggerBootstrap({ id: USER_ID }, OWNER_ID) === true);
}

console.log('=== [2] Kunci storage auth untuk resync lintas-instance ===');
{
  check('kunci token supabase dikenali', isAuthStorageKey('sb-tjgadmctzwqgexdilekq-auth-token') === true);
  check('kunci lain diabaikan', isAuthStorageKey('ezrab-demo-role') === false);
  check('kunci null (clear) memicu resync', isAuthStorageKey(null) === true);
}

console.log('=== [3] Satu singleton klien Supabase (pin sumber) ===');
{
  const services = read('../services/supabaseClient.ts');
  const lib = read('../lib/supabase.ts');
  check('lib/supabase adalah pemilik createClient', /createClient\(/.test(lib));
  check('services/supabaseClient TIDAK membuat createClient sendiri', !/createClient\(/.test(services));
  check('services/supabaseClient mendelegasikan ke lib', /from '\.\.\/lib\/supabase'/.test(services));
}

console.log('=== [4] AuthContext: resync storage + peran server terekspos (pin sumber) ===');
{
  const ctx = read('../auth/AuthContext.tsx');
  check('AuthContext mendengar event storage', /addEventListener\('storage'/.test(ctx));
  check('AuthContext memakai isAuthStorageKey', /isAuthStorageKey/.test(ctx));
  check('AuthContext mengekspos serverRole', /serverRole/.test(ctx));
  check('bootstrap memakai shouldTriggerBootstrap', /shouldTriggerBootstrap/.test(ctx));
}

console.log('=== [5] Sesi owner allowlist → baris SUPER_ADMIN tertulis ===');
{
  const wsRepo = new InMemoryWorkspaceRepository();
  const service = createBootstrapService({
    workspaceRepo: wsRepo,
    billingRepo: new InMemoryBillingRepository(),
    allowlist: parseBootstrapAllowlist({ EZRAB_BOOTSTRAP_OWNER_EMAILS: OWNER_EMAIL } as any),
    sleep: () => Promise.resolve(),
  });
  const r1 = await service.bootstrap({ userId: OWNER_ID, email: OWNER_EMAIL });
  check('bootstrap owner ok', r1.ok === true);
  check('peran SUPER_ADMIN', r1.role === 'SUPER_ADMIN');
  check('baris workspace_members tertulis', wsRepo.memberships.size === 1);
  const row = [...wsRepo.memberships.values()][0];
  check('baris milik owner + SUPER_ADMIN + ACTIVE', row.user_id === OWNER_ID && row.role === 'SUPER_ADMIN' && row.status === 'ACTIVE');

  const r2 = await service.bootstrap({ userId: OWNER_ID, email: OWNER_EMAIL });
  check('panggilan kedua idempoten (created=false)', r2.ok === true && r2.created === false);
  check('tetap satu baris, tanpa workspace kedua', wsRepo.memberships.size === 1 && wsRepo.workspaces.size === 1);
  check('workspace sama pada panggilan kedua', r2.workspaceId === r1.workspaceId);
}

console.log('=== [6] Email non-allowlist → tanpa peran global ===');
{
  const wsRepo = new InMemoryWorkspaceRepository();
  const service = createBootstrapService({
    workspaceRepo: wsRepo,
    billingRepo: new InMemoryBillingRepository(),
    allowlist: parseBootstrapAllowlist({ EZRAB_BOOTSTRAP_OWNER_EMAILS: OWNER_EMAIL } as any),
    sleep: () => Promise.resolve(),
  });
  const r = await service.bootstrap({ userId: USER_ID, email: USER_EMAIL });
  check('pengguna biasa ok', r.ok === true);
  check('peran ESTIMATOR (bukan SUPER_ADMIN)', r.role === 'ESTIMATOR');
  check('tidak ada baris SUPER_ADMIN', [...wsRepo.memberships.values()].every((m) => m.role !== 'SUPER_ADMIN'));
}

console.log('=== [7] Tamu/demo & kegagalan tidak menulis / tidak mengunci ===');
{
  const wsRepo = new InMemoryWorkspaceRepository();
  const service = createBootstrapService({
    workspaceRepo: wsRepo,
    billingRepo: null,
    allowlist: parseBootstrapAllowlist({ EZRAB_BOOTSTRAP_OWNER_EMAILS: OWNER_EMAIL } as any),
    sleep: () => Promise.resolve(),
  });
  const anon = await service.bootstrap({ userId: null as any, email: null });
  check('tanpa userId → 401 AUTH_REQUIRED, tanpa tulisan', anon.ok === false && anon.status === 401 && wsRepo.memberships.size === 0);

  // Kegagalan backend: repo melempar → 503 jujur; klien memperlakukannya
  // non-blocking (login tetap bisa, percobaan berikutnya pada resync).
  const brokenRepo = new InMemoryWorkspaceRepository();
  brokenRepo.listMembershipsForUser = async () => { throw new Error('db_down'); };
  const broken = createBootstrapService({
    workspaceRepo: brokenRepo,
    billingRepo: null,
    allowlist: parseBootstrapAllowlist({ EZRAB_BOOTSTRAP_OWNER_EMAILS: OWNER_EMAIL } as any),
    sleep: () => Promise.resolve(),
  });
  const rb = await broken.bootstrap({ userId: OWNER_ID, email: OWNER_EMAIL });
  check('backend gagal → 503 BOOTSTRAP_BACKEND_ERROR (bukan sukses palsu)', rb.ok === false && rb.status === 503 && rb.error === 'BOOTSTRAP_BACKEND_ERROR');
  check('kegagalan tidak menulis baris', brokenRepo.memberships.size === 0);
}

console.log('=== [8] Allowlist tidak dikonfigurasi → fail-closed hak istimewa ===');
{
  const wsRepo = new InMemoryWorkspaceRepository();
  const service = createBootstrapService({
    workspaceRepo: wsRepo,
    billingRepo: null,
    allowlist: parseBootstrapAllowlist({} as any),
    sleep: () => Promise.resolve(),
  });
  const r = await service.bootstrap({ userId: OWNER_ID, email: OWNER_EMAIL });
  check('tanpa allowlist: owner TIDAK menjadi SUPER_ADMIN', r.ok === true && r.role === 'ESTIMATOR' && r.ownerAllowlistConfigured === false);
}

console.log(`\nbootstrapSuperAdmin: ${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
