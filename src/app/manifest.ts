import type { MetadataRoute } from 'next';

type ManifestWithShareTarget = MetadataRoute.Manifest & {
  share_target?: {
    action: string;
    method: 'POST';
    enctype: 'multipart/form-data';
    params: {
      title?: string;
      text?: string;
      url?: string;
      files?: { name: string; accept: string[] }[];
    };
  };
};

export default function manifest(): ManifestWithShareTarget {
  return {
    id: '/',
    name: 'CampusNoteHub',
    short_name: 'CampusNoteHub',
    description: 'Meet students, share memes, notes and have fun on campus.',
    start_url: '/dashboard',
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
    shortcuts: [
      {
        name: 'New Post',
        url: '/dashboard?compose=1',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Upload Note',
        url: '/notes/new',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Messages',
        url: '/dashboard?tab=messages',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Notifications',
        url: '/notifications',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
    share_target: {
      action: '/dashboard?share=1',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [
          {
            name: 'media',
            accept: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
          },
        ],
      },
    },
  };
}
