import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUnnecessaryCache, formatBytes, inspectAppCache } from './storage-manager';
import { clearUserClientCache } from './client-swr';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

describe('storage-manager', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const localStorage = createMemoryStorage();
    const cachesStore = new Map<string, Map<string, Response>>();

    const caches = {
      async has(name: string) {
        return cachesStore.has(name);
      },
      async open(name: string) {
        if (!cachesStore.has(name)) cachesStore.set(name, new Map());
        const entries = cachesStore.get(name)!;
        return {
          async keys() {
            return [...entries.keys()].map((url) => ({ url }) as Request);
          },
          async match(req: Request | string) {
            const key = typeof req === 'string' ? req : req.url;
            return entries.get(key) ?? undefined;
          },
          async put(url: string, res: Response) {
            entries.set(url, res);
          },
        };
      },
      async delete(name: string) {
        return cachesStore.delete(name);
      },
    };

    vi.stubGlobal('window', { localStorage, caches });
    clearUserClientCache(true);
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      vi.unstubAllGlobals();
    } else {
      vi.stubGlobal('window', originalWindow);
    }
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.50 MB');
  });

  it('categorizes clearable cache entries and ignores protected keys', async () => {
    const { localStorage, caches } = window as unknown as {
      localStorage: Storage;
      caches: { open(name: string): Promise<{ put(url: string, res: Response): Promise<void> }> };
    };

    localStorage.setItem('cnh_biometric_cred', '{"credentialId":"abc"}');
    localStorage.setItem('cnh_biometric_lock', '1');
    localStorage.setItem('campusnotehub:sidebar-collapsed', '1');
    localStorage.setItem('cnh:v1:u:u1:feed:p1:all', JSON.stringify({ value: [1, 2, 3], fetchedAt: Date.now() }));
    localStorage.setItem('cnh:v1:u:u1:notifications:all', JSON.stringify({ value: [], fetchedAt: Date.now() }));
    localStorage.setItem('cnh:v1:u:u1:messages:inbox', JSON.stringify({ value: [], fetchedAt: Date.now() }));

    const media = await caches.open('cnh-media-v1');
    await media.put('/api/media/1', new Response('hello', { headers: { 'content-length': '2048' } }));

    const offline = await caches.open('cnh-offline-test');
    await offline.put('/__offline', new Response('offline', { headers: { 'content-length': '9999' } }));

    const summary = await inspectAppCache();
    expect(summary.totalItems).toBe(4);
    expect(summary.categories.find((c) => c.id === 'media')?.bytes).toBe(2048);
    expect(summary.categories.find((c) => c.id === 'feed')?.items).toBe(1);
    expect(summary.categories.find((c) => c.id === 'notifications')?.items).toBe(1);
    expect(summary.categories.find((c) => c.id === 'messages')?.items).toBe(1);
    expect(summary.categories.find((c) => c.id === 'other')?.items).toBe(0);
  });

  it('clears only unnecessary caches while preserving protected data', async () => {
    const { localStorage, caches } = window as unknown as {
      localStorage: Storage;
      caches: {
        has(name: string): Promise<boolean>;
        open(name: string): Promise<{ put(url: string, res: Response): Promise<void> }>;
      };
    };

    localStorage.setItem('cnh_biometric_cred', '{"credentialId":"keep-me"}');
    localStorage.setItem('cnh_biometric_lock', '1');
    localStorage.setItem('campusnotehub:sidebar-collapsed', '1');
    localStorage.setItem('cnh:v1:u:u1:feed:p1:all', JSON.stringify({ value: [1], fetchedAt: Date.now() }));
    localStorage.setItem('cnh:v1:u:u1:messages:inbox', JSON.stringify({ value: [], fetchedAt: Date.now() }));

    const media = await caches.open('cnh-media-v1');
    await media.put('/api/media/1', new Response('x', { headers: { 'content-length': '1024' } }));
    const offline = await caches.open('cnh-offline-test');
    await offline.put('/__offline', new Response('ok', { headers: { 'content-length': '500' } }));

    const result = await clearUnnecessaryCache();
    expect(result.clearedItems).toBe(3);

    expect(localStorage.getItem('cnh_biometric_cred')).toBe('{"credentialId":"keep-me"}');
    expect(localStorage.getItem('cnh_biometric_lock')).toBe('1');
    expect(localStorage.getItem('campusnotehub:sidebar-collapsed')).toBe('1');
    expect(localStorage.getItem('cnh:v1:u:u1:feed:p1:all')).toBeNull();
    expect(localStorage.getItem('cnh:v1:u:u1:messages:inbox')).toBeNull();
    expect(await caches.has('cnh-media-v1')).toBe(false);
    expect(await caches.has('cnh-offline-test')).toBe(true);
  });
});
