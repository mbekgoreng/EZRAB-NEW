import { describe, it, expect } from 'vitest';
import { resolveTemplatePickerPricing } from '../components/estimator/templatePickerPricing';
import { parametricVolumeEngine } from '../engine/parametricVolumeEngine/parametricVolumeEngine';
import { masterBuildingTemplateRegistry } from '../data/buildingTemplates/masterTemplateRegistry';
import type { MasterBuildingTemplate } from '../data/buildingTemplates/schema/types';

// Regresi audit picker template 2026-10-26: tab "Dari Template" lama membaca
// harga HANYA dari ahspCandidates[0].unitPriceEstimate (kosong di semua
// template) + volume dipatok 1 + cap VERIFIED/'AHSP 2026' palsu.
// Perilaku baru: harga + volume dari ParametricVolumeEngine, dengan koreksi
// kode template ke padanan resmi 2026 (plesteran → 3.7.4, keramik KM →
// 3.9.8.9, jalan → C.37/E.1/E.11). Mencakup KESEPULUH template di dropdown
// (GELOMBANG 2 §17.11, 2026-11-13: T54/T60/T90 ditambahkan ke master
// registry — 7 → 10; hitungan katalog gabungan 183 TIDAK berubah karena
// registry ini berbeda dari katalog RabTemplateService).
describe('templatePickerPricing — semua template', () => {
  const all = masterBuildingTemplateRegistry.getAllTemplates();
  const byId = (id: string) =>
    all.find((t) => t.id === id) as MasterBuildingTemplate;

  it('dropdown berisi 10 template', () => {
    expect(all.length).toBe(10);
  });

  // KEDELAPAN template rumah/ruko BERBAGI daftar kerja HOUSE_TYPE_36_WORK_ITEMS
  // (hanya parameter yang berbeda) — jadi ekspektasi harga/volume sama.
  const houseIds = [
    'template-house-type-36-single-floor',
    'template-house-type-45-single-floor',
    'template-house-type-54-single-floor',
    'template-house-type-60-single-floor',
    'template-house-type-70-single-floor',
    'template-house-type-36-two-floor',
    'template-house-type-90-two-floor',
    'template-shophouse-2-floor',
  ];
  for (const id of houseIds) {
    // MP-B1 (2026-12-01): 31 → 38 item (7 perintilan baru); kloset jongkok
    // A.5.1.1.2 kini berharga pasar (benchmark Rp518.338) sehingga TIDAK
    // ADA lagi item jujur kosong — 38 ber-harga (33 benchmark + 5 official).
    it(`${id}: 38 ber-harga (33 benchmark + 5 official), 0 jujur kosong`, () => {
      const tpl = byId(id);
      const map = resolveTemplatePickerPricing(tpl);
      expect(map.size).toBe(38);
      for (const p of map.values()) expect(p.engineOk).toBe(true);
      const priced = [...map.values()].filter((p) => p.unitPrice != null);
      expect(priced.length).toBe(38);
      expect(priced.filter((p) => p.priceKind === 'BENCHMARK').length).toBe(33);
      const official = [...map.entries()].filter(
        ([, p]) => p.priceKind === 'OFFICIAL',
      );
      expect(official.length).toBe(5);
      for (const [, p] of official) expect(p.priceStatus).toBe('PRICE_RESOLVED');
      // Kode resmi hasil koreksi 2026-10-26.
      const byCode = new Map(
        tpl.workItems.map((w) => [w.defaultAhspCode, map.get(w.stableId)]),
      );
      expect(byCode.get('3.7.4')?.unitPrice).toBeGreaterThan(0);
      expect(byCode.get('3.9.8.9')?.unitPrice).toBeGreaterThan(0);
      // Komposit pasar (perintah user 2026-10-27): benchmark (est.),
      // BUKAN resmi — harga eksak, label estimasi.
      expect(byCode.get('A.4.1.1.28')?.unitPrice).toBe(4000000);
      expect(byCode.get('A.4.1.1.28')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.28')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.4.1.1.35')?.unitPrice).toBe(4500000);
      expect(byCode.get('A.4.1.1.35')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.35')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.4.1.1.36')?.unitPrice).toBe(4500000);
      expect(byCode.get('A.4.1.1.36')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.36')?.priceStatus).toBe('PRICE_ESTIMATED');
      // Harga pasar master (G2 2026-12-01): balok/pelat/tangga lantai 2
      // kini berharga dari tabel benchmark engine (MARKET_ESTIMATE_2026)
      // — BENCHMARK / PRICE_ESTIMATED, BUKAN resmi. Ketiganya TIDAK
      // boleh muncul sebagai OFFICIAL_AHSP / PRICE_RESOLVED.
      expect(byCode.get('A.4.1.1.6')?.unitPrice).toBe(4478641);
      expect(byCode.get('A.4.1.1.6')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.6')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.4.1.1.7')?.unitPrice).toBe(4478641);
      expect(byCode.get('A.4.1.1.7')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.7')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.4.1.1.8')?.unitPrice).toBe(6586763);
      expect(byCode.get('A.4.1.1.8')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.4.1.1.8')?.priceStatus).toBe('PRICE_ESTIMATED');
      // Harga pasar perintilan (MP-B1 2026-12-01): kloset jongkok +
      // keran + shower + sink + hardware pintu — BENCHMARK / PRICE_ESTIMATED,
      // BUKAN resmi. Kloset jongkok A.5.1.1.2 yang dulu "jujur kosong" kini
      // berharga Rp518.338 (INA C2 terpasang).
      // Kloset duduk A.5.1.1.1 (direvisi Rp850.000 → Rp2.041.628, TOTO
      // CW633J terpasang) TIDAK dipin via byCode: tidak ada work item
      // template yang memakai kode itu (template hanya punya jongkok) —
      // dipin langsung di engine di bawah tes ini.
      expect(byCode.get('A.5.1.1.2')?.unitPrice).toBe(518338);
      expect(byCode.get('A.5.1.1.2')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.2')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.6')?.unitPrice).toBe(429673);
      expect(byCode.get('A.5.1.1.6')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.6')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.7')?.unitPrice).toBe(382923);
      expect(byCode.get('A.5.1.1.7')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.7')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.8')?.unitPrice).toBe(512923);
      expect(byCode.get('A.5.1.1.8')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.8')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.9')?.unitPrice).toBe(1875923);
      expect(byCode.get('A.5.1.1.9')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.9')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.10')?.unitPrice).toBe(366923);
      expect(byCode.get('A.5.1.1.10')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.10')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.11')?.unitPrice).toBe(673721);
      expect(byCode.get('A.5.1.1.11')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.11')?.priceStatus).toBe('PRICE_ESTIMATED');
      expect(byCode.get('A.5.1.1.12')?.unitPrice).toBe(772214);
      expect(byCode.get('A.5.1.1.12')?.priceKind).toBe('BENCHMARK');
      expect(byCode.get('A.5.1.1.12')?.priceStatus).toBe('PRICE_ESTIMATED');
      // MP-B1: tidak ada lagi item jujur kosong di template rumah.
      const unpriced = tpl.workItems
        .filter((w) => map.get(w.stableId)?.unitPrice == null)
        .map((w) => w.defaultAhspCode)
        .sort();
      expect(unpriced).toEqual([]);
    });
  }

  // MP-B1 (2026-12-01): kloset duduk A.5.1.1.1 direvisi Rp850.000 →
  // Rp2.041.628 (TOTO CW633J terpasang) di tabel benchmark engine.
  // Kode ini tidak dipakai work item template mana pun (template rumah
  // hanya memakai jongkok A.5.1.1.2), jadi dipin langsung di engine —
  // bukan via byCode picker (yang mengembalikan undefined untuk kode
  // tanpa work item).
  it('benchmark engine: kloset duduk A.5.1.1.1 = Rp2.041.628 (BENCHMARK, bukan resmi)', () => {
    const r = parametricVolumeEngine.resolveUnitPrice('A.5.1.1.1');
    expect(r.unitPrice).toBe(2041628);
    expect(r.resolution).toBe('BENCHMARK');
    expect(r.source).toBe('MARKET_ESTIMATE_2026');
    expect(r.isFabricated).toBe(true);
  });

  it('jalan beton: 3 official (C.37/E.1/E.11), 2 jujur kosong', () => {
    const tpl = byId('template-concrete-road-rigid-pavement');
    const map = resolveTemplatePickerPricing(tpl);
    expect(map.size).toBe(5);
    const byCode = new Map(
      tpl.workItems.map((w) => [w.defaultAhspCode, map.get(w.stableId)]),
    );
    expect(byCode.get('C.37')?.priceKind).toBe('OFFICIAL');
    expect(byCode.get('E.1')?.priceKind).toBe('OFFICIAL');
    expect(byCode.get('E.11')?.priceKind).toBe('OFFICIAL');
    expect(byCode.get('E.11')?.unitPrice).toBe(2071748);
    // Wiremesh + joint sealant: tidak ada item mandiri padanannya di master.
    expect(byCode.get('BM.5.3.1.5')?.unitPrice).toBeNull();
    expect(byCode.get('BM.5.3.1.8')?.unitPrice).toBeNull();
    // Volume mesin jalan (bukan patokan 1): clearing & agregat & beton > 1.
    expect(byCode.get('C.37')?.volume).toBeGreaterThan(1);
    expect(byCode.get('E.11')?.volume).toBeGreaterThan(1);
  });

  it('U-ditch: 7/7 ber-harga benchmark, volume mesin', () => {
    const tpl = byId('template-uditch-drainage');
    const map = resolveTemplatePickerPricing(tpl);
    expect(map.size).toBe(7);
    for (const p of map.values()) {
      expect(p.engineOk).toBe(true);
      expect(p.unitPrice).not.toBeNull();
      expect(p.priceKind).toBe('BENCHMARK');
      expect(p.priceStatus).toBe('PRICE_ESTIMATED');
    }
  });

  it('volume dari quantityRule mesin, bukan patokan 1 (T36)', () => {
    const tpl = byId('template-house-type-36-single-floor');
    const map = resolveTemplatePickerPricing(tpl);
    const byCode = new Map(
      tpl.workItems.map((w) => [w.defaultAhspCode, map.get(w.stableId)]),
    );
    expect(byCode.get('A.2.2.1.9')?.volume).toBe(64); // (6+2)x(6+2)
    expect(byCode.get('A.2.3.1.1')?.volume).toBe(23.04);
    expect(byCode.get('A.4.4.1.1')?.volume).toBe(114);
  });

  it('template tak dikenal / kosong: fallback tanpa throw', () => {
    const fake = {
      id: 'tidak-ada',
      workItems: [
        {
          stableId: 'x-1',
          wbsCode: '01.01',
          name: 'Item X',
          unit: 'm²',
          ahspCandidates: [],
        },
      ],
    } as unknown as MasterBuildingTemplate;
    const m = resolveTemplatePickerPricing(fake);
    expect(m.get('x-1')).toMatchObject({
      volume: 1,
      unitPrice: null,
      engineOk: false,
    });
    expect(resolveTemplatePickerPricing(null).size).toBe(0);
    expect(resolveTemplatePickerPricing(undefined).size).toBe(0);
  });
});
