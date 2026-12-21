import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAppPin,
  getAppPinLength,
  getPinLockoutRemainingMs,
  isPinLockEnabled,
  isValidPinFormat,
  setAppPin,
  verifyAppPin,
} from './pin-lock';

function makeStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

describe('pin-lock', () => {
  beforeEach(() => {
    const localStorage = makeStorage();
    const sessionStorage = makeStorage();
    vi.stubGlobal('window', { localStorage, sessionStorage });
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('sessionStorage', sessionStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates 4-6 digit numeric PINs only', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12ab')).toBe(false);
  });

  it('sets, verifies, and clears a PIN with salted hashing', async () => {
    expect(isPinLockEnabled()).toBe(false);
    expect(getAppPinLength()).toBeNull();

    await setAppPin('2580');
    expect(isPinLockEnabled()).toBe(true);
    expect(getAppPinLength()).toBe(4);
    expect(sessionStorage.getItem('cnh_biometric_unlocked')).toBe('1');

    // Stored value must not contain the plaintext PIN
    const raw = localStorage.getItem('cnh_app_pin') ?? '';
    expect(raw).not.toContain('2580');

    expect(await verifyAppPin('0000')).toEqual({ ok: false });
    expect(await verifyAppPin('2580')).toEqual({ ok: true });

    clearAppPin();
    expect(isPinLockEnabled()).toBe(false);
  });

  it('locks out after 5 consecutive wrong attempts', async () => {
    await setAppPin('135790');

    for (let i = 0; i < 4; i++) {
      const res = await verifyAppPin('000000');
      expect(res.ok).toBe(false);
      expect(res.remainingMs).toBeUndefined();
    }

    const fifth = await verifyAppPin('000000');
    expect(fifth.ok).toBe(false);
    expect(fifth.remainingMs).toBeGreaterThan(0);
    expect(getPinLockoutRemainingMs()).toBeGreaterThan(0);

    // Even the correct PIN is rejected while locked out
    const duringLockout = await verifyAppPin('135790');
    expect(duringLockout.ok).toBe(false);
    expect(duringLockout.remainingMs).toBeGreaterThan(0);
  });
});
