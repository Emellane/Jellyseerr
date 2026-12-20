import React, { useEffect, useCallback } from 'react';
import i18n from 'i18next';
import { initReactI18next, I18nextProvider, useTranslation } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import fr from '../locales/fr.json';
import en from '../locales/en.json';

export type Language = 'fr' | 'en';
export const SUPPORTED_LANGUAGES: readonly Language[] = ['fr', 'en'] as const;
const STORAGE_KEY = 'jellyseerr_lang';

// Read initial language from URL prefix (/fr/... or /en/...) if present
function getUrlLanguage(): Language | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/(fr|en)(\/|$)/i);
  return match ? (match[1].toLowerCase() as Language) : null;
}

// Initialize i18next once with browser detection, localStorage persistence, and French fallback
if (!i18n.isInitialized) {
  const urlLang = getUrlLanguage();
  i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      resources: {
        fr: { translation: fr },
        en: { translation: en },
      },
      lng: urlLang || undefined,
      fallbackLng: 'fr',
      supportedLngs: ['fr', 'en'],
      nonExplicitSupportedLngs: true,
      load: 'languageOnly',
      interpolation: {
        escapeValue: false, // React already escapes values
      },
      detection: {
        order: ['path', 'localStorage', 'navigator'],
        lookupLocalStorage: STORAGE_KEY,
        caches: ['localStorage'],
      },
    });
}

// Update <html lang>, <title>, <meta name="description">, hreflang links, and /fr|/en URL prefix
function syncSeoAndUrl(lang: Language) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  document.documentElement.lang = lang;
  document.title = i18n.t('meta.title', { lng: lang });

  let metaDesc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!metaDesc) {
    metaDesc = document.createElement('meta');
    metaDesc.name = 'description';
    document.head.appendChild(metaDesc);
  }
  metaDesc.content = i18n.t('meta.description', { lng: lang });

  // Sync /fr/... or /en/... URL prefix without reloading the page
  const currentPath = window.location.pathname || '/';
  const strippedPath = currentPath.replace(/^\/(fr|en)(?=\/|$)/i, '') || '/';
  const nextPath = strippedPath === '/' ? `/${lang}` : `/${lang}${strippedPath}`;
  if (window.location.pathname !== nextPath) {
    window.history.replaceState(window.history.state, '', `${nextPath}${window.location.search}${window.location.hash}`);
  }

  // Update <link rel="alternate" hreflang="..."> tags for SEO
  const origin = window.location.origin;
  const suffix = strippedPath === '/' ? '' : strippedPath;
  const hreflangs: Array<{ hreflang: string; href: string }> = [
    { hreflang: 'fr', href: `${origin}/fr${suffix}` },
    { hreflang: 'en', href: `${origin}/en${suffix}` },
    { hreflang: 'x-default', href: `${origin}/fr${suffix}` },
  ];

  for (const { hreflang, href } of hreflangs) {
    let link = document.head.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${hreflang}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = 'alternate';
      link.hreflang = hreflang;
      document.head.appendChild(link);
    }
    link.href = href;
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { i18n: instance } = useTranslation();
  const activeLang: Language = (instance.resolvedLanguage || instance.language || 'fr').startsWith('en') ? 'en' : 'fr';

  useEffect(() => {
    syncSeoAndUrl(activeLang);
    try {
      localStorage.setItem(STORAGE_KEY, activeLang);
      document.cookie = `${STORAGE_KEY}=${activeLang}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // ignore storage errors
    }
  }, [activeLang]);

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
};

// Locale-aware Intl formatters
export function getLocaleTag(lang: Language): string {
  return lang === 'en' ? 'en-US' : 'fr-FR';
}

export function formatDate(
  value: string | number | Date,
  lang: Language,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }
): string {
  try {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(getLocaleTag(lang), options).format(date);
  } catch {
    return String(value);
  }
}

export function formatNumber(
  value: number,
  lang: Language,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(getLocaleTag(lang), options).format(value);
}

export function formatCurrency(
  value: number,
  lang: Language,
  currency: string = lang === 'en' ? 'USD' : 'EUR'
): string {
  return new Intl.NumberFormat(getLocaleTag(lang), {
    style: 'currency',
    currency,
  }).format(value);
}

// Primary hook wrapping react-i18next
export function useI18n() {
  const { t, i18n: instance } = useTranslation();
  const lang: Language = (instance.resolvedLanguage || instance.language || 'fr').startsWith('en') ? 'en' : 'fr';

  const setLang = useCallback(
    (next: Language) => {
      instance.changeLanguage(next);
    },
    [instance]
  );

  const toggleLang = useCallback(() => {
    instance.changeLanguage(lang === 'fr' ? 'en' : 'fr');
  }, [instance, lang]);

  return {
    lang,
    locale: getLocaleTag(lang),
    setLang,
    toggleLang,
    t,
    formatDate: (v: string | number | Date, opts?: Intl.DateTimeFormatOptions) => formatDate(v, lang, opts),
    formatNumber: (v: number, opts?: Intl.NumberFormatOptions) => formatNumber(v, lang, opts),
    formatCurrency: (v: number, currency?: string) => formatCurrency(v, lang, currency),
  };
}

export default i18n;
