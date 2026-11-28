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
