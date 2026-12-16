import { adminDb } from '../admin.core';
import { COLLECTIONS } from '../collections';
import { docToObject, forFirestore } from '../convert';
import { open, seal } from '@/lib/crypto/vault';
import { maskAddress } from './calendarLinks';

/**
 * A user's Google Contacts (People API) connection for automatic contact sync.
 *
 * - Only the refresh token is stored, sealed with AES-256-GCM (`vault.ts`)
 *   and bound to this userId and purpose as AAD.
 * - Access tokens live only in process memory (`src/lib/google/contacts.ts`).
 * - The Google account address is stored masked (`accountHint`) solely so
 *   the user can recognise which Google account is connected.
 */

export type ContactsLinkStatus = 'ACTIVE' | 'REVOKED';

export type ContactsLinkRecord = {
  id: string;
  provider: 'google';
  status: ContactsLinkStatus;
  refreshTokenSealed: string;
  scope: string;
  googleSubject: string;
  accountHint: string | null;
  connectedAt: Date;
  updatedAt: Date;
  lastSyncedAt: Date | null;
  revokedAt: Date | null;
};

const links = () => adminDb().collection(COLLECTIONS.googleContactsLinks);
const sealContext = (userId: string) => ({ purpose: 'google-contacts-refresh', userId });

export async function findContactsLink(userId: string): Promise<ContactsLinkRecord | null> {
  return docToObject<ContactsLinkRecord>(await links().doc(userId).get()) as ContactsLinkRecord | null;
}

export function openContactsRefreshToken(link: ContactsLinkRecord): string {
  return open(link.refreshTokenSealed, sealContext(link.id)).toString('utf8');
}

/**
 * Stores a fresh Google Contacts connection, replacing any earlier one.
 * Returns the previous refresh token (if different) so the caller can revoke it.
 */
export async function saveContactsLink(
  userId: string,
  input: { refreshToken: string; scope: string; googleSubject: string; email: string | null },
): Promise<{ replacedToken: string | null }> {
  const previous = await findContactsLink(userId);
  let replacedToken: string | null = null;
  if (previous) {
    try {
      const old = openContactsRefreshToken(previous);
      if (old !== input.refreshToken) replacedToken = old;
    } catch {
      // Unopenable (vault key rotated): nothing to revoke from here.
    }
  }

  const now = new Date();
  await links()
    .doc(userId)
    .set(
      forFirestore({
        provider: 'google',
        status: 'ACTIVE',
        refreshTokenSealed: seal(Buffer.from(input.refreshToken, 'utf8'), sealContext(userId)),
        scope: input.scope,
        googleSubject: input.googleSubject,
        accountHint: maskAddress(input.email),
        connectedAt: now,
        updatedAt: now,
        lastSyncedAt: null,
        revokedAt: null,
      } satisfies Omit<ContactsLinkRecord, 'id'>),
    );
  return { replacedToken };
}

export async function touchContactsSyncedAt(userId: string, syncedAt = new Date()): Promise<void> {
  await links()
    .doc(userId)
    .update(forFirestore({ lastSyncedAt: syncedAt, updatedAt: syncedAt }))
    .catch(() => {});
}

/** Google refused the refresh token. Kept (not deleted) so the UI can prompt a reconnect. */
export async function markContactsLinkRevoked(userId: string): Promise<boolean> {
  const ref = links().doc(userId);
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('status') === 'REVOKED') return false;
    const now = new Date();
    tx.update(ref, forFirestore({ status: 'REVOKED', revokedAt: now, updatedAt: now }));
    return true;
  });
}

/** Removes the connection and returns what was stored, for the caller to revoke at Google. */
export async function deleteContactsLink(userId: string): Promise<ContactsLinkRecord | null> {
  const ref = links().doc(userId);
  return adminDb().runTransaction(async (tx) => {
    const found = docToObject<ContactsLinkRecord>(await tx.get(ref)) as ContactsLinkRecord | null;
    if (found) tx.delete(ref);
    return found;
  });
}
