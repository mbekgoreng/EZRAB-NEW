/**
 * composedReply.ts — LLM SEBAGAI PEMBACA, EZRAB SEBAGAI DATA
 * (2026-11-29, perintah owner "buat total jawab pakai ai aja. template
 * ezrab buat pendukung" + penyempurnaan "ai sebagai pembaca, ezrab
 * sebagai data untuk menjawab").
 *
 * Pembagian kerja yang eksplisit dan berlaku untuk SEMUA jawaban Chat AI:
 * - AI (LLM) = PEMBACA: membaca + memahami pesan pengguna — apa yang
 *   diminta, fakta apa yang sudah disebut, data apa yang masih kurang,
 *   data apa yang dibutuhkan untuk menjawab — lalu MENYUSUN jawabannya.
 * - EZRAB = DATA: skill, database md, template, AHSP 2026, harga, dan
 *   mesin hitungan adalah SATU-SATUNYA sumber fakta dan angka. Model
 *   tidak pernah menjawab dari pengetahuannya sendiri; bila suatu fakta
 *   tidak ada di data, ia harus mengatakan tidak ada di data, bukan
 *   mengarang.
 *
 * Mekanisme (generalisasi pola advisory Full AI, Push #9): registry
 * menghitung DATA deterministik dulu (tabel RAB, total, kandidat
 * advisory, seleksi Tahap 1, ...), lalu membangun prompt grounding
 * (PERTANYAAN + PEMAHAMAN hasil baca + DATA EZRAB + aturan jawab) yang
 * dikirim view ke pipeline Chat AI. Jawaban tersusun digerbang angka
 * (semua figure grounding harus muncul digit-per-digit) + penjaga dump
 * katalog; bila gagal → fallback deterministik + tombol yang sama.
 * Tidak pernah diam, tidak pernah dump katalog mentah.
 *
 * Yang TETAP deterministik (bukan prosa): DATA itu sendiri — baris tabel
 * RAB, total, label PARSIAL, tombol Lanjut/Push, seleksi Tahap 1 — yang
 * dilampirkan verbatim sesudah prosa tersusun (appendBlock), bukan
 * disusun ulang oleh model. Fallback error/kosong juga deterministik.
 */
import { replyContainsFigure } from './budgetAdvisory';
import { isCatalogListText } from './catalogDumpGuard';
import type { ChatLanguage } from './chatLanguage';
import type { ChatActionButton } from './actionRegistry';

/** Payload sekali-pakai yang dititipkan view ke pengiriman Full AI:
 *  fallback + tombol + angka grounding + blok data verbatim. */
export interface ComposedPayload {
  fallbackMessage: string;
  actions: ChatActionButton[];
  /** Angka (uang) yang WAJIB muncul digit-per-digit di jawaban tersusun. */
  figures: number[];
  /** Blok data deterministik yang dilampirkan verbatim SESUDAH prosa
   *  tersusun (tabel RAB / tabel draft / blok pilihan) — tidak pernah
   *  disusun ulang oleh model. */
  appendBlock?: string;
}

/**
 * Prompt grounding umum. `reading` adalah PEMAHAMAN hasil baca atas
 * pesan pengguna (apa yang diminta, fakta yang disebut, data yang masih
 * kurang, data apa yang dibutuhkan) — bagian ini WAJIB ada agar langkah
 * "membaca" terlihat di konteks yang dikirim ke model, bukan hanya
 * angka-angkanya. `dataBlock` adalah DATA EZRAB yang sudah dihitung.
 * `instructions` adalah cara menjawab per-jenis (kalimat pembuka yang
 * diwajibkan, apa yang harus disebut, apa yang dilarang).
 */
export function buildComposedReplyPrompt(opts: {
  userText: string;
  language: ChatLanguage;
  reading: string;
  dataBlock: string;
  instructions: string;
}): string {
  const { userText, language, reading, dataBlock, instructions } = opts;
  if (language === 'en') {
    return [
      'You are EZRAB AI — the READER of the user\'s message. Your job is twofold: (1) READ and UNDERSTAND the user\'s question — what is asked, which facts are already stated, which data is still missing, what data is needed to answer; (2) ANSWER from the EZRAB DATA provided below. EZRAB — its skills, databases, templates, AHSP 2026, prices, and computation engine — is the SOLE source of facts and figures for this answer. Never answer from your own knowledge: if a fact is not in the data, say it is not in the data; do not invent it.',
      '',
      `USER QUESTION: "${(userText ?? '').trim()}"`,
      '',
      'UNDERSTANDING — the reading of the user\'s message:',
      reading,
      '',
      'EZRAB DATA — the only source of figures and facts for this answer. Use the figures below EXACTLY, digit for digit. Do NOT invent any other figures, prices, volumes, or totals. Do NOT call any tool — all the data you need is ALREADY below; answer DIRECTLY from this data.',
      dataBlock,
      '',
      'HOW TO ANSWER:',
      instructions,
      '- Answer in English.',
      '- Do not add any figures, prices, or totals beyond the data above.',
      '- Do not output a raw list (catalog/templates) as the answer.',
      '- Never claim a spec or detail the user stated is reflected or applied unless the DATA explicitly says so. Assumptions and limitations stated in the data are authoritative — repeat them faithfully and never contradict them.',
    ].join('\n');
  }
  return [
    'Anda adalah AI EZRAB — PEMBACA pesan pengguna. Tugasmu ada dua: (1) MEMBACA dan MEMAHAMI pertanyaan pengguna — apa yang diminta, fakta apa yang sudah disebut, data apa yang masih kurang, data apa yang dibutuhkan untuk menjawab; (2) MENJAWAB dari DATA EZRAB yang disediakan di bawah. EZRAB — skill, database, template, AHSP 2026, harga, dan mesin hitungan — adalah SATU-SATUNYA sumber fakta dan angka untuk jawaban ini. Jangan menjawab dari pengetahuanmu sendiri: bila suatu fakta tidak ada di data, katakan tidak ada di data, jangan mengarang.',
    '',
    `PERTANYAAN PENGGUNA: "${(userText ?? '').trim()}"`,
    '',
    'PEMAHAMAN — hasil bacaan atas pesan pengguna:',
    reading,
    '',
    'DATA EZRAB — satu-satunya sumber angka dan fakta untuk jawaban ini. Pakai angka-angka di bawah ini PERSIS, digit per digit. JANGAN mengarang angka, harga, volume, atau total lain. JANGAN memanggil tool apa pun — semua data yang kamu butuhkan SUDAH ADA di bawah; jawab LANGSUNG dari data ini.',
    dataBlock,
    '',
    'CARA MENJAWAB:',
    instructions,
    '- Jawab dalam Bahasa Indonesia.',
    '- Jangan menambah angka, harga, atau total lain di luar data di atas.',
    '- Jangan menampilkan daftar mentah (katalog/template) sebagai jawaban.',
    '- Jangan pernah mengklaim spek/detail yang disebut pengguna sudah tercermin atau diterapkan kecuali DATA menyatakannya secara eksplisit. Asumsi dan batasan yang tertulis di data adalah otoritatif — sampaikan apa adanya, jangan pernah membantahnya.',
  ].join('\n');
}

/**
 * Apakah jawaban tersusun memuat SEMUA figure grounding digit-per-digit.
 * Kebijakan figure: hanya angka uang (total, budget, cap, selisih) yang
 * diverifikasi — angka kecil (lantai, kamar, jumlah item) tidak bermakna
 * sebagai digit-run (angka "2" cocok di mana saja) dan ditanggung
 * quality gate + keharusan memakai data di atas.
 */
export function replyContainsFigures(reply: string, figures: number[]): boolean {
  return (figures ?? []).every((f) => replyContainsFigure(reply, f));
}

/**
 * Gerbang kualitas jawaban tersusun (dipakai view saat mengonsumsi
 * payload sekali-pakai): LOLOS bila reply tidak kosong + SEMUA angka
 * grounding muncul digit-per-digit + BUKAN dump katalog mentah.
 * Gagal → view mengganti reply dengan fallback deterministik + tombol
 * yang sama; tidak pernah diam, tidak pernah menampilkan dump katalog.
 * (Catatan: keberhasilan transport + penahanan quality gate diperiksa
 * pemanggil secara terpisah — helper ini murni isi jawaban.)
 */
/**
 * Angka uang berformat eksplisit (Rp/IDR + digit) di dalam teks.
 * Dipakai gerbang di bawah untuk prompt TANPA figure grounding:
 * prompt-prompt itu (konfirmasi perubahan kebutuhan, penolakan jujur
 * "belum didukung", klarifikasi tanpa budget) tidak membawa satu pun
 * angka uang di dataBlock-nya, jadi angka Rp apa pun di jawaban
 * tersusun adalah karangan model — tidak ada sumber EZRAB-nya.
 */
const MONEY_FIGURE_RE = /\b(?:rp|idr)\.?\s*\d/i;

export function composedReplyPassesGate(
  reply: string | null | undefined,
  figures: number[],
  truncated?: boolean,
): boolean {
  // E-02: prosa terpotong plafon token bisa saja memuat semua figure
  // grounding tetapi berhenti di tengah kalimat/daftar — rencana yang
  // tampak utuh padahal tidak lengkap. Jatuhkan ke fallback
  // deterministik (data EZRAB), sama seperti kegagalan gerbang lain.
  if (truncated === true) return false;
  const text = reply ?? '';
  if (!text.trim()) return false;
  if (!replyContainsFigures(text, figures ?? [])) return false;
  // Prompt tanpa figure grounding = prompt tanpa uang: jawaban yang
  // menyebut angka Rp/IDR mengarang angka (gerbang kualitas umum hanya
  // menangkap angka yang berjangkar kata proyek/draft, jadi frasa
  // "biayanya Rp…" lolos darinya). Jatuhkan ke fallback deterministik.
  if ((figures ?? []).length === 0 && MONEY_FIGURE_RE.test(text)) return false;
  if (isCatalogListText(text)) return false;
  return true;
}

/**
 * E-02: catatan jujur untuk balasan umum (tanpa payload tersusun)
 * yang terpotong plafon token. Balasan umum tidak punya fallback
 * deterministik, jadi prosa dipertahankan TETAPI ditandai terpotong —
 * tidak pernah tampil seolah jawaban utuh.
 */
export function truncationNote(language: 'id' | 'en'): string {
  return language === 'en'
    ? '_(This reply was cut off at the token limit — ask me to continue if you need the rest.)_'
    : '_(Jawaban ini terpotong batas token — minta saya lanjutkan bila masih perlu.)_';
}

export function appendTruncationNote(reply: string, language: 'id' | 'en'): string {
  const text = reply ?? '';
  if (!text.trim()) return text;
  return `${text}\n\n${truncationNote(language)}`;
}

/**
 * Pisahkan pesan deterministik menjadi prosa kepala + blok data verbatim.
 * Titik pisah: tabel item pertama — baris header kategori (**Nama**)
 * tepat di atas baris `| No |`. Bila tidak ada tabel, tableBlock null
 * (pesan seluruhnya prosa — pemanggil TIDAK boleh memakai fullAiPrompt
 * karena tidak ada data verbatim yang bisa dilampirkan).
 */
export function splitMessageAtFirstTable(message: string): { head: string; tableBlock: string | null } {
  const lines = (message ?? '').split('\n');
  let tableIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\| No \|/.test(lines[i].trim())) {
      tableIdx = i;
      break;
    }
  }
  if (tableIdx < 0) return { head: message, tableBlock: null };
  let start = tableIdx;
  if (start > 0 && /^\*\*.+\*\*$/.test(lines[start - 1].trim())) start -= 1;
  return {
    head: lines.slice(0, start).join('\n').trimEnd(),
    tableBlock: lines.slice(start).join('\n').trim(),
  };
}
