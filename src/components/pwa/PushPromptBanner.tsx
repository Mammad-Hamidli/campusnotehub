'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, Share, SquarePlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { usePushStatus } from '@/lib/push/usePushStatus';

const SILENT_PREFIXES = [
  '/login',
  '/register',
  '/logout',
  '/onboarding',
  '/admin',
  '/forgot-password',
  '/reset-password',
];

/**
 * Persistent top activation bar for signed-in users whenever notifications
 * are not yet enabled. Shows a prominent yellow button at the top until active.
 */
export function PushPromptBanner({ signedIn = true }: { signedIn?: boolean }) {
  const t = useT();
  const toast = useToast();
  const pathname = usePathname();
  const { status, enable } = usePushStatus(signedIn);
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState<'ios' | 'denied' | null>(null);

  if (!signedIn) return null;
  if (SILENT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return null;
  }
  if (status === 'loading' || status === 'enabled' || status === 'unsupported') {
    return null;
  }

  async function handleAction() {
    if (status === 'ios_install') {
      setGuideOpen('ios');
      return;
    }
    if (status === 'denied') {
      setGuideOpen('denied');
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const res = await enable();
      if (res.ok) {
        toast.success(t('push.enabled'));
      } else if (res.reason === 'denied') {
        toast.error(t('push.denied'));
        setGuideOpen('denied');
      } else if (res.reason === 'no_sw' || res.reason === 'no_vapid') {
        toast.info(t('push.prodOnly'));
      } else {
        toast.error(t('push.failed'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        role="region"
        aria-label={t('push.bannerTitle')}
        className="border-b border-mark/40 bg-mark/15"
      >
        <div className="mx-auto flex max-w-shell items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FACC15] text-[#0F1419]">
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <p className="min-w-0 truncate text-xs font-medium text-fg sm:text-sm">
              {t(status === 'ios_install' ? 'push.iosTitle' : 'push.bannerTitle')}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleAction()}
            disabled={busy}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#FACC15] px-4 text-xs font-semibold text-[#0F1419] shadow-xs transition hover:bg-[#EAB308] active:scale-[0.98] disabled:opacity-60"
          >
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            {t('push.activate')}
          </button>
        </div>
      </div>

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t(guideOpen === 'ios' ? 'push.iosTitle' : 'push.bannerTitle')}
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/50 p-4 sm:items-center"
          onClick={() => setGuideOpen(null)}
        >
          <div
            className="relative w-full max-w-sm rounded-3xl bg-canvas p-6 text-fg shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setGuideOpen(null)}
              aria-label={t('common.close')}
              className="absolute right-4 top-4 rounded-full p-1 text-fg-muted hover:bg-surface-muted hover:text-fg"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            {guideOpen === 'ios' ? (
              <>
                <h3 className="pr-8 text-lg font-semibold">{t('push.iosTitle')}</h3>
                <ol className="mt-4 space-y-4 text-sm text-fg-muted">
                  <li className="flex items-start gap-3">
                    <Share className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{t('pwa.iosStep1')}</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <SquarePlus className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{t('pwa.iosStep2')}</span>
                  </li>
                  <li className="text-xs text-fg-subtle">{t('push.iosGuide')}</li>
                </ol>
              </>
            ) : (
              <>
                <h3 className="pr-8 text-lg font-semibold">{t('push.bannerTitle')}</h3>
                <p className="mt-3 text-sm leading-relaxed text-fg-muted">{t('push.denied')}</p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
