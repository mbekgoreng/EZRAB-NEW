/**
 * TurnstileWidget — widget Cloudflare Turnstile untuk form auth
 * (AUTHFIX2, 2026-12-05).
 *
 * Fail-safe: tanpa site key (env VITE_TURNSTILE_SITE_KEY kosong)
 * komponen ini tidak merender apa pun dan tidak memuat skrip —
 * form bekerja persis seperti sebelum captcha ada. Skrip Turnstile
 * dimuat malas (sekali, hanya saat widget pertama kali tampil).
 * Token bersifat sekali pakai: pemanggil wajib me-reset widget
 * sesudah setiap percobaan submit (prop `resetSignal`).
 */
import React from 'react';
import { useI18n } from '../../i18n';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
      theme?: 'auto' | 'light' | 'dark';
      language?: string;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('turnstile: no window'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.turnstile) resolve(window.turnstile);
        else reject(new Error('turnstile: api missing after load'));
      };
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('turnstile: script failed to load'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export interface TurnstileWidgetProps {
  siteKey: string;
  /** Token segar dari widget; null saat kedaluwarsa/gagal/reset. */
  onToken: (token: string | null) => void;
  /** Naikkan nilai ini untuk me-reset widget (token sekali pakai). */
  resetSignal?: number;
  /** Skrip gagal dimuat / widget error — form menampilkan pesan jelas. */
  onError?: () => void;
}

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  siteKey,
  onToken,
  resetSignal = 0,
  onError,
}) => {
  const { t } = useI18n();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const widgetIdRef = React.useRef<string | null>(null);
  const onTokenRef = React.useRef(onToken);
  onTokenRef.current = onToken;
  const onErrorRef = React.useRef(onError);
  onErrorRef.current = onError;

  React.useEffect(() => {
    if (!siteKey || !containerRef.current) return;
    let cancelled = false;
    loadTurnstileScript()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: siteKey,
          theme: 'auto',
          language: 'id',
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => {
            onTokenRef.current(null);
            onErrorRef.current?.();
          },
        });
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current?.();
      });
    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          /* widget sudah hilang — abaikan */
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  React.useEffect(() => {
    if (resetSignal === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        /* abaikan — render berikutnya memasang ulang */
      }
    }
  }, [resetSignal]);

  if (!siteKey) return null;
  return <div ref={containerRef} aria-label={t('landing.authx_turnstile_aria')} />;
};

export default TurnstileWidget;
