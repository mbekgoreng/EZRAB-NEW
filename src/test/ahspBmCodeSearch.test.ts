/**
 * AUDIT AREA B (2026-12-02) — pencarian kode Bina Marga parenthesized.
 *
 * Temuan B-05: pemilih katalog AHSP Proyek (ProjectAhspView) hanya
 * mencocokkan `item.code` + `item.name`, dan daftar AHSP Estimator
 * hanya mencocokkan code/ahspCode item proyek. Kode standar resmi
 * Bina Marga berbentuk parenthesized (mis. 2.3.(21a) = B.38,
 * 7.3.(1) = G.74) tidak pernah cocok, sehingga 1.134 item Bina Marga
 * tidak terjangkau lewat kode resminya di kedua permukaan pencarian —
 * padahal repository (WB-04) sudah mendukung pemetaan standardCode.
 *
 * Perilaku benar yang dikunci:
 *  1. Repository: getOfficialAhsp('2.3.(21a)') -> B.38 (prasyarat).
 *  2. ProjectAhspView: filter katalog mencocokkan standardCode.
 *  3. ProjectAhspView: filter daftar tersimpan mencocokkan standardCode
 *     lewat peta katalog.
 *  4. EstimatorAhspView: pencarian mencocokkan standardCode hasil
 *     resolusi repository untuk kode item.
 *
 * Jalankan: npx --yes tsx src/test/ahspBmCodeSearch.test.ts
 */
import { readFileSync } from 'fs';
import { officialAhspRepository } from '../data/nationalCostDatabase/officialAhspRepository';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ GAGAL: ${name} ${detail}`); }
}

const bm = officialAhspRepository.getOfficialAhsp('2.3.(21a)');
check('repository: 2.3.(21a) -> B.38', bm?.code === 'B.38', String(bm?.code));
check('repository: B.38 membawa standardCode 2.3.(21a)', (bm as any)?.standardCode === '2.3.(21a)', String((bm as any)?.standardCode));

const projectAhsp = readFileSync('src/components/project-source/ProjectAhspView.tsx', 'utf8');
check('ProjectAhspView: filter katalog mencocokkan standardCode',
  /standardCode[^\n]*toLowerCase\(\)\.includes\(catalogSearch/.test(projectAhsp) ||
  /catalogSearch[^\n]*standardCode/.test(projectAhsp));
check('ProjectAhspView: filter daftar tersimpan mencocokkan standardCode',
  /standardCode/.test(projectAhsp.split('filteredItems')[1]?.slice(0, 900) ?? ''));

const estimatorAhsp = readFileSync('src/components/estimator/EstimatorAhspView.tsx', 'utf8');
check('EstimatorAhspView: pencarian mencocokkan standardCode',
  /standardCode/.test(estimatorAhsp.split('filteredItems')[1]?.slice(0, 1200) ?? ''));

console.log(`\nahspBmCodeSearch: ${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
