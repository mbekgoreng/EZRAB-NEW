import { MasterBuildingTemplate, TemplateAssumption, TemplateParameter, TemplateSpace, TemplateWorkItem, VolumeCalculationResult } from '../schema/types';

/**
 * MASTER TEMPLATE: Rumah Tinggal Sederhana Tipe 36 Satu Lantai
 * Standard Specification: Dinding Hebel 10cm, Atap Rangka Baja Ringan, Keramik 40x40, Plafon Gypsum
 */

const DEFAULT_ASSUMPTIONS_T36: Record<string, TemplateAssumption> = {
  galian_width: {
    assumptionId: 'galian_width',
    label: 'Lebar Galian Pondasi',
    value: 0.8,
    unit: 'm',
    rationale: 'Lebar dasar galian tanah untuk pondasi batu kali standar perumahan 1 lantai.',
    source: 'SNI',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  galian_depth: {
    assumptionId: 'galian_depth',
    label: 'Kedalaman Galian Pondasi',
    value: 0.8,
    unit: 'm',
    rationale: 'Kedalaman tanah keras standar bangunan 1 lantai beban ringan.',
    source: 'SNI',
    confidence: 0.92,
    editable: true,
    requiresConfirmation: false,
  },
  pondasi_height: {
    assumptionId: 'pondasi_height',
    label: 'Tinggi Pondasi Batu Kali',
    value: 0.6,
    unit: 'm',
    rationale: 'Tinggi trapesium pasangan batu kali.',
    source: 'SNI',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  pondasi_top_width: {
    assumptionId: 'pondasi_top_width',
    label: 'Lebar Atas Pondasi Batu Kali',
    value: 0.3,
    unit: 'm',
    rationale: 'Lebar kepala pondasi penumpu sloof 15/20.',
    source: 'SNI',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  pondasi_bottom_width: {
    assumptionId: 'pondasi_bottom_width',
    label: 'Lebar Bawah Pondasi Batu Kali',
    value: 0.6,
    unit: 'm',
    rationale: 'Lebar dasar trapesium pondasi.',
    source: 'SNI',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  sloof_width: {
    assumptionId: 'sloof_width',
    label: 'Lebar Penampang Sloof',
    value: 0.15,
    unit: 'm',
    rationale: 'Lebar sloof standar perumahan 15 cm.',
    source: 'PUPR',
    confidence: 0.98,
    editable: true,
    requiresConfirmation: false,
  },
  sloof_height: {
    assumptionId: 'sloof_height',
    label: 'Tinggi Penampang Sloof',
    value: 0.20,
    unit: 'm',
    rationale: 'Tinggi sloof standar perumahan 20 cm.',
    source: 'PUPR',
    confidence: 0.98,
    editable: true,
    requiresConfirmation: false,
  },
  kolom_size: {
    assumptionId: 'kolom_size',
    label: 'Dimensi Kolom Praktis (Persegi)',
    value: 0.15,
    unit: 'm',
    rationale: 'Kolom praktis beton bertulang 15x15 cm.',
    source: 'PUPR',
    confidence: 0.98,
    editable: true,
    requiresConfirmation: false,
  },
  ring_balok_size: {
    assumptionId: 'ring_balok_size',
    label: 'Dimensi Ring Balok',
    value: 0.15,
    unit: 'm',
    rationale: 'Ring balok penutup dinding 15x15 cm.',
    source: 'PUPR',
    confidence: 0.98,
    editable: true,
    requiresConfirmation: false,
  },
  wall_height: {
    assumptionId: 'wall_height',
    label: 'Tinggi Dinding Bersih',
    value: 3.5,
    unit: 'm',
    rationale: 'Tinggi pasangan dinding dari elevasi lantai ke bawah ring balok.',
    source: 'BEST_PRACTICE',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  roof_slope_angle: {
    assumptionId: 'roof_slope_angle',
    label: 'Sudut Kemiringan Atap (Derajat)',
    value: 30,
    unit: 'deg',
    rationale: 'Kemiringan standar atap genteng metal / spandek untuk drainase air hujan tropis.',
    source: 'PUPR',
    confidence: 0.95,
    editable: true,
    requiresConfirmation: false,
  },
  roof_overhang: {
    assumptionId: 'roof_overhang',
    label: 'Overstek / Teritisan Atap',
    value: 0.8,
    unit: 'm',
    rationale: 'Panjang tritisan keluar dinding untuk pelindung tampias hujan.',
    source: 'BEST_PRACTICE',
    confidence: 0.92,
    editable: true,
    requiresConfirmation: false,
  },
  waste_factor_general: {
    assumptionId: 'waste_factor_general',
    label: 'Faktor Waste Material Standar',
    value: 1.05,
    unit: 'multiplier',
    rationale: 'Toleransi pemotongan dan susut material 5%.',
    source: 'EMPIRICAL_ESTIMATOR',
    confidence: 0.90,
    editable: true,
    requiresConfirmation: false,
  },
};

const DEFAULT_SPACES_T36: TemplateSpace[] = [
  { id: 'sp-1', name: 'Ruang Tamu & Keluarga', defaultLength: 3.0, defaultWidth: 3.0, defaultArea: 9.0 },
  { id: 'sp-2', name: 'Kamar Tidur Utama', defaultLength: 3.0, defaultWidth: 3.0, defaultArea: 9.0 },
  { id: 'sp-3', name: 'Kamar Tidur Anak', defaultLength: 3.0, defaultWidth: 2.5, defaultArea: 7.5 },
  { id: 'sp-4', name: 'Kamar Mandi / WC', defaultLength: 1.5, defaultWidth: 1.5, defaultArea: 2.25, isWetArea: true },
  { id: 'sp-5', name: 'Dapur & Ruang Makan', defaultLength: 3.0, defaultWidth: 2.0, defaultArea: 6.0 },
  { id: 'sp-6', name: 'Teras Depan', defaultLength: 1.5, defaultWidth: 1.5, defaultArea: 2.25 },
];

const DEFAULT_PARAMETERS_T36: Record<string, TemplateParameter> = {
  buildingArea: {
    name: 'buildingArea',
    label: 'Luas Bangunan',
    type: 'area',
    unit: 'm²',
    required: true,
    defaultValue: 36,
    min: 20,
    max: 60,
    description: 'Luas lantai bersih bangunan rumah tinggal.',
    source: 'template_default',
    confidence: 1.0,
  },
  buildingWidth: {
    name: 'buildingWidth',
    label: 'Lebar Bangunan',
    type: 'length',
    unit: 'm',
    required: true,
    defaultValue: 6.0,
    min: 4.0,
    max: 10.0,
    description: 'Lebar muka bangunan (fasad depan).',
    source: 'template_default',
    confidence: 1.0,
  },
  buildingLength: {
    name: 'buildingLength',
    label: 'Panjang Bangunan',
    type: 'length',
    unit: 'm',
    required: true,
    defaultValue: 6.0,
    min: 4.0,
    max: 15.0,
    description: 'Panjang ke belakang bangunan.',
    source: 'template_default',
    confidence: 1.0,
  },
  floorCount: {
    name: 'floorCount',
    label: 'Jumlah Lantai',
    type: 'integer',
    unit: 'lantai',
    required: true,
    defaultValue: 1,
    min: 1,
    max: 1,
    description: 'Jumlah lantai bangunan.',
    source: 'template_default',
    confidence: 1.0,
  },
  bedroomCount: {
    name: 'bedroomCount',
    label: 'Jumlah Kamar Tidur',
    type: 'count',
    unit: 'ruang',
    required: true,
    defaultValue: 2,
    min: 1,
    max: 3,
    description: 'Jumlah kamar tidur.',
    source: 'template_default',
    confidence: 1.0,
  },
  bathroomCount: {
    name: 'bathroomCount',
    label: 'Jumlah Kamar Mandi',
    type: 'count',
    unit: 'ruang',
    required: true,
    defaultValue: 1,
    min: 1,
    max: 2,
    description: 'Jumlah kamar mandi / toilet.',
    source: 'template_default',
    confidence: 1.0,
  },
  wallMaterial: {
    name: 'wallMaterial',
    label: 'Material Dinding',
    type: 'enum',
    required: true,
    defaultValue: 'BATA_RINGAN',
    allowedValues: ['BATA_RINGAN', 'BATA_MERAH', 'BATAKO'],
    description: 'Jenis material pasangan dinding utama.',
    source: 'template_default',
    confidence: 0.95,
  },
  roofCover: {
    name: 'roofCover',
    label: 'Penutup Atap',
    type: 'enum',
    required: true,
    defaultValue: 'GENTENG_METAL',
    allowedValues: ['GENTENG_METAL', 'SPANDEK', 'GENTENG_BETON', 'GENTENG_KERAMIK'],
    description: 'Jenis penutup atap.',
    source: 'template_default',
    confidence: 0.95,
  },
  floorFinish: {
    name: 'floorFinish',
    label: 'Penutup Lantai Utama',
    type: 'enum',
    required: true,
    defaultValue: 'KERAMIK_40X40',
    allowedValues: ['KERAMIK_40X40', 'KERAMIK_50X50', 'GRANIT_60X60'],
    description: 'Jenis penutup lantai ruangan.',
    source: 'template_default',
    confidence: 0.95,
  },
  doorWindowType: {
    name: 'doorWindowType',
    label: 'Tipe Kusen Pintu & Jendela',
    type: 'enum',
    required: true,
    defaultValue: 'ALUMINIUM_4_INCH',
    allowedValues: ['ALUMINIUM_4_INCH', 'KAYU_KAMPER', 'UPVC'],
    description: 'Material kusen pintu dan jendela.',
    source: 'template_default',
    confidence: 0.95,
  },
};

/**
 * KOREKSI B-01+B-02 (2026-12-02, keputusan owner: re-baseline golden
 * 2 lantai disetujui). Luas dinding bersih dihitung PER LANTAI lalu
 * dikalikan jumlah lantai — sebelumnya rule dinding/plester/acian/cat
 * tidak mengenal floorCount sehingga rumah 2 lantai dihargai dinding
 * 1 lantai (qty identik 114 m²). Deduksi bukaan per lantai mengikuti
 * jadwal bukaan (pintu utama 2 m² + pintu kamar 1,8 m²/kamar + pintu
 * KM 1,4 m²/KM + jendela 1,25 m² × (2+kamar)), menggantikan konstanta
 * 12 m² lama. Untuk T36-1FL (2 kamar, 1 KM) jadwal = 12,00 persis
 * sehingga qty 1 lantai tidak berubah. Lantai atas diasumsikan
 * mengikuti tapak yang sama (validasi QS atas luas lantai atas &
 * ring balok per lantai menyusul, sama seperti catatan audit).
 */
function hitungDindingBersih(
  params: Record<string, any>,
  assumptions: Record<string, { value?: unknown }>,
) {
  const w = Number(params.buildingWidth || 6);
  const l = Number(params.buildingLength || 6);
  const floors = Math.max(1, Number(params.floorCount || 1));
  const kamar = Number(params.bedroomCount ?? 2);
  const km = Number(params.bathroomCount ?? 1);
  const totalPanjangDinding = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
  const tinggiDinding = Number(assumptions.wall_height?.value || 3.5);
  const luasKotorPerLantai = totalPanjangDinding * tinggiDinding;
  const luasBukaanPerLantai = 2 + 1.8 * kamar + 1.4 * km + 1.25 * (2 + kamar);
  const luasBersihPerLantai = Math.max(0, luasKotorPerLantai - luasBukaanPerLantai);
  return {
    floors,
    kamar,
    km,
    totalPanjangDinding,
    tinggiDinding,
    luasKotorPerLantai,
    luasBukaanPerLantai,
    luasBersihPerLantai,
    luasBersihTotal: luasBersihPerLantai * floors,
  };
}

export const HOUSE_TYPE_36_WORK_ITEMS: TemplateWorkItem[] = [
  // ===========================================================================
  // 01. PEKERJAAN PERSIAPAN
  // ===========================================================================
  {
    stableId: 't36-persiapan-01',
    wbsCode: '01.01',
    name: 'Pembersihan dan Perataan Lapangan Proyek',
    category: '01_PERSIAPAN',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.2.2.1.9',
        name: 'Pembersihan dan perataan lapangan',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 95,
        matchRationale: 'Standar pembersihan lokasi sebelum konstruksi.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.2.2.1.9',
    quantityRule: (params) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      // Area + 1m working buffer around building
      const qty = (w + 2) * (l + 2);
      return {
        quantity: Math.round(qty * 100) / 100,
        unit: 'm²',
        formula: '(Lebar Bangunan + 2m) × (Panjang Bangunan + 2m)',
        formulaInputs: { buildingWidth: w, buildingLength: l, buffer: 2 },
        assumptionsUsed: ['Buffer kerja 1 meter di sekeliling bangunan.'],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Area Pembersihan',
            formulaString: '(${w} + 2) * (${l} + 2)',
            substitutedValues: { widthWithBuffer: w + 2, lengthWithBuffer: l + 2 },
            result: qty,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-persiapan-02',
    wbsCode: '01.02',
    name: 'Pengukuran dan Pemasangan Bouwplank / Bowplank Kayu',
    category: '01_PERSIAPAN',
    unit: 'm\'',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        // REMEDIASI WS-1 (pemetaan benchmark terverifikasi identitas):
        // kode dikoreksi A.2.2.1.4 -> A.2.2.1.1. Kode lama tidak ditemukan
        // di katalog resmi maupun tabel benchmark engine (PRICE_UNAVAILABLE).
        // A.2.2.1.1 pada tabel benchmark = '1 m Pengukuran dan pemasangan
        // bowplank' — frasa pekerjaan yang sama persis dengan kandidat item
        // ini ('Pengukuran dan Pemasangan Bouwplank'), satuan sama
        // (m' ~= m, keluarga meter lari). Tier tetap BENCHMARK (indikatif),
        // BUKAN harga AHSP resmi.
        ahspCode: 'A.2.2.1.1',
        name: 'Pemasangan Bouwplank',
        source: 'CIPTA_KARYA_2026',
        unit: 'm\'',
        matchScore: 98,
        matchRationale: 'Bouwplank keliling bangunan + offset 1 meter.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.2.2.1.1',
    quantityRule: (params) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const keliling = 2 * ((w + 2) + (l + 2));
      return {
        quantity: Math.round(keliling * 100) / 100,
        unit: 'm\'',
        formula: '2 × ((Lebar + 2m) + (Panjang + 2m))',
        formulaInputs: { buildingWidth: w, buildingLength: l, offset: 1 },
        assumptionsUsed: ['Bouwplank dipasang 1 meter keluar as dinding luar.'],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Keliling Bouwplank',
            formulaString: '2 * ((${w} + 2) + (${l} + 2))',
            substitutedValues: { wOffset: w + 2, lOffset: l + 2 },
            result: keliling,
            unit: 'm\'',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 02. PEKERJAAN TANAH & PONDASI
  // ===========================================================================
  {
    stableId: 't36-tanah-01',
    wbsCode: '02.01',
    name: 'Galian Tanah Pondasi Batu Kali (Kedalaman s.d 1m)',
    category: '02_TANAH',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.2.3.1.1',
        name: 'Penggalian 1 m3 tanah biasa sedalam 1 m',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 96,
        matchRationale: 'Galian manual pondasi lajur bangunan perumahan.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.2.3.1.1',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      // Total panjang as pondasi: keliling luar + sekat ruangan = 2*(w+l) + 1.5*w + 0.5*l = ~42m
      const totalPanjangPondasi = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const lebarGalian = Number(assumptions.galian_width?.value || 0.8);
      const dalamGalian = Number(assumptions.galian_depth?.value || 0.8);

      const vol = totalPanjangPondasi * lebarGalian * dalamGalian;
      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Total Panjang As Pondasi × Lebar Galian × Kedalaman Galian',
        formulaInputs: { totalPanjangPondasi, lebarGalian, dalamGalian },
        assumptionsUsed: ['Panjang as pondasi mencakup keliling dan partisi ruangan interior.'],
        status: 'calculated',
        confidence: 0.90,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Galian Tanah',
            formulaString: '${totalPanjangPondasi}m * ${lebarGalian}m * ${dalamGalian}m',
            substitutedValues: { totalPanjangPondasi, lebarGalian, dalamGalian },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-tanah-02',
    wbsCode: '02.02',
    name: 'Urugan Pasir Bawah Pondasi Tebal 5 cm',
    category: '02_TANAH',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.2.3.1.11',
        name: 'Pengurugan 1 m3 dengan pasir urug',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 94,
        matchRationale: 'Lapisan perataan pasir urug bawah pondasi.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.2.3.1.11',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjangPondasi = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const lebarGalian = Number(assumptions.galian_width?.value || 0.8);
      const tebalPasir = 0.05;

      const vol = totalPanjangPondasi * lebarGalian * tebalPasir;
      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Panjang Pondasi × Lebar Galian × Tebal Pasir (0.05m)',
        formulaInputs: { totalPanjangPondasi, lebarGalian, tebalPasir },
        assumptionsUsed: ['Tebal urugan pasir 5 cm.'],
        status: 'calculated',
        confidence: 0.92,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Pasir Urug Pondasi',
            formulaString: '${totalPanjangPondasi} * ${lebarGalian} * 0.05',
            substitutedValues: { totalPanjangPondasi, lebarGalian, tebalPasir },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-pondasi-01',
    wbsCode: '03.01',
    name: 'Pasangan Pondasi Batu Kali Belah 1:5',
    category: '03_PONDASI',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.3.2.1.2',
        name: 'Pemasangan 1 m3 pondasi batu belah campuran 1SP : 5PP',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 98,
        matchRationale: 'Pondasi lajur batu belah penumpu dinding 1 lantai.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.3.2.1.2',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjangPondasi = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const a = Number(assumptions.pondasi_top_width?.value || 0.3);
      const b = Number(assumptions.pondasi_bottom_width?.value || 0.6);
      const t = Number(assumptions.pondasi_height?.value || 0.6);

      const luasPenampang = ((a + b) / 2) * t;
      const vol = totalPanjangPondasi * luasPenampang;

      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Panjang Pondasi × [((Lebar Atas + Lebar Bawah) / 2) × Tinggi]',
        formulaInputs: { totalPanjangPondasi, topWidth: a, bottomWidth: b, height: t },
        assumptionsUsed: ['Penampang trapesium batu kali standar.'],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Trapesium Penampang',
            formulaString: '((${a} + ${b}) / 2) * ${t}',
            substitutedValues: { a, b, t },
            result: luasPenampang,
            unit: 'm²',
          },
          {
            step: 'Hitung Volume Total Batu Kali',
            formulaString: '${totalPanjangPondasi} * ${luasPenampang}',
            substitutedValues: { totalPanjangPondasi, luasPenampang },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 04. PEKERJAAN STRUKTUR BETON BERTULANG
  // ===========================================================================
  {
    stableId: 't36-struktur-01',
    wbsCode: '04.01',
    name: 'Beton Sloof Praktis 15/20 cm Bertulang K-225',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.28',
        name: 'Pembuatan 1 m3 sloof beton bertulang (200 kg besi + bekisting)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 96,
        matchRationale: 'Sloof pengikat pondasi dan perata beban dinding.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.28',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjangSloof = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const b = Number(assumptions.sloof_width?.value || 0.15);
      const h = Number(assumptions.sloof_height?.value || 0.20);
      const vol = totalPanjangSloof * b * h;

      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Panjang Sloof × Lebar Sloof (0.15m) × Tinggi Sloof (0.20m)',
        formulaInputs: { totalPanjangSloof, width: b, height: h },
        assumptionsUsed: ['Dimensi sloof 15x20 cm.'],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Beton Sloof',
            formulaString: '${totalPanjangSloof} * ${b} * ${h}',
            substitutedValues: { totalPanjangSloof, b, h },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-struktur-02',
    wbsCode: '04.02',
    name: 'Beton Kolom Praktis 15/15 cm Bertulang K-225',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.35',
        name: 'Pembuatan 1 m3 kolom praktis beton bertulang (11x11 sd 15x15)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 98,
        matchRationale: 'Kolom praktis pengaku dinding setiap pertemuan & sudut.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.35',
    quantityRule: (params, assumptions) => {
      // G1 (2026-11-30): jumlah titik kolom DISKALAKAN dari panjang dinding
      // (dulu konstanta 12 — blocker FORMULA_UNVERIFIED S6): satu titik
      // kolom praktis per ±3 m panjang dinding (sudut luar + pertemuan
      // partisi dalam), minimum 4 titik sudut. Tipe 36 tetap 12 titik
      // (panjang dinding 36 m / 3) sehingga total tipe 36 tidak bergerak
      // oleh penskalaan ini.
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjangDinding = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const jumlahTitik = Math.max(4, Math.round(totalPanjangDinding / 3));
      const tinggiKolom = Number(assumptions.wall_height?.value || 3.5);
      const size = Number(assumptions.kolom_size?.value || 0.15);
      const vol = jumlahTitik * (size * size * tinggiKolom);

      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: `Jumlah Titik Kolom (${jumlahTitik}) × (${size}m × ${size}m × Tinggi Dinding)`,
        formulaInputs: { jumlahTitik, size, tinggiKolom, totalPanjangDinding },
        assumptionsUsed: [
          `Jumlah titik kolom praktis ${jumlahTitik} titik — satu titik per ±3 m panjang dinding (${totalPanjangDinding} m: keliling luar + partisi dalam), minimum 4 titik sudut.`,
        ],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Total Kolom Praktis',
            formulaString: '${jumlahTitik} * (${size} * ${size} * ${tinggiKolom})',
            substitutedValues: { jumlahTitik, size, tinggiKolom },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-struktur-03',
    wbsCode: '04.03',
    name: 'Beton Ring Balok 15/15 cm Bertulang K-225',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.36',
        name: 'Pembuatan 1 m3 ring balok beton bertulang (15x15 cm)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 98,
        matchRationale: 'Ring balok pengikat atas penumpu kuda-kuda.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.36',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjang = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const size = Number(assumptions.ring_balok_size?.value || 0.15);
      const vol = totalPanjang * size * size;

      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Panjang Ring Balok × 0.15m × 0.15m',
        formulaInputs: { totalPanjang, size },
        assumptionsUsed: ['Dimensi ring balok 15x15 cm.'],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Beton Ring Balok',
            formulaString: '${totalPanjang} * ${size} * ${size}',
            substitutedValues: { totalPanjang, size },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 04. PEKERJAAN STRUKTUR BETON BERTULANG — LANTAI 2 (G1 2026-11-30)
  // Tiga item ini HILANG dari daftar bersama (temuan audit §3.1): pelat
  // lantai 2, balok lantai, dan tangga. Ketiganya hanya berlaku pada rumah
  // ≥2 lantai. FIX37-8 (kegagalan live Push #37): pada 1 lantai ketiganya
  // dulu tampil sebagai baris volume 0 / Rp0 di RAB 1 lantai — kini
  // quantityRule-nya berstatus 'not_applicable' dan engine MENGELUARKAN
  // item tidak berlaku dari hasil generate (mekanisme eksklusi
  // kondisional engine; daftar bersama tetap konsisten di ke-8 template).
  // Harga: kode A.4.1.1.6/7/8 adalah kode patokan katalog — TIDAK ada tarif
  // resmi di katalog AHSP resmi 2026 (katalog resmi hanya punya komponen
  // bekisting/tuang pelat/balok/tangga, bukan analisis komposit per m³-nya).
  // HARGA PASAR (keputusan owner 2026-12-01, Pilihan A — MARKET_REFERENCE,
  // BUKAN harga resmi AHSP): balok Rp4.478.641/m³, pelat Rp4.478.641/m³,
  // tangga Rp6.586.763/m³, ditempel di tabel benchmark engine
  // (AHSP_BENCHMARK_RATES, source MARKET_ESTIMATE_2026) sehingga engine
  // meresolusi ketiganya sebagai BENCHMARK/isFabricated — tampil "(est.)"
  // di chat/picker, BUKAN sebagai harga resmi. Sumber: RAB Gedung
  // Pertunjukan (balok/pelat Rp4.478.641, tangga Rp6.586.763); cek silang
  // RAB Renovasi Rumah 2 Lantai 2023 (rata-rata Rp3.000.000/m³) dan HPS
  // RSUD Soeselo Tegal 2020 (tangga ±Rp6,7 jt/m³, konsisten).
  // ===========================================================================
  {
    stableId: 't36-struktur-04',
    wbsCode: '04.04',
    name: 'Beton Balok Lantai / Balok Induk 20/30 cm Bertulang K-225',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.6',
        name: 'Beton balok gantung / ringbalk bertulang',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 96,
        matchRationale: 'Kode patokan katalog untuk balok gantung; item ini mencakup balok induk lantai 2 (ring balok atap sudah item 04.03 tersendiri). Harga PASAR Rp4.478.641/m³ (MARKET_REFERENCE — keputusan owner 2026-12-01, Pilihan A; sumber RAB Gedung Pertunjukan; BUKAN harga resmi AHSP).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.6',
    quantityRule: (params, assumptions) => {
      const floors = Number(params.floorCount || 1);
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const totalPanjangBalok = (2 * (w + l)) + (1.5 * w) + (0.5 * l);
      const bw = Number(assumptions.balok_lantai_width?.value || 0.20);
      const bh = Number(assumptions.balok_lantai_height?.value || 0.30);
      const vol = floors >= 2 ? totalPanjangBalok * bw * bh : 0;
      return {
        quantity: Math.round(vol * 100) / 100,
        unit: 'm³',
        formula: 'Panjang Balok Lantai × Lebar Balok × Tinggi Balok (0 bila 1 lantai)',
        formulaInputs: { totalPanjangBalok, width: bw, height: bh, floorCount: floors },
        assumptionsUsed: [
          'Balok lantai / balok induk hanya ada pada rumah ≥2 lantai (penumpu pelat lantai 2) — pada 1 lantai volume 0.',
          `Penampang balok ${bw}×${bh} m dari asumsi balok_lantai template (ruko 20/40 cm, rumah 2 lantai 20/30 cm); fallback 20/30 cm bila template tidak mendeklarasikannya.`,
          'Panjang balok mengikuti pola sloof/ring balok (keliling luar + partisi dalam).',
        ],
        // FIX37-8: pada 1 lantai item ini TIDAK BERLAKU — engine
        // mengeluarkannya dari RAB (bukan baris volume 0 / Rp0).
        status: floors >= 2 ? 'calculated' : 'not_applicable',
        confidence: floors >= 2 ? 0.92 : 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Beton Balok Lantai',
            formulaString: floors >= 2 ? '${totalPanjangBalok} * ${bw} * ${bh}' : '0 (rumah 1 lantai: tanpa balok lantai)',
            substitutedValues: { totalPanjangBalok, bw, bh, floors },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-struktur-05',
    wbsCode: '04.05',
    name: 'Pelat Lantai 2 Beton Bertulang Tebal 12 cm',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['buildingArea', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.7',
        name: 'Pelat Lantai Beton Bertulang Bondek t=12 cm',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 96,
        matchRationale: 'Kode patokan katalog untuk pelat lantai Bondek t=12 cm; tebal sesuai asumsi slab_thickness template. Harga PASAR Rp4.478.641/m³ (MARKET_REFERENCE — keputusan owner 2026-12-01, Pilihan A; sumber RAB Gedung Pertunjukan; BUKAN harga resmi AHSP).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.7',
    quantityRule: (params, assumptions) => {
      const floors = Number(params.floorCount || 1);
      const area = Number(params.buildingArea || 36);
      const tebal = Number(assumptions.slab_thickness?.value || 0.12);
      // Luas pelat = porsi lantai atas dari luas total (tiap lantai dianggap
      // seluas tapak yang sama; patokan katalog memakai faktor 0,45 dari luas
      // total — nilai ini seorde dan parametrik terhadap jumlah lantai).
      const luasPelat = floors >= 2 ? (area * (floors - 1)) / floors : 0;
      const vol = Math.round(luasPelat * tebal * 100) / 100;
      return {
        quantity: vol,
        unit: 'm³',
        formula: 'Luas Bangunan × ((Lantai − 1) / Lantai) × Tebal Pelat 0,12 m',
        formulaInputs: { buildingArea: area, floorCount: floors, luasPelat, tebalPelat: tebal },
        assumptionsUsed: [
          'Luas pelat = porsi lantai atas dari luas total; lubang tangga tidak dikurangkan (sama seperti patokan katalog).',
          `Tebal pelat ${tebal} m dari asumsi slab_thickness template (fallback 0,12 m SNI 2847).`,
          'Tidak ada pelat lantai 2 pada rumah 1 lantai — volume 0.',
        ],
        // FIX37-8: pada 1 lantai item ini TIDAK BERLAKU — engine
        // mengeluarkannya dari RAB (bukan baris volume 0 / Rp0).
        status: floors >= 2 ? 'calculated' : 'not_applicable',
        confidence: floors >= 2 ? 0.94 : 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Pelat Lantai 2',
            formulaString: floors >= 2 ? '(${area} * ${floors - 1} / ${floors}) * ${tebal}' : '0 (rumah 1 lantai: tanpa pelat lantai 2)',
            substitutedValues: { area, floors, luasPelat, tebal },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-struktur-06',
    wbsCode: '04.06',
    name: 'Beton Tangga Bertulang K-250 (1 Unit Tangga Antar Lantai)',
    category: '04_STRUKTUR_BETON',
    unit: 'm³',
    requiredInputs: ['floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.8',
        name: 'Beton Tangga Bertulang K-250',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 97,
        matchRationale: 'Kode patokan katalog untuk beton tangga bertulang K-250. Harga PASAR Rp6.586.763/m³ (MARKET_REFERENCE — keputusan owner 2026-12-01, Pilihan A; sumber RAB Gedung Pertunjukan; BUKAN harga resmi AHSP).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.8',
    quantityRule: (params) => {
      const floors = Number(params.floorCount || 1);
      const jumlahTangga = Math.max(0, floors - 1);
      const volPerTangga = 2.5;
      const vol = Math.round(jumlahTangga * volPerTangga * 100) / 100;
      return {
        quantity: vol,
        unit: 'm³',
        formula: '(Jumlah Lantai − 1) × 2,5 m³ per Unit Tangga',
        formulaInputs: { floorCount: floors, jumlahTangga, volPerTangga },
        assumptionsUsed: [
          'Volume tipikal 1 unit tangga beton bertulang 2,5 m³ mengikuti patokan katalog (1 flight + bordes, lebar ±1 m) — belum diturunkan dari tinggi lantai karena template tidak punya parameter anak tangga.',
          'Tidak ada tangga pada rumah 1 lantai — volume 0.',
        ],
        // FIX37-8: pada 1 lantai item ini TIDAK BERLAKU — engine
        // mengeluarkannya dari RAB (bukan baris volume 0 / Rp0).
        status: floors >= 2 ? 'calculated' : 'not_applicable',
        confidence: floors >= 2 ? 0.90 : 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Volume Beton Tangga',
            formulaString: floors >= 2 ? '(${floors} - 1) * 2.5' : '0 (rumah 1 lantai: tanpa tangga)',
            substitutedValues: { floors, jumlahTangga, volPerTangga },
            result: vol,
            unit: 'm³',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 05. PEKERJAAN DINDING, PLESTERAN & ACIAN
  // ===========================================================================
  {
    stableId: 't36-dinding-01',
    wbsCode: '05.01',
    name: 'Pasangan Dinding Bata Ringan (Hebel) Tebal 10 cm + Perekat Mortar',
    category: '05_DINDING',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.4.1.1',
        name: 'Pemasangan 1 m2 dinding bata ringan tebal 10 cm dengan mortar siap pakai',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 99,
        matchRationale: 'Dinding bata ringan hebel modern presisi tinggi.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.4.1.1',
    quantityRule: (params, assumptions) => {
      const d = hitungDindingBersih(params, assumptions);
      const luasBersih = d.luasBersihTotal;

      return {
        quantity: Math.round(luasBersih * 100) / 100,
        unit: 'm²',
        formula: '((Total Panjang Dinding × Tinggi Dinding) − Luas Bukaan per Lantai) × Jumlah Lantai',
        formulaInputs: {
          totalPanjangDinding: d.totalPanjangDinding,
          tinggiDinding: d.tinggiDinding,
          luasKotorPerLantai: d.luasKotorPerLantai,
          luasBukaanPerLantai: d.luasBukaanPerLantai,
          luasBersihPerLantai: d.luasBersihPerLantai,
          floorCount: d.floors,
        },
        assumptionsUsed: [
          `Deduksi bukaan pintu dan jendela ${d.luasBukaanPerLantai.toFixed(2)} m² per lantai (jadwal bukaan: pintu utama 2 m² + pintu kamar 1,8 m² × ${d.kamar} + pintu KM 1,4 m² × ${d.km} + jendela 1,25 m² × (2+${d.kamar})).`,
          `Dinding dihitung per lantai × ${d.floors} lantai (tapak sama tiap lantai).`,
        ],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Kotor Dinding per Lantai',
            formulaString: '${totalPanjangDinding} * ${tinggiDinding}',
            substitutedValues: { totalPanjangDinding: d.totalPanjangDinding, tinggiDinding: d.tinggiDinding },
            result: d.luasKotorPerLantai,
            unit: 'm²',
          },
          {
            step: 'Kurangi Luas Bukaan Pintu & Jendela per Lantai',
            formulaString: '${luasKotorPerLantai} - ${luasBukaanPerLantai}',
            substitutedValues: { luasKotorPerLantai: d.luasKotorPerLantai, luasBukaanPerLantai: d.luasBukaanPerLantai },
            result: d.luasBersihPerLantai,
            unit: 'm²',
          },
          {
            step: 'Kalikan Jumlah Lantai',
            formulaString: '${luasBersihPerLantai} * ${floorCount}',
            substitutedValues: { luasBersihPerLantai: d.luasBersihPerLantai, floorCount: d.floors },
            result: luasBersih,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-dinding-02',
    wbsCode: '06.01',
    name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)',
    category: '06_PLESTERAN_ACIAN',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        // KOREKSI KODE 2026-10-26: A.4.4.2.4 (legacy) tidak ada di katalog
        // AHSP 2026 maupun peta benchmark mesin → selalu "Belum ada harga".
        // Padanan resmi: 3.7.4 (plesteran 1SP:4PP tebal 15 mm, OFFICIAL).
        ahspCode: '3.7.4',
        name: 'Pemasangan 1 m2 plesteran 1SP : 4PP tebal 15 mm',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Plesteran dinding bata 2 sisi luar dan dalam.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: '3.7.4',
    quantityRule: (params, assumptions) => {
      const d = hitungDindingBersih(params, assumptions);
      const luasBersih1Sisi = d.luasBersihTotal;
      const luas2Sisi = luasBersih1Sisi * 2;

      return {
        quantity: Math.round(luas2Sisi * 100) / 100,
        unit: 'm²',
        formula: 'Luas Bersih Pasangan Dinding (semua lantai) × 2 Sisi',
        formulaInputs: { luasBersih1Sisi, multiplier: 2, floorCount: d.floors },
        assumptionsUsed: [
          'Plesteran diterapkan pada kedua sisi dinding (interior & eksterior).',
          `Luas dinding bersih mengikuti pasangan dinding per lantai × ${d.floors} lantai.`,
        ],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Plesteran 2 Sisi',
            formulaString: '${luasBersih1Sisi} * 2',
            substitutedValues: { luasBersih1Sisi },
            result: luas2Sisi,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-dinding-03',
    wbsCode: '06.02',
    name: 'Acian Dinding Semen Instan (2 Sisi)',
    category: '06_PLESTERAN_ACIAN',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.4.2.27',
        name: 'Pemasangan 1 m2 acian',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Acian halus siap cat.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.4.2.27',
    quantityRule: (params, assumptions) => {
      const d = hitungDindingBersih(params, assumptions);
      const luasBersih1Sisi = d.luasBersihTotal;
      const luas2Sisi = luasBersih1Sisi * 2;

      return {
        quantity: Math.round(luas2Sisi * 100) / 100,
        unit: 'm²',
        formula: 'Luas Bersih Pasangan Dinding (semua lantai) × 2 Sisi',
        formulaInputs: { luasBersih1Sisi, multiplier: 2, floorCount: d.floors },
        assumptionsUsed: [
          'Acian diterapkan di atas plesteran 2 sisi.',
          `Luas dinding bersih mengikuti pasangan dinding per lantai × ${d.floors} lantai.`,
        ],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Acian 2 Sisi',
            formulaString: '${luasBersih1Sisi} * 2',
            substitutedValues: { luasBersih1Sisi },
            result: luas2Sisi,
            unit: 'm²',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 07. PEKERJAAN LANTAI & PENUTUP LANTAI
  // ===========================================================================
  {
    stableId: 't36-lantai-01',
    wbsCode: '07.01',
    name: 'Rabat Beton Lantai Kerja Tebal 5 cm',
    category: '07_LANTAI',
    // REMEDIASI S1 (UNIT_MISMATCH): satuan item adalah m³, BUKAN m².
    // Bukti dari data sumber template sendiri: (1) nama item menyatakan
    // 'Tebal 5 cm'; (2) nama kandidat AHSP menyatakan 'Pembuatan 1 m3 lantai
    // kerja ...' — tarif A.4.1.1.1 adalah per m³. Perilaku lama mengalikan
    // luas m² langsung ke tarif per m³ (50 m² x Rp890.000 = Rp44.500.000).
    // Kini volume = luas x ketebalan 0,05 m (2,5 m³ untuk 50 m²).
    unit: 'm³',
    requiredInputs: ['buildingArea'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.1.1.1',
        name: 'Pembuatan 1 m3 lantai kerja beton mutu f\'c = 7,4 MPa (K-100)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm³',
        matchScore: 92,
        matchRationale: 'Lantai kerja perata bawah keramik tebal 5cm.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.1.1.1',
    quantityRule: (params) => {
      const area = Number(params.buildingArea || 36);
      // Ketebalan 5 cm dinyatakan eksplisit pada nama/spesifikasi item
      // template ini ('Rabat Beton Lantai Kerja Tebal 5 cm') — bukan tebakan.
      const tebalRabat = 0.05;
      const volume = Math.round(area * tebalRabat * 100) / 100;
      return {
        quantity: volume,
        unit: 'm³',
        formula: 'Luas Lantai Bangunan × Tebal Rabat 0,05 m',
        formulaInputs: { buildingArea: area, tebalRabat },
        assumptionsUsed: [
          'Ketebalan rabat 5 cm sesuai nama/spesifikasi item template; tarif A.4.1.1.1 berlaku per m³ sehingga volume dihitung dalam m³ (luas × 0,05 m).',
        ],
        status: 'calculated',
        confidence: 0.98,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Volume Rabat Beton (Luas x Tebal)',
            formulaString: '${area} * ${tebalRabat}',
            substitutedValues: { area, tebalRabat },
            result: volume,
            unit: 'm³',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-lantai-02',
    wbsCode: '07.02',
    name: 'Pasangan Penutup Lantai Keramik 40x40 cm Standar',
    category: '07_LANTAI',
    unit: 'm²',
    requiredInputs: ['buildingArea'],
    ahspCandidates: [
      {
        // REMEDIASI WS-1 (pemetaan benchmark terverifikasi identitas):
        // kode dikoreksi A.4.4.3.35 -> A.4.4.3.3. Kode lama tidak ditemukan
        // di katalog resmi maupun tabel benchmark engine (PRICE_UNAVAILABLE).
        // A.4.4.3.3 pada tabel benchmark = '1 m2 Pasang lantai keramik
        // 40x40 / 50x50 cm' — pekerjaan yang sama (pasang lantai keramik
        // per m2) dan ukuran 40x40 cm item ini tercantum eksplisit dalam
        // cakupan ukuran entri tarif tersebut. Tier BENCHMARK, bukan resmi.
        ahspCode: 'A.4.4.3.3',
        name: 'Pemasangan 1 m2 lantai keramik ukuran 40 cm x 40 cm',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Keramik lantai ruangan utama dan kamar tidur.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.4.3.3',
    quantityRule: (params, _assumptions, spaces) => {
      const area = Number(params.buildingArea || 36);
      const bathroomCount = Number(params.bathroomCount || 1);
      // REMEDIASI WS-1 (S6a): luas per kamar mandi dibaca dari data ruang
      // (spaces) template AKTIF, bukan konstanta 2,25 m². Konstanta lama
      // adalah ukuran KM tipe 36 (1,5 x 1,5), sehingga template yang
      // mendeklarasikan KM berbeda di spaces-nya sendiri (T45/T70: 3,0 m²)
      // terhitung tidak konsisten dengan datanya sendiri. Fallback 2,25
      // hanya dipakai bila template tidak mendeklarasikan ruang basah.
      // Pengurangan kini juga mengikuti jumlah kamar mandi (konsisten
      // dengan item 07.03) agar bidang lantai tidak terhitung ganda.
      const wetSpace = (spaces ?? []).find((s) => s.isWetArea);
      const kmAreaPerUnit = wetSpace
        ? (wetSpace.defaultArea ?? wetSpace.defaultLength * wetSpace.defaultWidth)
        : 2.25;
      const totalKmArea = bathroomCount * kmAreaPerUnit;
      const areaKering = area - totalKmArea;
      return {
        quantity: Math.round(areaKering * 100) / 100,
        unit: 'm²',
        formula: 'Luas Lantai Bersih Ruang Kering (Luas Total − Luas KM)',
        formulaInputs: { buildingArea: area, bathroomCount, kmAreaPerUnit, kmArea: totalKmArea },
        assumptionsUsed: [
          'Area kamar mandi dipisahkan menggunakan keramik anti-slip.',
          `Luas per kamar mandi ${kmAreaPerUnit} m² dibaca dari data ruang (spaces) template aktif.`,
        ],
        status: 'calculated',
        confidence: 0.96,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Keramik Ruang Kering',
            formulaString: '${area} - (${bathroomCount} x ${kmAreaPerUnit})',
            substitutedValues: { area, bathroomCount, kmAreaPerUnit, totalKmArea },
            result: areaKering,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-lantai-03',
    wbsCode: '07.03',
    name: 'Pasangan Keramik Lantai Kamar Mandi 20x20 cm (Anti Slip)',
    category: '07_LANTAI',
    unit: 'm²',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        // KOREKSI KODE 2026-10-26: A.4.4.3.31 (legacy) tidak ada di katalog
        // AHSP 2026 maupun peta benchmark mesin. Padanan resmi: 3.9.8.9
        // (lantai keramik 20x20 Unpolished = finishing matte untuk lantai
        // basah; produk tekstur anti-slip bersertifikat khusus akan berbeda
        // harga dan perlu diputuskan owner bila diminta).
        ahspCode: '3.9.8.9',
        name: 'Pemasangan 1 m2 lantai keramik uk. 20x20 cm (1SP : 2PP) Unpolished',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Keramik kasar tekstur anti slip kamar mandi.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: '3.9.8.9',
    quantityRule: (params, _assumptions, spaces) => {
      const count = Number(params.bathroomCount || 1);
      // REMEDIASI WS-1 (S6a): luas per kamar mandi dari data ruang (spaces)
      // template AKTIF — lihat catatan pada item 07.02. Tipe 36 tetap
      // 2,25 m² (1,5 x 1,5 dari spaces-nya sendiri); T45/T70 menjadi
      // 3,0 m² sesuai deklarasi spaces masing-masing.
      const wetSpace = (spaces ?? []).find((s) => s.isWetArea);
      const kmAreaPerUnit = wetSpace
        ? (wetSpace.defaultArea ?? wetSpace.defaultLength * wetSpace.defaultWidth)
        : 2.25;
      const areaKM = count * kmAreaPerUnit;
      return {
        quantity: areaKM,
        unit: 'm²',
        formula: `Jumlah Kamar Mandi × ${kmAreaPerUnit} m² (luas KM dari data ruang template)`,
        formulaInputs: { bathroomCount: count, kmAreaPerUnit, defaultAreaPerKM: kmAreaPerUnit },
        assumptionsUsed: [
          wetSpace
            ? `Dimensi kamar mandi ${wetSpace.defaultLength} × ${wetSpace.defaultWidth} m sesuai data ruang template aktif.`
            : 'Dimensi kamar mandi standar 1.5 × 1.5 m (template tidak mendeklarasikan ruang basah).',
        ],
        status: 'calculated',
        confidence: 0.98,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Keramik Lantai KM',
            formulaString: '${count} * ${kmAreaPerUnit}',
            substitutedValues: { count, kmAreaPerUnit },
            result: areaKM,
            unit: 'm²',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 08. PEKERJAAN PLAFON
  // ===========================================================================
  {
    stableId: 't36-plafon-01',
    wbsCode: '08.01',
    name: 'Plafon Gypsum Board 9 mm + Rangka Hollow Galvanis 40x40 & 20x40',
    category: '08_PLAFON',
    unit: 'm²',
    requiredInputs: ['buildingArea'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.5.1.7',
        name: 'Pemasangan 1 m2 langit-langit gypsum board tebal 9 mm rangka hollow',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 99,
        matchRationale: 'Plafon gypsum rangka hollow standar perumahan modern.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.5.1.7',
    quantityRule: (params) => {
      const area = Number(params.buildingArea || 36);
      return {
        quantity: area,
        unit: 'm²',
        formula: 'Luas Lantai Bangunan (36 m²)',
        formulaInputs: { buildingArea: area },
        assumptionsUsed: ['Plafon menutup seluruh denah ruangan horizontal.'],
        status: 'calculated',
        confidence: 0.98,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Plafon',
            formulaString: '${area}',
            substitutedValues: { area },
            result: area,
            unit: 'm²',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 09. PEKERJAAN ATAP
  // ===========================================================================
  {
    stableId: 't36-atap-01',
    wbsCode: '09.01',
    name: 'Rangka Atap Kuda-Kuda Baja Ringan C75.75 + Reng U32',
    category: '09_ATAP',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        // REMEDIASI WS-1 (pemetaan benchmark terverifikasi identitas):
        // kode dikoreksi A.4.2.1.22 -> A.4.5.2.3. Kode lama tidak ditemukan
        // di katalog resmi maupun tabel benchmark engine (PRICE_UNAVAILABLE).
        // A.4.5.2.3 pada tabel benchmark = '1 m2 Rangka atap baja ringan
        // profil C75/0.75' — pekerjaan yang sama (rangka atap baja ringan
        // per m2) dan profilnya sama dengan spesifikasi item ini
        // (C75.75 = profil C75 tebal 0,75 mm). Tier BENCHMARK, bukan resmi.
        ahspCode: 'A.4.5.2.3',
        name: 'Pemasangan 1 m2 rangka atap baja ringan profil C',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 99,
        matchRationale: 'Rangka atap truss baja ringan tahan rayap.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.5.2.3',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const overstek = Number(assumptions.roof_overhang?.value || 0.8);
      const slopeDeg = Number(assumptions.roof_slope_angle?.value || 30);
      const cosSlope = Math.cos((slopeDeg * Math.PI) / 180);

      // Luas proyeksi horizontal atap = (Lebar + 2*overstek) * (Panjang + 2*overstek)
      const luasProyeksi = (w + (2 * overstek)) * (l + (2 * overstek));
      // Luas bidang miring atap = Luas Proyeksi / cos(kemiringan)
      const luasAtapMiring = luasProyeksi / cosSlope;

      return {
        quantity: Math.round(luasAtapMiring * 100) / 100,
        unit: 'm²',
        formula: '((Lebar + 2×Overstek) × (Panjang + 2×Overstek)) / cos(Kemiringan 30°)',
        formulaInputs: { buildingWidth: w, buildingLength: l, overstek, slopeDeg, luasProyeksi },
        assumptionsUsed: ['Kemiringan atap 30 derajat, overstek 0.8 meter keliling.'],
        status: 'calculated',
        confidence: 0.96,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Proyeksi Horizontal Atap',
            formulaString: '(${w} + 1.6) * (${l} + 1.6)',
            substitutedValues: { wProj: w + (2 * overstek), lProj: l + (2 * overstek) },
            result: luasProyeksi,
            unit: 'm²',
          },
          {
            step: 'Hitung Luas Bidang Miring Atap',
            formulaString: '${luasProyeksi} / cos(30°)',
            substitutedValues: { luasProyeksi, cosSlope },
            result: luasAtapMiring,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-atap-02',
    wbsCode: '09.02',
    name: 'Penutup Atap Genteng Metal Berpasir',
    category: '09_ATAP',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength'],
    ahspCandidates: [
      {
        // REMEDIASI WS-1 (pemetaan benchmark terverifikasi identitas):
        // kode dikoreksi A.4.5.2.32 -> A.4.5.2.11. Kode lama tidak ditemukan
        // di katalog resmi maupun tabel benchmark engine (PRICE_UNAVAILABLE).
        // A.4.5.2.11 pada tabel benchmark = '1 m2 Penutup atap genteng
        // metal warna pasir' — pekerjaan & material yang sama dengan item
        // ini ('Penutup Atap Genteng Metal Berpasir'), satuan sama (m2).
        // Tier BENCHMARK (indikatif), BUKAN harga AHSP resmi.
        ahspCode: 'A.4.5.2.11',
        name: 'Pemasangan 1 m2 atap genteng metal',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 99,
        matchRationale: 'Penutup genteng metal pasir warna.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.5.2.11',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const overstek = Number(assumptions.roof_overhang?.value || 0.8);
      const slopeDeg = Number(assumptions.roof_slope_angle?.value || 30);
      const cosSlope = Math.cos((slopeDeg * Math.PI) / 180);

      const luasProyeksi = (w + (2 * overstek)) * (l + (2 * overstek));
      const luasAtapMiring = luasProyeksi / cosSlope;

      return {
        quantity: Math.round(luasAtapMiring * 100) / 100,
        unit: 'm²',
        formula: 'Luas Bidang Miring Atap',
        formulaInputs: { luasAtapMiring },
        assumptionsUsed: ['Sama dengan luas rangka atap.'],
        status: 'calculated',
        confidence: 0.96,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Genteng Metal',
            formulaString: '${luasAtapMiring}',
            substitutedValues: { luasAtapMiring },
            result: luasAtapMiring,
            unit: 'm²',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 10. PEKERJAAN KUSEN, PINTU DAN JENDELA
  // ===========================================================================
  {
    stableId: 't36-kusen-01',
    wbsCode: '10.01',
    name: 'Kusen Pintu dan Jendela Aluminium 4 Inch (Powder Coating)',
    category: '10_KUSEN_PINTU_JENDELA',
    unit: 'm\'',
    requiredInputs: ['bedroomCount', 'bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.6.1.1',
        name: 'Pemasangan 1 m\' kusen pintu / jendela aluminium 4 inch',
        source: 'CIPTA_KARYA_2026',
        unit: 'm\'',
        matchScore: 98,
        matchRationale: 'Kusen profil aluminium 4 inch standar rumah modern.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.6.1.1',
    quantityRule: (params) => {
      // G1 (2026-11-30): panjang kusen DISKALAKAN dari jadwal bukaan
      // (dulu konstanta 37,5 m' — blocker FORMULA_UNVERIFIED S6). Keliling
      // kusen per bukaan dipertahankan dari jadwal tipe 36: pintu utama
      // 5,5 m', pintu kamar 5,2 m', pintu KM 4,8 m', jendela 4,2 m';
      // jumlah jendela = 2 ruang umum + 1 per kamar tidur. Tipe 36 default
      // (2 kamar, 1 KM) tetap 37,5 m'.
      const bedrooms = Number(params.bedroomCount || 2);
      const bathrooms = Number(params.bathroomCount || 1);
      const jumlahJendela = 2 + bedrooms;
      const pintuUtama = 5.5;
      const pintuKamar = bedrooms * 5.2;
      const pintuKM = bathrooms * 4.8;
      const jendela = jumlahJendela * 4.2;
      const totalPanjangKusen = Math.round((pintuUtama + pintuKamar + pintuKM + jendela) * 100) / 100;
      return {
        quantity: totalPanjangKusen,
        unit: 'm\'',
        formula: 'Pintu Utama 5,5 + (Kamar × 5,2) + (KM × 4,8) + (Jendela × 4,2)',
        formulaInputs: { pintuUtama, bedroomCount: bedrooms, pintuKamar, bathroomCount: bathrooms, pintuKM, jumlahJendela, jendela },
        assumptionsUsed: [
          `Jadwal bukaan: 1 pintu utama, ${bedrooms} pintu kamar, ${bathrooms} pintu KM, ${jumlahJendela} jendela (2 ruang umum + 1 per kamar tidur).`,
        ],
        status: 'calculated',
        confidence: 0.92,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Total Panjang Kusen Aluminium',
            formulaString: '5.5 + (bedrooms × 5.2) + (bathrooms × 4.8) + (jumlahJendela × 4.2)',
            substitutedValues: { bedrooms, bathrooms, jumlahJendela, total: totalPanjangKusen },
            result: totalPanjangKusen,
            unit: 'm\'',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-kusen-02',
    wbsCode: '10.02',
    name: 'Daun Pintu Panel Kayu Solid / Engineering (Utama & Kamar)',
    category: '10_KUSEN_PINTU_JENDELA',
    unit: 'unit',
    requiredInputs: ['bedroomCount'],
    ahspCandidates: [
      {
        // REMEDIASI S4: kode dikoreksi A.4.6.1.5 -> A.4.6.1.2. Kode lama
        // menunjuk identitas 'Daun jendela kaca aluminium 5mm' di tabel
        // benchmark engine (item BERBEDA: daun jendela, bukan daun pintu).
        // A.4.6.1.2 = 'Daun pintu panel kayu kamper / HPL solid', satuan unit
        // — identitas & satuan sama dengan item ini.
        ahspCode: 'A.4.6.1.2',
        name: 'Pemasangan 1 unit daun pintu panel kayu',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Pintu utama dan kamar tidur.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.6.1.2',
    quantityRule: (params) => {
      const bedrooms = Number(params.bedroomCount || 2);
      const totalPintuKayu = 1 + bedrooms; // 1 Utama + Kamar
      return {
        quantity: totalPintuKayu,
        unit: 'unit',
        formula: '1 Pintu Utama + Jumlah Kamar Tidur',
        formulaInputs: { pintuUtama: 1, bedroomCount: bedrooms },
        assumptionsUsed: ['Daun pintu kamar mandi menggunakan pintu PVC terpisah.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Jumlah Pintu Kayu',
            formulaString: '1 + ${bedrooms}',
            substitutedValues: { bedrooms },
            result: totalPintuKayu,
            unit: 'unit',
          },
        ],
      };
    },
  },

  {
    stableId: 't36-kusen-03',
    wbsCode: '10.03',
    // MP-B1 (2026-12-01): hardware pintu komplit per daun pintu — grendel
    // Dekkson DB AL805 + kunci tanam Yale Double Cylinder 60 mm + engsel
    // Solid EK ball bearing (1 pasang) + handle Dekkson LHTR 0017.
    // Harga PASAR Rp772.214/pintu terpasang (MARKET_REFERENCE, BUKAN harga
    // resmi AHSP): material Rp582.518 + upah pasang AHSP CK 2026
    // Rp189.696 (grendel Rp30.860,25 + kunci tanam biasa Rp97.115,20 +
    // engsel 2 buah Rp61.720,50; upah handle tercakup upah kunci tanam).
    // Tier lain (Kenmaster/Yale/Paloma) hidup di database material.
    name: 'Hardware Pintu Komplit: Grendel + Kunci Tanam + Engsel + Handle (Standar)',
    category: '10_KUSEN_PINTU_JENDELA',
    unit: 'unit',
    requiredInputs: ['bedroomCount', 'bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.12',
        name: 'Pemasangan 1 unit hardware pintu komplit',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Hardware komplit per daun pintu (grendel + kunci tanam + engsel + handle). Harga PASAR Rp772.214/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.12',
    quantityRule: (params) => {
      const bedrooms = Number(params.bedroomCount || 2);
      const bathrooms = Number(params.bathroomCount || 1);
      const totalPintu = 1 + bedrooms + bathrooms; // 1 Utama + Kamar + KM
      return {
        quantity: totalPintu,
        unit: 'unit',
        formula: '1 Pintu Utama + Kamar Tidur + Kamar Mandi',
        formulaInputs: { pintuUtama: 1, bedroomCount: bedrooms, bathroomCount: bathrooms },
        assumptionsUsed: ['1 set hardware komplit per daun pintu (utama + kamar + KM). Daun pintu KM (PVC) ikut dihitung.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Jumlah Set Hardware Pintu',
            formulaString: '1 + ${bedrooms} + ${bathrooms}',
            substitutedValues: { bedrooms, bathrooms },
            result: totalPintu,
            unit: 'unit',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 11. PEKERJAAN PENGECATAN
  // ===========================================================================
  {
    stableId: 't36-cat-01',
    wbsCode: '11.01',
    name: 'Pengecatan Dinding Interior Emulsi (1 Lapis Dasar + 2 Lapis Penutup)',
    category: '11_PENGECATAN',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.7.1.10',
        name: 'Pengecatan 1 m2 tembok baru (1 lapis plamir, 1 lapis dasar, 2 lapis penutup)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Cat dinding interior emulsi akrilik.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.7.1.10',
    quantityRule: (params, assumptions) => {
      const d = hitungDindingBersih(params, assumptions);
      const luasDinding1Sisi = d.luasBersihTotal;
      // Sisi dalam (sekitar 70% dari total 2 sisi)
      const luasInterior = luasDinding1Sisi * 1.35;

      return {
        quantity: Math.round(luasInterior * 100) / 100,
        unit: 'm²',
        formula: 'Luas Dinding Bersih Bagian Dalam Ruangan (semua lantai)',
        formulaInputs: { luasInterior, floorCount: d.floors },
        assumptionsUsed: [
          'Dinding interior mencakup seluruh ruang tamu, kamar, dapur, dan lorong.',
          `Luas dinding bersih mengikuti pasangan dinding per lantai × ${d.floors} lantai.`,
        ],
        status: 'calculated',
        confidence: 0.92,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Cat Dinding Interior',
            formulaString: '${luasDinding1Sisi} * 1.35',
            substitutedValues: { luasDinding1Sisi },
            result: luasInterior,
            unit: 'm²',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-cat-02',
    wbsCode: '11.02',
    name: 'Pengecatan Dinding Eksterior Weathershield Tahan Cuaca',
    category: '11_PENGECATAN',
    unit: 'm²',
    requiredInputs: ['buildingWidth', 'buildingLength', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.4.7.1.11',
        name: 'Pengecatan 1 m2 tembok luar / eksterior weathershield',
        source: 'CIPTA_KARYA_2026',
        unit: 'm²',
        matchScore: 98,
        matchRationale: 'Cat dinding luar tahan lumut dan cuaca tropis.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.4.7.1.11',
    quantityRule: (params, assumptions) => {
      const w = Number(params.buildingWidth || 6);
      const l = Number(params.buildingLength || 6);
      const floors = Math.max(1, Number(params.floorCount || 1));
      const kelilingLuar = 2 * (w + l);
      const tinggiDinding = Number(assumptions.wall_height?.value || 3.5);
      const luasKotorLuarPerLantai = kelilingLuar * tinggiDinding;
      // Kurangi bukaan luar ~6m2 per lantai (pintu utama + jendela tampak luar)
      const luasEksteriorPerLantai = Math.max(0, luasKotorLuarPerLantai - 6.0);
      const luasEksterior = luasEksteriorPerLantai * floors;

      return {
        quantity: Math.round(luasEksterior * 100) / 100,
        unit: 'm²',
        formula: '((Keliling Luar × Tinggi Dinding) − Luas Bukaan Luar per Lantai (6m²)) × Jumlah Lantai',
        formulaInputs: { kelilingLuar, tinggiDinding, luasKotorLuarPerLantai, luasEksteriorPerLantai, floorCount: floors },
        assumptionsUsed: [
          'Cat eksterior diterapkan pada 4 sisi tampak luar bangunan.',
          `Dinding luar dihitung per lantai × ${floors} lantai.`,
        ],
        status: 'calculated',
        confidence: 0.94,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Luas Cat Eksterior per Lantai',
            formulaString: '(${kelilingLuar} * ${tinggiDinding}) - 6',
            substitutedValues: { kelilingLuar, tinggiDinding },
            result: luasEksteriorPerLantai,
            unit: 'm²',
          },
          {
            step: 'Kalikan Jumlah Lantai',
            formulaString: '${luasEksteriorPerLantai} * ${floorCount}',
            substitutedValues: { luasEksteriorPerLantai, floorCount: floors },
            result: luasEksterior,
            unit: 'm²',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 12. PEKERJAAN SANITASI & PLUMBING
  // ===========================================================================
  {
    stableId: 't36-sanitasi-01',
    wbsCode: '12.01',
    name: 'Pemasangan Kloset Jongkok Porselen / Duduk Standar',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.2',
        name: 'Pemasangan 1 unit kloset jongkok porselen',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Kloset standar perumahan sederhana. Harga PASAR Rp518.338/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): kloset jongkok INA C2 Rp350.000 + upah pasang AHSP CK 2026 Rp168.337,86. Tier lain (Volk Rp145rb s.d. TOTO CE9 set Rp2.590.000, kloset duduk s.d. smart toilet) hidup di database material; kloset duduk standar TOTO CW633J Rp2.041.628 terpasang tersedia sebagai pilihan tier.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.2',
    quantityRule: (params) => {
      const count = Number(params.bathroomCount || 1);
      return {
        quantity: count,
        unit: 'unit',
        formula: 'Jumlah Kamar Mandi',
        formulaInputs: { bathroomCount: count },
        assumptionsUsed: ['1 kloset per kamar mandi.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Kloset',
            formulaString: '${count}',
            substitutedValues: { count },
            result: count,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-02',
    wbsCode: '12.02',
    name: 'Pembuatan Septic Tank Biofil Kapasitas 500 Liter + Resapan',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: [],
    ahspCandidates: [
      {
        // REMEDIASI S4: kode dikoreksi A.5.1.1.19 -> A.5.1.1.30. Kode lama
        // menunjuk identitas 'Pipa PVC tipe AW diameter 3/4 inch' (per meter)
        // di tabel benchmark engine — item yang sama sekali berbeda.
        // A.5.1.1.30 = 'Bio Septic Tank 1000 Liter + Resapan', satuan unit —
        // identitas & satuan sama; rentang kapasitas kandidat (0.5–1.0 m3)
        // mencakup item tarif tersebut.
        ahspCode: 'A.5.1.1.30',
        name: 'Pemasangan 1 unit biofilter septic tank kapasitas 0.5 - 1.0 m3',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Septic tank ramah lingkungan anti kuras.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.30',
    quantityRule: () => {
      return {
        quantity: 1,
        unit: 'unit',
        formula: '1 Unit per Rumah Tinggal',
        formulaInputs: {},
        assumptionsUsed: ['1 unit septic tank biofil kapasitas 500L untuk rumah 1 keluarga.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Septic Tank',
            formulaString: '1',
            substitutedValues: {},
            result: 1,
            unit: 'unit',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 12. PEKERJAAN SANITASI & PLUMBING — PERINTILAN (MP-B1 2026-12-01)
  // Enam item ini HILANG dari daftar bersama (temuan program perintilan):
  // template rumah hanya punya kloset + septic tank, tanpa keran, shower,
  // maupun kitchen sink. Keenamnya memakai kode patokan A.5.1.1.6–.11 yang
  // TIDAK ADA di katalog AHSP resmi 2026 (katalog resmi hanya punya kode
  // 3.18.x labor-only / komposit parsial) — harganya ditempel di tabel
  // benchmark engine (AHSP_BENCHMARK_RATES, source MARKET_ESTIMATE_2026)
  // sebagai HARGA PASAR tier STANDAR (cek 2026-12-01, Shopee/Tokopedia/
  // Mitra10/Klopmart) + upah pasang AHSP CK 2026. Engine meresolusi
  // sebagai BENCHMARK/isFabricated — tampil "(est.)" di chat/picker,
  // BUKAN sebagai harga resmi. Tier lain (ekonomis/menengah/premium)
  // hidup di database material (MAT-MP-00001..). Upah shower set memakai
  // upah kran sebagai PROXY (upah shower set AHSP CK 2026 tidak terbaca
  // dari acpindo; koefisiennya identik dengan kran) — lihat LEDGER.
  // ===========================================================================
  {
    stableId: 't36-sanitasi-03',
    wbsCode: '12.03',
    name: 'Pemasangan Keran Wastafel TOTO T23B13V7NB (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.6',
        name: 'Pemasangan 1 unit keran wastafel',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Keran wastafel per kamar mandi. Harga PASAR Rp429.673/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): TOTO T23B13V7NB Rp351.750 + upah pasang AHSP CK 2026 Rp77.923,14.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.6',
    quantityRule: (params) => {
      const count = Number(params.bathroomCount || 1);
      return {
        quantity: count,
        unit: 'unit',
        formula: 'Jumlah Kamar Mandi',
        formulaInputs: { bathroomCount: count },
        assumptionsUsed: ['1 keran wastafel per kamar mandi.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Keran Wastafel',
            formulaString: '${count}',
            substitutedValues: { count },
            result: count,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-04',
    wbsCode: '12.04',
    name: 'Pemasangan Keran Tembok American Standard TP 0009 (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.7',
        name: 'Pemasangan 1 unit keran tembok',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Keran tembok per kamar mandi. Harga PASAR Rp382.923/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): American Standard TP 0009 Rp305.000 + upah pasang AHSP CK 2026 Rp77.923,14.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.7',
    quantityRule: (params) => {
      const count = Number(params.bathroomCount || 1);
      return {
        quantity: count,
        unit: 'unit',
        formula: 'Jumlah Kamar Mandi',
        formulaInputs: { bathroomCount: count },
        assumptionsUsed: ['1 keran tembok per kamar mandi.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Keran Tembok',
            formulaString: '${count}',
            substitutedValues: { count },
            result: count,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-05',
    wbsCode: '12.05',
    name: 'Pemasangan Keran Dapur Wasser TL-140 (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: [],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.8',
        name: 'Pemasangan 1 unit keran dapur',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Keran dapur angsa meja per dapur. Harga PASAR Rp512.923/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): Wasser TL-140 Rp435.000 + upah pasang AHSP CK 2026 Rp77.923,14.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.8',
    quantityRule: () => {
      return {
        quantity: 1,
        unit: 'unit',
        formula: '1 Unit per Dapur',
        formulaInputs: {},
        assumptionsUsed: ['1 keran dapur per rumah (1 dapur).'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Keran Dapur',
            formulaString: '1',
            substitutedValues: {},
            result: 1,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-06',
    wbsCode: '12.06',
    name: 'Pemasangan Shower Set Wasser ESS-P150 (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.9',
        name: 'Pemasangan 1 unit shower set',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Shower set tiang per kamar mandi. Harga PASAR Rp1.875.923/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): Wasser ESS-P150 Rp1.798.000 + upah pasang AHSP CK 2026 Rp77.923,14 (PROXY upah kran — upah shower set tidak terbaca dari acpindo; lihat LEDGER).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.9',
    quantityRule: (params) => {
      const count = Number(params.bathroomCount || 1);
      return {
        quantity: count,
        unit: 'unit',
        formula: 'Jumlah Kamar Mandi',
        formulaInputs: { bathroomCount: count },
        assumptionsUsed: ['1 shower set per kamar mandi.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Shower Set',
            formulaString: '${count}',
            substitutedValues: { count },
            result: count,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-07',
    wbsCode: '12.07',
    name: 'Pemasangan Jet Shower / Bidet Spray TOTO THX20NB (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: ['bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.10',
        name: 'Pemasangan 1 unit jet shower / bidet spray',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Jet shower bidet spray per kamar mandi. Harga PASAR Rp366.923/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): TOTO THX20NB Rp289.000 + upah pasang AHSP CK 2026 Rp77.923,14 (PROXY upah kran).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.10',
    quantityRule: (params) => {
      const count = Number(params.bathroomCount || 1);
      return {
        quantity: count,
        unit: 'unit',
        formula: 'Jumlah Kamar Mandi',
        formulaInputs: { bathroomCount: count },
        assumptionsUsed: ['1 jet shower per kamar mandi.'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Jet Shower',
            formulaString: '${count}',
            substitutedValues: { count },
            result: count,
            unit: 'unit',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-sanitasi-08',
    wbsCode: '12.08',
    name: 'Pemasangan Kitchen Sink Stainless Enchanting E1070 (Standar)',
    category: '12_SANITASI',
    unit: 'unit',
    requiredInputs: [],
    ahspCandidates: [
      {
        ahspCode: 'A.5.1.1.11',
        name: 'Pemasangan 1 unit kitchen sink stainless 1 lubang',
        source: 'CIPTA_KARYA_2026',
        unit: 'unit',
        matchScore: 98,
        matchRationale: 'Kitchen sink stainless 1 lubang per dapur. Harga PASAR Rp673.721/unit terpasang (MP-B1 2026-12-01, MARKET_REFERENCE — BUKAN harga resmi AHSP): Enchanting E1070 SS 304 Rp612.000 + upah pasang AHSP CK 2026 Rp61.720,50.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.5.1.1.11',
    quantityRule: () => {
      return {
        quantity: 1,
        unit: 'unit',
        formula: '1 Unit per Dapur',
        formulaInputs: {},
        assumptionsUsed: ['1 kitchen sink per rumah (1 dapur).'],
        status: 'calculated',
        confidence: 1.0,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Jumlah Kitchen Sink',
            formulaString: '1',
            substitutedValues: {},
            result: 1,
            unit: 'unit',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 13. PEKERJAAN INSTALASI AIR (G1 2026-11-30)
  // Kategori ini SELURUHNYA hilang dari daftar bersama (temuan audit §3.1):
  // sanitasi hanya punya kloset + septic tank, tanpa perpipaan. Ketiga item
  // ini memakai kode AHSP 2026 kanonis NUMERIK yang harganya RESMI (OFFICIAL,
  // dari HSD) — diverifikasi lewat resolveUnitPrice engine sebelum ditulis:
  // 5.5.4.12 Rp31.750/m', 6.4.1.22 Rp104.900/m', 6.4.1.19 Rp45.480/m'.
  // Jumlah kamar mandi dibaca dari parameter bathroomCount; bila template
  // tidak mendeklarasikannya (ruko), dipakai jumlah ruang basah (isWetArea)
  // dari daftar ruang template. Menambah ketiga item ini juga mematikan
  // catatan keterbatasan cakupan S5 yang selama ini ditempel engine karena
  // kategori 13 kosong.
  // ===========================================================================
  {
    stableId: 't36-air-01',
    wbsCode: '13.01',
    name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4" + Fitting',
    category: '13_INSTALASI_AIR',
    unit: 'm\'',
    requiredInputs: ['bathroomCount', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: '5.5.4.12',
        name: 'Pemasangan 1 m\' pipa PVC AW, DN. 3/4" (20 mm) + Isolasi',
        source: 'CIPTA_KARYA_2026',
        unit: 'm\'',
        matchScore: 98,
        matchRationale: 'Pipa distribusi air bersih resmi AHSP 2026 (OFFICIAL, harga HSD).',
        isRecommended: true,
      },
    ],
    defaultAhspCode: '5.5.4.12',
    quantityRule: (params, _assumptions, spaces) => {
      const wetCount = (spaces ?? []).filter((s) => s.isWetArea).length;
      const kmCount = params.bathroomCount != null ? Number(params.bathroomCount) : (wetCount || 1);
      const floors = Number(params.floorCount || 1);
      const panjang = 6 + (9 * kmCount) + (9 * Math.max(0, floors - 1));
      return {
        quantity: Math.round(panjang * 100) / 100,
        unit: 'm\'',
        formula: '6 m Sambungan Meter + (9 m × KM) + (9 m × (Lantai − 1) Riser)',
        formulaInputs: { sambunganMeter: 6, bathroomCount: kmCount, floorCount: floors, panjang },
        assumptionsUsed: [
          '6 m sambungan meter air → bangunan; 9 m per kamar mandi (cabang dapur + KM + fitting); 9 m riser/distribusi per lantai tambahan.',
        ],
        status: 'calculated',
        confidence: 0.90,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Panjang Pipa Air Bersih',
            formulaString: '6 + (9 * ${kmCount}) + (9 * (${floors} - 1))',
            substitutedValues: { kmCount, floors },
            result: panjang,
            unit: 'm\'',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-air-02',
    wbsCode: '13.02',
    name: 'Instalasi Pipa Air Kotor / Buangan PVC D DN 4" ke Septic Tank',
    category: '13_INSTALASI_AIR',
    unit: 'm\'',
    requiredInputs: ['bathroomCount', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: '6.4.1.22',
        name: 'Pemasangan 1 m pipa PVC D, DN. 4" (100 mm)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm\'',
        matchScore: 98,
        matchRationale: 'Pipa buangan/soil stack resmi AHSP 2026 (OFFICIAL, harga HSD); DN 4" adalah diameter soil pipe rumah tinggal.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: '6.4.1.22',
    quantityRule: (params, _assumptions, spaces) => {
      const wetCount = (spaces ?? []).filter((s) => s.isWetArea).length;
      const kmCount = params.bathroomCount != null ? Number(params.bathroomCount) : (wetCount || 1);
      const floors = Number(params.floorCount || 1);
      const panjang = 4 + (6 * kmCount) + (4 * Math.max(0, floors - 1));
      return {
        quantity: Math.round(panjang * 100) / 100,
        unit: 'm\'',
        formula: '4 m KM → Septic + (6 m × KM) + (4 m × (Lantai − 1) Soil Stack)',
        formulaInputs: { keSeptic: 4, bathroomCount: kmCount, floorCount: floors, panjang },
        assumptionsUsed: [
          '4 m saluran KM → septic tank; 6 m per kamar mandi (cabang buangan + fitting); 4 m soil stack per lantai tambahan.',
        ],
        status: 'calculated',
        confidence: 0.90,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Panjang Pipa Air Kotor',
            formulaString: '4 + (6 * ${kmCount}) + (4 * (${floors} - 1))',
            substitutedValues: { kmCount, floors },
            result: panjang,
            unit: 'm\'',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-air-03',
    wbsCode: '13.03',
    name: 'Instalasi Pipa Ventilasi (Vent) PVC D DN 2" ke Atap',
    category: '13_INSTALASI_AIR',
    unit: 'm\'',
    requiredInputs: ['bathroomCount', 'floorCount'],
    ahspCandidates: [
      {
        ahspCode: '6.4.1.19',
        name: 'Pemasangan 1 m pipa PVC D, DN. 2" (50 mm)',
        source: 'CIPTA_KARYA_2026',
        unit: 'm\'',
        matchScore: 97,
        matchRationale: 'Pipa vent memakai tarif pipa PVC D DN 2" kanonis (OFFICIAL, harga HSD) — tidak ada analisis AHSP khusus "pipa vent" di katalog 2026; DN 2" adalah ukuran vent standar rumah tinggal.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: '6.4.1.19',
    quantityRule: (params, _assumptions, spaces) => {
      const wetCount = (spaces ?? []).filter((s) => s.isWetArea).length;
      const kmCount = params.bathroomCount != null ? Number(params.bathroomCount) : (wetCount || 1);
      const floors = Number(params.floorCount || 1);
      const panjang = (3.5 * kmCount) + (3.5 * Math.max(0, floors - 1));
      return {
        quantity: Math.round(panjang * 100) / 100,
        unit: 'm\'',
        formula: '(3,5 m × KM) + (3,5 m × (Lantai − 1) Vent Riser)',
        formulaInputs: { bathroomCount: kmCount, floorCount: floors, panjang },
        assumptionsUsed: [
          '3,5 m pipa vent per KM (naik menembus atap ± tinggi satu lantai); 3,5 m vent riser per lantai tambahan.',
        ],
        status: 'calculated',
        confidence: 0.90,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Panjang Pipa Vent',
            formulaString: '(3.5 * ${kmCount}) + (3.5 * (${floors} - 1))',
            substitutedValues: { kmCount, floors },
            result: panjang,
            unit: 'm\'',
          },
        ],
      };
    },
  },

  // ===========================================================================
  // 14. PEKERJAAN INSTALASI LISTRIK
  // ===========================================================================
  {
    stableId: 't36-listrik-01',
    wbsCode: '14.01',
    name: 'Pemasangan Titik Instalasi Lampu Penerangan Kabel NYM 2x1.5 mm²',
    category: '14_INSTALASI_LISTRIK',
    unit: 'titik',
    requiredInputs: [],
    ahspCandidates: [
      {
        ahspCode: 'A.6.1.1.1',
        name: 'Pemasangan 1 titik lampu penerangan kabel NYM 2x1.5 mm2',
        source: 'CIPTA_KARYA_2026',
        unit: 'titik',
        matchScore: 99,
        matchRationale: 'Titik lampu interior dan eksterior rumah tipe 36.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.6.1.1.1',
    quantityRule: (params, _assumptions, spaces) => {
      // G1 (2026-11-30): titik lampu DISKALAKAN dari jumlah ruang (dulu
      // konstanta 8 — blocker FORMULA_UNVERIFIED S6): 1 titik per ruang
      // dalam daftar ruang template + 2 titik luar (carport & halaman
      // belakang; teras depan sudah termasuk sebagai ruang). Tipe 36
      // (6 ruang) tetap 8 titik.
      const ruangCount = (spaces ?? []).length > 0
        ? (spaces ?? []).length
        : (Number(params.bedroomCount || 2) + Number(params.bathroomCount || 1) + 3);
      const titikLampu = ruangCount + 2;
      return {
        quantity: titikLampu,
        unit: 'titik',
        formula: 'Jumlah Ruang Template + 2 Titik Luar (Carport & Belakang)',
        formulaInputs: { ruangCount, titikLuar: 2, titikLampu },
        assumptionsUsed: [
          `1 titik lampu per ruang (${ruangCount} ruang) + 2 titik luar (carport & halaman belakang).`,
        ],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Jumlah Titik Lampu',
            formulaString: 'ruangCount + 2',
            substitutedValues: { ruangCount, titikLampu },
            result: titikLampu,
            unit: 'titik',
          },
        ],
      };
    },
  },
  {
    stableId: 't36-listrik-02',
    wbsCode: '14.02',
    name: 'Pemasangan Titik Stop Kontak & Saklar Kabel NYM 3x2.5 mm²',
    category: '14_INSTALASI_LISTRIK',
    unit: 'titik',
    requiredInputs: ['bedroomCount', 'bathroomCount'],
    ahspCandidates: [
      {
        ahspCode: 'A.6.1.1.2',
        name: 'Pemasangan 1 titik stop kontak kabel NYM 3x2.5 mm2',
        source: 'CIPTA_KARYA_2026',
        unit: 'titik',
        matchScore: 99,
        matchRationale: 'Titik daya stop kontak peralatan elektronik.',
        isRecommended: true,
      },
    ],
    defaultAhspCode: 'A.6.1.1.2',
    quantityRule: (params) => {
      // G1 (2026-11-30): titik stop kontak DISKALAKAN (dulu konstanta 6 —
      // blocker FORMULA_UNVERIFIED S6): 3 titik dasar (ruang keluarga/tamu
      // 2 + dapur 1, termasuk pompa air) + 1 titik per kamar tidur + 1 titik
      // per kamar mandi. Tipe 36 (2 kamar, 1 KM) tetap 6 titik.
      const bedrooms = Number(params.bedroomCount || 2);
      const bathrooms = Number(params.bathroomCount || 1);
      const titikDaya = 3 + bedrooms + bathrooms;
      return {
        quantity: titikDaya,
        unit: 'titik',
        formula: '3 Titik Dasar (Ruang Keluarga 2 + Dapur 1) + Kamar Tidur + Kamar Mandi',
        formulaInputs: { titikDasar: 3, bedroomCount: bedrooms, bathroomCount: bathrooms, titikDaya },
        assumptionsUsed: [
          'Stop kontak: ruang keluarga/tamu 2, dapur 1 (termasuk pompa air), tiap kamar tidur 1, tiap kamar mandi 1.',
        ],
        status: 'calculated',
        confidence: 0.95,
        requiresReview: false,
        warnings: [],
        errors: [],
        calculationTrace: [
          {
            step: 'Hitung Jumlah Titik Stop Kontak',
            formulaString: '3 + bedrooms + bathrooms',
            substitutedValues: { bedrooms, bathrooms, titikDaya },
            result: titikDaya,
            unit: 'titik',
          },
        ],
      };
    },
  },
];

export const HOUSE_TYPE_36_SINGLE_FLOOR_TEMPLATE: MasterBuildingTemplate = {
  id: 'template-house-type-36-single-floor',
  code: 'HOUSE-T36-1FL',
  name: 'Rumah Tinggal Sederhana Tipe 36 (1 Lantai)',
  category: 'residential',
  version: '2026.1.0',
  status: 'verified',
  description: 'Template master estimasi RAB rumah tinggal 1 lantai tipe 36 m² dengan struktur beton bertulang, dinding hebel, dan atap baja ringan.',
  applicableProjectTypes: ['residential_house', 'rumah_sederhana', 'rumah_subsidi', 'rumah_tipe_36'],
  units: {
    length: 'm',
    area: 'm²',
    volume: 'm³',
  },
  parameters: DEFAULT_PARAMETERS_T36,
  assumptions: DEFAULT_ASSUMPTIONS_T36,
  spaces: DEFAULT_SPACES_T36,
  structuralSystem: {
    foundation: 'Pondasi Batu Kali Belah 1:5 + Urugan Pasir',
    superstructure: 'Sloof 15/20, Kolom Praktis 15/15, Ring Balok 15/15 (Beton K-225)',
    roofStructure: 'Kuda-kuda & Reng Baja Ringan Profil C75.75 & U32.45',
  },
  materialSystem: {
    wall: 'Bata Ringan (Hebel) Tebal 10 cm + Plester Acian Mortar',
    floor: 'Keramik 40x40 cm Standar + Rabat Beton 5 cm',
    ceiling: 'Gypsum Board 9 mm + Rangka Hollow Galvanis',
    roofCover: 'Genteng Metal Berpasir / Spandek 0.30 mm',
  },
  workItems: HOUSE_TYPE_36_WORK_ITEMS,
  limitations: [
    'Template ini adalah estimasi awal parametrik berbasis standar geometri tipikal.',
    'Kondisi tanah lunak, lereng curam, atau struktur gempa khusus memerlukan analisis DED oleh tenaga ahli berwenang.',
    'Harga satuan final bergantung pada survei harga material dan upah di lokasi proyek yang dipilih.',
    'Panjang kusen, titik kolom praktis, titik lampu, dan titik stop kontak kini DISKALAKAN dari parameter template (denah, jumlah lantai, jumlah kamar/kamar mandi, dan daftar ruang) — blocker FORMULA_UNVERIFIED S6 teratasi untuk keempat konstanta ini (G1 2026-11-30). Deduksi bukaan dinding kini diturunkan dari jadwal bukaan per lantai (pintu utama + pintu kamar/KM + jendela) dan luas dinding/plester/acian/cat diskalakan per jumlah lantai (koreksi B-01+B-02, 2026-12-02).',
  ],
  sourceMetadata: {
    standardReference: 'Permen PUPR No. 1/2022 & AHSP Cipta Karya 2026',
    lastUpdated: '2026-09-14',
    author: 'EZRAB Construction Engineering AI Team',
  },
  reviewStatus: {
    isReviewed: true,
    reviewedBy: 'Senior QS & Civil Engineer',
    reviewedDate: '2026-09-14',
  },
};
