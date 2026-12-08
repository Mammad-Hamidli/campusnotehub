'use client';

import { useEffect, useState } from 'react';
import { Bell, Share, SquarePlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import {
  getCurrentPushSubscription,
  isIosNonStandalone,
  isPushSupported,
  subscribeToPush,
} from '@/lib/push/client';

const DISMISS_KEY = 'cnh:push-banner-dismissed-until';
const DISMISS_MS = 7 * 86_400_000;

/**
 * Clean permission banner for signed-in users:
 * - On iOS Safari outside Home Screen standalone mode: shows the "Tap Share -> Add to Home Screen" guide.
 * - On supported browsers with permission === 'default' and no active subscription: offers a one-tap Enable button.
 * - Never renders in dev when SW is absent unless iOS install guide applies, or stays dismissible for 7 days.
 */
export function PushPromptBanner() {
  const t = useT();
  const toast = useToast();
  const [mode, setMode] = useState<'none' | 'ios_install' | 'enable'>('none');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const until = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
      if (until > Date.now()) return;
    } catch {}

    if (isIosNonStandalone()) {
      setMode('ios_install');
      return;
    }
    if (!isPushSupported() || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim()) return;
    if (Notification.permission === 'denied') return;

    let cancelled = false;
    void getCurrentPushSubscription().then((sub) => {
      if (cancelled) return;
      if (!sub && Notification.permission !== 'granted') {
        setMode('enable');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function dismiss() {
    setMode('none');
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_MS));
    } catch {}
  }

  async function enable() {
    setBusy(true);
    try {
      const res = await subscribeToPush();
      if (res.ok) {
        toast.success(t('push.enabled'));
        setMode('none');
      } else if (res.reason === 'denied') {
        toast.error(t('push.denied'));
        setMode('none');
      } else if (res.reason === 'no_sw') {
        toast.info(t('push.prodOnly'));
      } else {
        toast.error(t('push.failed'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'none') return null;

  return (
    <div className="card mb-5 flex items-start gap-3 border border-edge bg-surface p-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
        {mode === 'ios_install' ? (
          <Share className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Bell className="h-4 w-4" aria-hidden="true" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-fg">
          {t(mode === 'ios_install' ? 'push.iosTitle' : 'push.bannerTitle')}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">
          {mode === 'ios_install' ? (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span>{t('push.iosGuide')}</span>
              <SquarePlus className="inline h-3.5 w-3.5 text-accent" aria-hidden="true" />
            </span>
          ) : (
            t('push.bannerBody')
          )}
        </p>
        {mode === 'enable' && (
          <button
            type="button"
            onClick={() => void enable()}
            disabled={busy}
            className="btn-primary mt-3 h-8 px-4 text-xs"
          >
            {t('push.enable')}
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={dismiss}
        aria-label={t('common.dismiss')}
        className="shrink-0 rounded-full p-1 text-fg-subtle hover:bg-surface-muted hover:text-fg"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
