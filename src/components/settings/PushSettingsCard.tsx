'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2, Share } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import {
  getCurrentPushSubscription,
  isIosNonStandalone,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push/client';

/**
 * Push notification toggle card for Settings.
 * Handles iOS non-standalone guide, browser permission states, and dev fallback.
 */
export function PushSettingsCard() {
  const t = useT();
  const toast = useToast();
  const [status, setStatus] = useState<'loading' | 'ios_install' | 'unsupported' | 'denied' | 'on' | 'off'>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isIosNonStandalone()) {
      setStatus('ios_install');
      return;
    }
    if (!isPushSupported() || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim()) {
      setStatus('unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setStatus('denied');
      return;
    }
    let cancelled = false;
    void getCurrentPushSubscription().then((sub) => {
      if (!cancelled) setStatus(sub ? 'on' : 'off');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      if (status === 'on') {
        await unsubscribeFromPush();
        setStatus('off');
        toast.success(t('push.disabled'));
      } else {
        const res = await subscribeToPush();
        if (res.ok) {
          setStatus('on');
          toast.success(t('push.enabled'));
        } else if (res.reason === 'denied') {
          setStatus('denied');
          toast.error(t('push.denied'));
        } else if (res.reason === 'no_sw') {
          toast.info(t('push.prodOnly'));
        } else {
          toast.error(t('push.failed'));
        }
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-md font-medium tracking-tight text-fg">{t('push.settingsTitle')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-fg-muted">{t('push.settingsDescription')}</p>
        </div>

        {status === 'loading' ? (
          <Loader2 className="h-4 w-4 animate-spin text-fg-subtle" aria-hidden="true" />
        ) : status === 'on' || status === 'off' ? (
          <button
            type="button"
            onClick={() => void toggle()}
            disabled={busy}
            aria-pressed={status === 'on'}
            className={status === 'on' ? 'btn-secondary text-xs' : 'btn-primary text-xs'}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : status === 'on' ? (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t(status === 'on' ? 'push.disable' : 'push.enable')}
          </button>
        ) : null}
      </div>

      {status === 'ios_install' && (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-surface-muted p-3 text-xs text-fg-muted">
          <Share className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span>{t('push.iosGuide')}</span>
        </div>
      )}

      {status === 'denied' && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-xs text-warn-fg">
          {t('push.denied')}
        </p>
      )}

      {status === 'unsupported' && (
        <p className="mt-3 text-xs text-fg-subtle">{t('push.unsupported')}</p>
      )}
    </section>
  );
}
