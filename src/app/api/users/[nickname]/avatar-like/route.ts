import { NextResponse, type NextRequest } from 'next/server';
import { AccountStatus } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { usernameKey } from '@/lib/auth/username';
import { findUserById, findUserByNickname } from '@/lib/firebase/repositories/users';
import { likeAvatar, unlikeAvatar } from '@/lib/firebase/repositories/avatarLikes';
import { visibleAvatar } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: NextRequest, nicknameParam: string, like: boolean) {
  let auth;
  try {
    auth = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }
  const { userId, viewer } = auth;

  if (viewer.profileIncomplete) {
    return NextResponse.json({ error: 'onboarding.restricted' }, { status: 403 });
  }
  if (viewer.accountStatus !== AccountStatus.ACTIVE && viewer.accountStatus !== AccountStatus.RESTRICTED) {
    return NextResponse.json({ error: 'errors.forbidden' }, { status: 403 });
  }

  const rate = await rateLimit('profile:avatar', { userId, ip: clientIp(request.headers) });
  if (!rate.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const key = usernameKey(decodeURIComponent(nicknameParam));
  const target = key ? await findUserByNickname(key) : null;
  if (
    !target ||
    target.deletedAt ||
    target.accountStatus === AccountStatus.BANNED ||
    target.accountStatus === AccountStatus.DELETED ||
    target.profileIncomplete === true
  ) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }
  if (target.id === userId) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  if (like) {
    const relMap = await visibilityRelationshipsFor([target.id], viewer);
    const rel = relMap.get(target.id) ?? 'NONE';
    if (!visibleAvatar(target, viewer, rel)) {
      return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
    }
    const me = await findUserById(userId);
    if (!me) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

    const outcome = await likeAvatar({
      targetId: target.id,
      viewerId: userId,
      viewerNickname: me.nickname,
    });
    if (!outcome.ok) {
      const status = outcome.reason === 'BLOCKED' ? 403 : outcome.reason === 'SELF' ? 400 : 404;
      return NextResponse.json({ error: 'errors.notFound' }, { status });
    }
    return NextResponse.json({ liked: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const outcome = await unlikeAvatar({ targetId: target.id, viewerId: userId });
  if (!outcome.ok) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }
  return NextResponse.json({ liked: false }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ nickname: string }> }) {
  const { nickname } = await params;
  return handle(request, nickname, true);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ nickname: string }> }) {
  const { nickname } = await params;
  return handle(request, nickname, false);
}
