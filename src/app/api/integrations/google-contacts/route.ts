import { NextResponse, type NextRequest } from 'next/server';
import { browserOrigin } from '@/lib/app-url';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { providerConfig } from '@/lib/auth/oauth/providers';
import { beginAuthorization, safeReturnTo } from '@/lib/auth/oauth/flow';
import { setBindingCookie } from '@/lib/auth/oauth/http';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';
import {
  CONTACTS_SCOPE,
  ContactsApiError,
  ContactsAuthError,
  disconnectGoogleContacts,
} from '@/lib/google/contacts';
import { syncGoogleContactsForUser } from '@/lib/contacts/match.server';
import { writeAuditLog } from '@/lib/firebase/repositories/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/integrations/google-contacts -> { url }
 *
 * Starts an incremental Google OAuth consent flow for read-only Google
 * Contacts (`contacts.readonly`) so contact matching stays automatic.
 */
export async function POST(request: NextRequest) {
  let auth;
  try {
    auth = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const config = providerConfig('google');
  if (!config) {
    return NextResponse.json({ error: 'search.googleContactsUnavailable' }, { status: 503 });
  }

  const limit = await rateLimit('auth:oauth:start', { ip: clientIp(request.headers) });
  if (!limit.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  const body = (await request.json().catch(() => null)) as { returnTo?: unknown } | null;
  const returnTo = safeReturnTo(body?.returnTo, '/search');

  const { url, binding } = await beginAuthorization({
    config,
    intent: 'contacts',
    userId: auth.userId,
    sessionId: auth.sessionId,
    returnTo,
    userAgent: request.headers.get('user-agent') ?? '',
    requestOrigin: browserOrigin(request),
    scope: `openid email ${CONTACTS_SCOPE}`,
    offline: true,
  });

  const response = NextResponse.json({ url }, { headers: { 'Cache-Control': 'no-store' } });
  return setBindingCookie(response, binding);
}

/**
 * PATCH /api/integrations/google-contacts
 *
 * Runs an immediate sync using the user's existing Google Contacts grant.
 */
export async function PATCH(request: NextRequest) {
  let auth;
  try {
    auth = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const limit = await rateLimit('search', { userId: auth.userId, ip: clientIp(request.headers) });
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }

  try {
    const contacts = await syncGoogleContactsForUser(auth.userId, auth.viewer);
    return NextResponse.json(
      { contacts, lastSyncedAt: new Date().toISOString() },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof ContactsAuthError) {
      return NextResponse.json(
        { error: 'search.googleContactsReconnect', reason: error.reason },
        { status: 409 },
      );
    }
    if (error instanceof ContactsApiError && error.transient) {
      return NextResponse.json({ error: 'errors.generic' }, { status: 503 });
    }
    throw error;
  }
}

/**
 * DELETE /api/integrations/google-contacts
 *
 * Disconnects Google Contacts and revokes the refresh token at Google.
 */
export async function DELETE(request: NextRequest) {
  let auth;
  try {
    auth = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const removed = await disconnectGoogleContacts(auth.userId);
  if (removed) {
    await writeAuditLog({
      actorId: auth.userId,
      action: 'GOOGLE_CONTACTS_DISCONNECTED',
      entityType: 'user',
      entityId: auth.userId,
      userAgent: request.headers.get('user-agent')?.slice(0, 512),
      result: 'SUCCESS',
      after: {},
    });
  }
  return NextResponse.json({ ok: true, removed }, { headers: { 'Cache-Control': 'no-store' } });
}
