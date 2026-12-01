/**
 * Quick Action token handling (D-50, Batch E — EZRAB FULL REPAIR).
 *
 * The `[QUICK_ACTION_TRIGGER:<ACTION_ID>]` prefix is an INTERNAL routing
 * signal. It must NEVER appear in a user-visible message bubble, in a
 * persisted conversation message, or in a derived history title. The
 * action travels as structured data (`quickActionId`) instead; the
 * message content carries only the human prompt.
 *
 * Defence in depth:
 * - `composeQuickActionSend` builds the send request WITHOUT the token
 *   (and refuses unknown/disabled actions — a Quick Action must map to
 *   a valid internal action).
 * - `stripQuickActionToken` removes a legacy token from any text before
 *   it is persisted or displayed (coAssistantService + Chat AI restore /
 *   history-title fallback).
 * - `MockAiProvider.chat` accepts the structured id as an option and
 *   prefers it over the legacy token regex (kept only for old callers).
 */

import {
  QUICK_ACTION_CONTRACTS,
  type QuickActionContract,
} from '../../data/quickActionContracts';
import type { QuickActionDialogueData } from '../../components/copilot/QuickActionDialogueRenderer';

/**
 * Legacy internal routing token, anchored at the start of the message.
 * Case-insensitive on the literal; the action id is upper-cased on read.
 */
export const QUICK_ACTION_TOKEN_RE = /^\[QUICK_ACTION_TRIGGER:([A-Z_]+)\]\s*/i;

/** Remove a leading internal routing token (if any) from display/persist text. */
export function stripQuickActionToken(text: string): string {
  return (text ?? '').replace(QUICK_ACTION_TOKEN_RE, '');
}

/** Extract the action id from a leading internal routing token, or null. */
export function extractQuickActionToken(text: string): string | null {
  const m = (text ?? '').match(QUICK_ACTION_TOKEN_RE);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Resolve an action id to its contract. Returns null for unknown ids and
 * for contracts that are disabled — neither may ever be sent.
 */
export function resolveQuickActionContract(actionId: string): QuickActionContract | null {
  if (!actionId || typeof actionId !== 'string') return null;
  const contract = QUICK_ACTION_CONTRACTS[actionId.toUpperCase()];
  return contract && contract.enabled ? contract : null;
}

export interface QuickActionSendRequest {
  /** Human prompt only — guaranteed free of the internal token. */
  message: string;
  /** Structured action id, carried out-of-band (never inside `message`). */
  quickActionId: string;
  /** Resolved contract (label/description/risk shown in the confirm dialog). */
  contract: QuickActionContract;
}

/**
 * Compose a Quick Action send request. Returns null when the action id
 * does not map to a valid enabled contract, or when the human prompt is
 * empty after stripping — callers must not send in that case.
 */
export function composeQuickActionSend(
  actionId: string,
  initialPrompt: string,
): QuickActionSendRequest | null {
  const contract = resolveQuickActionContract(actionId);
  const message = stripQuickActionToken((initialPrompt ?? '').trim());
  if (!contract || !message) return null;
  return { message, quickActionId: contract.actionId, contract };
}

/**
 * Routing context for the AI provider call. This line travels in the
 * SERVER prompt only (alongside the tool section) — it is never
 * persisted to the conversation store and never displayed to the user.
 */
export function quickActionContextLine(contract: QuickActionContract): string {
  return (
    `KONTEKS SISTEM — AKSI CEPAT: ${contract.actionId} (${contract.label}). ` +
    `${contract.description}`
  );
}

/**
 * D-50 (perbaikan uji AI live 2026-11-15) — pemetaan saran lanjutan →
 * kontrak Quick Action.
 *
 * Klik chip saran di chatbox mengirim teks saran sebagai pesan
 * (onSelectSuggestion → handleSendMessage). Bila teks itu PERSIS label
 * sebuah Quick Action yang aktif, pemetaan ini mengembalikan kontraknya
 * sehingga service dapat membuka DIALOG aksi itu (QuickActionDialogue-
 * Renderer) tanpa panggilan gateway — bukan auto-send ke AI.
 *
 * Pencocokan: label kontrak saja, case-insensitive, tanpa spasi tepi.
 * Token mentah `[QUICK_ACTION_TRIGGER:…]` TIDAK PERNAH menjadi saran,
 * jadi tidak ada jalur token di sini — saran adalah label manusia.
 */
export function resolveQuickActionFromSuggestion(
  suggestion: string,
): QuickActionContract | null {
  const label = (suggestion ?? '').trim().toLowerCase();
  if (!label) return null;
  for (const contract of Object.values(QUICK_ACTION_CONTRACTS)) {
    if (!contract.enabled) continue;
    if (contract.label.trim().toLowerCase() === label) return contract;
  }
  return null;
}

/**
 * D-50 — bangun payload dialog Quick Action LOKAL (tanpa panggilan
 * server) dari sebuah kontrak. Bentuknya SAMA dengan fallback lokal
 * `quickActionService.startSession`, sehingga QuickActionDialogue-
 * Renderer menanganinya identik: judul + pilihan awal kontrak,
 * `canCancel` aktif, tanpa langkah mundur. Teks pesan hanya berisi
 * label manusia — tanpa token internal apa pun.
 *
 * E-12 (audit full 2026-12-02): sesi lokal kini TERDAFTAR di resolver
 * lokal di bawah — sebelumnya pilihan pertama pengguna selalu jatuh ke
 * fetch endpoint yang tidak ada dan dialog berakhir ERROR di langkah
 * pertama (jalan buntu). Resolver berjalan murni dari kontrak:
 * parameter wajib ditanyakan berurutan, Kembali/Batal bekerja, dan
 * langkah akhir menyerahkan perintah eksekusi sebagai saran chip yang
 * dikirim ke Chat AI (jalur eksekusi nyata) — dialog tidak pernah
 * mengklaim aksi sudah dijalankan.
 */
export function buildLocalQuickActionDialogue(
  contract: QuickActionContract,
): QuickActionDialogueData {
  const sessionId = `qa_local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  localQaSessions.set(sessionId, {
    actionId: contract.actionId,
    collected: {},
    history: [],
  });
  return localQaStepData(sessionId, true);
}

interface LocalQaSession {
  actionId: string;
  collected: Record<string, unknown>;
  history: Array<{ name: string; value: unknown }>;
}

const localQaSessions = new Map<string, LocalQaSession>();

function localQaContract(session: LocalQaSession): QuickActionContract | null {
  return resolveQuickActionContract(session.actionId);
}

function localQaNextParam(
  contract: QuickActionContract,
  collected: Record<string, unknown>,
) {
  return contract.parametersSchema.find(
    (p) => p.required && (collected[p.name] === undefined || collected[p.name] === ''),
  );
}

function localQaDisplayValue(
  contract: QuickActionContract,
  name: string,
  value: unknown,
): string {
  const param = contract.parametersSchema.find((p) => p.name === name);
  if (param?.type === 'select') {
    const opt = param.options?.find((o) => o.value === String(value) || o.id === String(value));
    if (opt) return opt.label;
  }
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  const base = String(value ?? '');
  return param?.unit ? `${base} ${param.unit}` : base;
}

function localQaSummaryLines(
  contract: QuickActionContract,
  collected: Record<string, unknown>,
): string[] {
  return contract.parametersSchema
    .filter((p) => collected[p.name] !== undefined && collected[p.name] !== '')
    .map((p) => `${p.label}: ${localQaDisplayValue(contract, p.name, collected[p.name])}`);
}

function localQaExecutionPrompt(
  contract: QuickActionContract,
  collected: Record<string, unknown>,
): string {
  const lines = localQaSummaryLines(contract, collected);
  return lines.length > 0
    ? `${contract.initialPrompt} (${lines.join('; ')})`
    : contract.initialPrompt;
}

function localQaFinalData(
  sessionId: string,
  session: LocalQaSession,
  contract: QuickActionContract,
  confirmed: boolean,
): QuickActionDialogueData {
  const lines = localQaSummaryLines(contract, session.collected);
  const summaryText = lines.length > 0 ? lines.join('\n') : 'Tanpa parameter tambahan.';
  if (contract.requiresConfirmation && !confirmed) {
    return {
      responseType: 'quick_action_dialogue',
      actionId: contract.actionId,
      sessionId,
      currentState: 'AWAITING_CONFIRMATION',
      title: contract.label,
      message: `Periksa pilihan Anda untuk ${contract.label}:\n${summaryText}\n\nTekan "Terapkan Perubahan" untuk melanjutkan — perintahnya akan diserahkan ke Chat AI untuk dijalankan.`,
      collectedParameters: { ...session.collected },
      previewData: { summary: summaryText, requiresConfirmation: true },
      followUpSuggestions: [],
      canGoBack: session.history.length > 0,
      canCancel: true,
      requiresConfirmation: true,
    };
  }
  return {
    responseType: 'quick_action_dialogue',
    actionId: contract.actionId,
    sessionId,
    currentState: 'COMPLETED',
    title: contract.label,
    message: `Pilihan Anda untuk ${contract.label} sudah lengkap:\n${summaryText}\n\nTekan tombol perintah di bawah untuk menjalankannya lewat Chat AI — hasilnya akan muncul sebagai jawaban chat.`,
    collectedParameters: { ...session.collected },
    followUpSuggestions: [localQaExecutionPrompt(contract, session.collected)],
    canGoBack: false,
    canCancel: false,
  };
}

function localQaStepData(sessionId: string, isFirst = false): QuickActionDialogueData {
  const session = localQaSessions.get(sessionId);
  const contract = session ? localQaContract(session) : null;
  if (!session || !contract) {
    return {
      responseType: 'quick_action_dialogue',
      actionId: 'GENERAL',
      sessionId,
      currentState: 'ERROR',
      title: 'Sesi Tidak Ditemukan',
      message: 'Sesi dialog ini tidak ditemukan (mungkin halaman dimuat ulang), jadi permintaan tidak diproses. Silakan mulai lagi dari saran tindakan.',
      collectedParameters: {},
      followUpSuggestions: [],
      canGoBack: false,
      canCancel: false,
    };
  }
  const param = localQaNextParam(contract, session.collected);
  if (!param) return localQaFinalData(sessionId, session, contract, false);
  const base: QuickActionDialogueData = {
    responseType: 'quick_action_dialogue',
    actionId: contract.actionId,
    sessionId,
    currentState: 'ASKING_CLARIFICATION',
    title: contract.label,
    message: '',
    collectedParameters: { ...session.collected },
    followUpSuggestions: [],
    canGoBack: session.history.length > 0,
    canCancel: true,
  };
  if (param.type === 'file') {
    return {
      ...base,
      currentState: 'ERROR',
      message: `Tindakan ${contract.label} membutuhkan unggahan berkas (${param.label}) yang belum dapat dilakukan lewat dialog ini, jadi permintaan tidak diproses. Gunakan menu terkait secara langsung.`,
      canGoBack: session.history.length > 0,
    };
  }
  if (param.type === 'select' && param.options && param.options.length > 0) {
    return {
      ...base,
      message: isFirst
        ? `Siap, saya bantu memproses ${contract.label}. Silakan pilih opsi di bawah ini:`
        : `${param.label} — silakan pilih:`,
      choices: param.options,
    };
  }
  if (param.type === 'boolean') {
    return {
      ...base,
      message: `${param.label} — silakan pilih:`,
      choices: [
        { id: 'true', label: 'Ya', value: 'true' },
        { id: 'false', label: 'Tidak', value: 'false' },
      ],
    };
  }
  return {
    ...base,
    message: isFirst
      ? `Siap, saya bantu memproses ${contract.label}. Isi data berikut:`
      : `Isi ${param.label}:`,
    parametersSchema: [
      {
        name: param.name,
        label: param.label,
        type: param.type === 'number' ? 'number' : 'string',
        unit: param.unit,
        required: param.required,
        defaultValue: param.defaultValue,
        validation: param.validation,
      },
    ],
  };
}

/**
 * E-12 — jawab satu langkah sesi lokal. Mengembalikan null bila sesi
 * tidak terdaftar (pemanggil jatuh ke fallback jujur P9.1).
 */
export function resolveLocalQuickActionAnswer(
  sessionId: string,
  choiceId?: string,
  parameters?: Record<string, unknown>,
  textAnswer?: string,
): QuickActionDialogueData | null {
  const session = localQaSessions.get(sessionId);
  if (!session) return null;
  const contract = localQaContract(session);
  if (!contract) return null;
  const record = (name: string, value: unknown) => {
    const param = contract.parametersSchema.find((p) => p.name === name);
    const coerced = param?.type === 'boolean' ? value === true || value === 'true' : value;
    session.collected[name] = coerced;
    session.history.push({ name, value: coerced });
  };
  if (parameters && Object.keys(parameters).length > 0) {
    for (const [name, value] of Object.entries(parameters)) {
      if (value !== undefined && value !== '') record(name, value);
    }
  } else {
    const param = localQaNextParam(contract, session.collected);
    if (param) {
      if (choiceId !== undefined) {
        const opt = param.options?.find((o) => o.id === choiceId || o.value === choiceId);
        record(param.name, opt ? opt.value : choiceId);
      } else if (textAnswer !== undefined && textAnswer.trim() !== '') {
        record(param.name, textAnswer.trim());
      }
    }
  }
  return localQaStepData(sessionId);
}

/** E-12 — mundur satu parameter pada sesi lokal; null bila tak terdaftar. */
export function resolveLocalQuickActionBack(
  sessionId: string,
): QuickActionDialogueData | null {
  const session = localQaSessions.get(sessionId);
  if (!session) return null;
  const last = session.history.pop();
  if (last) delete session.collected[last.name];
  return localQaStepData(sessionId);
}

/** E-12 — batalkan sesi lokal; null bila tak terdaftar. */
export function resolveLocalQuickActionCancel(
  sessionId: string,
): QuickActionDialogueData | null {
  const session = localQaSessions.get(sessionId);
  if (!session) return null;
  const contract = localQaContract(session);
  localQaSessions.delete(sessionId);
  return {
    responseType: 'quick_action_dialogue',
    actionId: session.actionId,
    sessionId,
    currentState: 'CANCELLED',
    title: contract?.label ?? 'Tindakan',
    message: 'Sesi tindakan telah dibatalkan. Tidak ada perubahan yang terjadi.',
    collectedParameters: {},
    followUpSuggestions: [],
    canGoBack: false,
    canCancel: false,
  };
}

/** E-12 — konfirmasi sesi lokal; null bila tak terdaftar. */
export function resolveLocalQuickActionConfirm(
  sessionId: string,
): QuickActionDialogueData | null {
  const session = localQaSessions.get(sessionId);
  if (!session) return null;
  const contract = localQaContract(session);
  if (!contract) return null;
  const data = localQaFinalData(sessionId, session, contract, true);
  localQaSessions.delete(sessionId);
  return data;
}

/**
 * D-50 — derivasi saran lanjutan KONTEKSTUAL sesudah balasan live.
 *
 * Balasan gateway live tidak pernah membawa `followUpSuggestions`
 * (server tidak mengirimnya), sehingga chip Quick Action tidak pernah
 * muncul sesudah balasan AI. Fungsi murni ini menempel saran di sisi
 * klien dari konteks percakapan: pesan pengguna + teks balasan.
 *
 * Minimal (hanya pemetaan yang diminta D-50): konteks volume →
 * saran 'Hitung Volume' (label kontrak HITUNG_VOLUME). Saran adalah
 * label kontrak, BUKAN token mentah — token tidak pernah masuk saran
 * maupun teks pesan. Aksi yang baru saja dijalankan (`excludeActionId`)
 * tidak disarankan ulang. Konteks non-volume → undefined (perilaku
 * lama dipertahankan: tanpa saran).
 */
const VOLUME_HINT_RE =
  /\bvolume\b|\bm[³3]\b|kubik|\bqto\b|quantity take|\btake[\s-]?off\b/i;

export function deriveFollowUpSuggestions(
  userMessage: string,
  replyText: string,
  excludeActionId?: string | null,
): string[] | undefined {
  const haystack = `${userMessage ?? ''}\n${replyText ?? ''}`;
  if (!VOLUME_HINT_RE.test(haystack)) return undefined;
  const contract = resolveQuickActionContract('HITUNG_VOLUME');
  if (!contract) return undefined;
  if (excludeActionId && contract.actionId === excludeActionId.toUpperCase()) {
    return undefined;
  }
  return [contract.label];
}
