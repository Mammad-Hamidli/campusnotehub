import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '@/test/fakeFirestore';
import type { Viewer } from '@/lib/permissions';

const fake = createFakeFirestore();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/firebase/admin.core', () => ({ adminDb: () => fake.db }));

const followingIdsSpy = vi.fn(async () => []);
const isFollowingSpy = vi.fn<(followerId: string, followeeId: string) => Promise<boolean>>(async () => false);

vi.mock('@/lib/firebase/repositories/follows', () => ({
  followingIds: (...args: unknown[]) => followingIdsSpy(...(args as [])),
  isFollowing: (followerId: string, followeeId: string) => isFollowingSpy(followerId, followeeId),
}));

const { loadVisiblePost } = await import('./visibility');

function seedAuthor(id = 'author1', universityId: string | null = 'ada') {
  fake.store.set(`users/${id}`, {
    nickname: id,
    nicknameLower: id,
    fullName: id,
    avatarUrl: null,
    showAvatar: 'PUBLIC',
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    isVerified: true,
    universityId,
    headline: null,
    deletedAt: null,
    createdAt: new Date(),
  });
}

function seedPost(id: string, audience: string[], authorId = 'author1', universityId: string | null = null) {
  const now = new Date();
  fake.store.set(`posts/${id}`, {
    authorId,
    body: `Body ${id}`,
    visibility: 'PUBLIC',
    universityId,
    parentPostId: null,
    likeCount: 0,
    commentCount: 0,
    shareCount: 0,
    isPinned: false,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    audience,
    tagSlugs: [],
    tags: [],
    media: [],
  });
}

const viewer = (overrides: Partial<Viewer> = {}): Viewer => ({
  id: 'viewer1',
  role: 'STUDENT',
  accountStatus: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  profileIncomplete: false,
  ...overrides,
});

beforeEach(() => {
  fake.store.clear();
  followingIdsSpy.mockClear();
  isFollowingSpy.mockReset();
  isFollowingSpy.mockResolvedValue(false);
  seedAuthor('author1', 'ada');
});

describe('loadVisiblePost', () => {
  it('short-circuits for PUBLIC posts without loading followingIds', async () => {
    seedPost('p_pub', ['AUTHOR:author1', 'PUBLIC']);

    const found = await loadVisiblePost('p_pub', viewer());
    expect(found?.post.id).toBe('p_pub');
    expect(followingIdsSpy).not.toHaveBeenCalled();
    expect(isFollowingSpy).not.toHaveBeenCalled();
  });

  it('short-circuits for the author own post without loading followingIds', async () => {
    seedPost('p_own', ['AUTHOR:viewer1', 'FOLLOWERS:viewer1'], 'viewer1');
    seedAuthor('viewer1', 'ada');

    const found = await loadVisiblePost('p_own', viewer());
    expect(found?.post.id).toBe('p_own');
    expect(followingIdsSpy).not.toHaveBeenCalled();
    expect(isFollowingSpy).not.toHaveBeenCalled();
  });

  it('short-circuits for VERIFIED posts when viewer is verified', async () => {
    seedPost('p_ver', ['AUTHOR:author1', 'VERIFIED']);

    const found = await loadVisiblePost('p_ver', viewer({ verificationStatus: 'VERIFIED' }));
    expect(found?.post.id).toBe('p_ver');
    expect(followingIdsSpy).not.toHaveBeenCalled();
    expect(isFollowingSpy).not.toHaveBeenCalled();

    const denied = await loadVisiblePost('p_ver', viewer({ verificationStatus: 'UNVERIFIED' }));
    expect(denied).toBeNull();
  });

  it('uses a single-doc isFollowing check for FOLLOWERS posts instead of loading all followingIds', async () => {
    seedPost('p_fol', ['AUTHOR:author1', 'FOLLOWERS:author1']);

    isFollowingSpy.mockResolvedValueOnce(false);
    expect(await loadVisiblePost('p_fol', viewer())).toBeNull();
    expect(isFollowingSpy).toHaveBeenCalledWith('viewer1', 'author1');
    expect(followingIdsSpy).not.toHaveBeenCalled();

    isFollowingSpy.mockResolvedValueOnce(true);
    const allowed = await loadVisiblePost('p_fol', viewer());
    expect(allowed?.post.id).toBe('p_fol');
    expect(followingIdsSpy).not.toHaveBeenCalled();
  });

  it('checks viewer university for UNI posts without loading followingIds', async () => {
    seedAuthor('viewer1', 'ada');
    seedPost('p_uni', ['AUTHOR:author1', 'UNI:ada'], 'author1', 'ada');

    const allowed = await loadVisiblePost('p_uni', viewer());
    expect(allowed?.post.id).toBe('p_uni');
    expect(followingIdsSpy).not.toHaveBeenCalled();

    seedAuthor('viewer_bdu', 'bdu');
    const denied = await loadVisiblePost('p_uni', viewer({ id: 'viewer_bdu' }));
    expect(denied).toBeNull();
  });
});
