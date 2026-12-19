/**
 * The PWA service worker, served dynamically so its bytes change on EVERY
 * deploy (the build id is embedded). Browsers - Android Chrome and iOS Safari
 * alike - re-fetch this URL on launch and compare bytes; a difference installs
 * the new worker, which takes over at once (skipWaiting + claim) and tells
 * open pages to reload. That is how already-installed apps pick up updates.
 *
 * It deliberately caches no app pages or API responses: the app is
 * authenticated and always served fresh from the network. It only supplies an
 * offline fallback page so a launch without signal does not show a browser error.
 */
export const dynamic = 'force-dynamic';

const script = (buildId: string) => `/* campusnotehub service worker - build ${buildId} */
const BUILD = ${JSON.stringify(buildId)};
const CACHE = 'cnh-offline-' + BUILD;
const STATIC_CACHE = 'cnh-static-' + BUILD;
const MEDIA_CACHE = 'cnh-media-v1';
const SHARE_CACHE = 'cnh-share-target-v1';
const MAX_MEDIA_ENTRIES = 400;
const OFFLINE_HTML = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;margin:0;background:#0B0D16;color:#fff}button{margin-top:16px;padding:10px 20px;border:0;border-radius:999px;font-size:16px}</style></head><body><div><h1>You are offline</h1><p>Check your connection and try again.</p><button onclick="location.reload()">Retry</button></div></body></html>';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then(async (c) => {
      await c.put('/__offline', new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
      await c.add('/icons/icon-192.png').catch(() => {});
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== CACHE && k !== STATIC_CACHE && k !== MEDIA_CACHE && k !== SHARE_CACHE)
        .map((k) => caches.delete(k)),
    );
    if (self.registration.navigationPreload) {
      await self.registration.navigationPreload.enable().catch(() => {});
    }
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.postMessage({ type: 'CNH_UPDATED', build: BUILD }));
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'CLEAR_NOTIFICATIONS') {
    event.waitUntil(
      self.registration.getNotifications().then((list) => list.forEach((n) => n.close())),
    );
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname === '/dashboard' &&
    url.searchParams.get('share') === '1'
  ) {
    event.respondWith((async () => {
      try {
        const form = await event.request.formData();
        const parts = ['title', 'text', 'url']
          .map((key) => {
            const v = form.get(key);
            return typeof v === 'string' ? v.trim() : '';
          })
          .filter(Boolean);
        const media = form.get('media');
        const hasImage = Boolean(
          media && typeof media === 'object' && 'type' in media && typeof media.type === 'string' && media.type.startsWith('image/'),
        );
        const cache = await caches.open(SHARE_CACHE);
        await cache.put(
          '/__shared-payload',
          new Response(
            JSON.stringify({
              text: parts.join('\\n'),
              hasImage,
              fileName: hasImage && 'name' in media && typeof media.name === 'string' ? media.name : 'shared.jpg',
              fileType: hasImage ? media.type : 'image/jpeg',
            }),
            { headers: { 'Content-Type': 'application/json' } },
          ),
        );
        if (hasImage) {
          await cache.put(
            '/__shared-image',
            new Response(media, { headers: { 'Content-Type': media.type || 'image/jpeg' } }),
          );
        } else {
          await cache.delete('/__shared-image');
        }
      } catch {}
      return Response.redirect('/dashboard?compose=1&shared=1', 303);
    })());
    return;
  }
  if (url.origin === self.location.origin && url.pathname === '/icons/icon-192.png') {
    event.respondWith(
      caches.match('/icons/icon-192.png').then((cached) => cached || fetch(event.request)),
    );
    return;
  }
  if (event.request.method === 'GET' && url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) {
        event.waitUntil(cache.put(event.request, response.clone()));
      }
      return response;
    })());
    return;
  }
  if (event.request.method === 'GET' && url.origin === self.location.origin && url.pathname.startsWith('/api/media/')) {
    event.respondWith((async () => {
      const cache = await caches.open(MEDIA_CACHE);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) {
        const clone = response.clone();
        event.waitUntil((async () => {
          await cache.put(event.request, clone);
          const keys = await cache.keys();
          if (keys.length > MAX_MEDIA_ENTRIES) {
            await Promise.all(keys.slice(0, keys.length - MAX_MEDIA_ENTRIES).map((k) => cache.delete(k)));
          }
        })());
      }
      return response;
    })());
    return;
  }
  if (event.request.mode !== 'navigate') return;
  event.respondWith((async () => {
    try {
      const preload = await event.preloadResponse;
      if (preload) return preload;
      return await fetch(event.request);
    } catch {
      return (await caches.match('/__offline')) || Response.error();
    }
  })());
});

self.addEventListener('push', (event) => {
  let payload = { title: 'CampusNoteHub', body: '', url: '/notifications', tag: 'campusnotehub', icon: '/icons/icon-192.png', badge: null };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'CampusNoteHub',
          body: typeof parsed.body === 'string' ? parsed.body : '',
          url: typeof parsed.url === 'string' && parsed.url ? parsed.url : '/notifications',
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : 'campusnotehub',
          icon: typeof parsed.icon === 'string' && parsed.icon ? parsed.icon : '/icons/icon-192.png',
          badge: typeof parsed.badge === 'number' ? parsed.badge : null,
        };
      }
    } catch {
      payload.body = event.data.text() || '';
    }
  }

  event.waitUntil((async () => {
    await self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: '/icons/icon-192.png',
      vibrate: [100, 50, 100],
      tag: payload.tag,
      renotify: Boolean(payload.tag),
      data: { url: payload.url },
    });
    if (typeof payload.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator) {
      try {
        if (payload.badge > 0) await self.navigator.setAppBadge(payload.badge);
        else if ('clearAppBadge' in self.navigator) await self.navigator.clearAppBadge();
      } catch {}
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/notifications';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil((async () => {
    const existing = await self.registration.getNotifications().catch(() => []);
    existing.forEach((n) => n.close());
    if (self.navigator && 'clearAppBadge' in self.navigator) {
      try { await self.navigator.clearAppBadge(); } catch {}
    }
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.focus();
        if ('navigate' in client && client.url !== targetUrl) {
          try { await client.navigate(targetUrl); } catch {}
        }
        return;
      }
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});
`;

export function GET() {
  const buildId = process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev';
  return new Response(script(buildId), {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/',
    },
  });
}
