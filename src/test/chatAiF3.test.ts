/**
 * KLASTER F3 — Chat AI robustness regressions.
 * Run: npx vitest run src/test/chatAiF3.test.ts
 *
 * Covers: tool-call scanning (key order, nested args, multi-call, malformed),
 * extractJson prose-bracket safety, browser-path EMPTY_RESPONSE, and the
 * service-level guarantee that raw tool-call JSON / empty replies never
 * reach the user.
 */
import { describe, it, expect, vi, afterAll } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { scanToolCalls, MAX_TOOL_CALLS } from '../ai-tools/ezrab-ai/toolCallParser';
import { aiToolsProviderClient, AiToolsResult } from '../ai-tools/providerClient';
import { ezrabAiService } from '../ai-tools/ezrab-ai/service';
import { renderMarkdown } from '../ai-tools/ezrab-ai/markdown';

describe('scanToolCalls — robust tool-call extraction', () => {
  it('parses the classic tool-first shape', () => {
    const s = scanToolCalls('{"tool":"get_project_total","args":{"projectId":"p1"}}');
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].toolName).toBe('get_project_total');
    expect(s.calls[0].args).toEqual({ projectId: 'p1' });
    expect(s.malformed).toBe(false);
    expect(s.cleanText).toBe('');
  });

  it('parses args BEFORE tool (key order is irrelevant)', () => {
    const s = scanToolCalls('{"args":{"q":"beton"},"tool":"search_items"}');
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].toolName).toBe('search_items');
    expect(s.calls[0].args).toEqual({ q: 'beton' });
  });

  it('keeps NESTED args objects intact (no truncation at first closing brace)', () => {
    const s = scanToolCalls(
      '{"tool":"calc","args":{"spec":{"dims":{"w":2,"h":3}},"qty":4}} lanjutan teks',
    );
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].args).toEqual({ spec: { dims: { w: 2, h: 3 } }, qty: 4 });
    expect(s.cleanText).toBe('lanjutan teks');
  });

  it('extracts multiple sequential calls and caps at MAX_TOOL_CALLS', () => {
    const text = [
      '{"tool":"a","args":{}}',
      '{"tool":"b","args":{"x":1}}',
      '{"tool":"c","args":{}}',
      '{"tool":"d","args":{}}',
    ].join('\n');
    const s = scanToolCalls(text);
    expect(s.calls.map((c) => c.toolName)).toEqual(['a', 'b', 'c']);
    expect(s.calls).toHaveLength(MAX_TOOL_CALLS);
    // Even the un-executed 4th call must not leak as raw JSON.
    expect(s.cleanText).not.toContain('"tool"');
    expect(s.cleanText).not.toContain('"d"');
  });

  it('strips prose around a call but keeps the prose', () => {
    const s = scanToolCalls('Baik, saya cek dulu.\n{"tool":"get_x","args":{}}\nSebentar ya.');
    expect(s.calls).toHaveLength(1);
    expect(s.cleanText).toContain('Baik, saya cek dulu.');
    expect(s.cleanText).toContain('Sebentar ya.');
    expect(s.cleanText).not.toContain('{');
  });

  it('marks unparseable tool JSON as malformed and hides it (never runs with {} args)', () => {
    const s = scanToolCalls('{"tool": "get_x", "args": {"id": p1}}');
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(true);
    expect(s.cleanText).toBe('');
  });

  it('marks a call whose args is not an object as malformed', () => {
    const s = scanToolCalls('{"tool":"get_x","args":"p1"}');
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(true);
  });

  it('does NOT treat unrelated JSON as a tool call', () => {
    const s = scanToolCalls('Hasilnya {"total": 5000, "satuan": "m3"} ya.');
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(false);
    expect(s.cleanText).toContain('{"total": 5000');
  });

  it('plain text passes through untouched', () => {
    const s = scanToolCalls('Halo! Ada yang bisa saya bantu?');
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(false);
    expect(s.cleanText).toBe('Halo! Ada yang bisa saya bantu?');
  });
});

describe('scanToolCalls — DSML tool-call format (kebocoran live 2026-12-14)', () => {
  // Fixture persis pola live 00:03 WIB: satu invoke, tanpa prosa.
  const DSML_SINGLE = [
    '< | DSML | calls>',
    '< | DSML | invoke name="cari_template_rab">',
    '< | DSML | parameter name="args" string="false">{"kata_kunci": "rumah tipe 36"}</ | DSML | parameter>',
    '</ | DSML | invoke>',
    '</ | DSML | calls>',
  ].join('\n');

  // Fixture persis pola live 00:06 WIB: kalimat pembuka + multi invoke.
  const DSML_MULTI = [
    'Baik, spesifikasi sudah lengkap: rumah 1 lantai tipe 36 (36 m²), lokasi Jember, lingkup lengkap, dinding batako, atap asbes, lantai keramik 60×60. Saya cek dulu template dan AHSP yang relevan.',
    '< | DSML | calls>',
    '< | DSML | invoke name="cari_template_rab">',
    '< | DSML | parameter name="args" string="false">{"kata_kunci": "rumah tipe 36 satu lantai"}</ | DSML | parameter>',
    '</ | DSML | invoke>',
    '< | DSML | invoke name="cari_ahsp">',
    '< | DSML | parameter name="args" string="false">{"kata_kunci": "pasangan dinding batako"}</ | DSML | parameter>',
    '</ | DSML | invoke>',
    '< | DSML | invoke name="cari_ahsp">',
    '< | DSML | parameter name="args" string="false">{"kata_kunci": "penutup atap asbes"}</ | DSML | parameter>',
    '</ | DSML | invoke>',
    '< | DSML | invoke name="cari_ahsp">',
    '< | DSML | parameter name="args" string="false">{"kata_kunci": "pemasangan keramik lantai 60×60"}',
    '</ | DSML | parameter>',
    '</ | DSML | invoke>',
    '</ | DSML | calls>',
  ].join('\n');

  it('single DSML invoke diparse jadi panggilan, teks DSML tidak bocor', () => {
    const s = scanToolCalls(DSML_SINGLE);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].toolName).toBe('cari_template_rab');
    expect(s.calls[0].args).toEqual({ kata_kunci: 'rumah tipe 36' });
    expect(s.malformed).toBe(false);
    expect(s.cleanText).toBe('');
    expect(s.cleanText).not.toContain('DSML');
  });

  it('pembuka + multi invoke: prosa utuh, panggilan urut, dibatasi MAX_TOOL_CALLS, DSML hilang', () => {
    const s = scanToolCalls(DSML_MULTI);
    expect(s.calls.map((c) => c.toolName)).toEqual(['cari_template_rab', 'cari_ahsp', 'cari_ahsp']);
    expect(s.calls).toHaveLength(MAX_TOOL_CALLS);
    expect(s.calls[1].args).toEqual({ kata_kunci: 'pasangan dinding batako' });
    expect(s.cleanText).toContain('Baik, spesifikasi sudah lengkap');
    expect(s.cleanText).not.toContain('DSML');
    expect(s.cleanText).not.toContain('kata_kunci');
  });

  it('DSML args rusak → malformed, TIDAK dijalankan, teks dibuang', () => {
    const s = scanToolCalls(
      'Sebentar ya.\n< | DSML | invoke name="cari_ahsp">< | DSML | parameter name="args" string="false">{rusak}</ | DSML | parameter></ | DSML | invoke>',
    );
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(true);
    expect(s.cleanText).toBe('Sebentar ya.');
  });

  it('DSML terpotong tanpa penutup → malformed, sisa blok tidak tampil', () => {
    const s = scanToolCalls(
      'Baik.\n< | DSML | calls>\n< | DSML | invoke name="cari_ahsp">\n< | DSML | parameter name="args" string="false">{"kata_kunci": "beton"}',
    );
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(true);
    expect(s.cleanText).toBe('Baik.');
  });

  it('varian fullwidth ｜ dan function_calls juga diparse', () => {
    const s = scanToolCalls(
      '<｜DSML｜function_calls><｜DSML｜invoke name="cari_harga"><｜DSML｜parameter name="args" string="false">{"kata_kunci":"semen"}</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜function_calls>',
    );
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].toolName).toBe('cari_harga');
    expect(s.calls[0].args).toEqual({ kata_kunci: 'semen' });
    expect(s.cleanText).toBe('');
  });

  it('teks normal tanpa DSML tetap utuh persis', () => {
    const text = 'Estimasi rumah tipe 36 sekitar Rp126.271.601. Mau saya susunkan RAB-nya?';
    const s = scanToolCalls(text);
    expect(s.calls).toHaveLength(0);
    expect(s.malformed).toBe(false);
    expect(s.cleanText).toBe(text);
  });
});

describe('renderMarkdown — chat bubble rendering', () => {
  it('multi-line paragraph renders a real <br/>, never the literal text "<br/>"', () => {
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, ...renderMarkdown('baris satu\nbaris dua')));
    expect(html).toContain('baris satu<br/>baris dua');
    expect(html).not.toContain('&lt;br');
  });

  it('quoted text keeps its quote marks and is NOT rewritten into bold', () => {
    const html = renderToStaticMarkup(
      React.createElement(React.Fragment, null, ...renderMarkdown('Dokumen "Berita Acara" sudah siap.')),
    );
    // Penyesuaian hardening renderer (2026-11-08): renderer kini React
    // nodes (tanpa dangerouslySetInnerHTML) sehingga SSR menserialisasi
    // text node '"' sebagai &quot; — TEKS TERLIHAT pengguna identik.
    // Asersi menilai teks terlihat (decode entitas serialisasi SSR),
    // bukan serialisasi HTML mentah; makna asersi (kutip utuh, tidak
    // menjadi bold) tidak berubah. Dijaga juga oleh chatRendering A13.
    const visibleText = html.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    expect(visibleText).toContain('"Berita Acara"');
    expect(html).not.toContain('<strong>Berita Acara</strong>');
  });

  it('real **bold** still renders as bold', () => {
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, ...renderMarkdown('Total **Rp 5.000** ya.')));
    expect(html).toContain('<strong>Rp 5.000</strong>');
  });
});

describe('extractJson — prose brackets cannot hijack the payload', () => {
  it('ignores a bracketed prose word before an object payload', () => {
    const v = aiToolsProviderClient.extractJson('Catatan [sementara]: {"total": 42}');
    expect(v).toEqual({ total: 42 });
  });

  it('a tiny prose array does not beat the real object payload', () => {
    const v = aiToolsProviderClient.extractJson('lihat [1] lalu {"items":[1,2,3]}');
    expect(v).toEqual({ items: [1, 2, 3] });
  });

  it('extracts an array payload surrounded by prose', () => {
    const v = aiToolsProviderClient.extractJson('Daftar: [{"a":1},{"a":2}] selesai.');
    expect(v).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('handles fenced JSON and trailing commas (existing callers keep working)', () => {
    expect(aiToolsProviderClient.extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(aiToolsProviderClient.extractJson('{"a":1,}')).toEqual({ a: 1 });
  });

  it('still throws on true garbage', () => {
    expect(() => aiToolsProviderClient.extractJson('tidak ada json di sini')).toThrow();
  });
});

describe('providerClient browser path — EMPTY_RESPONSE on empty success', () => {
  const realFetch = globalThis.fetch;
  // G2: setup `window` di SINI (badan describe), bukan di beforeAll.
  // providerClient memilih jalur browser per panggilan bila `window`
  // terdefinisi; beforeAll di runner shim verifikasi (runner-bat.mjs)
  // adalah noop, sehingga setup lama tidak pernah jalan dan ketiga tes
  // ini jatuh ke jalur Node (adapter offline 'Offline test fallback
  // response'). Badan describe dieksekusi saat koleksi di vitest asli
  // MAUPUN shim — sebelum tes pertama blok ini berjalan — jadi
  // semantiknya identik dengan beforeAll di kedua runner. afterAll
  // dipertahankan untuk kebersihan di vitest asli (noop di shim;
  // tiap suite jalan di prosesnya sendiri sehingga tidak bocor).
  (globalThis as any).window = (globalThis as any).window ?? {};
  afterAll(() => {
    delete (globalThis as any).window;
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  function stubFetchJson(body: unknown, ok = true, status = 200) {
    globalThis.fetch = vi.fn(async () => ({
      ok,
      status,
      json: async () => body,
    })) as any;
  }

  it('whitespace-only content on HTTP 200 becomes EMPTY_RESPONSE, not success', async () => {
    stubFetchJson({ success: true, content: '   \n  ', requestId: 'r1' });
    const res: AiToolsResult = await aiToolsProviderClient.execute({
      productId: 'EZRAB_AI',
      prompt: 'halo',
    });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.errorCode).toBe('EMPTY_RESPONSE');
  });

  it('missing content on HTTP 200 becomes EMPTY_RESPONSE', async () => {
    stubFetchJson({ success: true, requestId: 'r2' });
    const res = await aiToolsProviderClient.execute({ productId: 'EZRAB_AI', prompt: 'halo' });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.errorCode).toBe('EMPTY_RESPONSE');
  });

  it('real content still succeeds on the browser path', async () => {
    stubFetchJson({ success: true, content: 'Halo juga!', requestId: 'r3' });
    const res = await aiToolsProviderClient.execute({ productId: 'EZRAB_AI', prompt: 'halo' });
    expect(res.success).toBe(true);
    if (res.success) expect(res.content).toBe('Halo juga!');
  });
});

describe('ezrabAiService.send — user never sees raw tool JSON or an empty bubble', () => {
  const original = aiToolsProviderClient.execute.bind(aiToolsProviderClient);
  afterAll(() => {
    (aiToolsProviderClient as any).execute = original;
  });

  function stubExecute(content: string) {
    (aiToolsProviderClient as any).execute = async (): Promise<AiToolsResult> => ({
      success: true,
      content,
      structured: null,
      requestId: 'stub',
    });
  }

  it('malformed tool call → clear fallback, no raw JSON, tool NOT executed', async () => {
    stubExecute('{"tool": "get_project_total", "args": {"id": rusak}}');
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'berapa total proyek?' }],
    });
    expect(res.success).toBe(true);
    expect(res.reply).not.toContain('"tool"');
    expect(res.reply).toContain('tidak dapat dipahami');
    expect(res.toolCalls).toBeUndefined();
  });

  it('DSML mentah dari model tidak pernah menjadi reply (kebocoran 2026-12-14)', async () => {
    stubExecute(
      '< | DSML | calls>\n< | DSML | invoke name="tool_tidak_dikenal_xyz">\n< | DSML | parameter name="args" string="false">{"kata_kunci": "rumah tipe 36"}</ | DSML | parameter>\n</ | DSML | invoke>\n</ | DSML | calls>',
    );
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'berapa estimasi biaya rumah 1 lantai tipe 36?' }],
    });
    expect(res.reply).not.toContain('DSML');
    expect(res.reply).not.toContain('kata_kunci');
    expect(res.reply.trim()).not.toBe('');
  });

  it('whitespace-only model content → structured EMPTY_RESPONSE failure', async () => {
    stubExecute('   ');
    const res = await ezrabAiService.send({
      messages: [{ role: 'user', content: 'halo' }],
    });
    expect(res.success).toBe(false);
    expect(res.errorCode).toBe('EMPTY_RESPONSE');
    expect(res.reply.trim()).not.toBe('');
  });
});
