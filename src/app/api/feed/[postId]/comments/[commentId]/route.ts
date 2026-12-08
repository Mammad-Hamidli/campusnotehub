import { NextResponse, type NextRequest } from 'next/server';
import { UserRole } from '@/lib/enums';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { deleteComment, findCommentById, findPostById } from '@/lib/firebase/repositories/posts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * DELETE /api/feed/:postId/comments/:commentId
 *
 * Deletes a comment (comment author, post author, or staff).
 * If the comment has replies, it is soft-deleted as a placeholder so the
 * reply subtree remains reachable; otherwise the document is removed and
 * counts on both the post and parent comment are decremented transactionally.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string; commentId: string }> },
) {
  let session;
  try {
    session = await requireSession(request);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const { postId, commentId } = await params;
  const [post, comment] = await Promise.all([findPostById(postId), findCommentById(commentId)]);
  if (!post || post.isDeleted || !comment || comment.postId !== postId || comment.isDeleted) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  const isCommentAuthor = comment.authorId === session.userId;
  const isPostAuthor = post.authorId === session.userId;
  const isStaff =
    session.viewer.role === UserRole.ADMIN || session.viewer.role === UserRole.MODERATOR;

  if (!isCommentAuthor && !isPostAuthor && !isStaff) {
    return NextResponse.json({ error: 'errors.forbidden' }, { status: 403 });
  }

  const result = await deleteComment(postId, commentId);
  if (!result) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}
