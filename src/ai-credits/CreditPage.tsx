/**
 * Halaman Kredit AI — billing & penggunaan (Fase 1: frontend simulasi).
 * Dibuka via widget saldo di TopBar / Chat AI / DED AI / AI Document.
 * TIDAK ada di sidebar (keputusan: sidebar tetap 3 item AI).
 */
import React, { useState, useEffect } from 'react';
import { ArrowLeft, Plus, RotateCcw, Activity, Wallet, Repeat, PiggyBank, Gift } from 'lucide-react';
import './ai-credits.css';
import { useCreditSimulation } from './useCreditSimulation';
import { CREDIT_CONFIG_NOTE, FEATURE_LABELS, FREE_INITIAL_CREDITS, PLAN_CREDITS, TOPUP_OFFERS } from './config';
import { formatCredits, formatRupiah } from './format';
import type { CreditPlan } from './types';
import { CreditTopUpModal } from './components/CreditTopUpModal';
import { CreditUsageHistory } from './components/CreditUsageHistory';
import { CreditUsageSummary } from './components/CreditUsageSummary';
import { CreditLowBalanceNotice } from './components/CreditLowBalanceNotice';
import { maskAiModelName } from '../services/aiModelMasking';
import { useAuth } from '../auth/AuthContext';
import { fetchServerUsage } from './serverBalance';

/**
 * Seksi Usage Meter (Phase 3): riwayat pemakaian AI aktual dari backend.
 * Jika backend belum aktif → tampil jujur "menunggu backend", bukan data palsu.
 */
const UsageMeterSection: React.FC = () => {
  const auth = useAuth();
  const [state, setState] = useState<'loading' | 'empty' | 'data' | 'unavailable'>('loading');
  const [items, setItems] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    // E-15 (audit full 2026-12-02): sertakan token sesi — tanpa header
    // Authorization endpoint usage selalu menolak sehingga meter tidak
    // pernah tampil walau backend aktif dan pengguna login.
    // Tunggu bootstrap: tanpa workspace, akun multi-workspace ditolak.
    if (auth.enabled && auth.user && !auth.serverWorkspaceId && auth.bootstrapPending) return;
    void (async () => {
      const token = auth.enabled && auth.user ? await auth.getAccessToken() : null;
      const result = await fetchServerUsage(token, undefined, 20, auth.serverWorkspaceId ?? undefined);
      if (cancelled) return;
      if (result.ok && result.usage.length > 0) {
        setItems(result.usage as any[]);
        setState('data');
      } else if (result.ok) {
        setState('empty');
      } else {
        setState('unavailable');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth.enabled, auth.user, auth.getAccessToken, auth.serverWorkspaceId, auth.bootstrapPending]);

  const statusLabel = (s: string) => {
    if (s === 'actual') return 'Aktual terverifikasi';
    if (s === 'estimated') return 'Estimasi';
    if (s === 'failed') return 'Gagal';
    return 'Menunggu rekonsiliasi';
  };

  return (
    <div className="aic-card">
      <div className="aic-k" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
        <Activity size={14} /> Pemakaian AI (usage meter)
      </div>
      {state === 'loading' && (
        <div style={{ fontSize: 13, color: 'var(--ez-color-text-faint)' }}>Memuat…</div>
      )}
      {state === 'unavailable' && (
        <div style={{ fontSize: 13, color: 'var(--ez-color-text-faint)', lineHeight: 1.6 }}>
          Backend usage meter belum aktif. Data pemakaian aktual akan tampil di sini
          setelah backend Phase 3 di-deploy. Tidak ada data simulasi yang ditampilkan
          sebagai data nyata.
        </div>
      )}
      {state === 'empty' && (
        <div style={{ fontSize: 13, color: 'var(--ez-color-text-faint)' }}>
          Belum ada pemakaian AI yang tercatat.
        </div>
      )}
      {state === 'data' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((u: any) => (
            <div
              key={u.id}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '10px 12px', borderRadius: 10,
                background: 'var(--ez-color-surface-secondary)',
                fontSize: 12.5,
              }}
            >
              <div>
                <div style={{ fontWeight: 700 }}>{u.feature || 'AI'}</div>
                <div style={{ color: 'var(--ez-color-text-faint)', fontSize: 11.5 }}>
                  {/* Masking (defense-in-depth): u.model comes from the backend
                      usage endpoint; mask here so a raw name never renders. */}
                  {u.model ? maskAiModelName(u.model) : '?'} · {u.tokens_in != null ? `${u.tokens_in} in / ${u.tokens_out} out` : 'token tidak tersedia'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800 }}>
                  {u.credits_charged != null ? `${u.credits_charged} kredit` : '—'}
                </div>
                <div style={{ fontSize: 11, color: 'var(--ez-color-text-faint)' }}>
                  {statusLabel(u.status)}
                  {u.cost_status === 'UNDETERMINED' ? ' · biaya provider belum dapat ditentukan' : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface Props {
  onBack: () => void;
}

export const CreditPage: React.FC<Props> = ({ onBack }) => {
  const { balance, ledger, topUp, setPlan, reset, source, loading, error, refresh } = useCreditSimulation();
  const [topUpOpen, setTopUpOpen] = useState(false);

  const planLabel = balance.plan === 'free' ? 'Gratis' : balance.plan === 'starter' ? 'Starter' : balance.plan === 'business' ? 'Business' : 'Pro';

  return (
    <div className="aic aic-page">
      <div className="aic-page-head">
        <button
          type="button"
          onClick={onBack}
          className="aic-btn-ghost"
          style={{ height: 34, marginBottom: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={15} /> Kembali
        </button>
        <h2>Kredit AI</h2>
        {source === 'server' && (
          <p>
            Saldo dan riwayat pemakaian fitur AI dari <strong>server</strong> (ledger
            kredit akun Anda).
          </p>
        )}
        {source === 'simulation' && (
          <p>
            Saldo dan riwayat pemakaian fitur AI. Seluruh angka di halaman ini adalah{' '}
            <strong>simulasi frontend</strong> — bukan penagihan nyata.
          </p>
        )}
        {source === 'unavailable' && (
          <p>
            <strong>{loading ? 'Menghubungkan saldo server…' : 'Saldo server belum terhubung.'}</strong>{' '}
            {loading
              ? 'Menunggu workspace dan jawaban server — saldo tampil otomatis begitu terhubung.'
              : 'Backend kredit belum dapat dijangkau — tidak ada angka saldo yang ditampilkan sampai server menjawab.'}
          </p>
        )}
      </div>

      {source === 'unavailable' ? (
        <>
          <div className="aic-card">
            <div className="aic-k">Saldo tidak tersedia</div>
            <div style={{ fontSize: 13, color: 'var(--ez-color-text-faint)', lineHeight: 1.6, marginTop: 8 }}>
              {loading
                ? 'Saldo sedang dimuat dari server dan akan tampil otomatis begitu terhubung.'
                : 'Anda masuk dengan akun nyata, tetapi saldo server belum dapat dibaca. Angka simulasi tidak ditampilkan sebagai pengganti. Sistem mencoba lagi otomatis; bila masalah berlanjut, hubungi pengelola.'}
              {error && !loading ? ` Kode: ${error}.` : ''}
            </div>
            {!loading && (
              <button type="button" className="aic-btn-hero" style={{ marginTop: 12 }} onClick={refresh}>
                Coba lagi sekarang
              </button>
            )}
          </div>
          <UsageMeterSection />
        </>
      ) : (
        <>
      <CreditLowBalanceNotice />

      <div className="aic-cards">
        <div className="aic-card hero">
          <div className="aic-k">
            <span className="aic-ic"><Wallet size={16} /></span> Saldo tersedia
          </div>
          <div className="aic-v">{balance.total.toLocaleString('id-ID')}</div>
          <div className="aic-s">kredit · paket {planLabel}{source === 'simulation' ? ' · simulasi' : ''}</div>
          <div style={{ marginTop: 14 }}>
            <button type="button" className="aic-btn-hero" onClick={() => setTopUpOpen(true)}>
              <Plus size={15} /> Top-up Kredit
            </button>
          </div>
        </div>
        <div className="aic-card tone-blue">
          <div className="aic-k">
            <span className="aic-ic"><Repeat size={16} /></span> Kredit langganan
          </div>
          <div className="aic-v">{balance.subscription.toLocaleString('id-ID')}</div>
          <div className="aic-s">{balance.plan === 'free' ? 'kredit awal (sekali) — bukan jatah periodik' : `jatah paket ${planLabel} per periode`}</div>
        </div>
        <div className="aic-card tone-green">
          <div className="aic-k">
            <span className="aic-ic"><PiggyBank size={16} /></span> Kredit top-up
          </div>
          <div className="aic-v">{balance.topup.toLocaleString('id-ID')}</div>
          <div className="aic-s">{source === 'simulation' ? 'dari pembelian simulasi' : 'tidak kedaluwarsa'}</div>
        </div>
        <div className="aic-card tone-purple">
          <div className="aic-k">
            <span className="aic-ic"><Gift size={16} /></span> Kredit bonus
          </div>
          <div className="aic-v">{balance.bonus.toLocaleString('id-ID')}</div>
          <div className="aic-s">{source === 'simulation' ? 'bonus simulasi' : 'bonus promo'}</div>
        </div>
        {source === 'server' && (
          <div className="aic-card">
            <div className="aic-k">
              <span className="aic-ic"><Gift size={16} /></span> Kredit awal (Free-once)
            </div>
            <div className="aic-v">{(balance.freeOnce ?? 0).toLocaleString('id-ID')}</div>
            <div className="aic-s">100 kredit sekali per akun · tidak kedaluwarsa</div>
          </div>
        )}
      </div>

      <div className="aic-card">
        <div className="aic-k">Paket langganan</div>
        <div className="aic-plan-row" style={{ marginTop: 8 }}>
          <span className="aic-chip">{planLabel}</span>
          <span style={{ fontSize: 13, color: 'var(--ez-color-text-faint)' }}>
            {balance.plan === 'free'
              ? `Paket gratis — ${formatCredits(FREE_INITIAL_CREDITS)} awal (sekali), tanpa jatah kredit periodik.`
              : `${formatCredits(PLAN_CREDITS[balance.plan as 'starter' | 'pro' | 'business'])} per periode.`}
          </span>
        </div>
        {source === 'simulation' && (
          <div className="aic-plan-row" style={{ marginTop: 12 }}>
            <span style={{ fontSize: 12.5, color: 'var(--ez-color-text-faint)' }}>Simulasi ganti paket:</span>
            {(['free', 'starter', 'pro', 'business'] as CreditPlan[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`aic-plan-btn${balance.plan === p ? ' active' : ''}`}
                onClick={() => setPlan(p)}
              >
                {p === 'free' ? 'Gratis' : p === 'starter' ? 'Starter' : p === 'business' ? 'Business' : 'Pro'}
              </button>
            ))}
            <button
              type="button"
              className="aic-plan-btn"
              onClick={() => { if (window.confirm('Reset seluruh simulasi kredit ke awal?')) reset(); }}
              title="Reset simulasi"
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        )}
        <div style={{ fontSize: 12, color: 'var(--ez-color-text-faint)', marginTop: 10 }}>
          Paket top-up (tidak kedaluwarsa):{' '}
          {TOPUP_OFFERS.map((t) => `${formatRupiah(t.priceIdr)} → ${formatCredits(t.credits)}`).join(' · ')}.
        </div>
      </div>

      <CreditUsageSummary entries={ledger} />

      <div className="aic-card">
        <div className="aic-k" style={{ marginBottom: 12 }}>Riwayat transaksi &amp; pemakaian</div>
        <CreditUsageHistory entries={ledger} />
      </div>

      <UsageMeterSection />

      <div style={{ fontSize: 12, color: 'var(--ez-color-text-faint)', lineHeight: 1.6 }}>
        <strong>Catatan kalibrasi:</strong> {CREDIT_CONFIG_NOTE} Detail tarif per fitur:{' '}
        {Object.keys(FEATURE_LABELS).filter((f) => f !== 'topup' && f !== 'other').map((f) => FEATURE_LABELS[f as keyof typeof FEATURE_LABELS]).join(', ')}.
        Masa berlaku kredit langganan belum ditentukan pada fase ini.
      </div>
        </>
      )}

      {topUpOpen && <CreditTopUpModal onClose={() => setTopUpOpen(false)} />}
    </div>
  );
};
