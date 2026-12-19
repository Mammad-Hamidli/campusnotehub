/**
 * Process-wide multi-tier TTL cache for server-side Firestore reads.
 *
 * - L1: `globalThis` in-memory Map (shared across Next.js route bundles and
 *   hot reloads within one serverless instance).
 * - L2 (optional): Upstash Redis REST API, activated automatically when both
 *   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set. Only
 *   JSON-serializable entries that opt in with `shared: true` use L2.
 *
 * Disabled automatically under `VITEST` unless `bypassInTest: false` is passed,
 * so existing test suites that mutate `fakeFirestore` directly never read
 * stale cached values.
 */

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

type CacheStore = Map<string, CacheEntry<unknown>>;
type InFlightStore = Map<string, Promise<unknown>>;

const globalForCache = globalThis as typeof globalThis & {
  __campusnotehubServerCache?: CacheStore;
  __campusnotehubServerInFlight?: InFlightStore;
};

const MAX_ENTRIES = 500;
const REDIS_PREFIX = 'cnh:v1:';
const REDIS_TIMEOUT_MS = 1500;

type RedisConfig = {
  url: string;
  token: string;
};

function readRedisConfig(): RedisConfig | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '') ?? '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? '';
  if (!url || !token || !url.startsWith('https://')) return null;
  return { url, token };
}

async function redisGet<T>(key: string, config: RedisConfig): Promise<{ hit: true; value: T } | { hit: false }> {
  try {
    const response = await fetch(`${config.url}/get/${encodeURIComponent(REDIS_PREFIX + key)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
    });
    if (!response.ok) return { hit: false };
    const body = (await response.json()) as { result?: string | null };
    if (typeof body?.result !== 'string') return { hit: false };
    return { hit: true, value: JSON.parse(body.result) as T };
  } catch {
    return { hit: false };
  }
}

async function redisSet<T>(key: string, value: T, ttlMs: number, config: RedisConfig): Promise<void> {
  const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
  try {
    await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['SET', REDIS_PREFIX + key, JSON.stringify(value), 'EX', String(ttlSeconds)]),
      cache: 'no-store',
      signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
    });
  } catch {
    // Best-effort L2 write-through; never fail the request.
  }
}

async function redisDel(key: string, config: RedisConfig): Promise<void> {
  try {
    await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['DEL', REDIS_PREFIX + key]),
      cache: 'no-store',
      signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
    });
  } catch {
    // Best-effort L2 invalidation.
  }
}

function store(): CacheStore {
  globalForCache.__campusnotehubServerCache ??= new Map();
  return globalForCache.__campusnotehubServerCache;
}

function inFlight(): InFlightStore {
  globalForCache.__campusnotehubServerInFlight ??= new Map();
  return globalForCache.__campusnotehubServerInFlight;
}

export type ServerCacheOptions = {
  /** Time-to-live in milliseconds. */
  ttlMs: number;
  /**
   * When true and Upstash Redis env vars are configured, share this entry across
   * serverless instances via L2 Redis. Only enable for pure JSON-serializable payloads.
   */
  shared?: boolean;
  /** Set to false only in cache unit tests. Defaults to true. */
  bypassInTest?: boolean;
};

function writeL1<T>(map: CacheStore, key: string, value: T, ttlMs: number): void {
  if (map.size >= MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * Populates a single L1 entry directly (used by batched loaders like findUsersByIds).
 */
export function setServerCache<T>(key: string, value: T, ttlMs: number, bypassInTest = true): void {
  if (bypassInTest && process.env.VITEST) return;
  writeL1(store(), key, value, ttlMs);
}

/**
 * Returns a cached value if fresh, or runs `loader` (deduplicating concurrent
 * in-flight calls for the same key) and caches the resolved result.
 * Rejected promises are never cached.
 */
export async function getOrLoadServerCache<T>(
  key: string,
  loader: () => Promise<T>,
  options: ServerCacheOptions,
): Promise<T> {
  const bypass = options.bypassInTest ?? true;
  if (bypass && process.env.VITEST) {
    return loader();
  }

  const map = store();
  const now = Date.now();
  const hit = map.get(key) as CacheEntry<T> | undefined;
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  const pending = inFlight();
  const existing = pending.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const redis = options.shared ? readRedisConfig() : null;

  const promise = (async () => {
    if (redis) {
      const l2 = await redisGet<T>(key, redis);
      if (l2.hit) {
        writeL1(map, key, l2.value, options.ttlMs);
        return l2.value;
      }
    }

    const value = await loader();
    writeL1(map, key, value, options.ttlMs);
    if (redis) {
      void redisSet(key, value, options.ttlMs, redis);
    }
    return value;
  })().finally(() => {
    if (pending.get(key) === promise) {
      pending.delete(key);
    }
  });

  pending.set(key, promise);
  return promise;
}

/**
 * Peek a fresh cached value without invoking a loader.
 */
export function peekServerCache<T>(key: string, bypassInTest = true): T | undefined {
  if (bypassInTest && process.env.VITEST) return undefined;
  const hit = store().get(key) as CacheEntry<T> | undefined;
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    store().delete(key);
    return undefined;
  }
  return hit.value;
}

/**
 * Invalidates an exact key or all keys starting with `keyPrefix`.
 */
export function invalidateServerCache(keyOrPrefix: string, options?: { prefix?: boolean }): void {
  const map = store();
  const pending = inFlight();
  if (!options?.prefix) {
    map.delete(keyOrPrefix);
    pending.delete(keyOrPrefix);
    const redis = readRedisConfig();
    if (redis) void redisDel(keyOrPrefix, redis);
    return;
  }
  for (const k of map.keys()) {
    if (k.startsWith(keyOrPrefix)) map.delete(k);
  }
  for (const k of pending.keys()) {
    if (k.startsWith(keyOrPrefix)) pending.delete(k);
  }
}

export function clearAllServerCache(): void {
  store().clear();
  inFlight().clear();
}
