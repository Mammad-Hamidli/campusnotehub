import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can } from '@/lib/permissions';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';
import { findVisiblePost } from '@/lib/feed/visibility';
import { listPostLikes } from '@/lib/firebase/repositories/posts';
import { findUsersByIds } from '@/lib/firebase/repositories/users';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { isPubliclyVisible, visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

/**
 * GET /api/feed/:postId/likes
 *
 * Returns the users who liked a post, newest like first.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> },
) {
  const { postId } = await params;

  let userId: string;
  let viewer;
  try {
    ({ userId, viewer } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const rate = await rateLimit('search', { userId, ip: clientIp(request.headers) });
  if (!rate.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }
  const { cursor, limit } = parsed.data;

  const post = await findVisiblePost(postId, viewer);
  if (!post) return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });

  const before = cursor ? new Date(cursor) : null;
  const rawLikes = await listPostLikes(postId, limit + 1, before && !Number.isNaN(before.getTime()) ? before : null);
  const hasMore = rawLikes.length > limit;
  const pageLikes = hasMore ? rawLikes.slice(0, limit) : rawLikes;

  const likerIds = pageLikes.map((l) => l.userId);
  const [usersMap, myFollowing] = await Promise.all([
    findUsersByIds(likerIds),
    followingIds(userId),
  ]);
  const followingSet = new Set(myFollowing);

  const visibleUsers = pageLikes
    .map((l) => usersMap.get(l.userId))
    .filter((u): u is NonNullable<typeof u> => Boolean(u && isPubliclyVisible(u) && u.profileIncomplete !== true));

  const [universities, relationships, pendingFlags] = await Promise.all([
    findUniversitiesByIds(
      visibleUsers.map((u) => u.universityId).filter((id): id is string => Boolean(id)),
    ),
    visibilityRelationshipsFor(visibleUsers.map((u) => u.id), viewer),
    Promise.all(
      visibleUsers.map((u) =>
        u.id !== userId && !followingSet.has(u.id) ? hasPendingRequest(userId, u.id) : Promise.resolve(false),
      ),
    ),
  ]);

  const canFollowAny = can(viewer, 'users:follow');

  const users = visibleUsers.map((u, idx) => {
    const relationship = relationships.get(u.id) ?? 'NONE';
    const isSelf = u.id === userId;
    const uni =
      u.universityId && visibleTo(u.showUniversity, viewer, isSelf, relationship)
        ? universities.get(u.universityId) ?? null
        : null;
    return {
      id: u.id,
      nickname: u.nickname,
      avatarUrl: visibleAvatar(u, viewer, relationship),
      isVerified: u.isVerified,
      universityCode: uni?.code ?? null,
      exchangeCountry: (u as { exchangeCountry?: string | null }).exchangeCountry ?? null,
      isSelf,
      following: followingSet.has(u.id),
      requested: !followingSet.has(u.id) && pendingFlags[idx],
      canFollow: !isSelf && canFollowAny,
    };
  });

  const last = pageLikes.at(-1);
  return NextResponse.json(
    {
      users,
      nextCursor: hasMore && last ? last.createdAt.toISOString() : null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
