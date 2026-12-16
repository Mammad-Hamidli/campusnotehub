import { NextResponse, type NextRequest } from 'next/server';
import { markRefreshed, rotateSession, UnauthorizedError } from '@/lib/auth/session';
import { safeInternalPath } from '@/lib/security/safe-redirect';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Session refresh.
 *
 * The access token (CH_AT) lives 15 minutes for students and its cookie
 * expires with it. The refresh token (CH_RT) lives 30 days but is scoped to
 * `path=/api/auth`, so it only ever reaches THIS route. Without this route
 * rotateSession() had no caller and every student was bounced to /login a
 * quarter of an hour after signing in.
 *
 * GET  - navigation. The middleware redirects a protected page request with no
 *        valid access token here; on success the browser is sent back to
 *        `next` with fresh cookies, otherwise to /login?next=...
 * POST - background. SessionKeeper calls it once when an API request returns
 *        401, then replays the request.
 *
 * Cookies are deliberately NOT cleared on failure: a failure can be the loser
 * of a concurrent refresh whose winner has just written fresh cookies to the
 * same jar. /logout remains the one place that clears them.
 */

/** Same-origin paths only: `//host` and `/\host` would be open redirects. */
function safeNext(value: string | null): string {
  return safeInternalPath(value, '/dashboard');
}

async function refresh(request: NextRequest) {
  const token = request.cookies.get('CH_RT')?.value;
  if (!token) return null;
  try {
    return await rotateSession(token, request.headers.get('user-agent') ?? '');
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json(
      { error: 'errors.forbidden' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  let session;
  try {
    session = await refresh(request);
  } catch {
    // Transient server failure: NOT a sign-out. 503 tells the client to retry.
    return NextResponse.json(
      { error: 'errors.unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } },
    );
  }
  if (!session) {
    return NextResponse.json(
      { error: 'errors.sessionExpired' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  // Background POST refreshes must not set the 15s CH_RF loop-breaker; otherwise
  // a PWA update reload right after refreshing skips GET /api/auth/refresh.
  return session.applyCookies(response);
}

export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get('next'));
  let session;
  try {
    session = await refresh(request);
  } catch {
    // Transient failure: send the user back where they were instead of to /login.
    return markRefreshed(
      NextResponse.redirect(new URL(next, request.url), { headers: { 'Cache-Control': 'no-store' } }),
    );
  }

  if (!session) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', next);
    const response = NextResponse.redirect(login);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const response = NextResponse.redirect(new URL(next, request.url));
  response.headers.set('Cache-Control', 'no-store');
  return markRefreshed(session.applyCookies(response));
}
