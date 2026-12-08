import { describe, expect, it } from 'vitest';
import {
  profileViewDocId,
  shouldNotifyProfileView,
  shouldThrottleProfileView,
} from './profileViews';
import { avatarVersionFor } from './avatarLikes';

describe('profileViews pure helpers', () => {
  it('builds deterministic viewerId_targetId document ids', () => {
    expect(profileViewDocId('u1', 'u2')).toBe('u1_u2');
  });

  it('throttles writes within 5 minutes', () => {
    const now = new Date('2026-12-08T12:05:00Z');
    expect(shouldThrottleProfileView(null, now)).toBe(false);
    expect(shouldThrottleProfileView(new Date('2026-12-08T12:02:00Z'), now)).toBe(true);
    expect(shouldThrottleProfileView(new Date('2026-12-08T11:59:00Z'), now)).toBe(false);
  });

  it('notifies at most once per 24h', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    expect(shouldNotifyProfileView(null, now)).toBe(true);
    expect(shouldNotifyProfileView(new Date('2026-12-08T00:00:00Z'), now)).toBe(false);
    expect(shouldNotifyProfileView(new Date('2026-12-07T12:00:00Z'), now)).toBe(true);
  });
});

describe('avatarVersionFor', () => {
  it('returns null when avatarUrl is null', () => {
    expect(avatarVersionFor({ avatarUrl: null, avatarVersion: 'v1' })).toBeNull();
  });

  it('prefers avatarVersion and falls back to avatarUrl', () => {
    expect(avatarVersionFor({ avatarUrl: '/api/media/abc', avatarVersion: 'abc' })).toBe('abc');
    expect(avatarVersionFor({ avatarUrl: '/api/media/abc', avatarVersion: null })).toBe('/api/media/abc');
  });
});
