'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Clock, Receipt, Upload, XCircle } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { MAX_UPLOAD_BYTES } from '@/lib/media/constants';

export type LatestReceipt = { status: 'PENDING' | 'APPROVED' | 'INVALID'; aiCheckState: string | null } | null;

/** Longest edge for a re-encoded photo: still enough for the AI to read small print. */
const MAX_SIDE = 2400;

/**
 * A phone photo can be 8+ MB, over the platform's body cap. Re-encode a large
 * JPEG/PNG as a JPEG (the server accepts JPEG, PNG and PDF - not WebP, so
 * shrinkImage() from browser-upload.ts does not fit). PDFs go as they are.
 */
async function fitForUpload(file: File): Promise<File> {
  if (file.size <= MAX_UPLOAD_BYTES || !/^image\/(jpeg|png)$/.test(file.type)) return file;
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.7]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_UPLOAD_BYTES) {
        return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
      }
    }
    return file;
  } finally {
    bitmap.close();
  }
}

/**
 * The mentor's receipt upload: the first fee's receipt activates the account,
 * later ones are monthly renewals. Shows the newest receipt's state; a new
 * upload is offered unless one is still waiting.
 */
export function PaymentReceiptCard({
  latest,
  activationPending,
}: {
  latest: LatestReceipt;
  activationPending: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = latest?.status === 'PENDING';

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const fitted = await fitForUpload(file).catch(() => file);
      if (fitted.size > MAX_UPLOAD_BYTES) throw new Error('mentors.payment.upload.tooLarge');
      const body = new FormData();
      body.set('receipt', fitted);
      const response = await fetch('/api/mentors/me/payment-receipt', { method: 'POST', body });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'errors.generic');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes('.') ? cause.message : 'errors.generic');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  const status = pending
    ? { icon: Clock, tone: 'text-warn-fg', key: latest?.aiCheckState === 'QUEUED' ? 'mentors.payment.upload.queued' : 'mentors.payment.upload.inReview' }
    : latest?.status === 'INVALID'
      ? { icon: XCircle, tone: 'text-danger-fg', key: 'mentors.payment.upload.invalid' }
      : latest?.status === 'APPROVED'
        ? { icon: CheckCircle2, tone: 'text-verified', key: 'mentors.payment.upload.approved' }
        : null;

  return (
    <section id="payment-receipt" className="card scroll-mt-6 p-5" aria-labelledby="payment-receipt-title">
      <div className="flex items-center gap-2">
        <Receipt className="h-4 w-4 text-fg-muted" aria-hidden="true" />
        <h2 id="payment-receipt-title" className="text-sm font-semibold text-fg">
          {t('mentors.payment.upload.title')}
        </h2>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">
        {t(activationPending ? 'mentors.payment.upload.introActivation' : 'mentors.payment.upload.introRenewal')}
      </p>

      {status && (
        <p className={`mt-3 flex items-start gap-1.5 text-xs ${status.tone}`} role="status">
          <status.icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t(status.key)}</span>
        </p>
      )}

      {!pending && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            className="sr-only"
            id="payment-receipt-file"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <label
            htmlFor="payment-receipt-file"
            className={`btn-primary mt-4 inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-2 text-sm ${busy ? 'pointer-events-none opacity-60' : ''}`}
            aria-disabled={busy}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {t(busy ? 'mentors.payment.upload.uploading' : 'mentors.payment.upload.cta')}
          </label>
          <p className="mt-2 text-2xs text-fg-subtle">{t('mentors.payment.upload.formats')}</p>
        </>
      )}

      {error && (
        <p className="mt-2 text-xs text-danger-fg" role="alert">
          {t(error)}
        </p>
      )}
    </section>
  );
}
