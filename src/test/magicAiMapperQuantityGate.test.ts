/**
 * Audit DED/Document AI sesudah Push #16 (2026-12-02) — gerbang
 * kuantitas mapper Magic AI.
 *
 * `mapMagicAiItemToRabInput` (finalizeMapping.ts) adalah satu-satunya
 * pintu commit DedAnalysisDashboard → RAB. Kalkulator pipeline
 * (AiEstimateCalculator.calculateSubtotal) mengecualikan dari total:
 * item SUSPICIOUS katastrofik (acceptedQuantity null, C-01), item
 * tanpa kuantitas, dan item BLOCKED_FROM_TOTAL. Mapper lama hanya
 * menahan status BLOCKED + harga tak sah, sehingga item yang total
 * pipeline-nya sendiri kecualikan justru masuk spreadsheet RAB:
 * - SUSPICIOUS katastrofik: volume = kuantitas mentah (gate tidak
 *   men-null-kan `quantity` di cabang itu) × harga → total RAB
 *   membengkak diam-diam sesudah commit.
 * - Kuantitas null berharga (tahap harga menghargai semua item):
 *   volume honestVolume(null) = 0 → baris Rp0 karangan.
 * - Satuan kosong (pipeline Push #16 jujur mengosongkannya):
 *   mapper mengarang 'ls' — satuan lump-sum yang tidak pernah
 *   dinyatakan DED/model.
 * - Placeholder formula pipeline ("Formula tidak tercatat …")
 *   lolos saringan magicAiRealFormula dan naik menjadi
 *   calculationFormula seolah rumus nyata.
 *
 * Suite ini memaku perilaku jujur: mapper memakai kuantitas efektif
 * yang sama dengan kalkulator (acceptedQuantity ?? quantity) dan
 * menahan item yang kalkulator kecualikan.
 */
import { mapMagicAiItemToRabInput } from '../ai-tools/ded-ai-estimate/finalizeMapping';
import type { AiEstimateWorkItem } from '../ai-estimate/types';

let total = 0;
let failed = 0;
function ok(cond: boolean, label: string) {
  total += 1;
  if (cond) {
    console.log(`ok ${total} - ${label}`);
  } else {
    failed += 1;
    console.log(`not ok ${total} - ${label}`);
  }
}

function fixture(overrides: Partial<AiEstimateWorkItem>): AiEstimateWorkItem {
  return {
    id: 'w1',
    category: 'Pekerjaan Dinding',
    workName: 'Pasangan dinding bata merah',
    quantity: 120,
    rawQuantity: 120,
    acceptedQuantity: 120,
    quantityStatus: 'ACCEPTED',
    unit: 'm2',
    quantitySource: 'DED_GEOMETRIC',
    unitPrice: 135000,
    estimatedUnitPrice: 135000,
    priceSource: 'AI_ESTIMATE',
    priceStatus: 'PRICE_ESTIMATED',
    confidence: 'HIGH',
    status: 'VALID',
    sourcePages: [2],
    assumptions: [],
    warnings: [],
    ...overrides,
  } as AiEstimateWorkItem;
}

/* G1 — SUSPICIOUS katastrofik (C-01): gate menolak kuantitas dari
 * total pipeline; mapper tidak boleh menghidupkannya di RAB. */
ok(
  mapMagicAiItemToRabInput(
    fixture({
      quantity: 2000,
      rawQuantity: 2000,
      acceptedQuantity: null,
      quantityStatus: 'SUSPICIOUS',
      status: 'WARNING',
    }),
  ) === null,
  'G1 SUSPICIOUS katastrofik (acceptedQuantity null) -> ditahan',
);

/* G2 — SUSPICIOUS ringan: gate menerima kuantitas mentah ke total;
 * mapper meneruskannya dengan volume acceptedQuantity. */
const g2 = mapMagicAiItemToRabInput(
  fixture({
    quantity: 450,
    rawQuantity: 450,
    acceptedQuantity: 450,
    quantityStatus: 'SUSPICIOUS',
    status: 'WARNING',
  }),
);
ok(g2 !== null && g2.volume === 450, 'G2 SUSPICIOUS ringan (accepted terisi) -> lolos, volume 450');

/* G3 — kuantitas null yang tetap dihargai tahap harga: bukan baris 0. */
ok(
  mapMagicAiItemToRabInput(
    fixture({ quantity: null, rawQuantity: null, acceptedQuantity: null, quantityStatus: 'UNRESOLVED', status: 'UNRESOLVED' }),
  ) === null,
  'G3 kuantitas null berharga -> ditahan (bukan baris volume 0)',
);

/* G4 — kuantitas nol/negatif berharga: ditahan seperti kalkulator. */
ok(
  mapMagicAiItemToRabInput(fixture({ quantity: 0, rawQuantity: 0, acceptedQuantity: 0 })) === null,
  'G4a kuantitas 0 -> ditahan',
);
ok(
  mapMagicAiItemToRabInput(fixture({ quantity: -5, rawQuantity: -5, acceptedQuantity: -5 })) === null,
  'G4b kuantitas negatif -> ditahan',
);

/* G5 — satuan tidak terbaca (pipeline mengosongkannya + peringatan):
 * mapper tidak mengarang 'ls'. */
ok(
  mapMagicAiItemToRabInput(fixture({ unit: '' })) === null,
  "G5a satuan kosong -> ditahan (bukan dikarang 'ls')",
);
ok(
  mapMagicAiItemToRabInput(fixture({ unit: '   ' })) === null,
  'G5b satuan whitespace -> ditahan',
);

/* G6 — BLOCKED_FROM_TOTAL ditahan walau status item bukan BLOCKED
 * (pertahanan lapis mapper, sejajar kalkulator). */
ok(
  mapMagicAiItemToRabInput(
    fixture({ quantityStatus: 'BLOCKED_FROM_TOTAL', acceptedQuantity: null, status: 'WARNING' }),
  ) === null,
  'G6 quantityStatus BLOCKED_FROM_TOTAL -> ditahan',
);

/* G7 — volume memakai acceptedQuantity (kuantitas efektif kalkulator),
 * bukan kuantitas mentah bila keduanya berbeda. */
const g7 = mapMagicAiItemToRabInput(
  fixture({ quantity: 999, rawQuantity: 999, acceptedQuantity: 120 }),
);
ok(g7 !== null && g7.volume === 120, 'G7 volume = acceptedQuantity (120), bukan mentah (999)');

/* G8 — placeholder formula pipeline bukan rumus: calculationFormula absen. */
const g8 = mapMagicAiItemToRabInput(
  fixture({
    formula: 'Formula tidak tercatat dari pembacaan DED — kuantitas perlu diverifikasi.',
  }),
);
ok(g8 !== null && g8.calculationFormula === undefined, 'G8 placeholder formula -> calculationFormula absen');

/* G9 — rumus nyata tetap diteruskan. */
const g9 = mapMagicAiItemToRabInput(
  fixture({ formula: '12 m × 3 m × 2 sisi = 72 m2' }),
);
ok(g9 !== null && g9.calculationFormula === '12 m × 3 m × 2 sisi = 72 m2', 'G9 rumus nyata diteruskan');

/* G10 — item sehat biasa tetap lolos utuh (tanpa regresi). */
const g10 = mapMagicAiItemToRabInput(fixture({}));
ok(
  g10 !== null && g10.volume === 120 && g10.unit === 'm2' && g10.unitPrice === 135000,
  'G10 item sehat -> lolos utuh (120 m2 × Rp135.000)',
);

console.log(`# ${total - failed}/${total} lulus`);
if (failed > 0) process.exit(1);
