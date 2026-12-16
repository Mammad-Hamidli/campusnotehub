import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountStatus, UserRole, VerificationStatus } from '@/lib/enums';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
process.env.JWT_PRIVATE_KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
process.env.JWT_PUBLIC_KEY_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

type Row = {
  id: string;
  userId: string;
  userAgent: string;
  deviceId: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  amr: string[];
  mfaAt: Date | null;
  authAt: Date;
  client: 'web' | 'desktop';
};

const sessions = new Map<string, Row>();
const refreshIndex = new Map<string, string>();
let nextId = 0;
const revokeUserSessionsMock = vi.fn(async () => 0);

const mockCookieJar = new Set<string>();
const redirectMock = vi.fn((target: string): never => {
  const err = new Error(`REDIRECT:${target}`);
  throw err;
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    has: (name: string) => mockCookieJar.has(name),
    get: () => undefined,
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
}));

vi.mock('@/lib/firebase/admin.core', () => ({
  adminDb: () => ({ collection: () => ({ doc: () => ({ id: `s${++nextId}` }), add: async () => {} }) }),
}));

vi.mock('@/lib/firebase/repositories/sessions', () => ({
  createSession: async (p: Omit<Row, 'createdAt' | 'lastSeenAt' | 'revokedAt'> & { refreshTokenHash: string }) => {
    const now = new Date();
    const row: Row = {
      id: p.id,
      userId: p.userId,
      userAgent: p.userAgent,
      deviceId: p.deviceId ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: p.expiresAt,
      revokedAt: null,
      amr: p.amr,
      mfaAt: p.mfaAt,
      authAt: p.authAt,
      client: p.client,
    };
    sessions.set(p.id, row);
    refreshIndex.set(p.refreshTokenHash, p.id);
    return row;
  },
  findSessionById: async (id: string) => sessions.get(id) ?? null,
  findSessionByRefreshHash: async (hash: string) => sessions.get(refreshIndex.get(hash) ?? '') ?? null,
  revokeSessionById: async (id: string) => {
    const row = sessions.get(id);
    if (row) row.revokedAt = new Date();
  },
  revokeUserSessions: revokeUserSessionsMock,
  touchSession: async () => {},
}));

vi.mock('@/lib/firebase/repositories/users', () => ({
  findUserById: async (id: string) => ({
    id,
    role: UserRole.STUDENT,
    accountStatus: AccountStatus.ACTIVE,
    verificationStatus: VerificationStatus.VERIFIED,
    deletedAt: null,
    frozenUntil: null,
  }),
  updateUser: async () => {},
}));

const { COOKIE_ACCESS, COOKIE_REFRESHED, issueSession, rotateSession, UnauthorizedError } = await import('./session');
const { requirePageSession } = await import('./page-guard');
const { GET: refreshGet, POST: refreshPost } = await import('@/app/api/auth/refresh/route');
const { NextRequest } = await import('next/server');

async function signInUser() {
  return issueSession({
    user: {
      id: 'u1',
      role: UserRole.STUDENT,
      accountStatus: AccountStatus.ACTIVE,
      verificationStatus: VerificationStatus.VERIFIED,
    },
    userAgent: 'test',
    amr: ['pwd'],
    mfaAt: null,
    client: 'web',
  });
}

function cookieLine(response: Response, name: string): string | undefined {
  return response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
}

describe('update-safe session persistence', () => {
  beforeEach(() => {
    sessions.clear();
    refreshIndex.clear();
    nextId = 0;
    mockCookieJar.clear();
    revokeUserSessionsMock.mockClear();
    redirectMock.mockClear();
  });

  it('rejects a revoked refresh token without revoking other active sessions', async () => {
    const first = await signInUser();
    const otherDevice = await signInUser();

    // Rotate once (revokes `first.sessionId`)
    const successor = await rotateSession(first.refreshToken, 'test');

    // Presenting the stale token must fail with UnauthorizedError ONLY — never wipe other sessions.
    await expect(rotateSession(first.refreshToken, 'test')).rejects.toBeInstanceOf(UnauthorizedError);
    expect(revokeUserSessionsMock).not.toHaveBeenCalled();
    expect(sessions.get(successor.sessionId)!.revokedAt).toBeNull();
    expect(sessions.get(otherDevice.sessionId)!.revokedAt).toBeNull();
  });

  it('POST /api/auth/refresh rotates CH_AT/CH_RT without setting CH_RF, while GET sets CH_RF', async () => {
    const s1 = await signInUser();
    const postRes = await refreshPost(
      new NextRequest('http://localhost:3000/api/auth/refresh', {
        method: 'POST',
        headers: { cookie: `CH_RT=${s1.refreshToken}`, 'sec-fetch-site': 'same-origin' },
      }),
    );
    expect(postRes.status).toBe(200);
    expect(cookieLine(postRes, 'CH_AT')).toBeDefined();
    expect(cookieLine(postRes, 'CH_RT')).toBeDefined();
    expect(cookieLine(postRes, 'CH_RF')).toBeUndefined();

    const s2 = await signInUser();
    const getRes = await refreshGet(
      new NextRequest('http://localhost:3000/api/auth/refresh?next=/dashboard', {
        headers: { cookie: `CH_RT=${s2.refreshToken}` },
      }),
    );
    expect(getRes.status).toBe(307);
    expect(cookieLine(getRes, 'CH_AT')).toBeDefined();
    expect(cookieLine(getRes, 'CH_RT')).toBeDefined();
    expect(cookieLine(getRes, 'CH_RF')).toBeDefined();
  });

  it('requirePageSession tries /api/auth/refresh before falling back to /logout', async () => {
    mockCookieJar.add(COOKIE_ACCESS);
    await expect(requirePageSession('/dashboard')).rejects.toThrow(
      'REDIRECT:/api/auth/refresh?next=%2Fdashboard',
    );

    mockCookieJar.add(COOKIE_REFRESHED);
    await expect(requirePageSession('/dashboard')).rejects.toThrow(
      'REDIRECT:/logout?next=%2Flogin%3Fnext%3D%252Fdashboard',
    );
  });
});
