'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Clock, Loader2, UserCheck, UserPlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { VerifiedBadge } from './VerificationBanner';
import { useFollowing } from '@/components/social/Following';

export type LikerRow = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  universityCode: string | null;
  exchangeCountry?: string | null;
  isSelf: boolean;
  following: boolean;
  requested: boolean;
  canFollow: boolean;
};

export function PostLikesModal({
  postId,
  open,
  onClose,
}: {
  postId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [users, setUsers] = useState<LikerRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/feed/${encodeURIComponent(postId)}/likes?limit=30`, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('failed');
        return (await res.json()) as { users: LikerRow[]; nextCursor: string | null };
      })
      .then((data) => {
        setUsers(data.users ?? []);
        setNextCursor(data.nextCursor ?? null);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError('errors.generic');
      })
      .finally(() => setLoading(false));

    return () => {
      controller.abort();
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, postId, onClose]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/feed/${encodeURIComponent(postId)}/likes?limit=30&cursor=${encodeURIComponent(nextCursor)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { users: LikerRow[]; nextCursor: string | null };
      setUsers((prev) => {
        const seen = new Set(prev.map((u) => u.id));
        return [...prev, ...(data.users ?? []).filter((u) => !seen.has(u.id))];
      });
      setNextCursor(data.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  }

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('feed.likesModalTitle')}
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/55 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82dvh] w-full flex-col rounded-t-3xl bg-canvas shadow-overlay sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-edge px-5 py-3.5">
          <h2 className="text-base font-semibold text-fg">{t('feed.likesModalTitle')}</h2>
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
          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
            </div>
          ) : error ? (
            <p className="py-8 text-center text-sm text-danger-fg">{t(error)}</p>
          ) : users.length === 0 ? (
            <p className="py-8 text-center text-sm text-fg-muted">{t('feed.noLikesYet')}</p>
          ) : (
            <ul className="space-y-1">
              {users.map((u) => (
                <LikerListItem key={u.id} user={u} onNavigate={onClose} />
              ))}
            </ul>
          )}

          {nextCursor && !loading && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="btn-secondary text-xs"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                {t('common.loadMore')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function LikerListItem({ user, onNavigate }: { user: LikerRow; onNavigate: () => void }) {
  const t = useT();
  const toast = useToast();
  const shared = useFollowing();
  const [following, setFollowing] = useState(user.following);
  const [requested, setRequested] = useState(user.requested);
  const [busy, setBusy] = useState(false);

  const removable = following || requested;

  async function toggleFollow() {
    if (busy || (!removable && !user.canFollow)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(user.nickname)}/follow`, {
        method: removable ? 'DELETE' : 'POST',
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'errors.generic');
      setFollowing(Boolean(body.following));
      setRequested(Boolean(body.requested));
      shared?.setFollowing(user.nickname, Boolean(body.following));
      if (!removable && body.requested) {
        toast.success(t('publicProfile.requestSent', { nickname: user.nickname }));
      }
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : 'errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-surface-muted">
      <Link
        href={`/u/${encodeURIComponent(user.nickname)}`}
        onClick={onNavigate}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <UserAvatar
          nickname={user.nickname}
          src={user.avatarUrl}
          verified={user.isVerified}
          size="sm"
          verifiedLabel={t('profile.verified')}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="truncate text-sm font-semibold text-fg">@{user.nickname}</span>
            <VerifiedBadge verified={user.isVerified} />
            <ExchangeBadge countryCode={user.exchangeCountry} />
          </div>
          {user.universityCode && (
            <span className="text-2xs text-fg-muted">{user.universityCode}</span>
          )}
        </div>
      </Link>

      {!user.isSelf && (removable || user.canFollow) && (
        <button
          type="button"
          onClick={() => void toggleFollow()}
          disabled={busy}
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
            following
              ? 'border border-edge-strong text-fg-muted hover:text-fg'
              : requested
                ? 'bg-surface-inset text-fg-muted hover:text-fg'
                : 'bg-accent text-accent-fg hover:bg-accent-hover'
          }`}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : following ? (
            <span className="inline-flex items-center gap-1">
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {t('publicProfile.following')}
            </span>
          ) : requested ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {t('publicProfile.requested')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('publicProfile.follow')}
            </span>
          )}
        </button>
      )}
    </li>
  );
}
