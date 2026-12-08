/**
 * Tests: Diskusi Proyek EZRAB (keputusan owner 2026-12-08, mockup
 * ACC — calon Push #47).
 *
 * - Utas per kategori; balasan berurutan.
 * - Klien ditolak membaca utas internal DI LAPISAN DATA (daftar,
 *   baca langsung, balasan, penanda dibaca).
 * - Klien membuat utas Permintaan Klien dan melihat balasannya.
 * - Estimator membuat usulan dari utas → usulan menunggu + tautan
 *   tampil; total resmi tidak bergerak sebelum persetujuan.
 * - Kesimpulan tersemat (Estimator/Direksi); status berubah.
 * - Penanda belum dibaca bekerja per sesi role.
 * - Arahan Direksi tersemat di atas daftar.
 *
 * Run: npx tsx src/test/diskusiProyek.test.ts
 */
import { readFileSync } from 'node:fs';
import {
  createProposalFromThread,
  createThread,
  getThreadForActor,
  isThreadUnread,
  listThreadsForActor,
  markThreadRead,
  pinConclusion,
  proposalLinksForThread,
  replyToThread,
  resolveDiscussionActor,
  setThreadStatus,
  unreadCountForActor,
  type DiscussionActor,
  type DiscussionState,
} from '../roles/projectDiscussions';
import {
  applyChangeToItems,
  computeItemsTotal,
  decideProposal,
  pendingProposalsForProject,
  type RoleModelState,
} from '../roles/roleProposals';
import { dictionaries } from '../i18n/dictionaries';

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

const PROJECT = 'PRJ-DISKUSI-UJI';
const S = (roleId: string) => ({ roleId });
const PIN = true;
const NO_PIN = false;

const actorQs = resolveDiscussionActor({ session: S('qs'), pinVerifiedInTab: PIN, tryoutRole: null })!;
const actorEstimator = resolveDiscussionActor({ session: S('estimator'), pinVerifiedInTab: PIN, tryoutRole: null })!;
const actorEstimatorNoPin = resolveDiscussionActor({ session: S('estimator'), pinVerifiedInTab: NO_PIN, tryoutRole: null })!;
const actorDireksi = resolveDiscussionActor({ session: S('direksi'), pinVerifiedInTab: PIN, tryoutRole: null })!;
const actorKontraktor = resolveDiscussionActor({ session: S('kontraktor'), pinVerifiedInTab: PIN, tryoutRole: null })!;
const actorKlien = resolveDiscussionActor({ session: null, pinVerifiedInTab: false, tryoutRole: 'CLIENT' })!;
const actorSA = resolveDiscussionActor({ session: null, pinVerifiedInTab: false, tryoutRole: 'SUPER_ADMIN' })!;

check('aktor QS internal', actorQs.kind === 'internal' && actorQs.roleId === 'qs');
check('aktor Klien dari try-out CLIENT', actorKlien.kind === 'klien' && actorKlien.clientId === 'klien-demo');
check('aktor SA superadmin', actorSA.kind === 'superadmin');
check('tanpa sesi & tanpa try-out: aktor null', resolveDiscussionActor({ session: null, pinVerifiedInTab: false, tryoutRole: null }) === null);
check('try-out CLIENT menang atas sesi PIN Estimator', resolveDiscussionActor({ session: S('estimator'), pinVerifiedInTab: PIN, tryoutRole: 'CLIENT' })!.kind === 'klien');

const T0 = '2026-12-08T10:00:00.000Z';
const T1 = '2026-12-08T10:05:00.000Z';
const T2 = '2026-12-08T10:10:00.000Z';
const T3 = '2026-12-08T10:15:00.000Z';
const T4 = '2026-12-08T10:20:00.000Z';

let disc: DiscussionState = { threads: [] };
let roleState: RoleModelState = { proposals: [], history: [], finalApprovals: [] };

// --- Buat utas per kategori -------------------------------------------------
const rHarga = createThread(disc, actorQs, {
  projectId: PROJECT, category: 'harga-material', visibility: 'internal',
  title: 'Harga besi D13 minggu ini', openingMessage: 'Supplier A naik 4% jadi Rp15.800/kg. Supplier B masih Rp15.200 tapi stok terbatas.',
  target: 'estimator', now: T0,
});
check('QS membuat utas Harga Material internal', rHarga.ok && !!rHarga.thread);
disc = rHarga.state;
const hargaId = rHarga.thread!.id;
check('utas harga berstatus terbuka', rHarga.thread!.status === 'terbuka');
check('pesan pembuka tercatat sebagai pesan pertama', rHarga.thread!.messages.length === 1 && rHarga.thread!.messages[0].authorKey === 'role:qs');

const rArahan = createThread(disc, actorDireksi, {
  projectId: PROJECT, category: 'arahan-direksi', visibility: 'internal',
  title: 'Target serah terima Maret', openingMessage: 'Jadwal dipadatkan, lembur struktur diizinkan.', now: T1,
});
check('Direksi membuat Arahan Direksi', rArahan.ok);
disc = rArahan.state;

const rArahanQs = createThread(disc, actorQs, {
  projectId: PROJECT, category: 'arahan-direksi', visibility: 'internal',
  title: 'Arahan palsu', openingMessage: 'Coba-coba.', now: T1,
});
check('QS ditolak membuat kategori Arahan Direksi', !rArahanQs.ok);

const rTeknis = createThread(disc, actorKontraktor, {
  projectId: PROJECT, category: 'teknis', visibility: 'internal',
  title: 'Mutu beton kolom', openingMessage: 'Kolom lantai 1 sebaiknya K-300.', now: T1,
});
check('Kontraktor membuat utas Teknis', rTeknis.ok);
disc = rTeknis.state;

const rJadwal = createThread(disc, actorEstimator, {
  projectId: PROJECT, category: 'jadwal', visibility: 'internal',
  title: 'Jadwal pengecoran', openingMessage: 'Pengecoran pelat dimajukan ke Kamis.', now: T1,
});
check('Estimator membuat utas Jadwal', rJadwal.ok);
disc = rJadwal.state;

const rUmum = createThread(disc, actorQs, {
  projectId: PROJECT, category: 'umum', visibility: 'klien',
  title: 'Info umum proyek', openingMessage: 'Pagar proyek dipasang minggu ini.', now: T1,
});
check('utas Umum dengan Klien membawa clientOwnerId demo', rUmum.ok && rUmum.thread!.clientOwnerId === 'klien-demo');
disc = rUmum.state;

check('judul kosong ditolak', !createThread(disc, actorQs, { projectId: PROJECT, category: 'umum', visibility: 'internal', title: '  ', openingMessage: 'x' }).ok);
check('pesan pembuka kosong ditolak', !createThread(disc, actorQs, { projectId: PROJECT, category: 'umum', visibility: 'internal', title: 'x', openingMessage: ' ' }).ok);

// --- Arahan tersemat di atas ------------------------------------------------
const listEstimator = listThreadsForActor(disc, PROJECT, actorEstimator);
check('role internal melihat semua utas proyek', listEstimator.length === 5);
check('Arahan Direksi tersemat paling atas daftar', listEstimator[0].category === 'arahan-direksi');

// --- Klien: penolakan lapisan data ------------------------------------------
const listKlien = listThreadsForActor(disc, PROJECT, actorKlien);
check('Klien hanya melihat utas dengan-Klien miliknya', listKlien.length === 1 && listKlien[0].id === rUmum.thread!.id);
check('Klien ditolak membaca utas internal langsung by-id', !getThreadForActor(disc, hargaId, actorKlien).ok);
check('Klien ditolak membaca arahan internal', !getThreadForActor(disc, rArahan.thread!.id, actorKlien).ok);
check('Klien ditolak membalas utas internal', !replyToThread(disc, hargaId, actorKlien, 'halo').ok);
check('Klien ditolak menandai dibaca utas internal', !markThreadRead(disc, hargaId, actorKlien).ok);
check('Klien ditolak mengubah status', !setThreadStatus(disc, rUmum.thread!.id, actorKlien, 'selesai').ok);
check('Klien ditolak menyematkan kesimpulan', !pinConclusion(disc, rUmum.thread!.id, actorKlien, 'keputusan').ok);

// --- Klien membuat Permintaan Klien -----------------------------------------
const rKlien = createThread(disc, actorKlien, {
  projectId: PROJECT, category: 'harga-material', visibility: 'internal',
  title: 'Keramik ruang tamu', openingMessage: 'Tolong ganti keramik ruang tamu jadi 60x60 motif marmer.', now: T2,
});
check('Klien membuat utas — kategori dipaksa Permintaan Klien', rKlien.ok && rKlien.thread!.category === 'permintaan-klien');
check('utas Klien dipaksa visibilitas klien + pemilik demo', rKlien.thread!.visibility === 'klien' && rKlien.thread!.clientOwnerId === 'klien-demo');
disc = rKlien.state;
const klienThreadId = rKlien.thread!.id;

const rBalasEst = replyToThread(disc, klienThreadId, actorEstimator, 'Siap, saya buatkan usulannya — selisihnya saya hitung dulu.', T3);
check('Estimator membalas utas Klien', rBalasEst.ok);
disc = rBalasEst.state;
const klienView = getThreadForActor(disc, klienThreadId, actorKlien);
check('Klien melihat balasan Estimator di utasnya', klienView.ok && klienView.thread!.messages.length === 2 && klienView.thread!.messages[1].authorKey === 'role:estimator');

// --- Balasan berurutan --------------------------------------------------------
const rB1 = replyToThread(disc, hargaId, actorKontraktor, 'B bisa kirim 2 ton minggu ini, sisanya minggu depan.', T2);
disc = rB1.state;
const rB2 = replyToThread(disc, hargaId, actorEstimator, 'Ambil B untuk tahap ini. Saya buat usulannya sekarang.', T3);
disc = rB2.state;
const hargaThread = getThreadForActor(disc, hargaId, actorQs).thread!;
check('balasan berurutan QS→Kontraktor→Estimator', hargaThread.messages.map((m) => m.authorKey).join(',') === 'role:qs,role:kontraktor,role:estimator');
check('balasan kosong ditolak', !replyToThread(disc, hargaId, actorQs, '   ').ok);

// --- Penanda belum dibaca per sesi --------------------------------------------
check('utas harga belum dibaca Estimator sesudah balasan Kontraktor+Estimator? (Estimator penulis terakhir: tidak)', !isThreadUnread(hargaThread, actorEstimator));
check('utas harga belum dibaca QS (balasan orang lain sesudah baca terakhir)', isThreadUnread(hargaThread, actorQs));
check('jumlah belum dibaca QS > 0', unreadCountForActor(disc, PROJECT, actorQs) >= 1);
const rRead = markThreadRead(disc, hargaId, actorQs, T4);
check('QS membuka utas → terbaca untuk sesi QS', rRead.ok && !isThreadUnread(rRead.thread!, actorQs));
disc = rRead.state;
check('penanda QS tidak menghapus penanda Kontraktor', isThreadUnread(getThreadForActor(disc, hargaId, actorKontraktor).thread!, actorKontraktor));
check('Klien: utas permintaannya belum dibaca sesudah balasan Estimator', isThreadUnread(getThreadForActor(disc, klienThreadId, actorKlien).thread!, actorKlien));

// --- Status & kesimpulan -------------------------------------------------------
const rStatus = setThreadStatus(disc, hargaId, actorEstimator, 'menunggu-keputusan', T4);
check('Estimator mengubah status ke Menunggu keputusan', rStatus.ok && rStatus.thread!.status === 'menunggu-keputusan');
disc = rStatus.state;

check('QS ditolak menyematkan kesimpulan', !pinConclusion(disc, hargaId, actorQs, 'pakai B').ok);
check('Estimator sesi pulihan (tanpa PIN) ditolak menyematkan kesimpulan', !pinConclusion(disc, hargaId, actorEstimatorNoPin, 'pakai B').ok);
const rPin = pinConclusion(disc, hargaId, actorEstimator, 'Pakai Supplier B Rp15.200/kg untuk 2 ton tahap 1.', T4);
check('Estimator menyematkan kesimpulan', rPin.ok && rPin.thread!.conclusion!.body.includes('Supplier B'));
disc = rPin.state;
const rPinDir = pinConclusion(disc, rArahan.thread!.id, actorDireksi, 'Serah terima Maret disetujui, lembur struktur diizinkan.', T4);
check('Direksi menyematkan kesimpulan arahan', rPinDir.ok);
disc = rPinDir.state;
const rDone = setThreadStatus(disc, rArahan.thread!.id, actorDireksi, 'selesai', T4);
check('status Selesai tercatat', rDone.ok && rDone.thread!.status === 'selesai');
disc = rDone.state;

// --- Jembatan usulan: total tidak bergerak sebelum persetujuan -----------------
const items = [
  { id: 'item-besi', description: 'Besi beton D13', volume: 100, unitPrice: 15800 },
  { id: 'item-gal', description: 'Galian tanah', volume: 10, unitPrice: 20000 },
];
const totalBefore = computeItemsTotal(items);
check('total awal 1.780.000', totalBefore === 1780000);

const propKlien = createProposalFromThread({
  discussionState: disc, roleState, threadId: klienThreadId, actor: actorKlien,
  session: null, pinVerifiedInTab: false, tryoutRole: 'CLIENT',
  item: items[0], field: 'unitPrice', newValue: 15200,
});
check('Klien ditolak membuat usulan dari diskusi', !propKlien.ok);

const propDireksi = createProposalFromThread({
  discussionState: disc, roleState, threadId: hargaId, actor: actorDireksi,
  session: S('direksi'), pinVerifiedInTab: PIN, tryoutRole: null,
  item: items[0], field: 'unitPrice', newValue: 15200,
});
check('Direksi ditolak membuat usulan dari diskusi (gerbang edit resmi)', !propDireksi.ok);

const propSama = createProposalFromThread({
  discussionState: disc, roleState, threadId: hargaId, actor: actorQs,
  session: S('qs'), pinVerifiedInTab: PIN, tryoutRole: null,
  item: items[0], field: 'unitPrice', newValue: 15800,
});
check('usulan bernilai sama ditolak jujur', !propSama.ok);

const propQs = createProposalFromThread({
  discussionState: disc, roleState, threadId: hargaId, actor: actorQs,
  session: S('qs'), pinVerifiedInTab: PIN, tryoutRole: null,
  item: items[0], field: 'unitPrice', newValue: 15200, now: T4,
});
check('QS membuat usulan harga dari utas', propQs.ok && propQs.proposals!.length === 1);
disc = propQs.discussionState;
roleState = propQs.roleState;
const usulan = propQs.proposals![0];
check('usulan berstatus menunggu', usulan.status === 'menunggu');
check('usulan tertaut ke diskusi (note + proposalIds)', (usulan.note ?? '').includes('Harga besi D13') && propQs.thread!.proposalIds.includes(usulan.id));
check('tautan usulan tampil di utas dengan status menunggu', proposalLinksForThread(roleState, propQs.thread!)[0].status === 'menunggu');
check('pesan sistem usulan tercatat di utas', propQs.thread!.messages.some((m) => m.kind === 'sistem' && m.body.includes('menunggu persetujuan Estimator')));
check('total resmi TIDAK bergerak sebelum persetujuan', computeItemsTotal(items) === totalBefore);
check('usulan masuk antrean menunggu proyek', pendingProposalsForProject(roleState, PROJECT).length === 1);

// Persetujuan Estimator menggerakkan total lewat jalur yang ada.
const decided = decideProposal(roleState, usulan.id, 'disetujui', S('estimator'), PIN);
check('Estimator menyetujui usulan dari diskusi', decided.ok && !!decided.change);
roleState = decided.state;
const itemsAfter = applyChangeToItems(items, decided.change!);
check('sesudah persetujuan total bergerak ke 1.720.000', computeItemsTotal(itemsAfter) === 1720000);
check('tautan usulan kini berstatus disetujui', proposalLinksForThread(roleState, getThreadForActor(disc, hargaId, actorQs).thread!)[0].status === 'disetujui');

// Estimator lewat jembatan diskusi juga melewati antrean usulan (jejak keputusan).
const propEst = createProposalFromThread({
  discussionState: disc, roleState, threadId: klienThreadId, actor: actorEstimator,
  session: S('estimator'), pinVerifiedInTab: PIN, tryoutRole: null,
  item: itemsAfter[1], field: 'unitPrice', newValue: 21000, now: T4,
});
check('Estimator membuat usulan dari utas Klien → menunggu', propEst.ok && propEst.proposals![0].status === 'menunggu');
disc = propEst.discussionState;
roleState = propEst.roleState;
check('total resmi tetap tidak bergerak dari usulan Estimator via diskusi', computeItemsTotal(itemsAfter) === 1720000);
check('utas Klien berubah status menunggu-keputusan sesudah usulan', propEst.thread!.status === 'menunggu-keputusan');
check('Klien melihat tautan usulan di utasnya', proposalLinksForThread(roleState, getThreadForActor(disc, klienThreadId, actorKlien).thread!).length === 1);

const propEstNoPin = createProposalFromThread({
  discussionState: disc, roleState, threadId: hargaId, actor: actorEstimatorNoPin,
  session: S('estimator'), pinVerifiedInTab: NO_PIN, tryoutRole: null,
  item: itemsAfter[0], field: 'unitPrice', newValue: 15000,
});
check('Estimator tanpa PIN ditolak membuat usulan (perlu-pin jujur)', !propEstNoPin.ok && (propEstNoPin.reason ?? '').includes('PIN'));

// --- SA melihat semua -----------------------------------------------------------
check('SA melihat semua utas termasuk internal', listThreadsForActor(disc, PROJECT, actorSA).length === 6);
check('proyek lain tidak bocor', listThreadsForActor(disc, 'PRJ-LAIN', actorSA).length === 0);

// --- i18n 4 bahasa ---------------------------------------------------------------
const diskusiKeys = [
  'title', 'new_thread', 'cat_harga_material', 'cat_permintaan_klien', 'cat_arahan_direksi',
  'cat_teknis', 'cat_jadwal', 'cat_umum', 'status_terbuka', 'status_menunggu', 'status_selesai',
  'vis_internal', 'vis_klien', 'conclusion', 'create_proposal', 'proposal_waiting', 'client_note',
];
for (const lang of ['id', 'en', 'zh', 'ms'] as const) {
  const block = (dictionaries[lang] as Record<string, unknown>).diskusi as Record<string, string> | undefined;
  check(`kamus ${lang} punya blok diskusi lengkap`, !!block && diskusiKeys.every((k) => typeof block[k] === 'string' && block[k].length > 0));
}

// --- Pemasangan UI ----------------------------------------------------------------
const rabView = read('src/components/rab/RabEstimasiView.tsx');
check('RabEstimasiView memasang ProjectDiscussionPanel di samping RoleProposalPanel',
  rabView.includes("from '../roles/ProjectDiscussionPanel'") && rabView.includes('<ProjectDiscussionPanel'));
const panel = read('src/components/roles/ProjectDiscussionPanel.tsx');
check('panel memakai lapisan data projectDiscussions (bukan filter UI saja)',
  panel.includes('listThreadsForActor') && panel.includes('createProposalFromThread'));
check('panel tidak menulis angka RAB langsung', !panel.includes('updateRabItemFull'));

console.log(`diskusiProyek: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
