'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useElasticPinchZoom } from './useElasticPinchZoom';

export type LightboxImage = {
  id: string;
  url: string;
  alt?: string | null;
};

/**
 * Full-screen in-app lightbox modal for viewing post images without opening a
 * new browser tab. Supports Escape, backdrop click, prev/next navigation,
 * and Instagram-style elastic pinch-to-zoom that springs back on release.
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
  const current = isOpen ? images[index!] : undefined;
  const { stageRef, isPinching, isZoomed, wasRecentlyPinching, style: zoomStyle } =
    useElasticPinchZoom({
      enabled: isOpen,
      resetKey: current?.id ?? index,
    });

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

  if (!isOpen || !current || typeof document === 'undefined') return null;

  const hasPrev = index! > 0;
  const hasNext = index! < images.length - 1;
  const chromeVisibility = isPinching ? 'opacity-0 pointer-events-none' : 'opacity-100';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.alt || t('feed.lightboxLabel')}
      className="fixed inset-0 z-[100] flex touch-none items-center justify-center bg-black/90 p-3 backdrop-blur-sm sm:p-6"
      onClick={() => {
        if (!wasRecentlyPinching()) onClose();
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label={t('common.close')}
        className={`absolute right-6 top-[max(1.75rem,calc(env(safe-area-inset-top,0px)+1rem))] z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 transition hover:bg-black/75 sm:right-8 sm:top-8 ${chromeVisibility}`}
      >
        <X className="h-6 w-6" aria-hidden="true" />
      </button>

      {hasPrev && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIndexChange(index! - 1);
          }}
          aria-label={t('common.previous')}
          className={`absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 sm:left-5 ${chromeVisibility}`}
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
          className={`absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 sm:right-5 ${chromeVisibility}`}
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      <div
        ref={stageRef}
        style={zoomStyle}
        className={`relative flex max-h-[90dvh] max-w-[94vw] select-none items-center justify-center ${
          isZoomed ? 'z-30' : ''
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.alt ?? ''}
          draggable={false}
          className="max-h-[90dvh] max-w-[94vw] rounded-xl object-contain shadow-2xl"
        />
      </div>
    </div>,
    document.body,
  );
}
