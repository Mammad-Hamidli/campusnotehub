import { NextResponse, type NextRequest } from 'next/server';
import { AccountStatus } from '@/lib/enums';
import { getViewer } from '@/lib/auth/session';
import { usernameKey } from '@/lib/auth/username';
import { findUserByNickname, findUsersByIds, type UserRecord } from '@/lib/firebase/repositories/users';
import {
  findPostsByIds,
  findSavedPostIds,
  likedPostIds,
  listCommentsByAuthor,
  listLikedPostIds,
} from '@/lib/firebase/repositories/posts';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { resolveViewerAudience } from '@/lib/feed/visibility';
import { serializePost } from '@/lib/feed/serialize';
import { mediaThumbUrlFromKey } from '@/lib/media/constants';
import { isPubliclyVisible } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isListable(user: UserRecord | null): user is UserRecord {
  return Boolean(
    user &&
      !user.deletedAt &&
      user.accountStatus !== AccountStatus.BANNED &&
      user.accountStatus !== AccountStatus.DELETED &&
      user.profileIncomplete !== true,
  );
}

/**
 * GET /api/users/[nickname]/activity?tab=comments|likes
 *
 * Returns a user's comments or liked posts. Strictly private by default:
 * only the owner can view unless `showComments` / `showLikedPosts` is explicitly
 * enabled, and every returned post/comment is still filtered through the
 * viewer's audience rules so private posts never leak.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nickname: string }> },
) {
  const { nickname } = await params;
  const tab = request.nextUrl.searchParams.get('tab');
  if (tab !== 'comments' && tab !== 'likes') {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  const key = usernameKey(decodeURIComponent(nickname));
  if (!key) return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });

  const [viewer, target] = await Promise.all([getViewer(), findUserByNickname(key)]);
  if (!isListable(target)) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
  }

  const isSelf = viewer?.id === target.id;
  if (tab === 'likes' && !isSelf && target.showLikedPosts !== true) {
    return NextResponse.json(
      { error: 'errors.forbidden' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  if (tab === 'comments' && !isSelf && target.showComments !== true) {
    return NextResponse.json(
      { error: 'errors.forbidden' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const audience = await resolveViewerAudience(viewer);
  const allowedTokens = new Set(audience.tokens);

  if (tab === 'likes') {
    const ids = await listLikedPostIds(target.id, 60);
    if (ids.length === 0) {
      return NextResponse.json({ posts: [] }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const byId = new Map((await findPostsByIds(ids)).map((post) => [post.id, post]));
    const rows = ids
      .map((id) => byId.get(id))
      .filter(
        (post): post is NonNullable<typeof post> =>
          Boolean(post && !post.isDeleted && (post.audience ?? []).some((tok) => allowedTokens.has(tok))),
      );

    const authors = await findUsersByIds(rows.map((p) => p.authorId));
    const visible = rows.filter((p) => isPubliclyVisible(authors.get(p.authorId)));
    const visibleIds = visible.map((p) => p.id);

    const [universities, viewerLiked, viewerSaved, relationships] = await Promise.all([
      findUniversitiesByIds(
        [...authors.values()]
          .map((a) => a.universityId)
          .filter((id): id is string => Boolean(id)),
      ),
      viewer ? likedPostIds(visibleIds, viewer.id) : Promise.resolve(new Set<string>()),
      viewer ? findSavedPostIds(viewer.id, visibleIds) : Promise.resolve(new Set<string>()),
      visibilityRelationshipsFor([...authors.keys()], viewer),
    ]);

    return NextResponse.json(
      {
        posts: visible.map((post) => {
          const author = authors.get(post.authorId) ?? null;
          return serializePost(post, {
            author,
            university: author?.universityId ? universities.get(author.universityId) ?? null : null,
            viewerId: viewer?.id ?? null,
            viewer,
            relationship: author ? relationships.get(author.id) : undefined,
            likedByViewer: viewerLiked.has(post.id),
            savedByViewer: viewerSaved.has(post.id),
          });
        }),
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  // tab === 'comments'
  const commentRows = await listCommentsByAuthor(target.id, 60);
  if (commentRows.length === 0) {
    return NextResponse.json({ comments: [] }, { headers: { 'Cache-Control': 'private, no-store' } });
  }

  const uniquePostIds = [...new Set(commentRows.map((c) => c.postId))];
  const postDocs = await findPostsByIds(uniquePostIds);
  const postById = new Map(postDocs.map((p) => [p.id, p]));
  const postAuthors = await findUsersByIds(postDocs.map((p) => p.authorId));

  const items = commentRows
    .map((comment) => {
      const post = postById.get(comment.postId);
      if (!post || post.isDeleted) return null;
      if (!(post.audience ?? []).some((tok) => allowedTokens.has(tok))) return null;
      const postAuthor = postAuthors.get(post.authorId);
      if (!isPubliclyVisible(postAuthor)) return null;
      const firstMedia = post.media?.[0] ?? null;
      return {
        id: comment.id,
        postId: comment.postId,
        parentId: comment.parentId ?? null,
        body: comment.body,
        likeCount: comment.likeCount ?? 0,
        createdAt: comment.createdAt.toISOString(),
        href: `/dashboard?post=${encodeURIComponent(comment.postId)}&comment=${encodeURIComponent(comment.id)}`,
        post: {
          id: post.id,
          snippet: post.body ? post.body.slice(0, 120) : '',
          authorNickname: postAuthor?.nickname ?? 'unknown',
          thumbUrl: firstMedia ? mediaThumbUrlFromKey(firstMedia.storageKey) : null,
        },
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return NextResponse.json({ comments: items }, { headers: { 'Cache-Control': 'private, no-store' } });
}
