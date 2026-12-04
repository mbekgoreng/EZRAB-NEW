/**
 * katalog20261205.test.ts — perbaikan gerbang satuan + spandek +
 * septic tank (keputusan owner 2026-12-05 dari brief katalog
 * ~/workspace/proactivity/brief-katalog-2026-12-04/).
 *
 * Cakupan:
 *  1. Kelas ekuivalensi satuan terhitung bh/unit (unitsCompatible +
 *     unitConversionFactor) — mismatch dimensi tetap tidak kompatibel.
 *  2. Resolver sumber daya: query 'unit' menghargai record 'bh'
 *     (septic tank pabrikasi); query m3 atas record m2 tetap
 *     NOT_FOUND UNIT_MISMATCH.
 *  3. Gerbang template: komponen bersatuan m3 atas kode m2 tetap
 *     UNIT_MISMATCH (negatif); komponen 'unit' atas kode 'buah'
 *     terverifikasi berharga.
 *  4. Pemilihan slot: sanitair + pembersihan terpilih berharga;
 *     kode cacat 6.2.1.6 tidak pernah terpilih.
 *  5. Komposisi Aselole: 39/39 ber-harga, spandek pasir bernama
 *     benar berlabel komposisi kustom, septic tank berkomposisi
 *     pabrikasi + sumur resapan, emas baru Rp2.592.066.595
 *     (per unit Rp259.206.659) dengan rekonstruksi selisih dari emas
 *     lama Rp2.497.008.058.
 *
 * Jalankan: npx --yes tsx src/test/katalog20261205.test.ts
 */
import {
  executeIntent, tryContinueUniversalContext,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { getLastUniversalDraft, computeTotals } from '../ai-tools/ezrab-ai/universalRab';
import { unitsCompatible, unitConversionFactor, countedEquivalentUnits } from '../data/priceDatabase2026/normalize';
import { priceResolver2026 } from '../data/priceDatabase2026/resolver';
import { RabTemplateService } from '../services/rabTemplateService';
import { pickAhspForSlot, DEFECTIVE_AHSP_CODES } from '../ai-tools/ezrab-ai/customComposition';
import { searchChatAhsp } from '../ai-tools/ezrab-ai/chatSearch';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e) {
    failed += 1;
    const msg = e instanceof Error ? e.message : String(e);
    failures.push(`${name}: ${msg}`);
    console.log(`  FAIL ${name}: ${msg}`);
  }
}
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg);
};

console.log('— 1. Kelas ekuivalensi satuan terhitung —');
check('1.1 buah ≈ unit (fixture terhitung)', () => {
  assert(unitsCompatible('buah', 'unit'), 'buah/unit tidak kompatibel');
  assert(unitsCompatible('bh', 'unit'), 'bh/unit tidak kompatibel');
  assert(unitsCompatible('unit', 'buah'), 'unit/buah tidak kompatibel');
  assert(unitsCompatible('pcs', 'unit'), 'pcs/unit tidak kompatibel');
});
check('1.2 set/titik/batang TIDAK sekelas (paket & titik kerja bukan buah)', () => {
  assert(!unitsCompatible('set', 'unit'), 'set/unit lolos');
  assert(!unitsCompatible('set', 'buah'), 'set/buah lolos');
  assert(!unitsCompatible('titik', 'unit'), 'titik/unit lolos');
  assert(!unitsCompatible('batang', 'buah'), 'batang/buah lolos');
  assert(!unitsCompatible('lembar', 'unit'), 'lembar/unit lolos');
});
check('1.3 mismatch dimensi tetap tidak kompatibel', () => {
  assert(!unitsCompatible('m2', 'm3'), 'm2/m3 lolos');
  assert(!unitsCompatible('m3', 'm2'), 'm3/m2 lolos');
  assert(!unitsCompatible('kg', 'm2'), 'kg/m2 lolos');
  assert(!unitsCompatible('m', 'm2'), 'm/m2 lolos');
});
check('1.4 faktor: sekelas = 1, dimensi lain = null', () => {
  assert(unitConversionFactor('buah', 'unit') === 1, 'buah→unit bukan 1');
  assert(unitConversionFactor('m2', 'm3') === null, 'm2→m3 bukan null');
  assert(unitConversionFactor('set', 'buah') === null, 'set→buah bukan null');
  assert(JSON.stringify(countedEquivalentUnits('unit')) === JSON.stringify(['bh', 'unit']), 'kelas unit salah');
  assert(JSON.stringify(countedEquivalentUnits('m2')) === JSON.stringify(['m2']), 'kelas m2 salah');
});

console.log('— 2. Resolver sumber daya —');
check('2.1 septic tank pabrikasi query unit → record bh berharga Rp3.605.000', () => {
  const r = priceResolver2026.resolveResourcePrice({
    resourceName: 'Septic tank pabrikasi 1000 liter', resourceType: 'material', unit: 'unit',
  } as never);
  assert(r.status === 'RESOLVED' && r.price === 3605000, `status=${r.status} price=${r.price}`);
});
check('2.2 query m3 atas material m2 tetap NOT_FOUND UNIT_MISMATCH', () => {
  const r = priceResolver2026.resolveResourcePrice({
    resourceName: 'Atap metal berpasir', resourceType: 'material', unit: 'm3',
  } as never);
  assert(r.status === 'NOT_FOUND' && r.price === null, `status=${r.status} price=${r.price}`);
  assert(/UNIT_MISMATCH/.test(r.explanation), `explanation: ${r.explanation.slice(0, 200)}`);
});
check('2.3 query set atas record bh tetap tidak berharga', () => {
  const r = priceResolver2026.resolveResourcePrice({
    resourceName: 'Septic tank pabrikasi 1000 liter', resourceType: 'material', unit: 'set',
  } as never);
  assert(r.status === 'NOT_FOUND' && r.price === null, `status=${r.status} price=${r.price}`);
});

console.log('— 3. Gerbang harga template —');
const svc = new RabTemplateService();
const resolveComp = (comp: Record<string, unknown>) =>
  (svc as unknown as { resolveTemplateComponentPrice: (c: never, m: null) => {
    unitPrice: number | null; kind: string; mappingStatus: string; priceCostBasis?: string;
  } }).resolveTemplateComponentPrice(comp as never, null);
check('3.1 komponen unit atas kode buah (kloset 3.18.3.1) → OFFICIAL_AHSP Rp2.015.640', () => {
  const r = resolveComp({
    id: 'c-kloset', name: 'Kloset', category: 'VIII', unit: 'unit',
    calculationRule: '2', variables: [], ahspCode: '3.18.3.1',
  });
  assert(r.kind === 'OFFICIAL_AHSP' && r.unitPrice === 2015640 && r.mappingStatus === 'VERIFIED',
    `kind=${r.kind} price=${r.unitPrice} mapping=${r.mappingStatus}`);
});
check('3.2 NEGATIF: komponen m3 atas kode m2 (3.1.3.7) tetap UNIT_MISMATCH tanpa harga', () => {
  const r = resolveComp({
    id: 'c-atap', name: 'Atap', category: 'V', unit: 'm³',
    calculationRule: '10', variables: [], ahspCode: '3.1.3.7',
  });
  assert(r.mappingStatus === 'UNIT_MISMATCH' && r.unitPrice === null && r.kind === 'UNRESOLVED',
    `kind=${r.kind} price=${r.unitPrice} mapping=${r.mappingStatus}`);
});
check('3.3 NEGATIF: komponen set atas kode buah tetap UNIT_MISMATCH', () => {
  const r = resolveComp({
    id: 'c-kloset-set', name: 'Kloset', category: 'VIII', unit: 'set',
    calculationRule: '2', variables: [], ahspCode: '3.18.3.1',
  });
  assert(r.mappingStatus === 'UNIT_MISMATCH' && r.unitPrice === null,
    `kind=${r.kind} price=${r.unitPrice} mapping=${r.mappingStatus}`);
});

console.log('— 4. Pemilihan slot komposisi —');
check('4.1 sanitair terpilih: kloset/wastafel/shower/floor drain berkode resmi', () => {
  assert(pickAhspForSlot('kloset', 'unit')?.code === '3.18.3.1', 'kloset bukan 3.18.3.1');
  assert(pickAhspForSlot('wastafel', 'unit')?.code === '3.18.1.1', 'wastafel bukan 3.18.1.1');
  assert(pickAhspForSlot('shower', 'unit')?.code === '3.18.6.9', 'shower bukan 3.18.6.9');
  assert(pickAhspForSlot('floor drain', 'unit')?.code === '3.18.6.1', 'floor drain bukan 3.18.6.1');
});
check('4.2 pembersihan terpilih 1.1.3.1 lewat kueri judul katalog', () => {
  const p = pickAhspForSlot('pembersihan pengupasan permukaan tanah', 'm2');
  assert(p?.code === '1.1.3.1', `pick=${p?.code}`);
});
check('4.3 pencarian chat: kloset satuan unit menemukan item buah (bukan NOT_FOUND)', () => {
  const r = searchChatAhsp('kloset', { unit: 'unit', buildingType: null });
  assert(r.outcome !== 'NOT_FOUND' && r.items[0]?.code === '3.18.3.1',
    `outcome=${r.outcome} first=${r.items[0]?.code}`);
  assert(r.items[0].unitMismatch === false, 'item buah masih ditandai mismatch untuk unit');
});
check('4.4 pencarian chat: pembersihan lahan m2 menemukan item Meter Persegi', () => {
  const r = searchChatAhsp('pembersihan lahan', { unit: 'm2', buildingType: null });
  assert(r.outcome !== 'NOT_FOUND' && r.items.length > 0, `outcome=${r.outcome}`);
});
check('4.5 kode cacat 6.2.1.6 tercatat & tidak pernah terpilih slot', () => {
  assert(typeof DEFECTIVE_AHSP_CODES['6.2.1.6'] === 'string' && DEFECTIVE_AHSP_CODES['6.2.1.6'].length > 20,
    'alasan cacat 6.2.1.6 tidak tercatat');
  const p = pickAhspForSlot('sewage treatment plant', 'set');
  assert(p?.code !== '6.2.1.6', `slot memilih kode cacat: ${p?.code}`);
});

console.log('— 5. Komposisi Aselole 39/39 + emas baru —');
const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;
type Res = { message: string } | null;
const turn = (text: string): Res => {
  const cont = tryContinueUniversalContext(text) as Res;
  if (cont) return cont;
  return executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor(text)) as Res;
};
clearUniversalContext();
clearProjectContext();
[
  'buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan',
  'bangunan 1-10 sama ukurannya desain sama',
  '1 lantai aja',
  'semua bangunan 1 lantai',
  'tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident',
  'ini bukan pekerjaan gedung',
  'susun ulang',
  'iya benar luas per unit',
  'jika tanpa memakai template',
  'oke',
  'no 1 aja',
  '6 x 13,5',
  'tinggi 3,5',
  'tinggi ke plafon',
  'no 2 lainnya teras',
  'atap spanek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga',
  '4,5m2 langsung kerjakan aja',
  'langsung susun',
  'pilih yang cocok aja',
].forEach(turn);

const draft = getLastUniversalDraft();
const items = draft?.parts[0]?.generation.items ?? [];
const byCode = (code: string) => items.find((i) => i.ahspCode === code);
const byName = (re: RegExp) => items.find((i) => re.test(i.description ?? i.name ?? ''));

check('5.1 draft tersusun 39 item, 0 belum ber-harga', () => {
  assert(draft != null, 'draft null');
  assert(items.length === 39, `item=${items.length}`);
  const unpriced = items.filter((i) => i.priceStatus === 'PRICE_UNRESOLVED');
  assert(unpriced.length === 0, `belum ber-harga: ${unpriced.map((i) => i.description).join('; ')}`);
});
check('5.2 enam item lama kini berharga resmi/komposisi', () => {
  assert(byCode('1.1.3.1')?.unitPrice === 12100, `pembersihan=${byCode('1.1.3.1')?.unitPrice}`);
  assert(byCode('3.18.3.1')?.unitPrice === 2015640, `kloset=${byCode('3.18.3.1')?.unitPrice}`);
  assert(byCode('3.18.1.1')?.unitPrice === 643786, `wastafel=${byCode('3.18.1.1')?.unitPrice}`);
  assert(byCode('3.18.6.9')?.unitPrice === 75682, `shower=${byCode('3.18.6.9')?.unitPrice}`);
  assert(byCode('3.18.6.1')?.unitPrice === 68871, `floor drain=${byCode('3.18.6.1')?.unitPrice}`);
  for (const code of ['1.1.3.1', '3.18.3.1', '3.18.1.1', '3.18.6.9', '3.18.6.1']) {
    assert(byCode(code)?.priceSourceKind === 'OFFICIAL_AHSP', `${code} bukan OFFICIAL_AHSP`);
  }
});
check('5.3 spandek pasir bernama benar, komposisi kustom Rp171.614/m² biaya langsung', () => {
  const spandek = byName(/spandek pasir \(atap metal berpasir\)/i);
  assert(spandek != null, 'item spandek pasir tidak ditemukan');
  assert(spandek!.priceSourceKind === 'CUSTOM_COMPOSED', `kind=${spandek!.priceSourceKind}`);
  assert(spandek!.unitPrice === 171614, `harga=${spandek!.unitPrice}`);
  assert(spandek!.priceCostBasis === 'DIRECT_COST', `basis=${spandek!.priceCostBasis}`);
  assert(!spandek!.ahspCode, 'spandek kustom tidak boleh berkode resmi');
  assert(byName(/atap metal lembaran/i) == null, 'substitusi lama atap metal lembaran masih ada');
});
check('5.4 septic tank komposisi pabrikasi 1000 L + sumur resapan, bukan STP cacat', () => {
  const septic = byName(/septic tank pabrikasi 1000 L \+ sumur resapan/i);
  assert(septic != null, 'item septic komposisi tidak ditemukan');
  assert(septic!.priceSourceKind === 'CUSTOM_COMPOSED', `kind=${septic!.priceSourceKind}`);
  assert(Math.abs((septic!.unitPrice ?? 0) - 4457679.7) < 0.01, `harga=${septic!.unitPrice}`);
  assert(septic!.volume === 10, `volume=${septic!.volume}`);
  assert(!items.some((i) => i.ahspCode === '6.2.1.6'), 'kode cacat 6.2.1.6 dipakai');
  const expl = septic!.priceSourceExplanation ?? '';
  assert(/Septic tank pabrikasi 1000 liter/.test(expl), 'penjelasan tidak menyebut tangki pabrikasi');
  assert(/Buis beton/.test(expl), 'penjelasan tidak menyebut komponen sumur resapan');
});
check('5.5 emas baru: total klaster Rp2.592.066.595, per unit Rp259.206.659, status ESTIMASI', () => {
  assert(draft != null, 'draft null');
  const totals = computeTotals(draft!);
  assert(Math.abs(totals.estimatedTotal - 2592066595) < 1, `total=${totals.estimatedTotal}`);
  assert(totals.unpricedCount === 0, `unpriced=${totals.unpricedCount}`);
  assert(totals.officialCount === 37, `resmi=${totals.officialCount}`);
  assert(totals.status === 'ESTIMASI', `status=${totals.status}`);
  const joined = (draft!.assumptions ?? []).join('\n');
  assert(joined.includes('259.206.659') && joined.includes('2.592.066.595'), `asumsi: ${joined.slice(0, 300)}`);
});
check('5.6 rekonstruksi selisih dari emas lama Rp2.497.008.058', () => {
  // +Rp115.176.377 enam item masuk total; −Rp20.117.840 basis
  // spandek DHSP Rp188.775 → biaya langsung Rp171.614 (1.172,3 m²).
  const six = 1200 * 12100 + 20 * 2015640 + 20 * 643786 + 20 * 75682 + 20 * 68871 + 10 * 4457679.7;
  const spandekDelta = 1172.3 * (171614 - 188775);
  const reconstructed = 2497008058.1 + six + spandekDelta;
  const totals = computeTotals(draft!);
  assert(Math.abs(reconstructed - totals.estimatedTotal) < 1,
    `rekonstruksi=${reconstructed} total=${totals.estimatedTotal}`);
});

console.log(`\nkatalog20261205: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(` - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
