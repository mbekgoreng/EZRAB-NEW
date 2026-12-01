/**
 * EZRAB — Universal Construction Template & Estimation Engine Service
 * 
 * Manages:
 * - Multi-sector official construction template library (Rumah, Jalan, Perkerasan, SDA, Gedung, dll)
 * - 3-Tier Detail Level Engine (STANDARD, PROFESSIONAL, COMPREHENSIVE)
 * - Conditional Rules & Optional Works execution
 * - Material Ecosystem integration (Material !== Price)
 * - Dynamic parameter evaluation & deterministic QTO
 * - LocalStorage persistence for user custom templates ("Template Saya")
 * - Immutable official template protection
 * - Audit Trail & Traceability for generated RAB items
 */

import {
  RabTemplate,
  TemplateCategory,
  TemplateParameter,
  ConstructionComponentTemplate,
  CustomAhspComponent,
  GeneratedTemplateRabResult,
  DetailLevel,
  TraceabilityRecord,
  AhspMappingStatus,
  TemplatePriceSummary,
  TemplateMappingReadiness
} from '../types/rabTemplate';
import { RabItem, ChatQtoTrace } from '../types';
import { SafeDecimalEngine } from '../engine/safeDecimalEngine';
import { MaterialLibraryService } from './materialLibraryService';
import { officialAhspRepository } from '../data/nationalCostDatabase/officialAhspRepository';
import { priceResolver2026 } from '../data/priceDatabase2026/resolver';
import { unitsCompatible } from '../data/priceDatabase2026/normalize';
import { CATALOG_180_TEMPLATES } from '../data/templateCatalog180';

const STORAGE_KEY_CUSTOM_TEMPLATES = 'ezrab_custom_rab_templates';

// ---------------------------------------------------------------------------
// Custom AHSP — komposer komponen (W8, S3-12, 2026-11-22).
//
// Item non-katalog (tanpa kode AHSP resmi) selama ini hanya bisa berharga
// via harga baked template (MARKET_REFERENCE) atau input manual user.
// Komposer ini memberi jalan ketiga yang ber-provenance: template author
// mendeklarasikan daftar komponen (tenaga kerja / material / peralatan +
// koefisien) di `ConstructionComponentTemplate.customComposition`, dan
// tiap komponen di-resolve ke master harga 2026 lewat
// `priceResolver2026.resolveResourcePrice` — mesin yang sama dengan
// komposisi AHSP resmi (`resolveAhspUnitPrice`), tanpa duplikasi data
// harga. Harga = jumlah biaya langsung komponen (basis DIRECT_COST).
//
// Aturan fail-closed (cermin aturan kanonis DED):
// - Komposisi PARTIAL (satu komponen saja tidak ter-resolve, atau
//   koefisien tidak valid) TIDAK PERNAH menghasilkan harga — jumlah
//   parsial tidak dipakai; resolver jatuh ke cabang harga referensi /
//   unresolved seperti biasa.
// - Tanpa fallback harga baked per komponen (template author yang ingin
//   harga baked memakai `comp.unitPrice` seperti sebelumnya).
// - Harga nasional (tanpa lokasi/periode) — sama dengan adapter kanonis.
// ---------------------------------------------------------------------------

/** Satu baris hasil komposisi: komponen + harga ter-resolve + subtotal. */
export interface CustomCompositionLine {
  resourceCode?: string;
  resourceName: string;
  resourceType: 'material' | 'labor' | 'equipment';
  coefficient: number;
  unit: string;
  /** Harga satuan master (null bila tidak ter-resolve). */
  unitPrice: number | null;
  /** koefisien × harga satuan, dibulatkan 2 desimal (null bila tak berharga). */
  amount: number | null;
  /** Nama sumber harga master (mis. 'Standar Bahan Cipta Karya SE 47/2026'). */
  sourceName: string | null;
}

export interface CustomCompositionResult {
  /** FULL = semua komponen ter-resolve (satu-satunya status yang berharga). */
  status: 'FULL' | 'PARTIAL' | 'MISSING';
  /** Jumlah biaya langsung komponen — HANYA bila FULL, selain itu null. */
  unitPrice: number | null;
  resolved: number;
  total: number;
  missing: Array<{ resourceName: string; unit: string; reason: string }>;
  /** Pecahan biaya langsung per jenis (untuk splits item RAB). */
  splits: { labor: number; material: number; equipment: number };
  lines: CustomCompositionLine[];
}

const EMPTY_COMPOSITION_SPLITS = { labor: 0, material: 0, equipment: 0 };

/**
 * Rakit harga satuan dari daftar komponen custom. Murni deterministik
 * (tanpa AI, tanpa network) — hanya membaca master harga 2026.
 */
export function composeCustomAhspPrice(components: CustomAhspComponent[]): CustomCompositionResult {
  const list = Array.isArray(components) ? components : [];
  if (list.length === 0) {
    return { status: 'MISSING', unitPrice: null, resolved: 0, total: 0, missing: [], splits: { ...EMPTY_COMPOSITION_SPLITS }, lines: [] };
  }
  const lines: CustomCompositionLine[] = [];
  const missing: CustomCompositionResult['missing'] = [];
  const splits = { ...EMPTY_COMPOSITION_SPLITS };
  let resolved = 0;
  for (const comp of list) {
    const coef = Number(comp?.coefficient);
    const name = String(comp?.resourceName || '').trim();
    const unit = String(comp?.unit || '').trim();
    const type = comp?.resourceType === 'labor' || comp?.resourceType === 'equipment' ? comp.resourceType : 'material';
    if (!Number.isFinite(coef) || coef <= 0) {
      missing.push({ resourceName: name || '(tanpa nama)', unit, reason: `koefisien tidak valid (${String(comp?.coefficient)}) — harus angka > 0` });
      lines.push({ resourceCode: comp?.resourceCode, resourceName: name, resourceType: type, coefficient: coef, unit, unitPrice: null, amount: null, sourceName: null });
      continue;
    }
    let res: ReturnType<typeof priceResolver2026.resolveResourcePrice> | null = null;
    try {
      res = priceResolver2026.resolveResourcePrice({
        resourceCode: comp?.resourceCode,
        resourceName: name,
        resourceType: type,
        unit,
      });
    } catch {
      res = null;
    }
    const price = res && res.status === 'RESOLVED' && res.price != null && res.price > 0 ? res.price : null;
    if (price === null) {
      missing.push({ resourceName: name || '(tanpa nama)', unit, reason: res?.explanation || 'tidak ditemukan di master harga 2026' });
      lines.push({ resourceCode: comp?.resourceCode, resourceName: name, resourceType: type, coefficient: coef, unit, unitPrice: null, amount: null, sourceName: null });
      continue;
    }
    const amount = Math.round(coef * price * 100) / 100;
    splits[type] = Math.round((splits[type] + amount) * 100) / 100;
    resolved++;
    lines.push({ resourceCode: comp?.resourceCode, resourceName: name, resourceType: type, coefficient: coef, unit, unitPrice: price, amount, sourceName: res?.source?.name ?? null });
  }
  const status = missing.length === 0 ? 'FULL' : resolved > 0 ? 'PARTIAL' : 'MISSING';
  const unitPrice = status === 'FULL'
    ? Math.round(lines.reduce((s, l) => s + (l.amount ?? 0), 0) * 100) / 100
    : null;
  return { status, unitPrice, resolved, total: list.length, missing, splits, lines };
}

/**
 * Tabel harga historis template (era AHSP 2022 / kode non-kanonis).
 *
 * KOREKSI KEJUJURAN (Katalog 180, Fase F): nama lama "Verified PUPR AHSP"
 * TIDAK terbukti — audit 2026-10-22 menunjukkan 0 dari 78 kode unik template
 * legacy ditemukan di katalog AHSP 2026 kanonis (officialAhspRepository)
 * maupun peta DHSP resmi. Tabel ini dipertahankan hanya sebagai arsip
 * dokumentasi nilai referensi lama dan TIDAK LAGI dipakai sebagai sumber
 * harga saat generate. Harga komponen template diperlakukan sebagai
 * REFERENCE_PRICE; harga resmi hanya datang dari resolver resmi.
 */
const VERIFIED_AHSP_PRICES: Record<string, { code: string; name: string; unit: string; price: number }> = {
  // 01. Persiapan
  'A.2.2.1.1': { code: 'A.2.2.1.1', name: 'Pembersihan dan Perataan Lapangan Kerja Proyek', unit: 'm2', price: 18500 },
  'A.2.2.1.4': { code: 'A.2.2.1.4', name: 'Pemasangan Bowplank dan Pengukuran Titik As Bangunan', unit: 'm1', price: 42000 },
  'A.2.2.1.9': { code: 'A.2.2.1.9', name: 'Pembersihan Lapangan Proyek', unit: 'm2', price: 8500 },
  // 02. Tanah & Pondasi
  'A.2.3.1.1': { code: 'A.2.3.1.1', name: 'Galian Tanah Biasa', unit: 'm3', price: 88500 },
  'A.2.3.1.2': { code: 'A.2.3.1.2', name: 'Galian Tanah Keras / Footplate', unit: 'm3', price: 105000 },
  'A.2.3.1.9': { code: 'A.2.3.1.9', name: 'Urugan Tanah Kembali Bekas Galian', unit: 'm3', price: 32000 },
  'A.2.3.1.11': { code: 'A.2.3.1.11', name: 'Urugan Pasir Alas Bawah Pondasi & Lantai', unit: 'm3', price: 185000 },
  'A.3.2.1.1': { code: 'A.3.2.1.1', name: 'Pasangan Batu Kosong (Aanstamping)', unit: 'm3', price: 540000 },
  'A.3.2.1.2': { code: 'A.3.2.1.2', name: 'Pasangan Pondasi Batu Kali Belah 1:5', unit: 'm3', price: 980000 },
  // 03. Struktur Beton Bertulang
  'A.4.1.1.1': { code: 'A.4.1.1.1', name: 'Lantai Kerja Beton Mutu Rendah B-0 (f\'c = 7.4 MPa)', unit: 'm3', price: 890000 },
  'A.4.1.1.2': { code: 'A.4.1.1.2', name: 'Beton Sloof Bertulang K-225 (15/20)', unit: 'm3', price: 4200000 },
  'A.4.1.1.3': { code: 'A.4.1.1.3', name: 'Beton Kolom Praktis Bertulang K-175 (15/15)', unit: 'm3', price: 4400000 },
  'A.4.1.1.4': { code: 'A.4.1.1.4', name: 'Beton Kolom Utama Bertulang K-250 (20/20)', unit: 'm3', price: 4850000 },
  'A.4.1.1.5': { code: 'A.4.1.1.5', name: 'Beton Pondasi Telapak / Footplate K-250', unit: 'm3', price: 4700000 },
  'A.4.1.1.6': { code: 'A.4.1.1.6', name: 'Beton Balok Gantung / Ringbalk Bertulang K-250', unit: 'm3', price: 4950000 },
  'A.4.1.1.7': { code: 'A.4.1.1.7', name: 'Pelat Lantai Beton Bertulang Bondek t=12 cm', unit: 'm3', price: 4650000 },
  'A.4.1.1.8': { code: 'A.4.1.1.8', name: 'Beton Tangga Bertulang K-250', unit: 'm3', price: 4900000 },
  // 04. Dinding & Arsitektur
  'A.4.4.1.1': { code: 'A.4.4.1.1', name: 'Pasangan Dinding Bata Ringan (Hebel) t=10 cm', unit: 'm2', price: 145000 },
  'A.4.4.1.2': { code: 'A.4.4.1.2', name: 'Pasangan Dinding Bata Merah 1:4', unit: 'm2', price: 165000 },
  'A.4.4.2.1': { code: 'A.4.4.2.1', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm', unit: 'm2', price: 78000 },
  'A.4.4.2.2': { code: 'A.4.4.2.2', name: 'Acian Dinding Semen Instan / Konvensional', unit: 'm2', price: 42000 },
  'A.4.4.3.1': { code: 'A.4.4.3.1', name: 'Lantai Granit Tile 60x60 cm Polished', unit: 'm2', price: 295000 },
  'A.4.4.3.4': { code: 'A.4.4.3.4', name: 'Lantai Keramik Homogeneous 30x30 cm Anti-Selip KM', unit: 'm2', price: 215000 },
  'A.4.4.3.5': { code: 'A.4.4.3.5', name: 'Keramik Dinding KM 30x60 cm', unit: 'm2', price: 265000 },
  'A.4.4.3.3': { code: 'A.4.4.3.3', name: 'Waterproofing Coating Semen Fleksibel', unit: 'm2', price: 95000 },
  // 05. Atap & Plafon
  'A.4.2.1.1': { code: 'A.4.2.1.1', name: 'Rangka Kuda-Kuda Baja Ringan Kanal C-75 t=0.75 mm', unit: 'm2', price: 195000 },
  'A.4.5.1.1': { code: 'A.4.5.1.1', name: 'Penutup Atap Genteng Metal Berpasir / Keramik', unit: 'm2', price: 165000 },
  'A.4.5.3.1': { code: 'A.4.5.3.1', name: 'Rangka Plafon Besi Hollow Galvanis 40x40 & 20x40', unit: 'm2', price: 95000 },
  'A.4.5.3.2': { code: 'A.4.5.3.2', name: 'Plafon Gypsum Board Tebal 9 mm Lengkap Kompon', unit: 'm2', price: 85000 },
  // 06. Kusen & Pintu
  'A.4.6.1.1': { code: 'A.4.6.1.1', name: 'Kusen Aluminium 4 Inchi Powder Coating', unit: 'm1', price: 165000 },
  'A.4.6.1.2': { code: 'A.4.6.1.2', name: 'Pintu Panel Kayu Solid Pabrikasi', unit: 'unit', price: 1850000 },
  'A.4.6.1.4': { code: 'A.4.6.1.4', name: 'Pintu PVC Kamar Mandi Komplit Kunci & Engsel', unit: 'unit', price: 450000 },
  // 07. Cat & Finishing
  'A.4.7.1.1': { code: 'A.4.7.1.1', name: 'Pengecatan Plafon Interior Emulsi 2 Lapis', unit: 'm2', price: 38000 },
  'A.4.7.1.2': { code: 'A.4.7.1.2', name: 'Pengecatan Dinding Interior Emulsi 2 Lapis', unit: 'm2', price: 42000 },
  'A.4.7.1.3': { code: 'A.4.7.1.3', name: 'Pengecatan Dinding Eksterior Weatherproof', unit: 'm2', price: 68000 },
  // 08. MEP & Sanitair
  'A.5.1.1.1': { code: 'A.5.1.1.1', name: 'Kloset Duduk Monoblok Dual Flush Komplit Aksesoris', unit: 'unit', price: 2450000 },
  'A.5.1.1.3': { code: 'A.5.1.1.3', name: 'Kran & Shower Mandi Set Stainless Steel', unit: 'unit', price: 580000 },
  'A.5.1.1.4': { code: 'A.5.1.1.4', name: 'Floor Drain Stainless Steel Anti Bau & Serangga', unit: 'unit', price: 125000 },
  'A.5.1.1.5': { code: 'A.5.1.1.5', name: 'Kitchen Sink Cuci Piring Stainless 1 Bak + Kran Angsa', unit: 'unit', price: 650000 },
  'A.5.1.3.1': { code: 'A.5.1.3.1', name: 'Bio Septictank Ramah Lingkungan Kapasitas 1000 Liter', unit: 'unit', price: 3200000 },
  'A.6.1.2.1': { code: 'A.6.1.2.1', name: 'Instalasi Titik Lampu Kabel NYM 3x1.5 mm dlm Conduit', unit: 'titik', price: 185000 },
  'A.6.1.3.1': { code: 'A.6.1.3.1', name: 'Instalasi Titik Stop Kontak Kabel NYM 3x2.5 mm', unit: 'titik', price: 195000 },
  // Infrastruktur Jalan, Paving & SDA
  'BM.6.1.1': { code: 'BM.6.1.1', name: 'Lapis Aus Aspal Beton (AC-WC) Tebal 4 cm Padat', unit: 'ton', price: 1350000 },
  'BM.6.1.2': { code: 'BM.6.1.2', name: 'Lapis Antara Aspal Beton (AC-BC) Tebal 6 cm Padat', unit: 'ton', price: 1280000 },
  'BM.7.1.1': { code: 'BM.7.1.1', name: 'Perkerasan Beton Semen (Rigid Pavement) K-350 / FS-45 t=20cm', unit: 'm3', price: 1650000 },
  'BM.5.1.1': { code: 'BM.5.1.1', name: 'Lapis Pondasi Agregat Kelas A (LPA) Tebal 15 cm Padat', unit: 'm3', price: 420000 },
  'BM.5.1.2': { code: 'BM.5.1.2', name: 'Lapis Pondasi Agregat Kelas B (LPB) Tebal 15 cm Padat', unit: 'm3', price: 380000 },
  'BM.6.1.3': { code: 'BM.6.1.3', name: 'Lapis Resap Pengikat (Prime Coat) Aspal Cair 0.8 L/m2', unit: 'm2', price: 18500 },
  'BM.6.1.4': { code: 'BM.6.1.4', name: 'Lapis Perekat (Tack Coat) Aspal Emulsi 0.3 L/m2', unit: 'm2', price: 14500 },
  'A.4.4.3.7': { code: 'A.4.4.3.7', name: 'Paving Block K-300 Tebal 6 cm Pola Bata', unit: 'm2', price: 175000 },
  'A.4.4.3.8': { code: 'A.4.4.3.8', name: 'Kanstin Beton Pengunci Tepi Paving 15x30x40 cm', unit: 'm1', price: 95000 },
  'A.4.4.3.9': { code: 'A.4.4.3.9', name: 'Ubin Pemandu Difabel / Tactile Guiding Block Kuning', unit: 'm2', price: 245000 },
  'SDA.2.1.1': { code: 'SDA.2.1.1', name: 'Saluran Beton Pracetak U-Ditch 40x40 cm Komplit Tutup Heavy Duty', unit: 'm1', price: 680000 },
  'SDA.2.1.2': { code: 'SDA.2.1.2', name: 'Pasangan Batu Kali Saluran Irigasi Mortar 1:4', unit: 'm3', price: 890000 },
  'SDA.2.1.3': { code: 'SDA.2.1.3', name: 'Plesteran Siar Saluran Irigasi 1:2', unit: 'm2', price: 55000 },
  'SDA.2.1.4': { code: 'SDA.2.1.4', name: 'Saluran Box Culvert Precast 200x200 cm K-350 Cross Drain', unit: 'm1', price: 2850000 },
  'BM.6.1.5': { code: 'BM.6.1.5', name: 'Pagar Pengaman Jalan (Guardrail W-Beam Galvanis)', unit: 'm1', price: 485000 },
  'BM.6.1.6': { code: 'BM.6.1.6', name: 'Patok Pengarah (Guide Post) Reflektif per 25 m', unit: 'buah', price: 165000 },
  'STR.WF.1': { code: 'STR.WF.1', name: 'Struktur Rangka Baja WF / Kolom Baja Fabrikasi & Cat Meni', unit: 'kg', price: 36000 },
  'STR.SPAN.1': { code: 'STR.SPAN.1', name: 'Penutup Atap Spandek Zincalume t=0.35 mm', unit: 'm2', price: 115000 },
  'FIN.HARD.1': { code: 'FIN.HARD.1', name: 'Floor Hardener Permukaan Lantai Beton Gudang / Industri', unit: 'm2', price: 48000 },
  'A.4.6.2.1': { code: 'A.4.6.2.1', name: 'Panel Fasad Aluminium Composite Panel (ACP) PVDF 4 mm Rangka Hollow', unit: 'm2', price: 650000 },
  'A.2.1.1.1': { code: 'A.2.1.1.1', name: 'Pembongkaran Dinding / Lantai Keramik Eksisting & Buang Puing', unit: 'm2', price: 35000 },
  'A.8.1.1.1': { code: 'A.8.1.1.1', name: 'Penanaman Rumput Taman Gajah Mini / Jepang & Tanah Subur', unit: 'm2', price: 45000 },
  'A.8.1.2.1': { code: 'A.8.1.2.1', name: 'Pagar Besi Hollow Galvanis Minimalis & Cat Meni', unit: 'm2', price: 450000 },
  'MEP.PV.1': { code: 'MEP.PV.1', name: 'Paket PLTS Solar PV Rooftop On-Grid 550Wp Komplit Inverter', unit: 'kWp', price: 12500000 },
  'A.5.1.2.1': { code: 'A.5.1.2.1', name: 'Pipa Distribusi Air Bersih PVC AW 2 Inchi Komplit Fitting & Valve', unit: 'm1', price: 42000 },
  'A.5.1.2.2': { code: 'A.5.1.2.2', name: 'Pipa Air Buangan & Limbah PVC D 4 Inchi', unit: 'm1', price: 78000 }
};

/**
 * G2 (2026-11-30) — Asumsi & eksklusi template rumah tinggal (dipakai
 * semua template yang memakai buildStandardHouseComponents + villa/kost).
 * Menutup celah audit: 53 template warisan sebelumnya 0 asumsi/eksklusi.
 */
const HOUSE_TEMPLATE_ASSUMPTIONS: string[] = [
  'Item beton (sloof, kolom, balok, plat, tangga, footplate) memakai kode AHSP kanonis 2.2.1.4.5/2.2.1.4.6 yang hanya mencakup beton f\'c 20/21 MPa (cor); tulangan dan bekisting dihitung pada item sendiri (c-tulangan-*, c-bek-*) — bukan harga all-in "beton bertulang" seperti seed lama.',
  'Koefisien volume baru adalah asumsi teknik tipikal rumah tinggal (tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai; urugan kembali 2/3 galian; pipa 12 m/KM bersih, 8 m/KM kotor, 4 m/KM vent + jalur utama) — lihat priceNote tiap komponen.',
  'Luas bangunan (building_area) adalah TOTAL luas lantai seluruh lantai (bukan per lantai): koefisien volume dihitung per m2 luas lantai total, dan luas tapak diturunkan sebagai building_area / num_floors (mis. plat antar-lantai = building_area × (lantai−1)/lantai). Type 36 2 lantai berarti total 36 m2 di atas tapak ±18 m2. (W1 2026-12-01: teks lama menyatakan konvensi per-lantai yang bertentangan dengan rumus komponen — diperbaiki.)',
  'Item marmer foyer (c-marmer, Premium) adalah aksen pada sub-area distinct, BUKAN pengganti granit; bila dimaksudkan sebagai pengganti, kurangi volume granit (c-keramik) secara manual.',
  'Pipa vent (c-pipa-vent) berharga via komposisi kustom dari master harga 2026 (SE 47/2026), basis DIRECT_COST tanpa O&P — bukan harga resmi AHSP.'
];
const HOUSE_TEMPLATE_EXCLUSIONS: string[] = [
  'Pintu (utama/kamar/KM), shower, septictank, water heater, AC split, kanopi, pagar, dan urugan pasir: belum ada padanan kanonis AHSP 2026 yang cocok lingkup/satuannya — harga referensi arsip, bukan resmi.',
  'Pipa air kotor: harga referensi arsip (A.5.1.2.2); kanonis hanya punya pipa tanah DN 6"/8" (6.4.5.x) yang bukan skala rumah.',
  'Biaya perizinan (PBG/IMB), sambungan PLN/PDAM baru, dan pekerjaan tanah di luar tapak tidak termasuk.'
];

/**
 * G5 (2026-11-30) — Asumsi & eksklusi template hotel & villa (BLD-HOTEL-RESORT,
 * BLD-BOUTIQUE-VILLA). Menutup anomali audit: template hotel lama hanya 4 item
 * dengan satu harga bundled all-in yang tak terverifikasi; kini diurai mengikuti
 * pola G2 (beton + tulangan + bekisting sebagai item sendiri, kode kanonis).
 */
const HOTEL_TEMPLATE_ASSUMPTIONS: string[] = [
  'GFA hotel = num_rooms × room_area_m2 × 1,5 (faktor 1,5 = koridor, lobby, servis, sirkulasi per m2 kamar) — konvensi seed lama yang dipertahankan karena tidak terbukti salah; validasi QS disarankan sebelum dipakai sebagai RAB final.',
  'Beton struktur memakai kode AHSP kanonis 2.2.1.4.6 (f\'c 21 MPa) — seri kanonis 2.2.1.4.x BERHENTI di f\'c 21 MPa, sehingga spesifikasi lama "K-300" DITURUNKAN ke f\'c 21 MPa; butuh validasi owner/QS sebelum dipakai (lihat priceNote c-h-beton / c-bv-beton).',
  'Volume beton 0,28 m3/m2 GFA dipertahankan dari seed lama (rentang teknik s.d. 0,30; pembanding katalog hotel 0,15 memakai definisi luas yang berbeda — bukan bukti salah); tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 / plat 1,0 m2 per m2 GFA.',
  'Partisi antar kamar: gypsumboard 2 muka + rockwool akustik, 45 m2 per kamar (pola seed lama).',
  'Kolam renang: struktur beton kedap air 0,24 m3/m2 + tulangan 96 kg/m3 + waterproofing/finishing 1,8 × luas kolam (kedalaman ±1,5 m) — mengikuti pola katalog-180 SPT-SWIMMING-POOL.'
];
const HOTEL_TEMPLATE_EXCLUSIONS: string[] = [
  'Tidak termasuk: furnitur & FF&E kamar (kasur, lemari, TV, minibar), dapur restoran & peralatan masak, sistem lift, genset, sistem kebakaran (sprinkler/hydrant — lihat template MEP-FIRE-PROTECTION), HVAC sentral/VRF (lihat MEP-HVAC-VRF), dan lanskap luar (lihat template LAND-*).',
  'Pintu kamar/KM, septictank, dan pekerjaan tanah di luar tapak: belum ada padanan kanonis AHSP 2026 yang cocok lingkup/satuannya — belum termasuk.',
  'Biaya perizinan (PBG/IMB), sambungan PLN/PDAM baru, dan konsultan desain tidak termasuk.'
];

export class RabTemplateService {
  private static instance: RabTemplateService;
  private officialTemplates: Map<string, RabTemplate> = new Map();

  private constructor() {
    this.seedOfficialTemplates();
    this.registerCatalog180Templates();
  }

  /**
   * Katalog 180 (Fase B): daftarkan 128 template sektor baru dari modul data
   * `src/data/templateCatalog180`. ID yang sudah ada TIDAK pernah ditimpa —
   * identitas 52 template legacy terlindungi.
   */
  private registerCatalog180Templates(): void {
    for (const tpl of CATALOG_180_TEMPLATES) {
      if (!this.officialTemplates.has(tpl.id)) {
        this.officialTemplates.set(tpl.id, tpl);
      }
    }
  }

  public static getInstance(): RabTemplateService {
    if (!RabTemplateService.instance) {
      RabTemplateService.instance = new RabTemplateService();
    }
    return RabTemplateService.instance;
  }

  // =========================================================================
  // 1. SEED OFFICIAL TEMPLATES (Multi-Sector Library)
  // =========================================================================
  private seedOfficialTemplates(): void {
    // -----------------------------------------------------------------------
    // A. RUMAH TINGGAL (Type 36 s/d Type 300) - 100% Regression Guaranteed
    // -----------------------------------------------------------------------
    const houseConfigs: Array<{
      id: string;
      code: string;
      name: string;
      area: number;
      floors: number;
      bedrooms: number;
      bathrooms: number;
      description: string;
      badge?: string;
    }> = [
      { id: 'HOUSE-T36-1FL', code: 'T36_1FL', name: 'Rumah Type 36 (1 Lantai)', area: 36, floors: 1, bedrooms: 2, bathrooms: 1, description: 'Luas bangunan ±36 m², 1 lantai (2 KT, 1 KM, Dapur, R. Tamu)', badge: 'Populer' },
      { id: 'HOUSE-T36-2FL', code: 'T36_2FL', name: 'Rumah Type 36 (2 Lantai)', area: 36, floors: 2, bedrooms: 2, bathrooms: 2, description: 'Luas bangunan total ±36 m², 2 lantai (tapak ±18 m² per lantai)', badge: '2 Lantai' },
      { id: 'HOUSE-T45-1FL', code: 'T45_1FL', name: 'Rumah Type 45', area: 45, floors: 1, bedrooms: 2, bathrooms: 1, description: 'Luas bangunan ±45 m², 1 lantai (2 KT, 1 KM, Carport)' },
      { id: 'HOUSE-T54-1FL', code: 'T54_1FL', name: 'Rumah Type 54', area: 54, floors: 1, bedrooms: 3, bathrooms: 1, description: 'Luas bangunan ±54 m², 1 lantai (3 KT, 1 KM, Carport)' },
      { id: 'HOUSE-T60-1FL', code: 'T60_1FL', name: 'Rumah Type 60', area: 60, floors: 1, bedrooms: 3, bathrooms: 2, description: 'Luas bangunan ±60 m², 1 lantai (3 KT, 2 KM, R. Makan)' },
      { id: 'HOUSE-T70-1FL', code: 'T70_1FL', name: 'Rumah Type 70', area: 70, floors: 1, bedrooms: 3, bathrooms: 2, description: 'Luas bangunan ±70 m², 1 lantai (3 KT, 2 KM, R. Keluarga)' },
      { id: 'HOUSE-T90-2FL', code: 'T90_2FL', name: 'Rumah Type 90 (2 Lantai)', area: 90, floors: 2, bedrooms: 4, bathrooms: 2, description: 'Luas bangunan ±90 m², 2 lantai (3-4 KT, 2 KM, Balkon)', badge: '2 Lantai' },
      { id: 'HOUSE-T100-2FL', code: 'T100_2FL', name: 'Rumah Type 100 (2 Lantai)', area: 100, floors: 2, bedrooms: 4, bathrooms: 3, description: 'Luas bangunan ±100 m², 2 lantai (4 KT, 2-3 KM, Carport)', badge: '2 Lantai' },
      { id: 'HOUSE-T120-2FL', code: 'T120_2FL', name: 'Rumah Type 120 (2 Lantai)', area: 120, floors: 2, bedrooms: 4, bathrooms: 3, description: 'Luas bangunan ±120 m², 2 lantai (4 KT, 3 KM, R. Tamu & R. Keluarga)', badge: '2 Lantai' },
      { id: 'HOUSE-T150-2FL', code: 'T150_2FL', name: 'Rumah Type 150 (2 Lantai)', area: 150, floors: 2, bedrooms: 5, bathrooms: 4, description: 'Luas bangunan ±150 m², 2 lantai (4-5 KT, 3-4 KM, Carport 2 Mobil)', badge: 'Premium' },
      { id: 'HOUSE-T180-2FL', code: 'T180_2FL', name: 'Rumah Type 180 (2 Lantai)', area: 180, floors: 2, bedrooms: 5, bathrooms: 4, description: 'Luas bangunan ±180 m², 2 lantai (4-5 KT, 4 KM, Garasi + Carport)', badge: 'Premium' },
      { id: 'HOUSE-T200-2FL', code: 'T200_2FL', name: 'Rumah Type 200 (2 Lantai)', area: 200, floors: 2, bedrooms: 5, bathrooms: 5, description: 'Luas bangunan ±200 m², 2 lantai (5 KT, 4-5 KM, Taman Belakang, Garasi)', badge: 'Mewah' },
      { id: 'HOUSE-T250-2FL', code: 'T250_2FL', name: 'Rumah Type 250 (2 Lantai)', area: 250, floors: 2, bedrooms: 6, bathrooms: 5, description: 'Luas bangunan ±250 m², 2 lantai (5-6 KT, 5 KM, Ruang Kerja, Garasi 2 Mobil)', badge: 'Mewah' },
      { id: 'HOUSE-T300-2FL', code: 'T300_2FL', name: 'Rumah Type 300 (2 Lantai)', area: 300, floors: 2, bedrooms: 6, bathrooms: 6, description: 'Luas bangunan ±300 m², 2 lantai (6 KT, 5-6 KM, Garasi 2 Mobil + Carport)', badge: 'Eksklusif' }
    ];

    for (const h of houseConfigs) {
      this.officialTemplates.set(h.id, {
        id: h.id,
        name: h.name,
        category: 'RUMAH_TINGGAL',
        subcategory: `${h.floors} Lantai`,
        description: h.description,
        badge: h.badge || 'Standar PUPR',
        icon: 'Home',
        supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
        defaultDetailLevel: 'PROFESSIONAL',
        parameters: [
          { id: 'building_area', key: 'building_area', label: 'Luas Bangunan', type: 'NUMBER', unit: 'm²', required: true, defaultValue: h.area, min: 20, max: 1000, group: 'dimensions' },
          { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: h.floors, min: 1, max: 4, group: 'dimensions' },
          { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Kamar Tidur', type: 'NUMBER', required: false, defaultValue: h.bedrooms, min: 1, max: 10, group: 'general' },
          { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Kamar Mandi', type: 'NUMBER', required: false, defaultValue: h.bathrooms, min: 1, max: 8, group: 'general' },
          { id: 'wall_height', key: 'wall_height', label: 'Tinggi Dinding', type: 'NUMBER', unit: 'm', required: false, defaultValue: 3.5, min: 2.8, max: 4.5, group: 'dimensions' }
        ],
        spaces: [
          { id: 'sp-kt', name: 'Kamar Tidur', category: 'Ruang Privat', quantityRule: 'num_bedrooms', targetArea: 12 },
          { id: 'sp-km', name: 'Kamar Mandi', category: 'Servis', quantityRule: 'num_bathrooms', targetArea: 3.5 },
          { id: 'sp-rt', name: 'Ruang Tamu & Keluarga', category: 'Publik', quantityRule: '1', targetArea: h.area * 0.3 },
          { id: 'sp-dp', name: 'Dapur', category: 'Servis', quantityRule: '1', targetArea: 6 }
        ],
        components: this.buildStandardHouseComponents(h.area, h.floors, h.bathrooms),
        assumptions: [...HOUSE_TEMPLATE_ASSUMPTIONS],
        exclusions: [...HOUSE_TEMPLATE_EXCLUSIONS],
        metadata: {
          source: 'EZRAB_OFFICIAL',
          version: '2.1.0',
          author: 'EZRAB Engineering',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-09-25T00:00:00Z'
        },
        generateRabItems: (params, detailLevel, optionalItemIds) => {
          return this.generateDefaultItemsFromComponents(
            this.officialTemplates.get(h.id)!,
            params,
            detailLevel,
            optionalItemIds
          );
        }
      });
    }

    // Rumah Custom
    this.officialTemplates.set('HOUSE-CUSTOM', {
      id: 'HOUSE-CUSTOM',
      name: 'Rumah Custom Parametrik',
      category: 'RUMAH_TINGGAL',
      subcategory: 'Custom Desain',
      description: 'Template fleksibel untuk rumah tinggal dengan luas, denah, lantai, dan spesifikasi bebas.',
      badge: 'Fleksibel',
      icon: 'Home',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 104.5, min: 20, max: 2000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 1, min: 1, max: 4, group: 'dimensions' },
        { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Kamar Tidur', type: 'NUMBER', required: false, defaultValue: 3, min: 1, max: 15, group: 'general' },
        { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Kamar Mandi', type: 'NUMBER', required: false, defaultValue: 2, min: 1, max: 10, group: 'general' },
        { id: 'wall_height', key: 'wall_height', label: 'Tinggi Dinding', type: 'NUMBER', unit: 'm', required: false, defaultValue: 3.5, min: 2.8, max: 5.0, group: 'dimensions' }
      ],
      spaces: [
        { id: 'sp-kt', name: 'Kamar Tidur', category: 'Ruang Privat', quantityRule: 'num_bedrooms', targetArea: 12 },
        { id: 'sp-km', name: 'Kamar Mandi', category: 'Servis', quantityRule: 'num_bathrooms', targetArea: 3.5 }
      ],
      components: this.buildStandardHouseComponents(104.5, 1, 2),
      assumptions: [...HOUSE_TEMPLATE_ASSUMPTIONS],
      exclusions: [...HOUSE_TEMPLATE_EXCLUSIONS],
      metadata: {
        source: 'EZRAB_OFFICIAL',
        version: '2.1.0',
        author: 'EZRAB Engineering',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-09-25T00:00:00Z'
      },
      generateRabItems: (params, detailLevel, optionalItemIds) => {
        return this.generateDefaultItemsFromComponents(
          this.officialTemplates.get('HOUSE-CUSTOM')!,
          params,
          detailLevel,
          optionalItemIds
        );
      }
    });

    // -----------------------------------------------------------------------
    // B. JALAN & TRANSPORTASI
    // -----------------------------------------------------------------------
    this.officialTemplates.set('INFRA-ROAD-RIGID', {
      id: 'INFRA-ROAD-RIGID',
      name: 'Jalan Beton Semen (Rigid Pavement)',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Perkerasan Kaku',
      description: 'Pembangunan jalan perkerasan kaku beton K-350 / FS-45 t=20cm, Lean Concrete t=5cm, Tie Bar & Dowel standar Bina Marga.',
      badge: 'Bina Marga',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'road_length', key: 'road_length', label: 'Panjang Jalan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1000, min: 10, max: 50000, group: 'dimensions' },
        { id: 'road_width', key: 'road_width', label: 'Lebar Perkerasan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 6.0, min: 2.5, max: 25, group: 'dimensions' },
        { id: 'concrete_thickness_m', key: 'concrete_thickness_m', label: 'Tebal Plat Beton', type: 'NUMBER', unit: 'm', required: true, defaultValue: 0.20, min: 0.15, max: 0.35, group: 'specifications' },
        { id: 'shoulder_width', key: 'shoulder_width', label: 'Lebar Bahu Jalan Kiri & Kanan', type: 'NUMBER', unit: 'm', required: false, defaultValue: 1.0, min: 0.5, max: 3.0, group: 'dimensions' },
        { id: 'has_drainage', key: 'has_drainage', label: 'Drainase Samping (U-Ditch)', type: 'BOOLEAN', required: false, defaultValue: true, group: 'specifications' }
      ],
      components: [
        { id: 'c-clearing', name: 'Pembersihan & Pengupasan Lahan Badan Jalan', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'road_length * road_width * 1.2', variables: ['road_length', 'road_width'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Harga lama Rp8.500 dipertahankan sebagai fallback.' },
        { id: 'c-subgrade', name: 'Pemadatan Badan Jalan Subgrade CBR Min 6% (Timbris per 20 cm)', category: '01. PEKERJAAN PERSIAPAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.20', variables: ['road_length', 'road_width'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Volume = luas x tebal timbris 20 cm. Harga lama Rp18.500/m2 tidak lagi dipakai (satuan berubah ke m3; fallback = HSP kanonis).' },
        { id: 'c-lpb', name: 'Lapis Pondasi Bawah Agregat Kelas B (LPB) Tebal 15 cm', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.15', variables: ['road_length', 'road_width'], ahspCode: 'BM.5.1.2', unitPrice: 420000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: E.3 (Lapis Fondasi Agregat Kelas B) TIDAK ADA di kanonis (diverifikasi langsung 2026-11-30) — tetap REFERENCE. Kode BM.5.1.2 adalah kode lama non-kanonis.' },
        { id: 'c-lc', name: 'Lean Concrete f\'c 7,5 MPa t=5 cm (Lantai Kerja Perkerasan)', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.05', variables: ['road_length', 'road_width'], ahspCode: '2.2.1.4.1', unitPrice: 890000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Spesifikasi lama "f\'c 10 MPa" disesuaikan ke f\'c 7,5 (seri kanonis terendah) — validasi owner/QS.' },
        { id: 'c-rigid', name: 'Perkerasan Beton Semen FS-45 / K-350 t=20 cm (Sc 3,8 MPa)', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * concrete_thickness_m', variables: ['road_length', 'road_width', 'concrete_thickness_m'], ahspCode: '7.2.2.2', unitPrice: 1650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.2.2.2 perkerasan beton Sc 3,8 MPa (Fc 30) jalan kolektor semi mekanis. Sc 3,8 MPa setara Fc 30 MPa ~ K-350; FS-45 adalah kuat lentur. Kode lama BM.7.1.1 tidak ada di kanonis.' },
        { id: 'c-wiremesh', name: 'Wiremesh M8 Penguat Plat Beton Rigid (Lapis Tunggal M8-150)', category: '02. PEKERJAAN JALAN', unit: 'kg', calculationRule: 'road_length * road_width * 2.6', variables: ['road_length', 'road_width'], ahspCode: '2.2.1.1.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.5 wiremesh M6-M10. Koefisien 2,6 kg/m2 = lapis tunggal M8-150 (asumsi tipikal, validasi QS).' },
        { id: 'c-shoulder', name: 'Bahu Jalan Agregat Kelas S Kiri & Kanan (L=1 m per sisi)', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * 2 * 0.15', variables: ['road_length'], ahspCode: 'BM.5.1.2', unitPrice: 320000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: agregat Kelas S tidak ada kode kanonisnya (hanya Kelas A E.1; E.3 Kelas B pun tidak ada) — tetap REFERENCE. Kode BM.5.1.2 adalah kode lama non-kanonis.' },
        { id: 'c-kerb-rigid', name: 'Pemasangan Kerb Beton Pracetak 10x20x40 cm + Kupingan (Kanstin)', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length * 2', variables: ['road_length'], ahspCode: '7.1.2.1', unitPrice: 95000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan. Harga lama Rp95.000 dipertahankan sebagai fallback.' },
        { id: 'c-drain-rigid', name: 'Saluran Drainase Samping Pasangan Batu Belah 1:4 (Penampang 0,30 m3/m\')', category: '03. PEKERJAAN PELENGKAP', unit: 'm3', calculationRule: 'road_length * 2 * 0.3', variables: ['road_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', condition: 'has_drainage === true', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,30 m3 per m\' saluran (2 sisi x 0,15 m2). Fallback = HSP kanonis (satuan berubah m1 -> m3). W1 (2026-12-01): dikondisikan pada parameter has_drainage (sebelumnya parameter BOOLEAN tidak terhubung — drainase tetap ditagih walau dimatikan).' },
        { id: 'c-geotextile', name: 'Geotekstil Pemisah Subgrade (Tipis, Manual)', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], ahspCode: '1.5.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.5.1 geotekstil tipis. Asumsi: tanah dasar lunak / CBR rendah — bila tanah dasar baik, item ini tidak perlu.' },
        { id: 'c-curing', name: 'Perawatan Beton Rigid (Penggenangan 4 Hari)', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], ahspCode: '2.2.1.9.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.9.1 perawatan beton penggenangan 4 hari.' },
        { id: 'c-dowel', name: 'Dowel & Tie Bar Sambungan Plat Beton (Baja Siku Las)', category: '02. PEKERJAAN JALAN', unit: 'kg', calculationRule: 'road_length * road_width * 1.9', variables: ['road_length', 'road_width'], ahspCode: '2.3.1.5', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.5 baja profil siku. Koefisien 1,9 kg/m2 mengikuti pola PAV-CONCRETE-YARD katalog-180 (dowel + tie bar sambungan plat).' },
        { id: 'c-rumput-bahu', name: 'Penanaman Rumput Gajah Mini Bahu Jalan (Pengendali Erosi)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'road_length * 1.0', variables: ['road_length'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas = 2 sisi x 0,5 m lebar bahu berumput.' },
        { id: 'c-marka-road', name: 'Marka Jalan Termoplastik Garis Tengah & Tepi (3 Garis x 12 cm)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'road_length * 0.36', variables: ['road_length'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas = 3 garis x 0,12 m (tengah + 2 tepi). Harga lama Rp35.000/m1 tidak lagi dipakai (satuan berubah ke m2; fallback = HSP kanonis).' },
        { id: 'c-pju-road', name: 'Pemasangan Lampu PJU Solar Cell Tiang 9 m + Baterai', category: '03. PEKERJAAN PELENGKAP', unit: 'titik', calculationRule: 'Math.ceil(road_length / 50)', variables: ['road_length'], unitPrice: 12500000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: PJU solar cell tidak ada kode kanonisnya (kode PJU kanonis 5.3.1.36/38 memakai kabel NYY/NYM dari jaringan listrik) — tetap REFERENCE dengan harga paket vendor lama.' },
        { id: 'c-guardrail-rigid', name: 'Pagar Pengaman Jalan (Guardrail W-Beam Galvanis) per 50 m', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length * 0.2', variables: ['road_length'], unitPrice: 285000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: guardrail W-beam terpasang tidak ada kode kanonisnya; SMKK.0065 hanya material pagar pengaman sederhana tanpa upah pasang (ditolak G4 sebagai padanan) — tetap REFERENCE dengan harga paket lama. Kode SMKK.0065 SENGAJA TIDAK dipasang: resolver akan menghargainya resmi pada HSP material-only sehingga total menjadi tidak jujur (underprice).' },
        { id: 'c-patok-rigid', name: 'Patok Pengarah / Delineator Reflektif per 25 m', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 25)', variables: ['road_length'], ahspCode: 'SMKK.0139', unitPrice: 150000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0139 patok pengarah/delineator.' },
        { id: 'c-rambu-rigid', name: 'Rambu Petunjuk Pengaturan Lalu Lintas', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 500)', variables: ['road_length'], ahspCode: 'I.89', unitPrice: 2277365, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.89 rambu petunjuk pengaturan lalu lintas.' },
        { id: 'c-bak-rigid', name: 'Bak Kontrol Saluran Tepi Pas. Bata 45x45 cm T=50 cm', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 100)', variables: ['road_length'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'COMPREHENSIVE', isOptional: true, condition: 'has_drainage === true', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 100 m saluran. W1: bak kontrol saluran tepi mengikuti has_drainage.' },
        { id: 'c-papan-rigid', name: 'Papan Nama Proyek 0,8x1,2 m', category: '01. PEKERJAAN PERSIAPAN', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek — lingkup standar paket pekerjaan umum.' }
      ],
      assumptions: ['Pembersihan lahan dihitung 1,2x luas perkerasan (bahu + area kerja).', 'Subgrade diasumsikan perlu timbris 20 cm; bila CBR tanah dasar sudah >= 6%, item ini tidak perlu.', 'Beton rigid Sc 3,8 MPa setara Fc 30 MPa ~ K-350; FS-45 adalah kuat lentur. Seri kanonis 7.2.2.x berhenti di Sc 3,8 MPa.', 'Penampang saluran samping 0,30 m3/m\' (2 sisi x 0,15 m2) — asumsi tipikal, validasi DED.', 'Wiremesh lapis tunggal M8-150 (2,6 kg/m2); dowel & tie bar 1,9 kg/m2 — koefisien tipikal, validasi QS.', 'Geotekstil hanya bila tanah dasar lunak; marka 3 garis x 12 cm; PJU solar cell adalah paket vendor (bukan instalasi jaringan listrik).'],
      exclusions: ['Lapis pondasi agregat Kelas B (E.3 tidak ada di kanonis) dan bahu agregat Kelas S — harga referensi, bukan HSP.', 'Prime/tack coat tidak relevan untuk rigid pavement.', 'Pagar pengaman W-beam terpasang — tidak ada kode kanonis; harga paket referensi.', 'Galian tanah dasar di luar item ini (diasumsikan elevasi rencana sudah tercapai).', 'Jembatan, gorong-gorong besar, dan pekerjaan tanah skala besar di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', author: 'Bina Marga Division', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('INFRA-ROAD-ASPHALT', {
      id: 'INFRA-ROAD-ASPHALT',
      name: 'Jalan Aspal Hotmix (Flexible Pavement)',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Perkerasan Lentur',
      description: 'Pembangunan jalan aspal fleksibel dengan Lapis Aus AC-WC t=4cm, Lapis Antara AC-BC t=6cm, LPA & LPB.',
      badge: 'Bina Marga',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'road_length', key: 'road_length', label: 'Panjang Jalan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1000, min: 10, max: 50000, group: 'dimensions' },
        { id: 'road_width', key: 'road_width', label: 'Lebar Perkerasan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 6.0, min: 2.5, max: 25, group: 'dimensions' },
        { id: 'asphalt_thickness_cm', key: 'asphalt_thickness_cm', label: 'Tebal Aspal Total', type: 'NUMBER', unit: 'cm', required: true, defaultValue: 10, min: 4, max: 15, group: 'specifications' }
      ],
      components: [
        { id: 'c-prep', name: 'Pembersihan & Pengupasan Lahan Badan Jalan', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'road_length * road_width * 1.2', variables: ['road_length', 'road_width'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Harga lama Rp8.500 dipertahankan sebagai fallback.' },
        { id: 'c-subgrade', name: 'Pemadatan Badan Jalan Subgrade CBR Min 6% (Timbris per 20 cm)', category: '01. PEKERJAAN PERSIAPAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.20', variables: ['road_length', 'road_width'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Volume = luas x tebal timbris 20 cm. Fallback = HSP kanonis.' },
        { id: 'c-lpa', name: 'Lapis Pondasi Agregat Kelas A (LPA) Tebal 15 cm', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.15', variables: ['road_length', 'road_width'], ahspCode: 'E.1', unitPrice: 420000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: E.1 Lapis Fondasi Agregat Kelas A. Harga lama Rp420.000 dipertahankan sebagai fallback.' },
        { id: 'c-prime', name: 'Prime Coat (Lapis Resap Pengikat) 0,5 liter/m2', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], unitPrice: 16500, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: prime coat tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-acbc', name: 'Laston Lapis Antara (AC-BC) Tebal 6 cm', category: '02. PEKERJAAN JALAN', unit: 'ton', calculationRule: 'road_length * road_width * 0.06 * 2.35', variables: ['road_length', 'road_width'], ahspCode: 'F.27', unitPrice: 1280000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: F.27 Laston AC-BC. Densitas 2,35 ton/m3 (asumsi standar Laston). Harga lama Rp1.280.000 dipertahankan sebagai fallback.' },
        { id: 'c-tack', name: 'Tack Coat (Lapis Perekat Antar Lapis) 0,3 liter/m2', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], unitPrice: 12000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: tack coat tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-acwc', name: 'Laston Lapis Aus (AC-WC) Tebal 4 cm', category: '02. PEKERJAAN JALAN', unit: 'ton', calculationRule: 'road_length * road_width * 0.04 * 2.35', variables: ['road_length', 'road_width'], ahspCode: 'F.22', unitPrice: 1350000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: F.22 Laston AC-WC. Densitas 2,35 ton/m3 (asumsi standar Laston). Harga lama Rp1.350.000 dipertahankan sebagai fallback.' },
        { id: 'c-asph-bahu', name: 'Bahu Jalan Agregat Kelas S Kiri & Kanan (L=1 m per sisi)', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * 2 * 0.15', variables: ['road_length'], ahspCode: 'BM.5.1.2', unitPrice: 320000, detailLevel: 'PROFESSIONAL', priceNote: 'G7 2026-11-30: agregat Kelas S tidak ada kode kanonisnya (hanya Kelas A E.1; E.3 Kelas B pun tidak ada) — tetap REFERENCE. Kode BM.5.1.2 adalah kode lama non-kanonis.' },
        { id: 'c-asph-kerb', name: 'Pemasangan Kerb Beton Pracetak 10x20x40 cm + Kupingan (Kanstin)', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length * 2', variables: ['road_length'], ahspCode: '7.1.2.1', unitPrice: 95000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan.' },
        { id: 'c-asph-drain', name: 'Saluran Drainase Samping Pasangan Batu Belah 1:4 (Penampang 0,30 m3/m\')', category: '03. PEKERJAAN PELENGKAP', unit: 'm3', calculationRule: 'road_length * 2 * 0.3', variables: ['road_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,30 m3 per m\' saluran (2 sisi x 0,15 m2). Fallback = HSP kanonis.' },
        { id: 'c-asph-geotextile', name: 'Geotekstil Pemisah Subgrade (Tipis, Manual)', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], ahspCode: '1.5.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.5.1 geotekstil tipis. Asumsi: tanah dasar lunak / CBR rendah — bila tanah dasar baik, item ini tidak perlu.' },
        { id: 'c-asph-rumput', name: 'Penanaman Rumput Gajah Mini Bahu Jalan (Pengendali Erosi)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'road_length * 1.0', variables: ['road_length'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas = 2 sisi x 0,5 m lebar bahu berumput.' },
        { id: 'c-asph-marka', name: 'Marka Jalan Termoplastik Garis Tengah & Tepi (3 Garis x 12 cm)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'road_length * 0.36', variables: ['road_length'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas = 3 garis x 0,12 m (tengah + 2 tepi). Harga lama Rp35.000/m1 tidak lagi dipakai (satuan berubah ke m2; fallback = HSP kanonis).' },
        { id: 'c-asph-patok', name: 'Patok Pengarah / Delineator Reflektif per 25 m', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 25)', variables: ['road_length'], ahspCode: 'SMKK.0139', unitPrice: 165000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0139 patok pengarah/delineator.' },
        { id: 'c-asph-pju', name: 'Instalasi Lampu PJU Tiang 9 m + Kabel NYM per 50 m', category: '03. PEKERJAAN PELENGKAP', unit: 'titik', calculationRule: 'Math.ceil(road_length / 50)', variables: ['road_length'], ahspCode: '5.3.1.38', unitPrice: 340073, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.38 lampu PJU tiang 9 m kabel NYM. Harga kanonis adalah instalasi titik PJU; PJU solar cell tetap di luar item ini.' },
        { id: 'c-asph-guardrail', name: 'Pagar Pengaman Jalan (Guardrail W-Beam Galvanis) per 50 m', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length * 0.2', variables: ['road_length'], unitPrice: 285000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: guardrail W-beam terpasang tidak ada kode kanonisnya; SMKK.0065 hanya material pagar pengaman sederhana tanpa upah pasang (ditolak G4 sebagai padanan) — tetap REFERENCE dengan harga paket lama.' },
        { id: 'c-asph-rambu', name: 'Rambu Petunjuk Pengaturan Lalu Lintas', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 500)', variables: ['road_length'], ahspCode: 'I.89', unitPrice: 2277365, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.89 rambu petunjuk pengaturan lalu lintas.' },
        { id: 'c-asph-uditch', name: 'Saluran U-Ditch 30x30x120 cm Tepi Jalan + Lantai Kerja', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length', variables: ['road_length'], ahspCode: '8.1.1.1', unitPrice: 480000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback Rp480.000/m1. Bila DED menetapkan ukuran 40x40/60x60, pakai 8.1.1.3/8.1.1.4.' },
        { id: 'c-asph-bak', name: 'Bak Kontrol Pas. Bata 45x45 cm T=50 cm', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 100)', variables: ['road_length'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 100 m saluran.' },
        { id: 'c-asph-papan', name: 'Papan Nama Proyek 0,8x1,2 m', category: '01. PEKERJAAN PERSIAPAN', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek — lingkup standar paket pekerjaan umum.' }
      ],
      assumptions: ['Pembersihan lahan dihitung 1,2x luas perkerasan (bahu + area kerja).', 'Subgrade diasumsikan perlu timbris 20 cm; bila CBR tanah dasar sudah >= 6%, item ini tidak perlu.', 'Densitas Laston 2,35 ton/m3 (asumsi standar).', 'Penampang saluran samping 0,30 m3/m\' (2 sisi x 0,15 m2) — asumsi tipikal, validasi DED.', 'Geotekstil hanya bila tanah dasar lunak; PJU memakai kabel NYM (bukan solar cell).'],
      exclusions: ['Prime coat dan tack coat — tidak ada kode kanonis di AHSP 2026; harga referensi pasar.', 'Bahu agregat Kelas S — tidak ada kode kanonis; harga referensi.', 'Pagar pengaman W-beam terpasang — tidak ada kode kanonis; harga paket referensi.', 'Galian tanah dasar di luar item ini (diasumsikan elevasi rencana sudah tercapai).', 'Jembatan, gorong-gorong besar, dan pekerjaan tanah skala besar di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('INFRA-ROAD-MACADAM', {
      id: 'INFRA-ROAD-MACADAM',
      name: 'Jalan Lapis Penetrasi Makadam (Lapen)',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Perkerasan Makadam',
      description: 'Pembangunan jalan lapis penetrasi makadam (lapen) t=15 cm di atas lapis pondasi agregat, standar Bina Marga. Komponen makadam memakai kode resmi F.46 ↔ 6.7.(1) (harga lapangan Rp1.723.874,06/m³ — catatan: komposisi record kanonisnya hanya 4 item peralatan, lihat asumsi).',
      badge: 'Bina Marga',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'road_length', key: 'road_length', label: 'Panjang Jalan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1000, min: 10, max: 50000, group: 'dimensions' },
        { id: 'road_width', key: 'road_width', label: 'Lebar Perkerasan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 6.0, min: 2.5, max: 25, group: 'dimensions' },
        { id: 'macadam_thickness_m', key: 'macadam_thickness_m', label: 'Tebal Lapisan Makadam', type: 'NUMBER', unit: 'm', required: true, defaultValue: 0.15, min: 0.1, max: 0.25, group: 'specifications' },
        { id: 'shoulder_width', key: 'shoulder_width', label: 'Lebar Bahu Jalan Kiri & Kanan', type: 'NUMBER', unit: 'm', required: false, defaultValue: 1.0, min: 0.5, max: 3.0, group: 'dimensions' },
        { id: 'has_drainage', key: 'has_drainage', label: 'Drainase Samping (U-Ditch)', type: 'BOOLEAN', required: false, defaultValue: true, group: 'specifications' }
      ],
      components: [
        { id: 'c-clearing', name: 'Pembersihan & Pengupasan Lahan Badan Jalan (Clearing & Grubbing)', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'road_length * (road_width + (shoulder_width * 2) + 2)', variables: ['road_length', 'road_width', 'shoulder_width'], ahspCode: 'A.2.2.1.9', unitPrice: 8500, detailLevel: 'STANDARD' },
        { id: 'c-subgrade', name: 'Penyiapan Badan Jalan Subgrade Nilai CBR Min 6%', category: '02. PEKERJAAN TANAH', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], ahspCode: 'BM.5.1.2', unitPrice: 18500, detailLevel: 'STANDARD' },
        { id: 'c-lpb', name: 'Hamparan Lapis Pondasi Bawah Agregat Kelas B (LPB) t=15 cm', category: '03. PEKERJAAN PONDASI', unit: 'm3', calculationRule: 'road_length * (road_width + 0.4) * 0.15', variables: ['road_length', 'road_width'], ahspCode: 'BM.5.1.2', unitPrice: 380000, detailLevel: 'STANDARD' },
        // Varian katalog baru (keputusan owner 2026-11-12 03:41): kode
        // F.46 TANPA harga inline — gerbang resolver mengembalikan
        // harga lapangan resmi Rp1.723.874,06/m³ (OFFICIAL_AHSP).
        // CATATAN JUJUR: record kanonis F.46 (master Bina Marga
        // p.916, VERIFIED_PRICE_MATCHED_PDF) komposisinya hanya 4
        // item peralatan (jumlah komponen Rp126.039); harga lapangan
        // yang dipakai adalah field unitPrice record itu, bukan
        // jumlah komponennya. Bila owner menilai basis ini tidak
        // cukup, item ini tetap bisa diturunkan ke NEEDS_MANUAL_PRICE.
        { id: 'c-macadam', name: 'Lapis Penetrasi Makadam (Lapen) t=15 cm — AHSP Bina Marga F.46', category: '13. PEKERJAAN PERKERASAN', unit: 'm3', calculationRule: 'road_length * road_width * macadam_thickness_m', variables: ['road_length', 'road_width', 'macadam_thickness_m'], ahspCode: 'F.46', detailLevel: 'STANDARD' },
        { id: 'c-shoulder', name: 'Bahu Jalan Agregat Kelas S Dipadatkan', category: '13. PEKERJAAN PERKERASAN', unit: 'm3', calculationRule: 'road_length * (shoulder_width * 2) * 0.15', variables: ['road_length', 'shoulder_width'], ahspCode: 'BM.5.1.2', unitPrice: 380000, detailLevel: 'STANDARD' },
        // Professional additions
        { id: 'c-kerb-macadam', name: 'Kanstin Beton Pembatas Tepi K-250 15x30x40 cm', category: '13. PEKERJAAN PERKERASAN', unit: 'm1', calculationRule: 'road_length * 2', variables: ['road_length'], ahspCode: 'A.4.4.3.8', unitPrice: 95000, detailLevel: 'PROFESSIONAL' },
        { id: 'c-drain-macadam', name: 'Saluran Drainase Samping Saluran Terbuka Pasangan Batu', category: '14. PEKERJAAN DRAINASE', unit: 'm1', calculationRule: 'road_length * 2', variables: ['road_length'], ahspCode: 'SDA.2.1.2', unitPrice: 185000, detailLevel: 'PROFESSIONAL', condition: 'has_drainage === true', priceNote: 'W1 (2026-12-01): dikondisikan pada parameter has_drainage (sebelumnya parameter BOOLEAN tidak terhubung ke komponen mana pun).' },
        // Comprehensive additions
        { id: 'c-marka-macadam', name: 'Marka Jalan Garis Putih Termoplastik 12 cm', category: '13. PEKERJAAN PERKERASAN', unit: 'm1', calculationRule: 'road_length', variables: ['road_length'], ahspCode: 'BM.6.1.4', unitPrice: 35000, detailLevel: 'COMPREHENSIVE', isOptional: true },
        { id: 'c-pju-macadam', name: 'Penerangan Jalan Umum (PJU) Solar Cell per 50 m', category: '11. PEKERJAAN ELEKTRIKAL', unit: 'titik', calculationRule: 'Math.ceil(road_length / 50)', variables: ['road_length'], ahspCode: 'A.6.1.2.1', unitPrice: 4500000, detailLevel: 'COMPREHENSIVE', isOptional: true },
        { id: 'c-guardrail-macadam', name: 'Pagar Pengaman Jalan (Guardrail W-Beam Galvanis)', category: '16. PEKERJAAN KHUSUS', unit: 'm1', calculationRule: 'road_length * 0.2', variables: ['road_length'], ahspCode: 'BM.6.1.5', unitPrice: 485000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      // Template baru wajib membawa metadata kejujuran (aturan Grup 4
      // Katalog 180): asumsi berlabel + eksklusi + formulaVersion.
      assumptions: [
        'Tebal lapisan makadam 15 cm & lebar bahu 1,0 m adalah asumsi awal berlabel — desain perkerasan final (CBR tanah dasar, beban lalu lintas) menentukan tebal sebenarnya.',
        'Harga lapangan F.46 (Rp1.723.874,06/m³) adalah field unitPrice record kanonis Bina Marga p.916 (VERIFIED_PRICE_MATCHED_PDF); komposisi record itu hanya 4 item peralatan — lihat deskripsi template.',
      ],
      exclusions: [
        'Tidak termasuk penyelidikan tanah & desain perkerasan oleh konsultan.',
        'Tidak termasuk penanganan tanah lunak (perbaikan tanah dasar, geotekstil) di luar asumsi.',
      ],
      formulaVersion: '1.0',
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', author: 'Bina Marga Division', createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // C. PERKERASAN (PAVING & TROTOAR)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('PAV-KOMPLEK-6CM', {
      id: 'PAV-KOMPLEK-6CM',
      name: 'Paving Block Halaman & Parkir Kompleks t=6 cm',
      category: 'PERKERASAN',
      subcategory: 'Paving Ringan - Sedang',
      description: 'Pemasangan paving block press hidrolik K-300 tebal 6 cm model bata, pasir alas t=5cm, kanstin beton 15x30x40cm, dan subbase agregat B.',
      badge: 'Paving K-300',
      icon: 'Grid',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'paving_area', key: 'paving_area', label: 'Luas Pemasangan Paving', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 600, min: 20, max: 50000, group: 'dimensions' },
        { id: 'curb_length', key: 'curb_length', label: 'Panjang Kanstin Pembatas Tepi', type: 'NUMBER', unit: 'm', required: false, defaultValue: 200, min: 0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-leveling', name: 'Pembersihan & Pengupasan Lahan Area Paving', category: '01. TANAH', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Nama lama "Perataan & Pemadatan" diubah — pemadatan diurai sebagai item sendiri (c-padat).' },
        { id: 'c-padat', name: 'Pemadatan Tanah Dasar Subgrade (Timbris per 20 cm)', category: '01. TANAH', unit: 'm3', calculationRule: 'paving_area * 0.20', variables: ['paving_area'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Fallback = HSP kanonis.' },
        { id: 'c-sand', name: 'Urugan Pasir Alas Tebal 5 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'paving_area * 0.05', variables: ['paving_area'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-paving', name: 'Pemasangan Paving Block K-300 Komplit Pasir Pengisi (Abu Batu)', category: '03. PAVING', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'A.4.4.3.7', unitPrice: 175000, detailLevel: 'STANDARD', materialCategory: 'PAVING', defaultMaterialId: 'MAT-PAV-BATA-6', priceNote: 'G7 2026-11-30: paving block / conblock tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-kanstin', name: 'Pemasangan Kanstin Beton Pengunci Tepi 15x30x40 cm', category: '04. KANSTIN', unit: 'm1', calculationRule: 'curb_length', variables: ['curb_length'], ahspCode: '7.1.2.1', unitPrice: 95000, detailLevel: 'STANDARD', materialCategory: 'PAVING', defaultMaterialId: 'MAT-KANSTIN-1530', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan (padanan kanonis terdekat untuk kanstin 15x30x40; selisih dimensi dicatat — validasi DED).' },
        { id: 'c-subbase-paving', name: 'Lapis Pondasi Agregat Kelas A t=10 cm', category: '02. PASIR ALAS & SUBBASE', unit: 'm3', calculationRule: 'paving_area * 0.10', variables: ['paving_area'], ahspCode: 'E.1', unitPrice: 380000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: E.1 Lapis Fondasi Agregat Kelas A. Spesifikasi lama "Kelas B" dinaikkan ke Kelas A mengikuti kode kanonis (E.3 Kelas B tidak ada di kanonis). Harga lama Rp380.000 dipertahankan sebagai fallback.' },
        { id: 'c-drain-paving', name: 'Tali Air Pasangan Batu Belah Tepi Paving (0,15 m3/m\')', category: '04. KANSTIN & DRAINASE', unit: 'm3', calculationRule: 'curb_length * 0.15', variables: ['curb_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis tali air / dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,15 m3 per m\' tali air. Fallback = HSP kanonis (satuan berubah m1 -> m3).' },
        { id: 'c-geotextile', name: 'Geotekstil Pemisah Subgrade (Tipis, Manual)', category: '01. TANAH', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: '1.5.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.5.1 geotekstil tipis. Asumsi: tanah dasar lunak / CBR rendah — bila tanah dasar baik, item ini tidak perlu.' },
        { id: 'c-rumput', name: 'Penanaman Rumput Gajah Mini Tepi Paving', category: '04. KANSTIN & DRAINASE', unit: 'm2', calculationRule: 'paving_area * 0.1', variables: ['paving_area'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 10% luas paving (jalur hijau tepi).' },
        { id: 'c-opt-coating', name: 'Coating Water Repellent Permukaan Paving', category: '03. PAVING', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'A.4.4.3.3', unitPrice: 35000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: coating water repellent tidak ada kode kanonisnya — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-opt-sumur', name: 'Sumur Resapan Air Hujan Kawasan Paving', category: '04. KANSTIN & DRAINASE', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 200)', variables: ['paving_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm. Satuan diubah titik -> buah mengikuti satuan kanonis. Harga lama Rp2.850.000 tidak lagi dipakai (fallback = HSP kanonis 505.518).' },
        { id: 'c-marka', name: 'Marka Parkir Garis Putih Termoplastik 12 cm', category: '03. PAVING', unit: 'm2', calculationRule: 'paving_area * 0.03', variables: ['paving_area'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas asumsi 3% luas area (marka petak parkir & sirkulasi) — validasi DED. Fallback = HSP kanonis.' },
        { id: 'c-bollard', name: 'Lampu Bollard LED 20 Watt Area Parkir', category: '04. KANSTIN & DRAINASE', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 150)', variables: ['paving_area'], ahspCode: '5.3.1.66', unitPrice: 276595, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.66 lampu bollard LED 20 W. Fallback = HSP kanonis.' },
        { id: 'c-bak', name: 'Bak Kontrol Pas. Bata 45x45 cm T=50 cm', category: '04. KANSTIN & DRAINASE', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 200)', variables: ['paving_area'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 200 m2 paving.' },
        { id: 'c-pohon', name: 'Penanaman Pohon Peneduh Area Parkir', category: '04. KANSTIN & DRAINASE', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 150)', variables: ['paving_area'], ahspCode: '4.1.2.1.4', unitPrice: 193993, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.2.1.4 penanaman pohon peneduh, 1 per 150 m2.' }
      ],
      assumptions: ['Pemadatan subgrade timbris 20 cm diasumsikan perlu; bila tanah dasar sudah padat, item ini tidak perlu.', 'Subbase dinaikkan dari Kelas B ke Kelas A mengikuti kode kanonis E.1 (E.3 tidak ada di kanonis).', 'Kanstin kanonis 7.1.2.1 berukuran 10x20x40 cm; kanstin template 15x30x40 cm memakai padanan ini — selisih dimensi dicatat.', 'Penampang tali air asumsi 0,15 m3 per m\' (validasi DED).', 'Marka parkir asumsi 3% luas area; sumur resapan 1 per 200 m2; bollard 1 per 150 m2.'],
      exclusions: ['Pasir alas — tidak ada kode kanonis; harga referensi.', 'Paving block / conblock — tidak ada kode kanonis; harga referensi.', 'Coating water repellent — tidak ada kode kanonis; harga referensi.', 'Drainase luar kawasan dan pekerjaan tanah skala besar di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('PAV-INDUSTRI-8CM', {
      id: 'PAV-INDUSTRI-8CM',
      name: 'Paving Block Heavy Duty Pelabuhan & Industri t=8 cm',
      category: 'PERKERASAN',
      subcategory: 'Paving Beban Berat',
      description: 'Pemasangan paving block heavy duty mutu K-350 tebal 8 cm model segi enam khusus jalur kontainer, truk berat, dan pergudangan.',
      badge: 'Heavy Duty K-350',
      icon: 'Grid',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'paving_area', key: 'paving_area', label: 'Luas Area Paving', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 2500, min: 100, max: 100000, group: 'dimensions' },
        { id: 'curb_length', key: 'curb_length', label: 'Panjang Kanstin Heavy Duty', type: 'NUMBER', unit: 'm', required: false, defaultValue: 300, group: 'dimensions' }
      ],
      components: [
        { id: 'c-ind-clearing', name: 'Pembersihan & Pengupasan Lahan Area Industri', category: '01. TANAH DASAR', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Item baru — template lama tidak punya pembersihan lahan.' },
        { id: 'c-ind-subgrade', name: 'Pemadatan Tanah Dasar Subgrade CBR Min 6% (Timbris per 20 cm)', category: '01. TANAH DASAR', unit: 'm3', calculationRule: 'paving_area * 0.20', variables: ['paving_area'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Satuan diubah m2 -> m3; harga lama Rp18.500/m2 tidak lagi dipakai (fallback = HSP kanonis).' },
        { id: 'c-ind-lpa', name: 'Lapis Pondasi Agregat Kelas A (LPA) Tebal 20 cm Padat', category: '02. PONDASI AGREGAT', unit: 'm3', calculationRule: 'paving_area * 0.20', variables: ['paving_area'], ahspCode: 'E.1', unitPrice: 420000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: E.1 Lapis Fondasi Agregat Kelas A. Harga lama Rp420.000 dipertahankan sebagai fallback.' },
        { id: 'c-ind-sand', name: 'Hamparan Pasir Alas / Bedding Sand t=5 cm Padat', category: '03. PASIR ALAS', unit: 'm3', calculationRule: 'paving_area * 0.05', variables: ['paving_area'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-ind-paving', name: 'Pemasangan Paving Block Segi Enam K-350 t=8 cm Heavy Duty', category: '04. PERKERASAN PAVING', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'A.4.4.3.7', unitPrice: 215000, detailLevel: 'STANDARD', materialCategory: 'PAVING', defaultMaterialId: 'MAT-PAV-HEXA-8', priceNote: 'G7 2026-11-30: paving block heavy duty tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-ind-kanstin', name: 'Kanstin Beton Pengunci Tepi Pracetak K-300 Heavy Duty', category: '05. KANSTIN', unit: 'm1', calculationRule: 'curb_length', variables: ['curb_length'], ahspCode: '7.1.2.1', unitPrice: 125000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan (padanan kanonis terdekat; selisih dimensi dicatat — validasi DED). Harga lama Rp125.000 dipertahankan sebagai fallback.' },
        { id: 'c-ind-geotextile', name: 'Geotekstil Pemisah Subgrade (Tipis, Manual)', category: '01. TANAH DASAR', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: '1.5.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.5.1 geotekstil tipis. Asumsi: tanah dasar lunak / CBR rendah — bila tanah dasar baik, item ini tidak perlu.' },
        { id: 'c-ind-drain', name: 'Saluran Drainase Tepi Pasangan Batu Belah (0,30 m3/m\')', category: '05. KANSTIN', unit: 'm3', calculationRule: 'curb_length * 0.3', variables: ['curb_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,30 m3 per m\' saluran. Fallback = HSP kanonis.' },
        { id: 'c-ind-bak', name: 'Bak Kontrol Pas. Bata 60x60 cm T=65 cm', category: '05. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 500)', variables: ['paving_area'], ahspCode: '6.3.3', unitPrice: 992780, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.3 bak kontrol pas. bata 60x60 cm T=65 cm, 1 per 500 m2 (ukuran besar mengikuti beban industri).' },
        { id: 'c-ind-rumput', name: 'Penanaman Rumput Gajah Mini Tepi Area Industri', category: '05. KANSTIN', unit: 'm2', calculationRule: 'paving_area * 0.05', variables: ['paving_area'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 5% luas paving (jalur hijau tepi).' },
        { id: 'c-ind-sumur', name: 'Sumur Resapan Air Hujan Kawasan Industri', category: '05. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 500)', variables: ['paving_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 500 m2. Fallback = HSP kanonis.' },
        { id: 'c-ind-marka', name: 'Marka Area Manuver Truk Termoplastik 12 cm', category: '04. PERKERASAN PAVING', unit: 'm2', calculationRule: 'paving_area * 0.02', variables: ['paving_area'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas asumsi 2% luas area (marka jalur manuver & parkir truk) — validasi DED. Fallback = HSP kanonis.' },
        { id: 'c-ind-bollard', name: 'Lampu Bollard LED 20 Watt Area Industri', category: '05. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 250)', variables: ['paving_area'], ahspCode: '5.3.1.66', unitPrice: 276595, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.66 lampu bollard LED 20 W. Fallback = HSP kanonis.' },
        { id: 'c-ind-grill', name: 'Grill Penutup Saluran Tepi Area Industri, Besi Siku+Plat Strip', category: '05. KANSTIN', unit: 'm1', calculationRule: 'curb_length * 0.2', variables: ['curb_length'], ahspCode: '8.1.3.11', unitPrice: 268785, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.3.11 grill penutup saluran besi siku + plat strip. Panjang asumsi 20% panjang kanstin (hanya di titik inlet) — validasi DED.' },
        { id: 'c-ind-uditch', name: 'Saluran U-Ditch 50x50x120 cm Tepi Area Industri', category: '05. KANSTIN', unit: 'm1', calculationRule: 'curb_length * 0.5', variables: ['curb_length'], ahspCode: '8.1.1.4', unitPrice: 599796, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.4 U-ditch 50x50x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback = HSP kanonis 599.796. Panjang asumsi 50% panjang kanstin (satu sisi) — validasi DED.' }
      ],
      assumptions: ['Pemadatan subgrade timbris 20 cm diasumsikan perlu; bila tanah dasar sudah padat, item ini tidak perlu.', 'Kanstin kanonis 7.1.2.1 berukuran 10x20x40 cm; kanstin heavy duty template memakai padanan ini — selisih dimensi dicatat.', 'Penampang saluran tepi asumsi 0,30 m3 per m\' (validasi DED).', 'U-ditch 50x50 diasumsikan sepanjang 50% panjang kanstin (satu sisi); grill hanya di titik inlet (20%).', 'Marka area manuver asumsi 2% luas area; sumur resapan & bak kontrol 1 per 500 m2.'],
      exclusions: ['Pasir alas — tidak ada kode kanonis; harga referensi.', 'Paving block heavy duty segi enam K-350 — tidak ada kode kanonis; harga referensi.', 'Perkuatan subgrade khusus (soil improvement) dan drainase luar kawasan di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // D. SDA & IRIGASI
    // -----------------------------------------------------------------------
    this.officialTemplates.set('SDA-DRAIN-UDITCH', {
      id: 'SDA-DRAIN-UDITCH',
      name: 'Saluran Drainase U-Ditch Beton Pracetak',
      category: 'SDA_IRIGASI',
      subcategory: 'Drainase',
      description: 'Pemasangan saluran drainase beton precast U-Ditch komplit Tutup Cover Heavy/Light Duty dan pasir alas.',
      badge: 'SDA PUPR',
      icon: 'Droplets',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'channel_length', key: 'channel_length', label: 'Panjang Saluran', type: 'NUMBER', unit: 'm', required: true, defaultValue: 250, min: 10, max: 10000, group: 'dimensions' },
        { id: 'uditch_width', key: 'uditch_width', label: 'Dimensi U-Ditch (Lebar x Tinggi)', type: 'SELECT', required: true, defaultValue: '40x40', options: [{ label: 'U-Ditch 30x30 cm', value: '30x30' }, { label: 'U-Ditch 40x40 cm', value: '40x40' }, { label: 'U-Ditch 60x60 cm', value: '60x60' }], group: 'specifications' }
      ],
      components: [
        { id: 'c-uitzet', name: 'Pengukuran & Pematokan Saluran (Uitzet/Bowplank)', category: '01. GALIAN TANAH', unit: 'm1', calculationRule: 'channel_length', variables: ['channel_length'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 pemasangan bowplank. Item baru — selaras master template-uditch-drainage (7 item).' },
        // W1 (2026-12-01): parameter uditch_width kini MENGIKAT rumus &
        // kode (sebelumnya tidak terhubung — 30x30/40x40/60x60 menghasilkan
        // total identik dan default 40x40 dihargai kode 30x30). Penampang
        // galian = (lebar + 0,4 ruang kerja) × (tinggi + 0,4); lebar alas
        // = lebar + 0,2. Harga U-ditch per ukuran dari sibling katalog-180
        // (30x30 Rp465.000 preseden AGR drain-limbah 8.1.1.1; 40x40
        // Rp585.000 preseden DRN 8.1.1.3; 60x60 Rp898.014 = HSP DHSP
        // 8.1.1.9 sebagai fallback referensi karena komposisi PARTIAL).
        { id: 'c-excav-30', name: 'Galian Tanah Saluran Drainase (U-Ditch 30x30)', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'channel_length * 0.7 * 0.7', variables: ['channel_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', condition: "uditch_width === '30x30'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Penampang galian 0,7 x 0,7 m (U-ditch 30x30 + ruang kerja 0,4).' },
        { id: 'c-excav-40', name: 'Galian Tanah Saluran Drainase (U-Ditch 40x40)', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'channel_length * 0.8 * 0.8', variables: ['channel_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', condition: "uditch_width === '40x40'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Penampang galian 0,8 x 0,8 m mengikuti U-ditch 40x40 + ruang kerja. Harga lama Rp88.500 dipertahankan sebagai fallback.' },
        { id: 'c-excav-60', name: 'Galian Tanah Saluran Drainase (U-Ditch 60x60)', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'channel_length * 1.0 * 1.0', variables: ['channel_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', condition: "uditch_width === '60x60'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Penampang galian 1,0 x 1,0 m (U-ditch 60x60 + ruang kerja 0,4).' },
        { id: 'c-sandbed-30', name: 'Urugan Pasir Alas Bawah U-Ditch 30x30 t=5 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'channel_length * 0.5 * 0.05', variables: ['channel_length'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', condition: "uditch_width === '30x30'", priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama. Lebar alas = lebar U-ditch + 0,2.' },
        { id: 'c-sandbed-40', name: 'Urugan Pasir Alas Bawah U-Ditch 40x40 t=5 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'channel_length * 0.6 * 0.05', variables: ['channel_length'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', condition: "uditch_width === '40x40'", priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama. Lebar alas = lebar U-ditch + 0,2.' },
        { id: 'c-sandbed-60', name: 'Urugan Pasir Alas Bawah U-Ditch 60x60 t=5 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'channel_length * 0.8 * 0.05', variables: ['channel_length'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', condition: "uditch_width === '60x60'", priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama. Lebar alas = lebar U-ditch + 0,2.' },
        { id: 'c-lantai-kerja-30', name: 'Lantai Kerja Beton f\'c 7,5 MPa t=5 cm (U-Ditch 30x30)', category: '03. PEMASANGAN U-DITCH', unit: 'm3', calculationRule: 'channel_length * 0.5 * 0.05', variables: ['channel_length'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', condition: "uditch_width === '30x30'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Lebar lantai kerja = lebar U-ditch + 0,2. Fallback = HSP kanonis.' },
        { id: 'c-lantai-kerja-40', name: 'Lantai Kerja Beton f\'c 7,5 MPa t=5 cm (U-Ditch 40x40)', category: '03. PEMASANGAN U-DITCH', unit: 'm3', calculationRule: 'channel_length * 0.6 * 0.05', variables: ['channel_length'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', condition: "uditch_width === '40x40'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Item baru — selaras master template-uditch-drainage (lantai kerja di bawah U-ditch). Fallback = HSP kanonis.' },
        { id: 'c-lantai-kerja-60', name: 'Lantai Kerja Beton f\'c 7,5 MPa t=5 cm (U-Ditch 60x60)', category: '03. PEMASANGAN U-DITCH', unit: 'm3', calculationRule: 'channel_length * 0.8 * 0.05', variables: ['channel_length'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', condition: "uditch_width === '60x60'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Lebar lantai kerja = lebar U-ditch + 0,2. Fallback = HSP kanonis.' },
        { id: 'c-uditch-30', name: 'Pemasangan Saluran Beton Precast U-Ditch 30x30x120 Komplit Joint Mortar', category: '03. PEMASANGAN U-DITCH', unit: 'm1', calculationRule: 'channel_length', variables: ['channel_length'], ahspCode: '8.1.1.1', unitPrice: 465000, detailLevel: 'STANDARD', condition: "uditch_width === '30x30'", mappingStatus: 'MAPPED_UNPRICED', priceNote: 'W1 (2026-12-01): 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7; fallback referensi Rp465.000/m1 preseden sibling AGR-LIVESTOCK-BARN drain-limbah (kode sama).' },
        { id: 'c-uditch-40', name: 'Pemasangan Saluran Beton Precast U-Ditch 40x40x120 Komplit Joint Mortar', category: '03. PEMASANGAN U-DITCH', unit: 'm1', calculationRule: 'channel_length', variables: ['channel_length'], ahspCode: '8.1.1.3', unitPrice: 585000, detailLevel: 'STANDARD', condition: "uditch_width === '40x40'", mappingStatus: 'MAPPED_UNPRICED', priceNote: 'W1 (2026-12-01): 8.1.1.3 U-ditch 40x40x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7; fallback referensi Rp585.000/m1 preseden sibling katalog-180 DRN (8.1.1.3 terpasang). Sebelumnya default 40x40 dihargai kode 30x30 (8.1.1.1) Rp680.000.' },
        { id: 'c-uditch-60', name: 'Pemasangan Saluran Beton Precast U-Ditch 60x60x120 Komplit Joint Mortar', category: '03. PEMASANGAN U-DITCH', unit: 'm1', calculationRule: 'channel_length', variables: ['channel_length'], ahspCode: '8.1.1.9', unitPrice: 898014, detailLevel: 'STANDARD', condition: "uditch_width === '60x60'", mappingStatus: 'MAPPED_UNPRICED', priceNote: 'W1 (2026-12-01): 8.1.1.9 U-ditch 60x60x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7; fallback = HSP DHSP 8.1.1.9 Rp898.014/m1 dipakai sebagai referensi (label referensi, bukan resmi, karena komposisi belum FULL).' },
        { id: 'c-cover', name: 'Pemasangan Tutup Cover U-Ditch Beton Pracetak', category: '03. PEMASANGAN U-DITCH', unit: 'm1', calculationRule: 'channel_length', variables: ['channel_length'], unitPrice: 385000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: tutup U-ditch tidak ada kode kanonis per m1 — tetap REFERENCE. Harga Rp385.000/m1 dari template katalog-180 DRN-UDITCH-COVER (tutup beton pracetak HD termasuk rangka angkur).' },
        { id: 'c-backfill-30', name: 'Urugan Tanah Kembali Samping Saluran & Pemadatan (U-Ditch 30x30)', category: '04. URUGAN KEMBALI', unit: 'm3', calculationRule: 'channel_length * 0.3 * 0.5', variables: ['channel_length'], ahspCode: '1.3.1.1', unitPrice: 60500, detailLevel: 'STANDARD', condition: "uditch_width === '30x30'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.1.1 urugan kembali galian. Volume proporsional lebar galian per ukuran (W1). Harga lama Rp32.000 dipertahankan sebagai fallback (HSP 60.500).' },
        { id: 'c-backfill-40', name: 'Urugan Tanah Kembali Samping Saluran & Pemadatan (U-Ditch 40x40)', category: '04. URUGAN KEMBALI', unit: 'm3', calculationRule: 'channel_length * 0.3 * 0.6', variables: ['channel_length'], ahspCode: '1.3.1.1', unitPrice: 60500, detailLevel: 'STANDARD', condition: "uditch_width === '40x40'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.1.1 urugan kembali galian. Harga lama Rp32.000 dipertahankan sebagai fallback (HSP 60.500).' },
        { id: 'c-backfill-60', name: 'Urugan Tanah Kembali Samping Saluran & Pemadatan (U-Ditch 60x60)', category: '04. URUGAN KEMBALI', unit: 'm3', calculationRule: 'channel_length * 0.3 * 0.8', variables: ['channel_length'], ahspCode: '1.3.1.1', unitPrice: 60500, detailLevel: 'STANDARD', condition: "uditch_width === '60x60'", mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.1.1 urugan kembali galian. Volume proporsional lebar galian per ukuran (W1). Harga lama Rp32.000 dipertahankan sebagai fallback (HSP 60.500).' },
        { id: 'c-bak', name: 'Bak Kontrol Pas. Bata 45x45 cm T=50 cm', category: '04. URUGAN KEMBALI', unit: 'buah', calculationRule: 'Math.ceil(channel_length / 50)', variables: ['channel_length'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 50 m saluran.' },
        { id: 'c-grill', name: 'Grill Penutup Saluran, Besi Siku+Plat Strip (Inlet)', category: '04. URUGAN KEMBALI', unit: 'm1', calculationRule: 'Math.ceil(channel_length / 50)', variables: ['channel_length'], ahspCode: '8.1.3.11', unitPrice: 268785, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.3.11 grill penutup saluran besi siku + plat strip, 1 m per bak kontrol (inlet).' },
        { id: 'c-outfall', name: 'Beton Kepala Outfall ke Saluran Penerima f\'c 15 MPa', category: '03. PEMASANGAN U-DITCH', unit: 'm3', calculationRule: '6.0', variables: [], ahspCode: '2.2.1.4.3', unitPrice: 1355000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.3 beton f\'c 15 MPa. Volume 6 m3 mengikuti pola sibling DRN-UDITCH-COVER katalog-180.' }
      ],
      assumptions: ['Parameter uditch_width (30x30/40x40/60x60) mengikat penampang galian (lebar+0,4 × tinggi+0,4), lebar alas/lantai kerja (lebar+0,2), volume urugan kembali, dan kode+harga U-ditch per ukuran (8.1.1.1/8.1.1.3/8.1.1.9) — W1 2026-12-01; sebelumnya parameter tidak mengikat rumus. Tutup cover memakai satu harga referensi per m1 untuk semua ukuran (data per ukuran tidak tersedia).', 'Isi template ini diselaraskan dengan master template-uditch-drainage (7 item: uitzet, galian, pasir alas, lantai kerja, U-ditch, cover, urugan kembali) + bak kontrol, grill inlet, dan outfall.', 'Bak kontrol 1 per 50 m; grill 1 m per bak kontrol.'],
      exclusions: ['Pasir alas — tidak ada kode kanonis; harga referensi.', 'Tutup cover U-ditch — tidak ada kode kanonis per m1; harga referensi sibling katalog-180.', 'Pembebasan lahan jalur saluran dan gorong-gorong silang di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('SDA-IRRIGATION-STONE', {
      id: 'SDA-IRRIGATION-STONE',
      name: 'Saluran Irigasi Pasangan Batu Kali',
      category: 'SDA_IRIGASI',
      subcategory: 'Irigasi',
      description: 'Pembangunan atau rehabilitasi dinding saluran irigasi pertanian menggunakan pasangan batu kali belah 1:4 dan plesteran siar 1:2.',
      badge: 'Irigasi',
      icon: 'Droplets',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'channel_length', key: 'channel_length', label: 'Panjang Saluran', type: 'NUMBER', unit: 'm', required: true, defaultValue: 500, min: 20, max: 10000, group: 'dimensions' },
        { id: 'channel_height', key: 'channel_height', label: 'Tinggi Tebing Saluran', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1.2, min: 0.5, max: 3.0, group: 'dimensions' },
        { id: 'wall_thickness', key: 'wall_thickness', label: 'Tebal Pasangan Rata-Rata', type: 'NUMBER', unit: 'm', required: false, defaultValue: 0.30, min: 0.20, max: 0.50, group: 'specifications' }
      ],
      components: [
        { id: 'c-prep', name: 'Pembersihan & Pengupasan Jalur Saluran', category: '01. GALIAN TANAH', unit: 'm2', calculationRule: 'channel_length * 2.4', variables: ['channel_length'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Lebar jalur kerja asumsi 2,4 m. Item baru.' },
        { id: 'c-galian', name: 'Galian Tanah Pembentukan Profil Saluran', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'channel_length * channel_height * 0.8', variables: ['channel_length', 'channel_height'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Harga lama Rp88.500 dipertahankan sebagai fallback.' },
        { id: 'c-batu', name: 'Pasangan Batu Kali Belah 1:4 Saluran Irigasi (2 Sisi Tebing)', category: '02. PASANGAN BATU', unit: 'm3', calculationRule: 'channel_length * channel_height * wall_thickness * 2', variables: ['channel_length', 'channel_height', 'wall_thickness'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Harga lama Rp890.000 dipertahankan sebagai fallback (HSP 1.091.502).' },
        { id: 'c-siar', name: 'Plesteran Siar Saluran Mortar 1:2', category: '03. PLESTERAN SIAR', unit: 'm2', calculationRule: 'channel_length * channel_height * 2', variables: ['channel_length', 'channel_height'], ahspCode: '2.7.4', unitPrice: 74818, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.7.4 finishing siar pasangan batu kali 1SP:2PP. Harga lama Rp55.000 dipertahankan sebagai fallback (HSP 74.818).' },
        { id: 'c-lantai-kerja', name: 'Lantai Kerja Beton f\'c 7,5 MPa Dasar Saluran t=5 cm', category: '02. PASANGAN BATU', unit: 'm3', calculationRule: 'channel_length * 0.8 * 0.05', variables: ['channel_length'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Item baru — lantai kerja dasar saluran. Fallback = HSP kanonis.' },
        { id: 'c-urugan', name: 'Urugan Kembali & Pemadatan Bahu Saluran (Stamper)', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'channel_length * 0.7', variables: ['channel_length'], ahspCode: '1.3.3.1', unitPrice: 24563, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.3.1 pemadatan tanah setebal 10 cm menggunakan mesin stamper. Volume asumsi 0,7 m3 per m\' saluran (bahu kiri-kanan) — mengikuti pola sibling SDA-IRRIGATION-CONCRETE katalog-180.' },
        { id: 'c-bagi', name: 'Beton Bangunan Bagi/Sadap f\'c 15 MPa', category: '02. PASANGAN BATU', unit: 'm3', calculationRule: 'Math.ceil(channel_length / 100) * 2.8', variables: ['channel_length'], ahspCode: '2.2.1.4.3', unitPrice: 1355000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.3 beton f\'c 15 MPa. Volume 2,8 m3 per bangunan bagi (1 per 100 m) — mengikuti pola sibling SDA-IRRIGATION-CONCRETE katalog-180.' },
        { id: 'c-pintu', name: 'Pintu Sorong Baja Bangunan Bagi (Pintu Besi Pelat 2 mm)', category: '02. PASANGAN BATU', unit: 'm2', calculationRule: 'Math.ceil(channel_length / 100) * 0.9', variables: ['channel_length'], ahspCode: '3.11.1.15', unitPrice: 1407892, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.15 pintu besi pelat baja 2 mm rangkap. Luas 0,9 m2 per pintu sorong (1 per bangunan bagi) — mengikuti pola sibling SDA-IRRIGATION-CONCRETE katalog-180.' },
        { id: 'c-bronjong', name: 'Pasangan Batu Bronjong Penguat Tebing (Kontak Tanah)', category: '02. PASANGAN BATU', unit: 'm3', calculationRule: 'channel_length * 0.1', variables: ['channel_length'], ahspCode: '2.7.13', unitPrice: 712085, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.7.13 pasangan batu bronjong. Volume asumsi 0,1 m3 per m\' saluran (perkuatan tebing di titik rawan gerusan) — validasi DED.' },
        { id: 'c-rumput', name: 'Penanaman Rumput Gajah Mini Lereng Saluran', category: '03. PLESTERAN SIAR', unit: 'm2', calculationRule: 'channel_length * 1.0', variables: ['channel_length'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas = 1,0 m lebar lereng berumput sepanjang saluran.' },
        { id: 'c-papan', name: 'Papan Nama Proyek 0,8x1,2 m', category: '01. GALIAN TANAH', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek — lingkup standar paket pekerjaan umum.' }
      ],
      assumptions: ['Jalur kerja pembersihan selebar 2,4 m.', 'Pasangan batu memakai padanan kanonis pondasi batu belah 2.2.2.1.4 (tidak ada kode dinding pasangan batu kali khusus) — teknik & material sama.', 'Bangunan bagi/sadap 1 per 100 m (2,8 m3 beton + 0,9 m2 pintu sorong per bangunan) — pola sibling katalog-180.', 'Bronjong hanya di titik rawan gerusan (0,1 m3 per m\' saluran); rumput lereng selebar 1,0 m.'],
      exclusions: ['Pembebasan lahan jalur irigasi dan bangunan sadap besar (bendung) di luar lingkup template ini.', 'Pintu air otomatis / hidrometri di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // E. GEDUNG & KOMERSIAL
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-OFFICE-MULTI', {
      id: 'BLD-OFFICE-MULTI',
      name: 'Gedung Perkantoran Bertingkat',
      category: 'GEDUNG',
      subcategory: 'Perkantoran',
      description: 'Pembangunan gedung kantor representatif bertingkat dengan struktur beton bertulang K-300, partisi gypsum, drop ceiling, dan MEP komplit.',
      badge: 'Komersial',
      icon: 'Building2',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Total Luas Bangunan', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 600, min: 100, max: 20000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 3, min: 2, max: 10, group: 'dimensions' }
      ],
      components: [
        { id: 'c-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Gedung', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'building_area / num_floors * 1.3', variables: ['building_area', 'num_floors'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Nama lama menyebut bowplank — bowplank diurai sebagai item sendiri (c-bowplank). Harga lama Rp18.500 dipertahankan sebagai fallback.' },
        { id: 'c-bowplank', name: 'Pemasangan Bowplank & Pengukuran Titik As Gedung', category: '01. PERSIAPAN', unit: 'm1', calculationRule: 'Math.sqrt(building_area / num_floors) * 4 + 4', variables: ['building_area', 'num_floors'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 pemasangan bowplank. Panjang asumsi keliling tapak + 4 m. Fallback = HSP kanonis.' },
        { id: 'c-pondasi', name: 'Pondasi Footplate & Bored Pile Beton f\'c 21 MPa', category: '02. PONDASI & STRUKTUR BAWAH', unit: 'm3', calculationRule: 'building_area * 0.12', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama "K-300" diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21 — preseden G5 hotel) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-tulangan-pondasi', name: 'Penulangan Pondasi BjTP < 12 mm', category: '02. PONDASI & STRUKTUR BAWAH', unit: 'kg', calculationRule: 'building_area * 0.12 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan kolom/balok/ringbalk/sloof BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-kolom', name: 'Beton Kolom & Balok f\'c 20 MPa', category: '03. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'building_area * 0.22', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri, pola G2). Spesifikasi lama "K-300" diturunkan ke f\'c 20 terdekat (K-300 ~ f\'c 25; seri kanonis berhenti di f\'c 21 — validasi owner/QS). Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-tulangan-struktur', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '03. STRUKTUR UTAMA', unit: 'kg', calculationRule: 'building_area * 0.22 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-bek-kolom', name: 'Bekisting Kolom', category: '03. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-bek-balok', name: 'Bekisting Balok', category: '03. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-plat', name: 'Pelat Lantai Beton Bondek t=12 cm (f\'c 21 MPa)', category: '03. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'building_area * ((num_floors - 1) / num_floors) * 0.12', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Harga lama Rp4.650.000 dipertahankan sebagai fallback.' },
        { id: 'c-bek-plat', name: 'Bekisting Pelat Lantai', category: '03. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * ((num_floors - 1) / num_floors)', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai antar (di luar lantai dasar).' },
        { id: 'c-facade', name: 'Dinding Bata Ringan t=10 cm', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 145000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Curtain wall diurai sebagai item sendiri (c-curtain, PROFESSIONAL). Harga lama Rp145.000 dipertahankan sebagai fallback.' },
        { id: 'c-floor', name: 'Lantai Granit Homogeneous 60x60 cm High Traffic', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 0.85', variables: ['building_area'], ahspCode: '3.9.5.3', unitPrice: 295000, detailLevel: 'STANDARD', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.5.3 lantai granit 60x60 cm. Harga lama Rp295.000 dipertahankan sebagai fallback (HSP 179.792).' },
        { id: 'c-mep', name: 'Instalasi Titik Lampu LED Troffer', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'titik', calculationRule: 'building_area * 0.25', variables: ['building_area'], ahspCode: '5.3.1.1', unitPrice: 185000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Data LAN diurai sebagai item sendiri (c-lan, PROFESSIONAL). Harga lama Rp185.000 dipertahankan sebagai fallback (HSP 354.750).' },
        { id: 'c-plafon', name: 'Plafon Gypsum Akustik / Drop Ceiling Kantor', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 0.90', variables: ['building_area'], ahspCode: '3.5.2.1', unitPrice: 85000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Harga lama Rp85.000 dipertahankan sebagai fallback (HSP 51.980).' },
        { id: 'c-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru — template lama tidak punya plesteran (lump di fasad).' },
        { id: 'c-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-paint-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 1.6', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 48000, detailLevel: 'PROFESSIONAL', materialCategory: 'CAT_INTERIOR', defaultMaterialId: 'MAT-CAT-NIP-INT', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Dipecah dari item lama "Interior & Eksterior" (rumus lama 2,2 dibagi 1,6 interior + 0,6 eksterior). Harga lama Rp48.000 dipertahankan sebagai fallback (HSP 70.173).' },
        { id: 'c-paint-ext', name: 'Pengecatan Dinding Eksterior Weathercoat 2 Lapis', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 0.6', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 48000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Dipecah dari item lama "Interior & Eksterior". Harga lama Rp48.000 dipertahankan sebagai fallback (HSP 75.981).' },
        { id: 'c-sanitary-bld', name: 'Kloset Duduk Monoblok Kantor per Lantai', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.3.1', unitPrice: 2450000, detailLevel: 'PROFESSIONAL', materialCategory: 'SANITARY', defaultMaterialId: 'MAT-SAN-TOTO-CW420', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Satuan diubah unit -> buah mengikuti satuan kanonis. Wastafel & urinoir diurai sebagai item sendiri. Harga lama Rp2.450.000 dipertahankan sebagai fallback (HSP 2.015.640).' },
        { id: 'c-wastafel', name: 'Wastafel Cuci Tangan Kantor', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Item baru (diurai dari paket sanitair lump lama).' },
        { id: 'c-urinoir', name: 'Urinoir Pria Kantor', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'buah', calculationRule: 'num_floors * 2', variables: ['num_floors'], ahspCode: '3.18.4.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.4.1 urinoir. Item baru (diurai dari paket sanitair lump lama).' },
        { id: 'c-doors-bld', name: 'Pintu Kaca Tempered 12 mm & Kusen Aluminium', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'num_floors * 3 * 2.4', variables: ['num_floors'], ahspCode: '3.11.1.5', unitPrice: 242040, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.5 pintu kaca 6 mm rangka aluminium. Satuan diubah unit -> m2 mengikuti satuan kanonis; volume = 3 pintu/lantai x 2,4 m2 per pintu (1,2 x 2,0 m). Spesifikasi lama "frameless tempered 12 mm" disesuaikan ke pintu kaca rangka aluminium kanonis — validasi owner. Fallback = HSP kanonis (harga lama Rp3.850.000/unit tidak lagi dipakai).' },
        { id: 'c-curtain', name: 'Fasad Curtain Wall Kaca Laminated 16 mm + Frame Aluminium', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 0.3', variables: ['building_area'], ahspCode: '3.12.12', unitPrice: 1857641, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.12.12 kaca laminated 16 mm + frame aluminium curtain wall. Sub-area fasad 30% luas bangunan (bukan seluruh dinding — dinding bata tetap item c-facade). Fallback = HSP kanonis.' },
        { id: 'c-lan', name: 'Instalasi Kabel Data LAN Cat6 + Conduit', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'm1', calculationRule: 'building_area * 2.5', variables: ['building_area'], ahspCode: '5.1.1.10.1', unitPrice: 17094, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.1.10.1 kabel UTP CAT 6 + conduit. Kepadatan 1 titik data per 10 m2 x 25 m/titik (pola G5 MEP-DATA-NETWORK). Fallback = HSP kanonis.' },
        { id: 'c-stopkontak', name: 'Instalasi Stop Kontak Kantor', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: 'Math.ceil(building_area / 6) + 2', variables: ['building_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2 + 2 (pola rumah G2).' },
        { id: 'c-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'm1', calculationRule: 'num_floors * 12 + 8', variables: ['num_floors'], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 12 m/lantai + 8 m riser (pola rumah G2).' },
        { id: 'c-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'm1', calculationRule: 'num_floors * 8 + 6', variables: ['num_floors'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 8 m/lantai + 6 m riser.' },
        { id: 'c-waterproof-roof', name: 'Waterproofing Coating Membran Bakar Dak Beton Atap', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area / num_floors', variables: ['building_area', 'num_floors'], ahspCode: '3.4.1', unitPrice: 95000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.1 waterproofing membran bakar. Harga lama Rp95.000 dipertahankan sebagai fallback (HSP 207.102).' },
        { id: 'c-dak-atap', name: 'Pelat Dak Beton Atap t=12 cm (f\'c 21 MPa)', category: '03. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'building_area / num_floors * 0.12', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Pelat dak atap (di luar pelat lantai antar c-plat). Harga lama Rp4.650.000 dipertahankan sebagai fallback.' },
        { id: 'c-fire-alarm', name: 'Instalasi Fire Alarm Smoke Detector Addressable', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'titik', calculationRule: 'building_area * 0.15', variables: ['building_area'], ahspCode: '5.4.1.18', unitPrice: 450000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.18 detector addressable. Harga lama Rp450.000 dipertahankan sebagai fallback (HSP 186.925).' },
        { id: 'c-hvac-split', name: 'AC Split Wall 12.000 BTUH per Ruang', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Tata udara memakai AC split wall per ruang (bukan VRV sentral seperti item lama — VRV tidak ada kode kanonisnya; lihat asumsi). Fallback = HSP kanonis.' },
        { id: 'c-panel-ac', name: 'Panel Power AC per Lantai', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: 'num_floors', variables: ['num_floors'], ahspCode: '5.1.2.19', unitPrice: 2246777, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.19 panel power AC (VRF/DX system). Fallback = HSP kanonis.' },
        { id: 'c-marmer', name: 'Lantai Marmer 100x100 Lobby & Lift Hall (Aksen)', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen lobby & lift hall 5% luas (bukan pengganti granit). Fallback = HSP kanonis.' },
        { id: 'c-genset', name: 'Genset Silent 400 kVA (Backup Esensial Gedung)', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-tandon', name: 'Tandon Air Toren 0,7 m3', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.7', unitPrice: 1288045, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.7 tangki toren 0,7 m3. Fallback = HSP kanonis.' },
        { id: 'c-pompa', name: 'Pompa Transfer Air Bersih 150 lpm', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.1', unitPrice: 1433426, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.1 pompa transfer 150 lpm. Fallback = HSP kanonis.' },
        { id: 'c-cctv', name: 'Instalasi CCTV per 100 m2', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'titik', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-lampu-taman', name: 'Instalasi Lampu Taman Halaman Kantor (Kabel NYM)', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'titik', calculationRule: 'Math.ceil(building_area / 150)', variables: ['building_area'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM. Fallback = HSP kanonis.' },
        { id: 'c-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Kantor', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'building_area / num_floors * 0.3', variables: ['building_area', 'num_floors'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-sumur', name: 'Sumur Resapan Air Hujan Halaman Kantor', category: '05. MEKANIKAL & ELEKTRIKAL', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '04. ARSITEKTUR & FASAD', unit: 'm2', calculationRule: 'Math.sqrt(building_area / num_floors) * 4 * 2.0', variables: ['building_area', 'num_floors'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-lift', name: 'Pengadaan & Pemasangan Lift Penumpang 8 Pax', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: '1', variables: [], unitPrice: 420000000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: lift penumpang tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga arsip Rp420.000.000/unit (sama seperti apartemen).' }
      ],
      assumptions: ['Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300/K-350 diturunkan — butuh validasi owner/QS sebelum RAB final.', 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai — koefisien tipikal G2, validasi QS.', 'Curtain wall hanya sub-area fasad 30% luas (bukan seluruh dinding); marmer hanya aksen lobby 5% luas.', 'Tata udara memakai AC split wall 12.000 BTUH per ruang (bukan VRV sentral — VRV tidak ada kode kanonisnya).', 'Pintu kaca memakai padanan kanonis rangka aluminium (bukan frameless tempered 12 mm); luas 2,4 m2 per pintu.', 'LAN 1 titik per 10 m2 x 25 m/titik; stop kontak 1 per 6 m2 + 2; titik lampu 0,25/m2.'],
      exclusions: ['Lift penumpang — tidak ada kode kanonis; harga referensi arsip.', 'Partisi gypsum interior & furnitur kantor (meja, kursi, lemari) di luar lingkup template ini.', 'VRV sentral, genset di atas 400 kVA, dan sistem BMS di luar lingkup template ini.', 'Pondasi dalam (bored pile) dihitung sebagai footplate beton dalam item pondasi — desain pondasi final oleh perencana struktur.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // F. BANGUNAN TINGGI
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-HIGHRISE-TOWER', {
      id: 'BLD-HIGHRISE-TOWER',
      name: 'Bangunan Tinggi (Tower & Podium)',
      category: 'BANGUNAN_TINGGI',
      subcategory: 'High-Rise',
      description: 'Template estimasi struktur dan arsitektur gedung bertingkat tinggi dengan podium komersial, tower tipikal, core lift, dan basement.',
      badge: 'High-Rise',
      icon: 'Building',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'total_floors', key: 'total_floors', label: 'Total Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 12, min: 5, max: 60, group: 'dimensions' },
        { id: 'basement_floors', key: 'basement_floors', label: 'Jumlah Lantai Basement', type: 'NUMBER', required: false, defaultValue: 2, min: 0, max: 5, group: 'dimensions' },
        { id: 'typical_floor_area', key: 'typical_floor_area', label: 'Luas Lantai Tipikal', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 800, min: 200, max: 5000, group: 'dimensions' }
      ],
      components: [
        { id: 'c-diaphragm', name: 'Galian Tanah Keras / Cadas Basement', category: '01. SUBSTRUCTURE', unit: 'm3', calculationRule: 'typical_floor_area * basement_floors * 3.5', variables: ['typical_floor_area', 'basement_floors'], ahspCode: '1.2.4.1.1', unitPrice: 181500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.4.1.1 galian cadas / tanah keras. Nama lama "Dinding Diafragma & Pekerjaan Tanah Basement" diubah — dinding diafragma tidak ada kode kanonisnya; item ini kini hanya galian basement (dinding penahan basement di luar lingkup). Harga lama Rp105.000 dipertahankan sebagai fallback (HSP 181.500).' },
        { id: 'c-raft', name: 'Raft Foundation Beton f\'c 21 MPa', category: '01. SUBSTRUCTURE', unit: 'm3', calculationRule: 'typical_floor_area * 1.2', variables: ['typical_floor_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama "K-400" diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-tulangan-raft', name: 'Penulangan Raft Foundation BjTP >= 12 mm', category: '01. SUBSTRUCTURE', unit: 'kg', calculationRule: 'typical_floor_area * 1.2 * 120', variables: ['typical_floor_area'], ahspCode: '2.2.1.1.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.4 tulangan BjTP >= 12 mm (pola G5 hotel untuk struktur besar). Koefisien 120 kg/m3 beton (asumsi tipikal, validasi QS).' },
        { id: 'c-core', name: 'Shear Wall & Core Area Lift Beton f\'c 21 MPa', category: '02. SUPERSTRUCTURE', unit: 'm3', calculationRule: 'total_floors * 45', variables: ['total_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Spesifikasi lama "K-400" diturunkan ke f\'c 21 — butuh validasi owner/QS. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-tulangan-core', name: 'Penulangan Shear Wall & Core BjTP >= 12 mm', category: '02. SUPERSTRUCTURE', unit: 'kg', calculationRule: 'total_floors * 45 * 120', variables: ['total_floors'], ahspCode: '2.2.1.1.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.4 tulangan BjTP >= 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal, validasi QS).' },
        { id: 'c-bek-shearwall', name: 'Bekisting Shear Wall & Core', category: '02. SUPERSTRUCTURE', unit: 'm2', calculationRule: 'total_floors * 270', variables: ['total_floors'], ahspCode: '2.2.1.3.6', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.6 bekisting shearwall. Koefisien 6 m2 per m3 beton core (45 m3/lantai x 6) — asumsi tipikal 2 sisi dinding, validasi QS.' },
        { id: 'c-kolom-balok', name: 'Beton Kolom & Balok Tower f\'c 20 MPa', category: '02. SUPERSTRUCTURE', unit: 'm3', calculationRule: 'typical_floor_area * total_floors * 0.15', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa. Volume asumsi 0,15 m3 per m2 GFA (kolom + balok tower). Item baru — template lama tidak punya kolom/balok terpisah dari core. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-tulangan-kb', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '02. SUPERSTRUCTURE', unit: 'kg', calculationRule: 'typical_floor_area * total_floors * 0.15 * 120', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-bek-kolom', name: 'Bekisting Kolom Tower', category: '02. SUPERSTRUCTURE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.9', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 GFA (pola G2, validasi QS).' },
        { id: 'c-bek-balok', name: 'Bekisting Balok Tower', category: '02. SUPERSTRUCTURE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 1.1', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 GFA (pola G2, validasi QS).' },
        { id: 'c-tower-slab', name: 'Pelat Lantai Tipikal Beton Bondek t=13 cm (f\'c 21 MPa)', category: '02. SUPERSTRUCTURE', unit: 'm3', calculationRule: 'typical_floor_area * total_floors * 0.13', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa (beton saja — bekisting plat diurai sebagai item sendiri). Harga lama Rp4.650.000 dipertahankan sebagai fallback.' },
        { id: 'c-bek-plat', name: 'Bekisting Pelat Lantai Tipikal', category: '02. SUPERSTRUCTURE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = GFA (1,0 m2 per m2 lantai).' },
        { id: 'c-curtain', name: 'Facade Curtain Wall Unitized Kaca Low-E', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.45', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.12.12', unitPrice: 165000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.12.12 kaca laminated 16 mm + frame aluminium curtain wall. PERHATIAN REPRICING: harga kanonis Rp1.857.641/m2 — jauh di atas harga lama Rp165.000/m2 (harga lama adalah harga kaca polos, bukan sistem curtain wall unitized). Total tower naik sangat besar; angka ini jujur menurut kanonis — validasi owner/QS sebelum dipakai final.' },
        { id: 'c-dinding', name: 'Dinding Bata Ringan t=10 cm (Core & Shaft)', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.3', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas asumsi 0,3 m2 per m2 GFA (dinding core & shaft — fasad utama adalah curtain wall). Fallback = HSP kanonis.' },
        { id: 'c-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.6', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru.' },
        { id: 'c-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '02. SUPERSTRUCTURE', unit: 'm3', calculationRule: 'total_floors * 2.5', variables: ['total_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-lampu', name: 'Instalasi Titik Lampu Tower', category: '04. MEP', unit: 'titik', calculationRule: 'typical_floor_area * total_floors * 0.15', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,15 titik/m2.' },
        { id: 'c-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.6', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-plafon', name: 'Plafon Akustik 60x120 Profil Aluminium Lantai Kantor', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.5', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.5.1.4', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.1.4 plafon akustik 60x120 profil aluminium. Luas asumsi 50% GFA (lantai kantor — lantai servis tanpa plafon akustik).' },
        { id: 'c-granit', name: 'Lantai Granit 60x60 cm Koridor & Lift Hall', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.5', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.9.5.3', unitPrice: 179792, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.5.3 lantai granit 60x60 cm. Luas asumsi 50% GFA (koridor + lift hall; unit memakai finishing lain). Fallback = HSP kanonis.' },
        { id: 'c-marmer-lobby', name: 'Lantai Marmer 100x100 Lobby Podium (Aksen)', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * 0.15', variables: ['typical_floor_area'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen lobby podium 15% luas lantai tipikal. Fallback = HSP kanonis.' },
        { id: 'c-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 1.2', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Fallback = HSP kanonis.' },
        { id: 'c-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.2', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Luas asumsi 20% GFA (fasad utama curtain wall; cat hanya area beton ekspos). Fallback = HSP kanonis.' },
        { id: 'c-kloset', name: 'Kloset Duduk Monoblok per Lantai', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 4', variables: ['total_floors'], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 4 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-wastafel', name: 'Wastafel Cuci Tangan per Lantai', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 4', variables: ['total_floors'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 4 per lantai.' },
        { id: 'c-urinoir', name: 'Urinoir Pria per Lantai', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 2', variables: ['total_floors'], ahspCode: '3.18.4.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.4.1 urinoir. Jumlah 2 per lantai.' },
        { id: 'c-floordrain', name: 'Floor Drain Stainless per Lantai', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 4', variables: ['total_floors'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 4 per lantai.' },
        { id: 'c-kran', name: 'Kran Air 1/2 inch / 3/4 inch per Lantai', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 8', variables: ['total_floors'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 8 per lantai.' },
        { id: 'c-stopkontak', name: 'Instalasi Stop Kontak Tower', category: '04. MEP', unit: 'unit', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 6) + 2', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2 + 2.' },
        { id: 'c-kusen', name: 'Kusen Aluminium Bukaan Tower', category: '03. FACADE', unit: 'm1', calculationRule: 'typical_floor_area * total_floors * 0.1', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,1 m per m2 GFA.' },
        { id: 'c-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium (Area Servis)', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors * 0.05', variables: ['typical_floor_area', 'total_floors'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 5% GFA (area servis — fasad utama curtain wall).' },
        { id: 'c-pintu-kaca', name: 'Pintu Kaca 6 mm Rangka Aluminium Lobby', category: '03. FACADE', unit: 'm2', calculationRule: '6 * 2.4', variables: [], ahspCode: '3.11.1.5', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.5 pintu kaca 6 mm rangka aluminium. Luas 6 pintu x 2,4 m2 (lobby podium).' },
        { id: 'c-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch (Riser)', category: '04. MEP', unit: 'm1', calculationRule: 'total_floors * 12 + 20', variables: ['total_floors'], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 12 m/lantai + 20 m riser utama.' },
        { id: 'c-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch (Riser)', category: '04. MEP', unit: 'm1', calculationRule: 'total_floors * 8 + 20', variables: ['total_floors'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 8 m/lantai + 20 m riser utama.' },
        { id: 'c-wp-dak', name: 'Waterproofing Membran Bakar Dak Atap Tower', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area', variables: ['typical_floor_area'], ahspCode: '3.4.1', unitPrice: 207102, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.1 waterproofing membran bakar. Luas = luas lantai tipikal (dak atap). Fallback = HSP kanonis.' },
        { id: 'c-roof-drain', name: 'Roof Drain Diameter 2 inch Atap Tower', category: '04. MEP', unit: 'buah', calculationRule: 'Math.ceil(typical_floor_area / 200)', variables: ['typical_floor_area'], ahspCode: '6.5.13.1', unitPrice: 98967, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.5.13.1 roof drain diameter 2 inch. Jumlah 1 per 200 m2 dak. Fallback = HSP kanonis.' },
        { id: 'c-mdp-lantai', name: 'Main Distribution Panel (MDP) per 6 Lantai', category: '04. MEP', unit: 'unit', calculationRule: 'Math.ceil(total_floors / 6)', variables: ['total_floors'], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Jumlah 1 per 6 lantai. Fallback = HSP kanonis.' },
        { id: 'c-panel-lift', name: 'Panel Kontrol Power Lift & Pompa', category: '04. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.11', unitPrice: 6286346, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.11 panel kontrol (pompa transfer/WTP/IPAL/power lift). Fallback = HSP kanonis.' },
        { id: 'c-lift', name: 'Pengadaan & Pemasangan Lift Penumpang 8 Pax (4 Unit)', category: '04. MEP', unit: 'unit', calculationRule: '4', variables: [], unitPrice: 420000000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: lift penumpang tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga arsip Rp420.000.000/unit. Jumlah 4 unit untuk tower 12 lantai.' },
        { id: 'c-genset', name: 'Genset Silent 400 kVA (Backup Esensial Tower)', category: '04. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '04. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Fallback = HSP kanonis.' },
        { id: 'c-fire', name: 'Instalasi Fire Alarm Smoke Detector Addressable', category: '04. MEP', unit: 'titik', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 70)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.4.1.18', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.18 detector addressable. Kepadatan 1 per 70 m2.' },
        { id: 'c-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '04. MEP', unit: 'unit', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 12)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-hydrant-pillar', name: 'Hydrant Pillar Luar Tower', category: '04. MEP', unit: 'unit', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 2000)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.6.2.3', unitPrice: 5071500, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.3 hydrant pillar. Jumlah 1 per 2.000 m2 GFA. Fallback = HSP kanonis.' },
        { id: 'c-ihb', name: 'Hydrant Box Indoor per Lantai', category: '04. MEP', unit: 'unit', calculationRule: 'total_floors', variables: ['total_floors'], ahspCode: '5.6.2.4', unitPrice: 1986000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.4 indoor hydrant box. Jumlah 1 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '04. MEP', unit: 'buah', calculationRule: 'total_floors * 4', variables: ['total_floors'], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai.' },
        { id: 'c-cctv', name: 'Instalasi CCTV Tower', category: '04. MEP', unit: 'titik', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 100)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-ac', name: 'AC Split Wall 12.000 BTUH per 2 Lantai', category: '04. MEP', unit: 'unit', calculationRule: 'total_floors * 6', variables: ['total_floors'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah 6 per lantai (ruang servis & koridor — tata udara utama tower memakai VRF, tidak ada kode kanonisnya). Fallback = HSP kanonis.' },
        { id: 'c-panel-ac', name: 'Panel Power AC per Lantai', category: '04. MEP', unit: 'unit', calculationRule: 'total_floors', variables: ['total_floors'], ahspCode: '5.1.2.19', unitPrice: 2246777, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.19 panel power AC (VRF/DX system). Fallback = HSP kanonis.' },
        { id: 'c-tandon', name: 'Roof Tank Fiberglass Kap. 4 m3', category: '04. MEP', unit: 'unit', calculationRule: '2', variables: [], ahspCode: '6.1.1.2', unitPrice: 14790990, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.2 roof tank fiberglass 4 m3. Jumlah 2 unit (tower + podium). Fallback = HSP kanonis.' },
        { id: 'c-pompa', name: 'Pompa Transfer 500 lpm', category: '04. MEP', unit: 'unit', calculationRule: '2', variables: [], ahspCode: '6.1.2.10', unitPrice: 6081806, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.10 pompa transfer 500 lpm. Jumlah 2 unit. Fallback = HSP kanonis.' },
        { id: 'c-jockey', name: 'Jockey Fire Pump Vertical Multi Stage 25 USGPM', category: '04. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.6.4.1', unitPrice: 11213812, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.4.1 jockey fire pump vertical multi stage 25 USGPM. Fallback = HSP kanonis.' },
        { id: 'c-petir', name: 'Penangkal Petir Eksternal Tower', category: '04. MEP', unit: 'buah', calculationRule: '1', variables: [], ahspCode: 'SMKK.0173', unitPrice: 3500000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0173 penangkal petir (1 titik puncak tower).' },
        { id: 'c-grounding', name: 'Grounding Rod 2 m (Sistem Pentanahan Tower)', category: '04. MEP', unit: 'buah', calculationRule: '4', variables: [], ahspCode: '5.2.21', unitPrice: 409376, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.2.21 grounding rod 2 m. Jumlah 4 titik (sudut tapak). Fallback = HSP kanonis.' },
        { id: 'c-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Tower', category: '03. FACADE', unit: 'm2', calculationRule: 'typical_floor_area * 0.3', variables: ['typical_floor_area'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas lantai tipikal.' },
        { id: 'c-sumur', name: 'Sumur Resapan Air Hujan Halaman Tower', category: '04. MEP', unit: 'buah', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 300)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2 GFA. Fallback = HSP kanonis.' },
        { id: 'c-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman Tower', category: '04. MEP', unit: 'buah', calculationRule: 'Math.ceil(typical_floor_area * total_floors / 300)', variables: ['typical_floor_area', 'total_floors'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2 GFA. Fallback = HSP kanonis.' },
        { id: 'c-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '03. FACADE', unit: 'm2', calculationRule: 'Math.sqrt(typical_floor_area) * 4 * 2.0', variables: ['typical_floor_area'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-curing', name: 'Perawatan Beton Tower (Penggenangan 4 Hari)', category: '02. SUPERSTRUCTURE', unit: 'm2', calculationRule: 'typical_floor_area * total_floors', variables: ['typical_floor_area', 'total_floors'], ahspCode: '2.2.1.9.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.9.1 perawatan beton penggenangan 4 hari. Luas = GFA.' }
      ],
      assumptions: ['Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-400 diturunkan — butuh validasi owner/QS.', 'Tulangan 120 kg/m3 beton; bekisting shearwall 6 m2/m3 core; kolom 0,9 / balok 1,1 m2 per m2 GFA; kolom/balok 0,15 m3/m2 GFA — koefisien tipikal, validasi QS.', 'Dinding diafragma basement tidak ada kode kanonisnya — item galian basement hanya pekerjaan galian (dinding penahan di luar lingkup).', 'Curtain wall memakai harga kanonis Rp1.857.641/m2 — JAUH di atas harga lama Rp165.000/m2 (kaca polos, bukan sistem unitized). Validasi owner/QS sebelum RAB final.', 'AC split hanya ruang servis & koridor (6/lantai); tata udara utama VRF tidak ada kode kanonisnya.', 'Lift 4 unit @ Rp420.000.000 (referensi arsip).'],
      exclusions: ['Lift penumpang — tidak ada kode kanonis; harga referensi arsip.', 'Dinding diafragma / dinding penahan tanah basement — tidak ada kode kanonis; di luar lingkup.', 'VRF sentral, BMS, dan furnitur unit di luar lingkup template ini.', 'Desain struktur & geoteknik final (daya dukung, settlement, gempa) oleh perencana — template ini memakai koefisien tipikal.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // G. HOTEL & HOSPITALITY
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-HOTEL-RESORT', {
      id: 'BLD-HOTEL-RESORT',
      name: 'Hotel Berbintang & Resort',
      category: 'HOTEL_HOSPITALITY',
      subcategory: 'Hospitality',
      description: 'Template estimasi pembangunan hotel standar bintang 3-4 dengan fasilitas kamar, lobby, restoran, meeting room, dan kolam renang.',
      badge: 'Bintang 3-4',
      icon: 'Hotel',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'num_rooms', key: 'num_rooms', label: 'Total Jumlah Kamar', type: 'NUMBER', required: true, defaultValue: 80, min: 10, max: 500, group: 'general' },
        { id: 'room_area_m2', key: 'room_area_m2', label: 'Luas Kamar Rata-Rata', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 28, min: 20, max: 60, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: false, defaultValue: 6, min: 2, max: 20, group: 'dimensions' },
        { id: 'lobby_area', key: 'lobby_area', label: 'Luas Lobby & Area Publik', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 450, min: 100, max: 2000, group: 'dimensions' },
        { id: 'pool_area', key: 'pool_area', label: 'Luas Kolam Renang', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 60, min: 20, max: 500, group: 'dimensions' }
      ],
      // G5 (2026-11-30): penulisan ulang penuh menutup anomali audit §4.3.
      // Template lama hanya 4 item; total PRO Rp5,94 M didominasi satu baris
      // "Struktur Beton Bertulang K-300" 940,8 m3 @ Rp4.850.000 (77% total)
      // dengan kode legacy A.4.1.1.4 yang tidak ada di kanonis. Volume 0,28
      // m3/m2 GFA TIDAK terbukti salah (rentang keluarga legacy 0,22–0,28;
      // rentang teknik s.d. 0,30) — dipertahankan — tetapi harga bundled
      // all-in Rp4,85 jt/m3 tak terverifikasi (±13% di atas dekomposisi
      // kanonis ≈ Rp4,25–4,35 jt/m3) dan template 4 item disajikan seolah
      // RAB hotel utuh. Kini diurai mengikuti pola G2: beton (beton saja)
      // + tulangan + bekisting sebagai item sendiri, semua kode kanonis,
      // dan template dilengkapi ke 33 item (median HOTEL_HOSPITALITY = 16).
      // PERHATIAN: seri kanonis 2.2.1.4.x berhenti di f\'c 21 MPa — spesifikasi
      // lama "K-300" diturunkan ke f\'c 21 MPa; butuh validasi owner/QS.
      components: [
        // ---- STANDARD: struktur + arsitektur inti ----
        { id: 'c-h-prep', name: 'Pembersihan Lahan & Pengukuran', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 1.15', variables: ['num_rooms', 'room_area_m2'], ahspCode: 'C.37', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Luas tapak asumsi 1,15 × GFA.' },
        { id: 'c-h-galian', name: 'Galian Tanah Pondasi (Tanah Biasa, Kedalaman ≤ 1 m)', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'num_rooms * room_area_m2 * 1.5 / num_floors * 0.5', variables: ['num_rooms', 'room_area_m2', 'num_floors'], ahspCode: '1.2.1.1.2', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Volume = tapak (GFA ÷ lantai) × 0,5 m dalam galian.' },
        { id: 'c-h-pondasi', name: 'Pondasi Beton f\'c 21 MPa (Footplate + Sloof)', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 0.10', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.4.6', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Volume asumsi 0,10 m3/m2 GFA (pola rumah G2).' },
        { id: 'c-h-beton', name: 'Beton f\'c 21 MPa Struktur Atas (Kolom, Balok, Plat — Beton Saja)', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 0.28', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.4.6', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: volume 0,28 m3/m2 GFA dipertahankan dari seed lama (tidak terbukti salah); spesifikasi lama "K-300" DITURUNKAN ke f\'c 21 MPa karena seri kanonis 2.2.1.4.x berhenti di f\'c 21 MPa — BUTUH VALIDASI owner/QS. Tulangan & bekisting dihitung pada item sendiri (bukan all-in).' },
        { id: 'c-h-tulangan', name: 'Penulangan BjTP ≥ 12 mm Struktur Atas', category: '01. STRUKTUR', unit: 'kg', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 0.28 * 120', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.1.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 120 kg/m3 beton (pola rumah G2).' },
        { id: 'c-h-bek-kolom', name: 'Bekisting Kolom (Kayu / Multipleks)', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 0.9', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 0,9 m2/m2 GFA (pola rumah G2).' },
        { id: 'c-h-bek-balok', name: 'Bekisting Balok (Kayu / Multipleks)', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 1.1', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 1,1 m2/m2 GFA (pola rumah G2).' },
        { id: 'c-h-bek-plat', name: 'Bekisting Pelat Lantai (Kayu / Multipleks)', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5', variables: ['num_rooms', 'room_area_m2'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 1,0 m2/m2 GFA (pola rumah G2).' },
        { id: 'c-h-dinding', name: 'Pasangan Dinding Bata Ringan t=10 cm', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 1.8', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.6.4.2', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 1,8 m2/m2 GFA (pola rumah G2).' },
        { id: 'c-h-plester', name: 'Plesteran Dinding (Semen + Pasir)', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 3.6', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.7.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 3,6 m2/m2 GFA = 2 sisi × 1,8 (pola rumah G2).' },
        { id: 'c-h-lantai', name: 'Lantai Granit 60×60 cm Kamar & Koridor', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.15', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.9.5.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60', priceNote: 'Luas = luas kamar × 1,15 (koridor/sirkulasi).' },
        { id: 'c-h-partisi', name: 'Partisi Gypsumboard 2 Muka Antar Kamar', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * 45', variables: ['num_rooms'], ahspCode: '3.6.6.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Luas 45 m2 per kamar dipertahankan dari seed lama.' },
        { id: 'c-h-rockwool', name: 'Isolasi Akustik Rockwool Dalam Partisi Antar Kamar', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * 45', variables: ['num_rooms'], ahspCode: '3.6.6.2', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Rockwool kini item sendiri (dulu lump di partisi seed lama).' },
        // ---- PROFESSIONAL: finishing + sanitair + MEP dasar ----
        { id: 'c-h-aci', name: 'Acian Dinding', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 3.6', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.7.8', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
        { id: 'c-h-cat', name: 'Pengecatan Dinding Interior (Cat Dinding)', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.5 * 3.6', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.8.10.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
        { id: 'c-h-plafon', name: 'Plafon Gypsum 9 mm Kamar & Koridor', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_rooms * room_area_m2 * 1.15', variables: ['num_rooms', 'room_area_m2'], ahspCode: '3.5.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
        { id: 'c-h-karpet', name: 'Karpet Koridor & Area Publik per Lantai', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'num_floors * 130', variables: ['num_floors'], ahspCode: '3.9.9.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Luas karpet asumsi 130 m2 per lantai (koridor + area publik).' },
        { id: 'c-h-kloset', name: 'Kloset Duduk/Monoblock per Kamar', category: '03. SANITAIR & PLAMBING', unit: 'buah', calculationRule: 'num_rooms', variables: ['num_rooms'], ahspCode: '3.18.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', materialCategory: 'SANITARY', defaultMaterialId: 'MAT-SAN-TOTO-CW420' },
        { id: 'c-h-wastafel', name: 'Wastafel per Kamar', category: '03. SANITAIR & PLAMBING', unit: 'buah', calculationRule: 'num_rooms', variables: ['num_rooms'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
        { id: 'c-h-shower', name: 'Shower Set per Kamar Mandi', category: '03. SANITAIR & PLAMBING', unit: 'buah', calculationRule: 'num_rooms', variables: ['num_rooms'], ahspCode: '3.18.6.9', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
        { id: 'c-h-keramik-km', name: 'Keramik Dinding Kamar Mandi 10×20 cm', category: '03. SANITAIR & PLAMBING', unit: 'm2', calculationRule: 'num_rooms * 11', variables: ['num_rooms'], ahspCode: '3.10.1.3', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi 11 m2 per KM (dinding basah ±2,4 m tinggi).' },
        { id: 'c-h-lampu', name: 'Titik Instalasi Lampu Kamar & Koridor', category: '04. MEKANIKAL & ELEKTRIKAL', unit: 'titik', calculationRule: 'num_rooms * 4', variables: ['num_rooms'], ahspCode: '5.3.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Kepadatan 4 titik per kamar (lampu kamar + KM + koridor proporsional).' },
        { id: 'c-h-socket', name: 'Stop Kontak per Kamar', category: '04. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: 'num_rooms * 4', variables: ['num_rooms'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Kepadatan 4 stop kontak per kamar.' },
        { id: 'c-h-pipa', name: 'Pipa Air Bersih PVC AW 3/4" + Isolasi per Kamar', category: '03. SANITAIR & PLAMBING', unit: 'm1', calculationRule: 'num_rooms * 12', variables: ['num_rooms'], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Panjang asumsi 12 m per kamar (riser + distribusi, pola rumah G2).' },
        { id: 'c-h-rooftank', name: 'Tangki Atap Fiberglass Kap. 4 m³', category: '03. SANITAIR & PLAMBING', unit: 'unit', calculationRule: 'Math.ceil(num_rooms / 40)', variables: ['num_rooms'], ahspCode: '6.1.1.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: '1 tangki 4 m³ per 40 kamar.' },
        // ---- COMPREHENSIVE: aksen premium + spesialisasi ----
        { id: 'c-h-ac', name: 'AC Split Wall 12.000 BTUH per Kamar', category: '04. MEKANIKAL & ELEKTRIKAL', unit: 'unit', calculationRule: 'num_rooms', variables: ['num_rooms'], ahspCode: '5.5.1.5', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED' },
        { id: 'c-h-marmer', name: 'Lantai Marmer Lobby 100×100 cm', category: '02. ARSITEKTUR KAMAR', unit: 'm2', calculationRule: 'lobby_area', variables: ['lobby_area'], ahspCode: '3.9.9.1', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED', priceNote: 'Marmer lobby adalah aksen sub-area distinct, BUKAN pengganti granit kamar.' },
        { id: 'c-h-grease', name: 'Grease Trap 30 L Dapur Restoran', category: '03. SANITAIR & PLAMBING', unit: 'unit', calculationRule: '2', variables: [], ahspCode: '6.2.3.2', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED', priceNote: '2 unit grease trap portable 30 L untuk dapur restoran.' },
        // Kolam renang sebagai item sendiri — diurai mengikuti pola
        // katalog-180 SPT-SWIMMING-POOL (pola yang sama dengan villa G2).
        { id: 'c-h-pool-struktur', name: 'Beton Kedap Air Struktur Kolam (Aditif Integral)', category: '05. FASILITAS', unit: 'm3', calculationRule: 'pool_area * 0.24', variables: ['pool_area'], ahspCode: '2.2.1.5.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Volume asumsi 0,24 m3 per m2 luas kolam (dinding + lantai, pola katalog-180).' },
        { id: 'c-h-pool-besi', name: 'Penulangan Struktur Kolam BjTP ≥ 12 mm', category: '05. FASILITAS', unit: 'kg', calculationRule: 'pool_area * 0.24 * 96', variables: ['pool_area'], ahspCode: '2.2.1.1.4', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Koefisien 96 kg/m3 beton kolam (pola katalog-180).' },
        { id: 'c-h-pool-wp', name: 'Waterproofing Coating Kolam (Kristalin)', category: '05. FASILITAS', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.4.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi 1,8 × luas kolam (lantai + dinding, kedalaman ±1,5 m).' },
        { id: 'c-h-pool-finish', name: 'Finishing Keramik Kolam Renang 20x20 cm', category: '05. FASILITAS', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.9.7.3', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Mosaik tidak ada di katalog kanonis — dipadankan ke keramik artistik 20x20 (3.9.7.3).' },
        { id: 'c-h-pool-filter', name: 'Sand Filter Kolam Renang Kap. 14 m3/hari', category: '05. FASILITAS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.3.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED' }
      ],
      assumptions: [...HOTEL_TEMPLATE_ASSUMPTIONS],
      exclusions: [...HOTEL_TEMPLATE_EXCLUSIONS, 'Pompa sirkulasi kolam: tidak ada padanan kanonis yang cocok lingkupnya — belum termasuk (hanya sand filter).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // H. KESEHATAN
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-HEALTH-HOSPITAL', {
      id: 'BLD-HEALTH-HOSPITAL',
      name: 'Rumah Sakit & Fasilitas Kesehatan',
      category: 'KESEHATAN',
      subcategory: 'Fasilitas Medis',
      description: 'Template estimasi gedung rumah sakit / klinik rawat inap dengan ruang IGD, poliklinik, rawat inap, farmasi, dan standar sanitasi medis.',
      badge: 'Standar Kemenkes',
      icon: 'HeartPulse',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'num_beds', key: 'num_beds', label: 'Kapasitas Tempat Tidur (Bed)', type: 'NUMBER', required: true, defaultValue: 50, min: 10, max: 500, group: 'general' },
        { id: 'building_area', key: 'building_area', label: 'Estimasi Luas Bangunan Total', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 1800, min: 200, max: 20000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 3, min: 1, max: 10, group: 'general' }
      ],
      components: [
        { id: 'c-hs-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Rumah Sakit', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'building_area / num_floors * 1.3', variables: ['building_area', 'num_floors'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas tapak x 1,3. Item baru.' },
        { id: 'c-hs-bowplank', name: 'Pengukuran & Bouwplank Rumah Sakit', category: '01. STRUKTUR BAWAH', unit: 'm1', calculationRule: 'Math.sqrt(building_area / num_floors) * 4', variables: ['building_area', 'num_floors'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 bouwplank. Panjang = keliling tapak (asumsi tapak bujur sangkar). Item baru. Fallback = HSP kanonis.' },
        { id: 'c-hs-galian', name: 'Galian Tanah Pondasi Rumah Sakit', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'building_area / num_floors * 0.45', variables: ['building_area', 'num_floors'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-hs-aanstamp', name: 'Aanstamping Pondasi Batu Belah Rumah Sakit', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'building_area / num_floors * 0.15', variables: ['building_area', 'num_floors'], ahspCode: '2.2.2.1.1', unitPrice: 657585, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.2.1.1 aanstamping. Volume asumsi 0,15 m3 per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-hs-lanker', name: 'Lantai Kerja Beton f\'c 7,5 MPa Pondasi Rumah Sakit', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'building_area / num_floors * 0.1', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Tebal lantai kerja asumsi 10 cm. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-hs-pondasi', name: 'Pondasi Footplate Beton f\'c 21 MPa', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama K-300 diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-hs-tul-pond', name: 'Penulangan Pondasi BjTP < 12 mm', category: '01. STRUKTUR BAWAH', unit: 'kg', calculationRule: 'building_area * 0.08 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-hs-bek-pond', name: 'Bekisting Pondasi Footplate', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pondasi). Koefisien 0,08 m2 per m2 luas total — asumsi tipikal, validasi QS.' },
        { id: 'c-hs-struktur', name: 'Struktur Beton Kolom Balok f\'c 20 MPa Tahan Gempa', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'building_area * 0.25', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Rasio lama 0,25 dipertahankan. Spesifikasi lama K-300 diturunkan ke f\'c 20 — validasi owner/QS. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-hs-tul-str', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '02. STRUKTUR UTAMA', unit: 'kg', calculationRule: 'building_area * 0.25 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-hs-bek-kolom', name: 'Bekisting Kolom Rumah Sakit', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-hs-bek-balok', name: 'Bekisting Balok Rumah Sakit', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-hs-plat', name: 'Pelat Lantai Beton f\'c 21 MPa (Antar Lantai)', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'building_area * ((num_floors - 1) / num_floors) * 0.12', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Tebal pelat 12 cm; luas = luas lantai antar (di luar lantai dasar). Fallback = HSP kanonis.' },
        { id: 'c-hs-bek-plat', name: 'Bekisting Pelat Lantai', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'building_area * ((num_floors - 1) / num_floors)', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai antar.' },
        { id: 'c-hs-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'num_floors * 2.5', variables: ['num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-hs-dinding', name: 'Dinding Bata Ringan t=10 cm Rumah Sakit', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 1.8', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Rasio lama 1,8 dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-hs-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru.' },
        { id: 'c-hs-lantai', name: 'Lantai Homogeneous Tile 60x60 cm Ruang Rawat & Koridor', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.75', variables: ['building_area'], ahspCode: '3.9.4.2', unitPrice: 288348, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 60x60 cm. PERUBAHAN SPESIFIKASI: vinyl antibakteri seamless tidak ada padanan kanonisnya (3.9.9.7 hanya vinyl tile biasa) — homogeneous tile adalah finish medis kanonis terdekat; validasi owner. Fallback = HSP kanonis.' },
        { id: 'c-hs-kloset', name: 'Kloset Duduk Monoblok Toilet Rumah Sakit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(num_beds / 2)', variables: ['num_beds'], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 1 per 2 tempat tidur. Fallback = HSP kanonis.' },
        { id: 'c-hs-lampu', name: 'Instalasi Titik Lampu Rumah Sakit', category: '05. SANITAIR & MEP', unit: 'titik', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,2 titik/m2.' },
        { id: 'c-hs-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. SANITAIR & MEP', unit: 'm1', calculationRule: 'num_beds * 8', variables: ['num_beds'], ahspCode: '5.5.4.12', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 8 m per tempat tidur.' },
        { id: 'c-hs-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-hs-plafon', name: 'Plafon Gypsum 9 mm Ruang Rawat & Koridor', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '3.5.2.1', unitPrice: 51980, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Fallback = HSP kanonis.' },
        { id: 'c-hs-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Catatan: cat antibakteri khusus medis tidak ada padanan kanonisnya. Fallback = HSP kanonis.' },
        { id: 'c-hs-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.6', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Fallback = HSP kanonis.' },
        { id: 'c-hs-keramik-dinding', name: 'Dinding Keramik Toilet & Ruang Basah 20x20 cm', category: '04. FINISHING', unit: 'm2', calculationRule: 'num_beds * 7', variables: ['num_beds'], ahspCode: '3.10.1.4', unitPrice: 202479, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 7 m2 per tempat tidur. Fallback = HSP kanonis.' },
        { id: 'c-hs-wastafel', name: 'Wastafel Cuci Tangan per 2 Tempat Tidur', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(num_beds / 2)', variables: ['num_beds'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 1 per 2 tempat tidur.' },
        { id: 'c-hs-shower', name: 'Shower Set Kamar Mandi Pasien', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(num_beds / 4)', variables: ['num_beds'], ahspCode: '3.18.6.9', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.9 shower set. Jumlah 1 per 4 tempat tidur.' },
        { id: 'c-hs-floordrain', name: 'Floor Drain Stainless Toilet & Ruang Basah', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(num_beds / 2)', variables: ['num_beds'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 1 per 2 tempat tidur.' },
        { id: 'c-hs-kran', name: 'Kran Air 1/2 inch / 3/4 inch', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'num_beds', variables: ['num_beds'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 1 per tempat tidur.' },
        { id: 'c-hs-sink', name: 'Bak Cuci Piring Stainless Dapur Rumah Sakit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: '4', variables: [], ahspCode: '3.18.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.2.1 bak cuci piring stainless. Jumlah 4 buah (dapur RS).' },
        { id: 'c-hs-stopkontak', name: 'Instalasi Stop Kontak Rumah Sakit', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 6)', variables: ['building_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2.' },
        { id: 'c-hs-kusen', name: 'Kusen Aluminium Bukaan Rumah Sakit', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'building_area * 0.1', variables: ['building_area'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,1 m per m2 luas total.' },
        { id: 'c-hs-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 5% luas total.' },
        { id: 'c-hs-pintu', name: 'Pintu uPVC Lebar 80 cm Ruang Rawat', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'num_beds * 1.6', variables: ['num_beds'], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 1,6 m2 per tempat tidur (pola G5).' },
        { id: 'c-hs-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. SANITAIR & MEP', unit: 'm1', calculationRule: 'num_beds * 6', variables: ['num_beds'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 6 m per tempat tidur.' },
        { id: 'c-hs-pipa-vent', name: 'Instalasi Pipa Ventilasi PVC D 2 inch', category: '05. SANITAIR & MEP', unit: 'm1', calculationRule: 'num_beds * 4', variables: ['num_beds'], ahspCode: '6.4.1.19', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.19 pipa PVC D DN 2 inch (50 mm). Panjang asumsi 4 m per tempat tidur.' },
        { id: 'c-hs-tandon', name: 'Roof Tank Fiberglass Kap. 4 m3', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: 'Math.ceil(num_beds / 40)', variables: ['num_beds'], ahspCode: '6.1.1.2', unitPrice: 14790990, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.2 roof tank fiberglass 4 m3. Jumlah 1 per 40 tempat tidur (pola G5 hotel). Fallback = HSP kanonis.' },
        { id: 'c-hs-pompa', name: 'Pompa Transfer 500 lpm', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.10', unitPrice: 6081806, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.10 pompa transfer 500 lpm. Fallback = HSP kanonis.' },
        { id: 'c-hs-wp-km', name: 'Waterproofing Semen Base Kamar Mandi & Dak', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors', variables: ['building_area', 'num_floors'], ahspCode: '3.4.3', unitPrice: 143429, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.3 waterproofing semen base. Luas asumsi = luas tapak (KM + dak atap). Fallback = HSP kanonis.' },
        { id: 'c-hs-exhaust', name: 'Titik Kabel Power Exhaust Fan', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 100 m2. Fallback = HSP kanonis.' },
        { id: 'c-hs-wp-dak', name: 'Waterproofing Membran Bakar Dak Atap', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area / num_floors', variables: ['building_area', 'num_floors'], ahspCode: '3.4.1', unitPrice: 207102, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.1 waterproofing membran bakar. Luas = luas tapak (dak atap). Fallback = HSP kanonis.' },
        { id: 'c-hs-ac', name: 'AC Split Wall 12.000 BTUH Ruang Rawat', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(building_area / 30)', variables: ['building_area'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah asumsi 1 per 30 m2. Fallback = HSP kanonis.' },
        { id: 'c-hs-lift', name: 'Pengadaan & Pemasangan Lift Penumpang 8 Pax (Brankar)', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '2', variables: [], unitPrice: 420000000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: Lift penumpang/brankar tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga arsip Rp420.000.000/unit. Jumlah 2 unit.' },
        { id: 'c-hs-genset', name: 'Genset Silent 400 kVA (Backup Esensial RS)', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-hs-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-hs-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Fallback = HSP kanonis.' },
        { id: 'c-hs-fire', name: 'Instalasi Fire Alarm Smoke Detector Addressable', category: '06. MEP KHUSUS', unit: 'titik', calculationRule: 'Math.ceil(building_area / 70)', variables: ['building_area'], ahspCode: '5.4.1.18', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.18 detector addressable. Kepadatan 1 per 70 m2.' },
        { id: 'c-hs-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(building_area / 12)', variables: ['building_area'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-hs-hydrant-pillar', name: 'Hydrant Pillar Luar Rumah Sakit', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(building_area / 2000)', variables: ['building_area'], ahspCode: '5.6.2.3', unitPrice: 5071500, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.3 hydrant pillar. Jumlah 1 per 2.000 m2 luas total. Fallback = HSP kanonis.' },
        { id: 'c-hs-ihb', name: 'Hydrant Box Indoor per Lantai', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'num_floors', variables: ['num_floors'], ahspCode: '5.6.2.4', unitPrice: 1986000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.4 indoor hydrant box. Jumlah 1 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-hs-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '06. MEP KHUSUS', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai.' },
        { id: 'c-hs-cctv', name: 'Instalasi CCTV Rumah Sakit', category: '06. MEP KHUSUS', unit: 'titik', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-hs-marmer', name: 'Lantai Marmer 100x100 Lobby & Lift Hall (Aksen)', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors * 0.15', variables: ['building_area', 'num_floors'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen lobby 15% luas tapak (bukan pengganti homogeneous tile). Fallback = HSP kanonis.' },
        { id: 'c-hs-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Rumah Sakit', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors * 0.3', variables: ['building_area', 'num_floors'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-hs-sumur', name: 'Sumur Resapan Air Hujan Halaman Rumah Sakit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-hs-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman RS', category: '06. MEP KHUSUS', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-hs-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'Math.sqrt(building_area / num_floors) * 4 * 2.0', variables: ['building_area', 'num_floors'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-hs-grease', name: 'Grease Trap Portable Stainless Dapur RS 30 Liter', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: '2', variables: [], ahspCode: '6.2.3.2', unitPrice: 1796366, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.2.3.2 grease trap portable stainless kap. 30 Liter. Jumlah 2 unit (dapur RS). Fallback = HSP kanonis.' }
      ],
      assumptions: ["Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300 diturunkan — butuh validasi owner/QS.", 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai; tangga 2,5 m3/lantai — koefisien tipikal G2, validasi QS.', 'Lantai vinyl antibakteri seamless DIGANTI homogeneous tile 60x60 (finish medis kanonis terdekat) — validasi owner.', 'Kloset 1 per 2 tempat tidur; wastafel 1 per 2; shower 1 per 4; pipa bersih 8 m dan pipa kotor 6 m per tempat tidur.', 'Roof tank 1 per 40 tempat tidur (pola G5 hotel); sprinkler 1 per 12 m2; detector 1 per 70 m2; CCTV 1 per 100 m2.', 'Marmer hanya aksen lobby 15% luas tapak.'],
      exclusions: ['Lift penumpang/brankar — tidak ada kode kanonis; harga referensi arsip Rp420.000.000/unit.', 'Gas medis (oksigen sentral, vacuum, N2O) — tidak ada kode kanonis; di luar lingkup template ini.', 'IPAL / STP rumah sakit — tidak ada padanan kanonis; di luar lingkup (lihat UTIL-STP-BUILDING).', 'Perabot medis (ranjang, meja operasi, lemari obat) dan cat antibakteri khusus di luar lingkup template ini.', 'Desain struktur tahan gempa final oleh perencana — template ini memakai koefisien tipikal.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // I. PENDIDIKAN
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-EDU-SCHOOL', {
      id: 'BLD-EDU-SCHOOL',
      name: 'Gedung Sekolah & Fasilitas Pendidikan',
      category: 'PENDIDIKAN',
      subcategory: 'Pendidikan',
      description: 'Template estimasi pembangunan gedung sekolah / ruang kelas belajar bertingkat dengan selasar koridor, toilet siswa, dan atap baja ringan.',
      badge: 'Fasilitas Pendidikan',
      icon: 'GraduationCap',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'num_classrooms', key: 'num_classrooms', label: 'Jumlah Ruang Kelas', type: 'NUMBER', required: true, defaultValue: 6, min: 2, max: 40, group: 'general' },
        { id: 'classroom_area', key: 'classroom_area', label: 'Luas per Ruang Kelas', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 63, min: 40, max: 100, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 2, min: 1, max: 4, group: 'general' }
      ],
      components: [
        { id: 'c-ed-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Sekolah', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 1.3', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas tapak x 1,3. Item baru.' },
        { id: 'c-ed-bowplank', name: 'Pengukuran & Bouwplank Gedung Sekolah', category: '01. STRUKTUR', unit: 'm1', calculationRule: 'Math.sqrt(num_classrooms * classroom_area * 1.35 / num_floors) * 4', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 bouwplank. Panjang = keliling tapak (asumsi tapak bujur sangkar). Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ed-galian', name: 'Galian Tanah Pondasi Sekolah', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.45', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ed-aanstamp', name: 'Aanstamping Pondasi Batu Belah Sekolah', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.15', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '2.2.2.1.1', unitPrice: 657585, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.2.1.1 aanstamping. Volume asumsi 0,15 m3 per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ed-lanker', name: 'Lantai Kerja Beton f\'c 7,5 MPa Pondasi Sekolah', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.1', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Tebal lantai kerja asumsi 10 cm. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ed-pondasi', name: 'Pondasi Footplate Beton f\'c 21 MPa', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.08', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-ed-tul-pond', name: 'Penulangan Pondasi BjTP < 12 mm', category: '01. STRUKTUR', unit: 'kg', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.08 * 120', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-ed-bek-pond', name: 'Bekisting Pondasi Footplate', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.08', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pondasi). Koefisien 0,08 m2 per m2 luas total — asumsi tipikal, validasi QS.' },
        { id: 'c-ed-struktur', name: 'Struktur Beton Kolom & Balok Gedung Sekolah f\'c 20 MPa', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.16', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Rasio lama 0,16 dipertahankan. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-ed-tul-str', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '01. STRUKTUR', unit: 'kg', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.16 * 120', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-ed-bek-kolom', name: 'Bekisting Kolom Sekolah', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.9', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-ed-bek-balok', name: 'Bekisting Balok Sekolah', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 1.1', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-ed-plat', name: 'Pelat Lantai Beton f\'c 21 MPa (Antar Lantai)', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_classrooms * classroom_area * 1.35 * ((num_floors - 1) / num_floors) * 0.12', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Tebal pelat 12 cm; luas = luas lantai antar (di luar lantai dasar). Fallback = HSP kanonis.' },
        { id: 'c-ed-bek-plat', name: 'Bekisting Pelat Lantai', category: '01. STRUKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * ((num_floors - 1) / num_floors)', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai antar.' },
        { id: 'c-ed-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '01. STRUKTUR', unit: 'm3', calculationRule: 'num_floors * 2.5', variables: ['num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-ed-dinding', name: 'Dinding Bata Ringan t=10 cm Sekolah', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * 75', variables: ['num_classrooms'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas lama 75 m2 per ruang kelas dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-ed-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 2.0', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru — template lama menggabungkan plester+aci ke harga dinding.' },
        { id: 'c-ed-lantai', name: 'Lantai Keramik Homogeneous Tile 40x40 cm Ruang Kelas', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.9.4.2', unitPrice: 215000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 40x40 cm. Harga lama Rp215.000 dipertahankan sebagai fallback (HSP 288.348).' },
        { id: 'c-ed-rangka-atap', name: 'Rangka Atap Baja Ringan Pelana C75', category: '03. ATAP', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.25', variables: ['num_classrooms', 'classroom_area'], ahspCode: '2.1.1.1', unitPrice: 187281, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.1.1.1 rangka atap baja ringan pelana C75. Dipecah dari item atap lump lama (rangka + penutup Rp195.000). Fallback = HSP kanonis.' },
        { id: 'c-ed-penutup-atap', name: 'Atap Metal Lembaran Zincalume 0,40 mm', category: '03. ATAP', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.25', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.1.3.8', unitPrice: 135600, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.1.3.8 atap metal menerus tebal 0,4 mm (padanan spandek/zincalume 0,35-0,40 mm — spesifikasi ditulis 0,40 mm agar cocok). Dipecah dari item atap lump lama. Fallback = HSP kanonis.' },
        { id: 'c-ed-kloset-jongkok', name: 'Kloset Jongkok Toilet Siswa', category: '04. SANITAIR', unit: 'buah', calculationRule: 'num_classrooms', variables: ['num_classrooms'], ahspCode: '3.18.3.2', unitPrice: 428142, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.2 kloset jongkok — PARTIAL 5/6 (terhitung readiness; harga fallback = HSP 428.142). Jumlah 1 per ruang kelas.' },
        { id: 'c-ed-kloset-duduk', name: 'Kloset Duduk Monoblok Toilet Guru', category: '04. SANITAIR', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 2 buah (toilet guru). Fallback = HSP kanonis.' },
        { id: 'c-ed-lampu', name: 'Instalasi Titik Lampu Sekolah', category: '04. SANITAIR', unit: 'titik', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.15', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,15 titik/m2.' },
        { id: 'c-ed-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '04. SANITAIR', unit: 'm1', calculationRule: 'num_classrooms * 8', variables: ['num_classrooms'], ahspCode: '5.5.4.12', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 8 m per ruang kelas.' },
        { id: 'c-ed-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 2.0', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ed-plafon', name: 'Plafon Gypsum 9 mm Ruang Kelas', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.9', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.5.2.1', unitPrice: 51980, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Fallback = HSP kanonis.' },
        { id: 'c-ed-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 2.0', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Fallback = HSP kanonis.' },
        { id: 'c-ed-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.6', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Fallback = HSP kanonis.' },
        { id: 'c-ed-keramik-dinding', name: 'Dinding Keramik Toilet 20x20 cm', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * 7', variables: ['num_classrooms'], ahspCode: '3.10.1.4', unitPrice: 202479, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 7 m2 per ruang kelas. Fallback = HSP kanonis.' },
        { id: 'c-ed-wastafel', name: 'Wastafel Cuci Tangan per Ruang Kelas', category: '04. SANITAIR', unit: 'buah', calculationRule: 'num_classrooms', variables: ['num_classrooms'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 1 per ruang kelas.' },
        { id: 'c-ed-floordrain', name: 'Floor Drain Stainless Toilet Sekolah', category: '04. SANITAIR', unit: 'buah', calculationRule: 'num_classrooms', variables: ['num_classrooms'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 1 per ruang kelas.' },
        { id: 'c-ed-kran', name: 'Kran Air 1/2 inch / 3/4 inch', category: '04. SANITAIR', unit: 'buah', calculationRule: 'num_classrooms * 2', variables: ['num_classrooms'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 2 per ruang kelas.' },
        { id: 'c-ed-sink', name: 'Bak Cuci Piring Stainless Kantin Sekolah', category: '04. SANITAIR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '3.18.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.2.1 bak cuci piring stainless. Jumlah 1 buah (kantin).' },
        { id: 'c-ed-stopkontak', name: 'Instalasi Stop Kontak Sekolah', category: '04. SANITAIR', unit: 'unit', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 6)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2.' },
        { id: 'c-ed-kusen', name: 'Kusen Aluminium Bukaan Sekolah', category: '02. ARSITEKTUR', unit: 'm1', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.1', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,1 m per m2 luas total.' },
        { id: 'c-ed-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 * 0.05', variables: ['num_classrooms', 'classroom_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 5% luas total.' },
        { id: 'c-ed-pintu', name: 'Pintu uPVC Lebar 80 cm Toilet Sekolah', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: '4 * 1.6', variables: [], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 4 daun x 1,6 m2/daun (pola G5).' },
        { id: 'c-ed-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '04. SANITAIR', unit: 'm1', calculationRule: 'num_classrooms * 6', variables: ['num_classrooms'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 6 m per ruang kelas.' },
        { id: 'c-ed-pipa-vent', name: 'Instalasi Pipa Ventilasi PVC D 2 inch', category: '04. SANITAIR', unit: 'm1', calculationRule: 'num_classrooms * 4', variables: ['num_classrooms'], ahspCode: '6.4.1.19', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.19 pipa PVC D DN 2 inch (50 mm). Panjang asumsi 4 m per ruang kelas.' },
        { id: 'c-ed-talang', name: 'Talang Datar / Jurai Atap Seng', category: '03. ATAP', unit: 'm1', calculationRule: 'Math.sqrt(num_classrooms * classroom_area * 1.35 / num_floors) * 4', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '3.3.1', unitPrice: 313296, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.3.1 talang datar/jurai seng. Panjang asumsi keliling tapak. Fallback = HSP kanonis.' },
        { id: 'c-ed-fan', name: 'Ceiling Fan 50 CFM per Ruang Kelas', category: '04. SANITAIR', unit: 'unit', calculationRule: 'num_classrooms * 2', variables: ['num_classrooms'], ahspCode: '5.5.2.1', unitPrice: 1196195, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.1 ceiling fan 50 CFM. Jumlah 2 per ruang kelas. Fallback = HSP kanonis.' },
        { id: 'c-ed-tandon', name: 'Tangki Toren Air 0,7 m3', category: '04. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.7', unitPrice: 1288045, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.7 tangki toren 0,7 m3. Fallback = HSP kanonis.' },
        { id: 'c-ed-pompa', name: 'Pompa Transfer 150 lpm', category: '04. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.1', unitPrice: 1433426, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.1 pompa transfer 150 lpm. Fallback = HSP kanonis.' },
        { id: 'c-ed-wp-km', name: 'Waterproofing Semen Base Kamar Mandi & Dak', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.1', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '3.4.3', unitPrice: 143429, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.3 waterproofing semen base. Luas asumsi 10% luas tapak (KM + dak). Fallback = HSP kanonis.' },
        { id: 'c-ed-ac', name: 'AC Split Wall 12.000 BTUH per Ruang Kelas', category: '05. MEP', unit: 'unit', calculationRule: 'num_classrooms', variables: ['num_classrooms'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah 1 per ruang kelas. Fallback = HSP kanonis.' },
        { id: 'c-ed-cctv', name: 'Instalasi CCTV Sekolah', category: '05. MEP', unit: 'titik', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 100)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-ed-fire', name: 'Smoke Detector Konvensional Sekolah', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 70)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.4.1.10', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Kepadatan 1 per 70 m2.' },
        { id: 'c-ed-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai.' },
        { id: 'c-ed-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-ed-sound', name: 'System Controller (Mixer Pre Amp-Equalizer) Aula', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.4.3.6', unitPrice: 438042, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.3.6 system controller (mixer pre amp-equalizer). Fallback = HSP kanonis.' },
        { id: 'c-ed-keramik-art', name: 'Lantai Keramik Artistik 20x20 cm Lobby (Aksen)', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.1', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '3.9.7.3', unitPrice: 240417, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.7.3 keramik artistik 20x20 cm. Aksen lobby 10% luas tapak (bukan pengganti homogeneous tile). Fallback = HSP kanonis.' },
        { id: 'c-ed-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Sekolah', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'num_classrooms * classroom_area * 1.35 / num_floors * 0.3', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-ed-sumur', name: 'Sumur Resapan Air Hujan Halaman Sekolah', category: '04. SANITAIR', unit: 'buah', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 300)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-ed-lampu-taman', name: 'Lampu Luar / Taman Kabel NYM Halaman Sekolah', category: '05. MEP', unit: 'titik', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 300)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-ed-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '02. ARSITEKTUR', unit: 'm2', calculationRule: 'Math.sqrt(num_classrooms * classroom_area * 1.35 / num_floors) * 4 * 2.0', variables: ['num_classrooms', 'classroom_area', 'num_floors'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-ed-papan-nama', name: 'Papan Nama Proyek Sekolah', category: '02. ARSITEKTUR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek. Fallback = HSP kanonis.' },
        { id: 'c-ed-wifi', name: 'Wifi Access Point (Wifi 6 Radius 50 m)', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(num_classrooms * classroom_area * 1.35 / 150)', variables: ['num_classrooms', 'classroom_area'], ahspCode: '5.4.5.10', unitPrice: 1748483, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.5.10 wifi access point. Jumlah asumsi 1 per 150 m2. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Luas total = jumlah kelas x luas kelas x 1,35 (sirkulasi 35%); gedung 2 lantai (parameter num_floors baru, default 2).', "Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21) — butuh validasi owner/QS.", 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai; tangga 2,5 m3/lantai — koefisien tipikal G2, validasi QS.', 'Atap dipecah: rangka baja ringan pelana C75 + penutup metal 0,40 mm (spesifikasi lama spandek 0,35 mm ditulis 0,40 mm agar cocok kode kanonis).', 'Kloset jongkok 1 per ruang kelas (PARTIAL — fallback = HSP); kloset duduk 2 buah toilet guru.', 'Ceiling fan 2 per ruang kelas; AC split 1 per ruang kelas (tier COMPREHENSIVE).'],
      exclusions: ['Papan tulis, meja, kursi, dan furnitur kelas — tidak ada kode kanonis; di luar lingkup template ini.', 'Laboratorium sains/komputer (meja lab, instalasi gas lab) di luar lingkup template ini.', 'Lapangan olahraga dan pagar lapangan di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // J. INDUSTRI
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-IND-WAREHOUSE', {
      id: 'BLD-IND-WAREHOUSE',
      name: 'Gudang Rangka Baja WF & Pabrik',
      category: 'INDUSTRI',
      subcategory: 'Gudang & Logistik',
      description: 'Template estimasi pembangunan gedung gudang logistik / pabrik struktur baja WF bentang lebar (clear span) dan lantai floor hardener.',
      badge: 'Baja WF',
      icon: 'Factory',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'warehouse_area', key: 'warehouse_area', label: 'Luas Lantai Gudang', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 1200, min: 100, max: 50000, group: 'dimensions' },
        { id: 'clear_height', key: 'clear_height', label: 'Tinggi Bebas Kolom (Clear Height)', type: 'NUMBER', unit: 'm', required: true, defaultValue: 7.0, min: 4.0, max: 15.0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-wh-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Gudang', category: '01. SUBSTRUCTURE', unit: 'm2', calculationRule: 'warehouse_area * 1.3', variables: ['warehouse_area'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas gudang x 1,3. Item baru.' },
        { id: 'c-wh-galian', name: 'Galian Tanah Pondasi Gudang', category: '01. SUBSTRUCTURE', unit: 'm3', calculationRule: 'warehouse_area * 0.45', variables: ['warehouse_area'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-wh-pedestal', name: 'Pondasi Telapak & Kolom Pedestal Beton f\'c 21 MPa', category: '01. SUBSTRUCTURE', unit: 'm3', calculationRule: 'warehouse_area * 0.04', variables: ['warehouse_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Rasio lama 0,04 dipertahankan. Spesifikasi lama K-300 diturunkan ke f\'c 21 — validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-wh-tul-ped', name: 'Penulangan Pedestal BjTP < 12 mm', category: '01. SUBSTRUCTURE', unit: 'kg', calculationRule: 'warehouse_area * 0.04 * 120', variables: ['warehouse_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-wh-bek-ped', name: 'Bekisting Pedestal', category: '01. SUBSTRUCTURE', unit: 'm2', calculationRule: 'warehouse_area * 0.04', variables: ['warehouse_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pedestal). Koefisien 0,04 m2 per m2 luas gudang — asumsi tipikal, validasi QS.' },
        { id: 'c-wh-wf', name: 'Fabrikasi & Ereksi Struktur Rangka Baja Profil WF 200/250/300', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'warehouse_area * 26.5', variables: ['warehouse_area'], ahspCode: '2.3.1.1', unitPrice: 34049, detailLevel: 'STANDARD', materialCategory: 'BAJA_WF', defaultMaterialId: 'MAT-BAJ-WF-GG', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.1 pabrikasi & ereksi baja profil — PARTIAL 6/7 (terhitung readiness; harga fallback = HSP 34.049). Rasio lama 26,5 kg/m2 dipertahankan; link material MAT-BAJ-WF-GG dipertahankan (preseden G7 HALL).' },
        { id: 'c-wh-murbaut', name: 'Mur & Baut Struktur Baja WF', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'warehouse_area * 26.5 * 0.05', variables: ['warehouse_area'], ahspCode: '2.3.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.3 mur & baut. Koefisien 5% berat baja profil — asumsi tipikal, validasi QS.' },
        { id: 'c-wh-pelat', name: 'Baja Pelat Base Plate & Sambungan WF', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'warehouse_area * 2', variables: ['warehouse_area'], ahspCode: '2.3.1.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.4 baja pelat. Koefisien 2 kg/m2 (base plate + pelat sambungan) — asumsi tipikal, validasi QS.' },
        { id: 'c-wh-cat-baja', name: 'Pengecatan Baja Meni Besi Struktur WF', category: '02. STRUKTUR BAJA', unit: 'm2', calculationRule: 'warehouse_area * 0.5', variables: ['warehouse_area'], ahspCode: '3.8.16', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.16 cat baja meni besi. Luas cat asumsi 0,5 m2 per m2 luas gudang.' },
        { id: 'c-wh-slab', name: 'Lantai Beton f\'c 20 MPa Tebal 15 cm', category: '03. LANTAI GUDANG', unit: 'm3', calculationRule: 'warehouse_area * 0.15', variables: ['warehouse_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — wiremesh & floor hardener diurai sebagai item sendiri). Dekomposisi item slab komposit lama. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-wh-wiremesh', name: 'Tulangan Wiremesh M8 Lantai Gudang', category: '03. LANTAI GUDANG', unit: 'kg', calculationRule: 'warehouse_area * 2.6', variables: ['warehouse_area'], ahspCode: '2.2.1.1.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.5 wiremesh M6-M10. Koefisien 2,6 kg/m2 (pola sibling jalan). Dekomposisi item slab komposit lama.' },
        { id: 'c-wh-hardener', name: 'Floor Hardener Lantai Gudang', category: '03. LANTAI GUDANG', unit: 'm2', calculationRule: 'warehouse_area', variables: ['warehouse_area'], ahspCode: '3.9.9.9', unitPrice: 63030, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.9 floor hardener. Dekomposisi item slab komposit lama (harga lump lama Rp48.000/m2 sudah termasuk beton+wiremesh+hardener — kini terurai). Fallback = HSP kanonis.' },
        { id: 'c-cladding', name: 'Penutup Atap & Dinding Cladding Spandek Zincalume 0,40 mm', category: '04. ATAP & CLADDING', unit: 'm2', calculationRule: 'warehouse_area * 1.35', variables: ['warehouse_area'], ahspCode: '3.1.3.8', unitPrice: 135600, detailLevel: 'STANDARD', materialCategory: 'SPANDEK', defaultMaterialId: 'MAT-ATP-SPANDEK-35', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.1.3.8 atap metal menerus tebal 0,4 mm (padanan spandek/zincalume 0,35-0,40 mm — spesifikasi ditulis 0,40 mm agar cocok). Rasio lama 1,35 dipertahankan. Fallback = HSP kanonis. NAMA DIPERTAHANKAN mengandung kata atap (pagar G2B-1.09: warehouse harus punya atap di STANDARD).' },
        { id: 'c-wh-dinding', name: 'Dinding Bata Ringan Plinth t=10 cm (Tinggi 1 m)', category: '04. ATAP & CLADDING', unit: 'm2', calculationRule: 'Math.sqrt(warehouse_area) * 4 * 1.0', variables: ['warehouse_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas = keliling gudang (asumsi tapak bujur sangkar) x tinggi plinth 1 m. Fallback = HSP kanonis.' },
        { id: 'c-wh-kloset', name: 'Kloset Duduk Monoblok Toilet Gudang', category: '05. SANITAIR & UTILITAS', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 2 buah. Fallback = HSP kanonis.' },
        { id: 'c-wh-lampu', name: 'Instalasi Titik Lampu Gudang', category: '05. SANITAIR & UTILITAS', unit: 'titik', calculationRule: 'warehouse_area * 0.1', variables: ['warehouse_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,1 titik/m2.' },
        { id: 'c-wh-sorot', name: 'Lampu Sorot LED 100 Watt Gudang', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(warehouse_area / 200)', variables: ['warehouse_area'], ahspCode: '5.3.1.9', unitPrice: 205315, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.9 lampu sorot LED 100 W. Jumlah 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-wh-rolling', name: 'Rolling Door Besi Gudang 4x3 m', category: '06. PINTU & AKSES', unit: 'm2', calculationRule: '2 * 12', variables: [], ahspCode: '3.11.1.1', unitPrice: 587314, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.1 rolling door besi. Luas 2 pintu x 12 m2 (4x3 m). Fallback = HSP kanonis.' },
        { id: 'c-wh-pintu-besi', name: 'Pintu Besi Pelat Baja 2 mm Rangkap', category: '06. PINTU & AKSES', unit: 'm2', calculationRule: '2 * 2.4', variables: [], ahspCode: '3.11.1.15', unitPrice: 1407892, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.15 pintu besi pelat baja 2 mm rangkap. Luas 2 pintu x 2,4 m2. Fallback = HSP kanonis.' },
        { id: 'c-wh-uditch', name: 'Saluran U-Ditch 30x30x120 cm Drainase Gudang', category: '07. PEKERJAAN LUAR', unit: 'm1', calculationRule: 'Math.sqrt(warehouse_area) * 2', variables: ['warehouse_area'], ahspCode: '8.1.1.1', unitPrice: 445551, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — PARTIAL 6/7 (terhitung readiness; harga fallback = HSP 445.551). Panjang asumsi 2 sisi tapak.' },
        { id: 'c-wh-bak', name: 'Bak Kontrol Pasangan Bata 60x60 cm', category: '07. PEKERJAAN LUAR', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '6.3.3', unitPrice: 992780, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.3 bak kontrol 60x60 cm tinggi 65 cm. Jumlah 2 buah. Fallback = HSP kanonis.' },
        { id: 'c-wh-sumur', name: 'Sumur Resapan Air Hujan Halaman Gudang', category: '07. PEKERJAAN LUAR', unit: 'buah', calculationRule: 'Math.ceil(warehouse_area / 300)', variables: ['warehouse_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-wh-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. SANITAIR & UTILITAS', unit: 'm1', calculationRule: '50', variables: [], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 50 m (toilet + pantry gudang).' },
        { id: 'c-wh-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. SANITAIR & UTILITAS', unit: 'm1', calculationRule: '30', variables: [], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 30 m.' },
        { id: 'c-wh-stopkontak', name: 'Instalasi Stop Kontak Gudang', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: '10', variables: [], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Jumlah 10 unit.' },
        { id: 'c-wh-cctv', name: 'Instalasi CCTV Gudang', category: '05. SANITAIR & UTILITAS', unit: 'titik', calculationRule: 'Math.ceil(warehouse_area / 200)', variables: ['warehouse_area'], ahspCode: '5.4.2.11', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 200 m2.' },
        { id: 'c-wh-fire', name: 'Smoke Detector Konvensional Gudang', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(warehouse_area / 70)', variables: ['warehouse_area'], ahspCode: '5.4.1.10', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Kepadatan 1 per 70 m2.' },
        { id: 'c-wh-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '05. SANITAIR & UTILITAS', unit: 'buah', calculationRule: '4', variables: [], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 buah.' },
        { id: 'c-wh-exhaust', name: 'Titik Kabel Power Exhaust Fan Gudang', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(warehouse_area / 200)', variables: ['warehouse_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-wh-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-wh-genset', name: 'Genset Silent 400 kVA (Backup Esensial Gudang)', category: '08. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-wh-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '08. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Fallback = HSP kanonis.' },
        { id: 'c-wh-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '08. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(warehouse_area / 12)', variables: ['warehouse_area'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-wh-hydrant-pillar', name: 'Hydrant Pillar Luar Gudang', category: '08. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.6.2.3', unitPrice: 5071500, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.3 hydrant pillar. Jumlah 1 unit. Fallback = HSP kanonis.' },
        { id: 'c-wh-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Gudang', category: '07. PEKERJAAN LUAR', unit: 'm2', calculationRule: 'warehouse_area * 0.2', variables: ['warehouse_area'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 20% luas gudang.' },
        { id: 'c-wh-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman Gudang', category: '08. MEP KHUSUS', unit: 'buah', calculationRule: 'Math.ceil(warehouse_area / 300)', variables: ['warehouse_area'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-wh-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '07. PEKERJAAN LUAR', unit: 'm2', calculationRule: 'Math.sqrt(warehouse_area) * 4 * 2.0', variables: ['warehouse_area'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-wh-papan-nama', name: 'Papan Nama Proyek Gudang', category: '07. PEKERJAAN LUAR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek. Fallback = HSP kanonis.' },
        { id: 'c-wh-partisi', name: 'Partisi Gypsumboard 12 mm Kantor Gudang', category: '09. KANTOR GUDANG', unit: 'm2', calculationRule: 'warehouse_area * 0.05', variables: ['warehouse_area'], ahspCode: '3.6.6.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.6.1 partisi gypsumboard 12 mm. Luas kantor asumsi 5% luas gudang.' },
        { id: 'c-wh-plafon-kantor', name: 'Plafon Gypsum 9 mm Kantor Gudang', category: '09. KANTOR GUDANG', unit: 'm2', calculationRule: 'warehouse_area * 0.05', variables: ['warehouse_area'], ahspCode: '3.5.2.1', unitPrice: 51980, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Luas kantor asumsi 5% luas gudang. Fallback = HSP kanonis.' },
        { id: 'c-wh-ac-kantor', name: 'AC Split Wall 12.000 BTUH Kantor Gudang', category: '09. KANTOR GUDANG', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah 1 unit (kantor gudang). Fallback = HSP kanonis.' },
        { id: 'c-wh-karpet-kantor', name: 'Lantai Karpet Kantor Gudang', category: '09. KANTOR GUDANG', unit: 'm2', calculationRule: 'warehouse_area * 0.05', variables: ['warehouse_area'], ahspCode: '3.9.9.2', unitPrice: 131191, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.2 lantai karpet. Luas kantor asumsi 5% luas gudang. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Baja WF 26,5 kg/m2 dipertahankan (rasio lama); mur & baut 5% berat WF; baja pelat 2 kg/m2; cat baja 0,5 m2/m2 — koefisien tipikal, validasi QS.', 'Slab komposit lama diurai: beton f\'c 20 MPa 15 cm + wiremesh 2,6 kg/m2 + floor hardener (harga lump lama Rp48.000/m2 sudah termasuk ketiganya).', 'Pedestal beton memakai f\'c 21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300 diturunkan — butuh validasi owner/QS.', 'Tulangan pedestal 120 kg/m3 beton; dinding plinth bata ringan tinggi 1 m keliling tapak.', 'Kantor gudang 5% luas (partisi + plafon + AC + karpet) — asumsi tipikal.', 'Nama item cladding DIPERTAHANKAN mengandung kata atap (pagar G2B-1.09: warehouse harus punya atap di STANDARD).'],
      exclusions: ['Dock leveler — tidak ada harga in-repo; di luar lingkup template ini.', 'Rak gudang (racking system) dan peralatan handling (forklift) di luar lingkup template ini.', 'Overhead crane tidak termasuk di template gudang (lihat BLD-IND-WORKSHOP).', 'Desain struktur baja final (beban angin, gempa, defleksi) oleh perencana struktur.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // K. UTILITAS
    // -----------------------------------------------------------------------
    this.officialTemplates.set('UTIL-PLUMBING-ELEC', {
      id: 'UTIL-PLUMBING-ELEC',
      name: 'Utilitas Kawasan: Penerangan PJU & Jaringan Listrik',
      category: 'UTILITAS',
      subcategory: 'Jaringan Elektrikal & PJU',
      description: 'Pekerjaan jaringan instalasi kabel tanah, tiang PJU kawasan, panel distribusi daya, dan lampu penerangan hemat energi.',
      badge: 'Utilitas',
      icon: 'Zap',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'network_length', key: 'network_length', label: 'Panjang Jaringan Distribusi Utama', type: 'NUMBER', unit: 'm', required: true, defaultValue: 400, min: 20, max: 5000, group: 'dimensions' },
        { id: 'num_pju_poles', key: 'num_pju_poles', label: 'Jumlah Titik Lampu PJU Kawasan', type: 'NUMBER', required: false, defaultValue: 20, min: 2, max: 100, group: 'mep' }
      ],
      components: [
        { id: 'c-galian', name: 'Galian Tanah Jalur Jaringan & Urugan Pasir', category: '01. JARINGAN AIR BERSIH', unit: 'm3', calculationRule: 'network_length * 0.4 * 0.8', variables: ['network_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Penampang galian asumsi 0,4 x 0,8 m (lebar x dalam). Item baru.' },
        { id: 'c-water-pipe', name: 'Pipa Distribusi Air Bersih PVC AW 2 Inchi Komplit Fitting & Valve', category: '01. JARINGAN AIR BERSIH', unit: 'm1', calculationRule: 'network_length', variables: ['network_length'], ahspCode: '5.5.4.16', unitPrice: 98339, detailLevel: 'STANDARD', materialCategory: 'PIPA', defaultMaterialId: 'MAT-PIP-RUCIKA-AW-05', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.16 pipa PVC AW DN 2 inch (50 mm) + isolasi — padanan persis diameter 2 inch. Harga lama Rp42.000 dipertahankan sebagai fallback (HSP 98.339).' },
        { id: 'c-drain-pipe', name: 'Pipa Air Kotor & Buangan PVC D 4 Inchi', category: '02. JARINGAN AIR KOTOR', unit: 'm1', calculationRule: 'network_length * 0.7', variables: ['network_length'], ahspCode: '6.4.1.22', unitPrice: 115390, detailLevel: 'STANDARD', materialCategory: 'PIPA', defaultMaterialId: 'MAT-PIP-RUCIKA-D-4', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm) — padanan persis. Harga lama Rp78.000 dipertahankan sebagai fallback (HSP 115.390).' },
        { id: 'c-pju-pole', name: 'Instalasi Lampu PJU Tiang 9 m + Kabel NYM', category: '03. ELEKTRIKAL KAWASAN', unit: 'titik', calculationRule: 'num_pju_poles', variables: ['num_pju_poles'], ahspCode: '5.3.1.38', unitPrice: 340073, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.38 lampu PJU tiang 9 m kabel NYM. Spesifikasi lama "tiang octagonal 7 m + LED 60 W" disesuaikan ke tiang 9 m mengikuti kode kanonis; PJU solar cell tetap di luar item ini. Harga lama Rp185.000 dipertahankan sebagai fallback (HSP 340.073).' },
        { id: 'c-kabel', name: 'Pemasangan Kabel NYY 4x6 mm2 Jaringan PJU', category: '03. ELEKTRIKAL KAWASAN', unit: 'm1', calculationRule: 'network_length', variables: ['network_length'], ahspCode: '5.1.1.1.36', unitPrice: 89413, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.1.1.36 kabel NYY 4 x 6 mm2. Item baru — jaringan kabel tanah antar tiang PJU. Fallback = HSP kanonis.' },
        { id: 'c-panel', name: 'Main Distribution Panel (MDP) Floor Standing Kawasan', category: '03. ELEKTRIKAL KAWASAN', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Item baru — panel distribusi utama kawasan. Fallback = HSP kanonis.' },
        { id: 'c-mcb', name: 'MCB Box Panel Distribusi PJU', category: '03. ELEKTRIKAL KAWASAN', unit: 'unit', calculationRule: 'Math.ceil(num_pju_poles / 10)', variables: ['num_pju_poles'], ahspCode: '5.1.2.24', unitPrice: 553905, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.24 MCB Box. Jumlah asumsi 1 box per 10 tiang PJU. Fallback = HSP kanonis.' },
        { id: 'c-grounding', name: 'Penangkal Petir Eksternal Kawasan', category: '03. ELEKTRIKAL KAWASAN', unit: 'buah', calculationRule: '1', variables: [], ahspCode: 'SMKK.0173', unitPrice: 3500000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0173 penangkal petir (1 titik kawasan). Grounding rod per tiang PJU di luar item ini — lihat MEP-SOLAR-PV bila diperlukan.' },
        { id: 'c-genset', name: 'Genset Silent 400 kVA (Backup Esensial Kawasan)', category: '03. ELEKTRIKAL KAWASAN', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Item baru — cadangan daya esensial kawasan. Fallback = HSP kanonis.' },
        { id: 'c-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '03. ELEKTRIKAL KAWASAN', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Item baru — gardu distribusi kawasan. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Galian jalur jaringan asumsi penampang 0,4 x 0,8 m (lebar x dalam).', 'Pipa air bersih PVC AW DN 2 inch memakai 5.5.4.16 (padanan persis diameter); pipa air kotor PVC D 4 inch memakai 6.4.1.22.', 'PJU memakai tiang 9 m + kabel NYM mengikuti kode kanonis 5.3.1.38 (bukan solar cell; bukan tiang 7 m).', 'MCB box 1 per 10 tiang PJU; penangkal petir 1 titik kawasan.', 'Genset & trafo adalah kapasitas kanonis (400 kVA / 630 kVA) — sesuaikan dengan beban terpasang hasil perhitungan daya.'],
      exclusions: ['PJU solar cell di luar item ini (lihat INFRA-ROAD-RIGID / ASPHALT bila diperlukan).', 'Grounding rod per tiang PJU di luar item ini.', 'Sambungan PLN (biaya penyambungan, SLO) di luar lingkup template ini.', 'Pompa & tandon air kawasan di luar template ini (lihat template gedung / MEP-PLUMBING-TOWER).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // A2. RUMAH TINGGAL (Tambahan: Villa, Townhouse, Kost, Renovasi)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('HOUSE-VILLA-MODERN', {
      id: 'HOUSE-VILLA-MODERN',
      name: 'Villa Tropis Modern (Private Pool)',
      category: 'RUMAH_TINGGAL',
      subcategory: 'Villa & Resort',
      description: 'Pembangunan villa tropis modern 2 lantai dengan private swimming pool, decking kayu bengkirai, dan ruang terbuka asri.',
      badge: 'Villa Mewah',
      icon: 'Home',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan Villa', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 180, min: 80, max: 1000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 2, min: 1, max: 3, group: 'dimensions' },
        { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Jumlah Kamar Tidur', type: 'NUMBER', required: false, defaultValue: 3, min: 1, max: 8, group: 'general' },
        { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Jumlah Kamar Mandi', type: 'NUMBER', required: false, defaultValue: 3, min: 1, max: 6, group: 'general' },
        // Koordinator final-phase 2026-11-30: pool_area max 100 → 1000.
        // Engine (paramOutOfRangeDetails / localOutOfRange di
        // templateSuitability) memvalidasi LUAS BANGUNAN yang disebut user
        // terhadap SETIAP parameter berjenis area — termasuk pool_area.
        // Dengan max 100, SETIAP brief villa berluas >100 m² (praktis
        // semua villa) membuat template ini kena penalti −3 di skor
        // lintas-pool evaluator sehingga kalah dari townhouse/T36 padahal
        // skor namanya tertinggi; draft "villa 180 m²" jatuh ke
        // HOUSE-TOWNHOUSE (cacat G2, terdeteksi final-phase §9).
        // Max 1000 = sama dengan max building_area template ini: kolam
        // tidak mungkin melebihi bangunan; batas ini menjaga seleksi
        // tetap benar tanpa mengubah default (24 m²) atau volume apa pun.
        { id: 'pool_area', key: 'pool_area', label: 'Luas Kolam Renang', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 24, min: 10, max: 1000, group: 'dimensions' }
      ],
      // G2 (2026-11-30): villa kini memakai daftar rumah lengkap yang sama
      // (60 komponen) + kolam renang sebagai item sendiri (diurai dari satu
      // baris lump "konstruksi + waterproofing + mosaik") + water heater.
      components: [
        ...this.buildStandardHouseComponents(180, 2, 3),
        // Kolam renang sebagai item sendiri — diurai mengikuti pola
        // katalog-180 SPT-SWIMMING-POOL: struktur beton kedap air +
        // tulangan + waterproofing + finishing keramik + sand filter.
        // Pompa sirkulasi kolam belum ada padanan/harga (lihat exclusions);
        // finishing mosaik dipadankan ke keramik artistik 20x20 (3.9.7.3)
        // karena mosaik tidak ada di katalog kanonis.
        { id: 'c-v-pool-struktur', name: 'Beton Kedap Air Struktur Kolam (Aditif Integral)', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: 'pool_area * 0.24', variables: ['pool_area'], ahspCode: '2.2.1.5.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Volume asumsi 0,24 m3 per m2 luas kolam (dinding + lantai, pola katalog-180).' },
        { id: 'c-v-pool-besi', name: 'Penulangan Struktur Kolam BjTP ≥ 12 mm', category: '03. PEKERJAAN STRUKTUR', unit: 'kg', calculationRule: 'pool_area * 0.24 * 96', variables: ['pool_area'], ahspCode: '2.2.1.1.4', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Koefisien 96 kg/m3 beton kolam (pola katalog-180).' },
        { id: 'c-v-pool-wp', name: 'Waterproofing Coating Kolam (Kristalin)', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.4.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi 1,8 × luas kolam (lantai + dinding, kedalaman ±1,5 m).' },
        { id: 'c-v-pool-finish', name: 'Finishing Keramik Kolam Renang 20x20 cm', category: '05. PEKERJAAN LANTAI', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.9.7.3', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Mosaik tidak ada di katalog kanonis — dipadankan ke keramik artistik 20x20 (3.9.7.3).' },
        { id: 'c-v-pool-filter', name: 'Sand Filter Kolam Renang Kap. 14 m3/hari', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.3.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED' },
        { id: 'c-v-waterheater', name: 'Water Heater Central Tenaga Surya 200 Liter', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.5.1.1.3', unitPrice: 14500000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Tidak ada item water heater di katalog AHSP 2026 kanonis — harga referensi arsip.' }
      ],
      assumptions: [...HOUSE_TEMPLATE_ASSUMPTIONS, 'Kolam renang: struktur beton kedap air 0,24 m3/m2 + tulangan 96 kg/m3 + waterproofing/finishing 1,8 × luas kolam (kedalaman ±1,5 m) — mengikuti pola katalog-180 SPT-SWIMMING-POOL.'],
      exclusions: [...HOUSE_TEMPLATE_EXCLUSIONS, 'Decking kayu area pool deck: tidak ada harga/padanan di data EZRAB (bahan maupun kanonis) — belum termasuk.', 'Pompa sirkulasi kolam: tidak ada padanan kanonis yang cocok lingkupnya — belum termasuk (hanya sand filter).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('HOUSE-TOWNHOUSE', {
      id: 'HOUSE-TOWNHOUSE',
      name: 'Townhouse Minimalis 2 Lantai',
      category: 'RUMAH_TINGGAL',
      subcategory: 'Townhouse & Cluster',
      description: 'Pembangunan townhouse 2 lantai desain efisien kompak dengan carport 2 mobil dan fasad modern minimalis.',
      badge: 'Townhouse',
      icon: 'Home',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan Total', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 110, min: 50, max: 300, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 2, min: 2, max: 3, group: 'dimensions' },
        { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Kamar Tidur', type: 'NUMBER', required: false, defaultValue: 3, min: 2, max: 5, group: 'general' },
        // Koordinator final-phase 2026-11-30: num_bathrooms WAJIB ada —
        // daftar komponen bersama (buildStandardHouseComponents) memakai
        // variabel ini untuk kloset/pintu KM/shower/pipa/keramik KM; tanpa
        // parameter ini seluruh item kamar mandi jatuh ke volume 1 (cacat
        // G2: townhouse selalu dihitung 1 KM padahal bangunannya 2 KM).
        // Default 2 = argumen ketiga buildStandardHouseComponents(110, 2, 2).
        { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Kamar Mandi', type: 'NUMBER', required: false, defaultValue: 2, min: 1, max: 6, group: 'general' }
      ],
      components: this.buildStandardHouseComponents(110, 2, 2),
      assumptions: [...HOUSE_TEMPLATE_ASSUMPTIONS],
      exclusions: [...HOUSE_TEMPLATE_EXCLUSIONS],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('HOUSE-KOST-RESIDENCE', {
      id: 'HOUSE-KOST-RESIDENCE',
      name: 'Rumah Kost Eksklusif 2 Lantai (12 Kamar)',
      category: 'RUMAH_TINGGAL',
      subcategory: 'Kost & Hunian Sewa',
      description: 'Estimasi pembangunan rumah kost 2 lantai 12 kamar lengkap kamar mandi dalam, koridor, dan ruang pengelola.',
      badge: 'Investasi Kost',
      icon: 'Home',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'num_rooms', key: 'num_rooms', label: 'Jumlah Kamar Kost', type: 'NUMBER', required: true, defaultValue: 12, min: 4, max: 40, group: 'general' },
        { id: 'room_area_m2', key: 'room_area_m2', label: 'Luas per Kamar', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 16, min: 10, max: 30, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 2, min: 1, max: 4, group: 'dimensions' },
        // G2 (2026-11-30): kost memakai daftar rumah lengkap yang sama
        // (60 komponen). building_area mengikuti konvensi template rumah:
        // luas PER LANTAI = kamar × luas/kamar × 1,35 (sirkulasi/koridor)
        // ÷ lantai = 12 × 16 × 1,35 ÷ 2 = 129,6 m2. Bila jumlah kamar
        // diubah, ubah building_area, num_bedrooms & num_bathrooms manual
        // (parameter tidak saling mengikat).
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan per Lantai', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 129.6, min: 40, max: 1000, group: 'dimensions' },
        { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Kamar Tidur (= Jumlah Kamar Kost)', type: 'NUMBER', required: false, defaultValue: 12, min: 4, max: 40, group: 'general' },
        { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Kamar Mandi (= Jumlah Kamar Kost)', type: 'NUMBER', required: false, defaultValue: 12, min: 4, max: 40, group: 'general' }
      ],
      // G2 (2026-11-30): kost dilengkap mendekati patokan rumah — daftar
      // rumah lengkap (60 komponen, tiap kamar = 1 KT + 1 KM dalam) +
      // 2 item khas kost: listrik token per kamar + CCTV koridor/parkir.
      // Item kost lama (struktur/dinding/lantai lump per kamar) diganti
      // daftar rumah agar pemetaan AHSP & tier-nya sama.
      components: [
        ...this.buildStandardHouseComponents(129.6, 2, 12),
        { id: 'c-k-token', name: 'Instalasi Listrik Titik Token per Kamar', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'unit', calculationRule: 'num_rooms * 4', variables: ['num_rooms'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Satuan diubah titik → unit mengikuti field satuan kanonis 5.1.5.13; 4 titik per kamar (lampu + stop kontak + AC + cadangan).' },
        { id: 'c-k-cctv', name: 'Instalasi Kamera Keamanan CCTV Koridor & Parkir', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'titik', calculationRule: '6', variables: [], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED' }
      ],
      assumptions: [...HOUSE_TEMPLATE_ASSUMPTIONS, 'Kost: 12 kamar @ 16 m2, tiap kamar 1 KT + 1 KM dalam; luas per lantai 129,6 m2 = 12 × 16 × 1,35 ÷ 2 lantai (sirkulasi/koridor 35%).'],
      exclusions: [...HOUSE_TEMPLATE_EXCLUSIONS, 'Perabot kamar (kasur, lemari, meja) dan AC per kamar: AC tercakup item opsional c-opt-ac; perabot bukan pekerjaan konstruksi — tidak termasuk.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // B2. JALAN & TRANSPORTASI (Tambahan: Jalan Lingkungan, Pedestrian, Maintenance)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('INFRA-ROAD-RESIDENTIAL', {
      id: 'INFRA-ROAD-RESIDENTIAL',
      name: 'Jalan Lingkungan Pemukiman / Desa t=15 cm',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Jalan Lingkungan & Desa',
      description: 'Perkerasan jalan beton mutu K-250 tebal 15 cm lebar 4.0 m untuk jalan lingkungan perumahan atau jalan desa.',
      badge: 'Jalan Desa',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'road_length', key: 'road_length', label: 'Panjang Jalan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 500, min: 10, max: 20000, group: 'dimensions' },
        { id: 'road_width', key: 'road_width', label: 'Lebar Jalan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 4.0, min: 2.5, max: 6.0, group: 'dimensions' },
        { id: 'concrete_thickness_m', key: 'concrete_thickness_m', label: 'Tebal Plat Beton', type: 'NUMBER', unit: 'm', required: false, defaultValue: 0.15, min: 0.12, max: 0.20, group: 'specifications' }
      ],
      components: [
        { id: 'c-r-prep', name: 'Pembersihan & Pengupasan Lahan Badan Jalan', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'road_length * road_width * 1.2', variables: ['road_length', 'road_width'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Harga lama Rp8.500 dipertahankan sebagai fallback.' },
        { id: 'c-r-subgrade', name: 'Pemadatan Badan Jalan Subgrade (Timbris per 20 cm)', category: '01. PEKERJAAN PERSIAPAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.15', variables: ['road_length', 'road_width'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Tebal timbris 15 cm mengikuti tebal perkerasan lingkungan. Fallback = HSP kanonis.' },
        { id: 'c-r-subbase', name: 'Lapis Pondasi Bawah Agregat Kelas B (LPB) Tebal 10 cm', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * 0.10', variables: ['road_length', 'road_width'], ahspCode: 'BM.5.1.2', unitPrice: 420000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: E.3 (Lapis Fondasi Agregat Kelas B) TIDAK ADA di kanonis (diverifikasi langsung 2026-11-30) — tetap REFERENCE. Kode BM.5.1.2 adalah kode lama non-kanonis.' },
        { id: 'c-r-concrete', name: 'Perkerasan Beton Sc 3,5 MPa (Fc 25) + Wiremesh M6 t=15 cm', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * road_width * concrete_thickness_m', variables: ['road_length', 'road_width', 'concrete_thickness_m'], ahspCode: '7.2.2.1', unitPrice: 1450000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.2.2.1 perkerasan beton Sc 3,5 MPa (Fc 25) jalan lingkungan semi mekanis. Spesifikasi lama "K-250" setara Fc 25; wiremesh diurai sebagai item sendiri (c-r-wiremesh). Kode lama BM.7.1.1 tidak ada di kanonis.' },
        { id: 'c-r-wiremesh', name: 'Wiremesh M6 Penguat Plat Beton Jalan Lingkungan (M6-150)', category: '02. PEKERJAAN JALAN', unit: 'kg', calculationRule: 'road_length * road_width * 2.6', variables: ['road_length', 'road_width'], ahspCode: '2.2.1.1.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.5 wiremesh M6-M10. Koefisien 2,6 kg/m2 = lapis tunggal M6-150 (asumsi tipikal, validasi QS).' },
        { id: 'c-r-bahu', name: 'Bahu Jalan Kiri & Kanan Tanah Urug Dipadatkan', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * 1.0 * 0.15', variables: ['road_length'], unitPrice: 185000, detailLevel: 'PROFESSIONAL', priceNote: 'G7 2026-11-30: tanah urug bahu (supply + padat) tidak ada kode kanonis per m3 yang cocok (1.3.1.1 hanya urugan kembali galian; 1.3.3.1 hanya jasa pemadatan) — tetap REFERENCE dengan harga paket lama.' },
        { id: 'c-r-drain', name: 'Galian Saluran Tanah Drainase Samping (Profil 0,30 m2/m\')', category: '02. PEKERJAAN JALAN', unit: 'm3', calculationRule: 'road_length * 2 * 0.3', variables: ['road_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Saluran tanah tanpa pasangan: profil asumsi 0,30 m3 per m\' (2 sisi x 0,15 m2) — validasi DED. Nama lama "Saluran Tanah Drainase Samping" diubah agar jelas ini pekerjaan galian.' },
        { id: 'c-r-curing', name: 'Perawatan Beton Jalan Lingkungan (Penggenangan 4 Hari)', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'road_length * road_width', variables: ['road_length', 'road_width'], ahspCode: '2.2.1.9.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.9.1 perawatan beton penggenangan 4 hari.' },
        { id: 'c-r-kanstin', name: 'Pemasangan Kerb Beton Pracetak 10x20x40 cm + Kupingan (Kanstin)', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length * 2', variables: ['road_length'], ahspCode: '7.1.2.1', unitPrice: 86226, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan.' },
        { id: 'c-r-pracetak', name: 'Pemasangan Saluran Pracetak U-Ditch 30x30 cm Tepi Jalan', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'road_length', variables: ['road_length'], ahspCode: '8.1.1.1', unitPrice: 480000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback Rp480.000/m1.' },
        { id: 'c-r-marka', name: 'Marka Jalan Termoplastik Garis Tepi (2 Garis x 12 cm)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'road_length * 0.24', variables: ['road_length'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas = 2 garis tepi x 0,12 m (jalan lingkungan tanpa garis tengah). Fallback = HSP kanonis.' },
        { id: 'c-r-patok', name: 'Patok Pengarah / Delineator Reflektif per 50 m', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 50)', variables: ['road_length'], ahspCode: 'SMKK.0139', unitPrice: 150000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0139 patok pengarah/delineator.' },
        { id: 'c-r-rambu', name: 'Rambu Petunjuk Pengaturan Lalu Lintas', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(road_length / 500)', variables: ['road_length'], ahspCode: 'I.89', unitPrice: 2277365, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.89 rambu petunjuk pengaturan lalu lintas.' }
      ],
      assumptions: ['Pembersihan lahan dihitung 1,2x luas perkerasan (bahu + area kerja).', 'Beton jalan lingkungan Sc 3,5 MPa setara Fc 25 ~ K-250; wiremesh lapis tunggal M6-150 (2,6 kg/m2) — koefisien tipikal, validasi QS.', 'Saluran tanah: profil asumsi 0,30 m3 per m\' (2 sisi x 0,15 m2) — validasi DED.', 'Marka hanya 2 garis tepi (jalan lingkungan tanpa garis tengah).'],
      exclusions: ['Lapis pondasi agregat Kelas B (E.3 tidak ada di kanonis) — harga referensi.', 'Bahu tanah urug — tidak ada kode kanonis per m3 yang cocok; harga referensi.', 'PJU dan drainase pasangan batu di luar lingkup template ini (lihat INFRA-ROAD-RIGID / ASPHALT bila diperlukan).', 'Galian tanah dasar di luar item ini (diasumsikan elevasi rencana sudah tercapai).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('INFRA-ROAD-PEDESTRIAN', {
      id: 'INFRA-ROAD-PEDESTRIAN',
      name: 'Jalur Pedestrian & Trotoar Ramah Difabel',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Pedestrian & Trotoar',
      description: 'Pembangunan trotoar pejalan kaki komplit ubin pemandu (guiding block) difabel, kanstin pengunci, dan bollard pengaman.',
      badge: 'Pedestrian',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'walkway_length', key: 'walkway_length', label: 'Panjang Jalur Pedestrian', type: 'NUMBER', unit: 'm', required: true, defaultValue: 800, min: 10, max: 20000, group: 'dimensions' },
        { id: 'walkway_width', key: 'walkway_width', label: 'Lebar Trotoar', type: 'NUMBER', unit: 'm', required: true, defaultValue: 2.0, min: 1.2, max: 6.0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-p-prep', name: 'Pembersihan & Perataan Badan Trotoar', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'walkway_length * walkway_width', variables: ['walkway_length', 'walkway_width'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Nama lama "Galian Tanah & Perataan" diubah — galian diurai sebagai item sendiri (c-p-galian).' },
        { id: 'c-p-galian', name: 'Galian Tanah Badan Trotoar t=15 cm', category: '01. PEKERJAAN PERSIAPAN', unit: 'm3', calculationRule: 'walkway_length * walkway_width * 0.15', variables: ['walkway_length', 'walkway_width'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 15 cm mengikuti tebal konstruksi trotoar.' },
        { id: 'c-p-sand', name: 'Pasir Alas Paving t=5 cm (Hampar & Padat)', category: '02. PEKERJAAN TROTOAR', unit: 'm3', calculationRule: 'walkway_length * walkway_width * 0.05', variables: ['walkway_length', 'walkway_width'], unitPrice: 285000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-p-paving', name: 'Pemasangan Paving Block Trotoar K-300 20x20x6 cm', category: '02. PEKERJAAN TROTOAR', unit: 'm2', calculationRule: 'walkway_length * walkway_width', variables: ['walkway_length', 'walkway_width'], unitPrice: 125000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: paving block / conblock tidak ada kode kanonisnya di AHSP 2026 (pencarian hanya menemukan conblock dinding 3.6.2.x) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-p-kanstin', name: 'Pemasangan Kerb Beton Pracetak 10x20x40 cm + Kupingan (Kanstin)', category: '02. PEKERJAAN TROTOAR', unit: 'm1', calculationRule: 'walkway_length * 2', variables: ['walkway_length'], ahspCode: '7.1.2.1', unitPrice: 95000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan. Harga lama Rp95.000 dipertahankan sebagai fallback.' },
        { id: 'c-p-guiding', name: 'Pemasangan Guiding Block Tactile Paving (Difabel) Lebar 40 cm', category: '02. PEKERJAAN TROTOAR', unit: 'm2', calculationRule: 'walkway_length * 0.4', variables: ['walkway_length'], unitPrice: 185000, detailLevel: 'PROFESSIONAL', priceNote: 'G7 2026-11-30: guiding block tactile tidak ada kode kanonisnya (3.9.1.1 adalah ubin PC abu-abu biasa, bukan tactile) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-p-subbase', name: 'Lapis Pondasi Agregat Kelas A t=10 cm', category: '02. PEKERJAAN TROTOAR', unit: 'm3', calculationRule: 'walkway_length * walkway_width * 0.10', variables: ['walkway_length', 'walkway_width'], ahspCode: 'E.1', unitPrice: 570186, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: E.1 Lapis Fondasi Agregat Kelas A. Fallback = HSP kanonis.' },
        { id: 'c-p-rumput', name: 'Penanaman Rumput Gajah Mini Tepi Trotoar', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'walkway_length * 0.5', variables: ['walkway_length'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas = 0,5 m lebar jalur rumput sepanjang trotoar.' },
        { id: 'c-p-bollard', name: 'Lampu Bollard LED 20 Watt Pembatas Trotoar', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(walkway_length / 10)', variables: ['walkway_length'], ahspCode: '5.3.1.66', unitPrice: 276595, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.66 lampu bollard LED 20 W. Spesifikasi lama "pipa stainless tanpa lampu" diubah ke bollard berlampu mengikuti kode kanonis — harga lama Rp450.000/titik tidak lagi dipakai; fallback = HSP kanonis.' },
        { id: 'c-p-grill', name: 'Grill Penutup Saluran Tepi Trotoar, Besi Siku+Plat Strip', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'walkway_length * 0.1', variables: ['walkway_length'], ahspCode: '8.1.3.11', unitPrice: 268785, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.3.11 grill penutup saluran besi siku + plat strip. Panjang asumsi 10% panjang trotoar (hanya di titik inlet) — validasi DED.' },
        { id: 'c-p-bak', name: 'Bak Kontrol Pas. Bata 30x30 cm T=35 cm', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(walkway_length / 100)', variables: ['walkway_length'], ahspCode: '6.3.1', unitPrice: 561633, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.1 bak kontrol pas. bata 30x30 cm T=35 cm, 1 per 100 m.' },
        { id: 'c-p-lampu', name: 'Instalasi Lampu Taman Trotoar (Kabel NYM)', category: '03. PEKERJAAN PELENGKAP', unit: 'titik', calculationRule: 'Math.ceil(walkway_length / 25)', variables: ['walkway_length'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM.' },
        { id: 'c-p-drain', name: 'Saluran U-Ditch 30x30x120 cm Tepi Trotoar', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'walkway_length * 0.5', variables: ['walkway_length'], ahspCode: '8.1.1.1', unitPrice: 480000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback Rp480.000/m1. Panjang asumsi 50% panjang trotoar (satu sisi) — validasi DED.' },
        { id: 'c-p-pohon', name: 'Penanaman Pohon Peneduh Tepi Trotoar', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(walkway_length / 75)', variables: ['walkway_length'], ahspCode: '4.1.2.1.4', unitPrice: 193993, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.2.1.4 penanaman pohon peneduh, 1 per 75 m.' },
        { id: 'c-p-papan', name: 'Papan Nama Proyek 0,8x1,2 m', category: '01. PEKERJAAN PERSIAPAN', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek — lingkup standar paket pekerjaan umum.' }
      ],
      assumptions: ['Galian trotoar diasumsikan t=15 cm mengikuti tebal konstruksi.', 'Guiding block selebar 40 cm sepanjang trotoar (satu jalur).', 'U-ditch diasumsikan sepanjang 50% panjang trotoar (satu sisi); grill hanya di titik inlet (10%).', 'Bollard lama "pipa stainless tanpa lampu" diganti lampu bollard LED 20 W mengikuti kode kanonis 5.3.1.66.'],
      exclusions: ['Pasir alas — tidak ada kode kanonis; harga referensi.', 'Paving block / conblock — tidak ada kode kanonis; harga referensi.', 'Guiding block tactile — tidak ada kode kanonis (3.9.1.1 hanya ubin PC biasa); harga referensi.', 'Ramp difabel / curb cut dan akses kendaraan di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('INFRA-ROAD-MAINTENANCE', {
      id: 'INFRA-ROAD-MAINTENANCE',
      name: 'Rehabilitasi & Pemeliharaan Berkala Jalan Aspal',
      category: 'JALAN_TRANSPORTASI',
      subcategory: 'Rehabilitasi & Pemeliharaan',
      description: 'Pekerjaan overlay aspal AC-WC t=4cm, patching penambalan lubang AC-BC, dan cold milling aspal rusak.',
      badge: 'Maintenance',
      icon: 'Milestone',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'overlay_length', key: 'overlay_length', label: 'Panjang Jalan yang Direhabilitasi', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1000, min: 50, max: 50000, group: 'dimensions' },
        { id: 'overlay_width', key: 'overlay_width', label: 'Lebar Perkerasan', type: 'NUMBER', unit: 'm', required: true, defaultValue: 6.0, min: 3.0, max: 20, group: 'dimensions' },
        { id: 'patching_area_m2', key: 'patching_area_m2', label: 'Luas Penambalan Lubang (Patching)', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 250, min: 10, max: 5000, group: 'specifications' }
      ],
      components: [
        { id: 'c-m-milling', name: 'Galian Perkerasan Beraspal (Cold Milling) t=5 cm Area Patching', category: '01. PEKERJAAN PERSIAPAN', unit: 'm3', calculationRule: 'patching_area_m2 * 0.05', variables: ['patching_area_m2'], ahspCode: 'C.10', unitPrice: 588958, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.10 galian perkerasan beraspal cold milling machine. Kedalaman milling asumsi 5 cm — validasi kondisi eksisting. Harga lama Rp650.000/m3 dipertahankan sebagai fallback (HSP 588.958).' },
        { id: 'c-m-patching', name: 'Laston Lapis Antara (AC-BC) Patching Tebal 6 cm', category: '02. PEKERJAAN JALAN', unit: 'ton', calculationRule: 'patching_area_m2 * 0.06 * 2.35', variables: ['patching_area_m2'], ahspCode: 'F.27', unitPrice: 1280000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: F.27 Laston AC-BC. Densitas 2,35 ton/m3 (asumsi standar Laston). Harga lama Rp1.280.000 dipertahankan sebagai fallback.' },
        { id: 'c-m-tack', name: 'Tack Coat (Lapis Perekat Antar Lapis) 0,3 liter/m2', category: '02. PEKERJAAN JALAN', unit: 'm2', calculationRule: 'patching_area_m2 + overlay_length * overlay_width', variables: ['patching_area_m2', 'overlay_length', 'overlay_width'], unitPrice: 12000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: tack coat tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-m-acwc', name: 'Laston Lapis Aus (AC-WC) Overlay Tebal 4 cm', category: '02. PEKERJAAN JALAN', unit: 'ton', calculationRule: 'overlay_length * overlay_width * 0.04 * 2.35', variables: ['overlay_length', 'overlay_width'], ahspCode: 'F.22', unitPrice: 1350000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: F.22 Laston AC-WC. Densitas 2,35 ton/m3 (asumsi standar Laston). Harga lama Rp1.350.000 dipertahankan sebagai fallback.' },
        { id: 'c-m-marka', name: 'Marka Jalan Termoplastik Garis Tengah & Tepi (3 Garis x 12 cm)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'overlay_length * 0.36', variables: ['overlay_length'], ahspCode: 'I.44', unitPrice: 1003756, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.44 marka jalan termoplastik non glow. Luas = 3 garis x 0,12 m (tengah + 2 tepi). Harga lama Rp35.000/m1 tidak lagi dipakai (satuan berubah ke m2; fallback = HSP kanonis).' },
        { id: 'c-m-kerb', name: 'Pemasangan Kerb Beton Pracetak 10x20x40 cm + Kupingan (Kanstin)', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'overlay_length * 2', variables: ['overlay_length'], ahspCode: '7.1.2.1', unitPrice: 86226, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan.' },
        { id: 'c-m-drain', name: 'Saluran Drainase Samping Pasangan Batu Belah 1:4 (Perbaikan, 0,30 m3/m\')', category: '03. PEKERJAAN PELENGKAP', unit: 'm3', calculationRule: 'overlay_length * 2 * 0.3', variables: ['overlay_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,30 m3 per m\' saluran (2 sisi x 0,15 m2). Fallback = HSP kanonis.' },
        { id: 'c-m-rumput', name: 'Penanaman Rumput Gajah Mini Bahu Jalan (Pengendali Erosi)', category: '03. PEKERJAAN PELENGKAP', unit: 'm2', calculationRule: 'overlay_length * 1.0', variables: ['overlay_length'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas = 2 sisi x 0,5 m lebar bahu berumput.' },
        { id: 'c-m-patok', name: 'Patok Pengarah / Delineator Reflektif per 25 m', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(overlay_length / 25)', variables: ['overlay_length'], ahspCode: 'SMKK.0139', unitPrice: 165000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0139 patok pengarah/delineator.' },
        { id: 'c-m-rambu', name: 'Rambu Petunjuk Pengaturan Lalu Lintas', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(overlay_length / 500)', variables: ['overlay_length'], ahspCode: 'I.89', unitPrice: 2277365, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: I.89 rambu petunjuk pengaturan lalu lintas.' },
        { id: 'c-m-pju', name: 'Instalasi Lampu PJU Tiang 9 m + Kabel NYM per 50 m', category: '03. PEKERJAAN PELENGKAP', unit: 'titik', calculationRule: 'Math.ceil(overlay_length / 50)', variables: ['overlay_length'], ahspCode: '5.3.1.38', unitPrice: 340073, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.38 lampu PJU tiang 9 m kabel NYM. Harga kanonis adalah instalasi titik PJU; PJU solar cell tetap di luar item ini.' },
        { id: 'c-m-uditch', name: 'Saluran U-Ditch 30x30x120 cm Tepi Jalan (Perbaikan)', category: '03. PEKERJAAN PELENGKAP', unit: 'm1', calculationRule: 'overlay_length * 0.5', variables: ['overlay_length'], ahspCode: '8.1.1.1', unitPrice: 480000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback Rp480.000/m1. Panjang asumsi 50% panjang overlay (satu sisi) — validasi DED.' },
        { id: 'c-m-bak', name: 'Bak Kontrol Pas. Bata 45x45 cm T=50 cm', category: '03. PEKERJAAN PELENGKAP', unit: 'buah', calculationRule: 'Math.ceil(overlay_length / 100)', variables: ['overlay_length'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 100 m saluran.' }
      ],
      assumptions: ['Kedalaman milling asumsi 5 cm — validasi kondisi eksisting (bila kerusakan lebih dalam, tambah volume galian).', 'Densitas Laston 2,35 ton/m3 (asumsi standar).', 'Penampang saluran samping 0,30 m3/m\' (2 sisi x 0,15 m2) — asumsi tipikal, validasi DED.', 'U-ditch diasumsikan sepanjang 50% panjang overlay (satu sisi).', 'PJU memakai kabel NYM (bukan solar cell).'],
      exclusions: ['Tack coat — tidak ada kode kanonis di AHSP 2026; harga referensi pasar.', 'Prime coat tidak relevan untuk overlay (hanya tack coat).', 'Pelebaran jalan, perbaikan pondasi bawah, dan rekonstruksi total di luar lingkup template pemeliharaan ini.', 'Manajemen lalu lintas selama pekerjaan (rambu sementara, flagman) di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // C2. PERKERASAN (PAVING) (Tambahan: Paving Pedestrian Interlock)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('PAV-PEDESTRIAN-INTERLOCK', {
      id: 'PAV-PEDESTRIAN-INTERLOCK',
      name: 'Paving Interlocking & Trotoar Kawasan t=6 cm',
      category: 'PERKERASAN',
      subcategory: 'Pedestrian & Plaza',
      description: 'Pemasangan paving block model trihex / interlocking warna-warni untuk trotoar dan plaza pejalan kaki.',
      badge: 'Interlock',
      icon: 'Grid',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'paving_area', key: 'paving_area', label: 'Luas Area Plaza / Paving', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 800, min: 50, max: 20000, group: 'dimensions' },
        { id: 'curb_length', key: 'curb_length', label: 'Panjang Kanstin Pembatas', type: 'NUMBER', unit: 'm', required: false, defaultValue: 250, min: 0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-pi-prep', name: 'Pembersihan & Pengupasan Lahan Area Plaza', category: '01. TANAH', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Nama lama "Perataan & Pemadatan" diubah — pemadatan diurai sebagai item sendiri (c-pi-padat).' },
        { id: 'c-pi-padat', name: 'Pemadatan Tanah Dasar Subgrade (Timbris per 20 cm)', category: '01. TANAH', unit: 'm3', calculationRule: 'paving_area * 0.20', variables: ['paving_area'], ahspCode: '1.3.2.1', unitPrice: 60500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.2.1 Pemadatan tanah per 20 cm (timbris). Fallback = HSP kanonis.' },
        { id: 'c-pi-sand', name: 'Urugan Pasir Alas Tebal 5 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'paving_area * 0.05', variables: ['paving_area'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: pasir alas tidak ada kode kanonisnya (hanya penggalian pasir 1.2.2.1.x — preseden G2) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-pi-paver', name: 'Pemasangan Paving Interlocking K-300 Pola Dekoratif', category: '03. PERKERASAN', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'A.4.4.3.7', unitPrice: 185000, detailLevel: 'STANDARD', materialCategory: 'PAVING', defaultMaterialId: 'MAT-PAV-BATA-6', priceNote: 'G7 2026-11-30: paving block / conblock tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-pi-kanstin', name: 'Kanstin Beton Pengunci Tepi 15x30x40 cm', category: '04. KANSTIN', unit: 'm1', calculationRule: 'curb_length', variables: ['curb_length'], ahspCode: '7.1.2.1', unitPrice: 95000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 7.1.2.1 kanstin 10x20x40 cm dengan kupingan jalan lingkungan (padanan kanonis terdekat untuk kanstin 15x30x40; selisih dimensi dicatat — validasi DED).' },
        { id: 'c-pi-subbase', name: 'Lapis Pondasi Agregat Kelas A t=10 cm', category: '02. PASIR ALAS', unit: 'm3', calculationRule: 'paving_area * 0.10', variables: ['paving_area'], ahspCode: 'E.1', unitPrice: 380000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: E.1 Lapis Fondasi Agregat Kelas A. Spesifikasi lama "Kelas B" dinaikkan ke Kelas A mengikuti kode kanonis (E.3 Kelas B tidak ada di kanonis). Harga lama Rp380.000 dipertahankan sebagai fallback.' },
        { id: 'c-pi-drain', name: 'Tali Air Pasangan Batu Belah Tepi Plaza (0,15 m3/m\')', category: '04. KANSTIN', unit: 'm3', calculationRule: 'curb_length * 0.15', variables: ['curb_length'], ahspCode: '2.2.2.1.4', unitPrice: 1091502, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis tali air / dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.4 pondasi batu belah mortar S 12,5 (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Penampang asumsi 0,15 m3 per m\' tali air. Fallback = HSP kanonis.' },
        { id: 'c-pi-rumput', name: 'Penanaman Rumput Gajah Mini Tepi Plaza', category: '04. KANSTIN', unit: 'm2', calculationRule: 'paving_area * 0.1', variables: ['paving_area'], ahspCode: '4.1.6.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 10% luas paving (jalur hijau tepi).' },
        { id: 'c-pi-coating', name: 'Coating Water Repellent Pelindung Warna Paving', category: '03. PERKERASAN', unit: 'm2', calculationRule: 'paving_area', variables: ['paving_area'], ahspCode: 'A.4.4.3.3', unitPrice: 35000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: coating water repellent tidak ada kode kanonisnya — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-pi-sumur', name: 'Sumur Resapan Air Hujan Kawasan Plaza', category: '04. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 200)', variables: ['paving_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-pi-bollard', name: 'Lampu Bollard LED 20 Watt Area Plaza', category: '04. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 150)', variables: ['paving_area'], ahspCode: '5.3.1.66', unitPrice: 276595, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.66 lampu bollard LED 20 W. Fallback = HSP kanonis.' },
        { id: 'c-pi-bak', name: 'Bak Kontrol Pas. Bata 45x45 cm T=50 cm', category: '04. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 200)', variables: ['paving_area'], ahspCode: '6.3.2', unitPrice: 829946, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.2 bak kontrol pas. bata 45x45 cm T=50 cm, 1 per 200 m2 paving.' },
        { id: 'c-pi-pohon', name: 'Penanaman Pohon Peneduh Area Plaza', category: '04. KANSTIN', unit: 'buah', calculationRule: 'Math.ceil(paving_area / 150)', variables: ['paving_area'], ahspCode: '4.1.2.1.4', unitPrice: 193993, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.2.1.4 penanaman pohon peneduh, 1 per 150 m2.' },
        { id: 'c-pi-grill', name: 'Grill Penutup Saluran Tepi Plaza, Besi Siku+Plat Strip', category: '04. KANSTIN', unit: 'm1', calculationRule: 'curb_length * 0.2', variables: ['curb_length'], ahspCode: '8.1.3.11', unitPrice: 268785, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.3.11 grill penutup saluran besi siku + plat strip. Panjang asumsi 20% panjang kanstin (hanya di titik inlet) — validasi DED.' },
        { id: 'c-pi-lampu', name: 'Instalasi Lampu Taman Plaza (Kabel NYM)', category: '04. KANSTIN', unit: 'titik', calculationRule: 'Math.ceil(paving_area / 150)', variables: ['paving_area'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM, 1 titik per 150 m2.' }
      ],
      assumptions: ['Pemadatan subgrade timbris 20 cm diasumsikan perlu; bila tanah dasar sudah padat, item ini tidak perlu.', 'Subbase dinaikkan dari Kelas B ke Kelas A mengikuti kode kanonis E.1 (E.3 tidak ada di kanonis).', 'Kanstin kanonis 7.1.2.1 berukuran 10x20x40 cm; kanstin template 15x30x40 cm memakai padanan ini — selisih dimensi dicatat.', 'Penampang tali air asumsi 0,15 m3 per m\' (validasi DED).', 'Grill hanya di titik inlet (20% panjang kanstin); sumur resapan 1 per 200 m2; bollard & lampu taman 1 per 150 m2.'],
      exclusions: ['Pasir alas — tidak ada kode kanonis; harga referensi.', 'Paving block / conblock interlocking — tidak ada kode kanonis; harga referensi.', 'Coating water repellent — tidak ada kode kanonis; harga referensi.', 'Furnitur plaza (bangku, tempat sampah) dan drainase luar kawasan di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // D2. SDA & IRIGASI (Tambahan: Box Culvert, Retention Pond)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('SDA-BOX-CULVERT', {
      id: 'SDA-BOX-CULVERT',
      name: 'Gorong-gorong Box Culvert Beton Precast',
      category: 'SDA_IRIGASI',
      subcategory: 'Drainase Perkotaan',
      description: 'Pemasangan saluran drainase silang (cross-drain) box culvert beton precast 200x200 cm K-350 komplit sayap wingwall.',
      badge: 'Box Culvert',
      icon: 'Droplets',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'culvert_length', key: 'culvert_length', label: 'Panjang Gorong-gorong Box', type: 'NUMBER', unit: 'm', required: true, defaultValue: 24, min: 4, max: 200, group: 'dimensions' },
        { id: 'culvert_span_m', key: 'culvert_span_m', label: 'Bentang Dalam (Span)', type: 'NUMBER', unit: 'm', required: false, defaultValue: 2.0, min: 1.0, max: 4.0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-bc-galian', name: 'Galian Tanah Struktur Gorong-gorong Kedalaman s/d 3m', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'culvert_length * 3.5 * 2.5', variables: ['culvert_length'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Harga lama Rp88.500 dipertahankan sebagai fallback.' },
        { id: 'c-bc-lc', name: 'Lantai Kerja Beton f\'c 7,5 MPa t=10 cm', category: '02. LANTAI KERJA', unit: 'm3', calculationRule: 'culvert_length * 3.0 * 0.10', variables: ['culvert_length'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Spesifikasi lama "Lean Concrete" tanpa grade disesuaikan ke f\'c 7,5 (seri kanonis terendah). Fallback = HSP kanonis.' },
        { id: 'c-bc-box', name: 'Pemasangan Box Culvert Precast 200x200 cm K-350 Komplit Joint', category: '03. PEMASANGAN BOX', unit: 'm1', calculationRule: 'culvert_length', variables: ['culvert_length'], ahspCode: '8.3.1.7', unitPrice: 6010388, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.3.1.7 Box Culvert 200x200x100 + lantai kerja fc 10 — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness). Harga memakai HSP kanonis 6.010.388/m\' sebagai fallback; harga lama 2.850.000/m\' adalah supply precast tanpa lantai kerja/tulangan/bekisting. Bila DED menetapkan ukuran lain: 40x40 = 8.3.1.1, 50x50 = 8.3.1.2, 100x100 = 8.3.1.5.' },
        { id: 'c-bc-urugan', name: 'Urugan Kembali & Pemadatan Timbunan Gorong-gorong', category: '04. URUGAN KEMBALI', unit: 'm3', calculationRule: 'culvert_length * 2.5 * 1.5', variables: ['culvert_length'], ahspCode: '1.3.1.1', unitPrice: 85000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.3.1.1 urugan kembali galian. Harga lama Rp85.000 dipertahankan sebagai fallback (HSP 60.500). Nama lama "Urugan Pasir/Agregat Pilihan" diubah — supply agregat pilihan di luar kode ini.' },
        { id: 'c-bc-wingwall', name: 'Dinding Sayap (Wingwall) & Headwall Pasangan Batu Kali', category: '05. SAYAP WINGWALL', unit: 'm3', calculationRule: '18.0', variables: [], ahspCode: '2.2.2.1.3', unitPrice: 1098009, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: tidak ada kode kanonis dinding pasangan batu kali khusus; padanan terdekat 2.2.2.1.3 pondasi batu belah mortar M 17,5 semi mekanis (teknik & material sama) — preseden DRN-STORM-CULVERT katalog-180. Harga lama Rp890.000 dipertahankan sebagai fallback (HSP 1.098.009).' },
        { id: 'c-bc-siar', name: 'Finishing Siar Pasangan Batu Wingwall 1SP:2PP', category: '05. SAYAP WINGWALL', unit: 'm2', calculationRule: '24.0', variables: [], ahspCode: '2.7.4', unitPrice: 74818, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.7.4 finishing siar pasangan batu kali 1SP:2PP. Luas siar asumsi 24 m2 (dinding sayap + headwall) — validasi DED.' },
        { id: 'c-bc-geotextile', name: 'Geotekstil Pelindung Timbunan (Tipis, Manual)', category: '04. URUGAN KEMBALI', unit: 'm2', calculationRule: 'culvert_length * 3.0', variables: ['culvert_length'], ahspCode: '1.5.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.5.1 geotekstil tipis. Luas asumsi 3,0 m lebar lapis geotekstil sepanjang gorong-gorong.' },
        { id: 'c-bc-guard', name: 'Pagar Pengaman Pipa Besi Galvanis Headwall', category: '05. SAYAP WINGWALL', unit: 'm1', calculationRule: '16.0', variables: [], ahspCode: 'A.8.1.2.1', unitPrice: 450000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: pagar pengaman pipa galvanis terpasang tidak ada kode kanonisnya (1.1.1.6 hanya panel beton pracetak, bukan railing pipa) — tetap REFERENCE dengan harga paket lama.' },
        { id: 'c-bc-curing', name: 'Perawatan Beton Headwall (Penggenangan 4 Hari)', category: '05. SAYAP WINGWALL', unit: 'm2', calculationRule: '24.0', variables: [], ahspCode: '2.2.1.9.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.9.1 perawatan beton penggenangan 4 hari. Luas asumsi 24 m2 mengikuti luas siar headwall.' },
        { id: 'c-bc-papan', name: 'Papan Nama Proyek 0,8x1,2 m', category: '01. GALIAN TANAH', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek — lingkup standar paket pekerjaan umum.' }
      ],
      assumptions: ['Box culvert 200x200 cm mengikuti parameter culvert_span_m default 2,0 m; bila DED menetapkan ukuran lain, ganti kode ke 8.3.1.1 (40x40) / 8.3.1.2 (50x50) / 8.3.1.5 (100x100).', 'Wingwall pasangan batu memakai padanan kanonis pondasi batu belah 2.2.2.1.3 (tidak ada kode dinding pasangan batu kali khusus).', 'Harga box memakai HSP kanonis 6.010.388/m\' sebagai fallback (komposisi PARTIAL 6/7); harga lama 2.850.000/m\' adalah supply precast tanpa lantai kerja/tulangan/bekisting.', 'Luas siar & curing headwall asumsi 24 m2; geotekstil selebar 3,0 m sepanjang gorong-gorong.'],
      exclusions: ['Pagar pengaman pipa galvanis — tidak ada kode kanonis; harga referensi.', 'Pembebasan lahan dan pekerjaan jalan di atas gorong-gorong di luar lingkup template ini.', 'Urugan agregat pilihan (bukan urugan tanah kembali) di luar kode 1.3.1.1.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('SDA-RETENTION-POND', {
      id: 'SDA-RETENTION-POND',
      name: 'Kolam Retensi Pengendali Banjir & Tanggul',
      category: 'SDA_IRIGASI',
      subcategory: 'Pengendali Banjir & Bangunan Air',
      description: 'Pengerukan kolam retensi penampung air hujan kapasitas 5000 m³ komplit tanggul tanah dipadatkan dan pintu air.',
      badge: 'Kolam Retensi',
      icon: 'Droplets',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'pond_volume_m3', key: 'pond_volume_m3', label: 'Volume Tampungan Kolam', type: 'NUMBER', unit: 'm³', required: true, defaultValue: 5000, min: 500, max: 100000, group: 'dimensions' },
        { id: 'dyke_length', key: 'dyke_length', label: 'Panjang Tanggul Keliling', type: 'NUMBER', unit: 'm', required: false, defaultValue: 300, min: 50, group: 'dimensions' }
      ],
      components: [
        { id: 'c-rp-excav', name: 'Galian Tanah Kolam Retensi Menggunakan Excavator', category: '01. GALIAN TANAH', unit: 'm3', calculationRule: 'pond_volume_m3', variables: ['pond_volume_m3'], ahspCode: 'A.2.3.1.1', unitPrice: 48500, detailLevel: 'STANDARD' },
        { id: 'c-rp-dyke', name: 'Tanggul Tanah Dipadatkan Menggunakan Vibro Roller', category: '02. TANGGUL', unit: 'm3', calculationRule: 'dyke_length * 4.0 * 2.0', variables: ['dyke_length'], ahspCode: 'A.2.3.1.9', unitPrice: 38000, detailLevel: 'STANDARD' },
        // Professional additions
        { id: 'c-rp-stone', name: 'Pasangan Batu Kali Penguat Lereng Tanggul Mortar 1:4', category: '03. PERKUATAN TEBING', unit: 'm3', calculationRule: 'dyke_length * 2.5 * 0.3', variables: ['dyke_length'], ahspCode: 'SDA.2.1.2', unitPrice: 890000, detailLevel: 'PROFESSIONAL' },
        // Comprehensive additions
        { id: 'c-rp-fence', name: 'Pagar Keliling Pengaman Kolam BRC Galvanis', category: '04. PENGAMAN', unit: 'm1', calculationRule: 'dyke_length', variables: ['dyke_length'], ahspCode: 'A.8.1.2.1', unitPrice: 350000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // E2. GEDUNG (Tambahan: Serbaguna & Renovasi Kantor)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-HALL-SERBAGUNA', {
      id: 'BLD-HALL-SERBAGUNA',
      name: 'Gedung Pertemuan & Serbaguna Bentang Lebar',
      category: 'GEDUNG',
      subcategory: 'Fasilitas Umum & Serbaguna',
      description: 'Pembangunan gedung serbaguna berkapasitas 500-1000 orang dengan struktur baja bentang bebas (clear span 24m) dan fasilitas lengkap.',
      badge: 'Serbaguna',
      icon: 'Building2',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Lantai Total', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 800, min: 200, max: 10000, group: 'dimensions' },
        { id: 'span_width', key: 'span_width', label: 'Bentang Bebas Rangka Baja (Span)', type: 'NUMBER', unit: 'm', required: false, defaultValue: 24, min: 12, max: 50, group: 'dimensions' }
      ],
      components: [
        { id: 'c-h-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Gedung', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'building_area * 1.2', variables: ['building_area'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Nama lama menyebut bowplank — bowplank diurai sebagai item sendiri (c-h-bowplank). Harga lama Rp18.500 dipertahankan sebagai fallback.' },
        { id: 'c-h-bowplank', name: 'Pemasangan Bowplank & Pengukuran Titik As Gedung', category: '01. PERSIAPAN', unit: 'm1', calculationRule: 'Math.sqrt(building_area) * 4 + 4', variables: ['building_area'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 pemasangan bowplank. Panjang asumsi keliling tapak + 4 m. Fallback = HSP kanonis.' },
        { id: 'c-h-galian', name: 'Galian Tanah Pondasi Footplate', category: '02. PONDASI', unit: 'm3', calculationRule: 'building_area * 0.08 * 3', variables: ['building_area'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Volume asumsi 3x volume beton pondasi. Item baru.' },
        { id: 'c-h-pondasi', name: 'Pondasi Footplate & Pedestal Beton f\'c 21 MPa', category: '02. PONDASI', unit: 'm3', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama "K-300" diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21 — preseden G5 hotel) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-h-tulangan-pondasi', name: 'Penulangan Pondasi BjTP < 12 mm', category: '02. PONDASI', unit: 'kg', calculationRule: 'building_area * 0.08 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-h-bek-pondasi', name: 'Bekisting Pondasi Footplate', category: '02. PONDASI', unit: 'm2', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pondasi footplate). Koefisien 0,2 m2 per m2 luas lantai — asumsi tipikal, validasi QS.' },
        { id: 'c-h-steel', name: 'Struktur Rangka Baja WF Kuda-Kuda Bentang 24 m', category: '03. STRUKTUR BAJA', unit: 'kg', calculationRule: 'building_area * 28.0', variables: ['building_area'], ahspCode: '2.3.1.1', unitPrice: 36000, detailLevel: 'STANDARD', materialCategory: 'BAJA_WF', defaultMaterialId: 'MAT-BAJ-WF-GG', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.1 pabrikasi & ereksi baja profil — komposisi PARTIAL 6/7 (terhitung terverifikasi untuk readiness); harga memakai fallback Rp36.000/kg. Bentang mengikuti parameter span_width (default 24 m).' },
        { id: 'c-h-murbaut', name: 'Mur & Baut Sambungan Rangka Baja', category: '03. STRUKTUR BAJA', unit: 'kg', calculationRule: 'building_area * 28.0 * 0.05', variables: ['building_area'], ahspCode: '2.3.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.3 mur & baut. Koefisien 5% berat baja profil (asumsi tipikal sambungan).' },
        { id: 'c-h-catbaja', name: 'Pengecatan Baja Meni Besi Rangka Atap', category: '03. STRUKTUR BAJA', unit: 'm2', calculationRule: 'building_area * 28.0 * 0.05', variables: ['building_area'], ahspCode: '3.8.16', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.16 cat baja meni besi. Luas permukaan baja asumsi 0,05 m2 per kg baja profil.' },
        { id: 'c-h-roof', name: 'Atap Spandek Zincalume 0,40 mm (Metal Menerus)', category: '04. ATAP', unit: 'm2', calculationRule: 'building_area * 1.25', variables: ['building_area'], ahspCode: '3.1.3.8', unitPrice: 135600, detailLevel: 'STANDARD', materialCategory: 'SPANDEK', defaultMaterialId: 'MAT-ATP-SPANDEK-35', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.1.3.8 atap metal menerus tebal 0,4 mm. Spesifikasi lama "0,35 mm + foil peredam" disesuaikan ke 0,40 mm mengikuti kode kanonis (foil peredam panas di luar kode ini). Harga lama Rp115.000 dipertahankan sebagai fallback (HSP 135.600).' },
        { id: 'c-h-floor', name: 'Lantai Granit Tile 60x60 cm High Traffic', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '3.9.5.3', unitPrice: 295000, detailLevel: 'STANDARD', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.5.3 lantai granit 60x60 cm. Harga lama Rp295.000 dipertahankan sebagai fallback (HSP 179.792).' },
        { id: 'c-h-dinding', name: 'Dinding Bata Ringan t=10 cm (Dinding Keliling & Ruang Penunjang)', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.6', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas asumsi 0,6 m2 per m2 luas lantai (dinding keliling + ruang penunjang). Fallback = HSP kanonis.' },
        { id: 'c-h-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 1.2', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru — template lama tidak punya plesteran.' },
        { id: 'c-h-kloset', name: 'Kloset Duduk Monoblok Toilet Hall', category: '06. SANITAIR', unit: 'buah', calculationRule: '8', variables: [], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 8 buah mengikuti paket toilet lama (diurai dari lump "kloset, urinoir, wastafel"). Fallback = HSP kanonis.' },
        { id: 'c-h-lampu', name: 'Instalasi Titik Lampu Hall', category: '07. MEP', unit: 'titik', calculationRule: 'building_area * 0.15', variables: ['building_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,15 titik/m2.' },
        { id: 'c-h-acoustic', name: 'Plafon Akustik & Dinding Peredam Suara Hall', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.85', variables: ['building_area'], ahspCode: '3.5.1.1', unitPrice: 125000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.1.1 plafon akustik 30x30 cm. Harga lama Rp125.000 dipertahankan sebagai fallback (HSP 106.700).' },
        { id: 'c-h-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 1.2', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-h-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Luas asumsi 0,9 m2 per m2 luas lantai. Fallback = HSP kanonis.' },
        { id: 'c-h-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.3', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Luas asumsi 0,3 m2 per m2 luas lantai. Fallback = HSP kanonis.' },
        { id: 'c-h-keramik-km', name: 'Lantai Keramik Homogeneous Tile 40x40 cm Toilet', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.9.4.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 40x40 cm. Luas toilet asumsi 5% luas hall.' },
        { id: 'c-h-wastafel', name: 'Wastafel Cuci Tangan Toilet Hall', category: '06. SANITAIR', unit: 'buah', calculationRule: '8', variables: [], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 8 buah (diurai dari paket toilet lump lama).' },
        { id: 'c-h-urinoir', name: 'Urinoir Pria Toilet Hall', category: '06. SANITAIR', unit: 'buah', calculationRule: '4', variables: [], ahspCode: '3.18.4.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.4.1 urinoir. Jumlah 4 buah (diurai dari paket toilet lump lama).' },
        { id: 'c-h-floordrain', name: 'Floor Drain Stainless Toilet Hall', category: '06. SANITAIR', unit: 'buah', calculationRule: '8', variables: [], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 8 buah.' },
        { id: 'c-h-kran', name: 'Kran Air 1/2 inch / 3/4 inch Toilet Hall', category: '06. SANITAIR', unit: 'buah', calculationRule: '8', variables: [], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 8 buah.' },
        { id: 'c-h-stopkontak', name: 'Instalasi Stop Kontak Hall', category: '07. MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 50) + 2', variables: ['building_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 50 m2 + 2.' },
        { id: 'c-h-kusen', name: 'Kusen Aluminium Bukaan Hall', category: '05. FINISHING', unit: 'm1', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,2 m per m2 luas lantai.' },
        { id: 'c-h-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.1', variables: ['building_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 10% luas lantai.' },
        { id: 'c-h-pintu-kaca', name: 'Pintu Kaca 6 mm Rangka Aluminium (Pintu Masuk Hall)', category: '05. FINISHING', unit: 'm2', calculationRule: '4 * 2.4', variables: [], ahspCode: '3.11.1.5', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.5 pintu kaca 6 mm rangka aluminium. Luas 4 pintu x 2,4 m2 (1,2 x 2,0 m).' },
        { id: 'c-h-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '06. SANITAIR', unit: 'm1', calculationRule: '20', variables: [], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 20 m (jaringan toilet hall 1 lantai).' },
        { id: 'c-h-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '06. SANITAIR', unit: 'm1', calculationRule: '16', variables: [], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 16 m (jaringan toilet hall 1 lantai).' },
        { id: 'c-h-talang', name: 'Talang Datar / Jurai Atap Seng', category: '04. ATAP', unit: 'm1', calculationRule: 'Math.sqrt(building_area) * 4', variables: ['building_area'], ahspCode: '3.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.3.1 talang datar/jurai seng. Panjang asumsi keliling tapak.' },
        { id: 'c-h-partisi', name: 'Partisi Gypsumboard 12 mm Ruang Ganti & Panitia', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '3.6.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.6.1 partisi gypsumboard 12 mm. Luas asumsi 20% luas hall (ruang ganti + panitia).' },
        { id: 'c-h-ac', name: 'AC Split Wall 12.000 BTUH Hall', category: '07. MEP', unit: 'unit', calculationRule: '6', variables: [], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Tata udara memakai AC split wall (bukan AC cassette standing floor 5 PK seperti item lama — tidak ada kode kanonis AC cassette 5 PK). Jumlah 6 unit dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-h-sound', name: 'Sound System Controller (Mixer Pre Amp-Equalizer)', category: '07. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.4.3.6', unitPrice: 438042, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.3.6 system controller (mixer pre amp-equalizer). Hanya unit controller — speaker & amplifier di luar kode ini.' },
        { id: 'c-h-cctv', name: 'Instalasi CCTV Hall', category: '07. MEP', unit: 'titik', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-h-fire', name: 'Instalasi Fire Alarm Smoke Detector Addressable', category: '07. MEP', unit: 'titik', calculationRule: 'Math.ceil(building_area / 70)', variables: ['building_area'], ahspCode: '5.4.1.18', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.18 detector addressable. Kepadatan 1 per 70 m2 (pola MEP-COMPLETE-PKG G5).' },
        { id: 'c-h-hydrant', name: 'Hydrant Pillar Luar Hall', category: '07. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.6.2.3', unitPrice: 5071500, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.3 hydrant pillar. Fallback = HSP kanonis.' },
        { id: 'c-h-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '07. MEP', unit: 'buah', calculationRule: '4', variables: [], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 buah.' },
        { id: 'c-h-genset', name: 'Genset Silent 400 kVA (Backup Esensial Hall)', category: '07. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-h-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '07. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-h-marmer', name: 'Lantai Marmer 100x100 Area Panggung (Aksen)', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen area panggung 5% luas (bukan pengganti granit). Fallback = HSP kanonis.' },
        { id: 'c-h-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Hall', category: '05. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.3', variables: ['building_area'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas lantai (halaman sekitar tapak).' },
        { id: 'c-h-sumur', name: 'Sumur Resapan Air Hujan Halaman Hall', category: '07. MEP', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-h-lampu-taman', name: 'Instalasi Lampu Taman Halaman Hall (Kabel NYM)', category: '07. MEP', unit: 'titik', calculationRule: 'Math.ceil(building_area / 150)', variables: ['building_area'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM. Fallback = HSP kanonis.' },
        { id: 'c-h-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '05. FINISHING', unit: 'm2', calculationRule: 'Math.sqrt(building_area) * 4 * 2.0', variables: ['building_area'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-h-tandon', name: 'Tandon Air Toren 0,7 m3', category: '06. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.7', unitPrice: 1288045, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.7 tangki toren 0,7 m3. Fallback = HSP kanonis.' },
        { id: 'c-h-pompa', name: 'Pompa Transfer Air Bersih 150 lpm', category: '06. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.1', unitPrice: 1433426, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.1 pompa transfer 150 lpm. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Struktur pondasi memakai f\'c 21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300 diturunkan — butuh validasi owner/QS.', 'Tulangan pondasi 120 kg/m3; mur & baut 5% berat baja; luas permukaan baja 0,05 m2/kg — koefisien tipikal, validasi QS.', 'Atap spandek disesuaikan 0,35 mm -> 0,40 mm mengikuti kode kanonis 3.1.3.8 (foil peredam panas di luar kode ini).', 'Toilet hall 8 kloset + 8 wastafel + 4 urinoir (diurai dari paket lump lama).', 'AC memakai split wall 12.000 BTUH (bukan cassette standing floor 5 PK — tidak ada kode kanonisnya).', 'Marmer hanya aksen panggung 5% luas; partisi gypsum hanya ruang ganti & panitia 20% luas.'],
      exclusions: ['Foil peredam panas atap di luar kode atap 3.1.3.8.', 'Kursi hall, panggung kayu, dan dapur katering di luar lingkup template ini.', 'Desain struktur baja (bentang 24 m) final oleh perencana struktur — template ini memakai koefisien tipikal 28 kg/m2.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('BLD-RENOV-OFFICE', {
      id: 'BLD-RENOV-OFFICE',
      name: 'Renovasi Fit-Out Interior Ruang Kantor',
      category: 'GEDUNG',
      subcategory: 'Renovasi Gedung',
      description: 'Renovasi dan interior fit-out ruang kantor: partisi kaca aluminium, karpet tile, drop ceiling, tata udara HVAC, dan data LAN.',
      badge: 'Fit-Out',
      icon: 'Building2',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'floor_area', key: 'floor_area', label: 'Luas Lantai yang Direnovasi', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 400, min: 50, max: 5000, group: 'dimensions' },
        { id: 'num_workstations', key: 'num_workstations', label: 'Jumlah Titik Workstation', type: 'NUMBER', required: false, defaultValue: 30, min: 5, max: 200, group: 'general' }
      ],
      components: [
        { id: 'c-ro-demo', name: 'Pembongkaran Partisi & Karpet Lama serta Pembersihan Puing', category: '01. PEMBONGKARAN', unit: 'm2', calculationRule: 'floor_area', variables: ['floor_area'], ahspCode: 'A.2.1.1.1', unitPrice: 35000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: pembongkaran tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-ro-glass', name: 'Partisi Kaca Frameless Tempered 12 mm & Kusen Aluminium', category: '02. PARTISI RUANGAN', unit: 'm2', calculationRule: 'floor_area * 0.4', variables: ['floor_area'], ahspCode: 'A.4.6.1.1', unitPrice: 450000, detailLevel: 'STANDARD', priceNote: 'G7 2026-11-30: partisi kaca frameless 12 mm tidak ada padanan kanonisnya (3.11.1.5 adalah pintu kaca 6 mm rangka aluminium, bukan partisi frameless) — tetap REFERENCE dengan harga pasar lama.' },
        { id: 'c-ro-floor', name: 'Pemasangan Karpet Tile Heavy Traffic 50x50 cm Komplit Lem', category: '03. FINISHING LANTAI', unit: 'm2', calculationRule: 'floor_area * 0.9', variables: ['floor_area'], ahspCode: '3.9.9.2', unitPrice: 285000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.2 lantai karpet. Harga lama Rp285.000 dipertahankan sebagai fallback (HSP 131.191).' },
        { id: 'c-ro-ceiling', name: 'Plafon Gypsum Drop Ceiling & LED Strip Lighting', category: '04. PLAFON', unit: 'm2', calculationRule: 'floor_area * 0.9', variables: ['floor_area'], ahspCode: '3.5.2.1', unitPrice: 95000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. LED strip di luar kode ini (lihat c-ro-downlight). Harga lama Rp95.000 dipertahankan sebagai fallback (HSP 51.980).' },
        { id: 'c-ro-paint', name: 'Pengecatan Dinding Interior 2 Lapis Warna Desain', category: '05. FINISHING CAT', unit: 'm2', calculationRule: 'floor_area * 1.5', variables: ['floor_area'], ahspCode: '3.8.11.1', unitPrice: 42000, detailLevel: 'PROFESSIONAL', materialCategory: 'CAT_INTERIOR', defaultMaterialId: 'MAT-CAT-NIP-INT', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.11.1 cat tembok lama interior (renovasi — pengecatan ulang dinding eksisting). Harga lama Rp42.000 dipertahankan sebagai fallback (HSP 56.371).' },
        { id: 'c-ro-plester', name: 'Perbaikan Plesteran Dinding Mortar 1:4 (Tambal)', category: '05. FINISHING CAT', unit: 'm2', calculationRule: 'floor_area * 0.3', variables: ['floor_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Luas tambal asumsi 30% luas lantai. Item baru.' },
        { id: 'c-ro-aci', name: 'Acian Dinding Semen Instan Halus (Perbaikan)', category: '05. FINISHING CAT', unit: 'm2', calculationRule: 'floor_area * 0.3', variables: ['floor_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Luas tambal asumsi 30% luas lantai. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ro-lan-utp', name: 'Instalasi Kabel Data LAN Cat6 + Conduit per Workstation', category: '06. MEP & DATA', unit: 'm1', calculationRule: 'num_workstations * 2 * 25', variables: ['num_workstations'], ahspCode: '5.1.1.10.1', unitPrice: 17094, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.1.10.1 kabel UTP CAT 6 + conduit. Dipecah dari item lump lama (titik data + stop kontak): 2 titik/workstation x 25 m/titik (pola G5 MEP-DATA-NETWORK). Fallback = HSP kanonis.' },
        { id: 'c-ro-stopkontak', name: 'Instalasi Stop Kontak Workstation', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'num_workstations * 2', variables: ['num_workstations'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Dipecah dari item lump lama: 2 stop kontak/workstation.' },
        { id: 'c-ro-lampu', name: 'Instalasi Titik Lampu Kantor', category: '06. MEP & DATA', unit: 'titik', calculationRule: 'floor_area * 0.15', variables: ['floor_area'], ahspCode: '5.3.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,15 titik/m2. Item baru.' },
        { id: 'c-ro-mcb', name: 'MCB Box Panel Distribusi Lantai', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 200)', variables: ['floor_area'], ahspCode: '5.1.2.24', unitPrice: 553905, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.24 MCB Box. Jumlah asumsi 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-patch', name: 'Patch Panel 24 Port per 24 Titik Data', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(num_workstations * 2 / 24)', variables: ['num_workstations'], ahspCode: '5.4.5.9', unitPrice: 710908, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.5.9 patch panel 24 port. Fallback = HSP kanonis.' },
        { id: 'c-ro-wifi', name: 'Wifi Access Point (Wifi 6 Radius 50 m)', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 150)', variables: ['floor_area'], ahspCode: '5.4.5.10', unitPrice: 1748483, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.5.10 wifi access point. Jumlah asumsi 1 per 150 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-ups', name: 'UPS 2 kVA (Inverter, Rectifier, Battery Backup 15 menit)', category: '06. MEP & DATA', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.4.1.37', unitPrice: 4494336, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.37 UPS 2 kVA. Fallback = HSP kanonis.' },
        { id: 'c-ro-exhaust', name: 'Titik Kabel Power Exhaust Fan', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 100)', variables: ['floor_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 100 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-ac', name: 'AC Split Wall 12.000 BTUH Ruang Kantor', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 30)', variables: ['floor_area'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah asumsi 1 per 30 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-kloset', name: 'Kloset Duduk Monoblok Toilet Kantor (Perbaikan)', category: '06. MEP & DATA', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 2 buah (toilet kantor direnovasi). Fallback = HSP kanonis.' },
        { id: 'c-ro-wastafel', name: 'Wastafel Cuci Tangan Toilet Kantor', category: '06. MEP & DATA', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 2 buah.' },
        { id: 'c-ro-keramik-dinding', name: 'Dinding Keramik Toilet 20x20 cm', category: '05. FINISHING CAT', unit: 'm2', calculationRule: 'floor_area * 0.05', variables: ['floor_area'], ahspCode: '3.10.1.4', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 5% luas lantai (dinding toilet).' },
        { id: 'c-ro-floordrain', name: 'Floor Drain Stainless Toilet Kantor', category: '06. MEP & DATA', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 2 buah.' },
        { id: 'c-ro-pintu', name: 'Pintu uPVC Lebar 80 cm Toilet Kantor', category: '02. PARTISI RUANGAN', unit: 'm2', calculationRule: '4 * 1.6', variables: [], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 4 daun x 1,6 m2/daun (pola G5 FIN-KITCHEN-BATH).' },
        { id: 'c-ro-card', name: 'Access Control Door RFID & Face Recognition Pintu Masuk', category: '06. MEP & DATA', unit: 'titik', calculationRule: '2', variables: [], ahspCode: 'A.6.1.2.1', unitPrice: 6500000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: access control RFID/face recognition tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga paket lama.' },
        { id: 'c-ro-cctv', name: 'Instalasi CCTV Ruang Kantor', category: '06. MEP & DATA', unit: 'titik', calculationRule: 'Math.ceil(floor_area / 100)', variables: ['floor_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-ro-smoke', name: 'Smoke Detector Konvensional Ruang Kantor', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 70)', variables: ['floor_area'], ahspCode: '5.4.1.10', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Kepadatan 1 per 70 m2 (pola MEP-COMPLETE-PKG G5).' },
        { id: 'c-ro-sensor-gerak', name: 'Sensor Gerak Otomatis Lampu', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 100)', variables: ['floor_area'], ahspCode: '5.3.2.2', unitPrice: 106843, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.2.2 sensor gerak. Jumlah asumsi 1 per 100 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-sensor-cahaya', name: 'Sensor Cahaya Otomatis Lampu', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 150)', variables: ['floor_area'], ahspCode: '5.3.2.1', unitPrice: 97284, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.2.1 sensor cahaya. Jumlah asumsi 1 per 150 m2. Fallback = HSP kanonis.' },
        { id: 'c-ro-panel-ac', name: 'Panel Power AC per Lantai', category: '06. MEP & DATA', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.19', unitPrice: 2246777, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.19 panel power AC (VRF/DX system). Fallback = HSP kanonis.' },
        { id: 'c-ro-downlight', name: 'Downlight LED 5 inch 14,5 Watt', category: '06. MEP & DATA', unit: 'unit', calculationRule: 'Math.ceil(floor_area / 15)', variables: ['floor_area'], ahspCode: '5.3.1.3', unitPrice: 126324, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.3 downlight 5 inch 14,5 W LED. Jumlah asumsi 1 per 15 m2. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Pengecatan memakai kode tembok lama interior 3.8.11.1 (renovasi — pengecatan ulang dinding eksisting).', 'Titik data LAN dipecah: kabel UTP 25 m/titik (pola G5) + stop kontak terpisah; 2 titik/workstation.', 'Perbaikan plester & acian hanya area tambal (30% luas lantai); toilet yang direnovasi 2 kloset + 2 wastafel.', 'AC 1 per 30 m2; downlight 1 per 15 m2; CCTV 1 per 100 m2; smoke detector 1 per 70 m2; wifi AP 1 per 150 m2.'],
      exclusions: ['Pembongkaran — tidak ada kode kanonis; harga referensi.', 'Partisi kaca frameless 12 mm — tidak ada padanan kanonis; harga referensi.', 'Access control RFID/face recognition — tidak ada kode kanonis; harga referensi.', 'Furnitur kantor (meja, kursi, lemari) dan struktur bangunan eksisting di luar lingkup template ini.', 'LED strip lighting plafon di luar kode plafon gypsum 3.5.2.1 (lihat downlight).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // F2. BANGUNAN TINGGI (Tambahan: Apartemen Mid-Rise)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-APARTMENT-MIDRISE', {
      id: 'BLD-APARTMENT-MIDRISE',
      name: 'Apartemen Mid-Rise 6 Lantai',
      category: 'BANGUNAN_TINGGI',
      subcategory: 'Apartemen Mid-Rise',
      description: 'Estimasi struktur dan arsitektur gedung hunian apartemen 6 lantai dengan 60 unit tipikal studio/2BR dan 2 unit lift.',
      badge: 'Apartemen',
      icon: 'Building',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'total_floors', key: 'total_floors', label: 'Jumlah Lantai Hunian', type: 'NUMBER', required: true, defaultValue: 6, min: 4, max: 12, group: 'dimensions' },
        { id: 'units_per_floor', key: 'units_per_floor', label: 'Jumlah Unit per Lantai', type: 'NUMBER', required: true, defaultValue: 10, min: 4, max: 30, group: 'general' },
        { id: 'unit_area_m2', key: 'unit_area_m2', label: 'Luas Rata-Rata per Unit', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 36, min: 21, max: 80, group: 'dimensions' }
      ],
      components: [
        { id: 'c-ap-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Apartemen', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors * 1.3', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas tapak (luas total / jumlah lantai) x 1,3. Item baru.' },
        { id: 'c-ap-galian', name: 'Galian Tanah Pondasi Bored Pile', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors * 0.45', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru.' },
        { id: 'c-ap-sub', name: 'Pondasi Bored Pile & Pile Cap Beton f\'c 21 MPa', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.12', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama "K-350" diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21 — preseden G5 hotel) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-ap-tulangan-pondasi', name: 'Penulangan Pondasi BjTP < 12 mm', category: '01. STRUKTUR BAWAH', unit: 'kg', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.12 * 120', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-ap-bek-pondasi', name: 'Bekisting Pile Cap', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.1', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pile cap). Koefisien 0,1 m2 per m2 luas total — asumsi tipikal, validasi QS.' },
        { id: 'c-ap-super', name: 'Kolom Balok & Pelat Lantai Beton Bondek f\'c 20 MPa', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.28', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Spesifikasi lama "K-300" diturunkan ke f\'c 20 terdekat — validasi owner/QS. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-ap-tulangan-super', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '02. STRUKTUR UTAMA', unit: 'kg', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.28 * 120', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-ap-bek-kolom', name: 'Bekisting Kolom', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.9', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-ap-bek-balok', name: 'Bekisting Balok', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 1.1', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-ap-bek-plat', name: 'Bekisting Pelat Lantai', category: '02. STRUKTUR UTAMA', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * ((total_floors - 1) / total_floors)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai antar (di luar lantai dasar).' },
        { id: 'c-ap-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'total_floors * 2.5', variables: ['total_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-ap-wall', name: 'Dinding Bata Ringan Kedap Suara & Fasad Luar', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'total_floors * units_per_floor * 50', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.6.4.2', unitPrice: 145000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas 50 m2 per unit dipertahankan. Harga lama Rp145.000 dipertahankan sebagai fallback.' },
        { id: 'c-ap-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 2.2', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru — template lama tidak punya plesteran.' },
        { id: 'c-ap-floor', name: 'Lantai Granit Tile Homogeneous 60x60 cm Unit & Koridor', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 1.15', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.9.5.3', unitPrice: 295000, detailLevel: 'STANDARD', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.5.3 lantai granit 60x60 cm. Harga lama Rp295.000 dipertahankan sebagai fallback (HSP 179.792).' },
        { id: 'c-ap-kloset', name: 'Kloset Duduk Monoblok per Unit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 1 per unit. Fallback = HSP kanonis.' },
        { id: 'c-ap-lampu', name: 'Instalasi Titik Lampu per Unit & Koridor', category: '05. SANITAIR & MEP', unit: 'titik', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.2', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,2 titik/m2.' },
        { id: 'c-ap-dak', name: 'Pelat Dak Beton Atap t=12 cm (f\'c 21 MPa)', category: '02. STRUKTUR UTAMA', unit: 'm3', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors * 0.12', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Pelat dak atap (di luar pelat lantai antar). Fallback = HSP kanonis.' },
        { id: 'c-ap-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 2.2', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ap-plafon', name: 'Plafon Gypsum 9 mm Unit & Koridor', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.9', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.5.2.1', unitPrice: 51980, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Fallback = HSP kanonis.' },
        { id: 'c-ap-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 2.2', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Fallback = HSP kanonis.' },
        { id: 'c-ap-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 * 0.6', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Fallback = HSP kanonis.' },
        { id: 'c-ap-keramik-km', name: 'Lantai Keramik Homogeneous Tile 40x40 cm Kamar Mandi', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * 3.5', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.9.4.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 40x40 cm. Luas KM asumsi 3,5 m2 per unit.' },
        { id: 'c-ap-keramik-dinding', name: 'Dinding Keramik Kamar Mandi 20x20 cm', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * 7', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.10.1.4', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 7 m2 per unit (dinding KM).' },
        { id: 'c-ap-wastafel', name: 'Wastafel Cuci Tangan per Unit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 1 per unit.' },
        { id: 'c-ap-shower', name: 'Shower Set per Kamar Mandi', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.6.9', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.9 shower set. Jumlah 1 per unit.' },
        { id: 'c-ap-floordrain', name: 'Floor Drain Stainless per Unit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 1 per unit.' },
        { id: 'c-ap-kran', name: 'Kran Air 1/2 inch / 3/4 inch per Unit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor * 2', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 2 per unit.' },
        { id: 'c-ap-sink', name: 'Bak Cuci Piring Stainless Dapur per Unit', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.18.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.2.1 bak cuci piring stainless. Jumlah 1 per unit.' },
        { id: 'c-ap-stopkontak', name: 'Instalasi Stop Kontak per Unit', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: 'total_floors * units_per_floor * 4', variables: ['total_floors', 'units_per_floor'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Jumlah 4 per unit.' },
        { id: 'c-ap-kusen', name: 'Kusen Aluminium Bukaan Unit', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'total_floors * units_per_floor * 15', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 15 m per unit.' },
        { id: 'c-ap-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium per Unit', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'total_floors * units_per_floor * 4', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 4 m2 per unit.' },
        { id: 'c-ap-pintu', name: 'Pintu uPVC Lebar 80 cm per Unit', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'total_floors * units_per_floor * 1.6', variables: ['total_floors', 'units_per_floor'], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 1,6 m2 per unit (pola G5).' },
        { id: 'c-ap-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch per Unit', category: '05. SANITAIR & MEP', unit: 'm1', calculationRule: 'total_floors * units_per_floor * 12', variables: ['total_floors', 'units_per_floor'], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 12 m per unit.' },
        { id: 'c-ap-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch per Unit', category: '05. SANITAIR & MEP', unit: 'm1', calculationRule: 'total_floors * units_per_floor * 8', variables: ['total_floors', 'units_per_floor'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 8 m per unit.' },
        { id: 'c-ap-tandon', name: 'Roof Tank Fiberglass Kap. 4 m3', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: 'Math.ceil(total_floors * units_per_floor / 40)', variables: ['total_floors', 'units_per_floor'], ahspCode: '6.1.1.2', unitPrice: 14790990, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.2 roof tank fiberglass 4 m3. Jumlah 1 per 40 unit (pola G5 hotel). Fallback = HSP kanonis.' },
        { id: 'c-ap-pompa', name: 'Pompa Transfer 500 lpm', category: '05. SANITAIR & MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.10', unitPrice: 6081806, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.10 pompa transfer 500 lpm. Fallback = HSP kanonis.' },
        { id: 'c-ap-wp', name: 'Waterproofing Semen Base Kamar Mandi & Dak', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.4.3', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.3 waterproofing semen base. Luas asumsi = luas tapak (KM + dak atap).' },
        { id: 'c-ap-talang', name: 'Talang Datar / Jurai Atap Seng', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'Math.sqrt(total_floors * units_per_floor * unit_area_m2 / total_floors) * 4', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.3.1 talang datar/jurai seng. Panjang asumsi keliling tapak.' },
        { id: 'c-ap-lift', name: 'Pengadaan & Pemasangan Lift Penumpang Passenger Elevator 8 Pax', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: '2', variables: [], ahspCode: 'A.6.1.2.1', unitPrice: 420000000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: lift penumpang tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga arsip Rp420.000.000/unit. Jumlah 2 unit dipertahankan.' },
        { id: 'c-ap-ac', name: 'AC Split Wall 12.000 BTUH per Unit', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: 'total_floors * units_per_floor', variables: ['total_floors', 'units_per_floor'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah 1 per unit. Fallback = HSP kanonis.' },
        { id: 'c-ap-cctv', name: 'Instalasi CCTV Apartemen', category: '06. MEKANIKAL KHUSUS', unit: 'titik', calculationRule: 'Math.ceil(total_floors * units_per_floor * unit_area_m2 / 100)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-ap-fire', name: 'Smoke Detector Konvensional per Unit & Koridor', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: 'total_floors * units_per_floor + Math.ceil(total_floors * units_per_floor * unit_area_m2 / 70)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '5.4.1.10', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Jumlah 1 per unit + 1 per 70 m2 koridor.' },
        { id: 'c-ap-hydrant', name: 'Hydrant Box Indoor per Lantai', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: 'total_floors', variables: ['total_floors'], ahspCode: '5.6.2.4', unitPrice: 1986000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.4 indoor hydrant box. Jumlah 1 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-ap-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(total_floors * units_per_floor * unit_area_m2 / 12)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-ap-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '06. MEKANIKAL KHUSUS', unit: 'buah', calculationRule: 'total_floors * 4', variables: ['total_floors'], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai.' },
        { id: 'c-ap-genset', name: 'Genset Silent 400 kVA (Backup Esensial Apartemen)', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-ap-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-ap-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '06. MEKANIKAL KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Fallback = HSP kanonis.' },
        { id: 'c-ap-marmer', name: 'Lantai Marmer 100x100 Lobby & Lift Hall (Aksen)', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors * 0.1', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen lobby 10% luas tapak (bukan pengganti granit). Fallback = HSP kanonis.' },
        { id: 'c-ap-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Apartemen', category: '04. FINISHING', unit: 'm2', calculationRule: 'total_floors * units_per_floor * unit_area_m2 / total_floors * 0.3', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-ap-sumur', name: 'Sumur Resapan Air Hujan Halaman Apartemen', category: '05. SANITAIR & MEP', unit: 'buah', calculationRule: 'Math.ceil(total_floors * units_per_floor * unit_area_m2 / 300)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-ap-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman Apartemen', category: '06. MEKANIKAL KHUSUS', unit: 'buah', calculationRule: 'Math.ceil(total_floors * units_per_floor * unit_area_m2 / 300)', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-ap-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'Math.sqrt(total_floors * units_per_floor * unit_area_m2 / total_floors) * 4 * 2.0', variables: ['total_floors', 'units_per_floor', 'unit_area_m2'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300/K-350 diturunkan — butuh validasi owner/QS.', 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai; tangga 2,5 m3/lantai — koefisien tipikal G2, validasi QS.', 'Tapak diasumsikan bujur sangkar (luas total / jumlah lantai); pagar & talang memakai keliling tapak asumsi ini.', 'KM 3,5 m2/unit; dinding KM 7 m2/unit; kusen 15 m/unit; jendela 4 m2/unit; pipa bersih 12 m/unit; pipa kotor 8 m/unit.', 'Roof tank 1 per 40 unit (pola G5 hotel); sprinkler 1 per 12 m2; smoke detector 1 per unit + 1 per 70 m2 koridor.', 'Marmer hanya aksen lobby 10% luas tapak.'],
      exclusions: ['Lift penumpang — tidak ada kode kanonis; harga referensi arsip Rp420.000.000/unit.', 'Furnitur & peralatan unit (kitchen set, lemari) di luar lingkup template ini.', 'IPAL / STP komunal di luar lingkup template ini (lihat UTIL-STP-BUILDING).', 'Desain pondasi bored pile final oleh perencana struktur — template ini memakai koefisien tipikal 0,12 m3/m2.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // G2. HOTEL & HOSPITALITY (Tambahan: Boutique Villa, Guest House)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-BOUTIQUE-VILLA', {
      id: 'BLD-BOUTIQUE-VILLA',
      name: 'Boutique Villa Resort Kompak (8 Unit)',
      category: 'HOTEL_HOSPITALITY',
      subcategory: 'Resort & Villa',
      description: 'Pengembangan kawasan boutique resort 8 unit villa privat komplit clubhouse, kolam renang sentral, dan restaurant.',
      badge: 'Boutique Villa',
      icon: 'Hotel',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'num_villas', key: 'num_villas', label: 'Jumlah Unit Villa', type: 'NUMBER', required: true, defaultValue: 8, min: 2, max: 30, group: 'general' },
        { id: 'villa_area_m2', key: 'villa_area_m2', label: 'Luas Bangunan per Unit', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 65, min: 40, max: 150, group: 'dimensions' },
        // G5 (2026-11-30): villa memakai daftar rumah lengkap yang sama
        // (buildStandardHouseComponents, pola G2 HOUSE-VILLA-MODERN).
        // building_area mengikuti konvensi template rumah: luas TOTAL
        // kawasan = 8 × 65 = 520 m2. Bila num_villas/villa_area_m2 diubah,
        // ubah building_area, num_bedrooms & num_bathrooms manual
        // (parameter tidak saling mengikat).
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan Total (num_villas × villa_area_m2)', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 520, min: 80, max: 4500, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: false, defaultValue: 1, min: 1, max: 2, group: 'dimensions' },
        { id: 'num_bedrooms', key: 'num_bedrooms', label: 'Kamar Tidur (2 per Villa)', type: 'NUMBER', required: false, defaultValue: 16, min: 2, max: 60, group: 'general' },
        { id: 'num_bathrooms', key: 'num_bathrooms', label: 'Kamar Mandi (1 per Villa)', type: 'NUMBER', required: false, defaultValue: 8, min: 2, max: 30, group: 'general' },
        { id: 'pool_area', key: 'pool_area', label: 'Luas Kolam Renang Sentral', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 60, min: 20, max: 300, group: 'dimensions' }
      ],
      // G5 (2026-11-30): villa dilengkap mengikuti pola G2 — daftar rumah
      // lengkap (60 komponen, tiap villa = 2 KT + 1 KM) + AC split per villa
      // + kolam renang sentral sebagai item sendiri (diurai dari satu baris
      // lump "kolam 60 m2 @ Rp3,2 jt/m2" yang tak terverifikasi). Item villa
      // lama (prep/struktur/dinding/lantai/sanitair lump) diganti daftar
      // rumah agar pemetaan AHSP & tier-nya sama dengan villa G2.
      components: [
        ...this.buildStandardHouseComponents(520, 1, 8),
        { id: 'c-bv-ac', name: 'AC Split Wall 9.000 BTUH per Villa', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'unit', calculationRule: 'num_villas', variables: ['num_villas'], ahspCode: '5.5.1.4', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED' },
        // Kolam renang sentral sebagai item sendiri — diurai mengikuti pola
        // katalog-180 SPT-SWIMMING-POOL (pola yang sama dengan villa G2).
        { id: 'c-bv-pool-struktur', name: 'Beton Kedap Air Struktur Kolam (Aditif Integral)', category: '06. FASILITAS RESORT', unit: 'm3', calculationRule: 'pool_area * 0.24', variables: ['pool_area'], ahspCode: '2.2.1.5.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Volume asumsi 0,24 m3 per m2 luas kolam (dinding + lantai, pola katalog-180).' },
        { id: 'c-bv-pool-besi', name: 'Penulangan Struktur Kolam BjTP ≥ 12 mm', category: '06. FASILITAS RESORT', unit: 'kg', calculationRule: 'pool_area * 0.24 * 96', variables: ['pool_area'], ahspCode: '2.2.1.1.4', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Koefisien 96 kg/m3 beton kolam (pola katalog-180).' },
        { id: 'c-bv-pool-wp', name: 'Waterproofing Coating Kolam (Kristalin)', category: '06. FASILITAS RESORT', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.4.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi 1,8 × luas kolam (lantai + dinding, kedalaman ±1,5 m).' },
        { id: 'c-bv-pool-finish', name: 'Finishing Keramik Kolam Renang 20x20 cm', category: '06. FASILITAS RESORT', unit: 'm2', calculationRule: 'pool_area * 1.8', variables: ['pool_area'], ahspCode: '3.9.7.3', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'Mosaik tidak ada di katalog kanonis — dipadankan ke keramik artistik 20x20 (3.9.7.3).' },
        { id: 'c-bv-pool-filter', name: 'Sand Filter Kolam Renang Kap. 14 m3/hari', category: '06. FASILITAS RESORT', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.3.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED' }
      ],
      assumptions: [...HOTEL_TEMPLATE_ASSUMPTIONS, 'Villa: 8 unit @ 65 m2, 1 lantai, tiap villa 2 KT + 1 KM; luas total 520 m2 = 8 × 65 (parameter building_area manual — lihat catatan parameter).', 'Kolam renang sentral: struktur beton kedap air 0,24 m3/m2 + tulangan 96 kg/m3 + waterproofing/finishing 1,8 × luas kolam (kedalaman ±1,5 m) — mengikuti pola katalog-180 SPT-SWIMMING-POOL.'],
      exclusions: [...HOTEL_TEMPLATE_EXCLUSIONS, 'Clubhouse & restaurant kawasan: bukan bagian template villa ini (lihat template gedung komersial).', 'Pompa sirkulasi kolam: tidak ada padanan kanonis yang cocok lingkupnya — belum termasuk (hanya sand filter).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // H2. KESEHATAN (Tambahan: Klinik Pratama 2 Lantai)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-HEALTH-CLINIC', {
      id: 'BLD-HEALTH-CLINIC',
      name: 'Klinik Pratama & Rawat Jalan 2 Lantai',
      category: 'KESEHATAN',
      subcategory: 'Klinik Pratama & Puskesmas',
      description: 'Pembangunan gedung klinik pratama 2 lantai dengan ruang poli umum, gigi, tindakan, farmasi, dan laboratorium mini.',
      badge: 'Klinik',
      icon: 'HeartPulse',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan Total', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 450, min: 100, max: 2000, group: 'dimensions' },
        { id: 'num_exam_rooms', key: 'num_exam_rooms', label: 'Jumlah Ruang Pemeriksaan (Poli)', type: 'NUMBER', required: false, defaultValue: 6, min: 2, max: 20, group: 'general' }
      ],
      components: [
        { id: 'c-cl2-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Klinik', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'building_area / 2 * 1.3', variables: ['building_area'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas tapak (luas total / 2 lantai) x 1,3. Item baru.' },
        { id: 'c-cl2-bowplank', name: 'Pengukuran & Bouwplank Klinik', category: '01. PERSIAPAN', unit: 'm1', calculationRule: 'Math.sqrt(building_area / 2) * 4', variables: ['building_area'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 bouwplank. Panjang = keliling tapak (asumsi tapak bujur sangkar). Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cl2-galian', name: 'Galian Tanah Pondasi Klinik', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / 2 * 0.45', variables: ['building_area'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cl2-aanstamp', name: 'Aanstamping Pondasi Batu Belah Klinik', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / 2 * 0.15', variables: ['building_area'], ahspCode: '2.2.2.1.1', unitPrice: 657585, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.2.1.1 aanstamping. Volume asumsi 0,15 m3 per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cl2-lanker', name: 'Lantai Kerja Beton f\'c 7,5 MPa Pondasi Klinik', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / 2 * 0.1', variables: ['building_area'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Tebal lantai kerja asumsi 10 cm. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cl2-pondasi', name: 'Pondasi Footplate Beton f\'c 21 MPa', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Spesifikasi lama K-300 diturunkan ke f\'c 21 — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-cl2-tul-pond', name: 'Penulangan Pondasi BjTP < 12 mm', category: '02. STRUKTUR', unit: 'kg', calculationRule: 'building_area * 0.08 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-cl2-bek-pond', name: 'Bekisting Pondasi Footplate', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pondasi). Koefisien 0,08 m2 per m2 luas total — asumsi tipikal, validasi QS.' },
        { id: 'c-cl2-struktur', name: 'Struktur Beton Kolom Balok f\'c 20 MPa Tahan Gempa', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.24', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Rasio lama 0,24 dipertahankan. Spesifikasi lama K-300 diturunkan ke f\'c 20 — validasi owner/QS. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-cl2-tul-str', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '02. STRUKTUR', unit: 'kg', calculationRule: 'building_area * 0.24 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-cl2-bek-kolom', name: 'Bekisting Kolom Klinik', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-cl2-bek-balok', name: 'Bekisting Balok Klinik', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-cl2-plat', name: 'Pelat Lantai Beton f\'c 21 MPa (Lantai 2)', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area / 2 * 0.12', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Tebal pelat 12 cm; luas = luas lantai 2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-bek-plat', name: 'Bekisting Pelat Lantai 2', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area / 2', variables: ['building_area'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai 2.' },
        { id: 'c-cl2-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '02. STRUKTUR', unit: 'm3', calculationRule: '2 * 2.5', variables: [], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-cl2-dinding', name: 'Dinding Bata Ringan t=10 cm Klinik', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 1.8', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Rasio lama 1,8 dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-cl2-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru.' },
        { id: 'c-cl2-lantai', name: 'Lantai Homogeneous Tile 60x60 cm Ruang Poli & Koridor', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area * 0.85', variables: ['building_area'], ahspCode: '3.9.4.2', unitPrice: 288348, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 60x60 cm. PERUBAHAN SPESIFIKASI: vinyl antibakteri standar medis tidak ada padanan kanonisnya (3.9.9.7 hanya vinyl tile biasa) — homogeneous tile adalah finish medis kanonis terdekat; validasi owner. Fallback = HSP kanonis.' },
        { id: 'c-cl2-kloset', name: 'Kloset Duduk Monoblok Toilet Klinik', category: '05. SANITAIR', unit: 'buah', calculationRule: 'num_exam_rooms + 2', variables: ['num_exam_rooms'], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah = ruang pemeriksaan + 2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-lampu', name: 'Instalasi Titik Lampu Klinik', category: '05. SANITAIR', unit: 'titik', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,2 titik/m2.' },
        { id: 'c-cl2-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. SANITAIR', unit: 'm1', calculationRule: 'num_exam_rooms * 8', variables: ['num_exam_rooms'], ahspCode: '5.5.4.12', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 8 m per ruang pemeriksaan.' },
        { id: 'c-cl2-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cl2-plafon', name: 'Plafon Gypsum 9 mm Ruang Poli & Koridor', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '3.5.2.1', unitPrice: 51980, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.2.1 plafon gypsum 9 mm. Fallback = HSP kanonis.' },
        { id: 'c-cl2-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Catatan: cat antibakteri khusus medis tidak ada padanan kanonisnya. Fallback = HSP kanonis.' },
        { id: 'c-cl2-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area * 0.6', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Fallback = HSP kanonis.' },
        { id: 'c-cl2-keramik-dinding', name: 'Dinding Keramik Toilet & Ruang Basah 20x20 cm', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'num_exam_rooms * 7', variables: ['num_exam_rooms'], ahspCode: '3.10.1.4', unitPrice: 202479, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 7 m2 per ruang pemeriksaan. Fallback = HSP kanonis.' },
        { id: 'c-cl2-wastafel', name: 'Wastafel Cuci Tangan per Ruang Pemeriksaan', category: '05. SANITAIR', unit: 'buah', calculationRule: 'num_exam_rooms + 2', variables: ['num_exam_rooms'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah = ruang pemeriksaan + 2.' },
        { id: 'c-cl2-shower', name: 'Shower Set Kamar Mandi Klinik', category: '05. SANITAIR', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.6.9', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.9 shower set. Jumlah 2 buah.' },
        { id: 'c-cl2-floordrain', name: 'Floor Drain Stainless Toilet Klinik', category: '05. SANITAIR', unit: 'buah', calculationRule: 'num_exam_rooms + 2', variables: ['num_exam_rooms'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah = ruang pemeriksaan + 2.' },
        { id: 'c-cl2-kran', name: 'Kran Air 1/2 inch / 3/4 inch', category: '05. SANITAIR', unit: 'buah', calculationRule: '(num_exam_rooms + 2) * 2', variables: ['num_exam_rooms'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 2 per toilet.' },
        { id: 'c-cl2-sink', name: 'Bak Cuci Piring Stainless Pantry Klinik', category: '05. SANITAIR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '3.18.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.2.1 bak cuci piring stainless. Jumlah 1 buah (pantry).' },
        { id: 'c-cl2-stopkontak', name: 'Instalasi Stop Kontak Klinik', category: '05. SANITAIR', unit: 'unit', calculationRule: 'Math.ceil(building_area / 6)', variables: ['building_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2.' },
        { id: 'c-cl2-kusen', name: 'Kusen Aluminium Bukaan Klinik', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'building_area * 0.1', variables: ['building_area'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,1 m per m2 luas total.' },
        { id: 'c-cl2-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 5% luas total.' },
        { id: 'c-cl2-pintu', name: 'Pintu uPVC Lebar 80 cm Toilet Klinik', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: '4 * 1.6', variables: [], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 4 daun x 1,6 m2/daun (pola G5).' },
        { id: 'c-cl2-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. SANITAIR', unit: 'm1', calculationRule: 'num_exam_rooms * 6', variables: ['num_exam_rooms'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 6 m per ruang pemeriksaan.' },
        { id: 'c-cl2-pipa-vent', name: 'Instalasi Pipa Ventilasi PVC D 2 inch', category: '05. SANITAIR', unit: 'm1', calculationRule: 'num_exam_rooms * 4', variables: ['num_exam_rooms'], ahspCode: '6.4.1.19', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.19 pipa PVC D DN 2 inch (50 mm). Panjang asumsi 4 m per ruang pemeriksaan.' },
        { id: 'c-cl2-tandon', name: 'Tangki Toren Air 0,7 m3', category: '05. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.7', unitPrice: 1288045, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.7 tangki toren 0,7 m3. Fallback = HSP kanonis.' },
        { id: 'c-cl2-pompa', name: 'Pompa Transfer 150 lpm', category: '05. SANITAIR', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.1', unitPrice: 1433426, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.1 pompa transfer 150 lpm. Fallback = HSP kanonis.' },
        { id: 'c-cl2-wp-km', name: 'Waterproofing Semen Base Kamar Mandi & Dak', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area / 2', variables: ['building_area'], ahspCode: '3.4.3', unitPrice: 143429, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.3 waterproofing semen base. Luas asumsi = luas tapak (KM + dak atap). Fallback = HSP kanonis.' },
        { id: 'c-cl2-exhaust', name: 'Titik Kabel Power Exhaust Fan', category: '05. SANITAIR', unit: 'unit', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 100 m2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-ac', name: 'AC Split Wall 12.000 BTUH Ruang Poli', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(building_area / 30)', variables: ['building_area'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah asumsi 1 per 30 m2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-cctv', name: 'Instalasi CCTV Klinik', category: '06. MEP KHUSUS', unit: 'titik', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-cl2-fire', name: 'Smoke Detector Konvensional Klinik', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: 'Math.ceil(building_area / 70)', variables: ['building_area'], ahspCode: '5.4.1.10', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Kepadatan 1 per 70 m2.' },
        { id: 'c-cl2-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '06. MEP KHUSUS', unit: 'buah', calculationRule: '2 * 4', variables: [], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai (2 lantai).' },
        { id: 'c-cl2-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-cl2-ups', name: 'UPS 2 kVA (Inverter, Rectifier, Battery Backup 15 menit)', category: '06. MEP KHUSUS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.4.1.37', unitPrice: 4494336, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.37 UPS 2 kVA. Fallback = HSP kanonis.' },
        { id: 'c-cl2-keramik-art', name: 'Lantai Keramik Artistik 20x20 cm Lobby (Aksen)', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area / 2 * 0.1', variables: ['building_area'], ahspCode: '3.9.7.3', unitPrice: 240417, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.7.3 keramik artistik 20x20 cm. Aksen lobby 10% luas tapak (bukan pengganti homogeneous tile). Fallback = HSP kanonis.' },
        { id: 'c-cl2-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Klinik', category: '04. FINISHING MEDIS', unit: 'm2', calculationRule: 'building_area / 2 * 0.3', variables: ['building_area'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-cl2-sumur', name: 'Sumur Resapan Air Hujan Halaman Klinik', category: '05. SANITAIR', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-lampu-taman', name: 'Lampu Luar / Taman Kabel NYM Halaman Klinik', category: '06. MEP KHUSUS', unit: 'titik', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '5.3.1.34', unitPrice: 159662, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.34 lampu luar/taman kabel NYM. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-cl2-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'Math.sqrt(building_area / 2) * 4 * 2.0', variables: ['building_area'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Klinik 2 lantai sesuai nama template (luas tapak = luas total / 2); tangga 2,5 m3/lantai.', "Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300 diturunkan — butuh validasi owner/QS.", 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai — koefisien tipikal G2, validasi QS.', 'Lantai vinyl antibakteri DIGANTI homogeneous tile 60x60 (finish medis kanonis terdekat) — validasi owner.', 'Sanitair: kloset/wastafel/floor drain = ruang pemeriksaan + 2; kran 2 per toilet.', 'Tandon 0,7 m3 + pompa transfer 150 lpm (skala klinik kecil — bukan roof tank 4 m3).'],
      exclusions: ['HVAC HEPA filter ruang tindakan — tidak ada kode kanonis; di luar lingkup (AC split sebagai pengganti skala klinik).', 'Perabot medis (ranjang periksa, meja tindakan, lemari obat) dan cat antibakteri khusus di luar lingkup template ini.', 'IPAL / STP klinik di luar lingkup template ini (lihat UTIL-STP-BUILDING).', 'Genset tidak termasuk di tier COMPREHENSIVE klinik (UPS 2 kVA sebagai backup esensial); genset tersedia di template rumah sakit.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // I2. PENDIDIKAN (Tambahan: Gedung Perkuliahan Kampus)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-EDU-CAMPUS', {
      id: 'BLD-EDU-CAMPUS',
      name: 'Gedung Perkuliahan & Laboratorium Kampus',
      category: 'PENDIDIKAN',
      subcategory: 'Fasilitas Kampus',
      description: 'Pembangunan gedung perkuliahan 3 lantai mencakup ruang kuliah teater, laboratorium komputer/sains, dan ruang dosen.',
      badge: 'Kampus',
      icon: 'GraduationCap',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Luas Bangunan Total', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 1800, min: 500, max: 20000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 3, min: 2, max: 6, group: 'dimensions' },
        { id: 'num_lecture_halls', key: 'num_lecture_halls', label: 'Jumlah Ruang Kuliah', type: 'NUMBER', required: false, defaultValue: 8, min: 2, max: 30, group: 'general' }
      ],
      components: [
        { id: 'c-cp2-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Kampus', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'building_area / num_floors * 1.3', variables: ['building_area', 'num_floors'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas tapak x 1,3. Item baru.' },
        { id: 'c-cp2-bowplank', name: 'Pengukuran & Bouwplank Gedung Kampus', category: '01. PERSIAPAN', unit: 'm1', calculationRule: 'Math.sqrt(building_area / num_floors) * 4', variables: ['building_area', 'num_floors'], ahspCode: '1.1.4.2', unitPrice: 171528, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.4.2 bouwplank. Panjang = keliling tapak (asumsi tapak bujur sangkar). Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cp2-galian', name: 'Galian Tanah Pondasi Kampus', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / num_floors * 0.45', variables: ['building_area', 'num_floors'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cp2-aanstamp', name: 'Aanstamping Pondasi Batu Belah Kampus', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / num_floors * 0.15', variables: ['building_area', 'num_floors'], ahspCode: '2.2.2.1.1', unitPrice: 657585, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.2.1.1 aanstamping. Volume asumsi 0,15 m3 per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cp2-lanker', name: 'Lantai Kerja Beton f\'c 7,5 MPa Pondasi Kampus', category: '01. PERSIAPAN', unit: 'm3', calculationRule: 'building_area / num_floors * 0.1', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.1', unitPrice: 928002, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.1 beton f\'c 7,5 MPa. Tebal lantai kerja asumsi 10 cm. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cp2-pondasi', name: 'Pondasi Footplate Beton f\'c 21 MPa', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-cp2-tul-pond', name: 'Penulangan Pondasi BjTP < 12 mm', category: '02. STRUKTUR', unit: 'kg', calculationRule: 'building_area * 0.08 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-cp2-bek-pond', name: 'Bekisting Pondasi Footplate', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pondasi). Koefisien 0,08 m2 per m2 luas total — asumsi tipikal, validasi QS.' },
        { id: 'c-cp2-struktur', name: 'Struktur Beton Balok, Kolom & Plat Bondek f\'c 20 MPa', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.25', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — tulangan & bekisting diurai sebagai item sendiri). Rasio lama 0,25 dipertahankan. Spesifikasi lama K-300 diturunkan ke f\'c 20 — validasi owner/QS. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-cp2-tul-str', name: 'Penulangan Kolom & Balok BjTP < 12 mm', category: '02. STRUKTUR', unit: 'kg', calculationRule: 'building_area * 0.25 * 120', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-cp2-bek-kolom', name: 'Bekisting Kolom Kampus', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom. Koefisien 0,9 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-cp2-bek-balok', name: 'Bekisting Balok Kampus', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.4 bekisting balok. Koefisien 1,1 m2 per m2 luas lantai (pola G2, validasi QS).' },
        { id: 'c-cp2-plat', name: 'Pelat Lantai Beton f\'c 21 MPa (Antar Lantai)', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'building_area * ((num_floors - 1) / num_floors) * 0.12', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Tebal pelat 12 cm; luas = luas lantai antar (di luar lantai dasar). Fallback = HSP kanonis.' },
        { id: 'c-cp2-bek-plat', name: 'Bekisting Pelat Lantai', category: '02. STRUKTUR', unit: 'm2', calculationRule: 'building_area * ((num_floors - 1) / num_floors)', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.5 bekisting pelat lantai. Luas = luas lantai antar.' },
        { id: 'c-cp2-tangga', name: 'Tangga Beton Bertulang Antar Lantai', category: '02. STRUKTUR', unit: 'm3', calculationRule: 'num_floors * 2.5', variables: ['num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Volume asumsi 2,5 m3 per lantai (tangga + bordes). Fallback = HSP kanonis.' },
        { id: 'c-cp2-dinding', name: 'Dinding Bata Ringan t=10 cm Kampus', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 1.6', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Rasio lama 1,6 dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-cp2-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.4 plesteran 1SP:4PP 15 mm (pin Grant-1, Rp56.784). Item baru.' },
        { id: 'c-cp2-granit', name: 'Lantai Granit 60x60 cm Ruang Kuliah & Selasar', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.85', variables: ['building_area'], ahspCode: '3.9.5.3', unitPrice: 295000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.5.3 lantai granit 60x60 cm. Harga lama Rp295.000 dipertahankan sebagai fallback (HSP 179.792).' },
        { id: 'c-cp2-kloset', name: 'Kloset Duduk Monoblok Toilet Kampus', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 4 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-cp2-kloset-jongkok', name: 'Kloset Jongkok Toilet Kampus', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.3.2', unitPrice: 428142, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.2 kloset jongkok — PARTIAL 5/6 (terhitung readiness; harga fallback = HSP 428.142). Jumlah 4 per lantai.' },
        { id: 'c-cp2-lampu', name: 'Instalasi Titik Lampu Kampus', category: '05. MEP', unit: 'titik', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,2 titik/m2.' },
        { id: 'c-cp2-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. MEP', unit: 'm1', calculationRule: 'num_lecture_halls * 10', variables: ['num_lecture_halls'], ahspCode: '5.5.4.12', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 10 m per ruang kuliah.' },
        { id: 'c-cp2-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 45248, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.7.8 acian. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-cp2-plafon', name: 'Plafon Akustik 30x30 cm Ruang Kuliah', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.85', variables: ['building_area'], ahspCode: '3.5.1.1', unitPrice: 106700, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.5.1.1 plafon akustik 30x30 cm. Fallback = HSP kanonis (Rp106.700).' },
        { id: 'c-cp2-cat-int', name: 'Pengecatan Dinding Interior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 70173, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.1 cat tembok interior. Fallback = HSP kanonis.' },
        { id: 'c-cp2-cat-ext', name: 'Pengecatan Dinding Eksterior 2 Lapis', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area * 0.6', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 75981, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.10.2 cat tembok eksterior. Fallback = HSP kanonis.' },
        { id: 'c-cp2-keramik-km', name: 'Lantai Keramik Homogeneous Tile 40x40 cm Kamar Mandi', category: '04. FINISHING', unit: 'm2', calculationRule: 'num_floors * 4 * 3.5', variables: ['num_floors'], ahspCode: '3.9.4.2', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.4.2 homogeneous tile 40x40 cm. Luas KM asumsi 3,5 m2 per kloset (4 per lantai).' },
        { id: 'c-cp2-keramik-dinding', name: 'Dinding Keramik Kamar Mandi 20x20 cm', category: '04. FINISHING', unit: 'm2', calculationRule: 'num_floors * 4 * 7', variables: ['num_floors'], ahspCode: '3.10.1.4', unitPrice: 202479, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.10.1.4 dinding keramik 20x20 cm. Luas asumsi 7 m2 per kloset. Fallback = HSP kanonis.' },
        { id: 'c-cp2-wastafel', name: 'Wastafel Cuci Tangan per Lantai', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.1.1 wastafel. Jumlah 4 per lantai.' },
        { id: 'c-cp2-urinoir', name: 'Urinoir Pria per Lantai', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 2', variables: ['num_floors'], ahspCode: '3.18.4.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.4.1 urinoir. Jumlah 2 per lantai.' },
        { id: 'c-cp2-floordrain', name: 'Floor Drain Stainless per Lantai', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: '3.18.6.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.1 floor drain stainless. Jumlah 4 per lantai.' },
        { id: 'c-cp2-kran', name: 'Kran Air 1/2 inch / 3/4 inch per Lantai', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 8', variables: ['num_floors'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.6.2.1 kran 1/2 inch / 3/4 inch. Jumlah 8 per lantai.' },
        { id: 'c-cp2-sink', name: 'Bak Cuci Piring Stainless Lab Kampus', category: '05. MEP', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.2.1 bak cuci piring stainless. Jumlah 2 buah (lab).' },
        { id: 'c-cp2-stopkontak', name: 'Instalasi Stop Kontak Kampus', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 6)', variables: ['building_area'], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Kepadatan 1 per 6 m2.' },
        { id: 'c-cp2-kusen', name: 'Kusen Aluminium Bukaan Kampus', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'building_area * 0.1', variables: ['building_area'], ahspCode: '3.11.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.3.1 kusen aluminium. Panjang asumsi 0,1 m per m2 luas total.' },
        { id: 'c-cp2-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.6 jendela kaca 6 mm rangka aluminium. Luas asumsi 5% luas total.' },
        { id: 'c-cp2-pintu-kaca', name: 'Pintu Kaca 6 mm Rangka Aluminium Lobby', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: '6 * 2.4', variables: [], ahspCode: '3.11.1.5', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.5 pintu kaca 6 mm rangka aluminium. Luas 6 pintu x 2,4 m2 (lobby).' },
        { id: 'c-cp2-pintu', name: 'Pintu uPVC Lebar 80 cm Toilet Kampus', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'num_floors * 4 * 1.6', variables: ['num_floors'], ahspCode: '3.11.1.18', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.18 pintu uPVC lebar 80 cm. Luas 1,6 m2 per kloset (pola G5).' },
        { id: 'c-cp2-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. MEP', unit: 'm1', calculationRule: 'num_lecture_halls * 8', variables: ['num_lecture_halls'], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 8 m per ruang kuliah.' },
        { id: 'c-cp2-pipa-vent', name: 'Instalasi Pipa Ventilasi PVC D 2 inch', category: '05. MEP', unit: 'm1', calculationRule: 'num_lecture_halls * 6', variables: ['num_lecture_halls'], ahspCode: '6.4.1.19', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.19 pipa PVC D DN 2 inch (50 mm). Panjang asumsi 6 m per ruang kuliah.' },
        { id: 'c-cp2-talang', name: 'Talang Datar / Jurai Atap Seng', category: '03. ARSITEKTUR', unit: 'm1', calculationRule: 'Math.sqrt(building_area / num_floors) * 4', variables: ['building_area', 'num_floors'], ahspCode: '3.3.1', unitPrice: 313296, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.3.1 talang datar/jurai seng. Panjang asumsi keliling tapak. Fallback = HSP kanonis.' },
        { id: 'c-cp2-lan-utp', name: 'Instalasi Kabel Data LAN Cat6 + Conduit per Ruang Kuliah', category: '05. MEP', unit: 'm1', calculationRule: 'num_lecture_halls * 2 * 25', variables: ['num_lecture_halls'], ahspCode: '5.1.1.10.1', unitPrice: 17094, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.1.10.1 kabel UTP CAT 6 + conduit. Dipecah dari item lump lama (listrik + data): 2 titik/ruang x 25 m/titik (pola G5). Fallback = HSP kanonis.' },
        { id: 'c-cp2-patch', name: 'Patch Panel 24 Port per 24 Titik Data', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(num_lecture_halls * 2 / 24)', variables: ['num_lecture_halls'], ahspCode: '5.4.5.9', unitPrice: 710908, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.5.9 patch panel 24 port. Fallback = HSP kanonis.' },
        { id: 'c-cp2-wifi', name: 'Wifi Access Point (Wifi 6 Radius 50 m)', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 150)', variables: ['building_area'], ahspCode: '5.4.5.10', unitPrice: 1748483, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.5.10 wifi access point. Jumlah asumsi 1 per 150 m2. Fallback = HSP kanonis.' },
        { id: 'c-cp2-tandon', name: 'Roof Tank Fiberglass Kap. 4 m3', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.2', unitPrice: 14790990, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.1.2 roof tank fiberglass 4 m3. Fallback = HSP kanonis.' },
        { id: 'c-cp2-pompa', name: 'Pompa Transfer 500 lpm', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.10', unitPrice: 6081806, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.1.2.10 pompa transfer 500 lpm. Fallback = HSP kanonis.' },
        { id: 'c-cp2-wp', name: 'Waterproofing Semen Base Kamar Mandi & Dak', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors', variables: ['building_area', 'num_floors'], ahspCode: '3.4.3', unitPrice: 143429, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.4.3 waterproofing semen base. Luas asumsi = luas tapak (KM + dak atap). Fallback = HSP kanonis.' },
        { id: 'c-cp2-exhaust', name: 'Titik Kabel Power Exhaust Fan', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 100 m2. Fallback = HSP kanonis.' },
        { id: 'c-cp2-ac', name: 'AC Split Wall 12.000 BTUH per Ruang Kuliah', category: '05. MEP', unit: 'unit', calculationRule: 'num_lecture_halls * 2', variables: ['num_lecture_halls'], ahspCode: '5.5.1.5', unitPrice: 6788727, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.1.5 AC wall mounted 12.000 BTUH. Jumlah 2 per ruang kuliah. Fallback = HSP kanonis.' },
        { id: 'c-cp2-sound', name: 'System Controller (Mixer Pre Amp-Equalizer) per Ruang Kuliah', category: '05. MEP', unit: 'unit', calculationRule: 'num_lecture_halls', variables: ['num_lecture_halls'], ahspCode: '5.4.3.6', unitPrice: 438042, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.3.6 system controller (mixer pre amp-equalizer). Jumlah 1 per ruang kuliah (menggantikan item sound+projector lump lama). Fallback = HSP kanonis.' },
        { id: 'c-cp2-cctv', name: 'Instalasi CCTV Kampus', category: '05. MEP', unit: 'titik', calculationRule: 'Math.ceil(building_area / 100)', variables: ['building_area'], ahspCode: '5.4.2.11', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 100 m2.' },
        { id: 'c-cp2-fire', name: 'Instalasi Fire Alarm Smoke Detector Addressable', category: '05. MEP', unit: 'titik', calculationRule: 'Math.ceil(building_area / 70)', variables: ['building_area'], ahspCode: '5.4.1.18', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.18 detector addressable. Kepadatan 1 per 70 m2.' },
        { id: 'c-cp2-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '05. MEP', unit: 'unit', calculationRule: 'Math.ceil(building_area / 12)', variables: ['building_area'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-cp2-ihb', name: 'Hydrant Box Indoor per Lantai', category: '05. MEP', unit: 'unit', calculationRule: 'num_floors', variables: ['num_floors'], ahspCode: '5.6.2.4', unitPrice: 1986000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.4 indoor hydrant box. Jumlah 1 per lantai. Fallback = HSP kanonis.' },
        { id: 'c-cp2-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '05. MEP', unit: 'buah', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 per lantai.' },
        { id: 'c-cp2-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-cp2-genset', name: 'Genset Silent 400 kVA (Backup Esensial Kampus)', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-cp2-ups', name: 'UPS 2 kVA (Inverter, Rectifier, Battery Backup 15 menit)', category: '05. MEP', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.4.1.37', unitPrice: 4494336, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.37 UPS 2 kVA. Fallback = HSP kanonis.' },
        { id: 'c-cp2-marmer', name: 'Lantai Marmer 100x100 Lobby & Lift Hall (Aksen)', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors * 0.15', variables: ['building_area', 'num_floors'], ahspCode: '3.9.9.1', unitPrice: 1101410, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.1 marmer 100x100. Aksen lobby 15% luas tapak (bukan pengganti granit). Fallback = HSP kanonis.' },
        { id: 'c-cp2-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Kampus', category: '04. FINISHING', unit: 'm2', calculationRule: 'building_area / num_floors * 0.3', variables: ['building_area', 'num_floors'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 30% luas tapak.' },
        { id: 'c-cp2-sumur', name: 'Sumur Resapan Air Hujan Halaman Kampus', category: '05. MEP', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '6.6.1.1', unitPrice: 505518, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.6.1.1 sumur resapan air hujan diameter 80 cm t=100 cm, 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-cp2-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman Kampus', category: '05. MEP', unit: 'buah', calculationRule: 'Math.ceil(building_area / 300)', variables: ['building_area'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-cp2-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '03. ARSITEKTUR', unit: 'm2', calculationRule: 'Math.sqrt(building_area / num_floors) * 4 * 2.0', variables: ['building_area', 'num_floors'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-cp2-papan-nama', name: 'Papan Nama Proyek Kampus', category: '03. ARSITEKTUR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Struktur beton memakai f\'c 20/21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-300 diturunkan — butuh validasi owner/QS.', 'Tulangan 120 kg/m3 beton; bekisting kolom 0,9 / balok 1,1 m2 per m2 luas lantai; tangga 2,5 m3/lantai — koefisien tipikal G2, validasi QS.', 'Item MEP lump lama dipecah: kabel LAN UTP 25 m/titik (2 titik/ruang) + stop kontak terpisah; sound system diganti system controller 1 per ruang kuliah.', 'KM 3,5 m2/kloset; dinding KM 7 m2/kloset; pipa bersih 10 m dan pipa kotor 8 m per ruang kuliah.', 'AC split 2 per ruang kuliah; sprinkler 1 per 12 m2; detector 1 per 70 m2; CCTV 1 per 100 m2.', 'Marmer hanya aksen lobby 15% luas tapak.'],
      exclusions: ['Projector & bracket (item lump lama) — tidak ada kode kanonis; di luar lingkup template ini.', 'Meja lab, instalasi gas lab, meja/kursi kuliah, dan papan tulis di luar lingkup template ini.', 'Laboratorium komputer (perangkat) di luar lingkup template ini.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // J2. INDUSTRI (Tambahan: Workshop Fabrikasi dengan Crane)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('BLD-IND-WORKSHOP', {
      id: 'BLD-IND-WORKSHOP',
      name: 'Workshop Fabrikasi & Maintenance dengan Jalur Crane',
      category: 'INDUSTRI',
      subcategory: 'Workshop & Fabrikasi',
      description: 'Gedung workshop industri rangka baja WF bentang 20 m komplit konsol crane runway 5 ton dan lantai heavy duty.',
      badge: 'Workshop',
      icon: 'Factory',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'workshop_area', key: 'workshop_area', label: 'Luas Bangunan Workshop', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 800, min: 200, max: 10000, group: 'dimensions' },
        { id: 'clear_height', key: 'clear_height', label: 'Tinggi Bebas Kolom', type: 'NUMBER', unit: 'm', required: false, defaultValue: 8.0, min: 5.0, max: 15.0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-ws2-prep', name: 'Pembersihan Lapangan & Pengupasan Lahan Workshop', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'workshop_area * 1.3', variables: ['workshop_area'], ahspCode: 'C.37', unitPrice: 18500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: C.37 Pembersihan & Pengupasan Lahan (kanonis). Luas = luas workshop x 1,3. Item baru.' },
        { id: 'c-ws2-galian', name: 'Galian Tanah Pondasi Workshop', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'workshop_area * 0.45', variables: ['workshop_area'], ahspCode: '1.2.1.1.1', unitPrice: 90860, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.2.1.1.1 galian tanah biasa vol <= 200 m3. Kedalaman galian asumsi 0,45 m ekuivalen per m2 tapak. Item baru. Fallback = HSP kanonis.' },
        { id: 'c-ws2-pedestal', name: 'Pondasi Telapak & Kolom Pedestal Beton f\'c 21 MPa', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'workshop_area * 0.05', variables: ['workshop_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.6 beton f\'c 21 MPa. Rasio lama 0,05 dipertahankan. Spesifikasi lama K-350 diturunkan ke f\'c 21 (seri kanonis berhenti di f\'c 21) — butuh validasi owner/QS. Harga lama Rp4.700.000 dipertahankan sebagai fallback.' },
        { id: 'c-ws2-tul-ped', name: 'Penulangan Pedestal BjTP < 12 mm', category: '01. STRUKTUR BAWAH', unit: 'kg', calculationRule: 'workshop_area * 0.05 * 120', variables: ['workshop_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.3 tulangan BjTP < 12 mm. Koefisien 120 kg/m3 beton (asumsi tipikal G2, validasi QS).' },
        { id: 'c-ws2-bek-ped', name: 'Bekisting Pedestal', category: '01. STRUKTUR BAWAH', unit: 'm2', calculationRule: 'workshop_area * 0.05', variables: ['workshop_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.3.3 bekisting kolom (dipakai untuk bekisting pedestal). Koefisien 0,05 m2 per m2 luas workshop — asumsi tipikal, validasi QS.' },
        { id: 'c-ws2-wf', name: 'Rangka Baja Profil WF 300/350 Workshop', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'workshop_area * 32.0', variables: ['workshop_area'], ahspCode: '2.3.1.1', unitPrice: 34049, detailLevel: 'STANDARD', materialCategory: 'BAJA_WF', defaultMaterialId: 'MAT-BAJ-WF-GG', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.1 pabrikasi & ereksi baja profil — PARTIAL 6/7 (terhitung readiness; harga fallback = HSP 34.049). Rasio lama 32,0 kg/m2 dipertahankan; link material MAT-BAJ-WF-GG dipertahankan (preseden G7 HALL).' },
        { id: 'c-ws2-pelat', name: 'Baja Pelat Runway Crane Beam & Sambungan WF', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'workshop_area * 3', variables: ['workshop_area'], ahspCode: '2.3.1.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.4 baja pelat. Koefisien 3 kg/m2 (runway crane beam + pelat sambungan) — asumsi tipikal, validasi QS.' },
        { id: 'c-ws2-murbaut', name: 'Mur & Baut Struktur Baja WF', category: '02. STRUKTUR BAJA', unit: 'kg', calculationRule: 'workshop_area * 32.0 * 0.05', variables: ['workshop_area'], ahspCode: '2.3.1.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.3.1.3 mur & baut. Koefisien 5% berat baja profil — asumsi tipikal, validasi QS.' },
        { id: 'c-ws2-cat-baja', name: 'Pengecatan Baja Meni Besi Struktur WF', category: '02. STRUKTUR BAJA', unit: 'm2', calculationRule: 'workshop_area * 0.6', variables: ['workshop_area'], ahspCode: '3.8.16', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.8.16 cat baja meni besi. Luas cat asumsi 0,6 m2 per m2 luas workshop.' },
        { id: 'c-ws2-slab', name: 'Lantai Beton f\'c 20 MPa Tebal 20 cm Heavy Duty', category: '03. LANTAI HEAVY DUTY', unit: 'm3', calculationRule: 'workshop_area * 0.20', variables: ['workshop_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.4.5 beton f\'c 20 MPa (beton saja — wiremesh & floor hardener diurai sebagai item sendiri). Dekomposisi item slab komposit lama. Harga lama Rp4.850.000 dipertahankan sebagai fallback.' },
        { id: 'c-ws2-wiremesh', name: 'Tulangan Wiremesh M10 Lantai Workshop', category: '03. LANTAI HEAVY DUTY', unit: 'kg', calculationRule: 'workshop_area * 2.6', variables: ['workshop_area'], ahspCode: '2.2.1.1.5', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 2.2.1.1.5 wiremesh M6-M10. Koefisien 2,6 kg/m2 (pola sibling jalan). Dekomposisi item slab komposit lama.' },
        { id: 'c-ws2-hardener', name: 'Floor Hardener Lantai Workshop', category: '03. LANTAI HEAVY DUTY', unit: 'm2', calculationRule: 'workshop_area', variables: ['workshop_area'], ahspCode: '3.9.9.9', unitPrice: 63030, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.9.9.9 floor hardener. Dekomposisi item slab komposit lama (harga lump lama Rp48.000/m2 sudah termasuk beton+wiremesh+hardener — kini terurai). Fallback = HSP kanonis.' },
        { id: 'c-ws2-atap', name: 'Atap & Cladding Spandek Zincalume 0,40 mm', category: '04. PENUTUP ATAP', unit: 'm2', calculationRule: 'workshop_area * 1.4', variables: ['workshop_area'], ahspCode: '3.1.3.8', unitPrice: 135600, detailLevel: 'STANDARD', materialCategory: 'SPANDEK', defaultMaterialId: 'MAT-ATP-SPANDEK-35', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.1.3.8 atap metal menerus tebal 0,4 mm (padanan spandek/zincalume 0,35-0,40 mm — spesifikasi ditulis 0,40 mm agar cocok). Rasio lama 1,4 dipertahankan. Fallback = HSP kanonis.' },
        { id: 'c-ws2-dinding', name: 'Dinding Bata Ringan t=10 cm Workshop (Tinggi 1,5 m)', category: '04. PENUTUP ATAP', unit: 'm2', calculationRule: 'Math.sqrt(workshop_area) * 4 * 1.5', variables: ['workshop_area'], ahspCode: '3.6.4.2', unitPrice: 146800, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.6.4.2 dinding bata ringan 10 cm. Luas = keliling workshop (asumsi tapak bujur sangkar) x tinggi dinding 1,5 m (di atas sloof — atap sisanya cladding). Fallback = HSP kanonis.' },
        { id: 'c-ws2-kloset', name: 'Kloset Duduk Monoblok Toilet Workshop', category: '05. SANITAIR & UTILITAS', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '3.18.3.1', unitPrice: 2015640, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.18.3.1 kloset duduk/monoblok. Jumlah 2 buah. Fallback = HSP kanonis.' },
        { id: 'c-ws2-lampu', name: 'Instalasi Titik Lampu Workshop', category: '05. SANITAIR & UTILITAS', unit: 'titik', calculationRule: 'workshop_area * 0.1', variables: ['workshop_area'], ahspCode: '5.3.1.1', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.1 instalasi titik lampu. Kepadatan 0,1 titik/m2.' },
        { id: 'c-ws2-sorot', name: 'Lampu Sorot LED 100 Watt Workshop', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(workshop_area / 200)', variables: ['workshop_area'], ahspCode: '5.3.1.9', unitPrice: 205315, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.9 lampu sorot LED 100 W. Jumlah 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-ws2-rolling', name: 'Rolling Door Besi Workshop 4x3 m', category: '06. PINTU WORKSHOP', unit: 'm2', calculationRule: '2 * 12', variables: [], ahspCode: '3.11.1.1', unitPrice: 587314, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.1 rolling door besi. Luas 2 pintu x 12 m2 (4x3 m) — menggantikan pintu dorong geser lama (STR.WF.1, bukan kode kanonis). Fallback = HSP kanonis.' },
        { id: 'c-ws2-pintu-besi', name: 'Pintu Besi Pelat Baja 2 mm Rangkap', category: '06. PINTU WORKSHOP', unit: 'm2', calculationRule: '2 * 2.4', variables: [], ahspCode: '3.11.1.15', unitPrice: 1407892, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.11.1.15 pintu besi pelat baja 2 mm rangkap. Luas 2 pintu x 2,4 m2. Fallback = HSP kanonis.' },
        { id: 'c-ws2-las', name: 'Pengelasan Sambungan Baja dengan Las Listrik', category: '02. STRUKTUR BAJA', unit: 'm1', calculationRule: 'workshop_area * 1.2', variables: ['workshop_area'], ahspCode: '3.13.3', unitPrice: 16853, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 3.13.3 pengelasan 1 meter lari dengan las listrik. Panjang las asumsi 1,2 m per m2 luas workshop (sambungan WF + runway beam) — asumsi tipikal, validasi QS. Fallback = HSP kanonis (Rp16.853).' },
        { id: 'c-ws2-uditch', name: 'Saluran U-Ditch 30x30x120 cm Drainase Workshop', category: '07. PEKERJAAN LUAR', unit: 'm1', calculationRule: 'Math.sqrt(workshop_area) * 2', variables: ['workshop_area'], ahspCode: '8.1.1.1', unitPrice: 445551, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 8.1.1.1 U-ditch 30x30x120 + lantai kerja fc 10 — PARTIAL 6/7 (terhitung readiness; harga fallback = HSP 445.551). Panjang asumsi 2 sisi tapak.' },
        { id: 'c-ws2-bak', name: 'Bak Kontrol Pasangan Bata 60x60 cm', category: '07. PEKERJAAN LUAR', unit: 'buah', calculationRule: '2', variables: [], ahspCode: '6.3.3', unitPrice: 992780, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.3.3 bak kontrol 60x60 cm tinggi 65 cm. Jumlah 2 buah. Fallback = HSP kanonis.' },
        { id: 'c-ws2-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4 inch', category: '05. SANITAIR & UTILITAS', unit: 'm1', calculationRule: '50', variables: [], ahspCode: '5.5.4.12', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.4.12 pipa PVC AW DN 3/4 inch + isolasi. Panjang asumsi 50 m.' },
        { id: 'c-ws2-pipa-kotor', name: 'Instalasi Pipa Air Kotor PVC D 4 inch', category: '05. SANITAIR & UTILITAS', unit: 'm1', calculationRule: '30', variables: [], ahspCode: '6.4.1.22', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.4.1.22 pipa PVC D DN 4 inch (100 mm). Panjang asumsi 30 m.' },
        { id: 'c-ws2-stopkontak', name: 'Instalasi Stop Kontak Workshop', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: '10', variables: [], ahspCode: '5.1.5.13', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.5.13 stop kontak. Jumlah 10 unit.' },
        { id: 'c-ws2-exhaust', name: 'Titik Kabel Power Exhaust Fan Workshop', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(workshop_area / 200)', variables: ['workshop_area'], ahspCode: '5.5.2.49', unitPrice: 544500, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.5.2.49 titik kabel power exhaust fan. Jumlah asumsi 1 per 200 m2. Fallback = HSP kanonis.' },
        { id: 'c-ws2-cctv', name: 'Instalasi CCTV Workshop', category: '05. SANITAIR & UTILITAS', unit: 'titik', calculationRule: 'Math.ceil(workshop_area / 200)', variables: ['workshop_area'], ahspCode: '5.4.2.11', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.2.11 CCTV. Kepadatan 1 titik per 200 m2.' },
        { id: 'c-ws2-fire', name: 'Smoke Detector Konvensional Workshop', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: 'Math.ceil(workshop_area / 70)', variables: ['workshop_area'], ahspCode: '5.4.1.10', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.4.1.10 smoke detector konvensional. Kepadatan 1 per 70 m2.' },
        { id: 'c-ws2-apar', name: 'Alat Pemadam Api Ringan (APAR) Kelas A', category: '05. SANITAIR & UTILITAS', unit: 'buah', calculationRule: '4', variables: [], ahspCode: 'SMKK.0027', unitPrice: 550000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: SMKK.0027 APAR Kelas A. Jumlah 4 buah.' },
        { id: 'c-ws2-mdp', name: 'Main Distribution Panel (MDP) Floor Standing', category: '05. SANITAIR & UTILITAS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.2.3', unitPrice: 5511044, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.2.3 MDP floor standing. Fallback = HSP kanonis.' },
        { id: 'c-ws2-crane', name: 'Overhead Crane Gantry System Kapasitas 5 Ton', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: '1', variables: [], unitPrice: 285000000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'G7 2026-11-30: Overhead crane 5 ton tidak ada kode kanonisnya di AHSP 2026 — tetap REFERENCE dengan harga arsip Rp285.000.000/unit.' },
        { id: 'c-ws2-genset', name: 'Genset Silent 400 kVA (Backup Esensial Workshop)', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.3.3', unitPrice: 586793707, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.3.3 genset 400 kVA silent. Fallback = HSP kanonis.' },
        { id: 'c-ws2-trafo', name: 'Trafo Distribusi 630 kVA Synthetic Oil Ester', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.1.4.1', unitPrice: 303601754, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.1.4.1 trafo 630 kVA synthetic oil ester. Fallback = HSP kanonis.' },
        { id: 'c-ws2-sprinkler', name: 'Sprinkler Head Pendant per 12 m2', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: 'Math.ceil(workshop_area / 12)', variables: ['workshop_area'], ahspCode: '5.6.2.1', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.1 sprinkler head pendant. Kepadatan 1 per 12 m2.' },
        { id: 'c-ws2-hydrant-pillar', name: 'Hydrant Pillar Luar Workshop', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '5.6.2.3', unitPrice: 5071500, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.6.2.3 hydrant pillar. Jumlah 1 unit. Fallback = HSP kanonis.' },
        { id: 'c-ws2-rumput', name: 'Penanaman Rumput Gajah Mini Halaman Workshop', category: '07. PEKERJAAN LUAR', unit: 'm2', calculationRule: 'workshop_area * 0.2', variables: ['workshop_area'], ahspCode: '4.1.6.2', detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 4.1.6.2 rumput gajah mini. Luas asumsi 20% luas workshop.' },
        { id: 'c-ws2-lampu-taman', name: 'Lampu Taman LED 18 Watt + Tiang 3 m Halaman Workshop', category: '08. PERALATAN INDUSTRI', unit: 'buah', calculationRule: 'Math.ceil(workshop_area / 300)', variables: ['workshop_area'], ahspCode: '5.3.1.57', unitPrice: 2271357, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 5.3.1.57 lampu taman LED 18 W + tiang 3 m. Jumlah asumsi 1 per 300 m2. Fallback = HSP kanonis.' },
        { id: 'c-ws2-pagar', name: 'Pagar Panel Beton Pracetak Keliling (Tinggi 2 m)', category: '07. PEKERJAAN LUAR', unit: 'm2', calculationRule: 'Math.sqrt(workshop_area) * 4 * 2.0', variables: ['workshop_area'], ahspCode: '1.1.1.6', unitPrice: 484982, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.1.6 panel beton pracetak 50x50x240 untuk pagar. Luas = keliling tapak (asumsi tapak bujur sangkar) x tinggi 2 m. Fallback = HSP kanonis.' },
        { id: 'c-ws2-papan-nama', name: 'Papan Nama Proyek Workshop', category: '07. PEKERJAAN LUAR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '1.1.2.1', unitPrice: 1909085, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 1.1.2.1 papan nama proyek. Fallback = HSP kanonis.' },
        { id: 'c-ws2-grease', name: 'Grease Trap Portable Stainless Workshop 30 Liter', category: '08. PERALATAN INDUSTRI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.2.3.2', unitPrice: 1796366, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G7 2026-11-30: 6.2.3.2 grease trap portable stainless kap. 30 Liter. Jumlah 1 unit. Fallback = HSP kanonis.' }
      ],
      assumptions: ['Baja WF 32,0 kg/m2 dipertahankan (rasio lama); runway crane beam baja pelat 3 kg/m2; mur & baut 5% berat WF; cat baja 0,6 m2/m2 — koefisien tipikal, validasi QS.', 'Slab komposit lama diurai: beton f\'c 20 MPa 20 cm + wiremesh 2,6 kg/m2 + floor hardener.', 'Pedestal beton memakai f\'c 21 MPa (seri kanonis berhenti di f\'c 21); spesifikasi lama K-350 diturunkan — butuh validasi owner/QS.', 'Tulangan pedestal 120 kg/m3 beton; pengelasan 1,2 m per m2 luas workshop — asumsi tipikal, validasi QS.', 'Pintu dorong geser lama diganti rolling door besi (kode kanonis 3.11.1.1).'],
      exclusions: ['Overhead crane 5 ton — tidak ada kode kanonis; harga referensi arsip Rp285.000.000/unit.', 'Peralatan fabrikasi (mesin las, bubut, kompresor) di luar lingkup template ini.', 'Desain struktur baja final (beban crane dinamis, angin, gempa) oleh perencana struktur.'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // K2. UTILITAS (Tambahan: Air Bersih HDPE & IPAL Komunal)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('UTIL-PLUMBING-WATER', {
      id: 'UTIL-PLUMBING-WATER',
      name: 'Jaringan Distribusi Air Bersih HDPE & Ground Tank',
      category: 'UTILITAS',
      subcategory: 'Jaringan Air Bersih',
      description: 'Pemasangan pipa distribusi air bersih pipa HDPE/PVC AW komplit bak kontrol valve, tandon ground tank beton 50 m³, dan pompa booster.',
      badge: 'Air Bersih',
      icon: 'Zap',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'pipe_length', key: 'pipe_length', label: 'Panjang Jaringan Pipa Utama', type: 'NUMBER', unit: 'm', required: true, defaultValue: 1200, min: 50, max: 20000, group: 'dimensions' },
        { id: 'tank_capacity_m3', key: 'tank_capacity_m3', label: 'Kapasitas Ground Reservoir', type: 'NUMBER', unit: 'm³', required: false, defaultValue: 50, min: 10, max: 500, group: 'specifications' }
      ],
      components: [
        { id: 'c-uw-galian', name: 'Galian Tanah Jalur Pipa Distribusi & Urugan Pasir', category: '01. PEKERJAAN TANAH', unit: 'm3', calculationRule: 'pipe_length * 0.4 * 0.8', variables: ['pipe_length'], ahspCode: 'A.2.3.1.1', unitPrice: 88500, detailLevel: 'STANDARD' },
        { id: 'c-uw-pipe', name: 'Pemasangan Pipa Air Bersih HDPE SDR-17 Dia 3 Inchi Butt Fusion', category: '02. PEMASANGAN PIPA', unit: 'm1', calculationRule: 'pipe_length', variables: ['pipe_length'], ahspCode: 'A.5.1.2.1', unitPrice: 95000, detailLevel: 'STANDARD', materialCategory: 'PIPA', defaultMaterialId: 'MAT-PIP-RUCIKA-AW-05' },
        // Professional additions
        { id: 'c-uw-tank', name: 'Konstruksi Ground Water Tank Beton K-300 Kedap Air 50 m³', category: '03. RESERVOIR', unit: 'm3', calculationRule: 'tank_capacity_m3', variables: ['tank_capacity_m3'], ahspCode: 'A.4.1.1.5', unitPrice: 1850000, detailLevel: 'PROFESSIONAL' },
        // Comprehensive additions
        { id: 'c-uw-pump', name: 'Paket Pompa Booster Inverter Duplex Komplit Panel Kontrol', category: '04. PERPOMPAAN', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.6.1.2.1', unitPrice: 45000000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('UTIL-IPAL-WASTE', {
      id: 'UTIL-IPAL-WASTE',
      name: 'Instalasi Pengolahan Air Limbah (IPAL) Komunal',
      category: 'UTILITAS',
      subcategory: 'Pengolahan Air Limbah (IPAL)',
      description: 'Pembangunan bak sedimentasi dan pengolahan limbah cair komunal beton kedap air K-300 komplit blower aerasi dan pipa inlet/outlet.',
      badge: 'IPAL',
      icon: 'Zap',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'capacity_m3_per_day', key: 'capacity_m3_per_day', label: 'Kapasitas Pengolahan Harian', type: 'NUMBER', unit: 'm³/hari', required: true, defaultValue: 100, min: 20, max: 2000, group: 'specifications' }
      ],
      components: [
        { id: 'c-ip-galian', name: 'Galian Tanah Bak Penampung & Pengolahan IPAL', category: '01. TANAH', unit: 'm3', calculationRule: 'capacity_m3_per_day * 1.5', variables: ['capacity_m3_per_day'], ahspCode: 'A.2.3.1.1', unitPrice: 88500, detailLevel: 'STANDARD' },
        { id: 'c-ip-beton', name: 'Bak Pengolahan Beton Bertulang K-300 Waterproofing Integral', category: '02. STRUKTUR BAK', unit: 'm3', calculationRule: 'capacity_m3_per_day * 0.45', variables: ['capacity_m3_per_day'], ahspCode: 'A.4.1.1.5', unitPrice: 4700000, detailLevel: 'STANDARD' },
        // Professional additions
        { id: 'c-ip-pipa', name: 'Pipa Distribusi Limbah PVC D Dia 4-6 Inchi & Valve Kontrol', category: '03. PLAMBING IPAL', unit: 'm1', calculationRule: '120.0', variables: [], ahspCode: 'A.5.1.2.2', unitPrice: 78000, detailLevel: 'PROFESSIONAL', materialCategory: 'PIPA', defaultMaterialId: 'MAT-PIP-RUCIKA-D-4' },
        // Comprehensive additions
        { id: 'c-ip-blower', name: 'Blower Aerator & Media Biofilter Sarang Tawon Komplit', category: '04. SISTEM AERASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.6.1.2.1', unitPrice: 38000000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // L. LANDSCAPE & SITE DEVELOPMENT (BARU)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('LAND-PARK-RESIDENCE', {
      id: 'LAND-PARK-RESIDENCE',
      name: 'Taman Kawasan & Plaza Publik (Hardscape & Softscape)',
      category: 'LANDSCAPE_SITE',
      subcategory: 'Landscape & Taman',
      description: 'Pekerjaan lansekap taman hijau perumahan/kawasan: tanah subur, rumput gajah mini, plaza paving sikat, jogging track, dan pohon tabebuya.',
      badge: 'Lansekap',
      icon: 'Trees',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'park_area', key: 'park_area', label: 'Luas Total Area Taman', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 1500, min: 100, max: 50000, group: 'dimensions' },
        { id: 'plaza_hardscape_area', key: 'plaza_hardscape_area', label: 'Luas Hardscape / Plaza Paving', type: 'NUMBER', unit: 'm²', required: false, defaultValue: 400, min: 20, max: 10000, group: 'dimensions' }
      ],
      components: [
        { id: 'c-lp-prep', name: 'Pembersihan & Pembentukan Kontur Tanah Taman', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'park_area', variables: ['park_area'], ahspCode: 'A.2.2.1.9', unitPrice: 8500, detailLevel: 'STANDARD' },
        { id: 'c-lp-grass', name: 'Penanaman Rumput Taman Gajah Mini Komplit Tanah Humus t=10cm', category: '02. SOFTSCAPE', unit: 'm2', calculationRule: 'park_area - plaza_hardscape_area', variables: ['park_area', 'plaza_hardscape_area'], ahspCode: 'A.8.1.1.1', unitPrice: 45000, detailLevel: 'STANDARD' },
        { id: 'c-lp-paving', name: 'Pemasangan Paving Dekoratif Plaza Pejalan Kaki', category: '03. HARDSCAPE', unit: 'm2', calculationRule: 'plaza_hardscape_area', variables: ['plaza_hardscape_area'], ahspCode: 'A.4.4.3.7', unitPrice: 175000, detailLevel: 'STANDARD', materialCategory: 'PAVING', defaultMaterialId: 'MAT-PAV-BATA-6' },
        // Professional additions
        { id: 'c-lp-trees', name: 'Penanaman Pohon Peneduh Tabebuya Kuning / Sakura Tinggi 3m', category: '02. SOFTSCAPE', unit: 'pohon', calculationRule: 'Math.ceil(park_area / 75)', variables: ['park_area'], ahspCode: 'A.8.1.1.1', unitPrice: 350000, detailLevel: 'PROFESSIONAL' },
        { id: 'c-lp-curb', name: 'Kanstin Pembatas Taman & Rumput', category: '03. HARDSCAPE', unit: 'm1', calculationRule: 'Math.sqrt(plaza_hardscape_area) * 4', variables: ['plaza_hardscape_area'], ahspCode: 'A.4.4.3.8', unitPrice: 95000, detailLevel: 'PROFESSIONAL' },
        // Comprehensive additions
        { id: 'c-lp-light', name: 'Lampu Taman Bollard LED Tenaga Surya 20 Watt per 15m', category: '04. PENERANGAN TAMAN', unit: 'titik', calculationRule: 'Math.ceil(park_area / 150)', variables: ['park_area'], ahspCode: 'A.6.1.2.1', unitPrice: 850000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('LAND-FENCE-GATE', {
      id: 'LAND-FENCE-GATE',
      name: 'Pagar Keliling Kawasan & Gerbang Satpam',
      category: 'LANDSCAPE_SITE',
      subcategory: 'Pagar & Pengamanan Site',
      description: 'Pemasangan pagar batas keliling panel besi hollow galvanis, pondasi batu kali, pos satpam 3x3m, dan pintu gerbang dorong otomatis.',
      badge: 'Pengamanan',
      icon: 'Trees',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'fence_length', key: 'fence_length', label: 'Panjang Total Pagar Keliling', type: 'NUMBER', unit: 'm', required: true, defaultValue: 350, min: 20, max: 10000, group: 'dimensions' },
        { id: 'fence_height', key: 'fence_height', label: 'Tinggi Pagar', type: 'NUMBER', unit: 'm', required: false, defaultValue: 2.0, min: 1.5, max: 4.0, group: 'dimensions' }
      ],
      components: [
        { id: 'c-fg-pondasi', name: 'Pondasi Batu Kali Belah Bawah Pagar', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'fence_length * 0.4 * 0.6', variables: ['fence_length'], ahspCode: 'A.3.2.1.2', unitPrice: 980000, detailLevel: 'STANDARD' },
        { id: 'c-fg-sloof', name: 'Beton Sloof Praktis & Kolom Praktis K-225', category: '01. STRUKTUR BAWAH', unit: 'm3', calculationRule: 'fence_length * 0.03', variables: ['fence_length'], ahspCode: 'A.4.1.1.2', unitPrice: 4200000, detailLevel: 'STANDARD' },
        { id: 'c-fg-fence', name: 'Pagar Besi Hollow Galvanis Minimalis Tinggi 2m', category: '02. PAGAR', unit: 'm2', calculationRule: 'fence_length * fence_height', variables: ['fence_length', 'fence_height'], ahspCode: 'A.8.1.2.1', unitPrice: 450000, detailLevel: 'STANDARD' },
        // Professional additions
        { id: 'c-fg-gate', name: 'Pintu Gerbang Utama Rangka Besi Hollow Dorong Lebar 6m', category: '03. GERBANG & POS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.8.1.2.1', unitPrice: 12500000, detailLevel: 'PROFESSIONAL' },
        // Comprehensive additions
        { id: 'c-fg-post', name: 'Pos Jaga Satpam Minimalis 3x3m Komplit Toilet', category: '03. GERBANG & POS', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.4.1.1.4', unitPrice: 35000000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // M. MEP SYSTEM (BARU)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('MEP-COMPLETE-PKG', {
      id: 'MEP-COMPLETE-PKG',
      name: 'Paket Terpadu MEP Gedung Komersial',
      category: 'MEP_SYSTEM',
      subcategory: 'MEP Terintegrasi',
      description: 'Paket komprehensif mekanikal elektrikal gedung: panel distribusi daya utama, tata udara VRV, plambing air bersih/kotor, fire alarm, dan data.',
      badge: 'MEP Komplit',
      icon: 'Cpu',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'building_area', key: 'building_area', label: 'Total Luas Bangunan yang Dilayani', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 1000, min: 100, max: 20000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai', type: 'NUMBER', required: true, defaultValue: 3, min: 1, max: 10, group: 'dimensions' }
      ],
      // G5 (2026-11-30): paket MEP diurai mengikuti pola G2 — kepadatan
      // lama 0,25 titik/m2 dipecah menjadi 0,15 titik lampu + 0,10 stop
      // kontak per m2; pipa 0,35 m/m2 dipecah menjadi 0,20 air bersih +
      // 0,15 air kotor per m2; paket fire alarm dipecah menjadi smoke
      // detector (1 per 70 m2) + hydrant box (1 per 500 m2). Panel LVMDP
      // + sub-panel, jaringan LAN, dan VRV tetap paket referensi (tidak
      // ada kode kanonis paketnya); panel VRF dan patch panel kini item
      // kanonis sendiri.
      components: [
        { id: 'c-mp-panel', name: 'Panel Utama Distribusi Listrik (LVMDP) & Sub-Panel tiap Lantai', category: '01. ELEKTRIKAL', unit: 'unit', calculationRule: 'num_floors + 1', variables: ['num_floors'], ahspCode: 'A.6.1.2.1', unitPrice: 18500000, detailLevel: 'STANDARD', priceNote: 'Referensi paket LVMDP + sub-panel per lantai. TIDAK ADA kode kanonis paket panel LVMDP + sub-panel — NOT_APPLICABLE (panel tunggal kanonis 5.1.2.3/5.1.2.5 tidak mencakup paket ini).' },
        { id: 'c-mp-light', name: 'Instalasi Titik Lampu LED Troffer (Kabel NYM 3×1,5 mm²)', category: '01. ELEKTRIKAL', unit: 'titik', calculationRule: 'building_area * 0.15', variables: ['building_area'], ahspCode: '5.3.1.1', unitPrice: 354750, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: kepadatan lama 0,25 titik/m2 dipecah — 0,15 titik lampu + 0,10 stop kontak (c-mp-socket) per m2.' },
        { id: 'c-mp-socket', name: 'Instalasi Stop Kontak Kantor (Kabel NYM 3×2,5 mm²)', category: '01. ELEKTRIKAL', unit: 'unit', calculationRule: 'building_area * 0.1', variables: ['building_area'], ahspCode: '5.1.5.13', unitPrice: 502700, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: stop kontak dipecah dari paket lampu lama (0,10 per m2).' },
        { id: 'c-mp-pipe', name: 'Jaringan Pipa Air Bersih PVC AW 3/4" + Isolasi antar Lantai', category: '02. PLAMBING', unit: 'm1', calculationRule: 'building_area * 0.2', variables: ['building_area'], ahspCode: '5.5.4.12', unitPrice: 35474, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', materialCategory: 'PIPA', defaultMaterialId: 'MAT-PIP-RUCIKA-AW-05', priceNote: 'G5 2026-11-30: pipa lama 0,35 m/m2 dipecah — 0,20 air bersih + 0,15 air kotor (c-mp-pipe-kotor) per m2.' },
        { id: 'c-mp-pipe-kotor', name: 'Pipa Air Kotor PVC D 4" antar Lantai', category: '02. PLAMBING', unit: 'm1', calculationRule: 'building_area * 0.15', variables: ['building_area'], ahspCode: '6.4.1.22', unitPrice: 115390, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: pipa air kotor dipecah dari paket pipa lama (0,15 per m2).' },
        // Professional additions
        { id: 'c-mp-fire', name: 'Smoke Detector Konvensional per Zona', category: '03. PROTEKSI KEBAKARAN', unit: 'unit', calculationRule: 'building_area / 70', variables: ['building_area'], ahspCode: '5.4.1.10', unitPrice: 322965, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: paket fire alarm lama (0,15 "titik"/m2) dipecah — smoke detector 1 per 70 m2 (cakupan detektor tipikal) + hydrant box terpisah (c-mp-hydrant).' },
        { id: 'c-mp-hydrant', name: 'Hydrant Box Indoor per 500 m²', category: '03. PROTEKSI KEBAKARAN', unit: 'unit', calculationRule: 'Math.ceil(building_area / 500)', variables: ['building_area'], ahspCode: '5.6.2.4', unitPrice: 1986000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: hydrant box dipecah dari paket fire alarm lama (1 per 500 m2).' },
        { id: 'c-mp-lan', name: 'Jaringan Kabel Data LAN Cat6 & Rack Server Komunikasi', category: '04. DATA & IT', unit: 'titik', calculationRule: 'building_area * 0.12', variables: ['building_area'], ahspCode: 'A.6.1.3.1', unitPrice: 320000, detailLevel: 'PROFESSIONAL', priceNote: 'Referensi titik data LAN terpasang. TIDAK ADA kode kanonis titik data per titik (UTP kanonis hanya per meter 5.1.1.10.1) — NOT_APPLICABLE; patch panel kini item sendiri (c-mp-patch).' },
        { id: 'c-mp-patch', name: 'Patch Panel 24 Port per 24 Titik Data', category: '04. DATA & IT', unit: 'unit', calculationRule: 'Math.ceil(building_area * 0.12 / 24)', variables: ['building_area'], ahspCode: '5.4.5.9', unitPrice: 710908, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: patch panel dipecah dari paket LAN lama (1 per 24 titik data).' },
        // Comprehensive additions
        { id: 'c-mp-vrv', name: 'Sistem Tata Udara AC Central VRV Hemat Energi', category: '05. HVAC', unit: 'titik', calculationRule: 'num_floors * 4', variables: ['num_floors'], ahspCode: 'A.6.1.3.1', unitPrice: 7500000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Referensi paket VRV per titik (outdoor + indoor + refrigeran). TIDAK ADA kode kanonis peralatan VRV — NOT_APPLICABLE; panel daya VRV kini item sendiri (c-mp-vrv-panel).' },
        { id: 'c-mp-vrv-panel', name: 'Panel Power AC VRF/DX per Lantai', category: '05. HVAC', unit: 'unit', calculationRule: 'num_floors', variables: ['num_floors'], ahspCode: '5.1.2.19', unitPrice: 2246777, detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: panel daya VRV per lantai (item kanonis baru).' }
      ],
      assumptions: ['Kepadatan MEP memakai asumsi tipikal gedung komersial: 0,15 titik lampu + 0,10 stop kontak per m2; pipa 0,20 air bersih + 0,15 air kotor per m2; smoke detector 1 per 70 m2; hydrant box 1 per 500 m2; patch panel 1 per 24 titik data — ukur dari gambar untuk RAB final.'],
      exclusions: ['Tidak termasuk: genset, lift, sistem sprinkler (lihat MEP-FIRE-PROTECTION), peralatan VRV outdoor/indoor (harga referensi paket), dan perangkat aktif jaringan (switch, server).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('MEP-SOLAR-PV', {
      id: 'MEP-SOLAR-PV',
      name: 'Sistem PLTS Solar PV Rooftop On-Grid (20 kWp)',
      category: 'MEP_SYSTEM',
      subcategory: 'Pembangkit Surya Solar PV',
      description: 'Pemasangan pembangkit listrik tenaga surya rooftop on-grid: modul surya monocrystalline 550Wp, inverter on-grid 20 kW, dan panel proteksi DC/AC.',
      badge: 'Green Energy',
      icon: 'Cpu',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'installed_capacity_kwp', key: 'installed_capacity_kwp', label: 'Kapasitas Terpasang (kWp)', type: 'NUMBER', unit: 'kWp', required: true, defaultValue: 20, min: 3, max: 500, group: 'specifications' }
      ],
      components: [
        { id: 'c-sp-pv', name: 'Modul Surya Monocrystalline 550Wp Komplit Rangka Mounting Roof', category: '01. SOLAR ARRAY', unit: 'kWp', calculationRule: 'installed_capacity_kwp', variables: ['installed_capacity_kwp'], ahspCode: 'MEP.PV.1', unitPrice: 12500000, detailLevel: 'STANDARD', priceNote: 'Referensi modul surya + mounting per kWp. TIDAK ADA kode kanonis modul surya di AHSP 2026 — NOT_APPLICABLE.' },
        { id: 'c-sp-inverter', name: 'Inverter On-Grid Tiga Phasa & Monitoring WiFi Smart Meter', category: '02. INVERTER & ELEKTRIKAL', unit: 'unit', calculationRule: 'Math.ceil(installed_capacity_kwp / 20)', variables: ['installed_capacity_kwp'], ahspCode: 'A.6.1.2.1', unitPrice: 32000000, detailLevel: 'STANDARD', priceNote: 'Referensi inverter on-grid 20 kW per unit. TIDAK ADA kode kanonis inverter PV di AHSP 2026 — NOT_APPLICABLE.' },
        // Professional additions
        { id: 'c-sp-panel', name: 'Panel Proteksi AC/DC Combiner Box Komplit Surge Arrester', category: '02. INVERTER & ELEKTRIKAL', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.6.1.2.1', unitPrice: 8500000, detailLevel: 'PROFESSIONAL', priceNote: 'Referensi combiner box + SPD per sistem. TIDAK ADA kode kanonis combiner box PV di AHSP 2026 — NOT_APPLICABLE.' },
        { id: 'c-sp-kabel', name: 'Kabel NYY 4×6 mm² DC/AC PLTS (per Meter)', category: '02. INVERTER & ELEKTRIKAL', unit: 'm1', calculationRule: 'installed_capacity_kwp * 2', variables: ['installed_capacity_kwp'], ahspCode: '5.1.1.1.36', unitPrice: 89413, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: kabel DC/AC PLTS (item kanonis baru). Panjang asumsi 2 m per kWp (array → inverter → panel).' },
        // Comprehensive additions
        { id: 'c-sp-grounding', name: 'Penangkal Petir Eksternal PLTS', category: '03. PROTEKSI PETIR', unit: 'buah', calculationRule: '2', variables: [], ahspCode: 'SMKK.0173', unitPrice: 3500000, detailLevel: 'COMPREHENSIVE', isOptional: true, mappingStatus: 'VERIFIED', priceNote: 'G5 2026-11-30: dipetakan ke penangkal petir kanonis (sebelumnya paket grounding + penangkal petir tanpa kode). Satuan diperbaiki \'titik\' → \'buah\' mengikuti kanonis.' }
      ],
      assumptions: ['Kapasitas default 20 kWp; panjang kabel asumsi 2 m per kWp — ukur dari layout atap untuk RAB final.'],
      exclusions: ['Tidak termasuk: struktur penguat atap, baterai penyimpan (sistem on-grid tanpa baterai), dan biaya sambung PLN (net-metering / exim).'],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    // -----------------------------------------------------------------------
    // N. RENOVASI & MAINTENANCE (BARU)
    // -----------------------------------------------------------------------
    this.officialTemplates.set('RENOV-HOUSE-FULL', {
      id: 'RENOV-HOUSE-FULL',
      name: 'Renovasi Menyeluruh Rumah Tinggal (Full Overhaul)',
      category: 'RENOVASI_MAINTENANCE',
      subcategory: 'Renovasi Hunian',
      description: 'Paket renovasi menyeluruh: pembongkaran keramik & kusen lama, perbaikan kebocoran atap, penggantian lantai granit baru, plafon gypsum baru, dan cat ulang.',
      badge: 'Renovasi',
      icon: 'RefreshCw',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'renov_area', key: 'renov_area', label: 'Luas Bangunan yang Direnovasi', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 90, min: 30, max: 600, group: 'dimensions' },
        { id: 'num_bathrooms_renov', key: 'num_bathrooms_renov', label: 'Jumlah Kamar Mandi yang Diganti', type: 'NUMBER', required: false, defaultValue: 2, min: 1, max: 6, group: 'general' }
      ],
      components: [
        { id: 'c-rf-demo', name: 'Pembongkaran Lantai Keramik, Plafon Lama & Buang Puing Keluar', category: '01. PEMBONGKARAN', unit: 'm2', calculationRule: 'renov_area * 1.5', variables: ['renov_area'], ahspCode: 'A.2.1.1.1', unitPrice: 35000, detailLevel: 'STANDARD' },
        { id: 'c-rf-floor', name: 'Penggantian Lantai Granit Tile 60x60 cm Baru', category: '02. PERBAIKAN LANTAI', unit: 'm2', calculationRule: 'renov_area * 0.88', variables: ['renov_area'], ahspCode: 'A.4.4.3.1', unitPrice: 295000, detailLevel: 'STANDARD', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60' },
        { id: 'c-rf-ceiling', name: 'Penggantian Plafon Gypsum 9mm Rangka Hollow Baru', category: '03. PERBAIKAN PLAFON', unit: 'm2', calculationRule: 'renov_area * 0.95', variables: ['renov_area'], ahspCode: 'A.4.5.3.2', unitPrice: 85000, detailLevel: 'STANDARD', materialCategory: 'PLAFON', defaultMaterialId: 'MAT-PLA-JAYABOARD-9' },
        { id: 'c-rf-paint', name: 'Pengecatan Ulang Seluruh Dinding Interior & Eksterior', category: '04. PENGECATAN ULANG', unit: 'm2', calculationRule: 'renov_area * 3.5', variables: ['renov_area'], ahspCode: 'A.4.7.1.2', unitPrice: 42000, detailLevel: 'STANDARD', materialCategory: 'CAT_INTERIOR', defaultMaterialId: 'MAT-CAT-NIP-INT' },
        // Professional additions
        { id: 'c-rf-km', name: 'Renovasi Total Kamar Mandi Keramik Dinding & Kloset Duduk Baru', category: '05. KAMAR MANDI', unit: 'unit', calculationRule: 'num_bathrooms_renov', variables: ['num_bathrooms_renov'], ahspCode: 'A.5.1.1.1', unitPrice: 3850000, detailLevel: 'PROFESSIONAL', materialCategory: 'SANITARY', defaultMaterialId: 'MAT-SAN-TOTO-CW420' },
        // Comprehensive additions
        { id: 'c-rf-roof', name: 'Penggantian Rangka Kuda-Kuda Baja Ringan & Atap Baru Anti Bocor', category: '06. ATAP BARU', unit: 'm2', calculationRule: 'renov_area * 1.15', variables: ['renov_area'], ahspCode: 'A.4.2.1.1', unitPrice: 195000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });

    this.officialTemplates.set('RENOV-COMMERCIAL-FACADE', {
      id: 'RENOV-COMMERCIAL-FACADE',
      name: 'Retrofit & Modernisasi Fasad Gedung ACP & Kaca',
      category: 'RENOVASI_MAINTENANCE',
      subcategory: 'Retrofit Fasad Komersial',
      description: 'Penggantian dan peremajaan fasad gedung lama menggunakan panel Aluminium Composite Panel (ACP) PVDF Seven dan kaca stopsol.',
      badge: 'Fasad Modern',
      icon: 'RefreshCw',
      supportedDetailLevels: ['STANDARD', 'PROFESSIONAL', 'COMPREHENSIVE'],
      defaultDetailLevel: 'PROFESSIONAL',
      parameters: [
        { id: 'facade_area', key: 'facade_area', label: 'Luas Bidang Fasad yang Di-retrofit', type: 'NUMBER', unit: 'm²', required: true, defaultValue: 500, min: 50, max: 10000, group: 'dimensions' },
        { id: 'num_floors', key: 'num_floors', label: 'Jumlah Lantai Gedung', type: 'NUMBER', required: false, defaultValue: 3, min: 1, max: 15, group: 'dimensions' }
      ],
      components: [
        { id: 'c-fa-scaffolding', name: 'Pemasangan Scaffolding Kerja & Pengupasan Fasad Lama', category: '01. PERSIAPAN', unit: 'm2', calculationRule: 'facade_area', variables: ['facade_area'], ahspCode: 'A.2.1.1.1', unitPrice: 35000, detailLevel: 'STANDARD' },
        { id: 'c-fa-acp', name: 'Pemasangan Rangka Hollow & Panel ACP Seven PVDF 4 mm', category: '02. FASAD ACP', unit: 'm2', calculationRule: 'facade_area * 0.75', variables: ['facade_area'], ahspCode: 'A.4.6.2.1', unitPrice: 650000, detailLevel: 'STANDARD' },
        { id: 'c-fa-glass', name: 'Pemasangan Kaca Stopsol Panas 8 mm & Kusen Aluminium 4 Inchi', category: '03. KACA & KUSEN', unit: 'm2', calculationRule: 'facade_area * 0.25', variables: ['facade_area'], ahspCode: 'A.4.6.1.1', unitPrice: 485000, detailLevel: 'STANDARD' },
        // Professional additions
        { id: 'c-fa-sealant', name: 'Aplikasi Silicone Weatherseal Joint Sealant Seluruh Sambungan', category: '02. FASAD ACP', unit: 'm1', calculationRule: 'facade_area * 2.5', variables: ['facade_area'], ahspCode: 'A.4.4.3.3', unitPrice: 35000, detailLevel: 'PROFESSIONAL' },
        // Comprehensive additions
        { id: 'c-fa-lighting', name: 'Instalasi Lampu Fasad Wall Washer LED IP67 & Timer Kontrol', category: '04. LIGHTING FASAD', unit: 'titik', calculationRule: 'Math.ceil(facade_area / 25)', variables: ['facade_area'], ahspCode: 'A.6.1.2.1', unitPrice: 1250000, detailLevel: 'COMPREHENSIVE', isOptional: true }
      ],
      metadata: { source: 'EZRAB_OFFICIAL', version: '2.1.0', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-09-25T00:00:00Z' }
    });
  }

  // =========================================================================
  // 2. HELPER: Build standard house components with Detail Levels
  // =========================================================================
  private buildStandardHouseComponents(area: number, floors: number, bathrooms: number): ConstructionComponentTemplate[] {
    // W1 (2026-12-01): argumen floors/bathrooms seed tidak lagi terpaku
    // ke komponen — varian 1/2 lantai dipilih condition num_floors dan
    // kuantitas kamar mandi mengikuti parameter num_bathrooms saat
    // generate. Argumen dipertahankan untuk kompatibilitas pemanggil.
    return [
      // STANDARD (Core Essential Structure & Envelope)
      // G2 (2026-11-30): kode AHSP dipetakan ulang ke katalog AHSP 2026
      // kanonis (officialAhspRepository) — hanya kode yang terverifikasi ada
      // + satuan cocok + komposisi resolver FULL. Harga baked (unitPrice)
      // TIDAK diubah: ia tetap sebagai fallback REFERENCE bila resolver
      // gagal; bila FULL, harga resmi DHSP yang dipakai saat generate.
      { id: 'c-prep-1', name: 'Pembersihan dan Perataan Lapangan Kerja Proyek', category: '01. PEKERJAAN PERSIAPAN', unit: 'm2', calculationRule: 'building_area * 1.25', variables: ['building_area'], ahspCode: 'C.37', unitPrice: 8500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-prep-2', name: 'Pemasangan Bowplank dan Pengukuran Titik As Bangunan', category: '01. PEKERJAAN PERSIAPAN', unit: 'm1', calculationRule: 'Math.sqrt(building_area) * 4 + 4', variables: ['building_area'], ahspCode: '1.1.4.2', unitPrice: 42000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-tanah-1', name: 'Galian Tanah Pondasi Menerus / Footplate', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.45', variables: ['building_area'], ahspCode: '1.2.1.1.1', unitPrice: 88500, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-tanah-2', name: 'Urugan Pasir Alas Bawah Pondasi & Lantai t=5 cm', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.08', variables: ['building_area'], ahspCode: 'A.2.3.1.11', unitPrice: 185000, detailLevel: 'PROFESSIONAL', priceNote: 'Belum ada padanan kanonis "urugan pasir" di AHSP 2026 (yang ada hanya penggalian pasir 1.2.2.1.x) — harga referensi arsip.' },
      // G2: nama "Bertulang" dihapus pada 5 item beton — kode kanonis
      // 2.2.1.4.x hanya mencakup beton (cor) f\'c 20/21 MPa; tulangan dan
      // bekisting kini item sendiri (c-tulangan-*, c-bek-*) agar lingkup
      // harga resmi tidak menggelembung diam-diam. K-225 ≈ f\'c 18,7 MPa
      // → f\'c 20 terdekat; K-250 ≈ f\'c 20,7 MPa → f\'c 21 terdekat.
      // W1 (2026-12-01): pondasi dipisah per condition num_floors (pola
      // tulangan 1FL/2FL) — sebelumnya jenis pondasi terpaku pada
      // floors argumen seed (isMultiFloor) sehingga template 1 lantai
      // dengan num_floors=2 mendapat tulangan footplate tanpa beton
      // footplate, dan sebaliknya. Pada default seed hasilnya identik.
      { id: 'c-pondasi-batukali', name: 'Pondasi Batu Kali Belah 1:5', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.35', variables: ['building_area'], ahspCode: '2.2.2.1.4', unitPrice: 980000, detailLevel: 'STANDARD', condition: 'num_floors < 2', mappingStatus: 'VERIFIED' },
      { id: 'c-pondasi-footplate', name: 'Pondasi Footplate Beton K-250 (f\'c 21 MPa)', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.10', variables: ['building_area'], ahspCode: '2.2.1.4.6', unitPrice: 4700000, detailLevel: 'STANDARD', condition: 'num_floors >= 2', mappingStatus: 'VERIFIED' },
      { id: 'c-sloof', name: 'Beton Sloof K-225 (15/20) f\'c 20 MPa', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.055', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4200000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-kolom', name: 'Beton Kolom K-225 f\'c 20 MPa', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.065', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4850000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-ringbalk', name: 'Beton Balok Gantung & Ringbalk K-225 f\'c 20 MPa', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: 'building_area * 0.045', variables: ['building_area'], ahspCode: '2.2.1.4.5', unitPrice: 4950000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      // W1 (2026-12-01): koefisien antar-lantai sadar num_floors —
      // sebelumnya terpaku untuk 2 lantai sehingga num_floors 3–4
      // (rentang sah parameter, max 4) dihargai persis seperti 2
      // lantai. Bentuk baru identik pada num_floors=2: plat
      // 0,45×0,12 = ((2−1)/2)×0,108 (0,108 = 0,12 × 0,9 faktor void
      // tangga); tangga 2,5 m3 per transisi antar-lantai.
      { id: 'c-plat-lantai', name: 'Pelat Lantai Beton Bondek t=12 cm Lantai 2+ (f\'c 21 MPa)', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: 'building_area * ((num_floors - 1) / num_floors) * 0.108', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4650000, detailLevel: 'STANDARD', condition: 'num_floors >= 2', mappingStatus: 'VERIFIED' },
      { id: 'c-tangga', name: 'Beton Tangga K-250 (f\'c 21 MPa)', category: '03. PEKERJAAN STRUKTUR', unit: 'm3', calculationRule: '2.5 * (num_floors - 1)', variables: ['num_floors'], ahspCode: '2.2.1.4.6', unitPrice: 4900000, detailLevel: 'STANDARD', condition: 'num_floors >= 2', mappingStatus: 'VERIFIED' },
      { id: 'c-dinding', name: 'Pasangan Dinding Bata Ringan t=10 cm', category: '04. PEKERJAAN DINDING', unit: 'm2', calculationRule: 'building_area * 2.2', variables: ['building_area'], ahspCode: '3.6.4.2', unitPrice: 145000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-plester', name: 'Plesteran Dinding Mortar 1:4 Tebal 15 mm (2 Sisi)', category: '04. PEKERJAAN DINDING', unit: 'm2', calculationRule: 'building_area * 4.4', variables: ['building_area'], ahspCode: '3.7.4', unitPrice: 56784, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      { id: 'c-aci', name: 'Acian Dinding Semen Instan Halus (2 Sisi)', category: '04. PEKERJAAN DINDING', unit: 'm2', calculationRule: 'building_area * 4.4', variables: ['building_area'], ahspCode: '3.7.8', unitPrice: 42000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      { id: 'c-keramik', name: 'Lantai Granit Tile 60x60 cm Polished', category: '05. PEKERJAAN LANTAI', unit: 'm2', calculationRule: 'building_area * 0.88', variables: ['building_area'], ahspCode: '3.9.5.3', unitPrice: 295000, detailLevel: 'STANDARD', materialCategory: 'GRANIT', defaultMaterialId: 'MAT-GRA-GRN-60', mappingStatus: 'VERIFIED' },
      { id: 'c-plafon', name: 'Plafon Gypsum Board Tebal 9 mm & Rangka Hollow', category: '08. PEKERJAAN PLAFON', unit: 'm2', calculationRule: 'building_area * 0.95', variables: ['building_area'], ahspCode: '3.5.2.1', unitPrice: 85000, detailLevel: 'PROFESSIONAL', materialCategory: 'PLAFON', defaultMaterialId: 'MAT-PLA-JAYABOARD-9', mappingStatus: 'VERIFIED' },
      { id: 'c-atap-kuda', name: 'Rangka Kuda-Kuda Baja Ringan C-75 t=0.75 mm', category: '06. PEKERJAAN ATAP', unit: 'm2', calculationRule: 'building_area * 1.15', variables: ['building_area'], ahspCode: '2.1.1.1', unitPrice: 195000, detailLevel: 'STANDARD', materialCategory: 'BAJA_RINGAN', defaultMaterialId: 'MAT-KCD-KENCANA-C75', mappingStatus: 'VERIFIED' },
      { id: 'c-atap-genteng', name: 'Penutup Atap Genteng Metal Berpasir', category: '06. PEKERJAAN ATAP', unit: 'm2', calculationRule: 'building_area * 1.15', variables: ['building_area'], ahspCode: '3.1.3.7', unitPrice: 165000, detailLevel: 'STANDARD', materialCategory: 'GENTENG', defaultMaterialId: 'MAT-ATP-SAKURA-ROOF', mappingStatus: 'VERIFIED', priceNote: 'Kode kanonis 3.1.3.7 "atap metal lembaran" (padanan genteng metal terdekat di AHSP 2026).' },
      // Pintu: TIDAK dipetakan — tidak ada kode kanonis per unit pintu
      // (3.11.1.11/12/13 per m2 daun pintu; volume tes Grant-1 mengunci
      // hitungan per daun). Harga tetap referensi arsip.
      { id: 'c-pintu-utama', name: 'Pintu Panel Kayu Solid Pabrikasi Pintu Utama', category: '07. PEKERJAAN KUSEN, PINTU, DAN JENDELA', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.4.6.1.2', unitPrice: 1850000, detailLevel: 'STANDARD' },
      { id: 'c-pintu-kamar', name: 'Pintu Panel HPL Kamar Tidur', category: '07. PEKERJAAN KUSEN, PINTU, DAN JENDELA', unit: 'unit', calculationRule: 'num_bedrooms', variables: ['num_bedrooms'], ahspCode: 'A.4.6.1.2', unitPrice: 1250000, detailLevel: 'PROFESSIONAL' },
      { id: 'c-pintu-km', name: 'Pintu PVC Kamar Mandi Komplit Kunci & Engsel', category: '07. PEKERJAAN KUSEN, PINTU, DAN JENDELA', unit: 'unit', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: 'A.4.6.1.4', unitPrice: 450000, detailLevel: 'STANDARD' },
      { id: 'c-cat-interior', name: 'Pengecatan Dinding Interior Emulsi 2 Lapis', category: '11. PEKERJAAN PENGECATAN', unit: 'm2', calculationRule: 'building_area * 3.2', variables: ['building_area'], ahspCode: '3.8.10.1', unitPrice: 42000, detailLevel: 'PROFESSIONAL', materialCategory: 'CAT_INTERIOR', defaultMaterialId: 'MAT-CAT-NIP-INT', mappingStatus: 'VERIFIED' },
      { id: 'c-cat-plafon', name: 'Pengecatan Plafon Interior Emulsi 2 Lapis', category: '11. PEKERJAAN PENGECATAN', unit: 'm2', calculationRule: 'building_area * 0.95', variables: ['building_area'], ahspCode: '3.8.20.1', unitPrice: 38000, detailLevel: 'PROFESSIONAL', materialCategory: 'CAT_INTERIOR', defaultMaterialId: 'MAT-CAT-NIP-INT', mappingStatus: 'VERIFIED' },
      // G2: satuan diubah 'unit' → 'buah' agar lolos unit-gate kanonis
      // (AHSP memakai 'buah' untuk fixture sanitair).
      { id: 'c-kloset', name: 'Kloset Duduk Monoblok Dual Flush Komplit Aksesoris', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'buah', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: '3.18.3.1', unitPrice: 2450000, detailLevel: 'STANDARD', materialCategory: 'SANITARY', defaultMaterialId: 'MAT-SAN-TOTO-CW420', mappingStatus: 'VERIFIED' },
      { id: 'c-shower', name: 'Shower Mandi Set Stainless Steel', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: 'A.5.1.1.3', unitPrice: 1875923, detailLevel: 'PROFESSIONAL', priceNote: 'MP-B1 (2026-12-01): harga PASAR tier standar Wasser ESS-P150 Rp1.798.000 + upah pasang AHSP CK 2026 Rp77.923,14 (PROXY upah kran) = Rp1.875.923 terpasang — SAMA dengan benchmark pusat A.5.1.1.9 di AHSP_BENCHMARK_RATES (MARKET_REFERENCE, BUKAN harga resmi AHSP). Catatan lama sudah kedaluwarsa: kode kanonis 3.18.6.9 ADA, tetapi tarif DHSP-nya Rp75.682 tampak tidak mencakup unit shower (material termurah terverifikasi Rp934.430) — lihat LEDGER; angka resmi tidak diubah.' },
      { id: 'c-sink', name: 'Kitchen Sink Cuci Piring Stainless 1 Bak + Kran Angsa', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '3.18.2.1', unitPrice: 650000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      { id: 'c-septic', name: 'Bio Septictank Ramah Lingkungan Kapasitas 1000 Liter', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: 'A.5.1.3.1', unitPrice: 3200000, detailLevel: 'STANDARD', priceNote: 'Tidak ada item septictank di katalog AHSP 2026 kanonis (hanya tangki panel/roof tank) — harga referensi arsip.' },
      { id: 'c-titik-lampu', name: 'Instalasi Titik Lampu Kabel NYM 3x1.5 mm dlm Conduit', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'titik', calculationRule: 'Math.ceil(building_area / 4) + 4', variables: ['building_area'], ahspCode: '5.3.1.1', unitPrice: 185000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED' },
      // G2: satuan diubah 'titik' → 'unit' mengikuti field satuan kanonis
      // 5.1.5.13 ("Pemasanga 1 titik Instalasi Stop Kontak", unit: unit).
      { id: 'c-stop-kontak', name: 'Instalasi Titik Stop Kontak Kabel NYM 3x2.5 mm', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'unit', calculationRule: 'Math.ceil(building_area / 6) + 2', variables: ['building_area'], ahspCode: '5.1.5.13', unitPrice: 195000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      // Optional & Comprehensive Works
      // Water heater / AC / kanopi / pagar: TIDAK dipetakan — tidak ada
      // padanan kanonis yang cocok lingkupnya (AC split dinding vs AC split
      // duct 5.5.1.22; kanopi vs rangka atap; pagar hollow vs pagar BRC
      // 1.1.1.5). Harga tetap referensi arsip.
      { id: 'c-opt-water-heater', name: 'Pemasangan Water Heater Listrik 15 Liter + Kran Panas Dingin', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: 'A.5.1.1.3', unitPrice: 2850000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Tidak ada item water heater di katalog AHSP 2026 kanonis — harga referensi arsip.' },
      { id: 'c-opt-ac', name: 'Instalasi Titik AC Split 1 PK & Pipa Tembaga Freon R32', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'titik', calculationRule: 'num_bedrooms', variables: ['num_bedrooms'], ahspCode: 'A.6.1.3.1', unitPrice: 850000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Kode kanonis AC hanya split duct (5.5.1.22, Rp13,67 jt/titik) — bukan split dinding 1 PK; harga referensi arsip.' },
      { id: 'c-opt-canopy', name: 'Kanopi Carport Rangka Hollow Besi Galvanis Atap Polikarbonat', category: '12. PEKERJAAN TAMBAHAN EKSTERIOR', unit: 'm2', calculationRule: '15.0', variables: [], ahspCode: 'A.4.2.1.1', unitPrice: 450000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Tidak ada item kanopi di katalog AHSP 2026 kanonis — harga referensi arsip.' },
      { id: 'c-opt-pagar', name: 'Pagar Depan Minimalis Besi Hollow Galvanis & Pintu Dorong', category: '12. PEKERJAAN TAMBAHAN EKSTERIOR', unit: 'm2', calculationRule: '12.0', variables: [], ahspCode: 'A.4.2.1.1', unitPrice: 650000, detailLevel: 'COMPREHENSIVE', isOptional: true, priceNote: 'Padanan kanonis terdekat (pagar BRC 1.1.1.5) beda lingkup — harga referensi arsip.' },
      // =====================================================================
      // G2 (2026-11-30) — PELENGKAP DAFTAR RUMAH + PEMBEDA TIER MATERIAL.
      // Pola tier (aturan owner, harga material + perintilan):
      //   STANDARD     = material standar/ekonomis + item inti (struktur,
      //                  selubung, fungsi dasar incl. instalasi air).
      //   PROFESSIONAL = material menengah + finishing + MEP dasar.
      //   COMPREHENSIVE (Premium) = material premium (harga lebih tinggi)
      //                  + semua item opsional + detail/pekerjaan luar.
      // Filter level engine bersifat KUMULATIF (STANDARD ⊂ PROFESSIONAL
      // ⊂ COMPREHENSIVE), sehingga "varian material" TIDAK BISA diwujudkan
      // sebagai penggantian harga item yang sama (akan double-counting
      // luasan yang sama). Yang dipakai di sini: tiap tier menambah
      // komponen dengan spesifikasi materialnya sendiri pada lingkup
      // yang BERBEDA — inti di STANDARD, finishing/MEP di PROFESSIONAL,
      // aksen premium pada sub-area distinct (foyer) + pekerjaan luar di
      // COMPREHENSIVE. Bila suatu item premium dimaksudkan sebagai
      // PENGGANTI (bukan tambahan), volume item dasarnya harus dikurangi
      // manual — dicatat di assumptions template.
      // Koefisien volume baru adalah asumsi teknik tipikal rumah tinggal
      // (terdokumentasi per item di bawah + assumptions template); harga
      // hanya dari data EZRAB: HSP kanonis (FULL) atau referensi arsip
      // in-repo / template se-file. Tanpa harga = null (lihat vent).
      // --- STANDARD: inti yang masih hilang ---
      { id: 'c-aanstamping', name: 'Pasangan Batu Kosong (Aanstamping) Alas Pondasi', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.10', variables: ['building_area'], ahspCode: '2.2.2.1.1', unitPrice: 540000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.3.2.1.1 (Rp540.000); harga resmi DHSP 2.2.2.1.1 bila FULL.' },
      { id: 'c-lantai-kerja', name: 'Lantai Kerja Beton f\'c 7,5 MPa t=5 cm', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.05', variables: ['building_area'], ahspCode: '2.2.1.4.1', unitPrice: 890000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.4.1.1.1 (Rp890.000, B-0); harga resmi DHSP 2.2.1.4.1 bila FULL.' },
      { id: 'c-urugan-kembali', name: 'Urugan Kembali Bekas Galian & Pemadatan Manual', category: '02. PEKERJAAN TANAH DAN PONDASI', unit: 'm3', calculationRule: 'building_area * 0.30', variables: ['building_area'], ahspCode: '1.3.1.1', unitPrice: 32000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Volume asumsi 2/3 galian (0,30 dari 0,45). Fallback referensi arsip A.2.3.1.9 (Rp32.000).' },
      // Dekomposisi "beton bertulang": tulangan (120 kg/m3 beton tipikal)
      // + bekisting (3x pakai) sebagai item sendiri, mengikuti struktur
      // AHSP kanonis dan pola katalog-180 (beton + besi + bekisting).
      // Varian 1 lantai vs 2 lantai dipisah lewat condition (formula
      // tidak mendukung ternary): 1FL = sloof+kolom+balok (0,165 m3/m2);
      // 2FL = + plat (0,054) + tangga (2,5 m3) + footplate (0,10).
      { id: 'c-tulangan-1fl', name: 'Penulangan Sloof, Kolom & Balok BjTP <12 mm (Manual)', category: '03. PEKERJAAN STRUKTUR', unit: 'kg', calculationRule: 'building_area * 19.8', variables: ['building_area'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', condition: 'num_floors < 2', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 19,8 kg/m2 = 0,165 m3 beton/m2 × 120 kg/m3 (tipikal rumah tinggal).' },
      { id: 'c-tulangan-2fl', name: 'Penulangan Sloof, Kolom, Balok, Plat, Tangga & Footplate BjTP <12 mm', category: '03. PEKERJAAN STRUKTUR', unit: 'kg', calculationRule: '(building_area * (0.265 + 0.108 * (num_floors - 1) / num_floors) + 2.5 * (num_floors - 1)) * 120', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.1.3', detailLevel: 'STANDARD', condition: 'num_floors >= 2', mappingStatus: 'VERIFIED', priceNote: 'Koefisien 120 kg/m3 beton tipikal; W1: sadar-lantai — 0,265 = 0,055 sloof + 0,065 kolom + 0,045 balok + 0,10 footplate; suku plat 0,108×(lantai−1)/lantai (= 0,054 pada 2 lantai, identik dengan koefisien lama 0,319 total); tangga 2,5 m3 per transisi.' },
      { id: 'c-bek-kolom', name: 'Bekisting Kolom (3x Pakai)', category: '03. PEKERJAAN STRUKTUR', unit: 'm2', calculationRule: 'building_area * 0.9', variables: ['building_area'], ahspCode: '2.2.1.3.3', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Luas bekisting asumsi 0,9 m2 per m2 luas lantai (kolom 20/20, tinggi 3,5 m, ±12 titik per 36 m2).' },
      { id: 'c-bek-balok', name: 'Bekisting Sloof, Balok & Ringbalk (3x Pakai)', category: '03. PEKERJAAN STRUKTUR', unit: 'm2', calculationRule: 'building_area * 1.1', variables: ['building_area'], ahspCode: '2.2.1.3.4', detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Luas bekisting asumsi 1,1 m2 per m2 luas lantai (sloof + balok gantung + ringbalk).' },
      { id: 'c-bek-plat', name: 'Bekisting Plat Lantai & Tangga (3x Pakai)', category: '03. PEKERJAAN STRUKTUR', unit: 'm2', calculationRule: 'building_area * ((num_floors - 1) / num_floors) * 0.9 + 8 * (num_floors - 1)', variables: ['building_area', 'num_floors'], ahspCode: '2.2.1.3.5', detailLevel: 'STANDARD', condition: 'num_floors >= 2', mappingStatus: 'VERIFIED', priceNote: 'W1 (2026-12-01): soffit bekisting = luas plat antar-lantai (tapak × (lantai−1), faktor void 0,9 selaras rumus plat c-plat-lantai) + ±8 m2 bekisting tangga per transisi. Rumus lama (building_area + 8) menghitung soffit sebesar SELURUH luas lantai total — 2,4× luas plat aktual pada T36-2FL (44 vs 24,2 m2) dan tidak konsisten dengan rumus platnya sendiri maupun pola bek-plat template kantor (area×(lantai−1)/lantai).' },
      // Instalasi air perpipaan (sebelumnya hanya fixture): air bersih
      // memakai kode kanonis; air kotor memakai referensi arsip (tidak
      // ada pipa limbah PVC skala rumah di kanonis — yang ada hanya pipa
      // tanah DN 6"/8" 6.4.5.x); vent memakai komposisi kustom dari
      // master harga 2026 (tanpa kode — NOT_APPLICABLE, bukan karangan).
      { id: 'c-pipa-bersih', name: 'Instalasi Pipa Air Bersih PVC AW DN 3/4" + Fitting & Valve', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'm1', calculationRule: 'num_bathrooms * 12 + 8', variables: ['num_bathrooms'], ahspCode: '5.5.4.12', unitPrice: 42000, detailLevel: 'STANDARD', mappingStatus: 'VERIFIED', priceNote: 'Panjang asumsi 12 m/KM + 8 m jalur utama. Fallback referensi arsip A.5.1.2.1 (PVC AW 2", Rp42.000).' },
      { id: 'c-pipa-kotor', name: 'Instalasi Pipa Air Kotor & Limbah PVC D 4" + Fitting', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'm1', calculationRule: 'num_bathrooms * 8 + 6', variables: ['num_bathrooms'], ahspCode: 'A.5.1.2.2', unitPrice: 78000, detailLevel: 'STANDARD', priceNote: 'Panjang asumsi 8 m/KM + 6 m ke septic. Harga referensi arsip A.5.1.2.2 (Rp78.000); belum ada padanan kanonis pipa limbah PVC skala rumah.' },
      { id: 'c-pipa-vent', name: 'Instalasi Pipa Ventilasi (Vent) PVC D 2" ke Atap', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'm1', calculationRule: 'num_bathrooms * 4 + 3', variables: ['num_bathrooms'], detailLevel: 'STANDARD', customComposition: [
        { resourceName: 'Pipa PVC tipe D Ø 2"', resourceType: 'material', coefficient: 1.05, unit: 'm' },
        { resourceName: 'Pekerja', resourceType: 'labor', coefficient: 0.05, unit: 'OH' }
      ], priceNote: 'Tanpa kode AHSP kanonis (tidak ada item vent terverifikasi) — harga komposisi kustom FULL dari master harga 2026 (SE 47/2026): pipa D 2" Rp23.500/m × 1,05 + Pekerja Rp100.000/OH × 0,05 = Rp29.675/m, basis DIRECT_COST (tanpa O&P).' },
      // --- PROFESSIONAL: finishing material menengah + MEP dasar ---
      { id: 'c-keramik-km', name: 'Lantai Homogeneous Tile 40x40 cm Kamar Mandi', category: '05. PEKERJAAN LANTAI', unit: 'm2', calculationRule: 'num_bathrooms * 3.5', variables: ['num_bathrooms'], ahspCode: '3.9.4.2', unitPrice: 215000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.4.4.3.4 (keramik KM 30x30, Rp215.000).' },
      { id: 'c-keramik-dinding', name: 'Dinding Keramik 10x20 cm Kamar Mandi', category: '04. PEKERJAAN DINDING', unit: 'm2', calculationRule: 'num_bathrooms * 9', variables: ['num_bathrooms'], ahspCode: '3.10.1.3', unitPrice: 265000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi keliling ±6 m × tinggi 1,5 m per KM. Fallback referensi arsip A.4.4.3.5 (Rp265.000).' },
      { id: 'c-cat-eksterior', name: 'Pengecatan Dinding Eksterior Weatherproof 2 Lapis', category: '11. PEKERJAAN PENGECATAN', unit: 'm2', calculationRule: 'building_area * 1.6', variables: ['building_area'], ahspCode: '3.8.10.2', unitPrice: 68000, detailLevel: 'PROFESSIONAL', materialCategory: 'CAT_EKSTERIOR', defaultMaterialId: 'MAT-CAT-DULUX-EXT', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.4.7.1.3 (Rp68.000).' },
      { id: 'c-kusen-alu', name: 'Kusen Aluminium Powder Coating (Jendela & Pintu)', category: '07. PEKERJAAN KUSEN, PINTU, DAN JENDELA', unit: 'm1', calculationRule: 'building_area * 0.8', variables: ['building_area'], ahspCode: '3.11.3.1', unitPrice: 165000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Panjang kusen asumsi 0,8 m per m2 luas lantai. Fallback referensi arsip A.4.6.1.1 (Rp165.000).' },
      { id: 'c-jendela', name: 'Jendela Kaca 6 mm Rangka Aluminium', category: '07. PEKERJAAN KUSEN, PINTU, DAN JENDELA', unit: 'm2', calculationRule: 'building_area * 0.22', variables: ['building_area'], ahspCode: '3.11.1.6', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Luas jendela asumsi 22% luas lantai (sebelumnya rumah tanpa item jendela sama sekali).' },
      { id: 'c-wastafel', name: 'Wastafel Cuci Tangan + Kran & Aksesoris', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'buah', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: '3.18.1.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      { id: 'c-floor-drain', name: 'Floor Drain Stainless Steel Anti Bau per KM', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'buah', calculationRule: 'num_bathrooms', variables: ['num_bathrooms'], ahspCode: '3.18.6.1', unitPrice: 125000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.5.1.1.4 (Rp125.000).' },
      { id: 'c-waterproofing', name: 'Waterproofing Semen Base Area Basah Kamar Mandi', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'm2', calculationRule: 'num_bathrooms * 4.5', variables: ['num_bathrooms'], ahspCode: '3.4.3', unitPrice: 95000, detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Luas asumsi lantai KM 3,5 m2 + naikan dinding 1 m2. Fallback referensi arsip A.4.4.3.3 (Rp95.000).' },
      { id: 'c-tandon', name: 'Tandon Air / Toren 700 Liter + Dudukan', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.1.7', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      { id: 'c-pompa', name: 'Pompa Transfer Air Bersih 150 lpm (Centrifugal End Suction)', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'unit', calculationRule: '1', variables: [], ahspCode: '6.1.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      { id: 'c-talang', name: 'Talang Air Hujan Datar/Jurai Seng BJLS 28 Lebar 90 cm', category: '06. PEKERJAAN ATAP', unit: 'm1', calculationRule: 'Math.sqrt(building_area) * 4', variables: ['building_area'], ahspCode: '3.3.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED', priceNote: 'Panjang talang asumsi keliling atap denah bujur sangkar (4 × √luas).' },
      { id: 'c-kran', name: 'Kran Air Diameter 1/2" atau 3/4" (KM, Dapur & Halaman)', category: '10. PEKERJAAN PLAMBING DAN SANITASI', unit: 'buah', calculationRule: 'num_bathrooms * 2 + 1', variables: ['num_bathrooms'], ahspCode: '3.18.6.2.1', detailLevel: 'PROFESSIONAL', mappingStatus: 'VERIFIED' },
      // --- COMPREHENSIVE (Premium): material premium + pekerjaan luar ---
      // Marmer foyer = aksen premium pada sub-area distinct (12% luas
      // lantai), BUKAN pengganti granit — bila dimaksudkan sebagai
      // pengganti, kurangi volume granit (c-keramik) secara manual.
      { id: 'c-marmer', name: 'Lantai Marmer Teralux 30x30 cm Area Foyer (Aksen Premium)', category: '05. PEKERJAAN LANTAI', unit: 'm2', calculationRule: 'building_area * 0.12', variables: ['building_area'], ahspCode: '3.9.6.1', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED' },
      { id: 'c-rumput', name: 'Penanaman Rumput Gajah Mini & Tanah Subur Halaman', category: '12. PEKERJAAN TAMBAHAN EKSTERIOR', unit: 'm2', calculationRule: 'building_area * 0.5', variables: ['building_area'], ahspCode: '4.1.6.2', unitPrice: 45000, detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED', priceNote: 'Fallback referensi arsip A.8.1.1.1 (rumput taman, Rp45.000).' },
      { id: 'c-sumur-resapan', name: 'Sumur Resapan Air Hujan Diameter 80 cm t=100 cm', category: '12. PEKERJAAN TAMBAHAN EKSTERIOR', unit: 'buah', calculationRule: '1', variables: [], ahspCode: '6.6.1.1', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED' },
      { id: 'c-lampu-taman', name: 'Instalasi Titik Lampu Taman / Luar (Kabel NYM)', category: '09. PEKERJAAN INSTALASI LISTRIK', unit: 'titik', calculationRule: '4', variables: [], ahspCode: '5.3.1.34', detailLevel: 'COMPREHENSIVE', mappingStatus: 'VERIFIED' },
      { id: 'c-drainase-halaman', name: 'Saluran U-Ditch 30x30x120 cm Tepi Halaman + Lantai Kerja', category: '12. PEKERJAAN TAMBAHAN EKSTERIOR', unit: 'm1', calculationRule: 'Math.sqrt(building_area) * 4', variables: ['building_area'], ahspCode: '8.1.1.1', unitPrice: 480000, detailLevel: 'COMPREHENSIVE', mappingStatus: 'MAPPED_UNPRICED', priceNote: 'Komposisi kanonis 8.1.1.1 PARTIAL sehingga harga resmi tidak dipakai; fallback referensi template jalan lingkungan c-r-pracetak (U-Ditch 30x30, Rp480.000). Readiness tetap terhitung (kode + satuan cocok). W1: mappingStatus deklarasi dikoreksi VERIFIED → MAPPED_UNPRICED (komposisi PARTIAL, bukan FULL).' }
    ];
  }

  // =========================================================================
  // 3. STORAGE & CRUD FOR USER TEMPLATES ("Template Saya")
  // =========================================================================
  public getCustomTemplates(): RabTemplate[] {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return [];
      const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_TEMPLATES);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  public saveCustomTemplate(template: Omit<RabTemplate, 'id' | 'metadata'> & { id?: string }): RabTemplate {
    const existingList = this.getCustomTemplates();
    const isNew = !template.id || template.id.startsWith('draft-');
    const now = new Date().toISOString();

    const templateId = isNew ? `USER-TMPL-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6)}` : template.id!;

    const savedTemplate: RabTemplate = {
      ...template,
      id: templateId,
      metadata: {
        source: 'USER_TEMPLATE',
        version: '1.0.0',
        createdAt: isNew ? now : (existingList.find(t => t.id === templateId)?.metadata.createdAt || now),
        updatedAt: now
      }
    };

    let updatedList: RabTemplate[];
    if (isNew) {
      updatedList = [savedTemplate, ...existingList];
    } else {
      updatedList = existingList.map(t => (t.id === templateId ? savedTemplate : t));
    }

    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(STORAGE_KEY_CUSTOM_TEMPLATES, JSON.stringify(updatedList));
    }

    return savedTemplate;
  }

  public duplicateTemplate(templateId: string, customName?: string): RabTemplate {
    const template = this.getTemplateById(templateId);
    if (!template) {
      throw new Error(`Template dengan ID "${templateId}" tidak ditemukan.`);
    }

    const { id: _ignoredId, metadata: _ignoredMeta, ...tplData } = template;
    const duplicated = this.saveCustomTemplate({
      ...tplData,
      name: customName || `${template.name} (Salinan)`,
      category: 'TEMPLATE_SAYA',
      badge: 'Template Saya',
    });

    return duplicated;
  }

  public deleteCustomTemplate(templateId: string): boolean {
    const template = this.getTemplateById(templateId);
    if (template?.metadata.source === 'EZRAB_OFFICIAL') {
      throw new Error('Template resmi EZRAB bersifat read-only dan tidak dapat dihapus.');
    }

    const existingList = this.getCustomTemplates();
    const filtered = existingList.filter(t => t.id !== templateId);

    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(STORAGE_KEY_CUSTOM_TEMPLATES, JSON.stringify(filtered));
    }
    return true;
  }

  // =========================================================================
  // 4. RETRIEVAL & QUERYING
  // =========================================================================
  public getAllTemplates(): RabTemplate[] {
    const officials = Array.from(this.officialTemplates.values());
    const customs = this.getCustomTemplates();
    return [...customs, ...officials];
  }

  public getTemplatesByCategory(category: TemplateCategory | 'ALL'): RabTemplate[] {
    const all = this.getAllTemplates();
    if (category === 'ALL') return all;
    if (category === 'TEMPLATE_SAYA') {
      return all.filter(t => t.metadata.source === 'USER_TEMPLATE' || t.category === 'TEMPLATE_SAYA');
    }
    return all.filter(t => t.category === category);
  }

  public getTemplateById(templateId: string): RabTemplate | undefined {
    if (this.officialTemplates.has(templateId)) {
      return this.officialTemplates.get(templateId);
    }
    const customs = this.getCustomTemplates();
    return customs.find(t => t.id === templateId);
  }

  // =========================================================================
  // 5. DETERMINISTIC RAB GENERATION ENGINE
  // =========================================================================
  public generateRabFromTemplate(
    template: RabTemplate,
    userParams: Record<string, any>,
    targetProjectId?: string,
    detailLevel: DetailLevel = 'PROFESSIONAL',
    selectedOptionalItemIds: string[] = []
  ): GeneratedTemplateRabResult {
    // Audit Area B B-06: normalisasi detailLevel di pintu engine.
    // Pemanggil JS/chat bisa mengirim label di luar himpunan sah
    // ('BASIC', 'PREMIUM', huruf kecil); tanpa normalisasi filter
    // komponen jatuh ke "semua non-opsional" dan tier tak dikenal
    // menjadi lebih mahal dari PROFESSIONAL. Alias mengikuti label
    // UI: Premium = COMPREHENSIVE, Basic = STANDARD; sisanya
    // PROFESSIONAL (default terdokumentasi).
    detailLevel = ((): DetailLevel => {
      const raw = String(detailLevel ?? '').trim().toUpperCase();
      if (raw === 'STANDARD' || raw === 'BASIC') return 'STANDARD';
      if (raw === 'COMPREHENSIVE' || raw === 'PREMIUM') return 'COMPREHENSIVE';
      return 'PROFESSIONAL';
    })();
    // 1. Merge default parameter values with user parameters
    const evaluatedParams: Record<string, any> = {};
    // Fase E: parameter wajib tanpa nilai pengguna DAN tanpa default dinyatakan
    // hilang secara eksplisit — tidak diisi dimensi karangan.
    const missingRequiredParams: string[] = [];
    // W1 (2026-12-01): validasi parameter di ENGINE (bukan hanya UI
    // konfigurator) — jalur chat/API yang memanggil generate langsung
    // sebelumnya menerima dimensi 0/negatif/NaN/Infinity dan nilai
    // SELECT di luar opsi, lalu menghasilkan total karangan berstatus
    // COMPLETE (audit W1: 183/183 template menghasilkan total >0 pada
    // dimensi utama = 0). Parameter tidak valid ditandai eksplisit dan
    // generationStatus menjadi INVALID_PARAMS; nilai di luar rentang
    // min/max terdeklarasi (tetapi positif & finite) ditandai
    // outOfRangeParams tanpa memblokir (ekstrapolasi linear tetap sah,
    // mis. gudang 96 m² di bawah min 100 pada contoh multi-gedung).
    const invalidParams: string[] = [];
    const outOfRangeParams: string[] = [];
    for (const p of template.parameters) {
      if (p.required && userParams[p.key] === undefined && p.defaultValue === undefined) {
        missingRequiredParams.push(p.key);
      }
      const provided = userParams[p.key] !== undefined && userParams[p.key] !== '';
      const val = provided
        ? userParams[p.key]
        : (p.defaultValue !== undefined ? p.defaultValue : 0);

      if (p.type === 'NUMBER') {
        const num = Number(val);
        if (provided && !Number.isFinite(num)) {
          invalidParams.push(p.key);
          evaluatedParams[p.key] = 0;
        } else if (provided && num < 0 && (p.min === undefined || p.min >= 0)) {
          invalidParams.push(p.key);
          evaluatedParams[p.key] = 0;
        } else if (provided && num === 0 && p.min !== undefined && p.min > 0) {
          invalidParams.push(p.key);
          evaluatedParams[p.key] = 0;
        } else {
          evaluatedParams[p.key] = Number.isFinite(num) ? num : 0;
          if (provided && ((p.min !== undefined && num < p.min) || (p.max !== undefined && num > p.max))) {
            outOfRangeParams.push(p.key);
          }
        }
      } else if (p.type === 'BOOLEAN') {
        evaluatedParams[p.key] = val === true || val === 'true';
        if (provided && val !== true && val !== false && val !== 'true' && val !== 'false') {
          outOfRangeParams.push(p.key);
        }
      } else if ((p.type === 'SELECT' || p.type === 'MULTI_SELECT') && provided && p.options && p.options.length > 0) {
        const validValues = p.options.map(o => o.value);
        if (!validValues.includes(val)) {
          // Nilai di luar opsi: pakai default terdeklarasi agar generate
          // tetap deterministik, tetapi tandai INVALID_PARAMS supaya
          // konsumen memblokir penerapan (sebelumnya item kondisional
          // hilang diam-diam, mis. atap AGR-LIVESTOCK-BARN).
          invalidParams.push(p.key);
          evaluatedParams[p.key] = p.defaultValue !== undefined ? p.defaultValue : val;
        } else {
          evaluatedParams[p.key] = val;
        }
      } else {
        evaluatedParams[p.key] = val;
      }
    }

    // Include other passed variables
    for (const [k, v] of Object.entries(userParams)) {
      if (evaluatedParams[k] === undefined) {
        evaluatedParams[k] = !isNaN(Number(v)) ? Number(v) : v;
      }
    }

    // 2. Generate items via dedicated or universal generator
    let items: RabItem[] = [];
    if (typeof template.generateRabItems === 'function') {
      try {
        items = template.generateRabItems(evaluatedParams, detailLevel, selectedOptionalItemIds);
      } catch (err) {
        console.warn(`Template ${template.id} generator failed, falling back to components:`, err);
        items = this.generateDefaultItemsFromComponents(template, evaluatedParams, detailLevel, selectedOptionalItemIds, targetProjectId);
      }
    } else {
      items = this.generateDefaultItemsFromComponents(template, evaluatedParams, detailLevel, selectedOptionalItemIds, targetProjectId);
    }

    // 3. Attach projectId & assign IDs if missing
    const now = Date.now();
    const pid = targetProjectId || 'PROJ-DEFAULT';
    const finalItems: RabItem[] = items.map((item, idx) => ({
      ...item,
      id: item.id || `rab-${now}-${idx + 1}-${Math.random().toString(36).substr(2, 4)}`,
      projectId: pid,
      no: idx + 1
    }));

    // 4. Calculate total & summary
    let totalEstimate = 0;
    const categorySummaries: Record<string, number> = {};
    const traceability: TraceabilityRecord[] = [];

    // Fase F.8: akumulasi ringkasan kejujuran harga.
    const priceSummary: TemplatePriceSummary = {
      totalItems: finalItems.length,
      officialCount: 0,
      referenceCount: 0,
      manualCount: 0,
      unpricedCount: 0,
      mappingFailedCount: 0,
      totalStatus: 'COMPLETE'
    };
    const isUserTemplate = template.metadata.source === 'USER_TEMPLATE';

    for (const item of finalItems) {
      // Aturan Phase 2J: null price → null amount (audit trail, bukan 0).
      const amt = item.unitPrice == null ? null : SafeDecimalEngine.safeMultiply(item.volume, item.unitPrice, 0);
      totalEstimate = SafeDecimalEngine.safeAdd(totalEstimate, amt ?? 0);
      const cat = item.category || '01. PEKERJAAN PERSIAPAN';
      categorySummaries[cat] = SafeDecimalEngine.safeAdd(categorySummaries[cat] || 0, amt);

      // Label sumber harga HARUS berasal dari resolusi nyata di item —
      // bukan dari sekadar adanya ahspCode (perilaku lama yang menyesatkan).
      let tracePriceSource: string;
      if (item.priceSourceKind === 'OFFICIAL_AHSP') {
        tracePriceSource = 'OFFICIAL_AHSP';
        priceSummary.officialCount++;
      } else if (item.unitPrice == null) {
        tracePriceSource = 'UNPRICED';
        priceSummary.unpricedCount++;
      } else if (isUserTemplate) {
        tracePriceSource = 'REFERENCE_PRICE';
        priceSummary.manualCount++;
      } else {
        tracePriceSource = 'REFERENCE_PRICE';
        priceSummary.referenceCount++;
      }
      if (
        item.ahspMappingStatus === 'NEEDS_MAPPING' ||
        item.ahspMappingStatus === 'UNIT_MISMATCH' ||
        item.ahspMappingStatus === 'MAPPED_UNPRICED'
      ) {
        priceSummary.mappingFailedCount++;
      }

      traceability.push({
        itemId: item.id,
        itemNo: item.no,
        wbsCode: item.code,
        description: item.description,
        volume: item.volume,
        unit: item.unit,
        calculationTrace: item.notes || `Volume: ${item.volume} ${item.unit}`,
        ahspCode: item.ahspCode,
        unitPrice: item.unitPrice,
        amount: amt,
        priceSource: tracePriceSource,
        mappingStatus: item.ahspMappingStatus,
        validationStatus: item.notes && item.notes.includes('Volume: INVALID') ? 'INVALID' : 'VALID',
        priceSourceName: item.priceSourceName ?? null
      });
    }
    priceSummary.totalStatus = priceSummary.unpricedCount > 0 ? 'PARTIAL' : 'COMPLETE';

    return {
      templateId: template.id,
      templateName: template.name,
      templateVersion: template.metadata.version,
      detailLevel,
      evaluatedParameters: evaluatedParams,
      selectedOptionalItemIds,
      items: finalItems,
      totalEstimate,
      itemCount: finalItems.length,
      categorySummaries,
      traceability,
      generatedAt: new Date().toISOString(),
      priceSummary,
      // B-07: item bervolume INVALID (formula rusak) menurunkan status
      // dari COMPLETE — totalnya parsial walau parameter sah.
      invalidVolumeItemCount: finalItems.filter(
        (item) => item.notes && item.notes.includes('Volume: INVALID'),
      ).length,
      generationStatus: invalidParams.length > 0
        ? 'INVALID_PARAMS'
        : missingRequiredParams.length > 0
          ? 'INCOMPLETE_MISSING_PARAMS'
          : finalItems.some((item) => item.notes && item.notes.includes('Volume: INVALID'))
            ? 'PARTIAL_INVALID_VOLUME'
            : 'COMPLETE',
      missingRequiredParams,
      invalidParams,
      outOfRangeParams
    };
  }

  /**
   * Universal Component Evaluator with Detail Level, Condition, and Optional Filter
   */
  private generateDefaultItemsFromComponents(
    template: RabTemplate,
    params: Record<string, any>,
    detailLevel: DetailLevel = 'PROFESSIONAL',
    selectedOptionalItemIds: string[] = [],
    projectId?: string
  ): RabItem[] {
    const rabItems: RabItem[] = [];
    const components = template.components || [];
    const materialService = MaterialLibraryService.getInstance();
    const projectSpec = projectId ? materialService.getProjectSpec(projectId) : null;

    // Context dictionary for formula variable substitutions
    const context: Record<string, any> = {};
    for (const [k, v] of Object.entries(params)) {
      // W1 (2026-12-01): boolean dipertahankan sebagai boolean —
      // sebelumnya Number(true)=1 membuat kondisi 'has_drainage === true'
      // terevaluasi '1 === true' → false sehingga komponen drainase
      // jalan rigid hilang pada parameter default (golden RIGID turun
      // Rp654,9 jt). Kondisi boolean lain di katalog mengalami hal sama.
      if (typeof v === 'boolean') {
        context[k] = v;
      } else if (typeof v === 'number') {
        context[k] = v;
      } else if (!isNaN(Number(v))) {
        context[k] = Number(v);
      } else {
        context[k] = v;
      }
    }

    // Evaluate space quantities if present
    if (template.spaces && template.spaces.length > 0) {
      for (const sp of template.spaces) {
        let count = 1;
        if (!isNaN(Number(sp.quantityRule))) {
          count = Number(sp.quantityRule);
        } else if (context[sp.quantityRule] !== undefined) {
          count = Number(context[sp.quantityRule]) || 1;
        }
        context[`space_count_${sp.id}`] = count;
        if (sp.targetArea) {
          context[`space_area_${sp.id}`] = SafeDecimalEngine.safeMultiply(count, sp.targetArea);
        }
      }
    }

    let itemIndex = 1;
    for (const comp of components) {
      // 1. DETAIL LEVEL FILTER
      // STANDARD: only STANDARD items
      // PROFESSIONAL: STANDARD + PROFESSIONAL items
      // COMPREHENSIVE: all items
      const compLevel: DetailLevel = comp.detailLevel || 'PROFESSIONAL';
      if (detailLevel === 'STANDARD' && compLevel !== 'STANDARD') {
        continue;
      }
      if (detailLevel === 'PROFESSIONAL' && compLevel === 'COMPREHENSIVE' && !comp.isOptional) {
        continue;
      }

      // 2. OPTIONAL WORKS FILTER
      if (comp.isOptional) {
        const isIncluded = selectedOptionalItemIds.includes(comp.id);
        // In COMPREHENSIVE mode, include optional works by default unless explicitly excluded
        if (!isIncluded && detailLevel !== 'COMPREHENSIVE') {
          continue;
        }
      }

      // 3. CONDITIONAL RULES EVALUATION
      if (comp.condition && comp.condition.trim() !== '') {
        const conditionPasses = this.evaluateCondition(comp.condition, context);
        if (!conditionPasses) {
          continue;
        }
      }

      // 4. DETERMINISTIC VOLUME EVALUATION
      let volume = 1.0;
      let formulaUsed = comp.calculationRule;
      let volumeValid = true;

      try {
        if (!comp.calculationRule || comp.calculationRule.trim() === '') {
          volume = 1.0;
        } else {
          volume = this.evaluateFormula(comp.calculationRule, context);
        }
      } catch {
        // W1: pengecualian evaluator = volume tak valid (ditandai
        // INVALID di guard bawah), bukan kuantitas 1 karangan.
        volume = NaN;
      }

      // Fase E guard: NaN/Infinity/negatif tidak pernah lolos sebagai volume.
      // Nilai tak valid ditandai INVALID dan volumenya dinolkan secara terlihat
      // (bukan diklem diam-diam menjadi angka karangan).
      // W1 (2026-12-01): clamp Math.max(0.01, volume) DIHAPUS — volume
      // hasil rumus 0 (mis. dimensi 0) sebelumnya dinaikkan diam-diam
      // menjadi 0,01 sehingga item berharga menghasilkan total karangan
      // (jalan panjang 0 m → Rp57.768). Volume 0 yang sah kini tetap 0
      // (amount 0); tidak ada volume sah <0,01 pada default katalog
      // (probe W1: 0 item bervolume 0,01 pada parameter default).
      if (!Number.isFinite(volume) || volume < 0) {
        volumeValid = false;
        volume = 0;
      } else {
        // Safe rounding to 2 decimal places
        volume = SafeDecimalEngine.safeRound(volume, 2);
      }

      // W7 (§7/S3-6 + G7, 2026-11-22) — trace QTO terstruktur per item,
      // mengikuti pola GeneratedWorkItemResult parametric engine
      // (formula + formulaInputs). Aritmetika TIDAK diubah: trace hanya
      // merekam rumus + nilai parameter yang dirujuk rumus itu saat
      // evaluasi. `formulaInputs` dibatasi ke identifier yang muncul di
      // rule (bukan seluruh context) agar audit per-input tepat.
      // `sourceComponentId` (comp.id) menggantikan tautan item↔komponen
      // berbasis nama di computeVolumeBasis/traceItemSpecs (G7).
      // volumeSource 'CALCULATOR': volume dievaluasi deterministik dari
      // rule template (kode, bukan karangan AI).
      const ruleText = comp.calculationRule && comp.calculationRule.trim() !== ''
        ? comp.calculationRule
        : null;
      const formulaInputs: Record<string, number | string> = {};
      if (ruleText) {
        const identifiers = new Set(ruleText.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
        for (const key of identifiers) {
          if (key === 'Math') continue;
          const v = context[key];
          if (typeof v === 'number' || typeof v === 'string') formulaInputs[key] = v;
        }
      }
      const qtoTrace: ChatQtoTrace = {
        formula: ruleText,
        formulaInputs,
        volumeSource: 'CALCULATOR',
        sourceComponentId: comp.id,
      };

      // 5. HONEST AHSP & MATERIAL PRICING RESOLUTION (Katalog 180, Fase F)
      // Urutan resolusi yang jujur:
      //   a) Resolver resmi AHSP 2026 — hanya bila kode ada di katalog kanonis,
      //      satuan lolos unit-gate, dan komposisi resolver FULL.
      //   b) Harga material tertaut (ekosistem material) — REFERENCE_PRICE.
      //   c) Harga bawaan komponen template — REFERENCE_PRICE (tidak pernah
      //      dilabeli resmi; termasuk seluruh harga seed legacy).
      //   d) Tidak ada sumber → unitPrice null (BUKAN 0, BUKAN angka fallback).
      const ahspCode = comp.ahspCode || '';
      let materialName = '';

      // Check Material Linkage
      let targetMaterialId = comp.defaultMaterialId;
      if (projectSpec && comp.materialCategory) {
        const defaultForCategory = projectSpec.categoryDefaults[comp.materialCategory.toUpperCase()];
        if (defaultForCategory) {
          targetMaterialId = defaultForCategory;
        }
      }
      if (projectSpec?.itemOverrides[comp.id]) {
        targetMaterialId = projectSpec.itemOverrides[comp.id].materialId;
      }

      let materialReferencePrice: number | null = null;
      // Final Fix: metadata hulu JANGAN dibuang — diteruskan ke resolver
      // (hanya bila harga ditemukan; cabang PRICE_NOT_FOUND ber-unitPrice 0
      // tidak lolos guard di bawah, sehingga tanggal "now" daruratnya tidak
      // pernah diplumbing).
      let materialMeta: { supplier: string; effectiveDate: string; location: string } | null = null;
      if (targetMaterialId) {
        const mat = materialService.getMaterialById(targetMaterialId);
        if (mat) {
          materialName = mat.name;
          if (!comp.unitPrice) {
            const matPriceRes = materialService.getMaterialPrice(targetMaterialId);
            if (matPriceRes.unitPrice > 0) {
              materialReferencePrice = matPriceRes.unitPrice;
              materialMeta = {
                supplier: matPriceRes.supplier,
                effectiveDate: matPriceRes.effectiveDate,
                location: matPriceRes.location
              };
            }
          }
        }
      }

      const resolution = this.resolveTemplateComponentPrice(comp, materialReferencePrice, materialMeta);
      const unitPrice = resolution.unitPrice;
      const total = unitPrice == null ? null : SafeDecimalEngine.safeMultiply(volume, unitPrice, 0);

      // W1 (2026-12-01) — kontrak rincian harga: materialPrice +
      // laborPrice + equipmentPrice HARUS berjumlah unitPrice (kontrak
      // RabItem yang diasumsikan konsumen rincian AHSP; formulaEngine &
      // rabCostAuditEngine bahkan menghitung ulang unitPrice dari
      // jumlah rincian). Sebelumnya cabang OFFICIAL_AHSP menyimpan
      // rincian BIAYA LANGSUNG komposisi master sedangkan unitPrice
      // adalah DHSP (termasuk overhead) — 1.967 item rincian< harga dan
      // 121 item rincian>harga pada probe W1, sehingga rincian AHSP
      // yang ditampilkan tidak pernah berjumlah HSP-nya. Rincian kini
      // dialokasikan proporsional terhadap unitPrice (rasio komponen
      // master dipertahankan; overhead DHSP terdistribusi proporsional
      // dan dinyatakan di priceSourceExplanation). Bila biaya langsung
      // master MELEBIHI DHSP (overhead negatif — anomali data DHSP,
      // mis. 3.18.1.1 wastafel 1,65×, 5.4.3.6 controller 63×), item
      // ditandai isPartial + peringatan agar anomali tidak tertutup
      // alokasi. Tanpa rincian komposisi, alokasi 70/25/5 dipertahankan
      // tetapi kini dinyatakan sebagai proporsi standar di penjelasan.
      let displaySplits: { material: number; labor: number; equipment: number } | null = null;
      let splitWarning: string | null = null;
      if (unitPrice != null && unitPrice > 0) {
        if (resolution.splits) {
          const directSum = resolution.splits.material + resolution.splits.labor + resolution.splits.equipment;
          if (directSum > 0) {
            const scale = unitPrice / directSum;
            const raw = {
              material: resolution.splits.material * scale,
              labor: resolution.splits.labor * scale,
              equipment: resolution.splits.equipment * scale
            };
            const floored = {
              material: Math.floor(raw.material),
              labor: Math.floor(raw.labor),
              equipment: Math.floor(raw.equipment)
            };
            // Sisa pembulatan ke komponen pecahan terbesar agar jumlah
            // persis unitPrice (target integer bila unitPrice integer).
            const target = Math.round(unitPrice);
            let remainder = target - (floored.material + floored.labor + floored.equipment);
            const order = (Object.keys(raw) as Array<keyof typeof raw>)
              .sort((a, b) => (raw[b] - floored[b]) - (raw[a] - floored[a]));
            for (const k of order) {
              if (remainder <= 0) break;
              floored[k] += 1;
              remainder -= 1;
            }
            displaySplits = floored;
            if (directSum > unitPrice + 3) {
              splitWarning = `Komposisi biaya langsung master (Rp${Math.round(directSum).toLocaleString('id-ID')}) melebihi harga satuan yang dipakai (Rp${Math.round(unitPrice).toLocaleString('id-ID')}) untuk kode ${comp.ahspCode || '-'} — rincian dialokasikan proporsional; verifikasi data DHSP/komposisi.`;
            } else if (directSum < unitPrice * 0.8) {
              // Overhead DHSP wajar 10–15% (rasio langsung/HSP ≥ 0,87);
              // di bawah 0,8 komposisi master hanya mencakup sebagian
              // harga (mis. F.46 makadam: komponen peralatan saja).
              splitWarning = `Komposisi master (Rp${Math.round(directSum).toLocaleString('id-ID')}) hanya mencakup ${Math.round((directSum / unitPrice) * 100)}% harga satuan (Rp${Math.round(unitPrice).toLocaleString('id-ID')}) untuk kode ${comp.ahspCode || '-'} — rincian dialokasikan proporsional dan bersifat parsial.`;
            }
          } else {
            displaySplits = { material: 0, labor: 0, equipment: 0 };
            splitWarning = `Kode ${comp.ahspCode || '-'} berharga tanpa rincian komponen (komposisi kosong) — rincian bahan/upah/alat tidak tersedia.`;
          }
        } else {
          const material = Math.round(unitPrice * 0.7);
          const labor = Math.round(unitPrice * 0.25);
          displaySplits = { material, labor, equipment: Math.round(unitPrice) - material - labor };
        }
      }

      rabItems.push({
        id: `rab-${Date.now()}-${itemIndex}`,
        projectId: projectId || '',
        no: itemIndex,
        code: comp.wbsCode || `${itemIndex}`,
        category: comp.category,
        sectionName: comp.category,
        description: comp.name,
        volume,
        unit: comp.unit,
        volumeSource: 'CALCULATOR',
        sourceComponentId: comp.id,
        qtoTrace,
        ...(ruleText ? { calculationFormula: ruleText } : {}),
        materialPrice: displaySplits ? displaySplits.material : undefined,
        laborPrice: displaySplits ? displaySplits.labor : undefined,
        equipmentPrice: displaySplits ? displaySplits.equipment : undefined,
        ...(splitWarning ? { isPartial: true, priceValidationWarnings: [splitWarning] } : {}),
        unitPrice,
        amount: total,
        totalPrice: total,
        priceStatus: unitPrice == null ? 'PRICE_UNRESOLVED' : 'PRICE_RESOLVED',
        priceSourceKind: resolution.kind,
        priceSourceLabel: resolution.label,
        priceSourceExplanation: resolution.explanation,
        ...(resolution.priceCostBasis ? { priceCostBasis: resolution.priceCostBasis } : {}),
        priceSourceName: resolution.sourceName,
        priceSourceSupplier: resolution.sourceSupplier,
        priceSourceDate: resolution.sourceDate,
        priceSourceRegion: resolution.sourceRegion,
        ahspMappingStatus: resolution.mappingStatus,
        ahspCode: ahspCode || undefined,
        notes: `Rule: ${formulaUsed} | Detail: ${compLevel}${materialName ? ` | Material: ${materialName}` : ''} | Harga: ${resolution.label}${volumeValid ? '' : ' | Volume: INVALID (formula menghasilkan nilai tak valid)'}`
      });

      itemIndex++;
    }

    return rabItems;
  }

  /**
   * Katalog 180 (Fase F) — Resolusi harga satu komponen template.
   *
   * Gerbang resmi (satu-satunya jalan menuju label OFFICIAL_AHSP):
   *   1. Kode harus ada di katalog AHSP 2026 kanonis (officialAhspRepository,
   *      alias-aware, quarantine-aware).
   *   2. Satuan komponen harus kompatibel dengan satuan resmi (unit-gate
   *      `unitsCompatible` — fail-safe, tidak pernah dikalikan diam-diam).
   *   3. priceResolver2026.resolveAhspUnitPrice harus menghasilkan komposisi
   *      FULL dengan hspPrice > 0. Harga resmi adalah harga DHSP (sudah
   *      termasuk overhead & profit menurut SE DJBK No. 47/SE/Dk/2026) —
   *      lihat catatan Fase G di laporan: JANGAN ditambah overhead/profit
   *      global lagi untuk item OFFICIAL_AHSP.
   * Gagal di gerbang mana pun → harga referensi komponen (REFERENCE_PRICE)
   * atau null. Tidak ada fallback angka karangan.
   *
   * Custom AHSP (W8, S3-12): bila komponen mendeklarasikan
   * `customComposition` dan komposer menghasilkan FULL, harga = jumlah
   * biaya langsung komponen (kind CUSTOM_COMPOSED, basis DIRECT_COST).
   * Cabang ini berjalan sesudah gerbang resmi, sebelum harga referensi
   * material; komposisi PARTIAL jatuh ke cabang berikut tanpa memakai
   * jumlah parsial.
   */
  private resolveTemplateComponentPrice(
    comp: ConstructionComponentTemplate,
    materialReferencePrice: number | null,
    materialMeta?: { supplier: string; effectiveDate: string; location: string } | null
  ): {
    unitPrice: number | null;
    kind: 'OFFICIAL_AHSP' | 'MARKET_REFERENCE' | 'CUSTOM_COMPOSED' | 'UNRESOLVED';
    label: string;
    explanation: string;
    sourceName: string | null;
    /** Final Fix: metadata sumber pasar — null di semua cabang non-material. */
    sourceSupplier: string | null;
    sourceDate: string | null;
    sourceRegion: string | null;
    mappingStatus: AhspMappingStatus;
    splits?: { labor: number; material: number; equipment: number };
    /**
     * Basis biaya harga satuan (§17.1, Gelombang 2 2026-11-13). Hanya
     * cabang OFFICIAL_AHSP yang mengisinya ('HSP' — harga DHSP sudah
     * mengandung O&P); cabang lain membiarkannya kosong (basis tidak
     * terbukti → fail-closed, O&P tetap ditagih).
     */
    priceCostBasis?: 'HSP' | 'DIRECT_COST';
  } {
    let mappingStatus: AhspMappingStatus = comp.ahspCode ? 'NEEDS_MAPPING' : 'NOT_APPLICABLE';

    if (comp.ahspCode) {
      try {
        const canonical = officialAhspRepository.getOfficialAhsp(comp.ahspCode);
        if (canonical) {
          const unitOk =
            !!canonical.unit && !!comp.unit && unitsCompatible(canonical.unit, comp.unit);
          if (!unitOk) {
            mappingStatus = 'UNIT_MISMATCH';
          } else {
            const composition = priceResolver2026.resolveAhspUnitPrice(canonical);
            if (composition.pricingStatus === 'FULL' && composition.hspPrice != null && composition.hspPrice > 0) {
              return {
                unitPrice: composition.hspPrice,
                kind: 'OFFICIAL_AHSP',
                label: 'Harga Resmi AHSP 2026',
                explanation: `Kode ${comp.ahspCode} terverifikasi di katalog AHSP 2026 kanonis; komposisi resolver FULL (${composition.resolvedComponents}/${composition.totalComponents} komponen). Harga DHSP termasuk overhead & profit (SE DJBK No. 47/SE/Dk/2026). Rincian bahan/upah/alat dialokasikan proporsional terhadap HSP DHSP (rasio komponen master dipertahankan).`,
                sourceName: composition.provenanceSource || 'SE DJBK No. 47/SE/Dk/2026',
                sourceSupplier: null,
                sourceDate: null,
                sourceRegion: null,
                mappingStatus: 'VERIFIED',
                // §17.1: harga ini DHSP (sudah mengandung O&P) — tandai
                // basisnya agar engine rekap membebaskannya dari O&P.
                priceCostBasis: 'HSP',
                splits: {
                  labor: composition.labor.subtotalPerUnit,
                  material: composition.material.subtotalPerUnit,
                  equipment: composition.equipment.subtotalPerUnit
                }
              };
            }
            mappingStatus = 'MAPPED_UNPRICED';
          }
        }
      } catch {
        // Resolver/katalog gagal dibaca → perlakukan sebagai belum terpetakan.
        mappingStatus = comp.ahspCode ? 'NEEDS_MAPPING' : 'NOT_APPLICABLE';
      }
    }

    // Custom AHSP (W8, S3-12): komponen tanpa kode katalog (atau kode yang
    // gagal gerbang resmi di atas) bisa berharga via rakitan komponen
    // ber-provenance — BUKAN harga resmi (kind CUSTOM_COMPOSED, basis
    // DIRECT_COST: jumlah biaya langsung, tanpa O&P). Cabang ini berjalan
    // SEBELUM harga referensi material: komposisi penuh adalah harga item
    // kerja utuh, sedangkan harga material hanya proksi satu bahan.
    // Komposisi PARTIAL/MISSING jatuh ke cabang berikut (jumlah parsial
    // TIDAK PERNAH dipakai sebagai harga).
    if (comp.customComposition && comp.customComposition.length > 0) {
      const composed = composeCustomAhspPrice(comp.customComposition);
      if (composed.status === 'FULL' && composed.unitPrice != null && composed.unitPrice > 0) {
        const lineSummary = composed.lines
          .map((l) => `${l.resourceName} ${l.coefficient} ${l.unit} @ Rp${Math.round(l.unitPrice as number).toLocaleString('id-ID')}`)
          .join('; ');
        return {
          unitPrice: composed.unitPrice,
          kind: 'CUSTOM_COMPOSED',
          label: 'Harga Komposisi Kustom',
          explanation: `AHSP kustom rakitan komponen (${composed.resolved}/${composed.total} komponen ter-resolve di master harga 2026): ${lineSummary}. Harga = jumlah biaya langsung komponen, tanpa overhead & profit — bukan harga resmi AHSP.${comp.ahspCode ? ` Kode ${comp.ahspCode} tidak menghasilkan harga resmi (status: ${mappingStatus}).` : ''}`,
          sourceName: 'Master harga 2026 (komposisi kustom)',
          sourceSupplier: null,
          sourceDate: null,
          sourceRegion: null,
          mappingStatus,
          // §17.1: komposisi adalah biaya langsung (tanpa O&P) — O&P
          // rekap tetap berlaku, seperti harga kanonis DED.
          priceCostBasis: 'DIRECT_COST',
          splits: composed.splits,
        };
      }
    }

    if (materialReferencePrice != null && materialReferencePrice > 0) {
      // Final Fix: cabang material kini membawa metadata hulu (pemasok /
      // tanggal berlaku / wilayah) lewat field khusus — bukan lagi
      // sourceName null. Nama pemasok juga menjadi priceSourceName agar
      // preview & ekspor yang sudah membaca field itu menampilkan sumbernya.
      // Explanation sengaja TIDAK mengulang metadata (field khusus sudah
      // membawanya; preview & kolom Sumber Excel merender dari field).
      return {
        unitPrice: materialReferencePrice,
        kind: 'MARKET_REFERENCE',
        label: 'Harga Referensi Material',
        explanation: 'Harga dari ekosistem material tertaut komponen — harga referensi, bukan harga resmi AHSP. Rincian bahan/upah/alat adalah alokasi proporsi standar 70/25/5, bukan rincian AHSP.',
        sourceName: materialMeta?.supplier ?? null,
        sourceSupplier: materialMeta?.supplier ?? null,
        sourceDate: materialMeta?.effectiveDate ?? null,
        sourceRegion: materialMeta?.location || null,
        mappingStatus
      };
    }

    if (comp.unitPrice != null && Number.isFinite(comp.unitPrice) && comp.unitPrice > 0) {
      return {
        unitPrice: comp.unitPrice,
        kind: 'MARKET_REFERENCE',
        label: 'Harga Referensi',
        explanation: comp.ahspCode
          ? `Kode ${comp.ahspCode} belum terpetakan ke katalog AHSP 2026 kanonis (status: ${mappingStatus}); harga yang dipakai adalah harga referensi template, BUKAN harga resmi AHSP. Rincian bahan/upah/alat adalah alokasi proporsi standar 70/25/5, bukan rincian AHSP.`
          : 'Komponen tanpa kode AHSP; harga referensi template, bukan harga resmi AHSP. Rincian bahan/upah/alat adalah alokasi proporsi standar 70/25/5, bukan rincian AHSP.',
        sourceName: null,
        sourceSupplier: null,
        sourceDate: null,
        sourceRegion: null,
        mappingStatus
      };
    }

    return {
      unitPrice: null,
      kind: 'UNRESOLVED',
      label: 'Harga Belum Tersedia',
      explanation: comp.ahspCode
        ? `Kode ${comp.ahspCode} berstatus ${mappingStatus} dan komponen tidak memiliki harga referensi — harga dibiarkan kosong (null), bukan Rp0.`
        : 'Komponen tidak memiliki kode AHSP maupun harga referensi — harga dibiarkan kosong (null), bukan Rp0.',
      sourceName: null,
      sourceSupplier: null,
      sourceDate: null,
      sourceRegion: null,
      mappingStatus
    };
  }

  /**
   * Katalog 180 (Fase H) — Kesiapan pemetaan AHSP satu template, dihitung dari
   * katalog kanonis (lookup kode + unit-gate saja; tanpa komposisi harga,
   * sehingga murah untuk dirender di katalog). "Terverifikasi" di sini berarti
   * kode ditemukan di katalog AHSP 2026 kanonis dan satuannya kompatibel —
   * status harga final tetap ditentukan saat generate.
   */
  public getTemplateMappingReadiness(template: RabTemplate): TemplateMappingReadiness {
    const components = template.components || [];
    let verifiedCodeCount = 0;
    let needsMappingCount = 0;
    let noCodeCount = 0;
    for (const comp of components) {
      if (!comp.ahspCode) {
        noCodeCount++;
        continue;
      }
      const canonical = officialAhspRepository.getOfficialAhsp(comp.ahspCode);
      if (canonical && canonical.unit && comp.unit && unitsCompatible(canonical.unit, comp.unit)) {
        verifiedCodeCount++;
      } else {
        needsMappingCount++;
      }
    }
    return {
      totalComponents: components.length,
      verifiedCodeCount,
      needsMappingCount,
      noCodeCount,
      readinessPercent: components.length === 0 ? 0 : Math.round((verifiedCodeCount / components.length) * 100)
    };
  }

  /**
   * Deterministic boolean condition evaluator
   * Supports: >, <, >=, <=, ===, !==, true, false
   */
  public evaluateCondition(condition: string, context: Record<string, any>): boolean {
    let expr = condition.trim();

    for (const [key, val] of Object.entries(context)) {
      const reg = new RegExp(`\\b${key}\\b`, 'g');
      if (typeof val === 'string') {
        // W1 (2026-12-01): escape kutip/backslash — nilai parameter
        // string (mis. dari teks chat) sebelumnya disisipkan mentah ke
        // Function() sehingga kutip tunggal di dalam nilai dapat
        // mengubah ekspresi yang dievaluasi (injeksi ekspresi).
        const escaped = val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        expr = expr.replace(reg, `'${escaped}'`);
      } else {
        expr = expr.replace(reg, String(val));
      }
    }

    // W1: whitelist charset ekspresi perbandingan (identifier, angka,
    // string berkutip tunggal, operator perbandingan/aritmetika/logika).
    // Di luar itu (backtick, titik koma, kurung siku, $) → gagal tertutup.
    if (!/^[A-Za-z0-9_'"\s<>=!&|+\-*/%().]+$/.test(expr)) {
      return false;
    }

    try {
      // Evaluate comparison expression safely
      const fn = new Function(`return Boolean(${expr});`);
      return Boolean(fn());
    } catch {
      // W1: gagal tertutup — kondisi yang tidak dapat dievaluasi
      // mengecualikan item (sebelumnya default true memasukkan item
      // berlingkup karangan). Seluruh kondisi katalog terevaluasi
      // bersih pada parameter default (probe W1: 0 throw), sehingga
      // perilaku default tidak berubah.
      return false;
    }
  }

  /**
   * Safe arithmetic formula evaluator
   */
  private evaluateFormula(formula: string, context: Record<string, any>): number {
    let expr = formula;

    // Substitute context variables (e.g. building_area, road_length, etc.)
    for (const [key, val] of Object.entries(context)) {
      if (typeof val === 'number') {
        expr = expr.replace(new RegExp(`\\b${key}\\b`, 'g'), String(val));
      }
    }

    // Handle Math.sqrt(x), Math.ceil(x), Math.round(x), Math.floor(x)
    // W1 (2026-12-01): pemindaian kurung seimbang — regex [^)]+ lama
    // berhenti di ')' pertama sehingga Math.ceil((a + b) / 12) gagal
    // evaluasi (sebelumnya tertutup fallback volume 1.0 karangan pada
    // BLD-SHOWROOM-AUTO, BLD-BALLROOM, BRG-PEDESTRIAN-STEEL).
    for (const fnName of ['sqrt', 'ceil', 'round', 'floor'] as const) {
      let guard = 0;
      while (expr.includes(`Math.${fnName}(`) && guard++ < 20) {
        const start = expr.indexOf(`Math.${fnName}(`);
        const open = start + `Math.${fnName}`.length;
        let depth = 0;
        let end = -1;
        for (let i = open; i < expr.length; i++) {
          if (expr[i] === '(') depth++;
          else if (expr[i] === ')') { depth--; if (depth === 0) { end = i; break; } }
        }
        if (end < 0) break;
        const inner = expr.slice(open + 1, end);
        const num = this.evaluateFormula(inner, context);
        expr = expr.slice(0, start) + String(Math[fnName](num)) + expr.slice(end + 1);
      }
    }

    // Safely evaluate simple arithmetic expressions (+, -, *, /, parentheses)
    const sanitized = expr.replace(/[^0-9+\-*/(). ]/g, '');
    // W1 (2026-12-01): kegagalan evaluasi mengembalikan NaN (pemanggil
    // menandai volume INVALID + 0), BUKAN 1.0 karangan. Sebelumnya
    // Math.sqrt(negatif) → "NaN" → tersanitasi kosong → volume 1.0
    // berharga, dan rumus rusak/bervariabel tak dikenal diam-diam
    // menjadi kuantitas 1. Rumus kosong ditangani pemanggil sebelum
    // fungsi ini (volume 1.0 eksplisit untuk komponen tanpa rule).
    if (!sanitized.trim()) return NaN;

    try {
      const fn = new Function(`return (${sanitized});`);
      const val = Number(fn());
      return isNaN(val) ? NaN : val;
    } catch {
      return NaN;
    }
  }
}
