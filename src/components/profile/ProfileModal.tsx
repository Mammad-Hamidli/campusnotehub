'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { fetchWithSwr, peekClientCache } from '@/lib/cache/client-swr';
import type { PublicProfile } from '@/lib/profile/public';
import { PublicProfileView } from './PublicProfileView';
import type { ChatPeer } from '@/components/messages/MessagesPanel';

/**
 * Centered modal popup for viewing another student's profile on Desktop.
 * On Mobile (< 768px), callers navigate directly to /u/[nickname].
 */
export function ProfileModal({
  nickname,
  viewerId,
  signedIn,
  viewOnly,
  onClose,
  onMessage,
  onOpenProfile,
}: {
  nickname: string | null;
  viewerId: string | null;
  signedIn: boolean;
  viewOnly: boolean;
  onClose: () => void;
  onMessage?: (peer: ChatPeer) => void;
  onOpenProfile?: (nextNickname: string) => void;
}) {
  const t = useT();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!nickname) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);

    let active = true;
    const scope = viewerId ? (`user:${viewerId}` as const) : ('public' as const);
    const cacheKey = `profile:public:${nickname.toLowerCase()}`;
    const cached = peekClientCache<PublicProfile>(cacheKey, scope, 10 * 60_000);
    setError(false);
    if (cached) {
      setProfile(cached);
      setLoading(false);
    } else {
      setProfile(null);
      setLoading(true);
    }

    fetchWithSwr<PublicProfile>({
      key: cacheKey,
      scope,
      ttlMs: 60_000,
      swrMs: 10 * 60_000,
      fetcher: async () => {
        const res = await fetch(`/api/users/${encodeURIComponent(nickname)}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('failed');
        const data = (await res.json()) as { profile: PublicProfile };
        return data.profile;
      },
      onUpdate: (fresh) => {
        if (active) setProfile(fresh);
      },
    })
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch(() => {
        if (active && !cached) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [nickname, onClose, viewerId]);

  if (!nickname || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`@${nickname}`}
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-canvas shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-edge px-5 py-3">
          <span className="text-sm font-semibold text-fg">@{nickname}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-full p-1.5 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-fg-subtle" aria-hidden="true" />
            </div>
          ) : error || !profile ? (
            <p className="p-10 text-center text-sm text-fg-muted">{t('errors.notFound')}</p>
          ) : (
            <PublicProfileView
              profile={profile}
              viewerId={viewerId}
              signedIn={signedIn}
              viewOnly={viewOnly}
              embedded
              onMessage={
                onMessage
                  ? (peer) => {
                      onClose();
                      onMessage(peer);
                    }
                  : undefined
              }
              onOpenProfile={onOpenProfile}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
