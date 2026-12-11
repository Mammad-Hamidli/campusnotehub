/**
 * Process-wide in-memory TTL cache for server-side Firestore reads.
 *
 * Stored on `globalThis` (matching `src/lib/firebase/admin.core.ts`) so
 * Next.js route bundles and hot reloads share the same cache entries rather
 * than creating isolated per-module caches.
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
  /** Set to false only in cache unit tests. Defaults to true. */
  bypassInTest?: boolean;
};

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

  const promise = loader()
    .then((value) => {
      if (map.size >= MAX_ENTRIES) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, { value, expiresAt: Date.now() + options.ttlMs });
      return value;
    })
    .finally(() => {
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
