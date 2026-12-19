import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { loadFollowingSummary } from '@/lib/feed/initial';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/me/following - the handles the viewer follows, lowercased, plus
 * lightweight user profiles for the feed stories bar.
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

  const follows = await followingIds(userId);
  const summary = await loadFollowingSummary({ viewer, followingIds: follows });

  return NextResponse.json(summary, { headers: { 'Cache-Control': 'no-store' } });
}
