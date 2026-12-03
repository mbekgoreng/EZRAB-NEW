/**
 * pacedScopeMigration.test.ts — cacat live Push #21 skenario 3
 * (2026-12-03): aktivasi revisi tanpa proyek aktif membuat proyek
 * baru + migrasi percakapan B5-3, tetapi bubble aktivasi chat
 * (termasuk kalimat "Proyek ... dibuat untuk draft ini") tidak
 * tampil — penyebutan proyek baru hanya ada di sidebar + umpan
 * aktivitas.
 *
 * Akar: postLocalAssistantPaced me-resolve scope SEKALI saat
 * dipanggil (pra-migrasi), lalu menunggu pacing minimum-display.
 * Selama tunggu itu efek migrasi B5-3 berjalan (createProject
 * mengubah storeProjectId): percakapan disalin ke proyek baru,
 * convIdRef pindah, pemetaan migrasi dicatat. Sesudah tunggu,
 * isScopeDisplayed(scopeLama) = false → bubble tidak ditampilkan
 * dan persist mendarat di percakapan asal. postAssistant tidak
 * kena cacat ini karena me-resolve sendScope SESUDAH gateWait.
 *
 * Perbaikan: postLocalAssistantPaced me-resolve ulang scope
 * sesudah pacing (finalScope) dan memakainya untuk cek tampil,
 * persist, dan captureConversationDraft; noteLocalCancelledIfNeeded
 * sama. Switch manual ke percakapan lain tidak punya pemetaan
 * migrasi → tetap pulang ke asal (semantik S3-C utuh).
 *
 * Gaya plain-tsx: `npx --yes tsx src/test/pacedScopeMigration.test.ts`
 *
 * BATAS UJI (jujur): pin urutan sumber atas view.tsx (komponen
 * React tidak dapat dijalankan di tsx) + pin kalimat pengungkapan
 * aktivasi. Bukti perilaku migrasi B5-3 ada di chatTempProjectB53
 * dan chatIso3cInflight; bukti tampil bubble sesudah migrasi tetap
 * butuh verifikasi browser live (skenario 3 diulang di Preview
 * berikutnya) — suite ini TIDAK menutup temuan live itu sendiri.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const view = readFileSync(join(process.cwd(), 'src/ai-tools/ezrab-ai/view.tsx'), 'utf8');
const activation = readFileSync(join(process.cwd(), 'src/ai-tools/ezrab-ai/revisionActivation.ts'), 'utf8');

// --- Ekstrak badan postLocalAssistantPaced ---
const fnStart = view.indexOf('const postLocalAssistantPaced = async');
check('postLocalAssistantPaced ditemukan', fnStart >= 0);
const fnEnd = view.indexOf('/* ---- P6 — handler panel Review draft ----', fnStart);
const body = fnStart >= 0 && fnEnd > fnStart ? view.slice(fnStart, fnEnd) : '';
check('badan postLocalAssistantPaced terekstrak', body.length > 500);

const waitIdx = body.lastIndexOf('await waitForMinimum(startedAt, minMs');
const finalScopeIdx = body.indexOf('const finalScope = scope ? resolveSendScope(scope) : null;');
const replyIdx = body.indexOf('const replyDisplayed = !finalScope || isScopeDisplayed(finalScope);');
check('pacing waitForMinimum ada', waitIdx >= 0);
check('scope di-resolve ulang (finalScope) SESUDAH pacing', finalScopeIdx > waitIdx && waitIdx >= 0,
  `wait=${waitIdx} finalScope=${finalScopeIdx}`);
check('replyDisplayed memakai finalScope', replyIdx > finalScopeIdx && finalScopeIdx >= 0);
check('persist memakai finalScope',
  body.includes("persistMessageScoped('assistant', content, finalScope);"));
check('captureConversationDraft memakai finalScope',
  body.includes('captureConversationDraft(content, finalScope?.conversationId ?? conversationId, finalScope?.projectId ?? projectId);'));
check('tidak ada lagi replyDisplayed dari scope pra-pacing',
  !body.includes('const replyDisplayed = !scope || isScopeDisplayed(scope);'));

// --- Catatan batal ikut pola yang sama ---
const cancelIdx = body.indexOf('const cancelScope = scope ? resolveSendScope(scope) : null;');
check('noteLocalCancelledIfNeeded me-resolve ulang (cancelScope)', cancelIdx >= 0);
check('catatan batal persist memakai cancelScope',
  body.includes("persistMessageScoped('assistant', text, cancelScope);"));

// --- Paritas: postAssistant tetap me-resolve sesudah gateWait ---
check('postAssistant me-resolve sendScope pasca-gateWait (pola acuan utuh)',
  view.includes('const sendScope = sendExec ? resolveSendScope({ conversationId: sendExec.record.conversationId, projectId: sendExec.record.projectId }) : undefined;'));

// --- Kalimat pengungkapan aktivasi tetap ada di pesan chat ---
check('pesan aktivasi menyertakan projectNote',
  view.includes('`${outcome.projectNote}\\n\\n`'));
check('projectNote cabang proyek-baru menyatakan pembuatan terbuka',
  activation.includes('dibuat untuk draft ini dan revisi diaktifkan di proyek tersebut.'));

// --- resolveSendScope mengikuti rantai migrasi (kontrak yang dipakai perbaikan) ---
const resolveStart = view.indexOf('const resolveSendScope = (captured: SendScope): SendScope => {');
const resolveBody = resolveStart >= 0 ? view.slice(resolveStart, resolveStart + 600) : '';
check('resolveSendScope mengikuti migratedConversationRef',
  resolveBody.includes('migratedConversationRef.current.get(scope.conversationId)'));
check('efek migrasi mencatat pemetaan sebelum convIdRef pindah',
  view.indexOf('migratedConversationRef.current.set(migrationConsumed.fromConversationId') <
    view.indexOf('convIdRef.current = conv.id;'));

console.log(`\npacedScopeMigration: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
