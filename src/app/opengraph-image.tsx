import { ImageResponse } from 'next/og';
import { SITE_NAME, SITE_URL } from '@/lib/seo/site';

/**
 * The 1200x630 link-preview card (WhatsApp, Telegram, LinkedIn, X, Slack).
 *
 * A PNG generated at build time. The previous og:image was an SVG, which none
 * of those crawlers render, so shared links showed no picture. As a file
 * convention it is inherited by every route and Next emits og:image together
 * with its width, height, type and alt.
 */
export const alt = `${SITE_NAME}: study notes, mentors and campus life for students in Azerbaijan`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// public/brand/campus-hub-icon.svg, inlined so the build reads no files.
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 159 194" width="159" height="194"><g transform="translate(-20.5 -6.0)"><path d="M42 120 A58 58 0 0 0 158 120" fill="none" stroke="#E85B24" stroke-width="15"/><circle cx="100" cy="120" r="32" fill="#173F6E"/><path d="M70 47 Q100 58 130 47 L127 74 Q100 84.5 73 74 Z" fill="#173F6E"/><path d="M100 20 L164 42 L100 64 L36 42 Z" fill="#173F6E"/><path d="M45 43 L45 77" stroke="#173F6E" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="45" cy="79.5" r="3.9" fill="#173F6E"/><path d="M40.2 83 L49.8 83 L51.3 95 Q45 100 38.7 95 Z" fill="#173F6E"/></g></svg>`;
const ICON_SRC = `data:image/svg+xml;base64,${Buffer.from(ICON).toString('base64')}`;

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          background: '#FFFFFF',
          color: '#121628',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- satori, not the DOM */}
          <img src={ICON_SRC} width={82} height={100} alt="" />
          <div style={{ fontSize: 44, letterSpacing: -1 }}>{SITE_NAME}</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 76, lineHeight: 1.1, letterSpacing: -2 }}>
            <span>Notes, mentors and</span>
            {/* Highlighter stroke: bleeds left so the letters stay on the text edge. */}
            <span style={{ display: 'flex', alignSelf: 'flex-start', background: '#FFE36E', padding: '0 14px', marginLeft: -14 }}>
              campus life
            </span>
          </div>
          <div style={{ fontSize: 32, color: '#52586C', maxWidth: 900 }}>
            Peer study notes, 1-on-1 mentorship and a verified campus feed for students in Azerbaijan.
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 26 }}>
          <span style={{ color: '#2E3BEF' }}>{SITE_URL.host}</span>
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ width: 56, height: 10, background: '#2E3BEF', borderRadius: 5 }} />
            <div style={{ width: 28, height: 10, background: '#C2410C', borderRadius: 5 }} />
          </div>
        </div>
      </div>
    ),
    size,
  );
}
