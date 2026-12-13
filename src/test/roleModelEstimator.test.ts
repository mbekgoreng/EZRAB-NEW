/**
 * Tests: Model role owner 2026-12-08 — Estimator editor resmi, role
 * lain mengusulkan, update harga butuh persetujuan Estimator, riwayat
 * sebelum → sesudah, Direksi persetujuan akhir, Klien terpisah.
 *
 * Run: npx tsx src/test/roleModelEstimator.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  ROLE_ACCOUNTS,
  getRoleAccount,
  resolveCapability,
  verifyRolePin,
} from '../auth/roleAccounts';
import {
  addProposals,
  applyChangeToItems,
  buildProposalsFromUpdates,
  canApproveFinal,
  canApproveProposals,
  canEditOfficial,
  canPropose,
  canViewHistory,
  computeItemsTotal,
  decideFinalApproval,
  decideOfficialEdit,
  decideProposal,
  finalApprovalForProject,
  historyForProject,
  pendingProposalsForProject,
  recordHistory,
  type RoleModelState,
} from '../roles/roleProposals';
import { canTryout, tryoutMenuAccess } from '../roles/serverRoleTryout';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const S = (roleId: string) => ({ roleId });
const PIN = true;
const NO_PIN = false;

// --- Matriks izin -----------------------------------------------------------
check('6 akun role demo termasuk Direksi', ROLE_ACCOUNTS.length === 6 && !!getRoleAccount('direksi'));
check('PIN Direksi 666666 terverifikasi', verifyRolePin('direksi', '666666'));
check('PIN Direksi salah ditolak', !verifyRolePin('direksi', '111111'));

check('Estimator + PIN: edit-official true', canEditOfficial(S('estimator'), PIN));
check('Estimator tanpa PIN tab: edit-official false (R1)', !canEditOfficial(S('estimator'), NO_PIN));
for (const role of ['qs', 'kontraktor', 'konsultan', 'team', 'direksi']) {
  check(`${role} + PIN: edit-official false`, !canEditOfficial(S(role), PIN));
}
for (const role of ['qs', 'kontraktor', 'konsultan', 'team']) {
  check(`${role}: propose-changes true`, canPropose(S(role), PIN));
  check(`${role}: approve-proposals false`, !canApproveProposals(S(role), PIN));
  check(`${role}: keputusan edit resmi = usulan`, decideOfficialEdit(S(role), PIN) === 'usulan');
}
check('Estimator: keputusan edit resmi = langsung', decideOfficialEdit(S('estimator'), PIN) === 'langsung');
check('Direksi: keputusan edit resmi = ditolak (tanpa jalur edit)', decideOfficialEdit(S('direksi'), PIN) === 'ditolak');
check('Direksi: propose-changes false', !canPropose(S('direksi'), PIN));
check('Direksi + PIN: approve-final true', canApproveFinal(S('direksi'), PIN));
check('Direksi tanpa PIN: approve-final false (R1)', !canApproveFinal(S('direksi'), NO_PIN));
check('Estimator: approve-final false (akhir milik Direksi)', !canApproveFinal(S('estimator'), PIN));
check('Estimator + PIN: approve-proposals true', canApproveProposals(S('estimator'), PIN));
check('Semua role internal: view-history true', ['qs', 'estimator', 'kontraktor', 'konsultan', 'team', 'direksi'].every((r) => canViewHistory(S(r), PIN)));
check('Tanpa sesi: keputusan = tanpa-sesi (perilaku lama)', decideOfficialEdit(null, PIN) === 'tanpa-sesi');
check('Tanpa sesi: semua capability false', !resolveCapability(null, 'edit-official', PIN) && !resolveCapability(null, 'propose-changes', PIN));
check('Capability tak dikenal ditolak', !resolveCapability(S('estimator'), 'edit-segalanya', PIN));

// Verifikasi harga pasar kini persetujuan Estimator saja.
check('Konsultan: verify-prices tidak lagi dimiliki', !resolveCapability(S('konsultan'), 'verify-prices', PIN));
check('Team: verify-prices tidak lagi dimiliki', !resolveCapability(S('team'), 'verify-prices', PIN));
check('Estimator: verify-prices tetap true', resolveCapability(S('estimator'), 'verify-prices', PIN));

// Klien (try-out CLIENT): tanpa jalur edit.
check('Klien: canTryout edit false', !canTryout('CLIENT', 'edit'));
check('Klien: menu RAB read-only', tryoutMenuAccess('CLIENT', 'rab-spreadsheet') === 'read');
check('Klien: chat tulis false', !canTryout('CLIENT', 'chat'));

// Fokus per role terdefinisi & menunjuk menu nyata.
const KNOWN_MENUS = ['qto-rekap', 'rab-spreadsheet', 'rab-kurva-s', 'rab-rekapitulasi', 'manajemen-proyek'];
check(
  'Setiap role punya focusMenu nyata + capabilityLine',
  ROLE_ACCOUNTS.every((r) => KNOWN_MENUS.includes(r.focusMenu) && r.capabilityLine.length > 10 && r.focusLabel.length > 5),
);

// --- Siklus usulan → persetujuan → riwayat ---------------------------------
const items = [
  { id: 'it-1', description: 'Galian tanah', volume: 10, unitPrice: 100_000 },
  { id: 'it-2', description: 'Pasangan bata', volume: 20, unitPrice: 50_000 },
];
const total0 = computeItemsTotal(items);
check('Total awal Σ volume×harga = 2.000.000', total0 === 2_000_000);

let state: RoleModelState = { proposals: [], history: [], finalApprovals: [] };
const proposals = buildProposalsFromUpdates({
  projectId: 'prj-1',
  item: items[0],
  updates: { unitPrice: 120_000 },
  proposedBy: 'qs',
  now: '2026-12-08T03:00:00.000Z',
});
check('Usulan harga QS terbentuk 1', proposals.length === 1);
check('Usulan menyimpan nilai lama resmi', proposals[0].oldValue === 100_000 && proposals[0].newValue === 120_000);
check('Usulan berstatus menunggu', proposals[0].status === 'menunggu');
state = addProposals(state, proposals);
check('Antrean menunggu proyek = 1', pendingProposalsForProject(state, 'prj-1').length === 1);
check('Total resmi tidak bergerak sebelum disetujui', computeItemsTotal(items) === total0);

// Role pengusul tidak bisa menyetujui usulannya sendiri.
const selfApprove = decideProposal(state, proposals[0].id, 'disetujui', S('qs'), PIN);
check('QS menyetujui usulan sendiri ditolak', !selfApprove.ok && selfApprove.change === undefined);
const direksiApprove = decideProposal(state, proposals[0].id, 'disetujui', S('direksi'), PIN);
check('Direksi menyetujui usulan harga ditolak (milik Estimator)', !direksiApprove.ok);
const noPinApprove = decideProposal(state, proposals[0].id, 'disetujui', S('estimator'), NO_PIN);
check('Estimator tanpa PIN tab tidak bisa menyetujui (R1)', !noPinApprove.ok);

// Estimator menyetujui → perubahan diterapkan → total bergerak → riwayat.
const approved = decideProposal(state, proposals[0].id, 'disetujui', S('estimator'), PIN, '2026-12-08T03:05:00.000Z');
check('Estimator menyetujui usulan: ok + change', approved.ok && approved.change?.value === 120_000);
state = approved.state;
const itemsAfter = applyChangeToItems(items, approved.change!);
const totalAfter = computeItemsTotal(itemsAfter);
check('Total sesudah persetujuan = 2.200.000', totalAfter === 2_200_000);
state = recordHistory(state, {
  projectId: 'prj-1',
  proposalId: proposals[0].id,
  itemId: 'it-1',
  itemLabel: 'Galian tanah',
  field: 'unitPrice',
  before: 100_000,
  after: 120_000,
  totalBefore: total0,
  totalAfter,
  approvedBy: 'estimator',
  source: 'usulan',
  at: '2026-12-08T03:05:01.000Z',
});
const hist = historyForProject(state, 'prj-1');
check('Riwayat sebelum → sesudah tercatat', hist.length === 1 && hist[0].before === 100_000 && hist[0].after === 120_000 && hist[0].totalBefore === total0 && hist[0].totalAfter === totalAfter);
check('Antrean kosong sesudah keputusan', pendingProposalsForProject(state, 'prj-1').length === 0);
const reDecide = decideProposal(state, proposals[0].id, 'ditolak', S('estimator'), PIN);
check('Usulan yang sudah diputuskan tidak bisa diputuskan ulang', !reDecide.ok);

// Penolakan tidak mengubah apa pun.
const volProposals = buildProposalsFromUpdates({
  projectId: 'prj-1',
  item: itemsAfter[1],
  updates: { volume: 25 },
  proposedBy: 'kontraktor',
});
state = addProposals(state, volProposals);
const rejected = decideProposal(state, volProposals[0].id, 'ditolak', S('estimator'), PIN);
check('Penolakan: ok tanpa change', rejected.ok && rejected.change === undefined);
check('Penolakan: total tidak berubah', computeItemsTotal(itemsAfter) === totalAfter);
// Fix46-B4 (pin berubah, alasan tertulis): persetujuan akhir Direksi
// kini terblokir selama usulan menunggu — penolakan wajib ter-commit
// ke state sebelum final diuji. Sebelumnya state basi menyimpan
// usulan 'menunggu' dan final lama tetap lolos (persis cacat B4).
// Bukti pristine d2e2732: suite ini 77/77 di worktree bersih.
state = rejected.state;

// Nilai sama tidak menjadi usulan.
check(
  'Edit nilai sama tidak membuat usulan',
  buildProposalsFromUpdates({ projectId: 'prj-1', item: items[0], updates: { unitPrice: 100_000 }, proposedBy: 'team' }).length === 0,
);

// Persetujuan akhir Direksi.
check('Status akhir awal menunggu', finalApprovalForProject(state, 'prj-1').status === 'menunggu');
const estFinal = decideFinalApproval(state, 'prj-1', 'disetujui', S('estimator'), PIN);
check('Estimator memberi persetujuan akhir ditolak', !estFinal.ok);
const dirFinal = decideFinalApproval(state, 'prj-1', 'disetujui', S('direksi'), PIN);
check('Direksi memberi persetujuan akhir ok', dirFinal.ok);
state = dirFinal.state;
check('Status akhir tercatat disetujui Direksi', finalApprovalForProject(state, 'prj-1').status === 'disetujui' && finalApprovalForProject(state, 'prj-1').by === 'direksi');

// --- Pin permukaan UI --------------------------------------------------------
const panel = read('src/components/auth/RoleLoginPanel.tsx');
// ROLEPANELFIT (pin berubah, alasan tertulis): grid pindah ke
// role-panel.css (kelas .role-grid) saat panel dibuat menyesuaikan
// luas layar — aturan auto-fit 2 kolomnya sama.
const panelCss = read('src/components/auth/role-panel.css');
check('Panel: grid auto-fit 2 kolom lebar', panelCss.includes('repeat(auto-fit, minmax(min(300px, 100%), 1fr))'));
// I18N (pin berubah, alasan tertulis): baris kemampuan kini dari kamus
// landing.role_<id>_cap (nilai id identik capabilityLine roleAccounts).
const dictSrc = read('src/i18n/dictionaries.ts');
check(
  'Panel: baris kemampuan nyata per kartu',
  panel.includes("roleText(role.id, 'cap')") &&
    ROLE_ACCOUNTS.every((r) => dictSrc.includes(`role_${r.id}_cap: '${r.capabilityLine}'`)),
);
check('Panel: strip klien terpisah + masuk sebagai klien', panel.includes("t('auth.klien_judul')") && panel.includes("storeTryoutRole('CLIENT')"));
check('Panel: Direksi memakai ubin inisial (tanpa gambar karangan)', panel.includes('ROLE_INITIALS') && panel.includes("direksi: 'DR'"));
const routePage = read('src/components/auth/AuthRoutePage.tsx');
// ROLEPANELFIT (pin berubah, alasan tertulis): lebar kini dibatasi
// 94vw + tinggi maks 92dvh agar kotak menyesuaikan luas layar dan
// strip Klien tidak terpotong (perintah owner 2026-12-09).
check('Kartu role lebih lebar 880px', routePage.includes("width: 'min(880px, 94vw)'") && routePage.includes("maxHeight: '92dvh'"));

const rabView = read('src/components/rab/RabEstimasiView.tsx');
// Fix46-B (pin berubah, alasan tertulis): cabang usulan kini membaca
// gerbang terpadu decideOfficialEditGate (gate.kind), bukan decision lama.
check('Spreadsheet: edit non-Estimator menjadi usulan', rabView.includes("gate.kind === 'usulan'") && rabView.includes('menunggu persetujuan Estimator'));
check('Spreadsheet: panel Usulan & Persetujuan terpasang', rabView.includes('<RoleProposalPanel'));
check('Spreadsheet: edit langsung Estimator mencatat riwayat', rabView.includes("source: 'langsung-estimator'"));
check('Spreadsheet: tambah/hapus item resmi digerbang Estimator', rabView.includes('guardOfficialItemChange') && rabView.includes("guardOfficialItemChange('Menambah item')") && rabView.includes("guardOfficialItemChange('Menghapus item')"));

const proposalPanel = read('src/components/roles/RoleProposalPanel.tsx');
check('Panel usulan: tombol setujui/tolak Estimator', proposalPanel.includes('handleDecide') && proposalPanel.includes('Setujui'));
check('Panel usulan: riwayat sebelum → sesudah tampil', proposalPanel.includes('Riwayat perubahan (sebelum → sesudah)'));
check('Panel usulan: persetujuan akhir Direksi', proposalPanel.includes('handleFinal') && proposalPanel.includes('Setujui final'));

const marketPanel = read('src/components/ahsp/MarketReferencePanel.tsx');
check('Verifikasi harga pasar = approve-proposals (Estimator)', marketPanel.includes("hasCapability('approve-proposals')"));

const workspace = read('src/components/dashboard/WorkspaceView.tsx');
check('Workspace: fokus role diarahkan sekali per sesi', workspace.includes('ezrab_role_focus_') && workspace.includes('activeRole.focusMenu'));
check('Workspace: banner fokus role tampil', workspace.includes('activeRole.focusLabel'));

const dict = read('src/i18n/dictionaries.ts');
check('i18n strip klien 4 bahasa', (dict.match(/klien_judul:/g) ?? []).length === 4 && (dict.match(/masuk_klien:/g) ?? []).length === 4);

console.log(`\nroleModelEstimator: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
