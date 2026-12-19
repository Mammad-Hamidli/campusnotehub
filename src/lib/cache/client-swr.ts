'use client';

/**
 * Lightweight client-side Stale-While-Revalidate (SWR) cache with:
 * - In-memory Map + optional `localStorage` persistence across reloads
 * - Structured, versioned, user-scoped keys (`cnh:v1:<scope>:<key>`)
 * - Concurrent in-flight request deduplication
 * - Explicit invalidation & account-switch/logout cleanup
 */

const CACHE_PREFIX = 'cnh:v1:';
const USER_SCOPE_PREFIX = `${CACHE_PREFIX}u:`;
const MAX_MEM_ENTRIES = 200;

type StoredEntry<T> = {
  value: T;
  fetchedAt: number;
};

const memCache = new Map<string, StoredEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

export type ClientSwrOptions<T> = {
  /** Logical cache key (without version prefix). */
  key: string;
  /** Scope: `'public'` for shared reference data, or `'user:<id>'` for user-scoped data. */
  scope?: 'public' | `user:${string}`;
  /** Freshness window in ms: within this age, no network fetch is triggered. */
  ttlMs: number;
  /** Stale-while-revalidate window in ms: return stale value immediately and revalidate in background. */
  swrMs?: number;
  /** Whether to persist to localStorage (default true). */
  persist?: boolean;
  /** Fetcher function. Receives an AbortSignal (note: shared in-flight fetches are not aborted by one consumer). */
  fetcher: () => Promise<T>;
  /** Called if background revalidation resolves with fresh data. */
  onUpdate?: (value: T) => void;
};

function fullKey(key: string, scope: 'public' | `user:${string}` = 'public'): string {
  const scopePart = scope === 'public' ? 'public' : `u:${scope.slice(5)}`;
  return `${CACHE_PREFIX}${scopePart}:${key}`;
}

function readStored<T>(storageKey: string, persist: boolean): StoredEntry<T> | null {
  const mem = memCache.get(storageKey) as StoredEntry<T> | undefined;
  if (mem) return mem;
  if (!persist || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEntry<T>;
    if (parsed && typeof parsed.fetchedAt === 'number' && 'value' in parsed) {
      memCache.set(storageKey, parsed);
      return parsed;
    }
  } catch {
    // Ignore corrupt or unavailable localStorage
  }
  return null;
}

function writeStored<T>(storageKey: string, value: T, persist: boolean): StoredEntry<T> {
  const entry: StoredEntry<T> = { value, fetchedAt: Date.now() };
  if (memCache.size >= MAX_MEM_ENTRIES) {
    const oldest = memCache.keys().next().value;
    if (oldest !== undefined) memCache.delete(oldest);
  }
  memCache.set(storageKey, entry);
  if (persist && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(entry));
    } catch {
      // Ignore quota or private-mode errors
    }
  }
  return entry;
}

function runSingleFlight<T>(storageKey: string, persist: boolean, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(storageKey) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fetcher()
    .then((value) => {
      writeStored(storageKey, value, persist);
      return value;
    })
    .finally(() => {
      if (inFlight.get(storageKey) === promise) {
        inFlight.delete(storageKey);
      }
    });

  inFlight.set(storageKey, promise);
  return promise;
}

/**
 * Fetches with SWR semantics:
 * 1. If fresh (< `ttlMs`), returns cached value with 0 network calls.
 * 2. If stale (< `ttlMs + swrMs`), returns cached value immediately and revalidates in background (calling `onUpdate`).
 * 3. Otherwise, awaits deduplicated network fetch and returns fresh value.
 */
export async function fetchWithSwr<T>(options: ClientSwrOptions<T>): Promise<T> {
  const persist = options.persist ?? true;
  const swrMs = options.swrMs ?? 0;
  const storageKey = fullKey(options.key, options.scope);
  const now = Date.now();

  const cached = readStored<T>(storageKey, persist);
  if (cached) {
    const age = now - cached.fetchedAt;
    if (age <= options.ttlMs) {
      return cached.value;
    }
    if (swrMs > 0 && age <= options.ttlMs + swrMs) {
      void runSingleFlight(storageKey, persist, options.fetcher)
        .then((fresh) => {
          options.onUpdate?.(fresh);
        })
        .catch(() => {});
      return cached.value;
    }
  }

  return runSingleFlight(storageKey, persist, options.fetcher);
}

/**
 * Reads a cached value synchronously without invoking a fetcher.
 * Returns null if missing or older than `maxAgeMs` (when provided).
 */
export function peekClientCache<T>(
  key: string,
  scope: 'public' | `user:${string}` = 'public',
  maxAgeMs?: number,
): T | null {
  const cached = readStored<T>(fullKey(key, scope), true);
  if (!cached) return null;
  if (maxAgeMs !== undefined && Date.now() - cached.fetchedAt > maxAgeMs) {
    return null;
  }
  return cached.value;
}

/**
 * Seeds the client SWR cache (e.g. from SSR-hydrated initial props) so
 * subsequent reads and mount effects hit immediately with 0 network calls.
 */
export function seedClientCache<T>(
  key: string,
  value: T,
  scope: 'public' | `user:${string}` = 'public',
  persist = true,
): void {
  writeStored(fullKey(key, scope), value, persist);
}

/**
 * Invalidates a specific key (or prefix) from memory and localStorage.
 */
export function invalidateClientCache(key: string, scope: 'public' | `user:${string}` = 'public'): void {
  const storageKey = fullKey(key, scope);
  memCache.delete(storageKey);
  inFlight.delete(storageKey);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Clears all user-scoped cached entries (e.g. on logout or account switch).
 * Public reference data (e.g. university list) is preserved unless `includePublic` is true.
 */
export function clearUserClientCache(includePublic = false): void {
  const prefix = includePublic ? CACHE_PREFIX : USER_SCOPE_PREFIX;
  for (const k of memCache.keys()) {
    if (k.startsWith(prefix)) memCache.delete(k);
  }
  for (const k of inFlight.keys()) {
    if (k.startsWith(prefix)) inFlight.delete(k);
  }
  if (typeof window !== 'undefined') {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) toRemove.push(k);
      }
      for (const k of toRemove) window.localStorage.removeItem(k);
    } catch {
      // Ignore storage errors
    }
  }
}
