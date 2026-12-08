'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Heart, Loader2, Send } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { formatAge, formatDate } from '@/lib/i18n/dates';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { FollowingBadge } from '@/components/social/Following';
import { VerifiedBadge } from './VerificationBanner';

/**
 * The comment thread under a post.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS COMPONENT IS NEW
 * ---------------------------------------------------------------------------
 * "Comments cannot be written after posting" had a blunt cause: there was no
 * comment UI and no comment endpoint anywhere in the codebase. The card
 * rendered a comment button with a count and the button had no click handler
 * at all, so nothing was broken in the usual sense - the feature had simply
 * never been built. This is the client half; the server half is
 * /api/feed/[postId]/comments.
 *
 * Comments load LAZILY, on first expand, rather than with the feed. A feed page
 * is twenty posts, and eagerly fetching every thread would be twenty extra
 * requests for content most readers never open.
 */

const MAX_COMMENT = 1000;

type ApiComment = {
  id: string;
  body: string;
  isDeleted: boolean;
  createdAt: string;
  parentId: string | null;
  likeCount?: number;
  likedByViewer?: boolean;
  author: {
    id: string;
    nickname: string;
    avatarUrl: string | null;
    isVerified: boolean;
    headline: string | null;
    exchangeCountry?: string | null;
  };
};

export function CommentThread({
  postId,
  onCountChange,
  readOnly = false,
  guestMode = false,
  onGuestInteract,
  onOpenProfile,
}: {
  postId: string;
  /** Lifts the new count so the card's counter stays in step. */
  onCountChange?: (count: number) => void;
  /** View-only viewer (unfinished quick-login profile): no comment box. */
  readOnly?: boolean;
  guestMode?: boolean;
  onGuestInteract?: () => void;
  onOpenProfile?: (nickname: string) => void;
}) {
  const { locale, t } = useLocale();
  const toast = useToast();
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [posting, setPosting] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/feed/${postId}/comments?limit=50`, { signal });
        if (!response.ok) {
          setError(t('feed.commentFailed'));
          return;
        }
        const data = await response.json();
        setComments(data.comments ?? []);
      } catch (cause) {
        // An abort is an unmount, not a failure, and must not paint an error
        // over a component that is going away.
        if ((cause as Error)?.name === 'AbortError') return;
        setError(t('feed.commentFailed'));
      } finally {
        setLoading(false);
      }
    },
    [postId, t],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (!text || posting) return;

    setPosting(true);
    setError(null);

    try {
      const response = await fetch(`/api/feed/${postId}/comments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: text }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        // The server answers with a locale KEY, so the message is shown in the
        // reader's own language rather than in whatever the API happened to
        // hardcode. Falls back to the generic string for an unknown key.
        setError(t(payload?.error ?? 'feed.commentFailed'));
        return;
      }

      /**
       * Appended from the SERVER's row, not from the local draft.
       *
       * Rendering an optimistic stub would mean inventing an id, a timestamp
       * and an author - and the id in particular would be wrong, which breaks
       * the React key and any later reply targeting it. Comments are cheap and
       * the round trip is short; correctness is worth the 200ms here in a way
       * it is not for a like.
       */
      if (payload?.comment) {
        setComments((prev) => [...prev, payload.comment as ApiComment]);
        setExpanded(true);
        onCountChange?.(payload.commentCount ?? comments.length + 1);
      }
      setBody('');
      if (inputRef.current) inputRef.current.style.height = 'auto';
      toast.success(t('feed.commentPosted'));
    } catch {
      setError(t('feed.commentFailed'));
    } finally {
      setPosting(false);
    }
  }

  async function toggleCommentLike(comment: ApiComment) {
    if (guestMode) {
      onGuestInteract?.();
      return;
    }
    if (readOnly || comment.isDeleted) return;
    const next = !comment.likedByViewer;
    const prevCount = comment.likeCount ?? 0;
    setComments((prev) =>
      prev.map((c) =>
        c.id === comment.id
          ? { ...c, likedByViewer: next, likeCount: Math.max(0, prevCount + (next ? 1 : -1)) }
          : c,
      ),
    );
    try {
      const res = await fetch(
        `/api/feed/${encodeURIComponent(postId)}/comments/${encodeURIComponent(comment.id)}/like`,
        { method: next ? 'POST' : 'DELETE' },
      );
      if (!res.ok) throw new Error('failed');
      const data = (await res.json().catch(() => null)) as { liked?: boolean; likeCount?: number } | null;
      if (data && typeof data.likeCount === 'number') {
        setComments((prev) =>
          prev.map((c) =>
            c.id === comment.id
              ? { ...c, likedByViewer: Boolean(data.liked), likeCount: data.likeCount }
              : c,
          ),
        );
      }
    } catch {
      setComments((prev) =>
        prev.map((c) =>
          c.id === comment.id ? { ...c, likedByViewer: !next, likeCount: prevCount } : c,
        ),
      );
      toast.error(t('feed.menu.likeFailed'));
    }
  }

  const displayedComments = useMemo(() => {
    if (expanded || comments.length <= 3) return comments;
    return [...comments]
      .filter((c) => !c.isDeleted)
      .sort(
        (a, b) =>
          (b.likeCount ?? 0) - (a.likeCount ?? 0) ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
      )
      .slice(0, 3);
  }, [comments, expanded]);

  const hiddenCount = !expanded && comments.length > displayedComments.length
    ? comments.length - displayedComments.length
    : 0;

  const remaining = MAX_COMMENT - body.length;
  const canPost = body.trim().length > 0 && remaining >= 0 && !posting;

  return (
    <section className="mt-3 border-t border-edge pt-3" aria-label={t('feed.comments')}>
      {loading ? (
        <p className="py-3 text-center text-xs text-fg-muted" aria-busy="true">
          {t('feed.commentLoading')}
        </p>
      ) : comments.length === 0 ? (
        <p className="py-3 text-center text-xs text-fg-muted">{t('feed.commentEmpty')}</p>
      ) : (
        <ul className="space-y-3">
          {displayedComments.map((comment) => (
            <li key={comment.id} className="flex gap-2.5">
              <Link
                href={`/u/${encodeURIComponent(comment.author.nickname)}`}
                tabIndex={-1}
                aria-hidden="true"
                onClick={(e) => {
                  if (guestMode) {
                    e.preventDefault();
                    onGuestInteract?.();
                  } else if (onOpenProfile && window.innerWidth >= 768) {
                    e.preventDefault();
                    onOpenProfile(comment.author.nickname);
                  }
                }}
                className="shrink-0 rounded-full"
              >
                <UserAvatar
                  nickname={comment.author.nickname}
                  src={comment.author.avatarUrl}
                  verified={comment.author.isVerified}
                  size="sm"
                  verifiedLabel={t('profile.verified')}
                />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5">
                  <Link
                    href={`/u/${encodeURIComponent(comment.author.nickname)}`}
                    onClick={(e) => {
                      if (guestMode) {
                        e.preventDefault();
                        onGuestInteract?.();
                      } else if (onOpenProfile && window.innerWidth >= 768) {
                        e.preventDefault();
                        onOpenProfile(comment.author.nickname);
                      }
                    }}
                    className="truncate text-xs font-semibold text-fg underline-offset-2 hover:underline"
                  >
                    @{comment.author.nickname}
                  </Link>
                  <VerifiedBadge verified={comment.author.isVerified} />
                  <ExchangeBadge countryCode={comment.author.exchangeCountry} />
                  <FollowingBadge nickname={comment.author.nickname} />
                  <time
                    dateTime={comment.createdAt}
                    title={formatDate(comment.createdAt, locale, 'dateTime')}
                    className="text-2xs text-fg-subtle"
                  >
                    {formatAge(comment.createdAt, locale, t)}
                  </time>
                </div>
                <p
                  className={`mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed ${
                    comment.isDeleted ? 'italic text-fg-subtle' : 'text-fg'
                  }`}
                >
                  {comment.isDeleted ? t('feed.commentDeleted') : comment.body}
                </p>
              </div>
              {!comment.isDeleted && (
                <button
                  type="button"
                  onClick={() => void toggleCommentLike(comment)}
                  disabled={!guestMode && readOnly}
                  aria-pressed={Boolean(comment.likedByViewer)}
                  aria-label={`${t('feed.like')}, ${comment.likeCount ?? 0}`}
                  className={`mt-1 flex shrink-0 items-center gap-1 self-start rounded-full px-1.5 py-1 text-2xs transition-colors hover:bg-fg/[0.06] disabled:opacity-50 ${
                    comment.likedByViewer ? 'text-danger' : 'text-fg-subtle'
                  }`}
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${comment.likedByViewer ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                  {(comment.likeCount ?? 0) > 0 && (
                    <span className="tabular">{comment.likeCount}</span>
                  )}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-2.5 text-xs font-semibold text-accent hover:underline"
        >
          {t('feed.viewMoreComments', { count: hiddenCount })}
        </button>
      )}

      {guestMode ? (
        <p className="mt-3 text-xs text-fg-muted">
          <button type="button" onClick={onGuestInteract} className="font-semibold text-accent hover:underline">
            {t('guest.signInToInteract')}
          </button>
        </p>
      ) : readOnly ? (
        <p className="mt-3 text-xs text-fg-muted">
          <Link href="/onboarding" className="font-semibold text-accent hover:underline">
            {t('onboarding.finishToJoin')}
          </Link>
        </p>
      ) : (
      <form onSubmit={submit} className="mt-3 flex items-end gap-2">
        <label htmlFor={`comment-${postId}`} className="sr-only">
          {t('feed.commentPlaceholder')}
        </label>
        <textarea
          id={`comment-${postId}`}
          ref={inputRef}
          value={body}
          rows={1}
          maxLength={MAX_COMMENT}
          onChange={(e) => {
            setBody(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
          }}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter breaks the line. A comment box is a
            // chat-shaped input, unlike the multi-line composer above it.
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submit(e as unknown as React.FormEvent);
            }
          }}
          placeholder={t('feed.commentPlaceholder')}
          className="input max-h-36 min-h-[2.25rem] resize-none py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={!canPost}
          aria-label={t('feed.commentSubmit')}
          className="btn-primary h-9 shrink-0 px-3"
        >
          {posting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </form>
      )}

      {error && (
        <p className="mt-1.5 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
