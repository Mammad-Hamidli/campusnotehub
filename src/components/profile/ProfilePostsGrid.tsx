'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Heart, Images, LayoutGrid, MessageCircle, Rows3, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { PostCard, type Post } from '@/components/dashboard/PostCard';

type ViewMode = 'grid' | 'list';

/**
 * Instagram-style posts view for both own Profile and visiting Profiles:
 * a 3-column square grid by default (image tiles + styled text-note tiles)
 * with a one-tap toggle to full feed cards and a modal PostCard viewer.
 */
export function ProfilePostsGrid({
  posts,
  viewerId,
  readOnly,
  emptyText,
  onOpenProfile,
  onDeleted,
}: {
  posts: Post[] | null;
  viewerId: string | null;
  readOnly: boolean;
  emptyText: string;
  onOpenProfile?: (nickname: string) => void;
  onDeleted?: (id: string) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<ViewMode>('grid');
  const [activePostId, setActivePostId] = useState<string | null>(null);

  const activePost = posts?.find((p) => p.id === activePostId) ?? null;

  useEffect(() => {
    if (!activePost) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePostId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activePost]);

  if (posts === null) {
    return (
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2" aria-busy="true">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="aspect-square animate-pulse rounded-xl bg-surface" />
        ))}
      </div>
    );
  }

  if (posts.length === 0) {
    return <p className="card p-8 text-center text-sm text-fg-muted">{emptyText}</p>;
  }

  return (
    <div className="space-y-3">
      {/* Compact view-mode switcher */}
      <div className="flex justify-end">
        <div
          className="inline-flex rounded-full border border-edge bg-surface p-0.5 shadow-xs"
          role="group"
          aria-label={t('profile.tabs.posts')}
        >
          <button
            type="button"
            onClick={() => setMode('grid')}
            aria-pressed={mode === 'grid'}
            aria-label={t('profile.viewMode.grid')}
            title={t('profile.viewMode.grid')}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-2xs font-semibold transition ${
              mode === 'grid' ? 'bg-mark text-mark-fg' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('profile.viewMode.grid')}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('list')}
            aria-pressed={mode === 'list'}
            aria-label={t('profile.viewMode.list')}
            title={t('profile.viewMode.list')}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-2xs font-semibold transition ${
              mode === 'list' ? 'bg-mark text-mark-fg' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('profile.viewMode.list')}</span>
          </button>
        </div>
      </div>

      {mode === 'list' ? (
        <div className="space-y-3 sm:space-y-4">
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              viewerId={viewerId}
              readOnly={readOnly}
              onOpenProfile={onOpenProfile}
              onDeleted={onDeleted}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {posts.map((post) => {
            const firstMedia = post.media[0];
            return firstMedia ? (
              <button
                key={post.id}
                type="button"
                onClick={() => setActivePostId(post.id)}
                className="group relative aspect-square overflow-hidden rounded-xl border border-edge/80 bg-surface-muted text-left shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={firstMedia.url}
                  alt={firstMedia.alt ?? ''}
                  className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                />
                {post.media.length > 1 && (
                  <span
                    className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white backdrop-blur-xs"
                    aria-hidden="true"
                  >
                    <Images className="h-3 w-3" />
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 flex items-center gap-2.5 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2 pb-1.5 pt-5 text-[11px] font-semibold text-white">
                  <span className="inline-flex items-center gap-0.5 tabular-nums">
                    <Heart className="h-3 w-3 fill-current" aria-hidden="true" />
                    {post.likeCount}
                  </span>
                  <span className="inline-flex items-center gap-0.5 tabular-nums">
                    <MessageCircle className="h-3 w-3" aria-hidden="true" />
                    {post.commentCount}
                  </span>
                </span>
              </button>
            ) : (
              <button
                key={post.id}
                type="button"
                onClick={() => setActivePostId(post.id)}
                className="group relative flex aspect-square flex-col justify-between overflow-hidden rounded-xl border border-edge bg-surface p-2.5 text-left shadow-xs transition hover:border-mark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-3.5"
              >
                <span className="absolute inset-x-0 top-0 h-1 bg-mark" aria-hidden="true" />
                <p className="mt-0.5 line-clamp-4 text-[11px] font-medium leading-snug text-fg sm:line-clamp-5 sm:text-xs">
                  {post.body || post.tags.map((tag) => `#${tag}`).join(' ')}
                </p>
                <span className="mt-1 flex items-center gap-2 text-[11px] font-medium text-fg-subtle tabular-nums">
                  <span className="inline-flex items-center gap-0.5">
                    <Heart className="h-3 w-3" aria-hidden="true" />
                    {post.likeCount}
                  </span>
                  <span className="inline-flex items-center gap-0.5">
                    <MessageCircle className="h-3 w-3" aria-hidden="true" />
                    {post.commentCount}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activePost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`@${activePost.author.nickname}`}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-6"
          onClick={() => setActivePostId(null)}
        >
          <div
            className="relative max-h-[88dvh] w-full max-w-xl overflow-y-auto rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-2 z-20 float-right m-2 flex items-center gap-1.5">
              <Link
                href={`/dashboard?post=${encodeURIComponent(activePost.id)}`}
                onClick={() => setActivePostId(null)}
                aria-label={t('profile.activity.openPost')}
                title={t('profile.activity.openPost')}
                className="inline-flex items-center gap-1 rounded-full bg-canvas/90 px-2.5 py-1.5 text-2xs font-semibold text-fg shadow-md backdrop-blur-xs transition hover:bg-surface-muted"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('profile.activity.openPost')}</span>
              </Link>
              <button
                type="button"
                onClick={() => setActivePostId(null)}
                aria-label={t('common.close')}
                className="rounded-full bg-canvas/90 p-1.5 text-fg shadow-md backdrop-blur-xs transition hover:bg-surface-muted"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <PostCard
              post={activePost}
              viewerId={viewerId}
              readOnly={readOnly}
              onOpenProfile={(nickname) => {
                setActivePostId(null);
                onOpenProfile?.(nickname);
              }}
              onDeleted={(id) => {
                setActivePostId(null);
                onDeleted?.(id);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
