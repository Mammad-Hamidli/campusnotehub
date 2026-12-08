import { NextResponse, type NextRequest } from 'next/server';
import { AccountStatus } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { findUserById, updateUser } from '@/lib/firebase/repositories/users';
import { IMAGE_REJECTION_KEY, MAX_IMAGE_BYTES } from '@/lib/media/images';
import { coverUrlFor, processCover, releaseCover, storeCover } from '@/lib/media/cover';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function session(request: NextRequest) {
  try {
    return await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) return null;
    throw error;
  }
}

/**
 * POST /api/me/cover - upload or replace the profile cover banner (multipart `file`).
 */
export async function POST(request: NextRequest) {
  const auth = await session(request);
  if (!auth) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
  const { userId, viewer } = auth;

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

  if (!(request.headers.get('content-type') ?? '').toLowerCase().includes('multipart/form-data')) {
    return NextResponse.json({ error: 'errors.unsupportedMediaType' }, { status: 415 });
  }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES + 1024 * 1024) {
    return NextResponse.json({ error: 'feed.image.errors.tooLarge' }, { status: 413 });
  }

  const entry = (await request.formData()).get('file');
  if (!(entry instanceof File)) {
    return NextResponse.json({ error: 'feed.image.errors.missing' }, { status: 400 });
  }
  if (entry.size > MAX_IMAGE_BYTES) {
    return NextResponse.json({ error: 'feed.image.errors.tooLarge' }, { status: 413 });
  }

  const input = Buffer.from(await entry.arrayBuffer());
  try {
    const verdict = await processCover(input);
    if (!verdict.ok) {
      return NextResponse.json({ error: IMAGE_REJECTION_KEY[verdict.reason] }, { status: 400 });
    }

    const user = await findUserById(userId);
    if (!user) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

    const asset = await storeCover(userId, verdict.image);
    const coverUrl = coverUrlFor(asset.id);
    await updateUser(userId, { coverUrl });
    await releaseCover(userId, user.coverUrl);

    return NextResponse.json({ coverUrl }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[cover] upload failed', error);
    return NextResponse.json({ error: 'feed.image.errors.uploadFailed' }, { status: 502 });
  } finally {
    input.fill(0);
  }
}

/**
 * DELETE /api/me/cover - remove the profile cover banner.
 */
export async function DELETE(request: NextRequest) {
  const auth = await session(request);
  if (!auth) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

  const user = await findUserById(auth.userId);
  if (!user) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

  await updateUser(auth.userId, { coverUrl: null });
  await releaseCover(auth.userId, user.coverUrl);
  return NextResponse.json({ coverUrl: null }, { headers: { 'Cache-Control': 'no-store' } });
}
