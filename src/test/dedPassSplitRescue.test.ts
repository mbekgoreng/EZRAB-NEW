/**
 * dedPassSplitRescue.test.ts — perbaikan item 2+3 (2026-12-04, cacat
 * live Push #25): progres hidup DED Mendalam + penyelamatan pass gagal
 * pada jalur standar ded-ai-estimate.
 *
 * Cacat live: run Mendalam Gambar_Kerja.pdf menunjukkan layar statis
 * 55% ±23 menit tanpa penghitung grup hidup, dan pass "Instalasi
 * Listrik" (9 halaman) gagal total menjadi hasil parsial padahal
 * split-retry seharusnya menyelamatkan.
 *
 * Akar masalah yang dipin suite ini:
 *  1. View membuang event ANALYZE service (teks tetap + 55% tetap) dan
 *     tidak punya cabang VISION — kini pemetaan murni
 *     mapDedServiceProgress meneruskan e.message + e.percent apa adanya.
 *  2. Split-retry jalur standar hanya untuk MALFORMED; cabang
 *     PROVIDER_ERROR langsung FAILED — kini kegagalan provider layak
 *     belah (MODEL_TIMEOUT/MODEL_ERROR/MALFORMED_JSON) dipecah dua
 *     dengan anggaran maks +2 eksekusi per garis keturunan akar
 *     (DED_PROVIDER_SPLIT_BUDGET, cermin jalur Full AI).
 *  3. Akuntansi parsial menghitung induk terbelah sebagai gagal —
 *     kini induk ditandai supersededBySplit dan dikecualikan dari
 *     ringkasan + keputusan error nol-item; anak yang menentukan.
 *  4. Progres service senyap pada belahan/kegagalan/selesai pass —
 *     kini notify hidup di ketiga momen itu, dihitung dari pass daun
 *     (x ≤ y selalu).
 *
 * Suite ini skrip asersi tsx polos (pola fastTrackFullAiRetry.test.ts):
 * PDF sintetis minimal dibangun di dalam tes, aiToolsProviderClient
 * di-stub per skenario — TANPA panggilan AI berbayar, tanpa jaringan.
 * Jalankan dari ROOT repo: npx --yes tsx src/test/dedPassSplitRescue.test.ts
 * (setiap execute() memakai minimum ~3 detik — total ~30 detik.)
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  dedAiEstimateService,
  isSplittableDedProviderFailure,
  effectiveDedPassStatuses,
  summarizePassOutcomes,
  DED_PROVIDER_SPLIT_BUDGET,
} from '../ai-tools/ded-ai-estimate/service';
import { mapDedServiceProgress } from '../ai-tools/ded-ai-estimate/dedProgressMapping';
import { aiToolsProviderClient } from '../ai-tools/providerClient';
import type { DedAiProgressEvent, DedPassTraceEntry } from '../ai-tools/ded-ai-estimate/types';

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

// ---------------------------------------------------------------------------
// PDF sintetis minimal (generator yang sama dengan fastTrackFullAiRetry)
// ---------------------------------------------------------------------------
function escapePdfText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(pageTexts: string[]): Buffer {
  const objects: string[] = [];
  const n = pageTexts.length;
  const fontObj = 3 + n;
  const contentStart = fontObj + 1;
  const kids = pageTexts.map((_, i) => `${3 + i} 0 R`).join(' ');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`;
  for (let i = 0; i < n; i++) {
    objects[3 + i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentStart + i} 0 R >>`;
  }
  objects[fontObj] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (let i = 0; i < n; i++) {
    const stream = `BT /F1 12 Tf 72 720 Td (${escapePdfText(pageTexts[i])}) Tj ET`;
    objects[contentStart + i] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  const total = contentStart + n;
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < total; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

// ---------------------------------------------------------------------------
// Mock client: bentuk sukses/gagal mengikuti providerClient (AiToolsResult).
// Harga mock = nilai CONTOH fixture tes semata, bukan harga pasar/AHSP.
// ---------------------------------------------------------------------------
const itemPondasi = {
  name: 'Pondasi batu kali', category: 'Pondasi', units: 'm3', quantity: 0.12,
  quantityFormula: '4000 x 150 x 200 mm', dimensions: '4000 x 150 x 200 mm',
  quantitySource: 'DED_GEOMETRIC', sourcePages: [1],
  sourceEvidence: 'Dimensi pondasi 4000 x 150 x 200 mm',
  specification: 'Pondasi batu kali campuran 1:4', confidence: 'HIGH',
  estimatedUnitPrice: 950000, unitPriceNote: 'Estimasi contoh fixture tes',
};
const itemDinding = {
  name: 'Dinding bata merah', category: 'Dinding', units: 'm2', quantity: 30,
  quantityFormula: '10000 x 3000 mm', dimensions: '10000 x 3000 mm',
  quantitySource: 'DED_GEOMETRIC', sourcePages: [2],
  sourceEvidence: 'Dinding 10000 x 3000 mm',
  specification: 'Bata merah plester aci', confidence: 'HIGH',
  estimatedUnitPrice: 125000, unitPriceNote: 'Estimasi contoh fixture tes',
};
const itemKolom = {
  name: 'Kolom beton K-250', category: 'Struktur', units: 'm3', quantity: 0.27,
  quantityFormula: '300 x 300 x 3000 mm', dimensions: '300 x 300 x 3000 mm',
  quantitySource: 'DED_GEOMETRIC', sourcePages: [5],
  sourceEvidence: 'Kolom 300 x 300 x 3000 mm',
  specification: 'Kolom beton bertulang K-250', confidence: 'HIGH',
  estimatedUnitPrice: 4500000, unitPriceNote: 'Estimasi contoh fixture tes',
};
const itemSloof = {
  name: 'Sloof beton K-250', category: 'Struktur', units: 'm3', quantity: 0.36,
  quantityFormula: '200 x 300 x 6000 mm', dimensions: '200 x 300 x 6000 mm',
  quantitySource: 'DED_GEOMETRIC', sourcePages: [7],
  sourceEvidence: 'Sloof 200 x 300 x 6000 mm',
  specification: 'Sloof beton bertulang K-250', confidence: 'HIGH',
  estimatedUnitPrice: 4200000, unitPriceNote: 'Estimasi contoh fixture tes',
};
const itemLampu = {
  name: 'Instalasi titik lampu', category: 'Elektrikal', units: 'bh', quantity: 12,
  quantityFormula: '12 titik lampu dari denah instalasi', dimensions: null,
  quantitySource: 'DED_EXPLICIT', sourcePages: [9],
  sourceEvidence: '12 titik lampu',
  specification: 'Titik lampu LED', confidence: 'HIGH',
  estimatedUnitPrice: 350000, unitPriceNote: 'Estimasi contoh fixture tes',
};

type Behavior = (prompt: string, callIndex: number) => unknown;
let behavior: Behavior = () => ({ workItems: [] });
let callCount = 0;

const providerFailure = (code: string, retryable: boolean, message?: string) => ({
  success: false,
  errorCode: code,
  stage: 'analyze',
  message: message ?? (code === 'MODEL_TIMEOUT'
    ? 'Proses AI memakan waktu terlalu lama dan dibatalkan.'
    : 'Penyedia layanan AI menolak permintaan.'),
  retryable,
});

(aiToolsProviderClient as any).execute = async (request: any) => {
  callCount++;
  const payload = behavior(String(request?.prompt || ''), callCount);
  if (payload && typeof payload === 'object' && (payload as any).__fail) {
    const f = (payload as any).__fail;
    return providerFailure(f.code, f.retryable, f.message);
  }
  return {
    success: true,
    content: typeof payload === 'string' ? payload : JSON.stringify(payload),
    structured: null,
    requestId: `mock-req-${callCount}`,
    provider: 'mock',
    model: 'mock-model',
    usage: { inputTokens: 10, outputTokens: 20, cachedTokens: null },
  };
};

function resetMock(next: Behavior) {
  behavior = next;
  callCount = 0;
}

async function runStd(buffer: Buffer, fileName: string, events?: DedAiProgressEvent[]): Promise<any> {
  return dedAiEstimateService.execute({
    fileName,
    buffer,
    projectType: 'BANGUNAN',
    mode: 'DETAIL',
    policy: 'FULL_AI',
    onProgress: events ? (e) => events.push({ ...e }) : undefined,
  });
}

const warningsOf = (out: any): string[] => out.analysisTrace?.warnings ?? [];
const hasWarning = (out: any, needle: string) => warningsOf(out).some((w) => w.includes(needle));
const passesOf = (out: any): DedPassTraceEntry[] => out.analysisTrace?.passes ?? [];

const pdfDuaHalaman = () => buildPdf([
  'MARKER-PONDASI Denah pondasi batu kali dimensi 4000 x 150 x 200 mm galian tanah.',
  'MARKER-DINDING Dinding bata merah 10000 x 3000 mm plesteran aci.',
]);

async function main() {
  try {
    // =====================================================================
    // A. MODEL_TIMEOUT sekali (sesudah retry internal) -> belah -> anak
    //    berhasil: item kedua anak masuk, TIDAK parsial, induk superseded.
    // =====================================================================
    console.log('== A. MODEL_TIMEOUT -> split provider -> anak menyelamatkan ==');
    resetMock((prompt) => {
      const hasP = prompt.includes('MARKER-PONDASI');
      const hasD = prompt.includes('MARKER-DINDING');
      if (hasP && hasD) return { __fail: { code: 'MODEL_TIMEOUT', retryable: true } };
      if (hasP) return { workItems: [itemPondasi] };
      if (hasD) return { workItems: [itemDinding] };
      return { workItems: [] };
    });
    const eventsA: DedAiProgressEvent[] = [];
    const outA: any = await runStd(pdfDuaHalaman(), 'a-timeout-split.pdf', eventsA);
    check('A1 sukses (bukan error)', outA.success === true, `success=${outA.success} code=${outA.errorCode} msg=${outA.message}`);
    check('A2 item dari kedua anak masuk hasil',
      (outA.items ?? []).some((i: any) => i.name === 'Pondasi batu kali') &&
      (outA.items ?? []).some((i: any) => i.name === 'Dinding bata merah'),
      JSON.stringify((outA.items ?? []).map((i: any) => i.name)));
    check('A3 hasil TIDAK parsial (induk terbelah tidak dihitung gagal)',
      outA.partial === false && outA.passSummary?.partial === false,
      JSON.stringify(outA.passSummary));
    check('A4 passSummary: 2 daun, 2 berhasil, 0 gagal',
      outA.passSummary?.totalPasses === 2 && outA.passSummary?.succeededPasses === 2 && outA.passSummary?.failedPasses === 0,
      JSON.stringify(outA.passSummary));
    const parentA = passesOf(outA).find((p) => p.supersededBySplit);
    check('A5 jejak induk supersededBySplit, FAILED MODEL_TIMEOUT',
      !!parentA && parentA.status === 'FAILED' && parentA.errorCode === 'MODEL_TIMEOUT',
      JSON.stringify(passesOf(outA).map((p) => [p.clusterLabel, p.status, p.supersededBySplit])));
    check('A6 reason induk menjelaskan belahan + kelas error',
      !!parentA && (parentA.reason ?? '').includes('MODEL_TIMEOUT') && (parentA.reason ?? '').includes('dipecah dua'),
      parentA?.reason);
    check('A7 deklarasi belahan di warnings (bukan "mungkin tidak lengkap")',
      hasWarning(outA, 'gagal diproses (MODEL_TIMEOUT) — dipecah menjadi 2 pass') &&
      !hasWarning(outA, 'mungkin tidak lengkap'),
      JSON.stringify(warningsOf(outA)));
    check('A8 ringkasan belahan jujur: seluruh cakupan berhasil',
      hasWarning(outA, 'Selama analisis ini, 1 pass dipecah dan dicoba ulang') &&
      hasWarning(outA, 'seluruh cakupan pass yang dipecah berhasil'),
      JSON.stringify(warningsOf(outA)));
    check('A9 total panggilan = induk 2 upaya (awal+retry) + 2 anak = 4',
      callCount === 4, `calls=${callCount}`);
    check('A10 progres: event deklarasi belahan hadir saat belahan terjadi',
      eventsA.some((e) => e.stage === 'ANALYZE' && e.message.includes('dipecah menjadi 2 pass')),
      JSON.stringify(eventsA.filter((e) => e.stage === 'ANALYZE').map((e) => e.message)));

    // =====================================================================
    // B. Selalu MODEL_TIMEOUT di semua belahan -> parsial terdeklarasi,
    //    anak gagal terhitung, TANPA belahan provider kedua per akar.
    // =====================================================================
    console.log('== B. Selalu timeout -> parsial, anggaran belahan terbatas ==');
    resetMock((prompt) => {
      if (prompt.includes('MARKER-ELK')) return { __fail: { code: 'MODEL_TIMEOUT', retryable: true } };
      return { workItems: [itemPondasi] };
    });
    const pdfB = buildPdf([
      ...Array.from({ length: 6 }, (_, i) => `DENAH LANTAI ${i + 1} MARKER-ARS-${i + 1} ruangan dimensi pondasi 4000 x 150 x 200 mm.`),
      ...Array.from({ length: 6 }, (_, i) => `DENAH INSTALASI LISTRIK MARKER-ELK-${i + 7} titik lampu kabel daya.`),
    ]);
    const outB: any = await runStd(pdfB, 'b-selalu-timeout.pdf');
    check('B1 sukses parsial (item pass lain tetap masuk)',
      outB.success === true && (outB.items ?? []).length >= 1,
      `success=${outB.success} items=${(outB.items ?? []).length} code=${outB.errorCode}`);
    check('B2 partial=true terdeklarasi', outB.partial === true && outB.passSummary?.partial === true,
      JSON.stringify(outB.passSummary));
    check('B3 passSummary: 3 daun (1 berhasil, 2 anak gagal)',
      outB.passSummary?.totalPasses === 3 && outB.passSummary?.succeededPasses === 1 && outB.passSummary?.failedPasses === 2,
      JSON.stringify(outB.passSummary));
    check('B4 peringatan menyebut pass ANAK yang gagal',
      hasWarning(outB, 'Pass "Instalasi Listrik (bagian 1/2)"') &&
      hasWarning(outB, 'Pass "Instalasi Listrik (bagian 2/2)"') &&
      hasWarning(outB, 'mungkin tidak lengkap'),
      JSON.stringify(warningsOf(outB)));
    check('B5 induk listrik superseded dengan deklarasi belahan',
      passesOf(outB).some((p) => p.clusterLabel === 'Instalasi Listrik' && p.supersededBySplit === true) &&
      /Pass "Instalasi Listrik" \(hal\./.test(warningsOf(outB).join('\n')),
      JSON.stringify(passesOf(outB).map((p) => [p.clusterLabel, p.supersededBySplit])));
    check('B6 ringkasan belahan jujur: hasil akhir tetap parsial',
      hasWarning(outB, 'Selama analisis ini, 1 pass dipecah') && hasWarning(outB, 'hasil akhir tetap parsial'),
      JSON.stringify(warningsOf(outB)));
    check('B7 panggilan terbatas: 1 arsitektur + induk 2 + 2 anak x2 = 7 (tanpa belahan provider kedua)',
      callCount === 7, `calls=${callCount}`);
    check('B8 tidak ada cucu belahan provider',
      !passesOf(outB).some((p) => /\(bagian \d\/2\) \(bagian/.test(p.clusterLabel)),
      JSON.stringify(passesOf(outB).map((p) => p.clusterLabel)));

    // =====================================================================
    // C. AUTH_REQUIRED -> TIDAK dibelah.
    // =====================================================================
    console.log('== C. AUTH_REQUIRED -> tanpa belahan ==');
    resetMock(() => ({ __fail: { code: 'AUTH_REQUIRED', retryable: false } }));
    const outC: any = await runStd(pdfDuaHalaman(), 'c-auth.pdf');
    check('C1 error AUTH_REQUIRED', outC.success === false && outC.errorCode === 'AUTH_REQUIRED',
      `success=${outC.success} code=${outC.errorCode}`);
    check('C2 tepat 1 panggilan (1 pass FAILED, tanpa anak)', callCount === 1, `calls=${callCount}`);
    check('C3 tanpa catatan belahan di pesan error', !(outC.message ?? '').includes('dipecah'),
      outC.message);

    // =====================================================================
    // D. MALFORMED tetap dibelah DAN hasil tidak lagi parsial bila anak
    //    menyelamatkan cakupan penuh (akuntansi superseded).
    // =====================================================================
    console.log('== D. MALFORMED -> split -> tidak parsial ==');
    resetMock((prompt) => {
      const hasP = prompt.includes('MARKER-PONDASI');
      const hasD = prompt.includes('MARKER-DINDING');
      if (hasP && hasD) return 'Prosa model tanpa JSON sama sekali.';
      if (hasP) return { workItems: [itemPondasi] };
      if (hasD) return { workItems: [itemDinding] };
      return { workItems: [] };
    });
    const eventsD: DedAiProgressEvent[] = [];
    const outD: any = await runStd(pdfDuaHalaman(), 'd-malformed-split.pdf', eventsD);
    check('D1 sukses dengan item kedua anak',
      outD.success === true && (outD.items ?? []).length === 2,
      `success=${outD.success} items=${(outD.items ?? []).length} code=${outD.errorCode}`);
    check('D2 hasil TIDAK parsial sesudah penyelamatan MALFORMED',
      outD.partial === false && outD.passSummary?.failedPasses === 0,
      JSON.stringify(outD.passSummary));
    const parentD = passesOf(outD).find((p) => p.supersededBySplit);
    check('D3 induk MALFORMED superseded', !!parentD && parentD.status === 'MALFORMED_RESPONSE',
      JSON.stringify(passesOf(outD).map((p) => [p.clusterLabel, p.status, p.supersededBySplit])));
    check('D4 deklarasi belahan MALFORMED di warnings, tanpa "mungkin tidak lengkap"',
      hasWarning(outD, 'format keluaran yang tidak sesuai') &&
      hasWarning(outD, 'dipecah menjadi 2 pass') &&
      !hasWarning(outD, 'mungkin tidak lengkap'),
      JSON.stringify(warningsOf(outD)));
    check('D5 panggilan = induk 2 upaya malformed + 2 anak = 4', callCount === 4, `calls=${callCount}`);
    check('D6 belahan MALFORMED kini dinyatakan di progres (tidak senyap)',
      eventsD.some((e) => e.stage === 'ANALYZE' && e.message.includes('dipecah menjadi 2 pass')),
      JSON.stringify(eventsD.filter((e) => e.stage === 'ANALYZE').map((e) => e.message)));

    // =====================================================================
    // E. Progres hidup: 3 pass akar, 1 belahan -> hitungan berubah
    //    (1/3 -> 2/4), x ≤ y selalu, percent daun naik, deklarasi
    //    belahan mendahului pengiriman anak.
    // =====================================================================
    console.log('== E. Progres hidup 3 pass + 1 belahan ==');
    resetMock((prompt) => {
      // Hitung marker STR UNIK (blok halaman memuat judul + teks sehingga
      // satu marker bisa muncul dua kali dalam satu prompt).
      const strPages = new Set([...prompt.matchAll(/MARKER-STR-(\d)/g)].map((m) => m[1]));
      if (strPages.size >= 3) return { __fail: { code: 'MODEL_TIMEOUT', retryable: true } };
      if (prompt.includes('MARKER-STR-1')) return { workItems: [itemKolom] };
      if (prompt.includes('MARKER-STR-3')) return { workItems: [itemSloof] };
      if (prompt.includes('MARKER-ELK')) return { workItems: [itemLampu] };
      return { workItems: [itemPondasi] };
    });
    const pdfE = buildPdf([
      ...Array.from({ length: 4 }, (_, i) => `DENAH LANTAI ${i + 1} MARKER-ARS-${i + 1} ruangan dimensi pondasi 4000 x 150 x 200 mm.`),
      ...Array.from({ length: 4 }, (_, i) => `DENAH PONDASI MARKER-STR-${i + 1} kolom 300 x 300 x 3000 mm sloof 200 x 300 x 6000 mm.`),
      ...Array.from({ length: 4 }, (_, i) => `DENAH INSTALASI LISTRIK MARKER-ELK-${i + 9} 12 titik lampu kabel.`),
    ]);
    const eventsE: DedAiProgressEvent[] = [];
    const outE: any = await runStd(pdfE, 'e-progres.pdf', eventsE);
    check('E1 sukses tidak parsial', outE.success === true && outE.partial === false,
      `success=${outE.success} partial=${outE.partial} code=${outE.errorCode} msg=${outE.message}`);
    const analyzeE = eventsE.filter((e) => e.stage === 'ANALYZE');
    const fractionsE = analyzeE.flatMap((e) => [...e.message.matchAll(/(\d+)\/(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const));
    check('E2 semua hitungan kelompok x/y memenuhi x ≤ y',
      fractionsE.length > 0 && fractionsE.every(([x, y]) => x <= y),
      JSON.stringify(fractionsE));
    const idx13 = analyzeE.findIndex((e) => e.message.includes('(kelompok 1/3)'));
    const idx24 = analyzeE.findIndex((e) => e.message.includes('kelompok kini 2/4'));
    check('E3 hitungan berubah 1/3 -> 2/4 sesudah belahan', idx13 >= 0 && idx24 > idx13,
      JSON.stringify(analyzeE.map((e) => e.message)));
    check('E4 pesan pengiriman menyertakan nama pass + kelompok',
      analyzeE.some((e) => e.message.includes('Mengirim pass "Struktur & Pondasi" (kelompok 2/3)')),
      JSON.stringify(analyzeE.map((e) => e.message)));
    const idxSplit = analyzeE.findIndex((e) => e.message.includes('dipecah menjadi 2 pass'));
    const idxChild = analyzeE.findIndex((e) => e.message.includes('Mengirim pass "Struktur & Pondasi (bagian 1/2)"'));
    check('E5 deklarasi belahan tampil SEBELUM anak dikirim', idxSplit >= 0 && idxChild > idxSplit,
      `split=${idxSplit} child=${idxChild}`);
    const doneE = analyzeE.filter((e) => /Kelompok halaman \d+\/\d+ selesai/.test(e.message));
    check('E6 event selesai per daun: 4 daun, memuat item terkumpul',
      doneE.length === 4 && doneE.every((e) => e.message.includes('item terkumpul sejauh ini')),
      JSON.stringify(doneE.map((e) => e.message)));
    check('E7 percent event selesai naik tegas dan berakhir 75',
      doneE.every((e, i) => i === 0 || e.percent > doneE[i - 1].percent) &&
      doneE[doneE.length - 1]?.percent === 75,
      JSON.stringify(doneE.map((e) => e.percent)));
    check('E8 semua percent ANALYZE dalam pita formula 50–75 (tidak pernah >100)',
      analyzeE.every((e) => e.percent >= 50 && e.percent <= 75),
      JSON.stringify(analyzeE.map((e) => e.percent)));
    check('E9 panggilan = ars 1 + struktur induk 2 + listrik 1 + 2 anak = 6',
      callCount === 6, `calls=${callCount}`);

    // =====================================================================
    // F. Nol item: induk timeout terbelah, anak menjawab sah kosong ->
    //    NO_DATA (induk superseded tidak menyalahkan provider).
    // =====================================================================
    console.log('== F. Nol item: anak kosong sah -> NO_DATA ==');
    resetMock((prompt) => {
      const hasP = prompt.includes('MARKER-PONDASI');
      const hasD = prompt.includes('MARKER-DINDING');
      if (hasP && hasD) return { __fail: { code: 'MODEL_TIMEOUT', retryable: true, message: 'timeout induk' } };
      return { workItems: [] };
    });
    const outF: any = await runStd(pdfDuaHalaman(), 'f-nol-kosong.pdf');
    check('F1 error NO_DATA (bukan MODEL_TIMEOUT induk)',
      outF.success === false && outF.errorCode === 'NO_DATA',
      `code=${outF.errorCode} msg=${outF.message}`);
    check('F2 pesan menyebut model tidak menemukan pekerjaan + catatan belahan',
      (outF.message ?? '').includes('tidak menemukan pekerjaan') &&
      (outF.message ?? '').includes('dipecah dan dicoba ulang'),
      outF.message);
    check('F3 panggilan = induk 2 + 2 anak = 4', callCount === 4, `calls=${callCount}`);

    // =====================================================================
    // G. Nol item: anak gagal provider -> error provider ANAK yang
    //    diteruskan (sebaliknya dari F).
    // =====================================================================
    console.log('== G. Nol item: anak gagal provider -> error anak ==');
    resetMock((prompt) => {
      const hasP = prompt.includes('MARKER-PONDASI');
      const hasD = prompt.includes('MARKER-DINDING');
      if (hasP && hasD) return { __fail: { code: 'MODEL_TIMEOUT', retryable: true, message: 'timeout induk' } };
      return { __fail: { code: 'MODEL_TIMEOUT', retryable: true, message: 'timeout anak' } };
    });
    const outG: any = await runStd(pdfDuaHalaman(), 'g-nol-anak-gagal.pdf');
    check('G1 error MODEL_TIMEOUT dari anak (bukan induk)',
      outG.success === false && outG.errorCode === 'MODEL_TIMEOUT' &&
      (outG.message ?? '').includes('timeout anak') && !(outG.message ?? '').includes('timeout induk'),
      `code=${outG.errorCode} msg=${outG.message}`);
    check('G2 pesan menyebut belahan yang sudah dicoba',
      (outG.message ?? '').includes('dipecah dan dicoba ulang'), outG.message);
    check('G3 panggilan = induk 2 + 2 anak x2 = 6', callCount === 6, `calls=${callCount}`);

    // =====================================================================
    // H. Pin murni: klasifikasi belah, akuntansi superseded, pemetaan view.
    // =====================================================================
    console.log('== H. Pin murni helper + pemetaan view ==');
    check('H1 MODEL_TIMEOUT/MODEL_ERROR/MALFORMED_JSON layak belah',
      isSplittableDedProviderFailure({ success: false, errorCode: 'MODEL_TIMEOUT' }) &&
      isSplittableDedProviderFailure({ success: false, errorCode: 'MODEL_ERROR' }) &&
      isSplittableDedProviderFailure({ success: false, errorCode: 'MALFORMED_JSON' }));
    check('H2 AUTH_REQUIRED/NETWORK_ERROR/MODEL_PROVIDER_404 TIDAK dibelah',
      !isSplittableDedProviderFailure({ success: false, errorCode: 'AUTH_REQUIRED' }) &&
      !isSplittableDedProviderFailure({ success: false, errorCode: 'NETWORK_ERROR' }) &&
      !isSplittableDedProviderFailure({ success: false, errorCode: 'MODEL_PROVIDER_404' }) &&
      !isSplittableDedProviderFailure({ success: true, errorCode: 'MODEL_TIMEOUT' }));
    check('H3 anggaran belahan provider = 2 (maks +2 eksekusi per akar)',
      DED_PROVIDER_SPLIT_BUDGET === 2);
    const trace = (status: DedPassTraceEntry['status'], supersededBySplit = false): DedPassTraceEntry => ({
      passIndex: 0, clusterLabel: 'G', pageTypes: [], pages: [], productId: 'DED_AI_DETAIL',
      mode: 'DETAIL', maxTokens: 24000, status, itemCount: 0, supersededBySplit,
    });
    const rescued = summarizePassOutcomes([trace('FAILED', true), trace('OK'), trace('OK')]);
    check('H4 induk FAILED superseded + 2 anak OK -> tidak parsial, total 2',
      rescued.partial === false && rescued.totalPasses === 2 && rescued.failedPasses === 0,
      JSON.stringify(rescued));
    const childFailed = summarizePassOutcomes([trace('MALFORMED_RESPONSE', true), trace('FAILED'), trace('OK')]);
    check('H5 anak FAILED tetap parsial (induk superseded tidak menutupinya)',
      childFailed.partial === true && childFailed.failedPasses === 1 && childFailed.totalPasses === 2,
      JSON.stringify(childFailed));
    check('H6 effectiveDedPassStatuses mengecualikan superseded',
      JSON.stringify(effectiveDedPassStatuses([trace('FAILED', true), trace('EMPTY_RESPONSE')])) ===
      JSON.stringify(['EMPTY_RESPONSE']));

    const ev = (stage: string, percent: number, message: string) => ({ stage, percent, message });
    const single = { fileIndex: 0, fileCount: 1, fileName: 'a.pdf' };
    const mAnalyze = mapDedServiceProgress(ev('ANALYZE', 63, 'Mengirim pass "X" (kelompok 2/4) ke model AI…'), single);
    check('H7 view ANALYZE: percent service diteruskan (63), statusLine = e.message',
      mAnalyze?.percent === 63 && mAnalyze?.statusLine === 'Mengirim pass "X" (kelompok 2/4) ke model AI…',
      JSON.stringify(mAnalyze));
    const mMulti = mapDedServiceProgress(ev('ANALYZE', 50, 'Kelompok halaman 1/2 selesai — 3 item terkumpul sejauh ini…'),
      { fileIndex: 1, fileCount: 2, fileName: 'b.pdf' });
    check('H8 view multi-file: percent base+span, statusLine diawali nama file',
      mMulti?.percent === 75 && (mMulti?.statusLine ?? '').startsWith('b.pdf: '),
      JSON.stringify(mMulti));
    const mVision = mapDedServiceProgress(ev('VISION', 20, 'Menganalisis gambar halaman 3…'), single);
    check('H9 view VISION: cabang ada, percent 20, tahap extract aktif',
      mVision?.percent === 20 && mVision?.statusLine === 'Menganalisis gambar halaman 3…' &&
      mVision?.marks.some((m) => m.key === 'extract' && m.status === 'active'),
      JSON.stringify(mVision));
    const mParse = mapDedServiceProgress(ev('PARSE', 10, 'Mengekstrak teks…'), single);
    const mPick = mapDedServiceProgress(ev('PICK_MODE', 30, 'Menyiapkan model…'), single);
    check('H10 view PARSE/PICK_MODE selaras formula (10/30 identik perilaku lama)',
      mParse?.percent === 10 && mPick?.percent === 30 &&
      mPick?.marks.some((m) => m.key === 'identify' && m.status === 'active'),
      JSON.stringify([mParse, mPick]));
    check('H11 view tahap tak dikenal -> null; percent dijepit 100',
      mapDedServiceProgress(ev('LAINNYA', 50, 'x'), single) === null &&
      mapDedServiceProgress(ev('ANALYZE', 140, 'x'), single)?.percent === 100);
    const here = dirname(fileURLToPath(import.meta.url));
    const viewSrc = readFileSync(join(here, '../ai-tools/ded-ai-estimate/view.tsx'), 'utf8');
    check('H12 view memakai mapDedServiceProgress; percent tetap 0,55 lama hilang',
      viewSrc.includes('mapDedServiceProgress(e') && !viewSrc.includes('span * 0.55'));
  } finally {
    // Stub tidak dipulihkan: proses tes berakhir sesudah suite ini.
  }
  console.log(`\n=== HASIL DED PASS SPLIT RESCUE: ${pass} PASS, ${fail} FAIL ===`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Suite gagal berjalan:', err);
  process.exitCode = 1;
});
