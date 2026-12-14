import { AccountStatus, NotificationType } from '@/lib/enums';
import { usernameKey } from '@/lib/auth/username';
import { findUserByNickname, type UserRecord } from '@/lib/firebase/repositories/users';
import { isFollowing } from '@/lib/firebase/repositories/follows';
import { listBlocked } from '@/lib/firebase/repositories/messages';
import { enqueueNotification } from '@/lib/notifications/dispatch';

const MENTION_REGEX = /(?:^|[\s(])@([a-zA-Z0-9_]{3,24})(?=$|[\s.,!?:;)\]])/g;
const MAX_MENTIONS_PER_ITEM = 10;

export function extractMentionNicknames(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(MENTION_REGEX)) {
    const raw = match[1];
    if (!raw) continue;
    const key = usernameKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
    if (out.length >= MAX_MENTIONS_PER_ITEM) break;
  }
  return out;
}

function isTargetActive(user: UserRecord | null): user is UserRecord {
  if (!user) return false;
  if (user.deletedAt || user.profileIncomplete === true) return false;
  if (user.accountStatus === AccountStatus.BANNED || user.accountStatus === AccountStatus.DELETED) {
    return false;
  }
  return true;
}

export async function notifyMentionedUsers(input: {
  actorId: string;
  actorNickname: string;
  text: string;
  postId: string;
  commentId?: string;
  linkUrl: string;
  excludeUserIds?: Iterable<string>;
}): Promise<string[]> {
  const nicknames = extractMentionNicknames(input.text);
  if (nicknames.length === 0) return [];

  const excluded = new Set<string>(input.excludeUserIds ?? []);
  excluded.add(input.actorId);

  const [targets, actorBlockedRows] = await Promise.all([
    Promise.all(nicknames.map((n) => findUserByNickname(usernameKey(n)!).catch(() => null))),
    listBlocked(input.actorId).catch(() => []),
  ]);
  const actorBlockedSet = new Set(actorBlockedRows.map((b) => b.blockedId));

  const candidates = targets.filter((u): u is UserRecord => {
    if (!isTargetActive(u)) return false;
    if (excluded.has(u.id)) return false;
    if (actorBlockedSet.has(u.id)) return false;
    return true;
  });
  if (candidates.length === 0) return [];

  const uniqueCandidates = [...new Map(candidates.map((u) => [u.id, u])).values()];
  const notifiedIds: string[] = [];

  await Promise.all(
    uniqueCandidates.map(async (target) => {
      const policy = target.allowMentionsFrom ?? 'EVERYONE';
      if (policy === 'NONE') return;
      if (policy === 'FOLLOWING') {
        const followsActor = await isFollowing(target.id, input.actorId).catch(() => false);
        if (!followsActor) return;
      }

      const targetBlockedRows = await listBlocked(target.id).catch(() => []);
      if (targetBlockedRows.some((b) => b.blockedId === input.actorId)) return;

      notifiedIds.push(target.id);
      await enqueueNotification({
        userId: target.id,
        type: NotificationType.MENTION,
        titleKey: 'notifications.mention.title',
        bodyKey: input.commentId
          ? 'notifications.mention.commentBody'
          : 'notifications.mention.postBody',
        params: {
          actorId: input.actorId,
          actorNickname: input.actorNickname,
          nickname: input.actorNickname,
          postId: input.postId,
          ...(input.commentId ? { commentId: input.commentId } : {}),
        },
        linkUrl: input.linkUrl,
      }).catch((err) => console.error('[mentions] notification failed', err));
    }),
  );

  return notifiedIds;
}
