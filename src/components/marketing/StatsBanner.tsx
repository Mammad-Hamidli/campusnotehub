'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import type { PublicStats } from '@/lib/stats/public';
import { UNIVERSITIES } from '@/lib/universities';

/**
 * Counts 0 -> target once scrolled into view.
 *
 * Two details that separate this from the usual setInterval version: it is
 * driven by requestAnimationFrame with an ease-out curve so the numbers
 * decelerate rather than tick linearly, and it jumps straight to the value
 * under prefers-reduced-motion. An animated counter is decoration, and
 * decoration must not move for someone who asked the OS for no motion.
 */
function useCountUp(target: number, durationMs = 1400) {
  const [value, setValue] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(target);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || started.current) return;
        started.current = true;

        const start = performance.now();
        const tick = (now: number) => {
          const progress = Math.min(1, (now - start) / durationMs);
          const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
          setValue(Math.round(target * eased));
          if (progress < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [target, durationMs]);

  return { ref, value };
}

/**
 * Where the students come from: the live counts (stats/public.ts) beside the
 * participating universities (the same list the count is taken from).
 *
 * A count that is zero or unreadable is left out rather than shown as "0" or
 * a dash - a row of zeros on a new deployment reads as a broken page. If no
 * count survives, the numbers column disappears and the names stand alone.
 */
/** How many names show before "+N more"; about three rows on a laptop. */
const UNIVERSITIES_PREVIEW = 12;

export function CampusReach({ stats }: { stats: PublicStats }) {
  const { locale, t } = useLocale();
  const [showAll, setShowAll] = useState(false);
  const hidden = UNIVERSITIES.length - UNIVERSITIES_PREVIEW;
  const shown = showAll ? UNIVERSITIES : UNIVERSITIES.slice(0, UNIVERSITIES_PREVIEW);
  const rows = [
    { key: 'students', value: stats.students },
    { key: 'notes', value: stats.notes },
    { key: 'hours', value: stats.mentorHours },
    { key: 'universities', value: stats.universities },
  ].filter((row): row is { key: string; value: number } => typeof row.value === 'number' && row.value > 0);

  return (
    <section className="border-t border-edge">
      <div className="mx-auto max-w-shell px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
        {rows.length > 0 && (
          <dl className="mb-14 grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4">
            {rows.map((row) => (
              <StatItem key={row.key} target={row.value} label={t(`landing.stats.${row.key}`)} />
            ))}
          </dl>
        )}

        <h2 className="text-md text-fg-muted">{t('landing.preview.universitiesTitle')}</h2>
        <ul id="campus-reach-list" className="mt-5 flex flex-wrap gap-x-2 gap-y-2.5">
          {shown.map((university) => (
            <li key={university.id} className="rounded-full border border-edge-strong/70 px-4 py-2 text-sm text-fg">
              {university[locale]}
            </li>
          ))}
          {hidden > 0 && (
            <li>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                aria-controls="campus-reach-list"
                className="rounded-full bg-surface px-4 py-2 text-sm font-medium text-accent transition-colors hover:bg-surface-muted"
              >
                {showAll
                  ? t('landing.preview.universitiesLess')
                  : t('landing.preview.universitiesMore', { count: hidden })}
              </button>
            </li>
          )}
        </ul>
      </div>
    </section>
  );
}

function StatItem({ target, label }: { target: number; label: string }) {
  const { ref, value } = useCountUp(target);

  return (
    <div ref={ref} className="flex flex-col-reverse gap-2">
      {/* min-w-0 + leading-snug: AZ and RU labels run up to twice the length
          of the English ones and must wrap, not clip. */}
      <dt className="min-w-0 text-sm leading-snug text-fg-muted">{label}</dt>
      <dd className="tabular text-4xl font-semibold text-fg">{value.toLocaleString()}</dd>
    </div>
  );
}
