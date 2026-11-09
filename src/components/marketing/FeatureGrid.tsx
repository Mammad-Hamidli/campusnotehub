'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n/LocaleProvider';

type Feature = { key: 'feed' | 'notes' | 'mentor'; href: string };

/** The social feed leads - the product is a place to hang out first. */
const FEATURES: Feature[] = [
  { key: 'feed', href: '/dashboard' },
  { key: 'notes', href: '/notes' },
  { key: 'mentor', href: '/mentors' },
];

/**
 * The three products, as reading rather than as tiles: the section heading
 * stays pinned on the left while the three entries scroll past on the right.
 */
export function FeatureGrid() {
  const t = useT();

  return (
    <section id="features" className="border-t border-edge">
      <div className="mx-auto grid max-w-shell grid-cols-[minmax(0,1fr)] gap-12 px-4 py-20 sm:px-6 sm:py-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-20 lg:px-8">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <h2 className="max-w-md text-3xl font-semibold text-fg sm:text-4xl">{t('landing.features.title')}</h2>
          <p className="mt-4 max-w-md text-pretty text-lg leading-relaxed text-fg-muted">
            {t('landing.features.subtitle')}
          </p>
        </div>

        <div className="divide-y divide-edge">
          {FEATURES.map(({ key, href }) => {
            const base = `landing.features.${key}`;
            return (
              <article key={key} className="py-10 first:pt-0 last:pb-0">
                <h3 className="text-2xl font-semibold text-fg">{t(`${base}.title`)}</h3>
                <p className="mt-3 max-w-xl text-lg leading-relaxed text-fg-muted">{t(`${base}.body`)}</p>
                <ul className="mt-5 flex flex-wrap gap-2">
                  {(['p1', 'p2', 'p3'] as const).map((point) => (
                    <li key={point} className="rounded-full bg-surface px-3.5 py-1.5 text-sm text-fg">
                      {t(`${base}.${point}`)}
                    </li>
                  ))}
                </ul>
                <Link
                  href={href}
                  className="mt-6 inline-block text-md font-medium text-accent underline decoration-accent/30 underline-offset-4 transition-colors hover:decoration-accent"
                >
                  {t(`${base}.cta`)}
                </Link>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
