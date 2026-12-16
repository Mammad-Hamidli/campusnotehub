import type { Metadata } from 'next';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { requirePageSession } from '@/lib/auth/page-guard';
import type { DashboardTab } from '@/components/dashboard/Sidebar';
import { findUserById } from '@/lib/firebase/repositories/users';
import { chatPeer, isMessageable, USER_ID } from '@/lib/messages/serialize';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
};

// Local on purpose: a value imported from a 'use client' module is a client
// reference in a Server Component, not the array.
const TABS: DashboardTab[] = ['feed', 'search', 'notes', 'saved', 'mentors', 'messages', 'profile'];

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
  searchParams: Promise<{ tab?: string; post?: string; peer?: string }>;
}) {
  const viewer = await requirePageSession('/dashboard');
  const params = await searchParams;

  const tab = TABS.includes(params.tab as DashboardTab) ? (params.tab as DashboardTab) : 'feed';

  const focusPostId =
    typeof params.post === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(params.post) ? params.post : null;

  let initialPeer = null;
  if (typeof params.peer === 'string' && USER_ID.test(params.peer)) {
    const peerDoc = await findUserById(params.peer);
    if (isMessageable(peerDoc, viewer.id)) {
      const rel = await visibilityRelationshipsFor([peerDoc.id], viewer);
      initialPeer = chatPeer(peerDoc, viewer, rel.get(peerDoc.id));
    }
  }

  return <DashboardShell initialTab={tab} focusPostId={focusPostId} initialPeer={initialPeer} />;
}
