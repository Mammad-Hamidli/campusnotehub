'use client';

import { useEffect, useRef } from 'react';
import { useT } from '@/lib/i18n/LocaleProvider';

/**
 * Auto-sliding meme strip for the landing page.
 *
 * Uses requestAnimationFrame-driven horizontal scrolling on a duplicated track
 * so both rows glide continuously on desktop and mobile regardless of cursor
 * position or OS animation flags, while still allowing touch/manual swiping.
 */
interface Meme {
  id: string;
  emoji: string;
  /** Tailwind gradient classes. */
  tone: string;
  image?: string;
}

const MEMES: Meme[] = [
  { id: 'm1', emoji: '😴', tone: 'from-indigo-500 to-purple-600' },
  { id: 'm2', emoji: '📚', tone: 'from-orange-400 to-rose-500' },
  { id: 'm3', emoji: '☕', tone: 'from-amber-500 to-orange-700' },
  { id: 'm4', emoji: '🍜', tone: 'from-emerald-400 to-teal-600' },
  { id: 'm5', emoji: '📝', tone: 'from-sky-400 to-blue-600' },
  { id: 'm6', emoji: '🏃', tone: 'from-pink-400 to-fuchsia-600' },
  { id: 'm7', emoji: '🔋', tone: 'from-lime-400 to-green-600' },
  { id: 'm8', emoji: '🎓', tone: 'from-violet-500 to-indigo-700' },
  { id: 'm9', emoji: '🤝', tone: 'from-cyan-400 to-sky-600' },
  { id: 'm10', emoji: '🥲', tone: 'from-rose-400 to-red-600' },
];

function MemeCard({ meme }: { meme: Meme }) {
  const t = useT();
  return (
    <figure
      className={`relative flex h-52 w-64 shrink-0 flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-md sm:h-60 sm:w-72 ${meme.tone}`}
    >
      {meme.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={meme.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="text-6xl drop-shadow" aria-hidden="true">
          {meme.emoji}
        </span>
      )}
      <figcaption className="relative text-balance text-lg font-extrabold uppercase leading-tight tracking-tight [text-shadow:0_2px_6px_rgb(0_0_0/0.45)]">
        {t(`landing.memes.${meme.id}`)}
      </figcaption>
    </figure>
  );
}

function Row({ items, reverse }: { items: Meme[]; reverse?: boolean }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const interactingRef = useRef(false);
  const track = [...items, ...items, ...items];

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    const singleSetWidth = () => el.scrollWidth / 3;
    if (reverse) {
      el.scrollLeft = singleSetWidth();
    }

    let rafId = 0;
    let lastTime = performance.now();
    // Fractional accumulator so sub-pixel speeds stay smooth on high-DPI screens.
    let carry = 0;
    const speedPxPerSec = 48;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      if (!interactingRef.current) {
        const half = singleSetWidth();
        if (half > 0) {
          carry += dt * speedPxPerSec * (reverse ? -1 : 1);
          const step = carry >= 0 ? Math.floor(carry) : Math.ceil(carry);
          if (step !== 0) {
            carry -= step;
            el.scrollLeft += step;
            if (!reverse && el.scrollLeft >= half * 2) {
              el.scrollLeft -= half;
            } else if (reverse && el.scrollLeft <= 0) {
              el.scrollLeft += half;
            }
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reverse]);

  return (
    <div
      ref={scrollerRef}
      onPointerDown={() => {
        interactingRef.current = true;
      }}
      onPointerUp={() => {
        interactingRef.current = false;
      }}
      onPointerCancel={() => {
        interactingRef.current = false;
      }}
      className="relative overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex w-max gap-4 py-2">
        {track.map((meme, i) => (
          <div key={`${meme.id}-${i}`} aria-hidden={i >= items.length ? 'true' : undefined}>
            <MemeCard meme={meme} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function MemeSlider() {
  const t = useT();
  const first = MEMES.slice(0, 5);
  const second = MEMES.slice(5);

  return (
    <section aria-labelledby="memes-title" className="overflow-hidden pb-16 sm:pb-24">
      <div className="mx-auto max-w-shell px-4 sm:px-6 lg:px-8">
        <h2 id="memes-title" className="text-3xl font-semibold text-fg sm:text-4xl">
          {t('landing.memes.title')}
        </h2>
        <p className="mt-3 max-w-xl text-lg text-fg-muted">{t('landing.memes.subtitle')}</p>
      </div>
      <div className="mt-8 space-y-4">
        <Row items={first} />
        <Row items={second} reverse />
      </div>
    </section>
  );
}
