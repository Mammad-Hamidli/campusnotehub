import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearUserClientCache,
  fetchWithSwr,
  invalidateClientCache,
  invalidateClientCachePrefix,
  peekClientCache,
  peekClientCacheWithMeta,
  pruneLocalSwrCache,
  seedClientCache,
} from './client-swr';

describe('client-swr cache', () => {
  beforeEach(() => {
    clearUserClientCache(true);
    vi.useRealTimers();
  });

  it('returns fresh cached data without re-fetching and revalidates in background when stale', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce('v1').mockResolvedValueOnce('v2');
    const onUpdate = vi.fn();

    const first = await fetchWithSwr({
      key: 'unis',
      scope: 'public',
      ttlMs: 1000,
      swrMs: 5000,
      persist: false,
      fetcher,
      onUpdate,
    });
    expect(first).toBe('v1');
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Within TTL -> no network call
    vi.advanceTimersByTime(500);
    const second = await fetchWithSwr({
      key: 'unis',
      scope: 'public',
      ttlMs: 1000,
      swrMs: 5000,
      persist: false,
      fetcher,
      onUpdate,
    });
    expect(second).toBe('v1');
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Past TTL, within SWR -> returns stale 'v1' immediately and triggers background refresh
    vi.advanceTimersByTime(600);
    const third = await fetchWithSwr({
      key: 'unis',
      scope: 'public',
      ttlMs: 1000,
      swrMs: 5000,
      persist: false,
      fetcher,
      onUpdate,
    });
    expect(third).toBe('v1');
    await vi.runAllTimersAsync();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenCalledWith('v2');
  });

  it('clears user-scoped cache without wiping public reference cache', async () => {
    await fetchWithSwr({
      key: 'unis',
      scope: 'public',
      ttlMs: 60_000,
      persist: false,
      fetcher: async () => ['ADA'],
    });
    await fetchWithSwr({
      key: 'ann',
      scope: 'user:u1',
      ttlMs: 60_000,
      persist: false,
      fetcher: async () => 'secret',
    });

    clearUserClientCache(false);

    const pubFetcher = vi.fn(async () => ['NEW']);
    const userFetcher = vi.fn(async () => 'fresh-user');

    expect(
      await fetchWithSwr({ key: 'unis', scope: 'public', ttlMs: 60_000, persist: false, fetcher: pubFetcher }),
    ).toEqual(['ADA']);
    expect(pubFetcher).not.toHaveBeenCalled();

    expect(
      await fetchWithSwr({ key: 'ann', scope: 'user:u1', ttlMs: 60_000, persist: false, fetcher: userFetcher }),
    ).toBe('fresh-user');
    expect(userFetcher).toHaveBeenCalledTimes(1);

    invalidateClientCache('unis', 'public');
  });

  it('supports seeding and synchronous peeking with optional maxAgeMs', async () => {
    vi.useFakeTimers();
    seedClientCache('feed:p1:all', { posts: ['a'] }, 'user:u1', false);

    expect(peekClientCache('feed:p1:all', 'user:u1', 5000)).toEqual({ posts: ['a'] });
    expect(peekClientCache('missing', 'user:u1')).toBeNull();

    const fetcher = vi.fn(async () => ({ posts: ['b'] }));
    expect(
      await fetchWithSwr({
        key: 'feed:p1:all',
        scope: 'user:u1',
        ttlMs: 5000,
        persist: false,
        fetcher,
      }),
    ).toEqual({ posts: ['a'] });
    expect(fetcher).not.toHaveBeenCalled();

    vi.advanceTimersByTime(6000);
    expect(peekClientCache('feed:p1:all', 'user:u1', 5000)).toBeNull();
  });

  it('returns cache metadata and supports prefix invalidation', () => {
    vi.useFakeTimers();
    seedClientCache('profile:activity:likes:alice', ['p1'], 'user:u1', false);
    seedClientCache('profile:activity:likes:bob', ['p2'], 'user:u1', false);
    seedClientCache('profile:activity:comments:alice', ['c1'], 'user:u1', false);

    vi.advanceTimersByTime(1200);
    const meta = peekClientCacheWithMeta<string[]>('profile:activity:likes:alice', 'user:u1');
    expect(meta?.value).toEqual(['p1']);
    expect(meta?.ageMs).toBeGreaterThanOrEqual(1200);

    invalidateClientCachePrefix('profile:activity:likes:', 'user:u1');
    expect(peekClientCache('profile:activity:likes:alice', 'user:u1')).toBeNull();
    expect(peekClientCache('profile:activity:likes:bob', 'user:u1')).toBeNull();
    expect(peekClientCache('profile:activity:comments:alice', 'user:u1')).toEqual(['c1']);
  });

  it('prunes expired and oldest SWR entries without touching protected keys', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      get length() {
        return store.size;
      },
      key(i: number) {
        return [...store.keys()][i] ?? null;
      },
      getItem(k: string) {
        return store.get(k) ?? null;
      },
      setItem(k: string, v: string) {
        store.set(k, v);
      },
      removeItem(k: string) {
        store.delete(k);
      },
    };
    const prevWindow = globalThis.window;
    vi.stubGlobal('window', { localStorage: fakeStorage });
    try {
      const now = Date.now();
      store.set('cnh_biometric_cred', '{"id":"keep"}');
      store.set('cnh:v1:u:u1:expired', JSON.stringify({ value: 'x', fetchedAt: now - 100_000, lastAccessedAt: now - 100_000 }));
      store.set('cnh:v1:u:u1:old', JSON.stringify({ value: 'o', fetchedAt: now - 1000, lastAccessedAt: now - 5000 }));
      store.set('cnh:v1:u:u1:new', JSON.stringify({ value: 'n', fetchedAt: now - 100, lastAccessedAt: now - 10 }));

      pruneLocalSwrCache(10_000_000, 1, 50_000);

      expect(store.get('cnh_biometric_cred')).toBe('{"id":"keep"}');
      expect(store.has('cnh:v1:u:u1:expired')).toBe(false);
      expect(store.has('cnh:v1:u:u1:old')).toBe(false);
      expect(store.has('cnh:v1:u:u1:new')).toBe(true);
    } finally {
      if (prevWindow === undefined) vi.unstubAllGlobals();
      else vi.stubGlobal('window', prevWindow);
    }
  });
});
