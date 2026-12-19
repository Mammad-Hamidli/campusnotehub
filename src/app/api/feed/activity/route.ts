import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { resolveViewerAudience } from '@/lib/feed/visibility';
import { followerIds } from '@/lib/firebase/repositories/follows';
import { recentVisiblePostsMeta } from '@/lib/firebase/repositories/posts';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { findUsersByIds } from '@/lib/firebase/repositories/users';
import { isPubliclyVisible } from '@/lib/profile/visibility';
import { getOrLoadServerCache } from '@/lib/cache/server-ttl';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type CachedActivityEntry = {
  id: string;
  a: string;
  u: string | null;
  t: number;
};

async function loadActivityEntries(tokens: string[], limit: number): Promise<CachedActivityEntry[]> {
  if (tokens.length === 0) return [];
  const since = new Date(Date.now() - ACTIVITY_WINDOW_MS);
  const rows = await recentVisiblePostsMeta({ tokens, since, limit });
  if (rows.length === 0) return [];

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

  return visibleRows.map((row) => {
    const author = authors.get(row.authorId);
    const effectiveUniId = row.universityId ?? author?.universityId ?? null;
    return {
      id: row.id,
      a: row.authorId,
      u: effectiveUniId ? universities.get(effectiveUniId)?.code ?? null : null,
      t: row.createdAt.getTime(),
    };
  });
}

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

  const [audience, followers, publicEntries] = await Promise.all([
    resolveViewerAudience(viewer),
    followerIds(viewer.id),
    getOrLoadServerCache(
      'feed:activity:public',
      () => loadActivityEntries(['PUBLIC'], 80),
      { ttlMs: 60_000, shared: true },
    ),
  ]);

  const privateTokens = audience.tokens.filter((t) => t !== 'PUBLIC');
  const privateEntries =
    privateTokens.length > 0
      ? await getOrLoadServerCache(
          `feed:activity:private:${viewer.id}`,
          () => loadActivityEntries(privateTokens, 40),
          { ttlMs: 30_000 },
        )
      : [];

  const mergedById = new Map<string, CachedActivityEntry>();
  for (const entry of publicEntries) mergedById.set(entry.id, entry);
  for (const entry of privateEntries) mergedById.set(entry.id, entry);

  const followingSet = new Set(audience.followingIds);
  const followersSet = new Set(followers);
  const friendsSet = new Set(audience.followingIds.filter((id) => followersSet.has(id)));

  const sorted = [...mergedById.values()]
    .sort((a, b) => b.t - a.t)
    .slice(0, 120);

  const recent = sorted.map((entry) => {
    const item: { a: string; u: string | null; t: number; f?: 1; g?: 1 } = {
      a: entry.a,
      u: entry.u,
      t: entry.t,
    };
    if (friendsSet.has(entry.a)) item.f = 1;
    if (followingSet.has(entry.a)) item.g = 1;
    return item;
  });

  return NextResponse.json(
    { recent, serverTime: Date.now() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
