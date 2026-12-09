import { createHash, createHmac, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { configuredAppOrigin } from '@/lib/app-url';

export const WEBAUTHN_CHALLENGE_COOKIE = 'CH_WA_CH';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function challengeSecret(): string {
  return (
    process.env.WEBAUTHN_SECRET ||
    process.env.PII_HMAC_KEY ||
    process.env.JWT_PRIVATE_KEY_PEM ||
    'campusnotehub-dev-webauthn-secret'
  );
}

export function base64UrlEncode(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

export function base64UrlDecode(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export function expectedOriginsFor(request: NextRequest): string[] {
  const origins = new Set<string>();
  const configured = configuredAppOrigin();
  if (configured) origins.add(configured);
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto') || (host?.startsWith('localhost') ? 'http' : 'https');
  if (host) origins.add(`${proto}://${host}`);
  try {
    origins.add(new URL(request.url).origin);
  } catch {}
  return [...origins];
}

export function rpIdFor(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (host) return host.split(':')[0]!;
  try {
    return new URL(request.url).hostname;
  } catch {
    return 'localhost';
  }
}

type ChallengePayload = {
  challenge: string;
  purpose: 'register' | 'login';
  userId?: string;
  exp: number;
};

export function signChallengeCookie(payload: Omit<ChallengePayload, 'exp'>): string {
  const full: ChallengePayload = { ...payload, exp: Date.now() + CHALLENGE_TTL_MS };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = createHmac('sha256', challengeSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyChallengeCookie(raw: string | undefined, expectedPurpose: 'register' | 'login'): ChallengePayload | null {
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = createHmac('sha256', challengeSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ChallengePayload;
    if (parsed.purpose !== expectedPurpose || typeof parsed.challenge !== 'string' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setChallengeCookie(response: NextResponse, value: string): void {
  response.cookies.set(WEBAUTHN_CHALLENGE_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth/biometric',
    maxAge: 300,
  });
}

export function clearChallengeCookie(response: NextResponse): void {
  response.cookies.set(WEBAUTHN_CHALLENGE_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth/biometric',
    maxAge: 0,
  });
}

export function generateChallenge(): string {
  return base64UrlEncode(randomBytes(32));
}

// --- Minimal CBOR decoder for WebAuthn attestationObject & COSE keys ---

function decodeCborValue(buf: Buffer, offset: number): { value: unknown; nextOffset: number } {
  const initial = buf[offset]!;
  const major = initial >> 5;
  const info = initial & 0x1f;
  let pos = offset + 1;

  const readLength = (): number => {
    if (info < 24) return info;
    if (info === 24) {
      const v = buf.readUInt8(pos);
      pos += 1;
      return v;
    }
    if (info === 25) {
      const v = buf.readUInt16BE(pos);
      pos += 2;
      return v;
    }
    if (info === 26) {
      const v = buf.readUInt32BE(pos);
      pos += 4;
      return v;
    }
    throw new Error('Unsupported CBOR length');
  };

  if (major === 0) {
    return { value: readLength(), nextOffset: pos };
  }
  if (major === 1) {
    return { value: -1 - readLength(), nextOffset: pos };
  }
  if (major === 2) {
    const len = readLength();
    return { value: buf.subarray(pos, pos + len), nextOffset: pos + len };
  }
  if (major === 3) {
    const len = readLength();
    return { value: buf.subarray(pos, pos + len).toString('utf8'), nextOffset: pos + len };
  }
  if (major === 4) {
    const len = readLength();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const item = decodeCborValue(buf, pos);
      arr.push(item.value);
      pos = item.nextOffset;
    }
    return { value: arr, nextOffset: pos };
  }
  if (major === 5) {
    const len = readLength();
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const k = decodeCborValue(buf, pos);
      const v = decodeCborValue(buf, k.nextOffset);
      map.set(k.value, v.value);
      pos = v.nextOffset;
    }
    return { value: map, nextOffset: pos };
  }
  if (major === 7) {
    if (info === 20) return { value: false, nextOffset: pos };
    if (info === 21) return { value: true, nextOffset: pos };
    if (info === 22) return { value: null, nextOffset: pos };
  }
  throw new Error(`Unsupported CBOR major type ${major}`);
}

function coseKeyToSpki(coseMap: Map<unknown, unknown>): { spkiBase64: string; alg: number } {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  if (kty === 2 && alg === -7) {
    // EC2 P-256
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y)) throw new Error('Invalid EC2 COSE key');
    const keyObj = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: x.toString('base64url'),
        y: y.toString('base64url'),
      },
      format: 'jwk',
    });
    const der = keyObj.export({ type: 'spki', format: 'der' });
    return { spkiBase64: Buffer.from(der).toString('base64'), alg: -7 };
  }
  if (kty === 3 && alg === -257) {
    // RSA RS256
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) throw new Error('Invalid RSA COSE key');
    const keyObj = createPublicKey({
      key: {
        kty: 'RSA',
        n: n.toString('base64url'),
        e: e.toString('base64url'),
      },
      format: 'jwk',
    });
    const der = keyObj.export({ type: 'spki', format: 'der' });
    return { spkiBase64: Buffer.from(der).toString('base64'), alg: -257 };
  }
  throw new Error('Unsupported COSE key algorithm');
}

function verifyClientData(
  clientDataBytes: Buffer,
  expectedType: 'webauthn.create' | 'webauthn.get',
  expectedChallenge: string,
  allowedOrigins: string[],
): boolean {
  const parsed = JSON.parse(clientDataBytes.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (parsed.type !== expectedType) return false;
  if (parsed.challenge !== expectedChallenge) return false;
  if (!parsed.origin || !allowedOrigins.includes(parsed.origin)) return false;
  return true;
}

export function verifyRegistrationResponse(params: {
  clientDataJSON: string;
  attestationObject: string;
  expectedChallenge: string;
  allowedOrigins: string[];
  rpId: string;
}): { credentialId: string; publicKeySpkiBase64: string; alg: number; counter: number } {
  const clientDataBytes = base64UrlDecode(params.clientDataJSON);
  if (!verifyClientData(clientDataBytes, 'webauthn.create', params.expectedChallenge, params.allowedOrigins)) {
    throw new Error('Invalid clientDataJSON');
  }

  const attObjBytes = base64UrlDecode(params.attestationObject);
  const { value: attObj } = decodeCborValue(attObjBytes, 0);
  if (!(attObj instanceof Map)) throw new Error('Invalid attestationObject');
  const authData = attObj.get('authData');
  if (!Buffer.isBuffer(authData) || authData.length < 55) throw new Error('Invalid authData');

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpIdHash = createHash('sha256').update(params.rpId).digest();
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) throw new Error('RP ID mismatch');

  const flags = authData[32]!;
  const up = Boolean(flags & 0x01);
  const uv = Boolean(flags & 0x04);
  const at = Boolean(flags & 0x40);
  if (!up || !uv || !at) throw new Error('User verification or attested credential missing');

  const counter = authData.readUInt32BE(33);
  const credIdLen = authData.readUInt16BE(53);
  const credIdEnd = 55 + credIdLen;
  if (authData.length <= credIdEnd) throw new Error('Missing COSE key');

  const credentialId = base64UrlEncode(authData.subarray(55, credIdEnd));
  const { value: coseMap } = decodeCborValue(authData, credIdEnd);
  if (!(coseMap instanceof Map)) throw new Error('Invalid COSE public key');
  const { spkiBase64, alg } = coseKeyToSpki(coseMap);

  return { credentialId, publicKeySpkiBase64: spkiBase64, alg, counter };
}

export function verifyAssertionResponse(params: {
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  expectedChallenge: string;
  allowedOrigins: string[];
  rpId: string;
  publicKeySpkiBase64: string;
  alg: number;
}): { counter: number } {
  const clientDataBytes = base64UrlDecode(params.clientDataJSON);
  if (!verifyClientData(clientDataBytes, 'webauthn.get', params.expectedChallenge, params.allowedOrigins)) {
    throw new Error('Invalid clientDataJSON');
  }

  const authData = base64UrlDecode(params.authenticatorData);
  if (authData.length < 37) throw new Error('Invalid authenticatorData');

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpIdHash = createHash('sha256').update(params.rpId).digest();
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) throw new Error('RP ID mismatch');

  const flags = authData[32]!;
  const up = Boolean(flags & 0x01);
  const uv = Boolean(flags & 0x04);
  if (!up || !uv) throw new Error('User verification required');

  const counter = authData.readUInt32BE(33);
  const clientDataHash = createHash('sha256').update(clientDataBytes).digest();
  const signedData = Buffer.concat([authData, clientDataHash]);
  const signatureBytes = base64UrlDecode(params.signature);

  const keyObj = createPublicKey({
    key: Buffer.from(params.publicKeySpkiBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });

  const verifier = createVerify('SHA256');
  verifier.update(signedData);
  const ok = verifier.verify(keyObj, signatureBytes);
  if (!ok) throw new Error('Invalid biometric signature');

  return { counter };
}
