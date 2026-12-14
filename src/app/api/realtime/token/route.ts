import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { mintRealtimeToken } from '@/lib/realtime/token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/realtime/token
 * Mints a 60s single-purpose EdDSA WebSocket token so cross-origin realtime
 * connections work reliably without ever placing CH_AT/CH_RT in query strings.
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

  const wsUrl = process.env.NEXT_PUBLIC_REALTIME_WS_URL?.trim() || null;
  if (!wsUrl) {
    return NextResponse.json(
      { enabled: false, wsUrl: null, token: null, expiresIn: 0 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const { token, expiresIn } = await mintRealtimeToken({
    userId: auth.userId,
    sessionId: auth.sessionId,
  });

  return NextResponse.json(
    { enabled: true, wsUrl, token, expiresIn },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

