import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SiteHeader } from '@/components/marketing/SiteHeader';
import { Hero } from '@/components/marketing/Hero';
import { MemeSlider } from '@/components/marketing/MemeSlider';
import { FeatureGrid } from '@/components/marketing/FeatureGrid';
import { CampusReach } from '@/components/marketing/StatsBanner';
import { CallToAction } from '@/components/marketing/CallToAction';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { DesktopAppRedirect } from '@/components/marketing/DesktopAppRedirect';
import { getPublicStats } from '@/lib/stats/public';
import { getWindowsInstaller } from '@/lib/desktop/windowsInstaller';
import { COOKIE_REFRESHED, getViewer, sessionClientOf } from '@/lib/auth/session';
import { homePathFor } from '@/lib/auth/home';
import type { Metadata } from 'next';

// Title and description come from the root layout defaults.
export const metadata: Metadata = { alternates: { canonical: '/' } };

/**
 * Landing page on web; installed apps (desktop + standalone PWA) skip straight
 * to the session refresh / login flow.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const viewer = await getViewer();
  if (viewer) {
    redirect(homePathFor(viewer));
  }

  const jar = await cookies();
  if (sessionClientOf(jar) === 'desktop') {
    redirect(jar.has(COOKIE_REFRESHED) ? '/login' : '/api/auth/desktop');
  }

  const { mode } = await searchParams;
  if (mode === 'app') {
    redirect(jar.has(COOKIE_REFRESHED) ? '/login' : '/api/auth/refresh?next=/dashboard');
  }

  const [stats, installer] = await Promise.all([getPublicStats(), getWindowsInstaller()]);

  return (
    <>
      <DesktopAppRedirect />
      <SiteHeader />
      <main id="main">
        <Hero installer={installer} />
        <MemeSlider />
        <FeatureGrid />
        <CampusReach stats={stats} />
        <CallToAction />
      </main>
      <SiteFooter />
    </>
  );
}
