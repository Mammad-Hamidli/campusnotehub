'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Languages,
  MoreHorizontal,
  Share,
  SquarePlus,
  X,
} from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { LOCALES, LOCALE_META, type Locale } from '@/lib/i18n/dictionaries';
import { haptic } from '@/lib/ui/haptics';

function isNonSafariIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  if (/CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|Telegram|WhatsApp|Snapchat|TikTok|Line\//i.test(ua)) {
    return true;
  }
  return !/Safari/i.test(ua);
}

/**
 * Version-proof iOS "Add to Home Screen" guide modal with an inline AZ/EN/RU switcher.
 * All Share / "..." / Add mockups are intentionally non-clickable so users tap the
 * real Safari toolbar buttons (never a JS share sheet, which omits "Add to Home Screen").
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
  const [nonSafariIos, setNonSafariIos] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setNonSafariIos(isNonSafariIosBrowser());
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const copySiteLink = async () => {
    haptic('light');
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Ignore clipboard failures on restricted WebViews.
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
        className="relative max-h-[88dvh] w-full max-w-sm overflow-y-auto rounded-3xl border border-edge bg-canvas p-5 text-fg shadow-xl"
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

        {/* Explicit guide-only callout so users tap Safari's real bottom toolbar */}
        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-accent/35 bg-accent-soft/70 p-3 text-xs leading-relaxed text-fg">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <p>
            <strong className="font-semibold">{t('pwa.iosGuide.guideNoticeTitle')}: </strong>
            {t('pwa.iosGuide.guideNoticeBody')}
          </p>
        </div>

        {/* Non-Safari iOS browser / in-app WebView warning */}
        {nonSafariIos && (
          <div className="mt-3 rounded-2xl border border-warn/40 bg-warn-soft p-3 text-xs text-warn-fg">
            <p className="font-medium leading-snug">{t('pwa.iosOpenInSafari')}</p>
            <button
              type="button"
              onClick={() => void copySiteLink()}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1.5 text-xs font-semibold text-fg shadow-xs ring-1 ring-edge transition hover:bg-surface active:scale-95"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-verified" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
              )}
              {t(copied ? 'pwa.iosLinkCopied' : 'pwa.iosCopyLink')}
            </button>
          </div>
        )}

        <ol className="mt-4 space-y-3 text-sm">
          {/* Step 1: Version-proof visual guide to Safari's Share icon (direct bar + "..." menu) */}
          <li className="rounded-2xl border border-edge bg-surface p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
                1
              </span>
              <p className="font-medium leading-snug text-fg">{t('pwa.iosStep1')}</p>
            </div>

            {/* Visual Row A: Mini Safari bottom bar mockup (iOS 15–18 & iPadOS) */}
            <div
              className="pointer-events-none mt-2.5 select-none rounded-2xl border border-edge bg-canvas px-3 py-2.5"
              aria-hidden="true"
            >
              <div className="flex items-center justify-around">
                <ChevronLeft className="h-5 w-5 text-fg-subtle/45" />
                <ChevronRight className="h-5 w-5 text-fg-subtle/45" />
                <div className="flex flex-col items-center gap-0.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] ring-2 ring-[#007AFF]/45">
                    <Share className="h-5 w-5" />
                  </span>
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wide text-accent-fg">
                    {t('pwa.iosThisButton')}
                  </span>
                </div>
                <BookOpen className="h-5 w-5 text-fg-subtle/45" />
              </div>
              <p className="mt-1.5 text-center text-2xs font-semibold text-fg-muted">
                {t('pwa.iosShareLabel')}
              </p>
            </div>
            <p className="mt-1.5 text-center text-2xs text-fg-subtle">
              {t('pwa.iosGuide.mockupCaption')}
            </p>

            {/* Visual Row B: "..." menu path mockup (iOS 26+ compact Safari) */}
            <div className="pointer-events-none mt-2 flex select-none items-center gap-2.5 rounded-xl bg-surface-muted px-2.5 py-2 text-xs text-fg-muted">
              <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-edge bg-canvas text-fg">
                  <MoreHorizontal className="h-4 w-4" />
                </span>
                <ArrowRight className="h-3 w-3 text-fg-subtle" />
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#007AFF]/12 text-[#007AFF] ring-1 ring-[#007AFF]/30">
                  <Share className="h-3.5 w-3.5" />
                </span>
              </div>
              <span className="leading-snug">{t('pwa.iosFindShareHint')}</span>
            </div>
          </li>

          {/* Step 2: Add to Home Screen + scroll hint */}
          <li className="rounded-2xl border border-edge bg-surface p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
                2
              </span>
              <p className="font-medium leading-snug text-fg">{t('pwa.iosStep2')}</p>
            </div>

            <div className="pointer-events-none mt-2.5 select-none flex items-center justify-between rounded-xl border border-edge bg-canvas px-3.5 py-2.5 shadow-xs">
              <span className="text-sm font-semibold text-fg">{t('pwa.iosAddHomeButton')}</span>
              <SquarePlus className="h-5 w-5 shrink-0 text-fg" aria-hidden="true" />
            </div>

            <p className="mt-2 text-2xs leading-snug text-fg-muted">{t('pwa.iosScrollHint')}</p>
          </li>

          {/* Step 3: Tap "Add" in the top-right corner */}
          <li className="rounded-2xl border border-edge bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">
                  3
                </span>
                <p className="font-medium leading-snug text-fg">{t('pwa.iosStep3')}</p>
              </div>
              <span className="pointer-events-none shrink-0 select-none rounded-full bg-[#007AFF] px-3 py-1 text-xs font-semibold text-white">
                {t('pwa.iosAddConfirm')}
              </span>
            </div>
          </li>
        </ol>

        <p className="mt-3 text-center text-xs text-fg-muted">{note}</p>

        <div className="mt-2 flex items-center justify-center gap-1.5 text-xs font-medium text-accent">
          <span>{t('pwa.iosPointDown')}</span>
          <ArrowDown className="h-4 w-4 animate-bounce" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
