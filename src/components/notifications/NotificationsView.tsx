'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  Check,
  CheckCheck,
  Clock,
  Loader2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { BackLink } from '@/components/ui/BackLink';
import { UserAvatar } from '@/components/ui/UserAvatar';
import type { SerializedNotification } from '@/lib/notifications/serialize';
import {
  NOTIFICATIONS_EVENT,
  NOTIFICATIONS_READ_EVENT,
  useLiveNotifications,
  type NotificationsEventDetail,
} from './LiveNotifications';
import { NotificationRow, type PendingBookingRequest } from './NotificationRow';
import { clearAppBadge } from '@/lib/push/client';
import {
  fetchWithSwr,
  invalidateClientCache,
  peekClientCache,
  peekClientCacheWithMeta,
  seedClientCache,
} from '@/lib/cache/client-swr';
import { realtimeClient } from '@/lib/realtime/client';

type CachedNotificationsAll = {
  newItems: SerializedNotification[];
  seenItems: SerializedNotification[];
  seenCursor: string | null;
  unread: number;
};

/**
 * The notifications screen.
 *
 * ---------------------------------------------------------------------------
 * REAL EVENTS ONLY
 * ---------------------------------------------------------------------------
 * Every row comes from the `notifications` table, written by the code paths
 * that actually run: a comment on your post, a like, a verification decision,
 * a role change, an admin action against your account. There is deliberately
 * no seeded sample content and no fallback list when the fetch returns
 * nothing - an empty inbox is the truth about a new account, and quietly
 * substituting fiction is how a screen that was never wired up comes to look
 * finished. This replaces a StubPage that said as much honestly.
 *
 * ---------------------------------------------------------------------------
 * ROWS ARE KEYS, RENDERED HERE
 * ---------------------------------------------------------------------------
 * A row stores `titleKey`, `bodyKey` and `params` rather than a sentence -
 * the existing convention from src/lib/notifications/dispatch.ts. On a
 * trilingual product that is what lets someone switch language and have their
 * whole history switch with it, instead of ending up with a permanently
 * mixed-language list. The translation happens at THIS point, on read.
 */

export function NotificationsView({
  embedded = false,
  viewerId,
}: {
  embedded?: boolean;
  viewerId?: string;
} = {}) {
  const t = useT();
  const toast = useToast();
  const cacheScope: `user:${string}` = viewerId ? `user:${viewerId}` : 'user:self';
  const [newItems, setNewItems] = useState<SerializedNotification[]>(() => {
    const cached = peekClientCache<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000);
    return cached?.newItems ?? [];
  });
  const [seenItems, setSeenItems] = useState<SerializedNotification[]>(() => {
    const cached = peekClientCache<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000);
    return cached?.seenItems ?? [];
  });
  const [seenCursor, setSeenCursor] = useState<string | null>(() => {
    const cached = peekClientCache<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000);
    return cached?.seenCursor ?? null;
  });
  const [loadingMoreSeen, setLoadingMoreSeen] = useState(false);
  const [unread, setUnread] = useState(() => {
    const cached = peekClientCache<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000);
    return cached?.unread ?? 0;
  });
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(() => {
    const cached = peekClientCache<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000);
    return !cached;
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Per-item "new" styling persists for this session until the user leaves. */
  const [sessionNewIds, setSessionNewIds] = useState<Set<string>>(() => new Set());
  const autoMarkedRef = useRef(false);
  const newItemsRef = useRef<SerializedNotification[]>([]);
  const seenItemsRef = useRef<SerializedNotification[]>([]);
  newItemsRef.current = newItems;
  seenItemsRef.current = seenItems;
  const live = useLiveNotifications();
  /**
   * Session requests the viewer can still answer, by booking id. A
   * BOOKING_REQUESTED row whose booking is in here carries Accept / Decline;
   * one that is not (answered, expired) reads as an ordinary notification.
   * Fetched only when such a row is on screen, so nobody else pays for it.
   */
  const [pending, setPending] = useState<Map<string, PendingBookingRequest>>(new Map());
  const [calendarConnected, setCalendarConnected] = useState(false);
  const hasRequestRows =
    newItems.some((row) => row.type === 'BOOKING_REQUESTED') ||
    seenItems.some((row) => row.type === 'BOOKING_REQUESTED');

  const loadPending = useCallback(async () => {
    try {
      const response = await fetch('/api/mentors/me/requests', { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as { requests?: PendingBookingRequest[]; calendarConnected?: boolean };
      setPending(new Map((data.requests ?? []).map((request) => [request.id, request])));
      setCalendarConnected(data.calendarConnected === true);
    } catch {
      // The rows still render; only the buttons are missing until the next load.
    }
  }, []);

  useEffect(() => {
    if (hasRequestRows) void loadPending();
  }, [hasRequestRows, loadPending]);

  const load = useCallback(
    async (signal?: AbortSignal, force = false) => {
      const cachedAll =
        filter === 'all'
          ? peekClientCacheWithMeta<CachedNotificationsAll>('notifications:all', cacheScope, 60 * 60_000)
          : null;
      // Skip network fetch when cache is very fresh (< 45s) and live badge shows no new unread items.
      if (filter === 'all' && !force && cachedAll && cachedAll.ageMs <= 45_000 && live.unread === 0) {
        setLoading(false);
        return;
      }
      if (!cachedAll) setLoading(true);
      setError(null);
      if (filter !== 'all') setSeenCursor(null);
      setLoadingMoreSeen(false);
      try {
        const url =
          filter === 'all'
            ? '/api/notifications?filter=all&seenLimit=10'
            : '/api/notifications?filter=unread';
        const response = await fetch(url, { signal, cache: 'no-store' });
        if (!response.ok) {
          setError('errors.generic');
          return;
        }
        const data = (await response.json()) as {
          notifications?: SerializedNotification[];
          unread?: SerializedNotification[];
          seen?: SerializedNotification[];
          unreadCount?: number;
          seenNextCursor?: string | null;
          nextCursor?: string | null;
        };

        if (filter === 'unread') {
          const loadedNew = data.unread ?? data.notifications ?? [];
          const loadedUnread = data.unreadCount ?? loadedNew.length;
          const unreadIds = loadedNew.filter((row) => !row.read).map((row) => row.id);
          if (unreadIds.length > 0) {
            setSessionNewIds((prev) => {
              const next = new Set(prev);
              for (const id of unreadIds) next.add(id);
              return next;
            });
          }
          setNewItems(loadedNew);
          setSeenItems([]);
          setSeenCursor(null);
          setUnread(loadedUnread);
          return;
        }

        const loadedNew = data.unread ?? (data.notifications ?? []).filter((row) => !row.read);
        const loadedSeen = data.seen ?? (data.notifications ?? []).filter((row) => row.read);
        const nextSeenCursor = data.seenNextCursor ?? data.nextCursor ?? null;
        const loadedUnread = data.unreadCount ?? 0;

        const unreadIds = loadedNew.filter((row) => !row.read).map((row) => row.id);
        if (unreadIds.length > 0) {
          setSessionNewIds((prev) => {
            const next = new Set(prev);
            for (const id of unreadIds) next.add(id);
            return next;
          });
        }

        // Auto-mark everything read once on opening the notifications page.
        if (!autoMarkedRef.current && (loadedUnread > 0 || unreadIds.length > 0)) {
          autoMarkedRef.current = true;
          const readNew = loadedNew.map((row) => ({ ...row, read: true }));
          setNewItems(readNew);
          setSeenItems(loadedSeen);
          setSeenCursor(nextSeenCursor);
          setUnread(0);
          seedClientCache<CachedNotificationsAll>(
            'notifications:all',
            { newItems: readNew, seenItems: loadedSeen, seenCursor: nextSeenCursor, unread: 0 },
            cacheScope,
          );
          clearAppBadge();
          window.dispatchEvent(new CustomEvent(NOTIFICATIONS_READ_EVENT));
          void fetch('/api/notifications', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ op: 'readAll' }),
          }).catch(() => {
            // Best-effort; next poll reconciles if offline.
          });
        } else {
          setNewItems(loadedNew);
          setSeenItems(loadedSeen);
          setSeenCursor(nextSeenCursor);
          setUnread(loadedUnread);
          seedClientCache<CachedNotificationsAll>(
            'notifications:all',
            { newItems: loadedNew, seenItems: loadedSeen, seenCursor: nextSeenCursor, unread: loadedUnread },
            cacheScope,
          );
        }
      } catch (cause) {
        if ((cause as Error)?.name === 'AbortError') return;
        setError('errors.generic');
      } finally {
        setLoading(false);
      }
    },
    [filter, cacheScope, live.unread],
  );

  const loadMoreSeen = useCallback(async () => {
    if (loadingMoreSeen || !seenCursor) return;
    setLoadingMoreSeen(true);
    try {
      let cursor: string | null = seenCursor;
      const accumulated: SerializedNotification[] = [];
      const knownIds = new Set([
        ...newItemsRef.current.map((row) => row.id),
        ...seenItemsRef.current.map((row) => row.id),
      ]);

      for (let hop = 0; hop < 3 && cursor && accumulated.length === 0; hop++) {
        const response = await fetch(`/api/notifications?filter=seen&limit=10&cursor=${encodeURIComponent(cursor)}`, {
          cache: 'no-store',
        });
        if (!response.ok) {
          toast.error(t('errors.generic'));
          return;
        }
        const data = (await response.json()) as {
          notifications?: SerializedNotification[];
          seen?: SerializedNotification[];
          seenNextCursor?: string | null;
          nextCursor?: string | null;
        };
        const batch = data.seen ?? data.notifications ?? [];
        for (const row of batch) {
          if (!knownIds.has(row.id)) {
            knownIds.add(row.id);
            accumulated.push(row);
          }
        }
        cursor = data.seenNextCursor ?? data.nextCursor ?? null;
      }

      if (accumulated.length > 0) {
        setSeenItems((prev) => {
          const existing = new Set([...newItemsRef.current.map((r) => r.id), ...prev.map((r) => r.id)]);
          const fresh = accumulated.filter((row) => !existing.has(row.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      }
      setSeenCursor(cursor);
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setLoadingMoreSeen(false);
    }
  }, [loadingMoreSeen, seenCursor, t, toast]);

  useEffect(() => {
    clearAppBadge();
    const controller = new AbortController();
    void load(controller.signal);
    const onVisible = () => {
      if (document.visibilityState === 'visible') clearAppBadge();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  /**
   * Live rows from LiveNotificationsProvider: prepended as they arrive, so a
   * like or a follow request shows up here without a reload. Both filters
   * want them - a new row is by definition unread.
   */
  useEffect(() => {
    const onLive = (event: Event) => {
      const { latest } = (event as CustomEvent<NotificationsEventDetail>).detail;
      clearAppBadge();
      const newUnreadIds = latest.filter((row) => !row.read).map((row) => row.id);
      if (newUnreadIds.length > 0) {
        setSessionNewIds((prev) => {
          const next = new Set(prev);
          for (const id of newUnreadIds) next.add(id);
          return next;
        });
      }
      setNewItems((rows) => {
        const known = new Set([...rows.map((row) => row.id), ...seenItemsRef.current.map((row) => row.id)]);
        const added = latest.filter((row) => !known.has(row.id));
        return added.length ? [...added, ...rows] : rows;
      });
      setUnread((count) => count + newUnreadIds.length);
      if (latest.some((row) => row.type === 'BOOKING_REQUESTED')) void loadPending();
    };
    window.addEventListener(NOTIFICATIONS_EVENT, onLive);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onLive);
  }, [loadPending]);

  /**
   * Marks rows read.
   *
   * Optimistic, because being wrong for a moment about a read receipt costs
   * nothing, and the alternative - a row that stays bold for 300ms after you
   * click it - reads as a broken button. The server is the authority on the
   * unread COUNT, so that value is taken from the response rather than
   * decremented locally, which keeps a second tab from drifting.
   */
  const markRead = useCallback(
    async (ids: string[] | 'all') => {
      if (busy) return;
      setBusy(true);

      const previousNew = newItemsRef.current;
      const previousSeen = seenItemsRef.current;
      const applyMark = (rows: SerializedNotification[]) =>
        rows.map((row) => (ids === 'all' || ids.includes(row.id) ? { ...row, read: true } : row));
      setNewItems(applyMark);
      setSeenItems(applyMark);

      try {
        const response = await fetch('/api/notifications', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(ids === 'all' ? { op: 'readAll' } : { op: 'read', ids }),
        });
        if (!response.ok) {
          setNewItems(previousNew);
          setSeenItems(previousSeen);
          toast.error(t('notifications.updateFailed'));
          return;
        }
        const data = await response.json();
        setUnread(data.unreadCount ?? 0);
        if (ids === 'all') {
          clearAppBadge();
          window.dispatchEvent(new CustomEvent(NOTIFICATIONS_READ_EVENT));
          toast.success(t('notifications.allRead'));
        }
        // The unread FILTER shows rows that just stopped matching it, so the
        // list is re-read rather than left showing stale membership.
        if (filter === 'unread') void load();
      } catch {
        setNewItems(previousNew);
        setSeenItems(previousSeen);
        toast.error(t('notifications.updateFailed'));
      } finally {
        setBusy(false);
      }
    },
    [busy, filter, load, t, toast],
  );

  const handleMarkOneRead = useCallback(
    (id: string) => {
      void markRead([id]);
    },
    [markRead],
  );

  const handleRequestAnswered = useCallback(
    (bookingId: string, notifId: string) => {
      setPending((rows) => {
        const next = new Map(rows);
        next.delete(bookingId);
        return next;
      });
      void markRead([notifId]);
      live.refresh();
    },
    [markRead, live],
  );

  const locale = typeof document !== 'undefined' ? document.documentElement.lang || 'az' : 'az';

  const renderRow = (item: SerializedNotification) => {
    const request =
      item.type === 'BOOKING_REQUESTED' ? pending.get(String(item.params.bookingId ?? '')) : undefined;
    const isNew = !item.read || sessionNewIds.has(item.id);
    return (
      <NotificationRow
        key={item.id}
        item={item}
        isNew={isNew}
        locale={locale}
        t={t}
        pendingRequest={request}
        calendarConnected={calendarConnected}
        onMarkRead={handleMarkOneRead}
        onRequestAnswered={handleRequestAnswered}
      />
    );
  };

  const isAllEmpty = newItems.length === 0 && seenItems.length === 0 && seenCursor === null;

  return (
    <div
      className={
        embedded
          ? 'w-full px-3 py-3 sm:px-4 md:px-0 md:py-0'
          : 'mx-auto w-full max-w-3xl px-4 pb-8 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] sm:px-6'
      }
    >
      {!embedded && <BackLink fallbackHref="/dashboard" className="mb-3" />}
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-fg">{t('notifications.title')}</h1>
          <p className="mt-1 text-sm text-fg-muted">
            {unread > 0 ? t('notifications.unreadCount', { count: unread }) : t('notifications.subtitle')}
          </p>
        </div>

        {unread > 0 && (
          <button
            type="button"
            onClick={() => void markRead('all')}
            disabled={busy}
            className="btn-secondary shrink-0 px-3 py-1.5 text-sm"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t('notifications.markAllRead')}
          </button>
        )}
      </header>

      <FollowRequests cacheScope={cacheScope} />

      <div className="mb-3 flex gap-1.5" role="group" aria-label={t('notifications.title')}>
        {(['all', 'unread'] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setFilter(option)}
            aria-pressed={filter === option}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
              filter === option
                ? 'bg-accent text-accent-fg'
                : 'border border-edge bg-surface text-fg-muted hover:bg-surface-muted'
            }`}
          >
            {option === 'all' ? t('notifications.all') : t('notifications.unreadOnly')}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card h-[4.5rem] animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="card p-8 text-center">
          <p className="text-sm text-fg-muted">{t(error)}</p>
          <button type="button" onClick={() => void load()} className="btn-secondary mt-3 px-3 py-1.5 text-sm">
            {t('common.retry')}
          </button>
        </div>
      ) : filter === 'unread' ? (
        newItems.length === 0 ? (
          <div className="card flex flex-col items-center px-6 py-16 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent-soft">
              <Bell className="h-6 w-6 text-accent" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-lg font-semibold text-fg">{t('notifications.empty')}</h2>
            <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-fg-muted">
              {t('notifications.emptyHint')}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">{newItems.map(renderRow)}</ul>
        )
      ) : isAllEmpty ? (
        <div className="card flex flex-col items-center px-6 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent-soft">
            <Bell className="h-6 w-6 text-accent" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-fg">{t('notifications.empty')}</h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-fg-muted">
            {t('notifications.emptyHint')}
          </p>
        </div>
      ) : (
        <div>
          {newItems.length > 0 && (
            <section aria-labelledby="notifications-new-heading">
              <div className="mb-2 flex items-center gap-2">
                <h2
                  id="notifications-new-heading"
                  className="text-xs font-semibold uppercase tracking-wide text-fg-muted"
                >
                  {t('notifications.sectionNew')}
                </h2>
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-fg-soft">
                  {newItems.length}
                </span>
              </div>
              <ul className="space-y-2">{newItems.map(renderRow)}</ul>
            </section>
          )}

          {(seenItems.length > 0 || seenCursor !== null) && (
            <section
              className={newItems.length > 0 ? 'mt-6' : undefined}
              aria-labelledby="notifications-earlier-heading"
            >
              {newItems.length > 0 && (
                <h2
                  id="notifications-earlier-heading"
                  className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-muted"
                >
                  {t('notifications.sectionEarlier')}
                </h2>
              )}
              {seenItems.length > 0 && <ul className="space-y-2">{seenItems.map(renderRow)}</ul>}
              {seenCursor !== null && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void loadMoreSeen()}
                    disabled={loadingMoreSeen}
                    className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm"
                  >
                    {loadingMoreSeen && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {loadingMoreSeen ? t('common.loading') : t('notifications.loadMoreSeen')}
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

type FollowRequest = {
  requesterId: string;
  createdAt: string;
  requester: { nickname: string; avatarUrl: string | null; isVerified: boolean; headline: string | null };
};

/** Where the viewer stands towards someone they just accepted (see the accept route). */
type FollowBack = 'available' | 'requested' | 'following' | null;

type AcceptedRequest = FollowRequest & { followBack: FollowBack };

/**
 * Pending follow requests, answered in place. Re-read whenever the live
 * count moves, so a request that arrives while this page is open appears
 * here too. Rejecting leaves no trace - the requester may ask again.
 *
 * Accepting does not make the row vanish when a follow back is possible: it
 * stays, as "@x now follows you", with a Follow back button next to it. Those
 * rows live in their own state, so the refetch the accept triggers (the live
 * count drops) cannot wipe them; they last until dismissed or the page is left.
 */
function FollowRequests({ cacheScope }: { cacheScope: `user:${string}` }) {
  const t = useT();
  const toast = useToast();
  const live = useLiveNotifications();
  const [requests, setRequests] = useState<FollowRequest[] | null>(() =>
    peekClientCache<FollowRequest[]>('notifications:follow-requests', cacheScope, 10 * 60_000),
  );
  const [accepted, setAccepted] = useState<AcceptedRequest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const lastCountRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const countChanged = lastCountRef.current !== null && lastCountRef.current !== live.followRequests;
    lastCountRef.current = live.followRequests;
    if (countChanged) {
      invalidateClientCache('notifications:follow-requests', cacheScope);
    }
    fetchWithSwr<FollowRequest[]>({
      key: 'notifications:follow-requests',
      scope: cacheScope,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/me/follow-requests', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { requests?: FollowRequest[] };
        return body.requests ?? [];
      },
      onUpdate: (rows) => {
        if (active) setRequests(rows);
      },
    })
      .then((rows) => {
        if (active) setRequests(rows);
      })
      .catch(() => {
        if (active) setRequests((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [live.followRequests, cacheScope]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((event) => {
      if (event.type === 'follow_requests:changed') {
        invalidateClientCache('notifications:follow-requests', cacheScope);
        void fetch('/api/me/follow-requests', { cache: 'no-store' })
          .then((res) => (res.ok ? res.json() : null))
          .then((body: { requests?: FollowRequest[] } | null) => {
            if (!body) return;
            const rows = body.requests ?? [];
            setRequests(rows);
            seedClientCache('notifications:follow-requests', rows, cacheScope);
          })
          .catch(() => {});
      }
    });
    return unsub;
  }, [cacheScope]);

  async function answer(request: FollowRequest, action: 'accept' | 'reject') {
    setBusy(request.requesterId);
    try {
      const res = await fetch(`/api/me/follow-requests/${encodeURIComponent(request.requesterId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const body = await res.json().catch(() => ({}));
      // 404: answered in another tab or withdrawn - either way it is gone.
      if (!res.ok && res.status !== 404) {
        toast.error(t(body.error ?? 'errors.generic'));
        return;
      }
      setRequests((rows) => {
        const next = rows?.filter((row) => row.requesterId !== request.requesterId) ?? rows;
        if (next) seedClientCache('notifications:follow-requests', next, cacheScope);
        return next;
      });
      if (res.ok) {
        toast.success(
          t(action === 'accept' ? 'social.requests.accepted' : 'social.requests.rejected', {
            nickname: request.requester.nickname,
          }),
        );
        const followBack = (body as { followBack?: FollowBack }).followBack ?? null;
        if (action === 'accept' && (followBack === 'available' || followBack === 'requested')) {
          setAccepted((rows) => [{ ...request, followBack }, ...rows.filter((r) => r.requesterId !== request.requesterId)]);
        }
      }
      live.refresh();
    } catch {
      toast.error(t('errors.network'));
    } finally {
      setBusy(null);
    }
  }

  /** An ordinary follow request to the person just accepted. */
  async function followBack(row: AcceptedRequest) {
    setBusy(row.requesterId);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(row.requester.nickname)}/follow`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(t(body.error ?? 'errors.generic'));
        return;
      }
      const next: FollowBack = body.following ? 'following' : body.requested ? 'requested' : row.followBack;
      setAccepted((rows) => rows.map((r) => (r.requesterId === row.requesterId ? { ...r, followBack: next } : r)));
      if (body.requested) toast.success(t('publicProfile.requestSent', { nickname: row.requester.nickname }));
    } catch {
      toast.error(t('errors.network'));
    } finally {
      setBusy(null);
    }
  }

  const dismiss = (requesterId: string) => setAccepted((rows) => rows.filter((r) => r.requesterId !== requesterId));

  const pending = requests ?? [];
  if (pending.length === 0 && accepted.length === 0) return null;

  return (
    <section className="card mb-5 p-4" aria-labelledby="follow-requests-heading">
      <h2 id="follow-requests-heading" className="text-sm font-semibold text-fg">
        {t('social.requests.title')}{' '}
        {pending.length > 0 && <span className="font-normal text-fg-muted">({pending.length})</span>}
      </h2>
      <ul className="mt-3 divide-y divide-edge">
        {pending.map((request) => (
          <li key={request.requesterId} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <Requester request={request} />
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void answer(request, 'accept')}
                className="btn-primary h-8 px-3 text-xs"
              >
                {busy === request.requesterId ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t('social.requests.accept')}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void answer(request, 'reject')}
                className="btn-secondary h-8 px-3 text-xs"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                {t('social.requests.reject')}
              </button>
            </div>
          </li>
        ))}
        {accepted.map((row) => (
          <li key={row.requesterId} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <Requester
              request={row}
              subtitle={t('social.requests.accepted', { nickname: row.requester.nickname })}
            />
            <div className="flex shrink-0 items-center gap-1.5">
              {row.followBack === 'available' ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void followBack(row)}
                  className="btn-primary h-8 px-3 text-xs"
                >
                  {busy === row.requesterId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {t('social.requests.followBack')}
                </button>
              ) : (
                <span className="inline-flex h-8 items-center gap-1.5 px-2 text-xs font-medium text-fg-muted">
                  {row.followBack === 'following' ? (
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {t(row.followBack === 'following' ? 'publicProfile.following' : 'publicProfile.requested')}
                </span>
              )}
              <button
                type="button"
                onClick={() => dismiss(row.requesterId)}
                className="btn-ghost h-8 w-8 p-0 text-fg-muted"
                aria-label={t('social.requests.dismiss')}
                title={t('social.requests.dismiss')}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Requester({ request, subtitle }: { request: FollowRequest; subtitle?: string }) {
  const line = subtitle ?? request.requester.headline;
  return (
    <Link href={`/u/${request.requester.nickname}`} className="flex min-w-0 flex-1 items-center gap-2.5">
      <UserAvatar
        nickname={request.requester.nickname}
        src={request.requester.avatarUrl}
        verified={request.requester.isVerified}
        size="sm"
      />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-fg">@{request.requester.nickname}</span>
        {line && <span className="block truncate text-xs text-fg-muted">{line}</span>}
      </span>
    </Link>
  );
}
