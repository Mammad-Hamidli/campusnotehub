'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';

export type UnfollowConfirmTarget = {
  nickname: string;
  mode: 'unfollow' | 'cancelRequest';
};

/**
 * Accessible confirmation dialog before unfollowing or cancelling a pending
 * follow request.
 */
export function UnfollowConfirm({
  target,
  onConfirm,
  onCancel,
}: {
  target: UnfollowConfirmTarget | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!target) return;
    cancelBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onCancel]);

  if (!target || typeof document === 'undefined') return null;

  const titleKey =
    target.mode === 'cancelRequest' ? 'publicProfile.confirmCancelRequestTitle' : 'publicProfile.confirmUnfollowTitle';
  const bodyKey =
    target.mode === 'cancelRequest' ? 'publicProfile.confirmCancelRequestBody' : 'publicProfile.confirmUnfollowBody';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unfollow-confirm-title"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-edge bg-surface p-5 shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <h2 id="unfollow-confirm-title" className="text-base font-semibold text-fg">
            {t(titleKey)}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t('common.close')}
            className="rounded-full p-1 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-sm text-fg-muted">{t(bodyKey, { nickname: target.nickname })}</p>

        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelBtnRef} type="button" onClick={onCancel} className="btn-secondary">
            {t('common.no')}
          </button>
          <button type="button" onClick={onConfirm} className="btn-danger">
            {t('common.yes')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Hook that manages an <UnfollowConfirm> dialog and executes `action` only
 * after the user clicks Yes.
 */
export function useConfirmUnfollow() {
  const [pending, setPending] = useState<{
    target: UnfollowConfirmTarget;
    action: () => void | Promise<void>;
  } | null>(null);

  const requestConfirm = useCallback(
    (target: UnfollowConfirmTarget, action: () => void | Promise<void>) => {
      setPending({ target, action });
    },
    [],
  );

  const handleCancel = useCallback(() => setPending(null), []);

  const handleConfirm = useCallback(() => {
    if (!pending) return;
    const { action } = pending;
    setPending(null);
    void action();
  }, [pending]);

  const confirmDialog = (
    <UnfollowConfirm
      target={pending?.target ?? null}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  );

  return { requestConfirm, confirmDialog };
}
