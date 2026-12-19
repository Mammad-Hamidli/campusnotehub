import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearUserClientCache,
  fetchWithSwr,
  invalidateClientCache,
  peekClientCache,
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
});
