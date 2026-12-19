import { adminDb } from '@/lib/firebase/admin.core';
import { COLLECTIONS } from '@/lib/firebase/collections';
import { docToObject } from '@/lib/firebase/convert';
import type { NotificationRecord } from '@/lib/firebase/repositories/notifications';
import type { PostRecord } from '@/lib/firebase/repositories/posts';
import { findUserByNickname, type UserRecord } from '@/lib/firebase/repositories/users';
import { usernameKey } from '@/lib/auth/username';
import { mediaThumbUrlFromKey } from '@/lib/media/constants';
import { MENTOR_DASHBOARD_PATH } from '@/lib/site';

/**
 * Rows written before session requests existed (b06abd3) link to /bookings,
 * which no longer exists. They are all a mentor's BOOKING_REQUESTED rows and
 * carry no booking id, so they open the mentor panel's request list, where a
 * request still waiting can be answered. Rewritten here, on read, so stored
 * rows need no migration.
 */
const LEGACY_BOOKINGS_LINK = /^\/bookings(?:[/?#]|$)/;

function linkFor(row: NotificationRecord): string | null {
  if (row.type === 'PROFILE_VIEW') return '/profile#profile-views';
  return row.linkUrl && LEGACY_BOOKINGS_LINK.test(row.linkUrl)
    ? `${MENTOR_DASHBOARD_PATH}#requests`
    : row.linkUrl;
}

export type SerializedNotificationActor = {
  nickname: string;
  avatarUrl: string | null;
};

export type SerializedNotificationPost = {
  id: string;
  thumbUrl: string | null;
  snippet: string | null;
};

export type NotificationEnrichmentContext = {
  actors?: ReadonlyMap<string, SerializedNotificationActor>;
  actorsByKey?: ReadonlyMap<string, SerializedNotificationActor>;
  posts?: ReadonlyMap<string, SerializedNotificationPost>;
};

function extractActorId(row: NotificationRecord): string | null {
  const id = row.params?.actorId;
  return typeof id === 'string' && id.trim().length > 0 ? id.trim() : null;
}

function extractPostId(row: NotificationRecord): string | null {
  const fromParams = row.params?.postId;
  if (typeof fromParams === 'string' && fromParams.trim().length > 0) {
    return fromParams.trim();
  }
  if (row.linkUrl && row.linkUrl.startsWith('/dashboard')) {
    try {
      const url = new URL(row.linkUrl, 'http://localhost');
      const post = url.searchParams.get('post');
      if (post && post.trim().length > 0) return post.trim();
    } catch {
      // Ignore malformed linkUrl
    }
  }
  return null;
}

/** The wire shape of a notification, shared by the list and the live poll. */
export function serializeNotification(
  row: NotificationRecord,
  context?: NotificationEnrichmentContext,
) {
  const params = (row.params ?? {}) as Record<string, string | number>;
  const actorId = extractActorId(row);
  const postId = extractPostId(row);

  let actor: SerializedNotificationActor | null = null;
  if (row.type !== 'PROFILE_VIEW') {
    if (actorId && context?.actors?.has(actorId)) {
      actor = context.actors.get(actorId)!;
    } else {
      const fallbackNick =
        typeof params.actorNickname === 'string' && params.actorNickname.trim()
          ? params.actorNickname.trim()
          : typeof params.nickname === 'string' && params.nickname.trim()
            ? params.nickname.trim()
            : null;
      if (fallbackNick) {
        const key = usernameKey(fallbackNick);
        actor = (key && context?.actorsByKey?.get(key)) || { nickname: fallbackNick, avatarUrl: null };
      }
    }
  }

  const post: SerializedNotificationPost | null =
    postId && context?.posts?.has(postId) ? context.posts.get(postId)! : null;

  return {
    id: row.id,
    type: row.type,
    titleKey: row.titleKey,
    bodyKey: row.bodyKey,
    // Always an object, never null: the client interpolates into it, and a
    // null here would mean every consumer needs its own guard.
    params,
    linkUrl: linkFor(row),
    read: row.readAt !== null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    actor,
    post,
  };
}

export type SerializedNotification = ReturnType<typeof serializeNotification>;

const BATCH_SIZE = 100;

async function batchGetDocs<T>(collectionName: string, ids: string[]): Promise<T[]> {
  if (ids.length === 0) return [];
  const db = adminDb();
  const col = db.collection(collectionName);
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const chunk = ids.slice(i, i + BATCH_SIZE);
    const snaps = await db.getAll(...chunk.map((id) => col.doc(id)));
    for (const snap of snaps) {
      const obj = docToObject<T>(snap);
      if (obj) out.push(obj);
    }
  }
  return out;
}

/**
 * Enriches a page of notifications with actor and post previews in ONE batched
 * pass (Firestore getAll for unique actorIds and postIds; no N+1).
 */
export async function enrichNotifications(rows: NotificationRecord[]): Promise<SerializedNotification[]> {
  if (rows.length === 0) return [];

  const actorIds = [...new Set(rows.map(extractActorId).filter((id): id is string => id !== null))];
  const postIds = [...new Set(rows.map(extractPostId).filter((id): id is string => id !== null))];

  const [userDocs, postDocs] = await Promise.all([
    batchGetDocs<UserRecord & { showAvatar?: string }>(COLLECTIONS.users, actorIds),
    batchGetDocs<PostRecord>(COLLECTIONS.posts, postIds),
  ]);

  const actors = new Map<string, SerializedNotificationActor>();
  const actorsByKey = new Map<string, SerializedNotificationActor>();
  for (const user of userDocs) {
    if (user.deletedAt || user.accountStatus === 'DELETED') continue;
    const serializedActor = {
      nickname: user.nickname,
      avatarUrl: user.showAvatar === 'PRIVATE' ? null : (user.avatarUrl ?? null),
    };
    actors.set(user.id, serializedActor);
    const key = usernameKey(user.nickname);
    if (key) actorsByKey.set(key, serializedActor);
  }

  // Fallback for older notification rows that stored nickname without actorId.
  const missingKeys = new Set<string>();
  for (const row of rows) {
    const aid = extractActorId(row);
    if (aid && actors.has(aid)) continue;
    const rawNick =
      (typeof row.params?.actorNickname === 'string' && row.params.actorNickname.trim()) ||
      (typeof row.params?.nickname === 'string' && row.params.nickname.trim()) ||
      '';
    const key = rawNick ? usernameKey(rawNick) : null;
    if (key && !actorsByKey.has(key)) missingKeys.add(key);
  }
  if (missingKeys.size > 0) {
    const foundByNick = await Promise.all([...missingKeys].map((k) => findUserByNickname(k).catch(() => null)));
    for (const user of foundByNick) {
      if (!user || user.deletedAt || user.accountStatus === 'DELETED') continue;
      const serializedActor = {
        nickname: user.nickname,
        avatarUrl: user.showAvatar === 'PRIVATE' ? null : (user.avatarUrl ?? null),
      };
      actors.set(user.id, serializedActor);
      const key = usernameKey(user.nickname);
      if (key) actorsByKey.set(key, serializedActor);
    }
  }

  const posts = new Map<string, SerializedNotificationPost>();
  for (const post of postDocs) {
    if (post.isDeleted) continue;
    const firstMedia = Array.isArray(post.media) && post.media.length > 0
      ? post.media.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
      : null;
    const thumbUrl = firstMedia?.storageKey ? mediaThumbUrlFromKey(firstMedia.storageKey) : null;
    const trimmed = typeof post.body === 'string' ? post.body.trim() : '';
    const snippet = trimmed ? trimmed.slice(0, 80) : null;
    posts.set(post.id, {
      id: post.id,
      thumbUrl,
      snippet,
    });
  }

  return rows.map((row) => serializeNotification(row, { actors, actorsByKey, posts }));
}
