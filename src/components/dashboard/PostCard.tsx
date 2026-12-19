'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bookmark, Flag, Heart, Link2, MessageCircle, MoreHorizontal, Trash2 } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { formatDate } from '@/lib/i18n/dates';
import { clampFeedAspect } from '@/lib/media/constants';
import { Menu, MenuItem } from '@/components/ui/Menu';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { ImageLightbox } from '@/components/ui/ImageLightbox';
import { FollowingBadge } from '@/components/social/Following';
import { VerifiedBadge } from './VerificationBanner';
import { CommentThread } from './CommentThread';
import { PostTranslation } from './PostTranslation';
import { PostLikesModal } from './PostLikesModal';
import { splitHashtags } from '@/lib/feed/hashtags';
import { renderTextWithMentions } from './MentionAutocomplete';
import { haptic } from '@/lib/ui/haptics';
import { invalidateClientCache, invalidateClientCachePrefix } from '@/lib/cache/client-swr';

export type Post = {
  id: string;
  /** The author's user id. Decides which actions the "..." menu offers. */
  authorId: string;
  author: {
    /**
     * PUBLIC HANDLE, not the legal name.
     *
     * The feed, note listings and mentor reviews all render this. The name on
     * someone's ID document exists in the database for verification and is
     * gated behind their `showRealName` privacy setting - it never reaches a
     * shared surface like this one.
     */
    nickname: string;
    initials: string;
    /** Profile picture, or null for the initials fallback. */
    avatarUrl: string | null;
    university: string;
    headline: string;
    verified: boolean;
    exchangeCountry?: string | null;
  };
  body: string;
  tags: string[];
  /** Already resolved to a servable URL by the feed mapper. */
  media: { id: string; url: string; thumbUrl?: string; width: number | null; height: number | null; alt: string | null }[];
  /** ISO instant; rendered as the exact date and time on the card. */
  createdAt: string;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  likedByViewer: boolean;
  savedByViewer: boolean;
};

export function PostCard({
  post,
  viewerId = null,
  readOnly = false,
  guestMode = false,
  onGuestInteract,
  onOpenProfile,
  defaultShowComments = false,
  focusCommentId = null,
  priority = false,
  onDeleted,
  onSavedChange,
}: {
  post: Post;
  viewerId?: string | null;
  /** View-only viewer (unfinished quick-login profile): no like, no comment box. */
  readOnly?: boolean;
  /** Unauthenticated shared-post preview: intercepts every interactive action. */
  guestMode?: boolean;
  onGuestInteract?: () => void;
  /** Optional handler to open user profile modal on desktop. */
  onOpenProfile?: (nickname: string) => void;
  /** Opens with the thread expanded - the single-post view a notification links to. */
  defaultShowComments?: boolean;
  /** Deep-link target comment/reply id to expand, scroll to and highlight. */
  focusCommentId?: string | null;
  /** Prioritizes above-the-fold feed image loading for instant first paint. */
  priority?: boolean;
  onDeleted?: (postId: string) => void;
  onSavedChange?: (postId: string, saved: boolean) => void;
}) {
  const { locale, t } = useLocale();
  const toast = useToast();
  const confirm = useConfirm();
  const [liked, setLiked] = useState(post.likedByViewer);
  const [saved, setSaved] = useState(post.savedByViewer);
  const [saving, setSaving] = useState(false);
  const [likeCount, setLikeCount] = useState(post.likeCount);
  const [commentCount, setCommentCount] = useState(post.commentCount);
  const [showComments, setShowComments] = useState(Boolean(defaultShowComments || focusCommentId));
  const [likesModalOpen, setLikesModalOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  /** Set only when the clipboard refused the link, so it can be copied by hand. */
  const [manualLink, setManualLink] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [heartBurst, setHeartBurst] = useState<{ id: number; x: number; y: number } | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const tapMovedRef = useRef(false);
  const lightboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const likingRef = useRef(false);
  const sharingRef = useRef(false);

  useEffect(() => {
    if (focusCommentId) setShowComments(true);
  }, [focusCommentId]);

  useEffect(() => {
    return () => {
      if (lightboxTimerRef.current) clearTimeout(lightboxTimerRef.current);
      if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    };
  }, []);

  const isOwn = Boolean(viewerId) && post.authorId === viewerId;
  const profileHref = `/u/${encodeURIComponent(post.author.nickname)}`;

  function interceptGuest(event?: { preventDefault?: () => void; stopPropagation?: () => void }): boolean {
    if (!guestMode) return false;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    onGuestInteract?.();
    return true;
  }

  async function toggleSaved() {
    if (saving) return;
    const next = !saved;
    if (next) haptic('light');
    setSaved(next);
    setSaving(true);
    try {
      const response = await fetch(`/api/feed/${encodeURIComponent(post.id)}/save`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ saved: next }),
      });
      if (!response.ok) throw new Error('save failed');
      const result: { postId?: string; saved?: boolean } = await response.json();
      if (result.postId !== post.id || result.saved !== next) throw new Error('save response mismatch');
      setSaved(result.saved);
      if (viewerId) invalidateClientCache('feed:saved', `user:${viewerId}`);
      onSavedChange?.(post.id, result.saved);
    } catch {
      setSaved(!next);
      toast.error(t('feed.menu.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Likes.
   *
   *   POST   /api/feed/:postId/like
   *   DELETE /api/feed/:postId/like
   *
   * Both are idempotent: the like table uses a composite (postId, userId)
   * primary key, so a double-tap or a retried request cannot double-count.
   *
   * The optimistic update flips state before the request and rolls back on
   * failure. Waiting for the round trip makes the button feel broken on campus
   * wifi, and a like is cheap enough to be wrong for 300ms.
   */
  async function likeOnly() {
    if (liked || likingRef.current) return;
    likingRef.current = true;
    setLiked(true);
    setLikeCount((c) => c + 1);

    try {
      const response = await fetch(`/api/feed/${post.id}/like`, {
        method: 'POST',
      });
      if (!response.ok) {
        setLiked(false);
        setLikeCount((c) => Math.max(0, c - 1));
        toast.error(t('feed.menu.likeFailed'));
        return;
      }
      const payload = await response.json().catch(() => null);
      if (payload && typeof payload.likeCount === 'number') {
        setLikeCount(payload.likeCount);
        setLiked(Boolean(payload.liked));
      }
      if (viewerId) invalidateClientCachePrefix('profile:activity:likes:', `user:${viewerId}`);
    } catch {
      setLiked(false);
      setLikeCount((c) => Math.max(0, c - 1));
      toast.error(t('feed.menu.likeFailed'));
    } finally {
      likingRef.current = false;
    }
  }

  function triggerDoubleTapLike(clientX?: number, clientY?: number) {
    if (interceptGuest()) return;
    if (readOnly) return;

    if (lightboxTimerRef.current) {
      clearTimeout(lightboxTimerRef.current);
      lightboxTimerRef.current = null;
    }

    const rect = contentRef.current?.getBoundingClientRect();
    let x = rect ? rect.width / 2 : 120;
    let y = rect ? rect.height / 2 : 120;
    if (rect && typeof clientX === 'number' && typeof clientY === 'number') {
      x = Math.max(40, Math.min(rect.width - 40, clientX - rect.left));
      y = Math.max(40, Math.min(rect.height - 40, clientY - rect.top));
    }

    setHeartBurst({ id: Date.now(), x, y });
    if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    burstTimerRef.current = setTimeout(() => setHeartBurst(null), 780);
    haptic('medium');

    void likeOnly();
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(
      target.closest('a, button:not([data-media-tap]), input, textarea, select, [role="button"], [role="menuitem"], [data-no-double-tap]'),
    );
  }

  async function toggleLike() {
    const next = !liked;
    if (next) haptic('light');
    setLiked(next);
    setLikeCount((c) => c + (next ? 1 : -1));

    try {
      const response = await fetch(`/api/feed/${post.id}/like`, {
        method: next ? 'POST' : 'DELETE',
      });
      if (!response.ok) {
        setLiked(!next);
        setLikeCount((c) => c + (next ? -1 : 1));
        toast.error(t('feed.menu.likeFailed'));
        return;
      }
      // Trust the server's total over the local guess: two tabs, or a like
      // that arrived while this one was in flight, would otherwise drift.
      const payload = await response.json().catch(() => null);
      if (payload && typeof payload.likeCount === 'number') {
        setLikeCount(payload.likeCount);
        setLiked(Boolean(payload.liked));
      }
      if (viewerId) invalidateClientCachePrefix('profile:activity:likes:', `user:${viewerId}`);
    } catch {
      setLiked(!next);
      setLikeCount((c) => c + (next ? -1 : 1));
      toast.error(t('feed.menu.likeFailed'));
    }
  }

  /** DELETE /api/feed/:postId - own posts only; the server re-checks. */
  async function deletePost() {
    const confirmed = await confirm({
      title: t('feed.menu.deleteTitle'),
      body: t('feed.menu.deleteBody'),
      confirmLabel: t('feed.menu.delete'),
    });
    if (!confirmed) return;

    setDeleting(true);
    try {
      const response = await fetch(`/api/feed/${post.id}`, { method: 'DELETE' });
      if (!response.ok) {
        toast.error(t('feed.menu.deleteFailed'));
        return;
      }
      // A toast, not an inline notice: the card is about to unmount, so
      // anything rendered inside it would disappear with it.
      toast.success(t('feed.menu.deleted'));
      onDeleted?.(post.id);
    } catch {
      toast.error(t('feed.menu.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  }

  async function reportPost() {
    try {
      const response = await fetch(`/api/feed/${post.id}/report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (response.ok) toast.success(t('feed.menu.reported'));
      else toast.error(t('feed.menu.reportFailed'));
    } catch {
      toast.error(t('feed.menu.reportFailed'));
    }
  }

  async function copyLink() {
    if (interceptGuest()) return;
    const url = `${window.location.origin}/post/${encodeURIComponent(post.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setManualLink(null);
      toast.success(t('feed.menu.linkCopied'));
    } catch {
      setManualLink(url);
    }
  }

  async function sharePost() {
    if (interceptGuest() || sharingRef.current) return;
    sharingRef.current = true;
    const postPath = `/post/${encodeURIComponent(post.id)}`;
    const url = `${window.location.origin}${postPath}`;
    const title = `@${post.author.nickname} · CampusNoteHub`;
    const text = post.body.slice(0, 140);

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          if (typeof navigator.canShare === 'function') {
            const imgRes = await fetch(`${postPath}/opengraph-image`, {
              signal: AbortSignal.timeout(2500),
            }).catch(() => null);
            if (imgRes?.ok) {
              const blob = await imgRes.blob();
              const file = new File([blob], `campusnotehub-${post.id}.png`, {
                type: blob.type || 'image/png',
              });
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({ title, text, url, files: [file] });
                return;
              }
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
        }

        try {
          await navigator.share({ title, text, url });
          return;
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
        }
      }
      await copyLink();
    } finally {
      sharingRef.current = false;
    }
  }

  return (
    <article
      id={`post-${post.id}`}
      className={`w-full rounded-none border-y border-edge/90 bg-surface p-4 shadow-none md:rounded-2xl md:border md:p-6 md:shadow-[0_2px_10px_rgba(120,90,10,0.06)] dark:md:shadow-raised ${
        deleting ? 'opacity-60' : ''
      }`}
    >
      <style>{`
        @keyframes post-heart-pop {
          0% { opacity: 0; transform: translate(-50%, -50%) scale(0.35); }
          18% { opacity: 1; transform: translate(-50%, -50%) scale(1.18); }
          38% { opacity: 1; transform: translate(-50%, -50%) scale(0.95); }
          68% { opacity: 1; transform: translate(-50%, -62%) scale(1.04); }
          100% { opacity: 0; transform: translate(-50%, -88%) scale(1.18); }
        }
        .post-heart-burst {
          animation: post-heart-pop 760ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @media (prefers-reduced-motion: reduce) {
          @keyframes post-heart-fade {
            0% { opacity: 0; }
            25% { opacity: 0.95; }
            75% { opacity: 0.95; }
            100% { opacity: 0; }
          }
          .post-heart-burst {
            animation: post-heart-fade 650ms ease-out forwards;
            transform: translate(-50%, -50%) scale(1);
          }
        }
      `}</style>
      <header className="flex items-start gap-3">
        {/* Picture and name both open the author's profile. The picture link
            is hidden from assistive tech - the name link right next to it
            already announces the same destination once. */}
        <Link
          href={profileHref}
          tabIndex={-1}
          aria-hidden="true"
          onClick={(e) => {
            if (interceptGuest(e)) return;
            if (onOpenProfile && window.innerWidth >= 768) {
              e.preventDefault();
              onOpenProfile(post.author.nickname);
            }
          }}
          className="shrink-0 rounded-full"
        >
          <UserAvatar
            nickname={post.author.nickname}
            src={post.author.avatarUrl}
            verified={post.author.verified}
            verifiedLabel={t('profile.verified')}
          />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Link
              href={profileHref}
              onClick={(e) => {
                if (interceptGuest(e)) return;
                if (onOpenProfile && window.innerWidth >= 768) {
                  e.preventDefault();
                  onOpenProfile(post.author.nickname);
                }
              }}
              className="min-w-0 max-w-full truncate text-sm font-semibold text-fg underline-offset-2 hover:underline"
            >
              @{post.author.nickname}
            </Link>
            <VerifiedBadge verified={post.author.verified} />
            <ExchangeBadge countryCode={post.author.exchangeCountry} />
            {!isOwn && <FollowingBadge nickname={post.author.nickname} />}
            <span
              className="rounded-full bg-surface-muted px-2 py-0.5 text-2xs font-medium text-fg-muted"
            >
              {post.author.university}
            </span>
            <span className="text-xs text-fg-subtle" aria-hidden="true">
              ·
            </span>
            {/* The exact moment, on the reader's clock. Cards are only ever
                rendered from data fetched after mount, so the device time
                zone cannot disagree with a server render. */}
            <time
              dateTime={post.createdAt}
              suppressHydrationWarning
              className="tabular text-xs text-fg-subtle"
            >
              {formatDate(post.createdAt, locale, 'dateTime')}
            </time>
          </div>
          <p className="mt-0.5 truncate text-xs text-fg-muted">{post.author.headline}</p>
        </div>

        {/* Own post: copy link + delete. Someone else's: copy link + report.
            There is deliberately no edit action. */}
        <Menu
          label={t('feed.menu.label')}
          width="w-48"
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              data-menu-trigger
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={id}
              aria-label={t('feed.menu.label')}
              onClick={(e) => {
                if (interceptGuest(e)) return;
                toggle();
              }}
              disabled={deleting}
              className="rounded-full p-1.5 text-fg-subtle transition-colors hover:bg-fg/[0.06] hover:text-fg"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        >
          {({ close }) => (
            <>
              <MenuItem
                icon={<Link2 className="h-4 w-4" />}
                onSelect={() => {
                  close();
                  void copyLink();
                }}
              >
                {t('feed.menu.copyLink')}
              </MenuItem>
              {isOwn ? (
                <MenuItem
                  tone="danger"
                  icon={<Trash2 className="h-4 w-4" />}
                  onSelect={() => {
                    close();
                    void deletePost();
                  }}
                >
                  {t('feed.menu.delete')}
                </MenuItem>
              ) : (
                <MenuItem
                  tone="danger"
                  icon={<Flag className="h-4 w-4" />}
                  onSelect={() => {
                    close();
                    void reportPost();
                  }}
                >
                  {t('feed.menu.report')}
                </MenuItem>
              )}
            </>
          )}
        </Menu>
      </header>

      <div
        ref={contentRef}
        className="relative"
        onDoubleClick={(e) => {
          if (isInteractiveTarget(e.target)) return;
          triggerDoubleTapLike(e.clientX, e.clientY);
        }}
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') return;
          tapMovedRef.current = false;
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== 'touch') return;
          tapMovedRef.current = true;
        }}
        onPointerUp={(e) => {
          if (e.pointerType !== 'touch' || tapMovedRef.current) return;
          if (isInteractiveTarget(e.target)) return;
          const now = Date.now();
          const prev = lastTapRef.current;
          if (
            prev &&
            now - prev.time < 300 &&
            Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 44
          ) {
            lastTapRef.current = null;
            triggerDoubleTapLike(e.clientX, e.clientY);
          } else {
            lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
          }
        }}
      >
        {heartBurst && (
          <div
            key={heartBurst.id}
            aria-hidden="true"
            style={{ left: heartBurst.x, top: heartBurst.y }}
            className="post-heart-burst pointer-events-none absolute z-20 drop-shadow-[0_6px_18px_rgba(0,0,0,0.32)]"
          >
            <Heart className="h-20 w-20 fill-danger text-danger sm:h-24 sm:w-24" />
          </div>
        )}

        {/* break-words: a pasted URL has no spaces and would otherwise widen the card.
            An image-only post has no text, and no empty paragraph either. */}
        {post.body.trim().length > 0 && (
          <p className="mt-3.5 whitespace-pre-wrap break-words text-md leading-relaxed text-fg sm:mt-4">
            {splitHashtags(post.body).map((part, i) =>
              part.tag ? (
                <span key={i} className="font-medium text-accent">
                  {part.text}
                </span>
              ) : (
                <span key={i}>{renderTextWithMentions(part.text)}</span>
              ),
            )}
          </p>
        )}

        {/*
          Images, Instagram-style: shown WHOLE, centred, never cropped by the
          frame. Full-bleed on mobile (-mx-4), rounded on sm+.
        */}
        {post.media.length > 0 && (
          <div
            className={`-mx-4 mt-3.5 grid sm:mx-0 sm:mt-4 ${
              post.media.length > 1 ? 'grid-cols-2 gap-1 sm:gap-1.5' : 'grid-cols-1'
            }`}
          >
            {post.media.map((image, idx) => (
              <button
                key={image.id}
                type="button"
                data-media-tap
                onClick={(e) => {
                  // Keyboard activation (detail === 0) opens immediately.
                  if (e.detail === 0) {
                    setLightboxIndex(idx);
                    return;
                  }
                  // Delay slightly so a double-tap/double-click likes instead of opening lightbox.
                  if (lightboxTimerRef.current) clearTimeout(lightboxTimerRef.current);
                  lightboxTimerRef.current = setTimeout(() => {
                    lightboxTimerRef.current = null;
                    setLightboxIndex(idx);
                  }, 240);
                }}
                aria-label={image.alt ?? t('feed.openImage')}
                style={{ aspectRatio: clampFeedAspect(post.media[0].width, post.media[0].height) }}
                className="group relative block max-h-[75vh] w-full cursor-zoom-in overflow-hidden rounded-none bg-surface-inset focus-visible:outline-none sm:rounded-xl"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- already
                    re-encoded, bounded WebP; next/image would add a loader hop. */}
                <img
                  src={post.media.length > 1 ? (image.thumbUrl ?? image.url) : image.url}
                  alt={image.alt ?? ''}
                  width={image.width ?? undefined}
                  height={image.height ?? undefined}
                  loading={priority ? 'eager' : 'lazy'}
                  fetchPriority={priority && idx === 0 ? 'high' : undefined}
                  decoding="async"
                  className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain object-center transition-transform duration-200 group-hover:scale-[1.01]"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Under the body and above the tags: it belongs to the text it
          translates, not to the actions. A post with no words (an image-only
          post) has nothing to translate, so the control is not rendered. */}
      {post.body.trim().length > 0 && <PostTranslation text={post.body} />}

      {post.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {post.tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => {
                interceptGuest();
              }}
              className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-accent"
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {manualLink && (
        <p role="status" className="mt-2 break-all text-xs text-fg-muted">
          {manualLink}
        </p>
      )}

      <footer className="-mx-2 -mb-1.5 mt-3 flex items-center gap-1 sm:-mb-2 sm:mt-4 sm:gap-1.5">
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => {
              if (interceptGuest()) return;
              if (!readOnly) void toggleLike();
            }}
            disabled={!guestMode && readOnly}
            aria-pressed={liked}
            aria-label={`${t('feed.like')}, ${likeCount}`}
            className={`group flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full p-2.5 text-sm transition-colors hover:bg-fg/[0.06] disabled:cursor-not-allowed disabled:opacity-50 ${
              liked ? 'text-danger' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Heart
              className={`h-[1.35rem] w-[1.35rem] transition-transform duration-150 group-active:scale-90 ${
                liked ? 'scale-105 fill-current' : ''
              }`}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            onClick={() => {
              if (interceptGuest()) return;
              setLikesModalOpen(true);
            }}
            aria-label={`${likeCount} ${t('feed.likesWord', { count: likeCount })}`}
            className="tabular flex min-h-[44px] items-center rounded-full px-2 py-2 text-xs font-medium text-fg-muted transition-colors hover:bg-fg/[0.06] hover:text-fg sm:text-sm"
          >
            {likeCount} {t('feed.likesWord', { count: likeCount })}
          </button>
        </div>

        <ActionButton
          icon={MessageCircle}
          label={showComments ? t('feed.hideComments') : t('feed.showComments')}
          count={commentCount}
          active={showComments}
          activeClass="text-accent"
          onClick={() => {
            if (interceptGuest()) return;
            setShowComments((v) => !v);
          }}
        />

        <button
          type="button"
          onClick={() => void sharePost()}
          aria-label={t('feed.share')}
          title={t('feed.share')}
          className="group flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full p-2.5 text-sm text-fg-muted transition-colors hover:bg-fg/[0.06] hover:text-fg"
        >
          <SharePlaneIcon className="h-[1.35rem] w-[1.35rem] transition-transform duration-150 group-active:scale-90" />
        </button>

        {(viewerId || guestMode) && (
          <button
            type="button"
            onClick={() => {
              if (interceptGuest()) return;
              void toggleSaved();
            }}
            disabled={!guestMode && saving}
            aria-pressed={saved}
            aria-label={t(saved ? 'feed.menu.removeSavedPost' : 'feed.menu.savePost')}
            title={t(saved ? 'feed.menu.removeSavedPost' : 'feed.menu.savePost')}
            className={`group ml-auto flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full p-2.5 text-sm transition-colors hover:bg-fg/[0.06] disabled:opacity-50 ${
              saved ? 'text-accent' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Bookmark
              className={`h-[1.35rem] w-[1.35rem] transition-transform duration-150 group-active:scale-90 ${
                saved ? 'fill-current' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        )}
      </footer>

      {/* Mounted only when expanded, so the thread's fetch happens on demand
          rather than twenty times per feed page. */}
      {showComments && (
        <CommentThread
          postId={post.id}
          viewerId={viewerId}
          postAuthorId={post.authorId}
          focusCommentId={focusCommentId}
          onCountChange={setCommentCount}
          readOnly={readOnly}
          guestMode={guestMode}
          onGuestInteract={onGuestInteract}
          onOpenProfile={onOpenProfile}
        />
      )}

      <PostLikesModal
        postId={post.id}
        open={likesModalOpen}
        onClose={() => setLikesModalOpen(false)}
      />

      <ImageLightbox
        images={post.media}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </article>
  );
}

/** Paper-plane share vector icon adapting cleanly to Light/Dark mode via currentColor. */
function SharePlaneIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M22 2 11 13" />
      <path d="M22 2 15 22 11 13 2 9 22 2Z" />
    </svg>
  );
}

function ActionButton({
  icon: Icon,
  label,
  count,
  active = false,
  activeClass,
  iconFill = false,
  onClick,
  disabled = false,
}: {
  icon: typeof Heart;
  label: string;
  count: number;
  active?: boolean;
  activeClass: string;
  iconFill?: boolean;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={onClick ? active : undefined}
      // aria-label carries the count so a screen reader announces
      // "Like, 24" rather than an unlabelled icon next to a bare number.
      aria-label={`${label}, ${count}`}
      className={`group flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-sm transition-colors
                  hover:bg-fg/[0.06] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent
                  ${active ? activeClass : 'text-fg-muted hover:text-fg'}`}
    >
      <Icon
        className={`h-[1.35rem] w-[1.35rem] transition-transform duration-150 group-active:scale-90 ${
          iconFill ? 'fill-current' : ''
        }`}
        aria-hidden="true"
      />
      <span className="tabular text-xs font-medium sm:text-sm">{count}</span>
    </button>
  );
}
