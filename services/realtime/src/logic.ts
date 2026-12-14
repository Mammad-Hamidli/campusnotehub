export interface SlidingWindowOutcome {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
  nextHits: number[];
}

/**
 * Pure sliding-window evaluation matching src/lib/security/ratelimit.ts.
 * Filters expired hits, checks `limit`, and optionally appends `now`.
 */
export function computeSlidingWindow(
  storedHits: readonly number[],
  now: number,
  limit: number,
  windowMs: number,
  consume: boolean,
): SlidingWindowOutcome {
  const cutoff = now - windowMs;
  const active = storedHits.filter((ts) => ts > cutoff);

  if (active.length >= limit) {
    const oldest = Math.min(...active);
    return {
      ok: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      nextHits: active,
    };
  }

  const nextHits = consume ? [...active, now] : active;
  return {
    ok: true,
    remaining: Math.max(0, limit - nextHits.length),
    retryAfterSeconds: 0,
    nextHits,
  };
}

/** Constant-time string comparison for bearer secrets. */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const len = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < len; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export interface WebSocketAuthCandidate {
  token: string;
  mode: 'ws' | 'cookie';
  subprotocol?: string;
}

const WS_TOKEN_PREFIX = 'cnh.tok.';
const WS_VERSION_PROTOCOL = 'cnh.v1';

/**
 * Extracts a JWT from Sec-WebSocket-Protocol (`cnh.tok.<jwt>`) or the `CH_AT`
 * cookie. Intentionally ignores URL query strings so tokens are never logged.
 */
export function extractWebSocketAuth(headers: Headers): WebSocketAuthCandidate | null {
  const protocolHeader = headers.get('sec-websocket-protocol');
  if (protocolHeader) {
    const parts = protocolHeader
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const hasVersion = parts.includes(WS_VERSION_PROTOCOL);
    const tokPart = parts.find((p) => p.startsWith(WS_TOKEN_PREFIX));
    if (tokPart) {
      const token = tokPart.slice(WS_TOKEN_PREFIX.length).trim();
      if (token.length > 0 && token.length <= 4096) {
        return {
          token,
          mode: 'ws',
          subprotocol: hasVersion ? WS_VERSION_PROTOCOL : undefined,
        };
      }
    }
  }

  const cookieHeader = headers.get('cookie');
  if (cookieHeader) {
    for (const entry of cookieHeader.split(';')) {
      const idx = entry.indexOf('=');
      if (idx === -1) continue;
      const name = entry.slice(0, idx).trim();
      if (name === 'CH_AT') {
        const value = decodeURIComponent(entry.slice(idx + 1).trim());
        if (value.length > 0 && value.length <= 4096) {
          return { token: value, mode: 'cookie' };
        }
      }
    }
  }

  return null;
}

export type ClientWsMessage =
  | { type: 'ping' }
  | { type: 'dm:typing'; peerId: string; typing: boolean };

const PEER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_WS_PAYLOAD_BYTES = 2048;

/** Validates inbound client WebSocket frames. */
export function validateClientWsMessage(raw: string): ClientWsMessage | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_WS_PAYLOAD_BYTES) {
    return null;
  }
  if (raw === 'ping') return { type: 'ping' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const obj = parsed as Record<string, unknown>;
  if (obj.type === 'ping') return { type: 'ping' };
  if (
    obj.type === 'dm:typing' &&
    typeof obj.peerId === 'string' &&
    PEER_ID_PATTERN.test(obj.peerId) &&
    typeof obj.typing === 'boolean'
  ) {
    return { type: 'dm:typing', peerId: obj.peerId, typing: obj.typing };
  }

  return null;
}

