/**
 * api/_lib/chatMeteringWiring.js — Wiring metering Chat AI NYATA ke jalur
 * gateway (perbaikan 2026-12-16).
 * ============================================================================
 * AKAR YANG DIPERBAIKI: AI_METERING_ENABLED=true di Preview sejak
 * 2026-12-15, tetapi tidak ada handler yang menyuntikkan
 * meteringContext/meteringBoundary ke handleAiRequest, sehingga adapter
 * chatFastMetering fail-closed AUTH_CONTEXT_REQUIRED untuk semua Chat
 * FAST dan provider tidak pernah dipanggil. Modul ini menyediakan dua
 * potong yang hilang, dipanggil gateway HANYA saat gerbang menyala +
 * operasi Chat FAST + JWT terverifikasi non-anonim:
 *
 * 1. resolveChatMeteringContext — konteks { accountId, workspaceId,
 *    userId } diturunkan SERVER: userId dari auth JWT terverifikasi,
 *    workspace dari header x-workspace-id (target tak terpercaya,
 *    keanggotaan diverifikasi resolveWorkspaceAccess permission
 *    'billing:use') atau keanggotaan aktif tunggal; ambigu/tidak anggota
 *    ditolak berkode jujur (WORKSPACE_AMBIGUOUS / NOT_A_MEMBER / ...),
 *    tidak pernah difabrikasi. Akun billing workspace di-get-or-create
 *    dan Free-once dipastikan (ensureFreeOnceGrant, idempoten) — ledger
 *    batch Supabase yang SAMA dengan yang dibaca endpoint saldo.
 *
 * 2. createPersistentChatMeteringBoundary — boundary berbentuk sama
 *    seperti createAiMeteringBoundary (runMeteredOperation) tetapi di
 *    atas ledger yang dihidrasi dari repository dan di-flush dua kali:
 *      a. sesudah reserve (beginOperation) SEBELUM provider berjalan —
 *         reservasi persisten dulu; flush gagal → provider TIDAK
 *         dijalankan, error METERING_FLUSH_FAILED;
 *      b. sesudah settle/release/review — flush gagal → hasil TIDAK
 *         dikarang sukses: error METERING_FLUSH_FAILED tanpa result
 *         (reservasi yang sudah persisten tetap tertahan untuk
 *         rekonsiliasi; konten provider tidak disajikan sebagai sukses
 *         ter-settle).
 *    Lifecycle reserve→execute→evidence→settle/release/partial/review
 *    sendiri tetap milik boundary bersama (aiMetering.js) lewat
 *    primitifnya — modul ini hanya menambahkan persistensi di sekeliling
 *    langkah yang sama seperti runMeteredOperation, bukan state machine
 *    kedua. withLedger tidak dipakai karena fn-nya sinkron sedangkan
 *    provider berjalan async di tengah operasi.
 *
 * SERIALISASI & RISIKO KONKURENSI (jujur):
 * - Di dalam satu instance, operasi per akun diserialisasi penuh
 *   (antrean promise per accountId, termasuk selama provider berjalan):
 *   snapshot tidak pernah basi antar-request se-instance, dengan harga
 *   chat konkuren akun yang sama di instance yang sama bergantian.
 * - Lintas instance serverless TIDAK ada kunci terdistribusi. Perlindungan
 *   yang ada adalah CAS konten preflightFlush (billingStore.js): flush
 *   yang snapshotnya basi (batch/operasi berubah oleh penulis lain)
 *   ditolak LEDGER_CONFLICT sebelum menulis. Konsekuensi jujurnya:
 *   reservasi konkuren lintas instance — yang kalah CAS gagal SEBELUM
 *   provider berjalan (402/503 berkode, tanpa debit); settle yang kalah
 *   CAS (akun yang sama bertransaksi di instance lain selama provider
 *   berjalan) gagal flush → METERING_FLUSH_FAILED, reservasi tertahan
 *   RESERVED untuk rekonsiliasi manual, TIDAK ada debit ganda dan TIDAK
 *   ada sukses karangan. Perbaikan tuntasnya adalah RPC transaksional
 *   DB — di luar cakupan perbaikan ini.
 * - Kompensasi flush bersifat best-effort (bukan transaksi DB, lihat
 *   billingStore.js): kegagalan ganda dapat meninggalkan baris yatim
 *   yang wilayahnya rekonsiliasi.
 *
 * IDEMPOTENSI LINTAS REQUEST: record wrapper boundary hidup per-request,
 * jadi replay kunci yang sama sesudah cache replay gateway kedaluwarsa
 * dideteksi dari jurnal persisten: entri RESERVE berkunci
 * `<idempotencyKey>:reserve#<batchId>` menunjuk operasi asal. Operasi
 * terminal → duplicate (provider tidak jalan lagi, tidak ada debit
 * kedua); operasi masih RESERVED → OPERATION_IN_PROGRESS.
 *
 * Demo/anonim/tanpa JWT dan gerbang mati TIDAK melewati modul ini sama
 * sekali (keputusan di aiGateway.js) — perilaku lama utuh, nol panggilan
 * billing.
 */
import { createAiMeteringBoundary } from './aiMetering.js';
import { isTerminalStatus } from './aiMeteringLifecycle.js';
import {
  getBillingRepository,
  loadLedgerSnapshot,
  flushLedgerSnapshot,
  batchRowToDomain,
  operationRowToDomain,
  reviewRowToDomain,
} from './billingStore.js';
import { createCreditLedger } from './creditLedger.js';
import {
  resolveWorkspaceAccess,
  getOrCreateBillingAccount,
  ensureFreeOnceGrant,
} from './billingAccountService.js';

function fail(status, errorCode) {
  return { ok: false, status, errorCode };
}

/**
 * Resolusi konteks + boundary nyata untuk satu request Chat FAST
 * terautentikasi. args: { auth, workspaceIdHeader, env?, repo?, now? }
 * repo hanya untuk tes (InMemoryBillingRepository); produksi memakai
 * getBillingRepository(env) — null (env Supabase service belum ter-set)
 * → BILLING_NOT_CONFIGURED 503, bukan fallback memori/simulasi.
 */
export async function resolveChatMeteringContext(args) {
  const a = args || {};
  const auth = a.auth;
  const userId = auth && auth.user ? auth.user.id : null;
  if (!auth || !auth.ok || !userId || auth.user.isAnonymous) {
    return fail(401, 'AUTH_CONTEXT_REQUIRED');
  }
  const repo = a.repo || getBillingRepository(a.env || process.env);
  if (!repo) return fail(503, 'BILLING_NOT_CONFIGURED');
  try {
    const header = typeof a.workspaceIdHeader === 'string'
      ? a.workspaceIdHeader.trim().slice(0, 128)
      : '';
    const access = await resolveWorkspaceAccess(
      repo, auth, header || null, 'billing:use',
    );
    if (!access.ok) return fail(access.status || 403, access.errorCode || 'NOT_A_MEMBER');
    const account = await getOrCreateBillingAccount(repo, access.workspaceId, userId);
    if (!account || !account.id) return fail(503, 'BILLING_ACCOUNT_UNAVAILABLE');
    const grant = await ensureFreeOnceGrant(repo, account, {
      actorUserId: userId,
      workspaceId: access.workspaceId,
      now: typeof a.now === 'function' ? a.now() : undefined,
    });
    if (!grant || grant.ok !== true) return fail(503, 'BILLING_ACCOUNT_UNAVAILABLE');
    const context = {
      accountId: String(account.id),
      workspaceId: String(access.workspaceId),
      userId: String(userId),
    };
    const boundary = createPersistentChatMeteringBoundary({
      repo,
      context,
      env: a.env || process.env,
      now: a.now,
    });
    return { ok: true, context, boundary };
  } catch (e) {
    // Kegagalan repository/jaringan: jujur 503 berkode, tanpa detail
    // internal ke klien dan tanpa mengarang konteks.
    return fail(503, 'BILLING_UNAVAILABLE');
  }
}

// Antrean serialisasi per akun IN-PROCESS (lihat header: bukan kunci
// lintas instance). Akuisisi sinkron saat dipanggil → urutan antrean =
// urutan pemanggilan.
const accountChains = new Map();

function acquireAccount(accountId) {
  const key = String(accountId);
  const previous = accountChains.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const chain = previous.then(() => current);
  accountChains.set(key, chain);
  return {
    ready: previous,
    release() {
      release();
      if (accountChains.get(key) === chain) accountChains.delete(key);
    },
  };
}

/**
 * Boundary persisten di atas ledger batch repository. Bentuk yang
 * dikonsumsi adapter chatFastMetering: { runMeteredOperation }.
 * deps: { repo, context, env?, now? }
 */
export function createPersistentChatMeteringBoundary(deps) {
  const d = deps || {};
  const repo = d.repo;
  const boundContext = d.context;
  if (!repo) throw new Error('createPersistentChatMeteringBoundary: repo wajib');
  if (!boundContext || !boundContext.accountId) {
    throw new Error('createPersistentChatMeteringBoundary: context wajib');
  }

  async function runMeteredOperation(context, request, executor) {
    // Konteks yang dipakai adalah konteks terikat hasil resolusi server;
    // argumen context adapter harus cocok dengannya (anti tukar akun).
    if (!context || String(context.accountId) !== String(boundContext.accountId)) {
      return { ok: false, error: 'AUTH_CONTEXT_REQUIRED' };
    }
    const lock = acquireAccount(boundContext.accountId);
    await lock.ready;
    try {
      return await runLocked(context, request, executor);
    } finally {
      lock.release();
    }
  }

  async function runLocked(context, request, executor) {
    const ctx = { ownerUserId: context.userId, workspaceId: context.workspaceId };
    let snapshot;
    try {
      snapshot = await loadLedgerSnapshot(repo, context.accountId, ctx);
    } catch (e) {
      return { ok: false, error: 'BILLING_UNAVAILABLE', status: 'LOAD_FAILED' };
    }

    // Replay idempoten lintas request dari jurnal persisten (header).
    const idemKey = request && request.idempotencyKey;
    if (idemKey) {
      const reservePrefix = `${idemKey}:reserve#`;
      const prior = snapshot.store.ledger.find(
        (e) => e.kind === 'RESERVE'
          && typeof e.idempotencyKey === 'string'
          && e.idempotencyKey.startsWith(reservePrefix),
      );
      if (prior && prior.operationId) {
        const op = snapshot.store.operations.get(prior.operationId);
        if (op) {
          if (isTerminalStatus(op.status) || op.status === 'REQUIRES_REVIEW') {
            return {
              ok: op.status === 'SETTLED' || op.status === 'RELEASED',
              duplicate: true,
              status: op.status,
              error: 'OPERATION_ALREADY_COMPLETED',
              record: null,
            };
          }
          return { ok: false, error: 'OPERATION_IN_PROGRESS', status: op.status, record: null };
        }
      }
    }

    const ledger = createCreditLedger(snapshot.store);
    const inner = createAiMeteringBoundary({ ledger, env: d.env, now: d.now });

    const begun = inner.beginOperation(context, request);
    if (!begun.ok) {
      // Termasuk INSUFFICIENT_BALANCE: operasi CREATED hanya hidup di
      // snapshot yang dibuang — tidak ada reservasi, tidak ada flush,
      // provider tidak berjalan. Saldo tidak berubah.
      return begun;
    }
    const operationId0 = begun.record.operationId;

    // Flush reservasi SEBELUM provider. Flush mengganti id operasi
    // domain sementara menjadi id DB; record boundary diperbaiki lewat
    // remapOperationId agar settle/release menunjuk operasi yang sama.
    let idMap;
    try {
      idMap = await flushLedgerSnapshot(repo, snapshot);
    } catch (e) {
      return {
        ok: false,
        error: 'METERING_FLUSH_FAILED',
        status: 'FLUSH_FAILED',
        cause: (e && e.code) || null,
        record: begun.record,
      };
    }
    const operationId = idMap.get(operationId0) || operationId0;
    if (operationId !== operationId0) inner.remapOperationId(operationId0, operationId);
    // Re-baseline snapshot sesudah flush reservasi: originals/persisted
    // snapshot masih menunjuk keadaan SEBELUM reservasi, sehingga flush
    // penyelesaian akan (a) menganggap entri RESERVE yang baru persisten
    // sebagai entri baru (id domain ≠ id DB) dan (b) CAS preflight
    // membandingkan DB terkini melawan original pra-reservasi lalu
    // menyatakan konflik melawan tulisan kita sendiri. Baseline baru =
    // baris DB terkini dalam bentuk domain kanonis; store domain yang
    // hidup (ledger + record boundary) tidak diganti.
    try {
      await rebaselineSnapshot(repo, snapshot, context.accountId);
    } catch (e) {
      return {
        ok: false,
        error: 'METERING_FLUSH_FAILED',
        status: 'FLUSH_FAILED',
        cause: (e && e.code) || null,
        record: begun.record,
      };
    }

    inner.markExecuting(operationId);
    let outcome;
    let executorError = null;
    try {
      outcome = await executor({ operationId, featureKey: begun.record.featureKey });
    } catch (e) {
      executorError = e;
    }

    // Penyelesaian mengikuti persis semantik runMeteredOperation
    // boundary bersama (partial settle Fix41, release penuh, review).
    let final;
    if (executorError) {
      const errorCode = (executorError && executorError.code) || 'PROVIDER_FAILURE';
      const carried = (executorError
        && (executorError.usageCalls || executorError.partialEvidence)) || null;
      if (Array.isArray(carried)) {
        for (const call of carried) inner.recordUsageEvidence(operationId, call || {});
      } else if (carried && typeof carried === 'object') {
        inner.recordUsageEvidence(operationId, carried);
      }
      const rec = inner.getOperationRecord(operationId);
      const evidence = rec.ok ? rec.record.usageEvidence : null;
      if (evidence && evidence.calls.length > 0 && evidence.evidenceComplete !== false) {
        const partial = inner.settlePartialCredits(operationId, errorCode);
        final = {
          ok: false,
          error: errorCode,
          status: partial.status,
          partial: true,
          settledCredits: partial.settledCredits != null ? partial.settledCredits : null,
          releasedCredits: partial.releasedCredits != null ? partial.releasedCredits : null,
          estimateVsActual: partial.estimateVsActual || null,
          record: partial.record || null,
        };
      } else if (evidence && evidence.calls.length > 0) {
        const flagged = inner.flagForReview(operationId, 'PARTIAL_FAILURE_USAGE_INCOMPLETE');
        final = {
          ok: false, error: errorCode, status: 'REQUIRES_REVIEW', partial: true,
          record: flagged.record || null,
        };
      } else {
        const rel = inner.releaseCredits(operationId, errorCode);
        final = {
          ok: false, error: errorCode, status: 'RELEASED', released: rel,
          settledCredits: 0, estimateVsActual: rel.estimateVsActual || null,
          record: rel.record || null,
        };
      }
    } else if (outcome && outcome.callsMade === 0 && !outcome.usage && !outcome.usageCalls) {
      const rel = inner.releaseCredits(operationId, 'NO_AI_WORK');
      final = {
        ok: true, status: 'RELEASED', noAiWork: true,
        settledCredits: 0, releasedCredits: rel.releasedCredits,
        estimateVsActual: rel.estimateVsActual || null,
        result: outcome.result, record: rel.record || null,
      };
    } else {
      if (outcome && Array.isArray(outcome.usageCalls)) {
        for (const call of outcome.usageCalls) inner.recordUsageEvidence(operationId, call || {});
      } else {
        inner.recordUsageEvidence(operationId, outcome || {});
      }
      inner.markSucceeded(operationId);
      const settled = inner.settleCredits(operationId);
      final = { ...settled, result: outcome ? outcome.result : undefined };
    }

    // Flush penyelesaian. Gagal → TIDAK mengarang sukses: result
    // dibuang, status FLUSH_FAILED (bukan RELEASED/partial, agar
    // adapter tidak meneruskan hasil provider sebagai kegagalan biasa
    // yang sudah terlepas), reservasi persisten tertahan untuk
    // rekonsiliasi.
    try {
      await flushLedgerSnapshot(repo, snapshot);
    } catch (e) {
      return {
        ok: false,
        error: 'METERING_FLUSH_FAILED',
        status: 'FLUSH_FAILED',
        cause: (e && e.code) || null,
        record: final.record || null,
      };
    }
    return final;
  }

  return { runMeteredOperation };
}

/** Baseline snapshot = keadaan DB terkini (lihat pemanggil). */
async function rebaselineSnapshot(repo, snapshot, accountId) {
  const rows = await repo.loadLedgerRows(accountId);
  const { store } = snapshot;
  snapshot.persistedBatchIds = new Set(store.batches.keys());
  snapshot.persistedOperationIds = new Set(store.operations.keys());
  snapshot.persistedReviewIds = new Set(store.reviews.map((r) => r.id));
  // Entri yang hidup di store sesudah flush semuanya sudah persisten;
  // id domainnya adalah penanda "bukan entri baru" untuk flush berikut.
  snapshot.persistedEntryIds = new Set(store.ledger.map((e) => e.id));
  const originals = new Map();
  for (const r of rows.batchRows || []) {
    const d = batchRowToDomain(r);
    originals.set(`batch:${d.id}`, JSON.stringify(d));
  }
  const allocByOp = new Map();
  for (const a of rows.allocationRows || []) {
    if (!allocByOp.has(a.operation_id)) allocByOp.set(a.operation_id, []);
    allocByOp.get(a.operation_id).push(a);
  }
  for (const r of rows.operationRows || []) {
    const d = operationRowToDomain(r, allocByOp.get(r.id) || []);
    originals.set(`op:${d.id}`, JSON.stringify(d));
  }
  for (const r of rows.reviewRows || []) {
    const d = reviewRowToDomain(r);
    originals.set(`review:${d.id}`, JSON.stringify(d));
  }
  snapshot.originals = originals;
}
