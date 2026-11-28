/**
 * chatLanguage — deteksi bahasa pesan pengguna (2026-11-28, English fix).
 *
 * Aturan bahasa jawaban (keputusan owner 2026-11-06, RESPONSE_LANGUAGE_RULE
 * di prompt.ts) berlaku juga untuk balasan DETERMINISTIK: pengguna Inggris
 * dibalas Inggris, Indonesia dibalas Indonesia. Model LLM mengikuti aturan
 * itu dari system prompt; jalur deterministik (RAB langsung, advisory
 * fallback, guard katalog) butuh detektor kecil ini.
 *
 * Aturan: hitung penanda kata fungsi per bahasa; Inggris menang bila
 * jumlah penandanya LEBIH BANYAK dari penanda Indonesia (seri/imbang =
 * Indonesia, bahasa default produk). Satu kata Inggris telanjang
 * ("type 36") ikut terhitung — tapi kalah dari penanda Indonesia lain
 * ("buatkan rab rumah type 36" tetap Indonesia).
 */

export type ChatLanguage = 'id' | 'en';

const EN_MARKERS = new Set([
  'i', 'you', 'we', 'they', 'he', 'she', 'it', 'my', 'your', 'his', 'her', 'their',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'from',
  'can', 'could', 'will', 'would', 'should', 'do', 'does', 'is', 'are', 'was', 'were',
  'have', 'has', 'had', 'want', 'wanna', 'need', 'like', 'please', 'thanks', 'thank',
  'what', 'which', 'when', 'where', 'who', 'how', 'why',
  'make', 'build', 'create', 'generate', 'calculate', 'estimate', 'speak', 'english',
  'house', 'home', 'building', 'type', 'floors', 'floor', 'bedrooms', 'bedroom',
  'bathrooms', 'bathroom', 'million', 'billion', 'money', 'budget', 'hello', 'hi',
]);

const ID_MARKERS = new Set([
  'saya', 'aku', 'kami', 'kita', 'anda', 'kamu', 'dia', 'mereka',
  'yang', 'dan', 'atau', 'dengan', 'untuk', 'dari', 'di', 'ke', 'pada',
  'sudah', 'belum', 'tidak', 'bukan', 'jangan', 'adalah', 'ini', 'itu',
  'mau', 'ingin', 'pengen', 'hendak', 'tolong', 'bisa', 'dapat', 'berapa',
  'buatkan', 'buatin', 'bikinkan', 'bikin', 'buat', 'susun', 'hitung', 'cari',
  'rumah', 'gedung', 'lantai', 'kamar', 'mandi', 'tidur', 'tanah', 'lahan',
  'luas', 'tipe', 'budget', 'anggaran', 'juta', 'miliar', 'rupiah', 'halo', 'hai',
  'sebaiknya', 'rekomendasi', 'saran', 'bagaimana', 'kenapa', 'mengapa', 'kapan',
]);

export function detectChatLanguage(rawText: string): ChatLanguage {
  const words = (rawText ?? '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  let en = 0;
  let id = 0;
  for (const w of words) {
    if (EN_MARKERS.has(w)) en++;
    if (ID_MARKERS.has(w)) id++;
  }
  // "budget" ada di kedua daftar (serapan) — tidak membedakan bahasa.
  return en > id ? 'en' : 'id';
}
