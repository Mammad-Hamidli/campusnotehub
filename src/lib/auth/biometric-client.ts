'use client';

import { isIosDevice } from '@/lib/push/client';

export type BiometricKind = 'faceid' | 'fingerprint' | 'biometric';

const STORAGE_KEY = 'cnh_biometric_cred';
const LOCK_KEY = 'cnh_biometric_lock';
const UNLOCKED_SESSION_KEY = 'cnh_biometric_unlocked';

export type StoredBiometricInfo = {
  credentialId: string;
  nickname?: string;
};

export function detectBiometricKind(): BiometricKind {
  if (typeof navigator === 'undefined') return 'biometric';
  if (isIosDevice()) return 'faceid';
  if (/Android/i.test(navigator.userAgent)) return 'fingerprint';
  return 'biometric';
}

export async function isBiometricAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function getStoredBiometric(): StoredBiometricInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredBiometricInfo;
    return parsed && typeof parsed.credentialId === 'string' && parsed.credentialId ? parsed : null;
  } catch {
    return null;
  }
}

export function setStoredBiometric(info: StoredBiometricInfo | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (info) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(info));
      localStorage.setItem(LOCK_KEY, '1');
      sessionStorage.setItem(UNLOCKED_SESSION_KEY, '1');
    } else {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LOCK_KEY);
    }
  } catch {}
}

export function isBiometricLockEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(LOCK_KEY) === '1' && Boolean(getStoredBiometric());
  } catch {
    return false;
  }
}

export function isSessionBiometricUnlocked(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return sessionStorage.getItem(UNLOCKED_SESSION_KEY) === '1';
  } catch {
    return true;
  }
}

export function markSessionBiometricUnlocked(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(UNLOCKED_SESSION_KEY, '1');
  } catch {}
}

function b64UrlToUint8Array(b64url: string): Uint8Array {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const b64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function bufferToB64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isUserCancellationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  const message = (err as { message?: unknown }).message;
  return name === 'NotAllowedError' || name === 'AbortError' || message === 'cancelled';
}

export async function registerBiometricCredential(nickname?: string): Promise<string> {
  const optRes = await fetch('/api/auth/biometric/register/options', { method: 'POST' });
  if (!optRes.ok) throw new Error('options_failed');
  const { options } = (await optRes.json()) as {
    options: {
      challenge: string;
      rp: PublicKeyCredentialRpEntity;
      user: { id: string; name: string; displayName: string };
      pubKeyCredParams: PublicKeyCredentialParameters[];
      authenticatorSelection: AuthenticatorSelectionCriteria;
      timeout: number;
      attestation: AttestationConveyancePreference;
      excludeCredentials?: { id: string; type: 'public-key' }[];
    };
  };

  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: b64UrlToUint8Array(options.challenge) as BufferSource,
    rp: options.rp,
    user: {
      id: b64UrlToUint8Array(options.user.id) as BufferSource,
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams,
    authenticatorSelection: options.authenticatorSelection,
    timeout: options.timeout,
    attestation: options.attestation,
    excludeCredentials: (options.excludeCredentials ?? []).map((c) => ({
      id: b64UrlToUint8Array(c.id) as BufferSource,
      type: c.type,
    })),
  };

  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    if (isUserCancellationError(err)) throw new Error('cancelled');
    throw err;
  }
  if (!cred) throw new Error('cancelled');
  const response = cred.response as AuthenticatorAttestationResponse;

  const verifyRes = await fetch('/api/auth/biometric/register/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientDataJSON: bufferToB64Url(response.clientDataJSON),
      attestationObject: bufferToB64Url(response.attestationObject),
    }),
  });
  if (!verifyRes.ok) throw new Error('verify_failed');
  const data = (await verifyRes.json()) as { credentialId: string };
  setStoredBiometric({ credentialId: data.credentialId, nickname });
  return data.credentialId;
}

export async function disableBiometricCredential(): Promise<void> {
  await fetch('/api/auth/biometric', { method: 'DELETE' }).catch(() => {});
  setStoredBiometric(null);
}

export async function authenticateWithBiometric(deviceFingerprint?: string): Promise<{
  ok: boolean;
  nextHref?: string;
  error?: string;
}> {
  const stored = getStoredBiometric();
  const optRes = await fetch('/api/auth/biometric/login/options', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      credentialIds: stored?.credentialId ? [stored.credentialId] : [],
    }),
  });
  if (!optRes.ok) return { ok: false, error: 'errors.generic' };

  const { options } = (await optRes.json()) as {
    options: {
      challenge: string;
      rpId: string;
      userVerification: UserVerificationRequirement;
      timeout: number;
      allowCredentials?: { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }[];
    };
  };

  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: b64UrlToUint8Array(options.challenge) as BufferSource,
    rpId: options.rpId,
    userVerification: options.userVerification,
    timeout: options.timeout,
    ...(options.allowCredentials
      ? {
          allowCredentials: options.allowCredentials.map((c) => ({
            id: b64UrlToUint8Array(c.id) as BufferSource,
            type: c.type,
            transports: c.transports,
          })),
        }
      : {}),
  };

  let assertion: PublicKeyCredential | null;
  try {
    assertion = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    if (isUserCancellationError(err)) return { ok: false, error: 'cancelled' };
    throw err;
  }
  if (!assertion) return { ok: false, error: 'cancelled' };
  const response = assertion.response as AuthenticatorAssertionResponse;
  const rawCredentialId = bufferToB64Url(assertion.rawId);

  const verifyRes = await fetch('/api/auth/biometric/login/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      credentialId: rawCredentialId,
      clientDataJSON: bufferToB64Url(response.clientDataJSON),
      authenticatorData: bufferToB64Url(response.authenticatorData),
      signature: bufferToB64Url(response.signature),
      deviceFingerprint,
    }),
  });
  const body = (await verifyRes.json().catch(() => ({}))) as {
    error?: string;
    nickname?: string;
    next?: { href?: string };
  };
  if (!verifyRes.ok) {
    if (verifyRes.status === 401 && body.error === 'errors.notFound') {
      setStoredBiometric(null);
    }
    return { ok: false, error: body.error ?? 'auth.errors.invalidCredentials' };
  }
  setStoredBiometric({
    credentialId: rawCredentialId,
    nickname: typeof body.nickname === 'string' ? body.nickname : (stored?.nickname ?? ''),
  });
  markSessionBiometricUnlocked();
  return { ok: true, nextHref: body.next?.href ?? '/dashboard' };
}
