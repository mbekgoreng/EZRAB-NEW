import { describe, it, expect } from 'vitest';
import { EZRAB_AI_TOOLS } from '../ai-tools/ezrab-ai/tools';
import { listUnifiedTemplates } from '../services/rabTemplateCatalogAdapter';
import { RabTemplateService } from '../services/rabTemplateService';
import { masterBuildingTemplateRegistry } from '../data/buildingTemplates/masterTemplateRegistry';
import { isCatalogListText } from '../ai-tools/ezrab-ai/catalogDumpGuard';

// G6 (2026-11-30, audit Template RAB §7 butir 6): cari_template_rab
// diperluas dari 10 master registry ke SELURUH katalog — daftar gabungan
// listUnifiedTemplates (187 entri = 183 katalog + 4 master-only).
//
// Yang dipin di sini (mekanisme, bukan angka milik kelompok lain):
//  - tool mengembalikan template KATALOG (bukan hanya master);
//  - katalog adalah patokan isi: jumlah item tampil = jumlah komponen
//    katalog (dibaca live dari service — angka itu milik data template,
//    dan G2 2026-11-30 sedang mengembangkannya 32 → 60; tes ini TIDAK
//    mem-pin angka absolutnya), BUKAN jumlah workItems master;
//  - dedup: 6 pasangan KNOWN_COUNTERPARTS muncul sekali (versi katalog),
//    plus 3 tabrakan kode tak-terdaftar (T54/T60/T90-2FL) juga muncul
//    sekali — katalog menang atas master (dedup lapis tool di tools.ts);
//  - master-only (ruko) tetap terjangkau;
//  - format output TIDAK berubah sehingga catalogDumpGuard tetap mengenalinya
//    sebagai daftar katalog (DATA untuk disusun LLM, bukan jawaban mentah);
//  - fallback AHSP + NOT_FOUND tetap hidup untuk spek tanpa template.
function invokeTemplate(q: string): string {
  const tool = EZRAB_AI_TOOLS.find((t) => t.name === 'cari_template_rab');
  expect(tool).toBeDefined();
  return String((tool as any).invoke({ kata_kunci: q }));
}

/** Kode tampil "[KODE]" di tiap baris hasil tool. */
function resultCodes(out: string): string[] {
  return [...out.matchAll(/\[([A-Z0-9-]+)\]/g)].map((m) => m[1]);
}

/** Jumlah komponen katalog live (patokan isi) untuk satu id template. */
function catalogComponentCount(id: string): number {
  const t = RabTemplateService.getInstance().getTemplateById(id);
  expect(t).toBeDefined();
  return t!.components.length;
}

/** Jumlah workItems master live (hanya untuk membedakan dari katalog). */
function masterWorkItemCount(code: string): number {
  const m = masterBuildingTemplateRegistry.getTemplateById(code) as any;
  expect(m).toBeDefined();
  return m.workItems.length;
}

describe('G6 — cari_template_rab menjangkau SELURUH katalog 183', () => {
  it('paving/hotel/jembatan: mengembalikan template katalog, bukan hanya master', () => {
    expect(invokeTemplate('paving')).toContain('[PAV-KOMPLEK-6CM]');
    expect(invokeTemplate('hotel')).toContain('[BLD-HOTEL-CITY]');
    expect(invokeTemplate('jembatan')).toContain('[BRG-GIRDER-20M]');
    expect(invokeTemplate('kolam renang')).toContain('[SPT-SWIMMING-POOL]');
  });

  it('rumah type 36: katalog sebagai patokan isi (komponen katalog, bukan workItems master)', () => {
    const n = catalogComponentCount('HOUSE-T36-1FL');
    const out = invokeTemplate('rumah type 36');
    expect(out).toContain(`Rumah Type 36 (1 Lantai) [HOUSE-T36-1FL] — ${n} item pekerjaan`);
    expect(out).toContain(`Rumah Type 36 (2 Lantai) [HOUSE-T36-2FL] — ${catalogComponentCount('HOUSE-T36-2FL')} item pekerjaan`);
    // Entri master-nya (nama master "Rumah Tinggal Sederhana …") tidak
    // boleh muncul terpisah — ia sudah digabung ke entri katalog.
    expect(out).not.toContain('Rumah Tinggal Sederhana Tipe 36');
    expect(out).not.toContain(`— ${masterWorkItemCount('HOUSE-T36-1FL')} item pekerjaan`);
  });

  it('dedup KNOWN_COUNTERPARTS: jalan beton + u-ditch muncul sekali, versi katalog', () => {
    const road = invokeTemplate('jalan beton');
    expect(resultCodes(road).filter((c) => c === 'INFRA-ROAD-RIGID')).toHaveLength(1);
    expect(road).toContain(`[INFRA-ROAD-RIGID] — ${catalogComponentCount('INFRA-ROAD-RIGID')} item pekerjaan`);
    expect(road).not.toContain('[INFRA-ROAD-CONCRETE]');
    const ditch = invokeTemplate('drainase u-ditch');
    expect(resultCodes(ditch).filter((c) => c === 'SDA-DRAIN-UDITCH')).toHaveLength(1);
    expect(ditch).toContain(`[SDA-DRAIN-UDITCH] — ${catalogComponentCount('SDA-DRAIN-UDITCH')} item pekerjaan`);
    expect(ditch).not.toContain('[DRAIN-UDITCH]');
    const t36 = invokeTemplate('rumah type 36');
    expect(resultCodes(t36).filter((c) => c === 'HOUSE-T36-1FL')).toHaveLength(1);
    expect(resultCodes(t36).filter((c) => c === 'HOUSE-T36-2FL')).toHaveLength(1);
  });

  it('dedup lapis tool: T54/T60/T90 tidak ganda — katalog menang atas master', () => {
    for (const [q, code, masterName] of [
      ['rumah tinggal menengah tipe 54', 'HOUSE-T54-1FL', 'Rumah Tinggal Menengah Tipe 54'],
      ['rumah tinggal menengah tipe 60', 'HOUSE-T60-1FL', 'Rumah Tinggal Menengah Tipe 60'],
      ['rumah tinggal tipe 90', 'HOUSE-T90-2FL', 'Rumah Tinggal Menengah Tipe 90'],
    ] as const) {
      const out = invokeTemplate(q);
      expect(resultCodes(out).filter((c) => c === code)).toHaveLength(1);
      expect(out).toContain(`[${code}] — ${catalogComponentCount(code)} item pekerjaan`);
      expect(out).not.toContain(masterName);
    }
  });

  it('master-only tetap terjangkau: ruko [RUKO-2FL]', () => {
    const out = invokeTemplate('ruko');
    expect(out).toContain(
      `Rumah Toko (Ruko) Komersial 2 Lantai (4.5x12m) [RUKO-2FL] — ${masterWorkItemCount('RUKO-2FL')} item pekerjaan`,
    );
  });

  it('daftar gabungan: 187 entri = 183 katalog + 4 master-only, 6 counterpart', () => {
    const all = listUnifiedTemplates();
    expect(all).toHaveLength(187);
    expect(all.filter((e) => e.source === 'CATALOG')).toHaveLength(183);
    expect(all.filter((e) => e.source === 'MASTER_REGISTRY')).toHaveLength(4);
    const counterparts = all.filter((e) => e.counterpartId);
    expect(counterparts).toHaveLength(6);
    expect(counterparts.map((e) => e.id).sort()).toEqual([
      'HOUSE-T36-1FL',
      'HOUSE-T36-2FL',
      'HOUSE-T45-1FL',
      'HOUSE-T70-1FL',
      'INFRA-ROAD-RIGID',
      'SDA-DRAIN-UDITCH',
    ]);
  });

  it('tidak ada kode ganda dalam satu hasil, untuk sebaran kueri', () => {
    for (const q of [
      'paving', 'gudang', 'kandang sapi', 'rumah type 36', 'jalan beton',
      'drainase u-ditch', 'hotel', 'jembatan', 'kolam renang', 'pipa',
      'rumah tinggal menengah tipe 54', 'rumah tinggal menengah tipe 60',
      'rumah tinggal tipe 90', 'ruko', 'lift', 'tandon air',
    ]) {
      const codes = resultCodes(invokeTemplate(q));
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('format output tetap dikenali catalogDumpGuard (daftar = DATA, bukan jawaban)', () => {
    expect(isCatalogListText(invokeTemplate('paving'))).toBe(true);
    expect(isCatalogListText(invokeTemplate('rumah type 36'))).toBe(true);
    expect(isCatalogListText(invokeTemplate('jalan beton'))).toBe(true);
  });

  it('fallback AHSP + NOT_FOUND tetap hidup untuk spek tanpa template', () => {
    const draft = invokeTemplate('acian');
    expect(draft.startsWith('Draf RAB — acian')).toBe(true);
    expect(draft).toContain('[3.7.8]');
    const none = invokeTemplate('zzzzqqqq');
    expect(none).toContain('Tidak ada template RAB maupun item AHSP');
  });
});
