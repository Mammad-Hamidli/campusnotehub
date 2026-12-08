import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NotificationType } from '@/lib/enums';

vi.mock('server-only', () => ({}));

const sessionState = { userId: 'u_actor', viewer: { id: 'u_actor', role: 'STUDENT' } };
vi.mock('@/lib/auth/session', () => ({
  getViewer: vi.fn(async () => sessionState.viewer),
  requireSession: vi.fn(async () => sessionState),
  UnauthorizedError: class UnauthorizedError extends Error {},
}));

vi.mock('@/lib/permissions', () => ({
  can: vi.fn(() => true),
  ForbiddenError: class ForbiddenError extends Error {
    messageKey = 'errors.forbidden';
  },
}));

vi.mock('@/lib/security/ratelimit', () => ({
  rateLimit: vi.fn(async () => ({ ok: true, remaining: 10, retryAfterSeconds: 0 })),
  clientIp: () => '127.0.0.1',
}));

const postMock = {
  id: 'p1',
  authorId: 'u_post_author',
  isDeleted: false,
  commentCount: 5,
};
vi.mock('@/lib/feed/visibility', () => ({
  findVisiblePost: vi.fn(async () => postMock),
}));

const findCommentById = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const createComment = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const listComments = vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []);
const likedCommentIds = vi.fn<(...args: unknown[]) => Promise<Set<string>>>(async () => new Set<string>());

vi.mock('@/lib/firebase/repositories/posts', () => ({
  findCommentById: (...args: unknown[]) => findCommentById(...args),
  createComment: (...args: unknown[]) => createComment(...args),
  listComments: (...args: unknown[]) => listComments(...args),
  likedCommentIds: (...args: unknown[]) => likedCommentIds(...args),
}));

const findUserById = vi.fn(async (id: string) => ({
  id,
  nickname: id === 'u_actor' ? 'actor_nick' : 'other_nick',
  avatarUrl: null,
  isVerified: true,
  headline: null,
}));
vi.mock('@/lib/firebase/repositories/users', () => ({
  findUserById: (id: string) => findUserById(id),
  findUsersByIds: vi.fn(async () => new Map()),
}));

vi.mock('@/lib/profile/visibility', () => ({
  isPubliclyVisible: () => true,
  visibleAvatar: () => null,
}));
vi.mock('@/lib/profile/visibility.server', () => ({
  visibilityRelationshipsFor: vi.fn(async () => new Map()),
}));

const createNotification = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({}));
vi.mock('@/lib/firebase/repositories/notifications', () => ({
  createNotification: (...args: unknown[]) => createNotification(...args),
}));

const enqueueNotification = vi.fn<(input: { userId: string } & Record<string, unknown>) => Promise<unknown>>(async () => ({}));
vi.mock('@/lib/notifications/dispatch', () => ({
  enqueueNotification: (input: { userId: string } & Record<string, unknown>) => enqueueNotification(input),
}));

const { GET, POST } = await import('./route');

function makeRequest(method: string, url: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionState.userId = 'u_actor';
  sessionState.viewer = { id: 'u_actor', role: 'STUDENT' };
});

describe('/api/feed/[postId]/comments', () => {
  it('passes parentId=null for top-level GET and parentId when specified', async () => {
    await GET(makeRequest('GET', 'http://localhost/api/feed/p1/comments?limit=20'), {
      params: Promise.resolve({ postId: 'p1' }),
    });
    expect(listComments).toHaveBeenCalledWith('p1', 21, null, null);

    await GET(makeRequest('GET', 'http://localhost/api/feed/p1/comments?limit=20&parentId=c1'), {
      params: Promise.resolve({ postId: 'p1' }),
    });
    expect(listComments).toHaveBeenCalledWith('p1', 21, null, 'c1');
  });

  it('creates a nested reply, sets rootId, and notifies both post author and parent author (deduped)', async () => {
    findCommentById.mockResolvedValueOnce({
      id: 'c1',
      postId: 'p1',
      authorId: 'u_parent_author',
      parentId: null,
      rootId: null,
      isDeleted: false,
    });
    createComment.mockResolvedValueOnce({
      comment: {
        id: 'c2',
        postId: 'p1',
        authorId: 'u_actor',
        parentId: 'c1',
        rootId: 'c1',
        replyCount: 0,
        body: 'Nice point!',
        likeCount: 0,
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      commentCount: 6,
    });

    const res = await POST(
      makeRequest('POST', 'http://localhost/api/feed/p1/comments', {
        body: 'Nice point!',
        parentId: 'c1',
      }),
      { params: Promise.resolve({ postId: 'p1' }) },
    );

    expect(res.status).toBe(201);
    expect(createComment).toHaveBeenCalledWith({
      postId: 'p1',
      authorId: 'u_actor',
      parentId: 'c1',
      rootId: 'c1',
      body: 'Nice point!',
    });

    expect(enqueueNotification).toHaveBeenCalledTimes(2);
    const notifiedUsers = enqueueNotification.mock.calls.map((c) => c[0].userId);
    expect(new Set(notifiedUsers)).toEqual(new Set(['u_post_author', 'u_parent_author']));
    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.COMMENT_REPLY,
        titleKey: 'notifications.commentReply.title',
        bodyKey: 'notifications.commentReply.body',
        params: {
          actorId: 'u_actor',
          actorNickname: 'actor_nick',
          postId: 'p1',
          commentId: 'c2',
        },
        linkUrl: '/dashboard?post=p1&comment=c2',
      }),
    );
  });

  it('dedupes notifications when post author and parent author are the same person', async () => {
    findCommentById.mockResolvedValueOnce({
      id: 'c1',
      postId: 'p1',
      authorId: 'u_post_author',
      parentId: 'c0',
      rootId: 'c0',
      isDeleted: false,
    });
    createComment.mockResolvedValueOnce({
      comment: {
        id: 'c3',
        postId: 'p1',
        authorId: 'u_actor',
        parentId: 'c1',
        rootId: 'c0',
        replyCount: 0,
        body: 'Agreed',
        likeCount: 0,
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      commentCount: 6,
    });

    await POST(
      makeRequest('POST', 'http://localhost/api/feed/p1/comments', {
        body: 'Agreed',
        parentId: 'c1',
      }),
      { params: Promise.resolve({ postId: 'p1' }) },
    );

    expect(enqueueNotification).toHaveBeenCalledTimes(1);
    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u_post_author' }),
    );
  });

  it('never notifies the actor of their own reply', async () => {
    sessionState.userId = 'u_post_author';
    sessionState.viewer = { id: 'u_post_author', role: 'STUDENT' };

    findCommentById.mockResolvedValueOnce({
      id: 'c1',
      postId: 'p1',
      authorId: 'u_post_author',
      parentId: null,
      rootId: null,
      isDeleted: false,
    });
    createComment.mockResolvedValueOnce({
      comment: {
        id: 'c4',
        postId: 'p1',
        authorId: 'u_post_author',
        parentId: 'c1',
        rootId: 'c1',
        replyCount: 0,
        body: 'Self reply',
        likeCount: 0,
        isDeleted: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
      commentCount: 6,
    });

    await POST(
      makeRequest('POST', 'http://localhost/api/feed/p1/comments', {
        body: 'Self reply',
        parentId: 'c1',
      }),
      { params: Promise.resolve({ postId: 'p1' }) },
    );

    expect(enqueueNotification).not.toHaveBeenCalled();
  });
});
