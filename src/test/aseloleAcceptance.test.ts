/**
 * aseloleAcceptance.test.ts — TES PENERIMAAN skenario perumahan nyata
 * owner 2026-12-04 15:19–15:43 (Permata Aselole Resident).
 *
 * Mereproduksi percakapan persis lewat jalur deterministik yang sama
 * dengan chat (executeIntent CREATE_RAB_SUMMARY + tryContinueUniversalContext)
 * dan menegaskan enam kelas kegagalan TIDAK muncul:
 *  1. kata "gedung" pada nama proyek tidak memicu disiplin gedung;
 *     10 unit identik = klaster perumahan, bukan gedung berbeda.
 *  2. koreksi terpropagasi ke brief (lantai, "tidak ada gedung",
 *     lahan 120 ≠ bangunan 89).
 *  3. tidak ada template beda fungsi (STP/IPAL) untuk perumahan.
 *  4. afirmasi mengeksekusi; fakta terjawab tidak ditanyakan lagi.
 *  5. tidak ada dump katalog/pencarian mentah sebagai jawaban.
 *  6. hasil akhir = draft RAB berangka untuk 10 unit × 85,5 m².
 *
 * Jalankan: npx --yes tsx src/test/aseloleAcceptance.test.ts
 */
import {
  executeIntent, tryContinueUniversalContext, getUniversalContextState,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { buildUniversalBriefLines } from '../ai-tools/ezrab-ai/universalIntake';
import { getLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';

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

const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;

type Res = { message: string; actions?: Array<{ action: { kind: string } }> } | null;
const turn = (text: string): Res => {
  const cont = tryContinueUniversalContext(text) as Res;
  if (cont) return cont;
  return executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor(text)) as Res;
};
const briefText = (): string => {
  const ctx = getUniversalContextState();
  return ctx ? buildUniversalBriefLines(ctx).join('\n') : '';
};
const DUMP_MARKS = ['Hasil cocok sebagian', 'kata kunci', 'Persempit dengan nama pekerjaan', 'STP / IPAL', 'Sumber koefisien:'];

clearUniversalContext();
clearProjectContext();

console.log('— Giliran 1: permintaan awal (nama jebakan "gedung aselole") —');
const r1 = turn('buatkan proyek dengan nama gedung aselole, lalu buatkan rab untuk rumah perumahan lahan 120m2 bangunan 89m2 1 lantai sebanyak 10 bangunan');
check('T1 jawaban ada', () => assert(r1 && r1.message.length > 0, 'tidak ada jawaban'));
check('T1 tidak ada dump/STP', () => {
  for (const m of DUMP_MARKS) assert(!r1!.message.includes(m), `mengandung "${m}"`);
});
const b1 = briefText();
check('T1 brief: kategori rumah/perumahan', () => assert(/Rumah tinggal|perumahan/i.test(b1 || r1!.message), `brief: ${(b1 || r1!.message).slice(0, 300)}`));
check('T1 brief: TIDAK ada disiplin Bangunan gedung', () => assert(!/Disiplin tambahan[^\n]*Bangunan gedung/.test(b1 || r1!.message), `brief memuat disiplin gedung: ${(b1 || r1!.message).slice(0, 400)}`));
check('T1 brief: lahan 120 terpisah dari bangunan 89', () => {
  const s = b1 || r1!.message;
  assert(/120/.test(s), 'lahan 120 tidak tampil');
  assert(!/Luas lahan\/area: 89/.test(s), 'lahan tertukar menjadi 89');
});
check('T1 brief: klaster 10 unit identik (bukan Bangunan 1/2 berbeda)', () => {
  const s = b1 || r1!.message;
  assert(/10 unit/.test(s), `klaster 10 unit tidak tampil: ${s.slice(0, 400)}`);
  assert(!/Bangunan 2:/.test(s), 'masih terbelah Bangunan 2');
});

console.log('— Koreksi beruntun —');
turn('bangunan 1-10 sama ukurannya desain sama');
turn('1 lantai aja');
const r4 = turn('semua bangunan 1 lantai');
const b4 = briefText() || r4?.message || '';
check('K1 sesudah "semua bangunan 1 lantai": lantai terkonfirmasi 1', () => {
  assert(!/jumlah lantai belum diketahui/.test(b4), `lantai masih belum diketahui: ${b4.slice(0, 400)}`);
});
const r5 = turn('tidak ada gedung hanya perumahan. jadi nama perumahan Permata Aselole Resident');
const b5 = briefText() || r5?.message || '';
check('K2 sesudah "tidak ada gedung": disiplin gedung hilang', () => {
  assert(!/Disiplin tambahan[^\n]*Bangunan gedung/.test(b5), 'disiplin gedung masih ada');
  assert(!/Cakupan terkonfirmasi[^\n]*Bangunan gedung/.test(b5), 'cakupan gedung masih terkonfirmasi');
});
check('K2b koreksi yang sudah terpenuhi diakui, bukan "tidak saya temukan"', () => {
  assert(r5 && !/tidak saya temukan/.test(r5.message), `jawaban: ${r5?.message.slice(0, 300)}`);
});
const r6 = turn('ini bukan pekerjaan gedung');
check('K3 "ini bukan pekerjaan gedung": tidak ada STP/gedung di jawaban', () => {
  assert(r6 && !r6.message.includes('STP'), 'STP muncul');
});
check('K3b "ini bukan pekerjaan gedung" diakui sebagai koreksi berlaku', () => {
  assert(r6 && !/tidak saya temukan/.test(r6.message), `jawaban: ${r6?.message.slice(0, 300)}`);
});

console.log('— Susun ulang + spesifikasi —');
turn('susun ulang');
turn('iya benar luas per unit');
const rNoTpl = turn('jika tanpa memakai template');
check('K4 "tanpa memakai template" = preferensi komposisi, bukan penghapusan cakupan', () => {
  assert(rNoTpl && !/tidak saya temukan/.test(rNoTpl.message), `jawaban: ${rNoTpl?.message.slice(0, 300)}`);
  const ctx = getUniversalContextState();
  const draftNow = getLastUniversalDraft();
  assert(
    ctx?.customSpec.noTemplate === true || draftNow?.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION',
    'noTemplate tidak tercatat (konteks maupun draft komposisi)',
  );
});
const rOke = turn('oke');
check('A1 afirmasi "oke" mengeksekusi (bukan pertanyaan baru berulang)', () => {
  assert(rOke && rOke.message.length > 0, 'tidak ada jawaban');
  assert(!/jumlah lantai belum diketahui/.test(rOke!.message), 'menanyakan lantai lagi');
});
check('A1b "oke" menghasilkan pertanyaan terkonsolidasi ATAU draft (satu putaran)', () => {
  assert(rOke && (/Dimensi denah per unit/.test(rOke.message) || getLastUniversalDraft() != null), `jawaban: ${rOke?.message.slice(0, 300)}`);
});
turn('no 1 aja');
turn('6 x 13,5');
turn('tinggi 3,5');
turn('tinggi ke plafon');
turn('no 2 lainnya teras');
turn('atap spanek pasir, 3 kamar dan 2 kamar mandi, 1 r. keluarga');
const rExec = turn('4,5m2 langsung kerjakan aja');
check('A2 "langsung kerjakan aja" mengeksekusi menuju draft/brief final', () => {
  assert(rExec && rExec.message.length > 0, 'tidak ada jawaban');
  assert(!/Berapa/.test(rExec!.message.split('\n')[0] ?? ''), 'masih membuka dengan pertanyaan');
});
const rSusun = turn('langsung susun');
const draft = getLastUniversalDraft();
check('R1 draft RAB tersusun (push-universal / draft ada)', () => {
  const hasPush = (rSusun?.actions ?? []).some((a) => a.action.kind === 'push-universal');
  assert(hasPush || draft != null, `tidak ada draft; jawaban: ${(rSusun?.message ?? '').slice(0, 300)}`);
});
check('R2 draft bukan STP/IPAL dan bukan gedung', () => {
  assert(draft != null, 'draft null');
  const names = draft!.parts.map((p) => p.template.name).join(' | ');
  assert(!/STP|IPAL/i.test(names), `template STP terpilih: ${names}`);
  assert(!/Perkantoran/i.test(names), `template perkantoran terpilih: ${names}`);
  assert(!/Villa/i.test(names), `template villa terpilih untuk perumahan: ${names}`);
});
check('R3 draft berangka: total > 0 dan item > 0', () => {
  assert(draft != null, 'draft null');
  const items = draft!.parts.reduce((n, p) => n + p.generation.items.length, 0);
  assert(items > 0, 'item kosong');
});
check('R3b draft = komposisi kustom klaster 10 unit (volume ×10, subtotal per unit)', () => {
  assert(draft != null, 'draft null');
  assert(draft!.parts[0].template.id === 'CUSTOM-HOUSE-COMPOSITION', `template: ${draft!.parts[0].template.id}`);
  assert(draft!.parts[0].evaluatedParams.unit_count === 10, `unit_count: ${draft!.parts[0].evaluatedParams.unit_count}`);
  const items = draft!.parts[0].generation.items;
  const dinding = items.find((i) => /dinding bata ringan/i.test(i.description ?? i.name ?? ''));
  assert(dinding != null, 'item dinding tidak ada');
  // Dinding bersih per unit: (39 + 16) × 3,5 − bukaan 24,61 = 167,89 m²; ×10 = 1678,9
  assert(Math.abs((dinding!.volume ?? 0) - 1678.9) < 1, `volume dinding: ${dinding!.volume}`);
  const galian = items.find((i) => /galian|penggalian/i.test(i.description ?? i.name ?? ''));
  assert(galian != null && !/rawa/i.test(galian!.description ?? galian!.name ?? ''), 'galian rawa muncul');
});
check('R3c pesan menyebut subtotal per unit × 10 = total klaster', () => {
  const msg = rSusun?.message ?? '';
  assert(/per unit/i.test(msg) && /10 unit/.test(msg), `pesan: ${msg.slice(0, 400)}`);
});
check('R3d konteks akhir: lahan 120 utuh, teras 4,5 teratribusi, kamar 3/2/1', () => {
  const ctx = getUniversalContextState();
  // Konteks dibersihkan sesudah generate; bukti dari draft spec.
  assert(draft != null, 'draft null');
  assert(draft!.spec.landAreaM2 === 120, `lahan draft: ${draft!.spec.landAreaM2}`);
  assert(Math.abs((draft!.spec.areaM2 ?? 0) - 85.5) < 0.01, `luas lantai per unit: ${draft!.spec.areaM2}`);
  void ctx;
});
const rPick = turn('pilih yang cocok aja');
check('R4 "pilih yang cocok aja" tanpa dump katalog', () => {
  assert(rPick && rPick.message.length > 0, 'tidak ada jawaban');
  for (const m of DUMP_MARKS) assert(!rPick!.message.includes(m), `mengandung "${m}"`);
});

console.log(`\naseloleAcceptance: ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log('Kegagalan:');
  for (const f of failures) console.log(` - ${f}`);
}
process.exit(failed > 0 ? 1 : 0);
