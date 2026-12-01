/**
 * Pemeriksaan "bermakna" untuk data sumber proyek (m-04 gelombang 1B).
 *
 * Record yang hanya berisi struktur kosong (mis. RKK yang hanya terisi
 * organisasi/personil, atau JSA tanpa aktivitas/bahaya) tidak boleh
 * dihitung sebagai data terisi oleh gerbang kelengkapan dokumen.
 * Pemeriksaan di sini murni membaca field teks substantif — tidak ada
 * nilai karangan dan tidak ada ambang panjang selain non-kosong.
 */

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * RKK bermakna bila ada record dengan minimal satu dari
 * safetyObjectives / riskControls / procedures berisi teks non-kosong.
 * organization / hsePersonnel saja TIDAK cukup.
 */
export function hasMeaningfulRkkContent(records: unknown[]): boolean {
  return records.some((record) => {
    const r = asRecord(record);
    return (
      hasText(r.safetyObjectives) ||
      hasText(r.riskControls) ||
      hasText(r.procedures)
    );
  });
}

/**
 * JSA bermakna bila ada item dengan aktivitas atau bahaya terisi.
 * Field mengikuti ProjectJsaItem (project-data/types.ts): activity,
 * hazard, risk, control, responsiblePerson, ppe. Yang substantif untuk
 * gerbang kelengkapan adalah activity dan hazard — risk/control/PIC/APD
 * adalah pelengkap analisis, bukan bukti bahaya sudah diidentifikasi.
 */
export function hasMeaningfulJsaContent(items: unknown[]): boolean {
  return items.some((item) => {
    const r = asRecord(item);
    return hasText(r.activity) || hasText(r.hazard);
  });
}
