import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  FileText,
  Maximize2,
  Mic,
  Minimize2,
  Minus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  X,
  AlertCircle,
  PlusCircle,
  Check,
  ExternalLink,
} from 'lucide-react';
import { RabItem, Project, UserRole, QTOItem } from '../../types';
import { ActionProposal } from '../../services/aiApiClient';
import { coAssistantService, CoAssistantMessage, resolveClientWizardStep, formatSelectedItemDisplay, isItemApplyProposal } from '../../services/coAssistantService';
import { isAbortError } from '../../ai-tools/aiResponseTiming';
import { quickActionService } from '../../services/quickActionService';
import { QUICK_ACTIONS_LIST, QUICK_ACTION_CONTRACTS } from '../../data/quickActionContracts';
import { composeQuickActionSend, type QuickActionSendRequest } from '../../services/ai/quickActionToken';
import { AssistantWizardRenderer } from './AssistantWizardRenderer';
import { QuickActionDialogueRenderer } from './QuickActionDialogueRenderer';
import { QuickActionFollowUpSuggestions } from './QuickActionFollowUpSuggestions';
import { EZRABMascotLucu } from '../mascot/EZRABMascotLucu';
import ezrabAvatarImg from '../../assets/ezrab_avatar.png';
import { unifiedConversationStore } from '../../services/ai/conversation/unifiedConversationStore';
import { renderMarkdown } from '../../ai-tools/ezrab-ai/markdown';
import '../../ai-tools/ezrab-ai/markdown.css';
import { useI18n } from '../../i18n/I18nContext';
import { STT_LOCALES } from '../../i18n/dictionaries';

export type ChatboxDisplayMode = 'closed' | 'compact' | 'expanded' | 'minimized';

interface EzrabCoAssistantChatboxProps {
  mode: ChatboxDisplayMode;
  onModeChange: (mode: ChatboxDisplayMode) => void;
  currentProject: Project | null;
  projectRabItems?: RabItem[];
  projectQtoItems?: QTOItem[];
  selectedRabItem?: RabItem | null;
  selectedQtoItem?: QTOItem | null;
  projects?: Project[];
  currentProjectId?: string | null;
  onSelectProject?: (projectId: string) => void;
  activeModule?: string;
  userRole?: UserRole;
  userName?: string;
  onAddRabItemDirect?: (item: Partial<RabItem> & { description: string; volume: number; unit: string; unitPrice?: number; ahspCode?: string; category?: string }) => void;
  onOpenSuperView?: (conversationId?: string) => void;
}

const QUICK_ACTIONS = [
  {
    id: 'audit_rab',
    actionId: 'AUDIT_RAB',
    icon: CheckCircle2,
    title: 'Audit RAB',
    prompt: 'Bantu saya melakukan audit RAB',
  },
  {
    id: 'hitung_volume',
    actionId: 'HITUNG_VOLUME',
    icon: Search,
    title: 'Hitung Volume',
    prompt: 'Bantu saya menghitung volume pekerjaan',
  },
  {
    id: 'cari_ahsp',
    actionId: 'CARI_AHSP',
    icon: Sparkles,
    title: 'Cari AHSP',
    prompt: 'Saya bantu mencari AHSP yang sesuai',
  },
  {
    id: 'cari_harga',
    actionId: 'CARI_HARGA',
    icon: Search,
    title: 'Cari Harga',
    prompt: 'Bantu saya mencari harga material, upah, atau alat',
  },
  {
    id: 'analisis_ded',
    actionId: 'ANALISIS_DED',
    icon: FileText,
    title: 'Analisis DED',
    prompt: 'Bantu saya menganalisis dokumen DED',
  },
  {
    id: 'buat_laporan',
    actionId: 'BUAT_LAPORAN',
    icon: FileText,
    title: 'Buat Laporan',
    prompt: 'Bantu saya membuat laporan proyek',
  },
  {
    id: 'periksa_kurva_s',
    actionId: 'PERIKSA_KURVA_S',
    icon: CheckCircle2,
    title: 'Periksa Kurva S',
    prompt: 'Bantu saya memeriksa Kurva S proyek',
  },
  {
    id: 'jelaskan_item',
    actionId: 'JELASKAN_ITEM',
    icon: FileText,
    title: 'Jelaskan Item',
    prompt: 'Item pekerjaan atau data apa yang ingin Anda jelaskan?',
  },
  {
    id: 'recalculate',
    actionId: 'RECALCULATE',
    icon: CheckCircle2,
    title: 'Recalculate',
    prompt: 'Bantu saya menghitung ulang RAB',
  },
  {
    id: 'bantuan_fitur',
    actionId: 'BANTUAN_FITUR',
    icon: Sparkles,
    title: 'Bantuan Fitur',
    prompt: 'Saya bisa membantu Anda menggunakan EZRAB. Fitur apa yang ingin Anda pelajari?',
  },
] as const;

/**
 * Tipe minimal Web Speech API (SpeechRecognition belum distandardisasi penuh
 * di lib.dom TypeScript, dan Chrome menyediakannya sebagai webkitSpeechRecognition).
 * Didefinisikan lokal agar tidak bergantung pada @types tambahan.
 */
interface EzrabSpeechAlternative {
  transcript: string;
  confidence: number;
}
interface EzrabSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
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
interface EzrabSpeechRecognitionErrorEvent {
  readonly error: string;
}
interface EzrabSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: EzrabSpeechRecognitionEvent) => void) | null;
  onerror: ((event: EzrabSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** Ambil konstruktor SpeechRecognition bawaan browser, atau null jika tidak didukung. */
const getSpeechRecognitionCtor = (): (new () => EzrabSpeechRecognition) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    | (new () => EzrabSpeechRecognition)
    | undefined;
  return Ctor ?? null;
};

export const EzrabCoAssistantChatbox: React.FC<EzrabCoAssistantChatboxProps> = ({
  mode,
  onModeChange,
  currentProject,
  projectRabItems = [],
  projectQtoItems = [],
  selectedRabItem,
  selectedQtoItem,
  projects = [],
  onSelectProject,
  activeModule = 'rab-estimasi',
  userRole = 'ESTIMATOR',
  onAddRabItemDirect,
  onOpenSuperView,
}) => {
  const [messages, setMessages] = useState<CoAssistantMessage[]>([]);
  const [inputQuery, setInputQuery] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [thinkingStep, setThinkingStep] = useState('Menganalisis proyek...');
  const [isExpanded, setIsExpanded] = useState(false);
  const [isProjectDropdownOpen, setIsProjectDropdownOpen] = useState(false);
  const [contextChipVisible, setContextChipVisible] = useState(true);
  const [appliedProposalIds, setAppliedProposalIds] = useState<Set<string>>(new Set());
  /**
   * D-50 (Batch E): Quick Action yang menunggu konfirmasi. Klik tombol
   * Quick Action HANYA mengisi state ini (dialog terbuka) — pengiriman
   * ke AI hanya terjadi sesudah pengguna menekan "Kirim" di dialog.
   * Batal = tidak ada yang dikirim, tidak ada yang dipersist.
   */
  const [pendingQuickAction, setPendingQuickAction] = useState<(QuickActionSendRequest & { title: string }) | null>(null);
  useEffect(() => {
    if (!pendingQuickAction) return undefined;
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPendingQuickAction(null); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [pendingQuickAction]);

  // i18n (hook aman tanpa provider — default bahasa Indonesia)
  const { lang, t } = useI18n();

  // --- Speech-to-Text (Web Speech API, bawaan browser) ---
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<EzrabSpeechRecognition | null>(null);
  /** Teks yang sudah ada di input sebelum sesi dikte dimulai. */
  const sttBaseTextRef = useRef('');
  /** Akumulasi transkrip FINAL selama sesi berjalan. */
  const sttFinalRef = useRef('');

  /** Tampilkan pemberitahuan inline di area chat (mekanisme pesan yang sudah ada). */
  const pushSttNotice = (text: string) => {
    const notice: CoAssistantMessage = {
      id: `stt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'ai',
      text,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      isError: true,
    };
    setMessages((prev) => [...prev, notice]);
  };

  /** Hentikan sesi STT yang sedang berjalan (jika ada). */
  const stopListening = () => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    sttFinalRef.current = '';
    setIsListening(false);
    if (rec) {
      try {
        rec.abort();
      } catch {
        /* abaikan — sesi mungkin sudah berakhir */
      }
    }
  };

  const handleMicClick = () => {
    // Klik ulang saat merekam = berhenti.
    if (isListening) {
      stopListening();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      pushSttNotice(t('chat.stt_unsupported'));
      return;
    }
    const rec = new Ctor();
    rec.lang = STT_LOCALES[lang];
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    sttBaseTextRef.current = inputQuery;
    sttFinalRef.current = '';
    recognitionRef.current = rec;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) {
          sttFinalRef.current += text;
        } else {
          interim += text;
        }
      }
      // Gabungkan: teks lama + hasil final + interim (live) dengan spasi.
      const parts = [sttBaseTextRef.current, sttFinalRef.current, interim].filter(
        (p) => p.trim().length > 0,
      );
      setInputQuery(parts.join(' '));
      // Sesuaikan tinggi textarea seperti saat mengetik manual.
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 100)}px`;
      }
    };

    rec.onerror = (event) => {
      const err = event?.error ?? '';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        pushSttNotice(t('chat.stt_permission_denied'));
      } else if (err === 'no-speech') {
        pushSttNotice(t('chat.stt_no_speech'));
      } else if (err === 'audio-capture') {
        pushSttNotice(t('chat.stt_audio_capture'));
      } else if (err !== 'aborted') {
        pushSttNotice(t('chat.stt_service_error'));
      }
    };

    rec.onend = () => {
      recognitionRef.current = null;
      sttFinalRef.current = '';
      setIsListening(false);
    };

    try {
      rec.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      pushSttNotice(t('chat.stt_service_error'));
    }
  };

  // Bersihkan sesi STT saat komponen unmount agar tidak bocor.
  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.abort();
        } catch {
          /* abaikan */
        }
      }
    };
  }, []);

  // Hentikan sesi STT yang berjalan saat bahasa antarmuka diganti
  // (SpeechRecognition.lang tidak bisa diubah di tengah sesi).
  useEffect(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      sttFinalRef.current = '';
      setIsListening(false);
      try {
        rec.abort();
      } catch {
        /* abaikan */
      }
    }
  }, [lang]);

  // Viewport & Mobile responsiveness
  const [isMobile, setIsMobile] = useState(() => {
    return typeof window !== 'undefined' ? window.innerWidth < 768 : false;
  });

  // Soft-keyboard offset (mobile): keeps the composer visible above the
  // on-screen keyboard. Desktop is unaffected (offset stays 0).
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  useEffect(() => {
    if (!isMobile) {
      setKeyboardOffset(0);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const gap = window.innerHeight - vv.height - vv.offsetTop;
      setKeyboardOffset(Math.max(0, Math.round(gap)));
    };
    vv.addEventListener('resize', onResize);
    onResize();
    return () => vv.removeEventListener('resize', onResize);
  }, [isMobile]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const stopGenerationRef = useRef(false);

  const isClosed = mode === 'closed' || mode === 'minimized';
  const projectName = currentProject?.name || 'Belum ada proyek aktif';

  // Synchronize messages with Unified Conversation Store (Resolves F-02)
  useEffect(() => {
    const pId = currentProject?.id;
    if (!pId) return;

    try {
      const conv = unifiedConversationStore.getOrCreateActiveConversation(pId);
      if (conv.messages.length > 0) {
        setMessages(conv.messages.map((m) => ({
          id: m.id,
          role: m.role === 'user' ? 'user' : 'ai',
          text: m.content,
          timestamp: m.timestamp,
          badge: m.badge,
          stats: m.stats,
          actionProposal: m.actionProposal ? {
            actionId: m.actionProposal.id,
            toolName: m.actionProposal.action,
            parameters: (m.actionProposal.proposedChanges as any)?.item || m.actionProposal.input || {},
            description: m.actionProposal.description,
            requiresConfirmation: m.actionProposal.requiresApproval,
          } : undefined,
          table: m.table,
          wizardResponse: m.wizardResponse,
          quickActionResponse: m.quickActionResponse,
          followUpSuggestions: m.followUpSuggestions,
          isError: m.isError,
        })));
      }
    } catch {}

    const unsubscribe = unifiedConversationStore.subscribe((event) => {
      if (event.projectId !== pId) return;
      try {
        const currentConv = unifiedConversationStore.getOrCreateActiveConversation(pId);
        setMessages(currentConv.messages.map((m) => ({
          id: m.id,
          role: m.role === 'user' ? 'user' : 'ai',
          text: m.content,
          timestamp: m.timestamp,
          badge: m.badge,
          stats: m.stats,
          actionProposal: m.actionProposal ? {
            actionId: m.actionProposal.id,
            toolName: m.actionProposal.action,
            parameters: (m.actionProposal.proposedChanges as any)?.item || m.actionProposal.input || {},
            description: m.actionProposal.description,
            requiresConfirmation: m.actionProposal.requiresApproval,
          } : undefined,
          table: m.table,
          wizardResponse: m.wizardResponse,
          quickActionResponse: m.quickActionResponse,
          followUpSuggestions: m.followUpSuggestions,
          isError: m.isError,
        })));
      } catch {}
    });

    return () => unsubscribe();
  }, [currentProject?.id]);

  // Responsive window resize listener
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Auto-scroll chat body on new messages or thinking status
  useEffect(() => {
    if (messagesScrollRef.current) {
      messagesScrollRef.current.scrollTo({
        top: messagesScrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [messages, isThinking]);

  // Focus textarea when panel opens
  useEffect(() => {
    if (!isClosed) {
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 150);
    }
  }, [isClosed]);

  // Escape key handler to close panel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isClosed) {
        onModeChange('closed');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isClosed, onModeChange]);

  // Auto-adjust textarea height up to 100px
  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputQuery(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 100)}px`;
    }
  };

  const isSendingRef = useRef(false);
  // Controller pembatalan permintaan co-assistant (tombol berhenti /
  // unmount): membatalkan penantian minimum di service agar hasil basi
  // tidak pernah ditampilkan.
  const sendAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { sendAbortRef.current?.abort(); }, []);

  const handleStopGeneration = () => {
    sendAbortRef.current?.abort();
    stopGenerationRef.current = true;
    setIsThinking(false);
    isSendingRef.current = false;
  };

  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputQuery).trim();
    if (!query || isThinking || isSendingRef.current) return;

    isSendingRef.current = true;
    stopGenerationRef.current = false;

    const userMsg: CoAssistantMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => {
      if (prev.some((m) => m.id === userMsg.id)) return prev;
      return [...prev, userMsg];
    });
    setInputQuery('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    sendAbortRef.current = new AbortController();
    setIsThinking(true);
    setThinkingStep('Menganalisis dengan EZRAB Magic AI...');

    try {
      const result = await coAssistantService.sendMessage({
        message: query,
        currentProject,
        projectRabItems,
        projectQtoItems,
        selectedRabItem,
        selectedQtoItem,
        activeModule,
        userRole,
        onThinking: (step) => setThinkingStep(step),
        signal: sendAbortRef.current?.signal,
      });

      if (!stopGenerationRef.current) {
        const receivedMsg = result.message;

        // Development-only debugging logger (Prompt Section 8)
        const isDev = Boolean((import.meta as any).env?.DEV);
        if (typeof window !== 'undefined' && isDev) {
          console.debug('[EZRAB WIZARD RESPONSE]', {
            intent: receivedMsg.intent,
            hasWizardResponse: Boolean(receivedMsg.wizardResponse),
            step: receivedMsg.wizardResponse?.step,
            choicesCount: receivedMsg.wizardResponse?.choices?.length,
          });
        }

        // Check if intent was AUTOMATIC_RAB_START but wizardResponse is missing (Prompt Section 10)
        if (receivedMsg.intent === 'AUTOMATIC_RAB_START' && !receivedMsg.wizardResponse) {
          console.error('[EZRAB] AUTOMATIC_RAB_START tanpa wizardResponse');
          if (isDev) {
            receivedMsg.text = 'Wizard RAB belum menerima data pilihan dari server.';
            receivedMsg.isError = true;
          } else {
            receivedMsg.text = 'Maaf, terjadi kendala saat memuat pilihan wizard RAB. Silakan coba lagi.';
            receivedMsg.isError = true;
          }
        }

        setMessages((prev) => {
          if (prev.some((m) => m.id === receivedMsg.id)) return prev;
          return [...prev, receivedMsg];
        });
      }
    } catch (e) {
      // Pembatalan (tombol berhenti/unmount): diam, tanpa pesan error palsu.
      if (isAbortError(e)) {
        // tidak ada pesan
      } else if (!stopGenerationRef.current) {
        const errorMsg: CoAssistantMessage = {
          id: `ai-err-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'ai',
          text: 'Maaf, terjadi kendala saat memproses permintaan Anda. Pastikan koneksi atau proyek aktif terhubung lalu coba kembali.',
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          isError: true,
        };
        setMessages((prev) => [...prev, errorMsg]);
      }
    } finally {
      setIsThinking(false);
      isSendingRef.current = false;
    }
  };

  // FASE 5 (ARS-04) — wizard berjalan 100% client-side: jawaban dihitung
  // LANGSUNG oleh resolveClientWizardStep, tanpa panggilan ke endpoint
  // /api/assistant/wizard/* yang tidak pernah ada (aiApiClient wizard
  // kini melempar sebelum fetch — tidak lagi dipanggil dari sini).
  const handleWizardAnswer = async (sessionId: string, choiceId?: string, parameters?: Record<string, any>) => {
    setIsThinking(true);
    setThinkingStep('Memproses spesifikasi wizard...');
    try {
      const lastWizMsg = [...messages].reverse().find((m) => !!m.wizardResponse);
      const wizardResp = resolveClientWizardStep(sessionId, choiceId, parameters, lastWizMsg?.wizardResponse, {
        ppnEnabled: (currentProject as any)?.ppnEnabled === true,
        ppnPercent: (currentProject as any)?.ppnPercent,
        pphEnabled: (currentProject as any)?.pphEnabled === true,
        pphPercent: (currentProject as any)?.pphPercent,
      });
      const aiMsg: CoAssistantMessage = {
        id: `ai-wiz-${Date.now()}`,
        role: 'ai',
        text: wizardResp.message || '',
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        wizardResponse: wizardResp
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: CoAssistantMessage = {
        id: `ai-wiz-err-${Date.now()}`,
        role: 'ai',
        text: 'Terjadi kendala pada wizard: ' + (err.message || 'Gagal memproses'),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        isError: true
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  // FASE 5 (ARS-04) — tidak ada state server untuk dimundurkan: tampilkan
  // ulang wizardResponse sebelumnya dari riwayat pesan.
  const handleWizardGoBack = async (sessionId: string) => {
    setIsThinking(true);
    try {
      void sessionId;
      const wizMsgs = [...messages].reverse().filter((m) => !!m.wizardResponse);
      const prev = wizMsgs[1]?.wizardResponse;
      if (!prev) {
        const infoMsg: CoAssistantMessage = {
          id: `ai-wiz-${Date.now()}`,
          role: 'ai',
          text: 'Wizard sudah di langkah pertama — belum ada langkah sebelumnya.',
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
        };
        setMessages((prevMsgs) => [...prevMsgs, infoMsg]);
        return;
      }
      const aiMsg: CoAssistantMessage = {
        id: `ai-wiz-${Date.now()}`,
        role: 'ai',
        text: prev.message || '',
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        wizardResponse: prev
      };
      setMessages((prevMsgs) => [...prevMsgs, aiMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  // FASE 5 (ARS-04) — pembatalan murni lokal (tidak ada sesi server);
  // pesan pembatalan tetap ditampilkan seperti sebelumnya.
  const handleWizardCancel = async (sessionId: string) => {
    void sessionId;
    const aiMsg: CoAssistantMessage = {
      id: `ai-wiz-${Date.now()}`,
      role: 'ai',
      text: 'Pembuatan RAB interaktif telah dibatalkan.',
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, aiMsg]);
  };

  // FASE 5 (ARS-04) — konfirmasi memakai calculatedItems dari pesan
  // wizard terakhir (langkah RAB_PREVIEW) via onAddRabItemDirect yang
  // sudah ada; bila wizard belum sampai pratinjau RAB, gagal JUJUR.
  const handleWizardConfirm = async (sessionId: string) => {
    void sessionId;
    setIsThinking(true);
    try {
      const lastWizMsg = [...messages].reverse().find((m) => !!m.wizardResponse);
      const items = lastWizMsg?.wizardResponse?.calculatedItems;
      if (!Array.isArray(items) || items.length === 0) {
        const errMsg: CoAssistantMessage = {
          id: `ai-wiz-err-${Date.now()}`,
          role: 'ai',
          text: 'Wizard belum sampai ke pratinjau RAB, jadi belum ada item yang bisa diterapkan ke spreadsheet.',
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          isError: true
        };
        setMessages((prev) => [...prev, errMsg]);
        return;
      }
      if (onAddRabItemDirect) {
        items.forEach((item: any) => onAddRabItemDirect(item));
      }
      const aiMsg: CoAssistantMessage = {
        id: `ai-wiz-${Date.now()}`,
        role: 'ai',
        text: `✅ **Berhasil Menerapkan RAB!**\n\nSebanyak **${items.length} item pekerjaan** telah dimasukkan ke spreadsheet proyek. Anda dapat memeriksa rincian item, volume, dan harga satuan di lembar kerja RAB.`,
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: CoAssistantMessage = {
        id: `ai-wiz-err-${Date.now()}`,
        role: 'ai',
        text: 'Gagal menerapkan RAB ke spreadsheet: ' + (err.message || 'Error'),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        isError: true
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  /* D-50 (Batch E): klik Quick Action HANYA membuka dialog konfirmasi —
   * TIDAK PERNAH auto-send. Aksi harus memetakan ke kontrak internal
   * yang valid (composeQuickActionSend mengembalikan null bila tidak —
   * klik itu diabaikan, bukan dikirim mentah). Dialog menampilkan aksi
   * yang dituju + konteks proyek + catatan pemakaian kredit AI; kirim
   * hanya terjadi di handleConfirmQuickAction sesudah pengguna menekan
   * "Kirim". Flag `requiresConfirmation` kontrak kini tersubsumsi: SEMUA
   * aksi cepat dikonfirmasi, karena semuanya dapat memakai kredit AI. */
  const handleQuickActionClick = (actionId: string, title: string, initialPrompt: string) => {
    if (isThinking || isSendingRef.current) return;
    const composed = composeQuickActionSend(actionId, initialPrompt);
    if (!composed) {
      console.warn('[quick-action] aksi tidak valid, tidak dikirim:', actionId);
      return;
    }
    setPendingQuickAction({ ...composed, title });
  };

  const handleConfirmQuickAction = async () => {
    const pending = pendingQuickAction;
    if (!pending) return;
    setPendingQuickAction(null);
    if (isThinking || isSendingRef.current) return;
    isSendingRef.current = true;
    stopGenerationRef.current = false;

    const userMsg: CoAssistantMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      text: pending.title,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    sendAbortRef.current = new AbortController();
    setIsThinking(true);
    setThinkingStep(`Menyiapkan ${pending.title}...`);

    try {
      // D-50: prompt manusia saja di `message`; id aksi terstruktur di
      // `quickActionId` — token internal tidak pernah masuk konten.
      const result = await coAssistantService.sendMessage({
        message: pending.message,
        quickActionId: pending.quickActionId,
        currentProject,
        projectRabItems,
        projectQtoItems,
        selectedRabItem,
        selectedQtoItem,
        activeModule,
        userRole,
        onThinking: (step) => setThinkingStep(step),
        signal: sendAbortRef.current?.signal,
      });

      if (!stopGenerationRef.current) {
        const receivedMsg = result.message;
        setMessages((prev) => [...prev, receivedMsg]);
      }
    } catch (e) {
      // Pembatalan (tombol berhenti/unmount): diam, tanpa pesan error palsu.
      if (isAbortError(e)) {
        // tidak ada pesan
      } else if (!stopGenerationRef.current) {
        const errorMsg: CoAssistantMessage = {
          id: `ai-err-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'ai',
          text: 'Maaf, terjadi kendala saat memproses tindakan cepat. Silakan coba kembali.',
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          isError: true,
        };
        setMessages((prev) => [...prev, errorMsg]);
      }
    } finally {
      setIsThinking(false);
      isSendingRef.current = false;
    }
  };

  const handleQuickActionAnswer = async (
    sessionId: string,
    choiceId?: string,
    parameters?: Record<string, any>,
    textAnswer?: string
  ) => {
    setIsThinking(true);
    setThinkingStep('Memproses opsi...');

    if (choiceId) {
      const userChoiceMsg: CoAssistantMessage = {
        id: `user-choice-${Date.now()}`,
        role: 'user',
        text: choiceId.replace(/_/g, ' '),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, userChoiceMsg]);
    }

    try {
      // P11 — pilihan "Item yang Sedang Dipilih" (JELASKAN_ITEM) dijawab
      // deterministik dari baris terpilih, BUKAN lewat quickActionService
      // yang endpoint-nya tidak ada (dulu jatuh ke fallback sukses
      // palsu). Tanpa baris terpilih, jawab jujur bahwa tidak ada yang
      // dipilih — jangan mengarang penjelasan item.
      if (choiceId === 'ACTIVE_SELECTED_ITEM') {
        const detail = formatSelectedItemDisplay(selectedRabItem, selectedQtoItem);
        const selMsg: CoAssistantMessage = {
          id: `ai-qa-sel-${Date.now()}`,
          role: 'ai',
          text: detail
            ? `### 🔍 Item yang Sedang Dipilih\n\n${detail}`
            : 'Tidak ada baris yang terpilih saat ini, jadi saya tidak tahu item mana yang Anda maksud. Sebutkan nama itemnya — mis. "Jelaskan item pondasi batu kali" — atau pilih "Ketik Nama Item Tertentu".',
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        };
        setMessages((prev) => [...prev, selMsg]);
        return;
      }
      const resp = await quickActionService.answerStep(sessionId, choiceId, parameters, textAnswer);
      const aiMsg: CoAssistantMessage = {
        id: `ai-qa-${Date.now()}`,
        role: 'ai',
        text: resp.message || '',
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        quickActionResponse: resp,
        followUpSuggestions: resp.followUpSuggestions
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: CoAssistantMessage = {
        id: `ai-qa-err-${Date.now()}`,
        role: 'ai',
        text: 'Terjadi kendala pada dialog: ' + (err.message || 'Gagal memproses'),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        isError: true
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleQuickActionGoBack = async (sessionId: string) => {
    setIsThinking(true);
    try {
      const resp = await quickActionService.goBack(sessionId);
      const aiMsg: CoAssistantMessage = {
        id: `ai-qa-${Date.now()}`,
        role: 'ai',
        text: resp.message || '',
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        quickActionResponse: resp
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      console.warn('QuickAction goBack error:', err);
    } finally {
      setIsThinking(false);
    }
  };

  const handleQuickActionCancel = async (sessionId: string) => {
    try {
      const resp = await quickActionService.cancelSession(sessionId);
      // E-12 (audit full 2026-12-02): tandai dialog asal CANCELLED di
      // tempat (cermin Chat AI view) — sebelumnya hanya pesan baru
      // ditambah dan dialog lama tetap menampilkan tombol aktif.
      setMessages((prev) => prev.map((m) =>
        m.quickActionResponse?.sessionId === sessionId
          ? { ...m, quickActionResponse: { ...m.quickActionResponse, currentState: 'CANCELLED' } }
          : m,
      ));
      const aiMsg: CoAssistantMessage = {
        id: `ai-qa-${Date.now()}`,
        role: 'ai',
        text: resp.message || 'Sesi tindakan telah dibatalkan.',
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        followUpSuggestions: resp.followUpSuggestions
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      console.warn('QuickAction cancel error:', err);
    }
  };

  const handleQuickActionConfirm = async (sessionId: string) => {
    setIsThinking(true);
    try {
      const resp = await quickActionService.confirmSession(sessionId);
      const aiMsg: CoAssistantMessage = {
        id: `ai-qa-${Date.now()}`,
        role: 'ai',
        text: resp.message,
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        followUpSuggestions: resp.followUpSuggestions
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: CoAssistantMessage = {
        id: `ai-qa-err-${Date.now()}`,
        role: 'ai',
        text: 'Gagal mengonfirmasi tindakan: ' + (err.message || 'Terjadi kesalahan'),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        isError: true
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleApplyProposal = (proposal: ActionProposal) => {
    if (!onAddRabItemDirect || appliedProposalIds.has(proposal.actionId)) return;

    // P9.5 — tolak proposal non-item dengan pesan jelas; JANGAN jadikan
    // baris RAB sampah (volume 1, Rp0) seperti perilaku lama.
    if (!isItemApplyProposal(proposal)) {
      const isDocWizard = proposal.toolName === 'OPEN_DOCUMENT_PACKAGE_WIZARD';
      const rejectMsg: CoAssistantMessage = {
        id: `ai-proposal-reject-${Date.now()}`,
        role: 'ai',
        text: isDocWizard
          ? 'Proposal ini membuka wizard paket dokumen, bukan item RAB — jadi tidak bisa diterapkan sebagai baris RAB. Untuk membuat paket dokumen, buka menu AI Document.'
          : `Proposal "${proposal.description || proposal.toolName}" bukan item RAB, jadi tidak bisa diterapkan sebagai baris RAB. Tombol "Terapkan ke RAB" hanya untuk proposal penambahan item.`,
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        isError: true,
      };
      setMessages((prev) => [...prev, rejectMsg]);
      return;
    }

    const params = proposal.parameters || {};
    onAddRabItemDirect({
      description: params.description || proposal.description || 'Pekerjaan Tambahan AI',
      volume: typeof params.volume === 'number' ? params.volume : 1,
      unit: params.unit || 'ls',
      unitPrice: typeof params.unitPrice === 'number' ? params.unitPrice : 0,
      ahspCode: params.ahspCode || '',
      category: params.category || 'Pekerjaan Penyesuaian AI',
    });

    setAppliedProposalIds((prev) => new Set(prev).add(proposal.actionId));
  };

  const handleResetChat = () => {
    if (currentProject?.id) {
      try {
        unifiedConversationStore.createConversation(currentProject.id, 'Percakapan Copilot');
      } catch {}
    }
    setMessages([]);
    coAssistantService.setConversationId(null);
  };

  if (isClosed) return null;

  // Render konten pesan lewat RENDERER SENTRAL EZRAB Chat
  // (ai-tools/ezrab-ai/markdown) — sebelumnya chatbox ini punya renderer
  // mini sendiri yang hanya mengenal **bold** dan daftar sederhana,
  // sehingga tabel/LaTeX/entitas tampil mentah di sini.
  const renderMessageContent = (text: string) => (
    <div className="md-body">{renderMarkdown(text)}</div>
  );

  // Compact Responsive Layout Styles
  const desktopWidth = isExpanded ? 'min(640px, calc(100vw - 24px))' : 'min(390px, calc(100vw - 24px))';
  const desktopHeight = isExpanded ? 'min(700px, calc(100dvh - 24px))' : 'min(560px, calc(100dvh - 24px))';

  return (
    <div
      role="dialog"
      aria-label="EZRAB AI Co Assistant"
      aria-modal="false"
      style={{
        position: 'fixed',
        right: isMobile ? '0' : '16px',
        bottom: isMobile ? `${keyboardOffset}px` : '16px',
        left: isMobile ? '0' : 'auto',
        top: isMobile ? 'auto' : 'auto',
        width: isMobile ? '100vw' : desktopWidth,
        height: isMobile ? `min(calc(100dvh - 16px - ${keyboardOffset}px), 640px)` : desktopHeight,
        maxHeight: isMobile ? '100dvh' : 'calc(100dvh - 24px)',
        zIndex: 9995,
        backgroundColor: 'var(--ez-color-surface)',
        borderRadius: isMobile ? '24px 24px 0 0' : '24px',
        border: isMobile ? 'none' : '1px solid rgba(226, 232, 240, 0.85)',
        boxShadow: isMobile
          ? '0 -8px 32px rgba(15, 23, 42, 0.14)'
          : '0 16px 48px -8px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.05)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
        transition: 'width 0.24s cubic-bezier(0.16, 1, 0.3, 1), height 0.24s cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* =========================================================================
          1. HEADER PANEL (Compact ~52px)
         ========================================================================= */}
      <header
        style={{
          flexShrink: 0,
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          backgroundColor: 'var(--ez-color-surface)',
          borderBottom: '1px solid var(--ez-color-surface-tertiary)',
        }}
      >
        {/* Left: AI Avatar + Identity */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          {/* Avatar with Floating Mascot */}
          <div
            style={{
              position: 'relative',
              width: '46px',
              height: '46px',
              borderRadius: '50%',
              padding: '2px',
              background: 'linear-gradient(135deg, #3B82F6 0%, #818CF8 50%, #C4B5FD 100%)',
              flexShrink: 0,
              boxShadow: '0 4px 12px rgba(59, 130, 246, 0.22)',
            }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                borderRadius: '50%',
                backgroundColor: 'var(--ez-hue-blue-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              <EZRABMascotLucu
                size={38}
                enableEyeTracking={true}
                enableBlink={true}
                enableFloat={false}
              />
            </div>
            {/* Online indicator dot */}
            <span
              style={{
                position: 'absolute',
                bottom: '0px',
                right: '0px',
                width: '11px',
                height: '11px',
                backgroundColor: '#10B981',
                borderRadius: '50%',
                border: '2px solid #FFFFFF',
              }}
              title="Online"
            />
          </div>

          {/* Center Identity */}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <h1
                style={{
                  fontSize: '16px',
                  fontWeight: 800,
                  color: 'var(--ez-color-text-primary)',
                  letterSpacing: '-0.02em',
                  lineHeight: 1.15,
                  margin: 0,
                  whiteSpace: 'nowrap',
                }}
              >
                EZRAB AI
              </h1>
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: '#10B981',
                  boxShadow: '0 0 6px rgba(16, 185, 129, 0.8)',
                }}
                title="EZRAB AI Aktif"
              />
            </div>
            <p
              style={{
                fontSize: '11px',
                fontWeight: 500,
                color: 'var(--ez-color-text-muted)',
                margin: '2px 0 0',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              Proyek saat ini:{' '}
              <span style={{ color: 'var(--ez-hue-blue-text-deep)', fontWeight: 600 }}>{projectName}</span>
            </p>
          </div>
        </div>

        {/* Right Header Action Buttons (Compact ~30-32px) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {/* New Chat Button */}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleResetChat}
              title="Percakapan Baru"
              aria-label="Percakapan Baru"
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                backgroundColor: 'var(--ez-color-surface-secondary)',
                border: '1px solid var(--ez-color-border-line)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ez-color-text-muted)',
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-hue-blue-bg)';
                e.currentTarget.style.color = 'var(--ez-color-primary)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
                e.currentTarget.style.color = 'var(--ez-color-text-muted)';
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}

          {/* Minimize Button */}
          <button
            type="button"
            onClick={() => onModeChange('closed')}
            title="Minimalkan"
            aria-label="Minimalkan Assistant"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '50%',
              backgroundColor: 'var(--ez-color-surface-secondary)',
              border: '1px solid var(--ez-color-border-line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ez-color-text-muted)',
              cursor: 'pointer',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-tertiary)';
              e.currentTarget.style.color = '#0F172A';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
              e.currentTarget.style.color = 'var(--ez-color-text-muted)';
            }}
          >
            <Minus size={14} />
          </button>

          {/* Expand/Collapse Button (Desktop Only) */}
          {!isMobile && (
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              title={isExpanded ? 'Kecilkan Panel' : 'Perbesar Panel'}
              aria-label={isExpanded ? 'Kecilkan Ukuran Panel' : 'Perbesar Ukuran Panel'}
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                backgroundColor: 'var(--ez-color-surface-secondary)',
                border: '1px solid var(--ez-color-border-line)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ez-color-text-muted)',
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-tertiary)';
                e.currentTarget.style.color = '#0F172A';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
                e.currentTarget.style.color = 'var(--ez-color-text-muted)';
              }}
            >
              {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}

          {/* Open Full View (Magic AI SuperView) */}
          {onOpenSuperView && (
            <button
              type="button"
              onClick={() => onOpenSuperView(currentProject?.id ? unifiedConversationStore.getActiveConversationId(currentProject.id) || undefined : undefined)}
              title="Buka Layar Penuh (Magic AI SuperView)"
              aria-label="Buka Layar Penuh Magic AI SuperView"
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                backgroundColor: 'var(--ez-hue-blue-bg)',
                border: '1px solid var(--ez-hue-blue-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--ez-color-primary)',
                cursor: 'pointer',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-hue-blue-bg-deep)';
                e.currentTarget.style.color = 'var(--ez-color-primary-hover)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'var(--ez-hue-blue-bg)';
                e.currentTarget.style.color = 'var(--ez-color-primary)';
              }}
            >
              <ExternalLink size={13} />
            </button>
          )}

          {/* Close Button */}
          <button
            type="button"
            onClick={() => onModeChange('closed')}
            title="Tutup"
            aria-label="Tutup Assistant"
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '50%',
              backgroundColor: 'var(--ez-color-surface-secondary)',
              border: '1px solid var(--ez-color-border-line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ez-color-text-muted)',
              cursor: 'pointer',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--ez-hue-red-bg)';
              e.currentTarget.style.borderColor = '#FCA5A5';
              e.currentTarget.style.color = '#DC2626';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
              e.currentTarget.style.borderColor = 'var(--ez-color-border)';
              e.currentTarget.style.color = 'var(--ez-color-text-muted)';
            }}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {/* 2. Soft Accent Line Under Header */}
      <div
        style={{
          flexShrink: 0,
          height: '2px',
          width: '100%',
          background: 'linear-gradient(90deg, #2563EB 0%, #6366F1 50%, #C4B5FD 100%)',
          opacity: 0.85,
        }}
      />

      {/* =========================================================================
          3. CHAT BODY (Only scrollable container)
         ========================================================================= */}
      <div
        ref={messagesScrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: isMobile ? '12px' : '14px 16px',
          backgroundColor: 'var(--ez-color-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          scrollbarWidth: 'thin',
        }}
      >
        {/* EMPTY STATE */}
        {messages.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Assistant Welcome Bubble (Compact) */}
            <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <div
                style={{
                  maxWidth: '88%',
                  backgroundColor: 'var(--ez-color-surface-secondary)',
                  border: '1px solid var(--ez-color-border-line)',
                  borderRadius: '16px 16px 16px 4px',
                  padding: '12px 14px',
                  boxShadow: '0 2px 6px rgba(15, 23, 42, 0.03)',
                }}
              >
                <p
                  style={{
                    fontSize: '14px',
                    lineHeight: 1.45,
                    color: 'var(--ez-color-text-primary)',
                    fontWeight: 500,
                    margin: 0,
                  }}
                >
                  Hallo! Saya <strong style={{ color: 'var(--ez-hue-blue-text-deep)', fontWeight: 700 }}>EZRAB AI</strong>, Co Assistant untuk Estimasi RAB Anda. Ada yang bisa saya bantu?
                </p>
              </div>
            </div>

            {/* Quick Actions Section (Compact 2-Columns) */}
            <div>
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                  color: 'var(--ez-color-text-muted)',
                  marginBottom: '8px',
                }}
              >
                QUICK ACTIONS
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: '8px',
                }}
              >
                {QUICK_ACTIONS.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={() => handleQuickActionClick(action.actionId, action.title, action.prompt)}
                      style={{
                        backgroundColor: 'var(--ez-color-surface)',
                        border: '1px solid var(--ez-hue-indigo-bg)',
                        borderRadius: '20px',
                        minHeight: '44px',
                        padding: '8px 10px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        textAlign: 'left',
                        cursor: 'pointer',
                        boxShadow: '0 1px 4px rgba(15, 23, 42, 0.02)',
                        transition: 'all 0.15s ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = '#818CF8';
                        e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
                        e.currentTarget.style.boxShadow = '0 4px 12px rgba(99, 102, 241, 0.1)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = 'var(--ez-hue-indigo-bg)';
                        e.currentTarget.style.backgroundColor = 'var(--ez-color-surface)';
                        e.currentTarget.style.boxShadow = '0 1px 4px rgba(15, 23, 42, 0.02)';
                      }}
                    >
                      <div
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          backgroundColor: 'var(--ez-hue-indigo-bg-soft)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: 'var(--ez-hue-indigo-text)',
                          flexShrink: 0,
                        }}
                      >
                        <Icon size={14} />
                      </div>
                      <span
                        style={{
                          fontSize: '12.5px',
                          fontWeight: 600,
                          color: 'var(--ez-color-text-strong)',
                          lineHeight: 1.2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {action.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* CONVERSATION MESSAGES (Compact) */}
        {messages.map((message) => {
          const isUser = message.role === 'user';
          return (
            <div
              key={message.id}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                justifyContent: isUser ? 'flex-end' : 'flex-start',
                width: '100%',
              }}
            >
              {!isUser && (
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    background: 'linear-gradient(135deg, var(--ez-hue-blue-bg) 0%, var(--ez-hue-blue-bg-deep) 100%)',
                    border: '1px solid var(--ez-hue-blue-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: '2px',
                    boxShadow: '0 2px 6px rgba(37, 99, 235, 0.12)',
                    overflow: 'hidden',
                  }}
                  title="EZRAB AI"
                >
                  <EZRABMascotLucu
                    size={32}
                    enableEyeTracking={false}
                    enableFloat={false}
                    enableBlink={true}
                    interactive={false}
                  />
                </div>
              )}
              <div
                style={{
                  maxWidth: isUser ? '84%' : '88%',
                  backgroundColor: isUser ? 'var(--ez-color-primary-hover)' : message.isError ? 'var(--ez-hue-rose-bg)' : 'var(--ez-color-surface)',
                  color: isUser ? '#FFFFFF' : message.isError ? 'var(--ez-hue-red-text)' : 'var(--ez-color-text-primary)',
                  border: isUser
                    ? 'none'
                    : message.isError
                    ? '1px solid #FCA5A5'
                    : '1px solid var(--ez-color-border-line)',
                  borderRadius: isUser ? '16px 16px 4px 16px' : '4px 16px 16px 16px',
                  padding: '12px 14px',
                  fontSize: '13.5px',
                  lineHeight: 1.45,
                  boxShadow: isUser
                    ? '0 3px 10px rgba(29, 78, 216, 0.18)'
                    : '0 2px 8px rgba(15, 23, 42, 0.04)',
                  position: 'relative',
                }}
              >
                {!isUser && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      marginBottom: '8px',
                      paddingBottom: '6px',
                      borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                    }}
                  >
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>EZRAB AI</span>
                  </div>
                )}
                {/* Error Banner */}
                {message.isError && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', color: 'var(--ez-hue-rose-text)', fontWeight: 600, fontSize: '12px' }}>
                    <AlertCircle size={14} />
                    <span>Perhatian Layanan AI</span>
                  </div>
                )}

                {/* Stat Callout (if returned) */}
                {message.stats && (
                  <div style={{ marginBottom: '8px', padding: '8px 10px', borderRadius: '10px', backgroundColor: 'var(--ez-color-surface)', border: '1px solid var(--ez-color-border-line)' }}>
                    <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>{message.stats.label}</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: message.stats.color || 'var(--ez-color-primary)' }}>{message.stats.value}</div>
                    {message.stats.sub && <div style={{ fontSize: '10.5px', color: '#94A3B8' }}>{message.stats.sub}</div>}
                  </div>
                )}

                {/* Message Body */}
                <div>{renderMessageContent(message.text)}</div>

                {/* Table (if returned) */}
                {message.table && message.table.rows?.length > 0 && (
                  <div style={{ marginTop: '8px', overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--ez-color-border-line)', backgroundColor: 'var(--ez-color-surface)' }}>
                    <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ backgroundColor: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid var(--ez-color-border-line)' }}>
                          {message.table.headers.map((h, hIdx) => (
                            <th key={hIdx} style={{ padding: '6px 8px', fontWeight: 700, color: 'var(--ez-color-text-slate)' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {message.table.rows.map((row, rIdx) => (
                          <tr key={rIdx} style={{ borderBottom: rIdx < message.table!.rows.length - 1 ? '1px solid var(--ez-color-surface-tertiary)' : 'none' }}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} style={{ padding: '6px 8px', color: 'var(--ez-color-text-strong)' }}>{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Action Proposal Card (e.g. Add RAB Item suggested by AI) */}
                {message.actionProposal && (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '10px',
                      borderRadius: 'var(--ez-radius-control)',
                      backgroundColor: 'var(--ez-color-surface)',
                      border: '1px solid var(--ez-color-border-line)',
                      boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
                    }}
                  >
                    <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-hue-blue-text-deep)', marginBottom: '4px' }}>
                      📋 Rekomendasi Aksi Estimasi
                    </div>
                    <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--ez-color-text-primary)' }}>
                      {message.actionProposal.description || message.actionProposal.toolName}
                    </div>
                    {userRole !== 'CLIENT' && (
                      <div style={{ marginTop: '8px', display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          disabled={appliedProposalIds.has(message.actionProposal.actionId)}
                          onClick={() => handleApplyProposal(message.actionProposal!)}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '6px',
                            backgroundColor: appliedProposalIds.has(message.actionProposal.actionId) ? 'var(--ez-color-surface-tertiary)' : 'var(--ez-color-primary)',
                            color: appliedProposalIds.has(message.actionProposal.actionId) ? 'var(--ez-color-text-muted)' : 'var(--ez-color-surface)',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            border: 'none',
                            cursor: appliedProposalIds.has(message.actionProposal.actionId) ? 'default' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {appliedProposalIds.has(message.actionProposal.actionId) ? (
                            <>
                              <Check size={12} /> Diterapkan
                            </>
                          ) : (
                            <>
                              <PlusCircle size={12} /> Terapkan ke RAB
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Interactive Assistant Wizard Card (Phase A House Vertical Slice) */}
                {message.wizardResponse && (
                  <AssistantWizardRenderer
                    data={message.wizardResponse}
                    onAnswer={handleWizardAnswer}
                    onGoBack={handleWizardGoBack}
                    onCancel={handleWizardCancel}
                    onConfirm={handleWizardConfirm}
                    isLoading={isThinking}
                  />
                )}

                {/* Interactive Quick Action Dialogue Card */}
                {message.quickActionResponse && (
                  <QuickActionDialogueRenderer
                    data={message.quickActionResponse}
                    onAnswer={handleQuickActionAnswer}
                    onGoBack={handleQuickActionGoBack}
                    onCancel={handleQuickActionCancel}
                    onConfirm={handleQuickActionConfirm}
                    isLoading={isThinking}
                  />
                )}

                {/* Contextual Follow-Up Suggestion Chips */}
                {message.followUpSuggestions && message.followUpSuggestions.length > 0 && (
                  <QuickActionFollowUpSuggestions
                    suggestions={message.followUpSuggestions}
                    onSelectSuggestion={(suggestion) => handleSendMessage(suggestion)}
                    disabled={isThinking}
                  />
                )}

                {/* Timestamp */}
                <div
                  style={{
                    fontSize: '9.5px',
                    color: isUser ? 'rgba(255, 255, 255, 0.65)' : '#94A3B8',
                    textAlign: 'right',
                    marginTop: '4px',
                  }}
                >
                  {message.timestamp}
                </div>
              </div>
            </div>
          );
        })}

        {/* THINKING / TYPING INDICATOR */}
        {isThinking && (
          <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
            <div
              style={{
                backgroundColor: 'var(--ez-color-surface-secondary)',
                border: '1px solid var(--ez-color-border-line)',
                borderRadius: '16px 16px 16px 4px',
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 1px 4px rgba(15, 23, 42, 0.03)',
              }}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  backgroundColor: '#3B82F6',
                  borderRadius: '50%',
                  display: 'inline-block',
                  animation: 'bounceDot 1.4s infinite ease-in-out',
                }}
              />
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  backgroundColor: '#6366F1',
                  borderRadius: '50%',
                  display: 'inline-block',
                  animation: 'bounceDot 1.4s infinite ease-in-out 0.2s',
                }}
              />
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  backgroundColor: '#8B5CF6',
                  borderRadius: '50%',
                  display: 'inline-block',
                  animation: 'bounceDot 1.4s infinite ease-in-out 0.4s',
                }}
              />
              <span style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', marginLeft: '4px', fontWeight: 500 }}>
                {thinkingStep}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* =========================================================================
          4. PROJECT CONTEXT BAR & COMPOSER (Compact & Sticky at bottom)
         ========================================================================= */}
      <div
        style={{
          flexShrink: 0,
          backgroundColor: 'var(--ez-color-surface)',
          borderTop: '1px solid var(--ez-color-surface-tertiary)',
          padding: isMobile ? '8px 12px calc(10px + env(safe-area-inset-bottom, 0px))' : '10px 14px 12px',
        }}
      >
        {/* Project Context Chip (Compact ~34px) */}
        {contextChipVisible && (
          <div style={{ marginBottom: '8px', position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setIsProjectDropdownOpen((prev) => !prev)}
                title="Pilih proyek aktif"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  backgroundColor: 'var(--ez-color-surface-secondary)',
                  border: '1px solid var(--ez-color-border-line)',
                  borderRadius: '18px',
                  height: '34px',
                  padding: '0 12px',
                  fontSize: '11.5px',
                  fontWeight: 500,
                  color: 'var(--ez-color-text-slate)',
                  maxWidth: 'calc(100% - 32px)',
                  cursor: 'pointer',
                  transition: 'background 0.15s ease',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--ez-hue-blue-bg)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
                }}
              >
                <Building2 size={13} color="#64748B" style={{ flexShrink: 0 }} />
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontWeight: 600,
                    color: 'var(--ez-color-text-strong)',
                  }}
                >
                  Konteks: {projectName}
                </span>
                <ChevronDown size={12} color="#64748B" style={{ flexShrink: 0 }} />
              </button>

              {/* Dismiss X button */}
              <button
                type="button"
                onClick={() => setContextChipVisible(false)}
                title="Sembunyikan info konteks"
                aria-label="Sembunyikan info konteks"
                style={{
                  width: '24px',
                  height: '24px',
                  borderRadius: '50%',
                  backgroundColor: 'var(--ez-color-surface)',
                  border: '1px solid var(--ez-color-border-line)',
                  color: '#94A3B8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = '#0F172A';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = '#94A3B8';
                }}
              >
                <X size={11} />
              </button>
            </div>

            {/* Project Selection Dropdown */}
            {isProjectDropdownOpen && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 'calc(100% + 4px)',
                  left: 0,
                  width: '260px',
                  maxHeight: '180px',
                  overflowY: 'auto',
                  backgroundColor: 'var(--ez-color-surface)',
                  borderRadius: '14px',
                  boxShadow: '0 12px 30px -4px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(15, 23, 42, 0.08)',
                  padding: '4px',
                  zIndex: 100,
                }}
              >
                <div style={{ padding: '4px 8px', fontSize: '10px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase' }}>
                  PILIH PROYEK AKTIF
                </div>
                {projects.length === 0 ? (
                  <div style={{ padding: '6px 8px', fontSize: '11.5px', color: 'var(--ez-color-text-muted)' }}>
                    Belum ada proyek tersedia.
                  </div>
                ) : (
                  projects.map((proj) => (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => {
                        onSelectProject?.(proj.id);
                        setIsProjectDropdownOpen(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '6px 8px',
                        borderRadius: '8px',
                        backgroundColor: proj.id === currentProject?.id ? 'var(--ez-hue-blue-bg)' : 'transparent',
                        border: 'none',
                        fontSize: '11.5px',
                        fontWeight: proj.id === currentProject?.id ? 700 : 500,
                        color: proj.id === currentProject?.id ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-strong)',
                        cursor: 'pointer',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      onMouseEnter={(e) => {
                        if (proj.id !== currentProject?.id) e.currentTarget.style.backgroundColor = 'var(--ez-color-surface-secondary)';
                      }}
                      onMouseLeave={(e) => {
                        if (proj.id !== currentProject?.id) e.currentTarget.style.backgroundColor = 'transparent';
                      }}
                    >
                      {proj.name}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Indikator STT: tampil saat sedang mendengarkan */}
        {isListening && (
          <div
            role="status"
            aria-live="polite"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '8px',
              fontSize: '12px',
color: 'var(--ez-hue-rose-text)',
              fontWeight: 600,
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: '#EF4444',
                animation: 'ezrabMicPulse 1.4s ease-in-out infinite',
                flexShrink: 0,
              }}
            />
            {t('chat.stt_listening')}
          </div>
        )}

        {/* Composer Pill Input Box (Compact ~52px) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: '#FAFAFC',
            border: '1.5px solid var(--ez-color-border-line)',
            borderRadius: '24px',
            minHeight: '52px',
            padding: '4px 6px 4px 14px',
            transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
          }}
        >
          {/* Multi-line Auto-expanding Textarea */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={inputQuery}
            onChange={handleTextareaChange}
            enterKeyHint="send"
            inputMode="text"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder="Tanyakan tentang proyek Anda..."
            aria-label="Tanyakan tentang proyek Anda"
            style={{
              flex: 1,
              backgroundColor: 'transparent',
              border: 'none',
              outline: 'none',
              fontSize: '13.5px',
              color: 'var(--ez-color-text-primary)',
              resize: 'none',
              lineHeight: 1.35,
              padding: '6px 0',
              maxHeight: '100px',
              fontFamily: 'inherit',
            }}
          />

          {/* Mic Button (Speech-to-Text / dikte suara) */}
          <button
            type="button"
            onClick={handleMicClick}
            title={isListening ? t('chat.stt_stop') : t('chat.stt_mic')}
            aria-label={isListening ? t('chat.stt_stop') : t('chat.stt_mic')}
            aria-pressed={isListening}
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '50%',
backgroundColor: isListening ? '#EF4444' : 'var(--ez-color-surface)',
              border: isListening ? 'none' : '1.5px solid var(--ez-color-border-line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: isListening ? '#FFFFFF' : 'var(--ez-color-text-slate)',
              cursor: 'pointer',
              flexShrink: 0,
              boxShadow: isListening ? '0 2px 8px rgba(239, 68, 68, 0.35)' : 'none',
              animation: isListening ? 'ezrabMicPulse 1.4s ease-in-out infinite' : 'none',
            }}
          >
            <Mic size={16} />
          </button>

          {/* Stop Generation Button when thinking */}
          {isThinking ? (
            <button
              type="button"
              onClick={handleStopGeneration}
              title="Hentikan pembuatan respons"
              aria-label="Hentikan pembuatan respons"
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '50%',
                backgroundColor: '#EF4444',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FFFFFF',
                cursor: 'pointer',
                flexShrink: 0,
                boxShadow: '0 2px 8px rgba(239, 68, 68, 0.35)',
              }}
            >
              <Square size={14} fill="#FFFFFF" />
            </button>
          ) : (
            /* Send Button */
            <button
              type="button"
              onClick={() => handleSendMessage()}
              disabled={!inputQuery.trim()}
              title="Kirim pesan (Enter)"
              aria-label="Kirim pesan"
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FFFFFF',
                cursor: !inputQuery.trim() ? 'not-allowed' : 'pointer',
                opacity: !inputQuery.trim() ? 0.45 : 1,
                boxShadow: !inputQuery.trim() ? 'none' : '0 3px 10px rgba(79, 70, 229, 0.3)',
                flexShrink: 0,
                transition: 'transform 0.15s ease, opacity 0.15s ease',
              }}
              onMouseEnter={(e) => {
                if (inputQuery.trim()) {
                  e.currentTarget.style.transform = 'scale(1.05)';
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'scale(1)';
              }}
            >
              <Send size={16} style={{ transform: 'translateX(-1px)' }} />
            </button>
          )}
        </div>

        {/* Footer Disclaimer (Compact) */}
        <div
          style={{
            marginTop: '6px',
            textAlign: 'center',
            fontSize: '10.5px',
            color: '#94A3B8',
            fontWeight: 500,
          }}
        >
          EZRAB AI Co Assistant • Mengikuti izin dan keamanan akun Anda
        </div>
      </div>

      {/* ===== D-50: Konfirmasi Quick Action (klik tidak pernah auto-send) ===== */}
      {pendingQuickAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi tindakan cepat"
          onClick={() => setPendingQuickAction(null)}
          style={{
            position: 'absolute', inset: 0, zIndex: 50,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%', maxWidth: 340,
              background: 'var(--ez-color-surface)', borderRadius: 16, padding: 16,
              boxShadow: '0 16px 48px rgba(15, 23, 42, 0.25)',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ez-color-text-primary)' }}>
              {pendingQuickAction.contract.label}
            </div>
            <p style={{ fontSize: 13, color: 'var(--ez-color-text-body)', margin: '6px 0 0', lineHeight: 1.5 }}>
              {pendingQuickAction.contract.description}
            </p>
            <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--ez-color-text-body)', lineHeight: 1.5 }}>
              <div><strong>Proyek:</strong> {currentProject?.name ?? 'Tanpa proyek aktif'}</div>
              <div style={{ marginTop: 4 }}><strong>Permintaan:</strong> {pendingQuickAction.message}</div>
              {pendingQuickAction.contract.riskLevel !== 'READ_ONLY' && (
                <div style={{ marginTop: 6, color: '#B45309' }}>
                  Aksi ini dapat mengubah data proyek — periksa hasilnya sebelum diterapkan.
                </div>
              )}
            </div>
            <p style={{ fontSize: 12, color: 'var(--ez-color-text-muted)', margin: '10px 0 0' }}>
              Permintaan ini dikirim ke AI dan dapat memakai kredit AI.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
              <button
                type="button"
                onClick={() => setPendingQuickAction(null)}
                style={{
                  padding: '8px 14px', borderRadius: 10, border: '1px solid #CBD5E1',
                  background: '#FFF', color: '#334155', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                }}
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmQuickAction()}
                style={{
                  padding: '8px 14px', borderRadius: 10, border: 'none',
                  background: '#2563EB', color: '#FFF', fontWeight: 700, fontSize: 13, cursor: 'pointer',
                }}
              >
                Kirim
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes bounceDot {
          0%, 80%, 100% { transform: scale(0.6); opacity: 0.5; }
          40% { transform: scale(1.15); opacity: 1; }
        }
        @keyframes ezrabMascotBob {
          0%, 100% {
            transform: translateY(0px) rotate(0deg);
          }
          50% {
            transform: translateY(-4px) rotate(2deg);
          }
        }
        @keyframes ezrabMicPulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45); }
          50% { box-shadow: 0 0 0 9px rgba(239, 68, 68, 0); }
        }
      `}</style>
    </div>
  );
};

export default EzrabCoAssistantChatbox;
