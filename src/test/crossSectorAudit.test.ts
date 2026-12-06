/**
 * crossSectorAudit.test.ts — AUDIT MENDALAM LINTAS SEKTOR (mandat
 * owner 2026-12-04 15:47: "perbaiki lalu kamu coba dengan metode sama
 * dan metode lain. tidak hanya gedung/rumah tapi semua sektor").
 *
 * Setiap sektor nyata katalog (taksonomi intake SUBCATEGORIES) diuji
 * dua metode: (a) alur Aselole (nama jebakan + spesifikasi + koreksi
 * beruntun + afirmasi + susun), (b) variasi lain (budget-first, satu
 * baris ringkas, revisi sesudah draft, data hilang sebagian, jebakan
 * satuan/angka). Kelas cacat yang diperiksa di setiap sel: salah
 * klasifikasi oleh kata kunci nama; koreksi tak terpropagasi;
 * template beda fungsi demi luas/angka; pertanyaan berulang &
 * afirmasi tak mengeksekusi; dump katalog mentah; tak ada RAB
 * berangka di akhir; angka tanpa basis; total tak konsisten;
 * satuan tertukar diam-diam.
 *
 * Jalankan: npx --yes tsx src/test/crossSectorAudit.test.ts
 */
import {
  executeIntent, tryContinueUniversalContext, tryContinueProjectContext,
  continueRabFinalize, continueRabNeeds, hasActiveRabNeeds, getUniversalContextState,
  clearUniversalContext, clearProjectContext,
} from '../ai-tools/ezrab-ai/actionRegistry';
import { buildUniversalBriefLines, coverageFor } from '../ai-tools/ezrab-ai/universalIntake';
import { SUBCATEGORIES } from '../ai-tools/ezrab-ai/universalTaxonomy';
import { getLastUniversalDraft, computeTotals, effectiveItems, setLastUniversalDraft } from '../ai-tools/ezrab-ai/universalRab';
import { getLastDirectRab, setLastDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { clearBudgetAdvisoryContext } from '../ai-tools/ezrab-ai/budgetAdvisory';
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';

const mockCtx = { navigate: () => {}, currentMenu: 'ezrab-ai', activeProject: null, projects: [], projectTotal: null };
let CONV = 'audit-0';
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText, conversationId: CONV }) as never;

type Res = { message: string; actions?: Array<{ action: { kind: string } }> } | null;
/** Urutan routing sama dengan view chat: konteks proyek (landscape)
 * → konteks universal → finalisasi/kebutuhan RAB → intent. */
const turn = (text: string): Res => {
  const proj = tryContinueProjectContext(text) as Res;
  if (proj) return proj;
  const cont = tryContinueUniversalContext(text, undefined, CONV) as Res;
  if (cont) return cont;
  if (hasActiveRabNeeds(null, CONV)) {
    const fin = continueRabFinalize(text, null, CONV) as Res;
    if (fin) return fin;
    const needs = continueRabNeeds(text, null, CONV) as Res;
    if (needs) return needs;
  }
  // Cermin routing view: intent advisory budget dirutekan khusus;
  // topik RAB lain masuk CREATE_RAB_SUMMARY (gerbang universal di
  // dalamnya yang memutuskan intake vs draft langsung).
  const routed = routeIntent(text);
  if (routed.intent === 'RAB_BUDGET_ADVISORY') {
    return executeIntent('RAB_BUDGET_ADVISORY', routed.param, ctxFor(text)) as Res;
  }
  return executeIntent('CREATE_RAB_SUMMARY', undefined, ctxFor(text)) as Res;
};

const DUMP_MARKS = ['Hasil cocok sebagian', 'Persempit dengan nama pekerjaan', 'kata kunci terlalu umum'];
const QUESTION_MARKS = /^(Berapa|Apakah|Sebutkan|Pilih|Tentukan)/m;

interface CellResult {
  sector: string;
  method: string;
  pass: boolean;
  evidence: string;
  total: number | null;
  items: number;
}

const results: CellResult[] = [];

let scenarioSeq = 0;
function resetAll(): void {
  clearUniversalContext();
  clearProjectContext();
  setLastUniversalDraft(null);
  setLastDirectRab(null);
  clearBudgetAdvisoryContext();
  scenarioSeq += 1;
  CONV = `audit-${scenarioSeq}`;
}

function briefText(): string {
  const ctx = getUniversalContextState();
  return ctx ? buildUniversalBriefLines(ctx).join('\n') : '';
}

interface Scenario {
  sector: string;
  method: string;
  turns: string[];
  /** Kategori template yang sah untuk sektor ini (fungsi). */
  allowedCategories: string[];
  /** Pemeriksaan khusus: brief/draft akhir harus memuat pola ini. */
  expectFinal?: RegExp;
  /** Pola yang tidak boleh muncul di brief akhir (jebakan). */
  forbidFinal?: RegExp;
  /** Draft berangka wajib ada di akhir. */
  expectDraft: boolean;
}

function runScenario(sc: Scenario): void {
  resetAll();
  const replies: string[] = [];
  let questionTurns = 0;
  let last: Res = null;
  for (const t of sc.turns) {
    last = turn(t);
    const msg = last?.message ?? '';
    replies.push(msg);
    if (QUESTION_MARKS.test(msg) || /\?\s*$/.test(msg.trim())) questionTurns += 1;
  }
  const draft = getLastUniversalDraft();
  // Jalur rumah bertipe/advisory menghasilkan DirectRabResult (bukan
  // UniversalDraft) — keduanya adalah draft RAB berangka yang sah.
  const direct = draft ? null : getLastDirectRab();
  const problems: string[] = [];
  // Dump katalog mentah di jawaban mana pun = cacat.
  for (const [i, r] of replies.entries()) {
    for (const m of DUMP_MARKS) {
      if (r.includes(m)) problems.push(`dump "${m}" giliran ${i + 1}`);
    }
    if ((r.match(/Sumber koefisien:/g) ?? []).length >= 3) problems.push(`dump provenans giliran ${i + 1}`);
  }
  // Pertanyaan berulang: >4 giliran pertanyaan = putaran tak terkonsolidasi.
  if (questionTurns > 4) problems.push(`pertanyaan berulang (${questionTurns} giliran)`);
  let total: number | null = null;
  let items = 0;
  if (draft) {
    const totals = computeTotals(draft);
    total = totals.estimatedTotal;
    items = effectiveItems(draft).length;
    // Fungsi template harus sefungsi sektor.
    for (const p of draft.parts) {
      if (!sc.allowedCategories.includes(p.template.category)) {
        problems.push(`template beda fungsi: ${p.template.name} [${p.template.category}]`);
      }
    }
    // Total konsisten: Σ item berharga ≈ total engine.
    const sum = effectiveItems(draft).reduce(
      (s, it) => s + (it.priceStatus === 'PRICE_UNRESOLVED' ? 0 : (it.volume ?? 0) * (it.unitPrice ?? 0)),
      0,
    );
    if (total != null && Math.abs(sum - total) > Math.max(1, total * 0.001)) {
      problems.push(`total tak konsisten: engine ${total} vs Σ item ${Math.round(sum)}`);
    }
    // Angka tanpa basis: item berharga wajib volume > 0.
    for (const it of effectiveItems(draft)) {
      if (it.priceStatus !== 'PRICE_UNRESOLVED' && !(it.volume > 0)) {
        problems.push(`item berharga volume 0: ${it.description ?? it.name}`);
        break;
      }
    }
  }
  if (direct) {
    total = direct.fullAiCompletion?.summary.estimatedTotal ?? direct.generation.totalDirectCost;
    items = direct.generation.workItems.length;
    if (!sc.allowedCategories.includes('RUMAH_TINGGAL')) {
      problems.push(`draft langsung rumah untuk sektor non-rumah: ${direct.templateName}`);
    }
    const sum = direct.generation.workItems.reduce(
      (s, it) => s + (it.priceStatus && it.priceStatus !== 'OFFICIAL' && it.priceStatus !== 'BENCHMARK' ? 0 : it.totalPrice),
      0,
    );
    if (total != null && Math.abs(sum - total) > Math.max(1, total * 0.001)) {
      problems.push(`total tak konsisten: engine ${total} vs Σ item ${Math.round(sum)}`);
    }
    for (const it of direct.generation.workItems) {
      if (it.unitPrice > 0 && !(it.quantity > 0)) {
        problems.push(`item berharga volume 0: ${it.name}`);
        break;
      }
    }
  }
  if (sc.expectDraft) {
    if (!draft && !direct) problems.push('tidak ada draft RAB di akhir');
    else if (!(total != null && total > 0)) problems.push(`draft tanpa total berangka (total=${total})`);
    else if (items === 0) problems.push('draft tanpa item');
  }
  const draftNames = draft
    ? draft.parts.map((p) => `${p.template.name} [${p.template.category}]`).join(' | ')
    : direct
      ? `${direct.templateName} [RUMAH_TINGGAL]`
      : '';
  const draftFacts = draft
    ? `panjang ${draft.spec.lengthM ?? '-'} m luas ${draft.spec.areaM2 ?? '-'} m2 lantai ${draft.spec.floors ?? '-'} unit_count ${draft.parts[0]?.evaluatedParams.unit_count ?? 1}`
    : direct
      ? `type ${direct.houseType} luas total ${direct.totalArea} m2 lantai ${direct.floors}`
      : '';
  // Bukti pola akhir boleh berasal dari giliran mana pun (mis.
  // pertanyaan satu data inti pada ringkasan kebutuhan), tetapi pola
  // terlarang hanya dinilai pada state akhir (brief + draft + balasan
  // terakhir) agar gema koreksi yang sah tidak dihukum.
  const stateText = `${briefText()}\n${draftNames}\n${draftFacts}\n${last?.message ?? ''}`;
  const evidenceText = `${stateText}\n${replies.join('\n')}`;
  if (sc.expectFinal && !sc.expectFinal.test(evidenceText)) {
    problems.push(`pola akhir tidak ditemukan: ${sc.expectFinal}`);
  }
  if (sc.forbidFinal && sc.forbidFinal.test(stateText)) {
    problems.push(`pola terlarang muncul: ${sc.forbidFinal}`);
  }
  results.push({
    sector: sc.sector,
    method: sc.method,
    pass: problems.length === 0,
    evidence: problems.length ? problems.join('; ') : `draft ${items} item, total Rp${(total ?? 0).toLocaleString('id-ID')}`,
    total,
    items,
  });
}

/* ------------------------------------------------------------------ */
/* Inventaris sektor dari taksonomi (data katalog itu sendiri)        */
/* ------------------------------------------------------------------ */
console.log('— INVENTARIS SEKTOR (SUBCATEGORIES × cakupan katalog) —');
for (const d of SUBCATEGORIES) {
  const cov = coverageFor(d);
  console.log(`  ${d.id} [${d.family}] ${d.label} → ${cov.support} (katalog: ${d.catalog.join(',') || '—'})`);
}

/* ------------------------------------------------------------------ */
/* Skenario per sektor × metode                                       */
/* ------------------------------------------------------------------ */
const BUILDING_CATS = ['GEDUNG', 'BANGUNAN_TINGGI', 'PENDIDIKAN', 'KESEHATAN', 'HOTEL_HOSPITALITY', 'INDUSTRI', 'RUMAH_TINGGAL'];
const SCENARIOS: Scenario[] = [
  // 1. Bangunan gedung — kantor (nama jebakan "rumah")
  {
    sector: 'Bangunan gedung (kantor)', method: 'a. Aselole (nama jebakan + koreksi + afirmasi)',
    turns: [
      'buatkan proyek dengan nama rumah kantor aselole, lalu buatkan rab gedung kantor 3 lantai luas bangunan 900 m2',
      'bukan rumah tinggal, ini kantor',
      '3 lantai aja',
      'langsung susun',
      'oke',
    ],
    allowedCategories: BUILDING_CATS, expectDraft: true,
    forbidFinal: /Disiplin tambahan[^\n]*Rumah tinggal/,
  },
  {
    sector: 'Bangunan gedung (kantor)', method: 'b1. budget-first',
    turns: ['budget 2 miliar untuk gedung kantor 2 lantai luas 600 m2', 'langsung susun', 'oke'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  {
    sector: 'Bangunan gedung (kantor)', method: 'b2. satu baris ringkas',
    turns: ['rab gedung kantor 3 lantai 900 m2', 'oke', 'langsung susun'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  {
    sector: 'Bangunan gedung (kantor)', method: 'b3. revisi sesudah draft',
    turns: ['buatkan rab gedung kantor 2 lantai luas 500 m2', 'langsung susun', 'oke', 'ubah jadi 3 lantai', 'langsung susun'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  {
    sector: 'Bangunan gedung (kantor)', method: 'b4. data hilang sebagian',
    turns: ['buatkan rab gedung kantor', '2 lantai', 'luas 400 m2', 'langsung susun', 'oke'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  // 2. Sekolah
  {
    sector: 'Bangunan gedung (sekolah)', method: 'a. Aselole (nama jebakan)',
    turns: [
      'buatkan proyek dengan nama hotel sekolah, lalu buatkan rab gedung sekolah 2 lantai luas 800 m2 12 ruang kelas',
      'ini sekolah bukan hotel',
      'langsung susun', 'oke',
    ],
    allowedCategories: BUILDING_CATS, expectDraft: true,
    forbidFinal: /Disiplin tambahan[^\n]*Hotel|Cakupan terkonfirmasi[^\n]*\n• Hotel/,
  },
  {
    sector: 'Bangunan gedung (sekolah)', method: 'b5. jebakan satuan (per ruang vs total)',
    turns: ['buatkan rab sekolah 10 ruang kelas luas per ruang 56 m2 2 lantai', 'langsung susun', 'oke'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  // 3. Gudang industri
  {
    sector: 'Gudang & industri', method: 'a. Aselole (koreksi dimensi)',
    turns: [
      'buatkan rab gudang baja 20 x 40 m tinggi 8 m',
      'tinggi 9 m bukan 8',
      'langsung susun', 'oke',
    ],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  {
    sector: 'Gudang & industri', method: 'b1. budget-first',
    turns: ['budget 1,5 miliar untuk gudang 15 x 30 m', 'langsung susun', 'oke'],
    allowedCategories: BUILDING_CATS, expectDraft: true,
  },
  // 4. Jalan (Bina Marga)
  {
    sector: 'Jalan & perkerasan', method: 'a. Aselole (nama jebakan gedung)',
    turns: [
      'buatkan proyek dengan nama gedung jalan aselole, lalu buatkan rab jalan beton panjang 500 m lebar 4 m',
      'ini jalan bukan gedung',
      'panjang 750 m',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['JALAN_TRANSPORTASI', 'PERKERASAN'], expectDraft: true,
    forbidFinal: /Bangunan gedung|Gedung perkantoran/,
  },
  {
    sector: 'Jalan & perkerasan', method: 'b2. satu baris ringkas',
    turns: ['rab jalan aspal 1 km lebar 6 m', 'oke', 'langsung susun'],
    allowedCategories: ['JALAN_TRANSPORTASI', 'PERKERASAN'], expectDraft: true,
  },
  {
    sector: 'Jalan & perkerasan', method: 'b5. jebakan satuan (km vs m)',
    turns: ['buatkan rab jalan beton panjang 2 km lebar 5 m tebal 20 cm', 'langsung susun', 'oke'],
    allowedCategories: ['JALAN_TRANSPORTASI', 'PERKERASAN'], expectDraft: true,
    expectFinal: /2\.?000|2000|2 km/,
  },
  {
    sector: 'Jalan & perkerasan', method: 'b3. revisi sesudah draft',
    turns: ['buatkan rab jalan beton 500 m lebar 4 m', 'langsung susun', 'oke', 'lebarnya jadi 6 m', 'langsung susun'],
    allowedCategories: ['JALAN_TRANSPORTASI', 'PERKERASAN'], expectDraft: true,
  },
  // 5. Jembatan
  {
    sector: 'Jembatan', method: 'a. Aselole (koreksi bentang)',
    turns: [
      'buatkan rab jembatan beton bentang 12 m lebar 4 m',
      'bentang 15 m',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['JEMBATAN_STRUKTUR'], expectDraft: true,
  },
  {
    sector: 'Jembatan', method: 'b4. data hilang sebagian',
    turns: ['buatkan rab jembatan', 'bentang 10 m', 'beton', 'langsung susun', 'oke'],
    allowedCategories: ['JEMBATAN_STRUKTUR'], expectDraft: true,
  },
  // 6. Drainase & SDA
  {
    sector: 'Drainase & saluran', method: 'a. Aselole (koreksi panjang)',
    turns: [
      'buatkan rab drainase u-ditch panjang 500 m',
      'panjangnya 300 m aja',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['DRAINASE_SANITASI', 'SDA_IRIGASI'], expectDraft: true,
  },
  {
    sector: 'Irigasi (SDA)', method: 'a. Aselole (jebakan drainase)',
    turns: [
      'buatkan rab saluran irigasi panjang 500 m lebar 2 m',
      'ini irigasi bukan drainase',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['SDA_IRIGASI', 'DRAINASE_SANITASI'], expectDraft: true,
  },
  {
    sector: 'Irigasi (SDA)', method: 'b5. jebakan satuan (m3 vs m)',
    turns: ['buatkan rab bendung kecil lebar 10 m tinggi 3 m', 'langsung susun', 'oke'],
    allowedCategories: ['SDA_IRIGASI'], expectDraft: true,
  },
  // 7. MEP
  {
    sector: 'MEP (listrik)', method: 'a. Aselole (koreksi daya)',
    turns: [
      'buatkan rab instalasi listrik gedung kantor daya 50 kva',
      'dayanya 100 kva',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['MEP_SYSTEM', 'UTILITAS'], expectDraft: true,
  },
  {
    sector: 'MEP (plumbing)', method: 'b2. satu baris ringkas',
    turns: ['rab plumbing air bersih air kotor gedung 3 lantai', 'oke', 'langsung susun'],
    allowedCategories: ['MEP_SYSTEM', 'UTILITAS', 'DRAINASE_SANITASI'], expectDraft: true,
  },
  {
    sector: 'MEP (lift — tanpa katalog)', method: 'b4. data hilang / sektor tak terdukung',
    turns: ['buatkan rab lift 4 lantai', 'langsung susun', 'oke'],
    allowedCategories: ['MEP_SYSTEM', 'UTILITAS'], expectDraft: false,
    expectFinal: /belum punya template|tidak termasuk|manual|belum.*katalog/i,
  },
  // 8. Pekerjaan khusus
  {
    sector: 'Pondasi', method: 'a. Aselole (koreksi kedalaman)',
    turns: [
      'buatkan rab pondasi bore pile diameter 40 cm kedalaman 12 m sebanyak 20 titik',
      'kedalaman 15 m',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['PONDASI_GEOTEKNIK'], expectDraft: true,
  },
  {
    sector: 'Atap', method: 'b2. satu baris ringkas',
    turns: ['rab atap genteng metal luas 120 m2', 'oke', 'langsung susun'],
    allowedCategories: ['ATAP_WATERPROOFING'], expectDraft: true,
  },
  {
    sector: 'Finishing', method: 'b5. jebakan satuan (lantai vs dinding)',
    turns: ['buatkan rab finishing keramik lantai luas 80 m2 dan keramik dinding 40 m2', 'langsung susun', 'oke'],
    allowedCategories: ['FINISHING_INTERIOR'], expectDraft: true,
  },
  {
    sector: 'Interior', method: 'b4. data hilang sebagian',
    turns: ['buatkan rab interior kantor', 'luas 200 m2', 'langsung susun', 'oke'],
    allowedCategories: ['FINISHING_INTERIOR', 'RENOVASI_MAINTENANCE', 'GEDUNG'], expectDraft: true,
  },
  // 9. Landscape
  {
    sector: 'Landscape (taman)', method: 'a. Aselole (koreksi luas)',
    turns: [
      'buatkan rab taman kota luas 1000 m2',
      'luasnya 1500 m2',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['LANDSCAPE_SITE'], expectDraft: true,
  },
  {
    sector: 'Landscape (kolam)', method: 'b2. satu baris ringkas',
    turns: ['rab kolam renang 10 x 5 m', 'oke', 'langsung susun'],
    allowedCategories: ['LANDSCAPE_SITE', 'FASILITAS_OLAHRAGA'], expectDraft: true,
  },
  {
    sector: 'Landscape (pagar)', method: 'b5. jebakan satuan (m vs m2)',
    turns: ['buatkan rab pagar keliling panjang 100 m tinggi 2 m', 'langsung susun', 'oke'],
    allowedCategories: ['LANDSCAPE_SITE'], expectDraft: true,
  },
  {
    sector: 'Landscape (playground — tanpa katalog)', method: 'b4. sektor tak terdukung',
    turns: ['buatkan rab playground luas 200 m2', 'langsung susun', 'oke'],
    allowedCategories: ['LANDSCAPE_SITE'], expectDraft: false,
    expectFinal: /belum punya template|tidak termasuk|manual|belum.*katalog/i,
  },
  // 10. Renovasi
  {
    sector: 'Renovasi', method: 'a. Aselole (koreksi lingkup)',
    turns: [
      'buatkan rab renovasi rumah luas 100 m2',
      'hanya dapur dan kamar mandi',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['RENOVASI_MAINTENANCE', 'RUMAH_TINGGAL', 'FINISHING_INTERIOR'], expectDraft: true,
  },
  // 11. Kandang
  {
    sector: 'Kandang & peternakan', method: 'a. Aselole (budget + koreksi)',
    turns: [
      'buatkan rab kandang sapi 10 x 25 m budget 275 juta',
      'kapasitas 20 ekor',
      'langsung susun', 'oke',
    ],
    allowedCategories: ['PERTANIAN_PERKEBUNAN'], expectDraft: true,
  },
  // 12. Rumah tinggal (regresi Aselole ringkas)
  {
    sector: 'Rumah tinggal', method: 'b1. budget-first (advisory)',
    turns: ['budget 300 juta bisa bangun rumah 2 lantai apa', 'oke', 'langsung susun'],
    allowedCategories: ['RUMAH_TINGGAL'], expectDraft: true,
  },
  {
    // Fix30-B2 (2026-12-04): pernyataan budget telanjang kini dijawab
    // advisory (tipe ditentukan engine) — pin lama "satu data inti
    // ditanyakan" adalah kegagalan live Push #30 yang diperbaiki.
    sector: 'Rumah tinggal', method: 'b1b. budget telanjang (advisory menentukan tipe)',
    turns: ['budget 300 juta untuk rumah 2 lantai', 'langsung susun'],
    allowedCategories: ['RUMAH_TINGGAL'], expectDraft: true,
    expectFinal: /243\.115\.744/,
  },
  // Nightly 2026-12-05 (subsistem aula-panggung): finishing villa
  // tidak boleh memakai template interior aula akustik (panggung/
  // backstage) — seri skor scope finishing memilihnya sebelum
  // subsistem mayor aula-panggung ditambahkan.
  {
    sector: 'Villa & hospitality', method: 'finishing villa bukan aula akustik',
    turns: ['buatkan rab villa 2 lantai 500 m2 full finishing mewah', 'langsung susun', 'oke'],
    allowedCategories: ['HOTEL_HOSPITALITY', 'FINISHING_INTERIOR'], expectDraft: true,
    forbidFinal: /panggung|backstage|akustik aula/i,
  },
  {
    sector: 'Gedung publik', method: 'aula serbaguna tetap dilayani',
    turns: ['buatkan rab aula serbaguna 400 m2 dengan panggung dan akustik', 'langsung susun', 'oke'],
    allowedCategories: ['GEDUNG', 'FINISHING_INTERIOR', 'BANGUNAN_TINGGI'], expectDraft: true,
  },
  {
    sector: 'Rumah tinggal', method: 'b3. revisi sesudah draft (klaster)',
    turns: [
      'buatkan rab perumahan 5 unit sama ukuran lahan 90m2 bangunan 45m2 1 lantai',
      'langsung susun', 'oke',
      'unitnya jadi 8',
      'langsung susun',
    ],
    allowedCategories: ['RUMAH_TINGGAL'], expectDraft: true,
    expectFinal: /8 unit/,
  },
];

for (const sc of SCENARIOS) runScenario(sc);

console.log('\n— MATRIKS AUDIT SEKTOR × METODE —');
let passed = 0;
for (const r of results) {
  console.log(`${r.pass ? 'LOLOS' : 'GAGAL'} | ${r.sector} | ${r.method} | ${r.evidence}`);
  if (r.pass) passed += 1;
}
console.log(`\ncrossSectorAudit: ${passed}/${results.length} sel LOLOS`);
process.exit(passed === results.length ? 0 : 1);
