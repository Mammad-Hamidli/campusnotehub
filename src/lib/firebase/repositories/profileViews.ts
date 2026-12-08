import { AccountStatus, NotificationType } from '@/lib/enums';
import { adminDb } from '../admin.core';
import { COLLECTIONS, SUBCOLLECTIONS } from '../collections';
import { docsToObjects, fromFirestore, forFirestore } from '../convert';
import { findUserById } from './users';
import { enqueueNotification } from '@/lib/notifications/dispatch';

export type ProfileViewRecord = {
  id: string;
  viewerId: string;
  targetId: string;
  lastViewedAt: Date;
  lastNotifiedAt: Date | null;
  count: number;
  createdAt: Date;
};

const THROTTLE_WINDOW_MS = 5 * 60_000;
const NOTIFY_WINDOW_MS = 24 * 60 * 60_000;

const profileViews = () => adminDb().collection(COLLECTIONS.profileViews);

/** Deterministic document id: one row per (viewer, target) pair. */
export function profileViewDocId(viewerId: string, targetId: string): string {
  return `${viewerId}_${targetId}`;
}

/** True when a recent write occurred within the throttle window. */
export function shouldThrottleProfileView(
  lastViewedAt: Date | null | undefined,
  now: Date,
  throttleMs = THROTTLE_WINDOW_MS,
): boolean {
  if (!lastViewedAt) return false;
  return now.getTime() - lastViewedAt.getTime() < throttleMs;
}

/** True when at least 24 hours have passed since the last notification for this pair. */
export function shouldNotifyProfileView(
  lastNotifiedAt: Date | null | undefined,
  now: Date,
  cooldownMs = NOTIFY_WINDOW_MS,
): boolean {
  if (!lastNotifiedAt) return true;
  return now.getTime() - lastNotifiedAt.getTime() >= cooldownMs;
}

async function isBlockedPair(a: string, b: string): Promise<boolean> {
  const db = adminDb();
  const [ab, ba] = await Promise.all([
    db.collection(SUBCOLLECTIONS.userBlocks(a)).doc(b).get(),
    db.collection(SUBCOLLECTIONS.userBlocks(b)).doc(a).get(),
  ]);
  return ab.exists || ba.exists;
}

/**
 * Records a profile view if eligible (not self, not blocked, viewer has
 * showProfileViews enabled, target is active) and notifies at most once per 24h.
 */
export async function recordProfileView(params: {
  viewerId: string;
  targetId: string;
  now?: Date;
}): Promise<{ recorded: boolean; notified: boolean }> {
  const { viewerId, targetId } = params;
  const now = params.now ?? new Date();
  if (!viewerId || !targetId || viewerId === targetId) {
    return { recorded: false, notified: false };
  }

  const [viewer, target, blocked] = await Promise.all([
    findUserById(viewerId),
    findUserById(targetId),
    isBlockedPair(viewerId, targetId),
  ]);

  if (blocked) return { recorded: false, notified: false };
  if (
    !viewer ||
    viewer.deletedAt ||
    viewer.accountStatus === AccountStatus.BANNED ||
    viewer.accountStatus === AccountStatus.DELETED ||
    viewer.profileIncomplete === true ||
    viewer.showProfileViews === false
  ) {
    return { recorded: false, notified: false };
  }

  if (
    !target ||
    target.deletedAt ||
    (target.accountStatus !== AccountStatus.ACTIVE && target.accountStatus !== AccountStatus.RESTRICTED) ||
    target.profileIncomplete === true
  ) {
    return { recorded: false, notified: false };
  }

  const ref = profileViews().doc(profileViewDocId(viewerId, targetId));
  const outcome = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists ? fromFirestore<Omit<ProfileViewRecord, 'id'>>(snap.data() ?? {}) : null;

    if (prev && shouldThrottleProfileView(prev.lastViewedAt, now)) {
      return { recorded: false, notified: false };
    }

    const notify = shouldNotifyProfileView(prev?.lastNotifiedAt, now);
    tx.set(
      ref,
      forFirestore({
        viewerId,
        targetId,
        lastViewedAt: now,
        lastNotifiedAt: notify ? now : (prev?.lastNotifiedAt ?? null),
        count: (typeof prev?.count === 'number' ? prev.count : 0) + 1,
        createdAt: prev?.createdAt ?? now,
      }),
    );
    return { recorded: true, notified: notify };
  });

  if (outcome.notified) {
    await enqueueNotification({
      userId: target.id,
      type: NotificationType.PROFILE_VIEW,
      titleKey: 'notifications.profileView.title',
      bodyKey: 'notifications.profileView.body',
      params: { actorId: viewer.id, actorNickname: viewer.nickname },
      linkUrl: `/u/${encodeURIComponent(viewer.nickname)}`,
    }).catch((err) => console.error('[profileView] notification failed', err));
  }

  return outcome;
}

/**
 * Lists recent profile viewers for `targetId`, newest first, with keyset
 * pagination on `lastViewedAt`.
 */
export async function listProfileViews(
  targetId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<{ items: ProfileViewRecord[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  let query = profileViews()
    .where('targetId', '==', targetId)
    .orderBy('lastViewedAt', 'desc');

  if (options.cursor) {
    const cursorDate = new Date(options.cursor);
    if (!Number.isNaN(cursorDate.getTime())) {
      query = query.startAfter(cursorDate);
    }
  }

  const snap = await query.limit(limit + 1).get();
  const hasMore = snap.docs.length > limit;
  const items = docsToObjects<ProfileViewRecord>(snap.docs.slice(0, limit)) as ProfileViewRecord[];
  const nextCursor =
    hasMore && items.length > 0 ? items[items.length - 1].lastViewedAt.toISOString() : null;

  return { items, nextCursor };
}
