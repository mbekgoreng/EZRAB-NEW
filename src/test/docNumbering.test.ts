/**
 * Tes regresi penomoran dokumen (RISET-2 §5).
 * Dijalankan via tsx (pola tes rumah repo) — BUKAN vitest-native.
 */
import { formatDocumentNumber, romanMonth, documentCodeFor } from '../ai-tools/document-ai/docNumbering';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}`);
  }
}
function throwsRange(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof RangeError;
  }
}

console.log('== (a) format skema §5 ==');
check('A1 ISO → BAST/PRJ-001/007/XII/2026',
  formatDocumentNumber({ code: 'BAST', projectCode: 'PRJ-001', seq: 7, date: '2026-12-04' }) === 'BAST/PRJ-001/007/XII/2026');
check('A2 kode kecil diuppercase',
  formatDocumentNumber({ code: 'spk', projectCode: 'PRJ-001', seq: 1, date: '2026-01-15' }) === 'SPK/PRJ-001/001/I/2026');
check('A3 urut 1000 apa adanya',
  formatDocumentNumber({ code: 'SRT', projectCode: 'PRJ-001', seq: 1000, date: '2026-06-01' }) === 'SRT/PRJ-001/1000/VI/2026');
check('A4 Date object diterima',
  formatDocumentNumber({ code: 'BAPP', projectCode: 'PRJ-2026-001', seq: 12, date: new Date(2026, 11, 4) }) === 'BAPP/PRJ-2026-001/012/XII/2026');

console.log('== (b) tanggal Indonesia & kosong ==');
check('B1 "4 Desember 2026"',
  formatDocumentNumber({ code: 'SPH', projectCode: 'PRJ-001', seq: 3, date: '4 Desember 2026' }) === 'SPH/PRJ-001/003/XII/2026');
check('B2 "Januari 2027"',
  formatDocumentNumber({ code: 'SPH', projectCode: 'PRJ-001', seq: 1, date: 'Januari 2027' }) === 'SPH/PRJ-001/001/I/2027');
{
  const now = new Date();
  const expected = `SPH/PRJ-001/001/${romanMonth(now.getMonth() + 1)}/${now.getFullYear()}`;
  check('B3 tanggal kosong → bulan/tahun berjalan',
    formatDocumentNumber({ code: 'SPH', projectCode: 'PRJ-001', seq: 1, date: '' }) === expected);
}
check('B4 tanggal sampah RangeError',
  throwsRange(() => formatDocumentNumber({ code: 'SPH', projectCode: 'PRJ-001', seq: 1, date: 'besok' })));

console.log('== (c) validasi masukan ==');
check('C1 kode kosong RangeError',
  throwsRange(() => formatDocumentNumber({ code: '', projectCode: 'PRJ-001', seq: 1, date: '2026-12-04' })));
check('C2 kode proyek kosong RangeError',
  throwsRange(() => formatDocumentNumber({ code: 'SPH', projectCode: '', seq: 1, date: '2026-12-04' })));
check('C3 urut 0 RangeError',
  throwsRange(() => formatDocumentNumber({ code: 'SPH', projectCode: 'PRJ-001', seq: 0, date: '2026-12-04' })));
check('C4 romanMonth 1..12',
  romanMonth(1) === 'I' && romanMonth(4) === 'IV' && romanMonth(9) === 'IX' && romanMonth(12) === 'XII');
check('C5 romanMonth 13 RangeError', throwsRange(() => romanMonth(13)));

console.log('== (d) peta kode jenis ==');
check('D1 berita-acara:pho → BAST', documentCodeFor('berita-acara', 'pho') === 'BAST');
check('D2 spk → SPK', documentCodeFor('spk') === 'SPK');
check('D3 id tak dikenal undefined', documentCodeFor('tidak-ada') === undefined);

console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);
