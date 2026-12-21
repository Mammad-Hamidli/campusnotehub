'use client';

import { markSessionBiometricUnlocked } from './biometric-client';

const PIN_STORAGE_KEY = 'cnh_app_pin';
const PIN_ATTEMPTS_KEY = 'cnh_app_pin_attempts';
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;

export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 6;

type StoredPinRecord = {
  salt: string;
  hash: string;
  length: number;
};

type AttemptRecord = {
  count: number;
  lockedUntil?: number;
};

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

async function hashPin(salt: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64(new Uint8Array(digest));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function readStoredPin(): StoredPinRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
    if (
      typeof parsed.salt === 'string' &&
      parsed.salt.length > 0 &&
      typeof parsed.hash === 'string' &&
      parsed.hash.length > 0 &&
      typeof parsed.length === 'number' &&
      parsed.length >= MIN_PIN_LENGTH &&
      parsed.length <= MAX_PIN_LENGTH
    ) {
      return parsed as StoredPinRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export function isPinLockEnabled(): boolean {
  return readStoredPin() !== null;
}

export function getAppPinLength(): number | null {
  return readStoredPin()?.length ?? null;
}

function readAttempts(): AttemptRecord {
  if (typeof window === 'undefined') return { count: 0 };
  try {
    const raw = localStorage.getItem(PIN_ATTEMPTS_KEY);
    if (!raw) return { count: 0 };
    const parsed = JSON.parse(raw) as Partial<AttemptRecord>;
    return {
      count: typeof parsed.count === 'number' ? parsed.count : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : undefined,
    };
  } catch {
    return { count: 0 };
  }
}

export function getPinLockoutRemainingMs(): number {
  const { lockedUntil } = readAttempts();
  if (!lockedUntil) return 0;
  const remaining = lockedUntil - Date.now();
  return remaining > 0 ? remaining : 0;
}

export async function setAppPin(pin: string): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error('invalid_pin_format');
  }
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToBase64(saltBytes);
  const hash = await hashPin(salt, pin);
  const record: StoredPinRecord = { salt, hash, length: pin.length };
  localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(record));
  localStorage.removeItem(PIN_ATTEMPTS_KEY);
  markSessionBiometricUnlocked();
}

export async function verifyAppPin(pin: string): Promise<{ ok: boolean; remainingMs?: number }> {
  const stored = readStoredPin();
  if (!stored) return { ok: false };

  const remainingMs = getPinLockoutRemainingMs();
  if (remainingMs > 0) {
    return { ok: false, remainingMs };
  }

  const candidate = await hashPin(stored.salt, pin);
  if (constantTimeEqual(candidate, stored.hash)) {
    localStorage.removeItem(PIN_ATTEMPTS_KEY);
    markSessionBiometricUnlocked();
    return { ok: true };
  }

  const prev = readAttempts();
  const nextCount = prev.count + 1;
  if (nextCount >= MAX_ATTEMPTS) {
    const lockedUntil = Date.now() + LOCKOUT_MS;
    localStorage.setItem(PIN_ATTEMPTS_KEY, JSON.stringify({ count: 0, lockedUntil }));
    return { ok: false, remainingMs: LOCKOUT_MS };
  }

  localStorage.setItem(PIN_ATTEMPTS_KEY, JSON.stringify({ count: nextCount }));
  return { ok: false };
}

export function clearAppPin(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PIN_STORAGE_KEY);
    localStorage.removeItem(PIN_ATTEMPTS_KEY);
  } catch {}
}
