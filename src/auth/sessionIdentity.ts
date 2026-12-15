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
