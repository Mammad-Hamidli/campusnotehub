'use client';

import { useEffect, useState } from 'react';

const SPLASH_KEY = 'cnh_splash_shown';
const SPLASH_FADE_MS = 150;

/**
 * Full-screen brand splash shown briefly on first browser-tab launch only.
 * Skipped immediately in standalone PWA mode (the OS already renders the
 * native launch splash) and on subsequent navigations in the same tab.
 */
export function AppSplash() {
  const [done, setDone] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    try {
      const standalone =
        window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (standalone || sessionStorage.getItem(SPLASH_KEY)) {
        setDone(true);
        return;
      }
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      setDone(true);
      return;
    }

    let fadeTimer: number | undefined;
    const raf = window.requestAnimationFrame(() => {
      setFading(true);
      fadeTimer = window.setTimeout(() => setDone(true), SPLASH_FADE_MS);
    });

    return () => {
      window.cancelAnimationFrame(raf);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, []);

  if (done) return null;

  return (
    <div
      id="cnh-app-splash"
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#0B0D16] transition-opacity duration-150 ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(23,63,110,0.38),transparent_60%)]" />
      <div className="relative flex flex-col items-center gap-4">
        <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-3xl shadow-[0_12px_40px_rgba(0,0,0,0.5)] ring-1 ring-white/15">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/icon-192.png"
            alt=""
            width={96}
            height={96}
            decoding="sync"
            fetchPriority="high"
            className="h-full w-full object-cover"
          />
        </div>
        <span className="text-lg font-semibold tracking-tight text-white">CampusNoteHub</span>
      </div>
    </div>
  );
}
