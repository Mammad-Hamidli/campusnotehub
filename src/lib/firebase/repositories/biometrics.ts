import { adminDb } from '@/lib/firebase/admin.core';
import { COLLECTIONS } from '@/lib/firebase/collections';
import { docToObject } from '@/lib/firebase/convert';

export type BiometricCredentialRecord = {
  id: string;
  userId: string;
  publicKeySpkiBase64: string;
  alg: number;
  counter: number;
  deviceLabel: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

function col() {
  return adminDb().collection(COLLECTIONS.biometricCredentials);
}

export async function saveBiometricCredential(input: {
  id: string;
  userId: string;
  publicKeySpkiBase64: string;
  alg: number;
  counter: number;
  deviceLabel: string;
}): Promise<BiometricCredentialRecord> {
  const now = new Date();
  const doc = {
    userId: input.userId,
    publicKeySpkiBase64: input.publicKeySpkiBase64,
    alg: input.alg,
    counter: input.counter,
    deviceLabel: input.deviceLabel,
    createdAt: now,
    lastUsedAt: null,
  };
  await col().doc(input.id).set(doc);
  return { id: input.id, ...doc };
}

export async function findBiometricCredential(id: string): Promise<BiometricCredentialRecord | null> {
  const snap = await col().doc(id).get();
  return docToObject<BiometricCredentialRecord>(snap);
}

export async function touchBiometricCredential(id: string, counter: number): Promise<void> {
  await col().doc(id).update({ counter, lastUsedAt: new Date() });
}

export async function listUserBiometricCredentials(userId: string): Promise<BiometricCredentialRecord[]> {
  const snap = await col().where('userId', '==', userId).get();
  return snap.docs
    .map((d) => docToObject<BiometricCredentialRecord>(d))
    .filter((r): r is BiometricCredentialRecord => Boolean(r));
}

export async function deleteUserBiometricCredentials(userId: string): Promise<void> {
  const snap = await col().where('userId', '==', userId).get();
  if (snap.empty) return;
  const batch = adminDb().batch();
  for (const doc of snap.docs) batch.delete(doc.ref);
  await batch.commit();
}
