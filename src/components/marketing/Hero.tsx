'use client';

import Link from 'next/link';
import {
  BadgeCheck,
  Bookmark,
  Users,
  Smile,
  Heart,
  MessageCircle,
  Star,
} from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import type { WindowsInstaller } from '@/lib/desktop/windowsInstaller';
import { WindowsDownloadButton } from './WindowsDownload';
import { InstallApp } from '@/components/pwa/InstallApp';

/**
 * Landing hero: the pitch on the left, the product itself on the right.
 *
 * The preview is built from the same tokens and shapes as the real feed,
 * notes list and mentor booking, so it looks like the app because it is
 * drawn like the app. Its post is written by "You" on purpose: it shows what
 * the visitor will do, without inventing other students.
 */
export function Hero({ installer }: { installer: WindowsInstaller | null }) {
  const t = useT();

  return (
    <section>
      <div className="mx-auto grid max-w-shell grid-cols-[minmax(0,1fr)] items-center gap-14 px-4 pb-20 pt-12 sm:px-6 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-16 lg:px-8 lg:pb-28 xl:gap-24">
        <div className="max-w-xl">
          <h1 className="text-[clamp(2.25rem,4.6vw,3.5rem)] font-semibold leading-[1.06] tracking-[-0.035em] text-fg">
            {t('landing.hero.titleLead')} {t('landing.hero.titleAccent')}
          </h1>

          <p className="mt-6 text-pretty text-lg leading-relaxed text-fg-muted">
            {t('landing.hero.subtitle')}
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link href="/register" className="btn-primary hidden h-12 px-7 text-md md:inline-flex">
              {t('landing.hero.ctaJoin')}
            </Link>
            <InstallApp className="max-md:w-full max-md:border-0 max-md:bg-accent max-md:text-accent-fg max-md:hover:bg-accent-hover" />
          </div>

          {/* empty:hidden - the button renders nothing inside the desktop app. */}
          <div className="mt-4 hidden empty:hidden md:block">
            <WindowsDownloadButton installer={installer} />
          </div>

          <p className="mt-8 flex items-center gap-2 text-sm text-fg-muted">
            <BadgeCheck className="h-4 w-4 shrink-0 text-verified" aria-hidden="true" />
            {t('landing.hero.trust')}
          </p>
        </div>

        <ProductPreview />
      </div>
    </section>
  );
}

/**
 * Three real surfaces, stacked: a feed post, a class note, a mentor slot.
 * Presentational only (aria-hidden, nothing focusable) - the copy on the
 * left already says everything a screen reader needs.
 */
function ProductPreview() {
  const t = useT();

  return (
    <div aria-hidden="true" className="select-none rounded-[2rem] bg-surface p-3 sm:p-4">
      {/* Feed post */}
      <div className="rounded-3xl bg-canvas p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-fg text-xs font-semibold text-canvas">
            {t('landing.preview.you').slice(0, 1)}
          </span>
          <div className="min-w-0 text-sm">
            <span className="font-semibold text-fg">{t('landing.preview.you')}</span>
            <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-2xs font-medium text-fg-muted">ADA</span>
            <span className="ml-2 text-xs text-fg-subtle">{t('landing.preview.now')}</span>
          </div>
        </div>
        <p className="mt-3.5 text-md leading-relaxed text-fg">{t('landing.preview.postBody')}</p>
        <p className="mt-2.5 text-sm font-medium text-accent">#{t('landing.preview.tag')}</p>
        <div className="mt-4 flex items-center gap-5 text-fg-muted">
          <span className="flex items-center gap-1.5 text-xs">
            <Heart className="h-4 w-4" aria-hidden="true" /> 12
          </span>
          <span className="flex items-center gap-1.5 text-xs">
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> 4
          </span>
          <Bookmark className="ml-auto h-4 w-4" aria-hidden="true" />
        </div>
      </div>

      {/* Class note */}
      <div className="mt-3 flex items-center gap-3.5 rounded-3xl bg-canvas p-4 sm:mt-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Smile className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-fg">{t('landing.preview.noteTitle')}</p>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-fg-muted">
            {t('landing.preview.noteMeta')}
            <span className="flex items-center gap-0.5 text-fg">
              <Star className="h-3 w-3 fill-current text-warn" aria-hidden="true" />
              4.8
            </span>
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-verified-soft px-2.5 py-1 text-xs font-medium text-verified-fg">
          {t('landing.preview.free')}
        </span>
      </div>

      {/* Mentor slot */}
      <div className="mt-3 flex flex-wrap items-center gap-3.5 rounded-3xl bg-canvas p-4 sm:mt-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-fg">
          <Users className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-fg">{t('landing.preview.mentorTitle')}</p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {t('landing.preview.mentorTime')}, {t('landing.preview.mentorLength')}
          </p>
        </div>
        <span className="btn-primary pointer-events-none h-9 px-4 text-xs">{t('landing.preview.mentorAction')}</span>
      </div>
    </div>
  );
}
