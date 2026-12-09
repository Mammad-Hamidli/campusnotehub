'use client';

import { useEffect } from 'react';
import { isDesktopApp } from '@/lib/desktop/appVersion';
import { isStandalonePwa } from '@/lib/push/client';

/**
 * Sends the desktop app or installed standalone PWA from the landing page to
 * its app entry route, while regular web browsers keep the landing page.
 */
export function DesktopAppRedirect() {
  useEffect(() => {
    if (isDesktopApp()) {
      window.location.replace('/api/auth/desktop');
    } else if (isStandalonePwa()) {
      window.location.replace('/api/auth/refresh?next=/dashboard');
    }
  }, []);
  return null;
}
