'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Languages, Share, SquarePlus, X } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { LOCALES, LOCALE_META, type Locale } from '@/lib/i18n/dictionaries';
import { haptic } from '@/lib/ui/haptics';

/**
 * Interactive iOS "Add to Home Screen" guide modal with an inline AZ/EN/RU switcher
 * and a clickable Share button that triggers the native iOS Share sheet (falling
 * back to highlighting Safari's bottom toolbar pointer when unavailable).
 */
export function IosInstallGuideModal({
  open,
  title,
  note,
  onClose,
}: {
  open: boolean;
  title: string;
  note: string;
  onClose: () => void;
}) {
  const { locale, setLocale, t } = useLocale();
  const [sharing, setSharing] = useState(false);
  const [highlightToolbar, setHighlightToolbar] = useState(false);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const flashToolbarHint = () => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    setHighlightToolbar(true);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightToolbar(false);
      highlightTimerRef.current = null;
    }, 2500);
  };

  const handleShare = async () => {
    if (sharing) return;
    haptic('light');
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      flashToolbarHint();
      return;
    }

    setSharing(true);
    try {
      // Pass only `url` (no `text`) so iOS Safari treats this as a webpage share.
      await navigator.share({ url: window.location.href });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        flashToolbarHint();
      } else {
        flashToolbarHint();
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:items-center"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-sm rounded-3xl border border-edge bg-canvas p-5 text-fg shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar: inline language switcher + close button */}
        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-flex items-center gap-1 rounded-full border border-edge bg-surface p-1"
            role="group"
            aria-label={t('nav.languageSwitcher')}
          >
            <Languages className="ml-1.5 h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
            {LOCALES.map((code: Locale) => {
              const active = code === locale;
              return (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  onClick={() => setLocale(code)}
                  aria-pressed={active}
                  aria-label={LOCALE_META[code].native}
                  className={`rounded-full px-2.5 py-1 text-2xs font-semibold transition-colors ${
                    active
                      ? 'bg-accent text-accent-fg shadow-xs'
                      : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
                  }`}
                >
                  {LOCALE_META[code].short}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('pwa.close')}
            className="rounded-full p-1.5 text-fg-muted transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <h3 className="mt-3 text-lg font-bold tracking-tight text-fg">{title}</h3>

        <ol className="mt-4 space-y-3 text-sm">
          {/* Step 1: Clickable Share button that opens the native iOS Share sheet */}
          <li className="rounded-2xl border border-edge bg-surface p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
                1
              </span>
              <p className="font-medium leading-snug text-fg">{t('pwa.iosStep1')}</p>
            </div>

            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={sharing}
              aria-label={t('pwa.iosShareLabel')}
              className="mt-2.5 flex w-full cursor-pointer items-center gap-3 rounded-2xl border-2 border-accent/45 bg-accent/5 p-2.5 text-left transition hover:border-accent hover:bg-accent/10 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-wait disabled:opacity-70"
            >
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] ring-1 ring-[#007AFF]/25"
                aria-hidden="true"
              >
                <Share className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <span className="inline-block rounded-full bg-accent px-2 py-0.5 text-[0.6875rem] font-bold uppercase tracking-wide text-accent-fg">
                  {t('pwa.iosThisButton')}
                </span>
                <p className="mt-0.5 text-xs font-semibold text-fg">{t('pwa.iosShareLabel')}</p>
              </div>
            </button>
          </li>

          {/* Step 2: Download by clicking "Add to Home Screen" */}
          <li className="rounded-2xl border border-edge bg-surface p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
                2
              </span>
              <p className="font-medium leading-snug text-fg">{t('pwa.iosStep2')}</p>
            </div>

            <div className="mt-2.5 flex items-center justify-between rounded-xl border border-edge bg-canvas px-3.5 py-2.5 shadow-xs">
              <span className="text-sm font-semibold text-fg">{t('pwa.iosAddHomeButton')}</span>
              <SquarePlus className="h-5 w-5 shrink-0 text-fg" aria-hidden="true" />
            </div>
          </li>
        </ol>

        <p className="mt-3 text-center text-xs text-fg-muted">{note}</p>

        <div
          className={`mt-2 flex items-center justify-center gap-1.5 rounded-full px-3 py-1 text-xs transition-all duration-200 ${
            highlightToolbar
              ? 'scale-105 bg-accent/15 font-semibold text-accent ring-1 ring-accent/35'
              : 'font-medium text-accent'
          }`}
        >
          <span>{t('pwa.iosPointDown')}</span>
          <ArrowDown className="h-4 w-4 animate-bounce" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
