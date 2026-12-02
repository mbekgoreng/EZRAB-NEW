/**
 * DED AI ESTIMATE — Calculator / Finalizer (src/ai-tools/ded-ai-estimate/calculator.ts)
 * Deterministic finalization: subtotals and grand totals computed in CODE.
 * NEVER `Rp0 + SUCCESS`. Coverage is honest.
 */

import { DedAiItem, DedAiCategorySummary, DedAiOutput, DedEstimationPolicy } from './types';
import { isSaneEstimate } from './pricing';
import { shapeForUnit } from './quantity';

/**
 * FASE DED-FIX TASK 3 — validasi kuantitas sebelum masuk RAB.
 * Batas absolut sebagai perlindungan tambahan; bukan satu-satunya validasi.
 * Volume besar bisa valid untuk infrastruktur — batas ini hanya memblokir
 * nilai yang secara fisik tidak masuk akal untuk satu item pekerjaan.
 */
const ABSOLUTE_QUANTITY_CAP: Record<string, number> = {
  VOLUME: 1_000_000, // 1 juta m³ per item — di atas ini pasti salah input/satuan
  AREA: 10_000_000, // 10 juta m²
  LENGTH: 1_000_000, // 1 juta m
  COUNT: 10_000_000,
};

/**
 * Penjaga kewajaran skala bangunan untuk kuantitas LUAS klaim model
 * (perbaikan finalisasi diam 2026-12-02 — bukti live: volume lantai
 * 15.000,00 m² untuk rumah; batas absolut AREA 10 juta m² di atas
 * tidak menangkap selip skala sebesar itu, dan profil skala
 * reasonableness.ts bersifat anotasi saja).
 *
 * Dua lapis, hanya untuk kuantitas KLAIM MODEL (semua sumber selain
 * USER_INPUT — angka ketikan/koreksi pengguna adalah keputusan
 * pengguna atas bangunannya sendiri dan tidak ditahan penjaga ini;
 * batas absolut fisik di atas tetap berlaku untuk semua):
 * 1. Backstop satu item: luas > 10.000 m² (1 hektare) dalam SATU
 *    item pekerjaan bangunan hampir pasti selip satuan cm/mm yang
 *    terbaca sebagai m (selip luas cm↔m = ×10.000, mm↔m = ×10⁶).
 * 2. Rasio terhadap skala batch: luas > 50× median luas item AREA
 *    lain pada hasil yang sama (dan > 1.000 m² agar batch kecil
 *    tidak terpicu) — gedung besar yang sah menskalakan SEMUA
 *    item luasnya bersama, jadi rasio ini tidak menghukumnya;
 *    yang tertahan adalah pencilan skala tunggal khas selip satuan.
 *
 * Item yang tertahan menjadi REJECTED dengan alasan terbuka di
 * quantityNote (subtotal null, tidak masuk total/RAB) — pengguna
 * dapat mengoreksi kuantitasnya manual (menjadi USER_INPUT) bila
 * luas sebesar itu memang benar.
 */
const AREA_AI_CLAIM_CEILING_M2 = 10_000;
const AREA_OUTLIER_RATIO = 50;
const AREA_OUTLIER_MIN_M2 = 1_000;
const AREA_OUTLIER_MIN_PEERS = 3;

const fmtQtyId = (n: number): string =>
  n.toLocaleString('id-ID', { maximumFractionDigits: 2 });

/**
 * Nilai kewajaran skala satu kuantitas AREA klaim model terhadap
 * konteks batch-nya. `peerMedian` = median kuantitas item AREA lain
 * (null bila item AREA lain < AREA_OUTLIER_MIN_PEERS).
 */
export function areaScaleVerdict(
  item: Pick<DedAiItem, 'quantity' | 'units' | 'quantitySource' | 'name'>,
  peerMedian: number | null,
): QuantityVerdict {
  const q = item.quantity;
  if (q === null || q === undefined || !Number.isFinite(q) || q <= 0) return { ok: true };
  if (shapeForUnit(item.units) !== 'AREA') return { ok: true };
  // Angka pengguna sendiri tidak ditahan penjaga klaim-model.
  if (item.quantitySource === 'USER_INPUT') return { ok: true };
  if (peerMedian !== null && peerMedian > 0 && q > AREA_OUTLIER_MIN_M2 && q > peerMedian * AREA_OUTLIER_RATIO) {
    const ratio = Math.round(q / peerMedian);
    return {
      ok: false,
      reason:
        `Kuantitas luas ${fmtQtyId(q)} m² adalah ±${ratio}× skala luas item lain pada hasil ini ` +
        `(median ${fmtQtyId(peerMedian)} m²) — tidak wajar untuk satu item pekerjaan bangunan dan ` +
        `kemungkinan selip satuan (cm/mm terbaca sebagai m). Item ditahan dan tidak masuk total/RAB; ` +
        `koreksi kuantitasnya manual bila luas sebesar ini memang benar.`,
    };
  }
  if (q > AREA_AI_CLAIM_CEILING_M2) {
    return {
      ok: false,
      reason:
        `Kuantitas luas ${fmtQtyId(q)} m² melebihi batas kewajaran satu item pekerjaan bangunan ` +
        `(${fmtQtyId(AREA_AI_CLAIM_CEILING_M2)} m²) — kemungkinan selip satuan (cm/mm terbaca sebagai m). ` +
        `Item ditahan dan tidak masuk total/RAB; koreksi kuantitasnya manual bila luas sebesar ini memang benar.`,
    };
  }
  return { ok: true };
}

/** Median kuantitas AREA item lain (konteks batch untuk areaScaleVerdict). */
function areaPeerMedian(items: DedAiItem[], excludeId: string): number | null {
  const peers = items
    .filter((it) => it.id !== excludeId)
    .filter((it) => shapeForUnit(it.units) === 'AREA')
    .map((it) => it.quantity)
    .filter((q): q is number => q !== null && Number.isFinite(q) && q > 0)
    .sort((a, b) => a - b);
  if (peers.length < AREA_OUTLIER_MIN_PEERS) return null;
  const mid = Math.floor(peers.length / 2);
  return peers.length % 2 === 1 ? peers[mid] : (peers[mid - 1] + peers[mid]) / 2;
}

export type QuantityVerdict =
  // WD-3.7-08: `note` = catatan review ADVISORY pada verdict lolos —
  // tidak pernah memblokir (ok tetap true); dibaca finalizeItems untuk
  // ditempel ke quantityNote agar tampil di layar hasil.
  | { ok: true; note?: string }
  | { ok: false; reason: string };

/**
 * Fungsi kanonis untuk menghitung subtotal.
 * SATU-SATUNYA tempat perhitungan subtotal yang boleh dipakai.
 * - quantity null → subtotal null (bukan 0)
 * - unitPrice null → subtotal null (bukan 0)
 * - Pembulatan: Math.round (konsisten di semua tempat)
 */
/**
 * Perubahan satuan oleh pengguna (audit QA 2026-10-27): harga adalah harga
 * PER SATUAN — mengganti satuan membuat harga kanonis tidak berlaku lagi.
 * Bila item memakai harga AHSP_2026 dan satuannya berubah, harga + kode +
 * match kanonis DIBATALKAN (kembali UNRESOLVED, bukan dipertahankan dengan
 * label kanonis untuk satuan yang salah). Harga estimasi AI / input user
 * tidak dibatalkan: estimasi bukan klaim kanonis, dan harga manual adalah
 * keputusan pengguna atas itemnya sendiri. Perubahan nama saja tidak
 * membatalkan (tidak mengubah arti per-satuan).
 */
/**
 * Bersihkan usulan AI yang basi: bila dasar hitung (kuantitas/satuan/harga/
 * kecocokan kanonis) berubah, proposedSubtotal lama tidak boleh lagi
 * dibandingkan dengan subtotal baru. Dipakai commitEdit/bulkFill/konfirmasi
 * kandidat di DedAiResultView (di luar applyUnitChange yang sudah
 * membersihkan sendiri bila satuan berubah).
 */
export function clearStaleProposal(item: DedAiItem): DedAiItem {
  if (item.aiProposedSubtotal === undefined) return item;
  return { ...item, aiProposedSubtotal: undefined };
}

export function applyUnitChange(item: DedAiItem, newUnits: string): DedAiItem {
  if (newUnits === item.units) return item;
  // Satuan berubah = dasar hitung berubah → usulan AI ikut dibersihkan
  // (baik untuk harga estimasi maupun kanonis yang dibatalkan di bawah).
  // WD-3.7-08: satuan yang diubah pengguna adalah satuan YANG DINYATAKAN
  // — anotasi unitUnknown (satuan diasumsikan) dicabut; token provenance
  // `unit:assumed-m2` tetap tinggal sebagai jejak audit waktu parse.
  if (item.priceSource !== 'AHSP_2026') return { ...item, units: newUnits, aiProposedSubtotal: undefined, unitUnknown: undefined };
  return {
    ...item,
    units: newUnits,
    aiProposedSubtotal: undefined,
    unitUnknown: undefined,
    unitPrice: null,
    priceSource: 'UNRESOLVED' as const,
    ahspCode: undefined,
    ahspMatch: undefined,
    priceAssumptionNote:
      'Harga AHSP kanonis dibatalkan karena satuan diubah oleh pengguna — harga per satuan lama tidak berlaku untuk satuan baru.',
    provenance: [...item.provenance, 'unit-change-clears-canonical-price'],
  };
}

export function calcSubtotal(quantity: number | null, unitPrice: number | null): number | null {
  if (quantity === null || quantity === undefined) return null;
  if (unitPrice === null || unitPrice === undefined) return null;
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return null;
  if (quantity <= 0 || unitPrice <= 0) return null;
  return Math.round(quantity * unitPrice);
}

/**
 * Elemen struktural yang WAJIB dihitung sebagai VOLUME (m³), bukan panjang/luas.
 * Jika AI mengembalikan satuan panjang untuk elemen ini, itu adalah kesalahan fatal.
 */
const VOLUME_REQUIRED_KEYWORDS = [
  'kolom', 'column',
  'pondasi', 'footing',
  'sloof', 'ringbalk', 'ring balk', 'balok', 'beam',
  'pelat', 'slab', 'dak',
  'pile cap', 'pilecap',
];

/**
 * Elemen yang WAJIB dihitung sebagai LUAS (m²).
 */
const AREA_REQUIRED_KEYWORDS = [
  'dinding', 'wall', 'pasangan bata',
  'plester', 'aci', 'plaster',
  'lantai', 'floor', 'keramik',
  'atap', 'roof', 'genteng',
  'plafon', 'ceiling',
  'cat', 'paint',
];

/**
 * Cek apakah nama item menunjukkan elemen yang butuh satuan volume.
 */
export function requiresVolumeUnit(name: string): boolean {
  const lower = name.toLowerCase();
  return VOLUME_REQUIRED_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Cek apakah nama item menunjukkan elemen yang butuh satuan luas.
 */
export function requiresAreaUnit(name: string): boolean {
  const lower = name.toLowerCase();
  return AREA_REQUIRED_KEYWORDS.some((kw) => lower.includes(kw));
}

export function validateQuantity(
  item: Pick<DedAiItem, 'quantity' | 'units' | 'quantitySource' | 'unitUnknown'> & { name?: string; category?: string }
): QuantityVerdict {
  const q = item.quantity;
  if (q === null || q === undefined) return { ok: false, reason: 'Kuantitas belum terhitung.' };
  if (!Number.isFinite(q)) return { ok: false, reason: 'Kuantitas tidak valid (non-finite).' };
  if (q <= 0) return { ok: false, reason: 'Kuantitas harus lebih dari nol.' };
  // FASE DED-FIX: AI_INFERENCE/ASSUMPTION BOLEH lolos dengan badge "Perlu Ditinjau"
  // di UI (bukan ditolak total) — mode Cepat memang bekerja dari estimasi model.
  // Yang ditolak: UNRESOLVED (tidak ada dasar sama sekali).
  if (item.quantitySource === 'UNRESOLVED') {
    return { ok: false, reason: 'Kuantitas unresolved; perlu verifikasi.' };
  }
  const shape = shapeForUnit(item.units);

  // PERBAIKAN RANTAI SUBTOTAL (owner 2026-11-10; kasus baris 6/8/33 tabel
  // DED-nya): cek kebutuhan bentuk HANYA atas NAMA ITEM, dan hanya untuk
  // satuan kontinu (VOLUME/AREA/LENGTH):
  // - Kategori adalah label kelompok generik ("Pekerjaan Tanah &
  //   Pondasi") — memakainya membuat SEMUA item sekategori wajib m3,
  //   termasuk cerucuk dalam m' yang sah (baris 6: subtotal null).
  // - Satuan hitung (unit/buah/set/titik) adalah cacah diskret — item
  //   yang terbuat dari pasangan bata tetapi dihitung per unit (bak
  //   kontrol, baris 33) bukan pelanggaran bentuk luas.
  // - "Lantai kerja" adalah cor beton (volume, m3) — kata "lantai" pada
  //   nama itu bukan pekerjaan luas (baris 8: subtotal null).
  const itemNameOnly = (item.name || '').trim();
  if (itemNameOnly && (shape === 'VOLUME' || shape === 'AREA' || shape === 'LENGTH')) {
    // Bekisting (formwork) diukur dalam m² meski namanya memuat elemen
    // struktural (sloof/kolom/balok) — bukan pelanggaran bentuk volume.
    // (Audit DED 2026-11-30, D-01: bekisting sloof/kolom/ringbalk m²
    //  ditolak keliru; ±Rp13,0 jt hilang dari total PDF 5 type 36.)
    const bekistingArea = /bekisting|formwork/i.test(itemNameOnly) && shape === 'AREA';
    // Beton tangga (concrete stairs) adalah elemen VOLUME (m³) — AHSP
    // A.4.1.1.8 "Beton Tangga Bertulang K-250", m³. Sengaja TIDAK
    // menambah 'tangga' ke VOLUME_REQUIRED_KEYWORDS: item tangga
    // non-beton yang sah diukur bukan-volume ("Railing tangga" m',
    // "Anak tangga" per buah, "Pegangan tangga" m') akan ikut ditolak
    // oleh aturan volume bila 'tangga' menjadi kata kunci volume.
    // Gate 'beton' + 'tangga' membuat hanya beton tangga yang dikenali
    // sebagai elemen volume — pengecualian betonTangga di bawah
    // menyelamatkannya dari aturan luas saat namanya memuat "lantai".
    // (Audit DED 2026-11-30 §10.4 observasi susulan: "Beton tangga
    //  lantai 2" m³ ditolak keliru karena 'tangga' bukan elemen volume
    //  yang dikenal; item tangga Ibu Dida qty TBD + tanpa harga, jadi
    //  ini perbaikan pencegahan — tanpa bukti kerugian rupiah.)
    const betonTanggaVolume = /beton/i.test(itemNameOnly) && /tangga/i.test(itemNameOnly);
    // Pengecualian bentuk luas: beton tangga diukur m³ meski namanya
    // memuat 'lantai' — baik "lantai 2" (penanda tingkat) maupun
    // "Antar Lantai" pada nama kanonis template (A.4.1.1.8 "Beton Tangga
    // Bertulang K-250 (1 Unit Tangga Antar Lantai)").
    const betonTangga = betonTanggaVolume && shape === 'VOLUME';
    if (!bekistingArea && (requiresVolumeUnit(itemNameOnly) || betonTanggaVolume) && shape !== 'VOLUME') {
      return {
        ok: false,
        reason: `"${item.name}" adalah elemen volume tetapi satuannya "${item.units}" (${shape}). ` +
          `Seharusnya dalam m³. Data ini tidak valid dan tidak masuk total.`,
      };
    }
    const lantaiKerja = /lantai\s*kerja/i.test(itemNameOnly);
    // Rabat beton (lean concrete) diukur dalam m³ meski namanya memuat
    // 'lantai' — sama seperti lantai kerja (audit DED 2026-11-30, D-01:
    // "Cor beton lantai (rabat)" m³ akan ditolak keliru oleh aturan luas).
    const rabatBeton = /rabat/i.test(itemNameOnly);
    // Plint/skirting dipasang mengikuti keliling (m') — bukan pekerjaan
    // luas, meski bahannya keramik/lantai (kasus baris 22 tabel owner:
    // "Plint Keramik" dalam m' ditolak sebagai elemen luas).
    const plintLinear = /plint|skirting/i.test(itemNameOnly);
    // Nok/bubung (ridge) diukur dalam m' mengikuti panjang bubungan —
    // bukan pelanggaran bentuk luas meski namanya memuat 'genteng'
    // (audit DED 2026-11-30, D-01: nok/bubung genteng beton 6 m'
    //  ditolak keliru; Rp832.980 hilang dari total PDF 5 type 36).
    const nokLinear = /nok|bubung|ridge/i.test(itemNameOnly) && shape === 'LENGTH';
    // Urugan/timbunan (pasir urug, tanah urug) diukur dalam m³ meski
    // namanya memuat 'lantai' ("bawah lantai") — (audit DED 2026-11-30,
    // D-01 lanjutan: "Urukan pasir urug bawah lantai" 3,6 m³ ditolak
    // keliru di PDF 3 prototipe 36/72; Rp1.219.104 hilang dari total).
    const uruganVolume = /urug|urukan|timbun|backfill/i.test(itemNameOnly) && shape === 'VOLUME';
    // "Lantai N" sebagai penanda TINGKAT (lantai 1/2/3, Lt1/Lt. 2),
    // bukan elemen lantai — "Beton kolom lantai 1" adalah kolom (m³),
    // bukan pekerjaan luas. Digate pada elemen volume + bentuk VOLUME
    // agar "Dinding bata lantai 2" dalam m³ tetap ditolak.
    // (Audit DED 2026-11-30 fase 2, D-04: 3 beton kolom Ibu Dida m³
    //  ditolak keliru; Rp6.994.227 hilang dari total.)
    const lantaiTingkat = /lantai\s*\d|lt\.?\s*\d/i.test(itemNameOnly) && requiresVolumeUnit(itemNameOnly) && shape === 'VOLUME';
    if (!lantaiKerja && !rabatBeton && !plintLinear && !nokLinear && !uruganVolume && !lantaiTingkat && !betonTangga && requiresAreaUnit(itemNameOnly) && shape !== 'AREA') {
      return {
        ok: false,
        reason: `"${item.name}" adalah elemen luas tetapi satuannya "${item.units}" (${shape}). ` +
          `Seharusnya dalam m². Data ini tidak valid dan tidak masuk total.`,
      };
    }
  }

  const cap = ABSOLUTE_QUANTITY_CAP[shape] ?? 1_000_000;
  if (q > cap) {
    return { ok: false, reason: `Kuantitas ${q} melebihi batas wajar (${cap}) untuk satuan ${item.units}; kemungkinan salah satuan.` };
  }
  // WD-3.7-08: satuan diasumsikan + kuantitas diturunkan dari dimensi
  // (DED_GEOMETRIC/DERIVED) → catatan review ADVISORY, bukan blok:
  // bentuk kuantitas dihitung dengan satuan asumsi m², jadi perlu
  // verifikasi — tetapi item tetap lolos (ok: true).
  if (item.unitUnknown && (item.quantitySource === 'DED_GEOMETRIC' || item.quantitySource === 'DERIVED')) {
    return {
      ok: true,
      note: 'Satuan diasumsikan m² — model/DED tidak menyatakan satuan; kuantitas dihitung dari dimensi dengan satuan asumsi, perlu verifikasi.',
    };
  }
  return { ok: true };
}

export class DedAiCalculator {
  public static finalizeItems(items: DedAiItem[]): DedAiItem[] {
    return items.map((it) => {
      const q = it.quantity;
      const p = it.unitPrice;
      const baseVerdict = validateQuantity(it);
      // Penjaga skala luas klaim model (2026-12-02): dinilai sesudah
      // validasi bentuk/batas absolut lolos — konteksnya batch ini
      // sendiri (median luas item AREA lain), bukan ambang universal
      // semata. USER_INPUT tidak ditahan (lihat areaScaleVerdict).
      const verdict: QuantityVerdict = baseVerdict.ok
        ? areaScaleVerdict(it, areaPeerMedian(items, it.id))
        : baseVerdict;
      // FASE DED-FIX: kuantitas ditolak -> subtotal null, stage REJECTED, tidak disamarkan jadi Rp0.
      if (!verdict.ok) {
        // Alasan penolakan WAJIB terlihat: catatan lama tidak boleh
        // menelan alasan penjaga (sebelumnya `quantityNote || reason`
        // membuang alasan bila catatan sudah ada — item tertahan
        // tanpa penjelasan yang dapat ditindaklanjuti).
        const reasonNote =
          it.quantityNote && it.quantityNote.includes(verdict.reason)
            ? it.quantityNote
            : [it.quantityNote, verdict.reason].filter(Boolean).join(' ');
        return {
          ...it,
          subtotal: null,
          stage: 'REJECTED' as const,
          quantityNote: reasonNote,
        };
      }
      // WD-3.7-08: tempel catatan advisory validateQuantity ke quantityNote
      // (tampil sebagai "Catatan" di layar hasil). Idempotent — finalizeItems
      // bisa jalan berulang atas item yang sama (edit/konfirmasi kandidat).
      const advisoryNote = verdict.note;
      const quantityNote =
        advisoryNote && !(it.quantityNote || '').includes(advisoryNote)
          ? [it.quantityNote, advisoryNote].filter(Boolean).join(' ')
          : it.quantityNote;
      if (q !== null && p !== null && isSaneEstimate(p) && q > 0) {
        return { ...it, subtotal: calcSubtotal(q, p), stage: 'CALCULATED' as const, quantityNote };
      }
      return { ...it, subtotal: null, stage: 'PARSE' as const, quantityNote };
    });
  }

  public static buildCategorySummaries(items: DedAiItem[]): DedAiCategorySummary[] {
    const map = new Map<string, DedAiCategorySummary>();
    for (const it of items) {
      const key = it.category || 'Lain-lain';
      const cur = map.get(key) || { category: key, subtotal: 0, itemCount: 0, resolvedCount: 0, unresolvedCount: 0 };
      cur.itemCount += 1;
      const resolved = it.quantity !== null && it.unitPrice !== null && it.subtotal !== null;
      if (resolved) {
        cur.subtotal += it.subtotal!;
        cur.resolvedCount += 1;
      } else {
        cur.unresolvedCount += 1;
      }
      map.set(key, cur);
    }
    return Array.from(map.values());
  }

  public static buildOutput(base: {
    jobId: string;
    projectType: string;
    mode: 'FAST' | 'DETAIL';
    policy?: DedEstimationPolicy;
    projectName: string;
    fileName?: string;
    pageCount: number;
    items: DedAiItem[];
  }): DedAiOutput {
    const finalized = this.finalizeItems(base.items);
    const categorySummaries = this.buildCategorySummaries(finalized);
    const grandTotal = categorySummaries.reduce((acc, c) => acc + c.subtotal, 0);
    // Total usulan AI (mode FULL_AI saja): dijumlah dari aiProposedSubtotal
    // item, TIDAK PERNAH dipakai sebagai grandTotal resmi. Bila ada dan
    // berbeda dari total terverifikasi, selisihnya dicatat eksplisit —
    // bukan ditimpa diam-diam, bukan pula diklaim cocok.
    const proposedParts = finalized
      .map((i) => i.aiProposedSubtotal)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const aiProposedGrandTotal = proposedParts.length > 0
      ? proposedParts.reduce((a, b) => a + b, 0)
      : null;
    const totalDiscrepancyNote =
      aiProposedGrandTotal !== null && Math.round(aiProposedGrandTotal) !== Math.round(grandTotal)
        ? `Total usulan AI Rp${Math.round(aiProposedGrandTotal).toLocaleString('id-ID')} berbeda dari total terverifikasi aplikasi Rp${Math.round(grandTotal).toLocaleString('id-ID')} (selisih Rp${Math.round(aiProposedGrandTotal - grandTotal).toLocaleString('id-ID')}); total aplikasi yang dipakai.`
        : undefined;
    const itemsWithQuantity = finalized.filter((i) => i.quantity !== null && i.quantity > 0).length;
    const itemsWithPrice = finalized.filter((i) => i.unitPrice !== null && i.unitPrice! > 0).length;
    const fully = finalized.filter((i) => i.subtotal !== null && i.subtotal > 0).length;
    // Sprint 3 (G2 Opsi A): asumsi tetap masuk Total Estimasi tunggal,
    // tetapi jumlahnya WAJIB terungkap lewat penghitung ini — asumsi
    // tidak boleh menyamar menjadi kuantitas terverifikasi.
    const itemsWithAssumption = finalized.filter(
      (i) => i.quantitySource === 'ASSUMPTION' && i.quantity !== null
    ).length;
    return {
      success: true,
      jobId: base.jobId,
      projectType: base.projectType,
      mode: base.mode,
      policy: base.policy ?? 'FULL_AI',
      projectName: base.projectName,
      fileName: base.fileName,
      pageCount: base.pageCount,
      items: finalized,
      grandTotal,
      aiProposedGrandTotal,
      totalDiscrepancyNote,
      categorySummaries,
      coverage: {
        totalItems: finalized.length,
        itemsWithQuantity,
        itemsWithPrice,
        itemsFullyResolved: fully,
        itemsUnresolved: finalized.length - fully,
        itemsWithAssumption,
      },
    };
  }
}
