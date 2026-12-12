/**
 * StageBackgroundRotator — rotasi otomatis 5 background panel
 * panggung login (FIX36-ROTASI, ACC owner 2026-12-06 04:20 dari
 * mockup 5 varian vektor semi-kartun).
 *
 * Lima lapisan gambar bertumpuk di belakang maskot, crossfade
 * ±1 detik tiap ±6 detik (A→B→C→D→E→A), mulai dari A (Kantor
 * Estimator, favorit owner). Indikator 5 titik di pojok kanan
 * atas panel: klik = loncat ke varian itu + timer di-reset.
 *
 * Rotasi berhenti saat: kursor di atas panel, tab tidak aktif
 * (visibilitychange), prefers-reduced-motion (diam di A; klik
 * titik manual tetap bisa, tanpa transisi), atau layar HP
 * ≤640px (panel stage disembunyikan CSS di sana — timer tidak
 * perlu jalan). Maskot tidak disentuh komponen ini: lapisan
 * background z-index 0, vignette biru tua ::before z-index 1,
 * adegan SVG maskot z-index 2, titik z-index 3 (sliding-auth.css).
 */
import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';

export const STAGE_BACKGROUNDS = [
  { src: '/images/login-bg-kantor.webp', name: 'Kantor Estimator' },
  { src: '/images/login-bg-kantor-proyek.webp', name: 'Kantor + Proyek' },
  { src: '/images/login-bg-blueprint.webp', name: 'Proyek & Blueprint' },
  { src: '/images/login-bg-malam.webp', name: 'Kantor Estimator Malam' },
  { src: '/images/login-bg-studio.webp', name: 'Studio Maket & Blueprint' },
] as const;

export const STAGE_ROTATE_MS = 3000;

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export const StageBackgroundRotator: React.FC = () => {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(0);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [docHidden, setDocHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden
  );
  // Penambah siklus: klik titik manual me-reset timer 6 detik.
  const [cycle, setCycle] = useState(0);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const stageVisible = useMediaQuery('(min-width: 641px)');

  // Preload kelima gambar agar crossfade tidak berkedip.
  useEffect(() => {
    STAGE_BACKGROUNDS.forEach((bg) => {
      const img = new Image();
      img.src = bg.src;
    });
  }, []);

  useEffect(() => {
    const onVisibility = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // FIX37-5b (kegagalan live Push #37: hover panel tidak menghentikan
  // rotasi). Handler lama menempel di kontainer rotator, tetapi SVG
  // maskot adalah SAUDARA rotator yang menutupi panel — mouseenter
  // tidak pernah terpicu di rotator saat kursor di atas SVG. Jeda
  // kini didengarkan di level .stage-panel (pointerenter/leave
  // mempertimbangkan seluruh keturunan panel, termasuk SVG dan
  // titik indikator); fokus keyboard di dalam panel juga menjeda
  // agar rotasi tidak berganti saat pengguna menavigasi titik.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const panel: HTMLElement = root.closest('.stage-panel') ?? root;
    const pause = () => setHoverPaused(true);
    const resume = () => setHoverPaused(false);
    panel.addEventListener('pointerenter', pause);
    panel.addEventListener('pointerleave', resume);
    panel.addEventListener('focusin', pause);
    panel.addEventListener('focusout', resume);
    return () => {
      panel.removeEventListener('pointerenter', pause);
      panel.removeEventListener('pointerleave', resume);
      panel.removeEventListener('focusin', pause);
      panel.removeEventListener('focusout', resume);
    };
  }, []);

  const rotating = !reducedMotion && stageVisible && !hoverPaused && !docHidden;

  useEffect(() => {
    if (!rotating) return;
    const id = window.setInterval(() => {
      setActive((i) => (i + 1) % STAGE_BACKGROUNDS.length);
    }, STAGE_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [rotating, cycle]);

  const jumpTo = (index: number) => {
    setActive(index);
    setCycle((c) => c + 1);
  };

  return (
    <div
      ref={rootRef}
      className="stage-bg-rotator"
      data-active-bg={active}
      data-hover-paused={hoverPaused ? 'true' : 'false'}
      data-rotating={rotating ? 'true' : 'false'}
    >
      {STAGE_BACKGROUNDS.map((bg, i) => (
        <div
          key={bg.src}
          className={`stage-bg-layer${i === active ? ' is-active' : ''}`}
          style={{ backgroundImage: `url("${bg.src}")` }}
          aria-hidden="true"
        />
      ))}
      <div className="stage-bg-dots" role="group" aria-label={t('landing.authx_stage_bg_group')}>
        {STAGE_BACKGROUNDS.map((bg, i) => (
          <button
            key={bg.src}
            type="button"
            className={`stage-bg-dot${i === active ? ' is-active' : ''}`}
            aria-label={t('landing.authx_stage_bg_label').replace('{count}', String(i + 1)).replace('{name}', t(`landing.authx_stage_bg_${i + 1}`))}
            aria-current={i === active ? 'true' : undefined}
            onClick={() => jumpTo(i)}
          />
        ))}
      </div>
    </div>
  );
};
