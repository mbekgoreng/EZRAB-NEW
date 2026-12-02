/**
 * chatSubmitState.ts — transisi state transkrip untuk submit Chat AI.
 *
 * Dipisah dari view.tsx agar urutan kirim-pertama dapat dites tanpa
 * me-render view (suite tsx murni). Aturan emas modul ini: pemanggil
 * WAJIB memberi `prev` dari sumber TERBARU (cermin ref state), bukan
 * closure render lama. Bug 2026-12-02 (Push #16): submit kedua hasil
 * scheduleComposedReply menangkap closure `messages` dari render
 * sebelum append optimistis ter-commit ([]), lalu cabang echo=false
 * menimpa state dengan salinan basi itu — bubble user kirim-pertama
 * hilang dari tampilan (tetap tersimpan di store, muncul sesudah
 * remount). Helper di sini murni; kesegaran `prev` adalah tanggung
 * jawab pemanggil (view memakai messagesRef).
 */

export interface SubmitChatEntry {
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  fromAi?: boolean;
}

/** Append optimistis pesan user (echo=true): entry tampil seketika. */
export function appendUserEntry<T extends SubmitChatEntry>(prev: readonly T[], entry: T): T[] {
  return [...prev, entry];
}

export interface RetryCleanResult<T> {
  cleaned: T[];
  /** true bila entry yang dibersihkan adalah error pipeline AI. */
  removedAiError: boolean;
}

/**
 * Pembersihan tampilan untuk kirim ulang (echo=false): hapus entry
 * error asisten TERAKHIR saja. Entry user tidak pernah dihapus —
 * dengan `prev` segar, bubble user kirim-pertama selalu bertahan.
 */
export function cleanRetryMessages<T extends SubmitChatEntry>(prev: readonly T[]): RetryCleanResult<T> {
  const cleaned = [...prev];
  let removedAiError = false;
  for (let i = cleaned.length - 1; i >= 0; i--) {
    if (cleaned[i].role === 'assistant' && cleaned[i].isError) {
      removedAiError = cleaned[i].fromAi === true;
      cleaned.splice(i, 1);
      break;
    }
  }
  return { cleaned, removedAiError };
}
