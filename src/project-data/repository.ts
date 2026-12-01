import type { ProjectScopedEntity } from './types';
import { quarantineCorruptPayload } from '../engine/storage/hardenedStorage';

const STORAGE_WRITE_ERROR_MESSAGE =
  'Penyimpanan penuh atau tidak tersedia — perubahan tidak tersimpan. Hapus data lama atau ekspor backup.';

const CORRUPT_NOTICE_MESSAGE =
  'Data tersimpan proyek ini rusak (format tidak dikenali) dan sudah dikarantina agar tidak hilang. Daftar ditampilkan kosong — isi ulang data sumbernya untuk melanjutkan.';

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export class ProjectDataRepository<T extends ProjectScopedEntity> {
  private memory: T[] = [];
  private lastQuarantinedRaw: string | null = null;
  /**
   * W3-08: pesan korup terakhir yang bisa ditampilkan view (banner).
   * Diisi setiap list() menemukan payload rusak — sintaks tidak valid
   * (m-09) maupun JSON valid tapi salah bentuk — dan null bila data
   * terakhir yang dibaca sehat. Byte mentahnya tetap dikarantina di
   * `<key>.corrupt-<timestamp>` oleh quarantineCorruptPayload.
   */
  corruptionNotice: string | null = null;
  constructor(private readonly domain: string, private readonly projectId: string) {}
  private key() { return `ezrab:project:${this.projectId}:${this.domain}`; }

  private quarantine(key: string, raw: string | undefined): void {
    this.corruptionNotice = CORRUPT_NOTICE_MESSAGE;
    if (raw && raw !== this.lastQuarantinedRaw) {
      this.lastQuarantinedRaw = raw;
      quarantineCorruptPayload(key, raw);
    }
  }

  list(): T[] {
    if (typeof localStorage === 'undefined') return [...this.memory];
    const key = this.key();
    try {
      const raw = localStorage.getItem(key) || '[]';
      const parsed: unknown = JSON.parse(raw);
      // W3-08: JSON valid tapi salah bentuk ({}, null, "teks", 5, true)
      // bukan data — sebelumnya lolos sebagai T[] lalu save() crash di
      // list().filter. Karantina pola m-09 yang sama, kembalikan [].
      if (!Array.isArray(parsed)) {
        this.quarantine(key, raw);
        return [];
      }
      const records = parsed.filter(isRecordObject);
      if (records.length !== parsed.length) {
        // Elemen non-objek dibuang; byte aslinya dikarantina dulu agar
        // penyimpanan berikutnya tidak menghapus satu-satunya salinan.
        this.quarantine(key, raw);
      } else {
        this.corruptionNotice = null;
      }
      return records as T[];
    } catch {
      // m-09: data korup tidak ditelan diam-diam — byte mentahnya
      // dikarantina sebelum fallback kosong, agar satu-satunya salinan
      // tidak hilang saat penyimpanan berikutnya menimpa kunci ini.
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(key);
      } catch {
        /* abaikan: karantina menerima undefined */
      }
      this.quarantine(key, raw ?? undefined);
      return [];
    }
  }

  private persist(values: T[]): void {
    this.memory = values;
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.key(), JSON.stringify(values));
    } catch {
      // m-09: kegagalan tulis (kuota dsb.) dilempar ke pemanggil —
      // pemanggil menampilkan pesan gagal dan tidak menutup form.
      throw new Error(STORAGE_WRITE_ERROR_MESSAGE);
    }
  }

  save(entity: T): T {
    if (entity.projectId !== this.projectId) throw new Error('PROJECT_ISOLATION_VIOLATION');
    const values = this.list().filter(x => x.id !== entity.id);
    values.push(entity);
    this.persist(values);
    return entity;
  }

  update(id: string, updates: Partial<T>): T | undefined {
    const entity = this.list().find(x => x.id === id);
    return entity ? this.save({ ...entity, ...updates, projectId: this.projectId, updatedAt: new Date().toISOString() }) : undefined;
  }

  remove(id: string) {
    const values = this.list().filter(x => x.id !== id);
    this.persist(values);
  }
}

export const createProjectEntity = <T extends ProjectScopedEntity>(projectId: string, data: Omit<T, keyof ProjectScopedEntity>): T => { const now = new Date().toISOString(); return { ...data, id: `${projectId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, projectId, createdAt: now, updatedAt: now } as T; };

/**
 * D-18 (audit full 2026-12-02): seluruh kunci storage milik satu proyek
 * memakai awalan `ezrab:project:<id>:` (domain project-data DAN record
 * dokumen/revisi/ekspor document-engine). Helper ini mendaftar dan
 * membersihkannya agar hapus proyek tidak meninggalkan data yatim dan
 * backup proyek benar-benar lengkap.
 */
export function listProjectStorage(projectId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof localStorage === 'undefined') return out;
  const prefix = `ezrab:project:${projectId}:`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const raw = localStorage.getItem(key);
      try {
        out[key] = raw ? JSON.parse(raw) : raw;
      } catch {
        out[key] = raw;
      }
    }
  } catch {
    /* storage tidak tersedia — backup tetap berisi data konteks */
  }
  return out;
}

export function clearProjectStorage(projectId: string): string[] {
  const removed: string[] = [];
  if (typeof localStorage === 'undefined') return removed;
  const prefix = `ezrab:project:${projectId}:`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      localStorage.removeItem(key);
      removed.push(key);
    }
  } catch {
    /* storage tidak tersedia */
  }
  return removed;
}
