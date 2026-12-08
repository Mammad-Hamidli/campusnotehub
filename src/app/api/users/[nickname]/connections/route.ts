import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { AccountStatus } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can } from '@/lib/permissions';
import { usernameKey } from '@/lib/auth/username';
import { findUserByNickname, findUsersByIds } from '@/lib/firebase/repositories/users';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import {
  followingIds,
  isMutualFollow,
  listFollowerIds,
  listFollowingIdsOrdered,
} from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { isPubliclyVisible, visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  type: z.enum(['followers', 'following']).default('followers'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * GET /api/users/:nickname/connections?type=followers|following
 *
 * Returns a user's followers or following list. Allowed ONLY for the account
 * owner OR a mutual follower (currentUser follows target AND target follows currentUser).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nickname: string }> },
) {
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
  const { type, limit } = parsed.data;

  const { nickname } = await params;
  const key = usernameKey(decodeURIComponent(nickname));
  const target = key ? await findUserByNickname(key) : null;
  if (
    !target ||
    target.deletedAt ||
    target.accountStatus === AccountStatus.BANNED ||
    target.accountStatus === AccountStatus.DELETED ||
    target.profileIncomplete === true
  ) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  const isSelf = target.id === userId;
  if (!isSelf) {
    const mutual = await isMutualFollow(userId, target.id);
    if (!mutual) {
      return NextResponse.json({ error: 'profile.connectionsMutualOnly' }, { status: 403 });
    }
  }

  const ids =
    type === 'followers'
      ? await listFollowerIds(target.id, limit)
      : await listFollowingIdsOrdered(target.id, limit);

  const [usersMap, myFollowing] = await Promise.all([
    findUsersByIds(ids),
    followingIds(userId),
  ]);
  const followingSet = new Set(myFollowing);

  const visible = ids
    .map((id) => usersMap.get(id))
    .filter((u): u is NonNullable<typeof u> => Boolean(u && isPubliclyVisible(u) && u.profileIncomplete !== true));

  const [universities, relationships, pendingFlags] = await Promise.all([
    findUniversitiesByIds(
      visible.map((u) => u.universityId).filter((id): id is string => Boolean(id)),
    ),
    visibilityRelationshipsFor(visible.map((u) => u.id), viewer),
    Promise.all(
      visible.map((u) =>
        u.id !== userId && !followingSet.has(u.id) ? hasPendingRequest(userId, u.id) : Promise.resolve(false),
      ),
    ),
  ]);

  const canFollowAny = can(viewer, 'users:follow');

  const users = visible.map((u, idx) => {
    const relationship = relationships.get(u.id) ?? 'NONE';
    const selfRow = u.id === userId;
    const uni =
      u.universityId && visibleTo(u.showUniversity, viewer, selfRow, relationship)
        ? universities.get(u.universityId) ?? null
        : null;
    return {
      id: u.id,
      nickname: u.nickname,
      avatarUrl: visibleAvatar(u, viewer, relationship),
      isVerified: u.isVerified,
      headline: u.headline,
      universityCode: uni?.code ?? null,
      exchangeCountry: u.exchangeCountry ?? null,
      isSelf: selfRow,
      following: followingSet.has(u.id),
      requested: !followingSet.has(u.id) && pendingFlags[idx],
      canFollow: !selfRow && canFollowAny,
    };
  });

  return NextResponse.json({ users }, { headers: { 'Cache-Control': 'no-store' } });
}
