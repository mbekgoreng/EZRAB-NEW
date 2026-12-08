/**
 * wizardNoScroll.test.ts — pin wizard Proyek Baru TANPA SCROLL
 * (perintah owner 2026-12-08: "tampilan ini buat tanpa ada scroll").
 *
 * Bukti perilaku/geometri hidup di harness headless
 * (~/workspace/your_files/EZRAB-WIZARDNOSROLL-2026-12-08/harness/
 * probe.mjs — 66/66: scrollHeight <= clientHeight kartu & dokumen
 * di 1920x1080, 1366x768, 390x844; semua field + 2 tombol utuh di
 * viewport; validasi nama kosong; langkah 2 tanpa scroll). Suite
 * ini mengunci mekanisme CSS/struktur yang menghasilkan geometri
 * itu agar tidak diam-diam kembali longgar.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const readSrc = (rel: string) => readFileSync(join(here, '..', rel), 'utf8');

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${detail}`); }
};

const modal = readSrc('components/projects/CreateProjectModal.tsx');
const css = readSrc('styles/workspace-mobile-fixes.css');

console.log('== A — Kartu tanpa scroll internal ==');
{
  check('A.1 kartu overflowY hidden (bukan auto)', modal.includes("overflowY: 'hidden'") && !modal.includes("overflowY: 'auto'"));
  check('A.2 kartu flex kolom + body flex-1 minHeight 0',
    modal.includes("display: 'flex'") && modal.includes("flexDirection: 'column'") &&
    modal.includes("flex: '1 1 auto', minHeight: 0"));
  check('A.3 maxHeight kartu mengikuti dvh dikurangi veil 24px + banner',
    modal.includes("maxHeight: 'calc(100dvh - 24px - var(--ez-failsafe-banner-h, 0px))'"));
  check('A.4 veil overscroll contain (roda tidak menggulir halaman belakang)',
    modal.includes("overscrollBehavior: 'contain'"));
  check('A.5 body terkunci selama modal terbuka + dipulihkan saat tutup',
    modal.includes("document.body.style.overflow = 'hidden'") &&
    modal.includes('document.body.style.overflow = previousBodyOverflow'));
}

console.log('== B — Kerapatan langkah 1 (semua field tetap) ==');
{
  check('B.1 kesepuluh field langkah 1 hadir (nama..catatan)',
    ['cpm-name', 'cpm-type', 'cpm-location', 'cpm-area', 'cpm-land', 'cpm-floors', 'cpm-start', 'cpm-client', 'cpm-budget', 'cpm-notes']
      .every((id) => modal.includes(`id="${id}"`)));
  check('B.2 label "(opsional)" + penanda wajib tetap',
    modal.includes('optionalSuffix') && modal.includes("<span style={{ color: '#DC2626' }}>*</span>"));
  check('B.3 form rapat: gap 8px + grid 8px 10px + kelas form untuk media pendek',
    modal.includes('className="ez-create-modal-form"') &&
    modal.includes("gap: '8px'") && modal.includes("gap: '8px 10px'"));
  check('B.4 input rapat 6px 10px / 12.5px, label 11.5px margin 3px',
    modal.includes("padding: '6px 10px'") && modal.includes("fontSize: '12.5px'") &&
    modal.includes("fontSize: '11.5px'") && modal.includes("marginBottom: '3px'"));
  check('B.5 catatan 1 baris + kelas notes (tinggi diatur CSS per viewport)',
    modal.includes('className="ez-create-modal-notes"') && modal.includes('rows={1}'));
  check('B.6 dua tombol aksi tetap (Lewati + Lanjut submit)',
    modal.includes('onClick={createManualProject}') && modal.includes('data-tutorial="proyek-form-next"'));
}

console.log('== C — HP & layar pendek (CSS) ==');
{
  check('C.1 HP grid tetap 2 kolom (bukan 1 kolom bertumpuk)',
    css.includes('.ez-create-modal-grid { grid-template-columns: 1fr 1fr !important;'));
  check('C.2 HP label 11px (tidak di bawah 11px) + isian 16px anti-zoom',
    css.includes('.ez-create-modal-card label { font-size: 11px !important; }') &&
    css.includes('font-size: 16px !important; padding: 6px 8px !important;'));
  check('C.3 HP aksi utama di atas (submit order -1) + target sentuh 42px',
    css.includes('.ez-create-modal-actions > button[type="submit"] { order: -1; }') &&
    css.includes('min-height: 42px'));
  check('C.4 HP kartu metode 2 kolom rapat',
    css.includes('.ez-create-modal-methods { grid-template-columns: 1fr 1fr !important;'));
  check('C.5 layar pendek <=600px memadatkan jarak (bukan scroll internal)',
    css.includes('@media (max-height: 600px)') && css.includes('.ez-create-modal-form { gap: 6px !important; }'));
  check('C.6 layar sangat pendek <=480px memadatkan lagi, label tetap >=11px',
    css.includes('@media (max-height: 480px)') &&
    !/ez-create-modal[^}]*font-size:\s*(?:[0-9]|10)px/.test(css));
}

console.log('== D — Langkah 2 perilaku utuh, kerapatan sama ==');
{
  check('D.1 lima kartu metode tetap + routing tidak berubah',
    modal.includes('onClick={createManualProject}') &&
    modal.includes('onClick={handleVolumeCalcPathway}') &&
    modal.includes('onClick={handleTemplatePathway}') &&
    modal.includes('onClick={handleDedAiPathway}') &&
    modal.includes("onClick={() => setActiveStep('magic_ai')}"));
  check('D.2 kartu metode rapat (padding 12px, grid gap 10px)',
    modal.includes("gap: '10px'") && (modal.match(/padding: '12px',/g) ?? []).length >= 5);
  check('D.3 validasi nama kosong tetap menggerbangi Lanjut',
    modal.includes('if (validateStep1()) setActiveStep(\'select\');'));
}

console.log(`\nwizardNoScroll: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
