'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  BookOpen,
  Bookmark,
  CalendarClock,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Mail,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Search,
  UserRoundSearch,
  type LucideIcon,
} from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/Menu';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { fetchWithSwr } from '@/lib/cache/client-swr';
import { useLiveNotifications } from '@/components/notifications/LiveNotifications';
import { UserRole } from '@/lib/enums';
import { MENTOR_DASHBOARD_PATH } from '@/lib/site';

export type DashboardTab = 'feed' | 'search' | 'notes' | 'saved' | 'mentors' | 'messages' | 'notifications' | 'profile';

type RankingData = {
  universities: { code: string; nameAz: string; nameEn: string; nameRu: string; count: number }[];
  topNoteSharers: { id: string; nickname: string; count: number }[];
};

function CommunityRankings() {
  const t = useT();
  const { locale } = useLocale();
  const [data, setData] = useState<RankingData | null>(null);

  useEffect(() => {
    let active = true;
    fetchWithSwr<RankingData>({
      key: 'dashboard:rankings',
      scope: 'public',
      ttlMs: 5 * 60_000,
      swrMs: 15 * 60_000,
      fetcher: async () => {
        const response = await fetch('/api/dashboard/rankings', { cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as RankingData;
      },
      onUpdate: (result) => { if (active) setData(result); },
    })
      .then((result) => { if (active && result) setData(result); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  if (!data) return null;
  const universityName = (u: RankingData['universities'][number]) =>
    locale === 'en' ? u.nameEn : locale === 'ru' ? u.nameRu : u.nameAz;
  // First place takes the highlighter; second and third a chalk disc.
  const medals = ['bg-mark text-mark-fg', 'bg-surface-inset text-fg', 'bg-surface-inset text-fg'];

  return (
    <div className="mt-6 space-y-5 border-t border-edge pt-5">
      <section aria-labelledby="university-ranking-title">
        <h2 id="university-ranking-title" className="px-3 text-xs font-medium text-fg-subtle">{t('dashboard.rankings.universities')}</h2>
        <ol className="mt-1 space-y-0.5">
          {data.universities.map((university, index) => (
            <li key={university.code} className="flex min-w-0 items-center gap-2 rounded-md px-3 py-1 text-xs">
              <span className="tabular w-4 shrink-0 text-right text-fg-subtle">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate text-fg-muted" title={universityName(university)}>{universityName(university)}</span>
              <span className="tabular shrink-0 font-medium text-fg">{university.count}</span>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="note-sharers-title">
        <h2 id="note-sharers-title" className="px-3 text-xs font-medium text-fg-subtle">{t('dashboard.rankings.noteSharers')}</h2>
        <ol className="mt-1 space-y-0.5">
          {data.topNoteSharers.map((user, index) => (
            <li key={user.id} className="flex min-w-0 items-center gap-2 rounded-md px-3 py-1 text-xs">
              <span role="img" aria-label={t('dashboard.rankings.rank', { rank: index + 1 })} className={`tabular flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold ${medals[index] ?? 'text-fg-subtle'}`}>{index + 1}</span>
              <Link href={`/u/${encodeURIComponent(user.nickname)}`} className="min-w-0 flex-1 truncate text-fg-muted hover:text-fg">@{user.nickname}</Link>
              <span className="tabular shrink-0 text-fg-subtle">{user.count}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/**
 * `shortKey`: the bottom tab bar's compact label, sized to fit a six-column 320px screen.
 */
const TABS: { tab: DashboardTab; icon: LucideIcon; labelKey: string; shortKey: string }[] = [
  { tab: 'feed', icon: MessagesSquare, labelKey: 'nav.feed', shortKey: 'nav.short.feed' },
  { tab: 'search', icon: Search, labelKey: 'nav.search', shortKey: 'nav.short.search' },
  { tab: 'notes', icon: BookOpen, labelKey: 'nav.notes', shortKey: 'nav.short.notes' },
  { tab: 'saved', icon: Bookmark, labelKey: 'nav.saved', shortKey: 'nav.short.saved' },
  { tab: 'mentors', icon: UserRoundSearch, labelKey: 'nav.mentors', shortKey: 'nav.short.mentors' },
  { tab: 'messages', icon: Mail, labelKey: 'nav.messages', shortKey: 'nav.short.messages' },
];

/** Secondary destinations rendered as in-shell tabs so they open instantly. */
const SECONDARY_TABS: { tab: DashboardTab; icon: LucideIcon; labelKey: string }[] = [
  { tab: 'notifications', icon: Bell, labelKey: 'nav.notifications' },
];

const RAIL_COLLAPSED_KEY = 'campusnotehub:sidebar-collapsed';

/**
 * Desktop rail open/closed, remembered per browser.
 *
 * Starts open and reads storage after mount, so the server render and the
 * first client render agree (no hydration mismatch).
 */
function useRailCollapsed() {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(RAIL_COLLAPSED_KEY) === '1');
    } catch {
      // Storage blocked: the rail just starts open.
    }
  }, []);

  const toggle = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RAIL_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Not persisted; still toggles for this page.
      }
      return next;
    });
  }, []);

  return [collapsed, toggle] as const;
}

/**
 * Dashboard rail.
 *
 * Was a slate-950 slab with a filled indigo active state and a gradient
 * avatar. Now it sits on the page canvas with a single right border, and the
 * active item is a subtle inset fill plus a 2px accent bar — readable in both
 * themes without inverting half the screen.
 */
export function Sidebar({
  active,
  onSelect,
  user,
  hideBottomBar = false,
}: {
  active: DashboardTab;
  onSelect: (tab: DashboardTab) => void;
  hideBottomBar?: boolean;
  user: {
    nickname: string;
    university: string;
    verified: boolean;
    initials: string;
    /** Profile picture; initials are drawn when it is missing. */
    avatarUrl?: string | null;
    isMentor?: boolean;
    /** Opens the "Mentor panel" link; see mentorConsole in /api/me. */
    mentorConsole?: boolean;
    /** The account's real role (from /api/me); staff get a way back to the panel. */
    role?: string;
  };
}) {
  const t = useT();
  const isStaff = user.role === UserRole.ADMIN || user.role === UserRole.MODERATOR;
  const [collapsed, toggleCollapsed] = useRailCollapsed();
  const live = useLiveNotifications();
  const pending = live.unread + live.followRequests;
  const messageBadge = live.messages.unread + live.messages.requests;
  const mentorLinks = user.mentorConsole
    ? [{ href: MENTOR_DASHBOARD_PATH, icon: GraduationCap, labelKey: 'nav.mentorPanel' }]
    : [];

  const select = (tab: DashboardTab) => {
    onSelect(tab);
  };

  /**
   * Rail rows. `compact` (collapsed rail) moves the label into the tooltip and
   * accessible name, and pins the count to the icon's corner.
   */
  const rowClass = (compact: boolean) =>
    `relative flex w-full items-center rounded-full text-md transition-colors duration-150 ${
      compact ? 'h-10 justify-center' : 'gap-3 px-3.5 py-2'
    }`;

  const countBadge = (count: number, label: string, compact: boolean) =>
    count > 0 && (
      <span
        className={`rounded-full bg-accent text-center font-semibold text-accent-fg ${
          compact
            ? 'absolute right-1 top-0.5 min-w-4 px-1 text-[0.625rem] leading-4'
            : 'ml-auto min-w-5 px-1.5 text-2xs leading-5'
        }`}
        aria-label={label}
      >
        {compact ? (count > 9 ? '9+' : count) : count > 99 ? '99+' : count}
      </span>
    );

  const renderTabs = (compact: boolean) => (
    <nav className="space-y-0.5" aria-label="Dashboard">
      {TABS.map(({ tab, icon: Icon, labelKey }) => {
        const isActive = tab === active;
        const badge = tab === 'messages' ? messageBadge : 0;
        return (
          <button
            key={tab}
            type="button"
            onClick={() => select(tab)}
            aria-current={isActive ? 'page' : undefined}
            aria-label={compact ? t(labelKey) : undefined}
            title={compact ? t(labelKey) : undefined}
            className={`${rowClass(compact)} ${
              isActive ? 'is-marked' : 'text-fg-muted hover:bg-fg/[0.05] hover:text-fg'
            }`}
          >
            <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden="true" />
            {!compact && <span className="min-w-0 truncate">{t(labelKey)}</span>}
            {countBadge(badge, t('messages.badge', { count: badge }), compact)}
          </button>
        );
      })}
    </nav>
  );

  const renderSecondary = (compact: boolean) => (
    <div className="space-y-0.5">
      {mentorLinks.map(({ href, icon: Icon, labelKey }) => (
        <Link
          key={href}
          href={href}
          aria-label={compact ? t(labelKey) : undefined}
          title={compact ? t(labelKey) : undefined}
          className={`${rowClass(compact)} text-fg-muted hover:bg-fg/[0.05] hover:text-fg`}
        >
          <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={1.75} aria-hidden="true" />
          {!compact && <span className="min-w-0 truncate">{t(labelKey)}</span>}
        </Link>
      ))}
      {SECONDARY_TABS.map(({ tab, icon: Icon, labelKey }) => {
        const isActive = tab === active;
        return (
          <button
            key={tab}
            type="button"
            onClick={() => select(tab)}
            aria-current={isActive ? 'page' : undefined}
            aria-label={compact ? t(labelKey) : undefined}
            title={compact ? t(labelKey) : undefined}
            className={`${rowClass(compact)} ${
              isActive ? 'is-marked' : 'text-fg-muted hover:bg-fg/[0.05] hover:text-fg'
            }`}
          >
            <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden="true" />
            {!compact && <span className="min-w-0 truncate">{t(labelKey)}</span>}
            {tab === 'notifications' &&
              countBadge(pending, t('notifications.unreadCount', { count: pending }), compact)}
          </button>
        );
      })}
    </div>
  );

  /**
   * Mobile tab bar. Five equal cells (grid, not flex):
   * Feed, Notes, Search (centered, slightly larger), Mentors, and Profile avatar
   * (links directly to /profile without opening a dropdown). No text labels.
   */
  const MOBILE_TABS: { tab: DashboardTab; icon: LucideIcon; labelKey: string; center?: boolean }[] = [
    { tab: 'feed', icon: MessagesSquare, labelKey: 'nav.feed' },
    { tab: 'notes', icon: BookOpen, labelKey: 'nav.notes' },
    { tab: 'search', icon: Search, labelKey: 'nav.search', center: true },
    { tab: 'mentors', icon: UserRoundSearch, labelKey: 'nav.mentors' },
  ];

  const tabBar = (
    <nav
      aria-label="Dashboard"
      data-tab-bar
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-edge bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_8px_rgba(0,0,0,0.04)] backdrop-blur-xl transition-transform duration-200 ease-out lg:hidden ${
        hideBottomBar ? 'pointer-events-none translate-y-full' : 'translate-y-0'
      }`}
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5 items-center gap-1 px-2 py-1.5">
        {MOBILE_TABS.map(({ tab, icon: Icon, labelKey, center }) => {
          const isActive = tab === active;
          return (
            <li key={tab} className="min-w-0">
              <button
                type="button"
                onClick={() => select(tab)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={t(labelKey)}
                title={t(labelKey)}
                className={`group relative flex h-12 w-full min-w-0 items-center justify-center rounded-2xl transition-all duration-150 active:scale-95 ${
                  isActive ? 'text-fg' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <span
                  className={`relative flex shrink-0 items-center justify-center rounded-full transition-all duration-150 ${
                    center ? 'h-10 w-14' : 'h-9 w-12'
                  } ${
                    isActive ? 'bg-mark text-mark-fg shadow-xs' : 'group-hover:bg-surface-muted'
                  }`}
                >
                  <Icon
                    className={center ? 'h-[1.65rem] w-[1.65rem]' : 'h-[1.45rem] w-[1.45rem]'}
                    strokeWidth={isActive ? 2.25 : 1.75}
                    aria-hidden="true"
                  />
                </span>
              </button>
            </li>
          );
        })}
        <li className="min-w-0">
          <button
            type="button"
            onClick={() => select('profile')}
            aria-current={active === 'profile' ? 'page' : undefined}
            aria-label={t('nav.profile')}
            title={t('nav.profile')}
            className="group relative flex h-12 w-full min-w-0 items-center justify-center rounded-2xl transition-all duration-150 active:scale-95"
          >
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-full transition-all duration-150 ${
                active === 'profile' ? 'bg-mark/30 ring-2 ring-mark shadow-xs' : 'group-hover:bg-surface-muted'
              }`}
            >
              <UserAvatar
                nickname={user.nickname}
                src={user.avatarUrl}
                verified={user.verified}
                size="sm"
                verifiedLabel={t('profile.verified')}
              />
            </span>
          </button>
        </li>
      </ul>
    </nav>
  );

  const renderAccount = (
    compact: boolean,
    placement: 'top' | 'bottom' = 'top',
    align: 'start' | 'end' = 'start',
  ) => (
    <Menu
      label={t('a11y.userMenu')}
      align={align}
      width="w-56"
      placement={placement}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          data-menu-trigger
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={compact ? `@${user.nickname}` : undefined}
          title={compact ? `@${user.nickname}` : undefined}
          className={`flex items-center rounded-full text-left transition-colors duration-150 ${
            compact
              ? 'justify-center p-0.5 hover:bg-surface-muted'
              : 'w-full gap-2.5 rounded-2xl border border-edge bg-canvas/70 p-2 hover:bg-surface-muted'
          }`}
        >
          {/* Same avatar the viewer's posts carry; its badge marks verification. */}
          <UserAvatar
            nickname={user.nickname}
            src={user.avatarUrl}
            verified={user.verified}
            size="sm"
            verifiedLabel={t('profile.verified')}
          />
          {!compact && (
            <span className="min-w-0 flex-1">
              {/* The NICKNAME, never the legal name. No shared surface in the
                  product displays the name that has to match an ID document. */}
              <span className="block truncate text-xs font-medium text-fg">@{user.nickname}</span>
              <span className="block truncate text-2xs text-fg-subtle">{user.university}</span>
            </span>
          )}
        </button>
      )}
    >
      {({ close }) => (
        <>
          {/* Rows are links via `href` rather than a <Link> nested inside the
              row's <button>. The nested form is invalid HTML and broke
              cmd-click / middle-click, which on an account menu is exactly how
              people open Settings in a new tab. */}
          <MenuItem href="/profile" icon={<UserRoundSearch className="h-4 w-4" />} onSelect={close}>
            {t('nav.profile')}
          </MenuItem>
          <MenuItem href="/settings" icon={<Settings className="h-4 w-4" />} onSelect={close}>
            {t('nav.settings')}
          </MenuItem>
          {user.isMentor && (
            <MenuItem href="/mentors/schedule" icon={<CalendarClock className="h-4 w-4" />} onSelect={close}>
              {t('nav.mentorSchedule')}
            </MenuItem>
          )}
          {user.mentorConsole && (
            <MenuItem href={MENTOR_DASHBOARD_PATH} icon={<GraduationCap className="h-4 w-4" />} onSelect={close}>
              {t('nav.mentorPanel')}
            </MenuItem>
          )}
          <MenuSeparator />
          {/* The mirror of the panel's "Back to app" row, in the same place.
              Shown to both staff tiers, like the panel itself. A staff member
              still owed a second factor is sent on by the /admin layout to set
              one up, which is where they need to go anyway. */}
          {isStaff && (
            <MenuItem href="/admin" icon={<LayoutDashboard className="h-4 w-4" />} onSelect={close}>
              {t('nav.backToAdmin')}
            </MenuItem>
          )}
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

  return (
    <>
      {/* Mobile top bar: safe-area top padding; logo on left; notifications bell + messages on right. */}
      <div className="sticky top-0 z-40 w-full max-w-full border-b border-edge bg-surface/90 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] backdrop-blur-xl lg:hidden">
        <div className="flex h-14 w-full items-center justify-between gap-2 px-3 sm:px-4">
          <div className="min-w-0 shrink">
            <Logo href="/dashboard" />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => select('notifications')}
              aria-current={active === 'notifications' ? 'page' : undefined}
              aria-label={pending > 0 ? t('notifications.unreadCount', { count: pending }) : t('nav.notifications')}
              title={t('nav.notifications')}
              className={`btn-ghost relative h-9 w-9 p-0 ${
                active === 'notifications' ? 'bg-mark text-mark-fg' : ''
              }`}
            >
              <Bell className="h-[1.125rem] w-[1.125rem]" strokeWidth={active === 'notifications' ? 2.25 : 1.75} aria-hidden="true" />
              {pending > 0 && (
                <span
                  className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] font-semibold leading-4 text-accent-fg ring-2 ring-surface"
                  aria-hidden="true"
                >
                  {pending > 99 ? '99+' : pending}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => select('messages')}
              aria-current={active === 'messages' ? 'page' : undefined}
              aria-label={messageBadge > 0 ? t('messages.badge', { count: messageBadge }) : t('nav.messages')}
              title={t('nav.messages')}
              className={`btn-ghost relative h-9 w-9 p-0 ${
                active === 'messages' ? 'bg-mark text-mark-fg' : ''
              }`}
            >
              <Mail className="h-[1.125rem] w-[1.125rem]" strokeWidth={active === 'messages' ? 2.25 : 1.75} aria-hidden="true" />
              {messageBadge > 0 && (
                <span
                  className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] font-semibold leading-4 text-accent-fg ring-2 ring-surface"
                  aria-hidden="true"
                >
                  {messageBadge > 99 ? '99+' : messageBadge}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {!hideBottomBar && tabBar}

      {/* Desktop rail. Header and account block are pinned (shrink-0) and only
          the middle scrolls, so the profile block stays put however long the
          rankings get. The rail itself never scrolls. */}
      <aside
        id="dashboard-rail"
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-edge bg-surface/80 py-6 backdrop-blur-sm transition-[width] duration-200 ease-out
                    motion-reduce:transition-none lg:flex ${collapsed ? 'w-[4.5rem] px-2.5' : 'w-64 px-4'}`}
      >
        <div className={`mb-6 flex shrink-0 ${collapsed ? 'flex-col items-center gap-3' : 'items-center justify-between gap-2 pl-3'}`}>
          <Logo href="/dashboard" showWord={!collapsed} />
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-controls="dashboard-rail"
            aria-expanded={!collapsed}
            aria-label={collapsed ? t('a11y.expandSidebar') : t('a11y.collapseSidebar')}
            title={collapsed ? t('a11y.expandSidebar') : t('a11y.collapseSidebar')}
            className="btn-ghost h-8 w-8 shrink-0 p-0"
          >
            {collapsed
              ? <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              : <PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>

        {/* min-h-0 lets this flex child shrink below its content and scroll. */}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 [scrollbar-width:thin]">
          {renderTabs(collapsed)}
          <div className="my-3 h-px bg-edge" aria-hidden="true" />
          {renderSecondary(collapsed)}
          {!collapsed && <CommunityRankings />}
        </div>

        <div className="mt-3 shrink-0 space-y-2 border-t border-edge pt-3">
          <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : 'px-1'}`}>
            <LanguageToggle />
            <ThemeToggle />
          </div>
          {renderAccount(collapsed)}
        </div>
      </aside>
    </>
  );
}
