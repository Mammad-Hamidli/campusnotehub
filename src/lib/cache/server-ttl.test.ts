import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllServerCache,
  getOrLoadServerCache,
  invalidateServerCache,
  peekServerCache,
} from './server-ttl';

const ORIGINAL_ENV = { ...process.env };

describe('server-ttl cache', () => {
  beforeEach(() => {
    clearAllServerCache();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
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

  it('reads from L2 Upstash Redis on L1 miss and populates L1', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://example-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ result: JSON.stringify({ count: 7 }) }), { status: 200 }),
    );
    const loader = vi.fn().mockResolvedValue({ count: 99 });

    const value = await getOrLoadServerCache('public:stats', loader, {
      ttlMs: 10_000,
      shared: true,
      bypassInTest: false,
    });

    expect(value).toEqual({ count: 7 });
    expect(loader).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(peekServerCache('public:stats', false)).toEqual({ count: 7 });
  });

  it('writes through to L2 Redis on miss and falls back gracefully when Redis fails', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://example-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token';

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 'OK' }), { status: 200 }));
    const loader = vi.fn().mockResolvedValue({ ok: true });

    const value = await getOrLoadServerCache('public:feed', loader, {
      ttlMs: 30_000,
      shared: true,
      bypassInTest: false,
    });

    expect(value).toEqual({ ok: true });
    expect(loader).toHaveBeenCalledTimes(1);
    // Allow fire-and-forget L2 write to run.
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][1]?.method).toBe('POST');
    expect(fetchSpy.mock.calls[1][1]?.body).toBe(
      JSON.stringify(['SET', 'cnh:v1:public:feed', JSON.stringify({ ok: true }), 'EX', '30']),
    );
  });
});
