import type { Metadata } from 'next';
import { DashboardShell, type DashboardViewer } from '@/components/dashboard/DashboardShell';
import { requirePageSession } from '@/lib/auth/page-guard';
import type { DashboardTab } from '@/components/dashboard/Sidebar';
import { findUserById } from '@/lib/firebase/repositories/users';
import { followingIds } from '@/lib/firebase/repositories/follows';
import { findMentorByUserId } from '@/lib/firebase/repositories/mentors';
import { listUniversities } from '@/lib/firebase/repositories/reference';
import { loadFollowingSummary, loadInitialDashboardFeed } from '@/lib/feed/initial';
import { can } from '@/lib/permissions';
import { chatPeer, isMessageable, USER_ID } from '@/lib/messages/serialize';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};

// Local on purpose: a value imported from a 'use client' module is a client
// reference in a Server Component, not the array.
const TABS: DashboardTab[] = ['feed', 'search', 'notes', 'saved', 'mentors', 'messages', 'notifications', 'profile'];

/** Session state is per-request; this page must never be prerendered or cached. */
export const dynamic = 'force-dynamic';

/**
 * Dashboard entry point.
 *
 * ---------------------------------------------------------------------------
 * THE SESSION IS NOW READ HERE INSTEAD OF BEING DESCRIBED HERE
 * ---------------------------------------------------------------------------
 * This comment used to say the viewer "comes from the session in production"
 * and show the call that would do it. It was never written, and the middleware
 * was therefore the ONLY thing standing in front of this page - an edge check
 * with no database, which cannot see that a session has been revoked. Signing
 * out and coming back with the same cookie rendered the dashboard in full.
 *
 * requirePageSession() closes that: it reads live account state through
 * requireSession(), so a revoked, expired, idle or banned session lands on
 * /login with its cookies cleared instead of on a signed-in shell.
 *
 * Verification status is NOT rendered here any more: the root-layout banner
 * (src/components/account/IdentityPrompt.tsx) reports it on every page, and
 * every gated action is checked server-side against `can()` in
 * src/lib/permissions.ts.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; post?: string; comment?: string; peer?: string; compose?: string; shared?: string }>;
}) {
  const viewer = await requirePageSession('/dashboard');
  const params = await searchParams;

  const tab = TABS.includes(params.tab as DashboardTab) ? (params.tab as DashboardTab) : 'feed';
  const initialCompose = params.compose === '1';
  const hasSharedPayload = params.shared === '1';

  const focusPostId =
    typeof params.post === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(params.post) ? params.post : null;
  const focusCommentId =
    typeof params.comment === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(params.comment) ? params.comment : null;

  const [user, follows, mentor, rawUniversities, initialPeer] = await Promise.all([
    findUserById(viewer.id),
    followingIds(viewer.id),
    findMentorByUserId(viewer.id),
    listUniversities(),
    (async () => {
      if (typeof params.peer !== 'string' || !USER_ID.test(params.peer)) return null;
      const peerDoc = await findUserById(params.peer);
      if (!isMessageable(peerDoc, viewer.id)) return null;
      const rel = await visibilityRelationshipsFor([peerDoc.id], viewer);
      return chatPeer(peerDoc, viewer, rel.get(peerDoc.id));
    })(),
  ]);

  const universities = rawUniversities
    .map((u) => ({ id: u.id, code: u.code, nameAz: u.nameAz, nameEn: u.nameEn, nameRu: u.nameRu }))
    .sort((a, b) =>
      a.code === 'EXCHANGE' ? -1 : b.code === 'EXCHANGE' ? 1 : a.code.localeCompare(b.code),
    );

  const [initialFeed, initialFollowing] = user
    ? await Promise.all([
        tab === 'feed' && !focusPostId
          ? loadInitialDashboardFeed({ viewer, user, followingIds: follows, limit: 10 }).catch(() => null)
          : Promise.resolve(null),
        loadFollowingSummary({ viewer, followingIds: follows }).catch(() => null),
      ])
    : [null, null];

  const university = user?.universityId
    ? universities.find((u) => u.id === user.universityId) ?? null
    : null;
  const initialViewer: DashboardViewer | null = user
    ? {
        id: user.id,
        nickname: user.nickname,
        name: user.fullName,
        initials: user.nickname.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '??',
        avatarUrl: typeof user.avatarUrl === 'string' && user.avatarUrl ? user.avatarUrl : null,
        university: university?.code ?? '—',
        verified: user.isVerified,
        role: user.role,
        accountStatus: user.accountStatus,
        verificationStatus: user.verificationStatus,
        graduationYear: user.graduationYear ?? undefined,
        graduationMonth: user.graduationMonth ?? undefined,
        isMentor: Boolean(mentor?.isApproved),
        mentorConsole: can(viewer, 'mentors:console'),
        profileIncomplete: user.profileIncomplete === true,
        hashtagTemplates: Array.isArray(user.hashtagTemplates) ? user.hashtagTemplates : [],
      }
    : null;

  return (
    <DashboardShell
      initialTab={tab}
      focusPostId={focusPostId}
      focusCommentId={focusCommentId}
      initialPeer={initialPeer}
      initialViewer={initialViewer}
      initialPosts={initialFeed?.posts ?? null}
      initialNextCursor={initialFeed?.nextCursor ?? null}
      initialUniversities={universities}
      initialFollowing={initialFollowing}
      initialCompose={initialCompose}
      hasSharedPayload={hasSharedPayload}
    />
  );
}
