import type { ProjectEquipment } from '../../project-data/types';

// W3 audit (2026-12-01): no fabricated defaults. The old mapper asserted
// availability 'Tersedia', condition 'Baik', and quantity 1 for fields the
// user never entered (ProjectEquipment has no availability field at all),
// printing invented facts into tender documents. Absent stays absent —
// exporters render their honest '—' marker.
export const mapEquipmentRows = (items: Array<ProjectEquipment | Record<string, any>> = []) =>
  items.map((x: any) => ({
    name: x.name,
    type: x.type,
    specification: x.specification ?? x.capacity,
    quantity: x.quantity,
    capacity: x.capacity,
    ownership: x.ownership ?? x.owner,
    condition: x.condition,
    availability: x.availability,
  }));