/**
 * DOCUMENT STUDIO — Context Adapter (src/ai-tools/document-ai/contextAdapter.ts)
 *
 * Mengambil HANYA field yang benar-benar ada pada objek proyek EZRAB dan
 * profil perusahaan, lengkap dengan provenance (master prompt §E).
 *
 * Aturan keras:
 * - Field yang tidak ada pada tipe sumber TIDAK dikarang dan TIDAK dimasukkan.
 * - Nilai kosong tetap dikembalikan dengan verificationStatus 'missing' —
 *   itu sinyal missing-field detection, bukan celah untuk nilai demo/fallback.
 * - Fungsi murni: tidak membaca storage, tidak memanggil AI.
 */

import type { Project } from '../../types';
import { terbilangIndo } from '../../export/exportDesignSystem';
import type { CompanyProfile } from './companyProfile';
import type { DocTemplateMeta } from './docTemplates';
import { missingRequiredFields } from './docTemplates';
import type { ContextField, MissingFieldInfo } from './types';

/** Baca nilai string dari kunci kandidat pada objek bebas (mis. field
 * kontrak/SPMK proyek yang hanya ada bila benar-benar diisi pada data
 * proyek). Tidak ada kandidat berisi → '' (missing, tidak dikarang). */
function pickString(source: unknown, keys: string[]): string {
  if (!source || typeof source !== 'object') return '';
  const rec = source as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}

export interface CollectContextOptions {
  /** Template terpilih — dipakai untuk konteks keputusan, bukan untuk mengarang field. */
  templateMeta?: DocTemplateMeta;
  /** Sumber yang diizinkan pengguna. Yang false tidak diambil sama sekali. */
  sources: { project: boolean; company: boolean };
}

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function makeField(
  fieldName: string,
  raw: unknown,
  sourceType: ContextField['sourceType'],
  sourceId: string | undefined,
  retrievedAt: string,
): ContextField {
  const value = str(raw);
  return {
    fieldName,
    value,
    sourceType,
    sourceId,
    retrievedAt,
    verificationStatus: value ? 'verified' : 'missing',
  };
}

/**
 * Kumpulkan konteks proyek + perusahaan menjadi ContextField[] ber-provenance.
 * `project`/`companyProfile` boleh null (belum dipilih/belum diisi) — hasilnya
 * daftar kosong untuk sumber itu, bukan nilai pengganti.
 */
export function collectProjectContext(
  project: Project | null | undefined,
  companyProfile: CompanyProfile | null | undefined,
  opts: CollectContextOptions,
): ContextField[] {
  const retrievedAt = new Date().toISOString();
  const out: ContextField[] = [];

  if (opts.sources.project && project) {
    const sid = project.id || undefined;
    const add = (name: string, raw: unknown, st: ContextField['sourceType'] = 'project') =>
      out.push(makeField(name, raw, st, sid, retrievedAt));

    add('namaProyek', project.name);
    add('nomorProyek', project.projectNumber);
    add('namaKlien', project.clientName ?? project.client);
    add('lokasiProyek', project.location);
    add('provinsi', project.province);
    add('kabupatenKota', project.cityRegency);
    add('institusi', project.institution);
    add('jenisKontrak', project.contractType);
    add('sumberDana', project.fundingSource);
    add('namaPemilik', project.ownerName);
    add('konsultanPengawas', project.consultantName);
    add('kontraktorPelaksana', project.contractorName);
    add('tahunAnggaran', project.budgetYear);
    add('tanggalMulai', project.startDate, 'schedule');
    add('tanggalTargetSelesai', project.targetDate, 'schedule');
    // Nilai RAB total dari ringkasan biaya kanonis tersimpan (mesin
    // yang sama dengan dashboard/Rekap — A5); 0/belum ada = missing.
    // A7: nilai terformat "Rp1.089.879.733" (bukan "1089879733") dan
    // basisnya dinyatakan eksplisit agar dokumen/AI tidak mencampur
    // Biaya Langsung dengan Grand Total.
    const grand = project.costSummary?.grandTotal;
    const rabTotal = typeof grand === 'number' && grand > 0 ? grand : project.totalRab;
    const hasRabTotal = typeof rabTotal === 'number' && rabTotal > 0;
    out.push({
      fieldName: 'totalNilaiRab',
      value: hasRabTotal ? `Rp${Math.round(rabTotal as number).toLocaleString('id-ID')}` : '',
      sourceType: 'rab',
      sourceId: sid,
      retrievedAt,
      verificationStatus: hasRabTotal ? 'verified' : 'missing',
    });
    if (hasRabTotal) {
      const cs = project.costSummary as unknown as Record<string, unknown> | undefined;
      const pct = (k: string) => (typeof cs?.[k] === 'number' ? (cs[k] as number) : 0);
      const parts: string[] = [];
      if (pct('overheadPercent') > 0) parts.push(`overhead ${pct('overheadPercent')}%`);
      if (pct('profitPercent') > 0) parts.push(`profit ${pct('profitPercent')}%`);
      if (pct('taxPercent') > 0) parts.push(`PPN ${pct('taxPercent')}%`);
      if (pct('pphPercent') > 0) parts.push(`PPh ${pct('pphPercent')}%`);
      out.push({
        fieldName: 'basisTotalRab',
        value: parts.length > 0
          ? `Grand Total (Biaya Langsung + ${parts.join(' + ')})`
          : 'Grand Total (= Biaya Langsung; overhead, profit, dan pajak 0% sesuai konfigurasi proyek)',
        sourceType: 'rab',
        sourceId: sid,
        retrievedAt,
        verificationStatus: 'verified',
      });
    }
    // Terbilang mesin dari angka total yang SAMA (RISET-2 §2: angka dan
    // huruf tidak boleh divergen) — terbilangIndo sudah memuat kata
    // "Rupiah"; keluaran dinormalkan huruf kecil sesuai kaidah terbilang
    // uang dalam kurung. RAB kosong → missing, tidak pernah dikarang.
    out.push({
      fieldName: 'terbilangTotalRab',
      value: hasRabTotal ? terbilangIndo(Math.round(rabTotal as number)).toLowerCase() : '',
      sourceType: 'rab',
      sourceId: sid,
      retrievedAt,
      verificationStatus: hasRabTotal ? 'verified' : 'missing',
    });
    // Kode proyek untuk penomoran dokumen (RISET-2 §5): nomor proyek
    // bila ada, selain itu id proyek yang nyata pada data proyek.
    add('kodeProyek', str(project.projectNumber) || project.id);
    // Rujukan pendahulu rantai dokumen (RISET-2 §4): nomor kontrak/SPMK
    // HANYA bila benar-benar tersimpan pada data proyek (field langsung
    // atau parameters proyek); struktur Project tidak mendeklarasikan
    // field ini, jadi ketiadaannya = missing, bukan nilai karangan.
    add(
      'nomorKontrakProyek',
      pickString(project, ['nomorKontrak', 'contractNumber', 'nomorSpk', 'spkNumber']) ||
        pickString(project.parameters, ['nomorKontrak', 'contractNumber', 'nomorSpk', 'spkNumber']),
    );
    add(
      'nomorSpmkProyek',
      pickString(project, ['nomorSpmk', 'spmkNumber']) ||
        pickString(project.parameters, ['nomorSpmk', 'spmkNumber']),
    );
  }

  if (opts.sources.company && companyProfile) {
    const sid = companyProfile.id || 'company-profile';
    const add = (name: string, raw: unknown) =>
      out.push(makeField(name, raw, 'company', sid, retrievedAt));
    add('namaPerusahaan', companyProfile.name);
    add('alamatPerusahaan', companyProfile.address);
    add('teleponPerusahaan', companyProfile.phone);
    add('emailPerusahaan', companyProfile.email);
    add('websitePerusahaan', companyProfile.website);
    add('infoPerusahaan', companyProfile.extra);
  }

  return out;
}

const CRITICAL_CONTEXT: Array<{ fieldName: string; label: string; reason: string }> = [
  { fieldName: 'namaProyek', label: 'Nama Proyek', reason: 'Nama proyek belum terisi pada data proyek terpilih.' },
  { fieldName: 'namaPerusahaan', label: 'Nama Perusahaan', reason: 'Nama perusahaan belum terisi pada profil perusahaan — dokumen berkop surat membutuhkannya.' },
];

/**
 * Deteksi field yang belum tersedia:
 * 1. Field wajib template yang belum diisi pengguna (bila fieldValues diberikan).
 * 2. Field konteks kritis (nama proyek; nama perusahaan untuk dokumen berkop)
 *    yang berstatus 'missing' pada konteks terpilih.
 * Tidak ada nilai yang ditebak — yang tidak diketahui dinyatakan belum tersedia.
 */
export function detectMissingFields(
  contextFields: ContextField[],
  templateMeta?: DocTemplateMeta,
  fieldValues?: Record<string, string>,
): MissingFieldInfo[] {
  const out: MissingFieldInfo[] = [];
  const seen = new Set<string>();

  if (templateMeta && fieldValues) {
    const missingLabels = missingRequiredFields(templateMeta, fieldValues);
    for (const label of missingLabels) {
      const def = templateMeta.fields.find((f) => f.label === label);
      const key = def?.key ?? label;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label, reason: `Field wajib template "${label}" belum diisi.` });
    }
  }

  for (const crit of CRITICAL_CONTEXT) {
    const f = contextFields.find((c) => c.fieldName === crit.fieldName);
    // Hanya laporkan bila sumbernya memang dipilih (field ada di daftar) tapi kosong.
    if (f && f.verificationStatus === 'missing' && !seen.has(crit.fieldName)) {
      seen.add(crit.fieldName);
      out.push({ key: crit.fieldName, label: crit.label, reason: crit.reason });
    }
  }

  return out;
}

/** Blok konteks untuk prompt — HANYA field terverifikasi (ada nilainya), dengan label sumber. */
export function formatContextBlock(fields: ContextField[]): string {
  const usable = fields.filter((f) => f.verificationStatus !== 'missing' && f.value.trim());
  if (!usable.length) return '';
  const label: Record<ContextField['sourceType'], string> = {
    project: 'data proyek',
    company: 'profil perusahaan',
    rab: 'rekap RAB tersimpan',
    schedule: 'jadwal proyek',
    document: 'dokumen sumber',
    user: 'masukan pengguna',
  };
  const lines = usable.map((f) => `- ${f.fieldName}: ${f.value} (sumber: ${label[f.sourceType]})`);
  return `KONTEKS TERVERIFIKASI (gunakan persis, jangan diubah/dikarang):\n${lines.join('\n')}`;
}

/**
 * Pengisian terbilang mesin sesudah keluaran AI (cacat verifikasi
 * Push #27): model menulis angka kanonis dari konteks tetapi
 * meninggalkan [ISI: terbilang]. Pengisian ini deterministik dan
 * berpasangan ketat — sebuah [ISI: terbilang] hanya diisi bila blok
 * teks yang memuatnya (paragraf/sel yang sama) benar-benar menyebut
 * angka total kanonis terverifikasi, dan hurufnya diambil dari field
 * konteks terbilangTotalRab (mesin yang sama, angka yang sama).
 * Placeholder yang pasangannya bukan total kanonis (mis. terbilang
 * jumlah bersih BAPP) dibiarkan apa adanya — tidak pernah dikarang.
 */
export function fillMachineTerbilang(html: string, fields: ContextField[]): string {
  const PLACEHOLDER = '[ISI: terbilang]';
  if (!html || !html.includes(PLACEHOLDER)) return html;
  const verified = (name: string): string =>
    fields.find((f) => f.fieldName === name && f.verificationStatus !== 'missing')?.value.trim() || '';
  const totalText = verified('totalNilaiRab');
  const terbilang = verified('terbilangTotalRab');
  if (!totalText || !terbilang) return html;
  const digits = totalText.replace(/[^0-9]/g, '');
  const amount = Number(digits);
  if (!digits || !Number.isFinite(amount) || amount <= 0) return html;
  // Varian penulisan angka yang sah untuk angka yang sama.
  const variants = [
    Math.round(amount).toLocaleString('id-ID'),
    Math.round(amount).toLocaleString('en-US'),
    String(Math.round(amount)),
  ];
  const stripTags = (s: string): string => s.replace(/<[^>]+>/g, ' ');
  let out = '';
  let rest = html;
  for (;;) {
    const idx = rest.indexOf(PLACEHOLDER);
    if (idx < 0) {
      out += rest;
      break;
    }
    // Jendela blok: dari batas blok terakhir (<p/<li/<td/<tr) sebelum
    // placeholder, atau maks. 400 karakter ke belakang.
    const before = rest.slice(0, idx);
    const blockStart = Math.max(
      before.lastIndexOf('<p'),
      before.lastIndexOf('<li'),
      before.lastIndexOf('<td'),
      before.lastIndexOf('<tr'),
      idx - 400,
      0,
    );
    const windowText = stripTags(before.slice(blockStart));
    const paired = variants.some((v) => windowText.includes(v));
    out += before + (paired ? terbilang : PLACEHOLDER);
    rest = rest.slice(idx + PLACEHOLDER.length);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Pembersihan scaffolding badan surat (fix28 cacat 2 & 4)             */
/* ------------------------------------------------------------------ */

interface ScaffoldBlock {
  tag: string;
  raw: string;
  text: string;
}

const scaffoldStripTags = (s: string): string =>
  s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Pecah HTML draf menjadi blok tingkat atas (h/p/ul/ol/table/dll.). */
function splitScaffoldBlocks(html: string): ScaffoldBlock[] {
  const blocks: ScaffoldBlock[] = [];
  const re = /<(h[1-6]|p|ul|ol|table|blockquote|hr)\b[^>]*>(?:[\s\S]*?<\/\1>)?/gi;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(html))) {
    if (m.index > last) {
      const between = html.slice(last, m.index);
      if (between.trim()) blocks.push({ tag: 'raw', raw: between, text: scaffoldStripTags(between) });
    }
    blocks.push({ tag: m[1].toLowerCase(), raw: m[0], text: scaffoldStripTags(m[0]) });
    last = re.lastIndex;
  }
  if (last < html.length) {
    const tail = html.slice(last);
    if (tail.trim()) blocks.push({ tag: 'raw', raw: tail, text: scaffoldStripTags(tail) });
  }
  return blocks;
}

/** Judul seksi: elemen heading, atau paragraf yang seluruhnya tebal. */
function scaffoldHeadingTitle(b: ScaffoldBlock): string | null {
  if (/^h[1-6]$/.test(b.tag)) return b.text;
  if (b.tag === 'p') {
    const inner = b.raw.replace(/^<p\b[^>]*>/i, '').replace(/<\/p>$/i, '').trim();
    if (/^<(strong|b)\b[^>]*>[\s\S]*<\/\1>$/i.test(inner) && b.text.length <= 80) return b.text;
  }
  return null;
}

const normalizeScaffoldTitle = (t: string): string =>
  t
    .toLowerCase()
    .replace(/^\s*(?:\d{1,2}|[a-z])[.)]\s*/, '')
    .replace(/[:.]\s*$/, '')
    .trim();

const META_LABELS = ['nomor', 'lampiran', 'sifat', 'perihal', 'tanggal'];

/** Tabel meta (Uraian|Keterangan berlabel Nomor/Lampiran/...) → baris meta klasik. */
function metaTableToClassicLines(tableRaw: string): string | null {
  const rows: Array<[string, string]> = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(tableRaw))) {
    const cells = [...rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      scaffoldStripTags(c[1]),
    );
    if (cells.length >= 2) rows.push([cells[0], cells.slice(1).join(' ')]);
  }
  const metaRows = rows.filter(([label]) =>
    META_LABELS.includes(label.toLowerCase().replace(/[:.]\s*$/, '')),
  );
  if (metaRows.length === 0) return null;
  const lines = rows
    .filter(([label]) => !/^(uraian|keterangan)$/i.test(label.trim()))
    .map(([label, value]) => {
      const clean = label.replace(/[:.]\s*$/, '').trim();
      const titled = clean.charAt(0).toUpperCase() + clean.slice(1);
      return `${titled}: ${value}`;
    });
  return `<p>${lines.join('<br>')}</p>`;
}

/**
 * Bersihkan scaffolding badan surat dari keluaran AI (fix28 cacat 2):
 * kop surat dirender dari profil di kepala lembar, jadi seksi badan
 * "Kop Perusahaan" yang mengulang nama/alamat/telepon perusahaan
 * dihilangkan; blok meta tampil klasik (baris Nomor/Lampiran/Sifat/
 * Perihal) tanpa judul seksi "Blok Identitas Surat"; judul scaffolding
 * "Isi Penawaran" dibuang tanpa menghilangkan isinya. HTML yang sudah
 * klasik (jalur template) tidak berubah.
 */
export function cleanLetterScaffolding(html: string): string {
  if (!html) return html;
  const blocks = splitScaffoldBlocks(html);
  const out: string[] = [];
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    const title = scaffoldHeadingTitle(b);
    const norm = title ? normalizeScaffoldTitle(title) : '';
    if (/^kop (perusahaan|surat|penyedia)$/.test(norm)) {
      // Lewati seksi kop badan sampai judul sungguhan (h1–h6) berikutnya /
      // awal meta / isi surat. Paragraf tebal nama perusahaan di dalam
      // seksi kop adalah isi kop, bukan judul baru.
      i++;
      while (i < blocks.length) {
        const nb = blocks[i];
        if (/^h[1-6]$/.test(nb.tag)) break;
        if (nb.tag === 'table') break;
        if (/^(nomor|lampiran|sifat|perihal|yth\.?|dengan hormat)/i.test(nb.text)) break;
        i++;
      }
      continue;
    }
    if (/^(blok )?identitas surat$/.test(norm)) {
      i++; // judul scaffolding dibuang
      const nb = blocks[i];
      if (nb && nb.tag === 'table') {
        const classic = metaTableToClassicLines(nb.raw);
        out.push(classic ?? nb.raw);
        i++;
      }
      continue;
    }
    if (/^isi (surat )?penawaran$/.test(norm) || norm === 'isi surat') {
      i++; // judul scaffolding dibuang, isi sesudahnya dipertahankan
      continue;
    }
    out.push(b.raw);
    i++;
  }
  return out.join('');
}

/**
 * Manifes lampiran selalu bernomor (fix28 cacat 4): daftar sesudah
 * pengantar manifes yang ditulis model sebagai bullet (<ul>) atau
 * paragraf polos diubah menjadi <ol> bernomor 1. 2. 3. 4. Daftar
 * non-manifes tidak disentuh; manifes yang sudah <ol> tidak berubah.
 */
export function normalizeManifestNumbering(html: string): string {
  if (!html) return html;
  const blocks = splitScaffoldBlocks(html);
  const isManifestIntro = (text: string): boolean =>
    /manifes\s+lampiran/i.test(text) ||
    /lampiran\s+(berikut|pendukung)/i.test(text) ||
    /^lampiran\s*:$/i.test(text.trim());
  const itemMarker = /^\s*(?:[-•*·]|\d{1,2}[.)])\s+/;
  const out: string[] = [];
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    out.push(b.raw);
    i++;
    if (!isManifestIntro(b.text)) continue;
    const nb = blocks[i];
    if (!nb) break;
    if (nb.tag === 'ul') {
      out.push(nb.raw.replace(/<ul\b/i, '<ol').replace(/<\/ul>/i, '</ol>'));
      i++;
      continue;
    }
    if (nb.tag === 'p') {
      const items: string[] = [];
      let j = i;
      while (j < blocks.length && blocks[j].tag === 'p') {
        const t = blocks[j].text;
        const marked = itemMarker.test(t);
        if (!marked && (t.length > 160 || items.length === 0)) break;
        if (!marked && items.length > 0 && t.length > 120) break;
        const inner = blocks[j].raw
          .replace(/^<p\b[^>]*>/i, '')
          .replace(/<\/p>$/i, '')
          .trim()
          .replace(/^\s*(?:[-•*·]|\d{1,2}[.)])\s+/, '');
        items.push(inner);
        j++;
      }
      if (items.length >= 2 || (items.length === 1 && itemMarker.test(blocks[i].text))) {
        out.push(`<ol>${items.map((it) => `<li>${it}</li>`).join('')}</ol>`);
        i = j;
      }
    }
  }
  return out.join('');
}
