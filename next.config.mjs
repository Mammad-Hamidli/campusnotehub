/**
 * Security headers.
 *
 * The registration flow handles national ID images, so a single injected
 * script is a reportable data breach. CSP itself is set per-request in
 * middleware.ts with a nonce plus `strict-dynamic`, rather than a host
 * allowlist here - allowlists degrade silently every time someone adds a CDN.
 */
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-site' },
  {
    key: 'Permissions-Policy',
    // camera=(self) for document capture; geolocation=(self) for nearby discovery.
    value: 'camera=(self), microphone=(), geolocation=(self), payment=(), browsing-topics=()',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Identifies this deploy. Inlined into the client bundle AND read by the
  // server (/api/version, /sw.js), so an installed PWA can tell it is stale.
  env: {
    NEXT_PUBLIC_BUILD_ID:
      process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || String(Date.now()),
  },
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
