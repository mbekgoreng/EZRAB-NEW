import type { ProjectAhspItem } from '../../project-data/types';

// Batch 4 (addendum): composing a price from cost components is only valid
// when at least one component actually exists. Summing absent components
// produced a silent 0 that defeated the exporters' unresolved-price markers.
//
// W3 audit (2026-12-01): two residues of the same doctrine —
// (1) all-zero components summed to a literal 0 that printed as a final
//     Rp0 unit price; a non-positive total is unresolved, not a price.
// (2) PARTIAL/MISSING pricingStatus (F-03) was ignored here, so a partial
//     component sum printed as the final unit price in tender documents.
//     Partial stays unresolved (null -> exporters' '—' marker), never a
//     silent partial total.
const composedPrice = (x: any): number | null => {
  if (x.pricingStatus === 'PARTIAL' || x.pricingStatus === 'MISSING') return null;
  const parts = [x.materialCost, x.laborCost, x.equipmentCost];
  if (!parts.some((v) => v != null && Number.isFinite(Number(v)))) return null;
  const sum = parts.reduce((acc, v) => acc + Math.max(0, Number(v) || 0), 0);
  return sum > 0 ? sum : null;
};

export const mapAhspRows = (items: Array<ProjectAhspItem | Record<string, any>> = []) =>
  items.map((x: any) => {
    const unitPrice = x.unitPrice ?? x.price ?? composedPrice(x);
    return {
      code: x.code ?? x.ahspCode,
      description: x.description ?? x.name,
      unit: x.unit,
      coefficient: x.coefficient ?? x.coefficients ?? x.coef ?? 1,
      unitPrice,
      amount: x.amount ?? x.total ?? x.totalCost ?? (unitPrice == null ? null : (x.coefficient ?? x.coefficients ?? x.coef ?? 1) * unitPrice),
    };
  });