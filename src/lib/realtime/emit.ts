import { afterResponse } from '@/lib/after-response';
import type { EmitRequestBody, RealtimeEvent } from './types';

const EMIT_TIMEOUT_MS = 1500;

function getRealtimeBaseUrl(): string | null {
  const url = process.env.CLOUDFLARE_REALTIME_URL?.trim();
  return url ? url.replace(/\/+$/, '') : null;
}

function getRealtimeSecret(): string | null {
  const secret = process.env.CLOUDFLARE_REALTIME_SECRET?.trim();
  return secret || null;
}

/** True when Cloudflare realtime emission credentials are configured. */
export function isRealtimeServerConfigured(): boolean {
  return Boolean(getRealtimeBaseUrl() && getRealtimeSecret());
}

function normalizeTargets(userIds: string | string[]): string[] {
  const raw = Array.isArray(userIds) ? userIds : [userIds];
  return Array.from(new Set(raw.map((id) => id.trim()).filter(Boolean)));
}

export type EmitResult = {
  ok: boolean;
  skipped?: boolean;
  status?: number;
};

/**
 * Sends a realtime event to the Cloudflare Worker for one or more users.
 * Never throws: transient Worker/network failures must not break Firestore writes.
 */
export async function emitRealtimeEvent(
  userIds: string | string[],
  event: RealtimeEvent,
): Promise<EmitResult> {
  const baseUrl = getRealtimeBaseUrl();
  const secret = getRealtimeSecret();
  const targets = normalizeTargets(userIds);
  if (!baseUrl || !secret || targets.length === 0) {
    return { ok: false, skipped: true };
  }

  const body: EmitRequestBody =
    targets.length === 1 ? { userId: targets[0], event } : { targets, event };

  try {
    const res = await fetch(`${baseUrl}/emit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(EMIT_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    return { ok: true, status: res.status };
  } catch {
    return { ok: false };
  }
}

/**
 * Schedules a non-blocking realtime broadcast via Next.js afterResponse().
 * Safe no-op when Cloudflare realtime is unconfigured or targets is empty.
 */
export function emitRealtimeAsync(userIds: string | string[], event: RealtimeEvent): void {
  const targets = normalizeTargets(userIds);
  if (!isRealtimeServerConfigured() || targets.length === 0) return;

  afterResponse('realtime:emit', async () => {
    await emitRealtimeEvent(targets, event);
  });
}

