'use client';

import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { SESSION_REFRESH_LOCK } from '@/components/auth/SessionKeeper';

/**
 * Registers the service worker and keeps an installed app current.
 *
 * Updates reach already-installed Android and iPhone apps two ways:
 *  1. /sw.js embeds the build id, so every deploy changes its bytes. We ask the
 *     browser to re-check on launch, on every return to the foreground and
 *     every 30 minutes. A new worker takes over immediately and the page
 *     reloads into the new version.
 *  2. Fallback: /api/version is compared with this bundle's own build id. If
 *     they differ and the worker route did not already fix it, a banner
 *     appears and the app reloads.
 * Nothing here runs in development.
 */
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev';
const RECHECK_MS = 30 * 60 * 1000;
const RELOAD_DELAY_MS = 2500;

/** Waits briefly for any active SessionKeeper refresh before reloading the page. */
async function waitForRefreshLock(timeoutMs = 1500): Promise<void> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return;
  let timer: number | undefined;
  try {
    await Promise.race([
      locks.request(SESSION_REFRESH_LOCK, () => undefined).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

export function PwaManager() {
  const t = useT();
  const [updating, setUpdating] = useState(false);
  const reloading = useRef(false);

  // Prevent iOS Safari / mobile pinch-zoom and double-tap zoom inside the app shell.
  useEffect(() => {
    const preventGesture = (event: Event) => {
      event.preventDefault();
    };
    const preventMultiTouch = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault();
    };
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('gesturechange', preventGesture, { passive: false });
    document.addEventListener('gestureend', preventGesture, { passive: false });
    document.addEventListener('touchmove', preventMultiTouch, { passive: false });
    return () => {
      document.removeEventListener('gesturestart', preventGesture);
      document.removeEventListener('gesturechange', preventGesture);
      document.removeEventListener('gestureend', preventGesture);
      document.removeEventListener('touchmove', preventMultiTouch);
    };
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;

    let registration: ServiceWorkerRegistration | undefined;
    const hadController = Boolean(navigator.serviceWorker.controller);

    const reload = () => {
      if (reloading.current) return;
      reloading.current = true;
      const runReload = () => {
        void waitForRefreshLock().finally(() => window.location.reload());
      };
      if (document.visibilityState === 'hidden') {
        runReload();
        return;
      }
      setUpdating(true);
      window.setTimeout(runReload, RELOAD_DELAY_MS);
    };

    const checkVersion = async () => {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { build?: string };
        if (data.build && data.build !== BUILD) {
          await registration?.update().catch(() => undefined);
          // The new worker normally triggers the reload; if it did not within
          // a few seconds, reload anyway.
          window.setTimeout(reload, 4000);
        }
      } catch {
        /* offline: try again next time */
      }
    };

    const checkAll = () => {
      void registration?.update().catch(() => undefined);
      void checkVersion();
    };

    const onController = () => {
      // First install (no previous controller) is not an update.
      if (hadController) reload();
    };
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type === 'CNH_UPDATED' && hadController) reload();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkAll();
    };

    navigator.serviceWorker.addEventListener('controllerchange', onController);
    navigator.serviceWorker.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(checkAll, RECHECK_MS);

    let initialCheckTimer: number | undefined;
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        registration = reg;
        // Defer version & SW update checks so they never compete with initial feed & image loads.
        initialCheckTimer = window.setTimeout(checkAll, 5000);
      })
      .catch(() => undefined);

    return () => {
      if (initialCheckTimer !== undefined) window.clearTimeout(initialCheckTimer);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      navigator.serviceWorker.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, []);

  if (!updating) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-4 z-[90] mx-auto flex max-w-sm items-center gap-3 rounded-2xl bg-fg px-4 py-3 text-sm font-medium text-canvas shadow-lg"
    >
      <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('pwa.updating')}</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="shrink-0 rounded-full bg-canvas px-3 py-1 text-xs font-semibold text-fg"
      >
        {t('pwa.updateNow')}
      </button>
    </div>
  );
}
