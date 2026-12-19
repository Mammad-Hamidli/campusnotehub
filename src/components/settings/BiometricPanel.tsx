'use client';

import { useEffect, useState } from 'react';
import { Fingerprint, Loader2, ScanFace, ShieldCheck } from 'lucide-react';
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

export function BiometricPanel({ embedded = false }: { embedded?: boolean }) {
  const t = useT();
  const toast = useToast();
  const [checking, setChecking] = useState(true);
  const [supported, setSupported] = useState(false);
  const [kind, setKind] = useState<BiometricKind>('biometric');
  const [enabled, setEnabled] = useState(false);
  const [serverCount, setServerCount] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setKind(detectBiometricKind());
    setEnabled(isBiometricLockEnabled());

    Promise.all([
      isBiometricAvailable().catch(() => false),
      fetch('/api/auth/biometric', { signal: controller.signal, cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([ok, status]) => {
        if (!active) return;
        setSupported(ok);
        if (status && typeof status.count === 'number') {
          setServerCount(status.count);
        } else if (status && status.enabled) {
          setServerCount(1);
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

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

  const isActive = enabled || serverCount > 0;

  async function enable() {
    if (busy) return;
    setBusy(true);
    try {
      await registerBiometricCredential();
      setEnabled(true);
      setServerCount((c) => Math.max(1, c + (enabled ? 0 : 1)));
      toast.success(t('auth.biometric.enabled'));
    } catch (err) {
      if (err instanceof Error && err.message === 'cancelled') {
        toast.info(t('auth.biometric.cancelled'));
      } else {
        toast.error(t('errors.generic'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      await disableBiometricCredential();
      setEnabled(false);
      setServerCount(0);
      toast.success(t('auth.biometric.disabled'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  const card = (
    <div className="card flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-fg">{t(titleKey)}</h2>
            {!checking && isActive && (
              <span className="badge border-verified/30 bg-verified-soft text-verified-fg">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                {t('auth.biometric.activeBadge')}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">
            {checking ? t(hintKey) : supported ? t(hintKey) : t('auth.biometric.unsupportedHint')}
          </p>
        </div>
      </div>

      {checking ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-fg-subtle" aria-hidden="true" />
      ) : supported ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!enabled && serverCount > 0 ? (
            <>
              <button
                type="button"
                onClick={() => void enable()}
                disabled={busy}
                className="btn-primary px-4 py-2 text-xs"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {t('auth.biometric.enableThisDevice')}
              </button>
              <button
                type="button"
                onClick={() => void disable()}
                disabled={busy}
                className="btn-secondary px-4 py-2 text-xs"
              >
                {t('auth.biometric.disableBtn')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void (enabled ? disable() : enable())}
              disabled={busy}
              className={enabled ? 'btn-secondary px-4 py-2 text-xs' : 'btn-primary px-4 py-2 text-xs'}
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {t(enabled ? 'auth.biometric.disableBtn' : 'auth.biometric.enableBtn')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );

  if (embedded) return card;

  return <section className="mx-auto mt-6 max-w-xl px-4">{card}</section>;
}
