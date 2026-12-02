/**
 * Deteksi permintaan pengulangan RAB ("ulang") di Chat AI (2026-12-02).
 *
 * Bug asal (live 2026-11-27): sesudah RAB sukses, "ulang" tidak punya
 * handler deterministik — ia jatuh ke LLM yang mengarang menu klarifikasi,
 * dan afirmasi "iya generate lagi" pun gagal dikenali. Perbaikan owner
 * 2026-12-02: repeat murni dikenali deterministik SEBELUM pipeline LLM;
 * regenerasi dikerjakan mesin EZRAB dari kebutuhan tersimpan (actionRegistry
 * `repeatLastRab`), presentasi tetap disusun AI dari data hasil regenerasi.
 *
 * Klasifikasi tiga arah:
 * - 'pure'        : pengulangan murni ("ulang", "iya generate lagi",
 *                   "generate lagi dong", "repeat") — regenerasi basis
 *                   tersimpan apa adanya.
 * - 'with-change' : kata pengulangan + isi substantif lain ("ulang tapi
 *                   2 lantai", "ulangi dengan kolam 40m2") — BUKAN repeat
 *                   murni; perubahan spek milik jalur kebutuhan, perubahan
 *                   per item milik revisi draft (shouldRouteRepeatWithChangeToRevision).
 * - null          : bukan permintaan pengulangan.
 *
 * Detektor konservatif (pola chatDraftRevision): 'pure' hanya bila ada
 * inti pengulangan DAN seluruh token pesan termasuk kosakata pengulangan.
 * Satu token asing saja → 'with-change' (jatuh ke jalur lain yang lebih
 * tepat) — lebih baik repeat murni terlewat ke jalur normal daripada
 * perintah baru/revisi tertelan sebagai pengulangan.
 */
import {
  hasRevisionComponentNoun,
  looksLikeDraftRevisionRequest,
  looksLikeNeedsSpecCorrection,
  looksLikeNewRabRequest,
} from './chatDraftRevision';

export type RepeatClassification = 'pure' | 'with-change' | null;

/** Token inti pengulangan tunggal. */
const REPEAT_CORE_TOKENS = new Set(['ulang', 'ulangi', 'repeat', 'regenerate', 'redo']);

/** Pasangan/frasa inti pengulangan (token berurutan). */
const REPEAT_CORE_PHRASES: string[][] = [
  ['generate', 'lagi'],
  ['buat', 'lagi'],
  ['buatkan', 'lagi'],
  ['bikin', 'lagi'],
  ['coba', 'lagi'],
  ['buat', 'ulang'],
  ['buatkan', 'ulang'],
  ['bikin', 'ulang'],
  ['generate', 'ulang'],
  ['ulang', 'lagi'],
  ['ulangi', 'lagi'],
  ['do', 'it', 'again'],
  ['generate', 'again'],
  ['try', 'again'],
  ['make', 'again'],
  ['build', 'again'],
];

/**
 * Kosakata yang boleh menyertai pengulangan murni: afirmasi, kesopanan,
 * penunjuk ("yang tadi"), dan kata inti itu sendiri. Token di luar
 * himpunan ini (angka, "tapi", nama komponen, spek) menjadikan pesan
 * 'with-change'.
 */
const REPEAT_VOCAB = new Set([
  // inti
  'ulang', 'ulangi', 'repeat', 'regenerate', 'redo', 'again', 'lagi',
  'generate', 'buat', 'buatkan', 'bikin', 'coba', 'try', 'make', 'build', 'do', 'it',
  // afirmasi & kesopanan
  'iya', 'ya', 'oke', 'ok', 'boleh', 'siap', 'baik', 'setuju', 'gas',
  'dong', 'tolong', 'please', 'nih', 'deh', 'sekali',
  // penunjuk basis
  'rab', 'rabnya', 'yang', 'tadi', 'sama', 'seperti', 'sebelumnya',
  'itu', 'ini', 'draft', 'draf', 'nya', 'the', 'a', 'same', 'one',
]);

function repeatTokens(text: string): string[] {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function hasRepeatCore(tokens: string[]): boolean {
  if (tokens.some((t) => REPEAT_CORE_TOKENS.has(t))) return true;
  if (tokens.length === 1 && tokens[0] === 'again') return true;
  for (const phrase of REPEAT_CORE_PHRASES) {
    for (let i = 0; i + phrase.length <= tokens.length; i += 1) {
      if (phrase.every((w, j) => tokens[i + j] === w)) return true;
    }
  }
  return false;
}

/**
 * Klasifikasikan pesan sebagai pengulangan murni, pengulangan dengan
 * perubahan, atau bukan pengulangan. Lihat header modul.
 */
export function classifyRepeatRequest(text: string): RepeatClassification {
  const tokens = repeatTokens(text);
  if (tokens.length === 0) return null;
  if (!hasRepeatCore(tokens)) return null;
  return tokens.every((t) => REPEAT_VOCAB.has(t)) ? 'pure' : 'with-change';
}

/**
 * Pengulangan dengan perubahan yang berbentuk perubahan PER ITEM
 * ("ulangi dengan kolam 40m2") adalah revisi draft — rencana perubahan
 * AI atas draft aktif. Perubahan SPEK kebutuhan ("ulang tapi 2 lantai",
 * luas/kamar/dimensi) BUKAN: ia milik jalur kebutuhan yang membangun
 * ulang parametrik (pengecualian yang sama dengan detektor revisi,
 * pin D1 2026-11-26). Permintaan RAB baru ("buat lagi rab type 36")
 * juga bukan revisi — ia jatuh ke jalur pembuatan normal.
 */
export function shouldRouteRepeatWithChangeToRevision(msg: string): boolean {
  const t = (msg ?? '').toLowerCase();
  if (looksLikeNeedsSpecCorrection(t)) return false;
  if (looksLikeNewRabRequest(msg)) return false;
  if (looksLikeDraftRevisionRequest(msg)) return true;
  return hasRevisionComponentNoun(msg);
}
