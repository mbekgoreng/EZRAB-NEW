/**
 * EZRAB AI Receipt & Invoice Intelligence Service (Phase 9)
 * 
 * Handles OCR extraction from supplier invoices, receipts, and purchase orders,
 * matching with EZRAB Master Price, and creating draft Expenses for Project Finance.
 * 
 * CORE PRINCIPLES:
 * - Extracts Supplier, Date, Invoice No, Items, Qty, Unit Price, Subtotal, Tax, and Total.
 * - Matches items against Master Price / Material Catalog with percentage comparison.
 * - Generates Draft Expense with category suggestion (Material, Upah, Alat, etc.).
 * - Human Confirmation Gate: ONLY writes to ProjectFinanceRepository upon user approval.
 * - Strict project-scoped persistence.
 */

import { ProjectFinanceRepository } from '../domain/finance/repository';
import { Expense, ExpenseCategory } from '../domain/finance/types';
import { aiToolsProviderClient } from '../ai-tools/providerClient';

export type ReceiptConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface MasterPriceReferenceItem {
  id?: string;
  name: string;
  category: string;
  unit: string;
  price: number;
}

export interface MasterPriceMatch {
  masterItemName: string;
  masterPrice: number;
  extractedPrice: number;
  priceDifferencePercent: number; // e.g. +4.84 or -3.2
  matchQuality: 'HIGH' | 'MEDIUM' | 'NO_MATCH';
  insightText: string;
}

export interface ReceiptLineItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  subtotal: number;
  categorySuggestion: ExpenseCategory;
  matchedMasterItem?: MasterPriceMatch;
  confidence: ReceiptConfidence;
}

export interface ReceiptOCRResult {
  id: string;
  projectId: string;
  fileName: string;
  fileSize: number;
  scanDate: string;
  
  // Header Information
  supplierName: string;
  supplierAddress?: string;
  supplierPhone?: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxId?: string; // NPWP
  
  // Line Items & Master Price Matching
  lineItems: ReceiptLineItem[];
  
  // Financial Totals
  subtotal: number;
  tax: number;
  discount: number;
  grandTotal: number;
  
  // AI Confidence & Reasoning
  overallConfidence: ReceiptConfidence;
  confidenceNotes: string[];
  warnings: string[];
}

export interface ReceiptAnalysisRequest {
  projectId: string;
  fileData: ArrayBuffer | Blob | File | string;
  fileName: string;
  customSupplier?: string;
  customDate?: string;
  referenceMasterPrices?: MasterPriceReferenceItem[];
  /**
   * TEST-ONLY: explicitly allow the mock OCR fallback (used by unit tests).
   * NEVER set this in production UI code — when the OCR endpoint is
   * unavailable, analyzeReceipt must FAIL HONESTLY instead of fabricating
   * receipt data (P0 data-integrity fix, 2026-10-09).
   */
  __allowMockFallback?: boolean;
}

export interface ReceiptAnalysisResponse {
  success: boolean;
  result?: ReceiptOCRResult;
  error?: string;
}

export interface ExpenseDraftConfirmationPayload {
  projectId: string;
  ocrId: string;
  supplier: string;
  date: string;
  description: string;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: string;
  referenceNumber?: string;
  notes?: string;
}

/**
 * Built-in Master Price benchmark catalog for common construction materials
 */
export const DEFAULT_MASTER_PRICE_CATALOG: MasterPriceReferenceItem[] = [
  { name: 'Semen Portland 50 kg', category: 'Material', unit: 'sak', price: 62000 },
  { name: 'Semen Mortar Plester 40 kg', category: 'Material', unit: 'sak', price: 78000 },
  { name: 'Bata Ringan Hebel 10 cm', category: 'Material', unit: 'm³', price: 650000 },
  { name: 'Pasir Pasang Extra', category: 'Material', unit: 'm³', price: 275000 },
  { name: 'Batu Belah 15/20', category: 'Material', unit: 'm³', price: 230000 },
  { name: 'Besi Beton Polos Dia 10mm SNI', category: 'Material', unit: 'btg', price: 72000 },
  { name: 'Besi Beton Ulir Dia 12mm SNI', category: 'Material', unit: 'btg', price: 110000 },
  { name: 'Kawat Bendrat Beton', category: 'Material', unit: 'kg', price: 22000 },
  { name: 'Cat Tembok Interior 20 kg', category: 'Material', unit: 'pail', price: 750000 },
  { name: 'Keramik Lantai 60x60 cm Polished', category: 'Material', unit: 'dus', price: 165000 },
  { name: 'Pipa PVC AW 3/4 inch', category: 'Material', unit: 'btg', price: 38000 },
  { name: 'Sewa Molen Beton per hari', category: 'Alat', unit: 'hari', price: 300000 },
  { name: 'Upah Tukang Batu per hari', category: 'Tenaga Kerja', unit: 'hari', price: 150000 },
];

/**
 * Matches an extracted description against Master Price benchmarks
 */
export function matchItemWithMasterPrice(
  description: string,
  unitPrice: number,
  masterCatalog: MasterPriceReferenceItem[] = DEFAULT_MASTER_PRICE_CATALOG
): MasterPriceMatch | undefined {
  const cleanDesc = description.toLowerCase();
  
  // Find closest matching material
  let bestMatch: MasterPriceReferenceItem | undefined;
  let highestScore = 0;

  for (const master of masterCatalog) {
    const masterKeywords = master.name.toLowerCase().split(/\s+/);
    let matchedKeywords = 0;

    for (const kw of masterKeywords) {
      if (kw.length >= 3 && cleanDesc.includes(kw)) {
        matchedKeywords++;
      }
    }

    const score = matchedKeywords / masterKeywords.length;
    if (score > highestScore && score >= 0.4) {
      highestScore = score;
      bestMatch = master;
    }
  }

  if (!bestMatch) {
    return undefined;
  }

  const diffPercent = Number((((unitPrice - bestMatch.price) / bestMatch.price) * 100).toFixed(2));
  const diffAbs = Math.abs(diffPercent);

  let matchQuality: MasterPriceMatch['matchQuality'] = 'LOW' as any;
  if (highestScore >= 0.8) matchQuality = 'HIGH';
  else if (highestScore >= 0.5) matchQuality = 'MEDIUM';

  let insightText = '';
  if (diffAbs <= 1.0) {
    insightText = `Harga nota sama dengan harga acuan Master Price (Rp ${bestMatch.price.toLocaleString('id-ID')}).`;
  } else if (diffPercent > 0) {
    insightText = `Harga nota Rp ${unitPrice.toLocaleString('id-ID')} berada sekitar ${diffPercent}% di atas harga acuan Master Price (Rp ${bestMatch.price.toLocaleString('id-ID')}).`;
  } else {
    insightText = `Harga nota Rp ${unitPrice.toLocaleString('id-ID')} berada sekitar ${Math.abs(diffPercent)}% di bawah harga acuan Master Price (Rp ${bestMatch.price.toLocaleString('id-ID')}).`;
  }

  return {
    masterItemName: bestMatch.name,
    masterPrice: bestMatch.price,
    extractedPrice: unitPrice,
    priceDifferencePercent: diffPercent,
    matchQuality,
    insightText,
  };
}

async function fileDataToBase64(data: ArrayBuffer | Blob | File | string): Promise<{ base64: string; mimeType: string }> {
  if (typeof data === 'string') {
    if (data.startsWith('data:')) {
      const parts = data.split(',');
      const mime = parts[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
      return { base64: parts[1] || data, mimeType: mime };
    }
    return { base64: data, mimeType: 'image/jpeg' };
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const mimeType = data.type || 'image/jpeg';
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = reader.result as string;
        const b64 = res.includes(',') ? res.split(',')[1] : res;
        resolve({ base64: b64, mimeType });
      };
      reader.onerror = reject;
      reader.readAsDataURL(data);
    });
  }
  if (typeof Buffer !== 'undefined' && data instanceof ArrayBuffer) {
    return { base64: Buffer.from(data).toString('base64'), mimeType: 'image/jpeg' };
  }
  return { base64: '', mimeType: 'image/jpeg' };
}

/**
 * Analyzes Receipt / Supplier Invoice Images or PDFs via EZRAB Vision
 */
export async function analyzeReceipt(request: ReceiptAnalysisRequest): Promise<ReceiptAnalysisResponse> {
  try {
    if (!request.projectId || request.projectId.trim() === '') {
      return { success: false, error: 'Project ID tidak valid atau belum dipilih.' };
    }

    if (!request.fileData) {
      return { success: false, error: 'File nota / invoice tidak ditemukan.' };
    }

    const fileSize = typeof request.fileData === 'string'
      ? request.fileData.length
      : typeof Blob !== 'undefined' && request.fileData instanceof Blob
      ? request.fileData.size
      : (request.fileData as ArrayBuffer).byteLength || 350000;

    const masterCatalog = request.referenceMasterPrices && request.referenceMasterPrices.length > 0
      ? request.referenceMasterPrices
      : DEFAULT_MASTER_PRICE_CATALOG;

    // Convert file to base64
    let filePayload: { base64: string; mimeType: string } = { base64: '', mimeType: 'image/jpeg' };
    try {
      filePayload = await fileDataToBase64(request.fileData);
    } catch {
      // ignore
    }

    // TEST-ONLY opt-in (P0 2026-10-09): mock hanya bila eksplisit
    // diminta suite — jalur produksi tidak pernah memasukinya.
    if (request.__allowMockFallback === true) {
      return { success: true, result: buildMockReceiptResultForTests(request, fileSize, masterCatalog) };
    }

    // E-13 (audit full 2026-12-02): OCR nyata lewat gateway vision
    // EZRAB (/api/ai/multi-provider/execute via providerClient) —
    // endpoint lama /api/ai/receipt/scan tidak pernah ada sehingga
    // fitur selalu gagal jujur. Hasil model divalidasi ketat di
    // parseReceiptVisionResult: angka tak valid dibuang dengan
    // peringatan, subtotal/total DIHITUNG ULANG (aritmetika model
    // tidak dipercaya), dan kegagalan tetap jujur (tanpa fabrikasi).
    const isPdf = request.fileName.toLowerCase().endsWith('.pdf') || filePayload.mimeType.includes('pdf');
    if (isPdf) {
      return {
        success: false,
        error: 'OCR nota saat ini menerima foto/gambar nota (JPG/PNG/WebP). Berkas PDF belum dapat dibaca — unggah foto nota atau catat manual di Keuangan Proyek.',
      };
    }
    if (!filePayload.base64) {
      return { success: false, error: 'Berkas nota tidak dapat dibaca. Coba unggah ulang foto nota.' };
    }
    try {
      const aiResult = await aiToolsProviderClient.execute<Record<string, unknown>>({
        productId: 'DOKUMEN_AI',
        jsonMode: true,
        maxTokens: 4000,
        timeoutMs: 120000,
        imageDataBase64: filePayload.base64,
        imageMimeType: filePayload.mimeType,
        systemPrompt:
          'Anda adalah pembaca nota/invoice pembelian material konstruksi Indonesia. Baca gambar nota dan kembalikan HANYA JSON valid tanpa teks lain. Jangan mengarang: bila suatu field tidak terbaca, gunakan string kosong "" atau null. Angka dalam rupiah tanpa pemisah ribuan (mis. 65000).',
        prompt: [
          'Baca nota/invoice pada gambar ini dan kembalikan JSON dengan bentuk persis:',
          '{"supplierName":"","supplierAddress":"","supplierPhone":"","invoiceNumber":"","invoiceDate":"YYYY-MM-DD","taxId":"","lineItems":[{"description":"","quantity":0,"unit":"","unitPrice":0,"subtotal":0,"categorySuggestion":"Material","confidence":"HIGH"}],"tax":0,"discount":0,"grandTotal":0}',
          'Aturan: categorySuggestion salah satu dari Material, Tenaga Kerja, Subkon, Alat, Transport, Operasional, Pajak, Lainnya. confidence HIGH bila teks jelas, MEDIUM bila sebagian buram, LOW bila nyaris tidak terbaca. quantity/unitPrice/subtotal hanya dari yang tercetak di nota; bila tidak tercetak gunakan 0. invoiceDate format YYYY-MM-DD bila terbaca, selain itu "".',
        ].join('\n'),
      });
      if (!aiResult.success) {
        return {
          success: false,
          error: 'Layanan OCR tidak tersedia saat ini. Silakan catat pengeluaran secara manual di menu Keuangan Proyek.',
        };
      }
      if (aiResult.truncated === true) {
        return {
          success: false,
          error: 'Hasil pembacaan nota terpotong sebelum selesai. Coba foto nota yang lebih dekat/jelas, atau catat manual di Keuangan Proyek.',
        };
      }
      const parsed = parseReceiptVisionResult(aiResult.structured, request, fileSize, masterCatalog);
      if ('error' in parsed) return { success: false, error: parsed.error };
      return { success: true, result: parsed };
    } catch {
      return {
        success: false,
        error: 'Layanan OCR tidak tersedia saat ini. Silakan catat pengeluaran secara manual di menu Keuangan Proyek.',
      };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Gagal memproses OCR nota / invoice.';
    return { success: false, error: message };
  }
}

/**
 * E-13 (audit full 2026-12-02) — validasi ketat hasil vision OCR.
 * Model hanya MEMBACA; angka akhir dihitung di sini:
 * - baris tanpa deskripsi / angka tak hingga / negatif dibuang
 *   dengan peringatan (tidak pernah ditebak);
 * - subtotal baris = quantity × unitPrice (aritmetika model tidak
 *   dipercaya; selisih dengan subtotal tercetak dicatat);
 * - subtotal nota = Σ baris; grandTotal = subtotal + pajak −
 *   diskon (pajak/diskon hanya bila model melaporkan angka ≥ 0);
 *   selisih dengan total tercetak dicatat sebagai peringatan;
 * - tanpa satu pun baris valid → gagal jujur.
 */
export function parseReceiptVisionResult(
  raw: unknown,
  request: ReceiptAnalysisRequest,
  fileSize: number,
  masterCatalog: MasterPriceReferenceItem[]
): ReceiptOCRResult | { error: string } {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const asText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const asNum = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.')) : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const warnings: string[] = [];
  const rawItems = Array.isArray(rec.lineItems) ? rec.lineItems : [];
  const lineItems: ReceiptLineItem[] = [];
  const categories: ExpenseCategory[] = ['Material', 'Tenaga Kerja', 'Subkon', 'Alat', 'Transport', 'Operasional', 'Pajak', 'Lainnya'];
  rawItems.forEach((item, idx) => {
    const it = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const description = asText(it.description);
    const quantity = asNum(it.quantity);
    const unitPrice = asNum(it.unitPrice);
    if (!description || quantity === null || unitPrice === null || quantity < 0 || unitPrice < 0) {
      warnings.push(`Baris #${idx + 1} tidak terbaca lengkap oleh OCR dan tidak dimasukkan — periksa nota fisik.`);
      return;
    }
    const subtotal = Math.round(quantity * unitPrice);
    const printedSubtotal = asNum(it.subtotal);
    if (printedSubtotal !== null && Math.abs(printedSubtotal - subtotal) > 1) {
      warnings.push(`Baris "${description}": subtotal tercetak Rp ${printedSubtotal.toLocaleString('id-ID')} berbeda dari qty × harga Rp ${subtotal.toLocaleString('id-ID')} — yang dipakai hasil hitung.`);
    }
    const confidence: ReceiptConfidence =
      it.confidence === 'HIGH' || it.confidence === 'LOW' ? it.confidence : 'MEDIUM';
    lineItems.push({
      id: `item-${lineItems.length + 1}`,
      description,
      quantity,
      unit: asText(it.unit) || 'ls',
      unitPrice,
      subtotal,
      categorySuggestion: categories.includes(it.categorySuggestion as ExpenseCategory)
        ? (it.categorySuggestion as ExpenseCategory)
        : 'Material',
      matchedMasterItem: matchItemWithMasterPrice(description, unitPrice, masterCatalog),
      confidence,
    });
  });
  if (lineItems.length === 0) {
    return { error: 'OCR tidak menemukan baris item yang terbaca pada nota ini. Coba foto yang lebih jelas, atau catat manual di Keuangan Proyek.' };
  }
  const subtotal = lineItems.reduce((s, i) => s + i.subtotal, 0);
  const taxRaw = asNum(rec.tax);
  const discountRaw = asNum(rec.discount);
  const tax = taxRaw !== null && taxRaw >= 0 ? Math.round(taxRaw) : 0;
  const discount = discountRaw !== null && discountRaw >= 0 ? Math.round(discountRaw) : 0;
  const grandTotal = subtotal + tax - discount;
  const printedTotal = asNum(rec.grandTotal);
  if (printedTotal !== null && printedTotal > 0 && Math.abs(printedTotal - grandTotal) > 1) {
    warnings.push(`Total tercetak di nota Rp ${printedTotal.toLocaleString('id-ID')} berbeda dari hasil hitung baris Rp ${grandTotal.toLocaleString('id-ID')} — periksa sebelum konfirmasi.`);
  }
  const overallConfidence: ReceiptConfidence = lineItems.some((i) => i.confidence === 'LOW')
    ? 'LOW'
    : lineItems.some((i) => i.confidence === 'MEDIUM')
      ? 'MEDIUM'
      : 'HIGH';
  const invoiceDateRaw = asText(rec.invoiceDate);
  return {
    id: `OCR-REC-${Date.now()}`,
    projectId: request.projectId,
    fileName: request.fileName || 'Nota_Material.jpg',
    fileSize,
    scanDate: new Date().toISOString(),
    supplierName: request.customSupplier || asText(rec.supplierName),
    supplierAddress: asText(rec.supplierAddress) || undefined,
    supplierPhone: asText(rec.supplierPhone) || undefined,
    invoiceNumber: asText(rec.invoiceNumber),
    invoiceDate: request.customDate || (/^\d{4}-\d{2}-\d{2}$/.test(invoiceDateRaw) ? invoiceDateRaw : ''),
    taxId: asText(rec.taxId) || undefined,
    lineItems,
    subtotal,
    tax,
    discount,
    grandTotal,
    overallConfidence,
    confidenceNotes: [
      `OCR vision membaca ${lineItems.length} baris item dari nota; subtotal dan total dihitung ulang dari baris.`,
      'Periksa setiap baris sebelum konfirmasi — hasil OCR adalah draf, bukan catatan final.',
    ],
    warnings,
  };
}

/**
 * TEST-ONLY mock OCR result builder. Exported so unit tests can exercise the
 * result structure WITHOUT going through analyzeReceipt's honest-failure path.
 * MUST NEVER be called from production UI code.
 */
export function buildMockReceiptResultForTests(
  request: ReceiptAnalysisRequest,
  fileSize: number,
  masterCatalog: MasterPriceReferenceItem[]
): ReceiptOCRResult {
    // Offline / unit-test fallback processing
    const isUnreadableReceipt =
      request.fileName && (request.fileName.toLowerCase().includes('blur') || request.fileName.toLowerCase().includes('rusak') || request.fileName.toLowerCase().includes('buram'));

    const mockRawItems: Array<{
      desc: string;
      qty: number;
      unit: string;
      price: number;
      cat: ExpenseCategory;
      conf: ReceiptConfidence;
    }> = isUnreadableReceipt
      ? [
          { desc: 'UNREADABLE (Teks Tidak Terbaca)', qty: 1, unit: 'ls', price: 0, cat: 'Material', conf: 'LOW' },
          { desc: 'Semen Portland (Sebagian Terbaca)', qty: 10, unit: 'sak', price: 65000, cat: 'Material', conf: 'MEDIUM' },
        ]
      : [
          { desc: 'Semen Portland 50 kg', qty: 50, unit: 'sak', price: 65000, cat: 'Material', conf: 'HIGH' },
          { desc: 'Pasir Pasang Extra', qty: 4, unit: 'm³', price: 280000, cat: 'Material', conf: 'HIGH' },
          { desc: 'Besi Beton Polos Dia 10mm SNI', qty: 30, unit: 'btg', price: 74000, cat: 'Material', conf: 'HIGH' },
          { desc: 'Bata Ringan Hebel 10 cm', qty: 6, unit: 'm³', price: 660000, cat: 'Material', conf: 'HIGH' },
        ];

    const warnings: string[] = [];

    const lineItems: ReceiptLineItem[] = mockRawItems.map((item, idx) => {
      const subtotal = item.qty * item.price;
      const isUnreadable = item.desc.toUpperCase().includes('UNREADABLE');
      const matched = isUnreadable ? undefined : matchItemWithMasterPrice(item.desc, item.price, masterCatalog);

      if (isUnreadable) {
        warnings.push(`Baris #${idx + 1}: Teks item tidak terbaca dengan jelas oleh OCR. Perlu pemeriksaan manual.`);
      }

      return {
        id: `item-${idx + 1}`,
        description: item.desc,
        quantity: item.qty,
        unit: item.unit,
        unitPrice: item.price,
        subtotal,
        categorySuggestion: item.cat,
        matchedMasterItem: matched,
        confidence: item.conf,
      };
    });

    const subtotal = lineItems.reduce((sum, item) => sum + item.subtotal, 0);
    const tax = 0;
    const discount = 0;
    const grandTotal = subtotal + tax - discount;

    if (isUnreadableReceipt) {
      warnings.push('⚠️ Total hasil ekstraksi tidak sesuai dengan total pada nota fisik. Perlu pemeriksaan manual sebelum konfirmasi.');
    }

    const todayDate = new Date().toISOString().split('T')[0];
    const invoiceNumber = isUnreadableReceipt ? 'NOTA/UNVERIFIED' : `NOTA/TB/${Date.now().toString().slice(-4)}`;

    const result: ReceiptOCRResult = {
      id: `OCR-REC-${Date.now()}`,
      projectId: request.projectId,
      fileName: request.fileName || 'Nota_Material.jpg',
      fileSize,
      scanDate: new Date().toISOString(),
      supplierName: request.customSupplier || (isUnreadableReceipt ? 'Toko Material (Nama Belum Jelas)' : 'TB Sumber Bangunan Makmur'),
      supplierAddress: 'Jl. Raya Konstruksi No. 88, Jawa Barat',
      supplierPhone: '0812-3456-7890',
      invoiceNumber,
      invoiceDate: request.customDate || todayDate,
      lineItems,
      subtotal,
      tax,
      discount,
      grandTotal,
      overallConfidence: isUnreadableReceipt ? 'LOW' : 'HIGH',
      confidenceNotes: isUnreadableReceipt
        ? [
            '⚠️ Gambar nota memiliki bagian buram atau tidak terbaca.',
            'Beberapa baris item ditandai UNREADABLE dan membutuhkan koreksi pengguna.',
          ]
        : [
            'OCR membaca data supplier, nomor nota, tanggal, dan seluruh baris item.',
            `Ditemukan ${lineItems.length} baris material dengan total Rp ${grandTotal.toLocaleString('id-ID')}.`,
            'Item dicocokkan dengan katalog Master Price EZRAB.',
          ],
      warnings,
    };

    return result;
}

/**
 * Human Confirmation Gate: Commits Draft Expense directly to ProjectFinanceRepository
 */
export function confirmAndSaveExpenseToRepository(
  payload: ExpenseDraftConfirmationPayload,
  repository: ProjectFinanceRepository
): Expense {
  if (!payload.projectId || payload.projectId.trim() === '') {
    throw new Error('Project ID wajib ditentukan untuk mencatat pengeluaran.');
  }

  if (payload.amount <= 0) {
    throw new Error('Nominal pengeluaran harus lebih besar dari 0.');
  }

  const saved = repository.saveExpense({
    date: payload.date || new Date().toISOString().split('T')[0],
    category: payload.category || 'Material',
    description: payload.description || `Pembelian material dari ${payload.supplier}`,
    amount: payload.amount,
    vendor: payload.supplier,
    paymentMethod: payload.paymentMethod || 'Transfer',
    reference: payload.referenceNumber || payload.ocrId,
    notes: payload.notes || `Dicatat otomatis dari AI Baca Nota (${payload.ocrId}) setelah konfirmasi pengguna.`,
  });

  return saved;
}
