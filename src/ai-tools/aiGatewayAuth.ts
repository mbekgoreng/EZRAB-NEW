/**
 * AI gateway auth headers (Phase 3).
 *
 * The browser sends the USER's Supabase Auth JWT as `Authorization: Bearer`.
 * The gateway verifies it server-side. No shared secret ever lives in the
 * browser bundle — VITE_AI_GATEWAY_TOKEN was removed for this reason
 * (a static token in public JS is not authentication).
 *
 * When Supabase is not configured (or the user is not logged in), no auth
 * header is sent: the gateway falls back to its token/degraded handling.
 * Never put userId/role/org here — the server derives identity from the
 * verified JWT only.
 */
import { getSupabaseClient, isSupabaseAuthEnabled } from '../lib/supabase';
import { getDemoAccessToken } from '../lib/demoSession';

/**
 * Workspace server aktif (hasil bootstrap AuthContext) untuk header
 * x-workspace-id Chat AI (metering nyata 2026-12-16). Ini hanya TARGET
 * yang diminta — server memverifikasi keanggotaan dari JWT, jadi nilai
 * ini tidak pernah menjadi bukti akses. Null = header tidak dikirim;
 * server lalu memakai keanggotaan aktif tunggal atau menolak ambigu
 * secara jujur. AuthContext mendaftarkan/membersihkannya mengikuti
 * serverWorkspaceId (termasuk signOut).
 */
let registeredWorkspaceId: string | null = null;

export function setAiGatewayWorkspaceId(workspaceId: string | null): void {
  registeredWorkspaceId = workspaceId && workspaceId.trim() ? workspaceId.trim() : null;
}

export function aiGatewayWorkspaceHeaders(): Record<string, string> {
  return registeredWorkspaceId ? { 'x-workspace-id': registeredWorkspaceId } : {};
}

export async function aiGatewayAuthHeaders(): Promise<Record<string, string>> {
  try {
    if (!isSupabaseAuthEnabled()) return {};
    const sb = getSupabaseClient();
    if (!sb) return {};
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (token) return { Authorization: `Bearer ${token}` };
    // No registered session: fall back to the public demo identity when
    // demo is enabled (Supabase Anonymous Auth — a real, server-verified
    // JWT the gateway restricts via its demo policy). Inert otherwise.
    const demoToken = await getDemoAccessToken();
    if (demoToken) return { Authorization: `Bearer ${demoToken}` };
    return {};
  } catch {
    return {};
  }
}
