import { NextResponse, type NextRequest } from 'next/server';
import { PostVisibility } from '@/lib/enums';
import { z } from 'zod';
import { getViewer, requireSession, UnauthorizedError } from '@/lib/auth/session';
import { can, ForbiddenError } from '@/lib/permissions';
import { rateLimit, clientIp, isCloudflareRateLimitConfigured } from '@/lib/security/ratelimit';
import { toPlainText } from '@/lib/security/plainText';
import { serializePost } from '@/lib/feed/serialize';
import { resolveViewerAudience } from '@/lib/feed/visibility';
import { createPost, feedPage, likedPostIds, findSavedPostIds, newPostId, type PostRecord } from '@/lib/firebase/repositories/posts';
import { findUserById, findUsersByIds, type UserRecord } from '@/lib/firebase/repositories/users';
import { followerIds } from '@/lib/firebase/repositories/follows';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { claimMediaAssets } from '@/lib/firebase/repositories/media';
import { upsertTags } from '@/lib/firebase/repositories/tags';
import { MAX_POST_TAGS, TAG_PATTERN } from '@/lib/feed/hashtags';
import { mediaIdFromKey } from '@/lib/media/images';
import { isPubliclyVisible } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { notifyMentionedUsers } from '@/lib/mentions/mentions';
import { notifyFriendsAboutPost } from '@/lib/feed/friendPostNotifications';
import { afterResponse } from '@/lib/after-response';
import { getOrLoadServerCache, invalidateServerCache } from '@/lib/cache/server-ttl';

export const runtime = 'nodejs';

const querySchema = z.object({
  /** Keyset cursor: "<iso timestamp>_<postId>". */
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  filter: z.enum(['all', 'university', 'following', 'friends']).default('all'),
  tag: z.string().max(50).optional(),
  universityId: z.string().min(1).max(64).optional(),
  /** One author's posts, for their profile page. A user id. */
  authorId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});

/**
 * GET /api/feed
 *
 * Keyset pagination, not OFFSET. An offset-paginated feed re-reads and
 * discards every earlier row on each page, so page 50 costs fifty times page
 * 1, and any post created mid-scroll shifts the window and duplicates or skips
 * an item. The composite (createdAt DESC, id DESC) index makes each page a
 * bounded index scan regardless of depth.
 */
export async function GET(request: NextRequest) {
  const viewer = await getViewer();
  const params = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!params.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }
  const { cursor, limit, filter, tag, universityId, authorId } = params.data;

  /**
   * The rate check and the viewer's entitlements, together: neither depends on
   * the other, so the feed pays one round trip for both instead of two.
   *
   * The entitlements come from the viewer's OWN record, never the query
   * string: trusting `?universityId=` here would let anyone read another
   * university's private feed by editing the URL. They are the audience tokens
   * that replace the old SQL `OR` - see src/lib/feed/audience.ts.
   */
  const shouldRateLimitFeed = !viewer || isCloudflareRateLimitConfigured();
  const [rate, audience] = await Promise.all([
    shouldRateLimitFeed
      ? rateLimit('search', { userId: viewer?.id, ip: clientIp(request.headers) })
      : Promise.resolve({ ok: true, remaining: 1, retryAfterSeconds: 0 }),
    resolveViewerAudience(viewer),
  ]);
  if (!rate.ok) return NextResponse.json({ error: 'errors.rateLimited' }, { status: 429 });

  let cursorDate: Date | null = null;
  if (cursor) {
    const [cursorTime] = cursor.split('_');
    const parsedDate = cursorTime ? new Date(cursorTime) : new Date(NaN);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
    }
    cursorDate = parsedDate;
  }

  /**
   * The `university` tab narrows to the viewer's own university feed. An
   * explicit ?universityId= is only honoured for browsing another
   * university's PUBLIC posts, which the audience tokens already limit - a
   * viewer without a UNI token for that institution simply matches none of
   * its UNIVERSITY_ONLY posts.
   */
  const narrowUniversityId =
    filter === 'following' || filter === 'friends'
      ? null
      : filter === 'university' && viewer
        ? audience.universityId
        : (universityId ?? null);

  // The `following` and `friends` tabs are presentation filters over posts
  // the viewer may already see, independent of university.
  let filteredAuthors: string[] | null = null;
  if (filter === 'following') {
    filteredAuthors = viewer ? audience.followingIds : [];
  } else if (filter === 'friends') {
    if (!viewer || audience.followingIds.length === 0) {
      filteredAuthors = [];
    } else {
      const followersSet = new Set(await followerIds(viewer.id));
      filteredAuthors = audience.followingIds.filter((id) => followersSet.has(id));
    }
  }

  const isCacheablePublicFirstPage =
    !viewer &&
    !cursor &&
    !tag &&
    !authorId &&
    (filter === 'all' || Boolean(narrowUniversityId));

  const buildFeedPayload = async () => {
    let visible: PostRecord[] = [];
    let authors = new Map<string, UserRecord>();
    let nextCursor: string | null = null;

    if (narrowUniversityId && !authorId) {
      const target = limit + 1;
      const batchSize = Math.min(60, Math.max(limit * 3, 30));
      const matched: PostRecord[] = [];
      let scanBefore = cursorDate;
      let lastScanned: PostRecord | null = null;
      let scanHasMore = false;

      for (let attempt = 0; attempt < 3 && matched.length < target; attempt++) {
        const batch = await feedPage({
          tokens: audience.tokens,
          limit: batchSize,
          before: scanBefore,
          authorIds: filteredAuthors,
          tagSlug: tag ? tag.toLowerCase() : null,
        });

        if (batch.rows.length === 0) {
          scanHasMore = false;
          break;
        }

        const missingAuthorIds = [...new Set(batch.rows.map((p) => p.authorId))].filter((id) => !authors.has(id));
        if (missingAuthorIds.length > 0) {
          const loadedAuthors = await findUsersByIds(missingAuthorIds);
          for (const [id, record] of loadedAuthors.entries()) authors.set(id, record);
        }

        for (const post of batch.rows) {
          const author = authors.get(post.authorId);
          if (!isPubliclyVisible(author)) continue;
          const postMatchesUni =
            post.universityId === narrowUniversityId ||
            (!post.universityId && author?.universityId === narrowUniversityId);
          if (!postMatchesUni) continue;
          matched.push(post);
          if (matched.length >= target) break;
        }

        const tail = batch.rows[batch.rows.length - 1];
        lastScanned = tail;
        scanHasMore = batch.hasMore;
        if (!batch.hasMore) break;
        if (scanBefore && tail.createdAt.getTime() >= scanBefore.getTime()) {
          scanHasMore = false;
          break;
        }
        scanBefore = tail.createdAt;
      }

      const hasMoreResult = matched.length > limit || scanHasMore;
      visible = matched.length > limit ? matched.slice(0, limit) : matched;
      const cursorAnchor = matched.length > limit ? visible[visible.length - 1] : lastScanned;
      nextCursor =
        hasMoreResult && cursorAnchor
          ? `${cursorAnchor.createdAt.toISOString()}_${cursorAnchor.id}`
          : null;
    } else {
      const { rows, hasMore } = await feedPage({
        tokens: audience.tokens,
        limit,
        before: cursorDate,
        universityId: authorId ? narrowUniversityId : null,
        // A profile's own list narrows the same way the 'following' tab does: a
        // presentation filter over posts the audience tokens already allow.
        authorIds: authorId ? [authorId] : filteredAuthors,
        tagSlug: tag ? tag.toLowerCase() : null,
      });

      authors = await findUsersByIds(rows.map((p) => p.authorId));
      visible = rows.filter((post) => isPubliclyVisible(authors.get(post.authorId)));
      const lastScanned = rows.at(-1);
      nextCursor =
        hasMore && lastScanned
          ? `${lastScanned.createdAt.toISOString()}_${lastScanned.id}`
          : null;
    }

    const avatarCheckAuthorIds = [...authors.values()]
      .filter((a) => (a.showAvatar ?? 'PUBLIC') !== 'PUBLIC')
      .map((a) => a.id);

    const [universities, liked, saved, relationships] = await Promise.all([
      findUniversitiesByIds(
        [...authors.values()].map((a) => a.universityId).filter((id): id is string => Boolean(id)),
      ),
      viewer ? likedPostIds(visible.map((p) => p.id), viewer.id) : Promise.resolve(new Set<string>()),
      viewer ? findSavedPostIds(viewer.id, visible.map((p) => p.id)) : Promise.resolve(new Set<string>()),
      visibilityRelationshipsFor(avatarCheckAuthorIds, viewer),
    ]);

    return {
      // One serialiser for both routes - see src/lib/feed/serialize.ts for why
      // hand-spreading the row here was the source of the `tags is undefined`
      // crash on newly created posts.
      posts: visible.map((post) => {
        const author = authors.get(post.authorId) ?? null;
        return serializePost(post, {
          author,
          university: author?.universityId
            ? universities.get(author.universityId) ?? null
            : null,
          viewerId: viewer?.id,
          viewer,
          relationship: author ? relationships.get(author.id) : undefined,
          likedByViewer: liked.has(post.id),
          savedByViewer: saved.has(post.id),
        });
      }),
      nextCursor,
    };
  };

  if (isCacheablePublicFirstPage) {
    const cacheKey = `feed:public:v1:${narrowUniversityId ?? 'all'}:${limit}`;
    const payload = await getOrLoadServerCache(cacheKey, buildFeedPayload, {
      ttlMs: 30_000,
      shared: true,
    });
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' },
    });
  }

  return NextResponse.json(await buildFeedPayload(), { headers: { 'Cache-Control': 'no-store' } });
}

const createSchema = z.object({
  // Sanitised BEFORE the length checks, so a body that is only markup counts
  // as empty. The pre-transform max bounds the sanitiser's work. Empty is
  // allowed only alongside an image (refined below).
  body: z.string().max(4000).transform(toPlainText).pipe(z.string().max(2000)),
  visibility: z.nativeEnum(PostVisibility).default(PostVisibility.PUBLIC),
  universityId: z.string().min(1).max(64).optional(),
  tags: z.array(z.string().regex(TAG_PATTERN)).max(MAX_POST_TAGS).default([]),
  /**
   * Images, as keys returned by POST /api/media.
   *
   * The client sends only a KEY - never bytes, never a URL it chose. The
   * dimensions it sends are ignored in favour of the ones recorded when the
   * asset was processed, because a client that can set width/height can set
   * them to values that break every layout on the page.
   */
  media: z
    .array(
      z.object({
        storageKey: z.string().max(200),
        width: z.number().int().optional(),
        height: z.number().int().optional(),
        altText: z.string().max(600).transform(toPlainText).pipe(z.string().max(300)).optional(),
      }),
    )
    .max(4)
    .default([]),
}).refine((post) => post.body.trim().length > 0 || post.media.length > 0);

/** POST /api/feed - unverified users may post; only earning is gated. */
export async function POST(request: NextRequest) {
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

  /**
   * Answered, never thrown: a thrown ForbiddenError that nothing caught gave
   * a frozen account a 500 with a stack trace instead of a clean 403 with a
   * message it could act on.
   *
   * This is the check that stops a frozen or suspended account from posting:
   * 'feed:post' is absent from ALWAYS_ALLOWED, so a SUSPENDED viewer fails it.
   */
  if (!can(viewer, 'feed:post')) {
    return NextResponse.json(
      { error: new ForbiddenError('feed:post').messageKey },
      { status: 403 },
    );
  }

  const rate = await rateLimit('feed:post', { userId, ip: clientIp(request.headers) });
  if (!rate.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const parsed = createSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }
  const input = parsed.data;

  // UNIVERSITY_ONLY must resolve to the author's own university; accepting a
  // client-supplied id would let anyone post into any university's feed.
  const author = await findUserById(userId);
  if (!author) {
    return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
  }

  /**
   * The tags are attached INSIDE the transaction, then the finished row is
   * re-read with the shared include before returning.
   *
   * Re-reading is deliberate. The `create` cannot include relations that its
   * own subsequent statements are still writing, so its result would carry an
   * empty tag list even for a post that has tags - which is a subtler version
   * of the bug this change fixes. One extra indexed read by primary key is a
   * fair price for the response being the truth about what was stored.
   */
  /**
   * Every referenced asset must exist, belong to THIS user, and not already be
   * attached to another post.
   *
   * All three matter and none can be skipped:
   *  - existence, or a post carries a key that 404s as a broken image;
   *  - ownership, or anyone can attach a stranger's image to their own post
   *    simply by quoting its key, which is both theft and a way to put someone
   *    else's photo under text they never wrote;
   *  - unattached, so one upload cannot be fanned out across many posts and a
   *    later deletion has one place to clean up.
   *
   * The dimensions come from the ASSET, not from the request body.
   */
  const requestedIds = input.media
    .map((m) => mediaIdFromKey(m.storageKey))
    .filter((id): id is string => id !== null);

  if (requestedIds.length !== input.media.length) {
    return NextResponse.json({ error: 'feed.image.errors.invalidKey' }, { status: 400 });
  }

  /**
   * Claim the assets BEFORE the post is written.
   *
   * Under Postgres this happened inside the same transaction as the insert, so
   * an asset could not be claimed by a post that then rolled back. Firestore
   * cannot span the two, so the order is chosen for the failure that is
   * recoverable rather than the one that is not:
   *
   *   claim-then-create  -> a crash strands an asset marked attached with no
   *                         post. The image is orphaned; nobody is harmed and
   *                         a sweep can reclaim it.
   *   create-then-claim  -> a crash leaves an UNCLAIMED asset already visible
   *                         in a published post, so a second request could
   *                         attach the same image to a second post. That is
   *                         the race the claim exists to prevent.
   *
   * claimMediaAssets is a transaction over the asset documents themselves, so
   * two concurrent posts cannot both claim the same asset.
   */
  const claim = await claimMediaAssets(requestedIds, userId);
  if (!claim.ok) {
    // Deliberately one message for "no such asset", "not yours" and "already
    // used". Distinguishing them tells a caller which keys exist.
    return NextResponse.json({ error: 'feed.image.errors.invalidKey' }, { status: 400 });
  }
  const orderedAssets = claim.assets;

  /**
   * Tags are upserted first so the post can embed their resolved labels.
   * Blocked tags are dropped, exactly as the SQL version skipped creating the
   * join row for them.
   */
  const tags = await upsertTags(input.tags);

  const postId = newPostId();
  const post = await createPost({
    id: postId,
    authorId: userId,
    body: input.body,
    visibility: input.visibility,
    universityId: author.universityId ?? null,
    tags,
    media: orderedAssets.map((asset, i) => ({
      id: asset.id,
      storageKey: `db://media/${asset.id}`,
      // The encoder's own values, not the client's claim.
      mimeType: asset.mime,
      width: asset.width,
      height: asset.height,
      altText: input.media[i]?.altText ?? asset.altText,
      position: i,
    })),
  });
  invalidateServerCache('feed:', { prefix: true });

  /**
   * Serialised through the SAME function the feed listing uses, so a created
   * post and a listed post are indistinguishable to the client: `tags` and
   * `media` are always arrays, the author always carries a nickname, and
   * shareCount is 0 rather than undefined. A brand-new post has no reposts,
   * hence the literal.
   */
  const university = author.universityId
    ? (await findUniversitiesByIds([author.universityId])).get(author.universityId) ?? null
    : null;

  const mentionedUserIds = await notifyMentionedUsers({
    actorId: userId,
    actorNickname: author.nickname,
    text: input.body,
    postId: post.id,
    linkUrl: `/dashboard?post=${encodeURIComponent(post.id)}`,
  });

  afterResponse('friend-post-notifications', () =>
    notifyFriendsAboutPost({
      authorId: userId,
      authorNickname: author.nickname,
      postId: post.id,
      visibility: post.visibility,
      universityId: post.universityId,
      excludeUserIds: mentionedUserIds,
    }),
  );

  return NextResponse.json(
    {
      post: serializePost(post, {
        author,
        university,
        viewerId: userId,
        viewer,
        // A brand-new post has no reposts and cannot already be liked.
        shareCount: 0,
        likedByViewer: false,
      }),
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
