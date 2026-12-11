import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllServerCache,
  getOrLoadServerCache,
  invalidateServerCache,
  peekServerCache,
} from './server-ttl';

describe('server-ttl cache', () => {
  beforeEach(() => {
    clearAllServerCache();
    vi.useRealTimers();
  });

  it('caches values within TTL and expires after TTL', async () => {
    vi.useFakeTimers();
    const loader = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second');

    expect(await getOrLoadServerCache('k1', loader, { ttlMs: 1000, bypassInTest: false })).toBe('first');
    expect(await getOrLoadServerCache('k1', loader, { ttlMs: 1000, bypassInTest: false })).toBe('first');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(peekServerCache('k1', false)).toBe('first');

    vi.advanceTimersByTime(1001);
    expect(peekServerCache('k1', false)).toBeUndefined();
    expect(await getOrLoadServerCache('k1', loader, { ttlMs: 1000, bypassInTest: false })).toBe('second');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent in-flight loads', async () => {
    let resolve!: (v: number) => void;
    const loader = vi.fn(
      () =>
        new Promise<number>((r) => {
          resolve = r;
        }),
    );

    const p1 = getOrLoadServerCache('inflight', loader, { ttlMs: 5000, bypassInTest: false });
    const p2 = getOrLoadServerCache('inflight', loader, { ttlMs: 5000, bypassInTest: false });
    expect(loader).toHaveBeenCalledTimes(1);

    resolve(42);
    expect(await Promise.all([p1, p2])).toEqual([42, 42]);
  });

  it('does not cache rejected promises and supports prefix invalidation', async () => {
    const failing = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok');
    await expect(getOrLoadServerCache('ref:1', failing, { ttlMs: 5000, bypassInTest: false })).rejects.toThrow('boom');
    expect(await getOrLoadServerCache('ref:1', failing, { ttlMs: 5000, bypassInTest: false })).toBe('ok');

    await getOrLoadServerCache('ref:2', async () => 'two', { ttlMs: 5000, bypassInTest: false });
    invalidateServerCache('ref:', { prefix: true });
    expect(peekServerCache('ref:1', false)).toBeUndefined();
    expect(peekServerCache('ref:2', false)).toBeUndefined();
  });
});
