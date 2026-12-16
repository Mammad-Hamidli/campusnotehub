'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  getCurrentPushSubscription,
  isIosNonStandalone,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  type SubscribeResult,
} from './client';

export type PushActivationState =
  | 'loading'
  | 'enabled'
  | 'enable'
  | 'ios_install'
  | 'denied'
  | 'unsupported';

export const PUSH_STATUS_EVENT = 'cnh:push-status-changed';

export function emitPushStatusChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PUSH_STATUS_EVENT));
  }
}

export async function resolvePushActivationState(): Promise<PushActivationState> {
  if (typeof window === 'undefined') return 'loading';
  if (isIosNonStandalone()) return 'ios_install';
  if (!isPushSupported()) return 'unsupported';

  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'default') return 'enable';

  const sub = await getCurrentPushSubscription().catch(() => null);
  if (sub) return 'enabled';

  // If permission was already granted (e.g. before a logout that cleared browser
  // storage / SW registration), check the server subscription record and silently
  // re-register in the background so the user is never prompted to activate again.
  try {
    const res = await fetch('/api/push/subscribe', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { subscribed?: boolean };
      if (data.subscribed) {
        void subscribeToPush();
        return 'enabled';
      }
    }
  } catch {
    // Ignore transient network errors and fall through.
  }

  const hasVapid = Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim());
  if (hasVapid && process.env.NODE_ENV === 'production') return 'enable';
  return 'enabled';
}

export function usePushStatus(active = true) {
  const [status, setStatus] = useState<PushActivationState>('loading');

  const refresh = useCallback(async () => {
    if (!active) return;
    const next = await resolvePushActivationState();
    setStatus(next);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void resolvePushActivationState().then((next) => {
      if (!cancelled) setStatus(next);
    });

    const onChange = () => {
      void resolvePushActivationState().then((next) => {
        if (!cancelled) setStatus(next);
      });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onChange();
    };

    window.addEventListener(PUSH_STATUS_EVENT, onChange);
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('controllerchange', onChange);
    return () => {
      cancelled = true;
      window.removeEventListener(PUSH_STATUS_EVENT, onChange);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('controllerchange', onChange);
    };
  }, [active]);

  const enable = useCallback(async (): Promise<SubscribeResult> => {
    const res = await subscribeToPush();
    await refresh();
    emitPushStatusChanged();
    return res;
  }, [refresh]);

  const disable = useCallback(async (): Promise<boolean> => {
    const ok = await unsubscribeFromPush();
    await refresh();
    emitPushStatusChanged();
    return ok;
  }, [refresh]);

  return { status, setStatus, refresh, enable, disable };
}

