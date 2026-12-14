import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  mintRealtimeToken,
  REALTIME_TOKEN_TTL_SECONDS,
  verifyRealtimeToken,
} from './token';

describe('realtime token minting & verification', () => {
  const prevPriv = process.env.JWT_PRIVATE_KEY_PEM;
  const prevPub = process.env.JWT_PUBLIC_KEY_PEM;
  let privateKeyObj: ReturnType<typeof generateKeyPairSync>['privateKey'];

  beforeAll(() => {
    const pair = generateKeyPairSync('ed25519');
    privateKeyObj = pair.privateKey;
    process.env.JWT_PRIVATE_KEY_PEM = pair.privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString();
    process.env.JWT_PUBLIC_KEY_PEM = pair.publicKey
      .export({ type: 'spki', format: 'pem' })
      .toString();
  });

  afterAll(() => {
    process.env.JWT_PRIVATE_KEY_PEM = prevPriv;
    process.env.JWT_PUBLIC_KEY_PEM = prevPub;
  });

  it('mints and verifies a 60s ws token with explicit sessionId', async () => {
    const { token, expiresIn } = await mintRealtimeToken({
      userId: 'user-123',
      sessionId: 'sess-456',
    });
    expect(expiresIn).toBe(REALTIME_TOKEN_TTL_SECONDS);
    expect(token.split('.')).toHaveLength(3);

    const claims = await verifyRealtimeToken(token);
    expect(claims).toEqual({ userId: 'user-123', sessionId: 'sess-456' });
  });

  it('defaults sessionId to "ws" when omitted', async () => {
    const { token } = await mintRealtimeToken({ userId: 'user-789' });
    const claims = await verifyRealtimeToken(token);
    expect(claims).toEqual({ userId: 'user-789', sessionId: 'ws' });
  });

  it('rejects a tampered token', async () => {
    const { token } = await mintRealtimeToken({ userId: 'user-123' });
    const parts = token.split('.');
    parts[2] = parts[2].slice(0, -4) + 'AAAA';
    expect(await verifyRealtimeToken(parts.join('.'))).toBeNull();
  });

  it('rejects tokens minted for web audience or wrong purpose', async () => {
    const webToken = await new SignJWT({ purpose: 'session', sid: 's1' })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('campusnotehub')
      .setAudience('campusnotehub-web')
      .setSubject('user-123')
      .setIssuedAt()
      .setExpirationTime('60s')
      .sign(privateKeyObj);
    expect(await verifyRealtimeToken(webToken)).toBeNull();

    const wrongPurpose = await new SignJWT({ purpose: 'session', sid: 's1' })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('campusnotehub')
      .setAudience('campusnotehub-ws')
      .setSubject('user-123')
      .setIssuedAt()
      .setExpirationTime('60s')
      .sign(privateKeyObj);
    expect(await verifyRealtimeToken(wrongPurpose)).toBeNull();
  });
});

