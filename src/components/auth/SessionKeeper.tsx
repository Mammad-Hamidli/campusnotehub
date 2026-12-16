'use client';

import { useEffect } from 'react';

/**
 * Keeps a signed-in session alive - the user must never see "session ended"
 * because of time passing, a flaky network or a race between tabs.
 *
 *  - Any same-origin /api request that returns 401 triggers ONE refresh
 *    (single-flight in this tab, and serialised across tabs with the Web Locks
 *    API so two tabs never present the same rotating refresh token at once),
 *    then the original request is replayed. Bodies are buffered up front so
 *    POSTs (composer submit etc.) can be replayed too.
 *  - A refresh that fails TRANSIENTLY (network error, 5xx) or that lost a race
 *    with another tab (401 while the other tab's fresh cookies are landing) is
 *    retried with backoff before the 401 is ever handed to the caller. Only a
 *    stable 401 means the session is truly gone (logout, revoked, frozen).
 *  - The session is also renewed when the tab becomes visible/focused or the
 *    network comes back, if the last renewal is a while ago.
 */
type MarkedFetch = typeof fetch & { __sessionKeeper?: true };

/** Marks a background request that must not renew the session. */
export const PASSIVE_HEADER = 'x-session-passive';
/** Web Lock name shared with PwaManager so update reloads wait for in-flight refreshes. */
export const SESSION_REFRESH_LOCK = 'session-refresh';

type Outcome = 'ok' | 'denied' | 'transient';

const RETRY_DELAYS_MS = [400, 1200, 3000];
// ACCESS_TTL is 6 hours, so proactive background rotation only needs ~4 hour cadence.
const PROACTIVE_AFTER_MS = 4 * 60 * 60_000;
const PERIODIC_CHECK_MS = 30 * 60_000;
const PERIODIC_REFRESH_AFTER_MS = 4 * 60 * 60_000;
const REFRESH_TS_KEY = 'ch_session_refreshed_at';

let refreshing: Promise<Outcome> | null = null;
let lastRefreshAt = Date.now();

function getLastRefreshAt(): number {
  try {
    const stored = Number(window.localStorage.getItem(REFRESH_TS_KEY));
    if (Number.isFinite(stored) && stored > lastRefreshAt) lastRefreshAt = stored;
  } catch {
    // Storage unavailable (private mode / restricted context); fall back to in-memory timestamp.
  }
  return lastRefreshAt;
}

function recordRefreshAt(now = Date.now()) {
  lastRefreshAt = now;
  try {
    window.localStorage.setItem(REFRESH_TS_KEY, String(now));
  } catch {
    // Ignore storage write errors.
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function refreshRequest(originalFetch: typeof fetch): Promise<Outcome> {
  try {
    const response = await originalFetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (response.ok) {
      recordRefreshAt();
      return 'ok';
    }
    return response.status === 401 ? 'denied' : 'transient';
  } catch {
    return 'transient';
  }
}

function refreshOnce(originalFetch: typeof fetch): Promise<Outcome> {
  refreshing ??= (async () => {
    const run = () => refreshRequest(originalFetch);
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    const started = Date.now();
    const result = locks
      ? await locks.request(SESSION_REFRESH_LOCK, async () => {
          // Another tab may have refreshed while we waited for the lock.
          if (getLastRefreshAt() > started) return 'ok' as Outcome;
          return run();
        }).catch(() => run())
      : await run();
    return result;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

function requestUrl(input: RequestInfo | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(raw, window.location.href);
}

export function SessionKeeper() {
  useEffect(() => {
    if ((window.fetch as MarkedFetch).__sessionKeeper) return;
    const originalFetch = window.fetch.bind(window);

    const wrapped: MarkedFetch = async (input, init) => {
      const url = requestUrl(input);
      const eligible =
        url.origin === window.location.origin &&
        url.pathname.startsWith('/api/') &&
        !url.pathname.startsWith('/api/auth/') &&
        !new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).has(
          PASSIVE_HEADER,
        );

      // Streaming bodies cannot be replayed.
      if (init?.body instanceof ReadableStream) return originalFetch(input, init);

      // Buffer a Request input so it can be sent a second time.
      let replayInput: RequestInfo | URL = input;
      if (eligible && input instanceof Request) {
        try {
          replayInput = input.clone();
        } catch {
          return originalFetch(input, init);
        }
      }

      const response = await originalFetch(input, init);
      if (response.status !== 401 || !eligible) return response;

      let outcome = await refreshOnce(originalFetch);
      let last = response;
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        const retryInput = replayInput instanceof Request ? replayInput.clone() : replayInput;
        try {
          last = await originalFetch(retryInput, init);
        } catch (error) {
          // Network failure on replay is not a sign-out; surface it as a fetch error.
          if (attempt === RETRY_DELAYS_MS.length) throw error;
          await sleep(RETRY_DELAYS_MS[attempt]);
          outcome = await refreshOnce(originalFetch);
          continue;
        }
        if (last.status !== 401) return last;
        if (attempt === RETRY_DELAYS_MS.length) break;
        // Still 401: either the refresh was transient/raced, or it is final.
        // Retry a few times with backoff before believing it.
        await sleep(RETRY_DELAYS_MS[attempt]);
        if (outcome !== 'ok') outcome = await refreshOnce(originalFetch);
      }
      // If refresh only failed transiently (network/5xx), never return 401 to
      // callers like DashboardShell that would interpret 401 as a sign-out.
      if (outcome === 'transient') {
        return new Response(JSON.stringify({ error: 'errors.unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return last;
    };
    wrapped.__sessionKeeper = true;
    window.fetch = wrapped;

    const proactive = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - getLastRefreshAt() < PROACTIVE_AFTER_MS) return;
      void refreshOnce(originalFetch);
    };
    document.addEventListener('visibilitychange', proactive);
    window.addEventListener('focus', proactive);
    window.addEventListener('online', proactive);

    const periodic = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - getLastRefreshAt() < PERIODIC_REFRESH_AFTER_MS) return;
      void refreshOnce(originalFetch);
    }, PERIODIC_CHECK_MS);

    return () => {
      window.clearInterval(periodic);
      document.removeEventListener('visibilitychange', proactive);
      window.removeEventListener('focus', proactive);
      window.removeEventListener('online', proactive);
      window.fetch = originalFetch;
    };
  }, []);

  return null;
}
