/**
 * Regresi CACAT C (2026-12-02) — finalisasi DED diam: klik
 * "Finalize & Save" tidak menavigasi, tidak memberi toast, dan item
 * valid tidak tergabung (bukti live Preview apd46dhl2: 47 item,
 * 1 valid berharga, 43 BLOCKED, 3 tanpa harga).
 *
 * Suite ini memaku perilaku perbaikan:
 * (a) finalisasi dengan mayoritas item BLOCKED tetap menggabungkan
 *     item valid berharga (parsial diungkap, item tertahan tidak
 *     pernah masuk sebagai Rp0);
 * (b) finalisasi tanpa item valid sama sekali DITOLAK dengan alasan
 *     terstruktur (rincian terblokir/tanpa harga/gagal petakan) —
 *     bukan diam, bukan sukses semu;
 * (c) penjaga in-flight: klik kedua saat finalisasi berjalan
 *     ditolak dengan umpan balik terlihat dan ref ter-reset di
 *     finally (klik sesudah selesai tidak tertelan);
 * (d) penjaga kewajaran luas: lantai 15.000 m² klaim model tertahan
 *     REJECTED beralasan terbuka, koreksi pengguna (USER_INPUT)
 *     tetap dihormati, gedung besar yang skalanya konsisten tidak
 *     dihukum rasio;
 * (e) tidak ada jalur diam di kedua result view + handler induk:
 *     tombol tidak disabled oleh gerbang, sukses menavigasi,
 *     penolakan ber-toast + digeser ke pandangan.
 *
 * Gaya plain-tsx: `npx tsx src/test/dedFinalizePartialMerge.test.ts`
 */
import { strict as assert } from 'assert';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  validateDedFinalizeBatch,
  validateFullAiFinalizeBatch,
  decideDedFinalizeMerge,
  resolveFinalizeSpreadsheetTarget,
} from '../ai-tools/ded-ai-estimate/dedFinalizeValidation';
import {
  executeDedPassAttempt,
  decideCalculableGate,
} from '../ai-tools/ded-ai-estimate/service';
import { DedAiCalculator, areaScaleVerdict } from '../ai-tools/ded-ai-estimate/calculator';
import {
  authorizeChatAiMutation,
  CHAT_AI_ADMIN_ONLY_MESSAGE,
} from '../ai-tools/ezrab-ai/mutationInventory';
import type { DedAiItem } from '../ai-tools/ded-ai-estimate/types';
import type { FullAiItem } from '../ai-tools/ded-full-ai/types';

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e: any) {
    failed += 1;
    console.log(`  FAIL ${name}: ${e?.message ?? e}`);
  }
}
const here = dirname(fileURLToPath(import.meta.url));
const srcOf = (rel: string) => readFileSync(join(here, rel), 'utf8');

const mkDed = (over: Partial<DedAiItem>): DedAiItem =>
  ({
    id: 'ded-1',
    name: 'Pekerjaan A',
    category: 'Lain-lain',
    units: 'm3',
    quantity: 10,
    quantitySource: 'DED_EXPLICIT',
    unitPrice: 100000,
    priceSource: 'AI_ESTIMATE',
    subtotal: null,
    sourcePages: [1],
    provenance: [],
    stage: 'PARSE',
    ...over,
  } as DedAiItem);

const mkFullAi = (
  over: Partial<FullAiItem> & { quantity?: Partial<FullAiItem['quantity']>; price?: Partial<FullAiItem['price']> },
): FullAiItem => {
  const { quantity, price, ...rest } = over as any;
  return {
    id: 'fullai-1',
    no: 1,
    wbsCode: 'BGN-01',
    wbsGroup: 'Pekerjaan Persiapan',
    name: 'Pekerjaan A',
    category: 'Lain-lain',
    quantity: { value: 10, unit: 'm3', formula: '10 × 1 × 1', provenance: 'EXPLICIT', confidence: 'HIGH', ...quantity },
    price: { unitPrice: 100000, unit: 'm3', source: 'AI_ESTIMATE', ...price },
    subtotal: 1000000,
    subtotalVerified: true,
    status: 'READY',
    exclusionReason: null,
    ...rest,
  } as FullAiItem;
};

/** Finalisasi item fixture lewat kalkulator kanonis (stage/subtotal nyata). */
const finalized = (items: DedAiItem[]): DedAiItem[] => DedAiCalculator.finalizeItems(items);

// -------------------------------------------- (a) gabung parsial jujur
console.log('== (a) Mayoritas BLOCKED: item valid tetap digabung (parsial jujur) ==');

check('a.1 pola live 1 valid + 43 terblokir + 3 tanpa harga → MERGE parsial 1 item', () => {
  const valid = mkDed({
    id: 'valid-1', name: 'Penulangan untuk Plat Lantai & Pelat Tangga',
    units: 'kg', quantity: 120, unitPrice: 18000, priceSource: 'AI_ESTIMATE',
  });
  const blocked = Array.from({ length: 43 }, (_, i) =>
    mkDed({ id: `blocked-${i}`, name: `Pekerjaan terblokir ${i}`, quantity: null, quantitySource: 'UNRESOLVED' }));
  const noPrice = Array.from({ length: 3 }, (_, i) =>
    mkDed({ id: `noprice-${i}`, name: `Pekerjaan tanpa harga ${i}`, quantity: 5, unitPrice: null, priceSource: 'UNRESOLVED' }));
  const items = finalized([valid, ...blocked, ...noPrice]);
  const v = validateDedFinalizeBatch(items, 'DATABASE');
  const d = decideDedFinalizeMerge(v);
  assert.equal(d.action, 'MERGE', 'keputusan MERGE (item valid tidak ikut tertahan)');
  assert.equal(d.mergeCount, 1, 'tepat 1 baris digabung');
  assert.equal(d.partial, true, 'penggabungan ditandai PARSIAL');
  assert.equal(d.heldBlockedCount, 43, '43 item terblokir dilaporkan');
  assert.equal(d.heldNoPriceCount, 3, '3 item tanpa harga dilaporkan');
  assert.equal(d.heldMappingFailedCount, 0, 'tidak ada kegagalan pemetaan');
  assert.equal(v.mapped.length, 1, 'mapped hanya item valid');
  assert.ok(v.mapped[0].unitPrice > 0 && v.mapped[0].volume > 0, 'baris tergabung berharga nyata (bukan Rp0)');
  assert.ok(v.mapped.every((r) => r.unitPrice > 0), 'tidak ada baris Rp0 dari item tertahan');
});

check('a.2 satu item savable gagal petakan tidak membatalkan item valid lain', () => {
  const good = mkDed({ id: 'good', name: 'Pekerjaan baik', quantity: 4, unitPrice: 50000 });
  // UNRESOLVED-berharga: savable menurut saringan, mapper menolaknya.
  const poisoned = mkDed({
    id: 'poison', name: 'Pekerjaan sumber tak terpetakan', units: 'm2',
    quantity: 2, unitPrice: 50000, priceSource: 'UNRESOLVED',
  });
  const v = validateDedFinalizeBatch(finalized([good, poisoned]), 'FULL_AI');
  const d = decideDedFinalizeMerge(v);
  assert.equal(v.ok, false, 'ok ketat W4 tetap false (batch tidak sempurna)');
  assert.equal(d.action, 'MERGE', 'item valid tetap digabung (bukan all-or-nothing)');
  assert.equal(d.mergeCount, 1, '1 baris digabung');
  assert.equal(d.heldMappingFailedCount, 1, '1 item gagal petakan dilaporkan tertahan');
  assert.equal(v.failures[0].itemId, 'poison', 'kegagalan menyebut itemnya');
  assert.ok(/UNRESOLVED/.test(v.failures[0].reason), 'alasan kegagalan spesifik');
});

check('a.3 batch sempurna → MERGE penuh (partial=false)', () => {
  const items = finalized([
    mkDed({ id: 'x1', quantity: 2, unitPrice: 10000 }),
    mkDed({ id: 'x2', quantity: 3, unitPrice: 20000 }),
  ]);
  const d = decideDedFinalizeMerge(validateDedFinalizeBatch(items, 'FULL_AI'));
  assert.equal(d.action, 'MERGE');
  assert.equal(d.mergeCount, 2);
  assert.equal(d.partial, false, 'tanpa item tertahan = bukan parsial');
  assert.equal(d.heldTotalCount, 0);
});

check('a.4 Full AI: mayoritas belum siap → item READY tetap digabung parsial', () => {
  const items = [
    mkFullAi({ id: 'f-ready', name: 'Item siap' }),
    mkFullAi({ id: 'f-unresolved', name: 'Item belum teresolusi', status: 'UNRESOLVED', subtotal: null, price: { unitPrice: null } }),
    mkFullAi({ id: 'f-noprice', name: 'Item tanpa harga', subtotal: null, price: { unitPrice: null } }),
  ];
  const v = validateFullAiFinalizeBatch(items, 'FULL_AI');
  const d = decideDedFinalizeMerge(v);
  assert.equal(d.action, 'MERGE');
  assert.equal(d.mergeCount, 1);
  assert.equal(d.partial, true);
  assert.equal(d.heldNoPriceCount, 2, 'kedua item tertahan beralasan tanpa harga');
});

// --------------------------------------- (b) tanpa item valid: tolak beralasan
console.log('== (b) Tanpa item valid: penolakan beralasan (bukan diam) ==');

check('b.1 semua terblokir/tanpa harga → REFUSE NO_SAVABLE + rincian', () => {
  const items = finalized([
    mkDed({ id: 'b1', quantity: null, quantitySource: 'UNRESOLVED' }),
    mkDed({ id: 'b2', quantity: 5, unitPrice: null, priceSource: 'UNRESOLVED' }),
  ]);
  const v = validateDedFinalizeBatch(items, 'DATABASE');
  const d = decideDedFinalizeMerge(v);
  assert.equal(d.action, 'REFUSE');
  assert.equal(d.refuseReason, 'NO_SAVABLE');
  assert.equal(d.mergeCount, 0, 'tidak ada yang digabung');
  assert.equal(v.canMerge, false);
  assert.equal(d.heldBlockedCount, 1, 'rincian terblokir disebut');
  assert.equal(d.heldNoPriceCount, 1, 'rincian tanpa harga disebut');
});

check('b.2 savable ada tetapi semua gagal petakan → REFUSE ALL_MAPPING_FAILED', () => {
  const items = finalized([
    mkDed({ id: 'p1', units: 'm2', quantity: 2, unitPrice: 50000, priceSource: 'UNRESOLVED' }),
  ]);
  const v = validateDedFinalizeBatch(items, 'FULL_AI');
  const d = decideDedFinalizeMerge(v);
  assert.equal(d.action, 'REFUSE');
  assert.equal(d.refuseReason, 'ALL_MAPPING_FAILED');
  assert.equal(v.failures.length, 1, 'alasan per item tersedia untuk pesan penolakan');
});

check('b.3 handler induk: penolakan ber-toast + pesan rincian; sukses parsial diungkap', () => {
  const view = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  assert.ok(view.includes('decideDedFinalizeMerge(validation)'), 'kedua handler memakai keputusan gabung kanonis');
  assert.ok((view.match(/decision\.action === 'REFUSE'/g) ?? []).length === 2, 'kedua handler menangani REFUSE eksplisit');
  assert.ok((view.match(/finalize_refuse_title/g) ?? []).length >= 4, 'penolakan diterbitkan sebagai notifikasi global');
  assert.ok(view.includes('heldBreakdownText(decision)'), 'pesan menyebut rincian tertahan');
  assert.ok(view.includes('finalize_partial_a'), 'penggabungan parsial diungkap sebagai parsial');
  assert.ok(view.includes('finalize_none_detail_a'), 'penolakan tanpa item valid menyebut rincian');
});

// ------------------------------------------------- (c) penjaga in-flight
console.log('== (c) Penjaga in-flight: klik kedua berumpan balik, ref ter-reset ==');

const stdView = srcOf('../ai-tools/ded-ai-estimate/DedAiResultView.tsx');
const fullView = srcOf('../ai-tools/ded-full-ai/FullAiResultView.tsx');

check('c.1 standar: klik saat in-flight/sudah final mendapat pesan (bukan return diam)', () => {
  assert.ok(!stdView.includes('if (finalizing || finalized || finalizeInFlightRef.current) return;'),
    'return diam lama sudah hilang');
  assert.ok(stdView.includes("t('ai.ded.result.finalize_inflight')"), 'klik saat berjalan diberi tahu');
  assert.ok(stdView.includes("t('ai.ded.result.finalize_already')"), 'klik sesudah final diberi tahu');
  assert.ok(stdView.includes('finalizeInFlightRef.current = true;'), 'ref dipasang sebelum onFinalize');
  const finIdx = stdView.indexOf('finally {');
  assert.ok(finIdx >= 0 && stdView.slice(finIdx, finIdx + 200).includes('finalizeInFlightRef.current = false;'),
    'ref dilepas di finally (klik sesudah selesai tidak tertelan)');
});

check('c.2 standar: tombol tidak disabled oleh gerbang (klik terkunci menjelaskan)', () => {
  assert.ok(stdView.includes('disabled={finalizing || finalized}'), 'disabled hanya saat berjalan/sudah final');
  assert.ok(!stdView.includes('calculableCount === 0 || !gateComplete}\n                onClick={handleFinalize}'),
    'disabled lama berbasis gerbang sudah hilang');
  assert.ok(stdView.includes('aria-disabled={!gateComplete || calculableCount === 0}'),
    'keadaan terkunci tetap dinyatakan aksesibel');
  assert.ok(stdView.includes('showFinalizeRefusal('), 'penolakan pra-handler berumpan balik');
  assert.ok(stdView.includes("'dedai-review-gate',") && stdView.includes('scrollFinalizeFeedbackIntoView(scrollTargetId)'),
    'klik terkunci menggeser ke daftar tinjau');
  assert.ok(stdView.includes('id="dedai-review-gate"'), 'panel gerbang punya target geser');
});

check('c.3 standar: sukses menavigasi ke spreadsheet (paritas D-05), gagal tidak', () => {
  const hIdx = stdView.indexOf('const handleFinalize = async ()');
  assert.ok(hIdx >= 0, 'handleFinalize ditemukan');
  const seg = stdView.slice(hIdx, hIdx + 4500);
  const okIdx = seg.indexOf('if (res.ok) {');
  assert.ok(okIdx >= 0, 'cabang res.ok ditemukan');
  const okSeg = seg.slice(okIdx, okIdx + 1100);
  // Sisa 4a: navigasi terjadwal membawa proyek tujuan finalisasi.
  assert.ok(okSeg.includes('window.setTimeout(() => { onOpenSpreadsheet(targetProjectId); }, 2000)'),
    'navigasi terjadwal 2 detik sesudah sukses');
  assert.ok(!seg.slice(0, okIdx).includes('onOpenSpreadsheet('),
    'tidak ada navigasi sebelum cabang sukses');
});

check('c.4 Full AI: klik terkonfirmasi/in-flight/terkunci berumpan balik', () => {
  assert.ok(!fullView.includes('if (confirmed || finalizeInFlight.current) return;'),
    'return diam lama sudah hilang');
  assert.ok(fullView.includes("showToast(t('ai.ded.result.finalize_inflight'), false)"),
    'klik saat berjalan diberi toast');
  assert.ok(fullView.includes('explainFinalizeLocked()'), 'klik terkunci menjelaskan + menggeser ke gerbang');
  assert.ok(fullView.includes('disabled={finalizing || confirmed}'), 'disabled hanya berjalan/terkonfirmasi');
  assert.ok(fullView.includes('onFinalize(items)'), 'seluruh item diteruskan agar rincian tertahan jujur');
});

// ------------------------------------------ (d) kewajaran luas 15.000 m²
console.log('== (d) Penjaga kewajaran luas (lantai 15.000 m²) ==');

check('d.1 lantai 15.000 m² klaim model di batch rumah → REJECTED beralasan terbuka', () => {
  const peers = [
    mkDed({ id: 'a1', name: 'Pasang keramik lantai', units: 'm2', quantity: 120, unitPrice: 150000 }),
    mkDed({ id: 'a2', name: 'Pekerjaan plafon', units: 'm2', quantity: 110, unitPrice: 90000 }),
    mkDed({ id: 'a3', name: 'Pengecatan dinding', units: 'm2', quantity: 240, unitPrice: 40000 }),
    mkDed({ id: 'a4', name: 'Pekerjaan atap', units: 'm2', quantity: 150, unitPrice: 200000 }),
  ];
  const absurd = mkDed({
    id: 'absurd', name: 'Pekerjaan lantai', units: 'm2',
    quantity: 15000, quantitySource: 'DED_EXPLICIT', unitPrice: 150000,
  });
  const out = finalized([...peers, absurd]);
  const held = out.find((i) => i.id === 'absurd')!;
  assert.equal(held.stage, 'REJECTED', 'item 15.000 m² tertahan');
  assert.equal(held.subtotal, null, 'tidak masuk total');
  assert.ok(/tidak wajar|melebihi batas kewajaran/.test(held.quantityNote ?? ''),
    'alasan kewajaran terbuka di quantityNote');
  assert.ok(/koreksi kuantitasnya manual/.test(held.quantityNote ?? ''),
    'alasan menyebut jalan koreksi manual');
  const v = validateDedFinalizeBatch(out, 'DATABASE');
  assert.ok(!v.mapped.some((r) => r.volume === 15000), 'item absurd tidak pernah lolos berharga ke RAB');
  assert.equal(v.mapped.length, 4, 'item wajar lain tetap bisa digabung');
});

check('d.2 15.000 m² tanpa item pembanding → backstop batas kewajaran menahan', () => {
  const out = finalized([
    mkDed({ id: 'solo', name: 'Pekerjaan lantai', units: 'm2', quantity: 15000, unitPrice: 150000 }),
  ]);
  assert.equal(out[0].stage, 'REJECTED');
  assert.ok(/melebihi batas kewajaran/.test(out[0].quantityNote ?? ''));
});

check('d.3 koreksi pengguna 15.000 m² (USER_INPUT) dihormati — tidak ditahan penjaga klaim', () => {
  const out = finalized([
    mkDed({ id: 'user', name: 'Pekerjaan lantai gudang', units: 'm2', quantity: 15000, quantitySource: 'USER_INPUT', unitPrice: 150000 }),
  ]);
  assert.equal(out[0].stage, 'CALCULATED', 'angka pengguna sendiri lolos');
  assert.ok((out[0].subtotal ?? 0) > 0);
});

check('d.4 gedung besar berskala konsisten tidak dihukum rasio', () => {
  const big = [8000, 8500, 9000, 9500].map((q, i) =>
    mkDed({ id: `big-${i}`, name: `Pekerjaan luas gedung ${i}`, units: 'm2', quantity: q, unitPrice: 100000 }));
  const out = finalized(big);
  assert.ok(out.every((i) => i.stage === 'CALCULATED'), 'semua item gedung besar lolos');
});

check('d.5 areaScaleVerdict: satuan non-luas & kuantitas kecil tidak disentuh', () => {
  assert.equal(areaScaleVerdict({ quantity: 999999, units: 'm3', quantitySource: 'DED_EXPLICIT', name: 'Beton' }, 100).ok, true,
    'volume di luar lingkup penjaga luas');
  assert.equal(areaScaleVerdict({ quantity: 36, units: 'm2', quantitySource: 'DED_EXPLICIT', name: 'Lantai' }, 100).ok, true,
    'luas rumah wajar lolos');
});

// ------------------------------------- (e) keselarasan status UI vs savable
console.log('== (e) Status layar selaras finalisasi ==');

check('e.1 getItemStatus: REJECTED = terblokir, subtotal kosong = tanpa harga', () => {
  const gIdx = stdView.indexOf('export function getItemStatus');
  assert.ok(gIdx >= 0);
  const seg = stdView.slice(gIdx, gIdx + 1400);
  assert.ok(seg.includes("it.stage === 'REJECTED'"), 'stage REJECTED tampil terblokir');
  assert.ok(seg.includes('it.subtotal == null'), 'subtotal kosong tampil tanpa harga');
});

check('e.2 item REJECTED berharga tidak savable (layar & handler sepakat)', () => {
  const items = finalized([
    mkDed({ id: 'rej', name: 'Item kuantitas unresolved', quantity: 10, quantitySource: 'UNRESOLVED', unitPrice: 50000 }),
  ]);
  assert.equal(items[0].stage, 'REJECTED');
  const v = validateDedFinalizeBatch(items, 'FULL_AI');
  assert.equal(v.savable.length, 0, 'tidak savable');
  assert.equal(decideDedFinalizeMerge(v).action, 'REFUSE');
});

// ------------------ (f) gerbang origin: demo non-Admin bisa finalisasi
console.log('== (f) Origin UI: peran demo non-Admin mencapai merge + navigasi ==');

check('f.1 pola live Push #18 (1 valid + 62 terblokir + 6 tanpa harga): gerbang origin ui lolos untuk demo non-Admin → MERGE parsial 1 item', () => {
  // Peran demo "Tamu" tanpa sesi PIN: writesEnabled=false. Sebelum
  // koreksi scoping 2026-12-02 gerbang Chat AI menolak di sini
  // dengan kalimat owner dan merge+navigasi tak pernah tercapai.
  const gate = authorizeChatAiMutation('DED_FINALIZE', false, 'ui');
  assert.equal(gate.ok, true, 'origin ui (klik menu DED) tidak dicegat gerbang Chat AI');
  const valid = mkDed({
    id: 'valid-live', name: 'Pekerjaan valid live', units: 'm3',
    quantity: 8, unitPrice: 950000, priceSource: 'AI_ESTIMATE',
  });
  const blocked = Array.from({ length: 62 }, (_, i) =>
    mkDed({ id: `blk-${i}`, name: `Pekerjaan terblokir ${i}`, quantity: null, quantitySource: 'UNRESOLVED' }));
  const noPrice = Array.from({ length: 6 }, (_, i) =>
    mkDed({ id: `np-${i}`, name: `Pekerjaan tanpa harga ${i}`, quantity: 3, unitPrice: null, priceSource: 'UNRESOLVED' }));
  const d = decideDedFinalizeMerge(validateDedFinalizeBatch(finalized([valid, ...blocked, ...noPrice]), 'FULL_AI'));
  assert.equal(d.action, 'MERGE', 'keputusan gabung tercapai sesudah gerbang');
  assert.equal(d.mergeCount, 1, '1 item valid digabung');
  assert.equal(d.partial, true, 'penggabungan parsial diungkap');
  assert.equal(d.heldBlockedCount, 62, '62 terblokir dilaporkan');
  assert.equal(d.heldNoPriceCount, 6, '6 tanpa harga dilaporkan');
});

check('f.2 Full AI: gerbang origin ui lolos untuk demo non-Admin → MERGE parsial', () => {
  const gate = authorizeChatAiMutation('DED_FINALIZE_FULL_AI', false, 'ui');
  assert.equal(gate.ok, true, 'origin ui Full AI tidak dicegat');
  const items = [
    mkFullAi({ id: 'fa-ready', name: 'Item siap Full AI' }),
    mkFullAi({ id: 'fa-noprice', name: 'Item tanpa harga Full AI', subtotal: null, price: { unitPrice: null } }),
  ];
  const d = decideDedFinalizeMerge(validateFullAiFinalizeBatch(items, 'FULL_AI'));
  assert.equal(d.action, 'MERGE');
  assert.equal(d.mergeCount, 1);
  assert.equal(d.partial, true);
});

check('f.3 origin chat-ai pada kunci finalize tetap ditolak kalimat owner; kunci tak dikenal fail-closed di kedua origin', () => {
  const chatGate = authorizeChatAiMutation('DED_FINALIZE', false, 'chat-ai');
  assert.equal(chatGate.ok, false, 'jalur chat tetap tergate Admin');
  assert.equal(!chatGate.ok && chatGate.message, CHAT_AI_ADMIN_ONLY_MESSAGE, 'kalimat owner persis');
  assert.equal(authorizeChatAiMutation('DED_FINALIZE_FULL_AI', false).ok, false, 'default origin = chat-ai');
  assert.equal(authorizeChatAiMutation('KUNCI_ASING', false, 'ui').ok, false, 'kunci asing origin ui ditolak');
  assert.equal(authorizeChatAiMutation('REVISION_ACTIVATE', false, 'ui').ok, false, 'gerbang permukaan chat tidak dilonggarkan origin ui');
});

check('f.4 handler menu DED meneruskan origin ui; permukaan chat tidak memakai kunci finalize', () => {
  const dedView = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  assert.ok(dedView.includes("authorizeChatAiMutation('DED_FINALIZE', resolveChatWritesEnabled({"),
    'handler standar meneruskan resolusi peran efektif + origin ui');
  assert.ok(dedView.includes("authorizeChatAiMutation('DED_FINALIZE_FULL_AI', resolveChatWritesEnabled({"),
    'handler Full AI meneruskan resolusi peran efektif + origin ui');
  assert.equal((dedView.match(/hasPinDemoSession: activeRole !== null/g) ?? []).length, 2,
    'kedua handler DED membedakan sesi PIN dari Tamu demo/test');
  assert.equal((dedView.match(/hasRealAuthSession: supabaseSession !== null/g) ?? []).length, 2,
    'kedua handler DED meneruskan keadaan sesi auth nyata');
  assert.ok(!dedView.includes('aturan owner §4.2 mutlak'),
    'klaim cakupan lama (§4.2 mutlak untuk finalisasi menu DED) sudah dikoreksi');
  const chatView = srcOf('../ai-tools/ezrab-ai/view.tsx');
  const registry = srcOf('../ai-tools/ezrab-ai/actionRegistry.ts');
  assert.ok(!chatView.includes("'DED_FINALIZE'") && !chatView.includes("'DED_FINALIZE_FULL_AI'"),
    'permukaan chat tidak memfinalisasi DED lewat kunci finalize');
  assert.ok(!registry.includes("'DED_FINALIZE'") && !registry.includes("'DED_FINALIZE_FULL_AI'"),
    'registry perintah langsung tidak memakai kunci finalize');
  assert.ok(chatView.includes('authorizeChatAiMutation(key, resolveChatWritesEnabled({'),
    'gerbang push chat memakai resolusi peran efektif yang sama');
  assert.ok(!chatView.includes("}), 'ui')"),
    'gerbang push chat tidak meneruskan origin ui');
  // Navigasi sesudah sukses tetap terikat res.ok (keputusan navigasi
  // Push #18): standar c.3 + Full AI D-05.
  assert.ok(fullView.includes('onOpenSpreadsheet'), 'Full AI: navigasi spreadsheet sesudah sukses tersedia');
});

check('f.5 sesudah gerbang origin ui tidak ada gerbang kapabilitas kedua di jalur handler', () => {
  const dedView = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  const hIdx = dedView.indexOf('const handleFinalize = async');
  const seg = dedView.slice(hIdx, dedView.indexOf('const handleOpenSpreadsheet', hIdx));
  assert.ok(seg.includes('validateDedFinalizeBatch(items'), 'validasi berjalan sesudah gerbang');
  assert.ok(seg.includes('bulkAddRabItems(mappedInputs, projectId, { finalizationKey })'), 'merge store tercapai');
  assert.ok(seg.includes('appendMutationAuditRecord({'), 'audit mutation-log tetap ditulis');
  assert.equal((seg.match(/authorizeChatAiMutation/g) ?? []).length, 1, 'tepat satu konsultasi otorisasi di handler standar');
  const fIdx = dedView.indexOf('const handleFullAiFinalize = async');
  const fSeg = dedView.slice(fIdx, dedView.indexOf('// ---- Kerangka halaman', fIdx));
  assert.equal((fSeg.match(/authorizeChatAiMutation/g) ?? []).length, 1, 'tepat satu konsultasi otorisasi di handler Full AI');
  assert.ok(fSeg.includes('bulkAddRabItems(mappedInputs, projectId, { finalizationKey })'), 'merge Full AI tercapai');
});

/* ================= Sisa 4a: navigasi ke proyek tujuan finalisasi ================= */

check('S4-NAV-01 id eksplisit finalisasi menang atas target sesi basi (Gambar_Kerja vs Villa)', () => {
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ explicitProjectId: 'PRJ-GAMBAR-KERJA', finalizeTargetProjectId: null, sessionTargetProjectId: 'PRJ-VILLA' }),
    'PRJ-GAMBAR-KERJA',
  );
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ explicitProjectId: '', finalizeTargetProjectId: 'PRJ-GAMBAR-KERJA', sessionTargetProjectId: 'PRJ-VILLA' }),
    'PRJ-GAMBAR-KERJA',
    'string kosong bukan target',
  );
});

check('S4-NAV-02 fallback ref (timer) lalu sesi (remount); tanpa finalisasi → null (perilaku lama)', () => {
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ explicitProjectId: null, finalizeTargetProjectId: 'PRJ-GAMBAR-KERJA', sessionTargetProjectId: 'PRJ-VILLA' }),
    'PRJ-GAMBAR-KERJA',
  );
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ sessionTargetProjectId: 'PRJ-GAMBAR-KERJA' }),
    'PRJ-GAMBAR-KERJA',
  );
  assert.equal(resolveFinalizeSpreadsheetTarget({}), null);
  assert.equal(resolveFinalizeSpreadsheetTarget({ explicitProjectId: null, finalizeTargetProjectId: null, sessionTargetProjectId: null }), null);
});

check('S4-NAV-03 wiring: result view meneruskan projectId, induk menjadikan target aktif sebelum navigasi', () => {
  const resultView = srcOf('../ai-tools/ded-ai-estimate/DedAiResultView.tsx');
  assert.ok(resultView.includes('onOpenSpreadsheet(targetProjectId)'), 'timer navigasi membawa projectId tujuan');
  assert.ok(resultView.includes('setFinalizedProjectId(res.projectId)'), 'tujuan finalisasi dicatat dari hasil onFinalize');
  assert.ok(resultView.includes('onOpenSpreadsheet(finalizedProjectId ?? undefined)'), 'tombol manual membawa projectId tujuan');
  assert.ok(resultView.includes('projectId?: string; projectName?: string'), 'kontrak onFinalize membawa proyek tujuan');
  const dedView = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  assert.ok(dedView.includes('resolveFinalizeSpreadsheetTarget({'), 'handler induk menyelesaikan target eksplisit');
  const navIdx = dedView.indexOf('const handleOpenSpreadsheet');
  const navSeg = dedView.slice(navIdx, navIdx + 3200);
  assert.ok(navSeg.includes('setCurrentProjectId(targetProjectId)'), 'proyek tujuan dijadikan aktif');
  assert.ok(
    navSeg.indexOf('setCurrentProjectId(targetProjectId)') < navSeg.indexOf("onNavigateToTab('rab-estimasi', targetProjectId"),
    'set aktif SEBELUM berpindah menu',
  );
  assert.equal((dedView.match(/finalizeTargetProjectIdRef\.current = projectId/g) ?? []).length, 2, 'kedua handler finalisasi mencatat target');
  assert.ok(dedView.includes('return { ok: true, message: dupMessage, projectId, projectName }'), 'jalur duplikat mengembalikan proyek tujuan');
});

/* ================= Ronde 5: navigasi membawa target ke route =================
 * Cacat live Push #21 (2026-12-03): resolver ronde 4 benar, tetapi
 * navigasi tidak membawa target ke route. URL otoritas konteks proyek
 * (WorkspaceView): onNavigateToTab DED membuang argumen proyek,
 * setActiveMenu menulis route proyek ambient, lalu efek sinkronisasi
 * route membatalkan setCurrentProjectId(target). Merge benar ke
 * "Gambar_Kerja" (PRJ-202612-C3WJ), tombol membuka spreadsheet
 * proyek ambient kosong (PRJ-202612-73NV). */

check('S5-NAV-04 target finalisasi (proyek baru dibuat finalisasi) menang atas ambient sesi', () => {
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ explicitProjectId: 'PRJ-202612-C3WJ', finalizeTargetProjectId: null, sessionTargetProjectId: 'PRJ-202612-73NV' }),
    'PRJ-202612-C3WJ',
    'target eksplisit hasil finalisasi (proyek baru) menang atas ambient',
  );
  assert.equal(
    resolveFinalizeSpreadsheetTarget({ explicitProjectId: undefined, finalizeTargetProjectId: 'PRJ-202612-C3WJ', sessionTargetProjectId: 'PRJ-202612-73NV' }),
    'PRJ-202612-C3WJ',
    'target ref finalisasi menang atas ambient sesi',
  );
});

check('S5-NAV-05 wiring route: navigasi DED membawa projectId tujuan sampai setActiveMenu', () => {
  const dedView = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  assert.ok(
    dedView.includes('onNavigateToTab?: (tab: string, projectId?: string | null) => void'),
    'kontrak onNavigateToTab membawa projectId',
  );
  assert.ok(
    dedView.includes("onNavigateToTab('rab-estimasi', targetProjectId ?? undefined)"),
    'handler navigasi meneruskan target teresolusi ke route',
  );
  const workspace = srcOf('../components/dashboard/WorkspaceView.tsx');
  const mountIdx = workspace.indexOf('<DedAiEstimateView');
  assert.ok(mountIdx >= 0, 'mount DedAiEstimateView ditemukan');
  const mountSeg = workspace.slice(mountIdx, mountIdx + 200);
  assert.ok(
    mountSeg.includes('onNavigateToTab={(tab, projId) => setActiveMenu(tab, projId)}'),
    'WorkspaceView meneruskan projId DED ke setActiveMenu (route ditulis proyek tujuan)',
  );
  assert.ok(
    !mountSeg.includes('onNavigateToTab={(tab) => setActiveMenu(tab)}'),
    'mount DED tidak lagi membuang argumen proyek (akar cacat live Push #21)',
  );
});

check('S5-NAV-06 target tak teresolusi sesudah finalisasi → jujur, bukan spreadsheet ambient', () => {
  const dedView = srcOf('../ai-tools/ded-ai-estimate/view.tsx');
  const navIdx = dedView.indexOf('const handleOpenSpreadsheet');
  const navSeg = dedView.slice(navIdx, navIdx + 3200);
  assert.ok(navSeg.includes("t('ai.ded.view.nav_target_missing')"), 'target tercatat tapi proyek hilang → pesan jujur');
  assert.ok(navSeg.includes('!projects.some((p) => p.id === targetProjectId)'), 'keberadaan proyek tujuan diperiksa');
  assert.ok(navSeg.includes('!targetProjectId && finalized'), 'finalisasi tanpa target teresolusi dikenali');
  assert.ok(navSeg.includes("t('ai.ded.view.nav_target_unknown')"), 'target tak diketahui → pesan jujur');
  const navCallIdx = navSeg.indexOf("onNavigateToTab('rab-estimasi', targetProjectId");
  assert.ok(navSeg.indexOf('nav_target_missing') < navCallIdx, 'guard proyek-hilang sebelum navigasi');
  assert.ok(navSeg.indexOf('nav_target_unknown') < navCallIdx, 'guard target-tak-diketahui sebelum navigasi');
  const dict = srcOf('../i18n/dictionaries.ts');
  assert.equal((dict.match(/nav_target_title:/g) ?? []).length, 4, 'kunci nav_target_title ada di 4 locale');
  assert.equal((dict.match(/nav_target_missing:/g) ?? []).length, 4, 'kunci nav_target_missing ada di 4 locale');
  assert.equal((dict.match(/nav_target_unknown:/g) ?? []).length, 4, 'kunci nav_target_unknown ada di 4 locale');
});

/* ================= Sisa 4b: retry provider transient + klasifikasi gerbang ================= */

async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (e: any) {
    failed += 1;
    console.log(`  FAIL ${name}: ${e?.message ?? e}`);
  }
}

const providerFail = (retryable: boolean) =>
  ({ success: false, errorCode: 'MODEL_TIMEOUT', stage: 'analyze:http', message: 'Permintaan ke AI melewati batas waktu.', retryable }) as any;
const providerOk = () =>
  ({ success: true, content: '', structured: { workItems: [{ name: 'Pekerjaan A' }] }, requestId: 'req-1', provider: 'p', model: 'm', usage: null }) as any;

async function runSisa4b(): Promise<void> {
  await checkAsync('S4-PASS-01 provider transient gagal sekali → retry otomatis terklasifikasi benar, item dari percobaan final', async () => {
    let calls = 0;
    let retryNotified = 0;
    const exec = await executeDedPassAttempt(
      async () => {
        calls += 1;
        return calls === 1 ? providerFail(true) : providerOk();
      },
      () => { retryNotified += 1; },
    );
    assert.equal(calls, 2, 'satu percobaan ulang');
    assert.equal(retryNotified, 1, 'retry dinyatakan terbuka ke pengguna');
    assert.equal(exec.kind, 'OUTCOME');
    if (exec.kind === 'OUTCOME') {
      assert.equal(exec.retries, 1, 'retryCount tercatat');
      assert.equal(exec.outcome.status, 'OK');
      assert.equal(exec.outcome.items.length, 1, 'item hanya dari percobaan final');
    }
  });

  await checkAsync('S4-PASS-02 kegagalan provider permanen (retryable=false) → tanpa retry, semantik utuh', async () => {
    let calls = 0;
    const exec = await executeDedPassAttempt(async () => {
      calls += 1;
      return providerFail(false);
    });
    assert.equal(calls, 1, 'permanen tidak dicoba ulang');
    assert.equal(exec.kind, 'PROVIDER_ERROR');
    if (exec.kind === 'PROVIDER_ERROR') {
      assert.equal(exec.retries, 0);
      assert.equal(exec.aiError.errorCode, 'MODEL_TIMEOUT');
    }
  });

  await checkAsync('S4-PASS-03 transient gagal dua kali → PROVIDER_ERROR sesudah tepat satu retry', async () => {
    let calls = 0;
    const exec = await executeDedPassAttempt(async () => {
      calls += 1;
      return providerFail(true);
    });
    assert.equal(calls, 2, 'maksimum satu retry provider');
    assert.equal(exec.kind, 'PROVIDER_ERROR');
    if (exec.kind === 'PROVIDER_ERROR') assert.equal(exec.retries, 1);
  });

  await checkAsync('S4-PASS-04 retry MALFORMED lama utuh di samping retry provider', async () => {
    let calls = 0;
    const exec = await executeDedPassAttempt(async () => {
      calls += 1;
      return calls === 1
        ? ({ success: true, content: 'bukan json', structured: null, requestId: 'r', provider: 'p', model: 'm', usage: null } as any)
        : providerOk();
    });
    assert.equal(calls, 2, 'MALFORMED tetap dicoba ulang sekali');
    assert.equal(exec.kind, 'OUTCOME');
    if (exec.kind === 'OUTCOME') assert.equal(exec.outcome.status, 'OK');
  });

  const gateBase = {
    totalItems: 5,
    itemsFullyResolved: 0,
    itemsWithQuantity: 2,
    itemsWithPrice: 1,
    itemReasonSamples: ['Pekerjaan A: kuantitas UNRESOLVED'],
  };

  await checkAsync('S4-GATE-01 pass FAILED + item belum terhitung → klasifikasi provider, BUKAN NO_CALCULABLE_ITEMS', async () => {
    const gate = decideCalculableGate({
      ...gateBase,
      passStatuses: ['OK', 'FAILED'],
      lastAiError: { errorCode: 'MODEL_TIMEOUT', stage: 'analyze:http', message: 'Permintaan ke AI melewati batas waktu.', retryable: true },
    });
    assert.ok(gate, 'gerbang harus menolak');
    assert.equal(gate!.errorCode, 'MODEL_TIMEOUT', 'kode provider diteruskan');
    assert.ok(gate!.message.includes('gagal diproses oleh provider AI'), 'pesan menyebut kegagalan provider');
    assert.ok(gate!.message.includes('bukan bukti gambar tidak memuat pekerjaan'), 'pesan tidak menyalahkan gambar');
    assert.ok(!gate!.message.includes('tidak menghasilkan item yang dapat dihitung'), 'bukan pesan nol-item asli');
    assert.equal(gate!.retryable, true);
  });

  await checkAsync('S4-GATE-02 semua pass sah + nol terhitung asli → NO_CALCULABLE_ITEMS dengan rincian alasan', async () => {
    const gate = decideCalculableGate({ ...gateBase, passStatuses: ['OK', 'EMPTY_RESPONSE'], lastAiError: null });
    assert.ok(gate);
    assert.equal(gate!.errorCode, 'NO_CALCULABLE_ITEMS');
    assert.ok(gate!.message.includes('tidak menghasilkan item yang dapat dihitung'), 'pesan nol-item asli');
    assert.ok(gate!.message.includes('2 item berkuantitas, 1 item berharga'), 'rincian alasan ikut');
    assert.ok(gate!.details.some((d) => d.includes('Pekerjaan A')), 'contoh provenance item ikut');
  });

  await checkAsync('S4-GATE-03 pass MALFORMED + nol terhitung → MALFORMED_RESPONSE (pesan berbeda dari provider & nol asli)', async () => {
    const gate = decideCalculableGate({ ...gateBase, passStatuses: ['OK', 'MALFORMED_RESPONSE'], lastAiError: null });
    assert.ok(gate);
    assert.equal(gate!.errorCode, 'MALFORMED_RESPONSE');
    assert.ok(gate!.message.includes('kegagalan pemrosesan model'), 'pesan pemrosesan model');
    assert.ok(!gate!.message.includes('gagal diproses oleh provider AI'), 'bukan pesan provider');
  });

  await checkAsync('S4-GATE-04 hanya SKIPPED_BUDGET yang hilang → PAYLOAD_TOO_LARGE tidak retryable', async () => {
    const gate = decideCalculableGate({ ...gateBase, passStatuses: ['OK', 'SKIPPED_BUDGET'], lastAiError: null });
    assert.ok(gate);
    assert.equal(gate!.errorCode, 'PAYLOAD_TOO_LARGE');
    assert.equal(gate!.retryable, false);
  });

  await checkAsync('S4-GATE-05 ada item terhitung / tanpa item → gerbang lolos (null)', async () => {
    assert.equal(
      decideCalculableGate({ ...gateBase, itemsFullyResolved: 1, passStatuses: ['FAILED'], lastAiError: null }),
      null,
      'satu item terhitung = run parsial sah, bukan gagal total',
    );
    assert.equal(decideCalculableGate({ ...gateBase, totalItems: 0, passStatuses: ['FAILED'], lastAiError: null }), null);
  });

  await checkAsync('S4-SRC-01 service memakai klasifikasi baru; jejak FAILED menyebut percobaan ulang', async () => {
    const svc = srcOf('../ai-tools/ded-ai-estimate/service.ts');
    assert.ok(svc.includes('decideCalculableGate({'), 'gerbang akhir memakai decideCalculableGate');
    assert.ok(!svc.includes("message: 'Tidak ada pekerjaan yang bisa dihitung karena kuantitas/harga kosong atau tidak wajar.'"), 'pesan samarata lama hilang');
    assert.ok(svc.includes('DED_PASS_MAX_PROVIDER_RETRIES = 1'), 'batas retry provider terdefinisi');
    assert.ok(svc.includes('sudah dicoba ulang ${pt.retryCount}× dan tetap gagal'), 'peringatan jejak FAILED menyebut retry');
    assert.ok(svc.includes('Pass gagal diproses provider AI — mencoba ulang sekali…'), 'retry dinyatakan terbuka saat run berjalan');
  });
}

runSisa4b().then(() => {
  console.log(`\ndedFinalizePartialMerge: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
});
