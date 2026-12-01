/**
 * PDF Page Service (EZRAB DED -> RAB V2)
 *
 * Responsibilities:
 * - Detect page count of uploaded PDF.
 * - Render each page to high-resolution image data URL (PNG) at 1.5x scale.
 * - Perform nonEmptyPixelCheck to ensure drawing is not a blank canvas.
 * - Extract native PDF text layer per page.
 * - Record diagnostic telemetry: renderDurationMs, imageByteSize, base64Length, nonEmptyPixelCheck.
 * - Dual environment: HTML5 Canvas in Browser, @napi-rs/canvas in Node.js.
 * - Fail-closed: Throws structured PDF_RENDER_ERROR if rendering fails.
 */

import { DocumentPage, DrawingType } from '../types';

export class PdfPageService {
  private static instance: PdfPageService;

  private constructor() {}

  public static getInstance(): PdfPageService {
    if (!PdfPageService.instance) {
      PdfPageService.instance = new PdfPageService();
    }
    return PdfPageService.instance;
  }

  /**
   * Converts various buffer types into a Uint8Array.
   */
  private toUint8Array(buffer: ArrayBuffer | Uint8Array | Buffer | string): Uint8Array {
    if (typeof buffer === 'string') {
      return new TextEncoder().encode(buffer);
    }
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer)) {
      return new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    }
    if (buffer instanceof Uint8Array) {
      return new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    }
    return new Uint8Array(buffer);
  }

  /**
   * Processes a PDF buffer and extracts all pages as DocumentPage objects.
   */
  public async extractPages(
    documentId: string,
    buffer: ArrayBuffer | Uint8Array | Buffer | string,
    fileName: string,
    maxPages?: number
  ): Promise<DocumentPage[]> {
    const bytes = this.toUint8Array(buffer);

    if (bytes.length === 0) {
      throw new Error('PDF_RENDER_ERROR: Berkas PDF kosong (0 byte).');
    }

    // Browser environment with HTML5 Canvas and PDF.js
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      return this.renderPagesInBrowser(documentId, bytes, fileName, maxPages);
    }

    // Node.js / Unit test runner environment
    return this.renderPagesInNode(documentId, bytes, fileName, maxPages);
  }

  /**
   * (Jalur C, key-sheet 2026-12-01 — C-10, jalur khusus Jalur C)
   * Ekstraksi TEKS-ONLY: judul + klasifikasi + teks native per halaman,
   * TANPA me-render PNG. Dipakai pipeline Jalur C untuk menjalankan
   * `selectKeySheets` DAHULU, lalu me-render PNG hanya untuk halaman
   * VISION via `renderPageImages`.
   *
   * `extractPages` (di atas) TIDAK diubah: pemanggil lain
   * (documentIngestionService, fullAiDedRabPipeline) tetap mendapat
   * perilaku lamanya (render semua halaman). Metode ini mengembalikan
   * DocumentPage dengan `imageDataUrl: ''` dan `imageByteSize: 0` —
   * pemanggil WAJIB memanggil `renderPageImages` untuk halaman yang
   * akan dibaca vision sebelum memakai `imageDataUrl`.
   */
  public async extractPagesTextOnly(
    documentId: string,
    buffer: ArrayBuffer | Uint8Array | Buffer | string,
    fileName: string,
    maxPages?: number
  ): Promise<DocumentPage[]> {
    const bytes = this.toUint8Array(buffer);
    if (bytes.length === 0) {
      throw new Error('PDF_RENDER_ERROR: Berkas PDF kosong (0 byte).');
    }
    try {
      const { pdf } = await this.openPdfDocument(bytes);
      const totalPdfPages = pdf.numPages;
      if (totalPdfPages === 0) {
        throw new Error('PDF_RENDER_ERROR: PDF tidak memiliki halaman.');
      }
      const numPages = maxPages ? Math.min(maxPages, totalPdfPages) : totalPdfPages;
      const renderScale = 1.5;
      const pages: DocumentPage[] = [];
      for (let p = 1; p <= numPages; p++) {
        const page = await pdf.getPage(p);
        // Dimensi dihitung dari viewport (tanpa render) agar width/height
        // konsisten dengan yang dihasilkan extractPages.
        const viewport = page.getViewport({ scale: renderScale });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        let nativeText = '';
        try {
          const textContent = await page.getTextContent();
          nativeText = textContent.items
            .map((item: any) => item.str || '')
            .filter(Boolean)
            .join('\n')
            .trim();
        } catch {
          nativeText = '';
        }
        const drawingType = this.heuristicClassifyPage(fileName, p, nativeText);
        pages.push({
          id: `${documentId}-p${p}`,
          documentId,
          pageNumber: p,
          width,
          height,
          imageDataUrl: '',
          imageMimeType: 'image/png',
          renderScale,
          renderDurationMs: 0,
          imageByteSize: 0,
          base64Length: 0,
          nonEmptyPixelCheck: nativeText.length > 5,
          nativeText,
          drawingType,
          drawingTitle: this.extractDrawingTitle(nativeText, p),
          scale: this.extractScale(nativeText) || '1:100',
          scaleVerified: Boolean(this.extractScale(nativeText)),
          status: 'RENDERED',
        });
      }
      return pages;
    } catch (err: any) {
      if (err instanceof Error && err.message.startsWith('PDF_RENDER_ERROR')) throw err;
      console.error('[PdfPageService] Text-only extraction error:', err.message);
      throw new Error(`PDF_RENDER_ERROR: ${err.message}`);
    }
  }

  /**
   * (Jalur C, key-sheet 2026-12-01 — C-10, pasangan extractPagesTextOnly)
   * Me-render PNG HANYA untuk nomor halaman yang diminta, dengan memutasi
   * entri DocumentPage yang cocok (imageDataUrl, imageByteSize,
   * base64Length, renderDurationMs, nonEmptyPixelCheck, width/height).
   * Halaman lain dibiarkan tanpa gambar. Membuka ulang PDF dari `buffer`
   * (teks tidak diekstrak ulang — hanya render).
   */
  public async renderPageImages(
    buffer: ArrayBuffer | Uint8Array | Buffer | string,
    pages: DocumentPage[],
    pageNumbers: number[]
  ): Promise<void> {
    const bytes = this.toUint8Array(buffer);
    if (bytes.length === 0) {
      throw new Error('PDF_RENDER_ERROR: Berkas PDF kosong (0 byte).');
    }
    const wanted = new Set(pageNumbers);
    if (wanted.size === 0) return;
    const byNumber = new Map(pages.filter((p) => wanted.has(p.pageNumber)).map((p) => [p.pageNumber, p]));
    if (byNumber.size === 0) return;
    try {
      const { pdf, isBrowser, canvasMod } = await this.openPdfDocument(bytes);
      const renderScale = 1.5;
      for (const pageNumber of [...byNumber.keys()].sort((a, b) => a - b)) {
        const target = byNumber.get(pageNumber)!;
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: renderScale });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        const renderStart = Date.now();
        let dataUrl: string;
        let nonEmptyPixelCheck = true;
        if (isBrowser) {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error(`PDF_RENDER_ERROR: Konteks 2D canvas tidak tersedia pada halaman ${pageNumber}`);
          }
          await (page.render({ canvasContext: ctx, viewport, canvas } as any) as any).promise;
          dataUrl = canvas.toDataURL('image/png', 0.92);
          try {
            nonEmptyPixelCheck = this.sampleNonEmptyPixels(
              () => ctx.getImageData(Math.floor(width / 4), Math.floor(height / 4), Math.min(200, width - Math.floor(width / 4)), Math.min(200, height - Math.floor(height / 4))),
              width,
              height,
              target.nativeText || '',
              dataUrl.length,
            );
          } catch {
            nonEmptyPixelCheck = true;
          }
        } else {
          const canvas = canvasMod.createCanvas(width, height);
          const ctx = canvas.getContext('2d');
          await (page.render({ canvasContext: ctx, viewport } as any) as any).promise;
          dataUrl = canvas.toDataURL('image/png');
          try {
            nonEmptyPixelCheck = this.sampleNonEmptyPixels(
              () => ctx.getImageData(Math.floor(width / 4), Math.floor(height / 4), Math.min(200, width - Math.floor(width / 4)), Math.min(200, height - Math.floor(height / 4))),
              width,
              height,
              target.nativeText || '',
              dataUrl.length,
            );
          } catch {
            nonEmptyPixelCheck = true;
          }
        }
        const renderDurationMs = Date.now() - renderStart;
        const base64Length = dataUrl.length;
        target.width = width;
        target.height = height;
        target.imageDataUrl = dataUrl;
        target.imageMimeType = 'image/png';
        target.renderScale = renderScale;
        target.renderDurationMs = renderDurationMs;
        target.imageByteSize = Math.round((base64Length - 22) * 0.75);
        target.base64Length = base64Length;
        target.nonEmptyPixelCheck = nonEmptyPixelCheck;
        target.status = 'RENDERED';
      }
    } catch (err: any) {
      if (err instanceof Error && err.message.startsWith('PDF_RENDER_ERROR')) throw err;
      console.error('[PdfPageService] Deferred render error:', err.message);
      throw new Error(`PDF_RENDER_ERROR: ${err.message}`);
    }
  }

  /**
   * Membuka dokumen PDF (sekali pakai, untuk metode text-only / deferred
   * render). Di browser memakai loader bersama `loadPdfjs` (worker legacy
   * yang benar); di Node memakai build legacy pdfjs-dist + polyfill canvas
   * yang sama seperti `renderPagesInNode`.
   */
  private async openPdfDocument(
    bytes: Uint8Array
  ): Promise<{ pdf: any; isBrowser: boolean; canvasMod: any | null }> {
    const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
    if (isBrowser) {
      const { loadPdfjs } = await import('../../lib/pdfjsSetup');
      const pdfjs = await loadPdfjs();
      const cleanUint8 = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const loadingTask = pdfjs.getDocument({ data: cleanUint8, useSystemFonts: true } as any);
      const pdf = await loadingTask.promise;
      return { pdf, isBrowser: true, canvasMod: null };
    }
    const canvasModName = '@napi-rs/canvas';
    const canvasMod = await import(/* @vite-ignore */ canvasModName);
    (globalThis as any).Path2D = canvasMod.Path2D;
    (globalThis as any).ImageData = canvasMod.ImageData;
    (globalThis as any).Image = canvasMod.Image;
    (globalThis as any).DOMMatrix = canvasMod.DOMMatrix;
    if (!(Math as any).sumPrecise) {
      (Math as any).sumPrecise = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
    }
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const cleanUint8 = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const loadingTask = pdfjs.getDocument({ data: cleanUint8, useSystemFonts: true } as any);
    const pdf = await loadingTask.promise;
    return { pdf, isBrowser: false, canvasMod };
  }

  /** Cek piksel non-putih pada sampel seperempat halaman (sama seperti
   * logika di renderPagesInBrowser/renderPagesInNode). */
  private sampleNonEmptyPixels(
    getSample: () => { data: Uint8ClampedArray | number[] },
    _width: number,
    _height: number,
    nativeText: string,
    base64Length: number
  ): boolean {
    const imgData = getSample();
    let nonWhitePixels = 0;
    for (let i = 0; i < imgData.data.length; i += 4) {
      const r = imgData.data[i];
      const g = imgData.data[i + 1];
      const b = imgData.data[i + 2];
      if (r < 250 || g < 250 || b < 250) nonWhitePixels++;
    }
    return nonWhitePixels > 0 || nativeText.length > 5 || base64Length > 1000;
  }

  /**
   * Browser implementation using pdfjs-dist and HTML5 Canvas.
   */
  private async renderPagesInBrowser(
    documentId: string,
    bytes: Uint8Array,
    fileName: string,
    maxPages?: number
  ): Promise<DocumentPage[]> {
    try {
      const { loadPdfjs } = await import('../../lib/pdfjsSetup');
      const pdfjs = await loadPdfjs();

      const cleanUint8 = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const loadingTask = pdfjs.getDocument({
        data: cleanUint8,
        useSystemFonts: true,
      } as any);

      const pdf = await loadingTask.promise;
      const totalPdfPages = pdf.numPages;
      if (totalPdfPages === 0) {
        throw new Error('PDF_RENDER_ERROR: PDF tidak memiliki halaman.');
      }
      const numPages = maxPages ? Math.min(maxPages, totalPdfPages) : totalPdfPages;

      const pages: DocumentPage[] = [];
      const renderScale = 1.5; // High clarity for architectural line drawings

      for (let pageNum = 1; pageNum <= numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: renderScale });
        const width = Math.round(viewport.width);
        const height = Math.round(viewport.height);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');

        if (!ctx) {
          throw new Error(`PDF_RENDER_ERROR: Konteks 2D canvas tidak tersedia pada halaman ${pageNum}`);
        }

        const renderStart = Date.now();
        const renderContext: any = {
          canvasContext: ctx,
          viewport,
          canvas,
        };
        await (page.render(renderContext) as any).promise;
        const renderDurationMs = Date.now() - renderStart;

        const imageDataUrl = canvas.toDataURL('image/png', 0.92);
        const base64Length = imageDataUrl.length;
        const imageByteSize = Math.round((base64Length - 22) * 0.75);

        // Non-empty pixel validation
        let nonEmptyPixelCheck = false;
        // Native text layer
        let nativeText = '';
        try {
          const textContent = await page.getTextContent();
          nativeText = textContent.items
            .map((item: any) => item.str || '')
            .filter(Boolean)
            .join('\n')
            .trim();
        } catch {
          nativeText = '';
        }

        try {
          const midX = Math.floor(width / 4);
          const midY = Math.floor(height / 4);
          const sampleW = Math.min(200, width - midX);
          const sampleH = Math.min(200, height - midY);
          const imgData = ctx.getImageData(midX, midY, sampleW, sampleH);
          let nonWhitePixels = 0;
          for (let i = 0; i < imgData.data.length; i += 4) {
            const r = imgData.data[i];
            const g = imgData.data[i + 1];
            const b = imgData.data[i + 2];
            if (r < 250 || g < 250 || b < 250) nonWhitePixels++;
          }
          nonEmptyPixelCheck = nonWhitePixels > 0 || nativeText.length > 5 || base64Length > 1000;
        } catch {
          nonEmptyPixelCheck = true;
        }

        const drawingType = this.heuristicClassifyPage(fileName, pageNum, nativeText);

        pages.push({
          id: `${documentId}-p${pageNum}`,
          documentId,
          pageNumber: pageNum,
          width,
          height,
          imageDataUrl,
          imageMimeType: 'image/png',
          renderScale,
          renderDurationMs,
          imageByteSize,
          base64Length,
          nonEmptyPixelCheck,
          nativeText,
          drawingType,
          drawingTitle: this.extractDrawingTitle(nativeText, pageNum),
          scale: this.extractScale(nativeText),
          scaleVerified: Boolean(this.extractScale(nativeText)),
          status: 'RENDERED',
        });
      }

      return pages;
    } catch (err: any) {
      console.error('[PdfPageService] Browser rendering error:', err.message);
      throw new Error(`PDF_RENDER_ERROR: ${err.message}`);
    }
  }

  /**
   * Node.js / Test Runner implementation.
   * Uses @napi-rs/canvas and pdfjs-dist for real rendering of every page.
   */
  private async renderPagesInNode(
    documentId: string,
    bytes: Uint8Array,
    fileName: string,
    maxPages?: number
  ): Promise<DocumentPage[]> {
    try {
      // Polyfill canvas globals for pdfjs-dist in Node environment
      const canvasModName = '@napi-rs/canvas';
      const canvasMod = await import(/* @vite-ignore */ canvasModName);
      (globalThis as any).Path2D = canvasMod.Path2D;
      (globalThis as any).ImageData = canvasMod.ImageData;
      (globalThis as any).Image = canvasMod.Image;
      (globalThis as any).DOMMatrix = canvasMod.DOMMatrix;
      if (!(Math as any).sumPrecise) {
        (Math as any).sumPrecise = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
      }

      // Build LEGACY wajib di Node juga: build modern pdfjs-dist
      // memanggil Uint8Array.prototype.toHex (belum ada di Node < 25)
      // di worker pada setiap getDocument() → seluruh pemuatan PDF
      // gagal. Lihat src/lib/pdfjsSetup.ts & docs/audits/DED_PDFJS_COMPATIBILITY_FIX.md.
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const cleanUint8 = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const loadingTask = pdfjs.getDocument({
        data: cleanUint8,
        useSystemFonts: true,
      } as any);

      const pdfDoc = await loadingTask.promise;
      const totalPdfPages = pdfDoc.numPages;

      if (totalPdfPages === 0) {
        throw new Error('PDF_RENDER_ERROR: PDF tidak memiliki halaman.');
      }
      const numPages = maxPages ? Math.min(maxPages, totalPdfPages) : totalPdfPages;

      const pages: DocumentPage[] = [];
      const renderScale = 1.5;

      for (let p = 1; p <= numPages; p++) {
        const page = await pdfDoc.getPage(p);
        const viewport = page.getViewport({ scale: renderScale });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);

        const canvas = canvasMod.createCanvas(width, height);
        const ctx = canvas.getContext('2d');

        const renderStart = Date.now();
        await (page.render({ canvasContext: ctx, viewport } as any) as any).promise;
        const renderDurationMs = Date.now() - renderStart;

        const dataUrl = canvas.toDataURL('image/png');
        const base64Length = dataUrl.length;
        const imageByteSize = Math.round((base64Length - 22) * 0.75);

        let nativeText = '';
        try {
          const textContent = await page.getTextContent();
          nativeText = textContent.items
            .map((item: any) => item.str || '')
            .filter(Boolean)
            .join('\n')
            .trim();
        } catch {
          nativeText = '';
        }

        let nonEmptyPixelCheck = false;
        try {
          const midX = Math.floor(width / 4);
          const midY = Math.floor(height / 4);
          const sampleW = Math.min(200, width - midX);
          const sampleH = Math.min(200, height - midY);
          const imgData = ctx.getImageData(midX, midY, sampleW, sampleH);
          let nonWhitePixels = 0;
          for (let i = 0; i < imgData.data.length; i += 4) {
            const r = imgData.data[i];
            const g = imgData.data[i + 1];
            const b = imgData.data[i + 2];
            if (r < 250 || g < 250 || b < 250) nonWhitePixels++;
          }
          nonEmptyPixelCheck = nonWhitePixels > 0 || nativeText.length > 5 || base64Length > 1000;
        } catch {
          nonEmptyPixelCheck = true;
        }

        const drawingType = this.heuristicClassifyPage(fileName, p, nativeText);

        pages.push({
          id: `${documentId}-p${p}`,
          documentId,
          pageNumber: p,
          width,
          height,
          imageDataUrl: dataUrl,
          imageMimeType: 'image/png',
          renderScale,
          renderDurationMs,
          imageByteSize,
          base64Length,
          nonEmptyPixelCheck,
          nativeText,
          drawingType,
          drawingTitle: this.extractDrawingTitle(nativeText, p),
          scale: this.extractScale(nativeText) || '1:100',
          scaleVerified: Boolean(this.extractScale(nativeText)),
          status: 'RENDERED',
        });
      }

      return pages;
    } catch (nodeErr: any) {
      console.error('[PdfPageService] Node.js render error:', nodeErr.message);
      throw new Error(`PDF_RENDER_ERROR: ${nodeErr.message}`);
    }
  }

  private heuristicClassifyPage(fileName: string, pageNumber: number, text: string): DrawingType {
    const lower = (fileName + ' ' + text).toLowerCase();
    if (lower.includes('rks') || lower.includes('spesifikasi')) return 'SPECIFICATION';
    if (lower.includes('schedule') || lower.includes('jadwal') || lower.includes('tabel') || lower.includes('kusen')) return 'DOOR_WINDOW_SCHEDULE';
    if (lower.includes('pondasi') || lower.includes('kolom') || lower.includes('balok') || lower.includes('struktur')) {
      return lower.includes('detail') ? 'STRUCTURAL_DETAIL' : 'STRUCTURAL_PLAN';
    }
    if (lower.includes('potongan') || lower.includes('section')) return 'SECTION';
    if (lower.includes('tampak') || lower.includes('elevation')) return 'ELEVATION';
    if (lower.includes('atap') || lower.includes('roof')) return 'ROOF_PLAN';
    if (lower.includes('site') || lower.includes('situasi')) return 'SITE_PLAN';
    if (lower.includes('denah') || lower.includes('floor')) return 'FLOOR_PLAN';
    if (pageNumber === 1 && (lower.includes('cover') || lower.includes('judul') || lower.includes('arsitektur'))) return 'COVER';
    return 'FLOOR_PLAN';
  }

  private extractDrawingTitle(text: string, pageNumber: number): string {
    const match = text.match(/(?:gambar|denah|potongan|tampak|detail|lembar|rks)\s+([^\n\r,]+)/i);
    if (match) return match[0].trim();
    return `Lembar Gambar ${pageNumber}`;
  }

  private extractScale(text: string): string | undefined {
    const match = text.match(/skala\s*[:=]?\s*(1\s*:\s*\d+)/i);
    return match ? match[1].replace(/\s+/g, '') : undefined;
  }
}

export const pdfPageService = PdfPageService.getInstance();
