import 'server-only';
import { AccountStatus, VerificationStatus } from '@/lib/enums';
import { adminDb } from '@/lib/firebase/admin.core';
import { SUBCOLLECTIONS } from '@/lib/firebase/collections';
import { viewerTokens } from '@/lib/feed/audience';
import { serializePost, type SerializedPost } from '@/lib/feed/serialize';
import { feedPage, findSavedPostIds, likedPostIds } from '@/lib/firebase/repositories/posts';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { findUsersByIds, type UserRecord } from '@/lib/firebase/repositories/users';
import type { Viewer } from '@/lib/permissions';
import {
  isPubliclyVisible,
  visibleAvatar,
  type VisibilityRelationship,
} from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export type FollowingStorySummary = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  exchangeCountry: string | null;
};

/**
 * Loads the initial page-1 feed for an authenticated `/dashboard` SSR render
 * using the exact same serialization contract as `GET /api/feed`, reusing the
 * already-loaded viewer record and `followingIds` without extra reads.
 */
export async function loadInitialDashboardFeed(params: {
  viewer: Viewer;
  user: UserRecord;
  followingIds: string[];
  limit?: number;
}): Promise<{ posts: SerializedPost[]; nextCursor: string | null }> {
  const { viewer, user, followingIds, limit = 10 } = params;
  const tokens = viewerTokens({
    viewerId: viewer.id,
    isVerified: viewer.verificationStatus === VerificationStatus.VERIFIED,
    universityId: user.universityId ?? null,
    followingIds,
  });

  const { rows, hasMore } = await feedPage({ tokens, limit });
  const authors = await findUsersByIds(rows.map((p) => p.authorId));
  const visible = rows.filter((post) => isPubliclyVisible(authors.get(post.authorId)));
  const lastScanned = rows.at(-1);
  const nextCursor =
    hasMore && lastScanned ? `${lastScanned.createdAt.toISOString()}_${lastScanned.id}` : null;

  const avatarCheckAuthorIds = [...authors.values()]
    .filter((a) => (a.showAvatar ?? 'PUBLIC') !== 'PUBLIC')
    .map((a) => a.id);

  const [universities, liked, saved, relationships] = await Promise.all([
    findUniversitiesByIds(
      [...authors.values()].map((a) => a.universityId).filter((id): id is string => Boolean(id)),
    ),
    likedPostIds(
      visible.map((p) => p.id),
      viewer.id,
    ),
    findSavedPostIds(
      viewer.id,
      visible.map((p) => p.id),
    ),
    visibilityRelationshipsFor(avatarCheckAuthorIds, viewer),
  ]);

  return {
    posts: visible.map((post) => {
      const author = authors.get(post.authorId) ?? null;
      return serializePost(post, {
        author,
        university: author?.universityId ? universities.get(author.universityId) ?? null : null,
        viewerId: viewer.id,
        viewer,
        relationship: author ? relationships.get(author.id) : undefined,
        likedByViewer: liked.has(post.id),
        savedByViewer: saved.has(post.id),
      });
    }),
    nextCursor,
  };
}

/**
 * Shared loader for `GET /api/me/following` and `/dashboard` SSR hydration.
 * Reuses the warm `findUsersByIds` cache and only checks follow-back edges
 * for accounts whose `showAvatar` is `'MUTUAL'`.
 */
export async function loadFollowingSummary(params: {
  viewer: Viewer;
  followingIds: string[];
}): Promise<{ nicknames: string[]; users: FollowingStorySummary[] }> {
  const { viewer, followingIds } = params;
  if (followingIds.length === 0) return { nicknames: [], users: [] };

  const people = await findUsersByIds(followingIds);
  const active = [...people.values()].filter(
    (u) =>
      !u.deletedAt &&
      u.accountStatus !== AccountStatus.BANNED &&
      u.accountStatus !== AccountStatus.DELETED &&
      u.profileIncomplete !== true,
  );

  // Viewer already follows everyone in `active`, so we only need follow-back checks for MUTUAL avatars.
  const mutualIds = active.filter((u) => u.showAvatar === 'MUTUAL').map((u) => u.id);
  const mutualSet = new Set<string>();
  if (mutualIds.length > 0) {
    const db = adminDb();
    for (let offset = 0; offset < mutualIds.length; offset += 100) {
      const slice = mutualIds.slice(offset, offset + 100);
      const snaps = await db.getAll(
        ...slice.map((id) => db.collection(SUBCOLLECTIONS.userFollowing(id)).doc(viewer.id)),
      );
      snaps.forEach((snap, idx) => {
        if (snap.exists) mutualSet.add(slice[idx]);
      });
    }
  }

  const nicknames = active.map((u) => u.nicknameLower);
  const users = active
    .map((u) => {
      const rel: VisibilityRelationship = mutualSet.has(u.id) ? 'MUTUAL' : 'FOLLOWING';
      return {
        id: u.id,
        nickname: u.nickname,
        avatarUrl: visibleAvatar(u, viewer, rel),
        isVerified: u.isVerified,
        exchangeCountry: (u as { exchangeCountry?: string | null }).exchangeCountry ?? null,
      };
    })
    .sort((a, b) => a.nickname.localeCompare(b.nickname));

  return { nicknames, users };
}
