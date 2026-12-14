import { importSPKI, jwtVerify, type KeyLike } from 'jose';

let cachedPem: string | null = null;
let cachedKey: Promise<KeyLike> | null = null;

function getPublicKey(pem: string): Promise<KeyLike> {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  if (!cachedKey || cachedPem !== normalized) {
    cachedPem = normalized;
    cachedKey = importSPKI(normalized, 'EdDSA');
  }
  return cachedKey;
}

export interface VerifiedEdgeSession {
  userId: string;
  sessionId: string;
}

/**
 * Verifies either a short-lived WebSocket token (`campusnotehub-ws`, purpose='ws')
 * or a same-site access cookie (`campusnotehub-web`) at the Cloudflare edge.
 */
export async function verifyEdgeJwt(
  token: string,
  mode: 'ws' | 'cookie',
  publicKeyPem: string,
): Promise<VerifiedEdgeSession | null> {
  if (!token || !publicKeyPem?.trim()) return null;

  try {
    const key = await getPublicKey(publicKeyPem);
    const audience = mode === 'ws' ? 'campusnotehub-ws' : 'campusnotehub-web';
    const { payload } = await jwtVerify(token, key, {
      issuer: 'campusnotehub',
      audience,
    });

    if (mode === 'ws' && payload.purpose !== 'ws') {
      return null;
    }

    const userId = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const sessionId = typeof payload.sid === 'string' ? payload.sid.trim() : '';
    if (!userId || !sessionId) return null;

    return { userId, sessionId };
  } catch {
    return null;
  }
}

