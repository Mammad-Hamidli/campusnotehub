import { createHash } from 'node:crypto';
import { adminDb } from '../admin.core';
import { COLLECTIONS } from '../collections';
import { docsToObjects, forFirestore } from '../convert';

export type PushSubscriptionRecord = {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: Date;
  lastUsedAt: Date;
};

const subscriptions = () => adminDb().collection(COLLECTIONS.pushSubscriptions);

/** Stable document id derived from the endpoint URL (Firestore forbids '/'). */
export function subscriptionDocId(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex');
}

export async function upsertPushSubscription(params: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<PushSubscriptionRecord> {
  const id = subscriptionDocId(params.endpoint);
  const ref = subscriptions().doc(id);
  const existing = await ref.get();
  const now = new Date();
  const createdAt = existing.exists
    ? ((existing.data()?.createdAt as { toDate?: () => Date } | undefined)?.toDate?.() ?? now)
    : now;

  const record = {
    userId: params.userId,
    endpoint: params.endpoint,
    p256dh: params.p256dh,
    auth: params.auth,
    userAgent: params.userAgent ? params.userAgent.slice(0, 512) : null,
    createdAt,
    lastUsedAt: now,
  };
  await ref.set(forFirestore(record));
  return { id, ...record };
}

export async function deletePushSubscription(userId: string, endpoint: string): Promise<boolean> {
  const ref = subscriptions().doc(subscriptionDocId(endpoint));
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.userId !== userId) return false;
  await ref.delete();
  return true;
}

export async function deletePushSubscriptionById(id: string): Promise<void> {
  await subscriptions().doc(id).delete().catch(() => {});
}

export async function listUserPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
  const snap = await subscriptions().where('userId', '==', userId).limit(20).get();
  return docsToObjects<PushSubscriptionRecord>(snap.docs) as PushSubscriptionRecord[];
}
