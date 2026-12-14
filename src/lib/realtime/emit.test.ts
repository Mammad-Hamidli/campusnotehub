import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emitRealtimeEvent, isRealtimeServerConfigured } from './emit';

describe('server realtime emitter', () => {
  const prevUrl = process.env.CLOUDFLARE_REALTIME_URL;
  const prevSecret = process.env.CLOUDFLARE_REALTIME_SECRET;
  const prevFetch = globalThis.fetch;

  beforeEach(() => {
    delete process.env.CLOUDFLARE_REALTIME_URL;
    delete process.env.CLOUDFLARE_REALTIME_SECRET;
  });

  afterEach(() => {
    process.env.CLOUDFLARE_REALTIME_URL = prevUrl;
    process.env.CLOUDFLARE_REALTIME_SECRET = prevSecret;
    globalThis.fetch = prevFetch;
    vi.restoreAllMocks();
  });

  it('skips cleanly when unconfigured or targets are empty', async () => {
    expect(isRealtimeServerConfigured()).toBe(false);
    expect(
      await emitRealtimeEvent('u1', { type: 'follow_requests:changed', payload: { action: 'created' } }),
    ).toEqual({ ok: false, skipped: true });

    process.env.CLOUDFLARE_REALTIME_URL = 'https://realtime.example.com/';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'top-secret';
    expect(isRealtimeServerConfigured()).toBe(true);
    expect(
      await emitRealtimeEvent(['', '   '], { type: 'notification:read', payload: { all: true } }),
    ).toEqual({ ok: false, skipped: true });
  });

  it('sends bearer-authenticated single-target and deduplicated batch payloads', async () => {
    process.env.CLOUDFLARE_REALTIME_URL = 'https://realtime.example.com/';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'worker-secret-123';

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const single = await emitRealtimeEvent('u1', {
      type: 'notification:read',
      payload: { ids: ['n1'] },
    });
    expect(single).toEqual({ ok: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url1, init1] = fetchMock.mock.calls[0];
    expect(url1).toBe('https://realtime.example.com/emit');
    expect((init1?.headers as Record<string, string>).Authorization).toBe('Bearer worker-secret-123');
    expect(JSON.parse(init1?.body as string)).toEqual({
      userId: 'u1',
      event: { type: 'notification:read', payload: { ids: ['n1'] } },
    });

    await emitRealtimeEvent(['u1', 'u2', 'u1', ''], {
      type: 'notification:new',
      payload: { refresh: true },
    });
    const [, init2] = fetchMock.mock.calls[1];
    expect(JSON.parse(init2?.body as string)).toEqual({
      targets: ['u1', 'u2'],
      event: { type: 'notification:new', payload: { refresh: true } },
    });
  });

  it('never throws on non-200 responses or network failures', async () => {
    process.env.CLOUDFLARE_REALTIME_URL = 'https://realtime.example.com';
    process.env.CLOUDFLARE_REALTIME_SECRET = 'worker-secret-123';

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('err', { status: 503 })) as typeof fetch;
    expect(
      await emitRealtimeEvent('u1', { type: 'dm:delete', payload: { peerId: 'u2', messageId: 'm1' } }),
    ).toEqual({ ok: false, status: 503 });

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('network down')) as typeof fetch;
    expect(
      await emitRealtimeEvent('u1', { type: 'dm:delete', payload: { peerId: 'u2', messageId: 'm1' } }),
    ).toEqual({ ok: false });
  });
});

