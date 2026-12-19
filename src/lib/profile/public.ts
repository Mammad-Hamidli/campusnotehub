import 'server-only';
import { AccountStatus } from '@/lib/enums';
import { findUserByNickname, profileCounts, type UserRecord } from '@/lib/firebase/repositories/users';
import { findUniversityById } from '@/lib/firebase/repositories/reference';
import { hasPendingRequest } from '@/lib/firebase/repositories/followRequests';
import { visibleAvatar, visibleTo } from '@/lib/profile/visibility';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { cleanProfilePart } from '@/lib/profile/format';
import { facultyLabel } from '@/lib/faculties';
import { avatarVersionFor, hasViewerLikedAvatar } from '@/lib/firebase/repositories/avatarLikes';
import type { Viewer } from '@/lib/permissions';

/**
 * Someone else's profile, as a viewer is allowed to see it.
 *
 * ONE projection shared by the /u/[nickname] page (server-rendered, no API
 * hop) and GET /api/users/[nickname], so the two can never disagree about
 * what is public. It is an allow-list: email, phone, date of birth and every
 * internal field stay out, and the fields with a privacy setting
 * (real name, university, profile picture) honour it - PUBLIC to everyone, VERIFIED_ONLY to
 * verified viewers, PRIVATE to nobody but the owner.
 */
export type PublicProfile = {
  id: string;
  nickname: string;
  fullName: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  avatarLikesCount: number | null;
  headline: string | null;
  bio: string | null;
  role: string;
  isVerified: boolean;
  exchangeCountry: string | null;
  locationCity: string | null;
  university: { code: string; name: string; city: string | null } | null;
  facultyLabel: string | null;
  joinedAt: string;
  counts: { posts: number; notes: number; followers: number; following: number };
  activity: {
    showLikedPosts: boolean;
    showComments: boolean;
  };
  /** `requested`: the viewer has a follow request pending with this account. */
  viewer: {
    isSelf: boolean;
    isFollowing: boolean;
    isMutual: boolean;
    canViewConnections: boolean;
    requested: boolean;
    canFollow: boolean;
    hasLikedAvatar: boolean;
  };
};

/** Accounts that must not have a public page: gone, banned, or still unnamed. */
function listable(user: UserRecord): boolean {
  return (
    !user.deletedAt &&
    user.accountStatus !== AccountStatus.BANNED &&
    user.accountStatus !== AccountStatus.DELETED &&
    user.profileIncomplete !== true
  );
}

export async function loadPublicProfile(
  nickname: string,
  viewer: Viewer | null,
  options: { canFollow: boolean; locale?: string } = { canFollow: false },
): Promise<PublicProfile | null> {
  const user = await findUserByNickname(nickname);
  if (!user || !listable(user)) return null;

  const isSelf = viewer?.id === user.id;
  const [relationshipMap, requested] = await Promise.all([
    visibilityRelationshipsFor([user.id], viewer),
    viewer && !isSelf ? hasPendingRequest(viewer.id, user.id) : false,
  ]);
  const relationship = relationshipMap.get(user.id) ?? 'NONE';
  const following = relationship !== 'NONE';
  const isMutual = relationship === 'MUTUAL';
  const avatarUrl = visibleAvatar(user, viewer, relationship);
  const avatarVer = avatarUrl ? avatarVersionFor(user) : null;
  const [university, counts, hasLikedAvatar] = await Promise.all([
    user.universityId && visibleTo(user.showUniversity, viewer, isSelf, relationship) ? findUniversityById(user.universityId) : null,
    profileCounts(user.id),
    viewer && !isSelf && avatarVer ? hasViewerLikedAvatar(user.id, viewer.id, avatarVer) : false,
  ]);

  const name = (u: NonNullable<typeof university>) =>
    options.locale === 'en' ? u.nameEn : options.locale === 'ru' ? u.nameRu : u.nameAz;

  const resolvedFaculty = visibleTo(user.showFaculty, viewer, isSelf, relationship)
    ? cleanProfilePart(facultyLabel(user.facultySlug, user.facultyOther))
    : null;

  return {
    id: user.id,
    nickname: user.nickname,
    fullName: visibleTo(user.showRealName, viewer, isSelf, relationship) ? cleanProfilePart(user.fullName) : null,
    avatarUrl,
    coverUrl: user.coverUrl ?? null,
    avatarLikesCount: isSelf ? (typeof user.avatarLikesCount === 'number' ? user.avatarLikesCount : 0) : null,
    headline: cleanProfilePart(user.headline),
    bio: cleanProfilePart(user.bio),
    role: user.role,
    isVerified: user.isVerified,
    exchangeCountry: cleanProfilePart(user.exchangeCountry),
    locationCity: user.showLocation !== false ? cleanProfilePart(user.locationCity) : null,
    university: university ? { code: university.code, name: name(university), city: cleanProfilePart(university.city) } : null,
    facultyLabel: resolvedFaculty,
    joinedAt: user.createdAt.toISOString(),
    counts,
    activity: {
      showLikedPosts: isSelf || user.showLikedPosts === true,
      showComments: isSelf || user.showComments === true,
    },
    viewer: {
      isSelf,
      isFollowing: following,
      isMutual,
      canViewConnections: isSelf || isMutual,
      requested: !following && requested,
      canFollow: !isSelf && options.canFollow,
      hasLikedAvatar,
    },
  };
}
