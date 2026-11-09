import type { MetadataRoute } from 'next';
import { PRIVATE_ROUTES, SITE_URL } from '@/lib/seo/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...PRIVATE_ROUTES] },
    sitemap: new URL('/sitemap.xml', SITE_URL).toString(),
    host: SITE_URL.origin,
  };
}
