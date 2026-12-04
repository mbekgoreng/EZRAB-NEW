/**
 * RISET-2 (2026-12-04) — fondasi formal & template profesional Document AI:
 * sistem meterai, PHO/FHO, opname kumulatif, BAPP/SPK/kontrak, paket termin,
 * penawaran dua mode, validator formal, dan penomoran dokumen.
 * Jalankan: npx vitest run src/test/docaiRiset2Templates.test.ts
 */
import { describe, it, expect } from 'vitest';
import {
  TEMPLATE_META,
  TEMPLATE_CATEGORIES,
  TEMPLATE_CATEGORY_BY_ID,
  EXTRA_BUILTIN_TEMPLATES,
  resolveTemplate,
  CONTOH_BANNER_HTML,
} from '../ai-tools/document-ai/docTemplates';
import { validateFormalText, normalizeFormalText } from '../ai-tools/document-ai/formalValidator';
import { formatDocumentNumber, romanMonth, documentCodeFor } from '../ai-tools/document-ai/docNumbering';

function allScaffoldsAndSamples(): string[] {
  const out: string[] = [];
  for (const meta of Object.values(TEMPLATE_META)) {
    out.push(meta.scaffold);
    if (meta.sampleHtml) out.push(meta.sampleHtml);
    for (const sub of meta.subtypes ?? []) {
      out.push(sub.scaffold);
      out.push(sub.sampleHtml);
    }
  }
  return out;
}

const NEW_TEMPLATE_IDS = [
  'bapp', 'spk', 'kontrak', 'permohonan-pembayaran', 'invoice-termin', 'kuitansi',
  'mc-0', 'mc-100', 'surat-kuasa', 'surat-tugas', 'surat-keterangan', 'addendum',
  'spmk', 'permohonan-pho', 'pemberitahuan-kahar', 'perpanjangan-waktu',
  'surat-peringatan', 'ba-musyawarah', 'somasi', 'instruksi-kerja',
  'pakta-integritas', 'pernyataan-kesanggupan', 'ba-klarifikasi',
];

describe('RISET-2 fondasi formal', () => {
  it('meterai flag per template: kontrak/SPK wajib, penawaran tidak-wajib, kuitansi tergantung-nilai', () => {
    expect(TEMPLATE_META['kontrak'].meterai).toBe('wajib');
    expect(TEMPLATE_META['spk'].meterai).toBe('wajib');
    expect(TEMPLATE_META['addendum'].meterai).toBe('wajib');
    expect(TEMPLATE_META['surat-kuasa'].meterai).toBe('wajib');
    expect(TEMPLATE_META['surat-penawaran'].meterai).toBe('tidak-wajib');
    expect(TEMPLATE_META['kuitansi'].meterai).toBe('tergantung-nilai');
    expect(TEMPLATE_META['invoice-termin'].meterai).toBe('tidak-wajib');
    // Resolusi subjenis mewarisi flag induk.
    expect(resolveTemplate(TEMPLATE_META['surat-penawaran'], 'pemerintah').meterai).toBe('tidak-wajib');
  });

  it('tidak ada "Kepada Yth." di seluruh sampleHtml/scaffold TEMPLATE_META', () => {
    for (const s of allScaffoldsAndSamples()) {
      expect(s).not.toContain('Kepada Yth.');
      expect(s).not.toContain('atas perhatiannya');
      expect(s).not.toContain('Demikian harap maklum');
    }
  });

  it('contoh surat memakai "Yth." dan penutup kanonis', () => {
    const sample = resolveTemplate(TEMPLATE_META['surat'], 'permohonan').sampleHtml ?? '';
    expect(sample).toContain('Yth.<br>');
    expect(sample).toContain('Demikian surat ini kami sampaikan. Atas perhatian dan kerja sama yang baik, kami ucapkan terima kasih.');
    expect(sample).toContain('Lampiran: 1 (satu) berkas');
  });

  it('field bersama: Sifat surat + komparisi terstruktur tersedia', () => {
    const sifat = TEMPLATE_META['surat'].fields.find((f) => f.key === 'sifatSurat');
    expect(sifat?.type).toBe('select');
    expect(sifat?.options?.map((o) => o.value)).toEqual(['biasa', 'segera', 'rahasia']);
    for (const id of ['kontrak', 'spk', 'surat-kuasa']) {
      const keys = TEMPLATE_META[id].fields.map((f) => f.key);
      for (const k of ['bentukBadan', 'kedudukan', 'nib', 'npwp', 'dasarKewenangan']) {
        expect(keys, `${id}:${k}`).toContain(k);
      }
    }
    expect(TEMPLATE_META['kontrak'].scaffold).toContain('dasar kewenangan');
  });

  it('rantai dokumen: PHO memperingatkan BA pemeriksaan, BAPP memperingatkan opname', () => {
    const pho = resolveTemplate(TEMPLATE_META['berita-acara'], 'pho');
    expect(pho.chainPredecessors).toEqual(['berita-acara:pemeriksaan']);
    expect(TEMPLATE_META['bapp'].chainPredecessors).toEqual(['berita-acara:opname']);
    expect(TEMPLATE_META['invoice-termin'].chainPredecessors).toEqual(['bapp']);
  });
});

describe('RISET-2 BA serah terima & opname', () => {
  it('PHO memuat masa pemeliharaan + skema retensi + punch list berkolom lengkap', () => {
    const pho = resolveTemplate(TEMPLATE_META['berita-acara'], 'pho');
    expect(pho.scaffold.toLowerCase()).toContain('masa pemeliharaan');
    expect(pho.scaffold).toContain('Retensi 5%');
    expect(pho.scaffold).toContain('Jaminan Pemeliharaan 5%');
    expect(pho.scaffold).toContain('1‰');
    const sample = pho.sampleHtml ?? '';
    expect(sample).toContain('PIHAK PERTAMA');
    expect(sample).toContain('Pemberi Tugas');
    expect(sample).toContain('MENGETAHUI');
    expect(sample).toContain('Masa pemeliharaan terhitung sejak tanggal Berita Acara ini');
    for (const col of ['Lokasi', 'Uraian Cacat/Kekurangan', 'Tenggat Perbaikan', 'Status']) {
      expect(sample).toContain(col);
    }
    const keys = pho.fields.map((f) => f.key);
    expect(keys).toContain('hariKeterlambatan');
    expect(keys).toContain('tanggalMulaiPemeliharaan');
    expect(keys).toContain('durasiPemeliharaanBulan');
    expect(keys).toContain('skemaRetensi');
  });

  it('FHO memuat retensi bersih + pelepasan ≤14 hari kerja + masa pertanggungan 10 tahun', () => {
    const fho = resolveTemplate(TEMPLATE_META['berita-acara'], 'fho');
    const sample = fho.sampleHtml ?? '';
    expect(sample).toContain('Retensi bersih');
    expect(sample).toContain('14 (empat belas) hari kerja');
    expect(sample).toContain('10 (sepuluh) tahun');
    expect(fho.scaffold).toContain('retensi bersih');
  });

  it('subjenis serah-terima lama dipertahankan sebagai alias struktur PHO', () => {
    const alias = resolveTemplate(TEMPLATE_META['berita-acara'], 'serah-terima');
    expect(alias.sampleHtml).toContain('Masa pemeliharaan terhitung sejak tanggal Berita Acara ini');
    expect(alias.fields.some((f) => f.key === 'masaPemeliharaan')).toBe(true);
    // Pilihan utama kini PHO (subjenis pertama).
    expect(TEMPLATE_META['berita-acara'].subtypes?.[0].id).toBe('pho');
  });

  it('opname naik kelas: tabel 11 kolom kumulatif + lampiran back-up/uji mutu/foto', () => {
    const opname = resolveTemplate(TEMPLATE_META['berita-acara'], 'opname');
    for (const col of ['Mata Bayar', 'Volume Kontrak', 'Kumulatif Lalu', 'Periode Ini', 'Total Kumulatif', 'Sisa', 'Bobot %', 'Bobot Tercapai %']) {
      expect(opname.sampleHtml).toContain(col);
    }
    expect(opname.scaffold).toContain('back-up volume');
    expect(opname.scaffold).toContain('uji mutu');
    expect(opname.aiGuidance).toContain('HANYA dari data yang diberikan pengguna');
  });
});

describe('RISET-2 template baru', () => {
  it('23 template baru terdaftar dengan contoh CONTOH, meterai, dan kode dokumen', () => {
    for (const id of NEW_TEMPLATE_IDS) {
      const meta = TEMPLATE_META[id];
      expect(meta, id).toBeTruthy();
      expect(meta.meterai, id).toBeTruthy();
      expect(meta.documentCode, id).toBeTruthy();
      expect(meta.reference, id).toBeTruthy();
      const sample = resolveTemplate(meta).sampleHtml ?? '';
      expect(sample.startsWith(CONTOH_BANNER_HTML), id).toBe(true);
      expect(sample, id).toContain('[ISI:');
      expect(meta.aiGuidance ?? '', id).toMatch(/HANYA|jangan|JANGAN/);
      expect(EXTRA_BUILTIN_TEMPLATES.some((t) => t.id === id), id).toBe(true);
      expect(TEMPLATE_CATEGORY_BY_ID[id], id).toBeTruthy();
    }
  });

  it('BAPP scaffold memuat rumus bruto & potongan (uang muka, retensi 5%, denda 1‰)', () => {
    const s = TEMPLATE_META['bapp'].scaffold;
    expect(s).toContain('bruto');
    expect(s).toContain('kumulatif baru');
    expect(s).toContain('kumulatif lalu');
    expect(s).toContain('uang muka proporsional');
    expect(s).toContain('retensi pemeliharaan 5%');
    expect(s).toContain('1‰');
    expect(s).toContain('[ISI: terbilang]');
    expect(TEMPLATE_META['bapp'].sampleHtml).toContain('Nilai tagihan bruto termin ini (a − b)');
  });

  it('SPK memuat denda 1‰, instruksi BAST, dan ambang regulasi tanpa angka hardcode', () => {
    const s = TEMPLATE_META['spk'].scaffold;
    expect(s).toContain('1‰');
    expect(s).toContain('BAST');
    expect(s).toContain('Perpres 46/2025');
    expect(s).toContain('JDIH LKPP');
    const ambang = TEMPLATE_META['spk'].fields.find((f) => f.key === 'ambangNilaiSpk');
    expect(ambang?.label).toContain('Perpres 46/2025');
  });

  it('kontrak memuat hierarki dokumen, klausul penentu, jaminan 5%, kesempatan 50 hari, tangga sengketa', () => {
    const s = TEMPLATE_META['kontrak'].scaffold;
    expect(s).toContain('PASAL 1 Definisi');
    expect(s).toContain('Pasal 47');
    expect(s.toLowerCase()).toContain('hierarki');
    expect(s).toContain('yang berlaku adalah penulisan huruf');
    expect(s).toContain('Jaminan pelaksanaan 5%');
    expect(s).toContain('50 hari');
    expect(s).toContain('Pasal 88');
    expect(s).toContain('14 hari kalender');
    const jenis = TEMPLATE_META['kontrak'].fields.find((f) => f.key === 'jenisKontrak');
    expect(jenis?.options?.map((o) => o.value)).toContain('cost-plus');
    expect(TEMPLATE_META['kontrak'].sampleHtml).toContain('Saksi 1');
  });

  it('paket termin: invoice "Termin N dari M" + DPP 11/12 + PPN 12%; kuitansi meterai >Rp5 jt', () => {
    const inv = TEMPLATE_META['invoice-termin'];
    expect(inv.scaffold).toContain('Termin N dari M');
    expect(inv.scaffold).toContain('11/12');
    expect(inv.scaffold).toContain('12%');
    expect(inv.aiGuidance).toContain('JANGAN menghitung');
    expect(inv.fields.some((f) => f.key === 'dppNilaiLain')).toBe(true);
    expect(inv.fields.some((f) => f.key === 'pphFinal')).toBe(true);
    expect(TEMPLATE_META['kuitansi'].scaffold).toContain('Rp5.000.000');
    expect(TEMPLATE_META['kuitansi'].sampleHtml).toContain('melintasi sebagian meterai');
    expect(TEMPLATE_META['permohonan-pembayaran'].scaffold).toContain('atas nama badan usaha');
  });

  it('MC-0/MC-100 berlabel Mutual Check — bukan Monthly Certificate; MC-0 mengingatkan ambang CCO 10%', () => {
    expect(TEMPLATE_META['mc-0'].scaffold).toContain('bukan Monthly Certificate');
    expect(TEMPLATE_META['mc-100'].scaffold).toContain('bukan Monthly Certificate');
    expect(TEMPLATE_META['mc-0'].scaffold).toContain('10%');
    expect(TEMPLATE_META['mc-0'].sampleHtml).toContain('Volume Ukur Ulang Awal');
    expect(TEMPLATE_META['mc-100'].sampleHtml).toContain('Volume Riil Terpasang');
  });

  it('kategori pembayaran tersedia; SPK/kontrak berkelompok Penawaran dan Tender (RISET-2 §6)', () => {
    const ids = TEMPLATE_CATEGORIES.map((c) => c.id);
    expect(ids).toContain('pembayaran');
    expect(TEMPLATE_CATEGORY_BY_ID['bapp']).toBe('pembayaran');
    expect(TEMPLATE_CATEGORY_BY_ID['kuitansi']).toBe('pembayaran');
    expect(TEMPLATE_CATEGORY_BY_ID['spk']).toBe('penawaran-tender');
    expect(TEMPLATE_CATEGORY_BY_ID['kontrak']).toBe('penawaran-tender');
    expect(TEMPLATE_CATEGORY_BY_ID['addendum']).toBe('surat-administrasi');
    expect(TEMPLATE_CATEGORY_BY_ID['spmk']).toBe('surat-administrasi');
  });
});

describe('RISET-2 penawaran & laporan naik kelas', () => {
  it('penawaran pemerintah memuat manifes lampiran + terbilang + termasuk PPN + SPMK', () => {
    const gov = resolveTemplate(TEMPLATE_META['surat-penawaran'], 'pemerintah');
    const sample = gov.sampleHtml ?? '';
    expect(sample).toContain('Manifes lampiran');
    expect(sample).toContain('[ISI: terbilang]');
    expect(sample).toContain('sudah termasuk PPN');
    expect(sample).toContain('SPMK');
    expect(gov.scaffold).toContain('terbilangTotalRab');
    expect(gov.fields.some((f) => f.key === 'nomorDokumenPemilihan')).toBe(true);
  });

  it('penawaran swasta memuat exclusion list + syarat pembayaran', () => {
    const swasta = resolveTemplate(TEMPLATE_META['surat-penawaran'], 'swasta');
    expect(swasta.sampleHtml).toContain('Yang tidak termasuk');
    expect(swasta.fields.some((f) => f.key === 'lingkupTidakTermasuk')).toBe(true);
    expect(swasta.fields.some((f) => f.key === 'syaratPembayaran')).toBe(true);
  });

  it('laporan mingguan: bobot rencana vs realisasi + deviasi + ambang SCM + look-ahead', () => {
    const s = TEMPLATE_META['laporan-mingguan'].scaffold;
    expect(s).toContain('Bobot Rencana %');
    expect(s).toContain('Deviasi %');
    expect(s).toContain('Show Cause Meeting');
    expect(s).toContain('look-ahead');
    expect(TEMPLATE_META['laporan-mingguan'].sampleHtml).toContain('Look-Ahead Dua Minggu ke Depan');
  });

  it('laporan harian: cuaca per jam + jam hilang + surat jalan + hour meter + bobot', () => {
    const sample = TEMPLATE_META['laporan-harian'].sampleHtml ?? '';
    expect(sample).toContain('Cuaca dan Jam Kerja');
    expect(sample).toContain('Jam Hilang');
    expect(sample).toContain('No. Surat Jalan');
    expect(sample).toContain('Hour Meter');
    expect(sample).toContain('Bobot %');
  });

  it('notulen PCM: agenda 7 butir + tindak lanjut + daftar hadir bertanda tangan + pengingat addendum', () => {
    const pcm = resolveTemplate(TEMPLATE_META['notulen'], 'pcm');
    const sample = pcm.sampleHtml ?? '';
    expect(sample).toContain('Daftar Hadir');
    expect(sample).toContain('Tanda Tangan');
    expect(sample).toContain('addendum');
    expect(pcm.scaffold).toContain('agenda baku 7 butir');
    expect(pcm.scaffold).toContain('MC-0');
  });
});

describe('validator formal', () => {
  it('menolak keras "Kepada Yth." dan frasa terlarang lain', () => {
    const r = validateFormalText('Kepada Yth.\nBapak Direktur\ndi Tempat\n\nDemikian harap maklum. Atas perhatiannya kami ucapkan terima kasih.');
    expect(r.errors.some((e) => e.includes('Yth.'))).toBe(true);
    expect(r.errors.some((e) => e.includes('perhatiannya'))).toBe(true);
    expect(r.errors.some((e) => e.includes('harap maklum'))).toBe(true);
  });

  it('menolak PT. bertitik, kata tak baku berat, dan tanggal numerik ambigu', () => {
    const r = validateFormalText('PT. Maju membayar 5 milyar dengan kwitansi dan materai pada 04/12/2026.\nNo: 12/SPK/2026');
    expect(r.errors.some((e) => e.includes('bertitik'))).toBe(true);
    expect(r.errors.some((e) => e.includes('miliar'))).toBe(true);
    expect(r.errors.some((e) => e.includes('kuitansi'))).toBe(true);
    expect(r.errors.some((e) => e.includes('meterai'))).toBe(true);
    expect(r.errors.some((e) => e.includes('Tanggal numerik'))).toBe(true);
    expect(r.errors.some((e) => e.includes('Nomor'))).toBe(true);
  });

  it('"Bersama ini" tanpa lampiran ditolak; dengan lampiran lolos', () => {
    expect(validateFormalText('Bersama ini kami sampaikan laporan kemajuan.').errors.length).toBeGreaterThan(0);
    expect(validateFormalText('Lampiran: 1 (satu) berkas\nBersama ini kami sampaikan laporan kemajuan.').errors).toEqual([]);
  });

  it('Menimbang/Mengingat di surat biasa ditolak; di naskah keputusan lolos', () => {
    expect(validateFormalText('Menimbang: a. bahwa pekerjaan perlu dilanjutkan.').errors.length).toBeGreaterThan(0);
    expect(validateFormalText('Menimbang: a. bahwa …; MEMUTUSKAN: Menetapkan: KESATU: …').errors).toEqual([]);
  });

  it('peringatan mutu: mohon berlebihan, penawaran tanpa masa berlaku/PPN, komparisi tanpa kewenangan', () => {
    const r = validateFormalText(
      'Surat Penawaran Harga. Kami mohon mohon mohon mohon persetujuan. ' +
      'B. Teladan bertindak untuk dan atas nama PT Contoh Konstruksi.',
    );
    expect(r.warnings.some((w) => w.includes('mohon'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('masa berlaku'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('PPN'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('dasar kewenangan'))).toBe(true);
  });

  it('menormalisasi "materai"→"meterai", PT.→PT, dan kapitalisasi bulan', () => {
    const out = normalizeFormalText('PT. Maju memakai materai dan kwitansi senilai 5 milyar pada 4 desember 2026 untuk projek pondasi.');
    expect(out).toContain('PT Maju');
    expect(out).toContain('meterai');
    expect(out).not.toContain('materai');
    expect(out).toContain('kuitansi');
    expect(out).toContain('miliar');
    expect(out).toContain('Desember');
    expect(out).toContain('proyek');
    expect(out).toContain('fondasi');
    expect(normalizeFormalText('Kepada Yth. Bapak Direktur')).toBe('Yth. Bapak Direktur');
  });

  it('contoh template lolos validator tanpa error', () => {
    for (const id of ['bapp', 'spk', 'kontrak', 'kuitansi', 'surat-kuasa', 'addendum']) {
      const r = validateFormalText(resolveTemplate(TEMPLATE_META[id]).sampleHtml ?? '');
      expect(r.errors, id).toEqual([]);
    }
    const pho = validateFormalText(resolveTemplate(TEMPLATE_META['berita-acara'], 'pho').sampleHtml ?? '');
    expect(pho.errors).toEqual([]);
  });
});

describe('penomoran dokumen', () => {
  it('formatDocumentNumber menghasilkan pola [KODE]/[PROYEK]/[URUT]/[ROMAWI]/[TAHUN]', () => {
    expect(formatDocumentNumber({ code: 'BAPP', projectCode: 'PRJ-2026-001', seq: 7, date: '2026-12-04' }))
      .toBe('BAPP/PRJ-2026-001/007/XII/2026');
    expect(formatDocumentNumber({ code: 'spk', projectCode: 'PRJ-1', seq: 123, date: new Date(2026, 0, 15) }))
      .toBe('SPK/PRJ-1/123/I/2026');
  });

  it('romanMonth memetakan 1–12 dan menolak di luar rentang', () => {
    expect(romanMonth(1)).toBe('I');
    expect(romanMonth(10)).toBe('X');
    expect(romanMonth(12)).toBe('XII');
    expect(() => romanMonth(0)).toThrow(RangeError);
    expect(() => romanMonth(13)).toThrow(RangeError);
  });

  it('documentCodeFor selaras documentCode template', () => {
    expect(documentCodeFor('bapp')).toBe(TEMPLATE_META['bapp'].documentCode);
    expect(documentCodeFor('berita-acara', 'pho')).toBe('BAST');
    expect(documentCodeFor('surat-kuasa')).toBe('SKU');
    expect(documentCodeFor('tidak-ada')).toBeUndefined();
  });
});
