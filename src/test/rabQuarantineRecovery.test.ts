/**
 * rabQuarantineRecovery — regresi B-01 + M-24 + m-01 (audit proyek
 * baru manual 2026-12-01).
 *
 * B-01: payload korup `ezrab_prod_rab_items` dulu hanya di-console.warn
 * lalu flush mount (±400 ms) menimpa satu-satunya salinan item RAB —
 * kehilangan data permanen tanpa jejak. Perbaikan: karantina byte
 * korup seperti dataset lain, flush tidak menimpa kunci yang gagal
 * terkarantina, dan user diberi pemberitahuan + jalan pemulihan.
 *
 * Yang diuji:
 *  1. Helper karantina: payload korup terselamatkan byte-per-byte.
 *  2. Jalur pemulihan: salinan karantina yang masih bisa di-parse
 *     (envelope utuh / array legacy) bisa ditulis kembali dan dimuat.
 *  3. Kontrak sumber ProjectContext: initializer RAB mengarantina,
 *     flush melewati kunci terblokir, pemberitahuan pemulihan ada di
 *     nilai konteks, flush pagehide terpasang (m-01).
 *
 * Dijalankan: npx vitest run src/test/rabQuarantineRecovery.test.ts
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import {
  saveVersioned,
  loadVersioned,
  quarantineCorruptPayload,
} from '../engine/storage/hardenedStorage';

const store: Record<string, string> = {};
function stubWorkingLocalStorage() {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
  });
}
stubWorkingLocalStorage();

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  // Pulihkan stub yang bekerja — tes 4 menggantinya dengan stub pelempar
  // kuota dan stubGlobal bertahan antar-tes.
  stubWorkingLocalStorage();
});

describe('B-01: karantina payload RAB korup', () => {
  it('1. payload korup terdeteksi CORRUPT dengan byte mentah', () => {
    store['ezrab_prod_rab_items'] = '[{"id":"R1","volume":12,';
    const loaded = loadVersioned('ezrab_prod_rab_items');
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      expect(loaded.error).toBe('CORRUPT');
      expect(loaded.raw).toBe('[{"id":"R1","volume":12,');
    }
  });

  it('2. karantina menyelamatkan byte asli persis', () => {
    const raw = '[{"id":"R1","volume":12,';
    store['ezrab_prod_rab_items'] = raw;
    const loaded = loadVersioned('ezrab_prod_rab_items');
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      const qkey = quarantineCorruptPayload('ezrab_prod_rab_items', loaded.raw);
      expect(qkey).not.toBeNull();
      expect(qkey).toContain('ezrab_prod_rab_items.corrupt-');
      expect(store[qkey as string]).toBe(raw);
    }
  });

  it('3. sesudah karantina, flush fallback tidak menghancurkan salinan', () => {
    const raw = 'bukan json sama sekali';
    store['ezrab_prod_rab_items'] = raw;
    const loaded = loadVersioned('ezrab_prod_rab_items');
    if (!loaded.ok) quarantineCorruptPayload('ezrab_prod_rab_items', loaded.raw);
    // Simulasi flush mount: kunci utama ditimpa fallback [].
    saveVersioned('ezrab_prod_rab_items', []);
    const qkeys = Object.keys(store).filter((k) => k.includes('.corrupt-'));
    expect(qkeys.length).toBe(1);
    expect(store[qkeys[0]]).toBe(raw);
  });

  it('4. karantina gagal (kuota) mengembalikan null — pemanggil wajib memblokir flush', () => {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: (k: string) => { delete store[k]; },
      clear: () => {},
    });
    const qkey = quarantineCorruptPayload('ezrab_prod_rab_items', 'korup');
    expect(qkey).toBeNull();
  });
});

describe('Jalur pemulihan dari karantina', () => {
  it('5. envelope utuh di karantina bisa ditulis kembali & dimuat', () => {
    const items = [{ id: 'R1', volume: 3 }, { id: 'R2', volume: 5 }];
    saveVersioned('ezrab_prod_rab_items', items);
    const envelopeRaw = store['ezrab_prod_rab_items'];
    // Kunci utama rusak sesudahnya; salinan karantina = envelope utuh.
    store['ezrab_prod_rab_items'] = '{rusak';
    store['ezrab_prod_rab_items.corrupt-1'] = envelopeRaw;
    // Logika attemptQuarantineRestore: parse → ambil data → saveVersioned.
    const parsed = JSON.parse(store['ezrab_prod_rab_items.corrupt-1']);
    const data = parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
    const saved = saveVersioned('ezrab_prod_rab_items', data);
    expect(saved.ok).toBe(true);
    const loaded = loadVersioned<typeof items>('ezrab_prod_rab_items');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.data).toEqual(items);
  });

  it('6. array legacy di karantina bisa dipulihkan', () => {
    const legacy = [{ id: 'R-OLD' }];
    store['ezrab_prod_rab_items.corrupt-2'] = JSON.stringify(legacy);
    const parsed = JSON.parse(store['ezrab_prod_rab_items.corrupt-2']);
    const data = parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
    expect(saveVersioned('ezrab_prod_rab_items', data).ok).toBe(true);
    const loaded = loadVersioned('ezrab_prod_rab_items');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.data).toEqual(legacy);
  });

  it('7. salinan yang benar-benar korup tidak bisa di-parse (pemulihan jujur gagal)', () => {
    store['ezrab_prod_rab_items.corrupt-3'] = '[{"id":"R1",';
    expect(() => JSON.parse(store['ezrab_prod_rab_items.corrupt-3'])).toThrow();
  });
});

describe('Kontrak sumber ProjectContext (B-01/M-24/m-01)', () => {
  const ctx = readFileSync('src/context/ProjectContext.tsx', 'utf8');

  it('8. initializer RAB mengarantina payload korup (bukan console.warn polos)', () => {
    const rabAt = ctx.indexOf("loadVersioned<RabItem[]>('ezrab_prod_rab_items')");
    expect(rabAt).toBeGreaterThan(-1);
    const region = ctx.slice(rabAt, rabAt + 1200);
    expect(region.includes('quarantineCorruptPayload') || region.includes('recordCorrupt')).toBe(true);
  });

  it('9. flush melewati kunci yang gagal terkarantina', () => {
    expect(ctx.includes('blockedFlushKeysRef')).toBe(true);
    const flushAt = ctx.indexOf('const flushToStorage');
    const region = ctx.slice(flushAt, flushAt + 3000);
    expect(region.includes('blockedFlushKeysRef')).toBe(true);
  });

  it('10. pemberitahuan pemulihan terekspos di nilai konteks', () => {
    expect(ctx.includes('storageRecoveryNotices')).toBe(true);
    expect(ctx.includes('attemptQuarantineRestore')).toBe(true);
    expect(ctx.includes('downloadQuarantineCopy')).toBe(true);
    expect(ctx.includes('dismissStorageRecoveryNotice')).toBe(true);
  });

  it('11. flush pagehide/visibilitychange terpasang (m-01)', () => {
    expect(ctx.includes("'pagehide'") || ctx.includes('"pagehide"')).toBe(true);
    expect(ctx.includes('visibilitychange')).toBe(true);
  });

  it('12. banner pemulihan dirender WorkspaceView', () => {
    const ws = readFileSync('src/components/dashboard/WorkspaceView.tsx', 'utf8');
    expect(ws.includes('StorageRecoveryBanner')).toBe(true);
  });
});
