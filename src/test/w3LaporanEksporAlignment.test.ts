/**
 * W3 LAPORAN & EKSPOR (2026-12-01) — penyelarasan angka antar-permukaan.
 *
 * Probe audit menemukan empat total berbeda untuk item yang sama:
 * engine kanonis Rp10 jt, ringkasan Laporan Rp15 jt, Σ kategori Rekap
 * Rp15 jt (≠ baris Biaya Langsungnya sendiri Rp10 jt), jalur seksi
 * ekspor Rp20 jt. Akar: tiga resolusi jumlah per item yang berbeda
 * (amount-saja vs vol×harga vs amount||vol×harga, negatif dihitung
 * di sebagian permukaan).
 *
 * Tes ini mengunci: satu resolusi kanonis (canonicalItemAmount /
 * resolveItemAmount / exportItemAmount sepakat), Σ kategori Rekap =
 * directCost mesin, bobot Σ=100%, tangga Rekap menjumlah ke grand
 * total (termasuk kontingensi), dan PDF tidak mengarang identitas/
 * luas/label PPN.
 *
 * Jalankan: npx tsx src/test/w3LaporanEksporAlignment.test.ts
 */

import { computeLaporanSummary, resolveItemAmount } from '../lib/laporanSummary';
import { canonicalItemAmount, canonicalDirectCost } from '../engine/projectCostConfig';
import { exportItemAmount, summarizeExportItems } from '../export/priceIntegrity';
import { computeRekapSummary } from '../components/estimator/rekapSummary';
import { exportProjectToPDF } from '../export/pdfExporter';
import * as zlib from 'node:zlib';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name + (detail ? ` — ${detail}` : ''));
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const items: any[] = [
  { id: 'A', category: 'Struktur', sectionName: 'Struktur', volume: 10, unit: 'm3', unitPrice: 1000000, amount: 10000000, priceStatus: 'PRICE_RESOLVED', priceSourceKind: 'OFFICIAL_AHSP' },
  { id: 'B', category: 'Arsitektur', sectionName: 'Arsitektur', volume: 5, unit: 'm2', unitPrice: 2000000, amount: null, priceStatus: 'PRICE_RESOLVED', priceSourceKind: 'MARKET_REFERENCE' },
  { id: 'C', category: 'Arsitektur', sectionName: 'Arsitektur', volume: 3, unit: 'unit', unitPrice: 0, amount: 0, priceStatus: 'PRICE_UNRESOLVED' },
  { id: 'D', category: 'Struktur', sectionName: 'Struktur', volume: 1, unit: 'ls', unitPrice: -5000000, amount: -5000000, priceStatus: 'PRICE_MANUAL' },
  { id: 'E', category: 'Persiapan', sectionName: 'Persiapan', volume: 2, unit: 'ls', unitPrice: 0, amount: 0, priceStatus: 'PRICE_RESOLVED' },
];

// 1) Satu resolusi: ketiga fungsi sepakat per item (null≈0 untuk UNRESOLVED).
for (const it of items) {
  const r = resolveItemAmount(it) ?? 0;
  const c = canonicalItemAmount(it);
  const e = exportItemAmount({ ...it, totalPrice: it.amount }) ?? 0;
  check(`resolusi sepakat item ${it.id}`, r === c && c === e, `laporan=${r} kanonis=${c} ekspor=${e}`);
}
check('amount negatif berkontribusi 0', canonicalItemAmount(items[3]) === 0);
check('amount null + vol×harga terhitung', canonicalItemAmount(items[1]) === 10000000);

// 2) Total antar-permukaan sama: laporan = kanonis = ekspor = 20 jt.
const lap = computeLaporanSummary(items, [], undefined);
check('total Laporan = 20 jt', lap.totalRabValue === 20000000, `dapat ${lap.totalRabValue}`);
check('canonicalDirectCost = 20 jt', canonicalDirectCost(items) === 20000000);
check('pricedTotal ekspor = 20 jt', summarizeExportItems(items).pricedTotal === 20000000);
check('keadaan PARTIAL (1 item tanpa harga)', lap.rabTotalState === 'PARTIAL' && lap.unpricedItemCount === 1);

// 3) Rekap: Σ kategori = directCost mesin; Σ bobot = 100; tangga menjumlah.
const proj: any = {
  id: 'p1', name: 'Probe',
  overheadPercent: 10, ppnEnabled: true, ppnPercent: 11, pphEnabled: true, pphPercent: 2,
  costSummary: { profitPercent: 5, taxPercent: 11, ppnEnabled: true, pphEnabled: true, pphPercent: 2, contingencyPercent: 5 },
};
const rek = computeRekapSummary(items, proj);
const catSum = rek.categoryList.reduce((s, c) => s + c.total, 0);
check('Σ kategori Rekap = directCost', catSum === rek.directCost, `kategori=${catSum} direct=${rek.directCost}`);
check('directCost Rekap = 20 jt', rek.directCost === 20000000);
const wSum = rek.categoryList.reduce((s, c) => s + c.weight, 0);
check('Σ bobot = 100%', Math.abs(wSum - 100) < 0.01, `dapat ${wSum}`);
const ladder = rek.directCost + rek.overheadNominal + rek.profitNominal + rek.contingencyNominal + rek.markupNominal;
check('tangga: direct+OH+profit+kontingensi+markup = subtotal', ladder === rek.subtotalBeforeTax, `${ladder} vs ${rek.subtotalBeforeTax}`);
check('subtotal + PPN + PPh = grand total', rek.subtotalBeforeTax + rek.ppnNominal + rek.pphNominal === rek.grandTotal);
check('kontingensi 5% terhitung (1 jt)', rek.contingencyNominal === 1000000, `dapat ${rek.contingencyNominal}`);

// 4) Proyek 0%/0% pajak mati: grand = direct (tanpa tangga karangan).
const proj00: any = { id: 'p2', name: 'Nol', overheadPercent: 0, ppnEnabled: false, pphEnabled: false, costSummary: null };
const rek00 = computeRekapSummary(items, proj00);
check('0/0/off: grand = direct', rek00.grandTotal === rek00.directCost && rek00.ppnNominal === 0 && rek00.pphNominal === 0);

// 5) Proyek 0 item: total null, bukan Rp0.
const lapEmpty = computeLaporanSummary([], [], undefined);
check('0 item → EMPTY + total null', lapEmpty.rabTotalState === 'EMPTY' && lapEmpty.totalRabValue === null);

// 6) PDF: tidak mengarang identitas/luas/label PPN.
async function pdfText(project: any): Promise<string> {
  const company: any = { id: 'c1', name: 'PT Probe', address: '', phone: '', email: '', website: '', taxNumber: '', directorName: '', leadEstimatorName: '' };
  const doc: any = await exportProjectToPDF(project, company, { subscriptionPlan: 'pro' });
  const buf = Buffer.from(doc.output('arraybuffer'));
  const s = buf.toString('latin1');
  let text = '';
  let idx = 0;
  while (true) {
    const st = s.indexOf('stream', idx);
    if (st < 0) break;
    const en = s.indexOf('endstream', st);
    if (en < 0) break;
    const raw = buf.subarray(st + 6, en);
    try { text += zlib.inflateSync(raw).toString('latin1') + '\n'; } catch {
      try { text += zlib.inflateSync(raw.subarray(1)).toString('latin1') + '\n'; } catch { /* abaikan */ }
    }
    idx = en + 9;
  }
  return [...text.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]).join(' ');
}

async function main(): Promise<void> {
  const project: any = {
    id: 'probe-1', name: 'Proyek Probe Audit', location: '', clientName: '', buildingType: '',
    buildingArea: 0, landArea: 0, status: 'DRAFT', overheadPercent: 10,
    ppnEnabled: false, pphEnabled: false,
    costSummary: { profitPercent: 5, taxPercent: 11, ppnEnabled: false },
    sections: [
      { id: 's1', code: 'S', name: 'Struktur', subtotal: 10000000, items: [{ ...items[0], code: 'A.1', description: 'Beton', totalPrice: 10000000 }] },
      { id: 's2', code: 'A', name: 'Arsitektur', subtotal: 0, items: [{ ...items[1], code: 'B.1', description: 'Cat', totalPrice: null }, { ...items[2], code: 'C.1', description: 'Belum berharga', totalPrice: 0 }] },
    ],
  };
  const plain = await pdfText(project);
  check('PDF tanpa lokasi karangan "Indonesia"', !plain.includes(': Indonesia'));
  check('PDF tanpa klien karangan "Pribadi"', !plain.includes('Pribadi'));
  check('PDF tanpa nomor karangan PRJ-2026-001', !plain.includes('PRJ-2026-001'));
  check('PDF tanpa luas karangan 120 m²', !plain.includes('120 m'));
  check('PDF tanpa standar karangan DKI Jakarta', !plain.includes('DKI Jakarta'));
  check('PDF label PPN jujur saat nonaktif', plain.includes('PPN TIDAK DIHITUNG'));
  check('PDF biaya/m² jujur tanpa luas', plain.includes('Belum dapat dihitung'));
  check('PDF total parsial berlabel', plain.includes('belum memiliki harga') && plain.includes('PERINGATAN'));

  // 7) Identitas kanonis (M-01): proyek yang diisi via Info Proyek
  // (province/cityRegency/ownerName, location/clientName kosong) tampil
  // di PDF & Excel sama seperti proyek dari form — tanpa 'Klien Proyek'.
  const infoProject: any = {
    ...project,
    province: 'Jawa Timur', cityRegency: 'Probolinggo', ownerName: 'Budi Santoso', floors: 2,
  };
  const infoPlain = await pdfText(infoProject);
  check('PDF lokasi dari province+cityRegency', infoPlain.includes('Probolinggo, Jawa Timur'));
  check('PDF klien dari ownerName', infoPlain.includes('Budi Santoso'));

  const { exportRABToProfessionalExcel } = await import('../export/excelExportEngine');
  const ExcelJS = (await import('exceljs')).default;
  async function coverCells(p: any): Promise<{ loc: string; client: string; hasKlienProyekValue: boolean }> {
    const blob: any = await exportRABToProfessionalExcel(p, { id: 'c1', name: 'PT Probe' } as any, {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    // Lembar cover = lembar yang memuat label 'LOKASI PEKERJAAN'.
    let cover: any = null;
    let hasKlienProyekValue = false;
    for (const ws of wb.worksheets) {
      ws.eachRow((row: any) => {
        row.eachCell((cell: any) => {
          const v = String(cell.value ?? '');
          if (v === 'LOKASI PEKERJAAN') cover = ws;
          if (v === 'Klien Proyek') hasKlienProyekValue = true;
        });
      });
    }
    return {
      loc: String(cover?.getCell('B13').value ?? ''),
      client: String(cover?.getCell('D13').value ?? ''),
      hasKlienProyekValue,
    };
  }
  const covInfo = await coverCells(infoProject);
  check('Excel cover lokasi dari Info Proyek', covInfo.loc === 'Probolinggo, Jawa Timur', `dapat "${covInfo.loc}"`);
  check('Excel cover klien dari ownerName', covInfo.client === 'Budi Santoso', `dapat "${covInfo.client}"`);
  const covEmpty = await coverCells(project);
  check('Excel cover klien kosong jujur (bukan Klien Proyek)', covEmpty.client === 'Belum diisi' && !covEmpty.hasKlienProyekValue, `dapat "${covEmpty.client}"`);
  check('Excel cover lokasi kosong jujur', covEmpty.loc === 'Belum diisi', `dapat "${covEmpty.loc}"`);

  // 8) Semantik amount (konvensi spreadsheet/engine/laporan):
  // amount terekam menang TERMASUK 0; hanya amount kosong
  // (null/undefined) yang diturunkan dari volume × harga; negatif → 0.
  // Kurva S lama memakai `amount || vol*price` sehingga amount-0
  // berharga terhitung di kurva tetapi 0 di semua permukaan lain —
  // inkonsistensi itu yang ditutup penyelarasan ini.
  const itemF: any = { id: 'F', category: 'Struktur', sectionName: 'Struktur', volume: 10, unit: 'm3', unitPrice: 50000, amount: 0, priceStatus: 'PRICE_RESOLVED', priceSourceKind: 'OFFICIAL_AHSP' };
  check('amount terekam 0 menang di semua resolver', canonicalItemAmount(itemF) === 0 && resolveItemAmount(itemF) === 0 && exportItemAmount({ ...itemF, totalPrice: 0 }) === 0);
  const itemG: any = { ...itemF, id: 'G', amount: undefined };
  check('amount kosong: kanonis = produk', canonicalItemAmount(itemG) === 500000, `dapat ${canonicalItemAmount(itemG)}`);
  check('amount kosong: laporan = produk', resolveItemAmount(itemG) === 500000);
  check('amount kosong: ekspor = produk', exportItemAmount({ ...itemG, totalPrice: undefined }) === 500000);
  const rekG = computeRekapSummary([itemG], proj00);
  check('amount kosong: directCost Rekap = produk', rekG.directCost === 500000, `dapat ${rekG.directCost}`);
  const itemNeg: any = { ...itemF, amount: -500000 };
  check('amount negatif tetap 0 (tidak dibangkitkan produk)', canonicalItemAmount(itemNeg) === 0 && resolveItemAmount(itemNeg) === 0 && exportItemAmount({ ...itemNeg, totalPrice: -500000 }) === 0);

  // 9) W1R-09/10/13: ringkasan seksi ekspor == mesin utama untuk
  // proyek+item yang sama (profit field proyek, kontingensi, markup,
  // flag sudah-termasuk-pajak, persen NaN, item legacy tanpa amount).
  const { UnifiedProjectEngine } = await import('../engine/unifiedProjectEngine');
  const { resolveProjectCostConfig } = await import('../engine/projectCostConfig');
  const projW: any = {
    id: 'pw', name: 'W1R', overheadPercent: 10, profitPercent: 5,
    ppnEnabled: true, ppnPercent: 11, pphEnabled: false,
    costSummary: { contingencyPercent: 5, directorMarkupPercent: 2, taxPercent: 11 },
  };
  const itemsW: any[] = [
    { id: 'w1', category: 'Struktur', volume: 10, unit: 'm3', unitPrice: 1000000, amount: 10000000, priceStatus: 'PRICE_RESOLVED' },
    { id: 'w2', category: 'Struktur', volume: 2, unit: 'ls', unitPrice: 500000, amount: 1000000, priceStatus: 'PRICE_RESOLVED', taxIncludedPpn: true },
    { id: 'w3', category: 'Arsitektur', volume: 4, unit: 'm2', unitPrice: 250000, amount: undefined, priceStatus: 'PRICE_RESOLVED' },
  ];
  const engineW = UnifiedProjectEngine.recalculateCostSummary(itemsW as any, resolveProjectCostConfig(projW) as any);
  const sectionsW = UnifiedProjectEngine.normalizeSections({ ...projW, rabItems: itemsW } as any);
  const sectionsSummaryW = UnifiedProjectEngine.computeCostSummaryFromSections(projW, sectionsW);
  check('W1R-10: directCost mesin memuat item legacy tanpa amount', engineW.directCost === 12000000, `dapat ${engineW.directCost}`);
  check('W1R-09: directCost seksi = mesin', sectionsSummaryW.directCost === engineW.directCost, `${sectionsSummaryW.directCost} vs ${engineW.directCost}`);
  check('W1R-09: grandTotal seksi = mesin', sectionsSummaryW.grandTotal === engineW.grandTotal, `${sectionsSummaryW.grandTotal} vs ${engineW.grandTotal}`);
  check('W1R-09: kontingensi+markup masuk subtotal seksi', sectionsSummaryW.subtotalBeforeTax === engineW.subtotalBeforeTax);
  const nanW = UnifiedProjectEngine.computeCostSummaryFromSections(
    { ...projW, overheadPercent: NaN, profitPercent: NaN } as any, sectionsW
  );
  check('W1R-13: persen NaN → grandTotal finite', Number.isFinite(nanW.grandTotal) && nanW.overheadPercent === 0 && nanW.profitPercent === 0);
  const negW = UnifiedProjectEngine.recalculateCostSummary(itemsW as any, { overheadPercent: -10, profitPercent: -5 } as any);
  check('W1R-13: persen negatif di-clamp mesin', negW.overheadAmount === 0 && negW.profitAmount === 0 && negW.grandTotal >= negW.directCost);

  // -------------------------------------------------------------------------
  // Rekonsiliasi 2026-12-02 — W1R-12 (item pasokan otoritatif atas
  // sections) + L-01 tepi (amount non-finite / totalPrice basi).
  // Setiap cek GAGAL pada kode snapshot pra-perbaikan.
  // -------------------------------------------------------------------------
  const staleSections: any[] = [{
    id: 'sec-stale', code: 'DIV-01', name: 'Seksi Basi', subtotal: 999_000_000,
    items: [{ id: 'stale-1', description: 'Item basi', volume: 1, unit: 'ls', unitPrice: 999_000_000, totalPrice: 999_000_000 }],
  }];
  const liveItems: any[] = [
    { id: 'live-1', category: 'Umum', sectionName: 'Pekerjaan Beton', description: 'Beton live', volume: 1, unit: 'ls', unitPrice: 60_000_000, amount: 60_000_000, priceStatus: 'PRICE_RESOLVED' },
    { id: 'live-2', category: 'Umum', sectionName: 'Pekerjaan Baja', description: 'Baja live', volume: 1, unit: 'ls', unitPrice: 40_000_000, amount: 40_000_000, priceStatus: 'PRICE_RESOLVED' },
  ];

  // (a) sections basi + rabItems live → item live menang.
  const secsA = UnifiedProjectEngine.normalizeSections(
    { id: 'P-A', name: 'A', sections: staleSections, rabItems: liveItems } as any
  );
  const descA = secsA.flatMap((s) => s.items.map((i) => i.description));
  check('W1R-12a: rabItems live mengalahkan sections basi',
    descA.includes('Beton live') && descA.includes('Baja live') && !descA.includes('Item basi'),
    `desc=${descA.join('|')}`);
  const sumA = UnifiedProjectEngine.computeCostSummaryFromSections({ id: 'P-A' } as any, secsA);
  check('W1R-12a: directCost dari item live (100jt, bukan basi 999jt)', sumA.directCost === 100_000_000,
    `direct=${sumA.directCost}`);

  // (a2) argumen providedRabItems juga otoritatif.
  const secsA2 = UnifiedProjectEngine.normalizeSections(
    { id: 'P-A', name: 'A', sections: staleSections } as any, liveItems as any
  );
  check('W1R-12a2: argumen item mengalahkan sections',
    secsA2.flatMap((s) => s.items.map((i) => i.description)).includes('Beton live'));

  // (b) tanpa item pasokan → sections dipertahankan (totalPrice
  // dinormalisasi: item UNRESOLVED ber-totalPrice basi → 0).
  const storedSections: any[] = [{
    id: 'sec-1', code: 'DIV-01', name: 'Pekerjaan Beton', subtotal: 55_000_000,
    items: [
      { id: 's1', description: 'Beton tersimpan', volume: 1, unit: 'ls', unitPrice: 50_000_000, totalPrice: 50_000_000, priceStatus: 'PRICE_RESOLVED' },
      { id: 's2', description: 'Item unresolved basi', volume: 1, unit: 'ls', unitPrice: 0, totalPrice: 5_000_000, priceStatus: 'PRICE_UNRESOLVED' },
    ],
  }];
  const secsB = UnifiedProjectEngine.normalizeSections({ id: 'P-B', name: 'B', sections: storedSections } as any);
  check('W1R-12b: tanpa pasokan → sections dipertahankan',
    secsB.length === 1 && secsB[0].items.length === 2 && secsB[0].items[0].description === 'Beton tersimpan');
  check('W1R-12b: totalPrice jalur tersimpan dinormalisasi (UNRESOLVED basi → 0)',
    secsB[0].items[1].totalPrice === 0, `totalPrice=${secsB[0].items[1].totalPrice}`);
  check('W1R-12b: subtotal seksi tersimpan dihitung ulang dari total ternormalisasi',
    secsB[0].subtotal === 50_000_000, `subtotal=${secsB[0].subtotal}`);
  check('W1R-12b: sections sumber tidak dimutasi', storedSections[0].items[1].totalPrice === 5_000_000);

  // (c) item pasokan kosong eksplisit → tidak ada kebangkitan dari
  // storage. Bentuk proyek tersimpan (sections terisi + rabItems [])
  // tetap memakai sections — pasokan kosong berarti pemanggil tidak
  // memasok item; yang dilarang adalah membangkitkan item dari
  // localStorage di jendela debounce sesudah penghapusan.
  const secsC = UnifiedProjectEngine.normalizeSections(
    { id: 'P-C', name: 'C', sections: staleSections, rabItems: [] } as any
  );
  check('W1R-12c: pasokan kosong + sections tersimpan → sections dipakai (bentuk proyek tersimpan)',
    secsC.length === 1 && secsC[0].items[0].description === 'Item basi',
    `sections=${secsC.length}`);
  {
    const store = new Map<string, string>();
    (globalThis as any).window = globalThis;
    (globalThis as any).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    };
    store.set('ezrab_prod_rab_items', JSON.stringify([
      { id: 'ghost-1', projectId: 'P-C', category: 'Hantu', amount: 123_000_000 },
    ]));
    const secsGhost = UnifiedProjectEngine.normalizeSections(
      { id: 'P-C', name: 'C', sections: [], rabItems: [] } as any
    );
    check('W1R-12c: pasokan kosong eksplisit → storage TIDAK membangkitkan item', secsGhost.length === 0,
      `sections=${secsGhost.length}`);
    const secsGhost2 = UnifiedProjectEngine.normalizeSections(
      { id: 'P-C', name: 'C', sections: [] } as any, [] as any
    );
    check('W1R-12c: argumen kosong eksplisit → storage TIDAK membangkitkan item', secsGhost2.length === 0);
    // Kontrol: tanpa pasokan sama sekali, storage per-proyek tetap
    // menjadi fallback sah (perilaku lama dipertahankan).
    const secsFallback = UnifiedProjectEngine.normalizeSections(
      { id: 'P-C', name: 'C', sections: [] } as any
    );
    check('W1R-12c kontrol: tanpa pasokan → fallback storage per-proyek tetap jalan',
      secsFallback.length === 1, `sections=${secsFallback.length}`);
    delete (globalThis as any).window;
    delete (globalThis as any).localStorage;
  }

  // L-01 tepi: totalPrice basi + amount NaN → kanonis.
  const nanItem: any = { id: 'nan-1', category: 'Struktur', volume: 10, unit: 'm3', unitPrice: 1_000_000, amount: NaN, totalPrice: 777_000_000, priceStatus: 'PRICE_RESOLVED' };
  check('L-01: canonicalItemAmount amount NaN → 0 (bukan vol×harga/basi)', canonicalItemAmount(nanItem) === 0,
    `got ${canonicalItemAmount(nanItem)}`);
  check('L-01: resolveItemAmount amount NaN → 0 (selaras kanonis)', resolveItemAmount(nanItem) === 0,
    `got ${resolveItemAmount(nanItem)}`);
  check('L-01: exportItemAmount amount NaN + totalPrice basi → 0 (kanonis, bukan 777jt basi)',
    exportItemAmount(nanItem) === 0, `got ${exportItemAmount(nanItem)}`);
  check('L-01: ketiga resolusi sepakat pada item NaN',
    (resolveItemAmount(nanItem) ?? -1) === 0 && canonicalItemAmount(nanItem) === 0 && exportItemAmount(nanItem) === 0);
  // Jalur seksi: rekonstruksi item ber-amount NaN → totalPrice 0
  // (amount otoritatif; tidak dibangkitkan dari vol×harga maupun
  // totalPrice basi), directCost finite 0 — sama dengan mesin.
  const secsNan = UnifiedProjectEngine.normalizeSections({
    id: 'P-N', name: 'N', sections: [],
    rabItems: [{ id: 'n1', category: 'Struktur', description: 'Item NaN', volume: 2, unit: 'ls', unitPrice: 500_000, amount: NaN, priceStatus: 'PRICE_RESOLVED' }],
  } as any);
  check('L-01: rekonstruksi item amount NaN → totalPrice 0 kanonis',
    secsNan[0]?.items[0]?.totalPrice === 0, `totalPrice=${secsNan[0]?.items[0]?.totalPrice}`);
  const sumNan = UnifiedProjectEngine.computeCostSummaryFromSections({ id: 'P-N' } as any, secsNan);
  check('L-01: directCost jalur seksi = 0 finite untuk item NaN', sumNan.directCost === 0,
    `direct=${sumNan.directCost}`);

  console.log(`\n${passed} lolos, ${failed} gagal`);
  if (failed > 0) {
    console.log('Kegagalan:\n' + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
}

main();
