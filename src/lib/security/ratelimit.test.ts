import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const docs = new Map<string, Record<string, unknown>>();

vi.mock('@/lib/crypto/hash', () => ({
  hashIpForRateLimit: (input: string) => `hash_${input.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
}));

vi.mock('@/lib/firebase/admin.core', () => {
  const makeDocRef = (id: string) => ({
    id,
    async get() {
      const value = docs.get(id);
      return {
        exists: value !== undefined,
        data: () => value,
      };
    },
    async delete() {
      docs.delete(id);
    },
  });

  return {
    adminDb: () => ({
      collection: () => ({
        doc: (id: string) => makeDocRef(id),
      }),
      async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        const tx = {
          async get(ref: { id: string }) {
            const value = docs.get(ref.id);
            return { exists: value !== undefined, data: () => value };
          },
          set(ref: { id: string }, data: Record<string, unknown>) {
            docs.set(ref.id, data);
          },
        };
        return fn(tx);
      },
    }),
  };
});

import {
  isCloudflareRateLimitConfigured,
  peekRateLimit,
  rateLimit,
  resetRateLimit,
} from './ratelimit';

describe('Cloudflare Durable Object rate limiter with Firestore fallback', () => {
  const prevUrl = process.env.CLOUDFLARE_RATELIMIT_URL;
  const prevRealtimeUrl = process.env.CLOUDFLARE_REALTIME_URL;
  const prevSecret = process.env.CLOUDFLARE_REALTIME_SECRET;
  const prevInTest = process.env.CLOUDFLARE_RATELIMIT_IN_TEST;
  const prevFetch = globalThis.fetch;

  beforeEach(() => {
    docs.clear();
    delete process.env.CLOUDFLARE_RATELIMIT_URL;
    delete process.env.CLOUDFLARE_REALTIME_URL;
    delete process.env.CLOUDFLARE_REALTIME_SECRET;
    delete process.env.CLOUDFLARE_RATELIMIT_IN_TEST;
  });

  afterEach(() => {
    process.env.CLOUDFLARE_RATELIMIT_URL = prevUrl;
    process.env.CLOUDFLARE_REALTIME_URL = prevRealtimeUrl;
    process.env.CLOUDFLARE_REALTIME_SECRET = prevSecret;
    process.env.CLOUDFLARE_RATELIMIT_IN_TEST = prevInTest;
    globalThis.fetch = prevFetch;
    vi.restoreAllMocks();
  });

  it('stays disabled under Vitest by default even if env vars are present', () => {
    process.env.CLOUDFLARE_RATELIMIT_URL = 'https://edge.example.com';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'sec';
    expect(isCloudflareRateLimitConfigured()).toBe(false);
  });

  it('routes consume, peek, and reset to Cloudflare /ratelimit when configured', async () => {
    process.env.CLOUDFLARE_RATELIMIT_IN_TEST = '1';
    process.env.CLOUDFLARE_RATELIMIT_URL = 'https://edge.example.com/';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'edge-secret';
    expect(isCloudflareRateLimitConfigured()).toBe(true);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, remaining: 59, retryAfterSeconds: 0 }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, remaining: 59, retryAfterSeconds: 0 }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const consumed = await rateLimit('search', { userId: 'u1', ip: '1.2.3.4' });
    expect(consumed).toEqual({ ok: true, remaining: 59, retryAfterSeconds: 0 });

    const peeked = await peekRateLimit('search', { userId: 'u1', ip: '1.2.3.4' });
    expect(peeked).toEqual({ ok: true, remaining: 59, retryAfterSeconds: 0 });

    await resetRateLimit('search', { userId: 'u1', ip: '1.2.3.4' });

    expect(docs.size).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe('https://edge.example.com/ratelimit');
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(
      'Bearer edge-secret',
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toMatchObject({
      op: 'consume',
      bucket: 'search:u:u1',
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
      op: 'peek',
      bucket: 'search:u:u1',
    });
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
      op: 'reset',
      bucket: 'search:u:u1',
    });
  });

  it('falls back seamlessly to Firestore when Cloudflare errors or is unreachable', async () => {
    process.env.CLOUDFLARE_RATELIMIT_IN_TEST = '1';
    process.env.CLOUDFLARE_REALTIME_URL = 'https://edge.example.com';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'edge-secret';

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 })) as typeof fetch;

    const r1 = await rateLimit('search', { userId: 'u-fallback', ip: '1.2.3.4' });
    expect(r1.ok).toBe(true);
    expect(docs.has('search:u:u-fallback')).toBe(true);

    const peek = await peekRateLimit('search', { userId: 'u-fallback', ip: '1.2.3.4' });
    expect(peek.ok).toBe(true);
    expect(peek.remaining).toBe(r1.remaining);

    await resetRateLimit('search', { userId: 'u-fallback', ip: '1.2.3.4' });
    expect(docs.has('search:u:u-fallback')).toBe(false);
  });
});

