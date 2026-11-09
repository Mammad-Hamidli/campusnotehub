/**
 * Site identity shared by metadata, robots.txt, the sitemap and the share card.
 *
 * The origin comes from APP_URL so local and preview builds emit their own
 * absolute URLs; production falls back to the real domain if it is unset.
 */
const FALLBACK_ORIGIN = 'https://www.campusnotehub.com';

function resolveOrigin(): URL {
  try {
    return new URL(process.env.APP_URL || FALLBACK_ORIGIN);
  } catch {
    return new URL(FALLBACK_ORIGIN);
  }
}

export const SITE_URL = resolveOrigin();
export const SITE_NAME = 'CampusNoteHub';
export const SITE_TITLE = 'CampusNoteHub — Notes, mentors and campus life';
export const SITE_DESCRIPTION =
  'The verified platform for Azerbaijani university students: peer study notes, 1-on-1 mentorship with working professionals, and a campus feed.';

/** Public, indexable routes. Listed in the sitemap and allowed in robots.txt. */
export const PUBLIC_ROUTES = [
  '/',
  '/about',
  '/mentors',
  '/notes',
  '/help',
  '/contact',
  '/legal/terms',
  '/legal/privacy',
  '/legal/security',
] as const;

/** Signed-in or credential areas. Kept out of crawls (they also send noindex or redirect). */
export const PRIVATE_ROUTES = [
  '/api/',
  '/admin',
  '/dashboard',
  '/settings',
  '/notifications',
  '/profile',
  '/bookmarks',
  '/verify',
  '/onboarding',
  '/set-password',
  '/sessions',
  '/search',
  '/notes/new',
  '/mentors/dashboard',
  '/mentors/schedule',
  '/link-device',
  '/logout',
] as const;
