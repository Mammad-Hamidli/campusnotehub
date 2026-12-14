import { describe, expect, it } from 'vitest';
import {
  computeSlidingWindow,
  extractWebSocketAuth,
  timingSafeEqualStrings,
  validateClientWsMessage,
} from '../../../services/realtime/src/logic';

describe('Cloudflare Worker realtime & rate-limit pure logic', () => {
  it('computes sliding window consumption, blocking with retryAfter, peek, and expiration', () => {
    const t0 = 10_000;
    const windowMs = 60_000;

    const r1 = computeSlidingWindow([], t0, 2, windowMs, true);
    expect(r1).toEqual({ ok: true, remaining: 1, retryAfterSeconds: 0, nextHits: [10_000] });

    const r2 = computeSlidingWindow(r1.nextHits, t0 + 1_000, 2, windowMs, true);
    expect(r2).toEqual({ ok: true, remaining: 0, retryAfterSeconds: 0, nextHits: [10_000, 11_000] });

    // 3rd call blocked; oldest hit expires at 70_000ms -> 58s remaining from t0 + 12_000
    const r3 = computeSlidingWindow(r2.nextHits, t0 + 12_000, 2, windowMs, true);
    expect(r3.ok).toBe(false);
    expect(r3.remaining).toBe(0);
    expect(r3.retryAfterSeconds).toBe(48);
    expect(r3.nextHits).toEqual([10_000, 11_000]);

    // Peek does not mutate nextHits
    const peeked = computeSlidingWindow([10_000], t0 + 2_000, 2, windowMs, false);
    expect(peeked).toEqual({ ok: true, remaining: 1, retryAfterSeconds: 0, nextHits: [10_000] });

    // Once oldest hit falls outside window, slot frees up (now 2 hits active -> remaining 0)
    const afterExpiry = computeSlidingWindow([10_000, 11_000], t0 + windowMs + 1, 2, windowMs, true);
    expect(afterExpiry).toEqual({ ok: true, remaining: 0, retryAfterSeconds: 0, nextHits: [11_000, 70_001] });
  });

  it('compares bearer secrets in constant time', () => {
    expect(timingSafeEqualStrings('secret-abc', 'secret-abc')).toBe(true);
    expect(timingSafeEqualStrings('secret-abc', 'secret-abd')).toBe(false);
    expect(timingSafeEqualStrings('short', 'much-longer')).toBe(false);
  });

  it('extracts WebSocket auth from Sec-WebSocket-Protocol or CH_AT cookie without query params', () => {
    const hProto = new Headers({
      'sec-websocket-protocol': 'cnh.v1, cnh.tok.eyJhbGciOiJFZERTQSJ9.abc.def',
    });
    expect(extractWebSocketAuth(hProto)).toEqual({
      token: 'eyJhbGciOiJFZERTQSJ9.abc.def',
      mode: 'ws',
      subprotocol: 'cnh.v1',
    });

    const hCookie = new Headers({
      cookie: 'foo=1; CH_AT=cookie-jwt-value; other=2',
    });
    expect(extractWebSocketAuth(hCookie)).toEqual({
      token: 'cookie-jwt-value',
      mode: 'cookie',
    });

    expect(extractWebSocketAuth(new Headers())).toBeNull();
  });

  it('validates ping and dm:typing client frames and rejects oversized or malformed frames', () => {
    expect(validateClientWsMessage(JSON.stringify({ type: 'ping' }))).toEqual({ type: 'ping' });
    expect(
      validateClientWsMessage(JSON.stringify({ type: 'dm:typing', peerId: 'user_42', typing: true })),
    ).toEqual({ type: 'dm:typing', peerId: 'user_42', typing: true });

    expect(validateClientWsMessage('')).toBeNull();
    expect(validateClientWsMessage('x'.repeat(2049))).toBeNull();
    expect(validateClientWsMessage('not-json')).toBeNull();
    expect(
      validateClientWsMessage(JSON.stringify({ type: 'dm:typing', peerId: '../bad', typing: true })),
    ).toBeNull();
    expect(
      validateClientWsMessage(JSON.stringify({ type: 'unknown', peerId: 'u1' })),
    ).toBeNull();
  });
});
