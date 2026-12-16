'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Heart, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { useElasticPinchZoom } from '@/components/ui/useElasticPinchZoom';

/**
 * Instagram-style full-screen lightbox for a user's profile picture.
 * Supports Esc / backdrop click to close, heart button + double-tap-to-like,
 * and shows the like count to the profile owner.
 */
export function AvatarLightbox({
  open,
  onClose,
  nickname,
  avatarUrl,
  isSelf,
  signedIn,
  viewOnly,
  initialLiked = false,
  likesCount = null,
  onLikedChange,
}: {
  open: boolean;
  onClose: () => void;
  nickname: string;
  avatarUrl: string | null;
  isSelf: boolean;
  signedIn: boolean;
  viewOnly?: boolean;
  initialLiked?: boolean;
  likesCount?: number | null;
  onLikedChange?: (liked: boolean) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [liked, setLiked] = useState(initialLiked);
  const [busy, setBusy] = useState(false);
  const [burst, setBurst] = useState(false);
  const lastTapRef = useRef(0);
  const { stageRef, isPinching, isZoomed, wasRecentlyPinching, style: zoomStyle } =
    useElasticPinchZoom({
      enabled: Boolean(open && avatarUrl),
      resetKey: avatarUrl,
    });

  useEffect(() => {
    setLiked(initialLiked);
  }, [initialLiked, avatarUrl]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || !avatarUrl || typeof document === 'undefined') return null;

  const canLike = !isSelf && signedIn && !viewOnly;

  async function setLikeState(next: boolean) {
    if (!canLike || busy) return;
    const prev = liked;
    if (next === prev) return;
    setBusy(true);
    setLiked(next);
    onLikedChange?.(next);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(nickname)}/avatar-like`, {
        method: next ? 'POST' : 'DELETE',
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'errors.generic');
      }
    } catch (err) {
      setLiked(prev);
      onLikedChange?.(prev);
      toast.error(t(err instanceof Error ? err.message : 'errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  function triggerHeartBurst() {
    setBurst(true);
    window.setTimeout(() => setBurst(false), 650);
  }

  function handleDoubleTap() {
    if (!canLike || isPinching || wasRecentlyPinching()) return;
    triggerHeartBurst();
    if (!liked) void setLikeState(true);
  }

  function handlePointerUp() {
    if (isPinching || wasRecentlyPinching()) {
      lastTapRef.current = 0;
      return;
    }
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      handleDoubleTap();
    } else {
      lastTapRef.current = now;
    }
  }

  const chromeVisibility = isPinching ? 'opacity-0 pointer-events-none' : 'opacity-100';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`@${nickname}`}
      className="fixed inset-0 z-[105] flex touch-none flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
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

      <div
        className="relative flex flex-col items-center gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          ref={stageRef}
          style={zoomStyle}
          onDoubleClick={handleDoubleTap}
          onPointerUp={handlePointerUp}
          className={`relative select-none overflow-hidden rounded-full shadow-2xl ring-2 ring-white/15 ${
            isZoomed ? 'z-30' : ''
          }`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={avatarUrl}
            alt={`@${nickname}`}
            draggable={false}
            className="h-72 w-72 object-cover sm:h-96 sm:w-96"
          />
          {burst && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Heart
                className="h-20 w-20 animate-ping fill-rose-500 text-rose-500 drop-shadow-lg"
                aria-hidden="true"
              />
            </div>
          )}
        </div>

        <div className={`flex items-center gap-3 text-white transition-opacity ${chromeVisibility}`}>
          <span className="text-sm font-medium text-white/85">@{nickname}</span>

          {canLike && (
            <button
              type="button"
              onClick={() => void setLikeState(!liked)}
              disabled={busy}
              aria-pressed={liked}
              aria-label={t(liked ? 'profile.avatar.unlike' : 'profile.avatar.like')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                liked
                  ? 'bg-rose-500/20 text-rose-400 ring-1 ring-rose-400/40'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-rose-500 text-rose-500' : ''}`} aria-hidden="true" />
              {t(liked ? 'profile.avatar.liked' : 'profile.avatar.like')}
            </button>
          )}

          {isSelf && typeof likesCount === 'number' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
              <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" aria-hidden="true" />
              {t('profile.avatar.likesCount', { count: likesCount })}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
