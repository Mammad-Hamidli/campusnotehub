import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getViewer } from '@/lib/auth/session';
import { loadVisiblePost } from '@/lib/feed/visibility';
import { serializePost } from '@/lib/feed/serialize';
import { findSavedPostIds, likedPostIds } from '@/lib/firebase/repositories/posts';
import { findUniversitiesByIds } from '@/lib/firebase/repositories/reference';
import { visibilityRelationshipsFor } from '@/lib/profile/visibility.server';
import { toPost } from '@/components/dashboard/postMapping';
import { GuestPostPreview } from '@/components/dashboard/GuestPostPreview';
import { SITE_DESCRIPTION, SITE_NAME } from '@/lib/seo/site';

export const dynamic = 'force-dynamic';

const POST_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Link preview metadata: renders the shared post's preview image and snippet.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ postId: string }>;
}): Promise<Metadata> {
  const { postId } = await params;
  const found = POST_ID.test(postId) ? await loadVisiblePost(postId, null).catch(() => null) : null;
  const title = found ? `@${found.author.nickname} · ${SITE_NAME}` : SITE_NAME;
  const rawBody = found?.post.body?.trim() ?? '';
  const description = rawBody ? rawBody.slice(0, 160) : SITE_DESCRIPTION;
  const imageUrl = `/post/${encodeURIComponent(postId)}/opengraph-image`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'article',
      siteName: SITE_NAME,
      images: [{ url: imageUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [imageUrl],
    },
  };
}

export default async function SharedPostPage({
  params,
}: {
  params: Promise<{ postId: string }>;
}) {
  const { postId } = await params;
  if (!POST_ID.test(postId)) notFound();

  const viewer = await getViewer();
  const found = await loadVisiblePost(postId, viewer);
  if (!found) notFound();

  const { post, author } = found;
  const [universities, liked, saved, relationships] = await Promise.all([
    findUniversitiesByIds(author.universityId ? [author.universityId] : []),
    viewer ? likedPostIds([post.id], viewer.id) : Promise.resolve(new Set<string>()),
    viewer ? findSavedPostIds(viewer.id, [post.id]) : Promise.resolve(new Set<string>()),
    visibilityRelationshipsFor([author.id], viewer),
  ]);

  const serialized = serializePost(post, {
    author,
    university: author.universityId ? universities.get(author.universityId) ?? null : null,
    viewerId: viewer?.id,
    viewer,
    relationship: relationships.get(author.id),
    likedByViewer: liked.has(post.id),
    savedByViewer: saved.has(post.id),
  });

  return (
    <GuestPostPreview
      post={toPost(serialized)}
      viewerId={viewer?.id ?? null}
      readOnly={!viewer || Boolean(viewer.profileIncomplete)}
    />
  );
}
