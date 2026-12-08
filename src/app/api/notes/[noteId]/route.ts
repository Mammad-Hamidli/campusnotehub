import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { deletePendingNote } from '@/lib/firebase/repositories/notes';
import { writeAuditLog } from '@/lib/firebase/repositories/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DELETE /api/notes/:noteId
 *
 * Allows the author to withdraw/cancel their own note submission while it is
 * still pending admin review (`status === PENDING_REVIEW`).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ noteId: string }> },
) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const { noteId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(noteId)) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  const outcome = await deletePendingNote(noteId, userId);
  if (outcome === 'not_found') {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }
  if (outcome === 'forbidden') {
    return NextResponse.json({ error: 'errors.forbidden' }, { status: 403 });
  }
  if (outcome === 'not_pending') {
    return NextResponse.json({ error: 'notes.withdrawNotPending' }, { status: 409 });
  }

  await writeAuditLog({
    actorId: userId,
    action: 'NOTE_WITHDRAWN',
    entityType: 'note',
    entityId: noteId,
    userAgent: request.headers.get('user-agent')?.slice(0, 512),
  });

  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
