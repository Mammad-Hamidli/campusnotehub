'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  BadgeCheck,
  Bookmark,
  Camera,
  Check,
  ExternalLink,
  Eye,
  Globe,
  GraduationCap,
  HardDrive,
  Heart,
  LayoutDashboard,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  MoreVertical,
  Pencil,
  Settings,
  ShieldAlert,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { LOCALES, LOCALE_META, type Locale } from '@/lib/i18n/dictionaries';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { formatAge } from '@/lib/i18n/dates';
import { BackLink } from '@/components/ui/BackLink';
import { ExchangeBadge } from '@/components/ui/ExchangeBadge';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/Menu';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { UserRole } from '@/lib/enums';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { CreatorHandle, type CreatorStats } from '@/components/notes/CreatorHandle';
import { cleanProfilePart, joinProfileParts } from '@/lib/profile/format';
import { IMAGE_ACCEPT_ATTRIBUTE } from '@/lib/media/constants';
import { uploadImage } from '@/lib/media/browser-upload';
import { fetchWithSwr, seedClientCache } from '@/lib/cache/client-swr';
import type { Post } from '@/components/dashboard/PostCard';
import { toPost, type ApiPost } from '@/components/dashboard/postMapping';
import { AvatarUploader } from './AvatarUploader';
import { ConnectionsModal } from './ConnectionsModal';
import { ImageCropModal } from './ImageCropModal';
import { ProfilePostsGrid } from './ProfilePostsGrid';
import { ProfileCommentsList, type ProfileCommentActivityItem } from './ProfileActivityList';
import { CacheManagerModal } from './CacheManagerModal';

type Me = {
  id: string;
  fullName: string;
  nickname: string;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  avatarLikesCount?: number;
  coverUrl?: string | null;
  headline: string | null;
  bio: string | null;
  locale: string;
  role: string;
  verificationStatus: string;
  isVerified: boolean;
  verifiedAt: string | null;
  graduationYear: number | null;
  graduationMonth: number | null;
  createdAt: string;
  initials: string;
  showRealName: string;
  showEmail: string;
  showPhone: string;
  showProfileViews?: boolean;
  showLikedPosts?: boolean;
  showComments?: boolean;
  exchangeCountry?: string | null;
  exchangeUniversity?: string | null;
  university: { code: string; nameEn: string; city: string | null } | null;
  faculty: { nameEn: string } | null;
  facultyLabel?: string | null;
  _count: { posts: number; notes: number; followers: number; following: number };
  creatorStats: CreatorStats | null;
};

type ProfileViewerItem = {
  id: string;
  viewerId: string;
  nickname: string;
  avatarUrl: string | null;
  isVerified: boolean;
  exchangeCountry: string | null;
  lastViewedAt: string;
  count: number;
};

const COVER_UPLOAD_MAX_SIDE = 1500;

const THEME_OPTIONS: { value: ThemePreference; icon: typeof Sun; labelKey: string }[] = [
  { value: 'light', icon: Sun, labelKey: 'settings.theme.light' },
  { value: 'dark', icon: Moon, labelKey: 'settings.theme.dark' },
  { value: 'system', icon: Monitor, labelKey: 'settings.theme.system' },
];

function ProfileMoreMenu({ role, onOpenSaved }: { role: string; onOpenSaved?: () => void }) {
  const { locale, setLocale, t } = useLocale();
  const { preference, setPreference } = useTheme();
  const isStaff = role === UserRole.ADMIN || role === UserRole.MODERATOR;

  return (
    <Menu
      label={t('a11y.openMenu')}
      align="end"
      placement="bottom"
      width="w-60"
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          data-menu-trigger
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={t('a11y.openMenu')}
          title={t('a11y.openMenu')}
          className="btn-ghost h-9 w-9 p-0"
        >
          <MoreVertical className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
    >
      {({ close }) => (
        <>
          {onOpenSaved ? (
            <MenuItem
              icon={<Bookmark className="h-4 w-4" />}
              onSelect={() => {
                close();
                onOpenSaved();
              }}
            >
              {t('nav.saved')}
            </MenuItem>
          ) : (
            <MenuItem href="/dashboard?tab=saved" icon={<Bookmark className="h-4 w-4" />} onSelect={close}>
              {t('nav.saved')}
            </MenuItem>
          )}
          <MenuItem href="/settings" icon={<Settings className="h-4 w-4" />} onSelect={close}>
            {t('nav.settings')}
          </MenuItem>
          {isStaff && (
            <MenuItem href="/admin" icon={<LayoutDashboard className="h-4 w-4" />} onSelect={close}>
              {t('nav.backToAdmin')}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuLabel>{t('settings.theme.label')}</MenuLabel>
          {THEME_OPTIONS.map(({ value, icon: Icon, labelKey }) => (
            <MenuItem
              key={value}
              selected={preference === value}
              icon={<Icon className="h-4 w-4" />}
              onSelect={() => {
                setPreference(value);
                close();
              }}
              trailing={
                preference === value ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                ) : null
              }
            >
              {t(labelKey)}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuLabel>{t('nav.language')}</MenuLabel>
          {LOCALES.map((code: Locale) => (
            <MenuItem
              key={code}
              selected={code === locale}
              onSelect={() => {
                setLocale(code);
                close();
              }}
              trailing={
                code === locale ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                ) : null
              }
            >
              <span lang={code}>{LOCALE_META[code].native}</span>
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem
            href="/logout"
            reloadDocument
            icon={<LogOut className="h-4 w-4" />}
            onSelect={close}
            tone="danger"
          >
            {t('nav.logout')}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

type ProfileTab = 'posts' | 'comments' | 'likes' | 'views' | 'about';

export function ProfileView({
  embedded = false,
  viewerId,
  onOpenProfile,
  onOpenSaved,
}: {
  embedded?: boolean;
  viewerId?: string;
  onOpenProfile?: (nickname: string) => void;
  onOpenSaved?: () => void;
} = {}) {
  const t = useT();
  const { locale } = useLocale();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [myPosts, setMyPosts] = useState<Post[] | null>(null);
  const [connectionsModal, setConnectionsModal] = useState<'followers' | 'following' | null>(null);

  const coverInput = useRef<HTMLInputElement>(null);
  const [coverCropFile, setCoverCropFile] = useState<File | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);

  const [views, setViews] = useState<ProfileViewerItem[] | null>(null);
  const [viewsCursor, setViewsCursor] = useState<string | null>(null);
  const [viewsLoadingMore, setViewsLoadingMore] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [myComments, setMyComments] = useState<ProfileCommentActivityItem[] | null>(null);
  const [myLikes, setMyLikes] = useState<Post[] | null>(null);
  const [activityPrivacyBusy, setActivityPrivacyBusy] = useState<'comments' | 'likes' | null>(null);
  const [cacheModalOpen, setCacheModalOpen] = useState(false);

  useEffect(() => {
    if (!me?.id || !me?.nickname || activeTab !== 'comments') return;
    let active = true;
    fetchWithSwr<ProfileCommentActivityItem[]>({
      key: `profile:activity:comments:${me.nickname.toLowerCase()}`,
      scope: `user:${me.id}`,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/users/${encodeURIComponent(me.nickname)}/activity?tab=comments`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { comments?: ProfileCommentActivityItem[] };
        return body.comments ?? [];
      },
      onUpdate: (items) => {
        if (active) setMyComments(items);
      },
    })
      .then((items) => {
        if (active) setMyComments(items);
      })
      .catch(() => {
        if (active) setMyComments((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [activeTab, me?.id, me?.nickname]);

  useEffect(() => {
    if (!me?.id || !me?.nickname || activeTab !== 'likes') return;
    let active = true;
    fetchWithSwr<Post[]>({
      key: `profile:activity:likes:${me.nickname.toLowerCase()}`,
      scope: `user:${me.id}`,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/users/${encodeURIComponent(me.nickname)}/activity?tab=likes`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { posts?: ApiPost[] };
        return (body.posts ?? []).map(toPost);
      },
      onUpdate: (items) => {
        if (active) setMyLikes(items);
      },
    })
      .then((items) => {
        if (active) setMyLikes(items);
      })
      .catch(() => {
        if (active) setMyLikes((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [activeTab, me?.id, me?.nickname]);

  async function toggleActivityVisibility(kind: 'comments' | 'likes', next: boolean) {
    if (!me || activityPrivacyBusy) return;
    setActivityPrivacyBusy(kind);
    const field = kind === 'comments' ? 'showComments' : 'showLikedPosts';
    const prevValue = Boolean(me[field]);
    setMe((curr) => (curr ? { ...curr, [field]: next } : curr));
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [field]: next }),
      });
      if (!res.ok) throw new Error('failed');
      setMe((curr) => {
        if (!curr) return curr;
        const updated = { ...curr, [field]: next };
        seedClientCache(`profile:me:${updated.id}`, updated, `user:${updated.id}`);
        return updated;
      });
      toast.success(t(next ? 'profile.activity.publicVisible' : 'profile.activity.onlyYou'));
    } catch {
      setMe((curr) => (curr ? { ...curr, [field]: prevValue } : curr));
      toast.error(t('errors.generic'));
    } finally {
      setActivityPrivacyBusy(null);
    }
  }

  useEffect(() => {
    let active = true;
    fetchWithSwr<Me>({
      key: 'profile:me',
      scope: viewerId ? `user:${viewerId}` : 'user:me',
      persist: Boolean(viewerId),
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/me');
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? 'errors.generic');
        return body.user as Me;
      },
      onUpdate: (user) => {
        if (active) setMe(user);
      },
    })
      .then((user) => {
        if (active) setMe(user);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [viewerId]);

  const meId = me?.id ?? null;

  useEffect(() => {
    if (!meId) return;
    let active = true;
    const controller = new AbortController();
    fetchWithSwr<Post[]>({
      key: `profile:posts:${meId}`,
      scope: `user:${meId}`,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/feed?authorId=${encodeURIComponent(meId)}&limit=20`, {
          signal: controller.signal,
        });
        const body = res.ok ? ((await res.json()) as { posts?: ApiPost[] }) : { posts: [] };
        return (body.posts ?? []).map(toPost);
      },
      onUpdate: (items) => {
        if (active) setMyPosts(items);
      },
    })
      .then((items) => {
        if (active) setMyPosts(items);
      })
      .catch((e: Error) => {
        if (active && e.name !== 'AbortError') setMyPosts([]);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [meId]);

  useEffect(() => {
    if (!meId || activeTab !== 'views') return;
    let active = true;
    fetchWithSwr<{ views: ProfileViewerItem[]; nextCursor: string | null }>({
      key: 'profile:views',
      scope: `user:${meId}`,
      ttlMs: 2 * 60_000,
      swrMs: 15 * 60_000,
      fetcher: async () => {
        const res = await fetch('/api/me/profile-views?limit=10', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { views?: ProfileViewerItem[]; nextCursor?: string | null };
        return { views: data.views ?? [], nextCursor: data.nextCursor ?? null };
      },
      onUpdate: (data) => {
        if (active) {
          setViews(data.views);
          setViewsCursor(data.nextCursor);
        }
      },
    })
      .then((data) => {
        if (active) {
          setViews(data.views);
          setViewsCursor(data.nextCursor);
        }
      })
      .catch(() => {
        if (active) setViews((curr) => curr ?? []);
      });
    return () => {
      active = false;
    };
  }, [meId, activeTab]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#profile-views') {
      setActiveTab('views');
    }
  }, []);

  async function uploadCroppedCover(file: File) {
    setCoverCropFile(null);
    setCoverBusy(true);
    try {
      const { coverUrl } = await uploadImage<{ coverUrl: string }>(
        '/api/me/cover',
        file,
        COVER_UPLOAD_MAX_SIDE,
      );
      setMe((prev) => (prev ? { ...prev, coverUrl } : prev));
      toast.success(t('profile.cover.updated'));
    } catch (cause) {
      toast.error(t(cause instanceof Error ? cause.message : 'feed.image.errors.uploadFailed'));
    } finally {
      setCoverBusy(false);
    }
  }

  async function removeCover() {
    const confirmed = await confirm({
      title: t('profile.cover.removeTitle'),
      body: t('profile.cover.removeBody'),
      confirmLabel: t('profile.cover.remove'),
    });
    if (!confirmed) return;

    setCoverBusy(true);
    try {
      const res = await fetch('/api/me/cover', { method: 'DELETE' });
      if (!res.ok) {
        toast.error(t('errors.generic'));
        return;
      }
      setMe((prev) => (prev ? { ...prev, coverUrl: null } : prev));
      toast.success(t('profile.cover.removed'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setCoverBusy(false);
    }
  }

  async function loadMoreViews() {
    if (!viewsCursor || viewsLoadingMore) return;
    setViewsLoadingMore(true);
    try {
      const res = await fetch(
        `/api/me/profile-views?limit=10&cursor=${encodeURIComponent(viewsCursor)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { views?: ProfileViewerItem[]; nextCursor?: string | null };
      setViews((prev) => [...(prev ?? []), ...(data.views ?? [])]);
      setViewsCursor(data.nextCursor ?? null);
    } finally {
      setViewsLoadingMore(false);
    }
  }

  async function toggleShowProfileViews(next: boolean) {
    if (!me || privacyBusy) return;
    const prev = me.showProfileViews !== false;
    setPrivacyBusy(true);
    setMe((curr) => (curr ? { ...curr, showProfileViews: next } : curr));
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showProfileViews: next }),
      });
      if (!res.ok) throw new Error('errors.generic');
      toast.success(t('profile.views.privacySaved'));
    } catch {
      setMe((curr) => (curr ? { ...curr, showProfileViews: prev } : curr));
      toast.error(t('errors.generic'));
    } finally {
      setPrivacyBusy(false);
    }
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-sm text-fg-muted">{t(error)}</p>
        <Link href="/login" className="btn-primary mt-4">
          {t('nav.login')}
        </Link>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-fg-subtle" aria-hidden="true" />
      </div>
    );
  }

  const graduation = me.graduationYear
    ? `${me.graduationYear}-${String(me.graduationMonth ?? 1).padStart(2, '0')}`
    : '—';

  const subtitle = joinProfileParts(
    [me.university?.code, me.university?.city, me.facultyLabel ?? me.faculty?.nameEn],
    ' · ',
    '—',
  );
  const resolvedFaculty = cleanProfilePart(me.facultyLabel) ?? cleanProfilePart(me.faculty?.nameEn) ?? '—';
  const resolvedUniversity =
    cleanProfilePart(me.exchangeUniversity) ??
    cleanProfilePart(me.university?.nameEn) ??
    cleanProfilePart(me.university?.code) ??
    '—';

  return (
    <div
      className={
        embedded
          ? 'w-full pb-6'
          : 'mx-auto w-full max-w-5xl px-0 pb-8 pt-[calc(env(safe-area-inset-top,0px)+1rem)] sm:px-4'
      }
    >
      <div className="mb-3 flex items-center justify-between gap-2 px-3 md:px-0">
        {embedded ? (
          <div className="flex min-w-0 items-center gap-1.5 px-1">
            <span className="truncate text-base font-bold tracking-tight text-fg">@{me.nickname}</span>
            {me.isVerified && (
              <BadgeCheck className="h-4 w-4 shrink-0 text-verified" aria-label={t('profile.verified')} />
            )}
          </div>
        ) : (
          <BackLink fallbackHref="/dashboard" />
        )}
        <ProfileMoreMenu role={me.role} onOpenSaved={onOpenSaved} />
      </div>

      {!me.isVerified && (
        <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 border-warn/40 bg-warn/10 p-4">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn-fg" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg">
                {me.verificationStatus === 'PROCESSING' || me.verificationStatus === 'NEEDS_REVIEW'
                  ? t('verification.prompt.reviewTitle')
                  : t('verification.prompt.title')}
              </p>
              <p className="mt-0.5 text-xs text-fg-muted">
                {me.verificationStatus === 'REJECTED'
                  ? t('verification.prompt.rejectedBody')
                  : me.verificationStatus === 'PROCESSING' || me.verificationStatus === 'NEEDS_REVIEW'
                    ? t('verification.prompt.reviewBody')
                    : t('verification.prompt.body')}
              </p>
            </div>
          </div>
          {me.verificationStatus !== 'PROCESSING' && me.verificationStatus !== 'NEEDS_REVIEW' && (
            <Link href="/settings?tab=verification" className="btn-primary shrink-0 text-xs">
              {t('verification.prompt.cta')}
            </Link>
          )}
        </div>
      )}

      <header className="overflow-hidden border-y border-edge bg-surface md:rounded-2xl md:border">
        {/* Cover banner with warm golden gradient fallback and owner controls */}
        <div className="relative h-24 overflow-hidden bg-gradient-to-r from-mark/35 via-surface-muted to-accent/15 sm:h-32">
          {me.coverUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={me.coverUrl} alt="" className="h-full w-full object-cover" />
          )}

          <input
            ref={coverInput}
            type="file"
            accept={IMAGE_ACCEPT_ATTRIBUTE}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) setCoverCropFile(file);
              e.currentTarget.value = '';
            }}
          />

          <div className="absolute right-3 top-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => coverInput.current?.click()}
              disabled={coverBusy}
              className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-2xs font-medium text-white backdrop-blur-xs transition hover:bg-black/75"
            >
              {coverBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t(me.coverUrl ? 'profile.cover.change' : 'profile.cover.upload')}
            </button>
            {me.coverUrl && (
              <button
                type="button"
                onClick={removeCover}
                disabled={coverBusy}
                aria-label={t('profile.cover.remove')}
                className="inline-flex items-center justify-center rounded-full bg-black/55 p-1.5 text-white backdrop-blur-xs transition hover:bg-black/75"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
          {/* Avatar row kept clear of stats so Change/Remove controls never crowd numbers */}
          <div className="flex items-end justify-between gap-3">
            <div className="-mt-12 shrink-0 rounded-full bg-surface p-1 shadow-xs">
              <AvatarUploader
                nickname={me.nickname}
                avatarUrl={me.avatarUrl}
                verified={me.isVerified}
                likesCount={me.avatarLikesCount ?? 0}
                onChange={(avatarUrl) =>
                  setMe((prev) => (prev ? { ...prev, avatarUrl, avatarLikesCount: 0 } : prev))
                }
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 divide-x divide-edge rounded-2xl border border-edge bg-surface-muted/40 py-2 text-center">
            <button
              type="button"
              onClick={() => setActiveTab('posts')}
              className="flex min-w-0 flex-col items-center justify-center gap-0.5 px-2 py-1 transition hover:bg-surface-muted"
            >
              <span className="text-base font-bold tabular-nums text-fg sm:text-lg">{me._count.posts}</span>
              <span className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.posts')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth >= 768) setConnectionsModal('followers');
                else router.push(`/u/${encodeURIComponent(me.nickname)}/connections?type=followers`);
              }}
              className="flex min-w-0 flex-col items-center justify-center gap-0.5 px-2 py-1 transition hover:bg-surface-muted"
            >
              <span className="text-base font-bold tabular-nums text-fg sm:text-lg">{me._count.followers}</span>
              <span className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.followers')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth >= 768) setConnectionsModal('following');
                else router.push(`/u/${encodeURIComponent(me.nickname)}/connections?type=following`);
              }}
              className="flex min-w-0 flex-col items-center justify-center gap-0.5 px-2 py-1 transition hover:bg-surface-muted"
            >
              <span className="text-base font-bold tabular-nums text-fg sm:text-lg">{me._count.following}</span>
              <span className="max-w-full truncate text-xs font-medium text-fg-muted">{t('profile.stats.following')}</span>
            </button>
          </div>

          <div className="mt-3 min-w-0">
            <h1 className="flex flex-wrap items-center gap-1.5 text-base font-bold tracking-tight text-fg sm:text-lg">
              <CreatorHandle nickname={me.nickname} stats={me.creatorStats} />
              {me.isVerified && (
                <BadgeCheck className="h-4 w-4 shrink-0 text-verified" aria-label={t('profile.verified')} />
              )}
              <ExchangeBadge countryCode={me.exchangeCountry} />
            </h1>
            {cleanProfilePart(me.headline) && (
              <p className="mt-0.5 text-sm font-medium text-fg">{cleanProfilePart(me.headline)}</p>
            )}
            {subtitle !== '—' && (
              <p className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5 text-2xs font-medium text-fg-muted">
                <GraduationCap className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden="true" />
                <span className="truncate">{subtitle}</span>
              </p>
            )}
            {cleanProfilePart(me.bio) && (
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-fg-muted">
                {cleanProfilePart(me.bio)}
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href="/settings" className="btn-secondary h-9 flex-1 text-xs font-semibold">
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              {t('profile.edit')}
            </Link>
            {onOpenSaved ? (
              <button type="button" onClick={onOpenSaved} className="btn-secondary h-9 flex-1 text-xs font-semibold">
                <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                {t('nav.saved')}
              </button>
            ) : (
              <Link href="/dashboard?tab=saved" className="btn-secondary h-9 flex-1 text-xs font-semibold">
                <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                {t('nav.saved')}
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCacheModalOpen(true)}
              aria-label={t('profile.cache.button')}
              title={t('profile.cache.button')}
              className="btn-secondary h-9 shrink-0 px-3 text-xs font-semibold"
            >
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('profile.cache.button')}</span>
            </button>
            <Link
              href={`/u/${encodeURIComponent(me.nickname)}`}
              aria-label={t('profile.viewPublic')}
              title={t('profile.viewPublic')}
              className="btn-secondary h-9 w-9 shrink-0 p-0"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <CacheManagerModal open={cacheModalOpen} onClose={() => setCacheModalOpen(false)} />

      <ImageCropModal
        file={coverCropFile}
        shape="rect"
        aspect={3}
        outputWidth={1500}
        outputHeight={500}
        title={t('profile.crop.coverTitle')}
        onCancel={() => setCoverCropFile(null)}
        onConfirm={uploadCroppedCover}
      />



      <ConnectionsModal
        nickname={me.nickname}
        type={connectionsModal}
        onClose={() => setConnectionsModal(null)}
      />

      {/* Profile tab switcher: Posts | Comments | Likes | Views | About */}
      <div
        role="tablist"
        aria-label={t('nav.profile')}
        className="card mt-3 flex gap-1 overflow-x-auto p-1 [scrollbar-width:none] sm:grid sm:grid-cols-5"
      >
        {(
          [
            { id: 'posts' as const, icon: LayoutGrid, label: t('profile.tabs.posts') },
            { id: 'comments' as const, icon: MessageSquare, label: t('profile.tabs.comments') },
            { id: 'likes' as const, icon: Heart, label: t('profile.tabs.likes') },
            { id: 'views' as const, icon: Eye, label: t('profile.tabs.views') },
            { id: 'about' as const, icon: User, label: t('profile.tabs.about') },
          ] as const
        ).map(({ id, icon: Icon, label }) => {
          const selected = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(id)}
              className={`flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition sm:shrink sm:px-2 ${
                selected ? 'bg-mark text-mark-fg shadow-xs' : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'posts' ? (
        <div className="mt-3">
          <ProfilePostsGrid
            posts={myPosts}
            viewerId={me.id}
            readOnly={false}
            emptyText={t('publicProfile.noPosts')}
            onOpenProfile={onOpenProfile}
            onDeleted={(id) => {
              setMyPosts((prev) => prev?.filter((p) => p.id !== id) ?? prev);
              setMe((prev) =>
                prev ? { ...prev, _count: { ...prev._count, posts: Math.max(0, prev._count.posts - 1) } } : prev,
              );
            }}
          />
        </div>
      ) : activeTab === 'comments' ? (
        <div className="mt-3 space-y-3">
          <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-fg-muted">
              {me.showComments ? (
                <Globe className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              ) : (
                <Lock className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
              )}
              <span className="truncate">
                {t(me.showComments ? 'profile.activity.publicVisible' : 'profile.activity.onlyYou')}
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-fg">
              <input
                type="checkbox"
                checked={Boolean(me.showComments)}
                disabled={activityPrivacyBusy === 'comments'}
                onChange={(e) => void toggleActivityVisibility('comments', e.target.checked)}
                className="h-4 w-4 rounded border-edge accent-accent"
              />
              <span>{t('profile.activity.toggleComments')}</span>
            </label>
          </div>
          <ProfileCommentsList items={myComments} emptyText={t('profile.activity.emptyComments')} />
        </div>
      ) : activeTab === 'likes' ? (
        <div className="mt-3 space-y-3">
          <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-fg-muted">
              {me.showLikedPosts ? (
                <Globe className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              ) : (
                <Lock className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
              )}
              <span className="truncate">
                {t(me.showLikedPosts ? 'profile.activity.publicVisible' : 'profile.activity.onlyYou')}
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-fg">
              <input
                type="checkbox"
                checked={Boolean(me.showLikedPosts)}
                disabled={activityPrivacyBusy === 'likes'}
                onChange={(e) => void toggleActivityVisibility('likes', e.target.checked)}
                className="h-4 w-4 rounded border-edge accent-accent"
              />
              <span>{t('profile.activity.toggleLikes')}</span>
            </label>
          </div>
          <ProfilePostsGrid
            posts={myLikes}
            viewerId={me.id}
            readOnly={false}
            emptyText={t('profile.activity.emptyLikes')}
            onOpenProfile={onOpenProfile}
          />
        </div>
      ) : activeTab === 'views' ? (
        <section id="profile-views" className="card mt-3 scroll-mt-20 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-fg">{t('profile.views.title')}</h2>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
              <input
                type="checkbox"
                checked={me.showProfileViews !== false}
                disabled={privacyBusy}
                onChange={(e) => void toggleShowProfileViews(e.target.checked)}
                className="h-4 w-4 rounded border-edge accent-accent"
              />
              <span>{t('profile.views.showMyViews')}</span>
            </label>
          </div>

          <p className="mt-1 text-2xs text-fg-subtle">{t('profile.views.hint')}</p>

          {views === null ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-fg-subtle" aria-hidden="true" />
            </div>
          ) : views.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted">{t('profile.views.empty')}</p>
          ) : (
            <>
              <ul className="mt-3 divide-y divide-edge">
                {views.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-3 py-2.5">
                    <Link
                      href={`/u/${encodeURIComponent(v.nickname)}`}
                      className="flex min-w-0 items-center gap-2.5 hover:opacity-85"
                    >
                      <UserAvatar
                        nickname={v.nickname}
                        src={v.avatarUrl}
                        verified={v.isVerified}
                        size="sm"
                        verifiedLabel={t('profile.verified')}
                      />
                      <span className="truncate text-sm font-medium text-fg">@{v.nickname}</span>
                      {v.isVerified && (
                        <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-verified" aria-label={t('profile.verified')} />
                      )}
                      <ExchangeBadge countryCode={v.exchangeCountry} />
                    </Link>
                    <span className="shrink-0 text-2xs text-fg-subtle">
                      {formatAge(v.lastViewedAt, locale, t, { absoluteAfterDays: 7 })}
                    </span>
                  </li>
                ))}
              </ul>
              {viewsCursor && (
                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreViews}
                    disabled={viewsLoadingMore}
                    className="btn-secondary text-xs"
                  >
                    {viewsLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                    {t('common.loadMore')}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        <div className="mt-3 space-y-3">
          <section className="card p-5">
            <h2 className="text-sm font-semibold text-fg">{t('profile.details')}</h2>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {([
                ['profile.stats.notes', String(me._count.notes)],
                ['profile.fields.fullName', cleanProfilePart(me.fullName) ?? '—'],
                ['profile.fields.email', me.email],
                ['profile.fields.phone', cleanProfilePart(me.phone) ?? '—'],
                ['profile.fields.university', resolvedUniversity],
                ['profile.fields.faculty', resolvedFaculty],
                ['profile.fields.graduation', graduation],
                ['profile.fields.role', me.role],
                ['profile.fields.joined', new Date(me.createdAt).toISOString().slice(0, 10)],
              ] as const).map(([labelKey, value]) => (
                <div key={labelKey} className="min-w-0">
                  <dt className="text-xs text-fg-subtle">{t(labelKey)}</dt>
                  <dd className="mt-0.5 break-words text-sm text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="card p-5">
            <h2 className="text-sm font-semibold text-fg">{t('profile.visibility')}</h2>
            <p className="mt-1 text-2xs text-fg-muted">{t('profile.visibilityHint')}</p>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
              {([
                ['profile.fields.fullName', me.showRealName],
                ['profile.fields.email', me.showEmail],
                ['profile.fields.phone', me.showPhone],
              ] as const).map(([labelKey, value]) => (
                <div key={labelKey}>
                  <dt className="text-xs text-fg-subtle">{t(labelKey)}</dt>
                  <dd className="mt-0.5 font-mono text-2xs text-fg-muted">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      )}
    </div>
  );
}
