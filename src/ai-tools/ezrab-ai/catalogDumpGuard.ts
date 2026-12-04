/**
 * catalogDumpGuard — the raw template-catalog list must NEVER be the final
 * answer (keputusan owner 2026-11-28 21:09: "saya tidak mau ada jawaban
 * itu hapus aja").
 *
 * The dump's shape is the numbered output of cari_template_rab
 * (tools.ts): "1. Rumah Tinggal Sederhana Tipe 36 (1 Lantai)
 * [HOUSE-T36-1FL] — 25 item pekerjaan". A composed answer that merely
 * NAMES one or two templates in prose must NOT trigger this — the
 * detector requires either ≥3 catalog lines, or ≥2 lines making up
 * ≥50% of the non-empty lines (i.e. the reply IS the list).
 */
import type { ChatLanguage } from './chatLanguage';

/** One line of the raw cari_template_rab list output. */
const CATALOG_LINE_RE = /^\s*\d+[.)]\s+.*\[[A-Z0-9][A-Z0-9-]*\]\s*—\s*\d+\s*item pekerjaan\s*$/;

export function countCatalogLines(text: string): number {
  let n = 0;
  for (const line of (text ?? '').split('\n')) {
    if (CATALOG_LINE_RE.test(line)) n++;
  }
  return n;
}

/** True iff the text IS (substantially) a raw template-catalog dump. */
export function isCatalogListText(text: string): boolean {
  const lines = (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  const n = countCatalogLines(text);
  if (n >= 3) return true;
  if (n >= 2 && n / lines.length >= 0.5) return true;
  return false;
}

/**
 * ASELOLE (2026-12-04) — bentuk dump pencarian AHSP mentah: jawaban
 * yang menyuruh pengguna mempersempit kata kunci alih-alih memilihkan
 * item ("Hasil cocok sebagian…", "kata kunci terlalu umum — N item
 * cocok… Persempit…", atau ≥3 paragraf "Sumber koefisien:" berurutan
 * dari daftar hasil pencarian). Jawaban AHSP yang sah adalah pilihan
 * tersusun (item terpilih + basis + alternatif singkat); bentuk dump
 * tidak boleh menjadi jawaban akhir.
 */
export function isSearchDumpText(text: string): boolean {
  const t = text ?? '';
  if (/Hasil cocok sebagian/i.test(t)) return true;
  if (/Persempit dengan nama pekerjaan/i.test(t)) return true;
  if (/kata kunci[^.]{0,60}terlalu umum[^.]{0,80}\d+\s*item cocok/i.test(t)) return true;
  const provenanceCount = (t.match(/Sumber koefisien:/g) ?? []).length;
  if (provenanceCount >= 3) return true;
  return false;
}

/** Honest replacement for a blocked AHSP search dump. */
export function searchDumpFallbackText(language: ChatLanguage = 'id'): string {
  if (language === 'en') {
    return (
      "I can't show raw search results as an answer. Tell me the work item you need priced " +
      '(for example "stone masonry foundation" or "plastering 1:4") and I will pick the matching AHSP item for you.'
    );
  }
  return (
    'Saya tidak bisa menampilkan daftar hasil pencarian mentah sebagai jawaban. Sebutkan pekerjaan yang mau dicarikan harganya ' +
    '(misalnya "pondasi batu kali" atau "plesteran 1:4") dan saya pilihkan item AHSP yang cocok beserta basis harganya.'
  );
}

/** Honest replacement for a blocked catalog dump — no list, no invented
 *  figures, in the user's language. */
export function catalogDumpFallbackText(language: ChatLanguage = 'id'): string {
  if (language === 'en') {
    return (
      "I can't show the template list as an answer. Please restate the estimate you'd like — " +
      'for example the building type, size, and budget — and I will compose the RAB for you.'
    );
  }
  return (
    'Saya tidak bisa menampilkan daftar template sebagai jawaban. Tulis lagi spesifikasi RAB yang mau dibuat — ' +
    'misalnya jenis bangunan, tipe atau ukuran, dan budget — dan saya akan susunkan RAB-nya.'
  );
}
