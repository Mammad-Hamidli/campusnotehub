const SITEVERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';

export type RecaptchaResult =
  | { ok: true; skipped?: boolean }
  | { ok: false; reason: 'missing' | 'invalid' | 'misconfigured' | 'unavailable' };

export function isRecaptchaConfigured(): boolean {
  return Boolean(process.env.RECAPTCHA_SECRET_KEY?.trim());
}

/**
 * Verifies a Google reCAPTCHA v2/v3 response token server-side.
 *
 * When neither key is configured (e.g. local dev/tests), skips verification.
 * When the public site key is configured without the secret key, fails closed
 * so a misconfigured deployment never silently skips verification.
 */
export async function verifyRecaptchaToken(
  token: string | null | undefined,
  remoteIp?: string | null,
): Promise<RecaptchaResult> {
  const secret = process.env.RECAPTCHA_SECRET_KEY?.trim();
  const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim();

  if (!secret) {
    if (siteKey) return { ok: false, reason: 'misconfigured' };
    return { ok: true, skipped: true };
  }

  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed) {
    return { ok: false, reason: 'missing' };
  }

  try {
    const body = new URLSearchParams({ secret, response: trimmed });
    if (remoteIp && remoteIp !== 'unknown') {
      body.set('remoteip', remoteIp);
    }

    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return { ok: false, reason: 'unavailable' };
    const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return data?.success === true ? { ok: true } : { ok: false, reason: 'invalid' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

