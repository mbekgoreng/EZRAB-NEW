/**
 * Logika murni untuk in-cell editing RAB (dipakai RabEstimasiView).
 *
 * Diekstrak dari handler komponen agar dapat diuji unit tanpa React.
 * Aturan integritas sumber harga (2026-10-15):
 * - Edit harga manual → PRICE_MANUAL + label jujur; riwayat provenance
 *   dipertahankan dengan cara APPEND (tidak dioverwrite).
 * - Harga dikosongkan → PRICE_UNRESOLVED (bukan Rp0).
 * - Nilai harga tidak berubah → identitas sumber TIDAK disentuh.
 * - Edit kolom non-harga (deskripsi/kuantitas/satuan) → identitas sumber
 *   harga TIDAK berubah.
 */
import type { RabItem, VolumeSourceType } from '../../types';

type EditableItem = Pick<
  RabItem,
  | 'description'
  | 'volume'
  | 'unit'
  | 'unitPrice'
  | 'priceStatus'
  | 'priceSourceKind'
  | 'priceSourceLabel'
  | 'priceSourceExplanation'
  | 'volumeSource'
>;

/**
 * W1 RAB (2026-12-01) — parse angka ketikan pengguna format Indonesia.
 *
 * Bug yang diperbaiki: parser lama `parseFloat(raw.replace(/[^0-9.]/g,''))`
 * membaca "1.250.000" (titik ribuan) sebagai 1.25 — harga Rp1.250.000 yang
 * diketik estimator menjadi Rp1,25 tanpa peringatan apa pun (probe W1:
 * F1/F2/F3). Aturan:
 * - Ada koma → koma adalah desimal, titik adalah ribuan
 *   ("1.250,5" → 1250.5; "2,5" → 2.5).
 * - Tanpa koma, pola ribuan `^\d{1,3}(\.\d{3})+$` → titik ribuan
 *   ("1.250.000" → 1250000; "1.250" → 1250).
 * - Selain itu titik tunggal adalah desimal ("1500.50" → 1500.5).
 * - Teks non-angka ("Rp", spasi) dibuang; kosong/tak terbaca → null.
 * Tanda minus di awal dipertahankan (pemanggil yang meng-clamp ≥ 0).
 */
export function parseIndonesianNumber(rawInput: string): number | null {
  const cleaned = rawInput.replace(/[^0-9.,-]/g, '').trim();
  if (cleaned === '' || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  const negative = cleaned.startsWith('-');
  const body = cleaned.replace(/-/g, '');
  if (body === '') return null;
  let normalized: string;
  // Audit Area A (2026-12-02): pola ribuan AS yang tidak ambigu
  // ("1,500,000" / "1,500.50") tidak boleh terbaca sebagai desimal
  // Indonesia (dulu "1,500,000" → 1500). Koma tunggal "1,500" tetap
  // desimal Indonesia (1.5) karena ambigu.
  if (/^\d{1,3}(,\d{3}){2,}(\.\d+)?$/.test(body) || /^\d{1,3}(,\d{3})+\.\d+$/.test(body)) {
    normalized = body.replace(/,/g, '');
  } else if (body.includes(',')) {
    const lastComma = body.lastIndexOf(',');
    const intPart = body.slice(0, lastComma).replace(/[.,]/g, '');
    const fracPart = body.slice(lastComma + 1).replace(/[.,]/g, '');
    normalized = fracPart === '' ? intPart : `${intPart}.${fracPart}`;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(body)) {
    normalized = body.replace(/\./g, '');
  } else {
    normalized = body;
  }
  const value = parseFloat(normalized);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/**
 * Hitung updates untuk edit harga manual.
 * Mengembalikan object updates (bisa hanya { unitPrice } bila nilai
 * tidak berubah — identitas sumber dipertahankan).
 */
export function computeManualPriceEdit(
  targetItem: Pick<RabItem, 'unitPrice' | 'priceSourceExplanation'>,
  editValue: string
): Partial<RabItem> {
  // W1 RAB: parse format Indonesia (titik ribuan) — parser lama membaca
  // "1.250.000" sebagai 1.25.
  // Audit Area A (2026-12-02): bedakan KOSONG (sengaja dikosongkan →
  // harga dihapus) dari TAK TERBACA (ketikan sampah mis. "abc"/"Rp"):
  // yang tak terbaca TIDAK boleh menghapus harga lama diam-diam —
  // harga + identitas sumber dipertahankan apa adanya.
  const parsed = parseIndonesianNumber(editValue);
  if (parsed == null && editValue.trim() !== '') {
    return { unitPrice: targetItem.unitPrice };
  }
  const newPrice = parsed == null ? null : Math.max(0, parsed);
  // Nilai tidak berubah → jangan sentuh identitas sumber.
  if (newPrice === targetItem.unitPrice) return { unitPrice: newPrice };
  if (newPrice == null) {
    return {
      unitPrice: null,
      priceStatus: 'PRICE_UNRESOLVED',
      priceSourceLabel: 'Harga dikosongkan pengguna — belum diisi',
    };
  }
  const prevExpl = targetItem.priceSourceExplanation;
  const prevPriceText =
    targetItem.unitPrice == null
      ? 'belum ada'
      : `Rp${Number(targetItem.unitPrice).toLocaleString('id-ID')}`;
  const note = `Diubah manual oleh pengguna (sebelumnya ${prevPriceText})`;
  return {
    unitPrice: newPrice,
    priceStatus: 'PRICE_MANUAL',
    priceSourceLabel: 'Harga input manual',
    priceSourceExplanation: prevExpl ? `${prevExpl} | ${note}` : note,
  };
}

export type CellEditValidation = { ok: true } | { ok: false; message: string };

/**
 * Lane C (C4, bukti live 2026-12-03): validasi commit edit sel SEBELUM
 * diterapkan, agar ketikan yang tidak terbaca tidak lagi membatalkan
 * edit diam-diam. Pemanggil menampilkan `message` (toast + penanda di
 * sel) dan membiarkan editor tetap terbuka; nilai lama tidak berubah.
 * - volume kosong → tidak sah (ketik "0" eksplisit bila memang nol);
 * - volume/harga tak terbaca (mis. "abc") → tidak sah;
 * - harga kosong → sah (mengosongkan harga adalah tindakan eksplisit
 *   yang sudah berlabel PRICE_UNRESOLVED, bukan pembatalan diam-diam);
 * - kolom lain selalu sah di gerbang ini (aturan lamanya di
 *   buildRabCellUpdates tidak berubah).
 */
export function validateCellEdit(column: string, editValue: string): CellEditValidation {
  if (column === 'volume') {
    if (editValue.trim() === '') {
      return {
        ok: false,
        message: 'Volume kosong — nilai lama dipertahankan. Ketik 0 bila volume memang nol.',
      };
    }
    if (parseIndonesianNumber(editValue) == null) {
      return {
        ok: false,
        message: `Volume "${editValue.trim()}" tidak terbaca — nilai lama dipertahankan.`,
      };
    }
  }
  if (column === 'unitPrice') {
    if (editValue.trim() !== '' && parseIndonesianNumber(editValue) == null) {
      return {
        ok: false,
        message: `Harga "${editValue.trim()}" tidak terbaca — nilai lama dipertahankan.`,
      };
    }
  }
  return { ok: true };
}

/**
 * Bangun object updates untuk commit edit satu sel, termasuk hitung ulang
 * amount/totalPrice. Harga null → amount null (tidak pernah 0).
 */
export function buildRabCellUpdates(
  targetItem: EditableItem,
  column: string,
  editValue: string
): Partial<RabItem> {
  const updates: Partial<RabItem> = {} as any;
  if (column === 'code') {
    // W1 RAB (2026-12-01): kolom berlabel "Kode AHSP" dan tampilannya
    // `code || ahspCode` — edit WAJIB menulis keduanya. Menulis `code`
    // saja membuat ahspCode lama tetap hidup: tautan AHSP & gerbang
    // identitas di updateRabItemFull tidak pernah melihat kode baru,
    // dan mengosongkan sel memunculkan lagi kode lama (edit tampak
    // tidak tersimpan). Mengosongkan → ahspCode '' memicu cabang
    // penghapusan kode (Keputusan B) di updateRabItemFull.
    const trimmed = editValue.trim();
    (updates as any).code = trimmed;
    (updates as any).ahspCode = trimmed;
  }
  if (column === 'description')
    (updates as any).description = editValue.trim() || targetItem.description;
  if (column === 'volume') {
    // W1 RAB: parse format Indonesia ("1.250,5" → 1250.5), bukan
    // parseFloat yang membaca titik ribuan sebagai desimal (→ 1.25).
    // Audit Area A (2026-12-02): kosong/tak terbaca TIDAK menolkan
    // volume diam-diam (typo "abc" dulu menghapus volume menjadi 0
    // dengan toast "tersimpan") — volume lama dipertahankan; user yang
    // memang mau 0 mengetik "0" eksplisit. Negatif tetap di-clamp 0.
    const parsedVol = parseIndonesianNumber(editValue);
    (updates as any).volume =
      parsedVol == null ? targetItem.volume : Math.max(0, parsedVol);
  }
  if (column === 'unit') (updates as any).unit = editValue.trim() || targetItem.unit;
  if (column === 'unitPrice') Object.assign(updates, computeManualPriceEdit(targetItem, editValue));
  if (column === 'volumeSource') (updates as any).volumeSource = editValue as VolumeSourceType;

  // Hitung ulang amount HANYA bila volume/harga ikut berubah.
  // Audit Area A (2026-12-02): edit deskripsi/satuan/kode dulu ikut
  // menulis amount = volume × harga, menimpa amount override sah
  // (total komponen AHSP dari inspector/kalkulator yang tidak sama
  // dengan volume × harga satuan terbulatkan) — total proyek berubah
  // diam-diam hanya karena mengganti teks uraian. Edit non-harga kini
  // tidak menyentuh amount/totalPrice tersimpan.
  if (column === 'volume' || column === 'unitPrice') {
    const finalVol = updates.volume !== undefined ? updates.volume : targetItem.volume;
    const finalPrice =
      (updates as any).unitPrice !== undefined
        ? (updates as any).unitPrice
        : (targetItem as any).unitPrice;
    (updates as any).amount = finalPrice == null ? null : Math.round(finalVol * finalPrice);
    (updates as any).totalPrice = (updates as any).amount;
  }
  return updates;
}

/**
 * F1a — "Hitung Ulang Total" spreadsheet.
 * Item yang harganya belum terisi (unitPrice null) DILEWATI: amount-nya
 * tetap null. Menulis amount 0 untuk item tanpa harga melanggar kontrak
 * null ≠ Rp0 dan membuat item tampak sudah berharga nol.
 */
export function recalculateRabItemAmounts(items: RabItem[]): RabItem[] {
  return items.map((item) => {
    if (item.unitPrice == null) return item;
    const newAmt = Math.round((item.volume || 0) * item.unitPrice);
    return { ...item, amount: newAmt, totalPrice: newAmt };
  });
}

/**
 * F1a — sisipkan baris baru relatif terhadap item jangkar di dalam array
 * proyek (render berkelompok mengikuti urutan array, jadi posisi di array
 * menentukan posisi di grupnya). Bila jangkar tidak ditemukan, item baru
 * ditambahkan di akhir.
 */
export function insertRabItemRelative(
  items: RabItem[],
  referenceItemId: string,
  newItem: RabItem,
  position: 'above' | 'below'
): RabItem[] {
  const idx = items.findIndex((i) => i.id === referenceItemId);
  if (idx === -1) return [...items, newItem];
  const insertAt = position === 'above' ? idx : idx + 1;
  const next = [...items];
  next.splice(insertAt, 0, newItem);
  return next;
}
