/**
 * fix47DireksiGate.test.ts — regresi live Push #46 (2026-12-08):
 * edit harga sebagai Direksi TERSIMPAN (toast "Perubahan sel
 * disimpan", total bergerak, riwayat berlabel "edit langsung
 * Estimator") padahal header role aktif Direksi. Urutan sesi live:
 * Estimator PIN menyetujui usulan → keluar → Direksi PIN → setujui
 * final berhasil → edit harga lolos.
 *
 * Akar terbukti (repro pra-perbaikan di snapshot Fix47):
 * 1. Pilihan try-out eksplisit ESTIMATOR tertinggal di localStorage
 *    tidak pernah dibersihkan login PIN/logout, dan
 *    decideOfficialEditGate memeriksa try-out SEBELUM sesi PIN —
 *    try-out ESTIMATOR memperlebar sesi Direksi menjadi 'langsung'.
 *    Persetujuan akhir Direksi tetap berhasil karena jalurnya hanya
 *    memblokir try-out CLIENT — persis pola bukti live.
 * 2. Total riwayat memakai Σ volume×harga mentah
 *    (computeItemsTotal) sedangkan total resmi tampil memakai
 *    Σ exportItemAmount (amount terbulatkan per item) — selisih Rp2
 *    konsisten pada bukti live.
 *
 * Perbaikan: sesi PIN aktif adalah otoritas commit (try-out hanya
 * mempersempit); login/logout PIN membersihkan try-out eksplisit;
 * aktor riwayat = pelaku sesi aktif; total riwayat =
 * computeOfficialTotal (sumber yang sama dengan total tampil).
 *
 * Jalankan: npx --yes tsx src/test/fix47DireksiGate.test.ts
 */
import { readFileSync } from 'node:fs';
import { clearExplicitTryoutRole, readExplicitTryoutRole } from '../roles/serverRoleTryout';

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
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

async function main(): Promise<void> {
  const {
    addProposals,
    buildProposalsFromUpdates,
    computeItemsTotal,
    computeOfficialTotal,
    decideFinalApproval,
    decideOfficialEditGate,
    decideProposal,
    historyForProject,
    recordHistory,
  } = await import('../roles/roleProposals');
  type RoleModelState = import('../roles/roleProposals').RoleModelState;
  const { exportItemAmount } = await import('../export/priceIntegrity');
  const { buildRabCellUpdates } = await import('../components/rab/rabCellEdit');
  const { getRoleAccount } = await import('../auth/roleAccounts');

  const displayedTotal = (items: readonly any[]): number =>
    items.reduce((acc, it) => acc + (exportItemAmount(it) ?? 0), 0);

  console.log('— Bagian A: urutan sesi live — Direksi selalu ditolak di gerbang commit —');
  check('A1 Estimator→keluar→Direksi (try-out ESTIMATOR tertinggal): ditolak, total diam', () => {
    // Urutan persis live Push #46: sesi PIN aktif Direksi, try-out
    // ESTIMATOR masih tersimpan dari pilihan sebelumnya.
    const gate = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: true, tryoutRole: 'ESTIMATOR' });
    assert(gate.kind === 'ditolak', `kind=${gate.kind} (pra-Fix47: langsung — edit Direksi tersimpan)`);
    assert(/Direksi tidak mengedit/i.test(gate.reason ?? ''), `alasan: ${gate.reason}`);
  });
  check('A2 QS→Direksi (try-out EDITOR tertinggal): ditolak', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: true, tryoutRole: 'EDITOR' });
    assert(gate.kind === 'ditolak', `kind=${gate.kind}`);
  });
  check('A3 Direksi tanpa sesi sebelumnya (try-out null): ditolak', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: true, tryoutRole: null });
    assert(gate.kind === 'ditolak', `kind=${gate.kind}`);
  });
  check('A4 Direksi sesi pulihan (PIN belum dimasukkan): ditolak, bukan langsung', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: false, tryoutRole: 'ESTIMATOR' });
    assert(gate.kind === 'ditolak', `kind=${gate.kind}`);
  });
  check('A5 QS PIN + try-out ESTIMATOR tertinggal: usulan QS (try-out tidak memperlebar)', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'qs' }, pinVerifiedInTab: true, tryoutRole: 'ESTIMATOR' });
    assert(gate.kind === 'usulan' && gate.proposedBy === 'qs', `gate=${JSON.stringify(gate)}`);
  });
  check('A6 kontrol positif — Estimator sesudah Direksi: langsung + aktor sesi aktif', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: 'ESTIMATOR' });
    assert(gate.kind === 'langsung' && gate.recordHistory === true, `kind=${gate.kind}`);
    assert(gate.actorRole === 'estimator', `actorRole=${gate.actorRole}`);
    assert(gate.actorName === getRoleAccount('estimator')?.name, `actorName=${gate.actorName}`);
    const clean = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: null });
    assert(clean.kind === 'langsung' && clean.actorRole === 'estimator', `bersih: ${clean.kind}`);
  });
  check('A7 try-out lihat-saja tetap mempersempit sesi Estimator (perilaku Fix46 utuh)', () => {
    assert(decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: 'CLIENT' }).kind === 'ditolak', 'CLIENT tidak mempersempit');
    assert(decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: 'DIREKSI' }).kind === 'ditolak', 'DIREKSI tidak mempersempit');
  });
  check('A8 tanpa sesi PIN: try-out memutuskan seperti sebelumnya', () => {
    const est = decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'ESTIMATOR' });
    assert(est.kind === 'langsung' && est.actorRole === 'ESTIMATOR' && est.actorName === 'Estimator', `ESTIMATOR: ${JSON.stringify(est)}`);
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'DIREKSI' }).kind === 'ditolak', 'tryout DIREKSI lolos');
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: 'SUPER_ADMIN' }).kind === 'tanpa-sesi', 'SUPER_ADMIN berubah');
    assert(decideOfficialEditGate({ session: null, pinVerifiedInTab: false, tryoutRole: null }).kind === 'tanpa-sesi', 'tamu berubah');
  });
  check('A9 urutan live penuh: final Direksi berhasil, edit Direksi ditolak, total tidak bergerak', () => {
    // Cermin Langkah 2 verifikasi Push #46: QS usul → Estimator
    // setujui → Direksi final → Direksi edit (harus ditolak).
    const items = [
      { id: 'it-1', description: 'Galian tanah', volume: 10, unitPrice: 20_000, amount: 200_000, totalPrice: 200_000 },
      { id: 'it-2', description: 'Pasangan bata', volume: 20, unitPrice: 50_000, amount: 1_000_000, totalPrice: 1_000_000 },
    ];
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    const props = buildProposalsFromUpdates({ projectId: 'prj-47', item: items[0], updates: { unitPrice: 22_000 }, proposedBy: 'qs' });
    st = addProposals(st, props);
    const ok = decideProposal(st, props[0].id, 'disetujui', { roleId: 'estimator' }, true);
    assert(ok.ok, 'persetujuan Estimator gagal');
    st = ok.state;
    const fin = decideFinalApproval(st, 'prj-47', 'disetujui', { roleId: 'direksi' }, true, undefined, 'ESTIMATOR');
    assert(fin.ok, `final Direksi gagal: ${fin.reason}`);
    const gate = decideOfficialEditGate({ session: { roleId: 'direksi' }, pinVerifiedInTab: true, tryoutRole: 'ESTIMATOR' });
    assert(gate.kind === 'ditolak', `edit Direksi lolos: ${gate.kind}`);
    assert(displayedTotal(items) === 1_200_000, 'total bergerak oleh edit Direksi');
  });

  console.log('— Bagian B: login/logout PIN membersihkan try-out eksplisit —');
  check('B1 clearExplicitTryoutRole menghapus kunci tersimpan', () => {
    const store = new Map<string, string>([['ezrab_server_role_tryout', 'ESTIMATOR']]);
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    assert(readExplicitTryoutRole() === 'ESTIMATOR', 'prasyarat try-out tidak terbaca');
    clearExplicitTryoutRole();
    assert(readExplicitTryoutRole() === null, 'try-out masih tersimpan sesudah dibersihkan');
  });
  check('B2 RoleContext: loginWithPin + logoutRole membersihkan try-out (pin sumber)', () => {
    const src = read('src/auth/RoleContext.tsx');
    assert(src.includes('clearExplicitTryoutRole'), 'RoleContext belum memakai clearExplicitTryoutRole');
    const loginBlock = src.slice(src.indexOf('const loginWithPin'), src.indexOf('const logoutRole'));
    assert(loginBlock.includes('clearExplicitTryoutRole()'), 'loginWithPin tidak membersihkan try-out');
    const logoutBlock = src.slice(src.indexOf('const logoutRole'), src.indexOf('const hasCapability'));
    assert(logoutBlock.includes('clearExplicitTryoutRole()'), 'logoutRole tidak membersihkan try-out');
  });
  check('B3 semua jalur commit membaca gerbang yang sama (pin sumber)', () => {
    for (const p of [
      'src/components/rab/RabEstimasiView.tsx',
      'src/components/inspector/WorkItemInspectorDrawer.tsx',
      'src/components/resources/ResourceLibraryView.tsx',
      'src/components/ahsp/AhspExplorerView.tsx',
      'src/components/mobile/MobileAhspExplorer.tsx',
    ]) {
      const src = read(p);
      assert(src.includes('decideOfficialEditGate') && src.includes('readExplicitTryoutRole()'), `${p} belum memakai gerbang terpadu`);
    }
    const market = read('src/components/ahsp/MarketReferencePanel.tsx');
    assert(market.includes('resolveProposalApproverState'), 'MarketReferencePanel verifikasi tidak digerbang penyetuju Estimator');
  });

  console.log('— Bagian C: aktor riwayat = pelaku sebenarnya —');
  check('C1 riwayat edit langsung membawa actorName sesi aktif; panel menampilkannya', () => {
    const gate = decideOfficialEditGate({ session: { roleId: 'estimator' }, pinVerifiedInTab: true, tryoutRole: null });
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    st = recordHistory(st, {
      projectId: 'prj-47', itemId: 'it-1', itemLabel: 'Galian tanah', field: 'unitPrice',
      before: 20_000, after: 22_000, totalBefore: 1_200_000, totalAfter: 1_220_000,
      approvedBy: 'estimator', actorName: gate.actorName, source: 'langsung-estimator',
    });
    const hist = historyForProject(st, 'prj-47');
    assert(hist[0].actorName === getRoleAccount('estimator')?.name, `actorName=${hist[0].actorName}`);
    const panel = read('src/components/roles/RoleProposalPanel.tsx');
    assert(panel.includes('h.actorName'), 'panel riwayat belum menampilkan actorName');
    assert(!panel.includes("'edit langsung Estimator'"), 'panel masih berlabel tetap Estimator');
  });

  console.log('— Bagian D: total riwayat == total resmi tampil (satu sumber) —');
  const fracItems = [
    { id: 'a', description: 'Dinding bata', volume: 167.89, unitPrice: 111_538, amount: Math.round(167.89 * 111_538), totalPrice: Math.round(167.89 * 111_538) },
    { id: 'b', description: 'Atap spandek pasir', volume: 117.23, unitPrice: 171_614, amount: Math.round(117.23 * 171_614), totalPrice: Math.round(117.23 * 171_614) },
    { id: 'c', description: 'Keramik', volume: 85.5, unitPrice: 104_309, amount: Math.round(85.5 * 104_309), totalPrice: Math.round(85.5 * 104_309) },
  ];
  check('D1 computeOfficialTotal == Σ exportItemAmount (total tampil), berbeda dari total mentah', () => {
    assert(computeOfficialTotal(fracItems) === displayedTotal(fracItems), 'computeOfficialTotal != total tampil');
    assert(computeItemsTotal(fracItems) !== displayedTotal(fracItems), 'fixture tidak menunjukkan drift dua sumber');
  });
  check('D2 sesudah persetujuan usulan: total riwayat == total resmi tampil persis', () => {
    // Cermin handleApplyApprovedChange: updates penuh (amount
    // terbulatkan) diterapkan, total sesudah diukur dari item hasil.
    const totalBefore = computeOfficialTotal(fracItems);
    const updates = buildRabCellUpdates(fracItems[0] as any, 'unitPrice', '120000');
    const afterItems = fracItems.map((i) => (i.id === 'a' ? { ...i, ...updates } : i));
    const totalAfter = computeOfficialTotal(afterItems);
    let st: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
    st = recordHistory(st, {
      projectId: 'prj-47', itemId: 'a', itemLabel: 'Dinding bata', field: 'unitPrice',
      before: 111_538, after: 120_000, totalBefore, totalAfter,
      approvedBy: 'estimator', actorName: 'Estimator', source: 'usulan',
    });
    const hist = historyForProject(st, 'prj-47');
    assert(hist[0].totalAfter === displayedTotal(afterItems), `riwayat=${hist[0].totalAfter} tampil=${displayedTotal(afterItems)}`);
    assert(hist[0].totalBefore === displayedTotal(fracItems), 'totalBefore riwayat != total tampil sebelum');
    assert(Number.isInteger(hist[0].totalAfter), 'total riwayat tidak bulat');
  });
  check('D3 jalur pencatat riwayat memakai computeOfficialTotal (pin sumber)', () => {
    const rab = read('src/components/rab/RabEstimasiView.tsx');
    assert(rab.includes('computeOfficialTotal'), 'RabEstimasiView belum memakai computeOfficialTotal');
    assert(!rab.includes('computeItemsTotal('), 'RabEstimasiView masih memakai total mentah untuk riwayat');
    const insp = read('src/components/inspector/WorkItemInspectorDrawer.tsx');
    assert(insp.includes('computeOfficialTotal') && !insp.includes('computeItemsTotal('), 'inspector masih memakai total mentah');
  });

  console.log(`\nfix47DireksiGate: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) {
    console.log('Failures:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
