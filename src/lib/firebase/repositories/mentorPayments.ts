import { adminDb } from '../admin.core';
import { COLLECTIONS } from '../collections';
import { docToObject, docsToObjects, forFirestore } from '../convert';
import { UserRole } from '@/lib/enums';
import { mentorActivationPending } from '@/lib/mentors/membership';
import type { StoredReviewDocument } from '@/lib/verification/reviewBuffer';

export type MentorPaymentStatus = 'PENDING' | 'APPROVED' | 'INVALID';
/** Where the receipt came from. EMAIL rows predate in-app uploads. */
export type MentorPaymentSource = 'EMAIL' | 'UPLOAD';
/** The nightly AI check, as on verification cases. null = never queued (EMAIL). */
export type ReceiptAiState = 'QUEUED' | 'APPROVED' | 'FLAGGED' | 'SKIPPED';

export type MentorPaymentReceipt = {
  id: string;
  userId: string;
  status: MentorPaymentStatus;
  source?: MentorPaymentSource;
  fromAddress: string;
  subject: string;
  receivedAt: Date;
  attachmentNames: string[];
  decidedAt: Date | null;
  /** null with a decidedAt = decided by the AI batch. */
  decidedById: string | null;
  /** The fee owed when the receipt was uploaded (AZN). */
  expectedAmount?: number | null;
  /** sha256 of the uploaded bytes: the same file is never accepted twice. */
  fileHash?: string | null;
  /** sha256 of the transaction reference the AI read: the same transfer is never approved twice. */
  referenceHash?: string | null;
  aiCheckState?: ReceiptAiState | null;
  aiCheckedAt?: Date | null;
  aiCodes?: string[];
  /** The 7-day review buffer (src/lib/verification/reviewBuffer.ts). Identifiers only. */
  reviewBufferKey?: string | null;
  reviewExpiresAt?: Date | null;
  reviewDocuments?: StoredReviewDocument[] | null;
};

/** Upper bound on one AI queue read; the batch never gets near it in a night. */
const QUEUE_SCAN_CEILING = 500;

const receipts = () => adminDb().collection(COLLECTIONS.mentorPaymentReceipts);

export function newReceiptId(): string {
  return receipts().doc().id;
}

export async function listMentorPaymentReceipts(status: MentorPaymentStatus = 'PENDING', take = 100) {
  const snap = await receipts().where('status', '==', status).limit(take).get();
  return (docsToObjects<MentorPaymentReceipt>(snap.docs) as MentorPaymentReceipt[]).sort(
    (a, b) => a.receivedAt.getTime() - b.receivedAt.getTime(),
  );
}

/** Whether the account has a receipt waiting for a decision. Equality-only. */
export async function hasPendingMentorPaymentReceipt(userId: string): Promise<boolean> {
  const snap = await receipts().where('userId', '==', userId).where('status', '==', 'PENDING').limit(1).get();
  return !snap.empty;
}

/** The account's newest receipt, for the mentor panel. Equality-only, sorted in memory. */
export async function latestMentorPaymentReceipt(userId: string): Promise<MentorPaymentReceipt | null> {
  const snap = await receipts().where('userId', '==', userId).limit(100).get();
  const all = docsToObjects<MentorPaymentReceipt>(snap.docs) as MentorPaymentReceipt[];
  return all.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())[0] ?? null;
}

export async function receiptFileHashExists(fileHash: string): Promise<boolean> {
  return !(await receipts().where('fileHash', '==', fileHash).limit(1).get()).empty;
}

export async function findMentorPaymentReceipt(id: string) {
  return docToObject<MentorPaymentReceipt>(await receipts().doc(id).get()) as MentorPaymentReceipt | null;
}

/** Uploaded receipts waiting for the nightly AI check, oldest first. */
export async function aiQueuedReceipts(): Promise<MentorPaymentReceipt[]> {
  const snap = await receipts().where('aiCheckState', '==', 'QUEUED').limit(QUEUE_SCAN_CEILING).get();
  return (docsToObjects<MentorPaymentReceipt>(snap.docs) as MentorPaymentReceipt[]).sort(
    (a, b) => a.receivedAt.getTime() - b.receivedAt.getTime() || a.id.localeCompare(b.id),
  );
}

export async function createUploadedReceipt(
  id: string,
  record: Omit<MentorPaymentReceipt, 'id'>,
): Promise<MentorPaymentReceipt> {
  await receipts().doc(id).create(forFirestore(record));
  return { id, ...record };
}

export async function updateMentorPaymentReceipt(id: string, patch: Partial<Omit<MentorPaymentReceipt, 'id'>>) {
  await receipts().doc(id).update(forFirestore(patch));
}

/** Thrown inside the decision transaction; nothing was written. */
export class ReceiptDecisionError extends Error {
  constructor(readonly code: 'ALREADY_DECIDED' | 'DUPLICATE_REFERENCE') {
    super(code);
    this.name = 'ReceiptDecisionError';
  }
}

/**
 * The decision on one receipt, plus what it does to the account - for a
 * moderator (actorId) and for the AI batch (actorId null) alike.
 *
 * APPROVED on an account that is still waiting for activation
 * (mentorActivationPending) activates it in the SAME transaction: status
 * APPROVED, role MENTOR for a STUDENT, and `mentorSince` stamped now - the fee
 * clock starts on the day the first payment is confirmed. A receipt for an
 * already active account (a monthly renewal) changes only the receipt.
 *
 * INVALID never touches the account: the mentor is emailed and can upload a
 * new receipt, which lands back in the queue.
 *
 * `ai` is the batch's own guard: the receipt must still be AI-QUEUED (a
 * moderator who got there first wins), and an approval is refused when
 * another live receipt already carries the same transaction reference.
 */
export async function decideMentorPaymentReceipt(
  id: string,
  decision: Exclude<MentorPaymentStatus, 'PENDING'>,
  actorId: string | null,
  ai?: { referenceHash: string | null; patch: Partial<Omit<MentorPaymentReceipt, 'id'>> },
): Promise<(MentorPaymentReceipt & { activated: boolean }) | null> {
  const ref = receipts().doc(id);
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    if (snap.get('status') !== 'PENDING') throw new ReceiptDecisionError('ALREADY_DECIDED');
    if (ai && snap.get('aiCheckState') !== 'QUEUED') throw new ReceiptDecisionError('ALREADY_DECIDED');
    const userId = snap.get('userId') as string;
    const userRef = adminDb().collection(COLLECTIONS.users).doc(userId);
    // All reads before any write: a Firestore transaction requires it.
    const userSnap = decision === 'APPROVED' ? await tx.get(userRef) : null;
    if (decision === 'APPROVED' && ai?.referenceHash) {
      const same = await tx.get(receipts().where('referenceHash', '==', ai.referenceHash).limit(10));
      if (same.docs.some((doc) => doc.id !== id && doc.get('status') !== 'INVALID')) {
        throw new ReceiptDecisionError('DUPLICATE_REFERENCE');
      }
    }

    const now = new Date();
    const patch = {
      status: decision,
      decidedAt: now,
      decidedById: actorId,
      // A human decision takes the receipt out of the nightly queue.
      ...(!ai && snap.get('aiCheckState') === 'QUEUED' ? { aiCheckState: 'SKIPPED' as const } : {}),
      ...(ai?.patch ?? {}),
    };
    tx.update(ref, forFirestore(patch));

    let activated = false;
    if (
      userSnap?.exists &&
      !userSnap.get('deletedAt') &&
      mentorActivationPending({ mentorRegistrationStatus: userSnap.get('mentorRegistrationStatus') })
    ) {
      const role = userSnap.get('role') as UserRole;
      tx.update(userRef, forFirestore({
        mentorRegistrationStatus: 'APPROVED',
        ...(role === UserRole.STUDENT ? { role: UserRole.MENTOR } : {}),
        ...(userSnap.get('mentorSince') ? {} : { mentorSince: now }),
        updatedAt: now,
      }));
      activated = true;
    }
    return {
      id,
      ...(snap.data() as Omit<MentorPaymentReceipt, 'id'>),
      ...patch,
      activated,
    };
  });
}
