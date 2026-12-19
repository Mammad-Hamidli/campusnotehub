'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { PASSIVE_HEADER } from '@/components/auth/SessionKeeper';
import {
  clearUserClientCache,
  peekClientCache,
  scheduleIdlePrune,
  seedClientCache,
} from '@/lib/cache/client-swr';
import type { SerializedNotification } from '@/lib/notifications/serialize';
import { displayParams } from '@/lib/notifications/params';
import { realtimeClient } from '@/lib/realtime/client';

/** Fired on window with the new rows, for screens that list notifications. */
export const NOTIFICATIONS_EVENT = 'campusnotehub:notifications';
export type NotificationsEventDetail = { latest: SerializedNotification[] };

/** Fired on window when all notifications are marked read optimistically. */
export const NOTIFICATIONS_READ_EVENT = 'campusnotehub:notifications-read';

const ACTIVE_POLL_MS = 30_000;
const IDLE_POLL_MS = 60_000;
const DEEP_IDLE_POLL_MS = 120_000;
const MAX_BACKOFF_MS = 180_000;
const WS_POLL_COOLDOWN_MS = 45_000;
const FALLBACK_POLL_COOLDOWN_MS = 12_000;
const IDLE_AFTER_MS = 2 * 60_000;
const DEEP_IDLE_AFTER_MS = 5 * 60_000;
/** Re-asks a few seconds back each time; rows already seen are skipped by id. */
const OVERLAP_MS = 5_000;
/** Toasted as they arrive; everything else only moves the badge. */
const TOASTED = new Set([
  'POST_LIKE',
  'COMMENT_LIKE',
  'POST_REPLY',
  'COMMENT_REPLY',
  'AVATAR_LIKE',
  'PROFILE_VIEW',
  'FOLLOW_REQUEST',
  'FOLLOW_ACCEPTED',
  'NEW_FOLLOWER',
  'FRIEND_POST',
  'BOOKING_REQUESTED',
  'BOOKING_CONFIRMED',
  'BOOKING_REJECTED',
]);

export type MessageCounts = {
  /** Unread messages in open conversations. */
  unread: number;
  /** Message requests waiting for an answer. */
  requests: number;
};

type LiveState = {
  unread: number;
  followRequests: number;
  /** The direct-message badge; the messages panel also reloads when it moves. */
  messages: MessageCounts;
  /** True when the Cloudflare WebSocket channel is actively connected. */
  realtimeConnected: boolean;
  /** Re-poll now, e.g. after answering a request. */
  refresh: () => void;
};

const NO_MESSAGES: MessageCounts = { unread: 0, requests: 0 };

const LiveContext = createContext<LiveState>({
  unread: 0,
  followRequests: 0,
  messages: NO_MESSAGES,
  realtimeConnected: false,
  refresh: () => {},
});

function emitNotificationRows(
  fresh: SerializedNotification[],
  notifier: { t: ReturnType<typeof useT>; toast: ReturnType<typeof useToast> },
): void {
  if (fresh.length === 0) return;
  window.dispatchEvent(
    new CustomEvent<NotificationsEventDetail>(NOTIFICATIONS_EVENT, { detail: { latest: fresh } }),
  );
  // Skip the top toast when already on /notifications so it doesn't cover the inbox.
  if (typeof window !== 'undefined' && window.location.pathname === '/notifications') return;
  const locale = document.documentElement.lang || 'az';
  // Oldest first, and at most three: a burst of likes is one glance, not a wall.
  for (const row of fresh.filter((r) => TOASTED.has(r.type)).slice(0, 3).reverse()) {
    const paramsObj = row.params ?? {};
    const actorName =
      (typeof paramsObj.actorNickname === 'string' && paramsObj.actorNickname) ||
      (typeof paramsObj.nickname === 'string' && paramsObj.nickname) ||
      row.actor?.nickname ||
      notifier.t('notifications.someone');
    const enrichedParams = {
      ...paramsObj,
      ...(row.type === 'PROFILE_VIEW' ? { count: paramsObj.count ?? 1 } : {}),
      actorNickname: paramsObj.actorNickname || actorName,
      nickname: paramsObj.nickname || actorName,
    };
    const params = displayParams(enrichedParams, locale);
    notifier.toast.info(notifier.t(row.bodyKey, params), {
      title: notifier.t(row.titleKey, params),
    });
  }
}

/**
 * In-app notifications, live: likes, comments, replies, profile views and
 * follow requests appear as a toast within seconds and the bell badge follows
 * the unread count.
 *
 * Uses adaptive, visibility-aware polling (4 s while active and visible,
 * backing off to 12 s / 25 s when idle, and paused when hidden).
 */
type LiveBadgeCache = {
  unread: number;
  followRequests: number;
  messages: MessageCounts;
};

const LIVE_BADGE_CACHE_KEY = 'notifications:live-counts';

export function LiveNotificationsProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  const t = useT();
  const toast = useToast();
  const cacheScope: `user:${string}` | null = viewerId ? `user:${viewerId}` : null;
  const [unread, setUnread] = useState(() => {
    if (!cacheScope) return 0;
    return peekClientCache<LiveBadgeCache>(LIVE_BADGE_CACHE_KEY, cacheScope, 5 * 60_000)?.unread ?? 0;
  });
  const [followRequests, setFollowRequests] = useState(() => {
    if (!cacheScope) return 0;
    return peekClientCache<LiveBadgeCache>(LIVE_BADGE_CACHE_KEY, cacheScope, 5 * 60_000)?.followRequests ?? 0;
  });
  const [messages, setMessages] = useState<MessageCounts>(() => {
    if (!cacheScope) return NO_MESSAGES;
    return peekClientCache<LiveBadgeCache>(LIVE_BADGE_CACHE_KEY, cacheScope, 5 * 60_000)?.messages ?? NO_MESSAGES;
  });
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const realtimeConnectedRef = useRef(false);
  realtimeConnectedRef.current = realtimeConnected;
  const since = useRef<string>(new Date().toISOString());
  const seen = useRef<Set<string>>(new Set());
  const inFlight = useRef(false);
  const lastPollAtRef = useRef(0);
  const errorStreak = useRef(0);
  const lastActivity = useRef<number>(Date.now());
  /** The account the counts on screen belong to. */
  const owner = useRef(viewerId);
  // The latest t/toast without re-arming the timer on every render.
  const notify = useRef({ t, toast });
  useEffect(() => {
    notify.current = { t, toast };
  }, [t, toast]);

  useEffect(() => {
    scheduleIdlePrune();
  }, []);

  useEffect(() => {
    if (owner.current !== viewerId) {
      clearUserClientCache();
    }
    owner.current = viewerId;
    since.current = new Date().toISOString();
    seen.current = new Set();
    inFlight.current = false;
    lastPollAtRef.current = 0;
    lastActivity.current = Date.now();
    if (!viewerId) {
      setUnread(0);
      setFollowRequests(0);
      setMessages(NO_MESSAGES);
      return;
    }
    const cached = peekClientCache<LiveBadgeCache>(LIVE_BADGE_CACHE_KEY, `user:${viewerId}`, 5 * 60_000);
    setUnread(cached?.unread ?? 0);
    setFollowRequests(cached?.followRequests ?? 0);
    setMessages(cached?.messages ?? NO_MESSAGES);
  }, [viewerId]);

  useEffect(() => {
    if (!viewerId) return;
    seedClientCache<LiveBadgeCache>(
      LIVE_BADGE_CACHE_KEY,
      { unread, followRequests, messages },
      `user:${viewerId}`,
    );
  }, [viewerId, unread, followRequests, messages]);

  useEffect(() => {
    const onCleared = () => setUnread(0);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, onCleared);
    return () => window.removeEventListener(NOTIFICATIONS_READ_EVENT, onCleared);
  }, []);

  const poll = useCallback(async (force = false) => {
    if (!viewerId || inFlight.current || document.visibilityState !== 'visible') return;
    if (!force && lastPollAtRef.current > 0) {
      const minCooldown = realtimeConnectedRef.current ? WS_POLL_COOLDOWN_MS : FALLBACK_POLL_COOLDOWN_MS;
      if (Date.now() - lastPollAtRef.current < minCooldown) return;
    }
    inFlight.current = true;
    try {
      const response = await fetch(`/api/notifications/live?since=${encodeURIComponent(since.current)}`, {
        headers: { [PASSIVE_HEADER]: '1' },
        cache: 'no-store',
      });
      lastPollAtRef.current = Date.now();
      if (!response.ok) {
        errorStreak.current = Math.min(errorStreak.current + 1, 5);
        return;
      }
      errorStreak.current = 0;
      const data = (await response.json()) as {
        unreadCount: number;
        followRequests: number;
        messages?: MessageCounts;
        latest: SerializedNotification[];
        serverTime: string;
      };
      if (owner.current !== viewerId) return;
      setUnread(data.unreadCount);
      setFollowRequests(data.followRequests);
      const next = data.messages ?? NO_MESSAGES;
      setMessages((prev) => (prev.unread === next.unread && prev.requests === next.requests ? prev : next));
      since.current = new Date(new Date(data.serverTime).getTime() - OVERLAP_MS).toISOString();

      const fresh = data.latest.filter((row) => !seen.current.has(row.id));
      fresh.forEach((row) => seen.current.add(row.id));
      if (fresh.length === 0) return;

      lastActivity.current = Date.now();
      emitNotificationRows(fresh, notify.current);
    } catch {
      // Offline or navigating away: back off before retrying.
      errorStreak.current = Math.min(errorStreak.current + 1, 5);
    } finally {
      inFlight.current = false;
    }
  }, [viewerId]);

  useEffect(() => {
    if (!viewerId) {
      realtimeClient.stop();
      setRealtimeConnected(false);
      return;
    }

    let wasConnected = false;
    let connectedBefore = false;
    const unsubStatus = realtimeClient.subscribeStatus((connected) => {
      setRealtimeConnected(connected);
      // Catch up once whenever the WebSocket reconnects after an outage.
      if (connected && !wasConnected && connectedBefore) {
        void poll();
      }
      if (connected) connectedBefore = true;
      wasConnected = connected;
    });

    let pollDebounceTimer: number | null = null;
    const scheduleDebouncedPoll = () => {
      if (pollDebounceTimer !== null) return;
      pollDebounceTimer = window.setTimeout(() => {
        pollDebounceTimer = null;
        void poll();
      }, 1_500);
    };

    const unsubEvents = realtimeClient.subscribe((event) => {
      if (owner.current !== viewerId) return;
      if (event.type === 'notification:new') {
        const raw = event.payload?.notification as SerializedNotification | undefined;
        if (
          raw &&
          typeof raw.id === 'string' &&
          typeof raw.type === 'string' &&
          typeof raw.titleKey === 'string' &&
          typeof raw.bodyKey === 'string'
        ) {
          if (seen.current.has(raw.id)) return;
          seen.current.add(raw.id);
          setUnread((prev) => prev + 1);
          lastActivity.current = Date.now();
          emitNotificationRows([raw], notify.current);
          return;
        }
        void poll();
        return;
      }

      if (event.type === 'notification:read') {
        if (event.payload?.all) {
          setUnread(0);
          window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
          return;
        }
        if (Array.isArray(event.payload?.ids) && event.payload.ids.length > 0) {
          const count = event.payload.ids.length;
          setUnread((prev) => Math.max(0, prev - count));
        }
        return;
      }

      if (
        event.type === 'dm:new' ||
        event.type === 'dm:read' ||
        event.type === 'follow_requests:changed'
      ) {
        scheduleDebouncedPoll();
      }
    });

    realtimeClient.start(viewerId);
    return () => {
      if (pollDebounceTimer !== null) window.clearTimeout(pollDebounceTimer);
      unsubEvents();
      unsubStatus();
      realtimeClient.stop();
    };
  }, [viewerId, poll]);

  useEffect(() => {
    if (!viewerId) return;
    let timer: number | null = null;
    let cancelled = false;

    const nextInterval = () => {
      if (errorStreak.current > 0) {
        return Math.min(MAX_BACKOFF_MS, ACTIVE_POLL_MS * 2 ** errorStreak.current);
      }
      const idleMs = Date.now() - lastActivity.current;
      if (idleMs >= DEEP_IDLE_AFTER_MS) return DEEP_IDLE_POLL_MS;
      if (idleMs >= IDLE_AFTER_MS) return IDLE_POLL_MS;
      return ACTIVE_POLL_MS;
    };

    const schedule = () => {
      if (cancelled || realtimeConnected) return;
      if (timer !== null) window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(async () => {
        await poll();
        schedule();
      }, nextInterval());
    };

    const wake = () => {
      lastActivity.current = Date.now();
      if (document.visibilityState === 'visible') {
        void poll().then(schedule);
      }
    };

    const bumpActivity = () => {
      const wasIdle = Date.now() - lastActivity.current >= IDLE_AFTER_MS;
      lastActivity.current = Date.now();
      if (wasIdle && document.visibilityState === 'visible') {
        schedule();
      }
    };

    void poll().then(schedule);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pointerdown', bumpActivity);
      window.removeEventListener('keydown', bumpActivity);
    };
  }, [viewerId, poll, realtimeConnected]);

  const refresh = useCallback(() => void poll(true), [poll]);
  const value = useMemo(
    () => ({ unread, followRequests, messages, realtimeConnected, refresh }),
    [unread, followRequests, messages, realtimeConnected, refresh],
  );
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLiveNotifications(): LiveState {
  return useContext(LiveContext);
}
