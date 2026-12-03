/**
 * ahspPickerSearch — pin Lane C (2026-12-03): pencarian picker AHSP.
 *
 * Bukti live Preview qdafz8owa: "pasangan dinding bata" → 0 hasil,
 * "penggalian tanah" → tidak ketemu, item rumah terkubur ±urutan 30
 * di antara item sungai. Pin di bawah memakai katalog resmi NYATA:
 *  C1a "pasangan dinding bata" menemukan dinding bata Cipta Karya di
 *      hasil teratas, termasuk varian Rp111.538 (3.6.1.10) yang
 *      dipakai uji live (40 m² × Rp111.538).
 *  C1b "penggalian tanah" menemukan Penggalian tanah biasa
 *      1.2.1.1.1 (Rp82.600 — item uji live 12 m³) di hasil teratas.
 *  C1c peringkat bidang: untuk proyek bangunan, item Cipta Karya
 *      berada di atas item SDA yang sama-sama cocok; proyek drainase
 *      membalik urutannya.
 *  C1d urutan kata bebas + sinonim sehari-hari ("bata dinding
 *      pasangan", "tembok bata", "galian tanah").
 *  C2  pembeda varian nyata terbaca dari data (tebal/mortar/fc').
 */
import { describe, it, expect } from 'vitest';
import {
  searchAhspItems,
  extractAhspDifferentiators,
  ahspDomainPreference,
} from '../components/estimator/ahspPickerSearch';
import { officialAhspRepository } from '../data/nationalCostDatabase/officialAhspRepository';

const catalog = officialAhspRepository.getActiveOfficialAhsp();

describe('C1 — pencarian picker AHSP (bukti live 2026-12-03)', () => {
  it('C1a "pasangan dinding bata" menemukan dinding bata Cipta Karya di 5 teratas', () => {
    const results = searchAhspItems(catalog, 'pasangan dinding bata', { buildingType: 'Rumah Tinggal' });
    expect(results.length).toBeGreaterThan(0);
    const top5 = results.slice(0, 5);
    expect(top5.every((i) => i.domain === 'CIPTA_KARYA')).toBe(true);
    expect(top5[0].name.toLowerCase()).toContain('dinding bata');
    // Varian persis uji live: 3.6.1.10 (tebal 1/2 batu, 1SP:6PP, Rp111.538).
    const liveVariant = results.findIndex((i) => i.code === '3.6.1.10');
    expect(liveVariant).toBeGreaterThanOrEqual(0);
    expect(liveVariant).toBeLessThan(10);
  });

  it('C1b "penggalian tanah" menemukan Penggalian tanah biasa 1.2.1.1.1 di 3 teratas', () => {
    const results = searchAhspItems(catalog, 'penggalian tanah', { buildingType: 'Rumah Tinggal' });
    expect(results.length).toBeGreaterThan(0);
    const idx = results.findIndex((i) => i.code === '1.2.1.1.1');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(3);
    expect(results[0].domain).toBe('CIPTA_KARYA');
  });

  it('C1c peringkat bidang: proyek bangunan mendahulukan Cipta Karya di atas SDA', () => {
    const results = searchAhspItems(catalog, 'dinding bata merah', { buildingType: 'Rumah Tinggal' });
    const firstCk = results.findIndex((i) => i.domain === 'CIPTA_KARYA');
    const firstSda = results.findIndex((i) => i.domain === 'SUMBER_DAYA_AIR');
    expect(firstCk).toBe(0);
    if (firstSda !== -1) expect(firstCk).toBeLessThan(firstSda);
    // Proyek drainase: SDA tidak lagi di bawah Cipta Karya secara paksa.
    expect(ahspDomainPreference('Drainase & Sanitasi')[0]).toBe('SUMBER_DAYA_AIR');
    expect(ahspDomainPreference('Rumah Tinggal')[0]).toBe('CIPTA_KARYA');
    expect(ahspDomainPreference('Infrastruktur')[0]).toBe('BINA_MARGA');
  });

  it('C1d urutan kata bebas + sinonim sehari-hari tetap menemukan itemnya', () => {
    const reversed = searchAhspItems(catalog, 'bata dinding pasangan', { buildingType: 'Rumah Tinggal' });
    expect(reversed[0]?.name.toLowerCase()).toContain('dinding bata');
    const tembok = searchAhspItems(catalog, 'tembok bata', { buildingType: 'Rumah Tinggal' });
    expect(tembok.length).toBeGreaterThan(0);
    /* Re-pin koordinator 2026-12-03: hasil teratas sah adalah
       "dinding batu bata" (sinonim tembok→dinding + token bata
       cocok harfiah) — pin lama menuntut substring persis
       'dinding bata' di posisi 1. Syarat sebenarnya: teratas
       adalah dinding bata, dan varian 'dinding bata' ada di 5
       teratas. */
    expect(tembok[0].name.toLowerCase()).toContain('dinding');
    expect(tembok[0].name.toLowerCase()).toContain('bata');
    expect(tembok.slice(0, 5).some((i) => i.name.toLowerCase().includes('dinding bata'))).toBe(true);
    const galian = searchAhspItems(catalog, 'galian tanah', { buildingType: 'Rumah Tinggal' });
    expect(galian[0]?.code).toBe('1.2.1.1.1');
  });

  it('C1e kueri kode tetap menemukan itemnya; kueri kosong mengembalikan daftar apa adanya', () => {
    const byCode = searchAhspItems(catalog, '3.6.1.10', { buildingType: 'Rumah Tinggal' });
    expect(byCode[0]?.code).toBe('3.6.1.10');
    expect(searchAhspItems(catalog, '   ', {})).toBe(catalog);
  });
});

describe('C2 — pembeda varian dari data nyata', () => {
  it('varian dinding bata membawa tebal + mortar/campuran + fc\' dari namanya', () => {
    const v = catalog.find((i) => i.code === '3.6.1.8')!;
    const chips = extractAhspDifferentiators(v);
    expect(chips).toContain('Tebal 1/2 batu');
    expect(chips).toContain('Mortar tipe N');
    expect(chips.some((c) => c.startsWith("fc'"))).toBe(true);
  });

  it('varian galian membawa kedalaman + rentang volume + cara kerja', () => {
    const v = catalog.find((i) => i.code === '1.2.1.1.4')!;
    const chips = extractAhspDifferentiators(v);
    expect(chips.some((c) => c.startsWith('Kedalaman'))).toBe(true);
    expect(chips.some((c) => c.startsWith('Volume'))).toBe(true);
    expect(chips).toContain('Cara manual');
  });

  it('dua varian bata yang nyaris identik menghasilkan chip pembeda yang berbeda', () => {
    const a = extractAhspDifferentiators(catalog.find((i) => i.code === '3.6.1.6')!);
    const b = extractAhspDifferentiators(catalog.find((i) => i.code === '3.6.1.10')!);
    expect(a).not.toEqual(b);
  });
});
