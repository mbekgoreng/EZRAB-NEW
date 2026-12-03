/**
 * Pemetaan event progres service DED standar → tampilan progres
 * (perbaikan item 2, 2026-12-04, cacat live Push #25).
 *
 * Cacat lama: cabang ANALYZE di view membuang event service (yang sudah
 * membawa hitungan kelompok halaman hidup) dan menggantinya dengan teks
 * tetap + percent tetap 55%, sehingga layar statis ±23 menit selama
 * pass-pass Mendalam berjalan; event VISION jatuh senyap tanpa cabang.
 *
 * Fungsi murni ini memetakan SATU event service ke percent layar +
 * statusLine + penanda tahap:
 * - percent = base + span × (e.percent/100) untuk SEMUA tahap yang
 *   dikenal (PARSE 10 → 0,1; VISION 20 → 0,2; PICK_MODE 30 → 0,3;
 *   ANALYZE 50–75 bergerak mengikuti daun pass yang selesai).
 * - statusLine ANALYZE/VISION = e.message apa adanya (pesan hidup dari
 *   service: nama pass, hitungan kelompok, deklarasi belahan, item
 *   terkumpul), diawali nama file HANYA bila run multi-file.
 * - statusLine PARSE/PICK_MODE tetap e.message (perilaku lama).
 * - Tahap tak dikenal → null (view mengabaikannya, seperti sebelumnya).
 *
 * Modul terpisah dari view.tsx agar dapat diuji sebagai fungsi murni
 * tanpa mengimpor graf React/CSS view (lihat dedPassSplitRescue.test.ts).
 */
import type { DedAiProgressEvent } from './types';

export interface DedServiceProgressMapping {
  percent: number;
  statusLine: string;
  marks: Array<{ key: string; status: 'active' | 'done' }>;
}

export function mapDedServiceProgress(
  e: Pick<DedAiProgressEvent, 'stage' | 'percent' | 'message'>,
  ctx: { fileIndex: number; fileCount: number; fileName: string },
): DedServiceProgressMapping | null {
  const fileCount = Math.max(1, ctx.fileCount);
  const base = (ctx.fileIndex / fileCount) * 100;
  const span = 100 / fileCount;
  const clampedPercent = Math.min(100, Math.max(0, e.percent));
  const percent = base + span * (clampedPercent / 100);
  const liveStatusLine =
    fileCount > 1 ? `${ctx.fileName}: ${e.message}` : e.message;

  switch (e.stage) {
    case 'PARSE':
      return {
        percent,
        statusLine: e.message,
        marks: [{ key: 'reading', status: 'active' }],
      };
    case 'VISION':
      return {
        percent,
        statusLine: liveStatusLine,
        marks: [
          { key: 'reading', status: 'done' },
          { key: 'extract', status: 'active' },
        ],
      };
    case 'PICK_MODE':
      return {
        percent,
        statusLine: e.message,
        marks: [
          { key: 'reading', status: 'done' },
          { key: 'extract', status: 'done' },
          { key: 'identify', status: 'active' },
        ],
      };
    case 'ANALYZE':
      return {
        percent,
        statusLine: liveStatusLine,
        marks: [{ key: 'identify', status: 'active' }],
      };
    default:
      return null;
  }
}
