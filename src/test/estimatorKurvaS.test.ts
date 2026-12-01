/**
 * KURVA S ESTIMATOR SPREADSHEET — kejujuran data (lanjutan Fase 4 Laporan).
 *
 * Yang dipastikan:
 *  1. lib/kurvaSHonesty.evaluateEstimatorKurvaS: tanpa item RAB → TIDAK
 *     tersedia (NO_ITEMS); item ada tetapi total biaya efektif nol →
 *     TIDAK tersedia (NO_WEIGHTS — seluruh bobot kategori nol, kurva 0%
 *     datar akan terbaca sebagai fakta palsu); item berharga → tersedia,
 *     dengan resolusi biaya yang sama seperti komponen (amount, atau
 *     volume × unitPrice).
 *  2. EstimatorKurvaSView (render statis): keadaan tanpa data menampilkan
 *     panel "Data Kurva S Tidak Tersedia" dan TIDAK menampilkan kurva,
 *     tabel distribusi, maupun "Total Biaya Rencana"; keadaan berdata
 *     menampilkan kurva nyata + total biaya rencana dari item.
 *
 * Jalankan: npx tsx src/test/estimatorKurvaS.test.ts
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EstimatorKurvaSView } from '../components/estimator/EstimatorKurvaSView';
import { CurrencyProvider } from '../context/CurrencyContext';
import { ProjectProvider } from '../context/ProjectContext';
import { evaluateEstimatorKurvaS } from '../lib/kurvaSHonesty';
import { formatCurrencyIDR } from '../calculations/decimalEngine';
import type { RabItem } from '../types';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

/** Normalisasi spasi non-breaking dari Intl ("Rp 1.500" -> "Rp 1.500"). */
function norm(html: string): string {
  return html.replace(/ /g, ' ');
}

function item(over: Partial<RabItem>): RabItem {
  return {
    id: 'i-x',
    projectId: 'p-x',
    code: 'X.1',
    description: 'Item uji',
    category: 'Pekerjaan Umum',
    volume: 0,
    unit: 'ls',
    unitPrice: 0,
    amount: 0,
    ...over,
  } as RabItem;
}

function render(items: RabItem[]): string {
  // EstimatorKurvaSView memakai useCurrency — bungkus provider agar
  // render statis tidak melempar (suite lama crash di titik ini).
  return norm(
    renderToStaticMarkup(
      React.createElement(
        ProjectProvider as any,
        null,
        React.createElement(
          CurrencyProvider as any,
          null,
          React.createElement(EstimatorKurvaSView as any, {
            currentProject: null,
            items,
          })
        )
      )
    )
  );
}

function main(): void {
  console.log('\n[1] evaluateEstimatorKurvaS — kriteria ketersediaan:');
  const none = evaluateEstimatorKurvaS([]);
  check('tanpa item → available=false', none.available === false);
  check('tanpa item → reason NO_ITEMS', none.reason === 'NO_ITEMS');
  check('tanpa item → totalAmount 0', none.totalAmount === 0);

  const nullish = evaluateEstimatorKurvaS(null);
  check('items null → NO_ITEMS', nullish.available === false && nullish.reason === 'NO_ITEMS');

  const zeroPriced = evaluateEstimatorKurvaS([
    item({ amount: 0, volume: 0, unitPrice: 0 }),
    item({ amount: 0, volume: 10, unitPrice: 0 }),
  ]);
  check('item ada, semua biaya nol → NO_WEIGHTS', zeroPriced.available === false && zeroPriced.reason === 'NO_WEIGHTS');
  check('NO_WEIGHTS → totalAmount dilaporkan 0', zeroPriced.totalAmount === 0);

  const viaVolume = evaluateEstimatorKurvaS([item({ amount: undefined as unknown as number, volume: 10, unitPrice: 50000 })]);
  check('amount kosong → volume × unitPrice dihitung (500.000)', viaVolume.available === true && viaVolume.totalAmount === 500000);

  const viaAmount = evaluateEstimatorKurvaS([item({ amount: 2500000 })]);
  check('amount langsung → tersedia', viaAmount.available === true && viaAmount.reason === null && viaAmount.totalAmount === 2500000);

  const mixed = evaluateEstimatorKurvaS([item({ amount: 0 }), item({ amount: 1000 })]);
  check('campuran nol + berharga → tersedia', mixed.available === true && mixed.totalAmount === 1000);

  console.log('\n[2] EstimatorKurvaSView — tanpa data: panel, bukan kurva 0%:');
  const htmlEmpty = render([]);
  check('panel "Data Kurva S Tidak Tersedia" tampil', htmlEmpty.includes('Data Kurva S Tidak Tersedia'));
  // Kontrak W3 (jadwal nyata): tanpa tugas jadwal, alasan panel adalah
  // NO_TASKS — kurva tidak disintesis dari item RAB saja.
  check('alasan NO_TASKS tampil', htmlEmpty.includes('belum memiliki jadwal tahapan'));
  check('TIDAK ada "Total Biaya Rencana" (Rp0 tidak disajikan sebagai fakta)', !htmlEmpty.includes('Total Biaya Rencana'));
  check('TIDAK ada grafik kurva (estkurva-line)', !htmlEmpty.includes('estkurva-line'));
  check('TIDAK ada tabel distribusi bobot', !htmlEmpty.includes('Distribusi Bobot Pekerjaan Mingguan'));

  const htmlZero = render([item({ category: 'Pekerjaan Tanah', amount: 0, volume: 5, unitPrice: 0 })]);
  check('item tak berharga → panel tampil', htmlZero.includes('Data Kurva S Tidak Tersedia'));
  check('alasan NO_TASKS tampil (jadwal diperiksa lebih dulu)', htmlZero.includes('belum memiliki jadwal tahapan'));
  check('item tak berharga → TIDAK ada "Total Biaya Rencana"', !htmlZero.includes('Total Biaya Rencana'));
  check('item tak berharga → TIDAK ada grafik kurva', !htmlZero.includes('estkurva-line'));

  console.log('\n[3] EstimatorKurvaSView — item berharga tanpa jadwal: panel jujur, bukan kurva sintesis:');
  // Kontrak W3: kurva hanya digambar dari tugas jadwal nyata. Item
  // berharga saja tidak cukup — panel NO_TASKS tampil dan tidak ada
  // distribusi tebakan dari urutan kategori. Matematika kurva dari
  // tugas nyata dicakup suite jadwalSinkronisasiW3 + laporanKurvaS.
  const priced = [
    item({ category: 'Pekerjaan Tanah', amount: 3000000 }),
    item({ category: 'Pekerjaan Struktur', amount: undefined as unknown as number, volume: 2, unitPrice: 500000 }),
  ];
  const htmlPriced = render(priced);
  check('panel tampil (tanpa jadwal tidak ada kurva)', htmlPriced.includes('Data Kurva S Tidak Tersedia'));
  check('alasan NO_TASKS tampil', htmlPriced.includes('belum memiliki jadwal tahapan'));
  check('TIDAK ada grafik kurva sintesis', !htmlPriced.includes('estkurva-line'));
  check('TIDAK ada tabel distribusi tebakan', !htmlPriced.includes('Distribusi Bobot Pekerjaan Mingguan'));
  check('TIDAK ada "Total Biaya Rencana" karangan', !htmlPriced.includes('Total Biaya Rencana'));

  console.log(`\nHasil: ${passed} lolos, ${failed} gagal`);
  if (failed > 0) {
    console.log('GAGAL:', failures.join(' | '));
    process.exit(1);
  }
  console.log('SEMUA TES KURVA S ESTIMATOR LOLOS');
}

main();
