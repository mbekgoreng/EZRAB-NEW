import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Ruler,
  Calculator,
  Plus,
  Layers,
  Check,
  ChevronRight,
  RefreshCw,
  Box,
  FileSpreadsheet,
  ArrowRight,
  History,
  Info,
  ShieldCheck,
  HardHat,
  Package,
  Wrench,
  AlertCircle,
  ExternalLink,
  Edit3,
  Trash2,
  FolderPlus,
  Copy,
  Search,
  Code,
  FileText,
  Printer,
  Zap,
  Sliders,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  X,
  ArrowLeft,
  DollarSign,
  ClipboardCheck,
  Star,
  Filter,
  RotateCcw,
  LayoutGrid,
  List,
  Eye,
  EyeOff,
  Building2,
  DraftingCompass,
  Route,
  Droplets,
  Droplet,
  Waves,
  Sprout,
  Landmark,
  Tractor,
  Wheat,
  CloudRain,
  GlassWater,
  Home,
  BrickWall,
  Mountain,
  type LucideIcon,
} from 'lucide-react';
import { useProject } from '../../context/ProjectContext';
import { CONSTRUCTION_CALCULATORS, getCalculatorById } from '../../engine/constructionCalculators/registry';
import { MASTER_VOLUME_CALCULATOR_SPEC } from '../../engine/constructionCalculators/masterJsonSpec';
import { getCalculatorIllustration } from './calculatorIllustrations';
import { getCalcFamilyIcon } from './calcFamilyIcon';
// Navigasi Cepat (ACC owner 2026-11-30): konversi satuan tampil per field
// (paramUnitConversion) + urutan hitungan se-kategori (volumeFastNav).
import {
  unitOptionsFor,
  toBaseValue,
  fromBaseValue,
  formatDisplayValue,
  canonicalUnit,
} from './paramUnitConversion';
import { flattenMockupCatItems, prevNextIndex } from './volumeFastNav';
import {
  VOLUME_MOCKUP_DOMAINS,
  mockupCatItemCount,
  mockupDomainItemCount,
  searchMockupItems,
  formatMockupNumber,
  formatMockupInput,
  FIELD_CLS_COLOR,
  type MockupDomain,
  type MockupCat,
  type MockupSub,
  type MockupItem,
  type SavedSimpleResult,
} from './volumeStepNav';
import { formatRupiah, formatNumberId } from '../../engine/formulaEngine';
import { SafeDecimalEngine } from '../../engine/safeDecimalEngine';
import { MASTER_PRICE_ITEMS } from '../../data/indonesianPrices';
import {
  resolveComponentPrice,
  PROVENANCE_LABELS_ID,
  crossRegionNoteId,
  type ComponentPriceResult,
  type ComponentPriceStatus,
  type ComponentPriceProvenance,
} from '../../engine/constructionCalculators/componentPriceResolution';
import {
  buildOverrideRefForProject,
  buildProjectPricingContext,
  buildSnapshotRefFromProject,
  resolveEffectiveProjectPricingMode,
} from '../../engine/pricing/projectPriceModes';
import { projectPriceEngine } from '../../engine/pricing/projectPriceEngine';
import type { RegionalPriceSource } from '../../engine/constructionCalculators/regionalPrices';
import { useScopeBasedCost } from '../../hooks/useScopeBasedCost';
// D-61 + D-71 (Batch D): breakdown row units/labels come from the explicit
// map in breakdownRowMeta — the old inline substring guesser mislabeled
// counts as 'm' and lengths as 'kg' (see that module's header).
import { getBreakdownRowUnit, formatBreakdownLabel } from '../../lib/breakdownRowMeta';
import { largestRemainderRound, isApportionableTotal } from '../../engine/displayRounding';
import { PriceContext } from '../../engine/pricing/contracts/types';
// PHASE 6A: Weir forensic cost pipeline
import { WeirCostService } from '../../engine/weir/weirCostService';
import { WeirCostInput } from '../../engine/weir/weirTypes';
import { WeirCostSummaryPanel } from '../weir/WeirCostSummaryPanel';
import { WeirAuditTrailPanel } from '../weir/WeirAuditTrailPanel';
import { TutorialHelpButton } from '../onboarding/tutorials/TutorialHelpButton';
// Provenance harga: label sumber tiap baris breakdown (MASTER_DB /
// CALCULATOR_ESTIMATE / UNRESOLVED). Situs fabrikasi QTO sudah dihapus (F1b).
import {
  exposeFabricatedPriceTelemetry,
  type CostPriceSourceKind,
  type CostPriceStatus,
} from '../../engine/pricing/telemetry/fabricatedPriceTelemetry';

exposeFabricatedPriceTelemetry();

interface QtoCalculatorViewProps {
  initialCalcId?: string;
  initialQtoId?: string;
  onNavigateToTab?: (tab: string) => void;
  /** Klik kalkulator = routing (?calc=); dipanggil tiap pilihan berubah. */
  onCalcChange?: (calcId: string) => void;
  /** Buka modal buat proyek langsung (m-17: label "Buat Proyek" benar-benar membuat). */
  onCreateProject?: () => void;
}

/**
 * PHASE 1 step 1.1 — one row of the live price breakdown.
 * `priceSource` carries provenance metadata. The monetary fields are unchanged
 * from the pre-audit behaviour; only the label is new.
 */
interface QtoPriceRow {
  key: string;
  uraian: string;
  volume: number;
  satuan: string;
  /** null = tidak ada sumber harga nyata (BUKAN Rp0). */
  hargaSatuan: number | null;
  jumlahHarga: number | null;
  isOverridden: boolean;
  priceSource: CostPriceSourceKind;
  /** Master Repair Fase 7: hasil resolusi terstruktur dari engine. */
  resolutionStatus?: ComponentPriceStatus;
  provenance?: ComponentPriceProvenance;
  resourceCode?: string | null;
  sourceReference?: string | null;
  resolutionExplanation?: string;
  /** Remediasi 2026-11-06: harga regional dipakai sebagai asumsi wilayah (provinsi proyek tidak diketahui). */
  regionalPriceAssumption?: boolean;
  /** Coverage Completion §9: label Bahasa Indonesia kelas provenance baris ini. */
  provenanceLabel?: string;
  /** Coverage Completion §5: harga berasal dari provinsi lain (referensi lintas-wilayah). */
  crossRegion?: boolean;
  /** Provinsi asal harga bila berasal dari registry riset regional/pasar. */
  sourceRegion?: string | null;
  /** Catatan ringkas lintas-wilayah untuk ditampilkan di dekat label sumber. */
  crossRegionNote?: string;
  /**
   * Price Integrity Gate 2026-11-06: keyakinan bukti sumber riset diteruskan
   * dari hasil resolver (sebelumnya gugur di titik serah ini) agar INDEX_ONLY
   * tampil terbedakan di UI, bukan hanya di dalam teks penjelasan.
   */
  priceConfidence?: 'VERIFIED_LIVE' | 'INDEX_ONLY' | null;
  /** Sumber regional/pasar penuh (penerbit, dokumen, URL, tanggal, taxNote). */
  regionalSource?: RegionalPriceSource | null;
}

/**
 * Peringatan provenance yang tetap relevan untuk disimpan di item RAB:
 * catatan lintas-wilayah per baris + penanda sumber INDEX_ONLY. Dipakai
 * bersama oleh jalur sinkron langsung (handleSyncToRAB) dan jalur simpan
 * QTO (handleSaveToQTO, ONE-PASS Task C) agar kedua jalur menyusun
 * peringatan dari data rincian yang sama persis.
 */
function buildQtoSyncWarnings(
  rows: Array<Pick<QtoPriceRow, 'crossRegionNote' | 'priceConfidence' | 'uraian' | 'sourceReference'>>
): string[] {
  const warnings: string[] = [];
  for (const row of rows) {
    if (row.crossRegionNote) warnings.push(row.crossRegionNote);
    if (row.priceConfidence === 'INDEX_ONLY') {
      warnings.push(`Sumber INDEX ONLY (keyakinan lebih rendah): ${row.uraian} — ${row.sourceReference ?? 'sumber riset regional/pasar'}.`);
    }
  }
  return warnings;
}

// 6 Structured Categories (24 Master SNI/Workbook + 30 Residential Pack)
export const CALCULATOR_CATEGORIES = [
  {
    id: 'LEGACY_WORKBOOK',
    name: 'A. MASTER STANDAR SNI & CAD (24)',
    icon: DraftingCompass,
    pack: 'LEGACY',
    items: [
      { id: 'BOWPLANK', name: 'Pengukuran & Pemasangan Bowplank', shortDesc: 'Penetapan as bangunan, kayu patok 5/7, papan 3/20, paku', inputPreview: 'P × L Lahan', outputPreview: 'Keliling (m\')' },
      { id: 'PONDASI', name: 'Pondasi Batu Kali & Aanstamping', shortDesc: 'Pondasi batu belah trapesium, batu kosong & urugan pasir', inputPreview: 'P × Penampang', outputPreview: 'Batu Belah (m³)' },
      { id: 'FOOT_PLATE', name: 'Foot Plate (Pondasi Tapak Beton)', shortDesc: 'Pondasi telapak setempat beton bertulang & penulangan', inputPreview: 'P × L × T × Qty', outputPreview: 'Beton (m³), Besi (kg)' },
      { id: 'SLOOF', name: 'Sloof Beton Bertulang', shortDesc: 'Balok sloof pengikat pondasi, beton cor & tulangan sengkang', inputPreview: 'P × b × h', outputPreview: 'Beton (m³), Besi (kg)' },
      { id: 'KOLOM', name: 'Kolom Beton Bertulang', shortDesc: 'Kolom struktur utama & kolom praktis, beton & tulangan', inputPreview: 'b × h × T × Qty', outputPreview: 'Beton (m³), Besi (kg)' },
      { id: 'BALOK', name: 'Balok Beton Bertulang', shortDesc: 'Balok lantai & ring balk pengikat dinding, beton & besi', inputPreview: 'P × b × h', outputPreview: 'Beton (m³), Besi (kg)' },
      { id: 'BAJA_WF', name: 'Baja WF (Struktur Profil I/H)', shortDesc: 'Profil baja struktural Wide Flange canai panas (hot rolled)', inputPreview: 'Profil × Panjang', outputPreview: 'Berat Baja (kg)' },
      { id: 'BATA_RINGAN', name: 'Bata Ringan (Hebel)', shortDesc: 'Pasangan dinding bata ringan AAC tebal 7.5/10cm & mortar perekat', inputPreview: 'P × T - Bukaan', outputPreview: 'Luas Dinding (m²)' },
      { id: 'BATA_MERAH', name: 'Dinding Pasangan Bata Merah', shortDesc: 'Pasangan dinding bata merah 1/2 bata dengan spesi semen pasir', inputPreview: 'P × T - Bukaan', outputPreview: 'Luas Dinding (m²)' },
      { id: 'BATAKO', name: 'Dinding Pasangan Batako', shortDesc: 'Pasangan dinding batako cetak semen PC spesi 1:4', inputPreview: 'P × T - Bukaan', outputPreview: 'Luas Dinding (m²)' },
      { id: 'PINTU_JENDELA', name: 'Kusen Pintu & Jendela', shortDesc: 'Kusen kayu/aluminium, daun pintu solid/panil & jendela kaca', inputPreview: 'Kusen & Daun', outputPreview: 'Panjang Kusen (m\')' },
      { id: 'PLESTERAN_ACIAN', name: 'Plesteran & Acian Standar', shortDesc: 'Plesteran dinding 2 sisi tebal 15mm & acian semen halus', inputPreview: 'Luas Dinding × Sisi', outputPreview: 'Luas Plester/Aci (m²)' },
      { id: 'PENUTUP_LANTAI', name: 'Penutup Lantai Keramik / Granit', shortDesc: 'Pasangan lantai keramik, granit tile, plint & mortar perekat', inputPreview: 'Luas Ruangan', outputPreview: 'Luas Lantai (m²)' },
      { id: 'PENUTUP_DINDING', name: 'Penutup Dinding Keramik', shortDesc: 'Keramik dinding kamar mandi, dapur basah & ruang servis', inputPreview: 'Luas Pasang Dinding', outputPreview: 'Luas Dinding (m²)' },
      { id: 'PLAFON', name: 'Plafon Gypsum & Rangka Hollow', shortDesc: 'Plafon gypsum 9mm, rangka hollow galvanis & list gypsum profil', inputPreview: 'Luas Ruangan', outputPreview: 'Luas Plafon (m²)' },
      { id: 'PENGECATAN', name: 'Pengecatan Dinding & Plafon', shortDesc: 'Cat dasar alkali sealer & cat penutup interior/eksterior 2 lapis', inputPreview: 'Luas Cat', outputPreview: 'Luas Cat (m²)' },
      { id: 'ATAP_BAJA_RINGAN', name: 'Rangka & Penutup Atap Baja Ringan', shortDesc: 'Kuda-kuda truss C75, reng baja ringan, penutup atap genteng', inputPreview: 'Luas Bidang Atap', outputPreview: 'Luas Rangka & Atap (m²)' },
      { id: 'KELISTRIKAN', name: 'Instalasi Kelistrikan & Titik Lampu', shortDesc: 'Titik lampu, stop kontak, saklar & instalasi kabel NYM', inputPreview: 'Jumlah Titik Lampu', outputPreview: 'Titik Kelistrikan' },
      { id: 'AIR_BERSIH', name: 'Instalasi Air Bersih (Plumbing)', shortDesc: 'Pipa distribusi air bersih PVC/PPR, kran & sambungan pipa', inputPreview: 'Panjang Pipa Air', outputPreview: 'Panjang Pipa (m\')' },
      { id: 'SANITAIR', name: 'Peralatan Sanitair Standar', shortDesc: 'Kloset duduk/jongkok, wastafel cuci tangan & floor drain', inputPreview: 'Unit Sanitair', outputPreview: 'Unit Alat Sanitair' },
      { id: 'PAVING_BLOCK', name: 'Perkerasan Paving Block (Conblock)', shortDesc: 'Paving block tebal 6/8cm K-300, pasir alas & kanstin beton', inputPreview: 'P × L Jalan/Halaman', outputPreview: 'Luas (m²), Pcs Paving' },
      { id: 'JALAN_ASPAL', name: 'Perkerasan Jalan Aspal Hotmix', shortDesc: 'Lapis agregat pondasi A & B, prime coat & laston AC-WC', inputPreview: 'P × L Jalan × Tebal', outputPreview: 'Luas (m²), Ton Aspal' },
      { id: 'JALAN_RIGID', name: 'Perkerasan Jalan Beton Semen (Rigid)', shortDesc: 'Beton FS-45 / K-300, lean concrete LC, wiremesh M8 & dowel', inputPreview: 'P × L × Tebal Pelat', outputPreview: 'Volume Beton (m³)' },
      { id: 'SALURAN_UDITCH', name: 'Saluran U-Ditch Precast & Cover', shortDesc: 'Saluran drainase U-Ditch beton pracetak & tutup cover slab', inputPreview: 'Panjang Saluran', outputPreview: 'Panjang Saluran (m\')' },
    ],
  },
  {
    id: 'PEKERJAAN_TANAH',
    name: 'B. PEKERJAAN TANAH',
    icon: Tractor,
    pack: 'RESIDENTIAL',
    items: [
      { id: 'residential.cut_and_fill', name: 'Cut & Fill', shortDesc: 'Hitung volume cut, fill, dan balance tanah', inputPreview: 'L × W × Elevasi', outputPreview: 'Cut / Fill / Net (m³)' },
      { id: 'residential.galian_tanah', name: 'Galian Tanah', shortDesc: 'Galian tanah pondasi, sloof, dan saluran', inputPreview: 'P × L × T galian', outputPreview: 'Volume Galian (m³)' },
      { id: 'residential.urugan_tanah', name: 'Urugan Tanah', shortDesc: 'Urugan tanah kembali & peninggian peil lantai', inputPreview: 'Luas × Tebal urug', outputPreview: 'Volume Urugan (m³)' },
      { id: 'residential.pasir_batu_urug', name: 'Pasir / Batu Urug', shortDesc: 'Lapisan pasir alas & batu urug bawah lantai', inputPreview: 'P × L × Tebal', outputPreview: 'Volume Pasir/Batu (m³)' },
      { id: 'residential.drainase', name: 'Drainase', shortDesc: 'Saluran keliling tapak & pembuangan air hujan', inputPreview: 'Panjang × Dimensi', outputPreview: 'Volume Saluran (m\')' },
    ],
  },
  {
    id: 'PONDASI_DAN_BETON',
    name: 'C. PONDASI & BETON',
    icon: HardHat,
    pack: 'RESIDENTIAL',
    items: [
      { id: 'residential.pondasi_batu_kali', name: 'Pondasi Batu Kali', shortDesc: 'Pasangan pondasi batu belah & aanstamping', inputPreview: 'P × Lebar atas/bawah × T', outputPreview: 'Pas. Batu & Uruk (m³)' },
      { id: 'residential.lantai_kerja', name: 'Lantai Kerja', shortDesc: 'Beton rabat B0 / lean concrete lantai kerja', inputPreview: 'Luas Area × Tebal', outputPreview: 'Volume Rabat (m³)' },
      { id: 'residential.beton', name: 'Beton', shortDesc: 'Kalkulator volume pembetonan struktur umum', inputPreview: 'Dimensi Geometri', outputPreview: 'Volume Cor Beton (m³)' },
      { id: 'residential.pembesian', name: 'Pembesian', shortDesc: 'Kebutuhan besi tulangan utama & sengkang begel', inputPreview: 'Panjang, Diameter, Spasi', outputPreview: 'Berat Besi (kg)' },
      { id: 'residential.bekisting', name: 'Bekisting', shortDesc: 'Kebutuhan luas acuan bekisting & perancah', inputPreview: 'Keliling Penampang × T', outputPreview: 'Luas Bekisting (m²)' },
      { id: 'residential.pondasi_beton_footing', name: 'Pondasi Beton / Footing', shortDesc: 'Pondasi telapak / footplate beton bertulang', inputPreview: 'P × L × T × Jumlah', outputPreview: 'Beton, Besi, Bekisting' },
      { id: 'residential.sloof', name: 'Sloof', shortDesc: 'Balok sloof beton bertulang pengikat pondasi', inputPreview: 'P × b × h × Tulangan', outputPreview: 'Beton (m³), Besi (kg)' },
      { id: 'residential.kolom', name: 'Kolom', shortDesc: 'Kolom struktur utama & kolom praktis', inputPreview: 'b × h × T × Jumlah', outputPreview: 'Beton (m³), Besi, Bekisting' },
      { id: 'residential.balok', name: 'Balok', shortDesc: 'Balok struktur lantai & ring balk atap', inputPreview: 'P × b × h × Tulangan', outputPreview: 'Beton (m³), Besi, Bekisting' },
      { id: 'residential.plat_lantai', name: 'Plat Lantai', shortDesc: 'Plat lantai tingkat, dak beton, dan mezzanine', inputPreview: 'P × L × Tebal plat', outputPreview: 'Beton (m³), Wiremesh/Besi' },
      { id: 'residential.tangga_beton', name: 'Tangga Beton', shortDesc: 'Struktur anak tangga, bordes, dan optrede', inputPreview: 'Lebar, Antrede, Optrede', outputPreview: 'Beton Tangga (m³)' },
    ],
  },
  {
    id: 'DINDING_DAN_FINISHING',
    name: 'D. DINDING & FINISHING',
    icon: BrickWall,
    pack: 'RESIDENTIAL',
    items: [
      { id: 'residential.dinding', name: 'Dinding Bata Ringan / Merah', shortDesc: 'Pasangan bata merah, hebel, dan batako', inputPreview: 'P × T - Luas Bukaan', outputPreview: 'Luas Dinding Netto (m²)' },
      { id: 'residential.plester_acian', name: 'Plester & Acian', shortDesc: 'Plesteran 2 sisi dinding dan acian semen', inputPreview: 'Luas Dinding × Sisi', outputPreview: 'Luas Plester/Acian (m²)' },
      { id: 'residential.penutup_lantai', name: 'Penutup Lantai', shortDesc: 'Keramik, granit tile, marmer & plint', inputPreview: 'P × L Ruangan + Waste', outputPreview: 'Luas Lantai (m²)' },
      { id: 'residential.penutup_dinding', name: 'Penutup Dinding', shortDesc: 'Keramik & panel dinding kamar mandi/dapur', inputPreview: 'Keliling × T Keramik', outputPreview: 'Luas Pasang Dinding (m²)' },
      { id: 'residential.plafon', name: 'Plafon', shortDesc: 'Plafon gypsum, PVC, GRC & rangka hollow', inputPreview: 'Luas Ruangan + Drop ceiling', outputPreview: 'Luas Plafon & List (m²)' },
      { id: 'residential.pengecatan', name: 'Pengecatan', shortDesc: 'Cat interior, eksterior, dasar & plafon', inputPreview: 'Luas Dinding/Plafon × Lapis', outputPreview: 'Luas Pengecatan (m²)' },
    ],
  },
  {
    id: 'ATAP_DAN_BUKAAN',
    name: 'E. ATAP & BUKAAN',
    icon: Home,
    pack: 'RESIDENTIAL',
    items: [
      { id: 'residential.atap_baja_ringan', name: 'Atap Baja Ringan', shortDesc: 'Rangka kuda-kuda, reng, dan truss baja ringan', inputPreview: 'Luas Denah / cos(Sudut)', outputPreview: 'Luas Bidang Atap (m²)' },
      { id: 'residential.penutup_atap', name: 'Penutup Atap', shortDesc: 'Genteng beton/keramik, spandek & nok bubungan', inputPreview: 'Luas Atap + Nok/Jurai', outputPreview: 'Penutup (m²), Nok (m\')' },
      { id: 'residential.pintu_jendela', name: 'Pintu & Jendela', shortDesc: 'Kusen aluminium/kayu, daun pintu & jendela', inputPreview: 'Jumlah Unit × Dimensi', outputPreview: 'Kusen (m\'), Daun (unit)' },
      { id: 'residential.talang_lisplank', name: 'Talang & Lisplank', shortDesc: 'Talang jurai, talang datar & papan lisplank GRC', inputPreview: 'Panjang Tepi Atap', outputPreview: 'Panjang Pasang (m\')' },
    ],
  },
  {
    id: 'MEP_DAN_SANITAIR',
    name: 'F. MEP & SANITASI',
    icon: Zap,
    pack: 'RESIDENTIAL',
    items: [
      { id: 'residential.instalasi_listrik_basic', name: 'Instalasi Listrik Basic', shortDesc: 'Titik lampu, stop kontak, saklar & panel MCB', inputPreview: 'Jumlah Titik & Stop Kontak', outputPreview: 'Total Titik Listrik' },
      { id: 'residential.instalasi_air_bersih', name: 'Instalasi Air Bersih', shortDesc: 'Pipa distribusi air dingin & kran air', inputPreview: 'Panjang Jalur Pipa PVC/PPR', outputPreview: 'Panjang Pipa (m\')' },
      { id: 'residential.air_kotor_bekas', name: 'Air Kotor & Air Bekas', shortDesc: 'Pipa air kotor WC, air bekas cuci & pipa vent', inputPreview: 'Panjang Pipa 3" / 4"', outputPreview: 'Panjang Pipa Saluran (m\')' },
      { id: 'residential.sanitair', name: 'Sanitair', shortDesc: 'Kloset duduk/jongkok, wastafel & floor drain', inputPreview: 'Jumlah Sanitair Unit', outputPreview: 'Total Unit Sanitair' },
    ],
  },
  {
    id: 'ROAD',
    name: 'G. ROAD & HIGHWAY (39)',
    icon: Route,
    pack: 'ROAD',
    items: [
      // CORE ROAD (11)
      { id: 'road.alignment', name: 'Road Alignment (Trase)', shortDesc: 'Geometri trase, tikungan, station awal & akhir', inputPreview: 'Panjang Segmen & Lebar', outputPreview: 'Panjang & Luas Trase' },
      { id: 'road.stationing', name: 'Road Stationing (STA)', shortDesc: 'Interval patok stasioning & penomoran STA', inputPreview: 'STA Awal, STA Akhir, Spasi', outputPreview: 'Daftar & Jumlah STA' },
      { id: 'road.chainage', name: 'Road Chainage Segment', shortDesc: 'Segmentasi chainage per zona & cross section', inputPreview: 'STA 0+000 s/d 1+000', outputPreview: 'Segment Panjang & Lebar' },
      { id: 'road.cross_section', name: 'Road Cross Section', shortDesc: 'Geometri penampang melintang lajur & bahu', inputPreview: 'Lajur, Bahu, Median', outputPreview: 'Luas Penampang (m²)' },
      { id: 'road.earthwork', name: 'Road Earthwork (Average End Area)', shortDesc: 'Volume galian & timbunan tanah trase jalan', inputPreview: 'A1, A2, Panjang Segmen', outputPreview: 'Cut / Fill (m³)' },
      { id: 'road.cut', name: 'Road Cut (Galian Trase)', shortDesc: 'Volume galian tanah trase berdasar cross section', inputPreview: 'Luas Cut Cross Section', outputPreview: 'Volume Cut (m³)' },
      { id: 'road.fill', name: 'Road Fill (Timbunan Trase)', shortDesc: 'Volume timbunan badan jalan', inputPreview: 'Luas Fill Cross Section', outputPreview: 'Volume Fill (m³)' },
      { id: 'road.embankment', name: 'Road Embankment (Timbunan Badan Jalan)', shortDesc: 'Timbunan peninggian badan jalan (embankment)', inputPreview: 'P × Lebar Rata² × Tinggi', outputPreview: 'Volume Embankment (m³)' },
      { id: 'road.excavation', name: 'Road Excavation (Galian Badan Jalan)', shortDesc: 'Galian badan jalan dan saluran samping', inputPreview: 'P × Lebar × Kedalaman', outputPreview: 'Volume Galian (m³)' },
      { id: 'road.disposal', name: 'Road Disposal (Pembuangan Tanah Sisa)', shortDesc: 'Volume tanah sisa galian yang harus dibuang', inputPreview: 'Surplus Galian - Timbunan', outputPreview: 'Volume Buangan (m³)' },
      { id: 'road.borrow_material', name: 'Road Borrow Material (Tanah Datang)', shortDesc: 'Volume defisit timbunan tanah dari borrow pit', inputPreview: 'Defisit Timbunan', outputPreview: 'Volume Borrow (m³)' },

      // PAVEMENT (7)
      { id: 'road.subgrade', name: 'Road Subgrade (Penyiapan Badan Jalan)', shortDesc: 'Pemadatan & penyiapan tanah dasar subgrade', inputPreview: 'Panjang × Lebar Subgrade', outputPreview: 'Luas Subgrade (m²)' },
      { id: 'road.selected_material', name: 'Selected Material (Timbunan Pilihan)', shortDesc: 'Lapisan timbunan pilihan penopang perkerasan', inputPreview: 'P × L × Tebal', outputPreview: 'Volume Pilihan (m³)' },
      { id: 'road.granular_subbase', name: 'Granular Subbase (Lapis Pondasi Bawah)', shortDesc: 'Agregat Kelas B / Granular Subbase', inputPreview: 'P × L × Tebal', outputPreview: 'Volume Subbase (m³)' },
      { id: 'road.aggregate_base', name: 'Aggregate Base Class A (LPA)', shortDesc: 'Lapis pondasi agregat kelas A (LPA)', inputPreview: 'P × L × Tebal', outputPreview: 'Volume LPA (m³)' },
      { id: 'road.cement_treated_base', name: 'Cement Treated Base (CTB)', shortDesc: 'Pondasi semen / CTB perkerasan lentur/kaku', inputPreview: 'P × L × Tebal', outputPreview: 'Volume CTB (m³)' },
      { id: 'road.lean_concrete', name: 'Lean Concrete / LC Lantai Kerja', shortDesc: 'Lantai kerja beton kurus (B0/K125)', inputPreview: 'P × L × Tebal', outputPreview: 'Volume LC (m³)' },
      { id: 'road.rigid_pavement', name: 'Rigid Pavement (Perkerasan Kaku Beton)', shortDesc: 'Perkerasan beton semen rigid pavement (Fs45)', inputPreview: 'P × L × Tebal Pelat', outputPreview: 'Volume Beton (m³)' },

      // ASPHALT (6)
      { id: 'road.asphalt_base', name: 'Asphalt Concrete - Base (AC-Base)', shortDesc: 'Lapis pondasi aspal beton AC-Base', inputPreview: 'P × L × Tebal', outputPreview: 'Luas (m²), Volume (m³)' },
      { id: 'road.asphalt_binder', name: 'Asphalt Concrete - Binder (AC-BC)', shortDesc: 'Lapis antara aspal beton AC-BC', inputPreview: 'P × L × Tebal', outputPreview: 'Luas (m²), Volume (m³)' },
      { id: 'road.asphalt_wearing_course', name: 'Asphalt Wearing Course (AC-WC)', shortDesc: 'Lapis aus permukaan aspal AC-WC / HRS-WC', inputPreview: 'P × L × Tebal', outputPreview: 'Luas (m²), Volume (m³)' },
      { id: 'road.prime_coat', name: 'Prime Coat (Lapis Resap Pengikat)', shortDesc: 'Semprotan aspal cair resap pengikat di atas pondasi agregat', inputPreview: 'Luas Semprot × Kadar', outputPreview: 'Luas (m²), Aspal (Liter)' },
      { id: 'road.tack_coat', name: 'Tack Coat (Lapis Perekat)', shortDesc: 'Semprotan aspal emulsi perekat antar lapis aspal', inputPreview: 'Luas Semprot × Kadar', outputPreview: 'Luas (m²), Aspal (Liter)' },
      { id: 'road.asphalt_surface', name: 'Asphalt Surface (HRS / Lataston / Burtu)', shortDesc: 'Lapis permukaan aspal tipis / penetrasi macadam', inputPreview: 'P × L × Tebal', outputPreview: 'Luas (m²), Volume (m³)' },

      // ROAD ELEMENTS (5)
      { id: 'road.shoulder', name: 'Road Shoulder (Bahu Jalan)', shortDesc: 'Bahu jalan berbutir atau diperkeras (kiri & kanan)', inputPreview: 'Panjang × Lebar × Tebal × 2 Sisi', outputPreview: 'Luas & Volume Bahu' },
      { id: 'road.median', name: 'Road Median (Median Jalan)', shortDesc: 'Median pemisah jalur tengah & peninggian kerb', inputPreview: 'Panjang × Lebar × Tebal', outputPreview: 'Luas & Volume Median' },
      { id: 'road.kerb', name: 'Road Kerb / Curb (Kerb Pembatas Jalan)', shortDesc: 'Kerb beton pracetak pembatas lajur & trotoar', inputPreview: 'Panjang Kerb × Tipe', outputPreview: 'Panjang (m\'), Volume (m³)' },
      { id: 'road.side_ditch', name: 'Road Side Ditch (Saluran Samping Jalan)', shortDesc: 'Saluran samping tanah/pasangan batu trase jalan', inputPreview: 'Panjang × Dimensi Penampang', outputPreview: 'Galian & Pasangan (m³)' },
      { id: 'road.road_drainage', name: 'Road Drainage (Drainase Jalan Raya)', shortDesc: 'Drainase permukaan, gorong-gorong pipa & box', inputPreview: 'Panjang Saluran × Dimensi', outputPreview: 'Panjang & Volume' },

      // GEOSYNTHETIC (2)
      { id: 'road.geotextile', name: 'Geotextile (Woven / Non-Woven)', shortDesc: 'Geotekstil separator & stabilisasi tanah dasar lunak', inputPreview: 'Panjang × Lebar + Overlap', outputPreview: 'Luas Terpasang & Lembar (m²)' },
      { id: 'road.geogrid', name: 'Geogrid (Biaxial / Triaxial Reinforcement)', shortDesc: 'Geogrid perkuatan lapis pondasi jalan & lereng', inputPreview: 'Panjang × Lebar + Overlap', outputPreview: 'Luas Geogrid (m²)' },

      // ROAD SAFETY (5)
      { id: 'road.road_marking', name: 'Road Marking (Marka Jalan Termoplastik)', shortDesc: 'Marka garis membujur putus/utuh, zebra cross & panah', inputPreview: 'Panjang Garis × Lebar Garis', outputPreview: 'Luas Pengecatan Marka (m²)' },
      { id: 'road.guardrail', name: 'Guardrail (Pagar Pengaman Jalan)', shortDesc: 'Pagar pengaman baja galvanis W-Beam & tiang post', inputPreview: 'Panjang Pagar, Jarak Tiang', outputPreview: 'Panjang (m\'), Tiang (btg)' },
      { id: 'road.traffic_barrier', name: 'Traffic Barrier (Barrier Beton Pembatas)', shortDesc: 'Pembatas lalu lintas beton masif / jersey barrier', inputPreview: 'Panjang Barrier / Modul', outputPreview: 'Panjang (m\'), Volume Beton' },
      { id: 'road.road_delineator', name: 'Road Delineator (Patok Pengarah Jalan)', shortDesc: 'Patok pengarah delineator post jalur berbahaya/tikungan', inputPreview: 'Jumlah Patok (Unit)', outputPreview: 'Jumlah Patok (unit)' },
      { id: 'road.road_sign_foundation', name: 'Road Sign Foundation (Pondasi Rambu Jalan)', shortDesc: 'Pondasi beton rambu petunjuk jalan & portal RPPJ', inputPreview: 'P × L × D × Jumlah Titik', outputPreview: 'Volume Beton Pondasi (m³)' },

      // JOINT / SPECIAL (2)
      { id: 'road.pavement_joint', name: 'Rigid Pavement Joint (Sambungan Melintang/Memanjang)', shortDesc: 'Sambungan susut/lentur, dowel bar, tie bar & sealant', inputPreview: 'Panjang Jalan, Lebar, Spasi Joint', outputPreview: 'Panjang Joint (m\'), Dowel (btg)' },
      { id: 'road.expansion_joint', name: 'Road Expansion Joint (Sambungan Muai)', shortDesc: 'Sambungan muai expansion joint jembatan/jalan kaku', inputPreview: 'Panjang Joint × Celah', outputPreview: 'Panjang Sambungan (m\')' },

      // HAULING (1)
      { id: 'road.material_hauling', name: 'Material Hauling (Pengangkutan Material Jalan)', shortDesc: 'Pengangkutan material tanah/agregat/aspal ke lokasi proyek', inputPreview: 'Volume Material × Jarak Angkut', outputPreview: 'Volume-Jarak (m³·km)' },
    ],
  },
  {
    id: 'DRAINAGE',
    name: 'H. DRAINAGE & SALURAN (15)',
    icon: Droplets,
    pack: 'DRAINAGE',
    items: [
      { id: 'drainage.channel', name: 'Drainage Channel (Saluran Terbuka)', shortDesc: 'Saluran drainase trapesium/persegi', inputPreview: 'Panjang, Lebar Atas/Bawah, T', outputPreview: 'Galian & Lining (m³)' },
      { id: 'drainage.u_ditch', name: 'U-Ditch Precast', shortDesc: 'Saluran U-Ditch beton pracetak & bedding', inputPreview: 'Panjang, Modul, Dimensi', outputPreview: 'Panjang & Unit U-Ditch' },
      { id: 'drainage.box_culvert', name: 'Box Culvert (Gorong-Gorong Persegi)', shortDesc: 'Gorong-gorong persegi beton bertulang', inputPreview: 'Panjang, Bentang, Tinggi', outputPreview: 'Volume Beton Box (m³)' },
      { id: 'drainage.pipe_culvert', name: 'Pipe Culvert (RCP / Pipa Beton)', shortDesc: 'Gorong-gorong pipa beton bertulang', inputPreview: 'Panjang, Diameter, Jalur', outputPreview: 'Panjang Pipa (m\')' },
      { id: 'drainage.ditch', name: 'Roadside Ditch (Parit Samping)', shortDesc: 'Galian parit tanah penampung limpasan', inputPreview: 'Panjang, Lebar, Kedalaman', outputPreview: 'Volume Galian Parit (m³)' },
      { id: 'drainage.inlet', name: 'Drainage Inlet', shortDesc: 'Struktur mulut pemasukan drainase', inputPreview: 'Jumlah Unit × Dimensi', outputPreview: 'Unit & Volume Beton (m³)' },
      { id: 'drainage.outlet', name: 'Drainage Outlet (Drop Structure)', shortDesc: 'Struktur pembuangan & apron pelindung', inputPreview: 'Jumlah Unit × Dimensi Apron', outputPreview: 'Unit & Volume Apron (m³)' },
      { id: 'drainage.manhole', name: 'Drainage Manhole (Bak Kontrol)', shortDesc: 'Bak kontrol drainase dan tutup manhole', inputPreview: 'Jumlah Titik, P × L × T', outputPreview: 'Unit & Beton Manhole' },
      { id: 'drainage.headwall', name: 'Culvert Headwall', shortDesc: 'Dinding kepala gorong-gorong inlet/outlet', inputPreview: 'Jumlah Titik, Lebar, Tinggi', outputPreview: 'Volume Pasangan/Beton (m³)' },
      { id: 'drainage.excavation', name: 'Drainage Trench Excavation', shortDesc: 'Galian tanah parit saluran drainase', inputPreview: 'Panjang × Penampang Galian', outputPreview: 'Volume Galian Saluran (m³)' },
      { id: 'drainage.bedding', name: 'Drainage Bedding (Landasan Pasir)', shortDesc: 'Pasir urug landasan dasar saluran/pipa', inputPreview: 'P × L × Tebal Pasir', outputPreview: 'Volume Pasir Urug (m³)' },
      { id: 'drainage.backfill', name: 'Drainage Trench Backfill', shortDesc: 'Urugan tanah kembali sisi saluran/pipa', inputPreview: 'Vol Galian - Vol Struktur', outputPreview: 'Volume Urugan Kembali (m³)' },
      { id: 'drainage.concrete_drain', name: 'Concrete Drain (Saluran Beton Cor)', shortDesc: 'Saluran drainase beton cor di tempat', inputPreview: 'P × Dimensi Dalam × Tebal', outputPreview: 'Volume Cor Beton (m³)' },
      { id: 'drainage.lining', name: 'Channel Lining (Pasangan Batu)', shortDesc: 'Lapis lindung pasangan batu kali saluran', inputPreview: 'Panjang × Keliling Pasangan', outputPreview: 'Luas & Volume Lining (m³)' },
      { id: 'drainage.cover', name: 'Drainage Cover Slab (Tutup Saluran)', shortDesc: 'Pelat penutup beton atau grating saluran', inputPreview: 'Panjang, Lebar, Modul', outputPreview: 'Jumlah Buah & Luas Cover' },
    ],
  },
  {
    id: 'BRIDGE',
    name: 'I. BRIDGE / JEMBATAN (16)',
    icon: Landmark,
    pack: 'BRIDGE',
    items: [
      { id: 'bridge.geometry', name: 'Bridge Geometry', shortDesc: 'Geometri bentang jembatan dan luas lantai', inputPreview: 'Panjang Bentang × Lebar', outputPreview: 'Luas Lantai Jembatan (m²)' },
      { id: 'bridge.deck', name: 'Bridge Deck Slab', shortDesc: 'Plat lantai jembatan beton bertulang', inputPreview: 'Panjang, Lebar, Tebal Plat', outputPreview: 'Volume Beton Plat (m³)' },
      { id: 'bridge.girder', name: 'Bridge Girder', shortDesc: 'Balok girder pracetak I-Girder / Box-Girder', inputPreview: 'Panjang × Jumlah Balok × Luas', outputPreview: 'Volume Beton Girder (m³)' },
      { id: 'bridge.abutment', name: 'Bridge Abutment', shortDesc: 'Kepala jembatan (dinding dada & tapak)', inputPreview: 'Jumlah Abutmen, Dimensi', outputPreview: 'Volume Beton Abutmen (m³)' },
      { id: 'bridge.pier', name: 'Bridge Pier & Pier Head', shortDesc: 'Pilar tengah jembatan dan kepala pilar', inputPreview: 'Jumlah Pilar, Kolom, Pier Head', outputPreview: 'Volume Beton Pilar (m³)' },
      { id: 'bridge.foundation', name: 'Bridge Foundation (Pile Cap)', shortDesc: 'Pile cap dan tiang pancang / bored pile', inputPreview: 'Pile Cap + Tiang Pancang', outputPreview: 'Beton Cap (m³), Tiang (m\')' },
      { id: 'bridge.approach_slab', name: 'Approach Slab (Plat Injak)', shortDesc: 'Plat injak beton transisi oprit jembatan', inputPreview: 'Panjang × Lebar × Tebal × 2 Sisi', outputPreview: 'Volume Beton Plat Injak (m³)' },
      { id: 'bridge.barrier', name: 'Bridge Barrier', shortDesc: 'Barier beton pembatas pengaman jembatan', inputPreview: 'Panjang × Luas Penampang × 2 Sisi', outputPreview: 'Volume Beton Barrier (m³)' },
      { id: 'bridge.parapet', name: 'Bridge Railing', shortDesc: 'Pagar pengaman pipa baja galvanis', inputPreview: 'Panjang Jembatan × Jarak Tiang', outputPreview: 'Panjang Railing (m\'), Tiang' },
      { id: 'bridge.bearing', name: 'Elastomeric Bearing Pad', shortDesc: 'Bantalan karet elastomer penumpu girder', inputPreview: 'Jumlah Girder × Bentang × Tumpuan', outputPreview: 'Jumlah Bearing (buah)' },
      { id: 'bridge.expansion_joint', name: 'Bridge Expansion Joint', shortDesc: 'Sambungan siar muai modular / asphaltic', inputPreview: 'Lebar Lantai × Titik Joint', outputPreview: 'Panjang Sambungan (m\')' },
      { id: 'bridge.excavation', name: 'Bridge Substructure Excavation', shortDesc: 'Galian tanah pondasi abutmen & pilar', inputPreview: 'P × L × Kedalaman × Titik', outputPreview: 'Volume Galian Struktur (m³)' },
      { id: 'bridge.backfill', name: 'Bridge Abutment Backfill', shortDesc: 'Timbunan pilihan oprit di belakang abutmen', inputPreview: 'Panjang Oprit, Lebar, Tinggi', outputPreview: 'Volume Timbunan Oprit (m³)' },
      { id: 'bridge.concrete', name: 'Bridge Structural Concrete', shortDesc: 'Volume cor beton komponen jembatan umum', inputPreview: 'P × L × T × Jumlah', outputPreview: 'Volume Cor Beton (m³)' },
      { id: 'bridge.formwork', name: 'Bridge Formwork', shortDesc: 'Acuan bekisting elemen jembatan', inputPreview: 'Keliling Kontak × Panjang', outputPreview: 'Luas Bekisting (m²)' },
      { id: 'bridge.reinforcement', name: 'Bridge Reinforcement Steel', shortDesc: 'Baja tulangan sirip/polos struktur jembatan', inputPreview: 'Volume Beton × Rasio Besi', outputPreview: 'Berat Besi Tulangan (kg)' },
    ],
  },
  {
    id: 'IRRIGATION',
    name: 'J. IRRIGATION / IRIGASI (11)',
    icon: Wheat,
    pack: 'IRRIGATION',
    items: [
      { id: 'irrigation.canal', name: 'Irrigation Canal', shortDesc: 'Saluran irigasi trapesium primer/sekunder', inputPreview: 'Panjang, Lebar Dasar, Tinggi, Slope', outputPreview: 'Galian & Luas Basah (m³)' },
      { id: 'irrigation.excavation', name: 'Canal Excavation', shortDesc: 'Galian tanah trase saluran pembawa', inputPreview: 'Panjang × Luas Penampang Galian', outputPreview: 'Volume Galian Tanah (m³)' },
      { id: 'irrigation.lining', name: 'Canal Lining', shortDesc: 'Pasangan batu kali lining dinding saluran', inputPreview: 'Panjang × Keliling × Tebal', outputPreview: 'Volume Pasangan Batu (m³)' },
      { id: 'irrigation.embankment', name: 'Canal Embankment', shortDesc: 'Tanggul tanah jalan inspeksi saluran', inputPreview: 'Panjang × Penampang Tanggul', outputPreview: 'Volume Timbunan Tanggul (m³)' },
      { id: 'irrigation.gate', name: 'Sluice Gate (Pintu Air)', shortDesc: 'Pintu air sorong baja pengatur debit', inputPreview: 'Jumlah Unit, Lebar, Tinggi', outputPreview: 'Jumlah Unit Pintu Air' },
      { id: 'irrigation.intake', name: 'Intake / Offtake Structure', shortDesc: 'Bangunan bagi / sadap saluran irigasi', inputPreview: 'Jumlah Unit Bangunan Sadap', outputPreview: 'Volume Beton Sadap (m³)' },
      { id: 'irrigation.outlet', name: 'Canal Spillway / Waste Way', shortDesc: 'Bangunan pelimpah samping & pembuang', inputPreview: 'Jumlah Unit Pelimpah', outputPreview: 'Volume Pasangan/Beton (m³)' },
      { id: 'irrigation.box_channel', name: 'Irrigation Flume / Culvert', shortDesc: 'Talang pembawa & gorong-gorong silang', inputPreview: 'Panjang × Dimensi Dalam × Tebal', outputPreview: 'Volume Beton Talang (m³)' },
      { id: 'irrigation.concrete', name: 'Irrigation Concrete Structure', shortDesc: 'Beton struktur bangunan air irigasi', inputPreview: 'P × L × T × Jumlah', outputPreview: 'Volume Cor Beton (m³)' },
      { id: 'irrigation.formwork', name: 'Irrigation Formwork', shortDesc: 'Bekisting dinding & lantai bangunan irigasi', inputPreview: 'Panjang × Tinggi × Sisi', outputPreview: 'Luas Bekisting (m²)' },
      { id: 'irrigation.backfill', name: 'Canal Backfill', shortDesc: 'Urugan tanah kembali sisi bangunan irigasi', inputPreview: 'P × Lebar Urugan × Kedalaman', outputPreview: 'Volume Urugan Kembali (m³)' },
    ],
  },
  {
    id: 'RIVER',
    name: 'K. RIVER & FLOOD PROTECTION (9)',
    icon: CloudRain,
    pack: 'RIVER',
    items: [
      { id: 'river.segment', name: 'River Reach Protection', shortDesc: 'Penanganan perkuatan tebing sungai', inputPreview: 'Panjang Penanganan × Kemiringan', outputPreview: 'Luas Bidang Penanganan (m²)' },
      { id: 'river.riprap', name: 'Riprap Bank Protection', shortDesc: 'Lapisan batu belah armor riprap tebing', inputPreview: 'Panjang × Panjang Miring × Tebal', outputPreview: 'Volume Batu Riprap (m³)' },
      { id: 'river.gabion', name: 'Gabion Bank Protection (Bronjong)', shortDesc: 'Kawat bronjong pabrikasi pengaman tebing', inputPreview: 'Panjang Dinding, Lapisan, Modul', outputPreview: 'Jumlah Unit Bronjong & Batu' },
      { id: 'river.revetment', name: 'Revetment (Pasangan Batu Tebing)', shortDesc: 'Pasangan batu kali perkuatan tebing sungai', inputPreview: 'Panjang × Panjang Miring × Tebal', outputPreview: 'Volume Pasangan Batu (m³)' },
      { id: 'river.protection_concrete', name: 'Concrete Mattress Protection', shortDesc: 'Plat beton / matras pelindung lereng sungai', inputPreview: 'Panjang × Panjang Miring × Tebal', outputPreview: 'Volume Plat Beton (m³)' },
      { id: 'river.sheet_pile', name: 'Sheet Pile (Turap Beton CCSP/Baja)', shortDesc: 'Dinding penahan turap pemancangan tebing', inputPreview: 'Panjang Dinding, Kedalaman Tiang', outputPreview: 'Panjang Pemancangan (m\')' },
      { id: 'river.toe_protection', name: 'Toe Protection (Krib / Kaki Tebing)', shortDesc: 'Pelindung kaki tebing penahan gerusan dasar', inputPreview: 'Panjang × Lebar × Kedalaman', outputPreview: 'Volume Pasangan Kaki (m³)' },
      { id: 'river.excavation', name: 'River Dredging & Excavation', shortDesc: 'Pengerukan sedimen & pelebaran alur sungai', inputPreview: 'Panjang × Lebar × Kedalaman Keruk', outputPreview: 'Volume Pengerukan (m³)' },
      { id: 'river.backfill', name: 'Flood Embankment (Tanggul Banjir)', shortDesc: 'Tanggul tanah pengendali banjir sungai', inputPreview: 'Panjang, Lebar Mercu, Tinggi, Slope', outputPreview: 'Volume Timbunan Tanggul (m³)' },
    ],
  },
  {
    id: 'WEIR',
    name: 'L. WEIR / BENDUNG (10)',
    icon: Waves,
    pack: 'WEIR',
    items: [
      { id: 'weir.body', name: 'Weir Body (Tubuh Bendung)', shortDesc: 'Tubuh bendung tetap pasangan batu/beton', inputPreview: 'Panjang Mercu, Tinggi, Lebar', outputPreview: 'Volume Tubuh Bendung (m³)' },
      { id: 'weir.spillway', name: 'Weir Crest & Spillway', shortDesc: 'Permukaan mercu ogee pelimpah bendung', inputPreview: 'Panjang Mercu × Busur Mercu', outputPreview: 'Luas & Volume Skin Mercu' },
      { id: 'weir.apron', name: 'Upstream / Downstream Apron', shortDesc: 'Lantai apron pelindung hulu dan hilir', inputPreview: 'Lebar Bentang × Panjang × Tebal', outputPreview: 'Volume Plat Apron (m³)' },
      { id: 'weir.stilling_basin', name: 'Stilling Basin (Kolam Olak)', shortDesc: 'Kolam olak peredam energi & end sill', inputPreview: 'Lebar, Panjang, Tebal Plat Lantai', outputPreview: 'Volume Beton Kolam Olak (m³)' },
      { id: 'weir.wing_wall', name: 'Weir Wing Wall (Tembok Sayap)', shortDesc: 'Tembok sayap hulu/hilir bendung', inputPreview: 'Panjang, Tinggi, Tebal × Jumlah', outputPreview: 'Volume Pasangan Sayap (m³)' },
      { id: 'weir.gate', name: 'Flushing Sluice Gate', shortDesc: 'Pintu penguras / bilas bendung', inputPreview: 'Jumlah Unit × Dimensi Bukaan', outputPreview: 'Jumlah Unit Pintu Bilas' },
      { id: 'weir.excavation', name: 'Weir Foundation Excavation', shortDesc: 'Galian tanah/batu tapak pondasi bendung', inputPreview: 'Panjang × Lebar × Kedalaman', outputPreview: 'Volume Galian Pondasi (m³)' },
      { id: 'weir.backfill', name: 'Weir Backfill', shortDesc: 'Urugan tanah/batu kembali dinding bendung', inputPreview: 'Volume Bersih Urugan', outputPreview: 'Volume Urugan Kembali (m³)' },
      { id: 'weir.concrete', name: 'Weir Concrete Works', shortDesc: 'Beton struktur pilar & jembatan layanan', inputPreview: 'P × L × T × Jumlah', outputPreview: 'Volume Beton Struktur (m³)' },
      { id: 'weir.formwork', name: 'Weir Formwork', shortDesc: 'Bekisting dinding pilar & mercu bendung', inputPreview: 'Panjang × Tinggi × Sisi', outputPreview: 'Luas Pasang Bekisting (m²)' },
    ],
  },
  {
    id: 'EMBUNG',
    name: 'M. EMBUNG & RETENSI (11)',
    icon: Droplet,
    pack: 'EMBUNG',
    items: [
      { id: 'embung.reservoir', name: 'Embung Reservoir Capacity', shortDesc: 'Estimasi volume kapasitas tampungan embung', inputPreview: 'Luas Muka Air, Luas Dasar, Kedalaman', outputPreview: 'Volume Tampungan (m³)' },
      { id: 'embung.embankment', name: 'Embung Embankment (Tanggul)', shortDesc: 'Timbunan tanah tanggul keliling embung', inputPreview: 'Panjang Tanggul, Lebar Puncak, H', outputPreview: 'Volume Timbunan Tanggul (m³)' },
      { id: 'embung.excavation', name: 'Embung Basin Excavation', shortDesc: 'Galian pembentukan kolam waduk embung', inputPreview: 'P × L × Kedalaman × Slope', outputPreview: 'Volume Galian Kolam (m³)' },
      { id: 'embung.fill', name: 'Embung Common Fill', shortDesc: 'Timbunan tanah penataan tapak embung', inputPreview: 'Luas Bidang × Tinggi Rata²', outputPreview: 'Volume Timbunan Tanah (m³)' },
      { id: 'embung.core', name: 'Embung Clay Core (Inti Lempung)', shortDesc: 'Zona inti lempung kedap air tanggul', inputPreview: 'Panjang, Lebar Puncak/Dasar, H', outputPreview: 'Volume Inti Lempung (m³)' },
      { id: 'embung.filter', name: 'Embung Granular Filter', shortDesc: 'Zona filter pasir & kerikil tanggul', inputPreview: 'Panjang × Tinggi × Tebal Filter', outputPreview: 'Volume Filter Gradasi (m³)' },
      { id: 'embung.drainage', name: 'Embung Toe Drain', shortDesc: 'Drainase kaki tanggul (toe drain porous)', inputPreview: 'Panjang × Penampang Toe Drain', outputPreview: 'Volume Batu Toe Drain (m³)' },
      { id: 'embung.spillway', name: 'Embung Overflow Spillway', shortDesc: 'Saluran pelimpah luapan darurat embung', inputPreview: 'Panjang Pelimpah × Koef/meter', outputPreview: 'Volume Beton Pelimpah (m³)' },
      { id: 'embung.outlet', name: 'Embung Bottom Outlet', shortDesc: 'Pipa outlet pengeluaran bawah & selimut', inputPreview: 'Panjang Pipa, Diameter, Selimut', outputPreview: 'Panjang Pipa & Beton (m³)' },
      { id: 'embung.intake', name: 'Embung Intake Tower', shortDesc: 'Menara / bak pengambilan air embung', inputPreview: 'Jumlah Unit × Volume per Unit', outputPreview: 'Unit & Volume Beton (m³)' },
      { id: 'embung.protection', name: 'Embung Geomembrane Protection', shortDesc: 'Lining geomembran HDPE kedap air embung', inputPreview: 'Luas Basah Kolam + Overlap', outputPreview: 'Luas Geomembran (m²)' },
    ],
  },
  {
    id: 'DAM',
    name: 'N. DAM / BENDUNGAN BESAR (12)',
    icon: Mountain,
    pack: 'DAM',
    items: [
      { id: 'dam.body', name: 'Dam Body (Tubuh Bendungan)', shortDesc: 'Volume kubikasi total tubuh bendungan besar', inputPreview: 'Panjang Puncak, Tinggi, Kemiringan', outputPreview: 'Volume Tubuh Bendungan (m³)' },
      { id: 'dam.embankment', name: 'Dam Shell Embankment', shortDesc: 'Timbunan zona shell / urugan batu random', inputPreview: 'Volume Total × Proporsi Shell', outputPreview: 'Volume Zona Shell (m³)' },
      { id: 'dam.excavation', name: 'Dam Foundation Excavation', shortDesc: 'Galian tapak pondasi & kupasan batuan', inputPreview: 'Luas Tapak Dasar × Kedalaman', outputPreview: 'Volume Galian Tapak (m³)' },
      { id: 'dam.fill', name: 'Dam Site Fill / Saddle Dam', shortDesc: 'Timbunan tanah/batu bendungan pelana', inputPreview: 'Volume Bersih Timbunan', outputPreview: 'Volume Timbunan Pelana (m³)' },
      { id: 'dam.core', name: 'Dam Clay Core (Zona 1 Inti)', shortDesc: 'Zona 1 inti lempung kedap air bendungan', inputPreview: 'Panjang Puncak, Tinggi, Kemiringan', outputPreview: 'Volume Inti Lempung (m³)' },
      { id: 'dam.filter', name: 'Dam Fine/Coarse Filter (Zona 2)', shortDesc: 'Zona filter pasir-kerikil chimney & blanket', inputPreview: 'Panjang × Tinggi × Tebal Filter', outputPreview: 'Volume Zona Filter (m³)' },
      { id: 'dam.drainage', name: 'Dam Grouting Gallery', shortDesc: 'Galeri grouting inspeksi & drainase pondasi', inputPreview: 'Panjang Galeri × Volume/meter', outputPreview: 'Panjang Galeri & Beton (m³)' },
      { id: 'dam.rockfill', name: 'Dam Rockfill (Zona 3 Kuari)', shortDesc: 'Zona 3 batuan pecah kuari penopang luar', inputPreview: 'Volume Timbunan Batuan Kuari', outputPreview: 'Volume Batu Kuari (m³)' },
      { id: 'dam.spillway', name: 'Dam Chute Spillway', shortDesc: 'Bangunan pelimpah & saluran luncur chute', inputPreview: 'Panjang Luncur, Lebar, Dinding', outputPreview: 'Volume Beton Pelimpah (m³)' },
      { id: 'dam.outlet', name: 'Dam Diversion Tunnel', shortDesc: 'Terowongan pengelak & bottom outlet', inputPreview: 'Panjang Terowongan, Diameter, Lining', outputPreview: 'Galian & Beton Lining (m³)' },
      { id: 'dam.intake', name: 'Dam Intake Tower', shortDesc: 'Menara intake pengambilan air bendungan', inputPreview: 'Tinggi Menara × Volume/meter', outputPreview: 'Volume Beton Menara (m³)' },
      { id: 'dam.protection', name: 'Dam Upstream Riprap (Zona 4)', shortDesc: 'Batu armor riprap pelindung lereng hulu', inputPreview: 'Panjang Lereng × Bidang Miring × Tebal', outputPreview: 'Volume Batu Armor (m³)' },
    ],
  },
  {
    id: 'WATER_STRUCTURE',
    name: 'O. WATER STRUCTURE / SPAM (13)',
    icon: GlassWater,
    pack: 'WATER_STRUCTURE',
    items: [
      { id: 'water.intake', name: 'Raw Water Intake (SPAM)', shortDesc: 'Bangunan intake penyadap air baku', inputPreview: 'P × L × Tinggi × Tebal Dinding', outputPreview: 'Volume Beton Intake (m³)' },
      { id: 'water.outlet', name: 'Water Discharge Outlet', shortDesc: 'Struktur outlet pelimpah pembuang air', inputPreview: 'Volume Bersih Beton', outputPreview: 'Volume Beton Outlet (m³)' },
      { id: 'water.chamber', name: 'Sedimentation Chamber', shortDesc: 'Bak penenang / pengendap pasir air bersih', inputPreview: 'P × L × Kedalaman × Tebal Dinding', outputPreview: 'Volume Beton Bak (m³)' },
      { id: 'water.manhole', name: 'Valve Chamber Box', shortDesc: 'Bak kontrol katup pipa & pelepas udara', inputPreview: 'Jumlah Titik, Dimensi Dalam', outputPreview: 'Unit & Volume Beton (m³)' },
      { id: 'water.reservoir', name: 'Ground Water Reservoir', shortDesc: 'Reservoir air minum bawah tanah / ground', inputPreview: 'P × L × Tinggi, Plat Dasar & Atap', outputPreview: 'Kapasitas Air & Beton (m³)' },
      { id: 'water.tank', name: 'Elevated Water Tank', shortDesc: 'Menara tangki tandon air distribusi', inputPreview: 'Kapasitas Tangki, Tinggi Menara', outputPreview: 'Kapasitas Tangki (m³)' },
      { id: 'water.pipe', name: 'Water Distribution Pipeline', shortDesc: 'Jaringan pipa transmisi HDPE/DIP/PVC', inputPreview: 'Panjang Pipa, Diameter, Parit', outputPreview: 'Panjang Pipa & Galian (m³)' },
      { id: 'water.box_structure', name: 'Pump House Structure', shortDesc: 'Gedung rumah pompa instalasi air', inputPreview: 'P × L Bangunan, Volume Beton', outputPreview: 'Luas Lantai & Beton (m³)' },
      { id: 'water.concrete_structure', name: 'Water Retaining Concrete', shortDesc: 'Beton struktur bertulang kedap air', inputPreview: 'P × L × Tebal × Jumlah', outputPreview: 'Volume Cor Beton (m³)' },
      { id: 'water.excavation', name: 'Water Structure Excavation', shortDesc: 'Galian tanah lubang bak penampung air', inputPreview: 'P × L × Kedalaman Galian', outputPreview: 'Volume Galian Pit (m³)' },
      { id: 'water.backfill', name: 'Water Structure Backfill', shortDesc: 'Urugan tanah kembali sekeliling bak air', inputPreview: 'Vol Galian - Vol Struktur', outputPreview: 'Volume Urugan Kembali (m³)' },
      { id: 'water.lining', name: 'Waterproofing & Epoxy Coating', shortDesc: 'Pelapisan waterproofing food-grade bak', inputPreview: 'Luas Lantai + Keliling Dinding', outputPreview: 'Luas Waterproofing (m²)' },
      { id: 'water.cover', name: 'Reservoir Roof Cover Slab', shortDesc: 'Plat atap penutup reservoir & manhole hatch', inputPreview: 'Luas Plat Atap, Pintu Akses', outputPreview: 'Luas Penutup & Pintu Akses' },
    ],
  },
];

export interface CivilDomainDef {
  id: string;
  name: string;
  subtitle: string;
  icon: LucideIcon;
  packs: string[];
}

export const CIVIL_DOMAINS: CivilDomainDef[] = [
  { id: 'BUILDING', name: 'Bangunan', subtitle: 'Building', icon: Building2, packs: ['RESIDENTIAL', 'LEGACY'] },
  { id: 'MASTER_SNI', name: 'Master SNI / CAD (24)', subtitle: 'Kalkulator Utama', icon: DraftingCompass, packs: ['LEGACY'] },
  { id: 'ROAD', name: 'Jalan', subtitle: 'Road', icon: Route, packs: ['ROAD'] },
  { id: 'DRAINAGE', name: 'Drainase & Saluran', subtitle: 'Drainage', icon: Droplets, packs: ['DRAINAGE'] },
  { id: 'BRIDGE', name: 'Jembatan', subtitle: 'Bridge', icon: Landmark, packs: ['BRIDGE'] },
  { id: 'IRRIGATION', name: 'Irigasi', subtitle: 'Irrigation', icon: Sprout, packs: ['IRRIGATION'] },
  { id: 'RIVER', name: 'Sungai & Proteksi Banjir', subtitle: 'River & Flood', icon: Waves, packs: ['RIVER'] },
  { id: 'WEIR', name: 'Bendung', subtitle: 'Weir', icon: HardHat, packs: ['WEIR'] },
  { id: 'EMBUNG', name: 'Embung & Retensi', subtitle: 'Embung', icon: Droplet, packs: ['EMBUNG'] },
  { id: 'DAM', name: 'Bendungan', subtitle: 'Dam', icon: Mountain, packs: ['DAM'] },
  { id: 'WATER_STRUCTURE', name: 'Bangunan Air', subtitle: 'Water Structure', icon: GlassWater, packs: ['WATER_STRUCTURE'] },
];

export const QtoCalculatorView: React.FC<QtoCalculatorViewProps> = ({
  initialCalcId,
  initialQtoId,
  onNavigateToTab,
  onCalcChange,
  onCreateProject,
}) => {
  const {
    projects,
    currentProject,
    currentProjectId,
    setCurrentProjectId,
    projectQtoItems,
    projectCalculationRuns,
    projectEstimateVersions,
    executeCalculationAndSave,
    syncQtoToRabSpreadsheet,
    deleteQtoItem,
  } = useProject();

  const effectiveProject = currentProject || (projects && projects.length > 0 ? projects[0] : null);

  useEffect(() => {
    if (!currentProjectId && projects && projects.length > 0) {
      setCurrentProjectId(projects[0].id);
    }
  }, [currentProjectId, projects, setCurrentProjectId]);

  // MASTER PRICING §13 (#7) — re-run the price breakdown when project
  // overrides change: the engine notifies on every override mutation,
  // and the memo below depends on this version counter, so an
  // override edit re-prices the QTO rows without a remount.
  const [overrideVersion, setOverrideVersion] = useState(0);
  useEffect(
    () => projectPriceEngine.subscribe(() => setOverrideVersion((v) => v + 1)),
    [],
  );

  // Active Calculator & Domain Selector (Default: BOWPLANK in BUILDING)
  const [selectedCalcId, setSelectedCalcId] = useState<string>(initialCalcId || 'BOWPLANK');
  const calcChangeReadyRef = React.useRef(false);
  useEffect(() => {
    if (!calcChangeReadyRef.current) { calcChangeReadyRef.current = true; return; }
    if (selectedCalcId !== initialCalcId) onCalcChange?.(selectedCalcId);
  }, [selectedCalcId]);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Navigasi Cepat Kalkulator Volume (ACC owner 2026-11-30 — menggantikan
  // alur 4 tingkat 2026-11-26): Jenis Konstruksi › Kategori › Kalkulator.
  // Sub Kategori DIHAPUS sebagai langkah; sub tampil sebagai pengelompok
  // di dalam daftar hitungan. Satu-satunya sumber hierarki mockup adalah
  // volumeStepNav.ts (5 jenis, 13 kategori, 21 sub, 48 hitungan verbatim).
  // Kategori aplikasi (CALCULATOR_CATEGORIES) ditampilkan SESUDAH kartu
  // mockup pada langkah Kategori agar ke-190 kalkulator tetap bisa
  // dijelajahi — bukan hanya lewat pencarian.
  type StepView = 'domains' | 'cats' | 'items' | 'calc' | 'calc-simple' | 'summary';
  type StepDomain =
    | { kind: 'mockup'; domain: MockupDomain }
    | { kind: 'app'; domain: CivilDomainDef };
  type StepCat =
    | { kind: 'mockup'; cat: MockupCat }
    | { kind: 'app'; cat: (typeof CALCULATOR_CATEGORIES)[number] };
  const [stepView, setStepView] = useState<StepView>(initialCalcId || initialQtoId ? 'calc' : 'domains');
  const [stepDomain, setStepDomain] = useState<StepDomain | null>(null);
  const [stepCat, setStepCat] = useState<StepCat | null>(null);
  const [stepSub, setStepSub] = useState<MockupSub | null>(null);
  const [stepItem, setStepItem] = useState<MockupItem | null>(null);
  const [fromSearch, setFromSearch] = useState(false);
  // Kalkulator sederhana mockup (9 hitungan tanpa padanan registry):
  // nilai field + hasil tersimpan sesi ini (bukan QTO — tidak ada speknya).
  const [simpleItem, setSimpleItem] = useState<MockupItem | null>(null);
  const [simpleValues, setSimpleValues] = useState<Record<string, number>>({});
  const [simpleText, setSimpleText] = useState<Record<string, string>>({});
  const [simpleUnits, setSimpleUnits] = useState<Record<string, string>>({});
  // Isian kalkulator sederhana tersimpan per hitungan (aturan 7): pemilik
  // nilai di `simpleValues` dicatat di simpleOwnerRef agar efek simpan
  // tidak pernah menulis simpanan hitungan lain saat pindah hitungan.
  const persistedSimpleRef = useRef<
    Record<string, { values: Record<string, number>; text: Record<string, string>; units: Record<string, string> }>
  >({});
  const simpleOwnerRef = useRef<string | null>(null);

  // Simpan isian hitungan sederhana aktif setiap kali berubah, di bawah
  // id pemiliknya.
  useEffect(() => {
    const owner = simpleOwnerRef.current;
    if (!owner) return;
    persistedSimpleRef.current[owner] = { values: simpleValues, text: simpleText, units: simpleUnits };
  }, [simpleValues, simpleText, simpleUnits]);
  const [savedSimple, setSavedSimple] = useState<SavedSimpleResult[]>([]);
  const [summaryReturnStep, setSummaryReturnStep] = useState<StepView | null>(null);
  // Label jalur untuk kalkulator registry yang dibuka dari pencarian
  // (kategori aplikasinya — data yang sudah ada, bukan copy baru).
  const [searchPathLabel, setSearchPathLabel] = useState<string | null>(null);
  // Mode PC mockup: layout kalkulator 2 kolom mulai 900px.
  const [isWidePc, setIsWidePc] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 900px)');
    const onChange = () => setIsWidePc(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  // Mockup: tiap pindah langkah, gulir ke atas.
  useEffect(() => {
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }, [stepView]);

  // Workstation Favorites & Recents Persistence (Real localStorage integration)
  const RECENT_KEY = 'ezrab_recent_calculators';
  const FAVORITE_KEY = 'ezrab_favorite_calculators';

  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const val = typeof window !== 'undefined' ? localStorage.getItem(RECENT_KEY) : null;
      return val ? JSON.parse(val) : [];
    } catch {
      return [];
    }
  });

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const val = typeof window !== 'undefined' ? localStorage.getItem(FAVORITE_KEY) : null;
      return val ? JSON.parse(val) : [];
    } catch {
      return [];
    }
  });

  // Workstation Filter States
  const [filterFavoritesOnly, setFilterFavoritesOnly] = useState<boolean>(false);
  const [filterUnit, setFilterUnit] = useState<string>('ALL');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [collapsedDomains, setCollapsedDomains] = useState<Record<string, boolean>>({});
  // Layout konsep final (acc owner 2026-10-30): langkah formula
  // tersembunyi di balik tombol "?" pada header workbench.
  const [showFormulaSteps, setShowFormulaSteps] = useState(false);
  const [activeDomainChip, setActiveDomainChip] = useState<string | null>(null);
  // Panel daftar kalkulator bisa diminimize (owner 2026-10-30): menyisakan
  // bar header ramping berisi nama kalkulator aktif.
  const [listMinimized, setListMinimized] = useState(false);

  const recordRecent = (id: string) => {
    setRecentIds((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 6);
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  };

  const toggleFavorite = (id: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    setFavoriteIds((prev) => {
      const isFav = prev.includes(id);
      const next = isFav ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(FAVORITE_KEY, JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  };

  const toggleCategoryCollapse = (catId: string) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [catId]: !prev[catId],
    }));
  };

  const handleSelectCalculator = (id: string) => {
    setSelectedCalcId(id);
    // Pola HP praktis (ACC owner 2026-11-09): di layar HP, memilih kalkulator
    // langsung melipat daftar — bar minimize menyisakan nama kalkulator
    // terpilih + tombol "Buka" sebagai jalan ganti kalkulator.
    if (typeof window !== 'undefined' && window.innerWidth <= 767) {
      setListMinimized(true);
    }
    setEditingQtoId(null);
    setShowFormulaSteps(false);
    recordRecent(id);

    const cat = CALCULATOR_CATEGORIES.find((c) => c.items.some((it) => it.id === id));
    if (cat) {
      setCollapsedCategories((prev) => {
        if (prev[cat.id]) {
          return { ...prev, [cat.id]: false };
        }
        return prev;
      });
    }
    const el = document.getElementById('active-calculator-workbench');
    if (el && typeof window !== 'undefined' && window.innerWidth < 1080) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Active Selected Parameter for Diagram Highlighting
  const [activeParam, setActiveParam] = useState<string>('P');

  // Fullscreen & Lightbox States
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Reset Confirmation Modal State
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);

  // CATATAN: state override harga per item yang lama (useState tanpa setter &
  // tanpa UI) DIHAPUS — cabangnya mati dan menyesatkan. Harga hanya berasal
  // dari sumber nyata (MASTER_DB / estimasi kalkulator), selain itu null.

  // Mobile / Tablet Active View
  const [mobileStep, setMobileStep] = useState<'dimensi' | 'volume' | 'result'>('dimensi');

  // Editing QTO Item ID (if loaded from QTO list)
  const [editingQtoId, setEditingQtoId] = useState<string | null>(initialQtoId || null);

  // Sync initialCalcId if provided or changed
  useEffect(() => {
    if (initialCalcId && initialCalcId !== selectedCalcId) {
      setSelectedCalcId(initialCalcId);
      // Deep link (mis. dari Rekap QTO / dashboard) langsung membuka
      // workbench kalkulator itu, melewati langkah penelusuran.
      setStepView('calc');
      setFromSearch(false);
    }
  }, [initialCalcId]);

  // Active Calculator Specification
  const activeSpec = useMemo(() => {
    return getCalculatorById(selectedCalcId) || CONSTRUCTION_CALCULATORS[0];
  }, [selectedCalcId]);

  // Form Inputs State
  const [inputs, setInputs] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    activeSpec.parameters.forEach((p) => {
      initial[p.id] = p.defaultValue;
    });
    return initial;
  });

  // Teks mentah per parameter (pola formulir HP, ACC owner 2026-11-09).
  // Kotak isian boleh kosong saat pengguna menghapus isinya — teks kosong
  // TIDAK lagi dipetakan ke angka 0. Selama teks sebuah parameter kosong /
  // belum valid, parameter itu dianggap belum lengkap: angka efektif di
  // `inputs` dibiarkan pada nilai terakhirnya, tetapi hasil utama
  // menampilkan "Perlu dilengkapi" dan tombol Simpan/kirim nonaktif.
  // Entri dihapus (state dikosongkan) setiap kali `inputs` diganti dari
  // luar (ganti kalkulator, muat item edit, tempel Excel, reset — D-72)
  // agar tampilan kembali tersinkron dari `inputs`.
  const [inputText, setInputText] = useState<Record<string, string>>({});

  // Track if inputs have changed from default
  const hasUnsavedChanges = useMemo(() => {
    for (const p of activeSpec.parameters) {
      if (inputs[p.id] !== undefined && inputs[p.id] !== p.defaultValue) return true;
    }
    return false;
  }, [activeSpec, inputs]);

  // Navigasi Cepat (ACC owner 2026-11-30, aturan 7): isian tersimpan PER
  // hitungan — pindah hitungan lalu kembali, angka yang sudah diisi masih
  // ada (D-72 tetap berlaku: tiap penggantian `inputs` menyinkronkan
  // `inputText`, jadi kotak tidak pernah menampilkan nilai basi).
  // `inputs` selalu memakai satuan dasar parameter (m/m²/m³/kg...);
  // `inputText` menyimpan teks kotak dalam satuan tampil terpilih;
  // `paramUnits` menyimpan satuan tampil per parameter.
  // `calcOwnerRef` = hitungan yang sedang "memiliki" nilai di `inputs`:
  // efek simpan selalu menulis di bawah pemiliknya, jadi pergantian
  // hitungan tidak pernah menimpa simpanan hitungan yang baru dibuka.
  const persistedCalcInputsRef = useRef<
    Record<string, { inputs: Record<string, number>; inputText: Record<string, string>; units: Record<string, string> }>
  >({});
  const calcOwnerRef = useRef<string>(selectedCalcId);
  const defaultInputsFor = (spec: typeof activeSpec): Record<string, number> => {
    const initial: Record<string, number> = {};
    spec.parameters.forEach((p) => {
      initial[p.id] = p.defaultValue;
    });
    return initial;
  };
  const defaultUnitsFor = (spec: typeof activeSpec): Record<string, string> => {
    const units: Record<string, string> = {};
    spec.parameters.forEach((p) => {
      units[p.id] = canonicalUnit(p.unit);
    });
    return units;
  };
  const [paramUnits, setParamUnits] = useState<Record<string, string>>(() => defaultUnitsFor(activeSpec));

  // Simpan isian hitungan aktif setiap kali berubah (kecuali saat alur
  // edit QTO memegang `inputs` — nilai snapshot edit tidak boleh menimpa
  // simpanan isian biasa hitungan itu).
  useEffect(() => {
    if (editingQtoId) return;
    persistedCalcInputsRef.current[calcOwnerRef.current] = { inputs, inputText, units: paramUnits };
  }, [inputs, inputText, paramUnits, editingQtoId]);

  // Pulihkan isian saat ganti hitungan (simpanan per hitungan, atau
  // default bila belum pernah diisi). Alur edit QTO dikecualikan: efek
  // muat-edit yang memegang `inputs` — pulihkan di sini akan menimpa
  // snapshot yang baru dimuat.
  useEffect(() => {
    if (calcOwnerRef.current === selectedCalcId) return;
    calcOwnerRef.current = selectedCalcId;
    if (editingQtoId) return;
    const saved = persistedCalcInputsRef.current[selectedCalcId];
    if (saved) {
      setInputs(saved.inputs);
      setInputText(saved.inputText);
      setParamUnits(saved.units);
    } else {
      setInputs(defaultInputsFor(activeSpec));
      setInputText({});
      setParamUnits(defaultUnitsFor(activeSpec));
    }
    setActiveParam(activeSpec.parameters[0]?.id || 'P');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCalcId]);

  // Ikuti initialQtoId dari navigasi (mis. tombol Edit di Rekap QTO).
  useEffect(() => {
    if (initialQtoId) setEditingQtoId(initialQtoId);
  }, [initialQtoId]);

  // MUAT parameterSnapshot item yang diedit ke form. Tanpa ini form menampilkan
  // nilai default kalkulator, dan tombol Update menimpa quantity item lama
  // dengan hasil perhitungan default (temuan audit).
  const loadedEditIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!editingQtoId) {
      loadedEditIdRef.current = null;
      return;
    }
    if (loadedEditIdRef.current === editingQtoId) return;
    const item = projectQtoItems.find((q) => q.id === editingQtoId);
    if (!item) return;
    loadedEditIdRef.current = editingQtoId;
    if (item.calculatorId && item.calculatorId !== selectedCalcId) {
      setSelectedCalcId(item.calculatorId);
    }
    const spec = getCalculatorById(item.calculatorId || selectedCalcId) || activeSpec;
    const snap = (item.parameterSnapshot || {}) as Record<string, any>;
    const loaded: Record<string, number> = {};
    spec.parameters.forEach((p) => {
      const raw = snap[p.id];
      const num = typeof raw === 'number' ? raw : Number(raw);
      loaded[p.id] = Number.isFinite(num) ? num : p.defaultValue;
    });
    setInputs(loaded);
    setInputText({});
    setActiveParam(spec.parameters[0]?.id || 'P');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingQtoId, projectQtoItems]);

  // Real-time calculation result
  const calculationResult = useMemo(() => {
    return activeSpec.calculate(inputs);
  }, [activeSpec, inputs]);

  // Toast message
  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'success' | 'info' | 'warning' } | null>(null);

  const showToast = (text: string, type: 'success' | 'info' | 'warning' = 'success') => {
    setToastMsg({ text, type });
    setTimeout(() => setToastMsg(null), 3500);
  };

  const handleInputChange = (id: string, val: number) => {
    setInputs((prev) => ({
      ...prev,
      [id]: isNaN(val) ? 0 : val,
    }));
    setActiveParam(id);
  };

  // Parameter dianggap belum lengkap bila teks kotaknya sedang kosong /
  // belum berupa angka (pengguna menghapus isi kotak). Nilai efektif di
  // `inputs` sengaja TIDAK diubah pada keadaan ini — tidak ada lagi
  // pemetaan diam-diam ke 0.
  const isParamTextIncomplete = (id: string): boolean => {
    const t = inputText[id];
    if (t === undefined) return false;
    return t.trim() === '' || !Number.isFinite(parseFloat(t));
  };
  const hasIncompleteParams = activeSpec.parameters.some((p) => isParamTextIncomplete(p.id));

  // W1 QTO (audit 2026-12-01): parameter di luar rentang spek [min, max]
  // (termasuk 0/negatif dari ketikan atau paste Excel — stepper sudah
  // meng-clamp, jalur teks tidak). Mesin hitung mengganti 0 dengan
  // default (`inputs.X || default`) dan meloloskan negatif, sehingga
  // hasil tampil bisa berupa angka karangan/negatif. Selama ada
  // parameter di luar rentang, hasil numerik TIDAK ditampilkan sebagai
  // fakta dan simpan/sinkron diblokir (isCalculationValid).
  const outOfRangeParams = activeSpec.parameters.filter((p) => {
    const val = inputs[p.id] ?? p.defaultValue;
    return val < (p.min ?? 0) || val > (p.max ?? Number.POSITIVE_INFINITY);
  });
  const hasOutOfRangeParams = outOfRangeParams.length > 0;
  const resultBlocked = hasIncompleteParams || hasOutOfRangeParams;

  // Perubahan teks kotak isian: teks mentah selalu disimpan agar kotak
  // bisa kosong; angka efektif hanya diperbarui bila teks sudah angka.
  // Satuan tampil dikonversi ke satuan dasar SEBELUM masuk mesin hitung
  // (aturan 8): hasil tidak berubah bila hanya satuan yang diganti.
  const handleParamTextChange = (id: string, raw: string) => {
    setInputText((prev) => ({ ...prev, [id]: raw }));
    const parsed = parseFloat(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed)) {
      const spec = activeSpec.parameters.find((p) => p.id === id);
      const baseUnit = spec?.unit ?? '';
      const displayUnit = paramUnits[id] ?? canonicalUnit(baseUnit);
      handleInputChange(id, toBaseValue(parsed, baseUnit, displayUnit));
    } else {
      setActiveParam(id);
    }
  };

  // Ganti satuan tampil satu parameter: nilai dasar di `inputs` TIDAK
  // berubah — hanya teks kotak yang dikonversi — jadi hasil hitung
  // identik sebelum/sesudah (aturan 8).
  const handleParamUnitChange = (id: string, nextUnit: string) => {
    const spec = activeSpec.parameters.find((p) => p.id === id);
    if (!spec) return;
    const base = inputs[id] ?? spec.defaultValue;
    setParamUnits((prev) => ({ ...prev, [id]: canonicalUnit(nextUnit) }));
    setInputText((prev) => ({ ...prev, [id]: formatDisplayValue(fromBaseValue(base, spec.unit, nextUnit)) }));
  };

  // Stepper − / + (pola formulir HP): ubah nilai sebesar step parameter,
  // dibatasi min/max, dibulatkan ke presisi step agar tidak muncul
  // 0.30000000004, lalu sinkronkan angka efektif dan teks kotak.
  // Stepper bekerja dalam satuan dasar (step didefinisikan spek dalam
  // satuan dasar); teks kotak disinkronkan dalam satuan tampil.
  const handleStepParam = (param: (typeof activeSpec.parameters)[number], dir: 1 | -1) => {
    const step = param.step || 0.1;
    const base = inputs[param.id] ?? param.defaultValue;
    const min = param.min ?? 0;
    const max = param.max ?? 10000;
    const decimals = (String(step).split('.')[1] || '').length;
    const next = parseFloat(Math.min(max, Math.max(min, base + dir * step)).toFixed(decimals));
    handleInputChange(param.id, next);
    const displayUnit = paramUnits[param.id] ?? canonicalUnit(param.unit);
    setInputText((prev) => ({ ...prev, [param.id]: formatDisplayValue(fromBaseValue(next, param.unit, displayUnit)) }));
  };

  // Excel Paste Handler
  const handlePasteExcelData = (e: React.ClipboardEvent) => {
    const clipboardData = e.clipboardData.getData('text');
    if (!clipboardData) return;

    const values = clipboardData
      .split(/[\r\n\t,]+/)
      .map((v) => parseFloat(v.trim()))
      .filter((v) => !isNaN(v));

    if (values.length > 0) {
      e.preventDefault();
      const updated = { ...inputs };
      activeSpec.parameters.forEach((param, idx) => {
        if (values[idx] !== undefined) {
          updated[param.id] = values[idx];
        }
      });
      setInputs(updated);
      setInputText({});
      showToast(`Berhasil menyalin ${values.length} nilai dari Clipboard Excel!`);
    }
  };

  // Validation Check
  const isCalculationValid = useMemo(() => {
    if (hasIncompleteParams) return false;
    if (hasOutOfRangeParams) return false;
    // B-03: bentuk negasi agar NaN (bila suatu saat lolos mesin) ikut
    // terblokir — `NaN <= 0` bernilai false.
    if (!(calculationResult.primaryQuantity > 0)) return false;
    return true;
  }, [calculationResult, hasIncompleteParams, hasOutOfRangeParams]);

  // Handle Save Calculation Run & Create QTO Item
  const handleSaveToQTO = () => {
    if (!currentProjectId) return;
    if (!isCalculationValid) {
      showToast('Parameter perhitungan belum valid. Periksa nilai input.', 'warning');
      return;
    }
    try {
      // D-67 (Batch A): harga kalkulator ikut disimpan DI QTOItem agar jalur
      // rekap "Sinkronkan ke RAB" membawa harga yang sama dengan jalur
      // kalkulator. Hanya bila rincian lengkap (tidak ada baris unresolved)
      // dan grand total > 0 — rincian parsial TIDAK PERNAH disimpan sebagai
      // harga (ProjectContext menegakkan gerbang yang sama).
      const hasCompletePrice =
        priceBreakdown.unresolvedRowCount === 0 &&
        priceBreakdown.grandTotal > 0 &&
        calculationResult.primaryQuantity > 0;
      const { qto, run } = executeCalculationAndSave(selectedCalcId, inputs, {
        targetQtoId: editingQtoId || undefined,
        autoSyncRab: false,
        ...(hasCompletePrice
          ? {
              unitPrice: priceBreakdown.grandTotal / calculationResult.primaryQuantity,
              calculatorPriceStatus:
                priceBreakdown.priceStatus === 'REFERENCE_ESTIMATE'
                  ? 'PRICE_ESTIMATED'
                  : 'PRICE_RESOLVED',
              calculatorTotalCost: priceBreakdown.grandTotal,
              priceNotes: `Harga kalkulator ${selectedCalcId}: grand total ${formatRupiah(priceBreakdown.grandTotal)} / ${formatNumberId(calculationResult.primaryQuantity, 2)} ${calculationResult.primaryUnit}`,
            }
          : {}),
        // ONE-PASS Task C: teruskan integritas rincian AKTUAL agar jalur
        // existingMapping di ProjectContext dapat menyebarkan status
        // parsial/lengkap baru ke item RAB tertaut (sebelumnya jalur
        // simpan-ke-QTO ini tidak membawa data integritas sama sekali,
        // sehingga rekalkulasi parsial tidak pernah terlihat di RAB).
        priceIntegrity: {
          isPartial: priceBreakdown.unresolvedRowCount > 0,
          unresolvedComponentCount: priceBreakdown.unresolvedRowCount,
          priceValidationWarnings: buildQtoSyncWarnings(priceBreakdown.allRows),
        },
      });
      showToast(`Hasil kalkulasi berhasil ditambahkan ke QTO: ${qto.uraian} (${qto.quantity} ${qto.unit}) - Run ${run.id}`);
      if (editingQtoId) setEditingQtoId(null);
    } catch (err: any) {
      showToast(err.message || 'Gagal menyimpan kalkulasi', 'warning');
    }
  };

  // Handle Save and Direct Sync to RAB
  const handleSyncToRAB = () => {
    if (!currentProjectId) return;
    if (!isCalculationValid) {
      showToast('Parameter perhitungan belum valid.', 'warning');
      return;
    }
    // Master Repair Fase 9 (P0): bila ada komponen UNRESOLVED, grandTotal
    // adalah total PARSIAL — membaginya dengan volume menghasilkan harga
    // satuan semu yang terlihat lengkap. Sinkron final DIBLOKIR; simpan ke
    // QTO (tanpa harga) tetap boleh. ProjectContext juga menolak jalur ini
    // sebagai pertahanan lapis kedua.
    if (priceBreakdown.unresolvedRowCount > 0) {
      showToast(`Sinkron ke RAB dibatalkan: ${priceBreakdown.unresolvedRowCount} komponen belum memiliki harga dari sumber nyata — total saat ini parsial dan tidak boleh menjadi harga final RAB. Simpan ke QTO terlebih dahulu, lalu lengkapi harga komponennya.`, 'warning');
      return;
    }
    // Tanpa satu pun harga dari sumber nyata, sinkron akan mencatat harga
    // satuan Rp0 di RAB — batalkan dengan jujur.
    if (priceBreakdown.grandTotal <= 0) {
      showToast('Harga belum tersedia dari sumber nyata — sinkron ke RAB dibatalkan agar tidak tercatat Rp0. Simpan ke QTO terlebih dahulu, lalu lengkapi harga komponennya.', 'warning');
      return;
    }
    try {
      const unitPrice = calculationResult.primaryQuantity > 0
        ? priceBreakdown.grandTotal / calculationResult.primaryQuantity
        : 0;

      // Price Integrity Gate 2026-11-06: peringatan provenance baris yang
      // TETAP relevan pada rincian lengkap (lintas-wilayah & INDEX_ONLY)
      // diteruskan agar tersimpan di item RAB — sebelumnya peringatan ini
      // hanya hidup di state UI dan hilang saat sinkronisasi.
      // (Penyusunan kini lewat helper bersama buildQtoSyncWarnings.)
      const syncWarnings = buildQtoSyncWarnings(priceBreakdown.allRows);

      const { qto } = executeCalculationAndSave(selectedCalcId, inputs, {
        targetQtoId: editingQtoId || undefined,
        autoSyncRab: true,
        unitPrice: unitPrice,
        // D-67 (Batch A): harga yang sama juga tersimpan DI QTOItem (agar
        // sinkronisasi ulang dari rekap menemukan harga yang sama).
        calculatorPriceStatus:
          priceBreakdown.priceStatus === 'REFERENCE_ESTIMATE'
            ? 'PRICE_ESTIMATED'
            : 'PRICE_RESOLVED',
        calculatorTotalCost: priceBreakdown.grandTotal,
        priceNotes: `Harga kalkulator ${selectedCalcId}: grand total ${formatRupiah(priceBreakdown.grandTotal)} / ${formatNumberId(calculationResult.primaryQuantity, 2)} ${calculationResult.primaryUnit}`,
        priceIntegrity: {
          isPartial: false,
          unresolvedComponentCount: 0,
          ...(syncWarnings.length > 0 ? { priceValidationWarnings: syncWarnings } : {}),
        },
      });
      showToast(`Berhasil disinkronkan langsung ke Spreadsheet RAB: ${qto.uraian} (${qto.quantity} ${qto.unit})!`);
      if (editingQtoId) setEditingQtoId(null);
    } catch (err: any) {
      showToast(err.message || 'Gagal sinkronisasi ke RAB', 'warning');
    }
  };

  // Handle Reset with confirmation if changed
  const handleResetClick = () => {
    if (hasUnsavedChanges) {
      setShowResetConfirm(true);
    } else {
      performReset();
    }
  };

  const performReset = () => {
    const initial: Record<string, number> = {};
    activeSpec.parameters.forEach((p) => {
      initial[p.id] = p.defaultValue;
    });
    setInputs(initial);
    // D-72 (Batch D): reset juga mengosongkan `inputText` — tanpa ini kotak
    // isian menampilkan nilai lama (mis. P=6) sementara hasil memakai nilai
    // default (P=3 → 0,90 m³). Semua jalur penggantian `inputs` lain (ganti
    // kalkulator, muat edit, tempel Excel) sudah mengosongkannya; reset
    // adalah satu-satunya yang lupa.
    setInputText({});
    setShowResetConfirm(false);
    showToast('Parameter kalkulator direset ke nilai standar.', 'info');
  };

  // Dynamic Domain Counts computed directly from CALCULATOR_CATEGORIES
  const domainCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ALL: CALCULATOR_CATEGORIES.reduce((n, c) => n + c.items.length, 0),
    };
    CIVIL_DOMAINS.forEach((domain) => {
      counts[domain.id] = CALCULATOR_CATEGORIES
        .filter((c) => domain.packs.includes(c.pack))
        .reduce((n, c) => n + c.items.length, 0);
    });
    return counts;
  }, []);

  // Unique available units across all registered calculators
  const availableUnits = useMemo(() => {
    const units = new Set<string>();
    CALCULATOR_CATEGORIES.forEach((cat) => {
      cat.items.forEach((it) => {
        const s = getCalculatorById(it.id);
        if (s?.primaryUnit) units.add(s.primaryUnit);
      });
    });
    return Array.from(units).sort();
  }, []);

  // Multi-facet Grouped Calculators for Workstation Catalog
  const groupedCalculators = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    let candidateCategories = CALCULATOR_CATEGORIES;

    return candidateCategories
      .map((cat) => {
        const filteredItems = cat.items
          .map((item) => {
            const spec = getCalculatorById(item.id);
            const isFav = favoriteIds.includes(item.id);
            return {
              ...item,
              categoryName: cat.name,
              categoryIcon: cat.icon,
              pack: cat.pack,
              primaryUnit: spec?.primaryUnit || 'm³',
              code: (spec as any)?.code || item.id.split('.').pop()?.toUpperCase() || item.id,
              isFavorite: isFav,
              spec,
            };
          })
          .filter((item) => {
            if (filterFavoritesOnly && !item.isFavorite) return false;
            if (filterUnit !== 'ALL' && item.primaryUnit !== filterUnit) return false;
            if (!q) return true;

            const nameMatch = item.name.toLowerCase().includes(q);
            const idMatch = item.id.toLowerCase().includes(q);
            const codeMatch = item.code.toLowerCase().includes(q);
            const shortDescMatch = (item.shortDesc || '').toLowerCase().includes(q);
            const titleMatch = (item.spec?.title || '').toLowerCase().includes(q);
            const descMatch = (item.spec?.description || '').toLowerCase().includes(q);
            const catMatch = (item.categoryName || '').toLowerCase().includes(q);
            const sheetMatch = (item.spec?.excelSheetName || '').toLowerCase().includes(q);
            const ahspMatch = (item.spec?.defaultAhspCode || '').toLowerCase().includes(q);

            return nameMatch || idMatch || codeMatch || shortDescMatch || titleMatch || descMatch || catMatch || sheetMatch || ahspMatch;
          });

        return {
          id: cat.id,
          name: cat.name,
          icon: cat.icon,
          pack: cat.pack,
          items: filteredItems,
        };
      })
      .filter((cat) => cat.items.length > 0);
  }, [searchQuery, filterUnit, filterFavoritesOnly, favoriteIds]);

  // Satu daftar gabungan: Domain -> Kategori -> Item (pengganti strip
  // domain terpisah + filter kategori). Satu kategori bisa muncul di lebih
  // dari satu domain bila pack-nya diklaim beberapa domain (mis. LEGACY di
  // Bangunan & Master SNI) — sama seperti semantik hitungan domain lama.
  // Kategori yang tidak diklaim domain mana pun masuk kelompok "Lainnya".
  const domainGroups = useMemo(() => {
    const groups = CIVIL_DOMAINS.map((domain) => ({
      ...domain,
      categories: groupedCalculators.filter((cat) => domain.packs.includes(cat.pack)),
    })).filter((d) => d.categories.length > 0);
    const covered = new Set(groups.flatMap((d) => d.categories.map((c) => c.id)));
    const others = groupedCalculators.filter((c) => !covered.has(c.id));
    if (others.length > 0) {
      groups.push({
        id: 'OTHER',
        name: 'Lainnya',
        subtitle: 'Other',
        icon: LayoutGrid,
        packs: [] as string[],
        categories: others,
      });
    }
    return groups;
  }, [groupedCalculators]);

  const toggleDomainCollapse = (domainId: string) => {
    setCollapsedDomains((prev) => ({
      ...prev,
      [domainId]: !prev[domainId],
    }));
  };

  const totalFilteredCount = useMemo(() => {
    return groupedCalculators.reduce((sum, g) => sum + g.items.length, 0);
  }, [groupedCalculators]);

  const allCategoriesCollapsed = useMemo(() => {
    return groupedCalculators.length > 0
      && domainGroups.every((d) => !!collapsedDomains[d.id])
      && groupedCalculators.every((g) => !!collapsedCategories[g.id]);
  }, [groupedCalculators, collapsedCategories, domainGroups, collapsedDomains]);

  const toggleAllCategories = () => {
    if (allCategoriesCollapsed) {
      setCollapsedCategories({});
      setCollapsedDomains({});
    } else {
      const next: Record<string, boolean> = {};
      groupedCalculators.forEach((g) => {
        next[g.id] = true;
      });
      setCollapsedCategories(next);
      const nextDomains: Record<string, boolean> = {};
      domainGroups.forEach((d) => {
        nextDomains[d.id] = true;
      });
      setCollapsedDomains(nextDomains);
    }
  };

  // Filtered calculators (semua domain, sesuai filter aktif)
  const filteredCalculators = useMemo(() => {
    return groupedCalculators.flatMap((g) => g.items);
  }, [groupedCalculators]);

  // Context for Scope-Based Cost Policy Engine
  const priceContext: PriceContext = useMemo(() => {
    return {
      projectId: currentProjectId || 'default-project',
      location: effectiveProject?.location || 'Indonesia (Standar Nasional)',
      effectiveDate: '2026-01-01',
      periodVersion: '2026',
    };
  }, [currentProjectId, effectiveProject?.location]);

  // Scope-based cost evaluation via CostPolicyEngine
  const scopeCost = useScopeBasedCost(
    selectedCalcId,
    inputs,
    priceContext,
    currentProjectId || 'default-project'
  );

  // PHASE 6A: Compute Weir forensic cost when active calculator is weir.body
  const weirCostResult = useMemo(() => {
    if (selectedCalcId !== 'weir.body') return null;
    const L = Number(inputs.weirLength) || 25;
    const H = Number(inputs.weirHeight) || 3.5;
    const Wc = Number(inputs.crestWidth) || 2.0;
    const Wb = Number(inputs.baseWidth) || 6.0;
    const weirInput: WeirCostInput = {
      weirLength: L,
      weirHeight: H,
      crestWidth: Wc,
      baseWidth: Wb,
      includeReinforcement: 1,
      includeFormwork: 1,
      includeJoint: 1,
      includeWaterstop: 1,
      rebarRatio: 85,
      projectLocation: priceContext.location || 'Kabupaten Probolinggo',
    };
    try {
      return WeirCostService.calculate(weirInput);
    } catch (e) {
      console.error('[Phase6A] WeirCostService error:', e);
      return null;
    }
  }, [selectedCalcId, inputs, priceContext.location]);

  // Compute live price breakdown (Tenaga Kerja, Bahan, Peralatan).
  // ATURAN F1b: harga HANYA dari sumber nyata — record MASTER_PRICE_ITEMS atau
  // estimasi yang dideklarasikan kalkulator itu sendiri (CALCULATOR_ESTIMATE).
  // Rantai tebakan kata-kunci, tarif tebak-peran, dan last-resort Rp50.000
  // DIHAPUS: tanpa sumber → harga null berlabel UNRESOLVED (bukan angka tebak).
  const priceBreakdown = useMemo(() => {
    // Master Repair Fase 7: resolusi harga komponen dipindah ke engine
    // (componentPriceResolution.ts). UI hanya mengonsumsi hasil terstruktur:
    // status + provenance + alasan. Urutan resolusi di engine:
    // USER_PROVIDED → OFFICIAL_AHSP_2026 (terverifikasi, satuan lolos) →
    // MARKET_REFERENCE (tautan registry terverifikasi + gerbang satuan) →
    // CALCULATOR_ESTIMATE → UNRESOLVED (null, berlabel — bukan Rp0).
    const projectProvince = effectiveProject?.province ?? null;
    // MASTER PRICING §12 + §14 need #2: QTO prices resolve under the
    // project's pricing mode (§10). OVERRIDE → project overrides win
    // per component; SNAPSHOT → the ACTIVE estimate version's
    // captured component-price map wins (captured at adoption
    // approval — §14; versions without a map fall through to live
    // master prices with the §6 fallthrough note in the
    // explanation). LIVE → current master. Absent mode reads as
    // SNAPSHOT (Decision D, §10 rule — never LIVE).
    const { mode: effectivePricingMode } = resolveEffectiveProjectPricingMode(
      effectiveProject?.pricingMode ?? null,
    );
    const pricingContext = buildProjectPricingContext({
      mode: effectivePricingMode,
      snapshotRef:
        effectivePricingMode === 'SNAPSHOT_PRICE' && effectiveProject
          ? buildSnapshotRefFromProject(effectiveProject, projectEstimateVersions)
          : null,
      overrideRef:
        effectivePricingMode === 'PROJECT_OVERRIDE' && effectiveProject
          ? buildOverrideRefForProject(effectiveProject.id)
          : null,
    });
    const toRow = (
      keyPrefix: string,
      name: string,
      r: ComponentPriceResult,
    ): QtoPriceRow => ({
      key: `${keyPrefix}_${name}`,
      uraian: name,
      volume: r.quantity,
      satuan: r.unit,
      hargaSatuan: r.unitPrice,
      jumlahHarga: r.subtotal,
      isOverridden: r.provenance === 'USER_PROVIDED' || r.provenance === 'PROJECT_OVERRIDE',
      priceSource:
        r.provenance === 'OFFICIAL_HSPK_REGIONAL'
          ? 'HSPK_REGIONAL'
          : r.provenance === 'OFFICIAL_AHSP_2026' || r.provenance === 'MARKET_REFERENCE' || r.provenance === 'PROJECT_SNAPSHOT'
            ? 'MASTER_DB'
            : r.provenance === 'USER_PROVIDED' || r.provenance === 'PROJECT_OVERRIDE'
              ? 'OVERRIDE'
              : r.provenance === 'CALCULATOR_ESTIMATE'
                ? 'CALCULATOR_ESTIMATE'
                : 'UNRESOLVED',
      resolutionStatus: r.status,
      provenance: r.provenance,
      resourceCode: r.resourceCode,
      sourceReference: r.sourceReference,
      resolutionExplanation: r.explanation,
      regionalPriceAssumption: r.regionalPriceAssumption ?? false,
      provenanceLabel: PROVENANCE_LABELS_ID[r.provenance],
      crossRegion: r.crossRegion ?? false,
      sourceRegion: r.sourceRegion ?? r.regionalSource?.provinceScope ?? null,
      crossRegionNote:
        r.crossRegion && r.sourceRegion && projectProvince
          ? crossRegionNoteId(r.sourceRegion, projectProvince)
          : undefined,
      priceConfidence: r.priceConfidence ?? null,
      regionalSource: r.regionalSource ?? null,
    });

    // 1. Tenaga Kerja
    const laborRows: QtoPriceRow[] = calculationResult.labor.map((l) =>
      toRow('labor', l.role, resolveComponentPrice({
        name: l.role,
        quantity: l.hoursOrDays,
        unit: l.unit || 'OH',
        kind: 'LABOR',
        resourceCode: l.resourceCode,
        declaredEstimate: l.rateEstimate,
        projectProvince,
        pricingContext,
      })),
    );
    const subtotalLabor = laborRows.reduce((acc, row) => acc + (row.jumlahHarga ?? 0), 0);

    // 2. Bahan
    const materialRows: QtoPriceRow[] = calculationResult.materials.map((m) =>
      toRow('mat', m.name, resolveComponentPrice({
        name: m.name,
        quantity: m.quantity,
        unit: m.unit,
        kind: 'MATERIAL',
        resourceCode: m.resourceCode,
        declaredEstimate: m.unitPriceEstimate,
        projectProvince,
        pricingContext,
      })),
    );
    const subtotalMaterials = materialRows.reduce((acc, row) => acc + (row.jumlahHarga ?? 0), 0);

    // 3. Peralatan — hanya alat yang benar-benar dideklarasikan kalkulator.
    const equipmentRows: QtoPriceRow[] = (calculationResult.equipment || []).map((eq) =>
      toRow('eq', eq.name, resolveComponentPrice({
        name: eq.name,
        quantity: eq.quantity,
        unit: eq.unit,
        kind: 'EQUIPMENT',
        resourceCode: eq.resourceCode,
        declaredEstimate: eq.unitPriceEstimate,
        projectProvince,
        pricingContext,
      })),
    );
    const subtotalEquipment = equipmentRows.reduce((acc, row) => acc + (row.jumlahHarga ?? 0), 0);

    const finalLaborRows = [...laborRows];
    const finalSubtotalLabor = subtotalLabor;
    // Total = jumlah baris yang BENAR-BENAR berharga saja. Fallback "borongan"
    // dari kata-kunci judul kalkulator DIHAPUS — total 0 di sini berarti
    // "belum ada harga", dan UI menampilkannya sebagai belum tersedia.
    const finalGrandTotal = subtotalLabor + subtotalMaterials + subtotalEquipment;

    type PricedRow = { hargaSatuan?: number | null; priceSource?: CostPriceSourceKind };
    const allDisplayedRows: PricedRow[] = [
      ...(finalLaborRows as PricedRow[]),
      ...(materialRows as PricedRow[]),
      ...(equipmentRows as PricedRow[]),
    ];
    const fabricatedRowCount = allDisplayedRows.filter((r) => r.priceSource === 'FABRICATED').length;
    const estimatedRowCount = allDisplayedRows.filter((r) => r.priceSource === 'CALCULATOR_ESTIMATE').length;
    const unresolvedRowCount = allDisplayedRows.filter((r) => r.hargaSatuan == null).length;
    const structuredRows = [...finalLaborRows, ...materialRows, ...equipmentRows];
    const officialRowCount = structuredRows.filter((r) => r.provenance === 'OFFICIAL_AHSP_2026').length;
    const hspkRegionalRowCount = structuredRows.filter((r) => r.provenance === 'OFFICIAL_HSPK_REGIONAL').length;
    const marketRowCount = structuredRows.filter((r) => r.provenance === 'MARKET_REFERENCE').length;
    const unitMismatchRowCount = structuredRows.filter((r) => r.resolutionStatus === 'UNIT_MISMATCH').length;
    const ambiguousRowCount = structuredRows.filter((r) => r.resolutionStatus === 'AMBIGUOUS_MAPPING').length;
    const priceStatus: CostPriceStatus =
      unresolvedRowCount > 0 ? 'INCOMPLETE'
        : estimatedRowCount > 0 ? 'REFERENCE_ESTIMATE'
          : 'RESOLVED';

    // D-54 (Batch G2, OD-03(a)): jumlah TAMPIL per baris di-apportion ke
    // grand total (largest-remainder) agar Σ baris yang ditampilkan di
    // tabel rincian persis sama dengan total yang ditampilkan di panel
    // harga (sebelumnya bisa meleset ±Rp1 karena tiap baris dibulatkan
    // sendiri). HANYA tampilan: grandTotal & jumlahHarga mentah TIDAK
    // berubah (sinkron RAB/QTO memakai nilai mentah). Guard: semua baris
    // berharga (tanpa UNRESOLVED — baris '—' tidak bisa dijumlah) dan
    // total memang jumlah baris-baris itu (guard numerik).
    const displayJumlahHarga = new Map<string, number>();
    if (unresolvedRowCount === 0 && structuredRows.length > 0) {
      const raws = structuredRows.map((r) => r.jumlahHarga ?? 0);
      if (isApportionableTotal(raws, finalGrandTotal)) {
        const apportioned = largestRemainderRound(raws, finalGrandTotal);
        structuredRows.forEach((r, i) => displayJumlahHarga.set(r.key, apportioned[i]));
      }
    }

    return {
      laborRows: finalLaborRows,
      subtotalLabor: finalSubtotalLabor,
      materialRows,
      subtotalMaterials,
      equipmentRows,
      subtotalEquipment,
      /** Semua baris komponen (untuk tabel rincian provenance di UI). */
      allRows: structuredRows,
      /** Jumlah tampil per baris (D-54) — key = row.key. Kosong bila guard gagal. */
      displayJumlahHarga,
      grandTotal: finalGrandTotal,
      priceStatus,
      fabricatedRowCount,
      estimatedRowCount,
      unresolvedRowCount,
      officialRowCount,
      hspkRegionalRowCount,
      marketRowCount,
      unitMismatchRowCount,
      ambiguousRowCount,
    };
  }, [calculationResult, activeSpec, selectedCalcId, effectiveProject?.province, effectiveProject?.pricingMode, effectiveProject?.id, projectEstimateVersions, overrideVersion]);

  // Empty State if No Project Available
  if (!effectiveProject) {
    return (
      <div
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: '20px',
          border: '1px solid #EEF1F6',
          padding: '48px 24px',
          textAlign: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
        }}
      >
        <div
          style={{
            width: '64px',
            height: '64px',
            borderRadius: '20px',
            background: 'var(--ez-pastel-sky)',
            border: '1px solid #C9DEF7',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px',
            color: 'var(--ez-color-primary)',
          }}
        >
          <Ruler size={32} />
        </div>
        <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--ez-color-text-primary)', marginBottom: '8px', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          Belum ada proyek aktif
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--ez-color-text-muted)', maxWidth: '460px', margin: '0 auto 24px', lineHeight: 1.6 }}>
          Volume Calculator EZRAB beroperasi secara terintegrasi dengan database proyek. Setiap hasil kalkulasi menghasilkan snapshot CalculationRun yang terhubung langsung ke QTO dan Spreadsheet RAB.
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
          {onCreateProject && (
            <button
              onClick={() => onCreateProject?.()}
              style={{
                height: '42px',
                padding: '0 20px',
                borderRadius: '10px',
                background: 'var(--ez-color-primary)',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
              }}
            >
              <FolderPlus size={16} />
              <span>Buat Proyek Baru</span>
            </button>
          )}
          <button
            onClick={() => onNavigateToTab?.('proyek')}
            style={{
              height: '42px',
              padding: '0 20px',
              borderRadius: '10px',
              background: 'var(--ez-color-surface)',
              color: 'var(--ez-color-primary)',
              fontSize: '13px',
              fontWeight: 600,
              border: '1px solid var(--ez-color-border-line)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <span>Pilih Proyek</span>
          </button>
        </div>
      </div>
    );
  }

  // Ilustrasi statis pekerjaan terpilih (bila ada di peta ilustrasi final).
  const activeIllustration = getCalculatorIllustration(selectedCalcId);

  // Nama kalkulator aktif — ditampilkan pada bar panel saat diminimize.
  const selectedCalcName =
    groupedCalculators.flatMap((g) => g.items).find((i) => i.id === selectedCalcId)?.name ?? '';

  /* ================= Navigasi bertingkat mockup Kalkulator Volume ================= */

  // Pack aplikasi yang dicakup tiap jenis mockup (pemetaan domain mockup →
  // pack CALCULATOR_CATEGORIES; dipakai untuk kartu kategori aplikasi pada
  // langkah Kategori — SETELAH kartu mockup).
  const MOCKUP_DOMAIN_PACKS: Record<string, string[]> = {
    bangunan: ['RESIDENTIAL'],
    jembatan: ['BRIDGE'],
    bendungan: ['DAM'],
    jalan: ['ROAD', 'DRAINAGE'],
    sni: ['LEGACY'],
  };

  // Langkah 1: 5 jenis mockup (verbatim) + jenis aplikasi yang belum
  // tercakup mockup (Irigasi, Sungai, Bendung, Embung, Bangunan Air).
  const stepDomains: StepDomain[] = useMemo(() => {
    const covered = new Set(Object.values(MOCKUP_DOMAIN_PACKS).flat());
    const mockup: StepDomain[] = VOLUME_MOCKUP_DOMAINS.map((domain) => ({ kind: 'mockup' as const, domain }));
    const extra: StepDomain[] = CIVIL_DOMAINS.filter((d) => d.packs.some((p) => !covered.has(p))).map(
      (domain) => ({ kind: 'app' as const, domain }),
    );
    return [...mockup, ...extra];
  }, []);

  const stepCatsForDomain = (sd: StepDomain): StepCat[] => {
    if (sd.kind === 'mockup') {
      const packs = MOCKUP_DOMAIN_PACKS[sd.domain.id] || [];
      const appCats: StepCat[] = CALCULATOR_CATEGORIES.filter((c) => packs.includes(c.pack)).map((cat) => ({
        kind: 'app' as const,
        cat,
      }));
      const mockupCats: StepCat[] = sd.domain.cats.map((cat) => ({ kind: 'mockup' as const, cat }));
      return [...mockupCats, ...appCats];
    }
    return CALCULATOR_CATEGORIES.filter((c) => sd.domain.packs.includes(c.pack)).map((cat) => ({
      kind: 'app' as const,
      cat,
    }));
  };

  const stepDomainCount = (sd: StepDomain): { cats: number; items: number } => {
    if (sd.kind === 'mockup') {
      return { cats: sd.domain.cats.length, items: mockupDomainItemCount(sd.domain) };
    }
    const cats = stepCatsForDomain(sd);
    return {
      cats: cats.length,
      items: cats.reduce((n, c) => n + (c.kind === 'app' ? c.cat.items.length : 0), 0),
    };
  };

  const stepCatCount = (sc: StepCat): { subs: number; items: number } => {
    if (sc.kind === 'mockup') return { subs: sc.cat.subs.length, items: mockupCatItemCount(sc.cat) };
    return { subs: 0, items: sc.cat.items.length };
  };

  const goDomains = () => {
    setStepDomain(null);
    setStepCat(null);
    setStepSub(null);
    setStepItem(null);
    setSimpleItem(null);
    setFromSearch(false);
    setSearchPathLabel(null);
    setStepView('domains');
  };

  const goCats = (sd: StepDomain) => {
    setStepDomain(sd);
    setStepCat(null);
    setStepSub(null);
    setStepItem(null);
    setSimpleItem(null);
    setFromSearch(false);
    setStepView('cats');
  };

  // Daftar hitungan satu kategori — sub mockup tampil sebagai pengelompok
  // di dalam daftar (bukan langkah sendiri).
  const goItemsForCat = (sc: StepCat) => {
    setStepCat(sc);
    setStepSub(null);
    setStepItem(null);
    setSimpleItem(null);
    setFromSearch(false);
    setStepView('items');
  };

  const openMockupItem = (
    item: MockupItem,
    ctx: { domain: MockupDomain; cat: MockupCat; sub: MockupSub },
    opts?: { fromSearch?: boolean },
  ) => {
    setStepDomain({ kind: 'mockup', domain: ctx.domain });
    setStepCat({ kind: 'mockup', cat: ctx.cat });
    setStepSub(ctx.sub);
    setStepItem(item);
    setFromSearch(!!opts?.fromSearch);
    setSearchPathLabel(null);
    if (item.calcId) {
      handleSelectCalculator(item.calcId);
      setStepView('calc');
    } else if (item.simple) {
      // Pulihkan isian tersimpan hitungan ini, atau default bila belum
      // pernah diisi (aturan 7).
      simpleOwnerRef.current = item.id;
      const saved = persistedSimpleRef.current[item.id];
      if (saved) {
        setSimpleValues(saved.values);
        setSimpleText(saved.text);
        setSimpleUnits(saved.units);
      } else {
        const initial: Record<string, number> = {};
        const initialText: Record<string, string> = {};
        const initialUnits: Record<string, string> = {};
        item.simple.fields.forEach((fld) => {
          initial[fld.key] = fld.defaultValue;
          initialText[fld.key] = String(fld.defaultValue);
          initialUnits[fld.key] = canonicalUnit(fld.unit);
        });
        setSimpleValues(initial);
        setSimpleText(initialText);
        setSimpleUnits(initialUnits);
      }
      setSimpleItem(item);
      setStepView('calc-simple');
    }
  };

  const openRegistryCalc = (calcId: string, opts?: { fromSearch?: boolean; catName?: string }) => {
    setFromSearch(!!opts?.fromSearch);
    setSearchPathLabel(opts?.catName ?? null);
    handleSelectCalculator(calcId);
    setStepView('calc');
  };

  const goSummary = () => {
    setSummaryReturnStep(stepView === 'calc' || stepView === 'calc-simple' ? stepView : null);
    setStepView('summary');
  };

  // Kembali satu tingkat — 3 tingkat (aturan 3): dari kalkulator kembali
  // ke daftar hitungan kategorinya, dari daftar ke kategori, dst.
  const backStep = () => {
    if (stepView === 'calc' || stepView === 'calc-simple') {
      if (fromSearch || !stepCat) {
        goDomains();
      } else {
        goItemsForCat(stepCat);
      }
    } else if (stepView === 'items') {
      if (stepDomain) goCats(stepDomain);
      else goDomains();
    } else if (stepView === 'summary') {
      if (summaryReturnStep) setStepView(summaryReturnStep);
      else goDomains();
    } else {
      goDomains();
    }
  };

  // Judul + subjudul appbar per langkah (verbatim mockup).
  const barTitle =
    stepView === 'domains'
      ? 'Kalkulator Volume'
      : stepView === 'cats'
        ? stepDomain
          ? stepDomain.kind === 'mockup'
            ? stepDomain.domain.name
            : stepDomain.domain.name
          : 'Kalkulator Volume'
        : stepView === 'items'
            ? stepSub
              ? stepSub.name
              : stepCat
                ? stepCat.kind === 'mockup'
                  ? stepCat.cat.name
                  : stepCat.cat.name
                : 'Kalkulator Volume'
            : stepView === 'calc'
              ? activeSpec.title
              : stepView === 'calc-simple'
                ? simpleItem?.name ?? 'Kalkulator Volume'
                : stepView === 'summary'
                  ? 'Hasil Hitungan'
                  : 'Kalkulator Volume';

  const calcPathLabel = (): string => {
    if (stepItem && stepDomain && stepDomain.kind === 'mockup' && stepCat && stepCat.kind === 'mockup') {
      return `${stepDomain.domain.name} · ${stepCat.cat.name}${stepSub ? ` · ${stepSub.name}` : ''}`;
    }
    if (stepCat && stepCat.kind === 'app') {
      return stepDomain ? `${stepDomain.kind === 'mockup' ? stepDomain.domain.name : stepDomain.domain.name} · ${stepCat.cat.name}` : stepCat.cat.name;
    }
    if (fromSearch) return searchPathLabel ?? 'Hasil pencarian';
    const cat = CALCULATOR_CATEGORIES.find((c) => c.items.some((it) => it.id === selectedCalcId));
    return cat ? cat.name : 'Kalkulator Volume';
  };

  const barSub =
    stepView === 'domains'
      ? 'Pilih jenis konstruksi dulu'
      : stepView === 'cats'
        ? 'Pilih kategori pekerjaan'
        : stepView === 'items'
            ? stepCat
              ? stepCat.kind === 'mockup'
                ? stepCat.cat.name
                : stepDomain
                  ? stepDomain.kind === 'mockup'
                    ? stepDomain.domain.name
                    : stepDomain.domain.name
                  : 'Kalkulator Volume'
              : 'Kalkulator Volume'
            : stepView === 'calc'
              ? calcPathLabel()
              : stepView === 'calc-simple'
                ? calcPathLabel()
                : stepView === 'summary'
                  ? `${savedSimple.length} item tersimpan sesi ini`
                  : 'Hitung volume pekerjaan per item';

  // Pencarian langkah 1: hitungan mockup (nama) + seluruh kalkulator
  // registry (pencarian lama: nama/id/kode/deskripsi/kategori/AHSP).
  // Hasil registry yang sudah terwakili hitungan mockup tidak diduplikasi.
  const mockupHits = useMemo(() => searchMockupItems(searchQuery), [searchQuery]);
  const registryHits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const covered = new Set(mockupHits.map((h) => h.item.calcId).filter((id): id is string => !!id));
    return groupedCalculators
      .flatMap((g) => g.items)
      .filter((it) => !covered.has(it.id));
  }, [searchQuery, groupedCalculators, mockupHits]);
  const isSearching = searchQuery.trim().length > 0;
  const searchHitCount = mockupHits.length + registryHits.length;

  // Hasil live kalkulator sederhana mockup.
  const simpleResult = useMemo(() => {
    if (!simpleItem?.simple) return { value: 0, detail: '' };
    const def = simpleItem.simple;
    const raw = def.calc(simpleValues);
    const value = Number.isFinite(raw) ? raw : 0;
    const detail = def.breakdown
      ? def.breakdown(simpleValues, formatMockupNumber)
      : `${def.fields.map((fld) => `${fld.label} ${formatMockupInput(simpleValues[fld.key] || 0)} ${fld.unit}`).join('  ×  ')}  =  ${formatMockupNumber(value)} ${simpleItem.unit}`;
    return { value, detail };
  }, [simpleItem, simpleValues]);

  const saveSimpleResult = () => {
    if (!simpleItem?.simple) return;
    const path =
      stepDomain && stepDomain.kind === 'mockup' && stepCat && stepCat.kind === 'mockup'
        ? `${stepDomain.domain.name} · ${stepCat.cat.name}${stepSub ? ` · ${stepSub.name}` : ''}`
        : '';
    setSavedSimple((prev) => [
      ...prev,
      { name: simpleItem.name, path, value: simpleResult.value, unit: simpleItem.unit, detail: simpleResult.detail },
    ]);
    showToast(`Tersimpan: ${simpleItem.name} — ${formatMockupNumber(simpleResult.value)} ${simpleItem.unit}`);
  };

  // Ganti satuan tampil satu field hitungan sederhana (aturan 8):
  // nilai dasar di `simpleValues` tidak berubah, hasil identik.
  const handleSimpleUnitChange = (key: string, nextUnit: string) => {
    const fld = simpleItem?.simple?.fields.find((x) => x.key === key);
    if (!fld) return;
    const base = simpleValues[key] ?? fld.defaultValue;
    setSimpleUnits((prev) => ({ ...prev, [key]: canonicalUnit(nextUnit) }));
    setSimpleText((prev) => ({ ...prev, [key]: formatDisplayValue(fromBaseValue(base, fld.unit, nextUnit)) }));
  };

  const copySimpleSummary = () => {
    if (savedSimple.length === 0) {
      showToast('Belum ada hasil untuk disalin', 'info');
      return;
    }
    const lines = ['Hasil Kalkulator Volume EZRAB', ''];
    savedSimple.forEach((s, i) => lines.push(`${i + 1}. ${s.name} — ${formatMockupNumber(s.value)} ${s.unit}  (${s.detail})`));
    const byUnit: Record<string, number> = {};
    savedSimple.forEach((s) => {
      byUnit[s.unit] = (byUnit[s.unit] || 0) + s.value;
    });
    lines.push('');
    Object.keys(byUnit).forEach((u) => lines.push(`Total ${u}: ${formatMockupNumber(byUnit[u])} ${u}`));
    const done = () => showToast('Ringkasan tersalin — siap ditempel ke RAB');
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(lines.join('\n')).then(done, done);
    } else {
      done();
    }
  };

  // Crumb: Jenis › Domain › Kategori › Hitungan (klik = naik tingkat).
  // Sub hanya konteks jalur (ditampilkan di subjudul), bukan tingkat.
  const crumbs: Array<{ label: string; onClick: (() => void) | null; current: boolean }> = [];
  crumbs.push({ label: 'Jenis', onClick: stepView === 'domains' ? null : goDomains, current: stepView === 'domains' });
  if (stepDomain && stepView !== 'domains') {
    const domainName = stepDomain.kind === 'mockup' ? stepDomain.domain.name : stepDomain.domain.name;
    crumbs.push({ label: domainName, onClick: stepView === 'cats' ? null : () => goCats(stepDomain as StepDomain), current: stepView === 'cats' });
  }
  if (stepCat && (stepView === 'items' || stepView === 'calc' || stepView === 'calc-simple')) {
    const catName = stepCat.kind === 'mockup' ? stepCat.cat.name : stepCat.cat.name;
    crumbs.push({
      label: catName,
      onClick: stepView === 'items' ? null : () => goItemsForCat(stepCat),
      current: stepView === 'items',
    });
  }
  if (fromSearch && !stepCat && (stepView === 'calc' || stepView === 'calc-simple')) {
    crumbs.push({ label: searchPathLabel ?? 'Hasil pencarian', onClick: goDomains, current: false });
  }
  if (stepItem && (stepView === 'calc' || stepView === 'calc-simple')) {
    crumbs.push({ label: stepItem.name, onClick: null, current: true });
  }
  if (stepView === 'calc' && !stepItem) {
    crumbs.push({ label: activeSpec.title, onClick: null, current: true });
  }
  if (stepView === 'summary') {
    crumbs.push({ label: 'Hasil', onClick: null, current: true });
  }

  // Navigasi Cepat (aturan 2 + 6): hitungan saudara se-kategori untuk chip
  // pindah 1 ketuk + tombol Sebelumnya/Berikutnya. Urutan = urutan katalog
  // (mockup: sub lalu item; aplikasi: urutan items kategori). Dibuka dari
  // pencarian/deep link tanpa konteks kategori, saudaranya diambil dari
  // kategori registry kalkulator aktif.
  type SiblingEntry = { key: string; name: string; open: () => void };
  const detailSiblings = (): { entries: SiblingEntry[]; activeIndex: number; catName: string } => {
    if (stepCat?.kind === 'mockup' && stepDomain?.kind === 'mockup') {
      const domain = stepDomain.domain;
      const cat = stepCat.cat;
      const entries: SiblingEntry[] = [];
      flattenMockupCatItems(cat).forEach(({ item, sub }) => {
        entries.push({
          key: `mockup-${item.id}`,
          name: item.name,
          open: () => openMockupItem(item, { domain, cat, sub }),
        });
      });
      return {
        entries,
        activeIndex: stepItem ? entries.findIndex((e) => e.key === `mockup-${stepItem.id}`) : -1,
        catName: cat.name,
      };
    }
    if (stepCat?.kind === 'app') {
      const entries: SiblingEntry[] = stepCat.cat.items.map((it) => ({
        key: `app-${it.id}`,
        name: it.name,
        open: () => openRegistryCalc(it.id),
      }));
      return {
        entries,
        activeIndex: entries.findIndex((e) => e.key === `app-${selectedCalcId}`),
        catName: stepCat.cat.name,
      };
    }
    const cat = CALCULATOR_CATEGORIES.find((c) => c.items.some((it) => it.id === selectedCalcId));
    if (!cat) return { entries: [], activeIndex: -1, catName: '' };
    const entries: SiblingEntry[] = cat.items.map((it) => ({
      key: `app-${it.id}`,
      name: it.name,
      open: () => openRegistryCalc(it.id),
    }));
    return {
      entries,
      activeIndex: entries.findIndex((e) => e.key === `app-${selectedCalcId}`),
      catName: cat.name,
    };
  };

  // Strip navigasi di atas kalkulator: chip saudara + Sebelumnya/Berikutnya.
  const renderDetailNav = () => {
    const { entries, activeIndex, catName } = detailSiblings();
    if (entries.length <= 1) return null;
    const nav = prevNextIndex(
      entries.map((e) => e.key),
      activeIndex >= 0 ? entries[activeIndex].key : null,
    );
    const prev = nav.prevId ? entries.find((e) => e.key === nav.prevId) : null;
    const next = nav.nextId ? entries.find((e) => e.key === nav.nextId) : null;
    return (
      <div
        style={{
          background: 'var(--ez-color-surface)',
          border: '1px solid #EEF1F6',
          borderRadius: '16px',
          padding: '12px 13px',
          marginBottom: '14px',
          boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '9px' }}>
          <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Hitungan lain{catName ? ` di ${catName}` : ''}
          </span>
          {activeIndex >= 0 && (
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)' }}>
              {activeIndex + 1} / {entries.length}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: '7px', overflowX: 'auto', paddingBottom: '2px' }}>
          {entries.map((e, i) => {
            const active = i === activeIndex;
            return (
              <button
                key={e.key}
                type="button"
                onClick={e.open}
                aria-current={active ? 'true' : undefined}
                style={{
                  flexShrink: 0,
                  border: active ? '1.5px solid #1D4ED8' : '1px solid #EEF1F6',
                  background: active ? '#E3EDFD' : 'var(--ez-color-surface)',
                  color: active ? '#1D4ED8' : 'var(--ez-color-text-primary)',
                  fontSize: '12.5px',
                  fontWeight: active ? 800 : 600,
                  padding: '7px 11px',
                  borderRadius: '999px',
                  cursor: 'pointer',
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                  whiteSpace: 'nowrap',
                }}
              >
                {e.name}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
          <button
            type="button"
            onClick={() => prev?.open()}
            disabled={!prev}
            style={{
              flex: 1,
              minHeight: '38px',
              borderRadius: '11px',
              border: '1px solid #EEF1F6',
              background: 'var(--ez-color-surface)',
              color: 'var(--ez-color-text-primary)',
              fontSize: '13px',
              fontWeight: 700,
              cursor: prev ? 'pointer' : 'not-allowed',
              opacity: prev ? 1 : 0.55,
              fontFamily: "'Plus Jakarta Sans', sans-serif",
            }}
          >
            ‹ Sebelumnya
          </button>
          <button
            type="button"
            onClick={() => next?.open()}
            disabled={!next}
            style={{
              flex: 1,
              minHeight: '38px',
              borderRadius: '11px',
              border: '1px solid #EEF1F6',
              background: 'var(--ez-color-surface)',
              color: 'var(--ez-color-text-primary)',
              fontSize: '13px',
              fontWeight: 700,
              cursor: next ? 'pointer' : 'not-allowed',
              opacity: next ? 1 : 0.55,
              fontFamily: "'Plus Jakarta Sans', sans-serif",
            }}
          >
            Berikutnya ›
          </button>
        </div>
      </div>
    );
  };

  // Navigasi Cepat (aturan 1): panel pohon Jenis › Kategori › Hitungan —
  // selalu terlihat di desktop (kolom kiri), laci geser di HP.
  const treeDomainKey = (sd: StepDomain): string =>
    sd.kind === 'mockup' ? `dom:mockup-${sd.domain.id}` : `dom:app-${sd.domain.id}`;
  const treeCatKey = (sc: StepCat): string =>
    sc.kind === 'mockup' ? `cat:mockup-${sc.cat.id}` : `cat:app-${sc.cat.id}`;
  const [treeExpanded, setTreeExpanded] = useState<Record<string, boolean>>({});
  const [treeDrawerOpen, setTreeDrawerOpen] = useState(false);
  const toggleTreeKey = (key: string) =>
    setTreeExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  // Ikuti navigasi utama: jalur aktif selalu terbuka di pohon.
  useEffect(() => {
    setTreeExpanded((prev) => {
      const next = { ...prev };
      if (stepDomain) next[treeDomainKey(stepDomain)] = true;
      if (stepCat) next[treeCatKey(stepCat)] = true;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepDomain, stepCat]);
  const isTreeDomainActive = (sd: StepDomain): boolean =>
    !!stepDomain && stepDomain.kind === sd.kind && stepDomain.domain.id === sd.domain.id;
  const isTreeCatActive = (sc: StepCat): boolean =>
    !!stepCat && stepCat.kind === sc.kind && stepCat.cat.id === sc.cat.id;

  const renderTreeContent = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
      <div
        style={{
          fontSize: '11px',
          fontWeight: 800,
          color: 'var(--ez-color-text-muted)',
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          padding: '2px 8px 8px',
          fontFamily: "'Plus Jakarta Sans', sans-serif",
        }}
      >
        Jenis Konstruksi
      </div>
      {stepDomains.map((sd) => {
        const dKey = treeDomainKey(sd);
        const dActive = isTreeDomainActive(sd);
        const dOpen = !!treeExpanded[dKey];
        const dCount = stepDomainCount(sd);
        return (
          <div key={dKey}>
            <button
              type="button"
              onClick={() => {
                toggleTreeKey(dKey);
                goCats(sd);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
                width: '100%',
                border: 0,
                background: dActive ? '#E3EDFD' : 'transparent',
                color: dActive ? '#1D4ED8' : 'var(--ez-color-text-primary)',
                fontSize: '13.5px',
                fontWeight: dActive ? 800 : 700,
                padding: '8px 9px',
                borderRadius: '10px',
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: "'Plus Jakarta Sans', sans-serif",
              }}
            >
              {dOpen ? <ChevronDown size={14} style={{ flexShrink: 0 }} /> : <ChevronRight size={14} style={{ flexShrink: 0 }} />}
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {sd.domain.name}
              </span>
              <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)', flexShrink: 0 }}>
                {dCount.items}
              </span>
            </button>
            {dOpen &&
              stepCatsForDomain(sd).map((sc) => {
                const cKey = treeCatKey(sc);
                const cActive = isTreeCatActive(sc);
                const cOpen = !!treeExpanded[cKey];
                const cCount = stepCatCount(sc);
                return (
                  <div key={cKey}>
                    <button
                      type="button"
                      onClick={() => {
                        toggleTreeKey(cKey);
                        goItemsForCat(sc);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                        width: '100%',
                        border: 0,
                        background: cActive ? '#E3EDFD' : 'transparent',
                        color: cActive ? '#1D4ED8' : 'var(--ez-color-text-primary)',
                        fontSize: '13px',
                        fontWeight: cActive ? 800 : 600,
                        padding: '7px 9px 7px 28px',
                        borderRadius: '10px',
                        cursor: 'pointer',
                        textAlign: 'left',
                        fontFamily: "'Plus Jakarta Sans', sans-serif",
                      }}
                    >
                      {cOpen ? <ChevronDown size={13} style={{ flexShrink: 0 }} /> : <ChevronRight size={13} style={{ flexShrink: 0 }} />}
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sc.cat.name}
                      </span>
                      <span style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)', flexShrink: 0 }}>
                        {cCount.items}
                      </span>
                    </button>
                    {cOpen &&
                      (sc.kind === 'mockup' ? (
                        sc.cat.subs.map((sub) => (
                          <div key={sub.id}>
                            <div
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                color: 'var(--ez-color-text-muted)',
                                padding: '7px 9px 3px 46px',
                                fontFamily: "'Plus Jakarta Sans', sans-serif",
                              }}
                            >
                              {sub.name}
                            </div>
                            {sub.items.map((it) => {
                              const active = stepItem?.id === it.id;
                              return (
                                <button
                                  key={it.id}
                                  type="button"
                                  onClick={() => {
                                    if (sd.kind === 'mockup') {
                                      openMockupItem(it, { domain: sd.domain, cat: sc.cat, sub });
                                    }
                                    setTreeDrawerOpen(false);
                                  }}
                                  style={{
                                    display: 'block',
                                    width: '100%',
                                    border: 0,
                                    background: active ? '#E3EDFD' : 'transparent',
                                    color: active ? '#1D4ED8' : 'var(--ez-color-text-primary)',
                                    fontSize: '12.5px',
                                    fontWeight: active ? 800 : 500,
                                    padding: '6px 9px 6px 46px',
                                    borderRadius: '9px',
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                                  }}
                                >
                                  {it.name}
                                </button>
                              );
                            })}
                          </div>
                        ))
                      ) : (
                        sc.cat.items.map((it) => {
                          const active = selectedCalcId === it.id;
                          return (
                            <button
                              key={it.id}
                              type="button"
                              onClick={() => {
                                openRegistryCalc(it.id);
                                setTreeDrawerOpen(false);
                              }}
                              style={{
                                display: 'block',
                                width: '100%',
                                border: 0,
                                background: active ? '#E3EDFD' : 'transparent',
                                color: active ? '#1D4ED8' : 'var(--ez-color-text-primary)',
                                fontSize: '12.5px',
                                fontWeight: active ? 800 : 500,
                                padding: '6px 9px 6px 46px',
                                borderRadius: '9px',
                                cursor: 'pointer',
                                textAlign: 'left',
                                fontFamily: "'Plus Jakarta Sans', sans-serif",
                              }}
                            >
                              {it.name}
                            </button>
                          );
                        })
                      ))}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );

  const searchInputRef = useRef<HTMLInputElement>(null);
  const pendingSearchFocusRef = useRef(false);
  // Fokus cepat pencarian (aturan 5): Ctrl+K / Cmd+K melompat ke kolom
  // cari — dari langkah mana pun (pindah dulu ke langkah Jenis bila perlu).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (stepView === 'domains') {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        } else {
          pendingSearchFocusRef.current = true;
          goDomains();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepView]);
  useEffect(() => {
    if (pendingSearchFocusRef.current && stepView === 'domains') {
      pendingSearchFocusRef.current = false;
      searchInputRef.current?.focus();
    }
  }, [stepView]);

  // Total ringkasan sesi per satuan (mockup: "Total volume (m³)" dst).
  const savedSimpleTotals = useMemo(() => {
    const byUnit: Record<string, number> = {};
    savedSimple.forEach((s) => {
      byUnit[s.unit] = (byUnit[s.unit] || 0) + s.value;
    });
    return byUnit;
  }, [savedSimple]);

  // Gaya kartu langkah mockup (token --ez-* + biru pekat #1D4ED8, aksen #2563EB).
  const stepStyles: Record<string, React.CSSProperties> = {
    secTitle: { fontSize: '17px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: '2px 2px 4px', letterSpacing: '-0.01em', fontFamily: "'Plus Jakarta Sans', sans-serif" },
    secSub: { fontSize: '13px', fontWeight: 500, color: 'var(--ez-color-text-muted)', margin: '0 2px 14px' },
    // Owner 2026-11-29: kartu & baris kalkulator volume TEKS-ONLY —
    // ilustrasi dihapus (dinilai kurang simple). Ilustrasi diagram di
    // DALAM kalkulator (Ilustrasi Pekerjaan + calc-simple) tetap ada.
    catCard: { border: '1px solid #EEF1F6', background: 'var(--ez-color-surface)', borderRadius: '16px', padding: 0, overflow: 'hidden', textAlign: 'left', width: '100%', display: 'flex', flexDirection: 'column', cursor: 'pointer', boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)' },
    meta: { padding: '11px 13px 13px', display: 'block' },
    cardTitle: { margin: 0, fontSize: '15px', fontWeight: 800, lineHeight: 1.25, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif" },
    cardDesc: { margin: '4px 0 0', fontSize: '12px', color: 'var(--ez-color-text-muted)', fontWeight: 500, lineHeight: 1.4 },
    countPill: { display: 'inline-block', marginTop: '8px', fontSize: '11px', fontWeight: 800, color: '#1D4ED8', background: '#E3EDFD', padding: '3px 8px', borderRadius: '999px' },
    itemRow: { display: 'flex', alignItems: 'center', gap: '13px', width: '100%', background: 'var(--ez-color-surface)', border: '1px solid #EEF1F6', borderRadius: '16px', padding: '10px 12px', textAlign: 'left', boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)', cursor: 'pointer' },
    unitBadge: { fontSize: '11px', fontWeight: 800, color: '#1D4ED8', background: '#E3EDFD', borderRadius: '7px', padding: '4px 7px', whiteSpace: 'nowrap' },
    subCard: { display: 'flex', alignItems: 'center', gap: '13px', width: '100%', background: 'var(--ez-color-surface)', border: '1px solid #EEF1F6', borderRadius: '16px', padding: '12px', textAlign: 'left', cursor: 'pointer', boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)' },
    emptyNote: { textAlign: 'center', color: 'var(--ez-color-text-muted)', fontSize: '13.5px', fontWeight: 500, padding: '26px 10px' },
  };

  // Baris hitungan langkah mockup (dipakai daftar hitungan + hasil pencarian).
  const renderStepItemRow = (opts: {
    key: string;
    name: string;
    sub: string;
    unit: string;
    onClick: () => void;
  }) => {
    return (
      <button key={opts.key} type="button" onClick={opts.onClick} style={stepStyles.itemRow}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', lineHeight: 1.3, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            {opts.name}
          </span>
          <span style={{ display: 'block', fontSize: '12px', color: 'var(--ez-color-text-muted)', fontWeight: 500, marginTop: '2px', lineHeight: 1.4 }}>
            {opts.sub}
          </span>
        </span>
        <span style={stepStyles.unitBadge}>{opts.unit}</span>
        <ChevronRight size={18} color="#63798E" style={{ flexShrink: 0 }} />
      </button>
    );
  };

  // Owner 2026-11-27: rincian harga komponen di kalkulator volume
  // disembunyikan dari tampilan (total harga tetap tampil). Ubah ke true
  // untuk menampilkan kembali — perhitungan, sinkronisasi RAB/QTO, dan
  // peringatan komponen belum berharga tidak berubah, hanya render yang
  // disembunyikan.
  const SHOW_COMPONENT_PRICE_BREAKDOWN = false;

  return (
    <div
      // Audit Area A (2026-12-02): jangkar tutorial QTO — langkah
      // "Pilih Jenis Perhitungan"/"Isi Dimensi" menarget qto-calc yang
      // sebelumnya tidak ada sehingga langkah dilewati diam-diam.
      data-tutorial="qto-calc"
      onPaste={handlePasteExcelData}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '22px',
        maxWidth: isFullscreen ? 'none' : '1440px',
        margin: isFullscreen ? 0 : '0 auto',
        width: '100%',
        color: 'var(--ez-color-text-primary)',
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
        position: isFullscreen ? 'fixed' : 'relative',
        top: isFullscreen ? 0 : 'auto',
        left: isFullscreen ? 0 : 'auto',
        right: isFullscreen ? 0 : 'auto',
        bottom: isFullscreen ? 0 : 'auto',
        zIndex: isFullscreen ? 9999 : 'auto',
        background: isFullscreen ? 'var(--ez-color-background)' : 'transparent',
        padding: isFullscreen ? '20px' : 0,
        overflowY: isFullscreen ? 'auto' : 'visible',
      }}
    >
      {/* Toast Notification */}
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            background: toastMsg.type === 'success' ? '#0F172A' : toastMsg.type === 'warning' ? '#B45309' : '#1E293B',
            color: '#FFFFFF',
            padding: '14px 22px',
            borderRadius: 'var(--ez-radius-control)',
            fontSize: '13px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
            zIndex: 100000,
            border: '1px solid rgba(255,255,255,0.15)',
          }}
        >
          {toastMsg.type === 'success' ? (
            <Check size={18} color="#4ADE80" />
          ) : (
            <AlertCircle size={18} color="#FBBF24" />
          )}
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Reset Confirmation Modal */}
      {showResetConfirm && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(15,23,42,0.6)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100000,
          }}
        >
          <div
            style={{
              background: 'var(--ez-color-surface)',
              borderRadius: '20px',
              padding: '24px',
              maxWidth: '420px',
              width: '90%',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
              border: '1px solid #EEF1F6',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
              <div style={{ width: '40px', height: '40px', borderRadius: 'var(--ez-radius-control)', background: 'var(--ez-hue-rose-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#EF4444' }}>
                <RefreshCw size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  Reset Parameter Kalkulator?
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '2px 0 0' }}>
                  Perubahan belum disimpan. Seluruh nilai input akan dikembalikan ke nilai default.
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
              <button
                onClick={() => setShowResetConfirm(false)}
                style={{
                  height: '36px',
                  padding: '0 16px',
                  borderRadius: '8px',
                  background: 'var(--ez-color-surface-tertiary)',
                  border: '1px solid var(--ez-hue-slate-border)',
                  color: 'var(--ez-color-text-slate)',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Batal
              </button>
              <button
                onClick={performReset}
                style={{
                  height: '36px',
                  padding: '0 16px',
                  borderRadius: '8px',
                  background: '#EF4444',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Reset Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Navigasi bertingkat mockup Kalkulator Volume (ACC owner 2026-11-26):
          Jenis Konstruksi › Kategori › Sub Kategori › Kalkulator.
          Menggantikan header workstation + bar akses cepat + daftar pohon
          lama. Workbench, ilustrasi, dan tabel QTO di bawah TIDAK berubah. */}
      <div
        style={{
          maxWidth: '1180px',
          margin: '0 auto',
          width: '100%',
          background: 'var(--ez-color-surface)',
          borderRadius: '24px',
          border: '1px solid #EEF1F6',
          boxShadow: '0 10px 30px rgba(23, 63, 110, 0.13)',
          overflow: 'hidden',
        }}
      >
        {/* Appbar mockup: kembali + judul + tombol Hasil */}
        <header
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 20,
            background: 'var(--ez-color-surface)',
            padding: '14px 16px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          {!isWidePc && (
            <button
              type="button"
              onClick={() => setTreeDrawerOpen(true)}
              aria-label="Buka navigasi kalkulator"
              style={{
                width: '40px',
                height: '40px',
                flex: '0 0 40px',
                borderRadius: '12px',
                border: '1px solid #EEF1F6',
                background: 'var(--ez-color-surface)',
                color: 'var(--ez-color-text-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <List size={20} />
            </button>
          )}
          {stepView !== 'domains' && (
            <button
              type="button"
              onClick={backStep}
              aria-label="Kembali"
              style={{
                width: '40px',
                height: '40px',
                flex: '0 0 40px',
                borderRadius: '12px',
                border: '1px solid #EEF1F6',
                background: 'var(--ez-color-surface)',
                color: 'var(--ez-color-text-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1
              style={{
                fontSize: '19px',
                fontWeight: 800,
                margin: 0,
                letterSpacing: '-0.01em',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                color: 'var(--ez-color-text-primary)',
              }}
            >
              {barTitle}
            </h1>
            <p
              style={{
                fontSize: '12.5px',
                color: 'var(--ez-color-text-muted)',
                margin: '2px 0 0',
                fontWeight: 500,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {barSub}
            </p>
          </div>
          <button
            type="button"
            onClick={goSummary}
            style={{
              minHeight: '40px',
              padding: '0 13px',
              borderRadius: '12px',
              border: '1px solid #EEF1F6',
              background: 'var(--ez-color-surface)',
              color: '#173F6E',
              fontWeight: 700,
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
              cursor: 'pointer',
            }}
          >
            <List size={17} />
            <span>Hasil</span>
            <span
              style={{
                background: '#1D4ED8',
                color: '#FFFFFF',
                minWidth: '20px',
                height: '20px',
                borderRadius: '999px',
                fontSize: '11.5px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 5px',
              }}
            >
              {savedSimple.length}
            </span>
          </button>
        </header>

        {/* Breadcrumb alur */}
        <nav
          aria-label="Alur kalkulator"
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '2px',
            padding: '2px 16px 12px',
            fontSize: '12.5px',
            fontWeight: 600,
            color: 'var(--ez-color-text-muted)',
          }}
        >
          {crumbs.map((c, i) => (
            <React.Fragment key={`${c.label}-${i}`}>
              {i > 0 && <span style={{ opacity: 0.6, padding: '0 3px' }}>›</span>}
              {c.onClick ? (
                <button
                  type="button"
                  onClick={c.onClick}
                  style={{
                    border: 0,
                    background: 'none',
                    padding: '4px 2px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: 'var(--ez-color-text-muted)',
                    cursor: 'pointer',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  {c.label}
                </button>
              ) : (
                <span style={{ padding: '4px 2px', color: c.current ? '#1D4ED8' : 'var(--ez-color-text-muted)' }}>{c.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>

        <main style={{ flex: 1, padding: '2px 16px 30px', display: 'flex', gap: '16px', alignItems: 'flex-start' }}>
          {isWidePc && (
            <aside
              aria-label="Navigasi kalkulator"
              style={{
                flex: '0 0 272px',
                width: '272px',
                position: 'sticky',
                top: '12px',
                maxHeight: 'calc(100vh - 24px)',
                overflowY: 'auto',
                background: 'var(--ez-color-surface)',
                border: '1px solid #EEF1F6',
                borderRadius: '16px',
                padding: '12px 8px',
                boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)',
              }}
            >
              {renderTreeContent()}
            </aside>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
          {/* LANGKAH 1 : menu jenis konstruksi + pencarian */}
          {stepView === 'domains' && (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '9px',
                  background: 'var(--ez-color-surface)',
                  border: '1px solid #EEF1F6',
                  borderRadius: '14px',
                  padding: '0 14px',
                  marginBottom: '16px',
                  boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)',
                }}
              >
                <Search size={18} color="#63798E" style={{ flexShrink: 0 }} />
                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  type="search"
                  placeholder="Cari hitungan… mis. abutment, spillway, kolom, culvert"
                  autoComplete="off"
                  style={{
                    flex: 1,
                    border: 0,
                    outline: 0,
                    background: 'transparent',
                    minHeight: '48px',
                    fontSize: '15px',
                    color: 'var(--ez-color-text-primary)',
                    fontWeight: 500,
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                />
                <kbd
                  style={{
                    flexShrink: 0,
                    fontSize: '11px',
                    fontWeight: 700,
                    color: 'var(--ez-color-text-muted)',
                    background: 'var(--ez-color-surface-secondary)',
                    border: '1px solid #EEF1F6',
                    borderRadius: '6px',
                    padding: '3px 7px',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  Ctrl K
                </kbd>
              </div>
              {!isSearching ? (
                <>
                  <h2 style={stepStyles.secTitle}>Pilih Jenis Konstruksi</h2>
                  <p style={stepStyles.secSub}>EZRAB punya banyak jenis — ketuk satu untuk melihat kategori hitungannya.</p>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    {stepDomains.map((sd) => {
                      const count = stepDomainCount(sd);
                      return (
                        <button
                          key={sd.kind === 'mockup' ? `mockup-${sd.domain.id}` : `app-${sd.domain.id}`}
                          type="button"
                          onClick={() => goCats(sd)}
                          style={stepStyles.catCard}
                        >
                          <span style={stepStyles.meta}>
                            <h3 style={stepStyles.cardTitle}>{sd.domain.name}</h3>
                            <p style={stepStyles.cardDesc}>{sd.kind === 'mockup' ? sd.domain.desc : sd.domain.subtitle}</p>
                            <span style={stepStyles.countPill}>
                              {count.cats} kategori · {count.items} hitungan
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <h2 style={stepStyles.secTitle}>{searchHitCount > 0 ? `Hasil Pencarian — ${searchHitCount} hitungan` : 'Hasil Pencarian'}</h2>
                  <p style={stepStyles.secSub}>Ketuk untuk langsung membuka kalkulatornya.</p>
                  {searchHitCount === 0 ? (
                    <p style={stepStyles.emptyNote}>
                      Tidak ada hitungan yang cocok dengan “{searchQuery.trim()}”. Coba kata lain, mis. abutment atau culvert.
                    </p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {mockupHits.map((h) =>
                        renderStepItemRow({
                          key: `mockup-${h.item.id}`,
                          name: h.item.name,
                          sub: `${h.domain.name} · ${h.cat.name} · ${h.sub.name}`,
                          unit: h.item.unit,
                          onClick: () => openMockupItem(h.item, { domain: h.domain, cat: h.cat, sub: h.sub }, { fromSearch: true }),
                        }),
                      )}
                      {registryHits.map((it) =>
                        renderStepItemRow({
                          key: `reg-${it.id}`,
                          name: it.name,
                          sub: it.categoryName || '',
                          unit: it.primaryUnit || 'm³',
                          onClick: () => openRegistryCalc(it.id, { fromSearch: true, catName: it.categoryName }),
                        }),
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* LANGKAH 2 : menu kategori di dalam jenis */}
          {stepView === 'cats' && stepDomain && (
            <>
              <h2 style={stepStyles.secTitle}>Pilih Kategori</h2>
              <p style={stepStyles.secSub}>
                {stepDomain.domain.name} — {stepCatsForDomain(stepDomain).length} kategori, {stepDomainCount(stepDomain).items} hitungan.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                {stepCatsForDomain(stepDomain).map((sc) => {
                  const key = sc.kind === 'mockup' ? `mockup-${sc.cat.id}` : `app-${sc.cat.id}`;
                  const desc = sc.kind === 'mockup' ? sc.cat.desc : null;
                  const count = stepCatCount(sc);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => goItemsForCat(sc)}
                      style={stepStyles.catCard}
                    >
                      <span style={stepStyles.meta}>
                        <h3 style={stepStyles.cardTitle}>{sc.cat.name}</h3>
                        {desc ? <p style={stepStyles.cardDesc}>{desc}</p> : null}
                        <span style={stepStyles.countPill}>
                          {sc.kind === 'mockup' ? `${count.subs} sub · ${count.items} hitungan` : `${count.items} hitungan`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* LANGKAH 3 : daftar hitungan — sub mockup tampil sebagai
              pengelompok di dalam daftar (bukan langkah sendiri). */}
          {stepView === 'items' && stepCat && (
            <>
              <h2 style={stepStyles.secTitle}>Pilih Hitungan</h2>
              <p style={stepStyles.secSub}>
                {stepCat.cat.name} — ketuk satu hitungan untuk membuka kalkulatornya.
              </p>
              {stepCat.kind === 'mockup' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                  {stepCat.cat.subs.map((sub) => (
                    <div key={sub.id}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', margin: '2px 2px 8px' }}>
                        <h3 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                          {sub.name}
                        </h3>
                        <span style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', fontWeight: 500 }}>
                          {sub.items.length} hitungan
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {sub.items.map((it) =>
                          renderStepItemRow({
                            key: it.id,
                            name: it.name,
                            sub: it.fields.map((fld) => fld.label).join(' × '),
                            unit: it.unit,
                            onClick: () => {
                              if (stepDomain && stepDomain.kind === 'mockup') {
                                openMockupItem(it, { domain: stepDomain.domain, cat: stepCat.cat, sub });
                              }
                            },
                          }),
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {stepCat.cat.items.map((it) => {
                    const spec = getCalculatorById(it.id);
                    return renderStepItemRow({
                      key: it.id,
                      name: it.name,
                      sub: it.shortDesc || it.inputPreview || '',
                      unit: spec?.primaryUnit || 'm³',
                      onClick: () => openRegistryCalc(it.id),
                    });
                  })}
                </div>
              )}
            </>
          )}

          {/* Kalkulator sederhana mockup (9 hitungan tanpa padanan registry) */}
          {stepView === 'calc-simple' && simpleItem?.simple && (
            <>
              {renderDetailNav()}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                alignItems: 'stretch',
                maxWidth: '980px',
              }}
            >
              <div>
                <div
                  style={{
                    borderRadius: '20px',
                    overflow: 'hidden',
                    border: '1px solid #EEF1F6',
                    background: 'linear-gradient(160deg, #E9EFF7 0%, #F8FAFC 70%)',
                    boxShadow: '0 2px 10px rgba(23, 63, 110, 0.08)',
                  }}
                >
                  {(() => {
                    const ill = getCalculatorIllustration(simpleItem.illusCalcId);
                    return ill ? <img src={ill.src} alt={ill.title} title={ill.title} style={{ width: '100%', height: 'auto', display: 'block' }} /> : null;
                  })()}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', margin: '14px 2px 4px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-text-muted)', marginRight: '2px' }}>Rumus:</span>
                  {simpleItem.simple.formulaKeys.map((k, i) => {
                    const fld = simpleItem.simple!.fields.find((x) => x.key === k);
                    const label = (simpleItem.simple!.formulaText && simpleItem.simple!.formulaText[k]) || (fld ? fld.label : k);
                    if (!label) return null;
                    const colors = fld ? FIELD_CLS_COLOR[fld.cls] : FIELD_CLS_COLOR['c-x'];
                    return (
                      <React.Fragment key={k}>
                        {i > 0 && <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--ez-color-text-muted)' }}>×</span>}
                        <span style={{ fontSize: '12.5px', fontWeight: 800, padding: '5px 10px', borderRadius: '999px', color: colors.bg, background: colors.fg }}>{label}</span>
                      </React.Fragment>
                    );
                  })}
                  {simpleItem.simple.formulaNote ? (
                    <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-text-muted)', marginRight: '2px', width: '100%', marginTop: '2px' }}>
                      {simpleItem.simple.formulaNote}
                    </span>
                  ) : null}
                </div>
              </div>
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '11px', marginTop: '12px' }}>
                  {simpleItem.simple.fields.map((fld, i) => {
                    const full = fld.full || (simpleItem.simple!.fields.length % 2 === 1 && i === simpleItem.simple!.fields.length - 1);
                    const colors = FIELD_CLS_COLOR[fld.cls];
                    const simpleDisplayUnit = simpleUnits[fld.key] ?? canonicalUnit(fld.unit);
                    const simpleUnitOpts = unitOptionsFor(fld.unit);
                    return (
                      <div
                        key={fld.key}
                        style={{
                          background: 'var(--ez-color-surface)',
                          border: '1px solid #EEF1F6',
                          borderRadius: '15px',
                          padding: '11px 13px 12px',
                          ...(full ? { gridColumn: '1 / -1' } : {}),
                        }}
                      >
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '7px',
                            fontSize: '13px',
                            fontWeight: 700,
                            color: 'var(--ez-color-text-primary)',
                            fontFamily: "'Plus Jakarta Sans', sans-serif",
                          }}
                        >
                          <span style={{ width: '9px', height: '9px', borderRadius: '3px', flex: '0 0 9px', background: colors.bg }} />
                          {fld.label}
                        </label>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginTop: '5px' }}>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={simpleText[fld.key] ?? formatDisplayValue(fromBaseValue(simpleValues[fld.key] ?? fld.defaultValue, fld.unit, simpleDisplayUnit))}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setSimpleText((prev) => ({ ...prev, [fld.key]: raw }));
                              const n = parseFloat(raw);
                              setSimpleValues((prev) => ({ ...prev, [fld.key]: Number.isFinite(n) ? toBaseValue(n, fld.unit, simpleDisplayUnit) : 0 }));
                            }}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              border: 0,
                              outline: 0,
                              background: 'transparent',
                              fontSize: '17px',
                              fontWeight: 700,
                              color: 'var(--ez-color-text-primary)',
                              fontFamily: "'Plus Jakarta Sans', monospace",
                              padding: 0,
                            }}
                          />
                          {simpleUnitOpts.length > 1 ? (
                            <select
                              value={simpleDisplayUnit}
                              onChange={(e) => handleSimpleUnitChange(fld.key, e.target.value)}
                              aria-label={`Satuan ${fld.label}`}
                              style={{
                                fontSize: '12.5px',
                                fontWeight: 700,
                                color: 'var(--ez-color-text-muted)',
                                background: 'transparent',
                                border: '1px solid #EEF1F6',
                                borderRadius: '7px',
                                padding: '3px 4px',
                                fontFamily: "'Plus Jakarta Sans', sans-serif",
                                cursor: 'pointer',
                                flexShrink: 0,
                              }}
                            >
                              {simpleUnitOpts.map((o) => (
                                <option key={o.unit} value={o.unit}>{o.unit}</option>
                              ))}
                            </select>
                          ) : (
                            <span style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)' }}>{fld.unit}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div style={{ marginTop: '16px', borderRadius: '18px', padding: '16px', background: '#173F6E', color: '#EAF2FF' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, letterSpacing: '0.04em', opacity: 0.85 }}>{simpleItem.simple.resLabel}</div>
                  <div style={{ fontSize: '31px', fontWeight: 800, marginTop: '3px', letterSpacing: '-0.01em' }}>
                    {formatMockupNumber(simpleResult.value)} <small style={{ fontSize: '16px' }}>{simpleItem.unit}</small>
                  </div>
                  <div style={{ fontSize: '12.5px', fontWeight: 500, opacity: 0.85, marginTop: '5px', lineHeight: 1.5, wordBreak: 'break-word' }}>{simpleResult.detail}</div>
                </div>
                <button
                  type="button"
                  onClick={saveSimpleResult}
                  style={{
                    width: '100%',
                    marginTop: '12px',
                    minHeight: '50px',
                    border: 0,
                    borderRadius: '14px',
                    background: '#EA580C',
                    color: '#FFFFFF',
                    fontSize: '15px',
                    fontWeight: 800,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    cursor: 'pointer',
                    boxShadow: '0 4px 14px rgba(234, 88, 12, 0.35)',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  <Plus size={18} />
                  Simpan Hasil Hitungan
                </button>
              </div>
            </div>
            </>
          )}

          {/* Ringkasan hasil tersimpan sesi ini */}
          {stepView === 'summary' && (
            <>
              <h2 style={stepStyles.secTitle}>Hasil Hitungan Tersimpan</h2>
              <p style={stepStyles.secSub}>Hasil yang kamu simpan dari kalkulator, sesi ini.</p>
              {savedSimple.length === 0 ? (
                <p style={stepStyles.emptyNote}>
                  Belum ada hasil tersimpan.
                  <br />
                  Hitung satu item dulu, lalu ketuk “Simpan Hasil Hitungan”.
                </p>
              ) : (
                <>
                  <div>
                    {savedSimple.map((s, i) => (
                      <div
                        key={`${s.name}-${i}`}
                        style={{
                          display: 'flex',
                          gap: '11px',
                          alignItems: 'flex-start',
                          background: 'var(--ez-color-surface)',
                          border: '1px solid #EEF1F6',
                          borderRadius: '15px',
                          padding: '13px 14px',
                          marginBottom: '10px',
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                            {s.name}
                          </h3>
                          <p style={{ margin: '3px 0 0', fontSize: '12px', color: 'var(--ez-color-text-muted)', fontWeight: 500, lineHeight: 1.5 }}>
                            {s.path}
                            <br />
                            {s.detail}
                          </p>
                        </div>
                        <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', whiteSpace: 'nowrap' }}>
                          {formatMockupNumber(s.value)} {s.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSavedSimple((prev) => prev.filter((_, idx) => idx !== i))}
                          aria-label={`Hapus ${s.name}`}
                          style={{
                            border: 0,
                            background: 'none',
                            color: 'var(--ez-color-text-muted)',
                            cursor: 'pointer',
                            padding: '2px',
                            flexShrink: 0,
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  {Object.entries(savedSimpleTotals).map(([u, total]) => (
                    <div
                      key={u}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: '#E3EDFD',
                        borderRadius: '14px',
                        padding: '13px 15px',
                        margin: '4px 0 12px',
                        fontWeight: 800,
                        fontSize: '14px',
                        color: '#173F6E',
                      }}
                    >
                      <span>Total volume ({u})</span>
                      <span>
                        {formatMockupNumber(total)} {u}
                      </span>
                    </div>
                  ))}
                </>
              )}
              <button
                type="button"
                onClick={copySimpleSummary}
                style={{
                  width: '100%',
                  minHeight: '48px',
                  borderRadius: '13px',
                  border: '1.5px solid #1D4ED8',
                  background: 'transparent',
                  color: '#1D4ED8',
                  fontSize: '14.5px',
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  cursor: 'pointer',
                  fontFamily: "'Plus Jakarta Sans', sans-serif",
                }}
              >
                <Copy size={16} />
                Salin Ringkasan
              </button>
            </>
          )}

          {/* Workbench kalkulator registry (mesin hitung penuh — tidak berubah) */}
          {stepView === 'calc' && (
            <>
              {renderDetailNav()}
          {/* Ilustrasi Pekerjaan — lebar penuh: di bawah daftar kalkulator,
              di atas workbench (konsep final acc owner 2026-10-30). */}
            {/* Ilustrasi Pekerjaan — gambar render-style sebagai satu-satunya
                visual kalkulator (diagram CAD sudah diganti ilustrasi). */}
            {activeIllustration && (
              <div
                className="ezrab-illus-card"
                style={{
                  background: 'var(--ez-color-surface)',
                  border: '1px solid #EEF1F6',
                  borderRadius: '20px',
                  padding: '14px',
                  boxShadow: '0 4px 20px rgba(38, 54, 75, 0.045)',
                  minWidth: 0,
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em', fontFamily: "'Plus Jakarta Sans', sans-serif", marginBottom: '10px' }}>
                  Ilustrasi Pekerjaan
                </div>
                <figure
                  style={{
                    margin: 0,
                    border: '1px solid #EEF1F6',
                    borderRadius: '12px',
                    overflow: 'hidden',
                    background: 'var(--ez-color-surface)',
                  }}
                >
                  <img
                    className="ezrab-illus-img"
                    src={activeIllustration.src}
                    alt={activeIllustration.title}
                    title={activeIllustration.title}
                    loading="eager"
                    style={{ width: '100%', height: 'auto', display: 'block' }}
                  />
                </figure>
              </div>
            )}

        {/* =========================================================================
            WORKBENCH KALKULATOR AKTIF (MESIN HITUNG PENUH)
           ========================================================================= */}
        <div
          id="active-calculator-workbench"
          style={{
            background: 'var(--ez-color-surface)',
            borderRadius: 'var(--ez-radius-card)',
            border: '1px solid #EEF1F6',
            padding: '20px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            boxShadow: '0 4px 20px rgba(38, 54, 75, 0.045)',
          }}
        >
          {/* Workbench Header */}
          <div
            style={{
              borderBottom: '1px solid var(--ez-color-surface-tertiary)',
              paddingBottom: '14px',
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                <span style={{ fontSize: '10.5px', fontWeight: 800, background: '#0F172A', color: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', fontFamily: 'monospace' }}>
                  {(activeSpec as any)?.code || selectedCalcId}
                </span>
                <span style={{ fontSize: '11px', background: 'var(--ez-hue-blue-bg)', color: 'var(--ez-color-primary-hover)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', fontWeight: 700, border: '1px solid var(--ez-hue-blue-bg-deep)' }}>
                  {activeSpec.category}
                </span>
                <span style={{ fontSize: '10.5px', color: 'var(--ez-hue-green-text)', background: 'var(--ez-hue-green-bg-deep)', padding: '2px 8px', borderRadius: 'var(--ez-radius-pill)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <ShieldCheck size={12} /> SNI-STANDARDIZED
                </span>
              </div>

              <h2 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                {activeSpec.title}
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--ez-color-text-muted)', margin: '4px 0 0', lineHeight: 1.4 }}>
                {activeSpec.description}
              </p>
            </div>

            {/* Top Workbench Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                onClick={(e) => toggleFavorite(selectedCalcId, e)}
                style={{
                  height: '32px',
                  padding: '0 10px',
                  borderRadius: '6px',
                  background: favoriteIds.includes(selectedCalcId) ? 'var(--ez-hue-amber-bg-deep)' : 'var(--ez-color-surface)',
                  border: favoriteIds.includes(selectedCalcId) ? '1px solid #F59E0B' : '1px solid var(--ez-hue-slate-border)',
                  color: favoriteIds.includes(selectedCalcId) ? 'var(--ez-hue-amber-text)' : 'var(--ez-color-text-slate)',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Star size={12} fill={favoriteIds.includes(selectedCalcId) ? '#F59E0B' : 'none'} color={favoriteIds.includes(selectedCalcId) ? '#F59E0B' : '#64748B'} />
                <span>{favoriteIds.includes(selectedCalcId) ? 'Favorit' : 'Bintang'}</span>
              </button>

              <button
                onClick={handleResetClick}
                style={{
                  height: '32px',
                  padding: '0 10px',
                  borderRadius: '6px',
                  background: 'var(--ez-color-surface)',
                  border: '1px solid var(--ez-hue-slate-border)',
                  color: 'var(--ez-color-text-slate)',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Reset parameter"
                aria-label="Reset parameter kalkulator aktif"
              >
                <RefreshCw size={12} />
                <span>Reset</span>
              </button>

              {/* Tombol "?" — formula & langkah perhitungan tersembunyi
                  di balik tombol ini (konsep final acc owner 2026-10-30). */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setShowFormulaSteps((prev) => !prev)}
                  aria-expanded={showFormulaSteps}
                  aria-label="Lihat formula dan langkah perhitungan"
                  title="Formula & Langkah Perhitungan"
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    background: showFormulaSteps ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-primary)',
                    border: 'none',
                    color: '#FFFFFF',
                    fontSize: '16px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 2px 8px rgba(37, 99, 235, 0.35)',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                  }}
                >
                  ?
                </button>
                {showFormulaSteps && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 10px)',
                      right: 0,
                      width: 'min(580px, 92vw)',
                      maxHeight: '62vh',
                      overflowY: 'auto',
                      background: 'var(--ez-color-surface)',
                      border: '1px solid #EEF1F6',
                      borderRadius: '16px',
                      padding: '14px',
                      boxShadow: '0 16px 44px rgba(15, 23, 42, 0.20)',
                      zIndex: 70,
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                      <Calculator size={14} color="var(--ez-hue-blue-text)" />
                      <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                        Formula &amp; Langkah Perhitungan
                      </span>
                    </div>
                    <p style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', margin: '0 0 10px', lineHeight: 1.4 }}>
                      Hasil audit engine untuk kalkulator terpilih.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {resultBlocked ? (
                        <div style={{ fontSize: '12px', color: '#94A3B8', fontStyle: 'italic' }}>
                          {hasIncompleteParams
                            ? 'Lengkapi parameter untuk melihat langkah perhitungan.'
                            : `Parameter di luar rentang nilai spek: ${outOfRangeParams.map((p) => p.label).join(', ')}. Sesuaikan nilai agar hasil dapat dihitung.`}
                        </div>
                      ) : calculationResult.formulaSteps.length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#94A3B8', fontStyle: 'italic' }}>
                          Belum ada langkah formula untuk kalkulator ini.
                        </div>
                      ) : (
                        calculationResult.formulaSteps.map((step) => (
                          <div
                            key={step.stepNumber}
                            style={{
                              background: 'var(--ez-color-surface-secondary)',
                              borderRadius: '10px',
                              padding: '8px 10px',
                              border: '1px solid #EEF1F6',
                              fontSize: '11.5px',
                              minWidth: 0,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontWeight: 700, color: 'var(--ez-color-text-strong)' }}>
                              <span style={{ minWidth: 0, overflowWrap: 'break-word', wordBreak: 'break-word' }}>{step.stepNumber}. {step.description}</span>
                              <span style={{ color: 'var(--ez-color-primary)', fontFamily: 'monospace', flexShrink: 0, whiteSpace: 'nowrap' }}>
                                {formatNumberId(step.calculatedValue, 2)} {step.unit}
                              </span>
                            </div>
                            <div style={{ fontFamily: 'monospace', color: 'var(--ez-color-text-muted)', fontSize: '11px', marginTop: '2px', overflowWrap: 'break-word', wordBreak: 'break-word' }}>
                              = {step.formulaText}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Two-Column Grid: Left Inputs / Right Results & Actions */}
          <div className="ezrab-volume-bottom-grid">
            {/* COLUMN 1: FORMULIR PARAMETER GEOMETRIS */}
            <div
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF1F6',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--ez-color-surface-tertiary)', paddingBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.03em', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                  Formulir Parameter Geometris
                </span>
                <span style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                  {activeSpec.parameters.length} Parameter
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', lineHeight: 1.5 }}>
                Satuan tiap isian bisa diubah (m/cm/mm, m², m³, kg…) — angka dikonversi ke satuan dasar sebelum dihitung, hasil tetap sama.
              </div>

              {/* Parameter Input Cells */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {activeSpec.parameters.map((param) => {
                  const isFocused = activeParam === param.id;
                  const currentVal = inputs[param.id] ?? param.defaultValue;
                  // Teks kotak dalam satuan tampil (aturan 8); bila belum
                  // ada teks mentah, nilai dasar dikonversi ke tampil.
                  const displayUnit = paramUnits[param.id] ?? canonicalUnit(param.unit);
                  const displayText =
                    inputText[param.id] ?? formatDisplayValue(fromBaseValue(currentVal, param.unit, displayUnit));
                  const unitOpts = unitOptionsFor(param.unit);
                  const paramIncomplete = isParamTextIncomplete(param.id);
                  const isInvalid = paramIncomplete || currentVal < (param.min ?? 0);

                  return (
                    <div
                      key={param.id}
                      className="ezrab-param-cell"
                      onClick={() => setActiveParam(param.id)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        minWidth: 0,
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: isFocused ? 'var(--ez-hue-blue-bg)' : 'var(--ez-color-surface)',
                        border: isInvalid
                          ? '1px solid #EF4444'
                          : isFocused
                          ? '1.5px solid #2563EB'
                          : '1px solid var(--ez-color-border-line)',
                        transition: 'all 0.1s ease',
                      }}
                    >
                      {/* Label blok penuh: selalu wrap, tidak pernah ellipsis/terpotong.
                          Perilaku lama (grid label 1fr + input 88px + satuan 30px)
                          memotong label panjang di panel sempit karena item flex
                          tanpa minWidth: 0 tidak mau menyusut. */}
                      <div className="ezrab-param-labelrow" style={{ minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontFamily: 'monospace',
                            fontWeight: 800,
                            background: isFocused ? 'var(--ez-hue-blue-bg-deep)' : 'var(--ez-color-surface-tertiary)',
                            color: isFocused ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-muted)',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            flexShrink: 0,
                          }}
                        >
                          {param.id}
                        </span>
                        <span style={{ fontSize: '12.5px', fontWeight: isFocused ? 700 : 600, color: isFocused ? 'var(--ez-color-primary-hover)' : 'var(--ez-color-text-strong)', lineHeight: 1.4, minWidth: 0, flex: 1, overflowWrap: 'break-word', wordBreak: 'break-word', whiteSpace: 'normal' }}>
                          {param.label}
                        </span>
                      </div>
                      <div className="ezrab-param-desc" style={{ fontSize: '11px', color: '#94A3B8', lineHeight: 1.4, overflowWrap: 'break-word', wordBreak: 'break-word', whiteSpace: 'normal' }}>
                        {param.description}
                      </div>
                      {/* Input lebar penuh + satuan. Stepper − / + hanya tampil
                          di HP (display:none di luar media 767px, diatur di
                          workspace-mobile-fixes.css R10). */}
                      <div className="ezrab-param-inputrow" style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                        <button
                          type="button"
                          className="ezrab-param-stepper-btn"
                          aria-label={`Kurangi ${param.label}`}
                          onClick={() => handleStepParam(param, -1)}
                        >
                          −
                        </button>
                        <input
                          type="number"
                          className="ezrab-param-input"
                          inputMode="decimal"
                          step={param.step || 0.1}
                          min={param.min || 0}
                          max={param.max || 10000}
                          value={displayText}
                          onChange={(e) => handleParamTextChange(param.id, e.target.value)}
                          onFocus={() => setActiveParam(param.id)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            height: '36px',
                            background: isFocused ? 'var(--ez-color-surface)' : 'var(--ez-color-surface-secondary)',
                            border: '1px solid var(--ez-hue-slate-border)',
                            borderRadius: '6px',
                            padding: '0 10px',
                            fontSize: '13px',
                            fontWeight: 700,
                            fontFamily: 'monospace, "Courier New", sans-serif',
                            textAlign: 'right',
                            color: 'var(--ez-color-text-primary)',
                            outline: 'none',
                            boxSizing: 'border-box',
                            boxShadow: isFocused ? '0 0 0 2px rgba(37,99,235,0.2)' : 'none',
                          }}
                        />
                        <button
                          type="button"
                          className="ezrab-param-stepper-btn"
                          aria-label={`Tambah ${param.label}`}
                          onClick={() => handleStepParam(param, 1)}
                        >
                          +
                        </button>
                        {unitOpts.length > 1 ? (
                          <select
                            value={displayUnit}
                            onChange={(e) => handleParamUnitChange(param.id, e.target.value)}
                            aria-label={`Satuan ${param.label}`}
                            style={{
                              fontSize: '12px',
                              fontWeight: 700,
                              color: 'var(--ez-color-text-muted)',
                              background: 'transparent',
                              border: '1px solid var(--ez-hue-slate-border)',
                              borderRadius: '6px',
                              padding: '3px 4px',
                              fontFamily: "'Plus Jakarta Sans', sans-serif",
                              cursor: 'pointer',
                              flexShrink: 0,
                              minWidth: '28px',
                            }}
                          >
                            {unitOpts.map((o) => (
                              <option key={o.unit} value={o.unit}>{o.unit}</option>
                            ))}
                          </select>
                        ) : (
                          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--ez-color-text-muted)', flexShrink: 0, minWidth: '28px' }}>
                            {param.unit}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Engineering Tip */}
              <div
                className="ezrab-eng-tip"
                style={{
                  background: 'var(--ez-color-surface-secondary)',
                  borderRadius: '6px',
                  border: '1px dashed var(--ez-hue-slate-border)',
                  padding: '8px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '11px',
                  color: 'var(--ez-color-text-muted)',
                }}
              >
                <ClipboardCheck size={14} color="var(--ez-hue-blue-text)" style={{ flexShrink: 0 }} />
                <span>Tekan <strong>Tab</strong> untuk navigasi antar sel. Mendukung copy-paste angka dari tabel Excel.</span>
              </div>
            </div>

            {/* COLUMN 2: HASIL VOLUME & ESTIMASI BIAYA PEKERJAAN */}
            <div
              className="ezrab-result-col"
              style={{
                background: 'var(--ez-color-surface)',
                borderRadius: '20px',
                border: '1px solid #EEF1F6',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              {/* PRIMARY VOLUME RESULT BOX */}
              <div
                style={{
                  background: 'var(--ez-pastel-cream)',
                  borderRadius: '20px',
                  padding: '18px 20px',
                  color: 'var(--ez-color-text-primary)',
                  border: 'none',
                  boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {activeSpec.primaryQuantityLabel}
                  </span>
                  <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--ez-hue-green-text-deep)', background: 'var(--ez-pastel-mint)', padding: '1px 6px', borderRadius: 'var(--ez-radius-pill)' }}>
                    DETERMINISTIC
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '4px' }}>
                  <span style={{ fontSize: resultBlocked ? '20px' : '30px', fontWeight: 800, fontFamily: "'Plus Jakarta Sans', sans-serif", color: 'var(--ez-color-text-primary)', letterSpacing: '-0.02em', lineHeight: 1 }}>
                    {resultBlocked ? (hasIncompleteParams ? 'Perlu dilengkapi' : 'Di luar rentang') : formatNumberId(calculationResult.primaryQuantity, 2)}
                  </span>
                  {!hasIncompleteParams && (
                    <span style={{ fontSize: '16px', fontWeight: 700, color: 'var(--ez-color-text-slate)' }}>
                      {calculationResult.primaryUnit}
                    </span>
                  )}
                </div>

                <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px solid rgba(15,23,42,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                  <span>Rumus Dasar:</span>
                  <span style={{ color: 'var(--ez-color-text-primary)', fontFamily: 'monospace', fontWeight: 600 }}>
                    {activeSpec.excelSheetName || 'SNI-AHSP Formulation'}
                  </span>
                </div>
              </div>

              {/* Intermediate Breakdown Table */}
              {!resultBlocked && Object.keys(calculationResult.breakdown).length > 0 && (
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--ez-color-text-slate)', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '6px', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    Rincian Volume Teknis
                  </div>
                  <div style={{ border: '1px solid #EEF1F6', borderRadius: '20px', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid #EEF1F6', color: 'var(--ez-color-text-slate)', fontWeight: 700 }}>
                          <th style={{ padding: '6px 8px' }}>Uraian Hasil Antara</th>
                          <th style={{ padding: '6px 8px', textAlign: 'right' }}>Nilai</th>
                          <th style={{ padding: '6px 8px', width: '40px' }}>Sat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(calculationResult.breakdown).map(([key, val], idx) => {
                          // D-61 + D-71 (Batch D): label & satuan dari
                          // pemetaan eksplisit (breakdownRowMeta) — tebak
                          // substring inline yang lama salah urutan dan
                          // melabeli jumlah sebagai 'm' serta panjang
                          // besi sebagai 'kg'.
                          const label = formatBreakdownLabel(key);
                          const unit = getBreakdownRowUnit(key);

                          return (
                            <tr
                              key={key}
                              style={{
                                borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                                background: idx % 2 === 0 ? '#ffffff' : 'var(--ez-color-surface-faint)',
                              }}
                            >
                              <td style={{ padding: '5px 8px', color: 'var(--ez-color-text-strong)', fontWeight: 500 }}>
                                {label}
                              </td>
                              <td style={{ padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>
                                {typeof val === 'number' ? formatNumberId(val, 2) : val}
                              </td>
                              <td style={{ padding: '5px 8px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>
                                {unit}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Scope-based Cost Policy Banner (Phase 3 & UI Integration) */}
              {!resultBlocked && scopeCost.hasMapping && (
                <div
                  style={{
                    background:
                      scopeCost.status === 'RESOLVED' ? 'var(--ez-hue-green-bg)'
                        : scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL' ? 'var(--ez-hue-amber-bg)'
                          : scopeCost.status === 'AHSP_MISSING' ? 'var(--ez-hue-rose-bg)'
                            : 'var(--ez-color-surface-secondary)',
                    border:
                      scopeCost.status === 'RESOLVED' ? '1px solid var(--ez-hue-green-border)'
                        : scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL' ? '1px solid var(--ez-hue-amber-border)'
                          : scopeCost.status === 'AHSP_MISSING' ? '1px solid var(--ez-hue-rose-border)'
                            : '1px solid var(--ez-hue-slate-border)',
                    borderRadius: '20px',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color:
                            scopeCost.status === 'RESOLVED' ? 'var(--ez-hue-green-text-deep)'
                              : scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL' ? 'var(--ez-hue-amber-text-dark)'
                                : 'var(--ez-hue-red-text)',
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                        }}
                      >
                        {scopeCost.status === 'RESOLVED' && 'BIAYA TEPAT (CostPolicyEngine)'}
                        {(scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL') && 'HARGA REGIONAL BELUM TERSEDIA'}
                        {scopeCost.status === 'AHSP_MISSING' && 'AHSP BELUM TERDAFTAR'}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        background:
                          scopeCost.status === 'RESOLVED' ? 'var(--ez-hue-green-bg-deep)'
                            : scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL' ? 'var(--ez-hue-amber-bg-deep)'
                              : 'var(--ez-hue-red-bg)',
                        color:
                          scopeCost.status === 'RESOLVED' ? 'var(--ez-hue-green-text)'
                            : scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL' ? 'var(--ez-hue-amber-text)'
                              : 'var(--ez-hue-red-text)',
                        padding: '1px 6px',
                        borderRadius: 'var(--ez-radius-pill)',
                      }}
                    >
                      {/* D-63 (Batch B): pill menunjukkan cakupan pemetaan — jumlah
                          sub-pekerjaan yang terpetakan ke AHSP resmi dari total
                          scope bendung — bukan klaim seluruh scope terpetakan. */}
                      {scopeCost.lineItems.length} dari {scopeCost.totalScopeItems} Sub-Pekerjaan AHSP
                    </span>
                  </div>

                  {scopeCost.status === 'RESOLVED' && scopeCost.summary && (
                    <div style={{ fontSize: '12px', color: 'var(--ez-color-text-strong)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--ez-color-text-muted)' }}>Biaya Langsung (Direct Cost):</span>
                        <span style={{ fontWeight: 700, fontFamily: 'monospace' }}>{formatRupiah(scopeCost.summary.directCost)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                        <span>Overhead & Keuntungan:</span>
                        <span>{formatRupiah(scopeCost.summary.overheadAmount + scopeCost.summary.profitAmount)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--ez-color-text-muted)' }}>
                        <span>PPN (11%):</span>
                        <span>{formatRupiah(scopeCost.summary.taxAmount)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: 'var(--ez-color-text-primary)', borderTop: '1px solid #EEF1F6', paddingTop: '4px', marginTop: '2px' }}>
                        <span>Grand Total (Resmi):</span>
                        <span style={{ color: 'var(--ez-hue-green-text-deep)', fontFamily: 'monospace' }}>{formatRupiah(scopeCost.summary.grandTotal)}</span>
                      </div>
                      {/* D-63 (Batch B): total di atas hanya mencakup sub-pekerjaan
                          yang terpetakan — scope tanpa padanan AHSP BM tidak
                          termasuk dan wajib diungkapkan, bukan disembunyikan. */}
                      {scopeCost.unmappedWorkItems.length > 0 && (
                        <div style={{ fontSize: '11px', color: 'var(--ez-color-text-muted)', lineHeight: 1.4, marginTop: '2px' }}>
                          Total di atas hanya mencakup {scopeCost.lineItems.length} dari {scopeCost.totalScopeItems} sub-pekerjaan.
                          Belum terpetakan ke AHSP Bina Marga (tanpa padanan di master BM 2026): {scopeCost.unmappedWorkItems.join(', ')}.
                        </div>
                      )}
                    </div>
                  )}

                  {(scopeCost.status === 'PRICE_MISSING' || scopeCost.status === 'PARTIAL') && (
                    <div style={{ fontSize: '11.5px', color: 'var(--ez-hue-amber-text-dark)' }}>
                      <p style={{ margin: '0 0 6px 0', lineHeight: 1.4 }}>
                        {/* D-63 (Batch B): hitungan jujur — hanya sub-pekerjaan yang
                            terpetakan ke item BM yang benar yang disebut "AHSP resmi";
                            scope tanpa padanan diungkapkan di bawah, bukan dihitung. */}
                        Struktur pekerjaan dipecah menjadi <strong>{scopeCost.totalScopeItems} sub-pekerjaan</strong>,{' '}
                        <strong>{scopeCost.lineItems.length} di antaranya terpetakan ke AHSP resmi Bina Marga 2026</strong>.
                        Namun data harga HSD (Upah/Bahan/Alat) untuk wilayah <em>{priceContext.location}</em> belum lengkap di database nasional.
                      </p>
                      {scopeCost.unmappedWorkItems.length > 0 && (
                        <p style={{ margin: '0 0 6px 0', lineHeight: 1.4 }}>
                          Belum terpetakan ke AHSP Bina Marga (tanpa padanan di master BM 2026): {scopeCost.unmappedWorkItems.join(', ')}.
                        </p>
                      )}
                      {scopeCost.missingPrices.length > 0 && (
                        <div style={{ background: 'var(--ez-hue-amber-bg-deep)', padding: '6px 8px', borderRadius: 'var(--ez-radius-pill)', fontSize: '10.5px' }}>
                          <span style={{ fontWeight: 700 }}>Komponen belum ada harga: </span>
                          <span>
                            {scopeCost.missingPrices.slice(0, 3).map((mp) => `${mp.componentName} (${mp.type})`).join(', ')}
                            {scopeCost.missingPrices.length > 3 ? ` + ${scopeCost.missingPrices.length - 3} lainnya` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {scopeCost.status === 'AHSP_MISSING' && (
                    <div style={{ fontSize: '11.5px', color: '#7F1D1D' }}>
                      Beberapa scope pekerjaan belum memiliki padanan AHSP resmi pada registri Bina Marga (Lampiran V SE DJBK No. 47/SE/Dk/2026).
                    </div>
                  )}
                </div>
              )}

              {/* PHASE 6A: Weir Forensic Cost Summary + Audit Trail */}
              {weirCostResult && (
                <>
                  <WeirCostSummaryPanel result={weirCostResult} />
                  <WeirAuditTrailPanel auditTrail={weirCostResult.auditTrail} />
                </>
              )}

              {/* AHSP Cost Summary Box — hidden for weir.body (replaced by WeirCostSummaryPanel) */}
              {!weirCostResult && (
              <div
                style={{
                  background: 'var(--ez-pastel-sky)',
                  borderRadius: '20px',
                  border: 'none',
                  padding: '14px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <div style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                    {scopeCost.hasMapping && scopeCost.status === 'RESOLVED'
                      ? 'Estimasi Biaya Resmi (CostPolicyEngine)'
                      : 'Estimasi Biaya Referensi (Bina Konstruksi)'}
                  </div>
                  <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif", marginTop: '2px' }}>
                    {resultBlocked
                      ? 'Belum dapat dihitung'
                      : scopeCost.hasMapping && scopeCost.summary?.grandTotal
                        ? formatRupiah(scopeCost.summary.grandTotal)
                        : priceBreakdown.grandTotal > 0
                          ? formatRupiah(priceBreakdown.grandTotal)
                          : 'Belum tersedia'}
                  </div>
                  {!(scopeCost.hasMapping && scopeCost.status === 'RESOLVED') && priceBreakdown.unresolvedRowCount > 0 && (
                    <div style={{ fontSize: '10.5px', color: 'var(--ez-hue-amber-text-dark)', marginTop: '2px', maxWidth: '260px', lineHeight: 1.4 }}>
                      {priceBreakdown.unresolvedRowCount} komponen belum memiliki harga dari sumber nyata — total bersifat parsial (referensi tak lengkap), bukan Rp0.
                    </div>
                  )}
                </div>
                <span
                  style={{
                    fontSize: '10px',
                    background: scopeCost.hasMapping ? 'var(--ez-hue-blue-bg)' : 'var(--ez-hue-green-bg-deep)',
                    color: scopeCost.hasMapping ? 'var(--ez-color-primary-hover)' : 'var(--ez-hue-green-text)',
                    padding: '2px 6px',
                    borderRadius: 'var(--ez-radius-pill)',
                    fontWeight: 700,
                  }}
                >
                  {scopeCost.hasMapping ? 'Scope-Based AHSP' : 'AHSP 2025/2026'}
                </span>
              </div>
              )}

              {/* Price Integrity Gate 2026-11-06: rincian harga per komponen.
                  Baris resolver sebelumnya dihitung tetapi TIDAK pernah
                  dirender — label provenance, peringatan lintas-wilayah,
                  keyakinan INDEX_ONLY, dan penjelasan ekuivalensi sumber
                  tidak terlihat di titik keputusan harga. Tabel ini
                  menampilkannya apa adanya dari hasil resolver. */}
              {SHOW_COMPONENT_PRICE_BREAKDOWN && !resultBlocked && priceBreakdown.allRows.length > 0 && (
                <div
                  className="ezrab-prov-wrap"
                  style={{
                    background: 'var(--ez-color-surface)',
                    borderRadius: '20px',
                    border: '1px solid #EEF1F6',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--ez-color-text-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Rincian Harga Komponen
                  </div>
                  {([
                    { label: 'Tenaga Kerja', rows: priceBreakdown.laborRows },
                    { label: 'Bahan', rows: priceBreakdown.materialRows },
                    { label: 'Peralatan', rows: priceBreakdown.equipmentRows },
                  ] as const).filter((sec) => sec.rows.length > 0).map((sec) => (
                    <div key={sec.label}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--ez-color-text-muted)', marginBottom: '4px' }}>{sec.label}</div>
                      <table className="ezrab-prov-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                        <tbody>
                          {sec.rows.map((row) => (
                            <tr key={row.key} style={{ borderBottom: '1px solid var(--ez-color-surface-tertiary)', verticalAlign: 'top' }}>
                              <td style={{ padding: '5px 6px 5px 0', minWidth: '130px' }}>
                                <div style={{ fontWeight: 600, color: 'var(--ez-color-text-primary)' }}>{row.uraian}</div>
                                {row.resolutionExplanation && (
                                  /* Sisa overhaul V3 (owner 2026-11-09): penjelasan
                                     sumber dilipat dalam <details> tertutup —
                                     isi teks tidak diubah; label & bendera
                                     peringatan provenans tetap selalu terlihat. */
                                  <details className="ezrab-prov-details">
                                    <summary className="ezrab-prov-summary">Sumber &amp; dasar harga</summary>
                                    <div className="ezrab-prov-note" style={{ fontSize: '9.5px', color: 'var(--ez-color-text-muted)', lineHeight: 1.45, marginTop: '2px' }}>{row.resolutionExplanation}</div>
                                  </details>
                                )}
                              </td>
                              <td style={{ padding: '5px 6px', textAlign: 'right', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                {formatNumberId(row.volume, 2)} {row.satuan}
                              </td>
                              <td style={{ padding: '5px 6px', textAlign: 'right', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                {row.hargaSatuan != null ? formatRupiah(row.hargaSatuan) : (
                                  <span style={{ color: 'var(--ez-hue-amber-text-dark)', fontWeight: 700 }}>Belum tersedia</span>
                                )}
                              </td>
                              <td style={{ padding: '5px 6px', textAlign: 'right', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                {/* D-54 (Batch G2): jumlah tampil hasil
                                    apportion ke grand total (bila guard
                                    lolos); tanpa itu, jumlah mentah. */}
                                {row.jumlahHarga != null ? formatRupiah(priceBreakdown.displayJumlahHarga?.get(row.key) ?? row.jumlahHarga) : '—'}
                              </td>
                              <td className="ezrab-prov-cell" style={{ padding: '5px 0 5px 6px', minWidth: '120px' }}>
                                <div style={{ fontWeight: 700, color: 'var(--ez-color-text-slate)' }}>{row.provenanceLabel ?? row.provenance ?? ''}</div>
                                {row.crossRegion && (
                                  <div style={{ fontSize: '9.5px', color: 'var(--ez-hue-amber-text-dark)', fontWeight: 700, marginTop: '2px' }}>
                                    LINTAS-WILAYAH{row.sourceRegion ? ` — dari ${row.sourceRegion}` : ''}
                                  </div>
                                )}
                                {row.crossRegionNote && (
                                  <details className="ezrab-prov-details">
                                    <summary className="ezrab-prov-summary">Penjelasan lintas-wilayah</summary>
                                    <div style={{ fontSize: '9.5px', color: 'var(--ez-hue-amber-text-dark)', lineHeight: 1.4 }}>{row.crossRegionNote}</div>
                                  </details>
                                )}
                                {row.priceConfidence === 'INDEX_ONLY' && (
                                  <div style={{ fontSize: '9.5px', color: 'var(--ez-hue-amber-text-dark)', fontWeight: 700, marginTop: '2px' }}>
                                    INDEX ONLY — keyakinan sumber lebih rendah
                                  </div>
                                )}
                                {row.regionalPriceAssumption && (
                                  <div style={{ fontSize: '9.5px', color: 'var(--ez-hue-amber-text-dark)', fontWeight: 700, marginTop: '2px' }}>
                                    ASUMSI WILAYAH — provinsi proyek belum diisi
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}

              {/* Action Buttons: Tambah ke QTO & Tambah ke RAB */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  onClick={handleSaveToQTO}
                  disabled={!isCalculationValid}
                  style={{
                    height: '40px',
                    borderRadius: '8px',
                    background: 'var(--ez-color-primary)',
                    color: '#FFFFFF',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    border: 'none',
                    cursor: isCalculationValid ? 'pointer' : 'not-allowed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 6px rgba(37,99,235,0.2)',
                    transition: 'all 0.12s ease',
                  }}
                >
                  <Plus size={15} />
                  <span>{editingQtoId ? 'Update Item di QTO' : 'Tambahkan ke QTO'}</span>
                </button>

                <button
                  onClick={handleSyncToRAB}
                  disabled={!isCalculationValid}
                  style={{
                    height: '36px',
                    borderRadius: '8px',
                    background: '#059669',
                    color: '#FFFFFF',
                    fontSize: '12px',
                    fontWeight: 700,
                    border: 'none',
                    cursor: isCalculationValid ? 'pointer' : 'not-allowed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    transition: 'all 0.12s ease',
                  }}
                >
                  <FileSpreadsheet size={14} />
                  <span>Tambahkan & Sinkron ke RAB</span>
                </button>
              </div>

            </div>
          </div>

          {/* Bar hasil khusus HP (≤767px; display:none di luar itu, diatur
              di workspace-mobile-fixes.css R10). DALAM ALUR di akhir
              workbench (owner 2026-11-10: versi menempel menutupi kolom
              formulir). Memakai handler yang sama persis dengan tombol di
              kolom hasil: handleSaveToQTO (Simpan) dan handleSyncToRAB
              (Ke RAB) — tidak ada jalur baru. */}
          <div className="ezrab-result-stickybar">
            <div className="ezrab-result-stickybar-main">
              <span className="ezrab-result-stickybar-label">{activeSpec.primaryQuantityLabel}</span>
              <span className="ezrab-result-stickybar-value">
                {resultBlocked
                  ? (hasIncompleteParams ? 'Perlu dilengkapi' : 'Di luar rentang')
                  : `${formatNumberId(calculationResult.primaryQuantity, 2)} ${calculationResult.primaryUnit}`}
              </span>
            </div>
            <div className="ezrab-result-stickybar-actions">
              <button
                type="button"
                className="ezrab-result-stickybar-btn ezrab-result-stickybar-btn-rab"
                onClick={handleSyncToRAB}
                disabled={!isCalculationValid}
              >
                Ke RAB
              </button>
              <button
                type="button"
                className="ezrab-result-stickybar-btn ezrab-result-stickybar-btn-save"
                onClick={handleSaveToQTO}
                disabled={!isCalculationValid}
              >
                {editingQtoId ? 'Update' : 'Simpan'}
              </button>
            </div>
          </div>

        </div>
            </>
          )}
          </div>
          {!isWidePc && treeDrawerOpen && (
            <div style={{ position: 'fixed', inset: 0, zIndex: 9998 }}>
              <div
                onClick={() => setTreeDrawerOpen(false)}
                style={{ position: 'absolute', inset: 0, background: 'rgba(15, 23, 42, 0.45)' }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: 'min(320px, 85vw)',
                  background: 'var(--ez-color-surface)',
                  overflowY: 'auto',
                  padding: '14px 10px',
                  boxShadow: '0 16px 44px rgba(15, 23, 42, 0.25)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 8px 10px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                    Navigasi Kalkulator
                  </span>
                  <button
                    type="button"
                    onClick={() => setTreeDrawerOpen(false)}
                    aria-label="Tutup navigasi"
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '9px',
                      border: '1px solid #EEF1F6',
                      background: 'var(--ez-color-surface)',
                      color: 'var(--ez-color-text-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <X size={18} />
                  </button>
                </div>
                {renderTreeContent()}
              </div>
            </div>
          )}
        </main>
      </div>
      {stepView === 'calc' && (
        <>
      {/* 4. SAVED QTO PREVIEW TABLE AT BOTTOM */}
      <div
        style={{
          background: 'var(--ez-color-surface)',
          borderRadius: '20px',
          border: '1px solid #EEF1F6',
          padding: '16px 20px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.045)',
          marginTop: '6px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ez-color-text-primary)', margin: 0, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                Daftar Volume Tersimpan ({effectiveProject.name})
              </h3>
              <span style={{ fontSize: '11px', background: 'var(--ez-hue-blue-bg)', color: 'var(--ez-color-primary)', padding: '1px 6px', borderRadius: 'var(--ez-radius-pill)', fontWeight: 700 }}>
                {projectQtoItems.length} Item QTO
              </span>
            </div>
            <p style={{ fontSize: '11.5px', color: 'var(--ez-color-text-muted)', margin: '2px 0 0' }}>
              Seluruh hasil perhitungan tersimpan dan terhubung langsung ke Master Spreadsheet RAB.
            </p>
          </div>

          <button
            onClick={() => onNavigateToTab?.('qto')}
            style={{
              height: '30px',
              padding: '0 12px',
              borderRadius: '6px',
              background: 'var(--ez-hue-blue-bg)',
              border: '1px solid var(--ez-hue-blue-border)',
              color: 'var(--ez-color-primary-hover)',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <span>Buka di Rekap Volume QTO</span>
            <ArrowRight size={12} />
          </button>
        </div>

        {projectQtoItems.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#94A3B8', fontSize: '12px', background: 'var(--ez-color-surface-secondary)', borderRadius: '20px', border: '1px dashed var(--ez-hue-slate-border)' }}>
            Belum ada item QTO yang disimpan. Klik <strong>Tambahkan ke QTO</strong> di atas untuk menyimpan volume pekerjaan aktif.
          </div>
        ) : (
          <div style={{ border: '1px solid #EEF1F6', borderRadius: '20px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: 'var(--ez-color-surface-secondary)', borderBottom: '1px solid #EEF1F6', color: 'var(--ez-color-text-slate)', fontWeight: 700 }}>
                  <th style={{ padding: '7px 10px', width: '36px' }}>No</th>
                  <th style={{ padding: '7px 10px' }}>Kode & Uraian Pekerjaan</th>
                  <th style={{ padding: '7px 10px', textAlign: 'right' }}>Volume QTO</th>
                  <th style={{ padding: '7px 10px', width: '60px' }}>Satuan</th>
                  <th style={{ padding: '7px 10px' }}>Sumber Run</th>
                  <th style={{ padding: '7px 10px' }}>Status RAB</th>
                </tr>
              </thead>
              <tbody>
                {projectQtoItems.map((item, idx) => (
                  <tr
                    key={item.id}
                    style={{
                      borderBottom: '1px solid var(--ez-color-surface-tertiary)',
                      background: item.calculatorId === selectedCalcId ? 'var(--ez-hue-blue-bg)' : idx % 2 === 0 ? '#ffffff' : 'var(--ez-color-surface-faint)',
                    }}
                  >
                    <td style={{ padding: '7px 10px', color: 'var(--ez-color-text-muted)', fontWeight: 600 }}>{idx + 1}</td>
                    <td style={{ padding: '7px 10px' }}>
                      <span style={{ fontWeight: 700, color: 'var(--ez-color-text-primary)' }}>{item.uraian}</span>
                      <span style={{ fontSize: '10.5px', color: 'var(--ez-color-text-muted)', marginLeft: '6px', fontFamily: 'monospace' }}>({item.kode})</span>
                    </td>
                    <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: 'var(--ez-color-primary)' }}>
                      {formatNumberId(item.quantity, 2)}
                    </td>
                    <td style={{ padding: '7px 10px', color: 'var(--ez-color-text-slate)', fontWeight: 600 }}>{item.unit}</td>
                    <td style={{ padding: '7px 10px', fontSize: '10.5px', color: 'var(--ez-color-text-muted)' }}>
                      <span style={{ background: 'var(--ez-color-surface-tertiary)', padding: '1px 5px', borderRadius: 'var(--ez-radius-pill)', fontFamily: 'monospace' }}>
                        {item.calculationRunId || 'CALC-DIRECT'}
                      </span>
                    </td>
                    <td style={{ padding: '7px 10px' }}>
                      {item.status === 'SYNCED_TO_RAB' ? (
                        <span style={{ color: 'var(--ez-hue-green-text-bright)', background: 'var(--ez-hue-green-bg-deep)', padding: '1px 6px', borderRadius: 'var(--ez-radius-pill)', fontSize: '10px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Check size={10} /> Tersinkron RAB
                        </span>
                      ) : (
                        <span style={{ color: 'var(--ez-hue-amber-text-deep)', background: 'var(--ez-hue-amber-bg-deep)', padding: '1px 6px', borderRadius: 'var(--ez-radius-pill)', fontSize: '10px', fontWeight: 600 }}>
                          QTO Tersimpan
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}

    </div>
  );
};
