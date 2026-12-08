'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Clock, Loader2, Lock, UserCheck, UserPlus } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { VerifiedBadge } from '@/components/dashboard/VerificationBanner';
import { useFollowing } from '@/components/social/Following';
import { useConfirmUnfollow } from '@/components/social/UnfollowConfirm';

export type ConnectionRow = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  headline: string | null;
  universityCode: string | null;
  exchangeCountry?: string | null;
  isSelf: boolean;
  following: boolean;
  requested: boolean;
  canFollow: boolean;
};

export function ConnectionsList({
  nickname,
  type,
  onSelectUser,
}: {
  nickname: string;
  type: 'followers' | 'following';
  onSelectUser?: (targetNickname: string) => void;
}) {
  const t = useT();
  const [users, setUsers] = useState<ConnectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setForbidden(false);
    setError(null);
    fetch(
      `/api/users/${encodeURIComponent(nickname)}/connections?type=${type}&limit=50`,
      { signal: controller.signal, cache: 'no-store' },
    )
      .then(async (res) => {
        if (res.status === 403) {
          setForbidden(true);
          return null;
        }
        if (!res.ok) throw new Error('failed');
        return (await res.json()) as { users: ConnectionRow[] };
      })
      .then((data) => {
        if (data) setUsers(data.users ?? []);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError('errors.generic');
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [nickname, type]);

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center">
        <Lock className="h-6 w-6 text-fg-subtle" aria-hidden="true" />
        <p className="max-w-xs text-sm text-fg-muted">{t('profile.connectionsMutualOnly')}</p>
      </div>
    );
  }

  if (error) {
    return <p className="py-8 text-center text-sm text-danger-fg">{t(error)}</p>;
  }

  if (users.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-fg-muted">
        {t(type === 'followers' ? 'profile.noFollowers' : 'profile.noFollowing')}
      </p>
    );
  }

  const { requestConfirm, confirmDialog } = useConfirmUnfollow();

  return (
    <>
      <ul className="space-y-1">
        {users.map((u) => (
          <ConnectionItem
            key={u.id}
            user={u}
            onSelectUser={onSelectUser}
            requestConfirm={requestConfirm}
          />
        ))}
      </ul>
      {confirmDialog}
    </>
  );
}

function ConnectionItem({
  user,
  onSelectUser,
  requestConfirm,
}: {
  user: ConnectionRow;
  onSelectUser?: (nickname: string) => void;
  requestConfirm: ReturnType<typeof useConfirmUnfollow>['requestConfirm'];
}) {
  const t = useT();
  const toast = useToast();
  const shared = useFollowing();
  const [following, setFollowing] = useState(user.following);
  const [requested, setRequested] = useState(user.requested);
  const [busy, setBusy] = useState(false);

  const removable = following || requested;

  async function performToggle(wasRemovable: boolean) {
    setBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(user.nickname)}/follow`, {
        method: wasRemovable ? 'DELETE' : 'POST',
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'errors.generic');
      setFollowing(Boolean(body.following));
      setRequested(Boolean(body.requested));
      shared?.setFollowing(user.nickname, Boolean(body.following));
      if (!wasRemovable && body.requested) {
        toast.success(t('publicProfile.requestSent', { nickname: user.nickname }));
      }
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : 'errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  function toggleFollow() {
    if (busy || (!removable && !user.canFollow)) return;
    if (removable) {
      requestConfirm(
        { nickname: user.nickname, mode: following ? 'unfollow' : 'cancelRequest' },
        () => performToggle(true),
      );
      return;
    }
    void performToggle(false);
  }

  return (
    <li className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-surface-muted">
      <Link
        href={`/u/${encodeURIComponent(user.nickname)}`}
        onClick={(e) => {
          if (onSelectUser) {
            e.preventDefault();
            onSelectUser(user.nickname);
          }
        }}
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
          {(user.universityCode || user.headline) && (
            <p className="truncate text-2xs text-fg-muted">
              {[user.universityCode, user.headline].filter(Boolean).join(' · ')}
            </p>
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
