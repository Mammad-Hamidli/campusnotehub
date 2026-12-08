'use client';

import { useT } from '@/lib/i18n/LocaleProvider';

/**
 * Auto-sliding meme strip for the landing page.
 *
 * Two rows scroll in opposite directions, endlessly (Tailwind `animate-marquee`:
 * translateX 0 -> -50% over a track holding every card twice). It pauses on
 * hover / touch-hold and stands still for visitors who asked for reduced motion
 * (the row then scrolls by hand).
 *
 * Cards are drawn, not photographed: a gradient, a big emoji and a caption per
 * language. To use real images later, add an `image` to a MEMES entry.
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
  // The track holds the set twice; animating -50% loops without a jump.
  const track = [...items, ...items];
  return (
    <div className="group relative overflow-hidden motion-reduce:overflow-x-auto">
      <div
        className="flex w-max gap-4 py-2 animate-marquee group-hover:[animation-play-state:paused] group-active:[animation-play-state:paused] motion-reduce:animate-none"
        style={{ animationDirection: reverse ? 'reverse' : 'normal', animationDuration: '40s' }}
      >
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
