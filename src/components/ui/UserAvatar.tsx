import { BadgeCheck } from 'lucide-react';
import { AvatarImage } from './AvatarImage';

const SIZES = {
  sm: { box: 'h-8 w-8', text: 'text-2xs', badge: 'h-3 w-3', px: 32 },
  md: { box: 'h-10 w-10', text: 'text-xs', badge: 'h-3.5 w-3.5', px: 40 },
  chat: { box: 'h-14 w-14', text: 'text-base', badge: 'h-4 w-4', px: 56 },
  lg: { box: 'h-16 w-16', text: 'text-lg', badge: 'h-5 w-5', px: 64 },
  xl: { box: 'h-24 w-24', text: 'text-2xl', badge: 'h-6 w-6', px: 96 },
} as const;

export type AvatarSize = keyof typeof SIZES;

/** Initials from the public handle only - never the legal name. */
export function initialsOf(nickname: string): string {
  return nickname.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '??';
}

/**
 * A profile picture with its verification state drawn AROUND it.
 *
 * Verified accounts get a colourful ring (a slowly turning conic gradient -
 * only the ring layer rotates, never the photo) plus a green check badge;
 * everyone else gets a plain hairline. The ring is decoration, the badge and
 * its label carry the meaning, so the state is not colour-only.
 *
 * Server- and client-safe (no hooks of its own; the picture is a small client
 * island, AvatarImage), so feed rows, comments and the server-rendered
 * profile page all share it.
 */
export function UserAvatar({
  nickname,
  src,
  verified,
  size = 'md',
  verifiedLabel = 'Verified',
  hideRing = false,
  className = '',
}: {
  nickname: string;
  src?: string | null;
  verified: boolean;
  size?: AvatarSize;
  /** Localised accessible name for the badge. */
  verifiedLabel?: string;
  hideRing?: boolean;
  className?: string;
}) {
  const s = SIZES[size];
  // Shown when there is no picture, and when the picture fails to load.
  const initials = <span aria-hidden="true">{initialsOf(nickname)}</span>;

  return (
    <span className={`relative inline-flex shrink-0 ${s.box} ${className}`}>
      {!hideRing &&
        (verified ? (
          <span className="absolute inset-0 overflow-hidden rounded-full" aria-hidden="true">
            <span className="avatar-ring absolute inset-0" />
          </span>
        ) : (
          <span className="absolute inset-0 rounded-full border border-edge" aria-hidden="true" />
        ))}

      <span
        className={`relative m-auto flex items-center justify-center overflow-hidden rounded-full bg-surface-inset
                    font-semibold text-fg-muted ${s.text} ${
                      verified && !hideRing
                        ? 'h-[calc(100%-6px)] w-[calc(100%-6px)] ring-2 ring-surface'
                        : 'h-full w-full'
                    }`}
      >
        {src ? (
          <AvatarImage src={src} size={s.px} fallback={initials} />
        ) : (
          initials
        )}
      </span>

      {verified && (
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-px">
          <BadgeCheck className={`${s.badge} text-verified`} aria-label={verifiedLabel} role="img" />
        </span>
      )}
    </span>
  );
}
