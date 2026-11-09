'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n/LocaleProvider';

/**
 * Closing CTA: a chalk panel with the same two actions as the hero. Kept on
 * the theme's own surface (not an inverted block) so it sits naturally in
 * both light and dark.
 */
export function CallToAction() {
  const t = useT();

  return (
    <section id="how">
      <div className="mx-auto max-w-shell px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8">
        <div className="flex flex-col gap-8 rounded-[2rem] bg-surface px-7 py-10 sm:px-12 sm:py-14 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <h2 className="text-3xl font-semibold text-fg sm:text-4xl">{t('landing.cta.title')}</h2>
            <p className="mt-3 text-lg leading-relaxed text-fg-muted">{t('landing.cta.body')}</p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-3">
            <Link href="/register" className="btn-primary h-12 px-7 text-md">
              {t('landing.cta.button')}
            </Link>
            <Link href="/notes" className="btn-secondary h-12 px-6 text-md">
              {t('landing.cta.secondary')}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
