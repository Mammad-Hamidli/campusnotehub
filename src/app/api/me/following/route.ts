import { NextResponse, type NextRequest } from 'next/server';
import { AccountStatus } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { findUsersByIds } from '@/lib/firebase/repositories/users';
import { visibleAvatar } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/me/following - the handles the viewer follows, lowercased, plus
 * lightweight user profiles for the feed stories bar.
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

  const people = await findUsersByIds(await followingIds(userId));
  const active = [...people.values()].filter(
    (u) =>
      !u.deletedAt &&
      u.accountStatus !== AccountStatus.BANNED &&
      u.accountStatus !== AccountStatus.DELETED &&
      u.profileIncomplete !== true,
  );
  const relationships = await visibilityRelationshipsFor(active.map((u) => u.id), viewer);

  const nicknames = active.map((u) => u.nicknameLower);
  const users = active
    .map((u) => ({
      id: u.id,
      nickname: u.nickname,
      avatarUrl: visibleAvatar(u, viewer, relationships.get(u.id)),
      isVerified: u.isVerified,
      exchangeCountry: (u as { exchangeCountry?: string | null }).exchangeCountry ?? null,
    }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname));

  return NextResponse.json({ nicknames, users }, { headers: { 'Cache-Control': 'no-store' } });
}
