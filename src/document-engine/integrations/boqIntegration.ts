import type { RABItem, RabItem } from '../../types';

export const mapBoqRows = (items: Array<RABItem | RabItem> = []) =>
  items.map((x, i) => {
    const raw = x as any;
    // Batch 4 fix (same doctrine as the Phase 2H P1-3 fix in rabIntegration):
    // a missing price must NEVER be coerced to 0 here. This mapper feeds the
    // document engine's BOQ/commercial documents; coercing null -> 0 destroyed
    // the unresolved signal, so the explicit "HARGA BELUM TERSEDIA" markers in
    // xlsxGenerator could never fire and BOQ documents silently showed Rp0.
    // Preserve null and carry priceStatus through, exactly like mapRabRows.
    // Audit Area C 2026-12-02: sentinel 0 juga unresolved; kuantitas
    // hilang tidak dikarang menjadi 1; satuan hilang tidak menjadi
    // 'LS'; total dihitung ulang qty × harga (total tersimpan basi
    // tidak menang atas barisnya sendiri).
    const rawPrice = raw.unitPrice ?? raw.price ?? null;
    const priceNum = rawPrice == null ? null : Number(rawPrice);
    // Nol eksplisit berstatus PRICE_RESOLVED = item gratis sah (pin
    // batch4 B4-BOQ-5); sentinel 0 tanpa status resolved = unresolved.
    const explicitFree = priceNum === 0 && raw.priceStatus === 'PRICE_RESOLVED';
    const unitPrice =
      priceNum != null && Number.isFinite(priceNum) && (priceNum > 0 || explicitFree) ? priceNum : null;
    const priceStatus =
      unitPrice == null ? 'PRICE_UNRESOLVED' : (raw.priceStatus ?? 'PRICE_RESOLVED');
    const rawQty = raw.volume ?? raw.quantity ?? raw.qty ?? null;
    const qtyNum = rawQty == null ? null : Number(rawQty);
    const quantity = qtyNum != null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null;
    return {
      no: i + 1,
      code: raw.code || raw.itemNumber || `ITEM-${i + 1}`,
      item: raw.description || raw.item || '',
      description: raw.description || raw.item || '',
      specification: raw.specification || raw.spec || '',
      unit: raw.unit || '',
      quantity,
      unitPrice,
      priceStatus,
      // Item lump-sum (LS): total tersimpan = harga borongan itu
      // sendiri (pin batch4 B4-BOQ-4); item terukur: hitung ulang
      // qty × harga agar baris BOQ selalu konsisten aritmetikanya.
      total: (() => {
        const stored = raw.totalPrice ?? raw.amount ?? null;
        const storedNum = stored == null ? null : Number(stored);
        const isLumpSum = /^(ls|lumpsum)$/i.test(String(raw.unit ?? '').replace(/\s+/g, ''));
        if (isLumpSum && storedNum != null && Number.isFinite(storedNum)) return Math.round(storedNum);
        return quantity != null && unitPrice != null ? Math.round(quantity * unitPrice) : null;
      })(),
    };
  });
