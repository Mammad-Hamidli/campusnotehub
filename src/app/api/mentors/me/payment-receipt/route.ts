import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth/session';
import { rateLimit, clientIp } from '@/lib/security/ratelimit';
import { findUserById } from '@/lib/firebase/repositories/users';
import {
  hasPendingMentorPaymentReceipt,
  newReceiptId,
  receiptFileHashExists,
} from '@/lib/firebase/repositories/mentorPayments';
import { validateDocument, wipe, type ValidationFailure } from '@/lib/verification/fileValidation';
import { enqueueReceiptUpload } from '@/lib/verification/receiptQueue';
import { sendEmailAsync } from '@/lib/email/send';
import { notifyAdminReviewQueue } from '@/lib/email/admin-review';
import { MAX_UPLOAD_BYTES } from '@/lib/media/constants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Multipart framing on top of the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

const FAILURE_KEYS: Record<ValidationFailure, string> = {
  FILE_TOO_LARGE: 'mentors.payment.upload.tooLarge',
  FILE_EMPTY: 'mentors.payment.upload.wrongFormat',
  MIME_NOT_ALLOWED: 'mentors.payment.upload.wrongFormat',
  MIME_MISMATCH: 'mentors.payment.upload.wrongFormat',
  PDF_ACTIVE_CONTENT: 'mentors.payment.upload.wrongFormat',
  PDF_ENCRYPTED: 'mentors.payment.upload.wrongFormat',
  IMAGE_DIMENSIONS_INVALID: 'mentors.payment.upload.tooSmall',
  POLYGLOT_FILE: 'mentors.payment.upload.wrongFormat',
};

/**
 * POST /api/mentors/me/payment-receipt  (multipart, field `receipt`)
 *
 * A mentor account uploads the receipt of its monthly fee transfer: the first
 * one activates the account, later ones are renewals. The file is validated on
 * its bytes (JPEG, PNG or PDF, as identity documents), parked in the 7-day
 * review buffer and queued for the nightly AI check (receiptQueue.ts).
 *
 * One receipt waits at a time, and the same file is never accepted twice.
 * The body cap is the platform's (Vercel drops bodies over 4.5 MB); the panel
 * shrinks large photos before sending.
 */
export async function POST(request: NextRequest) {
  const { userId } = await requireSession(request);

  const limit = await rateLimit('mentors:receipt', { userId, ip: clientIp(request.headers) });
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }

  const user = await findUserById(userId);
  if (!user || user.deletedAt) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
  // Mentor accounts only: waiting for activation, or active and paying monthly.
  if (!user.mentorRegistrationStatus && !user.mentorSince) {
    return NextResponse.json({ error: 'errors.forbidden' }, { status: 403 });
  }
  if (await hasPendingMentorPaymentReceipt(userId)) {
    return NextResponse.json({ error: 'mentors.payment.upload.alreadyPending' }, { status: 409 });
  }

  if (Number(request.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES + FORM_OVERHEAD_BYTES) {
    return NextResponse.json({ error: 'mentors.payment.upload.tooLarge' }, { status: 413 });
  }

  const form = await request.formData().catch(() => null);
  const entry = form?.get('receipt');
  if (!(entry instanceof File)) return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  if (entry.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'mentors.payment.upload.tooLarge' }, { status: 413 });

  const bytes = Buffer.from(await entry.arrayBuffer());
  try {
    const verdict = validateDocument(bytes, entry.type);
    if (!verdict.ok) return NextResponse.json({ error: FAILURE_KEYS[verdict.reason] }, { status: 400 });

    const fileHash = createHash('sha256').update(bytes).digest('hex');
    if (await receiptFileHashExists(fileHash)) {
      return NextResponse.json({ error: 'mentors.payment.upload.duplicate' }, { status: 409 });
    }

    let receiptId: string;
    try {
      receiptId = (
        await enqueueReceiptUpload({
          receiptId: newReceiptId(),
          userId,
          email: user.email,
          fileName: (entry.name || 'receipt').replace(/[^\w.\- ]/g, '_').slice(0, 120),
          fileHash,
          expectedAmount: user.mentorType === 'COURSE' ? 30 : 10,
          document: { kind: 'PAYMENT_RECEIPT', mime: verdict.mime, bytes },
        })
      ).id;
    } catch (error) {
      console.error('[mentor-receipt] upload could not be queued', (error as Error)?.name);
      return NextResponse.json({ error: 'errors.generic' }, { status: 503 });
    }

    sendEmailAsync(user.email, 'mentorReceiptReceived', undefined, { dedupeKey: `mentor-receipt-received:${receiptId}` });
    notifyAdminReviewQueue('mentorPayment', receiptId);
    return NextResponse.json({ receiptId, status: 'PENDING' }, { status: 201 });
  } finally {
    wipe(bytes);
  }
}
