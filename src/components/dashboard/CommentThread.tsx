'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CornerDownRight, Heart, Loader2, MessageSquare, Send, Trash2, X } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleProvider';
import { formatAge, formatDate } from '@/lib/i18n/dates';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { FollowingBadge } from '@/components/social/Following';
import { VerifiedBadge } from './VerificationBanner';
import { MentionDropdown, renderTextWithMentions, useMentionAutocomplete } from './MentionAutocomplete';
import { fetchWithSwr, invalidateClientCache, invalidateClientCachePrefix } from '@/lib/cache/client-swr';

const MAX_COMMENT = 1000;
const PAGE_SIZE = 20;
const MAX_VISUAL_DEPTH = 2;

export type ApiComment = {
  id: string;
  body: string;
  isDeleted: boolean;
  createdAt: string;
  parentId: string | null;
  rootId?: string | null;
  replyCount?: number;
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

type ReplyBucket = {
  items: ApiComment[];
  nextCursor: string | null;
  loading: boolean;
  loaded: boolean;
  expanded: boolean;
  error: string | null;
};

export function CommentThread({
  postId,
  viewerId = null,
  postAuthorId = null,
  focusCommentId = null,
  onCountChange,
  readOnly = false,
  guestMode = false,
  onGuestInteract,
  onOpenProfile,
}: {
  postId: string;
  viewerId?: string | null;
  postAuthorId?: string | null;
  /** From `?comment=`: expands, scrolls to and briefly highlights this comment/reply. */
  focusCommentId?: string | null;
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
  const confirm = useConfirm();
  const [comments, setComments] = useState<ApiComment[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMoreTop, setLoadingMoreTop] = useState(false);
  const [expanded, setExpanded] = useState(Boolean(focusCommentId));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(focusCommentId);
  const scrolledFocusRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Nested reply state keyed by parent comment id
  const [repliesByParent, setRepliesByParent] = useState<Record<string, ReplyBucket>>({});
  const [replyTarget, setReplyTarget] = useState<ApiComment | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyPosting, setReplyPosting] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const topMention = useMentionAutocomplete({ value: body, setValue: setBody, inputRef });
  const replyMention = useMentionAutocomplete({
    value: replyBody,
    setValue: setReplyBody,
    inputRef: replyInputRef,
  });

  const loadReplies = useCallback(
    async (parentId: string, cursor?: string | null) => {
      setRepliesByParent((prev) => {
        const existing = prev[parentId] ?? {
          items: [],
          nextCursor: null,
          loading: false,
          loaded: false,
          expanded: true,
          error: null,
        };
        return {
          ...prev,
          [parentId]: { ...existing, loading: true, expanded: true, error: null },
        };
      });

      try {
        const qs = new URLSearchParams({ limit: String(PAGE_SIZE), parentId });
        if (cursor) qs.set('cursor', cursor);
        const res = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments?${qs.toString()}`);
        if (!res.ok) throw new Error('failed');
        const data = (await res.json()) as { comments?: ApiComment[]; nextCursor?: string | null };
        const incoming = data.comments ?? [];

        setRepliesByParent((prev) => {
          const existing = prev[parentId] ?? {
            items: [],
            nextCursor: null,
            loading: false,
            loaded: true,
            expanded: true,
            error: null,
          };
          const merged = cursor
            ? [
                ...existing.items,
                ...incoming.filter((c) => !existing.items.some((e) => e.id === c.id)),
              ]
            : incoming;
          return {
            ...prev,
            [parentId]: {
              items: merged,
              nextCursor: data.nextCursor ?? null,
              loading: false,
              loaded: true,
              expanded: true,
              error: null,
            },
          };
        });
      } catch {
        setRepliesByParent((prev) => {
          const existing = prev[parentId];
          if (!existing) return prev;
          return {
            ...prev,
            [parentId]: { ...existing, loading: false, error: t('feed.commentFailed') },
          };
        });
      }
    },
    [postId, t],
  );

  const cacheScope = viewerId ? (`user:${viewerId}` as const) : ('public' as const);
  const commentsCacheKey = `feed:comments:${postId}`;

  const loadTopLevel = useCallback(
    async (cursor?: string | null, signal?: AbortSignal) => {
      if (cursor) setLoadingMoreTop(true);
      setError(null);
      try {
        if (!cursor && !focusCommentId) {
          const apply = (data: { comments?: ApiComment[]; nextCursor?: string | null }) => {
            if (signal?.aborted) return;
            setComments(data.comments ?? []);
            setNextCursor(data.nextCursor ?? null);
            setLoading(false);
          };
          const cachedData = await fetchWithSwr<{ comments?: ApiComment[]; nextCursor?: string | null }>({
            key: commentsCacheKey,
            scope: cacheScope,
            ttlMs: 30_000,
            swrMs: 5 * 60_000,
            fetcher: async () => {
              const qs = new URLSearchParams({ limit: String(PAGE_SIZE) });
              const response = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments?${qs.toString()}`);
              if (!response.ok) throw new Error('failed');
              return (await response.json()) as { comments?: ApiComment[]; nextCursor?: string | null };
            },
            onUpdate: apply,
          });
          apply(cachedData);
          return;
        }

        if (!cursor) setLoading(true);
        const qs = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (cursor) qs.set('cursor', cursor);
        if (!cursor && focusCommentId) qs.set('focusCommentId', focusCommentId);
        const response = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments?${qs.toString()}`, {
          signal,
        });
        if (!response.ok) {
          setError(t('feed.commentFailed'));
          return;
        }
        const data = (await response.json()) as {
          comments?: ApiComment[];
          nextCursor?: string | null;
          focusedTarget?: { id: string; parentId: string | null; rootId: string | null } | null;
        };
        const incoming = data.comments ?? [];
        setComments((prev) =>
          cursor
            ? [...prev, ...incoming.filter((c) => !prev.some((e) => e.id === c.id))]
            : incoming,
        );
        setNextCursor(data.nextCursor ?? null);
        if (!cursor && focusCommentId) {
          setExpanded(true);
          const target = data.focusedTarget;
          if (target?.parentId) {
            void loadReplies(target.parentId);
          }
          if (target?.rootId && target.rootId !== target.parentId) {
            void loadReplies(target.rootId);
          }
        }
      } catch (cause) {
        if ((cause as Error)?.name === 'AbortError') return;
        setError(t('feed.commentFailed'));
      } finally {
        setLoading(false);
        setLoadingMoreTop(false);
      }
    },
    [postId, focusCommentId, loadReplies, t, commentsCacheKey, cacheScope],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadTopLevel(null, controller.signal);
    return () => controller.abort();
  }, [loadTopLevel]);

  // Scroll & highlight the deep-linked comment once its DOM node is mounted.
  useEffect(() => {
    if (!focusCommentId) return;
    setHighlightedCommentId(focusCommentId);
    scrolledFocusRef.current = null;
  }, [focusCommentId]);

  useEffect(() => {
    if (!focusCommentId || scrolledFocusRef.current === focusCommentId) return;
    const el = document.getElementById(`comment-${focusCommentId}`);
    if (!el) return;
    scrolledFocusRef.current = focusCommentId;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = window.setTimeout(() => {
      setHighlightedCommentId((curr) => (curr === focusCommentId ? null : curr));
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [focusCommentId, comments, repliesByParent]);

  function toggleReplies(comment: ApiComment) {
    const bucket = repliesByParent[comment.id];
    if (bucket?.expanded) {
      setRepliesByParent((prev) => ({
        ...prev,
        [comment.id]: { ...prev[comment.id], expanded: false },
      }));
      return;
    }
    if (bucket?.loaded) {
      setRepliesByParent((prev) => ({
        ...prev,
        [comment.id]: { ...prev[comment.id], expanded: true },
      }));
      return;
    }
    void loadReplies(comment.id);
  }

  function updateCommentEverywhere(
    commentId: string,
    updater: (comment: ApiComment) => ApiComment | null,
  ) {
    setComments((prev) =>
      prev.map((c) => (c.id === commentId ? updater(c) : c)).filter((c): c is ApiComment => c !== null),
    );
    setRepliesByParent((prev) => {
      let changed = false;
      const next: Record<string, ReplyBucket> = {};
      for (const [pid, bucket] of Object.entries(prev)) {
        const updatedItems = bucket.items
          .map((c) => (c.id === commentId ? updater(c) : c))
          .filter((c): c is ApiComment => c !== null);
        if (updatedItems.length !== bucket.items.length || updatedItems.some((c, i) => c !== bucket.items[i])) {
          changed = true;
          next[pid] = { ...bucket, items: updatedItems };
        } else {
          next[pid] = bucket;
        }
      }
      return changed ? next : prev;
    });
  }

  async function submitTopLevel(event: React.FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (!text || posting) return;

    setPosting(true);
    setError(null);

    try {
      const response = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: text }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(t(payload?.error ?? 'feed.commentFailed'));
        return;
      }

      if (payload?.comment) {
        setComments((prev) => [...prev, payload.comment as ApiComment]);
        setExpanded(true);
        onCountChange?.(payload.commentCount ?? comments.length + 1);
      }
      invalidateClientCache(commentsCacheKey, cacheScope);
      if (viewerId) invalidateClientCachePrefix('profile:activity:comments:', cacheScope);
      setBody('');
      if (inputRef.current) inputRef.current.style.height = 'auto';
      toast.success(t('feed.commentPosted'));
    } catch {
      setError(t('feed.commentFailed'));
    } finally {
      setPosting(false);
    }
  }

  async function submitReply(event: React.FormEvent) {
    event.preventDefault();
    if (!replyTarget) return;
    const text = replyBody.trim();
    if (!text || replyPosting) return;

    setReplyPosting(true);
    setReplyError(null);

    try {
      const response = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: text, parentId: replyTarget.id }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setReplyError(t(payload?.error ?? 'feed.commentFailed'));
        return;
      }

      const created = payload?.comment as ApiComment | undefined;
      if (created) {
        invalidateClientCache(commentsCacheKey, cacheScope);
        if (viewerId) invalidateClientCachePrefix('profile:activity:comments:', cacheScope);
        const parentId = replyTarget.id;
        setRepliesByParent((prev) => {
          const existing = prev[parentId] ?? {
            items: [],
            nextCursor: null,
            loading: false,
            loaded: true,
            expanded: true,
            error: null,
          };
          return {
            ...prev,
            [parentId]: {
              ...existing,
              items: [...existing.items, created],
              loaded: true,
              expanded: true,
            },
          };
        });
        updateCommentEverywhere(parentId, (c) => ({
          ...c,
          replyCount: (c.replyCount ?? 0) + 1,
        }));
        if (typeof payload?.commentCount === 'number') {
          onCountChange?.(payload.commentCount);
        }
      }
      setReplyBody('');
      setReplyTarget(null);
      toast.success(t('feed.commentPosted'));
    } catch {
      setReplyError(t('feed.commentFailed'));
    } finally {
      setReplyPosting(false);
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
    updateCommentEverywhere(comment.id, (c) => ({
      ...c,
      likedByViewer: next,
      likeCount: Math.max(0, prevCount + (next ? 1 : -1)),
    }));
    try {
      const res = await fetch(
        `/api/feed/${encodeURIComponent(postId)}/comments/${encodeURIComponent(comment.id)}/like`,
        { method: next ? 'POST' : 'DELETE' },
      );
      if (!res.ok) throw new Error('failed');
      const data = (await res.json().catch(() => null)) as { liked?: boolean; likeCount?: number } | null;
      if (data && typeof data.likeCount === 'number') {
        updateCommentEverywhere(comment.id, (c) => ({
          ...c,
          likedByViewer: Boolean(data.liked),
          likeCount: data.likeCount,
        }));
        invalidateClientCache(commentsCacheKey, cacheScope);
      }
    } catch {
      updateCommentEverywhere(comment.id, (c) => ({
        ...c,
        likedByViewer: !next,
        likeCount: prevCount,
      }));
      toast.error(t('feed.menu.likeFailed'));
    }
  }

  async function handleDeleteComment(comment: ApiComment) {
    const confirmed = await confirm({
      title: t('feed.deleteCommentTitle'),
      body: t('feed.deleteCommentBody'),
      confirmLabel: t('feed.deleteComment'),
    });
    if (!confirmed) return;

    try {
      const res = await fetch(
        `/api/feed/${encodeURIComponent(postId)}/comments/${encodeURIComponent(comment.id)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        toast.error(t('errors.generic'));
        return;
      }
      const data = (await res.json()) as {
        softDeleted: boolean;
        commentCount: number;
        parentId: string | null;
      };
      if (data.softDeleted) {
        updateCommentEverywhere(comment.id, (c) => ({ ...c, isDeleted: true, body: '' }));
      } else {
        updateCommentEverywhere(comment.id, () => null);
        if (data.parentId) {
          updateCommentEverywhere(data.parentId, (p) => ({
            ...p,
            replyCount: Math.max(0, (p.replyCount ?? 1) - 1),
          }));
        }
      }
      invalidateClientCache(commentsCacheKey, cacheScope);
      if (viewerId) invalidateClientCachePrefix('profile:activity:comments:', cacheScope);
      onCountChange?.(data.commentCount);
    } catch {
      toast.error(t('errors.generic'));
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

  const hiddenCount =
    !expanded && comments.length > displayedComments.length
      ? comments.length - displayedComments.length
      : 0;

  const remaining = MAX_COMMENT - body.length;
  const canPost = body.trim().length > 0 && remaining >= 0 && !posting;

  function renderCommentNode(comment: ApiComment, depth: number, parentAuthorNickname?: string) {
    const bucket = repliesByParent[comment.id];
    const replyCount = comment.replyCount ?? 0;
    const isReplyingHere = replyTarget?.id === comment.id;
    const canDelete =
      !comment.isDeleted &&
      Boolean(viewerId) &&
      (comment.author.id === viewerId || postAuthorId === viewerId);

    // Visual nesting is capped at MAX_VISUAL_DEPTH; deeper replies stay aligned
    // and show a "Replying to @nickname" prefix.
    const shouldIndent = depth > 0 && depth <= MAX_VISUAL_DEPTH;

    const isHighlighted = highlightedCommentId === comment.id;

    return (
      <li
        key={comment.id}
        id={`comment-${comment.id}`}
        className={`${shouldIndent ? 'ml-5 border-l border-edge pl-3 sm:ml-7' : ''} scroll-mt-24`}
      >
        <div
          className={`flex gap-2.5 rounded-xl p-1.5 -m-1.5 transition-colors duration-700 ${
            isHighlighted ? 'bg-accent-soft/50 ring-2 ring-accent/60' : ''
          }`}
        >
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

            {depth >= MAX_VISUAL_DEPTH && parentAuthorNickname && !comment.isDeleted && (
              <p className="mt-0.5 flex items-center gap-1 text-2xs font-medium text-accent">
                <CornerDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('feed.replyingTo', { nickname: parentAuthorNickname })}
              </p>
            )}

            <p
              className={`mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed ${
                comment.isDeleted ? 'italic text-fg-subtle' : 'text-fg'
              }`}
            >
              {comment.isDeleted ? t('feed.commentDeleted') : renderTextWithMentions(comment.body)}
            </p>

            {!comment.isDeleted && (
              <div className="mt-1 flex flex-wrap items-center gap-3 text-2xs text-fg-muted">
                <button
                  type="button"
                  onClick={() => {
                    if (guestMode) {
                      onGuestInteract?.();
                      return;
                    }
                    if (readOnly) return;
                    setReplyTarget((curr) => (curr?.id === comment.id ? null : comment));
                    setReplyBody('');
                    setReplyError(null);
                    setTimeout(() => replyInputRef.current?.focus(), 0);
                  }}
                  disabled={!guestMode && readOnly}
                  className="inline-flex items-center gap-1 font-medium transition-colors hover:text-fg disabled:opacity-50"
                >
                  <MessageSquare className="h-3 w-3" aria-hidden="true" />
                  {t('feed.reply')}
                </button>

                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteComment(comment)}
                    aria-label={t('feed.deleteComment')}
                    className="inline-flex items-center gap-1 font-medium text-fg-subtle transition-colors hover:text-danger"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    {t('feed.deleteComment')}
                  </button>
                )}
              </div>
            )}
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
              {(comment.likeCount ?? 0) > 0 && <span className="tabular">{comment.likeCount}</span>}
            </button>
          )}
        </div>

        {/* Inline reply composer for this comment */}
        {isReplyingHere && !guestMode && !readOnly && (
          <form onSubmit={submitReply} className="ml-8 mt-2 flex flex-col gap-1.5 sm:ml-10">
            <div className="flex items-center justify-between text-2xs text-fg-muted">
              <span>{t('feed.replyingTo', { nickname: comment.author.nickname })}</span>
              <button
                type="button"
                onClick={() => {
                  setReplyTarget(null);
                  setReplyBody('');
                  setReplyError(null);
                }}
                aria-label={t('common.cancel')}
                className="rounded p-0.5 hover:bg-fg/[0.06] hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="relative flex items-end gap-2">
              <textarea
                ref={replyInputRef}
                value={replyBody}
                rows={1}
                maxLength={MAX_COMMENT}
                onChange={(e) => {
                  const next = e.target.value;
                  setReplyBody(next);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
                  replyMention.checkCaret(next);
                }}
                onClick={() => replyMention.checkCaret()}
                onKeyDown={(e) => {
                  if (replyMention.handleKeyDown(e)) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void submitReply(e as unknown as React.FormEvent);
                  }
                }}
                placeholder={t('feed.replyPlaceholder')}
                className="input max-h-32 min-h-[2.1rem] resize-none py-1.5 text-sm"
              />
              {replyMention.open && (
                <MentionDropdown
                  suggestions={replyMention.suggestions}
                  activeIndex={replyMention.activeIndex}
                  onSelect={replyMention.selectUser}
                  placement="above"
                />
              )}
              <button
                type="submit"
                disabled={replyBody.trim().length === 0 || replyPosting}
                aria-label={t('feed.commentSubmit')}
                className="btn-primary h-8 shrink-0 px-2.5"
              >
                {replyPosting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
            {replyError && (
              <p className="text-2xs text-danger" role="alert">
                {replyError}
              </p>
            )}
          </form>
        )}

        {/* View / Hide replies toggle & lazy-loaded nested replies */}
        {replyCount > 0 && (
          <div className="ml-8 mt-1.5 sm:ml-10">
            <button
              type="button"
              onClick={() => toggleReplies(comment)}
              className="text-xs font-semibold text-accent hover:underline"
            >
              {bucket?.expanded
                ? t('feed.hideReplies')
                : t('feed.viewReplies', { count: replyCount })}
            </button>
          </div>
        )}

        {bucket?.expanded && (
          <div className="mt-2.5 space-y-2.5">
            {bucket.loading && bucket.items.length === 0 && (
              <p className="ml-8 text-xs text-fg-muted" aria-busy="true">
                {t('feed.commentLoading')}
              </p>
            )}
            {bucket.error && (
              <p className="ml-8 text-xs text-danger" role="alert">
                {bucket.error}
              </p>
            )}
            {bucket.items.length > 0 && (
              <ul className="space-y-2.5">
                {bucket.items.map((child) =>
                  renderCommentNode(child, depth + 1, comment.author.nickname),
                )}
              </ul>
            )}
            {bucket.nextCursor && (
              <button
                type="button"
                disabled={bucket.loading}
                onClick={() => void loadReplies(comment.id, bucket.nextCursor)}
                className="ml-8 text-xs font-semibold text-accent hover:underline disabled:opacity-50"
              >
                {bucket.loading ? t('feed.commentLoading') : t('feed.loadMoreReplies')}
              </button>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <section className="mt-3 border-t border-edge pt-3" aria-label={t('feed.comments')}>
      {loading ? (
        <p className="py-3 text-center text-xs text-fg-muted" aria-busy="true">
          {t('feed.commentLoading')}
        </p>
      ) : comments.length === 0 ? (
        <p className="py-3 text-center text-xs text-fg-muted">{t('feed.commentEmpty')}</p>
      ) : (
        <ul className="space-y-3">{displayedComments.map((c) => renderCommentNode(c, 0))}</ul>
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

      {(expanded || comments.length <= 3) && nextCursor && (
        <button
          type="button"
          disabled={loadingMoreTop}
          onClick={() => void loadTopLevel(nextCursor)}
          className="mt-2.5 block text-xs font-semibold text-accent hover:underline disabled:opacity-50"
        >
          {loadingMoreTop ? t('feed.commentLoading') : t('feed.loadMoreReplies')}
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
        <form onSubmit={submitTopLevel} className="relative mt-3 flex items-end gap-2">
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
              const next = e.target.value;
              setBody(next);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
              topMention.checkCaret(next);
            }}
            onClick={() => topMention.checkCaret()}
            onKeyDown={(e) => {
              if (topMention.handleKeyDown(e)) return;
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submitTopLevel(e as unknown as React.FormEvent);
              }
            }}
            placeholder={t('feed.commentPlaceholder')}
            className="input max-h-36 min-h-[2.25rem] resize-none py-1.5 text-sm"
          />
          {topMention.open && (
            <MentionDropdown
              suggestions={topMention.suggestions}
              activeIndex={topMention.activeIndex}
              onSelect={topMention.selectUser}
              placement="above"
            />
          )}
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
