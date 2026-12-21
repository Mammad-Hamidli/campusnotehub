'use client';

import { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Loader2, ScanFace, ShieldCheck } from 'lucide-react';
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
import {
  clearAppPin,
  isPinLockEnabled,
  isValidPinFormat,
  MAX_PIN_LENGTH,
  setAppPin,
  verifyAppPin,
} from '@/lib/auth/pin-lock';

type PinMode = 'idle' | 'setup' | 'change' | 'remove';

export function BiometricPanel({ embedded = false }: { embedded?: boolean }) {
  const t = useT();
  const toast = useToast();
  const [checking, setChecking] = useState(true);
  const [supported, setSupported] = useState(false);
  const [kind, setKind] = useState<BiometricKind>('biometric');
  const [enabled, setEnabled] = useState(false);
  const [serverCount, setServerCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const [pinEnabled, setPinEnabled] = useState(false);
  const [pinMode, setPinMode] = useState<PinMode>('idle');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setKind(detectBiometricKind());
    setEnabled(isBiometricLockEnabled());
    setPinEnabled(isPinLockEnabled());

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

  function resetPinForm(nextMode: PinMode = 'idle') {
    setPinMode(nextMode);
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError(null);
  }

  function digitsOnly(value: string): string {
    return value.replace(/\D/g, '').slice(0, MAX_PIN_LENGTH);
  }

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pinBusy) return;
    setPinError(null);
    setPinBusy(true);
    try {
      if (pinMode === 'change' || pinMode === 'remove') {
        const res = await verifyAppPin(currentPin);
        if (!res.ok) {
          if (res.remainingMs) {
            setPinError(t('auth.pin.lockedOut', { seconds: Math.ceil(res.remainingMs / 1000) }));
          } else {
            setPinError(t('auth.pin.wrongPin'));
          }
          return;
        }
      }

      if (pinMode === 'remove') {
        clearAppPin();
        setPinEnabled(false);
        resetPinForm('idle');
        toast.success(t('auth.pin.removed'));
        return;
      }

      if (!isValidPinFormat(newPin)) {
        setPinError(t('auth.pin.invalidFormat'));
        return;
      }
      if (newPin !== confirmPin) {
        setPinError(t('auth.pin.mismatch'));
        return;
      }

      await setAppPin(newPin);
      setPinEnabled(true);
      resetPinForm('idle');
      toast.success(t(pinMode === 'change' ? 'auth.pin.changed' : 'auth.pin.enabled'));
    } catch {
      setPinError(t('errors.generic'));
    } finally {
      setPinBusy(false);
    }
  }

  const biometricCard = (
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

  const pinCard = (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-fg">{t('auth.pin.settingsTitle')}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">{t('auth.pin.settingsHint')}</p>
          </div>
        </div>
        {pinMode === 'idle' && (
          <div className="flex flex-wrap gap-2">
            {pinEnabled ? (
              <>
                <button
                  type="button"
                  onClick={() => resetPinForm('change')}
                  className="btn-secondary px-4 py-2 text-xs"
                >
                  {t('auth.pin.changeBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => resetPinForm('remove')}
                  className="btn-secondary px-4 py-2 text-xs text-danger-fg"
                >
                  {t('auth.pin.removeBtn')}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => resetPinForm('setup')}
                className="btn-primary px-4 py-2 text-xs"
              >
                {t('auth.pin.setBtn')}
              </button>
            )}
          </div>
        )}
      </div>

      {pinMode !== 'idle' && (
        <form onSubmit={(e) => void handlePinSubmit(e)} className="mt-4 space-y-3 border-t border-edge pt-4">
          {(pinMode === 'change' || pinMode === 'remove') && (
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">
                {t('auth.pin.currentLabel')}
              </label>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]*"
                value={currentPin}
                onChange={(e) => setCurrentPin(digitsOnly(e.target.value))}
                placeholder="••••"
                className="input w-full max-w-xs tracking-widest"
                required
              />
            </div>
          )}

          {(pinMode === 'setup' || pinMode === 'change') && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">
                  {t('auth.pin.newLabel')}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]*"
                  value={newPin}
                  onChange={(e) => setNewPin(digitsOnly(e.target.value))}
                  placeholder="••••"
                  className="input w-full max-w-xs tracking-widest"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">
                  {t('auth.pin.confirmLabel')}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  pattern="[0-9]*"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(digitsOnly(e.target.value))}
                  placeholder="••••"
                  className="input w-full max-w-xs tracking-widest"
                  required
                />
              </div>
            </>
          )}

          {pinError && <p className="text-xs text-danger-fg">{pinError}</p>}

          <div className="flex flex-wrap gap-2 pt-1">
            <button type="submit" disabled={pinBusy} className="btn-primary px-4 py-2 text-xs">
              {pinBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {t(pinMode === 'remove' ? 'auth.pin.confirmRemoveBtn' : 'auth.pin.saveBtn')}
            </button>
            <button
              type="button"
              onClick={() => resetPinForm('idle')}
              disabled={pinBusy}
              className="btn-secondary px-4 py-2 text-xs"
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );

  const content = (
    <div className="space-y-4">
      {biometricCard}
      {pinCard}
    </div>
  );

  if (embedded) return content;

  return <section className="mx-auto mt-6 max-w-xl px-4">{content}</section>;
}
