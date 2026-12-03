/**
 * revisionActivateUiOrigin.test.ts — Sisa 1 (2026-12-02): aktivasi
 * revisi Gate 3 terblokir guard Admin untuk demo Tamu (cacat live
 * Push #19).
 *
 * Bukti live: pratinjau revisi villa terpetakan benar, tetapi klik
 * tombol aktivasi ditolak kalimat Admin dan afirmasi "itu aja"
 * sesudah pratinjau juga tidak mengaktifkan. Perbaikan: aktivasi atas
 * pratinjau yang SEDANG menunggu konfirmasi di percakapan ini adalah
 * konfirmasi eksplisit user (origin 'ui', kunci
 * REVISION_ACTIVATE_CONFIRMED) — sejajar klik Finalisasi DED Push #19.
 * Aktivasi tanpa pratinjau menunggu tetap origin 'chat-ai' Admin-only.
 * Pembedanya keadaan nyata (pratinjau menunggu + milik percakapan
 * ini), bukan teks pesan semata.
 *
 * Jalur nyata dipakai (mesin universal + pratinjau + aktivasi +
 * persistensi), bukan mock jalur. Label: CODE VERIFIED (verifikasi
 * live sesudah push tetap wajib).
 *
 * Jalankan: npx --yes tsx src/test/revisionActivateUiOrigin.test.ts
 */
import { readFileSync } from 'node:fs';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  PASS ${name}`);
    })
    .catch((e: unknown) => {
      failed += 1;
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(name);
      console.log(`  FAIL ${name}: ${msg}`);
    });
}
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg);
};

/* ---------- localStorage shim (node) — pola Gate 1/3 ---------- */
function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
    raw: map,
  };
}
const storage = makeStorage();
(globalThis as Record<string, unknown>).localStorage = storage;
const storageSnapshot = (): string =>
  JSON.stringify([...storage.raw.entries()].sort((a, b) => a[0].localeCompare(b[0])));

const srcOf = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8');

const MULTI_TEXT =
  'buatkan RAB Gedung A 3 lantai 15 x 10 m + Gedung B 2 lantai 12 x 8 m, plus jalan akses sepanjang 50 m';

async function main(): Promise<void> {
  console.log('revisionActivateUiOrigin.test (Sisa 1 — aktivasi revisi origin ui)');
  const inv = await import('../ai-tools/ezrab-ai/mutationInventory');
  const reg = await import('../ai-tools/ezrab-ai/actionRegistry');
  const rab = await import('../ai-tools/ezrab-ai/universalRab');
  const dp = await import('../ai-tools/ezrab-ai/draftPersistence');
  const rev = await import('../ai-tools/ezrab-ai/draftRevision');
  const {
    authorizeChatAiMutation,
    authorizeRevisionActivation,
    getMutationInventoryEntry,
    CHAT_AI_ADMIN_ONLY_MESSAGE,
  } = inv;

  /* ================= Inventaris + matriks origin ================= */
  console.log('== Inventaris REVISION_ACTIVATE_CONFIRMED ==');
  await check('S1-INV-01 entri terdaftar: PERSISTENT draft two-step capability edit-estimate', () => {
    const e = getMutationInventoryEntry('REVISION_ACTIVATE_CONFIRMED');
    assert(e !== undefined, 'entri REVISION_ACTIVATE_CONFIRMED tidak ada');
    assert(e!.classification === 'PERSISTENT_MUTATION', `classification=${e!.classification}`);
    assert(e!.scope === 'draft', `scope=${e!.scope}`);
    assert(e!.kind === 'ui-action', `kind=${e!.kind}`);
    assert(e!.confirmation === 'two-step', `confirmation=${e!.confirmation}`);
    assert(e!.capability === 'edit-estimate', `capability=${e!.capability}`);
    assert(e!.audit === 'draft-versions', `audit=${e!.audit}`);
    assert(e!.gatedInP1 === true, 'gatedInP1 harus true');
  });
  await check('S1-INV-02 CONFIRMED origin ui tanpa capability → DIIZINKAN (Tamu klik pratinjau)', () => {
    assert(authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', false, 'ui').ok === true, 'ui+false harus ok');
    assert(authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', undefined, 'ui').ok === true, 'ui+undefined harus ok');
    assert(authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', null, 'ui').ok === true, 'ui+null harus ok');
  });
  await check('S1-INV-03 CONFIRMED origin chat-ai/default tanpa capability → DITOLAK kalimat owner', () => {
    const a = authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', false, 'chat-ai');
    assert(a.ok === false && !a.ok && a.message === CHAT_AI_ADMIN_ONLY_MESSAGE, 'chat-ai harus ditolak kalimat owner');
    const b = authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', false);
    assert(b.ok === false && b.reason === 'CAPABILITY_REQUIRED', 'default origin harus ditolak');
    assert(authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED', true, 'chat-ai').ok === true, 'dengan capability harus ok');
  });
  await check('S1-INV-04 REVISION_ACTIVATE (tanpa pratinjau terkonfirmasi) origin ui TETAP DITOLAK', () => {
    const a = authorizeChatAiMutation('REVISION_ACTIVATE', false, 'ui');
    assert(a.ok === false && a.reason === 'CAPABILITY_REQUIRED', 'REVISION_ACTIVATE ui harus tetap ditolak');
    assert(authorizeChatAiMutation('REVISION_ACTIVATE', false, 'chat-ai').ok === false, 'chat-ai ditolak');
    assert(authorizeChatAiMutation('REVISION_ACTIVATE', true).ok === true, 'dengan capability ok');
  });
  await check('S1-INV-05 origin ui TIDAK melonggarkan kunci lain (push + draft button-only)', () => {
    for (const key of ['PUSH_UNIVERSAL', 'PUSH_DIRECT_RAB', 'PUSH_ANSWER_ITEMS', 'FULL_AI_COMPLETE', 'QTO_CORRECTION', 'DED_SPEC_REVISION']) {
      const r = authorizeChatAiMutation(key, false, 'ui');
      assert(r.ok === false, `${key} origin ui harus tetap ditolak`);
    }
  });
  await check('S1-INV-06 kunci tak dikenal origin ui tetap fail-closed', () => {
    const r = authorizeChatAiMutation('REVISION_ACTIVATE_CONFIRMED_XYZ', false, 'ui');
    assert(r.ok === false && r.reason === 'UNKNOWN_KEY', 'kunci asing harus UNKNOWN_KEY');
  });
  await check('S1-INV-07 DED Push #19 tidak regresi: finalize ui lolos, chat-ai ditolak', () => {
    assert(authorizeChatAiMutation('DED_FINALIZE', false, 'ui').ok === true, 'DED_FINALIZE ui ok');
    assert(authorizeChatAiMutation('DED_FINALIZE_FULL_AI', false, 'ui').ok === true, 'DED_FINALIZE_FULL_AI ui ok');
    const c = authorizeChatAiMutation('DED_FINALIZE', false, 'chat-ai');
    assert(c.ok === false && !c.ok && c.message === CHAT_AI_ADMIN_ONLY_MESSAGE, 'DED chat-ai ditolak kalimat owner');
  });

  /* ================= Helper keputusan berbasis keadaan ================= */
  console.log('== authorizeRevisionActivation (keadaan nyata) ==');
  await check('S1-HLP-01 pratinjau menunggu + Tamu (writes=false) → DIIZINKAN', () => {
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false }).ok === true, 'harus ok');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: undefined }).ok === true, 'undefined harus ok');
  });
  await check('S1-HLP-02 TANPA pratinjau menunggu + Tamu → DITOLAK kalimat owner', () => {
    const r = authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: false });
    assert(r.ok === false && !r.ok && r.message === CHAT_AI_ADMIN_ONLY_MESSAGE, 'harus ditolak kalimat owner');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: undefined }).ok === false, 'undefined ditolak');
  });
  await check('S1-HLP-03 peran bercapability (Estimator/Admin) konsisten di kedua keadaan', () => {
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: true }).ok === true, 'menunggu+cap ok');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: true }).ok === true, 'tanpa menunggu+cap ok (perilaku Admin lama utuh)');
  });

  /* ================= Predikat afirmasi ================= */
  console.log('== Afirmasi penutup owner ==');
  const isConfirm = (t: string): boolean =>
    rev.isAffirmativeConfirmation(t) || reg.isRevisionPreviewAffirmation(t);
  await check('S1-AFF-01 "itu aja" dan keluarga penutup owner dikenali', () => {
    for (const t of ['itu aja', 'Itu aja!', 'itu saja', 'oke itu aja', 'ya itu aja', 'segitu aja', 'sudah cukup', 'cukup', 'sudah', 'baik', 'siap', 'boleh', 'gas', 'lanjutkan']) {
      assert(reg.isRevisionPreviewAffirmation(t), `"${t}" harus dikenali isRevisionPreviewAffirmation`);
      assert(isConfirm(t), `"${t}" harus konfirmasi gabungan`);
    }
  });
  await check('S1-AFF-02 afirmasi lama tetap dikenali (ya/oke/iya/aktifkan)', () => {
    for (const t of ['ya', 'oke', 'iya', 'ok', 'aktifkan', 'setuju', 'lanjut']) {
      assert(isConfirm(t), `"${t}" harus konfirmasi`);
    }
  });
  await check('S1-AFF-03 bukan afirmasi tidak dikenali (jangkar penuh)', () => {
    for (const t of ['tidak', 'batal', 'ubah kolam jadi 50 m2', 'buatkan rab baru', 'itu aja tapi ganti lantai', 'berapa totalnya?', '']) {
      assert(!isConfirm(t), `"${t}" TIDAK boleh konfirmasi`);
    }
  });

  /* ================= Alur nyata: pratinjau → gerbang → aktivasi ================= */
  console.log('== Alur Gate 3 nyata ==');
  type Draft = ReturnType<typeof rab.buildUniversalDraft> extends { kind: 'draft'; draft: infer D } ? D : never;
  let pidCounter = 0;
  const buildSaved = (): { pid: string; draft: Draft } => {
    const pid = `PRJ-S1-${++pidCounter}`;
    const res = rab.buildUniversalDraft(MULTI_TEXT);
    assert(res.kind === 'draft', `build kind=${res.kind}`);
    const draft = (res as { kind: 'draft'; draft: Draft }).draft;
    rab.setLastUniversalDraft(draft, pid);
    const saved = dp.saveDraft({ draft, projectId: pid });
    assert(saved.ok, `saveDraft gagal: ${JSON.stringify(saved)}`);
    return { pid, draft };
  };
  const previewOf = (draft: Draft, pid: string, text: string) => {
    const out = rev.buildRevisionPreview(draft, text, pid);
    assert(out.kind === 'preview', `preview kind=${out.kind} (${JSON.stringify(out).slice(0, 300)})`);
    return (out as { kind: 'preview'; preview: rev.RevisionPreview }).preview;
  };

  await check('S1-FLOW-01 (a) Tamu klik aktivasi pratinjau → draft berubah + total baru diterapkan', () => {
    const { pid, draft } = buildSaved();
    const preview = previewOf(draft, pid, 'gedung B jadi 3 lantai');
    assert(preview.before.estimatedTotal === 1266143781.9039998, `golden multi bergerak: ${preview.before.estimatedTotal}`);
    assert(preview.after.estimatedTotal !== preview.before.estimatedTotal, 'total pratinjau harus berubah');
    // Klik tombol: pratinjau menunggu di percakapan ini + Tamu tanpa capability.
    const gate = authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false });
    assert(gate.ok === true, 'gerbang Tamu-klik harus lolos');
    const res = rev.activateRevision(pid, preview);
    assert(res.ok && !res.alreadyActivated, `aktivasi gagal: ${JSON.stringify(res)}`);
    const active = rab.getLastUniversalDraft(pid)!;
    assert(active.version === 2, `version=${active.version}, harap 2`);
    const rec = dp.peekPersistedDraft(pid)!;
    assert(rec.baseVersion === 2, `baseVersion=${rec.baseVersion}`);
    const v2 = (rec.versionHistory ?? []).find((h) => h.version === 2);
    assert(v2 !== undefined && v2!.activationKey === preview.activationKey, 'riwayat v2 + kunci aktivasi harus tercatat (audit draft-versions)');
    const totals = rab.computeSectionTotals(active);
    const sum = totals.reduce((s, x) => s + x.totals.estimatedTotal, 0);
    assert(Math.abs(sum - preview.after.estimatedTotal) < 0.01, `total aktif ${sum} != total pratinjau ${preview.after.estimatedTotal}`);
  });

  await check('S1-FLOW-02 (b) Tamu afirmasi "itu aja" sesudah pratinjau tampil → teraktivasi', () => {
    const { pid, draft } = buildSaved();
    const preview = previewOf(draft, pid, 'gedung B jadi 3 lantai');
    // Cabang Gate 3 view: pratinjau menunggu+dimiliki sini, teks afirmasi.
    assert(isConfirm('itu aja'), '"itu aja" harus afirmasi');
    const gate = authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false });
    assert(gate.ok === true, 'gerbang afirmasi harus lolos');
    const res = rev.activateRevision(pid, preview);
    assert(res.ok, `aktivasi gagal: ${JSON.stringify(res)}`);
    assert(rab.getLastUniversalDraft(pid)!.version === 2, 'versi harus 2 sesudah afirmasi');
  });

  await check('S1-FLOW-03 (c) mutasi tanpa pratinjau menunggu oleh Tamu → ditolak, draft utuh', () => {
    const { pid, draft } = buildSaved();
    const preview = previewOf(draft, pid, 'gedung B jadi 3 lantai');
    const storeBefore = storageSnapshot();
    // Tanpa keadaan menunggu (mis. pratinjau milik percakapan lain /
    // objek basi): view meneruskan awaiting=false → gerbang menolak
    // dan activateRevision tidak pernah dipanggil.
    const gate = authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: false });
    assert(gate.ok === false && !gate.ok && gate.message === CHAT_AI_ADMIN_ONLY_MESSAGE, 'harus ditolak kalimat owner');
    assert(rab.getLastUniversalDraft(pid)!.version === 1, 'versi tidak boleh naik');
    assert(dp.peekPersistedDraft(pid)!.baseVersion === 1, 'record tidak boleh naik');
    assert(storageSnapshot() === storeBefore, 'storage tidak boleh ditulis');
    void preview;
  });

  await check('S1-FLOW-04 (d) Estimator (capability) + Tamu konsisten pada pratinjau menunggu', () => {
    const a = buildSaved();
    const pa = previewOf(a.draft, a.pid, 'gedung B jadi 3 lantai');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: true }).ok === true, 'Estimator menunggu ok');
    assert(rev.activateRevision(a.pid, pa).ok, 'aktivasi Estimator gagal');
    assert(rab.getLastUniversalDraft(a.pid)!.version === 2, 'Estimator versi 2');
    const b = buildSaved();
    const pb = previewOf(b.draft, b.pid, 'gedung B jadi 3 lantai');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false }).ok === true, 'Tamu menunggu ok');
    assert(rev.activateRevision(b.pid, pb).ok, 'aktivasi Tamu gagal');
    assert(rab.getLastUniversalDraft(b.pid)!.version === 2, 'Tamu versi 2');
    // Tanpa menunggu: Estimator tetap boleh (Admin lama), Tamu tidak.
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: true }).ok === true, 'Estimator tanpa menunggu ok');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: false }).ok === false, 'Tamu tanpa menunggu ditolak');
  });

  await check('S1-FLOW-05 validasi payload tetap jalan di jalur ui: pratinjau basi ditolak stale', () => {
    const { pid, draft } = buildSaved();
    const p1 = previewOf(draft, pid, 'gedung B jadi 3 lantai');
    const p2 = previewOf(draft, pid, 'gedung B jadi 4 lantai');
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false }).ok === true, 'gerbang p1 ok');
    assert(rev.activateRevision(pid, p1).ok, 'p1 harus aktif');
    // p2 dibuat dari basis lama — walau gerbang ui lolos, validasi
    // activateRevision menolaknya stale (tidak ada tulis diam-diam).
    assert(authorizeRevisionActivation({ previewAwaitingConfirmationHere: true, writesEnabled: false }).ok === true, 'gerbang p2 ok');
    const stale = rev.activateRevision(pid, p2);
    assert(!stale.ok && (stale as { stale?: boolean }).stale === true, `p2 harus stale: ${JSON.stringify(stale)}`);
    assert(rab.getLastUniversalDraft(pid)!.version === 2, 'versi tetap 2 (satu pemenang)');
  });

  /* ================= Pin sumber view ================= */
  console.log('== Pin wiring view ==');
  const view = srcOf('../ai-tools/ezrab-ai/view.tsx');
  await check('S1-SRC-01 runRevisionActivation memutuskan dari keadaan ref (identitas + kepemilikan)', () => {
    const idx = view.indexOf('const runRevisionActivation');
    assert(idx >= 0, 'runRevisionActivation tidak ditemukan');
    const seg = view.slice(idx, idx + 5200);
    assert(seg.includes('pendingRevisionRef.current === pending'), 'identitas pratinjau menunggu harus diperiksa');
    assert(seg.includes('pendingRevisionConversationRef.current'), 'kepemilikan percakapan harus diperiksa');
    assert(seg.includes('authorizeRevisionActivation({'), 'wajib lewat authorizeRevisionActivation');
    assert(seg.includes('resolveChatWritesEnabled({'), 'bit capability diteruskan lewat resolusi peran efektif satu sumber');
    assert(seg.includes("demoWritesEnabled: hasCapability('edit-estimate')"), 'bit capability sesi PIN demo tetap menjadi masukan resolusi');
    // Mode Tes 2026-12-03: resolusi wajib membedakan "tanpa sesi
    // PIN" (Tamu demo/test → Super Admin) dari "sesi PIN tanpa
    // edit-estimate", dan sesi auth nyata tidak tersentuh.
    assert(seg.includes('hasPinDemoSession: activeRole !== null'), 'keberadaan sesi PIN diteruskan jujur ke resolusi');
    assert(seg.includes('hasRealAuthSession: supabaseSession !== null'), 'sesi auth nyata diteruskan jujur ke resolusi');
    // Sisa 3: aktivasi nyata berjalan lewat resolusi proyek SESUDAH
    // gerbang — urutan cap.ok → activateRevisionResolvingProject.
    assert(seg.includes('activateRevisionResolvingProject('), 'aktivasi nyata sesudah gerbang lewat resolusi proyek');
    const capIdx = seg.indexOf('if (!cap.ok)');
    const resolveIdx = seg.indexOf('activateRevisionResolvingProject(');
    assert(capIdx >= 0 && resolveIdx > capIdx, 'resolusi proyek hanya sesudah gerbang cap lolos');
  });
  await check('S1-SRC-02 ketiga pemanggil bermuara ke runRevisionActivation (tombol + afirmasi + panel)', () => {
    const calls = view.match(/runRevisionActivation\(pending\)/g) ?? [];
    assert(calls.length >= 3, `pemanggil runRevisionActivation=${calls.length}, harap >=3`);
    assert(view.includes("btn.action.kind === 'revision-confirm'"), 'handler tombol revision-confirm ada');
    assert(view.includes('handleActivateRevisionFromPanel'), 'handler panel ada');
  });
  await check('S1-SRC-03 cabang Gate 3 mengenali afirmasi penutup + finalisasi tidak mencurinya', () => {
    assert(view.includes('isRevisionPreviewAffirmation(msg)'), 'predikat penutup dipakai di view');
    assert(view.includes('!revisionPreviewAffirmation'), 'blok finalisasi dilewati saat afirmasi pratinjau');
    assert(view.includes('const revisionPreviewAffirmation ='), 'keadaan afirmasi pratinjau dihitung dari pendingOwnedHere');
  });
  await check('S1-SRC-04 gerbang push generik TIDAK meneruskan origin ui (permukaan chat utuh)', () => {
    assert(view.includes('authorizeChatAiMutation(key, resolveChatWritesEnabled({'), 'gerbang push generik tetap default chat-ai lewat resolusi peran efektif');
    assert(!view.includes("authorizeChatAiMutation(key, resolveChatWritesEnabled({\n      demoWritesEnabled: hasCapability('edit-estimate'),\n      explicitTryoutRole: readExplicitTryoutRole(),\n    }), 'ui')"), 'gerbang push tidak boleh origin ui');
    assert(!view.includes("authorizePushMutation('REVISION_ACTIVATE')"), 'aktivasi revisi tidak lagi lewat gerbang push generik');
  });
  await check('S1-SRC-05 inventaris: aturan ui menghormati two-step terkonfirmasi, bukan button-only', () => {
    const invSrc = srcOf('../ai-tools/ezrab-ai/mutationInventory.ts');
    assert(invSrc.includes("'REVISION_ACTIVATE_CONFIRMED'"), 'kunci terkonfirmasi terdaftar');
    assert(invSrc.includes("entry.confirmation === 'two-step'"), 'aturan ui mencakup two-step');
    assert(invSrc.includes('export function authorizeRevisionActivation'), 'helper keadaan diekspor');
  });

  /* ================= Sisa 3: aktivasi tanpa proyek aktif ================= */
  console.log('== Sisa 3: resolusi proyek aktivasi (Push #20) ==');
  const act = await import('../ai-tools/ezrab-ai/revisionActivation');
  const tmp = await import('../ai-tools/ezrab-ai/tempProject');
  const { activateRevisionResolvingProject } = act;

  await check('S3-FLOW-01 draft tak terikat + tanpa proyek aktif → proyek tercipta bernama draft, aktivasi sukses, total = pratinjau', () => {
    const res0 = rab.buildUniversalDraft(MULTI_TEXT);
    assert(res0.kind === 'draft', `build kind=${res0.kind}`);
    const draft = (res0 as { kind: 'draft'; draft: Draft }).draft;
    rab.setLastUniversalDraft(draft, null);
    const preview = previewOf(draft, null as unknown as string, 'gedung B jadi 3 lantai');
    assert(preview.projectId === null, 'pratinjau tak terikat projectId null');
    let createCalls = 0;
    let createdName = '';
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: null,
        projects: [],
        conversationProjectId: null,
        slotProjectId: null,
        baseDraft: draft,
        createProjectForDraft: (name) => {
          createCalls += 1;
          createdName = name;
          return { id: 'PRJ-S3-BARU', name };
        },
      },
      preview,
    );
    assert(outcome.ok, `aktivasi tak terikat gagal: ${JSON.stringify(outcome).slice(0, 400)}`);
    assert(createCalls === 1, `createProject dipanggil ${createCalls}×, harap 1`);
    assert(createdName === tmp.tempProjectNameForDraft(draft.title), `nama proyek "${createdName}" harus dari judul draft`);
    if (outcome.ok) {
      assert(outcome.created === true, 'created harus true');
      assert(outcome.projectNote.includes(createdName) && outcome.projectNote.includes('dibuat untuk draft ini'), 'pesan menyebut proyek baru');
      assert(outcome.activation.version === 2, `version=${outcome.activation.version}`);
    }
    const active = rab.getLastUniversalDraft('PRJ-S3-BARU')!;
    assert(active.version === 2, 'draft aktif proyek baru versi 2');
    const totals = rab.computeSectionTotals(active);
    const sum = totals.reduce((s, x) => s + x.totals.estimatedTotal, 0);
    assert(Math.abs(sum - preview.after.estimatedTotal) < 0.01, `total aktivasi ${sum} != total pratinjau ${preview.after.estimatedTotal}`);
    assert(dp.peekPersistedDraft('PRJ-S3-BARU')!.baseVersion === 2, 'record proyek baru baseVersion 2');
  });

  await check('S3-FLOW-02 proyek aktif pemilik draft → perilaku lama persis, tanpa proyek baru', () => {
    const { pid, draft } = buildSaved();
    const preview = previewOf(draft, pid, 'gedung B jadi 3 lantai');
    let createCalls = 0;
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: { id: pid, name: 'Proyek Aktif S3' },
        projects: [{ id: pid, name: 'Proyek Aktif S3' }],
        conversationProjectId: pid,
        slotProjectId: pid,
        baseDraft: draft,
        createProjectForDraft: () => {
          createCalls += 1;
          return { id: 'PRJ-S3-TIDAK-BOLEH', name: 'Tidak Boleh' };
        },
      },
      preview,
    );
    assert(outcome.ok, `aktivasi proyek aktif gagal: ${JSON.stringify(outcome).slice(0, 300)}`);
    assert(createCalls === 0, 'proyek aktif: tidak boleh membuat proyek baru');
    if (outcome.ok) {
      assert(outcome.created === false && outcome.project.id === pid, 'target = proyek aktif pemilik');
      assert(outcome.projectNote.includes('Proyek Aktif S3'), 'pesan menyebut proyek yang dipakai');
    }
    assert(rab.getLastUniversalDraft(pid)!.version === 2, 'versi 2 di proyek aktif');
    assert(dp.peekPersistedDraft('PRJ-S3-TIDAK-BOLEH') === null, 'tidak ada record proyek kejutan');
  });

  await check('S3-FLOW-03 draft terikat proyek A, proyek aktif B → aktivasi di A, record B tidak ditimpa', () => {
    const { pid: pidA, draft } = buildSaved();
    const preview = previewOf(draft, pidA, 'gedung B jadi 3 lantai');
    const pidB = 'PRJ-S3-B';
    let createCalls = 0;
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: { id: pidB, name: 'Proyek B' },
        projects: [
          { id: pidA, name: 'Proyek A' },
          { id: pidB, name: 'Proyek B' },
        ],
        conversationProjectId: pidA,
        slotProjectId: pidA,
        baseDraft: draft,
        createProjectForDraft: () => {
          createCalls += 1;
          return { id: 'PRJ-S3-BARU-2', name: 'Baru 2' };
        },
      },
      preview,
    );
    assert(outcome.ok, `aktivasi pemilik gagal: ${JSON.stringify(outcome).slice(0, 300)}`);
    assert(createCalls === 0, 'pemilik jelas: tidak membuat proyek baru');
    if (outcome.ok) {
      assert(outcome.project.id === pidA, 'aktivasi di proyek pemilik A');
      assert(outcome.projectNote.includes('Proyek A'), 'pesan menyebut proyek A');
    }
    assert(rab.getLastUniversalDraft(pidA)!.version === 2, 'A versi 2');
    assert(dp.peekPersistedDraft(pidB) === null, 'record B tidak ditimpa/dibuat');
  });

  await check('S3-FLOW-04 pembuatan proyek gagal → pesan jujur berlangkah berikutnya, draft utuh', () => {
    const res0 = rab.buildUniversalDraft(MULTI_TEXT);
    const draft = (res0 as { kind: 'draft'; draft: Draft }).draft;
    rab.setLastUniversalDraft(draft, null);
    const preview = previewOf(draft, null as unknown as string, 'gedung B jadi 3 lantai');
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: null,
        projects: [],
        conversationProjectId: null,
        slotProjectId: null,
        baseDraft: draft,
        createProjectForDraft: () => null,
      },
      preview,
    );
    assert(!outcome.ok, 'create gagal harus ok=false');
    if (!outcome.ok) {
      assert(outcome.message.includes('gagal dibuat'), 'pesan menyebut kegagalan pembuatan');
      assert(outcome.message.includes('menu Proyek'), 'pesan menyebut langkah berikutnya');
    }
    assert(rab.getLastUniversalDraft()!.version === 1, 'draft tetap versi 1');
  });

  await check('S3-FLOW-05 tanpa draft dasar cocok → tolak jujur, tidak membuat proyek', () => {
    const { draft } = buildSaved();
    const preview = previewOf(draft, null as unknown as string, 'gedung B jadi 3 lantai');
    let createCalls = 0;
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: null,
        projects: [],
        conversationProjectId: null,
        slotProjectId: null,
        baseDraft: null,
        createProjectForDraft: () => {
          createCalls += 1;
          return { id: 'PRJ-S3-X', name: 'X' };
        },
      },
      preview,
    );
    assert(!outcome.ok && createCalls === 0, 'tanpa draft dasar: tolak tanpa membuat proyek');
    if (!outcome.ok) assert(outcome.message.includes('Susun ulang draft'), 'pesan berlangkah berikutnya');
  });

  await check('S3-SRC-01 jalan buntu lama hilang; navigasi + riwayat membawa projectId tujuan', () => {
    assert(!view.includes('Tidak ada proyek aktif — revisi tidak dapat diaktifkan.'), 'pesan jalan buntu Push #20 harus hilang');
    assert(view.includes('activateRevisionResolvingProject('), 'view memakai resolusi proyek');
    assert(view.includes("action: { kind: 'navigate', menu: 'rab-estimasi', projectId: targetProject.id }"), 'navigasi aktivasi membawa projectId tujuan');
    assert(view.includes("action: { kind: 'revision-history', projectId: targetProject.id }"), 'riwayat aktivasi membawa projectId tujuan');
    assert(view.includes('if (btn.action.projectId) setCurrentProjectId(btn.action.projectId);'), 'handler navigasi menjadikan proyek tujuan aktif');
    const regSrc = srcOf('../ai-tools/ezrab-ai/actionRegistry.ts');
    assert(regSrc.includes("{ kind: 'navigate'; menu: string; projectId?: string }"), 'tipe navigate membawa projectId opsional');
    assert(regSrc.includes("{ kind: 'revision-history'; projectId?: string }"), 'tipe revision-history membawa projectId opsional');
  });

  await check('S3-SRC-02 guard ronde 3 utuh: tanpa pratinjau menunggu tetap ditolak sebelum resolusi proyek', () => {
    // Keadaan nyata tanpa pratinjau menunggu + Tamu → gerbang menolak
    // (S1-HLP-02) dan view mengembalikan cap.message sebelum
    // activateRevisionResolvingProject disentuh (urutan dipin
    // S1-SRC-01) — tidak ada proyek yang dibuat untuk aktivasi
    // tanpa pratinjau.
    const gate = authorizeRevisionActivation({ previewAwaitingConfirmationHere: false, writesEnabled: false });
    assert(gate.ok === false && !gate.ok && gate.message === CHAT_AI_ADMIN_ONLY_MESSAGE, 'tanpa pratinjau: kalimat owner');
    const idx = view.indexOf('const runRevisionActivation');
    const seg = view.slice(idx, idx + 5200);
    assert(seg.indexOf('return { message: cap.message }') < seg.indexOf('activateRevisionResolvingProject('), 'penolakan gerbang mendahului resolusi proyek');
  });

  console.log(`\nrevisionActivateUiOrigin: ${passed} passed, ${failed} failed`);
  if (failures.length > 0) console.log(`Gagal: ${failures.join(' | ')}`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
