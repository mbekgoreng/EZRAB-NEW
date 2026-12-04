/**
 * customComposition — komposisi RAB kustom dari spesifikasi (ASELOLE
 * perbaikan E, 2026-12-04).
 *
 * Masalah: permintaan rumah/perumahan tanpa template sefungsi yang
 * layak berakhir tanpa RAB berangka (atau RAB fungsi lain demi luas).
 * Modul ini menyusun RAB nyata dari spesifikasi terkonfirmasi:
 * geometri diturunkan dari dimensi (keliling, luas lantai, luas
 * dinding dikurangi bukaan, luas atap dari kemiringan berlabel),
 * item dipilih dari katalog AHSP resmi (pencarian picker: sinonim +
 * bidang proyek), volume dihitung rumus, harga & total dihitung
 * ENGINE template yang sama (RabTemplateService.generateRabFromTemplate)
 * — tidak ada angka yang dikarang di luar rumus berlabel asumsi.
 *
 * Untuk klaster perumahan: satu spesifikasi unit tipikal × N unit
 * identik; volume tiap item = volume per unit × jumlah unit, dengan
 * subtotal per unit dihitung engine terpisah untuk pesan.
 *
 * Asumsi penampang struktur (pondasi batu kali, sloof/kolom/ring
 * balok, rasio pembesian) dinyatakan terbuka sebagai asumsi berlabel
 * di draft — bukan kepastian desain; item tanpa harga katalog tetap
 * "harga belum tersedia" (PRICE_UNRESOLVED), tidak pernah Rp0 valid.
 */
import { officialAhspRepository } from '../../data/nationalCostDatabase/officialAhspRepository';
import { RabTemplateService, composeCustomAhspPrice } from '../../services/rabTemplateService';
import type { RabTemplate, ConstructionComponentTemplate, TemplateParameter, CustomAhspComponent } from '../../types/rabTemplate';
import { searchChatAhsp } from './chatSearch';
import { searchAhspItems } from '../../components/estimator/ahspPickerSearch';
import type { NationalAHSPItem } from '../../data/nationalCostDatabase/types';
import type { UniversalIntakeContext } from './universalIntake';
import {
  extractUniversalSpec,
  finalizeComposedDraft,
  computeTotals,
  type UniversalDraft,
  type DraftPart,
} from './universalRab';
import { SCOPE_GROUPS } from './universalRab';

export interface HouseGeometry {
  lengthM: number;
  widthM: number;
  footprintM2: number;
  terraceM2: number;
  floorAreaM2: number;
  perimeterM: number;
  wallHeightM: number;
  interiorWallLengthM: number;
  wallGrossM2: number;
  openingsM2: number;
  wallNetM2: number;
  foundationLengthM: number;
  roofAreaM2: number;
  ridgeLengthM: number;
  columnCount: number;
  bedrooms: number;
  bathrooms: number;
  livingRooms: number;
  unitCount: number;
  landPerUnitM2: number | null;
  assumptions: string[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

function parseDims(dimensionsText: string | null): { a: number; b: number } | null {
  if (!dimensionsText) return null;
  const m = dimensionsText.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|kali)\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const a = Number(m[1].replace(',', '.'));
  const b = Number(m[2].replace(',', '.'));
  if (!(a > 0 && b > 0)) return null;
  return { a, b };
}

/**
 * Geometri rumah 1 lantai dari spesifikasi konteks. Setiap angka yang
 * tidak disebut pengguna diturunkan dengan asumsi berlabel yang
 * dicatat di `assumptions` (ditampilkan di draft).
 */
export function composeHouseGeometry(ctx: UniversalIntakeContext): HouseGeometry | null {
  const spec = ctx.customSpec;
  const dims = parseDims(ctx.dimensionsText);
  const statedArea = ctx.areaDiscrepancy?.resolved
    ? ctx.areaDiscrepancy.computedM2
    : ctx.buildingAreaM2;
  let lengthM: number;
  let widthM: number;
  const assumptions: string[] = [];
  if (dims) {
    widthM = Math.min(dims.a, dims.b);
    lengthM = Math.max(dims.a, dims.b);
  } else if (statedArea && statedArea > 0) {
    // Rasio denah asumsi 1 : 1,6 (rumah memanjang) — dinyatakan terbuka.
    widthM = r2(Math.sqrt(statedArea / 1.6));
    lengthM = r2(statedArea / widthM);
    assumptions.push(
      `Dimensi denah tidak disebut: diasumsikan ${fmt(widthM)} × ${fmt(lengthM)} m (rasio 1:1,6 dari luas ${fmt(statedArea)} m²) — ubah bila denah Anda berbeda.`,
    );
  } else {
    return null;
  }
  const footprintM2 = r2(lengthM * widthM);
  const terraceM2 = ctx.terraceAreaM2 ?? 0;
  const floorAreaM2 = r2(footprintM2 + terraceM2);
  const perimeterM = r2(2 * (lengthM + widthM));
  const wallHeightM = spec.wallHeightM ?? 3.2;
  if (spec.wallHeightM == null) {
    assumptions.push(`Tinggi dinding ke plafon diasumsikan ${fmt(wallHeightM)} m (tidak disebut).`);
  }
  const bedrooms = spec.bedrooms ?? 3;
  const bathrooms = spec.bathrooms ?? 1;
  const livingRooms = spec.livingRooms ?? 1;
  if (spec.bedrooms == null || spec.bathrooms == null) {
    assumptions.push(
      `Jumlah ruang diasumsikan ${bedrooms} kamar tidur, ${bathrooms} kamar mandi, ${livingRooms} ruang keluarga (tidak disebut lengkap).`,
    );
  }
  // Dinding dalam: partisi kamar — asumsi berlabel dari jumlah ruang.
  const interiorWallLengthM = r2(bedrooms * 3 + bathrooms * 2 + 3);
  assumptions.push(
    `Panjang dinding dalam diasumsikan ${fmt(interiorWallLengthM)} m dari susunan ${bedrooms}KT/${bathrooms}KM/${livingRooms}RK (denah rinci belum ada).`,
  );
  const wallGrossM2 = r2((perimeterM + interiorWallLengthM) * wallHeightM);
  // Bukaan berlabel: pintu utama 0,9×2,1; pintu KT 0,8×2,1; pintu KM
  // 0,7×2,0; jendela 1,2×1,5 (2 per KT + 2 ruang keluarga); ventilasi
  // KM 0,4×0,6.
  const windowCount = bedrooms * 2 + livingRooms * 2;
  const openingsM2 = r2(
    0.9 * 2.1 + bedrooms * 0.8 * 2.1 + bathrooms * 0.7 * 2.0 + windowCount * 1.2 * 1.5 + bathrooms * 0.4 * 0.6,
  );
  assumptions.push(
    `Bukaan diasumsikan: 1 pintu utama 0,9×2,1 m, ${bedrooms} pintu kamar 0,8×2,1 m, ${bathrooms} pintu KM 0,7×2,0 m, ${windowCount} jendela 1,2×1,5 m, ${bathrooms} ventilasi KM 0,4×0,6 m (total ${fmt(openingsM2)} m²) dikurangkan dari luas dinding.`,
  );
  const wallNetM2 = r2(Math.max(0, wallGrossM2 - openingsM2));
  // Pondasi mengikuti dinding luar + 60% dinding dalam (asumsi).
  const foundationLengthM = r2(perimeterM + interiorWallLengthM * 0.6);
  assumptions.push(
    `Panjang pondasi ${fmt(foundationLengthM)} m = keliling ${fmt(perimeterM)} m + 60% dinding dalam (asumsi tumpuan partisi).`,
  );
  // Atap pelana kemiringan 30° (asumsi), overstek 0,6 m keliling.
  const roofAreaM2 = r2(((widthM + 1.2) * (lengthM + 0.6)) / Math.cos((30 * Math.PI) / 180));
  assumptions.push(
    `Luas atap ${fmt(roofAreaM2)} m² dari denah + overstek 0,6 m pada kemiringan 30° (asumsi atap pelana).`,
  );
  const columnCount = 4 + Math.ceil(perimeterM / 3);
  assumptions.push(
    `Kolom praktis ${columnCount} titik: 4 sudut + tiap ±3 m keliling (asumsi grid struktur rumah 1 lantai).`,
  );
  const unitCount = ctx.cluster?.unitCount ?? 1;
  const landPerUnitM2 = ctx.landAreaM2;
  return {
    lengthM, widthM, footprintM2, terraceM2, floorAreaM2, perimeterM,
    wallHeightM, interiorWallLengthM, wallGrossM2, openingsM2, wallNetM2,
    foundationLengthM, roofAreaM2, ridgeLengthM: lengthM, columnCount,
    bedrooms, bathrooms, livingRooms, unitCount, landPerUnitM2, assumptions,
  };
}

function fmt(n: number): string {
  return n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

/* ------------------------------------------------------------------ */
/* Pemilihan item AHSP dari katalog (picker: sinonim + bidang)        */
/* ------------------------------------------------------------------ */

interface AhspPick { code: string; name: string; unit: string }

function normUnit(u: string): string {
  return (u ?? '').toLowerCase().replace(/³/g, '3').replace(/²/g, '2').replace(/['\s]/g, '');
}

/**
 * Pilih item AHSP katalog untuk satu slot pekerjaan lewat pencarian
 * chat (searchChatAhsp): penalti kecocokan subordinat menolak item
 * yang pekerjaan utamanya lain ("plesteran" pada "kantor sementara
 * … lantai plesteran"), filter demolisi menolak item bongkaran,
 * peringkat picker (morfologi + bidang proyek) menentukan urutan.
 * Satuan wajib cocok; untuk slot perlengkapan, varian satuan hitung
 * katalog (unit/bh/set/buah) dicoba berurutan — semantik hitung
 * yang sama, dinyatakan apa adanya dari katalog. Gerbang harga
 * engine memakai kelas ekuivalensi terhitung bh/unit
 * (`unitsCompatible` master harga, Katalog 2026-12-05) sehingga
 * item katalog bersatuan 'buah' menghargai slot bersatuan 'unit';
 * mismatch dimensi sungguhan tetap PRICE_INCOMPLETE. Kandidat
 * berkata terlarang (mis. 'rawa' untuk galian rumah) dan kode cacat
 * data (DEFECTIVE_AHSP_CODES) dilewati. Null = tidak ada item
 * katalog yang sah (slot tetap masuk RAB tanpa harga).
 */
const COUNT_UNIT_VARIANTS = ['unit', 'bh', 'set', 'buah'];

/**
 * Katalog 2026-12-05 — kode AHSP cacat data yang DIKECUALIKAN dari
 * pemilihan komposisi (keputusan owner dari brief katalog; harga
 * cacatnya tidak pernah dipakai dan tidak dikarang koreksinya):
 * - 6.2.1.6 "STP Fiberglass kap. 1 m3": komponen materialnya menunjuk
 *   resource "STP Fiberglass kap. 30 m3" (Rp100 jt × 1,5) sehingga
 *   DHSP-nya Rp165.277.695 untuk tangki 1 m3. HSD SE 47/2026 tidak
 *   memuat resource STP kap. 1 m3 (seri terbit: 2/5/10/30 m3),
 *   sehingga nilai benarnya tidak dapat dibuktikan dari sumber
 *   resmi — perbaikan data menunggu keputusan/sumber owner. Item STP
 *   sah lain (6.2.1.1 kap. 2 m3 dst.) tidak terpengaruh.
 */
export const DEFECTIVE_AHSP_CODES: Record<string, string> = {
  '6.2.1.6':
    'komponen material menunjuk STP kap. 30 m3 untuk item kap. 1 m3 (DHSP Rp165.277.695 tidak masuk akal); tidak ada resource STP kap. 1 m3 di HSD SE 47/2026 untuk membuktikan koreksi',
};

export function pickAhspForSlot(
  query: string,
  unit: string,
  excludeWords: string[] = [],
  preferIncludes?: string,
): AhspPick | null {
  const unitAttempts = normUnit(unit) === 'unit' ? COUNT_UNIT_VARIANTS : [unit];
  for (const u of unitAttempts) {
    const r = searchChatAhsp(query, { unit: u, buildingType: null });
    if (r.outcome === 'NOT_FOUND') continue;
    const terms = r.terms;
    const acceptable = r.items.filter((it) => {
      if (DEFECTIVE_AHSP_CODES[it.code]) return false;
      const name = it.title.toLowerCase();
      if (excludeWords.some((w) => name.includes(w))) return false;
      // Relevansi slot: subjek kueri wajib cocok, dan untuk kueri
      // multi-istilah hasil parsial wajib cocok ≥2 istilah — menolak
      // tempelan satu kata ("penutup tanah" untuk penutup atap,
      // "roof tank" untuk septic tank, "kunci kamar mandi" untuk
      // pintu kamar mandi).
      if (terms.length > 0 && !it.matchedTerms.includes(terms[0])) return false;
      if (terms.length >= 2 && r.outcome === 'FOUND_PARTIAL' && it.matchedTerms.length < 2) return false;
      return true;
    });
    if (acceptable.length === 0) continue;
    const chosen = preferIncludes
      ? acceptable.find((it) => it.title.toLowerCase().includes(preferIncludes.toLowerCase())) ?? acceptable[0]
      : acceptable[0];
    if (preferIncludes && !chosen.title.toLowerCase().includes(preferIncludes.toLowerCase())) {
      // Varian yang dicari (mis. beton f'c 21) ada di katalog tetapi
      // di luar pita jawaban chat — cari di peringkat picker penuh
      // dengan syarat satuan + kata terlarang yang sama.
      const fromPicker = pickFromPicker(query, u, excludeWords, preferIncludes);
      if (fromPicker) return fromPicker;
    }
    return { code: chosen.code, name: chosen.title, unit: chosen.unit };
  }
  return null;
}

let adaptedCache: NationalAHSPItem[] | null = null;
function adaptedCatalog(): NationalAHSPItem[] {
  if (adaptedCache) return adaptedCache;
  const active = officialAhspRepository.getActiveOfficialAhsp() as any[];
  adaptedCache = active.map((it) => ({
    code: String(it.code ?? ''),
    name: String(it.title ?? it.name ?? ''),
    domain: it.domain ?? 'CIPTA_KARYA',
    category: String(it.category ?? ''),
    subDomain: String(it.subDomain ?? ''),
    subCategory: String(it.subCategory ?? ''),
    sourceDocument: String(it.sourceDocument ?? ''),
    standardCode: String(it.standardCode ?? ''),
    unit: String(it.unit ?? ''),
    unitPrice: typeof it.unitPrice === 'number' ? it.unitPrice : null,
  })) as unknown as NationalAHSPItem[];
  return adaptedCache;
}

function pickFromPicker(query: string, unit: string, excludeWords: string[], preferIncludes: string): AhspPick | null {
  const ranked = searchAhspItems(adaptedCatalog(), query, { buildingType: null });
  const want = normUnit(unit);
  for (const it of ranked.slice(0, 60)) {
    if (DEFECTIVE_AHSP_CODES[it.code]) continue;
    if (normUnit(it.unit) !== want) continue;
    const name = it.name.toLowerCase();
    if (excludeWords.some((w) => name.includes(w))) continue;
    if (!name.includes(preferIncludes.toLowerCase())) continue;
    return { code: it.code, name: it.name, unit: it.unit };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Komposisi kustom cermin AHSP (Katalog 2026-12-05)                  */
/* ------------------------------------------------------------------ */

/**
 * Turunkan baris komposisi kustom dari komponen item AHSP katalog:
 * koefisien & satuan disalin apa adanya dari item resmi, harga tiap
 * baris di-resolve komposer dari master harga 2026. Baris berkoefisien
 * ≤ 0 dilewati (kontribusinya nol pada item resmi — mis. baris
 * "Tutup Beton Bertulang" 6.2.4.1 berkoefisien 0; tutupnya dicor dari
 * baris Beton + Tulangan + Bekisting item yang sama).
 *
 * `expandGenericBeton`: baris material bernama persis "Beton" tidak
 * dapat diikat harga by-name (aturan UNDERSPECIFIED_KEY master harga
 * menolak nama generik tanpa kelas mutu). Baris itu diuraikan ke
 * bahan penyusun beton f'c 21 MPa (AHSP 2.2.1.4.6 — mutu struktur
 * yang sama dengan slot struktur komposisi ini) × koefisien barisnya;
 * penguraian dinyatakan di basis slot, bukan disembunyikan.
 */
function mirrorAhspLines(
  code: string,
  opts?: { replaceMaterialName?: Record<string, string>; expandGenericBeton?: boolean },
): CustomAhspComponent[] | null {
  const item: any = officialAhspRepository.getOfficialAhsp(code);
  if (!item) return null;
  const lines: CustomAhspComponent[] = [];
  const groups: Array<[CustomAhspComponent['resourceType'], any[]]> = [
    ['labor', item.laborComponents ?? []],
    ['material', item.materialComponents ?? []],
    ['equipment', item.equipmentComponents ?? []],
  ];
  for (const [resourceType, comps] of groups) {
    for (const c of comps) {
      const coefficient = Number(c?.coefficient);
      if (!Number.isFinite(coefficient) || coefficient <= 0) continue;
      const rawName = String(c?.name ?? '').trim();
      if (!rawName) continue;
      if (opts?.expandGenericBeton && resourceType === 'material' && rawName === 'Beton') {
        const beton: any = officialAhspRepository.getOfficialAhsp('2.2.1.4.6');
        if (!beton) return null;
        for (const bc of beton.materialComponents ?? []) {
          const bcCoef = Number(bc?.coefficient);
          if (!Number.isFinite(bcCoef) || bcCoef <= 0) continue;
          lines.push({
            resourceName: String(bc.name),
            resourceType: 'material',
            coefficient: Math.round(bcCoef * coefficient * 10000) / 10000,
            unit: String(bc.unit),
          });
        }
        continue;
      }
      lines.push({
        resourceName: opts?.replaceMaterialName?.[rawName] ?? rawName,
        resourceType,
        coefficient,
        unit: String(c?.unit ?? ''),
      });
    }
  }
  return lines.length > 0 ? lines : null;
}

let spandekLinesCache: CustomAhspComponent[] | null | undefined;
/**
 * Spandek pasir: SE 47/2026 tidak menerbitkan item AHSP spandek,
 * tetapi HSD resminya memuat material "Atap metal berpasir"
 * Rp112.500/m² — harga sama dengan "Atap metal lembaran" pada AHSP
 * 3.1.3.7. Komposisi kustom mencerminkan koefisien 3.1.3.7 dengan
 * material berpasir; berlabel komposisi kustom (biaya langsung),
 * BUKAN harga resmi AHSP.
 */
function spandekPasirLines(): CustomAhspComponent[] | null {
  if (spandekLinesCache === undefined) {
    spandekLinesCache = mirrorAhspLines('3.1.3.7', {
      replaceMaterialName: { 'Atap metal lembaran': 'Atap metal berpasir' },
    });
  }
  return spandekLinesCache;
}

let septicLinesCache: CustomAhspComponent[] | null | undefined;
/**
 * Septic tank rumah: tangki pabrikasi 1000 liter (HSD resmi
 * Rp3.605.000/buah) + sumur resapan cermin komponen AHSP 6.2.4.1
 * (galian, buis beton, ijuk, kerikil, tutup beton bertulang, pipa
 * PVC Ø4") + galian/urugan lubang tangki (koefisien asumsi estimasi,
 * dinyatakan di basis slot). Item STP 6.2.1.6 tidak dipakai — cacat
 * data (lihat DEFECTIVE_AHSP_CODES); STP resmi 6.2.1.1 tetap tersedia
 * untuk gedung lewat jalur katalog biasa.
 */
function septicTankLines(): CustomAhspComponent[] | null {
  if (septicLinesCache === undefined) {
    const sumur = mirrorAhspLines('6.2.4.1', { expandGenericBeton: true });
    septicLinesCache = sumur
      ? [
          { resourceName: 'Septic tank pabrikasi 1000 liter', resourceType: 'material', coefficient: 1, unit: 'buah' },
          ...sumur,
          { resourceName: 'Galian tanah biasa', resourceType: 'material', coefficient: 1.6, unit: 'm3' },
          { resourceName: 'Urukan Tanah', resourceType: 'material', coefficient: 0.5, unit: 'm3' },
        ]
      : null;
  }
  return septicLinesCache;
}

/* ------------------------------------------------------------------ */
/* Template sintetis + generasi engine                                */
/* ------------------------------------------------------------------ */

interface Slot {
  id: string;
  wbs: string;
  name: string;
  unit: string;
  /** Volume per unit (m³/m²/m'/titik/unit) — rumus × unit_count. */
  volumePerUnit: number;
  query: string;
  excludeWords?: string[];
  preferIncludes?: string;
  basis: string;
  /**
   * Komposisi kustom (Katalog 2026-12-05): bila terisi, slot TIDAK
   * memilih item katalog — harga dirakit komposer dari baris-baris
   * ini (kind CUSTOM_COMPOSED, basis biaya langsung) dan nama item
   * memakai `custom.name`.
   */
  custom?: { name: string; lines: CustomAhspComponent[] };
}

function houseSlots(g: HouseGeometry, ctx: UniversalIntakeContext): Slot[] {
  const spec = ctx.customSpec;
  const slots: Slot[] = [];
  const add = (s: Slot) => slots.push(s);
  // I. Persiapan
  add({ id: 'bouwplank', wbs: 'I. PEKERJAAN PERSIAPAN', name: 'Pengukuran dan pemasangan bouwplank', unit: "m'", volumePerUnit: r2(g.perimeterM + 4), query: 'bouwplank', basis: `keliling bangunan ${fmt(g.perimeterM)} m + 4 m cadangan sudut` });
  // Katalog 2026-12-05: kueri memakai istilah judul katalog resmi
  // ("Pembersihan dan pengupasan permukaan tanah") — kueri lama
  // 'pembersihan lahan' hanya cocok 1 istilah sehingga ditolak
  // gerbang relevansi slot padahal item 1.1.3.1 berharga penuh.
  add({ id: 'pembersihan', wbs: 'I. PEKERJAAN PERSIAPAN', name: 'Pembersihan lahan', unit: 'm2', volumePerUnit: g.landPerUnitM2 ?? g.footprintM2, query: 'pembersihan pengupasan permukaan tanah', basis: g.landPerUnitM2 ? `luas lahan per unit ${fmt(g.landPerUnitM2)} m²` : 'luas tapak (lahan tidak disebut)' });
  // II. Tanah & pondasi — penampang berlabel asumsi
  const galianVol = r2(g.foundationLengthM * 0.8 * 0.8);
  add({ id: 'galian', wbs: 'II. PEKERJAAN TANAH & PONDASI', name: 'Galian tanah pondasi', unit: 'm3', volumePerUnit: galianVol, query: 'penggalian tanah biasa pondasi', excludeWords: ['rawa', 'sungai', 'lumpur'], basis: `panjang pondasi ${fmt(g.foundationLengthM)} m × lebar 0,8 m × dalam 0,8 m (asumsi penampang galian)` });
  const pondasiVol = r2(g.foundationLengthM * 0.36);
  add({ id: 'pondasi', wbs: 'II. PEKERJAAN TANAH & PONDASI', name: 'Pondasi batu kali', unit: 'm3', volumePerUnit: pondasiVol, query: 'pondasi batu kali', basis: `panjang ${fmt(g.foundationLengthM)} m × penampang trapesium 0,36 m² (atas 0,3 m, bawah 0,6 m, tinggi 0,8 m — asumsi)` });
  add({ id: 'urugan', wbs: 'II. PEKERJAAN TANAH & PONDASI', name: 'Urugan tanah kembali', unit: 'm3', volumePerUnit: r2(galianVol - pondasiVol), query: 'urukan kembali galian', basis: 'volume galian dikurangi volume pondasi' });
  add({ id: 'pasir-urug', wbs: 'II. PEKERJAAN TANAH & PONDASI', name: 'Urugan pasir bawah lantai', unit: 'm3', volumePerUnit: r2(g.floorAreaM2 * 0.05), query: 'urukan pasir', basis: `luas lantai ${fmt(g.floorAreaM2)} m² × tebal 0,05 m (asumsi)` });
  // III. Struktur beton bertulang — penampang & rasio berlabel asumsi
  const sloofVol = r2(g.foundationLengthM * 0.15 * 0.2);
  const ringVol = r2((g.perimeterM + g.interiorWallLengthM) * 0.15 * 0.2);
  const kolomVol = r2(g.columnCount * 0.15 * 0.15 * g.wallHeightM);
  add({ id: 'sloof', wbs: 'III. PEKERJAAN STRUKTUR', name: 'Beton sloof 15/20', unit: 'm3', volumePerUnit: sloofVol, query: 'beton mutu 21', preferIncludes: '21', basis: `panjang pondasi ${fmt(g.foundationLengthM)} m × penampang 0,15×0,20 m (asumsi)` });
  add({ id: 'kolom', wbs: 'III. PEKERJAAN STRUKTUR', name: 'Beton kolom praktis 15/15', unit: 'm3', volumePerUnit: kolomVol, query: 'beton mutu 21', preferIncludes: '21', basis: `${g.columnCount} kolom × 0,15×0,15 m × tinggi ${fmt(g.wallHeightM)} m (asumsi)` });
  add({ id: 'ring', wbs: 'III. PEKERJAAN STRUKTUR', name: 'Beton ring balok 15/20', unit: 'm3', volumePerUnit: ringVol, query: 'beton mutu 21', preferIncludes: '21', basis: `panjang dinding ${(fmt(g.perimeterM + g.interiorWallLengthM))} m × penampang 0,15×0,20 m (asumsi)` });
  const besiKg = r2(sloofVol * 90 + ringVol * 90 + kolomVol * 110);
  add({ id: 'pembesian', wbs: 'III. PEKERJAAN STRUKTUR', name: 'Pembesian struktur', unit: 'kg', volumePerUnit: besiKg, query: 'penulangan', basis: `rasio asumsi: sloof & ring balok 90 kg/m³, kolom 110 kg/m³ beton` });
  const bekisting = r2(g.foundationLengthM * 2 * 0.2 + g.columnCount * 4 * 0.15 * g.wallHeightM + (g.perimeterM + g.interiorWallLengthM) * 2 * 0.2);
  add({ id: 'bekisting', wbs: 'III. PEKERJAAN STRUKTUR', name: 'Bekisting struktur', unit: 'm2', volumePerUnit: bekisting, query: 'bekisting balok kolom', basis: 'luas permukaan sloof, kolom, dan ring balok (asumsi bekisting 2 sisi balok, 4 sisi kolom)' });
  // IV. Dinding & plesteran
  add({ id: 'dinding', wbs: 'IV. PEKERJAAN DINDING & PLESTERAN', name: 'Pasangan dinding bata ringan 10 cm', unit: 'm2', volumePerUnit: g.wallNetM2, query: 'dinding bata ringan 10 cm', basis: `luas dinding kotor ${fmt(g.wallGrossM2)} m² − bukaan ${fmt(g.openingsM2)} m²` });
  add({ id: 'plesteran', wbs: 'IV. PEKERJAAN DINDING & PLESTERAN', name: 'Plesteran dinding', unit: 'm2', volumePerUnit: r2(g.wallNetM2 * 2), query: 'plesteran 1sp 4pp', basis: '2 sisi dinding bersih (dalam + luar)' });
  add({ id: 'acian', wbs: 'IV. PEKERJAAN DINDING & PLESTERAN', name: 'Acian dinding', unit: 'm2', volumePerUnit: r2(g.wallNetM2 * 2), query: 'acian', basis: '2 sisi dinding bersih' });
  // V. Atap
  const roofName = spec.roofType ?? 'Penutup atap spandek pasir';
  const roofQuery = /genteng metal/.test(roofName)
    ? 'genteng metal'
    : /genteng tanah|keramik/.test(roofName)
      ? 'atap genteng tanah liat'
      : 'atap metal lembaran';
  const isSpandek = /spandek/.test(roofName);
  const spandekLines = isSpandek ? spandekPasirLines() : null;
  const roofBasis = isSpandek && spandekLines
    ? `luas bidang atap ${fmt(g.roofAreaM2)} m² — komposisi kustom cermin koefisien AHSP 3.1.3.7 dengan material HSD resmi "Atap metal berpasir" Rp112.500/m² (SE 47/2026; sama dengan harga "Atap metal lembaran"); SE 47/2026 tidak menerbitkan item AHSP spandek sehingga item berlabel komposisi kustom (biaya langsung), bukan harga resmi AHSP`
    : isSpandek
      ? `luas bidang atap ${fmt(g.roofAreaM2)} m² — katalog AHSP tidak memuat item spandek pasir khusus; dipakai AHSP atap metal lembaran terdekat dan dinyatakan sebagai substitusi`
      : `luas bidang atap ${fmt(g.roofAreaM2)} m²`;
  add({ id: 'rangka-atap', wbs: 'V. PEKERJAAN ATAP', name: 'Rangka atap baja ringan', unit: 'm2', volumePerUnit: g.roofAreaM2, query: 'rangka atap baja ringan', basis: `luas bidang atap ${fmt(g.roofAreaM2)} m² (kemiringan 30° asumsi)` });
  add({
    id: 'penutup-atap', wbs: 'V. PEKERJAAN ATAP', name: roofName, unit: 'm2', volumePerUnit: g.roofAreaM2, query: roofQuery, basis: roofBasis,
    ...(spandekLines
      ? { custom: { name: 'Pemasangan 1 m2 spandek pasir (atap metal berpasir)', lines: spandekLines } }
      : {}),
  });
  add({ id: 'nok', wbs: 'V. PEKERJAAN ATAP', name: 'Nok atap', unit: "m'", volumePerUnit: g.ridgeLengthM, query: 'nok atap', basis: `panjang bubungan = panjang bangunan ${fmt(g.ridgeLengthM)} m` });
  add({ id: 'lisplang', wbs: 'V. PEKERJAAN ATAP', name: 'Lisplang', unit: "m'", volumePerUnit: r2(2 * (g.lengthM + 0.6) + 2 * (g.widthM + 1.2)), query: 'lisplank', basis: 'keliling tepi atap termasuk overstek (asumsi)' });
  // VI. Lantai, plafon, pintu & jendela
  add({ id: 'keramik-lantai', wbs: 'VI. PEKERJAAN LANTAI, PLAFON, PINTU & JENDELA', name: 'Lantai keramik', unit: 'm2', volumePerUnit: g.floorAreaM2, query: 'lantai keramik 40x40', basis: `luas lantai ${fmt(g.floorAreaM2)} m² (tapak ${fmt(g.footprintM2)} + teras ${fmt(g.terraceM2)})` });
  add({ id: 'plafon', wbs: 'VI. PEKERJAAN LANTAI, PLAFON, PINTU & JENDELA', name: 'Plafon', unit: 'm2', volumePerUnit: g.footprintM2, query: 'plafon gypsum', basis: `luas tapak ${fmt(g.footprintM2)} m²` });
  add({ id: 'pintu-panel', wbs: 'VI. PEKERJAAN LANTAI, PLAFON, PINTU & JENDELA', name: 'Daun pintu panel kayu (utama + kamar)', unit: 'm2', volumePerUnit: r2(0.9 * 2.1 + g.bedrooms * 0.8 * 2.1), query: 'daun pintu panel', basis: `pintu utama 0,9×2,1 m + ${g.bedrooms} pintu kamar 0,8×2,1 m (asumsi bukaan; AHSP daun pintu per m²)` });
  add({ id: 'pintu-km', wbs: 'VI. PEKERJAAN LANTAI, PLAFON, PINTU & JENDELA', name: 'Pintu kamar mandi PVC', unit: 'm2', volumePerUnit: r2(g.bathrooms * 0.7 * 2.0), query: 'pintu lipat pvc', basis: `${g.bathrooms} pintu KM 0,7×2,0 m (asumsi bukaan)` });
  add({ id: 'jendela', wbs: 'VI. PEKERJAAN LANTAI, PLAFON, PINTU & JENDELA', name: 'Jendela kaca', unit: 'm2', volumePerUnit: r2((g.bedrooms * 2 + g.livingRooms * 2) * 1.2 * 1.5), query: 'jendela kaca', basis: `${g.bedrooms * 2 + g.livingRooms * 2} jendela 1,2×1,5 m (2 per kamar tidur + 2 ruang keluarga, asumsi bukaan)` });
  // VII. Finishing
  add({ id: 'cat-dinding', wbs: 'VII. PEKERJAAN FINISHING', name: 'Pengecatan dinding', unit: 'm2', volumePerUnit: r2(g.wallNetM2 * 2), query: 'pengecatan tembok', basis: '2 sisi dinding bersih' });
  add({ id: 'cat-plafon', wbs: 'VII. PEKERJAAN FINISHING', name: 'Pengecatan plafon', unit: 'm2', volumePerUnit: g.footprintM2, query: 'pengecatan plafon', basis: `luas plafon ${fmt(g.footprintM2)} m²` });
  add({ id: 'keramik-dinding-km', wbs: 'VII. PEKERJAAN FINISHING', name: 'Keramik dinding kamar mandi', unit: 'm2', volumePerUnit: r2(g.bathrooms * 2 * 2 * 1.8), query: 'dinding keramik', excludeWords: ['artistik'], basis: `per KM: dinding 2×2 m setinggi 1,8 m (asumsi ukuran KM)` });
  // VIII. Sanitair
  add({ id: 'kloset', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Kloset', unit: 'unit', volumePerUnit: g.bathrooms, query: 'kloset', basis: `${g.bathrooms} kamar mandi` });
  add({ id: 'wastafel', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Wastafel', unit: 'unit', volumePerUnit: g.bathrooms, query: 'wastafel', basis: `${g.bathrooms} kamar mandi` });
  add({ id: 'shower', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Shower set', unit: 'unit', volumePerUnit: g.bathrooms, query: 'shower', basis: `${g.bathrooms} kamar mandi` });
  add({ id: 'floor-drain', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Floor drain', unit: 'unit', volumePerUnit: g.bathrooms, query: 'floor drain', basis: `${g.bathrooms} kamar mandi` });
  add({ id: 'pipa-bersih', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Pipa air bersih', unit: "m'", volumePerUnit: 25, query: 'pipa pvc', basis: 'panjang asumsi 25 m per unit (instalasi dalam rumah)' });
  add({ id: 'pipa-kotor', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Pipa air kotor', unit: "m'", volumePerUnit: 20, query: 'pipa pvc', basis: 'panjang asumsi 20 m per unit' });
  const septicLines = septicTankLines();
  add({
    id: 'septic', wbs: 'VIII. PEKERJAAN SANITAIR', name: 'Septic tank', unit: 'unit', volumePerUnit: 1, query: 'septic tank', excludeWords: ['roof tank', 'rof tank', 'tandon'],
    basis: septicLines
      ? '1 per unit rumah — komposisi kustom: septic tank pabrikasi 1000 liter (HSD resmi SE 47/2026 Rp3.605.000/buah) + sumur resapan cermin komponen AHSP 6.2.4.1 (galian, buis beton dia. 80 cm, ijuk, kerikil, tutup beton bertulang, pipa PVC dia. 4"); beton tutup diuraikan ke bahan beton f\'c 21 MPa (AHSP 2.2.1.4.6) karena nama generik "Beton" tidak dapat diikat harga by-name; galian lubang tangki 1,6 m³ + urugan kembali 0,5 m³ adalah asumsi estimasi'
      : '1 per unit rumah',
    ...(septicLines
      ? { custom: { name: 'Septic tank pabrikasi 1000 L + sumur resapan', lines: septicLines } }
      : {}),
  });
  // IX. Elektrikal
  const titikLampu = g.bedrooms + g.bathrooms + g.livingRooms + 3;
  add({ id: 'titik-lampu', wbs: 'IX. PEKERJAAN ELEKTRIKAL', name: 'Titik lampu', unit: 'titik', volumePerUnit: titikLampu, query: 'titik lampu instalasi', basis: `1 per ruang + 3 titik tambahan teras/dapur (asumsi): ${titikLampu} titik` });
  add({ id: 'stop-kontak', wbs: 'IX. PEKERJAAN ELEKTRIKAL', name: 'Stop kontak', unit: 'unit', volumePerUnit: g.bedrooms * 2 + g.livingRooms * 2 + 2, query: 'stop kontak', basis: '2 per kamar tidur + 2 ruang keluarga + 2 dapur (asumsi)' });
  add({ id: 'saklar', wbs: 'IX. PEKERJAAN ELEKTRIKAL', name: 'Saklar', unit: 'unit', volumePerUnit: titikLampu, query: 'saklar', basis: '1 per titik lampu (asumsi)' });
  add({ id: 'mcb', wbs: 'IX. PEKERJAAN ELEKTRIKAL', name: 'Box MCB / panel', unit: 'unit', volumePerUnit: 1, query: 'mcb box panel', basis: '1 per unit rumah' });
  add({ id: 'kabel', wbs: 'IX. PEKERJAAN ELEKTRIKAL', name: 'Kabel instalasi', unit: "m'", volumePerUnit: 80, query: 'kabel nyy 4 mm', basis: 'panjang asumsi 80 m per unit' });
  // X. Pekerjaan luar (hanya yang tersirat: teras sudah di lantai)
  add({ id: 'rabat', wbs: 'X. PEKERJAAN LUAR', name: 'Rabat beton keliling bangunan', unit: 'm3', volumePerUnit: r2(g.perimeterM * 0.6 * 0.05), query: 'beton mutu', preferIncludes: '7,5', basis: `keliling ${fmt(g.perimeterM)} m × lebar 0,6 m × tebal 0,05 m beton mutu rendah (asumsi)` });
  return slots;
}

export interface ComposedHouseResult {
  draft: UniversalDraft;
  geometry: HouseGeometry;
  perUnitTotal: number | null;
  clusterTotal: number | null;
  unpricedSlots: string[];
}

/**
 * Susun draft RAB rumah/klaster dari konteks intake. Mengembalikan
 * null bila geometri tidak dapat diturunkan (tidak ada dimensi/luas).
 */
export function buildComposedHouseDraft(
  ctx: UniversalIntakeContext,
  opts?: { projectId?: string | null },
): ComposedHouseResult | null {
  const g = composeHouseGeometry(ctx);
  if (!g) return null;
  const slots = houseSlots(g, ctx);
  const unpricedSlots: string[] = [];
  const components: ConstructionComponentTemplate[] = slots.map((s, i) => {
    // Slot komposisi kustom (spandek pasir, septic tank) tidak memilih
    // item katalog: harganya dirakit komposer dari baris komponen
    // ber-provenance; komposisi yang tidak FULL tetap tercatat belum
    // ber-harga (jumlah parsial tidak pernah dipakai).
    const pick = s.custom ? null : pickAhspForSlot(s.query, s.unit, s.excludeWords ?? [], s.preferIncludes);
    if (s.custom) {
      const composed = composeCustomAhspPrice(s.custom.lines);
      if (composed.status !== 'FULL') unpricedSlots.push(s.custom.name);
    } else if (!pick) {
      unpricedSlots.push(s.name);
    }
    return {
      id: `comp-${s.id}`,
      name: s.custom ? s.custom.name : pick ? pick.name : s.name,
      category: s.wbs,
      unit: s.unit === 'm2' ? 'm²' : s.unit === 'm3' ? 'm³' : s.unit,
      calculationRule: `${s.volumePerUnit} * unit_count`,
      variables: ['unit_count'],
      ahspCode: pick?.code,
      ahspName: pick?.name,
      ...(s.custom ? { customComposition: s.custom.lines } : {}),
      description: `Volume per unit ${fmt(s.volumePerUnit)} ${s.unit} × ${g.unitCount} unit. Basis: ${s.basis}.${s.custom ? ' Harga: komposisi kustom (jumlah biaya langsung komponen ter-resolve di master harga 2026), bukan harga resmi AHSP.' : ''}`,
      wbsCode: s.wbs.split('.')[0],
    };
  });
  const parameters: TemplateParameter[] = [
    { id: 'p-unit-count', key: 'unit_count', label: 'Jumlah unit identik', type: 'NUMBER', unit: 'unit', required: true, defaultValue: g.unitCount, min: 1, group: 'dimensions' },
    { id: 'p-footprint', key: 'building_area', label: 'Luas tapak per unit', type: 'NUMBER', unit: 'm2', required: true, defaultValue: g.footprintM2, min: 1, group: 'dimensions' },
    { id: 'p-floor-area', key: 'floor_area', label: 'Luas lantai per unit (tapak + teras)', type: 'NUMBER', unit: 'm2', required: false, defaultValue: g.floorAreaM2, min: 1, group: 'dimensions' },
  ];
  const template: RabTemplate = {
    id: 'CUSTOM-HOUSE-COMPOSITION',
    name: g.unitCount > 1
      ? `Komposisi RAB rumah dari spesifikasi — klaster ${g.unitCount} unit identik`
      : 'Komposisi RAB rumah dari spesifikasi',
    category: 'RUMAH_TINGGAL',
    subcategory: 'Komposisi Kustom',
    description:
      `RAB disusun dari spesifikasi terkonfirmasi (denah ${fmt(g.widthM)} × ${fmt(g.lengthM)} m, ` +
      `${g.bedrooms}KT/${g.bathrooms}KM/${g.livingRooms}RK, tinggi dinding ${fmt(g.wallHeightM)} m` +
      `${g.terraceM2 > 0 ? `, teras ${fmt(g.terraceM2)} m²` : ''}) — volume diturunkan dari dimensi, ` +
      'item dari katalog AHSP resmi, total dihitung engine EZRAB.',
    parameters,
    components,
    assumptions: g.assumptions,
    exclusions: [
      'Pagar dan carport tidak termasuk (tidak diminta).',
      'Sambungan utilitas kawasan (listrik PLN baru, PDAM, jalan lingkungan) tidak termasuk.',
      'Pekerjaan tanah urug lahan di luar tapak tidak termasuk.',
    ],
    metadata: {
      source: 'EZRAB_OFFICIAL',
      version: '1.0',
      author: 'EZRAB — komposisi dari spesifikasi pengguna',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  } as RabTemplate;
  const service = RabTemplateService.getInstance();
  const generation = service.generateRabFromTemplate(
    template,
    { unit_count: g.unitCount, building_area: g.footprintM2, floor_area: g.floorAreaM2 },
    opts?.projectId ?? undefined,
    'PROFESSIONAL',
  );
  const perUnitGeneration = g.unitCount > 1
    ? service.generateRabFromTemplate(
        template,
        { unit_count: 1, building_area: g.footprintM2, floor_area: g.floorAreaM2 },
        opts?.projectId ?? undefined,
        'PROFESSIONAL',
      )
    : generation;

  const spec = extractUniversalSpec(ctx.combinedText);
  spec.floors = ctx.floors ?? 1;
  spec.floorsExplicit = ctx.floors != null;
  spec.buildingWidthM = g.widthM;
  spec.buildingLengthM = g.lengthM;
  spec.footprintM2 = g.footprintM2;
  spec.areaM2 = g.floorAreaM2;
  spec.landAreaM2 = ctx.landAreaM2;
  spec.count = g.unitCount;
  // Fungsi spek ditegaskan dari konteks intake (rumah/perumahan) —
  // ekstraksi teks mentah dapat membaca kata "gedung" pada NAMA
  // proyek sebagai fungsi gedung; konteks intake sudah menyaringnya.
  spec.functionId = 'rumah';
  spec.functionLabel = g.unitCount > 1 ? 'Perumahan (klaster rumah tinggal)' : 'Rumah tinggal';
  spec.kindLabel = 'rumah';
  spec.classification = { primaryId: 'rumah', secondaryIds: [], isMulti: false };

  const gedungScope = SCOPE_GROUPS.find((s) => s.id === 'gedung') ?? SCOPE_GROUPS[0];
  const part: DraftPart = {
    scope: gedungScope,
    template,
    // State komposisi ikut tersimpan agar revisi sesudah draft tidak
    // kehilangan fakta yang tidak dapat diekstrak ulang dari teks
    // (teras 4,5 m² dari angka telanjang, pilihan struktur "no 1").
    evaluatedParams: {
      unit_count: g.unitCount,
      building_area: g.footprintM2,
      floor_area: g.floorAreaM2,
      terrace_area: g.terraceM2,
      // Hanya nilai TERKONFIRMASI pengguna yang disimpan sebagai fakta
      // revisi; default geometri (tinggi 3,2, 3KT/1KM) adalah asumsi
      // berlabel dan tidak boleh memblokir koreksi pengguna berikutnya.
      wall_height: ctx.customSpec.wallHeightM,
      bedrooms: ctx.customSpec.bedrooms,
      bathrooms: ctx.customSpec.bathrooms,
      living_rooms: ctx.customSpec.livingRooms,
      roof_type: ctx.customSpec.roofType,
      structure_type: ctx.customSpec.structureType,
      dimensions_text: ctx.dimensionsText,
    },
    generation,
    removedKeys: [],
    manualPrices: {},
    ...(g.unitCount > 1 ? { buildingId: 'unit-tipikal', sectionKind: 'building' as const } : {}),
  };
  const assumptions = [
    `Denah per unit ${fmt(g.widthM)} × ${fmt(g.lengthM)} m (tapak ${fmt(g.footprintM2)} m²${g.terraceM2 > 0 ? ` + teras ${fmt(g.terraceM2)} m² = luas lantai ${fmt(g.floorAreaM2)} m²` : ''}).`,
    g.unitCount > 1
      ? `Klaster ${g.unitCount} unit identik: volume tiap item = volume per unit × ${g.unitCount}; subtotal per unit dihitung engine terpisah.`
      : 'Satu unit rumah.',
    ...g.assumptions,
    'Penampang struktur (pondasi batu kali trapesium 0,36 m², sloof 15/20, kolom 15/15, ring balok 15/20) dan rasio pembesian adalah ASUMSI estimasi rumah 1 lantai — bukan hasil perhitungan struktur; wajib diverifikasi perencana struktur sebelum pelaksanaan.',
    ...(unpricedSlots.length > 0
      ? [`Item tanpa harga katalog (ditandai "harga belum tersedia", tidak masuk total): ${unpricedSlots.join(', ')}.`]
      : []),
  ];
  const draft: UniversalDraft = {
    id: `draft-composed-${Date.now()}`,
    title: ctx.projectName ?? (g.unitCount > 1 ? `Perumahan ${g.unitCount} unit` : 'Rumah tinggal'),
    spec,
    parts: [part],
    assumptions,
    warnings: [],
    changes: [],
    versions: [],
    version: 1,
    createdAt: new Date().toISOString(),
    lastTransfer: null,
    ...(g.unitCount > 1
      ? {
          buildings: [
            {
              id: 'unit-tipikal',
              label: `Unit tipikal (×${g.unitCount})`,
              categoryId: 'rumah',
              floors: ctx.floors ?? 1,
              floorFunctions: [],
              lengthM: g.lengthM,
              widthM: g.widthM,
              buildingAreaM2: g.floorAreaM2,
              sourceText: ctx.combinedText.slice(0, 240),
              spanText: null,
            },
          ],
        }
      : {}),
  } as UniversalDraft;
  finalizeComposedDraft(draft, opts?.projectId ?? null);
  const totals = computeTotals(draft);
  const perUnitTotal = perUnitGeneration
    ? perUnitGeneration.items.reduce(
        (sum, it) => sum + (it.priceStatus === 'PRICE_UNRESOLVED' ? 0 : (it.volume ?? 0) * (it.unitPrice ?? 0)),
        0,
      )
    : null;
  // Fix29 minor: subtotal per unit DICETAK sebagai angka (bukan hanya
  // dinyatakan "dihitung engine") — asumsi klaster diperbarui sesudah
  // total engine diketahui.
  if (g.unitCount > 1 && perUnitTotal != null) {
    const rpFmt = (n: number) => `Rp${Math.round(n).toLocaleString('id-ID')}`;
    assumptions[1] =
      `Klaster ${g.unitCount} unit identik: volume tiap item = volume per unit × ${g.unitCount}; ` +
      `subtotal per unit ${rpFmt(r2(perUnitTotal))} × ${g.unitCount} unit = total klaster ${rpFmt(totals.estimatedTotal)}.`;
  }
  return {
    draft,
    geometry: g,
    perUnitTotal: perUnitTotal != null ? r2(perUnitTotal) : null,
    clusterTotal: totals.estimatedTotal,
    unpricedSlots,
  };
}
