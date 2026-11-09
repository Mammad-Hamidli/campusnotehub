import { NextResponse, type NextRequest } from 'next/server';
import { withAdmin } from '@/lib/auth/admin';
import { findMentorPaymentReceipt } from '@/lib/firebase/repositories/mentorPayments';
import { writeAuditLog } from '@/lib/firebase/repositories/audit';
import { retrieve } from '@/lib/verification/reviewBuffer';
import { wipe } from '@/lib/verification/fileValidation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/mentor-payment-receipts/:receiptId/image
 *
 * The uploaded receipt as a data URL (a JPEG; page 1 of a PDF), fetched
 * server-side through a signed Cloudinary URL - the same delivery as KYC
 * documents in /api/admin/verification/:caseId, so no deliverable Cloudinary
 * URL reaches the browser. 410 once the 7-day buffer has lapsed.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ receiptId: string }> }) {
  return withAdmin(request, 'MODERATOR', async (actor) => {
    const { receiptId } = await params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(receiptId)) return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });
    const receipt = await findMentorPaymentReceipt(receiptId);
    if (!receipt?.reviewBufferKey) return NextResponse.json({ error: 'errors.notFound' }, { status: 404 });

    const documents = await retrieve({
      key: receipt.reviewBufferKey,
      expiresAt: receipt.reviewExpiresAt ?? null,
      documents: receipt.reviewDocuments ?? null,
    });
    if (!documents?.[0]) {
      return NextResponse.json({ error: 'admin.mentorPayments.imageExpired' }, { status: 410 });
    }

    try {
      await writeAuditLog({
        actorId: actor.id,
        action: 'MENTOR_PAYMENT_RECEIPT_VIEWED',
        entityType: 'mentor_payment_receipt',
        entityId: receipt.id,
        after: { userId: receipt.userId },
      });
      const doc = documents[0];
      return NextResponse.json(
        { dataUrl: `data:${doc.mime};base64,${doc.bytes.toString('base64')}` },
        { headers: { 'Cache-Control': 'no-store, private' } },
      );
    } finally {
      for (const doc of documents) wipe(doc.bytes);
    }
  });
}
