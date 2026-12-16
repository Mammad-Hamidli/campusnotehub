import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { matchAndPersistContactHashes } from '@/lib/contacts/match.server';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_HASHES = 500;

const matchSchema = z.object({
  hashes: z
    .array(z.string().trim().regex(/^[a-f0-9]{64}$/i, 'errors.validationFailed'))
    .max(MAX_HASHES),
});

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

  const contacts = await matchAndPersistContactHashes(userId, viewer, parsed.data.hashes);
  return NextResponse.json({ contacts }, { headers: { 'Cache-Control': 'no-store' } });
}
