import { AccountStatus, NotificationType, PostVisibility, VerificationStatus } from '@/lib/enums';
import { friendIds } from '@/lib/firebase/repositories/follows';
import { findUsersByIds, type UserRecord } from '@/lib/firebase/repositories/users';
import { listBlocked } from '@/lib/firebase/repositories/messages';
import { enqueueNotification } from '@/lib/notifications/dispatch';

function isEligibleFriend(
  user: UserRecord | undefined,
  visibility: string,
  universityId: string | null,
): user is UserRecord {
  if (!user) return false;
  if (user.deletedAt || user.profileIncomplete === true) return false;
  if (user.accountStatus !== AccountStatus.ACTIVE && user.accountStatus !== AccountStatus.RESTRICTED) {
    return false;
  }
  if (visibility === PostVisibility.UNIVERSITY_ONLY) {
    return Boolean(universityId && user.universityId === universityId);
  }
  if (visibility === PostVisibility.VERIFIED_ONLY) {
    return user.verificationStatus === VerificationStatus.VERIFIED;
  }
  return true;
}

/**
 * Notifies mutual friends (both follower and following) when a user publishes a new post,
 * respecting post visibility, blocks, and excluding users already notified via @mention.
 */
export async function notifyFriendsAboutPost(input: {
  authorId: string;
  authorNickname: string;
  postId: string;
  visibility: string;
  universityId: string | null;
  excludeUserIds?: Iterable<string>;
}): Promise<void> {
  const friends = await friendIds(input.authorId);
  if (friends.length === 0) return;

  const excluded = new Set<string>(input.excludeUserIds ?? []);
  excluded.add(input.authorId);

  const candidateIds = friends.filter((id) => !excluded.has(id));
  if (candidateIds.length === 0) return;

  const [usersMap, authorBlocked] = await Promise.all([
    findUsersByIds(candidateIds),
    listBlocked(input.authorId).catch(() => []),
  ]);
  const blockedSet = new Set(authorBlocked.map((b) => b.blockedId));
  const linkUrl = `/dashboard?post=${encodeURIComponent(input.postId)}`;

  await Promise.all(
    candidateIds.map(async (friendId) => {
      if (blockedSet.has(friendId)) return;
      const friend = usersMap.get(friendId);
      if (!isEligibleFriend(friend, input.visibility, input.universityId)) return;

      const friendBlocked = await listBlocked(friendId).catch(() => []);
      if (friendBlocked.some((b) => b.blockedId === input.authorId)) return;

      await enqueueNotification({
        userId: friendId,
        type: NotificationType.FRIEND_POST,
        titleKey: 'notifications.friendPost.title',
        bodyKey: 'notifications.friendPost.body',
        params: {
          actorId: input.authorId,
          actorNickname: input.authorNickname,
          nickname: input.authorNickname,
          postId: input.postId,
        },
        linkUrl,
      }).catch((err) => console.error('[friendPost] notification failed', err));
    }),
  );
}

