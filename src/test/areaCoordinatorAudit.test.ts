/**
 * Suite regresi koordinator AUDIT FULL 2026-12-02 — perbaikan lintas-area:
 *  D-17 tanggal Kurva S konteks berlabuh tanggal proyek
 *  D-18 hapus/backup/duplikat proyek membawa jadwal+riwayat+storage
 *  D-19 progres kartu proyek diturunkan ulang dari bobot RAB
 *  D-11 ekspor spreadsheet/Chat AI melampirkan jadwal turunan
 *  E-12 dialog Quick Action lokal berjalan sampai selesai (resolver lokal)
 *  E-13 OCR nota via vision: validasi + hitung ulang total
 *  E-14 test-tier branding hanya build pengembangan
 *  E-15 meter kredit mengirim Authorization
 *  C-12 daftar peringatan DED tampil di dashboard
 * Harness: tsx polos (npx --yes tsx src/test/areaCoordinatorAudit.test.ts)
 */
import * as fs from 'fs';
import * as path from 'path';
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { computeScheduleProgress, filterOrphanScheduleTasks } from '../lib/scheduleHonesty';
import { cloneScheduleTasks } from '../lib/projectClone';
import {
  cloneProgressHistoryTo,
  loadProgressHistory,
  recordProgressSnapshot,
  clearProgressHistory,
  purgeProgressHistoryForTasks,
} from '../lib/progressHistory';
import {
  cloneProjectStorageRecords,
  residualProjectStorageKeys,
} from '../context/ProjectContext';
import { clearProjectStorage, listProjectStorage } from '../project-data/repository';
import {
  buildLocalQuickActionDialogue,
  resolveLocalQuickActionAnswer,
  resolveLocalQuickActionBack,
  resolveLocalQuickActionCancel,
  resolveLocalQuickActionConfirm,
  resolveQuickActionContract,
} from '../services/ai/quickActionToken';
import { quickActionService } from '../services/quickActionService';
import { parseReceiptVisionResult, DEFAULT_MASTER_PRICE_CATALOG } from '../services/aiReceiptIntelligence';
import { fetchServerUsage } from '../ai-credits/serverBalance';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function assert(cond: unknown, msg: string) {
  if (cond) passed++;
  else {
    failed++;
    failures.push(msg);
    console.error(`✗ ${msg}`);
  }
}
function readSrc(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), 'src', rel), 'utf8');
}

// localStorage stub (Node tidak punya)
class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
(globalThis as any).localStorage = new MemStorage();

// --- Fixtures ---------------------------------------------------------------
const mkItem = (id: string, amount: number, category = 'Pekerjaan Struktur'): any => ({
  id,
  projectId: 'P1',
  itemNumber: id,
  description: `Item ${id}`,
  category,
  sectionName: category,
  volume: 1,
  unit: 'ls',
  unitPrice: amount,
  amount,
  totalPrice: amount,
});
const mkTask = (id: string, rabItemId: string, actual: number): any => ({
  id,
  projectId: 'P1',
  rabItemId,
  name: `Tugas ${id}`,
  category: 'Pekerjaan Struktur',
  weightPercent: 50,
  startDate: 'M1',
  endDate: 'M2',
  startWeek: 1,
  endWeek: 2,
  durationWeeks: 2,
  actualProgressPercent: actual,
  status: 'in_progress',
});

// --- D-17: tanggal kurva berlabuh tanggal proyek ---------------------------
{
  const items = [mkItem('A', 40_000_000), mkItem('B', 60_000_000)];
  const tasks = [mkTask('T1', 'A', 100), mkTask('T2', 'B', 0)];
  const anchored = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks, 12, '2026-01-05', '2026-03-30');
  assert(anchored.kurvaS[0]?.startDate === '2026-01-05', `D-17 pekan pertama berlabuh startDate proyek, dapat ${anchored.kurvaS[0]?.startDate}`);
  assert(anchored.kurvaS[1]?.startDate === '2026-01-12', 'D-17 pekan kedua +7 hari dari startDate');
  const ctx = readSrc('context/ProjectContext.tsx');
  assert(ctx.includes('currentProject?.startDate') && ctx.includes('currentProject?.targetDate'), 'D-17 ProjectContext meneruskan tanggal proyek ke engine kurva');
}

// --- D-19: progres turunan bergerak mengikuti harga RAB --------------------
{
  const tasks = [mkTask('T1', 'A', 100), mkTask('T2', 'B', 0)];
  const before = computeScheduleProgress(
    UnifiedProjectEngine.recalculateScheduleAndKurvaS([mkItem('A', 40_000_000), mkItem('B', 60_000_000)], tasks, 12).tasks,
  );
  const after = computeScheduleProgress(
    UnifiedProjectEngine.recalculateScheduleAndKurvaS([mkItem('A', 70_000_000), mkItem('B', 30_000_000)], tasks, 12).tasks,
  );
  assert(before === 40, `D-19 progres awal 40 (bobot A 40%), dapat ${before}`);
  assert(after === 70, `D-19 progres sesudah harga A naik = 70, dapat ${after}`);
  assert(computeScheduleProgress([]) === null, 'D-19 tanpa tugas → null (progres lama dipertahankan)');
  const ctx = readSrc('context/ProjectContext.tsx');
  assert(ctx.includes('progress: derivedProgress ?? p.progress'), 'D-19 recalculateProjectSummary menulis progres turunan');
}

// --- D-18: kloning jadwal + riwayat + storage ------------------------------
{
  const rabIdMap = new Map([['A', 'A2'], ['B', 'B2']]);
  const { tasks, taskIdMap } = cloneScheduleTasks(
    [mkTask('T1', 'A', 50), mkTask('T2', 'B', 10), { ...mkTask('T3', 'ZZ', 0), projectId: 'LAIN' }],
    'P1',
    'P2',
    rabIdMap,
    (kind, _old, idx) => `${kind}-copy-${idx}`,
  );
  assert(tasks.length === 2, `D-18 hanya tugas proyek sumber dikloning, dapat ${tasks.length}`);
  assert(tasks.every((t) => t.projectId === 'P2'), 'D-18 tugas kloning ber-projectId target');
  assert(tasks[0].rabItemId === 'A2' && tasks[1].rabItemId === 'B2', 'D-18 rabItemId di-remap ke item kloning');
  assert(tasks[0].id !== 'T1' && taskIdMap.get('T1') === tasks[0].id, 'D-18 id tugas baru + peta id benar');

  clearProgressHistory('P1');
  clearProgressHistory('P2');
  recordProgressSnapshot('P1', [mkTask('T1', 'A', 50), mkTask('T2', 'B', 10), mkTask('T-ASING', 'A', 99)], 1);
  const copied = cloneProgressHistoryTo('P1', 'P2', taskIdMap);
  const p2History = loadProgressHistory('P2');
  assert(copied === 2 && p2History.length === 2, `D-18 riwayat terkloning 2 (asing dibuang), dapat ${copied}/${p2History.length}`);
  assert(p2History.every((e) => e.projectId === 'P2' && [...taskIdMap.values()].includes(e.taskId)), 'D-18 riwayat target memakai taskId kloning');

  localStorage.setItem('ezrab:project:P1:documents', JSON.stringify([{ id: 'd1' }]));
  localStorage.setItem('ezrab:project:P1:personnel', JSON.stringify([{ id: 'p1' }]));
  localStorage.setItem('ezrab:project:P2:documents', JSON.stringify([{ id: 'd2' }]));
  const listed = listProjectStorage('P1');
  assert(Object.keys(listed).length === 2, `D-18 listProjectStorage hanya kunci P1, dapat ${Object.keys(listed).length}`);
  const removed = clearProjectStorage('P1');
  assert(removed.length === 2 && localStorage.getItem('ezrab:project:P1:documents') === null, 'D-18 clearProjectStorage membersihkan kunci P1');
  assert(localStorage.getItem('ezrab:project:P2:documents') !== null, 'D-18 storage proyek lain tidak ikut terhapus');

  const ctx = readSrc('context/ProjectContext.tsx');
  assert(ctx.includes('clearProgressHistory(id)') && ctx.includes('clearProjectStorage(id)'), 'D-18 deleteProject membersihkan riwayat+storage');
  assert(ctx.includes('progressHistory: loadProgressHistory(id)') && ctx.includes('projectStorage: listProjectStorage(id)'), 'D-18 backup membawa riwayat+storage');
  assert(ctx.includes('cloneScheduleTasks(') && ctx.includes('cloneProgressHistoryTo('), 'D-18 duplikat menyalin jadwal+riwayat');
}

// --- D-11: ekspor melampirkan jadwal turunan -------------------------------
{
  const rab = readSrc('components/rab/RabEstimasiView.tsx');
  assert(rab.includes('scheduleTasks: UnifiedProjectEngine.recalculateScheduleAndKurvaS('), 'D-11 ekspor spreadsheet melampirkan jadwal turunan');
  const chat = readSrc('ai-tools/ezrab-ai/view.tsx');
  assert(chat.includes('scheduleTasks: UnifiedProjectEngine.recalculateScheduleAndKurvaS('), 'D-11 ekspor Chat AI melampirkan jadwal turunan');
  const derived = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
    [mkItem('A', 40_000_000), mkItem('B', 60_000_000)],
    [mkTask('T1', 'A', 0), mkTask('T2', 'B', 0)],
    12,
  ).tasks;
  const sumW = derived.reduce((s, t) => s + t.weightPercent, 0);
  assert(Math.abs(sumW - 100) < 0.5, `D-11 bobot turunan Σ≈100%, dapat ${sumW}`);
}

// --- E-12: resolver dialog lokal -------------------------------------------
{
  const contract = resolveQuickActionContract('AUDIT_RAB')!;
  const d0 = buildLocalQuickActionDialogue(contract);
  assert(d0.currentState === 'ASKING_CLARIFICATION' && (d0.choices?.length ?? 0) > 0, 'E-12 langkah 1 menawarkan pilihan sumber RAB');
  const d1 = resolveLocalQuickActionAnswer(d0.sessionId, 'CURRENT_PROJECT')!;
  assert(d1.currentState === 'ASKING_CLARIFICATION' && d1.choices?.some((c) => c.id === 'ALL'), 'E-12 langkah 2 menanyakan fokus audit');
  assert(d1.canGoBack === true, 'E-12 langkah 2 dapat mundur');
  const dBack = resolveLocalQuickActionBack(d0.sessionId)!;
  assert(dBack.choices?.some((c) => c.id === 'CURRENT_PROJECT'), 'E-12 Kembali mengulang pertanyaan sumber RAB');
  resolveLocalQuickActionAnswer(d0.sessionId, 'CURRENT_PROJECT');
  const d2 = resolveLocalQuickActionAnswer(d0.sessionId, 'ALL')!;
  assert(d2.currentState === 'COMPLETED', `E-12 selesai COMPLETED, dapat ${d2.currentState}`);
  const chip = d2.followUpSuggestions?.[0] ?? '';
  assert(chip.includes('RAB Proyek Saat Ini') && chip.includes('Audit Menyeluruh'), `E-12 chip eksekusi memuat pilihan pengguna: ${chip}`);
  assert(!d2.message.includes('berhasil diterapkan'), 'E-12 tidak mengklaim aksi sudah diterapkan');

  const laporan = resolveQuickActionContract('BUAT_LAPORAN')!;
  const l0 = buildLocalQuickActionDialogue(laporan);
  let cur = l0;
  for (let i = 0; i < 6 && cur.currentState === 'ASKING_CLARIFICATION'; i++) {
    const choice = cur.choices?.[0];
    cur = choice
      ? resolveLocalQuickActionAnswer(l0.sessionId, choice.value)!
      : resolveLocalQuickActionAnswer(l0.sessionId, undefined, { [cur.parametersSchema![0].name]: 'uji' })!;
  }
  assert(cur.currentState === 'AWAITING_CONFIRMATION', `E-12 kontrak konfirmasi berhenti di pratinjau, dapat ${cur.currentState}`);
  const confirmed = resolveLocalQuickActionConfirm(l0.sessionId)!;
  assert(confirmed.currentState === 'COMPLETED' && (confirmed.followUpSuggestions?.length ?? 0) === 1, 'E-12 konfirmasi → COMPLETED + chip eksekusi');

  const c0 = buildLocalQuickActionDialogue(contract);
  const cancelled = resolveLocalQuickActionCancel(c0.sessionId)!;
  assert(cancelled.currentState === 'CANCELLED', 'E-12 batal → CANCELLED');
  assert(resolveLocalQuickActionAnswer(c0.sessionId, 'ALL') === null, 'E-12 sesi batal tidak dapat dijawab lagi');
}

// E-12 service: sesi tak terdaftar tetap gagal jujur (P9.1), goBack/cancel tidak melempar
{
  const answered = await quickActionService.answerStep('qa_local_tidak_terdaftar', 'ALL');
  assert(answered.currentState === 'ERROR' && answered.message.includes('tidak diproses'), 'E-12 sesi asing → ERROR jujur P9.1');
  const back = await quickActionService.goBack('qa_local_tidak_terdaftar');
  assert(back.currentState === 'ERROR', 'E-12 goBack sesi asing tidak melempar');
  const cancel = await quickActionService.cancelSession('qa_local_tidak_terdaftar');
  assert(cancel.currentState === 'CANCELLED', 'E-12 cancel sesi asing → CANCELLED tanpa lemparan');
}

// --- E-13: validasi hasil OCR vision ---------------------------------------
{
  const req: any = { projectId: 'P1', fileName: 'nota.jpg', fileData: 'x' };
  const ok = parseReceiptVisionResult(
    {
      supplierName: 'TB Uji',
      invoiceNumber: 'INV-1',
      invoiceDate: '2026-12-01',
      lineItems: [
        { description: 'Semen Portland 50 kg', quantity: 10, unit: 'sak', unitPrice: 65000, subtotal: 999999, categorySuggestion: 'Material', confidence: 'HIGH' },
        { description: 'Pasir Pasang', quantity: 2, unit: 'm3', unitPrice: 280000, subtotal: 560000, categorySuggestion: 'Material', confidence: 'MEDIUM' },
        { description: '', quantity: 5, unit: 'ls', unitPrice: 1000 },
      ],
      tax: 0,
      discount: 0,
      grandTotal: 1210000,
    },
    req,
    1234,
    DEFAULT_MASTER_PRICE_CATALOG,
  );
  assert(!('error' in ok), 'E-13 hasil valid diterima');
  if (!('error' in ok)) {
    assert(ok.lineItems.length === 2, `E-13 baris tak valid dibuang, dapat ${ok.lineItems.length}`);
    assert(ok.lineItems[0].subtotal === 650000, `E-13 subtotal dihitung ulang qty×harga, dapat ${ok.lineItems[0].subtotal}`);
    assert(ok.subtotal === 1210000 && ok.grandTotal === 1210000, `E-13 total = Σ baris, dapat ${ok.grandTotal}`);
    assert(ok.warnings.some((w) => w.includes('subtotal tercetak')), 'E-13 selisih subtotal tercetak diperingatkan');
    assert(ok.overallConfidence === 'MEDIUM', 'E-13 kepercayaan keseluruhan = terendah baris');
  }
  const empty = parseReceiptVisionResult({ lineItems: [] }, req, 1, DEFAULT_MASTER_PRICE_CATALOG);
  assert('error' in empty, 'E-13 tanpa baris terbaca → gagal jujur');
  const svc = readSrc('services/aiReceiptIntelligence.ts');
  assert(svc.includes("productId: 'DOKUMEN_AI'") && svc.includes('imageDataBase64'), 'E-13 OCR memakai gateway vision');
  assert(!svc.includes("fetch('/api/ai/receipt/scan'"), 'E-13 endpoint hantu receipt/scan tidak lagi dipanggil');
}

// --- E-15: meter kredit ber-Authorization ----------------------------------
{
  const seen: Array<{ url: string; headers?: Record<string, string> }> = [];
  const stub = async (url: string, init?: { headers?: Record<string, string> }) => {
    seen.push({ url, headers: init?.headers });
    return { ok: true, status: 200, json: async () => ({ success: true, usage: [{ id: 'u1' }] }) };
  };
  const res = await fetchServerUsage('token-uji', stub as any);
  assert(res.ok && res.usage.length === 1, 'E-15 usage terbaca dengan token');
  assert(seen[0]?.headers?.Authorization === 'Bearer token-uji', 'E-15 header Authorization terkirim');
  const noToken = await fetchServerUsage(null, stub as any);
  assert(!noToken.ok && noToken.error === 'NO_TOKEN', 'E-15 tanpa token → NO_TOKEN jujur');
  const page = readSrc('ai-credits/CreditPage.tsx');
  assert(page.includes('fetchServerUsage(token)') && !page.includes("fetch('/api/credits/usage"), 'E-15 CreditPage memakai fetchServerUsage ber-token');
}

// --- E-14 + C-12: pin sumber ------------------------------------------------
{
  const modal = readSrc('components/branding/CompanyBrandingModal.tsx');
  assert(modal.includes('env?.DEV'), 'E-14 switcher tier uji hanya build pengembangan');
  const client = readSrc('services/brandingClient.ts');
  assert(client.includes('env?.DEV') && client.includes('getLocalFallback(workspaceId)'), 'E-14 setTestTier menolak di produksi');
  assert(client.includes('current.logoUrl = base64Data'), 'E-14 unggah logo jatuh ke simpan lokal saat backend absen');
  const dash = readSrc('components/magic-ai/DedAnalysisDashboard.tsx');
  assert(dash.includes('outputResult.warnings.map'), 'C-12 dashboard DED merender daftar peringatan');
}

// --- Rekonsiliasi 2026-12-02 (kelompok CONTEXT) ------------------------------

// (a) Sisa D-19: hapus tugas berbobot mengubah progres kartu tanpa mutasi RAB
{
  const items = [mkItem('A', 50_000_000), mkItem('B', 50_000_000)];
  const tasks = [mkTask('T1', 'A', 100), mkTask('T2', 'B', 0)];
  const progressOf = (ts: any[]) =>
    computeScheduleProgress(UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, ts, 12).tasks);
  const before = progressOf(tasks);
  const after = progressOf(tasks.filter((t) => t.id !== 'T2'));
  assert(before === 50, `D-19 sisa progres dua tugas = 50, dapat ${before}`);
  assert(after === 100, `D-19 sisa sesudah T2 dihapus progres = 100 (RAB sama), dapat ${after}`);
  const ctx = readSrc('context/ProjectContext.tsx');
  assert(ctx.includes('tasksOverride?: ScheduleTask[]'), 'D-19 sisa recalculateProjectSummary menerima tasksOverride');
  const delBody = ctx.slice(ctx.indexOf('const deleteScheduleTask'), ctx.indexOf('const deleteScheduleTask') + 1200);
  assert(
    delBody.includes('recalculateProjectSummary(removed.projectId, allRabItems, next)'),
    'D-19 sisa deleteScheduleTask merekap progres dari tugas berikutnya'
  );
}

// (b) Sisa D-17: proyek ber-createdAt tanpa startDate berlabuh tanggal buatnya
{
  const items = [mkItem('A', 40_000_000), mkItem('B', 60_000_000)];
  const tasks = [mkTask('T1', 'A', 100), mkTask('T2', 'B', 0)];
  const anchored = UnifiedProjectEngine.recalculateScheduleAndKurvaS(
    items, tasks, 12, '2026-02-02T03:04:05.000Z', undefined
  );
  assert(
    anchored.kurvaS[0]?.startDate === '2026-02-02',
    `D-17 sisa pekan pertama = tanggal createdAt, dapat ${anchored.kurvaS[0]?.startDate}`
  );
  const ctx = readSrc('context/ProjectContext.tsx');
  assert(
    ctx.includes('currentProject?.startDate ?? currentProject?.createdAt'),
    'D-17 sisa konteks meneruskan startDate ?? createdAt ke engine kurva'
  );
}

// (c) Hapus item RAB menghapus tugas tertaut + riwayatnya; proyek lain utuh
{
  clearProgressHistory('P1');
  clearProgressHistory('P2');
  const tasks = [
    mkTask('T1', 'A', 50),
    mkTask('T2', 'B', 10),
    { ...mkTask('T9', 'B', 70), projectId: 'P2' },
  ];
  recordProgressSnapshot('P1', [tasks[0], tasks[1]], 1);
  recordProgressSnapshot('P2', [tasks[2]], 1);
  // Item B terhapus dari P1 → daftar RAB berikutnya hanya {A}.
  const { tasks: kept, removedIds } = filterOrphanScheduleTasks(tasks, 'P1', new Set(['A']));
  assert(removedIds.join(',') === 'T2', `tugas yatim terbuang hanya T2, dapat ${removedIds.join(',')}`);
  assert(kept.map((t) => t.id).join(',') === 'T1,T9', 'tugas proyek lain (T9, rabItemId sama) utuh');
  const purged = purgeProgressHistoryForTasks('P1', removedIds);
  assert(purged === 1, `riwayat T2 terbuang 1 entri, dapat ${purged}`);
  const p1Hist = loadProgressHistory('P1');
  assert(p1Hist.length === 1 && p1Hist[0].taskId === 'T1', 'riwayat T1 utuh sesudah purge');
  assert(loadProgressHistory('P2').length === 1, 'riwayat proyek lain utuh sesudah purge');

  const ctx = readSrc('context/ProjectContext.tsx');
  const bodyOf = (name: string, nextName: string) =>
    ctx.slice(ctx.indexOf(`const ${name}`), ctx.indexOf(`const ${nextName}`));
  const paths: Array<[string, string, string]> = [
    ['deleteRabItem', 'deleteRabItem', 'bulkDeleteRabItems'],
    ['bulkDeleteRabItems', 'bulkDeleteRabItems', 'replaceProjectRabItems'],
    ['replaceProjectRabItems', 'replaceProjectRabItems', 'addScheduleTask'],
    ['deleteWorkItem', 'deleteWorkItem', 'duplicateWorkItem'],
  ];
  for (const [label, from, to] of paths) {
    const body = bodyOf(from, to);
    assert(
      body.includes('filterOrphanScheduleTasks(') && body.includes('purgeProgressHistoryForTasks('),
      `${label} membersihkan tugas yatim + riwayatnya`
    );
  }
}

// (d) W3-09: duplikat proyek memuat record sumber ber-projectId target
{
  const srcStorage: Record<string, unknown> = {
    'ezrab:project:P1:personnel': [
      { id: 'P1-1700000000000-abc123', projectId: 'P1', name: 'Budi', position: 'PM' },
    ],
    'ezrab:project:P1:documents': [
      { id: 'rec-sph-1', definitionId: 'DOC-SPH', projectId: 'P1', status: 'DRAFT', data: { projectId: 'P1' } },
    ],
    'ezrab:project:P1:revisions': {
      'DOC-SPH': [{ id: 'DOC-SPH-REV-01', definitionId: 'DOC-SPH', projectId: 'P1', revision: 1 }],
    },
    'ezrab:project:P1:exports': [
      { id: 'exp-1', documentId: 'DOC-SPH', projectId: 'P1', format: 'PDF' },
    ],
    'ezrab:project:P2:personnel': [{ id: 'P2-asing', projectId: 'P2' }],
  };
  const before = JSON.stringify(srcStorage);
  const cloned = cloneProjectStorageRecords(srcStorage, 'P1', 'P2', (_old, idx) => `P2-copy-${idx}`);
  const keys = Object.keys(cloned).sort();
  assert(
    keys.join(',') ===
      'ezrab:project:P2:documents,ezrab:project:P2:exports,ezrab:project:P2:personnel,ezrab:project:P2:revisions',
    `W3-09 kunci target lengkap tanpa kunci asing, dapat ${keys.join(',')}`
  );
  const personnel = (cloned['ezrab:project:P2:personnel'] as any[])[0];
  assert(personnel.projectId === 'P2', 'W3-09 record personil ber-projectId target');
  assert(personnel.id !== 'P1-1700000000000-abc123' && personnel.id.startsWith('P2-copy-'), 'W3-09 id record personil baru');
  const doc = (cloned['ezrab:project:P2:documents'] as any[])[0];
  assert(doc.projectId === 'P2' && doc.data.projectId === 'P2', 'W3-09 projectId dokumen (termasuk bersarang) di-remap');
  assert(doc.definitionId === 'DOC-SPH', 'W3-09 definitionId dokumen TIDAK di-remap');
  assert(doc.id !== 'rec-sph-1', 'W3-09 id record dokumen baru');
  const revisions = cloned['ezrab:project:P2:revisions'] as Record<string, any[]>;
  assert(Object.keys(revisions).join(',') === 'DOC-SPH', 'W3-09 kunci peta revisi (definitionId) utuh');
  assert(revisions['DOC-SPH'][0].projectId === 'P2' && revisions['DOC-SPH'][0].id !== 'DOC-SPH-REV-01', 'W3-09 record revisi projectId target + id baru');
  const exp = (cloned['ezrab:project:P2:exports'] as any[])[0];
  assert(exp.documentId === 'DOC-SPH' && exp.projectId === 'P2' && exp.id !== 'exp-1', 'W3-09 ekspor: rujukan definitionId utuh, projectId target, id baru');
  assert(JSON.stringify(srcStorage) === before, 'W3-09 data sumber tidak berubah');

  const ctx = readSrc('context/ProjectContext.tsx');
  const dupBody = ctx.slice(ctx.indexOf('const duplicateProjectData'), ctx.indexOf('// Getters'));
  assert(
    dupBody.includes('listProjectStorage(sourceProjectId)') && dupBody.includes('cloneProjectStorageRecords('),
    'W3-09 duplicateProjectData menyalin storage sumber ke target'
  );
}

// (e) W3-01 residu: backup memuat 3 kunci non-awalan, delete menghapusnya
{
  const keys = residualProjectStorageKeys('P1');
  assert(
    keys.join(',') === 'ezrab:custom_templates:P1,ezrab:wizard-draft:P1,ezrab:report-cover:P1',
    `W3-01 tiga kunci residu per id persis, dapat ${keys.join(',')}`
  );
  for (const k of keys) localStorage.setItem(k, JSON.stringify({ milik: 'P1' }));
  localStorage.setItem('ezrab:wizard-draft:P2', JSON.stringify({ milik: 'P2' }));
  localStorage.setItem('ezrab:custom_templates:global', JSON.stringify([{ id: 'TPL-GLOBAL' }]));
  for (const k of residualProjectStorageKeys('P1')) localStorage.removeItem(k);
  assert(keys.every((k) => localStorage.getItem(k) === null), 'W3-01 kunci residu P1 terhapus');
  assert(localStorage.getItem('ezrab:wizard-draft:P2') !== null, 'W3-01 kunci residu proyek lain utuh');
  assert(localStorage.getItem('ezrab:custom_templates:global') !== null, 'W3-01 template global utuh');

  const ctx = readSrc('context/ProjectContext.tsx');
  const backupBody = ctx.slice(ctx.indexOf('const backupProjectData'), ctx.indexOf('const deleteProject'));
  assert(
    backupBody.includes('residualProjectKeys') && backupBody.includes('residualProjectStorageKeys(id)'),
    'W3-01 backupProjectData memuat 3 kunci residu'
  );
  const deleteBody = ctx.slice(ctx.indexOf('const deleteProject'), ctx.indexOf('const duplicateProjectData'));
  assert(
    deleteBody.includes('residualProjectStorageKeys(id)') && deleteBody.includes('localStorage.removeItem(key)'),
    'W3-01 deleteProject menghapus 3 kunci residu'
  );
}

console.log(`\nareaCoordinatorAudit: ${passed} lulus, ${failed} gagal`);
if (failed > 0) {
  console.error('Kegagalan:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
