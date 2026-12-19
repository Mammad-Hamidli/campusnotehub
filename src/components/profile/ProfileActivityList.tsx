'use client';

import Link from 'next/link';
import { ArrowUpRight, Heart, Loader2, MessageSquare } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { formatAge } from '@/lib/i18n/dates';

export type ProfileCommentActivityItem = {
  id: string;
  postId: string;
  parentId: string | null;
  body: string;
  likeCount: number;
  createdAt: string;
  href: string;
  post: {
    id: string;
    snippet: string;
    authorNickname: string;
    thumbUrl: string | null;
  };
};

export function ProfileCommentsList({
  items,
  emptyText,
}: {
  items: ProfileCommentActivityItem[] | null;
  emptyText: string;
}) {
  const { locale, t } = useLocale();

  if (items === null) {
    return (
      <div className="card flex justify-center p-8" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
      </div>
    );
  }

  if (items.length === 0) {
    return <p className="card p-8 text-center text-sm text-fg-muted">{emptyText}</p>;
  }

  return (
    <ul className="space-y-2.5">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={item.href}
            className="card group flex items-start gap-3 p-3.5 transition-colors hover:border-accent/40 hover:bg-surface-muted/60"
          >
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-fg-muted">
                <span>
                  {t('profile.activity.commentOnPost', { author: `@${item.post.authorNickname}` })}
                </span>
                <span aria-hidden="true">·</span>
                <time dateTime={item.createdAt} className="text-fg-subtle">
                  {formatAge(item.createdAt, locale, t, { absoluteAfterDays: 7 })}
                </time>
                {item.likeCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 font-medium text-danger tabular-nums">
                    <Heart className="h-3 w-3 fill-current" aria-hidden="true" />
                    {item.likeCount}
                  </span>
                )}
              </div>

              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-snug text-fg">
                {item.body}
              </p>

              {item.post.snippet && (
                <p className="mt-1.5 line-clamp-1 rounded-lg bg-surface-muted px-2.5 py-1 text-xs text-fg-muted">
                  {item.post.snippet}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {item.post.thumbUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.post.thumbUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-12 w-12 rounded-lg border border-edge bg-surface-inset object-cover"
                />
              )}
              <ArrowUpRight
                className="h-4 w-4 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                aria-hidden="true"
              />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
