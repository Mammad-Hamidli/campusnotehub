import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUserClientCache, fetchWithSwr, invalidateClientCache } from './client-swr';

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
});
