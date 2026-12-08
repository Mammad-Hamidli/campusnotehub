'use client';

import Link from 'next/link';
import { UserPlus } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useFollowing, type FollowedStoryUser } from '@/components/social/Following';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { findCountry } from '@/lib/countries';

/**
 * Horizontal Instagram-style scrollable bar of followed students at the top of
 * the feed (replaces the removed greeting header). Clicking an avatar opens
 * that student's profile (desktop modal or mobile route).
 */
export function FollowingStoriesBar({
  onSelectUser,
  onFindPeople,
}: {
  onSelectUser?: (nickname: string) => void;
  onFindPeople?: () => void;
}) {
  const t = useT();
  const following = useFollowing();
  const users: FollowedStoryUser[] = following?.followedUsers ?? [];
  const loaded = following?.loaded ?? false;

  if (!loaded) {
    return (
      <div className="mb-4 flex gap-3 overflow-x-auto pb-1" aria-hidden="true">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
            <div className="h-14 w-14 animate-pulse rounded-full bg-surface" />
            <div className="h-2.5 w-11 animate-pulse rounded bg-surface" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label={t('feed.storiesTitle')} className="mb-4">
      <div className="-mx-1 flex items-start gap-3 overflow-x-auto px-1 pb-2">
        {onFindPeople ? (
          <button
            type="button"
            onClick={onFindPeople}
            className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-edge-strong bg-surface transition group-hover:border-accent group-hover:text-accent">
              <UserPlus className="h-5 w-5 text-fg-muted group-hover:text-accent" aria-hidden="true" />
            </span>
            <span className="w-full truncate text-2xs font-medium text-fg-muted group-hover:text-fg">
              {t('feed.findStudents')}
            </span>
          </button>
        ) : (
          <Link
            href="/search"
            className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-edge-strong bg-surface transition group-hover:border-accent">
              <UserPlus className="h-5 w-5 text-fg-muted group-hover:text-accent" aria-hidden="true" />
            </span>
            <span className="w-full truncate text-2xs font-medium text-fg-muted group-hover:text-fg">
              {t('feed.findStudents')}
            </span>
          </Link>
        )}

        {users.map((person) => {
          const flag = findCountry(person.exchangeCountry)?.flag;
          const content = (
            <>
              <span className="relative rounded-full bg-gradient-to-tr from-[#FACC15] via-brand to-accent p-[2px] transition-transform group-hover:scale-105">
                <span className="block rounded-full bg-canvas p-[2px]">
                  <UserAvatar
                    nickname={person.nickname}
                    src={person.avatarUrl}
                    verified={person.isVerified}
                    size="md"
                    verifiedLabel={t('profile.verified')}
                    className="!h-12 !w-12"
                  />
                </span>
                {flag && (
                  <span
                    className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-canvas text-[11px] shadow-sm"
                    aria-hidden="true"
                  >
                    {flag}
                  </span>
                )}
              </span>
              <span className="w-full truncate text-2xs font-medium text-fg">
                @{person.nickname}
              </span>
            </>
          );

          return onSelectUser ? (
            <button
              key={person.id}
              type="button"
              onClick={() => onSelectUser(person.nickname)}
              className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
            >
              {content}
            </button>
          ) : (
            <Link
              key={person.id}
              href={`/u/${encodeURIComponent(person.nickname)}`}
              className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
            >
              {content}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
