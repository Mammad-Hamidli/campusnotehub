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
  unseenAuthorIds,
  onMarkAuthorSeen,
  initialUsers = null,
}: {
  onSelectUser?: (nickname: string) => void;
  onFindPeople?: () => void;
  unseenAuthorIds?: ReadonlySet<string>;
  onMarkAuthorSeen?: (authorId: string) => void;
  initialUsers?: FollowedStoryUser[] | null;
}) {
  const t = useT();
  const following = useFollowing();
  const rawUsers: FollowedStoryUser[] = following?.loaded
    ? following.followedUsers
    : (initialUsers ?? []);
  const loaded = Boolean(following?.loaded || initialUsers);

  // Put accounts with unseen posts first while keeping relative order within each group.
  const users =
    unseenAuthorIds && unseenAuthorIds.size > 0
      ? [
          ...rawUsers.filter((u) => unseenAuthorIds.has(u.id)),
          ...rawUsers.filter((u) => !unseenAuthorIds.has(u.id)),
        ]
      : rawUsers;

  if (!loaded) {
    return (
      <div className="mb-4 flex gap-3 overflow-x-auto pb-1" aria-hidden="true">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
            <div className="h-[60px] w-[60px] animate-pulse rounded-full bg-surface" />
            <div className="h-2.5 w-11 animate-pulse rounded bg-surface" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label={t('feed.storiesTitle')} className="mb-4">
      <div className="-mx-1 flex items-start gap-3 overflow-x-auto px-1 pb-2 pt-0.5">
        {onFindPeople ? (
          <button
            type="button"
            onClick={onFindPeople}
            className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <span className="flex h-[60px] w-[60px] items-center justify-center rounded-full border-2 border-dashed border-edge-strong bg-surface transition group-hover:border-accent group-hover:text-accent">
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
            <span className="flex h-[60px] w-[60px] items-center justify-center rounded-full border-2 border-dashed border-edge-strong bg-surface transition group-hover:border-accent">
              <UserPlus className="h-5 w-5 text-fg-muted group-hover:text-accent" aria-hidden="true" />
            </span>
            <span className="w-full truncate text-2xs font-medium text-fg-muted group-hover:text-fg">
              {t('feed.findStudents')}
            </span>
          </Link>
        )}

        {users.map((person) => {
          const flag = findCountry(person.exchangeCountry)?.flag;
          const hasUnseen = Boolean(unseenAuthorIds?.has(person.id));
          const content = (
            <>
              <span
                className={`relative inline-flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full transition-transform group-hover:scale-105 ${
                  hasUnseen
                    ? 'bg-gradient-to-tr from-[#FACC15] via-brand to-accent p-[2.5px]'
                    : 'border border-edge bg-surface p-[2px]'
                }`}
              >
                <span className="flex h-full w-full items-center justify-center rounded-full bg-canvas p-[2px]">
                  <UserAvatar
                    nickname={person.nickname}
                    src={person.avatarUrl}
                    verified={person.isVerified}
                    hideRing
                    size="md"
                    verifiedLabel={t('profile.verified')}
                    className="!h-full !w-full"
                  />
                </span>
                {flag && (
                  <span
                    className="absolute -bottom-0.5 -left-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-canvas text-[11px] shadow-sm"
                    aria-hidden="true"
                  >
                    {flag}
                  </span>
                )}
              </span>
              <span className={`w-full truncate text-2xs font-medium ${hasUnseen ? 'text-fg' : 'text-fg-muted'}`}>
                @{person.nickname}
              </span>
            </>
          );

          return onSelectUser ? (
            <button
              key={person.id}
              type="button"
              onClick={() => {
                onMarkAuthorSeen?.(person.id);
                onSelectUser(person.nickname);
              }}
              className="group flex w-16 shrink-0 flex-col items-center gap-1.5 text-center"
            >
              {content}
            </button>
          ) : (
            <Link
              key={person.id}
              href={`/u/${encodeURIComponent(person.nickname)}`}
              onClick={() => onMarkAuthorSeen?.(person.id)}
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
