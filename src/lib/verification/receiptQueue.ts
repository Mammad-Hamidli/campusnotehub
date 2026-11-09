import { AccountStatus } from '@/lib/enums';
import { adminDb } from '@/lib/firebase/admin.core';
import { COLLECTIONS } from '@/lib/firebase/collections';
import { forFirestore } from '@/lib/firebase/convert';
import {
  ReceiptDecisionError,
  createUploadedReceipt,
  decideMentorPaymentReceipt,
  findMentorPaymentReceipt,
  updateMentorPaymentReceipt,
  type MentorPaymentReceipt,
} from '@/lib/firebase/repositories/mentorPayments';
import { findUserById } from '@/lib/firebase/repositories/users';
import { writeAuditLog } from '@/lib/firebase/repositories/audit';
import { sendEmail } from '@/lib/email/send';
import { destroy, retrieve, stash, type BufferedDocument } from './reviewBuffer';
import { wipe } from './fileValidation';
import { RECEIPT_PROMPT, RECEIPT_SYSTEM_PROMPT, compareReceipt, parseReceipt } from './receiptCheck';
import { runVisionModel } from './workersAi';

/**
 * Mentor payment receipts in the nightly AI batch - the same architecture as
 * identity verification (aiQueue.ts), applied to a different document:
 *
 *   upload   POST /api/mentors/me/payment-receipt -> enqueueReceiptUpload():
 *            the image goes to the 7-day authenticated review buffer, the
 *            receipt is PENDING + aiCheckState QUEUED.
 *   midnight runAiVerificationBatch() drains verification cases and receipts
 *            as one FIFO queue, under one lease and one Workers AI budget.
 *   per receipt complete match -> APPROVED (activates a pending account),
 *            image destroyed, mentor emailed; anything else -> stays PENDING,
 *            FLAGGED, for a moderator at /admin/mentor-payments.
 *
 * processReceipt() follows the batch's stop contract: WorkersAiStopError and
 * StorageUnavailableError are thrown having written NOTHING, so the receipt
 * stays at the head of the queue for the next run.
 */

export const RECEIPT_KIND = 'PAYMENT_RECEIPT';

/** The batch maps this to STORAGE_UNAVAILABLE, exactly as for a case. */
export class ReceiptStorageError extends Error {}

export type ReceiptOutcome = 'APPROVED' | 'SKIPPED' | 'UNCHANGED' | { codes: string[] };

/**
 * Parks an uploaded receipt for tonight's batch. The caller wipes `document`
 * afterwards. A failed row write destroys the buffer it was about to point at.
 */
export async function enqueueReceiptUpload(input: {
  receiptId: string;
  userId: string;
  email: string;
  fileName: string;
  fileHash: string;
  expectedAmount: number;
  document: BufferedDocument;
}): Promise<MentorPaymentReceipt> {
  const handle = await stash([{ ...input.document, kind: RECEIPT_KIND }]);
  try {
    return await createUploadedReceipt(input.receiptId, {
      userId: input.userId,
      status: 'PENDING',
      source: 'UPLOAD',
      fromAddress: input.email,
      subject: '',
      receivedAt: new Date(),
      attachmentNames: [input.fileName],
      decidedAt: null,
      decidedById: null,
      expectedAmount: input.expectedAmount,
      fileHash: input.fileHash,
      referenceHash: null,
      aiCheckState: 'QUEUED',
      aiCheckedAt: null,
      aiCodes: [],
      reviewBufferKey: handle.key,
      reviewExpiresAt: handle.expiresAt,
      reviewDocuments: handle.documents,
    });
  } catch (error) {
    await destroy(handle.key).catch(() => {});
    throw error;
  }
}

/**
 * Deletes a decided receipt's image and clears the references. A failed
 * destroy leaves the references for the next decision path to retry; the
 * buffer's own 7-day sweep removes the asset whatever happens here.
 */
export async function discardReceiptImage(receipt: Pick<MentorPaymentReceipt, 'id' | 'reviewBufferKey'>): Promise<void> {
  if (!receipt.reviewBufferKey) return;
  try {
    await destroy(receipt.reviewBufferKey);
    await updateMentorPaymentReceipt(receipt.id, { reviewBufferKey: null, reviewExpiresAt: null, reviewDocuments: null });
  } catch (error) {
    console.error('[receipt-ai] could not discard the image for receipt %s', receipt.id, (error as Error)?.name);
  }
}

/** Writes only while the receipt is still waiting for this batch. */
async function settleReceipt(id: string, patch: Partial<Omit<MentorPaymentReceipt, 'id'>>): Promise<boolean> {
  const ref = adminDb().collection(COLLECTIONS.mentorPaymentReceipts).doc(id);
  return adminDb().runTransaction(async (tx) => {
    const live = (await tx.get(ref)).data();
    if (!live || live.status !== 'PENDING' || live.aiCheckState !== 'QUEUED') return false;
    tx.update(ref, forFirestore(patch));
    return true;
  });
}

async function flagReceipt(id: string, codes: string[], referenceHash: string | null, now: Date): Promise<ReceiptOutcome> {
  const applied = await settleReceipt(id, { aiCheckState: 'FLAGGED', aiCheckedAt: now, aiCodes: codes, referenceHash });
  return applied ? { codes } : 'UNCHANGED';
}

/** Reads, compares and decides one receipt. */
export async function processReceipt(id: string, now: Date): Promise<ReceiptOutcome> {
  const receipt = await findMentorPaymentReceipt(id);
  if (!receipt || receipt.aiCheckState !== 'QUEUED') return 'UNCHANGED';
  if (receipt.status !== 'PENDING') {
    // Decided by a path that did not clear the AI state; take it off the queue.
    await settleReceiptState(id);
    return 'UNCHANGED';
  }

  const user = await findUserById(receipt.userId);
  if (
    !user ||
    user.deletedAt ||
    user.accountStatus === AccountStatus.BANNED ||
    user.accountStatus === AccountStatus.DELETED
  ) {
    return (await settleReceipt(id, { aiCheckState: 'SKIPPED', aiCheckedAt: now })) ? 'SKIPPED' : 'UNCHANGED';
  }

  const stored = (receipt.reviewDocuments ?? []).filter((doc) => doc.kind === RECEIPT_KIND);
  if (!receipt.reviewBufferKey || stored.length !== 1) return flagReceipt(id, ['IMAGE_UNAVAILABLE'], null, now);

  let documents: BufferedDocument[] | null;
  try {
    documents = await retrieve({ key: receipt.reviewBufferKey, expiresAt: receipt.reviewExpiresAt ?? null, documents: stored });
  } catch (error) {
    throw new ReceiptStorageError(`receipt buffer fetch failed (${(error as Error)?.name ?? 'Error'})`);
  }
  if (!documents) return flagReceipt(id, ['IMAGE_UNAVAILABLE'], null, now);

  let raw: string;
  try {
    raw = await runVisionModel({ system: RECEIPT_SYSTEM_PROMPT, prompt: RECEIPT_PROMPT, jpeg: documents[0].bytes });
  } finally {
    for (const doc of documents) wipe(doc.bytes);
    documents.length = 0;
  }

  const DAY = 86_400_000;
  const uploadedAt = receipt.receivedAt;
  const check = compareReceipt(parseReceipt(raw), {
    amount: receipt.expectedAmount ?? (user.mentorType === 'COURSE' ? 30 : 10),
    cardNumber: process.env.MENTOR_PAYMENT_CARD_NUMBER ?? null,
    cardholder: process.env.MENTOR_PAYMENT_CARDHOLDER ?? null,
    // Not before the account existed, and not an old transfer re-used for a
    // later month: the fee is monthly, so 45 days covers a late upload.
    notBefore: new Date(Math.max(user.createdAt.getTime() - DAY, uploadedAt.getTime() - 45 * DAY)),
    notAfter: new Date(uploadedAt.getTime() + DAY),
  });

  if (check.outcome === 'FLAG') return flagReceipt(id, check.codes, check.referenceHash, now);

  let decided;
  try {
    decided = await decideMentorPaymentReceipt(id, 'APPROVED', null, {
      referenceHash: check.referenceHash,
      patch: { aiCheckState: 'APPROVED', aiCheckedAt: now, aiCodes: [], referenceHash: check.referenceHash },
    });
  } catch (error) {
    if (error instanceof ReceiptDecisionError && error.code === 'DUPLICATE_REFERENCE') {
      return flagReceipt(id, ['DUPLICATE_REFERENCE'], check.referenceHash, now);
    }
    if (error instanceof ReceiptDecisionError) return 'UNCHANGED';
    throw error;
  }
  if (!decided) return 'UNCHANGED';

  await discardReceiptImage(receipt);
  await writeAuditLog({
    actorId: null,
    action: 'MENTOR_PAYMENT_AUTO_APPROVED',
    entityType: 'mentor_payment_receipt',
    entityId: id,
    after: { userId: receipt.userId, activated: decided.activated },
    result: 'SUCCESS',
  }).catch((error) => console.error('[receipt-ai] audit write failed for receipt %s', id, error));
  if (user.email) {
    // Same dedupe key as the moderator route: one decision mail per receipt.
    await sendEmail(user.email, 'mentorPaymentApproved', { nickname: user.nickname }, {
      dedupeKey: `mentor-payment-decision:${id}:APPROVED`,
    });
  }
  return 'APPROVED';
}

async function settleReceiptState(id: string): Promise<void> {
  const ref = adminDb().collection(COLLECTIONS.mentorPaymentReceipts).doc(id);
  await adminDb().runTransaction(async (tx) => {
    const live = (await tx.get(ref)).data();
    if (live?.aiCheckState === 'QUEUED' && live.status !== 'PENDING') tx.update(ref, { aiCheckState: 'SKIPPED' });
  });
}
