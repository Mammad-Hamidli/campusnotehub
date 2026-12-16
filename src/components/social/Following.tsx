'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { UserCheck } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';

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
    async (signal?: AbortSignal) => {
      if (!viewerId) {
        setFollowed(new Set());
        setFollowedUsers([]);
        setLoaded(true);
        return;
      }
      try {
        const res = await fetch('/api/me/following', { signal, cache: 'no-store' });
        const body = (res.ok ? await res.json() : { nicknames: [], users: [] }) as {
          nicknames?: string[];
          users?: FollowedStoryUser[];
        };
        if (signal?.aborted) return;
        setFollowed(new Set(body.nicknames ?? []));
        setFollowedUsers(Array.isArray(body.users) ? body.users : []);
        setLoaded(true);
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
    await loadFollowing();
  }, [loadFollowing]);

  const isFollowing = useCallback(
    (nickname: string | null | undefined) => Boolean(nickname) && followed.has(nickname!.toLowerCase()),
    [followed],
  );
  const setFollowing = useCallback((nickname: string, following: boolean) => {
    const key = nickname.toLowerCase();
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
  }, []);

  const value = useMemo(
    () => ({ isFollowing, setFollowing, followedUsers, loaded, refresh }),
    [isFollowing, setFollowing, followedUsers, loaded, refresh],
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
