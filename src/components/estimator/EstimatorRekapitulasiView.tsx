import React, { useMemo } from "react";
import {
  FileCheck,
  TrendingUp,
  Layers,
  Download,
  ShieldCheck,
  PieChart as PieChartIcon,
} from "lucide-react";
import { Project, RabItem } from "../../types";
import { useCurrency } from "../../context/CurrencyContext";
import { computeRekapSummary } from "./rekapSummary";

interface EstimatorRekapitulasiViewProps {
  currentProject: Project | null;
  items: RabItem[];
  onOpenExportModal?: () => void;
  onOpenSpreadsheet?: () => void;
}

export const EstimatorRekapitulasiView: React.FC<EstimatorRekapitulasiViewProps> = ({
  currentProject,
  items,
  onOpenExportModal,
  onOpenSpreadsheet,
}) => {
  const { formatDisplay } = useCurrency();
  /* PAJAK OPT-IN (owner 2026-10-27): PPN/PPh TIDAK PERNAH otomatis.
   * - ppnEnabled/pphEnabled (default MATI) + pphPercent (default 0 —
   *   tarif PPh bervariasi menurut jenis pekerjaan, TIDAK dikarang)
   *   diatur di Pengaturan (EstimatorSettingsView / Pengaturan Terpadu).
   * - Anti hitung ganda: item manual yang dicentang "harga sudah
   *   termasuk PPN/PPh" (taxIncludedPpn/taxIncludedPph) DIKELUARKAN
   *   dari basis pajak itu (beserta overhead proporsionalnya).
   *   Spreadsheet sendiri tidak pernah menambah pajak (footer =
   *   biaya langsung saja), jadi tanpa centang itu pun tidak ada
   *   pajak ganda dari spreadsheet — ganda hanya mungkin bila harga
   *   input memang sudah termasuk pajak, dan itulah yang dicegah
   *   centang per-item ini. */
  const { categoryList, directCost, overheadNominal, profitNominal, profitPct, contingencyNominal, contingencyPct, markupNominal, markupPct, subtotalBeforeTax, ppnNominal, pphNominal, grandTotal, overheadPct, ppnPct, pphPct, ppnEnabled, pphEnabled, ppnExcludedCount, pphExcludedCount, unresolvedCount } =
    useMemo(() => computeRekapSummary(items, currentProject), [items, currentProject]);

  /* W1R-15: kontingensi & markup direksi adalah baris tangga kanonis
   * (engine sudah mengekspos nominal/persen/subtotal) — kaki tabel
   * wajib merendernya agar Σ baris tampil == grandTotal. Huruf baris
   * dialokasikan dinamis sesudah A/B/C agar rumus TOTAL selalu sama
   * dengan baris yang tampil; nominal 0 → baris tidak dirender dan
   * tampilan lama utuh. */
  const showContingency = contingencyNominal > 0;
  const showMarkup = markupNominal > 0;
  const showSubtotalBeforeTax = showContingency || showMarkup || ppnEnabled || pphEnabled;
  let nextLetterCode = 68; // 'D'
  const contingencyLetter = showContingency ? String.fromCharCode(nextLetterCode++) : null;
  const markupLetter = showMarkup ? String.fromCharCode(nextLetterCode++) : null;
  const ppnLetter = ppnEnabled ? String.fromCharCode(nextLetterCode++) : null;
  const pphLetter = pphEnabled ? String.fromCharCode(nextLetterCode++) : null;
  const preTaxLetters = [
    'A',
    'B',
    'C',
    ...(contingencyLetter ? [contingencyLetter] : []),
    ...(markupLetter ? [markupLetter] : []),
  ];
  const totalLetters = [
    ...preTaxLetters,
    ...(ppnLetter ? [ppnLetter] : []),
    ...(pphLetter ? [pphLetter] : []),
  ];

  const colors = [
    "#2563EB", "#0D9488", "#F59E0B", "#8B5CF6", "#EC4899",
    "#06B6D4", "#10B981", "#F97316", "#6366F1", "#3B82F6",
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px", width: "100%", maxWidth: "1600px", margin: "0 auto" }}>
      {/* 1. TOP STATS CARDS */}
      <div className="ezrab-rekap-metrics" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "14px" }}>
        {/* Card 1: Biaya Langsung */}
        <div className="ez-stat" style={{ background: "var(--ez-stat-sky)", borderRadius: "20px", padding: "20px", boxShadow: "0 4px 20px rgba(0,0,0,0.045)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(255, 255, 255, 0.88)" }}>Biaya Langsung (Real Cost)</span>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-color-surface)", color: "var(--ez-hue-blue-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Layers size={16} />
            </div>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
            {formatDisplay(directCost)}
          </div>
          <span style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.8)", marginTop: "4px", display: "block" }}>
            Total dari {items.length} item pekerjaan
          </span>
        </div>

        {/* Card 2: Overhead & Profit */}
        <div className="ez-stat" style={{ background: "var(--ez-stat-indigo)", borderRadius: "20px", padding: "20px", boxShadow: "0 4px 20px rgba(0,0,0,0.045)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
<span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(255, 255, 255, 0.88)" }}>Overhead & Keuntungan ({overheadPct}% + {profitPct}%)</span>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-color-surface)", color: "#16A34A", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <TrendingUp size={16} />
            </div>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
            {formatDisplay(overheadNominal + profitNominal)}
          </div>
          <span style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.8)", marginTop: "4px", display: "block" }}>
            Overhead {formatDisplay(overheadNominal)} + keuntungan {formatDisplay(profitNominal)}
          </span>
        </div>

        {/* Card 3: PPN — hanya tampil nominal bila ppnEnabled; bila
            mati, kartu jujur "Nonaktif" (bukan Rp0 yang menyesatkan). */}
        <div className="ez-stat" style={{ background: "var(--ez-stat-cream)", borderRadius: "20px", padding: "20px", boxShadow: "0 4px 20px rgba(0,0,0,0.045)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(255, 255, 255, 0.88)" }}>PPN {ppnPct}%</span>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-color-surface)", color: "var(--ez-hue-amber-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ShieldCheck size={16} />
            </div>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
            {ppnEnabled ? formatDisplay(ppnNominal) : "Nonaktif"}
          </div>
          <span style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.8)", marginTop: "4px", display: "block" }}>
            {ppnEnabled
              ? (ppnExcludedCount > 0 ? `Tidak dihitung untuk ${ppnExcludedCount} item yang harganya sudah termasuk PPN` : "Pajak pertambahan nilai resmi")
              : "Tidak ditambahkan — nyalakan di Pengaturan bila kontrak kena PPN"}
          </span>
        </div>

        {/* Card 3b: PPh — hanya bila pphEnabled (tarif diisi user, default 0). */}
        {pphEnabled && (
        <div className="ez-stat" style={{ background: "var(--ez-stat-cream)", borderRadius: "20px", padding: "20px", boxShadow: "0 4px 20px rgba(0,0,0,0.045)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(255, 255, 255, 0.88)" }}>PPh {pphPct}%</span>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-color-surface)", color: "var(--ez-hue-amber-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ShieldCheck size={16} />
            </div>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
            {formatDisplay(pphNominal)}
          </div>
          <span style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.8)", marginTop: "4px", display: "block" }}>
            {pphExcludedCount > 0 ? `Tidak dihitung untuk ${pphExcludedCount} item yang harganya sudah termasuk PPh` : "Pajak penghasilan (tarif diisi di Pengaturan)"}
          </span>
        </div>
        )}

        {/* Card 4: Grand Total RAB */}
        <div className="ez-stat" style={{ background: "var(--ez-stat-mint)", color: "var(--ez-color-text-primary)", borderRadius: "20px", padding: "20px", boxShadow: "0 4px 20px rgba(0,0,0,0.045)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(255, 255, 255, 0.88)" }}>Grand Total RAB Proyek</span>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-color-surface)", color: "var(--ez-hue-blue-text)", border: "1px solid rgba(255,255,255,0.4)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <FileCheck size={16} />
            </div>
          </div>
          <div style={{ fontSize: "21px", fontWeight: 800, color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
            {formatDisplay(grandTotal)}
          </div>
          <span style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.8)", marginTop: "4px", display: "block" }}>
            {ppnEnabled || pphEnabled ? "Termasuk overhead, keuntungan + pajak yang diaktifkan" : "Biaya langsung + overhead + keuntungan (pajak nonaktif)"}
            {showContingency || showMarkup ? " + kontingensi/markup direksi" : ""}
          </span>
        </div>
      </div>

      {/* 2. REKAPITULASI TABLE & VISUAL WEIGHTS */}
      <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "16px", padding: "24px", boxShadow: "0 1px 4px rgba(15,23,42,0.04)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px", marginBottom: "18px" }}>
          <div>
            <h3 style={{ fontSize: "16px", fontWeight: 800, color: "var(--ez-color-text-primary)", margin: 0 }}>
              Rekapitulasi Rencana Anggaran Biaya (RAB)
            </h3>
            <p style={{ fontSize: "12.5px", color: "#64748B", margin: "4px 0 0 0" }}>
              Rincian bobot dan subtotal biaya konstruksi per divisi WBS proyek
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {onOpenExportModal && (
              <button
                onClick={onOpenExportModal}
                disabled={items.length === 0}
                title={items.length === 0 ? 'Proyek ini belum punya item RAB — tambahkan item dulu sebelum mengekspor rekap.' : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "7px 14px",
                  borderRadius: "8px",
                  border: "1px solid var(--ez-hue-slate-border)",
                  background: "var(--ez-color-surface)",
                  color: "var(--ez-color-text-body)",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  cursor: items.length === 0 ? "not-allowed" : "pointer",
                  opacity: items.length === 0 ? 0.55 : 1,
                }}
              >
                <Download size={14} />
                <span>Ekspor Rekap</span>
              </button>
            )}
          </div>
        </div>

        {/* Visual Progress Composition Bar */}
        {categoryList.length > 0 && (
          <div style={{ marginBottom: "22px" }}>
            <div style={{ display: "flex", height: "12px", borderRadius: "6px", overflow: "hidden", gap: "2px", background: "var(--ez-color-surface-tertiary)" }}>
              {categoryList.map((cat, idx) => (
                <div
                  key={cat.no}
                  title={`${cat.name}: ${cat.weight.toFixed(2)}%`}
                  style={{
                    width: `${cat.weight}%`,
                    background: colors[idx % colors.length],
                    transition: "width 0.3s ease",
                  }}
                />
              ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", marginTop: "10px" }}>
              {categoryList.map((cat, idx) => (
                <div key={cat.no} style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11.5px", color: "var(--ez-color-text-slate)" }}>
                  <div style={{ width: "8px", height: "8px", borderRadius: "50%", background: colors[idx % colors.length] }} />
                  <span style={{ fontWeight: 600 }}>{cat.name}</span>
                  <span style={{ color: "#94A3B8" }}>({cat.weight.toFixed(1)}%)</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Table */}
        <div className="ezrab-rekap-wrap" style={{ overflowX: "auto", border: "1px solid var(--ez-color-border-line)", borderRadius: "10px" }}>
          <table className="ezrab-rekap-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr style={{ background: "var(--ez-color-surface-secondary)", borderBottom: "1px solid var(--ez-color-border-line)", color: "var(--ez-color-text-slate)", fontWeight: 700, fontSize: "12px" }}>
                <th style={{ padding: "12px 14px", textAlign: "center", width: "50px" }}>No</th>
                <th style={{ padding: "12px 14px", textAlign: "left" }}>Uraian Kelompok Pekerjaan (WBS)</th>
                <th style={{ padding: "12px 14px", textAlign: "center", width: "100px" }}>Jumlah Item</th>
                <th style={{ padding: "12px 14px", textAlign: "right", width: "180px" }}>Subtotal (Rp)</th>
                <th style={{ padding: "12px 14px", textAlign: "right", width: "110px" }}>Bobot (%)</th>
              </tr>
            </thead>
            <tbody>
              {categoryList.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: "36px", textAlign: "center", color: "#94A3B8" }}>
                    <div>Belum ada item pekerjaan di proyek ini.</div>
                    {onOpenSpreadsheet && (
                      <button type="button" onClick={onOpenSpreadsheet} style={{ marginTop: "12px", padding: "8px 16px", borderRadius: "8px", background: "var(--ez-color-primary)", color: "#fff", border: 0, fontSize: "13px", fontWeight: 650, cursor: "pointer" }}>
                        Tambah Item RAB
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                categoryList.map((cat) => (
                  <tr key={cat.no} style={{ borderBottom: "1px solid var(--ez-color-surface-tertiary)" }}>
                    <td style={{ padding: "11px 14px", textAlign: "center", color: "#64748B", fontWeight: 600 }}>
                      {cat.no}
                    </td>
                    <td style={{ padding: "11px 14px", fontWeight: 600, color: "var(--ez-color-text-primary)" }}>
                      {cat.name}
                    </td>
                    <td style={{ padding: "11px 14px", textAlign: "center", color: "#64748B" }}>
                      {cat.count}
                    </td>
                    <td style={{ padding: "11px 14px", textAlign: "right", fontWeight: 700, color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                      {formatDisplay(cat.total)}
                    </td>
                    <td style={{ padding: "11px 14px", textAlign: "right", fontWeight: 600, color: "var(--ez-hue-blue-text)", fontVariantNumeric: "tabular-nums" }}>
                      {cat.weight.toFixed(2)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {categoryList.length > 0 && (
              <tfoot>
                <tr style={{ background: "var(--ez-color-surface-secondary)", borderTop: "2px solid var(--ez-color-border-line)", fontWeight: 700 }}>
                  <td colSpan={3} style={{ padding: "11px 14px", textAlign: "right", color: "var(--ez-color-text-body)" }}>
                    Jumlah Biaya Langsung (A)
                  </td>
                  <td style={{ padding: "11px 14px", textAlign: "right", color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(directCost)}
                  </td>
                  <td style={{ padding: "11px 14px", textAlign: "right", color: "var(--ez-hue-blue-text)" }}>
                    100.00%
                  </td>
                </tr>
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Jasa Overhead Pelaksana ({overheadPct}%) (B)
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(overheadNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Keuntungan Pelaksana ({profitPct}%) (C)
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(profitNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                {showContingency && (
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Kontingensi ({contingencyPct}%) ({contingencyLetter})
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(contingencyNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                )}
                {showMarkup && (
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Markup Direksi ({markupPct}%) ({markupLetter})
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(markupNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                )}
                {showSubtotalBeforeTax && (
                <tr style={{ background: "var(--ez-color-surface-secondary)", borderTop: "1px solid var(--ez-color-border-line)", fontWeight: 700, color: "var(--ez-color-text-body)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Subtotal sebelum pajak ({preTaxLetters.join(" + ")})
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(subtotalBeforeTax)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                )}
                {ppnEnabled && (
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Pajak Pertambahan Nilai (PPN {ppnPct}%) ({ppnLetter})
                    {ppnExcludedCount > 0 ? ` — ${ppnExcludedCount} item sudah termasuk PPN, tidak dihitung lagi` : ""}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(ppnNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                )}
                {pphEnabled && (
                <tr style={{ background: "var(--ez-color-surface)", borderTop: "1px solid var(--ez-color-surface-tertiary)", color: "var(--ez-color-text-slate)" }}>
                  <td colSpan={3} style={{ padding: "9px 14px", textAlign: "right" }}>
                    Pajak Penghasilan (PPh {pphPct}%) ({pphLetter})
                    {pphExcludedCount > 0 ? ` — ${pphExcludedCount} item sudah termasuk PPh, tidak dihitung lagi` : ""}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(pphNominal)}
                  </td>
                  <td style={{ padding: "9px 14px", textAlign: "right", color: "#94A3B8" }}>—</td>
                </tr>
                )}
                <tr style={{ background: "var(--ez-hue-blue-bg)", borderTop: "2px solid var(--ez-hue-blue-border)", fontWeight: 800, fontSize: "14px" }}>
                  <td colSpan={3} style={{ padding: "13px 14px", textAlign: "right", color: "var(--ez-hue-blue-text-deep)" }}>
                    TOTAL BIAYA PROYEK ({totalLetters.join(" + ")})
                  </td>
                  <td style={{ padding: "13px 14px", textAlign: "right", color: "var(--ez-hue-blue-text)", fontVariantNumeric: "tabular-nums" }}>
                    {formatDisplay(grandTotal)}
                  </td>
                  <td style={{ padding: "13px 14px", textAlign: "right", color: "var(--ez-hue-blue-text)" }}>
                    100.00%
                  </td>
                </tr>
                {unresolvedCount > 0 && (
                <tr style={{ background: "var(--ez-hue-amber-bg)", borderTop: "1px solid var(--ez-hue-amber-border)" }}>
                  <td colSpan={5} style={{ padding: "9px 14px", textAlign: "right", color: "var(--ez-hue-amber-text)", fontSize: "12px", fontWeight: 600 }}>
                    {unresolvedCount} item belum memiliki harga dan TIDAK masuk total di atas — total bersifat PARSIAL sampai semua item berharga.
                  </td>
                </tr>
                )}
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
