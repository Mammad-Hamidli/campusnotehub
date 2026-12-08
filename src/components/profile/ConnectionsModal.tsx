'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { ConnectionsList } from './ConnectionsList';

/**
 * Centered modal popup for Followers / Following lists on Desktop.
 */
export function ConnectionsModal({
  nickname,
  type,
  onClose,
  onSelectUser,
}: {
  nickname: string;
  type: 'followers' | 'following' | null;
  onClose: () => void;
  onSelectUser?: (targetNickname: string) => void;
}) {
  const t = useT();
  const isOpen = type !== null;

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const title = t(type === 'followers' ? 'profile.stats.followers' : 'profile.stats.following');

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82dvh] w-full max-w-md flex-col rounded-2xl bg-canvas shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-edge px-5 py-3.5">
          <h2 className="text-base font-semibold text-fg">
            @{nickname} · {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-full p-1.5 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <ConnectionsList
            nickname={nickname}
            type={type}
            onSelectUser={
              onSelectUser
                ? (target) => {
                    onClose();
                    onSelectUser(target);
                  }
                : undefined
            }
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
