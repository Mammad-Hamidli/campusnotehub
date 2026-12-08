'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n/LocaleProvider';

export function ConnectionsPageHeader({
  nickname,
  initialType,
}: {
  nickname: string;
  initialType: 'followers' | 'following';
}) {
  const t = useT();
  const base = `/u/${encodeURIComponent(nickname)}/connections`;

  return (
    <div>
      <h1 className="text-xl font-bold text-fg">@{nickname}</h1>
      <div className="mt-3 flex gap-2">
        <Link
          href={`${base}?type=followers`}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
            initialType === 'followers'
              ? 'is-marked'
              : 'bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg'
          }`}
        >
          {t('profile.stats.followers')}
        </Link>
        <Link
          href={`${base}?type=following`}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
            initialType === 'following'
              ? 'is-marked'
              : 'bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg'
          }`}
        >
          {t('profile.stats.following')}
        </Link>
      </div>
    </div>
  );
}
