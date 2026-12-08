import { NotificationType } from '@/lib/enums';
import { adminDb } from '../admin.core';
import { COLLECTIONS, SUBCOLLECTIONS } from '../collections';
import { forFirestore, fromFirestore } from '../convert';
import { enqueueNotification } from '@/lib/notifications/dispatch';

/**
 * Returns the version key used to scope avatar likes to the current avatar.
 * Falls back to `avatarUrl` for accounts created before `avatarVersion` existed.
 */
export function avatarVersionFor(user: {
  avatarUrl: string | null;
  avatarVersion?: string | null;
}): string | null {
  if (!user.avatarUrl) return null;
  return user.avatarVersion || user.avatarUrl;
}

async function isBlockedPair(a: string, b: string): Promise<boolean> {
  const db = adminDb();
  const [ab, ba] = await Promise.all([
    db.collection(SUBCOLLECTIONS.userBlocks(a)).doc(b).get(),
    db.collection(SUBCOLLECTIONS.userBlocks(b)).doc(a).get(),
  ]);
  return ab.exists || ba.exists;
}

export async function hasViewerLikedAvatar(
  targetId: string,
  viewerId: string,
  avatarVersion: string | null,
): Promise<boolean> {
  if (!avatarVersion || !viewerId || targetId === viewerId) return false;
  const snap = await adminDb()
    .collection(SUBCOLLECTIONS.avatarLikes(targetId))
    .doc(viewerId)
    .get();
  if (!snap.exists) return false;
  return snap.get('liked') === true && snap.get('avatarVersion') === avatarVersion;
}

export type AvatarLikeOutcome =
  | { ok: true; liked: boolean; count: number }
  | { ok: false; reason: 'SELF' | 'BLOCKED' | 'NOT_FOUND' | 'NO_AVATAR' };

export async function likeAvatar(params: {
  targetId: string;
  viewerId: string;
  viewerNickname: string;
}): Promise<AvatarLikeOutcome> {
  const { targetId, viewerId, viewerNickname } = params;
  if (targetId === viewerId) return { ok: false, reason: 'SELF' };
  if (await isBlockedPair(targetId, viewerId)) return { ok: false, reason: 'BLOCKED' };

  const db = adminDb();
  const userRef = db.collection(COLLECTIONS.users).doc(targetId);
  const likeRef = db.collection(SUBCOLLECTIONS.avatarLikes(targetId)).doc(viewerId);
  const now = new Date();

  const txResult = await db.runTransaction(async (tx) => {
    const [userSnap, likeSnap] = await Promise.all([tx.get(userRef), tx.get(likeRef)]);
    if (!userSnap.exists) return { ok: false as const, reason: 'NOT_FOUND' as const };

    const userData = fromFirestore<{
      avatarUrl?: string | null;
      avatarVersion?: string | null;
      avatarLikesCount?: number;
    }>(userSnap.data() ?? {});

    const ver = avatarVersionFor({
      avatarUrl: userData.avatarUrl ?? null,
      avatarVersion: userData.avatarVersion ?? null,
    });
    if (!ver) return { ok: false as const, reason: 'NO_AVATAR' as const };

    const prevLike = likeSnap.exists
      ? fromFirestore<{
          liked?: boolean;
          avatarVersion?: string | null;
          notifiedVersion?: string | null;
          createdAt?: Date;
        }>(likeSnap.data() ?? {})
      : null;

    const currentCount = typeof userData.avatarLikesCount === 'number' ? userData.avatarLikesCount : 0;
    const alreadyLiked = Boolean(prevLike?.liked && prevLike.avatarVersion === ver);
    if (alreadyLiked) {
      return { ok: true as const, liked: true, count: currentCount, notify: false };
    }

    const shouldNotify = prevLike?.notifiedVersion !== ver;
    const nextCount = currentCount + 1;
    tx.update(userRef, forFirestore({ avatarLikesCount: nextCount }));
    tx.set(
      likeRef,
      forFirestore({
        viewerId,
        avatarVersion: ver,
        liked: true,
        notifiedVersion: ver,
        createdAt: prevLike?.createdAt ?? now,
        updatedAt: now,
      }),
    );

    return { ok: true as const, liked: true, count: nextCount, notify: shouldNotify };
  });

  if (!txResult.ok) return txResult;

  if (txResult.notify) {
    await enqueueNotification({
      userId: targetId,
      type: NotificationType.AVATAR_LIKE,
      titleKey: 'notifications.avatarLike.title',
      bodyKey: 'notifications.avatarLike.body',
      params: { actorId: viewerId, actorNickname: viewerNickname },
      linkUrl: `/u/${encodeURIComponent(viewerNickname)}`,
    }).catch((err) => console.error('[avatarLike] notification failed', err));
  }

  return { ok: true, liked: true, count: txResult.count };
}

export async function unlikeAvatar(params: {
  targetId: string;
  viewerId: string;
}): Promise<AvatarLikeOutcome> {
  const { targetId, viewerId } = params;
  if (targetId === viewerId) return { ok: false, reason: 'SELF' };

  const db = adminDb();
  const userRef = db.collection(COLLECTIONS.users).doc(targetId);
  const likeRef = db.collection(SUBCOLLECTIONS.avatarLikes(targetId)).doc(viewerId);
  const now = new Date();

  return db.runTransaction(async (tx) => {
    const [userSnap, likeSnap] = await Promise.all([tx.get(userRef), tx.get(likeRef)]);
    if (!userSnap.exists) return { ok: false as const, reason: 'NOT_FOUND' as const };

    const userData = fromFirestore<{
      avatarUrl?: string | null;
      avatarVersion?: string | null;
      avatarLikesCount?: number;
    }>(userSnap.data() ?? {});

    const ver = avatarVersionFor({
      avatarUrl: userData.avatarUrl ?? null,
      avatarVersion: userData.avatarVersion ?? null,
    });
    const currentCount = typeof userData.avatarLikesCount === 'number' ? userData.avatarLikesCount : 0;

    const prevLike = likeSnap.exists
      ? fromFirestore<{ liked?: boolean; avatarVersion?: string | null }>(likeSnap.data() ?? {})
      : null;

    const wasLiked = Boolean(ver && prevLike?.liked && prevLike.avatarVersion === ver);
    if (!wasLiked) {
      return { ok: true as const, liked: false, count: currentCount };
    }

    const nextCount = Math.max(0, currentCount - 1);
    tx.update(userRef, forFirestore({ avatarLikesCount: nextCount }));
    tx.update(likeRef, forFirestore({ liked: false, updatedAt: now }));
    return { ok: true as const, liked: false, count: nextCount };
  });
}
