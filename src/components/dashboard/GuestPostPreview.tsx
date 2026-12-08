'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, BookOpen, LogIn, MessagesSquare, Search, UserPlus } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { useT } from '@/lib/i18n/LocaleProvider';
import { PostCard, type Post } from './PostCard';

/**
 * Shared post view (/post/[postId]).
 *
 * - Authenticated users can interact normally and navigate back to /dashboard.
 * - Unauthenticated guests see the post in strict read-only preview mode:
 *   they can read the text and view media, while ANY interactive action
 *   (Like, Comment, Share, Save, Profile link, Follow, Nav tabs) immediately
 *   redirects to /login?redirect=/post/<id>.
 */
export function GuestPostPreview({
  post,
  viewerId,
  readOnly,
}: {
  post: Post;
  viewerId: string | null;
  readOnly: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const isGuest = viewerId === null;
  const postPath = `/post/${encodeURIComponent(post.id)}`;
  const loginHref = `/login?redirect=${encodeURIComponent(postPath)}&next=${encodeURIComponent(postPath)}`;

  const redirectToLogin = useCallback(() => {
    router.push(loginHref);
  }, [router, loginHref]);

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 border-b border-edge bg-canvas/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <Logo href={isGuest ? '/' : '/dashboard'} />

          {isGuest ? (
            <div className="flex items-center gap-2">
              <Link href={loginHref} className="btn-secondary h-9 px-3.5 text-xs">
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                {t('nav.login')}
              </Link>
              <Link
                href={`/register?redirect=${encodeURIComponent(postPath)}`}
                className="btn-primary h-9 px-3.5 text-xs"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('nav.register')}
              </Link>
            </div>
          ) : (
            <Link href="/dashboard" className="btn-secondary h-9 px-3.5 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {t('feed.focus.back')}
            </Link>
          )}
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-2xl px-0 py-0 pb-24 sm:px-6 sm:py-6">
        {isGuest && (
          <div className="card mx-4 mb-4 mt-4 flex flex-wrap items-center justify-between gap-3 border border-edge p-4 sm:mx-0 sm:mt-0">
            <p className="text-xs leading-relaxed text-fg-muted">{t('guest.previewBanner')}</p>
            <Link href={loginHref} className="btn-primary h-8 shrink-0 px-3.5 text-xs">
              {t('nav.login')}
            </Link>
          </div>
        )}

        <PostCard
          post={post}
          viewerId={viewerId}
          readOnly={readOnly}
          guestMode={isGuest}
          onGuestInteract={redirectToLogin}
          defaultShowComments={!isGuest}
        />
      </main>

      {isGuest && (
        <nav
          aria-label="Guest navigation"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
        >
          <div className="mx-auto grid h-14 max-w-md grid-cols-3">
            {[
              { icon: MessagesSquare, label: t('nav.short.feed') },
              { icon: Search, label: t('nav.short.search') },
              { icon: BookOpen, label: t('nav.short.notes') },
            ].map(({ icon: Icon, label }) => (
              <button
                key={label}
                type="button"
                onClick={redirectToLogin}
                className="flex flex-col items-center justify-center gap-1 text-fg-muted transition hover:text-fg"
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="text-2xs font-medium">{label}</span>
              </button>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
