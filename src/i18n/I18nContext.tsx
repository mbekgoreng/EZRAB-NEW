import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { dictionaries } from './dictionaries';

/**
 * Bahasa yang didukung antarmuka EZRAB.
 * - 'id'  : Bahasa Indonesia (default)
 * - 'en'  : English
 * - 'zh'  : 简体中文 (Mandarin Sederhana)
 * - 'ja'  : 日本語 (Bahasa Jepang)
 */
export type Lang = 'id' | 'en' | 'zh' | 'ja';

/** Kunci penyimpanan bahasa di localStorage. */
export const LANG_STORAGE_KEY = 'ezrab_lang_v1';

/** Daftar bahasa untuk selector, dengan nama asli (native name). */
export const LANG_OPTIONS: Array<{ id: Lang; nativeName: string }> = [
  { id: 'id', nativeName: 'Indonesia' },
  { id: 'en', nativeName: 'English' },
  { id: 'ja', nativeName: '日本語' },
  { id: 'zh', nativeName: '简体中文' },
];

const VALID_LANGS: Lang[] = ['id', 'en', 'zh', 'ja'];

const readStoredLang = (): Lang => {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    if (raw && (VALID_LANGS as string[]).includes(raw)) return raw as Lang;
  } catch {
    /* abaikan — pakai default */
  }
  return 'id';
};

/**
 * Ambil nilai string dari dictionary berdasarkan path bertitik, mis. "nav.home".
 */
function resolveKey(dict: unknown, key: string): string | undefined {
  const parts = key.split('.');
  let cur: unknown = dict;
  for (const part of parts) {
    if (cur !== null && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof cur === 'string' ? cur : undefined;
}

export interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Terjemahkan key bertitik. Fallback: bahasa Indonesia → (dev saja) key mentah. */
  t: (key: string) => string;
}

const isDev = (): boolean => {
  try {
    return Boolean(import.meta.env.DEV);
  } catch {
    return false;
  }
};

/** Default aman ketika hook dipakai tanpa I18nProvider: bahasa Indonesia. */
const defaultT = (key: string): string => {
  const idValue = resolveKey(dictionaries.id, key);
  if (idValue !== undefined) return idValue;
  return isDev() ? `[${key}]` : key;
};

const defaultI18nValue: I18nValue = {
  lang: 'id',
  setLang: () => {
    /* tanpa provider: no-op */
  },
  t: defaultT,
};

const I18nContext = createContext<I18nValue | undefined>(undefined);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(() => readStoredLang());

  const setLang = useCallback((next: Lang) => {
    if (!(VALID_LANGS as string[]).includes(next)) return;
    setLangState(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      /* abaikan */
    }
  }, []);

  const t = useCallback(
    (key: string): string => {
      const value = resolveKey(dictionaries[lang], key);
      if (value !== undefined) return value;
      const idValue = resolveKey(dictionaries.id, key);
      if (idValue !== undefined) return idValue;
      // Key tidak ada di locale aktif maupun di 'id' — peringatkan di dev
      // saja agar key yang hilang ketahuan saat pengembangan.
      if (isDev()) console.warn('[i18n] missing key: ' + key);
      // Key mentah tidak boleh bocor ke UI produksi — hanya tampilkan di dev.
      return isDev() ? `[${key}]` : key;
    },
    [lang]
  );

  // Sinkronisasi antar-tab: bila bahasa diubah di tab lain (event
  // 'storage'), ikuti nilainya tanpa reload. Validasi whitelist sama
  // seperti setLang; setLangState dipakai langsung (bukan setLang) agar
  // tidak menulis ulang localStorage yang sudah ditulis tab lain.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LANG_STORAGE_KEY) return;
      if (e.newValue && (VALID_LANGS as string[]).includes(e.newValue)) {
        setLangState(e.newValue as Lang);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Sinkronkan atribut lang pada <html> agar screen reader & STT mengenali bahasa aktif.
  // Judul tab + meta description ikut bahasa terpilih (index.html statis
  // Indonesia tetap jadi fallback awal sebelum bundle termuat).
  useEffect(() => {
    const htmlLang: Record<Lang, string> = { id: 'id', en: 'en', zh: 'zh-CN', ja: 'ja' };
    try {
      document.documentElement.lang = htmlLang[lang];
      const title = resolveKey(dictionaries[lang], 'landing.meta_title');
      if (title) document.title = title;
      const desc = resolveKey(dictionaries[lang], 'landing.meta_description');
      const meta = document.querySelector('meta[name="description"]');
      if (desc && meta) meta.setAttribute('content', desc);
    } catch {
      /* abaikan */
    }
  }, [lang]);

  const value = useMemo<I18nValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

/**
 * Hook i18n. Aman dipakai tanpa provider — mengembalikan default bahasa 'id'
 * dengan setLang yang no-op.
 */
export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  return ctx ?? defaultI18nValue;
}

export default I18nProvider;
