'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/lib/i18n/LocaleProvider';

declare global {
  interface Window {
    grecaptcha?: {
      ready: (cb: () => void) => void;
      render: (
        container: HTMLElement,
        params: {
          sitekey: string;
          theme?: 'light' | 'dark';
          hl?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => number;
      reset: (widgetId?: number) => void;
    };
  }
}

const SCRIPT_ID = 'cnh-google-recaptcha-script';

export function isRecaptchaClientEnabled(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim());
}

function loadRecaptchaScript(locale: string): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.grecaptcha?.render) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.grecaptcha?.render) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('recaptcha_load_failed')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = `https://www.google.com/recaptcha/api.js?render=explicit&hl=${encodeURIComponent(locale)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('recaptcha_load_failed'));
    document.head.appendChild(script);
  });
}

export function RecaptchaWidget({
  onTokenChange,
  resetSignal = 0,
}: {
  onTokenChange: (token: string | null) => void;
  resetSignal?: number;
}) {
  const { locale } = useLocale();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<number | null>(null);
  const callbackRef = useRef(onTokenChange);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    callbackRef.current = onTokenChange;
  }, [onTokenChange]);

  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim();

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    void loadRecaptchaScript(locale)
      .then(() => {
        if (cancelled || !containerRef.current || !window.grecaptcha) return;
        window.grecaptcha.ready(() => {
          if (cancelled || !containerRef.current || !window.grecaptcha) return;
          if (widgetIdRef.current !== null) return;
          const isDark = document.documentElement.dataset.theme === 'dark';
          widgetIdRef.current = window.grecaptcha.render(containerRef.current, {
            sitekey: siteKey,
            theme: isDark ? 'dark' : 'light',
            hl: locale,
            callback: (token) => callbackRef.current(token),
            'expired-callback': () => callbackRef.current(null),
            'error-callback': () => callbackRef.current(null),
          });
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [siteKey, locale]);

  useEffect(() => {
    if (resetSignal === 0) return;
    callbackRef.current(null);
    if (widgetIdRef.current !== null && window.grecaptcha?.reset) {
      try {
        window.grecaptcha.reset(widgetIdRef.current);
      } catch {
        // Ignore if widget already unmounted.
      }
    }
  }, [resetSignal]);

  if (!siteKey) return null;

  return (
    <div className="min-h-[78px]">
      <div ref={containerRef} />
      {loadError && (
        <p className="mt-1 text-xs text-danger">reCAPTCHA failed to load. Refresh and try again.</p>
      )}
    </div>
  );
}

