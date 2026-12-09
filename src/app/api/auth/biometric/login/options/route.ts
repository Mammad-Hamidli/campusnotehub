import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  generateChallenge,
  rpIdFor,
  setChallengeCookie,
  signChallengeCookie,
} from '@/lib/auth/webauthn';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  credentialIds: z.array(z.string().min(1).max(512)).max(10).optional(),
});

export async function POST(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  const credentialIds = parsed.success ? (parsed.data.credentialIds ?? []) : [];

  const challenge = generateChallenge();
  const options = {
    challenge,
    rpId: rpIdFor(request),
    userVerification: 'required' as const,
    timeout: 60_000,
    ...(credentialIds.length > 0
      ? {
          allowCredentials: credentialIds.map((id) => ({
            id,
            type: 'public-key' as const,
            transports: ['internal' as const],
          })),
        }
      : {}),
  };

  const response = NextResponse.json({ options }, { headers: { 'Cache-Control': 'no-store' } });
  setChallengeCookie(response, signChallengeCookie({ challenge, purpose: 'login' }));
  return response;
}
