'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useT } from '@/lib/i18n/LocaleProvider';
import { ArrowUp, Bell, Plus, X } from 'lucide-react';
import { useLiveNotifications } from '@/components/notifications/LiveNotifications';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useToast } from '@/components/ui/Feedback';
import { fetchWithSwr } from '@/lib/cache/client-swr';
import { Sidebar, type DashboardTab } from './Sidebar';
import { Composer } from './Composer';
import { PostCard, type Post } from './PostCard';
import { FocusedPost } from './FocusedPost';
import { FollowingStoriesBar } from './FollowingStoriesBar';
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

type Viewer = {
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

type ApiNote = {
  id: string;
  title: string;
  subject: string;
  ratingAvg: number;
  downloadCount: number;
  university: { code: string } | null;
};

const FEED_PAGE_SIZE = 10;

export function DashboardShell({
  initialTab = 'feed',
  focusPostId = null,
  initialPeer = null,
}: {
  initialTab?: DashboardTab;
  /** From `?post=`: show this one post instead of the feed. See FocusedPost. */
  focusPostId?: string | null;
  /** From `?peer=`: open direct chat with this user immediately. */
  initialPeer?: ChatPeer | null;
}) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const live = useLiveNotifications();
  const pendingNotifications = live.unread + live.followRequests;
  const [tab, setTab] = useState<DashboardTab>(initialTab);
  const [filter, setFilter] = useState<UniversityFilter>('all');
  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [feedSwitching, setFeedSwitching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [trending, setTrending] = useState<TrendingNote[]>([]);
  const [feedAd, setFeedAd] = useState<FeedAd | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [loading, setLoading] = useState(true);
  const [universities, setUniversities] = useState<{ id: string; code: string }[]>([]);
  const [universityCounts, setUniversityCounts] = useState<Record<string, number>>({});
  const [mobileComposerOpen, setMobileComposerOpen] = useState(false);
  const [profileModalNickname, setProfileModalNickname] = useState<string | null>(null);
  /** The conversation open in the messages panel; the search's "Message" button sets it. */
  const [chatPeer, setChatPeer] = useState<ChatPeer | null>(initialPeer);
  const [showScrollTop, setShowScrollTop] = useState(false);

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

  useEffect(() => {
    const update = () => setShowScrollTop(window.scrollY > 300);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  /**
   * Filter chips + university counts come from the database on every load.
   */
  useEffect(() => {
    let active = true;
    fetchWithSwr<{ universities: { id: string; code: string }[] }>({
      key: 'universities:active',
      scope: 'public',
      ttlMs: 10 * 60_000,
      swrMs: 30 * 60_000,
      fetcher: async () => {
        const response = await fetch('/api/universities');
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as { universities: { id: string; code: string }[] };
      },
      onUpdate: (data) => {
        if (active) setUniversities(data.universities.map((u) => ({ id: u.id, code: u.code })));
      },
    })
      .then((data) => {
        if (active) setUniversities(data.universities.map((u) => ({ id: u.id, code: u.code })));
      })
      .catch(() => {});

    fetchWithSwr<{ allUniversityCounts?: Record<string, number> }>({
      key: 'dashboard:rankings',
      scope: 'public',
      ttlMs: 5 * 60_000,
      swrMs: 15 * 60_000,
      fetcher: async () => {
        const response = await fetch('/api/dashboard/rankings', { cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as { allUniversityCounts?: Record<string, number> };
      },
      onUpdate: (data) => {
        if (active && data?.allUniversityCounts) setUniversityCounts(data.allUniversityCounts);
      },
    })
      .then((data) => {
        if (active && data?.allUniversityCounts) setUniversityCounts(data.allUniversityCounts);
      })
      .catch(() => {});

    return () => { active = false; };
  }, []);

  const buildFeedUrl = useCallback(
    (selectedFilter: UniversityFilter, cursor?: string | null) => {
      const params = new URLSearchParams({ limit: String(FEED_PAGE_SIZE) });
      if (selectedFilter === 'friends' || selectedFilter === 'following') {
        params.set('filter', selectedFilter);
      } else if (selectedFilter !== 'all') {
        const match = universities.find((u) => u.code === selectedFilter);
        if (match) params.set('universityId', match.id);
      }
      if (cursor) params.set('cursor', cursor);
      return `/api/feed?${params.toString()}`;
    },
    [universities],
  );

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      // Started alongside the rest but kept out of the Promise.all below: a
      // sidebar ad must never be able to take the feed down with it.
      fetch('/api/feed/ad', { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { ads?: FeedAd[] } | null) => {
          const ads = body?.ads ?? [];
          // One of the promoted mentors per visit, so each of them gets seen.
          setFeedAd(ads.length > 0 ? ads[Math.floor(Math.random() * ads.length)] : null);
        })
        .catch(() => {});

      try {
        const [meRes, feedRes, notesRes] = await Promise.all([
          fetch('/api/me', { signal: controller.signal }),
          fetch(`/api/feed?limit=${FEED_PAGE_SIZE}`, { signal: controller.signal }),
          fetch('/api/notes?sort=trending&limit=4', { signal: controller.signal }),
        ]);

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

        if (feedRes.ok) {
          const { posts: rows, nextCursor: cursor } = await feedRes.json();
          setPosts((rows as ApiPost[]).map(toPost));
          setNextCursor(cursor ?? null);
          setHasMore(Boolean(cursor));
        }

        if (notesRes.ok) {
          const { notes } = await notesRes.json();
          setTrending(
            notes.map((n: ApiNote) => ({
              id: n.id,
              title: n.title,
              subject: n.subject,
              university: n.university?.code ?? '—',
              rating: n.ratingAvg,
              downloads: n.downloadCount,
            })),
          );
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
  }, []);

  /** Re-reads the first batch of 10 posts for the current filter. */
  const refreshFeed = useCallback(
    async (selectedFilter = filter, signal?: AbortSignal) => {
      try {
        const response = await fetch(buildFeedUrl(selectedFilter), { signal });
        if (!response.ok) return;
        const { posts: rows, nextCursor: cursor } = await response.json();
        setPosts((rows as ApiPost[]).map(toPost));
        setNextCursor(cursor ?? null);
        setHasMore(Boolean(cursor));
      } catch {
        // Offline or aborted.
      }
    },
    [buildFeedUrl, filter],
  );

  // Re-fetch batch 1 (limit 10) whenever the university filter pill changes.
  useEffect(() => {
    if (!didMountFilter.current) {
      didMountFilter.current = true;
      return;
    }
    const controller = new AbortController();
    setFeedSwitching(true);
    setPosts([]);
    setNextCursor(null);
    setHasMore(false);
    void refreshFeed(filter, controller.signal).finally(() => {
      if (!controller.signal.aborted) setFeedSwitching(false);
    });
    return () => controller.abort();
  }, [filter, refreshFeed]);

  const loadMorePosts = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore || feedSwitching) return;
    setLoadingMore(true);
    try {
      const response = await fetch(buildFeedUrl(filter, nextCursor));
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
      // Network hiccup: user can scroll slightly to retry.
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, nextCursor, loadingMore, feedSwitching, buildFeedUrl, filter]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || tab !== 'feed' || focusPostId || !hasMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void loadMorePosts();
      },
      { rootMargin: '300px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [tab, focusPostId, hasMore, loadMorePosts]);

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
        setPosts((prev) => [toPost(payload.post as ApiPost), ...prev]);
        toast.success(t('feed.posted'));
        return;
      }

      // Answered 2xx with a shape this client does not know. Re-reading the
      // feed is correct rather than inventing a card.
      await refreshFeed();
      toast.success(t('feed.posted'));
    },
    [refreshFeed, t, toast],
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
    <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-clip bg-canvas lg:flex-row">
      <Sidebar
        active={tab}
        onSelect={(next) => {
          setTab(next);
          // Any tab choice, Feed included, means "not this one post any more".
          if (focusPostId) closeFocus();
        }}
        user={viewer}
      />

      {/* Bottom padding below lg clears the Sidebar's fixed tab bar (h-16 + safe area). */}
      <main id="main" className="w-full min-w-0 max-w-full flex-1 pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-0">
        {/* Slim desktop top header with visible notification bell + unread badge and profile shortcut */}
        <header className="sticky top-0 z-30 hidden h-14 items-center justify-end gap-2 border-b border-edge bg-canvas/85 px-6 backdrop-blur-xl lg:flex lg:px-10">
          <Link
            href="/notifications"
            aria-label={
              pendingNotifications > 0
                ? t('notifications.unreadCount', { count: pendingNotifications })
                : t('nav.notifications')
            }
            title={t('nav.notifications')}
            className="btn-ghost relative h-9 w-9 p-0"
          >
            <Bell className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
            {pendingNotifications > 0 && (
              <span
                className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] font-semibold leading-4 text-accent-fg ring-2 ring-canvas"
                aria-hidden="true"
              >
                {pendingNotifications > 99 ? '99+' : pendingNotifications}
              </span>
            )}
          </Link>
          <Link
            href="/profile"
            aria-label={t('nav.profile')}
            title={`@${viewer.nickname}`}
            className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2.5 transition-colors hover:bg-surface-muted"
          >
            <UserAvatar
              nickname={viewer.nickname}
              src={viewer.avatarUrl}
              verified={viewer.verified}
              size="sm"
              verifiedLabel={t('profile.verified')}
            />
            <span className="text-xs font-medium text-fg">@{viewer.nickname}</span>
          </Link>
        </header>

        <div className="mx-auto flex w-full max-w-6xl gap-10 px-0 py-4 md:px-6 md:py-8 lg:px-10 lg:py-8">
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

            <div className="relative px-4 md:px-0">
              <DashboardAnnouncement />
            </div>

            {tab === 'feed' && focusPostId ? (
              <div className="px-4 md:px-0">
                <FocusedPost
                  key={focusPostId}
                  postId={focusPostId}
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
              <div className="space-y-4 md:space-y-5">
                <div className="px-4 md:px-0">
                  <FollowingStoriesBar onSelectUser={openProfile} onFindPeople={() => setTab('search')} />
                </div>

                {/* View-only until the profile is finished - desktop inline composer;
                    on mobile (< 768px) replaced by the bottom-right yellow '+' FAB. */}
                {!viewer.profileIncomplete && (
                  <div className="hidden md:block">
                    <Composer author={viewer} initialTemplates={viewer.hashtagTemplates} onPost={handleNewPost} />
                  </div>
                )}

                {/* Filter pills. Horizontally scrollable rather than wrapping. */}
                <div
                  className="flex gap-1.5 overflow-x-auto px-4 pb-1 md:-mx-1 md:px-1"
                  role="group"
                  aria-label={t('notes.filters.university')}
                >
                  {['all', 'friends', 'following', ...universities.map((u) => u.code)].map((option) => {
                    const active = option === filter;
                    const isSpecial = option === 'all' || option === 'friends' || option === 'following';
                    const count = !isSpecial ? universityCounts[option] : undefined;
                    const label =
                      option === 'all'
                        ? t('feed.filters.all')
                        : option === 'friends'
                          ? t('feed.filters.onlyFriends')
                          : option === 'following'
                            ? t('feed.filters.onlyFollowings')
                            : option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setFilter(option)}
                        aria-pressed={active}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors duration-150 ${
                          active
                            ? 'is-marked'
                            : 'border border-edge bg-surface text-fg-muted hover:bg-surface-muted hover:text-fg'
                        }`}
                      >
                        {isSpecial ? (
                          label
                        ) : (
                          <>
                            <span>{option}</span>
                            {typeof count === 'number' && (
                              <span className="ml-1 opacity-75 md:hidden">({count})</span>
                            )}
                          </>
                        )}
                      </button>
                    );
                  })}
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
                    <div className="divide-y divide-edge md:divide-y-0 md:space-y-5">
                      {posts.map((post) => (
                        <PostCard
                          key={post.id}
                          post={post}
                          viewerId={viewer.id}
                          readOnly={viewer.profileIncomplete}
                          onOpenProfile={openProfile}
                          onDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
                        />
                      ))}
                    </div>

                    {hasMore && (
                      <div ref={sentinelRef} className="px-4 py-2 md:px-0">
                        {loadingMore && (
                          <div className="space-y-4" aria-busy="true">
                            <div className="card h-32 animate-pulse" />
                            <div className="card h-32 animate-pulse" />
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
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
              <div className="space-y-4 px-4 md:px-0">
                <MessagesPanel openPeer={chatPeer} onOpenPeer={setChatPeer} tall />
              </div>
            ) : (
              <div className="px-4 md:px-0">
                <MentorsList embedded />
              </div>
            )}
          </div>

          {/* Right rail. Hidden below xl rather than stacked underneath: on a
              tablet these widgets would sit 4+ screens below the composer,
              where nobody scrolls to. Search and full-screen Messages have
              dedicated navigation tabs; the quick DM remains available here. */}
          <aside className="hidden w-80 shrink-0 space-y-5 xl:block">
            {/* Keep Quick DM in the rail except while its full-screen tab is open. */}
            {tab !== 'messages' && (
              <MessagesPanel openPeer={chatPeer} onOpenPeer={setChatPeer} />
            )}
            {viewer.graduationYear && viewer.graduationMonth && (
              <GraduationCountdown year={viewer.graduationYear} month={viewer.graduationMonth} />
            )}
            {feedAd && <FeedAdCard ad={feedAd} />}
            <TrendingNotes notes={trending} />
          </aside>
        </div>
      </main>
      {tab === 'feed' && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={t('feed.scrollToTop')}
          title={t('feed.scrollToTop')}
          aria-hidden={!showScrollTop}
          tabIndex={showScrollTop ? 0 : -1}
          className={`fixed bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] left-5 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-fg text-canvas shadow-overlay transition-all duration-200 hover:bg-fg/90 md:bottom-6 md:left-1/2 md:-translate-x-1/2 ${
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
          className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#FACC15] text-white shadow-lg transition hover:bg-[#F59E0B] active:scale-95 md:hidden"
        >
          <Plus className="h-6 w-6 text-white" strokeWidth={2.5} aria-hidden="true" />
        </button>
      )}

      {mobileComposerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('feed.newPost')}
          className="fixed inset-0 z-[80] flex w-full flex-col bg-canvas md:hidden"
        >
          <div className="flex items-center justify-between border-b border-edge px-4 py-3">
            <h2 className="text-base font-semibold text-fg">{t('feed.newPost')}</h2>
            <button
              type="button"
              onClick={() => setMobileComposerOpen(false)}
              aria-label={t('common.close')}
              className="rounded-full p-1.5 text-fg-subtle hover:bg-surface-muted hover:text-fg"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="w-full flex-1 overflow-y-auto p-4">
            <Composer
              author={viewer}
              initialTemplates={viewer.hashtagTemplates}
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
