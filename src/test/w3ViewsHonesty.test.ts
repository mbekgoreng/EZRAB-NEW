/**
 * W3 Views Honesty regression (2026-12-02) — kelompok VIEW:
 * project-source views tidak crash, tidak diam, tidak mengarang fakta.
 *
 *  - W3-08: JSA record lama tanpa `risk` tidak crash (guard + label '—').
 *  - W3-12: simpan whitespace-only gagal BERPESAN menyebut field
 *    (Equipment/Personnel/JSA/AHSP) — bukan return diam.
 *  - W3-13: kuantitas alat tidak meloncat ke 1 — state string, parse
 *    saat simpan, kosong/0/pecahan/negatif ditolak berpesan.
 *  - W3-15: prefill substantif tidak disimpan sebagai fakta — PIC/APD
 *    placeholder kosong, select risiko/kondisi/kepemilikan mulai dari
 *    opsi kosong; JSA tanpa risiko ditolak; kondisi/kepemilikan alat
 *    boleh kosong dan tampil '—'; gerbang hasMeaningfulJsaContent
 *    tidak dilonggarkan.
 *
 * Kontrak sumber dibuktikan dua arah: pola lama ada di snapshot
 * pra-perbaikan (~/workspace/snapshots/ezrab-rekonsiliasi-2026-12-02/tree)
 * dan pola baru ada di tree. Snapshot adalah bukti sesaat — bila
 * direktori snapshot sudah dibersihkan, cek snapshot dilewati dengan
 * catatan, kontrak tree tetap diasersi penuh.
 *
 * Run: npx --yes tsx src/test/w3ViewsHonesty.test.ts
 */
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { getJsaRiskDisplay } from '../components/project-source/ProjectJsaView';
import { parseEquipmentQuantity } from '../components/project-source/ProjectEquipmentView';
import { hasMeaningfulJsaContent } from '../project-data/contentChecks';

let pass = 0,
  fail = 0;
const check = (label: string, cond: boolean, detail: string) => {
  if (cond) {
    pass++;
    console.log(`  [PASS] ${label}`);
  } else {
    fail++;
    console.log(`  [FAIL] ${label} — ${detail}`);
  }
};

const here = dirname(fileURLToPath(import.meta.url));
const readTree = (rel: string) => readFileSync(join(here, '..', rel), 'utf8');
const SNAP_ROOT = join(
  homedir(),
  'workspace/snapshots/ezrab-rekonsiliasi-2026-12-02/tree',
);
const readSnap = (rel: string): string | null => {
  const p = join(SNAP_ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
};
const snapCheck = (label: string, rel: string, oldPattern: string) => {
  const snap = readSnap(rel);
  if (snap === null) {
    console.log(`  [SKIP] ${label} — snapshot tidak ada (bukti sesaat sudah dibersihkan)`);
    return;
  }
  check(label, snap.includes(oldPattern), `pola lama '${oldPattern}' tidak ditemukan di snapshot`);
};

const jsaSrc = readTree('components/project-source/ProjectJsaView.tsx');
const equipSrc = readTree('components/project-source/ProjectEquipmentView.tsx');
const personnelSrc = readTree('components/project-source/ProjectPersonnelView.tsx');
const ahspSrc = readTree('components/project-source/ProjectAhspView.tsx');

console.log('W3V-1 (W3-08): JSA tanpa risk tidak crash, tampil —');
{
  check(
    'tidak ada item.risk.toLowerCase() tanpa guard',
    !jsaSrc.includes('item.risk.toLowerCase()'),
    'pola crash lama masih ada',
  );
  check(
    'render memakai helper getJsaRiskDisplay(item.risk)',
    jsaSrc.includes('getJsaRiskDisplay(item.risk)') && jsaSrc.includes('riskDisplay.label'),
    'helper risiko tidak dipakai di render',
  );
  check(
    "helper meng-guard (risk || '')",
    jsaSrc.includes("(risk || '')"),
    'guard risiko tidak ditemukan',
  );
  let threw = false;
  let undefLabel = '';
  let undefTone = '';
  try {
    const d = getJsaRiskDisplay(undefined);
    undefLabel = d.label;
    undefTone = d.tone;
    getJsaRiskDisplay(null);
    getJsaRiskDisplay('');
  } catch {
    threw = true;
  }
  check('record tanpa risk tidak throw', !threw, 'helper melempar untuk risk kosong');
  check(
    "risk undefined → label '—' tone 'empty'",
    undefLabel === '—' && undefTone === 'empty',
    `dapat label='${undefLabel}' tone='${undefTone}'`,
  );
  check(
    "risk '' dan null → label '—'",
    getJsaRiskDisplay('').label === '—' && getJsaRiskDisplay(null).label === '—',
    'label kosong bukan —',
  );
  check(
    "'Tinggi' → tone high, label utuh",
    getJsaRiskDisplay('Tinggi').tone === 'high' && getJsaRiskDisplay('Tinggi').label === 'Tinggi',
    'klasifikasi Tinggi salah',
  );
  check(
    "'Rendah' → low, 'Sedang' → medium",
    getJsaRiskDisplay('Rendah').tone === 'low' && getJsaRiskDisplay('Sedang').tone === 'medium',
    'klasifikasi Rendah/Sedang salah',
  );
  snapCheck(
    'snapshot memuat pola crash lama item.risk.toLowerCase()',
    'src/components/project-source/ProjectJsaView.tsx',
    'item.risk.toLowerCase()',
  );
}

console.log('W3V-2 (W3-12): simpan whitespace-only gagal berpesan menyebut field');
{
  check(
    'Equipment: guard nama bersuara',
    equipSrc.includes("setSaveError('Nama alat wajib diisi.')"),
    'pesan nama alat tidak ditemukan',
  );
  check(
    'Equipment: guard diam lama hilang',
    !equipSrc.includes('if (!name.trim()) return;'),
    'return diam lama masih ada',
  );
  check(
    'Personnel: guard nama + jabatan bersuara',
    personnelSrc.includes("setSaveError('Nama lengkap wajib diisi.')") &&
      personnelSrc.includes("setSaveError('Jabatan / posisi wajib diisi.')"),
    'pesan personil tidak lengkap',
  );
  check(
    'Personnel: guard diam lama hilang',
    !personnelSrc.includes('if (!name.trim() || !position.trim()) return;'),
    'return diam lama masih ada',
  );
  check(
    'JSA: guard aktivitas/bahaya/pengendalian bersuara',
    jsaSrc.includes("setSaveError('Aktivitas pekerjaan wajib diisi.')") &&
      jsaSrc.includes("setSaveError('Potensi bahaya wajib diisi.')") &&
      jsaSrc.includes("setSaveError('Tindakan pengendalian wajib diisi.')"),
    'pesan JSA tidak lengkap',
  );
  check(
    'JSA: guard diam lama hilang',
    !jsaSrc.includes('if (!activity.trim() || !hazard.trim() || !control.trim()) return;'),
    'return diam lama masih ada',
  );
  check(
    'AHSP: guard kode/deskripsi bersuara',
    ahspSrc.includes("setSaveError('Kode AHSP wajib diisi.')") &&
      ahspSrc.includes("setSaveError('Uraian analisa pekerjaan wajib diisi.')"),
    'pesan AHSP tidak lengkap',
  );
  check(
    'AHSP: guard diam lama hilang',
    !ahspSrc.includes('if (!ahspCode.trim() || !description.trim() || !projectId) return;'),
    'return diam lama masih ada',
  );
  snapCheck(
    'snapshot Equipment memuat guard diam lama',
    'src/components/project-source/ProjectEquipmentView.tsx',
    'if (!name.trim()) return;',
  );
  snapCheck(
    'snapshot Personnel memuat guard diam lama',
    'src/components/project-source/ProjectPersonnelView.tsx',
    'if (!name.trim() || !position.trim()) return;',
  );
  snapCheck(
    'snapshot JSA memuat guard diam lama',
    'src/components/project-source/ProjectJsaView.tsx',
    'if (!activity.trim() || !hazard.trim() || !control.trim()) return;',
  );
  snapCheck(
    'snapshot AHSP memuat guard diam lama',
    'src/components/project-source/ProjectAhspView.tsx',
    'if (!ahspCode.trim() || !description.trim() || !projectId) return;',
  );
}

console.log('W3V-3 (W3-13): kuantitas alat tidak meloncat ke 1');
{
  check(
    "tidak ada lagi '|| 1' / '?? 1' kuantitas",
    !equipSrc.includes('|| 1') && !equipSrc.includes('?? 1'),
    'fallback 1 lama masih ada',
  );
  check(
    'state kuantitas string',
    equipSrc.includes("const [quantity, setQuantity] = useState('')"),
    'state kuantitas bukan string kosong',
  );
  check(
    'onChange menyimpan teks apa adanya (field bisa dikosongkan)',
    equipSrc.includes('setQuantity(e.target.value)'),
    'onChange kuantitas masih memaksa angka',
  );
  check(
    'simpan memakai hasil parse, bukan Number(quantity) || 1',
    equipSrc.includes('parseEquipmentQuantity(quantity)') &&
      equipSrc.includes('quantity: parsedQuantity.value') &&
      !equipSrc.includes('Number(quantity)'),
    'jalur simpan kuantitas tidak memakai parse',
  );
  check(
    "tampilan record lama: kosong → '—', nilai tersimpan apa adanya",
    equipSrc.includes("item.quantity == null ? '—'"),
    'tampilan kuantitas masih mengarang 1',
  );
  const errText = 'Jumlah harus bilangan bulat lebih dari 0';
  const empty = parseEquipmentQuantity('');
  check(
    "parse '' → error berpesan",
    !empty.ok && empty.error.includes(errText),
    `dapat ${JSON.stringify(empty)}`,
  );
  const zero = parseEquipmentQuantity('0');
  check("'0' → error", !zero.ok && zero.error.includes(errText), `dapat ${JSON.stringify(zero)}`);
  const frac = parseEquipmentQuantity('2.5');
  check("'2.5' → error", !frac.ok && frac.error.includes(errText), `dapat ${JSON.stringify(frac)}`);
  const neg = parseEquipmentQuantity('-3');
  check("'-3' → error", !neg.ok, `dapat ${JSON.stringify(neg)}`);
  const nan = parseEquipmentQuantity('abc');
  check("'abc' → error", !nan.ok, `dapat ${JSON.stringify(nan)}`);
  const three = parseEquipmentQuantity('3');
  check("'3' → 3", three.ok && three.value === 3, `dapat ${JSON.stringify(three)}`);
  const padded = parseEquipmentQuantity(' 4 ');
  check("' 4 ' → 4", padded.ok && padded.value === 4, `dapat ${JSON.stringify(padded)}`);
  snapCheck(
    'snapshot memuat onChange lama Number(e.target.value) || 1',
    'src/components/project-source/ProjectEquipmentView.tsx',
    'Number(e.target.value) || 1',
  );
}

console.log('W3V-4 (W3-15): prefill tidak disimpan sebagai fakta');
{
  check(
    "JSA tambah: tidak ada setRisk('Sedang') / PIC / APD karangan",
    !jsaSrc.includes("setRisk('Sedang')") &&
      !jsaSrc.includes("setResponsiblePerson('Petugas K3 Konstruksi')") &&
      !jsaSrc.includes("setPpe('Helm"),
    'prefill JSA lama masih ada',
  );
  check(
    'JSA tambah: risiko/PIC/APD mulai kosong (placeholder saja)',
    jsaSrc.includes("setRisk('')") &&
      jsaSrc.includes("setResponsiblePerson('')") &&
      jsaSrc.includes("setPpe('')"),
    'inisialisasi kosong JSA tidak ditemukan',
  );
  check(
    'JSA edit: nilai tersimpan apa adanya (kosong tetap kosong)',
    jsaSrc.includes("setRisk(item.risk || '')") && !jsaSrc.includes("item.risk || 'Sedang'"),
    'edit JSA masih mengarang Sedang',
  );
  check(
    'JSA select risiko punya opsi kosong — belum dipilih —',
    jsaSrc.includes('<option value="">— belum dipilih —</option>'),
    'opsi kosong risiko tidak ada',
  );
  check(
    'JSA simpan tanpa risiko ditolak berpesan',
    jsaSrc.includes("setSaveError('Tingkat risiko wajib dipilih.')"),
    'penolakan risiko kosong tidak ada',
  );
  check(
    'Peralatan: tidak ada prefill Baik/Milik Sendiri',
    !equipSrc.includes("setCondition('Baik')") &&
      !equipSrc.includes("setOwner('Milik Sendiri')") &&
      !equipSrc.includes("useState('Baik')") &&
      !equipSrc.includes("item.condition || 'Baik'") &&
      !equipSrc.includes("item.owner || 'Milik Sendiri'"),
    'prefill peralatan lama masih ada',
  );
  check(
    'Peralatan edit: nilai tersimpan apa adanya',
    equipSrc.includes("setCondition(item.condition || '')") &&
      equipSrc.includes("setOwner(item.owner || '')"),
    'edit peralatan masih mengarang nilai',
  );
  const emptyOptionCount = equipSrc.split('<option value="">— belum dipilih —</option>').length - 1;
  check(
    'Peralatan: select kondisi + kepemilikan punya opsi kosong',
    emptyOptionCount >= 2,
    `dapat ${emptyOptionCount} opsi kosong`,
  );
  check(
    "Peralatan: kondisi/kepemilikan kosong tampil '—'",
    equipSrc.includes("item.condition || '—'") && equipSrc.includes("item.owner || '—'"),
    'tampilan kosong peralatan masih mengarang',
  );
  check(
    'Peralatan: kondisi/kepemilikan kosong boleh tersimpan (tanpa guard penolak)',
    equipSrc.includes('condition: condition.trim()') &&
      equipSrc.includes('owner: owner.trim()') &&
      !/if \(!condition\.trim\(\)\)/.test(equipSrc) &&
      !/if \(!owner\.trim\(\)\)/.test(equipSrc),
    'kondisi/kepemilikan kosong ditolak padahal deskriptif',
  );
  check(
    'gerbang JSA tidak dilonggarkan: risiko/PIC/APD saja bukan bermakna',
    hasMeaningfulJsaContent([{ risk: 'Tinggi', responsiblePerson: 'X', ppe: 'Helm' }]) === false,
    'gerbang JSA melonggar',
  );
  check(
    'gerbang JSA tetap: aktivitas/bahaya bermakna, kosong/whitespace tidak',
    hasMeaningfulJsaContent([{ activity: 'Galian pondasi' }]) === true &&
      hasMeaningfulJsaContent([{ hazard: 'Tebing longsor' }]) === true &&
      hasMeaningfulJsaContent([]) === false &&
      hasMeaningfulJsaContent([{ activity: '   ' }]) === false,
    'semantik gerbang JSA berubah',
  );
  snapCheck(
    'snapshot JSA memuat prefill lama setRisk Sedang',
    'src/components/project-source/ProjectJsaView.tsx',
    "setRisk('Sedang')",
  );
  snapCheck(
    'snapshot Peralatan memuat prefill lama setCondition Baik',
    'src/components/project-source/ProjectEquipmentView.tsx',
    "setCondition('Baik')",
  );
}

console.log(`\nw3ViewsHonesty: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
