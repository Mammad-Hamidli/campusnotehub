import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'CampusNoteHub',
    short_name: 'CampusNoteHub',
    description: 'Meet students, share memes, notes and have fun on campus.',
    start_url: '/?mode=app',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0B0D16',
    theme_color: '#173F6E',
    lang: 'az',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
