import React, { useEffect, useRef, useState } from "react";
import {
  Settings,
  Save,
  Check,
  ShieldCheck,
  Percent,
  MapPin,
  FileSpreadsheet,
} from "lucide-react";
import { Project, RabItem } from "../../types";
import { resolveProjectFormConfig } from "../../engine/projectCostConfig";

interface EstimatorSettingsViewProps {
  currentProject: Project | null;
  onUpdateSettings?: (settings: any) => void;
  /** Tombol Export yang dipindah dari header (owner 2026-10-27). */
  onOpenExportModal?: () => void;
}

export const EstimatorSettingsView: React.FC<EstimatorSettingsViewProps> = ({
  currentProject,
  onUpdateSettings,
  onOpenExportModal,
}) => {
  // D-77/NEW-08: nilai awal dari resolver kanonis (field proyek →
  // costSummary → default) — sama dengan Rekapitulasi. Bentuk lama
  // `(field) ?? 0` menampilkan 0 untuk proyek yang konfigurasinya hanya
  // hidup di costSummary, lalu Save menimpa nilai itu dengan 0.
  const [overheadPercent, setOverheadPercent] = useState<number>(
    () => resolveProjectFormConfig(currentProject).overheadPercent
  );
  // Audit Area A (2026-12-02): kartu "Overhead & Jasa Kontraktor"
  // hanya punya input overhead — profit (jasa) tidak bisa diatur dari
  // Pengaturan Estimasi padahal Rekapitulasi memisahkannya. Input
  // profit ditambahkan dengan pola yang sama.
  const [profitPercent, setProfitPercent] = useState<number>(
    () => resolveProjectFormConfig(currentProject).profitPercent
  );
  const [ppnPercent, setPpnPercent] = useState<number>(
    () => resolveProjectFormConfig(currentProject).ppnPercent
  );
  /* Pajak OPT-IN (owner 2026-10-27): default MATI — Rekap tidak pernah
   * menambah PPN/PPh kecuali dicentang di sini. pphPercent default 0
   * (tidak ada tarif PPh tunggal yang dikarang). */
  const [ppnEnabled, setPpnEnabled] = useState<boolean>(
    () => resolveProjectFormConfig(currentProject).ppnEnabled
  );
  const [pphEnabled, setPphEnabled] = useState<boolean>(
    () => resolveProjectFormConfig(currentProject).pphEnabled
  );
  const [pphPercent, setPphPercent] = useState<number>(
    () => resolveProjectFormConfig(currentProject).pphPercent
  );
  const [selectedRegion, setSelectedRegion] = useState<string>(
    (currentProject as any)?.region || ""
  );
  const [isSaved, setIsSaved] = useState(false);

  // W1 RAB (2026-12-01): komponen ini TIDAK di-remount saat proyek aktif
  // berganti (RabEstimasiView merendernya tanpa key proyek), sehingga
  // state useState di atas mempertahankan nilai proyek SEBELUMNYA.
  // Menekan "Terapkan Perubahan" sesudah ganti proyek menulis overhead
  // + flag pajak proyek lama ke proyek baru (kontaminasi lintas-proyek).
  // Sinkronkan ulang setiap id proyek berubah — pola yang sama dengan
  // UnifiedSettingsView. Ref mencegah sinkronisasi menimpa ketikan
  // pengguna pada proyek yang sama (efek hanya jalan saat id berganti).
  const syncedProjectIdRef = useRef<string | null>(currentProject?.id ?? null);
  useEffect(() => {
    const pid = currentProject?.id ?? null;
    if (pid === syncedProjectIdRef.current) return;
    syncedProjectIdRef.current = pid;
    const cfg = resolveProjectFormConfig(currentProject);
    setOverheadPercent(cfg.overheadPercent);
    setProfitPercent(cfg.profitPercent);
    setPpnPercent(cfg.ppnPercent);
    setPpnEnabled(cfg.ppnEnabled);
    setPphEnabled(cfg.pphEnabled);
    setPphPercent(cfg.pphPercent);
    setSelectedRegion((currentProject as any)?.region || "");
    setIsSaved(false);
  }, [currentProject]);

  const handleSave = () => {
    // W1 RAB: atribut min/max input number tidak mengikat nilai KETIKAN
    // (pengguna bisa mengetik -5 atau 999). Persen negatif mengurangi
    // grand total di bawah biaya langsung tanpa label apa pun (probe
    // W1 H1). Clamp ke rentang yang dinyatakan input itu sendiri.
    const clampPct = (v: number, max: number) =>
      Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0;
    const nextOverhead = clampPct(overheadPercent, 50);
    const nextProfit = clampPct(profitPercent, 50);
    const nextPpn = clampPct(ppnPercent, 25);
    const nextPph = clampPct(pphPercent, 25);
    setOverheadPercent(nextOverhead);
    setProfitPercent(nextProfit);
    setPpnPercent(nextPpn);
    setPphPercent(nextPph);
    onUpdateSettings?.({
      overheadPercent: nextOverhead,
      profitPercent: nextProfit,
      ppnPercent: nextPpn,
      ppnEnabled,
      pphEnabled,
      pphPercent: nextPph,
      region: selectedRegion,
    });
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

  return (
    <div className="ez-rabset" style={{ display: "flex", flexDirection: "column", gap: "20px", width: "100%", maxWidth: "1600px", margin: "0 auto" }}>
      {/* 1. HEADER */}
      <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "18px 20px", boxShadow: "0 1px 3px rgba(15,23,42,0.04)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
          <div>
            <h3 style={{ fontSize: "16px", fontWeight: 800, color: "var(--ez-color-text-primary)", margin: 0 }}>
              Pengaturan & Parameter Estimasi Proyek
            </h3>
            <p style={{ fontSize: "12.5px", color: "#64748B", margin: "3px 0 0 0" }}>
              Konfigurasi persentase margin overhead, tarif pajak PPN, dan wilayah proyek (metadata)
            </p>
          </div>

          <div className="ez-rabset-actions" style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {onOpenExportModal && (
              <button
                onClick={onOpenExportModal}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "8px 18px",
                  borderRadius: "8px",
                  background: "var(--ez-color-surface)",
                  border: "1px solid var(--ez-hue-slate-border)",
                  color: "var(--ez-color-text-body)",
                  fontSize: "13px",
                  fontWeight: 650,
                  cursor: "pointer",
                }}
              >
                <FileSpreadsheet size={16} />
                <span>Export</span>
              </button>
            )}
            <button
              onClick={handleSave}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "8px 18px",
                borderRadius: "8px",
                background: isSaved ? "#10B981" : "#2563EB",
                color: "#FFFFFF",
                fontSize: "13px",
                fontWeight: 650,
                cursor: "pointer",
                border: "none",
                transition: "all 0.2s ease",
              }}
            >
              {isSaved ? <Check size={16} /> : <Save size={16} />}
              <span>{isSaved ? "Tersimpan" : "Terapkan Perubahan"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. SETTINGS CARDS GRID */}
      <div className="ezrab-rabs-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "18px" }}>
        {/* Card 1: Overhead & Keuntungan */}
        <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-hue-blue-bg)", color: "var(--ez-hue-blue-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Percent size={16} />
            </div>
            <div>
              <h4 style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: 0 }}>
                Overhead & Jasa Kontraktor
              </h4>
              <span style={{ fontSize: "11.5px", color: "#64748B" }}>Persentase margin jasa pelaksanaan</span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <input
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={overheadPercent}
              onChange={(e) => setOverheadPercent(Number(e.target.value))}
              style={{
                width: "100px",
                height: "38px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid var(--ez-hue-slate-border)",
                fontSize: "14px",
                fontWeight: 700,
                color: "var(--ez-color-text-primary)",
                outline: "none",
              }}
            />
            <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-slate)" }}>%</span>
            <span style={{ fontSize: "11.5px", color: "#64748B" }}>Overhead</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "10px" }}>
            <input
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={profitPercent}
              onChange={(e) => setProfitPercent(Number(e.target.value))}
              aria-label="Profit / jasa kontraktor (%)"
              style={{
                width: "100px",
                height: "38px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid var(--ez-hue-slate-border)",
                fontSize: "14px",
                fontWeight: 700,
                color: "var(--ez-color-text-primary)",
                outline: "none",
              }}
            />
            <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-slate)" }}>%</span>
            <span style={{ fontSize: "11.5px", color: "#64748B" }}>Profit / jasa kontraktor</span>
          </div>
          <p style={{ fontSize: "11.5px", color: "#94A3B8", marginTop: "8px", margin: 0 }}>
            Standar umum PU / LKPP: 5% - 15% untuk pekerjaan konstruksi sipil & gedung.
          </p>
        </div>

        {/* Card 2: Pajak Pertambahan Nilai (PPN) — OPT-IN */}
        <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-hue-amber-bg-deep)", color: "var(--ez-hue-amber-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ShieldCheck size={16} />
            </div>
            <div>
              <h4 style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: 0 }}>
                Pajak Pertambahan Nilai (PPN)
              </h4>
              <span style={{ fontSize: "11.5px", color: "#64748B" }}>Pajak resmi pengadaan barang & jasa</span>
            </div>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 650, color: "var(--ez-color-text-primary)", cursor: "pointer", marginBottom: "12px" }}>
            <input type="checkbox" checked={ppnEnabled} onChange={(e) => setPpnEnabled(e.target.checked)} style={{ width: "17px", height: "17px", accentColor: "#2563EB" }} />
            Tambahkan PPN di Rekapitulasi
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <input
              type="number"
              min={0}
              max={25}
              step={1}
              value={ppnPercent}
              onChange={(e) => setPpnPercent(Number(e.target.value))}
              disabled={!ppnEnabled}
              style={{
                width: "100px",
                height: "38px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid var(--ez-hue-slate-border)",
                fontSize: "14px",
                fontWeight: 700,
                color: "var(--ez-color-text-primary)",
                outline: "none",
                opacity: ppnEnabled ? 1 : 0.5,
              }}
            />
            <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-slate)" }}>%</span>
          </div>
          <p style={{ fontSize: "11.5px", color: "#94A3B8", marginTop: "8px", margin: 0 }}>
            Bila tidak dicentang, Rekap tidak menambah PPN sama sekali — sesuai UU HPP, tarif PPN konstruksi adalah 11% (atau 12% bila berlaku).
          </p>
        </div>

        {/* Card 2b: Pajak Penghasilan (PPh) — OPT-IN, tarif diisi user */}
        <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-hue-amber-bg-deep)", color: "var(--ez-hue-amber-text)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <ShieldCheck size={16} />
            </div>
            <div>
              <h4 style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: 0 }}>
                Pajak Penghasilan (PPh)
              </h4>
              <span style={{ fontSize: "11.5px", color: "#64748B" }}>Dipotong/ditambahkan di Rekap bila dicentang</span>
            </div>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 650, color: "var(--ez-color-text-primary)", cursor: "pointer", marginBottom: "12px" }}>
            <input type="checkbox" checked={pphEnabled} onChange={(e) => setPphEnabled(e.target.checked)} style={{ width: "17px", height: "17px", accentColor: "#2563EB" }} />
            Tambahkan PPh di Rekapitulasi
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <input
              type="number"
              min={0}
              max={25}
              step={0.5}
              value={pphPercent}
              onChange={(e) => setPphPercent(Number(e.target.value))}
              disabled={!pphEnabled}
              style={{
                width: "100px",
                height: "38px",
                padding: "0 12px",
                borderRadius: "8px",
                border: "1px solid var(--ez-hue-slate-border)",
                fontSize: "14px",
                fontWeight: 700,
                color: "var(--ez-color-text-primary)",
                outline: "none",
                opacity: pphEnabled ? 1 : 0.5,
              }}
            />
            <span style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-slate)" }}>%</span>
          </div>
          <p style={{ fontSize: "11.5px", color: "#94A3B8", marginTop: "8px", margin: 0 }}>
            Tidak ada tarif PPh tunggal yang dipakai sebagai default — isi sesuai jenis pekerjaan/kontrak. Bila 0, nominal PPh = 0.
          </p>
        </div>

        {/* Card 3: Wilayah & Indeks Kemahalan */}
        <div style={{ background: "var(--ez-color-surface)", border: "1px solid var(--ez-color-border-line)", borderRadius: "14px", padding: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
            <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--ez-hue-green-bg)", color: "var(--ez-hue-green-text-bright)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <MapPin size={16} />
            </div>
            <div>
              <h4 style={{ fontSize: "14px", fontWeight: 700, color: "var(--ez-color-text-primary)", margin: 0 }}>
                Wilayah Proyek
              </h4>
              <span style={{ fontSize: "11.5px", color: "#64748B" }}>Metadata lokasi proyek</span>
            </div>
          </div>

          <select
            value={selectedRegion}
            onChange={(e) => setSelectedRegion(e.target.value)}
            style={{
              width: "100%",
              height: "38px",
              padding: "0 12px",
              borderRadius: "8px",
              border: "1px solid var(--ez-hue-slate-border)",
              fontSize: "13px",
              color: "var(--ez-color-text-primary)",
              fontWeight: 600,
              background: "var(--ez-color-surface)",
              outline: "none",
            }}
          >
            <option value="">Pilih wilayah…</option>
            <option value="JAWA_TIMUR">Jawa Timur (Surabaya, Malang, Sidoarjo)</option>
            <option value="DKI_JAKARTA">DKI Jakarta & Bodetabek</option>
            <option value="JAWA_BARAT">Jawa Barat (Bandung, Cirebon, dll)</option>
            <option value="JAWA_TENGAH">Jawa Tengah & DIY Yogyakarta</option>
            <option value="BALI_NUSA">Bali & Nusa Tenggara</option>
            <option value="SUMATERA">Sumatera (Medan, Palembang, dll)</option>
            <option value="KALIMANTAN">Kalimantan</option>
            <option value="SULAWESI">Sulawesi</option>
            <option value="PAPUA_MALUKU">Papua & Maluku</option>
          </select>
          <p style={{ fontSize: "11.5px", color: "#94A3B8", marginTop: "8px", margin: 0, lineHeight: 1.5 }}>
            Wilayah tersimpan sebagai <strong>metadata proyek</strong> dan saat ini <strong>belum memengaruhi
            harga</strong> — tidak ada pengali koefisien wilayah yang diterapkan. Harga mengikuti sumber
            resmi/referensi per item. (Angka "indeks kemahalan" lama dihapus karena tidak ada perhitungan
            yang mengonsumsinya.)
          </p>
        </div>

        {/* Card 4 (Skema Pembulatan) DIHAPUS dari panel ini: nilainya tersimpan
            tetapi tidak dibaca perhitungan/tampilan mana pun, sehingga kontrolnya
            menyesatkan. Pengaturan pembulatan dikelola di Pengaturan Terpadu. */}
      </div>
    </div>
  );
};
