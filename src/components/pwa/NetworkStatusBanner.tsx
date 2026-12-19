'use client';

import { useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';

type NetworkState = 'online' | 'offline' | 'reconnected';

/**
 * Pure event-driven offline/reconnected indicator (zero polling, zero network calls).
 * Lets mobile users in basements/metro know immediately that cached content is shown.
 */
export function NetworkStatusBanner() {
  const t = useT();
  const [status, setStatus] = useState<NetworkState>('online');

  useEffect(() => {
    let reconnectTimer: number | undefined;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline');
    }

    const onOffline = () => {
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      setStatus('offline');
    };

    const onOnline = () => {
      setStatus((prev) => {
        if (prev !== 'offline') return 'online';
        reconnectTimer = window.setTimeout(() => setStatus('online'), 2500);
        return 'reconnected';
      });
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  if (status === 'online') return null;

  const isOffline = status === 'offline';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-4 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-[95] mx-auto flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-lg transition-all duration-200 ${
        isOffline
          ? 'border-edge bg-fg text-canvas'
          : 'border-verified/40 bg-verified text-white'
      }`}
    >
      {isOffline ? (
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="truncate">{t(isOffline ? 'pwa.offlineBanner' : 'pwa.backOnline')}</span>
    </div>
  );
}
