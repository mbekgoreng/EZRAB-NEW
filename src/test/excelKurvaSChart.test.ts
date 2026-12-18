/**
 * Grafik Kurva S native di ekspor Excel (2026-12-18).
 * Owner: export Excel tidak ada grafik garis naik seperti Manajemen.
 * Bukti: workbook nyata dari exportRABToProfessionalExcel memuat
 * xl/charts/chart*.xml lineChart yang menunjuk kolom F/H sheet
 * 13_Kurva_S, drawing terhubung, nilai cache cocok dengan tabel,
 * dan workbook tetap terbuka di ExcelJS.
 *
 * Jalankan: npx tsx src/test/excelKurvaSChart.test.ts
 */
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { exportRABToProfessionalExcel } from '../export/excelExportEngine';
import type { Project, Company } from '../types';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const company = {
  id: 'comp-1', name: '', address: '', phone: '', email: '', website: '',
  taxNumber: '', directorName: '', leadEstimatorName: '',
  defaultOverheadPercent: 5, defaultProfitPercent: 10,
  defaultContingencyPercent: 5, defaultTaxPercent: 11,
} as Company;

function project(withActual: boolean): Project {
  return {
    id: 'proj-kurva', projectNumber: 'PRJ-KURVA', name: 'Proyek Uji Kurva S',
    location: 'Jakarta', clientName: 'Klien Uji', status: 'draft',
    startDate: '2026-01-05', targetDate: '2026-02-15', currentVersion: 'Rev 00',
    sections: [{
      code: 'A', name: 'Pekerjaan Struktur',
      items: [{
        id: 'i1', projectId: 'proj-kurva', code: 'A.1',
        description: 'Beton bertulang', volume: 10, unit: 'm3',
        unitPrice: 1000000, amount: 10000000,
      }],
    }],
    rabItems: [],
    scheduleTasks: [
      { id: 't1', name: 'Pondasi', startWeek: 1, endWeek: 2, durationWeeks: 2, weightPercent: 40, actualProgressPercent: withActual ? 100 : 0 },
      { id: 't2', name: 'Struktur', startWeek: 3, endWeek: 6, durationWeeks: 4, weightPercent: 60, actualProgressPercent: withActual ? 50 : 0 },
    ],
  } as unknown as Project;
}

async function main(): Promise<void> {
  console.log('\n[1] Ekspor dengan realisasi: grafik rencana + realisasi');
  const blob = await exportRABToProfessionalExcel(project(true), company, { includeKurvaS: true });
  const buf = new Uint8Array(await blob.arrayBuffer());
  const zip = await JSZip.loadAsync(buf);
  const chartPaths = Object.keys(zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p));
  check('chart part ada', chartPaths.length === 1, chartPaths.join(','));
  const chartXml = chartPaths.length ? await zip.file(chartPaths[0])!.async('string') : '';
  check('lineChart', chartXml.includes('<c:lineChart>'));
  check('judul Kurva S', chartXml.includes('Kurva S — Proyek Uji Kurva S'));
  check('seri rencana menunjuk kolom F sheet 13_Kurva_S',
    chartXml.includes("'13_Kurva_S'!$F$6:$F$11"));
  check('seri realisasi menunjuk kolom H', chartXml.includes("'13_Kurva_S'!$H$6:$H$11"));
  check('kategori minggu kolom A', chartXml.includes("'13_Kurva_S'!$A$6:$A$11"));
  check('sumbu persen 0..1', chartXml.includes('<c:max val="1"/>') && chartXml.includes('formatCode="0%"'));
  check('cache rencana berakhir 1 (100%)', chartXml.includes('<c:pt idx="5"><c:v>1</c:v></c:pt>'));
  check('cache realisasi berakhir 0.7 (40% + 50%×60%)',
    chartXml.includes('<c:pt idx="5"><c:v>0.7</c:v></c:pt>'));

  const drawingPaths = Object.keys(zip.files).filter((p) => /^xl\/drawings\/drawing\d+\.xml$/.test(p));
  check('drawing ada', drawingPaths.length >= 1, drawingPaths.join(','));
  const drawingXml = drawingPaths.length
    ? await Promise.all(drawingPaths.map((p) => zip.file(p)!.async('string'))).then((a) => a.join(''))
    : '';
  check('drawing memuat jangkar chart', drawingXml.includes('Grafik Kurva S'));
  const ct = await zip.file('[Content_Types].xml')!.async('string');
  check('content type chart terdaftar', ct.includes('drawingml.chart+xml'));

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.getWorksheet('13_Kurva_S');
  check('workbook terbuka, sheet 13_Kurva_S ada', !!ws);
  const f11 = ws?.getCell('F11').value as any;
  const f11Val = typeof f11 === 'object' && f11 ? f11.result : f11;
  check('nilai tabel F11 = 1 cocok cache grafik', f11Val === 1, String(f11Val));

  console.log('\n[2] Tanpa realisasi: hanya seri rencana');
  const blob2 = await exportRABToProfessionalExcel(project(false), company, { includeKurvaS: true });
  const zip2 = await JSZip.loadAsync(new Uint8Array(await blob2.arrayBuffer()));
  const cp2 = Object.keys(zip2.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p));
  const xml2 = cp2.length ? await zip2.file(cp2[0])!.async('string') : '';
  check('chart tetap ada', cp2.length === 1);
  check('tidak ada seri realisasi karangan', !xml2.includes('$H$6'));

  console.log('\n[3] Tanpa tugas jadwal: tidak ada grafik karangan');
  const p3 = project(false) as any;
  p3.scheduleTasks = [];
  const blob3 = await exportRABToProfessionalExcel(p3, company, { includeKurvaS: true });
  const zip3 = await JSZip.loadAsync(new Uint8Array(await blob3.arrayBuffer()));
  const cp3 = Object.keys(zip3.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p));
  check('tidak ada chart tanpa data jadwal', cp3.length === 0, cp3.join(','));

  console.log(`\nexcelKurvaSChart: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
