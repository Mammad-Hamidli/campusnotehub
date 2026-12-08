'use client';

import { useEffect, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';

/** Chrome/Android fires this once the app is installable. Not typed in lib.dom. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type Platform = 'ios' | 'android' | 'other';

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac with touch.
  const iPadOs = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/.test(ua) || iPadOs) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * "Install the app" button for the landing page.
 *  - Android / desktop Chrome: triggers the native install prompt.
 *  - iPhone / iPad: iOS has no install API, so it opens the exact steps
 *    (Share -> Add to Home Screen).
 * Renders nothing inside the installed app.
 */
export function InstallApp({ className = '' }: { className?: string }) {
  const t = useT();
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    setPlatform(detectPlatform());
    setInstalled(isStandalone());
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!platform || installed) return null;

  const onClick = async () => {
    if (prompt) {
      await prompt.prompt();
      await prompt.userChoice.catch(() => undefined);
      setPrompt(null);
      return;
    }
    setHelp(true);
  };

  return (
    <>
      <button type="button" onClick={onClick} className={`btn-secondary h-12 gap-2 px-6 text-md ${className}`}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {t('pwa.install')}
      </button>

      {help && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('pwa.install')}
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/50 p-4 sm:items-center"
          onClick={() => setHelp(false)}
        >
          <div
            className="relative w-full max-w-sm rounded-3xl bg-canvas p-6 text-fg shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setHelp(false)}
              aria-label={t('pwa.close')}
              className="absolute right-4 top-4 text-fg-muted"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <h3 className="pr-8 text-lg font-semibold">{t('pwa.install')}</h3>
            {platform === 'ios' ? (
              <ol className="mt-4 space-y-4 text-sm text-fg-muted">
                <li className="flex items-start gap-3">
                  <Share className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{t('pwa.iosStep1')}</span>
                </li>
                <li className="flex items-start gap-3">
                  <SquarePlus className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{t('pwa.iosStep2')}</span>
                </li>
                <li className="text-xs text-fg-subtle">{t('pwa.iosNote')}</li>
              </ol>
            ) : (
              <p className="mt-4 text-sm text-fg-muted">{t('pwa.otherSteps')}</p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
