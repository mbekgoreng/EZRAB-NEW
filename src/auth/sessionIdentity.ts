/**
 * Identitas tampilan TopBar — SESI NYATA MENANG (fix live 2026-12-15).
 * ============================================================================
 * Bug live: owner masuk dengan yusuffahrezzi.arch@gmail.com tetapi menu
 * profil menampilkan seed lokal "Ahmad Yusuf, ST. / ahmad.yusuf@ezrab.id"
 * (INITIAL_USERS di userManagementService). Sebabnya TopBar hanya
 * membedakan tamu vs bukan-tamu; begitu ada sesi Supabase, yang dirender
 * adalah rekaman seed getCurrentUser(), bukan pengguna sesi.
 *
 * Aturan di sini (murni, dapat diuji tanpa React):
 * - Ada pengguna sesi auth nyata → nama/email/avatar DARI SESI itu
 *   (user_metadata.full_name/name, email, avatar_url/picture); peran
 *   badge dari peran server bootstrap bila dikenal. Seed lokal tidak
 *   pernah mengalahkan sesi.
 * - Tanpa sesi tetapi ada peran demo PIN aktif → label peran demo,
 *   email jujur "Sesi demo", tanpa identitas orang karangan.
 * - Tanpa keduanya → Tamu gerbang kode akses (D-83, tidak berubah).
 */
import type { UserRole } from '../types';

export interface DisplayIdentity {
  name: string;
  email: string;
  avatar: string | undefined;
  role: UserRole | null;
}

/** Bentuk minimal pengguna sesi Supabase yang dibaca modul ini. */
export interface SessionUserLike {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

const KNOWN_ROLES: readonly UserRole[] = ['SUPER_ADMIN', 'ESTIMATOR', 'DIREKSI', 'CLIENT', 'EDITOR'];

export const SERVER_ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  ESTIMATOR: 'Estimator',
  DIREKSI: 'Direksi',
  CLIENT: 'Client',
  EDITOR: 'Editor',
};

/**
 * Label peran di bawah nama (TopBar/mobile) — SESI NYATA MENANG.
 * Cacat live 2026-12-18: owner login Gmail SUPER_ADMIN + STARTER
 * tetapi sublabel tampil "Tamu" karena render hanya membaca peran
 * demo PIN (activeRole) dan mengabaikan peran server bootstrap.
 * Urutan: peran server sesi nyata → sesi nyata tanpa peran dikenal
 * ("Pengguna terverifikasi", bukan Tamu) → peran demo PIN → Tamu
 * gerbang kode akses (NEW-04, tidak berubah).
 */
export function resolveRoleLabel(input: {
  sessionUser: SessionUserLike | null | undefined;
  serverRole: string | null | undefined;
  demoRoleName: string | null | undefined;
}): string {
  const { sessionUser, serverRole, demoRoleName } = input;
  if (sessionUser) {
    return typeof serverRole === 'string' && (KNOWN_ROLES as readonly string[]).includes(serverRole)
      ? SERVER_ROLE_LABELS[serverRole as UserRole]
      : 'Pengguna terverifikasi';
  }
  if (demoRoleName) return demoRoleName;
  return 'Tamu';
}

function metaString(meta: Record<string, unknown> | null | undefined, keys: string[]): string {
  if (!meta) return '';
  for (const k of keys) {
    const v = meta[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

export function resolveDisplayIdentity(input: {
  sessionUser: SessionUserLike | null | undefined;
  serverRole: string | null | undefined;
  /** Nama peran demo PIN aktif; null bila tidak ada. */
  demoRoleName: string | null | undefined;
}): DisplayIdentity {
  const { sessionUser, serverRole, demoRoleName } = input;
  if (sessionUser) {
    const email = typeof sessionUser.email === 'string' ? sessionUser.email.trim() : '';
    const metaName = metaString(sessionUser.user_metadata, ['full_name', 'name', 'display_name']);
    const avatar = metaString(sessionUser.user_metadata, ['avatar_url', 'picture']);
    const role =
      typeof serverRole === 'string' && (KNOWN_ROLES as readonly string[]).includes(serverRole)
        ? (serverRole as UserRole)
        : null;
    return {
      // Tanpa nama metadata, awalan email adalah label paling jujur yang
      // tersedia — bukan nama seed orang lain.
      name: metaName || (email ? email.split('@')[0] : 'Pengguna'),
      email: email || 'Sesi terverifikasi',
      avatar: avatar || undefined,
      role,
    };
  }
  if (demoRoleName) {
    return {
      name: demoRoleName,
      email: 'Sesi demo — peran PIN',
      avatar: undefined,
      role: null,
    };
  }
  return {
    name: 'Tamu',
    email: 'Sesi demo — gerbang kode akses',
    avatar: undefined,
    role: null,
  };
}
