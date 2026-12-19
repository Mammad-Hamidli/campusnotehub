import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can, type Viewer } from '@/lib/permissions';
import {
  findUserById,
  findUserIdsByPhoneHashes,
  findUsersByIds,
  listUsersWithLocation,
  updateUser,
  type UserRecord,
} from '@/lib/firebase/repositories/users';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { hashPhone } from '@/lib/crypto/hash';
import { isPubliclyVisible, visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';
import { nearestNeighbourhood } from '@/lib/location/reverse-geocode';
import { afterResponse } from '@/lib/after-response';
import { findContactsLink } from '@/lib/firebase/repositories/contactsLinks';
import { syncGoogleContactsForUser } from '@/lib/contacts/match.server';
import { providerConfig } from '@/lib/auth/oauth/providers';
import { getOrLoadServerCache } from '@/lib/cache/server-ttl';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NEARBY_RADIUS_KM = 50;
const MAX_ROW = 25;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function serializeRecommended(
  users: UserRecord[],
  viewerId: string,
  viewer: Viewer | null,
  followingSet: Set<string>,
  distanceMap?: Map<string, number>,
) {
  if (users.length === 0) return [];
  const checkRelationshipIds = users
    .filter((u) => (u.showAvatar ?? 'PUBLIC') !== 'PUBLIC' || (u.showUniversity ?? 'PUBLIC') !== 'PUBLIC')
    .map((u) => u.id);

  const [universities, relationships, pending] = await Promise.all([
    findUniversitiesByIds(
      users.map((u) => u.universityId).filter((id): id is string => Boolean(id)),
    ),
    visibilityRelationshipsFor(checkRelationshipIds, viewer),
    Promise.all(
      users.map((u) =>
        !followingSet.has(u.id) ? hasPendingRequest(viewerId, u.id) : Promise.resolve(false),
      ),
    ),
  ]);
  const canFollowAny = can(viewer, 'users:follow');

  return users.map((u, idx) => {
    const relationship = relationships.get(u.id) ?? 'NONE';
    const uni =
      u.universityId && visibleTo(u.showUniversity, viewer, false, relationship)
        ? universities.get(u.universityId) ?? null
        : null;
    const distanceKm = distanceMap?.get(u.id);
    const rawCity =
      u.showLocation !== false
        ? (u.locationCity ??
          (typeof u.locationLat === 'number' && typeof u.locationLng === 'number'
            ? nearestNeighbourhood(u.locationLat, u.locationLng)?.name ?? null
            : null))
        : null;
    return {
      id: u.id,
      nickname: u.nickname,
      avatarUrl: visibleAvatar(u, viewer, relationship),
      isVerified: u.isVerified,
      universityCode: uni?.code ?? null,
      exchangeCountry: u.exchangeCountry ?? null,
      locationCity: rawCity,
      distanceKm: typeof distanceKm === 'number' ? Math.round(distanceKm * 10) / 10 : null,
      following: followingSet.has(u.id),
      requested: !followingSet.has(u.id) && pending[idx],
      canFollow: canFollowAny,
    };
  });
}

/**
 * GET /api/search/recommendations
 *
 * Returns two horizontal recommendation lists for the Search screen:
 *  - nearby: students near the viewer (excluded if either user turned showLocation OFF)
 *  - contacts: registered students matching synced contact phone hashes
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

  const rate = await rateLimit('search', { userId, ip: clientIp(request.headers) });
  if (!rate.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  const [me, myFollowing, contactsLink] = await Promise.all([
    findUserById(userId),
    followingIds(userId),
    findContactsLink(userId),
  ]);
  if (!me) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

  const AUTO_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
  if (
    contactsLink?.status === 'ACTIVE' &&
    (!contactsLink.lastSyncedAt || Date.now() - contactsLink.lastSyncedAt.getTime() > AUTO_SYNC_INTERVAL_MS)
  ) {
    afterResponse('google-contacts-auto-sync', () =>
      syncGoogleContactsForUser(userId, viewer).catch(() => {}),
    );
  }

  const followingSet = new Set(myFollowing);
  const viewerShowLocation = me.showLocation !== false;
  const viewerHasLocation =
    typeof me.locationLat === 'number' && typeof me.locationLng === 'number';

  let nearbyUsers: UserRecord[] = [];
  const distanceMap = new Map<string, number>();

  if (viewerShowLocation && viewerHasLocation) {
    const candidates = await getOrLoadServerCache(
      'users:with-location',
      () => listUsersWithLocation(200),
      { ttlMs: 5 * 60_000 },
    );
    nearbyUsers = candidates
      .filter(
        (u) =>
          u.id !== userId &&
          isPubliclyVisible(u) &&
          u.profileIncomplete !== true &&
          u.showLocation !== false &&
          typeof u.locationLat === 'number' &&
          typeof u.locationLng === 'number',
      )
      .map((u) => ({
        user: u,
        km: haversineKm(me.locationLat!, me.locationLng!, u.locationLat!, u.locationLng!),
      }))
      .filter((entry) => entry.km <= NEARBY_RADIUS_KM)
      .sort((a, b) => a.km - b.km)
      .slice(0, MAX_ROW)
      .map((entry) => {
        distanceMap.set(entry.user.id, entry.km);
        return entry.user;
      });
  }

  const contactIds = (me.contactMatchIds ?? []).filter((id) => id !== userId).slice(0, MAX_ROW);
  const contactMap = await findUsersByIds(contactIds);
  const contactUsers = contactIds
    .map((id) => contactMap.get(id))
    .filter(
      (u): u is UserRecord =>
        Boolean(u && isPubliclyVisible(u) && u.profileIncomplete !== true),
    );

  const [nearby, contacts] = await Promise.all([
    serializeRecommended(nearbyUsers, userId, viewer, followingSet, distanceMap),
    serializeRecommended(contactUsers, userId, viewer, followingSet),
  ]);

  return NextResponse.json(
    {
      nearby,
      contacts,
      viewerShowLocation,
      viewerHasLocation,
      viewerLocationCity: viewerShowLocation ? (me.locationCity ?? null) : null,
      contactsSynced: Array.isArray(me.contactMatchIds),
      googleContacts: {
        available: providerConfig('google') !== null,
        connected: contactsLink?.status === 'ACTIVE',
        status: contactsLink?.status ?? null,
        accountHint: contactsLink?.accountHint ?? null,
        lastSyncedAt: contactsLink?.lastSyncedAt ? contactsLink.lastSyncedAt.toISOString() : null,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

const syncContactsSchema = z.object({
  phones: z.array(z.string().trim().min(5).max(32)).max(200),
});

/**
 * POST /api/search/recommendations { phones: string[] }
 *
 * Hashes phone numbers with the server's PII pepper (matching credentials.phoneHash)
 * and stores matched registered user IDs (never raw phone numbers) for recommendations.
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
  if (!rate.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  const parsed = syncContactsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  const hashes = parsed.data.phones
    .map((p) => p.replace(/\D/g, ''))
    .filter((d) => d.length >= 7)
    .map((d) => hashPhone(d));

  const matchedIds = (await findUserIdsByPhoneHashes(hashes))
    .filter((id) => id !== userId)
    .slice(0, 100);

  await updateUser(userId, { contactMatchIds: matchedIds });

  const [usersMap, myFollowing] = await Promise.all([
    findUsersByIds(matchedIds.slice(0, MAX_ROW)),
    followingIds(userId),
  ]);
  const visible = matchedIds
    .slice(0, MAX_ROW)
    .map((id) => usersMap.get(id))
    .filter((u): u is UserRecord => Boolean(u && isPubliclyVisible(u) && u.profileIncomplete !== true));

  const contacts = await serializeRecommended(visible, userId, viewer, new Set(myFollowing));
  return NextResponse.json({ contacts }, { headers: { 'Cache-Control': 'no-store' } });
}
