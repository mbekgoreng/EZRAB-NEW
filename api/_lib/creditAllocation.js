/**
 * api/_lib/creditAllocation.js — Kebijakan alokasi batch kredit (Phase 5)
 * ============================================================================
 * Menentukan urutan deterministik batch yang dipakai saat reservasi.
 *
 * STATUS KEBIJAKAN — BACA SEBELUM MENGUBAH:
 * - Urutan konsumsi = spek owner 2026-12-19 ("kerjakan semua"),
 *   menggantikan urutan Phase 5.1 Policy Lock 2026-11-02
 *   (Subscription → Bonus → Top-up):
 *   1. BONUS + FREE_ONCE — finite-expiry lebih dulu (paling awal lebih
 *      dulu), seri → FIFO grantedAt → id batch; batch tanpa kedaluwarsa
 *      (termasuk FREE_ONCE yang TIDAK PERNAH kedaluwarsa) terakhir di
 *      grup ini.
 *   2. ROLLOVER — batch SUBSCRIPTION yang periodEnd-nya sudah lewat
 *      tetapi masih dalam jendela +30 hari (expiresAt = periodEnd+30d);
 *      kedaluwarsa paling awal lebih dulu.
 *   3. SUBSCRIPTION periode berjalan — kedaluwarsa paling awal dulu.
 *   4. TOP_UP — terakhir, FIFO grantedAt.
 * - Mengubah urutan ini berarti mengubah kebijakan owner: jangan lakukan
 *   tanpa keputusan owner baru yang eksplisit.
 * - Identitas sumber batch TIDAK PERNAH dilebur: fungsi ini hanya mengurutkan;
 *   ia tidak menggabungkan, mengonversi, atau mengklasifikasi ulang batch.
 *   Bonus dan free-once tetap batch terpisah dengan tipe mereka sendiri,
 *   dan TIDAK PERNAH diperlakukan sebagai top-up berbayar.
 *
 * Aritmetika: hanya perbandingan integer (epoch ms + jumlah kredit integer).
 * Tidak ada floating point di file ini.
 */

/**
 * 'CONFIRMED_OWNER_2026_12_19' — urutan Bonus → Rollover → Subscription
 * → Top-up sesuai spek owner 2026-12-19, menggantikan
 * 'CONFIRMED_OWNER_PHASE_5_1' (2026-11-02).
 */
export const ALLOCATION_POLICY_STATUS = 'CONFIRMED_OWNER_2026_12_19';

/**
 * Grup urutan: 0 = BONUS/FREE_ONCE, 1 = ROLLOVER (SUBSCRIPTION yang
 * periodEnd-nya lewat, masih ≤30 hari jendela), 2 = SUBSCRIPTION
 * berjalan, 3 = TOP_UP, 4 = tipe tak dikenal (terakhir, fail-safe).
 * Batch SUBSCRIPTION tanpa periodRef valid diperlakukan sebagai
 * periode berjalan (tidak pernah ditebak sebagai rollover).
 */
function groupOf(batch, now) {
  if (batch.type === 'BONUS' || batch.type === 'FREE_ONCE') return 0;
  if (batch.type === 'SUBSCRIPTION') {
    const periodEnd = batch.periodRef?.periodEnd;
    if (Number.isFinite(periodEnd) && periodEnd <= now) return 1;
    return 2;
  }
  if (batch.type === 'TOP_UP') return 3;
  return 4;
}

/** Kedaluwarsa: null (tidak pernah kedaluwarsa) selalu paling akhir di grupnya. */
function expiryKey(batch) {
  return batch.expiresAt == null ? Number.POSITIVE_INFINITY : batch.expiresAt;
}

function cmpInt(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cmpStr(a, b) {
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/**
 * Batch layak pakai pada waktu `now` (ms epoch):
 * - punya sisa tersedia (remainingAmount > 0),
 * - belum kedaluwarsa (expiresAt null atau > now),
 * - tidak dibekukan (status FROZEN dikeluarkan; status lain yang tidak
 *   dikenal diperlakukan sebagai tidak layak — fail closed).
 */
export function isBatchEligible(batch, now) {
  if (!batch) return false;
  if (batch.status === 'FROZEN' || batch.status === 'EXPIRED') return false;
  if (batch.status !== undefined && batch.status !== 'ACTIVE' && batch.status !== 'EXHAUSTED') {
    return false;
  }
  if (!Number.isInteger(batch.remainingAmount) || batch.remainingAmount <= 0) return false;
  // Phase 2 hardening: expiresAt malformed (NaN/string/Infinity dari data
  // eksternal) tidak boleh lolos sebagai "tidak pernah kedaluwarsa" —
  // perbandingan NaN selalu false sehingga batch rusak akan abadi.
  // Fail closed: batch dengan expiresAt tak valid dianggap tidak layak.
  if (batch.expiresAt != null && !Number.isFinite(batch.expiresAt)) return false;
  if (batch.expiresAt != null && batch.expiresAt <= now) return false;
  return true;
}

/**
 * resolveAllocationOrder(batches, now) → array batch yang layak, terurut
 * deterministik menurut kebijakan di header file ini:
 *   1. BONUS & FREE_ONCE — expiresAt menaik, yang tanpa kedaluwarsa terakhir.
 *   2. ROLLOVER — expiresAt menaik.
 *   3. SUBSCRIPTION berjalan — expiresAt menaik.
 *   4. TOP_UP — grantedAt menaik (FIFO; top-up tidak pernah kedaluwarsa,
 *      jadi urutan terbit adalah satu-satunya kunci deterministik).
 * Tie-breaker di semua grup: grantedAt menaik, lalu id (string) — hasil untuk
 * input yang sama selalu identik.
 *
 * Fungsi murni: tidak mengubah batch input.
 */
export function resolveAllocationOrder(batches, now) {
  const eligible = (batches || []).filter((b) => isBatchEligible(b, now));
  eligible.sort((a, b) => {
    const ga = groupOf(a, now);
    const g = cmpInt(ga, groupOf(b, now));
    if (g !== 0) return g;
    if (ga === 3) {
      // TOP_UP: FIFO murni berdasarkan waktu terbit.
      const t = cmpInt(a.grantedAt || 0, b.grantedAt || 0);
      if (t !== 0) return t;
    } else {
      const e = cmpInt(expiryKey(a), expiryKey(b));
      if (e !== 0) return e;
      const t = cmpInt(a.grantedAt || 0, b.grantedAt || 0);
      if (t !== 0) return t;
    }
    return cmpStr(a.id, b.id);
  });
  return eligible;
}
