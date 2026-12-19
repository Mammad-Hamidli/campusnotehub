'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useT } from '@/lib/i18n/LocaleProvider';
import { ArrowUp, Bell, Plus, Search, X } from 'lucide-react';
import {
  NOTIFICATIONS_EVENT,
  useLiveNotifications,
  type NotificationsEventDetail,
} from '@/components/notifications/LiveNotifications';
import { useToast } from '@/components/ui/Feedback';
import {
  fetchWithSwr,
  invalidateClientCache,
  peekClientCacheWithMeta,
  seedClientCache,
} from '@/lib/cache/client-swr';
import { useFollowing, type FollowedStoryUser } from '@/components/social/Following';
import { Sidebar, type DashboardTab } from './Sidebar';
import { Composer } from './Composer';
import { PostCard, type Post } from './PostCard';
import { FocusedPost } from './FocusedPost';
import { FollowingStoriesBar } from './FollowingStoriesBar';
import { PullToRefresh } from './PullToRefresh';
import { toPost, type ApiPost } from './postMapping';
import { FeedAdCard, GraduationCountdown, TrendingNotes, type TrendingNote } from './RightPanel';
import { UserSearch } from './UserSearch';
import { MessagesPanel, type ChatPeer } from '@/components/messages/MessagesPanel';
import type { FeedAd } from '@/lib/feed/ad';
import { NotesList } from '@/components/notes/NotesList';
import { MentorsList } from '@/components/mentors/MentorsList';
import { SavedPosts } from './SavedPosts';
import { can, type Viewer as PermissionViewer } from '@/lib/permissions';
import { FEED_UPLOAD_MAX_SIDE, uploadImage } from '@/lib/media/browser-upload';
import { DashboardAnnouncement } from './DashboardAnnouncement';
import { ProfileModal } from '@/components/profile/ProfileModal';
import { ProfileView } from '@/components/profile/ProfileView';
import { NotificationsView } from '@/components/notifications/NotificationsView';
import { haptic } from '@/lib/ui/haptics';

/** 'all' or a university code. The codes are loaded from /api/universities. */
type UniversityFilter = string;

/**
 * BACKEND INTEGRATION — feed
 * --------------------------
 *   GET /api/feed?cursor=<iso>_<id>&limit=20&filter=all|university|following&tag=
 *   -> { posts: Post[], nextCursor: string | null }
 *
 * Keyset pagination, never OFFSET: an offset-paginated feed re-reads and
 * discards every earlier row, so page 50 costs fifty times page 1, and any
 * post created mid-scroll shifts the window and duplicates or skips items.
 * The cursor is `${createdAt.toISOString()}_${id}` and matches the composite
 * index on (createdAt DESC, id DESC).
 *
 * Wire it to an IntersectionObserver on a sentinel below the last card and
 * append pages. Seed data below stands in until then.
 */

export type DashboardViewer = {
  id: string;
  nickname: string;
  name: string;
  initials: string;
  /** Profile picture; null falls back to initials everywhere the viewer is drawn. */
  avatarUrl: string | null;
  university: string;
  verified: boolean;
  /** Drives the mentor onboarding prompt below; see mentorTodo. */
  role: string;
  /** With role, the inputs can() needs to decide what the viewer is offered. */
  accountStatus: string;
  verificationStatus: string;
  graduationYear?: number;
  graduationMonth?: number;
  isMentor: boolean;
  /** The mentor panel is open to this viewer (can 'mentors:console'). */
  mentorConsole: boolean;
  /** Quick-login account still on its temporary handle: view-only. */
  profileIncomplete: boolean;
  /** Composer quick-tags; see Composer. */
  hashtagTemplates: string[];
};

type Viewer = DashboardViewer;

type ApiNote = {
  id: string;
  title: string;
  subject: string;
  ratingAvg: number;
  downloadCount: number;
  university: { code: string } | null;
};

const FEED_PAGE_SIZE = 10;

type FeedActivityItem = {
  a: string;
  u: string | null;
  t: number;
  f?: 1;
  g?: 1;
};

function readTimestampMap(storageKey: string): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeTimestampMap(storageKey: string, map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Ignore quota / private-mode storage failures
  }
}

export function DashboardShell({
  initialTab = 'feed',
  focusPostId = null,
  focusCommentId = null,
  initialPeer = null,
  initialViewer = null,
  initialPosts = null,
  initialNextCursor = null,
  initialUniversities = null,
  initialFollowing = null,
  initialCompose = false,
  hasSharedPayload = false,
}: {
  initialTab?: DashboardTab;
  /** From `?post=`: show this one post instead of the feed. See FocusedPost. */
  focusPostId?: string | null;
  /** From `?comment=`: expand and scroll to this comment/reply inside FocusedPost. */
  focusCommentId?: string | null;
  /** From `?peer=`: open direct chat with this user immediately. */
  initialPeer?: ChatPeer | null;
  /** Server-hydrated viewer from RSC page to skip the mount /api/me?lite=1 round trip. */
  initialViewer?: DashboardViewer | null;
  /** Server-hydrated page-1 feed posts for instant frame-1 rendering. */
  initialPosts?: ApiPost[] | null;
  initialNextCursor?: string | null;
  initialUniversities?: { id: string; code: string; nameAz?: string; nameEn?: string; nameRu?: string }[] | null;
  initialFollowing?: { nicknames: string[]; users: FollowedStoryUser[] } | null;
  /** From PWA shortcut `?compose=1` or Share Target. */
  initialCompose?: boolean;
  /** From Service Worker OS Share Target redirect `?shared=1`. */
  hasSharedPayload?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const live = useLiveNotifications();
  const following = useFollowing();
  const pendingNotifications = live.unread + live.followRequests;
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const [filter, setFilter] = useState<UniversityFilter>('all');
  const [posts, setPosts] = useState<Post[]>(() => (initialPosts ? initialPosts.map(toPost) : []));
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [hasMore, setHasMore] = useState(Boolean(initialNextCursor));
  const [feedSwitching, setFeedSwitching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [trending, setTrending] = useState<TrendingNote[]>([]);
  const [feedAd, setFeedAd] = useState<FeedAd | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(initialViewer);
  const [loading, setLoading] = useState(
    !initialViewer || (!initialPosts && initialTab === 'feed' && !focusPostId),
  );
  const [universities, setUniversities] = useState<
    { id: string; code: string; nameAz?: string; nameEn?: string; nameRu?: string }[]
  >(initialUniversities ?? []);
  const [uniSearchOpen, setUniSearchOpen] = useState(false);
  const [uniSearchQuery, setUniSearchQuery] = useState('');
  const [activity, setActivity] = useState<FeedActivityItem[]>([]);
  const [seenFilterAt, setSeenFilterAt] = useState<Record<string, number>>({});
  const [seenStoryAt, setSeenStoryAt] = useState<Record<string, number>>({});
  const [mobileComposerOpen, setMobileComposerOpen] = useState(false);
  const [sharedDraft, setSharedDraft] = useState<{ body: string; image: File | null } | null>(null);
  const [newPostsCount, setNewPostsCount] = useState(0);
  const [profileModalNickname, setProfileModalNickname] = useState<string | null>(null);
  /** The conversation open in the messages panel; the search's "Message" button sets it. */
  const [chatPeer, setChatPeer] = useState<ChatPeer | null>(initialPeer);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [bottomBarHidden, setBottomBarHidden] = useState(false);
  const [isXlDesktop, setIsXlDesktop] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const sync = () => setIsXlDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const openProfile = useCallback(
    (nickname: string) => {
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        setProfileModalNickname(nickname);
      } else {
        router.push(`/u/${encodeURIComponent(nickname)}`);
      }
    },
    [router],
  );
  const sentinelRef = useRef<HTMLDivElement>(null);
  const didMountFilter = useRef(false);
  const universitiesRef = useRef(universities);
  universitiesRef.current = universities;
  const loadingMoreRef = useRef(false);
  const lastActivityFetchRef = useRef(0);

  useEffect(() => {
    const update = () => setShowScrollTop(window.scrollY > 300);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  useEffect(() => {
    if (tab !== 'feed') {
      setBottomBarHidden(false);
      return;
    }
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY;
      if (y <= 48) {
        setBottomBarHidden(false);
        lastY = y;
        return;
      }
      if (Math.abs(delta) < 4) return;
      if (delta > 8 && y > 72) {
        setBottomBarHidden(true);
      } else if (delta < -6) {
        setBottomBarHidden(false);
      }
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [tab]);

  /**
   * Filter chips come from SSR props when hydrated, otherwise SWR /api/universities.
   */
  const hasInitialUniversities = Boolean(initialUniversities && initialUniversities.length > 0);
  useEffect(() => {
    if (hasInitialUniversities && initialUniversities) {
      seedClientCache('universities:active', { universities: initialUniversities }, 'public');
      return;
    }
    let active = true;
    fetchWithSwr<{
      universities: { id: string; code: string; nameAz?: string; nameEn?: string; nameRu?: string }[];
    }>({
      key: 'universities:active',
      scope: 'public',
      ttlMs: 10 * 60_000,
      swrMs: 30 * 60_000,
      fetcher: async () => {
        const response = await fetch('/api/universities');
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as {
          universities: { id: string; code: string; nameAz?: string; nameEn?: string; nameRu?: string }[];
        };
      },
      onUpdate: (data) => {
        if (active) setUniversities(data.universities);
      },
    })
      .then((data) => {
        if (active) setUniversities(data.universities);
      })
      .catch(() => {});

    return () => { active = false; };
  }, [hasInitialUniversities, initialUniversities]);

  // Seed FollowingProvider (and its SWR cache) from SSR before parent effect fires.
  const seededFollowingRef = useRef(false);
  useEffect(() => {
    if (seededFollowingRef.current || !initialFollowing || !following) return;
    seededFollowingRef.current = true;
    following.seed(initialFollowing.nicknames, initialFollowing.users);
  }, [initialFollowing, following]);

  const refreshActivity = useCallback(async (force = false) => {
    if (!viewer?.id) return;
    lastActivityFetchRef.current = Date.now();
    const scope = `user:${viewer.id}` as const;
    try {
      if (force) {
        const response = await fetch('/api/feed/activity', { cache: 'no-store' });
        if (!response.ok) return;
        const body = (await response.json()) as { recent?: FeedActivityItem[] };
        if (Array.isArray(body.recent)) {
          setActivity(body.recent);
          seedClientCache('feed:activity', body.recent, scope);
        }
        return;
      }
      const items = await fetchWithSwr<FeedActivityItem[]>({
        key: 'feed:activity',
        scope,
        ttlMs: 90_000,
        swrMs: 15 * 60_000,
        fetcher: async () => {
          const response = await fetch('/api/feed/activity', { cache: 'no-store' });
          if (!response.ok) throw new Error(String(response.status));
          const body = (await response.json()) as { recent?: FeedActivityItem[] };
          return Array.isArray(body.recent) ? body.recent : [];
        },
        onUpdate: (fresh) => setActivity(fresh),
      });
      setActivity(items);
    } catch {
      // Best-effort badge refresh
    }
  }, [viewer?.id]);

  useEffect(() => {
    if (!viewer?.id) return;
    const filterKey = `campusnotehub:feed-seen:${viewer.id}`;
    const storyKey = `campusnotehub:story-seen:${viewer.id}`;
    const storedFilter = readTimestampMap(filterKey);
    if (!storedFilter.all) {
      storedFilter.all = Date.now();
      writeTimestampMap(filterKey, storedFilter);
    }
    setSeenFilterAt(storedFilter);
    setSeenStoryAt(readTimestampMap(storyKey));
    void refreshActivity();
  }, [viewer?.id, refreshActivity]);

  useEffect(() => {
    if (!viewer?.id) return;
    const onLive = (event: Event) => {
      const { latest } = (event as CustomEvent<NotificationsEventDetail>).detail;
      if (latest.some((n) => n.type === 'FRIEND_POST')) {
        setNewPostsCount((n) => n + 1);
        void refreshActivity(true);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityFetchRef.current >= 120_000) {
        void refreshActivity();
      }
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onLive);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(NOTIFICATIONS_EVENT, onLive);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [viewer?.id, refreshActivity]);

  const selectFilter = useCallback(
    (option: UniversityFilter) => {
      const now = Date.now();
      setNewPostsCount(0);
      setFilter(option);
      setSeenFilterAt((prev) => {
        const next = { ...prev, [option]: now };
        if (viewer?.id) writeTimestampMap(`campusnotehub:feed-seen:${viewer.id}`, next);
        return next;
      });
    },
    [viewer?.id],
  );

  const markAuthorSeen = useCallback(
    (authorId: string, ts?: number) => {
      const stamp = Math.max(ts ?? Date.now(), seenStoryAt[authorId] ?? 0);
      setSeenStoryAt((prev) => {
        if ((prev[authorId] ?? 0) >= stamp) return prev;
        const next = { ...prev, [authorId]: stamp };
        if (viewer?.id) writeTimestampMap(`campusnotehub:story-seen:${viewer.id}`, next);
        return next;
      });
    },
    [seenStoryAt, viewer?.id],
  );

  const filterBadgeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!viewer?.id || activity.length === 0) return counts;

    const allSince = seenFilterAt.all ?? 0;
    const friendsSince = seenFilterAt.friends ?? 0;
    const followingSince = seenFilterAt.following ?? 0;

    let allCount = 0;
    let friendsCount = 0;
    let followingCount = 0;

    for (const item of activity) {
      if (filter !== 'all' && item.a !== viewer.id && item.t > allSince) allCount++;
      if (item.f === 1 && item.a !== viewer.id && item.t > friendsSince) friendsCount++;
      if (item.g === 1 && item.a !== viewer.id && item.t > followingSince) followingCount++;
      if (item.u) {
        const uniSince = seenFilterAt[item.u] ?? 0;
        const excludeSelf = filter === item.u && item.a === viewer.id;
        if (!excludeSelf && item.t > uniSince) {
          counts[item.u] = (counts[item.u] ?? 0) + 1;
        }
      }
    }

    if (allCount > 0) counts.all = allCount;
    if (friendsCount > 0) counts.friends = friendsCount;
    if (followingCount > 0) counts.following = followingCount;
    return counts;
  }, [activity, filter, seenFilterAt, viewer?.id]);

  const unseenAuthorIds = useMemo(() => {
    const set = new Set<string>();
    if (!viewer?.id || activity.length === 0) return set;
    const latestByAuthor = new Map<string, number>();
    for (const item of activity) {
      if (item.a === viewer.id) continue;
      const prev = latestByAuthor.get(item.a) ?? 0;
      if (item.t > prev) latestByAuthor.set(item.a, item.t);
    }
    for (const [authorId, maxTs] of latestByAuthor.entries()) {
      if (maxTs > (seenStoryAt[authorId] ?? 0)) set.add(authorId);
    }
    return set;
  }, [activity, seenStoryAt, viewer?.id]);

  const buildFeedUrl = useCallback(
    (selectedFilter: UniversityFilter, cursor?: string | null) => {
      const params = new URLSearchParams({ limit: String(FEED_PAGE_SIZE) });
      if (selectedFilter === 'friends' || selectedFilter === 'following') {
        params.set('filter', selectedFilter);
      } else if (selectedFilter !== 'all') {
        const match = universitiesRef.current.find((u) => u.code === selectedFilter);
        if (match) params.set('universityId', match.id);
      }
      if (cursor) params.set('cursor', cursor);
      return `/api/feed?${params.toString()}`;
    },
    [],
  );

  const hasInitialViewer = Boolean(initialViewer);
  const hasInitialPosts = Boolean(initialPosts);
  useEffect(() => {
    if (initialPosts && initialViewer) {
      seedClientCache(
        'feed:p1:all',
        { posts: initialPosts, nextCursor: initialNextCursor ?? null },
        `user:${initialViewer.id}`,
      );
    }
    if (hasInitialViewer && hasInitialPosts) {
      return;
    }

    const controller = new AbortController();

    async function load() {
      try {
        const [meRes, feedRes] = await Promise.all([
          hasInitialViewer
            ? Promise.resolve(null)
            : fetch('/api/me?lite=1', { signal: controller.signal }),
          hasInitialPosts
            ? Promise.resolve(null)
            : fetch(`/api/feed?limit=${FEED_PAGE_SIZE}`, { signal: controller.signal, cache: 'no-store' }),
        ]);

        if (meRes) {
          if (meRes.status === 401) {
            window.location.replace(
              `/logout?next=${encodeURIComponent('/login?next=/dashboard')}`,
            );
            return;
          }

          if (meRes.ok) {
            const { user } = await meRes.json();
            setViewer({
              id: user.id,
              nickname: user.nickname,
              name: user.fullName,
              initials: user.initials,
              avatarUrl: typeof user.avatarUrl === 'string' && user.avatarUrl ? user.avatarUrl : null,
              university: user.university?.code ?? '—',
              verified: user.isVerified,
              role: user.role,
              accountStatus: user.accountStatus,
              verificationStatus: user.verificationStatus,
              graduationYear: user.graduationYear ?? undefined,
              graduationMonth: user.graduationMonth ?? undefined,
              isMentor: Boolean(user.isMentor),
              mentorConsole: Boolean(user.mentorConsole),
              profileIncomplete: Boolean(user.profileIncomplete),
              hashtagTemplates: Array.isArray(user.hashtagTemplates) ? user.hashtagTemplates : [],
            });
          }
        }

        if (feedRes?.ok) {
          const { posts: rows, nextCursor: cursor } = await feedRes.json();
          setPosts((rows as ApiPost[]).map(toPost));
          setNextCursor(cursor ?? null);
          setHasMore(Boolean(cursor));
        }
      } catch {
        // Aborted on unmount, or the network failed. The empty states below
        // are the correct rendering either way.
      } finally {
        setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [hasInitialViewer, hasInitialPosts, initialPosts, initialViewer, initialNextCursor]);

  // Desktop-only right rail data: never fetched on phones/tablets below xl (1280px).
  const loadedDesktopRailRef = useRef(false);
  useEffect(() => {
    if (!isXlDesktop || loadedDesktopRailRef.current) return;
    loadedDesktopRailRef.current = true;
    let active = true;

    const applyAds = (body: { ads?: FeedAd[] } | null) => {
      if (!active) return;
      const ads = body?.ads ?? [];
      setFeedAd(ads.length > 0 ? ads[Math.floor(Math.random() * ads.length)] : null);
    };

    const applyTrending = (body: { notes?: ApiNote[] } | null) => {
      if (!active) return;
      const notes = body?.notes ?? [];
      setTrending(
        notes.map((n) => ({
          id: n.id,
          title: n.title,
          subject: n.subject,
          university: n.university?.code ?? '—',
          rating: n.ratingAvg,
          downloads: n.downloadCount,
        })),
      );
    };

    fetchWithSwr<{ ads?: FeedAd[] }>({
      key: 'feed:ads:public',
      scope: 'public',
      ttlMs: 3 * 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/feed/ad');
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as { ads?: FeedAd[] };
      },
      onUpdate: applyAds,
    })
      .then(applyAds)
      .catch(() => {});

    fetchWithSwr<{ notes?: ApiNote[] }>({
      key: 'notes:trending:4',
      scope: 'public',
      ttlMs: 3 * 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/notes?sort=trending&limit=4&public=1');
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as { notes?: ApiNote[] };
      },
      onUpdate: applyTrending,
    })
      .then(applyTrending)
      .catch(() => {});

    return () => { active = false; };
  }, [isXlDesktop]);

  /** Re-reads the first batch of 10 posts for the current filter. */
  const refreshFeed = useCallback(
    async (selectedFilter = filter, signal?: AbortSignal) => {
      try {
        const response = await fetch(buildFeedUrl(selectedFilter), { signal, cache: 'no-store' });
        if (!response.ok) return;
        const { posts: rows, nextCursor: cursor } = await response.json();
        if (viewer?.id) {
          seedClientCache(
            `feed:p1:${selectedFilter}`,
            { posts: rows as ApiPost[], nextCursor: cursor ?? null },
            `user:${viewer.id}`,
          );
        }
        setPosts((rows as ApiPost[]).map(toPost));
        setNextCursor(cursor ?? null);
        setHasMore(Boolean(cursor));
      } catch {
        // Offline or aborted.
      }
    },
    [buildFeedUrl, filter, viewer?.id],
  );

  // Instant SWR filter switching: paint cached page-1 immediately and revalidate in background.
  useEffect(() => {
    if (!didMountFilter.current) {
      didMountFilter.current = true;
      return;
    }
    const controller = new AbortController();
    const cached = viewer?.id
      ? peekClientCacheWithMeta<{ posts: ApiPost[]; nextCursor: string | null }>(
          `feed:p1:${filter}`,
          `user:${viewer.id}`,
          10 * 60_000,
        )
      : null;

    if (cached) {
      setPosts(cached.value.posts.map(toPost));
      setNextCursor(cached.value.nextCursor ?? null);
      setHasMore(Boolean(cached.value.nextCursor));
      setFeedSwitching(false);
      // Fresh (< 45s): zero network requests. Older: revalidate quietly in background.
      if (cached.ageMs > 45_000) {
        void refreshFeed(filter, controller.signal);
      }
    } else {
      setFeedSwitching(true);
      setPosts([]);
      setNextCursor(null);
      setHasMore(false);
      void refreshFeed(filter, controller.signal).finally(() => {
        if (!controller.signal.aborted) setFeedSwitching(false);
      });
    }
    return () => controller.abort();
  }, [filter, refreshFeed, viewer?.id]);

  const loadMorePosts = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMoreRef.current || feedSwitching) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const response = await fetch(buildFeedUrl(filter, nextCursor), { cache: 'no-store' });
      if (!response.ok) return;
      const { posts: rows, nextCursor: cursor } = await response.json();
      const mapped = (rows as ApiPost[]).map(toPost);
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...mapped.filter((p) => !seen.has(p.id))];
      });
      setNextCursor(cursor ?? null);
      setHasMore(Boolean(cursor));
    } catch {
      // User can tap Load more or scroll slightly to retry.
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, nextCursor, feedSwitching, buildFeedUrl, filter]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || tab !== 'feed' || focusPostId || !hasMore) return;

    const checkNearBottom = () => {
      if (!sentinelRef.current || loadingMoreRef.current) return;
      const rect = sentinelRef.current.getBoundingClientRect();
      if (rect.top <= window.innerHeight + 500) {
        void loadMorePosts();
      }
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              if (entry.isIntersecting) void loadMorePosts();
            },
            { rootMargin: '400px 0px' },
          )
        : null;
    observer?.observe(node);

    window.addEventListener('scroll', checkNearBottom, { passive: true });
    window.addEventListener('resize', checkNearBottom, { passive: true });
    if (!loadingMore) checkNearBottom();

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', checkNearBottom);
      window.removeEventListener('resize', checkNearBottom);
    };
  }, [tab, focusPostId, hasMore, loadingMore, loadMorePosts]);

  // Mark followed authors' story rings as seen when their posts become visible in the feed.
  useEffect(() => {
    if (tab !== 'feed' || focusPostId || unseenAuthorIds.size === 0 || posts.length === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          const authorId = el.dataset.feedPostAuthor;
          const postTs = Number(el.dataset.feedPostTs || '0');
          if (authorId && unseenAuthorIds.has(authorId)) {
            markAuthorSeen(authorId, postTs > 0 ? postTs : Date.now());
          }
          observer.unobserve(el);
        }
      },
      { threshold: 0.4 },
    );
    const nodes = document.querySelectorAll('[data-feed-post-author]');
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [tab, focusPostId, posts, unseenAuthorIds, markAuthorSeen]);

  // Handle PWA shortcut (?compose=1) and OS Share Target payload cached locally by sw.js.
  const handledLaunchIntentRef = useRef(false);
  useEffect(() => {
    if (handledLaunchIntentRef.current || (!initialCompose && !hasSharedPayload)) return;
    handledLaunchIntentRef.current = true;

    const openComposerIfAllowed = () => {
      if (viewer?.profileIncomplete) return;
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setMobileComposerOpen(true);
      }
    };

    if (!hasSharedPayload) {
      openComposerIfAllowed();
      return;
    }

    if (typeof window === 'undefined' || !('caches' in window)) return;
    void (async () => {
      try {
        const cache = await caches.open('cnh-share-target-v1');
        const payloadRes = await cache.match('/__shared-payload');
        let text = '';
        let image: File | null = null;
        if (payloadRes) {
          const payload = (await payloadRes.json().catch(() => null)) as {
            text?: string;
            hasImage?: boolean;
            fileName?: string;
            fileType?: string;
          } | null;
          text = typeof payload?.text === 'string' ? payload.text : '';
          if (payload?.hasImage) {
            const imgRes = await cache.match('/__shared-image');
            if (imgRes) {
              const blob = await imgRes.blob();
              image = new File([blob], payload.fileName || 'shared.jpg', {
                type: payload.fileType || blob.type || 'image/jpeg',
              });
            }
          }
        }
        await Promise.all([
          cache.delete('/__shared-payload'),
          cache.delete('/__shared-image'),
        ]);
        if (text || image) {
          setSharedDraft({ body: text, image });
        }
        openComposerIfAllowed();
      } finally {
        window.history.replaceState({}, '', '/dashboard');
      }
    })();
  }, [initialCompose, hasSharedPayload, viewer?.profileIncomplete]);

  const handlePullRefresh = useCallback(async () => {
    setNewPostsCount(0);
    await Promise.all([
      refreshFeed(filter),
      refreshActivity(),
      following?.refresh(),
      Promise.resolve(live.refresh()),
    ]);
  }, [refreshFeed, filter, refreshActivity, following, live]);

  /**
   * Leaving the single-post view - by its back button, the Feed tab, or the
   * browser's Back - re-reads the feed. The feed's cards were rendered before
   * the focused one was liked or commented on, and would otherwise show the
   * old counts until a reload.
   */
  const previousFocus = useRef(focusPostId);
  useEffect(() => {
    if (previousFocus.current && !focusPostId) void refreshFeed();
    previousFocus.current = focusPostId;
  }, [focusPostId, refreshFeed]);

  const closeFocus = useCallback(() => {
    router.replace('/dashboard', { scroll: false });
  }, [router]);

  /**
   * The remaining step for a freshly registered MENTOR.
   *
   * Registering as a mentor creates the ACCOUNT; it does not create the mentor
   * PROFILE, and it cannot - the headline, bio, expertise, experience and rate
   * are reviewed by a moderator before the account appears in the directory.
   * Without this prompt a new mentor lands on a feed with no indication that
   * anything is outstanding, and silently never becomes bookable.
   *
   * Asked only for MENTOR accounts, and only until there is something to show
   * for it: `isMentor` covers an approved profile and `application` covers one
   * already awaiting review, so the card disappears as soon as either is true.
   */
  const [mentorTodo, setMentorTodo] = useState(false);

  useEffect(() => {
    if (viewer?.role !== 'MENTOR') return;
    const controller = new AbortController();

    fetch('/api/mentors/apply', { signal: controller.signal, cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((status) => {
        if (status) setMentorTodo(!status.isMentor && !status.application);
      })
      .catch(() => {
        // A failed status read must not invent an onboarding step.
      });

    return () => controller.abort();
  }, [viewer?.role]);

  /**
   * Posts through the real endpoint instead of pushing an object into local
   * state. The previous version only ever added a card to the array in this
   * browser tab: nothing was written, so the post vanished on reload and never
   * existed for anyone else. The row that comes back is the row the database
   * actually stored, including its id and its zeroed counters.
   */
  const handleNewPost = useCallback(
    async (draft: { body: string; tags: string[]; image?: File }) => {
      /**
       * Two steps, in order: upload the image, then create the post.
       *
       *   1. POST /api/media  -> { storageKey, width, height }
       *   2. POST /api/feed   -> the post, referencing that key
       *
       * The upload comes first so a rejected image (too large, wrong type,
       * corrupt) fails BEFORE a post exists - the alternative is a published
       * post that silently lost its picture, which is worse than an error the
       * user can act on. The bytes never go to /api/feed; only the key does.
       */
      const media: { storageKey: string }[] = [];

      if (draft.image) {
        // Shrunk in the browser first (the platform drops bodies over 4.5 MB);
        // rejects with the locale key the composer renders.
        const { storageKey } = await uploadImage<{ storageKey: string }>(
          '/api/media',
          draft.image,
          FEED_UPLOAD_MAX_SIDE,
        );
        media.push({ storageKey });
      }

      const response = await fetch('/api/feed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: draft.body, tags: draft.tags, media }),
      }).catch(() => {
        throw new Error('errors.network');
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        /**
         * Thrown, not swallowed.
         *
         * The previous version returned silently on a non-OK response, so the
         * composer cleared the user's text and showed a card for a post the
         * server had refused - a rate-limited or over-length post looked like
         * a success. The message is the server's locale KEY, which the
         * composer renders in the reader's language.
         */
        throw new Error(payload?.error ?? 'errors.generic');
      }

      if (payload?.post) {
        // The row the database actually stored, through the same serialiser
        // the feed listing uses - so `tags` and `media` are arrays and the
        // author carries a nickname. This is what fixes `row.tags.map` on a
        // freshly created post.
        const created = payload.post as ApiPost;
        if (viewer?.id) invalidateClientCache('feed:p1:all', `user:${viewer.id}`);
        setPosts((prev) => [toPost(created), ...prev]);
        setActivity((prev) => [
          {
            a: viewer?.id ?? created.author.id,
            u: created.author.university?.code ?? (viewer?.university && viewer.university !== '—' ? viewer.university : null),
            t: Date.now(),
          },
          ...prev,
        ]);
        setSharedDraft(null);
        setNewPostsCount(0);
        haptic('success');
        void refreshActivity();
        toast.success(t('feed.posted'));
        return;
      }

      // Answered 2xx with a shape this client does not know. Re-reading the
      // feed is correct rather than inventing a card.
      await refreshFeed();
      setSharedDraft(null);
      setNewPostsCount(0);
      haptic('success');
      void refreshActivity();
      toast.success(t('feed.posted'));
    },
    [refreshFeed, refreshActivity, viewer?.id, viewer?.university, t, toast],
  );

  /**
   * Nothing renders until the viewer is known.
   *
   * Painting a placeholder identity and swapping it once the real one arrives
   * is precisely how a hardcoded `mammad_h` came to look like a real feature.
   * A brief skeleton is honest; a fake name is not.
   */
  if (loading || !viewer) {
    return (
      <div className="flex min-h-dvh w-full max-w-full items-center justify-center overflow-x-clip bg-canvas">
        <div className="w-full max-w-md space-y-3 px-4" aria-busy="true">
          <div className="h-9 w-48 animate-pulse rounded-full bg-surface" />
          <div className="h-32 animate-pulse rounded-2xl bg-surface" />
          <div className="h-32 animate-pulse rounded-2xl bg-surface" />
        </div>
      </div>
    );
  }

  /**
   * Same capability table the server enforces, evaluated on the live /api/me
   * record. A UI hint only:
   * POST /api/notes re-checks `notes:share` on every upload.
   */
  const canUploadNotes = can(
    {
      id: viewer.id,
      role: viewer.role as PermissionViewer['role'],
      accountStatus: viewer.accountStatus as PermissionViewer['accountStatus'],
      verificationStatus: viewer.verificationStatus as PermissionViewer['verificationStatus'],
      profileIncomplete: viewer.profileIncomplete,
    },
    'notes:share',
  );

  return (
    /*
      flex-COL below lg. This was `flex lg:flex-row` with no base direction, so
      on mobile the Sidebar's top bar sat BESIDE <main> as a row item, squeezing
      the feed and pushing it past the right edge. overflow-x-clip (not hidden)
      bounds the page without creating a scroll container, which would break
      the sticky mobile bar and desktop rail.
    */
    <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-clip bg-transparent lg:flex-row">
      <Sidebar
        active={tab}
        hideBottomBar={(tab === 'feed' && bottomBarHidden) || (tab === 'messages' && Boolean(chatPeer))}
        onSelect={(next) => {
          setTab(next);
          // Any tab choice, Feed included, means "not this one post any more".
          if (focusPostId) closeFocus();
        }}
        user={viewer}
      />

      {/* Bottom padding below lg clears the Sidebar's fixed tab bar (h-16 + safe area). */}
      <main
        id="main"
        className={`w-full min-w-0 max-w-full flex-1 lg:pb-0 ${
          tab === 'messages' && Boolean(chatPeer)
            ? 'pb-0'
            : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))]'
        }`}
      >
        {/* Slim desktop top header with notification bell + unread badge */}
        <header className="sticky top-0 z-30 hidden h-16 items-center justify-end gap-2 border-b border-edge bg-canvas/85 px-6 pt-2 backdrop-blur-xl lg:flex lg:px-10">
          <button
            type="button"
            onClick={() => {
              setTab('notifications');
              if (focusPostId) closeFocus();
            }}
            aria-current={tab === 'notifications' ? 'page' : undefined}
            aria-label={
              pendingNotifications > 0
                ? t('notifications.unreadCount', { count: pendingNotifications })
                : t('nav.notifications')
            }
            title={t('nav.notifications')}
            className={`btn-ghost relative h-9 w-9 p-0 ${
              tab === 'notifications' ? 'bg-mark text-mark-fg' : ''
            }`}
          >
            <Bell className="h-[1.125rem] w-[1.125rem]" strokeWidth={tab === 'notifications' ? 2.25 : 1.75} aria-hidden="true" />
            {pendingNotifications > 0 && (
              <span
                className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] font-semibold leading-4 text-accent-fg ring-2 ring-canvas"
                aria-hidden="true"
              >
                {pendingNotifications > 99 ? '99+' : pendingNotifications}
              </span>
            )}
          </button>
        </header>

        <div
          className={
            tab === 'messages'
              ? 'flex w-full max-w-none gap-0 px-0 py-0'
              : 'mx-auto flex w-full max-w-6xl gap-10 px-0 py-4 md:px-6 md:py-8 lg:px-10 lg:py-8'
          }
        >
          <div className="min-w-0 flex-1">
            {mentorTodo && (
              <div className="mb-6 px-4 md:px-0">
                <div className="card bg-accent-soft p-5">
                  <h2 className="text-md font-semibold text-fg">
                    {t('dashboard.mentorPrompt.title')}
                  </h2>
                  <p className="mt-1 max-w-prose text-sm leading-relaxed text-fg-muted">
                    {t('dashboard.mentorPrompt.body')}
                  </p>
                  <Link href="/mentors/apply" className="btn-primary mt-4">
                    {t('dashboard.mentorPrompt.cta')}
                  </Link>
                </div>
              </div>
            )}

            {viewer.profileIncomplete && (
              <div className="mb-6 px-4 md:px-0">
                <div className="card bg-warn-soft p-5">
                  <h2 className="text-md font-semibold text-fg">{t('onboarding.banner.title')}</h2>
                  <p className="mt-1 max-w-prose text-sm leading-relaxed text-fg-muted">
                    {t('onboarding.banner.body', { handle: viewer.nickname })}
                  </p>
                  <Link href="/onboarding" className="btn-primary mt-4">
                    {t('onboarding.banner.cta')}
                  </Link>
                </div>
              </div>
            )}

            {!(tab === 'messages' && chatPeer) && (
              <div className="relative px-4 md:px-0">
                <DashboardAnnouncement />
              </div>
            )}

            {tab === 'feed' && focusPostId ? (
              <div className="px-0">
                <FocusedPost
                  key={`${focusPostId}:${focusCommentId ?? ''}`}
                  postId={focusPostId}
                  focusCommentId={focusCommentId}
                  viewerId={viewer.id}
                  readOnly={viewer.profileIncomplete}
                  onClose={closeFocus}
                  onOpenProfile={openProfile}
                  onDeleted={(id) => {
                    setPosts((prev) => prev.filter((p) => p.id !== id));
                    closeFocus();
                  }}
                />
              </div>
            ) : tab === 'feed' ? (
              <PullToRefresh
                enabled={tab === 'feed' && !focusPostId && !mobileComposerOpen && !profileModalNickname}
                onRefresh={handlePullRefresh}
              >
                <div className="space-y-4 md:space-y-5">
                  <div className="px-4 md:px-0">
                    <FollowingStoriesBar
                      onSelectUser={openProfile}
                      onFindPeople={() => setTab('search')}
                      unseenAuthorIds={unseenAuthorIds}
                      onMarkAuthorSeen={(authorId) => markAuthorSeen(authorId)}
                      initialUsers={initialFollowing?.users ?? null}
                    />
                  </div>

                  {/* View-only until the profile is finished - desktop inline composer;
                      on mobile (< 768px) replaced by the bottom-right yellow '+' FAB. */}
                  {!viewer.profileIncomplete && (
                    <div className="hidden md:block">
                      <Composer
                        author={viewer}
                        initialTemplates={viewer.hashtagTemplates}
                        initialBody={sharedDraft?.body ?? ''}
                        initialImage={sharedDraft?.image ?? null}
                        onPost={handleNewPost}
                      />
                    </div>
                  )}

                  {/* Filter pills. Horizontally scrollable with headroom for top badges. */}
                  <div className="space-y-2">
                    <div
                      className="flex items-center gap-2 overflow-x-auto px-4 pb-1.5 pt-2.5 md:-mx-1 md:px-1"
                      role="group"
                      aria-label={t('notes.filters.university')}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setUniSearchOpen((v) => !v);
                          setUniSearchQuery('');
                        }}
                        aria-label={t('search.selectUniversity')}
                        aria-expanded={uniSearchOpen}
                        className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
                          uniSearchOpen
                            ? 'is-marked border-transparent'
                            : 'border-edge bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg'
                        }`}
                      >
                        <Search className="h-4 w-4" aria-hidden="true" />
                      </button>
                      {['all', 'friends', 'following', ...universities.map((u) => u.code)].map((option) => {
                        const active = option === filter;
                        const badgeCount = !active ? (filterBadgeCounts[option] ?? 0) : 0;
                        const label =
                          option === 'all'
                            ? t('feed.filters.all')
                            : option === 'friends'
                              ? t('feed.filters.onlyFriends')
                              : option === 'following'
                                ? t('feed.filters.onlyFollowings')
                                : option === 'EXCHANGE'
                                  ? 'International'
                                  : option;
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => selectFilter(option)}
                            aria-pressed={active}
                            className={`relative shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors duration-150 ${
                              active
                                ? 'is-marked'
                                : 'border border-edge bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg'
                            }`}
                          >
                            <span>{label}</span>
                            {badgeCount > 0 && (
                              <span
                                className="pointer-events-none absolute -right-1 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-canvas"
                                aria-hidden="true"
                              >
                                {badgeCount > 99 ? '99+' : badgeCount}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {uniSearchOpen && (
                      <div className="px-4 md:px-0">
                        <div className="card p-2.5 shadow-sm">
                          <div className="relative flex items-center">
                            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-fg-subtle" aria-hidden="true" />
                            <input
                              type="text"
                              autoFocus
                              value={uniSearchQuery}
                              onChange={(e) => setUniSearchQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setUniSearchOpen(false);
                                  setUniSearchQuery('');
                                }
                              }}
                              placeholder={t('search.selectUniversity')}
                              className="input h-9 w-full pl-9 pr-8 text-sm"
                            />
                            {uniSearchQuery && (
                              <button
                                type="button"
                                onClick={() => setUniSearchQuery('')}
                                aria-label={t('common.close')}
                                className="absolute right-2 rounded-full p-1 text-fg-subtle hover:text-fg"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          <div className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                            {universities
                              .filter((u) => {
                                const q = uniSearchQuery.trim().toLowerCase();
                                if (!q) return true;
                                const code = u.code === 'EXCHANGE' ? 'international' : u.code.toLowerCase();
                                return (
                                  code.includes(q) ||
                                  u.code.toLowerCase().includes(q) ||
                                  (u.nameAz ?? '').toLowerCase().includes(q) ||
                                  (u.nameEn ?? '').toLowerCase().includes(q) ||
                                  (u.nameRu ?? '').toLowerCase().includes(q)
                                );
                              })
                              .map((u) => {
                                const displayCode = u.code === 'EXCHANGE' ? 'International' : u.code;
                                const displayName = u.nameEn || u.nameAz || '';
                                const active = filter === u.code;
                                return (
                                  <button
                                    key={u.id}
                                    type="button"
                                    onClick={() => {
                                      selectFilter(u.code);
                                      setUniSearchOpen(false);
                                      setUniSearchQuery('');
                                    }}
                                    className={`rounded-full px-3 py-1 text-xs transition ${
                                      active
                                        ? 'is-marked'
                                        : 'border border-edge bg-surface-muted text-fg hover:bg-surface-inset'
                                    }`}
                                  >
                                    <span className="font-semibold">{displayCode}</span>
                                    {displayName && displayCode !== displayName && (
                                      <span className="ml-1 opacity-75">· {displayName}</span>
                                    )}
                                  </button>
                                );
                              })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {feedSwitching ? (
                    <div className="space-y-4 px-4 md:px-0" aria-busy="true">
                      <div className="card h-36 animate-pulse" />
                      <div className="card h-36 animate-pulse" />
                    </div>
                  ) : posts.length === 0 ? (
                    <div className="px-4 md:px-0">
                      <p className="card px-6 py-14 text-center text-md text-fg-muted">{t('feed.empty')}</p>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2 px-0 md:space-y-5">
                        {posts.map((post, index) => (
                          <div
                            key={post.id}
                            data-feed-post-author={post.authorId}
                            data-feed-post-ts={new Date(post.createdAt).getTime()}
                          >
                            <PostCard
                              post={post}
                              viewerId={viewer.id}
                              readOnly={viewer.profileIncomplete}
                              priority={index === 0}
                              onOpenProfile={openProfile}
                              onDeleted={(id) => {
                                if (viewer?.id) invalidateClientCache('feed:p1:all', `user:${viewer.id}`);
                                setPosts((prev) => prev.filter((p) => p.id !== id));
                              }}
                            />
                          </div>
                        ))}
                      </div>

                      {hasMore && (
                        <div ref={sentinelRef} className="px-4 py-2 md:px-0">
                          {loadingMore ? (
                            <div className="space-y-4" aria-busy="true">
                              <div className="card h-32 animate-pulse" />
                              <div className="card h-32 animate-pulse" />
                            </div>
                          ) : (
                            <div className="flex justify-center pt-1">
                              <button
                                type="button"
                                onClick={() => void loadMorePosts()}
                                className="btn-secondary px-5 py-2 text-sm"
                              >
                                {t('common.loadMore')}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </PullToRefresh>
            ) : tab === 'search' ? (
              <div className="px-4 md:px-0">
                <UserSearch
                  onMessage={(peer) => { setChatPeer(peer); setTab('messages'); }}
                  onOpenProfile={openProfile}
                  viewerUniversityCode={viewer.university}
                />
              </div>
            ) : tab === 'notes' ? (
              // These tabs rendered ModulePlaceholder - a static title card - so
              // the note list, its create button and the mentor directory never
              // appeared on the dashboard. The real modules are used instead.
              <div className="px-4 md:px-0">
                <NotesList embedded canUpload={canUploadNotes} />
              </div>
            ) : tab === 'saved' ? (
              <div className="space-y-4 px-4 md:px-0">
                <SavedPosts viewerId={viewer.id} readOnly={viewer.profileIncomplete} />
                <NotesList embedded source="saved" />
              </div>
            ) : tab === 'messages' ? (
              <div className="w-full">
                <MessagesPanel openPeer={chatPeer} onOpenPeer={setChatPeer} viewerId={viewer.id} tall />
              </div>
            ) : tab === 'notifications' ? (
              <div className="w-full px-0">
                <NotificationsView embedded viewerId={viewer.id} />
              </div>
            ) : tab === 'profile' ? (
              <div className="px-0">
                <ProfileView
                  embedded
                  viewerId={viewer.id}
                  onOpenProfile={openProfile}
                  onOpenSaved={() => setTab('saved')}
                />
              </div>
            ) : (
              <div className="px-4 md:px-0">
                <MentorsList embedded />
              </div>
            )}
          </div>

          {/* Right rail. Only mounted on xl desktop so mobile never fetches desktop-only widgets. */}
          {tab !== 'messages' && isXlDesktop && (
            <aside className="hidden w-80 shrink-0 space-y-5 xl:block">
              <MessagesPanel openPeer={chatPeer} onOpenPeer={setChatPeer} viewerId={viewer.id} />
              {viewer.graduationYear && viewer.graduationMonth && (
                <GraduationCountdown year={viewer.graduationYear} month={viewer.graduationMonth} />
              )}
              {feedAd && <FeedAdCard ad={feedAd} />}
              <TrendingNotes notes={trending} />
            </aside>
          )}
        </div>
      </main>
      {tab === 'feed' && !focusPostId && newPostsCount > 0 && (
        <button
          type="button"
          onClick={() => {
            haptic('light');
            setNewPostsCount(0);
            window.scrollTo({ top: 0, behavior: 'smooth' });
            void refreshFeed(filter);
          }}
          className="fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+4.25rem)] z-40 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-accent-fg shadow-lg transition hover:bg-accent-hover active:scale-95"
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          {t('feed.newPostsAvailable')}
        </button>
      )}

      {tab === 'feed' && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={t('feed.scrollToTop')}
          title={t('feed.scrollToTop')}
          aria-hidden={!showScrollTop}
          tabIndex={showScrollTop ? 0 : -1}
          className={`fixed left-5 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-fg text-canvas shadow-overlay transition-all duration-200 hover:bg-fg/90 md:bottom-6 md:left-1/2 md:-translate-x-1/2 ${
            bottomBarHidden
              ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+16px)]'
              : 'bottom-[calc(env(safe-area-inset-bottom,0px)+76px)]'
          } ${
            showScrollTop ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'
          }`}
        >
          <ArrowUp className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      {tab === 'feed' && !focusPostId && !viewer.profileIncomplete && (
        <button
          type="button"
          onClick={() => setMobileComposerOpen(true)}
          aria-label={t('feed.newPost')}
          title={t('feed.newPost')}
          className={`fixed right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#FACC15] text-white shadow-lg transition-all duration-200 hover:bg-[#F59E0B] active:scale-95 md:hidden ${
            bottomBarHidden
              ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+16px)]'
              : 'bottom-[calc(env(safe-area-inset-bottom,0px)+76px)]'
          }`}
        >
          <Plus className="h-6 w-6 text-white" strokeWidth={2.5} aria-hidden="true" />
        </button>
      )}

      {mobileComposerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('feed.newPost')}
          className="fixed inset-0 z-[80] flex w-full flex-col overflow-x-hidden bg-canvas md:hidden"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-edge px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <h2 className="text-base font-semibold text-fg">{t('feed.newPost')}</h2>
            <button
              type="button"
              onClick={() => setMobileComposerOpen(false)}
              aria-label={t('common.close')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FACC15] text-white shadow-sm transition hover:bg-[#F59E0B] active:scale-95"
            >
              <X className="h-6 w-6" strokeWidth={2.5} aria-hidden="true" />
            </button>
          </div>
          <div className="w-full flex-1 overflow-y-auto p-4">
            <Composer
              author={viewer}
              initialTemplates={viewer.hashtagTemplates}
              initialBody={sharedDraft?.body ?? ''}
              initialImage={sharedDraft?.image ?? null}
              autoFocus
              className="w-full"
              onPost={async (draft) => {
                await handleNewPost(draft);
                setMobileComposerOpen(false);
              }}
            />
          </div>
        </div>
      )}
      <ProfileModal
        nickname={profileModalNickname}
        viewerId={viewer.id}
        signedIn
        viewOnly={viewer.profileIncomplete}
        onClose={() => setProfileModalNickname(null)}
        onOpenProfile={(nextNickname) => setProfileModalNickname(nextNickname)}
        onMessage={(peer) => {
          setChatPeer(peer);
          setTab('messages');
        }}
      />
    </div>
  );
}
