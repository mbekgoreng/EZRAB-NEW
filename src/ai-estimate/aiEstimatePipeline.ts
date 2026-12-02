/**
 * EZRAB AI ESTIMATE 2.0 — Main Pipeline
 *
 * Single architecture with dual mode:
 * - FAST   : Ezrab-flash-v1 (Speed + Preliminary Estimate)
 * - DETAIL : Ezrab-pro (Depth + Completeness + Traceability)
 *
 * CRITICAL PRINCIPLES:
 * 1. AI ESTIMATE IS NOT AHSP. All prices are labelled AI_ESTIMATE.
 * 2. Deterministic calculation: subtotal = quantity × unitPrice.
 * 3. Quantity Sanity Gate: Physical plausibility checking; extreme quantities BLOCKED.
 * 4. Missing != Zero: Missing quantity or price strictly yields subtotal = null.
 * 5. Full auditability: Every item has quantitySource, priceSource, dimensions, and formula.
 *
 * DOES NOT CALL:
 * - AHSP matcher or AHSP price resolver
 * - Material database calculation
 * - Deterministic EZRAB cost engine
 */

import {
  AiEstimateWorkItem,
  AiEstimateOutput,
  AiEstimateProgressEvent,
  AiEstimatePipelineStage,
  AiEstimateQuantitySource,
  AiEstimatePriceSource,
  AiEstimateItemStatus,
  AiEstimateWarning,
  QuantitySanityStatus,
} from './types';
import { AiEstimateCalculator } from './aiEstimateCalculator';
import { AiEstimateSanityCheck } from './aiEstimateSanityCheck';
import { QuantitySanityGate } from './quantitySanityGate';
// (Jalur C, key-sheet 2026-12-01) Seleksi "baca semua gambar kerja" —
// menggantikan seleksi lama (25 keyword + 4-pertama + cap 14) — dan
// kalkulator biaya token/kredit (§5.4 desain). TANPA parameter
// budget/maxPages: tidak ada pemotongan diam-diam.
import {
  selectKeySheets,
  estimateKeySheetCost,
  type KeySheetSelection,
  type CostEstimate,
} from './keySheetSelection';
import {
  AiEstimateAnalysisMode,
  AI_ESTIMATE_MODELS,
  getAiEstimateModelConfig,
} from './modelConfig';

// Reuse existing DED reading infrastructure
import { DedPageInfo, DedContextMemory, FullAiWorkItem } from '../ded-rab-v3/types';
import { dedDocumentReader } from '../ded-rab-v3/reading/dedDocumentReader';
import { dedDocumentSynthesizer, DocumentSynthesisSummary } from '../ded-rab-v3/reading/dedDocumentSynthesizer';
import { dedWorkInventoryEngine } from '../ded-rab-v3/inventory/dedWorkInventoryEngine';
import { crossPageResolver } from '../ded-rab-v3/evidence/crossPageResolver';
import { duplicateDetector } from '../ded-rab-v3/evidence/duplicateDetector';
import { dedQuantityReasoningEngine } from '../ded-rab-v3/reasoning/dedQuantityReasoningEngine';
import { PdfPageService } from '../ded-rab-v2/ingestion/pdfPageService';
import { aiProviderClient } from '../ded-rab-v3/ai/aiProviderClient';
import { EZRAB_MODEL_PRO } from '../services/aiModelMasking';
// Phase C — live self-review audit (read-only, advisory). The audit
// never changes items, totals, or the run outcome; an audit error
// degrades to "audit unavailable", never to a failed run.
import {
  runSelfReviewAudit,
  unavailableSelfReviewAudit,
  type AiEstimateOutputWithAudit,
  type SelfReviewAuditReport,
} from '../ai-tools/ded-ai-estimate/dedSelfReviewAudit';

export interface AiEstimatePipelineOptions {
  projectId: string;
  projectName: string;
  files: Array<{
    fileName: string;
    buffer: ArrayBuffer | Uint8Array | Buffer | string;
    mimeType?: string;
  }>;
  region?: string;
  mode?: AiEstimateAnalysisMode;
  onProgress?: (event: AiEstimateProgressEvent) => void;
}

export class AiEstimatePipeline {
  private static instance: AiEstimatePipeline;

  private constructor() {}

  public static getInstance(): AiEstimatePipeline {
    if (!AiEstimatePipeline.instance) {
      AiEstimatePipeline.instance = new AiEstimatePipeline();
    }
    return AiEstimatePipeline.instance;
  }

  /**
   * Execute the AI Estimate 2.0 pipeline in FAST or DETAIL mode.
   */
  public async execute(options: AiEstimatePipelineOptions): Promise<AiEstimateOutput> {
    const startTime = Date.now();
    const jobId = `ai-estimate-${Date.now()}`;
    const mode: AiEstimateAnalysisMode = options.mode || 'FAST';
    const modelConfig = getAiEstimateModelConfig(mode);
    const { projectId, projectName, files, onProgress } = options;

    const notify = (
      stage: AiEstimatePipelineStage,
      stageLabel: string,
      percent: number,
      message: string,
      counts?: { pagesRead?: number; totalPages?: number; itemsFound?: number }
    ) => {
      if (onProgress) {
        onProgress({
          stage,
          stageLabel,
          percent,
          message,
          pagesRead: counts?.pagesRead || 0,
          totalPages: counts?.totalPages || 0,
          itemsFound: counts?.itemsFound || 0,
        });
      }
    };

    try {
      notify('INITIALIZING', `Memulai ${modelConfig.title}...`, 5, `Menyiapkan mesin estimasi (${modelConfig.modelName})...`);

      // ================================================================
      // STAGE 1: EXTRACT PAGES FROM PDF — TEKS DULU, RENDER BELAKANGAN
      // (Jalur C, C-10) extractPagesTextOnly mengekstrak judul + teks
      // native TANPA me-render PNG; selectKeySheets berjalan atas
      // teks/judul itu; renderPageImages HANYA me-render halaman VISION.
      // Pemanggil lain PdfPageService.extractPages TIDAK berubah.
      // ================================================================
      const pdfService = PdfPageService.getInstance();
      const rawPages: DedPageInfo[] = [];
      // Seleksi gabungan lintas berkas (umumnya 1 berkas). Seleksi dihitung
      // PER BERKAS (nomor halaman me-restart per dokumen) lalu digabung.
      let selection: KeySheetSelection = {
        vision: [],
        textOnly: [],
        excluded: [],
        floors: new Map(),
        disciplines: { ARSITEKTUR: [], STRUKTUR: [], MEP: [], SITEWORK: [], LAIN: [] },
        ambiguousFloors: [],
        warnings: [],
      };
      const mergeSelection = (docSel: KeySheetSelection) => {
        selection.vision.push(...docSel.vision);
        selection.textOnly.push(...docSel.textOnly);
        selection.excluded.push(...docSel.excluded);
        for (const [floor, nums] of docSel.floors) {
          const list = selection.floors.get(floor) || [];
          list.push(...nums);
          selection.floors.set(floor, list);
        }
        for (const d of Object.keys(selection.disciplines) as Array<keyof typeof selection.disciplines>) {
          selection.disciplines[d].push(...docSel.disciplines[d]);
        }
        selection.ambiguousFloors.push(...docSel.ambiguousFloors);
        selection.warnings.push(...docSel.warnings);
      };

      const extractStart = Date.now();
      for (let fi = 0; fi < files.length; fi++) {
        const file = files[fi];
        if (file.mimeType?.includes('pdf') || file.fileName.toLowerCase().endsWith('.pdf')) {
          const docPages = await pdfService.extractPagesTextOnly(
            `doc-${Date.now()}-${fi}`,
            file.buffer,
            file.fileName,
          );
          const docInfos: DedPageInfo[] = docPages.map((dp) => ({
            pageNumber: dp.pageNumber,
            drawingTitle: dp.drawingTitle || `Halaman ${dp.pageNumber}`,
            drawingType: dp.drawingType as any,
            scale: dp.scale,
            scaleVerified: dp.scaleVerified,
            nativeText: dp.nativeText || '',
            imageDataBase64: dp.imageDataUrl || undefined,
            width: dp.width,
            height: dp.height,
            readStatus: 'PENDING',
          }));
          const docSel = selectKeySheets(docInfos);
          mergeSelection(docSel);
          // Render PNG HANYA untuk halaman VISION (C-10). Halaman TEXT /
          // EXCLUDE tidak pernah di-render — hemat byte/waktu/memori.
          const visionNums = docSel.vision.map((p) => p.pageNumber);
          if (visionNums.length > 0) {
            await pdfService.renderPageImages(file.buffer, docPages, visionNums);
            const renderedByNum = new Map(docPages.map((dp) => [dp.pageNumber, dp]));
            for (const info of docInfos) {
              const rendered = renderedByNum.get(info.pageNumber);
              if (rendered && rendered.imageDataUrl) info.imageDataBase64 = rendered.imageDataUrl;
            }
          }
          rawPages.push(...docInfos);
        }
      }
      const renderMeasuredMs = Date.now() - extractStart;

      if (rawPages.length === 0) {
        console.error('[AI-ESTIMATE-TRACE] PDF_EXTRACTION_ZERO_PAGES: Stage: EXTRACTION');
        throw new Error('AI_ESTIMATE_EMPTY_RESULT: Tidak ada halaman yang berhasil diekstrak dari dokumen DED (Stage: EXTRACTION)');
      }

      // (§3.6b) Seleksi kosong = gagal eksplisit, JANGAN lanjut dengan
      // 0 halaman lalu menghasilkan RAB generik (C-07).
      if (selection.vision.length === 0) {
        console.error('[AI-ESTIMATE-TRACE] KEY_SHEET_EMPTY_SELECTION: Stage: EXTRACTION', {
          totalPages: rawPages.length,
          excluded: selection.excluded.map((e) => `${e.page.pageNumber}(${e.reason})`),
        });
        throw new Error(
          selection.textOnly.length > 0
            ? 'AI_ESTIMATE_EMPTY_SELECTION: tidak ada halaman gambar kerja — dokumen hanya berisi ' +
              'lembar spesifikasi/teks (RKS, perhitungan, daftar material) tanpa lembar gambar ' +
              '(denah/tampak/potongan/detail). Unggah dokumen DED yang memuat gambar kerja.'
            : 'AI_ESTIMATE_EMPTY_SELECTION: tidak ada halaman gambar kerja — semua halaman ter-EXCLUDE ' +
              '(cover / daftar isi / pembatas saja). Unggah dokumen DED berisi gambar kerja.',
        );
      }

      // Estimasi biaya pra-run (§5.4): rentang kredit + asumsi, TANPA
      // komponen harga (jumlah item inventaris belum diketahui — menyusul
      // sesudah inventaris terbentuk) dan TANPA token gambar (belum terukur).
      const preRunCostEstimate: CostEstimate = estimateKeySheetCost(
        selection,
        undefined,
        {},
        renderMeasuredMs,
      );
      console.info(
        '[AI-ESTIMATE-TRACE] KEY_SHEET_SELECTION: ' +
          `vision=${selection.vision.map((p) => p.pageNumber).join(',')} ` +
          `textOnly=${selection.textOnly.map((p) => p.pageNumber).join(',') || '-'} ` +
          `excluded=${selection.excluded.map((e) => e.page.pageNumber).join(',') || '-'} ` +
          `cost=${preRunCostEstimate.creditsFloor}-${preRunCostEstimate.creditsCeil} kredit (pra-run, belum termasuk token gambar)`,
      );
      for (const w of selection.warnings) {
        console.warn('[AI-ESTIMATE-TRACE] KEY_SHEET_WARNING:', w);
      }
      // Audit Area C 2026-12-02: peringatan cakupan seleksi (disiplin
      // MEP kosong, mayoritas scan, lantai ambigu) sebelumnya hanya
      // tampil pra-run + console — sesudah run hilang, padahal hasil
      // RAB-nya tetap terpengaruh cakupan itu. Bawa ke output.warnings.
      const coverageWarnings: AiEstimateWarning[] = selection.warnings.map((w) => ({
        type: 'PAGE_COVERAGE',
        level: 'WARNING',
        message: w,
      }));

      const totalPages = rawPages.length;
      const pagesWithText = rawPages.filter(p => (p.nativeText || '').trim().length > 0).length;
      const pagesWithImages = rawPages.filter(p => Boolean(p.imageDataBase64)).length;

      console.log('[AI-ESTIMATE-TRACE] PDF:', {
        filename: files[0]?.fileName || 'unknown.pdf',
        size: files[0]?.buffer ? (typeof files[0].buffer === 'string' ? files[0].buffer.length : (files[0].buffer as any).byteLength || (files[0].buffer as any).length || 0) : 0,
        pageCount: totalPages,
      });

      console.log('[AI-ESTIMATE-TRACE] EXTRACTION:', {
        pagesLoaded: totalPages,
        pagesWithText,
        pagesWithImages,
        imagesGenerated: pagesWithImages,
      });

      // ================================================================
      // BRANCH BY ANALYSIS MODE: FAST vs DETAIL
      // ================================================================
      let estimateItems: AiEstimateWorkItem[];
      let synthesis: DocumentSynthesisSummary;
      // Phase C: audit inputs threaded out of the mode internals
      // (document memory for Q17, deduper merge count for Q10, pages
      // actually read for Q1). The internals own these values.
      let auditContext: DedContextMemory | undefined;
      let auditDuplicatesMerged: number | undefined;
      let auditPagesProcessed = totalPages;
      // (Jalur C, key-sheet) hasil seleksi + estimasi biaya pasca-inventaris.
      let auditPagesExcluded: number[] = selection.excluded.map((e) => e.page.pageNumber);
      let auditPagesTextOnly: number[] = selection.textOnly.map((p) => p.pageNumber);
      let auditCostEstimate: CostEstimate = preRunCostEstimate;

      // F5 (4.5): a total pricing-stage failure must reach the user as a
      // result-level warning, not just a console.error.
      let priceStageWarning: AiEstimateWarning | null = null;
      let pageWarnings: AiEstimateWarning[] = [];

      if (mode === 'FAST') {
        // --- FAST MODE (Gemini 3.5 Flash-Lite) ---
        const fastResult = await this.executeFastModeInternal({
          projectId,
          projectName,
          rawPages,
          totalPages,
          region: options.region,
          notify,
          selection,
          renderMeasuredMs,
        });
        estimateItems = fastResult.items;
        synthesis = fastResult.synthesis;
        priceStageWarning = fastResult.priceStageWarning;
        pageWarnings = fastResult.pageWarnings;
        auditContext = fastResult.context;
        auditDuplicatesMerged = fastResult.duplicatesMerged;
        auditPagesProcessed = fastResult.pagesProcessed;
        auditPagesExcluded = fastResult.pagesExcluded;
        auditPagesTextOnly = fastResult.pagesTextOnly;
        auditCostEstimate = fastResult.costEstimate;
      } else {
        // --- DETAIL MODE (Gemini 3.8 Flash) ---
        const detailResult = await this.executeDetailModeInternal({
          projectId,
          projectName,
          rawPages,
          totalPages,
          region: options.region,
          notify,
          selection,
          renderMeasuredMs,
        });
        estimateItems = detailResult.items;
        synthesis = detailResult.synthesis;
        priceStageWarning = detailResult.priceStageWarning;
        pageWarnings = detailResult.pageWarnings;
        auditContext = detailResult.context;
        auditDuplicatesMerged = detailResult.duplicatesMerged;
        auditPagesProcessed = detailResult.pagesProcessed;
        auditPagesExcluded = detailResult.pagesExcluded;
        auditPagesTextOnly = detailResult.pagesTextOnly;
        auditCostEstimate = detailResult.costEstimate;
      }

      if (!estimateItems || estimateItems.length === 0) {
        console.error('[AI-ESTIMATE-TRACE] PARSER: 0 items detected from DED. Stage: PARSER');
        throw new Error('AI_ESTIMATE_EMPTY_RESULT: Parser returned 0 items from DED (Stage: PARSER)');
      }

      // ================================================================
      // FINAL STAGE: SANITY GATE & DETERMINISTIC TOTALS
      // ================================================================
      notify(
        mode === 'FAST' ? 'CALCULATING_TOTALS' : 'BUILD_ESTIMATE' as any,
        mode === 'FAST' ? 'Menyusun RAB' : 'Menyusun estimasi',
        90,
        'Mengevaluasi kewajaran fisik dan menghitung subtotal deterministik...',
        { pagesRead: totalPages, totalPages, itemsFound: estimateItems.length }
      );

      // 1. Physical Quantity Sanity Gate
      QuantitySanityGate.evaluateAll(estimateItems);

      const quantityCandidates = estimateItems.length;
      const acceptedQuantity = estimateItems.filter(i => i.quantityStatus === 'ACCEPTED' && i.quantity !== null && i.quantity > 0).length;
      const lowConfidenceQuantity = estimateItems.filter(i => i.confidence === 'LOW').length;
      const blockedQuantity = estimateItems.filter(i => i.quantityStatus === 'BLOCKED_FROM_TOTAL').length;

      console.log('[AI-ESTIMATE-TRACE] QUANTITY:', {
        quantityCandidates,
        acceptedQuantity,
        lowConfidenceQuantity,
        blockedQuantity,
      });

      // 2. Deterministic Subtotals & Arithmetic
      AiEstimateCalculator.calculateAllSubtotals(estimateItems);

      const priceCandidates = estimateItems.length;
      const resolvedPrice = estimateItems.filter(i => i.unitPrice !== null && i.unitPrice !== undefined && i.unitPrice > 0).length;
      const unresolvedPrice = estimateItems.filter(i => i.unitPrice === null || i.unitPrice === undefined).length;

      console.log('[AI-ESTIMATE-TRACE] PRICE:', {
        priceCandidates,
        resolvedPrice,
        unresolvedPrice,
      });

      // 3. Absurdity and Anomaly Checks
      const sanityWarnings = AiEstimateSanityCheck.runAllChecks(estimateItems);
      // F5 (4.5): pricing-stage failure warning comes FIRST so it is the
      // most visible entry in the result's warning list.
      // Audit Area C 2026-12-02: peringatan cakupan seleksi + halaman
      // tak terbaca ikut ke output (sebelumnya hilang sesudah run).
      const warnings = [
        ...(priceStageWarning ? [priceStageWarning] : []),
        ...coverageWarnings,
        ...pageWarnings,
        ...sanityWarnings,
      ];

      // Phase C — live self-review audit (read-only, advisory). Runs
      // AFTER the sanity checks and BEFORE the summary build. An audit
      // error degrades to "audit unavailable" — it must NEVER fail the
      // run itself.
      let selfReviewAudit: SelfReviewAuditReport;
      try {
        selfReviewAudit = runSelfReviewAudit({
          items: estimateItems,
          pagesTotal: totalPages,
          pagesProcessed: auditPagesProcessed,
          contextMemory: auditContext,
          rooms: auditContext?.rooms,
          duplicatesMerged: auditDuplicatesMerged,
        });
      } catch (e) {
        selfReviewAudit = unavailableSelfReviewAudit(
          totalPages,
          auditPagesProcessed,
          e instanceof Error ? e.message : 'unknown audit error',
        );
      }

      // 4. Summaries & Breakdown
      const summary = AiEstimateCalculator.buildSummary(estimateItems);
      const categoryBreakdown = AiEstimateCalculator.buildCategoryBreakdown(estimateItems);
      const stats = AiEstimateCalculator.buildStats(estimateItems);

      const validItems = estimateItems.filter(i => i.status === 'VALID').length;
      const blockedItems = estimateItems.filter(i => i.status === 'BLOCKED').length;
      const unresolvedItems = estimateItems.filter(i => i.status === 'UNRESOLVED').length;
      const subtotalItems = estimateItems.filter(i => i.subtotal !== null && i.subtotal !== undefined && i.subtotal > 0).length;

      console.log('[AI-ESTIMATE-TRACE] CALCULATION:', {
        validItems,
        blockedItems,
        unresolvedItems,
        subtotalItems,
        total: summary.estimatedTotal,
      });

      const durationSec = +((Date.now() - startTime) / 1000).toFixed(1);

      notify('COMPLETE', 'Estimasi Selesai', 100,
        `Estimasi selesai (${mode}): ${estimateItems.length} pekerjaan, Total: Rp ${summary.estimatedTotal.toLocaleString('id-ID')}`,
        { pagesRead: totalPages, totalPages, itemsFound: estimateItems.length }
      );

      const output: AiEstimateOutputWithAudit = {
        success: true,
        jobId,
        projectId,
        projectName,
        analysisMode: mode,
        executionDurationSec: durationSec,
        workItems: estimateItems,
        summary,
        categoryBreakdown,
        warnings,
        stats,
        totalPagesRead: totalPages,
        // (Jalur C, C-05) halaman yang benar-benar dibaca LLM — FAST dan
        // DETAIL kini sama-sama membaca SEMUA halaman gambar kerja
        // (seleksi Jalur C); bedanya tinggal kapabilitas model.
        // totalPagesRead tetap total halaman dokumen (dipakai viewer +
        // kontrak sebagai page count).
        pagesProcessed: auditPagesProcessed,
        pagesExcluded: auditPagesExcluded,
        pagesTextOnly: auditPagesTextOnly,
        // Estimasi biaya pasca-inventaris (§5.4 — sudah termasuk komponen
        // harga dengan jumlah item nyata). Aktual token/kredit tetap
        // "belum terukur" sampai `usage` dialirkan dari gateway (O-2).
        costEstimate: auditCostEstimate,
        selfReviewAudit,
      };
      return output;
    } catch (err: any) {
      console.error(`[AiEstimatePipeline] Execution failed (${mode}):`, err);
      notify('FAILED', 'Terjadi kesalahan', 0, err.message);

      return {
        success: false,
        jobId,
        projectId,
        projectName,
        analysisMode: mode,
        executionDurationSec: +((Date.now() - startTime) / 1000).toFixed(1),
        workItems: [],
        summary: {
          estimatedTotal: 0,
          rangeLow: 0,
          rangeHigh: 0,
          confidence: 'LOW',
          status: 'PRELIMINARY',
        },
        categoryBreakdown: [],
        warnings: [],
        stats: {
          totalItems: 0,
          detectedItems: 0,
          inferredItems: 0,
          assumedItems: 0,
          unresolvedItems: 0,
          acceptedItems: 0,
          blockedItems: 0,
          warningCount: 0,
          highConfidenceCount: 0,
          mediumConfidenceCount: 0,
          lowConfidenceCount: 0,
        },
        totalPagesRead: 0,
        // (Jalur C, C-05) run gagal: tidak ada halaman yang dibaca.
        pagesProcessed: 0,
        pagesExcluded: [],
        pagesTextOnly: [],
        error: err.message,
      };
    }
  }

  /**
   * FAST MODE EXECUTION (Gemini 3.5 Flash-Lite)
   * Speed + Useful preliminary estimate.
   * Progress:
   * 1. Membaca DED
   * 2. Mengenali pekerjaan
   * 3. Menghitung estimasi
   * 4. Menyusun RAB
   */
  /**
   * Audit Area C 2026-12-02: kegagalan baca halaman sebelumnya diam —
   * `readPage` jatuh ke parse teks native saat provider gagal, dan
   * `pagesProcessed` tetap menghitung halaman itu sebagai terproses.
   * Halaman gambar kerja yang tidak menyumbang elemen/dimensi/ruang/
   * jadwal apa pun (atau hanya elemen fallback teks, atau tanpa gambar
   * untuk dibaca vision) WAJIB diperingatkan ke pengguna: pekerjaan
   * dari lembar itu mungkin tidak masuk estimasi.
   */
  private pageReadWarnings(
    page: DedPageInfo,
    result: {
      constructionElements: Array<{ id?: string }>;
      dimensions: unknown[];
      rooms: unknown[];
      schedules: unknown[];
      truncated?: boolean;
    },
  ): AiEstimateWarning[] {
    const elements = result.constructionElements ?? [];
    const fallbackOnly =
      elements.length > 0 && elements.every((e) => String(e.id ?? '').startsWith('el-fallback-'));
    const empty =
      elements.length === 0 &&
      (result.dimensions?.length ?? 0) === 0 &&
      (result.rooms?.length ?? 0) === 0 &&
      (result.schedules?.length ?? 0) === 0;
    const noImage = !page.imageDataBase64;
    // E-02 (audit sesudah Push #16): bacaan terpotong plafon token
    // bisa membawa elemen parsial yang lolos ketiga cek di atas —
    // tetap wajib diperingatkan.
    const truncated = result.truncated === true;
    if (!fallbackOnly && !empty && !noImage && !truncated) return [];
    const reason = noImage
      ? 'gambar halaman tidak tersedia untuk dibaca (render gagal), sehingga lembar ini tidak terbaca vision'
      : fallbackOnly
        ? 'pembacaan AI gagal — hanya teks native halaman yang dipakai, dimensi/ruang/jadwal tidak terbaca'
        : truncated
          ? 'respons pembacaan AI terpotong batas token — sebagian elemen/dimensi lembar ini mungkin belum terbaca'
          : 'tidak ada elemen, dimensi, ruang, atau jadwal yang terbaca dari lembar ini';
    return [
      {
        type: 'PAGE_READ_INCOMPLETE',
        level: 'WARNING',
        message:
          `Lembar ${page.pageNumber} "${page.drawingTitle}" tidak terbaca penuh: ${reason}. ` +
          'Pekerjaan dari lembar ini mungkin belum masuk estimasi — periksa lembar tersebut dan tambahkan itemnya manual bila perlu.',
        suggestedAction: `Periksa lembar ${page.pageNumber} dan lengkapi item yang belum terbaca.`,
      },
    ];
  }

  /** E-02: peringatan hasil-level untuk inventaris pekerjaan terpotong. */
  private inventoryTruncatedWarning(): AiEstimateWarning {
    return {
      type: 'INVENTORY_RESPONSE_TRUNCATED',
      level: 'WARNING',
      message:
        'Respons inventaris pekerjaan AI terpotong batas token — daftar pekerjaan di bawah mungkin belum lengkap; sebagian pekerjaan dari DED bisa belum terdaftar.',
      suggestedAction:
        'Jalankan ulang analisis untuk melengkapi daftar pekerjaan, atau tambahkan pekerjaan yang belum terdaftar secara manual.',
    };
  }

  private async executeFastModeInternal(args: {
    projectId: string;
    projectName: string;
    rawPages: DedPageInfo[];
    totalPages: number;
    region?: string;
    notify: (stage: any, label: string, pct: number, msg: string, counts?: any) => void;
    /** Seleksi key-sheet Jalur C (dihitung sekali di execute()). */
    selection: KeySheetSelection;
    /** Durasi terukur ekstraksi teks + render PNG VISION (ms). */
    renderMeasuredMs: number;
  }): Promise<{
    items: AiEstimateWorkItem[];
    synthesis: DocumentSynthesisSummary;
    priceStageWarning: AiEstimateWarning | null;
    /** Audit Area C: lembar gambar kerja yang tidak terbaca penuh. */
    pageWarnings: AiEstimateWarning[];
    /** Phase C audit inputs: document memory (Q17), deduper merges (Q10), pages read (Q1). */
    context: DedContextMemory;
    duplicatesMerged: number;
    pagesProcessed: number;
    /** (Jalur C, key-sheet) halaman EXCLUDE + TEXT-only + estimasi biaya pasca-inventaris. */
    pagesExcluded: number[];
    pagesTextOnly: number[];
    costEstimate: CostEstimate;
  }> {
    const { projectId, projectName, totalPages, region, notify, selection, renderMeasuredMs } = args;

    // STEP 1: Membaca DED (seleksi key-sheet Jalur C — "baca semua gambar
    // kerja"). `selection` sudah dihitung di execute() dari teks/judul;
    // readPage HANYA untuk halaman VISION. Lembar TEXT masuk konteks lewat
    // nativeText (integrateTextOnlyPage) tanpa readPage/PNG. TIDAK ADA
    // lagi fallback `rawPages.slice(0, 6)` dan TIDAK ADA cap 14 — seleksi
    // kosong sudah digagalkan eksplisit di execute()
    // (AI_ESTIMATE_EMPTY_SELECTION).
    notify(
      'READING_PAGES',
      'Membaca DED',
      15,
      `Membaca ${selection.vision.length} lembar gambar kerja dari ${totalPages} halaman dokumen (${selection.textOnly.length} lembar spesifikasi dibaca teksnya, ${selection.excluded.length} lembar dilewati)...`,
      { totalPages },
    );

    const pagesToRead = selection.vision;
    const context: DedContextMemory = dedDocumentReader.createEmptyContext(projectId, projectName, totalPages);
    const pageWarnings: AiEstimateWarning[] = [];

    // Lembar TEXT-only: teks native masuk konteks (sintesis + inventaris),
    // tanpa vision call.
    for (const page of selection.textOnly) {
      dedDocumentReader.integrateTextOnlyPage(context, page);
    }

    for (let i = 0; i < pagesToRead.length; i++) {
      const page = pagesToRead[i];
      notify(
        'READING_PAGES',
        'Membaca DED',
        15 + Math.round(((i + 1) / pagesToRead.length) * 20),
        `Membaca Lembar ${page.pageNumber}: "${page.drawingTitle}"...`,
        { pagesRead: i + 1, totalPages }
      );
      const pageResult = await dedDocumentReader.readPage(page, totalPages);
      pageWarnings.push(...this.pageReadWarnings(page, pageResult));
      dedDocumentReader.integratePageIntoContext(context, page, pageResult);
    }

    // STEP 2: Mengenali pekerjaan (WBS & Components)
    notify('WORK_BREAKDOWN', 'Mengenali pekerjaan', 45, 'Mengidentifikasi komponen struktur, arsitektur, dan finishing...', {
      pagesRead: pagesToRead.length,
      totalPages,
    });

    const synthesis = await dedDocumentSynthesizer.synthesize(context);
    const inventory = await dedWorkInventoryEngine.discoverWorkInventory(context, synthesis);
    let v3Items = inventory.items;
    // E-02: inventaris terpotong = daftar pekerjaan mungkin belum
    // lengkap — dinyatakan ke hasil, bukan diterima sebagai utuh.
    if (inventory.truncated) pageWarnings.push(this.inventoryTruncatedWarning());
    const dedup = duplicateDetector.deduplicate(v3Items);
    v3Items = dedup.items;

    // STEP 3: Menghitung estimasi (Quantities & Unit Prices)
    notify('QUANTITY_ESTIMATION', 'Menghitung estimasi', 65, 'Menghitung volume pekerjaan dan mengestimasi harga satuan awal...', {
      pagesRead: pagesToRead.length,
      totalPages,
      itemsFound: v3Items.length,
    });

    dedQuantityReasoningEngine.resolveQuantities(v3Items, context, synthesis);
    const items = this.convertToEstimateItems(v3Items);

    // Fast AI Price Estimation using quick model (Gemini 3.5 Flash-Lite)
    const priceStageWarning = await this.estimatePricesWithAI(items, synthesis, region, 'quick');

    // Estimasi biaya pasca-inventaris (§5.4): koreksi pra-run dengan jumlah
    // item nyata + hitungan konteks nyata (rooms/schedules/materials/elements).
    const costEstimate = estimateKeySheetCost(
      selection,
      v3Items.length,
      {
        rooms: context.rooms.length,
        schedules: context.schedules.length,
        materials: context.materials.length,
        elements: context.drawings.length,
      },
      renderMeasuredMs,
    );

    return {
      items,
      synthesis,
      priceStageWarning,
      pageWarnings,
      context,
      duplicatesMerged: dedup.duplicatesRemoved,
      // FAST membaca SEMUA halaman gambar kerja (seleksi Jalur C) —
      // pagesProcessed = halaman VISION; TEXT-only dilaporkan terpisah.
      pagesProcessed: pagesToRead.length,
      pagesExcluded: selection.excluded.map((e) => e.page.pageNumber),
      pagesTextOnly: selection.textOnly.map((p) => p.pageNumber),
      costEstimate,
    };
  }

  /**
   * DETAIL MODE EXECUTION (Gemini 3.8 Flash)
   * Depth + Completeness + Traceability.
   * Progress:
   * 1. Membaca gambar
   * 2. Memahami struktur proyek
   * 3. Mengukur pekerjaan
   * 4. Memeriksa konsistensi
   * 5. Menyusun estimasi
   */
  private async executeDetailModeInternal(args: {
    projectId: string;
    projectName: string;
    rawPages: DedPageInfo[];
    totalPages: number;
    region?: string;
    notify: (stage: any, label: string, pct: number, msg: string, counts?: any) => void;
    /** Seleksi key-sheet Jalur C — SAMA seperti FAST (dihitung sekali di execute()). */
    selection: KeySheetSelection;
    /** Durasi terukur ekstraksi teks + render PNG VISION (ms). */
    renderMeasuredMs: number;
  }): Promise<{
    items: AiEstimateWorkItem[];
    synthesis: DocumentSynthesisSummary;
    priceStageWarning: AiEstimateWarning | null;
    /** Audit Area C: lembar gambar kerja yang tidak terbaca penuh. */
    pageWarnings: AiEstimateWarning[];
    /** Phase C audit inputs: document memory (Q17), deduper merges (Q10), pages read (Q1). */
    context: DedContextMemory;
    duplicatesMerged: number;
    pagesProcessed: number;
    /** (Jalur C, key-sheet) halaman EXCLUDE + TEXT-only + estimasi biaya pasca-inventaris. */
    pagesExcluded: number[];
    pagesTextOnly: number[];
    costEstimate: CostEstimate;
  }> {
    const { projectId, projectName, totalPages, region, notify, selection, renderMeasuredMs } = args;

    // STEP 1: Membaca gambar (seleksi key-sheet Jalur C — SAMA seperti
    // FAST: DETAIL hari ini membaca semua halaman termasuk cover/TOC;
    // sesudah perubahan, DETAIL = FAST + semua halaman gambar kerja;
    // bedanya tinggal kapabilitas model `advanced` + crossPageResolver).
    notify(
      'READING_PAGES',
      'Membaca gambar',
      10,
      `Menganalisis visual ${selection.vision.length} lembar gambar kerja dari ${totalPages} halaman DED dengan ${EZRAB_MODEL_PRO} (${selection.excluded.length} lembar non-gambar-kerja dilewati)...`,
      { totalPages },
    );

    const pagesToRead = selection.vision;
    const context: DedContextMemory = dedDocumentReader.createEmptyContext(projectId, projectName, totalPages);
    const pageWarnings: AiEstimateWarning[] = [];

    for (const page of selection.textOnly) {
      dedDocumentReader.integrateTextOnlyPage(context, page);
    }

    for (let i = 0; i < pagesToRead.length; i++) {
      const page = pagesToRead[i];
      notify(
        'READING_PAGES',
        'Membaca gambar',
        10 + Math.round(((i + 1) / pagesToRead.length) * 25),
        `Memindai Halaman ${page.pageNumber}/${totalPages}: "${page.drawingTitle}"...`,
        { pagesRead: i + 1, totalPages }
      );
      const pageResult = await dedDocumentReader.readPage(page, totalPages);
      pageWarnings.push(...this.pageReadWarnings(page, pageResult));
      dedDocumentReader.integratePageIntoContext(context, page, pageResult);
    }

    // STEP 2: Memahami struktur proyek (Cross-sheet correlation)
    notify('UNDERSTANDING_DED', 'Memahami struktur proyek', 40, 'Mengkorelasikan denah, potongan, jadwal penulangan & MEP...', {
      pagesRead: pagesToRead.length,
      totalPages,
    });

    const synthesis = await dedDocumentSynthesizer.synthesize(context);
    crossPageResolver.resolve(context);

    // STEP 3: Mengukur pekerjaan (Work inventory & geometry reconstruction)
    notify('WORK_BREAKDOWN', 'Mengukur pekerjaan', 55, 'Ekstraksi dimensi penampang, bentang balok, dan luas permukaan...', {
      pagesRead: pagesToRead.length,
      totalPages,
    });

    const inventory = await dedWorkInventoryEngine.discoverWorkInventory(context, synthesis);
    let v3Items = inventory.items;
    if (inventory.truncated) pageWarnings.push(this.inventoryTruncatedWarning());
    const dedup = duplicateDetector.deduplicate(v3Items);
    v3Items = dedup.items;

    dedQuantityReasoningEngine.resolveQuantities(v3Items, context, synthesis);
    const items = this.convertToEstimateItems(v3Items);

    // STEP 4: Memeriksa konsistensi (Duplicate detection & unit verification)
    notify('SANITY_CHECK', 'Memeriksa konsistensi', 75, 'Cross-check gambar, verifikasi satuan dimensi, dan konsistensi harga...', {
      pagesRead: pagesToRead.length,
      totalPages,
      itemsFound: items.length,
    });

    // Deep AI Price Estimation using advanced model (Gemini 3.8 Flash)
    const priceStageWarning = await this.estimatePricesWithAI(items, synthesis, region, 'advanced');

    // Estimasi biaya pasca-inventaris (§5.4) — sama seperti FAST.
    const costEstimate = estimateKeySheetCost(
      selection,
      v3Items.length,
      {
        rooms: context.rooms.length,
        schedules: context.schedules.length,
        materials: context.materials.length,
        elements: context.drawings.length,
      },
      renderMeasuredMs,
    );

    return {
      items,
      synthesis,
      priceStageWarning,
      pageWarnings,
      context,
      duplicatesMerged: dedup.duplicatesRemoved,
      // DETAIL membaca semua halaman gambar kerja (seleksi Jalur C).
      pagesProcessed: pagesToRead.length,
      pagesExcluded: selection.excluded.map((e) => e.page.pageNumber),
      pagesTextOnly: selection.textOnly.map((p) => p.pageNumber),
      costEstimate,
    };
  }

  /**
   * Convert FullAiWorkItem to standard Section 6 compliant AiEstimateWorkItem.
   */
  private convertToEstimateItems(v3Items: FullAiWorkItem[]): AiEstimateWorkItem[] {
    return v3Items.map((item, idx) => {
      const category = this.mapCategory(item.category);

      let quantitySource: AiEstimateQuantitySource = 'DED_GEOMETRIC';
      let detectionType: AiEstimateWorkItem['detectionType'] = 'DRAWING_CONFIRMED';
      let detectionStatus: AiEstimateWorkItem['detectionStatus'] = 'DETECTED';

      if (item.quantity === null) {
        quantitySource = 'UNRESOLVED';
        detectionStatus = 'UNRESOLVED';
        detectionType = 'UNKNOWN';
      } else if (item.quantityConfidence === 'LOW') {
        quantitySource = 'ASSUMPTION';
        detectionType = 'AI_ASSUMPTION';
        detectionStatus = 'ASSUMED';
      } else if (item.quantityConfidence === 'HIGH') {
        quantitySource = 'DED_GEOMETRIC';
        detectionType = 'DRAWING_CONFIRMED';
        detectionStatus = 'DETECTED';
      } else {
        // Audit Area C 2026-12-02: cabang else lama memberi label
        // DED_GEOMETRIC/DRAWING_CONFIRMED untuk confidence apa pun
        // selain LOW/MEDIUM (termasuk tak dikenal) — label terkuat
        // untuk bukti terlemah. Hanya HIGH yang geometrik terkonfirmasi;
        // sisanya inferensi AI berlabel jujur.
        quantitySource = 'AI_INFERENCE';
        detectionType = 'DRAWING_INFERRED';
        detectionStatus = 'INFERRED';
      }

      const confidence = item.quantityConfidence === 'UNRESOLVED' ? 'LOW'
        : (item.quantityConfidence as AiEstimateWorkItem['confidence']) || 'MEDIUM';

      const initialQty = item.quantity;
      const initialStatus: QuantitySanityStatus = initialQty === null ? 'UNRESOLVED' : 'ACCEPTED';
      const itemStatus: AiEstimateItemStatus = initialQty === null ? 'UNRESOLVED' : 'VALID';

      // Audit Area C 2026-12-02: satuan hilang tidak dikarang menjadi
      // 'm2', bukti halaman tidak dikarang menjadi 'DED Blueprint',
      // dan formula tidak diklaim "Volume geometri" tanpa dasar —
      // ketiganya tampil sebagai provenance di hasil estimasi.
      const unitKnown = Boolean(item.quantityUnit && item.quantityUnit.trim());
      const dimensionsStr = item.sourceEvidence?.length
        ? item.sourceEvidence.join(', ')
        : `${initialQty !== null ? initialQty.toLocaleString('id-ID') : '-'}${unitKnown ? ` ${item.quantityUnit}` : ' (satuan tidak terbaca)'}`;

      const formulaStr = item.quantityFormula || (item.sourceEvidence?.length
        ? item.sourceEvidence.join('; ')
        : 'Formula tidak tercatat dari pembacaan DED — kuantitas perlu diverifikasi.');

      return {
        id: `ai-est-${idx + 1}`,
        category,
        item: item.name,
        workName: item.name,
        specification: item.specification || item.name,
        description: item.specification || item.name,
        quantity: initialQty,
        rawQuantity: initialQty,
        acceptedQuantity: initialQty,
        unit: unitKnown ? item.quantityUnit : '',
        unitPrice: null,
        subtotal: null,
        estimatedUnitPrice: null,
        estimatedSubtotal: null,
        quantitySource,
        priceSource: 'AI_ESTIMATE',
        confidence,
        sourcePages: item.sourcePages || [],
        sourceEvidence: item.sourceEvidence?.length
          ? dimensionsStr
          : (item.sourcePages?.length ? `DED Hal ${item.sourcePages.join(', ')}` : 'Tidak ada bukti halaman tercatat'),
        dimensions: dimensionsStr,
        formula: formulaStr,
        assumptions: item.sourceEvidence || [],
        warnings: unitKnown ? [] : ['Satuan pekerjaan tidak terbaca dari DED — periksa dan lengkapi satuan item ini.'],
        status: itemStatus,
        quantityStatus: initialStatus,
        priceStatus: 'PRICE_UNRESOLVED',
        detectionType,
        detectionStatus,
        provenance: {
          quantitySource,
          priceSource: 'AI_ESTIMATE',
          subtotalSource: 'UNRESOLVED',
          totalSource: 'UNRESOLVED',
        },
      };
    });
  }

  /**
   * Map category names to standard construction categories.
   */
  private mapCategory(v3Category: string): string {
    const cat = v3Category.toLowerCase();

    if (cat.includes('persiapan') || cat.includes('tanah') || cat.includes('galian') || cat.includes('urugan')) return 'Pekerjaan Tanah';
    if (cat.includes('pondasi') || cat.includes('beton bawah') || cat.includes('aanstamping')) return 'Pondasi';
    if (cat.includes('struktur') || cat.includes('sloof') || cat.includes('kolom') || cat.includes('ring') || cat.includes('balok') || cat.includes('beton bertulang') || cat.includes('pembesian') || cat.includes('bekisting')) return 'Struktur';
    if (cat.includes('dinding') || cat.includes('bata') || cat.includes('plester') || cat.includes('acian')) return 'Dinding';
    if (cat.includes('atap') || cat.includes('kuda') || cat.includes('spandek') || cat.includes('nok')) return 'Atap';
    if (cat.includes('plafon') || cat.includes('gypsum')) return 'Plafon';
    if (cat.includes('lantai') || cat.includes('keramik')) return 'Lantai';
    if (cat.includes('kusen') || cat.includes('pintu') || cat.includes('jendela')) return 'Pintu & Jendela';
    if (cat.includes('sanitair') || cat.includes('plumbing') || cat.includes('pipa') || cat.includes('kloset') || cat.includes('elektrikal') || cat.includes('listrik') || cat.includes('lampu') || cat.includes('saklar')) return 'MEP';
    if (cat.includes('cat') || cat.includes('pengecatan') || cat.includes('finishing')) return 'Pengecatan & Finishing';

    return v3Category || 'Lain-lain';
  }

  /**
   * Use AI to estimate unit prices for all items.
   * FAST mode uses 'quick' capability (Gemini 3.5 Flash-Lite).
   * DETAIL mode uses 'advanced' capability (Gemini 3.8 Flash).
   */
  private async estimatePricesWithAI(
    items: AiEstimateWorkItem[],
    synthesis: DocumentSynthesisSummary,
    region?: string,
    capabilityMode: 'quick' | 'advanced' = 'quick'
  ): Promise<AiEstimateWarning | null> {
    // F5 (4.5): a TOTAL pricing-stage failure is returned as a result-level
    // warning so the user sees WHY every price is unresolved, instead of a
    // "successful" result with all prices silently missing.
    let priceStageWarning: AiEstimateWarning | null = null;
    const stageFailed = (code: string): AiEstimateWarning => ({
      type: 'PRICE_STAGE_FAILED',
      level: 'CRITICAL',
      message:
        `Tahap estimasi harga AI gagal (${code}) — seluruh item ditandai ` +
        `PRICE_UNRESOLVED dan belum memiliki harga.`,
      suggestedAction:
        'Jalankan ulang analisis; bila kegagalan berulang, periksa status layanan AI.',
    });
    const itemsList = items.map((item, idx) => ({
      idx,
      name: item.workName,
      category: item.category,
      unit: item.unit,
      quantity: item.quantity,
      description: item.specification || item.description,
    }));

    const prompt = `Anda adalah Senior Cost Estimator konstruksi Indonesia.

TUGAS: Berikan ESTIMASI harga satuan untuk setiap pekerjaan konstruksi di bawah ini.

PENTING:
- Ini adalah ESTIMASI, bukan harga resmi AHSP atau database.
- Semua harga harus dilabeli AI_ESTIMATE.
- Berikan harga dalam Rupiah (IDR) yang masuk akal untuk wilayah ${region || 'Indonesia'}.
- Harga mencerminkan estimasi all-in (material + upah tukang + alat wajar).
- JANGAN memberikan harga yang identik untuk pekerjaan yang berbeda.
- Jika item tidak memiliki informasi cukup untuk dihargai secara wajar, kembalikan null untuk estimatedUnitPrice.

INFORMASI PROYEK:
- Tipe Bangunan: ${synthesis.buildingType}
- Luas: ~${synthesis.totalFloorAreaM2} m²
- Tahun referensi: 2024-2026

SANITY RANGE HARGA WAJAR:
- Galian tanah: Rp80.000 - Rp150.000 /m3
- Pondasi batu kali: Rp700.000 - Rp1.200.000 /m3
- Beton bertulang sloof/kolom/ringbalk: Rp3.000.000 - Rp6.500.000 /m3
- Pasangan dinding bata/hebel: Rp100.000 - Rp190.000 /m2
- Plesteran + acian: Rp65.000 - Rp120.000 /m2
- Rangka atap baja ringan + penutup atap: Rp220.000 - Rp450.000 /m2
- Plafon gypsum rangka hollow: Rp85.000 - Rp160.000 /m2
- Keramik lantai: Rp160.000 - Rp380.000 /m2
- Cat dinding: Rp35.000 - Rp75.000 /m2

DAFTAR PEKERJAAN:
${JSON.stringify(itemsList, null, 2)}

FORMAT JAWABAN (JSON array murni):
[
  { "idx": 0, "estimatedUnitPrice": 950000, "confidence": "HIGH", "reasoning": "Estimasi pondasi batu kali standar" }
]`;

    try {
      const chatRes = await aiProviderClient.executeChat({
        prompt,
        mode: capabilityMode,
        jsonMode: true,
      });

      const response = chatRes?.content;
      if (!response || typeof response !== 'string' || response.trim().length === 0) {
        priceStageWarning = stageFailed('EMPTY_RESPONSE');
      } else {
        const { prices: parsed, sawJsonArray } = this.parseAiPriceResponse(response, items.length);
        if (!sawJsonArray) {
          // The model answered, but not with the required JSON array — the
          // stage produced nothing usable. (An array whose entries all carry
          // null prices is a legitimate model judgement, NOT a failure.)
          priceStageWarning = stageFailed('PRICE_RESPONSE_INVALID');
        } else if (chatRes?.truncated === true) {
          // E-02: array ter-parse tetapi respons terpotong plafon token —
          // harga yang terselamatkan dipakai, item sisanya belum berharga.
          // Dinyatakan eksplisit agar hasil parsial tidak tampak utuh.
          priceStageWarning = {
            type: 'PRICE_RESPONSE_TRUNCATED',
            level: 'WARNING',
            message:
              'Respons estimasi harga AI terpotong batas token — sebagian item belum memiliki harga (PRICE_UNRESOLVED).',
            suggestedAction:
              'Jalankan ulang analisis untuk melengkapi harga, atau lengkapi harga item yang kosong secara manual.',
          };
        }

        for (const priceResult of parsed) {
          if (priceResult.idx >= 0 && priceResult.idx < items.length) {
            const item = items[priceResult.idx];
            if (typeof priceResult.estimatedUnitPrice === 'number' && priceResult.estimatedUnitPrice > 0) {
              item.estimatedUnitPrice = priceResult.estimatedUnitPrice;
              item.unitPrice = priceResult.estimatedUnitPrice;
              item.priceSource = 'AI_ESTIMATE';
              item.priceStatus = 'PRICE_ESTIMATED';

              if (item.provenance) {
                item.provenance.priceSource = 'AI_ESTIMATE';
              }

              if (priceResult.confidence) {
                const conf = priceResult.confidence.toUpperCase();
                if (conf === 'HIGH' || conf === 'MEDIUM' || conf === 'LOW') {
                  if (conf === 'LOW' || item.confidence === 'LOW') item.confidence = 'LOW';
                  else if (conf === 'MEDIUM' || item.confidence === 'MEDIUM') item.confidence = 'MEDIUM';
                }
              }

              if (priceResult.reasoning) {
                item.assumptions.push(`Estimasi Harga: ${priceResult.reasoning}`);
              }
            }
          }
        }

        console.log('[AI-ESTIMATE-TRACE] PRICE_PARSED:', {
          rawResponses: 1,
          parsedResponses: parsed.length > 0 ? 1 : 0,
          detectedPrices: parsed.length,
          totalItems: items.length,
        });
      }
    } catch (err: any) {
      console.error(`[AI-ESTIMATE-TRACE] PRICE_ESTIMATION_ERROR: ${err.message}. Stage: PRICE`);
      console.warn('[AiEstimatePipeline] AI price estimation call warning:', err);
      // F5 (4.5): was console-only — now also a user-visible result warning
      // carrying the (coded) cause, e.g. AUTH_REQUIRED / TIMEOUT / RATE_LIMITED.
      priceStageWarning = stageFailed(
        typeof err?.code === 'string' ? err.code : 'PRICE_CALL_FAILED'
      );
    }

    // MISSING != ZERO: For any items still without prices, strictly mark as UNRESOLVED
    for (const item of items) {
      if (item.estimatedUnitPrice === null || item.estimatedUnitPrice === undefined || item.estimatedUnitPrice <= 0) {
        item.estimatedUnitPrice = null;
        item.unitPrice = null;
        item.priceStatus = 'PRICE_UNRESOLVED';
        item.priceSource = 'UNRESOLVED';
        if (item.provenance) {
          item.provenance.priceSource = 'UNRESOLVED';
        }
        if (item.status === 'VALID') {
          item.status = 'UNRESOLVED';
        }
      } else {
        item.unitPrice = item.estimatedUnitPrice;
        item.priceStatus = 'PRICE_ESTIMATED';
        item.priceSource = 'AI_ESTIMATE';
      }
    }

    return priceStageWarning;
  }

  /**
   * Parse AI price response robustly.
   * F5 (4.5): also reports whether a JSON array was actually present, so the
   * caller can distinguish "stage produced an unusable answer" (failure)
   * from "array present, prices judged null per item" (legitimate).
   */
  private parseAiPriceResponse(
    response: string,
    itemCount: number
  ): {
    prices: Array<{ idx: number; estimatedUnitPrice: number; confidence?: string; reasoning?: string }>;
    sawJsonArray: boolean;
  } {
    try {
      let jsonStr = response.trim();
      jsonStr = jsonStr.replace(/```json\s*/gi, '').replace(/```\s*/g, '');

      const arrayMatch = jsonStr.match(/\[[\s\S]*\]/);
      if (arrayMatch) {
        jsonStr = arrayMatch[0];
      }

      const parsed = JSON.parse(jsonStr);

      if (Array.isArray(parsed)) {
        return {
          sawJsonArray: true,
          prices: parsed
            .filter((item: any) => typeof item.idx === 'number' && typeof item.estimatedUnitPrice === 'number')
            .map((item: any) => ({
              idx: item.idx,
              estimatedUnitPrice: Math.round(item.estimatedUnitPrice),
              confidence: item.confidence,
              reasoning: item.reasoning,
            })),
        };
      }
    } catch (err) {
      // Fallback regex line-by-line
      const results: Array<{ idx: number; estimatedUnitPrice: number; confidence?: string; reasoning?: string }> = [];
      const lines = response.split('\n');

      for (const line of lines) {
        const match = line.match(/"idx"\s*:\s*(\d+).*?"estimatedUnitPrice"\s*:\s*(\d+)/);
        if (match) {
          results.push({
            idx: parseInt(match[1]),
            estimatedUnitPrice: parseInt(match[2]),
          });
        }
      }

      // Prices salvaged line-by-line still count as a usable stage output.
      return { prices: results, sawJsonArray: results.length > 0 };
    }

    return { prices: [], sawJsonArray: false };
  }
}

export const aiEstimatePipeline = AiEstimatePipeline.getInstance();
