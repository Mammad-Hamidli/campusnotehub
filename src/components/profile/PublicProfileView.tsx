'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BackLink } from '@/components/ui/BackLink';
import { CalendarDays, Clock, GraduationCap, Heart, LayoutGrid, Lock, MapPin, MessageCircle, MessageSquare, Pencil, UserCheck, UserPlus } from 'lucide-react';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { formatDate } from '@/lib/i18n/dates';
import { useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { VerifiedBadge } from '@/components/dashboard/VerificationBanner';
import { type Post } from '@/components/dashboard/PostCard';
import { toPost, type ApiPost } from '@/components/dashboard/postMapping';
import type { PublicProfile } from '@/lib/profile/public';
import { cleanProfilePart } from '@/lib/profile/format';
import { fetchWithSwr } from '@/lib/cache/client-swr';
import { FollowingBadge, useFollowing } from '@/components/social/Following';
import { useConfirmUnfollow } from '@/components/social/UnfollowConfirm';
import { ConnectionsModal } from './ConnectionsModal';
import { AvatarLightbox } from './AvatarLightbox';
import { ProfilePostsGrid } from './ProfilePostsGrid';
import { ProfileCommentsList, type ProfileCommentActivityItem } from './ProfileActivityList';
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
  const [activeTab, setActiveTab] = useState<'posts' | 'comments' | 'likes'>('posts');
  const [comments, setComments] = useState<ProfileCommentActivityItem[] | null>(null);
  const [likes, setLikes] = useState<Post[] | null>(null);
  const [connectionsModal, setConnectionsModal] = useState<'followers' | 'following' | null>(null);
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [hasLikedAvatar, setHasLikedAvatar] = useState(profile.viewer.hasLikedAvatar);

  const canShowComments = Boolean(profile.viewer.isSelf || profile.activity?.showComments);
  const canShowLikes = Boolean(profile.viewer.isSelf || profile.activity?.showLikedPosts);
  const hasActivityTabs = canShowComments || canShowLikes;

  useEffect(() => {
    setActiveTab('posts');
    setComments(null);
    setLikes(null);
  }, [profile.id]);

  const cacheScope = viewerId ? (`user:${viewerId}` as const) : ('public' as const);

  useEffect(() => {
    if (!canShowComments || activeTab !== 'comments') return;
    let active = true;
    fetchWithSwr<ProfileCommentActivityItem[]>({
      key: `profile:activity:comments:${profile.nickname.toLowerCase()}`,
      scope: cacheScope,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/users/${encodeURIComponent(profile.nickname)}/activity?tab=comments`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { comments?: ProfileCommentActivityItem[] };
        return body.comments ?? [];
      },
      onUpdate: (items) => {
        if (active) setComments(items);
      },
    })
      .then((items) => {
        if (active) setComments(items);
      })
      .catch(() => {
        if (active) setComments((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [activeTab, canShowComments, profile.nickname, cacheScope]);

  useEffect(() => {
    if (!canShowLikes || activeTab !== 'likes') return;
    let active = true;
    fetchWithSwr<Post[]>({
      key: `profile:activity:likes:${profile.nickname.toLowerCase()}`,
      scope: cacheScope,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/users/${encodeURIComponent(profile.nickname)}/activity?tab=likes`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { posts?: ApiPost[] };
        return (body.posts ?? []).map(toPost);
      },
      onUpdate: (items) => {
        if (active) setLikes(items);
      },
    })
      .then((items) => {
        if (active) setLikes(items);
      })
      .catch(() => {
        if (active) setLikes((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [activeTab, canShowLikes, profile.nickname, cacheScope]);

  useEffect(() => {
    let active = true;
    fetchWithSwr<Post[]>({
      key: `profile:posts:${profile.id}`,
      scope: cacheScope,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/feed?authorId=${encodeURIComponent(profile.id)}&limit=20`);
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { posts?: ApiPost[] };
        return (body.posts ?? []).map(toPost);
      },
      onUpdate: (items) => {
        if (active) setPosts(items);
      },
    })
      .then((items) => {
        if (active) setPosts(items);
      })
      .catch(() => {
        if (active) setPosts((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [profile.id, cacheScope]);

  useEffect(() => {
    setHasLikedAvatar(profile.viewer.hasLikedAvatar);
  }, [profile.id, profile.viewer.hasLikedAvatar]);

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
    <div className={embedded ? 'w-full' : 'mx-auto w-full max-w-5xl px-0 pb-8 pt-[calc(env(safe-area-inset-top,0px)+1rem)] sm:px-4'}>
      {!embedded && (
        <div className="px-3 sm:px-0">
          <BackLink fallbackHref={signedIn ? '/dashboard' : '/'} />
        </div>
      )}

      <header className={`${embedded ? '' : 'mt-3 border-y border-edge bg-surface sm:rounded-2xl sm:border'} overflow-hidden`}>
        {/* Cover banner with warm golden gradient fallback */}
        <div className="relative h-24 overflow-hidden bg-gradient-to-r from-mark/35 via-surface-muted to-accent/15 sm:h-32">
          {profile.coverUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={profile.coverUrl}
              alt=""
              className="h-full w-full object-cover"
            />
          )}
        </div>

        <div className="px-4 pb-5 pt-3 sm:px-5">
          {/* Avatar row kept clear of stats so nothing crowds on narrow phones */}
          <div className="flex items-end justify-between gap-4">
            {profile.avatarUrl ? (
              <button
                type="button"
                onClick={() => setAvatarLightboxOpen(true)}
                aria-label={t('profile.avatar.view')}
                className="relative z-10 -mt-14 shrink-0 rounded-full bg-surface p-1 shadow-xs transition hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <UserAvatar
                  nickname={profile.nickname}
                  src={profile.avatarUrl}
                  verified={profile.isVerified}
                  size="xl"
                  verifiedLabel={t('profile.verified')}
                />
              </button>
            ) : (
              <span className="relative z-10 -mt-14 shrink-0 rounded-full bg-surface p-1 shadow-xs">
                <UserAvatar
                  nickname={profile.nickname}
                  src={profile.avatarUrl}
                  verified={profile.isVerified}
                  size="xl"
                  verifiedLabel={t('profile.verified')}
                />
              </span>
            )}
          </div>

          <dl className="mt-4 grid grid-cols-4 divide-x divide-edge rounded-2xl border border-edge bg-surface-muted/40 py-2 text-center">
            <div className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1">
              <dt className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.posts')}</dt>
              <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{profile.counts.posts}</dd>
            </div>
            <div className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1">
              <dt className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.notes')}</dt>
              <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{profile.counts.notes}</dd>
            </div>
            {profile.viewer.canViewConnections ? (
              <>
                <button
                  type="button"
                  onClick={() => openConnections('followers')}
                  className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1 transition hover:bg-surface-muted"
                >
                  <dt className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.followers')}</dt>
                  <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{followers}</dd>
                </button>
                <button
                  type="button"
                  onClick={() => openConnections('following')}
                  className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1 transition hover:bg-surface-muted"
                >
                  <dt className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.following')}</dt>
                  <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{profile.counts.following}</dd>
                </button>
              </>
            ) : (
              <>
                <div
                  title={t('profile.connectionsMutualOnly')}
                  className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1 opacity-75"
                >
                  <dt className="inline-flex max-w-full items-center justify-center gap-0.5 text-xs font-medium text-fg-muted">
                    <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t('profile.stats.followers')}</span>
                  </dt>
                  <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{followers}</dd>
                </div>
                <div
                  title={t('profile.connectionsMutualOnly')}
                  className="flex min-w-0 flex-col-reverse items-center justify-center gap-0.5 px-1.5 py-1 opacity-75"
                >
                  <dt className="inline-flex max-w-full items-center justify-center gap-0.5 text-xs font-medium text-fg-muted">
                    <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t('profile.stats.following')}</span>
                  </dt>
                  <dd className="text-base font-bold tabular-nums text-fg sm:text-lg">{profile.counts.following}</dd>
                </div>
              </>
            )}
          </dl>

          <h1 className="mt-3 flex flex-wrap items-center gap-1.5 text-lg font-bold tracking-tight text-fg sm:text-xl">
            @{profile.nickname}
            <VerifiedBadge verified={profile.isVerified} />
            <ExchangeBadge countryCode={profile.exchangeCountry} />
            {!profile.viewer.isSelf && <FollowingBadge nickname={profile.nickname} />}
          </h1>
          {cleanProfilePart(profile.fullName) && (
            <p className="text-sm font-medium text-fg-muted">{cleanProfilePart(profile.fullName)}</p>
          )}
          {cleanProfilePart(profile.headline) && (
            <p className="mt-1 text-sm text-fg">{cleanProfilePart(profile.headline)}</p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-2xs text-fg-muted">
            {cleanProfilePart(profile.university?.name) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 font-medium">
                <GraduationCap className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
                {cleanProfilePart(profile.university?.name)}
                {cleanProfilePart(profile.facultyLabel) ? ` · ${cleanProfilePart(profile.facultyLabel)}` : ''}
              </span>
            )}
            {!cleanProfilePart(profile.university?.name) && cleanProfilePart(profile.facultyLabel) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 font-medium">
                <GraduationCap className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
                {cleanProfilePart(profile.facultyLabel)}
              </span>
            )}
            {cleanProfilePart(profile.locationCity) && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 font-medium">
                <MapPin className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
                {cleanProfilePart(profile.locationCity)}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 font-medium">
              <CalendarDays className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
              {t('publicProfile.joined', { date: joined })}
            </span>
          </div>

          {profile.bio && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-fg">{profile.bio}</p>}

          <div className="mt-4">
            {profile.viewer.isSelf ? (
              <Link href="/profile" className="btn-secondary h-9 w-full text-xs font-semibold sm:w-auto">
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                {t('profile.edit')}
              </Link>
            ) : (
              <div className="flex items-center gap-2">
                <div className="flex-1">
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
                      className="btn-secondary h-9 flex-1 text-xs font-semibold"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      {t('profile.message')}
                    </button>
                  ) : (
                    <Link
                      href={`/dashboard?tab=messages&peer=${encodeURIComponent(profile.id)}`}
                      className="btn-secondary h-9 flex-1 text-xs font-semibold"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      {t('profile.message')}
                    </Link>
                  )
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <section className={`${embedded ? 'px-4 pb-5' : ''} mt-4 space-y-3`} aria-labelledby="profile-posts">
        <h2 id="profile-posts" className="sr-only">
          {t('publicProfile.posts')}
        </h2>

        {hasActivityTabs && (
          <div role="tablist" aria-label={t('publicProfile.posts')} className="card flex gap-1 p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'posts'}
              onClick={() => setActiveTab('posts')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition ${
                activeTab === 'posts'
                  ? 'bg-mark text-mark-fg shadow-xs'
                  : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('profile.tabs.posts')}</span>
            </button>
            {canShowComments && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'comments'}
                onClick={() => setActiveTab('comments')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition ${
                  activeTab === 'comments'
                    ? 'bg-mark text-mark-fg shadow-xs'
                    : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('profile.tabs.comments')}</span>
              </button>
            )}
            {canShowLikes && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'likes'}
                onClick={() => setActiveTab('likes')}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition ${
                  activeTab === 'likes'
                    ? 'bg-mark text-mark-fg shadow-xs'
                    : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
                }`}
              >
                <Heart className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('profile.tabs.likes')}</span>
              </button>
            )}
          </div>
        )}

        {activeTab === 'comments' && canShowComments ? (
          <ProfileCommentsList items={comments} emptyText={t('profile.activity.emptyComments')} />
        ) : activeTab === 'likes' && canShowLikes ? (
          <ProfilePostsGrid
            posts={likes}
            viewerId={viewerId}
            readOnly={!signedIn || viewOnly}
            emptyText={t('profile.activity.emptyLikes')}
            onOpenProfile={onOpenProfile}
          />
        ) : (
          <ProfilePostsGrid
            posts={posts}
            viewerId={viewerId}
            readOnly={!signedIn || viewOnly}
            emptyText={t('publicProfile.noPosts')}
            onOpenProfile={onOpenProfile}
            onDeleted={(id) => setPosts((prev) => prev?.filter((p) => p.id !== id) ?? prev)}
          />
        )}
      </section>

      <ConnectionsModal
        nickname={profile.nickname}
        type={connectionsModal}
        onClose={() => setConnectionsModal(null)}
        onSelectUser={onOpenProfile}
      />

      <AvatarLightbox
        open={avatarLightboxOpen}
        onClose={() => setAvatarLightboxOpen(false)}
        nickname={profile.nickname}
        avatarUrl={profile.avatarUrl}
        isSelf={profile.viewer.isSelf}
        signedIn={signedIn}
        viewOnly={viewOnly}
        initialLiked={hasLikedAvatar}
        likesCount={profile.avatarLikesCount}
        onLikedChange={setHasLikedAvatar}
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
  const { requestConfirm, confirmDialog } = useConfirmUnfollow();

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
      <Link href={`/login?next=${encodeURIComponent(`/u/${nickname}`)}`} className="btn-primary h-9 w-full text-xs font-semibold">
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('publicProfile.follow')}
      </Link>
    );
  }

  // Unfinished quick-login profile: following is one of the interactions it
  // unlocks, so point at the way out rather than a dead button.
  if (viewOnly) {
    return (
      <Link href="/onboarding" className="btn-secondary h-9 w-full text-xs font-semibold" title={t('onboarding.finishToJoin')}>
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        {t('publicProfile.follow')}
      </Link>
    );
  }

  async function performToggle(asking: boolean, wasFollowing: boolean) {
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

  function toggle() {
    const asking = !following && !requested;
    const wasFollowing = following;
    if (!asking) {
      requestConfirm(
        { nickname, mode: wasFollowing ? 'unfollow' : 'cancelRequest' },
        () => performToggle(false, wasFollowing),
      );
      return;
    }
    void performToggle(true, wasFollowing);
  }

  const label = following ? 'publicProfile.following' : requested ? 'publicProfile.requested' : 'publicProfile.follow';

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        // A frozen account may still UNfollow or withdraw; it just cannot ask anyone new.
        disabled={busy || (!canFollow && !following && !requested)}
        aria-pressed={following || requested}
        title={requested ? t('publicProfile.requestedHint') : undefined}
        className={`${following || requested ? 'btn-secondary' : 'btn-primary'} h-9 w-full text-xs font-semibold`}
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
      {confirmDialog}
    </>
  );
}
