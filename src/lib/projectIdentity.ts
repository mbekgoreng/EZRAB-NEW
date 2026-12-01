import type { Project } from '../types';

/**
 * Identitas proyek kanonis (M-01 gelombang 1B).
 *
 * Satu proyek menyimpan identitas yang sama di beberapa kunci warisan:
 * klien (clientName / ownerName / client), lokasi (location / province /
 * cityRegency), dan lantai (floorCount / floors). Modul ini adalah SATU
 * sumber kebenaran untuk membaca (resolveProjectIdentity) dan menulis
 * (syncProjectIdentity) kunci-kunci itu, agar permukaan yang membaca
 * kunci berbeda tidak lagi menampilkan nilai yang berbeda.
 *
 * Aturan owner yang dijaga di sini: tidak ada nilai karangan — kunci
 * kosong berarti kosong, bukan diganti nilai lama atau label bawaan.
 */

export interface ResolvedProjectIdentity {
  clientName: string;
  ownerName: string;
  location: string;
  province: string;
  cityRegency: string;
  cityRegencyDisplay: string;
  floorCount: number | undefined;
  floors: number | undefined;
}

function str(x: unknown): string {
  return typeof x === 'string' ? x.trim() : '';
}

function num(x: unknown): number | undefined {
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
}

export function composeLocation(province?: string | null, cityRegency?: string | null): string {
  return [cityRegency, province].map(str).filter(Boolean).join(', ');
}

export function resolveProjectIdentity(
  p: Partial<Project>
): ResolvedProjectIdentity {
  const rec = p as Record<string, unknown>;
  const clientName = str(p.clientName) || str(rec.ownerName) || str(p.client);
  const ownerName = str(rec.ownerName) || clientName;
  const province = str(rec.province);
  const cityRegency = str(rec.cityRegency);
  const location = str(p.location) || composeLocation(province, cityRegency);
  const cityRegencyDisplay = cityRegency || str(p.location);
  const floorCount = num(p.floorCount) ?? num(rec.floors);
  return {
    clientName,
    ownerName,
    location,
    province,
    cityRegency,
    cityRegencyDisplay,
    floorCount,
    floors: floorCount,
  };
}

/**
 * Sinkronkan kunci identitas pada objek hasil gabungan (merged) menurut
 * penulisan (write) yang menyebabkannya. Mengembalikan objek BARU;
 * merged tidak diubah.
 *
 * Semantik pengosongan: bila salah satu kunci klien ADA di write, nilai
 * klien diambil dari write dengan prioritas ownerName > clientName >
 * client — string kosong berarti user mengosongkan, dan hasilnya kosong
 * (tidak jatuh kembali ke nilai lama). Pola yang sama berlaku untuk
 * lantai (prioritas floors > floorCount) dan lokasi (province/
 * cityRegency di write menyusun ulang location; location di write
 * dipakai apa adanya bila province/cityRegency tidak ikut ditulis).
 */
export function syncProjectIdentity<T extends Record<string, unknown>>(
  merged: T,
  write: Record<string, unknown>
): T {
  const hasil: Record<string, unknown> = { ...merged };

  // Klien: ketiga kunci selalu sama.
  const hasClientKey = 'ownerName' in write || 'clientName' in write || 'client' in write;
  const client = hasClientKey
    ? str(write.ownerName ?? write.clientName ?? write.client)
    : resolveProjectIdentity(merged as unknown as Partial<Project> & Record<string, unknown>).clientName;
  hasil.clientName = client;
  hasil.ownerName = client;
  hasil.client = client;

  // Lantai: kedua kunci selalu sama.
  const hasFloorKey = 'floors' in write || 'floorCount' in write;
  const fl = hasFloorKey
    ? num(write.floors) ?? num(write.floorCount)
    : resolveProjectIdentity(merged as unknown as Partial<Project> & Record<string, unknown>).floorCount;
  hasil.floorCount = fl;
  hasil.floors = fl;

  // Lokasi: tersusun dari provinsi + kabupaten/kota bila salah satunya
  // ditulis; location eksplisit dipakai bila tidak.
  if ('province' in write || 'cityRegency' in write) {
    hasil.location = composeLocation(
      str(write.province ?? merged.province),
      str(write.cityRegency ?? merged.cityRegency)
    );
  } else if ('location' in write) {
    hasil.location = str(write.location);
  } else {
    hasil.location = resolveProjectIdentity(
      merged as unknown as Partial<Project> & Record<string, unknown>
    ).location;
  }

  return hasil as T;
}
