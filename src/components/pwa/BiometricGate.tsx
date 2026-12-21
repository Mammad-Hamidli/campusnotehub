'use client';

import { useCallback, useEffect, useState } from 'react';
import { Delete, Fingerprint, KeyRound, Loader2, ScanFace } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import {
  authenticateWithBiometric,
  detectBiometricKind,
  isBiometricLockEnabled,
  isSessionBiometricUnlocked,
  markSessionBiometricUnlocked,
  setStoredBiometric,
  type BiometricKind,
} from '@/lib/auth/biometric-client';
import {
  clearAppPin,
  getAppPinLength,
  getPinLockoutRemainingMs,
  isPinLockEnabled,
  MAX_PIN_LENGTH,
  verifyAppPin,
} from '@/lib/auth/pin-lock';

type UnlockMethod = 'biometric' | 'pin';

/**
 * Prompts for Fingerprint (Android), Face ID (iOS), and/or App PIN on cold
 * app launch when the user has enabled lock on this device.
 */
export function BiometricGate({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<BiometricKind>('biometric');
  const [bioAvailable, setBioAvailable] = useState(false);
  const [pinAvailable, setPinAvailable] = useState(false);
  const [method, setMethod] = useState<UnlockMethod>('biometric');

  const [pinValue, setPinValue] = useState('');
  const [pinLength, setPinLength] = useState(4);
  const [pinError, setPinError] = useState<string | null>(null);
  const [lockoutSec, setLockoutSec] = useState(0);

  const unlockBiometric = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      const res = await authenticateWithBiometric();
      if (res.ok) {
        markSessionBiometricUnlocked();
        setLocked(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    if (isSessionBiometricUnlocked()) return;
    const hasBio = isBiometricLockEnabled();
    const hasPin = isPinLockEnabled();
    if (!hasBio && !hasPin) return;

    setBioAvailable(hasBio);
    setPinAvailable(hasPin);
    setPinLength(getAppPinLength() ?? 4);
    const remaining = getPinLockoutRemainingMs();
    if (remaining > 0) setLockoutSec(Math.ceil(remaining / 1000));

    setKind(detectBiometricKind());
    setLocked(true);

    if (hasBio) {
      setMethod('biometric');
      void unlockBiometric();
    } else {
      setMethod('pin');
    }
  }, [signedIn, unlockBiometric]);

  useEffect(() => {
    if (lockoutSec <= 0) return;
    const timer = window.setInterval(() => {
      const remaining = getPinLockoutRemainingMs();
      setLockoutSec(remaining > 0 ? Math.ceil(remaining / 1000) : 0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSec]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (busy || lockoutSec > 0) return;
      setBusy(true);
      setPinError(null);
      try {
        const res = await verifyAppPin(candidate);
        if (res.ok) {
          setPinValue('');
          setLocked(false);
          return;
        }
        setPinValue('');
        if (res.remainingMs) {
          setLockoutSec(Math.ceil(res.remainingMs / 1000));
        } else {
          setPinError(t('auth.pin.wrongPin'));
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, lockoutSec, t],
  );

  const pushDigit = useCallback(
    (digit: string) => {
      if (busy || lockoutSec > 0) return;
      setPinError(null);
      setPinValue((prev) => {
        if (prev.length >= MAX_PIN_LENGTH) return prev;
        const next = prev + digit;
        if (next.length === pinLength) {
          void submitPin(next);
        }
        return next;
      });
    },
    [busy, lockoutSec, pinLength, submitPin],
  );

  const popDigit = useCallback(() => {
    if (busy) return;
    setPinValue((prev) => prev.slice(0, -1));
  }, [busy]);

  useEffect(() => {
    if (!locked || method !== 'pin') return;
    function onKeyDown(e: KeyboardEvent) {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        popDigit();
      } else if (e.key === 'Enter' && pinValue.length >= 4) {
        e.preventDefault();
        void submitPin(pinValue);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [locked, method, pinValue, popDigit, pushDigit, submitPin]);

  function handleForgotSignOut() {
    clearAppPin();
    setStoredBiometric(null);
    window.location.assign('/logout');
  }

  if (!locked) return null;

  const BioIcon = kind === 'faceid' ? ScanFace : Fingerprint;
  const labelKey =
    kind === 'faceid'
      ? 'auth.biometric.unlockFaceId'
      : kind === 'fingerprint'
        ? 'auth.biometric.unlockFingerprint'
        : 'auth.biometric.unlockGeneric';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('auth.biometric.lockTitle')}
      className="fixed inset-0 z-[190] flex flex-col items-center justify-center bg-canvas px-6 text-center"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        {method === 'pin' ? (
          <KeyRound className="h-9 w-9" aria-hidden="true" />
        ) : (
          <BioIcon className="h-9 w-9" aria-hidden="true" />
        )}
      </div>

      <h2 className="mt-4 text-lg font-bold text-fg">{t('auth.biometric.lockTitle')}</h2>

      {method === 'biometric' ? (
        <>
          <p className="mt-1 max-w-xs text-sm text-fg-muted">{t(labelKey)}</p>

          {failed && (
            <p className="mt-3 text-xs text-danger-fg">{t('auth.biometric.tryAgainHint')}</p>
          )}

          <button
            type="button"
            onClick={() => void unlockBiometric()}
            disabled={busy}
            className="btn-primary mt-6 inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <BioIcon className="h-4 w-4" aria-hidden="true" />
            )}
            {t(labelKey)}
          </button>

          {pinAvailable && (
            <button
              type="button"
              onClick={() => {
                setPinError(null);
                setPinValue('');
                setMethod('pin');
              }}
              className="btn-secondary mt-3 inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              {t('auth.pin.usePinBtn')}
            </button>
          )}
        </>
      ) : (
        <>
          <p className="mt-1 max-w-xs text-sm text-fg-muted">{t('auth.pin.enterPrompt')}</p>

          <div className="mt-5 flex items-center justify-center gap-3" aria-hidden="true">
            {Array.from({ length: pinLength }).map((_, i) => (
              <span
                key={i}
                className={`h-3.5 w-3.5 rounded-full border transition-colors ${
                  i < pinValue.length
                    ? 'border-accent bg-accent'
                    : 'border-edge bg-surface-muted'
                }`}
              />
            ))}
          </div>

          {lockoutSec > 0 ? (
            <p className="mt-3 text-xs text-danger-fg">
              {t('auth.pin.lockedOut', { seconds: lockoutSec })}
            </p>
          ) : (
            pinError && <p className="mt-3 text-xs text-danger-fg">{pinError}</p>
          )}

          <div className="mt-5 grid grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => pushDigit(digit)}
                disabled={busy || lockoutSec > 0}
                className="flex h-14 w-14 items-center justify-center rounded-2xl border border-edge bg-surface text-lg font-semibold text-fg transition-colors hover:bg-surface-muted active:scale-95 disabled:opacity-50"
              >
                {digit}
              </button>
            ))}
            <div className="flex h-14 w-14 items-center justify-center">
              {bioAvailable && (
                <button
                  type="button"
                  onClick={() => {
                    setMethod('biometric');
                    void unlockBiometric();
                  }}
                  aria-label={t(labelKey)}
                  className="flex h-14 w-14 items-center justify-center rounded-2xl text-accent transition-colors hover:bg-surface-muted"
                >
                  <BioIcon className="h-6 w-6" aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => pushDigit('0')}
              disabled={busy || lockoutSec > 0}
              className="flex h-14 w-14 items-center justify-center rounded-2xl border border-edge bg-surface text-lg font-semibold text-fg transition-colors hover:bg-surface-muted active:scale-95 disabled:opacity-50"
            >
              0
            </button>
            <button
              type="button"
              onClick={popDigit}
              disabled={busy || pinValue.length === 0}
              aria-label={t('auth.pin.backspace')}
              className="flex h-14 w-14 items-center justify-center rounded-2xl text-fg-muted transition-colors hover:bg-surface-muted disabled:opacity-40"
            >
              <Delete className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleForgotSignOut}
            className="mt-5 text-xs text-fg-muted underline-offset-4 hover:text-fg hover:underline"
          >
            {t('auth.pin.forgotSignOut')}
          </button>
        </>
      )}
    </div>
  );
}
