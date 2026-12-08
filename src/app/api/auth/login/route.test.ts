import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { AccountStatus, UserRole, VerificationStatus } from '@/lib/enums';

type FakeUser = {
  id: string;
  email: string;
  nickname: string;
  nicknameLower: string;
  role: UserRole;
  accountStatus: AccountStatus;
  verificationStatus: VerificationStatus;
  deletedAt: Date | null;
  lockedUntil: Date | null;
  failedLoginCount: number;
};

const usersByEmail = new Map<string, FakeUser>();
const usersByUsername = new Map<string, FakeUser>();
const credentials = new Map<string, { passwordHash: string }>();
const blockedUsers = new Set<string>();
const rateLimitCalls: Array<{ key: string; subject?: string }> = [];
const resetCalls: Array<{ key: string; subject?: string }> = [];
let burnTimeCalls = 0;

vi.mock('@/lib/firebase/repositories/users', () => ({
  findUserByEmail: async (email: string) => usersByEmail.get(email) ?? null,
  findUserByUsername: async (key: string) => usersByUsername.get(key) ?? null,
  getCredentials: async (userId: string) => credentials.get(userId) ?? null,
  incrementFailedLogins: async (userId: string, lockedUntil: Date | null) => {
    for (const user of usersByEmail.values()) {
      if (user.id === userId) {
        user.failedLoginCount += 1;
        if (lockedUntil) user.lockedUntil = lockedUntil;
      }
    }
  },
  updateCredentials: async () => {},
  updateUser: async (userId: string, patch: Partial<FakeUser>) => {
    for (const user of usersByEmail.values()) {
      if (user.id === userId) Object.assign(user, patch);
    }
  },
}));

vi.mock('@/lib/firebase/repositories/mfa', () => ({
  getMfa: async () => null,
  isEnrolled: () => false,
  createLoginTicket: async () => {
    throw new Error('unexpected');
  },
}));

vi.mock('@/lib/crypto/hash', () => ({
  burnPasswordTime: async () => {
    burnTimeCalls += 1;
  },
  hashPassword: async (p: string) => `hashed:${p}`,
  verifyPassword: async (password: string, hash: string) => ({
    valid: hash === `hashed:${password}`,
    needsRehash: false,
  }),
}));

vi.mock('@/lib/security/ratelimit', () => ({
  clientIp: () => '127.0.0.1',
  peekRateLimit: async () => ({ ok: true, remaining: 10, retryAfterSeconds: 0 }),
  rateLimit: async (key: string, identity: { subject?: string }) => {
    rateLimitCalls.push({ key, subject: identity.subject });
    return { ok: true, remaining: 9, retryAfterSeconds: 0 };
  },
  resetRateLimit: async (key: string, identity: { subject?: string }) => {
    resetCalls.push({ key, subject: identity.subject });
  },
}));

vi.mock('@/lib/security/blocklist', () => ({
  isUserBlocked: async (userId: string) => blockedUsers.has(userId),
}));

vi.mock('@/lib/auth/complete-login', () => ({
  completeLogin: async ({ user, method }: { user: FakeUser; method: string }) =>
    NextResponse.json({ ok: true, userId: user.id, method }),
}));

const { POST } = await import('./route');

function makeRequest(body: unknown) {
  return new NextRequest('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function seedStudent(
  id = 'u1',
  nickname = 'Aysel_01',
  email = 'aysel@ada.edu.az',
  role: UserRole = UserRole.STUDENT,
) {
  const user: FakeUser = {
    id,
    email,
    nickname,
    nicknameLower: nickname.toLowerCase(),
    role,
    accountStatus: AccountStatus.ACTIVE,
    verificationStatus: VerificationStatus.VERIFIED,
    deletedAt: null,
    lockedUntil: null,
    failedLoginCount: 0,
  };
  usersByEmail.set(email, user);
  usersByUsername.set(nickname.toLowerCase(), user);
  credentials.set(id, { passwordHash: 'hashed:correct horse battery' });
  return user;
}

beforeEach(() => {
  usersByEmail.clear();
  usersByUsername.clear();
  credentials.clear();
  blockedUsers.clear();
  rateLimitCalls.length = 0;
  resetCalls.length = 0;
  burnTimeCalls = 0;
});

describe('POST /api/auth/login (username and email)', () => {
  it('logs in with bare username case-insensitively', async () => {
    seedStudent();
    for (const identifier of ['aysel_01', 'AYSEL_01', '  Aysel_01  ']) {
      const res = await POST(makeRequest({ identifier, password: 'correct horse battery' }));
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        ok: true,
        userId: 'u1',
        method: 'username_password',
      });
    }
  });

  it('logs in with a leading @ handle case-insensitively', async () => {
    seedStudent();
    for (const identifier of ['@aysel_01', '@AYSEL_01', '  @Aysel_01 ']) {
      const res = await POST(makeRequest({ identifier, password: 'correct horse battery' }));
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        ok: true,
        userId: 'u1',
        method: 'username_password',
      });
    }
    expect(resetCalls).toContainEqual({ key: 'auth:login', subject: '@aysel_01' });
  });

  it('logs in with email as well', async () => {
    seedStudent();
    const res = await POST(makeRequest({ identifier: ' Aysel@ADA.edu.az ', password: 'correct horse battery' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      userId: 'u1',
      method: 'email_password',
    });
  });

  it('allows admin login with username and returns uniform 401 for unknown username or wrong password', async () => {
    seedStudent('u1', 'Aysel_01', 'aysel@ada.edu.az', UserRole.STUDENT);
    seedStudent('admin1', 'admin', 'admin@ada.edu.az', UserRole.ADMIN);

    const adminOk = await POST(makeRequest({ identifier: 'admin', password: 'correct horse battery' }));
    expect(adminOk.status).toBe(200);
    await expect(adminOk.json()).resolves.toMatchObject({
      ok: true,
      userId: 'admin1',
      method: 'username_password',
    });

    const unknown = await POST(makeRequest({ identifier: '@nobody', password: 'correct horse battery' }));
    const wrongPass = await POST(makeRequest({ identifier: '@aysel_01', password: 'wrong password!' }));

    for (const res of [unknown, wrongPass]) {
      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: 'auth.errors.invalidCredentials' });
    }
    expect(burnTimeCalls).toBe(1);
    expect(rateLimitCalls.filter((c) => c.key === 'auth:login')).toHaveLength(2);
  });
});
