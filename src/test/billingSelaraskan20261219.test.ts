/**
 * billingSelaraskan20261219 — spek owner 2026-12-19:
 * urutan konsumsi Bonus → Rollover → Subscription → Top-up,
 * prorata upgrade nyata, copy Starter selaras entitlement.
 */
import { readFileSync } from 'node:fs';
// @ts-expect-error modul JS server tanpa deklarasi tipe
import { resolveAllocationOrder, ALLOCATION_POLICY_STATUS } from '../../api/_lib/creditAllocation.js';
// @ts-expect-error modul JS server tanpa deklarasi tipe
import { computeUpgradeProration, applyUpgrade, createSubscriptionState } from '../../api/_lib/subscriptionMachine.js';
import { getPlanDefinition } from '../billing/plans';

let pass = 0; let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}`); }
}

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 19);
const batch = (id: string, type: string, extra: object = {}) => ({
  id, type, status: 'ACTIVE', remainingAmount: 100, grantedAt: now - 40 * DAY, expiresAt: null, ...extra,
});

// Urutan: Bonus → Rollover → Subscription berjalan → Top-up
const order = resolveAllocationOrder([
  batch('topup', 'TOP_UP'),
  batch('sub-now', 'SUBSCRIPTION', { expiresAt: now + 40 * DAY, periodRef: { periodStart: now - 10 * DAY, periodEnd: now + 20 * DAY } }),
  batch('rollover', 'SUBSCRIPTION', { expiresAt: now + 20 * DAY, periodRef: { periodStart: now - 40 * DAY, periodEnd: now - 10 * DAY } }),
  batch('bonus', 'BONUS', { expiresAt: now + 5 * DAY }),
  batch('free', 'FREE_ONCE'),
], now).map((b: { id: string }) => b.id);
check('urutan Bonus→Rollover→Subscription→Top-up', JSON.stringify(order) === JSON.stringify(['bonus', 'free', 'rollover', 'sub-now', 'topup']));
check('status kebijakan owner 2026-12-19', ALLOCATION_POLICY_STATUS === 'CONFIRMED_OWNER_2026_12_19');
// Rollover kedaluwarsa (>30d lewat periodEnd) tidak layak
const expired = resolveAllocationOrder([
  batch('rollover-mati', 'SUBSCRIPTION', { expiresAt: now - DAY, periodRef: { periodStart: now - 70 * DAY, periodEnd: now - 40 * DAY } }),
], now);
check('rollover lewat 30 hari tidak layak', expired.length === 0);

// Prorata: Starter 54.999 → Professional 79.999, sisa 15 dari 30 hari
const start = Date.UTC(2026, 11, 1);
const state = createSubscriptionState({ planId: 'starter', at: start, periodMonths: 1 });
const at = start + 16 * DAY; // periodEnd 1 Jan = 31 hari; sisa 15
const pro = computeUpgradeProration(state, { at, currentPriceIdr: 54999, newPriceIdr: 79999, newCredits: 10000 });
check('prorata sisa hari jujur', pro.totalDays === 31 && pro.remainingDays === 15);
check('prorata tagihan selisih harga', pro.chargeIdr === Math.round((25000 * 15) / 31));
check('prorata kredit proporsional ke bawah', pro.proratedCredits === Math.floor((10000 * 15) / 31));
const down = computeUpgradeProration(state, { at, currentPriceIdr: 79999, newPriceIdr: 54999, newCredits: 5000 });
check('downgrade tanpa tagihan/refund otomatis', down.chargeIdr === 0 && down.isUpgrade === false);
const outside = computeUpgradeProration(state, { at: start + 40 * DAY, currentPriceIdr: 54999, newPriceIdr: 79999, newCredits: 10000 });
check('di luar periode prorata tidak berlaku', outside.remainingDays === 0 && outside.chargeIdr === 0);
const applied = applyUpgrade(state, { newPlanId: 'professional', at, currentPriceIdr: 54999, newPriceIdr: 79999, newCredits: 10000 });
check('upgrade ganti paket, periode sama', applied.state.planId === 'professional' && applied.state.periodEnd === state.periodEnd && applied.state.periodStart === state.periodStart);

// Copy Starter selaras entitlement
check('entitlement Starter Document terkunci', getPlanDefinition('starter').entitlements.aiDocuments === 'locked');
check('entitlement Professional Document terbuka', getPlanDefinition('professional').entitlements.aiDocuments !== 'locked');
const modal = readFileSync(new URL('../ai-credits/components/CreditTopUpModal.tsx', import.meta.url), 'utf8');
check('copy modal dinamis per paket terpilih', modal.includes("aiDocuments === 'locked'") && modal.includes('Document AI mulai Professional'));

console.log(`\nbillingSelaraskan20261219: ${pass} PASS, ${fail} FAIL`);
if (fail > 0) process.exit(1);
