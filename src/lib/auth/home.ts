import type { Viewer } from '@/lib/permissions';

/**
 * Where a signed-in account belongs when nothing more specific was asked for:
 * "/" for a live session, /login and /register for a visitor who is already
 * signed in, and the post-login default (completeLogin).
 *
 * A default, never authorization - /admin still checks the live viewer.
 */
export function homePathFor(_viewer: Viewer): string {
  // Admins, moderators, mentors and students all land on the main app;
  // staff and mentor consoles remain available from the navigation menu.
  return '/dashboard';
}
