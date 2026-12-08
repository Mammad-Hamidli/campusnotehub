'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BackLink } from '@/components/ui/BackLink';
import { CalendarDays, Clock, GraduationCap, Loader2, Lock, MapPin, MessageCircle, Pencil, UserCheck, UserPlus } from 'lucide-react';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { formatDate } from '@/lib/i18n/dates';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { VerifiedBadge } from '@/components/dashboard/VerificationBanner';
import { PostCard, type Post } from '@/components/dashboard/PostCard';
import { toPost, type ApiPost } from '@/components/dashboard/postMapping';
import type { PublicProfile } from '@/lib/profile/public';
import { FollowingBadge, useFollowing } from '@/components/social/Following';
import { ConnectionsModal } from './ConnectionsModal';
import type { ChatPeer } from '@/components/messages/MessagesPanel';

/**
 * Someone's profile: picture (with the verification ring), handle, name when
 * their privacy settings allow it, university, bio, counts, a follow button,
 * and their posts.
 *
 * The profile itself arrives server-rendered (see /u/[nickname]/page.tsx); only
 * the posts are fetched here, through the ordinary feed endpoint narrowed to
 * this author - so post visibility (public / university / followers) is
 * decided by the same audience rules as the dashboard feed.
 */
export function PublicProfileView({
  profile,
  viewerId,
  signedIn,
  viewOnly,
  embedded = false,
  onMessage,
  onOpenProfile,
}: {
  profile: PublicProfile;
  viewerId: string | null;
  signedIn: boolean;
  viewOnly: boolean;
  embedded?: boolean;
  onMessage?: (peer: ChatPeer) => void;
  onOpenProfile?: (nickname: string) => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const router = useRouter();
  const [followers, setFollowers] = useState(profile.counts.followers);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [connectionsModal, setConnectionsModal] = useState<'followers' | 'following' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/feed?authorId=${encodeURIComponent(profile.id)}&limit=20`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { posts: [] }))
      .then((body: { posts: ApiPost[] }) => setPosts(body.posts.map(toPost)))
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setPosts([]);
      });
    return () => controller.abort();
  }, [profile.id]);

  // Server-rendered, so a fixed zone: the server's clock is not the reader's.
  const joined = formatDate(profile.joinedAt, locale, 'monthYear', { timeZone: 'UTC' });

  function openConnections(type: 'followers' | 'following') {
    if (!profile.viewer.canViewConnections) return;
    if (window.innerWidth >= 768) {
      setConnectionsModal(type);
    } else {
      router.push(`/u/${encodeURIComponent(profile.nickname)}/connections?type=${type}`);
    }
  }

  return (
    <div className={embedded ? 'w-full' : 'mx-auto w-full max-w-3xl px-4 py-6 sm:px-6'}>
      {!embedded && <BackLink fallbackHref={signedIn ? '/dashboard' : '/'} />}

      <header className={`${embedded ? '' : 'card mt-3'} overflow-hidden`}>
        {/* A plain cover band, one step darker than the tile. */}
        <div className="h-24 bg-surface-inset sm:h-28" aria-hidden="true" />

        <div className="px-5 pb-5">
          <div className="-mt-12 flex flex-wrap items-end justify-between gap-3">
            <span className="rounded-full bg-surface p-1">
              <UserAvatar
                nickname={profile.nickname}
                src={profile.avatarUrl}
                verified={profile.isVerified}
                size="xl"
                verifiedLabel={t('profile.verified')}
              />
            </span>

            {profile.viewer.isSelf ? (
              <Link href="/profile" className="btn-secondary">
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                {t('profile.edit')}
              </Link>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {signedIn && !viewOnly && (
                  onMessage ? (
                    <button
                      type="button"
                      onClick={() =>
                        onMessage({
                          id: profile.id,
                          nickname: profile.nickname,
                          avatarUrl: profile.avatarUrl,
                          isVerified: profile.isVerified,
                          exchangeCountry: profile.exchangeCountry,
                        })
                      }
                      className="btn-secondary"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      {t('profile.message')}
                    </button>
                  ) : (
                    <Link
                      href={`/dashboard?tab=messages&peer=${encodeURIComponent(profile.id)}`}
                      className="btn-secondary"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      {t('profile.message')}
                    </Link>
                  )
                )}
                <FollowButton
                  nickname={profile.nickname}
                  initiallyFollowing={profile.viewer.isFollowing}
                  initiallyRequested={profile.viewer.requested}
                  canFollow={profile.viewer.canFollow}
                  signedIn={signedIn}
                  viewOnly={viewOnly}
                  onFollowers={setFollowers}
                />
              </div>
            )}
          </div>

          <h1 className="mt-3 flex flex-wrap items-center gap-1.5 text-xl font-bold tracking-tight text-fg">
            @{profile.nickname}
            <VerifiedBadge verified={profile.isVerified} />
            <ExchangeBadge countryCode={profile.exchangeCountry} />
            {!profile.viewer.isSelf && <FollowingBadge nickname={profile.nickname} />}
          </h1>
          {profile.fullName && <p className="text-sm font-medium text-fg-muted">{profile.fullName}</p>}
          {profile.headline && <p className="mt-1 text-sm text-fg">{profile.headline}</p>}

          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-subtle">
            {profile.university && (
              <span className="inline-flex items-center gap-1">
                <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                {profile.university.name}
              </span>
            )}
            {profile.locationCity && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                {profile.locationCity}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
              {t('publicProfile.joined', { date: joined })}
            </span>
          </p>

          {profile.bio && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-fg">{profile.bio}</p>}

          <dl className="mt-4 grid grid-cols-4 gap-2 border-t border-edge pt-4 text-center">
            <div className="flex min-w-0 flex-col-reverse">
              <dt className="truncate text-xs text-fg-subtle">{t('profile.stats.posts')}</dt>
              <dd className="text-lg font-bold tabular-nums text-fg">{profile.counts.posts}</dd>
            </div>
            <div className="flex min-w-0 flex-col-reverse">
              <dt className="truncate text-xs text-fg-subtle">{t('profile.stats.notes')}</dt>
              <dd className="text-lg font-bold tabular-nums text-fg">{profile.counts.notes}</dd>
            </div>
            {profile.viewer.canViewConnections ? (
              <>
                <button
                  type="button"
                  onClick={() => openConnections('followers')}
                  className="flex min-w-0 flex-col-reverse rounded-xl py-1 transition hover:bg-surface-muted"
                >
                  <dt className="truncate text-xs text-accent">{t('profile.stats.followers')}</dt>
                  <dd className="text-lg font-bold tabular-nums text-fg">{followers}</dd>
                </button>
                <button
                  type="button"
                  onClick={() => openConnections('following')}
                  className="flex min-w-0 flex-col-reverse rounded-xl py-1 transition hover:bg-surface-muted"
                >
                  <dt className="truncate text-xs text-accent">{t('profile.stats.following')}</dt>
                  <dd className="text-lg font-bold tabular-nums text-fg">{profile.counts.following}</dd>
                </button>
              </>
            ) : (
              <>
                <div
                  title={t('profile.connectionsMutualOnly')}
                  className="flex min-w-0 flex-col-reverse opacity-80"
                >
                  <dt className="inline-flex items-center justify-center gap-1 truncate text-xs text-fg-subtle">
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t('profile.stats.followers')}</span>
                  </dt>
                  <dd className="text-lg font-bold tabular-nums text-fg">{followers}</dd>
                </div>
                <div
                  title={t('profile.connectionsMutualOnly')}
                  className="flex min-w-0 flex-col-reverse opacity-80"
                >
                  <dt className="inline-flex items-center justify-center gap-1 truncate text-xs text-fg-subtle">
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t('profile.stats.following')}</span>
                  </dt>
                  <dd className="text-lg font-bold tabular-nums text-fg">{profile.counts.following}</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      </header>

      <section className={`${embedded ? 'px-5 pb-5' : ''} mt-5 space-y-4`} aria-labelledby="profile-posts">
        <h2 id="profile-posts" className="text-sm font-semibold text-fg">
          {t('publicProfile.posts')}
        </h2>
        {posts === null ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
          </div>
        ) : posts.length === 0 ? (
          <p className="card p-8 text-center text-sm text-fg-muted">{t('publicProfile.noPosts')}</p>
        ) : (
          posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              viewerId={viewerId}
              readOnly={!signedIn || viewOnly}
              onOpenProfile={onOpenProfile}
              onDeleted={(id) => setPosts((prev) => prev?.filter((p) => p.id !== id) ?? prev)}
            />
          ))
        )}
      </section>

      <ConnectionsModal
        nickname={profile.nickname}
        type={connectionsModal}
        onClose={() => setConnectionsModal(null)}
        onSelectUser={onOpenProfile}
      />
    </div>
  );
}

/**
 * Follow is a REQUEST: Follow -> Requested (tap again to withdraw) -> Following
 * once the other person accepts. The follower count moves only on unfollow,
 * and is then corrected by the server's number.
 */
function FollowButton({
  nickname,
  initiallyFollowing,
  initiallyRequested,
  canFollow,
  signedIn,
  viewOnly,
  onFollowers,
}: {
  nickname: string;
  initiallyFollowing: boolean;
  initiallyRequested: boolean;
  canFollow: boolean;
  signedIn: boolean;
  viewOnly: boolean;
  onFollowers: (count: number | ((prev: number) => number)) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [following, setFollowingLocal] = useState(initiallyFollowing);
  const [requested, setRequested] = useState(initiallyRequested);
  const [busy, setBusy] = useState(false);
  const shared = useFollowing();

  // Every "Following" badge on screen reads the shared set, so the button
  // writes through to it; the server-rendered value seeds it on first paint.
  const setFollowing = (value: boolean) => {
    setFollowingLocal(value);
    shared?.setFollowing(nickname, value);
  };
  useEffect(() => {
    shared?.setFollowing(nickname, initiallyFollowing);
    // Seed once per profile; later changes go through setFollowing above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nickname]);

  if (!signedIn) {
    return (
      <Link href={`/login?next=${encodeURIComponent(`/u/${nickname}`)}`} className="btn-primary">
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('publicProfile.follow')}
      </Link>
    );
  }

  // Unfinished quick-login profile: following is one of the interactions it
  // unlocks, so point at the way out rather than a dead button.
  if (viewOnly) {
    return (
      <Link href="/onboarding" className="btn-secondary" title={t('onboarding.finishToJoin')}>
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('publicProfile.follow')}
      </Link>
    );
  }

  async function toggle() {
    // Following or Requested: this tap undoes it. Otherwise it asks.
    const asking = !following && !requested;
    const wasFollowing = following;
    setBusy(true);
    if (asking) setRequested(true);
    else {
      setRequested(false);
      setFollowing(false);
      if (wasFollowing) onFollowers((c) => Math.max(0, c - 1));
    }
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(nickname)}/follow`, { method: asking ? 'POST' : 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'errors.generic');
      setFollowing(Boolean(body.following));
      setRequested(Boolean(body.requested));
      if (typeof body.followers === 'number') onFollowers(body.followers);
      if (asking && body.requested) toast.success(t('publicProfile.requestSent', { nickname }));
    } catch (error) {
      setFollowing(wasFollowing);
      setRequested(!asking && !wasFollowing);
      if (wasFollowing) onFollowers((c) => c + 1);
      toast.error(t(error instanceof Error ? error.message : 'errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  const label = following ? 'publicProfile.following' : requested ? 'publicProfile.requested' : 'publicProfile.follow';

  return (
    <button
      type="button"
      onClick={toggle}
      // A frozen account may still UNfollow or withdraw; it just cannot ask anyone new.
      disabled={busy || (!canFollow && !following && !requested)}
      aria-pressed={following || requested}
      title={requested ? t('publicProfile.requestedHint') : undefined}
      className={following || requested ? 'btn-secondary' : 'btn-primary'}
    >
      {following ? (
        <UserCheck className="h-4 w-4" aria-hidden="true" />
      ) : requested ? (
        <Clock className="h-4 w-4" aria-hidden="true" />
      ) : (
        <UserPlus className="h-4 w-4" aria-hidden="true" />
      )}
      {t(label)}
    </button>
  );
}
