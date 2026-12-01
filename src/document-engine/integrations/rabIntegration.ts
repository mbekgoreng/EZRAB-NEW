import type { RABItem, RabItem } from '../../types';

export const mapRabRows = (items: Array<RABItem | RabItem> = []) =>
  items.map((x, i) => {
    const raw = x as any;
    // Phase 2H P1-3 fix: never coerce null price to 0. Preserve null and
    // priceStatus so exporters can mark "HARGA BELUM TERSEDIA" explicitly.
    // Audit Area C 2026-12-02: sentinel 0 (unitPrice: 0 tanpa status
    // resolved = belum ada harga, bukan Rp0 sah) juga unresolved —
    // sebelumnya lolos sebagai PRICE_RESOLVED dan tercetak 0 di
    // dokumen tender. Nol EKPLISIT berstatus PRICE_RESOLVED (item
    // gratis yang memang dihargai 0) tetap dibedakan, sesuai pin
    // phase2i2/batch4.
    const rawPrice = raw.unitPrice ?? raw.price ?? null;
    const priceNum = rawPrice == null ? null : Number(rawPrice);
    const explicitFree = priceNum === 0 && raw.priceStatus === 'PRICE_RESOLVED';
    const unitPrice =
      priceNum != null && Number.isFinite(priceNum) && (priceNum > 0 || explicitFree) ? priceNum : null;
    const priceStatus =
      unitPrice == null ? 'PRICE_UNRESOLVED' : (raw.priceStatus ?? 'PRICE_RESOLVED');
    // Kuantitas hilang TIDAK dikarang menjadi 1 (sebelumnya item tanpa
    // volume tercetak "1 × harga" seolah terukur), dan satuan hilang
    // tidak dikarang menjadi 'LS'.
    const rawQty = raw.volume ?? raw.quantity ?? raw.qty ?? null;
    const qtyNum = rawQty == null ? null : Number(rawQty);
    const quantity = qtyNum != null && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : null;
    return {
      no: i + 1,
      workItem: raw.code || raw.itemNumber || raw.description || `PEK-${i + 1}`,
      description: raw.description || raw.item || '',
      specification: raw.specification || raw.spec || '',
      unit: raw.unit || '',
      quantity,
      unitPrice,
      priceStatus,
      // Jumlah dihitung ulang deterministik qty × harga; totalPrice
      // tersimpan yang basi (qty/harga berubah sesudahnya) tidak boleh
      // menang atas hitungan yang konsisten dengan barisnya sendiri.
      // Pengecualian: item lump-sum (LS) — total tersimpan adalah
      // harga borongannya sendiri (pin batch4 B4-BOQ-4), qty×harga
      // satuan tidak bermakna di sana.
      amount: (() => {
        const stored = raw.totalPrice ?? raw.amount ?? null;
        const storedNum = stored == null ? null : Number(stored);
        const isLumpSum = /^(ls|lumpsum)$/i.test(String(raw.unit ?? '').replace(/\s+/g, ''));
        if (isLumpSum && storedNum != null && Number.isFinite(storedNum)) return Math.round(storedNum);
        return quantity != null && unitPrice != null ? Math.round(quantity * unitPrice) : null;
      })(),
    };
  });
