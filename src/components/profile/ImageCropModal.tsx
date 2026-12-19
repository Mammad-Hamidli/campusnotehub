'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useT } from '@/lib/i18n/LocaleProvider';
import { clampCropOffset } from '@/lib/media/crop';

export { clampCropOffset };
export type CropShape = 'circle' | 'rect';

/**
 * Zero-dependency client-side image cropper using HTML5 Canvas.
 * Supports circular avatar crop (512x512) and wide cover crop (e.g. 1500x500).
 */
type AspectPreset = 'original' | '1:1' | '4:5' | '16:9';

export function ImageCropModal({
  file,
  shape,
  aspect = 1,
  outputWidth,
  outputHeight,
  allowAspectPicker = false,
  maxOutputSide = 1600,
  title,
  onCancel,
  onSkipOriginal,
  onConfirm,
}: {
  file: File | null;
  shape: CropShape;
  aspect?: number;
  outputWidth: number;
  outputHeight: number;
  allowAspectPicker?: boolean;
  maxOutputSide?: number;
  title: string;
  onCancel: () => void;
  onSkipOriginal?: (originalFile: File) => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}) {
  const t = useT();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('original');
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const activeAspect = allowAspectPicker
    ? aspectPreset === '1:1'
      ? 1
      : aspectPreset === '4:5'
        ? 0.8
        : aspectPreset === '16:9'
          ? 16 / 9
          : naturalSize.width > 0 && naturalSize.height > 0
            ? Math.min(2.2, Math.max(0.55, naturalSize.width / naturalSize.height))
            : 1
    : aspect;

  let frameWidth: number;
  let frameHeight: number;
  if (shape === 'circle') {
    frameWidth = 280;
    frameHeight = 280;
  } else if (allowAspectPicker) {
    const maxBox = 300;
    if (activeAspect >= 1) {
      frameWidth = maxBox;
      frameHeight = Math.round(maxBox / activeAspect);
    } else {
      frameHeight = maxBox;
      frameWidth = Math.round(maxBox * activeAspect);
    }
  } else {
    frameWidth = 330;
    frameHeight = Math.round(frameWidth / aspect);
  }

  const targetOutputW = allowAspectPicker
    ? activeAspect >= 1
      ? Math.min(maxOutputSide, Math.max(outputWidth, naturalSize.width || maxOutputSide))
      : Math.round(
          Math.min(maxOutputSide, Math.max(outputHeight, naturalSize.height || maxOutputSide)) *
            activeAspect,
        )
    : outputWidth;
  const targetOutputH = allowAspectPicker
    ? activeAspect >= 1
      ? Math.round(targetOutputW / activeAspect)
      : Math.min(maxOutputSide, Math.max(outputHeight, naturalSize.height || maxOutputSide))
    : outputHeight;

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setAspectPreset('original');
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setNaturalSize({ width: 0, height: 0 });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, saving, onCancel]);

  if (!file || !imageUrl || typeof document === 'undefined') return null;

  const baseScale =
    naturalSize.width > 0 && naturalSize.height > 0
      ? Math.max(frameWidth / naturalSize.width, frameHeight / naturalSize.height)
      : 1;
  const displayW = naturalSize.width * baseScale * zoom;
  const displayH = naturalSize.height * baseScale * zoom;

  function updateZoom(nextZoom: number) {
    setZoom(nextZoom);
    setOffset((prev) => clampCropOffset(prev, naturalSize, { width: frameWidth, height: frameHeight }, nextZoom));
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset(
      clampCropOffset(
        { x: dragRef.current.origX + dx, y: dragRef.current.origY + dy },
        naturalSize,
        { width: frameWidth, height: frameHeight },
        zoom,
      ),
    );
  }

  function handlePointerUp() {
    dragRef.current = null;
  }

  async function handleSave() {
    const img = imgRef.current;
    if (!img || !naturalSize.width || !naturalSize.height) return;
    setSaving(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = targetOutputW;
      canvas.height = targetOutputH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.imageSmoothingQuality = 'high';
      const ratioX = targetOutputW / frameWidth;
      const ratioY = targetOutputH / frameHeight;
      const drawW = displayW * ratioX;
      const drawH = displayH * ratioY;
      const drawX = (targetOutputW - drawW) / 2 + offset.x * ratioX;
      const drawY = (targetOutputH - drawH) / 2 + offset.y * ratioY;

      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, targetOutputW, targetOutputH);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (b) => {
            if (b && b.type === 'image/webp') resolve(b);
            else canvas.toBlob(resolve, 'image/jpeg', 0.9);
          },
          'image/webp',
          0.9,
        );
      });

      if (!blob) return;
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      const outFile = new File([blob], `cropped.${ext}`, { type: blob.type });
      await onConfirm(outFile);
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={() => !saving && onCancel()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-edge bg-surface p-5 shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-fg">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            aria-label={t('common.close')}
            className="rounded-full p-1 text-fg-subtle transition hover:bg-surface-muted hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1 text-xs text-fg-muted">{t('profile.crop.hint')}</p>

        {allowAspectPicker && (
          <div className="mt-3 flex flex-wrap justify-center gap-1.5" role="group" aria-label={title}>
            {(
              [
                { id: 'original' as const, label: t('feed.image.cropOriginal') },
                { id: '1:1' as const, label: '1:1' },
                { id: '4:5' as const, label: '4:5' },
                { id: '16:9' as const, label: '16:9' },
              ] as const
            ).map((preset) => {
              const selected = aspectPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setAspectPreset(preset.id);
                    setZoom(1);
                    setOffset({ x: 0, y: 0 });
                  }}
                  aria-pressed={selected}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    selected
                      ? 'bg-mark text-mark-fg'
                      : 'border border-edge bg-canvas text-fg-muted hover:bg-surface-muted hover:text-fg'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex justify-center">
          <div
            style={{ width: frameWidth, height: frameHeight }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`relative cursor-grab touch-none select-none overflow-hidden bg-black active:cursor-grabbing ${
              shape === 'circle' ? 'rounded-full ring-2 ring-accent/70' : 'rounded-xl ring-2 ring-accent/70'
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={imgRef}
              src={imageUrl}
              alt=""
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
              }}
              style={{
                width: displayW || '100%',
                height: displayH || '100%',
                maxWidth: 'none',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
              className="pointer-events-none absolute left-1/2 top-1/2 select-none"
            />
          </div>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <ZoomOut className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            aria-label={t('profile.crop.zoom')}
            onChange={(e) => updateZoom(Number(e.target.value))}
            className="h-1.5 w-full cursor-pointer accent-accent"
          />
          <ZoomIn className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {onSkipOriginal && file && (
            <button
              type="button"
              onClick={() => onSkipOriginal(file)}
              disabled={saving}
              className="btn-ghost mr-auto text-xs"
            >
              {t('feed.image.useOriginal')}
            </button>
          )}
          <button type="button" onClick={onCancel} disabled={saving} className="btn-secondary">
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || naturalSize.width === 0}
            className="btn-primary"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
