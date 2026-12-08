import type { Metadata } from 'next';
import { requirePageSession } from '@/lib/auth/page-guard';
import { UserSearchResults } from '@/components/search/UserSearchResults';

export const metadata: Metadata = {
  title: 'Search',
  robots: { index: false, follow: false },
};

/** Signed-in only, like the API behind it; never prerendered. */
export const dynamic = 'force-dynamic';

/** All usernames matching `?q=` - the dashboard search's "View all results". */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; universityId?: string }>;
}) {
  const { q, universityId } = await searchParams;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (universityId) params.set('universityId', universityId);
  const qs = params.toString();
  await requirePageSession(`/search${qs ? `?${qs}` : ''}`);

  return (
    <main id="main" className="min-h-dvh bg-canvas">
      <UserSearchResults
        initialQuery={typeof q === 'string' ? q.slice(0, 25) : ''}
        initialUniversityId={typeof universityId === 'string' ? universityId.slice(0, 64) : ''}
      />
    </main>
  );
}
