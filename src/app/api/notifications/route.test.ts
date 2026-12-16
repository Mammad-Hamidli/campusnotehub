import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeFirestore } from '@/test/fakeFirestore';

const fake = createFakeFirestore();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/firebase/admin.core', () => ({ adminDb: () => fake.db }));

vi.mock('@/lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/session')>('@/lib/auth/session');
  return {
    ...actual,
    requireSession: async () => ({ userId: 'me', viewer: { id: 'me', verificationStatus: 'UNVERIFIED' } }),
  };
});

const { GET } = await import('./route');

function seedNotification(
  id: string,
  minuteOffset: number,
  options: { read?: boolean; userId?: string } = {},
) {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + minuteOffset * 60_000);
  fake.store.set(`notifications/${id}`, {
    userId: options.userId ?? 'me',
    type: 'SYSTEM',
    titleKey: 'notifications.types.SYSTEM',
    bodyKey: 'notifications.subtitle',
    params: null,
    linkUrl: null,
    readAt: options.read ? new Date(createdAt.getTime() + 1_000) : null,
    createdAt,
  });
}

beforeEach(() => {
  fake.store.clear();
});

describe('GET /api/notifications pagination', () => {
  it('loads all new (unread) notifications together while loading seen notifications 10 at a time', async () => {
    // 25 older seen notifications (offsets 1..25) + 15 newer unread (offsets 26..40)
    for (let i = 1; i <= 25; i++) seedNotification(`seen_${i}`, i, { read: true });
    for (let i = 1; i <= 15; i++) seedNotification(`unread_${i}`, 25 + i, { read: false });

    const res = await GET(new NextRequest('http://localhost/api/notifications?filter=all&seenLimit=10'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      unread: { id: string }[];
      seen: { id: string }[];
      unreadCount: number;
      hasMoreSeen: boolean;
      seenNextCursor: string | null;
      nextCursor: string | null;
    };

    expect(body.unread).toHaveLength(15);
    expect(body.unread.map((n) => n.id)).toEqual(
      Array.from({ length: 15 }, (_, idx) => `unread_${15 - idx}`),
    );
    expect(body.unreadCount).toBe(15);

    expect(body.seen).toHaveLength(10);
    expect(body.seen.map((n) => n.id)).toEqual(
      Array.from({ length: 10 }, (_, idx) => `seen_${25 - idx}`),
    );
    expect(body.hasMoreSeen).toBe(true);
    expect(body.seenNextCursor).toBeTruthy();
    expect(body.nextCursor).toBe(body.seenNextCursor);
  });

  it('paginates seen notifications 10 by 10 via filter=seen until exhausted', async () => {
    for (let i = 1; i <= 25; i++) seedNotification(`seen_${i}`, i, { read: true });
    for (let i = 1; i <= 15; i++) seedNotification(`unread_${i}`, 25 + i, { read: false });

    const firstRes = await GET(new NextRequest('http://localhost/api/notifications?filter=all&seenLimit=10'));
    const first = (await firstRes.json()) as {
      seen: { id: string }[];
      hasMoreSeen: boolean;
      seenNextCursor: string | null;
    };

    expect(first.seen).toHaveLength(10);
    expect(first.hasMoreSeen).toBe(true);

    const secondRes = await GET(
      new NextRequest(
        `http://localhost/api/notifications?filter=seen&limit=10&cursor=${encodeURIComponent(first.seenNextCursor!)}`,
      ),
    );
    const second = (await secondRes.json()) as typeof first;
    expect(second.seen).toHaveLength(10);
    expect(second.seen.map((n) => n.id)).toEqual(
      Array.from({ length: 10 }, (_, idx) => `seen_${15 - idx}`),
    );
    expect(second.hasMoreSeen).toBe(true);
    expect(second.seenNextCursor).toBeTruthy();

    const thirdRes = await GET(
      new NextRequest(
        `http://localhost/api/notifications?filter=seen&limit=10&cursor=${encodeURIComponent(second.seenNextCursor!)}`,
      ),
    );
    const third = (await thirdRes.json()) as typeof first;
    expect(third.seen).toHaveLength(5);
    expect(third.seen.map((n) => n.id)).toEqual(['seen_5', 'seen_4', 'seen_3', 'seen_2', 'seen_1']);
    expect(third.hasMoreSeen).toBe(false);
    expect(third.seenNextCursor).toBeNull();

    const allSeenIds = [...first.seen, ...second.seen, ...third.seen].map((n) => n.id);
    expect(allSeenIds).toHaveLength(25);
    expect(new Set(allSeenIds).size).toBe(25);
  });

  it('returns all unread notifications together for filter=unread', async () => {
    for (let i = 1; i <= 25; i++) seedNotification(`seen_${i}`, i, { read: true });
    for (let i = 1; i <= 15; i++) seedNotification(`unread_${i}`, 25 + i, { read: false });

    const res = await GET(new NextRequest('http://localhost/api/notifications?filter=unread'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      unread: { id: string }[];
      seen: { id: string }[];
      notifications: { id: string }[];
      unreadCount: number;
      hasMoreSeen: boolean;
      seenNextCursor: string | null;
    };

    expect(body.unread).toHaveLength(15);
    expect(body.notifications).toHaveLength(15);
    expect(body.seen).toEqual([]);
    expect(body.unreadCount).toBe(15);
    expect(body.hasMoreSeen).toBe(false);
    expect(body.seenNextCursor).toBeNull();
  });

  it('returns no next cursor when inbox fits in the first page', async () => {
    for (let i = 1; i <= 7; i++) seedNotification(`seen_${i}`, i, { read: true });

    const res = await GET(new NextRequest('http://localhost/api/notifications?filter=all&seenLimit=10'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      unread: { id: string }[];
      seen: { id: string }[];
      unreadCount: number;
      hasMoreSeen: boolean;
      seenNextCursor: string | null;
    };

    expect(body.unread).toEqual([]);
    expect(body.seen).toHaveLength(7);
    expect(body.unreadCount).toBe(0);
    expect(body.hasMoreSeen).toBe(false);
    expect(body.seenNextCursor).toBeNull();
  });

  it('keeps unread items in unread and fills 10 seen items when unread and seen are interleaved', async () => {
    // 14 seen notifications at offsets 2..15, plus 2 older unread interleaved at offsets 1 and 10.5
    seedNotification('unread_old_1', 1, { read: false });
    for (let i = 2; i <= 15; i++) seedNotification(`seen_${i}`, i, { read: true });
    seedNotification('unread_mid', 10.5, { read: false });

    const res = await GET(new NextRequest('http://localhost/api/notifications?filter=all&seenLimit=10'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      unread: { id: string }[];
      seen: { id: string }[];
      unreadCount: number;
      hasMoreSeen: boolean;
    };

    expect(body.unread.map((n) => n.id)).toEqual(['unread_mid', 'unread_old_1']);
    expect(body.unreadCount).toBe(2);
    expect(body.seen).toHaveLength(10);
    expect(body.seen.map((n) => n.id)).toEqual([
      'seen_15',
      'seen_14',
      'seen_13',
      'seen_12',
      'seen_11',
      'seen_10',
      'seen_9',
      'seen_8',
      'seen_7',
      'seen_6',
    ]);
    expect(body.hasMoreSeen).toBe(true);
  });

  it('returns 400 for a malformed cursor', async () => {
    const res = await GET(new NextRequest('http://localhost/api/notifications?filter=seen&cursor=not-a-date'));
    expect(res.status).toBe(400);
  });
});
