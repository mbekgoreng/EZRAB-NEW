// W3-08 (2026-12-02) — ProjectDataRepository tahan payload salah bentuk.
// JSON valid tapi bukan array ({}, null, "teks", 5, true) sebelumnya lolos
// sebagai T[] lalu save() crash di list().filter. Sekarang payload seperti
// itu dikarantina pola m-09 (`<key>.corrupt-<timestamp>`), list() = [],
// elemen non-objek disaring, dan corruptionNotice terisi untuk banner view.
// Harness: tsx polos dari root repo (localStorage palsu di bawah).
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

import { ProjectDataRepository } from '../project-data/repository';
import type { ProjectPersonnel } from '../project-data/types';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name} ${detail}`); }
};

const KEY = 'ezrab:project:P1:personnel';
const corruptKeys = () => [...store.keys()].filter((k) => k.startsWith(`${KEY}.corrupt-`));
const newRepo = () => new ProjectDataRepository<ProjectPersonnel>('personnel', 'P1');
const entity = (id: string) => ({
  id, projectId: 'P1', createdAt: '', updatedAt: '', name: `Personil ${id}`,
}) as unknown as ProjectPersonnel;

// --- Payload salah bentuk: [] + karantina + notice, tanpa throw ---
for (const payload of ['{}', 'null', '"x"', '5', 'true']) {
  store.clear();
  store.set(KEY, payload);
  const repo = newRepo();
  let threw = false;
  let out: ProjectPersonnel[] = [];
  try { out = repo.list(); } catch { threw = true; }
  check(`payload ${payload} -> list() = [] tanpa throw`, !threw && Array.isArray(out) && out.length === 0, JSON.stringify(out));
  check(`payload ${payload} -> kunci .corrupt- terbentuk`, corruptKeys().length > 0, JSON.stringify([...store.keys()]));
  check(`payload ${payload} -> corruptionNotice terisi`, typeof repo.corruptionNotice === 'string' && repo.corruptionNotice.length > 0);
}

// list() berulang pada payload korup yang sama tidak menumpuk kunci karantina.
store.clear();
store.set(KEY, '{}');
const repoRepeat = newRepo();
repoRepeat.list();
repoRepeat.list();
check('list() berulang -> satu kunci karantina', corruptKeys().length === 1, JSON.stringify(corruptKeys()));

// --- Array berisi elemen non-objek: tersaring, objek utuh dipertahankan ---
store.clear();
store.set(KEY, JSON.stringify([entity('a'), 1, 'x', null, true, [1, 2]]));
const repoMixed = newRepo();
const mixed = repoMixed.list();
check('array campuran -> hanya elemen objek yang kembali', mixed.length === 1 && mixed[0].id === 'a', JSON.stringify(mixed));

// --- Sintaks rusak: perilaku m-09 lama utuh ---
store.clear();
store.set(KEY, '{broken json');
const repoBroken = newRepo();
let brokenThrew = false;
let brokenOut: ProjectPersonnel[] = [];
try { brokenOut = repoBroken.list(); } catch { brokenThrew = true; }
check('sintaks rusak -> [] tanpa throw + terkarantina', !brokenThrew && brokenOut.length === 0 && corruptKeys().length > 0, JSON.stringify([...store.keys()]));

// --- Array valid: dikembalikan apa adanya, tanpa karantina/notice ---
store.clear();
const validPayload = [entity('a'), entity('b')];
store.set(KEY, JSON.stringify(validPayload));
const repoValid = newRepo();
const validOut = repoValid.list();
check('array valid -> utuh apa adanya', validOut.length === 2 && validOut[0].id === 'a' && validOut[1].id === 'b' && (validOut[0] as any).name === 'Personil a', JSON.stringify(validOut));
check('array valid -> tanpa karantina & notice null', corruptKeys().length === 0 && repoValid.corruptionNotice === null);

// --- Kunci belum ada: [] bersih ---
store.clear();
const repoEmpty = newRepo();
check('kunci belum ada -> [] tanpa karantina', repoEmpty.list().length === 0 && corruptKeys().length === 0 && repoEmpty.corruptionNotice === null);

// --- save()/update()/remove() sesudah payload korup tidak crash ---
store.clear();
store.set(KEY, '{}');
const repoSave = newRepo();
let saveThrew = false;
try { repoSave.save(entity('baru')); } catch { saveThrew = true; }
check('save() sesudah payload korup tidak crash', !saveThrew);
const afterSave = repoSave.list();
check('save() sesudah korup -> entity tersimpan & terbaca', afterSave.length === 1 && afterSave[0].id === 'baru', JSON.stringify(afterSave));

store.clear();
store.set(KEY, '"teks"');
const repoOps = newRepo();
let opsThrew = false;
let upd: unknown = 'unset';
try {
  upd = repoOps.update('tidak-ada', { name: 'X' } as Partial<ProjectPersonnel>);
  repoOps.remove('tidak-ada');
} catch { opsThrew = true; }
check('update()/remove() sesudah payload korup tidak crash', !opsThrew && upd === undefined && repoOps.list().length === 0);

console.log(`\nPROJECT-SOURCE REPOSITORY: ${passed} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
