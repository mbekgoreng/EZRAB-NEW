/**
 * lastWbsGroup — pin Lane C3 (2026-12-03): kelompok WBS picker persisten.
 *
 * Bukti live: picker selalu kembali ke "Pekerjaan Persiapan &
 * Bowplank" setiap dibuka. Pin: kelompok terakhir tersimpan per
 * proyek dipakai pada pembukaan berikutnya; konteks eksplisit header
 * kelompok tetap menang; kelompok tersimpan yang sudah dihapus tidak
 * dihidupkan kembali.
 */
import { describe, it, expect } from 'vitest';
import {
  readLastWbsGroup,
  recordLastWbsGroup,
  resolveInitialWbsGroup,
  type WbsGroupStorage,
} from '../components/estimator/lastWbsGroup';
import { WORK_CATEGORIES } from '../data/mockData';

function memoryStorage(): WbsGroupStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

describe('C3 — kelompok WBS terakhir persisten per proyek', () => {
  it('kelompok tersimpan dipakai pada pembukaan picker berikutnya', () => {
    const storage = memoryStorage();
    recordLastWbsGroup('proj-1', 'Pekerjaan Dinding & Plesteran', storage);
    const stored = readLastWbsGroup('proj-1', storage);
    expect(stored).toBe('Pekerjaan Dinding & Plesteran');
    const initial = resolveInitialWbsGroup({ stored, allowed: [...WORK_CATEGORIES] });
    expect(initial).toBe('Pekerjaan Dinding & Plesteran');
  });

  it('konteks eksplisit header kelompok menang atas kelompok tersimpan', () => {
    const initial = resolveInitialWbsGroup({
      explicit: 'Pekerjaan Tanah & Pondasi',
      stored: 'Pekerjaan Dinding & Plesteran',
      allowed: [...WORK_CATEGORIES],
    });
    expect(initial).toBe('Pekerjaan Tanah & Pondasi');
  });

  it('kelompok tersimpan yang sudah tidak dikenal dilewati ke bawaan', () => {
    const initial = resolveInitialWbsGroup({
      stored: 'Kelompok Sudah Dihapus',
      allowed: [...WORK_CATEGORIES],
    });
    expect(initial).toBe('Pekerjaan Persiapan & Bowplank');
  });

  it('persistensi terpisah per proyek; proyek lain tidak ikut berubah', () => {
    const storage = memoryStorage();
    recordLastWbsGroup('proj-1', 'Pekerjaan Atap & Rangka Baja Ringan', storage);
    expect(readLastWbsGroup('proj-2', storage)).toBeNull();
    expect(readLastWbsGroup('proj-1', storage)).toBe('Pekerjaan Atap & Rangka Baja Ringan');
  });

  it('tanpa simpanan: filter kategori aktif dipakai, lalu bawaan', () => {
    expect(resolveInitialWbsGroup({
      stored: null,
      filterCategory: 'Pekerjaan Pengecatan',
      allowed: [...WORK_CATEGORIES],
    })).toBe('Pekerjaan Pengecatan');
    expect(resolveInitialWbsGroup({ allowed: [...WORK_CATEGORIES] }))
      .toBe('Pekerjaan Persiapan & Bowplank');
  });
});
