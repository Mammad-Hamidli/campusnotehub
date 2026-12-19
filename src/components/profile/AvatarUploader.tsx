'use client';

import { useRef, useState } from 'react';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { IMAGE_ACCEPT_ATTRIBUTE } from '@/lib/media/constants';
import { AVATAR_UPLOAD_MAX_SIDE, uploadImage } from '@/lib/media/browser-upload';
import { ImageCropModal } from './ImageCropModal';
import { AvatarLightbox } from './AvatarLightbox';

/**
 * The profile picture with lightbox preview, circular cropper, and change / remove controls.
 */
export function AvatarUploader({
  nickname,
  avatarUrl,
  verified,
  likesCount = null,
  onChange,
}: {
  nickname: string;
  avatarUrl: string | null;
  verified: boolean;
  likesCount?: number | null;
  onChange: (avatarUrl: string | null) => void;
}) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  async function uploadCropped(file: File) {
    setCropFile(null);
    setBusy(true);
    try {
      const { avatarUrl: next } = await uploadImage<{ avatarUrl: string }>(
        '/api/me/avatar',
        file,
        AVATAR_UPLOAD_MAX_SIDE,
      );
      onChange(next);
      toast.success(t('profile.avatar.updated'));
    } catch (cause) {
      toast.error(t(cause instanceof Error ? cause.message : 'feed.image.errors.uploadFailed'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove() {
    const confirmed = await confirm({
      title: t('profile.avatar.removeTitle'),
      body: t('profile.avatar.removeBody'),
      confirmLabel: t('profile.avatar.remove'),
    });
    if (!confirmed) return;

    setBusy(true);
    try {
      const res = await fetch('/api/me/avatar', { method: 'DELETE' });
      if (!res.ok) {
        toast.error(t('errors.generic'));
        return;
      }
      onChange(null);
      toast.success(t('profile.avatar.removed'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={() => (avatarUrl ? setLightboxOpen(true) : input.current?.click())}
        disabled={busy}
        className="group relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        aria-label={t(avatarUrl ? 'profile.avatar.view' : 'profile.avatar.upload')}
      >
        <UserAvatar nickname={nickname} src={avatarUrl} verified={verified} size="xl" verifiedLabel={t('profile.verified')} />
        {!avatarUrl && (
          <span
            className="absolute inset-[6px] flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            aria-hidden="true"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
          </span>
        )}
      </button>

      <input
        ref={input}
        type="file"
        accept={IMAGE_ACCEPT_ATTRIBUTE}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setCropFile(file);
          e.currentTarget.value = '';
        }}
      />

      <div className="flex items-center gap-1">
        <button type="button" onClick={() => input.current?.click()} disabled={busy} className="btn-ghost h-7 px-2 text-2xs">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Camera className="h-3.5 w-3.5" aria-hidden="true" />}
          {t(avatarUrl ? 'profile.avatar.change' : 'profile.avatar.upload')}
        </button>
        {avatarUrl && (
          <button type="button" onClick={remove} disabled={busy} className="btn-ghost h-7 px-2 text-2xs text-danger">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {t('profile.avatar.remove')}
          </button>
        )}
      </div>

      <ImageCropModal
        file={cropFile}
        shape="circle"
        aspect={1}
        outputWidth={512}
        outputHeight={512}
        title={t('profile.crop.avatarTitle')}
        onCancel={() => setCropFile(null)}
        onConfirm={uploadCropped}
      />

      <AvatarLightbox
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        nickname={nickname}
        avatarUrl={avatarUrl}
        isSelf
        signedIn
        likesCount={likesCount}
      />
    </div>
  );
}
