/**
 * W3 — Sinkronisasi Jadwal/RKT/Kurva S antar-menu (Gelombang 3, 2026-12-01).
 *
 * Membuktikan titik sinkronisasi yang sebelumnya putus:
 * 1. Bobot tugas kategori (pola auto-sync Manajemen) diturunkan ulang
 *    dari RAB — perubahan harga menggerakkan bobot & kurva.
 * 2. Tugas tertaut item yang terhapus berbobot 0 (tidak menggantung
 *    dengan bobot basi; Σ bobot tidak meledak di atas 100%).
 * 3. Tugas melewati pekan 12 tidak terpotong diam-diam.
 * 4. Basis biaya kurva digating status (PRICE_UNRESOLVED tidak ikut).
 * 5. Progres >100 diklamp di engine & computeScheduleProgress.
 * 6. Engine ekspor (kurvaSEngine) = engine konteks: tanpa normalisasi
 *    Σ→100 dan tanpa sintesis kurva dari seksi RAB.
 * 7. Biaya langsung Laporan = directCost Rekap (basis sama; Grand Total
 *    berbeda karena overhead/profit/pajak dan kini berlabel eksplisit).
 * 8. Tanggal pekan kurva berlabuh pada tanggal mulai proyek.
 *
 * Jalankan: npx tsx src/test/jadwalSinkronisasiW3.test.ts
 */
import { UnifiedProjectEngine } from '../engine/unifiedProjectEngine';
import { generateKurvaSData } from '../engine/kurvaSEngine';
import { computeScheduleProgress } from '../lib/scheduleHonesty';
import { buildLaporanKurvaS } from '../lib/kurvaSHonesty';
import { computeLaporanSummary } from '../lib/laporanSummary';
import { computeRekapSummary } from '../components/estimator/rekapSummary';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed += 1; console.log(`PASS ${name}`); }
  else { failed += 1; failures.push(name); console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const item = (id: string, category: string, amount: number, extra: any = {}) => ({
  id, projectId: 'P1', category, sectionName: category, volume: 1, unit: 'ls',
  unitPrice: amount, amount, priceStatus: 'PRICE_RESOLVED', ...extra,
} as any);
const task = (id: string, name: string, w: number, sw: number, ew: number, extra: any = {}) => ({
  id, projectId: 'P1', name, category: name, weightPercent: w,
  startDate: `Minggu ${sw}`, endDate: `Minggu ${ew}`, startWeek: sw, endWeek: ew,
  durationWeeks: ew - sw + 1, actualProgressPercent: 0, status: 'PENDING', ...extra,
} as any);

const items = [item('i1', 'Struktur', 60_000_000), item('i2', 'Arsitektur', 40_000_000)];
const tasks = [task('t1', 'Struktur', 60, 1, 4), task('t2', 'Arsitektur', 40, 3, 6)];

let out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks, 12);
check('bobot kategori 60/40', out.tasks[0].weightPercent === 60 && out.tasks[1].weightPercent === 40);
check('kurva berakhir 100 & monoton', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100
  && out.kurvaS.every((p, i, a) => i === 0 || p.cumulativePlannedPercent >= a[i - 1].cumulativePlannedPercent));
check('total biaya kurva = biaya langsung', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedCost === 100_000_000);

const items2 = [item('i1', 'Struktur', 90_000_000), item('i2', 'Arsitektur', 10_000_000)];
out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items2, tasks, 12);
check('bobot kategori ikut RAB baru 90/10', out.tasks[0].weightPercent === 90 && out.tasks[1].weightPercent === 10, `got ${out.tasks.map((t) => t.weightPercent)}`);

const linked = [task('t1', 'Struktur', 60, 1, 4, { rabItemId: 'i1' }), task('t2', 'Arsitektur', 40, 3, 6, { rabItemId: 'i2' })];
out = UnifiedProjectEngine.recalculateScheduleAndKurvaS([items2[0]], linked, 12);
check('tugas item terhapus berbobot 0, kurva tetap 100', out.tasks[1].weightPercent === 0
  && out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100, `t2=${out.tasks[1].weightPercent}`);

// Fixture diperbarui 2026-12-02 (S-02): tugas generik 'A'/'B' kini
// diberi kategori manual eksplisit (name ≠ category) — bentuk lama
// (name === category, kategori di luar RAB) adalah pola-sync yatim
// yang menurut perbaikan S-02 memang berbobot 0.
out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, [task('t1', 'A', 50, 1, 8, { category: 'Manual' }), task('t2', 'B', 50, 9, 16, { category: 'Manual' })], 12);
check('tugas s.d. pekan 16 tidak terpotong', out.kurvaS.length === 16
  && out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100, `weeks=${out.kurvaS.length}`);

const itemsU = [item('i1', 'Struktur', 60_000_000), item('i2', 'Arsitektur', 40_000_000, { priceStatus: 'PRICE_UNRESOLVED' })];
out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsU, linked, 12);
check('UNRESOLVED tidak ikut basis kurva', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedCost === 60_000_000
  && out.tasks[1].weightPercent === 0, `cost=${out.kurvaS[out.kurvaS.length - 1].cumulativePlannedCost}`);

out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, [task('t1', 'A', 100, 1, 4, { actualProgressPercent: 150, category: 'Manual' })], 12);
check('progres 150 diklamp engine', (out.kurvaS[3].actualProgressPercent ?? 0) <= 100);
check('progres 150 diklamp computeScheduleProgress', (computeScheduleProgress([task('t1', 'A', 100, 1, 4, { actualProgressPercent: 150 })]) ?? 999) <= 100);

const sec = [{ id: 's1', subtotal: 60_000_000, items: [] }, { id: 's2', subtotal: 40_000_000, items: [] }] as any;
const g = generateKurvaSData(sec, 100_000_000, '2026-09-01', '2026-11-24', [task('t1', 'A', 10, 1, 2), task('t2', 'B', 10, 3, 4)]);
check('engine ekspor tidak menormalisasi Σ20→100', g[g.length - 1].cumulativePlannedPercent === 20, `final=${g[g.length - 1].cumulativePlannedPercent}`);
const g2 = generateKurvaSData(sec, 100_000_000, '2026-09-01', '2026-11-24', undefined);
check('tanpa tugas ekspor tidak mensintesis kurva', g2.length === 0, `points=${g2.length}`);

out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, [task('t1', 'A', 10, 1, 2, { category: 'Manual' }), task('t2', 'B', 10, 3, 4, { category: 'Manual' })], 12);
const lap = buildLaporanKurvaS(out.kurvaS, out.tasks);
check('Σ20 jujur berakhir 20 di Laporan', lap.available && lap.finalPlanCum === 20, `final=${lap.finalPlanCum}`);

const proj: any = { id: 'P1', overheadPercent: 10, profitPercent: 5, taxPercent: 11, ppnEnabled: true, buildingArea: 100 };
const lapSum = computeLaporanSummary(items as any, tasks, 0);
const rekap = computeRekapSummary(items as any, proj);
check('biaya langsung Laporan = direct Rekap', lapSum.totalRabValue === rekap.directCost,
  `laporan=${lapSum.totalRabValue} direct=${rekap.directCost} GT=${rekap.grandTotal}`);

out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks, 12, '2026-09-01', '2026-11-24');
check('tanggal kurva berlabuh tanggal proyek', out.kurvaS[0].startDate === '2026-09-01', `start=${out.kurvaS[0].startDate}`);

// ---------------------------------------------------------------------------
// Rekonsiliasi 2026-12-02 — S-01 celah derivasi, S-02, D-14, D-15.
// Setiap cek di bawah GAGAL pada kode snapshot pra-perbaikan.
// ---------------------------------------------------------------------------

// S-01 celah derivasi: dua tugas sekategori berbagi bobot kategori
// (sebelumnya masing-masing menerima bobot kategori penuh → Σ 160%).
{
  const itemsBeton = [item('i1', 'Pekerjaan Beton', 60_000_000), item('i2', 'Pekerjaan Baja', 40_000_000)];
  const duaBeton = [
    task('t1', 'Pekerjaan Beton', 30, 1, 4),
    task('t2', 'Pekerjaan Beton', 30, 3, 6),
    task('t3', 'Pekerjaan Baja', 40, 5, 8),
  ];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsBeton, duaBeton, 12);
  const sumBeton = out.tasks[0].weightPercent + out.tasks[1].weightPercent;
  check('S-01: 2 tugas sekategori Σ = bobot kategori (60)', sumBeton === 60,
    `t1=${out.tasks[0].weightPercent} t2=${out.tasks[1].weightPercent}`);
  check('S-01: Σ semua bobot = 100', out.tasks.reduce((s, t) => s + t.weightPercent, 0) === 100);
  check('S-01: kurva sekategori berakhir 100', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100);

  // Pembagian proporsional menurut bobot tersimpan (45:15 → 45:15 dari 60).
  const prop = [
    task('t1', 'Pekerjaan Beton', 45, 1, 4),
    task('t2', 'Pekerjaan Beton', 15, 3, 6),
    task('t3', 'Pekerjaan Baja', 40, 5, 8),
  ];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsBeton, prop, 12);
  check('S-01: pembagian proporsional bobot tersimpan 45/15',
    out.tasks[0].weightPercent === 45 && out.tasks[1].weightPercent === 15,
    `got ${out.tasks.map((t) => t.weightPercent)}`);

  // Σ tersimpan 0 → bagi rata.
  const nol = [
    task('t1', 'Pekerjaan Beton', 0, 1, 4),
    task('t2', 'Pekerjaan Beton', 0, 3, 6),
    task('t3', 'Pekerjaan Baja', 40, 5, 8),
  ];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsBeton, nol, 12);
  check('S-01: Σ tersimpan 0 → bagi rata 30/30',
    out.tasks[0].weightPercent === 30 && out.tasks[1].weightPercent === 30,
    `got ${out.tasks.map((t) => t.weightPercent)}`);
}

// S-02: kategori lenyap — pola-sync yatim berbobot 0; manual sejati utuh.
{
  const itemsA = [item('i1', 'Kategori A', 60_000_000)];
  const tasksAB = [
    task('tA', 'Kategori A', 60, 1, 4),
    task('tB', 'Kategori B', 40, 5, 8),
  ];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsA, tasksAB, 12);
  check('S-02: pola-sync kategori lenyap berbobot 0', out.tasks[1].weightPercent === 0,
    `tB=${out.tasks[1].weightPercent}`);
  check('S-02: Σ bobot = 100 (bukan 140)', out.tasks.reduce((s, t) => s + t.weightPercent, 0) === 100);
  check('S-02: kumulatif akhir kurva 100', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 100);

  const manual = [
    task('tA', 'Kategori A', 60, 1, 4),
    task('tM', 'Mobilisasi', 10, 1, 2, { category: 'Persiapan' }),
  ];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(itemsA, manual, 12);
  check('S-02: tugas manual name≠category tetap berbobot tersimpan 10', out.tasks[1].weightPercent === 10,
    `tM=${out.tasks[1].weightPercent}`);
}

// D-14: snap hanya galat pembulatan (±0,5) — kedua engine.
{
  const sumWeeklyCost = (pts: any[]) => pts.reduce((s, p) => s + p.plannedWeeklyCost, 0);
  const manualTasks = (ws: number[]) => ws.map((w, i) => task(`m${i}`, `Manual ${i}`, w, i * 2 + 1, i * 2 + 2, { category: `Kat${i}` }));
  const secX = [{ id: 's1', subtotal: 100_000_000, items: [] }] as any;

  // Σ96 → akhir 96 apa adanya; Σ biaya mingguan = biaya kumulatif akhir.
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, manualTasks([48, 48]), 12);
  let last = out.kurvaS[out.kurvaS.length - 1];
  check('D-14 konteks: Σ96 berakhir 96 (tidak disnap)', last.cumulativePlannedPercent === 96, `final=${last.cumulativePlannedPercent}`);
  check('D-14 konteks: Σ biaya mingguan Σ96 = biaya kumulatif akhir',
    sumWeeklyCost(out.kurvaS) === last.cumulativePlannedCost,
    `Σmingguan=${sumWeeklyCost(out.kurvaS)} kumulatif=${last.cumulativePlannedCost}`);
  const g96 = generateKurvaSData(secX, 100_000_000, '2026-09-01', '2026-11-24', manualTasks([48, 48]));
  check('D-14 ekspor: Σ96 berakhir 96', g96[g96.length - 1].cumulativePlannedPercent === 96, `final=${g96[g96.length - 1].cumulativePlannedPercent}`);
  check('D-14 ekspor: Σ biaya mingguan Σ96 = biaya kumulatif akhir',
    sumWeeklyCost(g96) === g96[g96.length - 1].cumulativePlannedCost);

  // Σ99,97 → snap 100; Σ biaya mingguan = directCost.
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, manualTasks([49.99, 49.98]), 12);
  last = out.kurvaS[out.kurvaS.length - 1];
  check('D-14 konteks: Σ99,97 disnap ke 100', last.cumulativePlannedPercent === 100, `final=${last.cumulativePlannedPercent}`);
  check('D-14 konteks: Σ biaya mingguan sesudah snap = directCost',
    sumWeeklyCost(out.kurvaS) === 100_000_000, `Σ=${sumWeeklyCost(out.kurvaS)}`);
  const sumPct = out.kurvaS.reduce((s, p) => s + p.plannedWeeklyPercent, 0);
  check('D-14 konteks: Σ persen mingguan = kumulatif akhir', Number(sumPct.toFixed(2)) === 100, `Σ%=${sumPct}`);
  const gSnap = generateKurvaSData(secX, 100_000_000, '2026-09-01', '2026-11-24', manualTasks([49.99, 49.98]));
  check('D-14 ekspor: Σ99,97 disnap ke 100 & Σ biaya = total',
    gSnap[gSnap.length - 1].cumulativePlannedPercent === 100 && sumWeeklyCost(gSnap) === 100_000_000,
    `final=${gSnap[gSnap.length - 1].cumulativePlannedPercent} Σ=${sumWeeklyCost(gSnap)}`);

  // Σ104 → akhir 104 apa adanya.
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, manualTasks([52, 52]), 12);
  check('D-14 konteks: Σ104 berakhir 104', out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent === 104,
    `final=${out.kurvaS[out.kurvaS.length - 1].cumulativePlannedPercent}`);
  const g104 = generateKurvaSData(secX, 100_000_000, '2026-09-01', '2026-11-24', manualTasks([52, 52]));
  check('D-14 ekspor: Σ104 berakhir 104', g104[g104.length - 1].cumulativePlannedPercent === 104,
    `final=${g104[g104.length - 1].cumulativePlannedPercent}`);
}

// D-15: pekan mengikuti rentang tanggal — aplikasi = ekspor.
{
  // Proyek 8 pekan: 2026-09-01 s/d 2026-10-27 (56 hari = 8 pekan).
  const tasks8 = [task('t1', 'Struktur', 60, 1, 4), task('t2', 'Arsitektur', 40, 5, 8)];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks8, 12, '2026-09-01', '2026-10-27');
  check('D-15: proyek 8 pekan → aplikasi 8 titik (bukan lantai 12)', out.kurvaS.length === 8, `weeks=${out.kurvaS.length}`);
  const secY = [{ id: 's1', subtotal: 100_000_000, items: [] }] as any;
  const g8 = generateKurvaSData(secY, 100_000_000, '2026-09-01', '2026-10-27', out.tasks);
  check('D-15: ekspor 8 titik', g8.length === 8, `points=${g8.length}`);
  check('D-15: weekIndex & kumulatif identik aplikasi vs ekspor',
    out.kurvaS.length === g8.length
    && out.kurvaS.every((p, i) => p.weekIndex === g8[i]?.weekIndex && p.cumulativePlannedPercent === g8[i]?.cumulativePlannedPercent),
    `app=${out.kurvaS.map((p) => p.cumulativePlannedPercent)} exp=${g8.map((p) => p.cumulativePlannedPercent)}`);

  // Tugas s.d. W16 dengan tanggal 8 pekan → 16 di keduanya.
  const tasks16 = [task('t1', 'Struktur', 60, 1, 8), task('t2', 'Arsitektur', 40, 9, 16)];
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks16, 12, '2026-09-01', '2026-10-27');
  const g16 = generateKurvaSData(secY, 100_000_000, '2026-09-01', '2026-10-27', out.tasks);
  check('D-15: tugas W16 + tanggal 8 pekan → 16 titik di keduanya',
    out.kurvaS.length === 16 && g16.length === 16,
    `app=${out.kurvaS.length} exp=${g16.length}`);

  // Tanpa tanggal: pekan = maxEndWeek tugas (tanpa lantai karangan).
  out = UnifiedProjectEngine.recalculateScheduleAndKurvaS(items, tasks8, 12);
  check('D-15: tanpa tanggal → pekan = akhir tugas (8)', out.kurvaS.length === 8, `weeks=${out.kurvaS.length}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) { console.log('Failures:', failures.join('; ')); process.exit(1); }
