'use client';

import { useEffect, useState } from 'react';

const SPLASH_KEY = 'cnh_splash_shown';
const MAX_SPLASH_MS = 3500;

/**
 * Plays the branded loading animation MP4 once per app/tab launch instead of
 * a static logo, styled without video controls so it behaves like a native
 * animated splash screen.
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
    const hide = () => {
      setFading(true);
      fadeTimer = window.setTimeout(() => setVisible(false), 300);
    };

    const maxTimer = window.setTimeout(hide, MAX_SPLASH_MS);
    return () => {
      window.clearTimeout(maxTimer);
      if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    };
  }, []);

  if (!visible) return null;

  const finish = () => {
    setFading(true);
    window.setTimeout(() => setVisible(false), 250);
  };

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex items-center justify-center bg-[#0B0D16] transition-opacity duration-300 ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <video
        src="/brand/loading-animation.mp4"
        autoPlay
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        controlsList="nodownload nofullscreen noremoteplayback"
        onEnded={finish}
        onError={finish}
        className="pointer-events-none h-64 w-64 max-w-[72vw] select-none object-contain"
      />
    </div>
  );
}
