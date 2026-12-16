import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeFirestore } from '@/test/fakeFirestore';
import { invalidateReferenceCache } from '@/lib/firebase/repositories/reference';

const fake = createFakeFirestore();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/firebase/admin.core', () => ({ adminDb: () => fake.db }));

const viewerObj = {
  id: 'me',
  role: 'STUDENT',
  accountStatus: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  profileIncomplete: false,
};

vi.mock('@/lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/session')>('@/lib/auth/session');
  return {
    ...actual,
    requireSession: async () => ({ userId: 'me', viewer: viewerObj }),
  };
});

const { GET } = await import('./route');

function seedUser(id: string, nickname: string, universityId: string, extra: Record<string, unknown> = {}) {
  fake.store.set(`users/${id}`, {
    nickname,
    nicknameLower: nickname.toLowerCase(),
    fullName: nickname,
    avatarUrl: null,
    showAvatar: 'PUBLIC',
    showUniversity: 'PUBLIC',
    role: 'STUDENT',
    accountStatus: 'ACTIVE',
    verificationStatus: 'VERIFIED',
    isVerified: true,
    universityId,
    headline: null,
    deletedAt: null,
    profileIncomplete: false,
    ...extra,
  });
}

function seedPost(
  id: string,
  authorId: string,
  createdAt: Date,
  options: { universityId?: string | null; audience?: string[] } = {},
) {
  fake.store.set(`posts/${id}`, {
    authorId,
    body: `Post ${id}`,
    visibility: 'PUBLIC',
    universityId: options.universityId ?? null,
    parentPostId: null,
    likeCount: 0,
    commentCount: 0,
    shareCount: 0,
    isPinned: false,
    isDeleted: false,
    createdAt,
    updatedAt: createdAt,
    editedAt: null,
    audience: options.audience ?? [`AUTHOR:${authorId}`, 'PUBLIC'],
    tagSlugs: [],
    tags: [],
    media: [],
  });
}

beforeEach(() => {
  fake.store.clear();
  invalidateReferenceCache();
  fake.store.set('universities/ada', {
    code: 'ADA',
    nameAz: 'ADA',
    nameEn: 'ADA',
    nameRu: 'ADA',
    isActive: true,
  });
  fake.store.set('universities/bdu', {
    code: 'BDU',
    nameAz: 'BDU',
    nameEn: 'BDU',
    nameRu: 'BDU',
    isActive: true,
  });
  seedUser('me', 'me_ada', 'ada');
  seedUser('friend_ada', 'friend_ada', 'ada');
  seedUser('follow_bdu', 'follow_bdu', 'bdu');
  seedUser('stranger_ada', 'stranger_ada', 'ada');
  seedUser('banned_ada', 'banned_ada', 'ada', { accountStatus: 'BANNED' });

  // Mutual friend: me follows friend_ada AND friend_ada follows me
  fake.store.set('users/me/following/friend_ada', { targetId: 'friend_ada', createdAt: new Date() });
  fake.store.set('users/me/followers/friend_ada', { followerId: 'friend_ada', createdAt: new Date() });
  // One-way following: me follows follow_bdu
  fake.store.set('users/me/following/follow_bdu', { targetId: 'follow_bdu', createdAt: new Date() });
});

describe('GET /api/feed/activity', () => {
  it('returns recent visible posts tagged with friend, following, and resolved university codes', async () => {
    const now = Date.now();
    seedPost('p_friend', 'friend_ada', new Date(now - 60_000), { universityId: null });
    seedPost('p_follow', 'follow_bdu', new Date(now - 120_000), { universityId: 'bdu' });
    seedPost('p_stranger', 'stranger_ada', new Date(now - 180_000), { universityId: null });
    seedPost('p_old', 'friend_ada', new Date(now - 8 * 24 * 60 * 60 * 1000), { universityId: 'ada' });
    seedPost('p_banned', 'banned_ada', new Date(now - 30_000), { universityId: 'ada' });

    const res = await GET(new NextRequest('http://localhost/api/feed/activity'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      recent: { a: string; u: string | null; t: number; f?: 1; g?: 1 }[];
      serverTime: number;
    };

    expect(body.recent).toHaveLength(3);
    expect(body.recent[0]).toMatchObject({ a: 'friend_ada', u: 'ADA', f: 1, g: 1 });
    expect(body.recent[1]).toMatchObject({ a: 'follow_bdu', u: 'BDU', g: 1 });
    expect(body.recent[1].f).toBeUndefined();
    expect(body.recent[2]).toMatchObject({ a: 'stranger_ada', u: 'ADA' });
    expect(body.recent[2].f).toBeUndefined();
    expect(body.recent[2].g).toBeUndefined();
  });
});
