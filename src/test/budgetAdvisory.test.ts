/**
 * Budget-advisory — rekomendasi ukuran/tipe rumah dari budget
 * (perintah owner 2026-11-28 04:12).
 *
 * CACAT: "saya ada budget 100jt ingin membuat rumah, sebaiknya rumah
 * dengan ukuran berapa dan tipe berapa yang bisa saya bangun?" dijawab
 * ringkasan kebutuhan kosong + minta pengguna melengkapi luas/tanah —
 * padahal ukuran/tipe itulah yang didelegasikan ke AI.
 *
 * PERILAKU BENAR (dipin di sini):
 *  - Pertanyaan saran-budget (budget disebut + frasa saran + rumah,
 *    TANPA ukuran/tipe eksplisit) dijawab REKOMENDASI dari data EZRAB
 *    sendiri (HouseTypeCatalog + mesin parametrik buildDirectRab:
 *    template + AHSP 2026 + indeks harga) — bukan ringkasan kebutuhan,
 *    bukan jawaban model bebas. Frasa jawaban mengikuti pola yang
 *    diminta owner: "Dengan budget RpX, menurut perhitungan saya Anda
 *    bisa membangun rumah dengan ukuran ... dan tipe ...".
 *  - ARAH OWNER 2026-11-28 15:06 (Option B): jawaban advisory DISUSUN
 *    Full AI dari data hitungan (prompt grounding — angka dari mesin,
 *    kalimat dari model). formatBudgetAdvisoryMessage tetap dipin di
 *    sini sebagai FALLBACK deterministik bila Full AI gagal / jawabannya
 *    tidak memuat total utama; buildBudgetAdvisoryFullAiPrompt dipin
 *    sebagai satu-satunya sumber angka yang disuntikkan ke model.
 *  - Follow-up di dalam percakapan advisory ("jika saya ada 200jt?",
 *    "jika 2 lantai?") menghitung ulang rekomendasi dengan nilai
 *    gabungan (budget/lantai baru menang, sisanya dibawa) — bukan
 *    ringkasan kebutuhan, bukan dump katalog. "200jt" telanjang TIDAK
 *    memicu advisory tanpa konteks aktif (dingin).
 *  - Aturan echo-first 2026-11-26 TIDAK berubah: permintaan yang SUDAH
 *    menyebut spek (tipe/luas) tetap lewat jalur lama.
 *  - Budget mustahil (Rp10jt) dijawab jujur "belum bisa" + opsi
 *    termurah nyata + selisihnya — bukan karangan yang dipaksakan muat.
 *
 * Angka yang dipin di bawah DIHITUNG mesin (bukan sintetis) — diverifikasi
 * via probe buildDirectRab 2026-11-28, diperbarui MP-B1 (2026-12-01):
 *  Type 36 standar (1 lantai) = Rp126.271.601 (LENGKAP, 38/38 item
 *  berharga); Type 45 = Rp143.976.769; Type 54 = Rp163.275.177;
 *  Type 60 = Rp179.419.158; Type 70 = Rp204.670.178.
 *  Tangga luas basis Type 36: 22 m² = Rp98.892.934; 21 m² = Rp96.822.860.
 *  Type 36 (2 lantai) = Rp199.704.911. (Nilai lama: T36 Rp118.422.321
 *  PARSIAL 30/31; 26 m² = Rp99.402.629; 24 m² = Rp95.467.590;
 *  21 m² = Rp88.973.580; T36-2FL Rp187.509.637.)
 *  PEMBARUAN G1 (2026-11-30): daftar bersama 25 -> 31 item (pelat +
 *  balok lantai + tangga + 3 pipa air); 3 pipa berharga resmi OFFICIAL,
 *  3 struktur lantai 2 jujur kosong; penskalaan S6 (kusen/kolom/lampu/
 *  stop kontak) mengubah total tipe besar; primary Rp150jt kini Type 45
 *  (Type 54 = Rp154.653.683 sudah di atas Rp150jt).
 *  PEMBARUAN G2 (2026-12-01, harga pasar master): 3 struktur lantai 2
 *  (balok A.4.1.1.6 Rp4.478.641, pelat A.4.1.1.7 Rp4.478.641, tangga
 *  A.4.1.1.8 Rp6.586.763) kini berharga pasar — BENCHMARK
 *  (MARKET_ESTIMATE_2026), BUKAN resmi; 30/31 item berharga, hanya
 *  kloset (A.5.1.1.2) yang jujur kosong. Type 36 (2 lantai) chat
 *  Rp142.021.135 -> Rp187.509.637; Type 90 (2 lantai) Rp255.242.404 ->
 *  Rp335.261.228 sehingga TIDAK LAGI muat di Rp300jt — primary 2 lantai
 *  Rp300jt kini Type 36 (2FL), dan Rp150jt/2 lantai TIDAK ADA yang muat.
 *  PEMBARUAN MP-B1 (2026-12-01, material perintilan): daftar bersama
 *  31 -> 38 item (7 perintilan baru: keran ×3, shower set, jet shower,
 *  kitchen sink, hardware pintu) + kloset jongkok terisi Rp518.338 —
 *  38/38 item berharga, TIDAK ADA lagi label PARSIAL. Total baru:
 *  T36 Rp126.271.601; T45 Rp143.976.769; T54 Rp163.275.177;
 *  T60 Rp179.419.158; T70 Rp204.670.178; T36-2FL Rp199.704.911;
 *  T90-2FL Rp349.000.930. Primary Rp100jt kini 22 m² Rp98.892.934
 *  (26 m² dan 24 m² tidak lagi muat); primary Rp200jt kini Type 60
 *  (Type 70 Rp204.670.178 sudah di atas Rp200jt); primary Rp150jt
 *  tetap Type 45; primary Rp300jt/2 lantai tetap T36 (2FL).
 *  PEMBARUAN B-01+B-02 (2026-12-02, koreksi 2 lantai disetujui owner):
 *  dinding/plester/acian/cat kini diskalakan per lantai + deduksi
 *  bukaan jadwal per lantai. Total baru: T54 Rp162.182.833;
 *  T60 Rp177.825.448; T70 Rp203.076.468; T36-2FL Rp243.115.744;
 *  T90-2FL Rp415.991.993; tangga 2FL terkecil 42 m² Rp238.171.788.
 *  T36/T45 tidak bergerak (jadwal T36 = 12,00 persis). Primary
 *  Rp200jt/2 lantai kini TIDAK ADA yang muat (T36-2FL > Rp200jt);
 *  primary Rp300jt/2 lantai tetap T36 (2FL).
 *
 * Jalankan: npx --yes tsx src/test/budgetAdvisory.test.ts
 * (skrip asersi tsx polos — BUKAN vitest; tanpa live AI.)
 */
import { routeIntent } from '../ai-tools/ezrab-ai/intentRouter';
import {
  detectBudgetAdvisoryIntent,
  detectBudgetAdvisoryFollowUp,
  getLastBudgetAdvisoryContext,
  clearBudgetAdvisoryContext,
  parseBareBudgetMention,
  computeBudgetAdvisory,
  formatBudgetAdvisoryMessage,
  buildBudgetAdvisoryActions,
  buildBudgetAdvisoryFullAiPrompt,
  replyContainsFigure,
  advisoryGateFigures,
} from '../ai-tools/ezrab-ai/budgetAdvisory';
import { extractRabNeeds, stripLandPhrases } from '../ai-tools/ezrab-ai/rabNeeds';
import { buildDirectRab, getLastDirectRab } from '../ai-tools/ezrab-ai/directRab';
import { executeIntent } from '../ai-tools/ezrab-ai/actionRegistry';
import { getLastRabIntentSpec } from '../ai-tools/ezrab-ai/rabIntentFlow';
import { checkResponseQuality, buildQualityGateEvidence } from '../ai-tools/ezrab-ai/responseQualityGate';

let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const mockCtx = {
  navigate: () => {},
  currentMenu: 'ezrab-ai',
  activeProject: null,
  projects: [],
  projectTotal: null,
};
const ctxFor = (rawText: string) => ({ ...mockCtx, rawText }) as never;

const OWNER_Q =
  'saya ada budget 100jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';

function needsFor(q: string) {
  return extractRabNeeds(stripLandPhrases(q));
}

/* ------------------------------------------------------------------ */
/* 1 — Pertanyaan owner (Rp100jt): rekomendasi, bukan tanya-balik       */
/* ------------------------------------------------------------------ */
console.log('== 1 — Pertanyaan owner Rp100jt ==');
{
  const routed = routeIntent(OWNER_Q);
  check('1.1 router = RAB_BUDGET_ADVISORY', routed.intent === 'RAB_BUDGET_ADVISORY', routed.intent);
  const det = detectBudgetAdvisoryIntent(OWNER_Q);
  check('1.2 deteksi budget Rp100.000.000', det?.budgetIdr === 100_000_000, String(det?.budgetIdr));
  check('1.3 deteksi lantai tidak disebut (null)', det?.floors === null && det?.floorsMentioned === false);
  // Efek samping buildDirectRab tidak boleh menimpa hasil RAB langsung
  // pengguna yang sedang tampil (slot lastDirectRab dipulihkan).
  buildDirectRab('buatkan rab rumah type 70');
  const comp = computeBudgetAdvisory(100_000_000, needsFor(OWNER_Q), det?.floors ?? null);
  check('1.4 slot lastDirectRab dipulihkan (tetap Type 70)', getLastDirectRab()?.houseType === 70, String(getLastDirectRab()?.houseType));
  check('1.5 primary = rumah 22 m² (basis Type 36)', comp.primary?.areaM2 === 22 && comp.primary?.basisType === 36, JSON.stringify(comp.primary?.areaM2));
  check('1.6 primary via denah diskalakan', comp.primary?.viaAreaAdaptation === true);
  check('1.7 primary total Rp98.892.934 (mesin)', comp.primary?.totalRabCost === 98_892_934, String(comp.primary?.totalRabCost));
  check('1.8 primary 1 lantai', comp.primary?.floors === 1);
  // MP-B1 (2026-12-01): 24 m² (Rp103.316.870) tidak lagi muat di Rp100jt;
  // hanya alternatif 21 m² (Rp96.822.860) yang tersisa.
  check('1.9 alternatif 21 m² ikut muat', comp.fitting.some((o) => o.areaM2 === 21) && !comp.fitting.some((o) => o.areaM2 === 24));
  check('1.10 termurah = Type 36 standar Rp126.271.601', comp.cheapest?.basisType === 36 && comp.cheapest?.totalRabCost === 126_271_601, String(comp.cheapest?.totalRabCost));
  check('1.11 Type 36 di atas budget Rp26.271.601', (comp.cheapest?.totalRabCost ?? 0) - 100_000_000 === 26_271_601);
  const msg = formatBudgetAdvisoryMessage(comp);
  check(
    '1.12 frasa penerimaan owner (ukuran + tipe dari perhitungan)',
    msg.startsWith('Dengan budget Rp100.000.000, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran 22 m² dan tipe 36 (1 lantai)'),
    msg.split('\n')[0],
  );
  // MP-B1: draf kini lengkap 38/38 — label PARSIAL hilang dari pesan.
  check('1.13 pesan memuat total, TANPA label PARSIAL (draf lengkap)', msg.includes('Rp98.892.934') && !msg.includes('PARSIAL'));
  check('1.14 pesan memuat sisa budget Rp1.107.066', msg.includes('Rp1.107.066'));
  check('1.15 pesan memuat basis (template + AHSP 2026)', msg.includes('AHSP 2026') && msg.includes('Type 36'));
  check('1.16 pesan TIDAK meminta luas/tanah', !msg.includes('Lengkapi kebutuhan') && !msg.includes('luas bangunan atau ukuran tanah') && !msg.includes('Berapa lantai?'));
  const actions = buildBudgetAdvisoryActions(comp);
  check('1.17 dua tombol Lanjut (utama + 1 alternatif)', actions.length === 2, String(actions.length));
  check('1.18 semua tombol = CREATE_RAB_DIRECT', actions.every((a) => a.action.kind === 'intent' && (a.action as any).intent === 'CREATE_RAB_DIRECT'));
  // Tombol "Lanjut" membangun RAB yang SAMA PERSIS (total identik).
  const repro = actions.every((a) => {
    const param = (a.action as { param: string }).param;
    const built = buildDirectRab(param);
    const shown = comp.fitting.find((o) => o.buildParamText === param);
    return built != null && shown != null && built.generation.totalRabCost === shown.totalRabCost;
  });
  check('1.19 param tombol mereproduksi total persis', repro);
}

/* ------------------------------------------------------------------ */
/* 2 — Registry end-to-end (executeIntent) — Option B: jawaban disusun  */
/* Full AI dari prompt grounding; message = fallback deterministik.     */
/* ------------------------------------------------------------------ */
console.log('== 2 — Registry end-to-end ==');
{
  const res = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(OWNER_Q));
  check('2.1 executeIntent ok', res.ok === true);
  check('2.2 pesan fallback berisi rekomendasi 22 m²', res.message.includes('22 m²') && res.message.includes('Rp98.892.934'));
  check('2.3 pesan fallback TIDAK berisi ringkasan kebutuhan kosong', !res.message.includes('belum disebutkan'));
  check('2.4 dua aksi Lanjut', (res.actions ?? []).length === 2, String((res.actions ?? []).length));
  check('2.5 tanpa aksi Lengkapi kebutuhan', !(res.actions ?? []).some((a) => a.label.includes('Lengkapi kebutuhan')));
  check('2.6 budget tercatat di spek sesi (Rp100jt)', getLastRabIntentSpec()?.budgetIdr === 100_000_000, String(getLastRabIntentSpec()?.budgetIdr));
  check('2.7 fullAiPrompt ada (jawaban disusun Full AI)', typeof res.fullAiPrompt === 'string' && res.fullAiPrompt.length > 0);
  check('2.8 prompt memuat angka grounding persis (budget + total utama)', (res.fullAiPrompt ?? '').includes('Rp100.000.000') && (res.fullAiPrompt ?? '').includes('Rp98.892.934'));
  check('2.9 prompt melarang tool (anti dump katalog)', /jangan memanggil tool/i.test(res.fullAiPrompt ?? ''));
  check('2.10 prompt TIDAK berisi daftar katalog', !(res.fullAiPrompt ?? '').includes('HOUSE-T36-1FL') && !(res.fullAiPrompt ?? '').includes('25 item pekerjaan'));
  check('2.11 grounding: primaryTotal Rp98.892.934', res.budgetAdvisory?.primaryTotal === 98_892_934, String(res.budgetAdvisory?.primaryTotal));
  check('2.12 konteks advisory tersimpan (Rp100jt, 1 lantai)', getLastBudgetAdvisoryContext(null)?.budgetIdr === 100_000_000 && getLastBudgetAdvisoryContext(null)?.floors === 1);
}

/* ------------------------------------------------------------------ */
/* 3 — Echo-first TIDAK berubah (spek disebut → jalur lama)             */
/* ------------------------------------------------------------------ */
console.log('== 3 — Echo-first tidak berubah ==');
{
  // Premis bagian ini adalah keadaan DINGIN (tanpa konteks advisory):
  // bagian 2 baru saja menjalankan advisory Rp100jt dan meninggalkan
  // konteks aktif — tanpa clear, "budget 100jt ingin membuat rumah"
  // (angka telanjang) terbaca sebagai follow-up revisi budget, bukan
  // SUMMARY. Itu perilaku follow-up yang benar di dalam konteks; di
  // sini yang dipin adalah jalur dinginnya.
  clearBudgetAdvisoryContext();
  check(
    '3.1 "buatkan rab rumah type 36 budget 100jt" tetap DIRECT',
    routeIntent('buatkan rab rumah type 36 budget 100jt').intent === 'CREATE_RAB_DIRECT',
  );
  check(
    '3.2 deteksi null bila tipe disebut',
    detectBudgetAdvisoryIntent('buatkan rab rumah type 36 budget 100jt') === null,
  );
  // Fix30-B2 (2026-12-04): pernyataan budget+rumah polos tanpa frasa
  // saran kini merute ke advisory — ukuran/tipe didelegasikan ke AI
  // persis seperti bentuk ber-frasa-saran (kegagalan live Push #30:
  // "budget 300jt rumah 2 lantai" jatuh ke tanya-luas LLM). Pin lama
  // "tetap SUMMARY" diganti; echo-first untuk spek yang DISEBUT
  // (3.1/3.2/3.5–3.7) tidak berubah.
  check(
    '3.3 "budget 100jt ingin membuat rumah" (tanpa frasa saran) → ADVISORY',
    routeIntent('saya ada budget 100jt ingin membuat rumah').intent === 'RAB_BUDGET_ADVISORY',
  );
  check(
    '3.4 deteksi null tanpa frasa saran',
    detectBudgetAdvisoryIntent('saya ada budget 100jt ingin membuat rumah') === null,
  );
  check(
    '3.5 hard test #1 tetap DIRECT ("type 36, kolom 15x15")',
    routeIntent('Buatkan RAB rumah type 36, kolomnya 15x15').intent === 'CREATE_RAB_DIRECT',
  );
  check(
    '3.6 deteksi null bila luas disebut ("luas bangunan 50 m2 ... sebaiknya")',
    detectBudgetAdvisoryIntent('budget 100jt, sebaiknya rumah luas bangunan 50 m2 tipe berapa?') === null,
  );
  check(
    '3.7 deteksi null bila dimensi disebut ("rumah 6x12 ... sebaiknya")',
    detectBudgetAdvisoryIntent('budget 100jt, sebaiknya rumah 6x12 tipe berapa?') === null,
  );
}

/* ------------------------------------------------------------------ */
/* 4 — Budget mustahil (Rp10jt): jujur "belum bisa", bukan karangan     */
/* ------------------------------------------------------------------ */
console.log('== 4 — Budget mustahil Rp10jt ==');
{
  const q = 'saya ada budget 10jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  check('4.1 router = advisory', routeIntent(q).intent === 'RAB_BUDGET_ADVISORY');
  const comp = computeBudgetAdvisory(10_000_000, needsFor(q), null);
  check('4.2 primary null (tidak ada yang muat)', comp.primary === null);
  check('4.3 termurah Type 36 Rp126.271.601', comp.cheapest?.totalRabCost === 126_271_601);
  check('4.4 tangga terkecil 21 m² Rp96.822.860', comp.smallestLadder?.areaM2 === 21 && comp.smallestLadder?.totalRabCost === 96_822_860, JSON.stringify(comp.smallestLadder?.totalRabCost));
  const msg = formatBudgetAdvisoryMessage(comp);
  check('4.5 pesan "belum bisa membangun" + selisih Rp116.271.601', msg.includes('belum bisa membangun') && msg.includes('Rp116.271.601'));
  check('4.6 pesan TIDAK mengarang yang muat', !msg.includes('Anda bisa membangun'));
  const actions = buildBudgetAdvisoryActions(comp);
  check('4.7 aksi: lanjut Type 36 + 21 m² + manual', actions.length === 3 && actions.some((a) => a.label.includes('Mulai manual')));
}

/* ------------------------------------------------------------------ */
/* 5 — Budget muat tipe standar (Rp150jt → Type 45; G1: Type 54 kini   */
/*     Rp162.182.833 > Rp150jt, jadi primary turun ke Type 45)          */
/* ------------------------------------------------------------------ */
console.log('== 5 — Budget muat tipe standar Rp150jt ==');
{
  const q = 'saya ada budget 150jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  const comp = computeBudgetAdvisory(150_000_000, needsFor(q), null);
  check('5.1 primary = Type 45 (45 m²)', comp.primary?.basisType === 45 && comp.primary?.areaM2 === 45, JSON.stringify(comp.primary?.areaM2));
  check('5.2 primary total Rp143.976.769', comp.primary?.totalRabCost === 143_976_769, String(comp.primary?.totalRabCost));
  check('5.3 primary tipe standar (bukan denah diskalakan)', comp.primary?.viaAreaAdaptation === false);
  check('5.4 alternatif Type 45 + Type 36', comp.fitting.some((o) => o.basisType === 45) && comp.fitting.some((o) => o.basisType === 36));
  const msg = formatBudgetAdvisoryMessage(comp);
  check('5.5 frasa ukuran 45 m² dan tipe 45', msg.includes('ukuran 45 m² dan tipe 45'));
}

/* ------------------------------------------------------------------ */
/* 6 — Lantai disebut (2 lantai)                                        */
/* ------------------------------------------------------------------ */
console.log('== 6 — Lantai disebut (2 lantai) ==');
{
  const q = 'budget 200jt, sebaiknya rumah 2 lantai tipe berapa yang bisa saya bangun?';
  const det = detectBudgetAdvisoryIntent(q);
  check('6.1 deteksi lantai 2', det?.floors === 2 && det?.floorsMentioned === true);
  const comp = computeBudgetAdvisory(200_000_000, needsFor(q), det?.floors ?? null);
  // B-01+B-02 (2026-12-02): dinding 2 lantai kini dihargai 2 lantai —
  // T36-2FL Rp243.115.744 > Rp200jt sehingga TIDAK ADA yang muat;
  // jawaban jujur "belum bisa" + termurah nyata (sebelumnya primary
  // T36-2FL Rp199.704.911 karena dinding dihargai 1 lantai).
  check('6.2 primary null (T36-2FL Rp243.115.744 > Rp200jt)', comp.primary === null, JSON.stringify(comp.primary));
  check('6.3 termurah = Type 36 2 lantai Rp243.115.744', comp.cheapest?.basisType === 36 && comp.cheapest?.floors === 2 && comp.cheapest?.totalRabCost === 243_115_744, String(comp.cheapest?.totalRabCost));
  check('6.4 pesan jujur belum bisa + menyebut 2 lantai + Rp243.115.744', formatBudgetAdvisoryMessage(comp).includes('belum bisa') && formatBudgetAdvisoryMessage(comp).includes('2 lantai') && formatBudgetAdvisoryMessage(comp).includes('Rp243.115.744'));
  // 2 lantai Rp130jt: Type 36 2 lantai (243,1jt) tidak muat; tangga
  // terkecil 42 m² (238,2jt) pun tidak muat.
  const comp130 = computeBudgetAdvisory(130_000_000, needsFor(q), 2);
  check('6.5 Rp130jt 2 lantai: primary null', comp130.primary === null);
  check('6.6 tangga terkecil 42 m² Rp238.171.788', comp130.smallestLadder?.areaM2 === 42 && comp130.smallestLadder?.totalRabCost === 238_171_788, JSON.stringify(comp130.smallestLadder?.totalRabCost));
}

/* ------------------------------------------------------------------ */
/* 7 — Penjaga: "full ai" dan DED tidak diambil alih                    */
/* ------------------------------------------------------------------ */
console.log('== 7 — Penjaga full-ai / DED ==');
{
  check(
    '7.1 deteksi null untuk "full ai"',
    detectBudgetAdvisoryIntent('buatkan rab rumah type 36 full ai budget 100jt') === null,
  );
  check(
    '7.2 router "full ai" bukan advisory',
    routeIntent('buatkan rab rumah type 36 full ai budget 100jt').intent !== 'RAB_BUDGET_ADVISORY',
  );
  check(
    '7.3 deteksi null untuk permintaan DED',
    detectBudgetAdvisoryIntent('budget 100jt sebaiknya rumah dari gambar ded tipe berapa yang bisa saya bangun?') === null,
  );
}

/* ------------------------------------------------------------------ */
/* 8 — Tanpa template (3 lantai): jujur, bukan karangan                 */
/* ------------------------------------------------------------------ */
console.log('== 8 — Tanpa template (3 lantai) ==');
{
  const q = 'budget 500jt, sebaiknya rumah 3 lantai tipe berapa yang bisa saya bangun?';
  const det = detectBudgetAdvisoryIntent(q);
  check('8.1 deteksi lantai 3', det?.floors === 3);
  const comp = computeBudgetAdvisory(500_000_000, needsFor(q), det?.floors ?? null);
  check('8.2 tidak ada kandidat (cheapest null)', comp.cheapest === null && comp.candidatesComputed === 0);
  check(
    '8.3 pesan jujur "belum ada template"',
    formatBudgetAdvisoryMessage(comp).includes('belum ada template rumah terdaftar untuk 3 lantai'),
  );
}

/* ------------------------------------------------------------------ */
/* 9 — Follow-up advisory (Option B, 2026-11-28): revisi budget/lantai */
/* di dalam percakapan advisory menghitung ulang; dingin tidak memicu.  */
/* ------------------------------------------------------------------ */
console.log('== 9 — Follow-up advisory (Option B) ==');
{
  // 9.1 Parser budget telanjang (hanya dipakai di dalam konteks).
  check('9.1a "200jt" → Rp200.000.000', parseBareBudgetMention('jika saya ada 200jt?') === 200_000_000);
  check('9.1b "kalau 599jt?" → Rp599.000.000', parseBareBudgetMention('kalau 599jt?') === 599_000_000);
  check('9.1c "1,5 miliar" → Rp1.500.000.000', parseBareBudgetMention('budget 1,5 miliar gimana?') === 1_500_000_000);
  check('9.1d "2 lantai" bukan budget', parseBareBudgetMention('jika 2 lantai?') === null);
  check('9.1e "6x15" bukan budget', parseBareBudgetMention('rumah 6x15') === null);
  check('9.1f "200m" menempel = budget Rp200.000.000 (diubah 2026-11-28: "150m" = 150 juta — keputusan program Inggris; "200m2"/"6x15" tetap bukan budget, lihat 9.1d/9.1e)', parseBareBudgetMention('jika 200m?') === 200_000_000);

  // 9.2 Urutan owner #1: 100jt → "jika saya ada 200jt?" → Type 60.
  // MP-B1 (2026-12-01): Type 70 di atas Rp200jt sehingga primary
  // turun ke Type 60. B-01+B-02 (2026-12-02): Type 60 Rp177.825.448;
  // Type 70 Rp203.076.468 (tetap di atas Rp200jt).
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(OWNER_Q));
  check('9.2a router follow-up 200jt = advisory', routeIntent('jika saya ada 200jt?').intent === 'RAB_BUDGET_ADVISORY');
  const fu200 = detectBudgetAdvisoryFollowUp('jika saya ada 200jt?', getLastBudgetAdvisoryContext(null));
  check('9.2b follow-up budget Rp200.000.000, lantai dibawa (1)', fu200?.budgetIdr === 200_000_000 && fu200?.floors === 1);
  const res200 = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika saya ada 200jt?'));
  check('9.2c fallback 200jt: Type 60 Rp177.825.448', res200.message.includes('60 m²') && res200.message.includes('Rp177.825.448'));
  check('9.2d fallback 200jt TIDAK minta luas/tanah', !res200.message.includes('luas bangunan atau ukuran tanah') && !res200.message.includes('Lengkapi kebutuhan'));
  check('9.2e prompt 200jt memuat angka grounding persis', (res200.fullAiPrompt ?? '').includes('Rp200.000.000') && (res200.fullAiPrompt ?? '').includes('Rp177.825.448'));
  check('9.2f prompt 200jt TIDAK berisi daftar katalog', !(res200.fullAiPrompt ?? '').includes('HOUSE-T36-1FL'));
  check('9.2g grounding 200jt: primaryTotal Rp177.825.448', res200.budgetAdvisory?.primaryTotal === 177_825_448);
  const comp200 = computeBudgetAdvisory(200_000_000, needsFor('jika saya ada 200jt?'), 1);
  const repro200 = (res200.actions ?? []).every((a) => {
    const param = (a.action as { param: string }).param;
    const built = buildDirectRab(param);
    const shown = comp200.fitting.find((o) => o.buildParamText === param);
    return built != null && shown != null && built.generation.totalRabCost === shown.totalRabCost;
  });
  check('9.2h tombol Lanjut 200jt mereproduksi total persis', repro200);

  // 9.3 Urutan owner #2: "jika saya ada 599jt?" → Type 70 (tipe 1
  // lantai terbesar di katalog — tidak ada yang lebih besar).
  // MP-B1: total Type 70 di atas Rp200jt. B-01+B-02 (2026-12-02): Type 70 Rp203.076.468 (tetap muat di Rp599jt).
  check('9.3a router follow-up 599jt = advisory', routeIntent('jika saya ada 599jt?').intent === 'RAB_BUDGET_ADVISORY');
  const res599 = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika saya ada 599jt?'));
  check('9.3b fallback 599jt: Type 70 Rp203.076.468', res599.message.includes('tipe 70') && res599.message.includes('Rp203.076.468'));
  check('9.3c grounding 599jt: primaryTotal Rp203.076.468', res599.budgetAdvisory?.primaryTotal === 203_076_468);

  // 9.4 Urutan owner #3: 300jt → "jika 2 lantai?" → Type 36 (2FL).
  // G2 (2026-12-01): Type 90 (2 lantai) kini Rp335.261.228 > Rp300jt
  // sehingga tidak lagi muat; satu-satunya yang muat = Type 36 (2FL)
  // Rp187.509.637 (72 m²).
  // MP-B1 (2026-12-01): T36 (2FL) kini Rp199.704.911; T90 (2FL)
  // Rp349.000.930 — tetap hanya T36 (2FL) yang muat.
  const Q300 = 'saya ada budget 300jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(Q300));
  check('9.4a router follow-up "jika 2 lantai?" = advisory', routeIntent('jika 2 lantai?').intent === 'RAB_BUDGET_ADVISORY');
  const fu2 = detectBudgetAdvisoryFollowUp('jika 2 lantai?', getLastBudgetAdvisoryContext(null));
  check('9.4b follow-up lantai 2, budget dibawa (Rp300jt)', fu2?.floors === 2 && fu2?.budgetIdr === 300_000_000);
  const res2lt = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika 2 lantai?'));
  check('9.4c fallback 2 lantai: Type 36 (2FL) 72 m² Rp243.115.744', res2lt.message.includes('72 m²') && res2lt.message.includes('Rp243.115.744'));
  check('9.4d prompt 2 lantai memuat total Rp243.115.744', (res2lt.fullAiPrompt ?? '').includes('Rp243.115.744'));
  check('9.4e grounding 2 lantai: primaryTotal Rp243.115.744', res2lt.budgetAdvisory?.primaryTotal === 243_115_744);
  check('9.4f aksi 2 lantai: hanya Type 36 (2FL)', (res2lt.actions ?? []).length === 1 && (res2lt.actions ?? []).some((a) => a.label.includes('Type 36')));

  // 9.5 Gabungan: sesudah 2 lantai, "jika saya ada 150jt?" membawa lantai.
  // G2 (2026-12-01): TIDAK ADA rumah 2 lantai yang muat di Rp150jt —
  // termurah Type 36 2FL Rp187.509.637 (kurang Rp37.509.637); tangga
  // terkecil 42 m² Rp178.646.657 pun masih di atas budget. Jawaban
  // jujur "belum bisa" + primaryTotal null.
  // B-01+B-02 (2026-12-02): termurah T36 2FL Rp243.115.744 (kurang
  // Rp93.115.744); tangga terkecil 42 m² Rp238.171.788.
  const fu150 = detectBudgetAdvisoryFollowUp('jika saya ada 150jt?', getLastBudgetAdvisoryContext(null));
  check('9.5a follow-up 150jt: budget baru, lantai 2 dibawa', fu150?.budgetIdr === 150_000_000 && fu150?.floors === 2);
  const res150 = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('jika saya ada 150jt?'));
  check('9.5b 150jt/2 lantai: TIDAK ADA yang muat (termurah T36 2FL Rp243.115.744; tangga 42 m² Rp238.171.788)', res150.message.includes('belum bisa') && res150.message.includes('Rp243.115.744') && res150.message.includes('Rp238.171.788') && res150.budgetAdvisory?.primaryTotal == null);

  // 9.6 Diskualifikasi follow-up (konteks masih aktif: 150jt/2 lantai).
  check('9.6a jenis baru ("untuk gudang?") bukan follow-up', detectBudgetAdvisoryFollowUp('jika saya ada 200jt untuk gudang?', getLastBudgetAdvisoryContext(null)) === null);
  check('9.6b tipe eksplisit bukan follow-up', detectBudgetAdvisoryFollowUp('jika type 70 200jt?', getLastBudgetAdvisoryContext(null)) === null);
  check('9.6c "full ai" bukan follow-up', detectBudgetAdvisoryFollowUp('jika saya ada 200jt full ai?', getLastBudgetAdvisoryContext(null)) === null);
  check('9.6d dimensi bukan follow-up', detectBudgetAdvisoryFollowUp('jika saya ada 200jt, rumahnya 6x12?', getLastBudgetAdvisoryContext(null)) === null);
  check('9.6e router "untuk gudang?" bukan advisory', routeIntent('jika saya ada 200jt untuk gudang?').intent !== 'RAB_BUDGET_ADVISORY');
  check('9.6f router "full ai" bukan advisory', routeIntent('jika saya ada 200jt full ai?').intent !== 'RAB_BUDGET_ADVISORY');

  // 9.7 Dingin: "200jt" tanpa konteks advisory TIDAK memicu advisory.
  clearBudgetAdvisoryContext();
  check('9.7a konteks bersih sesudah clear', getLastBudgetAdvisoryContext(null) === null);
  check('9.7b follow-up dingin null', detectBudgetAdvisoryFollowUp('jika saya ada 200jt?', getLastBudgetAdvisoryContext(null)) === null);
  check('9.7c router dingin bukan advisory', routeIntent('jika saya ada 200jt?').intent !== 'RAB_BUDGET_ADVISORY');

  // 9.8 Pemeriksaan angka balasan (dipakai view untuk fallback).
  check('9.8a "Rp183.726.930" memuat 183726930', replyContainsFigure('Total RAB Rp183.726.930 (PARSIAL)', 183_726_930));
  check('9.8b "Rp 98.438.199" (spasi) memuat 98438199', replyContainsFigure('Total Rp 98.438.199', 98_438_199));
  check('9.8c "Rp183.726.931" TIDAK memuat 183726930', !replyContainsFigure('Total RAB Rp183.726.931', 183_726_930));
  check('9.8d dump katalog TIDAK memuat total utama', !replyContainsFigure('Rumah Tinggal Sederhana Tipe 36 (1 Lantai) [HOUSE-T36-1FL] — 25 item pekerjaan', 183_726_930));

  // 9.9 Gate kualitas: jawaban tersusun representatif (angka dari data,
  // frasa sesuai prompt) LOLOS gate tanpa draft — bila gate menahannya,
  // Option B akan selalu jatuh ke fallback dan tidak pernah tampil.
  // G1 2026-11-30: angka draf representatif diperbarui ke total baru
  // (70 → Rp191.702.690; per m² 191.702.690/70 = Rp2.738.610; sisa
  // Rp8.297.310; 27 dari 31 item berharga, 4 item sisanya belum berharga).
  // G2 2026-12-01: 30 dari 31 item berharga, 1 item sisanya belum
  // berharga (3 struktur lantai 2 kini berharga pasar BENCHMARK).
  // MP-B1 2026-12-01: primary 200jt kini Type 60 (Type 70 tidak lagi
  // muat). B-01+B-02 (2026-12-02): Type 60 Rp177.825.448; per m²
  // 177.825.448/60 = Rp2.963.757; sisa Rp22.174.552; draf lengkap
  // 38/38 — label PARSIAL hilang dari jawaban.
  const composed200 = `Dengan budget Rp200.000.000, menurut perhitungan saya Anda bisa membangun rumah dengan ukuran 60 m² dan tipe 60 (1 lantai) — Total RAB Rp177.825.448.

Biaya per m²: ±Rp2.963.757/m².
Sisa budget: Rp22.174.552.

Alternatif lain yang juga muat:
• Rumah Type 54 (54 m²), 1 lantai — Rp162.182.833
• Rumah Type 45 (45 m²), 1 lantai — Rp143.976.769

Dihitung dari template parametrik EZRAB (Rumah Tinggal Menengah Tipe 60 (1 Lantai)), AHSP 2026, indeks harga DKI Jakarta (default — lokasi tidak disebutkan).

Asumsi yang saya pakai (koreksi bila berbeda): 1 lantai (asumsi — tidak disebutkan; koreksi bila berbeda); kamar tidur 3 dan kamar mandi 2 mengikuti default template; biaya pembelian tanah tidak termasuk dalam RAB ini.

Mau lanjut dengan yang mana? Pilih di bawah — saya susun RAB lengkapnya.`;
  // Audit pra-push #31: bukti dibangun seperti jalur kirim view
  // (Fix29-B1: requestText + angka advisory engine sebagai
  // extraKnownFigures). Tanpa keduanya, angka per-m² engine adalah
  // angka berjangkar tanpa data di bukti — gerbang yang diperkeras
  // audit ini benar menahannya; dengan bukti produksi jawaban
  // tersusun lolos persis seperti di aplikasi.
  const gateEv = buildQualityGateEvidence({
    draft: null, intake: null, snapshot: null, toolResults: [], projectId: null,
    requestText: 'budget 200jt, sebaiknya rumah tipe berapa yang bisa saya bangun?',
    extraKnownFigures: advisoryGateFigures('budget 200jt, sebaiknya rumah tipe berapa yang bisa saya bangun?'),
  });
  const gateVerdict = checkResponseQuality(composed200, gateEv);
  check('9.9 jawaban tersusun representatif lolos quality gate', gateVerdict.passed === true, JSON.stringify(gateVerdict.violations));

  // 9.10 Prompt grounding untuk kasus tanpa rekomendasi yang muat.
  const q10 = 'saya ada budget 10jt ingin membuat rumah, sebaiknya rumah dengan ukuran berapa dan tipe berapa yang bisa saya bangun?';
  const comp10 = computeBudgetAdvisory(10_000_000, needsFor(q10), null);
  const prompt10 = buildBudgetAdvisoryFullAiPrompt(comp10, q10);
  check('9.10a prompt 10jt jujur "belum cukup" + termurah Rp126.271.601', prompt10.includes('TIDAK ADA') && prompt10.includes('Rp126.271.601'));
  check('9.10b prompt 10jt TIDAK memuat rekomendasi yang muat', !prompt10.includes('Rekomendasi utama:'));
  const comp3lt = computeBudgetAdvisory(500_000_000, needsFor('budget 500jt, sebaiknya rumah 3 lantai tipe berapa yang bisa saya bangun?'), 3);
  const prompt3lt = buildBudgetAdvisoryFullAiPrompt(comp3lt, 'budget 500jt, sebaiknya rumah 3 lantai tipe berapa yang bisa saya bangun?');
  check('9.10c prompt 3 lantai jujur "TIDAK ADA template"', prompt3lt.includes('TIDAK ADA template rumah untuk 3 lantai'));
}

/* ------------------------------------------------------------------ */
/* 10 — Advisory Inggris: urutan owner dalam Bahasa Inggris             */
/* ------------------------------------------------------------------ */
console.log('== 10 — English advisory sequences ==');
{
  // 10.1 Bare parser Inggris: "150m" menempel = 150 juta; "150 m"
  // berjarak = meter; "150m2" = luas.
  check('10.1a "what about 200 million?" → Rp200.000.000', parseBareBudgetMention('what about 200 million?') === 200_000_000);
  check('10.1b "what about 150m?" → Rp150.000.000', parseBareBudgetMention('what about 150m?') === 150_000_000);
  check('10.1c "what about 150 m?" (spaced) bukan budget', parseBareBudgetMention('what about 150 m?') === null);
  check('10.1d "what about 150m2?" (area) bukan budget', parseBareBudgetMention('what about 150m2?') === null);
  check('10.1e "2 floors?" bukan budget', parseBareBudgetMention('2 floors?') === null);

  // 10.2 Urutan Inggris #1: 100M → "what about 200 million?" → Type 60.
  // MP-B1 (2026-12-01): Type 70 di atas Rp200jt; primary turun ke
  // Type 60. B-01+B-02 (2026-12-02): Type 60 Rp177.825.448.
  const q100en = 'i have 100 million, what size and type of house can i build?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q100en));
  check('10.2a router follow-up EN 200M = advisory', routeIntent('what about 200 million?').intent === 'RAB_BUDGET_ADVISORY');
  const fu200en = detectBudgetAdvisoryFollowUp('what about 200 million?', getLastBudgetAdvisoryContext(null));
  check('10.2b follow-up EN budget Rp200.000.000, lantai dibawa (1)', fu200en?.budgetIdr === 200_000_000 && fu200en?.floors === 1);
  const res200en = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('what about 200 million?'));
  check('10.2c fallback EN 200M: Type 60 Rp177.825.448', res200en.message.includes('60 m²') && res200en.message.includes('Rp177.825.448'));
  check('10.2d fallback EN 200M berbahasa Inggris', res200en.message.startsWith('With a budget of Rp200.000.000, according to my calculations'));
  check('10.2e prompt EN 200M memuat angka grounding persis', (res200en.fullAiPrompt ?? '').includes('Rp200.000.000') && (res200en.fullAiPrompt ?? '').includes('Rp177.825.448'));
  check('10.2f prompt EN 200M menjawab dalam Bahasa Inggris', (res200en.fullAiPrompt ?? '').includes('Answer in English'));
  check('10.2g prompt EN 200M TIDAK berisi kode katalog', !(res200en.fullAiPrompt ?? '').includes('HOUSE-T36-1FL'));
  check('10.2h grounding EN 200M: primaryTotal Rp177.825.448', res200en.budgetAdvisory?.primaryTotal === 177_825_448);

  // 10.3 Urutan Inggris #2: 300M → "2 floors?" → Type 36 (2FL).
  // G2 (2026-12-01): Type 90 (2FL) Rp335.261.228 > Rp300jt, tidak muat.
  // B-01+B-02 (2026-12-02): T36 (2FL) kini Rp243.115.744.
  const q300en = 'i have 300 million, what size and type of house can i build?';
  executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor(q300en));
  check('10.3a router follow-up EN "2 floors?" = advisory', routeIntent('2 floors?').intent === 'RAB_BUDGET_ADVISORY');
  const fu2en = detectBudgetAdvisoryFollowUp('2 floors?', getLastBudgetAdvisoryContext(null));
  check('10.3b follow-up EN lantai 2, budget dibawa (Rp300jt)', fu2en?.floors === 2 && fu2en?.budgetIdr === 300_000_000);
  const res2lten = executeIntent('RAB_BUDGET_ADVISORY', undefined, ctxFor('2 floors?'));
  check('10.3c fallback EN 2 floors: Type 36 (2FL) 72 m² Rp243.115.744', res2lten.message.includes('72 m²') && res2lten.message.includes('Rp243.115.744'));
  check('10.3d grounding EN 2 floors: primaryTotal Rp243.115.744', res2lten.budgetAdvisory?.primaryTotal === 243_115_744);

  // 10.4 Diskualifikasi follow-up Inggris (konteks masih aktif).
  check('10.4a jenis baru ("for a warehouse?") bukan follow-up', detectBudgetAdvisoryFollowUp('what about 200 million for a warehouse?', getLastBudgetAdvisoryContext(null)) === null);
  check('10.4b tipe eksplisit bukan follow-up', detectBudgetAdvisoryFollowUp('type 70, 200 million?', getLastBudgetAdvisoryContext(null)) === null);
  clearBudgetAdvisoryContext();
}

console.log(`\nHASIL: ${passed} lulus, ${failed} gagal (total ${passed + failed})`);
if (failed > 0) {
  console.log(`Gagal: ${failures.join(' | ')}`);
  process.exit(1);
}
