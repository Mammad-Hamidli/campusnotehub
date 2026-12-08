import { describe, expect, it } from 'vitest';
import { subscriptionDocId } from './pushSubscriptions';

describe('subscriptionDocId', () => {
  it('returns a deterministic Firestore-safe hex id without slashes', () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc-123/xyz';
    const a = subscriptionDocId(endpoint);
    const b = subscriptionDocId(endpoint);
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toContain('/');
  });

  it('produces distinct ids for distinct endpoints', () => {
    expect(subscriptionDocId('https://example.com/a')).not.toBe(
      subscriptionDocId('https://example.com/b'),
    );
  });
});
