'use client';

import { useEffect, useState } from 'react';
import { Fingerprint, Loader2, ScanFace } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import {
  detectBiometricKind,
  disableBiometricCredential,
  isBiometricAvailable,
  isBiometricLockEnabled,
  registerBiometricCredential,
  type BiometricKind,
} from '@/lib/auth/biometric-client';

export function BiometricPanel() {
  const t = useT();
  const toast = useToast();
  const [supported, setSupported] = useState(false);
  const [kind, setKind] = useState<BiometricKind>('biometric');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setKind(detectBiometricKind());
    setEnabled(isBiometricLockEnabled());
    void isBiometricAvailable().then((ok) => {
      if (active) setSupported(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!supported) return null;

  const Icon = kind === 'faceid' ? ScanFace : Fingerprint;
  const titleKey =
    kind === 'faceid'
      ? 'auth.biometric.settingsFaceIdTitle'
      : kind === 'fingerprint'
        ? 'auth.biometric.settingsFingerprintTitle'
        : 'auth.biometric.settingsGenericTitle';
  const hintKey =
    kind === 'faceid'
      ? 'auth.biometric.settingsFaceIdHint'
      : kind === 'fingerprint'
        ? 'auth.biometric.settingsFingerprintHint'
        : 'auth.biometric.settingsGenericHint';

  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      if (enabled) {
        await disableBiometricCredential();
        setEnabled(false);
        toast.success(t('auth.biometric.disabled'));
      } else {
        await registerBiometricCredential();
        setEnabled(true);
        toast.success(t('auth.biometric.enabled'));
      }
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto mt-6 max-w-2xl px-4 sm:px-6">
      <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-fg">{t(titleKey)}</h2>
            <p className="mt-0.5 text-xs text-fg-muted">{t(hintKey)}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={busy}
          className={enabled ? 'btn-secondary px-4 py-2 text-xs' : 'btn-primary px-4 py-2 text-xs'}
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {t(enabled ? 'auth.biometric.disableBtn' : 'auth.biometric.enableBtn')}
        </button>
      </div>
    </section>
  );
}
