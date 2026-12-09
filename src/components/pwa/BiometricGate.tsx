'use client';

import { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Loader2, ScanFace } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import {
  authenticateWithBiometric,
  detectBiometricKind,
  isBiometricLockEnabled,
  isSessionBiometricUnlocked,
  markSessionBiometricUnlocked,
  type BiometricKind,
} from '@/lib/auth/biometric-client';

/**
 * Prompts for Fingerprint (Android) or Face ID (iOS) on cold app launch when
 * the user has enabled biometric lock on this device.
 */
export function BiometricGate({ signedIn }: { signedIn: boolean }) {
  const t = useT();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<BiometricKind>('biometric');

  const unlock = useCallback(async () => {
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
    if (!isBiometricLockEnabled() || isSessionBiometricUnlocked()) return;
    setKind(detectBiometricKind());
    setLocked(true);
    void unlock();
  }, [signedIn, unlock]);

  if (!locked) return null;

  const Icon = kind === 'faceid' ? ScanFace : Fingerprint;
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
      aria-label={t(labelKey)}
      className="fixed inset-0 z-[190] flex flex-col items-center justify-center bg-canvas px-6 text-center"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Icon className="h-9 w-9" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-bold text-fg">{t('auth.biometric.lockTitle')}</h2>
      <p className="mt-1 max-w-xs text-sm text-fg-muted">{t(labelKey)}</p>

      {failed && (
        <p className="mt-3 text-xs text-danger-fg">{t('auth.biometric.tryAgainHint')}</p>
      )}

      <button
        type="button"
        onClick={() => void unlock()}
        disabled={busy}
        className="btn-primary mt-6 inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Icon className="h-4 w-4" aria-hidden="true" />
        )}
        {t(labelKey)}
      </button>
    </div>
  );
}
