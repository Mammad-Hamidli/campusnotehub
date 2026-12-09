import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { AccountStatus } from '@/lib/enums';
import { findUserById } from '@/lib/firebase/repositories/users';
import {
  findBiometricCredential,
  touchBiometricCredential,
} from '@/lib/firebase/repositories/biometrics';
import { completeLogin } from '@/lib/auth/complete-login';
import { clientIp, rateLimit } from '@/lib/security/ratelimit';
import {
  clearChallengeCookie,
  expectedOriginsFor,
  rpIdFor,
  verifyAssertionResponse,
  verifyChallengeCookie,
  WEBAUTHN_CHALLENGE_COOKIE,
} from '@/lib/auth/webauthn';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  credentialId: z.string().min(1).max(512),
  clientDataJSON: z.string().min(1),
  authenticatorData: z.string().min(1),
  signature: z.string().min(1),
  deviceFingerprint: z.string().optional(),
});

export async function POST(request: NextRequest) {
  const ip = clientIp(request.headers);
  const rate = await rateLimit('auth:login:ip', { ip });
  if (!rate.ok) {
    return NextResponse.json(
      { error: 'errors.rateLimited' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  const challengeCookie = verifyChallengeCookie(
    request.cookies.get(WEBAUTHN_CHALLENGE_COOKIE)?.value,
    'login',
  );
  if (!challengeCookie) {
    return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  const cred = await findBiometricCredential(parsed.data.credentialId);
  if (!cred) {
    return NextResponse.json({ error: 'errors.notFound' }, { status: 401 });
  }

  try {
    const { counter } = verifyAssertionResponse({
      clientDataJSON: parsed.data.clientDataJSON,
      authenticatorData: parsed.data.authenticatorData,
      signature: parsed.data.signature,
      expectedChallenge: challengeCookie.challenge,
      allowedOrigins: expectedOriginsFor(request),
      rpId: rpIdFor(request),
      publicKeySpkiBase64: cred.publicKeySpkiBase64,
      alg: cred.alg,
    });

    const user = await findUserById(cred.userId);
    if (
      !user ||
      user.deletedAt ||
      user.accountStatus === AccountStatus.BANNED ||
      user.accountStatus === AccountStatus.DELETED
    ) {
      return NextResponse.json({ error: 'auth.errors.invalidCredentials' }, { status: 401 });
    }

    await touchBiometricCredential(cred.id, counter).catch(() => {});

    const response = await completeLogin({
      request,
      user,
      deviceFingerprint: parsed.data.deviceFingerprint,
      amr: ['biometric', 'hwk'],
      mfaAt: new Date(),
      method: 'webauthn_biometric',
    });
    clearChallengeCookie(response);
    return response;
  } catch (error) {
    console.error('[biometric] login verify failed', error);
    return NextResponse.json({ error: 'auth.errors.invalidCredentials' }, { status: 401 });
  }
}
