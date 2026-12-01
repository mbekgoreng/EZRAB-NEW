import React, { useState, useMemo } from "react";
import {
  Search,
  Calculator,
  Layers,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  Filter,
} from "lucide-react";
import { Project, RabItem } from "../../types";
import { formatCurrencyIDR, formatNumberID } from "../../calculations/decimalEngine";
import { officialAhspRepository } from "../../data/nationalCostDatabase/officialAhspRepository";
import { resolveAhspItemDisplay, type AhspItemDisplay } from "./ahspItemDisplay";
import { getProjectAhspRows } from "../../engine/ahsp/ahspCounting";

/**
 * A3 residual (2026-11-15) — satuan TAMPIL satu baris RAB.
 *
 * Baris RAB (`RabItem`) TIDAK membawa `unitDisplay` — field itu hanya ada
 * di `NationalAHSPItem` registry (D-55 narrowing) — jadi adopsi harfiah
 * `item.unitDisplay ?? item.unit` di sini bukan hanya no-op, tapi error
 * tipe. Satuan tampil diambil dari item resmi yang SUDAH di-resolve
 * untuk kartu ini (`matchOfficial`, dari `resolveAhspItemDisplay`):
 * bila baris cocok dengan item resmi Bina Marga DAN satuan tersimpan
 * baris sama dengan satuan mentah item resmi, tampilkan `unitDisplay`
 * (satuan kanonis hasil-resolver, mis. "m'" untuk G.166); selain itu
 * tampilkan satuan baris apa adanya.
 *
 * Guard kesetaraan satuan mencegah salah label bila satuan baris sudah
 * diedit user (atau item berasal dari dataset lama): satuan tampil
 * tidak boleh berbeda dari satuan tersimpan baris.
 *
 * DISPLAY ONLY: nilai ini hanya mengalir ke dua node teks JSX kartu
 * (baris meta + sufiks "/ satuan" pada HSP). Tidak ada jalur resolusi
 * harga, payload sinkron, atau nilai tersimpan yang membacanya —
 * resolusi harga tetap memakai `unit` mentah via `resolveAhspItemDisplay`.
 */
export function displayUnitForRow(item: RabItem, matchOfficial: AhspItemDisplay["matchOfficial"]): string {
  if (matchOfficial && matchOfficial.unit === item.unit && matchOfficial.unitDisplay) {
    return matchOfficial.unitDisplay;
  }
  return item.unit;
}

interface EstimatorAhspViewProps {
  currentProject: Project | null;
  items: RabItem[];
  onOpenInspector?: (item: RabItem) => void;
  onOpenSpreadsheet?: () => void;
}

export const EstimatorAhspView: React.FC<EstimatorAhspViewProps> = ({
  currentProject,
  items,
  onOpenInspector,
  onOpenSpreadsheet,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [expandedAhspIds, setExpandedAhspIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (id: string) => {
    setExpandedAhspIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Extract unique AHSP items from project RAB.
  // D-73 (Batch F): populasi kanonis — SATU aturan hitung yang dipakai
  // bersama LaporanView (engine/ahsp/ahspCounting): baris RAB berkode,
  // satu baris = satu analisa. Aturannya tidak berubah di sini (filter
  // yang sama dipindahkan ke helper), yang berubah adalah Laporan yang
  // kini memakai aturan yang sama (tanpa dedup kode + tanpa tambahan
  // master legacy).
  const projectAhspList = useMemo(() => {
    return getProjectAhspRows(items);
  }, [items]);

  // "Terhubung" yang JUJUR: hanya item yang kodenya benar-benar cocok dengan
  // AHSP resmi di repository, atau yang membawa snapshot AHSP nyata. Item
  // berkode WBS sembarang TIDAK dihitung terhubung.
  const officialMatchCount = useMemo(() => {
    return projectAhspList.filter((it) => {
      if (it.ahspSnapshot) return true;
      const code = it.code || it.ahspCode;
      return code ? !!officialAhspRepository.getOfficialAhsp(code) : false;
    }).length;
  }, [projectAhspList]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.category) set.add(it.category);
    });
    return Array.from(set);
  }, [items]);

  const filteredItems = useMemo(() => {
    return projectAhspList.filter((it) => {
      const matchSearch =
        searchQuery === "" ||
        it.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (it.code && it.code.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (it.ahspCode && it.ahspCode.toLowerCase().includes(searchQuery.toLowerCase())) ||
        // Audit Area B B-05: kode standar Bina Marga parenthesized
        // (2.3.(21a) = B.38) ikut cocok lewat resolusi repository.
        (officialAhspRepository.getOfficialAhsp(it.ahspCode || it.code || "")?.standardCode ?? "")
          .toLowerCase()
          .includes(searchQuery.toLowerCase());

      const matchCat = selectedCategory === "ALL" || it.category === selectedCategory;
      return matchSearch && matchCat;
    });
  }, [projectAhspList, searchQuery, selectedCategory]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px", width: "100%", maxWidth: "1600px", margin: "0 auto" }}>
      {/* 1. HEADER & FILTER BAR */}
      <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "18px 20px", boxShadow: "0 1px 3px rgba(15,23,42,0.04)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px", marginBottom: "14px" }}>
          <div>
            <h3 style={{ fontSize: "16px", fontWeight: 800, color: "var(--ez-color-text-primary)", margin: 0 }}>
              Analisa Harga Satuan Pekerjaan (AHSP) Proyek
            </h3>
            <p style={{ fontSize: "12.5px", color: "#64748B", margin: "3px 0 0 0" }}>
              Dekomposisi koefisien upah, material, dan alat berstandar SNI / PUPR 2026 yang aktif pada proyek ini
            </p>
          </div>
          <div style={{ fontSize: "12.5px", fontWeight: 700, color: "var(--ez-hue-blue-text)", background: "var(--ez-hue-blue-bg)", padding: "6px 12px", borderRadius: "8px", border: "1px solid var(--ez-hue-blue-border)" }}>
            {officialMatchCount} dari {projectAhspList.length} Analisa Cocok AHSP Resmi
          </div>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: 1, minWidth: "240px" }}>
            <Search size={15} color="#94A3B8" style={{ position: "absolute", left: "12px", top: "11px" }} />
            <input
              type="text"
              placeholder="Cari kode AHSP atau uraian analisa pekerjaan..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: "100%",
                height: "38px",
                paddingLeft: "36px",
                paddingRight: "12px",
                borderRadius: "8px",
                border: "1px solid var(--ez-hue-slate-border)",
                fontSize: "13px",
                color: "var(--ez-color-text-primary)",
                outline: "none",
              }}
            />
          </div>

          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            style={{
              height: "38px",
              padding: "0 14px",
              borderRadius: "8px",
              border: "1px solid var(--ez-hue-slate-border)",
              fontSize: "13px",
              color: "var(--ez-color-text-body)",
              fontWeight: 500,
              background: "var(--ez-color-surface)",
              outline: "none",
            }}
          >
            <option value="ALL">Semua Kategori ({projectAhspList.length})</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. AHSP CARDS LIST */}
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {filteredItems.length === 0 ? (
          <div style={{ background: "var(--ez-color-surface)", border: "1px dashed var(--ez-hue-slate-border)", borderRadius: "14px", padding: "40px", textAlign: "center", color: "#64748B" }}>
            <Calculator size={36} color="#94A3B8" style={{ margin: "0 auto 12px" }} />
            {items.length === 0 ? (
              <>
                <h4 style={{ fontSize: "15px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: "0 0 4px" }}>
                  Proyek belum punya item RAB
                </h4>
                <p style={{ fontSize: "13px", color: "#94A3B8", margin: "0 0 14px" }}>
                  Analisa harga satuan muncul dari item RAB proyek ini. Tambahkan item dulu di spreadsheet RAB.
                </p>
                {onOpenSpreadsheet && (
                  <button type="button" onClick={onOpenSpreadsheet} style={{ padding: "8px 16px", borderRadius: "8px", background: "var(--ez-color-primary)", color: "#fff", border: 0, fontSize: "13px", fontWeight: 650, cursor: "pointer" }}>
                    Tambah Item RAB
                  </button>
                )}
              </>
            ) : (
              <>
                <h4 style={{ fontSize: "15px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: "0 0 4px" }}>
                  Tidak Ada Analisa Harga Satuan yang Sesuai
                </h4>
                <p style={{ fontSize: "13px", color: "#94A3B8", margin: 0 }}>
                  Coba gunakan kata kunci pencarian lain atau pilih kategori yang berbeda.
                </p>
              </>
            )}
          </div>
        ) : (
          filteredItems.map((item, idx) => {
            const isExpanded = !!expandedAhspIds[item.id];
            const { snap, code, matchOfficial, resolvedOfficial, unitPrice, storedPrice, catalogPrice, statusBadge, isStale, materials, labors, equipments } =
              resolveAhspItemDisplay(item);
            // A3 (2026-11-15): satuan TAMPIL kartu — display-only, lihat
            // displayUnitForRow. Dipakai di baris meta + sufiks HSP agar
            // keduanya konsisten; harga/resolusi tidak membaca nilai ini.
            const displayUnit = displayUnitForRow(item, matchOfficial);

            return (
              <div
                key={item.id}
                className="ezrab-ahsp-card"
                style={{
                  background: "var(--ez-color-surface)",
                  border: "1px solid var(--ez-color-border-line)",
                  borderRadius: "14px",
                  overflow: "hidden",
                  boxShadow: "0 1px 3px rgba(15,23,42,0.03)",
                  transition: "border-color 0.2s ease",
                }}
              >
                {/* Header Row */}
                <div
                  className="ezrab-ahsp-card-head"
                  onClick={() => toggleExpand(item.id)}
                  style={{
                    padding: "16px 20px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    cursor: "pointer",
                    background: isExpanded ? "var(--ez-hue-slate-bg)" : "var(--ez-color-surface)",
                    borderBottom: isExpanded ? "1px solid var(--ez-color-border-line)" : "none",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0, flex: 1 }}>
                    <button
                      type="button"
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#64748B",
                        padding: 0,
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </button>
                    <span
                      style={{
                        fontFamily: "var(--ezrab-font-mono)",
                        fontWeight: 750,
                        fontSize: "12px",
                        color: "var(--ez-hue-blue-text)",
                        background: "var(--ez-hue-blue-bg)",
                        padding: "3px 8px",
                        borderRadius: "5px",
                        border: "1px solid var(--ez-hue-blue-border)",
                        flexShrink: 0,
                      }}
                    >
                      {code}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="ezrab-ahsp-title" style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {item.description}
                      </div>
                      <div className="ezrab-ahsp-meta" style={{ fontSize: "11.5px", color: "#64748B", marginTop: "2px" }}>
                        Kategori: {item.category} • Satuan: <strong>{displayUnit || "—"}</strong> • Sumber:{" "}
                        {snap?.sourceDocument || (matchOfficial ? "Database AHSP Resmi EZRAB" : "Belum terhubung ke AHSP resmi")}
                      </div>
                      <div className="ezrab-ahsp-badgerow" style={{ fontSize: "11.5px", marginTop: "3px", display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontWeight: 700,
                            padding: "1px 8px",
                            borderRadius: "999px",
                            background: statusBadge === 'FULL' ? "#DCFCE7" : statusBadge === 'PARTIAL' ? "#FEF3C7" : "#F1F5F9",
                            color: statusBadge === 'FULL' ? "#15803D" : statusBadge === 'PARTIAL' ? "#B45309" : "#64748B",
                          }}
                        >
                          {statusBadge === 'FULL' ? "Harga lengkap" : statusBadge === 'PARTIAL' ? "Harga parsial*" : "Harga belum tersedia"}
                        </span>
                        {unitPrice != null && (
                          <span style={{ color: "#64748B" }}>
                            Sumber harga: {storedPrice != null ? "tersimpan di item" : "katalog AHSP terbaru"}
                          </span>
                        )}
                        {isStale && (
                          <span style={{ color: "#B45309" }}>
                            Harga tersimpan berbeda dari katalog terbaru ({formatCurrencyIDR(catalogPrice)}).
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="ezrab-ahsp-price" style={{ display: "flex", alignItems: "center", gap: "16px", flexShrink: 0, marginLeft: "12px" }}>
                    <div style={{ textAlign: "right" }}>
                      <span style={{ fontSize: "11px", color: "#64748B", display: "block" }}>Harga Satuan (HSP)</span>
                      <span style={{ fontSize: "15px", fontWeight: 800, color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                        {formatCurrencyIDR(unitPrice)} <span style={{ fontSize: "11.5px", color: "#64748B" }}>/ {displayUnit}</span>
                      </span>
                    </div>

                    {onOpenInspector && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenInspector(item);
                        }}
                        style={{
                          padding: "6px 12px",
                          borderRadius: "7px",
                          border: "1px solid var(--ez-hue-slate-border)",
                          background: "var(--ez-color-surface)",
                          color: "var(--ez-hue-blue-text)",
                          fontSize: "12px",
                          fontWeight: 600,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                        }}
                      >
                        <span>Rincian</span>
                        <ExternalLink size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded Decomposition Table */}
                {isExpanded && (
                  <div className="ezrab-ahsp-detail" style={{ padding: "18px 20px", background: "var(--ez-color-surface)" }}>
                    {materials.length === 0 && labors.length === 0 && equipments.length === 0 ? (
                      <div style={{ padding: "16px", background: "var(--ez-color-surface-secondary)", borderRadius: "8px", fontSize: "12.5px", color: "#64748B", textAlign: "center" }}>
                        Dekomposisi koefisien AHSP mengacu pada standar umum analisa satuan nasional. Klik tombol <strong>Rincian</strong> untuk melihat atau menyesuaikan koefisien bahan dan upah di Work Item Inspector.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                        {/* Labor Component Table */}
                        {labors.length > 0 && (
                          <div>
                            <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ez-color-text-strong)", marginBottom: "6px" }}>
                              A. Tenaga Kerja (Upah)
                            </div>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                              <thead>
                                <tr style={{ background: "var(--ez-color-surface-secondary)", borderBottom: "1px solid var(--ez-color-border-line)", color: "#64748B" }}>
                                  <th style={{ padding: "6px 8px", textAlign: "left" }}>Uraian Tenaga Kerja</th>
                                  <th style={{ padding: "6px 8px", textAlign: "center", width: "80px" }}>Satuan</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "100px" }}>Koefisien</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "130px" }}>Harga Satuan (Rp)</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "140px" }}>Subtotal (Rp)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {labors.map((l, lIdx) => (
                                  <tr key={lIdx} style={{ borderBottom: "1px solid var(--ez-color-surface-tertiary)" }}>
                                    <td style={{ padding: "6px 8px", color: "var(--ez-color-text-primary)", fontWeight: 500 }}>{l.name}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "center", color: "#64748B" }}>{l.unit}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatNumberID(l.coefficient, 4)}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{l.unitPrice === null || l.unitPrice === undefined ? "—" : l.unitPrice.toLocaleString("id-ID")}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600, color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                                      {formatCurrencyIDR(l.unitPrice === null || l.unitPrice === undefined ? null : (l.coefficient || 0) * l.unitPrice)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Material Component Table */}
                        {materials.length > 0 && (
                          <div>
                            <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ez-color-text-strong)", marginBottom: "6px" }}>
                              B. Bahan / Material
                            </div>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                              <thead>
                                <tr style={{ background: "var(--ez-color-surface-secondary)", borderBottom: "1px solid var(--ez-color-border-line)", color: "#64748B" }}>
                                  <th style={{ padding: "6px 8px", textAlign: "left" }}>Uraian Bahan</th>
                                  <th style={{ padding: "6px 8px", textAlign: "center", width: "80px" }}>Satuan</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "100px" }}>Koefisien</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "130px" }}>Harga Satuan (Rp)</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "140px" }}>Subtotal (Rp)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {materials.map((m, mIdx) => (
                                  <tr key={mIdx} style={{ borderBottom: "1px solid var(--ez-color-surface-tertiary)" }}>
                                    <td style={{ padding: "6px 8px", color: "var(--ez-color-text-primary)", fontWeight: 500 }}>{m.name}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "center", color: "#64748B" }}>{m.unit}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatNumberID(m.coefficient, 4)}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{m.unitPrice === null || m.unitPrice === undefined ? "—" : m.unitPrice.toLocaleString("id-ID")}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600, color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                                      {formatCurrencyIDR(m.unitPrice === null || m.unitPrice === undefined ? null : (m.coefficient || 0) * m.unitPrice)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Equipment Component Table — komponen Alat SUDAH
                            dihitung (snap/resolver) tetapi dulu tidak pernah
                            dirender; sekarang ditampilkan seperti Bahan/Upah. */}
                        {equipments.length > 0 && (
                          <div>
                            <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ez-color-text-strong)", marginBottom: "6px" }}>
                              C. Peralatan (Alat)
                            </div>
                            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                              <thead>
                                <tr style={{ background: "var(--ez-color-surface-secondary)", borderBottom: "1px solid var(--ez-color-border-line)", color: "#64748B" }}>
                                  <th style={{ padding: "6px 8px", textAlign: "left" }}>Uraian Peralatan</th>
                                  <th style={{ padding: "6px 8px", textAlign: "center", width: "80px" }}>Satuan</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "100px" }}>Koefisien</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "130px" }}>Harga Satuan (Rp)</th>
                                  <th style={{ padding: "6px 8px", textAlign: "right", width: "140px" }}>Subtotal (Rp)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {equipments.map((eq, eqIdx) => (
                                  <tr key={eqIdx} style={{ borderBottom: "1px solid var(--ez-color-surface-tertiary)" }}>
                                    <td style={{ padding: "6px 8px", color: "var(--ez-color-text-primary)", fontWeight: 500 }}>{eq.name}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "center", color: "#64748B" }}>{eq.unit}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatNumberID(eq.coefficient, 4)}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{eq.unitPrice === null || eq.unitPrice === undefined ? "—" : eq.unitPrice.toLocaleString("id-ID")}</td>
                                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600, color: "var(--ez-color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                                      {formatCurrencyIDR(eq.unitPrice === null || eq.unitPrice === undefined ? null : (eq.coefficient || 0) * eq.unitPrice)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
