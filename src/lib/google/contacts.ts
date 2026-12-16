import { providerConfig } from '@/lib/auth/oauth/providers';
import {
  deleteContactsLink,
  findContactsLink,
  markContactsLinkRevoked,
  openContactsRefreshToken,
} from '@/lib/firebase/repositories/contactsLinks';
import { revokeGoogleToken } from './calendar';

/**
 * Google People API over plain REST: token refresh and connections listing.
 * No `googleapis` dependency - matches the pattern in `src/lib/google/calendar.ts`.
 *
 * Every call has a timeout, and no response body is ever logged.
 */

/** Read-only access to the user's Google Contacts. */
export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CONNECTIONS_URL = 'https://people.googleapis.com/v1/people/me/connections';
const TIMEOUT_MS = 10_000;
const MAX_PAGES = 5;

export class ContactsAuthError extends Error {
  constructor(readonly reason: 'not_connected' | 'revoked' | 'scope' | 'not_configured') {
    super(`contacts auth: ${reason}`);
  }
}

export class ContactsApiError extends Error {
  constructor(
    readonly status: number,
    readonly transient: boolean,
    detail: string,
  ) {
    super(`contacts api ${status}: ${detail}`);
  }
}

function clientCredentials(): { clientId: string; clientSecret: string } {
  const config = providerConfig('google');
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!config || !clientSecret) throw new ContactsAuthError('not_configured');
  return { clientId: config.clientId, clientSecret };
}

const accessTokens = new Map<string, { token: string; expiresAt: number }>();

export function forgetContactsAccessToken(userId: string): void {
  accessTokens.delete(userId);
}

/** Returns a valid access token for the user's Google Contacts, refreshing if needed. */
export async function contactsAccessToken(userId: string): Promise<string> {
  const cached = accessTokens.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const link = await findContactsLink(userId);
  if (!link) throw new ContactsAuthError('not_connected');
  if (link.status !== 'ACTIVE') throw new ContactsAuthError('revoked');
  if (!link.scope.split(' ').includes(CONTACTS_SCOPE)) throw new ContactsAuthError('scope');

  const { clientId, clientSecret } = clientCredentials();
  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: openContactsRefreshToken(link),
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    throw new ContactsApiError(0, true, 'token endpoint unreachable');
  }

  const json = (await response.json().catch(() => null)) as
    | { access_token?: unknown; expires_in?: unknown; error?: unknown }
    | null;

  if (!response.ok) {
    if (json?.error === 'invalid_grant') {
      await markContactsLinkRevoked(userId);
      throw new ContactsAuthError('revoked');
    }
    throw new ContactsApiError(
      response.status,
      response.status >= 500 || response.status === 429,
      `token ${String(json?.error ?? '')}`,
    );
  }
  if (typeof json?.access_token !== 'string') {
    throw new ContactsApiError(502, true, 'token response without access_token');
  }

  const lifetimeS = typeof json.expires_in === 'number' ? json.expires_in : 3600;
  accessTokens.set(userId, { token: json.access_token, expiresAt: Date.now() + (lifetimeS - 60) * 1000 });
  return json.access_token;
}

type PeopleConnectionsResponse = {
  connections?: Array<{
    phoneNumbers?: Array<{ canonicalForm?: string; value?: string }>;
    emailAddresses?: Array<{ value?: string }>;
  }>;
  nextPageToken?: string;
};

/**
 * Fetches phone numbers and email addresses from the user's Google Contacts
 * via the People API. Never persists raw contact values.
 */
export async function fetchGoogleContactDetails(
  userId: string,
): Promise<{ phones: string[]; emails: string[] }> {
  const phones: string[] = [];
  const emails: string[] = [];
  let pageToken: string | undefined;
  let retriedAuth = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const token = await contactsAccessToken(userId);
    const url = new URL(CONNECTIONS_URL);
    url.searchParams.set('personFields', 'phoneNumbers,emailAddresses');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    let res: Response;
    try {
      res = await fetch(url, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch {
      throw new ContactsApiError(0, true, 'people api unreachable');
    }

    if (res.status === 401 && !retriedAuth) {
      forgetContactsAccessToken(userId);
      retriedAuth = true;
      page--;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      await markContactsLinkRevoked(userId);
      throw new ContactsAuthError('revoked');
    }

    if (!res.ok) {
      throw new ContactsApiError(res.status, res.status >= 500 || res.status === 429, `people api ${res.status}`);
    }

    const body = (await res.json().catch(() => null)) as PeopleConnectionsResponse | null;
    for (const person of body?.connections ?? []) {
      for (const p of person.phoneNumbers ?? []) {
        const val = p.canonicalForm ?? p.value;
        if (val) phones.push(val);
      }
      for (const e of person.emailAddresses ?? []) {
        if (e.value) emails.push(e.value);
      }
    }

    if (!body?.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return { phones, emails };
}

/**
 * Removes a user's Google Contacts connection and revokes the grant at Google
 * (best effort). Used by the Disconnect button and account deletion.
 */
export async function disconnectGoogleContacts(userId: string): Promise<boolean> {
  const link = await deleteContactsLink(userId);
  forgetContactsAccessToken(userId);
  if (!link) return false;
  try {
    await revokeGoogleToken(openContactsRefreshToken(link));
  } catch {
    // Unopenable after a vault key change: the stored copy is gone either way.
  }
  return true;
}
