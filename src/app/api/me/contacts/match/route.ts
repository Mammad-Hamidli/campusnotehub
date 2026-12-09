import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can } from '@/lib/permissions';
import { adminDb } from '@/lib/firebase/admin.core';
import { SUBCOLLECTIONS } from '@/lib/firebase/collections';
import { findUsersByContactHashes, updateUser, type UserRecord } from '@/lib/firebase/repositories/users';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { listBlocked } from '@/lib/firebase/repositories/messages';
import { contactLookupHash } from '@/lib/contacts/hash.server';
import { isPubliclyVisible, visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_HASHES = 500;
const MAX_RESULTS = 25;

const matchSchema = z.object({
  hashes: z
    .array(z.string().trim().regex(/^[a-f0-9]{64}$/i, 'errors.validationFailed'))
    .max(MAX_HASHES),
});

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
 * POST /api/me/contacts/match
 *
 * Accepts up to 500 client-computed SHA-256 hex hashes of normalized E.164
 * phone numbers and emails. Peppers each with the server HMAC key, looks up
 * discoverable users (`discoverableByContacts === true`), and returns visible,
 * non-blocked, non-frozen matches. Never persists raw contacts or hashes.
 */
export async function POST(request: NextRequest) {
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
  if (!rate.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = matchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  if (parsed.data.hashes.length === 0) {
    return NextResponse.json({ contacts: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const lookupHashes = [...new Set(parsed.data.hashes.map((h) => contactLookupHash(h)))];
  const [candidates, blockedRows, myFollowing] = await Promise.all([
    findUsersByContactHashes(lookupHashes),
    listBlocked(userId),
    followingIds(userId),
  ]);

  const nowMs = Date.now();
  const blockedByViewer = new Set(blockedRows.map((r) => r.blockedId));
  const baseCandidates = candidates.filter(
    (u): u is UserRecord =>
      u.id !== userId &&
      isPubliclyVisible(u) &&
      u.profileIncomplete !== true &&
      !(u.frozenUntil && u.frozenUntil.getTime() > nowMs) &&
      u.discoverableByContacts !== false &&
      !blockedByViewer.has(u.id),
  );

  const blockedViewerSet = await blockersOfViewer(
    baseCandidates.map((u) => u.id),
    userId,
  );
  const visible = baseCandidates
    .filter((u) => !blockedViewerSet.has(u.id))
    .slice(0, MAX_RESULTS);

  if (visible.length === 0) {
    await updateUser(userId, { contactMatchIds: [] }).catch(() => {});
    return NextResponse.json({ contacts: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const followingSet = new Set(myFollowing);
  const [universities, relationships, pending] = await Promise.all([
    findUniversitiesByIds(
      visible.map((u) => u.universityId).filter((id): id is string => Boolean(id)),
    ),
    visibilityRelationshipsFor(
      visible.map((u) => u.id),
      viewer,
    ),
    Promise.all(
      visible.map((u) =>
        !followingSet.has(u.id) ? hasPendingRequest(userId, u.id) : Promise.resolve(false),
      ),
    ),
  ]);
  const canFollowAny = can(viewer, 'users:follow');

  const contacts = visible.map((u, idx) => {
    const relationship = relationships.get(u.id) ?? 'NONE';
    const uni =
      u.universityId && visibleTo(u.showUniversity, viewer, false, relationship)
        ? universities.get(u.universityId) ?? null
        : null;
    return {
      id: u.id,
      nickname: u.nickname,
      avatarUrl: visibleAvatar(u, viewer, relationship),
      isVerified: u.isVerified,
      universityCode: uni?.code ?? null,
      exchangeCountry: u.exchangeCountry ?? null,
      following: followingSet.has(u.id),
      requested: !followingSet.has(u.id) && pending[idx],
      canFollow: canFollowAny,
    };
  });

  await updateUser(userId, { contactMatchIds: visible.map((u) => u.id) }).catch(() => {});

  return NextResponse.json({ contacts }, { headers: { 'Cache-Control': 'no-store' } });
}
