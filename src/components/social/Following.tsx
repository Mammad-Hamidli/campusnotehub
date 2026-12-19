'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { UserCheck } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { fetchWithSwr, invalidateClientCache, seedClientCache } from '@/lib/cache/client-swr';

export type FollowedStoryUser = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  exchangeCountry?: string | null;
};

type FollowingState = {
  isFollowing: (nickname: string | null | undefined) => boolean;
  /** Called by the follow button, so every badge on screen updates at once. */
  setFollowing: (nickname: string, following: boolean) => void;
  followedUsers: FollowedStoryUser[];
  loaded: boolean;
  refresh: () => Promise<void>;
  /** Seeds following state & SWR cache from SSR-hydrated dashboard props. */
  seed: (nicknames: string[], users: FollowedStoryUser[]) => void;
};

const FollowingContext = createContext<FollowingState | null>(null);

/**
 * Who the viewer follows, loaded ONCE per signed-in viewer (GET
 * /api/me/following) and shared by every <FollowingBadge> and the feed stories bar.
 */
export function FollowingProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  const [followed, setFollowed] = useState<ReadonlySet<string>>(() => new Set());
  const [followedUsers, setFollowedUsers] = useState<FollowedStoryUser[]>([]);
  const [loaded, setLoaded] = useState(false);

  const loadFollowing = useCallback(
    async (signal?: AbortSignal, force = false) => {
      if (!viewerId) {
        setFollowed(new Set());
        setFollowedUsers([]);
        setLoaded(true);
        return;
      }
      const apply = (body: { nicknames?: string[]; users?: FollowedStoryUser[] }) => {
        if (signal?.aborted) return;
        setFollowed(new Set(body.nicknames ?? []));
        setFollowedUsers(Array.isArray(body.users) ? body.users : []);
        setLoaded(true);
      };
      try {
        if (force) {
          invalidateClientCache('me:following', `user:${viewerId}`);
        }
        const body = await fetchWithSwr<{ nicknames?: string[]; users?: FollowedStoryUser[] }>({
          key: 'me:following',
          scope: `user:${viewerId}`,
          ttlMs: 2 * 60_000,
          swrMs: 10 * 60_000,
          fetcher: async () => {
            const res = await fetch('/api/me/following', { cache: 'no-store' });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()) as {
              nicknames?: string[];
              users?: FollowedStoryUser[];
            };
          },
          onUpdate: apply,
        });
        apply(body);
      } catch {
        if (!signal?.aborted) setLoaded(true);
      }
    },
    [viewerId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadFollowing(controller.signal);
    return () => controller.abort();
  }, [loadFollowing]);

  const refresh = useCallback(async () => {
    await loadFollowing(undefined, true);
  }, [loadFollowing]);

  const seed = useCallback(
    (nicknames: string[], users: FollowedStoryUser[]) => {
      if (viewerId) {
        seedClientCache('me:following', { nicknames, users }, `user:${viewerId}`);
      }
      setFollowed(new Set(nicknames));
      setFollowedUsers(users);
      setLoaded(true);
    },
    [viewerId],
  );

  const isFollowing = useCallback(
    (nickname: string | null | undefined) => Boolean(nickname) && followed.has(nickname!.toLowerCase()),
    [followed],
  );
  const setFollowing = useCallback((nickname: string, following: boolean) => {
    const key = nickname.toLowerCase();
    if (viewerId) invalidateClientCache('me:following', `user:${viewerId}`);
    setFollowed((prev) => {
      if (prev.has(key) === following) return prev;
      const next = new Set(prev);
      if (following) next.add(key);
      else next.delete(key);
      return next;
    });
    if (!following) {
      setFollowedUsers((prev) => prev.filter((u) => u.nickname.toLowerCase() !== key));
    }
  }, [viewerId]);

  const value = useMemo(
    () => ({ isFollowing, setFollowing, followedUsers, loaded, refresh, seed }),
    [isFollowing, setFollowing, followedUsers, loaded, refresh, seed],
  );
  return <FollowingContext.Provider value={value}>{children}</FollowingContext.Provider>;
}

/** Null outside the provider, so a component can use it unconditionally. */
export function useFollowing(): FollowingState | null {
  return useContext(FollowingContext);
}

/**
 * The "Following" pill next to a name. Renders nothing unless the viewer
 * follows that handle - so it is safe to drop next to any @nickname.
 */
export function FollowingBadge({ nickname, className = '' }: { nickname: string | null | undefined; className?: string }) {
  const t = useT();
  const following = useFollowing();
  if (!following?.isFollowing(nickname)) return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent-soft px-1.5 py-px text-2xs font-medium text-accent ${className}`}
    >
      <UserCheck className="h-3 w-3" aria-hidden="true" />
      {t('publicProfile.following')}
    </span>
  );
}
