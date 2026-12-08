'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';

export type LightboxImage = {
  id: string;
  url: string;
  alt?: string | null;
};

/**
 * Full-screen in-app lightbox modal for viewing post images without opening a
 * new browser tab. Supports Escape, backdrop click, and prev/next navigation.
 */
export function ImageLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: LightboxImage[];
  index: number | null;
  onIndexChange: (next: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const isOpen = index !== null && images[index] !== undefined;

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && index! > 0) {
        event.preventDefault();
        onIndexChange(index! - 1);
      } else if (event.key === 'ArrowRight' && index! < images.length - 1) {
        event.preventDefault();
        onIndexChange(index! + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, index, images.length, onClose, onIndexChange]);

  if (!isOpen || typeof document === 'undefined') return null;

  const current = images[index!];
  const hasPrev = index! > 0;
  const hasNext = index! < images.length - 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.alt || t('feed.lightboxLabel')}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label={t('common.close')}
        className="absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {hasPrev && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIndexChange(index! - 1);
          }}
          aria-label={t('common.previous')}
          className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 sm:left-5"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      {hasNext && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIndexChange(index! + 1);
          }}
          aria-label={t('common.next')}
          className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 sm:right-5"
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      <div
        className="relative flex max-h-[90dvh] max-w-[94vw] items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.alt ?? ''}
          className="max-h-[90dvh] max-w-[94vw] rounded-xl object-contain shadow-2xl"
        />
      </div>
    </div>,
    document.body,
  );
}
