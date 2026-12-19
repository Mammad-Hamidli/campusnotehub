/**
 * Image constants shared by the browser and the server.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS A SEPARATE FILE FROM images.ts
 * ---------------------------------------------------------------------------
 * `images.ts` imports sharp, which is a NATIVE Node addon. A React client
 * component that imports anything from that module pulls sharp - and through
 * it `child_process`, `fs` and detect-libc - into the browser bundle, and the
 * whole application stops compiling:
 *
 *   Module not found: Can't resolve 'child_process'
 *   ./node_modules/sharp/lib/utility.js
 *   ./src/lib/media/images.ts
 *   ./src/components/dashboard/Composer.tsx
 *
 * The failure is not confined to the composer either. Once that import exists,
 * every route that renders the dashboard fails, so the symptom is a
 * server-wide 500 rather than a broken image picker - which is exactly how it
 * showed up: signed-in pages 500ing and the admin guard appearing to let a
 * student through, because nothing was rendering at all.
 *
 * So anything the CLIENT needs - the size cap, the accept attribute, the key
 * format - lives here with no runtime dependencies, and images.ts imports and
 * re-exports it. The rule is simple: if a client component needs a value, it
 * belongs in this file.
 */

/** Hard ceiling on the encoded upload. Enforced again on the server. */
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB
export const MAX_IMAGE_MB = MAX_IMAGE_BYTES / (1024 * 1024);

/**
 * The largest file the BROWSER sends.
 *
 * Vercel refuses a function request body over 4.5 MB before the handler runs:
 * no JSON error, usually not even a response - the connection is dropped and
 * fetch() rejects. That is why phone photos (5-15 MB) failed to upload while
 * MAX_IMAGE_BYTES said 12 MB was fine. The browser now shrinks every image
 * below this before sending it (./browser-upload.ts); the margin under 4.5 MB
 * covers the multipart envelope.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** What the file picker accepts. Originals are shrunk in the browser first. */
export const MAX_SOURCE_IMAGE_BYTES = 40 * 1024 * 1024;
export const MAX_SOURCE_IMAGE_MB = MAX_SOURCE_IMAGE_BYTES / (1024 * 1024);

/**
 * Feed images keep their OWN aspect ratio, Instagram-style.
 *
 * Every upload used to be cover-cropped to a fixed 1200x900 (4:3), which cut
 * the top and bottom off every portrait photo and the sides off every
 * panorama - and the crop was baked into the stored file, so the lost part
 * was gone for good. Now:
 *
 *   - a ratio between FEED_MIN_ASPECT (3:4, the standard phone-camera portrait) and FEED_MAX_ASPECT
 *     (1.91:1 landscape) is stored and shown uncropped;
 *   - only a ratio OUTSIDE that range is centre-cropped to the nearest bound,
 *     because a 1:3 phone screenshot at full width would be a wall three
 *     screens tall;
 *   - the stored width is capped at FEED_IMAGE_MAX_WIDTH and never upscaled.
 *
 * The same bounds drive the frame in PostCard, so display and storage agree.
 */
export const FEED_IMAGE_MAX_WIDTH = 1080;
/** 2× Retina thumbnail width for multi-photo grid tiles and notification previews. */
export const FEED_THUMB_MAX_WIDTH = 560;
export const FEED_MIN_ASPECT = 3 / 4;
export const FEED_MAX_ASPECT = 1.91;
/** Frame for records without stored dimensions (none are expected). */
export const FEED_FALLBACK_ASPECT = 4 / 3;

/** width / height, clamped to the feed's range. */
export function clampFeedAspect(width: number | null | undefined, height: number | null | undefined): number {
  if (!width || !height) return FEED_FALLBACK_ASPECT;
  return Math.min(FEED_MAX_ASPECT, Math.max(FEED_MIN_ASPECT, width / height));
}

export const ACCEPTED_IMAGE_MIME =['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

/** The accept= attribute for the file input, derived from the same list. */
export const IMAGE_ACCEPT_ATTRIBUTE = [
  ...ACCEPTED_IMAGE_MIME,
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
].join(',');

/**
 * The logical locator stored on PostMedia.storageKey.
 *
 * `db://media/<id>` today; an object key if this ever moves to S3. The
 * indirection is the same one Note.fileKey uses, and it is why the client
 * translates a key to a URL in exactly one place.
 */
export const mediaStorageKey = (id: string) => `db://media/${id}`;

/** Parses that locator back to an id, or null if it is not one of ours. */
export function mediaIdFromKey(storageKey: string): string | null {
  const match = /^db:\/\/media\/([A-Za-z0-9_-]+)$/.exec(storageKey);
  return match ? match[1] : null;
}

/** Turns a stored key into a URL the browser can request. */
export function mediaUrlFromKey(storageKey: string): string {
  const id = mediaIdFromKey(storageKey);
  return id ? `/api/media/${id}` : storageKey;
}

/** Turns a stored key into a thumbnail URL (falls back transparently to full if no thumb exists). */
export function mediaThumbUrlFromKey(storageKey: string): string {
  const id = mediaIdFromKey(storageKey);
  return id ? `/api/media/${id}?v=thumb` : storageKey;
}
