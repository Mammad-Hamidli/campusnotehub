import 'server-only';
import { piiHash } from '@/lib/crypto/hash';
import { normalizeContactEmail, normalizeContactPhone, sha256Hex } from './normalize';

/**
 * Server-peppered HMAC-SHA256 of a client-computed SHA-256 hex digest.
 * Ensures a database dump alone cannot reverse contact hashes.
 */
export function contactLookupHash(clientSha256Hex: string): string {
  return piiHash(clientSha256Hex.trim().toLowerCase(), 'contact');
}

/**
 * Computes the `contactHashes` lookup array for a user's own phone and email
 * using the exact same normalization + SHA-256 + server HMAC pipeline that
 * `POST /api/me/contacts/match` uses.
 */
export async function computeUserContactHashes(user: {
  phone?: string | null;
  email?: string | null;
}): Promise<string[]> {
  const hashes: string[] = [];

  if (user.phone) {
    const normalizedPhone = normalizeContactPhone(user.phone);
    if (normalizedPhone) {
      const clientHash = await sha256Hex(normalizedPhone);
      hashes.push(contactLookupHash(clientHash));
    }
  }

  if (user.email) {
    const normalizedEmail = normalizeContactEmail(user.email);
    if (normalizedEmail) {
      const clientHash = await sha256Hex(normalizedEmail);
      hashes.push(contactLookupHash(clientHash));
    }
  }

  return [...new Set(hashes)];
}
