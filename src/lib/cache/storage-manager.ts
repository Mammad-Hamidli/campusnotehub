'use client';

import { CACHE_PREFIX, clearUserClientCache } from './client-swr';

export type CacheCategoryId = 'media' | 'feed' | 'notifications' | 'messages' | 'other';

export type CacheCategoryInfo = {
  id: CacheCategoryId;
  items: number;
  bytes: number;
};

export type CacheSummary = {
  totalBytes: number;
  totalItems: number;
  categories: CacheCategoryInfo[];
};

/**
 * Only non-essential, re-fetchable caches are listed and cleared here.
 * Session cookies, biometric credentials (`cnh_biometric_*`), theme, locale,
 * sidebar preference, and SW offline/static shell (`cnh-offline-*`, `cnh-static-*`)
 * are NEVER touched.
 */
export const CLEARABLE_CACHE_NAMES = ['cnh-media-v1', 'cnh-share-target-v1'] as const;
const MAX_MEDIA_SIZE_SAMPLES = 250;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

function categorizeLocalKey(key: string): CacheCategoryId {
  if (key.includes(':notifications:')) return 'notifications';
  if (key.includes(':messages:')) return 'messages';
  if (key.includes(':feed:') || key.includes(':stories') || key.includes(':dashboard:')) return 'feed';
  return 'other';
}

export async function inspectAppCache(): Promise<CacheSummary> {
  const buckets = new Map<CacheCategoryId, { items: number; bytes: number }>([
    ['media', { items: 0, bytes: 0 }],
    ['feed', { items: 0, bytes: 0 }],
    ['notifications', { items: 0, bytes: 0 }],
    ['messages', { items: 0, bytes: 0 }],
    ['other', { items: 0, bytes: 0 }],
  ]);

  if (typeof window !== 'undefined') {
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key || !key.startsWith(CACHE_PREFIX)) continue;
        const raw = window.localStorage.getItem(key) ?? '';
        const cat = categorizeLocalKey(key);
        const bucket = buckets.get(cat)!;
        bucket.items += 1;
        bucket.bytes += (key.length + raw.length) * 2;
      }
    } catch {
      // Ignore unavailable localStorage
    }

    if (typeof window.caches !== 'undefined') {
      for (const name of CLEARABLE_CACHE_NAMES) {
        try {
          const exists = await window.caches.has(name);
          if (!exists) continue;
          const cache = await window.caches.open(name);
          const requests = await cache.keys();
          const bucket = buckets.get(name === 'cnh-media-v1' ? 'media' : 'other')!;
          bucket.items += requests.length;

          const sample = requests.slice(0, MAX_MEDIA_SIZE_SAMPLES);
          let sampledBytes = 0;
          await Promise.all(
            sample.map(async (req) => {
              try {
                const res = await cache.match(req);
                if (!res) return;
                const lenHeader = res.headers.get('content-length');
                if (lenHeader) {
                  const parsed = Number(lenHeader);
                  if (Number.isFinite(parsed) && parsed > 0) {
                    sampledBytes += parsed;
                    return;
                  }
                }
                const blob = await res.blob();
                sampledBytes += blob.size;
              } catch {
                // Skip unreadable entry
              }
            }),
          );

          if (requests.length > sample.length && sample.length > 0) {
            bucket.bytes += Math.round((sampledBytes / sample.length) * requests.length);
          } else {
            bucket.bytes += sampledBytes;
          }
        } catch {
          // Ignore unavailable Cache Storage entries
        }
      }
    }
  }

  const categories: CacheCategoryInfo[] = [];
  let totalBytes = 0;
  let totalItems = 0;

  for (const id of ['media', 'feed', 'notifications', 'messages', 'other'] as const) {
    const bucket = buckets.get(id)!;
    totalBytes += bucket.bytes;
    totalItems += bucket.items;
    categories.push({ id, items: bucket.items, bytes: bucket.bytes });
  }

  return { totalBytes, totalItems, categories };
}

export async function clearUnnecessaryCache(): Promise<{ clearedBytes: number; clearedItems: number }> {
  const before = await inspectAppCache();

  // Wipes only cnh:v1:* SWR keys and in-memory map; never touches auth/biometrics/theme/locale.
  clearUserClientCache(true);

  // Deletes only clearable media/share caches; keeps cnh-offline-* and cnh-static-* intact.
  if (typeof window !== 'undefined' && typeof window.caches !== 'undefined') {
    await Promise.all(
      CLEARABLE_CACHE_NAMES.map((name) => window.caches.delete(name).catch(() => false)),
    );
  }

  return { clearedBytes: before.totalBytes, clearedItems: before.totalItems };
}
