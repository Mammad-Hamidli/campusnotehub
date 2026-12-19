import { NextResponse, type NextRequest } from 'next/server';
import { NotificationType } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can } from '@/lib/permissions';
import { findVisiblePost } from '@/lib/feed/visibility';
import { findCommentById, setCommentLike } from '@/lib/firebase/repositories/posts';
import { findUserById } from '@/lib/firebase/repositories/users';
import { createNotification } from '@/lib/firebase/repositories/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(
  request: NextRequest,
  { postId, commentId }: { postId: string; commentId: string },
  liked: boolean,
) {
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

  if (!can(viewer, 'feed:react')) {
    return NextResponse.json({ error: 'errors.forbidden' }, { status: 403 });
  }

  const [post, comment] = await Promise.all([
    findVisiblePost(postId, viewer),
    findCommentById(commentId),
  ]);
  if (!post || !comment || comment.postId !== postId || comment.isDeleted) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  const { likeCount, changed } = await setCommentLike(commentId, userId, liked);

  if (liked && changed && comment.authorId !== userId) {
    const actor = await findUserById(userId);
    const actorNickname = actor?.nickname ?? '';
    await createNotification({
      userId: comment.authorId,
      type: NotificationType.COMMENT_LIKE,
      titleKey: 'notifications.commentLike.title',
      bodyKey: 'notifications.commentLike.body',
      params: {
        actorId: userId,
        actorNickname,
        nickname: actorNickname,
        postId,
        commentId,
      },
      linkUrl: `/dashboard?post=${encodeURIComponent(postId)}&comment=${encodeURIComponent(commentId)}`,
    });
  }

  return NextResponse.json({ liked, likeCount }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string; commentId: string }> },
) {
  return handle(request, await params, true);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string; commentId: string }> },
) {
  return handle(request, await params, false);
}
