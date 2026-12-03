/**
 * repeatBasisPersistence.test.ts — persistensi basis "ulang" sesudah
 * reload (keputusan owner 2026-12-03, brief lima keputusan #2).
 *
 * Basis repeat per percakapan kini disimpan ke localStorage
 * (kunci per conversationId) dan dihidrasi ulang saat baca sesudah
 * reload, dengan validasi ulang: bentuk record utuh, proyek pemilik
 * masih ada, basis masih bisa dibangun/disajikan ulang, kedaluwarsa
 * 7 hari. Isolasi proyek STRICT (B-gap-3) tidak berubah: basis
 * proyek A tidak terlihat dari proyek B maupun konteks global, dan
 * mismatch proyek TIDAK menghapus record. Data korup/asing →
 * berperilaku persis seperti tanpa basis (jujur), tidak crash.
 *
 * Suite ini skrip asersi tsx polos: localStorage di-stub in-memory,
 * reload disimulasikan dengan dropRepeatBasisMemoryForTest()
 * (memori kosong, record persisten tetap). Tanpa jaringan.
 * Jalankan dari ROOT repo: npx --yes tsx src/test/repeatBasisPersistence.test.ts
 */
import {
  recordConversationRepeatBasis,
  getConversationRepeatBasis,
  clearConversationRepeatBasis,
  resetConversationDraftRegistryForTest,
  dropRepeatBasisMemoryForTest,
  REPEAT_BASIS_STORAGE_PREFIX,
  REPEAT_BASIS_TTL_MS,
} from '../ai-tools/ezrab-ai/conversationDraft';
import { emptyRabNeeds } from '../ai-tools/ezrab-ai/rabNeeds';

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

// ---------------------------------------------------------------------------
// Shim localStorage in-memory (antarmuka Storage minimal yang dipakai
// conversationDraft + hardenedStorage.loadVersioned).
// ---------------------------------------------------------------------------
class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number { return this.map.size; }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null; }
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
  removeItem(key: string): void { this.map.delete(key); }
  clear(): void { this.map.clear(); }
}

const storage = new MemoryStorage();
(globalThis as any).localStorage = storage;

const PROJECTS_KEY = 'ezrab_prod_projects';
function seedProjects(ids: string[]): void {
  // Bentuk legacy array polos diterima loadVersioned (v1).
  storage.setItem(PROJECTS_KEY, JSON.stringify(ids.map((id) => ({ id, name: `Proyek ${id}` }))));
}

const basisKey = (conversationId: string) => REPEAT_BASIS_STORAGE_PREFIX + conversationId;

function resetAll(): void {
  storage.clear();
  seedProjects(['PRJ-A', 'PRJ-B']);
  resetConversationDraftRegistryForTest();
}

const needs36 = () => ({ ...emptyRabNeeds(), kind: 'rumah' as const, buildingArea: 36, floors: 1 });

async function main() {
  // =======================================================================
  // 1. Basis template bertahan sesudah reload (memori kosong).
  // =======================================================================
  console.log('== 1. Basis template pulih sesudah reload ==');
  resetAll();
  recordConversationRepeatBasis('conv-1', {
    needs: needs36(),
    route: 'template',
    raw: 'Buatkan RAB rumah type 36',
    budgetIdr: 200_000_000,
    projectId: 'PRJ-A',
    universalDraftId: null,
    universalDraft: null,
  });
  check('1a record persisten tertulis', storage.getItem(basisKey('conv-1')) != null);
  dropRepeatBasisMemoryForTest(); // simulasi reload
  const recovered = getConversationRepeatBasis('conv-1', 'PRJ-A');
  check('1b basis pulih sesudah reload', recovered != null);
  check('1c raw utuh', recovered?.raw === 'Buatkan RAB rumah type 36', `raw=${recovered?.raw}`);
  check('1d needs utuh (buildingArea 36)', recovered?.needs?.buildingArea === 36,
    `buildingArea=${recovered?.needs?.buildingArea}`);
  check('1e budget utuh', recovered?.budgetIdr === 200_000_000, `budget=${recovered?.budgetIdr}`);
  check('1f route utuh', recovered?.route === 'template', `route=${recovered?.route}`);

  // =======================================================================
  // 2. Isolasi proyek STRICT sesudah reload: proyek B & konteks global
  //    tidak melihat basis proyek A; mismatch TIDAK menghapus record.
  // =======================================================================
  console.log('== 2. Isolasi proyek sesudah reload ==');
  dropRepeatBasisMemoryForTest();
  check('2a proyek B tidak melihat basis proyek A',
    getConversationRepeatBasis('conv-1', 'PRJ-B') === null);
  check('2b konteks global tidak melihat basis proyek A',
    getConversationRepeatBasis('conv-1', null) === null);
  check('2c record TIDAK terhapus oleh mismatch proyek',
    storage.getItem(basisKey('conv-1')) != null);
  check('2d proyek A tetap melihat basisnya sesudah mismatch',
    getConversationRepeatBasis('conv-1', 'PRJ-A') != null);

  // =======================================================================
  // 3. Basis universal pulih sesudah reload (draft terserialisasi utuh).
  // =======================================================================
  console.log('== 3. Basis universal pulih sesudah reload ==');
  resetAll();
  const fakeDraft: any = {
    id: 'udraft-1',
    title: 'RAB Villa 500 m2',
    spec: {},
    parts: [{ id: 'p1', title: 'Gedung', items: [] }],
    assumptions: [],
    warnings: [],
    changes: [],
    versions: [],
    version: 2,
    createdAt: '2026-12-03T00:00:00.000Z',
    lastTransfer: null,
  };
  recordConversationRepeatBasis('conv-villa', {
    needs: null,
    route: 'universal',
    raw: 'Buatkan RAB villa 500 m2 dengan kolam renang',
    budgetIdr: null,
    projectId: 'PRJ-A',
    universalDraftId: 'udraft-1',
    universalDraft: fakeDraft,
  });
  dropRepeatBasisMemoryForTest();
  const recoveredUniversal = getConversationRepeatBasis('conv-villa', 'PRJ-A');
  check('3a basis universal pulih', recoveredUniversal != null);
  check('3b draft universal utuh (id + versi)',
    recoveredUniversal?.universalDraft?.id === 'udraft-1' && recoveredUniversal?.universalDraft?.version === 2,
    `id=${recoveredUniversal?.universalDraft?.id} v=${recoveredUniversal?.universalDraft?.version}`);
  check('3c parts draft utuh', (recoveredUniversal?.universalDraft?.parts?.length ?? 0) === 1);

  // =======================================================================
  // 4. Kedaluwarsa 7 hari: record tua ditolak dan dihapus.
  // =======================================================================
  console.log('== 4. Kedaluwarsa 7 hari ==');
  resetAll();
  recordConversationRepeatBasis('conv-exp', {
    needs: needs36(), route: 'spec', raw: 'rumah 36', budgetIdr: null,
    projectId: 'PRJ-A', universalDraftId: null, universalDraft: null,
  });
  const expRecord = JSON.parse(storage.getItem(basisKey('conv-exp'))!);
  expRecord.savedAt = Date.now() - REPEAT_BASIS_TTL_MS - 1000;
  storage.setItem(basisKey('conv-exp'), JSON.stringify(expRecord));
  dropRepeatBasisMemoryForTest();
  check('4a basis kedaluwarsa ditolak', getConversationRepeatBasis('conv-exp', 'PRJ-A') === null);
  check('4b record kedaluwarsa dihapus', storage.getItem(basisKey('conv-exp')) === null);
  check('4c TTL tepat 7 hari', REPEAT_BASIS_TTL_MS === 7 * 24 * 60 * 60 * 1000);

  // =======================================================================
  // 5. Data korup/asing -> tanpa basis, record dihapus, tidak crash.
  // =======================================================================
  console.log('== 5. Data korup/asing fail-safe ==');
  resetAll();
  storage.setItem(basisKey('conv-corrupt'), '{ini bukan json');
  check('5a JSON korup -> null', getConversationRepeatBasis('conv-corrupt', 'PRJ-A') === null);
  check('5b record korup dihapus', storage.getItem(basisKey('conv-corrupt')) === null);

  storage.setItem(basisKey('conv-foreign'), JSON.stringify({
    v: 99, savedAt: Date.now(),
    basis: { needs: needs36(), route: 'template', raw: 'x', budgetIdr: null, projectId: 'PRJ-A', universalDraftId: null, universalDraft: null },
  }));
  check('5c versi asing -> null', getConversationRepeatBasis('conv-foreign', 'PRJ-A') === null);
  check('5d record asing dihapus', storage.getItem(basisKey('conv-foreign')) === null);

  storage.setItem(basisKey('conv-badneeds'), JSON.stringify({
    v: 1, savedAt: Date.now(),
    basis: {
      needs: { ...needs36(), buildingArea: 'tiga enam' },
      route: 'template', raw: 'x', budgetIdr: null, projectId: 'PRJ-A',
      universalDraftId: null, universalDraft: null,
    },
  }));
  check('5e needs tidak bisa dibangun ulang -> null',
    getConversationRepeatBasis('conv-badneeds', 'PRJ-A') === null);
  check('5f record needs rusak dihapus', storage.getItem(basisKey('conv-badneeds')) === null);

  // =======================================================================
  // 6. Proyek pemilik hilang -> basis mati (dihapus).
  // =======================================================================
  console.log('== 6. Proyek pemilik hilang ==');
  resetAll();
  recordConversationRepeatBasis('conv-orphan', {
    needs: needs36(), route: 'template', raw: 'rumah 36', budgetIdr: null,
    projectId: 'PRJ-A', universalDraftId: null, universalDraft: null,
  });
  seedProjects(['PRJ-B']); // PRJ-A terhapus
  dropRepeatBasisMemoryForTest();
  check('6a basis proyek hilang -> null', getConversationRepeatBasis('conv-orphan', 'PRJ-A') === null);
  check('6b record basis yatim dihapus', storage.getItem(basisKey('conv-orphan')) === null);

  // =======================================================================
  // 7. Basis scope-global (projectId null) persisten + isolasi dua arah.
  // =======================================================================
  console.log('== 7. Basis scope-global ==');
  resetAll();
  recordConversationRepeatBasis('conv-global', {
    needs: needs36(), route: 'template', raw: 'rumah 36', budgetIdr: null,
    projectId: null, universalDraftId: null, universalDraft: null,
  });
  dropRepeatBasisMemoryForTest();
  check('7a basis global pulih di konteks global',
    getConversationRepeatBasis('conv-global', null) != null);
  dropRepeatBasisMemoryForTest();
  check('7b basis global tidak terlihat di dalam proyek',
    getConversationRepeatBasis('conv-global', 'PRJ-A') === null);

  // =======================================================================
  // 8. clearConversationRepeatBasis menghapus memori + persisten.
  // =======================================================================
  console.log('== 8. Clear menghapus persisten ==');
  resetAll();
  recordConversationRepeatBasis('conv-clear', {
    needs: needs36(), route: 'template', raw: 'rumah 36', budgetIdr: null,
    projectId: 'PRJ-A', universalDraftId: null, universalDraft: null,
  });
  clearConversationRepeatBasis('conv-clear');
  check('8a record persisten terhapus', storage.getItem(basisKey('conv-clear')) === null);
  check('8b sesudah reload tetap tanpa basis',
    getConversationRepeatBasis('conv-clear', 'PRJ-A') === null);

  // =======================================================================
  // 9. Tanpa localStorage: perilaku memori lama utuh, tidak crash.
  // =======================================================================
  console.log('== 9. Tanpa localStorage ==');
  delete (globalThis as any).localStorage;
  resetConversationDraftRegistryForTest();
  recordConversationRepeatBasis('conv-nostorage', {
    needs: needs36(), route: 'template', raw: 'rumah 36', budgetIdr: null,
    projectId: 'PRJ-A', universalDraftId: null, universalDraft: null,
  });
  check('9a basis memori tetap bekerja tanpa storage',
    getConversationRepeatBasis('conv-nostorage', 'PRJ-A') != null);
  dropRepeatBasisMemoryForTest();
  check('9b tanpa storage, reload = tanpa basis (jujur)',
    getConversationRepeatBasis('conv-nostorage', 'PRJ-A') === null);
  (globalThis as any).localStorage = storage;

  console.log(`\nHASIL: ${pass} lulus, ${fail} gagal (total ${pass + fail})`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('SUITE ERROR:', err);
  process.exitCode = 1;
});
