import * as webpush from 'web-push';
import {
  deletePushSubscriptionById,
  listUserPushSubscriptions,
} from '@/lib/firebase/repositories/pushSubscriptions';
import { findUserById } from '@/lib/firebase/repositories/users';
import { countUnread, notificationPreferences } from '@/lib/firebase/repositories/notifications';
import { channelsFor } from '@/lib/notifications/dispatch';
import { DEFAULT_LOCALE, DICTIONARIES, isLocale, translate } from '@/lib/i18n/dictionaries';
import type { NotificationType } from '@/lib/enums';

let configured = false;
let warnedMissing = false;

function ensureVapid(): boolean {
  if (configured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:supportcampushub@gmail.com';

  if (!publicKey || !privateKey) {
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn('[push] VAPID keys are not configured; web push delivery is skipped.');
    }
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag?: string;
  badge?: number;
  icon?: string | null;
};

/**
 * Delivers a Web Push payload to every subscribed device for a user.
 * Fire-and-forget safe: never throws, and automatically prunes 404/410 endpoints.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!ensureVapid()) return;

  const subs = await listUserPushSubscriptions(userId);
  if (subs.length === 0) return;

  const data = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/notifications',
    tag: payload.tag ?? 'campusnotehub',
    icon: payload.icon || undefined,
    badge: typeof payload.badge === 'number' ? payload.badge : undefined,
  });

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          data,
          { TTL: 86_400 },
        );
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        // 404 / 410 means the browser subscription expired or was revoked.
        if (status === 404 || status === 410) {
          await deletePushSubscriptionById(sub.id);
        } else {
          console.error('[push] delivery failed', status ?? error);
        }
      }
    }),
  );
}

/**
 * Translates a newly created in-app notification into the recipient's language
 * and pushes it to their subscribed devices (respecting notification preferences).
 */
export async function sendNotificationPush(input: {
  userId: string;
  type: NotificationType | string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number> | null;
  linkUrl?: string | null;
  id?: string;
}): Promise<void> {
  if (!ensureVapid()) return;

  const actorId =
    typeof input.params?.actorId === 'string' && input.params.actorId.trim()
      ? input.params.actorId.trim()
      : null;

  const [user, prefs, unread, actor] = await Promise.all([
    findUserById(input.userId),
    notificationPreferences(input.userId, String(input.type)),
    countUnread(input.userId).catch(() => 1),
    actorId ? findUserById(actorId).catch(() => null) : Promise.resolve(null),
  ]);

  if (!user || user.deletedAt) return;
  const channels = channelsFor(input.type as NotificationType, prefs);
  if (!channels.includes('WEB_PUSH')) return;

  const dictionary = DICTIONARIES[isLocale(user.locale) ? user.locale : DEFAULT_LOCALE];
  const rawParams: Record<string, string | number> = { ...(input.params ?? {}) };
  if (input.type === 'PROFILE_VIEW' && rawParams.count === undefined) {
    rawParams.count = 1;
  }
  const activeActor =
    input.type === 'PROFILE_VIEW'
      ? null
      : actor && !actor.deletedAt && actor.accountStatus !== 'DELETED'
        ? actor
        : null;
  const resolvedNickname =
    (typeof rawParams.actorNickname === 'string' && rawParams.actorNickname.trim()) ||
    (typeof rawParams.nickname === 'string' && rawParams.nickname.trim()) ||
    activeActor?.nickname ||
    translate(dictionary, 'notifications.someone');

  if (!rawParams.actorNickname) rawParams.actorNickname = resolvedNickname;
  if (!rawParams.nickname) rawParams.nickname = resolvedNickname;

  const title = translate(dictionary, input.titleKey, rawParams);
  const body = translate(dictionary, input.bodyKey, rawParams);

  const actorWithPrivacy = activeActor as (typeof activeActor & { showAvatar?: string }) | null;
  const icon =
    actorWithPrivacy && actorWithPrivacy.showAvatar !== 'PRIVATE'
      ? actorWithPrivacy.avatarUrl
      : null;

  const targetKey =
    input.params?.postId ?? input.params?.commentId ?? actorId ?? input.id ?? 'general';

  await sendPushToUser(input.userId, {
    title,
    body,
    url: input.linkUrl ?? '/notifications',
    tag: `notif-${input.type}-${String(targetKey)}`,
    badge: unread,
    icon,
  });
}
