import { importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';

export const REALTIME_TOKEN_TTL_SECONDS = 60;
const REALTIME_ISSUER = 'campusnotehub';
const REALTIME_AUDIENCE = 'campusnotehub-ws';

let cachedPrivatePem: string | null = null;
let cachedPrivateKey: Promise<CryptoKey> | null = null;
let cachedPublicPem: string | null = null;
let cachedPublicKey: Promise<CryptoKey> | null = null;

function normalizePem(raw: string): string {
  return raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
}

function getPrivateKey(): Promise<CryptoKey> {
  const raw = process.env.JWT_PRIVATE_KEY_PEM;
  if (!raw) throw new Error('JWT_PRIVATE_KEY_PEM is not configured');
  const pem = normalizePem(raw);
  if (cachedPrivatePem !== pem || !cachedPrivateKey) {
    cachedPrivatePem = pem;
    cachedPrivateKey = importPKCS8(pem, 'EdDSA');
  }
  return cachedPrivateKey;
}

function getPublicKey(): Promise<CryptoKey> {
  const raw = process.env.JWT_PUBLIC_KEY_PEM;
  if (!raw) throw new Error('JWT_PUBLIC_KEY_PEM is not configured');
  const pem = normalizePem(raw);
  if (cachedPublicPem !== pem || !cachedPublicKey) {
    cachedPublicPem = pem;
    cachedPublicKey = importSPKI(pem, 'EdDSA');
  }
  return cachedPublicKey;
}

export type RealtimeTokenClaims = {
  userId: string;
  sessionId: string;
};

/** Mints a short-lived (60s), single-purpose EdDSA JWT for authenticating a WebSocket connection. */
export async function mintRealtimeToken(input: {
  userId: string;
  sessionId?: string;
}): Promise<{ token: string; expiresIn: number }> {
  const sessionId = input.sessionId || 'ws';
  const token = await new SignJWT({
    purpose: 'ws',
    sid: sessionId,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(REALTIME_ISSUER)
    .setAudience(REALTIME_AUDIENCE)
    .setSubject(input.userId)
    .setIssuedAt()
    .setExpirationTime(`${REALTIME_TOKEN_TTL_SECONDS}s`)
    .sign(await getPrivateKey());

  return { token, expiresIn: REALTIME_TOKEN_TTL_SECONDS };
}

/** Verifies a single-purpose WebSocket auth JWT and extracts userId and sessionId. */
export async function verifyRealtimeToken(token: string): Promise<RealtimeTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, await getPublicKey(), {
      issuer: REALTIME_ISSUER,
      audience: REALTIME_AUDIENCE,
      algorithms: ['EdDSA'],
    });
    if (payload.purpose !== 'ws' || typeof payload.sub !== 'string' || !payload.sub) {
      return null;
    }
    return {
      userId: payload.sub,
      sessionId: typeof payload.sid === 'string' && payload.sid ? payload.sid : 'ws',
    };
  } catch {
    return null;
  }
}

