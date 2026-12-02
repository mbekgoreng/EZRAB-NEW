/**
 * chatFirstSendBubble — regresi bug bubble kirim-pertama (owner
 * 2026-12-02, Preview Push #16 aqof67tk4): pesan pertama dari empty
 * state tidak pernah ter-render sebagai bubble user selama sesi live
 * (hero tetap tampil, indikator berpikir tidak muncul), balasan AI
 * tiba sebagai item pertama; sesudah remount bubble muncul (pesan
 * tersimpan). Pesan lanjutan normal.
 *
 * Akar masalah: scheduleComposedReply/scheduleDraftRevision
 * menjadwalkan submit kedua (echo=false) lewat setTimeout dengan
 * closure `submit` dari render SEBELUM append optimistis
 * ter-commit. Closure itu membaca `messages` basi ([]), dan cabang
 * echo=false menimpa state dengan salinan basi tersebut
 * (setMessages(cleaned)) — append kirim-pertama terhapus sebelum
 * sempat ter-paint, lalu submit kedua menunggu gateway dengan
 * transkrip kosong (hero + composer disabled).
 *
 * Perbaikan: (1) cermin messagesRef yang diperbarui sinkron di situs
 * append/clean + tiap render — semua komputasi transkrip submit
 * membaca cermin, tidak pernah closure; (2) scheduler memakai
 * submitRef.current; (3) transisi append/clean diekstrak ke helper
 * murni chatSubmitState.ts agar urutannya bisa dites.
 *
 * Yang diuji:
 *  1. Urutan kirim-pertama composed: append user (echo=true) →
 *     submit kedua echo=false membersihkan dari state TERBARU →
 *     bubble user bertahan di daftar render sebelum respons tiba.
 *  2. Pola lama (prev basi []) memang menghapus bubble — bukti
 *     mekanisme bug, agar regresi pola ini tertangkap.
 *  3. Pembersihan retry hanya menghapus error asisten terakhir,
 *     tidak pernah entry user; removedAiError hanya untuk error AI.
 *  4. Kontrak sumber view.tsx: cermin messagesRef ada + diperbarui
 *     sinkron di append; cabang echo membaca messagesRef.current;
 *     scheduler memanggil submitRef.current (bukan closure submit).
 *
 * Jalankan: npx tsx src/test/chatFirstSendBubble.test.ts
 */
import { readFileSync } from 'fs';
import { appendUserEntry, cleanRetryMessages, type SubmitChatEntry } from '../ai-tools/ezrab-ai/chatSubmitState';

let failures = 0;
let passes = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passes++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${(e as Error).message}`);
  }
}
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const userEntry: SubmitChatEntry = { role: 'user', content: 'Buatkan RAB rumah type 36, kolomnya 15x15' };
const promptEntry: SubmitChatEntry = { role: 'user', content: '(prompt grounding internal)' };

console.log('chatFirstSendBubble — urutan kirim-pertama composed');
test('append kirim-pertama: bubble user masuk daftar render seketika', () => {
  const rendered = appendUserEntry([], userEntry);
  assert(rendered.length === 1 && rendered[0] === userEntry, 'daftar render harus berisi entry user');
});
test('submit kedua echo=false dari state terbaru: bubble user bertahan sebelum respons', () => {
  // Cermin ref sesudah append submit#1 ter-commit.
  const refAfterAppend = appendUserEntry([], userEntry);
  const { cleaned } = cleanRetryMessages(refAfterAppend);
  assert(cleaned.length === 1 && cleaned[0].role === 'user', 'bubble user harus bertahan sesudah clean retry');
  const payload = [...cleaned, promptEntry];
  assert(payload[0] === userEntry, 'payload AI tetap memuat pesan user sebagai konteks pertama');
});
test('pola lama (prev basi []) menghapus bubble — mekanisme bug terkonfirmasi', () => {
  const staleClosure: SubmitChatEntry[] = [];
  const { cleaned } = cleanRetryMessages(staleClosure);
  assert(cleaned.length === 0, 'clean dari closure basi menghasilkan transkrip kosong (bug lama)');
});
test('clean retry hanya menghapus error asisten terakhir, entry user utuh', () => {
  const history: SubmitChatEntry[] = [
    userEntry,
    { role: 'assistant', content: 'jawaban lama', isError: false },
    { role: 'user', content: 'coba lagi' },
    { role: 'assistant', content: 'error AI', isError: true, fromAi: true },
  ];
  const { cleaned, removedAiError } = cleanRetryMessages(history);
  assert(cleaned.length === 3, `harus tersisa 3 entry, dapat ${cleaned.length}`);
  assert(cleaned[0] === userEntry && cleaned[2].content === 'coba lagi', 'entry user tidak boleh terhapus');
  assert(removedAiError === true, 'error pipeline AI harus terdeteksi untuk penggantian record');
});
test('error lokal (bukan AI) tidak memicu penggantian record', () => {
  const history: SubmitChatEntry[] = [
    userEntry,
    { role: 'assistant', content: 'error lokal', isError: true, fromAi: false },
  ];
  const { cleaned, removedAiError } = cleanRetryMessages(history);
  assert(cleaned.length === 1 && removedAiError === false, 'error lokal dibersihkan tanpa flag AI');
});

console.log('chatFirstSendBubble — kontrak sumber view.tsx');
const view = readFileSync('src/ai-tools/ezrab-ai/view.tsx', 'utf8');
test('cermin messagesRef ada dan disinkronkan tiap render', () => {
  assert(view.includes('const messagesRef = useRef<ChatEntry[]>([]);'), 'deklarasi messagesRef hilang');
  assert(view.includes('messagesRef.current = messages;'), 'sinkronisasi render messagesRef hilang');
});
test('append echo=true membaca + memperbarui cermin sinkron', () => {
  assert(view.includes('next = appendUserEntry(messagesRef.current, entry);'), 'append echo=true harus dari cermin');
  assert(view.includes('messagesRef.current = next;'), 'cermin harus diperbarui sinkron sesudah append');
});
test('clean echo=false membaca cermin, bukan closure messages', () => {
  assert(view.includes('cleanRetryMessages(messagesRef.current)'), 'clean retry harus dari cermin');
  assert(!view.includes('const cleaned = [...messages];'), 'pola lama closure basi tidak boleh kembali');
  assert(!view.includes('next = [...messages, entry];'), 'append dari closure basi tidak boleh kembali');
});
test('scheduler composed + revisi memakai submitRef.current', () => {
  assert(view.includes('void submitRef.current(fullAiPrompt, { echo: false });'), 'scheduleComposedReply harus memakai submitRef');
  assert(view.includes('void submitRef.current(prompt, { echo: false });'), 'scheduleDraftRevision harus memakai submitRef');
  assert(!view.includes('void submit(fullAiPrompt, { echo: false });'), 'closure submit basi tidak boleh kembali');
});
test('render daftar pesan: hero hanya saat transkrip kosong', () => {
  assert(view.includes('messages.length === 0 ? ('), 'kondisi hero empty-state harus tetap berbasis panjang transkrip');
  assert(view.includes('className="ezchat2-bubble user"'), 'bubble user harus ter-render di daftar pesan');
});

console.log(`\nchatFirstSendBubble: ${passes} PASS / ${failures} FAIL`);
process.exit(failures > 0 ? 1 : 0);
