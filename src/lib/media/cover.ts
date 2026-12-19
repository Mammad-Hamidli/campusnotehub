import 'server-only';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { ACCEPTED_IMAGE_MIME, MAX_IMAGE_BYTES } from './constants';
import type { ImageResult, ProcessedImage } from './images';
import {
  createMediaAsset,
  deleteMediaAsset,
  findMediaAsset,
  newMediaId,
  type MediaAssetRecord,
} from '@/lib/firebase/repositories/media';

export const COVER_WIDTH = 1500;
export const COVER_HEIGHT = 500;
const MIN_COVER_DIMENSION = 64;
const MAX_INPUT_PIXELS = 50_000_000;

const MEDIA_URL_RE = /^\/api\/media\/([A-Za-z0-9_-]{1,64})$/;
export const coverUrlFor = (mediaId: string) => `/api/media/${mediaId}`;

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  bytes.every((b, i) => buffer[offset + i] === b);

function sniff(buffer: Buffer): (typeof ACCEPTED_IMAGE_MIME)[number] | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buffer, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) && startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  return null;
}

/**
 * Validates and re-encodes a profile cover banner (3:1 wide, max 1500x500 WebP).
 * Strips all EXIF/GPS metadata and refuses polyglots / decompression bombs.
 */
export async function processCover(input: Buffer): Promise<ImageResult> {
  if (input.length === 0) return { ok: false, reason: 'FILE_EMPTY' };
  if (input.length > MAX_IMAGE_BYTES) return { ok: false, reason: 'FILE_TOO_LARGE' };
  if (!sniff(input)) return { ok: false, reason: 'MIME_NOT_ALLOWED' };

  try {
    const pipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false });
    const metadata = await pipeline.metadata();
    if (!metadata.width || !metadata.height) return { ok: false, reason: 'DECODE_FAILED' };

    const turned = (metadata.orientation ?? 1) >= 5;
    const srcW = turned ? metadata.height : metadata.width;
    const srcH = turned ? metadata.width : metadata.height;
    if (srcW < MIN_COVER_DIMENSION || srcH < MIN_COVER_DIMENSION) {
      return { ok: false, reason: 'DIMENSIONS_TOO_SMALL' };
    }

    const width = Math.min(COVER_WIDTH, srcW);
    const height = Math.max(1, Math.round(width / 3));
    const bytes = await pipeline
      .rotate()
      .resize({ width, height, fit: 'cover', position: 'centre' })
      .webp({ quality: 84, effort: 5, smartSubsample: true })
      .toBuffer();

    return { ok: true, image: { bytes, mime: 'image/webp', width, height } };
  } catch {
    return { ok: false, reason: 'DECODE_FAILED' };
  }
}

export async function storeCover(ownerId: string, image: ProcessedImage): Promise<MediaAssetRecord> {
  const { bytes, mime, width, height } = image;
  return createMediaAsset({
    id: newMediaId(),
    ownerId,
    mime,
    width,
    height,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    altText: null,
    bytes,
    attached: true,
  });
}

export async function releaseCover(userId: string, url: string | null | undefined): Promise<void> {
  const id = url?.match(MEDIA_URL_RE)?.[1];
  if (!id) return;
  const asset = await findMediaAsset(id).catch(() => null);
  if (asset && asset.ownerId === userId) await deleteMediaAsset(asset).catch(() => {});
}
