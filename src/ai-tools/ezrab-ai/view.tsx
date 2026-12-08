/**
 * EzrabAiView — Ezrab Chat AI v2.
 * - Layout sederhana ala ChatGPT/Gemini (penyederhanaan owner 2026-10-23):
 *   satu kolom tanpa scroll halaman; mode awal = maskot besar di tengah +
 *   sapaan kecil + composer di tengah + daftar Riwayat Percakapan kompak;
 *   mode berisi = daftar pesan (scroll internal) + composer di bawah;
 *   riwayat juga bisa dibuka dari tombol "Riwayat" di header (panel dropdown).
 * - Tinggi root DIUKUR dari sisa ruang nyata di kontainer scroll shell
 *   (--ezchat2-avail), BUKAN konstanta calc(100dvh - 64px) — konstanta itu
 *   membuat shell overflow ±20px di konteks proyek (TopBar sticky 54px +
 *   breadcrumb ±29px) sehingga header chat tercrop di atas (fix 2026-10-24,
 *   lihat komentar .ezchat2 di ezrab-ai-chat.css).
 * - Maskot kanonis EZRAB (EZRABMascotLucu): mini 44px di header dan BESAR
 *   (168px, eye-tracking interaktif) di tengah mode awal — permintaan owner
 *   2026-10-24 agar maskot tidak dihilangkan dari mode chat.
 * - Royal-blue brand theme (#2563EB), bubble Gemini-style.
 * - Mic voice input (Web Speech API, id-ID), lampir gambar (thumbnail di bubble
 *   user + catatan jujur ke AI bahwa gambar tak bisa dilihat model teks),
 *   timestamp, mode Cepat/Mendalam, tombol chat baru, salin jawaban.
 */
import React, { useRef, useState, useEffect, useLayoutEffect, useCallback, Suspense, lazy } from 'react';
import {
  Send, Sparkles, Loader2, RotateCcw,
  Copy, Check, Mic, Paperclip, X, Plus, FileText,
  History, Trash2, MoreVertical, Gamepad2, Save, ListChecks,
  ClipboardList, ChevronDown, ChevronUp,
} from 'lucide-react';
import { ezrabAiService, PROJECT_SCOPE_CANNED_REPLY } from './service';
import { maskAiModelName } from '../../services/aiModelMasking';
import {
  TEXT_ATTACHMENT_ACCEPT,
  buildTextAttachmentBlock,
  formatTextAttachmentSize,
  readTextAttachment,
  type TextAttachment,
} from './textAttachment';
import { debitChatCreditOnSuccess } from './chatCreditDebit';
/* Batch E — persistensi UI chat (D-46 draft, D-47 mode, D-49 versi),
 * diagnostik persist (NEW-02), dan strip token Quick Action (D-50). */
import {
  EZRAB_CHAT_AI_VERSION,
  clearChatDraft,
  loadChatAiMode,
  loadChatDraft,
  saveChatAiMode,
  saveChatDraft,
} from './chatUiPersistence';
import { reportPersistFailure, reportPersistSaveFailure } from './persistDiagnostics';
import {
  stripQuickActionToken,
  resolveQuickActionFromSuggestion,
  buildLocalQuickActionDialogue,
} from '../../services/ai/quickActionToken';
/* D-50 (perbaikan verifikasi live 2026-11-16): chip saran lanjutan +
 * dialog Quick Action lokal di Chat AI utama — komponen & service yang
 * SAMA dengan Copilot (EzrabCoAssistantChatbox), dipakai ulang. */
import { QuickActionFollowUpSuggestions } from '../../components/copilot/QuickActionFollowUpSuggestions';
import {
  QuickActionDialogueRenderer,
  type QuickActionDialogueData,
} from '../../components/copilot/QuickActionDialogueRenderer';
import { quickActionService } from '../../services/quickActionService';

import { renderMarkdown, renderInline, markdownToPlainText } from './markdown';
import { routeIntent, localGreeting, HELP_TEXT } from './intentRouter';
import { extractSlashToken, filterSlashEntries, NAV_BY_ID, resolveNavCommand, type NavEntry } from './navRegistry';
import { consumePendingAiEntry, requestAiEntry, consumePendingEzrabAiEntry, peekPendingEzrabAiEntry, ezrabAiEntryRemainingMs, openEzrabAI, type EzrabAiEntryContext } from '../aiNavigation';
import { executeIntent, executeDirectConfirmation, executeBudgetFullAiRab, undoFullAiCompletion, acceptFullAiCompletion, discardFullAiCompletion, proposeUiActionConfirmation, claimUiActionConfirmation, takeUiActionConfirmationRef, buildAnswerPushFingerprint, formatAnswerPushPreviewMessage, qtoCorrectionMatchesDisplayed, validateDedSpecRevisionConfirm, DIRECT_COMMAND_CONFIRM_TTL_MS, continueRabNeeds, continueRabFinalize, isRevisionPreviewAffirmation, hasActiveRabNeeds, repeatLastRab, continueRabChoice, continueBudgetDecision, answerBudgetDecision, tryContinueRabSubtype, tryContinueRabMaterial, tryContinueProjectContext, tryContinueUniversalContext, tryComposedDraftContinuation, tryGreetingRabType, isUniversalContextForeign, getLastRabDesignPrompt, getLastRabNeeds, setLastRabNeeds, getPendingRabChoice, setPendingRabChoice, submitQuestionnaireAnswers, clearUniversalContext, restoreUniversalContext, getUniversalContextState, getProjectContextState, clearProjectContext, isProjectContextForeign, noteIntakeSnapshotVersion, getLastSeenIntakeVersion, takeIntakeDropOutcome, takeIntakePersistConflict, ChatActionContext, ChatActionButton, ActionResult, ProjectPriceOverrideInput } from './actionRegistry';
import { setActiveProjectSnapshot } from './tools';
import { QuestionnaireCard } from './questionnaireCard';
import type { QuestionnairePayload } from './questionnaire';
import type { QuestionnaireAnswerRecord } from './universalIntake';
import { getLastDirectRab, setLastDirectRab, type DirectRabResult } from './directRab';
import { getLastRabIntentSpec, setLastRabIntentSpec } from './rabIntentFlow';
import { classifyRequest, minDelayFor, statusTextFor, waitForMinimum, waitForRabMinimum, rabMinDelayMs, activityForRequest, isAbortError, type AiActivity } from '../aiResponseTiming';
import {
  beginExecution, finishExecution, cancelExecution, getExecution, getActiveExecution,
  getAnyActiveExecution, hasAnyActiveExecution,
  subscribeExecution, releaseConversation, emitExecutionStage, reportedExecutionStage,
  stageSequenceForReply,
  EXECUTION_STAGE_LABELS,
  type AiExecutionHandle, type AiExecutionRecord, type ExecutionStage,
} from './executionRuntime';
import { mapDirectRabPushItems, buildDirectPushPreview, formatDirectPushPreviewMessage, createDirectPushApprovalBinding, checkDirectPushApprovalBinding, directPushFingerprint, type DirectPushApprovalBinding } from './directRabPush';
import { extractAhspCodesFromAnswer, parseRequestedQuantity, buildAnswerTransfer, findPrecedingUserText, type AnswerTransferPlan, type ChatAnswerPushItem, type RequestedQuantity } from './chatAnswerTransfer';
import { resolveAhspTopicFromHistory } from './chatSearch';
import { detectHandoffNeed, HANDOFF_CHOICE_CHAT, HANDOFF_CHOICE_STAY } from './magicHandoff';
import { structuredAiError, logAiDiagnostic, type AiErrorCode } from './aiErrorCodes';
import { buildFinalizationKey } from '../ded-ai-estimate/finalizationKey';
import { getLastUniversalDraft, getLastUniversalDraftProjectId, setLastUniversalDraft, looksLikeUniversalRevision, buildPushPreview, formatPushPreviewMessage, buildPushPayload, dedupePushPayload, validateTransfer, draftReadiness, effectiveItems, isPriceValidForTotal, overBudgetDecision, computeTotals } from './universalRab';
import type { UniversalDraft } from './universalRab';
import { setDraftProjectEnsurer, tempProjectNameForDraft, tempProjectDescriptionForDraft, TEMP_PROJECT_CREATION_METHOD, type DraftProjectEnsurer, type DraftProjectRequest, type EnsuredDraftProject } from './tempProject';
import { authorizeChatAiMutation, authorizeRevisionActivation } from './mutationInventory';
import { appendMutationAuditRecord } from './mutationAuditLog';
import { BUDGET_FULL_AI_FOLLOWUP_RE } from './fullAiRabCompletion';
import { saveDraft, loadDraft, markTransferred, saveIntakeContext, loadIntakeContext, peekPersistedDraft, shouldRestoreIntakeSnapshot, saveHomeState, loadHomeState, draftFingerprint, AI_INTAKE_STORAGE_KEY, AI_HOME_STATE_STORAGE_KEY, AI_DRAFTS_STORAGE_KEY, createTransferApprovalBinding, checkTransferApprovalBinding, type TransferApprovalBinding, type LoadedHomeState } from './draftPersistence';
import { onExternalStorageChange } from '../../engine/storage/hardenedStorage';
/* GATE 3 (5C) — revisi immutable: pratinjau di atas klon + aktivasi
 * atomik+idempotent sesudah konfirmasi eksplisit. Mesin revisi
 * (reviseUniversalDraft) TIDAK lagi dipanggil langsung dari view —
 * ia berjalan di dalam buildRevisionPreview pada klon draft. */
import {
  buildPlanRevisionPreview,
  buildRevisionPreview,
  compareStoredVersions,
  formatRevisionPreviewMessage,
  formatVersionHistoryMessage,
  isAffirmativeConfirmation,
  isNegativeConfirmation,
  type RevisionPreview,
} from './draftRevision';
import { formatRupiah } from './budgetFeasibility';
/* Sisa 3 (2026-12-03, cacat live Push #20) — aktivasi revisi tanpa
 * proyek aktif tidak lagi jalan buntu: sesudah gerbang konfirmasi
 * lolos, resolusi proyek (pemilik draft → proyek aktif kosong →
 * proyek baru bernama draft) + aktivasi berjalan di modul ini. */
import { activateRevisionResolvingProject } from './revisionActivation';
/* FASE 7 — gerbang kualitas respons: verifikasi jawaban LLM sebelum
 * ditampilkan (modul murni, tanpa fetch/provider). */
import { checkResponseQuality, buildQualityGateEvidence, formatQualityGateNotice } from './responseQualityGate';
/* GATE 4 (5D) — integrasi DED/QTO: konsumsi lampiran DED, umpan
 * balik berlabel, koreksi QTO + revisi spek DED via pratinjau dan
 * konfirmasi eksplisit (pola Gate 3), dan seksi DED/QTO ke builder
 * kanonis (plumbing Fase 5 yang sebelumnya tidak punya pemanggil). */
import {
  loadDedAttachment,
  saveDedAttachment,
  attachmentToDedOutput,
  dedSpecsFromAttachment,
  sanitizeDedSpecs,
  dimsFromIntakeContext,
  reconcileDedQto,
  detectDedSpecConflicts,
  pendingQtoCorrections,
  proposeQtoCorrections,
  applyQtoCorrection,
  rejectQtoCorrection,
  resolveQtoDims,
  patchDedQtoChecksAfterDecision,
  buildDedSpecRevisionPreview,
  applyDedSpecRevision,
  parseDedSpecRevisionCommand,
  formatDedSpecRevisionPreviewMessage,
  resolveDedItemPrices,
  formatDedFeedbackLines,
  buildDedQtoDraftInfo,
  DED_DIMENSION_KEYS,
  type DedAttachment,
  type DedPriceReview,
  type DedSpecRevisionPreview,
  type QtoCorrectionProposal,
} from './dedQtoIntegration';
import { buildDedSection } from './dedUnderstanding';
import { buildQtoSection } from './qtoBridge';
/* P6 — panel Review draft + logika resolve MISSING (EF-09). */
import { DraftReviewPanel } from './DraftReviewPanel';
import { resolveMissingDimensions } from './draftReview';
import type { QtoUserDimensions } from './qtoBridge';
import {
  extractMemoryCandidates,
  extractSpecMemories,
  ingestMemoryCandidates,
  retrieveMemories,
  formatMemorySection,
  formatPreferenceLines,
  applyPersonalizationGate,
  getPreferences,
  getMemoryReport,
  type MemoryScope,
} from './memory';
import { buildRevealPlan, summarizeReveal, shouldRevealEntry, formatRupiah as formatRevealRupiah, type RevealPlan } from './streamingReveal';
import './streaming.css';
import { looksLikeNeedsAnswer, parseFloorsMention } from './rabNeeds';
import { detectBudgetAdvisoryFollowUp, getLastBudgetAdvisoryContext, advisoryGateFigures, buildGateFallbackReply } from './budgetAdvisory';
import { appendTruncationNote, composedReplyPassesGate } from './composedReply';
import { appendUserEntry, cleanRetryMessages } from './chatSubmitState';
import { detectChatLanguage, type ChatLanguage } from './chatLanguage';
/* Revisi draft RAB chat yang dikerjakan AI (2026-11-29) — modul murni
 * chatDraftRevision.ts (BUKAN draftRevision.ts universal). */
import {
  looksLikeDraftRevisionRequest,
  hasExplicitRevisionMarker,
  shouldRouteToDraftRevision,
  buildDraftRevisionPrompt,
  parseDraftRevisionPlan,
  applyDraftRevisionPlan,
  formatDraftRevisionMessage,
  draftRevisionNoDraftMessage,
  draftRevisionFallbackMessage,
  revisionReplyPassesGate,
  extractRevisionProse,
  isUsableRevisionProse,
  /* Cacat A (2026-12-02): revisi draft universal via rencana AI +
   * penargetan per percakapan (conversationDraft.ts). */
  buildUniversalDraftRevisionPrompt,
  applyUniversalDraftRevisionPlan,
  universalDraftRevisionFallbackMessage,
  universalRevisionNeedsPlan,
  /* CACAT 1 live18 (2026-12-02): orkestrasi balasan→penerapan
   * (rencana AI toleran → jaring klausa eksplisit → pesan jujur
   * per penyebab) + pengungkapan jaring. */
  applyDirectRevisionFromReply,
  applyUniversalRevisionFromReply,
  explicitNetDisclosure,
  revisionCallFailureMessage,
} from './chatDraftRevision';
import {
  captureDisplayedDraft,
  clearConversationDraft,
  currentSlotFingerprints,
  getConversationDraft,
  recordConversationDraft,
  seedConversationDraftFromMessages,
  type SlotFingerprints,
} from './conversationDraft';
/* Repeat deterministik "ulang" (2026-12-02) — detektor murni chatRepeat.ts. */
import { classifyRepeatRequest, shouldRouteRepeatWithChangeToRevision } from './chatRepeat';
import { extractRabIntentSpec } from './rabIntentSpec';
import { notificationBus } from '../../notifications/notificationBus';
import { navigateTo, paths, routeForMenu } from '../../routing/routes';
import { EZRABMascotLucu } from '../../components/mascot/EZRABMascotLucu';
import { useProject } from '../../context/ProjectContext';
import { useRole } from '../../auth/RoleContext';
import { useAuth } from '../../auth/AuthContext';
import {
  readExplicitTryoutRole,
  resolveChatWritesEnabled,
  TRYOUT_ROLE_CHANGED_EVENT,
} from '../../roles/serverRoleTryout';
import {
  setAssistantOperationContext,
  listPendingPlans,
  getPlan,
  setPlanStatus,
  executePlan,
  type OperationHost,
} from './operations';
import { buildProjectSnapshot, ProjectSnapshot, snapshotAllItems } from './projectContext';
import { unifiedConversationStore } from '../../services/ai/conversation/unifiedConversationStore';
/* FASE 3 — orkestrasi agen (agentOrchestrator.ts): objektif + rencana
 * multi-langkah + approval gate + follow-up. Dipakai lewat API-nya;
 * tidak ada runtime eksekusi kedua (executionRuntime tetap pemilik
 * eksekusi LLM). */
import {
  deriveObjective,
  formatObjectiveSection,
  buildPlanForObjective,
  savePlan,
  loadActivePlanForProject,
  approveStep,
  denyStep,
  retryStep,
  applyRegistryOutcomeToStep,
  markTransferStepCompleted,
  markQuestionnaireStepCompleted,
  markValidateStepCompleted,
  markQuestionnaireStepBypassed,
  replanForNewObjective,
  getPendingFollowUps,
  formatFollowUpMessage,
  type TaskPlan,
} from './agentOrchestrator';
/* FASE 5 — registry tool kanonis: eksekusi langkah rencana yang
 * disetujui berjalan lewat registry (bukan jalur lama); receipt
 * transfer dicatat ke trail audit registry. */
import { runPlanStepWithRegistry, PLAN_STEP_TOOL_MAP, recordTransferReceipt } from './toolRegistry';
import './ezrab-ai-chat.css';
import './markdown.css';
import '../../ai-credits/ai-credits.css';
import { useCreditSimulation } from '../../ai-credits/useCreditSimulation';
import { estimateReservationCredits, meterTexts } from '../../ai-credits/tokenMetering';
import { CreditEstimateBadge } from '../../ai-credits/components/CreditEstimateBadge';
import { CreditBalance } from '../../ai-credits/components/CreditBalance';
import { CreditTopUpModal } from '../../ai-credits/components/CreditTopUpModal';
// Perintah deterministik kelompok 1–5 (2026-11-17): callback ctx view.
import { useI18n } from '../../i18n/I18nContext';
import { exportProjectToExcel } from '../../export/excelExporter';
import { UnifiedProjectEngine } from '../../engine/unifiedProjectEngine';
import { exportProjectToPDF } from '../../export/pdfExporter';
import { brandingClient } from '../../services/brandingClient';
import { resolveHonestCompany } from '../../lib/scheduleHonesty';
import { nextVersionNumber } from '../../engine/estimateVersioning';
import { planAllowsAiFeature, aiFeatureLockedMessage, resolveAiFeatureGate } from '../../ai-credits/featureGate';
import { tariffFor, PLAN_CREDITS, FREE_INITIAL_CREDITS } from '../../ai-credits/config';
import { dokumenAiService } from '../document-ai/service';
import { getDocFromLibrary } from './dedDocSessionHolder';
import type { Company } from '../../types';
import type { ProjectSettingsPatch } from './commands/projectSettingsCommands';

// Game Space is lazy-loaded: three.js + game code split into their own chunk,
// only fetched when the user opens it via the `game` command.
const GameSpaceOverlay = lazy(() => import('../../game-space/GameSpaceOverlay'));
// P0/P1/P2: lazy overlays untuk Command Center
const DesignWizardFlowLazy = lazy(() => import('../../ai-design/DesignWizardFlow').then(m => ({ default: m.DesignWizardFlow })));
const DesignStudioLazy = lazy(() => import('../../ai-design/AiDesignStudio').then(m => ({ default: m.AiDesignStudio })));

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  /** Entry jawaban yang berasal dari pipeline AI (service.send) — pembeda
   *  dari error lokal registry/push agar tombol "Coba Lagi" hanya tampil
   *  pada kegagalan AI yang memang bisa dikirim ulang. */
  fromAi?: boolean;
  model?: string;
  ts: number;
  imageUrl?: string;
  imageName?: string;
  /** Kredit simulasi yang dipakai untuk respons ini (hanya AI). */
  creditsUsed?: number;
  /** Tombol aksi interaktif (Command Center P0) */
  actions?: ChatActionButton[];
  /** Plan operasi Asisten AI yang menunggu/sudah dikonfirmasi pada pesan ini. */
  planId?: string;
  /** Kuesioner spesifikasi adaptif yang dirender sebagai kartu interaktif
   * pada pesan ini (Adaptive Questionnaire 2026-11-12). */
  questionnaire?: QuestionnairePayload;
  /** Kartu kuesioner pada pesan ini sudah pernah dikirim (ringkasan + Ubah). */
  questionnaireSubmitted?: boolean;
  /** D-50 (16 Nov 2026): saran langkah lanjutan dari service.send
   *  (label kontrak Quick Action, mis. 'Hitung Volume') — dirender
   *  sebagai chip di bawah balon asisten. EFEMERAL SESI, tidak
   *  dipersist (seperti creditsUsed): restore dari store tidak
   *  membawanya, dan itu disengaja — saran berlaku untuk balasan
   *  yang baru saja tampil. */
  followUpSuggestions?: string[];
  /** D-50 (16 Nov 2026): dialog Quick Action lokal (klik chip saran)
   *  yang dirender sebagai kartu interaktif pada pesan ini. EFEMERAL
   *  SESI: store hanya menyimpan teks pesannya (tanpa payload
   *  dialog); reload menampilkan teksnya saja, dialog tidak bangkit. */
  quickActionResponse?: QuickActionDialogueData;
}

/**
 * B5-3 — pulihkan lapisan interaktif (tombol aksi + kuesioner) pada pesan
 * yang baru dimuat dari store. Store percakapan hanya menyimpan teks;
 * tombol/kuesioner adalah state sesi. Dipakai HANYA sesudah migrasi
 * percakapan ke proyek sementara (pesan in-memory sesi ini adalah
 * sumber kebenaran untuk pesan yang SAMA — dicocokkan per (role, isi),
 * pemakaian pertama menang). Tanpa migrasi tidak dipanggil: perilaku
 * muat-percakapan biasa (termasuk reload) tidak berubah.
 */
function mergeRestoredChatActions(restored: ChatEntry[], live: ChatEntry[]): ChatEntry[] {
  const liveByKey = new Map<string, ChatEntry>();
  for (const entry of live) {
    const key = `${entry.role}\n${entry.content}`;
    if (!liveByKey.has(key)) liveByKey.set(key, entry);
  }
  return restored.map((entry) => {
    const match = liveByKey.get(`${entry.role}\n${entry.content}`);
    if (!match || (!match.actions && !match.questionnaire)) return entry;
    return {
      ...entry,
      ...(match.actions ? { actions: match.actions } : {}),
      ...(match.questionnaire ? { questionnaire: match.questionnaire } : {}),
      ...(match.questionnaireSubmitted !== undefined
        ? { questionnaireSubmitted: match.questionnaireSubmitted }
        : {}),
    };
  });
}

/** Kontrol konfirmasi plan operasi Asisten AI (pratinjau → konfirmasi manusia). */
function PlanControls(props: {
  planId: string;
  busy: boolean;
  onConfirm: (planId: string) => void;
  onCancel: (planId: string) => void;
}): React.ReactNode {
  const plan = getPlan(props.planId);
  if (!plan) return null;
  if (plan.status === 'pending') {
    return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
        <button
          onClick={() => props.onConfirm(props.planId)}
          disabled={props.busy}
          style={{
            padding: '8px 14px', borderRadius: 8, border: '1px solid #047857',
            background: '#059669', color: '#FFFFFF', fontWeight: 700,
            fontSize: 13, cursor: props.busy ? 'default' : 'pointer', opacity: props.busy ? 0.6 : 1,
          }}
        >
          {props.busy ? 'Mengeksekusi…' : 'Konfirmasi Eksekusi'}
        </button>
        <button
          onClick={() => props.onCancel(props.planId)}
          disabled={props.busy}
          style={{
            padding: '8px 14px', borderRadius: 8, border: '1px solid var(--ez-hue-slate-border)',
            background: 'var(--ez-color-surface-secondary)', color: 'var(--ez-color-text-body)', fontWeight: 600,
            fontSize: 13, cursor: props.busy ? 'default' : 'pointer', opacity: props.busy ? 0.6 : 1,
          }}
        >
          Batalkan
        </button>
        <span style={{ fontSize: 12, color: 'var(--ez-color-text-muted)' }}>Perubahan belum berjalan sampai Anda mengonfirmasi.</span>
      </div>
    );
  }
  const note =
    plan.status === 'executed' ? 'Sudah dieksekusi — hasil terverifikasi ada pada pesan berikutnya.'
    : plan.status === 'cancelled' ? 'Pratinjau dibatalkan — tidak ada perubahan yang dibuat.'
    : plan.status === 'expired' ? 'Pratinjau kedaluwarsa — buat permintaan baru.'
    : 'Eksekusi gagal — lihat pesan hasil.';
  return <div style={{ marginTop: 8, fontSize: 12, color: 'var(--ez-color-text-muted)' }}>{note}</div>;
}

/* ---- Tipe minimal Web Speech API (Chrome: webkitSpeechRecognition) ---- */
interface EzrabSpeechAlternative { transcript: string; confidence: number }
interface EzrabSpeechRecognitionResult {
  readonly isFinal: boolean; readonly length: number;
  [index: number]: EzrabSpeechAlternative;
}
interface EzrabSpeechRecognitionResultList {
  readonly length: number;
  [index: number]: EzrabSpeechRecognitionResult;
}
interface EzrabSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: EzrabSpeechRecognitionResultList;
}
interface EzrabSpeechRecognitionErrorEvent { readonly error: string }
interface EzrabSpeechRecognition {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((event: EzrabSpeechRecognitionEvent) => void) | null;
  onerror: ((event: EzrabSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
const getSpeechRecognitionCtor = (): (new () => EzrabSpeechRecognition) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    | (new () => EzrabSpeechRecognition) | undefined;
  return Ctor ?? null;
};

const MASCOT_PNG = '/images/ezrab-mascot-greeting.png';

const fmtTime = (ts: number) =>
  new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

/* Tanggal ringkas id-ID untuk daftar riwayat percakapan. */
const fmtHistoryDate = (ts: number) => {
  const diff = Date.now() - ts;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return 'Baru saja';
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))} menit lalu`;
  if (diff < day) return `${Math.floor(diff / hour)} jam lalu`;
  if (diff < 2 * day) return 'Kemarin';
  return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
};

/* ---- CHAT-08 (GELOMBANG PERBAIKI SEMUA, 2026-11-13): wajah kegagalan AI ----
 * Kegagalan provider sebelumnya tampil sebagai satu kalimat generik tanpa
 * penyebab, tanpa panduan, tanpa jalan lanjut. Formatter murni ini
 * menyusun wajah kegagalan yang jujur + dapat ditindaklanjuti:
 *  - baris pertama = pesan layanan apa adanya (lapisan transport yang
 *    menyebut apa yang terjadi — TIDAK diganti/dikarang ulang);
 *  - lalu panduan yang benar-benar bisa dilakukan pengguna, dipilih dari
 *    kode error bila ada (konteks/validasi → persingkat/rumuskan ulang;
 *    selebihnya → Coba Lagi);
 *  - tombol "Coba Lagi" sudah ada di bawah gelembung error (render
 *    m.isError && m.fromAi) — panduan menunjuk ke tombol itu, bukan
 *    menciptakan jalur retry baru (lifecycle tidak disentuh).
 * Tanpa emoji (aturan 0-emoji permukaan brand). Pesan mentah teknis
 * (mis. "Failed to fetch" dari Error mentah) dinormalisasi ke kalimat
 * Indonesia yang setara maknanya — bukan penyebab yang dikarang. */
function formatAiFailureMessage(serviceMessage: string, errorCode?: string | null): string {
  let base = (serviceMessage || '').trim();
  if (!base) base = 'Layanan AI gagal memproses permintaan.';
  else if (/failed to fetch|networkerror|load failed|econnrefused|econnreset/i.test(base)) {
    base = 'Tidak dapat terhubung ke layanan AI. Periksa koneksi internet Anda.';
  } else if (/timed out|timeout/i.test(base)) {
    base = 'Layanan AI tidak merespons tepat waktu.';
  }
  // Kode yang penyebabnya ada di ISI permintaan (bukan di layanan):
  // retry buta tidak membantu — pengguna harus mengubah pesannya dulu.
  const shortenFirst = new Set([
    'CONTEXT_BUDGET_EXCEEDED', 'PAYLOAD_TOO_LARGE', 'AI_BAD_REQUEST',
    'INVALID_REQUEST', 'CONTENT_REJECTED',
  ]).has(errorCode ?? '');
  const retryLine = shortenFirst
    ? 'Coba persingkat atau rumuskan ulang pesan Anda, lalu ketuk tombol "Coba Lagi" di bawah pesan ini.'
    : 'Ketuk tombol "Coba Lagi" di bawah pesan ini untuk mengirim ulang pertanyaan Anda. Bila terus gagal, coba persingkat pesan atau mulai percakapan baru.';
  return `${base}\n\n${retryLine}\nPesan dan draft Anda tetap tersimpan — tidak ada data yang hilang.`;
}

interface EzrabAiViewProps {
  /** Navigate to a workspace menu (injected by WorkspaceView) */
  onNavigate?: (menu: string) => void;
  /** Current menu id for contextual responses */
  currentMenu?: string;
  /** Active project snapshot (null when none selected) */
  activeProject?: { id: string; name: string } | null;
  /** All projects visible to the user */
  projects?: Array<{ id: string; name: string }>;
  /** Active project RAB total (null when unknown) */
  projectTotal?: number | null;
}

export const EzrabAiView: React.FC<EzrabAiViewProps> = ({
  onNavigate, currentMenu = 'ezrab-ai', activeProject = null, projects = [], projectTotal = null,
}) => {
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  /* Cermin ref transkrip (perbaikan bug bubble kirim-pertama
   * 2026-12-02): submit kedua hasil scheduleComposedReply/
   * scheduleDraftRevision menangkap closure render SEBELUM append
   * optimistis ter-commit — membaca `messages` dari closure itu
   * berarti membaca [] basi, dan cabang echo=false menimpa state
   * dengannya (bubble user hilang dari tampilan). Semua komputasi
   * transkrip di submit membaca cermin ini (diperbarui sinkron di
   * situs append/clean + tiap render), tidak pernah closure basi. */
  const messagesRef = useRef<ChatEntry[]>([]);
  messagesRef.current = messages;
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  /* S3-A (2026-11-23): cermin ref `busy` untuk listener storage
   * lintas-tab (didaftarkan sekali, deps [] — tidak boleh membaca
   * state render yang basi). Refresh eksternal DITUNDA selama turn
   * AI berjalan (hindari menukar konteks di tengah turn; konflik
   * tetap tertangkap guard tulis sesudah turn selesai). */
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  /* S3-C (F2/F3, 2026-11-23) — awalan conversationId eksekusi yang
   * BUKAN Chat AI dan dikecualikan dari "eksekusi aktif view": kunci
   * runtime modal spreadsheet (`spreadsheetModalExecutionKey` di
   * SmartAddWorkItemModal.tsx). Generasi pratinjau modal bukan
   * permintaan chat — tidak boleh mengunci composer atau menjadi
   * target tombol Berhenti Chat AI. */
  const NON_CHAT_EXECUTION_PREFIXES = ['spreadsheet-modal:'];
  // D-50 (16 Nov 2026): pemrosesan langkah dialog Quick Action lokal
  // (pilihan/konfirmasi) — terpisah dari `busy` (pengiriman AI) agar
  // dialog dapat diproses tanpa menyalakan indikator thinking chat.
  const [qaBusy, setQaBusy] = useState(false);
  // Timing terpusat (spesifikasi 2026-10-27): teks status pemrosesan
  // mengikuti klasifikasi permintaan.
  const [thinkingText, setThinkingText] = useState('EZRAB sedang berpikir…');
  // Eksekusi AI persisten (lifecycle fix 2026-11-12): kepemilikan request
  // hidup di executionRuntime (modul), BUKAN di komponen ini — navigasi
  // (unmount) tidak lagi membatalkan pekerjaan AI yang sedang berjalan.
  // `activeExec` = eksekusi yang sedang berjalan pada percakapan aktif
  // (null bila tidak ada); dipakai untuk indikator busy + tombol Berhenti.
  const [activeExec, setActiveExec] = useState<AiExecutionRecord | null>(null);
  // S9 — tahap yang DILAPORKAN gelembung thinking diturunkan dari LOG
  // EVENT (stageHistory) lewat reportedExecutionStage, bukan dari field
  // `stage` mentah: yang tampil adalah tahap yang benar-benar
  // dipancarkan; null bila belum ada event (tanpa tahap karangan).
  const reportedActiveStage = reportedExecutionStage(activeExec);
  /* Streaming Fase 2 (mockup-chat-ai-streaming, 2026-11-27):
   * - streaming = jawaban AI yang sedang di-reveal kata per kata
   *   (streamingReveal.ts); entry ditempel ke `messages` hanya sesudah
   *   reveal selesai — persist ke store tetap memakai teks penuh di
   *   jalur kirim seperti sebelumnya.
   * Owner 2026-11-27: penghitung detik gelembung thinking ("1,4 dtk")
   * dihapus dari tampilan; helper formatElapsedDtk di streamingReveal.ts
   * tetap dipertahankan (masih diuji suite chatAiStreamingFase2). */
  const [streaming, setStreaming] = useState<{
    entry: ChatEntry;
    plan: RevealPlan;
    step: number;
    conversationId: string | null;
  } | null>(null);
  /* Cermin ref `streaming` untuk penyelesaian instan dari callback
   * (menghindari setState di dalam updater — StrictMode bisa memanggil
   * updater dua kali dan entry akan tertempel ganda). */
  const streamingRef = useRef<typeof streaming>(null);
  useEffect(() => { streamingRef.current = streaming; }, [streaming]);
  // Penanda terputus (jaminan reload §8): pesan pengguna terakhir tanpa
  // balasan + tidak ada eksekusi hidup = request terputus; tampil sebagai
  // banner dengan aksi Coba Lagi manual (tidak pernah auto-resubmit).
  const [interruptedPrompt, setInterruptedPrompt] = useState<string | null>(null);

  // D-47 (Batch E): Mode AI dipersist ke localStorage (`ezrab_chat_ai_mode`)
  // dan dipulihkan saat mount — pilihan Mendalam tidak lagi reset ke
  // Cepat sesudah reload. Nilai tak dikenal → default 'fast'.
  const [mode, setMode] = useState<'fast' | 'advanced'>(() => loadChatAiMode());
  const changeChatMode = (next: 'fast' | 'advanced') => {
    setMode(next);
    saveChatAiMode(next);
  };
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  /* Lampiran file TEKS (2026-10-26): isi dibaca via File.text() dan dikirim
   * sebagai blok konteks ke AI. Jalur lampiran gambar lama dihapus — model
   * teks tidak bisa "melihat" gambar sehingga lampiran gambar tidak berguna.
   * Pesan penolakan format/ukuran tampil inline di `attachError`. */
  const [attached, setAttached] = useState<TextAttachment | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  // --- AI Credits (simulasi frontend) ---
  const { balance, source, consume, topUp, setPlan } = useCreditSimulation();
  const [creditConfirm, setCreditConfirm] = useState<{ estimate: number; pending: () => void } | null>(null);
  const [creditTopUpOpen, setCreditTopUpOpen] = useState(false);
  // Estimasi kredit LIVE berbasis token (Amendemen Spec Billing v1.1):
  // token masuk = riwayat percakapan + draf saat ini, token keluar =
  // tunjangan reservation. Settlement sesudah jawaban memakai token
  // aktual teks terkirim + teks jawaban (lihat titik debit di submit()).
  const liveReservationCredits = estimateReservationCredits(
    [...messages.map((m) => m.content), input].join('\n'),
  );
  const chatEstimate = {
    min: liveReservationCredits,
    max: liveReservationCredits,
    feature: 'chat-ai' as const,
    model: mode === 'fast' ? 'FAST' : 'ADVANCED',
    isCalibratedDraft: true,
  };
  const [listening, setListening] = useState(false);
  /** Game Space overlay — opened by the `game` command, closed back to chat. */
  const [gameSpaceOpen, setGameSpaceOpen] = useState(false);
  /** Chat-to-RAB Fase 2: menunggu jawaban "Lengkapi kebutuhan" dari pengguna */
  const [awaitingNeeds, setAwaitingNeeds] = useState(false);
  /** Step 3 Magic AI (2026-11-26, Gap D): sapaan proyek baru baru saja
   *  disematkan dan menunggu jawaban JENIS RAB lewat ketuk chip kategori
   *  ("Rumah Tinggal", "Gudang", …). Selama aktif, ketukan chip dirutekan
   *  deterministik lewat tryGreetingRabType (bukan ke pipeline AI);
   *  pesan lain menggugurkan status ini dan diproses normal. */
  const [awaitingRabType, setAwaitingRabType] = useState(false);
  /** D1: kartu pilihan RAB bertipe menunggu koreksi/pilihan pengguna */
  const [awaitingChoice, setAwaitingChoice] = useState(false);
  /** D5 (2026-11-26, perintah owner): menunggu jawaban atas pertanyaan
   *  budget OVER (kurangi lingkup / tambah budget / ganti spek) */
  const [awaitingBudgetDecision, setAwaitingBudgetDecision] = useState(false);
  /** Klarifikasi subtipe (2026-10-23): menunggu jawaban "Jalan apa?" */
  const [awaitingSubtype, setAwaitingSubtype] = useState(false);
  /** Gerbang klarifikasi material (2026-11-10): menunggu jawaban bahan
   *  ("Bahan rangka & penutup atapnya apa?") sebelum draft disusun */
  const [awaitingMaterial, setAwaitingMaterial] = useState(false);
  /** Intake konteks proyek (Conversational Intelligence 2026-11-10):
   *  menunggu jawaban konsep/fasilitas/kondisi pada percakapan
   *  landscape — konteks proyek terstruktur hidup di actionRegistry */
  const [awaitingConcept, setAwaitingConcept] = useState(false);
  /** Klarifikasi topik (2026-10-23): menunggu query lanjutan atas kartu
   *  klarifikasi — nilai = mode ('ahsp' | 'harga-material' | 'harga-upah'
   *  | 'harga-alat' | 'template'); null = tidak menunggu. */
  const [awaitingClarify, setAwaitingClarify] = useState<string | null>(null);
  /** Full AI dari kartu jalur: pesan berikutnya WAJIB ke pipeline AI
   *  (lewati router lokal) — prompt-nya memang berbentuk perintah RAB yang
   *  akan tertangkap CREATE_RAB_SUMMARY bila dirutekan ulang. */
  const forceAiRef = useRef(false);
  /** LLM SEBAGAI PEMBACA (2026-11-29): payload sekali-pakai untuk
   *  jawaban tersusun (composed) dari registry mana pun — pesan
   *  fallback deterministik + tombol + angka grounding + blok data
   *  deterministik (appendBlock: tabel RAB / draf Tahap 1 / blok
   *  pertanyaan). Disetel cabang lokal yang membawa fullAiPrompt,
   *  dikonsumsi oleh pengiriman pipeline yang sama (forcedAi) saat
   *  entry jawaban dibangun — sukses + SEMUA angka grounding muncul
   *  digit-per-digit + bukan dump katalog → jawaban tersusun +
   *  appendBlock menempel; gagal / kosong / angka tidak muncul /
   *  dump katalog → fallback deterministik + tombol yang sama.
   *  Selalu dibersihkan bila pengiriman itu disalip/dibatalkan,
   *  agar tidak pernah bocor ke pengiriman lain. */
  const pendingComposedFullAiRef = useRef<{
    fallbackMessage: string;
    actions: ChatActionButton[];
    figures: number[];
    appendBlock?: string;
  } | null>(null);
  /** Revisi draft RAB chat yang dikerjakan AI (2026-11-29) — payload
   *  sekali-pakai cerminan pendingComposedFullAiRef: draft yang direvisi
   *  + pesan fallback deterministik + tombol + bahasa + teks mentah.
   *  Disetel scheduleDraftRevision, dikonsumsi pengiriman pipeline yang
   *  sama (forcedAi) — sukses + rencana ter-parse + ≥1 change diterapkan
   *  → draft revisi nyata (tabel + total baru); gagal / stall / kosong /
   *  0 applied → fallback deterministik jujur. Selalu dibersihkan di
   *  semua jalur yang membersihkan composed ref (sukses, error, abort). */
  const pendingDraftRevisionRef = useRef<{
    draft: DirectRabResult;
    fallbackMessage: string;
    actions: ChatActionButton[];
    language: ChatLanguage;
    rawText: string;
  } | null>(null);
  /* Cacat A2 (2026-12-02) — payload sekali-pakai revisi draft
   * UNIVERSAL via rencana AI (cermin pendingDraftRevisionRef):
   * draft universal percakapan ini + fallback jujur + bahasa + teks
   * mentah. Dikonsumsi pengiriman forcedAi yang sama; sukses →
   * kandidat Gate 3 (pratinjau, BUKAN aktivasi langsung). */
  const pendingUniversalRevisionRef = useRef<{
    draft: UniversalDraft;
    fallbackMessage: string;
    language: ChatLanguage;
    rawText: string;
    conversationId: string | null;
  } | null>(null);
  /** Teks user terakhir yang BENAR-BENAR dikirim ke pipeline AI
   *  (diisi tepat sebelum service.send — bukan pada jawaban lokal
   *  registry). Target tombol "Coba Lagi" pada pesan error AI. */
  const lastAiPromptRef = useRef<string | null>(null);
  /** S3-C (S3): percakapan pemilik lastAiPromptRef — getRetryPrompt
   *  hanya memakai prompt itu bila percakapan ini masih tampil.
   *  Tanpa cap ini, retry dari banner di proyek B mengirim ulang
   *  prompt A ke percakapan B (prompt global + error lintas-proyek). */
  const lastAiPromptConversationIdRef = useRef<string | null>(null);
  /** F-6B (GELOMBANG PERBAIKI SEMUA): id store dari pesan error AI
   *  terakhir yang dipersist (LLM !success / catch). Dipakai retry
   *  untuk menggantikan record tersimpan itu dengan hasil retry —
   *  tanpa ini error lama bangkit lagi sesudah reload di samping
   *  balasan sukses. Hanya error pipeline AI yang dilacak (error
   *  lokal registry/push tidak pernah masuk ke sini). */
  const lastAiErrorMessageIdRef = useRef<string | null>(null);
  /** F-6B: id entry error tersimpan yang sedang digantikan oleh satu
   *  percobaan retry. Diisi di cabang echo=false submit, dikonsumsi
   *  (sekali pakai) oleh persistMessage asisten pertama sesudahnya,
   *  dan selalu dibersihkan di awal submit — tidak pernah bocor ke
   *  pengiriman yang tidak terkait. */
  const retryReplacesMessageIdRef = useRef<string | null>(null);
  // P0 Command Center: wizard & design studio overlays
  const [rabWizardOpen, setRabWizardOpen] = useState(false);
  const [designStudioOpen, setDesignStudioOpen] = useState(false);
  const [designPrompt, setDesignPrompt] = useState<string | undefined>(undefined);

  /* ---- FASE 5A: project grounding + conversation persistence ---- */
  const {
    currentProject, projectRabItems, projectScheduleTasks, bulkAddRabItems, getLastBulkAddOutcome,
    updateRabItemFull, updateRabItemUnitPrice, deleteRabItem, bulkDeleteRabItems,
    createVersionSnapshot, saveStatus,
    // Rename proyek (2026-11-17): updateProject + daftar konteks untuk
    // callback renameProject intent RENAME_PROJECT (dinamai
    // contextProjects agar tidak bentrok dengan prop `projects`).
    updateProject, projects: contextProjects,
    // Perintah deterministik kelompok 1–5 (2026-11-17): callback ctx
    // untuk intent proyek / QTO / revisi / pengaturan.
    createProject, deleteProject, duplicateProjectData, refreshProjectTotals,
    projectQtoItems, createManualQtoItem, syncQtoToRabSpreadsheet,
    createEstimateVersion, estimateVersions,
    // Workstream B1 (2026-11-19, P6): override harga per-proyek.
    updateProjectPriceOverride,
    // Sisa 3/4 (2026-12-03): navigasi "Buka Spreadsheet RAB" membawa
    // id proyek tujuan eksplisit — proyek itu dijadikan aktif sesaat
    // sebelum navigasi, bukan mengandalkan proyek aktif ambient.
    setCurrentProjectId,
  } = useProject();
  // Suffix duplikat i18n (kelompok 1, pola DraftProjectsView).
  const { t } = useI18n();
  // Prefer live context; fall back to props (keeps standalone usage working).
  const effProject = currentProject ?? activeProject;
  // Override harga per-proyek (Workstream B1, 2026-11-19, P6): satu
  // fungsi dipakai ctx submit + cabang tombol konfirmasi — menolak bila
  // proyeknya bukan proyek aktif saat ini (updateProjectPriceOverride
  // milik konteks diam-diam no-op tanpa currentProjectId, jadi
  // penolakan eksplisit ini yang membuat registry menjawab jujur).
  const applyProjectPriceOverride = (projectId: string, input: ProjectPriceOverrideInput): boolean => {
    if (!effProject || effProject.id !== projectId) return false;
    if (!contextProjects.some((p) => p.id === projectId)) return false;
    updateProjectPriceOverride(input.resourceCode, input.resourceName, input.category, input.unit, input.masterPrice, input.projectPrice);
    return true;
  };
  // GATE 1 (5A) — SELURUH ChatActionContext untuk executeIntent memakai
  // effProject sebagai activeProject (bukan prop activeProject mentah):
  // prop itu null pada mount yang mengandalkan currentProject dari
  // konteks workspace — registry yang menerima null tidak dapat mengikat
  // konteks intake/draft ke proyek (snapshot registry tidak tersimpan).
  const projectSnapshot: ProjectSnapshot | null = buildProjectSnapshot(
    // B4: teruskan SELURUH field konfigurasi biaya proyek — memotongnya
    // ke {id,name,costSummary} menghilangkan overhead & flag PPN sehingga
    // total chat menyimpang dari grand total dashboard/Rekap.
    effProject
      ? {
          id: effProject.id,
          name: effProject.name,
          overheadPercent: (effProject as any).overheadPercent,
          profitPercent: (effProject as any).profitPercent,
          ppnPercent: (effProject as any).ppnPercent,
          pphPercent: (effProject as any).pphPercent,
          ppnEnabled: (effProject as any).ppnEnabled,
          pphEnabled: (effProject as any).pphEnabled,
          costSummary: (effProject as unknown as { costSummary?: Record<string, unknown> }).costSummary as never,
        }
      : null,
    projectRabItems as unknown as Array<Record<string, unknown>>,
  );
  // Conversation store is keyed by project; use a stable key when none is active.
  const storeProjectId = effProject?.id ?? '__ezrab_ai_global__';
  const convIdRef = useRef<string | null>(null);
  /* B5-3 — cermin proyek aktif untuk ensurer proyek-draft (dipanggil
   * registry di luar render; ditulis tiap render agar selalu segar —
   * pola yang sama dengan projectRef di bawah). */
  const liveProjectRef = useRef<typeof effProject>(null);
  liveProjectRef.current = effProject;
  /* B5-3 — migrasi percakapan yang menunggu efek muat-percakapan:
   * dicatat ensurer saat proyek sementara dibuat (di tengah handler,
   * SEBELUM pesan draft dipersisten ke percakapan lama); dieksekusi
   * efek muat-percakapan sesudah re-render, saat semua pesan sudah
   * tersimpan. Percakapan lama TIDAK dihapus (tetap tersimpan di bawah
   * kunci proyek global sebagai arsip). */
  const pendingConversationMigrationRef = useRef<{
    fromProjectId: string;
    fromConversationId: string;
    toProjectId: string;
  } | null>(null);
  /* S3-C (F1) — peta migrasi B5-3 tahan-sesi (diisi efek
   * muat-percakapan saat ia mengonsumsi pendingConversationMigrationRef):
   * percakapan asal → percakapan aktif proyek-sementara. resolveSendScope
   * memakainya untuk merutekan pesan pasca-await ke tujuan migrasi. */
  const migratedConversationRef = useRef(new Map<string, { toConversationId: string; toProjectId: string }>());
  /* B5-3 — proyek yang efek pemulihan intake-nya dilewati SEKALI:
   * proyek sementara yang baru dibuat sesi ini snapshot-nya juga baru
   * (bukan "sesi sebelumnya") — pemulihan + pesannya ditunda sampai
   * mount berikutnya (navigasi kembali / reload), saat pesannya benar. */
  const skipIntakeRestoreForRef = useRef<string | null>(null);
  // Cermin state dari convIdRef agar item aktif di daftar riwayat bisa
  // ter-highlight dan ikut re-render.
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  // True setelah percakapan tersimpan selesai di-restore — entry AI baru
  // diproses setelah ini agar tidak menimpa riwayat (stale closure).
  const [conversationReady, setConversationReady] = useState(false);
  /* NEW-02 (Batch E): kegagalan persist terakhir yang terlihat pengguna.
   * null = tidak ada kegagalan (atau sudah pulih sesudah persist sukses).
   * Pesan tampil sebagai banner peringatan di dalam chat — kegagalan
   * persist TIDAK PERNAH lagi diam-diam terlihat seperti sukses. */
  const [persistError, setPersistError] = useState<string | null>(null);
  /* D-46 (Batch E): draft composer tahan navigasi. Draft disimpan per
   * percakapan (debounce 300 md + flush saat unmount), dipulihkan saat
   * percakapan aktif berubah, dihapus saat pesan terkirim. Cermin ref
   * dipakai flush unmount (closure cleanup tidak melihat state terbaru)
   * dan guard pulih (jangan menimpa ketikan yang sudah ada). */
  const inputRef = useRef('');
  const storeProjectIdRef = useRef(storeProjectId);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { inputRef.current = input; }, [input]);
  useEffect(() => { storeProjectIdRef.current = storeProjectId; }, [storeProjectId]);
  const saveDraftSoon = useCallback((text: string) => {
    // Tangkap convId + projectId SAAT dijadwalkan: bila pengguna pindah
    // percakapan dalam 300 md, timer tidak boleh menyimpan draft
    // percakapan lama di bawah kunci percakapan baru.
    const convId = convIdRef.current;
    const pid = storeProjectIdRef.current;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = setTimeout(() => {
      draftSaveTimerRef.current = null;
      if (convId) saveChatDraft(convId, pid, text);
    }, 300);
  }, []);
  const clearDraftNow = useCallback(() => {
    if (draftSaveTimerRef.current) {
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    if (convIdRef.current) clearChatDraft(convIdRef.current);
  }, []);
  // Pulihkan draft percakapan aktif (mount + ganti percakapan). Hanya
  // bila kotak input masih kosong — tidak menimpa ketikan/prefill.
  useEffect(() => {
    if (!conversationReady || !activeConvId) return;
    const draft = loadChatDraft(activeConvId, storeProjectId);
    if (draft && !inputRef.current) setInput(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationReady, activeConvId, storeProjectId]);
  // Flush saat unmount (navigasi): ketikan <300 md terakhir ikut tersimpan.
  useEffect(() => () => {
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    if (inputRef.current && convIdRef.current) {
      saveChatDraft(convIdRef.current, storeProjectIdRef.current, inputRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- Riwayat Percakapan (daftar kompak di mode awal + panel header) ---- */
  interface HistoryItem { id: string; title: string; updatedAt: number; messageCount: number }
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  /** Panel dropdown riwayat dari tombol "Riwayat" di header. */
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /**
   * D-48 (Batch E): percakapan yang menunggu konfirmasi hapus. Tombol
   * tong sampah HANYA mengisi state ini (dialog terbuka) — mutasi hapus
   * hanya terjadi sesudah pengguna menekan "Hapus" di dialog. Batal =
   * tidak ada yang dihapus. Pola dialog in-app yang sama dengan Batch A
   * (D-68/D-84) — bukan window.confirm.
   */
  const [pendingDeleteConv, setPendingDeleteConv] = useState<HistoryItem | null>(null);
  useEffect(() => {
    if (!pendingDeleteConv) return undefined;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPendingDeleteConv(null); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [pendingDeleteConv]);
  /** D-49 (Batch E): panel Tentang/version dari judul header. */
  const [aboutOpen, setAboutOpen] = useState(false);
  useEffect(() => {
    if (!aboutOpen) return undefined;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAboutOpen(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [aboutOpen]);

  /* ---- FASE 3 — Rencana tugas agen (panel Rencana) ---- *
   * Rencana multi-langkah per proyek/percakapan (agentOrchestrator):
   * dipersist di storage lokal, selamat dari navigasi & reload.
   * Follow-up disajikan SEKALI saat kembali (banner di dalam chat),
   * bukan toast berulang. */
  const [agentPlan, setAgentPlan] = useState<TaskPlan | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  /* Mockup v2 (2026-11-27) — detail Rencana Tugas di-hide bila tidak
   * penting: daftar langkah panjang hanya terbuka otomatis bila ada
   * langkah yang butuh perhatian (menunggu persetujuan / gagal /
   * terhenti / sedang berjalan); selebihnya panel hanya menampilkan
   * ringkasan + tombol "Lihat detail". Pilihan manual pengguna
   * (planDetailsManual) mengalahkan aturan otomatis sampai panel
   * ditutup — tiap kali dibuka, aturan otomatis berlaku lagi. */
  const [planDetailsManual, setPlanDetailsManual] = useState<boolean | null>(null);
  const planAttentionCount = agentPlan?.steps.filter((s) => s.status === 'awaiting-approval' || s.status === 'failed' || s.status === 'blocked' || s.status === 'running').length ?? 0;
  const planDoneCount = agentPlan?.steps.filter((s) => s.status === 'succeeded' || s.status === 'partially-succeeded').length ?? 0;
  const planDetailsOpen = planDetailsManual ?? ((agentPlan?.steps.length ?? 0) > 0 && planAttentionCount > 0);
  useEffect(() => { if (!planOpen) setPlanDetailsManual(null); }, [planOpen]);
  /* P6 — panel Review draft: dibuka dari menu ⋯. reviewTick memaksa
   * render ulang sesudah aksi panel (singleton draft dibaca segar
   * tiap render, tetapi React tidak tahu singleton berubah). */
  const [reviewOpen, setReviewOpen] = useState(false);
  /* Mockup v2 (2026-11-27) — detail Review draft di-hide bila tidak
   * penting (aturan yang sama dengan rencana: terbuka otomatis hanya
   * bila ada item belum berharga / peringatan draft; selebihnya hanya
   * ringkasan + tombol "Lihat detail"). Aturan otomatisnya dihitung
   * di dalam dialog dari draft aktif; pilihan manual di-reset tiap
   * kali dialog ditutup. */
  const [reviewDetailsManual, setReviewDetailsManual] = useState<boolean | null>(null);
  const [, setReviewTick] = useState(0);
  const [followUpBanner, setFollowUpBanner] = useState<string | null>(null);
  const agentPlanRef = useRef<TaskPlan | null>(null);
  const updateAgentPlan = useCallback((mutate: (p: TaskPlan) => TaskPlan) => {
    const prev = agentPlanRef.current;
    if (!prev) return;
    const next = mutate(prev);
    agentPlanRef.current = next;
    setAgentPlan(next);
    try { savePlan(next); } catch { /* persistensi rencana tidak boleh menggagalkan chat */ }
  }, []);
  const setAgentPlanTracked = useCallback((plan: TaskPlan | null) => {
    agentPlanRef.current = plan;
    setAgentPlan(plan);
    if (plan) { try { savePlan(plan); } catch { /* abaikan */ } }
  }, []);

  /* ---- Streaming Fase 2 (mockup-chat-ai-streaming) ---- *
   * beginStreamingReveal: jawaban asisten sukses ditampilkan kata per
   * kata (bukan sekaligus). Owner 2026-11-28: berlaku untuk SEMUA
   * balasan asisten — jawaban LLM maupun deterministik/lokal
   * (kuesioner, draf RAB langsung, jawaban budget, balasan tombol
   * aksi). Gerbang `fromAi` DILUAR: entry lokal memang tidak membawa
   * `fromAi` dan itu bukan alasan tampil-sekaligus; provenance TIDAK
   * diubah — entry lokal tetap tanpa `fromAi` (dipakai tombol "Coba
   * Lagi" dkk.). Kelayakan dicek shouldRevealEntry (streamingReveal).
   * Fallback ke tampil-sekaligus (perilaku lama): jawaban gagal,
   * jawaban kosong, plan reveal kosong, atau prefers-reduced-motion.
   * Persist ke store TIDAK berubah — teks penuh sudah dipersist di
   * jalur kirim sebelum pemanggilan ini.
   * finishStreamingRevealNow: selesaikan reveal seketika (dipakai
   * pengiriman baru yang datang saat reveal masih berjalan + tombol
   * Baru). Entry hanya ditempel bila percakapan asal masih tampil —
   * jawaban milik percakapan lama tidak pernah bocor ke percakapan
   * baru (teksnya tetap tersimpan di store percakapan asal). */
  const beginStreamingReveal = useCallback((entry: ChatEntry) => {
    const full = entry.content ?? '';
    if (!shouldRevealEntry(entry)) {
      setMessages((prev) => [...prev, entry]);
      return;
    }
    const plan = buildRevealPlan(full);
    if (plan.totalSteps === 0) {
      setMessages((prev) => [...prev, entry]);
      return;
    }
    setStreaming({ entry, plan, step: 0, conversationId: convIdRef.current ?? null });
  }, []);
  const finishStreamingRevealNow = useCallback(() => {
    const cur = streamingRef.current;
    if (!cur) return;
    streamingRef.current = null;
    setStreaming(null);
    if (cur.conversationId === (convIdRef.current ?? null)) {
      setMessages((msgs) => [...msgs, cur.entry]);
    }
  }, []);

  const refreshHistory = useCallback(() => {
    try {
      const list = unifiedConversationStore.listConversations(storeProjectId);
      setHistoryItems(list.slice(0, 8).map((c) => {
        const rawTitle = (c.title ?? '').trim();
        const placeholder = !rawTitle || rawTitle === 'Percakapan baru' || rawTitle === 'Percakapan Copilot';
        const firstUser = (c.messages ?? []).find((m) => m.role === 'user');
        return {
          id: c.id,
          title: placeholder
            // D-50 (defence in depth): judul turunan dari pesan pertama
            // tidak pernah menampilkan token routing internal — pesan
            // lama yang tersimpan bersama token tetap tampil bersih.
            ? (firstUser ? stripQuickActionToken(firstUser.content).slice(0, 60) : 'Percakapan baru')
            : rawTitle,
          updatedAt: c.updatedAt,
          messageCount: (c.messages ?? []).length,
        };
      }));
    } catch {
      /* storage failure is non-fatal — riwayat hanya tidak tampil */
    }
  }, [storeProjectId]);

  // Segarkan daftar saat percakapan siap, saat jumlah pesan berubah, dan
  // saat store berubah (pesan masuk dari permukaan AI lain).
  useEffect(() => { refreshHistory(); }, [refreshHistory, conversationReady, messages.length]);

  /* Streaming Fase 2 — penggerak reveal: majukan satu langkah reveal
   * tiap delay langkahnya (kata 46 mdtk, baris tabel 210 mdtk, tick
   * total 30 mdtk — dari rencana streamingReveal.ts). Langkah terakhir
   * menempelkan entry penuh ke `messages` (hanya bila percakapan asal
   * masih tampil) lalu membersihkan state streaming. */
  useEffect(() => {
    if (!streaming) return undefined;
    const { plan, step } = streaming;
    if (step >= plan.totalSteps) {
      const cur = streamingRef.current;
      if (cur && cur.conversationId === (convIdRef.current ?? null)) {
        setMessages((prev) => [...prev, cur.entry]);
      }
      streamingRef.current = null;
      setStreaming(null);
      return undefined;
    }
    const current = plan.steps[step];
    const id = window.setTimeout(() => {
      setStreaming((prev) => (prev ? { ...prev, step: prev.step + 1 } : prev));
    }, current.delayMs);
    return () => window.clearTimeout(id);
  }, [streaming]);

  // Berlangganan eksekusi persisten (lifecycle fix 2026-11-12): cleanup
  // efek ini HANYA unsubscribe — TIDAK PERNAH meng-abort eksekusi.
  // Navigasi (unmount) bukan pembatalan; pekerjaan AI terus berjalan di
  // executionRuntime dan statusnya dibaca lagi saat view ter-mount kembali.
  useEffect(() => {
    if (!conversationReady || !activeConvId) return;
    // Keadaan dibaca dari registry saat notifikasi tiba (bukan dari
    // snapshot notifikasi): notifikasi dari record lama yang sudah
    // digantikan tidak boleh mematikan indikator eksekusi yang baru.
    return subscribeExecution(activeConvId, () => {
      const current = getActiveExecution(activeConvId);
      // S3-C (F2/F3, 2026-11-23): busy + eksekusi aktif dimiliki VIEW,
      // bukan percakapan. Sebelumnya efek ini menulis
      // setBusy(current !== null) — ganti proyek/percakapan di tengah
      // request me-reset busy ke false walau request proyek lama masih
      // berjalan, sehingga pengguna bisa kirim/newChat di proyek baru
      // (S2/S5) dan tombol Berhenti kehilangan targetnya (S4b).
      // Fallback ke eksekusi chat terakhir yang hidup di percakapan
      // mana pun (tetap benar sesudah remount — registry runtime
      // memegang recordnya). Eksekusi modal spreadsheet dikecualikan
      // (bukan Chat AI).
      const viewLive = current ?? getAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES);
      setActiveExec(viewLive);
      setBusy(viewLive !== null);
    });
  }, [conversationReady, activeConvId]);
  useEffect(() => {
    try {
      return unifiedConversationStore.subscribe(() => refreshHistory());
    } catch {
      return undefined;
    }
  }, [refreshHistory]);

  // Load persisted conversation on mount / project change.
  useEffect(() => {
    // B5-3 — migrasi percakapan ke proyek sementara yang baru dibuat:
    // dijalankan DI SINI (bukan di ensurer) karena proyek baru menjadi
    // aktif lewat re-render dan efek ini berjalan pada perubahan
    // storeProjectId. URUTAN YANG BENAR (DEFECT-1, 2026-11-23): pesan
    // draft BELUM tentu tersimpan saat efek ini berjalan — postAssistant
    // menunggu gateWait (RAB 5–20 dtk) SEBELUM persistMessage, jadi
    // salinan di sini hanya membawa pesan yang SUDAH tersimpan (mis.
    // prompt user). Pesan draft tetap selamat karena persistMessage
    // me-resolve proyek SAAT persist dari storeProjectIdRef (live) —
    // persist sesudah migrasi mendarat di percakapan proyek-sementara,
    // persist sebelum migrasi ikut tersalin ke sana. Gagal migrasi =
    // percakapan baru dimulai kosong (pesan lama tetap tersimpan di
    // proyek global) — tidak pernah crash.
    let migrated = false;
    let migrationConsumed: { fromConversationId: string; toProjectId: string } | null = null;
    const migration = pendingConversationMigrationRef.current;
    if (migration && migration.toProjectId === storeProjectId) {
      pendingConversationMigrationRef.current = null;
      migrationConsumed = migration;
      try {
        const source = unifiedConversationStore.getConversation(
          migration.fromConversationId,
          migration.fromProjectId,
        );
        if (source && source.messages.length > 0) {
          const target = unifiedConversationStore.createConversation(
            migration.toProjectId,
            source.title || 'Percakapan Copilot',
          );
          for (const m of source.messages) {
            unifiedConversationStore.appendMessage(target.id, migration.toProjectId, {
              id: m.id,
              role: m.role,
              content: m.content,
              createdAt: m.createdAt,
              timestamp: m.timestamp,
            });
          }
          migrated = true;
        }
      } catch (e) {
        console.warn('[B5-3] Migrasi percakapan ke proyek sementara gagal:', e);
      }
    }
    try {
      const conv = unifiedConversationStore.getOrCreateActiveConversation(storeProjectId);
      // S3-C (F1): catat pemetaan migrasi B5-3 (percakapan asal →
      // percakapan aktif proyek-sementara) secara TAHAN-SESI.
      // pendingConversationMigrationRef sudah dikonsumsi di atas, tetapi
      // resolveSendScope masih membutuhkannya: pesan pasca-await dari
      // pengiriman yang sama (postAssistant menunggu gateWait) milik
      // percakapan TUJUAN migrasi — bukan percakapan asal, bukan pula
      // percakapan proyek lain yang sedang tampil. Dicatat untuk
      // SEMUA konsumsi migrasi (termasuk sumber kosong/gagal salin —
      // percakapan aktif proyek-sementara tetap tujuan persist live).
      if (migrationConsumed) {
        migratedConversationRef.current.set(migrationConsumed.fromConversationId, {
          toConversationId: conv.id,
          toProjectId: storeProjectId,
        });
      }
      convIdRef.current = conv.id;
      setActiveConvId(conv.id);
      const restored: ChatEntry[] = (conv.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          // D-50: gelembung tidak pernah menampilkan token routing
          // internal dari pesan lama yang tersimpan bersama token.
          content: stripQuickActionToken(m.content),
          ts: m.createdAt ? Date.parse(m.createdAt) || Date.now() : Date.now(),
        }));
      // B5-3 — hanya sesudah migrasi: tombol aksi/kuesioner pada pesan
      // sesi ini (mis. "Push ke Spreadsheet" pada pesan draft yang baru
      // dibuat) dipulihkan dari state in-memory — tanpa ini tombol itu
      // hilang tepat sesudah draft dibuat. Muat biasa tidak tersentuh.
      setMessages(migrated ? mergeRestoredChatActions(restored, messages) : restored);
      // Cacat A1: tanam kepemilikan draft dari pesan terpulihkan
      // (hanya bila pesan draft terakhir percakapan ini cocok dengan
      // draft slot — lihat conversationDraft.ts).
      seedConversationDraftFromMessages(conv.id, restored, storeProjectId);
      slotFingerprintsRef.current = currentSlotFingerprints(storeProjectId);
    } catch {
      /* storage failure is non-fatal — chat still works in-memory */
    }
    setConversationReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeProjectId]);

  /* FASE 3 — pulihkan rencana tugas saat kembali (AGT-12): rencana
   * aktif proyek dimuat dari storage; bila ada pekerjaan belum selesai
   * dan follow-up belum pernah disajikan untuk rencana ini, tampilkan
   * banner kelanjutan SEKALI di dalam chat (bukan toast). */
  useEffect(() => {
    if (!conversationReady || !effProject) return;
    try {
      const plan = loadActivePlanForProject(effProject.id, convIdRef.current ?? null);
      if (!plan) { setAgentPlanTracked(null); return; }
      agentPlanRef.current = plan;
      setAgentPlan(plan);
      const pending = getPendingFollowUps(plan);
      if (pending.length > 0 && !plan.followUpShownAt) {
        const msg = formatFollowUpMessage(plan);
        if (msg) setFollowUpBanner(msg);
        // followUpShownAt HANYA ditandai saat pengguna menutup/membuka
        // banner (lihat tombol di bawah) — bukan saat mount. Remount
        // karena navigasi tidak boleh menghabiskan jatah tampil banner;
        // banner tetap muncul lagi sesudah reload sampai ditutup.
      }
    } catch {
      /* rencana gagal dimuat ≠ chat gagal */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationReady, storeProjectId]);

  // Penanda INTERRUPTED (jaminan reload §8, lifecycle fix 2026-11-12):
  // percakapan aktif yang berakhir pada pesan pengguna tanpa balasan DAN
  // tanpa eksekusi hidup di runtime = request terakhir terputus (reload /
  // crash / penutupan di tengah generasi). Banner muncul dengan aksi Coba
  // Lagi manual — TIDAK PERNAH auto-resubmit (request yang berpotensi
  // berbayar tidak boleh diduplikasi diam-diam sesudah pemulihan).
  // GATE 1 (5A) — derivasi dibaca dari riwayat TERSIMPAN (store), bukan
  // dari state pesan komponen: catatan pemulihan (draft/intake) yang
  // ditambahkan view sesudah reload adalah anotasi EFEMERAL (tidak
  // dipersist) — bila dibaca dari state, catatan itu menjadi "pesan
  // terakhir" dan MENUTUPI permintaan yang terputus (banner tidak pernah
  // tampil padahal prompt pengguna belum berbalas). Store adalah sumber
  // kebenaran "apakah pesan pengguna terakhir sudah berbalas".
  useEffect(() => {
    if (!conversationReady || busy || activeExec) {
      setInterruptedPrompt(null);
      return;
    }
    let lastStored: { role: string; content: string } | null = null;
    try {
      const conv = unifiedConversationStore.getOrCreateActiveConversation(storeProjectId);
      const msgs = conv.messages ?? [];
      lastStored = msgs.length ? msgs[msgs.length - 1] : null;
    } catch {
      lastStored = null;
    }
    setInterruptedPrompt(lastStored && lastStored.role === 'user' ? stripQuickActionToken(lastStored.content) : null);
  }, [conversationReady, messages, busy, activeExec]);

  /* ---- S3-C (2026-11-23) — ownership scope kirim in-flight ----
   * Balasan dari request yang dikirim di proyek A, bila resolve sesudah
   * pengguna pindah ke proyek B, WAJIB mendarat di percakapan ASALNYA
   * (A) — bukan di percakapan B yang sedang tampil. Sebelum perbaikan
   * ini persistMessage me-resolve proyek + percakapan secara LIVE dari
   * ref, sehingga balasan A tersimpan + tampil di B (S1–S6).
   *
   * Aturan (F1): setiap titik tulis PASCA-AWAIT memakai scope KIRIM
   * (conversationId + projectId dari record eksekusi / ditangkap saat
   * handler dipanggil), di-resolve lewat pemetaan migrasi B5-3:
   *   - tanpa migrasi → scope tangkapan (proyek asal);
   *   - dengan migrasi (DEFECT-1) → percakapan TUJUAN migrasi — pesan
   *     draft yang dipersist sesudah migrasi milik percakapan
   *     proyek-sementara, tempat salinan prompt-nya berada. Tanpa
   *     pengecualian ini F1 meregresi DEFECT-1 (pesan draft hilang).
   *   - migrasi LALU switch ke B → tetap tujuan migrasi (prompt ada
   *     di sana; menulis ke percakapan asal justru memisahkan prompt
   *     dan balasannya + memicu banner INTERRUPTED palsu di proyek
   *     sementara).
   * setMessages pasca-await HANYA bila percakapan tujuan masih tampil
   * (pesan dimuat dari store saat pengguna kembali — sesuai janji
   * header executionRuntime.ts). Pemanggil SINKRON tidak meneruskan
   * scope → perilaku live persis seperti sebelumnya. */
  type SendScope = { conversationId: string; projectId: string };
  /* Override scope sekali-pakai — SATU-SATUNYA kanal scope persist.
   * Signature persistMessage 2-parameter DIPIN chatPerbaikanSemuaA F-04
   * (literal `const persistMessage = (role: 'user' | 'assistant',
   * content: string): string | null =>`), jadi scope TIDAK BOLEH
   * ditambah sebagai parameter ketiga. Semua situs berscope memakai
   * helper persistMessageScoped (set + panggil + clear sinkron dalam
   * try/finally — tanpa jendela interleave); satu-satunya pengecualian
   * adalah situs balasan LLM yang teks panggilannya sendiri juga dipin
   * (aiCancellationPropagation #5, chatPerbaikanSemuaA C-04,
   * s8ServerCancellation) — situs itu memakai override manual dengan
   * literal `persistMessage('assistant', res.reply)` yang utuh. */
  const persistScopeOverrideRef = useRef<SendScope | null>(null);
  /* Ikuti rantai migrasi B5-3 dari scope tangkapan (DEFECT-1). Rantai
   * praktis satu hop (ensurer hanya membuat proyek sementara bila belum
   * ada proyek aktif); loop dibatasi + anti-siklus sebagai pertahanan. */
  const resolveSendScope = (captured: SendScope): SendScope => {
    let scope = captured;
    const seen = new Set<string>([captured.conversationId]);
    for (let hop = 0; hop < 8; hop++) {
      const next = migratedConversationRef.current.get(scope.conversationId);
      if (!next || seen.has(next.toConversationId)) break;
      seen.add(next.toConversationId);
      scope = { conversationId: next.toConversationId, projectId: next.toProjectId };
    }
    return scope;
  };
  /* true bila percakapan scope masih yang sedang tampil (id percakapan
   * unik lintas proyek — generator store meng-embed projectId). */
  const isScopeDisplayed = (scope: SendScope): boolean => convIdRef.current === scope.conversationId;

  /* F-6B (GELOMBANG PERBAIKI SEMUA): mengembalikan id pesan tersimpan
   * (dipakai pelacak error AI di atas) dan — bila satu retry sedang
   * menggantikan error lama — MENULIS ULANG record tersimpan itu lewat
   * updateMessage yang sudah ada di store, BUKAN append baru. Desain:
   * retry adalah pengganti percobaan yang gagal (tampilan SUDAH
   * menghapus error lama sejak lama); store kini mengikuti tampilan,
   * sehingga sesudah reload tidak ada lagi error hantu di samping
   * balasan sukses. Riwayat sukses TIDAK PERNAH disentuh: hanya entry
   * error AI terakhir yang diganti, dan hanya isinya (id/urutan/
   * pesan lain utuh). Bila record asal sudah tidak ada (ganti
   * percakapan/proyek di tengah jalan), jatuh ke append biasa. */
  const persistMessage = (role: 'user' | 'assistant', content: string): string | null => {
    // S3-C (F1): bila override scope sekali-pakai sedang disetel
    // (helper persistMessageScoped / situs balasan LLM), pakai scope
    // KIRIM itu — BUKAN ref live. Tanpa override (pemanggil sinkron /
    // handler di luar submit), perilaku DEFECT-1 di bawah tidak
    // berubah: proyek di-resolve SAAT persist dari storeProjectIdRef
    // (live), BUKAN dari closure storeProjectId.
    // postAssistant menunggu gateWait (RAB 5–20 dtk) sebelum persist;
    // selama await itu efek migrasi B5-3 bisa memindahkan convIdRef ke
    // percakapan proyek-sementara sementara closure ini masih mengikat
    // proyek lama (global) → appendMessage(tempConv, global) melempar
    // ProjectIsolationError dan pesan draft hilang (banner merah).
    // convIdRef sudah dibaca live; proyek harus live juga agar keduanya
    // selalu konsisten. Kedua ref diperbarui dalam satu flush efek yang
    // sama (sinkronisasi ref :640 berjalan SEBELUM efek muat/migrasi
    // :819), jadi tidak ada jendela campuran. Jalur tanpa migrasi tidak
    // berubah perilakunya (ref == nilai closure saat persist).
    const effectiveScope = persistScopeOverrideRef.current ?? null;
    const projectId = effectiveScope ? effectiveScope.projectId : storeProjectIdRef.current;
    const convId = effectiveScope ? effectiveScope.conversationId : convIdRef.current;
    // NEW-02 (Batch E): kegagalan persist WAJIB terlihat — log
    // terstruktur + banner di UI. Sebelumnya catch-all mengembalikan
    // null tanpa jejak apa pun, sehingga pesan yang gagal tersimpan
    // terlihat persis seperti yang sukses (mekanisme D-51 yang paling
    // mungkin). Dua kanal kegagalan: (1) throw (mis. isolasi proyek
    // dari convIdRef basi) → catch di bawah; (2) gagal tulis storage
    // (kuota) yang TIDAK melempar → periksa getLastSaveResult()
    // sesudah tiap mutasi. Sukses membersihkan banner sebelumnya.
    const checkSave = (convId: string): void => {
      const saveResult = unifiedConversationStore.getLastSaveResult();
      if (saveResult && !saveResult.ok) {
        setPersistError(reportPersistSaveFailure(saveResult, {
          role, conversationId: convId, projectId, operation: 'appendMessage',
        }));
      } else {
        setPersistError(null);
      }
    };
    try {
      if (!convId) return null;
      if (role === 'assistant' && retryReplacesMessageIdRef.current) {
        const replacesId = retryReplacesMessageIdRef.current;
        retryReplacesMessageIdRef.current = null;
        try {
          unifiedConversationStore.updateMessage(convId, projectId, replacesId, { content });
          checkSave(convId);
          return replacesId;
        } catch {
          /* record asal hilang — append biasa di bawah */
        }
      }
      const stored = unifiedConversationStore.appendMessage(convId, projectId, {
        role,
        content,
      });
      checkSave(convId);
      return stored?.id ?? null;
    } catch (err) {
      setPersistError(reportPersistFailure(err, {
        role, conversationId: convId, projectId, operation: 'appendMessage',
      }));
      return null;
    }
  };

  /* S3-C (F1): persist ke scope KIRIM yang diberikan. Tanpa scope →
   * persistMessage biasa (perilaku live DEFECT-1). Override disetel +
   * dibersihkan sinkron dalam try/finally — persistMessage sendiri
   * tidak pernah melempar (catch-all internal), dan tidak ada await
   * di antara set dan clear, jadi tidak ada jendela interleave antar
   * dua pemanggilan berscope. */
  const persistMessageScoped = (role: 'user' | 'assistant', content: string, scope?: SendScope | null): string | null => {
    if (!scope) return persistMessage(role, content);
    persistScopeOverrideRef.current = scope;
    try {
      return persistMessage(role, content);
    } finally {
      persistScopeOverrideRef.current = null;
    }
  };

  /* ---- Persistensi draft tahan-refresh (Final Hardening §2) ----
   * Singleton modul universalRab tetap cache kerja; draftPersistence
   * adalah lapisan simpan di bawahnya (kunci ezrab_prod_ai_drafts).
   * Autosave dipanggil pada titik commit draft (balasan asisten
   * terkirim / receipt transfer), BUKAN per render/keystroke; modul
   * persistensi sendiri idempoten (isi sama → tanpa tulis ulang), jadi
   * frekuensi tulis = 1 per perubahan draft yang benar-benar terjadi.
   * Kegagalan simpan TIDAK memblokir alur: peringatan non-blokir
   * (sekali per draft+versi+error) + log diagnostik terstruktur, dan
   * TIDAK PERNAH diklaim tersimpan. */
  const draftUpdatedAtRef = useRef<string | null>(null);
  const draftWarnedRef = useRef<Set<string>>(new Set());
  /* S3-A (2026-11-23) — baseline optimistic concurrency antar-tab
   * untuk home state, cermin draftUpdatedAtRef di atas: updatedAt
   * terakhir yang DIBACA/DITULIS tab ini. Home state hanya punya SATU
   * penulis (efek simpan view) sehingga ref view cukup — tidak seperti
   * intake yang ditulis view DAN registry (generate), yang baseline-nya
   * WAJIB satu sumber kebenaran di peta registry
   * (getLastSeenIntakeVersion/noteIntakeSnapshotVersion — dua pelacak
   * terpisah pasti divergen dan menimbulkan konflik palsu satu-tab
   * sesudah generate; lihat dok getter di actionRegistry.ts). */
  const homeStateUpdatedAtRef = useRef<string | null>(null);
  /* S3-A — kunci pesan konflik/refresh yang sudah diposting (sekali
   * per proyek+versi+jenis): tanpa ini efek simpan [messages] akan
   * memposting ulang pesan yang sama di tiap konflik berulang
   * (konflik divergen memang berulang sampai snapshot berubah /
   * dihapus — pesannya tetap sekali). */
  const intakeConflictWarnedRef = useRef<Set<string>>(new Set());
  /* GATE 3 (5C) — pratinjau revisi yang MENUNGGU konfirmasi eksplisit.
   * Hidup di memori sesi saja (TIDAK dipersist): reload membatalkan
   * pratinjau yang menunggu — versi aktif + riwayat pulih utuh, dan
   * tombol pratinjau lama menjawab jujur bahwa pratinjau sudah tidak
   * aktif. Konfirmasi harus berasal dari sesi yang melihat pratinjau. */
  const pendingRevisionRef = useRef<RevisionPreview | null>(null);
  /* Cacat A1 (2026-12-02) — percakapan pemilik pratinjau Gate 3 yang
   * menunggu: konfirmasi teks ("ya"/"batal") dan penolakan revisi
   * baru hanya berlaku di percakapan pemilik pratinjau; percakapan
   * lain tidak boleh mengaktifkan/membatalkan pratinjau ini. */
  const pendingRevisionConversationRef = useRef<string | null>(null);
  /* Cacat A1 — sidik jari slot draft global terakhir yang teramati
   * corong tampil pesan; perubahan sidik + isi pesan yang cocok
   * = draft baru ditampilkan di percakapan penerima → dicatat
   * sebagai milik percakapan itu (conversationDraft.ts). */
  const slotFingerprintsRef = useRef<SlotFingerprints>({ direct: 'none', universal: 'none' });
  /* G1 (K-04, Audit Fase 0 Skill Engine) — approval transfer yang
   * MENUNGGU konfirmasi eksplisit, TERIKAT pada draft yang ditinjau
   * di pratinjau (draftId + versi + sidik isi + TTL 10 menit; pola
   * ChangePlan.stateHash operations.ts + guard revisi
   * draftRevision.ts). Hidup di memori sesi saja (TIDAK dipersist):
   * reload membatalkan approval yang menunggu — tombol konfirmasi
   * pada pesan lama menjawab jujur bahwa pratinjau sudah tidak
   * aktif, seperti pendingRevisionRef Gate 3 di atas.
   * Binding TIDAK dibawa lewat payload action: union ChatActionButton
   * (actionRegistry.ts) tidak punya field untuk
   * 'push-universal-confirm', dan satu slot ref ini adalah pola yang
   * sama dengan konfirmasi revisi — tombol hanya memicu pengecekan
   * ulang terhadap draft aktif saat klik. Satu slot = pratinjau
   * terbaru yang menang; pratinjau tanpa tombol konfirmasi (BLOCKED
   * / tanpa proyek) mengosongkan slot agar tidak ada approval usang
   * yang tertinggal. */
  const pendingTransferApprovalRef = useRef<TransferApprovalBinding | null>(null);
  /* W11 §11 (S1-R5) — approval push direct: SATU slot binding pratinjau
   * push-rab terbaru (pola yang sama persis dengan
   * pendingTransferApprovalRef di atas — sidik + TTL + guard BLOCKED;
   * reload membatalkan approval). */
  const pendingDirectPushApprovalRef = useRef<DirectPushApprovalBinding | null>(null);
  /* P1 §4.5 — proposal transfer TAK-TERIKAT yang menunggu konfirmasi:
   * saat pratinjau push dibuat tanpa proyek aktif, tombol konfirmasi
   * menjadi "Buat proyek & konfirmasi transfer" dan proposal ini
   * (sidik draft + versi + nama proyek yang diusulkan + stempel waktu)
   * disimpan di SATU slot ini (pola yang sama dengan
   * pendingTransferApprovalRef — memori sesi saja, reload membatalkan).
   * Handler konfirmasi memvalidasi proposal (sidik/versi/TTL 10 menit)
   * lalu membuat proyek lewat createProject (creationMethod 'chat-ai')
   * dan mentransfer ke proyek baru itu. Proposal yang kedaluwarsa /
   * draft yang berubah → ditolak; pratinjau baru wajib dibuat. */
  const pendingUnboundTransferRef = useRef<{
    kind: 'universal' | 'direct';
    fingerprint: string;
    version: number | null;
    proposedName: string;
    createdAt: number;
  } | null>(null);
  /* GATE 4 (5D) — pratinjau revisi spek DED yang MENUNGGU konfirmasi
   * eksplisit (peta id → pratinjau, memori sesi saja — seperti
   * pendingRevisionRef Gate 3, reload membatalkan pratinjau yang
   * menunggu) + penjaga konsumsi lampiran DED per sesi (agar pesan
   * umpan balik DED tidak terposting dua kali bila efek berjalan
   * ulang; penjaga antar-mount adalah `consumedAt` di lampiran). */
  const pendingDedSpecRevisionsRef = useRef<Map<string, DedSpecRevisionPreview>>(new Map());
  const dedConsumeAttemptedRef = useRef<Set<string>>(new Set());

  /* ---- S3-A (2026-11-23) — penanganan konflik + refresh lintas-tab ----
   * Semua helper di bawah HANYA menyentuh refs, fungsi modul, dan
   * setter React yang stabil — tidak pernah membaca state render —
   * sehingga salinan closure render-pertama yang ditangkap listener
   * storage (deps []) tetap benar selamanya.
   * Kebijakan konflik (§7 discovery S3-A): tulisan basi tidak pernah
   * menimpa diam-diam; konflik diselesaikan dengan refresh + pesan
   * jujur, bukan merge otomatis dan bukan retry tulis-buta. */
  /* Kuras outcome registry sekali-pakai (drop yang DITAHAN guard +
   * simpan-generate yang KONFLIK) menjadi pesan jujur. Dipanggil efek
   * simpan intake — satu titik yang berjalan sesudah tiap submit.
   * Outcome proyek lain dibuang diam-diam (pesannya tidak relevan di
   * chat proyek ini). */
  const drainIntakeOutcomes = (projectId: string): void => {
    const drop = takeIntakeDropOutcome();
    if (drop && drop.projectId === projectId) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'Konteks intake di tab lain sudah berubah sesudah terakhir tab ini membacanya — snapshot dipertahankan dan tidak dihapus. Intake di tab ini tetap dibatalkan seperti yang Anda minta.',
          ts: Date.now(),
        },
      ]);
    }
    const persistConflict = takeIntakePersistConflict();
    if (persistConflict && persistConflict.projectId === projectId) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'Snapshot intake tidak tersimpan: tab lain sudah memperbarui konteks proyek ini. Draft tetap tersimpan seperti biasa.',
          ts: Date.now(),
        },
      ]);
    }
  };
  /* Konflik simpan intake: snapshot storage lebih baru dari baseline
   * tab ini. Topik SAMA (primary sama) → adopsi snapshot terbaru +
   * pesan jujur (jawaban terakhir tab ini belum tersimpan — ulangi
   * bila relevan). Topik BERBEDA (intake divergen) → JANGAN adopsi
   * (akan menghancurkan intake lokal) dan JANGAN perbarui baseline
   * (simpan berikutnya tetap ditolak sampai snapshot berubah /
   * dihapus — fail-closed); pesan sekali per versi. Bila snapshot
   * tak terbaca → pesan sekali, tanpa retry. */
  const handleIntakeSaveConflict = (
    projectId: string,
    localCtx: NonNullable<ReturnType<typeof getUniversalContextState>>,
  ): void => {
    const loaded = loadIntakeContext(projectId);
    if (!loaded.ok) {
      const key = `${projectId}:unreadable:${getLastSeenIntakeVersion(projectId) ?? 'null'}`;
      if (!intakeConflictWarnedRef.current.has(key)) {
        intakeConflictWarnedRef.current.add(key);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: 'Konteks intake proyek ini berubah di tab lain dan tidak dapat dibaca ulang — jawaban terakhir di tab ini belum tersimpan. Muat ulang halaman untuk memakai versi terbaru.',
            ts: Date.now(),
            isError: true,
          },
        ]);
      }
      return;
    }
    if (localCtx.primary?.id !== loaded.ctx.primary?.id) {
      const key = `${projectId}:${loaded.updatedAt}:divergent`;
      if (!intakeConflictWarnedRef.current.has(key)) {
        intakeConflictWarnedRef.current.add(key);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: `Tab lain sedang mengerjakan intake ${loaded.ctx.primary?.label ?? 'lain'} di proyek ini — intake tab ini (${localCtx.primary?.label ?? 'topik ini'}) belum tersimpan agar tidak menimpanya. Selesaikan atau batalkan intake di tab lain dulu, atau muat ulang halaman untuk memakai intake terbaru.`,
            ts: Date.now(),
            isError: true,
          },
        ]);
      }
      return;
    }
    noteIntakeSnapshotVersion(projectId, loaded.updatedAt);
    restoreUniversalContext(loaded.ctx, projectId);
    if (!loaded.generatedDraftId) setAwaitingConcept(true);
    const key = `${projectId}:${loaded.updatedAt}:refreshed`;
    if (!intakeConflictWarnedRef.current.has(key)) {
      intakeConflictWarnedRef.current.add(key);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'Konteks intake diperbarui dari tab lain — jawaban terakhir di tab ini belum tersimpan; ulangi bila masih relevan.',
          ts: Date.now(),
        },
      ]);
    }
  };
  /* Adopsi state rumah tersimpan ke singleton (dipakai penanganan
   * konflik + refresh lintas-tab). Verbatim: nilai null ikut diadopsi
   * (kartu yang dikonsumsi di tab lain tidak bangkit di tab ini). */
  const adoptHomeState = (projectId: string, state: LoadedHomeState): void => {
    setLastRabNeeds(state.needs, projectId);
    setLastRabIntentSpec(state.intentSpec);
    setPendingRabChoice(state.pendingChoice);
    setAwaitingChoice(state.pendingChoice != null);
  };
  /* Konflik simpan home state: adopsi state terbaru + pesan jujur
   * (pola yang sama dengan intake topik-sama; home state tidak punya
   * pembeda topik sehingga tidak ada cabang divergen). */
  const handleHomeStateSaveConflict = (projectId: string): void => {
    const loaded = loadHomeState(projectId);
    if (!loaded.ok) {
      const key = `${projectId}:home-unreadable:${homeStateUpdatedAtRef.current ?? 'null'}`;
      if (!intakeConflictWarnedRef.current.has(key)) {
        intakeConflictWarnedRef.current.add(key);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: 'State percakapan proyek ini berubah di tab lain dan tidak dapat dibaca ulang — perubahan terakhir di tab ini belum tersimpan. Muat ulang halaman untuk memakai versi terbaru.',
            ts: Date.now(),
            isError: true,
          },
        ]);
      }
      return;
    }
    homeStateUpdatedAtRef.current = loaded.updatedAt;
    adoptHomeState(projectId, loaded.state);
    const key = `${projectId}:${loaded.updatedAt}:home-refreshed`;
    if (!intakeConflictWarnedRef.current.has(key)) {
      intakeConflictWarnedRef.current.add(key);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'State percakapan diperbarui dari tab lain — perubahan terakhir di tab ini belum tersimpan; ulangi bila masih relevan.',
          ts: Date.now(),
        },
      ]);
    }
  };
  /* Refresh intake dari perubahan storage tab lain (listener). Hanya
   * bila storage LEBIH BARU dari last-seen; hanya bila topik sama
   * (atau singleton kosong — adopsi diam-diam, tidak ada yang
   * dipertaruhkan lokal); singleton asing/divergen tidak disentuh
   * (jalur konflik yang memilikinya). Pesan hanya bila singleton
   * lokal non-null; adopsi ke singleton kosong diam (sama seperti
   * restore latar). Teks pesan bersyarat ("bila ... belum muncul")
   * karena refresh proaktif — tidak seperti konflik simpan — bisa
   * terjadi atas konten yang identik (mis. hanya linkage berubah). */
  const refreshIntakeFromExternal = (projectId: string): void => {
    const loaded = loadIntakeContext(projectId);
    if (!loaded.ok) return;
    if (loaded.updatedAt === getLastSeenIntakeVersion(projectId)) return;
    const local = getUniversalContextState();
    if (local?.projectId && local.projectId !== projectId) return;
    if (local && local.primary?.id !== loaded.ctx.primary?.id) return;
    noteIntakeSnapshotVersion(projectId, loaded.updatedAt);
    restoreUniversalContext(loaded.ctx, projectId);
    if (!loaded.generatedDraftId) setAwaitingConcept(true);
    if (!local) return;
    const key = `${projectId}:${loaded.updatedAt}:ext`;
    if (intakeConflictWarnedRef.current.has(key)) return;
    intakeConflictWarnedRef.current.add(key);
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: 'Konteks intake proyek ini diperbarui dari tab lain — tab ini kini memakai versi terbaru. Bila jawaban terakhir Anda di tab ini belum muncul di sini, ulangi bila masih relevan.',
        ts: Date.now(),
      },
    ]);
  };
  /* Refresh home state dari tab lain (pola yang sama dengan intake;
   * pesan hanya bila tab ini punya state lokal yang digantikan). */
  const refreshHomeStateFromExternal = (projectId: string): void => {
    const loaded = loadHomeState(projectId);
    if (!loaded.ok) return;
    if (loaded.updatedAt === homeStateUpdatedAtRef.current) return;
    const hadLocal = !!getLastRabNeeds(projectId) || !!getLastRabIntentSpec() || !!getPendingRabChoice();
    homeStateUpdatedAtRef.current = loaded.updatedAt;
    adoptHomeState(projectId, loaded.state);
    if (!hadLocal) return;
    const key = `${projectId}:${loaded.updatedAt}:home-ext`;
    if (intakeConflictWarnedRef.current.has(key)) return;
    intakeConflictWarnedRef.current.add(key);
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: 'State percakapan proyek ini diperbarui dari tab lain — tab ini kini memakai versi terbaru.',
        ts: Date.now(),
      },
    ]);
  };
  /* Draft berubah di tab lain: JANGAN refresh singleton draft
   * (penggantian draft tengah-sesi tidak aman — revisi lokal yang
   * belum tersimpan akan hilang tanpa jejak); beri tahu saja, sekali
   * per versi. Guard expectedUpdatedAt di persistActiveDraft tetap
   * menjadi penolak tulis basi. */
  const warnExternalDraftChange = (projectId: string): void => {
    const rec = peekPersistedDraft(projectId);
    if (!rec || rec.updatedAt === draftUpdatedAtRef.current) return;
    const key = `${projectId}:${rec.updatedAt}:draft-ext`;
    if (intakeConflictWarnedRef.current.has(key)) return;
    intakeConflictWarnedRef.current.add(key);
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: `Draft proyek ini berubah di tab lain (versi ${rec.baseVersion}). Simpan dari tab ini akan ditolak bila bertentangan — muat ulang halaman untuk memakai draft terbaru.`,
        ts: Date.now(),
      },
    ]);
  };
  const persistActiveDraft = (
    stage: string,
    savedBy: 'autosave' | 'manual' | 'transfer' = 'autosave',
    // S3-C (F5): conversationId dari scope KIRIM (bukan ref live) —
    // postAssistant memanggil ini sesudah gateWait, dan pengguna bisa
    // sudah pindah percakapan: metadata record harus percakapan tempat
    // draft dibangun, bukan percakapan yang sedang tampil (S6/W16).
    // Tanpa argumen → convIdRef live (pemanggil sinkron, perilaku lama).
    conversationId?: string | null,
  ): void => {
    // FASE 2 (ARS-06): singleton draft dibaca TERIKAT proyek aktif —
    // draft proyek lain tidak boleh ter-autosave ke proyek ini.
    const d = getLastUniversalDraft(effProject?.id);
    if (!d || !effProject) return;
    // S3-A (P6b/P6c): baseline null + record sudah ada = tab ini belum
    // pernah MELIHAT record itu (tab fresh yang belum me-restore, atau
    // draft tak-terikat jalur tool) — jangan simpan: guard saveDraft
    // tidak aktif tanpa expectedUpdatedAt dan penjaga baseVersion
    // lolos bila draftId berbeda / versi sama-isi beda, sehingga simpan
    // ini akan menimpa diam-diam draft tab/sesi lain. Pengecualian:
    // isi IDENTIK dengan record (sidik sama) → adopsi baseline lalu
    // simpan seperti biasa (akan ter-dedupe). Alur satu-tab normal
    // tidak kena penjaga ini: efek pulih draft selalu mengisi ref saat
    // record ada (atau tidak ada record sama sekali).
    if (draftUpdatedAtRef.current === null) {
      const existing = peekPersistedDraft(effProject.id);
      if (existing) {
        const loaded = loadDraft(effProject.id);
        if (
          loaded.ok &&
          loaded.draft.id === d.id &&
          draftFingerprint(loaded.draft) === draftFingerprint(d)
        ) {
          draftUpdatedAtRef.current = loaded.meta.updatedAt;
        } else {
          const warnKey = `${d.id}:${d.version}:DRAFT_BASELINE_UNKNOWN:${existing.updatedAt}`;
          if (!draftWarnedRef.current.has(warnKey)) {
            draftWarnedRef.current.add(warnKey);
            setMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                content: '⚠️ Draft di tab ini belum disimpan: proyek ini sudah punya draft tersimpan yang belum pernah dimuat di tab ini (kemungkinan dari tab lain). Muat ulang halaman untuk memakai draft tersimpan — jangan lanjutkan revisi di sini agar tidak menimpanya.',
                ts: Date.now(),
                isError: true,
              },
            ]);
          }
          return;
        }
      }
    }
    const res = saveDraft({
      draft: d,
      projectId: effProject.id,
      conversationId: conversationId ?? convIdRef.current,
      workflowStage: stage,
      savedBy,
      expectedUpdatedAt: draftUpdatedAtRef.current,
    });
    if (res.ok) {
      draftUpdatedAtRef.current = res.updatedAt;
      // FASE 3 — draft nyata tersimpan → langkah generate-draft rencana
      // ditandai sukses (bukan diklaim dari teks pesan). Langkah
      // transfer tetap menunggu persetujuan eksplisit pengguna.
      // PERBAIKAN 2026-11-28 (panel Rencana Tugas tidak update): draf
      // tersimpan juga menutup DEPENDENSI generate-draft di titik yang
      // sama — validasi rantai dari d.chainValidation yang sudah ada,
      // dan kuesioner (succeeded bila kartu sempat tampil lalu spek
      // terkumpul lewat chat; cancelled bila kartu tak pernah tampil).
      // Tanpa ini draf ✓ sementara 2 langkah sebelumnya tetap ○.
      // Helper-helper di bawah no-op pada langkah terminal — tidak
      // pernah menimpa status final yang sudah ada.
      updateAgentPlan((p) => {
        let next = p;
        if (d.chainValidation) next = markValidateStepCompleted(next, d.chainValidation);
        const q = next.steps.find((s) => s.kind === 'collect-specs-questionnaire');
        if (q && q.status === 'running') {
          next = markQuestionnaireStepCompleted(next, 'Spek terkumpul lewat chat — kuesioner tidak dijawab lewat kartu.');
        } else if (q && (q.status === 'planned' || q.status === 'ready')) {
          next = markQuestionnaireStepBypassed(next);
        }
        return {
          ...next,
          steps: next.steps.map((s) => (s.kind === 'generate-draft' && s.status !== 'succeeded'
            ? { ...s, status: 'succeeded' as const, result: `Draft tersimpan: ${d.title} (v${d.version}).`, completedAt: new Date().toISOString() }
            : s)),
        };
      });
      return;
    }
    const err = structuredAiError('DRAFT_PERSISTENCE_FAILED');
    logAiDiagnostic({
      correlation_id: err.correlationId,
      conversation_id: convIdRef.current,
      project_id: effProject.id,
      draft_id: d.id,
      operation: `draft-persist:${stage}:${res.error}`,
      error_code: err.code,
      retry_count: 0,
    });
    const warnKey = `${d.id}:${d.version}:${res.error}`;
    if (!draftWarnedRef.current.has(warnKey)) {
      draftWarnedRef.current.add(warnKey);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `⚠️ ${err.message} (Kode: ${res.error})`,
          ts: Date.now(),
          isError: true,
        },
      ]);
    }
  };

  /* F9-PERSIST-1 (gelombang perbaikan 2026-11-12) — markTransferred
   * menulis ulang record dengan updatedAt BARU (T2); nilai baliknya
   * WAJIB disinkronkan ke draftUpdatedAtRef. Versi lama mengabaikan
   * nilai balik di kedua situs transfer, sehingga ref tetap T1 dan
   * semua autosave berikutnya gagal DRAFT_VERSION_CONFLICT sampai
   * remount. Satu-satunya pemanggil markTransferred di view adalah
   * kedua situs transfer di bawah — keduanya lewat helper ini.
   * Desain: sinkronisasi ref (bukan satu jalur tulis) — status
   * 'transferred' sudah ikut dipersistenkan persistActiveDraft lewat
   * deriveStatus (receipt ada di objek draft), jadi markTransferred
   * hanya menambah transisi status eksplisit + savedCount; melipatnya
   * ke saveDraft akan menyentuh lapisan persistensi bersama + pin-nya.
   * Bila markTransferred gagal, ref TIDAK berubah — benar, karena
   * record pun tidak berubah. Guard optimistic-concurrency TIDAK
   * disentuh. */
  const syncTransferredMark = (receipt: Parameters<typeof markTransferred>[1]): void => {
    if (!effProject) return;
    const res = markTransferred(effProject.id, receipt);
    if (res.ok) draftUpdatedAtRef.current = res.updatedAt;
  };

  /* ---- B5-3 (D-11, keputusan owner 2026-11-23) + §4.5 (direktif owner
   * 2026-11-24, P1 — MENGGANTIKAN SEBAGIAN B5-3) — ensurer proyek-draft ----
   * Didaftarkan ke registry (tempProject.ts): dipanggil registry SAAT
   * draft universal ATAU direct berhasil dibuat tanpa proyek (hook kedua
   * direct-RAB, keputusan owner 2026-11-23 — corong directRabTableResult).
   * Bila proyek sudah aktif (dibuat/dibuka di tengah intake), draft
   * diikat ke proyek itu tanpa pembuatan baru. Bila BELUM ADA proyek
   * aktif, ensurer mengembalikan null — draft tetap TAK TERIKAT.
   * ENSURER TIDAK PERNAH MEMBUAT PROYEK (§4.5): pembuatan proyek hanya
   * terjadi lewat konfirmasi eksplisit user (aliran push tak-terikat di
   * bawah — tombol "Buat proyek & konfirmasi transfer") atau pembuatan
   * manual. Registry memperlakukan null sebagai "draft tanpa ikatan"
   * (perilaku lama), bukan error. Draft direct hanya membawa judul
   * (tanpa record UniversalDraft); riwayat chat direct tetap
   * dipersistenkan lewat persistMessage seperti biasa. */
  const ensureDraftProject: DraftProjectEnsurer = useCallback((draft: UniversalDraft | DraftProjectRequest, preferredProjectId?: string | null): EnsuredDraftProject | null => {
    // S3-C (F4): petunjuk scope dari registry MENGALAHKAN proyek live.
    // Hook tool di-commit sesudah await provider — pengguna bisa sudah
    // pindah proyek, dan mengikat draft dari konteks A ke proyek live B
    // adalah kontaminasi (S7). Bila proyek petunjuk masih ada, ikat ke
    // sana (tanpa pembuatan baru, tanpa migrasi — percakapan asalnya
    // sudah di bawah proyek itu). Bila sudah tidak ada (dihapus di
    // tengah jalan) → null (fail-closed: draft tampil tanpa ikatan,
    // tanpa proyek kejutan, tanpa ikatan ke proyek yang salah).
    if (preferredProjectId) {
      const hinted = contextProjects.find((p) => p.id === preferredProjectId);
      if (hinted) return { id: hinted.id, name: hinted.name, created: false };
      return null;
    }
    // Proyek menjadi aktif di tengah intake (dibuat/dibuka lewat menu
    // sesudah intake dimulai): ikat draft ke proyek itu — tanpa
    // pembuatan baru, tanpa pemberitahuan. Draft universal dipersistenkan
    // ke proyek itu oleh persistActiveDraft di finally handler (yang
    // melihat proyek aktif yang sama).
    const live = liveProjectRef.current;
    if (live) return { id: live.id, name: live.name, created: false };
    // §4.5: tanpa proyek aktif → null. TIDAK ADA pembuatan proyek
    // implisit — draft tetap tak terikat sampai user mengonfirmasi
    // pembuatan proyek di aliran push (§6) atau membuat manual.
    return null;
  }, [contextProjects]);

  // Daftarkan ensurer selama view chat ter-mount; lepas saat unmount
  // agar permukaan lain yang memakai registry tidak ikut mengikat draft.
  useEffect(() => {
    setDraftProjectEnsurer(ensureDraftProject);
    return () => setDraftProjectEnsurer(null);
  }, [ensureDraftProject]);

  /* ---- GATE 3 (5C) — aktivasi pratinjau revisi yang menunggu ----
   * Dipakai bersama oleh konfirmasi teks (cabang submit) dan tombol
   * "Aktifkan revisi" (handleActionButtonInner). Mengembalikan pesan +
   * tombol untuk ditampilkan pemanggil dengan mekanismenya sendiri.
   * Efek samping: membersihkan pending pada sukses/stale/sudah-aktif
   * (pratinjau itu mati); MEMPERTAHANKAN pending pada gagal-simpan
   * (pengguna boleh coba lagi); memperbarui draftUpdatedAtRef pada
   * sukses agar autosave berikutnya tidak kena konflik versi basi. */
  const runRevisionActivation = (
    pending: RevisionPreview,
  ): { message: string; actions?: ChatActionButton[] } => {
    // Fast Track §7 + koreksi scoping Sisa 1 (2026-12-02, cacat live
    // Push #19) — gerbang di sini (satu choke point) menutup KETIGA
    // pemanggil: tombol "Aktifkan revisi", afirmasi teks, dan panel
    // Review. Pembedanya KEADAAN NYATA, bukan teks: aktivasi atas
    // pratinjau yang SEDANG menunggu di ref sesi ini (objek yang sama)
    // DAN milik percakapan yang tampil adalah konfirmasi eksplisit
    // user atas pratinjau yang ia lihat → origin 'ui'
    // (REVISION_ACTIVATE_CONFIRMED, sejajar klik Finalisasi DED
    // Push #19) sehingga demo Tamu bisa menyimpan revisi yang ia
    // konfirmasi sendiri. Tanpa keadaan itu (pratinjau basi / milik
    // percakapan lain / objek asing) jalur tetap origin 'chat-ai'
    // Admin-only dengan kalimat owner. Validasi payload
    // (stale/idempotent/BLOCKED) + jejak draft-versions di
    // activateRevision tetap jalan sesudah gerbang ini. Penolakan
    // TIDAK menghapus pratinjau yang menunggu; pemanggil
    // bertanggung jawab menampilkan pesan.
    const previewAwaitingConfirmationHere =
      pendingRevisionRef.current === pending &&
      (pendingRevisionConversationRef.current == null ||
        pendingRevisionConversationRef.current === convIdRef.current);
    const cap = authorizeRevisionActivation({
      previewAwaitingConfirmationHere,
      // Peran efektif satu sumber (2026-12-03): pilihan try-out
      // eksplisit menang; sesi PIN demo mengikuti kapabilitas PIN;
      // Tamu demo/test tanpa sesi PIN & tanpa sesi nyata = Super
      // Admin (Mode Tes owner).
      writesEnabled: resolveChatWritesEnabled({
        demoWritesEnabled: hasCapability('edit-estimate'),
        explicitTryoutRole: readExplicitTryoutRole(),
        hasPinDemoSession: activeRole !== null,
        hasRealAuthSession: supabaseSession !== null,
      }),
    });
    if (!cap.ok) {
      return { message: cap.message };
    }
    // Sisa 3 (2026-12-03, cacat live Push #20): tanpa proyek aktif
    // aktivasi dulu jalan buntu ("Tidak ada proyek aktif — revisi
    // tidak dapat diaktifkan."). Kini — HANYA sesudah gerbang
    // konfirmasi di atas lolos — proyek tujuan diselesaikan:
    // proyek pemilik draft yang jelas dipakai apa adanya; draft tak
    // terikat mendapat proyek baru bernama draft (pola finalisasi
    // DED "Gambar_Kerja"), dinyatakan terbuka di pesan. Pembuatan
    // proyek adalah bagian dari konfirmasi yang sama, bukan mutasi
    // otonom; tanpa pratinjau menunggu gerbang di atas menolak
    // sebelum baris ini disentuh. activateRevision tetap penulis
    // versi satu-satunya (validasi stale/idempotent/BLOCKED utuh).
    const convEntry = getConversationDraft(convIdRef.current);
    const outcome = activateRevisionResolvingProject(
      {
        activeProject: effProject ? { id: effProject.id, name: effProject.name } : null,
        projects: contextProjects,
        conversationProjectId: convEntry?.projectId ?? null,
        slotProjectId: getLastUniversalDraftProjectId(),
        baseDraft:
          convEntry?.kind === 'universal'
            ? convEntry.draft
            : getLastUniversalDraft(pending.projectId ?? undefined),
        createProjectForDraft: (name, draftTitle) => createProjectForUnboundTransfer(name, draftTitle),
      },
      pending,
    );
    if (outcome.ok) {
      const res = outcome.activation;
      const targetProject = outcome.project;
      pendingRevisionRef.current = null;
      pendingRevisionConversationRef.current = null;
      draftUpdatedAtRef.current = res.updatedAt;
      // Cacat A1: draft hasil aktivasi milik percakapan ini —
      // revisi berikutnya menargetkannya di sini (di proyek tujuan
      // aktivasi, yang bisa berbeda dari proyek aktif saat klik).
      const activatedDraft = getLastUniversalDraft(targetProject.id);
      if (activatedDraft && convIdRef.current) {
        recordConversationDraft(convIdRef.current, { kind: 'universal', draft: activatedDraft }, targetProject.id);
        slotFingerprintsRef.current = currentSlotFingerprints(targetProject.id);
      }
      if (!res.alreadyActivated) {
        // D5 (2026-11-26, perintah owner): revisi yang (masih) OVER
        // tidak boleh menawarkan Push — transfer terkunci sampai
        // pertanyaan budget dijawab (atau revisi membuat total UNDER).
        const liveAfter = getLastUniversalDraft(targetProject.id);
        const overPending =
          liveAfter != null && liveAfter.budgetDecisionPending === true && overBudgetDecision(liveAfter) != null;
        // Push menargetkan proyek aktif saat klik: tawarkan hanya
        // bila proyek tujuan adalah proyek aktif, atau baru dibuat
        // aktivasi ini (createProject menjadikannya aktif).
        const pushTargetsActive = outcome.created || targetProject.id === effProject?.id;
        return {
          message:
            `✅ ${res.message}\n` +
            `${outcome.projectNote}\n\n` +
            `Perubahan: ${pending.changes.join('; ')}.\n` +
            `Total estimasi: ${formatRupiah(pending.before.estimatedTotal)} → ${formatRupiah(pending.after.estimatedTotal)}.\n` +
            `Bandingkan versi lama dengan yang baru lewat perintah "bandingkan versi ${pending.baseVersion} dan ${pending.targetVersion}".`,
          actions: [
            ...(overPending || !pushTargetsActive ? [] : [{ label: 'Push ke Spreadsheet', action: { kind: 'push-universal' as const } }]),
            { label: 'Riwayat versi', action: { kind: 'revision-history', projectId: targetProject.id } },
            { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi', projectId: targetProject.id } },
          ],
        };
      }
      return { message: `ℹ️ ${res.message}\n${outcome.projectNote}` };
    }
    if (outcome.activation?.stale) {
      pendingRevisionRef.current = null;
      pendingRevisionConversationRef.current = null;
      return { message: `⚠️ ${outcome.message}` };
    }
    return { message: `⚠️ ${outcome.message}` };
  };

  /* Pesan asisten lokal (di luar submit — untuk tombol aksi revisi).
   * S3-C (F1): pemanggil ASYNC (mis. completion Full AI) meneruskan
   * scope yang ditangkap saat klik — tanpa itu hasilnya mendarat di
   * percakapan yang sedang tampil saat resolve. Pemanggil sinkron
   * tanpa scope → perilaku lama persis. */
  const appendLocalAssistant = (content: string, actions?: ChatActionButton[], scope?: SendScope): void => {
    if (!scope || isScopeDisplayed(scope)) setMessages((prev) => [...prev, { role: 'assistant', content, ts: Date.now(), actions }]);
    persistMessageScoped('assistant', content, scope);
  };

  /* ---- Pacing balasan asisten lokal (program pacing Chat AI, 2026-11-28) ----
   * postLocalAssistantPaced: SATU-SATUNYA jalan menampilkan balasan
   * asisten yang lahir DI LUAR submit() — klik tombol aksi, jawaban
   * kuesioner, ringkasan dokumen, hasil plan, pratinjau push. Isi
   * balasannya SUDAH dihitung saat helper dipanggil (deterministik,
   * lokal); yang di-pacing adalah PENAMPILANNYA: gelembung thinking
   * tampil selama minimum-display per aiResponseTiming.ts, persis
   * seperti gateWait/postAssistant di submit().
   * - Tahap yang tampil adalah fase-fase pipeline NYATA dari
   *   EXECUTION_STAGE_LABELS lewat stageSequenceForReply (bukan label
   *   karangan, bukan progres persen): 'questionnaire'/'local' →
   *   preparing → identifying-items → validating; 'rab' → rantai RAB
   *   penuh (kuantitas → AHSP → harga → validasi). Tahap digilir
   *   sepanjang minimum delay; wait-nya ADALAH pacing tampilan,
   *   bukan penalaran model palsu.
   * - Durasi: 'questionnaire'/'local' memakai minDelayFor(
   *   classifyRequest(content, 'chat')) (2/2,5/4 dtk); 'rab' memakai
   *   rabMinDelayMs(content) (kurva RAB 5–20 dtk dari besarnya hasil).
   * - Eksekusi runtime sendiri (beginExecution + setActiveExec) supaya
   *   tombol Berhenti bisa membatalkannya; signal-nya milik runtime,
   *   bukan lifecycle komponen — unmount TIDAK PERNAH meng-abort-nya
   *   (pola yang sama dengan submit): balasan yang resolve sesudah
   *   unmount/switch tetap tersimpan ke percakapan ASAL lewat scope
   *   yang ditangkap saat dipanggil, dan hanya tampil bila percakapan
   *   itu masih tampil.
   * - Batal: abort saat menunggu → balasan TIDAK ditempel dan TIDAK
   *   dipersist; bila status record 'cancelled' (Berhenti eksplisit),
   *   SATU catatan "Permintaan dibatalkan." ditulis (cermin
   *   noteCancelledIfNeeded di submit — record berbeda, jadi tidak
   *   pernah ganda dengan catatan submit). Disalip permintaan baru
   *   (isCurrent() false, bukan cancel) → diam, tanpa catatan.
   * - appendLocalAssistant tetap primitif sinkron untuk pemakaian yang
   *   memang bukan balasan user-visible; semua situs balasan di bawah
   *   memakai helper ini. */
  type LocalReplyKind = 'questionnaire' | 'local' | 'rab';
  interface PostLocalAssistantOptions {
    actions?: ChatActionButton[];
    scope?: SendScope | null;
    kind?: LocalReplyKind;
    questionnaire?: QuestionnairePayload;
    quickActionResponse?: QuickActionDialogueData;
    followUpSuggestions?: string[];
    isError?: boolean;
  }
  /* Cacat A1 (2026-12-02) — catat kepemilikan draft dari corong
   * tampil pesan asisten: bila slot draft global berubah sejak
   * pesan asisten terakhir DAN isi pesan ini adalah tampilan draft
   * slot itu, draft dicatat milik percakapan penerima pesan.
   * Revisi sesudahnya menargetkan catatan ini — bukan slot global
   * yang bisa berisi draft percakapan lain. Sidik selalu disegarkan
   * agar perubahan berikutnya terdeteksi. */
  const captureConversationDraft = (
    content: string,
    conversationId: string | null | undefined,
    projectId?: string | null,
  ): void => {
    const pid = projectId ?? storeProjectIdRef.current;
    if (conversationId) {
      const captured = captureDisplayedDraft(content, slotFingerprintsRef.current, pid);
      if (captured) recordConversationDraft(conversationId, captured, pid);
    }
    slotFingerprintsRef.current = currentSlotFingerprints(pid);
  };

  const postLocalAssistantPaced = async (content: string, opts?: PostLocalAssistantOptions): Promise<boolean> => {
    const kind = opts?.kind ?? 'local';
    // Scope ditangkap SAAT dipanggil (S3-C F1): hasil yang tiba sesudah
    // switch percakapan pulang ke percakapan asal, bukan yang tampil.
    const rawScope = opts?.scope ?? (convIdRef.current ? { conversationId: convIdRef.current, projectId: storeProjectIdRef.current } : null);
    const scope = rawScope ? resolveSendScope(rawScope) : null;
    const conversationId = scope?.conversationId ?? convIdRef.current;
    const projectId = scope?.projectId ?? storeProjectIdRef.current;
    if (!conversationId) {
      // Tanpa percakapan (belum siap) tidak ada eksekusi yang bisa
      // dibuat — perilaku lama sinkron, tanpa pacing.
      appendLocalAssistant(content, opts?.actions, scope ?? undefined);
      return true;
    }
    const startedAt = Date.now();
    const activity: AiActivity = kind === 'rab' ? 'rab' : 'chat';
    const complexity = classifyRequest(content, activity);
    const minMs = kind === 'rab' ? rabMinDelayMs(content) : minDelayFor(complexity);
    const exec = beginExecution(conversationId, projectId);
    const requestId = exec.record.requestId;
    setActiveExec(exec.record);
    setBusy(true);
    setThinkingText(statusTextFor(complexity, activity));
    const finishLocalExec = (outcome: 'completed' | 'failed' = 'completed') => {
      finishExecution(requestId, outcome);
      setActiveExec((prev) => (prev && prev.requestId === requestId ? getAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES) : prev));
      if (!hasAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES)) setBusy(false);
    };
    const noteLocalCancelledIfNeeded = () => {
      const rec = getExecution(requestId);
      if (rec?.status !== 'cancelled') return;
      const text = 'Permintaan dibatalkan.';
      // Scope di-resolve ulang (pola postAssistant): migrasi B5-3
      // selama pacing memindahkan percakapan — catatan batal milik
      // percakapan tujuan migrasi, bukan scope tangkapan pra-migrasi.
      const cancelScope = scope ? resolveSendScope(scope) : null;
      if (!cancelScope || isScopeDisplayed(cancelScope)) setMessages((prev) => [...prev, { role: 'assistant', content: text, ts: Date.now() }]);
      persistMessageScoped('assistant', text, cancelScope);
    };
    try {
      const sequence = stageSequenceForReply(kind);
      const firstStage = sequence[0];
      if (firstStage) emitExecutionStage(requestId, firstStage);
      for (let i = 1; i < sequence.length; i++) {
        // Tunggu sampai irisan ke-i dari minimum, lalu pancarkan tahap
        // berikutnya — tahap bergilir sepanjang minimum-display, dan
        // abort di tengah irisan menolak seketika (bukan sesudah penuh).
        await waitForMinimum(startedAt, Math.round((minMs * i) / sequence.length), Promise.resolve(), exec.signal);
        if (!exec.isCurrent()) { finishLocalExec(); return false; }
        const stage = sequence[i];
        if (stage) emitExecutionStage(requestId, stage);
      }
      await waitForMinimum(startedAt, minMs, Promise.resolve(), exec.signal);
      if (!exec.isCurrent()) { finishLocalExec(); return false; }
    } catch (e) {
      if (isAbortError(e)) { noteLocalCancelledIfNeeded(); finishLocalExec(); return false; }
      // waitForMinimum di atas hanya bisa menolak lewat abort (hasilnya
      // Promise.resolve()); apa pun selain itu adalah kegagalan pacing —
      // balasan tidak ditempel, eksekusi ditutup sebagai gagal.
      finishLocalExec('failed');
      return false;
    }
    // Scope di-resolve ULANG sesudah pacing (pola postAssistant yang
    // me-resolve sesudah gateWait): selama minimum-display, efek
    // migrasi B5-3 bisa memindahkan percakapan ke proyek yang baru
    // dibuat aksi ini sendiri — cacat live Push #21 skenario 3:
    // aktivasi revisi tanpa proyek aktif membuat proyek + migrasi,
    // lalu bubble aktivasi (termasuk kalimat "proyek dibuat untuk
    // draft ini") hilang karena scope tangkapan pra-migrasi tidak
    // lagi tampil dan persist mendarat di percakapan asal. Balasan
    // pasca-await milik percakapan TUJUAN migrasi; switch manual ke
    // percakapan lain tidak punya pemetaan migrasi sehingga tetap
    // pulang ke asal (semantik S3-C utuh).
    const finalScope = scope ? resolveSendScope(scope) : null;
    const replyDisplayed = !finalScope || isScopeDisplayed(finalScope);
    // Reveal per kata (owner 2026-11-28): balasan lokal juga tampil
    // kata per kata lewat beginStreamingReveal — bukan ditempel
    // sekaligus. Urutan tetap gate → reveal: minimum-display di atas
    // sudah selesai sebelum baris ini. Entry error (isError) dan
    // jawaban kosong/reduced-motion tetap tampil-sekaligus lewat
    // fallback di dalam helpernya.
    if (replyDisplayed) beginStreamingReveal({ role: 'assistant', content, ts: Date.now(), actions: opts?.actions, questionnaire: opts?.questionnaire, quickActionResponse: opts?.quickActionResponse, followUpSuggestions: opts?.followUpSuggestions, isError: opts?.isError });
    persistMessageScoped('assistant', content, finalScope);
    // Cacat A1: pesan ini mungkin tampilan draft baru (mis. tombol
    // "Susun draft RAB") — catat kepemilikannya untuk percakapan ini
    // (tujuan migrasi bila percakapan berpindah selama pacing).
    captureConversationDraft(content, finalScope?.conversationId ?? conversationId, finalScope?.projectId ?? projectId);
    finishLocalExec();
    return true;
  };

  /* ---- P6 — handler panel Review draft ----
   * Setiap aksi panel MENGUBAH draft + BERTAHAN: singleton diganti
   * lalu `persistActiveDraft` menulis record (pola keputusan koreksi
   * QTO Gate 4). Pesan chat TIDAK dikirim per edit kecil (panel
   * menampilkan notifikasi hasilnya; perubahan tercatat di
   * `draft.changes`) — pengecualian: aktivasi revisi + banding versi
   * tetap masuk chat karena keduanya adalah peristiwa alur revisi.
   * Edit mengubah sidik draft sehingga binding approval transfer G1
   * yang tertunda menjadi tidak berlaku (pengguna wajib pratinjau
   * ulang — benar) dan pratinjau revisi tertunda menjadi stale lewat
   * baseUpdatedAt (aktivasi menolak dengan pesan yang jelas). */
  const handleApplyReviewDraft = (next: Parameters<typeof setLastUniversalDraft>[0], message: string): void => {
    if (!effProject || !next) return;
    setLastUniversalDraft(next, effProject.id);
    persistActiveDraft('review-edit', 'manual');
    setReviewTick((t) => t + 1);
    void message;
  };

  const handleResolveMissingFromPanel = (
    itemId: string,
    dims: QtoUserDimensions,
  ): { ok: boolean; message: string } => {
    if (!effProject) {
      return { ok: false, message: 'Tidak ada proyek aktif — dimensi tidak dapat dilengkapi.' };
    }
    const att = loadDedAttachment(effProject.id);
    if (!att) {
      return { ok: false, message: 'Lampiran DED proyek ini sudah tidak ada — kirim ulang DED dari halaman DED AI bila masih diperlukan.' };
    }
    // Checks segar dari lampiran + dimensi gabungan (tersimpan + isian
    // panel) — usulan MISSING yang tampil dihitung dari rekonsiliasi
    // yang sama, jadi handler wajib mereproduksinya (pola F9-QTO-1).
    const { checks } = reconcileDedQto(att, dims);
    const res = resolveMissingDimensions(att, itemId, dims, checks);
    if (!res.ok) return { ok: false, message: res.message };
    if (!res.alreadyApplied) {
      saveDedAttachment(res.attachment);
      // Segarkan dedQto pada draft aktif + persist (pola handler
      // koreksi QTO): checks dihitung ulang dari lampiran terbaru.
      const activeDraft = getLastUniversalDraft(effProject.id);
      if (activeDraft?.dedQto) {
        const freshChecks = reconcileDedQto(res.attachment, dims).checks;
        const nextDraft = {
          ...activeDraft,
          dedQto: buildDedQtoDraftInfo(res.attachment, freshChecks, dims),
        };
        setLastUniversalDraft(nextDraft, effProject.id);
        persistActiveDraft('review-missing', 'manual');
      }
    }
    setReviewTick((t) => t + 1);
    return { ok: true, message: res.message };
  };

  const handleActivateRevisionFromPanel = (): void => {
    const pending = pendingRevisionRef.current;
    if (!pending) return;
    const res = runRevisionActivation(pending);
    void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
    setReviewTick((t) => t + 1);
  };

  const handleCancelRevisionFromPanel = (): void => {
    const pending = pendingRevisionRef.current;
    if (!pending) return;
    pendingRevisionRef.current = null;
    pendingRevisionConversationRef.current = null;
    void postLocalAssistantPaced(
      `Revisi dibatalkan — versi aktif tetap versi ${pending.baseVersion}, tidak berubah. Pratinjau dibuang.`,
      { kind: 'local' },
    );
    setReviewTick((t) => t + 1);
  };

  const handleCompareVersionsFromPanel = (versionA: number, versionB: number): void => {
    if (!effProject) return;
    void postLocalAssistantPaced(compareStoredVersions(effProject.id, versionA, versionB), { kind: 'local' });
  };

  const openReviewPanel = (): void => {
    setMenuOpen(false);
    const d = getLastUniversalDraft(effProject?.id);
    if (!d) {
      void postLocalAssistantPaced('Belum ada draft RAB aktif untuk ditinjau — susun draft dulu lewat chat (mis. "buatkan RAB rumah 120 m²"), lalu buka Review draft.', { kind: 'local' });
      return;
    }
    setReviewOpen(true);
  };

  // Pulihkan draft proyek aktif dari penyimpanan lokal saat singleton
  // kosong (mis. sesudah refresh) — jalur lama tanpa record persisten
  // tidak berubah (draft tetap in-memory seperti sebelumnya).
  useEffect(() => {
    if (!effProject || getLastUniversalDraft(effProject.id)) return;
    const loaded = loadDraft(effProject.id);
    if (!loaded.ok) return;
    setLastUniversalDraft(loaded.draft, effProject.id);
    draftUpdatedAtRef.current = loaded.meta.updatedAt;
    // GATE 3 (5C): riwayat versi ikut pulih bersama versi aktif.
    const historyNote = (loaded.meta.versionHistory?.length ?? 0) > 0
      ? ` Riwayat versi: ${loaded.meta.versionHistory!.length} versi tersimpan utuh — ketik "riwayat versi" untuk melihatnya.`
      : '';
    // GATE 4 (5D): rekonsiliasi DED/QTO ikut pulih bersama draft.
    const dedNote = loaded.draft.dedQto
      ? ` Data DED (${loaded.draft.dedQto.attachmentRef.fileName ?? loaded.draft.dedQto.attachmentRef.projectName}) + rekonsiliasi QTO pulih bersama draft — ${loaded.draft.dedQto.summary.mismatch} mismatch, ${loaded.draft.dedQto.decisions.length} keputusan koreksi tersimpan.`
      : '';
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: `Draft RAB "${loaded.draft.title}" (versi ${loaded.draft.version}) dipulihkan dari penyimpanan lokal proyek ini — sesi sebelumnya berakhir sebelum draft selesai. Lanjutkan revisi atau buka preview transfer dari draft yang sama.${historyNote}${dedNote}`,
        ts: Date.now(),
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effProject?.id]);

  /* ---- Persistensi konteks intake universal (Adaptive Questionnaire
   * 2026-11-12): snapshot konteks kanonis (termasuk keadaan kuesioner)
   * disimpan lewat lapisan persistensi yang sama dengan draft, agar
   * intake yang BELUM sampai generate pun selamat dari muat ulang.
   * Lapisan persistensi idempoten (isi sama → tanpa tulis ulang). ---- */
  useEffect(() => {
    if (!effProject) return;
    // S3-A: kuras outcome registry (drop ditahan / konflik generate)
    // menjadi pesan jujur — berjalan di tiap perubahan pesan, murah
    // bila kosong (take sekali-pakai mengembalikan null).
    drainIntakeOutcomes(effProject.id);
    const ictx = getUniversalContextState();
    if (!ictx) return;
    // F-ISO-1 (Phase 2, 2026-11-23): singleton intake adalah GLOBAL —
    // ia bertahan melewati ganti proyek (tidak pernah dibersihkan saat
    // pindah). Jangan simpan konteks milik proyek lain di bawah proyek
    // aktif: itu menimpa snapshot proyek ini dengan konteks proyek lain.
    // Cermin penjaga persistActiveDraft (draft terikat proyek aktif).
    // Konteks tanpa cap proyek (jalur lama) tetap disimpan.
    if (ictx.projectId && ictx.projectId !== effProject.id) return;
    // S3-A: kirim baseline last-seen — tulisan basi ditolak guard
    // (INTAKE_VERSION_CONFLICT → refresh + pesan jujur, tanpa retry
    // tulis-buta). Baseline dibaca SEGAR dari peta registry (satu
    // sumber kebenaran per tab) dan sukses (termasuk dedupe) dicatat
    // kembali ke sana.
    const res = saveIntakeContext(effProject.id, ictx, undefined, {
      expectedUpdatedAt: getLastSeenIntakeVersion(effProject.id),
    });
    if (res.ok) {
      noteIntakeSnapshotVersion(effProject.id, res.updatedAt);
      return;
    }
    if (res.error === 'INTAKE_VERSION_CONFLICT') {
      handleIntakeSaveConflict(effProject.id, ictx);
    }
    // Kegagalan lain (kuota/serialisasi): perilaku lama — diam, efek
    // simpan tidak pernah memblokir alur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, effProject?.id]);

  /* ---- Pemulihan konteks intake sesudah muat ulang: hanya bila
   * singleton kosong dan snapshot proyek ini lebih baru dari record
   * draft-nya (draft = tahap sesudah intake; record draft yang lebih
   * baru ditangani efek pemulihan draft di atas).
   * GATE 1 (5A) — PENGECUALIAN TAUTAN: snapshot yang MENGHASILKAN draft
   * yang tersimpan (generatedDraftId === draftId record) adalah konteks
   * draft itu sendiri — dipulihkan BERSAMA draft, bukan ditindih penjaga
   * "draft lebih baru". Snapshot tak-terkait yang lebih tua dari draft
   * tetap tidak dipulihkan (perilaku lama). Konteks pasca-draft
   * dipulihkan sebagai konteks proyek DORMAN (tersedia untuk builder
   * kanonis & revisi) TANPA mengaktifkan status menunggu lanjutan
   * percakapan — agar pesan berikutnya masuk jalur revisi draft, bukan
   * mengulang brief. ---- */
  const intakeRestoredForRef = useRef<Set<string>>(new Set());
  /* F-ISO-5 (PRESERVE, Tier 2, 2026-11-23): saat proyek aktif BERGANTI,
   * singleton intake milik proyek LAMA dibersihkan dari memori.
   * Snapshot disk-nya SUDAH tersimpan per giliran oleh efek simpan, jadi
   * tidak ada data yang hilang — yang dibersihkan hanya slot memori.
   * Tanpa ini singleton asing bertahan (EzrabAiView tidak remount saat
   * ganti proyek) dan efek pulih di bawah return dini: snapshot proyek
   * yang ditinggalkan tidak pernah pulih dalam sesi (hanya lewat
   * reload). Efek ini dideklarasikan SEBELUM efek pulih agar dalam
   * commit yang sama efek pulih melihat singleton kosong dan memulihkan
   * snapshot proyek BARU. Entri proyek lama dihapus dari
   * intakeRestoredForRef agar pulih bisa jalan lagi saat kembali.
   * Aman saat pengiriman dalam penerbangan: TIDAK ada kode async
   * pasca-submit yang membaca ulang singleton — konteks intake
   * di-snapshot sinkron di awal kirim (intakeCtxForSend) dan kode
   * pasca-await hanya memakai nilai tangkapan itu; semua konsumen lain
   * (cabang submit, handler aksi, efek) sinkron dan tidak bisa disela
   * pergantian proyek di tengah eksekusi. Clear langsung justru
   * MENUTUP jendela kontaminasi efek konsumsi DED yang akan menulis
   * spek proyek baru ke konteks lama bila clear ditunda.
   * Hanya konteks TERCAP proyek lama yang dibersihkan; konteks tanpa
   * cap (jalur lama/global) dibiarkan — ia tidak punya snapshot disk
   * (efek simpan butuh effProject) sehingga membersihkannya akan
   * menghilangkan intake tanpa jejak.
   * S3-B (2026-11-23): penutup yang sama untuk projectCtx (landscape) —
   * konteks landscape tercap proyek LAMA ikut dibersihkan + awaitingConcept
   * direset. Sebelumnya efek ini return dini bila universalCtx null
   * (intake landscape tidak pernah mengisinya) sehingga projectCtx +
   * awaitingConcept bertahan melewati ganti proyek dan jawaban di proyek
   * baru digabung ke konteks lama (S1/S1b discovery). Landscape tidak
   * dipersistensi sehingga clear ini hanya menghilangkan state memori
   * yang memang tidak dapat dipulihkan/dilanjutkan dengan benar dari
   * proyek lain; konteks landscape tanpa cap dibiarkan (penjaga submit
   * S3-B memperlakukannya sebagai asing begitu proyek aktif ada).
   * Balasan landscape sinkron-deterministik (tanpa vektor async — S8
   * discovery), jadi clear langsung aman dengan alasan yang sama dengan
   * argumen Tier 2 universal di atas. */
  const prevProjectIdForIntakeRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const prevId = prevProjectIdForIntakeRef.current;
    prevProjectIdForIntakeRef.current = effProject?.id ?? null;
    // Mount pertama: jangan bersihkan — snapshot sesi sebelumnya harus
    // dipulihkan efek pulih di bawah.
    if (prevId === undefined) return;
    if (prevId === (effProject?.id ?? null)) return;
    const ictx = getUniversalContextState();
    if (ictx && ictx.projectId && ictx.projectId === prevId) {
      clearUniversalContext();
      setAwaitingConcept(false);
      intakeRestoredForRef.current.delete(prevId);
    }
    // S3-B: landscape tercap proyek lama dibersihkan independen dari
    // cabang universal di atas (return dini lama membuat cabang ini
    // tidak pernah tercapai saat universalCtx null — persis keadaan
    // intake landscape).
    const pctx = getProjectContextState();
    if (pctx && pctx.projectId && pctx.projectId === prevId) {
      clearProjectContext();
      setAwaitingConcept(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effProject?.id]);
  useEffect(() => {
    if (!effProject) return;
    // B5-3 — proyek sementara yang baru dibuat SESI INI: snapshot-nya
    // baru saja ditulis ensurer (bukan "sesi sebelumnya") — lewati
    // pemulihan SEKALI agar tidak muncul pesan pemulihan yang
    // menyesatkan + konteks tidak dihidupkan ulang di tengah sesi
    // (perilaku pasca-generate normal = konteks null sampai reload).
    // Sengaja TIDAK ditandai di intakeRestoredForRef: mount berikutnya
    // (navigasi kembali / reload) memulihkan seperti biasa.
    if (skipIntakeRestoreForRef.current === effProject.id) {
      skipIntakeRestoreForRef.current = null;
      // S3-A: lewati PEMULIHAN (tujuan skip) tetapi tetap CATAT
      // last-seen — tanpa ini simpan pertama intake berikutnya di
      // proyek sementara ini berjalan tanpa baseline (guard buta).
      const skipped = loadIntakeContext(effProject.id);
      if (skipped.ok) {
        noteIntakeSnapshotVersion(effProject.id, skipped.updatedAt);
      }
      return;
    }
    if (getUniversalContextState()) return;
    if (intakeRestoredForRef.current.has(effProject.id)) return;
    intakeRestoredForRef.current.add(effProject.id);
    const loaded = loadIntakeContext(effProject.id);
    if (!loaded.ok) return;
    // S3-A: SETIAP baca yang berhasil mencatat last-seen — termasuk
    // saat shouldRestore di bawah menolak (snapshot usang yang sah
    // digantikan tetap punya baseline yang cocok, sementara simpan
    // atas snapshot yang berubah sesudah dibaca ditolak).
    noteIntakeSnapshotVersion(effProject.id, loaded.updatedAt);
    const draftRec = peekPersistedDraft(effProject.id);
    const linkedToDraft =
      !!loaded.generatedDraftId && !!draftRec && draftRec.draftId === loaded.generatedDraftId;
    if (!shouldRestoreIntakeSnapshot(loaded, draftRec)) return;
    restoreUniversalContext(loaded.ctx, effProject.id);
    if (!loaded.generatedDraftId) setAwaitingConcept(true);
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content: linkedToDraft
          ? `Konteks proyek ${loaded.ctx.primary?.label ?? 'ini'} dipulihkan bersama draftnya dari sesi sebelumnya — spesifikasi, jawaban kuesioner, dan riwayat budget tetap berlaku untuk pertanyaan lanjutan dan revisi draft.`
          : `Konteks proyek ${loaded.ctx.primary?.label ?? 'ini'} dipulihkan dari sesi sebelumnya — spesifikasi dan jawaban kuesioner yang sudah Anda berikan tetap berlaku. Lanjutkan lewat chat seperti biasa.`,
        ts: Date.now(),
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effProject?.id]);

  /* ---- Persistensi state RUMAH (W11 §11, celah S1-4): RabNeeds +
   * RabIntentSpec + pendingChoice disimpan lewat lapisan persistensi
   * yang sama dengan draft/intake, agar ketiganya selamat dari muat
   * ulang (sebelum W11 hanya draft + intake universal yang dipersist).
   * Lapisan idempoten (isi sama → tanpa tulis ulang); simpan SELALU
   * dipanggil (termasuk saat ketiganya null) agar record basi tertimpa
   * — kartu yang sudah dikonsumsi tidak bangkit lagi sesudah reload.
   * Penjaga homeStateRestoredForRef mencegah efek simpan berjalan
   * SEBELUM efek pemulihan di bawah (tanpa itu, mount pertama akan
   * menimpa record tersimpan dengan null sebelum sempat dibaca). ---- */
  const homeStateRestoredForRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!effProject) return;
    if (!homeStateRestoredForRef.current.has(effProject.id)) return;
    // S3-A: baseline last-seen + penanganan konflik (cermin efek
    // simpan intake di atas; kegagalan lain tetap diam).
    const res = saveHomeState(
      effProject.id,
      {
        needs: getLastRabNeeds(effProject.id),
        intentSpec: getLastRabIntentSpec(),
        pendingChoice: getPendingRabChoice(),
      },
      { expectedUpdatedAt: homeStateUpdatedAtRef.current },
    );
    if (res.ok) {
      homeStateUpdatedAtRef.current = res.updatedAt;
      return;
    }
    if (res.error === 'HOME_STATE_VERSION_CONFLICT') {
      handleHomeStateSaveConflict(effProject.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, effProject?.id]);

  /* ---- Pemulihan state rumah sesudah muat ulang: hanya bila singleton
   * masing-masing kosong (state sesi yang hidup tidak pernah ditimpa
   * snapshot). Kartu pilihan yang pulih MENGAKTIFKAN kembali status
   * menunggu koreksi (awaitingChoice) agar koreksi teks sesudah reload
   * tetap digabung ke kartu, bukan dilempar ke AI. Pesan pemulihan
   * hanya menyebut bagian yang benar-benar pulih; kartu yang gagal
   * dibangun ulang (pendingChoiceDropped) dilaporkan jujur. ---- */
  useEffect(() => {
    if (!effProject) return;
    if (homeStateRestoredForRef.current.has(effProject.id)) return;
    homeStateRestoredForRef.current.add(effProject.id);
    const loaded = loadHomeState(effProject.id);
    if (!loaded.ok) return;
    // S3-A: catat last-seen (cermin efek pulih intake).
    homeStateUpdatedAtRef.current = loaded.updatedAt;
    const restored: string[] = [];
    if (loaded.state.needs && !getLastRabNeeds(effProject.id)) {
      setLastRabNeeds(loaded.state.needs, effProject.id);
      restored.push('kebutuhan RAB');
    }
    if (loaded.state.intentSpec && !getLastRabIntentSpec()) {
      setLastRabIntentSpec(loaded.state.intentSpec);
      restored.push('spesifikasi RAB');
    }
    if (loaded.state.pendingChoice && !getPendingRabChoice()) {
      setPendingRabChoice(loaded.state.pendingChoice);
      setAwaitingChoice(true);
      restored.push('kartu pilihan RAB');
    }
    if (restored.length === 0 && !loaded.state.pendingChoiceDropped) return;
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        content:
          (restored.length > 0
            ? `State percakapan dipulihkan dari sesi sebelumnya (${restored.join(', ')}) — lanjutkan lewat chat seperti biasa.`
            : 'State percakapan sesi sebelumnya tidak dapat dipulihkan sepenuhnya.') +
          (loaded.state.pendingChoiceDropped
            ? ' Kartu pilihan RAB tidak dapat dibangun ulang (template tidak lagi cocok) — kebutuhan dan spesifikasinya tetap berlaku; sebutkan lagi permintaannya bila kartunya masih diperlukan.'
            : ''),
        ts: Date.now(),
      },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effProject?.id]);

  /* ---- S3-A (2026-11-23) — langganan perubahan storage lintas-tab ----
   * Menutup P8: tab yang sudah terbuka TIDAK PERNAH me-refresh snapshot
   * (efek pulih hanya jalan saat mount/ganti proyek). Kini ketiga kunci
   * AI diawasi lewat onExternalStorageChange (infrastruktur yang sudah
   * ada — ProjectContext memakai pola yang sama untuk kunci dataset):
   * intake + home state di-refresh bila storage lebih baru dari
   * last-seen; draft hanya diberitahu (tanpa refresh singleton — lihat
   * warnExternalDraftChange). Storage event HANYA menyala untuk tab
   * LAIN, jadi perilaku satu-tab tidak berubah sama sekali.
   * Didaftarkan sekali (deps []) memakai liveProjectRef/busyRef agar
   * tidak ada jendela unsubscribe-resubscribe yang kehilangan event;
   * helper refresh hanya menyentuh refs/setter stabil (lihat komentar
   * di definisinya). Selama `busy` (turn AI berjalan) refresh DITUNDA
   * ke efek flush di bawah — tanpa ini refresh tengah-turn akan
   * membuang merge jawaban pengguna secara diam-diam (konflik simpan
   * sesudah turn adalah jalur yang memberi pesan jujur). Efek flush
   * dideklarasikan SESUDAH efek simpan agar dalam commit yang sama
   * konflik simpan (dengan pesannya) berjalan dulu; flush lalu
   * menjadi no-op karena last-seen sudah maju. */
  const pendingExternalRefreshRef = useRef<Set<'intake' | 'home' | 'draft'>>(new Set());
  useEffect(() => {
    const unsubscribe = onExternalStorageChange((ev) => {
      const pid = liveProjectRef.current?.id ?? null;
      if (!pid) return;
      if (ev.key === AI_INTAKE_STORAGE_KEY) {
        if (busyRef.current) {
          pendingExternalRefreshRef.current.add('intake');
          return;
        }
        refreshIntakeFromExternal(pid);
      } else if (ev.key === AI_HOME_STATE_STORAGE_KEY) {
        if (busyRef.current) {
          pendingExternalRefreshRef.current.add('home');
          return;
        }
        refreshHomeStateFromExternal(pid);
      } else if (ev.key === AI_DRAFTS_STORAGE_KEY) {
        if (busyRef.current) {
          pendingExternalRefreshRef.current.add('draft');
          return;
        }
        warnExternalDraftChange(pid);
      }
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (busy) return;
    if (pendingExternalRefreshRef.current.size === 0) return;
    const pid = liveProjectRef.current?.id ?? null;
    if (!pid) {
      pendingExternalRefreshRef.current.clear();
      return;
    }
    const kinds = Array.from(pendingExternalRefreshRef.current);
    pendingExternalRefreshRef.current.clear();
    for (const kind of kinds) {
      if (kind === 'intake') refreshIntakeFromExternal(pid);
      else if (kind === 'home') refreshHomeStateFromExternal(pid);
      else warnExternalDraftChange(pid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  /* ---- GATE 4 (5D) — konsumsi lampiran DED ----
   * Dijalankan sesudah percakapan siap (efek ini dideklarasikan
   * SESUDAH efek pemulihan intake di atas, sehingga konteks snapshot
   * sudah pulih saat dimensi dibaca) + saat entry AI tiba selagi view
   * ter-mount. Satu lampiran dikonsumsi SEKALI (penjaga `consumedAt`
   * di storage + `dedConsumeAttemptedRef` per sesi): spek DED masuk
   * konteks intake hidup (bila ada — TANPA konteks hidup, spek
   * menunggu di lampiran dan digabung saat draft disusun lewat
   * universalResultFor; tidak ada konteks yang dibuat diam-diam
   * hanya untuk DED), konflik + rekonsiliasi QTO dihitung vs dimensi
   * user saat ini, harga item tanpa harga di-resolver (kanonis,
   * lokal), lalu pesan umpan balik berlabel diposting + tombol
   * koreksi QTO yang menunggu. Kegagalan konsumsi (lampiran rusak,
   * resolver gagal) tidak pernah menggagalkan chat — pesan tetap
   * diposting dengan bagian yang berhasil, atau dilewati jujur. */
  const consumeDedAttachment = useCallback(() => {
    if (!effProject || !conversationReady) return;
    let att: DedAttachment | null = null;
    try {
      att = loadDedAttachment(effProject.id);
    } catch {
      return;
    }
    if (!att || att.consumedAt) return;
    const attemptKey = `${effProject.id}:${att.jobId}:${att.receivedAt}`;
    if (dedConsumeAttemptedRef.current.has(attemptKey)) return;
    dedConsumeAttemptedRef.current.add(attemptKey);
    const liveCtx = getUniversalContextState();
    const understanding = dedSpecsFromAttachment(att);
    const dedSpecs = sanitizeDedSpecs(understanding.specs);
    if (liveCtx) {
      liveCtx.dedSpecs = dedSpecs;
    }
    const dims = dimsFromIntakeContext(liveCtx);
    const conflicts = detectDedSpecConflicts(dedSpecs, {
      lengthM: dims.lengthM,
      widthM: dims.widthM,
      heightM: dims.heightM,
      buildingAreaM2: dims.buildingAreaM2,
    });
    const { checks } = reconcileDedQto(att, dims);
    const proposals = pendingQtoCorrections(att, checks);
    let priceReview: { reviews: DedPriceReview[]; unreviewedCount: number } = { reviews: [], unreviewedCount: 0 };
    try {
      priceReview = resolveDedItemPrices(att);
    } catch {
      /* harga tetap unresolved — pesan tetap diposting */
    }
    // Tandai dikonsumsi SEBELUM memposting (idempotensi sesi +
    // antar-mount); gagal simpan tidak menggagalkan pesan (penjaga
    // ref sesi tetap mencegah duplikasi di sesi ini).
    saveDedAttachment({ ...att, consumedAt: new Date().toISOString() });
    const actions: ChatActionButton[] = [];
    for (const p of proposals) {
      actions.push(
        // A2: tombol membawa nilai YANG DITAMPILKAN (pengikatan nilai
        // konfirmasi — handler menolak bila rekomputasi segar beda).
        { label: `Terima koreksi QTO: ${p.description}`, action: { kind: 'qto-correction-confirm', correctionId: p.id, expectedQuantity: p.expectedQuantity, expectedUnit: p.expectedUnit, dedQuantity: p.dedQuantity, dedUnit: p.dedUnit } },
        { label: `Tolak koreksi QTO: ${p.description}`, action: { kind: 'qto-correction-reject', correctionId: p.id } },
      );
    }
    void postLocalAssistantPaced(
      formatDedFeedbackLines({ attachment: att, understanding, userDims: dims, conflicts, checks, proposals, priceReview }).join('\n'),
      { actions: actions.length > 0 ? actions : undefined, kind: 'local' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effProject, conversationReady]);
  useEffect(() => {
    consumeDedAttachment();
  }, [consumeDedAttachment]);
  useEffect(() => {
    const onEntry = () => consumeDedAttachment();
    window.addEventListener('ezrab:ai-entry', onEntry);
    return () => window.removeEventListener('ezrab:ai-entry', onEntry);
  }, [consumeDedAttachment]);

  /* ---- Asisten AI: operasi spreadsheet (pratinjau → konfirmasi → eksekusi) ----
   * Tool propose_* hanya membuat plan dari snapshot; eksekusi berjalan di
   * sini, lewat mutator kanonis ProjectContext yang sama dengan spreadsheet,
   * setelah pengguna menekan tombol Konfirmasi pada kartu pratinjau. */
  const { activeRole, hasCapability } = useRole();
  // Sesi auth nyata (Supabase) — masukan resolusi peran efektif:
  // identitas demo/test "Tamu" hanya terselesaikan sebagai Super
  // Admin bila TIDAK ada sesi PIN demo DAN tidak ada sesi nyata.
  const { session: supabaseSession } = useAuth();
  const [, setPlanTick] = useState(0);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const projectRef = useRef<typeof effProject>(null);
  projectRef.current = effProject;
  const rawItemsRef = useRef(projectRabItems);
  rawItemsRef.current = projectRabItems;
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;

  useEffect(() => {
    const publishContext = () => {
      setAssistantOperationContext({
        actor: activeRole?.name ?? 'Peran demo',
        // Peran efektif satu sumber (2026-12-03) — sama dengan
        // gerbang mutasi di bawah dan tampilan pemilih peran:
        // Tamu demo/test tanpa sesi PIN & tanpa sesi nyata = Super
        // Admin (Mode Tes owner).
        writesEnabled: resolveChatWritesEnabled({
          demoWritesEnabled: hasCapability('edit-estimate'),
          explicitTryoutRole: readExplicitTryoutRole(),
          hasPinDemoSession: activeRole !== null,
          hasRealAuthSession: supabaseSession !== null,
        }),
      });
    };
    publishContext();
    // Ganti peran try-out di menu pengguna harus memperbarui konteks
    // operasi tanpa reload (event dari storeTryoutRole + storage
    // untuk tab lain).
    window.addEventListener(TRYOUT_ROLE_CHANGED_EVENT, publishContext);
    window.addEventListener('storage', publishContext);
    return () => {
      window.removeEventListener(TRYOUT_ROLE_CHANGED_EVENT, publishContext);
      window.removeEventListener('storage', publishContext);
      setAssistantOperationContext(null);
    };
  }, [activeRole, hasCapability, supabaseSession]);

  const buildOperationHost = useCallback((): OperationHost => ({
    projectId: projectRef.current?.id ?? '',
    readItems: () => {
      const p = projectRef.current;
      const snapNow = buildProjectSnapshot(
        // B4: field konfigurasi biaya diteruskan utuh (lihat snapshot utama).
        p
          ? {
              id: p.id,
              name: p.name,
              overheadPercent: (p as any).overheadPercent,
              profitPercent: (p as any).profitPercent,
              ppnPercent: (p as any).ppnPercent,
              pphPercent: (p as any).pphPercent,
              ppnEnabled: (p as any).ppnEnabled,
              pphEnabled: (p as any).pphEnabled,
              costSummary: (p as unknown as { costSummary?: Record<string, unknown> }).costSummary as never,
            }
          : null,
        (rawItemsRef.current ?? []) as unknown as Array<Record<string, unknown>>,
      );
      return snapNow ? snapshotAllItems(snapNow) : [];
    },
    applyUpdateQuantity: (itemId, volume) => updateRabItemFull(itemId, { volume }),
    applyManualUnitPrice: (itemId, price) => updateRabItemUnitPrice(itemId, price),
    applyDelete: (itemIds) => {
      if (itemIds.length === 1) deleteRabItem(itemIds[0]);
      else bulkDeleteRabItems(itemIds);
    },
    applyAdd: (itemData) => {
      const created = bulkAddRabItems([itemData as never]);
      return created?.[0]?.id ?? null;
    },
    createSafetySnapshot: (description) => {
      try {
        return createVersionSnapshot(description)?.id ?? null;
      } catch {
        return null;
      }
    },
    readRawItem: (itemId) => {
      const raw = (rawItemsRef.current ?? []).find((r) => (r as { id?: string }).id === itemId);
      return raw ? ({ ...(raw as unknown as Record<string, unknown>) }) : null;
    },
    persistenceStatus: () => saveStatusRef.current,
  }), [updateRabItemFull, updateRabItemUnitPrice, deleteRabItem, bulkDeleteRabItems, bulkAddRabItems, createVersionSnapshot]);

  const handleConfirmPlan = useCallback(async (planId: string) => {
    const plan = getPlan(planId);
    if (!plan || plan.status !== 'pending') return;
    // S3-C (F1): tangkap scope SAAT klik — hasil executePlan tiba
    // sesudah await; tanpa tangkapan ia mendarat di percakapan yang
    // sedang tampil saat resolve (W22 — mekanisme yang sama dengan S1).
    const scopeAtConfirm = convIdRef.current
      ? { conversationId: convIdRef.current, projectId: storeProjectIdRef.current }
      : null;
    setBusyPlanId(planId);
    try {
      const res = await executePlan(plan, buildOperationHost());
      const scope = scopeAtConfirm ? resolveSendScope(scopeAtConfirm) : null;
      await postLocalAssistantPaced(res.message, { scope, kind: 'local' });
    } finally {
      setBusyPlanId(null);
      setPlanTick((t) => t + 1);
    }
    // persistMessage/setMessages stabil per render; deps sengaja minimal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildOperationHost]);

  const handleCancelPlan = useCallback((planId: string) => {
    setPlanStatus(planId, 'cancelled');
    setPlanTick((t) => t + 1);
  }, []);
  /* ---- Tinggi root terukur (fix crop atas, 2026-10-24) ----
   * Root .ezchat2 harus mengisi PERSIS sisa ruang vertikal di dalam
   * kontainer scroll shell (.pf-main di WorkspaceView): TopBar sticky
   * (54px + breadcrumb ±29px di konteks proyek) + <main> yang hanya
   * minHeight membuat rumus lama calc(100dvh - 64px) kelebihan ±20px —
   * shell ikut scroll dan header chat tertutup bar breadcrumb (tercrop).
   * Di sini tinggi diukur dalam koordinat KONTEN kontainer (kebal posisi
   * scroll): clientHeight kontainer dikurangi offset atas root di dalam
   * konten. Hasilnya disuntikkan sebagai CSS var --ezchat2-avail; CSS
   * memakai calc() lama hanya sebagai fallback pra-pengukuran. Diukur
   * ulang saat mount (termasuk sekali sesudah animasi masuk menu 0,28s
   * yang menggeser rect sementara), resize, dan rotasi layar. */
  const rootRef = useRef<HTMLDivElement>(null);
  const [availH, setAvailH] = useState<number | null>(null);
  /* Kunci scroll shell (owner 2026-10-27): menu Chat AI TIDAK boleh
   * discroll sebagai halaman — yang boleh discroll hanya daftar
   * percakapan di dalam (.ezchat2-body, overflow-y auto, scrollbar
   * disembunyikan). Selama view ini aktif, .pf-main dikunci ke
   * overflow-y hidden + scrollTop 0 (composer jadi selalu terlihat di
   * bawah, tidak terdorong ke bawah lipatan); saat view dilepas,
   * overflow + posisi scroll shell dikembalikan persis seperti semula
   * agar menu lain tetap bisa discroll normal. */
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const container = el.closest('.pf-main') as HTMLElement | null;
    if (!container) return undefined;
    const prevOverflowY = container.style.overflowY;
    const prevScrollTop = container.scrollTop;
    container.style.overflowY = 'hidden';
    container.scrollTop = 0;
    return () => {
      container.style.overflowY = prevOverflowY;
      container.scrollTop = prevScrollTop;
    };
  }, []);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const measure = () => {
      const container = el.closest('.pf-main') as HTMLElement | null;
      let h: number;
      if (container) {
        const cRect = container.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const contentTop = (eRect.top - cRect.top) + container.scrollTop;
        h = container.clientHeight - contentTop;
      } else {
        /* Di luar shell workspace (fallback): ukur dari tepi atas root
         * ke dasar viewport. */
        h = window.innerHeight - el.getBoundingClientRect().top;
      }
      if (h > 0) {
        const next = Math.floor(h);
        setAvailH((prev) => (prev !== null && Math.abs(prev - next) < 1 ? prev : next));
      }
    };
    measure();
    const t = window.setTimeout(measure, 350);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<EzrabSpeechRecognition | null>(null);
  const sttBaseRef = useRef('');
  const sttFinalRef = useRef('');
  /* Penanda auto-kirim STT: diisi true HANYA oleh stopListening (tekanan
   * tombol mic/selesai oleh pengguna sendiri). Recognition yang berakhir
   * alami (jeda bicara — continuous=false), karena error, atau unmount
   * TIDAK pernah memasang penanda ini → tidak ada kirim otomatis. */
  const sttAutoSendRef = useRef(false);
  /* Nomor sesi dikte — dinaikkan setiap toggleMic memulai sesi baru.
   * onend dari sesi lama yang tiba SETELAH sesi baru dimulai (klik
   * start/stop cepat) harus diabaikan total: ref teks & penanda kini
   * milik sesi baru, dan end basi tidak boleh mengirim apa pun. */
  const sttSessionRef = useRef(0);

  /* (Dihapus 2026-10-26 bersama jalur lampiran gambar: tidak ada lagi
   * object URL yang perlu dikelola — lampiran kini teks murni di state.) */

  /* Auto-scroll TIDAK boleh merampas bacaan: bila pengguna sedang
     membaca pesan lama (sudah scroll ke atas), jawaban baru / indikator
     mengetik tidak boleh menariknya paksa ke bawah. Hanya scroll bila
     posisi sudah dekat dasar (<160px) — kondisi normal saat mengirim. */
  const nearBottomRef = useRef(true);
  const onBodyScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (el && nearBottomRef.current) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, streaming]);

  /* Bersihkan sesi STT saat unmount. */
  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) { try { rec.abort(); } catch { /* abaikan */ } }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const autoresize = () => {
    const ta = taRef.current;
    if (ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`; }
  };

  const newChat = () => {
    /* Dilarang saat sibuk: permintaan yang sedang berjalan akan
       menempelkan jawabannya ke percakapan BARU (append fungsional +
       convId sudah berganti) sehingga jawaban muncul tanpa pertanyaan.
       Alasan yang sama berlaku saat reveal streaming masih berjalan. */
    if (busy || streaming) return;
    setHistoryOpen(false);
    setMessages([]);
    setInput('');
    setAwaitingNeeds(false);
    setAwaitingChoice(false);
    setAwaitingSubtype(false);
    setAwaitingClarify(null);
    forceAiRef.current = false;
    setAttached(null);
    setAttachError(null);
    autoresize();
    try {
      const conv = unifiedConversationStore.createConversation(storeProjectId, 'Percakapan baru');
      unifiedConversationStore.setActiveConversationId(storeProjectId, conv.id);
      convIdRef.current = conv.id;
      setActiveConvId(conv.id);
    } catch {
      /* non-fatal */
    }
  };

  /* Muat percakapan dari daftar riwayat: pemetaan restore
   * SAMA seperti useEffect mount — hanya pesan user/assistant, ts dari
   * createdAt. Semua status menunggu (needs/choice/subtype + paksa-AI)
   * direset agar konteks lama tidak bocor ke percakapan yang dimuat. */
  const loadConversation = (id: string) => {
    if (busy) return;
    setHistoryOpen(false);
    if (id === convIdRef.current) return;
    try {
      const conv = unifiedConversationStore.getConversation(id, storeProjectId);
      if (!conv) return;
      unifiedConversationStore.setActiveConversationId(storeProjectId, id);
      convIdRef.current = id;
      setActiveConvId(id);
      setAttached(null);
      setAttachError(null);
      setInput('');
      setAwaitingNeeds(false);
      setAwaitingChoice(false);
      setAwaitingSubtype(false);
      setAwaitingClarify(null);
      forceAiRef.current = false;
      const restored: ChatEntry[] = (conv.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          // D-50: gelembung tidak pernah menampilkan token routing
          // internal dari pesan lama yang tersimpan bersama token.
          content: stripQuickActionToken(m.content),
          ts: m.createdAt ? Date.parse(m.createdAt) || Date.now() : Date.now(),
        }));
      setMessages(restored);
      // Cacat A1: tanam kepemilikan draft percakapan yang dimuat.
      seedConversationDraftFromMessages(id, restored, storeProjectId);
      slotFingerprintsRef.current = currentSlotFingerprints(storeProjectId);
      autoresize();
    } catch {
      /* non-fatal — percakapan aktif tidak berubah */
    }
  };

  /* Muat Ulang (2026-10-23, direstorasi 2026-10-26 ke menu overflow):
   * reset state tampilan yang macet TANPA menghapus percakapan — busy
   * dibersihkan, dialog kredit ditutup, semua status menunggu direset,
   * lalu percakapan aktif di-restore ulang dari store dengan pemetaan
   * yang sama seperti mount / loadConversation. Sengaja TIDAK tampil
   * sebagai tombol besar di header lagi (redesign Gemini-minimal). */
  const reloadChat = () => {
    setHistoryOpen(false);
    setMenuOpen(false);
    setBusy(false);
    setCreditConfirm(null);
    setAwaitingNeeds(false);
    setAwaitingChoice(false);
    setAwaitingSubtype(false);
    setAwaitingClarify(null);
    forceAiRef.current = false;
    try {
      const conv = unifiedConversationStore.getOrCreateActiveConversation(storeProjectId);
      convIdRef.current = conv.id;
      setActiveConvId(conv.id);
      const restored: ChatEntry[] = (conv.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          // D-50: gelembung tidak pernah menampilkan token routing
          // internal dari pesan lama yang tersimpan bersama token.
          content: stripQuickActionToken(m.content),
          ts: m.createdAt ? Date.parse(m.createdAt) || Date.now() : Date.now(),
        }));
      setMessages(restored);
      // Cacat A1: tanam ulang kepemilikan draft sesudah muat ulang.
      seedConversationDraftFromMessages(conv.id, restored, storeProjectId);
      slotFingerprintsRef.current = currentSlotFingerprints(storeProjectId);
    } catch {
      /* non-fatal — tampilan saat ini dipertahankan */
    }
  };

  const deleteHistoryItem = (id: string) => {
    // D-48: mutasi hapus TIDAK BERUBAH — yang berubah hanya pemanggilnya
    // (tombol tong sampah kini membuka dialog konfirmasi dulu; fungsi
    // ini hanya dipanggil dari tombol "Hapus" dialog). Guard busy tetap.
    if (busy) return;
    try {
      const wasActive = convIdRef.current === id;
      unifiedConversationStore.deleteConversation(id, storeProjectId);
      // Cacat A1: kepemilikan draft percakapan yang dihapus ikut dibuang.
      clearConversationDraft(id);
      // Lepas record eksekusi percakapan yang dihapus (menolak bila ada
      // eksekusi yang masih berjalan — recordnya dipertahankan).
      releaseConversation(id);
      if (wasActive) newChat();
      else refreshHistory();
    } catch {
      /* non-fatal */
    }
  };

  /* Lengkapi dengan Full AI (§5): draft aktif yang bisa dilengkapi —
   * universal (draft + budgetCap + item tak berharga) atau direct
   * (hasil + budget dari spec terakhir + item tak berharga + belum
   * pernah dilengkapi). Dipakai trigger teks + tombol render-time. */
  const isCompletableBudgetDraft = (target: 'universal' | 'direct'): boolean => {
    if (target === 'universal') {
      const draft = getLastUniversalDraft(effProject?.id);
      return (
        draft?.spec.budgetCap != null &&
        effectiveItems(draft).some((it) => !isPriceValidForTotal(it))
      );
    }
    const direct = getLastDirectRab();
    return Boolean(
      direct &&
        !direct.fullAiCompletion &&
        getLastRabIntentSpec()?.budgetIdr != null &&
        direct.calc.items.some(
          (it) => !(typeof it.unitPrice === 'number' && Number.isFinite(it.unitPrice) && it.unitPrice > 0),
        ),
    );
  };
  const findCompletableBudgetDraft = (): 'universal' | 'direct' | null => {
    if (isCompletableBudgetDraft('universal')) return 'universal';
    if (isCompletableBudgetDraft('direct')) return 'direct';
    return null;
  };
  /* Tombol render-time pada jawaban draft parsial ber-budget.
   * Render-time (bukan di universalResultFor / directRabTableResult)
   * karena DESIGN melarang mengubah fungsi itu. Target dari aksi
   * jawaban: push-universal → 'universal', push-rab → 'direct'.
   * Tidak ditampilkan bila sudah terisi (blok completion di konten),
   * bila tombol sudah ada, atau bila draft targetnya tidak bisa
   * dilengkapi saat ini. */
  const withBudgetFullAiAction = (m: ChatEntry): ChatActionButton[] => {
    const base = m.actions ?? [];
    if (base.some((a) => a.action.kind === 'budget-full-ai-complete')) return base;
    if (m.content.includes('Estimasi Sementara (asumsi AI)')) return base;
    const target = base.some((a) => a.action.kind === 'push-universal')
      ? 'universal'
      : base.some((a) => a.action.kind === 'push-rab')
        ? 'direct'
        : null;
    if (!target) return base;
    if (!isCompletableBudgetDraft(target)) return base;
    return [
      ...base,
      { label: 'Lengkapi dengan Full AI', action: { kind: 'budget-full-ai-complete', target } },
    ];
  };

  const submit = async (text?: string, opts?: { echo?: boolean }) => {
    const msg = (text ?? input).trim();
    // echo=false = mode "Coba Lagi": kirim ulang prompt terakhir ke
    // pipeline AI TANPA gelembung user duplikat dan tanpa mengosongkan
    // draft yang sedang diketik pengguna.
    const echo = opts?.echo !== false;
    if ((!msg && !attached) || busy) return;
    // Streaming Fase 2 — pengiriman baru menyelesaikan reveal yang
    // masih berjalan seketika (jawabannya ditempel utuh dulu) agar
    // urutan pesan tetap benar.
    finishStreamingRevealNow();
    // F-6B: penanda penggantian error milik SATU percobaan retry —
    // dibersihkan di awal setiap pengiriman agar tidak pernah bocor ke
    // pengiriman yang tidak terkait; cabang echo=false di bawah
    // mengisinya kembali bila pengiriman ini memang sebuah retry.
    retryReplacesMessageIdRef.current = null;
    /* Full AI (klik tombol di kartu jalur): pesan ini prompt terkumpul yang
     * memang harus diproses pipeline AI — router lokal dilewati, tetapi
     * gerbang kredit & pencatatan pemakaian tetap berlaku persis seperti
     * pesan AI biasa. Bendera sekali-pakai; dialog konfirmasi kredit
     * memasangnya lagi sebelum memanggil ulang submit. Dikonsumsi di
     * AWAL submit (sebelum intersepsi Quick Action D-50 di bawah) agar
     * intersepsi itu juga menghormatinya — prompt Full AI tidak pernah
     * dibajak dialog lokal. */
    const forcedAi = forceAiRef.current;
    forceAiRef.current = false;
    // D-50 (perbaikan verifikasi live 2026-11-16): pesan yang PERSIS
    // label sebuah Quick Action yang aktif — klik chip saran lanjutan,
    // atau diketik manual — membuka DIALOG aksi itu secara LOKAL,
    // TANPA panggilan gateway dan TANPA debit kredit. Cerminan
    // intersepsi coAssistantService untuk Copilot
    // (coAssistantService.ts:365-393); jalur Chat AI utama tidak
    // pernah memilikinya, sehingga klik chip sebelumnya terkirim
    // sebagai pesan teks biasa ke AI (memakai kredit). Ditempatkan di
    // AWAL submit — sebelum ekstraksi memori, gerbang kredit, dan
    // routing — karena dialog lokal bukan permintaan AI.
    // Pengecualian: (a) cabang echo=false (Coba Lagi) TIDAK dicegat —
    // retry adalah pengiriman ulang ke pipeline AI atas kegagalan AI;
    // (b) pesan ber-lampiran TIDAK dicegat — lampiran adalah konteks
    // kirim AI yang akan hilang bila dialog lokal mengambil alih;
    // (c) prompt Full AI (forcedAi) TIDAK dicegat — pengguna secara
    // eksplisit meminta pipeline AI (aturan yang sama dengan router
    // lokal lain di bawah).
    // Perilaku kirim biasa dipertahankan: composer + draft dibersihkan
    // (seperti pengiriman lain dan seperti Copilot), pesan pengguna +
    // pesan dialog dipersist ke store (pesan terakhir tersimpan tetap
    // asisten — tidak memicu banner INTERRUPTED).
    if (echo && !attached && !forcedAi) {
      const suggestionContract = resolveQuickActionFromSuggestion(msg);
      if (suggestionContract) {
        const dialogue = buildLocalQuickActionDialogue(suggestionContract);
        setInput('');
        clearDraftNow();
        closeSlash();
        autoresize();
        const userEntry: ChatEntry = { role: 'user', content: msg, ts: Date.now() };
        const withUser = appendUserEntry(messagesRef.current, userEntry);
        messagesRef.current = withUser;
        setMessages(withUser);
        persistMessage('user', userEntry.content);
        // Pacing (2026-11-28): dialog lokal juga balasan asisten — lewat
        // gerbang minimum-display. postAssistant belum terdefinisi di
        // titik ini (TDZ: timingStart/gateWait dideklarasikan di bawah),
        // jadi memakai helper paced yang sama dengan balasan di luar submit.
        void postLocalAssistantPaced(dialogue.message, { quickActionResponse: dialogue, kind: 'local' });
        return;
      }
    }
    /* ---- Step 3 Magic AI (2026-11-26, Gap D): jawaban atas sapaan
     *  proyek baru — ketuk chip kategori ("Rumah Tinggal", "Gudang", …)
     *  pada sapaan yang baru disematkan. Label telanjang itu merute
     *  UNKNOWN ke AI (tanpa verba RAB), padahal gerbang intake
     *  deterministik sudah mengenal kategorinya. Selama awaitingRabType
     *  aktif, ketukan chip dirutekan lewat tryGreetingRabType — jalur
     *  CREATE_RAB_SUMMARY yang sama dengan "Buatkan RAB <kategori>" —
     *  TANPA mengubah pesan yang dikirim (tetap label chip apa adanya;
     *  tidak ada kalimat karangan) dan TANPA panggilan AI/kredit.
     *  Pola posting mengikuti intersepsi D-50 di atas (gema pengguna +
     *  balasan asisten dipersist). Pesan lain menggugurkan status
     *  menunggu dan diproses normal di bawah. */
    if (echo && !attached && !forcedAi && awaitingRabType) {
      const chipRes = tryGreetingRabType(msg, effProject ?? null);
      if (chipRes) {
        setInput('');
        clearDraftNow();
        closeSlash();
        autoresize();
        const userEntry: ChatEntry = { role: 'user', content: msg, ts: Date.now() };
        const withUser = appendUserEntry(messagesRef.current, userEntry);
        messagesRef.current = withUser;
        setMessages(withUser);
        persistMessage('user', userEntry.content);
        const acts = chipRes.actions && chipRes.actions.length > 0 ? chipRes.actions : undefined;
        // Pacing (2026-11-28): seperti dialog di atas — postAssistant
        // belum terdefinisi di titik ini, jadi balasan chip dirutekan
        // lewat helper paced (kurva chat: ini sapaan/intake, bukan tabel RAB).
        void postLocalAssistantPaced(chipRes.message, { actions: acts, questionnaire: chipRes.questionnaire, kind: 'local' });
        persistActiveDraft('autosave');
        setAwaitingRabType(false);
        if (chipRes.awaitRabNeeds) setAwaitingNeeds(true);
        if (chipRes.awaitProjectConcept) setAwaitingConcept(true);
        if (chipRes.awaitBudgetDecision) setAwaitingBudgetDecision(true);
        return;
      }
      setAwaitingRabType(false);
    }
    // FASE 2 — ekstraksi memori deterministik di AWAL submit (sebelum
    // cabang routing apa pun): koreksi/budget/preferensi/keputusan
    // eksplisit dari pesan ini terekam sebagai memori — termasuk bila
    // pesan ditangani jalur revisi deterministik atau jawaban lokal
    // (yang tidak pernah mencapai service.send). Deterministik saja
    // (tanpa LLM, tanpa karangan); gagal memori ≠ gagal kirim.
    // Idempoten: kirim ulang ("Coba Lagi") dengan nilai sama hanya
    // menyegarkan lastAccessedAt record yang sama.
    try {
      if (msg && effProject) {
        const memoryScope: MemoryScope = { userId: null, projectId: effProject.id, conversationId: convIdRef.current ?? null };
        const candidates = extractMemoryCandidates(msg, memoryScope, null);
        if (candidates.length > 0) {
          ingestMemoryCandidates(candidates, memoryScope, 'pesan pengguna (Chat AI)');
        }
      }
    } catch {
      /* ekstraksi memori tidak boleh menggagalkan kirim */
    }
    // Handoff lanjutan (§7): pada presentasi Magic AI, sinyal
    // kompleksitas nyata memunculkan TAWARAN (tidak memaksa) untuk
    // melanjutkan di tampilan Chat AI — state percakapan yang sama.
    if (presentationMode === 'magic' && !handoffOfferedRef.current && msg) {
      // F3-R2: teruskan opts ke detectHandoffNeed — lantai dari
      // penyebutan di pesan ini (parseFloorsMention, lapisan bersama)
      // dengan konteks intake yang hidup sebagai fallback, dan jumlah
      // lampiran sesi ini (slot lampiran tunggal: 0/1).
      const handoffCtx = getUniversalContextState();
      const need = detectHandoffNeed(msg, {
        floors: parseFloorsMention(msg) ?? handoffCtx?.floors ?? null,
        attachmentCount: attached ? 1 : 0,
      });
      if (need.needed && need.reason) {
        handoffOfferedRef.current = true;
        setHandoffOffer(need.reason);
      }
    }
    // Timing terpusat: minimum dihitung SEJAK kirim ditekan (bukan sejak
    // provider selesai) — lihat aiResponseTiming.ts.
    const timingStart = Date.now();
    // Eksekusi persisten (lifecycle fix 2026-11-12): eksekusi dibuat LAZY
    // — hanya saat pekerjaan yang butuh kelangsungan benar-benar dimulai
    // (gateWait / pengiriman AI). Return awal (mis. dialog kredit) tidak
    // membuat eksekusi. Signal & token keaktualan milik runtime, bukan
    // komponen: cleanup unmount TIDAK PERNAH meng-abort-nya.
    let exec: AiExecutionHandle | null = null;
    let cancelNoted = false;
    const ensureExec = (): AiExecutionHandle => {
      if (!exec) {
        const convId = convIdRef.current
          ?? unifiedConversationStore.getOrCreateActiveConversation(storeProjectId).id;
        exec = beginExecution(convId, storeProjectId);
      }
      return exec;
    };
    const endExec = (outcome: 'completed' | 'failed' = 'completed', error?: string) => {
      if (!exec) return;
      const finishedId = exec.record.requestId;
      finishExecution(exec.record.requestId, outcome, error);
      exec = null;
      // S3-C (F2/F3): eksekusi yang baru selesai tidak lagi menjadi
      // eksekusi aktif view. Langganan percakapan AKTIF tidak menerima
      // notifikasi finish lintas-percakapan (listener terikat entry
      // percakapan itu), jadi tanpa pembersihan eksplisit di sini
      // tombol Berhenti tetap menyala menunjuk record yang sudah
      // terminal sesudah switch. Bila yang tampil adalah eksekusi
      // LAIN yang masih hidup (tumpang-tindih), biarkan; bila tidak
      // ada yang tampil, kembalikan eksekusi chat terakhir yang hidup
      // (bila ada) agar indikator tetap jujur.
      const nextActive = getAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES);
      setActiveExec((prev) => (prev && prev.requestId === finishedId ? nextActive : prev));
    };
    // Penanda pembatalan eksplisit (satu kali per submit): bila pengguna
    // menekan Berhenti, catat "Permintaan dibatalkan." sebagai pesan
    // asisten (riwayat tetap jujur) — bukan diam seperti abort lama.
    const noteCancelledIfNeeded = () => {
      if (!exec || cancelNoted) return;
      const rec = getExecution(exec.record.requestId);
      if (rec?.status !== 'cancelled') return;
      cancelNoted = true;
      const text = 'Permintaan dibatalkan.';
      // S3-C (F1): catatan pembatalan milik percakapan ASAL (W13 —
      // jalur deferred: cancel tiba sesudah minimum berlalu, catatan
      // baru ditulis saat provider resolve; pengguna bisa sudah switch
      // di antaranya). Tulis ke scope kirim, tampilkan hanya bila
      // percakapan asal masih tampil.
      const cancelScope = resolveSendScope({ conversationId: exec.record.conversationId, projectId: exec.record.projectId });
      if (isScopeDisplayed(cancelScope)) setMessages((prev) => [...prev, { role: 'assistant', content: text, ts: Date.now() }]);
      persistMessageScoped('assistant', text, cancelScope);
    };
    // (forcedAi dikonsumsi di awal submit — lihat intersepsi D-50 di atas.)
    closeSlash();
    /* Command Router (2026-10-26): resolver navigasi deterministik.
     * TIDAK PERNAH membajak prompt Full AI (forcedAi) — KECUALI pesan
     * slash eksplisit (W-A-04, directive P1 §4.1): "/ahsp" yang diketik
     * pengguna adalah perintah navigasi, bukan prompt Full AI, sehingga
     * tetap di-resolve (dan dieksekusi di cabang navHit di bawah) meski
     * forcedAi aktif. Hasil non-'none' juga membebaskan dari dialog
     * kredit: navigasi itu gratis, dan tanpa pengecualian ini perintah
     * baru (slash baru / sinonim alami) akan tertahan dialog karena
     * preRouted-nya UNKNOWN/needsClarification. */
    const isSlashMessage = /^\s*\//.test(msg);
    const navEarly = forcedAi && !isSlashMessage ? null : resolveNavCommand(msg);
    const navHit = navEarly && navEarly.mode !== 'none' ? navEarly : null;
    // --- AI Credits: intent lokal tidak memanggil AI → tanpa biaya ---
    // FASE 3 — objektif + rencana tugas (agentOrchestrator): diturunkan
    // dari pesan + intent deterministik; rencana dipersist per proyek/
    // percakapan. Gagal rencana ≠ gagal kirim.
    let objectiveSectionForSend: string | undefined;
    const preRouted = routeIntent(msg, getLastBudgetAdvisoryContext(effProject?.id ?? null, convIdRef.current));
    try {
      if (msg && effProject) {
        const objective = deriveObjective(msg, preRouted.intent);
        objectiveSectionForSend = formatObjectiveSection(objective);
        const existing = loadActivePlanForProject(effProject.id, convIdRef.current ?? null);
        if (!existing) {
          setAgentPlanTracked(buildPlanForObjective(objective, { userId: null, projectId: effProject.id, conversationId: convIdRef.current ?? null }));
        } else if (existing.objective.goal !== objective.goal) {
          // Arah berubah: replan aman — langkah sukses dipertahankan
          // oleh replanForNewObjective; bila batas iterasi tercapai,
          // rencana lama dipertahankan apa adanya.
          const replanned = replanForNewObjective(existing, objective);
          if (replanned.ok) setAgentPlanTracked(replanned.plan);
        }
      }
    } catch {
      /* rencana gagal ≠ kirim gagal */
    }
    const needsAi = forcedAi || (!(preRouted.localOnly && preRouted.intent !== 'UNKNOWN') && !preRouted.needsClarification);
    // Gerbang saldo memakai estimasi reservation berbasis token
    // (riwayat + pesan ini + tunjangan token keluar) — bukan tarif flat.
    const reservationEstimate = estimateReservationCredits(
      [...messagesRef.current.map((m) => m.content), msg].join('\n'),
    );
    if (needsAi && !navHit && balance.total < reservationEstimate) {
      // Saldo simulasi tidak cukup → dialog konfirmasi (bukan blokir diam-diam).
      setCreditConfirm({
        estimate: reservationEstimate,
        pending: () => { setCreditConfirm(null); forceAiRef.current = forcedAi; void submit(text, opts); },
      });
      return;
    }
    const att = echo ? attached : null;
    /* Lampiran file teks: isinya dikirim sebagai blok konteks terdelimitasi
     * bersama pesan lewat jalur service.send yang sama (tanpa endpoint
     * baru). Gelembung user hanya menampilkan pesan asli; blok lampiran
     * adalah konteks kirim, bukan teks yang ditampilkan/dipersistenkan. */
    const content = att
      ? (msg ? `${msg}\n\n${buildTextAttachmentBlock(att)}` : buildTextAttachmentBlock(att))
      : msg;
    if (echo) setInput('');
    // D-46: pesan terkirim → draft percakapan ini dihapus (tidak bangkit
    // lagi sesudah navigasi). Cabang echo=false (Coba Lagi) TIDAK
    // menghapus draft yang sedang diketik pengguna.
    if (echo) clearDraftNow();
    if (att) { setAttached(null); setAttachError(null); }
    autoresize();
    const entry: ChatEntry = {
      role: 'user', content: msg || '(file teks terlampir)', ts: Date.now(),
    };
    let next: ChatEntry[];
    if (echo) {
      // Baca cermin ref (selalu segar), BUKAN closure `messages`:
      // submit ini bisa dipanggil dari closure render lama (scheduler
      // composed/revisi) — closure basi akan menimpa append yang
      // sudah ter-commit (bug bubble kirim-pertama 2026-12-02).
      next = appendUserEntry(messagesRef.current, entry);
      messagesRef.current = next;
      setMessages(next);
      persistMessage('user', entry.content);
    } else {
      // Coba lagi: entry user hanya menjadi konteks payload AI (di ujung
      // `next`), TIDAK ditampilkan sebagai gelembung baru dan tidak
      // dipersistensikan ulang. Tampilan dibersihkan dari entry error
      // asisten terakhir — percobaan ini menggantikannya.
      // Pembersihan dihitung dari cermin ref segar: dengan closure
      // basi ([] sebelum append kirim-pertama), setMessages(cleaned)
      // menghapus bubble user yang baru saja tampil.
      const { cleaned, removedAiError } = cleanRetryMessages(messagesRef.current);
      // F-6B: bila yang dibersihkan adalah error pipeline AI, balasan
      // retry ini juga MENGGANTIKAN record tersimpannya (bukan menambah
      // entry baru di samping error lama) — persistMessage asisten
      // pertama sesudah ini memakai id tersebut. Error lokal
      // registry/push tidak pernah diganti (bukan milik jalur retry).
      if (removedAiError && lastAiErrorMessageIdRef.current) {
        retryReplacesMessageIdRef.current = lastAiErrorMessageIdRef.current;
      }
      lastAiErrorMessageIdRef.current = null;
      messagesRef.current = cleaned;
      setMessages(cleaned);
      next = [...cleaned, entry];
    }
    setBusy(true);
    // Klasifikasi + teks status (aktivitas RAB → complex / "menyiapkan
    // RAB"; sisanya dari teks). Berlaku untuk SEMUA balasan chat di
    // bawah (lokal, revisi, maupun LLM) — kecuali navigasi langsung
    // (navHit) yang memang bukan permintaan AI dan tetap instan.
    const timingActivity: AiActivity =
      preRouted.intent === 'CREATE_RAB_DIRECT' ||
      preRouted.intent === 'GENERATE_RAB_TEMPLATE' ||
      preRouted.intent === 'RAB_FULL_AI' ||
      activityForRequest(msg) === 'rab'
        ? 'rab'
        : 'chat';
    const timingComplexity = classifyRequest(msg, timingActivity);
    const timingMinDelay = minDelayFor(timingComplexity);
    setThinkingText(statusTextFor(timingComplexity, timingActivity));
    // Gerbang penampil hasil: menunggu sisa minimum (paralel dengan
    // provider, bukan sesudahnya); false = dibatalkan eksplisit atau
    // disalip permintaan yang lebih baru → hasil TIDAK ditampilkan.
    // Signal milik runtime: navigasi TIDAK membatalkan gerbang ini.
    // RAB (owner 2026-10-27, kurva 2026-11-28): minimum 5–20 detik dari BESARNYA HASIL,
    // bukan dari prompt — jadi gateWait menerima teks balasan dan
    // menghitung rabMinDelayMs dari situ. Non-RAB tetap 2/2,5/4 detik.
    const gateWait = async (resultText?: string): Promise<boolean> => {
      const h = ensureExec();
      try {
        const minMs = timingActivity === 'rab' ? rabMinDelayMs(resultText ?? '') : timingMinDelay;
        await waitForMinimum(timingStart, minMs, Promise.resolve(), h.signal);
      } catch (e) {
        if (isAbortError(e)) return false;
        throw e;
      }
      return h.isCurrent();
    };
    // Satu-satunya jalan menampilkan balasan asisten di cabang-cabang
    // lokal/revisi di bawah (LLM memakai gerbang langsung karena
    // entrinya membawa field tambahan fromAi/model/creditsUsed).
    const postAssistant = async (content: string, actions?: ChatActionButton[], questionnaire?: QuestionnairePayload, planId?: string): Promise<boolean> => {
      if (!(await gateWait(content))) {
        // Gerbang gagal: bila penyebabnya pembatalan eksplisit pengguna,
        // catat penandanya; bila disalip permintaan baru, diam (perilaku
        // lama). Apa pun itu, eksekusi ini berakhir di sini (finish pada
        // record 'cancelled' adalah no-op yang aman).
        noteCancelledIfNeeded();
        endExec();
        return false;
      }
      // S3-C (F1): scope kirim dari record eksekusi (gateWait sudah
      // memanggil ensureExec, jadi exec ada di sini). Balasan
      // deterministik yang resolve sesudah switch WAJIB pulang ke
      // percakapan asal (S6) — bukan menempel ke pesan B yang sedang
      // tampil. Tanpa exec (tidak mungkin lewat gateWait — pertahanan
      // saja) → perilaku live lama.
      const sendExec = exec;
      const sendScope = sendExec ? resolveSendScope({ conversationId: sendExec.record.conversationId, projectId: sendExec.record.projectId }) : undefined;
      const replyDisplayed = !sendScope || isScopeDisplayed(sendScope);
      // Reveal per kata (owner 2026-11-28): balasan deterministik/lokal
      // juga tampil kata per kata lewat beginStreamingReveal — bukan
      // ditempel sekaligus. Urutan tetap gate → reveal: gateWait di atas
      // sudah selesai sebelum baris ini. Fallback tampil-sekaligus
      // (error/kosong/reduced-motion) ada di dalam helpernya.
      if (replyDisplayed) beginStreamingReveal({ role: 'assistant', content, ts: Date.now(), actions, questionnaire, planId });
      persistMessageScoped('assistant', content, sendScope);
      // Cacat A1: catat draft yang ditampilkan pesan ini sebagai
      // milik percakapan pengirim (target revisi berikutnya).
      captureConversationDraft(content, sendScope?.conversationId ?? convIdRef.current, sendScope?.projectId);
      // FASE 3 — kartu kuesioner ditampilkan → langkah pengumpulan spek
      // rencana berjalan (menunggu jawaban pengguna, bukan sukses).
      // S3-C (W15): hanya bila kartu benar-benar TAMPIL — bila balasan
      // pulang ke percakapan asal, rencana proyek AKTIF (lain) tidak
      // boleh ditandai dari balasan ini.
      if (questionnaire && replyDisplayed) {
        updateAgentPlan((p) => ({
          ...p,
          steps: p.steps.map((s) => (s.kind === 'collect-specs-questionnaire' && s.status !== 'succeeded'
            ? { ...s, status: 'running' as const, result: 'Kuesioner ditampilkan — menunggu jawaban Anda.', startedAt: s.startedAt ?? new Date().toISOString() }
            : s)),
        }));
      }
      // §2 autosave: balasan terkirim = titik commit draft (dibuat/
      // direvisi lewat jalur deterministik sebelum balasan ini);
      // idempoten di lapisan persistensi → tanpa tulis bila tak berubah.
      // S3-C (F5): metadata conversationId dari scope kirim.
      persistActiveDraft('autosave', 'autosave', sendScope?.conversationId);
      endExec();
      return true;
    };
    /* ---- D5 (2026-11-26, perintah owner): jawaban atas pertanyaan
     *  budget OVER. Selama pertanyaan aktif, pesan dirutekan ke
     *  continueBudgetDecision. Bila mengembalikan null, pesan itu
     *  instruksi revisi sesudah pilihan (a)/(c) — status menunggu
     *  digugurkan dan pesan jatuh ke pemrosesan normal di bawah
     *  (jalur revisi). Pesan yang tidak dikenali dijawab tanya-ulang
     *  oleh registry (slot tetap menunggu). */
    if (!forcedAi && awaitingBudgetDecision) {
      const budgetRes = continueBudgetDecision(msg);
      if (budgetRes) {
        try {
          const acts = budgetRes.actions && budgetRes.actions.length > 0 ? budgetRes.actions : undefined;
          if (!scheduleComposedReply(budgetRes)) await postAssistant(budgetRes.message, acts);
          if (!budgetRes.awaitBudgetDecision) setAwaitingBudgetDecision(false);
          persistActiveDraft('autosave');
        } finally {
          setBusy(false);
        }
        return;
      }
      setAwaitingBudgetDecision(false);
    }
    /* ---- D1: koreksi pra-pilih pada kartu pilihan RAB bertipe ----
     * Selama kartu pilihan aktif, pesan berbentuk koreksi spek (lantai/
     * dimensi/kamar/luas) digabung ke kartu dan kartu di-render ulang
     * dengan spek terkoreksi — BUKAN dilempar ke AI dan BUKAN dianggap
     * perintah baru. Pesan berbentuk lain menggugurkan status menunggu
     * dan diproses normal di bawah. */
    if (!forcedAi && awaitingChoice) {
      if (looksLikeNeedsAnswer(msg)) {
        try {
          const res = continueRabChoice(msg, effProject?.id ?? null, convIdRef.current);
          const acts = res.actions && res.actions.length > 0 ? res.actions : undefined;
          if (!scheduleComposedReply(res)) await postAssistant(res.message, acts);
          if (!res.awaitRabChoice) setAwaitingChoice(false);
        } finally {
          setBusy(false);
        }
        return;
      }
      setAwaitingChoice(false);
    }
    /* ---- Klarifikasi subtipe (2026-10-23): jawaban atas "Jalan apa?" ----
     * Selama pertanyaan subtipe aktif, pesan yang menyebut subtipe dari
     * peta kategori yang menunggu digabung ke kebutuhan dan kartu jalur
     * ditampilkan — BUKAN dilempar ke AI. Pesan tanpa subtipe (perintah
     * baru) menggugurkan status menunggu dan diproses normal di bawah. */
    if (!forcedAi && awaitingSubtype) {
      const subRes = tryContinueRabSubtype(msg, effProject?.id ?? null, convIdRef.current);
      if (subRes) {
        const acts = subRes.actions && subRes.actions.length > 0 ? subRes.actions : undefined;
        if (!scheduleComposedReply(subRes)) await postAssistant(subRes.message, acts);
        persistActiveDraft('autosave');
        setAwaitingSubtype(false);
        setBusy(false);
        return;
      }
      setAwaitingSubtype(false);
    }
    /* ---- Gerbang klarifikasi material (2026-11-10): jawaban atas
     * pertanyaan bahan ("Bahan rangka & penutup atapnya apa?") ----
     * Selama gerbang aktif, pesan yang menyebut bahan (klik diketik),
     * bahan tanpa template, atau afirmasi ("itu aja" → draft dengan
     * asumsi terbuka) dijawab lokal lewat tryContinueRabMaterial —
     * BUKAN dilempar ke AI. Pesan lain (perintah baru) menggugurkan
     * status menunggu dan diproses normal di bawah. */
    if (!forcedAi && awaitingMaterial) {
      const matRes = tryContinueRabMaterial(msg, effProject?.id ?? null, convIdRef.current);
      if (matRes) {
        const acts = matRes.actions && matRes.actions.length > 0 ? matRes.actions : undefined;
        if (!scheduleComposedReply(matRes)) await postAssistant(matRes.message, acts);
        persistActiveDraft('autosave');
        setAwaitingMaterial(matRes.awaitRabMaterial === true);
        setBusy(false);
        return;
      }
      setAwaitingMaterial(false);
    }
    /* ---- Intake konteks proyek (Conversational Intelligence 2026-11-10):
     * jawaban atas pertanyaan konsep/fasilitas/kondisi landscape ----
     * Selama intake aktif, jawaban teks bebas (konsep disebut, fasilitas
     * ditambah, lokasi/koreksi luas disebut, afirmasi "itu aja") digabung
     * ke konteks proyek terstruktur lewat tryContinueProjectContext —
     * BUKAN dilempar ke AI dan BUKAN me-restart alur. Pesan yang bukan
     * jawaban (perintah baru) menggugurkan status menunggu di registry
     * (hasil null) dan diproses normal di bawah.
     * F-ISO-5 (PRESERVE, Tier 1, 2026-11-23; DIPERKETAT B-gap-3
     * 2026-11-26, STRICT PROJECT CONTEXT ISOLATION): singleton intake
     * adalah GLOBAL — bila ia milik proyek LAIN, pesan ini BUKAN
     * lanjutan intake itu: tryContinueUniversalContext tidak dipanggil
     * (tidak ada merge ke konteks asing, dan tidak ada drop snapshot
     * proyek lain lewat cabang perintah-baru); pesan jatuh ke routing
     * normal sebagai intake baru di proyek aktif. Sejak B-gap-3 aturan
     * yang sama berlaku untuk konteks TANPA CAP (global sejati): begitu
     * proyek aktif ada, konteks global itu asing — "tanpa cap" BUKAN
     * lagi jalur lama yang boleh berlanjut di proyek mana pun. Penjaga
     * isUniversalContextForeign + parameter projectId eksplisit
     * (null = global) pada tryContinueUniversalContext menegakkannya
     * di dua lapis; konteks global TIDAK di-drop — ia tetap hidup
     * untuk chat global.
     * S3-B (2026-11-23): cermin Tier 1 untuk jalur LANDSCAPE — sebelum
     * tryContinueProjectContext, periksa cap proyek konteksnya. Bila
     * milik proyek lain (atau tanpa cap sementara proyek aktif ada),
     * pesan ini BUKAN lanjutannya: jangan panggil (tidak ada merge
     * lintas-proyek); pesan jatuh ke routing normal sebagai intake baru
     * di proyek aktif. Tanpa penjaga ini jawaban di B digabung ke
     * konteks A (S1 discovery) karena tryContinue dipanggil PERTAMA.
     * Penjaga dihitung DI LUAR cabang (bukan di dalamnya): S5A-02
     * memindai 1200 karakter pertama cabang ini untuk
     * persistActiveDraft — penjaga di dalam cabang mendorong panggilan
     * itu keluar jendela pindai. Perhitungan di luar cabang murni
     * membaca singleton (tanpa efek samping) sehingga aman dijalankan
     * tiap submit. */
    const foreignProjectCtx = isProjectContextForeign(getProjectContextState(), effProject?.id);
    /* Cacat A1 (2026-12-02) — target revisi adalah draft milik
     * PERCAKAPAN INI (terakhir dibuat/ditampilkan di sini), bukan
     * slot draft-aktif global yang bisa berisi draft percakapan
     * lain (bukti live: revisi villa menargetkan "Rumah Type 36"
     * dari percakapan sebelumnya). Tanpa draft di percakapan ini
     * revisi jujur meminta basis — tidak pernah memakai draft
     * percakapan lain diam-diam. (Dideklarasikan di sini sejak
     * Fix29-A5 agar kelanjutan komposisi pasca-draft dapat
     * memakainya sebelum blok repeat/Gate 3.) */
    const convDraft = !forcedAi
      ? getConversationDraft(convIdRef.current, effProject?.id ?? null)
      : null;
    if (!forcedAi && awaitingConcept) {
      // F-ISO-5 Tier 1 (lihat komentar di atas) + B-gap-3: konteks
      // universal tanpa cap (global) asing begitu proyek aktif ada —
      // isUniversalContextForeign menegakkannya; projectId eksplisit
      // (null = global) diteruskan ke kedua tryContinue agar pertahanan
      // dalam registry ikut menolak lanjutan lintas-scope.
      const liveIntake = getUniversalContextState();
      const foreignIntake = isUniversalContextForeign(liveIntake, effProject?.id);
      const ctxRes = (foreignProjectCtx ? null : tryContinueProjectContext(msg, effProject?.id ?? null)) ?? (foreignIntake ? null : tryContinueUniversalContext(msg, effProject?.id ?? null, convIdRef.current));
      if (ctxRes) {
        const acts = ctxRes.actions && ctxRes.actions.length > 0 ? ctxRes.actions : undefined;
        if (!scheduleComposedReply(ctxRes)) await postAssistant(ctxRes.message, acts, ctxRes.questionnaire);
        // GATE 1 (5A) — titik commit draft: generate via afirmasi di
        // cabang ini membangun draft di registry; tanpa autosave di sini
        // draft hanya hidup in-memory dan hilang saat reload (cabang
        // subtipe/material di bawah sudah memanggilnya — cabang ini
        // yang tertinggal). Idempoten di lapisan persistensi.
        persistActiveDraft('autosave');
        setAwaitingConcept(ctxRes.awaitProjectConcept === true);
        setBusy(false);
        return;
      }
      setAwaitingConcept(false);
    }
    /* ---- Fix29-A5: kelanjutan komposisi SESUDAH draft tersusun ----
     * Kegagalan live Push #29: sesudah draft komposisi berangka v1
     * tersusun, awaitingConcept mati sehingga giliran spek/afirmasi
     * berikutnya ("6 x 13,5", "tinggi 3,5", "langsung susun", "pilih
     * yang cocok aja") tidak pernah mencapai revisi komposisi
     * deterministik — berputar di klarifikasi LLM/intake baru.
     * tryComposedDraftContinuation mengeksekusi giliran itu sebagai
     * revisi draft komposisi percakapan ini (default berlabel untuk
     * slot terbuka); null bila intake aktif (intake memiliki
     * giliran), draft bukan komposisi, atau teks bukan sinyal spek
     * (pertanyaan budget dijaga di dalam registry → jalur advisory).
     * Urutan: sesudah intake, sebelum advisory-follow-up/repeat/
     * Gate 3 — draft komposisi adalah milik jalur ini. */
    if (!forcedAi) {
      const composedRes = tryComposedDraftContinuation(
        msg,
        effProject?.id ?? null,
        convIdRef.current,
        convDraft?.kind === 'universal' ? convDraft.draft : undefined,
      );
      if (composedRes) {
        const acts = composedRes.actions && composedRes.actions.length > 0 ? composedRes.actions : undefined;
        if (!scheduleComposedReply(composedRes)) await postAssistant(composedRes.message, acts, composedRes.questionnaire);
        persistActiveDraft('autosave');
        setAwaitingConcept(composedRes.awaitProjectConcept === true);
        setBusy(false);
        return;
      }
    }
    /* ---- Follow-up advisory budget (2026-11-28, Option B) ----
     * Selama konteks advisory aktif, revisi budget/lantai ("jika saya
     * ada 200jt?", "jika 2 lantai?") adalah pertanyaan advisory
     * lanjutan, BUKAN jawaban kebutuhan — kedua blok refinement di
     * bawah tidak boleh menelannya. (hasActiveRabNeeds true karena
     * case advisory sendiri menyimpan setLastRabNeeds — tanpa gate
     * ini, "jika 2 lantai?" ditelan continueRabNeeds dan berakhir
     * meminta luas tanah.) Gate ini murni boolean; eksekusinya tetap
     * lewat routeIntent → RAB_BUDGET_ADVISORY di bawah. */
    const isAdvisoryFollowUp = !forcedAi &&
      detectBudgetAdvisoryFollowUp(msg, getLastBudgetAdvisoryContext(effProject?.id ?? null, convIdRef.current)) != null;
    /* ---- Repeat deterministik "ulang" (2026-12-02, keputusan owner) ----
     * Pengulangan murni ("ulang", "iya generate lagi", "repeat") adalah
     * perintah regenerasi, BUKAN revisi dan BUKAN jawaban kebutuhan:
     * tanpa jalur ini ia jatuh ke LLM yang mengarang menu klarifikasi
     * (bug live 2026-11-27). Regenerasi dikerjakan mesin dari basis
     * tersimpan (repeatLastRab); presentasi tetap disusun AI dari data
     * hasil regenerasi. Pengulangan DENGAN perubahan per item adalah
     * revisi draft; perubahan spek (lantai/luas/kamar) tetap milik
     * jalur kebutuhan di bawah. Finalisasi/afirmasi tunggal tidak
     * pernah tertangkap detektor (tanpa inti pengulangan). */
    const repeatClass = !forcedAi ? classifyRepeatRequest(msg) : null;
    // convDraft dideklarasikan di atas (sebelum cabang awaitingConcept).
    if (repeatClass === 'pure') {
      try {
        const res = repeatLastRab(msg, effProject?.id ?? null, convIdRef.current);
        const acts = res.actions && res.actions.length > 0 ? res.actions : undefined;
        if (!scheduleComposedReply(res)) await postAssistant(res.message, acts);
        // Draft hasil pengulangan ditampilkan di percakapan ini —
        // catat draft yang BENAR-BENAR disajikan repeat (repeatDraftRef)
        // sebagai milik percakapan ini untuk revisi berikutnya. Slot
        // global tidak ditebak: ia bisa berisi draft percakapan lain
        // (pengulangan universal / tanpa basis tidak mencatat apa pun).
        if (res.repeatDraftRef && convIdRef.current) {
          recordConversationDraft(convIdRef.current, res.repeatDraftRef, effProject?.id ?? null);
          slotFingerprintsRef.current = currentSlotFingerprints(effProject?.id ?? null);
        }
        setAwaitingNeeds(res.awaitRabNeeds === true);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (
      repeatClass === 'with-change' &&
      convDraft?.kind === 'direct' &&
      shouldRouteRepeatWithChangeToRevision(msg)
    ) {
      try {
        scheduleDraftRevision(convDraft.draft, msg, detectChatLanguage(msg));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Pengulangan-dengan-perubahan atas draft universal percakapan
    // ini diteruskan ke blok revisi universal di bawah.
    /* ---- Revisi draft RAB chat yang dikerjakan AI (2026-11-29) ----
     * Pesan yang mengubah draft RAB aktif ("kolam renang jadi 40m2",
     * "ganti item yang super murah") BUKAN jawaban kebutuhan dan BUKAN
     * perintah baru: tanpa jalur ini ia ditelan continueRabNeeds (hanya
     * update state + ringkasan) dan model mengarang "saya cek dulu".
     * Revisi dikerjakan AI dari data draft (rencana perubahan JSON)
     * lalu diterapkan + dihitung ulang mesin secara deterministik
     * (chatDraftRevision.ts). Tanpa draft aktif, jawab jujur secara
     * lokal (tanpa LLM) — KECUALI bila sedang ada sesi kebutuhan aktif
     * (awaitingNeeds / hasActiveRabNeeds): jawaban berbentuk kebutuhan
     * ("tambah carport") adalah milik jalur kebutuhan, bukan revisi.
     * Finalisasi ("oke"/"itu aja") TIDAK PERNAH masuk sini
     * (looksLike/shouldRoute mengecualikannya) sehingga blok finalisasi
     * di bawah tetap menang. */
    // FIX37-7 (kegagalan live Push #37): pesan "belum ada draft"
    // hanya untuk revisi EKSPLISIT. Permintaan pembuatan estimasi
    // baru ("i want to make house type 36, make the estimate")
    // tanpa draft harus masuk jalur pembuatan draft/brief di bawah,
    // bukan dijawab sebagai revisi yang gagal.
    if (!forcedAi && looksLikeDraftRevisionRequest(msg) && hasExplicitRevisionMarker(msg) && !convDraft) {
      if (!awaitingNeeds && !hasActiveRabNeeds(effProject?.id ?? null, convIdRef.current)) {
        try {
          await postAssistant(draftRevisionNoDraftMessage(msg, detectChatLanguage(msg)));
        } finally {
          setBusy(false);
        }
        return;
      }
      // Sesi kebutuhan aktif + belum ada draft: biarkan blok
      // awaitingNeeds / refinement di bawah yang memiliki pesan ini.
    }
    if (
      !forcedAi &&
      convDraft?.kind === 'direct' &&
      shouldRouteToDraftRevision(msg, { hasActiveDraft: true })
    ) {
      try {
        scheduleDraftRevision(convDraft.draft, msg, detectChatLanguage(msg));
      } finally {
        setBusy(false);
      }
      return;
    }
    /* ---- Chat-to-RAB Fase 2: jawaban atas "Lengkapi kebutuhan" ----
     * Bila chat sedang menunggu kelengkapan dan pesan ini berbentuk jawaban
     * (lantai/dimensi/kamar), gabungkan ke ringkasan — jangan lempar ke AI.
     * Scope eksplisit (null = global): tanpa ini, di chat global
     * projectId undefined lolos sebagai "tanpa filter" dan kebutuhan
     * proyek lain bisa terbaca (B-gap-3). */
    if (!forcedAi && !isAdvisoryFollowUp && awaitingNeeds) {
      setAwaitingNeeds(false);
      if (looksLikeNeedsAnswer(msg)) {
        try {
          const res = continueRabNeeds(msg, effProject?.id ?? null, convIdRef.current);
          const acts = res.actions && res.actions.length > 0 ? res.actions : undefined;
          if (!scheduleComposedReply(res)) await postAssistant(res.message, acts);
          // Fix46-A: flag tunggu hasil ini diteruskan — serah-terima
          // komposisi (awaitProjectConcept) dan kelanjutan kebutuhan
          // (awaitRabNeeds) tidak boleh yatim; tanpa ini giliran
          // berikutnya ("no 1 aja", "langsung susun") melewatkan
          // intake yang masih hidup dan jatuh ke LLM/template.
          setAwaitingConcept(res.awaitProjectConcept === true);
          setAwaitingNeeds(res.awaitRabNeeds === true);
        } finally {
          setBusy(false);
        }
        return;
      }
    }
    /* Cacat A1 + Sisa 1 (2026-12-02) — keadaan pratinjau Gate 3
     * dihitung SEKALI di sini (dipakai cabang Gate 3 di bawah):
     * pratinjau hanya bisa diputuskan dari percakapan pemiliknya.
     * Bila pratinjau menunggu di percakapan ini dan pesan ini
     * afirmasi konfirmasinya ("ya"/"itu aja"/…), afirmasi itu
     * menjawab pratinjau — BUKAN finalisasi kebutuhan — sehingga
     * blok finalisasi di bawah dilewati dan cabang Gate 3 yang
     * mengaktifkan (origin 'ui' lewat runRevisionActivation).
     * Tanpa pratinjau menunggu, perilaku finalisasi persis lama. */
    const pendingOwnedHere =
      pendingRevisionRef.current != null &&
      (pendingRevisionConversationRef.current == null ||
        pendingRevisionConversationRef.current === convIdRef.current);
    const revisionPreviewAffirmation =
      pendingOwnedHere &&
      (isAffirmativeConfirmation(msg) || isRevisionPreviewAffirmation(msg));
    /* ---- Finalisasi & refinement sesi kebutuhan (perbaikan overhaul
     * 2026-11-06): selama sesi kebutuhan RAB aktif, frasa penutup
     * ("itu aja") menyusun draft nyata dan jawaban berbentuk kebutuhan
     * digabung ke state — keduanya TIDAK bocor ke pipeline LLM hanya
     * karena flag awaitingNeeds (yang kini juga disetel ringkasan
     * pertama) sedang tidak aktif. Perintah baru berbentuk perintah
     * tidak tertangkap looksLikeNeedsAnswer dan diproses normal. */
    if (!forcedAi && !isAdvisoryFollowUp && !revisionPreviewAffirmation && hasActiveRabNeeds(effProject?.id ?? null, convIdRef.current)) {
      const fin = continueRabFinalize(msg, effProject?.id ?? null, convIdRef.current);
      if (fin) {
        try {
          const acts = fin.actions && fin.actions.length > 0 ? fin.actions : undefined;
          if (!scheduleComposedReply(fin)) await postAssistant(fin.message, acts);
          if (fin.awaitRabNeeds) setAwaitingNeeds(true);
          // Fix46-A: finalisasi yang diserahkan ke komposisi
          // universal membuka intake — flag diteruskan seperti
          // cabang refinement di bawah.
          setAwaitingConcept(fin.awaitProjectConcept === true);
        } finally {
          setBusy(false);
        }
        return;
      }
      if (!awaitingNeeds && looksLikeNeedsAnswer(msg)) {
        try {
          const res = continueRabNeeds(msg, effProject?.id ?? null, convIdRef.current);
          const acts = res.actions && res.actions.length > 0 ? res.actions : undefined;
          if (!scheduleComposedReply(res)) await postAssistant(res.message, acts);
          if (res.awaitRabNeeds) setAwaitingNeeds(true);
          // Fix46-A: serah-terima komposisi dari refinement membuka
          // intake universal — flag-nya diteruskan agar giliran
          // berikutnya masuk kelanjutan intake (bukan LLM/template).
          setAwaitingConcept(res.awaitProjectConcept === true);
        } finally {
          setBusy(false);
        }
        return;
      }
    }
    /* ---- Klarifikasi topik (2026-10-23): query lanjutan kartu klarifikasi ----
     * Selama mode klarifikasi aktif, pesan diperlakukan sebagai QUERY untuk
     * mode itu (nama pekerjaan / material / template) dan dijawab lokal
     * lewat CLARIFY_QUERY — BUKAN perintah baru dan BUKAN dilempar ke LLM.
     * Pengecualian: pesan yang router kenali sebagai perintah lokal SPESIFIK
     * (intent lokal selain UNKNOWN dan CLARIFY_TOPIC) menggugurkan mode
     * klarifikasi dan diproses normal di bawah. */
    if (!forcedAi && awaitingClarify) {
      const routedClarify = routeIntent(msg, getLastBudgetAdvisoryContext(effProject?.id ?? null, convIdRef.current));
      // Perintah navigasi asli (Command Router) juga menggugurkan mode
      // klarifikasi — kalau tidak, perintah target baru ditelan sebagai
      // CLARIFY_QUERY karena routeIntent mengembalikan UNKNOWN untuknya.
      if (navHit || (routedClarify.localOnly && routedClarify.intent !== 'UNKNOWN' && routedClarify.intent !== 'CLARIFY_TOPIC')) {
        setAwaitingClarify(null);
      } else {
        try {
          const res = executeIntent('CLARIFY_QUERY', msg, {
            navigate: (menu: string) => navigateChat(menu),
            rawText: msg,
            currentMenu,
            conversationId: convIdRef.current,
            activeProject: effProject,
            projects,
            projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
            projectItems: projectSnapshot?.items ?? null,
            clarifyMode: awaitingClarify,
          });
          const acts = res.actions && res.actions.length > 0 ? res.actions : undefined;
          await postAssistant(res.message, acts);
          setAwaitingClarify(res.awaitClarify ?? null);
        } finally {
          setBusy(false);
        }
        return;
      }
    }
    /* ---- Command Router (Fase 3/5): navigasi deterministik ----
     * Berjalan SETELAH waiting-state (pilihan/subtipe/needs/klarifikasi) dan
     * SEBELUM Phase-1 routeIntent, agar slash baru tidak ditelan klarifikasi
     * "perintah tidak dikenal". (Directive P1 §4.1: hanya perintah slash
     * yang sampai ke sini sebagai navHit — sinonim bahasa alami kini
     * diteruskan ke AI.)
     * Direct = navigasi LANGSUNG tanpa konfirmasi kedua (perintah slash
     * eksplisit — directive P1 §4.1: bahasa alami tidak lagi direct);
     * suggest/ambiguous = pesan + chip saja, tanpa pindah halaman. Pesan asisten dipersistenkan supaya terlihat di
     * riwayat saat pengguna kembali ke chat.
     * (W-A-04, directive P1 §4.1: pesan slash eksplisit tetap dieksekusi
     * di sini meski forcedAi aktif — carve-out yang sama dengan navEarly
     * di atas. Tanpa pengecualian ini, navHit slash di Full AI dihitung
     * tapi tidak pernah dieksekusi.) */
    if ((!forcedAi || isSlashMessage) && navHit) {
      try {
        if (navHit.mode === 'direct') {
          const navText = `Membuka ${navHit.entry.label}…`;
          // Reveal per kata (owner 2026-11-28): konfirmasi navigasi
          // juga lewat beginStreamingReveal (pesan 2–3 kata → reveal
          // ~2 langkah). Navigasi langsung sesudahnya tetap jalan.
          beginStreamingReveal({ role: 'assistant', content: navText, ts: Date.now() });
          persistMessage('assistant', navText);
          // F-06: perintah AHSP dengan kata kunci sisa → katalog sudah
          // terfilter (?q=) lewat parameter URL F-05, bukan katalog default.
          if (navHit.entry.id === 'ahsp' && navHit.ahspQuery) {
            navigateTo(`${paths.ahsp()}?q=${encodeURIComponent(navHit.ahspQuery)}`);
          } else {
            navigateNavEntry(navHit.entry);
          }
        } else {
          const acts: ChatActionButton[] = navHit.candidates.map((c) => ({
            label: `Buka ${c.label}`,
            action: { kind: 'nav-entry', entryId: c.id },
          }));
          // Reveal per kata (owner 2026-11-28): saran navigasi juga
          // lewat beginStreamingReveal; chip aksi tampil sesudah
          // reveal selesai (menempel di entry yang sama).
          beginStreamingReveal({ role: 'assistant', content: navHit.message, ts: Date.now(), actions: acts });
          persistMessage('assistant', navHit.message);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    /* ---- GATE 3 (5C) — riwayat & perbandingan versi (perintah teks) ----
     * Lokal penuh, tanpa AI/kredit. Ditempatkan SEBELUM cabang revisi
     * karena "bandingkan versi …" bukan revisi (tidak mengubah draft). */
    if (!forcedAi && effProject) {
      const compareM = msg.match(/bandingkan versi\s*(\d+)\s*(?:dan|dengan|vs\.?|sama)\s*(?:versi\s*)?(\d+)/i);
      if (compareM) {
        await postAssistant(compareStoredVersions(effProject.id, Number(compareM[1]), Number(compareM[2])));
        setBusy(false);
        return;
      }
      if (/^\s*(riwayat versi|lihat riwayat|riwayat revisi)\s*[?.!]*\s*$/i.test(msg)) {
        await postAssistant(formatVersionHistoryMessage(effProject.id));
        setBusy(false);
        return;
      }
    }
    /* ---- GATE 4 (5D) — revisi spek DED (pratinjau + konfirmasi) ----
     * Perintah deterministik: "ubah panjang DED jadi 12 m" /
     * "panjang DED seharusnya 12 m". Ditempatkan SEBELUM cabang revisi
     * Gate 3 karena pola ini juga cocok dengan
     * looksLikeUniversalRevision — revisi spek DED BUKAN revisi draft
     * (nilai DED asli tetap tersimpan; yang berubah adalah jawaban
     * user yang menimpa spek DED). Pratinjau disimpan di
     * pendingDedSpecRevisionsRef (memori sesi saja); konfirmasi lewat
     * tombol ded-spec-confirm/reject. Tanpa DED terlampir / tanpa spek
     * DED untuk kunci itu: dijawab jujur, tidak ada yang berubah. */
    if (!forcedAi && effProject) {
      const dedRev = parseDedSpecRevisionCommand(msg);
      if (dedRev) {
        const liveCtx = getUniversalContextState();
        const att = loadDedAttachment(effProject.id);
        const dedSpecs = (liveCtx?.dedSpecs?.length ?? 0) > 0
          ? liveCtx!.dedSpecs
          : att
            ? sanitizeDedSpecs(dedSpecsFromAttachment(att).specs)
            : [];
        const built = buildDedSpecRevisionPreview(dedSpecs, dedRev.key, dedRev.value);
        if (!built.ok || !built.preview) {
          await postAssistant(built.message);
          setBusy(false);
          return;
        }
        pendingDedSpecRevisionsRef.current.set(built.preview.id, built.preview);
        await postAssistant(formatDedSpecRevisionPreviewMessage(built.preview), [
          { label: 'Konfirmasi revisi spek DED', action: { kind: 'ded-spec-confirm', previewId: built.preview.id } },
          { label: 'Batalkan revisi spek DED', action: { kind: 'ded-spec-reject', previewId: built.preview.id } },
        ]);
        setBusy(false);
        return;
      }
    }
    /* ---- GATE 3 (5C) — konfirmasi / batal pratinjau revisi yang menunggu ----
     * Afirmasi singkat ("ya", "aktifkan") dan afirmasi penutup owner
     * ("itu aja", "oke", "sudah cukup", … — Sisa 1: frasa penutup itu
     * sebelumnya tidak dikenali di sini sehingga pratinjau tak pernah
     * teraktivasi lewat teks) = konfirmasi eksplisit aktivasi;
     * penolakan singkat ("tidak", "batal") = buang pratinjau. Pesan lain
     * saat pratinjau menunggu DITANGANI cabang revisi di bawah (ditolak
     * jujur — putuskan dulu pratinjau yang menunggu). Aktivasi lewat
     * afirmasi ini ber-origin 'ui' HANYA karena keadaan pratinjau
     * menunggu di percakapan ini (pendingOwnedHere, dihitung di atas
     * blok finalisasi) — runRevisionActivation menegakkannya lagi dari
     * ref sebelum menulis. */
    if (!forcedAi && pendingRevisionRef.current && pendingOwnedHere) {
      const pending = pendingRevisionRef.current;
      if (isAffirmativeConfirmation(msg) || isRevisionPreviewAffirmation(msg)) {
        const res = runRevisionActivation(pending);
        await postAssistant(res.message, res.actions);
        setBusy(false);
        return;
      }
      if (isNegativeConfirmation(msg)) {
        pendingRevisionRef.current = null;
        pendingRevisionConversationRef.current = null;
        await postAssistant(
          `Revisi dibatalkan — versi aktif tetap versi ${pending.baseVersion}, tidak berubah. Pratinjau dibuang.`,
        );
        setBusy(false);
        return;
      }
    }
    /* ---- Revisi draft universal (2026-10-26; GATE 3 / 5C 2026-11-12) ----
     * Bila draft universal aktif dan pesan ini perintah revisi (bukan
     * permintaan RAB baru / navigasi), buat PRATINJAU revisi lokal tanpa
     * AI dan tanpa kredit — revisi TIDAK langsung diterapkan. Draft aktif
     * tidak berubah sampai pengguna mengaktifkan pratinjau secara
     * eksplisit (tombol "Aktifkan revisi" / teks "ya"). Revisi yang
     * tidak dikenali jatuh ke routing normal di bawah (tidak ditelan).
     * Revisi baru saat satu pratinjau menunggu DITOLAK jujur (putuskan
     * dulu) — pratinjau tidak pernah ditimpa diam-diam. */
    if (
      !forcedAi &&
      convDraft?.kind === 'universal' &&
      (looksLikeUniversalRevision(msg) || looksLikeDraftRevisionRequest(msg))
    ) {
      // Cacat A1: target = draft universal PERCAKAPAN INI.
      const draftRev = convDraft.draft;
      if (pendingRevisionRef.current && pendingOwnedHere) {
        const p = pendingRevisionRef.current;
        await postAssistant(
          `Masih ada pratinjau revisi yang menunggu konfirmasi (versi ${p.baseVersion} → ${p.targetVersion}: ${p.changes.join('; ')}). ` +
            `Aktifkan atau batalkan dulu sebelum meminta revisi baru — pratinjau tidak ditimpa diam-diam.`,
          [
            { label: `Aktifkan revisi (versi ${p.targetVersion})`, action: { kind: 'revision-confirm' } },
            { label: 'Batalkan revisi', action: { kind: 'revision-cancel' } },
          ],
        );
        setBusy(false);
        return;
      }
      /* Cacat A2 (2026-12-02): revisi majemuk / mutu beton tidak
       * dikenal mesin deterministik (atau klausa lain akan ditelan
       * cabang ukuran tunggalnya) — rencana AI menyusun perubahan
       * dari data draft, engine menerapkannya menjadi kandidat
       * Gate 3. Revisi tunggal yang dikenal mesin tetap jalur
       * deterministik (pratinjau lokal tanpa kredit). */
      if (universalRevisionNeedsPlan(msg)) {
        try {
          scheduleUniversalDraftRevision(draftRev, msg, detectChatLanguage(msg));
        } finally {
          setBusy(false);
        }
        return;
      }
      const outcome = buildRevisionPreview(draftRev, msg, effProject?.id ?? null);
      if (outcome.kind === 'unrecognized') {
        // Mesin deterministik tidak mengenali revisi ini — rencana
        // AI mencobanya dari data draft (bukan jatuh ke LLM umum
        // tanpa data draft, bukan penolakan total).
        try {
          scheduleUniversalDraftRevision(draftRev, msg, detectChatLanguage(msg));
        } finally {
          setBusy(false);
        }
        return;
      } else if (outcome.kind === 'clarification' || outcome.kind === 'rejected') {
        await postAssistant(outcome.message);
        setBusy(false);
        return;
      } else {
        pendingRevisionRef.current = outcome.preview;
        pendingRevisionConversationRef.current = convIdRef.current;
        await postAssistant(formatRevisionPreviewMessage(outcome.preview), [
          { label: `Aktifkan revisi (versi ${outcome.preview.targetVersion})`, action: { kind: 'revision-confirm' } },
          { label: 'Batalkan revisi', action: { kind: 'revision-cancel' } },
          { label: 'Riwayat versi', action: { kind: 'revision-history', projectId: outcome.preview.projectId ?? undefined } },
        ]);
        setBusy(false);
        return;
      }
    }
    /* ---- Phase 1: local intent router runs BEFORE any AI provider call ---- */
    // Fix30-B2: konteks advisory milik (proyek, percakapan) ini
    // diteruskan agar follow-up advisory di chat proyek merute ke
    // RAB_BUDGET_ADVISORY — routeIntent tanpa konteks hanya melihat
    // konteks global dan follow-up ber-proyek jatuh ke LLM.
    const routed = routeIntent(msg, getLastBudgetAdvisoryContext(effProject?.id ?? null, convIdRef.current));
    if (!forcedAi && routed.localOnly && routed.intent !== 'UNKNOWN') {
      try {
        const ctx: ChatActionContext = {
          navigate: (menu: string) => navigateChat(menu),
          rawText: msg,
          currentMenu,
          conversationId: convIdRef.current,
          activeProject: effProject,
          projects,
          // FASE 5A/5B: use the deterministic direct total from the live RAB snapshot
          // (same source as get_project_total tool), not the stored grand total.
          projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
          projectItems: projectSnapshot?.items ?? null,
          projectCostBreakdown: projectSnapshot?.costBreakdown
            ? {
                grandTotal: projectSnapshot.costBreakdown.grandTotal,
                overheadPercent: projectSnapshot.costBreakdown.overheadPercent,
                profitPercent: projectSnapshot.costBreakdown.profitPercent,
                taxPercent: projectSnapshot.costBreakdown.taxPercent,
              }
            : null,
          // Rename proyek (2026-11-17): callback tulis untuk intent
          // RENAME_PROJECT — updateProject milik aplikasi (merge nama).
          // Mengembalikan false bila id tidak ada di daftar konteks
          // (fail-closed: registry menjawab jujur "belum berubah").
          renameProject: (projectId: string, newName: string) => {
            if (!contextProjects.some((p) => p.id === projectId)) return false;
            updateProject(projectId, { name: newName });
            return true;
          },
          // Perintah proyek (2026-11-17, kelompok 1): callback tulis
          // untuk CREATE/DELETE/ARCHIVE/DUPLICATE_PROJECT.
          createProject: (name: string) => {
            const p = createProject({ name, status: 'draft' });
            // Fix45: proyek baru menjadi aktif → efek muat-percakapan
            // membuka percakapan proyek baru; tanpa migrasi B5-3
            // tampilan chat ter-reset dan riwayat percakapan ini
            // hilang dari layar. Pasang migrasi seperti ensurer agar
            // pesan percakapan ini ikut ke proyek barunya.
            if (convIdRef.current) {
              pendingConversationMigrationRef.current = {
                fromProjectId: storeProjectIdRef.current,
                fromConversationId: convIdRef.current,
                toProjectId: p.id,
              };
            }
            return { id: p.id, name: p.name };
          },
          deleteProject: (projectId: string) => {
            if (!contextProjects.some((p) => p.id === projectId)) return false;
            deleteProject(projectId);
            return true;
          },
          archiveProject: (projectId: string) => {
            // Literal TERVERIFIKASI dari CompletedProjectsView.tsx:70-76.
            if (!contextProjects.some((p) => p.id === projectId)) return false;
            updateProject(projectId, { status: 'archived', isArchived: true, archivedAt: new Date().toISOString() });
            return true;
          },
          duplicateProject: (projectId: string) => {
            // Pola handleDuplicateDraft, DraftProjectsView.tsx:86-99.
            const src = contextProjects.find((p) => p.id === projectId);
            if (!src) return null;
            const copy = createProject({
              name: src.name + t('proj.draft.dup_suffix'),
              clientName: src.clientName || src.client,
              location: src.location,
              buildingType: src.buildingType,
              status: 'draft',
              totalRab: src.totalRab,
              costSummary: src.costSummary,
              sections: src.sections,
            });
            duplicateProjectData(src.id, copy.id);
            return { id: copy.id, name: copy.name };
          },
          // Perintah QTO (2026-11-17, kelompok 2). Kedua fungsi konteks
          // MELEMPAR bila tanpa proyek aktif / item tak ditemukan —
          // tangkap menjadi null/false agar handler menjawab jujur.
          createQtoItem: (input) => {
            try {
              const created = createManualQtoItem(input);
              return { id: created.id, kode: created.kode };
            } catch {
              return null;
            }
          },
          listQtoItems: () => projectQtoItems.map((q) => ({
            id: q.id, uraian: q.uraian, quantity: q.quantity, unit: q.unit,
            kode: q.kode, unitPrice: q.unitPrice ?? null, priceUnit: q.priceUnit,
          })),
          syncQtoItem: (qtoItemId: string) => {
            try {
              syncQtoToRabSpreadsheet(qtoItemId);
              return true;
            } catch {
              return false;
            }
          },
          // Gerbang paket DED & AI Document (2026-11-17, kelompok 3):
          // gerbang yang sama dengan DedAiInputView / DocAnalyzer.
          dedAiAvailable: planAllowsAiFeature(balance.plan, 'ded-ai'),
          dedAiLockedMessage: aiFeatureLockedMessage(balance.plan, 'ded-ai'),
          // A1 (2026-12-03): AI Document mengikuti gerbang efektif —
          // aktif di mode demo showcase (kredit simulasi), akun nyata
          // tetap mengikuti matriks paket.
          docAiAvailable: resolveAiFeatureGate(balance.plan, 'ai-document', source).allowed,
          docAiLockedMessage: resolveAiFeatureGate(balance.plan, 'ai-document', source).lockedMessage ?? '',
          requestDocSummary: (docId, fileName) => {
            // Ringkasan headless (async): handler sudah menjawab
            // "memproses…", hasil diposting sebagai pesan chat di sini.
            // Pola consume + flag partial/truncated meniru DocAnalyzer.
            // S3-C (F1): tangkap scope SAAT handler dipanggil — ringkasan
            // diposting sesudah await; tanpa tangkapan ia mendarat di
            // percakapan yang sedang tampil saat resolve (W18).
            const scopeAtRequest = convIdRef.current
              ? { conversationId: convIdRef.current, projectId: storeProjectIdRef.current }
              : null;
            void (async () => {
              // Pacing (2026-11-28): ringkasan dokumen diposting sebagai
              // balasan asisten lewat gerbang minimum-display, bukan instan.
              const post = (text: string) => {
                void postLocalAssistantPaced(text, { scope: scopeAtRequest, kind: 'local' });
              };
              if (!resolveAiFeatureGate(balance.plan, 'ai-document', source).allowed) { post(aiFeatureLockedMessage(balance.plan, 'ai-document')); return; }
              const doc = getDocFromLibrary(docId);
              if (!doc) { post(`Dokumen "${fileName}" sudah tidak ada di library AI Document.`); return; }
              try {
                const res = await dokumenAiService.chat({ documentText: doc.text, fileName: doc.fileName, mode: 'SUMMARY' });
                if (!res.success) { post(`Ringkasan "${fileName}" gagal (${res.errorCode ?? 'ERROR'}): ${res.message ?? 'coba lagi lewat AI Document.'}`); return; }
                consume('ai-document', tariffFor('ai-document/simple').max, `AI Document (summary): ${fileName.slice(0, 50)}`);
                let out = `Ringkasan "${fileName}":\n\n${res.reply ?? ''}`;
                if (res.partial) out += '\n\n(Catatan: ringkasan ini hanya mencakup SEBAGIAN dokumen.)';
                if (res.truncated) out += '\n\n(Catatan: sebagian teks dokumen dipotong karena batas.)';
                post(out);
              } catch (err) { post(`Ringkasan "${fileName}" gagal: ${err instanceof Error ? err.message : 'kesalahan tak dikenal'}. Coba lagi lewat AI Document.`); }
            })();
          },
          // Ekspor, revisi & kredit (2026-11-17, kelompok 4).
          creditBalance: balance.total,
          creditSource: source,
          exportProject: (format) => {
            // Pola handleExportExcel/handleExportPdf (RabEstimasiView /
            // LaporanView): company dari branding workspace + identitas
            // jujur. Kedua exporter memicu unduhan sendiri (Excel: saveAs
            // di engine; PDF: doc.save) — tidak ada kode anchor di sini.
            // Gagal async dilaporkan sebagai pesan chat (handler sudah
            // menjawab "sedang disiapkan").
            const project = contextProjects.find((p) => p.id === effProject?.id);
            if (!project) return;
            // S3-C (F1): tangkap scope SAAT handler dipanggil — pesan
            // gagal ekspor diposting sesudah await (W19, mekanisme
            // yang sama dengan W18 di atas).
            const scopeAtRequest = convIdRef.current
              ? { conversationId: convIdRef.current, projectId: storeProjectIdRef.current }
              : null;
            void (async () => {
              try {
                const branding = await brandingClient.getBranding('ws-default-ezrab');
                const honestCompany = resolveHonestCompany({
                  name: branding.companyName, address: branding.address, phone: branding.phone,
                  email: branding.email, website: branding.website, taxNumber: branding.taxNumber,
                  directorName: branding.directorName, leadEstimatorName: branding.leadEstimatorName,
                });
                const company: Company = {
                  id: 'comp-1', name: honestCompany.name, address: honestCompany.address,
                  phone: honestCompany.phone, email: honestCompany.email, website: honestCompany.website,
                  taxNumber: honestCompany.taxNumber, directorName: honestCompany.directorName,
                  leadEstimatorName: honestCompany.leadEstimatorName, logo: branding.logoUrl || '',
                  defaultOverheadPercent: 5, defaultProfitPercent: 5,
                  defaultContingencyPercent: 0, defaultTaxPercent: 11,
                };
                // D-11 (audit full 2026-12-02): lampirkan tugas jadwal
                // turunan agar lembar Jadwal/Kurva S ekspor terisi —
                // sebelumnya proyek mentah diteruskan tanpa scheduleTasks.
                // Tugas konteks hanya milik proyek aktif; proyek ekspor
                // yang berbeda tidak menerima tugas proyek lain.
                const exportProj: any =
                  currentProject && project.id === currentProject.id
                    ? {
                        ...project,
                        rabItems: projectRabItems,
                        scheduleTasks: UnifiedProjectEngine.recalculateScheduleAndKurvaS(
                          projectRabItems,
                          projectScheduleTasks,
                          12,
                          project.startDate,
                          project.targetDate
                        ).tasks,
                      }
                    : project;
                if (format === 'pdf') await exportProjectToPDF(exportProj, company, { subscriptionPlan: branding.subscriptionPlan });
                else await exportProjectToExcel(exportProj, company);
              } catch (err) {
                const msg = `Gagal mengekspor ${format === 'pdf' ? 'PDF' : 'Excel'}: ${err instanceof Error ? err.message : 'kesalahan tidak dikenal'}. Coba lagi lewat menu Laporan.`;
                void postLocalAssistantPaced(msg, { scope: scopeAtRequest, kind: 'local' });
              }
            })();
          },
          createRevision: (label) => {
            // Konvensi label UI: EstimateVersionAndScenarioModal.tsx:161
            // (label.trim() || nextVersionNumber(versions)).
            const pid = effProject?.id;
            if (!pid) return null;
            const versions = estimateVersions.filter((v) => v.projectId === pid);
            const finalLabel = (label ?? '').trim() || nextVersionNumber(versions);
            const created = createEstimateVersion(
              finalLabel,
              (label ?? '').trim() ? finalLabel : 'Revisi dibuat dari Chat AI',
              'Dibuat dari Chat AI',
              pid,
            );
            return { versionNumber: created.versionNumber, label: created.label };
          },
          topUpCredits: (itemId) => {
            // Saldo baru dihitung deterministik (mock menambah persis
            // offer.credits secara sinkron) karena state hook belum
            // re-render di tick yang sama.
            const before = balance.total;
            const res = topUp(itemId);
            if (res.status !== 'simulated' && res.status !== 'completed') {
              return { ok: false, addedCredits: 0, newBalance: null,
                reason: balance.plan === 'free' ? 'Paket Free tidak bisa top-up'
                  : source !== 'simulation' ? 'Top-up simulasi hanya tersedia dalam mode simulasi'
                  : 'Paket top-up tidak dikenal' };
            }
            return { ok: true, addedCredits: res.totalCredits, newBalance: before + res.totalCredits };
          },
          // Pengaturan proyek (2026-11-17, kelompok 5): partial update —
          // patch HANYA berisi field yang disebut perintah (jangan pernah
          // menulis field lain — aturan 0 vs belum-diatur).
          updateProjectSettings: (projectId: string, patch: ProjectSettingsPatch) => {
            if (!contextProjects.some((p) => p.id === projectId)) return false;
            updateProject(projectId, patch as any); // cast: pphPercent/pphEnabled tak terdeklarasi di Project
            refreshProjectTotals(projectId);
            return true;
          },
          // Workstream B1 (2026-11-19, P2/P6/§K): transfer draft,
          // override harga proyek, ganti paket simulasi.
          requestDraftTransferPreview: () => {
            // Alur yang SAMA seperti tombol Push (pratinjau + tombol
            // Konfirmasi Transfer + pengikatan approval) — tanpa draft
            // aktif, kembalikan false agar handler menjawab jujur
            // (pratinjau sendiri tidak dipanggil: pesannya duplikat).
            if (!getLastUniversalDraft(effProject?.id)) return false;
            pushUniversalToSpreadsheetPreview();
            return true;
          },
          setProjectPriceOverride: applyProjectPriceOverride,
          creditPlan: balance.plan,
          changeCreditPlan: (plan) => {
            // setPlan hook no-op di luar mode simulasi — laporkan jujur
            // (paket akun nyata tidak diganti lewat chat). Saldo baru
            // dihitung deterministik (mockSetPlan mengatur ulang saldo
            // ke jatah paket baru + menghapus top-up/bonus simulasi)
            // karena state hook belum re-render di tick yang sama.
            if (source !== 'simulation') {
              return {
                ok: false, plan: null, newBalance: null,
                reason: source === 'server'
                  ? 'paket akun nyata tidak diganti lewat simulasi chat'
                  : 'saldo kredit belum terhubung',
              };
            }
            setPlan(plan);
            return { ok: true, plan, newBalance: plan === 'free' ? FREE_INITIAL_CREDITS : PLAN_CREDITS[plan] };
          },
        };
        let reply: string;
        if (routed.intent === 'GREETING') reply = localGreeting();
        else if (routed.intent === 'HELP') reply = HELP_TEXT;
        else if (routed.intent === 'SEARCH_AHSP' && routed.needsClarification) {
          // "carikan ahsp yang cocok" tanpa kata kunci: "yang cocok"
          // merujuk pada topik yang sedang dibahas — coba ambil dari
          // pesan pengguna sebelumnya; bila tidak ada yang relevan,
          // jatuh ke prompt klarifikasi biasa (temuan live 2026-11-17).
          const prevUserText = findPrecedingUserText(messages, messages.length);
          const topic = resolveAhspTopicFromHistory(prevUserText ? [prevUserText] : []);
          reply = topic ? topic.message : (routed.clarificationPrompt ?? 'Mau cari AHSP apa?');
        }
        else if (routed.needsClarification && routed.clarificationPrompt) reply = routed.clarificationPrompt;
        else {
          // Mutasi deterministik (2026-11-17): case registry membaca
          // snapshot proyek aktif lewat getActiveProjectSnapshot() — sama
          // seperti tool propose_*; pasang di sekitar executeIntent lalu
          // bersihkan (pola yang sama dengan toolRegistry.executeTool).
          // Tanpa ini snapshot selalu null di Phase-1 dan semua mutasi
          // gagal-closed "tidak ada proyek aktif".
          if (projectSnapshot) setActiveProjectSnapshot(projectSnapshot);
          let res: ActionResult;
          try {
            res = executeIntent(routed.intent, routed.param, ctx);
          } finally {
            setActiveProjectSnapshot(null);
          }
          reply = res.message;
          if (res.awaitRabNeeds) setAwaitingNeeds(true);
          if (res.awaitRabChoice) setAwaitingChoice(true);
          if (res.awaitBudgetDecision) setAwaitingBudgetDecision(true);
          if (res.awaitRabSubtype) setAwaitingSubtype(true);
          if (res.awaitRabMaterial) setAwaitingMaterial(true);
          if (res.awaitProjectConcept) setAwaitingConcept(true);
          if (res.awaitClarify) setAwaitingClarify(res.awaitClarify);
          // Full AI prompt dari registry (2026-11-28, Option B —
          // advisory budget; 2026-11-29 digeneralisasi ke SEMUA hasil
          // registry yang membawa fullAiPrompt): prompt grounding
          // dikirim ke pipeline Chat AI, BUKAN ditempel sebagai
          // jawaban lokal — lewat helper bersama scheduleComposedReply
          // (payload sekali-pakai + resubmit satu tick + echo=false).
          if (scheduleComposedReply(res)) return;
          // Action buttons — attached to the assistant message
          const entryActions = res.actions && res.actions.length > 0 ? res.actions : undefined;
          const delivered = await postAssistant(reply, entryActions, res.questionnaire, res.planId);
          // Wizard/panel SETELAH respons terlihat (commit terpisah),
          // bukan seketika bersamaan dengan kirim — urutan Send →
          // Processing → AI Response → Action/Wizard. Bila pengiriman
          // dibatalkan/disalip, wizard tidak dibuka.
          if (delivered && (res.openGameSpace || res.openRabWizard || res.openDesignStudio)) {
            setTimeout(() => {
              if (res.openGameSpace) setGameSpaceOpen(true);
              if (res.openRabWizard) setRabWizardOpen(true);
              if (res.openDesignStudio) {
                if (res.designPrompt) setDesignPrompt(res.designPrompt);
                setDesignStudioOpen(true);
              }
            }, 0);
          }
          return;
        }
        await postAssistant(reply);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!forcedAi && routed.needsClarification && routed.clarificationPrompt) {
      await postAssistant(routed.clarificationPrompt!);
      setBusy(false);
      return;
    }
    // Lengkapi dengan Full AI (§5): trigger teks follow-up ("lengkapi
    // dengan full ai" / "isi semua harga") — SETELAH router lokal agar
    // request RAB baru tetap merute normal dulu. Hanya bila ada draft
    // parsial ber-budget yang bisa dilengkapi; tanpa draft yang bisa
    // dilengkapi, jatuh ke pipeline AI biasa (prompt "full ai" tanpa
    // draft bukan perintah completion).
    if (!forcedAi && BUDGET_FULL_AI_FOLLOWUP_RE.test(msg)) {
      const target = findCompletableBudgetDraft();
      if (target) {
        // Fast Track §7 — FULL_AI_COMPLETE (trigger teks): hanya Admin
        // (edit-estimate), gerbang yang sama dengan tombolnya.
        const fullAiCap = authorizePushMutation('FULL_AI_COMPLETE');
        if (!fullAiCap.ok) {
          await postAssistant(fullAiCap.message);
          setBusy(false);
          return;
        }
        const res = await executeBudgetFullAiRab(msg, {
          navigate: (menu: string) => navigateChat(menu),
          rawText: msg,
          currentMenu,
          conversationId: convIdRef.current,
          activeProject: effProject,
          projects,
          projectTotal,
          projectItems: projectSnapshot?.items ?? null,
        }, { target });
        await postAssistant(res.message, res.actions);
        persistActiveDraft('autosave');
        setBusy(false);
        return;
      }
    }
    // Titik ini = jalur pipeline AI: catat prompt terakhir untuk
    // tombol "Coba Lagi" (jawaban lokal registry tidak sampai ke sini).
    // Disimpan `content` (bukan `msg` mentah) supaya "Coba Lagi" ikut
    // mengirim ulang blok lampiran teks — tanpanya retry kehilangan konteks.
    lastAiPromptRef.current = content;
    // S3-C (S3): cap prompt dengan percakapan pemiliknya.
    lastAiPromptConversationIdRef.current = convIdRef.current;
    // Eksekusi persisten (lifecycle fix 2026-11-12): signal milik runtime
    // — navigasi tidak meng-abort fetch yang sedang berjalan; hasil yang
    // tiba sesudah navigasi tetap ditulis ke store dan terlihat saat kembali.
    const llmExec = ensureExec();
    try {
      // Provider berjalan PARALEL dengan timer minimum (dihitung sejak
      // kirim): hasil cepat menunggu sisa minimum, hasil lambat tidak
      // ditambah delay. RAB: minimum 5–20 detik dari besarnya hasil
      // (waitForRabMinimum), bukan 3 detik complex.
      const planIdsBeforeSend = new Set(listPendingPlans().map((p) => p.id));
      // FASE 1 — konteks terstruktur ke builder kanonis: intake + draft
      // aktif + ringkasan percakapan tersimpan (per conversationId).
      // Alur revisi pasca-generate TIDAK diubah: konteks intake tetap
      // dikosongkan sesudah draft nyata tersusun (keputusan owner terbuka).
      const intakeCtxForSend = getUniversalContextState();
      // W11 (§11) + wiring koordinator: spek RAB jalur rumah per pesan ikut
      // ke builder kanonis (builder hanya memformat field terisi; pesan
      // non-RAB menghasilkan sedikit/tanpa baris). Bukan spek gabungan
      // antar-giliran — state gabungan rumah ada di home-state persistence.
      const rabIntentSpecForSend = extractRabIntentSpec(msg);
      const activeDraftForSend = getLastUniversalDraft(effProject?.id);
      // GATE 4 (5D) — seksi DED/QTO ke builder kanonis (plumbing Fase 5
      // yang sebelumnya tidak punya pemanggil produksi): bila ada DED
      // terlampir di proyek ini, dedSection selalu dikirim (spek +
      // data hilang); qtoSection hanya bila dimensi user tersedia
      // (tanpa dimensi, semua check CANNOT_CHECK — tidak berguna di
      // prompt). Kegagalan apa pun tidak pernah menggagalkan kirim.
      let dedSectionForSend: string | undefined;
      let qtoSectionForSend: string | undefined;
      try {
        const attForSend = effProject ? loadDedAttachment(effProject.id) : null;
        if (attForSend) {
          dedSectionForSend = buildDedSection(attachmentToDedOutput(attForSend));
          const dimsForSend = dimsFromIntakeContext(intakeCtxForSend);
          const hasDimsForSend =
            dimsForSend.lengthM != null || dimsForSend.widthM != null ||
            dimsForSend.buildingAreaM2 != null || dimsForSend.depthM != null;
          if (hasDimsForSend) {
            qtoSectionForSend = buildQtoSection(reconcileDedQto(attForSend, dimsForSend).checks);
          }
        }
      } catch {
        dedSectionForSend = undefined;
        qtoSectionForSend = undefined;
      }
      const storedSummaryForSend = convIdRef.current
        ? unifiedConversationStore.getConversationSummary(convIdRef.current, storeProjectId)
        : null;
      // FASE 2 — memori terstruktur ke builder kanonis: spek v2
      // terkonfirmasi dari konteks intake ikut diekstrak sebagai memori
      // proyek (ASSUMPTION tetap user-assumption), lalu retrieval
      // ter-skop proyek + gerbang personalisasi. Ekstraksi pesan sudah
      // dilakukan di awal submit (semua jalur); di sini hanya retrieval
      // + spek. Kegagalan memori TIDAK PERNAH menggagalkan kirim.
      let memorySectionForSend: string | undefined;
      let memoryReportForSend: ReturnType<typeof retrieveMemories>['report'] | undefined;
      try {
        if (effProject) {
          const memoryScope: MemoryScope = { userId: null, projectId: effProject.id, conversationId: convIdRef.current ?? null };
          const specCands = extractSpecMemories(intakeCtxForSend?.structuredSpecs ?? [], memoryScope, null);
          if (specCands.length > 0) {
            ingestMemoryCandidates(specCands, memoryScope, 'structuredSpecs v2 (Chat AI)');
          }
          const prefsForSend = getPreferences(null);
          const retrieved = retrieveMemories(memoryScope, msg);
          const gated = applyPersonalizationGate(retrieved.selected, prefsForSend);
          const prefLines = formatPreferenceLines(prefsForSend);
          const memText = formatMemorySection(gated);
          const combined = [...prefLines, ...(memText ? [memText] : [])].join('\n');
          memorySectionForSend = combined || undefined;
          memoryReportForSend = retrieved.report;
        }
      } catch {
        memorySectionForSend = undefined;
        memoryReportForSend = undefined;
      }
      const sendPromise = ezrabAiService.send({
        // F3: the attachment block belongs ONLY to the message just sent
        // (the last entry in `next`). Older messages must keep their
        // own original content — the old map overwrote EVERY past message's
        // text with the newest note.
        messages: next.map((m, idx) => ({
          role: m.role,
          content: idx === next.length - 1 ? content : m.content,
        })),
        mode,
        projectId: effProject?.id,
        conversationId: convIdRef.current ?? undefined,
        userId: null, // tanpa identitas hari ini (AUTH_ENABLED=false) — dinyatakan, bukan dikarang
        projectSnapshot,
        intakeContext: intakeCtxForSend ?? undefined,
        rabIntentSpec: rabIntentSpecForSend ?? undefined,
        draftSummary: activeDraftForSend
          ? {
              title: activeDraftForSend.title,
              version: activeDraftForSend.version,
              partCount: activeDraftForSend.parts.length,
              itemCount: effectiveItems(activeDraftForSend).length,
              warnings: activeDraftForSend.warnings?.slice(0, 3),
            }
          : undefined,
        storedSummary: storedSummaryForSend ?? undefined,
        memorySection: memorySectionForSend ?? undefined,
        memoryReport: memoryReportForSend ?? undefined,
        objectiveSection: objectiveSectionForSend ?? undefined,
        // GATE 4 (5D): seksi DED/QTO dari lampiran DED proyek ini
        // (plumbing Fase 5 — sebelumnya tidak pernah diisi pemanggil
        // produksi; tanpa lampiran, keduanya undefined = perilaku lama).
        dedSection: dedSectionForSend ?? undefined,
        qtoSection: qtoSectionForSend ?? undefined,
        // GATE 1 (5A) — satu kunci idempotensi per pengiriman, dipakai
        // BERSAMA oleh record eksekusi runtime dan panggilan provider
        // (sebelumnya service membuat kunci baru sendiri, sehingga kunci
        // di record runtime tidak pernah sampai ke provider). Retry
        // sesudah INTERRUPTED membuat eksekusi BARU dengan kunci baru —
        // retry memang permintaan baru (yang lama sudah mati); duplikasi
        // dicegah oleh tanpa-auto-resubmit + satu record draft per proyek.
        idempotencyKey: llmExec.record.idempotencyKey,
        // §8 (2026-11-11): sinyal yang menggerbangi timing kini diteruskan
        // ke lapisan fetch providerClient. Sejak lifecycle fix, sinyal ini
        // milik executionRuntime — hanya pembatalan eksplisit pengguna
        // (tombol Berhenti) yang meng-abort-nya, bukan unmount.
        signal: llmExec.signal,
        // P2 (2026-11-13): tahap eksekusi nyata dari service (konteks →
        // model → tool call) diteruskan ke record runtime eksekusi ini —
        // gelembung thinking menampilkannya lewat langganan yang sudah
        // ada (tanpa langganan baru). Emisi sesudah cancel adalah no-op
        // di runtime (record terminal), jadi tidak ada tahap yang
        // tercatat sesudah pembatalan.
        onStage: (stage: ExecutionStage) => { emitExecutionStage(llmExec.record.requestId, stage); },
      } as any);
      const res = timingActivity === 'rab'
        ? await waitForRabMinimum(timingStart, sendPromise, llmExec.signal, (r: any) => r?.reply ?? '')
        : await waitForMinimum(timingStart, timingMinDelay, sendPromise, llmExec.signal);
      // Hasil basi (disalip permintaan baru) tidak ditampilkan dan
      // tidak didebit — minimum sudah terpenuhi oleh gerbang
      // di atas, jadi di sini hanya cek keaslian.
      // S8 (2026-11-13, ARS-08): isCurrent() kini false JUGA untuk
      // eksekusi yang dibatalkan (bukan hanya disalip) — tanpa ini,
      // cancel yang tiba sesudah minimum berlalu (jendela umum tombol
      // Berhenti: provider masih berjalan, waitForMinimum sudah tidak
      // mendengarkan sinyal) lolos ke bawah dan menampilkan pesan
      // GAGAL untuk pembatalan pengguna. Bedakan keduanya: pembatalan
      // eksplisit dicatat jujur sebagai "Permintaan dibatalkan."
      // (noteCancelledIfNeeded no-op bila status bukan cancelled),
      // eksekusi yang disalip tetap diam seperti sebelumnya.
      if (!llmExec.isCurrent()) { pendingComposedFullAiRef.current = null; pendingDraftRevisionRef.current = null; pendingUniversalRevisionRef.current = null; noteCancelledIfNeeded(); endExec(); return; }
      // S3-C (F1): scope kirim dari record eksekusi (conversationId +
      // projectId ASAL — sudah ada di record, tanpa plumbing baru),
      // di-resolve lewat pemetaan migrasi B5-3 (DEFECT-1). Semua tulis
      // pasca-await di bawah memakai scope ini: balasan yang resolve
      // sesudah switch pulang ke percakapan asal (S1/S5), dan hanya
      // ditampilkan bila percakapan asal masih tampil.
      const sendScope = resolveSendScope({ conversationId: llmExec.record.conversationId, projectId: llmExec.record.projectId });
      const replyDisplayed = isScopeDisplayed(sendScope);
      // --- AI Credits: settlement SIMULASI berbasis token (Amendemen v1.1) ---
      // FASE 1 RECOVERY (P1-2): debit HANYA bila send() sukses tegas
      // (res.success === true) — kegagalan gateway/HTTP/timeout/respons
      // tidak valid tidak boleh mengurangi saldo. Gerbang tunggal:
      // debitChatCreditOnSuccess (chatCreditDebit.ts, teruji regresi).
      // Besaran debit BUKAN lagi tarif flat: dihitung dari token masuk
      // (teks percakapan yang benar-benar dikirim) + token keluar (teks
      // jawaban), 1 kredit per 200 token terbobot (tokenMetering.ts).
      // Token provider tidak mencapai klien, jadi pada simulasi ini
      // token DIESTIMASI dari teks dan dilabeli estimasi — bukan usage
      // provider. Label kredit di balon hanya tampil bila debitnya
      // benar-benar tercatat (consume mengembalikan true).
      const sentInputText = [...next.slice(0, -1).map((m) => m.content), content].join('\n');
      const metered = meterTexts(sentInputText, res.reply ?? '');
      const simUsed = metered.credits;
      let charged = false;
      debitChatCreditOnSuccess(res, () => {
        charged = consume('chat-ai', simUsed, `Chat AI (${mode === 'fast' ? 'Cepat' : 'Mendalam'}): ${msg.slice(0, 60)} · ±${metered.tokensIn.toLocaleString('id-ID')} token masuk, ±${metered.tokensOut.toLocaleString('id-ID')} token keluar (estimasi simulasi)`, {
          model: mode === 'fast' ? 'FAST' : 'ADVANCED',
          tokensIn: metered.tokensIn,
          tokensOut: metered.tokensOut,
          weightedTokens: metered.weightedTokens,
        });
      });
      // Plan operasi yang dibuat tool propose_* selama pengiriman ini:
      // lampirkan kartu konfirmasinya ke balon jawaban (plan pertama) dan
      // sebagai entry tersendiri untuk plan tambahan apa pun.
      const newPlans = listPendingPlans().filter((p) => !planIdsBeforeSend.has(p.id));
      // FASE 7 — Gerbang kualitas respons: verifikasi jawaban LLM
      // SEBELUM ditampilkan, memakai bukti dari state yang sudah ada
      // (draft aktif, konteks intake, snapshot proyek, hasil tool
      // respons ini). Hanya prosa LLM murni yang digerbangi — bila
      // model memanggil tool, jawabannya adalah output tool
      // deterministik (bukan klaim model) sehingga gate dilewati.
      // Bila gate gagal, jawaban DITAHAN dan diganti pesan jujur yang
      // menyebut aturan yang dilanggar — TIDAK PERNAH diperbaiki
      // diam-diam dengan mengarang. Penahanan dilakukan dengan
      // mengganti ISI res.reply (bukan argumen di situs panggilan),
      // agar teks panggilan persistMessage('assistant', res.reply)
      // tetap utuh — pin aiCancellationPropagation #5 memeriksa
      // literal itu sesudah cek llmExec.isCurrent(). Metering di
      // atas (baris ~1954) sudah memakai reply asli sebelum blok
      // ini, sehingga debit kredit tetap atas jawaban asli.
      // Fail-open: pengecualian gate menampilkan jawaban apa adanya
      // + mencatat error (gate adalah lapisan kualitas, bukan batas
      // keamanan — crash gate tidak boleh memblokir chat). Debit
      // kredit TIDAK dibatalkan oleh penahanan: panggilan provider
      // sudah terjadi (simulasi).
      let heldReplyNotice: string | null = null;
      let gateFallbackActions: Array<{ label: string; action: unknown }> | null = null;
      if (res.success && !(res.toolCalls && res.toolCalls.length > 0)) {
        // P2: 'validating' dipancarkan HANYA bila gate benar-benar
        // berjalan (prosa LLM murni — jawaban tool deterministik
        // melewati gate, jadi tidak pernah diklaim tervalidasi).
        emitExecutionStage(llmExec.record.requestId, 'validating');
        try {
          const gateEvidence = buildQualityGateEvidence({
            draft: activeDraftForSend ?? null,
            intake: intakeCtxForSend ?? null,
            snapshot: projectSnapshot ?? null,
            toolResults: res.toolResults ?? [],
            projectId: effProject?.id ?? null,
            // Fix29-B1: spek permintaan saat ini menang atas spek
            // draft aktif yang tak berhubungan; angka advisory
            // engine untuk permintaan ini adalah angka sah.
            requestText: msg,
            // Audit pra-push #31: konteks percakapan diteruskan agar
            // follow-up advisory ("terlalu mahal") ikut memasok angka
            // engine yang sah.
            extraKnownFigures: advisoryGateFigures(msg, effProject?.id ?? null, convIdRef.current),
          });
          const verdict = checkResponseQuality(res.reply ?? '', gateEvidence);
          try {
            console.info('[response-quality-gate]', JSON.stringify({
              passed: verdict.passed,
              checked: verdict.checked,
              notApplicable: verdict.notApplicable,
              violations: verdict.violations.map((v) => v.check),
            }));
          } catch {
            /* logging tidak boleh menggagalkan tampil */
          }
          if (!verdict.passed) {
            // Fix29-B1: bila jawaban ditahan karena angka tak
            // berdasar atas permintaan budget+rumah, tampilkan
            // hasil engine (advisory) sebagai pengganti — bukan
            // hanya pemberitahuan penahanan. Fallback null →
            // pemberitahuan jujur seperti sebelumnya.
            const fallback = buildGateFallbackReply(
              msg,
              verdict,
              detectChatLanguage(msg),
              effProject?.id ?? null,
              convIdRef.current,
            );
            if (fallback) {
              heldReplyNotice = fallback.message;
              res.reply = fallback.message;
              gateFallbackActions = fallback.actions;
            } else {
              heldReplyNotice = formatQualityGateNotice(verdict);
              res.reply = heldReplyNotice;
            }
          }
        } catch (gateErr) {
          try { console.warn('[response-quality-gate] fail-open:', gateErr); } catch { /* abaikan */ }
        }
      }
      // D3 (2026-11-26): penjaga balasan tool — token internal
      // (nama tool, projectId, kode error registry, "dalam scope
      // eksekusi") TIDAK PERNAH tampil, TERMASUK pada balasan tool
      // deterministik yang melewati quality gate di atas. Balasan
      // apa pun yang memuatnya diganti pesan kaleng scope-proyek.
      if (res.success && /get_project_items|projectId|dalam scope eksekusi|PROJECT_REQUIRED|TOOL_[A-Z_]+|Approval/.test(res.reply ?? '')) {
        res.reply = PROJECT_SCOPE_CANNED_REPLY;
      }
      // CHAT-08: bila pengiriman gagal, wajah kegagalannya bukan lagi
      // satu kalimat generik — pesan layanan dipertahankan sebagai
      // baris pertama, ditambah panduan + rujukan tombol Coba Lagi
      // (formatAiFailureMessage). Dilakukan dengan mengganti res.reply
      // seperti pola quality-gate di atas, agar teks panggilan
      // persistMessage('assistant', res.reply) tetap utuh.
      if (!res.success) {
        res.reply = formatAiFailureMessage(res.reply, (res as any).errorCode ?? null);
      }
      // LLM SEBAGAI PEMBACA (2026-11-29): konsumsi payload sekali-pakai
      // pengiriman ini (hanya bila pengiriman ini memang forcedAi —
      // pengiriman biasa tidak pernah menyentuhnya).
      const composedPending = forcedAi ? pendingComposedFullAiRef.current : null;
      pendingComposedFullAiRef.current = null;
      let composedFallback = false;
      if (composedPending) {
        const replyText = res.reply ?? '';
        // SEMUA angka grounding HARUS muncul digit-per-digit — bila
        // tidak, model mengarang angka / membalas dump katalog /
        // kosong. Jawaban yang ditahan gate kualitas (heldReplyNotice)
        // juga jatuh ke fallback: pesan deterministik itu berbasis
        // data dan lolos gate dengan sendirinya (teruji di suite).
        // Dump katalog mentah ditangkap juga di sini (lapis kedua
        // sesudah composition turn di service): tidak pernah tampil.
        if (!res.success || !composedReplyPassesGate(replyText, composedPending.figures, res.truncated) || heldReplyNotice) {
          res.reply = composedPending.fallbackMessage;
          heldReplyNotice = null;
          composedFallback = true;
        } else if (composedPending.appendBlock) {
          // Sukses: blok data deterministik (tabel RAB / draf Tahap 1 /
          // blok pertanyaan) dilampirkan sesudah prosa tersusun — prosa
          // itu sendiri diinstruksikan untuk TIDAK menulis ulang blok
          // tersebut.
          res.reply = `${replyText}\n\n${composedPending.appendBlock}`;
        }
      }
      const composedActions =
        composedPending && composedPending.actions.length > 0 ? composedPending.actions : undefined;
      // Revisi draft RAB chat yang dikerjakan AI (2026-11-29): konsumsi
      // payload sekali-pakai pengiriman ini (hanya bila forcedAi).
      // Balasan LLM adalah rencana perubahan JSON + prosa pengantar —
      // keduanya TIDAK PERNAH ditampilkan mentah: rencana di-parse,
      // diterapkan + dihitung ulang mesin secara deterministik, lalu
      // pesan hasil deterministik (intro + tabel revisi + total baru)
      // menggantikan res.reply SEBELUM assistantEntry dibuat (reveal /
      // persist / kredit berperilaku seperti balasan tersusun biasa).
      // Gagal / ditahan gate kualitas (heldReplyNotice) / stall / plan
      // tak ter-parse / 0 change diterapkan → fallback deterministik
      // jujur + tombol yang sama (bukan pesan error, bukan diam).
      const revisionPending = forcedAi ? pendingDraftRevisionRef.current : null;
      pendingDraftRevisionRef.current = null;
      let revisionFallback = false;
      let revisionActions: ChatActionButton[] | undefined;
      if (revisionPending) {
        const replyText = res.reply ?? '';
        revisionActions =
          revisionPending.actions.length > 0 ? revisionPending.actions : undefined;
        // CACAT 1 live18: satu jalur keputusan — rencana AI toleran
        // → jaring klausa eksplisit → pesan jujur per penyebab
        // (kegagalan panggilan tidak lagi menyamar sebagai rencana
        // kosong generik).
        const outcome = applyDirectRevisionFromReply(
          revisionPending.draft,
          replyText,
          revisionPending.rawText,
          revisionPending.language,
          { callFailed: !res.success, truncated: res.truncated === true, held: heldReplyNotice != null },
        );
        if (outcome.kind === 'failed' || !outcome.result) {
          res.reply = outcome.message ?? revisionPending.fallbackMessage;
          heldReplyNotice = null;
          revisionFallback = true;
        } else {
          const applied = outcome.result;
          setLastDirectRab(applied.revised);
          // Cacat A1: draft hasil revisi milik percakapan pengirim.
          recordConversationDraft(
            sendScope?.conversationId ?? convIdRef.current ?? '',
            { kind: 'direct', draft: applied.revised },
            sendScope?.projectId,
          );
          const prose = extractRevisionProse(replyText);
          const intro = outcome.source === 'ai' && isUsableRevisionProse(prose) ? `${prose}\n\n` : '';
          const netLine = outcome.source === 'explicit-net' ? `${explicitNetDisclosure(revisionPending.language)}\n\n` : '';
          res.reply =
            `${netLine}${intro}${formatDraftRevisionMessage(applied.revised, applied.applied, applied.unapplied, revisionPending.language)}`;
        }
      }
      // Cacat A2 (2026-12-02): konsumsi payload revisi universal
      // sekali-pakai. Rencana AI diterapkan engine ke klon draft
      // percakapan ini → kandidat Gate 3 (pratinjau; aktivasi tetap
      // eksplisit). Sebagian terpetakan tetap pratinjau dengan
      // catatan per perubahan yang gagal; 0 terpetakan → fallback
      // jujur per perubahan (bukan penolakan generik).
      const universalRevisionPending = forcedAi ? pendingUniversalRevisionRef.current : null;
      pendingUniversalRevisionRef.current = null;
      let universalRevisionHandled = false;
      if (universalRevisionPending) {
        const replyText = res.reply ?? '';
        // CACAT 1 live18: jalur keputusan yang sama — rencana AI
        // toleran → jaring klausa eksplisit → pesan jujur per
        // penyebab. Hasil applied tetap kandidat Gate 3.
        const outcomeU = applyUniversalRevisionFromReply(
          universalRevisionPending.draft,
          replyText,
          universalRevisionPending.rawText,
          universalRevisionPending.language,
          { callFailed: !res.success, truncated: res.truncated === true, held: heldReplyNotice != null },
        );
        if (outcomeU.kind === 'failed' || !outcomeU.result) {
          res.reply = outcomeU.message ?? universalRevisionPending.fallbackMessage;
          heldReplyNotice = null;
          revisionFallback = true;
          universalRevisionHandled = true;
        } else {
          const appliedU = outcomeU.result;
          const preview = buildPlanRevisionPreview(
            universalRevisionPending.draft,
            appliedU.candidate,
            universalRevisionPending.rawText,
            sendScope?.projectId ?? null,
          );
          pendingRevisionRef.current = preview;
          pendingRevisionConversationRef.current =
            universalRevisionPending.conversationId ?? sendScope?.conversationId ?? convIdRef.current;
          const prose = extractRevisionProse(replyText);
          const intro = outcomeU.source === 'ai' && isUsableRevisionProse(prose) ? `${prose}\n\n` : '';
          const netLine = outcomeU.source === 'explicit-net' ? `${explicitNetDisclosure(universalRevisionPending.language)}\n\n` : '';
          const unappliedLines =
            appliedU.unapplied.length > 0
              ? `\n\n${universalRevisionPending.language === 'en' ? 'What I could not change:' : 'Yang belum bisa saya ubah:'}\n${appliedU.unapplied.map((u) => `• ${u.change.item}: ${u.reason}`).join('\n')}`
              : '';
          const droppedLines =
            outcomeU.dropped.length > 0
              ? `\n\n${universalRevisionPending.language === 'en' ? 'Unreadable changes dropped:' : 'Perubahan tidak terbaca dan dibuang:'}\n${outcomeU.dropped.map((d) => `• ${d}`).join('\n')}`
              : '';
          res.reply = `${netLine}${intro}${formatRevisionPreviewMessage(preview)}${unappliedLines}${droppedLines}`;
          revisionActions = [
            { label: `Aktifkan revisi (versi ${preview.targetVersion})`, action: { kind: 'revision-confirm' } },
            { label: 'Batalkan revisi', action: { kind: 'revision-cancel' } },
            { label: 'Riwayat versi', action: { kind: 'revision-history', projectId: preview.projectId ?? undefined } },
          ];
          universalRevisionHandled = true;
        }
      }
      // E-02: balasan umum (tanpa payload tersusun/revisi) yang
      // terpotong plafon token tidak punya fallback deterministik —
      // prosa dipertahankan tetapi ditandai terpotong secara jujur,
      // tidak pernah tampil seolah jawaban utuh. Jalur tersusun/revisi
      // sudah jatuh ke fallback lewat gerbang di atas.
      if (res.success && res.truncated && !composedFallback && !revisionFallback && !heldReplyNotice) {
        res.reply = appendTruncationNote(res.reply ?? '', detectChatLanguage(content));
      }
      const assistantEntry: ChatEntry = {
        role: 'assistant',
        content: res.reply,
        isError: !res.success && !composedFallback && !revisionFallback && !universalRevisionHandled,
        fromAi: true,
        model: (res as any).model,
        ts: Date.now(),
        creditsUsed: res.success && charged ? simUsed : undefined,
        planId: newPlans[0]?.id,
        // Tombol Lanjut advisory (angka sama persis dengan jawaban —
        // param tombol mereproduksi total dari mesin).
        actions: composedActions ?? revisionActions ?? (gateFallbackActions as ChatActionButton[] | null) ?? undefined,
        // D-50 (16 Nov 2026): saran lanjutan dari service.send —
        // ditempel LANGSUNG ke entry (tanpa salin/serialisasi ulang
        // sebelum render; persistMessage di bawah hanya menyimpan
        // teks ke store). Ditahan bila gate kualitas mengganti reply
        // dengan notice: teks yang tampil tidak lagi memuat konteks
        // yang memicu saran. Cabang gagal tidak membawa saran
        // (service hanya menempel di jalur sukses).
        followUpSuggestions: heldReplyNotice ? undefined : res.followUpSuggestions,
      };
      // Streaming Fase 2: jawaban sukses tampil kata per kata lewat
      // beginStreamingReveal (fallback tampil-sekaligus untuk jawaban
      // gagal/kosong/reduced-motion — lihat helpernya). Persist di bawah
      // tetap memakai teks penuh seperti sebelumnya.
      if (replyDisplayed) beginStreamingReveal(assistantEntry);
      // S3-C (F1): persist ke scope KIRIM. Teks panggilan ini DIPIN
      // tiga suite (aiCancellationPropagation #5, chatPerbaikanSemuaA
      // C-04, s8ServerCancellation — literal
      // `persistMessage('assistant', res.reply)` harus tetap ada
      // sesudah cek isCurrent), jadi scope diteruskan lewat override
      // sekali-pakai (disetel + dibersihkan sinkron di sekitar
      // panggilan), bukan parameter ketiga.
      persistScopeOverrideRef.current = sendScope;
      const persistedReplyId = persistMessage('assistant', res.reply);
      persistScopeOverrideRef.current = null;
      // Cacat A1: balasan tersusun/LLM yang menampilkan draft baru
      // (termasuk hasil revisi) mencatat kepemilikan draft itu ke
      // percakapan pengirim.
      captureConversationDraft(res.reply ?? '', sendScope?.conversationId ?? convIdRef.current, sendScope?.projectId);
      // F-6B: lacak id store error AI ini agar retry dapat menggantikan
      // record tersimpannya; sukses membersihkan pelacak (tidak ada
      // error yang menunggu diganti). S3-C (S3): hanya bila balasan
      // mendarat di percakapan yang TAMPIL — bila pulang ke percakapan
      // asal, pelacak proyek lain tidak boleh ditimpa/dibersihkan
      // (retry di percakapan tampil tidak boleh menarget error A).
      if (replyDisplayed) lastAiErrorMessageIdRef.current = res.success ? null : persistedReplyId;
      // Advisory fallback bukan error: pelacak di atas (literal yang
      // dipin suite F-04 — JANGAN ubah bentuknya) sempat menunjuk id
      // fallback; bersihkan agar retry nanti tidak menggantikan jawaban
      // yang sudah benar. Revisi fallback sama: jawaban sudah benar.
      if (replyDisplayed && (composedFallback || revisionFallback)) lastAiErrorMessageIdRef.current = null;
      for (const extra of newPlans.slice(1)) {
        if (replyDisplayed) setMessages((prev) => [...prev, { role: 'assistant', content: extra.previewText, ts: Date.now(), planId: extra.id }]);
        persistMessageScoped('assistant', extra.previewText, sendScope);
      }
      notificationBus.publish({
        type: composedFallback || revisionFallback || universalRevisionHandled ? 'success' : heldReplyNotice ? 'error' : res.success ? 'success' : 'error',
        title: composedFallback || revisionFallback || universalRevisionHandled
          ? t('ai.chat.notif_done')
          : heldReplyNotice
            ? 'Jawaban AI ditahan — tidak lolos pemeriksaan kualitas'
            : res.success ? t('ai.chat.notif_done') : t('ai.chat.notif_fail'),
        message: msg.length > 90 ? `${msg.slice(0, 90)}…` : msg,
        link: 'ezrab-ai',
      });
      // P2: 'awaiting-review' HANYA bila pengiriman ini benar-benar
      // menghasilkan rencana operasi yang menunggu konfirmasi pengguna
      // (kartu plan terlampir) — jawaban teks biasa bukan review, dan
      // tidak pernah diklaim demikian. finishExecution('completed')
      // mempertahankan tahap ini (lihat executionRuntime).
      if (res.success && newPlans.length > 0) {
        emitExecutionStage(llmExec.record.requestId, 'awaiting-review');
      }
      endExec(res.success || composedFallback || revisionFallback || universalRevisionHandled ? 'completed' : 'failed', res.success || composedFallback || revisionFallback || universalRevisionHandled ? undefined : (res.reply ?? 'AI gagal menjawab'));
    } catch (err: any) {
      // Pembatalan EKSPLISIT pengguna (tombol Berhenti): catat penandanya,
      // bukan diam seperti abort-unmount lama. Error provider tetap
      // menunggu sisa minimum sebelum ditampilkan — dan tidak pernah
      // membuka wizard (cabang ini tidak punya aksi wizard).
      if (isAbortError(err)) {
        // Pembatalan eksplisit pengguna: payload tersusun dibuang —
        // fallback TIDAK boleh tampil untuk permintaan yang dibatalkan.
        // (Sama untuk payload revisi draft.)
        pendingComposedFullAiRef.current = null;
        pendingDraftRevisionRef.current = null;
        pendingUniversalRevisionRef.current = null;
        noteCancelledIfNeeded();
        endExec();
        return;
      }
      if (!(await gateWait())) { pendingComposedFullAiRef.current = null; pendingDraftRevisionRef.current = null; pendingUniversalRevisionRef.current = null; noteCancelledIfNeeded(); endExec(); return; }
      // CHAT-08: wajah kegagalan yang sama seperti cabang !success —
      // pesan error dipertahankan + panduan (tanpa emoji). Jawaban
      // tersusun: provider gagal total → fallback deterministik +
      // tombol (angka tetap benar), bukan pesan error. Revisi draft:
      // provider gagal total → fallback revisi jujur, bukan pesan error.
      const composedPendingErr = forcedAi ? pendingComposedFullAiRef.current : null;
      pendingComposedFullAiRef.current = null;
      const revisionPendingErr = forcedAi ? pendingDraftRevisionRef.current : null;
      pendingDraftRevisionRef.current = null;
      const universalRevisionPendingErr = forcedAi ? pendingUniversalRevisionRef.current : null;
      pendingUniversalRevisionRef.current = null;
      // CACAT 1 live18: provider melempar error pada pengiriman
      // revisi — jaring klausa eksplisit tetap dicoba (kegagalan
      // panggilan tidak memblokir instruksi eksplisit tak ambigu);
      // bila jaring kosong, pesannya adalah kegagalan panggilan
      // yang jujur, bukan fallback generik "rencana kosong".
      const errScopeForRevision = resolveSendScope({ conversationId: llmExec.record.conversationId, projectId: llmExec.record.projectId });
      let revisionErrMsg: string | null = null;
      let revisionErrActs: ChatActionButton[] | undefined;
      if (revisionPendingErr) {
        const outcomeErr = applyDirectRevisionFromReply(
          revisionPendingErr.draft,
          '',
          revisionPendingErr.rawText,
          revisionPendingErr.language,
          { callFailed: true },
        );
        if (outcomeErr.kind === 'applied' && outcomeErr.result) {
          setLastDirectRab(outcomeErr.result.revised);
          recordConversationDraft(
            errScopeForRevision.conversationId ?? '',
            { kind: 'direct', draft: outcomeErr.result.revised },
            errScopeForRevision.projectId,
          );
          revisionErrMsg = `${explicitNetDisclosure(revisionPendingErr.language)}\n\n${formatDraftRevisionMessage(outcomeErr.result.revised, outcomeErr.result.applied, outcomeErr.result.unapplied, revisionPendingErr.language)}`;
        } else {
          revisionErrMsg = outcomeErr.message ?? revisionPendingErr.fallbackMessage;
        }
        revisionErrActs = revisionPendingErr.actions.length > 0 ? revisionPendingErr.actions : undefined;
      } else if (universalRevisionPendingErr) {
        const outcomeUErr = applyUniversalRevisionFromReply(
          universalRevisionPendingErr.draft,
          '',
          universalRevisionPendingErr.rawText,
          universalRevisionPendingErr.language,
          { callFailed: true },
        );
        if (outcomeUErr.kind === 'applied' && outcomeUErr.result) {
          const previewErr = buildPlanRevisionPreview(
            universalRevisionPendingErr.draft,
            outcomeUErr.result.candidate,
            universalRevisionPendingErr.rawText,
            errScopeForRevision.projectId ?? null,
          );
          pendingRevisionRef.current = previewErr;
          pendingRevisionConversationRef.current =
            universalRevisionPendingErr.conversationId ?? errScopeForRevision.conversationId;
          const unappliedErrLines =
            outcomeUErr.result.unapplied.length > 0
              ? `\n\n${universalRevisionPendingErr.language === 'en' ? 'What I could not change:' : 'Yang belum bisa saya ubah:'}\n${outcomeUErr.result.unapplied.map((u) => `• ${u.change.item}: ${u.reason}`).join('\n')}`
              : '';
          revisionErrMsg = `${explicitNetDisclosure(universalRevisionPendingErr.language)}\n\n${formatRevisionPreviewMessage(previewErr)}${unappliedErrLines}`;
          revisionErrActs = [
            { label: `Aktifkan revisi (versi ${previewErr.targetVersion})`, action: { kind: 'revision-confirm' } },
            { label: 'Batalkan revisi', action: { kind: 'revision-cancel' } },
            { label: 'Riwayat versi', action: { kind: 'revision-history', projectId: previewErr.projectId ?? undefined } },
          ];
        } else {
          revisionErrMsg = outcomeUErr.message ?? universalRevisionPendingErr.fallbackMessage;
        }
      }
      const revisionErrHandled = revisionErrMsg != null;
      const errMsg = composedPendingErr
        ? composedPendingErr.fallbackMessage
        : revisionErrMsg ??
          formatAiFailureMessage(err?.message ?? '', (err as any)?.code ?? (err as any)?.errorCode ?? null);
      const errActs = composedPendingErr && composedPendingErr.actions.length > 0
        ? composedPendingErr.actions
        : revisionErrActs;
      // S3-C (F1/S3): pesan error milik percakapan ASAL (S3) — tulis ke
      // scope kirim, tampilkan + lacak id-nya hanya bila percakapan
      // asal masih tampil.
      const errScope = resolveSendScope({ conversationId: llmExec.record.conversationId, projectId: llmExec.record.projectId });
      const errDisplayed = isScopeDisplayed(errScope);
      // Fallback tersusun bukan error: tampil sebagai jawaban biasa
      // (dengan tombol) dan TIDAK dilacak sebagai error untuk
      // retry — "Coba Lagi" tidak berlaku untuk jawaban yang sudah
      // benar; pengguna cukup bertanya lagi bila mau versi tersusun.
      if (errDisplayed) {
        setMessages((prev) => [...prev, {
          role: 'assistant',
          content: errMsg,
          isError: !composedPendingErr && !revisionErrHandled,
          fromAi: true,
          ts: Date.now(),
          actions: errActs,
        }]);
      }
      const persistedErrId = persistMessageScoped('assistant', errMsg, errScope);
      // F-6B: lacak id store error ini agar retry dapat menggantikannya.
      if (errDisplayed && !composedPendingErr && !revisionErrHandled) lastAiErrorMessageIdRef.current = persistedErrId;
      notificationBus.publish({
        type: composedPendingErr || revisionErrHandled ? 'success' : 'error',
        title: composedPendingErr || revisionErrHandled ? t('ai.chat.notif_done') : t('ai.chat.notif_error'),
        message: errMsg.length > 140 ? `${errMsg.slice(0, 140)}…` : errMsg,
        link: 'ezrab-ai',
      });
      endExec(composedPendingErr || revisionErrHandled ? 'completed' : 'failed', composedPendingErr || revisionErrHandled ? undefined : errMsg);
    } finally {
      // Jaring pengaman: eksekusi selalu ditutup (idempotent) agar tidak
      // ada record 'generating' yang menggantung sesudah submit selesai.
      endExec();
      // S3-C (F2): busy dimiliki VIEW — pengiriman ini selesai TIDAK
      // berarti tidak ada yang berjalan: bila eksekusi chat lain masih
      // hidup (tumpang-tindih via jendela remount/reset), busy tetap
      // menyala sampai eksekusi terakhir selesai (S5b: finally A yang
      // tanpa syarat membunuh indikator B + membuang hasil B lewat
      // submit ketiga yang lolos). Literal setBusy(false) di sini dipin
      // aiCancellationPropagation #5 — dipertahankan di dalam penjaga.
      if (!hasAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES)) setBusy(false);
    }
  };

  /* LLM SEBAGAI PEMBACA (2026-11-29) — helper bersama: kirim hasil
   * registry yang membawa fullAiPrompt ke pipeline Chat AI untuk
   * disusun, BUKAN ditempel sebagai jawaban lokal. Dipakai cabang
   * lokal di dalam submit() maupun handler tombol di luar submit().
   * Mengembalikan true bila prompt dijadwalkan (pemanggil JANGAN
   * menampilkan res.message sendiri — cukup efek samping state/
   * persist lalu return); false bila hasil tidak membawa fullAiPrompt
   * (pemanggil menampilkan res.message seperti biasa).
   * Resubmit ditunda satu tick agar busy pengiriman ini sudah bersih
   * (guard busy submit menolak pemanggilan rekursif langsung);
   * echo=false supaya prompt grounding tidak muncul sebagai gelembung
   * user. Bila seseorang mengirim duluan dalam jeda itu, payload
   * dibuang dan balasan deterministik lengkap ditampilkan langsung
   * (tidak pernah bocor ke pengiriman lain). */
  const scheduleComposedReply = (res: ActionResult): boolean => {
    if (!res.fullAiPrompt) return false;
    pendingComposedFullAiRef.current = {
      fallbackMessage: res.message,
      actions: res.actions ?? [],
      figures: res.groundingFigures ?? [],
      appendBlock: res.appendBlock,
    };
    forceAiRef.current = true;
    const fullAiPrompt = res.fullAiPrompt;
    const fallbackActions = res.actions && res.actions.length > 0 ? res.actions : undefined;
    setTimeout(() => {
      if (busyRef.current) {
        pendingComposedFullAiRef.current = null;
        void postLocalAssistantPaced(res.message, { actions: fallbackActions, kind: 'rab' });
        return;
      }
      // submitRef (bukan closure submit render ini): closure basi
      // membawa `messages` sebelum append kirim-pertama — akar bug
      // bubble hilang 2026-12-02.
      void submitRef.current(fullAiPrompt, { echo: false });
    }, 0);
    return true;
  };

  /* Revisi draft RAB chat yang dikerjakan AI (2026-11-29) — cerminan
   * scheduleComposedReply: kirim prompt grounding revisi (draft aktif
   * sebagai data) ke pipeline Chat AI untuk disusun, BUKAN ditempel
   * sebagai jawaban lokal. Payload sekali-pakai (draft + fallback
   * deterministik + tombol) dikonsumsi pengiriman forcedAi yang sama;
   * bila seseorang mengirim duluan dalam jeda satu tick, payload
   * dibuang dan fallback jujur ditampilkan langsung (tidak pernah
   * bocor ke pengiriman lain). Tombol = tombol hasil RAB langsung
   * (Push ke Spreadsheet RAB + Buka Spreadsheet RAB + Buka Workspace
   * Desain & RAB). */
  const scheduleDraftRevision = (draft: DirectRabResult, rawText: string, language: ChatLanguage): boolean => {
    const prompt = buildDraftRevisionPrompt(draft, rawText, language);
    const fallbackMessage = draftRevisionFallbackMessage(draft, rawText, language, []);
    const actions: ChatActionButton[] = [
      { label: 'Push ke Spreadsheet RAB', action: { kind: 'push-rab' } },
      { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
      { label: 'Buka Workspace Desain & RAB', action: { kind: 'navigate', menu: 'desain-rab' } },
    ];
    pendingDraftRevisionRef.current = { draft, fallbackMessage, actions, language, rawText };
    forceAiRef.current = true;
    setTimeout(() => {
      if (busyRef.current) {
        pendingDraftRevisionRef.current = null;
        // CACAT 1 live18: prompt tidak pernah terkirim (pengiriman
        // lain mendahului) — katakan jujur, bukan fallback generik
        // yang menyamar sebagai rencana kosong.
        void postLocalAssistantPaced(
          language === 'en'
            ? `The revision was not processed because another message was sent first, so the draft "${draft.displayLabel}" is unchanged. Please send the revision again.`
            : `Revisi belum diproses karena ada pesan lain yang terkirim lebih dulu, jadi draft "${draft.displayLabel}" tidak berubah. Kirim ulang revisinya.`,
          { actions, kind: 'rab' },
        );
        return;
      }
      void submitRef.current(prompt, { echo: false });
    }, 0);
    return true;
  };

  /* Cacat A2 (2026-12-02) — revisi draft UNIVERSAL via rencana AI:
   * prompt grounding (paket + item draft percakapan ini) dikirim ke
   * pipeline Chat AI; payload sekali-pakai dikonsumsi pengiriman
   * forcedAi yang sama menjadi kandidat Gate 3 (pratinjau +
   * aktivasi eksplisit — semantik Gate 3 tidak berubah). Gagal /
   * rencana tak terpetakan → fallback jujur per perubahan. */
  const scheduleUniversalDraftRevision = (draft: UniversalDraft, rawText: string, language: ChatLanguage): boolean => {
    const prompt = buildUniversalDraftRevisionPrompt(draft, rawText, language);
    const fallbackMessage = universalDraftRevisionFallbackMessage(draft, rawText, language, []);
    pendingUniversalRevisionRef.current = {
      draft,
      fallbackMessage,
      language,
      rawText,
      conversationId: convIdRef.current,
    };
    forceAiRef.current = true;
    setTimeout(() => {
      if (busyRef.current) {
        pendingUniversalRevisionRef.current = null;
        void postLocalAssistantPaced(
          language === 'en'
            ? `The revision was not processed because another message was sent first, so the draft "${draft.title}" is unchanged. Please send the revision again.`
            : `Revisi belum diproses karena ada pesan lain yang terkirim lebih dulu, jadi draft "${draft.title}" tidak berubah. Kirim ulang revisinya.`,
          { kind: 'local' },
        );
        return;
      }
      void submitRef.current(prompt, { echo: false });
    }, 0);
    return true;
  };

  /* D-50 (perbaikan verifikasi live 2026-11-16): klik chip saran
   * lanjutan mengirim label sebagai pesan lewat submit() — intersepsi
   * Quick Action di awal submit membuka dialog lokal tanpa panggilan
   * AI (label yang memetakan kontrak); label tanpa kontrak terkirim
   * sebagai pesan biasa. Pola yang sama dengan Copilot
   * (onSelectSuggestion → handleSendMessage). */
  const handleSelectSuggestion = (suggestion: string): void => {
    void submit(suggestion);
  };

  /* D-50 (16 Nov 2026): progres dialog Quick Action lokal di Chat AI
   * utama — cerminan handler EzrabCoAssistantChatbox
   * (handleQuickActionAnswer/GoBack/Cancel/Confirm), memakai
   * quickActionService yang sama. Langkah dialog (gema pilihan +
   * respons lanjutan) EFEMERAL — TIDAK dipersist ke store, seperti
   * Copilot: gema pilihan adalah pesan pengguna tanpa balasan AI,
   * dan bila dipersist, reload akan memicu banner INTERRUPTED palsu
   * ("Coba Lagi" untuk gema pilihan). Hanya pesan PEMBUKA dialog
   * yang dipersist (lewat intersepsi submit di atas). */
  const handleQuickActionAnswer = async (
    sessionId: string,
    choiceId?: string,
    parameters?: Record<string, any>,
    textAnswer?: string,
  ): Promise<void> => {
    setQaBusy(true);
    try {
      if (choiceId) {
        setMessages((prev) => [...prev, {
          role: 'user', content: choiceId.replace(/_/g, ' '), ts: Date.now(),
        }]);
      }
      const resp = await quickActionService.answerStep(sessionId, choiceId, parameters, textAnswer);
      // E-12 (audit full 2026-12-02): sesi lokal kini punya riwayat
      // langkah di resolver lokal — canGoBack dari respons apa adanya
      // (sebelumnya dipaksa false karena tidak ada tujuan mundur).
      const data: QuickActionDialogueData = resp;
      await postLocalAssistantPaced(data.message || '', { quickActionResponse: data, followUpSuggestions: data.followUpSuggestions, kind: 'local' });
    } catch (err: any) {
      await postLocalAssistantPaced('Terjadi kendala pada dialog: ' + (err?.message || 'Gagal memproses'), { isError: true, kind: 'local' });
    } finally {
      setQaBusy(false);
    }
  };

  const handleQuickActionGoBack = async (sessionId: string): Promise<void> => {
    // E-12: sesi lokal mundur lewat resolver lokal di service (tanpa
    // fetch); sesi server memakai endpoint bila kelak ada.
    setQaBusy(true);
    try {
      const resp = await quickActionService.goBack(sessionId);
      await postLocalAssistantPaced(resp.message || '', { quickActionResponse: resp, kind: 'local' });
    } catch (err) {
      console.warn('[Chat AI] QuickAction goBack error:', err);
    } finally {
      setQaBusy(false);
    }
  };

  const handleQuickActionCancel = async (sessionId: string): Promise<void> => {
    // Sesi LOKAL (qa_local_*) dibuat di klien oleh
    // buildLocalQuickActionDialogue — server tidak pernah mengenalnya
    // dan endpoint /api/ai/quick-action tidak ada di repo ini, jadi
    // jangan buang satu fetch yang pasti gagal: tandai CANCELLED di
    // tempat (renderer menampilkan status batal). Sesi server memakai
    // quickActionService seperti Copilot.
    if (sessionId.startsWith('qa_local_')) {
      setMessages((prev) => prev.map((m) =>
        m.quickActionResponse?.sessionId === sessionId
          ? { ...m, quickActionResponse: { ...m.quickActionResponse, currentState: 'CANCELLED' } }
          : m,
      ));
      return;
    }
    try {
      const resp = await quickActionService.cancelSession(sessionId);
      await postLocalAssistantPaced(resp.message || 'Sesi tindakan telah dibatalkan.', { followUpSuggestions: resp.followUpSuggestions, kind: 'local' });
    } catch (err) {
      console.warn('[Chat AI] QuickAction cancel error:', err);
    }
  };

  const handleQuickActionConfirm = async (sessionId: string): Promise<void> => {
    setQaBusy(true);
    try {
      const resp = await quickActionService.confirmSession(sessionId);
      await postLocalAssistantPaced(resp.message, { followUpSuggestions: resp.followUpSuggestions, kind: 'local' });
    } catch (err: any) {
      await postLocalAssistantPaced('Gagal mengonfirmasi tindakan: ' + (err?.message || 'Terjadi kesalahan'), { isError: true, kind: 'local' });
    } finally {
      setQaBusy(false);
    }
  };

  /* Cermin submit() versi render terbaru untuk callback yang dibuat
   * sekali dan hidup lebih lama dari render-nya — khususnya
   * recognition.onend (dibuat saat mic dinyalakan; closure submit versi
   * render itu bisa basi: busy/messages sudah berubah). Mengikuti pola
   * projectRef/saveStatusRef di file ini. */
  const submitRef = useRef(submit);
  submitRef.current = submit;

  /* ---- Kontrak navigasi AI terpusat (Tahap B: prefill default).
   * Entry point dari menu lain mendaftarkan initialPrompt lewat requestAiEntry().
   * - sendMode 'prefill' (default): prompt dimasukkan ke kotak input agar
   *   pengguna meninjau sebelum mengirim; TIDAK menimpa draft yang sedang diketik.
   * - sendMode 'autosend': prompt langsung dikirim — hanya untuk entry point
   *   yang eksplisit (terdokumentasi di pemanggil).
   * Entry dikonsumsi sekali-pakai; prompt tidak terkirim dua kali saat remount
   * (guard ref + konsumsi atomik). Pemrosesan lewat state injectedPrompt agar
   * closure `messages` selalu segar (tidak menimpa riwayat hasil restore). */
  const [injectedPrompt, setInjectedPrompt] = useState<{
    text: string;
    sendMode: 'prefill' | 'autosend';
  } | null>(null);
  /* ---- Fase 1 unifikasi AI: mode + banner konteks entry (hanya area
   * tampilan; handler transfer/push, submit(), hook universal, dan logika
   * draft TIDAK disentuh). Mode default 'chat'; entry sekali-pakai dari
   * resolver mengisi banner + (bila ada prompt) prefill input. */
  const [aiEntryContext, setAiEntryContext] = useState<EzrabAiEntryContext | null>(null);
  /* ---- Step 3 Magic AI (2026-11-26): sapaan pembuka dari entry ----
   * Bila entry membawa `greeting`, sapaan itu disematkan sebagai SATU
   * pesan asisten pertama percakapan proyek yang masih kosong (efek
   * seed di bawah) — teks dipersist via persistMessage, chip saran
   * dirender dari followUpSuggestions (efemeral sesi, seperti saran
   * lain; restore dari store tidak membawanya — D-50). TANPA greeting
   * state ini tetap null dan tidak ada yang berubah. Greeting tidak
   * pernah dikirim sebagai pesan pengguna dan tidak mengubah prefill
   * (injectedPrompt) apa pun. */
  const [pendingGreeting, setPendingGreeting] = useState<{
    text: string;
    suggestions?: string[];
    projectId: string | null;
  } | null>(null);
  /* Kunci seed sekali-pakai (percakapan + teks sapaan): melindungi
   * dari seed ganda bila efek seed dieksekusi dua kali (StrictMode)
   * sebelum setPendingGreeting(null) ter-render. */
  const greetingSeededRef = useRef<string | null>(null);
  /* ---- Arsitektur AI Terpadu (Opsi A, 2026-11-11): mode presentasi.
   * 'magic' HANYA mengubah presentasi (label header + banner) —
   * percakapan, unifiedConversationStore, draft, dan asosiasi proyek di
   * bawahnya TETAP mesin kanonis yang sama. Karena satu mesin,
   * "handoff" Magic AI ↔ Chat AI adalah ganti presentasi di atas state
   * yang sama: tanpa draft baru, tanpa duplikasi item, tanpa restart. */
  const [presentationMode, setPresentationMode] = useState<'chat' | 'magic'>('chat');
  const [enteredViaMagic, setEnteredViaMagic] = useState(false);
  const [handoffOffer, setHandoffOffer] = useState<string | null>(null);
  const handoffOfferedRef = useRef(false);
  const mountConsumeRef = useRef(false);
  // Timer kedaluwarsa banner: konteks yang ditampilkan harus ikut hilang
  // saat entry kedaluwarsa, bukan menempel selamanya di view ter-mount.
  const bannerExpiryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearBannerTimer = useCallback(() => {
    if (bannerExpiryRef.current) {
      clearTimeout(bannerExpiryRef.current);
      bannerExpiryRef.current = null;
    }
  }, []);
  const takePendingEntry = useCallback((clearOnMismatch: boolean) => {
    const peeked = peekPendingEzrabAiEntry();
    const ezEntry = consumePendingEzrabAiEntry();
    if (ezEntry) {
      setAiEntryContext(ezEntry);
      if (ezEntry.mode === 'rab-generator') {
        // Entry "Mulai dengan AI" (Magic AI) → presentasi Magic AI di
        // atas percakapan kanonis yang sama.
        setPresentationMode('magic');
        setEnteredViaMagic(true);
      }
      // Step 3 Magic AI: titipkan sapaan untuk efek seed — proyek
      // dicatat dari entry (bukan closure storeProjectId, yang bisa
      // basi di callback ini); efek seed yang membandingkan dengan
      // proyek yang sedang tampil.
      const greetingText = ezEntry.greeting?.trim();
      if (greetingText) {
        setPendingGreeting({
          text: greetingText,
          suggestions: ezEntry.greetingSuggestions,
          projectId: ezEntry.projectId ?? null,
        });
      }
      clearBannerTimer();
      const remaining = peeked ? ezrabAiEntryRemainingMs(peeked.createdAt) : 60_000;
      if (remaining > 0) {
        bannerExpiryRef.current = setTimeout(() => setAiEntryContext(null), remaining);
      } else {
        setAiEntryContext(null);
      }
    }
    const entry = consumePendingAiEntry('chat_agent', { clearOnMismatch });
    const text = entry?.initialPrompt?.trim();
    if (!text) return;
    setInjectedPrompt({ text, sendMode: entry?.sendMode ?? 'prefill' });
  }, [clearBannerTimer]);
  // Jalur 1: view baru di-mount setelah navigasi — entry tujuan lain
  // dibersihkan agar prefill basi tidak muncul kembali (<60 detik).
  useEffect(() => {
    if (mountConsumeRef.current) return;
    mountConsumeRef.current = true;
    takePendingEntry(true);
  }, [takePendingEntry]);
  // Jalur 2: view SUDAH ter-mount saat entry didaftarkan (tanpa navigasi
  // ulang) — mismatch TIDAK dibersihkan: listener ini tidak boleh
  // menghapus entry permukaan lain (mis. entry ded dari switcher).
  useEffect(() => {
    const onEntry = () => takePendingEntry(false);
    window.addEventListener('ezrab:ai-entry', onEntry);
    return () => {
      window.removeEventListener('ezrab:ai-entry', onEntry);
      if (bannerExpiryRef.current) clearTimeout(bannerExpiryRef.current);
    };
  }, [takePendingEntry]);
  // Pemrosesan: tunggu percakapan siap + tidak sibuk.
  useEffect(() => {
    if (!injectedPrompt || !conversationReady || busy) return;
    if (injectedPrompt.sendMode === 'autosend') {
      const text = injectedPrompt.text;
      setInjectedPrompt(null);
      submit(text);
    } else if (!input.trim()) {
      setInput(injectedPrompt.text);
      // D-46: prefill ikut tersimpan sebagai draft — navigasi sebelum
      // mengirim tidak menghilangkan prompt titipan.
      saveDraftSoon(injectedPrompt.text);
      setInjectedPrompt(null);
      requestAnimationFrame(() => autoresize());
    }
    // Bila input sedang terisi: biarkan draft pengguna; prompt titipan
    // menunggu (tidak dihapus, tidak ditimpa) hingga input dikosongkan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [injectedPrompt, conversationReady, busy, input]);

  /* ---- Step 3 Magic AI (2026-11-26): seed sapaan pembuka ----
   * Syarat seed (semua harus benar, kalau tidak sapaan dibuang diam-
   * diam tanpa mengubah apa pun):
   *  1. Percakapan sudah siap + tidak sedang sibuk (pola yang sama
   *     dengan efek injectedPrompt di atas).
   *  2. Sapaan ditujukan ke proyek yang SEDANG tampil (entry tanpa
   *     projectId = chat global). Bila proyeknya berbeda, sapaan
   *     DITAHAN (bukan dibuang): pengguna bisa kembali ke proyek itu
   *     dan sapaan tetap disematkan di sana.
   *  3. Percakapan aktif yang ter-muat BENAR-BENAR milik proyek tampil
   *     (dicek ke store — getConversation melempar bila milik proyek
   *     lain): tanpa ini, sapaan bisa diputuskan dari `messages` basi
   *     proyek sebelumnya saat ganti proyek (transien satu commit
   *     antara efek muat-percakapan dan render berikutnya).
   *  4. Percakapan masih KOSONG (messages.length === 0): sapaan hanya
   *     pembuka percakapan baru. Riwayat yang sudah ada = momen sapaan
   *     sudah lewat → sapaan dibuang.
   * Seed SEKALI per percakapan+teks (greetingSeededRef): persist teks
   * ke store + tampilkan di state dengan followUpSuggestions agar
   * chip kategori dirender jalur yang sudah ada (tanpa perubahan
   * render). Reload sesudahnya menampilkan teks sapaan (tersimpan)
   * tanpa chip — perilaku efemeral yang sama dengan semua saran. */
  useEffect(() => {
    if (!pendingGreeting || !conversationReady || busy) return;
    const greetingProjectId = pendingGreeting.projectId ?? '__ezrab_ai_global__';
    if (greetingProjectId !== storeProjectId) return;
    if (!activeConvId) return;
    let convCurrent = false;
    try {
      convCurrent = unifiedConversationStore.getConversation(activeConvId, storeProjectId) !== null;
    } catch {
      convCurrent = false;
    }
    if (!convCurrent) return;
    const key = `${activeConvId}:${pendingGreeting.text}`;
    if (greetingSeededRef.current === key) {
      setPendingGreeting(null);
      return;
    }
    if (messages.length > 0) {
      setPendingGreeting(null);
      return;
    }
    greetingSeededRef.current = key;
    const { text, suggestions } = pendingGreeting;
    setPendingGreeting(null);
    persistMessage('assistant', text);
    setMessages((prev) => (prev.length > 0
      ? prev
      : [...prev, {
          role: 'assistant',
          content: text,
          ts: Date.now(),
          followUpSuggestions: suggestions?.length ? suggestions : undefined,
        }]));
    // Gap D (2026-11-26): sapaan membawa chip kategori — percakapan ini
    // kini menunggu jawaban jenis RAB lewat ketukan chip; submit
    // merutekannya deterministik (tryGreetingRabType) selama flag ini
    // aktif. Tanpa chip (sapaan tanpa saran) flag tetap mati.
    if (suggestions?.length) setAwaitingRabType(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingGreeting, conversationReady, busy, messages.length, activeConvId, storeProjectId]);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedMdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedMdIdx, setCopiedMdIdx] = useState<number | null>(null);
  /* Salin pesan: tombol utama menyalin TEKS BERSIH yang terbaca pengguna
     (markdownToPlainText — tanpa penanda markdown/entitas mentah; tabel
     menjadi baris " | ", matematika terbaca, isi blok kode utuh). Salin
     sumber Markdown adalah aksi TERPISAH yang disengaja (copyMsgMarkdown,
     tombol FileText) bagi yang memang butuh sintaks sumbernya. */
  const writeClipboard = (text: string, onOk: () => void) => {
    /* Tanda centang hanya bila salin BENAR-BENAR berhasil — sebelumnya
       centang tampil juga saat writeText gagal (izin clipboard ditolak,
       konteks non-HTTPS), sehingga pengguna mengira sudah tersalin. */
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(onOk).catch(() => {});
    }
  };
  const copyMsg = (idx: number, text: string) => {
    writeClipboard(markdownToPlainText(text), () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      setCopiedIdx(idx);
      copiedTimerRef.current = setTimeout(() => setCopiedIdx(null), 1500);
    });
  };
  const copyMsgMarkdown = (idx: number, text: string) => {
    writeClipboard(text, () => {
      if (copiedMdTimerRef.current) clearTimeout(copiedMdTimerRef.current);
      setCopiedMdIdx(idx);
      copiedMdTimerRef.current = setTimeout(() => setCopiedMdIdx(null), 1500);
    });
  };

  /* ---------- Transfer spreadsheet terverifikasi (§12 rekonstruksi) ----------
   * Penyisipan item RAB ke Spreadsheet adalah operasi DETERMINISTIK:
   * tidak lewat request percakapan AI, tidak membawa riwayat chat.
   * Payload terstruktur minimal dari mapper ditujukan ke project_id
   * EKSPLISIT (bukan menebak proyek aktif di store). Sukses hanya
   * diklaim sesudah outcome store membuktikan jumlah tersisip per
   * batch terkendali; kegagalan parsial dilaporkan dengan hitungan
   * akurat dan TANPA kwitansi transfer (retry aman lewat dedupe). */
  const insertRabItemsVerified = (
    items: Array<{ description: string; volume: number; unit: string }>,
    projectId: string,
    logCtx: { draftId: string; operation: string; finalizationKey?: string },
  ): {
    records: Array<{ id?: string; priceStatus?: string }>;
    inserted: number;
    total: number;
    verified: boolean;
    duplicateBlocked: boolean;
    errorCode: AiErrorCode | null;
  } => {
    // Kunci finalisasi berlaku untuk KESELURUHAN set (satu panggilan) —
    // membagi set berkunci ke beberapa batch akan membakar kunci di
    // batch pertama dan memblokir sisanya sebagai "duplikat".
    const BATCH = logCtx.finalizationKey ? Math.max(items.length, 1) : 100;
    const records: Array<{ id?: string; priceStatus?: string }> = [];
    let inserted = 0;
    const startedAt = Date.now();
    for (let i = 0; i < items.length; i += BATCH) {
      const batch = items.slice(i, i + BATCH);
      let added: Array<{ id?: string; priceStatus?: string }>;
      try {
        added = bulkAddRabItems(
          batch as never,
          projectId,
          logCtx.finalizationKey ? { finalizationKey: logCtx.finalizationKey } : undefined,
        ) as unknown as Array<{
          id?: string;
          priceStatus?: string;
        }>;
      } catch {
        const err = structuredAiError('SPREADSHEET_TRANSFER_FAILED');
        logAiDiagnostic({
          correlation_id: err.correlationId,
          project_id: projectId,
          draft_id: logCtx.draftId,
          operation: logCtx.operation,
          error_code: err.code,
          duration_ms: Date.now() - startedAt,
          retry_count: 0,
        });
        return { records, inserted, total: items.length, verified: false, duplicateBlocked: false, errorCode: err.code };
      }
      const outcome = typeof getLastBulkAddOutcome === 'function' ? getLastBulkAddOutcome() : null;
      if (outcome?.duplicate) {
        // Set identik sudah pernah diterapkan ke proyek ini (kunci
        // finalisasi store): keadaan tujuan SUDAH tercapai — bukan
        // kegagalan, tetapi juga bukan penyisipan baru. Dilaporkan
        // sebagai duplikat yang diblokir, bukan sukses baru.
        return { records, inserted, total: items.length, verified: true, duplicateBlocked: true, errorCode: null };
      }
      const proven = outcome ? outcome.insertedCount : added.length;
      inserted += proven;
      records.push(...added);
      if (
        (outcome && (outcome.projectMissing || outcome.insertedCount !== batch.length)) ||
        added.length !== batch.length
      ) {
        const err = structuredAiError('SPREADSHEET_PERSISTENCE_UNVERIFIED');
        logAiDiagnostic({
          correlation_id: err.correlationId,
          project_id: projectId,
          draft_id: logCtx.draftId,
          operation: logCtx.operation,
          error_code: err.code,
          duration_ms: Date.now() - startedAt,
          retry_count: 0,
        });
        return { records, inserted, total: items.length, verified: false, duplicateBlocked: false, errorCode: err.code };
      }
    }
    return { records, inserted, total: items.length, verified: inserted === items.length, duplicateBlocked: false, errorCode: null };
  };

  /* ---------- P0 Command Center: action button handler ---------- */
  /* ---------- P1-B/P1-E/§4.5 — helper gerbang + audit + proyek tak-terikat ---------- */
  /**
   * P1-B — Gerbang kapabilitas terpusat untuk mutasi push Chat AI.
   * Berkonsultasi ke inventaris mutasi (mutationInventory.ts) dengan
   * bit hasCapability('edit-estimate') peran aktif (peta "Admin" §4.2).
   * Penolakan memakai kalimat owner persis. KEJUJURAN (WC-06): gerbang
   * UX SISI KLIEN — peran demo/PIN bukan batas otorisasi; enforcement
   * yang sebenarnya menunggu peran server.
   */
  const authorizePushMutation = (key: string): { ok: true } | { ok: false; message: string } => {
    // Peran efektif satu sumber (2026-12-03): pilihan try-out
    // eksplisit menang; sesi PIN demo mengikuti kapabilitas PIN;
    // Tamu demo/test tanpa sesi PIN & tanpa sesi nyata = Super
    // Admin (Mode Tes owner). Resolusi non-Super-Admin tetap
    // ditolak di sini (push ke Spreadsheet tetap Admin).
    const auth = authorizeChatAiMutation(key, resolveChatWritesEnabled({
      demoWritesEnabled: hasCapability('edit-estimate'),
      explicitTryoutRole: readExplicitTryoutRole(),
      hasPinDemoSession: activeRole !== null,
      hasRealAuthSession: supabaseSession !== null,
    }));
    return auth.ok ? { ok: true } : { ok: false, message: auth.message };
  };

  /**
   * P1-E — Record audit untuk satu transfer push yang dieksekusi
   * sesudah konfirmasi. outcomeVerified=true HANYA bila
   * insertRabItemsVerified membaca balik outcome store (transfer
   * terverifikasi) — bukan klaim dari pesan sukses.
   */
  const recordPushAudit = (input: {
    operation: string;
    projectId: string;
    projectName: string;
    after: unknown;
    confirmationRef: string | null;
    ok: boolean;
    outcomeVerified: boolean;
    message: string;
  }): void => {
    appendMutationAuditRecord({
      actor: activeRole?.name ?? 'Peran demo',
      projectId: input.projectId,
      projectName: input.projectName,
      operation: input.operation,
      before: null,
      after: input.after,
      confirmationRef: input.confirmationRef,
      result: input.ok ? 'executed' : 'failed',
      outcomeVerified: input.outcomeVerified,
      verificationNote: input.outcomeVerified
        ? 'transfer-verified: insertRabItemsVerified membaca balik outcome store sebelum klaim sukses.'
        : 'transfer-gagal: tidak ada read-back sukses — lihat result/message.',
      source: 'chat-ai',
      message: input.message.slice(0, 300),
    });
  };

  /**
   * P1 §4.5 — Buat proyek untuk transfer tak-terikat SESUDAH user
   * mengonfirmasi (klik "Buat proyek & konfirmasi transfer" — klik itu
   * SENDIRI adalah konfirmasi eksplisitnya). Memakai mesin yang sama
   * dengan ensurer B5-3 lama: createProject konteks (prepend sinkron +
   * jadikan aktif), migrasi percakapan untuk efek muat-percakapan, dan
   * lewati pemulihan intake sekali untuk proyek baru. Mengembalikan
   * proyek baru, atau null bila pembuatan gagal.
   */
  const createProjectForUnboundTransfer = (
    proposedName: string,
    draftTitle: string | null | undefined,
  ): { id: string; name: string } | null => {
    let created: { id: string; name: string };
    try {
      // `as any` mengikuti pola DED (creationMethod 'ai-ded' juga di
      // luar union tipe Project — ded-ai-estimate/view.tsx).
      created = createProject({
        name: proposedName,
        status: 'draft',
        creationMethod: TEMP_PROJECT_CREATION_METHOD,
        description: tempProjectDescriptionForDraft(draftTitle),
      } as any);
    } catch {
      return null;
    }
    if (convIdRef.current) {
      pendingConversationMigrationRef.current = {
        fromProjectId: storeProjectIdRef.current,
        fromConversationId: convIdRef.current,
        toProjectId: created.id,
      };
    }
    skipIntakeRestoreForRef.current = created.id;
    return created;
  };

  /* ---------- Direct RAB: preview push + konfirmasi (W11 §11, S1-R5) ---------- */
  /**
   * Preview push hasil RAB langsung (directRab): ringkasan yang akan
   * ditulis TANPA menulis apa pun. Konfirmasi terjadi hanya lewat tombol
   * "Konfirmasi Push" (push-rab-confirm) — cermin alur transfer
   * universal (pushUniversalToSpreadsheetPreview di bawah).
   */
  const pushDirectRabToSpreadsheetPreview = () => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const r = getLastDirectRab();
    if (!r) {
      appendMsg('Tidak ada hasil RAB langsung yang aktif untuk di-push. Buat dulu dengan perintah seperti "buatkan rab rumah type 70 2 lantai" atau "buatkan rab rumah 5x10".', undefined, true);
      return;
    }
    // P1-B: gerbang kapabilitas — non-admin ditolak SEBELUM pratinjau
    // ditampilkan (tidak ada tombol konfirmasi yang mustahil ditekan).
    const cap = authorizePushMutation('PUSH_DIRECT_RAB');
    if (!cap.ok) {
      appendMsg(cap.message, undefined, true);
      return;
    }
    const existingCodes = new Set(
      ((projectRabItems || []) as Array<{ code?: string }>).map((i) => i.code).filter(Boolean) as string[]
    );
    const preview = buildDirectPushPreview(r, existingCodes);
    // P1 §4.5: tanpa proyek aktif, pratinjau tetap dibuat — tombol
    // konfirmasi menjadi "Buat proyek & konfirmasi transfer" dan
    // proposal (sidik + nama yang diusulkan + stempel waktu) disimpan
    // di pendingUnboundTransferRef. TIDAK ADA proyek yang dibuat di
    // sini — pembuatan hanya terjadi di handler konfirmasi sesudah
    // user mengklik tombol itu (konfirmasi eksplisit §6).
    if (!effProject && !preview.blocked) {
      const proposedName = tempProjectNameForDraft(r.displayLabel);
      pendingUnboundTransferRef.current = {
        kind: 'direct',
        fingerprint: directPushFingerprint(r),
        version: null,
        proposedName,
        createdAt: Date.now(),
      };
      pendingDirectPushApprovalRef.current = null;
      appendMsg(
        `${formatDirectPushPreviewMessage(r, preview, `"${proposedName}" (baru — dibuat saat konfirmasi)`)}\n\nBelum ada proyek aktif — klik "Buat proyek & konfirmasi transfer" untuk membuat proyek "${proposedName}" dan me-push hasil ini ke sana. Tanpa klik itu, tidak ada proyek yang dibuat dan tidak ada item yang ditulis.`,
        [
          { label: 'Buat proyek & konfirmasi transfer', action: { kind: 'push-rab-confirm' as const } },
          { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
        ],
      );
      return;
    }
    // G1 (cermin transfer universal): ikat approval pada hasil yang
    // DITINJAU di pratinjau ini — handler konfirmasi menolak bila sidik
    // hasil aktif saat klik berbeda. Tanpa tombol konfirmasi (BLOCKED /
    // tanpa proyek), slot dikosongkan: tidak ada approval yang tertunda.
    pendingDirectPushApprovalRef.current =
      effProject && !preview.blocked
        ? createDirectPushApprovalBinding(r, effProject.id)
        : null;
    pendingUnboundTransferRef.current = null;
    const previewActions: ChatActionButton[] = [
      ...(effProject && !preview.blocked ? [{ label: 'Konfirmasi Push', action: { kind: 'push-rab-confirm' as const } }] : []),
      { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
    ];
    appendMsg(formatDirectPushPreviewMessage(r, preview, effProject?.name ?? null), previewActions);
  };

  /**
   * Eksekusi push hasil RAB langsung (directRab) ke Spreadsheet RAB
   * proyek aktif — HANYA sesudah pratinjau + klik "Konfirmasi Push"
   * (W11 §11: satu klik tombol Push tidak lagi menulis langsung).
   * Cegah duplikat berdasarkan kode, provenance jelas, penyisipan
   * terverifikasi — sama seperti sebelumnya; yang berubah hanyalah
   * gerbang approval di kepala handler ini.
   */
  const pushDirectRabToSpreadsheet = () => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const r = getLastDirectRab();
    if (!r) {
      appendMsg('Tidak ada hasil RAB langsung yang aktif untuk di-push. Buat dulu dengan perintah seperti "buatkan rab rumah type 70 2 lantai" atau "buatkan rab rumah 5x10".', undefined, true);
      return;
    }
    // P1-B: gerbang kapabilitas di konfirmasi (juga digerbang di
    // pratinjau — peran bisa berganti di antara keduanya).
    const cap = authorizePushMutation('PUSH_DIRECT_RAB');
    if (!cap.ok) {
      appendMsg(cap.message, undefined, true);
      return;
    }
    // P1 §4.5: tanpa proyek aktif, konfirmasi ini adalah proposal
    // transfer tak-terikat — validasi proposal (sidik + TTL 10 menit),
    // lalu buat proyeknya. Klik tombol "Buat proyek & konfirmasi
    // transfer" SENDIRI adalah konfirmasi eksplisitnya; proposal yang
    // kedaluwarsa / hasil yang berubah → tolak, pratinjau baru wajib.
    let targetProject: { id: string; name: string } | null = effProject;
    let confirmationRef: string | null = null;
    let unboundCreated = false;
    if (!targetProject) {
      const proposal = pendingUnboundTransferRef.current;
      if (!proposal || proposal.kind !== 'direct') {
        appendMsg(`Tidak ada proyek aktif. Buat atau buka proyek dulu di menu Proyek, lalu klik "Push ke Spreadsheet RAB" lagi. (Kode: ${structuredAiError('ACTIVE_PROJECT_NOT_FOUND').code})`, undefined, true);
        return;
      }
      if (proposal.fingerprint !== directPushFingerprint(r)) {
        pendingUnboundTransferRef.current = null;
        appendMsg('Hasil RAB berubah sejak pratinjau dibuat — proposal pembuatan proyek dibatalkan. Buat pratinjau baru lewat "Push ke Spreadsheet RAB", lalu konfirmasi dari pratinjau itu.', undefined, true);
        return;
      }
      if (Date.now() > proposal.createdAt + DIRECT_COMMAND_CONFIRM_TTL_MS) {
        pendingUnboundTransferRef.current = null;
        appendMsg('Proposal pembuatan proyek sudah kedaluwarsa (10 menit). Buat pratinjau baru lewat "Push ke Spreadsheet RAB", lalu konfirmasi dari pratinjau itu.', undefined, true);
        return;
      }
      const created = createProjectForUnboundTransfer(proposal.proposedName, r.displayLabel);
      if (!created) {
        appendMsg('Proyek baru gagal dibuat — tidak ada item yang di-push. Coba lagi atau buat proyek manual lewat menu Proyek.', undefined, true);
        return;
      }
      pendingUnboundTransferRef.current = null;
      confirmationRef = proposal.fingerprint;
      unboundCreated = true;
      targetProject = created;
    }
    // G1 (cermin transfer universal) — pengikatan approval push:
    // konfirmasi hanya berlaku untuk hasil yang DITINJAU di pratinjau
    // (sidik isi + TTL 10 menit). Hasil yang berubah sesudah pratinjau
    // MEMBATALKAN approval. Cek ini terjadi SEBELUM payload/tulis apa
    // pun — penolakan tidak menyentuh spreadsheet (satu-satunya
    // tulisan adalah pesan penolakan di chat). Approval yang ditolak
    // hangus: pratinjau baru wajib dibuat sebelum konfirmasi
    // berikutnya. Approval yang dipakai untuk push sukses /
    // duplikat-terblokir JUGA hangus (sekali pakai) sehingga klik
    // ganda tombol konfirmasi tidak pernah menulis dua kali.
    // Aliran tak-terikat MELEWATI cek ini — proposal §4.5 di atas
    // adalah approval-nya (sidik + TTL yang sama).
    if (!unboundCreated) {
      confirmationRef = pendingDirectPushApprovalRef.current?.fingerprint ?? null;
      const approval = checkDirectPushApprovalBinding(pendingDirectPushApprovalRef.current, r, targetProject.id);
      if (!approval.ok) {
        pendingDirectPushApprovalRef.current = null;
        appendMsg(`${approval.message} Tidak ada item yang di-push — buat pratinjau baru lewat "Push ke Spreadsheet RAB", lalu konfirmasi dari pratinjau itu.`, undefined, true);
        return;
      }
    }
    const existingCodes = new Set(
      ((projectRabItems || []) as Array<{ code?: string }>).map((i) => i.code).filter(Boolean) as string[]
    );
    // Perbaikan 2026-10-27 (keluhan user: push ke spreadsheet = Rp0):
    // harga ikut ter-push dari calc.items dengan status jujur — lihat
    // directRabPush.ts (modul murni, dites langsung). Payload lama tidak
    // membawa harga + memaksa PRICE_UNRESOLVED sehingga factory
    // meng-nol-kan semua, termasuk item berharga resmi (3.7.4).
    const payload = mapDirectRabPushItems(r);
    const newItems = payload.filter((p) => !existingCodes.has(p.code));
    const dupCount = payload.length - newItems.length;
    if (newItems.length === 0) {
      appendMsg(`Semua ${payload.length} item RAB ${r.displayLabel} sudah ada di Spreadsheet RAB proyek "${targetProject.name}" (duplikat dicegah).`, [
        { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
      ]);
      return;
    }
    // Transfer terverifikasi (§12): tujuan proyek EKSPLISIT + outcome
    // store dibaca balik sebelum klaim sukses diucapkan.
    const res = insertRabItemsVerified(newItems, targetProject.id, {
      draftId: `direct-${r.displayLabel}`,
      operation: 'push-direct-rab',
      finalizationKey: buildFinalizationKey(targetProject.id, newItems as never),
    });
    if (res.duplicateBlocked && res.inserted === 0) {
      // G1: approval sekali pakai — keadaan tujuan sudah tercapai.
      pendingDirectPushApprovalRef.current = null;
      // P1-E: keadaan tujuan tercapai (idempotent) tetap dicatat.
      recordPushAudit({
        operation: 'PUSH_DIRECT_RAB',
        projectId: targetProject.id,
        projectName: targetProject.name,
        after: { displayLabel: r.displayLabel, pushed: 0, skipped: dupCount + res.total, duplicateBlocked: true },
        confirmationRef,
        ok: true,
        outcomeVerified: true,
        message: `Hasil RAB ${r.displayLabel} sudah ada di Spreadsheet RAB proyek "${targetProject.name}" (duplikat diblokir).`,
      });
      appendMsg(
        `${structuredAiError('DUPLICATE_TRANSFER_BLOCKED').message} Hasil RAB ${r.displayLabel} ini sudah ada di Spreadsheet RAB proyek "${targetProject.name}". (Kode: DUPLICATE_TRANSFER_BLOCKED)`,
        [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }],
      );
      return;
    }
    if (!res.verified) {
      // P1-E: transfer parsial/gagal tetap dicatat (sebagian item bisa
      // sudah tertulis — jejak jujur, bukan klaim sukses).
      recordPushAudit({
        operation: 'PUSH_DIRECT_RAB',
        projectId: targetProject.id,
        projectName: targetProject.name,
        after: { displayLabel: r.displayLabel, inserted: res.inserted, total: res.total, errorCode: res.errorCode ?? null },
        confirmationRef,
        ok: false,
        outcomeVerified: false,
        message: `Transfer push direct RAB ${r.displayLabel} tidak terverifikasi (${res.inserted}/${res.total} item).`,
      });
      appendMsg(
        res.inserted > 0
          ? `Transfer parsial: ${res.inserted} dari ${res.total} item terverifikasi masuk ke Spreadsheet RAB proyek "${targetProject.name}" — sisanya belum. Klik "Push ke Spreadsheet RAB" lagi untuk melanjutkan; item yang sudah masuk tidak akan digandakan. (Kode: ${res.errorCode})`
          : `${structuredAiError(res.errorCode ?? 'SPREADSHEET_TRANSFER_FAILED').message} (Kode: ${res.errorCode})`,
        undefined,
        true,
      );
      return;
    }
    const added = res.records;
    // G1: approval sekali pakai — sudah dipakai untuk push ini.
    pendingDirectPushApprovalRef.current = null;
    // P1-E: record audit transfer terverifikasi.
    recordPushAudit({
      operation: 'PUSH_DIRECT_RAB',
      projectId: targetProject.id,
      projectName: targetProject.name,
      after: { displayLabel: r.displayLabel, pushed: added.length, skipped: dupCount, unboundCreated },
      confirmationRef,
      ok: true,
      outcomeVerified: true,
      message: `${added.length} item RAB ${r.displayLabel} berhasil di-push ke Spreadsheet RAB proyek "${targetProject.name}".`,
    });
    appendMsg(
      `✅ ${added.length} item RAB ${r.displayLabel} (${r.floors} lantai) berhasil di-push ke Spreadsheet RAB proyek "${targetProject.name}" (terverifikasi tersimpan).` +
        (dupCount > 0 ? ` ${dupCount} item dilewati karena sudah ada.` : '') +
        // Pesan jujur pasca-perbaikan 2026-10-27: harga ikut ter-push
        // sesuai statusnya (bukan lagi "tidak ikut ter-push" ala S10).
        // Estimasi tampil "Perlu verifikasi" di spreadsheet — bukan
        // harga resmi; yang belum berharga tetap "Harga belum diisi".
        ` Harga ikut ter-push: ${added.filter((a) => a.priceStatus === 'PRICE_RESOLVED').length} resmi AHSP, ${added.filter((a) => a.priceStatus === 'PRICE_ESTIMATED').length} estimasi (perlu verifikasi, bukan harga resmi), ${added.filter((a) => a.priceStatus === 'PRICE_UNRESOLVED').length} belum berharga.`,
      [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }]
    );
  };

  /* ---------- Live fix 2026-11-15 (workstream 3): transfer jawaban AHSP ---------- */
  /**
   * Push item AHSP teratas dari SATU jawaban asisten ke Spreadsheet RAB
   * proyek aktif. Menutup temuan uji live Magic AI → 'Lanjutkan di Chat
   * AI': jawaban model berupa teks hasil pencarian AHSP tidak punya
   * jalur apa pun ke spreadsheet (hanya tombol salin; draft universal
   * tidak terbentuk dari pertanyaan harga bebas).
   *
   * Pola konfirmasi transfer jawaban (Fast Track §3, P1-04/P1-05):
   * DUA LANGKAH dengan pratinjau terikat — klik pertama menampilkan
   * persis nilai yang akan ditulis (jumlah, nama/kode, volume, harga,
   * proyek tujuan) + mengusulkan slot konfirmasi terikat sidik (pola
   * perintah langsung: sidik + TTL 10 menit + sekali pakai); tombol
   * "Konfirmasi tambah ke Spreadsheet" merekomputasi rencana segar
   * dan mengklaim slot — nilai berubah / kedaluwarsa / sudah dipakai
   * → klaim gagal, tidak ada yang ditulis. Dedup berdasarkan kode,
   * penyisipan lewat insertRabItemsVerified yang sama. Keputusan (kode
   * + volume + harga) seluruhnya di chatAnswerTransfer (modul murni,
   * dites) — handler ini hanya wiring React/store:
   * - kode dari format kanonis jawaban; harga di-resolve ulang dari
   *   resolver resmi (bukan angka di teks jawaban);
   * - volume dari pesan pengguna sebelumnya; tanpa volume → diblokir
   *   dengan pesan jelas (tidak pernah dikarang);
   * - hanya item TERATAS yang ditransfer (item jawaban adalah alternatif
   *   berperingkat, bukan satu set RAB — varian lain dilaporkan, bukan
   *   ikut ditransfer).
   */
  /**
   * Hasil persiapan transfer jawaban (dipakai bersama pratinjau +
   * konfirmasi — rencana DIREKOMPUTASI SEGAR di kedua langkah, bukan
   * dibawa dari pratinjau: nilai saat konfirmasi adalah nilai yang
   * dieksekusi, dan sidik membuktikan nilainya sama dengan yang
   * ditinjau pengguna).
   */
  type AnswerTransferPrep =
    | { ok: true; codes: string[]; quantity: RequestedQuantity; plan: AnswerTransferPlan; newItems: ChatAnswerPushItem[]; dupCount: number }
    | { ok: false; message: string; actions?: ChatActionButton[]; isError: boolean }
    | { ok: 'silent' };

  const prepareAnswerTransfer = (msgIndex: number): AnswerTransferPrep => {
    const msg = messages[msgIndex];
    if (!msg) return { ok: 'silent' };
    const codes = extractAhspCodesFromAnswer(msg.content);
    if (codes.length === 0) return { ok: 'silent' };
    // P1-B: gerbang kapabilitas — transfer jawaban adalah mutasi
    // persisten Chat AI (WC-01); non-admin ditolak dengan kalimat owner.
    // Dicek di KEDUA langkah (pratinjau + konfirmasi): peran bisa
    // berganti di antara keduanya.
    const cap = authorizePushMutation('PUSH_ANSWER_ITEMS');
    if (!cap.ok) {
      return { ok: false, message: cap.message, isError: true };
    }
    if (!effProject) {
      return { ok: false, message: `Tidak ada proyek aktif. Buat atau buka proyek dulu di menu Proyek, lalu klik "Tambah ke Spreadsheet" lagi. (Kode: ${structuredAiError('ACTIVE_PROJECT_NOT_FOUND').code})`, isError: true };
    }
    const quantity = parseRequestedQuantity(findPrecedingUserText(messages, msgIndex));
    if (!quantity) {
      return {
        ok: false,
        message: `Volume belum terbaca dari pertanyaan Anda — item teratas jawaban ini adalah [${codes[0]}]. Sebutkan volumenya (mis. "10 m2") lalu klik "Tambah ke Spreadsheet" lagi. Volume tidak pernah dikarang.`,
        isError: true,
      };
    }
    const plan = buildAnswerTransfer(codes, quantity);
    if (plan.items.length === 0) {
      const reasons: string[] = [];
      if (plan.unknownCodes.length > 0) reasons.push(`kode ${plan.unknownCodes.join(', ')} tidak ditemukan di katalog AHSP 2026 resmi`);
      if (plan.unitMismatchCodes.length > 0) reasons.push(`satuan ${plan.unitMismatchCodes.join(', ')} tidak cocok dengan volume ${quantity.volume} ${quantity.unit} (tanpa konversi diam-diam)`);
      return { ok: false, message: `Tidak ada item yang dapat ditransfer${reasons.length > 0 ? `: ${reasons.join('; ')}` : '.'}`, isError: true };
    }
    const existingCodes = new Set(
      ((projectRabItems || []) as Array<{ code?: string }>).map((i) => i.code).filter(Boolean) as string[]
    );
    const newItems = plan.items.filter((p) => !existingCodes.has(p.code));
    const dupCount = plan.items.length - newItems.length;
    if (newItems.length === 0) {
      return {
        ok: false,
        message: `Item [${plan.topCode}] sudah ada di Spreadsheet RAB proyek "${effProject.name}" (duplikat dicegah).`,
        actions: [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }],
        isError: false,
      };
    }
    return { ok: true, codes, quantity, plan, newItems, dupCount };
  };

  /**
   * LANGKAH 1 — Pratinjau transfer jawaban (klik "Tambah ke
   * Spreadsheet" pada jawaban). Menampilkan PERSIS nilai yang akan
   * ditulis + mengusulkan slot konfirmasi terikat sidik (pola
   * perintah langsung: sidik + TTL 10 menit + sekali pakai). TIDAK
   * MENULIS apa pun — penulisan hanya di confirmAnswerItemsPush.
   */
  const pushAnswerItemsToSpreadsheet = (msgIndex: number) => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const prep = prepareAnswerTransfer(msgIndex);
    if (prep.ok === 'silent') return;
    if (prep.ok === false) {
      appendMsg(prep.message, prep.actions, prep.isError);
      return;
    }
    if (!effProject) return; // prepare sudah menjamin proyek ada
    proposeUiActionConfirmation('PUSH_ANSWER_ITEMS', buildAnswerPushFingerprint(prep.newItems, effProject.id));
    appendMsg(formatAnswerPushPreviewMessage(prep.plan, prep.newItems, prep.dupCount, effProject.name), [
      { label: 'Konfirmasi tambah ke Spreadsheet', action: { kind: 'push-answer-items-confirm', msgIndex } },
    ]);
  };

  /**
   * LANGKAH 2 — Konfirmasi transfer jawaban (tombol pada pesan
   * pratinjau). Rencana direkomputasi SEGAR lalu sidiknya diklaim:
   * nilai berubah / proyek berganti / kedaluwarsa / sudah dipakai →
   * klaim gagal → TIDAK ADA yang ditulis, pengguna diminta membuat
   * pratinjau baru. Nilai yang dieksekusi adalah nilai segar yang
   * sidiknya cocok dengan pratinjau — tidak pernah nilai basi.
   */
  const confirmAnswerItemsPush = (msgIndex: number) => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const prep = prepareAnswerTransfer(msgIndex);
    if (prep.ok === 'silent') return;
    if (prep.ok === false) {
      appendMsg(prep.message, prep.actions, prep.isError);
      return;
    }
    if (!effProject) return; // prepare sudah menjamin proyek ada
    const { plan, newItems, dupCount, quantity } = prep;
    if (!claimUiActionConfirmation('PUSH_ANSWER_ITEMS', buildAnswerPushFingerprint(newItems, effProject.id))) {
      appendMsg(
        'Pratinjau tambah ke Spreadsheet ini sudah tidak berlaku — nilainya berubah, proyek berganti, sudah dipakai, atau kedaluwarsa (lebih dari 10 menit). Tidak ada item yang ditulis. Klik "Tambah ke Spreadsheet" lagi pada jawaban itu untuk pratinjau baru.',
        undefined,
        true,
      );
      return;
    }
    const res = insertRabItemsVerified(newItems, effProject.id, {
      draftId: `chat-answer-${msgIndex}`,
      operation: 'push-chat-answer-items',
      finalizationKey: buildFinalizationKey(effProject.id, newItems as never),
    });
    // P1-E: referensi konfirmasi = sidik pratinjau yang diklaim
    // (pratinjau terikat — bukan lagi klik tombol implisit).
    const answerConfirmationRef = takeUiActionConfirmationRef('PUSH_ANSWER_ITEMS') ?? `answer-transfer:${msgIndex}:${plan.topCode}`;
    if (res.duplicateBlocked && res.inserted === 0) {
      recordPushAudit({
        operation: 'PUSH_ANSWER_ITEMS',
        projectId: effProject.id,
        projectName: effProject.name,
        after: { topCode: plan.topCode, pushed: 0, duplicateBlocked: true },
        confirmationRef: answerConfirmationRef,
        ok: true,
        outcomeVerified: true,
        message: `Item [${plan.topCode}] sudah ada di Spreadsheet RAB proyek "${effProject.name}" (duplikat diblokir).`,
      });
      appendMsg(
        `${structuredAiError('DUPLICATE_TRANSFER_BLOCKED').message} Item [${plan.topCode}] ini sudah ada di Spreadsheet RAB proyek "${effProject.name}". (Kode: DUPLICATE_TRANSFER_BLOCKED)`,
        [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }],
      );
      return;
    }
    if (!res.verified) {
      recordPushAudit({
        operation: 'PUSH_ANSWER_ITEMS',
        projectId: effProject.id,
        projectName: effProject.name,
        after: { topCode: plan.topCode, inserted: res.inserted, total: res.total, errorCode: res.errorCode ?? null },
        confirmationRef: answerConfirmationRef,
        ok: false,
        outcomeVerified: false,
        message: `Transfer item jawaban [${plan.topCode}] tidak terverifikasi (${res.inserted}/${res.total} item).`,
      });
      appendMsg(
        res.inserted > 0
          ? `Transfer parsial: ${res.inserted} dari ${res.total} item terverifikasi masuk ke Spreadsheet RAB proyek "${effProject.name}" — sisanya belum. Klik "Tambah ke Spreadsheet" lagi untuk melanjutkan; item yang sudah masuk tidak akan digandakan. (Kode: ${res.errorCode})`
          : `${structuredAiError(res.errorCode ?? 'SPREADSHEET_TRANSFER_FAILED').message} (Kode: ${res.errorCode})`,
        undefined,
        true,
      );
      return;
    }
    const added = res.records;
    const first = newItems[0];
    // P1-E: record audit transfer jawaban terverifikasi.
    recordPushAudit({
      operation: 'PUSH_ANSWER_ITEMS',
      projectId: effProject.id,
      projectName: effProject.name,
      after: { topCode: plan.topCode, pushed: added.length, volume: first.volume, unit: first.unit },
      confirmationRef: answerConfirmationRef,
      ok: true,
      outcomeVerified: true,
      message: `Item [${plan.topCode}] berhasil ditambahkan ke Spreadsheet RAB proyek "${effProject.name}".`,
    });
    appendMsg(
      `✅ Item [${plan.topCode}] ${first.description.replace(/^\[Chat AI\] /, '')} — ${first.volume} ${first.unit} — berhasil ditambahkan ke Spreadsheet RAB proyek "${effProject.name}" (terverifikasi tersimpan).` +
        (dupCount > 0 ? ` ${dupCount} item dilewati karena sudah ada.` : '') +
        ` Harga ikut ter-push: ${added.filter((a) => a.priceStatus === 'PRICE_RESOLVED').length} resmi AHSP, ${added.filter((a) => a.priceStatus === 'PRICE_ESTIMATED').length} estimasi (perlu verifikasi, bukan harga resmi), ${added.filter((a) => a.priceStatus === 'PRICE_UNRESOLVED').length} belum berharga.` +
        (plan.skippedAlternatives > 0 ? ` ${plan.skippedAlternatives} varian lain di jawaban tidak ikut — hanya item teratas yang ditransfer; bila ingin varian lain (mis. rasio 1:4), sebutkan spesifikasinya.` : '') +
        (plan.unknownCodes.length > 0 ? ` Kode ${plan.unknownCodes.join(', ')} dilewati (tidak ditemukan di katalog).` : '') +
        (plan.unitMismatchCodes.length > 0 ? ` Kode ${plan.unitMismatchCodes.join(', ')} dilewati (satuan tidak cocok dengan ${quantity.volume} ${quantity.unit}).` : ''),
      [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }]
    );
  };

  /* ---------- Universal Direct RAB: preview transfer + konfirmasi ---------- */
  /**
   * Preview transfer draft universal: hitungan dan daftar perbaikan TANPA
   * menulis apa pun. Konfirmasi terjadi hanya lewat tombol
   * "Konfirmasi Transfer" (push-universal-confirm).
   */
  const pushUniversalToSpreadsheetPreview = () => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const d = getLastUniversalDraft(effProject?.id);
    if (!d) {
      appendMsg('Tidak ada draft RAB universal yang aktif untuk di-push. Buat dulu dengan perintah seperti "buatkan RAB jalan paving 300 m2" atau "buatkan RAB drainase U-Ditch 500 m".', undefined, true);
      return;
    }
    // P1-B: gerbang kapabilitas — non-admin ditolak SEBELUM pratinjau
    // ditampilkan (tidak ada tombol konfirmasi yang mustahil ditekan).
    const cap = authorizePushMutation('PUSH_UNIVERSAL');
    if (!cap.ok) {
      appendMsg(cap.message, undefined, true);
      return;
    }
    const preview = buildPushPreview(d);
    const readiness = draftReadiness(d);
    // D5 (2026-11-26, perintah owner): draft OVER yang menunggu jawaban
    // budget — pratinjau tetap ditampilkan (read-only), tapi TIDAK ADA
    // tombol konfirmasi transfer sampai pertanyaan dijawab.
    const overPending = d.budgetDecisionPending === true && overBudgetDecision(d) != null;
    // P1 §4.5: tanpa proyek aktif, pratinjau tetap dibuat — tombol
    // konfirmasi menjadi "Buat proyek & konfirmasi transfer" dan
    // proposal (sidik + versi + nama yang diusulkan + stempel waktu)
    // disimpan di pendingUnboundTransferRef. TIDAK ADA proyek yang
    // dibuat di sini — pembuatan hanya terjadi di handler konfirmasi
    // sesudah user mengklik tombol itu (konfirmasi eksplisit §6).
    if (!effProject && readiness.status !== 'BLOCKED' && !overPending) {
      const proposedName = tempProjectNameForDraft(d.title);
      pendingUnboundTransferRef.current = {
        kind: 'universal',
        fingerprint: draftFingerprint(d),
        version: d.version,
        proposedName,
        createdAt: Date.now(),
      };
      pendingTransferApprovalRef.current = null;
      appendMsg(
        `${formatPushPreviewMessage(d, preview, `"${proposedName}" (baru — dibuat saat konfirmasi)`)}\n\nBelum ada proyek aktif — klik "Buat proyek & konfirmasi transfer" untuk membuat proyek "${proposedName}" dan mentransfer draft ini ke sana. Tanpa klik itu, tidak ada proyek yang dibuat dan tidak ada item yang ditulis.`,
        [
          { label: 'Buat proyek & konfirmasi transfer', action: { kind: 'push-universal-confirm' as const } },
          { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
        ],
      );
      return;
    }
    // G1 (K-04): ikat approval pada draft yang DITINJAU di pratinjau
    // ini — handler konfirmasi menolak bila versi/sidik draft aktif
    // saat klik berbeda. Tanpa tombol konfirmasi (BLOCKED / tanpa
    // proyek), slot dikosongkan: tidak ada approval yang tertunda.
    pendingTransferApprovalRef.current =
      effProject && readiness.status !== 'BLOCKED' && !overPending
        ? createTransferApprovalBinding(d, effProject.id)
        : null;
    pendingUnboundTransferRef.current = null;
    const previewActions: ChatActionButton[] = [
      ...(effProject && readiness.status !== 'BLOCKED' && !overPending ? [{ label: 'Konfirmasi Transfer', action: { kind: 'push-universal-confirm' as const } }] : []),
      { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
    ];
    appendMsg(
      formatPushPreviewMessage(d, preview, effProject?.name ?? null) +
        (overPending
          ? '\n\nDraft ini BELUM bisa ditransfer — total melebihi anggaran dan pertanyaan budget belum dijawab. Jawab dulu di chat (kurangi lingkup / tambah budget / ganti spek).'
          : ''),
      previewActions
    );
  };

  /**
   * Eksekusi transfer draft universal ke Spreadsheet proyek aktif.
   * Provenance dipertahankan (factory kini meneruskan priceSourceKind /
   * label / explanation / mappingStatus / priceSourceName); item belum
   * berharga masuk sebagai PRICE_UNRESOLVED. Idempotensi: versi draft
   * yang sama ke proyek yang sama tidak ditulis dua kali; duplikat
   * berdasarkan kode+uraian dilewati dan dilaporkan.
   */
  const pushUniversalToSpreadsheet = () => {
    // Pacing (2026-11-28): pratinjau/konfirmasi push membawa hasil RAB —
    // tampil lewat gerbang minimum-display kurva RAB (5–20 dtk), bukan instan.
    const appendMsg = (content: string, actions?: ChatActionButton[], isError = false) => {
      void postLocalAssistantPaced(content, { actions, isError, kind: 'rab' });
    };
    const d = getLastUniversalDraft(effProject?.id);
    if (!d) {
      appendMsg('Tidak ada draft RAB universal yang aktif untuk di-push.', undefined, true);
      return;
    }
    // P1-B: gerbang kapabilitas di konfirmasi (juga digerbang di
    // pratinjau — peran bisa berganti di antara keduanya).
    const cap = authorizePushMutation('PUSH_UNIVERSAL');
    if (!cap.ok) {
      appendMsg(cap.message, undefined, true);
      return;
    }
    // P1 §4.5: tanpa proyek aktif, konfirmasi ini adalah proposal
    // transfer tak-terikat — validasi proposal (sidik + versi + TTL
    // 10 menit), lalu buat proyeknya. Klik tombol "Buat proyek &
    // konfirmasi transfer" SENDIRI adalah konfirmasi eksplisitnya;
    // proposal yang kedaluwarsa / draft yang berubah → tolak,
    // pratinjau baru wajib. Draft diikat + dipersistenkan ke proyek
    // baru SEBELUM transfer (agar dapat dipulihkan bila transfer
    // gagal di tengah jalan).
    let targetProject: { id: string; name: string } | null = effProject;
    let confirmationRef: string | null = null;
    let unboundCreated = false;
    if (!targetProject) {
      const proposal = pendingUnboundTransferRef.current;
      if (!proposal || proposal.kind !== 'universal') {
        appendMsg(`Tidak ada proyek aktif. Buat atau buka proyek dulu di menu Proyek, lalu klik "Push ke Spreadsheet" lagi. (Kode: ${structuredAiError('ACTIVE_PROJECT_NOT_FOUND').code})`, undefined, true);
        return;
      }
      if (proposal.fingerprint !== draftFingerprint(d) || proposal.version !== d.version) {
        pendingUnboundTransferRef.current = null;
        appendMsg('Draft berubah sejak pratinjau dibuat — proposal pembuatan proyek dibatalkan. Buat pratinjau baru lewat "Push ke Spreadsheet", lalu konfirmasi dari pratinjau itu.', undefined, true);
        return;
      }
      if (Date.now() > proposal.createdAt + DIRECT_COMMAND_CONFIRM_TTL_MS) {
        pendingUnboundTransferRef.current = null;
        appendMsg('Proposal pembuatan proyek sudah kedaluwarsa (10 menit). Buat pratinjau baru lewat "Push ke Spreadsheet", lalu konfirmasi dari pratinjau itu.', undefined, true);
        return;
      }
      const created = createProjectForUnboundTransfer(proposal.proposedName, d.title);
      if (!created) {
        appendMsg('Proyek baru gagal dibuat — tidak ada item yang ditransfer. Coba lagi atau buat proyek manual lewat menu Proyek.', undefined, true);
        return;
      }
      pendingUnboundTransferRef.current = null;
      confirmationRef = proposal.fingerprint;
      unboundCreated = true;
      targetProject = created;
      setLastUniversalDraft(d, created.id);
      try {
        const saved = saveDraft({
          draft: d,
          projectId: created.id,
          conversationId: convIdRef.current,
          workflowStage: 'autosave',
          savedBy: 'autosave',
        });
        if (saved.ok) draftUpdatedAtRef.current = saved.updatedAt;
      } catch {
        /* persist gagal — transfer tetap jalan; receipt dicoba lagi di bawah */
      }
    }
    if (d.lastTransfer && d.lastTransfer.projectId === targetProject.id && d.lastTransfer.version === d.version) {
      appendMsg(`Draft "${d.title}" versi ${d.version} sudah ditransfer ke proyek "${targetProject.name}" (${d.lastTransfer.pushed} item) — tidak ada penulisan ganda. (Kode: ${structuredAiError('DUPLICATE_TRANSFER_BLOCKED').code})`, [
        { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
      ]);
      return;
    }
    // G1 (K-04) — pengikatan approval transfer: konfirmasi hanya
    // berlaku untuk draft yang DITINJAU di pratinjau (versi + sidik
    // isi + TTL 10 menit, pola ChangePlan operations.ts). Draft yang
    // berubah sesudah pratinjau MEMBATALKAN approval. Cek ini terjadi
    // SEBELUM validateTransfer/payload/tulis apa pun — penolakan
    // tidak menyentuh draft maupun spreadsheet (satu-satunya tulisan
    // adalah pesan penolakan di chat, sama seperti jalur penolakan
    // lain di handler ini). Approval yang ditolak hangus: pratinjau
    // baru wajib dibuat sebelum konfirmasi berikutnya.
    // Aliran tak-terikat MELEWATI cek ini — proposal §4.5 di atas
    // adalah approval-nya (sidik + versi + TTL yang sama).
    if (!unboundCreated) {
      confirmationRef = pendingTransferApprovalRef.current?.fingerprint ?? null;
      const approval = checkTransferApprovalBinding(pendingTransferApprovalRef.current, d, targetProject.id);
      if (!approval.ok) {
        pendingTransferApprovalRef.current = null;
        appendMsg(`${approval.message} Tidak ada item yang ditransfer — buat pratinjau baru lewat "Push ke Spreadsheet", lalu konfirmasi dari pratinjau itu.`, undefined, true);
        return;
      }
    }
    // P1 §4.5: persist receipt — aliran tak-terikat tidak bisa memakai
    // persistActiveDraft (ia membaca effProject dari closure yang
    // masih null) sehingga saveDraft dipanggil langsung ke proyek
    // baru. Proyek baru tidak punya record lama — tanpa penjaga
    // expectedUpdatedAt (cermin simpan ensurer lama).
    const persistTransferReceipt = () => {
      if (!unboundCreated) {
        persistActiveDraft('transferred', 'transfer');
        return;
      }
      try {
        const saved = saveDraft({
          draft: d,
          projectId: targetProject.id,
          conversationId: convIdRef.current,
          workflowStage: 'transferred',
          savedBy: 'transfer',
        });
        if (saved.ok) draftUpdatedAtRef.current = saved.updatedAt;
      } catch {
        /* receipt tidak tersimpan — draft in-memory tetap bertanda transferred */
      }
    };
    // Guard transfer (hardening): draft BLOCKED ditolak dengan pesan ramah
    // SEBELUM buildPushPayload (yang melempar untuk draft BLOCKED). Duplikat
    // dibiarkan jatuh ke cabang di atas agar pesannya tetap spesifik.
    const validation = validateTransfer(d, targetProject.id);
    if (!validation.allowed && !validation.duplicate) {
      appendMsg(`Draft "${d.title}" belum dapat ditransfer: ${validation.reasons.join('; ')}. Lengkapi spesifikasi yang diminta, lalu coba lagi dari preview.`, undefined, true);
      return;
    }
    let payload;
    try {
      payload = buildPushPayload(d);
    } catch (e) {
      appendMsg(`Draft "${d.title}" belum dapat ditransfer: ${(e as Error).message} — draft tetap tersimpan dan bisa dicoba lagi setelah spesifikasi dilengkapi.`, undefined, true);
      return;
    }
    const { newItems, dupCount } = dedupePushPayload(payload, (projectRabItems || []) as Array<{ code?: string; description?: string }>);
    if (newItems.length === 0) {
      appendMsg(`Semua ${payload.length} item draft "${d.title}" sudah ada di Spreadsheet RAB proyek "${targetProject.name}" (duplikat dicegah).`, [
        { label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } },
      ]);
      return;
    }
    // Transfer terverifikasi (§12): tujuan proyek EKSPLISIT + outcome
    // store dibaca balik. Kwitansi transfer (lastTransfer) HANYA dicatat
    // bila seluruh payload terverifikasi tersimpan — kegagalan parsial
    // tidak menandai draft sebagai sudah ditransfer.
    const res = insertRabItemsVerified(newItems, targetProject.id, {
      draftId: `universal-v${d.version}`,
      operation: 'push-universal-rab',
      finalizationKey: buildFinalizationKey(targetProject.id, newItems as never),
    });
    if (res.duplicateBlocked && res.inserted === 0) {
      // Keadaan tujuan sudah tercapai dari transfer sebelumnya —
      // catat kwitansi agar alur berikutnya konsisten, laporkan jujur
      // sebagai duplikat yang diblokir (bukan penyisipan baru).
      d.lastTransfer = { projectId: targetProject.id, version: d.version, pushed: 0, skipped: dupCount + res.total, at: new Date().toISOString() };
      setLastUniversalDraft(d, targetProject.id);
      // G1: approval sekali pakai — keadaan tujuan sudah tercapai.
      pendingTransferApprovalRef.current = null;
      // §2/§4: receipt nyata (keadaan tujuan sudah tercapai) ikut
      // dipersistenkan agar status transferred bertahan lintas refresh.
      persistTransferReceipt();
      syncTransferredMark(d.lastTransfer);
      // FASE 5 — receipt ikut tercatat di trail audit registry tool.
      recordTransferReceipt({ projectId: targetProject.id, draftVersion: d.version, draftTitle: d.title, pushed: 0, skipped: dupCount + res.total, conversationId: convIdRef.current ?? null });
      // P1-E: keadaan tujuan tercapai (idempotent) tetap dicatat.
      recordPushAudit({
        operation: 'PUSH_UNIVERSAL',
        projectId: targetProject.id,
        projectName: targetProject.name,
        after: { draftTitle: d.title, version: d.version, pushed: 0, skipped: dupCount + res.total, duplicateBlocked: true, unboundCreated },
        confirmationRef,
        ok: true,
        outcomeVerified: true,
        message: `Draft "${d.title}" v${d.version} sudah tersimpan di Spreadsheet RAB proyek "${targetProject.name}" (duplikat diblokir).`,
      });
      // FASE 6 — keadaan tujuan sudah tercapai = langkah transfer-draft
      // rencana selesai (ditandai dari outcome nyata, bukan teks pesan).
      updateAgentPlan((p) => markTransferStepCompleted(p, `Draft "${d.title}" v${d.version} sudah tersimpan di Spreadsheet RAB (transfer terverifikasi sebelumnya — tidak ada penulisan ganda).`));
      appendMsg(
        `${structuredAiError('DUPLICATE_TRANSFER_BLOCKED').message} Draft "${d.title}" versi ${d.version} sudah tersimpan di Spreadsheet RAB proyek "${targetProject.name}". (Kode: DUPLICATE_TRANSFER_BLOCKED)`,
        [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }],
      );
      return;
    }
    if (!res.verified) {
      // P1-E: transfer parsial/gagal tetap dicatat (sebagian item bisa
      // sudah tertulis — jejak jujur, bukan klaim sukses).
      recordPushAudit({
        operation: 'PUSH_UNIVERSAL',
        projectId: targetProject.id,
        projectName: targetProject.name,
        after: { draftTitle: d.title, version: d.version, inserted: res.inserted, total: res.total, errorCode: res.errorCode ?? null, unboundCreated },
        confirmationRef,
        ok: false,
        outcomeVerified: false,
        message: `Transfer draft "${d.title}" v${d.version} tidak terverifikasi (${res.inserted}/${res.total} item).`,
      });
      appendMsg(
        res.inserted > 0
          ? `Transfer parsial: ${res.inserted} dari ${res.total} item terverifikasi masuk ke Spreadsheet RAB proyek "${targetProject.name}" — sisanya belum dan draft belum ditandai selesai. Klik "Push ke Spreadsheet" lagi untuk melanjutkan; item yang sudah masuk tidak akan digandakan. (Kode: ${res.errorCode})`
          : `${structuredAiError(res.errorCode ?? 'SPREADSHEET_TRANSFER_FAILED').message} Draft tetap tersimpan dan bisa dicoba lagi. (Kode: ${res.errorCode})`,
        undefined,
        true,
      );
      return;
    }
    const added = res.records;
    const unresolvedCount = payload.filter((p) => p.priceStatus === 'PRICE_UNRESOLVED').length;
    d.lastTransfer = { projectId: targetProject.id, version: d.version, pushed: added.length, skipped: dupCount, at: new Date().toISOString() };
    setLastUniversalDraft(d, targetProject.id);
    // G1: approval sekali pakai — sudah dipakai untuk transfer ini.
    pendingTransferApprovalRef.current = null;
    // §2/§4: HANYA sesudah outcome terverifikasi sukses — persistenkan
    // receipt (draftId+versi terikat di lastTransfer) + status transferred.
    persistTransferReceipt();
    syncTransferredMark(d.lastTransfer);
    // FASE 5 — receipt ikut tercatat di trail audit registry tool.
    recordTransferReceipt({ projectId: targetProject.id, draftVersion: d.version, draftTitle: d.title, pushed: added.length, skipped: dupCount, conversationId: convIdRef.current ?? null });
    // P1-E: record audit transfer terverifikasi.
    recordPushAudit({
      operation: 'PUSH_UNIVERSAL',
      projectId: targetProject.id,
      projectName: targetProject.name,
      after: { draftTitle: d.title, version: d.version, pushed: added.length, skipped: dupCount, unboundCreated },
      confirmationRef,
      ok: true,
      outcomeVerified: true,
      message: `${added.length} item draft "${d.title}" (v${d.version}) berhasil di-push ke Spreadsheet RAB proyek "${targetProject.name}".`,
    });
    // FASE 6 — transfer terverifikasi = langkah transfer-draft rencana
    // selesai (ditandai dari outcome nyata, bukan teks pesan).
    updateAgentPlan((p) => markTransferStepCompleted(p, `Draft "${d.title}" v${d.version} dipindahkan ke Spreadsheet RAB (${added.length} item terverifikasi).`));
    appendMsg(
      `✅ ${added.length} item draft "${d.title}" (versi ${d.version}) berhasil di-push ke Spreadsheet RAB proyek "${targetProject.name}" (terverifikasi tersimpan).` +
        (dupCount > 0 ? ` ${dupCount} item dilewati karena sudah ada.` : '') +
        (unresolvedCount > 0 ? ` ${unresolvedCount} item belum berharga — masuk berlabel BELUM TERSEDIA, bukan Rp0.` : '') +
        ' Status harga dipertahankan per item (RESMI AHSP / HARGA DATABASE / HARGA MANUAL / BELUM TERSEDIA) — tidak ada yang diam-diam berubah menjadi resmi.',
      [{ label: 'Buka Spreadsheet RAB', action: { kind: 'navigate', menu: 'rab-estimasi' } }]
    );
  };

  /* Coba Lagi (2026-10-23): kirim ulang prompt AI terakhir lewat jalur
   * submit yang sama, dengan bendera paksa-AI (prompt-nya memang untuk
   * pipeline AI) dan echo=false (tanpa gelembung user duplikat; entry
   * error lama dibuang oleh submit sebelum mencoba lagi).
   * Lifecycle fix 2026-11-12: lastAiPromptRef hilang saat unmount — bila
   * ref kosong, pulihkan dari pesan pengguna terakhir di riwayat yang
   * terpersisten (tombol Coba Lagi & banner interrupted harus bekerja
   * sesudah kembali dari menu lain / muat ulang). */
  const getRetryPrompt = (): string | null => {
    // S3-C (S3): prompt tersimpan hanya berlaku untuk percakapan
    // pemiliknya — retry dari percakapan lain tidak boleh mengirim
    // ulang prompt percakapan asal (jatuh ke pemindaian pesan pengguna
    // terakhir di riwayat yang TAMPIL, seperti sesudah reload).
    if (lastAiPromptRef.current && lastAiPromptConversationIdRef.current === convIdRef.current) return lastAiPromptRef.current;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user' && messages[i].content.trim()) return messages[i].content;
    }
    return null;
  };
  const retryLastAi = () => {
    const prompt = getRetryPrompt();
    if (!prompt || busy) return;
    forceAiRef.current = true;
    void submit(prompt, { echo: false });
  };

  /* Berhenti (lifecycle fix 2026-11-12): pembatalan EKSPLISIT satu-satunya
   * yang boleh menghentikan request aktif — navigasi tidak pernah
   * memanggil ini. S3-C (F3): menargetkan eksekusi aktif view — bila
   * percakapan aktif tidak punya eksekusi (pengguna sudah pindah
   * proyek), batalkan eksekusi chat terakhir yang masih hidup di
   * percakapan lain (S4b: sebelumnya request A tak-terjangkau sesudah
   * switch). Eksekusi modal spreadsheet dikecualikan (bukan Chat AI). */
  const stopActiveExecution = () => {
    const rec = activeExec ?? (activeConvId ? getActiveExecution(activeConvId) : null) ?? getAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES);
    if (!rec) return;
    cancelExecution(rec.requestId);
  };

  const handleActionButton = (btn: ChatActionButton) => {
    // §2 (hardening): tombol aksi registry adalah titik commit draft juga
    // (draft universal lahir dari executeIntent di cabang-cabang intent
    // di bawah, yang tidak melewati postAssistant) — autosave sekali di
    // akhir handler lewat finally, meniru pola cabang-cabang submit.
    try {
      handleActionButtonInner(btn);
    } finally {
      persistActiveDraft('autosave');
    }
  };

  /* ---- Kuesioner spesifikasi adaptif (2026-11-12): kirim jawaban kartu
   * ke registry (konteks kanonis yang sama), tampilkan hasil (brief
   * tinjauan / kartu ulang bila validasi menolak), tandai kartu asal
   * sebagai terkirim. Titik commit yang sama dengan tombol aksi:
   * autosave draft + snapshot konteks intake diperbarui oleh efek
   * persistensi di bawah. ---- */
  const handleQuestionnaireSubmit = (entryIndex: number, answers: Record<string, QuestionnaireAnswerRecord>) => {
    const res = submitQuestionnaireAnswers(answers);
    // Hasil yang membawa payload kuesioner lagi = validasi menolak
    // kiriman (kartu ditampilkan ulang) — kartu asal BELUM terkirim.
    // Hasil tanpa payload (brief tinjauan) = kiriman berhasil.
    if (!res.questionnaire) {
      setMessages((prev) =>
        prev.map((m, i) => (i === entryIndex ? { ...m, questionnaireSubmitted: true } : m)),
      );
    }
    // GELOMBANG PERBAIKI SEMUA (temuan Fase 6 §11.5): jawaban kuesioner
    // yang DITERIMA (ok + tanpa kartu tanya-ulang) menandai langkah
    // pengumpulan spek rencana menjadi `succeeded` — sebelumnya langkah
    // itu tetap `running` selamanya. Penolakan validasi (kartu
    // ditampilkan ulang) dan konteks-hilang (ok:false) TIDAK menandai:
    // tidak ada spek yang terkumpul pada kedua kasus itu.
    if (res.ok && !res.questionnaire) {
      updateAgentPlan((p) => markQuestionnaireStepCompleted(p, 'Kuesioner spesifikasi dijawab — spek terkumpul.'));
    }
    void postLocalAssistantPaced(res.message, { actions: res.actions, questionnaire: res.questionnaire, kind: 'questionnaire' });
    setAwaitingConcept(res.awaitProjectConcept === true);
    persistActiveDraft('autosave');
  };

  const handleActionButtonInner = (btn: ChatActionButton) => {
    if (btn.action.kind === 'push-rab') {
      pushDirectRabToSpreadsheetPreview();
    } else if (btn.action.kind === 'push-rab-confirm') {
      pushDirectRabToSpreadsheet();
    } else if (btn.action.kind === 'push-universal') {
      pushUniversalToSpreadsheetPreview();
    } else if (
      btn.action.kind === 'budget-decision-reduce-scope' ||
      btn.action.kind === 'budget-decision-raise-budget' ||
      btn.action.kind === 'budget-decision-change-spec'
    ) {
      // D5 (2026-11-26, perintah owner): jawaban tombol atas pertanyaan
      // budget OVER — tanpa gerbang kapabilitas (hanya percakapan;
      // transfer tetap digerbang di validateTransfer/buildPushPayload).
      const choice =
        btn.action.kind === 'budget-decision-reduce-scope'
          ? 'reduce-scope'
          : btn.action.kind === 'budget-decision-raise-budget'
            ? 'raise-budget'
            : 'change-spec';
      const res = answerBudgetDecision(choice);
      if (res) {
        if (!scheduleComposedReply(res)) void postLocalAssistantPaced(res.message, { actions: res.actions && res.actions.length > 0 ? res.actions : undefined, kind: 'local' });
        setAwaitingBudgetDecision(res.awaitBudgetDecision === true);
        if (res.ok) persistActiveDraft('autosave', 'autosave');
      } else {
        void postLocalAssistantPaced('Pertanyaan budget itu sudah tidak aktif (sudah dijawab atau kedaluwarsa) — jalankan ulang permintaan RAB-nya bila total masih melebihi anggaran.', { kind: 'local' });
      }
    } else if (btn.action.kind === 'push-universal-confirm') {
      pushUniversalToSpreadsheet();
    } else if (btn.action.kind === 'push-answer-items-confirm') {
      // Fast Track §3 (P1-04/P1-05) — konfirmasi transfer jawaban:
      // klaim slot pratinjau terikat (sidik + TTL + sekali pakai);
      // tanpa slot yang sah, handler menolak menulis.
      confirmAnswerItemsPush(btn.action.msgIndex);
    } else if (btn.action.kind === 'budget-full-ai-complete') {
      // Fast Track §7 — FULL_AI_COMPLETE adalah mutasi persisten
      // cakupan draft: hanya Admin (edit-estimate). Gerbang di pemicu
      // (cermin PUSH_UNIVERSAL: pratinjau + konfirmasi sama-sama
      // digerbang) — "Terima lengkapan" digerbang terpisah di
      // cabangnya sendiri di bawah.
      const fullAiCap = authorizePushMutation('FULL_AI_COMPLETE');
      if (!fullAiCap.ok) {
        void postLocalAssistantPaced(fullAiCap.message, { kind: 'local' });
        return;
      }
      // Lengkapi dengan Full AI (§5): completion async di luar registry
      // sinkron. Busy dipegang selama completion (busy di luar IIFE ini
      // tidak menunggu async), dan autosave dipanggil di dalam IIFE —
      // finally pembungkus luar jalan terlalu dini (sebelum await selesai).
      // Target ditangkap dulu (narrowing union hilang di dalam closure).
      const budgetFullAiTarget = btn.action.target;
      // S3-C (F1): tangkap scope SAAT klik — hasil completion tiba
      // sesudah await; tanpa tangkapan ia mendarat di percakapan yang
      // sedang tampil saat resolve (W23, mekanisme yang sama dengan S1).
      const budgetFullAiScope = convIdRef.current
        ? { conversationId: convIdRef.current, projectId: storeProjectIdRef.current }
        : null;
      setBusy(true);
      (async () => {
        try {
          const res = await executeBudgetFullAiRab('', {
            navigate: (menu: string) => navigateChat(menu),
            rawText: '',
            currentMenu,
            conversationId: convIdRef.current,
            activeProject: effProject,
            projects,
            projectTotal,
            projectItems: projectSnapshot?.items ?? null,
          }, { target: budgetFullAiTarget });
          const scope = budgetFullAiScope ? resolveSendScope(budgetFullAiScope) : undefined;
          await postLocalAssistantPaced(res.message, { actions: res.actions, scope, kind: 'rab' });
          persistActiveDraft('autosave', 'autosave', scope?.conversationId);
        } catch (e) {
          const scope = budgetFullAiScope ? resolveSendScope(budgetFullAiScope) : undefined;
          await postLocalAssistantPaced(
            `Lengkapi dengan Full AI gagal: ${e instanceof Error ? e.message : 'kesalahan tak dikenal'} — draft parsial tetap berlaku, tidak ada harga yang dikarang.`,
            { scope, kind: 'local' },
          );
        } finally {
          // S3-C (F2): jangan mengosongkan busy bila eksekusi chat lain
          // masih hidup (tombol ini bisa diklik saat submit berjalan —
          // finally tanpa syarat akan mematikan indikatornya, S5b).
          if (!hasAnyActiveExecution(NON_CHAT_EXECUTION_PREFIXES)) setBusy(false);
        }
      })();
    } else if (btn.action.kind === 'budget-full-ai-undo') {
      // Fast Track §7 — "Batalkan lengkapan" memulihkan snapshot +
      // autosave (tulis persisten): hanya Admin (edit-estimate),
      // gerbang yang sama dengan FULL_AI_COMPLETE.
      const undoCap = authorizePushMutation('FULL_AI_COMPLETE');
      if (!undoCap.ok) {
        void postLocalAssistantPaced(undoCap.message, { kind: 'local' });
        return;
      }
      // P1-08 (H-12) — "Batalkan lengkapan": pulihkan snapshot
      // pra-completion (universal) atau buang isian AI (direct).
      // Autosave sesudah restore universal (pola yang sama dengan
      // completion) — tanpa ini versi terisi tetap tersimpan.
      const res = undoFullAiCompletion(btn.action.target);
      void postLocalAssistantPaced(res.message, { kind: 'local' });
      if (res.ok && btn.action.target === 'universal') persistActiveDraft('autosave', 'autosave');
    } else if (btn.action.kind === 'budget-full-ai-accept') {
      // Fast Track (P1-08 penuh, H-12) — "Terima lengkapan": terapkan
      // klon terisi tertunda ke draft live. Gerbang kapabilitas yang
      // sama dengan FULL_AI_COMPLETE (terima = persist = mutasi
      // persisten). Autosave sesudah terima universal (pola yang sama
      // dengan undo) — tanpa ini klon terisi tidak tersimpan.
      const acceptCap = authorizePushMutation('FULL_AI_COMPLETE');
      if (!acceptCap.ok) {
        void postLocalAssistantPaced(acceptCap.message, { kind: 'local' });
        return;
      }
      const res = acceptFullAiCompletion(btn.action.target);
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
      // D5: lengkapan yang diterima ternyata OVER → pertanyaan budget
      // aktif; pesan berikutnya dirutekan ke continueBudgetDecision.
      setAwaitingBudgetDecision(res.awaitBudgetDecision === true);
      if (res.ok && btn.action.target === 'universal') persistActiveDraft('autosave', 'autosave');
    } else if (btn.action.kind === 'budget-full-ai-discard') {
      // Fast Track (P1-08 penuh, H-12) — "Buang lengkapan": buang klon
      // terisi tertunda (memori saja — draft live tidak berubah, tanpa
      // gerbang kapabilitas, tanpa autosave).
      const res = discardFullAiCompletion(btn.action.target);
      void postLocalAssistantPaced(res.message, { kind: 'local' });
    } else if (btn.action.kind === 'revision-confirm') {
      // GATE 3 (5C) — tombol = konfirmasi eksplisit aktivasi pratinjau.
      // Pratinjau hidup di memori sesi; tombol pada pesan lama (sesudah
      // reload / sesudah pratinjau diputuskan) menjawab jujur.
      const pending = pendingRevisionRef.current;
      if (!pending) {
        void postLocalAssistantPaced(
          'Pratinjau revisi ini sudah tidak aktif (sudah diaktifkan/dibatalkan, atau sesi dimuat ulang). Kirim ulang permintaan revisi bila masih diperlukan — versi aktif tidak berubah.',
          { kind: 'local' },
        );
      } else {
        const res = runRevisionActivation(pending);
        void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
      }
    } else if (btn.action.kind === 'revision-cancel') {
      const pending = pendingRevisionRef.current;
      if (!pending) {
        void postLocalAssistantPaced('Tidak ada pratinjau revisi yang menunggu — tidak ada yang dibatalkan. Versi aktif tidak berubah.', { kind: 'local' });
      } else {
        pendingRevisionRef.current = null;
        pendingRevisionConversationRef.current = null;
        void postLocalAssistantPaced(
          `Revisi dibatalkan — versi aktif tetap versi ${pending.baseVersion}, tidak berubah. Pratinjau dibuang.`,
          { kind: 'local' },
        );
      }
    } else if (btn.action.kind === 'revision-history') {
      // Sisa 3 (2026-12-03): riwayat proyek tujuan tombol (aktivasi /
      // pratinjau) menang atas proyek aktif ambient; tanpa keduanya,
      // pesan menyebut jalan keluarnya (aktivasi membuat proyek).
      const historyProjectId = btn.action.projectId ?? effProject?.id ?? null;
      void postLocalAssistantPaced(
        historyProjectId
          ? formatVersionHistoryMessage(historyProjectId)
          : 'Draft ini belum terikat proyek — riwayat versi tersedia sesudah revisi diaktifkan (aktivasi membuat proyek untuk draft ini).',
        { kind: 'local' },
      );
    } else if (btn.action.kind === 'qto-correction-confirm' || btn.action.kind === 'qto-correction-reject') {
      // Fast Track §7 — QTO_CORRECTION adalah mutasi persisten cakupan
      // draft: hanya Admin (edit-estimate). Terima DAN tolak digerbang
      // — keduanya mempersistenkan keputusan lewat saveDedAttachment.
      const qtoCap = authorizePushMutation('QTO_CORRECTION');
      if (!qtoCap.ok) {
        void postLocalAssistantPaced(qtoCap.message, { kind: 'local' });
        return;
      }
      // GATE 4 (5D) — konfirmasi/penolakan koreksi QTO HANYA via tombol
      // (bukan afirmasi teks — bila banyak usulan menunggu, afirmasi
      // teks ambigu). Check direkomputasi segar dari lampiran + dimensi
      // saat ini; usulan yang sudah diputuskan / tidak ditemukan
      // dijawab jujur. Draft aktif yang membawa dedQto diperbarui
      // (checks + decisions segar) + dipersisten — total RAB kanonis
      // TIDAK berubah (dedQto adalah lapisan validasi, bukan isi RAB).
      const confirm = btn.action.kind === 'qto-correction-confirm';
      // Tangkap id ke const lokal — narrowing union hilang di dalam
      // closure `.find(...)` bila dibaca langsung dari btn.action.
      const correctionId = btn.action.correctionId;
      // A2 — nilai usulan YANG DITAMPILKAN pada tombol (pengikatan
      // nilai konfirmasi): keempatnya selalu dibuat bersamaan di
      // kedua situs pembuat tombol; bila ada yang absen (tombol lama),
      // displayedValues undefined → helper tidak memeriksa (perilaku
      // rekomputasi lama).
      const displayedQtoValues =
        btn.action.kind === 'qto-correction-confirm'
        && btn.action.expectedQuantity !== undefined
        && btn.action.expectedUnit !== undefined
        && btn.action.dedQuantity !== undefined
        && btn.action.dedUnit !== undefined
          ? {
              expectedQuantity: btn.action.expectedQuantity,
              expectedUnit: btn.action.expectedUnit,
              dedQuantity: btn.action.dedQuantity,
              dedUnit: btn.action.dedUnit,
            }
          : undefined;
      if (!effProject) {
        void postLocalAssistantPaced('Tidak ada proyek aktif — koreksi QTO tidak dapat diputuskan.', { kind: 'local' });
      } else {
        const att = loadDedAttachment(effProject.id);
        if (!att) {
          void postLocalAssistantPaced('Lampiran DED proyek ini sudah tidak ada — koreksi QTO tidak dapat diputuskan. Kirim ulang DED dari halaman DED AI bila masih diperlukan.', { kind: 'local' });
        } else {
          // Dimensi efektif (F9-QTO-1): dims TERSIMPAN di dedQto
          // diutamakan, dimensi hidup hanya fallback — usulan yang
          // tampil dihitung dari dims tersimpan, jadi handler wajib
          // mereproduksi rekonsiliasi yang sama untuk menemukannya.
          // Dimensi hidup sesudah generate/remount kosong ATAU milik
          // konteks lain (mis. snapshot multi-gedung ter-link membawa
          // lengthM: 50 jalan akses tanpa lebar/kedalaman); urutan lama
          // (hidup dulu) membuat rekomputasi CANNOT_CHECK dan tombol
          // Terima menjawab "sudah tidak menunggu". Bila keduanya
          // kosong, pakai checks tersimpan draft (usulan milik
          // rekonsiliasi itu) — bukan mengarang dimensi.
          const activeDraftForQto = getLastUniversalDraft(effProject.id);
          const resolvedDims = resolveQtoDims(
            dimsFromIntakeContext(getUniversalContextState()),
            activeDraftForQto?.dedQto ?? null,
          );
          const { checks } = resolvedDims
            ? reconcileDedQto(att, resolvedDims)
            : { checks: activeDraftForQto?.dedQto?.checks ?? [] };
          const proposal = pendingQtoCorrections(att, checks).find((p) => p.id === correctionId);
          if (!proposal) {
            void postLocalAssistantPaced(
              'Usulan koreksi QTO ini sudah tidak menunggu (sudah diputuskan, atau lampiran DED berubah sejak usulan dibuat). Tidak ada yang berubah.',
              { kind: 'local' },
            );
          } else if (confirm && !qtoCorrectionMatchesDisplayed(displayedQtoValues, proposal)) {
            // A2 — nilai usulan BERUBAH sejak ditampilkan (dimensi /
            // lampiran berubah di antara pratinjau dan klik): tolak,
            // jangan terapkan nilai yang tidak pernah ditinjau
            // pengguna. Penolakan (bukan konfirmasi) tidak diperiksa —
            // menolak mempertahankan nilai DED apa pun yang terjadi.
            void postLocalAssistantPaced(
              `Usulan koreksi QTO "${proposal.description}" berubah sejak ditampilkan — nilai saat ini (${proposal.dedQuantity} ${proposal.dedUnit} → ${proposal.expectedQuantity} ${proposal.expectedUnit}) tidak lagi sama dengan nilai yang Anda tinjau. Tidak ada yang diterapkan. Minta usulan terbaru (kirim ulang DED / perbarui dimensi), lalu putuskan dari usulan baru itu.`,
              { kind: 'local' },
            );
          } else {
            const updated = confirm
              ? applyQtoCorrection(att, proposal, checks)
              : rejectQtoCorrection(att, proposal);
            if (!updated.ok) {
              void postLocalAssistantPaced(`⚠️ ${updated.message} — tidak ada yang berubah.`, { kind: 'local' });
            } else {
              saveDedAttachment(updated.attachment);
              // Segarkan dedQto pada draft aktif (bila ada) + persist:
              // rekomputasi penuh bila dims tersedia; bila tidak, patch
              // checks tersimpan (item terkonfirmasi → OK, eksak menurut
              // konstruksi proposal) + decisions segar. Total RAB
              // kanonis TIDAK berubah (dedQto adalah lapisan validasi).
              const activeDraft = getLastUniversalDraft(effProject.id);
              if (activeDraft?.dedQto) {
                const decision = updated.attachment.decisions.find(
                  (d) => d.itemId === proposal.itemId && d.correctedQuantity === proposal.expectedQuantity,
                );
                const freshChecks = resolvedDims
                  ? reconcileDedQto(updated.attachment, resolvedDims).checks
                  : decision
                    ? patchDedQtoChecksAfterDecision(activeDraft.dedQto.checks, decision)
                    : activeDraft.dedQto.checks;
                const nextDraft = {
                  ...activeDraft,
                  dedQto: buildDedQtoDraftInfo(updated.attachment, freshChecks, resolvedDims ?? activeDraft.dedQto.dims),
                };
                setLastUniversalDraft(nextDraft, effProject.id);
                persistActiveDraft('autosave');
              }
              void postLocalAssistantPaced(
                confirm
                  ? `✅ ${updated.message}\n\nKuantitas terkoreksi tercatat sebagai kuantitas Anda (sumber: USER_INPUT); nilai DED asli (${proposal.dedQuantity} ${proposal.dedUnit}) tetap tersimpan di keputusan koreksi dan dapat dibuktikan.`
                  : `ℹ️ ${updated.message}\n\nNilai DED dipertahankan — tidak ada yang berubah pada data DED.`,
                { kind: 'local' },
              );
            }
          }
        }
      }
    } else if (btn.action.kind === 'ded-spec-confirm' || btn.action.kind === 'ded-spec-reject') {
      // GATE 4 (5D) — konfirmasi/penolakan revisi spek DED. Pratinjau
      // hidup di memori sesi; tombol pada pesan lama (sesudah reload /
      // sesudah diputuskan) menjawab jujur. Konfirmasi: jawaban user
      // dicatat di konteks intake (restoreUniversalContext → derive
      // mengeluarkan spek CONFIRMED bersumber 'percakapan' dengan
      // supersedes 'ded-spec:<key>'); ctx.dedSpecs TIDAK DIUBAH.
      const confirm = btn.action.kind === 'ded-spec-confirm';
      const preview = pendingDedSpecRevisionsRef.current.get(btn.action.previewId);
      if (!preview) {
        void postLocalAssistantPaced('Pratinjau revisi spek DED ini sudah tidak aktif (sudah diputuskan, atau sesi dimuat ulang). Spek DED tidak berubah.', { kind: 'local' });
      } else if (confirm) {
        // Fast Track §7 — DED_SPEC_REVISION (konfirmasi) adalah mutasi
        // persisten cakupan draft: hanya Admin (edit-estimate).
        // Penolakan TIDAK menghapus pratinjau (Admin masih bisa
        // memutuskannya nanti). Pembatalan (reject) tidak digerbang —
        // tidak menulis apa pun yang persisten.
        const dedCap = authorizePushMutation('DED_SPEC_REVISION');
        if (!dedCap.ok) {
          void postLocalAssistantPaced(dedCap.message, { kind: 'local' });
        } else {
          pendingDedSpecRevisionsRef.current.delete(btn.action.previewId);
          const liveCtx = getUniversalContextState();
          if (!liveCtx || !effProject) {
            void postLocalAssistantPaced('Konteks intake proyek ini sudah tidak aktif — revisi spek DED tidak dapat diterapkan. Mulai percakapan proyek ini lagi, lalu kirim ulang perintah revisi.', { kind: 'local' });
          } else {
            // A2 — validasi pratinjau SEBELUM diterapkan: kedaluwarsa
            // (> 10 menit) / spek DED dasar sudah berganti / sudah
            // tidak ada → tolak (pratinjau sudah dihapus di atas).
            // Spek saat ini di-resolusi dengan cara yang SAMA seperti
            // pembangun pratinjau (dedSpecs konteks bila ada, bila
            // tidak dari lampiran DED).
            const attNow = loadDedAttachment(effProject.id);
            const currentDedSpecs = (liveCtx.dedSpecs?.length ?? 0) > 0
              ? liveCtx.dedSpecs
              : attNow
                ? sanitizeDedSpecs(dedSpecsFromAttachment(attNow).specs)
                : [];
            const validation = validateDedSpecRevisionConfirm(preview, currentDedSpecs);
            if (!validation.ok) {
              void postLocalAssistantPaced(validation.message, { kind: 'local' });
            } else {
              const next = applyDedSpecRevision(liveCtx, preview);
              restoreUniversalContext(next, effProject.id);
              void postLocalAssistantPaced(
                `✅ Revisi spek DED diterapkan: ${preview.label} ${preview.oldValue}${preview.oldUnit ? ` ${preview.oldUnit}` : ''} (DED) → **${preview.newValue}${preview.newUnit ? ` ${preview.newUnit}` : ''} (Anda)**.\n\nNilai DED asli tetap tersimpan di data DED (tidak ditimpa). Spek ini sekarang bersumber dari Anda ("percakapan") dan akan dipakai draft berikutnya.`,
                { kind: 'local' },
              );
            }
          }
        }
      } else {
        pendingDedSpecRevisionsRef.current.delete(btn.action.previewId);
        void postLocalAssistantPaced(
          `Revisi spek DED dibatalkan — ${preview.label} tetap ${preview.oldValue}${preview.oldUnit ? ` ${preview.oldUnit}` : ''} (DED). Tidak ada yang berubah.`,
          { kind: 'local' },
        );
      }
    } else if (btn.action.kind === 'navigate') {
      // Navigasi meninggalkan alur chat — status menunggu subtipe gugur.
      setAwaitingSubtype(false);
      setAwaitingClarify(null);
      // Sisa 3/4 (2026-12-03): navigasi berproyek-tujuan menjadikan
      // proyek itu aktif SEBELUM berpindah menu — spreadsheet
      // membuka proyek tujuan aksi, bukan proyek aktif ambient
      // (cacat live: finalisasi/aktivasi mendarat di proyek lain).
      if (btn.action.projectId) setCurrentProjectId(btn.action.projectId);
      navigateChat(btn.action.menu);
    } else if (btn.action.kind === 'nav-entry') {
      // Chip Command Router: satu entry registry (termasuk filter proyek
      // dan aksi tutorial) — tidak bisa diungkapkan hanya dengan menu.
      const entry = NAV_BY_ID[btn.action.entryId];
      if (entry) {
        setAwaitingSubtype(false);
        setAwaitingClarify(null);
        navigateNavEntry(entry);
      }
    } else if (btn.action.intent === 'START_RAB_WIZARD') {
      // Chat-to-RAB Fase 2: tombol "Rumah tinggal" TIDAK lagi membuka wizard
      // langsung — tampilkan ringkasan kebutuhan dulu (lewat router).
      void submit('buatkan RAB rumah tinggal');
    } else if (btn.action.intent === 'OPEN_DESIGN_WORKSPACE' || btn.action.intent === 'START_HOUSE_DESIGN') {
      // Klik tombol ini = persetujuan pengguna. Fase 3: buka HALAMAN workspace
      // penuh (bukan overlay) — prompt dari ringkasan diteruskan via entry
      // navigasi AI sekali-pakai, konteks chat tetap utuh untuk kembali.
      // Pilihan pada kartu (bila ada) dianggap selesai: status koreksi tutup.
      setAwaitingChoice(false);
      const prompt = btn.action.param ?? getLastRabDesignPrompt(effProject?.id ?? null, convIdRef.current) ?? undefined;
      requestAiEntry('design_workspace', {
        projectId: effProject?.id ?? null,
        initialPrompt: prompt,
        sourceMenu: currentMenu,
      });
      navigateChat('desain-rab');
    } else if (btn.action.intent === 'GENERATE_RAB_TEMPLATE') {
      // Klik "Pakai Template" pada kartu pilihan RAB (desain owner
      // 2026-10-22) = persetujuan eksplisit: generate parametrik lewat
      // registry, lalu tampilkan tabel beserta tombol aksinya (Push dsb).
      // Pilihan selesai → status menunggu koreksi kartu ditutup.
      setAwaitingChoice(false);
      const res = executeIntent('GENERATE_RAB_TEMPLATE', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        rawText: btn.action.param,
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      if (!scheduleComposedReply(res)) void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'rab' });
    } else if (btn.action.intent === 'RAB_SUBTYPE_SELECT' || btn.action.intent === 'RAB_PATH_TEMPLATE') {
      // Klarifikasi subtipe (2026-10-23): klik subtipe → kartu jalur;
      // klik "Pakai template" pada kartu jalur → daftar template NYATA
      // dari katalog (atau jawaban jujur bila belum ada template).
      // Keduanya lokal penuh lewat registry — tanpa panggilan AI/kredit.
      setAwaitingSubtype(false);
      setAwaitingClarify(null);
      const res = executeIntent(btn.action.intent as never, btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'rab' });
    } else if (btn.action.intent === 'RAB_MATERIAL_SELECT') {
      // Gerbang klarifikasi material (2026-11-10): klik bahan → draft
      // disusun dari template bahan itu; klik "pakai asumsi" → draft
      // dengan asumsi terbuka; klik "Pilih bahan katalog" (dari jawaban
      // bahan-tanpa-template) → pertanyaan tampil lagi (awaitRabMaterial
      // dari hasil menyetel status menunggu). Lokal penuh lewat registry.
      const res = executeIntent('RAB_MATERIAL_SELECT', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      if (!scheduleComposedReply(res)) void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'rab' });
      setAwaitingMaterial(res.awaitRabMaterial === true);
    } else if (btn.action.intent === 'RAB_CONCEPT_SELECT' || btn.action.intent === 'RAB_PROJECT_PREVIEW'
      || btn.action.intent === 'RAB_INTAKE_OPTION' || btn.action.intent === 'RAB_INTAKE_GENERATE') {
      // Intake konteks proyek (2026-11-10): klik konsep → pertanyaan
      // fasilitas konsep itu; klik "Susun pratinjau RAB" → pratinjau
      // terstruktur; klik "Susun draft RAB" pada pratinjau → draft
      // kanonis dari konteks. Lokal penuh lewat registry; status
      // menunggu mengikuti awaitProjectConcept pada hasil (draft final
      // menutup status menunggu).
      const res = executeIntent(btn.action.intent as never, btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      if (!scheduleComposedReply(res)) void postLocalAssistantPaced(res.message, { actions: res.actions, questionnaire: res.questionnaire, kind: 'rab' });
      setAwaitingConcept(res.awaitProjectConcept === true);
      // D5: tombol (mis. pratinjau RAB) dapat mengembalikan tanya-balik
      // budget OVER — pesan berikutnya dirutekan ke continueBudgetDecision.
      setAwaitingBudgetDecision(res.awaitBudgetDecision === true);
    } else if (btn.action.intent === 'RAB_FULL_AI') {
      // Klik "Full AI" pada kartu jalur = persetujuan pengguna. Kontrak
      // (2026-11-29, LLM SEBAGAI PEMBACA): registry lebih dulu mencoba
      // komposisi deterministik dari kebutuhan terkumpul (tabel RAB
      // lengkap + tombol Push ke Spreadsheet) — hasil itu MEMBAWA
      // fullAiPrompt (pengantar disusun AI) + appendBlock (tabel) +
      // groundingFigures, dan dijadwalkan lewat helper bersama
      // scheduleComposedReply (payload sekali-pakai + gerbang angka +
      // fallback deterministik). Bila komposisi belum bisa dibuat
      // (fullAiPrompt fallback LLM), helper yang sama mengirim prompt
      // itu ke pipeline dengan bendera paksa-AI agar tidak tertangkap
      // router lokal CREATE_RAB_SUMMARY lagi.
      setAwaitingSubtype(false);
      setAwaitingMaterial(false);
      setAwaitingClarify(null);
      const res = executeIntent('RAB_FULL_AI', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      if (scheduleComposedReply(res)) {
        // D5: komposisi Full AI yang OVER mengembalikan tanya-balik
        // budget — pesan berikutnya dirutekan ke continueBudgetDecision.
        setAwaitingBudgetDecision(res.awaitBudgetDecision === true);
      } else if (res.message) {
        void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'rab' });
        // D5: komposisi Full AI yang OVER mengembalikan tanya-balik
        // budget — pesan berikutnya dirutekan ke continueBudgetDecision.
        setAwaitingBudgetDecision(res.awaitBudgetDecision === true);
      } else if (btn.action.param) {
        // Cadangan defensif: registry tidak memberi apa pun — pakai param
        // tombol seperti perilaku lama.
        forceAiRef.current = true;
        void submit(btn.action.param);
      }
    } else if (btn.action.intent === 'CLARIFY_PICK') {
      // Pilihan pada kartu klarifikasi topik (2026-10-23): registry memberi
      // jawaban lokal (mis. penjelasan AHSP) atau permintaan query +
      // awaitClarify — keduanya lokal penuh, tanpa panggilan AI/kredit.
      // Mode menunggu disetel dari hasil (awaitClarify baru) atau ditutup.
      const res = executeIntent('CLARIFY_PICK', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
      setAwaitingClarify(res.awaitClarify ?? null);
    } else if (btn.action.intent === 'CREATE_RAB_SUMMARY') {
      // Tombol pilihan jenis pekerjaan pada kartu klarifikasi topik 'rab':
      // kirim PARAM tombol (perintah lengkapnya, mis. "buatkan rab jalan")
      // sebagai pesan agar mengalir ke flow kebutuhan/subtipe yang sudah
      // ada — label tombolnya saja tidak cukup spesifik untuk router.
      setAwaitingClarify(null);
      void submit(btn.action.param ?? btn.label);
    } else if (btn.action.intent === 'RAB_NEEDS_REFINE') {
      // GAP B (2026-11-26): param tombol diteruskan — chip jawaban
      // lantai ("Berapa lantai?") memakai intent ini dengan param
      // `floors:N`; tombol "Lengkapi kebutuhan" tanpa param berperilaku
      // persis seperti sebelumnya (param undefined).
      const res = executeIntent('RAB_NEEDS_REFINE', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      if (!scheduleComposedReply(res)) void postLocalAssistantPaced(res.message, { kind: 'local' });
      if (res.awaitRabNeeds) setAwaitingNeeds(true);
    } else if (
      btn.action.intent === 'CREATE_PROJECT'
      || btn.action.intent === 'ARCHIVE_PROJECT'
      || btn.action.intent === 'DUPLICATE_PROJECT'
      || btn.action.intent === 'RENAME_PROJECT'
      || btn.action.intent === 'UPDATE_PROJECT_SETTINGS'
      || btn.action.intent === 'CREATE_QTO_ITEM'
      || btn.action.intent === 'SYNC_QTO'
      || btn.action.intent === 'CREATE_REVISION'
    ) {
      // P1-C (WC-02) — Dispatch GENERIK tombol konfirmasi perintah
      // langsung: tombol memanggil executeDirectConfirmation
      // (satu-satunya jalur yang mengklaim slot konfirmasi tertunda),
      // BUKAN submit(label). Kirim-ulang teks perintah yang sama TIDAK
      // PERNAH mengklaim (D6 O-5: "ubah overhead jadi 10%" dua kali
      // tidak mengeksekusi — eksekusi hanya lewat klik tombol ini).
      // Ctx dibangun lokal seperti cabang tombol lain + SEMUA callback
      // mutasi perintah langsung (cermin ctx submit — cabang tombol
      // tidak memakai ctx submit).
      const res = executeDirectConfirmation(btn.action.intent as never, btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
        renameProject: (projectId: string, newName: string) => {
          if (!contextProjects.some((p) => p.id === projectId)) return false;
          updateProject(projectId, { name: newName });
          return true;
        },
        createProject: (name: string) => {
          const p = createProject({ name, status: 'draft' });
          // Fix45: pasang migrasi percakapan B5-3 (cermin ensurer +
          // ctx submit) — klik "Buat proyek …" menjadikan proyek
          // baru aktif dan efek muat-percakapan me-reset tampilan
          // chat; migrasi membawa pesan percakapan ini ke proyek
          // barunya alih-alih membuka percakapan kosong.
          if (convIdRef.current) {
            pendingConversationMigrationRef.current = {
              fromProjectId: storeProjectIdRef.current,
              fromConversationId: convIdRef.current,
              toProjectId: p.id,
            };
          }
          return { id: p.id, name: p.name };
        },
        archiveProject: (projectId: string) => {
          if (!contextProjects.some((p) => p.id === projectId)) return false;
          updateProject(projectId, { status: 'archived', isArchived: true, archivedAt: new Date().toISOString() });
          return true;
        },
        duplicateProject: (projectId: string) => {
          const src = contextProjects.find((p) => p.id === projectId);
          if (!src) return null;
          const copy = createProject({
            name: src.name + t('proj.draft.dup_suffix'),
            clientName: src.clientName || src.client,
            location: src.location,
            buildingType: src.buildingType,
            status: 'draft',
            totalRab: src.totalRab,
            costSummary: src.costSummary,
            sections: src.sections,
          });
          duplicateProjectData(src.id, copy.id);
          return { id: copy.id, name: copy.name };
        },
        createQtoItem: (input) => {
          try {
            const created = createManualQtoItem(input);
            return { id: created.id, kode: created.kode };
          } catch {
            return null;
          }
        },
        listQtoItems: () => projectQtoItems.map((q) => ({
          id: q.id, uraian: q.uraian, quantity: q.quantity, unit: q.unit,
          kode: q.kode, unitPrice: q.unitPrice ?? null, priceUnit: q.priceUnit,
        })),
        syncQtoItem: (qtoItemId: string) => {
          try {
            syncQtoToRabSpreadsheet(qtoItemId);
            return true;
          } catch {
            return false;
          }
        },
        createRevision: (label) => {
          const pid = effProject?.id;
          if (!pid) return null;
          const versions = estimateVersions.filter((v) => v.projectId === pid);
          const finalLabel = (label ?? '').trim() || nextVersionNumber(versions);
          const created = createEstimateVersion(
            finalLabel,
            (label ?? '').trim() ? finalLabel : 'Revisi dibuat dari Chat AI',
            'Dibuat dari Chat AI',
            pid,
          );
          return { versionNumber: created.versionNumber, label: created.label };
        },
        updateProjectSettings: (projectId: string, patch: ProjectSettingsPatch) => {
          if (!contextProjects.some((p) => p.id === projectId)) return false;
          updateProject(projectId, patch as any);
          refreshProjectTotals(projectId);
          return true;
        },
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
    } else if (btn.action.intent === 'DELETE_PROJECT_CONFIRM') {
      // Konfirmasi hapus proyek (langkah 2, 2026-11-17, kelompok 1):
      // param tombol = id proyek. Tanpa cabang ini tombol jatuh ke
      // submit(label) dan tidak ada penghapusan (aman tapi tidak jalan).
      // Ctx dibangun lokal seperti cabang tombol lain + callback
      // deleteProject (cabang tombol tidak memakai ctx submit).
      const res = executeIntent('DELETE_PROJECT_CONFIRM', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
        deleteProject: (projectId: string) => {
          if (!contextProjects.some((p) => p.id === projectId)) return false;
          deleteProject(projectId);
          return true;
        },
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
    } else if (btn.action.intent === 'SET_PROJECT_PRICE_CONFIRM') {
      // Konfirmasi override harga proyek (langkah 2, Workstream B1):
      // param tombol = payload JSON pratinjau. Tanpa cabang ini tombol
      // jatuh ke submit(label) dan tidak ada override yang diterapkan.
      // Ctx dibangun lokal seperti cabang tombol lain + callback
      // setProjectPriceOverride (cabang tombol tidak memakai ctx submit).
      const res = executeIntent('SET_PROJECT_PRICE_CONFIRM', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
        setProjectPriceOverride: applyProjectPriceOverride,
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
    } else if (btn.action.intent === 'OPEN_GAME_SPACE') {
      // Fast Track P1-17 — tombol "Buka Game Space" pada jawaban
      // GAME_INFO: klik tombol adalah aksi eksplisit pengguna, BUKAN
      // navigasi bahasa alami (§7-compliant). Sebelumnya tombol ini
      // jatuh ke fallback submit(label) dan mengandalkan routing NL
      // isGameCommand — yang sudah dihapus W-GAME per §7 — sehingga
      // panel tidak pernah terbuka. Cabang ini memanggil registry
      // langsung (pola GENERATE_RAB_TEMPLATE) dan menerapkan flag
      // openGameSpace seperti alur submit.
      const res = executeIntent('OPEN_GAME_SPACE', btn.action.param, {
        navigate: (menu: string) => navigateChat(menu),
        currentMenu,
        conversationId: convIdRef.current,
        activeProject: effProject,
        projects,
        projectTotal: projectSnapshot ? projectSnapshot.totalDirect : projectTotal,
        projectItems: projectSnapshot?.items ?? null,
      });
      void postLocalAssistantPaced(res.message, { actions: res.actions, kind: 'local' });
      if (res.openGameSpace) setGameSpaceOpen(true);
    } else {
      // Fallback: kirim sebagai pesan
      submit(btn.label);
    }
  };

  // Navigasi chat → menu workspace (menggunakan navigateTo dari routing).
  // PENTING: jangan pakai require() di sini — bundle browser Vite adalah ESM murni,
  // require tidak terdefinisi sehingga SELALU melempar dan semua tombol navigasi
  // chat gagal dengan "Tidak dapat membuka menu" (bug terbukti di Preview 2026-10-21).
  // Proyek aktif diteruskan agar menu bermuatan proyek (ded-ai, rab-estimasi)
  // membuka varian di dalam proyek, bukan keluar ke halaman global.
  // PERBAIKAN 2026-10-26 (Command Router): ctx.navigate di executeIntent
  // sebelumnya memakai prop onNavigate yang TIDAK PERNAH dipasok mount nyata
  // (<EzrabAiView /> tanpa props) sehingga intent navigasi hanya mencetak
  // "Membuka …" tanpa benar-benar pindah. Semua situs ctx.navigate kini
  // memakai navigateChat ini (jalur router resmi yang sama dengan tombol
  // aksi) — bukan window.open/popup/reload.
  const navigateChat = (menu: string) => {
    try {
      navigateTo(routeForMenu(menu as never, effProject?.id ?? null));
    } catch {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Tidak dapat membuka menu "${menu}" saat ini.`, isError: true, ts: Date.now() }]);
    }
  };

  // Navigasi satu entry registry (Command Router): filter proyek di-dispatch
  // dulu (event bridge ke WorkspaceView — filter BUKAN parameter URL), lalu
  // pindah menu. Tutorial bukan navigasi: cukup dispatch event onboarding.
  const navigateNavEntry = (entry: NavEntry) => {
    if (entry.special === 'tutorial') {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ezrab:open-onboarding'));
      }
      return;
    }
    if (entry.projectFilter && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ezrab:set-project-filter', { detail: entry.projectFilter }));
    }
    if (entry.menu) navigateChat(entry.menu);
  };

  // ---- Slash menu composer (Command Router Fase 4) ----
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);
  const slashEntries = filterSlashEntries(slashQuery);
  const updateSlashState = (value: string, cursor: number | null) => {
    const token = extractSlashToken(value, cursor);
    if (token == null) {
      if (slashOpen) setSlashOpen(false);
      return;
    }
    setSlashQuery(token);
    setSlashIndex(0);
    if (!slashOpen) setSlashOpen(true);
  };
  const closeSlash = () => { if (slashOpen) setSlashOpen(false); };

  const onKey = (e: React.KeyboardEvent) => {
    // Menu slash terbuka → keyboard mengendalikan menu, bukan submit.
    if (slashOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIndex((i) => (slashEntries.length ? (i + 1) % slashEntries.length : 0)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIndex((i) => (slashEntries.length ? (i - 1 + slashEntries.length) % slashEntries.length : 0)); return; }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const picked = slashEntries[slashIndex];
        closeSlash();
        if (picked) void submit(picked.slash);
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  /* ---------- Voice input (Web Speech API) ---------- */
  /* Selesai dikte atas inisiatif pengguna — satu-satunya pemanggil fungsi
   * ini adalah toggleMic saat sedang mendengarkan (tombol mic = tombol
   * "selesai"). Pasang penanda auto-kirim, lalu stop() — BUKAN abort():
   * stop() membiarkan engine menyelesaikan & mengirim hasil final
   * terakhir sebelum onend, sedangkan abort() membuangnya (kata terakhir
   * pengguna hilang dari teks yang terkirim). sttFinalRef SENGAJA tidak
   * dikosongkan di sini: onend yang mengonsumsinya untuk menyusun teks
   * kirim, lalu membersihkannya. */
  const stopListening = () => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    setListening(false);
    if (rec) {
      sttAutoSendRef.current = true;
      try { rec.stop(); }
      catch { try { rec.abort(); } catch { /* abaikan */ } }
    }
  };

  const toggleMic = () => {
    if (listening) { stopListening(); return; }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMessages((prev) => [...prev, {
        role: 'assistant', ts: Date.now(), isError: true,
        content: t('ai.chat.err_voice_unsupported'),
      }]);
      return;
    }
    const rec = new Ctor();
    rec.lang = 'id-ID';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    sttSessionRef.current += 1;
    const mySession = sttSessionRef.current;
    /* Sesi baru tidak mewarisi niat kirim sesi sebelumnya — penanda
     * hanya boleh lahir dari stopListening pada sesi ini sendiri. */
    sttAutoSendRef.current = false;
    sttBaseRef.current = input;
    sttFinalRef.current = '';
    recognitionRef.current = rec;
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const r = event.results[i];
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) sttFinalRef.current += t; else interim += t;
      }
      const parts = [sttBaseRef.current, sttFinalRef.current, interim].filter((p) => p.trim());
      setInput(parts.join(' '));
      requestAnimationFrame(autoresize);
    };
    rec.onerror = (event) => {
      const err = event?.error ?? '';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        setMessages((prev) => [...prev, {
          role: 'assistant', ts: Date.now(), isError: true,
          content: t('ai.chat.err_mic_denied'),
        }]);
      } else if (err !== 'aborted' && err !== 'no-speech') {
        setMessages((prev) => [...prev, {
          role: 'assistant', ts: Date.now(), isError: true,
          content: t('ai.chat.err_voice_failed'),
        }]);
      }
    };
    rec.onend = () => {
      /* End basi dari sesi sebelumnya (pengguna sudah memulai dikte
       * baru): abaikan sepenuhnya — jangan sentuh state, ref teks,
       * maupun penanda milik sesi yang sedang berjalan. */
      if (mySession !== sttSessionRef.current) return;
      recognitionRef.current = null;
      setListening(false);
      /* Konsumsi penanda SEKALI PAKAI apa pun hasilnya, supaya akhir
       * sesi berikutnya (alami / error) tidak mewarisi niat kirim ini. */
      const autoSend = sttAutoSendRef.current;
      sttAutoSendRef.current = false;
      const finalText = sttFinalRef.current;
      sttFinalRef.current = '';
      if (!autoSend) return;
      const composed = [sttBaseRef.current, finalText].filter((p) => p.trim()).join(' ').trim();
      if (!composed) return;
      /* Jalur yang sama persis dengan Enter / tombol Kirim, lewat cermin
       * submit terbaru: guard kosong & sibuk milik submit berlaku apa
       * adanya — bila AI sedang menjawab, submit menolak sendiri dan
       * teks tetap di kotak input (tidak dipaksa, tidak hilang). */
      void submitRef.current(composed);
    };
    try { rec.start(); setListening(true); }
    catch { recognitionRef.current = null; setListening(false); }
  };

  /* ---------- Lampiran file teks ---------- */
  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setAttachError(null);
    const res = await readTextAttachment(f);
    if (!res.ok) { setAttachError(res.error); return; }
    setAttached(res.attachment);
  };

  /* Panel riwayat header: tombol Escape menutup panel. */
  useEffect(() => {
    if (!historyOpen) return undefined;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setHistoryOpen(false); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [historyOpen]);

  /* Daftar Riwayat Percakapan — SATU komponen dipakai ulang di mode awal
   * (blok kompak di bawah composer) dan di panel dropdown header, agar
   * perilaku muat/hapus percakapan identik di kedua tempat. */
  const historyList = (
    historyItems.length === 0 ? (
      <p className="ezhist-empty">Belum ada riwayat percakapan</p>
    ) : (
      <div className="ezhist-list">
        {historyItems.map((h) => (
          <div key={h.id} className={`ezhist-row${h.id === activeConvId ? ' active' : ''}`}>
            <button className="ezhist-main" onClick={() => loadConversation(h.id)} title={h.title}>
              <span className="ezhist-title">{h.title}</span>
              <span className="ezhist-meta">{fmtHistoryDate(h.updatedAt)} • {h.messageCount} pesan</span>
            </button>
            <button
              className="ezhist-del"
              onClick={() => setPendingDeleteConv(h)}
              disabled={busy}
              title="Hapus percakapan"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    )
  );

  /* Kepala bagian riwayat: judul kecil + tombol Percakapan Baru. */
  const historyHead = (
    <div className="ezhist-head">
      <h3 className="ezhist-heading">Riwayat Percakapan</h3>
      <button className="ezhist-newbtn" onClick={newChat} disabled={busy}>
        <Plus size={13} /> {t('ai.chat.new_chat_title')}
      </button>
    </div>
  );

  /* Composer dipakai dua tempat: di tengah (saat chat kosong, di bawah
   * sapaan) dan di bawah (saat sudah ada percakapan). Varian bawah
   * memakai kelas `docked`: footer menempel di dasar kolom chat
   * (flex-shrink 0 + latar + garis atas), tidak ikut discroll bersama
   * daftar pesan — owner 2026-10-27: kalau sudah ada percakapan,
   * chatbox berada di bawah saja. */
  /* Streaming Fase 2 — render isi jawaban yang sedang di-reveal:
   * paragraf dirender dari kata-kata yang sudah tampil (via
   * renderMarkdown yang sama dengan pesan biasa), tabel RAB dirender
   * baris per baris dengan struktur yang sama dengan renderMarkdown
   * (md-table + renderInline per sel), dan sel total menampilkan nilai
   * yang sedang dihitung naik selama animasinya berjalan. Sesudah
   * reveal selesai, gelembung ini diganti pesan biasa (renderMarkdown
   * penuh) — tidak ada dua sumber tampilan yang bertahan. */
  const renderStreamingContent = (plan: RevealPlan, step: number) => {
    const states = summarizeReveal(plan, step);
    return (
      <>
        {states.map((s, bi) => {
          if (s.block.kind === 'para') {
            if (s.words.length === 0) return null;
            return <div key={bi}>{renderMarkdown(s.words.join(' '))}</div>;
          }
          if (s.block.kind === 'table') {
            if (!s.headerShown && s.rowsShown === 0) return null;
            const b = s.block;
            return (
              // FIX36: struktur sama dengan renderMarkdown — bungkus
              // scroll + kolom angka utuh (lihat markdown.tsx).
              <div key={bi} className="md-table-wrap">
              <table className="md-table">
                <thead>
                  <tr>{b.headers.map((h, hi) => (<th key={hi} className={b.aligns[hi] === 'right' ? 'md-num' : undefined} style={{ textAlign: b.aligns[hi] }}>{renderInline(h, `sth${bi}-${hi}`)}</th>))}</tr>
                </thead>
                <tbody>
                  {b.rows.slice(0, s.rowsShown).map((r, ri) => (
                    <tr key={ri} className="ezstream-row">
                      {r.map((c, ci) => {
                        const isTotalCell = b.totalRowIndex === ri && b.totalCellIndex === ci;
                        if (isTotalCell && s.totalAnimated !== null) {
                          return <td key={ci} className={b.aligns[ci] === 'right' ? 'md-num' : undefined} style={{ textAlign: b.aligns[ci] }}>{formatRevealRupiah(s.totalAnimated)}</td>;
                        }
                        return <td key={ci} className={b.aligns[ci] === 'right' ? 'md-num' : undefined} style={{ textAlign: b.aligns[ci] }}>{renderInline(c, `std${bi}-${ri}-${ci}`)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            );
          }
          if (s.lines.length === 0) return null;
          return <div key={bi}>{renderMarkdown(s.lines.join('\n'))}</div>;
        })}
      </>
    );
  };

  /* Streaming Fase 2: selama jawaban masih di-reveal kata per kata,
   * composer terkunci seperti saat AI sibuk (hindari pengiriman baru
   * menimpa reveal yang berjalan). */
  const answering = busy || streaming !== null;

  const composer = (middle: boolean) => (
    <div className={`ezchat2-input-wrap${middle ? ' middle' : ' docked'}`}>
      {/* Menu slash (Command Router Fase 4): muncul saat "/" diketik sebelum
       * kursor; melayang di atas composer selebar wrap (aman di 390px).
       * onMouseDown + preventDefault agar klik tidak membuat textarea blur
       * sebelum pilihan terkirim lewat submit(slash) langsung. */}
      {slashOpen && slashEntries.length > 0 && (
        <div className="ezchat2-slashmenu" role="listbox" aria-label="Perintah cepat" id="ezchat2-slashmenu">
          {slashEntries.map((entry, i) => (
            <button
              key={entry.id}
              type="button"
              className={`ezchat2-slashopt${i === slashIndex ? ' active' : ''}`}
              role="option"
              aria-selected={i === slashIndex}
              id={`ezchat2-slashopt-${entry.id}`}
              onMouseDown={(e) => { e.preventDefault(); closeSlash(); void submit(entry.slash); }}
            >
              <span className="ezchat2-slashcmd">{entry.slash}</span>
              <span className="ezchat2-slashlabel">{entry.label}</span>
              <span className="ezchat2-slashdesc">{entry.description}</span>
            </button>
          ))}
        </div>
      )}
      {attached && (
        <div className="ezchat2-attchip">
          <FileText size={16} />
          <span>{attached.name}</span>
          <span className="ezchat2-attsize">{formatTextAttachmentSize(attached.size)}</span>
          <button onClick={() => setAttached(null)} title={t('ai.chat.remove_attach')}>
            <X size={13} />
          </button>
        </div>
      )}
      {attachError && (
        <div className="ezchat2-atterr" role="alert">{attachError}</div>
      )}
      {listening && (
        <div className="ezchat2-listening"><span className="ezdot busy pulse" /> {t('ai.chat.listening')}</div>
      )}
      <div className="ezchat2-pill">
        {/* Tombol lampirkan file DIHAPUS (owner 2026-10-27): tidak ada
            lagi pemicu lampiran di Chat AI. Jalur lampiran teks lama
            (onPickFile/fileRef) tidak lagi dirender dari composer ini. */}
        <textarea
          ref={taRef}
          value={input}
          onChange={(e) => { setInput(e.target.value); autoresize(); updateSlashState(e.target.value, e.target.selectionStart); saveDraftSoon(e.target.value); }}
          onKeyDown={onKey}
          placeholder={listening ? t('ai.chat.placeholder_listening') : t('ai.chat.placeholder')}
          rows={1}
          disabled={answering}
          aria-expanded={slashOpen}
          aria-controls="ezchat2-slashmenu"
          aria-activedescendant={slashOpen && slashEntries[slashIndex] ? `ezchat2-slashopt-${slashEntries[slashIndex].id}` : undefined}
        />
        <button
          className={`ezchat2-tool ${listening ? 'listening' : ''}`}
          onClick={toggleMic}
          title={listening ? t('ai.chat.mic_stop') : t('ai.chat.mic_start')}
          disabled={answering}
        >
          <Mic size={17} />
        </button>
        <button
          className={`ezchat2-send ${input.trim() || attached ? 'ready' : ''}`}
          onClick={() => submit()}
          disabled={answering || (!input.trim() && !attached)}
          title={t('ai.chat.send')}
        >
          {answering ? <Loader2 size={17} className="spin" /> : <Send size={17} />}
        </button>
      </div>
      <div className="ezchat2-foot">
        {t('ai.chat.foot_disclaimer')}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
        <CreditEstimateBadge estimate={chatEstimate} />
      </div>
    </div>
  );

  return (
    <div
      className="ezchat2"
      ref={rootRef}
      style={availH !== null ? ({ '--ezchat2-avail': `${availH}px` } as React.CSSProperties) : undefined}
    >
      <div className="ezchat2-headerwrap">
      <div className="ezchat2-header">
        <div className="ezchat2-mascot">
          <EZRABMascotLucu
            size={44}
            enableEyeTracking
            enableBlink
            enableFloat={false}
            interactive={false}
          />
        </div>
        <div className="ezchat2-title">
          {/* D-49 (Batch E, OD-18 opsi (a)): judul header adalah tombol
              yang membuka panel Tentang/version — bukan lagi div statis
              tanpa aksi. Label 'V 01.00' dipertahankan (satu sumber di
              chatUiPersistence.EZRAB_CHAT_AI_VERSION). */}
          <button
            type="button"
            className="ezchat2-name ezchat2-namebtn"
            onClick={() => setAboutOpen(true)}
            title="Tentang Ezrab Chat AI"
            aria-label="Tentang Ezrab Chat AI"
          >
            {presentationMode === 'magic' ? 'EZRAB Magic AI' : 'Ezrab Chat AI'} <span className="ezchat2-ver">V {EZRAB_CHAT_AI_VERSION}</span>
          </button>
        </div>
        <div className="ezchat2-actions">
          {/* Saldo kredit AI (simulasi) — selalu terlihat di header chat;
              tombol + membuka modal top-up simulasi. */}
          <CreditBalance compact />
          {/* Satu-satunya kontrol mode: dropdown header (mode nyata:
              Cepat/fast dan Mendalam/advanced). Bukan daftar model
              provider — tidak ada nama model yang dikarang di sini. */}
          <select
            className="ezchat2-modesel"
            value={mode}
            onChange={(e) => changeChatMode(e.target.value as 'fast' | 'advanced')}
            title="Mode AI"
            aria-label="Mode AI"
            disabled={busy}
          >
            <option value="fast">{t('ai.chat.mode_fast')}</option>
            <option value="advanced">{t('ai.chat.mode_deep')}</option>
          </select>
          <button
            className="ezchat2-new"
            onClick={() => { setMenuOpen(false); newChat(); }}
            disabled={busy || streaming !== null}
            title={t('ai.chat.new_chat_title')}
          >
            <Plus size={15} /> {t('ai.chat.new_chat')}
          </button>
          <div className="ezchat2-menuwrap">
            <button
              className={`ezchat2-menubtn${menuOpen ? ' active' : ''}`}
              onClick={() => { setHistoryOpen(false); setMenuOpen((o) => !o); }}
              title="Menu lainnya"
              aria-label="Menu lainnya"
              aria-expanded={menuOpen}
            >
              <MoreVertical size={17} />
            </button>
            {menuOpen && (
              <div className="ezchat2-menu" role="menu">
                <button
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); setHistoryOpen(true); }}
                >
                  <History size={14} /> Riwayat percakapan
                </button>
                <button
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); setHistoryOpen(false); setPlanOpen(true); }}
                >
                  <ListChecks size={14} /> Rencana tugas
                </button>
                <button
                  role="menuitem"
                  onClick={openReviewPanel}
                >
                  <ClipboardList size={14} /> Review draft
                </button>
                <button
                  role="menuitem"
                  onClick={() => reloadChat()}
                >
                  <RotateCcw size={14} /> Muat Ulang
                </button>
                <button
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); setGameSpaceOpen(true); }}
                >
                  <Gamepad2 size={14} /> Game Space
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {menuOpen && (
        <div className="ezchat2-hist-veil" onClick={() => setMenuOpen(false)} />
      )}
      {historyOpen && (
        <>
          <div className="ezchat2-hist-veil" onClick={() => setHistoryOpen(false)} />
          <div className="ezchat2-hist-panel" role="dialog" aria-label="Riwayat percakapan">
            {historyHead}
            {historyList}
          </div>
        </>
      )}
      {planOpen && (
        <>
          <div className="ezchat2-hist-veil" onClick={() => setPlanOpen(false)} />
          <div className="ezchat2-hist-panel" role="dialog" aria-label="Rencana tugas">
            <div className="ezhist-head">
              <h3 className="ezhist-heading">Rencana Tugas</h3>
              {agentPlan && agentPlan.steps.length > 0 && (
                <button
                  type="button"
                  className="ezhist-newbtn"
                  onClick={() => setPlanDetailsManual(!planDetailsOpen)}
                  aria-expanded={planDetailsOpen}
                  title={planDetailsOpen ? 'Sembunyikan daftar langkah' : 'Tampilkan daftar langkah'}
                >
                  {planDetailsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} {planDetailsOpen ? 'Sembunyikan detail' : 'Lihat detail'}
                </button>
              )}
              <button className="ezhist-newbtn" onClick={() => setPlanOpen(false)}>Tutup</button>
            </div>
            {!agentPlan ? (
              <p className="ezhist-empty">Belum ada rencana tugas untuk proyek ini. Kirim permintaan (mis. "buatkan RAB kandang sapi 20 ekor") dan rencana multi-langkah akan terbentuk di sini.</p>
            ) : (
              <>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-body, #475569)', margin: '4px 0 10px' }}>
                  {agentPlan.objective.goalText} Rencana tersimpan lokal per-perangkat dan selamat dari navigasi maupun reload.
                </p>
                {/* Mockup v2: daftar langkah panjang di-hide bila tidak ada
                    yang butuh perhatian — hanya ringkasan yang tampil. */}
                {!planDetailsOpen ? (
                  <p style={{ fontSize: '12.5px', color: 'var(--ez-color-text-body, #475569)', margin: '4px 0 2px', fontWeight: 600 }}>
                    {planDoneCount} dari {agentPlan.steps.length} langkah selesai
                    {planAttentionCount > 0 ? ` · ${planAttentionCount} langkah perlu perhatian` : ''}
                  </p>
                ) : (
                <div className="ezhist-list">
                  {agentPlan.steps.map((s) => (
                    <div key={s.id} className="ezhist-row" style={{ alignItems: 'flex-start' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: 600 }}>
                          {s.status === 'succeeded' ? '✓ ' : s.status === 'partially-succeeded' ? '◐ ' : s.status === 'failed' ? '✗ ' : s.status === 'awaiting-approval' ? '⏸ ' : s.status === 'blocked' ? '■ ' : s.status === 'cancelled' ? '— ' : s.status === 'running' ? '… ' : '○ '}
                          {s.description}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--ez-color-text-body, #64748b)' }}>
                          {s.tool} · {s.consequence === 'consequential' ? 'konsekwensial — butuh persetujuan Anda' : s.consequence === 'draft' ? 'draft' : 'baca-saja'}
                          {s.error ? ` · Gagal: ${s.error}` : ''}
                          {s.result && s.status !== 'succeeded' ? ` · ${s.result}` : ''}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--ez-color-text-body, #64748b)' }} title={s.selectionReason}>
                          Alasan tool: {s.selectionReason}
                        </div>
                        {s.status === 'awaiting-approval' && (
                          <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                            <button
                              onClick={async () => {
                                const r = approveStep(agentPlan, s.id, 'user');
                                if (!r.ok) return;
                                setAgentPlanTracked(r.plan);
                                // FASE 5 — persetujuan membuka gate DAN
                                // eksekusi langkah berjalan lewat registry
                                // kanonis (bukan jalur lama). Hanya langkah
                                // yang punya runner registry yang
                                // dieksekusi di sini; langkah pemahaman/
                                // tampilan UI tetap hanya membuka gate.
                                // Transfer draft TETAP lewat tombol
                                // push-rab — registry hanya memeriksa
                                // kesiapan (readiness), tidak menulis.
                                if (!effProject || !PLAN_STEP_TOOL_MAP[s.kind]) return;
                                try {
                                  const activeDraft = getLastUniversalDraft(effProject.id);
                                  const exec = await runPlanStepWithRegistry(
                                    s.kind,
                                    { projectId: effProject.id, conversationId: convIdRef.current ?? null, planId: agentPlan.planId, stepId: s.id },
                                    {
                                      rawText: agentPlan.objective.sourceText,
                                      draft: activeDraft,
                                      draftVersion: activeDraft?.version,
                                      structuredSpecs: activeDraft?.structuredSpecs ?? [],
                                    },
                                    { actor: 'user', approval: { actor: 'user', approvedAt: new Date().toISOString() }, channel: 'chat-ai' },
                                  );
                                  const text = exec.ok
                                    ? `Langkah "${s.description}" dijalankan lewat registry: ${exec.output ?? 'selesai.'}`
                                    : `Langkah "${s.description}" tidak dapat dijalankan lewat registry: ${exec.error ?? 'gagal.'}`;
                                  // Pacing (2026-11-28): hasil eksekusi langkah
                                  // adalah balasan asisten — lewat gerbang
                                  // minimum-display, bukan instan. (Perilaku
                                  // persist ikut helper: pesan kini tersimpan
                                  // seperti balasan asisten lain, bukan efemeral.)
                                  await postLocalAssistantPaced(text, { kind: 'local' });
                                  // FASE 6 — hasil eksekusi registry
                                  // disinkronkan ke status langkah di
                                  // panel (bukan hanya pesan chat):
                                  // selesai / selesai-sebagian / gagal /
                                  // terhenti + alasan. Status terminal
                                  // registry saja yang dipetakan; hasil
                                  // non-terminal (mis. awaiting-approval)
                                  // tidak mengubah langkah. Untuk
                                  // transfer-draft, sukses berarti
                                  // kesiapan terverifikasi — langkah
                                  // tetap 'ready' kecuali draft SUDAH
                                  // benar-benar ditransfer (dibaca ulang
                                  // dari singleton sesudah await).
                                  if (exec.record.status === 'succeeded' || exec.record.status === 'partially-succeeded' || exec.record.status === 'failed' || exec.record.status === 'blocked') {
                                    const freshDraft = getLastUniversalDraft(effProject.id);
                                    const transferCompleted = !!(freshDraft?.lastTransfer && freshDraft.lastTransfer.version === freshDraft.version && freshDraft.lastTransfer.projectId === effProject.id);
                                    updateAgentPlan((p) => applyRegistryOutcomeToStep(p, s.id, {
                                      status: exec.record.status as 'succeeded' | 'partially-succeeded' | 'failed' | 'blocked',
                                      message: exec.ok ? (exec.output ?? 'selesai.') : (exec.error ?? 'gagal.'),
                                      transferCompleted,
                                    }).plan);
                                  }
                                } catch {
                                  /* kegagalan registry tidak boleh merusak rencana yang sudah disetujui */
                                }
                              }}
                            >
                              Setujui
                            </button>
                            <button
                              onClick={() => {
                                const r = denyStep(agentPlan, s.id, 'user');
                                if (r.ok) setAgentPlanTracked(r.plan);
                              }}
                            >
                              Tolak
                            </button>
                          </div>
                        )}
                        {s.status === 'failed' && (
                          <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                            <button
                              onClick={() => {
                                const r = retryStep(agentPlan, s.id);
                                if (r.ok) setAgentPlanTracked(r.plan);
                              }}
                            >
                              Coba lagi langkah ini
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                )}
              </>
            )}
          </div>
        </>
      )}
      {/* P6 — panel Review draft (overlay sendiri, lebih lebar dari panel
          riwayat karena memuat tabel item; gaya inline agar tidak
          menyentuh lembar gaya bersama). Draft + lampiran DED dibaca
          segar tiap render; reviewTick memaksa render ulang sesudah
          aksi panel. */}
      {reviewOpen && (() => {
        const d = getLastUniversalDraft(effProject?.id);
        if (!d || !effProject) return null;
        let att: DedAttachment | null = null;
        try {
          att = loadDedAttachment(effProject.id);
        } catch {
          att = null;
        }
        /* Mockup v2: tabel item yang panjang di-hide bila tidak ada yang
         * butuh perhatian — hanya ringkasan (judul, versi, jumlah item,
         * total estimasi, item belum berharga) + tombol "Lihat detail".
         * Aturan otomatis: terbuka bila ada item belum berharga atau
         * peringatan draft; pilihan manual di-reset tiap dialog ditutup. */
        const reviewItems = effectiveItems(d);
        const reviewTotals = computeTotals(d);
        const reviewUnpriced = reviewTotals.unpricedCount;
        const reviewWarnings = d.warnings?.length ?? 0;
        const reviewDetailsOpen = reviewDetailsManual ?? (reviewUnpriced > 0 || reviewWarnings > 0);
        const closeReviewPanel = () => { setReviewOpen(false); setReviewDetailsManual(null); };
        return (
          <>
            <div className="ezchat2-hist-veil" onClick={closeReviewPanel} />
            <div
              role="dialog"
              aria-label="Review draft"
              style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 60,
                width: 'min(980px, calc(100vw - 24px))',
                maxHeight: 'min(82dvh, 760px)',
                overflowY: 'auto',
                background: 'var(--ez-color-surface, #FFFFFF)',
                border: '1px solid var(--ez-color-border-soft, #E2E8F0)',
                borderRadius: 16,
                boxShadow: '0 24px 48px -16px rgba(15,23,42,.28)',
                padding: 16,
              }}
            >
              {!reviewDetailsOpen ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--ez-color-text-primary, #0F172A)' }}>Review Draft — {d.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ez-color-text-body, #475569)' }}>
                        Versi {d.version} · {reviewItems.length} item · Total estimasi {formatRupiah(reviewTotals.estimatedTotal)}
                        {reviewUnpriced > 0 ? ` · ${reviewUnpriced} item belum berharga (PARSIAL)` : ''}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--ez-color-text-body, #475569)', marginTop: 8, fontWeight: 600 }}>
                        {reviewUnpriced === 0 && reviewWarnings === 0
                          ? 'Tidak ada item yang perlu perhatian.'
                          : `${reviewUnpriced > 0 ? `${reviewUnpriced} item belum berharga` : ''}${reviewUnpriced > 0 && reviewWarnings > 0 ? ' · ' : ''}${reviewWarnings > 0 ? `${reviewWarnings} peringatan draft` : ''} — detail disembunyikan manual.`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={closeReviewPanel}
                      style={{ padding: '7px 14px', borderRadius: 10, border: '1px solid var(--ez-color-border-line, #E2E8F0)', background: 'var(--ez-color-surface, #fff)', color: 'var(--ez-color-text-secondary, #334155)', fontWeight: 600, fontSize: 13, cursor: 'pointer', flexShrink: 0 }}
                      aria-label="Tutup panel review"
                    >
                      Tutup
                    </button>
                  </div>
                  <button
                    type="button"
                    className="ezhist-newbtn"
                    onClick={() => setReviewDetailsManual(true)}
                    aria-expanded={false}
                    style={{ marginTop: 12 }}
                  >
                    <ChevronDown size={13} /> Lihat detail
                  </button>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 4 }}>
                    <button
                      type="button"
                      className="ezhist-newbtn"
                      onClick={() => setReviewDetailsManual(false)}
                      aria-expanded
                    >
                      <ChevronUp size={13} /> Sembunyikan detail
                    </button>
                  </div>
                  <DraftReviewPanel
                    draft={d}
                    projectId={effProject.id}
                    dedAttachment={att}
                    pendingRevision={pendingRevisionRef.current}
                    onApplyDraft={handleApplyReviewDraft}
                    onResolveMissing={handleResolveMissingFromPanel}
                    onActivateRevision={handleActivateRevisionFromPanel}
                    onCancelRevision={handleCancelRevisionFromPanel}
                    onCompareVersions={handleCompareVersionsFromPanel}
                    onClose={closeReviewPanel}
                  />
                </>
              )}
            </div>
          </>
        );
      })()}
      </div>{/* /.ezchat2-headerwrap */}

      <div className="ezchat2-main">
      {presentationMode === 'magic' && (
        <div
          className="ezchat2-magicbar"
          role="note"
          style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '8px 14px', background: 'var(--ez-color-surface-secondary, #EEF2FF)', borderBottom: '1px solid var(--ez-color-border-line, #E2E8F0)', fontSize: '12px', color: 'var(--ez-color-text-body, #334155)' }}
        >
          <span>
            Mode <strong>EZRAB Magic AI</strong> — workflow generasi proyek. Percakapan, draft, dan proyek Anda sama dengan EZRAB Chat AI.
          </span>
          <button
            type="button"
            onClick={() => setPresentationMode('chat')}
            style={{ marginLeft: 'auto', padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--ez-color-border-line, #E2E8F0)', background: 'var(--ez-color-surface, #fff)', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer' }}
          >
            Buka tampilan Chat AI
          </button>
        </div>
      )}
      {presentationMode === 'chat' && enteredViaMagic && (
        <div
          className="ezchat2-magicbar"
          role="note"
          style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 14px', background: 'var(--ez-color-surface-secondary, #EEF2FF)', borderBottom: '1px solid var(--ez-color-border-line, #E2E8F0)', fontSize: '12px', color: 'var(--ez-color-text-body, #334155)' }}
        >
          <span>Anda masuk lewat EZRAB Magic AI — percakapan dan draft proyek tetap sama di kedua tampilan.</span>
          <button
            type="button"
            onClick={() => setPresentationMode('magic')}
            style={{ marginLeft: 'auto', padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--ez-color-border-line, #E2E8F0)', background: 'var(--ez-color-surface, #fff)', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer' }}
          >
            Kembali ke mode Magic AI
          </button>
        </div>
      )}
      {handoffOffer && presentationMode === 'magic' && (
        <div
          className="ezchat2-handoff"
          role="note"
          style={{ margin: '10px 14px 0', padding: '10px 12px', borderRadius: '8px', background: '#FFFBEB', border: '1px solid #FDE68A', fontSize: '12.5px', color: '#92400E', lineHeight: 1.5 }}
        >
          <p style={{ margin: '0 0 8px' }}>{handoffOffer}</p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => { setPresentationMode('chat'); setHandoffOffer(null); }}
              style={{ padding: '6px 12px', borderRadius: '6px', background: 'var(--ez-color-primary, #2563EB)', color: '#fff', border: 'none', fontSize: '12px', fontWeight: 650, cursor: 'pointer' }}
            >
              {HANDOFF_CHOICE_CHAT}
            </button>
            <button
              type="button"
              onClick={() => setHandoffOffer(null)}
              style={{ padding: '6px 12px', borderRadius: '6px', background: '#fff', color: '#92400E', border: '1px solid #FDE68A', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
            >
              {HANDOFF_CHOICE_STAY}
            </button>
          </div>
        </div>
      )}
      {/* ===== Header ===== */}


      {/* ===== Body ===== */}
      <div className="ezchat2-body" ref={scrollRef} onScroll={onBodyScroll}>
        {messages.length === 0 ? (
          <div className="ezchat2-empty">
            {/* Maskot BESAR di tengah mode awal (owner 2026-10-24: maskot
                jangan dihilangkan dari mode chat) — komponen kanonis yang
                sama dengan hero dashboard, eye-tracking INTERAKTIF aktif. */}
            <div className="ezchat2-hero-mascot" aria-hidden="true">
              <EZRABMascotLucu
                size={168}
                enableEyeTracking
                enableBlink
                enableFloat
                interactive
              />
            </div>
            <h2 className="ezchat2-greet">{t('ai.chat.greet_1')}</h2>
            <p className="ezchat2-sub">{t('ai.chat.sub')}</p>
            {composer(true)}
          </div>
        ) : (
          <div className="ezchat2-list">
            {messages.map((m, i) => m.role === 'user' ? (
              <div key={i} className="ezchat2-row user">
                <div className="ezchat2-col">
                  <div className="ezchat2-bubble user">
                    {m.imageUrl && (
                      <img src={m.imageUrl} alt={m.imageName} className="ezchat2-attimg" />
                    )}
                    <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                  </div>
                  <div className="ezchat2-ts">{fmtTime(m.ts)}</div>
                </div>
              </div>
            ) : (
              <div key={i} className={`ezchat2-row ai ${m.isError ? 'error' : ''}`}>
                <img src={MASCOT_PNG} alt="Ezrab" className="ezchat2-avatar" />
                <div className="ezchat2-col">
                  <div className="ezchat2-bubble ai">
                    {/* D3: kontainer teks menjadi scroll-container horizontal
                        (overflowX auto + maxWidth 100%) agar tabel RAB lebar
                        (md-table, min-content ±755px) dapat digeser di dalam
                        gelembung (696px) alih-alih terpotong; layout halaman
                        tidak berubah, teks biasa tetap membungkus normal. */}
                    <div className="ezchat2-text md-body" style={{ overflowX: 'auto', maxWidth: '100%' }}>{renderMarkdown(m.content)}</div>
                    {/* P0 Command Center: action buttons (+ tombol
                        "Lengkapi dengan Full AI" render-time bila jawaban
                        ini draft parsial ber-budget yang bisa dilengkapi) */}
                    {(() => {
                      const actions = withBudgetFullAiAction(m);
                      if (actions.length === 0) return null;
                      return (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                          {actions.map((btn, bi) => (
                            <button key={bi}
                              onClick={() => handleActionButton(btn)}
                              style={{
                                padding: '8px 14px', borderRadius: 8, border: '1px solid #0EA5E9',
                                background: '#EFF6FF', color: '#1E3A5F', fontWeight: 600,
                                fontSize: 13, cursor: 'pointer',
                              }}>
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      );
                    })()}
                    {/* Kuesioner spesifikasi adaptif (2026-11-12): kartu
                        interaktif di dalam pesan yang sama */}
                    {m.questionnaire && (
                      <QuestionnaireCard
                        payload={m.questionnaire}
                        submitted={m.questionnaireSubmitted === true}
                        onSubmit={(answers) => handleQuestionnaireSubmit(i, answers)}
                      />
                    )}
                    {/* Asisten AI: kartu konfirmasi operasi spreadsheet */}
                    {m.planId && (
                      <PlanControls
                        planId={m.planId}
                        busy={busyPlanId === m.planId}
                        onConfirm={handleConfirmPlan}
                        onCancel={handleCancelPlan}
                      />
                    )}
                    {/* D-50 (16 Nov 2026): dialog Quick Action lokal
                        (klik chip saran) + chip saran lanjutan dari
                        service — cerminan render EzrabCoAssistantChatbox.
                        Dialog & chip efemeral sesi (tidak dipersist). */}
                    {m.quickActionResponse && (
                      <QuickActionDialogueRenderer
                        data={m.quickActionResponse}
                        onAnswer={handleQuickActionAnswer}
                        onGoBack={handleQuickActionGoBack}
                        onCancel={handleQuickActionCancel}
                        onConfirm={handleQuickActionConfirm}
                        isLoading={qaBusy}
                      />
                    )}
                    {m.followUpSuggestions && m.followUpSuggestions.length > 0 && (
                      <QuickActionFollowUpSuggestions
                        suggestions={m.followUpSuggestions}
                        onSelectSuggestion={handleSelectSuggestion}
                        disabled={busy || qaBusy}
                      />
                    )}
                    <div className="ezchat2-meta">
                      {/* Masking (defense-in-depth): m.model is dormant today
                          (service never sets it) but the render path is live. */}
                      {m.model && <span className="ezchat2-model"><Sparkles size={11} /> {maskAiModelName(m.model)}</span>}
                      {m.creditsUsed !== undefined && (
                        <span className="ezchat2-model" title="Pemakaian simulasi frontend — bukan penagihan nyata">
                          ⚡ {m.creditsUsed} kredit (simulasi)
                        </span>
                      )}
                      <button className="ezchat2-copy" onClick={() => copyMsg(i, m.content)} title="Salin jawaban (teks bersih)" aria-label="Salin jawaban sebagai teks bersih">
                        {copiedIdx === i ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                      <button className="ezchat2-copy" onClick={() => copyMsgMarkdown(i, m.content)} title="Salin sebagai Markdown (sumber)" aria-label="Salin jawaban sebagai Markdown">
                        {copiedMdIdx === i ? <Check size={13} /> : <FileText size={13} />}
                      </button>
                      {/* Live fix 2026-11-15 (workstream 3): jawaban berisi
                          item AHSP (format kanonis) mendapat aksi transfer
                          eksplisit ke Spreadsheet — sebelumnya hanya ada
                          tombol salin dan tidak ada jalur ke spreadsheet. */}
                      {extractAhspCodesFromAnswer(m.content).length > 0 && (
                        <button
                          className="ezchat2-copy"
                          onClick={() => pushAnswerItemsToSpreadsheet(i)}
                          title="Tambah item AHSP teratas dari jawaban ini ke Spreadsheet RAB proyek aktif"
                          aria-label="Tambah item AHSP ke Spreadsheet RAB"
                          style={{ width: 'auto', padding: '0 10px', gap: 5, fontSize: 12, fontWeight: 600 }}
                        >
                          <Plus size={13} /> Tambah ke Spreadsheet
                        </button>
                      )}
                    </div>
                  </div>
                  {/* Coba Lagi: hanya pada entry error dari pipeline AI
                      yang menjadi pesan terakhir dan masih ada prompt
                      terakhir untuk dikirim ulang. */}
                  {m.isError && m.fromAi && i === messages.length - 1 && getRetryPrompt() && (
                    <button
                      onClick={retryLastAi}
                      disabled={busy}
                      title="Kirim ulang pertanyaan terakhir ke AI"
                      style={{
                        alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6,
                        marginTop: 6, padding: '7px 13px', borderRadius: 8,
                        border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#991B1B',
                        fontWeight: 600, fontSize: 13, cursor: busy ? 'default' : 'pointer',
                        opacity: busy ? 0.6 : 1,
                      }}>
                      <RotateCcw size={13} /> {t('common.coba_lagi')}
                    </button>
                  )}
                  <div className="ezchat2-ts">{fmtTime(m.ts)}</div>
                </div>
              </div>
            ))}
            {/* Streaming Fase 2 (mockup-chat-ai-streaming): jawaban tampil
                kata per kata + kursor berkedip; tabel RAB terisi baris per
                baris dan total menghitung naik (lihat renderStreamingContent
                + streamingReveal.ts). Sesudah reveal selesai, entry penuh
                ditempel ke `messages` dan gelembung ini hilang. */}
            {streaming && (
              <div className="ezchat2-row ai">
                <img src={MASCOT_PNG} alt="Ezrab" className="ezchat2-avatar" />
                <div className="ezchat2-col">
                  {/* Audit Area C 2026-12-02: klik gelembung streaming =
                      selesaikan reveal seketika (entry + tombol aksi
                      langsung ditempel) — pacing tidak boleh menahan
                      aksi pengguna yang sudah tahu mau menekan apa. */}
                  <div
                    className="ezchat2-bubble ai"
                    onClick={finishStreamingRevealNow}
                    title="Klik untuk menampilkan jawaban lengkap"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="ezchat2-text md-body" style={{ overflowX: 'auto', maxWidth: '100%' }}>
                      {renderStreamingContent(streaming.plan, streaming.step)}
                      <span className="ezstream-cursor" aria-hidden="true" />
                    </div>
                  </div>
                  <div className="ezchat2-ts">{fmtTime(streaming.entry.ts)}</div>
                </div>
              </div>
            )}
            {busy && (
              <div className="ezchat2-row ai">
                <img src={MASCOT_PNG} alt="Ezrab" className="ezchat2-avatar thinking" />
                <div className="ezchat2-bubble ai typing">
                  {/* Streaming Fase 2 (mockup-chat-ai-streaming): sparkle
                      berdenyut + status tahap berkilau. Tahapnya tetap label
                      TAHAP NYATA dari event eksekusi (bukan karangan).
                      Owner 2026-11-27: teks waktu berjalan ("1,4 dtk")
                      dihapus dari indikator ini. */}
                  <Sparkles size={15} className="ezstream-spark" aria-hidden="true" />
                  <span className="tdot" /><span className="tdot" /><span className="tdot" />
                  {/* P2: bila eksekusi runtime sudah melewati 'preparing',
                      tampilkan label TAHAP NYATA terakhir (dari event
                      eksekusi — S9: diturunkan dari stageHistory lewat
                      reportedExecutionStage); sebelum itu — termasuk
                      seluruh cabang jawaban lokal deterministik yang
                      sinkron dan tidak punya event tahap — teks status
                      klasifikasi lama tetap dipakai (tanpa tahap karangan). */}
                  <span className="ezchat2-thinking ezstream-shimmer">{reportedActiveStage && reportedActiveStage !== 'preparing' ? EXECUTION_STAGE_LABELS[reportedActiveStage] : thinkingText}</span>
                  {/* Berhenti — pembatalan EKSPLISIT satu-satunya (lifecycle
                      fix 2026-11-12). Navigasi tidak pernah membatalkan;
                      tombol ini menghentikan request aktif ini saja. */}
                  <button
                    type="button"
                    onClick={stopActiveExecution}
                    disabled={!activeExec}
                    title="Hentikan jawaban ini"
                    aria-label="Hentikan jawaban AI"
                    style={{
                      marginLeft: 8, padding: '4px 10px', borderRadius: 999,
                      border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#991B1B',
                      fontWeight: 600, fontSize: 12, cursor: !activeExec ? 'default' : 'pointer',
                      opacity: !activeExec ? 0.5 : 1, flexShrink: 0,
                    }}>
                    Berhenti
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== Banner follow-up proaktif FASE 3 (AGT-12) =====
          Pekerjaan belum selesai dari rencana tugas, disajikan SEKALI
          saat pengguna kembali — di dalam chat, bukan toast. */}
      {followUpBanner && (
        <div role="status" style={{
          margin: '0 16px 8px', padding: '10px 14px', borderRadius: 10,
          border: '1px solid #2563EB', background: '#EFF6FF', color: '#1E40AF',
          fontSize: 13, whiteSpace: 'pre-line',
        }}>
          {followUpBanner}
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                setFollowUpBanner(null);
                updateAgentPlan((p) => ({ ...p, followUpShownAt: new Date().toISOString() }));
                setPlanOpen(true);
              }}
              style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #2563EB', background: '#FFF', color: '#1E40AF', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
            >
              Lihat rencana
            </button>
            <button
              type="button"
              onClick={() => {
                setFollowUpBanner(null);
                updateAgentPlan((p) => ({ ...p, followUpShownAt: new Date().toISOString() }));
              }}
              style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFF', color: '#334155', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* ===== Banner kegagalan persist (NEW-02, Batch E) =====
          Pesan yang gagal tersimpan ke riwayat tampil di sini — tidak
          pernah diam-diam terlihat seperti sukses. Banner hilang sendiri
          sesudah satu persist berhasil, atau ditutup manual. */}
      {persistError && (
        <div role="alert" style={{
          margin: '0 16px 8px', padding: '10px 14px', borderRadius: 10,
          border: '1px solid #DC2626', background: '#FEF2F2', color: '#991B1B',
          fontSize: 13, whiteSpace: 'pre-line',
        }}>
          {persistError}
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => { setPersistError(null); reloadChat(); }}
              style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #DC2626', background: '#FFF', color: '#991B1B', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
            >
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={() => setPersistError(null)}
              style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#FFF', color: '#334155', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* ===== Banner INTERRUPTED (jaminan reload §8) =====
          Tampil bila percakapan berakhir pada pesan pengguna tanpa balasan
          dan tanpa eksekusi hidup. Aksi manual Coba Lagi — tidak pernah
          auto-resubmit (request berbayar tidak boleh diduplikasi diam-diam). */}
      {interruptedPrompt && !busy && (
        <div role="status" style={{
          margin: '0 16px 8px', padding: '10px 14px', borderRadius: 10,
          border: '1px solid #F59E0B', background: '#FFFBEB', color: '#92400E',
          fontSize: 13, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        }}>
          <span>Permintaan terakhir terputus sebelum selesai (halaman dimuat ulang atau ditutup saat AI sedang menjawab).</span>
          <button
            type="button"
            onClick={retryLastAi}
            style={{
              padding: '6px 12px', borderRadius: 8, border: '1px solid #D97706',
              background: '#FFF', color: '#92400E', fontWeight: 700, fontSize: 13, cursor: 'pointer',
            }}>
            {t('common.coba_lagi')}
          </button>
        </div>
      )}

      {/* ===== Composer di bawah (hanya saat sudah ada percakapan) ===== */}
      {messages.length > 0 && composer(false)}
      </div>{/* /.ezchat2-main */}

      {/* ===== Dialog saldo tidak cukup (simulasi) ===== */}
      {creditConfirm && (
        <div className="aic-modal-veil" onClick={() => setCreditConfirm(null)} role="dialog" aria-modal="true" aria-label="Saldo kredit tidak cukup">
          <div className="aic-modal aic" onClick={(e) => e.stopPropagation()}>
            <h3>Saldo kredit tidak cukup</h3>
            <p className="aic-sub">
              Mode {mode === 'fast' ? t('ai.chat.mode_fast') : t('ai.chat.mode_deep')} membutuhkan estimasi hingga{' '}
              <strong>{creditConfirm.estimate} kredit (simulasi)</strong>, sedangkan saldo
              simulasi Anda {balance.total.toLocaleString('id-ID')} kredit.
            </p>
            <div className="aic-confirm-list">
              <div className="row"><span>Estimasi pemakaian</span><strong>{creditConfirm.estimate} kredit</strong></div>
              <div className="row"><span>Saldo simulasi</span><strong>{balance.total.toLocaleString('id-ID')} kredit</strong></div>
            </div>
            <div className="aic-modal-actions">
              <button type="button" className="aic-btn-ghost" onClick={() => setCreditConfirm(null)}>{t('common.batal')}</button>
              <button type="button" className="aic-btn-ghost" onClick={() => { setCreditConfirm(null); setCreditTopUpOpen(true); }}>
                Top-up (simulasi)
              </button>
              <button type="button" className="aic-btn-primary" onClick={() => creditConfirm.pending()}>
                Tetap kirim
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ===== Dialog konfirmasi hapus percakapan (D-48, Batch E) =====
          Pola dialog in-app yang sama dengan Batch A (D-68/D-84).
          Mutasi hapus hanya berjalan dari tombol "Hapus" di sini. */}
      {pendingDeleteConv && (
        <div className="aic-modal-veil" onClick={() => setPendingDeleteConv(null)} role="dialog" aria-modal="true" aria-label="Konfirmasi hapus percakapan">
          <div className="aic-modal aic" onClick={(e) => e.stopPropagation()}>
            <h3>Hapus percakapan ini?</h3>
            <p className="aic-sub">
              Percakapan <strong>{pendingDeleteConv.title}</strong> ({pendingDeleteConv.messageCount} pesan)
              akan dihapus permanen beserta memori yang dipelajari dari percakapan ini.
              Tindakan ini tidak dapat dibatalkan. Percakapan lain tidak berubah.
            </p>
            <div className="aic-modal-actions">
              <button type="button" className="aic-btn-ghost" onClick={() => setPendingDeleteConv(null)}>{t('common.batal')}</button>
              <button
                type="button"
                className="aic-btn-primary"
                onClick={() => { const id = pendingDeleteConv.id; setPendingDeleteConv(null); deleteHistoryItem(id); }}
              >
                {t('common.hapus')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Panel Tentang/version (D-49, Batch E — OD-18 opsi (a)) =====
          Dibuka dari judul header. Menampilkan info versi + mode nyata
          saat ini + konteks proyek — tanpa angka yang dikarang. */}
      {aboutOpen && (
        <div className="aic-modal-veil" onClick={() => setAboutOpen(false)} role="dialog" aria-modal="true" aria-label="Tentang Ezrab Chat AI">
          <div className="aic-modal aic" onClick={(e) => e.stopPropagation()}>
            <h3>{presentationMode === 'magic' ? 'EZRAB Magic AI' : 'Ezrab Chat AI'}</h3>
            <p className="aic-sub">
              Asisten AI EZRAB untuk estimasi RAB, AHSP 2026, dan analisis proyek.
            </p>
            <div className="aic-confirm-list">
              <div className="row"><span>{t('common.versi')}</span><strong>V {EZRAB_CHAT_AI_VERSION}</strong></div>
              <div className="row"><span>Mode AI</span><strong>{mode === 'fast' ? t('ai.chat.mode_fast') : t('ai.chat.mode_deep')}</strong></div>
              <div className="row"><span>Proyek aktif</span><strong>{effProject?.name ?? 'Tanpa proyek aktif'}</strong></div>
              <div className="row"><span>Percakapan tersimpan</span><strong>{historyItems.length} percakapan</strong></div>
            </div>
            <p className="aic-sub">
              Percakapan tersimpan lokal di perangkat ini.
            </p>
            <div className="aic-modal-actions">
              <button type="button" className="aic-btn-primary" onClick={() => setAboutOpen(false)}>{t('common.tutup')}</button>
            </div>
          </div>
        </div>
      )}
      {creditTopUpOpen && <CreditTopUpModal onClose={() => setCreditTopUpOpen(false)} />}

      {/* ===== EZRAB Game Space — in-chat interactive panel ===== */}
      {gameSpaceOpen && (
        <Suspense fallback={null}>
          <GameSpaceOverlay onClose={() => setGameSpaceOpen(false)} />
        </Suspense>
      )}

      {/* ===== P0/P1/P2: Wizard → Design Studio flow ===== */}
      {rabWizardOpen && (
        <Suspense fallback={null}>
          <div style={{
            position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,0.6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}>
            <div style={{ maxWidth: 1150, width: '100%', maxHeight: '92vh', overflowY: 'auto', background: 'var(--ez-color-background)', borderRadius: 16 }}
              onClick={e => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 12px 0' }}>
                <button onClick={() => setRabWizardOpen(false)}
                  style={{ padding: '7px 14px', borderRadius: 10, border: '1px solid var(--ez-color-border)', background: 'var(--ez-color-surface)', color: 'var(--ez-color-text-secondary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
                  ✕ {t('common.tutup')}
                </button>
              </div>
              <DesignWizardFlowLazy
                onClose={() => setRabWizardOpen(false)}
              />
            </div>
          </div>
        </Suspense>
      )}

      {/* ===== P2: AI Design Studio overlay ===== */}
      {designStudioOpen && (
        <Suspense fallback={null}>
          <div style={{
            position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,0.75)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}>
            <div style={{ maxWidth: 1150, width: '100%', maxHeight: '92vh', overflowY: 'auto', background: 'var(--ez-color-background)', borderRadius: 16, padding: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 8px 0' }}>
                <button onClick={() => setDesignStudioOpen(false)}
                  style={{ padding: '7px 14px', borderRadius: 10, border: '1px solid var(--ez-color-border)', background: 'var(--ez-color-surface)', color: 'var(--ez-color-text-secondary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
                  ✕ {t('common.tutup')}
                </button>
              </div>
              <DesignStudioLazy initialPrompt={designPrompt} />
            </div>
          </div>
        </Suspense>
      )}
    </div>
  );
};

export default EzrabAiView;
