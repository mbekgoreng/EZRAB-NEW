/**
 * projectIdentitySync — regresi M-01 (audit proyek baru manual 2026-12-01).
 *
 * Identitas proyek dulu terbelah dua skema: form buat-proyek menulis
 * location/clientName/floorCount, tab Informasi Proyek membaca
 * province/cityRegency/ownerName/floors, dokumen membaca kunci form —
 * data yang diisi di form tampil kosong di Info Proyek, dan editan
 * Info Proyek tidak pernah tercetak di dokumen.
 *
 * Yang diuji:
 *  1. resolveProjectIdentity: proyek tulisan form terbaca benar oleh
 *     pembaca Info Proyek (ownerName/floors/cityRegencyDisplay), dan
 *     proyek tulisan Info Proyek terbaca benar oleh pembaca dokumen
 *     (clientName/location/floorCount).
 *  2. syncProjectIdentity: setiap penulisan menyinkronkan pasangan
 *     kunci (clientName↔ownerName↔client, floorCount↔floors,
 *     location↔province+cityRegency), termasuk pengosongan eksplisit.
 *  3. Round-trip penuh: form → Info Proyek → edit Info Proyek →
 *     dokumen mencetak nilai editan.
 *  4. Kontrak sumber: ProjectContext (create+update), ProjectInfoTab,
 *     dan TenderDocumentsView benar-benar memakai modul ini.
 *
 * Jalankan: npx tsx src/test/projectIdentitySync.test.ts
 */
import { readFileSync } from 'fs';
import {
  composeLocation,
  resolveProjectIdentity,
  syncProjectIdentity,
} from '../lib/projectIdentity';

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
function eq(actual: unknown, expected: unknown, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function contains(haystack: string, needle: string, msg: string): void {
  ok(haystack.includes(needle), `${msg} — tidak ditemukan: ${JSON.stringify(needle)}`);
}

console.log('== 1. resolve: proyek tulisan form terbaca Info Proyek ==');
{
  // Persis reproduksi M-01: form mengisi Lokasi/Klien/Lantai.
  const formProject = {
    name: 'Rumah Probolinggo',
    location: 'Probolinggo',
    clientName: 'Bpk. X',
    client: 'Bpk. X',
    floorCount: 2,
  };
  const r = resolveProjectIdentity(formProject);
  test('ownerName terbaca dari clientName form', () => eq(r.ownerName, 'Bpk. X', 'ownerName'));
  test('floors terbaca dari floorCount form', () => eq(r.floors, 2, 'floors'));
  test('floorCount tetap 2', () => eq(r.floorCount, 2, 'floorCount'));
  test('cityRegencyDisplay menampilkan lokasi form', () => eq(r.cityRegencyDisplay, 'Probolinggo', 'cityRegencyDisplay'));
  test('location tetap teks form', () => eq(r.location, 'Probolinggo', 'location'));
  test('province jujur kosong (form tidak pernah menanyakannya)', () => eq(r.province, '', 'province'));
}

console.log('== 2. resolve: proyek tulisan Info Proyek terbaca dokumen ==');
{
  const infoProject = {
    name: 'Rumah Malang',
    ownerName: 'Ibu Y',
    floors: 3,
    province: 'Jawa Timur',
    cityRegency: 'Malang',
  };
  const r = resolveProjectIdentity(infoProject);
  test('clientName terbaca dari ownerName', () => eq(r.clientName, 'Ibu Y', 'clientName'));
  test('floorCount terbaca dari floors', () => eq(r.floorCount, 3, 'floorCount'));
  test('location tersusun Kab/Kota, Provinsi', () => eq(r.location, 'Malang, Jawa Timur', 'location'));
}

console.log('== 3. composeLocation ==');
{
  test('keduanya terisi', () => eq(composeLocation('Jawa Timur', 'Probolinggo'), 'Probolinggo, Jawa Timur', 'compose'));
  test('hanya kota', () => eq(composeLocation('', 'Probolinggo'), 'Probolinggo', 'compose kota'));
  test('hanya provinsi', () => eq(composeLocation('Jawa Timur', ''), 'Jawa Timur', 'compose provinsi'));
  test('keduanya kosong', () => eq(composeLocation('', ''), '', 'compose kosong'));
  test('null aman', () => eq(composeLocation(null, undefined), '', 'compose null'));
}

console.log('== 4. sync: penulisan Info Proyek menyinkronkan kunci dokumen ==');
{
  const before = { name: 'P', location: 'Probolinggo', clientName: 'Bpk. X', client: 'Bpk. X', floorCount: 2 };
  const write = { ownerName: 'Bpk. Z', floors: 4, province: 'Jawa Timur', cityRegency: 'Probolinggo' };
  const merged = { ...before, ...write };
  const s = syncProjectIdentity(merged, write) as Record<string, unknown>;
  test('clientName ikut ownerName baru', () => eq(s.clientName, 'Bpk. Z', 'clientName'));
  test('client legacy ikut', () => eq(s.client, 'Bpk. Z', 'client'));
  test('floorCount ikut floors baru', () => eq(s.floorCount, 4, 'floorCount'));
  test('location tersusun dari struktur', () => eq(s.location, 'Probolinggo, Jawa Timur', 'location'));
}

console.log('== 5. sync: penulisan form menyinkronkan kunci Info Proyek ==');
{
  const write = { location: 'Surabaya', clientName: 'Ibu A', floorCount: 1 };
  const s = syncProjectIdentity({ ...write }, write) as Record<string, unknown>;
  test('ownerName ikut clientName form', () => eq(s.ownerName, 'Ibu A', 'ownerName'));
  test('floors ikut floorCount form', () => eq(s.floors, 1, 'floors'));
  test('location dari form', () => eq(s.location, 'Surabaya', 'location'));
}

console.log('== 6. sync: pengosongan eksplisit tidak menghidupkan nilai lama ==');
{
  const before = { clientName: 'Bpk. X', ownerName: 'Bpk. X', client: 'Bpk. X', location: 'Probolinggo', province: 'Jawa Timur', cityRegency: 'Probolinggo' };
  const write = { ownerName: '', province: '', cityRegency: '' };
  const s = syncProjectIdentity({ ...before, ...write }, write) as Record<string, unknown>;
  test('clientName ikut kosong', () => eq(s.clientName, '', 'clientName kosong'));
  test('location ikut kosong', () => eq(s.location, '', 'location kosong'));
}

console.log('== 7. Round-trip penuh form → Info Proyek → edit → dokumen ==');
{
  // 1) Form membuat proyek (createProject menerapkan sync).
  const formWrite = { name: 'Rumah Uji', location: 'Probolinggo', clientName: 'Bpk. X', floorCount: 2 };
  const created = syncProjectIdentity({ ...formWrite }, formWrite) as Record<string, unknown>;
  // 2) Info Proyek membaca (resolve) — tidak boleh kosong-merah.
  const infoRead = resolveProjectIdentity(created);
  test('Info Proyek melihat Pemilik dari form', () => eq(infoRead.ownerName, 'Bpk. X', 'pemilik'));
  test('Info Proyek melihat Lantai dari form', () => eq(infoRead.floors, 2, 'lantai'));
  test('Info Proyek melihat Kab/Kota dari form', () => eq(infoRead.cityRegencyDisplay, 'Probolinggo', 'kabkota'));
  // 3) User mengedit Pemilik + Provinsi di Info Proyek lalu simpan.
  const infoWrite = { ownerName: 'Bpk. X (PPK)', province: 'Jawa Timur', cityRegency: 'Probolinggo', floors: 2 };
  const saved = syncProjectIdentity({ ...created, ...infoWrite }, infoWrite) as Record<string, unknown>;
  // 4) Dokumen membaca clientName/location — harus nilai editan.
  const docRead = resolveProjectIdentity(saved);
  test('Dokumen mencetak pemilik editan', () => eq(docRead.clientName, 'Bpk. X (PPK)', 'dokumen klien'));
  test('Dokumen mencetak lokasi editan', () => eq(docRead.location, 'Probolinggo, Jawa Timur', 'dokumen lokasi'));
  test('Dokumen mencetak lantai yang sama', () => eq(docRead.floorCount, 2, 'dokumen lantai'));
}

console.log('== 8. Kontrak sumber: wiring benar-benar terpasang ==');
{
  const ctx = readFileSync('src/context/ProjectContext.tsx', 'utf8');
  const infoTab = readFileSync('src/components/estimator/ProjectInfoTab.tsx', 'utf8');
  const tender = readFileSync('src/components/document/TenderDocumentsView.tsx', 'utf8');
  test('ProjectContext mengimpor syncProjectIdentity', () =>
    contains(ctx, 'syncProjectIdentity', 'impor sync'));
  const createAt = ctx.indexOf('const createProject');
  const updateAt = ctx.indexOf('const updateProject');
  test('createProject menerapkan sync', () =>
    ok(createAt >= 0 && ctx.slice(createAt, createAt + 4000).includes('syncProjectIdentity'), 'sync di createProject'));
  test('updateProject menerapkan sync', () =>
    ok(updateAt >= 0 && ctx.slice(updateAt, updateAt + 1500).includes('syncProjectIdentity'), 'sync di updateProject'));
  test('ProjectInfoTab membaca lewat resolveProjectIdentity', () =>
    contains(infoTab, 'resolveProjectIdentity', 'resolve di InfoTab'));
  test('TenderDocumentsView membaca lewat resolveProjectIdentity', () =>
    contains(tender, 'resolveProjectIdentity', 'resolve di tender'));
}

console.log(`\nprojectIdentitySync: ${passes} lolos, ${failures} gagal`);
if (failures > 0) process.exit(1);
