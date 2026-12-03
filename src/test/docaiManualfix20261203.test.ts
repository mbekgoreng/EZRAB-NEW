/**
 * docaiManualfix20261203 — pin program perbaikan Document AI +
 * proyek-baru/manual (2026-12-03, bukti live Preview qdafz8owa).
 *
 * Cakupan pin di suite ini:
 *  A1 gerbang efektif: demo (paket simulasi Pro) membuka AI Document
 *     dengan kredit simulasi; paket simulasi Free/Starter terkunci
 *     dengan pesan; akun nyata (server) mengikuti matriks paket.
 *  A2 funnel: Surat Penawaran adalah pilihan nyata kategori
 *     Penawaran dan Tender.
 *  A3 contoh→draf: isian pengguna (nomor, tanggal, pihak, lokasi,
 *     waktu, nomor kontrak, instruksi) terbawa; yang kosong tetap
 *     berpenanda CONTOH.
 *  A4 surat tender: tanpa placeholder mentah/kalimat menggantung,
 *     masa berlaku dari data, kop dari identitas perusahaan pengguna.
 *  A6 preset pembuka formal: perubahan nyata terdaftar; keadaan
 *     sudah-lengkap = tidak ada perubahan (jujur).
 *  A7 konteks DocAI: total terformat Rp + basis berlabel; placeholder
 *     tak terisi tidak pernah tampil mentah.
 *  B1 kueri "pasangan bata" menemukan keluarga dinding bata.
 *  B4 validasi edit sel: ketikan tak sah terdeteksi sebelum commit.
 * Pin A5 (satu sumber total) ada di premiumDemoData; B1/B3 lengkap di
 * ahspPickerSearch.test.ts / lastWbsGroup.test.ts (vitest).
 *
 * Jalankan dari root repo: npx --yes tsx src/test/docaiManualfix20261203.test.ts
 */
import { resolveAiFeatureGate } from '../ai-credits/featureGate';
import { mockConsume, mockGetBalance, mockReset, mockSetPlan } from '../ai-credits/mockAdapter';
import { funnelChoicesFor } from '../ai-tools/document-ai/funnel';
import { TEMPLATE_META, applyUserDataToSampleHtml, resolveTemplate } from '../ai-tools/document-ai/docTemplates';
import { collectProjectContext } from '../ai-tools/document-ai/contextAdapter';
import {
  applyFormalOpeningPreset,
  buildTemplateContext,
  formatOfferValidity,
  omitUnresolvedPlaceholders,
  resolveTemplateVariables,
} from '../document-engine/templateEngine';
import { DOCUMENT_REGISTRY } from '../document-engine/registry';
import { EMPTY_MASTER_DATA } from '../document-engine/types';
import { searchAhspItems } from '../components/estimator/ahspPickerSearch';
import { officialAhspRepository } from '../data/nationalCostDatabase/officialAhspRepository';
import { validateCellEdit } from '../components/rab/rabCellEdit';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(detail ? `${name} — ${detail}` : name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/* ---------------- A1: gerbang efektif ---------------- */
console.log('== A1 — gerbang efektif Document AI ==');
{
  const demoPro = resolveAiFeatureGate('pro', 'ai-document', 'simulation');
  check('A1 demo (simulasi Pro): AI Document aktif + demoEnabled', demoPro.allowed && demoPro.demoEnabled && demoPro.lockedMessage === null);
  const demoStarter = resolveAiFeatureGate('starter', 'ai-document', 'simulation');
  check('A1 simulasi Starter: terkunci dengan pesan menyebut Starter', !demoStarter.allowed && (demoStarter.lockedMessage ?? '').includes('Starter'));
  const demoFree = resolveAiFeatureGate('free', 'ai-document', 'simulation');
  check('A1 simulasi Free: terkunci dengan pesan menyebut Free', !demoFree.allowed && (demoFree.lockedMessage ?? '').includes('Free'));
  const serverFree = resolveAiFeatureGate('free', 'ai-document', 'server');
  check('A1 akun nyata Free: tetap terkunci (matriks paket utuh)', !serverFree.allowed && !serverFree.demoEnabled);
  const serverPro = resolveAiFeatureGate('pro', 'ai-document', 'server');
  check('A1 akun nyata Pro: aktif tanpa flag demo', serverPro.allowed && !serverPro.demoEnabled);

  mockReset();
  check('A1 mock default demo = Pro (Mode Tes)', mockGetBalance().plan === 'pro');
  const before = mockGetBalance().total;
  check('A1 debit ai-document di demo Pro berhasil + saldo berkurang', mockConsume('ai-document', 50, 'pin A1') === true && mockGetBalance().total === before - 50);
  mockSetPlan('starter');
  check('A1 debit ai-document Starter ditolak, saldo utuh', mockConsume('ai-document', 50, 'pin A1 starter') === false && mockGetBalance().total === 5000);
  mockReset();
}

/* ---------------- A2: funnel Surat Penawaran ---------------- */
console.log('== A2 — funnel Surat Penawaran ==');
{
  const choices = funnelChoicesFor('penawaran-tender');
  check('A2 kategori Penawaran dan Tender punya pilihan Surat Penawaran', choices.some((c) => c.templateId === 'surat-penawaran'), `dapat ${choices.map((c) => c.templateId).join(',')}`);
  check('A2 meta template surat-penawaran ada + punya contoh (jalur template)', !!TEMPLATE_META['surat-penawaran']?.sampleHtml);
}

/* ---------------- A3: contoh menggabung isian pengguna ---------------- */
console.log('== A3 — Buat dari Contoh menggabung isian pengguna ==');
{
  const baseMeta = TEMPLATE_META['berita-acara'];
  const meta = resolveTemplate(baseMeta, baseMeta.subtypes?.[0]?.id);
  const sample = meta.sampleHtml ?? '';
  check('A3 contoh berita acara tersedia', sample.length > 0);
  const merged = applyUserDataToSampleHtml(
    sample,
    meta,
    {
      nomorDokumen: '045/BA/XII/2026',
      tanggalDokumen: '2026-12-03',
      pihakPertama: 'Budi Santoso, ST',
      pihakKedua: 'Sari Dewi',
      lokasi: 'Jl. Merdeka No. 8, Probolinggo',
      waktu: '09.30 WIB',
      nomorKontrak: '012/SPK/2026',
    },
    { instruction: 'Pekerjaan pondasi selesai 100%.' },
  );
  check('A3 nomor pengguna terbawa, dummy hilang', merged.html.includes('045/BA/XII/2026') && !merged.html.includes('001/BAST/CONTOH'));
  check('A3 tanggal pengguna terbawa (3 Desember 2026)', merged.html.includes('3 Desember 2026') && !merged.html.includes('22-10-2026'));
  check('A3 pihak pertama/kedua pengguna terbawa', merged.html.includes('Budi Santoso, ST') && merged.html.includes('Sari Dewi'));
  check('A3 lokasi pengguna terbawa', merged.html.includes('Jl. Merdeka No. 8, Probolinggo'));
  check('A3 waktu pengguna terbawa (pukul 09.30 WIB)', merged.html.includes('pukul 09.30 WIB'));
  check('A3 nomor kontrak pengguna terbawa', merged.html.includes('012/SPK/2026') && !merged.html.includes('045/SPK/CONTOH'));
  check('A3 instruksi pengguna terbawa sebagai uraian berlabel', merged.html.includes('Uraian dari pengguna:') && merged.html.includes('Pekerjaan pondasi selesai 100%.'));

  const blank = applyUserDataToSampleHtml(sample, meta, {}, {});
  check('A3 tanpa isian: banner CONTOH tetap + field wajib tercatat masih contoh', blank.html.includes('CONTOH') && blank.exampleLabels.length > 0);
  check('A3 tanpa isian: tidak ada label terapan palsu', blank.appliedLabels.length === 0);
}

/* ---------------- A4: surat penawaran tender ---------------- */
console.log('== A4 — surat penawaran tanpa placeholder mentah ==');
{
  const offer = DOCUMENT_REGISTRY.find((d) => d.id === 'offer-letter');
  check('A4 definisi offer-letter ada', !!offer?.templateBody);
  const master = {
    ...EMPTY_MASTER_DATA,
    projectName: 'Pembangunan Gedung Uji',
    location: 'Probolinggo',
    companyName: 'PT Uji Sejahtera',
    companyAddress: 'Jl. Uji No. 1',
    duration: '',
  };
  const ctx = buildTemplateContext({ master, rabItems: [] }, {});
  const resolved = resolveTemplateVariables(offer!.templateBody!, ctx);
  check('A4 tanpa placeholder [recipient.…] mentah', !/\[recipient\./.test(resolved.text), resolved.text.slice(0, 200));
  check('A4 tanpa kurung kurawal mentah', !resolved.text.includes('{{'));
  check('A4 tanpa kalimat menggantung "selama —"', !resolved.text.includes('selama —'));
  check('A4 tanpa "Hormat kami, —"', !resolved.text.includes('Hormat kami, —'));
  check('A4 kop badan surat = perusahaan master', resolved.text.includes('PT Uji Sejahtera'));
  check('A4 masa berlaku tidak dikunci 60 hari saat belum diisi', !resolved.text.includes('60 (enam puluh)'));

  const ctx2 = buildTemplateContext({ master, rabItems: [] }, { 'offer.validityDays': '45', 'company.name': 'PT Kop Pilihan Pengguna' });
  const resolved2 = resolveTemplateVariables(offer!.templateBody!, ctx2);
  check('A4 masa berlaku dari data: 45 (empat puluh lima) hari kalender', resolved2.text.includes('45 (empat puluh lima) hari kalender'));
  check('A4 kop pengguna (company.name) menang atas master', resolved2.text.includes('PT Kop Pilihan Pengguna'));
  check('A4 formatOfferValidity kosong untuk input tak sah', formatOfferValidity('') === '' && formatOfferValidity('abc') === '');
}

/* ---------------- A6: preset pembuka formal ---------------- */
console.log('== A6 — preset Draft Pembuka Formal ==');
{
  const first = applyFormalOpeningPreset({});
  check('A6 preset pada field kosong: 3 perubahan nyata terdaftar', first.changed.length === 3, `dapat ${first.changed.length}`);
  check('A6 nilai contoh dilabeli contoh', first.changed.some((c) => c.example));
  const second = applyFormalOpeningPreset(first.values);
  check('A6 preset pada keadaan lengkap: nol perubahan (jujur)', second.changed.length === 0);
  const partial = applyFormalOpeningPreset({ 'letter.number': '099/SPH/2026' });
  check('A6 nomor pengguna tidak ditimpa preset', partial.values['letter.number'] === '099/SPH/2026' && partial.changed.length === 2);
}

/* ---------------- A7: konteks + placeholder ---------------- */
console.log('== A7 — format konteks & placeholder ==');
{
  const fields = collectProjectContext(
    {
      id: 'p1',
      name: 'Proyek Uji',
      costSummary: { grandTotal: 1089879733, overheadPercent: 5, profitPercent: 5, taxPercent: 11 },
    } as never,
    null,
    { sources: { project: true, company: false } },
  );
  const total = fields.find((f) => f.fieldName === 'totalNilaiRab');
  check('A7 totalNilaiRab terformat Rp1.089.879.733', total?.value === 'Rp1.089.879.733', `dapat ${total?.value}`);
  const basis = fields.find((f) => f.fieldName === 'basisTotalRab');
  check('A7 basisTotalRab menyebut komponen (overhead/profit/PPN)', !!basis && basis.value.includes('overhead 5%') && basis.value.includes('PPN 11%'), `dapat ${basis?.value}`);

  const cleaned = omitUnresolvedPlaceholders('Kepada Yth.\n{{recipient.position}}\nHormat kami,\n{{company.name}}');
  check('A7 baris placeholder murni dibuang bersih', !cleaned.includes('{{') && cleaned.includes('Kepada Yth.') && cleaned.includes('Hormat kami,'));
  const sentence = omitUnresolvedPlaceholders('Waktu pelaksanaan pekerjaan selama {{project.duration}} terhitung sejak SPMK. Penawaran ini berlaku 30 hari.');
  check('A7 kalimat ber-placeholder dibuang, kalimat lain utuh', !sentence.includes('{{') && sentence.includes('Penawaran ini berlaku 30 hari.'));
}

/* ---------------- B1: kueri pasangan bata ---------------- */
console.log('== B1 — kueri AHSP sehari-hari ==');
{
  const catalog = officialAhspRepository.getActiveOfficialAhsp();
  const res = searchAhspItems(catalog, 'pasangan bata', { buildingType: 'Rumah Tinggal' });
  const top5 = res.slice(0, 5);
  check('B1 "pasangan bata" menemukan keluarga dinding bata 3.6.1.x di 5 teratas', top5.some((i) => i.code.startsWith('3.6.1.')), `dapat ${top5.map((i) => i.code).join(',')}`);
  check('B1 "pasangan bata": bongkar tidak mengalahkan pemasangan di 3 teratas', !res.slice(0, 3).some((i) => /bongkar/i.test(i.name)), `dapat ${res.slice(0, 3).map((i) => i.name).join(' | ')}`);
}

/* ---------------- B4: validasi edit sel ---------------- */
console.log('== B4 — validasi commit edit sel ==');
{
  check('B4 volume kosong tidak sah + berpesan', !validateCellEdit('volume', '').ok);
  check('B4 volume "abc" tidak sah', !validateCellEdit('volume', 'abc').ok);
  check('B4 volume "12,5" sah', validateCellEdit('volume', '12,5').ok);
  check('B4 volume "0" eksplisit sah', validateCellEdit('volume', '0').ok);
  check('B4 harga kosong sah (pengosongan eksplisit)', validateCellEdit('unitPrice', '').ok);
  check('B4 harga "xyz" tidak sah', !validateCellEdit('unitPrice', 'xyz').ok);
  check('B4 kolom teks selalu lolos gerbang ini', validateCellEdit('description', 'apa pun').ok);
}

console.log(`\ndocaiManualfix20261203: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log('FAILURES:', failures.slice(0, 12));
  process.exit(1);
}
