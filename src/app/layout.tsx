import type { Metadata, Viewport } from 'next';
import { Onest } from 'next/font/google';
import { cookies, headers } from 'next/headers';
import { LocaleProvider } from '@/lib/i18n/LocaleProvider';
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale } from '@/lib/i18n/dictionaries';
import { ThemeProvider } from '@/lib/theme/ThemeProvider';
import { PwaManager } from '@/components/pwa/PwaManager';
import { PushPromptBanner } from '@/components/pwa/PushPromptBanner';
import { AppSplash } from '@/components/pwa/AppSplash';
import { BiometricGate } from '@/components/pwa/BiometricGate';
import { SessionKeeper } from '@/components/auth/SessionKeeper';
import { DesktopUpdateNotice } from '@/components/desktop/DesktopUpdateNotice';
import { IdentityPromptSlot } from '@/components/account/IdentityPromptSlot';
import { FeedbackProvider } from '@/components/ui/Feedback';
import { FollowingProvider } from '@/components/social/Following';
import { LiveNotificationsProvider } from '@/components/notifications/LiveNotifications';
import { getViewer } from '@/lib/auth/session';
import { NavigationTrail } from '@/components/ui/BackLink';
import { SupportWidget } from '@/components/contact/SupportWidget';
// Imported from constants.ts, NOT from the 'use client' provider: a plain
// export read across that boundary resolves to undefined on the server.
// See src/lib/theme/constants.ts.
import {
  THEME_COOKIE,
  THEME_INIT_SCRIPT,
  isThemePreference,
  type ThemePreference,
} from '@/lib/theme/constants';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/seo/site';
import './globals.css';

const onest = Onest({
  subsets: ['latin', 'latin-ext', 'cyrillic'], // latin-ext = AZ diacritics, cyrillic = RU
  variable: '--font-onest',
  display: 'swap',
});

/**
 * Site-wide SEO and link-preview defaults.
 *
 * - No canonical or og:url here: both are inherited by every child route, so a
 *   root value would point every page at the home page. Pages set their own
 *   `alternates.canonical`.
 * - No og/twitter title or description: Next fills them from each page's own
 *   resolved title and description, so a shared /about link reads "About".
 * - The 1200x630 preview image is src/app/opengraph-image.tsx (and
 *   twitter-image.tsx), which Next emits with width, height, type and alt.
 */
export const metadata: Metadata = {
  metadataBase: SITE_URL,
  applicationName: SITE_NAME,
  // iPhone "Add to Home Screen": launch full-screen like a native app.
  appleWebApp: { capable: true, title: 'CampusNoteHub', statusBarStyle: 'black-translucent' },
  title: {
    default: SITE_TITLE,
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'az_AZ',
    alternateLocale: ['en_US', 'ru_RU'],
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: SITE_NAME }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['/opengraph-image'],
  },
  // Stops iOS Safari turning numbers and addresses in posts into tap targets.
  formatDetection: { telephone: false, email: false, address: false },
  /**
   * The tab icon is NOT declared here on purpose.
   *
   * src/app/icon.svg and src/app/apple-icon.png are Next.js file conventions:
   * the framework hashes them, serves them from /icon.svg?<hash> and emits the
   * <link rel="icon"> tags itself. Repeating them in this object would produce
   * a second, unhashed set of tags pointing at the same artwork, and the two
   * would then have to be kept in step by hand.
   */
};

export const viewport: Viewport = {
  /**
   * These must track --canvas in globals.css. They colour the browser chrome
   * around the page (Android address bar, iOS status bar, the macOS Safari tab
   * strip), so a stale value shows up as a hairline of the OLD theme sitting
   * directly above the new one.
   */
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FEF9E0' },
    { media: '(prefers-color-scheme: dark)', color: '#14130F' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();

  /**
   * CSP nonce minted by src/middleware.ts for this request.
   *
   * The theme script below is inline, and the policy uses 'strict-dynamic',
   * which makes the browser ignore 'self' and trust ONLY scripts carrying the
   * nonce. Without it the script is refused with
   *   Executing inline script violates the following Content Security Policy
   * and the refusal is silent to the user: `data-theme` keeps whatever value
   * SSR guessed, so anyone whose OS is dark gets a light page and the theme
   * control looks like it does nothing.
   */
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  // Free: the same memoised session read IdentityPromptSlot and the page's
  // own guard make. Signed out, there is no cookie and no Firestore read.
  const viewer = await getViewer();

  // Both preferences resolve on the SERVER so the first paint is already
  // correct. A client-only read renders in the default language and light
  // theme, hydrates, then repaints — and the flash is very visible.
  const rawLocale = jar.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;

  const rawTheme = jar.get(THEME_COOKIE)?.value;
  const themePreference: ThemePreference = isThemePreference(rawTheme) ? rawTheme : 'system';

  // 'system' cannot be resolved on the server — the OS preference is only
  // knowable in the browser — so SSR emits the light token set and the
  // blocking script below corrects it before the first paint.
  const ssrTheme = themePreference === 'dark' ? 'dark' : 'light';

  return (
    <html lang={locale} data-theme={ssrTheme} className={onest.variable} suppressHydrationWarning>
      <head>
        {/* Synchronous and inline on purpose: anything deferred runs after the
            first paint, which is exactly the frame the user sees flash white. */}
        {/*
          suppressHydrationWarning is required on THIS element, not just <html>.

          React deliberately blanks the nonce when it serialises the tag, so the
          server HTML carries nonce="" while the hydrating client holds the real
          value - a mismatch React reports on every load:
            + nonce="MzFiOGU4..."   (client)
            - nonce=""              (server)
          The difference is intentional on React's side and harmless: the
          browser already read the real nonce off the wire and allowed the
          script. The warning on <html> does not cover it because
          suppressHydrationWarning only applies one level deep.
        */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      {/* Last-resort guard: one overflowing element must never make the whole
          page pan sideways on a phone. `clip`, not `hidden`, keeps sticky
          headers working. */}
      <body className="min-h-dvh max-w-full overflow-x-clip bg-canvas font-sans text-fg">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100]
                     focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-sm
                     focus:font-medium focus:text-accent-fg"
        >
          Skip to content
        </a>
        <ThemeProvider initialPreference={themePreference}>
          <LocaleProvider initialLocale={locale}>
            {/* Toasts and confirmation dialogs for every route, admin included.
                Inside LocaleProvider so their built-in labels are translated. */}
            <FeedbackProvider>
              <AppSplash />
              <BiometricGate signedIn={Boolean(viewer)} />
              <SessionKeeper />
              <PwaManager />
              {/* Lets every BackLink tell in-app history from an outside referrer. */}
              <NavigationTrail />
              {/* Renders only inside the desktop app, when a newer build exists. */}
              <DesktopUpdateNotice />
              {/*
                The standing "Verify your identity" banner, mounted once for the
                WHOLE app rather than per page, and BEFORE {children} so it is
                the first thing on every screen.

                It lives here because the state it reports follows the account,
                not the route: an unverified user is unverified on the feed, in
                the notes listing and on their profile, and a
                banner that only appears on /dashboard is one a person can spend
                a week never seeing. The slot decides whether anything renders
                at all; see IdentityPromptSlot for why the session read is free.
              */}
              <IdentityPromptSlot />
              <PushPromptBanner signedIn={Boolean(viewer)} />
              <SupportWidget isAuthenticated={Boolean(viewer)} />
              {/* "Following" badges next to names, and the live notification
                  bell (likes, comments, follow requests), on every route. */}
              <FollowingProvider viewerId={viewer?.id ?? null}>
                <LiveNotificationsProvider viewerId={viewer?.id ?? null}>{children}</LiveNotificationsProvider>
              </FollowingProvider>
            </FeedbackProvider>
          </LocaleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
