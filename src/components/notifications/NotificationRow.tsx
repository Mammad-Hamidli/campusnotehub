'use client';

import { memo, type ReactNode } from 'react';
import Link from 'next/link';
import {
  BadgeCheck,
  Bell,
  BookOpen,
  CalendarClock,
  CalendarX,
  Eye,
  Heart,
  Megaphone,
  MessageCircle,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { formatDate } from '@/lib/i18n/dates';
import { formatRelativeTime } from '@/lib/i18n/relative-time';
import { useRelativeTimeTick } from '@/lib/i18n/useRelativeTime';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { displayParams, formatInstant } from '@/lib/notifications/params';
import type { SerializedNotification } from '@/lib/notifications/serialize';
import { SessionRequestActions } from '@/components/mentors/SessionRequestActions';

export type PendingBookingRequest = {
  id: string;
  startsAt: string;
  requestExpiresAt: string | null;
  topic: string;
  menteeNote: string | null;
};

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

const ICONS: Record<string, { icon: LucideIcon; tone: string }> = {
  VERIFICATION_APPROVED: { icon: BadgeCheck, tone: 'text-verified bg-verified-soft' },
  VERIFICATION_REJECTED: { icon: ShieldAlert, tone: 'text-danger bg-danger-soft' },
  VERIFICATION_NEEDS_REVIEW: { icon: ShieldAlert, tone: 'text-warn bg-warn-soft' },
  VERIFICATION_RESUBMIT_REQUIRED: { icon: ShieldAlert, tone: 'text-warn bg-warn-soft' },
  GRADUATION_TRANSITION_PROMPT: { icon: CalendarClock, tone: 'text-accent bg-accent-soft' },
  NOTE_REVIEWED: { icon: BookOpen, tone: 'text-accent bg-accent-soft' },
  NOTE_MODERATION: { icon: ShieldAlert, tone: 'text-warn bg-warn-soft' },
  BOOKING_REQUESTED: { icon: CalendarClock, tone: 'text-accent bg-accent-soft' },
  BOOKING_CONFIRMED: { icon: CalendarClock, tone: 'text-verified bg-verified-soft' },
  BOOKING_REMINDER_24H: { icon: CalendarClock, tone: 'text-accent bg-accent-soft' },
  BOOKING_REMINDER_1H: { icon: CalendarClock, tone: 'text-warn bg-warn-soft' },
  BOOKING_CANCELLED: { icon: CalendarClock, tone: 'text-danger bg-danger-soft' },
  BOOKING_REJECTED: { icon: CalendarX, tone: 'text-danger bg-danger-soft' },
  BOOKING_EXPIRED: { icon: CalendarX, tone: 'text-fg-muted bg-surface-inset' },
  CALENDAR_DISCONNECTED: { icon: CalendarX, tone: 'text-warn bg-warn-soft' },
  MENTOR_FEATURED: { icon: Megaphone, tone: 'text-accent bg-accent-soft' },
  MENTOR_UNFEATURED: { icon: Megaphone, tone: 'text-fg-muted bg-surface-inset' },
  POST_REPLY: { icon: MessageCircle, tone: 'text-accent bg-accent-soft' },
  COMMENT_REPLY: { icon: MessageCircle, tone: 'text-accent bg-accent-soft' },
  POST_LIKE: { icon: Heart, tone: 'text-danger bg-danger-soft' },
  COMMENT_LIKE: { icon: Heart, tone: 'text-danger bg-danger-soft' },
  AVATAR_LIKE: { icon: Heart, tone: 'text-danger bg-danger-soft' },
  PROFILE_VIEW: { icon: Eye, tone: 'text-accent bg-accent-soft' },
  NEW_FOLLOWER: { icon: UserPlus, tone: 'text-accent bg-accent-soft' },
  FOLLOW_REQUEST: { icon: UserPlus, tone: 'text-accent bg-accent-soft' },
  FOLLOW_ACCEPTED: { icon: UserCheck, tone: 'text-verified bg-verified-soft' },
  FRIEND_POST: { icon: Users, tone: 'text-accent bg-accent-soft' },
  MENTION: { icon: MessageCircle, tone: 'text-accent bg-accent-soft' },
  SYSTEM: { icon: Bell, tone: 'text-fg-muted bg-surface-inset' },
};

const ACTOR_TYPES = new Set([
  'POST_LIKE',
  'COMMENT_LIKE',
  'POST_REPLY',
  'COMMENT_REPLY',
  'AVATAR_LIKE',
  'NEW_FOLLOWER',
  'FOLLOW_REQUEST',
  'FOLLOW_ACCEPTED',
  'FRIEND_POST',
  'MENTION',
]);

function iconFor(type: string) {
  return ICONS[type] ?? { icon: Bell, tone: 'text-fg-muted bg-surface-inset' };
}

function renderBoldActor(sentence: string, actorName: string): ReactNode {
  if (!actorName) return sentence;
  const atToken = `@${actorName}`;
  const token = sentence.includes(atToken) ? atToken : sentence.includes(actorName) ? actorName : null;
  if (!token) return sentence;
  const idx = sentence.indexOf(token);
  const before = sentence.slice(0, idx);
  const after = sentence.slice(idx + token.length);
  return (
    <>
      {before}
      <strong className="font-semibold text-fg">{token}</strong>
      {after}
    </>
  );
}

export const NotificationRow = memo(function NotificationRow({
  item,
  isNew,
  locale,
  t,
  pendingRequest,
  calendarConnected,
  onMarkRead,
  onRequestAnswered,
}: {
  item: SerializedNotification;
  isNew: boolean;
  locale: string;
  t: TranslateFn;
  pendingRequest?: PendingBookingRequest;
  calendarConnected: boolean;
  onMarkRead: (id: string) => void;
  onRequestAnswered: (bookingId: string, notifId: string) => void;
}) {
  const tickNow = useRelativeTimeTick();
  const { icon: Icon, tone } = iconFor(item.type);

  const actorName =
    item.actor?.nickname ||
    (typeof item.params.actorNickname === 'string' && item.params.actorNickname) ||
    (typeof item.params.nickname === 'string' && item.params.nickname) ||
    '';

  const resolvedParams = displayParams(
    {
      ...item.params,
      ...(item.type === 'PROFILE_VIEW' ? { count: item.params.count ?? 1 } : {}),
      actorNickname: item.params.actorNickname || actorName || t('notifications.someone'),
      nickname: item.params.nickname || actorName || t('notifications.someone'),
    },
    locale,
  );

  const isActorRow = item.type !== 'PROFILE_VIEW' && (Boolean(item.actor) || ACTOR_TYPES.has(item.type));
  const bodyText = t(item.bodyKey, resolvedParams);
  const titleText = t(item.titleKey, resolvedParams);

  const postHref =
    item.linkUrl && item.linkUrl.startsWith('/dashboard')
      ? item.linkUrl
      : item.post
        ? `/dashboard?post=${encodeURIComponent(item.post.id)}`
        : null;

  const postLinkTypes = new Set([
    'POST_REPLY',
    'COMMENT_REPLY',
    'COMMENT_LIKE',
    'POST_LIKE',
    'MENTION',
    'FRIEND_POST',
  ]);

  const rowHref =
    item.type === 'PROFILE_VIEW'
      ? '/profile#profile-views'
      : postLinkTypes.has(item.type)
        ? (postHref ?? item.linkUrl)
        : item.actor?.nickname
          ? `/u/${encodeURIComponent(item.actor.nickname)}`
          : item.linkUrl;

  const mainContent = (
    <>
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${isNew ? 'bg-accent' : 'bg-transparent'}`}
        aria-label={isNew ? t('notifications.newBadge') : undefined}
        aria-hidden={!isNew}
      />

      {isActorRow ? (
        <UserAvatar
          nickname={actorName || '?'}
          src={item.actor?.avatarUrl ?? null}
          verified={false}
          size="md"
          className="!h-11 !w-11 shrink-0"
        />
      ) : (
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${tone}`}
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" />
        </span>
      )}

      <div className="min-w-0 flex-1">
        {isActorRow ? (
          <p className={`text-sm leading-snug ${isNew ? 'text-fg' : 'text-fg-muted'}`}>
            {renderBoldActor(bodyText, actorName || t('notifications.someone'))}
          </p>
        ) : (
          <>
            <p className={`text-sm leading-snug ${isNew ? 'font-semibold text-fg' : 'text-fg-muted'}`}>
              {titleText}
            </p>
            {bodyText && bodyText !== titleText && (
              <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{bodyText}</p>
            )}
          </>
        )}
        <time
          dateTime={item.createdAt}
          title={formatDate(item.createdAt, locale, 'dateTime')}
          className="mt-1 block text-xs text-fg-subtle"
        >
          {formatRelativeTime(item.createdAt, locale, tickNow)}
        </time>
      </div>
    </>
  );

  const postThumb =
    item.post && postHref ? (
      <Link
        href={postHref}
        onClick={() => {
          if (!item.read) onMarkRead(item.id);
        }}
        aria-label={t('notifications.postThumbAlt')}
        className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {item.post.thumbUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={item.post.thumbUrl}
            alt={t('notifications.postThumbAlt')}
            loading="lazy"
            decoding="async"
            className="h-12 w-16 rounded-lg border border-edge bg-surface-inset object-cover transition-opacity hover:opacity-90"
          />
        ) : (
          <span className="flex h-12 w-16 items-center justify-center overflow-hidden rounded-lg border border-edge bg-surface-inset p-1.5 text-[10px] leading-tight text-fg-muted transition-colors hover:bg-surface-muted">
            <span className="line-clamp-3 break-words">{item.post.snippet || '…'}</span>
          </span>
        )}
      </Link>
    ) : null;

  const rowClass = `card flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-surface-muted ${
    isNew ? 'border-accent/30 bg-accent-soft/20' : ''
  }`;

  if (pendingRequest) {
    return (
      <li>
        <div className={`card p-3 ${isNew ? 'border-accent/30 bg-accent-soft/20' : ''}`}>
          <div className="flex items-center gap-3">{mainContent}</div>
          <div className="pl-16">
            <p className="mt-2 text-sm font-medium text-fg">{pendingRequest.topic}</p>
            {pendingRequest.menteeNote && (
              <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs text-fg-muted">
                {pendingRequest.menteeNote}
              </p>
            )}
            {pendingRequest.requestExpiresAt && (
              <p className="mt-1.5 text-2xs text-fg-subtle">
                {t('mentors.requests.answerBy', {
                  when: formatInstant(new Date(pendingRequest.requestExpiresAt), locale),
                })}
              </p>
            )}
            <SessionRequestActions
              bookingId={pendingRequest.id}
              calendarConnected={calendarConnected}
              onAnswered={() => onRequestAnswered(pendingRequest.id, item.id)}
            />
          </div>
        </div>
      </li>
    );
  }

  return (
    <li>
      <div className={rowClass}>
        {rowHref ? (
          <Link
            href={rowHref}
            className="flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-none"
            onClick={() => {
              if (!item.read) onMarkRead(item.id);
            }}
          >
            {mainContent}
          </Link>
        ) : (
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
            onClick={() => {
              if (!item.read) onMarkRead(item.id);
            }}
          >
            {mainContent}
          </button>
        )}
        {postThumb}
      </div>
    </li>
  );
});
