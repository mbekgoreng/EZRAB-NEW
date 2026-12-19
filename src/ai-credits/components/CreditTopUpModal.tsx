/**
 * Modal top-up kredit — SIMULASI FRONTEND + jalur checkout online.
 * Desain v2 ACC owner 2026-12-13: panel gradasi biru, kartu paket 2×2,
 * tombol "Bayar Rp…" tanpa nama gateway di UI.
 * Jalur simulasi tidak memotong saldo dan tidak menyatakan transaksi
 * berhasil; tombol simulasi hanya menambah saldo mock.
 * Jalur online hanya muncul bila VITE_MIDTRANS_CLIENT_KEY terpasang;
 * bila tidak, catatan jujur pembayaran belum terhubung ditampilkan.
 * Kredit dari jalur online diberikan SERVER dari webhook terverifikasi —
 * callback Snap di sini hanya umpan balik.
 *
 * Tier mengikuti penawaran kanonis Spec v1.0 §7.2 (K6): 4 pilihan,
 * tanpa bonus, tidak kedaluwarsa.
 *
 * B11: tombol simulasi HANYA tampil bila sumber saldo adalah simulasi
 * (mode demo). Bila saldo berasal dari server, top-up simulasi tidak
 * boleh mengubah angka yang tampil sebagai saldo server.
 */
import React, { useState } from 'react';
import { X, Info, CheckCircle2, Check } from 'lucide-react';
import { TOPUP_OFFERS, topUpOfferFor } from '../config';
import { formatRupiah, formatCredits } from '../format';
import { useCreditSimulation } from '../useCreditSimulation';
import { useAuth } from '../../auth/AuthContext';
import { isOnlinePaymentConfigured, startOnlineCheckout } from '../../billing/checkoutClient';
import { getPlanDefinition, type PlanId } from '../../billing/plans';

interface Props {
  onClose: () => void;
  workspaceId?: string;
}

/** Badge paket: hemat dihitung jujur dari harga/kredit vs paket terkecil. */
function badgeFor(credits: number, priceIdr: number): string | null {
  if (credits === 1500) return 'PALING LARIS';
  const base = TOPUP_OFFERS[0];
  const basePer = base.priceIdr / base.credits;
  const per = priceIdr / credits;
  if (per >= basePer) return null;
  return `HEMAT ${Math.round((1 - per / basePer) * 100)}%`;
}

export const CreditTopUpModal: React.FC<Props> = ({ onClose, workspaceId }) => {
  const { topUp, balance, source, refresh } = useCreditSimulation();
  const auth = useAuth();
  const [done, setDone] = useState(false);
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineNote, setOnlineNote] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string>(TOPUP_OFFERS[0].itemId);
  const [selectedPlan, setSelectedPlan] = useState<PlanId>('professional');
  const onlineConfigured = isOnlinePaymentConfigured();
  // Fix live 2026-12-15: titik render tidak meneruskan workspaceId;
  // ambil workspace hasil bootstrap agar checkout akun berkeanggotaan
  // >1 tidak ditolak WORKSPACE_AMBIGUOUS.
  const effectiveWorkspaceId = workspaceId ?? auth.serverWorkspaceId ?? undefined;
  const selected = topUpOfferFor(selectedItemId) ?? TOPUP_OFFERS[0];
  const simulationMode = source === 'simulation';

  const handleSimulate = () => {
    topUp(selected.itemId); // mock — hanya menambah saldo simulasi
    setDone(true);
  };

  const handleOnline = async () => {
    setOnlineNote(null);
    if (!auth.enabled || !auth.user) {
      setOnlineNote('Pembayaran online memerlukan akun yang masuk (mode demo memakai simulasi).');
      return;
    }
    setOnlineBusy(true);
    try {
      const token = await auth.getAccessToken();
      if (!token) {
        setOnlineNote('Sesi tidak ditemukan. Masuk kembali, lalu coba lagi.');
        return;
      }
      const result = await startOnlineCheckout({
        accessToken: token,
        workspaceId: effectiveWorkspaceId,
        kind: 'TOP_UP',
        itemId: selected.itemId,
        callbacks: {
          onSuccess: () => {
            setOnlineNote('Pembayaran diterima. Kredit masuk setelah notifikasi terverifikasi diproses server.');
            refresh();
          },
          onPending: () =>
            setOnlineNote('Pembayaran menunggu penyelesaian. Kredit masuk setelah pembayaran terkonfirmasi ke server.'),
          onError: () => setOnlineNote('Pembayaran gagal atau ditolak. Tidak ada kredit yang diberikan.'),
          onClose: () => setOnlineNote(null),
        },
      });
      if (!result.ok) {
        setOnlineNote(
          result.error === 'BILLING_NOT_CONFIGURED'
            ? 'Pembayaran belum terhubung (konfigurasi server belum lengkap).'
            : `Checkout gagal dimulai (${result.error}).`
        );
      }
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleUpgrade = async () => {
    setOnlineNote(null);
    if (!auth.enabled || !auth.user) {
      setOnlineNote('Upgrade memerlukan akun yang masuk.');
      return;
    }
    setOnlineBusy(true);
    try {
      const token = await auth.getAccessToken();
      if (!token) {
        setOnlineNote('Sesi tidak ditemukan. Masuk kembali, lalu coba lagi.');
        return;
      }
      const result = await startOnlineCheckout({
        accessToken: token,
        workspaceId: effectiveWorkspaceId,
        kind: 'SUBSCRIPTION',
        itemId: selectedPlan,
        callbacks: {
          onSuccess: () => {
            setOnlineNote('Pembayaran diterima. Paket aktif setelah notifikasi terverifikasi diproses server.');
            refresh();
          },
          onPending: () =>
            setOnlineNote('Pembayaran menunggu penyelesaian. Paket aktif setelah pembayaran terkonfirmasi ke server.'),
          onError: () => setOnlineNote('Pembayaran gagal atau ditolak. Paket tidak berubah.'),
          onClose: () => setOnlineNote(null),
        },
      });
      if (!result.ok) {
        setOnlineNote(
          result.error === 'BILLING_NOT_CONFIGURED'
            ? 'Pembayaran belum terhubung (konfigurasi server belum lengkap).'
            : `Checkout gagal dimulai (${result.error}).`
        );
      }
    } finally {
      setOnlineBusy(false);
    }
  };

  const isFree = balance.plan === 'free';
  const freePct = Math.max(0, Math.min(100, Math.round((balance.total / 100) * 100)));
  const upgradePlans: PlanId[] = ['starter', 'professional', 'business'];
  const planDef = getPlanDefinition(selectedPlan);

  return (
    <div className="aic-modal-veil" onClick={onClose} role="dialog" aria-modal="true" aria-label="Top-up kredit AI">
      <div className="aic-topup-panel aic" onClick={(e) => e.stopPropagation()}>
        <div className="aic-topup-head">
          <div>
            <h3>{isFree ? 'Kreditmu hampir habis' : 'Top-up Kredit AI'}</h3>
            <p className="aic-topup-sub">
              {isFree
                ? 'Paket Free memberi 100 kredit sekali di awal. Upgrade untuk top-up dan fitur AI penuh.'
                : 'Kredit tidak kedaluwarsa. Dipakai untuk Chat AI, DED AI & Document AI.'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="aic-topup-x">
            <X size={16} />
          </button>
        </div>

        {isFree ? (
          <>
            <div className="aic-topup-balance" style={{ display: 'block' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <small>Saldo Free</small>
                  <br />
                  <b>{formatCredits(balance.total)}</b>
                </div>
                <div className="after">
                  <small>Sisa jatah awal</small>
                  <br />
                  <b>{freePct}%</b>
                </div>
              </div>
              <div className="aic-topup-progress" role="progressbar" aria-valuenow={freePct} aria-valuemin={0} aria-valuemax={100} aria-label="Sisa jatah awal Free">
                <div style={{ width: `${freePct}%` }} />
              </div>
            </div>

            <div className="aic-topup-plans" role="radiogroup" aria-label="Pilih paket upgrade">
              {upgradePlans.map((pid) => {
                const def = getPlanDefinition(pid);
                const isSel = selectedPlan === pid;
                const credits = def.credits.kind === 'periodic' ? def.credits.credits : 0;
                return (
                  <button
                    key={pid}
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    className={`aic-topup-card${isSel ? ' sel' : ''}`}
                    onClick={() => setSelectedPlan(pid)}
                  >
                    {pid === 'professional' && <span className="aic-topup-badge">POPULER</span>}
                    <div className="cr">{def.displayName}</div>
                    <div className="pr">{formatRupiah(def.monthlyPriceIdr)}/bln</div>
                    <div className="per">{formatCredits(credits)}/bln</div>
                  </button>
                );
              })}
            </div>

            <ul className="aic-topup-benefits">
              <li><Check size={15} color="#fbbf24" /> Top-up kredit kapan saja, tidak kedaluwarsa</li>
              {/* Copy selaras entitlement nyata (plans.ts): Starter = DED AI
                  saja; Document AI mulai Professional. */}
              {planDef.entitlements.aiDocuments === 'locked' ? (
                <li><Check size={15} color="#fbbf24" /> DED AI terbuka penuh · Document AI mulai Professional</li>
              ) : (
                <li><Check size={15} color="#fbbf24" /> DED AI &amp; Document AI terbuka penuh</li>
              )}
              <li><Check size={15} color="#fbbf24" /> Chat AI tanpa batas jatah awal</li>
            </ul>

            {onlineConfigured ? (
              <button type="button" className="aic-topup-pay" onClick={handleUpgrade} disabled={onlineBusy}>
                {onlineBusy ? 'Memproses…' : `Upgrade ke ${planDef.displayName} — ${formatRupiah(planDef.monthlyPriceIdr)}/bln`}
              </button>
            ) : (
              <div className="aic-topup-banner">
                <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>Pembayaran belum terhubung — upgrade belum bisa dijalankan saat ini.</span>
              </div>
            )}
            <p className="aic-topup-note">Bayar via QRIS / Virtual Account / e-Wallet / kartu.</p>
            {onlineNote && <p className="aic-topup-note" role="status">{onlineNote}</p>}
            <button type="button" className="aic-topup-later" onClick={onClose}>Nanti saja</button>
          </>
        ) : !done ? (
          <>
            <div className="aic-topup-balance">
              <div>
                <small>Saldo saat ini</small>
                <br />
                <b>{formatCredits(balance.total)}</b>
              </div>
              <div className="after">
                <small>Setelah top-up</small>
                <br />
                <b>{formatCredits(balance.total + selected.credits)}</b>
              </div>
            </div>

            <div className="aic-topup-grid" role="radiogroup" aria-label="Pilih paket top-up">
              {TOPUP_OFFERS.map((tier) => {
                const badge = badgeFor(tier.credits, tier.priceIdr);
                const isSel = selectedItemId === tier.itemId;
                return (
                  <button
                    key={tier.itemId}
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    className={`aic-topup-card${isSel ? ' sel' : ''}`}
                    onClick={() => setSelectedItemId(tier.itemId)}
                  >
                    {badge && <span className="aic-topup-badge">{badge}</span>}
                    <div className="cr">{formatCredits(tier.credits)}</div>
                    <div className="pr">{formatRupiah(tier.priceIdr)}</div>
                    <div className="per">
                      {formatRupiah(Math.round((tier.priceIdr / tier.credits) * 100) / 100)} / kredit
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="aic-topup-total">
              <span>Total bayar</span>
              <b>{formatRupiah(selected.priceIdr)} · {formatCredits(selected.credits)}</b>
            </div>

            {onlineConfigured ? (
              <>
                <button
                  type="button"
                  className="aic-topup-pay"
                  onClick={handleOnline}
                  disabled={onlineBusy}
                >
                  {onlineBusy ? 'Memproses…' : `Bayar ${formatRupiah(selected.priceIdr)}`}
                </button>
                <div className="aic-topup-methods" aria-hidden="true">
                  <span>QRIS</span>
                  <span>Virtual Account</span>
                  <span>e-Wallet</span>
                  <span>Kartu</span>
                </div>
                <p className="aic-topup-note">
                  Kredit masuk otomatis setelah pembayaran terverifikasi.
                </p>
              </>
            ) : (
              <div className="aic-topup-banner">
                <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Pembayaran belum terhubung — kunci pembayaran belum terpasang,
                  jadi belum ada pembayaran sungguhan yang bisa dijalankan.
                </span>
              </div>
            )}

            {onlineNote && <p className="aic-topup-note" role="status">{onlineNote}</p>}

            {simulationMode && (
              <button type="button" className="aic-topup-sim" onClick={handleSimulate}>
                Mode simulasi (demo) — tambah saldo tanpa bayar
              </button>
            )}
          </>
        ) : (
          <>
            <div className="aic-topup-done">
              <CheckCircle2 size={22} color="#4ade80" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 800 }}>Simulasi top-up dicatat</div>
                <div style={{ fontSize: 13, color: '#bfdbfe' }}>
                  +{formatCredits(selected.credits)} ditambahkan ke saldo simulasi.
                  Bukan pembayaran nyata.
                </div>
              </div>
            </div>
            <button type="button" className="aic-topup-pay" onClick={onClose}>Tutup</button>
          </>
        )}
      </div>
    </div>
  );
};
