/**
 * fastTrackFullAiRetry.test.ts — O-07: SATU retry transport terbatas
 * (Fast Track Completion, 2026-11-24).
 *
 * Celah yang ditutup (audit): di Full AI service, satu panggilan AI per
 * kelompok halaman. JSON invalid / rencana kosong -> kelompok DIPECAH
 * dan dicoba ulang (kedalaman <= 2). Tetapi kegagalan TRANSPORT
 * (NETWORK_ERROR dari providerClient: TypeError fetch / connection
 * reset / stream terputus) langsung masuk failedGroups TANPA retry —
 * pengguna harus sadar dan menjalankan ulang manual. Failover per-leg
 * gateway hanya menutup kegagalan provider, bukan gangguan transport
 * pada leg yang sehat.
 *
 * Perbaikan (src/ai-tools/ded-full-ai/service.ts, loop kelompok):
 * kelompok yang gagal NETWORK_ERROR dicoba SATU kali lagi (kelompok
 * yang sama, prompt yang sama, tanpa pecah, jeda tetap 1 detik —
 * FULL_AI_TRANSPORT_RETRY_DELAY_MS). Bila retry juga gagal transport,
 * kelompok masuk failedGroups seperti dulu (tepat 2 upaya). Kegagalan
 * provider/model (MODEL_ERROR, MODEL_TIMEOUT, 400-an) TIDAK di-retry
 * lewat jalur ini; JSON malformed tetap lewat jalur split-retry.
 *
 * MODEL_TIMEOUT SENGAJA TIDAK di-retry: providerClient memakainya juga
 * untuk model yang benar-benar lambat dan timeout auth (AbortError ->
 * MODEL_TIMEOUT), sehingga kode itu bukan bukti kegagalan transport
 * murni. Membedakannya butuh perubahan providerClient (di luar cakupan
 * O-07 — didokumentasikan, tidak diperbaiki).
 *
 * Keputusan owner 2026-12-03 (Opsi A brief lima keputusan) menambah
 * jalur terpisah di atas O-07: kegagalan PROVIDER/MODEL
 * (MODEL_TIMEOUT/MODEL_ERROR/MALFORMED_JSON) pada kelompok yang masih
 * bisa dipecah kini dipecah dua dan dijalankan ulang, anggaran maks
 * +2 panggilan per garis keturunan kelompok akar
 * (FULL_AI_PROVIDER_SPLIT_BUDGET), kedalaman belah ≤2, dinyatakan
 * terbuka di warnings. Skenario C/C2 tetap berlaku sebagai pin
 * "kelompok 1 halaman tidak bisa dipecah → tepat 1 panggilan".
 * NETWORK_ERROR tetap milik O-07 (tepat 2 upaya, tanpa belah);
 * AUTH_REQUIRED/MODEL_PROVIDER_404 tidak pernah membelah.
 * Skenario F–J mem-pin jalur baru ini.
 *
 * Fix round 7 (2026-12-03, bukti live Push #24): anggaran Mendalam
 * ronde 6 (6.500) diteruskan sebagai anggaran request TOTAL padahal
 * request kosong Mendalam 8.156 karakter — seluruh segmen berteks
 * ter-eksklusi sebelum panggilan AI pertama dan run berakhir
 * "sukses" Rp0. Skenario N kini memakai pengukur prompt ASLI
 * (anggaran teks 6.500 di atas overhead terukur + lantai efektif),
 * P mem-pin subdivisi halaman >19.500 karakter, Q mem-pin hasil
 * jujur run tanpa hasil (NO_EXTRACTABLE_TEXT, nol panggilan;
 * regresi Mendalam berteks; gagal-parse total bukan sukses Rp0).
 *
 * Suite ini skrip asersi tsx polos (pola dedEmptyPlanRetry.src.ts):
 * PDF sintetis minimal dibangun di dalam tes, aiToolsProviderClient
 * di-stub per skenario — TANPA panggilan AI berbayar, tanpa jaringan.
 * Jalankan dari ROOT repo: npx --yes tsx src/test/fastTrackFullAiRetry.test.ts
 * (setiap execute() Full AI memakai minimum ~4 detik — total ~25 detik.)
 */
import {
  fullAiDedService,
  isFullAiTransportFailure,
  isFullAiProviderFailure,
  planFullAiDocument,
  fullAiAdvancedRequestBudget,
  FULL_AI_TRANSPORT_RETRY_DELAY_MS,
  FULL_AI_PROVIDER_SPLIT_BUDGET,
  FULL_AI_ADVANCED_GROUP_BUDGET_CHARS,
} from '../ai-tools/ded-full-ai/service';
import { buildFullAiPrompt } from '../ai-tools/ded-full-ai/prompts';
import { renderDedPageBlocks } from '../ai-tools/ded-ai-estimate/pageSegments';
import {
  aiToolsProviderClient,
  mapGatewayHttpError,
  mapStreamError,
} from '../ai-tools/providerClient';

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

// ---------------------------------------------------------------------------
// PDF sintetis minimal (generator yang sama dengan dedEmptyPlanRetry.src.ts)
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
// Mock client: aiToolsProviderClient.execute di-stub per skenario.
// Bentuk sukses mengikuti AiToolsSuccess; bentuk gagal mengikuti
// AIToolsStructuredError (providerClient.ts) — service hanya membaca
// success / errorCode / message, ketiganya dibuat setia pada bentuk asli.
// Harga mock = nilai CONTOH skema di prompts.ts — fixture tes semata,
// bukan harga pasar, bukan harga AHSP.
// ---------------------------------------------------------------------------
const M1 = 'MARKER-HALAMAN-SATU';
const M2 = 'MARKER-HALAMAN-DUA';

const itemPondasi = {
  no: 1, name: 'Galian tanah pondasi', category: 'Tanah', wbsGroup: 'Pekerjaan Tanah dan Pondasi',
  qty: 9.6, unit: 'm3', formula: '30 x 0.32', provenance: 'DERIVED',
  assumptions: 'panjang pondasi 30m dari keliling', price: 85000, priceUnit: 'm3', priceSource: 'AI_ESTIMATE',
};
const itemDinding = {
  no: 2, name: 'Dinding bata merah', category: 'Dinding', wbsGroup: 'Pekerjaan Dinding',
  qty: 42, unit: 'm2', formula: '60 x 0.7', provenance: 'DERIVED',
  assumptions: 'keliling dinding 60m', price: 95000, priceUnit: 'm2', priceSource: 'AI_ESTIMATE',
};

type Behavior = (prompt: string, callIndex: number) => unknown;
let behavior: Behavior = () => ({ items: [] });
let callCount = 0;
let callPrompts: string[] = [];

const transportFailure = (code: string) => ({
  success: false,
  errorCode: code,
  message: code === 'NETWORK_ERROR'
    ? 'Tidak dapat terhubung ke layanan AI.'
    : code === 'MODEL_TIMEOUT'
      ? 'Proses AI memakan waktu terlalu lama dan dibatalkan.'
      : 'Penyedia layanan AI menolak permintaan.',
  retryable: true,
});

const successWith = (payload: unknown) => ({
  success: true,
  content: typeof payload === 'string' ? payload : JSON.stringify(payload),
  structured: null,
  requestId: `mock-req-${callCount}`,
  provider: 'mock',
  model: 'mock-model',
  usage: { inputTokens: 10, outputTokens: 20, cachedTokens: null },
});

const origExecute = aiToolsProviderClient.execute.bind(aiToolsProviderClient);
(aiToolsProviderClient as any).execute = async (request: any) => {
  callCount++;
  callPrompts.push(String(request?.prompt || ''));
  const payload = behavior(String(request?.prompt || ''), callCount);
  if (payload && typeof payload === 'object' && (payload as any).__fail) {
    return transportFailure((payload as any).__fail);
  }
  return successWith(payload);
};

function resetMock(next: Behavior) {
  behavior = next;
  callCount = 0;
  callPrompts = [];
}

async function runDed(buffer: Buffer, fileName: string): Promise<any> {
  return fullAiDedService.execute({
    fileName,
    buffer,
    projectType: 'Rumah Tinggal',
    mode: 'FAST',
    policy: 'FULL_AI',
    rabMode: 'FULL_AI',
  });
}

// Fix round 6: varian dengan penangkapan progres + mode, untuk mem-pin
// deklarasi belahan di permukaan progres dan kelompok awal Mendalam.
async function runDedMode(
  buffer: Buffer,
  fileName: string,
  mode: 'FAST' | 'ADVANCED',
  progressMessages: string[],
): Promise<any> {
  return fullAiDedService.execute({
    fileName,
    buffer,
    projectType: 'Rumah Tinggal',
    mode,
    policy: 'FULL_AI',
    rabMode: 'FULL_AI',
    onProgress: (_stage: string, _pct: number, msg: string) => {
      progressMessages.push(String(msg || ''));
    },
  } as any);
}

const hasWarning = (out: any, needle: string) =>
  (out.warnings || []).some((w: string) => w.includes(needle));

async function main() {
  try {
    // =======================================================================
    // A. Transport gagal sekali, lalu sukses -> kelompok selesai, tepat
    //    satu entri hasil, TIDAK di failedGroups. (Pin a)
    // =======================================================================
    console.log('== A. NETWORK_ERROR lalu sukses -> retry 1x, selesai ==');
    resetMock((_prompt, callIndex) =>
      callIndex === 1 ? { __fail: 'NETWORK_ERROR' } : { items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } },
    );
    const pdfA = buildPdf([`${M1} Pekerjaan pondasi batu kali galian tanah.`]);
    const outA: any = await runDed(pdfA, 'a-transport-retry-sukses.pdf');
    check('A1 sukses (bukan error)', outA.success === true);
    check('A2 tepat 1 item (retry tidak menggandakan hasil)', outA.items.length === 1, `items=${outA.items.length}`);
    check('A3 nama item hadir tepat sekali',
      outA.items.filter((i: any) => i.name === 'Galian tanah pondasi').length === 1,
      JSON.stringify(outA.items.map((i: any) => i.name)));
    check('A4 execute dipanggil tepat 2x (1 gagal + 1 retry)', callCount === 2, `calls=${callCount}`);
    check('A5 retry memakai prompt yang SAMA (kelompok sama, tanpa pecah)',
      callPrompts.length === 2 && callPrompts[0] === callPrompts[1]);
    check('A6 warning retry transport tercatat jujur',
      hasWarning(outA, 'NETWORK_ERROR') && hasWarning(outA, 'mencoba sekali lagi'),
      JSON.stringify(outA.warnings));
    check('A7 TIDAK ada warning failedGroups NETWORK_ERROR',
      !hasWarning(outA, 'gagal diproses (NETWORK_ERROR'),
      JSON.stringify(outA.warnings));
    check('A8 tanpa warning pecah-grup (bukan jalur split-retry)',
      !hasWarning(outA, 'dipecah dua'));

    // =======================================================================
    // B. Transport gagal DUA kali -> failedGroups, tepat 2 upaya, tidak
    //    ada upaya ketiga. (Pin b)
    // =======================================================================
    console.log('== B. NETWORK_ERROR dua kali -> gagal, tepat 2 upaya ==');
    resetMock(() => ({ __fail: 'NETWORK_ERROR' }));
    const pdfB = buildPdf([`${M1} Pekerjaan pondasi batu kali galian tanah.`]);
    const outB: any = await runDed(pdfB, 'b-transport-gagal-dua-kali.pdf');
    check('B1 execute dipanggil tepat 2x (tidak ada upaya ketiga)', callCount === 2, `calls=${callCount}`);
    check('B2 hasil error (semua kelompok gagal)', outB.success === false, `success=${outB.success}`);
    check('B3 kode error NETWORK_ERROR', outB.error?.code === 'NETWORK_ERROR', `code=${outB.error?.code}`);
    check('B4 error ditandai retryable (retry manual tetap tersedia)',
      outB.error?.retryable === true, `retryable=${outB.error?.retryable}`);
    check('B5 0 item', outB.items.length === 0, `items=${outB.items.length}`);

    // =======================================================================
    // C. Kegagalan provider (MODEL_ERROR) -> TIDAK ada retry transport.
    //    (Pin c)
    // =======================================================================
    console.log('== C. MODEL_ERROR -> tanpa retry transport ==');
    resetMock(() => ({ __fail: 'MODEL_ERROR' }));
    const pdfC = buildPdf([`${M1} Pekerjaan pondasi batu kali galian tanah.`]);
    const outC: any = await runDed(pdfC, 'c-provider-error.pdf');
    check('C1 execute dipanggil tepat 1x (tanpa retry)', callCount === 1, `calls=${callCount}`);
    check('C2 hasil error kode MODEL_ERROR', outC.success === false && outC.error?.code === 'MODEL_ERROR',
      `success=${outC.success} code=${outC.error?.code}`);
    check('C3 tanpa warning retry transport', !hasWarning(outC, 'mencoba sekali lagi'));

    // =======================================================================
    // C2. MODEL_TIMEOUT -> TIDAK ada retry transport (pengecualian yang
    //     disengaja: kode ini juga dipakai untuk model lambat / timeout
    //     auth di providerClient, bukan bukti transport murni).
    // =======================================================================
    console.log('== C2. MODEL_TIMEOUT -> tanpa retry transport ==');
    resetMock(() => ({ __fail: 'MODEL_TIMEOUT' }));
    const pdfC2 = buildPdf([`${M1} Pekerjaan pondasi batu kali galian tanah.`]);
    const outC2: any = await runDed(pdfC2, 'c2-model-timeout.pdf');
    check('C2-1 execute dipanggil tepat 1x (tanpa retry)', callCount === 1, `calls=${callCount}`);
    check('C2-2 hasil error kode MODEL_TIMEOUT', outC2.success === false && outC2.error?.code === 'MODEL_TIMEOUT',
      `success=${outC2.success} code=${outC2.error?.code}`);
    check('C2-3 tanpa warning retry transport', !hasWarning(outC2, 'mencoba sekali lagi'));

    // =======================================================================
    // D. JSON malformed -> tetap jalur split-retry, BUKAN retry transport.
    //    (Pin d)
    // =======================================================================
    console.log('== D. JSON malformed -> split-retry, bukan retry transport ==');
    resetMock((prompt) => {
      const has1 = prompt.includes(M1);
      const has2 = prompt.includes(M2);
      if (has1 && has2) return 'Ini bukan JSON, hanya prosa model tanpa kurung kurawal sama sekali.';
      if (has1) return { items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } };
      if (has2) return { items: [itemDinding], projectInfo: { scopeSummary: 'dinding' } };
      return { items: [] };
    });
    const pdfD = buildPdf([
      `${M1} Pekerjaan pondasi batu kali galian tanah.`,
      `${M2} Pekerjaan dinding bata merah plesteran.`,
    ]);
    const outD: any = await runDed(pdfD, 'd-json-malformed.pdf');
    check('D1 sukses dengan 2 item anak-anak', outD.success === true && outD.items.length === 2,
      `success=${outD.success} items=${outD.items.length}`);
    check('D2 execute dipanggil 3x (1 induk + 2 anak)', callCount === 3, `calls=${callCount}`);
    check('D3 warning split-retry tercatat',
      hasWarning(outD, 'bukan JSON valid') && hasWarning(outD, 'dipecah dua'),
      JSON.stringify(outD.warnings));
    check('D4 TANPA warning retry transport', !hasWarning(outD, 'mencoba sekali lagi'),
      JSON.stringify(outD.warnings));

    // =======================================================================
    // E. Pin murni: klasifikasi transport + batas delay (tanpa run service).
    // =======================================================================
    console.log('== E. Pin klasifikasi + konstanta delay ==');
    check('E1 NETWORK_ERROR = transport',
      isFullAiTransportFailure({ success: false, errorCode: 'NETWORK_ERROR' }) === true);
    check('E2 MODEL_ERROR bukan transport',
      isFullAiTransportFailure({ success: false, errorCode: 'MODEL_ERROR' }) === false);
    check('E3 MODEL_TIMEOUT bukan transport',
      isFullAiTransportFailure({ success: false, errorCode: 'MODEL_TIMEOUT' }) === false);
    check('E4 MALFORMED_JSON bukan transport',
      isFullAiTransportFailure({ success: false, errorCode: 'MALFORMED_JSON' }) === false);
    check('E5 sukses bukan kegagalan transport',
      isFullAiTransportFailure({ success: true, errorCode: null }) === false);
    check('E6 errorCode absen bukan transport',
      isFullAiTransportFailure({ success: false }) === false);
    check('E7 delay retry 1000 ms, terbatas (0 < d <= 5000)',
      FULL_AI_TRANSPORT_RETRY_DELAY_MS === 1000 &&
      FULL_AI_TRANSPORT_RETRY_DELAY_MS > 0 &&
      FULL_AI_TRANSPORT_RETRY_DELAY_MS <= 5000,
      `delay=${FULL_AI_TRANSPORT_RETRY_DELAY_MS}`);

    // =======================================================================
    // F. MODEL_TIMEOUT pada kelompok 2 halaman -> dipecah dua, anak-anak
    //    sukses. (Keputusan owner 2026-12-03)
    // =======================================================================
    console.log('== F. MODEL_TIMEOUT kelompok 2 halaman -> split-retry provider ==');
    resetMock((prompt) => {
      const has1 = prompt.includes(M1);
      const has2 = prompt.includes(M2);
      if (has1 && has2) return { __fail: 'MODEL_TIMEOUT' };
      if (has1) return { items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } };
      if (has2) return { items: [itemDinding], projectInfo: { scopeSummary: 'dinding' } };
      return { items: [] };
    });
    const pdfF = buildPdf([
      `${M1} Pekerjaan pondasi batu kali galian tanah.`,
      `${M2} Pekerjaan dinding bata merah plesteran.`,
    ]);
    const outF: any = await runDed(pdfF, 'f-provider-timeout-split.pdf');
    check('F1 sukses dengan 2 item anak-anak', outF.success === true && outF.items.length === 2,
      `success=${outF.success} items=${outF.items.length}`);
    check('F2 execute dipanggil 3x (1 induk gagal + 2 anak)', callCount === 3, `calls=${callCount}`);
    check('F3 belahan dinyatakan terbuka (kode + retry provider terbatas)',
      hasWarning(outF, 'MODEL_TIMEOUT') && hasWarning(outF, 'dipecah dua') && hasWarning(outF, 'retry provider terbatas'),
      JSON.stringify(outF.warnings));
    check('F4 TANPA warning retry transport', !hasWarning(outF, 'mencoba sekali lagi'),
      JSON.stringify(outF.warnings));
    check('F5 TIDAK ada warning failedGroups MODEL_TIMEOUT',
      !hasWarning(outF, 'gagal diproses (MODEL_TIMEOUT'),
      JSON.stringify(outF.warnings));

    // =======================================================================
    // G. MODEL_TIMEOUT persisten pada kelompok 4 halaman -> anggaran +2
    //    habis di belahan pertama; anak-anak TIDAK membelah lagi.
    //    Tepat 3 panggilan, kegagalan jujur berkode MODEL_TIMEOUT.
    // =======================================================================
    console.log('== G. MODEL_TIMEOUT persisten 4 halaman -> tepat 3 panggilan ==');
    resetMock(() => ({ __fail: 'MODEL_TIMEOUT' }));
    const pdfG = buildPdf([
      `${M1} Pekerjaan pondasi batu kali galian tanah.`,
      `${M2} Pekerjaan dinding bata merah plesteran.`,
      `MARKER-HALAMAN-TIGA Pekerjaan lantai keramik.`,
      `MARKER-HALAMAN-EMPAT Pekerjaan atap genteng.`,
    ]);
    const outG: any = await runDed(pdfG, 'g-provider-timeout-persisten.pdf');
    check('G1 execute tepat 3x (1 + maks 2 tambahan, tidak lebih)', callCount === 3, `calls=${callCount}`);
    check('G2 hasil error (semua kelompok gagal)', outG.success === false, `success=${outG.success}`);
    check('G3 kode error MODEL_TIMEOUT (jujur, bukan diganti)', outG.error?.code === 'MODEL_TIMEOUT',
      `code=${outG.error?.code}`);
    check('G4 error retryable (retry manual tetap tersedia)', outG.error?.retryable === true,
      `retryable=${outG.error?.retryable}`);
    check('G5 0 item', outG.items.length === 0, `items=${outG.items.length}`);

    // =======================================================================
    // H. MODEL_ERROR: satu anak sukses, satu anak gagal lagi -> hasil
    //    parsial berlabel; anak yang gagal masuk failedGroups.
    // =======================================================================
    console.log('== H. MODEL_ERROR parsial -> satu anak sukses, satu gagal ==');
    resetMock((prompt) => {
      const has1 = prompt.includes(M1);
      const has2 = prompt.includes(M2);
      if (has1 && has2) return { __fail: 'MODEL_ERROR' };
      if (has1) return { items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } };
      return { __fail: 'MODEL_ERROR' };
    });
    const pdfH = buildPdf([
      `${M1} Pekerjaan pondasi batu kali galian tanah.`,
      `${M2} Pekerjaan dinding bata merah plesteran.`,
    ]);
    const outH: any = await runDed(pdfH, 'h-provider-parsial.pdf');
    check('H1 sukses parsial dengan 1 item', outH.success === true && outH.items.length === 1,
      `success=${outH.success} items=${outH.items.length}`);
    check('H2 execute tepat 3x', callCount === 3, `calls=${callCount}`);
    check('H3 belahan dinyatakan terbuka', hasWarning(outH, 'retry provider terbatas'),
      JSON.stringify(outH.warnings));
    check('H4 anak gagal tercatat jujur di warning failedGroups',
      hasWarning(outH, 'gagal diproses (MODEL_ERROR'),
      JSON.stringify(outH.warnings));

    // =======================================================================
    // I. AUTH_REQUIRED pada kelompok 2 halaman -> TIDAK membelah
    //    (membelah tidak memperbaiki auth). Tepat 1 panggilan.
    // =======================================================================
    console.log('== I. AUTH_REQUIRED -> tanpa belah ==');
    resetMock(() => ({ __fail: 'AUTH_REQUIRED' }));
    const pdfI = buildPdf([
      `${M1} Pekerjaan pondasi batu kali galian tanah.`,
      `${M2} Pekerjaan dinding bata merah plesteran.`,
    ]);
    const outI: any = await runDed(pdfI, 'i-auth-required.pdf');
    check('I1 execute tepat 1x (tanpa belah)', callCount === 1, `calls=${callCount}`);
    check('I2 hasil error kode AUTH_REQUIRED', outI.success === false && outI.error?.code === 'AUTH_REQUIRED',
      `success=${outI.success} code=${outI.error?.code}`);
    check('I3 tanpa warning belah provider', !hasWarning(outI, 'retry provider terbatas'),
      JSON.stringify(outI.warnings));

    // =======================================================================
    // J. Pin murni klasifikasi provider + anggaran.
    // =======================================================================
    console.log('== J. Pin klasifikasi provider + anggaran ==');
    check('J1 MODEL_TIMEOUT = kegagalan provider',
      isFullAiProviderFailure({ success: false, errorCode: 'MODEL_TIMEOUT' }) === true);
    check('J2 MODEL_ERROR = kegagalan provider',
      isFullAiProviderFailure({ success: false, errorCode: 'MODEL_ERROR' }) === true);
    check('J3 MALFORMED_JSON = kegagalan provider',
      isFullAiProviderFailure({ success: false, errorCode: 'MALFORMED_JSON' }) === true);
    check('J4 NETWORK_ERROR bukan provider (milik O-07)',
      isFullAiProviderFailure({ success: false, errorCode: 'NETWORK_ERROR' }) === false);
    check('J5 AUTH_REQUIRED bukan provider',
      isFullAiProviderFailure({ success: false, errorCode: 'AUTH_REQUIRED' }) === false);
    check('J6 MODEL_PROVIDER_404 bukan provider',
      isFullAiProviderFailure({ success: false, errorCode: 'MODEL_PROVIDER_404' }) === false);
    check('J7 sukses bukan kegagalan provider',
      isFullAiProviderFailure({ success: true, errorCode: null }) === false);
    check('J8 anggaran belah provider = 2 panggilan',
      FULL_AI_PROVIDER_SPLIT_BUDGET === 2, `budget=${FULL_AI_PROVIDER_SPLIT_BUDGET}`);

    // =======================================================================
    // K. Fix round 6 — deklarasi belahan tampil di PROGRES (bukan hanya
    //    warnings akhir) + ringkasan belahan di warnings hasil.
    // =======================================================================
    console.log('== K. Deklarasi belahan di progres + ringkasan warnings ==');
    resetMock((prompt) => {
      const has1 = prompt.includes(M1);
      const has2 = prompt.includes(M2);
      if (has1 && has2) return { __fail: 'MODEL_TIMEOUT' };
      if (has1) return { items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } };
      if (has2) return { items: [itemDinding], projectInfo: { scopeSummary: 'dinding' } };
      return { items: [] };
    });
    const progressK: string[] = [];
    const outK: any = await runDedMode(pdfF, 'k-deklarasi-progres.pdf', 'FAST', progressK);
    check('K1 sukses 2 item', outK.success === true && outK.items.length === 2,
      `success=${outK.success} items=${outK.items.length}`);
    check('K2 progres memuat deklarasi belahan (dipecah + dicoba lagi)',
      progressK.some((m) => m.includes('dipecah') && m.includes('dicoba lagi')),
      JSON.stringify(progressK));
    check('K3 ringkasan belahan provider di warnings hasil',
      hasWarning(outK, 'kelompok halaman dipecah dan dicoba ulang') && hasWarning(outK, 'kegagalan provider/timeout'),
      JSON.stringify(outK.warnings));

    // =======================================================================
    // L. Fix round 6 — kegagalan TOTAL sesudah belahan: deklarasi tidak
    //    hilang. Output error membawa warnings + pesan menyebut belahan.
    // =======================================================================
    console.log('== L. Gagal total sesudah belah -> deklarasi tetap tampil ==');
    resetMock(() => ({ __fail: 'MODEL_TIMEOUT' }));
    const progressL: string[] = [];
    const outL: any = await runDedMode(pdfG, 'l-gagal-total-deklarasi.pdf', 'FAST', progressL);
    check('L1 hasil error MODEL_TIMEOUT', outL.success === false && outL.error?.code === 'MODEL_TIMEOUT',
      `success=${outL.success} code=${outL.error?.code}`);
    check('L2 tepat 3 panggilan (anggaran +2 tidak dilampaui)', callCount === 3, `calls=${callCount}`);
    check('L3 warnings output error memuat deklarasi belahan',
      hasWarning(outL, 'dipecah dua') && hasWarning(outL, 'retry provider terbatas'),
      JSON.stringify(outL.warnings));
    check('L4 pesan error menyebut belahan yang sudah dicoba',
      String(outL.error?.message || '').includes('dipecah dan dicoba ulang'),
      `message=${outL.error?.message}`);
    check('L5 progres memuat deklarasi belahan',
      progressL.some((m) => m.includes('dipecah') && m.includes('dicoba lagi')),
      JSON.stringify(progressL));

    // =======================================================================
    // M. Fix round 6 — penghitung progres tidak pernah melampaui total
    //    (live Push #23: 7/6, 8/6, 9/6).
    // =======================================================================
    console.log('== M. Penghitung progres x/y selalu x <= y ==');
    const counterPairs = [...progressK, ...progressL]
      .map((m) => m.match(/kelompok (\d+)\/(\d+)/))
      .filter(Boolean)
      .map((m) => [Number(m![1]), Number(m![2])] as const);
    check('M1 ada pasangan penghitung untuk diperiksa', counterPairs.length > 0,
      `pairs=${counterPairs.length}`);
    check('M2 semua penghitung x <= y',
      counterPairs.every(([x, y]) => x <= y),
      JSON.stringify(counterPairs));

    // =======================================================================
    // N. Fix round 6+7 — kelompok awal Mendalam jauh lebih kecil, diukur
    //    dengan pengukur prompt ASLI. Tes ronde 6 memakai pengukur stub
    //    ber-overhead 2.000 sehingga cacat live Push #24 (anggaran total
    //    6.500 di bawah overhead asli 8.156 → seluruh segmen
    //    ter-eksklusi) tidak terlihat. Anggaran Mendalam kini anggaran
    //    TEKS ±6.500 di atas overhead terukur.
    // =======================================================================
    console.log('== N. Anggaran kelompok Mendalam (pengukur asli) ==');
    check('N1 anggaran teks Mendalam = 6500 karakter', FULL_AI_ADVANCED_GROUP_BUDGET_CHARS === 6500,
      `budget=${FULL_AI_ADVANCED_GROUP_BUDGET_CHARS}`);
    const measureRealAdv = (segs: any[]) => {
      const b = buildFullAiPrompt({
        projectType: 'Rumah Tinggal',
        documentText: renderDedPageBlocks(segs),
        pageCount: 12,
        mode: 'ADVANCED',
        pricingPolicy: 'FULL_AI',
      });
      return b.system.length + b.prompt.length;
    };
    const emptyAdv = measureRealAdv([]);
    const advBudget = fullAiAdvancedRequestBudget(emptyAdv);
    check('N2 anggaran total Mendalam = overhead + 6500 + margin 200',
      advBudget === emptyAdv + 6500 + 200, `empty=${emptyAdv} budget=${advBudget}`);
    const pagesN = Array.from({ length: 12 }, (_, i) => ({
      page: i + 1,
      title: `Halaman ${i + 1}`,
      text: `Pekerjaan halaman ${i + 1} `.repeat(120),
      pageType: 'HALAMAN',
    }));
    const planFast = planFullAiDocument(pagesN, measureRealAdv);
    const planAdv = planFullAiDocument(pagesN, measureRealAdv, advBudget);
    check('N3 kelompok Mendalam lebih banyak dari Cepat',
      planAdv.groups.length > planFast.groups.length,
      `adv=${planAdv.groups.length} fast=${planFast.groups.length}`);
    check('N4 setiap kelompok Mendalam muat anggaran totalnya',
      planAdv.groups.every((g) => g.requestChars <= advBudget),
      JSON.stringify(planAdv.groups.map((g) => g.requestChars)));
    check('N5 teks per kelompok Mendalam ≤ ±6500 (+ header blok)',
      planAdv.groups.every(
        (g) => g.pages.reduce((acc, s) => acc + s.text.length, 0) <= FULL_AI_ADVANCED_GROUP_BUDGET_CHARS + 650,
      ),
      JSON.stringify(planAdv.groups.map((g) => g.pages.reduce((acc, s) => acc + s.text.length, 0))));
    check('N6 semua halaman tetap terkirim (tanpa yang dilewat)',
      planAdv.includedPages.length === 12 && planAdv.skippedSegments.length === 0,
      `included=${planAdv.includedPages.length} skipped=${planAdv.skippedSegments.length}`);
    // Regresi live Push #24: anggaran total DI BAWAH overhead (6500 <
    // 8156) tidak boleh lagi meng-eksklusi seluruh dokumen — lantai
    // efektif + subdivisi terverifikasi menjamin kelompok tetap
    // terbentuk dan tidak ada segmen berteks yang dilewat.
    const planBrokenBudget = planFullAiDocument(pagesN, measureRealAdv, FULL_AI_ADVANCED_GROUP_BUDGET_CHARS);
    check('N7 anggaran di bawah overhead tetap membentuk kelompok (regresi Push #24)',
      planBrokenBudget.groups.length > 0 && planBrokenBudget.skippedSegments.length === 0
        && planBrokenBudget.includedPages.length === 12,
      `groups=${planBrokenBudget.groups.length} skipped=${planBrokenBudget.skippedSegments.length} included=${planBrokenBudget.includedPages.length}`);
    check('N8 budgetUsed melaporkan anggaran efektif yang sebenarnya',
      planBrokenBudget.budgetUsed === emptyAdv + 1000 + 200 && planAdv.budgetUsed === advBudget,
      `broken=${planBrokenBudget.budgetUsed} adv=${planAdv.budgetUsed}`);

    // =======================================================================
    // O. Fix round 6 — klasifikasi timeout jujur dari gateway: rantai
    //    yang seluruh attempt-nya timeout = MODEL_TIMEOUT, bukan
    //    MODEL_ERROR generik.
    // =======================================================================
    console.log('== O. AI_UNAVAILABLE+timeout -> MODEL_TIMEOUT ==');
    const mapTimeout = mapGatewayHttpError(502, 'AI_UNAVAILABLE', 'timeout');
    check('O1 kode MODEL_TIMEOUT', mapTimeout.code === 'MODEL_TIMEOUT', `code=${mapTimeout.code}`);
    check('O2 pesan menyebut timeout', mapTimeout.message.includes('timeout'),
      `message=${mapTimeout.message}`);
    check('O3 retryable', mapTimeout.retryable === true);
    const mapGeneric = mapGatewayHttpError(502, 'AI_UNAVAILABLE');
    check('O4 tanpa failureClass tetap MODEL_ERROR', mapGeneric.code === 'MODEL_ERROR',
      `code=${mapGeneric.code}`);
    const streamTimeout = mapStreamError(
      { type: 'stream_error', errorCode: 'AI_UNAVAILABLE', failureClass: 'timeout', message: 'Model AI tidak merespons dalam batas waktu percobaan (timeout).', retryable: true } as any,
      'test',
    );
    check('O5 stream timeout -> MODEL_TIMEOUT', (streamTimeout as any).errorCode === 'MODEL_TIMEOUT' || (streamTimeout as any).code === 'MODEL_TIMEOUT',
      JSON.stringify(streamTimeout));

    // =======================================================================
    // P. Fix round 7 — halaman tunggal raksasa (>19.500 karakter)
    //    di-subdivisi menjadi potongan terkirim, tidak pernah
    //    di-eksklusi utuh; partisi teks eksak (tanpa pemotongan).
    // =======================================================================
    console.log('== P. Halaman >19.500 karakter di-subdivisi ==');
    const bigText = 'Pekerjaan struktur beton bertulang mutu K-250 '.repeat(600);
    const bigPages = [{ page: 1, title: 'Halaman 1', text: bigText, pageType: 'HALAMAN' }];
    const planBigAdv = planFullAiDocument(bigPages, measureRealAdv, advBudget);
    check('P1 halaman raksasa membentuk ≥2 kelompok Mendalam',
      planBigAdv.groups.length >= 2, `groups=${planBigAdv.groups.length}`);
    check('P2 tidak ada segmen ter-eksklusi, halaman tercakup',
      planBigAdv.skippedSegments.length === 0 && planBigAdv.includedPages.length === 1,
      `skipped=${planBigAdv.skippedSegments.length} included=${planBigAdv.includedPages.length}`);
    const joinedBig = planBigAdv.groups
      .flatMap((g) => g.pages)
      .sort((a, b) => (a.partIndex ?? 0) - (b.partIndex ?? 0))
      .map((s) => s.text)
      .join('');
    check('P3 partisi eksak: gabungan potongan = teks halaman asli',
      joinedBig === bigText, `joined=${joinedBig.length} asli=${bigText.length}`);
    check('P4 potongan membawa penanda bagian i dari j',
      planBigAdv.groups.flatMap((g) => g.pages).every(
        (s) => typeof s.partIndex === 'number' && typeof s.partCount === 'number' && s.partCount > 1,
      ));
    check('P5 setiap kelompok muat anggaran Mendalam',
      planBigAdv.groups.every((g) => g.requestChars <= advBudget),
      JSON.stringify(planBigAdv.groups.map((g) => g.requestChars)));

    // =======================================================================
    // Q. Fix round 7 — hasil jujur untuk run tanpa hasil: nol panggilan
    //    AI / nol item TIDAK berakhir sebagai sukses Rp0.
    // =======================================================================
    console.log('== Q. Run tanpa hasil berakhir jujur ==');
    // Q1: dokumen tanpa teks terekstrak -> NO_EXTRACTABLE_TEXT, 0 panggilan.
    resetMock(() => ({ items: [itemPondasi] }));
    const pdfQ1 = buildPdf(['']);
    const progressQ1: string[] = [];
    const outQ1: any = await runDedMode(pdfQ1, 'q1-tanpa-teks.pdf', 'ADVANCED', progressQ1);
    check('Q1 tanpa teks -> error NO_EXTRACTABLE_TEXT (bukan sukses Rp0)',
      outQ1.success === false && outQ1.error?.code === 'NO_EXTRACTABLE_TEXT',
      `success=${outQ1.success} code=${outQ1.error?.code}`);
    check('Q2 nol panggilan AI dilakukan', callCount === 0, `calls=${callCount}`);
    check('Q3 total tidak disajikan sebagai angka (grandTotal null)',
      outQ1.grandTotal === null, `grandTotal=${outQ1.grandTotal}`);
    check('Q4 pesan menyebut sebab sebenarnya (teks/OCR)',
      String(outQ1.error?.message || '').includes('tidak ada teks') && String(outQ1.error?.message || '').includes('OCR'),
      `message=${outQ1.error?.message}`);

    // Q5: regresi live Push #24 end-to-end — Mendalam pada halaman
    // berteks sedang HARUS memanggil AI dan menghasilkan item.
    resetMock(() => ({ items: [itemPondasi], projectInfo: { scopeSummary: 'pondasi' } }));
    const pageTextQ = `${M1} Denah lantai dimensi 4000 x 150 x 200 mm kolom balok sloof pondasi batu kali. `.repeat(9);
    const pdfQ5 = buildPdf([pageTextQ, pageTextQ, pageTextQ]);
    const progressQ5: string[] = [];
    const outQ5: any = await runDedMode(pdfQ5, 'q5-mendalam-texte.pdf', 'ADVANCED', progressQ5);
    check('Q5 Mendalam halaman berteks -> AI dipanggil, sukses beritem',
      outQ5.success === true && outQ5.items.length >= 1 && callCount >= 1,
      `success=${outQ5.success} items=${outQ5.items?.length} calls=${callCount} code=${outQ5.error?.code}`);
    check('Q6 tidak ada peringatan eksklusi segmen',
      !hasWarning(outQ5, 'tidak dapat dikirim ke AI'),
      JSON.stringify(outQ5.warnings));

    // Q7: seluruh kelompok gagal parse (JSON invalid sampai belahan
    // habis) -> error jujur, bukan sukses 0 item Rp0.
    resetMock(() => 'ini bukan json sama sekali');
    const pdfQ7 = buildPdf([`${M1} Pekerjaan pondasi.`, `${M2} Pekerjaan dinding.`]);
    const progressQ7: string[] = [];
    const outQ7: any = await runDedMode(pdfQ7, 'q7-json-invalid.pdf', 'FAST', progressQ7);
    check('Q7 semua kelompok gagal parse -> error (bukan sukses Rp0)',
      outQ7.success === false && outQ7.items.length === 0 && outQ7.grandTotal === null,
      `success=${outQ7.success} items=${outQ7.items?.length} grandTotal=${outQ7.grandTotal} code=${outQ7.error?.code}`);
  } finally {
    // Pulihkan client asli — jangan biarkan stub bocor ke proses lain.
    (aiToolsProviderClient as any).execute = origExecute;
  }

  console.log(`\nHASIL: ${pass} lulus, ${fail} gagal (total ${pass + fail})`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('SUITE ERROR:', err);
  process.exitCode = 1;
});
