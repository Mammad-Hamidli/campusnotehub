import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { searchUsersByHandlePrefix, type UserRecord } from '@/lib/firebase/repositories/users';
import { listBlocked } from '@/lib/firebase/repositories/messages';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { adminDb } from '@/lib/firebase/admin.core';
import { SUBCOLLECTIONS } from '@/lib/firebase/collections';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';
import { isMessageable } from '@/lib/messages/serialize';
import { visibleAvatar, visibleTo, type VisibilityRelationship } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { isFollowing } from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { can, type Viewer } from '@/lib/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The dropdown's page: ten rows, then "View all results". */
const DEFAULT_LIMIT = 10;
/** The results page asks for more per request, never more than this. */
const MAX_LIMIT = 30;
/** Read per round: hidden accounts are filtered after the read, so a few spare. */
const SCAN = 40;
/** Rounds per request: bounds the reads a run of hidden accounts can cost. */
const MAX_ROUNDS = 3;
/** A handle fragment: what a username may contain, lowercased, without the "@". */
const FRAGMENT = /^[a-z0-9_]{1,24}$/;
/** A cursor is a whole handle, so it may be longer than a typed fragment. */
const CURSOR = /^[a-z0-9_]{1,40}$/;
/** University document IDs are alphanumeric/dash/underscore. */
const UNIVERSITY_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isFrozen(user: UserRecord, nowMs: number): boolean {
  return Boolean(user.frozenUntil && user.frozenUntil.getTime() > nowMs);
}

/**
 * Checks which candidate user IDs have blocked `viewerId`.
 */
async function blockersOfViewer(candidateIds: string[], viewerId: string): Promise<Set<string>> {
  const blocked = new Set<string>();
  if (candidateIds.length === 0) return blocked;
  const db = adminDb();
  const refs = candidateIds.map((id) => db.collection(SUBCOLLECTIONS.userBlocks(id)).doc(viewerId));
  for (let offset = 0; offset < refs.length; offset += 100) {
    const snaps = await db.getAll(...refs.slice(offset, offset + 100));
    snaps.forEach((snap, idx) => {
      if (snap.exists) blocked.add(candidateIds[offset + idx]);
    });
  }
  return blocked;
}

/**
 * One page of visible matches after `after`.
 *
 * `next` is the last handle this page CONSUMED (shown or skipped as hidden),
 * so the following page neither repeats nor loses a row. It is null only when
 * the index has nothing further; a page cut short by MAX_ROUNDS still carries
 * a cursor, and the next request simply goes on from there.
 */
async function page(
  prefix: string,
  universityId: string | undefined,
  limit: number,
  after: string | undefined,
  viewerId: string,
  viewer: Viewer | null,
  blockedByViewer: Set<string>,
) {
  const hits: UserRecord[] = [];
  const relationships = new Map<string, VisibilityRelationship>();
  let cursor = after;
  const nowMs = Date.now();

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const batch = await searchUsersByHandlePrefix(prefix, SCAN, cursor, universityId);
    const baseCandidates = batch.filter(
      (u) => isMessageable(u, viewerId) && !isFrozen(u, nowMs) && !blockedByViewer.has(u.id),
    );
    const [blockedViewerSet, batchRelationships] = await Promise.all([
      blockersOfViewer(
        baseCandidates.map((u) => u.id),
        viewerId,
      ),
      universityId
        ? visibilityRelationshipsFor(
            baseCandidates.map((u) => u.id),
            viewer,
          )
        : Promise.resolve(new Map<string, VisibilityRelationship>()),
    ]);

    for (const user of batch) {
      const rel = batchRelationships.get(user.id) ?? 'NONE';
      const universityVisible = !universityId || visibleTo(user.showUniversity, viewer, false, rel);
      const visible =
        isMessageable(user, viewerId) &&
        !isFrozen(user, nowMs) &&
        !blockedByViewer.has(user.id) &&
        !blockedViewerSet.has(user.id) &&
        universityVisible;

      if (visible) {
        // A visible match beyond the page: there is more, and it starts here.
        if (hits.length === limit) return { hits, relationships, next: cursor ?? null };
        hits.push(user);
        if (universityId) relationships.set(user.id, rel);
      }
      cursor = user.nicknameLower;
    }
    if (batch.length < SCAN) return { hits, relationships, next: null };
  }
  return { hits, relationships, next: cursor ?? null };
}

/**
 * GET /api/search/users?q=<handle prefix>[&limit=<n>][&after=<cursor>]
 *
 * The dashboard's live user search and the /search results page behind it.
 *
 * Matches the USERNAME only, from its start, case-insensitively: "ays" finds
 * @Aysel_01 and @ayshan, never a legal name, email or bio. A leading "@" is
 * ignored. Anything a handle cannot contain returns nothing rather than
 * widening the search, and so does an account that may not be shown
 * (suspended, deleted, or a quick-login account on its temporary handle).
 *
 * Keyset-paginated on the handle: `nextCursor` is non-null while more matches
 * may follow, and is passed back as `after`.
 *
 * Signed-in only, and on the shared `search` bucket the profile lookup uses:
 * typing fires a request per pause, so the bucket is sized for that.
 */
export async function GET(request: NextRequest) {
  let auth;
  try {
    auth = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const params = request.nextUrl.searchParams;
  const raw = (params.get('q') ?? '').trim().replace(/^@/, '').toLowerCase();
  const rawUni = (params.get('universityId') ?? '').trim();
  const universityId = rawUni ? rawUni : undefined;
  const after = params.get('after') ?? undefined;

  if (universityId !== undefined && !UNIVERSITY_ID.test(universityId)) {
    return NextResponse.json({ users: [], nextCursor: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (raw && !FRAGMENT.test(raw)) {
    return NextResponse.json({ users: [], nextCursor: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (!raw && !universityId) {
    return NextResponse.json({ users: [], nextCursor: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  // A cursor must lie inside this prefix's range when a prefix is provided.
  if (after !== undefined && (!CURSOR.test(after) || (raw && !after.startsWith(raw)))) {
    return NextResponse.json({ users: [], nextCursor: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const requestedLimit = Number.parseInt(params.get('limit') ?? '', 10);
  const limit = Number.isFinite(requestedLimit) ? Math.min(MAX_LIMIT, Math.max(1, requestedLimit)) : DEFAULT_LIMIT;

  const rate = await rateLimit('search', { userId: auth.userId, ip: clientIp(request.headers) });
  if (!rate.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const blockedRows = await listBlocked(auth.userId);
  const blockedByViewer = new Set(blockedRows.map((row) => row.blockedId));

  const { hits, relationships: precomputedRels, next } = await page(
    raw,
    universityId,
    limit,
    after,
    auth.userId,
    auth.viewer,
    blockedByViewer,
  );
  const [relationships, universities, following, requestedStates] = await Promise.all([
    universityId
      ? Promise.resolve(precomputedRels)
      : visibilityRelationshipsFor(hits.map((user) => user.id), auth.viewer),
    findUniversitiesByIds(
      hits.map((user) => user.universityId).filter((id): id is string => Boolean(id)),
    ),
    Promise.all(hits.map((user) => isFollowing(auth.userId, user.id))),
    Promise.all(hits.map((user) => hasPendingRequest(auth.userId, user.id))),
  ]);
  const users = hits.map((user, index) => {
    const rel = relationships.get(user.id) ?? 'NONE';
    const uni =
      user.universityId && visibleTo(user.showUniversity, auth.viewer, false, rel)
        ? universities.get(user.universityId) ?? null
        : null;
    return {
      id: user.id,
      nickname: user.nickname,
      avatarUrl: visibleAvatar(user, auth.viewer, rel),
      isVerified: user.isVerified,
      headline: user.headline,
      universityCode: uni?.code ?? null,
      exchangeCountry: user.exchangeCountry ?? null,
      following: following[index],
      requested: requestedStates[index],
      canFollow: can(auth.viewer, 'users:follow'),
    };
  });

  return NextResponse.json({ users, nextCursor: next }, { headers: { 'Cache-Control': 'no-store' } });
}
