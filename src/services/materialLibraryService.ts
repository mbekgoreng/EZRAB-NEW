/**
 * EZRAB — Universal Material Ecosystem Service
 * 
 * Implements:
 * - Central Material Library across all construction disciplines
 * - Strict decoupling: Material Specification !== Material Price
 * - Dynamic Price Resolution (Official Reference, Supplier, Regional, User Override)
 * - Coverage & Packaging Calculations (e.g. Paint coverage, tile carton waste)
 * - Project Material Specification hierarchy:
 *   TEMPLATE DEFAULT -> PROJECT SPECIFICATION -> ITEM SPECIFICATION -> USER OVERRIDE
 * - Audit Trail for all user overrides
 */

import {
  MaterialItem,
  MaterialPriceReference,
  ProjectMaterialSpecification,
  UserOverrideRecord
} from '../types/rabTemplate';
import { SafeDecimalEngine } from '../engine/safeDecimalEngine';

const STORAGE_KEY_PROJECT_SPECS = 'ezrab_project_material_specs';

export class MaterialLibraryService {
  private static instance: MaterialLibraryService;
  private materials: Map<string, MaterialItem> = new Map();
  private priceReferences: Map<string, MaterialPriceReference[]> = new Map(); // materialId -> prices[]
  private projectSpecifications: Map<string, ProjectMaterialSpecification> = new Map();

  private constructor() {
    this.seedMaterialCatalog();
    this.seedPriceReferences();
    this.loadPersistedSpecs();
  }

  public static getInstance(): MaterialLibraryService {
    if (!MaterialLibraryService.instance) {
      MaterialLibraryService.instance = new MaterialLibraryService();
    }
    return MaterialLibraryService.instance;
  }

  // -------------------------------------------------------------
  // MATERIAL SEED CATALOG
  // -------------------------------------------------------------
  private seedMaterialCatalog() {
    const defaultMaterials: MaterialItem[] = [
      // Keramik & Granit
      {
        id: 'MAT-KER-ROM-60',
        category: 'KERAMIK',
        name: 'Keramik Lantai Roman dPortofino 60x60 cm Polished',
        brand: 'Roman',
        series: 'dPortofino',
        product: 'dPortofino Grey Glossy',
        specification: 'Porcelain Glazed Tile Rectified Grade 1',
        size: '60x60 cm',
        unit: 'm2',
        coveragePerUnit: 1.44, // 1 box = 4 pcs = 1.44 m2
        defaultWastePercent: 5,
        packagingOptions: ['1 box (1.44 m²)']
      },
      {
        id: 'MAT-GRA-GRN-60',
        category: 'GRANIT',
        name: 'Granite Tile Granito Salsa Pearl White 60x60 cm Nano Polished',
        brand: 'Granito',
        series: 'Salsa',
        product: 'Salsa Pearl White',
        specification: 'Homogeneous Tile Unpolished Nano Water Repellent',
        size: '60x60 cm',
        unit: 'm2',
        coveragePerUnit: 1.44,
        defaultWastePercent: 5,
        packagingOptions: ['1 box (1.44 m²)']
      },
      {
        id: 'MAT-KER-MUL-30',
        category: 'KERAMIK',
        name: 'Keramik Lantai Mulia 30x30 cm Anti-Selip Kamar Mandi',
        brand: 'Mulia',
        series: 'Signature Anti-Slip',
        product: 'Mulia Slate Grey Matt',
        specification: 'Ceramic Floor Tile Matte Embossed R-10',
        size: '30x30 cm',
        unit: 'm2',
        coveragePerUnit: 0.99,
        defaultWastePercent: 7,
        packagingOptions: ['1 box (1.00 m²)']
      },
      {
        id: 'MAT-KER-ROM-WALL-3060',
        category: 'KERAMIK',
        name: 'Keramik Dinding Roman dPalacio 30x60 cm Glazed',
        brand: 'Roman',
        series: 'dPalacio',
        product: 'dPalacio Bianco Glossy',
        specification: 'Glazed Wall Tile Rectified High Gloss',
        size: '30x60 cm',
        unit: 'm2',
        coveragePerUnit: 1.08,
        defaultWastePercent: 5,
        packagingOptions: ['1 box (1.08 m²)']
      },

      // Cat
      {
        id: 'MAT-CAT-DULUX-EXT',
        category: 'CAT_EKSTERIOR',
        name: 'Cat Dinding Eksterior Dulux Weathershield Powerflexx',
        brand: 'Dulux',
        series: 'Weathershield',
        product: 'Weathershield Powerflexx',
        specification: '100% Acrylic Latex Elastomeric Weatherproof Anti-Fungus',
        unit: 'liter',
        coveragePerUnit: 10.0, // 10 m2 / liter / lapis
        defaultWastePercent: 10,
        packagingOptions: ['2.5 L', '20 L']
      },
      {
        id: 'MAT-CAT-NIP-INT',
        category: 'CAT_INTERIOR',
        name: 'Cat Dinding Interior Nippon Paint Vinilex Silver-Ion',
        brand: 'Nippon Paint',
        series: 'Vinilex',
        product: 'Vinilex Anti-Bakteri',
        specification: 'PVA Emulsion Matt Finish Low Odor Washable',
        unit: 'liter',
        coveragePerUnit: 10.0,
        defaultWastePercent: 10,
        packagingOptions: ['1 L', '5 L', '25 L']
      },
      {
        id: 'MAT-CAT-JOTUN-EXT',
        category: 'CAT_EKSTERIOR',
        name: 'Cat Dinding Eksterior Jotun Jotashield Extreme',
        brand: 'Jotun',
        series: 'Jotashield',
        product: 'Jotashield Extreme UV Protected',
        specification: 'Heat-Reflective Acrylic Anti-Fade',
        unit: 'liter',
        coveragePerUnit: 11.0,
        defaultWastePercent: 8,
        packagingOptions: ['2.5 L', '20 L']
      },

      // Semen & Mortar
      {
        id: 'MAT-SEM-TIGA-RODA-50',
        category: 'SEMEN',
        name: 'Semen Portland Komposit Tiga Roda 50 kg (PCC SNI)',
        brand: 'Tiga Roda',
        specification: 'Portland Composite Cement SNI 7064:2014',
        size: '50 kg',
        unit: 'sak',
        defaultWastePercent: 3,
        packagingOptions: ['Zak 50 kg', 'Curah']
      },
      {
        id: 'MAT-MOR-MU-380',
        category: 'MORTAR',
        name: 'Mortar Utama MU-380 Perekat Bata Ringan ThinBed',
        brand: 'Mortar Utama',
        series: 'ThinBed',
        product: 'MU-380',
        specification: 'Polymer Modified Cementitious Mortar t=3 mm',
        size: '40 kg',
        unit: 'sak',
        coveragePerUnit: 10.0, // 1 sak covers approx 10 m2 bata ringan t=10
        defaultWastePercent: 5,
        packagingOptions: ['Zak 40 kg']
      },

      // Besi & Baja WF
      {
        id: 'MAT-BES-KS-D13',
        category: 'BESI_BETON',
        name: 'Besi Beton Ulir Krakatau Steel BJTS 420B Dia. 13 mm',
        brand: 'Krakatau Steel',
        specification: 'Baja Tulangan Sirip BJTS 420B SNI 2052:2017',
        size: 'D13 x 12 m (1.04 kg/m)',
        unit: 'kg',
        defaultWastePercent: 5
      },
      {
        id: 'MAT-BAJ-WF-GG',
        category: 'BAJA_WF',
        name: 'Baja WF Profil IWF Gunung Garuda SS400 / ASTM A36',
        brand: 'Gunung Garuda',
        specification: 'Structural Steel Wide Flange Hot Rolled SS400',
        unit: 'kg',
        defaultWastePercent: 4
      },

      // Baja Ringan & Atap
      {
        id: 'MAT-KCD-KENCANA-C75',
        category: 'BAJA_RINGAN',
        name: 'Kanal Kuda-kuda Baja Ringan Kencana Truss C-75.75',
        brand: 'Kencana',
        specification: 'High Tensile Galvalume G550 AZ-100 t=0.75 mm',
        unit: 'm2',
        defaultWastePercent: 5
      },
      {
        id: 'MAT-ATP-SAKURA-ROOF',
        category: 'GENTENG',
        name: 'Genteng Metal Sakura Roof Berpasir 2x4 Daun',
        brand: 'Sakura Roof',
        specification: 'Metal Tile Zincalume coated with Natural Stone Granules',
        unit: 'm2',
        coveragePerUnit: 1.62,
        defaultWastePercent: 6,
        packagingOptions: ['Lembar (0.62 m²)']
      },
      {
        id: 'MAT-ATP-SPANDEK-35',
        category: 'SPANDEK',
        name: 'Atap Spandek Zincalume Tebal 0.35 mm Lebar Efektif 1000 mm',
        brand: 'Bluescope Lysaght',
        specification: 'Zincalume Steel Sheet AZ-150 t=0.35 mm',
        unit: 'm2',
        defaultWastePercent: 5
      },

      // Paving Block (Perkerasan)
      {
        id: 'MAT-PAV-BATA-6',
        category: 'PAVING',
        name: 'Paving Block K-300 Tebal 6 cm Model Bata Natural Abu',
        brand: 'Conblock Indonesia',
        specification: 'Paving Pres Mesin Hidrolik Mutu K-300 SNI 03-0691',
        size: '10.5 x 21 x 6 cm (44 pcs/m²)',
        unit: 'm2',
        defaultWastePercent: 4,
        packagingOptions: ['Pallet (12 m²)']
      },
      {
        id: 'MAT-PAV-HEXA-8',
        category: 'PAVING',
        name: 'Paving Block K-350 Tebal 8 cm Model Segi Enam (Heavy Duty)',
        brand: 'Conblock Indonesia',
        specification: 'Paving Heavy Duty Mutu K-350 Khusus Jalur Berat / Truk',
        size: 'Tebal 8 cm (29 pcs/m²)',
        unit: 'm2',
        defaultWastePercent: 4,
        packagingOptions: ['Pallet (10 m²)']
      },
      {
        id: 'MAT-KANSTIN-1530',
        category: 'PAVING',
        name: 'Kanstin Beton Pengunci Tepi Trotoar 15x30x40 cm',
        brand: 'Pracetak SNI',
        specification: 'Beton K-250 Presisi Tepi Jalan & Taman',
        size: '15 x 30 x 40 cm',
        unit: 'm1',
        defaultWastePercent: 2
      },

      // Beton Readymix
      {
        id: 'MAT-BETON-K250',
        category: 'BETON',
        name: 'Ready Mix Concrete K-250 (f\'c = 21.7 MPa) Slump 12±2 cm',
        brand: 'Adhimix / Holcim',
        specification: 'Beton Cor Segar Non-Flyash K-250',
        unit: 'm3',
        defaultWastePercent: 3,
        packagingOptions: ['Truck Mixer 7 m³']
      },
      {
        id: 'MAT-BETON-K350',
        category: 'BETON',
        name: 'Ready Mix Concrete K-350 (FS-45) Rigid Pavement',
        brand: 'Adhimix / Holcim',
        specification: 'Beton Perkerasan Jalan Semen FS-45 K-350',
        unit: 'm3',
        defaultWastePercent: 3,
        packagingOptions: ['Truck Mixer 7 m³']
      },

      // Pipa & Plumbing
      {
        id: 'MAT-PIP-RUCIKA-AW-05',
        category: 'PIPA',
        name: 'Pipa PVC Rucika Standard AW Dia. 1/2" Air Bersih',
        brand: 'Rucika',
        specification: 'uPVC Pipe Class AW Tekanan Kerja 10 kgf/cm2',
        size: '1/2 inch x 4 m',
        unit: 'batang',
        defaultWastePercent: 5
      },
      {
        id: 'MAT-PIP-RUCIKA-D-4',
        category: 'PIPA',
        name: 'Pipa PVC Rucika Standard D Dia. 4" Air Buangan / Kotor',
        brand: 'Rucika',
        specification: 'uPVC Pipe Class D Tekanan Kerja 5 kgf/cm2',
        size: '4 inch x 4 m',
        unit: 'batang',
        defaultWastePercent: 5
      },

      // Sanitary
      {
        id: 'MAT-SAN-TOTO-CW420',
        category: 'SANITARY',
        name: 'Kloset Duduk TOTO CW420J Dual Flush Eco-Washer',
        brand: 'TOTO',
        series: 'Eco-Washer Series',
        product: 'CW420J/SW420JP',
        specification: 'Vitreous China White Rough-in 500 mm Dual Flush 4.5/3L',
        unit: 'unit',
        defaultWastePercent: 0,
        packagingOptions: ['1 Set Komplit Dus']
      },
      {
        id: 'MAT-SAN-TOTO-LW246',
        category: 'SANITARY',
        name: 'Wastafel Gantung TOTO LW246J White + Kran TOTO',
        brand: 'TOTO',
        specification: 'Wall Hung Lavatory Vitreous China 450x305 mm',
        unit: 'unit',
        defaultWastePercent: 0
      },
// -----------------------------------------------------------------
// Material Perintilan Batch 1 (MP-B1, 2026-12-01)
// Harga pasar (cek 2026-12-01) — MARKET_REFERENCE, bukan harga resmi AHSP.
// Sumber + URL lengkap: ~/workspace/your_files/EZRAB-MATERIAL-PERINTILAN-2026-12-01/LEDGER.md
// Sisipkan setelah entri MAT-SAN-TOTO-LW246 (sebelum '// Elektrikal').
// -----------------------------------------------------------------

      // Kloset jongkok — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SAN-VOLK-VE09',
        category: 'SANITARY',
        name: 'Kloset Jongkok Volk VE09 Grade A Putih',
        brand: 'Volk',
        product: 'VE09',
        specification: 'Kloset jongkok porselen Grade A, warna putih',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-INA-C2',
        category: 'SANITARY',
        name: 'Kloset Jongkok INA C2',
        brand: 'INA',
        product: 'C2',
        specification: 'Kloset jongkok porselen (varian glossy Rp275.000–Rp342.000; sandstone Rp360.778–Rp395.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-TOTO-CE7',
        category: 'SANITARY',
        name: 'Kloset Jongkok TOTO CE7 Putih',
        brand: 'TOTO',
        product: 'CE7',
        specification: 'Kloset jongkok porselen TOTO CE7, putih (rentang listing Rp350.000–Rp489.999)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-AMSTD-RAPIEX',
        category: 'SANITARY',
        name: 'Kloset Jongkok American Standard Rapi EX',
        brand: 'American Standard',
        product: 'Rapi EX',
        specification: 'Kloset jongkok American Standard Rapi EX (Tokopedia umumnya Rp345.000–Rp405.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-TOTO-CE9',
        category: 'SANITARY',
        name: 'Kloset Jongkok TOTO CE9 (body only)',
        brand: 'TOTO',
        product: 'CE9',
        specification: 'Kloset jongkok TOTO CE9 body only (full set komplit Rp1.970.000–Rp2.590.000; set FV ori Rp2.450.000–Rp2.690.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-AMSTD-RAPIDX',
        category: 'SANITARY',
        name: 'Kloset Jongkok American Standard Rapi DX Squat TS + FV Comp Set White',
        brand: 'American Standard',
        product: 'Rapi DX Squat TS + FV',
        specification: 'Kloset jongkok set komplit + flush valve (coret Rp6.092.070)',
        unit: 'set',
        defaultWastePercent: 0,
      },

      // Kloset duduk manual/siram — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SAN-VOLK-C509',
        category: 'SANITARY',
        name: 'Kloset Duduk Siram Manual Volk Clematis C509 One Piece',
        brand: 'Volk',
        product: 'Clematis C509',
        specification: 'Kloset duduk siram manual one piece (listing lain Rp410.000–Rp546.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-KIA-LUZERN',
        category: 'SANITARY',
        name: 'Kloset Duduk Siram Manual KIA Luzern VC02 One Piece Monoblok',
        brand: 'KIA',
        product: 'Luzern VC02',
        specification: 'Kloset duduk siram manual one piece monoblok (seller lain Rp617.000; stok habis di Bazar Bangunan)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-TOTO-C51',
        category: 'SANITARY',
        name: 'Kloset Duduk Siram Manual TOTO C51',
        brand: 'TOTO',
        product: 'C51',
        specification: 'Kloset duduk siram manual (rentang listing Rp525.000–Rp758.500)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Kloset duduk two-piece — STANDAR s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SAN-VOLK-SCILLA',
        category: 'SANITARY',
        name: 'Kloset Duduk Two-Piece Volk Scilla 680',
        brand: 'Volk',
        product: 'Scilla 680',
        specification: 'Kloset duduk two-piece (rata-rata pasaran Rp1.103.542)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-KIA-VENUS',
        category: 'SANITARY',
        name: 'Kloset Duduk KIA Venus 9009 One Piece Monoblok Dual Flush Soft Close',
        brand: 'KIA',
        product: 'Venus 9009',
        specification: 'Kloset duduk one piece monoblok dual flush soft close (varian Rp1.119.000–Rp1.330.308)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-TOTO-CW633J',
        category: 'SANITARY',
        name: 'Kloset Duduk TOTO CW633J',
        brand: 'TOTO',
        product: 'CW633J',
        specification: 'Kloset duduk TOTO CW633J (rentang listing Rp1.733.000–Rp1.996.500)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Kloset duduk menengah — MENENGAH s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SAN-AMSTD-WINSTON',
        category: 'SANITARY',
        name: 'Kloset Duduk American Standard My Winston Dual Flush',
        brand: 'American Standard',
        product: 'My Winston',
        specification: 'Kloset duduk dual flush (single flush Rp1.486.000–Rp1.494.884; Tokopedia/Shopee single flush Rp1.699.500–Rp1.799.500)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-AMSTD-LOVEN',
        category: 'SANITARY',
        name: 'Kloset Duduk American Standard Loven Dual Flush AS 23 cm',
        brand: 'American Standard',
        product: 'Loven',
        specification: 'Kloset duduk dual flush (diskon dari Rp2.699.000; listing lain Rp2.490.000–Rp2.590.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Kloset duduk premium — PREMIUM s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SAN-TOTO-CW660NJ',
        category: 'SANITARY',
        name: 'Kloset Duduk TOTO CW660NJ + SW660J',
        brand: 'TOTO',
        product: 'CW660NJ',
        specification: 'Kloset duduk TOTO CW660NJ (diskon 25% dari Rp4.370.000; rentang Rp2.959.000–Rp3.720.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-TOTO-WALLHUNG',
        category: 'SANITARY',
        name: 'TOTO Toilet Bowl Wall Hung (harga mulai)',
        brand: 'TOTO',
        product: 'Wall Hung',
        specification: 'HARGA MULAI Monotaro, belum termasuk PPN, tanpa model spesifik — model wall-hung TOTO riil (CW822NJ/CW274J/CW620NJ) Rp8.800.000–Rp15.000.000',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SAN-SMART-ST010',
        category: 'SANITARY',
        name: 'Smart Toilet Volk ST-010 Otomatis',
        brand: 'Volk',
        product: 'ST-010',
        specification: 'Smart toilet otomatis (batas bawah; Tidal TD133 Rp3.235.000; AmStd/Tidal full automatic s.d. Rp6.530.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Keran wastafel — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KRN-ONDA-Y321C',
        category: 'KRAN',
        name: 'Keran Wastafel Onda Y321C',
        brand: 'Onda',
        product: 'Y321C',
        specification: 'Keran wastafel Onda model TOTO (rentang Rp183.000–Rp205.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-TOTO-T23B',
        category: 'KRAN',
        name: 'Keran Wastafel TOTO Sink Tap T23B13V7NB',
        brand: 'TOTO',
        product: 'T23B13V7NB',
        specification: 'Keran wastafel TOTO sink tap',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-TOTO-TX109',
        category: 'KRAN',
        name: 'Keran Wastafel TOTO TX109KEA',
        brand: 'TOTO',
        product: 'TX109KEA',
        specification: 'Keran wastafel TOTO TX109KEA',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-TOTO-TX115',
        category: 'KRAN',
        name: 'Keran Wastafel TOTO TX115LRS Lavatory Faucet',
        brand: 'TOTO',
        product: 'TX115LRS',
        specification: 'Keran wastafel TOTO TX115LRS (listing lain Rp3.666.487)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Keran tembok — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KRN-ONDA-A801',
        category: 'KRAN',
        name: 'Keran Tembok Onda A 801 T 1/2 inch',
        brand: 'Onda',
        product: 'A 801 T',
        specification: 'Keran tembok Onda 1/2 inch (rentang Rp78.000–Rp107.500)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-AMSTD-TP0009',
        category: 'KRAN',
        name: 'Keran Tembok American Standard TP 0009 (B 609 C)',
        brand: 'American Standard',
        product: 'TP 0009',
        specification: 'Keran tembok AmStd TP 0009 (varian F062G102 Rp325.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-WASSER-TL2065',
        category: 'KRAN',
        name: 'Keran Tembok Wasser TL2-065W',
        brand: 'Wasser',
        product: 'TL2-065W',
        specification: 'Keran tembok Wasser TL2-065W (rentang Rp395.000–Rp750.500)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-AMSTD-TP0011',
        category: 'KRAN',
        name: 'Keran Tembok American Standard TP 0011 Two Way Tap',
        brand: 'American Standard',
        product: 'TP 0011',
        specification: 'Keran tembok AmStd TP 0011 two way tap (varian Rp513.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Keran dapur — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KRN-ONDA-VTUL',
        category: 'KRAN',
        name: 'Keran Dapur Onda V-TUL Flexi Tanam 1/2 inch',
        brand: 'Onda',
        product: 'V-TUL Flexi',
        specification: 'Keran dapur Onda V-TUL flexi tanam 1/2 inch',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-WASSER-TL140',
        category: 'KRAN',
        name: 'Keran Dapur Wasser TL-140 Angsa Meja',
        brand: 'Wasser',
        product: 'TL-140',
        specification: 'Keran dapur Wasser TL-140 angsa meja (rentang Rp424.000–Rp650.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-TOTO-TX603',
        category: 'KRAN',
        name: 'Keran Dapur TOTO TX603MEB',
        brand: 'TOTO',
        product: 'TX603MEB',
        specification: 'Keran dapur TOTO TX603MEB (coret Rp1.060.000; listing lain Rp951.500–Rp1.045.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-KRN-PALOMA-FCP2561',
        category: 'KRAN',
        name: 'Keran Dapur Paloma FCP 2561',
        brand: 'Paloma',
        product: 'FCP 2561',
        specification: 'Keran dapur Paloma FCP 2561 (coret Rp2.550.000; listing lain Rp1.610.694)',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Shower set — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SHW-JAYCO-JS62022',
        category: 'SHOWER',
        name: 'Shower Tiang Column Set JAYCO JS62022 Stainless',
        brand: 'JAYCO',
        product: 'JS62022',
        specification: 'Shower tiang column set stainless, hand shower 4 mode',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-PALOMA-SSP1104',
        category: 'SHOWER',
        name: 'Shower Set Tiang Paloma SSP 1104 + Hand Shower',
        brand: 'Paloma',
        product: 'SSP 1104',
        specification: 'Shower set tiang + hand shower',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-WASSER-ESSP150',
        category: 'SHOWER',
        name: 'Shower Column Wasser Exclusive ESS-P150',
        brand: 'Wasser',
        product: 'ESS-P150',
        specification: 'Shower column exclusive Wasser ESS-P150',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-TX474',
        category: 'SHOWER',
        name: 'Shower Set TOTO TX474SPN Single Lever (Panas-Dingin)',
        brand: 'TOTO',
        product: 'TX474SPN',
        specification: 'Shower set single lever panas-dingin',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-GROHE-TEMPESTA',
        category: 'SHOWER',
        name: 'Shower Tiang Set Grohe Tempesta 100 27795001',
        brand: 'Grohe',
        product: 'Tempesta 100 27795001',
        specification: 'Shower tiang set Grohe Tempesta 100 (rentang Rp1.621.040–Rp1.762.000)',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-TX493',
        category: 'SHOWER',
        name: 'Shower Column Set TOTO TX493SRR 3 Way',
        brand: 'TOTO',
        product: 'TX493SRR',
        specification: 'Shower column set 3 way',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-KOHLER-ALEO',
        category: 'SHOWER',
        name: 'Shower Set Tiang Kohler Aleo 3-Way K-26245T-B4-CP',
        brand: 'Kohler',
        product: 'Aleo K-26245T-B4-CP',
        specification: 'Shower set tiang 3-way Kohler Aleo',
        unit: 'set',
        defaultWastePercent: 0,
      },

      // Hand shower — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SHW-AMSTD-GENIE',
        category: 'SHOWER',
        name: 'Hand Shower Set American Standard Genie',
        brand: 'American Standard',
        product: 'Genie',
        specification: 'Hand shower set (rentang Rp189.000–Rp195.000)',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-THX17',
        category: 'SHOWER',
        name: 'Hand Shower TOTO THX17ZB 1 Mode (Set + Selang & Gantungan)',
        brand: 'TOTO',
        product: 'THX17ZB',
        specification: 'Hand shower 1 mode, set + selang & gantungan (THX19B chrome Rp300.000–Rp344.000)',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-AMSTD-FF1',
        category: 'SHOWER',
        name: 'Hand Shower American Standard FF1 CN521H',
        brand: 'American Standard',
        product: 'FF1 CN521H',
        specification: 'Hand shower AmStd FF1',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-THX118',
        category: 'SHOWER',
        name: 'Hand Shower Set TOTO THX118SESMN 2 Mode',
        brand: 'TOTO',
        product: 'THX118SESMN',
        specification: 'Hand shower set 2 mode (rentang Rp798.745–Rp812.000; AmStd A-6014-HS 3-Function Rp651.000; Grohe Tempesta Rp525.000)',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-TX472',
        category: 'SHOWER',
        name: 'Hand Shower Set TOTO TX472SESMN',
        brand: 'TOTO',
        product: 'TX472SESMN',
        specification: 'Hand shower set TOTO TX472SESMN',
        unit: 'set',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-KOHLER-FLIPSIDE',
        category: 'SHOWER',
        name: 'Handshower Kit Kohler Flipside K-R15596T-CP',
        brand: 'Kohler',
        product: 'Flipside K-R15596T-CP',
        specification: 'Handshower kit Kohler Flipside (dari Rp8.354.000)',
        unit: 'set',
        defaultWastePercent: 0,
      },

      // Jet shower — STANDAR s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SHW-AMSTD-TP404',
        category: 'SHOWER',
        name: 'Jet Shower American Standard TP404 Putih',
        brand: 'American Standard',
        product: 'TP404 Putih',
        specification: 'Jet shower AmStd TP404 putih (rentang Rp199.000–Rp251.000; varian chrome Rp298.000–Rp344.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-THX20',
        category: 'SHOWER',
        name: 'Jet Shower Bidet Spray TOTO THX20NB White',
        brand: 'TOTO',
        product: 'THX20NB',
        specification: 'Jet shower bidet spray TOTO THX20NB white (rentang Rp289.000–Rp347.400)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-AMSTD-DUOSTIX',
        category: 'SHOWER',
        name: 'Jet Washer American Standard DuoStix White',
        brand: 'American Standard',
        product: 'DuoStix',
        specification: 'Jet washer AmStd DuoStix white (rentang Rp357.000–Rp411.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-TX403',
        category: 'SHOWER',
        name: 'Shower Spray TOTO TX403SEV2CR Chrome w/ Stop Valve',
        brand: 'TOTO',
        product: 'TX403SEV2CR',
        specification: 'Shower spray chrome + stop valve (rentang Rp468.200–Rp499.904; TX403SMCRB Rp587.170–Rp827.000; AmStd F72002H0 Rp662.222–Rp742.222; Grohe Tempesta-F Rp645.000–Rp670.000)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-TOTO-TB19',
        category: 'SHOWER',
        name: 'Shower Spray TOTO TB19CSMCR Chrome',
        brand: 'TOTO',
        product: 'TB19CSMCR',
        specification: 'Shower spray chrome TOTO TB19CSMCR (Kohler Spacity K-29152T-CP Rp606.318)',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SHW-KOHLER-LUXE',
        category: 'SHOWER',
        name: 'Hygiene Spray Kohler Luxe K-R77364T-2BL',
        brand: 'Kohler',
        product: 'Luxe K-R77364T-2BL',
        specification: 'Hygiene spray Kohler Luxe matte black',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Kitchen sink — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-SNK-ROYAL-SB42',
        category: 'SINK',
        name: 'Kitchen Sink Royal SB 42 Stainless Steel 48x40x15 cm',
        brand: 'Royal',
        product: 'SB 42',
        specification: 'Sink stainless SS 430, 0,6 mm, 48x40x15 cm, sink only',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-ROYAL-SB35',
        category: 'SINK',
        name: 'Kitchen Sink Royal SB 35 1 Lubang + Sayap 86x43 cm',
        brand: 'Royal',
        product: 'SB 35',
        specification: 'Sink stainless 1 lubang + sayap, 86x43 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-TIDY-ZN088',
        category: 'SINK',
        name: 'Kitchen Sink TIDY ZN-088 44x45 cm',
        brand: 'TIDY',
        product: 'ZN-088',
        specification: 'Kitchen sink TIDY ZN-088, 44x45 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-ENCHANT-E1070',
        category: 'SINK',
        name: 'Kitchen Sink Enchanting E1070 SS 304 58x43x20,5 cm',
        brand: 'Enchanting',
        product: 'E1070',
        specification: 'Sink stainless SS 304 1 lubang, 58x43x20,5 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-CGS-ESSANTA45',
        category: 'SINK',
        name: 'Kitchen Sink CGS Essanta 45 Stainless 42,8x41,9x17 cm',
        brand: 'CGS',
        product: 'Essanta 45',
        specification: 'Kitchen sink stainless 1 lubang CGS Essanta 45, 42,8x41,9x17 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-VALPRA-VST6045',
        category: 'SINK',
        name: 'Kitchen Sink Valpra VST 6045 Stainless 60x45 cm',
        brand: 'Valpra',
        product: 'VST 6045',
        specification: 'Kitchen sink stainless Valpra VST 6045, 60x45 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-MODENA-KS3120',
        category: 'SINK',
        name: 'Kitchen Sink Modena KS 3120',
        brand: 'Modena',
        product: 'KS 3120',
        specification: 'Kitchen sink stainless Modena KS 3120',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-VALPRA-VHE6045',
        category: 'SINK',
        name: 'Kitchen Sink Valpra VHE 6045 Stainless 60x45 cm',
        brand: 'Valpra',
        product: 'VHE 6045',
        specification: 'Kitchen sink stainless Valpra VHE 6045, 60x45 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-BLANCO-SUPRA450',
        category: 'SINK',
        name: 'Kitchen Sink BLANCO Supra 450-U Stainless 48x43x17,5 cm',
        brand: 'BLANCO',
        product: 'Supra 450-U',
        specification: 'Kitchen sink stainless 1 lubang BLANCO Supra 450-U, undermount',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-CGS-SICILY75',
        category: 'SINK',
        name: 'Kitchen Sink CGS Sicily 75-IU SS 304 75x45x20 cm',
        brand: 'CGS',
        product: 'Sicily 75-IU',
        specification: 'Kitchen sink stainless SS 304 CGS Sicily 75-IU, 75x45x20 cm',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-BLANCO-KARIS500',
        category: 'SINK',
        name: 'Kitchen Sink BLANCO Karis 500-U Stainless 54x44x19 cm',
        brand: 'BLANCO',
        product: 'Karis 500-U',
        specification: 'Kitchen sink stainless 1 lubang BLANCO Karis 500-U, undermount',
        unit: 'buah',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-SNK-BLANCO-QUATRUS600',
        category: 'SINK',
        name: 'Kitchen Sink BLANCO Quatrus 600-IU SS 304 18/10 64x44x20 cm',
        brand: 'BLANCO',
        product: 'Quatrus 600-IU',
        specification: 'Kitchen sink stainless SS 304 18/10 BLANCO Quatrus 600-IU, topmount/undermount',
        unit: 'buah',
        defaultWastePercent: 0,
      },

      // Keramik lantai 40x40 — STANDAR s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KER-MULIA-4040',
        category: 'KERAMIK',
        name: 'Keramik Lantai Mulia Putih Glossy 40x40',
        brand: 'Mulia',
        size: '40x40 cm',
        specification: 'Keramik lantai 40x40, putih glossy | 1 dus (6 pcs = 1 m2 menurut sumber)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (6 pcs = 1 m2 menurut sumber)']
      },
      {
        id: 'MAT-KER-MULIA-BRICO4040',
        category: 'KERAMIK',
        name: 'Keramik Lantai Mulia Brico Terracota 40x40 KW 1 Semi Kasar',
        brand: 'Mulia',
        size: '40x40 cm',
        specification: 'Keramik lantai 40x40 semi kasar, terracota | 1 dus (6 pcs = 0,96 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (6 pcs = 0,96 m2)']
      },
      {
        id: 'MAT-KER-KIA-DES4040',
        category: 'KERAMIK',
        name: 'Keramik Lantai KIA Desember Grey 40x40 KW 1 Kasar/Doff',
        brand: 'KIA',
        size: '40x40 cm',
        specification: 'Keramik lantai 40x40 kasar/doff | 1 dus (6 pcs = 0,96 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (6 pcs = 0,96 m2)']
      },
      {
        id: 'MAT-KER-KIA-ROCKY4040',
        category: 'KERAMIK',
        name: 'Keramik Lantai KIA Rocky 40x40 KW 1',
        brand: 'KIA',
        size: '40x40 cm',
        specification: 'Keramik lantai 40x40 KIA Rocky KW 1 | 1 dus (6 pcs = 0,96 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (6 pcs = 0,96 m2)']
      },
      {
        id: 'MAT-KER-KIA-ZIYA4040',
        category: 'KERAMIK',
        name: 'Keramik Lantai KIA Ziya Grey 40x40 KW 1 Vintage Matt',
        brand: 'KIA',
        size: '40x40 cm',
        specification: 'Keramik lantai 40x40 vintage matt | 1 dus (6 pcs = 0,96 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (6 pcs = 0,96 m2)']
      },

      // Keramik lantai 60x60 — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KER-ARWANA-6060',
        category: 'KERAMIK',
        name: 'Keramik Arwana 60x60 Polos Ekonomis',
        brand: 'Arwana',
        size: '60x60 cm',
        specification: 'Keramik Arwana 60x60 polos ekonomis, kisaran seri | 1 dus (4 pcs = 1,44 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (4 pcs = 1,44 m2)']
      },
      {
        id: 'MAT-KER-HABITAT-6060',
        category: 'KERAMIK',
        name: 'Floor Tile Habitat KW.A 60x60',
        brand: 'Habitat',
        size: '60x60 cm',
        specification: 'Floor tile Habitat KW.A 60x60 | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-BIANCO6060',
        category: 'KERAMIK',
        name: 'Granit Roman Bianco Glossy 60x60',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Bianco glossy 60x60 | 1 dus (4 pcs = 1,44 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (4 pcs = 1,44 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-PAVIA6060',
        category: 'KERAMIK',
        name: 'Granit Roman Pavia Matte Grey 60x60',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Pavia matte grey 60x60 | 1 dus (4 pcs = 1,44 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (4 pcs = 1,44 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-MELB6060',
        category: 'KERAMIK',
        name: 'Granit Roman Design Mood dMelbourne White 60x60 Grade A',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Design Mood dMelbourne White Grade A (Grandstone) | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-BERGAMO6060',
        category: 'KERAMIK',
        name: 'Granit Roman dBergamo Rustic 60x60',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman dBergamo rustic 60x60 | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-PORTLAND6060',
        category: 'KERAMIK',
        name: 'Granit Roman Design Mood dPortland Beige 60x60 Grade A',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Design Mood dPortland Beige Grade A | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-POLARIS6060',
        category: 'KERAMIK',
        name: 'Granit Roman Design Mood Polaris Nero 60x60 Grade A',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Design Mood Polaris Nero Grade A | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-SIBERIA6060',
        category: 'KERAMIK',
        name: 'Granit Roman Siberia White 60x60',
        brand: 'Roman',
        size: '60x60 cm',
        specification: 'Granit Roman Siberia White 60x60 | 1 dus (3 pcs = 1,08 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (3 pcs = 1,08 m2)']
      },
      {
        id: 'MAT-KER-NIRO-6060',
        category: 'KERAMIK',
        name: 'Granit Niro 60x60',
        brand: 'Niro Granite',
        size: '60x60 cm',
        specification: 'Granit Niro 60x60, kisaran seri | 1 dus (4 pcs = 1,44 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (4 pcs = 1,44 m2)']
      },
      {
        id: 'MAT-KER-INDOGRESS-6060',
        category: 'KERAMIK',
        name: 'Granit Indogress 60x60 Polished/Matte',
        brand: 'Indogress',
        size: '60x60 cm',
        specification: 'Granit Indogress 60x60 polished/matte, kisaran seri | 1 dus (4 pcs = 1,44 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (4 pcs = 1,44 m2)']
      },

      // Keramik kamar mandi 20x20 — STANDAR s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KER-ASIA-GALAXY2020',
        category: 'KERAMIK',
        name: 'Keramik Lantai Asia Galaxy Brown 20x20 KW 1',
        brand: 'Asia Tile',
        size: '20x20 cm',
        specification: 'Keramik lantai kamar mandi 20x20 KW 1 | 1 dus (25 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (25 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-DCERVIA2020',
        category: 'KERAMIK',
        name: 'Keramik Lantai Roman G227250 dCervia Perla 20x20 KW 2 Matt',
        brand: 'Roman',
        size: '20x20 cm',
        specification: 'Keramik lantai Roman dCervia Perla 20x20 KW 2 matt | 1 dus (25 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (25 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-ROMAN-DTEGEL2020',
        category: 'KERAMIK',
        name: 'Keramik Tegel Roman d\'Tegel Prabu 20x20 Grade A Motif Vintage',
        brand: 'Roman',
        size: '20x20 cm',
        specification: 'Keramik tegel motif vintage Roman d\'Tegel Prabu 20x20 Grade A (Archipelago Series) | 1 dus (25 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (25 pcs = 1,00 m2)']
      },

      // Keramik dinding 25x40 — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-KER-ASIA-EDEN2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Asia Tile Eden Grey/Cream 25x40 KW 1',
        brand: 'Asia Tile',
        size: '25x40 cm',
        specification: 'Keramik dinding 25x40 KW 1 | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-MULIA-TIMBER2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Mulia Timber Grey 25x40 KW 1',
        brand: 'Mulia',
        size: '25x40 cm',
        specification: 'Keramik dinding 25x40 KW 1 | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-PLATINUM-MARBLE2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Platinum Marble Glossy 25x40',
        brand: 'Platinum',
        size: '25x40 cm',
        specification: 'Keramik dinding 25x40 marble glossy | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-MULIA-ALTIMA2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Mulia Signature Altima Blue 25x40 KW 1',
        brand: 'Mulia',
        size: '25x40 cm',
        specification: 'Keramik dinding Mulia Signature 25x40 KW 1 | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-MULIA-TIMBERBEIGE2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Mulia Timber Beige 25x40 KW 1',
        brand: 'Mulia',
        size: '25x40 cm',
        specification: 'Keramik dinding Mulia 25x40 KW 1 | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-PLATINUM-ALICE2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Platinum Alice Gold Embossed 25x40 KW 1',
        brand: 'Platinum',
        size: '25x40 cm',
        specification: 'Keramik dinding 25x40 embossed | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },
      {
        id: 'MAT-KER-PLATINUM-HOLDEN2540',
        category: 'KERAMIK',
        name: 'Keramik Dinding Platinum Holden Basic 25x40',
        brand: 'Platinum',
        size: '25x40 cm',
        specification: 'Keramik dinding Platinum Holden Basic 25x40, kisaran | 1 dus (10 pcs = 1,00 m2)',
        unit: 'm2',
        defaultWastePercent: 5,
        packagingOptions: ['1 dus (10 pcs = 1,00 m2)']
      },

      // Grendel — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-HDW-KENMASTER-8057',
        category: 'HARDWARE',
        name: 'Grendel Pintu Kenmaster 8057 Antik',
        brand: 'Kenmaster',
        product: '8057',
        specification: 'Grendel pintu Kenmaster 8057 antik (harga normal Rp18.759)',
        unit: 'pcs',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-DEKKSON-DBAL805',
        category: 'HARDWARE',
        name: 'Grendel Pintu Aluminium Dekkson DB AL805 Door Bolt',
        brand: 'Dekkson',
        product: 'DB AL805',
        specification: 'Grendel pintu aluminium Dekkson DB AL805 door bolt',
        unit: 'pcs',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-YALE-YFB010',
        category: 'HARDWARE',
        name: 'Grendel Tanam Pintu Kayu Yale Flush Bolt YFB-010 150 mm',
        brand: 'Yale',
        product: 'YFB-010',
        specification: 'Grendel tanam Yale flush bolt 150 mm',
        unit: 'pcs',
        defaultWastePercent: 0,
      },

      // Kunci pintu — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-HDW-KENMASTER-BULAT',
        category: 'HARDWARE',
        name: 'Kunci Pintu Bulat Kenmaster 1 pc',
        brand: 'Kenmaster',
        product: 'Kunci Bulat',
        specification: 'Kunci pintu bulat Kenmaster 1 pc (harga normal Rp49.839; belum termasuk PPN menurut Monotaro)',
        unit: 'pcs',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-YALE-DC60',
        category: 'HARDWARE',
        name: 'Kunci Pintu Yale Double Cylinder 60 mm 10-0502-3030-00-22-11',
        brand: 'Yale',
        product: 'Double Cylinder 60 mm',
        specification: 'Kunci pintu Yale double cylinder 60 mm, 1 silinder + 3 anak kunci (sebelum diskon Rp316.300)',
        unit: 'pcs',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-PALOMA-CLP',
        category: 'HARDWARE',
        name: 'Kunci Pintu Paloma Cylinder CLP Double Computer/Standard Key Brass',
        brand: 'Paloma',
        product: 'Cylinder CLP',
        specification: 'Kunci pintu Paloma cylinder CLP double computer/standard key, brass (CLP 617/637/647/407/437/517/537/547/557/567/307/337/347/717/737)',
        unit: 'pcs',
        defaultWastePercent: 0,
      },

      // Engsel pintu — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-HDW-DEKKSON-ESIR',
        category: 'HARDWARE',
        name: 'Engsel Pintu Nylon/Nilon Dekkson 4 Inch ES IR Besi 2 mm',
        brand: 'Dekkson',
        product: 'ES IR 4 Inch',
        specification: 'Engsel pintu nylon Dekkson 4 inch, besi 2 mm, per pasang (2 pcs)',
        unit: 'pasang',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-SOLID-EK',
        category: 'HARDWARE',
        name: 'Engsel Pintu Solid EK.01/EK.02/EK.09 Ball Bearing Stainless 3/4/5 Inch',
        brand: 'Solid',
        product: 'EK.01/EK.02/EK.09',
        specification: 'Engsel pintu Solid ball bearing stainless 3/4/5 inch, per pasang (2 pcs + sekrup)',
        unit: 'pasang',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-YALE-Y2BB020',
        category: 'HARDWARE',
        name: 'Engsel Pintu Yale Stainless Steel SUS 304 Y2BB-020 Butt Hinges Fire Rated 102x76x3',
        brand: 'Yale',
        product: 'Y2BB-020',
        specification: 'Engsel pintu Yale SUS 304 butt hinges fire rated 102x76x3, per pcs',
        unit: 'pcs',
        defaultWastePercent: 0,
      },

      // Handle/gagang pintu — EKONOMIS s.d. PREMIUM (MP-B1)
      {
        id: 'MAT-HDW-FIXA-HANDLE',
        category: 'HARDWARE',
        name: 'Handle Kunci Pintu Serbaguna FIXA Bulat WC Toilet Stainless Steel',
        brand: 'FIXA',
        product: 'Handle Bulat WC',
        specification: 'Handle kunci pintu serbaguna bulat WC toilet stainless steel',
        unit: 'pcs',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-DEKKSON-LHTR0017',
        category: 'HARDWARE',
        name: 'Lever Handle Dekkson LHTR 0017 Tube Rose SUS 304',
        brand: 'Dekkson',
        product: 'LHTR 0017',
        specification: 'Lever handle tube rose Dekkson LHTR 0017 SUS 304, per pasang (termasuk 1 pasang escutcheon; belum termasuk mortise & cylinder; sebelum diskon Rp397.000)',
        unit: 'pasang',
        defaultWastePercent: 0,
      },
      {
        id: 'MAT-HDW-PALOMA-HRP5101',
        category: 'HARDWARE',
        name: 'Handle Roses Paloma HRP 5101 Titan Matte Satin Nickel Zamak-5',
        brand: 'Paloma',
        product: 'HRP 5101',
        specification: 'Handle roses Paloma HRP 5101 Titan, matte satin nickel, Zamak-5, per pasang',
        unit: 'pasang',
        defaultWastePercent: 0,
      },
      // Elektrikal
      {
        id: 'MAT-ELEK-SUP-NYM-15',
        category: 'ELEKTRIKAL',
        name: 'Kabel Listrik Supreme NYM 3x1.5 mm² Cu/PVC/PVC SNI',
        brand: 'Supreme',
        specification: 'Kabel Tembaga Tunggal 3 Inti 300/500V SNI IEC 60227',
        unit: 'roll',
        defaultWastePercent: 7,
        packagingOptions: ['Roll 50 m', 'Roll 100 m']
      },
      {
        id: 'MAT-ELEK-SUP-NYM-25',
        category: 'ELEKTRIKAL',
        name: 'Kabel Listrik Supreme NYM 3x2.5 mm² Stop Kontak',
        brand: 'Supreme',
        specification: 'Kabel Tembaga Tunggal 3 Inti 300/500V SNI IEC 60227',
        unit: 'roll',
        defaultWastePercent: 7,
        packagingOptions: ['Roll 50 m', 'Roll 100 m']
      },
      {
        id: 'MAT-ELEK-PHI-DOWN-9W',
        category: 'ELEKTRIKAL',
        name: 'Lampu LED Downlight Philips Meson 9W 6500K Cool Daylight',
        brand: 'Philips',
        series: 'Meson',
        product: 'Meson 59464 9W',
        specification: 'Integrated LED Recessed Downlight Cutout 105 mm 800 Lumen',
        unit: 'unit',
        defaultWastePercent: 2
      },

      // Plafon
      {
        id: 'MAT-PLA-JAYABOARD-9',
        category: 'PLAFON',
        name: 'Papan Gypsum Jayaboard Sheetrock Tebal 9 mm',
        brand: 'Jayaboard',
        series: 'Sheetrock',
        product: 'Standard 9mm',
        specification: 'Plasterboard Sag-Defying Strength 1200x2400 mm',
        size: '1.20 x 2.40 m (2.88 m²)',
        unit: 'lembar',
        coveragePerUnit: 2.88,
        defaultWastePercent: 5,
        packagingOptions: ['Lembar (2.88 m²)']
      },

      // Waterproofing
      {
        id: 'MAT-WAT-SIKA-107',
        category: 'WATERPROOFING',
        name: 'Waterproofing Sika SikaTop 107 Plus 2-Komponen Semen',
        brand: 'Sika',
        series: 'SikaTop 107',
        specification: 'Polymer-modified cementitious waterproofing slurry',
        size: '25 kg (20 kg bubuk + 5 kg cairan)',
        unit: 'set',
        coveragePerUnit: 12.5, // 2 kg/m2 for 2 coats
        defaultWastePercent: 5,
        packagingOptions: ['Set 25 kg']
      }
    ];

    for (const mat of defaultMaterials) {
      this.materials.set(mat.id, mat);
    }
  }

  // -------------------------------------------------------------
  // MATERIAL PRICE REFERENCES (DECOUPLED FROM MATERIAL ITSELF)
  // -------------------------------------------------------------
  private seedPriceReferences() {
    const prices: MaterialPriceReference[] = [
      { id: 'PR-1', materialId: 'MAT-KER-ROM-60', unitPrice: 225000, supplier: 'Mitra 10 Authorized', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-2', materialId: 'MAT-GRA-GRN-60', unitPrice: 295000, supplier: 'Granito Official Store', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-3', materialId: 'MAT-KER-MUL-30', unitPrice: 85000, supplier: 'Depo Bangunan', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-4', materialId: 'MAT-KER-ROM-WALL-3060', unitPrice: 195000, supplier: 'Mitra 10 Authorized', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-5', materialId: 'MAT-CAT-DULUX-EXT', unitPrice: 72000, supplier: 'Dulux Colour Centre', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-6', materialId: 'MAT-CAT-NIP-INT', unitPrice: 38000, supplier: 'Nippon Paint Flagship', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-7', materialId: 'MAT-CAT-JOTUN-EXT', unitPrice: 78000, supplier: 'Jotun Studio', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-8', materialId: 'MAT-SEM-TIGA-RODA-50', unitPrice: 76000, supplier: 'Distributor Semen Utama', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-9', materialId: 'MAT-MOR-MU-380', unitPrice: 115000, supplier: 'Distributor Mortar Utama', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-10', materialId: 'MAT-BES-KS-D13', unitPrice: 14500, supplier: 'Krakatau Steel Distributor', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-11', materialId: 'MAT-BAJ-WF-GG', unitPrice: 17500, supplier: 'Gunung Garuda Steel Hub', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-12', materialId: 'MAT-KCD-KENCANA-C75', unitPrice: 115000, supplier: 'Kencana Trussindo', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-13', materialId: 'MAT-ATP-SAKURA-ROOF', unitPrice: 95000, supplier: 'Sakura Roof Distributor', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-14', materialId: 'MAT-ATP-SPANDEK-35', unitPrice: 82000, supplier: 'Lysaght Center', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-15', materialId: 'MAT-PAV-BATA-6', unitPrice: 110000, supplier: 'Pabrik Conblock Cisalak', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-16', materialId: 'MAT-PAV-HEXA-8', unitPrice: 135000, supplier: 'Pabrik Conblock Cisalak', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-17', materialId: 'MAT-KANSTIN-1530', unitPrice: 48000, supplier: 'Pabrik Precast Sentul', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-18', materialId: 'MAT-BETON-K250', unitPrice: 920000, supplier: 'Adhimix Precast Batching Plant', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-19', materialId: 'MAT-BETON-K350', unitPrice: 1050000, supplier: 'Adhimix Precast Batching Plant', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-20', materialId: 'MAT-PIP-RUCIKA-AW-05', unitPrice: 32000, supplier: 'Distributor Pipa Rucika', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-21', materialId: 'MAT-PIP-RUCIKA-D-4', unitPrice: 145000, supplier: 'Distributor Pipa Rucika', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-22', materialId: 'MAT-SAN-TOTO-CW420', unitPrice: 2450000, supplier: 'TOTO Gallery Surabaya / Jakarta', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-23', materialId: 'MAT-SAN-TOTO-LW246', unitPrice: 780000, supplier: 'TOTO Gallery Surabaya / Jakarta', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-24', materialId: 'MAT-ELEK-SUP-NYM-15', unitPrice: 420000, supplier: 'Glodok Electric Center', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-25', materialId: 'MAT-ELEK-SUP-NYM-25', unitPrice: 650000, supplier: 'Glodok Electric Center', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-26', materialId: 'MAT-ELEK-PHI-DOWN-9W', unitPrice: 65000, supplier: 'Philips Consumer Lighting', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-27', materialId: 'MAT-PLA-JAYABOARD-9', unitPrice: 82000, supplier: 'Distributor Jayaboard', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
      { id: 'PR-28', materialId: 'MAT-WAT-SIKA-107', unitPrice: 285000, supplier: 'Sika Construction Centre', location: 'Jabodetabek', effectiveDate: '2026-03-01' },
// Material Perintilan Batch 1 (MP-B1, 2026-12-01) — lanjutkan setelah PR-28.
// effectiveDate 2026-12-01; supplier = toko/marketplace sumber; location 'Nasional (online)'.
      { id: 'PR-29', materialId: 'MAT-SAN-VOLK-VE09', unitPrice: 145000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-30', materialId: 'MAT-SAN-INA-C2', unitPrice: 350000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-31', materialId: 'MAT-SAN-TOTO-CE7', unitPrice: 413000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-32', materialId: 'MAT-SAN-AMSTD-RAPIEX', unitPrice: 249000, supplier: 'Mitra10 (via HomeX 03-11-2026)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-33', materialId: 'MAT-SAN-TOTO-CE9', unitPrice: 1450000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-34', materialId: 'MAT-SAN-AMSTD-RAPIDX', unitPrice: 4993500, supplier: 'Klopmart', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-35', materialId: 'MAT-SAN-VOLK-C509', unitPrice: 458500, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-36', materialId: 'MAT-SAN-KIA-LUZERN', unitPrice: 473000, supplier: 'Tokopedia — Bazar Bangunan', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-37', materialId: 'MAT-SAN-TOTO-C51', unitPrice: 525000, supplier: 'Shopee (via iPrice)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-38', materialId: 'MAT-SAN-VOLK-SCILLA', unitPrice: 855400, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-39', materialId: 'MAT-SAN-KIA-VENUS', unitPrice: 1265500, supplier: 'Tokopedia — Bazar Bangunan', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-40', materialId: 'MAT-SAN-TOTO-CW633J', unitPrice: 1739465, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-41', materialId: 'MAT-SAN-AMSTD-WINSTON', unitPrice: 1639000, supplier: 'Mitra10 (via HomeX 03-11-2026)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-42', materialId: 'MAT-SAN-AMSTD-LOVEN', unitPrice: 2390000, supplier: 'Tokopedia — Depok Sanitary', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-43', materialId: 'MAT-SAN-TOTO-CW660NJ', unitPrice: 3277500, supplier: 'Tokopedia — TOTO Indonesia Official', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-44', materialId: 'MAT-SAN-TOTO-WALLHUNG', unitPrice: 1899900, supplier: 'Monotaro', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-45', materialId: 'MAT-SAN-SMART-ST010', unitPrice: 3240000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-46', materialId: 'MAT-KRN-ONDA-Y321C', unitPrice: 183000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-47', materialId: 'MAT-KRN-TOTO-T23B', unitPrice: 351750, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-48', materialId: 'MAT-KRN-TOTO-TX109', unitPrice: 781840, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-49', materialId: 'MAT-KRN-TOTO-TX115', unitPrice: 3096000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-50', materialId: 'MAT-KRN-ONDA-A801', unitPrice: 91100, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-51', materialId: 'MAT-KRN-AMSTD-TP0009', unitPrice: 305000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-52', materialId: 'MAT-KRN-WASSER-TL2065', unitPrice: 395000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-53', materialId: 'MAT-KRN-AMSTD-TP0011', unitPrice: 606000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-54', materialId: 'MAT-KRN-ONDA-VTUL', unitPrice: 197000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-55', materialId: 'MAT-KRN-WASSER-TL140', unitPrice: 435000, supplier: 'Tokopedia — Kransanitary30', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-56', materialId: 'MAT-KRN-TOTO-TX603', unitPrice: 763200, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-57', materialId: 'MAT-KRN-PALOMA-FCP2561', unitPrice: 1426135, supplier: 'Tokopedia (discovery feed)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-58', materialId: 'MAT-SHW-JAYCO-JS62022', unitPrice: 934430, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-59', materialId: 'MAT-SHW-PALOMA-SSP1104', unitPrice: 1127000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-60', materialId: 'MAT-SHW-WASSER-ESSP150', unitPrice: 1798000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-61', materialId: 'MAT-SHW-TOTO-TX474', unitPrice: 1351480, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-62', materialId: 'MAT-SHW-GROHE-TEMPESTA', unitPrice: 1621040, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-63', materialId: 'MAT-SHW-TOTO-TX493', unitPrice: 5507832, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-64', materialId: 'MAT-SHW-KOHLER-ALEO', unitPrice: 8071087, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-65', materialId: 'MAT-SHW-AMSTD-GENIE', unitPrice: 189000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-66', materialId: 'MAT-SHW-TOTO-THX17', unitPrice: 284250, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-67', materialId: 'MAT-SHW-AMSTD-FF1', unitPrice: 412500, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-68', materialId: 'MAT-SHW-TOTO-THX118', unitPrice: 798745, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-69', materialId: 'MAT-SHW-TOTO-TX472', unitPrice: 1136000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-70', materialId: 'MAT-SHW-KOHLER-FLIPSIDE', unitPrice: 4500000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-71', materialId: 'MAT-SHW-AMSTD-TP404', unitPrice: 199000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-72', materialId: 'MAT-SHW-TOTO-THX20', unitPrice: 289000, supplier: 'Tokopedia — Qhomemart', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-73', materialId: 'MAT-SHW-AMSTD-DUOSTIX', unitPrice: 357000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-74', materialId: 'MAT-SHW-TOTO-TX403', unitPrice: 468200, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-75', materialId: 'MAT-SHW-TOTO-TB19', unitPrice: 853831, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-76', materialId: 'MAT-SHW-KOHLER-LUXE', unitPrice: 1561498, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-77', materialId: 'MAT-SNK-ROYAL-SB42', unitPrice: 185000, supplier: 'Tokopedia — Bun Pusat Bahan Bangunan', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-78', materialId: 'MAT-SNK-ROYAL-SB35', unitPrice: 330835, supplier: 'Tokopedia — Royal Kitchen System Store', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-79', materialId: 'MAT-SNK-TIDY-ZN088', unitPrice: 305114, supplier: 'Mitra10', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-80', materialId: 'MAT-SNK-ENCHANT-E1070', unitPrice: 612000, supplier: 'Tokopedia — Toko Abah 1', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-81', materialId: 'MAT-SNK-CGS-ESSANTA45', unitPrice: 1132000, supplier: 'Tokopedia — CGS Indonesia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-82', materialId: 'MAT-SNK-VALPRA-VST6045', unitPrice: 1078700, supplier: 'Shopee — Valpra', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-83', materialId: 'MAT-SNK-MODENA-KS3120', unitPrice: 1470000, supplier: 'Tokopedia — Amoris Mart', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-84', materialId: 'MAT-SNK-VALPRA-VHE6045', unitPrice: 1496092, supplier: 'Shopee — Valpra', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-85', materialId: 'MAT-SNK-BLANCO-SUPRA450', unitPrice: 2800000, supplier: 'Tokopedia — BLANCO Indonesia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-86', materialId: 'MAT-SNK-CGS-SICILY75', unitPrice: 3080000, supplier: 'Tokopedia — CGS Indonesia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-87', materialId: 'MAT-SNK-BLANCO-KARIS500', unitPrice: 5490000, supplier: 'Tokopedia — BLANCO Indonesia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-88', materialId: 'MAT-SNK-BLANCO-QUATRUS600', unitPrice: 7595000, supplier: 'Tokopedia — BLANCO Indonesia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-89', materialId: 'MAT-KER-MULIA-4040', unitPrice: 54000, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-90', materialId: 'MAT-KER-MULIA-BRICO4040', unitPrice: 67708, supplier: 'Tokopedia — Bangunan Plus', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-91', materialId: 'MAT-KER-KIA-DES4040', unitPrice: 83646, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-92', materialId: 'MAT-KER-KIA-ROCKY4040', unitPrice: 101042, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-93', materialId: 'MAT-KER-KIA-ZIYA4040', unitPrice: 103647, supplier: 'Tokopedia — Depo Keramik ID', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-94', materialId: 'MAT-KER-ARWANA-6060', unitPrice: 65972, supplier: 'PropertyDay (Nov 2026)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-95', materialId: 'MAT-KER-HABITAT-6060', unitPrice: 113056, supplier: 'Mitra10 (via HomeX)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-96', materialId: 'MAT-KER-ROMAN-BIANCO6060', unitPrice: 89583, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-97', materialId: 'MAT-KER-ROMAN-PAVIA6060', unitPrice: 93750, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-98', materialId: 'MAT-KER-ROMAN-MELB6060', unitPrice: 181481, supplier: 'HomeX — Grandstone', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-99', materialId: 'MAT-KER-ROMAN-BERGAMO6060', unitPrice: 223889, supplier: 'HomeX — Fobuma', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-100', materialId: 'MAT-KER-ROMAN-PORTLAND6060', unitPrice: 245370, supplier: 'HomeX', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-101', materialId: 'MAT-KER-ROMAN-POLARIS6060', unitPrice: 282407, supplier: 'HomeX', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-102', materialId: 'MAT-KER-ROMAN-SIBERIA6060', unitPrice: 337685, supplier: 'HomeX — Fobuma', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-103', materialId: 'MAT-KER-NIRO-6060', unitPrice: 130000, supplier: 'Mitra10 (via HomeX)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-104', materialId: 'MAT-KER-INDOGRESS-6060', unitPrice: 130000, supplier: 'Mitra10 (via HomeX)', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-105', materialId: 'MAT-KER-ASIA-GALAXY2020', unitPrice: 55501, supplier: 'Tokopedia — Depo Keramik ID', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-106', materialId: 'MAT-KER-ROMAN-DCERVIA2020', unitPrice: 88000, supplier: 'Tokopedia — Muslimah Beauty Store', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-107', materialId: 'MAT-KER-ROMAN-DTEGEL2020', unitPrice: 343000, supplier: 'Shopee', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-108', materialId: 'MAT-KER-ASIA-EDEN2540', unitPrice: 55000, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-109', materialId: 'MAT-KER-MULIA-TIMBER2540', unitPrice: 61587, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-110', materialId: 'MAT-KER-PLATINUM-MARBLE2540', unitPrice: 65000, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-111', materialId: 'MAT-KER-MULIA-ALTIMA2540', unitPrice: 66216, supplier: 'Tokopedia — IM Bangunan', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-112', materialId: 'MAT-KER-MULIA-TIMBERBEIGE2540', unitPrice: 66216, supplier: 'Tokopedia — IM Bangunan', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-113', materialId: 'MAT-KER-PLATINUM-ALICE2540', unitPrice: 69000, supplier: 'Indah Murni', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-114', materialId: 'MAT-KER-PLATINUM-HOLDEN2540', unitPrice: 65000, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-115', materialId: 'MAT-HDW-KENMASTER-8057', unitPrice: 16900, supplier: 'Monotaro', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-116', materialId: 'MAT-HDW-DEKKSON-DBAL805', unitPrice: 49810, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-117', materialId: 'MAT-HDW-YALE-YFB010', unitPrice: 199900, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-118', materialId: 'MAT-HDW-KENMASTER-BULAT', unitPrice: 44900, supplier: 'Monotaro', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-119', materialId: 'MAT-HDW-YALE-DC60', unitPrice: 193108, supplier: 'Tokopedia — GGesta', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-120', materialId: 'MAT-HDW-PALOMA-CLP', unitPrice: 332865, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-121', materialId: 'MAT-HDW-DEKKSON-ESIR', unitPrice: 27500, supplier: 'Tokopedia — Golden Key MK', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-122', materialId: 'MAT-HDW-SOLID-EK', unitPrice: 80000, supplier: 'Tokopedia — TB Megah Bangunan Jakarta', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-123', materialId: 'MAT-HDW-YALE-Y2BB020', unitPrice: 168900, supplier: 'Tokopedia — GGesta', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-124', materialId: 'MAT-HDW-FIXA-HANDLE', unitPrice: 104120, supplier: 'Tokopedia', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-125', materialId: 'MAT-HDW-DEKKSON-LHTR0017', unitPrice: 259600, supplier: 'Tokopedia — Dekkson Official Shop', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
      { id: 'PR-126', materialId: 'MAT-HDW-PALOMA-HRP5101', unitPrice: 1267500, supplier: 'Tokopedia — Gerai Kunci Kran', location: 'Nasional (online)', effectiveDate: '2026-12-01' },
    ];

    for (const pr of prices) {
      if (!this.priceReferences.has(pr.materialId)) {
        this.priceReferences.set(pr.materialId, []);
      }
      this.priceReferences.get(pr.materialId)!.push(pr);
    }
  }

  // -------------------------------------------------------------
  // PUBLIC QUERY APIs
  // -------------------------------------------------------------
  public getAllMaterials(): MaterialItem[] {
    return Array.from(this.materials.values());
  }

  public getMaterialsByCategory(category: string): MaterialItem[] {
    const norm = category.toUpperCase().trim();
    return Array.from(this.materials.values()).filter(
      m => m.category.toUpperCase().trim() === norm
    );
  }

  public getMaterialById(id: string): MaterialItem | undefined {
    return this.materials.get(id);
  }

  /**
   * Price Resolution Hierarchy:
   * 1. Project Specific Overrides
   * 2. Supplier & Regional Match
   * 3. Latest Verified Reference Price
   * 4. 0 with PRICE_NOT_FOUND indicator
   */
  public getMaterialPrice(
    materialId: string,
    preferredSupplier?: string,
    preferredLocation?: string
  ): { unitPrice: number; supplier: string; source: string; effectiveDate: string; location: string } {
    const refs = this.priceReferences.get(materialId) || [];
    if (refs.length === 0) {
      return {
        unitPrice: 0,
        supplier: 'PRICE_NOT_FOUND',
        source: 'NO_REFERENCE',
        effectiveDate: new Date().toISOString(),
        location: ''
      };
    }

    if (preferredSupplier) {
      const match = refs.find(r => r.supplier.toLowerCase().includes(preferredSupplier.toLowerCase()));
      if (match) {
        return {
          unitPrice: match.unitPrice,
          supplier: match.supplier,
          source: 'SUPPLIER_MATCH',
          effectiveDate: match.effectiveDate,
          location: match.location
        };
      }
    }

    if (preferredLocation) {
      const match = refs.find(r => r.location.toLowerCase().includes(preferredLocation.toLowerCase()));
      if (match) {
        return {
          unitPrice: match.unitPrice,
          supplier: match.supplier,
          source: 'REGIONAL_MATCH',
          effectiveDate: match.effectiveDate,
          location: match.location
        };
      }
    }

    // Default to the first official reference
    const defaultRef = refs[0];
    return {
      unitPrice: defaultRef.unitPrice,
      supplier: defaultRef.supplier,
      source: 'OFFICIAL_PRICE_REFERENCE',
      effectiveDate: defaultRef.effectiveDate,
      location: defaultRef.location
    };
  }

  // -------------------------------------------------------------
  // COVERAGE & PACKAGING CALCULATIONS
  // -------------------------------------------------------------
  /**
   * Deterministic material consumption calculation
   * e.g. Area 286.2 m² of paint with coverage 10 m²/L and 10% waste = 31.48 L
   */
  public calculateMaterialCoverage(
    materialId: string,
    targetAreaOrVolume: number,
    customWastePercent?: number
  ): {
    baseQuantity: number;
    wastePercent: number;
    wasteQuantity: number;
    totalRequired: number;
    unit: string;
    packagingAdvice: string;
  } {
    const mat = this.materials.get(materialId);
    const waste = customWastePercent !== undefined
      ? customWastePercent
      : (mat?.defaultWastePercent || 5);

    if (!mat || !mat.coveragePerUnit || mat.coveragePerUnit <= 0) {
      const wasteQty = SafeDecimalEngine.safeMultiply(targetAreaOrVolume, waste / 100, 2);
      const total = SafeDecimalEngine.safeAdd(targetAreaOrVolume, wasteQty);
      return {
        baseQuantity: targetAreaOrVolume,
        wastePercent: waste,
        wasteQuantity: wasteQty,
        totalRequired: total,
        unit: mat?.unit || 'unit',
        packagingAdvice: `${total} ${mat?.unit || 'unit'} (Standar tanpa konversi kemasan)`
      };
    }

    // Base quantity in packaging unit (e.g. Liters or Cartons)
    const base = SafeDecimalEngine.safeDivide(targetAreaOrVolume, mat.coveragePerUnit, 2);
    const wasteQty = SafeDecimalEngine.safeMultiply(base, waste / 100, 2);
    const total = SafeDecimalEngine.safeRound(SafeDecimalEngine.safeAdd(base, wasteQty), 2);

    let packagingAdvice = `${total} ${mat.unit}`;
    if (mat.packagingOptions && mat.packagingOptions.length > 0) {
      // Recommend purchasing breakdown for common paint containers (20L, 5L, 1L)
      if (mat.unit === 'liter') {
        let remainder = total;
        const p20 = Math.floor(remainder / 20);
        remainder -= p20 * 20;
        const p5 = Math.floor(remainder / 5);
        remainder -= p5 * 5;
        const p1 = Math.ceil(remainder);
        const parts: string[] = [];
        if (p20 > 0) parts.push(`${p20}x Pail 20 L`);
        if (p5 > 0) parts.push(`${p5}x Kaleng 5 L`);
        if (p1 > 0) parts.push(`${p1}x Kaleng 1 L`);
        packagingAdvice = parts.length > 0 ? parts.join(' + ') : `${Math.ceil(total)} Liter`;
      } else {
        packagingAdvice = `${Math.ceil(total)} ${mat.packagingOptions[0]}`;
      }
    }

    return {
      baseQuantity: base,
      wastePercent: waste,
      wasteQuantity: wasteQty,
      totalRequired: total,
      unit: mat.unit,
      packagingAdvice
    };
  }

  // -------------------------------------------------------------
  // PROJECT MATERIAL SPECIFICATION MANAGEMENT
  // -------------------------------------------------------------
  public getProjectSpec(projectId: string): ProjectMaterialSpecification {
    let spec = this.projectSpecifications.get(projectId);
    if (!spec) {
      spec = {
        projectId,
        categoryDefaults: {
          KERAMIK: 'MAT-KER-ROM-60',
          GRANIT: 'MAT-GRA-GRN-60',
          CAT_INTERIOR: 'MAT-CAT-NIP-INT',
          CAT_EKSTERIOR: 'MAT-CAT-DULUX-EXT',
          PAVING: 'MAT-PAV-BATA-6',
          SANITARY: 'MAT-SAN-TOTO-CW420',
          ATAP: 'MAT-ATP-SAKURA-ROOF'
        },
        itemOverrides: {}
      };
      this.projectSpecifications.set(projectId, spec);
    }
    return spec;
  }

  public setProjectCategoryDefault(projectId: string, category: string, materialId: string) {
    const spec = this.getProjectSpec(projectId);
    spec.categoryDefaults[category.toUpperCase()] = materialId;
    this.persistSpecs();
  }

  public setItemMaterialOverride(
    projectId: string,
    itemId: string,
    materialId: string,
    customWaste?: number,
    notes?: string
  ): UserOverrideRecord {
    const spec = this.getProjectSpec(projectId);
    spec.itemOverrides[itemId] = {
      materialId,
      customWastePercent: customWaste,
      notes
    };
    this.persistSpecs();

    const record: UserOverrideRecord = {
      field: 'materialSpecification',
      originalValue: 'TEMPLATE_DEFAULT',
      userValue: materialId,
      source: 'USER_OVERRIDE',
      updatedBy: 'ESTIMATOR_USER',
      updatedAt: new Date().toISOString(),
      reason: notes || 'Pilihan material kustom pengguna proyek'
    };
    return record;
  }

  // -------------------------------------------------------------
  // LOCALSTORAGE PERSISTENCE
  // -------------------------------------------------------------
  private loadPersistedSpecs() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY_PROJECT_SPECS);
        if (raw) {
          const parsed = JSON.parse(raw);
          for (const [k, v] of Object.entries(parsed)) {
            this.projectSpecifications.set(k, v as ProjectMaterialSpecification);
          }
        }
      }
    } catch (e) {
      console.warn('Failed to load project material specifications from localStorage', e);
    }
  }

  private persistSpecs() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const obj: Record<string, ProjectMaterialSpecification> = {};
        for (const [k, v] of this.projectSpecifications.entries()) {
          obj[k] = v;
        }
        window.localStorage.setItem(STORAGE_KEY_PROJECT_SPECS, JSON.stringify(obj));
      }
    } catch (e) {
      console.warn('Failed to persist project material specifications to localStorage', e);
    }
  }
}
