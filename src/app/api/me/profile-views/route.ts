import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { listProfileViews } from '@/lib/firebase/repositories/profileViews';
import { findUsersByIds } from '@/lib/firebase/repositories/users';
import { isPubliclyVisible, visibleAvatar } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/me/profile-views?cursor=<iso>&limit=15
 * Returns recent viewers of the signed-in user's profile with keyset pagination
 * and batched user lookups.
 */
export async function GET(request: NextRequest) {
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

  const sp = request.nextUrl.searchParams;
  const cursor = sp.get('cursor');
  const rawLimit = Number(sp.get('limit') ?? '15');
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 15;

  const { items, nextCursor } = await listProfileViews(userId, { limit, cursor });
  if (items.length === 0) {
    return NextResponse.json({ views: [], nextCursor: null }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const viewerIds = items.map((v) => v.viewerId);
  const [usersMap, relationships] = await Promise.all([
    findUsersByIds(viewerIds),
    visibilityRelationshipsFor(viewerIds, viewer),
  ]);

  const views = items.flatMap((row) => {
    const u = usersMap.get(row.viewerId);
    if (!u || !isPubliclyVisible(u) || u.profileIncomplete === true || u.showProfileViews === false) {
      return [];
    }
    const rel = relationships.get(u.id) ?? 'NONE';
    return [
      {
        id: row.id,
        viewerId: u.id,
        nickname: u.nickname,
        avatarUrl: visibleAvatar(u, viewer, rel),
        isVerified: u.isVerified,
        exchangeCountry: u.exchangeCountry ?? null,
        lastViewedAt: row.lastViewedAt.toISOString(),
        count: row.count,
      },
    ];
  });

  return NextResponse.json({ views, nextCursor }, { headers: { 'Cache-Control': 'no-store' } });
}
