import { QUICK_ACTION_CONTRACTS, QuickActionContract } from '../data/quickActionContracts';
import { QuickActionDialogueData } from '../components/copilot/QuickActionDialogueRenderer';
import {
  buildLocalQuickActionDialogue,
  resolveLocalQuickActionAnswer,
  resolveLocalQuickActionBack,
  resolveLocalQuickActionCancel,
  resolveLocalQuickActionConfirm,
} from './ai/quickActionToken';

/**
 * P9.1 (audit perintah AI 2026-11-17) — KEJUJURAN FALLBACK:
 * Endpoint /api/ai/quick-action/* TIDAK ADA di deployment Vercel
 * (hanya ada di server Express server/api/aiRoutes.ts, yang tidak
 * berjalan di Preview/Produksi), dan tidak ada kode klien yang pernah
 * memanggil startSession — semua sesi adalah qa_local_* yang tidak
 * dikenal server. Karena itu fetch di bawah SELALU gagal dalam
 * praktik, dan fallback di sini adalah JALUR UTAMA, bukan cadangan.
 * Fallback lama mengklaim sukses palsu ("Permintaan Anda telah
 * diproses." / "Perubahan berhasil diterapkan ke database proyek.")
 * tanpa mutasi apa pun. Mulai sini fallback MENGAKU GAGAL dengan
 * state ERROR dan TIDAK PERNAH mengklaim sukses tanpa mutasi nyata.
 */
export class QuickActionService {
  private baseUrl = '/api/ai';

  /**
   * Start a quick action dialogue session via backend or client fallback
   */
  public async startSession(
    actionId: string,
    projectId?: string,
    conversationId?: string,
    initialPrompt?: string
  ): Promise<QuickActionDialogueData> {
    try {
      const res = await fetch(`${this.baseUrl}/quick-action/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, projectId, conversationId, initialPrompt })
      });

      if (res.ok) {
        const json = await res.json();
        return json.quickActionResponse;
      }
    } catch (err) {
      console.warn('[QuickActionService] API gateway unavailable, running local fallback state:', err);
    }

    // Fallback response — E-12 (audit full 2026-12-02): sesi lokal
    // terdaftar di resolver lokal (quickActionToken) sehingga langkah
    // berikutnya benar-benar berjalan dari kontrak, bukan fetch ke
    // endpoint yang tidak ada.
    const contract = QUICK_ACTION_CONTRACTS[actionId] || QUICK_ACTION_CONTRACTS['AUDIT_RAB'];
    return buildLocalQuickActionDialogue(contract);
  }

  /**
   * Answer a quick action dialogue step
   */
  public async answerStep(
    sessionId: string,
    choiceId?: string,
    parameters?: Record<string, any>,
    textAnswer?: string
  ): Promise<QuickActionDialogueData> {
    // E-12: sesi lokal diselesaikan resolver lokal tanpa fetch.
    if (sessionId.startsWith('qa_local_')) {
      const local = resolveLocalQuickActionAnswer(sessionId, choiceId, parameters, textAnswer);
      if (local) return local;
      // Sesi lokal tak terdaftar (mis. sesudah muat ulang) — jatuh ke
      // fallback jujur P9.1 di bawah tanpa fetch sia-sia.
      return this.honestAnswerFailure(sessionId, choiceId, parameters);
    }
    try {
      const res = await fetch(`${this.baseUrl}/quick-action/${encodeURIComponent(sessionId)}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ choiceId, parameters, textAnswer })
      });

      if (res.ok) {
        const json = await res.json();
        return json.quickActionResponse;
      }
    } catch (err) {
      console.warn('[QuickActionService] API error on answerStep:', err);
    }

    // P9.1 — server tidak terjangkau / menolak: AKUI GAGAL. Jangan
    // pernah mengembalikan pesan sukses di sini: tidak ada langkah
    // yang diproses dan tidak ada mutasi yang terjadi.
    return this.honestAnswerFailure(sessionId, choiceId, parameters);
  }

  private honestAnswerFailure(
    sessionId: string,
    choiceId?: string,
    parameters?: Record<string, any>
  ): QuickActionDialogueData {
    return {
      responseType: 'quick_action_dialogue',
      actionId: 'GENERAL',
      sessionId,
      currentState: 'ERROR',
      title: 'Layanan Tidak Tersedia',
      message: 'Layanan quick action tidak dapat dihubungi, jadi permintaan ini tidak diproses. Tidak ada perubahan yang terjadi — silakan coba lagi nanti atau gunakan menu terkait secara langsung.',
      collectedParameters: { ...parameters, choiceId },
      followUpSuggestions: ['Hitung Volume QTO', 'Audit RAB Proyek', 'Cari AHSP 2026'],
      canGoBack: false,
      canCancel: false
    };
  }

  private honestConfirmFailure(sessionId: string): QuickActionDialogueData {
    return {
      responseType: 'quick_action_dialogue',
      actionId: 'GENERAL',
      sessionId,
      currentState: 'ERROR',
      title: 'Tidak Diterapkan',
      message: 'Konfirmasi tidak dapat diproses karena layanan quick action tidak dapat dihubungi. Tidak ada perubahan yang diterapkan ke proyek — data RAB Anda tidak berubah.',
      collectedParameters: {},
      followUpSuggestions: ['Periksa Spreadsheet RAB', 'Ekspor Laporan PDF'],
      canGoBack: false,
      canCancel: false
    };
  }

  /**
   * Confirm and execute mutating quick action
   */
  public async confirmSession(sessionId: string): Promise<QuickActionDialogueData> {
    // E-12: sesi lokal dikonfirmasi resolver lokal tanpa fetch.
    if (sessionId.startsWith('qa_local_')) {
      const local = resolveLocalQuickActionConfirm(sessionId);
      if (local) return local;
      return this.honestConfirmFailure(sessionId);
    }
    try {
      const res = await fetch(`${this.baseUrl}/quick-action/${encodeURIComponent(sessionId)}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });

      if (res.ok) {
        const json = await res.json();
        return json.quickActionResponse;
      }
    } catch (err) {
      console.warn('[QuickActionService] API error on confirmSession:', err);
    }

    // P9.1 — server tidak terjangkau / menolak: AKUI GAGAL. Konfirmasi
    // ini TIDAK menerapkan apa pun; klaim lama ("Perubahan berhasil
    // diterapkan ke database proyek.") adalah sukses palsu.
    return this.honestConfirmFailure(sessionId);
  }

  /**
   * Go back to previous step
   */
  public async goBack(sessionId: string): Promise<QuickActionDialogueData> {
    // E-12: sesi lokal mundur lewat resolver lokal; sesi server
    // diperkeras try/catch + res.ok (sebelumnya res.json() pada 404
    // melempar dan tombol Kembali mati diam-diam).
    if (sessionId.startsWith('qa_local_')) {
      const local = resolveLocalQuickActionBack(sessionId);
      if (local) return local;
      return this.honestAnswerFailure(sessionId);
    }
    try {
      const res = await fetch(`${this.baseUrl}/quick-action/${encodeURIComponent(sessionId)}/back`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.quickActionResponse) return json.quickActionResponse;
      }
    } catch (err) {
      console.warn('[QuickActionService] API error on goBack:', err);
    }
    return this.honestAnswerFailure(sessionId);
  }

  /**
   * Cancel session
   */
  public async cancelSession(sessionId: string): Promise<QuickActionDialogueData> {
    // E-12: pembatalan sesi lokal tidak butuh server; kegagalan server
    // diakui jujur (sebelumnya melempar dan dialog tetap terbuka tanpa
    // umpan balik).
    if (sessionId.startsWith('qa_local_')) {
      const local = resolveLocalQuickActionCancel(sessionId);
      if (local) return local;
      return {
        responseType: 'quick_action_dialogue',
        actionId: 'GENERAL',
        sessionId,
        currentState: 'CANCELLED',
        title: 'Tindakan',
        message: 'Sesi tindakan telah dibatalkan. Tidak ada perubahan yang terjadi.',
        collectedParameters: {},
        followUpSuggestions: [],
        canGoBack: false,
        canCancel: false
      };
    }
    try {
      const res = await fetch(`${this.baseUrl}/quick-action/${encodeURIComponent(sessionId)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.quickActionResponse) return json.quickActionResponse;
      }
    } catch (err) {
      console.warn('[QuickActionService] API error on cancelSession:', err);
    }
    return this.honestAnswerFailure(sessionId);
  }
}

export const quickActionService = new QuickActionService();
