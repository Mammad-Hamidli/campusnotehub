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

// public/brand/campus-hub-icon.svg, inlined so satori renders the exact brand mark.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 159 194" width="159" height="194"><g transform="translate(-20.5 -6.0)"><path d="M42 120 A58 58 0 0 0 158 120" fill="none" stroke="#E85B24" stroke-width="15"/><circle cx="100" cy="120" r="32" fill="#173F6E"/><path d="M70 47 Q100 58 130 47 L127 74 Q100 84.5 73 74 Z" fill="#173F6E"/><path d="M100 20 L164 42 L100 64 L36 42 Z" fill="#173F6E"/><path d="M45 43 L45 77" stroke="#173F6E" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="45" cy="79.5" r="3.9" fill="#173F6E"/><path d="M40.2 83 L49.8 83 L51.3 95 Q45 100 38.7 95 Z" fill="#173F6E"/></g></svg>`;
const ICON_SRC = `data:image/svg+xml;base64,${Buffer.from(ICON).toString('base64')}`;

function BrandBadge() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        padding: '12px 20px',
        borderRadius: 999,
        background: 'rgba(255, 255, 255, 0.96)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)',
      }}
    >
      {/* satori */}
      <img src={ICON_SRC} width={34} height={41} alt="" />
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontSize: 22, fontWeight: 800, color: '#0F172A', lineHeight: 1.1 }}>
          {SITE_NAME}
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#E85B24', lineHeight: 1.2 }}>
          campusnotehub.com
        </span>
      </div>
    </div>
  );
}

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
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 28,
            background: '#0F1419',
            color: '#F7FAFC',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 180,
              height: 180,
              borderRadius: 42,
              background: '#FFFFFF',
            }}
          >
            {/* satori */}
            <img src={ICON_SRC} width={108} height={132} alt="" />
          </div>
          <div style={{ fontSize: 54, fontWeight: 700 }}>{SITE_NAME}</div>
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
          {/* satori */}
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
              justifyContent: 'space-between',
              padding: 40,
              background:
                'linear-gradient(to top, rgba(11,13,22,0.94) 0%, rgba(11,13,22,0.42) 45%, rgba(11,13,22,0.35) 100%)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <BrandBadge />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 28, fontWeight: 700, color: '#FACC15' }}>
                @{author.nickname}
              </div>
              {snippet && (
                <div style={{ marginTop: 10, fontSize: 34, fontWeight: 600, lineHeight: 1.3, color: '#F8FAFC' }}>
                  {snippet}
                </div>
              )}
            </div>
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
          padding: 52,
          background: 'linear-gradient(135deg, #0F1419 0%, #173F6E 100%)',
          color: '#F7FAFC',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: '#FACC15' }}>@{author.nickname}</div>
          <BrandBadge />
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 22, color: '#CBD5E1' }}>
          <span>campusnotehub.com</span>
          <span>Study notes · Campus feed · Mentors</span>
        </div>
      </div>
    ),
    size,
  );
}
