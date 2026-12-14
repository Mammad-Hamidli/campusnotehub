import { describe, expect, it } from 'vitest';
import type { NotificationRecord } from '@/lib/firebase/repositories/notifications';
import { serializeNotification } from './serialize';

const row = (linkUrl: string | null): NotificationRecord => ({
  id: 'n1',
  userId: 'u1',
  type: 'BOOKING_REQUESTED',
  titleKey: 'notifications.types.BOOKING_REQUESTED',
  bodyKey: 'mentors.booking.summary',
  params: null,
  linkUrl,
  readAt: null,
  createdAt: new Date('2026-10-01T10:00:00Z'),
});

describe('serializeNotification', () => {
  it('sends a legacy /bookings row to the mentor panel request list', () => {
    for (const legacy of ['/bookings', '/bookings?mentor=m1', '/bookings/abc']) {
      expect(serializeNotification(row(legacy)).linkUrl).toBe('/mentors/dashboard#requests');
    }
  });

  it('leaves every other link alone', () => {
    for (const link of ['/sessions/abc', '/bookingsx', '/mentors/m1', null]) {
      expect(serializeNotification(row(link)).linkUrl).toBe(link);
    }
  });

  it('attaches actor and post from enrichment context and handles deleted/missing entries gracefully', () => {
    const likeRow: NotificationRecord = {
      ...row('/dashboard?post=p1'),
      type: 'POST_LIKE',
      titleKey: 'notifications.postLike.title',
      bodyKey: 'notifications.postLike.body',
      params: { actorId: 'u2', actorNickname: 'flankes', postId: 'p1' },
    };

    const enriched = serializeNotification(likeRow, {
      actors: new Map([['u2', { nickname: 'flankes', avatarUrl: '/api/media/a1' }]]),
      posts: new Map([['p1', { id: 'p1', thumbUrl: '/api/media/m1', snippet: 'Hello world' }]]),
    });

    expect(enriched.actor).toEqual({ nickname: 'flankes', avatarUrl: '/api/media/a1' });
    expect(enriched.post).toEqual({ id: 'p1', thumbUrl: '/api/media/m1', snippet: 'Hello world' });

    // Deleted user & deleted post (missing from maps):
    const deleted = serializeNotification(likeRow, {
      actors: new Map(),
      posts: new Map(),
    });
    expect(deleted.actor).toEqual({ nickname: 'flankes', avatarUrl: null });
    expect(deleted.post).toBeNull();
  });

  it('routes PROFILE_VIEW notifications to /profile#profile-views without exposing actor', () => {
    const viewRow: NotificationRecord = {
      ...row('/u/someone'),
      type: 'PROFILE_VIEW',
      titleKey: 'notifications.profileView.title',
      bodyKey: 'notifications.profileView.body',
      params: { actorId: 'u2', actorNickname: 'someone', count: 1 },
    };

    const enriched = serializeNotification(viewRow, {
      actors: new Map([['u2', { nickname: 'someone', avatarUrl: '/api/media/a1' }]]),
    });

    expect(enriched.linkUrl).toBe('/profile#profile-views');
    expect(enriched.actor).toBeNull();
  });
});
