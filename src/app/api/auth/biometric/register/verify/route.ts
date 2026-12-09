import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { saveBiometricCredential } from '@/lib/firebase/repositories/biometrics';
import { deviceLabel } from '@/lib/security/fingerprint';
import {
  clearChallengeCookie,
  expectedOriginsFor,
  rpIdFor,
  verifyChallengeCookie,
  verifyRegistrationResponse,
  WEBAUTHN_CHALLENGE_COOKIE,
} from '@/lib/auth/webauthn';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  clientDataJSON: z.string().min(1),
  attestationObject: z.string().min(1),
});

export async function POST(request: NextRequest) {
  let userId: string;
  try {
    ({ userId } = await requireSession(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });
    }
    throw error;
  }

  const challengeCookie = verifyChallengeCookie(
    request.cookies.get(WEBAUTHN_CHALLENGE_COOKIE)?.value,
    'register',
  );
  if (!challengeCookie || challengeCookie.userId !== userId) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }

  try {
    const verified = verifyRegistrationResponse({
      clientDataJSON: parsed.data.clientDataJSON,
      attestationObject: parsed.data.attestationObject,
      expectedChallenge: challengeCookie.challenge,
      allowedOrigins: expectedOriginsFor(request),
      rpId: rpIdFor(request),
    });

    await saveBiometricCredential({
      id: verified.credentialId,
      userId,
      publicKeySpkiBase64: verified.publicKeySpkiBase64,
      alg: verified.alg,
      counter: verified.counter,
      deviceLabel: deviceLabel(request.headers.get('user-agent') || undefined),
    });

    const response = NextResponse.json(
      { ok: true, credentialId: verified.credentialId },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    clearChallengeCookie(response);
    return response;
  } catch (error) {
    console.error('[biometric] register verify failed', error);
    return NextResponse.json({ error: 'errors.validationFailed' }, { status: 400 });
  }
}
