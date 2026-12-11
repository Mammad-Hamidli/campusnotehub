'use client';

export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const iPadOs = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return /iPhone|iPad|iPod/.test(ua) || iPadOs;
}

export function isIosNonStandalone(): boolean {
  return isIosDevice() && !isStandalonePwa();
}

export function getLocationDeniedMessageKey(): string {
  if (isIosDevice()) return 'search.locationDeniedIos';
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) {
    return 'search.locationDeniedAndroid';
  }
  return 'search.locationDeniedDesktop';
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer as ArrayBuffer;
}

async function getReadyRegistration(
  timeoutMs = 3500,
  registerIfMissing = false,
): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  let existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing && registerIfMissing) {
    try {
      existing = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
    } catch {
      return null;
    }
  }
  if (!existing) return null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        window.setTimeout(() => resolve(existing ?? null), timeoutMs),
      ),
    ]);
  } catch {
    return existing ?? null;
  }
}

export type SubscribeResult =
  | { ok: true }
  | { ok: false; reason: 'unsupported' | 'ios_install_required' | 'denied' | 'no_sw' | 'no_vapid' | 'failed' };

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await getReadyRegistration(1200);
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

export async function subscribeToPush(): Promise<SubscribeResult> {
  if (isIosNonStandalone()) return { ok: false, reason: 'ios_install_required' };
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  if (!publicKey) return { ok: false, reason: 'no_vapid' };

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };

  const reg = await getReadyRegistration(3500, true);
  if (!reg) return { ok: false, reason: 'no_sw' };

  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { ok: false, reason: 'failed' };
    }
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      }),
    });
    return res.ok ? { ok: true } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function unsubscribeFromPush(): Promise<boolean> {
  const sub = await getCurrentPushSubscription();
  if (!sub) return true;
  const endpoint = sub.endpoint;
  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
  return sub.unsubscribe().catch(() => false);
}

export function clearPresentedNotifications(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  const clearReg = async (reg: ServiceWorkerRegistration) => {
    try {
      const list = await reg.getNotifications();
      for (const n of list) n.close();
    } catch {}
    try {
      reg.active?.postMessage({ type: 'CLEAR_NOTIFICATIONS' });
    } catch {}
  };

  try {
    navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_NOTIFICATIONS' });
  } catch {}

  navigator.serviceWorker.ready
    .then((reg) => clearReg(reg))
    .catch(() => {});

  if (typeof navigator.serviceWorker.getRegistrations === 'function') {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => clearReg(reg))))
      .catch(() => {});
  } else {
    navigator.serviceWorker
      .getRegistration('/')
      .then((reg) => (reg ? clearReg(reg) : undefined))
      .catch(() => {});
  }
}

export function clearAppBadge(): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
  if (typeof nav.clearAppBadge === 'function') {
    nav.clearAppBadge().catch(() => {});
  }
  clearPresentedNotifications();
}
