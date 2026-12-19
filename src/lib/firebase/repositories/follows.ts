import { adminDb } from '../admin.core';
import { SUBCOLLECTIONS } from '../collections';
import { forFirestore } from '../convert';
import { getOrLoadServerCache, invalidateServerCache } from '@/lib/cache/server-ttl';

/**
 * The follow graph.
 *
 * Stored TWICE, as two subcollections: `users/{a}/following/{b}` and
 * `users/{b}/followers/{a}`. The SQL model was one `follows` row with indexes
 * in both directions; Firestore indexes only what a query can reach from a
 * single collection path, so answering "who do I follow" and "who follows me"
 * with keyed reads means writing both edges.
 *
 * Both are written in one batch, so the two directions cannot disagree. The
 * document id is the other party, which makes a duplicate follow
 * unrepresentable rather than merely prevented - the same trick the likes
 * subcollection uses.
 */

const following = (userId: string) => adminDb().collection(SUBCOLLECTIONS.userFollowing(userId));
const followers = (userId: string) => adminDb().collection(SUBCOLLECTIONS.userFollowers(userId));

/**
 * The accounts this viewer follows.
 *
 * Feeds this into the audience tokens (see src/lib/feed/audience.ts), so it is
 * read on every feed request. Only document IDS are needed, so the read is
 * limited to keys.
 *
 * The cap is deliberate and stated rather than silent: a viewer following more
 * than this many accounts gets FOLLOWERS-visibility posts from the first
 * `MAX_FOLLOWING_FOR_FEED` of them. Every other kind of post is unaffected,
 * because those tokens do not depend on the follow graph. At campus scale this
 * ceiling is far above any real account, and it bounds the query fan-out at
 * roughly 35 chunks rather than letting one pathological account issue
 * hundreds of queries per page.
 */
export const MAX_FOLLOWING_FOR_FEED = 1000;
const FOLLOW_LIST_CACHE_TTL_MS = 45_000;

export function invalidateFollowCache(userId: string): void {
  invalidateServerCache(`follows:following:${userId}`);
  invalidateServerCache(`follows:followers:${userId}`);
}

export async function followingIds(userId: string): Promise<string[]> {
  return getOrLoadServerCache(
    `follows:following:${userId}`,
    async () => {
      const snap = await following(userId).select().limit(MAX_FOLLOWING_FOR_FEED).get();
      return snap.docs.map((doc) => doc.id);
    },
    { ttlMs: FOLLOW_LIST_CACHE_TTL_MS },
  );
}

export async function followerIds(userId: string): Promise<string[]> {
  return getOrLoadServerCache(
    `follows:followers:${userId}`,
    async () => {
      const snap = await followers(userId).select().limit(MAX_FOLLOWING_FOR_FEED).get();
      return snap.docs.map((doc) => doc.id);
    },
    { ttlMs: FOLLOW_LIST_CACHE_TTL_MS },
  );
}

/** Mutual follows (follower AND following together = Friends). */
export async function friendIds(userId: string): Promise<string[]> {
  const [followingList, followerList] = await Promise.all([
    followingIds(userId),
    followerIds(userId),
  ]);
  const followerSet = new Set(followerList);
  return followingList.filter((id) => followerSet.has(id));
}

export async function isFollowing(followerId: string, followeeId: string): Promise<boolean> {
  return (await following(followerId).doc(followeeId).get()).exists;
}

export async function isMutualFollow(a: string, b: string): Promise<boolean> {
  const [ab, ba] = await adminDb().getAll(following(a).doc(b), following(b).doc(a));
  return ab.exists && ba.exists;
}

export async function listFollowerIds(userId: string, take = 50): Promise<string[]> {
  const snap = await followers(userId).orderBy('createdAt', 'desc').select().limit(take).get();
  return snap.docs.map((doc) => doc.id);
}

export async function listFollowingIdsOrdered(userId: string, take = 50): Promise<string[]> {
  const snap = await following(userId).orderBy('createdAt', 'desc').select().limit(take).get();
  return snap.docs.map((doc) => doc.id);
}

/**
 * Writes both edges inside a caller's atomic unit (a batch or a transaction).
 * Following happens only through an accepted request - see followRequests.ts.
 */
export function writeFollowEdges(
  writer: { set(ref: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.DocumentData): unknown },
  followerId: string,
  followeeId: string,
  now = new Date(),
): void {
  writer.set(following(followerId).doc(followeeId), forFirestore({ userId: followeeId, createdAt: now }));
  writer.set(followers(followeeId).doc(followerId), forFirestore({ userId: followerId, createdAt: now }));
  invalidateFollowCache(followerId);
  invalidateFollowCache(followeeId);
}

export async function unfollow(followerId: string, followeeId: string): Promise<void> {
  const batch = adminDb().batch();
  batch.delete(following(followerId).doc(followeeId));
  batch.delete(followers(followeeId).doc(followerId));
  await batch.commit();
  invalidateFollowCache(followerId);
  invalidateFollowCache(followeeId);
}

/** Exact follower count via the count() aggregation - see profileCounts(). */
export async function followerCount(userId: string): Promise<number> {
  return (await followers(userId).count().get()).data().count;
}
