/**
 * Catalog-dump guard — daftar template mentah TIDAK BOLEH menjadi jawaban
 * akhir (keputusan owner 2026-11-28 21:09: "saya tidak mau ada jawaban
 * itu hapus aja").
 *
 * Kontrak baru (prompt.ts aturan 17 + service.ts):
 *  - Hasil cari_template_rab adalah DATA: service menyusunnya lewat satu
 *    giliran komposisi tambahan; bila komposisi gagal/kosong/masih
 *    berbentuk daftar → fallback jujur (bukan daftarnya).
 *  - Penjaga bentuk akhir: jawaban berbentuk daftar katalog (dari jalur
 *    mana pun, termasuk model yang menempel daftar sebagai prosa) diganti
 *    fallback.
 *  - Tool lain tidak disentuh: output mereka sudah berbentuk jawaban dan
 *    tetap menjadi jawaban langsung.
 *
 * Dipin di sini:
 *  - Detektor murni: dump 8 baris owner → true; jawaban tersusun yang
 *    hanya MENYEBUT 1–2 template dalam prosa → false; tabel AHSP / tabel
 *    RAB langsung (baris pipa) → false.
 *  - Service (provider di-mock): model memanggil cari_template_rab →
 *    balasan TIDAK PERNAH memuat daftar katalog — baik saat komposisi
 *    berhasil, gagal, maupun saat model menempel daftar sebagai prosa.
 *  - Urutan owner (Inggris) + follow-up advisory Indonesia (200jt /
 *    2 lantai) + urutan "ulang" sesudah RAB langsung: gejala daftar
 *    mentahnya hilang. (Handler repeat deterministik — setLastRabNeeds +
 *    repeat handler — tetap item terpisah yang menunggu keputusan owner;
 *    yang dipin di sini hanya: daftar mentah tidak pernah tampil.)
 *
 * Run: npx vitest run src/test/catalogDumpGuard.test.ts
 */
import { describe, it, expect, afterAll } from 'vitest';
import { aiToolsProviderClient, AiToolsResult } from '../ai-tools/providerClient';
import { ezrabAiService } from '../ai-tools/ezrab-ai/service';
import {
  isCatalogListText,
  countCatalogLines,
  catalogDumpFallbackText,
} from '../ai-tools/ezrab-ai/catalogDumpGuard';

const OWNER_DUMP = [
  '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan',
  '2. Rumah Tinggal Sederhana Tipe 36 (2 Lantai) [HOUSE-T36-2FL] — 25 item pekerjaan',
  '3. Rumah Tinggal Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 25 item pekerjaan',
  '4. Rumah Tinggal Tipe 54 (1 Lantai) [HOUSE-T54-1FL] — 25 item pekerjaan',
  '5. Rumah Tinggal Tipe 60 (1 Lantai) [HOUSE-T60-1FL] — 25 item pekerjaan',
  '6. Rumah Tinggal Tipe 70 (1 Lantai) [HOUSE-T70-1FL] — 25 item pekerjaan',
  '7. Rumah Tinggal Tipe 90 (2 Lantai) [HOUSE-T90-2FL] — 25 item pekerjaan',
  '8. Ruko 2 Lantai [RUKO-2FL] — 25 item pekerjaan',
].join('\n');

describe('isCatalogListText — pure detector', () => {
  it('flags the owner 8-line dump (8 catalog lines)', () => {
    expect(countCatalogLines(OWNER_DUMP)).toBe(8);
    expect(isCatalogListText(OWNER_DUMP)).toBe(true);
  });

  it('flags a 2-line dump that IS the reply (≥50% of lines)', () => {
    const text = [
      '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan',
      '2. Rumah Tinggal Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 25 item pekerjaan',
      'Silakan pilih salah satu.',
    ].join('\n');
    expect(isCatalogListText(text)).toBe(true);
  });

  it('does NOT flag 2 catalog lines buried in mostly-prose text', () => {
    const text = [
      'Berikut dua kandidat yang paling dekat dengan spek Anda.',
      '1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan',
      '2. Rumah Tinggal Tipe 45 (1 Lantai) [HOUSE-T45-1FL] — 25 item pekerjaan',
      'Keduanya memakai AHSP 2026 dan indeks harga DKI Jakarta.',
      'Yang paling cocok adalah Tipe 36 karena luasnya 36 m².',
      'Beri tahu saya budget Anda agar saya bisa hitung totalnya.',
    ].join('\n');
    expect(isCatalogListText(text)).toBe(false);
  });

  it('does NOT flag a composed answer naming one template in prose', () => {
    const text =
      'The best match is Rumah Tinggal Sederhana Tipe 36 (1 Lantai) with 25 work items — Total RAB Rp116.737.891 (PARTIAL). ' +
      'What is the building area or budget?';
    expect(isCatalogListText(text)).toBe(false);
  });

  it('does NOT flag a direct-RAB table (pipe rows)', () => {
    const text = [
      '**PEKERJAAN PERSIAPAN**',
      '| No | Description | Volume | Unit | Unit Price | Amount |',
      '| 1 | Pembersihan Lapangan | 64 | m² | Rp8.712 | Rp557.568 |',
      'Subtotal PEKERJAAN PERSIAPAN: **Rp557.568**',
    ].join('\n');
    expect(isCatalogListText(text)).toBe(false);
  });

  it('does NOT flag an AHSP draft table (pipe rows)', () => {
    const text = [
      '| No | Nama Pekerjaan | Volume | Satuan | Harga Satuan | Jumlah |',
      '| 1 | Galian Tanah Biasa | 10 | m³ | Rp50.000 | Rp500.000 |',
    ].join('\n');
    expect(isCatalogListText(text)).toBe(false);
  });

  it('empty / prose-only text is not a dump', () => {
    expect(isCatalogListText('')).toBe(false);
    expect(isCatalogListText('Baik, saya bantu hitung RAB-nya.')).toBe(false);
  });

  it('fallback texts contain no catalog lines, in both languages', () => {
    expect(isCatalogListText(catalogDumpFallbackText('id'))).toBe(false);
    expect(isCatalogListText(catalogDumpFallbackText('en'))).toBe(false);
    expect(catalogDumpFallbackText('id')).toContain('Tulis lagi spesifikasi RAB');
    expect(catalogDumpFallbackText('en')).toContain("Please restate the estimate you'd like");
  });
});

describe('ezrabAiService.send — catalog list never becomes the reply', () => {
  const original = aiToolsProviderClient.execute.bind(aiToolsProviderClient);
  afterAll(() => {
    (aiToolsProviderClient as any).execute = original;
  });

  const TOOL_CALL_JSON =
    '{"tool":"cari_template_rab","args":{"kata_kunci":"rumah type 36"}}';
  const COMPOSED_EN =
    'The best match for a Type 36 house is Rumah Tinggal Sederhana Tipe 36 (1 Lantai) with 25 work items — Total RAB Rp116.737.891 (PARTIAL). ' +
    'What is the budget?';
  const COMPOSED_ID =
    'Template yang paling cocok adalah Rumah Tinggal Sederhana Tipe 36 (1 Lantai) dengan 25 item pekerjaan — Total RAB Rp116.737.891 (PARSIAL). ' +
    'Berapa budget Anda?';

  /** Stub provider by call order: first call = model turn, second = composition turn. */
  function stubCalls(turns: Array<{ success: boolean; content: string }>) {
    let n = 0;
    (aiToolsProviderClient as any).execute = async (): Promise<AiToolsResult> => {
      const t = turns[Math.min(n, turns.length - 1)];
      n++;
      return { success: t.success, content: t.content, structured: null, requestId: `stub-${n}` };
    };
  }

  it('owner EN sequence: tool call → composed answer, never the catalog', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: true, content: COMPOSED_EN },
    ]);
    const res = await ezrabAiService.send({
      messages: [
        { role: 'user', content: 'can u speak english?' },
        { role: 'assistant', content: 'Yes, I can speak English. How can I help?' },
        {
          role: 'user',
          content:
            'i have money rp 150 million, i want to make house type 36. so can u make the estimate',
        },
      ],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).not.toContain('item pekerjaan');
    expect(res.reply).not.toContain('[HOUSE-');
    expect(res.reply).toContain('Type 36');
  });

  it('Indonesian advisory follow-up "jika saya ada 200jt?": tool call → composed answer', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: true, content: COMPOSED_ID },
    ]);
    const res = await ezrabAiService.send({
      messages: [
        {
          role: 'user',
          content:
            'saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?',
        },
        { role: 'assistant', content: 'Dengan budget Rp100.000.000, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran 26 m² dan tipe 36 (1 lantai) — Total RAB Rp98.438.199 (PARSIAL).' },
        { role: 'user', content: 'jika saya ada 200jt?' },
      ],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).not.toContain('[HOUSE-');
    expect(res.reply).toContain('Tipe 36');
  });

  it('"ulang" after a direct RAB: tool call → composed answer, never the catalog', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: true, content: COMPOSED_ID },
    ]);
    const res = await ezrabAiService.send({
      messages: [
        { role: 'user', content: 'buatkan rab rumah type 36' },
        {
          role: 'assistant',
          content:
            'Baik — berikut RAB awal untuk **Rumah Type 36 (1 lantai, luas total ±36 m²)**.\n\n**Total RAB PARSIAL — BELUM FINAL: Rp116.737.891**',
        },
        { role: 'user', content: 'ulang' },
      ],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    // "25 item pekerjaan" MAY appear in composed prose (a fact about the
    // template) — the dump is defined by the numbered [CODE] lines, not
    // the phrase; the codes themselves must not leak.
    expect(res.reply).not.toContain('[HOUSE-');
  });

  it('composition turn fails → honest fallback, never the catalog (ID)', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: false, content: '' },
    ]);
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'buatkan rab rumah type 36' }],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).toContain('Tulis lagi spesifikasi RAB');
  });

  it('composition turn fails → honest fallback, never the catalog (EN)', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: false, content: '' },
    ]);
    const res = await ezrabAiService.send({
      messages: [
        {
          role: 'user',
          content:
            'i have money rp 150 million, i want to make house type 36. so can u make the estimate',
        },
      ],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).toContain("Please restate the estimate you'd like");
  });

  it('composition turn pastes the list as prose → final guard replaces it with the fallback', async () => {
    stubCalls([
      { success: true, content: TOOL_CALL_JSON },
      { success: true, content: OWNER_DUMP },
    ]);
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'buatkan rab rumah type 36' }],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).not.toContain('[HOUSE-T36-1FL]');
    expect(res.reply).toContain('Tulis lagi spesifikasi RAB');
  });

  it('model prose that pastes the list (no tool call) → final guard replaces it', async () => {
    stubCalls([{ success: true, content: OWNER_DUMP }]);
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'tampilkan template rumah' }],
    });
    expect(res.success).toBe(true);
    expect(isCatalogListText(res.reply)).toBe(false);
    expect(res.reply).not.toContain('[HOUSE-T36-1FL]');
  });
});
