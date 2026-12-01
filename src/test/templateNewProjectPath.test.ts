/**
 * templateNewProjectPath — regresi M-06/M-11/M-14/m-14 (audit proyek
 * baru manual 2026-12-01).
 *
 * Gejala owner: klik Proyek Baru → isi semua field → Lanjut → pilih
 * Template RAB → klik Buat → TIDAK tercipta proyek/RAB baru. Sebab:
 * jalur Template me-reset form (identitas dibuang) dan konfigurator
 * default menarget proyek aktif LAMA (targetMode='CURRENT'), sehingga
 * item template masuk proyek lama dan tidak ada proyek baru.
 *
 * Yang diuji (kontrak sumber atas wiring React yang tidak bisa
 * dieksekusi tanpa browser live, pola yang sama dengan newProjectFlow):
 *  1. Modal: jalur Template MEMBAWA identitas form
 *     (buildProjectFromForm('template') → onOpenTemplateWithIdentity).
 *  2. WorkspaceView: identitas tertunda diteruskan ke katalog;
 *     cabang buat-proyek memakai identitas + creationMethod 'template'
 *     dan TIDAK mengarang landArea = area*2.
 *  3. Konfigurator: identitas tertunda → target NEW + nama dari form;
 *     meta membawa identity + materialOverrides; road_length tidak
 *     menjadi buildingArea.
 *  4. Template 0 item: gerbang berhenti sebelum createProject.
 *  5. Urutan akhir: bulkAddRabItems → navigasi ke spreadsheet proyek
 *     baru (jalur owner tuntas).
 *  6. Kartu Manual membuat proyek (bukan putaran balik ke form).
 *
 * Jalankan: npx tsx src/test/templateNewProjectPath.test.ts
 */
import { readFileSync } from 'fs';

let failures = 0;
let passes = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passes++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${(e as Error).message}`);
  }
}
function ok(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}
function contains(haystack: string, needle: string, msg: string): void {
  ok(haystack.includes(needle), `${msg} — tidak ditemukan: ${JSON.stringify(needle)}`);
}
function notContains(haystack: string, needle: string, msg: string): void {
  ok(!haystack.includes(needle), `${msg} — seharusnya tidak ada: ${JSON.stringify(needle)}`);
}
function sliceFrom(src: string, marker: string, len: number): string {
  const at = src.indexOf(marker);
  return at >= 0 ? src.slice(at, at + len) : '';
}

const modal = readFileSync('src/components/projects/CreateProjectModal.tsx', 'utf8');
const workspace = readFileSync('src/components/dashboard/WorkspaceView.tsx', 'utf8');
const catalog = readFileSync('src/components/templates/TemplateRabCatalogView.tsx', 'utf8');
const configurator = readFileSync('src/components/templates/UniversalTemplateConfigurator.tsx', 'utf8');

console.log('== 1. Modal membawa identitas form ke jalur Template (M-06) ==');
{
  const tplBody = sliceFrom(modal, 'const handleTemplatePathway', 600);
  test('handler Template ada', () => ok(tplBody.length > 0, 'handleTemplatePathway tidak ditemukan'));
  test('identitas dibangun dari form dengan creationMethod template', () =>
    contains(tplBody, "buildProjectFromForm('template')", 'buildProjectFromForm template'));
  test('identitas diteruskan lewat onOpenTemplateWithIdentity', () =>
    contains(tplBody, 'onOpenTemplateWithIdentity', 'prop identitas'));
  test('prop onOpenTemplateWithIdentity terdeklarasi', () =>
    contains(modal, 'onOpenTemplateWithIdentity?:', 'deklarasi prop'));
}

console.log('== 2. WorkspaceView meneruskan identitas & membuat proyek dari identitas ==');
{
  test('state pendingTemplateIdentity ada', () =>
    contains(workspace, 'pendingTemplateIdentity', 'state identitas tertunda'));
  test('modal menerima onOpenTemplateWithIdentity', () =>
    contains(workspace, 'onOpenTemplateWithIdentity={', 'wiring modal'));
  test('katalog menerima pendingNewProjectIdentity', () =>
    contains(workspace, 'pendingNewProjectIdentity={pendingTemplateIdentity}', 'wiring katalog'));
  const applyBody = sliceFrom(workspace, 'onApplyTemplate={', 6000);
  test('handler apply ada', () => ok(applyBody.length > 0, 'onApplyTemplate tidak ditemukan'));
  test("creationMethod 'template' diset", () =>
    contains(applyBody, "creationMethod: 'template'", 'creationMethod template'));
  test('identitas form dipakai (clientName/location/budget)', () =>
    contains(applyBody, 'identity?.clientName', 'clientName identitas') &&
    contains(applyBody, 'identity?.location', 'location identitas') &&
    contains(applyBody, 'identity?.estimatedBudget', 'budget identitas'));
  test('landArea TIDAK dikarang area*2', () =>
    notContains(applyBody, '* 2', 'landArea karangan'));
  test('landArea hanya dari identitas', () =>
    contains(applyBody, 'identity?.landArea', 'landArea identitas'));
}

console.log('== 3. Konfigurator: target NEW dari identitas, meta lengkap, satuan benar ==');
{
  test('prop pendingNewProjectIdentity terdeklarasi', () =>
    contains(configurator, 'pendingNewProjectIdentity', 'prop konfigurator'));
  const targetInit = sliceFrom(configurator, 'const [targetMode', 400);
  test('target awal NEW bila identitas tertunda ada', () =>
    contains(targetInit, 'pendingNewProjectIdentity', 'targetMode dari identitas'));
  const confirmBody = sliceFrom(configurator, 'const handleConfirm', 2500);
  test('meta membawa identity', () => contains(confirmBody, 'identity', 'meta identity'));
  test('meta membawa materialOverrides', () =>
    contains(confirmBody, 'materialOverrides', 'meta material'));
  test('road_length tidak menjadi buildingArea', () =>
    notContains(confirmBody, "paramValues['road_length']", 'road_length sebagai area'));
  test('nama kosong tidak diam-diam diganti nama template', () =>
    notContains(confirmBody, 'newProjectName.trim() || template.name', 'fallback nama diam'));
  test('katalog meneruskan identitas ke modal terapkan', () =>
    contains(catalog, 'pendingNewProjectIdentity', 'katalog meneruskan identitas'));
}

console.log('== 4. Template 0 item berhenti sebelum membuat proyek (m-14) ==');
{
  const applyBody = sliceFrom(workspace, 'onApplyTemplate={', 6000);
  const guardAt = applyBody.indexOf('tidak menghasilkan item');
  const createAt = applyBody.indexOf('createProject(');
  test('pesan 0 item ada', () => ok(guardAt >= 0, 'pesan template 0 item tidak ditemukan'));
  test('gerbang 0 item sebelum createProject', () =>
    ok(createAt === -1 || guardAt < createAt, 'gerbang harus mendahului pembuatan proyek'));
}

console.log('== 5. Urutan akhir jalur owner: item masuk → spreadsheet proyek baru ==');
{
  const applyBody = sliceFrom(workspace, 'onApplyTemplate={', 6000);
  const addAt = applyBody.indexOf('bulkAddRabItems(');
  const navAt = applyBody.indexOf("setActiveMenu('rab-estimasi', effectiveProjectId)");
  test('bulkAddRabItems dipanggil', () => ok(addAt >= 0, 'bulkAddRabItems tidak ditemukan'));
  test('navigasi ke spreadsheet proyek tujuan sesudah item masuk', () =>
    ok(navAt > addAt, 'navigasi harus sesudah bulkAddRabItems'));
}

console.log('== 6. Kartu Manual membuat proyek, bukan putaran balik (M-11) ==');
{
  test('createManualProject dipakai kartu Manual', () =>
    contains(modal, 'createManualProject', 'createManualProject'));
  const manualCardAt = modal.indexOf('card2_t');
  const cardRegion = manualCardAt >= 0 ? modal.slice(Math.max(0, manualCardAt - 1200), manualCardAt) : '';
  test('onClick kartu Manual bukan setActiveStep manual', () =>
    notContains(cardRegion, "setActiveStep('manual')", 'kartu manual putaran balik'));
}

console.log(`\ntemplateNewProjectPath: ${passes} lolos, ${failures} gagal`);
if (failures > 0) process.exit(1);
