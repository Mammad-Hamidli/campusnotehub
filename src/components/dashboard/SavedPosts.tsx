'use client';

import { useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { PostCard, type Post } from './PostCard';
import { toPost, type ApiPost } from './postMapping';
import { useT } from '@/lib/i18n/LocaleProvider';
import { fetchWithSwr, invalidateClientCache, seedClientCache } from '@/lib/cache/client-swr';

export function SavedPosts({ viewerId, readOnly }: { viewerId: string; readOnly: boolean }) {
  const t = useT();
  const cacheScope = `user:${viewerId}` as const;
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadFailed(false);
    if (reloadKey > 0) invalidateClientCache('feed:saved', cacheScope);

    fetchWithSwr<Post[]>({
      key: 'feed:saved',
      scope: cacheScope,
      ttlMs: 60_000,
      swrMs: 15 * 60_000,
      fetcher: async () => {
        const response = await fetch('/api/feed/saved', {
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const body = (await response.json().catch(() => null)) as { posts?: ApiPost[]; error?: string } | null;
        if (!response.ok) {
          throw new Error(`GET /api/feed/saved returned ${response.status}${body?.error ? ` (${body.error})` : ''}`);
        }
        if (!body || !Array.isArray(body.posts)) {
          throw new Error('GET /api/feed/saved returned an invalid posts payload');
        }
        return body.posts.map(toPost);
      },
      onUpdate: (items) => {
        if (active) setPosts(items);
      },
    })
      .then((items) => {
        if (active) setPosts(items);
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        console.error('[SavedPosts] Could not load /api/feed/saved', error);
        setPosts([]);
        setLoadFailed(true);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadKey, cacheScope]);

  const removeFromList = (id: string) => {
    setPosts((previous) => {
      const next = previous?.filter((item) => item.id !== id) ?? [];
      seedClientCache('feed:saved', next, cacheScope);
      return next;
    });
  };

  return (
    <section className="space-y-0 sm:space-y-3" aria-labelledby="saved-posts-title">
      <h2 id="saved-posts-title" className="px-4 py-3 text-lg font-semibold text-fg sm:px-0 sm:py-0">{t('feed.saved.title')}</h2>
      {posts === null ? (
        <div className="card h-24 animate-pulse" aria-busy="true" />
      ) : loadFailed ? (
        <div role="alert" className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-danger">
          <span>{t('errors.generic')}</span>
          <button type="button" onClick={() => { setPosts(null); setReloadKey((value) => value + 1); }} className="btn-secondary px-3 py-1.5 text-xs">{t('common.retry')}</button>
        </div>
      ) : posts.length ? (
        posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            viewerId={viewerId}
            readOnly={readOnly}
            onDeleted={removeFromList}
            onSavedChange={(id, saved) => {
              if (!saved) removeFromList(id);
            }}
          />
        ))
      ) : (
        <p className="card flex items-center gap-2 p-5 text-sm text-fg-muted"><Bookmark className="h-4 w-4" aria-hidden="true" />{t('feed.saved.empty')}</p>
      )}
    </section>
  );
}
