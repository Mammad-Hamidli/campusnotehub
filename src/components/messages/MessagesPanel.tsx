'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Pencil,
  Loader2,
  Mail,
  MoreHorizontal,
  PenSquare,
  Send,
  ShieldOff,
  X,
} from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { formatAge, formatDate } from '@/lib/i18n/dates';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { Menu, MenuItem } from '@/components/ui/Menu';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { PASSIVE_HEADER } from '@/components/auth/SessionKeeper';
import { useLiveNotifications } from '@/components/notifications/LiveNotifications';
import { realtimeClient } from '@/lib/realtime/client';
import { UserSearch } from '@/components/dashboard/UserSearch';
import { haptic } from '@/lib/ui/haptics';
import { invalidateClientCache, peekClientCache, peekClientCacheWithMeta, seedClientCache } from '@/lib/cache/client-swr';

type CachedThread = { meta: ThreadMeta; messages: ChatMessage[]; hasMore: boolean };

/** The other person in a conversation, as the API returns them. */
export type ChatPeer = { id: string; nickname: string; avatarUrl: string | null; isVerified: boolean; exchangeCountry?: string | null };

type InboxItem = {
  peer: ChatPeer;
  state: 'ACTIVE' | 'REQUEST_IN' | 'REQUEST_OUT';
  unread: number;
  lastMessage: { body: string; fromMe: boolean; createdAt: string };
};

type ChatMessage = { id: string; body: string; createdAt: string; fromMe: boolean; editedAt?: string | null; deleted?: boolean; pending?: boolean };

type ThreadMeta = {
  peer: ChatPeer;
  state: 'OPEN' | 'REQUEST_OUT' | 'REQUEST_IN' | 'CLOSED';
  canSend: boolean;
  reason: string | null;
  asRequest: boolean;
  requestRoom: number;
  blockedByMe: boolean;
};
type ThreadResponse = ThreadMeta & { messages: ChatMessage[]; hasMore: boolean };

type View = 'chats' | 'requests' | 'blocked';

/** Background reads: authenticated, but not activity - see SessionKeeper and requireSession. */
const PASSIVE = { [PASSIVE_HEADER]: '1' };
/** How often an OPEN thread asks for new messages while the tab is visible. */
const THREAD_POLL_MS = 4_000;
const MAX_LENGTH = 2000;

/**
 * Direct messages, in the dashboard's right column (and as the Messages tab
 * on screens too narrow for that column).
 *
 * The inbox has two lists - Chats (open conversations, and requests this
 * viewer sent, marked pending) and Requests (people asking to message the
 * viewer, who may accept, reject or block) - plus the viewer's blocks. The
 * rules themselves are the server's (src/lib/messages/service.ts); this
 * renders what GET /api/messages/:peerId says the viewer may do.
 *
 * Freshness without a socket: the inbox reloads whenever the live
 * notification heartbeat's message counts move (no poll of its own), and an
 * open thread polls for new messages every few seconds while the tab is
 * visible. Both reads are passive, so an unattended tab still times out.
 *
 * `openPeer` is lifted to the dashboard so the user search's "Message" button
 * can open a conversation here.
 */
export function MessagesPanel({
  openPeer,
  onOpenPeer,
  viewerId,
  tall = false,
  className = '',
}: {
  openPeer: ChatPeer | null;
  onOpenPeer: (peer: ChatPeer | null) => void;
  viewerId?: string;
  /** The full-width tab: a taller thread. */
  tall?: boolean;
  className?: string;
}) {
  const { locale, t } = useLocale();
  const live = useLiveNotifications();
  const cacheScope: `user:${string}` = viewerId ? `user:${viewerId}` : 'user:self';
  const [view, setView] = useState<View>('chats');
  const [inbox, setInbox] = useState<InboxItem[] | null>(() =>
    peekClientCache<InboxItem[]>('messages:inbox', cacheScope, 24 * 60 * 60_000),
  );
  const [failed, setFailed] = useState(false);
  const [composing, setComposing] = useState(false);
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [swipeX, setSwipeX] = useState(0);
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const loadedOnce = useRef(false);
  const lastMsgCountsRef = useRef<{ unread: number; requests: number } | null>(null);
  const prevOpenPeerRef = useRef<ChatPeer | null>(openPeer);

  useEffect(() => {
    if (openPeer) return;
    let timer: number | null = null;
    const unsub = realtimeClient.subscribe((event) => {
      if (
        event.type === 'dm:new' ||
        event.type === 'dm:edit' ||
        event.type === 'dm:delete' ||
        event.type === 'dm:read'
      ) {
        if (timer !== null) return;
        timer = window.setTimeout(() => {
          timer = null;
          setRealtimeTick((n) => n + 1);
        }, 1_000);
      }
    });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      unsub();
    };
  }, [openPeer]);

  // On mount, whenever the heartbeat's counts move, and on coming back from a thread.
  useEffect(() => {
    const returnedFromPeer = Boolean(prevOpenPeerRef.current && !openPeer);
    prevOpenPeerRef.current = openPeer;
    if (openPeer) return;

    const prevCounts = lastMsgCountsRef.current;
    const countsChanged =
      prevCounts !== null &&
      (prevCounts.unread !== live.messages.unread || prevCounts.requests !== live.messages.requests);
    lastMsgCountsRef.current = { unread: live.messages.unread, requests: live.messages.requests };

    if (!returnedFromPeer && !countsChanged && realtimeTick === 0) {
      const cached = peekClientCacheWithMeta<InboxItem[]>('messages:inbox', cacheScope, 24 * 60 * 60_000);
      if (cached && cached.ageMs <= 30_000) {
        loadedOnce.current = true;
        return;
      }
    }

    const controller = new AbortController();
    fetch('/api/messages', {
      headers: loadedOnce.current ? PASSIVE : undefined,
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body: { conversations: InboxItem[] }) => {
        loadedOnce.current = true;
        setInbox(body.conversations);
        seedClientCache('messages:inbox', body.conversations, cacheScope);
        setFailed(false);
      })
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setFailed(true);
      });
    return () => controller.abort();
  }, [openPeer, live.messages, realtimeTick, cacheScope]);

  const [vv, setVv] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    if (!tall || !openPeer || typeof window === 'undefined') {
      setVv(null);
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) return;

    const update = () => {
      if (window.innerWidth >= 1024) {
        setVv(null);
        return;
      }
      setVv({ top: Math.max(0, viewport.offsetTop), height: viewport.height });
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [tall, openPeer]);

  const chats = inbox?.filter((item) => item.state !== 'REQUEST_IN') ?? [];
  const requests = inbox?.filter((item) => item.state === 'REQUEST_IN') ?? [];
  const unread = chats.reduce((sum, item) => sum + (item.state === 'ACTIVE' ? item.unread : 0), 0);

  if (openPeer) {
    const onSwipeStart = tall
      ? (e: React.TouchEvent<HTMLElement>) => {
          if (e.touches.length !== 1) return;
          const touch = e.touches[0];
          const target = e.target as HTMLElement | null;
          if (touch.clientX > 36 || target?.closest('input, textarea, button, [role="dialog"]')) {
            swipeStartRef.current = null;
            return;
          }
          swipeStartRef.current = { x: touch.clientX, y: touch.clientY, active: false };
        }
      : undefined;
    const onSwipeMove = tall
      ? (e: React.TouchEvent<HTMLElement>) => {
          const state = swipeStartRef.current;
          if (!state || e.touches.length !== 1) return;
          const dx = e.touches[0].clientX - state.x;
          const dy = e.touches[0].clientY - state.y;
          if (!state.active) {
            if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
            if (dx <= 0 || Math.abs(dx) < Math.abs(dy) * 1.4) {
              swipeStartRef.current = null;
              return;
            }
            state.active = true;
          }
          if (dx > 0) setSwipeX(Math.min(180, dx));
        }
      : undefined;
    const onSwipeEnd = tall
      ? () => {
          const state = swipeStartRef.current;
          swipeStartRef.current = null;
          const dist = swipeX;
          setSwipeX(0);
          if (state?.active && dist >= 76) {
            haptic('light');
            onOpenPeer(null);
            live.refresh();
          }
        }
      : undefined;

    const sectionStyle: React.CSSProperties | undefined =
      vv || swipeX > 0
        ? {
            ...(vv ? { top: `${vv.top}px`, height: `${vv.height}px` } : {}),
            ...(swipeX > 0 ? { transform: `translate3d(${swipeX}px, 0, 0)` } : {}),
          }
        : undefined;

    return (
      <section
        style={sectionStyle}
        onTouchStart={onSwipeStart}
        onTouchMove={onSwipeMove}
        onTouchEnd={onSwipeEnd}
        onTouchCancel={onSwipeEnd}
        className={
          tall
            ? `max-lg:fixed max-lg:inset-x-0 max-lg:top-0 max-lg:z-50 max-lg:h-dvh flex w-full flex-col overflow-hidden bg-canvas lg:h-[calc(100dvh-4rem)] ${className}`
            : `card flex flex-col overflow-hidden ${className}`
        }
        aria-label={t('messages.title')}
      >
        <Conversation
          key={openPeer.id}
          peer={openPeer}
          cacheScope={cacheScope}
          tall={tall}
          viewportHeight={vv?.height ?? null}
          onBack={() => {
            onOpenPeer(null);
            live.refresh();
          }}
        />
      </section>
    );
  }

  const tabs: { id: View; label: string; count: number }[] = [
    { id: 'chats', label: t('messages.tabs.chats'), count: unread },
    { id: 'requests', label: t('messages.tabs.requests'), count: requests.length },
    { id: 'blocked', label: t('messages.tabs.blocked'), count: 0 },
  ];
  const rows = view === 'chats' ? chats : requests;

  return (
    <section
      className={
        tall
          ? `flex min-h-[calc(100dvh-8.5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full flex-col overflow-hidden bg-canvas lg:min-h-[calc(100dvh-4rem)] ${className}`
          : `card overflow-hidden ${className}`
      }
      aria-labelledby="messages-title"
    >
      <header
        className={`flex items-center justify-between gap-2 border-b border-edge px-4 ${
          tall ? 'min-h-[56px] py-3' : 'py-3'
        }`}
      >
        <h2 id="messages-title" className={`flex items-center gap-2 font-semibold text-fg ${tall ? 'text-base font-bold' : 'text-sm'}`}>
          <Mail className={`${tall ? 'h-5 w-5' : 'h-4 w-4'} shrink-0 text-accent`} aria-hidden="true" />
          {t('messages.title')}
        </h2>
        <button
          type="button"
          onClick={() => setComposing((open) => !open)}
          aria-expanded={composing}
          title={t(composing ? 'common.close' : 'messages.newMessage.title')}
          aria-label={t(composing ? 'common.close' : 'messages.newMessage.title')}
          className="rounded-lg p-1.5 text-fg-muted transition hover:bg-surface-inset hover:text-fg"
        >
          {composing ? <X className={tall ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" /> : <PenSquare className={tall ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />}
        </button>
      </header>

      {composing ? (
        <UserSearch
          autoFocus
          className="rounded-none border-0 shadow-none"
          onPick={(user) => {
            setComposing(false);
            onOpenPeer({ id: user.id, nickname: user.nickname, avatarUrl: user.avatarUrl, isVerified: user.isVerified });
          }}
        />
      ) : (
        <>
          <div className={`flex border-b border-edge ${tall ? 'gap-2 px-4 py-2' : 'gap-1 px-2 py-1.5'}`} role="tablist" aria-label={t('messages.title')}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={view === tab.id}
                onClick={() => setView(tab.id)}
                className={`flex items-center gap-1.5 rounded-lg font-medium transition ${
                  tall ? 'px-3 py-1.5 text-sm font-semibold' : 'px-2 py-1 text-xs'
                } ${
                  view === tab.id ? 'bg-surface-inset text-fg' : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
                }`}
              >
                {tab.label}
                {tab.count > 0 && (
                  <span className={`min-w-4 rounded-full bg-accent px-1 text-center font-semibold text-accent-fg ${tall ? 'min-w-5 px-1.5 text-xs leading-5' : 'text-2xs leading-4'}`}>
                    {tab.count > 99 ? '99+' : tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {view === 'blocked' ? (
            <BlockedList tall={tall} />
          ) : failed && !inbox ? (
            <p className="p-4 text-xs text-danger">{t('messages.loadFailed')}</p>
          ) : !inbox ? (
            <div className="space-y-2 p-4" aria-busy="true">
              <div className={`${tall ? 'h-16' : 'h-10'} animate-pulse rounded-xl bg-surface-inset`} />
              <div className={`${tall ? 'h-16' : 'h-10'} animate-pulse rounded-xl bg-surface-inset`} />
            </div>
          ) : rows.length === 0 ? (
            <p className={`p-4 leading-relaxed text-fg-muted ${tall ? 'text-sm' : 'text-xs'}`}>
              {t(view === 'chats' ? 'messages.empty.chats' : 'messages.empty.requests')}
            </p>
          ) : (
            <ul className={`divide-y divide-edge overflow-y-auto ${tall ? 'flex-1' : 'max-h-96'}`}>
              {rows.map((item) => (
                <li key={item.peer.id}>
                  <button
                    type="button"
                    onClick={() => onOpenPeer(item.peer)}
                    className={`flex w-full text-left transition hover:bg-surface-muted active:bg-surface-inset ${
                      tall ? 'items-center gap-3.5 px-4 py-3' : 'items-start gap-2.5 px-4 py-2.5'
                    }`}
                  >
                    <UserAvatar
                      nickname={item.peer.nickname}
                      src={item.peer.avatarUrl}
                      verified={item.peer.isVerified}
                      verifiedLabel={t('profile.verified')}
                      size={tall ? 'chat' : 'sm'}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={`truncate ${tall ? 'text-[15px] leading-snug' : 'text-sm'} ${item.unread > 0 ? 'font-semibold text-fg' : 'font-medium text-fg'}`}>
                          @{item.peer.nickname}
                        </span>
                        <ExchangeBadge countryCode={item.peer.exchangeCountry} />
                        {item.state === 'REQUEST_OUT' && (
                          <span className="shrink-0 rounded border border-edge px-1 text-2xs text-fg-subtle">
                            {t('messages.pending')}
                          </span>
                        )}
                        <time
                          dateTime={item.lastMessage.createdAt}
                          title={formatDate(item.lastMessage.createdAt, locale, 'dateTime')}
                          className={`ml-auto shrink-0 text-fg-subtle ${tall ? 'text-xs' : 'text-2xs'}`}
                        >
                          {formatAge(item.lastMessage.createdAt, locale, t, { absoluteAfterDays: 7 })}
                        </time>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className={`min-w-0 flex-1 truncate ${tall ? 'text-[13.5px] leading-snug' : 'text-xs'} ${item.unread > 0 ? 'font-medium text-fg' : 'text-fg-muted'}`}>
                          {item.lastMessage.fromMe ? t('messages.you', { body: item.lastMessage.body }) : item.lastMessage.body}
                        </span>
                        {item.unread > 0 && (
                          <span
                            className={`shrink-0 rounded-full bg-accent text-center font-semibold text-accent-fg ${tall ? 'min-w-5 px-1.5 text-xs leading-5' : 'min-w-4 px-1 text-2xs leading-4'}`}
                            aria-label={t('messages.unreadCount', { count: item.unread })}
                          >
                            {item.unread > 99 ? '99+' : item.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** The people this viewer blocked, each with a way back. */
function BlockedList({ tall = false }: { tall?: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [people, setPeople] = useState<ChatPeer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/me/blocks', { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : { blocked: [] }))
      .then((body: { blocked: ChatPeer[] }) => setPeople(body.blocked))
      .catch(() => setPeople((current) => current ?? []));
    return () => controller.abort();
  }, []);

  async function unblock(person: ChatPeer) {
    setBusy(person.id);
    try {
      const response = await fetch(`/api/me/blocks/${encodeURIComponent(person.id)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(String(response.status));
      setPeople((current) => current?.filter((p) => p.id !== person.id) ?? null);
      toast.success(t('messages.unblocked', { nickname: person.nickname }));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(null);
    }
  }

  if (!people) return <div className="m-4 h-10 animate-pulse rounded-lg bg-surface-inset" aria-busy="true" />;
  if (people.length === 0) return <p className={`p-4 text-fg-muted ${tall ? 'text-sm' : 'text-xs'}`}>{t('messages.empty.blocked')}</p>;
  return (
    <ul className={`divide-y divide-edge overflow-y-auto ${tall ? 'flex-1' : 'max-h-96'}`}>
      {people.map((person) => (
        <li key={person.id} className={`flex items-center gap-3 px-4 ${tall ? 'py-3' : 'py-2'}`}>
          <UserAvatar nickname={person.nickname} src={person.avatarUrl} verified={person.isVerified} size={tall ? 'md' : 'sm'} />
          <span className={`min-w-0 flex-1 truncate font-medium text-fg ${tall ? 'text-[15px]' : 'text-sm'}`}>@{person.nickname}</span>
          <button
            type="button"
            onClick={() => void unblock(person)}
            disabled={busy !== null}
            className="btn-secondary shrink-0 px-2.5 py-1 text-xs"
          >
            {busy === person.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />}
            {t('messages.unblock')}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Adds what is not there yet (by id), replacing an optimistic copy, oldest first. */
function merge(current: ChatMessage[], incoming: ChatMessage[], replacing?: string): ChatMessage[] {
  const kept = replacing ? current.filter((m) => m.id !== replacing) : current;
  const byId = new Map(kept.map((message) => [message.id, message]));
  for (const message of incoming) if (!byId.get(message.id)?.pending) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => Number(a.pending ?? false) - Number(b.pending ?? false) || a.createdAt.localeCompare(b.createdAt));
}

function Conversation({
  peer,
  cacheScope,
  tall,
  viewportHeight = null,
  onBack,
}: {
  peer: ChatPeer;
  cacheScope: `user:${string}`;
  tall: boolean;
  viewportHeight?: number | null;
  onBack: () => void;
}) {
  const { locale, t } = useLocale();
  const live = useLiveNotifications();
  const toast = useToast();
  const confirm = useConfirm();
  const threadCacheKey = `messages:thread:${peer.id}`;
  const [meta, setMeta] = useState<ThreadMeta | null>(() => {
    const cached = peekClientCache<CachedThread>(threadCacheKey, cacheScope, 24 * 60 * 60_000);
    return cached?.meta ?? null;
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const cached = peekClientCache<CachedThread>(threadCacheKey, cacheScope, 24 * 60 * 60_000);
    return cached?.messages ?? [];
  });
  const [hasMore, setHasMore] = useState(() => {
    const cached = peekClientCache<CachedThread>(threadCacheKey, cacheScope, 24 * 60 * 60_000);
    return cached?.hasMore ?? false;
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** Set before prepending an earlier page, to keep the reader's place. */
  const anchor = useRef<number | null>(null);
  const latest = useRef<string | null>(
    messages.reduce<string | null>((max, m) => {
      const activity = m.editedAt && m.editedAt > m.createdAt ? m.editedAt : m.createdAt;
      return !m.pending && (!max || activity > max) ? activity : max;
    }, null),
  );
  const typingClearTimer = useRef<number | null>(null);
  const typingStopTimer = useRef<number | null>(null);
  const lastTypingEmit = useRef(0);
  const url = `/api/messages/${encodeURIComponent(peer.id)}`;

  useEffect(() => {
    latest.current = messages.reduce<string | null>(
      (max, m) => {
        const activity = m.editedAt && m.editedAt > m.createdAt ? m.editedAt : m.createdAt;
        return !m.pending && (!max || activity > max) ? activity : max;
      },
      null,
    );
  }, [messages]);

  /** Re-reads what the viewer may do, plus anything new. */
  const refresh = useCallback(
    async (passive: boolean) => {
      const after = latest.current;
      const response = await fetch(after ? `${url}?after=${encodeURIComponent(after)}` : url, {
        headers: passive ? PASSIVE : undefined,
        cache: 'no-store',
      });
      if (!response.ok) {
        if (response.status === 404) setLoadError('messages.errors.unavailable');
        return;
      }
      const { messages: incoming, hasMore: more, ...rest } = (await response.json()) as ThreadResponse;
      setMeta(rest);
      setMessages((current) => {
        const merged = merge(current, incoming);
        seedClientCache<CachedThread>(
          threadCacheKey,
          { meta: rest, messages: merged.filter((m) => !m.pending).slice(-50), hasMore: !after ? more : hasMore },
          cacheScope,
        );
        return merged;
      });
      if (!after) setHasMore(more);
    },
    [url, threadCacheKey, cacheScope, hasMore],
  );

  useEffect(() => {
    let alive = true;
    refresh(false).catch(() => alive && setLoadError('messages.loadFailed'));
    return () => {
      alive = false;
    };
  }, [refresh]);

  // Polls every 4s as automatic fallback when the realtime WebSocket is offline.
  const loaded = meta !== null;
  useEffect(() => {
    if (!loaded) return;
    let inFlight = false;
    const tick = () => {
      if (inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      refresh(true)
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };
    const timer = live.realtimeConnected ? null : window.setInterval(tick, THREAD_POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [loaded, refresh, live.realtimeConnected]);

  // Apply real-time DM updates and ephemeral typing status for the active thread.
  useEffect(() => {
    setPeerTyping(false);
    const unsub = realtimeClient.subscribe((event) => {
      if (event.type === 'dm:new' && event.payload.peerId === peer.id) {
        const incoming = event.payload.message as ChatMessage | undefined;
        if (incoming && typeof incoming.id === 'string') {
          setMessages((current) => merge(current, [incoming]));
          setPeerTyping(false);
          if (!incoming.fromMe) {
            void refresh(true).catch(() => {});
          }
        } else {
          void refresh(true).catch(() => {});
        }
        return;
      }

      if (event.type === 'dm:delete' && event.payload.peerId === peer.id) {
        const messageId = event.payload.messageId;
        if (typeof messageId === 'string') {
          setMessages((items) =>
            items.map((item) =>
              item.id === messageId ? { ...item, body: '', deleted: true, editedAt: null } : item,
            ),
          );
        }
        return;
      }

      if (event.type === 'dm:edit' && event.payload.peerId === peer.id) {
        void refresh(true).catch(() => {});
        return;
      }

      if (event.type === 'dm:typing' && event.payload.peerId === peer.id) {
        if (typingClearTimer.current !== null) {
          window.clearTimeout(typingClearTimer.current);
          typingClearTimer.current = null;
        }
        const active = Boolean(event.payload.typing);
        setPeerTyping(active);
        if (active) {
          typingClearTimer.current = window.setTimeout(() => {
            typingClearTimer.current = null;
            setPeerTyping(false);
          }, 4000);
        }
      }
    });

    return () => {
      unsub();
      if (typingClearTimer.current !== null) {
        window.clearTimeout(typingClearTimer.current);
        typingClearTimer.current = null;
      }
      if (typingStopTimer.current !== null) {
        window.clearTimeout(typingStopTimer.current);
        typingStopTimer.current = null;
      }
      realtimeClient.sendTyping(peer.id, false);
    };
  }, [peer.id, refresh]);

  const notifyTyping = useCallback(
    (active: boolean) => {
      if (!active) {
        if (typingStopTimer.current !== null) {
          window.clearTimeout(typingStopTimer.current);
          typingStopTimer.current = null;
        }
        lastTypingEmit.current = 0;
        realtimeClient.sendTyping(peer.id, false);
        return;
      }
      if (!meta?.canSend) return;
      const now = Date.now();
      if (now - lastTypingEmit.current >= 1500) {
        lastTypingEmit.current = now;
        realtimeClient.sendTyping(peer.id, true);
      }
      if (typingStopTimer.current !== null) {
        window.clearTimeout(typingStopTimer.current);
      }
      typingStopTimer.current = window.setTimeout(() => {
        typingStopTimer.current = null;
        lastTypingEmit.current = 0;
        realtimeClient.sendTyping(peer.id, false);
      }, 2500);
    },
    [meta?.canSend, peer.id],
  );

  // Keeps the newest message in view - unless the reader scrolled up to read.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    if (anchor.current !== null) {
      box.scrollTop = box.scrollHeight - anchor.current;
      anchor.current = null;
    } else if (atBottom.current) {
      box.scrollTop = box.scrollHeight;
    }
  }, [messages, viewportHeight]);

  async function loadEarlier() {
    const oldest = messages.find((m) => !m.pending);
    if (!oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const response = await fetch(`${url}?before=${encodeURIComponent(oldest.createdAt)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as ThreadResponse;
      anchor.current = scroller.current ? scroller.current.scrollHeight - scroller.current.scrollTop : null;
      setMessages((current) => merge(body.messages, current));
      setHasMore(body.hasMore);
    } catch {
      toast.error(t('messages.loadFailed'));
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function send() {
    const body = draft.trim();
    if (!body || sending || !meta?.canSend) return;
    const tempId = `pending-${Date.now()}`;
    atBottom.current = true;
    setMessages((current) => [...current, { id: tempId, body, createdAt: new Date().toISOString(), fromMe: true, pending: true }]);
    setDraft('');
    haptic('light');
    setSending(true);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setMessages((current) => current.filter((m) => m.id !== tempId));
        setDraft(body);
        toast.error(t(payload?.error ?? 'messages.failed'));
        void refresh(false).catch(() => {});
        return;
      }
      setMessages((current) => {
        const merged = merge(current, [payload.message as ChatMessage], tempId);
        if (meta) {
          seedClientCache<CachedThread>(
            threadCacheKey,
            { meta, messages: merged.filter((m) => !m.pending).slice(-50), hasMore },
            cacheScope,
          );
        }
        invalidateClientCache('messages:inbox', cacheScope);
        return merged;
      });
      // State and the request allowance changed with this message.
      void refresh(false).catch(() => {});
    } catch {
      setMessages((current) => current.filter((m) => m.id !== tempId));
      setDraft(body);
      toast.error(t('errors.network'));
    } finally {
      setSending(false);
    }
  }

  const latestMineId = messages.filter((message) => message.fromMe && !message.pending).at(-1)?.id ?? null;

  async function saveEdit(messageId: string) {
    const body = editingBody.trim();
    if (!body || savingEdit) return;
    setSavingEdit(true);
    try {
      const response = await fetch(url, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ messageId, body }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(t(payload?.error ?? 'messages.failed'));
        void refresh(false).catch(() => {});
        return;
      }
      // Older deployments returned { ok: true } before the API included
      // editedAt. A successful edit is still authoritative; use a local
      // timestamp until the next thread refresh supplies the server value.
      const editedAt = typeof payload?.editedAt === 'string' ? payload.editedAt : new Date().toISOString();
      setMessages((items) => {
        const next = items.map((item) => (item.id === messageId ? { ...item, body, editedAt } : item));
        if (meta) {
          seedClientCache<CachedThread>(
            threadCacheKey,
            { meta, messages: next.filter((m) => !m.pending).slice(-50), hasMore },
            cacheScope,
          );
        }
        invalidateClientCache('messages:inbox', cacheScope);
        return next;
      });
      setEditingId(null);
    } catch {
      toast.error(t('errors.network'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function removeMessage(messageId: string) {
    const ok = await confirm({ title: t('messages.deleteConfirm.title'), body: t('messages.deleteConfirm.body'), confirmLabel: t('messages.delete'), tone: 'danger' });
    if (!ok) return;
    const response = await fetch(url, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messageId }) });
    if (!response.ok) {
      toast.error(t('messages.failed'));
      return;
    }
    setMessages((items) => {
      const next = items.map((item) => (item.id === messageId ? { ...item, body: '', deleted: true, editedAt: null } : item));
      if (meta) {
        seedClientCache<CachedThread>(
          threadCacheKey,
          { meta, messages: next.filter((m) => !m.pending).slice(-50), hasMore },
          cacheScope,
        );
      }
      invalidateClientCache('messages:inbox', cacheScope);
      return next;
    });
    void refresh(false).catch(() => {});
  }

  async function respond(action: 'accept' | 'reject' | 'block') {
    if (action === 'block') {
      const ok = await confirm({
        title: t('messages.blockConfirm.title', { nickname: peer.nickname }),
        body: t('messages.blockConfirm.body'),
        confirmLabel: t('messages.block'),
      });
      if (!ok) return;
    }
    setBusy(action);
    try {
      const response =
        action === 'block' && meta?.state !== 'REQUEST_IN'
          ? await fetch(`/api/me/blocks/${encodeURIComponent(peer.id)}`, { method: 'PUT' })
          : await fetch(`${url}/respond`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action }),
            });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(t(payload?.error ?? 'errors.generic'));
        void refresh(false).catch(() => {});
        return;
      }
      if (action === 'accept') {
        toast.success(t('messages.accepted', { nickname: peer.nickname }));
        await refresh(false);
      } else {
        toast.success(t(action === 'block' ? 'messages.blockedToast' : 'messages.rejected', { nickname: peer.nickname }));
        onBack();
      }
    } catch {
      toast.error(t('errors.network'));
    } finally {
      setBusy(null);
    }
  }

  async function unblock() {
    setBusy('unblock');
    try {
      const response = await fetch(`/api/me/blocks/${encodeURIComponent(peer.id)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(String(response.status));
      toast.success(t('messages.unblocked', { nickname: peer.nickname }));
      await refresh(false);
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(null);
    }
  }

  const today = formatDate(new Date(), locale, 'date');
  const timeOf = (iso: string) =>
    formatDate(iso, locale, formatDate(iso, locale, 'date') === today ? 'time' : 'dayMonthTime');
  const shown = meta?.peer ?? peer;

  return (
    <>
      <header
        className={
          tall
            ? 'flex min-h-[60px] shrink-0 items-center gap-2.5 border-b border-edge bg-surface/90 px-3 py-2 backdrop-blur-sm max-lg:pt-[max(0.5rem,env(safe-area-inset-top))]'
            : 'flex shrink-0 items-center gap-2 border-b border-edge px-2 py-2'
        }
      >
        <button
          type="button"
          onClick={onBack}
          aria-label={t('messages.back')}
          title={t('messages.back')}
          className={`flex items-center justify-center rounded-full text-fg-muted transition hover:bg-surface-inset hover:text-fg ${
            tall ? 'h-10 w-10 shrink-0' : 'rounded-lg p-1.5'
          }`}
        >
          <ArrowLeft className={tall ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />
        </button>
        <Link href={`/u/${encodeURIComponent(shown.nickname)}`} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-0.5">
          <UserAvatar
            nickname={shown.nickname}
            src={shown.avatarUrl}
            verified={shown.isVerified}
            verifiedLabel={t('profile.verified')}
            size={tall ? 'md' : 'sm'}
          />
          <span className={`truncate font-semibold text-fg ${tall ? 'text-[15px]' : 'text-sm'}`}>@{shown.nickname}</span>
          <ExchangeBadge countryCode={shown.exchangeCountry} />
        </Link>
        {meta && meta.state !== 'REQUEST_IN' && !meta.blockedByMe && (
          <Menu
            label={t('messages.menu')}
            width="w-44"
            trigger={({ open, toggle, id }) => (
              <button
                type="button"
                data-menu-trigger
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={id}
                aria-label={t('messages.menu')}
                onClick={toggle}
                className={`flex items-center justify-center rounded-full text-fg-subtle transition hover:bg-surface-inset hover:text-fg ${
                  tall ? 'h-10 w-10 shrink-0' : 'rounded-lg p-1.5'
                }`}
              >
                <MoreHorizontal className={tall ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />
              </button>
            )}
          >
            {({ close }) => (
              <MenuItem
                tone="danger"
                icon={<Ban className="h-4 w-4" />}
                onSelect={() => {
                  close();
                  void respond('block');
                }}
              >
                {t('messages.block')}
              </MenuItem>
            )}
          </Menu>
        )}
      </header>

      <div
        ref={scroller}
        onScroll={(event) => {
          const box = event.currentTarget;
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
        }}
        className={`overflow-y-auto ${tall ? 'min-h-0 flex-1 space-y-2 px-4 py-4' : 'h-80 space-y-1.5 px-3 py-3'}`}
        aria-live="polite"
        aria-relevant="additions"
      >
        {loadError ? (
          <p className="text-xs text-danger">{t(loadError)}</p>
        ) : !meta ? (
          <div className="flex h-full items-center justify-center" aria-busy="true">
            <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
          </div>
        ) : (
          <>
            {hasMore && (
              <button
                type="button"
                onClick={() => void loadEarlier()}
                disabled={loadingEarlier}
                className="mx-auto mb-2 flex items-center gap-1 rounded-full border border-edge px-3 py-1 text-2xs font-medium text-fg-muted hover:bg-surface-muted"
              >
                {loadingEarlier && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                {t('messages.loadEarlier')}
              </button>
            )}
            {messages.length === 0 && (
              <p className="pt-6 text-center text-xs text-fg-muted">{t('messages.startHint', { nickname: shown.nickname })}</p>
            )}
            {messages.map((message) => (
              <div key={message.id} className={`flex ${message.fromMe ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`${
                    tall
                      ? `max-w-[75%] sm:max-w-[65%] rounded-[22px] px-3.5 py-2 text-[15px] leading-[1.35] ${
                          message.fromMe ? 'rounded-br-[6px] bg-accent text-accent-fg' : 'rounded-bl-[6px] bg-surface-inset text-fg'
                        }`
                      : `max-w-[85%] rounded-2xl px-3 py-1.5 text-sm ${
                          message.fromMe ? 'rounded-br-md bg-accent text-accent-fg' : 'rounded-bl-md bg-surface-inset text-fg'
                        }`
                  } ${message.pending ? 'opacity-60' : ''}`}
                >
                  {editingId === message.id ? (
                    <div className="space-y-1.5">
                      <textarea autoFocus value={editingBody} onChange={(event) => setEditingBody(event.target.value)} maxLength={MAX_LENGTH} rows={3} className="w-full resize-y rounded-lg border border-edge bg-canvas px-2 py-1 text-fg" />
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => setEditingId(null)} className="rounded px-2 py-1 text-xs">{t('common.cancel')}</button>
                        <button type="button" onClick={() => void saveEdit(message.id)} disabled={savingEdit} className="rounded bg-accent px-2 py-1 text-xs text-accent-fg disabled:opacity-50"><CheckCheck className="mr-1 inline h-3 w-3" />{t('common.save')}</button>
                      </div>
                    </div>
                  ) : <p className={`whitespace-pre-wrap break-words ${message.deleted ? 'italic opacity-75' : ''}`}>{message.deleted ? t('messages.deleted') : message.body}</p>}
                  {message.fromMe && !message.pending && !message.deleted && editingId !== message.id && (
                    <div className="mt-1 flex justify-end gap-1">
                      {message.id === latestMineId && <button type="button" aria-label={t('messages.edit')} title={t('messages.edit')} disabled className="cursor-not-allowed rounded p-1 opacity-35"><Pencil className="h-3 w-3" /></button>}
                      <button type="button" aria-label={t('messages.delete')} onClick={() => void removeMessage(message.id)} className="rounded p-1 opacity-80 hover:bg-black/10"><X className="h-3 w-3" /></button>
                    </div>
                  )}
                  <time
                    dateTime={message.createdAt}
                    title={formatDate(message.createdAt, locale, 'dateTime')}
                    className={`block text-right ${tall ? 'mt-1 text-[11px]' : 'mt-0.5 text-[0.625rem]'} ${message.fromMe ? 'opacity-75' : 'text-fg-subtle'}`}
                  >
                    {message.pending ? t('messages.sending') : `${timeOf(message.createdAt)}${message.editedAt && !message.deleted ? ` · ${t('messages.edited')}` : ''}`}
                  </time>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {meta && (
        <footer className={tall ? 'shrink-0 border-t border-edge bg-canvas px-3 py-2.5 max-lg:pb-[max(0.625rem,env(safe-area-inset-bottom))]' : 'shrink-0 border-t border-edge p-2.5'}>
          {meta.state === 'REQUEST_IN' ? (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-fg">
                <span className="font-semibold">{t('messages.incoming.title', { nickname: shown.nickname })}</span>{' '}
                <span className="text-fg-muted">{t('messages.incoming.body')}</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => void respond('accept')} disabled={busy !== null} className="btn-primary px-3 py-1.5 text-xs">
                  {busy === 'accept' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t('messages.accept')}
                </button>
                <button type="button" onClick={() => void respond('reject')} disabled={busy !== null} className="btn-secondary px-3 py-1.5 text-xs">
                  {busy === 'reject' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t('messages.reject')}
                </button>
                <button
                  type="button"
                  onClick={() => void respond('block')}
                  disabled={busy !== null}
                  className="btn-secondary px-3 py-1.5 text-xs text-danger"
                >
                  {busy === 'block' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Ban className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t('messages.block')}
                </button>
              </div>
            </div>
          ) : !meta.canSend ? (
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-xs text-fg-muted">
                {meta.blockedByMe ? t('messages.blockedNotice', { nickname: shown.nickname }) : t(meta.reason ?? 'errors.forbidden')}
              </p>
              {meta.blockedByMe && (
                <button type="button" onClick={() => void unblock()} disabled={busy !== null} className="btn-secondary shrink-0 px-2.5 py-1 text-xs">
                  {busy === 'unblock' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t('messages.unblock')}
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              {meta.asRequest && (
                <p className="mb-1.5 text-2xs leading-relaxed text-fg-muted">
                  {meta.state === 'REQUEST_OUT'
                    ? t('messages.pendingHint', { nickname: shown.nickname, count: meta.requestRoom })
                    : t('messages.requestHint', { nickname: shown.nickname })}
                </p>
              )}
              {peerTyping && (
                <p className="mb-1 px-1 text-2xs text-fg-muted" aria-live="polite">
                  {t('messages.typing', { nickname: shown.nickname })}
                </p>
              )}
              <div
                className={
                  tall
                    ? 'flex items-end gap-2 rounded-[24px] border border-edge bg-surface px-3.5 py-1.5'
                    : 'flex items-end gap-1.5'
                }
              >
                <label htmlFor={`dm-${peer.id}`} className="sr-only">
                  {t('messages.placeholder')}
                </label>
                <textarea
                  id={`dm-${peer.id}`}
                  value={draft}
                  onChange={(event) => {
                    const next = event.target.value.slice(0, MAX_LENGTH);
                    setDraft(next);
                    notifyTyping(next.trim().length > 0);
                  }}
                  onBlur={() => notifyTyping(false)}
                  onKeyDown={(event) => {
                    // Enter sends; Shift+Enter is a new line; an IME composing a word keeps Enter.
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      notifyTyping(false);
                      void send();
                    }
                  }}
                  rows={1}
                  placeholder={t('messages.placeholder')}
                  className="input max-h-28 min-h-[42px] flex-1 resize-none px-3.5 py-2 text-[15px] leading-snug"
                />
                <button
                  type="submit"
                  disabled={sending || draft.trim().length === 0}
                  aria-label={t('messages.send')}
                  title={t('messages.send')}
                  className="btn-primary h-[42px] w-[42px] shrink-0 rounded-full p-0"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>
              {draft.length > MAX_LENGTH - 200 && (
                <p className="mt-1 text-right text-2xs text-fg-subtle">
                  {t('messages.counter', { count: draft.length, max: MAX_LENGTH })}
                </p>
              )}
            </form>
          )}
        </footer>
      )}
    </>
  );
}
