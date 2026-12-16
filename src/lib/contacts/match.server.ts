import { adminDb } from '@/lib/firebase/admin.core';
import { SUBCOLLECTIONS } from '@/lib/firebase/collections';
import { findUsersByContactHashes, updateUser, type UserRecord } from '@/lib/firebase/repositories/users';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { listBlocked } from '@/lib/firebase/repositories/messages';
import { touchContactsSyncedAt } from '@/lib/firebase/repositories/contactsLinks';
import { contactLookupHash } from '@/lib/contacts/hash.server';
import { hashContactsClientSide } from '@/lib/contacts/normalize';
import { fetchGoogleContactDetails } from '@/lib/google/contacts';
import { can, type Viewer } from '@/lib/permissions';
import { isPubliclyVisible, visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

const MAX_RESULTS = 25;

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

export type MatchedContactDto = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  universityCode: string | null;
  exchangeCountry: string | null;
  following: boolean;
  requested: boolean;
  canFollow: boolean;
};

/**
 * Matches pre-hashed normalized contact identifiers against discoverable users,
 * filters out blocked/frozen/incomplete accounts, persists `contactMatchIds`,
 * and returns serialized contact recommendations.
 */
export async function matchAndPersistContactHashes(
  userId: string,
  viewer: Viewer,
  hashes: string[],
): Promise<MatchedContactDto[]> {
  if (hashes.length === 0) {
    await updateUser(userId, { contactMatchIds: [] }).catch(() => {});
    return [];
  }

  const lookupHashes = [...new Set(hashes.map((h) => contactLookupHash(h)))];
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
    return [];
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

  const contacts: MatchedContactDto[] = visible.map((u, idx) => {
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
  return contacts;
}

const inFlightGoogleSyncs = new Map<string, Promise<MatchedContactDto[]>>();

/**
 * Fetches the user's Google Contacts via People API, normalizes and hashes
 * phone numbers/emails in memory (never persisting raw contacts), matches
 * discoverable CampusNoteHub accounts, and updates `lastSyncedAt`.
 * Concurrent syncs for the same user are coalesced.
 */
export function syncGoogleContactsForUser(
  userId: string,
  viewer: Viewer,
): Promise<MatchedContactDto[]> {
  const existing = inFlightGoogleSyncs.get(userId);
  if (existing) return existing;

  const task = (async () => {
    const { phones, emails } = await fetchGoogleContactDetails(userId);
    const hashes = await hashContactsClientSide(phones, emails, 500);
    const contacts = await matchAndPersistContactHashes(userId, viewer, hashes);
    await touchContactsSyncedAt(userId);
    return contacts;
  })().finally(() => {
    inFlightGoogleSyncs.delete(userId);
  });

  inFlightGoogleSyncs.set(userId, task);
  return task;
}
