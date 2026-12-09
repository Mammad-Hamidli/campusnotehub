import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BackLink } from '@/components/ui/BackLink';
import { usernameKey } from '@/lib/auth/username';
import { requirePageSession } from '@/lib/auth/page-guard';
import { ConnectionsList } from '@/components/profile/ConnectionsList';
import { ConnectionsPageHeader } from './ConnectionsPageHeader';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ nickname: string }>;
  searchParams: Promise<{ type?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { nickname } = await params;
  let decoded = nickname;
  try {
    decoded = decodeURIComponent(nickname);
  } catch {
    // Keep raw param if malformed.
  }
  return { title: `@${decoded}` };
}

/**
 * Mobile dedicated page for Followers / Following lists with a Back button.
 */
export default async function ConnectionsPage({ params, searchParams }: Props) {
  const { nickname } = await params;
  let decoded: string;
  try {
    decoded = decodeURIComponent(nickname);
  } catch {
    notFound();
  }
  const key = usernameKey(decoded);
  if (!key) notFound();

  await requirePageSession(`/u/${encodeURIComponent(decoded)}/connections`);
  const sp = await searchParams;
  const type = sp.type === 'following' ? 'following' : 'followers';

  return (
    <main id="main" className="min-h-dvh bg-canvas">
      <div className="mx-auto w-full max-w-xl px-4 py-6 sm:px-6">
        <BackLink fallbackHref={`/u/${encodeURIComponent(decoded)}`} className="mb-3" />
        <ConnectionsPageHeader nickname={decoded} initialType={type} />
        <div className="card mt-4 p-3">
          <ConnectionsList nickname={decoded} type={type} />
        </div>
      </div>
    </main>
  );
}
