import { NextResponse, type NextRequest } from 'next/server';
import { requireSession, UnauthorizedError } from '@/lib/auth/session';
import { findUserById } from '@/lib/firebase/repositories/users';
import { listUserBiometricCredentials } from '@/lib/firebase/repositories/biometrics';
import {
  base64UrlEncode,
  generateChallenge,
  rpIdFor,
  setChallengeCookie,
  signChallengeCookie,
} from '@/lib/auth/webauthn';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

  const [user, existing] = await Promise.all([
    findUserById(userId),
    listUserBiometricCredentials(userId),
  ]);
  if (!user) return NextResponse.json({ error: 'errors.sessionExpired' }, { status: 401 });

  const challenge = generateChallenge();
  const rpId = rpIdFor(request);

  const options = {
    challenge,
    rp: { id: rpId, name: 'CampusNoteHub' },
    user: {
      id: base64UrlEncode(Buffer.from(user.id, 'utf8')),
      name: user.nickname,
      displayName: user.fullName || user.nickname,
    },
    pubKeyCredParams: [
      { type: 'public-key' as const, alg: -7 },
      { type: 'public-key' as const, alg: -257 },
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform' as const,
      userVerification: 'required' as const,
      residentKey: 'required' as const,
      requireResidentKey: true,
    },
    timeout: 60_000,
    attestation: 'none' as const,
    excludeCredentials: existing.map((c) => ({ id: c.id, type: 'public-key' as const })),
  };

  const response = NextResponse.json({ options }, { headers: { 'Cache-Control': 'no-store' } });
  setChallengeCookie(response, signChallengeCookie({ challenge, purpose: 'register', userId }));
  return response;
}
