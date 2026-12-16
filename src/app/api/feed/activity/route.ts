import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { resolveViewerAudience } from '@/lib/feed/visibility';
import { followerIds } from '@/lib/firebase/repositories/follows';
import { recentVisiblePostsMeta } from '@/lib/firebase/repositories/posts';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { findUsersByIds } from '@/lib/firebase/repositories/users';
import { isPubliclyVisible } from '@/lib/profile/visibility';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export async function GET(request: NextRequest) {
  let viewer;
  try {
    ({ viewer } = await requireSession(request, { passive: true }));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const [audience, followers] = await Promise.all([
    resolveViewerAudience(viewer),
    followerIds(viewer.id),
  ]);

  const followingSet = new Set(audience.followingIds);
  const followersSet = new Set(followers);
  const friendsSet = new Set(audience.followingIds.filter((id) => followersSet.has(id)));

  const since = new Date(Date.now() - ACTIVITY_WINDOW_MS);
  const rows = await recentVisiblePostsMeta({
    tokens: audience.tokens,
    since,
    limit: 200,
  });

  const uniqueAuthorIds = [...new Set(rows.map((r) => r.authorId))];
  const authors = await findUsersByIds(uniqueAuthorIds);

  const visibleRows = rows.filter((row) => isPubliclyVisible(authors.get(row.authorId)));
  const universityIds = [
    ...new Set(
      visibleRows
        .map((row) => row.universityId ?? authors.get(row.authorId)?.universityId ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const universities = await findUniversitiesByIds(universityIds);

  const recent = visibleRows.map((row) => {
    const author = authors.get(row.authorId);
    const effectiveUniId = row.universityId ?? author?.universityId ?? null;
    const universityCode = effectiveUniId ? universities.get(effectiveUniId)?.code ?? null : null;
    const item: { a: string; u: string | null; t: number; f?: 1; g?: 1 } = {
      a: row.authorId,
      u: universityCode,
      t: row.createdAt.getTime(),
    };
    if (friendsSet.has(row.authorId)) item.f = 1;
    if (followingSet.has(row.authorId)) item.g = 1;
    return item;
  });

  return NextResponse.json(
    { recent, serverTime: Date.now() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
