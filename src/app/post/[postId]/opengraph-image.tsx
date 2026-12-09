import { ImageResponse } from 'next/og';
import { loadVisiblePost } from '@/lib/feed/visibility';
import { findMediaAsset, readMediaBytes } from '@/lib/firebase/repositories/media';
import { mediaIdFromKey } from '@/lib/media/images';
import { SITE_NAME } from '@/lib/seo/site';

export const runtime = 'nodejs';
export const alt = `${SITE_NAME} post preview`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const POST_ID = /^[A-Za-z0-9_-]{1,64}$/;

export default async function PostOpenGraphImage({
  params,
}: {
  params: Promise<{ postId: string }>;
}) {
  const { postId } = await params;
  const found = POST_ID.test(postId) ? await loadVisiblePost(postId, null).catch(() => null) : null;

  if (!found) {
    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#0F1419',
            color: '#F7FAFC',
            fontSize: 54,
            fontWeight: 700,
          }}
        >
          {SITE_NAME}
        </div>
      ),
      size,
    );
  }

  const { post, author } = found;
  const firstMedia =
    Array.isArray(post.media) && post.media.length > 0
      ? post.media.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
      : null;

  let mediaDataUrl: string | null = null;
  if (firstMedia?.storageKey) {
    try {
      const mediaId = mediaIdFromKey(firstMedia.storageKey);
      if (mediaId) {
        const asset = await findMediaAsset(mediaId);
        if (asset) {
          const bytes = await readMediaBytes(asset);
          const mime = asset.mime || 'image/jpeg';
          mediaDataUrl = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
        }
      }
    } catch {
      mediaDataUrl = null;
    }
  }

  const snippet = (post.body ?? '').trim().slice(0, mediaDataUrl ? 120 : 240);

  if (mediaDataUrl) {
    return new ImageResponse(
      (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            position: 'relative',
            background: '#0B0D16',
            color: '#FFFFFF',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- satori */}
          <img
            src={mediaDataUrl}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              padding: 44,
              background: 'linear-gradient(to top, rgba(11,13,22,0.92) 0%, rgba(11,13,22,0.45) 45%, rgba(11,13,22,0) 100%)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 28, fontWeight: 700, color: '#93C5FD' }}>
              @{author.nickname}
            </div>
            {snippet && (
              <div style={{ marginTop: 10, fontSize: 34, fontWeight: 600, lineHeight: 1.3, color: '#F8FAFC' }}>
                {snippet}
              </div>
            )}
          </div>
        </div>
      ),
      size,
    );
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 56,
          background: 'linear-gradient(135deg, #0F1419 0%, #173F6E 100%)',
          color: '#F7FAFC',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ fontSize: 30, fontWeight: 700, color: '#93C5FD' }}>@{author.nickname}</div>
          <div style={{ fontSize: 24, fontWeight: 600, color: '#CBD5E1' }}>{SITE_NAME}</div>
        </div>
        <div
          style={{
            fontSize: 42,
            fontWeight: 600,
            lineHeight: 1.35,
            color: '#FFFFFF',
            wordBreak: 'break-word',
          }}
        >
          {snippet || SITE_NAME}
        </div>
        <div style={{ fontSize: 22, color: '#94A3B8' }}>campusnotehub.com</div>
      </div>
    ),
    size,
  );
}
