import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeFirestore } from '@/test/fakeFirestore';
import { invalidateReferenceCache } from '@/lib/firebase/repositories/reference';

const fake = createFakeFirestore();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/firebase/admin.core', () => ({ adminDb: () => fake.db }));

const rateLimit = vi.fn(async () => ({ ok: true, remaining: 1, retryAfterSeconds: 0 }));
vi.mock('@/lib/security/ratelimit', () => ({
  rateLimit: (...args: unknown[]) => rateLimit(...(args as [])),
  clientIp: () => '127.0.0.1',
  isCloudflareRateLimitConfigured: () => false,
}));

vi.mock('@/lib/after-response', () => ({
  afterResponse: () => {},
}));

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
    getViewer: async () => viewerObj,
    requireSession: async () => ({ userId: 'me', viewer: viewerObj }),
  };
});

const { GET, POST } = await import('./route');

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
  minuteOffset: number,
  options: { universityId?: string | null; visibility?: string; audience?: string[] } = {},
) {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + minuteOffset * 60_000);
  fake.store.set(`posts/${id}`, {
    authorId,
    body: `Post ${id}`,
    visibility: options.visibility ?? 'PUBLIC',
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
  rateLimit.mockClear();
  fake.store.set('universities/ada', { code: 'ADA', nameAz: 'ADA', nameEn: 'ADA', nameRu: 'ADA', isActive: true });
  fake.store.set('universities/bdu', { code: 'BDU', nameAz: 'BDU', nameEn: 'BDU', nameRu: 'BDU', isActive: true });
  seedUser('me', 'me_ada', 'ada');
  seedUser('u_ada', 'student_ada', 'ada');
  seedUser('u_bdu', 'student_bdu', 'bdu');
});

describe('/api/feed university filtering', () => {
  it('stores author.universityId on newly created PUBLIC posts', async () => {
    const req = new NextRequest('http://localhost/api/feed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        body: 'Hello ADA',
        visibility: 'PUBLIC',
        tags: [],
        media: [],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = (await res.json()) as { post: { id: string } };
    const stored = fake.store.get(`posts/${json.post.id}`);
    expect(stored).toBeDefined();
    expect(stored?.universityId).toBe('ada');
    expect(stored?.audience).toEqual(['AUTHOR:me', 'PUBLIC']);
  });

  it('filters GET /api/feed by universityId for both legacy null universityId posts and new posts with pagination', async () => {
    seedPost('ada_legacy_1', 'u_ada', 1, { universityId: null });
    seedPost('bdu_1', 'u_bdu', 2, { universityId: 'bdu' });
    seedPost('ada_legacy_2', 'u_ada', 3, { universityId: null });
    seedPost('bdu_2', 'u_bdu', 4, { universityId: null });
    seedPost('ada_direct_3', 'u_ada', 5, { universityId: 'ada' });

    const page1Res = await GET(new NextRequest('http://localhost/api/feed?universityId=ada&limit=2'));
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as { posts: { id: string }[]; nextCursor: string | null };

    expect(page1.posts.map((p) => p.id)).toEqual(['ada_direct_3', 'ada_legacy_2']);
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await GET(
      new NextRequest(
        `http://localhost/api/feed?universityId=ada&limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      ),
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as { posts: { id: string }[]; nextCursor: string | null };

    expect(page2.posts.map((p) => p.id)).toEqual(['ada_legacy_1']);
    expect(page2.nextCursor).toBeNull();
  });

  it('queries single-author profile posts directly by authorId and respects audience visibility', async () => {
    seedPost('ada_public', 'u_ada', 1, { universityId: 'ada', audience: ['AUTHOR:u_ada', 'PUBLIC'] });
    seedPost('ada_secret', 'u_ada', 2, {
      universityId: 'ada',
      visibility: 'FOLLOWERS',
      audience: ['AUTHOR:u_ada', 'FOLLOWERS:u_ada'],
    });
    seedPost('bdu_other', 'u_bdu', 3, { universityId: 'bdu', audience: ['AUTHOR:u_bdu', 'PUBLIC'] });

    const res = await GET(new NextRequest('http://localhost/api/feed?authorId=u_ada&limit=5'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { posts: { id: string }[]; nextCursor: string | null };
    expect(body.posts.map((p) => p.id)).toEqual(['ada_public']);
    expect(body.nextCursor).toBeNull();
  });
});
