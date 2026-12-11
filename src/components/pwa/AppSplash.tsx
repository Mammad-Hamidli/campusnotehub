'use client';

import { useEffect, useState } from 'react';

const SPLASH_KEY = 'cnh_splash_shown';
const SPLASH_DURATION_MS = 1100;

/**
 * Full-screen code-based splash loader shown once per app/tab launch.
 */
export function AppSplash() {
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(SPLASH_KEY)) return;
      sessionStorage.setItem(SPLASH_KEY, '1');
    } catch {
      return;
    }

    setVisible(true);
    let fadeTimer: number | undefined;
    const hideTimer = window.setTimeout(() => {
      setFading(true);
      fadeTimer = window.setTimeout(() => setVisible(false), 300);
    }, SPLASH_DURATION_MS);

    return () => {
      window.clearTimeout(hideTimer);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#0B0D16] transition-opacity duration-300 ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(99,102,241,0.16),transparent_55%)]" />
      <div className="relative flex flex-col items-center gap-5">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <span className="absolute inset-0 rounded-full border-2 border-white/10" />
          <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-indigo-400 border-r-violet-400" />
          <span className="h-3 w-3 animate-pulse rounded-full bg-indigo-400 shadow-[0_0_16px_rgba(129,140,248,0.8)]" />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/70 [animation-delay:-0.24s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/70 [animation-delay:-0.12s]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/70" />
        </div>
      </div>
    </div>
  );
}
