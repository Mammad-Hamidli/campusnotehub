import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyRecaptchaToken } from './recaptcha';

describe('verifyRecaptchaToken', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.RECAPTCHA_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it('skips when neither key is configured', async () => {
    expect(await verifyRecaptchaToken('')).toEqual({ ok: true, skipped: true });
  });

  it('fails closed when site key is set without secret key', async () => {
    process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY = 'site-key';
    expect(await verifyRecaptchaToken('token')).toEqual({ ok: false, reason: 'misconfigured' });
  });

  it('rejects empty tokens when secret key is configured', async () => {
    process.env.RECAPTCHA_SECRET_KEY = 'secret-key';
    expect(await verifyRecaptchaToken('   ')).toEqual({ ok: false, reason: 'missing' });
  });

  it('accepts valid tokens verified by Google siteverify', async () => {
    process.env.RECAPTCHA_SECRET_KEY = 'secret-key';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    expect(await verifyRecaptchaToken('good-token', '1.2.3.4')).toEqual({ ok: true });
  });

  it('rejects invalid tokens from Google siteverify', async () => {
    process.env.RECAPTCHA_SECRET_KEY = 'secret-key';
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    );
    expect(await verifyRecaptchaToken('bad-token')).toEqual({ ok: false, reason: 'invalid' });
  });
});

