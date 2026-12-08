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
  Menu as MenuIcon,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Search,
  UserRoundSearch,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { LanguageToggle } from '@/components/ui/LanguageToggle';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/Menu';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useLocale, useT } from '@/lib/i18n/LocaleProvider';
import { useLiveNotifications } from '@/components/notifications/LiveNotifications';
import { UserRole } from '@/lib/enums';
import { MENTOR_DASHBOARD_PATH } from '@/lib/site';

export type DashboardTab = 'feed' | 'search' | 'notes' | 'saved' | 'mentors' | 'messages';

type RankingData = {
  universities: { code: string; nameAz: string; nameEn: string; nameRu: string; count: number }[];
  topNoteSharers: { id: string; nickname: string; count: number }[];
};

function CommunityRankings() {
  const t = useT();
  const { locale } = useLocale();
  const [data, setData] = useState<RankingData | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/dashboard/rankings', { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((result: RankingData | null) => { if (result) setData(result); })
      .catch(() => {});
    return () => controller.abort();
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

/** Secondary destinations. All resolve to real 200 pages. */
const LINKS: { href: string; icon: LucideIcon; labelKey: string }[] = [
  { href: '/notifications', icon: Bell, labelKey: 'nav.notifications' },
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
}: {
  active: DashboardTab;
  onSelect: (tab: DashboardTab) => void;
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, toggleCollapsed] = useRailCollapsed();
  const live = useLiveNotifications();
  const pending = live.unread + live.followRequests;
  const messageBadge = live.messages.unread + live.messages.requests;
  const links = user.mentorConsole
    ? [{ href: MENTOR_DASHBOARD_PATH, icon: GraduationCap, labelKey: 'nav.mentorPanel' }, ...LINKS]
    : LINKS;

  const select = (tab: DashboardTab) => {
    onSelect(tab);
    setMobileOpen(false);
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
      {links.map(({ href, icon: Icon, labelKey }) => (
        <Link
          key={href}
          href={href}
          onClick={() => setMobileOpen(false)}
          aria-label={compact ? t(labelKey) : undefined}
          title={compact ? t(labelKey) : undefined}
          className={`${rowClass(compact)} text-fg-muted hover:bg-fg/[0.05] hover:text-fg`}
        >
          <Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={1.75} aria-hidden="true" />
          {!compact && <span className="min-w-0 truncate">{t(labelKey)}</span>}
          {href === '/notifications' &&
            countBadge(pending, t('notifications.unreadCount', { count: pending }), compact)}
        </Link>
      ))}
    </div>
  );

  /**
   * Mobile tab bar. Six equal cells (grid, not flex) so no label can push an
   * icon off-screen; each label truncates inside its own cell, and the icon is
   * a fixed 20px box centred above it. The Messages badge hangs off the icon's
   * corner instead of sitting in the text flow, where it widened its cell.
   */
  const tabBar = (
    <nav
      aria-label="Dashboard"
      data-tab-bar
      className="fixed inset-x-0 bottom-0 z-40 border-t border-edge bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-6">
        {TABS.map(({ tab, icon: Icon, shortKey }) => {
          const isActive = tab === active;
          const badge = tab === 'messages' ? messageBadge : 0;
          return (
            <li key={tab} className="min-w-0">
              <button
                type="button"
                onClick={() => select(tab)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-14 w-full min-w-0 flex-col items-center justify-center gap-1 px-1 transition-colors duration-150 ${
                  isActive ? 'text-fg' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <span
                  className={`relative flex h-6 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ${
                    isActive ? 'bg-mark text-mark-fg' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden="true" />
                  {badge > 0 && (
                    <span
                      className="absolute -right-0.5 -top-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[0.625rem] font-semibold leading-4 text-accent-fg"
                      aria-label={t('messages.badge', { count: badge })}
                    >
                      {badge > 9 ? '9+' : badge}
                    </span>
                  )}
                </span>
                <span className={`block max-w-full truncate text-2xs leading-none ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {t(shortKey)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  const renderAccount = (compact: boolean) => (
    <Menu
      label={t('a11y.userMenu')}
      align="start"
      width="w-56"
      /**
       * This trigger is the last element of a full-height sidebar, so the
       * default downward panel opened below the viewport and the button looked
       * dead. Stated explicitly rather than left to the auto heuristic,
       * because this is the case the heuristic exists for and a reader should
       * not have to infer it from the button's position.
       */
      placement="top"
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
          className={`flex w-full items-center rounded-2xl text-left transition-colors duration-150 ${
            compact ? 'justify-center p-1 hover:bg-surface-muted' : 'gap-2.5 border border-edge bg-canvas/70 p-2 hover:bg-surface-muted'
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
      {/* Mobile bar. The rail is hidden below lg; duplicating into a sheet
          beats squeezing a 240px rail onto a 360px screen. */}
      <div className="sticky top-0 z-40 flex h-14 w-full max-w-full items-center justify-between gap-2 border-b border-edge bg-surface/90 px-3 backdrop-blur-xl sm:px-4 lg:hidden">
        <div className="min-w-0 shrink">
          <Logo href="/dashboard" />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <LanguageToggle />
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? t('a11y.closeMenu') : t('a11y.openMenu')}
            className="btn-ghost h-8 w-8 p-0"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <MenuIcon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        // Overlay drawer under the bar: fixed so it does not push the feed down,
        // and scrollable so the account menu stays reachable on short phones.
        // The tabs live in the bottom bar, so the drawer holds the rest.
        <div className="fixed inset-x-0 top-14 z-40 max-h-[calc(100dvh-3.5rem)] animate-fade-in overflow-y-auto bg-canvas p-3 shadow-overlay lg:hidden">
          {renderSecondary(false)}
          <div className="mt-3">{renderAccount(false)}</div>
        </div>
      )}

      {tabBar}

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
